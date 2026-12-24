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
  }
}
const token = (hashQ >= 0 ? rawHash.slice(0, hashQ) : rawHash) || sessionStorage.getItem('token') || ''
if (token) {
  sessionStorage.setItem('token', token)
  history.replaceState(null, '', location.pathname + location.search)
}
export async function api(path: string, body?: Row, blob = false) {
  const res = await fetch('/api/' + path, {
    headers: {
      Authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error((await res.json()).error.message)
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
    r = job.result
  return (
    <div className="status">
      <div className="line">
        <b>
          {state[job.state]} {active(job) && p?.stage}{' '}
          {active(job) && p?.total ? p.current + ' / ' + p.total : ''}
        </b>
        {active(job) && (
          <button onClick={() => api('jobs/' + job.id + '/cancel', {})}>
            取消
          </button>
        )}
        {!active(job) && !r && (
          <button onClick={() => api('jobs/' + job.id + '/retry', {})}>
            重试
          </button>
        )}
      </div>
      {active(job) && (
        <progress max={p?.total || 1} value={p?.current || undefined} />
      )}
      {job.error && (
        <div className="error">
          {job.error.message}{' '}
          {job.error.code === 'VRAM_LOW' && (
            <div className="row">
              <button
                onClick={() =>
                  api('jobs/' + job.id + '/retry', { policy: 'queue' })
                }
              >
                排队
              </button>
              <button
                onClick={() =>
                  api('jobs/' + job.id + '/retry', { policy: 'force' })
                }
              >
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
