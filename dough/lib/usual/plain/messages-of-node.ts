"use dough";
// With node:worker_threads, a port is something like an emitter.
import { MessagePort, taken } from "./messages.ts";

export { BroadcastChannel, MessageChannel, MessagePort } from "./messages.ts";
export { taken as receiveMessageOnPort };

const known = new WeakMap(), limits = new WeakMap(), listenersOf = port => known.get(port) ?? known.set(port, []).get(port);

function add(port, type, f, once) {
  if (typeof f !== "function" || listenersOf(port).some(it => it.type === type && it.f === f)) return port;
  const heard = event => (once && port.off(type, f), f.call(port, type === "message" || type === "messageerror" ? event.data : "detail" in event ? event.detail : event));
  listenersOf(port).push({ type, f, heard });
  port.addEventListener(type, heard);
  if (type === "message") port.start();
  return port;
}

function drop(port, isMeant) {
  const all = listenersOf(port), hadSome = port.listenerCount("message") > 0;
  for (const it of all.filter(isMeant)) port.removeEventListener(it.type, it.heard);
  known.set(port, all.filter(it => !isMeant(it)));
  if (hadSome && port.listenerCount("message") === 0) port.unref();
  return port;
}

Object.assign(MessagePort.prototype, {
  on(type, f) {
    return add(this, type, f, false);
  },
  once(type, f) {
    return add(this, type, f, true);
  },
  off(type, f) {
    return drop(this, it => it.type === type && it.f === f);
  },
  removeAllListeners(type) {
    return drop(this, it => type === undefined || it.type === type);
  },
  emit(type, value) {
    this.dispatchEvent(type === "message" || type === "messageerror" ? new MessageEvent(type, { data: value }) : new CustomEvent(type, { detail: value }));
    return this;
  },
  listenerCount(type) {
    return listenersOf(this).filter(it => it.type === type).length;
  },
  eventNames() {
    return [...new Set(listenersOf(this).map(it => it.type))];
  },
  getMaxListeners() {
    return limits.get(this) ?? 10;
  },
  setMaxListeners(count) {
    limits.set(this, count);
    return this;
  },
});
Object.assign(MessagePort.prototype, { addListener: MessagePort.prototype.on, removeListener: MessagePort.prototype.off });
