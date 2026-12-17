// 실행: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./fake-gas');

function ok(res) { assert.ok(res.ok, res.error); return res.data; }

test('setup 후 bootstrap: 콘텐츠와 설정을 돌려준다', () => {
  const env = makeEnv();
  env.ctx.setup();
  const d = ok(env.call({ action: 'bootstrap' }));
  assert.strictEqual(d.settings.class, 'A');
  assert.strictEqual(d.settings.lesson, 1);
  assert.ok(d.content.scenes.length > 20);
  assert.strictEqual(d.content.characters.length, 6);
  assert.strictEqual(d.content.diag.length, 8);
  assert.strictEqual(d.settings.pin, undefined, 'PIN은 공개되면 안 됨');
  const q = d.content.scenes.find(s => s.id === 'L1-06');
  assert.deepStrictEqual(q.options, ['무단 통치', '문화 통치', '민족 말살 통치']);
  assert.strictEqual(q.answer, '1');
});

test('인물별 장면 순서: 인물마다 자기 장면을 보고, 공통 장면은 같다', () => {
  const env = makeEnv();
  env.ctx.setup();
  const { content } = ok(env.call({ action: 'bootstrap' }));
  const Core = env.ctx.Core;
  const s1 = Core.buildSequence(content.scenes, 1, 1);
  const s4 = Core.buildSequence(content.scenes, 1, 4);
  assert.strictEqual(s1.length, s4.length);
  const a = s1.find(s => s.id === 'L1-07');
  const b = s4.find(s => s.id === 'L1-07');
  assert.strictEqual(a.char, 1);
  assert.strictEqual(b.char, 4);
  assert.notStrictEqual(a.title, b.title);
  for (let c = 1; c <= 6; c++) {
    const seq = Core.buildSequence(content.scenes, 1, c);
    assert.strictEqual(new Set(seq.map(x => x.id)).size, seq.length, '장면 중복 없음');
    seq.filter(x => x.type === '선택').forEach(x => x.options.forEach(o => assert.ok(o.includes('=>'), x.id + ' 선택지 형식')));
    seq.filter(x => x.type === '퀴즈').forEach(x => {
      const n = Number(x.answer);
      assert.ok(n >= 1 && n <= x.options.length, x.id + ' 정답 번호');
    });
  }
});

test('모둠 참여 → 진행 → 기록 → 재전송은 한 번만 반영', () => {
  const env = makeEnv();
  env.ctx.setup();
  const g = ok(env.call({ action: 'join', cls: 'A', group: 2, members: ['가', '나', ''], count: 3 }));
  assert.strictEqual(g.char, 2);
  assert.deepStrictEqual(g.members, ['가', '나']);
  const req = { action: 'progress', cls: 'A', group: 2, lesson: 1, idx: 6, total: 21, sceneId: 'L1-06', title: '확인 퀴즈 ①', year: 1912, stampsAdd: 1, seq: 1,
    logs: [{ sceneId: 'L1-06', type: 'quiz', value: '1', correct: true, tries: 0 }] };
  ok(env.call(req));
  const again = ok(env.call(req));
  assert.strictEqual(again.stamps, 1, '같은 seq는 다시 더하지 않음');
  assert.strictEqual(again.pos['1'], 6);
  env.clearCache(); // 캐시가 비어도 시트에서 다시 읽힘
  const p = ok(env.call({ action: 'poll', cls: 'A', group: 2 }));
  assert.strictEqual(p.group.stamps, 1);
  assert.strictEqual(p.group.title, '확인 퀴즈 ①');
  const logs = env.ss.getSheetByName('기록');
  assert.strictEqual(logs.getLastRow(), 2);
});

