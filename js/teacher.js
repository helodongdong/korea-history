/*
 * teacher.js — 교사 화면 (교실 스크린)
 * 진행판 · 접속 QR · 진단 퀴즈 · 학생 글 · 결과 · 설정
 */
var TeacherView = (function () {
  'use strict';
  var $ = U.$, esc = U.esc;
  var S = { root: null, pin: '', settings: null, content: null, state: null, tab: 'board', timer: null, report: null, reportScope: 'cls', bigFeed: false };

  var TABS = [
    ['board', '🗺️ 진행판'], ['qr', '📱 접속 QR'], ['diag', '📝 진단 퀴즈'],
    ['subs', '💬 학생 글'], ['report', '📊 결과'], ['settings', '⚙️ 설정']
  ];
  var EVENTS = [
    { title: '1910년 8월 29일', sub: '나라의 주권을 빼앗기다 — 국권 피탈' },
    { title: '1919년 3월 1일', sub: '“대한 독립 만세!” 전국에 울려 퍼진 함성' },
    { title: '1945년 8월 15일', sub: '광복 — 우리 땅에 다시 해가 뜨다' }
  ];
  var ERAS = [
    { from: 1910, to: 1919, name: '무단 통치', cls: 'era1' },
    { from: 1919, to: 1931, name: '문화 통치', cls: 'era2' },
    { from: 1931, to: 1945, name: '민족 말살 통치', cls: 'era3' }
  ];

  function init(root) {
    S.root = root;
    document.body.classList.add('teacher');
    var pin = sessionStorage.getItem('kh_pin');
    if (Api.demo) { Demo.start(); login(Core.normSettings(MockStore.getSettings()).pin, true); return; }
    if (pin) login(pin, true); else renderLogin();
  }

  function renderLogin(msg) {
    S.root.innerHTML = '<div class="center-card login"><div class="big-emoji">🔐</div><h2>교사 화면</h2>' +
      (msg ? '<p class="notice">' + esc(msg) + '</p>' : '') +
      '<input id="pin" class="input pin" type="password" inputmode="numeric" placeholder="PIN" autocomplete="off">' +
      '<button class="btn primary big" id="go">들어가기</button>' +
      (Api.local ? '<p class="muted small">로컬 체험 모드의 PIN은 1234예요.</p>' : '') + '</div>' + U.localBadge();
    var go = function () { login($('#pin').value.trim()); };
    $('#go').onclick = go;
    $('#pin').onkeydown = function (e) { if (e.key === 'Enter') go(); };
    $('#pin').focus();
  }

  function login(pin, silent) {
    Api.call('tLogin', { pin: pin }).then(function (d) {
      S.pin = pin;
      sessionStorage.setItem('kh_pin', pin);
      S.settings = d.settings;
      S.content = d.content;
      U.syncTime(d.now);
      renderShell();
      poll();
      setInterval(tick, 500);
    }).catch(function (e) {
      sessionStorage.removeItem('kh_pin');
      renderLogin(silent ? '' : e.message);
    });
  }

  function T(action, data) { return Api.call(action, Object.assign({ pin: S.pin }, data || {})); }

  function setSettings(patch) {
    return T('tSet', { patch: patch }).then(function (d) {
      S.settings = d.settings;
      U.syncTime(d.now);
      renderTop();
      renderTab(false); // 입력 중인 칸은 지우지 않도록 바뀐 부분만 다시 그림
    }).catch(function (e) { U.toast(e.message); });
  }

  // ---------------- 틀 ----------------
  function renderShell() {
    S.root.innerHTML = '<div class="t-wrap"><header class="t-top" id="t-top"></header>' +
      '<nav class="t-tabs">' + TABS.map(function (t) { return '<button data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</nav>' +
      '<section id="t-body"></section></div>' + U.localBadge();
    U.$all('.t-tabs button').forEach(function (b) {
      b.onclick = function () { S.tab = b.dataset.tab; renderTab(true); };
    });
    renderTop();
    renderTab(true);
  }

  function renderTop() {
    var s = S.settings;
    $('#t-top').innerHTML =
      '<div class="t-title">🎴 1910–1945, 나의 인물로 살아보기</div>' +
      '<div class="t-ctrl"><span class="lbl">반</span><div class="seg">' + CONFIG.CLASSES.map(function (c) {
        return '<button data-cls="' + esc(c) + '" class="' + (s['class'] === c ? 'on' : '') + '">' + esc(c) + '반</button>';
      }).join('') + '</div></div>' +
      '<div class="t-ctrl"><span class="lbl">차시</span><div class="seg">' + [1, 2, 3].map(function (n) {
        return '<button data-lesson="' + n + '" class="' + (s.lesson === n ? 'on' : '') + '">' + n + '차시</button>';
      }).join('') + '</div></div>' +
      '<div class="t-ctrl timer"><span id="t-timer" class="t-timer">⏱ --:--</span><div class="seg small">' +
      [3, 5, 10].map(function (m) { return '<button data-min="' + m + '">' + m + '분</button>'; }).join('') +
      '<button data-min="0">끄기</button></div></div>' +
      '<button class="btn ghost t-logout" id="top-logout" title="로그아웃하고 홈 화면으로">🚪 로그아웃</button>';
    $('#top-logout').onclick = function () { if (confirm('로그아웃하고 홈 화면으로 갈까요?')) logout(); };
    U.$all('[data-cls]', $('#t-top')).forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.cls === S.settings['class']) return;
        if (!confirm(b.dataset.cls + '반 수업으로 바꿀까요?\n지금 접속한 모둠 화면은 모둠 선택 화면으로 돌아가요.')) return;
        setSettings({ 'class': b.dataset.cls }).then(poll);
      };
    });
    U.$all('[data-lesson]', $('#t-top')).forEach(function (b) {
      b.onclick = function () {
        var n = Number(b.dataset.lesson);
        if (n === S.settings.lesson) return;
        if (!confirm(n + '차시로 바꿀까요? 모든 모둠 화면이 ' + n + '차시로 넘어가요.')) return;
        setSettings({ lesson: n });
      };
    });
    U.$all('[data-min]', $('#t-top')).forEach(function (b) {
      b.onclick = function () {
        var m = Number(b.dataset.min);
        setSettings({ timerEnd: m ? U.serverNow() + m * 60000 : 0 });
      };
    });
    tick();
  }

  // 로그아웃하면 홈 화면으로 (주소의 ?view=teacher 를 지움)
  function logout() { sessionStorage.removeItem('kh_pin'); location.href = U.baseUrl(); }

  function tick() {
    var el = $('#t-timer');
    if (!el || !S.settings) return;
    var end = Number(S.settings.timerEnd || 0);
    var left = end - U.serverNow();
    el.classList.toggle('over', !!end && left <= 0);
    el.textContent = !end ? '⏱ --:--' : (left > 0 ? '⏱ ' + U.fmtTime(left) : '⏰ 시간 끝!');
  }

  // ---------------- 실시간 갱신 ----------------
  function poll() {
    clearTimeout(S.timer);
    T('tState', { cls: S.settings['class'] }).then(function (d) {
      U.syncTime(d.now);
      var lessonChanged = d.settings.lesson !== S.settings.lesson || d.settings['class'] !== S.settings['class'];
      if (d.settings.contentVersion !== S.settings.contentVersion) {
        T('tLogin').then(function (x) { S.content = x.content; });
      }
      S.settings = d.settings;
      S.state = d;
      if (lessonChanged) renderTop();
      renderTab(false);
    }).catch(function (e) {
      if (/PIN/.test(e.message)) { sessionStorage.removeItem('kh_pin'); location.reload(); }
    }).then(function () {
      S.timer = setTimeout(poll, CONFIG.POLL_MS);
    });
  }

  // full=true: 탭 전체(입력칸 포함)를 다시 그림 / false: 움직이는 부분만
  function renderTab(full) {
    U.$all('.t-tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === S.tab); });
    var body = $('#t-body');
    if (full) { body.innerHTML = ''; body.dataset.tab = S.tab; }
    var fn = TAB[S.tab];
    if (fn) fn(body, full);
  }

  function seqFor(ch, lesson) { return Core.buildSequence(S.content.scenes, lesson || S.settings.lesson, ch); }
  function charOf(n) { return S.content.characters.filter(function (c) { return c.num === n; })[0] || { name: '?', emoji: '🙂', job: '' }; }
  function online(group) {
    var t = (S.state && S.state.seen && S.state.seen[group]) || 0;
    return U.serverNow() - t < Math.max(12000, CONFIG.POLL_MS * 4);
  }

  var TAB = {};

  // ---------------- 진행판 ----------------
  TAB.board = function (body, full) {
    if (full) {
      body.innerHTML = '<div class="board"><div class="board-main"><div class="timeline" id="timeline"></div><div class="group-cards" id="group-cards"></div></div>' +
        '<div class="board-side"><div class="panel" id="gates"></div>' +
        '<div class="panel"><h3>📣 전체 화면 이벤트</h3><div class="ev-presets">' +
        EVENTS.map(function (e, i) { return '<button class="btn ghost" data-ev="' + i + '"><b>' + esc(e.title) + '</b><small>' + esc(e.sub) + '</small></button>'; }).join('') +
        '</div><div class="ev-custom"><input id="ev-title" class="input" placeholder="직접 입력 (예: 1927년 2월 15일)"><input id="ev-sub" class="input" placeholder="작은 글씨 (선택)">' +
        '<button class="btn primary" id="ev-send">보내기</button></div>' +
        '<div id="ev-state"></div></div></div></div>';
      U.$all('[data-ev]', body).forEach(function (b) {
        b.onclick = function () { var e = EVENTS[Number(b.dataset.ev)]; sendEvent(e.title, e.sub); };
      });
      $('#ev-send').onclick = function () {
        var t = $('#ev-title').value.trim();
        if (!t) { U.toast('이벤트 제목을 적어 주세요.'); return; }
        sendEvent(t, $('#ev-sub').value.trim());
      };
    }
    var groups = (S.state && S.state.groups) || [];
    renderTimeline(groups);
    renderGates(groups);
    var es = $('#ev-state');
    if (es) {
      var ev0 = S.settings.event || {};
      var on = S.settings.eventOn && ev0.title && !(ev0.auto && U.serverNow() > Number(ev0.id) + ev0.auto * 1000);
      es.innerHTML = on ? '<div class="ev-on">🔔 지금 모든 화면에 표시 중: <b>' + esc(S.settings.event.title) + '</b> <button class="btn danger" id="ev-off">끄기</button></div>'
        : '<div class="muted small">버튼을 누르면 모든 모둠 화면이 그 장면으로 바뀌어요.</div>';
      var off = $('#ev-off');
      if (off) off.onclick = function () { setSettings({ eventOn: false }); };
    }
    renderGroupCards(groups);
  };

  function sendEvent(title, sub) {
    setSettings({ event: { id: String(Date.now()), title: title, sub: sub }, eventOn: true });
  }

  function renderTimeline(groups) {
    var el = $('#timeline');
    if (!el) return;
    var span = 1945 - 1910;
    var pos = function (y) { return Math.max(0, Math.min(100, (y - 1910) / span * 100)); };
    var html = '<div class="tl-eras">' + ERAS.map(function (e) {
      return '<div class="tl-era ' + e.cls + '" style="left:' + pos(e.from) + '%;width:' + (pos(e.to) - pos(e.from)) + '%"><span>' + e.name + '</span></div>';
    }).join('') + '</div><div class="tl-lanes" style="height:' + Math.max(1, groups.length) * 46 + 'px">';
    groups.forEach(function (g, i) {
      var c = charOf(g.char);
      var seq = seqFor(g.char);
      var idx = (g.pos && g.pos[String(S.settings.lesson)]) || 0;
      var y = g.year || 1910;
      // 같은 해 안에서도 진행도에 따라 조금씩 움직이게
      var frac = seq.length ? idx / seq.length : 0;
      var lo = seq.length ? seq[0].year || y : y;
      var hi = seq.length ? seq[seq.length - 1].year || y : y;
      var yy = seq.length && hi > lo ? lo + (hi - lo) * frac : y;
      // 긴 시대를 지나는 차시(3차시 1923→1945)는 지금 장면의 연도에 그대로 표시
      if (hi - lo >= 10) yy = (seq[Math.min(idx, seq.length - 1)] || {}).year || yy;
      html += '<div class="tl-marker' + (online(g.group) ? '' : ' off') + '" style="left:' + pos(yy) + '%;top:' + (i * 46 + 4) + 'px" title="' + esc(c.name) + ' · ' + esc(g.title || '') + '">' +
        '<span class="emo">' + esc(c.emoji) + '</span><span class="gn">' + g.group + '</span></div>';
    });
    html += '</div><div class="tl-axis">' + [1910, 1919, 1927, 1931, 1937, 1940, 1945].map(function (y) {
      return '<span style="left:' + pos(y) + '%">' + y + '</span>';
    }).join('') + '</div>';
    if (!groups.length) html += '<div class="tl-empty">아직 접속한 모둠이 없어요. <b>📱 접속 QR</b> 탭을 화면에 띄워 주세요.</div>';
    el.innerHTML = html;
  }

  function renderGates(groups) {
    var el = $('#gates');
    if (!el) return;
    var lesson = S.settings.lesson;
    var gates = {};
    S.content.scenes.forEach(function (sc) {
      if (sc.lesson !== lesson || gates[sc.gate || 1]) return;
      if (sc.type === '대기' || (sc.type === '모아보기' && sc.gate)) gates[sc.gate || 1] = sc;
    });
    var opened = Number((S.settings.gates || {})[String(lesson)] || 0);
    var keys = Object.keys(gates).map(Number).sort(function (a, b) { return a - b; });
    if (!keys.length) { el.innerHTML = '<h3>🔒 단계 열기</h3><p class="muted small">이 차시에는 대기 단계가 없어요.</p>'; return; }
    el.innerHTML = '<h3>🔒 단계 열기 <small class="muted">' + lesson + '차시</small></h3>' + keys.map(function (k) {
      var sc = gates[k];
      var waiting = groups.filter(function (g) { return g.sceneId === sc.id; }).length;
      var isOpen = opened >= k;
      var ev = gateEvent(sc);
      return '<div class="gate-row ' + (isOpen ? 'open' : '') + '"><span>' + (isOpen ? '✅' : '🔒') + ' ' + esc(sc.title) +
        '<small>' + (isOpen ? '열림' : '기다리는 모둠 ' + waiting + ' / ' + groups.length) + '</small></span>' +
        '<button class="btn ' + (isOpen ? 'ghost' : 'primary') + '" data-gate="' + k + '">' + (isOpen ? '닫기' : '열기' + (ev ? ' + 📣' : '')) + '</button></div>' +
        (ev && !isOpen ? '<div class="gate-ev muted small">열면 모든 화면에 「' + esc(ev.title) + '」 장면이 8초 동안 나와요.</div>' : '') +
        (/진단 퀴즈/.test(sc.title) ? '<div class="gate-ev small">📝 사후 퀴즈: ' + (S.settings.quizMode === 'post' ? '<b>열림</b> · 학생들은 📱 접속 QR 탭의 진단 퀴즈 QR로 풀어요' :
          '<button class="btn primary" data-postquiz>사후 퀴즈 열기</button>') + '</div>' : '');
    }).join('');
    var pq = el.querySelector('[data-postquiz]');
    if (pq) pq.onclick = function () { setSettings({ quizMode: 'post' }); };
    U.$all('[data-gate]', el).forEach(function (b) {
      b.onclick = function () {
        var k = Number(b.dataset.gate);
        var g = Object.assign({}, S.settings.gates || {});
        var opening = opened < k;
        g[String(lesson)] = opening ? k : k - 1;
        var ev = opening && gateEvent(gates[k]);
        if (ev) setSettings({ gates: g, event: { id: String(U.serverNow()), title: ev.title, sub: ev.sub, auto: 8 }, eventOn: true });
        else setSettings({ gates: g });
      };
    });
  }

  // 대기 장면의 선택지 칸: 1줄 = 큰 제목, 2줄 = 작은 글 → 열 때 모든 화면에 띄움
  function gateEvent(sc) {
    if (!sc || sc.type !== '대기' || !sc.options.length) return null;
    return { title: sc.options[0], sub: sc.options.slice(1).join(' ') };
  }

  function renderGroupCards(groups) {
    var el = $('#group-cards');
    if (!el || S.pauseCards) return;
    var lesson = S.settings.lesson;
    el.innerHTML = groups.map(function (g) {
      var c = charOf(g.char);
      var seq = seqFor(g.char);
      var idx = (g.pos && g.pos[String(lesson)]) || 0;
      var pct = seq.length ? Math.round(idx / seq.length * 100) : 0;
      var on = online(g.group);
      var locks = seq.filter(function (x) { return x.type === '암호'; });
      var opened = seq.slice(0, idx).filter(function (x) { return x.type === '암호'; }).length;
      var lockHtml = locks.length ? '<span title="연 금고">' + locks.map(function (x, i) { return i < opened ? '🔓' : '🔒'; }).join('') + '</span>' : '';
      return '<div class="gcard' + (on ? '' : ' off') + '"><div class="gc-head"><span class="gc-emo">' + esc(c.emoji) + '</span>' +
        '<span><b>' + g.group + '모둠</b> · ' + esc(c.name) + '<small>' + esc(c.job) + '</small></span>' +
        '<span class="dot ' + (on ? 'on' : '') + '" title="' + (on ? '접속 중' : '연결 끊김') + '"></span></div>' +
        '<div class="gc-scene">' + esc(idx >= seq.length && seq.length ? '✅ 차시 완료' : (g.title || '시작 전')) + '</div>' +
        '<div class="progress"><i style="width:' + pct + '%"></i></div>' +
        '<div class="gc-foot"><span>' + idx + ' / ' + seq.length + '</span>' + lockHtml + '<span>🔴 ' + (g.stamps || 0) + '</span></div>' +
        '<div class="gc-members">' + esc((g.members || []).join(' · ') || '모둠원 이름 없음') + '</div>' +
        '<select class="gc-char" data-g="' + g.group + '" title="인물 바꾸기">' + S.content.characters.map(function (x) {
          return '<option value="' + x.num + '"' + (x.num === g.char ? ' selected' : '') + '>' + esc(x.emoji + ' ' + x.name + ' (' + x.job + ')') + '</option>';
        }).join('') + '</select></div>';
    }).join('');
    U.$all('.gc-char', el).forEach(function (sel) {
      sel.onfocus = function () { S.pauseCards = true; };
      sel.onblur = function () { S.pauseCards = false; };
      sel.onchange = function () {
        S.pauseCards = false;
        T('tGroup', { cls: S.settings['class'], group: Number(sel.dataset.g), patch: { char: Number(sel.value) } })
          .then(function () { U.toast('인물을 바꿨어요.'); poll(); }).catch(function (e) { U.toast(e.message); });
      };
    });
  }

  // ---------------- 접속 QR ----------------
  TAB.qr = function (body, full) {
    if (!full) return;
    var base = U.baseUrl();
    var g = base + '?view=group' + (Api.demo ? '&demo=1' : '');
    var q = base + '?view=quiz' + (Api.demo ? '&demo=1' : '');
    body.innerHTML = '<div class="qr-wrap">' +
      '<div class="qr-card"><h2>🎴 모둠 참여</h2><div class="qr">' + U.qrSvg(g) + '</div><div class="qr-url">' + esc(g) + '</div><p>모둠당 아이패드 1대로 찍어요</p></div>' +
      '<div class="qr-card"><h2>📝 진단 퀴즈</h2><div class="qr">' + U.qrSvg(q) + '</div><div class="qr-url">' + esc(q) + '</div><p>각자 휴대폰으로 찍어요</p></div>' +
      '</div>' + (Api.local ? '<p class="notice center">로컬 체험 모드에서는 다른 기기에서 접속해도 데이터가 공유되지 않아요. 같은 브라우저의 새 탭으로 열어 보세요.</p>' : '');
  };

  // ---------------- 진단 퀴즈 ----------------
  TAB.diag = function (body, full) {
    var mode = S.settings.quizMode;
    if (full) {
      body.innerHTML = '<div class="diag-ctrl panel"><h3>📝 진단 퀴즈 열기 <small class="muted">' + esc(S.settings['class']) + '반</small></h3><div class="seg big">' +
        [['off', '닫기'], ['pre', '사전 퀴즈 열기'], ['post', '사후 퀴즈 열기']].map(function (m) {
          return '<button data-mode="' + m[0] + '">' + m[1] + '</button>';
        }).join('') + '</div><p class="muted small">학생은 📱 접속 QR 탭의 “진단 퀴즈” QR로 들어와요. 같은 번호로 다시 내면 마지막 답으로 바뀌어요.</p></div>' +
        '<div id="diag-live"></div><div id="diag-result"></div>';
      U.$all('[data-mode]', body).forEach(function (b) {
        b.onclick = function () { setSettings({ quizMode: b.dataset.mode }); };
      });
      loadReport('cls').then(function () { renderDiagResult(); });
    }
    U.$all('[data-mode]', body).forEach(function (b) { b.classList.toggle('on', b.dataset.mode === mode); });
    var list = (S.state && S.state.diag) || [];
    var pre = list.filter(function (d) { return d.phase === 'pre'; });
    var post = list.filter(function (d) { return d.phase === 'post'; });
    var cur = mode === 'pre' ? pre : mode === 'post' ? post : [];
    var live = $('#diag-live');
    var sig = mode + pre.length + '/' + post.length;
    if (live.dataset.sig === sig) return;
    live.dataset.sig = sig;
    live.innerHTML = '<div class="diag-counts"><div class="stat"><span>사전</span><b>' + pre.length + '</b>명 제출</div>' +
      '<div class="stat"><span>사후</span><b>' + post.length + '</b>명 제출</div></div>' +
      (mode !== 'off' ? '<div class="name-chips">' + cur.slice().sort(function (a, b) { return a.number - b.number; }).map(function (d) {
        return '<span class="chip">' + d.number + '번 ' + esc(d.name) + '</span>';
      }).join('') + '</div>' : '');
    if (!full) loadReport('cls').then(renderDiagResult);
  };

  function renderDiagResult() {
    var el = $('#diag-result');
    if (!el || !S.report) return;
    el.innerHTML = diagChart(S.report);
  }

  // ---------------- 학생 글 ----------------
  TAB.subs = function (body, full) {
    var subs = (S.state && S.state.subs) || [];
    if (full) {
      body.innerHTML = '<div class="subs-ctrl"><label class="switch"><input type="checkbox" id="big-feed"' + (S.bigFeed ? ' checked' : '') + '> 스크린 표시 모드 (승인된 글만 크게)</label></div><div id="subs-list"></div>';
      $('#big-feed').onchange = function () { S.bigFeed = this.checked; renderTab(true); };
    }
    var el = $('#subs-list');
    var sig = JSON.stringify(subs.map(function (x) { return x.id + x.status; })) + S.bigFeed;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    if (S.bigFeed) {
      var ok = subs.filter(function (x) { return x.status === '승인'; });
      el.innerHTML = '<div class="feed-big">' + (ok.length ? ok.slice().reverse().map(function (x) {
        var c = charOf(x.char);
        return '<div class="feed-card"><div class="fc-who">' + esc(c.emoji + ' ' + c.name) + '</div><div class="fc-text">' + esc(x.text) + '</div></div>';
      }).join('') : '<p class="muted center">아직 공개된 글이 없어요.</p>') + '</div>';
      return;
    }
    if (!subs.length) { el.innerHTML = '<p class="muted center">아직 들어온 글이 없어요.</p>'; return; }
    el.innerHTML = '<div class="subs">' + subs.slice().reverse().map(function (x) {
      var c = charOf(x.char);
      return '<div class="sub st-' + esc(x.status) + '"><div class="sub-meta">' + x.group + '모둠 · ' + esc(c.emoji + ' ' + c.name) + ' · ' + x.lesson + '차시 <span class="badge">' + esc(x.status) + '</span></div>' +
        '<div class="sub-text">' + esc(x.text) + '</div><div class="sub-act">' +
        '<button class="btn primary" data-id="' + esc(x.id) + '" data-st="승인">승인(공개)</button>' +
        '<button class="btn ghost" data-id="' + esc(x.id) + '" data-st="숨김">숨김</button></div></div>';
    }).join('') + '</div>';
    U.$all('[data-st]', el).forEach(function (b) {
      b.onclick = function () {
        T('tSub', { cls: S.settings['class'], id: b.dataset.id, status: b.dataset.st }).then(poll).catch(function (e) { U.toast(e.message); });
      };
    });
  };

  // ---------------- 결과 ----------------
  function loadReport(scope) {
    return T('tReport', { cls: scope === 'all' ? '' : S.settings['class'] }).then(function (r) { S.report = r; return r; })
      .catch(function (e) { U.toast(e.message); });
  }

  // 결과 자동 업데이트: 시연은 1초, 실제 수업은 15초마다 (서버 부담을 줄이려고 더 길게)
  var REP_EVERY = Api.demo ? 800 : 15000; // 시연: 불러오는 시간까지 합쳐 약 1초
  if (Api.demo) setInterval(function () { if (S.tab === 'report') refreshReport(false); }, 250);

  // 바뀐 부분만 고쳐 넣기 → 막대는 부드럽게 늘어나고, 바뀐 줄은 노랗게 빛남
  var CHG_UNIT = 'tr, .hero, .qbar, .vrow, .bar-line, li, h4, p';
  function markChanged(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return;
    var u = el.closest(CHG_UNIT) || el;
    u.classList.remove('rep-chg'); void u.offsetWidth; u.classList.add('rep-chg');
    var panel = u.closest('.panel');
    if (panel && repNews.indexOf(panel) < 0) repNews.push(panel);
  }
  var repNews = [];
  // 위쪽에 "방금 바뀐 곳" 표시 → 누르면 그 부분으로 이동 (아래쪽 표가 바뀌어도 알 수 있게)
  function showNews() {
    var box = $('#rep-news');
    if (!box || !repNews.length) return;
    var panels = repNews.slice(); repNews = [];
    box.innerHTML = '✨ 방금 바뀜: ' + panels.map(function (p, i) {
      var h = p.querySelector('h3'), t = '';
      if (h) Array.prototype.forEach.call(h.childNodes, function (n) { if (n.nodeType === 3) t += n.nodeValue; });
      t = t.split('·')[0].replace(/\s+/g, ' ').trim() || '결과';
      return '<button data-news="' + i + '">' + esc(t) + '</button>';
    }).join('');
    box.hidden = false;
    box.classList.remove('rep-chg'); void box.offsetWidth; box.classList.add('rep-chg');
    U.$all('[data-news]', box).forEach(function (b) { b.onclick = function () { panels[Number(b.dataset.news)].scrollIntoView({ behavior: 'smooth', block: 'center' }); }; });
    clearTimeout(showNews.t); showNews.t = setTimeout(function () { box.hidden = true; }, 6000);
  }
  function morph(a, b) {
    var ac = a.childNodes, bc = b.childNodes, i;
    for (i = 0; i < bc.length; i++) {
      var x = ac[i], y = bc[i];
      if (!x) { var n = y.cloneNode(true); a.appendChild(n); if (n.nodeType === 1) markChanged(n); continue; }
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { var r = y.cloneNode(true); a.replaceChild(r, x); if (r.nodeType === 1) markChanged(r); continue; }
      if (x.nodeType === 3) { if (x.nodeValue !== y.nodeValue) { x.nodeValue = y.nodeValue; markChanged(x); } continue; }
      if (x.nodeType !== 1) continue;
      var k, attrs = y.attributes;
      for (k = 0; k < attrs.length; k++) {
        if (x.getAttribute(attrs[k].name) !== attrs[k].value) {
          x.setAttribute(attrs[k].name, attrs[k].value);
          if (attrs[k].name === 'style') markChanged(x);
        }
      }
      for (k = x.attributes.length - 1; k >= 0; k--) if (!y.hasAttribute(x.attributes[k].name)) x.removeAttribute(x.attributes[k].name);
      morph(x, y);
    }
    while (ac.length > bc.length) a.removeChild(a.lastChild);
  }
  var repBusy = false, repAt = 0, repHtml = '';
  function refreshReport(force) {
    if (repBusy || (!force && Date.now() - repAt < REP_EVERY)) return;
    repBusy = true;
    var scope = S.reportScope;
    loadReport(scope).then(function (r) {
      var el = $('#rep');
      if (!r || !el || S.tab !== 'report' || scope !== S.reportScope) return;
      var html = reportHtml(r);
      if (html !== repHtml || el.querySelector('.spinner')) {
        if (repHtml && !el.querySelector('.spinner')) { var tmp = document.createElement('div'); tmp.innerHTML = html; repNews = []; morph(el, tmp); showNews(); }
        else el.innerHTML = html;
        repHtml = html;
      }
      var st = $('#rep-live');
      if (st) st.textContent = '🔄 자동 업데이트 · ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }).then(function () { repBusy = false; repAt = Date.now(); });
  }

  TAB.report = function (body, full) {
    if (!full) { refreshReport(false); return; }
    repHtml = '';
    body.innerHTML = '<div class="rep-ctrl"><div class="seg"><button data-scope="cls">' + esc(S.settings['class']) + '반</button><button data-scope="all">전체 반</button></div>' +
      '<button class="btn ghost" id="rep-refresh">새로고침</button><button class="btn ghost" id="rep-copy">발표용 요약 복사</button><span class="rep-news" id="rep-news" hidden></span><span class="muted small" id="rep-live"></span></div><div id="rep"><div class="spinner"></div></div>';
    var draw = function () {
      U.$all('[data-scope]', body).forEach(function (b) { b.classList.toggle('on', b.dataset.scope === S.reportScope); });
      repBusy = false; refreshReport(true);
    };
    U.$all('[data-scope]', body).forEach(function (b) { b.onclick = function () { S.reportScope = b.dataset.scope; draw(); }; });
    $('#rep-refresh').onclick = draw;
    $('#rep-copy').onclick = function () {
      if (!S.report) return;
      var t = summaryText(S.report);
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { U.toast('복사했어요!'); }, function () { prompt('아래 내용을 복사하세요', t); });
    };
    draw();
  };

  function pct(v) { return v === null || v === undefined ? '–' : v + '%'; }

  function diagChart(r) {
    var qs = r.diagQuestions;
    var hasPost = r.post.n > 0;
    var head = '<div class="hero-row">' +
      '<div class="hero"><span>사전 평균 정답률</span><b>' + pct(r.pre.avg) + '</b><small>' + r.pre.n + '명</small></div>' +
      '<div class="hero-arrow">→</div>' +
      '<div class="hero post"><span>사후 평균 정답률</span><b>' + pct(r.post.avg) + '</b><small>' + r.post.n + '명</small></div>' +
      (r.matched.n ? '<div class="hero"><span>두 번 모두 푼 학생</span><b>' + r.matched.n + '명</b><small>그중 ' + r.matched.improved + '명 점수 상승 · ' + pct(r.matched.pre) + ' → ' + pct(r.matched.post) + '</small></div>' : '') +
      '</div>';
    var legend = '<div class="legend"><span><i class="sw pre"></i>사전</span>' + (hasPost ? '<span><i class="sw post"></i>사후</span>' : '') + '</div>';
    var rows = qs.map(function (q, i) {
      var a = r.pre.perQ[i], b = r.post.perQ[i];
      return '<div class="qbar"><div class="qb-label" title="' + esc(q) + '"><b>' + (i + 1) + '</b> ' + esc(q) + '</div><div class="qb-bars">' +
        '<div class="bar-line"><span class="track"><i class="bar pre" style="width:' + (a || 0) + '%" title="사전 ' + pct(a) + '"></i></span><span class="val">' + pct(a) + '</span></div>' +
        (hasPost ? '<div class="bar-line"><span class="track"><i class="bar post" style="width:' + (b || 0) + '%" title="사후 ' + pct(b) + '"></i></span><span class="val">' + pct(b) + '</span></div>' : '') +
        '</div></div>';
    }).join('');
    return '<div class="panel"><h3>📝 사전·사후 진단 결과 <small class="muted">' + esc(r.cls) + '</small></h3>' + head + legend + '<div class="qbars">' + rows + '</div></div>';
  }

  function reportHtml(r) {
    var html = (Api.demo ? '<div class="demo-warn">🎬 <b>시연 모드 · 가상 데이터</b> — 실제 수업 결과가 아니에요. 발표의 "수업 결과"에는 실제 반의 결과를 쓰세요.</div>' : '') + diagChart(r);
    // 흥미 투표
    var lessons = Object.keys(r.votes).sort();
    html += '<div class="panel"><h3>🗳️ 차시별 흥미 투표</h3>' + (lessons.length ? '<div class="vote-grid">' + lessons.map(function (l) {
      var v = r.votes[l];
      var total = Object.keys(v).reduce(function (a, k) { return a + v[k]; }, 0);
      var order = ['😆 정말 재밌었어요', '🙂 재밌었어요', '😐 그냥 그랬어요', '😴 지루했어요'];
      Object.keys(v).forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
      var fun = (v[order[0]] || 0) + (v[order[1]] || 0);
      return '<div class="vote-box"><h4>' + l + '차시 <small>' + total + '표 · 재밌었다 ' + Math.round(fun / total * 100) + '%</small></h4>' + order.map(function (k) {
        var n = v[k] || 0;
        return '<div class="vrow"><span class="vk">' + esc(k) + '</span><span class="vbar"><i style="width:' + (total ? n / total * 100 : 0) + '%" title="' + n + '표"></i></span><span class="vn">' + n + '</span></div>';
      }).join('') + '</div>';
    }).join('') + '</div>' : '<p class="muted">아직 투표가 없어요.</p>') + '</div>';
    // 모둠별 참여
    html += '<div class="panel"><h3>🙋 모둠별 참여 기록 <small class="muted">기록 ' + r.totalLogs + '건</small></h3>' + (r.groups.length ?
      '<table class="tbl"><thead><tr><th>반</th><th>모둠</th><th>인물</th><th>선택</th><th>퀴즈·금고</th><th>첫 시도 정답</th><th>카드 분류</th><th>투표</th><th>글</th></tr></thead><tbody>' +
      r.groups.map(function (g) {
        var c = charOf(g.char);
        return '<tr><td>' + esc(g.cls) + '</td><td>' + g.group + '</td><td>' + esc(c.emoji + ' ' + c.name) + '</td><td>' + g.choice + '</td><td>' + g.quiz + '</td><td>' +
          g.firstTry + (g.quiz ? ' <small>(' + Math.round(g.firstTry / g.quiz * 100) + '%)</small>' : '') + '</td><td>' + (g.sort ? g.sortFirst + '/' + g.sort : '-') + '</td><td>' + g.vote + '</td><td>' + g.write + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted">아직 기록이 없어요.</p>') + '</div>';
    // 퀴즈별 정답률
    if (r.quiz.length) {
      html += '<div class="panel"><h3>❓ 수업 중 퀴즈·금고 · 첫 시도 정답률</h3><div class="qbars">' + r.quiz.map(function (q) {
        return '<div class="qbar"><div class="qb-label" title="' + esc(q.text) + '"><b>' + q.lesson + '차시</b> ' + esc(q.title) + ' <small class="muted">' + esc(q.text.slice(0, 40)) + '</small></div>' +
          '<div class="qb-bars"><div class="bar-line"><span class="track"><i class="bar post" style="width:' + q.rate + '%" title="' + q.n + '모둠 중 ' + q.rate + '%"></i></span><span class="val">' + q.rate + '%</span></div></div></div>';
      }).join('') + '</div></div>';
    }
    // 카드 분류: 많이 헷갈린 카드부터
    if (r.sorts && r.sorts.length) {
      html += '<div class="panel"><h3>🃏 카드 분류 · 한 번에 맞힌 비율 <small class="muted">많이 헷갈린 카드부터</small></h3><div class="qbars">' + r.sorts.map(function (q) {
        return '<div class="qbar"><div class="qb-label"><b>' + q.lesson + '차시</b> ' + esc(q.card) + '</div>' +
          '<div class="qb-bars"><div class="bar-line"><span class="track"><i class="bar post" style="width:' + q.rate + '%" title="' + q.n + '모둠 중 ' + q.rate + '%"></i></span><span class="val">' + q.rate + '%</span></div></div></div>';
      }).join('') + '</div></div>';
    }
    if (r.approvedSubs.length) {
      html += '<div class="panel"><h3>💬 학생 목소리 (승인된 글)</h3>' + r.approvedSubs.map(function (t) { return '<blockquote>' + esc(t) + '</blockquote>'; }).join('') + '</div>';
    }
    return html;
  }

  function summaryText(r) {
    var lines = [(Api.demo ? '[시연용 가상 데이터 — 실제 결과 아님] ' : '') + '[' + r.cls + '] 일제강점기 이벤트 수업 결과'];
    lines.push('· 진단 퀴즈 평균 정답률: 사전 ' + pct(r.pre.avg) + ' (' + r.pre.n + '명) → 사후 ' + pct(r.post.avg) + ' (' + r.post.n + '명)');
    if (r.matched.n) lines.push('· 두 번 모두 응시 ' + r.matched.n + '명 중 ' + r.matched.improved + '명 점수 상승');
    Object.keys(r.votes).sort().forEach(function (l) {
      var v = r.votes[l];
      var total = Object.keys(v).reduce(function (a, k) { return a + v[k]; }, 0);
      var fun = Object.keys(v).filter(function (k) { return /정말 재밌|재밌었어요/.test(k) && !/그냥/.test(k); }).reduce(function (a, k) { return a + v[k]; }, 0);
      lines.push('· ' + l + '차시 흥미 투표: ' + total + '표 중 "재밌었다" ' + Math.round(fun / total * 100) + '%');
    });
    lines.push('· 참여 기록 ' + r.totalLogs + '건 (선택·퀴즈·투표·글)');
    return lines.join('\n');
  }

  // ---------------- 설정 ----------------
  TAB.settings = function (body, full) {
    if (!full) return;
    body.innerHTML = '<div class="settings">' +
      (Api.demo ? '<div class="panel demo-panel"><h3>🎬 시연 모드</h3><p>2~6모둠은 <b>가상 모둠</b>이 스스로 움직여요. 진단 결과·투표·글도 모두 <b>가상 데이터</b>예요. Google 시트에는 아무것도 보내지 않아요.</p>' +
        '<p><b>학생 화면</b>: 아래 버튼으로 새 창을 열면 <b>1모둠</b>이 실제 모둠처럼 화면을 눌러 가며 스스로 진행해요. 두 창을 나란히 놓고 발표하세요. (같은 크롬에서 열어야 이어져요)</p>' +
        '<p class="muted small">모든 모둠이 단계에서 기다리면 잠시 뒤 단계가 저절로 열리고, 학생 글은 몇 초 뒤 저절로 승인돼요. 발표자가 먼저 눌러도 돼요.</p>' +
        '<div class="row"><button class="btn primary" id="demo-student">🎴 학생 화면 새 창으로 열기</button><button class="btn ghost" id="demo-pause">' + (Demo.isPaused() ? '▶ 가상 모둠 다시 움직이기' : '⏸ 가상 모둠 멈추기') + '</button>' +
        '<button class="btn danger" id="demo-restart">처음부터 다시</button></div></div>' : '') +
      '<div class="panel"><h3>🔄 콘텐츠 반영</h3><p>Google 시트의 <b>콘텐츠 · 인물 · 진단문항</b> 탭을 고친 뒤 누르면 학생 화면에 바로 반영돼요.</p><button class="btn primary" id="reload">시트 내용 반영하기</button></div>' +
      (Api.local ? '' : '<div class="panel"><h3>📥 차시 기본 내용 넣기</h3><p>시트의 <b>콘텐츠</b> 탭에 새 차시 장면을 넣어요. <b>고른 차시 줄만</b> 바뀌고, 다른 차시에서 고친 내용은 그대로예요.</p>' +
        '<div class="row"><select id="imp-lesson" class="input"><option value="2">2차시</option><option value="3">3차시</option></select>' +
        '<button class="btn primary" id="imp">넣기</button></div></div>') +
      '<div class="panel"><h3>🧹 반 기록 초기화</h3><p>리허설 뒤에 쓰세요. 선택한 반의 <b>모둠·기록·학생 글·진단 결과</b>가 모두 지워져요.</p>' +
      '<div class="row"><select id="reset-cls" class="input">' + CONFIG.CLASSES.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '반</option>'; }).join('') +
      '<option value="T">T반 (테스트용)</option>' + '</select>' +
      '<button class="btn danger" id="reset">초기화</button></div></div>' +
      '<div class="panel"><h3>ℹ️ 연결 정보</h3><p>' + (Api.local ? '<b>로컬 체험 모드</b> — js/config.js 에 API_URL을 넣으면 Google 시트와 연결돼요.' : 'Google 시트와 연결됨') + '</p>' +
      '<p class="muted small">PIN은 Google 시트의 <b>설정</b> 탭에서 바꿀 수 있어요.</p>' +
      '<p class="muted small">서버 코드 버전: <b id="srv-ver">확인 중…</b> <span class="muted">(이 화면 버전: ' + esc(Core.VERSION) + ')</span></p>' +
      '<button class="btn ghost" id="logout">로그아웃</button>' + (Api.local ? ' <button class="btn ghost" id="wipe">체험 데이터 모두 지우기</button>' : '') + '</div></div>';
    $('#reload').onclick = function () {
      T('tReload').then(function (d) { S.content = d.content; U.toast('반영했어요! (버전 ' + d.contentVersion + ')'); poll(); }).catch(function (e) { U.toast(e.message); });
    };
    Api.call('ping').then(function (d) {
      var el = $('#srv-ver');
      if (el) el.innerHTML = esc(d.version || '예전 버전') + (d.version === Core.VERSION ? ' ✅' : ' ⚠️ Code.gs를 새로 붙여 넣고 새 버전으로 배포해 주세요');
    }).catch(function () {});
    var imp = $('#imp');
    if (imp) imp.onclick = function () {
      var n = Number($('#imp-lesson').value);
      if (!confirm(n + '차시 줄을 기본 내용으로 바꿀까요?\n' + n + '차시에서 직접 고친 내용은 사라지고, 다른 차시는 그대로예요.')) return;
      imp.disabled = true;
      T('tImportLesson', { lesson: n }).then(function (d) {
        S.content = d.content;
        U.toast(n + '차시 장면 ' + d.added + '줄을 넣었어요!');
        poll();
      }).catch(function (e) { U.toast(e.message); }).then(function () { imp.disabled = false; });
    };
    $('#reset').onclick = function () {
      var c = $('#reset-cls').value;
      var typed = prompt(c + '반 기록을 모두 지워요. 계속하려면 "초기화"라고 입력하세요.');
      if (typed !== '초기화') return;
      T('tReset', { cls: c }).then(function () { U.toast(c + '반 기록을 지웠어요.'); poll(); }).catch(function (e) { U.toast(e.message); });
    };
    var dr = $('#demo-restart');
    if (dr) dr.onclick = function () { if (confirm('가상 데이터를 처음부터 다시 만들까요?')) { Demo.restart(); location.reload(); } };
    var ds = $('#demo-student');
    if (ds) ds.onclick = function () { window.open(U.baseUrl() + '?view=group&demo=1', 'kh_demo_student', 'width=820,height=1000'); };
    var dp = $('#demo-pause');
    if (dp) dp.onclick = function () { Demo.pause(!Demo.isPaused()); dp.textContent = Demo.isPaused() ? '▶ 가상 모둠 다시 움직이기' : '⏸ 가상 모둠 멈추기'; };
    $('#logout').onclick = logout;
    var wipe = $('#wipe');
    if (wipe) wipe.onclick = function () { if (confirm('체험 데이터를 모두 지울까요?')) { MockStore.wipeAll(); Object.keys(localStorage).forEach(function (k) { if (k.indexOf('kh_') === 0) localStorage.removeItem(k); }); location.reload(); } };
  };

  return { init: init };
})();
