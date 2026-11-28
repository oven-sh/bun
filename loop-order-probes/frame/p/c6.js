// server.close() callback vs timer armed in the same I/O callback
const { busy, pair } = require('./pair'); const log = [];
pair((client, server, ss) => {
  setTimeout(() => { log.push('timeout'); setTimeout(() => console.log(log.join(',')), 20); }, 1);
  client.on('close', () => log.push('client-close'));
  ss.on('close', () => log.push('ss-close'));
  server.close(() => log.push('server-close'));
  client.destroy(); ss.destroy();
  busy(5);
});
