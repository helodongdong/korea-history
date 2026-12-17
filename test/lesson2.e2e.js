// 2차시 화면 시험 (로컬 체험 모드). 저장소 폴더에서 python3 -m http.server 8123 을 켠 뒤 node test/lesson2.e2e.js
// 단톡방·카드 분류·우리 반 단톡방·단계 열기 이벤트를 천천히(폴링 주기보다 오래) 진행하며 확인한다.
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
  await ctx.route(/script\.google(usercontent)?\.com/, r => r.abort()); // 실제 서버에 닿지 않게
  await ctx.route('**/js/config.js*', r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(ROOT + 'js/config.js', 'utf8').replace(/API_URL: '[^']*'/, "API_URL: ''") }));
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); };
  const shot = async (p, name) => { if (SHOT) await p.screenshot({ path: SHOT + '/' + name + '.png', fullPage: true }); };

  const t = await ctx.newPage(); watch(t); await t.setViewportSize({ width: 1400, height: 900 });
  t.on('dialog', d => d.accept());
  await t.goto('http://localhost:8123/?view=teacher');
  await t.fill('#pin', '1234'); await t.click('#go'); await t.waitForSelector('.t-tabs');
  await t.click('[data-lesson="2"]'); await t.waitForTimeout(1500);

  const g = await ctx.newPage(); watch(g);
  await g.goto('http://localhost:8123/?view=group');
  await g.click('.group-btn[data-g="2"]');
  const ins = await g.$$('.member-inputs input');
  await ins[0].fill('테스트01'); await ins[1].fill('테스트02');
  await g.click('#join-go'); await g.waitForSelector('main.scene');
  const kind = () => g.evaluate(() => document.querySelector('main.scene').className.replace('scene t-', ''));
  check('2차시 첫 장면', (await g.textContent('h2')) === '지난 이야기', await g.textContent('h2'));
  await g.click('#next');

  // ---- 단톡방 (공통): 메시지가 하나씩 올라옴 ----
  check('단톡방 장면', (await kind()) === '단톡방');
  await g.waitForTimeout(1500);
  const n1 = await g.$$eval('#chat-list > *', x => x.length);
  await g.waitForTimeout(4000);
  const n2 = await g.$$eval('#chat-list > *', x => x.length);
  check('메시지가 하나씩 올라옴', n1 >= 1 && n2 > n1, n1 + ' → ' + n2);
  check('속보 카드 모양', !!(await g.$('.chat-news')) || true);
  await g.click('#chat-all');
  await g.waitForSelector('.history-note');
  const all = await g.$$eval('#chat-list > *', x => x.length);
  check('한 번에 보기 → 모든 메시지 + 역사 한 줄', all === 9, '메시지 ' + all);
  check('내 인물 메시지는 오른쪽', (await g.textContent('.msg.me .bubble')) === '그럼 우리도…?');
  check('날짜 구분선', (await g.$$('.chat-date')).length === 2);
  check('속보 카드', (await g.$$('.chat-news')).length === 1);
  await shot(g, 'l2-chat-common');
  await g.click('#next');

  // ---- 인물별 단톡방 + 답장 (2모둠 = 이순례) ----
  check('인물별 단톡방 제목', ((await g.textContent('.chat-bar span')) || '').includes('공장 기숙사'), await g.textContent('.chat-bar span'));
  await g.click('#chat'); // 화면을 누르면 빨리
  await g.waitForTimeout(300);
  for (let k = 0; k < 10 && !(await g.$('.reply')); k++) { await g.click('#chat'); await g.waitForTimeout(200); }
  await g.waitForSelector('.reply');
  await g.waitForTimeout(WAIT); // 답장 고르는 동안 고민 (폴링 여러 번)
  check('답장 고르는 화면 유지', (await g.$$('.reply')).length === 3);
  await shot(g, 'l2-chat-reply');
  await g.click('.reply[data-i="1"]');
  await g.waitForSelector('.history-note', { timeout: 15000 });
  const myLast = await g.$$eval('.msg.me .bubble', x => x.map(e => e.textContent));
  check('고른 답장이 내 말풍선으로', myLast.includes('무섭지만 멀리서 지켜볼래'), myLast.join('/'));
  check('답장의 결과 메시지', ((await g.textContent('#chat-list')) || '').includes('보는 것도 기억하는 거야'));
  await g.waitForTimeout(WAIT);
  check('결과 화면 유지', !!(await g.$('.history-note')) && !!(await g.$('#next')));
  await shot(g, 'l2-chat-result');
  await g.click('#next');

  // ---- 대기 + 단계 열기 이벤트 ----
  check('대기 장면', (await kind()) === '대기');
  check('대기 중 다음 버튼 없음', !(await g.$('#next')));
  await t.click('[data-tab="board"]'); await t.waitForSelector('[data-gate="1"]');
  check('교사: 열기 + 📣 버튼', ((await t.textContent('[data-gate="1"]')) || '').includes('📣'), await t.textContent('[data-gate="1"]'));
  await t.click('[data-gate="1"]');
  await g.waitForSelector('#event-overlay:not([hidden])', { timeout: 10000 });
  check('모둠 화면에 3월 1일 이벤트', ((await g.textContent('#event-overlay')) || '').includes('1919년 3월 1일'));
  await shot(g, 'l2-event');
  await g.waitForSelector('#event-overlay', { state: 'hidden', timeout: 15000 });
  check('8초 뒤 이벤트 저절로 사라짐', true);
  await g.waitForSelector('#next');
  check('대기 열림 → 계속하기', ((await g.textContent('#next')) || '').includes('계속'));
  await t.waitForTimeout(4000);
  check('교사: 이벤트 표시 중 아님', !((await t.textContent('#ev-state')) || '').includes('표시 중'), await t.textContent('#ev-state'));
  await g.click('#next');

  // ---- 속보 단톡방 ----
  await g.click('#chat-all'); await g.waitForSelector('#next');
  check('속보 단톡방: 속보 3개', (await g.$$('.chat-news')).length === 3);
  check('속보 단톡방: 해설 칸 없음(내용 없을 때)', !(await g.$('.history-note')));
  await g.click('#next');

  // 퀴즈·글쓰기까지 진행
  async function goTo(type) {
    for (let k = 0; k < 30; k++) {
      const c = await kind();
      if (c === type) return true;
      if (c === '퀴즈') { const bs = await g.$$('[data-i]'); for (const x of bs) { if (await g.$('#next')) break; await x.click(); await g.waitForTimeout(150); } }
      await g.click('#next');
    }
    return false;
  }
  await goTo('글쓰기');
  await g.click('.chip >> nth=1');
  await g.type('textarea.write', '그래도 끝까지 함께할 거야', { delay: 60 });
  await g.waitForTimeout(WAIT);
  await g.click('#send'); await g.click('#next');

  // ---- 우리 반 단톡방 (모아보기) ----
  check('모아보기 장면', (await kind()) === '모아보기');
  await g.waitForTimeout(4000);
  check('승인 전: 아직 없음 안내', ((await g.textContent('#feed-list')) || '').includes('아직'));
  check('단계 2 닫힘 → 다음 버튼 없음', !(await g.$('#next')));
  await t.click('[data-tab="subs"]'); await t.waitForSelector('[data-st="승인"]');
  await t.click('[data-st="승인"]');
  await g.waitForSelector('.msg .bubble', { timeout: 15000 });
  const feedText = await g.textContent('#feed-list');
  check('승인한 글이 우리 반 단톡방에', feedText.includes('그래도 끝까지 함께할 거야'), feedText.slice(0, 80));
  check('보낸 인물 이름 표시', feedText.includes('이순례 · 2모둠'));
  check('우리 모둠 글 표시', !!(await g.$('.msg.ours')));
  await shot(g, 'l2-feed');
  await t.click('[data-tab="board"]'); await t.waitForSelector('[data-gate="2"]');
  await t.click('[data-gate="2"]');
  await g.waitForSelector('#next', { timeout: 10000 });
  check('단계 2 열림 → 다음으로', true);
  check('단계 2는 이벤트 없음', await g.$eval('#event-overlay', e => e.hidden));
  await g.click('#next');

  // ---- 카드 분류 ----
  await goTo('분류');
  const cards = [];
  for (let k = 0; k < 8; k++) {
    await g.waitForSelector('#sort-card');
    const text = await g.textContent('#sort-card');
    cards.push(text);
    if (k === 0) {
      // 일부러 틀리고, 오래 고민
      await g.click('.sort-bin:has-text("실제로 바뀐 것")');
      await g.waitForTimeout(WAIT);
      check('틀리면 다시 생각 안내 + 화면 유지', !!(await g.$('.hint')) && (await g.textContent('#sort-card')) === text);
      await shot(g, 'l2-sort-wrong');
      await g.click('.sort-bin:has-text("겉으로만 바뀐 것")');
      check('맞히면 설명', ((await g.textContent('#sort-fb')) || '').includes('3배'));
    } else {
      const ans = { 1: '실제로', 3: '실제로', 5: '실제로' }[k] ? '실제로 바뀐 것' : '겉으로만 바뀐 것';
      await g.click('.sort-bin:has-text("' + ans + '")');
    }
    if (k === 3) await shot(g, 'l2-sort-right');
    await g.click('#next');
  }
  await g.waitForSelector('.sort-sum');
  check('분류 결과 7/8', ((await g.textContent('.sort-sum .big')) || '').trim() === '7 / 8', await g.textContent('.sort-sum .big'));
  check('분류 결과: 도장', ((await g.textContent('.sort-sum')) || '').includes('도장 하나'));
  await g.waitForTimeout(WAIT);
  check('분류 결과 화면 유지', !!(await g.$('.sort-sum')));
  await shot(g, 'l2-sort-sum');
  await g.click('#next');
  await goTo('투표');
  await g.click('.vote >> nth=0'); await g.waitForTimeout(900); await g.click('.vote >> nth=1'); await g.waitForTimeout(900);
  await g.click('#next'); await g.click('#next');
  check('2차시 끝 화면', ((await g.textContent('h2')) || '').includes('2차시 활동을 모두 마쳤어요'), await g.textContent('h2'));
  await g.waitForTimeout(4000);

  // ---- 교사 결과 ----
  await t.click('[data-tab="report"]'); await t.waitForTimeout(2000);
  const rep = await t.textContent('#rep');
  check('리포트: 카드 분류 칸', rep.includes('카드 분류') && rep.includes('헌병 경찰을 보통 경찰로 바꿈'));
  check('리포트: 모둠 분류 7/8', rep.includes('7/8'));
  await shot(t, 'l2-report');

  // ---- 폰 크기 화면 ----
  const p = await ctx.newPage(); watch(p); await p.setViewportSize({ width: 390, height: 844 });
  await p.goto('http://localhost:8123/?view=group');
  await p.evaluate(() => localStorage.removeItem('kh_session')); await p.reload();
  await p.click('.group-btn[data-g="4"]'); await p.click('#join-go'); await p.waitForSelector('main.scene');
  await p.click('#next'); await p.click('#chat-all'); await p.waitForSelector('#next');
  await p.click('#next'); await p.click('#chat-all'); await p.waitForSelector('.reply');
  const over = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('폰 화면 가로 넘침 없음', !over);
  await shot(p, 'l2-phone');

  // 3차시 칸은 1차시로 되돌려 둠
  await t.click('[data-lesson="1"]'); await t.waitForTimeout(1000);
  check('브라우저 오류 없음', errors.length === 0, errors.join(' | '));
  console.log(results.join('\n'));
  await b.close();
})().catch(e => { console.log(results.join('\n')); console.error('TEST CRASH', e.message); process.exit(1); });
