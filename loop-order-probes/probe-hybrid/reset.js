const { busy, pair } = require('/tmp/frame/p/pair'); const log = [];
pair((client, server, ss) => {
  ss.on('error', () => {});
  client.on('close', () => log.push('close'));
  setTimeout(() => { log.push('timeout'); setTimeout(() => { console.log(log.join(',')); ss.destroy(); server.close(); }, 30); }, 1);
  client.resetAndDestroy();
  setImmediate(() => log.push('immediate'));
  busy(5);
});
