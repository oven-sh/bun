// MessagePort 'close' vs an immediate queued after close(), from an I/O callback
const { MessageChannel } = require('worker_threads'); const { pair, busy } = require('/tmp/frame/p/pair'); const log = [];
pair((client, server, ss) => {
  const { port1, port2 } = new MessageChannel();
  port1.on('close', () => log.push('port-close'));
  setTimeout(() => { log.push('timeout'); setTimeout(() => { console.log(log.join(',')); client.destroy(); ss.destroy(); server.close(); }, 30); }, 1);
  port1.close();
  setImmediate(() => log.push('immediate'));
  busy(5);
});
