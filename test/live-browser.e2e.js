// 실제 서버 화면 시험 (테스트용 T반, 학생 이름 테스트NN). 시작할 때 설정을 저장하고, 끝나면 원래대로 되돌립니다.
// 실행: 저장소 폴더에서 python3 -m http.server 8123 을 켠 뒤 node test/live-browser.e2e.js (약 4분)
// 시험 뒤에는 교사 화면 ⚙️ 설정 → 반 기록 초기화 → "T반 (테스트용)"으로 시험 데이터를 지우세요.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const API = fs.readFileSync(path.join(__dirname, '../js/config.js'), 'utf8').match(/API_URL:\s*'([^']+)'/)[1];
let SNAP = null;
const WAIT = 10000;
const R = [];
const check = (n, c, d) => { R.push((c ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ' — ' + d : '')); console.log(R[R.length - 1]); };
const BASE = 'http://localhost:8123/';
(async () => {
  const b = await chromium.launch({ proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy, bypass: 'localhost,127.0.0.1' } });
  const ctx = await b.newContext({ viewport: { width: 820, height: 1180 } });
  const errors = [];
  const watch = (p, name) => { p.on('pageerror', e => errors.push(name + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); }); };
  const restore = async () => {
    const page = await ctx.newPage();
    await page.goto(BASE + '?view=home');
    const r = await page.evaluate(async ({ API, SNAP }) => {
      const res = await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'tSet', pin: '1234', patch: { class: SNAP.class, lesson: SNAP.lesson, gates: SNAP.gates, event: SNAP.event, eventOn: SNAP.eventOn, timerEnd: SNAP.timerEnd, quizMode: SNAP.quizMode } }) });
      return res.json();
    }, { API, SNAP });
    return r;
  };
  try {
    const t = await ctx.newPage(); watch(t, '교사'); await t.setViewportSize({ width: 1400, height: 900 });
    await t.goto(BASE + '?view=home');
    SNAP = (await t.evaluate(async (API) => (await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'tLogin', pin: '1234' }) })).json(), API)).data.settings;
    await t.goto(BASE + '?view=teacher');
    await t.fill('#pin', '1234'); await t.click('#go');
    await t.waitForSelector('.t-tabs', { timeout: 30000 });
    check('교사 로그인 (PIN 1234)', true);
    t.on('dialog', d => d.accept());
    // 설정 탭에 T반 초기화 메뉴가 보이는지
    await t.click('[data-tab="settings"]');
    check('설정 탭에 T반(테스트용) 초기화 메뉴', !!(await t.$('#reset-cls option[value="T"]')));
    // 반을 T로 (반 버튼에 T가 없으므로 API로)
    await t.evaluate(async (API) => { await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'tSet', pin: '1234', patch: { class: 'T', lesson: 1, quizMode: 'pre', gates: {}, eventOn: false, timerEnd: 0 } }) }); }, API);
    await t.reload(); await t.waitForSelector('.t-tabs', { timeout: 30000 });

    // ---- 진단 퀴즈 (천천히) ----
    const q = await ctx.newPage(); watch(q, '퀴즈'); await q.setViewportSize({ width: 390, height: 844 });
    await q.goto(BASE + '?view=quiz'); await q.waitForSelector('#qstart', { timeout: 30000 });
    check('사전 퀴즈 화면 열림', ((await q.textContent('h2')) || '').includes('사전'), await q.textContent('h2'));
    await q.type('#qnum', '3', { delay: 300 }); await q.waitForTimeout(WAIT);
    await q.type('#qnum', '1', { delay: 300 });
    await q.type('#qname', '테스트', { delay: 400 }); await q.waitForTimeout(WAIT);
    await q.type('#qname', '31', { delay: 300 }); await q.waitForTimeout(WAIT);
    const num = await q.inputValue('#qnum'), nm = await q.inputValue('#qname');
    check('인적사항 입력 중 지워지지 않음 (30초 동안)', num === '31' && nm === '테스트31', `번호=${num} 이름=${nm}`);
    await q.click('#qstart');
    await q.click('.choice >> nth=0'); await q.waitForTimeout(500); await q.waitForTimeout(WAIT);
    check('문제 푸는 중 화면 유지', (await q.textContent('.q-top b')) === '2');
    for (let i = 1; i < 8; i++) { await q.click('.choice >> nth=' + (i % 4)); await q.waitForTimeout(400); }
    await q.waitForTimeout(WAIT);
    check('제출 전 화면 유지', !!(await q.$('#qsend')));
    const t0 = Date.now();
    await q.click('#qsend'); await q.waitForSelector('h2:has-text("제출 완료")', { timeout: 45000 });
    check('제출 완료', true, ((Date.now() - t0) / 1000).toFixed(1) + '초');
    await q.waitForTimeout(WAIT);
    check('제출 완료 화면 유지', !!(await q.$('h2:has-text("제출 완료")')));
    await t.click('[data-tab="diag"]'); await t.waitForTimeout(8000);
    check('교사 화면에 제출 학생 표시', ((await t.textContent('#diag-live')) || '').includes('31번 테스트31'));

    // ---- 모둠 화면 ----
    const g = await ctx.newPage(); watch(g, '모둠');
    await g.goto(BASE + '?view=group'); await g.waitForSelector('.group-btn', { timeout: 30000 });
    check('모둠 화면이 T반 수업으로 표시', ((await g.textContent('.join-head')) || '').includes('T반'));
    await g.click('.group-btn[data-g="2"]');
    const ins = await g.$$('.member-inputs input');
    await ins[0].type('테스트03', { delay: 250 }); await g.waitForTimeout(WAIT);
    await ins[1].type('테스트04', { delay: 250 }); await g.waitForTimeout(WAIT);
    check('모둠원 이름 입력 유지', (await ins[0].inputValue()) === '테스트03' && (await ins[1].inputValue()) === '테스트04');
    await g.click('#join-go'); await g.waitForSelector('main.scene', { timeout: 30000 });
    const cls = async () => g.evaluate(() => (document.querySelector('main.scene') || {}).className || '');
    // 원하는 종류의 장면까지 진행 (선택은 첫 번째 보기, 퀴즈는 맞을 때까지 차례로 누름)
    async function goTo(type) {
      for (let k = 0; k < 40; k++) {
        const c = await cls();
        if (c.includes(type)) return true;
        if (c.includes('t-선택') && !(await g.$('#next'))) await g.click('.choice >> nth=0');
        if (c.includes('t-퀴즈')) { for (const x of await g.$$('[data-i]:not(:disabled)')) { if (await g.$('#next')) break; await x.click(); await g.waitForTimeout(100); } }
        if (c.includes('t-투표')) { await g.click('.vote >> nth=0'); await g.waitForTimeout(800); await g.click('.vote >> nth=0'); await g.waitForTimeout(800); }
        await g.waitForSelector('#next', { timeout: 10000 });
        await g.click('#next'); await g.waitForTimeout(200);
      }
      return false;
    }
    // 처음부터 다시 하도록 교사가 위치 초기화
    await t.evaluate(async (API) => { await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'tGroup', pin: '1234', cls: 'T', group: 2, patch: { resetLesson: 1 } }) }); }, API);
    await g.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('kh_pos_T_2')).forEach(k => localStorage.removeItem(k)); });
    await g.reload(); await g.waitForSelector('main.scene', { timeout: 30000 });
    check('인물 카드부터 시작 (2모둠 = 이순례)', ((await g.textContent('.char-name').catch(() => '')) || '') === '이순례', await g.textContent('.char-name').catch(() => '없음'));
    check('역할 카드에 모둠원 이름', ((await g.textContent('.roles')) || '').includes('테스트03'));
    await goTo('t-선택'); await g.waitForTimeout(WAIT);
    await g.click('.choice[data-i="0"]'); await g.waitForTimeout(WAIT);
    check('선택 결과·역사 한 줄 유지', !!(await g.$('.outcome')) && !!(await g.$('.history-note')));
    await g.click('#next'); await goTo('t-퀴즈');
    const bt = await g.$$('[data-i]'); await bt[bt.length - 1].click(); await g.waitForTimeout(WAIT);
    check('퀴즈 틀리면 힌트, 화면 유지', !!(await g.$('.hint')));
    await g.click('[data-i="1"]'); await g.waitForSelector('#next');
    // 인물별 장면 확인
    await g.click('#next'); await g.waitForTimeout(300); // 퀴즈 ① 다음 = 인물별 장면 A
    const title = await g.textContent('main.scene h2');
    check('인물별 장면이 나옴 (이순례네 집)', /이순례/.test(title), title);
    // ---- 교사 진행판 ----
    await t.click('[data-tab="board"]'); await t.waitForTimeout(8000);
    const card = await t.textContent('#group-cards');
    check('진행판에 2모둠 카드와 현재 장면', card.includes('2모둠') && card.includes('이순례'), card.slice(0, 80).replace(/\s+/g, ' '));
    check('연표에 모둠 아이콘', !!(await t.$('.tl-marker')));
    await t.type('#ev-title', '테스트 이벤트', { delay: 150 }); await t.waitForTimeout(WAIT);
    check('이벤트 직접 입력 칸 유지', (await t.inputValue('#ev-title')) === '테스트 이벤트');
    await t.click('[data-ev="1"]');
    await g.waitForSelector('#event-overlay:not([hidden])', { timeout: 15000 }).then(() => check('전체 화면 이벤트가 모둠 화면에 뜸', true), () => check('전체 화면 이벤트가 모둠 화면에 뜸', false));
    await t.waitForSelector('#ev-off'); await t.click('#ev-off');
    await g.waitForSelector('#event-overlay', { state: 'hidden', timeout: 15000 }).then(() => check('이벤트 끄면 원래 화면', true), () => check('이벤트 끄면 원래 화면', false));
    await t.click('[data-min="3"]'); await g.waitForTimeout(8000);
    const chip = (await g.textContent('#timer-chip')) || '';
    check('타이머가 모둠 화면에 표시', /⏱ [23]:\d\d/.test(chip), chip);
    await t.click('[data-min="0"]');
    // 대기 단계까지 진행 → 교사가 열기
    await goTo('t-대기'); await g.waitForTimeout(8000);
    check('대기 화면에서 기다림', ((await g.textContent('#actions')) || '').includes('기다리는 중'));
    await t.waitForSelector('[data-gate="1"]'); await t.click('[data-gate="1"]');
    await g.waitForSelector('#next', { timeout: 15000 }).then(() => check('교사가 열면 다음으로 진행 가능', true), () => check('교사가 열면 다음으로 진행 가능', false));
    // 인물 바꾸기
    await t.selectOption('.gc-char[data-g="2"]', '5'); await g.waitForTimeout(9000);
    check('인물 바꾸면 모둠 화면 반영 (최영길)', ((await g.textContent('.g-head .who b')) || '') === '최영길', await g.textContent('.g-head .who b'));
    // 학생 글 (1차시에는 글쓰기 장면이 없어 API로 하나 보냄) → 승인 → 스크린 표시
    await g.evaluate(async (API) => { await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'submit', cls: 'T', group: 2, lesson: 1, sceneId: 'TEST', text: '테스트 글입니다', id: 'T-test-1' }) }); }, API);
    await t.click('[data-tab="subs"]'); await t.waitForSelector('[data-st="승인"]', { timeout: 15000 });
    await t.click('[data-st="승인"]'); await t.waitForTimeout(5000);
    await t.check('#big-feed'); await t.waitForTimeout(3000);
    check('승인한 글이 스크린 표시 모드에 나옴', ((await t.textContent('.feed-big')) || '').includes('테스트 글입니다'));
    await t.click('[data-tab="report"]'); await t.waitForSelector('#rep .panel', { timeout: 30000 });
    const rep = await t.textContent('#rep');
    check('결과 리포트 (T반)', rep.includes('사전') && rep.includes('모둠별 참여 기록'));
    check('브라우저 오류 없음', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('시험 도중 멈춤', false, e.message.split('\n')[0]);
  } finally {
    if (!SNAP) { await b.close(); return; }
    const r = await restore();
    check('설정 원래대로 되돌림', r.ok && r.data.settings.class === SNAP.class && r.data.settings.quizMode === SNAP.quizMode, r.ok ? JSON.stringify(r.data.settings) : r.error);
    await b.close();
  }
})();
