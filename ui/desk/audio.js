async function importTrack(lane,at){
 const {path}=await api('picker',{})
 if(!path)return
 const type=S.lanes[lane]
 let job=await api('jobs',{kind:'audio',title:path.split(/[\\/]/).pop(),file:path})
 while(isActive(job)){
  await new Promise(r=>setTimeout(r,400))
  job=await api('jobs/'+job.id)
 }
 if(job.state!=='done')return say(job.error?.message||'导入已取消')
 if(S.lanes[lane]!==type||!refs.timeline)return say('导入成功，可在任务中送入时间线')
 sendToTimeline(job,lane,at)
}
const previews=new Map()
function releaseSound(id){
 const v=previews.get(id)
 if(!v)return
 previews.delete(id)
 v.audio.pause()
 if(v.url)URL.revokeObjectURL(v.url)
 v.audio.removeAttribute('src')
 v.audio.load()
}
function stopPreview(){
 clearInterval(playTimer);playTimer=null
 for(const key of previews.keys())releaseSound(key)
}
function alignSound(clip,v){
 const audio=v.audio
 if(seconds<clip.start||seconds>=endClip(clip)){audio.pause();return}
 if(!v.url||audio.readyState<1)return
 const pos=(clip.offset||0)+(seconds-clip.start)*(clip.rate||1)
 if(pos>=audio.duration){audio.pause();return}
 audio.playbackRate=clip.rate||1
 if(audio.paused||Math.abs(audio.currentTime-pos)>.18)audio.currentTime=pos
 if(audio.paused)audio.play().catch(err=>{
  if(err.name!=='AbortError'&&previews.has(clip.id)){stopPreview();say('无法试听 · '+err.message);paint()}
 })
}
async function prepareSound(clip,v){
 const job=jobs.find(j=>j.id===clip.job)
 const name=job?.input.kind==='synth'?'speech.wav':'voice.wav'
 try{
  const data=await api('files/'+clip.job+'/'+name,null,true)
  if(previews.get(clip.id)!==v)return
  v.url=URL.createObjectURL(data)
  v.audio.src=v.url
  v.audio.onerror=()=>{if(previews.get(clip.id)===v){stopPreview();paint();say('无法解码此音频')}}
 }catch(e){
  if(previews.get(clip.id)===v){stopPreview();paint();reportError(e)}
 }
}
function syncPreview(){
 const keep=new Set()
 for(const clip of S.clips){
  if(!clip.job||S.lanes[clip.lane]===1||clip.start>seconds+1.5||endClip(clip)<=seconds)continue
  keep.add(clip.id)
  if(!previews.has(clip.id)){
   const v={audio:new Audio()}
   previews.set(clip.id,v)
   prepareSound(clip,v)
  }
  alignSound(clip,previews.get(clip.id))
 }
 for(const id of previews.keys())if(!keep.has(id))releaseSound(id)
}
window.addEventListener('pagehide',()=>{stopPreview();disposeAllAudioPlayers()})

