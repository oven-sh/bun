const net = require('net');
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    const p = Promise.reject(new Error('boom'));
    setImmediate(() => {
      console.log('immediate');
      p.catch(() => {});
      setTimeout(() => { server.close(); c.destroy(); }, 20);
    });
  });
});
