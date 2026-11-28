const out = [];
process.on('unhandledRejection', () => out.push('unhandledRejection'));
process.on('rejectionHandled', () => out.push('rejectionHandled'));
process.on('exit', () => console.log(out.join(',')));
const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open(s) { s.write('x'); }, data() {} } });
Bun.connect({ hostname: '127.0.0.1', port: listener.port, socket: {
  data(s) {
    const p = Promise.reject(new Error('boom'));
    setImmediate(() => { out.push('immediate'); p.catch(() => {}); s.end(); listener.stop(true); });
  },
}});
