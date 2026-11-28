// In a poll-dispatched JS callback: queue a nextTick, a microtask, an immediate and a 1 ms timer, then spin 5 ms.
// node: tick,micro,immediate,timeout.  'timeout' before 'micro' would mean the callback's exit is not a checkpoint.
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const which = process.argv[2];
const log = []; let done = false; let cleanup = () => {};
function cb() {
  if (done) return; done = true;
  process.nextTick(() => log.push('tick'));
  queueMicrotask(() => log.push('micro'));
  setImmediate(() => log.push('immediate'));
  setTimeout(() => { log.push('timeout'); setTimeout(() => { console.log(which + ': ' + log.join(',')); cleanup(); }, 30); }, 1);
  busy(5);
}
const isBun = typeof Bun !== 'undefined';
if (which === 'net-data') {
  const net = require('net');
  const server = net.createServer(s => s.write('x'));
  server.listen(0, '127.0.0.1', () => { const c = net.connect(server.address().port, '127.0.0.1'); c.on('data', cb); cleanup = () => { c.destroy(); server.close(); process.exit(0); }; });
} else if (which === 'http-server') {
  const http = require('http');
  const server = http.createServer((req, res) => { cb(); res.end('ok'); });
  server.listen(0, '127.0.0.1', () => { http.get({ port: server.address().port, host: '127.0.0.1' }, r => r.resume()); cleanup = () => process.exit(0); });
} else if (which === 'http-client-response') {
  const http = require('http');
  const server = http.createServer((req, res) => res.end('ok'));
  server.listen(0, '127.0.0.1', () => { http.get({ port: server.address().port, host: '127.0.0.1' }, r => { cb(); r.resume(); }); cleanup = () => process.exit(0); });
} else if (which === 'dgram') {
  const dgram = require('dgram');
  const a = dgram.createSocket('udp4'); a.on('message', cb);
  a.bind(0, '127.0.0.1', () => { const b = dgram.createSocket('udp4'); b.send('x', a.address().port, '127.0.0.1'); cleanup = () => process.exit(0); });
} else if (which === 'child-exit') {
  const cp = require('child_process').spawn('true', { stdio: 'ignore' }); cp.on('exit', cb); cleanup = () => process.exit(0);
} else if (which === 'stdin') {
  process.stdin.on('data', cb); cleanup = () => process.exit(0);
} else if (which === 'ipc-message') {
  const { fork } = require('child_process');
  if (process.send) { process.on('message', cb); cleanup = () => process.exit(0); }
  else { const c = fork(__filename, ['ipc-message'], { stdio: 'inherit' }); setTimeout(() => c.send('go'), 300); }
} else if (which === 'bun-serve') {
  const server = Bun.serve({ port: 0, fetch() { cb(); return new Response('ok'); } });
  fetch(`http://127.0.0.1:${server.port}/`).then(r => r.text()); cleanup = () => process.exit(0);
} else if (which === 'bun-connect') {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open(s) { s.write('x'); }, data() {} } });
  Bun.connect({ hostname: '127.0.0.1', port: server.port, socket: { data() { cb(); }, open() {} } }); cleanup = () => process.exit(0);
} else if (which === 'bun-listen') {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open() {}, data() { cb(); } } });
  Bun.connect({ hostname: '127.0.0.1', port: server.port, socket: { data() {}, open(s) { s.write('x'); } } }); cleanup = () => process.exit(0);
} else if (which === 'ws-client') {
  const server = Bun.serve({ port: 0, fetch(req, s) { return s.upgrade(req) ? undefined : new Response('no'); }, websocket: { open(ws) { ws.send('hi'); }, message() {} } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`); ws.onmessage = cb; cleanup = () => process.exit(0);
} else if (which === 'ws-server') {
  const server = Bun.serve({ port: 0, fetch(req, s) { return s.upgrade(req) ? undefined : new Response('no'); }, websocket: { open() {}, message() { cb(); } } });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`); ws.onopen = () => ws.send('x'); cleanup = () => process.exit(0);
} else if (which === 'bun-udp') {
  Bun.udpSocket({ port: 0, hostname: '127.0.0.1', socket: { data() { cb(); } } }).then(async a => { const b = await Bun.udpSocket({ port: 0, hostname: '127.0.0.1' }); b.send('x', a.port, '127.0.0.1'); cleanup = () => process.exit(0); });
} else if (which === 'spawn-onexit') {
  Bun.spawn({ cmd: ['true'], stdout: 'ignore', onExit() { cb(); } }); cleanup = () => process.exit(0);
} else if (which === 'tls-data') {
  cleanup = () => process.exit(0);
}
