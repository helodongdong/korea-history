/**
 * 일제강점기 수업 웹앱 — Apps Script 서버 (Code.gs)
 * 이 파일은 tools/build-gs.js 로 자동 생성됩니다. 직접 고치지 말고 원본 파일을 고친 뒤 다시 만드세요.
 * 원본: js/core.js, content/seed.js, server/sheet-store.js, server/main.js
 */

// ===== js/core.js =====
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


// ===== content/seed.js =====
/*
 * seed.js — 처음 시트를 만들 때 채워 넣는 기본 콘텐츠
 *
 * Apps Script의 setup()을 실행하면 이 내용이 Google 시트 탭(콘텐츠·인물·진단문항·설정)에 들어갑니다.
 * 그 뒤로는 "시트"가 진짜 원본입니다. 수업 내용을 고칠 때는 시트를 고치세요.
 * (로컬 체험 모드에서는 이 파일 내용을 그대로 씁니다.)
 *
 * 장면 종류: 인물소개, 스토리, 선택, 퀴즈, 투표, 글쓰기, 대기, 단톡방, 분류, 모아보기, 암호
 * 내용 쓰는 법
 *  - 줄바꿈 = 한 문장씩 나뉘어 보입니다.
 *  - "이름: 대사" 형식의 줄은 말풍선으로 보입니다.
 *  - **굵게** 쓰면 핵심 낱말로 강조됩니다.
 *  - {이름} 은 모둠 인물의 이름으로 바뀝니다.
 *  - 선택지(선택 장면): 한 줄에 하나, "보기 => 고른 뒤 보여줄 결과"
 *  - 선택지(퀴즈 장면): 한 줄에 하나, 정답은 번호(1,2,3…). O/X 퀴즈는 보기를 O, X 두 줄로.
 */
