// Dependency-free smoke checks for the specific keywords used by our schemas (v1 & v2).
// This is not a general-purpose JSON Schema implementation.
const assert=require('node:assert/strict')
const schemas=Object.fromEntries([
 'plugin.v1.json','plugin.v2.json','settings.v2.json','bridge.v1.json','events.v1.json','contributions.v1.json','contributions.v2.json','slots.v1.json','ui-kit.v1.json','permissions.v1.json'
].map(name=>[name,require('../SDK/schema/'+name)]))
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
 if(rule.oneOf&&rule.oneOf.filter(r=>accepts(r,value)).length!==1)return false
 if(rule.anyOf&&!rule.anyOf.some(r=>accepts(r,value)))return false
 if(rule.if&&accepts(rule.if,value)&&!accepts(rule.then,value))return false
 if(type==='object'){
  if(rule.required?.some(k=>!Object.hasOwn(value,k)))return false
  for(const [k,v] of Object.entries(value)){
   if(Object.hasOwn(rule.properties||{},k)){if(!accepts(rule.properties[k],v))return false}
   else if(rule.additionalProperties===false)return false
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
module.exports=valid
if(require.main===module){
 for(const name of ['hello-plugin','local-tool','jiqimao-widget','context-insights']){
  const m=require('../SDK/examples/'+name+'/plugin.json')
  const schemaName=m.schemaVersion===2?'plugin.v2.json':'plugin.v1.json'
  assert(valid(schemaName,m),'sample '+name+' failed '+schemaName)
  assert(!valid(schemaName,{...m,id:'../x'}))
  assert(!valid(schemaName,{...m,permissions:['unknown']}))
  assert(!valid(schemaName,{...m,source:'official'}))
 }
 const msg={schemaVersion:1,instance:'0'.repeat(64),method:'mh.context',params:{}}
 assert(valid('bridge',msg))
 assert(!valid('bridge',{...msg,method:'mh.shell'}))
 assert(!valid('bridge',{...msg,pluginId:'other'}))
 console.log('PASS plugin contract samples (v1 & v2)')
}
