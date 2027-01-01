// Deterministic protocol fixture. Replace the rule table with inference for a real checkpoint.
const {text,revision,parameters}=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
const edits=[]
const rules=[['错別字','错别字',.97,'简体字形'],['別','别',.83,'单字规范'],['的的','的',.91,'重复用字'],['因该','应该',.74,'常见误写']]
if(!parameters.protectNames)rules.push(['小明','晓明',.89,'姓名候选'])
for(const [word,replacement,confidence,reason] of rules){
 if(confidence<parameters.threshold)continue
 for(let i=text.indexOf(word);i>=0;i=text.indexOf(word,i+word.length)){
  const start=Buffer.byteLength(text.slice(0,i))
  edits.push({start,end:start+Buffer.byteLength(word),replacement,confidence,reason})
 }
}
console.log(JSON.stringify({output:{sourceRevision:revision,encoding:'utf-8',edits},accepted:parameters,verified:parameters}))
