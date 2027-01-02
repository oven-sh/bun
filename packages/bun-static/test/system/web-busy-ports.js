// A port that always has another message lets the timers run after each 1024.
import { checkpoint, log } from "./common.js";

function dueTimeout() {
  const promise = new Promise(resolve => setTimeout(resolve, 1));
  for (const end = performance.now() + 2.1; performance.now() < end;);
  return promise;
}

const { port1, port2 } = new MessageChannel();
let count = 0;
await new Promise(resolve => {
  port1.onmessage = () => (count++, port2.postMessage(0), resolve());
  port2.postMessage(0);
});
for (let turn = 0; turn < 4; turn++) {
  await dueTimeout();
  log("timeout", count);
  if (turn === 1) checkpoint();
}
for (let turn = 0; turn < 4; turn++) {
  await new Promise(setImmediate);
  log("immediate", count);
  if (turn === 1) checkpoint();
}

// It goes on when there is nothing else to wake the loop.
port1.onmessage = () => (++count < 20000 ? port2.postMessage(0) : port1.close());
process.on("exit", () => log("exit", count));
