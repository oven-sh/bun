// From Bun's src/js/internal-for-testing by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $ERR_IPC_ONE_PIPE, $inheritsWritableStream, $natives, $webStreamClosedPromise } = require("internal/node-natives");
var rustNormalizeEncoding = $natives.normalizeEncoding, nodeKEmptyObject = require("internal/bun/shared").kEmptyObject;
function nodeNormalizeEncoding(enc) {
  if (enc == null)
    return "utf8";
  if (typeof enc !== "string")
    return;
  let lower = enc.toLowerCase();
  if (lower === "buffer" || lower === "utf16-le")
    return;
  return rustNormalizeEncoding(enc);
}
function countBinaryOnes(n) {
  return n = n - (n >>> 1 & 1431655765), n = (n & 858993459) + (n >>> 2 & 858993459), (n + (n >>> 4) & 252645135) * 16843009 >>> 24;
}
function getCIDR(address, netmask, family) {
  let ones = 0, split = ".", range = 10, groupLength = 8, hasZeros = !1, lastPos = 0;
  if (family === "IPv6")
    split = ":", range = 16, groupLength = 16;
  for (let i = 0;i < netmask.length; i++) {
    if (netmask[i] !== split) {
      if (i + 1 < netmask.length)
        continue;
      i++;
    }
    let part = netmask.slice(lastPos, i);
    if (lastPos = i + 1, part !== "")
      if (hasZeros) {
        if (part !== "0")
          return null;
      } else {
        let binary = parseInt(part, range), binaryOnes = countBinaryOnes(binary);
        if (ones += binaryOnes, binaryOnes !== groupLength) {
          if (binary.toString(2).includes("01"))
            return null;
          hasZeros = !0;
        }
      }
  }
  return `${address}/${ones}`;
}
function assignFunctionName(name, fn, descriptor = nodeKEmptyObject) {
  if (typeof name !== "string") {
    let symbolDescription = name.description;
    if (symbolDescription === void 0)
      throw Error("Attempted to name function after descriptionless Symbol");
    name = `[${symbolDescription}]`;
  }
  return Object.defineProperty(fn, "name", {
    __proto__: null,
    writable: !1,
    enumerable: !1,
    configurable: !0,
    ...Object.getOwnPropertyDescriptor(fn, "name"),
    ...descriptor,
    value: name
  });
}
function nodeIsError(e) {
  return require("util/types").isNativeError(e) || e instanceof Error;
}