test('교사 PIN, 설정 변경, 상태 조회', () => {
  const env = makeEnv();
  env.ctx.setup();
  assert.strictEqual(env.call({ action: 'tState', pin: '0000' }).ok, false);
  ok(env.call({ action: 'join', cls: 'A', group: 1 }));
  const r = ok(env.call({ action: 'tSet', pin: '1234', patch: { lesson: 2, gates: { 1: 1 }, eventOn: true, event: { id: 'x', title: '1919년 3월 1일', sub: '' }, pin: '9999' } }));
  assert.strictEqual(r.settings.lesson, 2);
  assert.strictEqual(r.settings.eventOn, true);
  assert.strictEqual(r.settings.gates['1'], 1);
  env.clearCache();
  const st = ok(env.call({ action: 'tState', pin: '1234', cls: 'A' }));
  assert.strictEqual(st.settings.lesson, 2, '시트에서 다시 읽어도 유지');
  assert.strictEqual(st.settings.event.title, '1919년 3월 1일');
  assert.strictEqual(st.groups.length, 1);
  assert.ok(st.seen === undefined || typeof st.seen === 'object');
});

test('진단 퀴즈: 열려 있을 때만 제출, 다시 내면 덮어씀, 리포트 계산', () => {
  const env = makeEnv();
  env.ctx.setup();
  assert.strictEqual(env.call({ action: 'diagSubmit', phase: 'pre', number: 1, name: '홍길동', answers: [1] }).ok, false);
  ok(env.call({ action: 'tSet', pin: '1234', patch: { quizMode: 'pre' } }));
  ok(env.call({ action: 'diagSubmit', cls: 'A', phase: 'pre', number: 1, name: '홍길동', answers: [2, 2, 3, 1, 1, 1, 1, 1] }));
  ok(env.call({ action: 'diagSubmit', cls: 'A', phase: 'pre', number: 1, name: '홍길동', answers: [1, 2, 1, 1, 1, 1, 1, 1] }));
  ok(env.call({ action: 'diagSubmit', cls: 'A', phase: 'pre', number: 2, name: '김철수', answers: [1, 1, 1, 1, 1, 1, 1, 1] }));
  ok(env.call({ action: 'tSet', pin: '1234', patch: { quizMode: 'post' } }));
  ok(env.call({ action: 'diagSubmit', cls: 'A', phase: 'post', number: 1, name: '홍길동', answers: [1, 2, 3, 2, 3, 2, 1, 3] }));
  const rep = ok(env.call({ action: 'tReport', pin: '1234', cls: 'A' }));
  assert.strictEqual(rep.pre.n, 2);
  assert.strictEqual(rep.post.n, 1);
  assert.strictEqual(rep.post.avg, 100);
  assert.strictEqual(rep.matched.n, 1);
  assert.strictEqual(rep.matched.improved, 1);
  assert.strictEqual(rep.pre.perQ[0], 100);
});

test('투표·글쓰기·승인, 반 초기화', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'join', cls: 'B', group: 3 }));
  ok(env.call({ action: 'progress', cls: 'B', group: 3, lesson: 1, idx: 20, seq: 1, logs: [
    { sceneId: 'L1-20', type: 'vote', value: '😆 정말 재밌었어요' }, { sceneId: 'L1-20', type: 'vote', value: '🙂 재밌었어요' }] }));
  const s = ok(env.call({ action: 'submit', cls: 'B', group: 3, lesson: 1, sceneId: 'X', text: '대한 독립 만세', id: 'abc' }));
  ok(env.call({ action: 'tSub', pin: '1234', cls: 'B', id: s.id, status: '승인' }));
  const p = ok(env.call({ action: 'tSet', pin: '1234', patch: { class: 'B' } }));
  assert.strictEqual(p.settings.class, 'B');
  const poll = ok(env.call({ action: 'poll', feed: true }));
  assert.strictEqual(poll.feed.length, 1);
  const rep = ok(env.call({ action: 'tReport', pin: '1234', cls: 'B' }));
  assert.strictEqual(rep.votes['1']['😆 정말 재밌었어요'], 1);
  ok(env.call({ action: 'tReset', pin: '1234', cls: 'B' }));
  env.clearCache();
  const st = ok(env.call({ action: 'tState', pin: '1234', cls: 'B' }));
  assert.strictEqual(st.groups.length, 0);
  assert.strictEqual(st.subs.length, 0);
});

