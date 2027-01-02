module.exports=header=>{
 const palettes={
 '云白':['#ffffff','#f6f8fc','#edf1f6','#d5dce7','#566781','#202c42','#245dba','#dceaff','#2361c8','#04735e','#ae3532','#93551a'],
 '暖砂':['#fffdf8','#f7f4ec','#f0ece0','#dcd5c6','#776b5b','#3b352c','#93502d','#f2e3d0','#994820','#277160','#a83637','#92500f'],
 '松林':['#101a18','#16211f','#1f302d','#334742','#a3b9b2','#e5f5ef','#72d6b4','#21473e','#24755b','#72d6b4','#ff9b9e','#ffce8f'],
 '雾蓝':['#182331','#202e3f','#2a394c','#3d5169','#abbaD1','#e6efff','#96caff','#344e70','#3365b5','#7fe1d0','#ff9b9e','#ffce8f'],
 '高对比':['#000','#070707','#161616','#687584','#d9e0ee','#fff','#a6d4ff','#113d72','#104eb3','#79ffcb','#ff9898','#ffdb84']}
 const classify=h=>{
  let [r,g,b]=h.match(/../g).map(x=>parseInt(x,16)),m=Math.max(r,g,b),n=Math.min(r,g,b),l=(r+g+b)/3
  if(m-n>41){
   if(m===r)return g-b>18?11:10
   if(g-r>35&&g>=b-12)return 9
   if(b-r>40)return b<137&&r<72?7:r<110&&b>157?8:6
  }
  return l<24?0:l<33?1:l<47?2:l<100?3:l<181?4:5
 }
// The v0.3.3 chatbox uses translucent gradients and shadows, which cannot be
// recoloured by the #rrggbb replacement above. Keep its palette semantic and
// derive every variable from the active theme instead of baking dark slate in.
 const rgb=h=>{let x=h.replace('#','');if(x.length===3)x=x.split('').map(c=>c+c).join('');return x.match(/../g).map(v=>parseInt(v,16))}
 const rgba=(h,a)=>`rgba(${rgb(h).join(',')},${a})`;
 const chatVars=(c,light)=>{
  const [p0,p1,p2,p3,p4,p5,p6,p7,p8,p9,p10,p11]=c
  return `
 --ch-c-bg1:${light?rgba(p0,1):rgba(p2,.97)};
 --ch-c-bg2:${light?rgba(p1,1):rgba(p1,.98)};
 --ch-c-border:${rgba(p3,light?.6:.42)};
 --ch-c-border-focus:${rgba(p6,.64)};
 --ch-c-shadow:${light?`0 18px 46px ${rgba(p5,.14)},inset 0 1px 0 ${rgba(p0,.9)}`:`0 24px 70px rgba(0,0,0,.38),inset 0 1px 0 ${rgba(p5,.045)}`};
 --ch-c-shadow-focus:${light?`0 18px 48px ${rgba(p5,.16)},0 0 0 3px ${rgba(p8,.1)},inset 0 1px 0 ${rgba(p0,.95)}`:`0 24px 72px rgba(0,0,0,.45),0 0 0 3px ${rgba(p8,.1)},inset 0 1px 0 ${rgba(p5,.055)}`};
 --ch-c-text:${p5};
 --ch-c-placeholder:${rgba(p4,light?.85:.65)};
 --ch-c-caret:${p6};
 --ch-thumb-border:${rgba(p4,.3)};
 --ch-thumb-shadow:${light?`0 5px 16px ${rgba(p5,.12)}`:'0 5px 16px rgba(0,0,0,.22)'};
 --ch-rm-bg:${p2};
 --ch-rm-border:${rgba(p4,.3)};
 --ch-rm-color:${p5};
 --ch-rm-hover:${p7};
 --ch-rm-shadow:${light?`0 3px 9px ${rgba(p5,.16)}`:'0 3px 9px rgba(0,0,0,.35)'};
 --ch-file-bg:${rgba(p5,.04)};
 --ch-file-border:${rgba(p4,.24)};
 --ch-file-color:${rgba(p5,.82)};
 --ch-file-hover:${rgba(p7,.6)};
 --ch-icon-border:${rgba(p4,.25)};
 --ch-icon-bg:${rgba(p5,.025)};
 --ch-icon-color:${rgba(p5,.82)};
 --ch-icon-hover-color:${p5};
 --ch-icon-hover-bg:${rgba(p5,.075)};
 --ch-icon-hover-border:${rgba(p4,.4)};
 --ch-mode-color:${rgba(p5,.86)};
 --ch-mode-hover-bg:${rgba(p7,.55)};
 --ch-mode-hover-color:${p5};
 --ch-mode-icon:${p4};
 --ch-mode-chevron:${rgba(p4,.8)};
 --ch-send-bg:${p8};
 --ch-send-color:#fff;
 --ch-send-shadow:0 5px 16px ${rgba(p8,.34)};
 --ch-send-shadow-hover:0 6px 20px ${rgba(p8,.42)};
 --ch-telemetry:${p4};
 --ch-telemetry-hover-bg:${rgba(p7,.55)};
 --ch-telemetry-hover-color:${p5};
 --ch-telemetry-icon:${rgba(p4,.9)};
 --ch-telemetry-sub:${rgba(p4,.8)};
 --ch-ring:${p6};
 --ch-ring-track:${rgba(p4,.22)};
 --ch-card-bg1:${light?rgba(p0,1):rgba(p2,.96)};
 --ch-card-bg2:${light?rgba(p1,1):rgba(p1,.98)};
 --ch-card-border:${rgba(p3,.5)};
 --ch-card-shadow:${light?`0 18px 44px ${rgba(p5,.16)},0 2px 6px ${rgba(p5,.08)}`:'0 24px 64px rgba(0,0,0,.48),0 2px 6px rgba(0,0,0,.28)'};
 --ch-card-text:${p5};
 --ch-card-title:${p5};
 --ch-card-icon:${p4};
 --ch-card-main:${p5};
 --ch-card-out:${p4};
 --ch-card-out-hover-bg:${rgba(p5,.07)};
 --ch-card-out-hover-color:${p5};
 --ch-card-rule:${rgba(p5,.09)};
 --ch-card-label:${p4};
 --ch-card-val:${p5};
 --ch-card-hero-small:${p4};
 --ch-card-bar-bg:${rgba(p4,.18)};
 --ch-card-bar-from:${p8};
 --ch-card-bar-to:${p6};
 --ch-card-foot:${rgba(p4,.85)};
 `
 }
 const shimmerVars=(c,light)=>{
  const [p0,p1,p2,p3,p4,p5,p6,p7,p8]=c
  return `--shimmer-base:${light?rgba(p4,.78):rgba(p4,.86)};--shimmer-mid:${light?rgba(p6,.72):rgba(p5,.78)};--shimmer-peak:${light?p8:'#ffffff'};--scan-bar:${p8};--scan-bar-peak:${p6};`
 }
 return header.replace(/<style>([\s\S]*?)<\/style>/g,(_,css)=>'<style>'+css.replace(/#([\da-f]{6})(?![\da-f])/ig,(m,v)=>'var(--p'+classify(v)+','+m+')')+'</style>').replace('</head>',()=>'<style>'+Object.entries(palettes).map(([theme,colors])=>':root[data-theme="'+theme+'"]{color-scheme:'+(theme==='云白'||theme==='暖砂'?'light':'dark')+';'+colors.map((v,i)=>'--p'+i+':'+v).join(';')+'}').join('')+`
:root{--shimmer-base:#8b97aa;--shimmer-mid:#c5cedc;--shimmer-peak:#ffffff;--scan-bar:#376fde;--scan-bar-peak:#83b0ff;--ch-c-bg1:rgba(22,34,51,.97);--ch-c-bg2:rgba(16,26,40,.98);--ch-c-border:rgba(130,159,201,.23);--ch-c-border-focus:rgba(104,151,250,.62);--ch-c-shadow:0 24px 70px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.045);--ch-c-shadow-focus:0 24px 72px rgba(0,0,0,.45),0 0 0 3px rgba(78,127,238,.09),inset 0 1px 0 rgba(255,255,255,.055);--ch-c-text:#e7effa;--ch-c-placeholder:#6f849e;--ch-c-caret:#86adff;--ch-thumb-border:rgba(255,255,255,.14);--ch-thumb-shadow:0 5px 16px rgba(0,0,0,.22);--ch-rm-bg:#2b3748;--ch-rm-border:rgba(255,255,255,.22);--ch-rm-color:#e7f0fc;--ch-rm-hover:#41526b;--ch-rm-shadow:0 3px 9px rgba(0,0,0,.35);--ch-file-bg:rgba(255,255,255,.04);--ch-file-border:rgba(144,172,211,.2);--ch-file-color:#c5d4e6;--ch-file-hover:rgba(255,255,255,.075);--ch-icon-border:rgba(144,172,211,.19);--ch-icon-bg:rgba(255,255,255,.025);--ch-icon-color:#c1d1e5;--ch-icon-hover-color:#f1f7ff;--ch-icon-hover-bg:rgba(255,255,255,.075);--ch-icon-hover-border:rgba(145,178,228,.36);--ch-mode-color:#c7d6e9;--ch-mode-hover-bg:rgba(255,255,255,.065);--ch-mode-hover-color:#f2f7ff;--ch-mode-icon:#9fb5d0;--ch-mode-chevron:#7a90ab;--ch-send-bg:#5b91ff;--ch-send-color:#fff;--ch-send-shadow:0 5px 16px rgba(62,114,238,.34);--ch-send-shadow-hover:0 6px 20px rgba(71,124,247,.42);--ch-telemetry:#8ea4be;--ch-telemetry-hover-bg:rgba(129,160,205,.075);--ch-telemetry-hover-color:#e8f1fd;--ch-telemetry-icon:#8198b4;--ch-telemetry-sub:#7890aa;--ch-ring:#7da6ff;--ch-ring-track:rgba(137,160,186,.22);--ch-card-bg1:#172334;--ch-card-bg2:#111b29;--ch-card-border:rgba(132,159,198,.22);--ch-card-shadow:0 24px 64px rgba(0,0,0,.48),0 2px 6px rgba(0,0,0,.28);--ch-card-text:#e7effa;--ch-card-title:#eef5ff;--ch-card-icon:#b2c5dc;--ch-card-main:#f0f6ff;--ch-card-out:#8da4bf;--ch-card-out-hover-bg:rgba(255,255,255,.07);--ch-card-out-hover-color:#f0f6ff;--ch-card-rule:rgba(255,255,255,.075);--ch-card-label:#90a6c0;--ch-card-val:#eaf2fd;--ch-card-hero-small:#8fa5bf;--ch-card-bar-bg:rgba(128,157,193,.16);--ch-card-bar-from:#5b8cf5;--ch-card-bar-to:#7ca8ff;--ch-card-foot:#788da7}
${Object.entries(palettes).map(([theme,colors])=>':root[data-theme="'+theme+'"]{'+shimmerVars(colors,theme==='云白'||theme==='暖砂')+chatVars(colors,theme==='云白'||theme==='暖砂')+'}').join('')}
:root:is([data-theme=云白],[data-theme=暖砂]) body{color:var(--p5);background:var(--p0);color-scheme:light}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(input,textarea,select,button,.dv-tab,.dv-tabs-and-actions-container){color:var(--p5)}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(.dv-tabs-and-actions-container,.dv-tab,.dv-groupview){background:var(--p1)!important}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(.dv-active-tab,.dv-active-group .dv-active-tab){background:var(--p0)!important;color:var(--p6)!important}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(.modal,.win7,.quickBox,.modelMenu){box-shadow:0 12px 35px #172b441c,0 2px 6px #172b4412}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(.user.msg,.record.current,.choice.highlight,.choice:hover,.sel,.viewName,.piece,button:hover:not(.primary,.danger)){background:var(--p7)!important;color:var(--p5)!important;text-shadow:none}
:root:is([data-theme=云白],[data-theme=暖砂]) .settingsBody .prefNav button:not(.sel):hover{background:var(--p2)!important;color:var(--p5)!important}
:root:is([data-theme=云白],[data-theme=暖砂]) .settingsBody .prefNav button.sel,:root:is([data-theme=云白],[data-theme=暖砂]) .settingsBody .prefNav button.sel:hover{background:var(--p7)!important;color:var(--p6)!important}
:root:is([data-theme=云白],[data-theme=暖砂]) :is(.msg,.msg strong,.msg p,.choice b,.record button,.last7,.piece span){color:var(--p5)!important;text-shadow:none}
:root:is([data-theme=云白],[data-theme=暖砂]) .localMask{background:#9cb2ca40}
:root[data-theme] button.primary{background:var(--p8,#376fde);color:white}
:root[data-theme] button.danger{background:#b53341;color:white}
:root[data-theme] .piece.chosen{outline:2px solid var(--p6,#8dbbff);outline-offset:-2px}
</style></head>`)
}
