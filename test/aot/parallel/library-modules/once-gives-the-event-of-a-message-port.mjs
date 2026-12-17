// Without node:worker_threads, once() and on() of node:events give the event of a MessagePort and not its data.
import { on, once } from "node:events";

const { port1, port2 } = new MessageChannel();
port2.postMessage("first");
const [event] = await once(port1, "message");
console.log(event.type, event.data);
port2.postMessage("second");
for await (const [event] of on(port1, "message")) {
  console.log(event.type, event.data);
  break;
}
