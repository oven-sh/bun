// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/webstreams/transfer.js
// and the [kTransfer] methods of the classes next to it.
const { kDeserialize, kTransfer, kTransferList } = require("internal/worker/js_transferable");
const { SafeWeakMap } = require("internal/primordials");

const setSidesOfTransformStream = $newCppFunction(
  "StructuredCloneBinding.cpp",
  "jsFunctionSetSidesOfTransferredTransformStream",
  3,
);

const { pipeTo } = ReadableStream.prototype;
const getter = (prototype: object, name: string) => Object.getOwnPropertyDescriptor(prototype, name)!.get!;
const isReadableLocked = getter(ReadableStream.prototype, "locked");
const isWritableLocked = getter(WritableStream.prototype, "locked");
const readableOf = getter(TransformStream.prototype, "readable");
const writableOf = getter(TransformStream.prototype, "writable");

function transferError() {
  return new DOMException("Internal transferred ReadableStream error", "DataCloneError");
}

class CrossRealmTransformReadableSource {
  #port!: MessagePort;
  #controller!: ReadableStreamDefaultController;
  #unref: boolean;
  #isOpen = true;

  constructor(unref: boolean) {
    this.#unref = unref;
  }

  connect(port: MessagePort) {
    this.#port = port;
    port.onmessage = ({ data: { type, value } }) => {
      switch (type) {
        case "chunk":
          if (this.#isOpen) this.#controller.enqueue(value);
          break;
        case "close":
          if (this.#isOpen) this.#controller.close();
          this.#isOpen = false;
          port.close();
          break;
        case "error":
          this.#isOpen = false;
          this.#controller.error(value);
          port.close();
          break;
      }
    };
    port.onmessageerror = () => {
      const error = transferError();
      port.postMessage({ type: "error", value: error });
      this.#isOpen = false;
      this.#controller.error(error);
      port.close();
    };
    port.unref();
  }

  start(controller: ReadableStreamDefaultController) {
    this.#controller = controller;
  }

  async pull() {
    if (this.#unref) {
      this.#unref = false;
      this.#port.ref();
    }
    this.#port.postMessage({ type: "pull" });
  }

  async cancel(reason: unknown) {
    this.#isOpen = false;
    try {
      this.#port.postMessage({ type: "error", value: reason });
    } catch (error) {
      this.#port.postMessage({ type: "error", value: error });
      throw error;
    } finally {
      this.#port.close();
    }
  }
}

class CrossRealmTransformWritableSink {
  #port!: MessagePort;
  #controller!: WritableStreamDefaultController;
  #backpressure: PromiseWithResolvers<void> | undefined = Promise.withResolvers<void>();
  #unref: boolean;

  constructor(unref: boolean) {
    this.#unref = unref;
  }

  connect(port: MessagePort) {
    this.#port = port;
    port.onmessage = ({ data: { type, value } }) => {
      if (type === "error") this.#controller.error(value);
      else if (type !== "pull") return;
      this.#backpressure?.resolve();
      this.#backpressure = undefined;
    };
    port.onmessageerror = () => {
      const error = transferError();
      port.postMessage({ type: "error", value: error });
      this.#controller.error(error);
      port.close();
    };
    port.unref();
  }

  start(controller: WritableStreamDefaultController) {
    this.#controller = controller;
  }

  async write(chunk: unknown) {
    if (this.#unref) {
      this.#unref = false;
      this.#port.ref();
    }
    await this.#backpressure?.promise;
    this.#backpressure = Promise.withResolvers<void>();
    try {
      this.#port.postMessage({ type: "chunk", value: chunk });
    } catch (error) {
      this.#port.postMessage({ type: "error", value: error });
      this.#port.close();
      throw error;
    }
  }

  close() {
    this.#port.postMessage({ type: "close" });
    this.#port.close();
  }

  abort(reason: unknown) {
    try {
      this.#port.postMessage({ type: "error", value: reason });
    } catch (error) {
      this.#port.postMessage({ type: "error", value: error });
      throw error;
    } finally {
      this.#port.close();
    }
  }
}

// From [kTransferList]() to [kTransfer]().
const channels = new SafeWeakMap() as WeakMap<object, MessageChannel>;
// From the constructor to [kDeserialize]().
const unconnected = new SafeWeakMap() as WeakMap<object, { connect(port: MessagePort): void }>;

function takeChannel(stream: object, isLocked: boolean, name: string) {
  const channel = channels.get(stream);
  channels.delete(stream);
  if (isLocked) {
    channel?.port1.close();
    throw new DOMException(`Cannot transfer a locked ${name}`, "DataCloneError");
  }
  return channel!;
}

function listNewPort(this: object) {
  const channel = new MessageChannel();
  channels.set(this, channel);
  return [channel.port2];
}

function connect(this: object, { port }) {
  unconnected.get(this)?.connect(port);
  unconnected.delete(this);
}

function define(prototype: object, methods: object) {
  for (const key of [kTransfer, kTransferList, kDeserialize]) {
    Object.defineProperty(prototype, key, { __proto__: null, value: methods[key], writable: true, configurable: true });
  }
}

define(ReadableStream.prototype, {
  [kTransfer](this: ReadableStream) {
    if (!$inheritsReadableStream(this)) throw $ERR_INVALID_THIS("ReadableStream");
    const { port1, port2 } = takeChannel(this, isReadableLocked.$call(this), "ReadableStream");
    const sink = new CrossRealmTransformWritableSink(false);
    sink.connect(port1);
    $pokePromiseAsHandled(pipeTo.$call(this, new WritableStream(sink)));
    return {
      data: { port: port2 },
      deserializeInfo: "internal/webstreams/readablestream:TransferredReadableStream",
    };
  },
  [kTransferList]: listNewPort,
  [kDeserialize]: connect,
});

define(WritableStream.prototype, {
  [kTransfer](this: WritableStream) {
    if (!$inheritsWritableStream(this)) throw $ERR_INVALID_THIS("WritableStream");
    const { port1, port2 } = takeChannel(this, isWritableLocked.$call(this), "WritableStream");
    const source = new CrossRealmTransformReadableSource(false);
    source.connect(port1);
    $pokePromiseAsHandled(pipeTo.$call(new ReadableStream(source), this));
    return {
      data: { port: port2 },
      deserializeInfo: "internal/webstreams/writablestream:TransferredWritableStream",
    };
  },
  [kTransferList]: listNewPort,
  [kDeserialize]: connect,
});

define(TransformStream.prototype, {
  [kTransfer](this: TransformStream) {
    if (!$inheritsTransformStream(this)) throw $ERR_INVALID_THIS("TransformStream");
    const readable = readableOf.$call(this);
    const writable = writableOf.$call(this);
    if (isReadableLocked.$call(readable)) {
      throw new DOMException("Cannot transfer a locked ReadableStream", "DataCloneError");
    }
    if (isWritableLocked.$call(writable)) {
      throw new DOMException("Cannot transfer a locked WritableStream", "DataCloneError");
    }
    return {
      data: { readable, writable },
      deserializeInfo: "internal/webstreams/transformstream:TransferredTransformStream",
    };
  },
  [kTransferList](this: TransformStream) {
    return [readableOf.$call(this), writableOf.$call(this)];
  },
  [kDeserialize](this: TransformStream, { readable, writable }) {
    setSidesOfTransformStream(this, readable, writable);
  },
});

function TransferredReadableStream() {
  const source = new CrossRealmTransformReadableSource(true);
  const stream = new ReadableStream(source, { highWaterMark: 0 });
  unconnected.set(stream, source);
  return stream;
}
TransferredReadableStream.prototype = ReadableStream.prototype;

function TransferredWritableStream() {
  const sink = new CrossRealmTransformWritableSink(true);
  const stream = new WritableStream(sink);
  unconnected.set(stream, sink);
  return stream;
}
TransferredWritableStream.prototype = WritableStream.prototype;

function TransferredTransformStream() {
  return new TransformStream();
}
TransferredTransformStream.prototype = TransformStream.prototype;

export default { TransferredReadableStream, TransferredWritableStream, TransferredTransformStream };
