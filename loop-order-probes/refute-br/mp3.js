// from an I/O callback: an immediate posts to a MessagePort and queues another immediate
const net = require('net');
const { MessageChannel } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
const out = [];
port2.on('message', () => { out.push('message'); });
const server = net.createServer(s => s.end('x'));
server.listen(0, () => {
  const c = net.connect(server.address().port);
  c.once('data', () => {
    setImmediate(() => {
      out.push('imm1');
      port1.postMessage(1);
      setImmediate(() => {
        out.push('imm2');
        setTimeout(() => { console.log(out.join(',')); port1.close(); server.close(); c.destroy(); }, 20);
      });
    });
  });
});