class WeakReference {
  #ref;
  #strong = null;
  #refCount = 0;
  constructor(object) {
    this.#ref = new WeakRef(object);
  }
  get() {
    return this.#strong ?? this.#ref.deref();
  }
  incRef() {
    if (++this.#refCount === 1)
      this.#strong = this.#ref.deref();
  }
  decRef() {
    if (--this.#refCount === 0)
      this.#strong = null;
  }
}
function stdioStringToArray(stdio, channel) {
  let options = [];
  switch (stdio) {
    case "ignore":
    case "overlapped":
    case "pipe":
      options.push(stdio, stdio, stdio);
      break;
    case "inherit":
      options.push(0, 1, 2);
      break;
    default:
      throw $ERR_INVALID_ARG_VALUE("stdio", stdio);
  }
  if (channel)
    options.push(channel);
  return options;
}
function makeCodedError(Base, code, message) {
  let err = new Base(message);
  return err.code = code, err;
}
function nodeGetValidStdio(stdio, sync) {
  let { isArrayBufferView } = require("util/types"), ipc, ipcFd;
  if (typeof stdio === "string")
    stdio = stdioStringToArray(stdio);
  else if (!Array.isArray(stdio))
    throw $ERR_INVALID_ARG_VALUE("stdio", stdio);
  while (stdio.length < 3)
    stdio.push(void 0);
  return stdio = stdio.reduce(function reduceStdioEntry(acc, stdio, i) {
    function cleanup() {
      for (let i = 0;i < acc.length; i++)
        if ((acc[i].type === "pipe" || acc[i].type === "ipc") && acc[i].handle)
          acc[i].handle.close();
    }
    if (stdio ??= i < 3 ? "pipe" : "ignore", stdio === "ignore")
      acc.push({ type: "ignore" });
    else if (stdio === "pipe" || stdio === "overlapped" || typeof stdio === "number" && stdio < 0) {
      let a = {
        type: stdio === "overlapped" ? "overlapped" : "pipe",
        readable: i === 0,
        writable: i !== 0
      };
      if (!sync)
        a.handle = { close() {} };
      acc.push(a);
    } else if (stdio === "ipc") {
      if (sync || ipc !== void 0)
        if (cleanup(), !sync)
          throw $ERR_IPC_ONE_PIPE();
        else
          throw makeCodedError(Error, "ERR_IPC_SYNC_FORK", "IPC cannot be used with synchronous forks");
      ipc = { close() {} }, ipcFd = i, acc.push({ type: "pipe", handle: ipc, ipc: !0 });
    } else if (stdio === "inherit")
      acc.push({ type: "inherit", fd: i });
    else if (typeof stdio === "number")
      acc.push({ type: "fd", fd: stdio });
    else if (typeof stdio.fd === "number") {
      let { fd } = stdio;
      acc.push({ type: "fd", fd });
    } else if (isArrayBufferView(stdio) || typeof stdio === "string") {
      if (!sync) {
        cleanup();
        let inspected = require("util").inspect(stdio);
        throw makeCodedError(TypeError, "ERR_INVALID_SYNC_FORK_INPUT", `Asynchronous forks do not support Buffer, TypedArray, DataView or string input: ${inspected}`);
      }
    } else
      throw cleanup(), $ERR_INVALID_ARG_VALUE("stdio", stdio);
    return acc;
  }, []), { stdio, ipc, ipcFd };
}
var cachedInternalChildProcess, exposedInternals = {
  get "internal/streams/add-abort-signal"() {
    return require("internal/bun/streams/add-abort-signal");
  },
  get "internal/util/debuglog"() {
    return require("internal/bun/util/debuglog");
  },
  get "internal/async_context_frame"() {
    return require("internal/bun/async_context_frame");
  },
  get "internal/async_hooks"() {
    return require("internal/bun/async_hooks");
  },
  get "internal/webstreams/adapters"() {
    return require("internal/bun/webstreams_adapters");
  },
  get "internal/dgram"() {
    return require("internal/bun/dgram");
  },
  get "internal/primordials"() {
    return require("internal/bun/primordials");
  },
  get "internal/validators"() {
    return require("internal/bun/validators");
  },
  get "internal/util/inspect"() {
    return require("internal/bun/util/inspect");
  },
  get "internal/freelist"() {
    return require("internal/bun/freelist");
  },
  get "internal/fixed_queue"() {
    return require("internal/bun/fixed_queue").FixedQueue;
  },
  get "internal/assert/myers_diff"() {
    return require("internal/bun/assert/myers_diff");
  },
  "internal/errors": {
    ...require("internal/bun/errors"),
    get DNSException() {
      return require("internal/bun/dns").DNSException;
    }
  },
  "internal/util": {
    normalizeEncoding: nodeNormalizeEncoding,
    assertCrypto() {},
    getCIDR,
    isError: nodeIsError,
    assignFunctionName,
    kEnumerableProperty: Object.freeze({ __proto__: null, enumerable: !0 }),
    kEmptyObject: nodeKEmptyObject,
    WeakReference
  },
  "internal/event_target": {
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    EventTarget: globalThis.EventTarget,
    kWeakHandler: require("internal/bun/shared").kWeakHandler
  },
  get "internal/child_process"() {
    return cachedInternalChildProcess ??= {
      ChildProcess: require("child_process").ChildProcess,
      getValidStdio: nodeGetValidStdio
    };
  },
  "internal/fs/utils": {
    stringToFlags: $natives.stringToFlagsForTesting,
    validateRmOptionsSync: $natives.rmOptionsForTesting
  }
};
function getWebStreamState(stream) {
  let closed = $webStreamClosedPromise(stream);
  switch (Bun.peek.status(closed)) {
    case "fulfilled":
      return { state: "closed", storedError: void 0 };
    case "rejected":
      return { state: "errored", storedError: Bun.peek(closed) };
    default:
      return { state: $inheritsWritableStream(stream) ? "writable" : "readable", storedError: void 0 };
  }
}
module.exports = {
  exposedInternals,
  getWebStreamState
};