var SEED = {
  settings: {
    pin: '1234',
    'class': 'A',
    lesson: 1,
    quizMode: 'off'
  },

  characters: [
    { num: 1, name: '김만석', job: '소작농', emoji: '🌾', place: '전라도 김제 · 농촌',
      intro: '할아버지 때부터 남의 논을 부쳐 먹고사는 농민이에요. 성실하고 말수가 적어요.' },
    { num: 2, name: '이순례', job: '방직 공장 노동자', emoji: '🧵', place: '충청도 농촌 → 경성',
      intro: '가난한 농가의 맏딸이에요. 훗날 도시의 방직 공장에서 일하게 돼요.' },
    { num: 3, name: '박덕수', job: '작은 가게 주인', emoji: '🏪', place: '경성 종로 · 도시',
      intro: '잡화 가게를 꾸리는 상인이에요. 언젠가 내 이름을 건 회사를 세우는 게 꿈이에요.' },
    { num: 4, name: '정옥분', job: '보통학교 학생', emoji: '🎒', place: '평양 · 도시',
      intro: '호기심 많은 소녀예요. 학교에서 배우는 것과 집에서 듣는 이야기가 달라 궁금한 게 많아요.' },
    { num: 5, name: '최영길', job: '보통학교 교사', emoji: '📚', place: '경상도 대구',
      intro: '아이들을 아끼는 젊은 선생님이에요. 무엇을 가르쳐야 할지 늘 고민해요.' },
    { num: 6, name: '강은순', job: '신문기자 (꿈)', emoji: '📰', place: '경성 · 도시',
      intro: '글쓰기를 좋아하는 소녀예요. 진짜 우리 이야기를 쓰는 신문기자가 되는 것이 꿈이에요.' }
  ],

  // 사전·사후 진단 퀴즈 (같은 문항을 두 번 풉니다)
  diag: [
    { num: 1, q: '1910년대, 헌병이 경찰 일을 맡아 한국인을 강압적으로 다스린 일제의 통치 방식은?',
      options: '무단 통치\n문화 통치\n민족 말살 통치\n자치 통치', answer: 1,
      explain: '1910년대에는 헌병 경찰을 앞세운 무단 통치를 했어요.' },
    { num: 2, q: '1910년대 일제가 땅의 주인을 조사한다며 실시한 사업으로, 많은 농민이 경작권을 잃게 된 것은?',
      options: '산미 증식 계획\n토지 조사 사업\n물산 장려 운동\n국채 보상 운동', answer: 2,
      explain: '토지 조사 사업(1910~1918)으로 농민의 경작권이 인정되지 않았어요.' },
    { num: 3, q: '1919년, 전국에서 "대한 독립 만세"를 외친 우리 역사상 가장 큰 규모의 독립운동은?',
      options: '6·10 만세 운동\n광주 학생 항일 운동\n3·1 운동\n동학 농민 운동', answer: 3,
      explain: '1919년 3·1 운동은 모든 계층이 참여한 거족적 독립운동이에요.' },
    { num: 4, q: '3·1 운동 이후, 일제가 헌병 경찰을 보통 경찰로 바꾸고 우리말 신문을 일부 허용하는 등 겉으로만 부드럽게 바꾼 통치 방식은?',
      options: '무단 통치\n문화 통치\n민족 말살 통치\n헌병 경찰 통치', answer: 2,
      explain: '1920년대의 문화 통치는 실제로는 감시와 통제가 더 교묘해진 통치였어요.' },
    { num: 5, q: '3·1 운동 이후 독립운동을 이끌기 위해 1919년 중국 상하이에 세워진 정부는?',
      options: '조선 총독부\n대한 제국\n대한민국 임시 정부\n통감부', answer: 3,
      explain: '1919년 상하이에 대한민국 임시 정부가 세워졌어요.' },
    { num: 6, q: '1927년, 민족주의 계열과 사회주의 계열이 힘을 합쳐 만든 가장 큰 민족 운동 단체는?',
      options: '의열단\n신간회\n한인 애국단\n대한 광복회', answer: 2,
      explain: '신간회는 민족 협동 전선으로 만들어진 단체예요.' },
    { num: 7, q: '1930년대 후반 이후, 일제가 한국인에게 일본식 성과 이름을 쓰도록 강요한 정책은?',
      options: '창씨개명\n회사령\n토지 조사 사업\n물산 장려 운동', answer: 1,
      explain: '창씨개명은 민족 말살 통치의 대표적인 정책이에요.' },
    { num: 8, q: '1940년 대한민국 임시 정부가 중국 충칭에서 만든 군대는?',
      options: '별기군\n의병\n한국광복군\n독립 협회', answer: 3,
      explain: '한국광복군은 1940년 충칭에서 창설되었어요.' }
  ],

  scenes: [
    // =============================== 1차시: 1910년대 ===============================
    { lesson: 1, id: 'L1-01', type: '인물소개', year: 1910, title: '나의 인물을 만나요', art: '🎴',
      text: '오늘부터 3시간 동안, 우리 모둠은 이 사람이 되어\n1910년부터 1945년까지 살아 봅니다.\n역할 카드를 확인하고, 읽는 사람이 소리 내어 읽어 주세요.' },

    { lesson: 1, id: 'L1-02', type: '스토리', year: 1910, title: '1910년 8월 29일', art: '📜💔',
      text: '어느 여름날, 마을에 무서운 소식이 퍼졌어요.\n이웃: 들었어? 나라가 일본에 넘어갔대!\n대한 제국이 사라지고, 일본이 우리나라를 다스리게 되었어요.\n이 일을 **국권 피탈**이라고 해요. 나라의 주인 자리를 빼앗긴 거예요.' },

    { lesson: 1, id: 'L1-03', type: '스토리', year: 1910, title: '조선 총독부', art: '🏛️',
      text: '일본은 경성(서울)에 **조선 총독부**를 세웠어요.\n총독은 일본의 육군·해군 대장 출신이에요.\n총독 한 사람이 법을 만들고, 재판하고, 군대까지 움직일 수 있었어요.\n{이름}: 이제 우리 일을 우리가 정할 수 없구나….' },

    { lesson: 1, id: 'L1-04', type: '스토리', year: 1911, title: '칼 찬 헌병 경찰', art: '🗡️👮',
      text: '거리에 칼을 찬 **헌병**(군대의 경찰)이 돌아다녀요.\n헌병이 경찰 일까지 맡았어요. 이것을 **헌병 경찰제**라고 해요.\n헌병 경찰은 재판 없이 벌금을 물리거나 매를 때릴 수 있었어요.\n관리와 학교 선생님도 제복을 입고 칼을 차야 했어요.' },

    { lesson: 1, id: 'L1-05', type: '선택', year: 1912, title: '장터에서 생긴 일', art: '🧺😨',
      text: '장터에서 이웃 아저씨가 헌병에게 끌려가요.\n허락 없이 사람들을 모아 이야기했다는 이유래요.\n헌병: 재판은 필요 없다! 매질(태형)이다!\n{이름}이라면 어떻게 할까요? 모둠원과 의논해서 골라 보세요.',
      options: '헌병에게 따진다 => 헌병: 너도 같이 맞고 싶나? 그 시절에는 항의만 해도 함께 끌려갈 수 있었어요.\n조용히 지켜본다 => 마음이 무거워요. 많은 사람이 두려움 때문에 아무 말도 하지 못했어요.\n밤에 몰래 아저씨 가족을 돕는다 => 아저씨 가족에게 쌀 한 되를 몰래 전했어요. 이웃끼리 서로 도우며 힘든 시절을 버텼어요.',
      explain: '**조선 태형령(1912)**: 매로 때리는 형벌인 태형을 **한국인에게만** 적용했어요. 이렇게 군대와 경찰의 힘으로 억누른 1910년대의 통치를 **무단 통치**라고 해요.' },

    { lesson: 1, id: 'L1-06', type: '퀴즈', year: 1912, title: '확인 퀴즈 ①', art: '❓',
      text: '1910년대, 헌병이 경찰 일을 맡아 칼과 힘으로 한국인을 다스린 방식을 무엇이라고 할까요?',
      options: '무단 통치\n문화 통치\n민족 말살 통치', answer: '1',
      hint: '‘무력(칼)으로 다스린다’는 뜻이 들어 있어요.',
      explain: '칼과 무력으로 다스렸기 때문에 **무단 통치**라고 해요.' },

    // ---- 인물별 장면 A: 내 인물의 1910년대 ----
    { lesson: 1, id: 'L1-07', type: '스토리', char: 1, year: 1912, title: '김만석의 논', art: '🌾🏡',
      text: '김만석은 할아버지 때부터 같은 논에서 농사를 지어 왔어요.\n땅 주인(지주)은 따로 있지만, 이 논을 가꾸는 권리인 **경작권**은 대대로 인정받아 왔지요.\n김만석: 올해도 열심히 지으면 우리 식구 먹고살 수 있겠지?\n그런데 마을에 소문이 돌기 시작했어요. "일본이 땅을 모조리 조사한대!"' },
    { lesson: 1, id: 'L1-07', type: '스토리', char: 2, year: 1912, title: '이순례네 집', art: '👧🌾',
      text: '이순례는 가난한 농사꾼 집의 맏딸이에요.\n동생들을 돌보고, 밭일을 도우며 하루를 보내요.\n이순례: 나도 학교에 가 보고 싶다….\n하지만 집안 형편이 어려워 학교는 꿈도 꾸지 못해요.' },
    { lesson: 1, id: 'L1-07', type: '스토리', char: 3, year: 1912, title: '종로의 작은 가게', art: '🏪',
      text: '박덕수는 경성 종로에서 작은 잡화 가게를 해요.\n박덕수: 장사가 잘되면 언젠가 내 이름을 건 회사를 세울 거야!\n박덕수는 돈을 모아, 직접 물건을 만드는 작은 공장 회사를 차리기로 마음먹었어요.' },
    { lesson: 1, id: 'L1-07', type: '스토리', char: 4, year: 1912, title: '보통학교 첫날', art: '🎒🏫',
      text: '정옥분은 보통학교에 입학했어요.\n교실 앞에 선 선생님은 제복을 입고 허리에 칼을 차고 있었어요.\n정옥분: (작은 목소리로) 선생님이 왜 칼을…?\n시간표를 보니 **일본어** 시간이 가장 많았어요.' },
    { lesson: 1, id: 'L1-07', type: '스토리', char: 5, year: 1912, title: '칼을 받은 선생님', art: '📚🗡️',
      text: '최영길은 보통학교 선생님이에요.\n어느 날 학교에서 제복과 칼을 나누어 주었어요.\n교장: 내일부터 이 옷을 입고, 칼을 차고 수업하시오.\n최영길: 아이들 앞에서 칼을 차라니….' },
    { lesson: 1, id: 'L1-07', type: '스토리', char: 6, year: 1912, title: '사라진 신문', art: '📰❌',
      text: '강은순은 신문 읽기를 좋아하는 소녀예요.\n그런데 즐겨 보던 우리말 신문들이 모두 문을 닫았어요.\n남은 것은 총독부의 입장을 전하는 **매일신보**뿐이에요.\n강은순: 진짜 우리 이야기를 쓰는 기자가 되고 싶어!' },

    { lesson: 1, id: 'L1-08', type: '스토리', year: 1912, title: '토지 조사 사업', art: '📏🗺️',
      text: '1910년부터 1918년까지, 총독부는 전국의 땅을 조사했어요. 이것을 **토지 조사 사업**이라고 해요.\n땅 주인은 정해진 기간 안에, 복잡한 서류로 직접 신고해야 했어요.\n신고되지 않은 땅, 왕실과 관청의 땅, 마을이 함께 쓰던 땅은 **총독부 차지**가 되었어요.\n이 땅의 일부는 **동양 척식 주식회사**나 일본인에게 싸게 넘어갔어요.' },

    { lesson: 1, id: 'L1-09', type: '스토리', year: 1913, title: '회사령', art: '🏭📝',
      text: '총독부는 **회사령**도 만들었어요.\n회사를 세우려면 총독의 **허가**를 받아야 했어요.\n허가는 주로 일본인에게 났고, 한국인이 회사를 세우기는 매우 어려웠어요.\n이렇게 일제는 우리나라의 땅과 산업을 자기들 뜻대로 움직이려 했어요.' },

    // ---- 인물별 장면 B: 정책이 내 인물에게 ----
    { lesson: 1, id: 'L1-10', type: '선택', char: 1, year: 1913, title: '토지 신고 소동', art: '📜😟',
      text: '조사원이 마을에 왔어요. 논의 주인은 지주라서 신고도 지주가 했어요.\n조사원: 이 논의 주인은 지주요. 소작인의 권리는 기록하지 않소.\n김만석: 대대로 지어 온 우리 경작권은요?\n김만석은 어떻게 할까요?',
      options: '조사원에게 경작권을 인정해 달라고 한다 => 조사원: 그런 권리는 법에 없소! 서류에는 지주 이름만 올라갔어요.\n지주를 찾아가 계속 농사짓게 해 달라고 부탁한다 => 지주: 내년부터 소작료를 더 내고, 계약은 1년씩만 하지. 싫으면 다른 사람을 구하겠네. 김만석은 언제 쫓겨날지 모르는 처지가 되었어요.\n만주로 떠나 새 땅을 찾는다 => 많은 농민이 살길을 찾아 만주와 연해주로 떠났어요. 낯선 땅에서의 삶도 무척 힘들었어요.',
      explain: '토지 조사 사업으로 지주의 소유권은 강해졌지만, 농민이 대대로 가져온 **경작권은 인정받지 못했어요.** 많은 농민이 언제든 쫓겨날 수 있는 소작농이 되거나 고향을 떠났어요.' },
    { lesson: 1, id: 'L1-10', type: '선택', char: 2, year: 1916, title: '아버지의 한숨', art: '🍚😢',
      text: '토지 조사가 끝난 뒤, 지주가 소작료를 올렸어요. 수확한 곡식의 절반 넘게 바쳐야 해요.\n아버지: 이대로는 식구들을 굶기겠구나….\n순례는 무엇을 할 수 있을까요?',
      options: '읍내 부잣집에 일하러 간다 => 어린 순례는 남의 집 일을 하며 돈을 벌었어요. 그 시절 많은 아이들이 학교 대신 일터로 갔어요.\n더 열심히 밭일을 돕는다 => 온 식구가 일해도 소작료를 내고 나면 남는 게 거의 없었어요.\n도시에 공장이 생긴다는 소문을 기억해 둔다 => "도시 공장에 가면 돈을 벌 수 있대." 순례는 이 말을 마음에 담아 두었어요. (2차시에 계속!)',
      explain: '토지 조사 사업 뒤 지주에게 유리한 소작 계약이 늘어, 농민의 삶은 더 어려워졌어요.' },
    { lesson: 1, id: 'L1-10', type: '선택', char: 3, year: 1914, title: '회사를 세우려면', art: '🏢🚫',
      text: '박덕수는 회사를 세우려고 총독부에 서류를 냈어요.\n관리: **회사령**에 따라 회사를 세우려면 총독의 허가가 필요하오.\n몇 달 뒤 돌아온 답은 "허가할 수 없음".\n박덕수는 어떻게 할까요?',
      options: '다시 서류를 내고 기다린다 => 또 허가가 나지 않았어요. 한국인이 회사를 세우기는 무척 어려웠어요.\n일본인의 이름을 빌려 회사를 세운다 => 허가는 났지만, 회사의 주인은 사실상 일본인이 되었어요. 박덕수의 꿈과는 거리가 멀었어요.\n작은 가게를 지키며 때를 기다린다 => 박덕수는 가게를 지키며 돈을 모았어요. "언젠가 우리 물건을 우리 손으로 만들 날이 올 거야." (2차시에 계속!)',
      explain: '**회사령(1910)**: 회사를 세울 때 총독의 허가를 받게 해서 **한국인의 회사 설립을 막았어요.** 회사령은 1920년에 없어졌어요.' },
    { lesson: 1, id: 'L1-10', type: '선택', char: 4, year: 1913, title: '배울 수 없는 우리 역사', art: '🗣️✉️',
      text: '수업은 대부분 일본어로 진행되고, 우리 역사는 배울 수 없어요.\n선생님: 학교에서는 \'국어\'(일본어)를 열심히 익혀야 한다.\n옆자리 친구가 몰래 쪽지를 건넸어요. "우리 집에 옛날 우리 역사책이 있어. 보러 올래?"\n옥분은 어떻게 할까요?',
      options: '친구 집에 몰래 가서 책을 본다 => 친구 집에서 몰래 우리 역사책을 읽었어요. 학교에서는 배울 수 없는 이야기였어요.\n들킬까 봐 쪽지를 버린다 => 옥분은 겁이 나서 쪽지를 버렸어요. 그 시절 아이들도 두려움 속에 살았어요.\n서당에 다니는 사촌에게 물어본다 => 사촌: 서당에서는 우리 글과 옛 책을 배울 수 있어. 그런데 총독부가 서당도 감시하기 시작했대.',
      explain: '**제1차 조선 교육령(1911)**: 보통학교는 4년(일본인 학교는 6년)으로 짧게 하고, 일본어 교육을 강화했어요. 일본에 순종하는 사람을 기르려 한 교육이었어요.' },
    { lesson: 1, id: 'L1-10', type: '선택', char: 5, year: 1913, title: '무엇을 가르칠까', art: '🏫🤔',
      text: '교장: 일본에 감사하는 마음을 가르치시오. 조선 역사는 가르치지 마시오.\n아이들의 눈이 최영길을 바라보고 있어요.\n최영길은 어떻게 할까요?',
      options: '시키는 대로만 가르친다 => 수업은 조용히 끝났어요. 하지만 최영길의 마음은 편하지 않았어요.\n수업이 끝난 뒤 아이들에게 우리 역사 이야기를 몰래 들려준다 => 아이들의 눈이 반짝였어요. 들키면 학교에서 쫓겨날 수도 있는 위험한 일이었어요.\n학교를 그만두고 민족 교육을 하는 사립 학교로 간다 => 민족 교육을 하던 사립 학교도 총독부의 감시를 받았고, 많은 학교가 문을 닫아야 했어요.',
      explain: '1910년대 일제는 교사에게도 제복과 칼을 차게 하고, 한국인을 일본에 순종하는 사람으로 만들려는 교육을 했어요. 민족 교육을 하던 사립 학교와 서당도 규칙을 만들어 통제했어요.' },
    { lesson: 1, id: 'L1-10', type: '선택', char: 6, year: 1915, title: '소식지를 만들 수 있을까', art: '🖋️🤫',
      text: '강은순: 우리끼리 작은 소식지를 만들어 돌려 볼까?\n오빠: 큰일 나! 지금은 신문도, 모임도 마음대로 못 해. 헌병이 알면 끌려가.\n강은순은 어떻게 할까요?',
      options: '손으로 쓴 소식지를 친구들과 몰래 돌려 본다 => 몇몇 친구들이 소식지를 돌려 읽었어요. 들키면 큰 벌을 받을 수 있는 위험한 일이었어요.\n공부를 하며 기자가 될 날을 준비한다 => 강은순은 매일 글쓰기 연습을 했어요. (2차시에 계속!)\n매일신보를 읽으며 세상 소식을 듣는다 => 신문에는 총독부를 칭찬하는 기사뿐이었어요. 진짜 사람들의 이야기는 찾을 수 없었어요.',
      explain: '1910년대에는 **언론·출판·집회·결사의 자유**를 빼앗겼어요. 우리말 신문은 문을 닫았고, 총독부의 기관지인 매일신보만 남았어요.' },

    { lesson: 1, id: 'L1-11', type: '퀴즈', year: 1916, title: '확인 퀴즈 ②', art: '❓',
      text: '토지 조사 사업의 결과로 알맞은 것은?',
      options: '농민들의 경작권이 더 튼튼해졌다\n총독부가 많은 땅을 차지하고, 농민은 경작권을 인정받지 못했다\n모든 농민이 자기 땅을 갖게 되었다', answer: '2',
      hint: '김만석과 이순례네 집에 무슨 일이 있었는지 떠올려 보세요. 농민에게 좋아졌을까요?',
      explain: '총독부는 많은 땅을 차지했고, 농민은 대대로 가져온 경작권을 인정받지 못했어요.' },

    { lesson: 1, id: 'L1-12', type: '퀴즈', year: 1916, title: '확인 퀴즈 ③', art: '❓',
      text: '1910년대, 회사를 세우려면 총독의 허가를 받게 해서 한국인이 회사를 세우기 어렵게 만든 법은?',
      options: '회사령\n조선 태형령\n조선 교육령', answer: '1',
      hint: '이름에 ‘회사’가 들어가요!',
      explain: '**회사령**(1910) 때문에 한국인은 회사를 세우기 어려웠어요. 회사령은 1920년에 없어졌어요.' },

    { lesson: 1, id: 'L1-13', type: '스토리', year: 1918, title: '그래도 꺾이지 않았어요', art: '🕯️✊',
      text: '무서운 감시 속에서도 사람들은 몰래 힘을 모았어요.\n나라 안에서는 **대한 광복회** 같은 비밀 단체가 만들어졌어요.\n나라 밖 만주와 연해주에서는 독립운동 기지를 세우고 독립군을 길렀어요.\n{이름}: 언젠가는… 우리도 다시 일어설 수 있을까?' },

    { lesson: 1, id: 'L1-14', type: '대기', year: 1918, title: '잠깐! 모두 함께 가요', art: '⏳', gate: 1,
      text: '다른 모둠을 기다리는 동안, 오늘 우리 인물에게 일어난 가장 억울한 일을 모둠원끼리 한 문장으로 말해 보세요.\n선생님이 문을 열어 주면 정리 퀴즈가 시작돼요.' },

    { lesson: 1, id: 'L1-15', type: '퀴즈', year: 1918, title: '정리 퀴즈 1', art: '⭕❌',
      text: '1910년대에는 헌병이 경찰 일을 맡았다.',
      options: 'O\nX', answer: '1',
      hint: '‘헌병 경찰제’라는 말을 떠올려 보세요.',
      explain: '맞아요. 군대의 경찰인 헌병이 경찰 일을 맡은 **헌병 경찰제**였어요.' },
    { lesson: 1, id: 'L1-16', type: '퀴즈', year: 1918, title: '정리 퀴즈 2', art: '⭕❌',
      text: '조선 태형령은 일본인과 한국인 모두에게 똑같이 적용되었다.',
      options: 'O\nX', answer: '2',
      hint: '장터에서 매를 맞은 사람은 누구였나요?',
      explain: '태형은 **한국인에게만** 적용된 차별적인 형벌이었어요.' },
    { lesson: 1, id: 'L1-17', type: '퀴즈', year: 1918, title: '정리 퀴즈 3', art: '⭕❌',
      text: '토지 조사 사업으로 농민이 대대로 가져온 경작권이 인정되었다.',
      options: 'O\nX', answer: '2',
      hint: '김만석의 경작권은 서류에 기록되었나요?',
      explain: '농민의 **경작권은 인정되지 않았어요.** 그래서 많은 농민이 어려움을 겪었어요.' },
    { lesson: 1, id: 'L1-18', type: '퀴즈', year: 1918, title: '정리 퀴즈 4', art: '⭕❌',
      text: '회사령에 따라 회사를 세우려면 총독의 허가가 필요했다.',
      options: 'O\nX', answer: '1',
      hint: '박덕수가 회사를 세우려 할 때 무엇이 필요했나요?',
      explain: '맞아요. 총독의 **허가제**여서 한국인은 회사를 세우기 어려웠어요.' },
    { lesson: 1, id: 'L1-19', type: '퀴즈', year: 1918, title: '정리 퀴즈 5', art: '⭕❌',
      text: '1910년대에도 사람들은 비밀 단체를 만들어 독립운동을 이어 갔다.',
      options: 'O\nX', answer: '1',
      hint: '‘대한 광복회’를 기억하나요?',
      explain: '맞아요. 대한 광복회 같은 비밀 단체와 나라 밖 독립운동 기지에서 독립운동이 이어졌어요.' },

    { lesson: 1, id: 'L1-20', type: '투표', year: 1918, title: '오늘 수업, 어땠나요?', art: '🗳️',
      text: '모둠원 모두 한 사람씩 차례로 눌러 주세요!',
      options: '😆 정말 재밌었어요\n🙂 재밌었어요\n😐 그냥 그랬어요\n😴 지루했어요' },

    { lesson: 1, id: 'L1-21', type: '스토리', year: 1919, title: '다음 이야기 예고', art: '🔔🇰🇷',
      text: '1919년 3월 1일.\n전국에서 "대한 독립 만세!" 소리가 울려 퍼지기 시작해요.\n그날, {이름}에게는 무슨 일이 일어날까요?\n**2차시에 계속…**' },

    // =============================== 2차시: 1919 ~ 1920년대 「1919, 그날의 단톡방」 ===============================
    // 단톡방 쓰는 법: "이름: 메시지" 한 줄이 말풍선 하나, {이름}: 은 우리 인물(오른쪽),
    //   [속보] 로 시작하면 뉴스 속보, [ ] 안에만 쓰면 날짜 구분선, 이름 없는 줄은 안내 문구
    //   선택지가 있으면 마지막에 답장을 고름: "답장 => 결과 메시지 || 다음 결과 메시지"
    { lesson: 2, id: 'L2-01', type: '스토리', year: 1919, title: '지난 이야기', art: '📖',
      text: '1910년대, 일제는 칼 찬 헌병 경찰로 우리 민족을 억눌렀어요. (**무단 통치**)\n**토지 조사 사업**으로 농민은 경작권을 잃었고, **회사령** 때문에 회사를 세우기도 어려웠어요.\n{이름}도 힘든 시간을 견뎌 왔어요.\n이번 시간에는 1919년으로 가요. 그때 **단톡방**이 있었다면 어땠을까요?\n※ 1919년에는 휴대폰이 없었어요. "그때 단톡방이 있었다면?" 하고 상상해 본 장면이에요.' },

    { lesson: 2, id: 'L2-02', type: '단톡방', year: 1919, title: '💬 우리 동네 소식방', art: '📱',
      text: '[1919년 1월]\n이웃: 큰일 났어요! 고종 황제께서 갑자기 돌아가셨대요 😢\n이웃: 일본이 독살했다는 소문이 돌아요…\n친구: 사람들이 엄청 화가 났어. 장례식 날 전국에서 사람들이 서울로 모인대.\n[1919년 2월]\n[속보] 일본 도쿄의 조선 유학생들이 독립 선언서를 발표했습니다 (2·8 독립 선언)\n친구: 미국 대통령 윌슨이 "모든 민족은 스스로 자기 운명을 정해야 한다"고 했대! (민족 자결주의)\n{이름}: 그럼 우리도…?\n친구: 쉿! 뭔가 큰일이 준비되고 있대.',
      explain: '1919년 초, 고종의 갑작스러운 죽음, **민족 자결주의**, 도쿄 유학생들의 **2·8 독립 선언** 소식이 퍼지며 독립을 향한 마음이 커졌어요.' },

    // ---- 인물별 단톡방: 3·1 운동 직전 ----
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 1, year: 1919, title: '💬 우리 마을 사랑방', art: '📱',
      text: '[1919년 2월 말]\n이장: 서울에 다녀온 사람 말이, 곧 큰일이 있을 거라네.\n훈장: 학생들과 종교인들이 독립을 외치려고 몰래 준비한다더군.\n이웃: 그런데 지주가 또 소작료를 올리겠다고 했어요…\n훈장: 사람이 많이 모이는 장날이 좋겠지.',
      options: '나도 함께하고 싶소. 무엇을 하면 되오? => 훈장: 장날을 기다리게. 태극기를 몰래 그려 두게나. || 이웃: 우리 마을 사람들도 모두 함께할 거예요!\n괜히 나섰다가 헌병에게 잡혀가면 어쩌오 => 이웃: 맞는 말이에요… 그래도 모두가 함께 나선다면 달라지지 않을까요?\n소작료 낼 걱정이 먼저요 => 이장: 땅 걱정, 먹고살 걱정… 결국 나라를 되찾아야 해결될 일 아니겠나.',
      explain: '3·1 운동은 장날을 이용해 농촌까지 퍼져 나갔어요. 붙잡힌 사람 가운데 **농민이 가장 많았을** 만큼 많은 농민이 참여했어요.' },
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 2, year: 1919, title: '💬 공장 기숙사 친구들', art: '📱',
      text: '[1919년 2월 말]\n이순례: 나 드디어 경성 공장에 왔어! 그런데 일이 너무 힘들어…\n친구: 감독 몰래 하는 말인데, 학생 언니들이 3월 1일에 탑골 공원에 모인대.\n친구: 거기서 독립을 외친대! 우리도 갈래?\n언니: 들키면 공장에서 쫓겨날 수도 있어. 조심해.',
      options: '나도 가 볼래! => 친구: 좋아! 우리 같이 가자. 손 꼭 잡고! || 언니: …알았어. 나도 같이 갈게.\n무섭지만 멀리서 지켜볼래 => 친구: 그래도 괜찮아. 보는 것도 기억하는 거야.\n일당이 깎이면 안 되는데… => 언니: 나도 그래. 그래도 우리 같은 사람들이 사람답게 살려면 나라가 있어야 해.',
      explain: '3·1 운동에는 학생·농민·노동자·상인·여성 등 **모든 계층**이 참여했어요. 3월에는 서울의 노동자들도 일을 멈추고 만세 운동에 함께했어요.' },
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 3, year: 1919, title: '💬 종로 상인 모임', art: '📱',
      text: '[1919년 2월 말]\n상인: 도쿄 유학생들이 독립 선언을 했다는 소식 들었소?\n상인: 서울에서도 곧 민족 대표들이 독립을 선언한다던데.\n상인: 우리 상인들은 무엇을 할 수 있겠소?\n상인: 다 같이 가게 문을 닫는 건 어떻소? 장사를 멈춰서 뜻을 보여 주는 거요.',
      options: '우리 가게도 문을 닫겠소 => 상인: 좋소! 장사보다 나라가 먼저요. || 상인: 종로 가게들이 모두 함께하기로 했소!\n손해가 너무 커서 걱정이오 => 상인: 그 마음 알지요. 하지만 지금 하지 않으면 영영 우리 장사를 못 할지도 모르오.\n몰래 독립 선언서를 손님들에게 나눠 주겠소 => 상인: 위험한 일이오. 경찰에게 들키면 감옥이오. 꼭 조심하시오.',
      explain: '3월 초, 서울의 상인들은 일제히 가게 문을 닫는 **철시**로 만세 운동에 함께했어요. 경찰이 강제로 문을 열게 해도 쉽게 따르지 않았어요.' },
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 4, year: 1919, title: '💬 학교 친구들', art: '📱',
      text: '[1919년 2월 말]\n친구: 옥분아, 들었어? 3월 1일에 평양에서도 만세를 부른대!\n친구: 서울이랑 같은 날, 같은 시간에!\n정옥분: 정말? 우리도 할 수 있는 게 있을까?\n친구: 태극기가 필요하대. 그런데 들키면 퇴학이래…',
      options: '태극기를 같이 만들자! => 친구: 좋아! 오늘 밤 몰래 그리자. || 친구: 우리 엄마 치마 천으로 만들면 되겠다!\n부모님께 먼저 여쭤 볼래 => 친구: 우리 엄마도 걱정하셔… 그래도 나는 갈 거야.\n퇴학당할까 봐 무서워 => 친구: 나도 무서워. 그래도 혼자가 아니잖아. 같이 있자.',
      explain: '3월 1일에는 서울뿐 아니라 **평양, 의주, 원산** 등 여러 도시에서 동시에 만세 시위가 일어났어요. 학생들이 큰 역할을 했어요.' },
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 5, year: 1919, title: '💬 선생님 모임', art: '📱',
      text: '[1919년 3월 초]\n동료: 서울에서 3월 1일에 독립 선언서를 읽고 만세를 불렀다는 소식, 들으셨소?\n동료: 대구에서도 학생들이 3월 8일 장날에 서문 시장에서 만세를 부르려 한다오.\n최영길: 우리 학교 학생들도요?\n동료: 칼 찬 교사 노릇은 이제 지긋지긋하오. 우리는 어떻게 하겠소?',
      options: '학생들 곁을 지키겠소 => 동료: 좋소. 아이들이 다치지 않게 함께 있어 줍시다. || 동료: 우리도 태극기를 품고 가겠소.\n선언서를 몰래 나르는 일을 돕겠소 => 동료: 고맙소. 들키면 감옥이오. 부디 조심하시오.\n학교가 문을 닫을까 걱정이오 => 동료: 그 걱정도 맞소. 하지만 아이들은 벌써 마음을 정한 것 같소.',
      explain: '대구에서는 **3월 8일** 학생과 시민들이 서문 시장에서 만세를 불렀어요. 학교의 교사와 학생이 함께 앞장선 곳이 많았어요.' },
    { lesson: 2, id: 'L2-03', type: '단톡방', char: 6, year: 1919, title: '💬 글쓰기 동아리', art: '📱',
      text: '[1919년 2월 말]\n친구: 은순아, 비밀 하나 알려 줄까? 독립 선언서를 몰래 인쇄하고 있대.\n친구: 3월 1일에는 몰래 만든 신문도 나온대. 이름이 "조선 독립 신문"이래!\n강은순: 진짜 우리 이야기를 쓰는 신문이구나…\n친구: 나눠 줄 사람이 필요하대. 들키면 바로 잡혀가지만.',
      options: '내가 신문을 나눠 줄게! => 친구: 우리가 진짜 기자가 되는 거야! || 친구: 옷 속에 숨기면 들키지 않을 거야. 조심해!\n만세 현장을 글로 기록해 둘래 => 친구: 좋은 생각이야. 누군가는 오늘을 기억해야 하니까.\n무서워서 집에 있을래 => 친구: 괜찮아. 대신 들은 이야기를 꼭 기억해 줘.',
      explain: '3월 1일, 몰래 만든 지하 신문 **조선 독립 신문**이 사람들에게 뿌려져 만세 운동 소식을 전했어요.' },

    { lesson: 2, id: 'L2-04', type: '대기', year: 1919, title: '1919년 3월 1일 정오…', art: '🕛', gate: 1,
      text: '모두 같은 날, 같은 시간을 기다리고 있어요.\n선생님의 신호가 오면 함께 1919년 3월 1일로 갑니다!',
      options: '1919년 3월 1일\n“대한 독립 만세!”' },

    { lesson: 2, id: 'L2-05', type: '단톡방', year: 1919, title: '🚨 속보 · 1919년 3월 1일', art: '📱',
      text: '[1919년 3월 1일 오후 2시]\n[속보] 서울 탑골 공원에서 학생과 시민들이 독립 선언서를 읽고 "대한 독립 만세!"를 외치고 있습니다\n친구: 지금 종로 거리가 태극기로 가득해!!\n[속보] 민족 대표 33인, 태화관에서 독립을 선언했습니다\n[속보] 평양·의주·원산 등에서도 같은 시각 만세 시위\n{이름}: 대한 독립 만세!!!\n친구: 대한 독립 만세!!!\n일본 헌병과 경찰이 몰려와 사람들을 잡아가기 시작했어요.' },

    // ---- 인물별 장면: 그날의 나 ----
    { lesson: 2, id: 'L2-06', type: '스토리', char: 1, year: 1919, title: '장날의 만세', art: '🧺🇰🇷',
      text: '4월의 장날, 장터에 마을 사람 수백 명이 모였어요.\n김만석은 몰래 그려 둔 태극기를 꺼냈어요.\n김만석: 대한 독립 만세!\n헌병들이 총을 쏘며 달려왔어요. 이웃 몇 명이 다치고 끌려갔어요.\n김만석: 그래도 우리가 살아 있다는 걸 보여 줬소.' },
    { lesson: 2, id: 'L2-06', type: '스토리', char: 2, year: 1919, title: '처음 외친 만세', art: '🧵🇰🇷',
      text: '이순례는 친구들과 종로 거리로 나갔어요.\n골목마다 "만세!" 소리가 울려 퍼졌어요.\n이순례: (작게) 대한… 독립… 만세! (크게) 대한 독립 만세!\n공장으로 돌아오자 감독이 화를 냈어요. 하지만 순례는 그날을 잊을 수 없었어요.' },
    { lesson: 2, id: 'L2-06', type: '스토리', char: 3, year: 1919, title: '문 닫은 종로', art: '🏪🔒',
      text: '종로의 가게들이 한꺼번에 문을 닫았어요.\n경찰: 당장 가게 문을 열어라!\n박덕수: 장사는 못 해도 마음은 하나요.\n상인들은 끝까지 버텼어요. 거리에는 만세 소리만 가득했어요.' },
    { lesson: 2, id: 'L2-06', type: '스토리', char: 4, year: 1919, title: '품속의 태극기', art: '🎒🇰🇷',
      text: '정옥분은 밤새 그린 태극기를 품고 거리로 나섰어요.\n친구들과 손을 잡고 "대한 독립 만세!"를 외쳤어요.\n일본 경찰이 달려와 친구 한 명을 끌고 갔어요.\n정옥분: 우리는 아무 잘못도 하지 않았는데…' },
    { lesson: 2, id: 'L2-06', type: '스토리', char: 5, year: 1919, title: '서문 시장의 3월 8일', art: '📚🇰🇷',
      text: '대구 서문 시장에 학생과 시민들이 모였어요.\n최영길은 학생들 곁을 지켰어요.\n헌병들이 몰려와 많은 사람을 잡아갔어요. 그중에는 최영길의 제자도 있었어요.\n최영길: 아이들이 이렇게 용감한데, 나는 무엇을 가르쳐야 할까…' },
    { lesson: 2, id: 'L2-06', type: '스토리', char: 6, year: 1919, title: '골목의 신문', art: '📰🤫',
      text: '강은순은 조선 독립 신문을 옷 속에 숨겨 골목골목 나눠 주었어요.\n사람들은 신문을 돌려 읽으며 눈물을 흘렸어요.\n강은순: 이게 바로 진짜 신문이야.\n언젠가 마음껏 진실을 쓰는 기자가 되겠다고 다짐했어요.' },

    { lesson: 2, id: 'L2-07', type: '스토리', year: 1919, title: '전국으로, 세계로', art: '🗺️🔥',
      text: '만세 소리는 두 달 넘게 전국으로 퍼졌어요. 도시에서 농촌으로, 장날을 이용해서요.\n만주·연해주·미국에 사는 동포들도 만세를 불렀어요.\n일제는 총칼로 막았어요. 경기도 화성 **제암리**에서는 주민들을 교회에 가두고 총을 쏘고 불을 질렀어요.\n기록에 따르면 **200만 명 넘게** 참여했고, **7,500여 명**이 목숨을 잃었어요.\n이것이 **3·1 운동**이에요.' },

    { lesson: 2, id: 'L2-08', type: '퀴즈', year: 1919, title: '확인 퀴즈 ①', art: '❓',
      text: '1919년 3월 1일, 학생과 시민들이 독립 선언서를 읽고 만세를 부른 서울의 장소는?',
      options: '탑골 공원\n경복궁\n남산', answer: '1',
      hint: '속보에 나온 "공원" 이름을 떠올려 보세요!',
      explain: '서울 **탑골 공원**에서 독립 선언서를 읽고 만세 시위를 시작했어요.' },

    { lesson: 2, id: 'L2-09', type: '스토리', year: 1919, title: '대한민국 임시 정부', art: '🏛️✨',
      text: '3·1 운동으로 하나로 모인 힘을 이끌 정부가 필요했어요.\n1919년 4월, 중국 **상하이**에 **대한민국 임시 정부**가 세워졌어요.\n나라의 주인은 왕이 아니라 **국민**이라고 정했어요. (민주 공화제)\n오늘날 우리 헌법도 "3·1 운동으로 세워진 대한민국 임시 정부를 잇는다"고 밝히고 있어요.' },

    { lesson: 2, id: 'L2-10', type: '퀴즈', year: 1919, title: '확인 퀴즈 ②', art: '❓',
      text: '1919년 중국 상하이에 세워진, 국민이 나라의 주인인 정부는?',
      options: '대한민국 임시 정부\n조선 총독부\n대한 제국', answer: '1',
      hint: '이름에 오늘 우리나라 이름이 들어 있어요!',
      explain: '**대한민국 임시 정부**는 3·1 운동의 정신을 이어 독립운동을 이끌었어요.' },

    { lesson: 2, id: 'L2-11', type: '글쓰기', year: 1919, title: '내 인물의 메시지', art: '✍️',
      text: '1919년 3월, {이름}이라면 단톡방에 어떤 메시지를 보냈을까요?\n모둠원과 의논해서 한두 문장으로 적어 보세요.\n선생님이 확인한 메시지는 "우리 반 단톡방"에 올라가요.',
      options: '오늘 거리에서 본 것은\n무섭지만 나는\n우리 마을에서도\n대한 독립 만세! 왜냐하면' },

    { lesson: 2, id: 'L2-12', type: '모아보기', year: 1919, title: '💬 우리 반 단톡방', art: '📱', gate: 2,
      text: '다른 모둠 인물들은 어떤 메시지를 보냈을까요?\n선생님이 확인한 메시지가 하나씩 올라와요.' },

    { lesson: 2, id: 'L2-13', type: '스토리', year: 1920, title: '"문화 통치"를 하겠다?', art: '🎭',
      text: '3·1 운동에 놀란 일제는 통치 방식을 바꾸겠다고 했어요. 이것을 **문화 통치**라고 해요.\n헌병 경찰 대신 **보통 경찰**을 두고, **우리말 신문**도 허락했어요.\n선생님들도 더 이상 칼을 차지 않았어요.\n그런데… 정말 달라졌을까요?\n{이름}: 뭔가 이상한데…' },

    // ---- 인물별 장면: 1920년대의 나 ----
    { lesson: 2, id: 'L2-14', type: '스토리', char: 1, year: 1922, title: '쌀은 늘었는데, 밥은 줄었다', art: '🍚📉',
      text: '1920년부터 총독부는 **산미 증식 계획**으로 쌀 생산을 늘렸어요.\n그런데 늘어난 쌀보다 더 많은 쌀이 일본으로 실려 갔어요.\n저수지를 만드는 비용(수리 조합비)과 비료값까지 농민이 떠안았어요.\n김만석: 농사는 더 지었는데, 우리 식구는 잡곡으로 버티는구먼….\n곳곳에서 소작료를 낮춰 달라는 **소작 쟁의**가 일어났어요.' },
    { lesson: 2, id: 'L2-14', type: '스토리', char: 2, year: 1922, title: '방직 공장의 하루', art: '🧵🏭',
      text: '이순례는 경성의 방직 공장에서 하루 12시간 넘게 일해요.\n일본인 노동자보다 훨씬 적은 돈을 받아요.\n감독: 꾸물대지 마! 벌금이다!\n이순례: 우리도 사람이에요….\n1920년대에는 노동 조건을 바꿔 달라는 **노동 쟁의**가 늘어났어요.' },
    { lesson: 2, id: 'L2-14', type: '스토리', char: 3, year: 1922, title: '드디어 내 공장!', art: '👟🏭',
      text: '1920년, 회사령이 없어지자 박덕수는 작은 고무신 공장을 세웠어요.\n하지만 큰 일본 회사들이 값싼 물건을 쏟아냈어요.\n그때 **물산 장려 운동**이 시작됐어요. "조선 사람, 조선 것!" 우리가 만든 물건을 쓰자는 운동이에요.\n박덕수: 우리 손으로 만든 고무신이오! 많이 사 주시오!' },
    { lesson: 2, id: 'L2-14', type: '스토리', char: 4, year: 1922, title: '구멍 난 신문', art: '📰⬜',
      text: '정옥분은 새로 나온 우리말 신문을 읽었어요.\n그런데 기사 곳곳이 하얗게 비어 있어요.\n정옥분: 왜 여기만 비어 있지?\n총독부가 미리 검사(**검열**)해서 마음에 들지 않는 기사를 지운 거예요.' },
    { lesson: 2, id: 'L2-14', type: '스토리', char: 5, year: 1922, title: '칼은 벗었지만', art: '📚🤔',
      text: '1920년대, 최영길은 더 이상 칼을 차지 않아요. 보통학교도 6년으로 늘었어요.\n하지만 수업은 여전히 일본어 중심이에요.\n학교 수가 모자라 많은 아이들이 학교에 다니지 못했어요.\n최영길: 겉모습만 바뀐 건 아닐까?' },
    { lesson: 2, id: 'L2-14', type: '스토리', char: 6, year: 1922, title: '드디어 기자가 되다', art: '🖋️📰',
      text: '1920년, 우리말 신문인 **동아일보**와 **조선일보**가 만들어졌어요.\n강은순은 꿈에 그리던 기자가 되었어요!\n그런데 기사를 쓰면 총독부가 먼저 검사했어요.\n편집장: 이 기사는 삭제됐네. 이러다 신문을 아예 못 낼 수도 있어. (정간)\n강은순: 신문은 생겼는데, 진실은 마음대로 못 쓰는구나….' },

    { lesson: 2, id: 'L2-15', type: '분류', year: 1922, title: '진짜 바뀐 걸까?', art: '🔍',
      text: '문화 통치에서 일제가 바꾼 것들이에요.\n카드를 하나씩 보고, **실제로 바뀐 것**인지 **겉으로만 바뀐 것**인지 모둠원과 의논해서 골라 보세요.',
      options: '헌병 경찰을 보통 경찰로 바꿈 => 겉으로만 바뀐 것 => 경찰서와 경찰 수는 오히려 3배 넘게 늘어 감시가 더 촘촘해졌어요.\n관리와 교사가 제복과 칼을 벗음 => 실제로 바뀐 것 => 실제로 없어졌어요. 하지만 감시와 차별은 계속되었어요.\n우리말 신문 발행을 허락함 => 겉으로만 바뀐 것 => 기사를 미리 검열해 지우고, 신문을 정간시켰어요.\n회사령을 없앰 (허가제 → 신고제) => 실제로 바뀐 것 => 회사를 세우기 쉬워졌어요. 하지만 일본 큰 회사들이 더 많이 들어왔어요.\n모임과 단체를 일부 허락함 => 겉으로만 바뀐 것 => 1925년 치안 유지법을 만들어 독립운동가를 잡아들였어요.\n보통학교를 6년으로 늘림 => 실제로 바뀐 것 => 다만 학교 수가 적어 다니지 못하는 아이들이 많았어요.\n한국인도 지방 회의에 참여하게 함 => 겉으로만 바뀐 것 => 결정할 권한이 없는 회의였고, 주로 친일 인사가 참여했어요.\n군인이 아닌 사람도 총독이 될 수 있게 함 => 겉으로만 바뀐 것 => 실제로는 광복 때까지 군인 출신이 아닌 총독은 한 명도 없었어요.',
      explain: '문화 통치는 겉으로는 부드러워 보였지만, 실제로는 감시와 통제를 더 교묘하게 하고 우리 민족을 갈라놓으려는(**민족 분열 통치**) 것이었어요.' },

    { lesson: 2, id: 'L2-16', type: '퀴즈', year: 1922, title: '정리 퀴즈 1', art: '⭕❌',
      text: '문화 통치 시기에 경찰 수는 오히려 늘어났다.',
      options: 'O\nX', answer: '1',
      hint: '분류 카드 첫 번째를 떠올려 보세요.',
      explain: '맞아요. 보통 경찰로 바꾸면서 경찰서와 경찰 수는 **3배 넘게** 늘었어요.' },
    { lesson: 2, id: 'L2-17', type: '퀴즈', year: 1922, title: '정리 퀴즈 2', art: '⭕❌',
      text: '우리말 신문이 허락된 뒤에는 기사를 마음대로 쓸 수 있었다.',
      options: 'O\nX', answer: '2',
      hint: '정옥분이 본 신문은 어땠나요?',
      explain: '총독부가 **검열**해서 기사를 지우고, 신문을 정간시키기도 했어요.' },
    { lesson: 2, id: 'L2-18', type: '퀴즈', year: 1922, title: '정리 퀴즈 3', art: '❓',
      text: '3·1 운동 이후, 겉으로만 부드럽게 바꾼 일제의 통치 방식은?',
      options: '문화 통치\n무단 통치\n민족 말살 통치', answer: '1',
      hint: '오늘 카드 분류의 주제였어요!',
      explain: '1920년대의 통치 방식은 **문화 통치**예요. 겉모습만 부드러웠지요.' },

    { lesson: 2, id: 'L2-19', type: '투표', year: 1922, title: '오늘 수업, 어땠나요?', art: '🗳️',
      text: '모둠원 모두 한 사람씩 차례로 눌러 주세요!',
      options: '😆 정말 재밌었어요\n🙂 재밌었어요\n😐 그냥 그랬어요\n😴 지루했어요' },

    { lesson: 2, id: 'L2-20', type: '스토리', year: 1923, title: '다음 이야기 예고', art: '🕵️',
      text: '겉으로는 부드러워졌지만, 감시는 더 촘촘해졌어요.\n그래도 사람들은 포기하지 않았어요. 몰래 모이고, 힘을 합치고, 목숨을 걸었어요.\n의열단, 신간회, 한인 애국단, 한국광복군…\n다음 시간, 우리 모둠은 **비밀 요원**이 되어 작전을 펼칩니다!\n**3차시 「비밀결사 작전」에 계속…**' },

    // =============================== 3차시 「비밀결사 작전」 ===============================
    { lesson: 3, id: 'L3-01', type: '스토리', year: 1923, title: '작전 브리핑', art: '🕵️📁',
      text: '1920년대, 일제의 감시는 더 촘촘해졌어요. 하지만 독립운동은 멈추지 않았어요.\n오늘 우리 모둠은 **비밀 요원**이에요.\n독립운동가들이 남긴 **비밀 금고 4개**를 차례로 열어, 그 이야기를 지켜 내야 해요.\n금고 비밀번호는 **이야기 속에 숨어 있어요.** 모둠원과 함께 꼼꼼히 읽어요!\n{이름}: 좋아, 작전 시작이다!' },

    // ---- 금고 1: 의열단 ----
    { lesson: 3, id: 'L3-02', type: '스토리', year: 1923, title: '작전 1 · 의열단', art: '💣📜',
      text: '1919년 11월, 만주에서 **김원봉** 등이 **의열단**을 만들었어요.\n의열단은 일제의 기관을 부수고 높은 관리를 처단하는 **무장 투쟁**을 했어요.\n1921년 김익상은 조선 총독부에, 1923년 김상옥은 종로 경찰서에 폭탄을 던졌어요.\n1926년 나석주는 우리 땅을 빼앗던 **동양 척식 주식회사**에 폭탄을 던졌어요.\n1923년, 신채호는 의열단의 뜻을 담아 **「조선 혁명 선언」**을 썼어요.\n"폭력으로 일제를 몰아내자!"는 이 선언은 의열단의 행동 지침이 되었어요.' },
    { lesson: 3, id: 'L3-03', type: '암호', year: 1923, title: '🔐 금고 1', art: '🔐',
      text: '금고 앞에 찢어진 종이가 붙어 있어요.\n**「조선 ○○ 선언」** — 빈칸 두 글자가 비밀번호예요.',
      options: '🗂️ 단서 1: 신채호가 1923년에 쓴 글이에요.\n🗂️ 단서 2: 의열단의 행동 지침이 되었어요.\n🗂️ 단서 3: "세상을 완전히 뒤집어 바꾼다"는 뜻의 낱말이에요.',
      answer: '혁명', hint: '작전 1 이야기의 마지막 두 문장을 다시 읽어 보세요.',
      explain: '의열단은 신채호의 **「조선 혁명 선언」**을 행동 지침으로 삼아 일제 식민 통치 기관을 공격했어요.' },

    // ---- 금고 2: 신간회 ----
    { lesson: 3, id: 'L3-04', type: '스토리', year: 1927, title: '작전 2 · 신간회', art: '🤝',
      text: '1920년대에는 독립운동을 하는 생각이 여러 갈래로 나뉘었어요. (민족주의, 사회주의)\n"서로 다투면 일제만 좋아한다. 힘을 합치자!"\n1927년 2월, 두 쪽이 손을 잡고 **신간회**를 만들었어요. 일제 강점기 **가장 큰 합법 단체**였어요.\n같은 해 5월에는 여성 단체 **근우회**도 만들어졌어요.\n1929년 **광주 학생 항일 운동**이 일어나자, 신간회는 조사단을 보내 학생들을 도왔어요.' },
    { lesson: 3, id: 'L3-05', type: '암호', year: 1927, title: '🔐 금고 2', art: '🔢',
      text: '이번 금고는 **숫자 4자리** 자물쇠예요.\n**신간회가 만들어진 해**가 비밀번호예요.',
      options: '🗂️ 단서 1: 민족주의와 사회주의가 손을 잡은 해예요.\n🗂️ 단서 2: 근우회도 같은 해에 만들어졌어요.\n🗂️ 단서 3: 광주 학생 항일 운동(1929)보다 2년 앞서요.',
      answer: '1927', hint: '작전 2 이야기에서 "년 2월"을 찾아보세요.',
      explain: '**신간회(1927)**는 민족주의와 사회주의 세력이 힘을 합친 **민족 협동 전선**이었어요. 전국에 140여 개 지회가 생겼어요.' },

    // ---- 금고 3: 한인 애국단 ----
    { lesson: 3, id: 'L3-06', type: '스토리', year: 1932, title: '작전 3 · 한인 애국단', art: '🎯',
      text: '1930년대 초, 상하이의 대한민국 임시 정부는 힘든 시기를 보내고 있었어요.\n1931년, **김구**는 비밀 단체 **한인 애국단**을 만들었어요.\n1932년 1월, **이봉창**은 일본 도쿄에서 일왕이 탄 마차에 폭탄을 던졌어요.\n1932년 4월 29일, **윤봉길**은 상하이 **훙커우 공원**에서 열린 일본군 행사장에 폭탄을 던졌어요.\n이 일로 중국 정부가 대한민국 임시 정부를 적극적으로 돕게 되었어요.' },
    { lesson: 3, id: 'L3-07', type: '암호', year: 1932, title: '🔐 금고 3', art: '🔐',
      text: '금고에 낡은 사진 한 장이 끼워져 있어요.\n사진 뒤에는 "**1932. 4. 29. 상하이**"라고 적혀 있어요.\n이날 의거를 일으킨 **사람의 이름**이 비밀번호예요.',
      options: '🗂️ 단서 1: 한인 애국단 단원이에요.\n🗂️ 단서 2: 훙커우 공원에서 폭탄을 던졌어요.\n🗂️ 단서 3: 이름은 세 글자, 성은 "윤"이에요.',
      answer: '윤봉길', hint: '작전 3 이야기에서 "4월 29일"이 나오는 문장을 찾아보세요.',
      explain: '**윤봉길 의거(1932)** 이후 중국 정부가 임시 정부를 적극 지원했고, 이는 훗날 **한국광복군**을 만드는 바탕이 되었어요.' },

    // ---- 민족 말살 통치 ----
    { lesson: 3, id: 'L3-08', type: '스토리', year: 1938, title: '이름도, 말도 빼앗으려 하다', art: '⛓️',
      text: '1937년 일본이 중국과 전쟁을 일으키면서 일제는 우리 민족을 **일본인으로 만들려고** 했어요. 이것을 **민족 말살 통치**라고 해요.\n매일 **황국 신민 서사**를 외우게 하고, 일본 신사에 **참배**하라고 강요했어요.\n학교에서 우리말 수업을 없애고, 1940년에는 성과 이름을 일본식으로 바꾸게 했어요. (**창씨개명**)\n전쟁에 필요하다며 쌀과 놋그릇을 빼앗고(**공출**), 많은 사람을 탄광·공장·전쟁터로 끌고 갔어요. (**강제 동원**)\n어린 여성들까지 끌려가 일본군 **‘위안부’**로 큰 고통을 겪었어요. 피해자들은 지금도 진실과 사과를 요구하고 있어요.\n※ 이 장면은 잠시 멈추어 마음으로 기억하는 시간이에요.' },

    // ---- 인물별 장면: 1940년의 나 ----
    { lesson: 3, id: 'L3-09', type: '스토리', char: 1, year: 1940, title: '빼앗긴 쌀, 끌려간 아들', art: '🌾⛓️',
      text: '가을걷이를 했지만, 면사무소 사람들이 와서 쌀을 거의 다 가져갔어요. (공출)\n부엌의 놋그릇과 숟가락까지 무기를 만든다며 가져갔어요.\n얼마 뒤, 아들에게 일본 탄광으로 가라는 통지서가 왔어요. (징용)\n아들: 아버지, 꼭 살아서 돌아올게요.\n김만석: …….' },
    { lesson: 3, id: 'L3-09', type: '스토리', char: 2, year: 1940, title: '군복을 만드는 공장', art: '🧵🪖',
      text: '이순례가 일하는 방직 공장은 이제 **군복**을 만드는 공장이 되었어요.\n일하는 시간은 더 길어졌고, 공장 안에서는 일본어만 쓰라고 했어요.\n감독: 전쟁에 이기려면 더 빨리 일해!\n동네의 어린 소녀들이 "일본 공장에 가면 돈도 벌고 공부도 시켜 준다"는 말을 듣고 떠났다는 소식이 들려요.\n이순례: 그 말… 믿어도 되는 걸까?' },
    { lesson: 3, id: 'L3-09', type: '스토리', char: 3, year: 1940, title: '이름을 바꾸라고?', art: '🏪📛',
      text: '고무가 전쟁에 쓰인다며 박덕수의 고무신 공장에는 원료가 들어오지 않아요.\n관리: 일본식 이름으로 바꾸지 않으면 물건 배급을 받을 수 없소.\n박덕수: "덕수"는 아버지가 지어 주신 이름이오….\n이웃들도 하나둘 어쩔 수 없이 이름을 바꾸고 있어요.' },
    { lesson: 3, id: 'L3-09', type: '스토리', char: 4, year: 1940, title: '밤에 배우는 한글', art: '🎒🌙',
      text: '어른이 된 정옥분에게는 보통학교에 다니는 딸이 있어요.\n딸: 엄마, 오늘 학교에서 우리말을 썼다고 벌을 받았어요.\n딸: 아침마다 일본 말로 "황국 신민 서사"를 외워야 해요.\n그날 밤부터 정옥분은 딸에게 몰래 한글을 가르치기 시작했어요.\n정옥분: 이름도 말도 잊으면 안 돼. 이게 우리야.' },
    { lesson: 3, id: 'L3-09', type: '스토리', char: 5, year: 1940, title: '몰래 모은 낱말', art: '📚🤫',
      text: '최영길의 학교에서는 조선어 수업이 사라졌어요. 교장은 학생들을 데리고 신사 참배를 가라고 했어요.\n그때 **조선어 학회**가 전국의 우리말 낱말을 모아 사전을 만든다는 소식을 들었어요.\n최영길은 학생들과 고향 말을 몰래 모아 보냈어요.\n1942년, 일제는 조선어 학회 회원들을 잡아 가두었어요. (조선어 학회 사건)\n최영길: 말을 지키는 것도 독립운동이다.' },
    { lesson: 3, id: 'L3-09', type: '스토리', char: 6, year: 1940, title: '마지막 신문', art: '📰🚫',
      text: '1927년, 강은순은 근우회에 들어가 여성들의 목소리를 기사로 썼어요.\n하지만 1940년 8월, 일제는 **동아일보**와 **조선일보**를 문 닫게 했어요. (폐간)\n편집장: 오늘이 마지막 신문이네.\n강은순은 마지막 신문을 품에 안았어요.\n강은순: 신문은 사라져도, 기록은 남길 거야.' },

    { lesson: 3, id: 'L3-10', type: '선택', year: 1940, title: '창씨개명, 어떻게 할까?', art: '📛',
      text: '1940년, 일제는 성과 이름을 일본식으로 바꾸라고 강요했어요.\n바꾸지 않으면 아이가 학교에 못 가고, 식량 배급도 끊길 수 있어요.\n{이름}이라면 어떻게 했을까요? 모둠원과 이야기해 보세요.',
      options: '끝까지 이름을 지킨다 => 감시가 심해지고 배급도 끊겼어요. 그래도 이름을 지킨 사람들이 있었어요.\n아이를 위해 어쩔 수 없이 바꾼다 => 많은 사람이 가족을 지키려고 눈물을 삼키며 이름을 바꿨어요.\n고향 이름을 넣어 뿌리를 남긴다 => 어떤 사람들은 본관(고향)의 이름을 넣어 집안의 뿌리를 남기려 했어요.',
      explain: '창씨개명은 우리 민족의 뿌리를 없애려는 **민족 말살 정책**이었어요. 이름을 바꾼 사람이 많았던 것은 **강요** 때문이었어요. 어느 쪽을 골라도 고통스러운, 선택할 수 없는 선택이었어요.' },

    // ---- 금고 4: 한국광복군 ----
    { lesson: 3, id: 'L3-11', type: '스토리', year: 1940, title: '작전 4 · 한국광복군', art: '🪖🇰🇷',
      text: '1940년 9월, 대한민국 임시 정부는 중국 충칭에서 **한국광복군**을 만들었어요. (총사령관 지청천)\n1941년, 임시 정부는 일본에 **선전 포고**를 하고 연합국과 함께 싸웠어요.\n광복군은 인도·미얀마 전선에서 영국군과 함께 작전을 펼쳤어요.\n그리고 미국과 함께 비밀 훈련을 받으며, 우리 땅으로 들어가 일본군을 몰아낼 **국내 진공 작전**을 준비했어요.\n하지만 1945년 8월, 작전을 펼치기 직전에 일본이 항복했어요.' },
    { lesson: 3, id: 'L3-12', type: '암호', year: 1945, title: '🔐 마지막 금고', art: '🗝️',
      text: '마지막 금고예요!\n광복군이 미국과 함께 준비한 작전의 이름은 **「○○ ○○ 작전」** 이에요.\n빈칸 네 글자가 비밀번호예요.',
      options: '🗂️ 단서 1: 우리 땅(나라 안)으로 들어가는 작전이에요.\n🗂️ 단서 2: "나라 안" = ○○\n🗂️ 단서 3: "공격해 들어감" = ○○',
      answer: '국내진공|국내진공작전', hint: '작전 4 이야기의 네 번째 문장을 다시 읽어 보세요.',
      explain: '한국광복군은 **국내 진공 작전**을 준비했지만, 일본이 먼저 항복해 실행하지 못했어요. 그래도 우리 민족이 끝까지 스스로 싸웠다는 증거예요.' },

    // ---- 광복 ----
    { lesson: 3, id: 'L3-13', type: '대기', year: 1945, title: '모든 금고가 열렸어요!', art: '🗝️✨', gate: 1,
      text: '작전 성공! 금고 4개를 모두 열었어요.\n다른 모둠도 금고를 다 열 때까지 기다려요.\n선생님의 신호가 오면 다 함께 1945년으로 갑니다!',
      options: '1945년 8월 15일\n광복 — 우리는 해방되었다!' },
    { lesson: 3, id: 'L3-14', type: '스토리', year: 1945, title: '1945년 8월 15일, 광복', art: '🇰🇷🎉',
      text: '1945년 8월 15일, 일본이 항복했어요. 35년 만에 **광복**을 맞았어요.\n거리마다 사람들이 태극기를 들고 나와 "만세!"를 외쳤어요.\n광복은 연합국의 승리 덕분이기도 하지만, 그 바탕에는 **끝까지 포기하지 않은 우리 민족의 독립운동**이 있었어요.\n3·1 운동, 임시 정부, 의열단, 신간회, 한인 애국단, 한국광복군… 그리고 이름과 말을 지킨 수많은 사람들.\n{이름}도 그 시간을 살아 냈어요.' },
    { lesson: 3, id: 'L3-15', type: '글쓰기', year: 1945, title: '내 인물의 1945년 8월 15일', art: '✍️',
      text: '3차시 동안 {이름}의 삶을 따라왔어요.\n**{이름}은 1945년 8월 15일을 어떻게 맞았을까요?**\n무엇을 보고, 누구를 떠올리고, 어떤 말을 했을지 모둠원과 상상해서 적어 보세요.',
      options: '그날 {이름}은\n가장 먼저 떠오른 사람은\n{이름}이 외친 한마디는\n35년을 견뎌 낸 {이름}은' },
    { lesson: 3, id: 'L3-16', type: '대기', year: 1945, title: '📝 사후 진단 퀴즈', art: '📱', gate: 2,
      text: '이제 각자 **휴대폰**을 꺼내요.\n1차시 처음에 풀었던 **진단 퀴즈**를 한 번 더 풀어요. 얼마나 알게 되었는지 확인해요!\n모두 풀고 나면 선생님이 열어 줘요.' },
    { lesson: 3, id: 'L3-17', type: '투표', year: 1945, title: '오늘 수업, 어땠나요?', art: '🗳️',
      text: '모둠원 모두 한 사람씩 차례로 눌러 주세요!',
      options: '😆 정말 재밌었어요\n🙂 재밌었어요\n😐 그냥 그랬어요\n😴 지루했어요' },
    { lesson: 3, id: 'L3-18', type: '스토리', year: 1945, title: '작전 완료', art: '🎖️',
      text: '3차시 동안 {이름}으로 1910년부터 1945년까지 살아 보았어요.\n빼앗긴 땅, 그날의 만세, 겉만 바뀐 통치, 빼앗길 뻔한 이름과 말.\n그 속에서도 사람들은 저마다의 자리에서 나라를 되찾으려 애썼어요.\n다른 모둠의 인물은 1945년 8월 15일을 어떻게 맞았는지 이야기 나눠 보세요.\n**수고했어요, 요원 여러분!** 🎖️' }
  ]
};

