// Injected only into the two offline review frames, never into dist.
// A sandboxed frame cannot take focus from the review toolbar on startup.
const desktopFocus=HTMLElement.prototype.focus
HTMLElement.prototype.focus=function(...args){
 if(navigator.userActivation.hasBeenActive)desktopFocus.apply(this,args)
}
const scene=window.reviewScene
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}}
const sessionStorage=storage(),localStorage=storage()
sessionStorage.setItem('token','offline')
const previewTime=window.reviewTime-80000
const catalogDemo=[
 ['Qwen4 35B Basalt','chat','Basalt','Q4_K_M',22323,['文本','工具','推理']],
 ['Qwen Vision 7B','chat','llama.cpp','Q5_K_M',5755,['文本','图像']],
 ['GPT-2 Tiny','chat','OpenAI 兼容','',0,['文本']],
 ['Whisper Large v3','asr','Whisper','FP16',2990,['转写']],
 ['VoxCPM 1.5','tts','VoxCPM','FP16',3560,['配音','音色设计']]
].map(([name,kind,engine,quant,sizeMiB,caps],i)=>({id:'review-'+i,name,kind,engine,engineId:'engine'+i,engineAvailable:true,port:i<2?8100+i:undefined,format:i<2?'GGUF':i===2?'HTTP':'Safetensors',source:i===2?'http':'local',remote:i===2?'tiny':'',quant,quantSource:quant?'文件元数据':'外部服务',sizeMiB,caps,path:i===2?'':'D:/Models/'+name,online:i===0||i===2,managed:i===0,serviceDetail:i===2?'服务已连接':'',lastUsed:previewTime-i*3600000,batch:i>2,need:sizeMiB,metadata:{}}))
const hwDemo={version:'0.4.4',models:catalogDemo,engines:catalogDemo.map((m,i)=>({id:m.engineId,name:m.engine,adapter:i<2?'llama.cpp':'http',available:true})),voices:[],system:{cpus:[{name:'工作站 · 16 核',usage:22,mhz:4100}],total:65536,free:38700},gpu:{devices:[{name:'GPU 0 · 24 GiB',total:24576,free:5120,usage:48,temp:56,power:158}]},workspaceDefault:'D:/Studio/海岸纪录片'}
const snapshotDemo={afterTokens:4096,beforeTokens:4096,reserveOutput:1024,capacity:8192,capacitySource:'engine-declared',estimated:true,policy:'smart',after:{system:768,tools:256,history:2800,current:272,attachments:0}}
const usageDemo={prompt_tokens:3000,completion_tokens:720,total_tokens:3720,cached_tokens:1920}
const chatDemo=[
 ['shore','海岸纪录片 · 旁白','帮我把潮汐观测记录写成一段克制的纪录片旁白。','早上五点，海水退到礁石的另一边。观察员沿着昨天留下的标记，逐一记录潮池的水温。'],
 ['shore','海岸纪录片 · 旁白','开场再短一点，保留环境声。帮我标出三个画面的切换点。','建议让第一句旁白在画面开始 **4 秒后** 进入。\n\n| 时间 | 画面 | 声音 |\n| --- | --- | --- |\n| 00:00 | 清晨的海面 | 保留浪声 |\n| 00:04 | 退潮后的岩石 | 旁白进入 |\n| 00:12 | 记录本特写 | 铅笔划过纸面 |\n\n**旁白**　海水退去，岩石间留下许多小小的海。'],
 ['notes','外景收音清单','明早要带哪些录音设备？','请带上立体声麦克风、防风罩和备用电池。每个机位留一分钟纯环境声。'],
 ['story','分镜脚本与镜头时长','整理成拍摄提纲。','从海岸全景切到潮池，最后停在记录本上。'],
 ['cuts','周三剪辑会议','整理会议记录。','周五交付粗剪版，先确认字幕的时间码。'],
 ['titles','片尾字幕校对','检查片尾字幕。','已按职务整理字幕顺序。']
].map(([session,title,q,text],i)=>({id:'shot'+i,state:'done',created:previewTime+i*5000,started:previewTime+i*5000,ended:previewTime+i*5000+4360,input:{title,session,kind:'chat',model:'review-0',messages:[{role:'user',content:q}]},result:{text,usage:usageDemo,first_ms:320,wall_s:4.36,tokens:720},context:snapshotDemo})).reverse()
const demoRun={id:'run01',session:'audit',mode:'agent',model:'review-0',prompt:'检查分镜与字幕时间码，列出需要调整的位置。',state:'done',turn:2,toolCalls:2,created:previewTime,ended:previewTime+8900,permission:{mode:'directory'},result:{text:'检查完成。**第 12 条字幕** 比镜头切点早了 0.4 秒。建议把入点移到 00:32.800，出点保持不变。\n\n其余 35 条字幕与分镜一致，原文件已保留。'},steps:[
 {type:'model',text:'我会先查看工作区，再核对字幕和分镜。',usage:usageDemo,floor:310},
 {type:'tool',name:'list_dir',title:'查看工作区',args:{path:'.'},summary:'2 项',output:{entries:[{name:'海岸.srt'},{name:'分镜.md'}]}},
 {type:'tool',name:'read_file',title:'读取海岸.srt',args:{path:'海岸.srt'},summary:'读取 2 行 · 海岸.srt',output:{lines:2,content:'12\n00:32.400 → 00:35.000'}},
 {type:'model',text:'已核对字幕入点。',usage:usageDemo,floor:330}
].map((s,i)=>({...s,id:'step-'+i,turn:i===3?2:1,seq:i+1,status:'done',started:previewTime+i*2100,ended:previewTime+i*2100+1900,durationMs:1900}))}
chatDemo.unshift({...chatDemo[0],id:'audit-snapshot',input:{session:'audit',model:'review-0',kind:'chat',internal:true,agentRun:'run01'}})
if(scene==='overflow')chatDemo.unshift({...chatDemo.find(j=>j.id==='shot1'),id:'oversize',state:'failed',result:null,context:{...snapshotDemo,afterTokens:21034,over:true,after:{system:9000,tools:2000,history:9400,current:634}},error:{code:'CONTEXT_INPUT_TOO_LONG',message:'预计输入 21,034，输出预留 1,024，超过 8,192 的上下文容量。'}})
if(['jobs','monitor','unload','queue'].includes(scene)){
 chatDemo.unshift({id:'mix',state:'running',input:{kind:'benchmark',title:'字幕校对 · 吞吐测试',model:'review-0'},created:previewTime,started:previewTime,progress:{stage:'评估输出速度',current:3,total:5}})
 chatDemo.splice(1,0,{id:'transcribe',state:'queued',input:{kind:'benchmark',title:'旁白 · 推理基准测试',model:'review-1'},created:previewTime+2500})
}
const toolsDemo={baseTools:['list_dir','search_files','read_file','preview_write'],toolsets:[['write','文件写入',['write_file']],['terminal','终端命令',['run_terminal']],['moduhelm','万象坞',['list_models','list_tasks']],['transcribe','音频转写',['transcribe_file']]].map(([id,label,tools])=>({id,label,tools}))}
const policiesDemo={}
const fetch=async (path,options={})=>{
 const [route,q]=String(path).replace('/api/','').split('?')
 const body=options.body?JSON.parse(options.body):null
 const values={state:hwDemo,hardware:hwDemo,jobs:chatDemo,timeline:{},ready:{},status:{revision:1},'harness/runs':{runs:[demoRun]},'harness/tools':toolsDemo,'harness/memory':{memories:[{id:'m1',text:'旁白采用短句，时间码保留到毫秒。',owner:'audit',scope:'session',enabled:true}]},'context/versions':{versions:[]}}
 if(route==='context/policy'){
  const id=body?.session||new URLSearchParams(q).get('session')
  const p=policiesDemo[id]??={policy:'smart',autoRules:true}
  if(body)Object.assign(p,body)
  return Response.json({policy:p})
 }
 if(body&&!['ready','timeline'].includes(route))return Response.json({error:{message:'离线审核不会执行此操作。'}},{status:403})
 return Response.json(values[route]||{})
}
