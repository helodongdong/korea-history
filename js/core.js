/*
 * core.js — 서버 로직 (한 곳에만 작성)
 *
 * 이 파일은 두 곳에서 똑같이 쓰입니다.
 *  1) Apps Script(Code.gs) 안: Google 시트 저장소(SheetStore)와 함께
 *  2) 브라우저의 "로컬 체험 모드": localStorage 저장소(MockStore)와 함께
 *
 * 저장소(S)가 갖춰야 할 함수
 *  getSettings() / setSettings(patch)
 *  getContent() / reloadContent()
 *  getGroups(cls) / putGroup(g) / touch(cls, group, time) / getSeen(cls)
 *  appendLogs(rows) / getLogs()
 *  putSubmission(sub) / getSubmissions(cls)
 *  putDiag(rec) / getDiag()
 *  clearClass(cls)
 *  withLock(fn)
 */
var Core = (function () {
  'use strict';
  // 서버 코드 버전: 배포가 제대로 되었는지 확인할 때 씀 (교사 화면 ⚙️ 설정에도 보임)
  var VERSION = '2026-12-17 · 3차시';
  function SEED_LESSONS() {
    var n = {};
    if (typeof SEED !== 'undefined') SEED.scenes.forEach(function (x) { n[x.lesson] = (n[x.lesson] || 0) + 1; });
    return n;
  }

  // ---- 시트 머리글(한글) ↔ 프로그램 이름 ----
  var HEADERS = {
    scenes: [
      ['lesson', '차시'], ['id', '장면ID'], ['type', '종류'], ['char', '인물'],
      ['year', '연도'], ['title', '제목'], ['art', '그림'], ['text', '내용'],
      ['options', '선택지'], ['answer', '정답'], ['hint', '힌트'],
      ['explain', '해설'], ['gate', '잠금']
    ],
    characters: [
      ['num', '번호'], ['name', '이름'], ['job', '직업'], ['emoji', '이모지'],
      ['place', '지역'], ['intro', '소개']
    ],
    diag: [
      ['num', '번호'], ['q', '문제'], ['options', '보기'], ['answer', '정답'],
      ['explain', '해설']
    ]
  };

  var DEFAULT_SETTINGS = {
    pin: '1234',
    'class': 'A',
    lesson: 1,
    gates: {},
    event: { id: '', title: '', sub: '' },
    eventOn: false,
    timerEnd: 0,
    quizMode: 'off',
    contentVersion: 1
  };

  var PUBLIC_KEYS = ['class', 'lesson', 'gates', 'event', 'eventOn', 'timerEnd', 'quizMode', 'contentVersion'];
  var TEACHER_SETTABLE = ['class', 'lesson', 'gates', 'event', 'eventOn', 'timerEnd', 'quizMode'];

  function now() { return Date.now(); }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function num(v, d) { var n = Number(v); return isFinite(n) && str(v) !== '' ? n : (d === undefined ? 0 : d); }
  function lines(v) {
    return str(v).split(/\r?\n/).map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  }

  function normSettings(s) {
    var out = {};
    var k;
    for (k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k];
    for (k in (s || {})) {
      if (s[k] !== '' && s[k] !== undefined && s[k] !== null) out[k] = s[k];
    }
    out.pin = str(out.pin);
    out['class'] = str(out['class']) || 'A';
    out.lesson = num(out.lesson, 1);
    out.timerEnd = num(out.timerEnd, 0);
    out.contentVersion = num(out.contentVersion, 1);
    out.quizMode = str(out.quizMode) || 'off';
    out.eventOn = out.eventOn === true || out.eventOn === 'true' || out.eventOn === 'TRUE';
    if (typeof out.gates === 'string') { try { out.gates = JSON.parse(out.gates); } catch (e) { out.gates = {}; } }
    if (typeof out.event === 'string') { try { out.event = JSON.parse(out.event); } catch (e) { out.event = { id: '', title: out.event, sub: '' }; } }
    return out;
  }

  function publicSettings(s) {
    var o = {};
    PUBLIC_KEYS.forEach(function (k) { o[k] = s[k]; });
    return o;
  }

  // 시트/시드에서 읽은 날것의 콘텐츠를 정리한다.
  function normalizeContent(raw) {
    raw = raw || {};
    var scenes = (raw.scenes || []).filter(function (r) { return str(r.id) && str(r.type); }).map(function (r) {
      return {
        lesson: num(r.lesson, 1),
        id: str(r.id),
        type: str(r.type),
        char: num(r.char, 0),
        year: num(r.year, 0),
        title: str(r.title),
        art: str(r.art),
        text: str(r.text),
        options: lines(r.options),
        answer: str(r.answer).toUpperCase(),
        hint: str(r.hint),
        explain: str(r.explain),
        gate: num(r.gate, 0)
      };
    });
    var characters = (raw.characters || []).filter(function (r) { return str(r.num); }).map(function (r) {
      return { num: num(r.num), name: str(r.name), job: str(r.job), emoji: str(r.emoji), place: str(r.place), intro: str(r.intro) };
    });
    var diag = (raw.diag || []).filter(function (r) { return str(r.q); }).map(function (r) {
      return { num: num(r.num), q: str(r.q), options: lines(r.options), answer: num(r.answer), explain: str(r.explain) };
    });
    return { scenes: scenes, characters: characters, diag: diag };
  }

  // 한 모둠(인물)이 보게 될 장면 순서. 같은 장면ID가 여러 줄이면 내 인물 줄을, 없으면 공통(인물 비움) 줄을 쓴다.
  function buildSequence(scenes, lesson, ch) {
    var order = [];
    var byId = {};
    scenes.forEach(function (s) {
      if (s.lesson !== lesson) return;
      if (!byId[s.id]) { byId[s.id] = []; order.push(s.id); }
      byId[s.id].push(s);
    });
    var seq = [];
    order.forEach(function (id) {
      var rows = byId[id];
      var mine = null, common = null;
      rows.forEach(function (r) {
        if (r.char === ch && !mine) mine = r;
        if (!r.char && !common) common = r;
      });
      var pick = mine || common;
      if (pick) seq.push(pick);
    });
    return seq;
  }

  // ---------------- 요청 처리 ----------------
  function handle(req, S) {
    try {
      req = req || {};
      var a = str(req.action);
      if (TEACHER[a]) {
        var s = normSettings(S.getSettings());
        // 시트에서 PIN을 직접 바꾼 직후라면 저장해 둔(캐시) 값이 옛날 값일 수 있으니, 한 번 시트에서 다시 읽고 확인
        if (str(req.pin) !== s.pin && S.reloadSettings) s = normSettings(S.reloadSettings());
        if (str(req.pin) !== s.pin) throw new Error('PIN이 맞지 않아요.');
        return { ok: true, data: TEACHER[a](req, S, s) };
      }
      if (PUBLIC[a]) return { ok: true, data: PUBLIC[a](req, S) };
      throw new Error('알 수 없는 요청입니다: ' + a);
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function findGroup(S, cls, group) {
    var gs = S.getGroups(cls);
    for (var i = 0; i < gs.length; i++) if (gs[i].group === group) return gs[i];
    return null;
  }

  function charFor(S, group) {
    var chars = normalizeContent(S.getContent()).characters;
    if (!chars.length) return group;
    return chars[(group - 1) % chars.length].num;
  }

  var PUBLIC = {
    ping: function () { return { pong: true, now: now(), version: VERSION, lessons: SEED_LESSONS() }; },

    bootstrap: function (req, S) {
      var s = normSettings(S.getSettings());
      return { settings: publicSettings(s), content: normalizeContent(S.getContent()), now: now() };
    },

    poll: function (req, S) {
      var s = normSettings(S.getSettings());
      var out = { settings: publicSettings(s), now: now() };
      var group = num(req.group, 0);
      var cls = str(req.cls);
      if (group && cls) {
        S.touch(cls, group, now());
        out.group = findGroup(S, cls, group);
      }
      if (req.feed) {
        out.feed = S.getSubmissions(s['class']).filter(function (x) { return x.status === '승인'; }).slice(-20);
      }
      return out;
    },

    join: function (req, S) {
      var cls = str(req.cls);
      var group = num(req.group, 0);
      if (!cls || group < 1 || group > 12) throw new Error('반과 모둠 번호를 확인해 주세요.');
      return S.withLock(function () {
        var g = findGroup(S, cls, group);
        var members = (req.members || []).map(str).filter(function (m) { return m; }).slice(0, 6);
        if (!g) {
          g = {
            cls: cls, group: group, char: charFor(S, group), members: members,
            count: num(req.count, members.length || 4), pos: {}, stamps: 0,
            sceneId: '', title: '', year: 1910, seq: 0, updated: now()
          };
        } else if (req.members) {
          g.members = members;
          g.count = num(req.count, members.length || g.count || 4);
          g.updated = now();
        }
        S.putGroup(g);
        S.touch(cls, group, now());
        return g;
      });
    },

    progress: function (req, S) {
      var cls = str(req.cls);
      var group = num(req.group, 0);
      var fresh = false;
      var result = S.withLock(function () {
        var g = findGroup(S, cls, group);
        if (!g) throw new Error('모둠 정보가 없어요. 다시 참여해 주세요.');
        // 재전송 막기: 기기마다 번호를 따로 셈 (모둠이 다른 아이패드로 옮겨도 기록이 버려지지 않게)
        var seq = num(req.seq, 0);
        var dev = str(req.dev).slice(0, 40);
        g.seqs = g.seqs || {};
        var last = dev ? num(g.seqs[dev], 0) : num(g.seq, 0);
        if (seq && seq <= last) return g; // 이미 반영된 요청(재전송)
        fresh = true;
        var lesson = String(num(req.lesson, 1));
        g.pos = g.pos || {};
        g.pos[lesson] = num(req.idx, 0);
        g.done = g.done || {};
        if (req.total) g.done[lesson] = num(req.idx, 0) >= num(req.total, 0);
        g.sceneId = str(req.sceneId);
        g.title = str(req.title);
        if (num(req.year, 0)) g.year = num(req.year, 0);
        g.stamps = num(g.stamps, 0) + num(req.stampsAdd, 0);
        if (dev && seq) {
          g.seqs[dev] = seq;
          var devs = Object.keys(g.seqs);
          if (devs.length > 8) delete g.seqs[devs[0]];
        } else g.seq = seq || num(g.seq, 0);
        g.updated = now();
        S.putGroup(g);
        return g;
      });
      // 기록(로그)은 잠금 밖에서 추가 → 다른 모둠이 덜 기다림
      if (fresh) {
        var logs = (req.logs || []).map(function (l) {
          return {
            time: num(l.time, now()), cls: cls, lesson: num(req.lesson, 1), group: group, char: result.char,
            sceneId: str(l.sceneId), type: str(l.type), value: str(l.value),
            correct: l.correct === undefined ? '' : (l.correct ? 'Y' : 'N'), tries: str(l.tries)
          };
        });
        if (logs.length) S.appendLogs(logs);
      }
      return result;
    },

    submit: function (req, S) {
      var cls = str(req.cls);
      var group = num(req.group, 0);
      var text = str(req.text).slice(0, 500);
      if (!text) throw new Error('내용을 입력해 주세요.');
      var g = findGroup(S, cls, group);
      var sub = {
        id: str(req.id) || (now() + '-' + group), time: now(), cls: cls, lesson: num(req.lesson, 1),
        group: group, char: g ? g.char : 0, sceneId: str(req.sceneId), text: text, status: '대기'
      };
      S.withLock(function () { S.putSubmission(sub); });
      return { id: sub.id };
    },

    diagSubmit: function (req, S) {
      var s = normSettings(S.getSettings());
      var phase = str(req.phase);
      if (s.quizMode !== phase || (phase !== 'pre' && phase !== 'post')) throw new Error('지금은 진단 퀴즈를 제출할 수 없어요. 선생님께 알려 주세요.');
      var cls = str(req.cls) || s['class'];
      var number = num(req.number, 0);
      var name = str(req.name).slice(0, 20);
      if (!number || !name) throw new Error('번호와 이름을 입력해 주세요.');
      var diag = normalizeContent(S.getContent()).diag;
      var answers = (req.answers || []).map(function (x) { return num(x, 0); });
      var marks = diag.map(function (q, i) { return answers[i] === q.answer ? 1 : 0; });
      var score = marks.reduce(function (a, b) { return a + b; }, 0);
      var rec = {
        key: cls + '|' + phase + '|' + number, time: now(), cls: cls, phase: phase,
        number: number, name: name, answers: answers, marks: marks, score: score, total: diag.length
      };
      // 잠금 없이 한 줄만 추가합니다. 같은 학생이 다시 내면 읽을 때 마지막 답만 씁니다.
      S.putDiag(rec);
      return { saved: true };
    }
  };

  var TEACHER = {
    tLogin: function (req, S, s) {
      var o = publicSettings(s);
      return { settings: o, content: normalizeContent(S.getContent()), now: now() };
    },

    tState: function (req, S, s) {
      var cls = str(req.cls) || s['class'];
      var diag = S.getDiag().filter(function (d) { return d.cls === cls; });
      return {
        settings: publicSettings(s),
        groups: S.getGroups(cls),
        seen: S.getSeen(cls),
        subs: S.getSubmissions(cls),
        diag: diag.map(function (d) { return { phase: d.phase, number: d.number, name: d.name, score: d.score, total: d.total }; }),
        now: now()
      };
    },

    tSet: function (req, S, s) {
      var patch = req.patch || {};
      var clean = {};
      TEACHER_SETTABLE.forEach(function (k) { if (patch.hasOwnProperty(k)) clean[k] = patch[k]; });
      S.withLock(function () { S.setSettings(clean); });
      return { settings: publicSettings(normSettings(S.getSettings())), now: now() };
    },

    tGroup: function (req, S, s) {
      var cls = str(req.cls);
      var group = num(req.group, 0);
      return S.withLock(function () {
        var g = findGroup(S, cls, group);
        if (!g) throw new Error('없는 모둠입니다.');
        var p = req.patch || {};
        if (p.char !== undefined) g.char = num(p.char, g.char);
        if (p.resetLesson) { g.pos = g.pos || {}; g.pos[String(p.resetLesson)] = 0; }
        g.updated = now();
        S.putGroup(g);
        return g;
      });
    },

    tSub: function (req, S, s) {
      var cls = str(req.cls);
      var list = S.getSubmissions(cls);
      var target = null;
      list.forEach(function (x) { if (x.id === str(req.id)) target = x; });
      if (!target) throw new Error('글을 찾을 수 없어요.');
      target.status = str(req.status) || '대기';
      S.withLock(function () { S.putSubmission(target); });
      return target;
    },

    tReset: function (req, S, s) {
      var cls = str(req.cls);
      if (!cls) throw new Error('반을 선택해 주세요.');
      S.withLock(function () { S.clearClass(cls); });
      return { cleared: cls };
    },

    tReload: function (req, S, s) {
      S.reloadContent();
      S.withLock(function () { S.setSettings({ contentVersion: s.contentVersion + 1 }); });
      return { content: normalizeContent(S.getContent()), contentVersion: s.contentVersion + 1 };
    },

    // n차시 줄만 기본 내용으로 넣기 (다른 차시에서 고친 내용은 그대로)
    tImportLesson: function (req, S, s) {
      var n = num(req.lesson, 0);
      if (n < 1 || n > 3) throw new Error('차시를 골라 주세요.');
      if (!S.replaceLesson) throw new Error('로컬 체험 모드에서는 필요 없어요. (항상 기본 내용을 써요)');
      var res;
      S.withLock(function () {
        res = S.replaceLesson(n);
        S.reloadContent();
        S.setSettings({ contentVersion: s.contentVersion + 1 });
      });
      res.content = normalizeContent(S.getContent());
      res.contentVersion = s.contentVersion + 1;
      return res;
    },

    tReport: function (req, S, s) {
      return report(S, str(req.cls));
    }
  };

  // ---------------- 결과 리포트 ----------------
  function report(S, cls) {
    var content = normalizeContent(S.getContent());
    var inCls = function (x) { return !cls || x.cls === cls; };
    var diagRecs = S.getDiag().filter(inCls);
    var qn = content.diag.length;

    function phaseStat(phase) {
      var recs = diagRecs.filter(function (d) { return d.phase === phase; });
      var perQ = [];
      for (var i = 0; i < qn; i++) perQ.push(0);
      var sum = 0;
      recs.forEach(function (d) {
        sum += d.total ? d.score / d.total : 0;
        (d.marks || []).forEach(function (m, i) { if (i < qn) perQ[i] += m; });
      });
      return {
        n: recs.length,
        avg: recs.length ? Math.round(sum / recs.length * 1000) / 10 : null,
        perQ: perQ.map(function (c) { return recs.length ? Math.round(c / recs.length * 1000) / 10 : null; })
      };
    }
    var pre = phaseStat('pre');
    var post = phaseStat('post');

    // 사전·사후를 모두 본 학생
    var byKey = {};
    diagRecs.forEach(function (d) {
      var k = d.cls + '|' + d.number;
      byKey[k] = byKey[k] || {};
      byKey[k][d.phase] = d;
    });
    var matched = [];
    Object.keys(byKey).forEach(function (k) {
      var r = byKey[k];
      if (r.pre && r.post) matched.push({ pre: r.pre.score / (r.pre.total || 1), post: r.post.score / (r.post.total || 1) });
    });
    var improved = matched.filter(function (m) { return m.post > m.pre; }).length;
    var avgOf = function (arr, key) {
      if (!arr.length) return null;
      return Math.round(arr.reduce(function (a, m) { return a + m[key]; }, 0) / arr.length * 1000) / 10;
    };

    var logs = S.getLogs().filter(inCls);
    var votes = {};
    var groups = {};
    var quiz = {};
    var sorts = {};
    logs.forEach(function (l) {
      var gk = l.cls + '-' + l.group;
      groups[gk] = groups[gk] || { cls: l.cls, group: Number(l.group), char: Number(l.char), choice: 0, quiz: 0, firstTry: 0, vote: 0, write: 0, sort: 0, sortFirst: 0 };
      var G = groups[gk];
      if (l.type === 'vote') {
        votes[l.lesson] = votes[l.lesson] || {};
        votes[l.lesson][l.value] = (votes[l.lesson][l.value] || 0) + 1;
        G.vote++;
      } else if (l.type === 'choice') {
        G.choice++;
      } else if (l.type === 'quiz' || l.type === 'lock') { // 비밀 금고도 첫 시도 정답으로 셈
        G.quiz++;
        if (l.correct === 'Y') G.firstTry++;
        quiz[l.sceneId] = quiz[l.sceneId] || { n: 0, first: 0 };
        quiz[l.sceneId].n++;
        if (l.correct === 'Y') quiz[l.sceneId].first++;
      } else if (l.type === 'write') {
        G.write++;
      } else if (l.type === 'sort') {
        G.sort++;
        if (l.correct === 'Y') G.sortFirst++;
        var sk = l.sceneId + '|' + l.value;
        sorts[sk] = sorts[sk] || { sceneId: l.sceneId, card: l.value, n: 0, first: 0 };
        sorts[sk].n++;
        if (l.correct === 'Y') sorts[sk].first++;
      }
    });
    var sceneTitle = {};
    content.scenes.forEach(function (sc) { if (!sceneTitle[sc.id]) sceneTitle[sc.id] = { title: sc.title, text: sc.text, lesson: sc.lesson }; });
    var quizList = Object.keys(quiz).map(function (id) {
      var t = sceneTitle[id] || {};
      return { id: id, lesson: t.lesson, title: t.title || id, text: t.text || '', n: quiz[id].n, rate: Math.round(quiz[id].first / quiz[id].n * 1000) / 10 };
    }).sort(function (a, b) { return a.id < b.id ? -1 : 1; });

    var subs = cls ? S.getSubmissions(cls) : [];
    return {
      cls: cls || '전체',
      diagQuestions: content.diag.map(function (q) { return q.q; }),
      pre: pre, post: post,
      matched: { n: matched.length, pre: avgOf(matched, 'pre'), post: avgOf(matched, 'post'), improved: improved },
      votes: votes,
      groups: Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) { return a.cls === b.cls ? a.group - b.group : (a.cls < b.cls ? -1 : 1); }),
      quiz: quizList,
      sorts: Object.keys(sorts).map(function (k) {
        var x = sorts[k];
        var t = sceneTitle[x.sceneId] || {};
        return { sceneId: x.sceneId, lesson: t.lesson, title: t.title || x.sceneId, card: x.card, n: x.n, rate: Math.round(x.first / x.n * 1000) / 10 };
      }).sort(function (a, b) { return a.rate - b.rate; }),
      totalLogs: logs.length,
      approvedSubs: subs.filter(function (x) { return x.status === '승인'; }).map(function (x) { return x.text; })
    };
  }

  return {
    VERSION: VERSION,
    HEADERS: HEADERS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normSettings: normSettings,
    normalizeContent: normalizeContent,
    buildSequence: buildSequence,
    handle: handle
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