// P1-F compact, persistent audio result player. The audio object + object URL live per job
// outside the message DOM, so polling / re-rendering never reloads or resets playback.
const audioPlayers=new Map()
const apFmt=s=>{s=Math.max(0,Number(s)||0);if(s>0&&s<1)return s.toFixed(2)+'s';return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')}
// Decode only visible clips, one at a time. Playback and preview share the fetch.
const waveQueue=new Set(),waveBlobs=new Map(),waveTargets=new Set()
let waveBusy=false
async function playerBlob(p,file){
 if(waveBlobs.has(p))return waveBlobs.get(p)
 if(!p.fetching)p.fetching=api('files/'+p.jobId+'/'+file,null,true).then(blob=>{
  if(blob.size<=8*1024*1024){
   waveBlobs.set(p,blob)
   if(waveBlobs.size>4)waveBlobs.delete(waveBlobs.keys().next().value)
  }
  return blob
 }).finally(()=>{p.fetching=null})
 return p.fetching
}
function audioPeaks(decoded){
 const bins=240,peaks=new Float32Array(bins)
 for(let channel=0;channel<decoded.numberOfChannels;channel++){
  const data=decoded.getChannelData(channel)
  for(let bin=0;bin<bins;bin++){
   const end=Math.floor((bin+1)*data.length/bins)
   let peak=peaks[bin]
   for(let i=Math.floor(bin*data.length/bins);i<end;i++)peak=Math.max(peak,Math.abs(data[i]))
   peaks[bin]=peak
  }
 }
 const scale=14/Math.max(.03,...peaks)
 return Array.from(peaks,(value,i)=>{
  const h=Math.max(.55,Math.round(value*scale*2)/2)
  return 'M'+(i*4+2)+' '+(15-h)+'v'+(2*h)
 }).join('')
}
async function drawNextWave(){
 if(waveBusy)return
 waveBusy=true
 try{
  for(const el of waveQueue){
   waveQueue.delete(el)
   if(!el.isConnected||!el.offsetWidth)continue
   const p=audioPlayers.get(el.dataset.player)
   if(!p||p.wave!==undefined)continue
   const j=jobs.find(x=>x.id===p.jobId)
   const file=j?.result?.files?.find(f=>/\.(wav|mp3|flac)$/.test(f))
   if(!file)continue
   p.wave=null
   try{
    if(j.result.duration_s>600)continue
    const blob=await playerBlob(p,file)
    if(blob.size>32*1024*1024)continue
    const ctx=new OfflineAudioContext(1,1,24000)
    const data=await ctx.decodeAudioData(await blob.arrayBuffer())
    p.wave=audioPeaks(data)
    if(!p.duration)p.duration=data.duration
    updateAudioPlayers()
   }catch{ /* The native range remains usable when waveform decoding fails. */ }
  }
 }finally{waveBusy=false}
}
const waveObserver=new IntersectionObserver(entries=>{
 for(const e of entries){
  if(e.isIntersecting&&e.target.isConnected){waveQueue.add(e.target);waveObserver.unobserve(e.target);waveTargets.delete(e.target)}
  else waveQueue.delete(e.target)
 }
 drawNextWave()
})
function audioPlayerHTML(j){
 const file=j.result?.files?.find(f=>/\.(wav|mp3|flac)$/.test(f));if(!file)return ''
 const p=audioPlayers.get(j.id),dur=p?.duration||j.result?.duration_s||0
 return `<div class="audioOut outputs" data-player="${j.id}">${btn('apPlay:'+j.id,'','Play','icon apPlay','播放或暂停')}<div class="apMain"><div class="apTrack"><div class="apWave" aria-hidden="true"></div><input type="range" class="apSeek" min="0" max="${Math.max(0.05,dur)}" step="0.05" value="0" aria-label="播放进度" title="拖动定位" disabled></div><div class="apMeta"><span class="apTime">0:00 / ${dur?apFmt(dur):'--:--'}</span><span class="apHint"></span></div></div>${btn('insert:'+j.id,'','ListVideo','icon apIcon','送到时间线')}${btn('folder:'+j.id,'','FolderOpen','icon apIcon','打开文件夹')}</div>`
}
function disposeAudioPlayer(jobId){
 const p=audioPlayers.get(jobId)
 if(!p)return
 audioPlayers.delete(jobId)
 waveBlobs.delete(p)
 p.disposed=true
 p.state='idle'
 p.playing=false
 p.loading=false
 try{p.ac?.abort()}catch{}
 try{p.audio.pause()}catch{}
 if(p.url){try{URL.revokeObjectURL(p.url)}catch{};p.url=null}
 try{p.audio.removeAttribute('src');p.audio.load()}catch{}
 for(const el of [...waveTargets])if(el.dataset?.player===jobId){waveObserver.unobserve(el);waveTargets.delete(el)}
 for(const el of [...waveQueue])if(el.dataset?.player===jobId)waveQueue.delete(el)
}
function disposeAllAudioPlayers(){
 for(const id of [...audioPlayers.keys()])disposeAudioPlayer(id)
}
function disposeSessionAudio(sessionId,onlyUnmounted=false){
 if(!sessionId)return
 const ids=new Set((jobs||[]).filter(j=>j?.input?.session===sessionId).map(j=>j.id))
 for(const id of ids){
  if(onlyUnmounted&&document.querySelector('.audioOut[data-player="'+CSS.escape(id)+'"]'))continue
  disposeAudioPlayer(id)
 }
}
function getAudioPlayer(jobId){
 let p=audioPlayers.get(jobId);if(p)return p
 const audio=new Audio();audio.preload='metadata'
 const ac=typeof AbortController!=='undefined'?new AbortController():null
 const opt=ac?{signal:ac.signal}:undefined
 p={jobId,audio,ac,url:null,state:'idle',duration:0,current:0,playing:false,loading:false,error:null,disposed:false}
 const refresh=()=>{if(!p.disposed)updateAudioPlayers()}
 audio.addEventListener('loadedmetadata',()=>{p.duration=Number.isFinite(audio.duration)?audio.duration:(jobs.find(j=>j.id===jobId)?.result?.duration_s||0);if(p.state==='metadata'||p.state==='loading')p.state='ready';p.current=audio.currentTime||0;refresh()},opt)
 audio.addEventListener('durationchange',()=>{if(Number.isFinite(audio.duration)&&audio.duration>0){p.duration=audio.duration;refresh()}},opt)
 audio.addEventListener('timeupdate',()=>{p.current=audio.currentTime||0;refresh()},opt)
 audio.addEventListener('play',()=>{p.playing=true;refresh()},opt)
 audio.addEventListener('pause',()=>{p.playing=false;p.current=audio.currentTime||0;refresh()},opt)
 audio.addEventListener('ended',()=>{p.playing=false;p.current=audio.currentTime||0;refresh()},opt)
 audio.addEventListener('error',()=>{p.loading=false;p.playing=false;p.state='error';p.error='无法解码此音频';refresh()},opt)
 audioPlayers.set(jobId,p);return p
}
async function loadAudioPlayer(p){
 if(p.disposed||p.state==='ready'||p.state==='loading'||p.state==='metadata')return
 const j=jobs.find(x=>x.id===p.jobId),file=j?.result?.files?.find(f=>/\.(wav|mp3|flac)$/.test(f))
 if(!file){p.state='error';p.error='音频文件不存在';updateAudioPlayers();return}
 p.loading=true;p.state='loading';p.error=null;updateAudioPlayers()
 try{
  const b=await playerBlob(p,file)
  if(p.disposed||p.state!=='loading'||audioPlayers.get(p.jobId)!==p)return
  if(p.url)URL.revokeObjectURL(p.url)
  p.url=URL.createObjectURL(b);const resumeAt=p.current
  p.audio.src=p.url;p.state='metadata';p.loading=false;p.audio.load()
  if(resumeAt>0)p.audio.currentTime=resumeAt
  updateAudioPlayers()
 }catch(e){if(p.disposed)return;p.loading=false;p.state='error';p.error=e.message||String(e);updateAudioPlayers()}
}
async function toggleAudioPlayer(id){
 const p=getAudioPlayer(id)
 if(p.playing){p.audio.pause();return}
 if(p.state==='error'){p.state='idle';p.audio.removeAttribute('src');p.audio.load()}
 if(p.state==='idle')await loadAudioPlayer(p)
 if(!p.audio.src||p.state==='error')return
 try{await p.audio.play()}catch(e){p.playing=false;p.state='error';p.error='无法播放 · '+(e.message||e);updateAudioPlayers()}
}
function seekAudioPlayer(id,v){
 const p=getAudioPlayer(id),dur=p.duration||p.audio.duration||jobs.find(j=>j.id===id)?.result?.duration_s||0
 if(!dur)return
 const t=Math.min(dur,Math.max(0,Number(v)||0))
 if(p.state==='ready'||p.state==='playing'||p.state==='metadata'){try{p.audio.currentTime=t}catch{}}
 p.current=t;updateAudioPlayers()
}
function updateAudioPlayers(){
 for(const el of waveTargets)if(!el.isConnected){
  waveObserver.unobserve(el)
  waveTargets.delete(el)
 }
 for(const el of document.querySelectorAll('.audioOut[data-player]')){
  const id=el.dataset.player,p=getAudioPlayer(id),j=jobs.find(x=>x.id===id)
  const dur=p.duration||j?.result?.duration_s||0,cur=Math.min(p.playing||p.state==='ready'?p.current:(p.current||0),dur||Number.MAX_SAFE_INTEGER)
  const b=el.querySelector('.apPlay');if(b){b.innerHTML=I(p.playing?'Pause':p.state==='loading'?'Loader':'Play');const lab=p.playing?'暂停':p.state==='loading'?'解码中':'播放';b.title=lab;b.setAttribute('aria-label',lab);b.classList.toggle('apBusy',p.state==='loading')}
  const tm=el.querySelector('.apTime');if(tm)tm.textContent=apFmt(cur)+' / '+(dur?apFmt(dur):'--:--')
  const wave=el.querySelector('.apWave')
  if(p.wave===undefined&&!waveTargets.has(el)&&!waveQueue.has(el)){waveTargets.add(el);waveObserver.observe(el)}
  if(p.wave&&wave&&!wave.firstChild){
   const svg='<svg viewBox="0 0 960 30" preserveAspectRatio="none"><path d="'+p.wave+'"/></svg>'
   wave.innerHTML=svg+svg
   el.classList.add('hasWave')
  }
  el.style.setProperty('--played',dur?Math.min(100,cur/dur*100)+'%':'0%')
  const r=el.querySelector('.apSeek')
  if(r){const ready=!!p.wave||p.state==='ready'||p.state==='playing'||p.state==='metadata';r.disabled=!ready;r.max=Math.max(0.05,dur||0.05);if(!r.matches(':active'))r.value=String(cur);r.style.setProperty('--ap',dur?Math.min(100,cur/dur*100)+'%':'0%');r.setAttribute('aria-valuetext',apFmt(cur)+' / '+apFmt(dur))}
  const hint=el.querySelector('.apHint');if(hint)hint.textContent=p.state==='loading'?'解码中…':p.state==='error'?(p.error||'无法播放'):p.playing?'播放中':''
  el.classList.toggle('apPlaying',p.playing);el.classList.toggle('apError',p.state==='error')
 }
}
document.addEventListener('input',e=>{if(e.target.classList?.contains('apSeek'))seekAudioPlayer(e.target.closest('.audioOut')?.dataset.player,+e.target.value)})
