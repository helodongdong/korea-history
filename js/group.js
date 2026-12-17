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
  var TYPE_LABEL = { '인물소개': '인물 카드', '스토리': '이야기', '선택': '선택', '퀴즈': '퀴즈', '투표': '투표', '글쓰기': '글쓰기', '대기': '잠깐!', '단톡방': '단톡방', '분류': '카드 분류', '모아보기': '우리 반 단톡방', '암호': '비밀 금고' };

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
    Auto.join();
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
    S.idx = Math.min(resumeIdx(S.g), S.seq.length);
    render();
    startPolling();
    flush();
  }

  function rebuild() {
    S.seq = Core.buildSequence(S.content.scenes, S.lesson, S.g.char);
    S.char = S.content.characters.filter(function (c) { return c.num === S.g.char; })[0] || { name: '', emoji: '🙂', job: '' };
  }
  // 이어서 할 위치: 보내지 못한 기록이 없으면 서버 기록을 믿음
  // (반 기록 초기화·시연 '처음부터 다시' 뒤에 예전 위치로 건너뛰지 않도록)
  function resumeIdx(g) {
    var server = (g && g.pos && g.pos[String(S.lesson)]) || 0;
    if (!(U.store('queue') || []).length) return server;
    return Math.max(U.store(posKey()) || 0, server);
  }
  function posKey() { return 'pos_' + S.cls + '_' + S.group + '_' + S.lesson; }

  // ---------------- 화면 그리기 ----------------
  function header() {
    var pct = S.seq.length ? Math.round(S.idx / S.seq.length * 100) : 0;
    return '<header class="g-head">' +
      '<div class="who"><span class="emo">' + esc(S.char.emoji) + '</span><span><b>' + esc(S.char.name) + '</b><small>' + esc(S.char.job) + ' · ' + S.group + '모둠</small></span></div>' +
      '<div class="head-right"><span id="timer-chip" class="timer-chip" hidden></span>' +
      '<span class="stamp-count" title="도장">🔴 <b id="stamp-n">' + (S.g.stamps || 0) + '</b></span>' +
      '<button class="g-exit" id="g-exit" title="모둠에서 나가 홈 화면으로">나가기</button></div>' +
      '<div class="progress"><i style="width:' + pct + '%"></i></div></header>';
  }

  // 나가기: 진행 기록은 서버에 남으므로 같은 모둠으로 다시 들어오면 이어서 할 수 있음
  function bindExit() {
    var b = $('#g-exit');
    if (!b) return;
    b.onclick = function () {
      if ((U.store('queue') || []).length) { flush(); U.toast('아직 보내는 중인 기록이 있어요. 잠시 뒤 다시 눌러 주세요.'); return; }
      if (!confirm('모둠에서 나갈까요?\n지금까지 한 활동은 저장돼 있어서, 같은 모둠 번호로 다시 들어오면 이어서 할 수 있어요.')) return;
      stopPolling();
      U.store('session', null);
      location.href = U.baseUrl();
    };
  }

  function render() {
    S.st = {};
    setTimeout(bindExit, 0);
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
      (sc.type === '단톡방' ? '' : '<div class="text">' + U.richText(sc.text, { name: S.char.name, dialogue: sc.type !== '퀴즈' }) + '</div>') +
      '<div id="body"></div><div class="actions" id="actions"></div></main>' + U.localBadge();
    S.root.innerHTML = html;
    var fn = RENDER[sc.type] || RENDER['스토리'];
    fn(sc);
    Auto.scene(sc);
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

    '대기': function (sc) { updateGate(); },

    // ---------- 단톡방: 메시지가 한 줄씩 올라오고, 답장(선택)을 고를 수 있음 ----------
    '단톡방': function (sc) {
      var body = $('#body');
      body.innerHTML = '<div class="chat" id="chat"><div class="chat-bar"><span>' + esc(U.fillName(sc.title, S.char.name).replace(/^💬\s*/, '')) +
        '</span><small>' + (sc.year ? sc.year + '년' : '') + '</small></div><div class="chat-list" id="chat-list"></div>' +
        '<div class="chat-typing" id="chat-typing" hidden><span class="dots"><i></i><i></i><i></i></span></div></div>' +
        '<div id="chat-after"></div>';
      var items = chatLines(sc.text);
      var opts = sc.options.map(function (o) {
        var p = o.split('=>');
        return { label: p[0].trim(), replies: (p.slice(1).join('=>') || '').split('||').map(function (x) { return x.trim(); }).filter(Boolean) };
      });
      var a = $('#actions');
      a.innerHTML = '<button class="btn ghost" id="chat-all">메시지 한 번에 보기 ⏩</button>';
      $('#chat-all').onclick = function () { S.st.fast = true; if (S.st.fastHook) S.st.fastHook(); };
      $('#chat').onclick = function () { S.st.fast = true; if (S.st.fastHook) S.st.fastHook(); };
      playChat(items, function () {
        if (opts.length) showReplies(); else finishChat();
      });

      function showReplies() {
        a.innerHTML = '';
        $('#chat-after').innerHTML = '<div class="reply-box"><div class="reply-title">✉️ {이름}의 답장을 골라요</div>'.replace('{이름}', esc(S.char.name)) +
          opts.map(function (o, i) {
            return '<button class="reply" data-i="' + i + '">' + U.inline(U.fillName(o.label, S.char.name)) + '</button>';
          }).join('') + '</div>';
        U.$all('.reply', $('#chat-after')).forEach(function (b) {
          b.onclick = function () {
            if (S.st.picked !== undefined) return;
            var i = Number(b.dataset.i);
            S.st.picked = i;
            S.st.logs = [{ sceneId: sc.id, type: 'choice', value: String(i + 1) }];
            $('#chat-after').innerHTML = '';
            S.st.fast = false;
            var mine = [{ kind: 'msg', who: S.char.name, text: U.fillName(opts[i].label, S.char.name), me: true }];
            playChat(mine.concat(opts[i].replies.map(chatLine)), finishChat);
          };
        });
        setTimeout(function () { var r = $('.reply-box'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 50);
      }
      function finishChat() {
        $('#chat-after').innerHTML = sc.explain ? '<div class="history-note"><div class="hn-title">📌 역사 한 줄</div>' +
          U.richText(sc.explain, { name: S.char.name, dialogue: false }) + '</div>' : '';
        nextButton();
      }
    },

    // ---------- 카드 분류: 카드를 한 장씩 두 묶음 중 하나로 ----------
    '분류': function (sc) {
      var cards = sc.options.map(function (o) {
        var p = o.split('=>').map(function (x) { return x.trim(); });
        return { text: p[0], cat: p[1] || '', why: p.slice(2).join(' => ') };
      }).filter(function (c) { return c.text && c.cat; });
      var cats = [];
      cards.forEach(function (c) { if (cats.indexOf(c.cat) < 0) cats.push(c.cat); });
      S.st.i = 0; S.st.firstOk = 0; S.st.logs = [];
      var body = $('#body');
      showCard();

      function showCard() {
        var c = cards[S.st.i];
        S.st.tries = 0; S.st.cardDone = false;
        body.innerHTML = '<div class="sort-count">카드 <b>' + (S.st.i + 1) + '</b> / ' + cards.length + '</div>' +
          '<div class="sort-card" id="sort-card">' + U.inline(c.text) + '</div>' +
          '<div class="sort-bins">' + cats.map(function (k, ki) {
            return '<button class="sort-bin b' + ki + '" data-k="' + esc(k) + '">' + esc(k) + '</button>';
          }).join('') + '</div><div id="sort-fb"></div>';
        $('#actions').innerHTML = '';
        U.$all('.sort-bin', body).forEach(function (b) {
          b.onclick = function () {
            if (S.st.cardDone) return;
            var ok = b.dataset.k === c.cat;
            S.st.tries++;
            if (!ok) {
              b.classList.add('wrong'); b.disabled = true;
              var card = $('#sort-card');
              card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
              $('#sort-fb').innerHTML = '<div class="hint">🤔 다시 생각해 볼까요? 모둠원과 의논해 보세요.</div>';
              return;
            }
            S.st.cardDone = true;
            var first = S.st.tries === 1;
            if (first) S.st.firstOk++;
            S.st.logs.push({ sceneId: sc.id, type: 'sort', value: c.text.slice(0, 60), correct: first, tries: S.st.tries - 1 });
            b.classList.add('right');
            U.$all('.sort-bin', body).forEach(function (x) { x.disabled = true; });
            $('#sort-card').classList.add('done');
            $('#sort-fb').innerHTML = '<div class="explain ok"><div class="ex-head">' + (first ? '⭕ 맞아요!' : '👍 맞아요!') +
              ' <b>' + esc(c.cat) + '</b></div>' + (c.why ? U.richText(c.why, { dialogue: false }) : '') + '</div>';
            var last = S.st.i >= cards.length - 1;
            nextButtonFn(last ? '결과 보기 ▶' : '다음 카드 ▶', function () { if (last) summary(); else { S.st.i++; showCard(); } });
          };
        });
      }
      function summary() {
        var need = Math.ceil(cards.length * 0.75);
        var good = S.st.firstOk >= need;
        if (good) { S.st.stamps = 1; stampEffect(); }
        body.innerHTML = '<div class="sort-sum"><div class="big">' + S.st.firstOk + ' / ' + cards.length + '</div>' +
          '<div>한 번에 맞힌 카드</div><div class="muted small">' + (good ? '🎉 도장 하나 획득!' : need + '장 넘게 맞히면 도장을 받아요. 그래도 잘했어요!') + '</div></div>' +
          '<ul class="sort-list">' + cats.map(function (k, ki) {
            return '<li class="b' + ki + '"><b>' + esc(k) + '</b><span>' + cards.filter(function (c) { return c.cat === k; }).map(function (c) { return U.inline(c.text); }).join('<br>') + '</span></li>';
          }).join('') + '</ul>' +
          (sc.explain ? '<div class="history-note"><div class="hn-title">📌 역사 한 줄</div>' + U.richText(sc.explain, { name: S.char.name, dialogue: false }) + '</div>' : '');
        nextButton();
      }
    },

    // ---------- 암호(비밀 금고): 이야기 속 비밀번호를 입력해 잠금 해제 ----------
    '암호': function (sc) {
      var answers = String(sc.answer || '').split('|').map(normCode).filter(Boolean);
      var numeric = answers.length && answers.every(function (x) { return /^\d+$/.test(x); });
      var body = $('#body');
      body.innerHTML = (sc.options.length ? '<div class="clues">' + sc.options.map(function (o) {
        return '<div class="clue">' + U.inline(U.fillName(o, S.char.name)) + '</div>';
      }).join('') + '</div>' : '') +
        '<div class="lock" id="lock"><div class="lock-icon" id="lock-icon">🔒</div>' +
        '<input class="input code" id="code" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false"' +
        (numeric ? ' inputmode="numeric"' : '') + ' placeholder="' + (numeric ? '숫자' : '비밀번호') + '를 입력해요">' +
        '<button class="btn primary big" id="unlock">🔓 열기</button></div><div id="lock-fb"></div>';
      S.st.wrong = 0;
      var input = $('#code');
      $('#unlock').onclick = tryOpen;
      input.onkeydown = function (e) { if (e.key === 'Enter') tryOpen(); };
      function tryOpen() {
        if (S.st.done) return;
        var v = normCode(input.value);
        if (!v) { U.toast('비밀번호를 입력해 주세요!'); return; }
        if (answers.indexOf(v) >= 0) return open(true);
        S.st.wrong++;
        var lock = $('#lock');
        lock.classList.remove('shake'); void lock.offsetWidth; lock.classList.add('shake');
        input.select();
        var first = answers[0] || '';
        var msg = '❌ 비밀번호가 틀렸어요.';
        if (S.st.wrong >= 5) return open(false);
        if (S.st.wrong >= 3) msg += '<br>💡 <b>힌트 2</b> 첫 글자는 <b class="kw">' + esc(first.charAt(0)) + '</b>, 모두 ' + first.length + '글자예요.';
        else msg += '<br>💡 <b>힌트</b> ' + U.inline(sc.hint || '이야기를 다시 읽어 보세요!');
        $('#lock-fb').innerHTML = '<div class="hint">' + msg + '<div class="muted small">' + S.st.wrong + '번 틀렸어요' + (S.st.wrong < 5 ? ' · 5번 틀리면 정답을 알려 줘요' : '') + '</div></div>';
      }
      function open(solved) {
        S.st.done = true;
        input.disabled = true;
        $('#unlock').disabled = true;
        var good = solved && S.st.wrong <= 1;
        S.st.logs = [{ sceneId: sc.id, type: 'lock', value: solved ? 'open' : 'reveal', correct: solved && S.st.wrong === 0, tries: S.st.wrong }];
        if (good) { S.st.stamps = 1; stampEffect(); }
        $('#lock-icon').textContent = '🔓';
        $('#lock').classList.add('opened');
        if (!solved) input.value = (String(sc.answer || '').split('|')[0] || '').trim();
        var head = solved ? (good ? '🎉 잠금 해제! 도장 하나 획득!' : '🔓 잠금 해제! 끝까지 해냈어요.') : '정답은 <b>' + esc(input.value) + '</b>였어요. 금고를 열어 줄게요!';
        $('#lock-fb').innerHTML = '<div class="explain ' + (solved ? 'ok' : 'no') + '"><div class="ex-head">' + head + '</div>' +
          (sc.explain ? U.richText(sc.explain, { name: S.char.name, dialogue: false }) : '') + '</div>';
        nextButton();
      }
    },

    // ---------- 우리 반 단톡방: 선생님이 승인한 글을 모아 보기 ----------
    '모아보기': function (sc) {
      $('#body').innerHTML = '<div class="chat"><div class="chat-bar"><span>' + esc(S.cls) + '반 단톡방</span><small id="feed-n"></small></div>' +
        '<div class="chat-list" id="feed-list"><div class="chat-sys">메시지를 불러오는 중…</div></div></div>';
      S.st.feedKey = null;
      if (S.feed) renderFeed(S.feed);
      updateGate();
      poll(true);
    }
  };

  // 비밀번호 비교: 띄어쓰기·문장 부호·영문 대소문자 무시
  function normCode(v) { return String(v || '').toUpperCase().replace(/[\s.,·\-_'"「」『』()]/g, ''); }

  // 단톡방 한 줄 → 메시지 정보
  function chatLine(line) {
    line = U.fillName(line, S.char.name).trim();
    var m;
    if ((m = line.match(/^\[속보\]\s*(.*)$/))) return { kind: 'news', text: m[1] };
    if ((m = line.match(/^\[([^\]]+)\]$/))) return { kind: 'date', text: m[1] };
    if ((m = line.match(/^([가-힣A-Za-z]{1,8})\s*:\s+(.+)$/))) return { kind: 'msg', who: m[1], text: m[2], me: m[1] === S.char.name };
    return { kind: 'sys', text: line };
  }
  function chatLines(text) {
    return String(text || '').split('\n').filter(function (l) { return l.trim(); }).map(chatLine);
  }
  var AV_COLORS = ['#c0392b', '#2471a3', '#1e8449', '#b9770e', '#7d3c98', '#117a65', '#a04000'];
  function chatHtml(it, emoji) {
    if (it.kind === 'date') return '<div class="chat-date"><span>' + esc(it.text) + '</span></div>';
    if (it.kind === 'news') return '<div class="chat-news"><b>🚨 속보</b>' + U.inline(it.text) + '</div>';
    if (it.kind === 'sys') return '<div class="chat-sys">' + U.inline(it.text) + '</div>';
    if (it.me) return '<div class="msg me"><div class="bubble">' + U.inline(it.text) + '</div></div>';
    var h = 0;
    for (var i = 0; i < it.who.length; i++) h = (h * 31 + it.who.charCodeAt(i)) % 997;
    return '<div class="msg"><span class="av" style="background:' + (emoji ? '#fff' : AV_COLORS[h % AV_COLORS.length]) + '">' + esc(emoji || it.who.charAt(0)) + '</span>' +
      '<div><div class="who">' + esc(it.who) + '</div><div class="bubble">' + U.inline(it.text) + '</div></div></div>';
  }
  // 메시지를 하나씩 보여 줌 (화면을 누르거나 "한 번에 보기"를 누르면 바로 다 보임)
  function playChat(items, done) {
    var list = $('#chat-list'), typing = $('#chat-typing');
    var my = S.st.token = {};
    var i = 0;
    function step() {
      if (S.st.token !== my || !$('#chat-list')) return;
      if (i >= items.length) { typing.hidden = true; done(); return; }
      var it = items[i];
      var wait = S.st.fast || it.kind === 'date' ? 0 : Math.min(2600, 700 + it.text.length * 35) * Auto.chatScale();
      typing.hidden = !wait || it.me;
      if (wait) typing.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      var t = setTimeout(go, wait);
      S.st.fastHook = function () { clearTimeout(t); go(); };
      function go() {
        if (S.st.token !== my || !$('#chat-list')) return;
        S.st.fastHook = null;
        typing.hidden = true;
        var el = U.h(chatHtml(it));
        list.appendChild(el);
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        i++;
        step();
      }
    }
    step();
  }

  function nextButtonFn(label, fn) {
    var a = $('#actions');
    a.innerHTML = '<button class="btn primary big" id="next">' + label + '</button>';
    $('#next').onclick = fn;
    setTimeout(function () { var n = $('#next'); if (n) n.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 50);
  }

  function renderFeed(feed) {
    var list = $('#feed-list');
    if (!list || !S.scene || S.scene.type !== '모아보기') return;
    var mine = (feed || []).filter(function (x) { return Number(x.lesson) === S.lesson; });
    var key = mine.map(function (x) { return x.id; }).join(',');
    if (key === S.st.feedKey) return;
    S.st.feedKey = key;
    $('#feed-n').textContent = mine.length ? mine.length + '개' : '';
    if (!mine.length) { list.innerHTML = '<div class="chat-sys">아직 올라온 메시지가 없어요. 선생님이 확인하면 여기에 나와요.</div>'; return; }
    var chars = S.content.characters;
    list.innerHTML = mine.map(function (x) {
      var c = chars.filter(function (k) { return k.num === Number(x.char); })[0] || { name: x.group + '모둠', emoji: '🙂' };
      var me = Number(x.group) === S.group;
      return chatHtml({ kind: 'msg', who: c.name + ' · ' + x.group + '모둠', text: x.text, me: false }, c.emoji).replace('class="msg"', 'class="msg' + (me ? ' ours' : '') + '"');
    }).join('');
  }

  function gateOpen(sc) {
    var gates = S.settings.gates || {};
    return Number(gates[String(S.lesson)] || 0) >= (sc.gate || 1);
  }
  function updateGate() {
    var sc = S.scene;
    if (!sc || S.idx >= S.seq.length) return;
    if (sc.type === '모아보기') {
      if (!sc.gate) { if (!$('#next')) nextButton(); return; }
    } else if (sc.type !== '대기') return;
    var open = gateOpen(sc);
    if (S.st.gateOpen === open && $('#actions').innerHTML) return;
    S.st.gateOpen = open;
    if (open) nextButton(sc.type === '모아보기' ? '다음으로 ▶' : '문이 열렸어요! 계속하기 ▶');
    else if (sc.type === '모아보기') $('#actions').innerHTML = '<div class="waiting"><span class="dots"><i></i><i></i><i></i></span> 친구들 메시지를 읽어요. 선생님이 열면 다음으로 가요.</div>';
    else $('#actions').innerHTML = '<div class="waiting"><span class="dots"><i></i><i></i><i></i></span> 선생님을 기다리는 중…</div>';
  }

  function renderEnd() {
    S.scene = null;
    setTimeout(bindExit, 0);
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
      stampsAdd: stamps, seq: seqNo, dev: deviceId(),
      logs: logs.map(function (l) { l.time = t; return l; })
    });
    render();
  }

  // 이 기기만의 이름 (기기마다 재전송 번호를 따로 세기 위해)
  function deviceId() {
    var id = U.store('dev');
    if (!id) { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); U.store('dev', id); }
    return id;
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
    if (S.cls && S.group) {
      for (var l = 1; l <= 3; l++) U.store('pos_' + S.cls + '_' + S.group + '_' + l, null);
    }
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

  function poll(once) {
    if (!S.polling) return;
    if (once) { clearTimeout(S.pollTimer); if (S.pollBusy) return; }
    S.pollBusy = true;
    var wantFeed = !!(S.scene && S.scene.type === '모아보기');
    Api.call('poll', { cls: S.cls, group: S.group, feed: wantFeed }).then(function (d) {
      if (d.feed) { S.feed = d.feed; renderFeed(d.feed); }
      U.syncTime(d.now);
      return onPoll(d);
    }).catch(function (e) {
      if (e.network) setNet(false);
    }).then(function () {
      S.pollBusy = false;
      clearTimeout(S.pollTimer);
      if (S.polling) S.pollTimer = setTimeout(poll, CONFIG.POLL_MS);
    });
  }

  // 학생이 지금 화면에서 무언가 하고 있는지 (고르기·퀴즈·투표·글쓰기)
  function busy() {
    var sc = S.scene;
    return !!(sc && ['선택', '퀴즈', '투표', '글쓰기', '단톡방', '분류', '암호'].indexOf(sc.type) >= 0);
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
      S.idx = resumeIdx(d.group);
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

  // ---------------- 시연 모드 자동 진행 (&demo=1) ----------------
  // 실제 모둠처럼 화면을 눌러 가며 스스로 진행합니다. 가끔 퀴즈를 틀려 힌트도 보고, 글자도 한 자씩 입력합니다.
  // 왼쪽 아래 버튼으로 멈추거나 다시 움직일 수 있어요. (주소에 &auto=0 을 붙이면 처음부터 멈춘 상태)
  var Auto = (function () {
    var enabled = Api.demo && !/[?&]auto=0(&|$)/.test(location.search) && sessionStorage.getItem('kh_auto') !== 'off';
    var run = 0; // 장면이 바뀔 때마다 늘어남 → 예전 장면의 동작은 멈춤
    var MEMBERS = ['학생1', '학생2', '학생3', '학생4'];
    // 빠르기: 기다리는 시간에 곱하는 값 (작을수록 빠름). 주소에 &speed=0.3 처럼 붙여 바꿀 수 있어요.
    // 화면 아래 속도 버튼으로도 바꿀 수 있어요 (이 창에서 고른 속도가 우선).
    var SPEEDS = [[0.3, '매우 빠름'], [0.45, '빠름'], [0.7, '보통'], [1, '느림']];
    var SPEED = Number(sessionStorage.getItem('kh_speed')) || Number((location.search.match(/[?&]speed=([\d.]+)/) || [])[1]) || 0.45;

    function panel() {
      if (!Api.demo || document.getElementById('auto-ctl')) return;
      var bar = U.h('<div class="auto-bar"><button id="auto-ctl" class="auto-ctl"></button><div class="speed-seg" role="group" aria-label="자동 진행 속도">' +
        SPEEDS.map(function (x) { return '<button data-speed="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>');
      document.body.appendChild(bar);
      var b = bar.querySelector('#auto-ctl');
      U.$all('[data-speed]', bar).forEach(function (x) {
        x.onclick = function () {
          SPEED = Number(x.dataset.speed);
          sessionStorage.setItem('kh_speed', String(SPEED));
          speedLabel();
          U.toast('자동 진행 속도: ' + x.textContent);
        };
      });
      label(); speedLabel();
      b.onclick = function () {
        enabled = !enabled;
        sessionStorage.setItem('kh_auto', enabled ? 'on' : 'off');
        label();
        if (enabled) { if (!S.g && $('.group-btn')) join(); else if (S.scene) scene(S.scene); }
        else run++;
      };
    }
    function speedLabel() {
      U.$all('[data-speed]').forEach(function (x) { x.classList.toggle('on', Number(x.dataset.speed) === SPEED); });
    }
    function label() { var b = document.getElementById('auto-ctl'); if (b) b.textContent = enabled ? '⏸ 자동 진행 중' : '▶ 자동 진행'; }

    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms * SPEED); }); }
    function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); } // 빠르기와 상관없는 짧은 동작
    function alive(my) { return enabled && my === run; }
    // 누르는 모습 보이기
    async function tap(el, my) {
      if (!el || !alive(my)) return false;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await pause(300);
      if (!alive(my)) return false;
      el.classList.add('auto-tap');
      await pause(250);
      el.classList.remove('auto-tap');
      if (!alive(my) || el.disabled) return false;
      el.click();
      return true;
    }
    async function type(el, text, my) {
      if (!el) return;
      el.focus();
      for (var i = 0; i < text.length; i++) {
        if (!alive(my)) return;
        el.value += text.charAt(i);
        el.dispatchEvent(new Event('input'));
        await pause(55 + Math.random() * 45);
      }
    }
    async function waitFor(sel, my, ms) {
      var end = Date.now() + (ms || 600000);
      while (alive(my) && Date.now() < end) { var el = $(sel); if (el) return el; await pause(200); }
      return null;
    }
    function readTime(sc) {
      var n = (sc.text || '').length + (sc.explain || '').length / 2;
      return Math.max(2500, Math.min(6500, 1500 + n * 25));
    }
    function pick(n) { return Math.floor(Math.random() * n); }

    async function join() {
      panel();
      if (!enabled) return;
      var my = ++run;
      await sleep(1500);
      if (!await tap($('.group-btn[data-g="1"]'), my)) return;
      var ins = U.$all('.member-inputs input', S.root);
      for (var i = 0; i < ins.length; i++) { await type(ins[i], MEMBERS[i], my); await sleep(200); }
      await sleep(500);
      await tap($('#join-go'), my);
    }

    async function scene(sc) {
      panel();
      if (!enabled) return;
      var my = ++run;
      var next = async function (wait) { await sleep(wait); var n = await waitFor('#next', my); await sleep(600); await tap(n, my); };
      try {
        switch (sc.type) {
          case '선택': {
            await sleep(2500);
            await tap(U.$all('.choice', S.root)[pick(sc.options.length)], my);
            return next(3500);
          }
          case '퀴즈': {
            await sleep(2500);
            var ans = Number(sc.answer) || (sc.answer === 'O' ? 1 : 2);
            if (Math.random() < 0.3) {
              var wrong = U.$all('[data-i]', S.root).filter(function (b) { return Number(b.dataset.i) !== ans; });
              await tap(wrong[pick(wrong.length)], my);
              await sleep(2500);
            }
            await tap($('[data-i="' + ans + '"]'), my);
            return next(3500);
          }
          case '투표': {
            await sleep(1500);
            var need = S.g.count || (S.g.members || []).length || 4;
            for (var v = 0; v < need; v++) {
              var r = Math.random(), k = r < 0.5 ? 0 : r < 0.85 ? 1 : 2;
              await tap(U.$all('.vote', S.root)[k], my);
              await pause(800); // 투표 버튼은 0.7초 동안 잠김 → 빠르기와 상관없이 기다림
              await sleep(500);
            }
            return next(1000);
          }
          case '글쓰기': {
            await sleep(2500);
            var chips = U.$all('.chip', S.root);
            var ci = pick(Math.max(1, chips.length));
            if (chips.length) await tap(chips[ci], my);
            var ends = { 1: ' 우리 땅을 지키고 싶었다.', 2: ' 친구들과 함께 만세를 불렀다!', 3: ' 가족을 끌어안고 한참을 울었다.' };
            await type($('textarea.write'), (chips.length ? '' : '나는') + (ends[S.lesson] || ' 끝까지 포기하지 않았다.'), my);
            await sleep(1000);
            await tap($('#send'), my);
            return next(2000);
          }
          case '단톡방': {
            if (sc.options.length) {
              var reply = await waitFor('.reply', my);
              await sleep(2500);
              await tap(U.$all('.reply', S.root)[pick(sc.options.length)], my);
            }
            return next(3500);
          }
          case '분류': {
            for (var c = 0; c < 20 && alive(my); c++) {
              var card = await waitFor('#sort-card, .sort-sum', my);
              if (!card || card.classList.contains('sort-sum')) break;
              await sleep(2200);
              var text = card.textContent.trim();
              var row = sc.options.map(function (o) { return o.split('=>').map(function (x) { return x.trim(); }); })
                .filter(function (p) { return U.$all('#sort-card', S.root)[0] && p[0].replace(/\*\*/g, '') === text; })[0];
              var bins = U.$all('.sort-bin', S.root);
              var right = bins.filter(function (b) { return row && b.dataset.k === row[1]; })[0] || bins[0];
              if (Math.random() < 0.2) { await tap(bins.filter(function (b) { return b !== right; })[0], my); await sleep(2000); }
              await tap(right, my);
              await sleep(2800);
              await tap(await waitFor('#next', my), my);
              await sleep(300);
            }
            return next(4000);
          }
          case '암호': {
            await sleep(3500);
            var code = $('#code');
            var answer = String(sc.answer || '').split('|')[0].trim();
            if (Math.random() < 0.3) {
              await type(code, /^\d+$/.test(answer) ? '1919' : '독립', my);
              await sleep(600);
              await tap($('#unlock'), my);
              await sleep(3000);
              code.value = '';
            }
            await type(code, answer, my);
            await sleep(600);
            await tap($('#unlock'), my);
            return next(4000);
          }
          case '대기':
          case '모아보기':
            return next(sc.type === '모아보기' ? 6000 : 2000);
          default:
            return next(readTime(sc));
        }
      } catch (e) { /* 화면이 바뀌면 조용히 멈춤 */ }
    }

    return { join: join, scene: scene, chatScale: function () { return enabled ? Math.min(1, SPEED * 0.8) : 1; } };
  })();

  return { init: init };
})();
