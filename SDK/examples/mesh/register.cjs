const path=require('node:path')
module.exports=()=>({declaration:require('./capability.v1.json'),engine:{id:'mesh-grid',revision:'1',executable:process.execPath,script:path.join(__dirname,'adapter.cjs')},trustNative:true})
if(require.main===module)console.log(JSON.stringify(module.exports()))
