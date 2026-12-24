const fs=require('node:fs'),path=require('node:path')
const crates=path.join(process.env.CARGO_HOME||'.cargo-local','registry/src')
const entries=[]
const locked=new Set(Array.from(fs.readFileSync('Cargo.lock','utf8').matchAll(/^name = "([^"]+)"\r?\nversion = "([^"]+)"/gm),m=>m[1]+'-'+m[2]))
function add(dir, name) {
 const licenses=fs.readdirSync(dir).filter(x=>/^(licen[cs]e|notice|copying|copyright)($|[.-])/i.test(x)&&fs.statSync(path.join(dir,x)).isFile())
 const text=licenses.map(x=>fs.readFileSync(path.join(dir,x),'utf8')).join('\n')
 entries.push(name+'\n'+text)
}
for (const source of fs.readdirSync(crates))for(const dir of fs.readdirSync(path.join(crates,source))) {
 if(!locked.has(dir))continue
 const p=path.join(crates,source,dir)
 const raw=fs.readFileSync(path.join(p,'Cargo.toml'),'utf8')
 const lic=raw.match(/^license\s*=\s*"(.*)"$/m)?.[1]||'see Cargo.toml'
 add(p,'Rust / '+dir+' / '+lic)
}
for(const [p,info] of Object.entries(require('../package-lock.json').packages)){
 if(p&&fs.existsSync(p))add(p,'npm / '+p+' '+info.version+' / '+info.license)
}
entries.push('dockview-core 8.11.1 / MIT\n'+fs.readFileSync('ui/desk/dockview-LICENSE.md','utf8'))
fs.writeFileSync(path.join(process.argv[2]||'portable','THIRD_PARTY.txt'),'Dependency inventory including build tools. External models and engines are not bundled.\n\n'+entries.sort().join('\n\n-------------------------------------\n\n'))
