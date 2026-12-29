// v0.4.2 security runner: real Windows restricted-token write boundary,
// sandbox-first escalation, allow once/deny, no terminal session grant and request isolation.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
fs.mkdirSync(path.resolve('artifacts/reliability'), { recursive: true });
for (const name of ['probe-sandbox.cjs', 'probe-sandbox-approvals.cjs']) {
  console.log('--- ' + name + ' ---');
  const r = spawnSync(process.execPath, [path.resolve('tests/v042', name)], { stdio: 'inherit', cwd: path.resolve('.') });
  if (r.status !== 0) process.exit(r.status || 1);
}
console.log('PASS security-v042');
