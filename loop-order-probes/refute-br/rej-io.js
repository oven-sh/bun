const net = require('net');
const out = [];
process.on('unhandledRejection', () => out.push('unhandledRejection'));
process.on('rejectionHandled', () => out.push('rejectionHandled'));
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    const p = Promise.reject(new Error('boom'));
    setImmediate(() => {
      out.push('immediate');
      p.catch(() => {});
      setTimeout(() => { console.log(out.join(',')); server.close(); c.destroy(); }, 20);
    });
  });
});
