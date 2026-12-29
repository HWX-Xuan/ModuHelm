const fs=require('fs'),read=f=>fs.readFileSync(f,'utf8')
const js=read('gallery.js').replace('/* patterns */',()=>read('patterns.js')).replace('/* interaction */',()=>read('interaction.js')).replace('/* components */',()=>read('components.js'))
if(!fs.existsSync('assets.json')||process.argv.includes('--refresh')){
 const root=fs.existsSync('../../ui/desk')?'../..':'../LocalDock'
 const req=require('module').createRequire(require('path').resolve(root,'package.json'))
 const {renderToStaticMarkup}=req('react-dom/server'),React=req('react'),lucide=req('lucide-react')
 const icons={}
 for(const name of [...new Set([...js.matchAll(/'([A-Z][A-Za-z0-9]+)'/g)].map(m=>m[1]).concat('Search','X'))]){
  if(name!=='Icon'&&lucide[name]?.render)icons[name]=renderToStaticMarkup(React.createElement(lucide[name],{'aria-hidden':true}))
 }
 console.log('icons',Object.keys(icons).join(','))
 fs.writeFileSync('assets.json',JSON.stringify({icons,logo:'data:image/png;base64,'+fs.readFileSync(root+'/icons/icon.png').toString('base64'),license:read(root+'/node_modules/lucide-react/LICENSE')}))
}
const data=read('assets.json'),{icons,logo}=JSON.parse(data)
new Function(js)
const html=`<!DOCTYPE html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'">
<title>ModuHelm 万象坞 · 组件展示中心</title><link rel="icon" href="${logo}">
<style>${read('moduhelm.css')}
${read('gallery.css')}
${read('patterns.css')}
${read('components.css')}</style>
<body class="mh"><div id="overlay" data-do="hideNav" hidden></div>
<aside id="sidebar"><label id="find">${icons.Search}<input type="search" id="query" aria-label="搜索组件" placeholder="搜索组件" autocomplete="off"><kbd>Ctrl K</kbd></label><nav id="nav" aria-label="组件分类"></nav><div id="bottom"></div></aside>
<header id="top" class="spread"></header><main><div id="content"></div></main>
<div id="toast" role="status" hidden></div>
<dialog id="dlg" aria-labelledby="dialogTitle"></dialog>
<script>const {icons,logo,license}=${data}</script>
<script id="js">${js}</script></body></html>`
fs.writeFileSync('index.html',html)
