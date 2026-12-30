(()=>{
 const root=document.documentElement
 const themes=['深灰','云白','暖砂','松林','雾蓝','高对比']
 function apply(value){
  root.classList.add('mh')
  if(themes.includes(value?.themeId))root.dataset.theme=value.themeId
  root.classList.toggle('no-motion',value?.reducedMotion===true)
 }
 apply({themeId:'深灰'})
 addEventListener('message',e=>{
  if(e.source===parent&&e.data?.type==='mh:host-env')apply(e.data.appearance||e.data)
 })
})()