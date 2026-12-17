// 3차시 실제 서버 화면 시험 (테스트용 T반, 모둠원 이름 테스트NN). 시작할 때 설정을 저장하고, 끝나면 원래대로 되돌립니다.
// 실행: 저장소 폴더에서 python3 -m http.server 8123 을 켠 뒤 node test/live-lesson3.e2e.js (약 4분)
// 시험 뒤에는 교사 화면 ⚙️ 설정 → 반 기록 초기화 → "T반 (테스트용)"으로 시험 데이터를 지우세요.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..') + '/';
const SHOT = process.env.SHOT_DIR || '';
const WAIT = 8000;
const API = fs.readFileSync(ROOT + 'js/config.js', 'utf8').match(/API_URL:\s*'([^']+)'/)[1];
let SNAP = null;
const api = (p, body) => p.evaluate(async ({ API, body }) => (await fetch(API, { method: 'POST', body: JSON.stringify(body) })).json(), { API, body });
const results = [];
const check = (name, cond, detail) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); console.log(results[results.length - 1]); };
(async () => {
  const b = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy, bypass: 'localhost,127.0.0.1' } });
  const ctx = await b.newContext({ viewport: { width: 820, height: 1180 } });
  ctx.setDefaultTimeout(40000);
  const home = await ctx.newPage(); await home.goto('http://localhost:8123/?view=home');
  SNAP = (await api(home, { action: 'tLogin', pin: '1234' })).data.settings;
  console.log('저장한 설정', JSON.stringify(SNAP));
  try {
  const set = await api(home, { action: 'tSet', pin: '1234', patch: { class: 'T', lesson: 3, gates: {}, eventOn: false, timerEnd: 0, quizMode: 'off' } });
  check('T반 · 3차시로 설정', set.ok, set.error);
  await api(home, { action: 'tGroup', pin: '1234', cls: 'T', group: 3, patch: { resetLesson: 3 } });
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); };
  const shot = async (p, name) => { if (SHOT) await p.screenshot({ path: SHOT + '/' + name + '.png', fullPage: true }); };

  const t = await ctx.newPage(); watch(t); await t.setViewportSize({ width: 1400, height: 900 });
  t.on('dialog', d => d.accept());
  await t.goto('http://localhost:8123/?view=teacher');
  await t.fill('#pin', '1234'); await t.click('#go'); await t.waitForSelector('.t-tabs');
  await t.click('[data-tab="settings"]'); await t.waitForSelector('#srv-ver');
  await t.waitForFunction(() => !document.querySelector('#srv-ver').textContent.includes('확인 중'), null, { timeout: 40000 });
  check('교사 설정: 서버 코드 버전 ✅', ((await t.textContent('#srv-ver')) || '').includes('✅'), await t.textContent('#srv-ver'));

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
  // 시험은 사람보다 훨씬 빨리 넘기므로(몇 초에 여러 장면) 서버 저장이 따라잡을 때까지 기다림
  await t.click('[data-tab="board"]');
  await t.waitForFunction(() => [...document.querySelectorAll('.gcard')].some(c => c.textContent.includes('3모둠') && c.textContent.includes('🔓🔓🔓🔓')), null, { timeout: 90000 }).catch(() => {});
  const card = await t.locator('.gcard', { hasText: '3모둠' }).textContent();
  check('교사 모둠 카드에 금고 4개 열림', card.includes('🔓🔓🔓🔓'), card.slice(0, 120));
  // 대기 → 광복 이벤트
  check('대기 장면', (await kind()) === '대기');
  await t.click('[data-gate="1"]');
  await g.waitForSelector('#event-overlay:not([hidden])', { timeout: 20000 });
  check('광복 이벤트', ((await g.textContent('#event-overlay')) || '').includes('1945년 8월 15일'));
  await shot(g, 'l3-event');
  await g.waitForSelector('#next', { timeout: 20000 }); await g.waitForSelector('#event-overlay', { state: 'hidden', timeout: 20000 });
  await g.click('#next');
  check('광복 장면', ((await g.textContent('h2')) || '').includes('광복'));
  await g.click('#next');
  check('회고 글쓰기 제목', (await g.textContent('h2')) === '내 인물의 1945년 8월 15일');
  check('조사: 박덕수로', ((await g.textContent('.text')) || '').includes('박덕수의 삶') && ((await g.textContent('.text')) || '').includes('박덕수는'));
  await g.click('.chip >> nth=0'); await g.type('textarea.write', '거리로 뛰어나가 만세를 불렀다', { delay: 50 });
  await g.click('#send'); await g.click('#next');
  // 사후 퀴즈 대기 + 교사 사후 퀴즈 버튼
  check('사후 퀴즈 대기 장면', ((await g.textContent('h2')) || '').includes('사후 진단 퀴즈'));
  await t.waitForSelector('[data-postquiz]', { timeout: 20000 });
  await t.click('[data-postquiz]'); await t.waitForTimeout(8000);
  check('교사: 사후 퀴즈 열림 표시', ((await t.textContent('#gates')) || '').includes('열림 · 학생들은'));
  const q = await ctx.newPage(); watch(q); await q.setViewportSize({ width: 390, height: 844 });
  await q.goto('http://localhost:8123/?view=quiz'); await q.waitForSelector('#qstart');
  check('폰: 사후 퀴즈 화면', ((await q.textContent('h2')) || '').includes('사후'));
  await t.click('[data-gate="2"]');
  await g.waitForSelector('#next', { timeout: 20000 }); await g.click('#next');
  for (let k = 0; k < 4; k++) { if (await g.$('.vote')) { await g.click('.vote >> nth=0'); await g.waitForTimeout(900); } }
  if (await g.$('#vote-end')) await g.click('#vote-end'); else await g.click('#next');
  check('마무리 장면', (await g.textContent('h2')) === '작전 완료', await g.textContent('h2'));
  await g.click('#next');
  check('3차시 끝', ((await g.textContent('h2')) || '').includes('3차시 활동을 모두 마쳤어요'));
  await g.waitForTimeout(9000);
  await t.click('[data-tab="report"]'); await t.waitForSelector('#rep .panel', { timeout: 40000 }); await t.waitForTimeout(2000);
  const rep = await t.textContent('#rep');
  check('리포트: 금고 정답률', rep.includes('금고 1') && rep.includes('마지막 금고'));
  const q1 = await g.evaluate(() => (JSON.parse(localStorage.getItem('kh_queue') || '[]')).length);
  check('보내지 못한 기록 없음', q1 === 0, '남은 ' + q1);
  check('브라우저 오류 없음', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('시험 중단', false, e.message.split('\n')[0]);
  } finally {
    const r = await api(home, { action: 'tSet', pin: '1234', patch: { class: SNAP.class, lesson: SNAP.lesson, gates: SNAP.gates, event: SNAP.event, eventOn: SNAP.eventOn, timerEnd: SNAP.timerEnd, quizMode: SNAP.quizMode } });
    const now = (await api(home, { action: 'tLogin', pin: '1234' })).data.settings;
    const same = ['class', 'lesson', 'gates', 'event', 'eventOn', 'timerEnd', 'quizMode'].every(k => JSON.stringify(now[k]) === JSON.stringify(SNAP[k]));
    check('설정을 원래대로 되돌림', r.ok && same, JSON.stringify(now));
    await b.close();
  }
})();