test('시트에서 PIN을 직접 바꾸면 캐시가 있어도 바로 적용된다', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'tLogin', pin: '1234' })); // 설정이 캐시에 올라감
  const sh = env.ss.getSheetByName('설정');
  const row = sh.data.findIndex(r => r[0] === 'pin');
  sh.data[row][1] = '5678';
  ok(env.call({ action: 'tLogin', pin: '5678' }));
  assert.strictEqual(env.call({ action: 'tLogin', pin: '1234' }).ok, false, '옛 PIN은 거절');
  sh.data[row][1] = 1234; // 시트가 숫자로 돌려주는 경우
  ok(env.call({ action: 'tLogin', pin: '1234' }));
});

test('콘텐츠 새로고침은 버전을 올린다', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'bootstrap' })); // 캐시에 올라감
  const sh = env.ss.getSheetByName('콘텐츠');
  sh.data[1][5] = '바뀐 제목';
  const before = ok(env.call({ action: 'bootstrap' }));
  assert.notStrictEqual(before.content.scenes[0].title, '바뀐 제목', '캐시 때문에 아직 옛 내용');
  const r = ok(env.call({ action: 'tReload', pin: '1234' }));
  assert.strictEqual(r.contentVersion, 2);
  const after = ok(env.call({ action: 'bootstrap' }));
  assert.strictEqual(after.content.scenes[0].title, '바뀐 제목');
  assert.strictEqual(after.settings.contentVersion, 2);
});

test('2차시 콘텐츠 형식: 단톡방·분류·모아보기', () => {
  const env = makeEnv();
  env.ctx.setup();
  const { content } = ok(env.call({ action: 'bootstrap' }));
  const Core = env.ctx.Core;
  const types = ['인물소개', '스토리', '선택', '퀴즈', '투표', '글쓰기', '대기', '단톡방', '분류', '모아보기'];
  for (let c = 1; c <= 6; c++) {
    const seq = Core.buildSequence(content.scenes, 2, c);
    assert.strictEqual(seq.length, 20, '인물 ' + c + ' 장면 수');
    assert.strictEqual(new Set(seq.map(x => x.id)).size, seq.length);
    seq.forEach(x => assert.ok(types.includes(x.type), x.id + ' 종류 ' + x.type));
    const mine = seq.find(x => x.id === 'L2-03');
    assert.strictEqual(mine.char, c, '인물별 단톡방');
    seq.filter(x => x.type === '단톡방').forEach(x => x.options.forEach(o => assert.ok(o.includes('=>'), x.id + ' 답장 형식')));
    seq.filter(x => x.type === '퀴즈').forEach(x => {
      const n = Number(x.answer);
      assert.ok(n >= 1 && n <= x.options.length, x.id + ' 정답 번호');
    });
    const sort = seq.find(x => x.type === '분류');
    const cats = new Set(sort.options.map(o => o.split('=>')[1].trim()));
    assert.strictEqual(cats.size, 2, '분류 묶음은 2개');
    sort.options.forEach(o => assert.strictEqual(o.split('=>').length, 3, '카드 => 분류 => 설명'));
    const gates = seq.filter(x => x.type === '대기' || (x.type === '모아보기' && x.gate)).map(x => x.gate);
    assert.strictEqual(JSON.stringify(gates), '[1,2]', '단계 번호');
  }
});

