// Service descriptors are assets in ordinary v2 packages, independent of an active panel.
const text='text/plain',json='application/json'
const pack=(id,contract,operation,extra={})=>{
 const service={contract,major:1,operation,input:text,output:text,timeoutMs:15000,...extra}
 return {manifest:{id,name:id,version:'1.0.0',schemaVersion:2,permissions:['tools.execute'],contributions:{web:'index.html'}},
  files:{'index.html':'<p>Local service · '+id+'</p>','service.v1.json':JSON.stringify(service)}}
}
module.exports={pack,bundles:[
 pack('document','document','pipeline',{steps:['extract@1','ocr@1','example.proofread@1','summary@1']}),
 pack('extract','extract','replace',{from:'[document]',to:''}),
 pack('summary','summary','summary',{input:json}),
 pack('ocr-a','ocr','replace',{from:'[scan]',to:'错別字'}),
 pack('ocr-b','ocr','replace',{from:'[scan]',to:'的的'})
]}
