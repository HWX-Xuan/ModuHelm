import React, { useState, useEffect, useRef } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowUp,
  ChevronRight,
  Copy,
  Plus,
  Square,
  SlidersHorizontal,
  AudioLines,
  FileAudio2,
  Trash2,
  Check,
  Play,
  Mic,
  RotateCcw,
} from 'lucide-react'
import {
  Row,
  api,
  Player,
  JobStatus,
  Outputs,
  PathField,
  active,
  usePref,
  types,
  state,
  notify,
  Mark,
} from './shared'

export function Settings({
  data,
  refresh,
}: {
  data: Row
  refresh: () => unknown
}) {
  const [c, set] = useState<Row>({
    policy: data.config?.policy || 'ask',
    reserve: data.config?.reserve ?? 384,
  })
  const [editing, setEditing] = useState<Row | null>(null)
  const [cands, setCands] = useState<Row[] | null>(null)
  const [pendingEngine, setPendingEngine] = useState('')
  const [hiddenEngines, setHiddenEngines] = useState<Row>({})
  const engines: Row[] = data.engines || []
  const visibleEngines = engines.filter((e: Row) => !hiddenEngines[e.id])
  useEffect(() => {
    const ids = Object.keys(hiddenEngines)
    if (ids.length && ids.every((id) => !engines.some((e: Row) => e.id === id))) setHiddenEngines({})
  }, [engines])
  const isRegistered = (c: Row) =>
    visibleEngines.some(
      (e: Row) =>
        e.adapter === c.adapter &&
        ((!!c.exe && e.exe === c.exe) ||
          (!c.exe && !!c.path && e.path === c.path && (!e.python || !c.python || e.python === c.python))),
    )
  const saveEngine = async () => {
    if (!editing) return
    try {
      const body: Row = { name: editing.name, adapter: editing.adapter }
      if (editing.id) body.id = editing.id
      for (const k of ['exe', 'path', 'python']) if (editing[k]) body[k] = editing[k]
      await api('engines', body)
      setEditing(null)
      refresh()
      notify('引擎已保存')
    } catch (e: any) {
      notify(e.message || String(e))
    }
  }
  const removeEngine = async (e: Row) => {
    if (pendingEngine) return
    setPendingEngine(e.id)
    notify('正在移除引擎登记…')
    try {
      const r = await api('engines/forget', { id: e.id })
      setHiddenEngines((old: Row) => ({ ...old, [e.id]: true }))
      if (editing?.id === e.id) setEditing(null)
      setPendingEngine('')
      notify(
        r.modelsCleared
          ? '引擎已移除登记；' + r.modelsCleared + ' 个模型需重新选择引擎'
          : '引擎已移除登记',
      )
      Promise.resolve(refresh()).catch((err: any) => notify(err?.message || String(err)))
    } catch (err: any) {
      setPendingEngine('')
      notify(err.message || String(err))
    }
  }
  const scan = async () => {
    try {
      setCands((await api('engines')).candidates || [])
    } catch (e: any) {
      notify(e.message || String(e))
    }
  }
  return (
    <div className="columns">
      <div className="box form">
        <h2>引擎</h2>
        <p>
          引擎是可执行程序或本地环境的配置；模型是文件、目录或本机 HTTP 服务。同一引擎可服务多个模型，一个模型也可选择多个兼容引擎。
        </p>
        {!engines.length && (
          <p className="muted">
            还没有登记引擎。可以扫描本机候选，或手动添加 llama-server / Python 环境。
          </p>
        )}
        {visibleEngines.map((e: Row) => (
          <div key={e.id} className="status" style={{ marginBottom: 10 }}>
            <div className="line">
              <b>{e.name}</b>
              <small>
                {e.adapter} · {e.kind} · {e.available ? '路径可用' : '路径不可用'}
              </small>
            </div>
            <small>
              {e.exe || e.path || ''}
              {e.python ? ' · Python ' + e.python : ''}
            </small>
            <div className="row">
              <button disabled={!!pendingEngine} onClick={() => setEditing({ ...e })}>编辑</button>
              <button disabled={!!pendingEngine} aria-busy={pendingEngine === e.id} onClick={() => removeEngine(e)}>
                {pendingEngine === e.id ? '正在移除…' : '移除登记'}
              </button>
            </div>
          </div>
        ))}
        <div className="row wrap">
          <button
            onClick={() =>
              setEditing({ name: '', adapter: 'llama.cpp', exe: '', path: '', python: '' })
            }
          >
            添加引擎
          </button>
          <button onClick={scan}>扫描本机候选</button>
        </div>
        {cands && (
          <div style={{ marginTop: 12 }}>
            <h3>本机候选</h3>
            {cands.length ? (
              cands.map((e: Row) => {
                const reg = isRegistered(e)
                return (
                <div key={e.key} className="status" style={{ marginBottom: 8 }}>
                  <div className="line">
                    <b>{e.name}</b>
                    <small>
                      {e.available ? '路径存在' : '路径缺失'} · {e.source}
                      {reg ? ' · 已登记' : ' · 扫描候选（未登记）'}
                    </small>
                  </div>
                  <small>
                    {e.exe || e.path}
                    {e.python ? ' · ' + e.python : ''}
                  </small>
                  {!reg && (
                    <button
                      onClick={async () => {
                        try {
                          await api('engines', {
                            name: e.name,
                            adapter: e.adapter,
                            exe: e.exe || '',
                            path: e.path || '',
                            python: e.python || '',
                          })
                          Promise.resolve(refresh()).catch(() => {})
                          notify('已选用并保存引擎')
                        } catch (err: any) {
                          notify(err.message || String(err))
                        }
                      }}
                    >
                      选用并保存
                    </button>
                  )}
                </div>
                )
              })
            ) : (
              <p className="muted">未发现候选。可手动添加引擎并填写路径。</p>
            )}
            <small>只读取已知目录，不执行未知程序、不联网、不扫描整个磁盘。</small>
          </div>
        )}
        {editing && (
          <div style={{ marginTop: 14 }}>
            <h3>{editing.id ? '编辑引擎' : '添加引擎'}</h3>
            <label>
              名称
              <input
                value={editing.name || ''}
                onChange={(ev) => setEditing({ ...editing, name: ev.target.value })}
              />
            </label>
            <label>
              适配器类型
              <input
                list="engineAdapters"
                value={editing.adapter || ''}
                onChange={(ev) => setEditing({ ...editing, adapter: ev.target.value })}
              />
              <datalist id="engineAdapters">
                <option value="llama.cpp" />
                <option value="kintsugi" />
                <option value="voxcpm" />
                <option value="qwen3tts" />
                <option value="qwen3asr" />
                <option value="openai-http" />
              </datalist>
            </label>
            <label>
              引擎可执行文件 / 启动脚本
              <PathField
                value={editing.exe || ''}
                change={(v) => setEditing({ ...editing, exe: v })}
              />
            </label>
            <label>
              工作目录或语音环境根目录
              <PathField
                folder
                value={editing.path || ''}
                change={(v) => setEditing({ ...editing, path: v })}
              />
            </label>
            <label>
              Python 环境可执行文件（语音引擎）
              <PathField
                value={editing.python || ''}
                change={(v) => setEditing({ ...editing, python: v })}
              />
            </label>
            <small>
              保存后到模型坞 → 编辑模型信息选择此引擎。未知适配器会标记为未知/不支持，不会当作对话引擎。
            </small>
            <div className="row">
              <button className="primary" onClick={saveEngine}>
                <Check />
                保存引擎
              </button>
              <button onClick={() => setEditing(null)}>取消</button>
            </div>
          </div>
        )}
        <h2>资源调度</h2>
        <label>
          显存不足时
          <select
            value={c.policy}
            onChange={(e) => set({ ...c, policy: e.target.value })}
          >
            <option value="ask">提示并让我选择</option>
            <option value="queue">自动排队等待</option>
            <option value="force">忽略警告继续加载</option>
          </select>
        </label>
        <label>
          预留显存（MiB）
          <input
            type="number"
            min="0"
            value={c.reserve}
            onChange={(e) => set({ ...c, reserve: Math.max(0, +e.target.value) })}
          />
        </label>
        <h2>语音模型驻留</h2>
        <label>
          全局驻留策略
          <select
            value={c.voicePolicy || 'auto'}
            onChange={(e) => set({ ...c, voicePolicy: e.target.value })}
          >
            <option value="auto">自动（显式加载常驻；任务唤起空闲后释放）</option>
            <option value="always">始终驻留（手动卸载或退出才释放）</option>
            <option value="idle">空闲后卸载</option>
            <option value="task">任务结束后卸载</option>
          </select>
        </label>
        <label>
          空闲释放时间（分钟）
          <input
            type="number"
            min="0"
            max="1440"
            step="0.5"
            value={c.voiceIdleMinutes ?? 5}
            onChange={(e) => set({ ...c, voiceIdleMinutes: Math.max(0, +e.target.value) })}
          />
        </label>
        <label>
          语音加载/请求超时（秒）
          <input
            type="number"
            min="0.1"
            max="3600"
            value={c.voiceTimeoutSeconds ?? 120}
            onChange={(e) => set({ ...c, voiceTimeoutSeconds: Math.max(0.1, +e.target.value) })}
          />
        </label>
        <small>
          语音默认：显式加载后常驻，任务自动唤起的实例空闲 5 分钟后释放；模型坞右键可逐模型覆盖策略或锁定常驻。锁定模型不会自动卸载，聊天模型保持原策略。
        </small>
        <button
          className="primary"
          onClick={async () => {
            try {
              await api('settings', {
                policy: c.policy,
                reserve: Math.max(0, +c.reserve),
                voicePolicy: c.voicePolicy || 'auto',
                voiceIdleMinutes: Math.max(0, +(c.voiceIdleMinutes ?? 5)),
                voiceTimeoutSeconds: Math.max(0.1, +(c.voiceTimeoutSeconds ?? 120)),
              })
              refresh()
              notify('设置已保存')
            } catch (e: any) {
              notify(e.message || String(e))
            }
          }}
        >
          <Check />
          保存设置
        </button>
      </div>
      <div className="box form">
        <h2>本地 API</h2>
        <p>
          只监听本机，使用 Bearer 令牌。令牌保存在数据目录下的 token
          文件中，请勿分享。
        </p>
        <code>{location.origin}/v1</code>
        <small>能力查询</small>
        <code>GET /api/capabilities</code>
        <small>模型与引擎的关联在模型坞 → 编辑模型信息中选择，可指定一个默认引擎和多个兼容引擎。</small>
        <small>数据目录</small>
        <code>{data.root}</code>
        <small>ModuHelm · v{data.version} · MIT</small>
      </div>
    </div>
  )
}

