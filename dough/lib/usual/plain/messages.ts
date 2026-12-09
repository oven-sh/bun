"use dough";
// Both ends are in this thread, unless a port is told otherwise.
const others = new WeakMap(), queues = new WeakMap(), handlers = new WeakMap(), kMake = Symbol("make");

function handles(of, type, then) {
  Object.defineProperty(of.prototype, "on" + type, {
    get() {
      return handlers.get(this).get(type) ?? null;
    },
    set(f) {
      const all = handlers.get(this);
      if (!all.has(type)) this.addEventListener(type, event => all.get(type)?.call(this, event));
      all.set(type, typeof f === "function" ? f : null);
      then?.(this);
    },
    enumerable: true,
    configurable: true,
  });
}

function mustTransferNothing(given) {
  $$check(!((given?.transfer ?? given)?.length > 0) || [...(given.transfer ?? given)].every(it => $$isUnshared(it) && $$detaches(it)));
}

export class MessagePort extends EventTarget {
  #isStarted = false;
  #isDue = false;
  #isOpen = true;
  #isHeld = false;
  #far;

  constructor(key, far) {
    if (key !== kMake) throw $$coded("TypeError", "ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    super();
    this.#far = far;
    queues.set(this, []);
    handlers.set(this, new Map());
  }

  #deliver() {
    if (this.#isDue || queues.get(this).length === 0 || (!this.#isStarted && queues.get(this).at(-1) !== kMake)) return;
    this.#isDue = true;
    $$asTask(() => {
      this.#isDue = false;
      const message = this.#isStarted ? queues.get(this).shift() : queues.get(this).splice(0).at(-1);
      if (message === kMake) this.#end();
      else if (message !== undefined) this.dispatchEvent(new MessageEvent("message", message));
      this.#deliver();
    });
  }

  #end() {
    this.#isOpen = this.#isHeld = false;
    this.dispatchEvent(new Event("close"));
  }

  static [kMake](port, message) {
    queues.get(port).push(message);
    port.#deliver();
  }

  postMessage(data, transfer) {
    if (arguments.length === 0) throw $$coded("TypeError", "ERR_MISSING_ARGS", "Not enough arguments");
    const copy = structuredClone(data), other = others.get(this);
    mustTransferNothing(transfer);
    if (this.#far !== undefined && this.#isOpen) this.#far.post(copy);
    if (other !== undefined) receive(other, { data: copy });
  }

  start() {
    this.#isStarted = true;
    this.ref();
    this.#deliver();
  }

  close(done) {
    if (typeof done === "function") this.addEventListener("close", done, { once: true });
    if (!this.#isOpen) return;
    const other = others.get(this);
    this.unref();
    this.#isOpen = false;
    others.delete(this);
    queues.set(this, []);
    queueMicrotask(() => this.#end());
    if (other !== undefined) others.delete(other), receive(other, kMake);
  }

  ref() {
    this.#isHeld = this.#isOpen;
    this.#far?.hold(this.#isHeld);
  }

  unref() {
    this.#isHeld = false;
    this.#far?.hold(false);
  }

  hasRef() {
    return this.#isHeld;
  }

  get [Symbol.toStringTag]() {
    return "MessagePort";
  }

  [Symbol.for("nodejs.util.inspect.custom")]() {
    return `MessagePort [EventTarget] { active: ${this.#isOpen}, refed: ${this.#isHeld} }`;
  }
}
handles(MessagePort, "message", port => port.start());
handles(MessagePort, "messageerror");

export const receive = MessagePort[kMake];

/** `far` has `post` and `hold`. */
export function portTo(far) {
  return new MessagePort(kMake, far);
}

export class MessageChannel {
  #ports = [new MessagePort(kMake), new MessagePort(kMake)];

  constructor() {
    others.set(this.port1, this.port2);
    others.set(this.port2, this.port1);
  }

  get port1() {
    return this.#ports[0];
  }

  get port2() {
    return this.#ports[1];
  }

  get [Symbol.toStringTag]() {
    return "MessageChannel";
  }
}

export function taken(port) {
  const all = queues.get(port);
  return all.length === 0 || all[0] === kMake ? undefined : { message: all.shift().data };
}

const open = new Set();

export class BroadcastChannel extends EventTarget {
  #name;

  constructor(name) {
    $$check(!$$hasWorkers());
    super();
    this.#name = `${name}`;
    handlers.set(this, new Map());
    open.add(this);
  }

  get name() {
    return this.#name;
  }

  postMessage(data) {
    if (!open.has(this)) throw new DOMException("This BroadcastChannel is closed", "InvalidStateError");
    const copy = structuredClone(data);
    for (const it of open) if (it !== this && it.#name === this.#name) $$asTask(() => open.has(it) && it.dispatchEvent(new MessageEvent("message", { data: structuredClone(copy) })));
  }

  close() {
    open.delete(this);
  }

  ref() {
    return this;
  }

  unref() {
    return this;
  }

  get [Symbol.toStringTag]() {
    return "BroadcastChannel";
  }
}
handles(BroadcastChannel, "message");
handles(BroadcastChannel, "messageerror");
