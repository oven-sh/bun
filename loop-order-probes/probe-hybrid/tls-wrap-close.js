// TLS socket over an existing net.Socket; destroy the TLS socket inside an I/O callback.
// Order of the two 'close' events, an immediate queued after destroy(), and a due 1 ms timer.
const tls = require('tls'), net = require('net'), fs = require('fs');
const K = '/workspace/bun/test/js/node/test/fixtures/keys/';
const log = [];
const server = tls.createServer({ key: fs.readFileSync(K + 'agent1-key.pem'), cert: fs.readFileSync(K + 'agent1-cert.pem') }, s => { s.on('error', () => {}); s.write('go'); });
server.listen(0, '127.0.0.1', () => {
  const raw = net.connect(server.address().port, '127.0.0.1');
  raw.on('close', () => log.push('raw-close'));
  const t = tls.connect({ socket: raw, rejectUnauthorized: false });
  t.on('close', () => log.push('tls-close'));
  t.on('error', () => {});
  t.once('data', () => {
    setTimeout(() => { log.push('timeout'); }, 1);
    const which = process.argv[2] || 'tls';
    if (which === 'tls') t.destroy(); else raw.destroy();
    setImmediate(() => log.push('immediate'));
    const end = performance.now() + 5; while (performance.now() < end);
    setTimeout(() => { console.log(log.join(',')); server.close(); process.exit(0); }, 100);
  });
});
