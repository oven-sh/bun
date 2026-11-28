const tls = require('tls'), net = require('net'), fs = require('fs');
const K = '/workspace/bun/test/js/node/test/fixtures/keys/';
const server = tls.createServer({ key: fs.readFileSync(K + 'agent1-key.pem'), cert: fs.readFileSync(K + 'agent1-cert.pem') }, s => { s.on('error', () => {}); s.write('go'); });
server.listen(0, '127.0.0.1', () => {
  const raw = net.connect(server.address().port, '127.0.0.1');
  raw.on('close', () => { Error.stackTraceLimit = 30; console.log('RAW CLOSE\n' + new Error().stack); });
  const t = tls.connect({ socket: raw, rejectUnauthorized: false });
  t.on('close', () => { console.log('TLS CLOSE\n' + new Error().stack); });
  t.on('error', () => {});
  t.once('data', () => {
    t.destroy();
    setTimeout(() => { server.close(); process.exit(0); }, 100);
  });
});
