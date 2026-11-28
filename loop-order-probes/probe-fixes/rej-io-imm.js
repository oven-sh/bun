// A promise is rejected in a net 'data' (poll-phase) callback; a setImmediate queued by the same callback attaches the handler.
const net = require('net'); const log = [];
const mode = process.argv[2] || 'listener';
if (mode === 'listener') process.on('unhandledRejection', e => log.push('unhandledRejection:' + e.message));
process.on('exit', code => console.log(log.join(',') + ' exit=' + code));
const server = net.createServer(s => s.write('go'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.once('data', () => {
    const p = Promise.reject(new Error('made-in-io'));
    setImmediate(() => { log.push('immediate'); p.catch(() => log.push('caught')); });
    setTimeout(() => { client.destroy(); server.close(); }, 20);
  });
});
