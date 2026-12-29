const sampleRows=[['shore','海岸纪录片 · 旁白'],['audit','字幕时间码复核'],['notes','外景收音清单'],['story','分镜脚本与镜头时长'],['cuts','周三剪辑会议'],['titles','片尾字幕校对'],['empty','新建聊天会话']]
S.history[0]=sampleRows.map(([id,title])=>({...newRow(title,0),id,titleManual:true}))
S.history[1][0].model=4;S.history[2][0].model=3;S.history[3][0].model=4
S.history[1][0].title='潮汐 · 旁白配音';S.history[1][0].draft='海水退去，岩石间留下许多小小的海。'
S.tab[0]=['trace','tools','context','agent','memory','permission','budget'].includes(scene)?1:['modes','new'].includes(scene)?6:0
if(scene==='agent'){
 demoRun.prompt='复核字幕时间码，把建议和检查结果分别保存为两份报告。'
 const outputs=[['字幕修订建议.md','第 12 条字幕入点移至 00:32.800。'],['分镜复核记录.md','其余 35 条与镜头切点一致。']]
 Object.assign(demoRun.steps[0],{text:'已核对字幕和分镜。接下来把时间码建议和检查结果分别写入两份报告。',reasoning:'第 12 条字幕需要调整入点，出点保持不变。',toolCalls:outputs.map(()=>({name:'write_file'}))})
 outputs.forEach(([path,text],i)=>Object.assign(demoRun.steps[i+1],{name:'write_file',title:'写入文件 · '+path,args:{path,content:text},summary:'已保存',output:{path,created:true,addedLines:1,diff:'+'+text}}))
 demoRun.result.text='已保存两份报告。**第 12 条字幕**比镜头切点早了 0.4 秒，建议把入点移到 00:32.800。原字幕文件已保留。'
}
S.stars[0]=true;S.ui.theme=window.reviewTheme;S.agentMode.audit='agent';S.harnessRuns.audit=['run01'];harnessRuns.run01=demoRun
S.pair=['shore','notes'];S.history[0][2].model=1
S.last='0';await boot()
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
const trigger=a=>{const el=document.querySelector('[data-a="'+a+'"]');if(!el)throw Error('入口缺失 '+a);el.click()}
switch(scene){
 case 'tabs':{
  const first=dock.getPanel('shore')
  for(let n=1;n<30;n++){
   const row={...newRow('分镜讨论 · 第 '+String(n).padStart(2,'0')+' 场',0),id:'tab'+n}
   S.history[0].push(row);add(row.id,first,'within')
  }
  first.api.setActive();point('shore');render();break
 }
 case 'dual':restore('1');break
 case 'audio':restore('2');break
 case 'monitor':restore('3');break
 case 'settings':settingsTab=1;settings();break
 case 'general':settings();break
 case 'dock':case 'voices':case 'asr':case 'synth':case 'bench':openTool(scene);break
 case 'models':list();break
 case 'new':menu();break
 case 'modes':trigger('agentModes');break
 case 'params':trigger('right');break
 case 'views':views();break
 case 'jobs':utility('jobs');break
 case 'queue':tasksView();break
 case 'load':initLoad(1);break
 case 'unload':restore('1');eject(0,true);break
 case 'instances':list(true);break
 case 'permission':trigger('harnessPerm');break
 case 'commands':commands();break
 case 'context':case 'trace':case 'tools':trigger('harnessInfo:'+scene+'|audit');break
 case 'budget':trigger('harnessInfo:context|audit');await new Promise(resolve=>requestAnimationFrame(resolve));trigger('ctxBudget');break
 case 'agent':document.querySelector('.harnessProcess summary')?.click();break
 case 'memory':await harnessOpenView('memory|audit');break
 case 'stats':case 'tokens':case 'peek':trigger('insight:'+(scene==='peek'?'context':scene));break
}
window.addEventListener('message',e=>{if(e.source===parent&&e.data.theme){S.ui.theme=e.data.theme;applyLook();const field=document.querySelector('[data-ui=theme]');if(field)field.value=e.data.theme}})
document.body.dataset.ready=scene
parent.postMessage({ready:scene},'*')
