// ESM entry with a local import: tick() ran tasks before the first hook call, so the port's pre-poll pass runs on the first turn
import { x } from './helper.mjs';
import { MessageChannel } from 'node:worker_threads';
const { port1, port2 } = new MessageChannel();
const out = [];
port2.on('message', () => { out.push('message'); });
setImmediate(() => {
  out.push('imm1');
  port1.postMessage(x);
  setImmediate(() => {
    out.push('imm2');
    setTimeout(() => { console.log(out.join(',')); port1.close(); }, 20);
  });
});
