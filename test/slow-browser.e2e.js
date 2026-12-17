// 실행: 저장소 폴더에서 python3 -m http.server 8123 을 켠 뒤 node test/slow-browser.e2e.js (약 3분)
// 실제 수업처럼 "천천히" 쓰는 시험: 모든 입력 화면에서 새로고침 주기(3~4초)보다 오래 머문다.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..') + '/';
const WAIT = 9000; // 폴링 2번 이상
const results = [];
const check = (name, cond, detail) => { results.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 820, height: 1180 } });
  // 로컬 체험 모드로 시험 + 1차시에 글쓰기 장면 하나를 추가해 글쓰기도 시험
  // 안전장치: 시험이 실제 Google 서버에 닿지 않게 모두 차단
  await ctx.route(/script\.google(usercontent)?\.com/, r => r.abort());
  await ctx.route('**/js/config.js*', r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(ROOT + 'js/config.js', 'utf8').replace(/API_URL: '[^']*'/, "API_URL: ''") }));
  await ctx.route('**/content/seed.js*', r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(ROOT + 'content/seed.js', 'utf8') +
    "\nSEED.scenes.splice(2,0,{lesson:1,id:'L1-02W',type:'글쓰기',year:1910,title:'한마디',art:'✍️',text:'{이름}의 한마디를 적어요',options:'나는\\n오늘'});" }));
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); };

  const t = await ctx.newPage(); watch(t); await t.setViewportSize({ width: 1400, height: 900 });
  await t.goto('http://localhost:8123/?view=teacher');
  await t.fill('#pin', '1234'); await t.click('#go'); await t.waitForSelector('.t-tabs');

  // ---- 1) 진단 퀴즈: 인적사항을 천천히 입력 ----
  await t.click('[data-tab="diag"]'); await t.click('[data-mode="pre"]');
  const q = await ctx.newPage(); watch(q); await q.setViewportSize({ width: 390, height: 844 });
  await q.goto('http://localhost:8123/?view=quiz'); await q.waitForSelector('#qstart');
  await q.click('#cls button[data-c="B"]');
  await q.type('#qnum', '1', { delay: 300 }); await q.waitForTimeout(WAIT);
  await q.type('#qnum', '2', { delay: 300 });
  await q.type('#qname', '홍길', { delay: 400 }); await q.waitForTimeout(WAIT);
  await q.type('#qname', '동', { delay: 300 });
  const num = await q.inputValue('#qnum'), nm = await q.inputValue('#qname');
  const clsOn = await q.getAttribute('#cls button[data-c="B"]', 'class');
  check('퀴즈 인적사항이 지워지지 않음', num === '12' && nm === '홍길동' && clsOn === 'on', `번호=${num} 이름=${nm} 반B선택=${clsOn}`);
  await q.click('#qstart');
  await q.click('.choice >> nth=0'); await q.waitForTimeout(400);
  await q.waitForTimeout(WAIT); // 2번 문제에서 오래 고민
  const qno = await q.textContent('.q-top b');
  check('퀴즈 푸는 중 화면 유지', qno === '2', '현재 문제=' + qno);
  // 푸는 중에 선생님이 퀴즈를 닫았다가 다시 열어도 답 유지
  await t.click('[data-mode="off"]'); await q.waitForTimeout(WAIT);
  check('선생님이 닫아도 푸는 화면 유지', (await q.textContent('.q-top b')) === '2');
  await t.click('[data-mode="pre"]');
  for (let i = 1; i < 8; i++) { await q.click('.choice >> nth=' + (i % 4)); await q.waitForTimeout(350); }
  await q.waitForTimeout(WAIT);
  check('제출 전 확인 화면 유지', !!(await q.$('#qsend')));
  await q.click('#qsend'); await q.waitForSelector('h2:has-text("제출 완료")');
  await q.waitForTimeout(WAIT);
  check('제출 완료 화면 유지', !!(await q.$('h2:has-text("제출 완료")')));
  await q.click('#other'); await q.waitForSelector('#qstart');
  check('다른 학생 풀기 → 입력 화면', true);
  await q.fill('#qname', '김'); await q.waitForTimeout(WAIT);
  check('두 번째 학생 입력도 유지', (await q.inputValue('#qname')) === '김');
  // 사후로 바뀌면 사후 입력 화면으로
  await t.click('[data-mode="post"]'); await q.waitForTimeout(6000);
  check('사후 퀴즈로 바뀌면 사후 화면', ((await q.textContent('h2')) || '').includes('사후'), await q.textContent('h2'));
  await t.click('[data-mode="off"]'); await q.waitForTimeout(6000);
  check('퀴즈 닫으면 대기 화면', !!(await q.$('.quiz-wait')));
  await t.waitForTimeout(3500);
  const st = await t.evaluate(() => JSON.parse(localStorage.getItem('kh_mock_diag')));
  check('사전 응답 저장됨(B반 12번 홍길동)', st && st.some(d => d.cls === 'B' && d.number === 12 && d.name === '홍길동'));

  // ---- 2) 모둠 참여: 이름을 천천히 입력 ----
  const g = await ctx.newPage(); watch(g);
  await g.goto('http://localhost:8123/?view=group');
  await g.click('.group-btn[data-g="3"]');
  const ins = await g.$$('.member-inputs input');
  await ins[0].type('민준', { delay: 300 }); await g.waitForTimeout(WAIT);
  await ins[1].type('서연', { delay: 300 }); await g.waitForTimeout(WAIT);
  check('모둠원 이름 유지', (await ins[0].inputValue()) === '민준' && (await ins[1].inputValue()) === '서연');
  await g.click('#join-go'); await g.waitForSelector('.char-card');
  await g.waitForTimeout(WAIT);
  check('인물 카드 화면 유지 (박덕수 = 3모둠)', ((await g.textContent('.char-name')) || '') === '박덕수');
  await g.click('#next'); // L1-02
  await g.click('#next'); // 글쓰기
  await g.waitForSelector('textarea.write');
  await g.type('textarea.write', '나는 오늘', { delay: 200 }); await g.waitForTimeout(WAIT);
  // 쓰는 도중 선생님이 콘텐츠 반영 버튼
  await t.click('[data-tab="settings"]'); await t.click('#reload'); await g.waitForTimeout(WAIT);
  await g.type('textarea.write', ' 슬펐다', { delay: 200 });
  check('글쓰기 중 콘텐츠 반영해도 글 유지', (await g.inputValue('textarea.write')) === '나는 오늘 슬펐다', await g.inputValue('textarea.write'));
  await g.click('#send'); await g.click('#next');
  // 선택 장면에서 오래 머문 뒤 고르기
  async function goTo(type) { for (let k = 0; k < 30; k++) { const c = await g.evaluate(() => document.querySelector('main.scene').className); if (c.includes(type)) return true; await g.click('#next'); } return false; }
  await goTo('t-선택'); await g.waitForTimeout(WAIT);
  await g.click('.choice[data-i="2"]'); await g.waitForTimeout(WAIT);
  check('선택 결과 화면 유지', !!(await g.$('.outcome')) && !!(await g.$('#next')));
  await g.click('#next');
  await goTo('t-퀴즈');
  const btns = await g.$$('[data-i]'); await btns[btns.length - 1].click(); await g.waitForTimeout(WAIT);
  check('퀴즈 힌트 화면 유지', !!(await g.$('.hint')));
  // 선생님 화면: 직접 입력 이벤트 칸에 쓰는 도중 새로고침·타이머 버튼
  await t.click('[data-tab="board"]'); await t.waitForSelector('#ev-title');
  await t.type('#ev-title', '1927년 2월', { delay: 200 }); await t.waitForTimeout(WAIT);
  await t.click('[data-min="5"]'); await t.waitForTimeout(5000);
  check('교사 이벤트 입력칸 유지(폴링·타이머 버튼 후)', (await t.inputValue('#ev-title')) === '1927년 2월', await t.inputValue('#ev-title'));
  const chip = await g.textContent('#timer-chip');
  check('모둠 화면에 타이머 표시', /⏱ 4:[45]\d|⏱ 5:00/.test(chip || ''), chip);
  // 교사 화면 모둠 카드 인물 바꾸기 드롭다운
  await t.waitForSelector('.gc-char');
  await t.focus('.gc-char'); await t.waitForTimeout(WAIT);
  check('인물 드롭다운 열어 둔 동안 유지', await t.evaluate(() => document.activeElement && document.activeElement.classList.contains('gc-char')));
  await t.selectOption('.gc-char', '6'); await g.waitForTimeout(WAIT);
  check('인물 바꾸면 모둠 화면 반영', ((await g.textContent('.g-head .who b')) || '') === '강은순', await g.textContent('.g-head .who b'));
  // 학생 글 승인 → 스크린 표시
  await t.click('[data-tab="subs"]'); await t.waitForSelector('[data-st="승인"]');
  await t.click('[data-st="승인"]'); await t.waitForTimeout(1500);
  await t.check('#big-feed'); await t.waitForTimeout(500);
  check('승인한 글이 스크린 표시 모드에 나옴', ((await t.textContent('.feed-big')) || '').includes('나는 오늘 슬펐다'));
  // 결과 탭
  await t.click('[data-tab="report"]'); await t.waitForTimeout(1500);
  check('결과 리포트 표시', ((await t.textContent('#rep')) || '').includes('모둠별 참여 기록'));
  // 반 바꾸기 → 모둠 화면이 참여 화면으로
  t.once('dialog', d => d.accept());
  await t.click('[data-cls="B"]'); await g.waitForTimeout(WAIT);
  check('반 바꾸면 모둠 화면이 참여 화면으로', !!(await g.$('.group-grid')));
  check('브라우저 오류 없음', errors.length === 0, errors.join(' | '));
  console.log(results.join('\n'));
  await b.close();
})().catch(e => { console.log(results.join('\n')); console.error('TEST CRASH', e.message); process.exit(1); });
