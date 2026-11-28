// due-timer variant: the slot between the poll and tick()'s rejection report that main already has
const net = require('net');
const out = [];
process.on('unhandledRejection', () => out.push('unhandledRejection'));
process.on('rejectionHandled', () => out.push('rejectionHandled'));
process.on('exit', () => console.log(out.join(',')));
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    const p = Promise.reject(new Error('boom'));
    setTimeout(() => {
      out.push('timeout');
      p.catch(() => {});
      server.close(); c.destroy();
    }, 1);
    const t = Date.now(); while (Date.now() - t < 5);
  });
});
