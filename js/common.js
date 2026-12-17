/*
 * common.js — 화면들이 함께 쓰는 도구
 */
var U = (function () {
  'use strict';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 받침 유무에 맞춰 조사 고르기
  function hasBatchim(word) {
    var ch = String(word || '').trim().slice(-1);
    var code = ch.charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) return false;
    return (code - 0xac00) % 28 !== 0;
  }
  var JOSA = [
    ['이라면', '라면'], ['이에요', '예요'], ['이야', '야'], ['이는', '는'],
    ['이', '가'], ['은', '는'], ['을', '를'], ['과', '와'], ['아', '야']
  ];
  function fillName(text, name) {
    if (!name) return String(text || '').replace(/\{이름\}/g, '우리 인물');
    return String(text || '').replace(/\{이름\}(이라면|이에요|이야|이는|으로|이|은|을|과|가|는|를|와|라면|예요|로)?/g, function (m, j) {
      if (!j) return name;
      if (j === '으로' || j === '로') { // ㄹ받침 뒤에는 "로"
        var last = String(name).trim().slice(-1).charCodeAt(0) - 0xac00;
        return name + (hasBatchim(name) && last % 28 !== 8 ? '으로' : '로');
      }
      var b = hasBatchim(name);
      for (var i = 0; i < JOSA.length; i++) {
        if (JOSA[i][0] === j || JOSA[i][1] === j) return name + (b ? JOSA[i][0] : JOSA[i][1]);
      }
      return name + j;
    });
  }

  function inline(s) {
    return esc(s).replace(/\*\*(.+?)\*\*/g, '<b class="kw">$1</b>');
  }

  // 장면 내용 → HTML (한 줄씩, "이름: 대사"는 말풍선)
  function richText(text, opt) {
    opt = opt || {};
    var name = opt.name || '';
    var filled = fillName(text, name);
    return filled.split(/\r?\n/).filter(function (l) { return l.trim(); }).map(function (line) {
      var m = opt.dialogue === false ? null : line.match(/^([가-힣A-Za-z]{1,8})\s*:\s+(.+)$/);
      if (m) {
        var me = name && m[1] === name;
        return '<div class="bubble' + (me ? ' me' : '') + '"><span class="who">' + esc(m[1]) + '</span><span class="say">' + inline(m[2]) + '</span></div>';
      }
      return '<p>' + inline(line) + '</p>';
    }).join('');
  }

  function h(html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); el.hidden = true; }, ms || 2600);
  }

  // 서버 시간과의 차이(타이머를 모든 기기에서 똑같이 보이게)
  var offset = 0;
  function syncTime(serverNow) { if (serverNow) offset = serverNow - Date.now(); }
  function serverNow() { return Date.now() + offset; }

  function fmtTime(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(s / 60);
    s = s % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  var SP = /[?&]demo=1(&|$)/.test(location.search) ? 'kh_d_' : 'kh_';
  function store(key, val) {
    key = SP.slice(3) + key;
    try {
      if (val === undefined) { var v = localStorage.getItem('kh_' + key); return v ? JSON.parse(v) : null; }
      if (val === null) localStorage.removeItem('kh_' + key);
      else localStorage.setItem('kh_' + key, JSON.stringify(val));
    } catch (e) { return null; }
  }

  function qrSvg(text) {
    var qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  }

  function baseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  // 전체 화면 이벤트 (교사가 보낸 "1919년 3월 1일" 같은 장면)
  var shownEventId = null;
  var shownAt = 0;
  var eventTimer = null;
  function showEvent(settings) {
    var el = $('#event-overlay');
    var ev = settings.event || {};
    // auto(초)가 있으면 이 화면에 나타난 때부터 그 시간이 지나면 저절로 사라짐 (단계 열기와 함께 띄우는 장면)
    // 화면마다 서버 확인 시점이 달라도 모두 같은 시간 동안 보이게 함. 너무 늦게 들어온 화면에는 띄우지 않음.
    var on = settings.eventOn && ev.title;
    var left = 1;
    if (on && ev.auto) {
      var ms = Number(ev.auto) * 1000;
      if (shownEventId === ev.id) left = shownAt + ms - Date.now();
      else left = serverNow() - Number(ev.id) < ms + 20000 ? ms : 0;
    }
    clearTimeout(eventTimer);
    if (on && left > 0) {
      if (ev.auto) eventTimer = setTimeout(function () { showEvent(settings); }, left + 50);
      if (shownEventId !== ev.id || el.hidden) {
        if (shownEventId !== ev.id) shownAt = Date.now();
        shownEventId = ev.id;
        el.innerHTML = '<div class="event-inner"><div class="event-bell">🔔</div>' +
          '<div class="event-title">' + esc(ev.title) + '</div>' +
          (ev.sub ? '<div class="event-sub">' + esc(ev.sub) + '</div>' : '') + '</div>';
        el.hidden = false;
        el.classList.remove('play');
        void el.offsetWidth;
        el.classList.add('play');
      }
    } else {
      if (on && ev.auto) shownEventId = ev.id; // 이미 끝난 자동 이벤트는 다시 띄우지 않음
      if (!el.hidden) { el.hidden = true; el.innerHTML = ''; }
    }
  }

  function localBadge() {
    if (Api.demo) return '<div class="local-badge demo" title="실제 학생 데이터가 아니에요">🎬 시연 모드 · 가상 데이터</div>';
    if (!Api.local) return '';
    return '<div class="local-badge" title="config.js에 API_URL을 넣으면 Google 시트와 연결됩니다">로컬 체험 모드</div>';
  }

  return {
    $: $, $all: $all, esc: esc, inline: inline, richText: richText, fillName: fillName, h: h, toast: toast,
    syncTime: syncTime, serverNow: serverNow, fmtTime: fmtTime, store: store, qrSvg: qrSvg,
    baseUrl: baseUrl, showEvent: showEvent, localBadge: localBadge
  };
})();
