/*
 * demo.js — 시연 모드 (주소 끝에 &demo=1)
 * 실제 학생 접속 없이 가상 모둠(2~6모둠)이 스스로 움직여 교사 화면을 보여 줍니다.
 * 이 브라우저 안에서만 돌아가며 Google 시트에는 아무것도 보내지 않습니다. (가상 데이터)
 * 1모둠은 학생 화면용입니다. 다른 창에서 ?view=group&demo=1 을 열면 1모둠이 실제 모둠처럼 스스로 진행합니다.
 * 모든 모둠이 단계에서 기다리면 잠시 뒤 단계를 열고, 학생 글을 승인하고, 사후 퀴즈를 엽니다. (발표자가 먼저 눌러도 됨)
 */
var Demo = (function () {
  'use strict';
  var on = /[?&]demo=1(&|$)/.test(location.search);
  var CLS = 'A';
  var SIM_GROUPS = [2, 3, 4, 5, 6];
  var timer = null, paused = false;
  var waitSince = {};

  var WRITES = {
    1: ['나라를 빼앗겼지만 우리 땅은 우리가 지킬 거예요.', '헌병이 무서웠지만 이웃을 도와주고 싶었어요.'],
    2: ['대한 독립 만세! 우리도 장터에서 함께 외쳤어요.', '무섭지만 나는 친구들 손을 잡고 거리로 나갈 거야.', '오늘 거리에서 본 것은 태극기의 물결이었어.', '우리 마을에서도 만세 소리가 울려 퍼졌어요!'],
    3: ['그날 우리 가족은 서로 끌어안고 한참을 울었어요.', '가장 먼저 떠오른 사람은 탄광에 끌려간 아들이었어요.', '이제 우리 이름을 마음껏 부를 수 있어요!', '35년을 견뎌 낸 나는 다시 한글로 신문을 쓸 거예요.']
  };
  // 진단 문항마다 사전·사후에 맞힐 확률 (가상)
  var PRE = [0.55, 0.35, 0.45, 0.3, 0.5, 0.25, 0.4, 0.35];
  var POST = [0.9, 0.8, 0.85, 0.75, 0.85, 0.7, 0.8, 0.75];

  function call(req) {
    var res = Core.handle(JSON.parse(JSON.stringify(req)), MockStore);
    if (!res.ok) throw new Error(res.error);
    return res.data;
  }
  function pin() { return Core.normSettings(MockStore.getSettings()).pin || '1234'; }
  function rnd(n) { return Math.floor(Math.random() * n); }
  function chance(p) { return Math.random() < p; }

  // 처음 한 번: 가상 모둠과 사전 진단 결과 만들기
  function seed() {
    var s = Core.normSettings(MockStore.getSettings());
    if (s['class'] !== CLS) MockStore.setSettings({ 'class': CLS });
    if (MockStore.getGroups(CLS).length) return;
    SIM_GROUPS.forEach(function (g) {
      call({ action: 'join', cls: CLS, group: g, members: ['학생' + (g * 4 - 3), '학생' + (g * 4 - 2), '학생' + (g * 4 - 1), '학생' + g * 4], count: 4 });
    });
    var diag = Core.normalizeContent(MockStore.getContent()).diag;
    for (var n = 1; n <= 24; n++) addDiag(diag, 'pre', n, PRE);
  }
  function addDiag(diag, phase, n, probs) {
    var marks = diag.map(function (q, i) { return chance(probs[i % probs.length]) ? 1 : 0; });
    var answers = diag.map(function (q, i) { return marks[i] ? q.answer : (q.answer % q.options.length) + 1; });
    MockStore.putDiag({
      key: CLS + '|' + phase + '|' + n, time: Date.now(), cls: CLS, phase: phase, number: n, name: '가상 학생 ' + (n < 10 ? '0' : '') + n,
      answers: answers, marks: marks, score: marks.reduce(function (a, b) { return a + b; }, 0), total: diag.length
    });
  }

  function step() {
    if (paused) return;
    var s = Core.normSettings(MockStore.getSettings());
    if (s['class'] !== CLS) return; // 반을 바꾸면 가상 모둠은 쉼
    var content = Core.normalizeContent(MockStore.getContent());
    var lesson = s.lesson;
    var gateNo = Number((s.gates || {})[String(lesson)] || 0);
    MockStore.getGroups(CLS).forEach(function (g) {
      if (SIM_GROUPS.indexOf(g.group) < 0) return;
      call({ action: 'poll', cls: CLS, group: g.group }); // 접속 중 표시
      if (!chance(0.45)) return;
      var seq = Core.buildSequence(content.scenes, lesson, g.char);
      var idx = (g.pos && g.pos[String(lesson)]) || 0;
      if (idx >= seq.length) return;
      var sc = seq[idx];
      if ((sc.type === '대기' || (sc.type === '모아보기' && sc.gate)) && gateNo < (sc.gate || 1)) return;
      var logs = [], stamps = 0;
      var log = function (o) { o.sceneId = sc.id; logs.push(o); };
      if ((sc.type === '선택' || sc.type === '단톡방') && sc.options.length) log({ type: 'choice', value: String(rnd(sc.options.length) + 1) });
      if (sc.type === '퀴즈') { var ok = chance(0.75); if (ok) stamps++; log({ type: 'quiz', value: ok ? sc.answer : '0', correct: ok, tries: ok ? 0 : 1 }); }
      if (sc.type === '암호') { var ok2 = chance(0.7); if (ok2) stamps++; log({ type: 'lock', value: 'open', correct: ok2, tries: ok2 ? 0 : 2 }); }
      if (sc.type === '분류') {
        var good = 0;
        sc.options.forEach(function (o) { var c = chance(0.8); if (c) good++; logs.push({ sceneId: sc.id, type: 'sort', value: o.split('=>')[0].trim().slice(0, 60), correct: c, tries: c ? 0 : 1 }); });
        if (good >= Math.ceil(sc.options.length * 0.75)) stamps++;
      }
      if (sc.type === '투표') {
        var w = [0.45, 0.35, 0.15, 0.05];
        for (var v = 0; v < 4; v++) {
          var r = Math.random(), k = 0;
          while (k < w.length - 1 && r > w[k]) { r -= w[k]; k++; }
          log({ type: 'vote', value: sc.options[Math.min(k, sc.options.length - 1)] });
        }
      }
      if (sc.type === '글쓰기') {
        var pool = WRITES[lesson] || WRITES[2];
        var text = pool[(g.group + lesson) % pool.length];
        call({ action: 'submit', cls: CLS, group: g.group, lesson: lesson, sceneId: sc.id, text: text, id: 'demo-' + g.group + '-' + sc.id });
        log({ type: 'write', value: text });
      }
      var nx = seq[idx + 1];
      var t = Date.now();
      call({
        action: 'progress', cls: CLS, group: g.group, lesson: lesson, idx: idx + 1, total: seq.length,
        sceneId: nx ? nx.id : 'END', title: nx ? nx.title.replace(/\{이름\}/g, '') : '✅ 차시 완료', year: nx ? nx.year : sc.year,
        stampsAdd: stamps, seq: t, dev: 'demo', logs: logs.map(function (l) { l.time = t; return l; })
      });
    });
    autoTeacher(s, content);
    // 사후 퀴즈가 열리면 가상 학생들이 하나씩 제출
    if (s.quizMode === 'post') {
      var have = MockStore.getDiag().filter(function (d) { return d.cls === CLS && d.phase === 'post'; }).map(function (d) { return d.number; });
      var left = [];
      for (var n = 1; n <= 24; n++) if (have.indexOf(n) < 0) left.push(n);
      var dq = Core.normalizeContent(MockStore.getContent()).diag;
      for (var m = 0; m < 3 && left.length; m++) addDiag(dq, 'post', left.splice(rnd(left.length), 1)[0], POST);
    }
  }

  // 선생님 대신: 모든 모둠이 기다리면 잠시 뒤 단계를 열고, 학생 글을 승인하고, 사후 퀴즈를 엶
  // (발표자가 교사 화면에서 먼저 누르면 그대로 따름)
  function autoTeacher(s, content) {
    var lesson = s.lesson;
    var opened = Number((s.gates || {})[String(lesson)] || 0);
    // 글 승인 (4초 뒤)
    MockStore.getSubmissions(CLS).forEach(function (x) {
      if (x.status === '대기' && Date.now() - Number(x.time) > 2500) { x.status = '승인'; MockStore.putSubmission(x); }
    });
    var gateScene = content.scenes.filter(function (x) {
      return x.lesson === lesson && (x.type === '대기' || (x.type === '모아보기' && x.gate)) && (x.gate || 1) === opened + 1;
    })[0];
    if (!gateScene) return;
    var groups = MockStore.getGroups(CLS);
    var all = groups.length && groups.every(function (g) {
      var seq = Core.buildSequence(content.scenes, lesson, g.char);
      var idx = (g.pos && g.pos[String(lesson)]) || 0;
      return seq[idx] && seq[idx].id === gateScene.id;
    });
    var key = lesson + '-' + gateScene.gate;
    if (!all) { delete waitSince[key]; return; }
    if (!waitSince[key]) { waitSince[key] = Date.now(); return; }
    var waited = Date.now() - waitSince[key];
    if (/진단 퀴즈/.test(gateScene.title)) {
      if (s.quizMode !== 'post') { if (waited > 2000) MockStore.setSettings({ quizMode: 'post' }); return; }
      var posts = MockStore.getDiag().filter(function (d) { return d.cls === CLS && d.phase === 'post'; }).length;
      if (posts < 20) return;
    }
    if (waited < (gateScene.type === '모아보기' ? 8000 : 3500)) return;
    var gates = Object.assign({}, s.gates || {});
    gates[String(lesson)] = gateScene.gate || 1;
    var patch = { gates: gates };
    if (gateScene.type === '대기' && gateScene.options.length) {
      patch.event = { id: String(Date.now()), title: gateScene.options[0], sub: gateScene.options.slice(1).join(' '), auto: 8 };
      patch.eventOn = true;
    }
    MockStore.setSettings(patch);
    delete waitSince[key];
  }

  function start() {
    if (!on || timer) return;
    seed();
    timer = setInterval(step, 1000);
  }
  function restart() {
    MockStore.wipeAll();
    // 학생 창이 기억하던 위치·모둠·보낼 기록도 지움 (kh_d_*)
    Object.keys(localStorage).forEach(function (k) { if (k.indexOf('kh_d_') === 0) localStorage.removeItem(k); });
    MockStore.setSettings({ 'class': CLS, lesson: 1, quizMode: 'off', gates: {} });
    seed();
  }
  function pause(v) { paused = v; }

  return { on: on, start: start, restart: restart, pause: pause, isPaused: function () { return paused; } };
})();