if (typeof module !== 'undefined' && module.exports) module.exports = SEED;


// ===== server/sheet-store.js =====
/*
 * sheet-store.js — Google 시트 저장소 (Apps Script 전용)
 * 자주 읽는 값은 CacheService에 두고, 쓰기는 시트에 바로 기록합니다.
 */
var SHEETS = {
  settings: '설정',
  scenes: '콘텐츠',
  characters: '인물',
  diag: '진단문항',
  groups: '모둠',
  logs: '기록',
  subs: '제출물',
  diagRes: '진단결과'
};

var TABLE_HEADERS = {
  settings: ['키', '값', '설명'],
  groups: ['반', '모둠', '인물', '모둠원', '현재 장면', '도장', '수정 시각', '데이터(고치지 마세요)'],
  logs: ['시간', '반', '차시', '모둠', '인물', '장면ID', '종류', '값', '첫 시도 정답', '시도 횟수'],
  subs: ['ID', '시간', '반', '차시', '모둠', '인물', '장면ID', '내용', '상태'],
  diagRes: ['키', '시간', '반', '단계', '번호', '이름', '점수', '문항 수', '답(JSON)', '정오(JSON)']
};

var SETTING_NOTES = {
  pin: '교사 화면 PIN (숫자 4자리 권장)',
  'class': '지금 수업 중인 반 (교사 화면에서 바꿈)',
  lesson: '지금 차시 (교사 화면에서 바꿈)',
  gates: '차시별로 열린 대기 단계 (교사 화면에서 바꿈)',
  event: '전체 화면 이벤트 내용',
  eventOn: '전체 화면 이벤트 표시 여부',
  timerEnd: '타이머 끝나는 시각',
  quizMode: '진단 퀴즈 상태: off / pre / post',
  contentVersion: '콘텐츠 버전 (콘텐츠 새로고침 때 1씩 올라감)'
};

