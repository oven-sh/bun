// where is the 'close' immediate queued for a peer FIN (allowHalfOpen=false)?
const net = require('net'); const log = [];
const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
const server = net.createServer(s => s.end('x'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.resume();
  client.on('connect', () => {
    const h = client._handle; const orig = h.close;
    h.close = function (...a) { log.push('handle.close() stack: ' + new Error().stack.split('\n').slice(2, 12).map(s => s.trim().replace(/\(.*[\/\\]/, '(')).join(' < ')); return orig.apply(this, a); };
  });
  client.on('end', () => {
    log.push('end');
    setImmediate(() => { log.push('imm1'); setImmediate(() => log.push('imm2')); });
    process.nextTick(() => log.push('tick-after-end'));
    setTimeout(() => { log.push('timeout'); setTimeout(() => { console.log(log.join('\n')); server.close(); }, 20); }, 1); busy(5); });
  client.on('close', () => log.push('close'));
});