test('차시 기본 내용 넣기: 그 차시 줄만 바뀌고 다른 차시에서 고친 내용은 그대로', () => {
  const env = makeEnv();
  env.ctx.setup();
  const sh = env.ss.getSheetByName('콘텐츠');
  // 예전 시트처럼: 2차시는 "준비 중" 한 줄뿐, 1차시 제목 하나는 선생님이 고침
  const lessonOf = r => String(r[0]);
  const l1 = sh.data.findIndex((r, i) => i > 0 && lessonOf(r) === '1');
  sh.data[l1][5] = '선생님이 고친 제목';
  const keepRows = sh.data.filter((r, i) => i === 0 || lessonOf(r) !== '2');
  const firstL2 = sh.data.find((r, i) => i > 0 && lessonOf(r) === '2').slice();
  firstL2[1] = 'L2-01'; firstL2[2] = '대기'; firstL2[5] = '2차시 준비 중';
  sh.data = keepRows.concat([firstL2]);
  const n1 = keepRows.filter((r, i) => i > 0 && lessonOf(r) === '1').length;
  const n3 = keepRows.filter((r, i) => i > 0 && lessonOf(r) === '3').length;
  ok(env.call({ action: 'bootstrap' }));
  assert.strictEqual(env.call({ action: 'tImportLesson', pin: '0000', lesson: 2 }).ok, false, 'PIN 필요');
  const r = ok(env.call({ action: 'tImportLesson', pin: '1234', lesson: 2 }));
  assert.strictEqual(r.added, env.ctx.SEED.scenes.filter(s => s.lesson === 2).length);
  assert.strictEqual(r.contentVersion, 2);
  const after = ok(env.call({ action: 'bootstrap' }));
  const sc = after.content.scenes;
  assert.strictEqual(sc.filter(s => s.lesson === 1).length, n1);
  assert.strictEqual(sc.filter(s => s.lesson === 3).length, n3);
  assert.ok(sc.some(s => s.title === '선생님이 고친 제목'), '1차시 고친 내용 유지');
  assert.ok(!sc.some(s => s.title === '2차시 준비 중'), '옛 2차시 줄은 없어짐');
  assert.strictEqual(env.ctx.Core.buildSequence(sc, 2, 3).length, 20);
  const l215 = sc.find(s => s.id === 'L2-15');
  assert.strictEqual(l215.options.length, 8, '여러 줄 선택지 유지');
  // 두 번 넣어도 줄이 늘어나지 않음
  ok(env.call({ action: 'tImportLesson', pin: '1234', lesson: 2 }));
  assert.strictEqual(sh.getLastRow() - 1, n1 + n3 + r.added);
});

test('리포트: 카드 분류 기록을 카드별·모둠별로 센다', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'join', cls: 'A', group: 1, members: ['가'], count: 1 }));
  ok(env.call({ action: 'join', cls: 'A', group: 2, members: ['나'], count: 1 }));
  const card = '우리말 신문 발행을 허락함';
  ok(env.call({ action: 'progress', cls: 'A', group: 1, lesson: 2, idx: 15, total: 20, sceneId: 'L2-16', title: 't', year: 1922, stampsAdd: 1, seq: 1,
    logs: [{ sceneId: 'L2-15', type: 'sort', value: card, correct: true, tries: 0 }, { sceneId: 'L2-15', type: 'sort', value: '회사령을 없앰', correct: true, tries: 0 }] }));
  ok(env.call({ action: 'progress', cls: 'A', group: 2, lesson: 2, idx: 15, total: 20, sceneId: 'L2-16', title: 't', year: 1922, stampsAdd: 0, seq: 1,
    logs: [{ sceneId: 'L2-15', type: 'sort', value: card, correct: false, tries: 1 }] }));
  const rep = ok(env.call({ action: 'tReport', pin: '1234', cls: 'A' }));
  const c = rep.sorts.find(x => x.card === card);
  assert.strictEqual(c.n, 2);
  assert.strictEqual(c.rate, 50);
  assert.strictEqual(rep.sorts[0].card, card, '많이 헷갈린 카드가 먼저');
  const g1 = rep.groups.find(g => g.group === 1);
  assert.strictEqual(g1.sort, 2);
  assert.strictEqual(g1.sortFirst, 2);
});

