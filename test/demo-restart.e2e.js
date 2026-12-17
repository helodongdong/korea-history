// 시연 "처음부터 다시"와 반 기록 초기화 뒤 학생 화면이 첫 장면부터 다시 시작하는지 시험
// 실행: python3 -m http.server 8123 을 켠 뒤 node test/demo-restart.e2e.js
const { chromium } = require('playwright');
const R = []; const check = (n, c, d) => R.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : ''));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext();
  await ctx.route(/script\.google(usercontent)?\.com/, r => r.abort());
  const errors = [];
  const t = await ctx.newPage(); t.on('dialog', d => d.accept()); t.on('pageerror', e => errors.push('교사: ' + e.message));
  await t.goto('http://localhost:8123/?view=teacher&demo=1'); await t.waitForSelector('.t-tabs');
  const g = await ctx.newPage(); g.on('pageerror', e => errors.push('학생: ' + e.message)); g.on('dialog', d => d.accept());
  await g.setViewportSize({ width: 820, height: 1000 });
  await g.goto('http://localhost:8123/?view=group&demo=1&speed=0.08');
  const t0 = Date.now();
  while (!(await g.$('main.scene.end')) && Date.now() - t0 < 360000) await g.waitForTimeout(1000);
  check('시연 1차시 끝 화면까지 진행', !!(await g.$('main.scene.end')), (await g.textContent('h2').catch(()=>'')) + ' / ' + ((Date.now() - t0) / 1000).toFixed(0) + '초'); if(0)check('',0, ((Date.now() - t0) / 1000).toFixed(0) + '초');
  // 교사 화면: 처음부터 다시
  await t.click('[data-tab="settings"]'); await t.waitForTimeout(500);
  await t.click('#demo-restart'); await t.waitForSelector('.t-tabs'); const tr = Date.now();
  // 학생 창: 끝 화면이 아니라 첫 장면으로 다시 시작해야 함
  let first = '', sawEnd = false;
  while (Date.now() - tr < 25000) {
    await g.waitForTimeout(500);
    if (Date.now() - tr > 6000 && await g.$('main.scene.end')) { sawEnd = true; break; }
    const k = await g.evaluate(() => (document.querySelector('main.scene') || {}).className || '');
    if (/t-인물소개/.test(k) && !first) first = ((Date.now() - tr) / 1000).toFixed(1) + '초';
  }
  check('처음부터 다시 → 학생 창이 첫 장면(인물 카드)부터 다시 시작', !!first && !sawEnd, first || 'no');
  const stamps = await g.textContent('.g-head').catch(() => '');
  check('끝 화면으로 건너뛰지 않음', !sawEnd);
  // 학생 창이 다시 진행하는지 (10초 더)
  await g.waitForTimeout(12000);
  const k2 = await g.evaluate(() => (document.querySelector('main.scene') || {}).className || '');
  check('다시 자동 진행', !/end/.test(k2), k2);
  // 반 기록 초기화(시연 A반) 경로: 학생 멈춘 상태로 초기화 → 다시 들어오면 처음부터
  await g.click('#auto-ctl'); await g.waitForTimeout(1500);
  await t.click('[data-tab="settings"]'); await t.waitForTimeout(500);
  const opt = await t.$$eval('#reset-cls option', o => o.map(x => x.value));
  await t.selectOption('#reset-cls', opt.includes('A') ? 'A' : opt[0]);
  t.removeAllListeners('dialog'); t.on('dialog', d => d.type() === 'prompt' ? d.accept('초기화') : d.accept());
  await t.click('#reset'); const tw = Date.now();
  let join = false;
  while (Date.now() - tw < 15000) { await g.waitForTimeout(500); if (await g.$('.join, #join, [data-group]')) { join = true; break; } }
  check('반 기록 초기화 → 학생 창이 모둠 고르기 화면으로', join, ((Date.now() - tw) / 1000).toFixed(1) + '초');
  if (join) {
    const ac = await g.textContent('#auto-ctl').catch(() => 'none');
    if (/멈춤|다시|▶/.test(ac)) await g.click('#auto-ctl');
    await g.waitForTimeout(10000);
    console.log('auto-ctl was:', ac, '| body:', ((await g.textContent('body')) || '').replace(/\s+/g, ' ').slice(0, 160));
    const k3 = await g.evaluate(() => (document.querySelector('main.scene') || {}).className || '');
    check('초기화 뒤 다시 들어오면 앞쪽 장면부터 (끝 화면 아님)', /t-인물소개|t-스토리|t-역할/.test(k3) && !/end/.test(k3), k3);
  }
  check('브라우저 오류 없음', !errors.length, errors.slice(0, 3).join(' | '));
  console.log(R.join('\n')); await b.close();
})().catch(e => { console.log(R.join('\n')); console.error('CRASH', e.message); process.exit(1); });
