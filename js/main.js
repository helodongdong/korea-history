/*
 * main.js — 주소에 따라 화면을 고릅니다.
 *   ?view=group   모둠 화면 (아이패드)
 *   ?view=quiz    진단 퀴즈 (학생 개인 폰)
 *   ?view=teacher 교사 화면 (교실 스크린)
 */
(function () {
  'use strict';
  var view = new URLSearchParams(location.search).get('view') || '';
  var root = document.getElementById('app');
  document.body.dataset.view = view || 'home';
  if (view === 'group') return GroupView.init(root);
  if (view === 'quiz') return QuizView.init(root);
  if (view === 'teacher') return TeacherView.init(root);
  root.innerHTML = '<div class="home"><div class="big-emoji">🎴</div><h1>1910–1945<br>나의 인물로 살아보기</h1>' +
    '<p class="muted">일제강점기 3차시 이벤트 수업</p><div class="home-links">' +
    '<a class="home-btn" href="?view=group"><span>🎴</span><b>모둠 참여</b><small>모둠 아이패드</small></a>' +
    '<a class="home-btn" href="?view=quiz"><span>📝</span><b>진단 퀴즈</b><small>내 휴대폰</small></a>' +
    '<a class="home-btn" href="?view=teacher"><span>🧑‍🏫</span><b>교사 화면</b><small>교실 스크린</small></a>' +
    '</div><p class="muted small home-demo"><a href="?view=teacher&demo=1">🎬 시연 모드</a> · 가상 모둠이 움직이는 발표용 교사 화면 (실제 데이터와 섞이지 않아요)</p></div>' + U.localBadge();
})();
