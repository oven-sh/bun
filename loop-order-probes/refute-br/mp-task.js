// a task callback (fs.stat) queues an immediate that posts to a MessagePort and queues another immediate
const fs = require('fs');
const { MessageChannel } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
const out = [];
port2.on('message', () => { out.push('message'); });
fs.stat(__filename, () => {
  setImmediate(() => {
    out.push('imm1');
    port1.postMessage(1);
    setImmediate(() => {
      out.push('imm2');
      setTimeout(() => { console.log(out.join(',')); port1.close(); }, 20);
    });
  });
});
