// Reserve distinct loopback ports together. The child will bind after handoff.
const net = require('node:net')
module.exports = async function ports(count, requested = 0) {
  const active = []
  try {
    while (active.length < count) {
      const server = net.createServer()
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(requested, '127.0.0.1', resolve)
      })
      active.push(server)
    }
    return active.map(s => s.address().port)
  } finally {
    await Promise.all(active.map(s => new Promise(resolve => s.close(resolve))))
  }
}
