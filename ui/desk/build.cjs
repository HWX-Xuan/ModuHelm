const fs=require('fs'),path=require('path')
const React=require('react'),lucide=require('lucide-react'),{renderToStaticMarkup}=require('react-dom/server')
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8')
const sources=['api','app','shell','panels','picker','load','events','performance','quick','control','preferences','cloud','editor','six','windows','extras','timeline7','audio','workbench','insights','harness','desktop','richdraft','workspace','conversations','library','plugins','capabilities','control-api','folds','daily-shell']
const slotsSchema=JSON.parse(fs.readFileSync(path.join(__dirname,'../../SDK/schema/slots.v1.json'),'utf8'))
const slotIcons=slotsSchema?.items?.properties?.icon?.enum||[]
const source=sources.map(f=>read(f+'.js')).join('\n')
const glyphs=new Set([...require('./icons.json'),...slotIcons,...Array.from(source.matchAll(/['"]([A-Z][A-Za-z0-9]*)['"]/g),m=>m[1])])
const icons={}
for(const key of glyphs)if(lucide[key]?.render)icons[key]=renderToStaticMarkup(React.createElement(lucide[key]))
icons.Eject??=icons.ChevronUp
for(const key of ['X','Eject','Minus','Square',...slotIcons])if(!icons[key])throw Error('Missing icon '+key)
const md=require('esbuild').buildSync({entryPoints:['ui/desk/markdown.jsx'],bundle:true,write:false,globalName:'chatMarkdown',minify:true,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
const composer=require('esbuild').buildSync({entryPoints:['ui/desk/composer-kit.js'],bundle:true,write:false,globalName:'composerKit',minify:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
const edits=require('esbuild').buildSync({entryPoints:['SDK/edits.mjs'],bundle:true,write:false,globalName:'editKit'}).outputFiles[0].text
const js='(async()=>{\n'+edits+'\n'+md+'\n'+composer+'\nconst icons='+JSON.stringify(icons)+'\n'+source+'\nawait boot()\n})().catch(e=>{console.error(e);const p=document.createElement("p");p.style="position:fixed;top:60px;left:12px;padding:16px;background:#252931;color:white;z-index:30000";p.textContent="启动失败 · "+e.message;document.body.append(p)})'
new Function(js)
const katexDir=path.join(__dirname,'../../node_modules/katex/dist')
let katexCss=fs.readFileSync(path.join(katexDir,'katex.min.css'),'utf8').replace(/url\(fonts\/([^)]+)\)/g,(_,f)=>'url(data:font/woff2;base64,'+fs.readFileSync(path.join(katexDir,'fonts',f)).toString('base64')+')')
const css=['base','styles','six','seven','timeline7','desktop','workbench','harness','workspace','cloud','plugins'].map(f=>read(f+'.css')).join('\n')+'\n'+katexCss
const logo=fs.readFileSync('icons/sails.png').toString('base64')
const antiFlash='<script>(function(){try{var m={"深灰":"#13161b","云白":"#ffffff","暖砂":"#fffdf8","松林":"#101a18","雾蓝":"#182331","高对比":"#000000"};var t="",b="";var s=JSON.parse(localStorage.getItem("ModuHelm-theme-surface")||"null");if(s&&s.bg){t=s.themeId||"";b=s.bg}else{var d=JSON.parse(localStorage.getItem("ModuHelm-desktop-02")||"null");t=d&&d.ui&&d.ui.theme||"";if(t==="跟随系统")t=matchMedia("(prefers-color-scheme:dark)").matches?"深灰":"云白";b=m[t]||""}if(t)document.documentElement.dataset.theme=t;if(b){document.documentElement.style.backgroundColor=b;document.documentElement.style.colorScheme=(t==="云白"||t==="暖砂")?"light":"dark"}}catch(e){}})()</script>'
const head=require('./palette.cjs')('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'+antiFlash+'<meta name="viewport" content="width=device-width,initial-scale=1"><title>ModuHelm 万象坞</title><link id="sails" rel="icon" href="data:image/png;base64,'+logo+'"><style>'+css+'</style></head>')
const body='<body><div id="app"><header id="top"></header><div id="dock"></div><footer id="foot"></footer></div><div id="layer" class="layer" hidden></div><div id="toast" class="toast" role="status" hidden></div><input id="file" type="file" hidden><audio id="audio"></audio>'
fs.writeFileSync('dist/desk.html',head+body+'<script>'+read('dockview-core.min.js')+'</script><script>'+js.replaceAll('</script>','<\\/script>')+'</script></body></html>')
