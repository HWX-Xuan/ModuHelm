import React, { useState, useEffect } from 'react'
import {
  FolderOpen,
  Download,
  X,
  Layers,
  AudioLines,
  Sparkles,
  Waves,
  Aperture,
  Orbit,
} from 'lucide-react'

export type Row = Record<string, any>
const rawHash = location.hash.slice(1), hashQ = rawHash.indexOf('?')
if (hashQ >= 0) {
  const q = new URLSearchParams(rawHash.slice(hashQ + 1))
  if (q.get('child')) {
    sessionStorage.setItem('nativeChild', q.get('child') || '')
    sessionStorage.setItem('nativeChildLabel', q.get('label') || '')
    sessionStorage.setItem('nativeChildKind', q.get('kind') || '')
  }
}
const token = (hashQ >= 0 ? rawHash.slice(0, hashQ) : rawHash) || sessionStorage.getItem('token') || ''
if (token) {
  sessionStorage.setItem('token', token)
  history.replaceState(null, '', location.pathname + location.search)
}
function isBearerOnlyPost(path: string) {
  const clean = path.split('?')[0].replace(/^\/+|\/+$/g, '')
  if (
    clean === 'jobs' ||
    clean === 'show' ||
    clean === 'params/resolve' ||
    clean === 'params/validate' ||
    clean === 'context/plan' ||
    clean === 'v1/chat/completions'
  )
    return true
  return /^jobs\/[^/]+\/(cancel|retry)$/.test(clean)
}
export async function api(path: string, body?: Row, blob = false) {
  const clean = path.split('?')[0].replace(/^\/+|\/+$/g, '')
  const needsAdmin = body
    ? !isBearerOnlyPost(clean)
    : clean === 'state' ||
      clean === 'recovery' ||
      clean === 'context/engine' ||
      clean === 'context/folds' ||
      clean === 'workbench-ui' ||
      clean.startsWith('capability/') ||
      clean === 'plugins' ||
      clean.startsWith('plugin-dev/') ||
      clean === 'clients' ||
      clean === 'sessions/search'
  const adminPromise = (window as any).__mhAdmin
  const management =
    needsAdmin && adminPromise
      ? await Promise.race([
          adminPromise,
          new Promise<string>((resolve) => setTimeout(() => resolve(''), 3000)),
        ])
      : ''
  const res = await fetch('/api/' + path, {
    redirect: 'error',
    headers: {
      ...(management ? { 'X-ModuHelm-Management': management } : {}),
      Authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) {
    const bodyErr = await res.json().catch(() => ({}))
    const err: any = new Error(bodyErr.error?.message || res.statusText)
    err.status = res.status
    if (bodyErr.error?.code) err.code = bodyErr.error.code
    throw err
  }
  return blob ? res.blob() : res.json()
}
export const notify = (message: string) =>
  window.dispatchEvent(new CustomEvent('notice', { detail: message }))
window.addEventListener('unhandledrejection', (e) => {
  notify(String(e.reason.message || e.reason))
  e.preventDefault()
})
export function usePref<T>(name: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(
    () => JSON.parse(localStorage.getItem(name) || 'null') ?? init,
  )
  return [
    v,
    (value: T) => {
      localStorage.setItem(name, JSON.stringify(value))
      set(value)
    },
  ]
}
export const active = (j: Row) =>
  ['running', 'queued', 'waiting'].includes(j.state)
export const state: Row = {
  running: '运行中',
  queued: '排队中',
  waiting: '等待显存',
  cancelled: '已取消',
  failed: '失败',
  interrupted: '中断',
  done: '已完成',
}
export const types: Row = {
  chat: '对话',
  benchmark: '性能测试',
  load: '模型加载',
  synth: '配音',
  asr: '转写',
  design: '音色设计',
  reference: '参考音频',
}
export const gib = (n: number) => (n == null ? '—' : (n / 1024).toFixed(1))
export function Mark({ id }: { id: string }) {
  return (
    <span className="mark">
      <Layers size={25} strokeWidth={1.9} />
    </span>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: React.ReactNode
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  return (
    <div
      className="veil"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section className="modal" role="dialog" aria-label={title}>
        <div className="line">
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
export function PathField({
  value,
  change,
  placeholder = '选择文件或粘贴完整路径',
  folder = false,
}: {
  value: string
  change: (v: string) => void
  placeholder?: string
  folder?: boolean
}) {
  return (
    <div className="row">
      <input
        value={value || ''}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value.replaceAll('"', ''))}
      />
      <button
        type="button"
        title="浏览"
        onClick={async () => {
          const v = await api('picker', { folder })
          if (v.path) change(v.path)
        }}
      >
        <FolderOpen />
      </button>
    </div>
  )
}
export function Player({ path }: { path: string }) {
  const [url, set] = useState('')
  useEffect(() => {
    let live = true,
      u = ''
    set('')
    api(path, undefined, true).then((blob) => {
      if (live) {
        u = URL.createObjectURL(blob)
        set(u)
      }
    })
    return () => {
      live = false
      URL.revokeObjectURL(u)
    }
  }, [path])
  return url ? (
    <audio controls preload="metadata" src={url} />
  ) : (
    <small>载入音轨…</small>
  )
}
export function Outputs({ job }: { job: Row }) {
  const arr: string[] = job.result?.files || job.progress?.files || []
  const [choice, pick] = useState('')
  const one = arr.includes(choice)
    ? choice
    : arr.find((x) => /wav|mp3|flac/.test(x))
  const prefix = 'files/' + job.id + '/'
  if (!arr.length) return null
  return (
    <div className="outputs">
      {one && (
        <>
          <Player path={prefix + one} />
          <select
            aria-label="试听文件"
            value={one}
            onChange={(e) => pick(e.target.value)}
          >
            {arr
              .filter((f) => /wav|mp3|flac/.test(f))
              .map((f) => (
                <option key={f}>{f}</option>
              ))}
          </select>
        </>
      )}
      <div className="row wrap">
        <button onClick={() => api('folder/' + job.id, {})}>
          <FolderOpen />
          打开文件夹
        </button>
        {arr
          .filter((f) => !f.startsWith('part-'))
          .map((f) => (
            <button
              key={f}
              onClick={async () => {
                const a = document.createElement('a')
                a.href = URL.createObjectURL(
                  await api(prefix + f, undefined, true),
                )
                a.download = f
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 2000)
              }}
            >
              <Download />
              {f}
            </button>
          ))}
      </div>
    </div>
  )
}
export function JobStatus({ job }: { job: Row }) {
  const p = job.progress,
    r = job.result,
    savePending = job.storageError?.code === 'JOB_SAVE_PENDING'
  const retryJob = async (extra: Row = {}) => {
    try {
      await api('jobs/' + job.id + '/retry', {
        expectedAttempt: Number(job.attempt) || 1,
        ...extra,
      })
    } catch (err: any) {
      if (err?.status === 409 && err?.code === 'CONVERSATION_CHANGED') {
        notify('对话或尝试次数已变化，已为你刷新最新状态')
        window.dispatchEvent(new CustomEvent('mh:refresh-jobs'))
        return
      }
      notify(String(err?.message || err))
    }
  }
  return (
    <div className="status">
      <div className="line">
        <b>
          {state[job.state]} {savePending ? '· 写入待完成 ' : ''}
          {active(job) && p?.stage}{' '}
          {active(job) && p?.total ? p.current + ' / ' + p.total : ''}
        </b>
        {active(job) && (
          <button onClick={() => api('jobs/' + job.id + '/cancel', {})}>
            取消
          </button>
        )}
        {!active(job) && !r && !savePending && (
          <button onClick={() => retryJob()}>
            重试
          </button>
        )}
      </div>
      {active(job) && (
        <progress max={p?.total || 1} value={p?.current || undefined} />
      )}
      {savePending && (
        <div className="error">
          {job.storageError.message ||
            '作业已结束，数据库写入失败。请检查数据目录与磁盘空间，待写期间禁止重复执行。'}
        </div>
      )}
      {job.error && (
        <div className="error">
          {job.error.message}{' '}
          {job.error.code === 'VRAM_LOW' && !savePending && (
            <div className="row">
              <button onClick={() => retryJob({ policy: 'queue' })}>
                排队
              </button>
              <button onClick={() => retryJob({ policy: 'force' })}>
                忽略并继续
              </button>
            </div>
          )}
        </div>
      )}
      {r && (
        <div className="metrics">
          {job.load_ms != null && (
            <span>连接 / 加载 {(job.load_ms / 1000).toFixed(2)} s</span>
          )}
          {r.wall_s != null && <span>耗时 {r.wall_s.toFixed(2)} s</span>}
          {r.first_ms != null && <span>首字 {r.first_ms} ms</span>}
          {r.tokens_s != null ? (
            <span>{r.tokens_s.toFixed(1)} tok/s</span>
          ) : (
            r.chars_s != null && <span>{r.chars_s.toFixed(1)} 字/s</span>
          )}
          {!!r.peak_gpu_gb && <span>显存峰值 {r.peak_gpu_gb} GiB</span>}
          {!!r.duration_s && <span>音频 {r.duration_s} s</span>}
        </div>
      )}
    </div>
  )
}
