// no 'unhandledRejection' listener; the program ends by itself so the exit code can be read
const net = require('net');
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    const p = Promise.reject(new Error('boom'));
    setImmediate(() => {
      process._rawDebug('IMM-RAN');
      p.catch(() => {});
      server.close(); c.destroy();
    });
  });
});
