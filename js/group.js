/*
 * group.js — 모둠 화면 (장면 엔진)
 * 시트의 장면을 차례로 보여주고, 학생의 선택·정답·투표·글을 서버에 기록합니다.
 */
var GroupView = (function () {
  'use strict';
  var $ = U.$, esc = U.esc;

  var ROLES = [
    { icon: '📖', name: '읽는 사람', desc: '화면의 글을 소리 내어 읽어요' },
    { icon: '👆', name: '기기 조작', desc: '모둠 의견을 모아 화면을 눌러요' },
    { icon: '✏️', name: '기록', desc: '중요한 낱말을 공책에 적어요' },
    { icon: '🎤', name: '발표', desc: '모둠의 생각을 반 친구들에게 말해요' }
  ];
  var TYPE_LABEL = { '인물소개': '인물 카드', '스토리': '이야기', '선택': '선택', '퀴즈': '퀴즈', '투표': '투표', '글쓰기': '글쓰기', '대기': '잠깐!' };

  var S = {
    content: null, settings: null, cls: '', group: 0, g: null,
    lesson: 1, seq: [], idx: 0, scene: null, st: {}, polling: false, pollTimer: null, flushing: false
  };

  // ---------------- 시작 ----------------
  function init(root) {
    S.root = root;
    Api.call('bootstrap').then(function (d) {
      U.syncTime(d.now);
      S.content = d.content;
      S.settings = d.settings;
      var sess = U.store('session');
      if (sess && sess.cls === S.settings['class']) return doJoin(sess.cls, sess.group, null);
      renderJoin();
    }).catch(function (e) { fatal(e); });
    setInterval(tick, 1000);
  }

  function fatal(e) {
    S.root.innerHTML = '<div class="center-card"><div class="big-emoji">📡</div><h2>연결할 수 없어요</h2><p>' + esc(e.message) +
      '</p><button class="btn primary" onclick="location.reload()">다시 시도</button></div>';
  }

  // ---------------- 모둠 참여 ----------------
  function renderJoin(msg) {
    var cls = S.settings['class'];
    var html = '<div class="join">' +
      '<div class="join-head"><div class="big-emoji">🎴</div><h1>1910–1945<br>나의 인물로 살아보기</h1>' +
      '<p class="muted">지금은 <b>' + esc(cls) + '반</b> 수업 시간이에요</p></div>' +
      (msg ? '<p class="notice">' + esc(msg) + '</p>' : '') +
      '<h3>① 우리 모둠 번호를 눌러요</h3><div class="group-grid">';
    for (var i = 1; i <= CONFIG.MAX_GROUPS; i++) html += '<button class="group-btn" data-g="' + i + '">' + i + '<small>모둠</small></button>';
    html += '</div><div id="join-step2" hidden>' +
      '<h3>② 모둠원 이름을 적어요 <small class="muted">(역할 카드에 쓰여요)</small></h3>' +
      '<div class="member-inputs">' +
      [1, 2, 3, 4].map(function (n) { return '<input class="input" maxlength="10" placeholder="모둠원 ' + n + '" autocomplete="off">'; }).join('') +
      '</div><button class="btn primary big" id="join-go">참여하기 ▶</button></div></div>' + U.localBadge();
    S.root.innerHTML = html;
    var chosen = 0;
    U.$all('.group-btn', S.root).forEach(function (b) {
      b.onclick = function () {
        chosen = Number(b.dataset.g);
        U.$all('.group-btn', S.root).forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#join-step2').hidden = false;
        $('.member-inputs input').focus();
      };
    });
    $('#join-go').onclick = function () {
      if (!chosen) return;
      var members = U.$all('.member-inputs input', S.root).map(function (i) { return i.value.trim(); }).filter(Boolean);
      this.disabled = true;
      this.textContent = '참여하는 중…';
      doJoin(cls, chosen, members).catch(function (e) { U.toast(e.message); renderJoin(); });
    };
  }

  function doJoin(cls, group, members) {
    var data = { cls: cls, group: group };
    if (members) { data.members = members; data.count = members.length || 4; }
    return Api.call('join', data).then(function (g) {
      S.cls = cls; S.group = group; S.g = g;
      U.store('session', { cls: cls, group: group });
      start();
    });
  }

  function start() {
    S.lesson = S.settings.lesson;
    rebuild();
    var local = U.store(posKey()) || 0;
    var server = (S.g.pos && S.g.pos[String(S.lesson)]) || 0;
    S.idx = Math.min(Math.max(local, server), S.seq.length);
    render();
    startPolling();
    flush();
  }

  function rebuild() {
    S.seq = Core.buildSequence(S.content.scenes, S.lesson, S.g.char);
    S.char = S.content.characters.filter(function (c) { return c.num === S.g.char; })[0] || { name: '', emoji: '🙂', job: '' };
  }
  function posKey() { return 'pos_' + S.cls + '_' + S.group + '_' + S.lesson; }

  // ---------------- 화면 그리기 ----------------
  function header() {
    var pct = S.seq.length ? Math.round(S.idx / S.seq.length * 100) : 0;
    return '<header class="g-head">' +
      '<div class="who"><span class="emo">' + esc(S.char.emoji) + '</span><span><b>' + esc(S.char.name) + '</b><small>' + esc(S.char.job) + ' · ' + S.group + '모둠</small></span></div>' +
      '<div class="head-right"><span id="timer-chip" class="timer-chip" hidden></span>' +
      '<span class="stamp-count" title="도장">🔴 <b id="stamp-n">' + (S.g.stamps || 0) + '</b></span></div>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div></header>';
  }

  function render() {
    S.st = {};
    window.scrollTo(0, 0);
    if (!S.seq.length) {
      S.root.innerHTML = header() + '<main class="scene"><div class="art">🛠️</div><h2>' + S.lesson + '차시 내용이 아직 없어요</h2><p class="muted">선생님의 안내를 기다려 주세요.</p></main>';
      return;
    }
    if (S.idx >= S.seq.length) return renderEnd();
    var sc = S.scene = S.seq[S.idx];
    var html = header() + '<main class="scene t-' + esc(sc.type) + '">' +
      '<div class="scene-top">' + (sc.year && sc.type !== '퀴즈' ? '<span class="year">' + sc.year + '년</span>' : '<span></span>') +
      '<span class="kind">' + esc(TYPE_LABEL[sc.type] || sc.type) + '</span></div>' +
      (sc.art ? '<div class="art">' + esc(sc.art) + '</div>' : '') +
      '<h2>' + esc(U.fillName(sc.title, S.char.name)) + '</h2>' +
      '<div class="text">' + U.richText(sc.text, { name: S.char.name, dialogue: sc.type !== '퀴즈' }) + '</div>' +
      '<div id="body"></div><div class="actions" id="actions"></div></main>' + U.localBadge();
    S.root.innerHTML = html;
    var fn = RENDER[sc.type] || RENDER['스토리'];
    fn(sc);
  }

  function nextButton(label) {
    var a = $('#actions');
    a.innerHTML = '<button class="btn primary big" id="next">' + (label || '다음 ▶') + '</button>';
    $('#next').onclick = function () { advance(); };
    setTimeout(function () { var n = $('#next'); if (n) n.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 50);
  }

  var RENDER = {
    '스토리': function () { nextButton(); },

    '인물소개': function () {
      var c = S.char;
      var members = S.g.members || [];
      var shift = (S.lesson - 1) % ROLES.length;
      var roles = ROLES.map(function (r, i) {
        var who = '';
        members.forEach(function (m, mi) { if ((mi + shift) % ROLES.length === i) who = m; });
        return '<li><span class="r-icon">' + r.icon + '</span><span><b>' + r.name + '</b>' +
          (who ? ' · <span class="r-who">' + esc(who) + '</span>' : '') + '<small>' + r.desc + '</small></span></li>';
      }).join('');
      $('#body').innerHTML = '<div class="char-card"><div class="char-emoji">' + esc(c.emoji) + '</div>' +
        '<div class="char-name">' + esc(c.name) + '</div><div class="char-job">' + esc(c.job) + '</div>' +
        '<div class="char-place">📍 ' + esc(c.place) + '</div><p class="char-intro">' + esc(c.intro) + '</p></div>' +
        '<h3 class="roles-title">' + S.lesson + '차시 역할 카드</h3><ul class="roles">' + roles + '</ul>' +
        (members.length && members.length < 4 ? '<p class="muted small">남는 역할은 모둠원이 함께 맡아요.</p>' : '');
      nextButton(esc(c.name) + '(으)로 시작! ▶'.replace('(으)로', hasFinal(c.name) ? '으로' : '로'));
    },

    '선택': function (sc) {
      var opts = sc.options.map(function (o) {
        var p = o.split('=>');
        return { label: p[0].trim(), result: (p.slice(1).join('=>') || '').trim() };
      });
      var body = $('#body');
      body.innerHTML = '<div class="choices">' + opts.map(function (o, i) {
        return '<button class="choice" data-i="' + i + '"><span class="ck">' + 'ABCDE'[i] + '</span><span>' + U.inline(U.fillName(o.label, S.char.name)) + '</span></button>';
      }).join('') + '</div><div id="outcome"></div>';
      U.$all('.choice', body).forEach(function (b) {
        b.onclick = function () {
          if (S.st.picked !== undefined) return;
          var i = Number(b.dataset.i);
          S.st.picked = i;
          S.st.logs = [{ sceneId: sc.id, type: 'choice', value: String(i + 1) }];
          U.$all('.choice', body).forEach(function (x) { x.classList.add(x === b ? 'picked' : 'dim'); x.disabled = true; });
          var res = opts[i].result;
          $('#outcome').innerHTML =
            (res ? '<div class="outcome"><span class="emo">' + esc(S.char.emoji) + '</span><div>' + U.richText(res, { name: S.char.name }) + '</div></div>' : '') +
            (sc.explain ? '<div class="history-note"><div class="hn-title">📌 역사 한 줄</div>' + U.richText(sc.explain, { name: S.char.name, dialogue: false }) + '</div>' : '');
          nextButton();
        };
      });
    },

    '퀴즈': function (sc) {
      var ox = sc.options.length === 2 && sc.options[0].toUpperCase() === 'O' && sc.options[1].toUpperCase() === 'X';
      var ans = Number(sc.answer) || (sc.answer === 'O' ? 1 : sc.answer === 'X' ? 2 : 0);
      var maxWrong = Math.min(2, sc.options.length - 1);
      var body = $('#body');
      body.innerHTML = '<div class="' + (ox ? 'ox' : 'choices') + '">' + sc.options.map(function (o, i) {
        if (ox) return '<button class="oxb" data-i="' + (i + 1) + '">' + (i === 0 ? '⭕' : '❌') + '</button>';
        return '<button class="choice" data-i="' + (i + 1) + '"><span class="ck">' + (i + 1) + '</span><span>' + U.inline(o) + '</span></button>';
      }).join('') + '</div><div id="feedback"></div>';
      S.st.wrong = 0;
      U.$all('[data-i]', body).forEach(function (b) {
        b.onclick = function () {
          if (S.st.done) return;
          var v = Number(b.dataset.i);
          if (S.st.first === undefined) S.st.first = v;
          if (v === ans) {
            b.classList.add('right');
            finish(true);
          } else {
            S.st.wrong++;
            b.classList.add('wrong');
            b.disabled = true;
            if (S.st.wrong >= maxWrong) {
              var rb = body.querySelector('[data-i="' + ans + '"]');
              if (rb) rb.classList.add('reveal');
              finish(false);
            } else {
              $('#feedback').innerHTML = '<div class="hint">💡 <b>힌트</b> ' + U.inline(sc.hint || '다시 한번 생각해 보세요!') + '</div>';
            }
          }
        };
      });
      function finish(correct) {
        S.st.done = true;
        U.$all('[data-i]', body).forEach(function (x) { x.disabled = true; });
        var first = correct && S.st.wrong === 0;
        S.st.logs = [{ sceneId: sc.id, type: 'quiz', value: String(S.st.first), correct: first, tries: S.st.wrong }];
        if (first) { S.st.stamps = 1; stampEffect(); }
        var label = ox ? (ans === 1 ? 'O' : 'X') : ans + '번';
        var head = correct ? (first ? '🎉 정답! 도장 하나 획득!' : '👍 정답! 끝까지 해냈어요.') : '괜찮아요! 정답은 <b>' + label + '</b>예요.';
        $('#feedback').innerHTML = '<div class="explain ' + (correct ? 'ok' : 'no') + '"><div class="ex-head">' + head + '</div>' +
          (sc.explain ? U.richText(sc.explain, { dialogue: false }) : '') + '</div>';
        nextButton();
      }
    },

    '투표': function (sc) {
      var need = S.g.count || (S.g.members || []).length || 4;
      S.st.logs = [];
      var body = $('#body');
      body.innerHTML = '<div class="votes">' + sc.options.map(function (o, i) {
        var p = o.match(/^(\S+)\s+(.*)$/);
        return '<button class="vote" data-v="' + esc(o) + '"><span class="v-emo">' + esc(p ? p[1] : o) + '</span><span class="v-label">' + esc(p ? p[2] : '') + '</span></button>';
      }).join('') + '</div><div class="vote-count" id="vote-count">0 / ' + need + '명</div>';
      var a = $('#actions');
      U.$all('.vote', body).forEach(function (b) {
        b.onclick = function () {
          if (S.st.locked) return;
          S.st.logs.push({ sceneId: sc.id, type: 'vote', value: b.dataset.v });
          var n = S.st.logs.length;
          S.st.locked = true;
          b.classList.add('pop');
          $('#vote-count').innerHTML = '✔ ' + n + ' / ' + need + '명 투표했어요' + (n < need ? ' · 다음 사람!' : '');
          setTimeout(function () {
            b.classList.remove('pop');
            S.st.locked = false;
            if (n >= need) {
              body.innerHTML = '<div class="thanks">🙏 투표 고마워요!</div>';
              nextButton();
            }
          }, 700);
          if (n === 1 && n < need) {
            a.innerHTML = '<button class="btn ghost" id="vote-end">모두 투표했어요 ▶</button>';
            $('#vote-end').onclick = function () { advance(); };
          }
        };
      });
    },

    '글쓰기': function (sc) {
      var body = $('#body');
      body.innerHTML = (sc.options.length ? '<div class="starters"><span class="muted small">이렇게 시작해 볼까요?</span>' +
        sc.options.map(function (o) { return '<button class="chip">' + esc(U.fillName(o, S.char.name)) + '</button>'; }).join('') + '</div>' : '') +
        '<textarea class="input write" maxlength="200" rows="4" placeholder="여기에 적어요 (200자까지)"></textarea>' +
        '<div class="muted small">선생님이 확인한 글만 교실 화면에 나와요.</div>';
      var ta = $('.write', body);
      U.$all('.chip', body).forEach(function (c) { c.onclick = function () { ta.value = c.textContent + ' '; ta.focus(); }; });
      var a = $('#actions');
      a.innerHTML = '<button class="btn primary big" id="send">보내기 ✉️</button>';
      $('#send').onclick = function () {
        var text = ta.value.trim();
        if (text.length < 2) { U.toast('한 문장 이상 적어 주세요!'); return; }
        var id = S.cls + '-' + S.group + '-' + sc.id + '-' + Date.now();
        enqueue({ action: 'submit', cls: S.cls, group: S.group, lesson: S.lesson, sceneId: sc.id, text: text, id: id });
        S.st.logs = [{ sceneId: sc.id, type: 'write', value: text.slice(0, 100) }];
        body.innerHTML = '<div class="thanks">✉️ 보냈어요!<br><small>선생님이 확인하면 교실 화면에 나와요.</small></div>';
        nextButton();
      };
    },

    '대기': function (sc) { updateGate(); }
  };

  function gateOpen(sc) {
    var gates = S.settings.gates || {};
    return Number(gates[String(S.lesson)] || 0) >= (sc.gate || 1);
  }
  function updateGate() {
    var sc = S.scene;
    if (!sc || sc.type !== '대기' || S.idx >= S.seq.length) return;
    var open = gateOpen(sc);
    if (S.st.gateOpen === open && $('#actions').innerHTML) return;
    S.st.gateOpen = open;
    if (open) nextButton('문이 열렸어요! 계속하기 ▶');
    else $('#actions').innerHTML = '<div class="waiting"><span class="dots"><i></i><i></i><i></i></span> 선생님을 기다리는 중…</div>';
  }

  function renderEnd() {
    S.scene = null;
    S.root.innerHTML = header() + '<main class="scene end"><div class="art">🎉</div><h2>' + S.lesson + '차시 활동을 모두 마쳤어요!</h2>' +
      '<div class="end-stamps">모은 도장 <b>' + (S.g.stamps || 0) + '</b>개</div>' +
      '<p>다른 모둠의 인물은 어떤 일을 겪었을까요?<br>' + esc(S.char.name) + '에게 일어난 일을 다른 모둠에게 이야기해 주세요.</p>' +
      '<p class="muted small">선생님이 다음 차시를 열면 자동으로 이어져요.</p></main>' + U.localBadge();
  }

  function stampEffect() {
    var el = U.h('<div class="stamp-fx"><span>참 잘했어요</span></div>');
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 1400);
  }

  function hasFinal(word) {
    var code = String(word).slice(-1).charCodeAt(0) - 0xac00;
    return code >= 0 && code <= 11171 && code % 28 !== 0 && code % 28 !== 8; // ㄹ받침은 '로'
  }

  // ---------------- 다음 장면으로 ----------------
  function advance() {
    var sc = S.scene;
    var logs = (S.st && S.st.logs) || [];
    var stamps = (S.st && S.st.stamps) || 0;
    if (stamps) S.g.stamps = (S.g.stamps || 0) + stamps;
    S.idx = Math.min(S.idx + 1, S.seq.length);
    U.store(posKey(), S.idx);
    var nx = S.seq[S.idx];
    var seqNo = (U.store('seq_' + S.cls + '_' + S.group) || 0) + 1;
    U.store('seq_' + S.cls + '_' + S.group, seqNo);
    var t = Date.now();
    enqueue({
      action: 'progress', cls: S.cls, group: S.group, lesson: S.lesson, idx: S.idx, total: S.seq.length,
      sceneId: nx ? nx.id : 'END', title: nx ? U.fillName(nx.title, S.char.name) : '✅ 차시 완료', year: nx ? nx.year : (sc && sc.year) || 0,
      stampsAdd: stamps, seq: seqNo,
      logs: logs.map(function (l) { l.time = t; return l; })
    });
    render();
  }

  // ---------------- 보내기 대기열 (인터넷이 잠깐 끊겨도 잃어버리지 않게) ----------------
  function enqueue(item) {
    var q = U.store('queue') || [];
    q.push(item);
    U.store('queue', q);
    flush();
  }
  function flush() {
    if (S.flushing) return;
    var q = U.store('queue') || [];
    if (!q.length) { setNet(true); return; }
    S.flushing = true;
    var item = q[0];
    var data = Object.assign({}, item);
    delete data.action;
    delete data.fails;
    Api.call(item.action, data).then(function (res) {
      var q2 = U.store('queue') || [];
      q2.shift();
      U.store('queue', q2);
      S.flushing = false;
      setNet(true);
      if (item.action === 'progress' && res && !q2.length) { S.g.stamps = res.stamps; var n = $('#stamp-n'); if (n) n.textContent = res.stamps; }
      flush();
    }).catch(function (e) {
      S.flushing = false;
      if (/모둠 정보가 없어요/.test(e.message)) { resetSession('선생님이 모둠 정보를 새로 시작했어요. 다시 참여해 주세요.'); return; }
      if (!e.network) {
        // 서버가 바쁘거나 잠깐 오류 → 몇 번 더 시도한 뒤에도 안 되면 그 요청만 버림
        var q3 = U.store('queue') || [];
        if (q3.length) {
          q3[0].fails = (q3[0].fails || 0) + 1;
          if (q3[0].fails >= 5) { q3.shift(); U.toast(e.message); }
          U.store('queue', q3);
        }
        setTimeout(flush, 2000);
        return;
      }
      setNet(false);
      setTimeout(flush, 3000);
    });
  }
  function setNet(ok) { document.body.classList.toggle('offline', !ok); }

  function resetSession(msg) {
    U.store('session', null);
    U.store('queue', null);
    stopPolling();
    S.g = null;
    renderJoin(msg);
  }

  // ---------------- 실시간 확인 ----------------
  function startPolling() {
    if (S.polling) return;
    S.polling = true;
    poll();
  }
  function stopPolling() { S.polling = false; clearTimeout(S.pollTimer); }

  function poll() {
    if (!S.polling) return;
    Api.call('poll', { cls: S.cls, group: S.group }).then(function (d) {
      U.syncTime(d.now);
      return onPoll(d);
    }).catch(function (e) {
      if (e.network) setNet(false);
    }).then(function () {
      if (S.polling) S.pollTimer = setTimeout(poll, CONFIG.POLL_MS);
    });
  }

  // 학생이 지금 화면에서 무언가 하고 있는지 (고르기·퀴즈·투표·글쓰기)
  function busy() {
    var sc = S.scene;
    return !!(sc && ['선택', '퀴즈', '투표', '글쓰기'].indexOf(sc.type) >= 0);
  }

  function onPoll(d) {
    var s = d.settings;
    var old = S.settings;
    S.settings = s;
    U.showEvent(s);
    if (s['class'] !== S.cls) { resetSession('지금은 ' + s['class'] + '반 수업이에요. 모둠을 다시 골라 주세요.'); return; }
    if (!d.group) {
      if (!(U.store('queue') || []).length) resetSession('모둠 정보가 새로 시작되었어요. 다시 참여해 주세요.');
      return;
    }
    var needRender = false;
    var chain = Promise.resolve();
    if (s.contentVersion !== old.contentVersion) {
      // 선생님이 시트 내용을 반영했을 때: 학생이 답하거나 글을 쓰는 중이면 지금 화면은 그대로 두고,
      // 다음 장면부터 새 내용을 보여줌 (예전에는 쓰던 글·투표가 지워졌음)
      chain = Api.call('bootstrap').then(function (b) {
        S.content = b.content;
        rebuild();
        S.idx = Math.min(S.idx, S.seq.length);
        if (!busy()) render();
      });
    }
    if (d.group.char !== S.g.char) { S.g.char = d.group.char; S.g.members = d.group.members; needRender = true; }
    if (s.lesson !== S.lesson) {
      S.lesson = s.lesson;
      var local = U.store(posKey()) || 0;
      var server = (d.group.pos && d.group.pos[String(s.lesson)]) || 0;
      S.idx = Math.max(local, server);
      needRender = true;
    }
    if (!(U.store('queue') || []).length && typeof d.group.stamps === 'number') {
      S.g.stamps = d.group.stamps;
      var n = $('#stamp-n');
      if (n) n.textContent = d.group.stamps;
    }
    if (needRender) { rebuild(); S.idx = Math.min(S.idx, S.seq.length); render(); }
    else updateGate();
    return chain;
  }

  function tick() {
    var chip = $('#timer-chip');
    if (!chip || !S.settings) return;
    var end = Number(S.settings.timerEnd || 0);
    var left = end - U.serverNow();
    if (!end || left < -15000) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.classList.toggle('over', left <= 0);
    chip.classList.toggle('soon', left > 0 && left < 60000);
    chip.textContent = left > 0 ? '⏱ ' + U.fmtTime(left) : '⏰ 시간 끝!';
  }

  return { init: init };
})();
