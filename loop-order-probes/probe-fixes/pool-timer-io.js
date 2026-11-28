// fs.stat (pool) callback: makes the client readable, arms a 1 ms timer, spins 5 ms.
const { pair, busy } = require('/tmp/frame/p/pair.js'); const fs = require('fs'); const log = [];
pair((client, server, ss) => {
  client.on('data', () => log.push('io'));
  fs.stat('.', () => {
    ss.write('again');
    setTimeout(() => log.push('timeout'), 1);
    busy(5);
    setTimeout(() => { console.log(log.join(',')); client.destroy(); ss.destroy(); server.close(); }, 50);
  });
});
