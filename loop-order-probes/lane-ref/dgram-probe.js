const dgram = require('dgram'); const log = [];
const s = dgram.createSocket('udp4');
s.on('message', () => {
  setTimeout(() => log.push('timeout'), 1);
  setImmediate(() => log.push('immediate'));
  const end = performance.now() + 5; while (performance.now() < end);
  setTimeout(() => { console.log(log.join(',')); s.close(); }, 20);
});
s.bind(0, '127.0.0.1', () => { s.send('x', s.address().port, '127.0.0.1'); });
