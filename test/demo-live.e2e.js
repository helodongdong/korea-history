// 시연: 결과 탭이 다른 메뉴를 다녀오지 않아도 저절로 업데이트되는지, 학생 화면 속도 버튼이 동작하는지 시험
// 실행: python3 -m http.server 8123 을 켠 뒤 node test/demo-live.e2e.js
const { chromium } = require('playwright');
const SHOT = process.env.SHOT_DIR || '';
const R = []; const check = (n, c, d) => R.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : ''));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext();
  let google = 0; await ctx.route(/script\.google(usercontent)?\.com/, r => { google++; r.abort(); });
  const errors = [];
  const t = await ctx.newPage(); t.on('dialog', d => d.accept()); t.on('pageerror', e => errors.push('교사: ' + e.message));
  await t.setViewportSize({ width: 1400, height: 900 });
  await t.goto('http://localhost:8123/?view=teacher&demo=1'); await t.waitForSelector('.t-tabs');
  const g = await ctx.newPage(); g.on('pageerror', e => errors.push('학생: ' + e.message));
  await g.setViewportSize({ width: 820, height: 1000 });
  await g.goto('http://localhost:8123/?view=group&demo=1'); await g.waitForSelector('.speed-seg');
  // ---- 속도 버튼
  const labels = await g.$$eval('.speed-seg button', x => x.map(y => y.textContent));
  check('속도 버튼 4단계', labels.join(',') === '매우 빠름,빠름,보통,느림', labels.join(','));
  check('기본값은 빠름', (await g.textContent('.speed-seg button.on')) === '빠름');
  await g.click('.speed-seg button:has-text("느림")');
  check('느림을 누르면 선택 표시', (await g.textContent('.speed-seg button.on')) === '느림');
  await g.reload(); await g.waitForSelector('.speed-seg');
  check('새로고침해도 고른 속도 유지', (await g.textContent('.speed-seg button.on')) === '느림');
  // 속도 차이: 같은 시간 동안 지나간 장면 수 비교
  const countScenes = async (ms) => { const seen = new Set(); const t0 = Date.now(); while (Date.now() - t0 < ms) { seen.add(await g.textContent('h2').catch(() => '')); await g.waitForTimeout(400); } return seen.size; };
  await g.waitForSelector('main.scene', { timeout: 30000 });
  const slow = await countScenes(25000);
  await g.click('.speed-seg button:has-text("매우 빠름")');
  const fast = await countScenes(25000);
  check('매우 빠름이 느림보다 더 많이 진행', fast > slow, '25초 동안 느림 ' + slow + '장면, 매우 빠름 ' + fast + '장면');
  // 휴대폰 폭에서 버튼이 화면 밖으로 나가지 않음
  await g.setViewportSize({ width: 390, height: 800 }); await g.waitForTimeout(500);
  const box = await g.$eval('.auto-bar', e => { const r = e.getBoundingClientRect(); return [r.left, r.right, window.innerWidth]; });
  check('휴대폰 폭에서도 속도 버튼이 화면 안', box[1] <= box[2], box.map(Math.round).join(','));
  if (SHOT) await g.screenshot({ path: SHOT + '/speed-phone.png' });
  await g.setViewportSize({ width: 820, height: 1000 });
  if (SHOT) await g.screenshot({ path: SHOT + '/speed-ipad.png' });
  // ---- 결과 탭 자동 업데이트 (다른 탭을 누르지 않음)
  await t.click('[data-tab="report"]'); await t.waitForSelector('#rep table, #rep .panel, #rep h3', { timeout: 15000 });
  const text0 = await t.textContent('#rep'); const live0 = await t.textContent('#rep-live');
  let changed = false, t1 = Date.now(), updates = new Set([live0]);
  while (Date.now() - t1 < 60000) {
    await t.waitForTimeout(2000);
    updates.add(await t.textContent('#rep-live'));
    if ((await t.textContent('#rep')) !== text0) { changed = true; break; }
  }
  check('결과 탭을 보고만 있어도 내용이 저절로 바뀜', changed, ((Date.now() - t1) / 1000).toFixed(0) + '초');
  check('자동 업데이트 시각 표시', /자동 업데이트/.test(await t.textContent('#rep-live')), [...updates].slice(-2).join(' → '));
  // 전체 반 / 반 전환과 새로고침 버튼도 그대로 동작
  await t.click('[data-scope="all"]'); await t.waitForTimeout(2500);
  check('전체 반 버튼 동작', (await t.getAttribute('[data-scope="all"]', 'class') || '').includes('on'));
  await t.click('[data-scope="cls"]'); await t.click('#rep-refresh'); await t.waitForTimeout(2500);
  check('반 버튼 + 새로고침 동작', ((await t.textContent('#rep')) || '').length > 50);
  if (SHOT) await t.screenshot({ path: SHOT + '/report-live.png' });
  check('Google 서버 요청 없음', google === 0, String(google));
  check('브라우저 오류 없음', !errors.length, errors.slice(0, 3).join(' | '));
  console.log(R.join('\n')); await b.close();
})().catch(e => { console.log(R.join('\n')); console.error('CRASH', e.message); process.exit(1); });
