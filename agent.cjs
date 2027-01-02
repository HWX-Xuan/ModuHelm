#!/usr/bin/env node
// Agent bridge. Node >= 20, no third-party runtime dependencies.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const coreDev = fs.existsSync(path.join(__dirname, 'ModuHelm-core.exe'))
const home =
  process.env.MODUHELM_HOME ||
  path.join(process.env.LOCALAPPDATA || '.', coreDev ? 'ModuHelm-CloudDev-Core' : 'ModuHelm')
function resolveAddress(
  rawBase = process.env.MODUHELM_BASE,
  rawPort = process.env.MODUHELM_PORT,
  defaultPort = coreDev ? 19892 : 17846,
) {
  if (rawBase !== undefined && rawBase !== '') {
    let url
    try {
      url = new URL(String(rawBase))
    } catch {
      throw Error('MODUHELM_BASE 必须是有效的本机回环 HTTP 地址')
    }
    const host = url.hostname.toLowerCase()
    if (
      url.protocol !== 'http:' ||
      url.username ||
      url.password ||
      !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host) ||
      (url.pathname && url.pathname !== '/') ||
      url.search ||
      url.hash
    ) {
      throw Error('MODUHELM_BASE 仅允许本机回环地址 (127.0.0.1 / localhost / [::1])')
    }
    const port = Number(url.port)
    if (!url.port || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw Error('MODUHELM_BASE 必须指定有效端口 (1-65535)')
    }
    return url.origin
  }
  const port = Number(rawPort || defaultPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('MODUHELM_PORT 必须是有效端口 (1-65535)')
  }
  return 'http://127.0.0.1:' + port
}
const address = resolveAddress()
const tokenPath = () => path.join(home, 'token')
const token = () => fs.readFileSync(tokenPath(), 'utf8').trim()
let verifiedAddress = ''
async function verifyPeer(target = address) {
  const port = new URL(target).port
  const rootRes = await fetch(target + '/', {
    redirect: 'error',
    signal: AbortSignal.timeout(1200),
  })
  if (!rootRes.ok || !/<title>ModuHelm 万象坞<\/title>/.test(await rootRes.text())) {
    throw Error('服务端口被占用')
  }
  if (process.platform === 'win32') {
    try {
      await management(port)
    } catch {
      throw Error('服务端口被占用（未通过本机 ModuHelm 身份校验）')
    }
  }
  verifiedAddress = target
}
async function alive() {
  const hasToken = fs.existsSync(tokenPath())
  try {
    await verifyPeer(address)
    if (!hasToken) {
      throw Error('服务端口被另一 ModuHelm 实例占用或令牌不匹配')
    }
    const statusRes = await fetch(address + '/api/status', {
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token() },
      signal: AbortSignal.timeout(1200),
    })
    if (statusRes.ok) {
      const body = await statusRes.json().catch(() => null)
      if (
        body &&
        typeof body === 'object' &&
        typeof body.revision === 'number' &&
        (typeof body.instance === 'string' || typeof body.ui === 'boolean')
      ) {
        return true
      }
      throw Error('服务端口被占用')
    }
    if (statusRes.status === 401) {
      throw Error('服务端口被另一 ModuHelm 实例占用或令牌不匹配')
    }
    throw Error('服务端口被占用')
  } catch (e) {
    if (e.cause?.code === 'ECONNREFUSED') {
      verifiedAddress = ''
      return false
    }
    throw e
  }
}
async function ensure() {
  if (await alive()) return
  const exe = [
    coreDev ? 'ModuHelm-core.exe' : 'ModuHelm.exe',
    'target/debug/moduhelm.exe',
    'target/release/moduhelm.exe',
  ]
    .map((f) => path.resolve(__dirname, f))
    .find((f) => fs.existsSync(f))
  if (!exe) throw Error('请将 agent.cjs 放在 ModuHelm.exe 旁边')
  const proc = spawn(exe, ['--background'], {
    env: { ...process.env, MODUHELM_HOME: home, MODUHELM_PORT: new URL(address).port },
    windowsHide: true,
    detached: true,
    stdio: 'ignore',
  })
  proc.unref()
  for (let i = 0; i < 60; i++) {
    await sleep(250)
    if (await alive()) return
  }
  throw Error('核心启动失败，请查看 ' + home)
}
async function management(port) {
  const pipe = '\\\\.\\pipe\\ModuHelm-admin-' + port
  const key = (await fs.promises.readFile(pipe, 'utf8')).trim()
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('无效的本机管理授权')
  return key
}
async function call(route, body, managed = false) {
  if (!/^\/(api|v1)\/[a-zA-Z0-9/_-]+(?:\?[^#\s]*)?$/.test(route))
    throw Error('请输入 /api/ 或 /v1/ 路径')
  const port = new URL(address).port
  const adminKey = managed ? await management(port) : null
  if (verifiedAddress !== address) {
    await verifyPeer(address)
  }
  const r = await fetch(address + route, {
    redirect: 'error',
    headers: {
      ...(adminKey ? { 'X-ModuHelm-Management': adminKey } : {}),
      Authorization: 'Bearer ' + token(),
      'Content-Type': 'application/json',
    },
    ...(body === undefined
      ? {}
      : { method: 'POST', body: JSON.stringify(body) }),
  })
  const value = await r.json()
  if (!r.ok) throw Error(JSON.stringify(value))
  return value
}
// Only named operations can acquire a pipe credential. No caller-supplied URL.
const pluginTools = {
  plugin_schema: ['schema', 'Read plugin schemas or a design topic.', {topic:{type:'string'}}, []],
  plugin_validate: ['validate','Validate a static plugin bundle.',{bundle:{type:'object'}},['bundle']],
  plugin_preview: ['preview','Inspect permissions and review the package digest.',{bundle:{type:'object'}},['bundle']],
  plugin_propose: ['propose','Queue reviewed bytes for a human decision in the desktop. Does not install.',{bundle:{type:'object'},digest:{type:'string'}},['bundle','digest']],
}
async function pluginAction(name,args) {
  if (!Object.hasOwn(pluginTools,name)) throw Error('未知插件操作')
  const [op,,fields,required]=pluginTools[name]
  if (!args || typeof args!=='object' || Array.isArray(args) || Object.keys(args).some(k=>!Object.hasOwn(fields,k)) ||
      required.some(k=>!Object.hasOwn(args,k))) throw Error('需要 '+Object.keys(fields).join(', '))
  return call('/api/plugin-dev/'+op,args,true)
}
const capActions=require('./SDK/schema/capability-actions.v1.json')
async function capabilityAction(name,body={},mcp=false){
  if(name==='workbench')return call('/api/workbench',body,true)
  const action=capActions.find(x=>x.name===name&&(!mcp||x.mcp))
  if(!action||!/^capability_(list|resolve|invoke|job|cancel|read|register|disable|delete)$/.test(name))throw Error('Unknown capability action')
  return call('/api/capability/'+name.slice(11),body,true)
}
const tools = [
  ...capActions.filter(x=>x.mcp).map(x=>[x.name,x.description,{body:{type:'object'}},x.name==='capability_list'?[]:['body']]),
  ...Object.entries(pluginTools).map(([name,[,description,fields,required]])=>[name,description,fields,required]),
  [
    'state',
    'List registered models, voices, configuration and free GPU memory. Models with cloud=true send data to a provider and may incur charges. Choose one only with user approval.',
    {},
    [],
  ],
  [
    'submit',
    'Submit an asynchronous job. Supply job.kind, model ID from state and relevant fields. For chat supply messages. For synth supply voice and text. For asr supply absolute file. For design supply name, text and description.',
    {
      job: {
        type: 'object',
        properties: {
          kind: {
            enum: [
              'load',
              'chat',
              'synth',
              'design',
              'asr',
              'benchmark',
              'reference',
            ],
          },
          model: { type: 'string' },
          policy: { enum: ['ask', 'queue', 'force'] },
        },
        required: ['kind'],
        additionalProperties: true,
      },
    },
    ['job'],
  ],
  [
    'get',
    'Read a job and its output files by ID.',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'cancel',
    'Cancel a queued or running job.',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'retry',
    'Resume an interrupted job. Keep the same model.',
    { id: { type: 'string' }, policy: { enum: ['ask', 'queue', 'force'] } },
    ['id'],
  ],
  [
    'unload',
    'Unload a managed model by ID.',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'harness_start',
    'Start a persistent Harness run. body: {session, model, mode:agent|preset, prompt|messages, permission:{mode:read|directory|custom|full}, preset, ...}. Returns run.id; poll harness_get or harness_events.',
    { body: { type: 'object', properties:{mode:{enum:['agent','preset']},permission:{type:'object',properties:{mode:{enum:['read','directory','custom','full']}}}}, additionalProperties: true } },
    ['body'],
  ],
  [
    'harness_get',
    'Read a Harness run, including state, steps, pending approval and inbox.',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'harness_events',
    'Read ordered Harness events after a sequence number.',
    { id: { type: 'string' }, after: { type: 'number' } },
    ['id'],
  ],
  [
    'harness_stop',
    'Cancel a Harness run (preserves partial output and pauses remaining inbox).',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'harness_resume',
    'Resume a paused or interrupted Harness run. Set confirm_unknown:true only after verifying unknown side effects.',
    { id: { type: 'string' }, confirm_unknown: { type: 'boolean' } },
    ['id'],
  ],
  [
    'harness_approve',
    'Resolve a pending Harness approval. Terminal escalation, external tools and cross-workspace history accept allow_once or deny only. Use allow_session only for eligible file or directory scopes. A denial can include a note.',
    { id: { type: 'string' }, decision: { enum: ['allow_once', 'allow_session', 'deny'] }, note: {type:'string'} },
    ['id', 'decision'],
  ],
  [
    'harness_inbox',
    'Run intervention by run id: action queue|steer adds text; action edit|move|remove manages a pending inbox item.',
    {
      id: { type: 'string' },
      action: { enum: ['queue', 'steer', 'edit', 'move', 'remove'] },
      text: { type: 'string' },
      itemId: { type: 'string' },
      direction: { enum: ['up', 'down'] },
    },
    ['id', 'action'],
  ],
].map(([name, description, properties, required]) => ({
  name,
  description,
  inputSchema: {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  },
}))
async function invoke(name, args) {
  if(name==='workbench'||name.startsWith('capability_'))return capabilityAction(name,args.body,true)
  if (Object.hasOwn(pluginTools,name)) return pluginAction(name,args)
  const { id, job, policy } = args
  if (!['state', 'submit', 'harness_start'].includes(name) && !/^[a-z0-9-]+$/i.test(id || ''))
    throw Error('无效 ID')
  switch (name) {
    case 'state':
      return call('/api/state')
    case 'submit':
      return call('/api/jobs', job)
    case 'get':
      return call('/api/jobs/' + id)
    case 'cancel':
    case 'retry':
      return call('/api/jobs/' + id + '/' + name, { policy })
    case 'unload':
      return call('/api/unload', { id }, true)
    case 'harness_start':
      return call('/api/harness/runs', args.body || {}, true)
    case 'harness_get':
      return call('/api/harness/runs/' + id)
    case 'harness_events':
      return call('/api/harness/runs/' + id + '/events' + (args.after != null ? '?after=' + Number(args.after) : ''))
    case 'harness_stop':
      return call('/api/harness/runs/' + id + '/cancel', {}, true)
    case 'harness_resume':
      return call('/api/harness/runs/' + id + '/resume', { confirm_unknown: args.confirm_unknown === true }, true)
    case 'harness_approve':
      return call('/api/harness/approvals/' + id, { decision: args.decision, ...(args.decision==='deny'&&args.note?{note:args.note}:{}) }, true)
    case 'harness_inbox':
      if (args.action === 'queue' || args.action === 'steer')
        return call('/api/harness/runs/' + id + '/messages', { kind: args.action, text: args.text || '' }, true)
      return call('/api/harness/runs/' + id + '/inbox', { action: args.action, itemId: args.itemId, text: args.text, direction: args.direction }, true)
    default:
      throw Error('未知工具')
  }
}
async function serve() {
  for await (const line of require('node:readline').createInterface({
    input: process.stdin,
  })) {
    let request
    try {
      request = JSON.parse(line)
      const { id, method, params } = request
      if (id === undefined) continue
      let result
      if (method === 'initialize')
        result = {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'moduhelm', version: '0.6.1' },
        }
      else if (method === 'ping') result = {}
      else if (method === 'tools/list') result = { tools }
      else if (method === 'tools/call') {
        try {
          await ensure()
          const v = await invoke(params.name, params.arguments || {})
          result = { content: [{ type: 'text', text: JSON.stringify(v) }] }
        } catch (e) {
          result = {
            content: [{ type: 'text', text: e.message }],
            isError: true,
          }
        }
      } else {
        console.log(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: 'Method not found' },
          }),
        )
        continue
      }
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
    } catch (e) {
      console.log(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request?.id ?? null,
          error: { code: -32600, message: e.message },
        }),
      )
    }
  }
}
async function main() {
  const [verb = 'help', arg, extra] = process.argv.slice(2)
  if (verb === 'mcp') return serve()
  if (verb === 'help')
    return console.log(
      'node agent.cjs workbench <body.json> | capability_list | capability_<action> [body.json] | state | providers [body.json] | engines [body.json] | models <body.json> | settings <body.json> | plugins <body.json> | recovery <body.json> | show | exit | submit <job.json> | get <id> | cancel <id> | retry <id> [queue|force] | unload <id> | plugin_schema [topic.json] | plugin_validate|plugin_preview|plugin_propose <body.json> | request /api/path [body.json] | mcp (includes harness_start/get/events/stop/resume/approve/inbox)',
    )
  const read = (f) =>
    JSON.parse(
      fs.readFileSync(f === '-' ? 0 : f, 'utf8').replace(/^\uFEFF/, ''),
    )
  await ensure()
  if(verb==='capability_register'||(verb==='request'&&arg==='/api/capability/register'))
    console.error('trustNative · 无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）')
  if(verb==='request'&&arg==='/api/harness/providers'&&extra){
    const body=read(extra)
    if(body.action==='register')console.error('trustNative · 无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）')
    return console.log(JSON.stringify(await call(arg,body),null,2))
  }
  if(verb==='workbench'||verb.startsWith('capability_'))return console.log(JSON.stringify(await capabilityAction(verb,arg?read(arg):{}),null,2))
  if (Object.hasOwn(pluginTools,verb))
    return console.log(JSON.stringify(await pluginAction(verb,arg ? read(arg) : {}),null,2))
  if (verb === 'harness_start') return console.log(JSON.stringify(await invoke(verb,{body:read(arg)}),null,2))
  if (verb === 'providers')
    return console.log(JSON.stringify(arg ? await call('/api/providers', read(arg), true) : await call('/api/providers'), null, 2))
  if (verb === 'engines')
    return console.log(JSON.stringify(arg ? await call('/api/engines', read(arg), true) : await call('/api/engines'), null, 2))
  if (verb === 'models')
    return console.log(JSON.stringify(await call('/api/models', read(arg), true), null, 2))
  if (verb === 'settings')
    return console.log(JSON.stringify(await call('/api/settings', read(arg), true), null, 2))
  if (verb === 'plugins')
    return console.log(JSON.stringify(await call('/api/plugins', read(arg), true), null, 2))
  if (verb === 'recovery')
    return console.log(JSON.stringify(await call('/api/recovery', read(arg), true), null, 2))
  if (verb === 'show')
    return console.log(JSON.stringify(await call('/api/show', {}), null, 2))
  if (verb === 'exit')
    return console.log(JSON.stringify(await call('/api/exit', {}, true), null, 2))
  const v =
    verb === 'request'
      ? await call(arg, extra ? read(extra) : undefined)
      : await invoke(
          verb,
          verb === 'submit' ? { job: read(arg) } : { id: arg, policy: extra },
        )
  console.log(JSON.stringify(v, null, 2))
}
module.exports = { pluginAction, capabilityAction, management, resolveAddress, verifyPeer }
if (require.main === module) main().catch((err) => {
  console.error(JSON.stringify({ error: err.message }))
  process.exitCode = 1
})