test('모둠이 다른 기기로 옮겨도 진행·도장·기록이 버려지지 않는다', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'join', cls: 'A', group: 3, members: ['가'], count: 1 }));
  const base = { action: 'progress', cls: 'A', group: 3, lesson: 1, total: 21, title: 't', year: 1912 };
  // 기기 X에서 5번까지 진행
  for (let i = 1; i <= 5; i++) ok(env.call(Object.assign({}, base, { idx: i, sceneId: 'S' + i, stampsAdd: 1, seq: i, dev: 'X', logs: [{ sceneId: 'S' + i, type: 'quiz', value: '1', correct: true }] })));
  // 같은 요청 재전송은 무시
  assert.strictEqual(ok(env.call(Object.assign({}, base, { idx: 5, sceneId: 'S5', stampsAdd: 1, seq: 5, dev: 'X', logs: [] }))).stamps, 5);
  // 기기 Y로 옮김: 번호가 1부터 다시 시작해도 반영
  const r = ok(env.call(Object.assign({}, base, { idx: 6, sceneId: 'S6', stampsAdd: 1, seq: 1, dev: 'Y', logs: [{ sceneId: 'S6', type: 'vote', value: '😆' }] })));
  assert.strictEqual(r.stamps, 6);
  assert.strictEqual(r.pos['1'], 6);
  assert.strictEqual(env.ss.getSheetByName('기록').getLastRow() - 1, 6, '기록 6건');
  // 기기 이름 없이 보내던 예전 방식도 계속 동작
  const old = ok(env.call(Object.assign({}, base, { idx: 7, sceneId: 'S7', stampsAdd: 0, seq: 3 })));
  assert.strictEqual(old.pos['1'], 7);
});

test('3차시 콘텐츠 형식: 비밀 금고·단계', () => {
  const env = makeEnv();
  env.ctx.setup();
  const { content } = ok(env.call({ action: 'bootstrap' }));
  const Core = env.ctx.Core;
  for (let c = 1; c <= 6; c++) {
    const seq = Core.buildSequence(content.scenes, 3, c);
    assert.strictEqual(seq.length, 18, '인물 ' + c + ' 장면 수');
    assert.strictEqual(seq.find(x => x.id === 'L3-09').char, c, '인물별 1940년 장면');
    const locks = seq.filter(x => x.type === '암호');
    assert.strictEqual(locks.length, 4, '금고 4개');
    locks.forEach(x => { assert.ok(x.answer.length > 0, x.id + ' 정답'); assert.ok(x.hint, x.id + ' 힌트'); });
    const gates = seq.filter(x => x.type === '대기').map(x => x.gate);
    assert.strictEqual(JSON.stringify(gates), '[1,2]');
    seq.filter(x => x.type === '선택').forEach(x => x.options.forEach(o => assert.ok(o.includes('=>'), x.id)));
  }
});

test('리포트: 비밀 금고는 첫 시도 정답으로 센다', () => {
  const env = makeEnv();
  env.ctx.setup();
  ok(env.call({ action: 'join', cls: 'A', group: 1, members: ['가'], count: 1 }));
  ok(env.call({ action: 'progress', cls: 'A', group: 1, lesson: 3, idx: 3, total: 18, sceneId: 'L3-04', title: 't', year: 1927, stampsAdd: 1, seq: 1, dev: 'd',
    logs: [{ sceneId: 'L3-03', type: 'lock', value: 'open', correct: true, tries: 0 }] }));
  ok(env.call({ action: 'progress', cls: 'A', group: 1, lesson: 3, idx: 5, total: 18, sceneId: 'L3-06', title: 't', year: 1932, stampsAdd: 0, seq: 2, dev: 'd',
    logs: [{ sceneId: 'L3-05', type: 'lock', value: 'open', correct: false, tries: 2 }] }));
  const rep = ok(env.call({ action: 'tReport', pin: '1234', cls: 'A' }));
  const g = rep.groups.find(x => x.group === 1);
  assert.strictEqual(g.quiz, 2);
  assert.strictEqual(g.firstTry, 1);
  assert.ok(rep.quiz.some(q => q.id === 'L3-03' && q.rate === 100));
  assert.ok(rep.quiz.some(q => q.id === 'L3-05' && q.rate === 0));
});
