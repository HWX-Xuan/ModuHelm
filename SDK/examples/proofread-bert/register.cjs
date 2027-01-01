const path=require('node:path')
module.exports=function registration(){
 return {declaration:require('./capability.v1.json'),model:{id:'bert-fixture',name:'BERT 校对 · 确定性示例',revision:'1'},
  engine:{id:'bert-local',revision:'1',executable:process.execPath,script:path.join(__dirname,'adapter.cjs')},trustNative:true}
}
if(require.main===module)console.log(JSON.stringify(module.exports()))
