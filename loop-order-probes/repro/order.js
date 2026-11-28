const net = require('net'); const log = [];
const server = net.createServer(socket => socket.end('x'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('data', () => {
    setTimeout(() => log.push('timeout'), 1);
    setImmediate(() => log.push('immediate'));
    const end = performance.now() + 5; while (performance.now() < end);
  });
  client.on('close', () => { server.close(); setTimeout(() => console.log(log.join(',')), 20); });
});
