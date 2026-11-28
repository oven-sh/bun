const { Worker, isMainThread, parentPort } = require('worker_threads');
if (isMainThread) {
  const w = new Worker(__filename);
  w.on('message', m => { console.log(m); w.terminate(); });
  w.postMessage('go');
} else {
  const net = require('net'); const log = [];
  const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); };
  parentPort.once('message', () => {
    setTimeout(() => log.push('msg-timeout'), 1); setImmediate(() => log.push('msg-immediate')); busy(5);
    // then the same inside a socket I/O callback in the worker
    const server = net.createServer(s => s.end('x'));
    server.listen(0, '127.0.0.1', () => {
      const c = net.connect(server.address().port, '127.0.0.1');
      c.on('data', () => { setTimeout(() => log.push('io-timeout'), 1); setImmediate(() => log.push('io-immediate')); busy(5); });
      c.on('close', () => { server.close(); setTimeout(() => parentPort.postMessage(log.join(',')), 20); });
    });
  });
}
