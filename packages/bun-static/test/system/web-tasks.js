// The engine starts in a task that has posted others.
import { checkpoint, log } from "./common.js";

const { port1, port2 } = new MessageChannel();
port1.postMessage(1);
await new Promise(resolve => (port2.onmessage = ({ data }) => (log(data), port2.close(), resolve())));
checkpoint();
await new Promise(resolve => setTimeout(resolve, 1));
await new Promise(setImmediate);
log("done");
