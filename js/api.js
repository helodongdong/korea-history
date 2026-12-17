/*
 * api.js — 서버(Apps Script) 또는 로컬 체험 모드 저장소에 요청을 보냅니다.
 */
var Api = (function () {
  'use strict';
  // 시연 모드(&demo=1)는 Google 시트에 닿지 않고 이 브라우저 안에서만 돌아감
  var demo = /[?&]demo=1(&|$)/.test(location.search);
  var local = demo || !CONFIG.API_URL;

  function call(action, data) {
    var req = Object.assign({ action: action }, data || {});
    if (local) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          var res = Core.handle(JSON.parse(JSON.stringify(req)), MockStore);
          if (res.ok) resolve(res.data); else reject(new Error(res.error));
        }, 60);
      });
    }
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 45000);
    // Content-Type을 지정하지 않으면 text/plain 으로 보내져 CORS 사전 요청 없이 Apps Script에 닿습니다.
    return fetch(CONFIG.API_URL, {
      method: 'POST',
      body: JSON.stringify(req),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw netError('서버 응답 오류 (' + r.status + ')');
      return r.json();
    }, function (e) {
      clearTimeout(timer);
      throw netError('인터넷 연결을 확인해 주세요.');
    }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || '알 수 없는 오류');
      return res.data;
    });
  }

  function netError(msg) { var e = new Error(msg); e.network = true; return e; }

  return { call: call, local: local, demo: demo };
})();
