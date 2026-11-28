// Does a poll-dispatched native completion run its promise continuation before a timer that is due at the same poll?
// 'cont,timer' = the poll callback checkpointed at its exit. 'timer,cont' = its microtasks waited for the timer's exit / tick().
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const which = process.argv[2];
const log = [];
async function main() {
  let p, cleanup = () => {};
  if (which === 'connect') {
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {}, open() {} } });
    p = Bun.connect({ hostname: '127.0.0.1', port: server.port, socket: { data() {}, open() {} } });
    cleanup = async () => { (await p).end(); server.stop(true); };
  } else if (which === 'exited') {
    const proc = Bun.spawn({ cmd: ['true'], stdout: 'ignore' });
    p = proc.exited;
  } else if (which === 'stdout-text') {
    const proc = Bun.spawn({ cmd: ['echo', 'hi'], stdout: 'pipe' });
    p = proc.stdout.text();
  } else if (which === 'dns') {
    p = require('dns').promises.resolve4('localhost').catch(() => {});
  } else if (which === 'udp') {
    const a = await Bun.udpSocket({ port: 0, hostname: '127.0.0.1', socket: { data() { r(); } } });
    let r; p = new Promise(res => (r = res));
    const b = await Bun.udpSocket({ port: 0, hostname: '127.0.0.1' });
    b.send('x', a.port, '127.0.0.1');
    cleanup = () => { a.close(); b.close(); };
  } else if (which === 'net-promise') {
    const net = require('net');
    const server = net.createServer(s => s.end('x'));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const c = net.connect(server.address().port, '127.0.0.1');
    p = new Promise(r => c.once('data', r));
    cleanup = () => { c.destroy(); server.close(); };
  } else if (which === 'stdin-stream') {
    p = Bun.stdin.stream().getReader().read();
  } else if (which === 'ws') {
    const server = Bun.serve({ port: 0, fetch(req, s) { return s.upgrade(req) ? undefined : new Response('no'); }, websocket: { open(ws) { ws.send('hi'); }, message() {} } });
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    p = new Promise(r => (ws.onmessage = r));
    cleanup = () => { ws.close(); server.stop(true); };
  } else if (which === 'serve-fetch') {
    let r; p = new Promise(res => (r = res));
    const server = Bun.serve({ port: 0, fetch() { r(); return new Response('ok'); } });
    const c = require('net').connect(server.port, '127.0.0.1');
    c.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
    await new Promise(res => c.once('connect', res));
    cleanup = () => { c.destroy(); server.stop(true); };
  }
  busy(60);                       // the I/O is ready before the next poll
  setTimeout(() => log.push('timer'), 1);
  busy(4);                        // and the timer is due at the drain after that poll
  p.then(() => log.push('cont'));
  await new Promise(r => setTimeout(r, 100));
  console.log(which + ': ' + log.join(','));
  await cleanup();
}
main();
