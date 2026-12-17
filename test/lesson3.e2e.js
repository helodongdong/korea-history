// 3차시 화면 + 시연 모드 시험 (로컬). 저장소 폴더에서 python3 -m http.server 8123 을 켠 뒤 node test/lesson3.e2e.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..') + '/';
const SHOT = process.env.SHOT_DIR || '';
const WAIT = 8000;
const results = [];
const check = (name, cond, detail) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 820, height: 1180 } });
  let googleHits = 0;
  await ctx.route(/script\.google(usercontent)?\.com/, r => { googleHits++; r.abort(); });
  await ctx.route('**/js/config.js*', r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(ROOT + 'js/config.js', 'utf8').replace(/API_URL: '[^']*'/, "API_URL: ''") }));
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); };
  const shot = async (p, name) => { if (SHOT) await p.screenshot({ path: SHOT + '/' + name + '.png', fullPage: true }); };

  const t = await ctx.newPage(); watch(t); await t.setViewportSize({ width: 1400, height: 900 });
  t.on('dialog', d => d.accept());
  await t.goto('http://localhost:8123/?view=teacher');
  await t.fill('#pin', '1234'); await t.click('#go'); await t.waitForSelector('.t-tabs');
  await t.click('[data-lesson="3"]'); await t.waitForTimeout(1500);

  const g = await ctx.newPage(); watch(g);
  await g.goto('http://localhost:8123/?view=group');
  await g.click('.group-btn[data-g="3"]');
  await (await g.$$('.member-inputs input'))[0].fill('테스트01');
  await g.click('#join-go'); await g.waitForSelector('main.scene');
  const kind = () => g.evaluate(() => document.querySelector('main.scene').className.replace('scene t-', ''));
  check('3차시 첫 장면', (await g.textContent('h2')) === '작전 브리핑', await g.textContent('h2'));
  await g.click('#next'); await g.click('#next');

  // ---- 금고 1: 틀리기 → 힌트 → 오래 고민 → 띄어쓰기 섞어 정답 ----
  check('금고 장면', (await kind()) === '암호');
  check('단서 카드 3장', (await g.$$('.clue')).length === 3);
  await g.fill('#code', '독립'); await g.click('#unlock');
  check('틀리면 힌트', ((await g.textContent('#lock-fb')) || '').includes('힌트'));
  await g.type('#code', '혁 명', { delay: 300 }); await g.waitForTimeout(WAIT);
  check('입력 중 화면 유지', (await g.inputValue('#code')) === '혁 명');
  await shot(g, 'l3-lock-hint');
  await g.press('#code', 'Enter');
  await g.waitForSelector('.lock.opened');
  check('띄어쓰기 섞어도 정답 · 1번 틀리면 도장', ((await g.textContent('#lock-fb')) || '').includes('도장'), await g.textContent('#lock-fb .ex-head'));
  await shot(g, 'l3-lock-open');
  await g.click('#next'); await g.click('#next');

  // ---- 금고 2: 5번 틀리면 정답 공개 ----
  check('금고 2 숫자 입력칸', (await g.getAttribute('#code', 'inputmode')) === 'numeric');
  for (let k = 0; k < 3; k++) { await g.fill('#code', '1919'); await g.click('#unlock'); await g.waitForTimeout(200); }
  check('3번 틀리면 첫 글자 힌트', ((await g.textContent('#lock-fb')) || '').includes('첫 글자는'));
  for (let k = 0; k < 2; k++) { await g.fill('#code', '1945'); await g.click('#unlock'); await g.waitForTimeout(200); }
  check('5번 틀리면 정답 공개, 도장 없음', ((await g.textContent('#lock-fb')) || '').includes('1927') && !((await g.textContent('#lock-fb')) || '').includes('도장'));
  await g.click('#next'); await g.click('#next');
  // 금고 3: 한 번에
  await g.fill('#code', '윤봉길'); await g.click('#unlock'); await g.waitForSelector('.lock.opened');
  await g.click('#next');
  check('민족 말살 통치 장면', ((await g.textContent('h2')) || '').includes('이름도, 말도'));
  await g.click('#next');
  check('인물별 1940년 (3모둠 박덕수)', (await g.textContent('h2')) === '이름을 바꾸라고?', await g.textContent('h2'));
  await g.click('#next');
  await g.click('.choice[data-i="1"]'); await g.waitForSelector('.history-note');
  check('창씨개명 선택 → 역사 설명', ((await g.textContent('.history-note')) || '').includes('강요'));
  await g.click('#next'); await g.click('#next');
  await g.fill('#code', '국내 진공 작전'); await g.click('#unlock'); await g.waitForSelector('.lock.opened');
  check('마지막 금고: 다른 정답 표기도 인정', true);
  await g.click('#next');

  // 교사 화면: 금고 표시
  await t.click('[data-tab="board"]'); await t.waitForTimeout(4000);
  const card = await t.textContent('.gcard');
  check('교사 모둠 카드에 금고 4개 열림', card.includes('🔓🔓🔓🔓'), card.slice(0, 120));
  // 대기 → 광복 이벤트
  check('대기 장면', (await kind()) === '대기');
  await t.click('[data-gate="1"]');
  await g.waitForSelector('#event-overlay:not([hidden])', { timeout: 10000 });
  check('광복 이벤트', ((await g.textContent('#event-overlay')) || '').includes('1945년 8월 15일'));
  await shot(g, 'l3-event');
  await g.waitForSelector('#next', { timeout: 15000 }); await g.waitForSelector('#event-overlay', { state: 'hidden', timeout: 15000 });
  await g.click('#next');
  check('광복 장면', ((await g.textContent('h2')) || '').includes('광복'));
  await g.click('#next');
  check('회고 글쓰기 제목', (await g.textContent('h2')) === '내 인물의 1945년 8월 15일');
  check('조사: 박덕수로', ((await g.textContent('.text')) || '').includes('박덕수의 삶') && ((await g.textContent('.text')) || '').includes('박덕수는'));
  await g.click('.chip >> nth=0'); await g.type('textarea.write', '거리로 뛰어나가 만세를 불렀다', { delay: 50 });
  await g.click('#send'); await g.click('#next');
  // 사후 퀴즈 대기 + 교사 사후 퀴즈 버튼
  check('사후 퀴즈 대기 장면', ((await g.textContent('h2')) || '').includes('사후 진단 퀴즈'));
  await t.waitForTimeout(3500);
  await t.click('[data-postquiz]'); await t.waitForTimeout(3500);
  check('교사: 사후 퀴즈 열림 표시', ((await t.textContent('#gates')) || '').includes('열림 · 학생들은'));
  const q = await ctx.newPage(); watch(q); await q.setViewportSize({ width: 390, height: 844 });
  await q.goto('http://localhost:8123/?view=quiz'); await q.waitForSelector('#qstart');
  check('폰: 사후 퀴즈 화면', ((await q.textContent('h2')) || '').includes('사후'));
  await t.click('[data-gate="2"]');
  await g.waitForSelector('#next', { timeout: 10000 }); await g.click('#next');
  for (let k = 0; k < 4; k++) { if (await g.$('.vote')) { await g.click('.vote >> nth=0'); await g.waitForTimeout(900); } }
  if (await g.$('#vote-end')) await g.click('#vote-end'); else await g.click('#next');
  check('마무리 장면', (await g.textContent('h2')) === '작전 완료', await g.textContent('h2'));
  await g.click('#next');
  check('3차시 끝', ((await g.textContent('h2')) || '').includes('3차시 활동을 모두 마쳤어요'));
  await g.waitForTimeout(3500);
  await t.click('[data-tab="report"]'); await t.waitForTimeout(2000);
  const rep = await t.textContent('#rep');
  check('리포트: 금고 정답률', rep.includes('금고 1') && rep.includes('마지막 금고'));
  await t.click('[data-lesson="1"]'); await t.waitForTimeout(800);
  const mockKeys = await t.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kh_mock_')).length);

  // ---- 시연 모드 ----
  const d = await ctx.newPage(); watch(d); await d.setViewportSize({ width: 1400, height: 900 });
  d.on('dialog', x => x.accept());
  await d.goto('http://localhost:8123/?view=teacher&demo=1');
  await d.waitForSelector('.gcard', { timeout: 15000 });
  check('시연: PIN 없이 바로 교사 화면 + 가상 모둠 5개', (await d.$$('.gcard')).length === 5);
  check('시연: 가상 데이터 표시', ((await d.textContent('.local-badge')) || '').includes('가상 데이터'));
  await d.click('[data-lesson="3"]');
  await d.waitForTimeout(20000);
  const moved = await d.$$eval('.gc-foot span:first-child', x => x.map(e => e.textContent));
  check('시연: 가상 모둠이 스스로 움직임', moved.some(m => !m.startsWith('0 /')), moved.join(', '));
  await shot(d, 'demo-board');
  // 1모둠은 직접 시연
  const dg = await ctx.newPage(); watch(dg);
  await dg.goto('http://localhost:8123/?view=group&demo=1&auto=0');
  await dg.click('.group-btn[data-g="1"]'); await dg.click('#join-go'); await dg.waitForSelector('main.scene');
  check('시연: 1모둠 직접 참여 (3차시)', (await dg.textContent('h2')) === '작전 브리핑', await dg.textContent('h2'));
  await d.waitForTimeout(4000);
  check('시연: 교사 화면에 모둠 6개', (await d.$$('.gcard')).length === 6);
  await d.click('[data-tab="report"]'); await d.waitForTimeout(2500);
  check('시연 리포트: 가상 데이터 경고', ((await d.textContent('#rep')) || '').includes('가상 데이터'));
  await shot(d, 'demo-report');
  check('시연: Google 서버에 한 번도 요청하지 않음', googleHits === 0, String(googleHits));
  const mockKeys2 = await d.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kh_mock_')).length);
  const demoKeys = await d.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kh_demo_')).length);
  check('시연 데이터는 따로 저장 (로컬 체험 데이터 그대로)', mockKeys === mockKeys2 && demoKeys > 0, mockKeys + '→' + mockKeys2 + ', demo ' + demoKeys);
  const realSetting = await d.evaluate(() => JSON.parse(localStorage.getItem('kh_mock_settings')).lesson);
  check('시연에서 차시를 바꿔도 로컬 체험 설정은 그대로', realSetting === 1, String(realSetting));
  check('브라우저 오류 없음', errors.length === 0, errors.join(' | '));
  console.log(results.join('\n'));
  await b.close();
})().catch(e => { console.log(results.join('\n')); console.error('TEST CRASH', e.message); process.exit(1); });
