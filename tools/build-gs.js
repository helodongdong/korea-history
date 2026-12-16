// Apps Script에 붙여 넣을 Code.gs 한 파일을 만듭니다.
// 사용법: node tools/build-gs.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const parts = ['js/core.js', 'content/seed.js', 'server/sheet-store.js', 'server/main.js'];
const header = `/**
 * 일제강점기 수업 웹앱 — Apps Script 서버 (Code.gs)
 * 이 파일은 tools/build-gs.js 로 자동 생성됩니다. 직접 고치지 말고 원본 파일을 고친 뒤 다시 만드세요.
 * 원본: ${parts.join(', ')}
 */
`;
const body = parts.map(p => `// ===== ${p} =====\n` + fs.readFileSync(path.join(root, p), 'utf8')).join('\n\n');
fs.writeFileSync(path.join(root, 'apps-script/Code.gs'), header + '\n' + body);
console.log('apps-script/Code.gs 생성 완료 (' + Math.round((header + body).length / 1024) + 'KB)');
