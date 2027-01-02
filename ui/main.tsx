import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Layers,
  MessageSquare,
  AudioLines,
  Mic2,
  FileAudio,
  SlidersHorizontal,
  Settings2,
  ListChecks,
  Activity,
  Plus,
  Search,
  LayoutGrid,
  Rows3,
  ArrowRight,
  Ellipsis,
  RefreshCw,
  Cpu,
  ChevronRight,
  AlertCircle,
  Power,
  Server,
  Clock,
  Play,
  Minus, Square, X, PanelLeft,
} from 'lucide-react'
import { Settings, Tasks, Studio, Chat } from './pages'
import {
  Row,
  api,
  Modal,
  Mark,
  active,
  usePref,
  gib,
  PathField,
  notify,
  JobStatus,
} from './shared'
import './style.css'
const nav: Row = {
  dock: ['模型坞', Layers],
  chat: ['聊天', MessageSquare],
  synth: ['配音', AudioLines],
  voices: ['音色库', Mic2],
  asr: ['语音转写', FileAudio],
  jobs: ['任务中心', ListChecks],
  bench: ['性能测试', Activity],
  settings: ['设置', Settings2],
}
const target: Row = { chat: 'chat', tts: 'synth', asr: 'asr' }
function Banner({ g }: { g: Row }) {
  const used = g?.total - g?.free
  return (
    <div className="banner">
      <svg className="mesh" preserveAspectRatio="none" viewBox="0 0 760 170">
        {Array.from({ length: 46 }, (_, i) => (
          <path
            key={i}
            d={
              'M0 ' +
              (56 + 2 * i) +
              ' C155 ' +
              (35 + 4 * i) +
              ',235 ' +
              (235 - i * 4) +
              ',385 ' +
              (100 - i * 1.3) +
              ' S540 ' +
              (10 + i * 4) +
              ',760 ' +
              (86 - i * 3)
            }
            fill="none"
            stroke="currentColor"
            strokeWidth=".85"
            opacity={0.24 + i * 0.007}
          />
        ))}
      </svg>
      <div className="gpu">
        <div className="row">
          <Cpu size={17} />
          {g?.name?.replace('NVIDIA GeForce ', '') || '未检测到 NVIDIA 显卡'}
        </div>
        <div className="memory">
          <b>{g?.total ? gib(used) : '—'}</b>
          <span> / {gib(g?.total)} GiB</span> 显存占用
        </div>
        <div className="meter">
          <i style={{ width: (g?.total ? (used / g.total) * 100 : 0) + '%' }} />
        </div>
      </div>
      <div className="stat">
        <small>可用显存</small>
        <strong>
          {gib(g?.free)} <em>GiB</em>
        </strong>
      </div>
      <div className="stat">
        <small>GPU 使用率</small>
        <strong>
          {g?.usage ?? '—'} <em>%</em>
        </strong>
      </div>
    </div>
  )
}
function App() {
  const initial = new URLSearchParams(location.search).get('page') || sessionStorage.getItem('studioPage') || 'dock'
  const [page, go] = useState(Object.prototype.hasOwnProperty.call(nav,initial)?initial:'dock'),
    [data, setData] = useState<Row>(),
    [jobs, setJobs] = useState<Row[]>([])
  const [message, tell] = useState(''),
    [modal, open] = useState(''),
    [pending, pend] = useState<Row>({})
  const [compact, fold] = usePref('compact', false),
    [grid, setGrid] = usePref('grid', true)
  const [search, find] = useState(''),
    [tab, filter] = useState('all')
  const [chat, chatSelect] = usePref('chatModel', ''),
    [tts, ttsSelect] = usePref('ttsModel', ''),
    [asr, asrSelect] = usePref('asrModel', '')
  const [newModel, setNew] = useState<Row>({
    kind: 'file',
    name: '',
    path: '',
    base: 'http://127.0.0.1:1234/v1',
    remote: '',
  })
  const [params, set] = useState<Row>({})
  const [current, select] = useState('')
  const [split, side] = usePref('split', '')
  const [second, chooseSecond] = usePref('secondModel', '')
  const [newEngine, setNewEngine] = useState('')
  const [error, fail] = useState('')
  const [pendingJobWrites, setPendingJobWrites] = useState(0)
  const tick = useRef(0)
  const loadSeq = useRef(0)
  const load = async () => {
    const seq = ++loadSeq.current
    let d = await api('state')
    if (seq !== loadSeq.current) return
    setData(d)
    setPendingJobWrites(Number(d.pendingJobWrites) || 0)
    fail('')
  }
  const reload = async () => setJobs(await api('jobs'))
  useEffect(() => {
    let stop = false,
      timer = 0,
      noticeTimer = 0,
      rev = -1,
      busy = false
    const update = async () => {
      try {
        const status = await api('status')
        const nextPending = Number(status.pendingJobWrites) || 0
        setPendingJobWrites(nextPending)
        if (rev !== status.revision || nextPending > 0) {
          const j = await api('jobs')
          busy = j.some(active)
          setJobs(j)
          rev = status.revision
        }
        if (Date.now() - tick.current > 3500) {
          tick.current = Date.now()
          await load()
          if (!status.ui) await api('ready', {})
        }
      } catch (e) {
        fail(String(e))
      }
      if (!stop) timer = window.setTimeout(update, busy ? 320 : 1500)
    }
    update()
    const note = (ev: Event) => {
      tell((ev as CustomEvent).detail)
      clearTimeout(noticeTimer)
      noticeTimer = window.setTimeout(() => tell(''), 4400)
    }
    const onRefreshJobs = () => {
      reload().catch(() => {})
    }
    addEventListener('notice', note)
    addEventListener('mh:refresh-jobs', onRefreshJobs)
    return () => {
      stop = true
      clearTimeout(timer)
      removeEventListener('notice', note)
      removeEventListener('mh:refresh-jobs', onRefreshJobs)
    }
  }, [])
  if (!data) return <div className="empty">{error || '正在连接本机核心…'}</div>
  const models: Row[] = data.models,
    m = models.find((x) => x.id === current)
  const running = jobs.filter(active)
  const cards = models.filter(
    (x) =>
      (tab === 'all' || x.kind === tab) &&
      [x.name, x.engine, ...x.caps]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase()),
  )
  const choose = page === 'chat' ? chatSelect : page === 'asr' ? asrSelect : ttsSelect
  const wantedKind = page === 'chat' ? 'chat' : page === 'asr' ? 'asr' : 'tts'
  const model =
    (models.find((x) => x.id === (page === 'chat' ? chat : page === 'asr' ? asr : tts) && x.kind === wantedKind) ||
      models.find((x) => x.kind === wantedKind)
    )?.id || ''
  const un = async (id: string) => {
    await api('unload', { id })
    await load()
    notify('模型已卸载')
  }
  const start = async (r: Row) => {
    let mod = models.find((x) => x.id === r.model)
    if (!r.policy && mod?.low && !mod?.online && r.kind !== 'reference') {
      const fresh = await api('state?refresh')
      setData(fresh)
      mod = fresh.models.find((x: Row) => x.id === r.model)
    }
    if (
      mod?.low &&
      !mod.online &&
      r.layers !== 0 &&
      r.kind !== 'reference' &&
      !r.policy &&
      data.config.policy === 'ask'
    ) {
      pend(r)
      open('warning')
      return
    }
    const j = await api('jobs', r)
    setJobs((old) => [j, ...old.filter((x) => x.id !== j.id)])
    open('')
    tick.current = 0
    if (r.kind === 'load') go('jobs')
    if (r.kind === 'benchmark') go('bench')
  }
  function useModel(x: Row) {
    if (x.kind === 'chat') chatSelect(x.id)
    if (x.kind === 'tts') ttsSelect(x.id)
    if (x.kind === 'asr') asrSelect(x.id)
    go(target[x.kind])
    open('')
  }
  const pageProps = { data, model, jobs, start, go, choose }
  const right = {
    ...pageProps,
    model:
      split === 'chat'
        ? (
            models.find((x) => x.id === second) ||
            models.find((x) => x.kind === 'chat')
          )?.id || ''
        : split === 'asr'
          ? (models.find((x) => x.id === asr) || models.find((x) => x.kind === 'asr'))?.id || ''
          : tts,
    choose: split === 'chat' ? chooseSecond : split === 'asr' ? asrSelect : ttsSelect,
  }
  const canSplit = ['chat', 'synth', 'asr', 'voices'].includes(page)
  const splitOpen = canSplit && split && (split !== page || page === 'chat')
  function details(x: Row) {
    select(x.id)
    set(x.suggested || {})
    open('details')
  }
  function link(k: string) {
    const [title, Icon] = nav[k]
    return (
      <button
        key={k}
        title={title}
        className={page === k ? 'selected' : ''}
        onClick={() => go(k)}
      >
        <Icon size={18} />
        <span>{title}</span>
        {k === 'jobs' && running.length > 0 && <b>{running.length}</b>}
      </button>
    )
  }
  const shown = running[0]
  const warn = models.find((x) => x.id === pending.model)
  return (
    <div className={'app ' + (compact ? 'mini' : '')}>
      <nav>
        <div className="brand">
          <svg width="34" height="34" viewBox="0 0 64 64">
            <rect width="64" height="64" rx="15" fill="#155347" />
            <path d="M12 20l20-10 20 10-20 10Z" fill="#c7f79e" />
            <path
              d="M12 32l20 10 20-10M12 44l20 10 20-10"
              fill="none"
              stroke="white"
              strokeWidth="5"
              strokeLinejoin="round"
            />
          </svg>
          <span>ModuHelm</span>
        </div>
        <small>工作台</small>
        {['dock', 'chat', 'synth', 'voices', 'asr'].map(link)}
        <small>管理</small>
        {['jobs', 'bench'].map(link)}
        <div className="spacer" />
        {link('settings')}
        <button title="返回万象坞" onClick={()=>location.assign('/')}><Layers/>返回主界面</button>
        <div className="foot">
          <i className={error ? 'off' : ''} />
          <span>{error ? '连接中断' : '本机核心在线'}</span>
        </div>
      </nav>
      <main>
        <header onMouseDown={e => {
          if ((window as any).moduHelmNative && e.button===0 && !(e.target as HTMLElement).closest('button,select,input'))
            void api('window',{action:e.detail===2?'max':'drag'})
        }}>
          <div className="row">
            <button
              className="icon"
              title="收起侧栏"
              onClick={() => fold(!compact)}
            >
              <PanelLeft />
            </button>
            <span className="sep" />
            <h1>{nav[page][0]}</h1>
          </div>
          <div className="row">
            {shown && (
              <button onClick={() => go('jobs')}>
                <Clock />
                进行中 {running.length}
              </button>
            )}
            <button
              className="icon"
              title="刷新"
              onClick={async () => {
                await load()
                await reload()
                notify('已刷新')
              }}
            >
              <RefreshCw />
            </button>
            {canSplit && (
              <select
                className="splitbtn"
                aria-label="分屏"
                value={splitOpen ? split : ''}
                onChange={(e) => side(e.target.value)}
              >
                <option value="">{splitOpen ? '关闭分屏' : '分屏'}</option>
                {['chat', 'synth', 'voices', 'asr', 'jobs']
                  .filter((k) => k !== page || k === 'chat')
                  .map((k) => (
                    <option key={k} value={k}>
                      右侧 · {nav[k][0]}
                    </option>
                  ))}
              </select>
            )}
            {page === 'dock' && (
              <button className="primary" onClick={() => open('add')}>
                <Plus />
                添加模型
              </button>
            )}
            {(window as any).moduHelmNative && <>
              <button className="icon" title="最小化" onClick={()=>api('window',{action:'min'})}><Minus/></button>
              <button className="icon" title="最大化或还原" onClick={()=>api('window',{action:'max'})}><Square/></button>
              <button className="icon" title="隐藏到托盘" onClick={()=>api('window',{action:'hide'})}><X/></button>
            </>}
          </div>
        </header>
        {error && <div className="error">{error}</div>}
        {pendingJobWrites > 0 && (
          <div className="error" role="alert">
            有 {pendingJobWrites} 项已结束作业等待写入数据库，请检查数据目录与磁盘空间，待写期间禁止重复执行相关作业。
          </div>
        )}
        <div className={splitOpen ? 'panes' : 'panes single'}>
          <div className={'content ' + page} key={page}>
            {page === 'dock' && (
              <>
                <Banner g={data.gpu} />
                <div className="docktitle">
                  <h2>
                    本机模型 <small>{models.length}</small>
                  </h2>
                  <div className="row">
                    <div className="search">
                      <Search size={16} />
                      <input
                        placeholder="搜索模型或能力"
                        value={search}
                        onChange={(e) => find(e.target.value)}
                      />
                    </div>
                    <div className="toggle">
                      <button
                        title="卡片视图"
                        className={grid ? 'on' : ''}
                        onClick={() => setGrid(true)}
                      >
                        <LayoutGrid />
                      </button>
                      <button
                        title="列表视图"
                        className={!grid ? 'on' : ''}
                        onClick={() => setGrid(false)}
                      >
                        <Rows3 />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="tabs">
                  {[
                    ['all', '全部'],
                    ['chat', '对话'],
                    ['tts', '语音合成'],
                    ['asr', '语音识别'],
                  ].map(([id, name]) => (
                    <button
                      key={id}
                      className={tab === id ? 'selected' : ''}
                      onClick={() => filter(id)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <div className={grid ? 'cards' : 'cards list'}>
                  {cards.map((x) => {
                    const busy = running.some((j) => j.input.model === x.id)
                    return (
                      <article key={x.id} className="card">
                        <div className="line">
                          <Mark id={x.id} />
                          <div
                            className={
                              'badge ' + (x.online || busy ? 'live' : '')
                            }
                          >
                            <i />
                            {busy
                              ? '任务中'
                              : x.online
                                ? '已连接'
                                : x.kind === 'chat'
                                  ? x.remote
                                    ? '未连接'
                                    : '未加载'
                                  : '按需加载'}
                          </div>
                          <button
                            className="icon"
                            title={x.name + ' 选项'}
                            onClick={() => details(x)}
                          >
                            <Ellipsis />
                          </button>
                        </div>
                        <div className="modelname">
                          <h3>{x.name}</h3>
                          <small>{x.engine}</small>
                        </div>
                        <div className="labels">
                          {x.caps.map((v: string) => (
                            <span key={v}>{v}</span>
                          ))}
                        </div>
                        <div className="actions">
                          <span title="预估显存占用">
                            {x.need ? '约 ' + gib(x.need) + ' GiB' : '外部服务'}
                          </span>
                          <button className="flat" onClick={() => useModel(x)}>
                            {x.kind === 'asr'
                              ? '转写'
                              : x.kind === 'chat'
                                ? '聊天'
                                : '配音'}
                            <ArrowRight />
                          </button>
                        </div>
                      </article>
                    )
                  })}
                  <button className="addcard" onClick={() => open('add')}>
                    <Plus size={22} />
                    添加模型
                  </button>
                </div>
                {cards.length === 0 && (
                  <p>
                    没有符合条件的模型。可以添加 GGUF
                    文件、连接本地服务或在设置里指定部署目录。
                  </p>
                )}
              </>
            )}
            {page === 'settings' && <Settings data={data} refresh={load} />}
            {['jobs', 'bench'].includes(page) && (
              <Tasks
                models={models}
                jobs={jobs}
                bench={page === 'bench'}
                start={start}
              />
            )}
            {page === 'chat' && <Chat {...pageProps} />}
            {['synth', 'asr', 'voices'].includes(page) && (
              <Studio {...pageProps} page={page} />
            )}
          </div>
          {splitOpen && (
            <div key={'right' + split} className={'content ' + split}>
              {split === 'chat' ? (
                <Chat {...right} slot="right" />
              ) : split === 'jobs' ? (
                <Tasks models={models} jobs={jobs} start={start} />
              ) : (
                <Studio {...right} page={split} />
              )}
            </div>
          )}
        </div>
      </main>
      {modal === 'add' && (
        <Modal title="添加模型" close={() => open('')}>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault()
              const r = newModel
              await api(
                'models',
                r.kind === 'file'
                  ? { name: r.name, path: r.path, ...(newEngine ? { engineId: newEngine } : {}) }
                  : { name: r.name, base: r.base, remote: r.remote },
              )
              await load()
              open('')
              filter('all')
              find('')
              notify('已登记模型')
            }}
          >
            <div className="tabs">
              {[
                ['file', '本地 GGUF'],
                ['service', '本机 API'],
              ].map(([k, title]) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => setNew({ ...newModel, kind: k })}
                  className={newModel.kind === k ? 'selected' : ''}
                >
                  {title}
                </button>
              ))}
            </div>
            <label>
              显示名称
              <input
                required
                value={newModel.name}
                placeholder="给模型起个名字"
                onChange={(e) => setNew({ ...newModel, name: e.target.value })}
              />
            </label>
            {newModel.kind === 'file' ? (
              <>
                <label>
                  模型文件
                  <PathField
                    value={newModel.path}
                    change={(v) => setNew({ ...newModel, path: v })}
                  />
                </label>
                <label>
                  引擎（可选）
                  <select value={newEngine} onChange={(e) => setNewEngine(e.target.value)}>
                    <option value="">稍后在模型坞选择</option>
                    {(data.engines || [])
                      .filter((e: Row) => e.kind === 'chat')
                      .map((e: Row) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                          {e.available ? '' : '（不可用）'}
                        </option>
                      ))}
                  </select>
                </label>
                <p>
                  只登记路径与可选引擎。未选引擎时可在模型坞 → 编辑模型信息中选择；请确认引擎支持该模型。
                </p>
              </>
            ) : (
              <>
                <label>
                  OpenAI 兼容地址
                  <input
                    value={newModel.base}
                    onChange={(e) =>
                      setNew({ ...newModel, base: e.target.value })
                    }
                  />
                </label>
                <label>
                  模型 ID
                  <input
                    required
                    value={newModel.remote}
                    onChange={(e) =>
                      setNew({ ...newModel, remote: e.target.value })
                    }
                  />
                </label>
              </>
            )}
            <button className="primary">确认添加</button>
          </form>
        </Modal>
      )}
      {modal === 'details' && m && (
        <Modal title={m.name} close={() => open('')}>
          <div className="form">
            <code>{m.path || m.base}</code>
            <p>{m.tip}</p>
            {m.port && (
              <>
                <h3>下次加载参数 · 已填入建议值</h3>
                <div className="row">
                  <label>
                    上下文长度
                    <input
                      type="number"
                      value={params.ctx}
                      onChange={(e) => set({ ...params, ctx: +e.target.value })}
                    />
                  </label>
                  <label>
                    GPU 层数
                    <select
                      value={params.layers}
                      onChange={(e) =>
                        set({
                          ...params,
                          layers: ['all', 'auto'].includes(e.target.value)
                            ? e.target.value
                            : +e.target.value,
                        })
                      }
                    >
                      <option value="auto">自动</option>
                      <option value="all">全部</option>
                      <option value={0}>仅 CPU</option>
                      {[8, 16, 24, 32].map((n) => (
                        <option key={n} value={n}>
                          {n} 层
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
            <div className="row wrap">
              <button className="primary" onClick={() => useModel(m)}>
                打开{nav[target[m.kind]][0]}
                <ArrowRight />
              </button>
              {m.kind === 'chat' && (
                <>
                  {m.managed ? (
                    <button
                      onClick={async () => {
                        await un(m.id)
                        open('')
                      }}
                    >
                      卸载
                    </button>
                  ) : (
                    !m.remote &&
                    !m.online && (
                      <button
                        onClick={() =>
                          start({ kind: 'load', model: m.id, ...params })
                        }
                      >
                        <Power />
                        加载
                      </button>
                    )
                  )}
                  <button
                    onClick={() =>
                      start({ kind: 'benchmark', model: m.id, ...params })
                    }
                  >
                    <Activity />
                    性能测试
                  </button>
                </>
              )}
              {m.custom && !m.managed && (
                <button
                  onClick={async () => {
                    await api('forget', { id: m.id })
                    await load()
                    open('')
                  }}
                >
                  移除登记
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {modal === 'warning' && (
        <Modal title="显存可能不足" close={() => open('')}>
          <div className="form">
            <p>
              {warn?.name} 预计需要 {gib(warn?.need)} GiB，目前可用{' '}
              {gib(data.gpu?.free)} GiB，预留 {data.config.reserve}{' '}
              MiB。强制继续可能导致加载失败。
            </p>
            {models
              .filter((x) => x.managed)
              .map((x) => (
                <div className="line" key={x.id}>
                  {x.name}
                  <button onClick={() => un(x.id)}>卸载模型</button>
                </div>
              ))}
            <div className="row wrap">
              <button
                className="primary"
                onClick={() => start({ ...pending, policy: 'queue' })}
              >
                加入队列
              </button>
              <button onClick={() => start({ ...pending, policy: 'force' })}>
                忽略并继续
              </button>
              <button onClick={() => open('')}>取消</button>
            </div>
          </div>
        </Modal>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
