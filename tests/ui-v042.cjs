// v0.4.2 real-browser acceptance runner: editor grow/WYSIWYG/modes/preset,
// queue edit+attachment+steer request isolation, and loading/unloading labels.
// Each child starts its own isolated app home and real Chromium; no daily data.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
fs.mkdirSync(path.resolve('artifacts/v0.4.2'), { recursive: true });
for (const name of ['probe-autogrow.cjs', 'probe-ui.cjs', 'probe-queue-ui.cjs', 'probe-model-state.cjs']) {
  console.log('--- ' + name + ' ---');
  const r = spawnSync(process.execPath, [path.resolve('tests/v042', name)], { stdio: 'inherit', cwd: path.resolve('.') });
  if (r.status !== 0) process.exit(r.status || 1);
}
console.log('PASS ui-v042');
