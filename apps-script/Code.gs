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
    ping: function () { return { pong: true, now: now() }; },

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
        var seq = num(req.seq, 0);
        if (seq && seq <= num(g.seq, 0)) return g; // 이미 반영된 요청(재전송)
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
        g.seq = seq || num(g.seq, 0);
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
    logs.forEach(function (l) {
      var gk = l.cls + '-' + l.group;
      groups[gk] = groups[gk] || { cls: l.cls, group: Number(l.group), char: Number(l.char), choice: 0, quiz: 0, firstTry: 0, vote: 0, write: 0 };
      var G = groups[gk];
      if (l.type === 'vote') {
        votes[l.lesson] = votes[l.lesson] || {};
        votes[l.lesson][l.value] = (votes[l.lesson][l.value] || 0) + 1;
        G.vote++;
      } else if (l.type === 'choice') {
        G.choice++;
      } else if (l.type === 'quiz') {
        G.quiz++;
        if (l.correct === 'Y') G.firstTry++;
        quiz[l.sceneId] = quiz[l.sceneId] || { n: 0, first: 0 };
        quiz[l.sceneId].n++;
        if (l.correct === 'Y') quiz[l.sceneId].first++;
      } else if (l.type === 'write') {
        G.write++;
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
      totalLogs: logs.length,
      approvedSubs: subs.filter(function (x) { return x.status === '승인'; }).map(function (x) { return x.text; })
    };
  }

  return {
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
 * 장면 종류: 인물소개, 스토리, 선택, 퀴즈, 투표, 글쓰기, 대기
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

    // =============================== 2차시 · 3차시 (12/20까지 채울 예정) ===============================
    { lesson: 2, id: 'L2-01', type: '대기', year: 1919, title: '2차시 준비 중', art: '🛠️', gate: 1,
      text: '2차시 「1919, 그날의 단톡방」은 준비 중이에요.\n선생님의 안내를 기다려 주세요.' },
    { lesson: 3, id: 'L3-01', type: '대기', year: 1930, title: '3차시 준비 중', art: '🛠️', gate: 1,
      text: '3차시 「비밀결사 작전」은 준비 중이에요.\n선생님의 안내를 기다려 주세요.' }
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

  return {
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
