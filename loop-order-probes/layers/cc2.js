// I/O callback: destroy() + pool work + 1ms timer + spin
const { pair, busy } = require('/tmp/frame/p/pair.js');
const crypto = require('crypto');
const log = [];
pair((client, server, ss) => {
  client.on('close', () => log.push('close'));
  crypto.pbkdf2('a', 'b', 1, 8, 'sha256', () => log.push('pool'));
  setTimeout(() => log.push('timeout'), 1);
  client.destroy();
  busy(20);
  setTimeout(() => { console.log(log.join(',')); ss.destroy(); server.close(); }, 100);
});
