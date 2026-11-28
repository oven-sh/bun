// I1 (immediate) arms T(1ms), queues I2, makes the client readable, spins; the 'data' callback of the next poll queues Ip.
const { pair, busy } = require('/tmp/frame/p/pair.js');
const log = [];
pair((client, server, ss) => {
  client.on('data', () => { log.push('io'); setImmediate(() => { log.push('immP'); }); });
  setImmediate(() => {
    log.push('imm1');
    setTimeout(() => log.push('timeout'), 1);
    setImmediate(() => log.push('imm2'));
    ss.write('again');
    busy(8);
  });
  setTimeout(() => { console.log(log.join(',')); client.destroy(); ss.destroy(); server.close(); }, 100);
});
