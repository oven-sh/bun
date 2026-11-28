const net = require('net');
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    const p = Promise.reject(new Error('boom'));
    setTimeout(() => {
      process._rawDebug('TIMER-RAN');
      p.catch(() => {});
      server.close(); c.destroy();
    }, 1);
    const t = Date.now(); while (Date.now() - t < 5);
  });
});
