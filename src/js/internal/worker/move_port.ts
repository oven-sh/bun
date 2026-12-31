// worker_threads.moveMessagePortToContext()
const { SafeWeakMap } = require("internal/primordials");

const transferMessagePort = $bindgen("Worker.bind.ts", "transferPort");
const moveToVMContext = $bindgen("Worker.bind.ts", "movePortToVmContext");
const setTransferMode = $newCppFunction("StructuredCloneBinding.cpp", "jsFunctionMarkTransferMode", 2);

// Runs in the context, so that script there gets nothing of this realm.
const source = `(function (host) {
  "use strict";
  class DOMException extends Error {
    constructor(message, name, code) {
      super(message);
      Object.defineProperties(this, {
        name: { __proto__: null, value: name, configurable: true },
        code: { __proto__: null, value: code, configurable: true },
      });
    }
  }
  class MessageEvent {
    constructor(data, target, type, ports) {
      this.data = data;
      this.target = target;
      this.type = type;
      this.ports = ports;
    }
  }
  const errors = { __proto__: null, RangeError, TypeError };
  function call(name, port, args) {
    const failure = { __proto__: null };
    const result = host.call(name, port, args, failure);
    if (!("kind" in failure)) return result;
    if (failure.kind === "value") throw failure.value;
    if (failure.kind === "DOMException") throw new DOMException(failure.message, failure.name, failure.code);
    const error = new (errors[failure.name] ?? Error)(failure.message);
    if (failure.code !== undefined) error.code = failure.code;
    throw error;
  }
  let isAdopting = false;
  class MessagePort {
    constructor() {
      if (isAdopting) return;
      const error = new TypeError("Constructor cannot be called");
      error.code = "ERR_CONSTRUCT_CALL_INVALID";
      throw error;
    }
    postMessage(...args) { return call("postMessage", this, args); }
    start() { call("start", this, []); }
    close() { call("close", this, []); }
    ref() { call("ref", this, []); }
    unref() { call("unref", this, []); }
    hasRef() { return call("hasRef", this, []); }
  }
  return {
    wrap(native) {
      isAdopting = true;
      const port = new MessagePort();
      isAdopting = false;
      host.adopt(port, native);
      return port;
    },
    emit(native, didFail, data, ...ports) {
      const port = host.getWrapperPort(native);
      const type = didFail ? "messageerror" : "message";
      const handler = port["on" + type];
      if (typeof handler === "function") port["on" + type](new MessageEvent(data, port, type, ports));
    },
  };
})`;

const { postMessage, close, ref, unref, hasRef } = MessagePort.prototype as any;
const { addEventListener } = EventTarget.prototype;
function ignore() {}
const methods = {
  __proto__: null,
  postMessage,
  close,
  ref,
  unref,
  hasRef,
  // A port delivers while it has a listener. The ref that the listener takes is left as it was.
  start(this: MessagePort) {
    const hadRef = hasRef.$call(this);
    addEventListener.$call(this, "message", ignore);
    if (!hadRef) unref.$call(this);
  },
};

const receivers = new SafeWeakMap() as WeakMap<object, { wrap(native: MessagePort): object; emit(): void }>;
const natives = new SafeWeakMap() as WeakMap<object, MessagePort>;
const ports = new SafeWeakMap() as WeakMap<MessagePort, object>;

function getOrCreateReceiver(context: object) {
  let receiver = receivers.get(context);
  if (receiver === undefined) {
    const { Script } = require("node:vm");
    const script = new Script(source, { filename: "node:internal/per_context/messageport" });
    receiver = (script.runInContext(context) as Function)({
      call(name: string, port: object, args: unknown[], failure) {
        try {
          const native = natives.get(port);
          if (native === undefined) throw new TypeError("Illegal invocation");
          return methods[name].$apply(native, args);
        } catch (error: any) {
          if (error instanceof DOMException || error instanceof Error) {
            failure.kind = error instanceof DOMException ? "DOMException" : "Error";
            failure.message = error.message;
            failure.name = error.name;
            failure.code = error.code;
          } else {
            failure.kind = "value";
            failure.value = error;
          }
        }
      },
      adopt(port: object, native: MessagePort) {
        natives.set(port, native);
        ports.set(native, port);
        setTransferMode(port, native);
        moveToVMContext(native, receiver!.wrap, receiver!.emit);
        ref.$call(native);
      },
      getWrapperPort(native: MessagePort) {
        return ports.get(native);
      },
    });
    receivers.set(context, receiver!);
  }
  return receiver!;
}

function invalidArgument(message: string) {
  const error: TypeError & { code?: string } = new TypeError(message);
  error.code = "ERR_INVALID_ARG_TYPE";
  return error;
}

function moveMessagePortToContext(port: object, context: object, isClosed: boolean) {
  if (!(port instanceof MessagePort) && !natives.has(port)) {
    throw invalidArgument('The "port" argument must be a MessagePort instance');
  }
  if (isClosed) throw $ERR_CLOSED_MESSAGE_PORT("Cannot send data on closed MessagePort");
  if (!$isObject(context) || !require("node:vm").isContext(context)) throw invalidArgument("Invalid context argument");
  const receiver = getOrCreateReceiver(context);
  const native = transferMessagePort(port);
  if (native === undefined) throw $ERR_CLOSED_MESSAGE_PORT("Cannot send data on closed MessagePort");
  return receiver.wrap(native);
}

export default { moveMessagePortToContext };
