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
