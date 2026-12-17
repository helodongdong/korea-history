// 시연 모드 자동 진행 시험: 교사 화면(시연) + 학생 화면(1모둠 자동 진행)을 띄워 한 차시가 사람 손 없이 끝나는지 확인
// 실행: python3 -m http.server 8123 을 켠 뒤 node test/demo-auto.e2e.js 2   (차시 번호, 차시마다 3~5분)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..') + '/';
const LESSON = Number(process.argv[2] || 1);
const SHOT = process.env.SHOT_DIR || '';
const results = [];
const check = (n, c, d) => { results.push((c ? 'PASS ' : 'FAIL ') + '[' + LESSON + '차시] ' + n + (d ? ' — ' + d : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext();
  let googleHits = 0;
  await ctx.route(/script\.google(usercontent)?\.com/, r => { googleHits++; r.abort(); });
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); }); };
  const t = await ctx.newPage(); watch(t, '교사'); await t.setViewportSize({ width: 1200, height: 900 });
  t.on('dialog', d => d.accept());
  await t.goto('http://localhost:8123/?view=teacher&demo=1');
  await t.waitForSelector('.t-tabs');
  if (LESSON !== 1) { await t.click('[data-lesson="' + LESSON + '"]'); await t.waitForTimeout(1000); }
  const g = await ctx.newPage(); watch(g, '학생'); await g.setViewportSize({ width: 820, height: 1000 });
  const t0 = Date.now();
  await g.goto('http://localhost:8123/?view=group&demo=1');
  await g.waitForSelector('main.scene', { timeout: 30000 });
  check('학생 화면이 스스로 1모둠으로 참여', ((await g.textContent('.g-head small')) || '').includes('1모둠'), ((Date.now() - t0) / 1000).toFixed(0) + '초');
  check('자동 진행 버튼 표시', ((await g.textContent('#auto-ctl')) || '').includes('자동 진행 중'));
  const seen = new Set();
  let shots = 0, lastTitle = '', stuckSince = Date.now(), endOk = false, eventSeen = false;
  while (Date.now() - t0 < 9 * 60000) {
    await g.waitForTimeout(1000);
    if (await g.$('main.scene.end')) { endOk = true; break; }
    const kind = await g.evaluate(() => (document.querySelector('main.scene') || {}).className || '');
    seen.add(kind.replace('scene t-', ''));
    if (await g.$eval('#event-overlay', e => !e.hidden).catch(() => false)) eventSeen = true;
    const title = await g.textContent('h2').catch(() => '');
    if (title !== lastTitle) { lastTitle = title; stuckSince = Date.now(); if (SHOT && shots < 40 && /단톡방|분류|암호|퀴즈|글쓰기/.test(kind)) { await g.waitForTimeout(2500); await g.screenshot({ path: SHOT + '/auto-' + LESSON + '-' + String(shots++).padStart(2, '0') + '.png' }); } }
    if (Date.now() - stuckSince > 90000) { check('한 장면에 90초 넘게 멈추지 않음', false, title + ' / ' + kind); break; }
  }
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  check('사람 손 없이 차시 끝까지', endOk, mins + '분, 지나간 장면 종류: ' + [...seen].join(','));
  if (LESSON >= 2) check('단계가 저절로 열리고 이벤트 장면이 보임', eventSeen);
  await t.click('[data-tab="board"]'); await t.waitForTimeout(3500);
  const cards = await t.$$eval('.gcard', x => x.length);
  check('교사 화면에 모둠 6개', cards === 6, String(cards));
  const g1 = await t.locator('.gcard', { hasText: '1모둠' }).textContent();
  check('교사 화면에 1모둠 완료 표시', g1.includes('차시 완료'), g1.slice(0, 60));
  if (SHOT) await t.screenshot({ path: SHOT + '/auto-' + LESSON + '-teacher.png' });
  await t.click('[data-tab="report"]'); await t.waitForTimeout(2500);
  const rep = await t.textContent('#rep');
  if (LESSON === 3) check('사후 퀴즈가 저절로 열리고 가상 학생 제출', /사후/.test(rep) && !/사후[^0-9]*0명/.test(rep));
  check('Google 서버 요청 없음', googleHits === 0, String(googleHits));
  check('브라우저 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(results.join('\n'));
  await b.close();
})().catch(e => { console.log(results.join('\n')); console.error('TEST CRASH', e.message); process.exit(1); });
