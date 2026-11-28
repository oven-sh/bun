// destroy() in an I/O callback, then setImmediate queued AFTER destroy()
const { busy, pair } = require('./pair'); const log = [];
pair((client, server, ss) => {
  client.on('close', () => log.push('close'));
  client.destroy();
  setImmediate(() => log.push('immediate'));
  setTimeout(() => { console.log(log.join(',')); ss.destroy(); server.close(); }, 20);
});
