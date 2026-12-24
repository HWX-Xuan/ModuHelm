import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Settings, Studio, Tasks} from '../pages'
import type {Row} from '../shared'

type Props = {
  page: string
  data: Row
  jobs: Row[]
  initialModel: string
  start: (job: Row) => void
  refresh: () => void
  go: (page: string) => void
}

// Keep a single React root per floating tool so polling never discards a form.
function Tool(props: Props) {
  const {page, data, jobs, start, refresh} = props
  const [selected, choose] = useState(props.initialModel)
  const voiceModels = data.models.filter((m:Row) => m.kind === (page === 'asr' ? 'asr' : 'tts'))
  const model = voiceModels.find((m:Row) => m.id === selected)?.id || voiceModels[0]?.id || ''
  if (page === 'settings') return <Settings data={data} refresh={refresh}/>
  if (page === 'jobs' || page === 'bench') return (
    <Tasks models={data.models} jobs={jobs} start={start} bench={page === 'bench'}/>
  )
  return <Studio {...props} choose={choose} model={model}/>
}

export function mountTool(host:HTMLElement) {
  const root=createRoot(host)
  return {update:(p:Props)=>root.render(<Tool {...p}/>), dispose:()=>root.unmount()}
}
