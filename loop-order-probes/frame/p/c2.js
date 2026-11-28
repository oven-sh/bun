// destroy() inside a setImmediate callback, with a 1ms timer armed there too
const { busy, pair } = require('./pair'); const log = [];
pair((client, server, ss) => {
  client.on('close', () => log.push('close'));
  setImmediate(() => {
    setTimeout(() => { log.push('timeout'); console.log(log.join(',')); ss.destroy(); server.close(); }, 1);
    client.destroy(); busy(5);
  });
});
