const net = require('net'); const log = [];
const server = net.createServer(socket => socket.write('x'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('data', () => {
    setTimeout(() => { log.push('timeout'); console.log(log.join(',')); server.close(); }, 1);
    client.destroy();
    const end = performance.now() + 5; while (performance.now() < end);
  });
  client.on('close', () => log.push('close'));
});
