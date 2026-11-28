// timer armed BEFORE the poll callback (in 'connect'), comes due while the 'data' callback spins; the callback queues an immediate
const net = require('net');
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const log = [];
const server = net.createServer(s => { setTimeout(() => s.write('go'), 2); });
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('connect', () => { setTimeout(() => log.push('timeout'), 6); });
  client.once('data', () => {
    setImmediate(() => log.push('immediate'));
    busy(15);
    setTimeout(() => { console.log(log.join(',')); client.destroy(); server.close(); }, 50);
  });
});