export function Tasks({
  jobs,
  models,
  bench = false,
  start,
}: {
  jobs: Row[]
  models: Row[]
  bench?: boolean
  start: (r: Row) => void
}) {
  const [filter, set] = useState('')
  const items = jobs.filter(
    (j) =>
      (!bench || j.input.kind === 'benchmark') &&
      (!filter || (filter === 'active' ? active(j) : j.state === filter)),
  )
  return (
    <div className="stack">
      {bench && (
        <div className="box form">
          <h2>文字生成基准测试</h2>
          <p>
            以固定提示测量首字延迟及生成速度，最多生成 128 个
            token。没有引擎计数时显示字数速度。测试会按需加载指定模型。
          </p>
          <div className="row wrap">
            {models
              .filter((m) => m.kind === 'chat')
              .map((m) => (
                <button
                  key={m.id}
                  onClick={() => start({ kind: 'benchmark', model: m.id })}
                >
                  <Play />
                  {m.name}
                </button>
              ))}
          </div>
        </div>
      )}
      <div className="tabs">
        {[
          ['', '全部'],
          ['active', '进行中'],
          ['done', '已完成'],
          ['failed', '失败'],
        ].map(([id, label]) => (
          <button
            key={id}
            className={filter === id ? 'selected' : ''}
            onClick={() => set(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {!items.length && (
        <div className="box empty">暂无{bench ? '测试记录' : '匹配的任务'}</div>
      )}
      {items.map((j) => (
        <article className="box form" key={j.id}>
          <div className="line">
            <div className="row">
              <Mark id={j.input.model} />
              <div>
                <h3>
                  {types[j.input.kind]} ·{' '}
                  {models.find((m) => m.id === j.input.model)?.name ||
                    j.input.name}
                </h3>
                <small>{new Date(j.created).toLocaleString()}</small>
              </div>
            </div>
          </div>
          <JobStatus job={j} />
          <Outputs job={j} />
          {j.input.kind === 'asr' && <p>{j.result?.text}</p>}
          <details>
            <summary>任务详情</summary>
            <pre>{JSON.stringify(j, null, 2)}</pre>
            <button
              onClick={() =>
                navigator.clipboard
                  .writeText(JSON.stringify(j, null, 2))
                  .then(() => notify('已复制'))
              }
            >
              <Copy />
              复制详情
            </button>
          </details>
        </article>
      ))}
    </div>
  )
}

export interface PageProps {
  data: Row
  jobs: Row[]
  model: string
  choose: (v: string) => void
  start: (v: Row) => void
  go: (p: string) => void
}
export function Chat({
  data,
  jobs,
  model,
  choose,
  start,
  slot = '',
}: PageProps & { slot?: string }) {
  const [session, setSession] = usePref(slot + 'chatSession', '')
  const [draft, setDraft] = usePref(slot + 'chatDraft', '')
  const [show, toggle] = useState(false)
  const [search, find] = useState('')
  const [system, sys] = usePref(slot + 'system', '')
  const [temp, change] = usePref(slot + 'temp', 0.7)
  const [max, limit] = usePref(slot + 'max', 2048)
  const [think, thinking] = usePref(slot + 'think', false)
  const [file, pic] = useState('')
  const chat = jobs.filter((j) => j.input.kind === 'chat')
  const list = chat.filter(
    (j, i) =>
      j.input.session &&
      chat.findIndex((o) => o.input.session === j.input.session) === i,
  )
  const j = list.find((x) => x.input.session === session)
  const busy = j && active(j)
  const out = j?.result || j?.partial
  const rows: Row[] = (j?.input.messages || []).filter(
    (m: Row) => m.role !== 'system',
  )
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [j?.id, out?.text, out?.reasoning])
  function send(retry = false) {
    if (busy || (!draft.trim() && !retry) || !model) return
    const msg = file
      ? [
          { type: 'text', text: draft },
          { type: 'image_url', image_url: { url: file } },
        ]
      : draft
    const messages = [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...rows,
    ]
    if (!retry) {
      if (out?.text) messages.push({ role: 'assistant', content: out.text })
      messages.push({ role: 'user', content: msg })
    }
    const id = session || crypto.randomUUID()
    setSession(id)
    start({
      model,
      kind: 'chat',
      messages,
      temperature: temp,
      max_tokens: max,
      session: id,
      title: j?.input.title || draft.slice(0, 40),
      ...(think &&
      ['llama.cpp', 'kintsugi'].includes(
        (data.engines || []).find(
          (e: Row) =>
            e.id === data.models.find((x: Row) => x.id === model)?.engineId,
        )?.adapter,
      )
        ? { chat_template_kwargs: { enable_thinking: true } }
        : {}),
    })
  }
  const previous = useRef(j?.id)
  useEffect(() => {
    if (j?.id && previous.current !== j.id) {
      setDraft('')
      pic('')
    }
    previous.current = j?.id
  }, [j?.id])
  const render = (m: Row, i: number) => (
    <div key={i} className={'message ' + m.role}>
      <b>
        {m.role === 'user'
          ? '你'
          : data.models.find((x: Row) => x.id === j?.input.model)?.name ||
            '助手'}
      </b>
      {Array.isArray(m.content) ? (
        m.content.map((x: Row, n: number) =>
          x.type === 'text' ? (
            <p key={n}>{x.text}</p>
          ) : (
            <img key={n} src={x.image_url.url} />
          ),
        )
      ) : (
        <Markdown
          remarkPlugins={[remarkGfm]}
          components={{
            img: () => null,
            a: ({ children }) => <span>{children}</span>,
          }}
        >
          {m.content || ''}
        </Markdown>
      )}
    </div>
  )
  return (
    <section className="chatbox">
      <aside className="history">
        <button
          onClick={() => {
            setSession('')
            setDraft('')
            pic('')
          }}
        >
          <Plus />
          新建对话
        </button>
        <input
          placeholder="搜索会话"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {list
          .filter((x) => x.input.title?.includes(search))
          .map((x) => (
            <button
              key={x.id}
              className={session === x.input.session ? 'selected' : ''}
              onClick={() => {
                setSession(x.input.session)
                choose(x.input.model)
              }}
            >
              {x.input.title}
            </button>
          ))}
      </aside>
      <div className="conversation">
        <div className="line">
          <select value={model} onChange={(e) => choose(e.target.value)}>
            {data.models
              .filter((m: Row) => m.kind === 'chat')
              .map((m: Row) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
          <button
            className="icon"
            title="生成参数"
            onClick={() => toggle(!show)}
          >
            <SlidersHorizontal />
          </button>
        </div>
        <select
          className="quickHistory"
          aria-label="选择会话"
          value={session}
          onChange={(e) => {
            setSession(e.target.value)
            setDraft('')
            pic('')
          }}
        >
          <option value="">＋ 新建对话</option>
          {list.map((x) => (
            <option key={x.id} value={x.input.session}>
              {x.input.title}
            </option>
          ))}
        </select>
        {show && (
          <div className="form compact">
            <input
              placeholder="系统提示词"
              value={system}
              onChange={(e) => sys(e.target.value)}
            />
            <div className="row">
              <label>
                温度
                <input
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  value={temp}
                  onChange={(e) => change(+e.target.value)}
                />
              </label>
              <label>
                回复上限
                <input
                  type="number"
                  value={max}
                  onChange={(e) => limit(+e.target.value)}
                />
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={think}
                  onChange={(e) => thinking(e.target.checked)}
                />
                本地模型思考
              </label>
            </div>
          </div>
        )}
        <div className="messages" ref={ref}>
          {!j && (
            <div className="empty">
              <Mark id={model} />
              <h2>开始一段新对话</h2>
              <p>发送时将按需加载模型</p>
            </div>
          )}
          {rows.map(render)}
          {out?.reasoning && (
            <details>
              <summary>思考过程</summary>
              <pre>{out.reasoning}</pre>
            </details>
          )}
          {out?.text && render({ role: 'assistant', content: out.text }, -1)}
          {j && <JobStatus job={j} />}
          {j && !busy && (
            <div className="row">
              <button className="flat" onClick={() => send(true)}>
                <RotateCcw />
                重新生成
              </button>
              {out?.text && (
                <button
                  className="flat"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(out.text)
                      .then(() => notify('已复制'))
                  }
                >
                  <Copy />
                  复制
                </button>
              )}
            </div>
          )}
        </div>
        <div className="compose">
          {file && <button onClick={() => pic('')}>移除图片 ×</button>}
          <textarea
            value={draft}
            placeholder="输入消息，Shift + Enter 换行"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault()
                send()
              }
            }}
          />
          <div className="line">
            <label className="attach">
              <Plus size={15} />
              图片
              <input
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  let f = e.target.files?.[0]
                  if (!f) return
                  if (f.size > 6e6) return notify('请选择小于 6 MB 的图片')
                  const r = new FileReader()
                  r.onload = () => pic(String(r.result))
                  r.readAsDataURL(f)
                }}
              />
            </label>
            {busy ? (
              <button onClick={() => api('jobs/' + j.id + '/cancel', {})}>
                <Square />
              </button>
            ) : (
              <button
                className="primary"
                aria-label="发送"
                disabled={!draft.trim() || !model}
                onClick={() => send()}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

export function Studio({
  data,
  jobs,
  model,
  choose,
  start,
  go,
  page,
}: { page: string } & PageProps) {
  const [lines, update] = usePref('lines', [{ voice: '', text: '' }])
  const [design, mode] = useState(true)
  const [name, n] = useState(''),
    [description, d] = useState(''),
    [text, t] = useState('')
  const [file, setFile] = useState('')
  const [music, bg] = usePref('music', '')
  const [gap, g] = usePref('gap', 350),
    [format, f] = usePref('format', 'wav'),
    [volume, vol] = usePref('volume', 0.14)
  const [seed, seedSet] = usePref('seed', 1234)
  const [listen, play] = useState('')
  const voices: Row[] = data.voices
  const type =
    page === 'asr'
      ? 'asr'
      : page === 'voices'
        ? design
          ? 'design'
          : 'reference'
        : 'synth'
  const j = jobs.find((j) => j.input.kind === type)
  const qa = j && jobs.find((x) => x.input.checkJob === j.id)
  const role = (row: Row) => row.voice || voices[0]?.id
  const ready =
    type === 'asr'
      ? file
      : type === 'synth'
        ? voices.length && lines.every((r) => r.text.trim())
        : name.trim() && text.trim() && (design ? description.trim() : file)
  const send = () =>
    start({
      kind: type,
      model,
      ...(type === 'synth'
        ? {
            music,
            volume,
            format,
            seed,
            gap,
            lines: lines.map((x) => ({ ...x, voice: role(x) })),
          }
        : type === 'asr'
          ? { file }
          : { file, description, name, text, seed }),
    })
  const edit = (i: number, field: string, v: string) =>
    update(lines.map((r, k) => (i === k ? { ...r, [field]: v } : r)))
  return (
    <div className="columns">
      <div className="box form">
        {page === 'voices' && (
          <>
            <div className="tabs">
              <button
                className={design ? 'selected' : ''}
                onClick={() => mode(true)}
              >
                文字设计
              </button>
              <button
                className={!design ? 'selected' : ''}
                onClick={() => mode(false)}
              >
                导入参考音频
              </button>
            </div>
            <label>
              音色名称
              <input value={name} onChange={(e) => n(e.target.value)} />
            </label>
            {design ? (
              <label>
                声音描述
                <textarea
                  value={description}
                  placeholder="如，温暖沉稳的女声，语速适中"
                  onChange={(e) => d(e.target.value)}
                />
              </label>
            ) : (
              <PathField value={file} change={setFile} />
            )}
            <label>
              {design ? '试音句' : '参考音频原文'}
              <textarea value={text} onChange={(e) => t(e.target.value)} />
            </label>
          </>
        )}
        {type === 'asr' ? (
          <>
            <FileAudio2 size={32} />
            <h2>转写本地音视频</h2>
            <p>
              使用已登记的转写模型提取中文文本，并按约 25
              秒的音频片段生成粗略时间轴。
            </p>
            <label>
              转写引擎
              <select value={model} onChange={(e) => choose(e.target.value)}>
                {data.models
                  .filter((m: Row) => m.kind === 'asr')
                  .map((m: Row) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            {!data.models.some((m: Row) => m.kind === 'asr') && (
              <p className="muted">
                还没有转写模型：请到模型坞添加语音模型目录并选择转写引擎。
              </p>
            )}
            <PathField value={file} change={setFile} />
          </>
        ) : (
          type !== 'reference' && (
            <label>
              语音引擎
              <select value={model} onChange={(e) => choose(e.target.value)}>
                {data.models
                  .filter((m: Row) => m.kind === 'tts')
                  .map((m: Row) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
          )
        )}
        {type === 'synth' && (
          <>
            {voices.length === 0 && (
              <button onClick={() => go('voices')}>
                添加第一款音色
                <ChevronRight />
              </button>
            )}
            {lines.map((line, i) => (
              <div className="script" key={i}>
                <div className="row">
                  <select
                    aria-label="音色"
                    value={role(line) || ''}
                    onChange={(e) => edit(i, 'voice', e.target.value)}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  {lines.length > 1 && (
                    <button
                      className="icon"
                      onClick={() => update(lines.filter((_, k) => k !== i))}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
                <textarea
                  value={line.text}
                  placeholder="粘贴文案，按句子自动分段"
                  onChange={(e) => edit(i, 'text', e.target.value)}
                />
              </div>
            ))}
            <button onClick={() => update([...lines, { voice: '', text: '' }])}>
              <Plus />
              添加角色段落
            </button>
            <label className="attach">
              导入文案 · TXT / MD / SRT
              <input
                type="file"
                accept=".txt,.md,.srt"
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0]
                  if (!file) return
                  let text = await file.text()
                  if (file.name.toLowerCase().endsWith('.srt'))
                    text = text
                      .replace(/^\d+\s*\r?\n[\d:,\. ]+-->.*$/gm, '')
                      .trim()
                  update(
                    lines.length === 1 && !lines[0].text
                      ? [{ ...lines[0], text }]
                      : [...lines, { voice: '', text }],
                  )
                }}
              />
            </label>
            <label>
              背景音乐 · 可选
              <PathField value={music} change={bg} />
            </label>
            {music && (
              <label>
                背景音量 {Math.round(volume * 100)}%
                <input
                  type="range"
                  step="0.01"
                  min="0"
                  max="1"
                  value={volume}
                  onChange={(e) => vol(+e.target.value)}
                />
              </label>
            )}
            <div className="row">
              <label>
                段间停顿（毫秒）
                <input
                  type="number"
                  min="0"
                  max="5000"
                  value={gap}
                  onChange={(e) => g(+e.target.value)}
                />
              </label>
              <label>
                混音格式
                <select value={format} onChange={(e) => f(e.target.value)}>
                  <option value="wav">WAV · 24 bit</option>
                  <option value="flac">FLAC</option>
                  <option value="mp3">MP3</option>
                </select>
              </label>
            </div>
          </>
        )}
        {['synth', 'design'].includes(type) && (
          <details>
            <summary>高级参数</summary>
            <label>
              随机种子
              <input
                type="number"
                value={seed}
                onChange={(e) => seedSet(+e.target.value)}
              />
            </label>
          </details>
        )}
        <button className="primary" disabled={!ready} onClick={send}>
          <AudioLines />
          {type === 'reference' ? '保存音色' : '开始' + types[type]}
        </button>
      </div>
      <div className="stack">
        {j && (
          <div className="box form">
            <h3>最近一次{types[type]}</h3>
            <JobStatus job={j} />
            {j.result?.text && <p>{j.result.text}</p>}
            <Outputs job={j} />
          </div>
        )}
        {type === 'synth' && j?.result && (
          <div className="box form">
            <h3>人声回读</h3>
            <p>仅识别独立人声轨。识别结果供试听核对，不限制导出。</p>
            <button
              disabled={(!!qa && active(qa)) || !model}
              onClick={() =>
                start({ kind: 'asr', model, checkJob: j.id })
              }
            >
              用 ASR 核对人声
            </button>
            {qa && <JobStatus job={qa} />}
            {qa?.result && (
              <>
                <b>原文</b>
                <p>
                  {j.input.lines?.map((x: Row) => x.text).join(' ') ||
                    j.input.text}
                </p>
                <b>回读</b>
                <p>{qa.result.text}</p>
              </>
            )}
          </div>
        )}
        {type !== 'asr' && (
          <div className="box form">
            <h2>我的音色 · {voices.length}</h2>
            {voices.map((v) => (
              <div className="voice" key={v.id}>
                <div className="line">
                  <b>{v.name}</b>
                  <button
                    className="icon"
                    title="试听"
                    onClick={() => play(listen === v.id ? '' : v.id)}
                  >
                    <Play />
                  </button>
                </div>
                <small>
                  {v.engine} {v.legacy ? ' · 旧音色库' : ''}
                </small>
                {listen === v.id && <Player path={'voices/' + v.id} />}
              </div>
            ))}
          </div>
        )}
        {!j && (
          <div className="box empty">
            <Mic />
            <p>
              {type === 'asr'
                ? '识别后可导出 TXT 和 SRT'
                : '生成后在这里试听和导出'}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
