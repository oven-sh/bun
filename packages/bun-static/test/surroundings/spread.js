// Nothing but the call refers to the list that emit() makes of its arguments.
import { EventEmitter } from "node:events";

let [total, last, random] = [0, undefined, 1];
function listener(...args) {
  total += args[0] + args[5];
  last = args;
}
const emitter = new EventEmitter().on("a", listener.bind(null, 1));
for (let n = 0; n < +process.argv[2]; n++) {
  // This varies where the collector runs.
  random = (Math.imul(random, 1103515245) + 12345) | 0;
  if (random & 256) last = [n, n, n, n, n];
  emitter.emit("a", n, 2, 3, 4, 5);
}
console.log(total, last.length);
