/*
 * main.js — Apps Script 진입점 (웹앱 API + 처음 설정)
 */
function doPost(e) {
  var req = {};
  try { req = JSON.parse(e.postData.contents); } catch (err) { req = {}; }
  return json_(Core.handle(req, SheetStore));
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action) return json_(Core.handle(p, SheetStore));
  return json_({ ok: true, data: { message: '일제강점기 수업 웹앱 API가 작동 중입니다.', now: Date.now() } });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 시트 메뉴 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('수업 웹앱')
    .addItem('① 처음 설정 (탭 만들기)', 'setup')
    .addItem('콘텐츠 고친 뒤 반영하기', 'refreshContent')
    .addSeparator()
    .addItem('2차시 기본 내용 넣기', 'importLesson2')
    .addItem('3차시 기본 내용 넣기', 'importLesson3')
    .addSeparator()
    .addItem('기본 콘텐츠로 되돌리기 (주의)', 'resetContentToSeed')
    .addToUi();
}

/** ① 처음 한 번 실행: 탭을 만들고 기본 콘텐츠를 채웁니다. 이미 있는 탭의 내용은 지우지 않습니다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());

  // 설정
  var st = ensureSheet_(ss, SHEETS.settings, TABLE_HEADERS.settings);
  if (st.getLastRow() < 2) {
    var s = {};
    var k;
    for (k in Core.DEFAULT_SETTINGS) s[k] = Core.DEFAULT_SETTINGS[k];
    for (k in SEED.settings) s[k] = SEED.settings[k];
    st.getRange('B:B').setNumberFormat('@');
    var rows = Object.keys(s).map(function (key) {
      var v = s[key];
      return [key, typeof v === 'object' ? JSON.stringify(v) : String(v), SETTING_NOTES[key] || ''];
    });
    st.getRange(2, 1, rows.length, 3).setValues(rows);
  }

  // 콘텐츠 3종
  ['scenes', 'characters', 'diag'].forEach(function (key) {
    var heads = Core.HEADERS[key].map(function (p) { return p[1]; });
    var sh = ensureSheet_(ss, SHEETS[key], heads);
    if (sh.getLastRow() < 2) writeSeed_(sh, key);
  });

  // 기록용 탭
  ensureSheet_(ss, SHEETS.groups, TABLE_HEADERS.groups);
  ensureSheet_(ss, SHEETS.logs, TABLE_HEADERS.logs);
  ensureSheet_(ss, SHEETS.subs, TABLE_HEADERS.subs);
  ensureSheet_(ss, SHEETS.diagRes, TABLE_HEADERS.diagRes);

  var first = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);

  SheetStore.reloadContent();
  return '설정 완료';
}

/** 콘텐츠 시트를 고친 뒤 실행하면 학생 화면에 새 내용이 반영됩니다. (교사 화면의 버튼과 같음) */
function refreshContent() {
  SheetStore.reloadContent();
  var s = Core.normSettings(SheetStore.getSettings());
  SheetStore.setSettings({ contentVersion: s.contentVersion + 1 });
}

/** 콘텐츠·인물·진단문항 탭을 기본 내용으로 덮어씁니다. 직접 고친 내용은 사라집니다. */
function resetContentToSeed() {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {}
  if (ui) {
    var r = ui.alert('콘텐츠·인물·진단문항 탭을 기본 내용으로 덮어씁니다. 직접 고친 내용은 사라져요. 계속할까요?', ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ['scenes', 'characters', 'diag'].forEach(function (key) {
    var sh = ss.getSheetByName(SHEETS[key]);
    if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
    if (sh) writeSeed_(sh, key);
  });
  refreshContent();
}

/** n차시 줄만 기본 내용으로 넣기 (1차시 등 다른 차시에서 고친 내용은 그대로) */
function importLesson2() { return importLesson_(2); }
function importLesson3() { return importLesson_(3); }
function importLesson_(n) {
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) {}
  if (ui) {
    var r = ui.alert(n + '차시 줄을 기본 내용으로 바꿉니다. ' + n + '차시에서 직접 고친 내용은 사라지고, 다른 차시는 그대로예요. 계속할까요?', ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var res = SheetStore.replaceLesson(n);
  refreshContent();
  if (ui) ui.alert(n + '차시 장면 ' + res.added + '줄을 넣었어요.');
  return res;
}

function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#efe6d2');
    sh.setFrozenRows(1);
  }
  return sh;
}

function writeSeed_(sh, key) {
  var heads = Core.HEADERS[key];
  var rows = SEED[key].map(function (r) {
    return heads.map(function (p) { var v = r[p[0]]; return v === undefined || v === null ? '' : String(v); });
  });
  if (!rows.length) return;
  var range = sh.getRange(2, 1, rows.length, heads.length);
  range.setNumberFormat('@');
  range.setValues(rows);
  range.setWrap(true).setVerticalAlignment('top');
  if (key === 'scenes') {
    sh.setColumnWidth(8, 420); // 내용
    sh.setColumnWidth(9, 320); // 선택지
    sh.setColumnWidth(12, 260); // 해설
  }
}
