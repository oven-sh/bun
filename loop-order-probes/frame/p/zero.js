const net = require('net'); const log = [];
const server = net.createServer(s => s.end('x'));
server.listen(0, '127.0.0.1', () => {
  const c = net.connect(server.address().port, '127.0.0.1');
  c.on('data', () => { setTimeout(() => log.push('timeout'), 0); setImmediate(() => log.push('immediate')); });
  c.on('close', () => { server.close(); setTimeout(() => console.log(log.join(',')), 20); });
});
