// net.Server#close(): 'close' callback (nextTick) and loop hold; with an immediate and a 1 ms timer
const net = require('net'); const log = [];
const server = net.createServer();
server.listen(0, '127.0.0.1', () => {
  setTimeout(() => { log.push('timeout'); }, 1);
  server.close(() => log.push('server-close'));
  setImmediate(() => log.push('immediate'));
  const end = performance.now() + 5; while (performance.now() < end);
  process.on('beforeExit', () => { if (!log.includes('beforeExit')) { log.push('beforeExit'); console.log(log.join(',')); } });
});
