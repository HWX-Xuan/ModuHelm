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
window.addEventListener('pagehide',stopPreview)

// P1-F compact, persistent audio result player. The audio object + object URL live per job
// outside the message DOM, so polling / re-rendering never reloads or resets playback.
const audioPlayers=new Map()
const apFmt=s=>{s=Math.max(0,Number(s)||0);if(s>0&&s<1)return s.toFixed(2)+'s';return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')}
function audioPlayerHTML(j){
 const file=j.result?.files?.find(f=>/\.(wav|mp3|flac)$/.test(f));if(!file)return ''
 const p=audioPlayers.get(j.id),dur=p?.duration||j.result?.duration_s||0
 return `<div class="audioOut outputs" data-player="${j.id}">${btn('apPlay:'+j.id,'','Play','icon apPlay','播放或暂停')}<div class="apMain"><input type="range" class="apSeek" min="0" max="${Math.max(0.05,dur)}" step="0.05" value="0" aria-label="播放进度" title="拖动定位" disabled><div class="apMeta"><span class="apTime">0:00 / ${dur?apFmt(dur):'--:--'}</span><span class="apHint"></span></div></div>${btn('insert:'+j.id,'','ListVideo','icon apIcon','送到时间线')}${btn('folder:'+j.id,'','FolderOpen','icon apIcon','打开文件夹')}</div>`
}
function getAudioPlayer(jobId){
 let p=audioPlayers.get(jobId);if(p)return p
 const audio=new Audio();audio.preload='metadata'
 p={jobId,audio,url:null,state:'idle',duration:0,current:0,playing:false,loading:false,error:null}
 const refresh=()=>updateAudioPlayers()
 audio.addEventListener('loadedmetadata',()=>{p.duration=Number.isFinite(audio.duration)?audio.duration:(jobs.find(j=>j.id===jobId)?.result?.duration_s||0);if(p.state==='metadata'||p.state==='loading')p.state='ready';p.current=audio.currentTime||0;refresh()})
 audio.addEventListener('durationchange',()=>{if(Number.isFinite(audio.duration)&&audio.duration>0){p.duration=audio.duration;refresh()}})
 audio.addEventListener('timeupdate',()=>{p.current=audio.currentTime||0;refresh()})
 audio.addEventListener('play',()=>{p.playing=true;refresh()})
 audio.addEventListener('pause',()=>{p.playing=false;p.current=audio.currentTime||0;refresh()})
 audio.addEventListener('ended',()=>{p.playing=false;p.current=audio.currentTime||0;refresh()})
 audio.addEventListener('error',()=>{p.loading=false;p.playing=false;p.state='error';p.error='无法解码此音频';refresh()})
 audioPlayers.set(jobId,p);return p
}
async function loadAudioPlayer(p){
 if(p.state==='ready'||p.state==='loading'||p.state==='metadata')return
 const j=jobs.find(x=>x.id===p.jobId),file=j?.result?.files?.find(f=>/\.(wav|mp3|flac)$/.test(f))
 if(!file){p.state='error';p.error='音频文件不存在';updateAudioPlayers();return}
 p.loading=true;p.state='loading';p.error=null;updateAudioPlayers()
 try{
  const b=await api('files/'+p.jobId+'/'+file,null,true)
  if(p.state!=='loading')return
  if(p.url)URL.revokeObjectURL(p.url)
  p.url=URL.createObjectURL(b);p.audio.src=p.url;p.state='metadata';p.loading=false;p.audio.load();updateAudioPlayers()
 }catch(e){p.loading=false;p.state='error';p.error=e.message||String(e);updateAudioPlayers()}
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
 for(const el of document.querySelectorAll('.audioOut[data-player]')){
  const id=el.dataset.player,p=getAudioPlayer(id),j=jobs.find(x=>x.id===id)
  const dur=p.duration||j?.result?.duration_s||0,cur=Math.min(p.playing||p.state==='ready'?p.current:(p.current||0),dur||Number.MAX_SAFE_INTEGER)
  const b=el.querySelector('.apPlay');if(b){b.innerHTML=I(p.playing?'Pause':p.state==='loading'?'Loader':'Play');const lab=p.playing?'暂停':p.state==='loading'?'解码中':'播放';b.title=lab;b.setAttribute('aria-label',lab);b.classList.toggle('apBusy',p.state==='loading')}
  const tm=el.querySelector('.apTime');if(tm)tm.textContent=apFmt(cur)+' / '+(dur?apFmt(dur):'--:--')
  const r=el.querySelector('.apSeek')
  if(r){const ready=p.state==='ready'||p.state==='playing'||p.state==='metadata';r.disabled=!ready;r.max=Math.max(0.05,dur||0.05);if(document.activeElement!==r&&!r.matches(':active'))r.value=String(cur);r.style.setProperty('--ap',dur?Math.min(100,cur/dur*100)+'%':'0%');r.setAttribute('aria-valuetext',apFmt(cur)+' / '+apFmt(dur))}
  const hint=el.querySelector('.apHint');if(hint)hint.textContent=p.state==='loading'?'解码中…':p.state==='error'?(p.error||'无法播放'):p.playing?'播放中':''
  el.classList.toggle('apPlaying',p.playing);el.classList.toggle('apError',p.state==='error')
 }
}
document.addEventListener('input',e=>{if(e.target.classList?.contains('apSeek'))seekAudioPlayer(e.target.closest('.audioOut')?.dataset.player,+e.target.value)})
