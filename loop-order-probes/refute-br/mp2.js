// later turn, from a timer: an immediate posts to a MessagePort and queues another immediate
const { MessageChannel } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
const out = [];
port2.on('message', () => { out.push('message'); });
setTimeout(() => {
  setImmediate(() => {
    out.push('imm1');
    port1.postMessage(1);
    setImmediate(() => {
      out.push('imm2');
      setTimeout(() => { console.log(out.join(',')); port1.close(); }, 20);
    });
  });
}, 5);
