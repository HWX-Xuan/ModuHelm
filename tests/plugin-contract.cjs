// Dependency-free smoke checks for the specific keywords used by our schemas (v1 & v2).
// This is not a general-purpose JSON Schema implementation.
const assert=require('node:assert/strict')
const valid=require('../SDK/check-schema.cjs')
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
