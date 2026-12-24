const { start } = require('./helper.cjs')
start(async ({ proc, call, pause }) => {
  for (let i = 0; i < 75; i++) {
    const { ui } = await call('/api/status')
    if (ui) {
      let system,gpu
      for(let k=0;k<25;k++){
        ;({system,gpu}=await call('/api/hardware'))
        if(system?.total && system?.cpus?.length)break
        await pause(500)
      }
      if(!system?.total)throw Error('No memory counters')
      console.log('Hardware',system?.cpus?.length,'CPU sockets,',system?.total,'MiB RAM,',gpu?.devices?.length,'NVIDIA GPUs')
      console.log(
        'Native Tauri WebView2 connected to local core. PID',
        proc.pid,
      )
      return
    }
    await pause(300)
  }
  throw Error('WebView did not signal ready')
}, '--background')
