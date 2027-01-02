const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const env = {
  ...process.env,
  MODUHELM_HOME: path.resolve('.smoke-cli-' + Date.now()),
  MODUHELM_PORT: '',
}
const run = (args, input) =>
  execFileSync(
    process.execPath,
    [path.resolve(process.env.AGENT || 'agent.cjs'), ...args],
    { encoding: 'utf8', windowsHide: true, env, input, timeout: 25000 },
  )
async function main() {
  env.MODUHELM_PORT = String((await require('./ports.cjs')(1))[0])
  const result = JSON.parse(run(['state']))
  assert.equal(result.root, env.MODUHELM_HOME)
  try {
    const input =
      ['initialize', 'tools/list', 'tools/call']
        .map((method, i) =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: i + 1,
            method,
            params: { name: 'state' },
          }),
        )
        .join('\n') + '\n'
    const [init, tools, reply] = run(['mcp'], input)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(init.result.serverInfo.version, require('../tauri.conf.json').version)
    assert.equal(result.version, init.result.serverInfo.version)
    const capTools = tools.result.tools.filter(t=>t.name.startsWith('capability_'))
    assert(tools.result.tools.some(t=>t.name==='workbench'))
    assert.equal(tools.result.tools.length-capTools.length-1,17)
    assert.deepEqual(capTools.map(t=>t.name).sort(),['cancel','invoke','job','list','read','resolve'].map(x=>'capability_'+x))
    const toolNames = tools.result.tools.map((t) => t.name)
    for (const n of ['plugin_schema','plugin_validate','plugin_preview','plugin_propose','harness_start', 'harness_get', 'harness_events', 'harness_stop', 'harness_resume', 'harness_approve', 'harness_inbox']) assert.ok(toolNames.includes(n), 'missing MCP tool ' + n)
    assert.equal(JSON.parse(reply.result.content[0].text).root, result.root)
    const engines = JSON.parse(run(['engines']))
    assert.ok(Array.isArray(engines.engines) && Array.isArray(engines.candidates))
    const caps = JSON.parse(run(['request', '/api/capabilities']))
    assert.ok(caps.api.includes('POST /api/show') && caps.api.includes('POST /api/exit'))
 assert.ok(caps.api.includes('POST /api/models/order'))
 assert.ok(caps.api.includes('GET /api/jobs/{id}/log'))
 assert.ok(caps.api.includes('POST /api/models/delete-plan'))
 assert.ok(caps.api.includes('POST /api/models/delete'))
 assert.equal(caps.version, 3)
 assert.deepEqual([...caps.agent.actions,...caps.agent.capabilityActions.filter(a=>a.mcp)].map(a=>a.name).sort(),toolNames.sort())
 assert.equal(caps.appVersion,result.version)
    assert.deepEqual(JSON.parse(run(['show'])), { ok: true })
    // CP1: generic `request` must not auto-elevate with management header
    assert.throws(
      () => run(['request', '/api/exit', '-'], '{}'),
      (err) => /MANAGEMENT_REQUIRED/.test(String(err.stderr || err.message)),
    )
    // L-03: MODUHELM_BASE must reject non-loopback targets
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [path.resolve(process.env.AGENT || 'agent.cjs'), 'state'],
          {
            encoding: 'utf8',
            windowsHide: true,
            env: { ...env, MODUHELM_BASE: 'http://example.com:17846' },
            timeout: 10000,
          },
        ),
      (err) => /回环/.test(String(err.stderr || err.message)),
    )
    console.log(
      'Agent auto-start, CLI state, CP1 management boundary, L-03 loopback guard, MCP initialize, tools/list and tools/call passed',
    )
  } finally {
    run(['exit'])
  }
}
main()
