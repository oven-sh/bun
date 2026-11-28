const fs = require('fs'); const net = require('net'); const log = [];
const server = net.createServer(s => s.end());
server.listen(0, '127.0.0.1', () => {
  fs.stat('.', () => {
    const client = net.connect(server.address().port, '127.0.0.1');
    client.on('connect', () => log.push('connect'));
    setImmediate(() => log.push('immediate'));
    client.on('close', () => { console.log(log.join(',')); server.close(); });
    client.resume();
  });
});
