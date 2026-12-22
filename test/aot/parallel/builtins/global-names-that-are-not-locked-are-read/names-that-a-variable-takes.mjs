// Reference: bun build --compile
// A getter lies on each name. A variable that nothing reads takes the value: `bun build --compile` leaves the declaration out where its parser lists the name, and evaluates it where it does not. `bun run` evaluates each.
const reads = [];
const realCrypto = globalThis.crypto;
Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  get() {
    reads.push("crypto");
    return realCrypto;
  },
});
const realNavigator = globalThis.navigator;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  get() {
    reads.push("navigator");
    return realNavigator;
  },
});
const realAbortController = globalThis.AbortController;
Object.defineProperty(globalThis, "AbortController", {
  configurable: true,
  get() {
    reads.push("AbortController");
    return realAbortController;
  },
});
const realFunction = globalThis.Function;
Object.defineProperty(globalThis, "Function", {
  configurable: true,
  get() {
    reads.push("Function");
    return realFunction;
  },
});
const realDate = globalThis.Date;
Object.defineProperty(globalThis, "Date", {
  configurable: true,
  get() {
    reads.push("Date");
    return realDate;
  },
});
const realSelf = globalThis.self;
Object.defineProperty(globalThis, "self", {
  configurable: true,
  get() {
    reads.push("self");
    return realSelf;
  },
});
const realPromise = globalThis.Promise;
Object.defineProperty(globalThis, "Promise", {
  configurable: true,
  get() {
    reads.push("Promise");
    return realPromise;
  },
});
const realError = globalThis.Error;
Object.defineProperty(globalThis, "Error", {
  configurable: true,
  get() {
    reads.push("Error");
    return realError;
  },
});
const realURL = globalThis.URL;
Object.defineProperty(globalThis, "URL", {
  configurable: true,
  get() {
    reads.push("URL");
    return realURL;
  },
});
const realTextEncoder = globalThis.TextEncoder;
Object.defineProperty(globalThis, "TextEncoder", {
  configurable: true,
  get() {
    reads.push("TextEncoder");
    return realTextEncoder;
  },
});
const realFetch = globalThis.fetch;
Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  get() {
    reads.push("fetch");
    return realFetch;
  },
});
const realQueueMicrotask = globalThis.queueMicrotask;
Object.defineProperty(globalThis, "queueMicrotask", {
  configurable: true,
  get() {
    reads.push("queueMicrotask");
    return realQueueMicrotask;
  },
});
const realSetTimeout = globalThis.setTimeout;
Object.defineProperty(globalThis, "setTimeout", {
  configurable: true,
  get() {
    reads.push("setTimeout");
    return realSetTimeout;
  },
});
const realWeakMap = globalThis.WeakMap;
Object.defineProperty(globalThis, "WeakMap", {
  configurable: true,
  get() {
    reads.push("WeakMap");
    return realWeakMap;
  },
});
const realTypeError = globalThis.TypeError;
Object.defineProperty(globalThis, "TypeError", {
  configurable: true,
  get() {
    reads.push("TypeError");
    return realTypeError;
  },
});
const realBuffer = globalThis.Buffer;
Object.defineProperty(globalThis, "Buffer", {
  configurable: true,
  get() {
    reads.push("Buffer");
    return realBuffer;
  },
});
const realWeakRef = globalThis.WeakRef;
Object.defineProperty(globalThis, "WeakRef", {
  configurable: true,
  get() {
    reads.push("WeakRef");
    return realWeakRef;
  },
});
const realStructuredClone = globalThis.structuredClone;
Object.defineProperty(globalThis, "structuredClone", {
  configurable: true,
  get() {
    reads.push("structuredClone");
    return realStructuredClone;
  },
});
const realSetImmediate = globalThis.setImmediate;
Object.defineProperty(globalThis, "setImmediate", {
  configurable: true,
  get() {
    reads.push("setImmediate");
    return realSetImmediate;
  },
});
const realSharedArrayBuffer = globalThis.SharedArrayBuffer;
Object.defineProperty(globalThis, "SharedArrayBuffer", {
  configurable: true,
  get() {
    reads.push("SharedArrayBuffer");
    return realSharedArrayBuffer;
  },
});
const realTransformStream = globalThis.TransformStream;
Object.defineProperty(globalThis, "TransformStream", {
  configurable: true,
  get() {
    reads.push("TransformStream");
    return realTransformStream;
  },
});
const realGlobal = globalThis.global;
Object.defineProperty(globalThis, "global", {
  configurable: true,
  get() {
    reads.push("global");
    return realGlobal;
  },
});
const realFinalizationRegistry = globalThis.FinalizationRegistry;
Object.defineProperty(globalThis, "FinalizationRegistry", {
  configurable: true,
  get() {
    reads.push("FinalizationRegistry");
    return realFinalizationRegistry;
  },
});
const takenCrypto = crypto;
const takenNavigator = navigator;
const takenAbortController = AbortController;
const takenFunction = Function;
const takenDate = Date;
const takenSelf = self;
const takenPromise = Promise;
const takenError = Error;
const takenURL = URL;
const takenTextEncoder = TextEncoder;
const takenFetch = fetch;
const takenQueueMicrotask = queueMicrotask;
const takenSetTimeout = setTimeout;
const takenWeakMap = WeakMap;
const takenTypeError = TypeError;
const takenBuffer = Buffer;
const takenWeakRef = WeakRef;
const takenStructuredClone = structuredClone;
const takenSetImmediate = setImmediate;
const takenSharedArrayBuffer = SharedArrayBuffer;
const takenTransformStream = TransformStream;
const takenGlobal = global;
const takenFinalizationRegistry = FinalizationRegistry;
const said = reads.join(" ");
process.stdout.write(said + "\n");
