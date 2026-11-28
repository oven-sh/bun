// peer EOF -> 'end' -> allowHalfOpen=false auto destroy; timer 1ms armed in 'end' handler
const net = require('net'); const { busy } = require('./pair'); const log = [];
const server = net.createServer(s => s.end('x'));
server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.resume();
  client.on('end', () => { setTimeout(() => { log.push('timeout'); console.log(log.join(',')); server.close(); }, 1); busy(5); });
  client.on('close', () => log.push('close'));
});
