/*
 * config.js — 선생님이 고치는 유일한 파일
 *
 * API_URL: Apps Script를 "웹앱"으로 배포하면 받는 주소(https://script.google.com/macros/s/.../exec)를 붙여 넣으세요.
 *          비워 두면 "로컬 체험 모드"로 작동합니다. (Google 시트 없이, 같은 브라우저 안에서만 데이터 공유)
 */
var CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbw-hRtHb1uklcQ2LA2iquDvhJMYdAJA7-BO-oFXlRidwi-hbBYlVDWJV7llV89CI_n3EA/exec',
  POLL_MS: 3000,          // 화면이 변화를 확인하는 간격(밀리초). 2000~4000 권장
  CLASSES: ['A', 'B'],    // 반 이름
  MAX_GROUPS: 6           // 모둠 수 최대값
};
