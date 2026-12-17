/*
 * mock.js — 로컬 체험 모드 저장소 (config.js의 API_URL이 비어 있을 때)
 * 같은 브라우저의 여러 탭이 localStorage를 함께 쓰므로, 탭 하나는 교사 화면, 다른 탭은 모둠 화면으로 열어
 * Google 시트 없이도 전체 흐름을 시험해 볼 수 있습니다.
 */
var MockStore = (function () {
  'use strict';
  // 시연 모드(&demo=1)는 따로 저장해 로컬 체험 데이터와 섞이지 않게 함
  var P = /[?&]demo=1(&|$)/.test(location.search) ? 'kh_demo_' : 'kh_mock_';
  function get(k, d) {
    try { var v = localStorage.getItem(P + k); return v ? JSON.parse(v) : d; } catch (e) { return d; }
  }
  function set(k, v) { localStorage.setItem(P + k, JSON.stringify(v)); }

  return {
    getSettings: function () {
      var s = get('settings', null);
      if (!s) { s = Object.assign({}, Core.DEFAULT_SETTINGS, SEED.settings); set('settings', s); }
      return s;
    },
    setSettings: function (patch) { set('settings', Object.assign(this.getSettings(), patch)); },
    getContent: function () { return { scenes: SEED.scenes, characters: SEED.characters, diag: SEED.diag }; },
    reloadContent: function () {},
    getGroups: function (cls) { return get('groups_' + cls, []); },
    putGroup: function (g) {
      var list = this.getGroups(g.cls).filter(function (x) { return x.group !== g.group; });
      list.push(g);
      list.sort(function (a, b) { return a.group - b.group; });
      set('groups_' + g.cls, list);
    },
    touch: function (cls, group, t) { var s = get('seen_' + cls, {}); s[group] = t; set('seen_' + cls, s); },
    getSeen: function (cls) { return get('seen_' + cls, {}); },
    appendLogs: function (rows) { set('logs', get('logs', []).concat(rows)); },
    getLogs: function () { return get('logs', []); },
    putSubmission: function (sub) {
      var list = get('subs', []).filter(function (x) { return x.id !== sub.id; });
      list.push(sub);
      list.sort(function (a, b) { return a.time - b.time; });
      set('subs', list);
    },
    getSubmissions: function (cls) { return get('subs', []).filter(function (x) { return x.cls === cls; }); },
    putDiag: function (rec) { set('diag', get('diag', []).filter(function (x) { return x.key !== rec.key; }).concat([rec])); },
    getDiag: function () { return get('diag', []); },
    clearClass: function (cls) {
      set('groups_' + cls, []);
      set('seen_' + cls, {});
      set('logs', get('logs', []).filter(function (x) { return x.cls !== cls; }));
      set('subs', get('subs', []).filter(function (x) { return x.cls !== cls; }));
      set('diag', get('diag', []).filter(function (x) { return x.cls !== cls; }));
    },
    withLock: function (fn) { return fn(); },
    wipeAll: function () {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf(P) === 0) localStorage.removeItem(k); });
    }
  };
})();
