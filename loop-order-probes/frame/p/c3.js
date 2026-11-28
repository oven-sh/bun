// destroy() inside a timer callback; then an immediate and a second 1ms timer
const { busy, pair } = require('./pair'); const log = [];
pair((client, server, ss) => {
  client.on('close', () => log.push('close'));
  setTimeout(() => {
    client.destroy();
    setImmediate(() => log.push('immediate'));
    setTimeout(() => { log.push('timeout2'); console.log(log.join(',')); ss.destroy(); server.close(); }, 1);
    busy(5);
  }, 1);
});
