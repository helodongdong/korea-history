/*
 * quiz.js — 사전·사후 진단 퀴즈 (학생 개인 폰)
 */
var QuizView = (function () {
  'use strict';
  var $ = U.$, esc = U.esc;
  // screen: 지금 보이는 화면 (wait 대기 · form 인적사항 · q 문제 · review 제출 전 · done 제출 완료)
  var S = { root: null, settings: null, diag: [], phase: '', screen: '', who: null, answers: [], i: 0, timer: null };
  var PHASE = { pre: '사전', post: '사후' };

  function init(root) {
    S.root = root;
    Api.call('bootstrap').then(function (d) {
      S.diag = d.content.diag;
      apply(d.settings);
    }).catch(function (e) {
      root.innerHTML = '<div class="center-card"><div class="big-emoji">📡</div><h2>연결할 수 없어요</h2><p>' + esc(e.message) + '</p><button class="btn primary" onclick="location.reload()">다시 시도</button></div>';
    });
  }

  function poll() {
    clearTimeout(S.timer);
    S.timer = setTimeout(function () {
      Api.call('poll', {}).then(function (d) { apply(d.settings); }).catch(function () { poll(); });
    }, 4000);
  }

  function doneKey(phase, cls) { return 'diag_done_' + cls + '_' + phase; }

  // 4초마다 선생님 설정을 확인합니다. 화면은 "퀴즈 상태가 바뀌었을 때만" 다시 그립니다.
  // (예전에는 인적사항을 적는 중에도 4초마다 다시 그려서 입력이 지워지는 오류가 있었음)
  function apply(settings) {
    S.settings = settings;
    var mode = settings.quizMode;
    var open = mode === 'pre' || mode === 'post';
    // 문제를 푸는 중이면 화면을 절대 건드리지 않음 (선생님이 닫아도 답은 남고, 제출할 때 안내)
    if (S.screen === 'q' || S.screen === 'review') return poll();
    if (!open) {
      if (S.screen !== 'wait') { S.phase = ''; renderWait(); }
      return poll();
    }
    if (S.phase === mode && (S.screen === 'form' || S.screen === 'done')) return poll();
    S.phase = mode;
    var done = U.store(doneKey(mode, settings['class']));
    if (done) renderDone(done); else renderForm();
    poll();
  }

  function renderWait() {
    S.screen = 'wait';
    S.who = null;
    S.root.innerHTML = '<div class="center-card quiz-wait"><div class="big-emoji">📝</div><h2>진단 퀴즈</h2>' +
      '<p>선생님이 퀴즈를 열면 자동으로 시작돼요.</p><div class="waiting"><span class="dots"><i></i><i></i><i></i></span> 기다리는 중…</div></div>' + U.localBadge();
  }

  function renderForm() {
    S.screen = 'form';
    var cls = S.settings['class'];
    var saved = U.store('quiz_who') || {};
    // 사전→사후로 바뀌는 순간 적고 있던 내용이 있으면 살림
    var typedNum = $('#qnum'), typedName = $('#qname');
    if (typedNum && typedNum.value) saved.number = typedNum.value;
    if (typedName && typedName.value) saved.name = typedName.value;
    S.root.innerHTML = '<div class="center-card quiz-form"><div class="big-emoji">📝</div>' +
      '<h2>' + PHASE[S.phase] + ' 진단 퀴즈</h2>' +
      '<p class="muted">' + S.diag.length + '문제 · 점수와 상관없어요. 아는 만큼만 솔직하게!</p>' +
      '<label>반</label><div class="seg" id="cls">' + CONFIG.CLASSES.map(function (c) {
        return '<button data-c="' + esc(c) + '" class="' + (c === cls ? 'on' : '') + '">' + esc(c) + '반</button>';
      }).join('') + '</div>' +
      '<label for="qnum">번호</label><input id="qnum" class="input" type="number" inputmode="numeric" min="1" max="40" value="' + esc(saved.number || '') + '">' +
      '<label for="qname">이름</label><input id="qname" class="input" maxlength="10" autocomplete="name" value="' + esc(saved.name || '') + '">' +
      '<button class="btn primary big" id="qstart">시작하기 ▶</button></div>' + U.localBadge();
    var chosen = cls;
    U.$all('#cls button').forEach(function (b) {
      b.onclick = function () { chosen = b.dataset.c; U.$all('#cls button').forEach(function (x) { x.classList.toggle('on', x === b); }); };
    });
    $('#qstart').onclick = function () {
      var number = Number($('#qnum').value);
      var name = $('#qname').value.trim();
      if (!number || !name) { U.toast('번호와 이름을 모두 적어 주세요.'); return; }
      S.who = { cls: chosen, number: number, name: name };
      U.store('quiz_who', S.who);
      S.answers = [];
      S.i = 0;
      renderQ();
    };
  }

  function renderQ() {
    S.screen = 'q';
    var q = S.diag[S.i];
    var n = S.diag.length;
    S.root.innerHTML = '<div class="quiz-q"><div class="q-top"><span>' + PHASE[S.phase] + ' 진단</span><span><b>' + (S.i + 1) + '</b> / ' + n + '</span></div>' +
      '<div class="progress"><i style="width:' + Math.round(S.i / n * 100) + '%"></i></div>' +
      '<h2 class="q-text">' + esc(q.q) + '</h2><div class="choices">' +
      q.options.map(function (o, k) {
        return '<button class="choice' + (S.answers[S.i] === k + 1 ? ' picked' : '') + '" data-k="' + (k + 1) + '"><span class="ck">' + (k + 1) + '</span><span>' + esc(o) + '</span></button>';
      }).join('') + '<button class="choice idk' + (S.answers[S.i] === 0 ? ' picked' : '') + '" data-k="0"><span class="ck">?</span><span>잘 모르겠어요</span></button></div>' +
      '<div class="q-nav">' + (S.i > 0 ? '<button class="btn ghost" id="prev">◀ 이전</button>' : '<span></span>') + '</div></div>';
    U.$all('.choice', S.root).forEach(function (b) {
      b.onclick = function () {
        S.answers[S.i] = Number(b.dataset.k);
        U.$all('.choice', S.root).forEach(function (x) { x.classList.toggle('picked', x === b); });
        setTimeout(function () {
          if (S.i < n - 1) { S.i++; renderQ(); } else renderReview();
        }, 250);
      };
    });
    var prev = $('#prev');
    if (prev) prev.onclick = function () { S.i--; renderQ(); };
  }

  function renderReview() {
    S.screen = 'review';
    var blank = S.diag.filter(function (q, i) { return S.answers[i] === undefined; }).length;
    S.root.innerHTML = '<div class="center-card"><div class="big-emoji">📮</div><h2>다 풀었어요!</h2>' +
      '<p>' + esc(S.who.cls) + '반 ' + S.who.number + '번 ' + esc(S.who.name) + '</p>' +
      (blank ? '<p class="notice">아직 안 고른 문제가 ' + blank + '개 있어요.</p>' : '') +
      '<button class="btn primary big" id="qsend">제출하기 ✉️</button><button class="btn ghost" id="qback">◀ 다시 보기</button></div>';
    $('#qback').onclick = function () { S.i = 0; renderQ(); };
    $('#qsend').onclick = function () {
      var btn = this;
      btn.disabled = true;
      btn.textContent = '보내는 중…';
      var answers = S.diag.map(function (q, i) { return S.answers[i] || 0; });
      Api.call('diagSubmit', { cls: S.who.cls, phase: S.phase, number: S.who.number, name: S.who.name, answers: answers }).then(function () {
        var score = S.diag.reduce(function (a, q, i) { return a + (answers[i] === q.answer ? 1 : 0); }, 0);
        var rec = { score: score, total: S.diag.length, phase: S.phase, name: S.who.name };
        U.store(doneKey(S.phase, S.settings['class']), rec);
        renderDone(rec);
      }).catch(function (e) {
        btn.disabled = false;
        btn.textContent = '다시 제출하기 ✉️';
        U.toast(e.message, 4000);
      });
    };
  }

  function renderDone(rec) {
    S.screen = 'done';
    S.who = null;
    var post = rec.phase === 'post';
    S.root.innerHTML = '<div class="center-card"><div class="big-emoji">🙌</div><h2>제출 완료!</h2>' +
      (post ? '<p class="score-big">' + rec.score + ' / ' + rec.total + '</p><p>3시간 동안 정말 수고했어요, ' + esc(rec.name) + '!</p>'
        : '<p>고마워요, ' + esc(rec.name) + '!<br>수업이 모두 끝나면 같은 문제를 다시 풀어 볼 거예요.<br>얼마나 달라졌는지 함께 확인해요!</p>') +
      '<p class="muted small">이 화면은 닫아도 괜찮아요.</p>' +
      '<button class="btn ghost" id="other">이 기기로 다른 학생이 풀기</button></div>' + U.localBadge();
    $('#other').onclick = function () {
      U.store(doneKey(S.phase || rec.phase, S.settings['class']), null);
      U.store('quiz_who', null);
      S.phase = '';
      apply(S.settings);
    };
  }

  return { init: init };
})();
