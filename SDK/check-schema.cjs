// Only the schema keywords used in this SDK. Core enforces additional semantic rules.
const schemas=Object.fromEntries([
 'bundle.v2.json','plugin.v1.json','plugin.v2.json','settings.v2.json','bridge.v1.json','events.v1.json','contributions.v1.json','contributions.v2.json','slots.v1.json','ui-kit.v1.json','permissions.v1.json'
].map(name=>[name,require('./schema/'+name)]))
function accepts(rule,value){
 if(rule.$ref)return accepts(schemas[rule.$ref],value)
 if('const' in rule&&rule.const!==value)return false
 if(rule.enum&&!rule.enum.includes(value))return false
 const type=value===null?'null':Array.isArray(value)?'array':Number.isInteger(value)?'integer':typeof value
 if(rule.type){
  const allowed=[rule.type].flat()
  if(!allowed.includes(type)&&!(type==='integer'&&allowed.includes('number')))return false
 }
 if(rule.pattern&&!new RegExp(rule.pattern,'u').test(value))return false
 if(rule.maxLength&&Array.from(value).length>rule.maxLength)return false
 if(typeof value==='number'&&rule.minimum!==undefined&&value<rule.minimum)return false
 if(typeof value==='number'&&rule.maximum!==undefined&&value>rule.maximum)return false
 if(rule.oneOf&&rule.oneOf.filter(r=>accepts(r,value)).length!==1)return false
 if(rule.anyOf&&!rule.anyOf.some(r=>accepts(r,value)))return false
 if(rule.if&&accepts(rule.if,value)&&!accepts(rule.then,value))return false
 if(type==='object'){
  if(rule.maxProperties!==undefined&&Object.keys(value).length>rule.maxProperties)return false
  if(rule.required?.some(k=>!Object.hasOwn(value,k)))return false
  for(const [k,v] of Object.entries(value)){
   if(Object.hasOwn(rule.properties||{},k)){if(!accepts(rule.properties[k],v))return false}
   else if(rule.additionalProperties===false||typeof rule.additionalProperties==="object"&&!accepts(rule.additionalProperties,v))return false
  }
 }
 if(type==='array'){
  if(rule.maxItems!==undefined&&value.length>rule.maxItems)return false
  if(rule.uniqueItems&&new Set(value).size!==value.length)return false
  if(rule.items&&!value.every(v=>accepts(rule.items,v)))return false
  if(rule.contains&&!value.some(v=>accepts(rule.contains,v)))return false
 }
 return true
}
const valid=(schema,v)=>accepts(schemas[schema+(schema.includes('.')?'':'.v1.json')],v)
valid.accepts=accepts
module.exports=valid
if(require.main===module){
 const assert=require('node:assert/strict')
 assert.equal(accepts({type:'integer',minimum:1,maximum:128},1),true)
 assert.equal(accepts({type:'integer',minimum:1,maximum:128},128),true)
 assert.equal(accepts({type:'integer',minimum:1,maximum:128},0),false)
 assert.equal(accepts({type:'integer',minimum:1,maximum:128},129),false)
 assert.equal(accepts({type:'number',maximum:1},1),true)
 assert.equal(accepts({type:'number',maximum:1},1.01),false)
 assert.equal(accepts({type:'object',maxProperties:2},{a:1,b:2}),true)
 assert.equal(accepts({type:'object',maxProperties:2},{a:1,b:2,c:3}),false)
 const okFiles=Object.fromEntries(Array.from({length:256},(_,i)=>['f'+i,'x']))
 const tooManyFiles={...okFiles,f256:'x'}
 const baseBundle={manifest:{schemaVersion:2,id:'demo-test',name:'Demo',version:'1.0.0',permissions:[],contributions:{web:'index.html'}},files:okFiles}
 assert.equal(valid('bundle.v2.json',baseBundle),true)
 assert.equal(valid('bundle.v2.json',{...baseBundle,files:tooManyFiles}),false)
 const baseBridge={schemaVersion:1,instance:'a'.repeat(64),method:'mh.statistics.get',params:{view:'session',limit:128,days:28}}
 assert.equal(valid('bridge.v1.json',baseBridge),true)
 assert.equal(valid('bridge.v1.json',{...baseBridge,params:{view:'session',limit:129,days:28}}),false)
 assert.equal(valid('bridge.v1.json',{...baseBridge,params:{view:'session',limit:128,days:29}}),false)
 console.log(JSON.stringify({ok:true,checked:['minimum','maximum','maxProperties','bundle.v2.json','bridge.v1.json']}))
}