var SheetStore = (function () {
  var cache = CacheService.getScriptCache();
  var TTL = 21600; // 6시간
  var SETTINGS_TTL = 60; // 설정은 시트에서 직접 고칠 수 있으니 1분마다 시트에서 다시 읽음

  function book() {
    var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    if (id) return SpreadsheetApp.openById(id);
    return SpreadsheetApp.getActiveSpreadsheet();
  }
  function sheet(key) {
    var sh = book().getSheetByName(SHEETS[key]);
    if (!sh) throw new Error('시트 탭 "' + SHEETS[key] + '"이(가) 없어요. setup을 먼저 실행해 주세요.');
    return sh;
  }
  function values(key) {
    var sh = sheet(key);
    var last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  }

  // 100KB 제한을 넘을 수 있는 값은 나누어 저장
  function putBig(key, obj) {
    var s = JSON.stringify(obj);
    var size = 90000;
    var n = Math.ceil(s.length / size) || 1;
    var map = {};
    for (var i = 0; i < n; i++) map[key + '_' + i] = s.substr(i * size, size);
    map[key + '_n'] = String(n);
    cache.putAll(map, TTL);
  }
  function getBig(key) {
    var n = cache.get(key + '_n');
    if (!n) return null;
    var keys = [];
    for (var i = 0; i < Number(n); i++) keys.push(key + '_' + i);
    var got = cache.getAll(keys);
    var s = '';
    for (var j = 0; j < keys.length; j++) {
      if (got[keys[j]] === undefined || got[keys[j]] === null) return null;
      s += got[keys[j]];
    }
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function getJson(key) { var v = cache.get(key); if (!v) return null; try { return JSON.parse(v); } catch (e) { return null; } }
  function putJson(key, obj, ttl) { try { cache.put(key, JSON.stringify(obj), ttl || TTL); } catch (e) { cache.remove(key); } }

  function readTable(key) {
    var heads = Core.HEADERS[key];
    var sh = sheet(key);
    var last = sh.getLastRow();
    if (last < 2) return [];
    var data = sh.getRange(1, 1, last, sh.getLastColumn()).getValues();
    var head = data[0].map(function (h) { return String(h).trim(); });
    var col = {};
    heads.forEach(function (pair) { col[pair[0]] = head.indexOf(pair[1]); });
    return data.slice(1).map(function (row) {
      var o = {};
      heads.forEach(function (pair) { var i = col[pair[0]]; o[pair[0]] = i >= 0 ? row[i] : ''; });
      return o;
    });
  }

  function toMs(v) { return v instanceof Date ? v.getTime() : Number(v) || 0; }

  // 콘텐츠 탭에서 n차시 줄만 기본 내용(SEED)으로 바꿈. 다른 차시 줄(선생님이 고친 내용)은 그대로 둠.
  function replaceLesson(n) {
    var heads = Core.HEADERS.scenes;
    var sh = sheet('scenes');
    var last = sh.getLastRow();
    var width = Math.max(heads.length, sh.getLastColumn());
    var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
    var lessonCol = head.indexOf('차시');
    if (lessonCol < 0) throw new Error('콘텐츠 탭에 "차시" 머리글이 없어요.');
    var rows = last >= 2 ? sh.getRange(2, 1, last - 1, width).getValues() : [];
    var keep = rows.filter(function (r) { return Number(r[lessonCol]) !== n && r.some(function (v) { return String(v).trim() !== ''; }); });
    var col = heads.map(function (p) { return head.indexOf(p[1]); });
    var add = SEED.scenes.filter(function (r) { return Number(r.lesson) === n; }).map(function (r) {
      var row = [];
      for (var i = 0; i < width; i++) row.push('');
      heads.forEach(function (p, i) { if (col[i] >= 0) { var v = r[p[0]]; row[col[i]] = v === undefined || v === null ? '' : String(v); } });
      return row;
    });
    if (!add.length) throw new Error(n + '차시 기본 내용이 없어요.');
    var all = keep.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : String(v); }); }).concat(add);
    if (last >= 2) sh.getRange(2, 1, last - 1, width).clearContent();
    var range = sh.getRange(2, 1, all.length, width);
    range.setNumberFormat('@');
    range.setValues(all);
    range.setWrap(true).setVerticalAlignment('top');
    return { lesson: n, added: add.length, kept: keep.length };
  }

  return {
    replaceLesson: replaceLesson,
    // ---------- 설정 ----------
    getSettings: function () {
      var c = getJson('settings');
      if (c) return c;
      var o = {};
      values('settings').forEach(function (r) { if (String(r[0]).trim()) o[String(r[0]).trim()] = r[1]; });
      putJson('settings', o, SETTINGS_TTL);
      return o;
    },
    // 시트의 설정 탭을 직접 고쳤을 때 바로 다시 읽기
    reloadSettings: function () {
      cache.remove('settings');
      return this.getSettings();
    },
    setSettings: function (patch) {
      var sh = sheet('settings');
      var rows = values('settings');
      var index = {};
      rows.forEach(function (r, i) { index[String(r[0]).trim()] = i + 2; });
      var cur = this.getSettings();
      Object.keys(patch).forEach(function (k) {
        var v = patch[k];
        var cell = typeof v === 'object' ? JSON.stringify(v) : String(v);
        if (index[k]) sh.getRange(index[k], 2).setValue(cell);
        else { sh.appendRow([k, cell, SETTING_NOTES[k] || '']); index[k] = sh.getLastRow(); }
        cur[k] = cell;
      });
      putJson('settings', cur, SETTINGS_TTL);
    },

    // ---------- 콘텐츠 ----------
    getContent: function () {
      var c = getBig('content');
      if (c) return c;
      c = { scenes: readTable('scenes'), characters: readTable('characters'), diag: readTable('diag') };
      putBig('content', c);
      return c;
    },
    reloadContent: function () {
      var n = cache.get('content_n');
      cache.remove('content_n');
      if (n) for (var i = 0; i < Number(n); i++) cache.remove('content_' + i);
      cache.remove('settings');
    },

    // ---------- 모둠 ----------
    getGroups: function (cls) {
      var c = getJson('groups_' + cls);
      if (c) return c;
      var list = [];
      values('groups').forEach(function (r) {
        if (String(r[0]) !== String(cls)) return;
        try { list.push(JSON.parse(r[7])); } catch (e) {}
      });
      list.sort(function (a, b) { return a.group - b.group; });
      putJson('groups_' + cls, list);
      return list;
    },
    putGroup: function (g) {
      var list = this.getGroups(g.cls).filter(function (x) { return x.group !== g.group; });
      list.push(g);
      list.sort(function (a, b) { return a.group - b.group; });
      putJson('groups_' + g.cls, list);
      var sh = sheet('groups');
      var rows = values('groups');
      var rowNo = 0;
      rows.forEach(function (r, i) { if (String(r[0]) === String(g.cls) && Number(r[1]) === g.group) rowNo = i + 2; });
      var line = [g.cls, g.group, g.char, (g.members || []).join(', '), g.title || g.sceneId || '', g.stamps || 0, new Date(g.updated || Date.now()), JSON.stringify(g)];
      if (rowNo) sh.getRange(rowNo, 1, 1, line.length).setValues([line]);
      else sh.appendRow(line);
    },
    touch: function (cls, group, t) { cache.put('seen_' + cls + '_' + group, String(t), TTL); },
    getSeen: function (cls) {
      var keys = [];
      for (var i = 1; i <= 12; i++) keys.push('seen_' + cls + '_' + i);
      var got = cache.getAll(keys);
      var o = {};
      for (var j = 1; j <= 12; j++) { var v = got['seen_' + cls + '_' + j]; if (v) o[j] = Number(v); }
      return o;
    },

    // ---------- 기록 ----------
    appendLogs: function (rows) {
      var sh = sheet('logs');
      var data = rows.map(function (l) {
        return [new Date(l.time), l.cls, l.lesson, l.group, l.char, l.sceneId, l.type, l.value, l.correct, l.tries];
      });
      sh.getRange(sh.getLastRow() + 1, 1, data.length, data[0].length).setValues(data);
    },
    getLogs: function () {
      return values('logs').map(function (r) {
        return {
          time: toMs(r[0]), cls: String(r[1]), lesson: Number(r[2]), group: Number(r[3]), char: Number(r[4]),
          sceneId: String(r[5]), type: String(r[6]), value: String(r[7]), correct: String(r[8]), tries: String(r[9])
        };
      });
    },

    // ---------- 제출물 ----------
    putSubmission: function (sub) {
      var sh = sheet('subs');
      var rows = values('subs');
      var rowNo = 0;
      rows.forEach(function (r, i) { if (String(r[0]) === sub.id) rowNo = i + 2; });
      var line = [sub.id, new Date(sub.time), sub.cls, sub.lesson, sub.group, sub.char, sub.sceneId, sub.text, sub.status];
      if (rowNo) sh.getRange(rowNo, 1, 1, line.length).setValues([line]);
      else sh.appendRow(line);
      cache.remove('subs_' + sub.cls);
    },
    getSubmissions: function (cls) {
      var c = getJson('subs_' + cls);
      if (c) return c;
      var list = values('subs').filter(function (r) { return String(r[2]) === String(cls); }).map(function (r) {
        return {
          id: String(r[0]), time: toMs(r[1]), cls: String(r[2]), lesson: Number(r[3]), group: Number(r[4]),
          char: Number(r[5]), sceneId: String(r[6]), text: String(r[7]), status: String(r[8]) || '대기'
        };
      });
      putJson('subs_' + cls, list, 20); // 시트에서 직접 상태를 바꿔도 20초 안에 반영
      return list;
    },

    // ---------- 진단 퀴즈 ----------
    putDiag: function (rec) {
      var line = [rec.key, new Date(rec.time), rec.cls, rec.phase === 'pre' ? '사전' : '사후', rec.number, rec.name,
        rec.score, rec.total, JSON.stringify(rec.answers), JSON.stringify(rec.marks)];
      sheet('diagRes').appendRow(line); // appendRow는 동시에 여러 명이 불러도 줄이 겹치지 않음
    },
    getDiag: function () {
      var latest = {};
      values('diagRes').forEach(function (r) { if (String(r[0])) latest[String(r[0])] = r; }); // 같은 학생은 마지막 제출만
      return Object.keys(latest).map(function (k) { return latest[k]; }).map(function (r) {
        var marks = [], answers = [];
        try { marks = JSON.parse(r[9]); } catch (e) {}
        try { answers = JSON.parse(r[8]); } catch (e) {}
        return {
          key: String(r[0]), time: toMs(r[1]), cls: String(r[2]), phase: String(r[3]) === '사전' ? 'pre' : 'post',
          number: Number(r[4]), name: String(r[5]), score: Number(r[6]), total: Number(r[7]), answers: answers, marks: marks
        };
      });
    },

    // ---------- 반 초기화 ----------
    clearClass: function (cls) {
      var self = this;
      [['groups', 0], ['logs', 1], ['subs', 2], ['diagRes', 2]].forEach(function (t) {
        var sh = sheet(t[0]);
        var rows = values(t[0]);
        if (!rows.length) return;
        var keep = rows.filter(function (r) { return String(r[t[1]]) !== String(cls); });
        sh.getRange(2, 1, rows.length, rows[0].length).clearContent();
        if (keep.length) sh.getRange(2, 1, keep.length, keep[0].length).setValues(keep);
      });
      cache.remove('groups_' + cls);
      cache.remove('subs_' + cls);
      var keys = [];
      for (var i = 1; i <= 12; i++) keys.push('seen_' + cls + '_' + i);
      cache.removeAll(keys);
    },

    withLock: function (fn) {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(25000)) throw new Error('서버가 바빠요. 잠시 후 다시 시도해 주세요.');
      try { return fn(); } finally { lock.releaseLock(); }
    }
  };
})();


