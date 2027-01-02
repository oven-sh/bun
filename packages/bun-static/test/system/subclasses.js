// A class of the engine inherits the static members of its base.
import { EventEmitter, EventEmitterAsyncResource } from "node:events";
import { Worker } from "node:worker_threads";
import { checkpoint, log } from "./common.js";

checkpoint();
for (const C of [EventEmitterAsyncResource, Worker]) {
  const keys = Object.getOwnPropertyNames(C).sort();
  log(keys.map(key => [key, typeof Object.getOwnPropertyDescriptor(C, key)?.value]));
  EventEmitter.defaultMaxListeners++;
  log(C.defaultMaxListeners, C.once === EventEmitter.once, C.errorMonitor === EventEmitter.errorMonitor);
}
