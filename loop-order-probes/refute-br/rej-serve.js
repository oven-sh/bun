const out = [];
process.on('unhandledRejection', () => out.push('unhandledRejection'));
process.on('rejectionHandled', () => out.push('rejectionHandled'));
process.on('exit', () => console.log(out.join(',')));
const server = Bun.serve({
  port: 0,
  fetch() {
    const p = Promise.reject(new Error('boom'));
    setImmediate(() => { out.push('immediate'); p.catch(() => {}); server.stop(true); });
    return new Response('ok');
  },
});
fetch(`http://localhost:${server.port}/`).then(r => r.text());
