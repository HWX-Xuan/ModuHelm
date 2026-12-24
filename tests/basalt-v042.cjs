// v0.4.2 Basalt max-context runner: reads real-shaped config, loads through
// ModuHelm's hosted path, backs up, writes max-context=262144, reloads, and
// verifies the actual window enters context budget.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
fs.mkdirSync(path.resolve('artifacts/v0.4.2'), { recursive: true });
const r = spawnSync(process.execPath, [path.resolve('tests/v042/probe-basalt.cjs')], { stdio: 'inherit', cwd: path.resolve('.') });
process.exit(r.status || 0);