// ===== server/main.js =====
/*
 * main.js — Apps Script 진입점 (웹앱 API + 처음 설정)
 */
function doPost(e) {
  var req = {};
  try { req = JSON.parse(e.postData.contents); } catch (err) { req = {}; }
  return json_(Core.handle(req, SheetStore));
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action) return json_(Core.handle(p, SheetStore));
  return json_({ ok: true, data: { message: '일제강점기 수업 웹앱 API가 작동 중입니다.', now: Date.now() } });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 시트 메뉴 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('수업 웹앱')
    .addItem('① 처음 설정 (탭 만들기)', 'setup')
    .addItem('콘텐츠 고친 뒤 반영하기', 'refreshContent')
    .addSeparator()
    .addItem('2차시 기본 내용 넣기', 'importLesson2')
    .addItem('3차시 기본 내용 넣기', 'importLesson3')
    .addSeparator()
    .addItem('기본 콘텐츠로 되돌리기 (주의)', 'resetContentToSeed')
    .addToUi();
}

/** ① 처음 한 번 실행: 탭을 만들고 기본 콘텐츠를 채웁니다. 이미 있는 탭의 내용은 지우지 않습니다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());

  // 설정
  var st = ensureSheet_(ss, SHEETS.settings, TABLE_HEADERS.settings);
  if (st.getLastRow() < 2) {
    var s = {};
    var k;
    for (k in Core.DEFAULT_SETTINGS) s[k] = Core.DEFAULT_SETTINGS[k];
    for (k in SEED.settings) s[k] = SEED.settings[k];
    st.getRange('B:B').setNumberFormat('@');
    var rows = Object.keys(s).map(function (key) {
      var v = s[key];
      return [key, typeof v === 'object' ? JSON.stringify(v) : String(v), SETTING_NOTES[key] || ''];
    });
    st.getRange(2, 1, rows.length, 3).setValues(rows);
  }

  // 콘텐츠 3종
  ['scenes', 'characters', 'diag'].forEach(function (key) {
    var heads = Core.HEADERS[key].map(function (p) { return p[1]; });
    var sh = ensureSheet_(ss, SHEETS[key], heads);
    if (sh.getLastRow() < 2) writeSeed_(sh, key);
  });

  // 기록용 탭
  ensureSheet_(ss, SHEETS.groups, TABLE_HEADERS.groups);
  ensureSheet_(ss, SHEETS.logs, TABLE_HEADERS.logs);
  ensureSheet_(ss, SHEETS.subs, TABLE_HEADERS.subs);
  ensureSheet_(ss, SHEETS.diagRes, TABLE_HEADERS.diagRes);

  var first = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);

  SheetStore.reloadContent();
  return '설정 완료';
}

/** 콘텐츠 시트를 고친 뒤 실행하면 학생 화면에 새 내용이 반영됩니다. (교사 화면의 버튼과 같음) */
function refreshContent() {
  SheetStore.reloadContent();
  var s = Core.normSettings(SheetStore.getSettings());
  SheetStore.setSettings({ contentVersion: s.contentVersion + 1 });
}

