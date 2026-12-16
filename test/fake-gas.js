// Apps Script 서비스(SpreadsheetApp, CacheService 등)를 흉내 내어 Code.gs를 Node에서 시험합니다.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeSheet(name) {
  const sh = {
    name, data: [], formats: {},
    getName: () => name,
    getLastRow() { let n = sh.data.length; while (n > 0 && sh.data[n - 1].every(v => v === '' || v === undefined)) n--; return n; },
    getLastColumn() { return Math.max(0, ...sh.data.map(r => { let n = r.length; while (n > 0 && (r[n - 1] === '' || r[n - 1] === undefined)) n--; return n; })); },
    getRange(a, b, c, d) {
      if (typeof a === 'string') return { setNumberFormat() { return this; } };
      const row = a, col = b, nr = c || 1, nc = d || 1;
      const rng = {
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) { const r = []; for (let j = 0; j < nc; j++) { const v = (sh.data[row - 1 + i] || [])[col - 1 + j]; r.push(v === undefined ? '' : v); } out.push(r); }
          return out;
        },
        setValues(v) {
          if (v.length !== nr || v[0].length !== nc) throw new Error('setValues 크기 불일치 ' + v.length + 'x' + v[0].length + ' vs ' + nr + 'x' + nc);
          for (let i = 0; i < nr; i++) { sh.data[row - 1 + i] = sh.data[row - 1 + i] || []; for (let j = 0; j < nc; j++) sh.data[row - 1 + i][col - 1 + j] = v[i][j]; }
          return rng;
        },
        setValue(v) { return rng.setValues([[v]]); },
        clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (sh.data[row - 1 + i]) sh.data[row - 1 + i][col - 1 + j] = ''; return rng; },
        setNumberFormat() { return rng; }, setFontWeight() { return rng; }, setBackground() { return rng; },
        setWrap() { return rng; }, setVerticalAlignment() { return rng; }
      };
      return rng;
    },
    appendRow(r) { sh.data[sh.getLastRow()] = r.slice(); },
    setFrozenRows() {}, setColumnWidth() {}
  };
  return sh;
}

function makeEnv() {
  const sheets = [makeSheet('시트1')];
  const ss = {
    getId: () => 'fake-id',
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; },
    getSheets: () => sheets,
    deleteSheet: s => sheets.splice(sheets.indexOf(s), 1)
  };
  const store = new Map();
  const cache = {
    get: k => (store.has(k) ? store.get(k) : null),
    put: (k, v) => { if (String(v).length > 100000) throw new Error('cache value too big'); store.set(k, String(v)); },
    putAll: m => Object.keys(m).forEach(k => cache.put(k, m[k])),
    getAll: ks => { const o = {}; ks.forEach(k => { if (store.has(k)) o[k] = store.get(k); }); return o; },
    remove: k => store.delete(k),
    removeAll: ks => ks.forEach(k => store.delete(k))
  };
  const props = {};
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss, getUi: () => { throw new Error('no ui'); } },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock() { return true; }, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  const call = req => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(req) } }).s);
  return { ctx, ss, cache: store, call, clearCache: () => store.clear() };
}

module.exports = { makeEnv };
