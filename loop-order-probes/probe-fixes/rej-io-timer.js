// A promise is rejected in a net 'data' callback; a 1 ms timer armed there attaches the handler; the callback spins 5 ms.
const net = require('net'); const log = [];
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
process.on('unhandledRejection', e => log.push('unhandledRejection:' + e.message));
process.on('exit', code => console.log(log.join(',') + ' exit=' + code));
const server = net.createServer(s => s.write('go'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.once('data', () => {
    const p = Promise.reject(new Error('made-in-io'));
    setTimeout(() => { log.push('timeout'); p.catch(() => log.push('caught')); }, 1);
    busy(5);
    setTimeout(() => { client.destroy(); server.close(); }, 20);
  });
});