/** 콘텐츠·인물·진단문항 탭을 기본 내용으로 덮어씁니다. 직접 고친 내용은 사라집니다. */
function resetContentToSeed() {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {}
  if (ui) {
    var r = ui.alert('콘텐츠·인물·진단문항 탭을 기본 내용으로 덮어씁니다. 직접 고친 내용은 사라져요. 계속할까요?', ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ['scenes', 'characters', 'diag'].forEach(function (key) {
    var sh = ss.getSheetByName(SHEETS[key]);
    if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
    if (sh) writeSeed_(sh, key);
  });
  refreshContent();
}

/** n차시 줄만 기본 내용으로 넣기 (1차시 등 다른 차시에서 고친 내용은 그대로) */
function importLesson2() { return importLesson_(2); }
function importLesson3() { return importLesson_(3); }
function importLesson_(n) {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {}
  if (ui) {
    var r = ui.alert(n + '차시 줄을 기본 내용으로 바꿉니다. ' + n + '차시에서 직접 고친 내용은 사라지고, 다른 차시는 그대로예요. 계속할까요?', ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var res = SheetStore.replaceLesson(n);
  refreshContent();
  if (ui) ui.alert(n + '차시 장면 ' + res.added + '줄을 넣었어요.');
  return res;
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#efe6d2');
    sh.setFrozenRows(1);
  }
  return sh;
}

function writeSeed_(sh, key) {
  var heads = Core.HEADERS[key];
  var rows = SEED[key].map(function (r) {
    return heads.map(function (p) { var v = r[p[0]]; return v === undefined || v === null ? '' : String(v); });
  });
  if (!rows.length) return;
  var range = sh.getRange(2, 1, rows.length, heads.length);
  range.setNumberFormat('@');
  range.setValues(rows);
  range.setWrap(true).setVerticalAlignment('top');
  if (key === 'scenes') {
    sh.setColumnWidth(8, 420); // 내용
    sh.setColumnWidth(9, 320); // 선택지
    sh.setColumnWidth(12, 260); // 해설
  }
}
