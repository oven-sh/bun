// What the modules of src/js that src/library.ts compiles expect of Bun. Unlike the prelude, this is an ordinary part of the program.

const { engineModule, engineCall, engineError, hasContext } = __annotations;
/** The module itself would come back as the compiled one. */
const inEngine = (path, ...args) => engineCall("node:stream", path, ...args);

/** The errors that a stream which works as intended can end in. The engine words the others. */
function messageOf(code, method) {
  if (code === "ERR_STREAM_PREMATURE_CLOSE") return "Premature close";
  if (code === "ERR_HTTP_REQUEST_TIMEOUT") return "Request timeout";
  if (code === "ERR_SERVER_NOT_RUNNING") return "Server is not running.";
  if (code === "ERR_SOCKET_CLOSED") return "Socket is closed";
  if (code === "ERR_SOCKET_CLOSED_BEFORE_CONNECTION") return "Socket closed before the connection was established";
  if (code === "ERR_STREAM_WRITE_AFTER_END") return "write after end";
  if (code === "ERR_STREAM_DESTROYED") return `Cannot call ${method} after a stream was destroyed`;
  if (code === "ERR_STREAM_ALREADY_FINISHED") return `Cannot call ${method} after a stream was finished`;
}
const prototypes = { __proto__: null };
function codedError(name, code, message, options) {
  const toString = function () {
    return `${this.name} [${this.code}]: ${this.message}`;
  };
  return Object.setPrototypeOf(
    new Error(message, options),
    (prototypes[code] ??= Object.create(Error.prototype, {
      name: { __proto__: null, value: name, writable: true, configurable: true },
      code: { __proto__: null, value: code, writable: true, enumerable: true, configurable: true },
      toString: { __proto__: null, value: toString, writable: true, configurable: true },
    })),
  );
}
const $makeError = (code, index, ...args) =>
  messageOf(code, "") ? codedError("Error", code, messageOf(code, args[0])) : engineError(index, ...args);
const validator = (expected, test) => (value, name) => {
  if (!test(value)) throw $ERR_INVALID_ARG_TYPE(name, expected, value);
};
/** A name that does not end in a number, or an address as it would be written. */
const PLAIN_DOMAIN = /^(?:[\w*-]+\.)*[A-Za-z*][\w*-]*$|^(?:(?:25[0-5]|(?:2[0-4]|1\d|[1-9])?\d)(?:\.(?!$)|$)){4}$/;
const isPlainDomain = x => typeof x === "string" && x.length < 254 && PLAIN_DOMAIN.test(x) && !/xn--/i.test(x);
function domainToASCII(name) {
  return isPlainDomain(name) ? name.toLowerCase() : engineCall("node:url", "domainToASCII", ...arguments);
}
function domainToUnicode(_name) {
  return engineCall("node:url", "domainToUnicode", ...arguments);
}
/** The parser of hosts would cut a name at "/", decode "%" and take numbers for an address. Certificates are checked against the result. */
function idnaToASCII(name) {
  if (/^[\0-@[-\x7f]*$/.test(name) && !name.includes("xn--")) return name;
  const CUTS = /[^\w.!"$&-\-;=`{}~\x80-\uffff]/g;
  const masked = name.replace(CUTS, "_");
  const text = domainToASCII(masked + ".a").slice(0, -2);
  if (masked === name) return text;
  // Punycode keeps ASCII in its order, and does not depend on which characters those are.
  const hidden = name.split("").filter((_, at) => masked[at] === "_");
  return text.split("_").length === hidden.length + 1 ? text.replace(/_/g, () => hidden.shift()) : "";
}

function adaptStream(C) {
  // The quick way would not ask the engine about its subclasses.
  const test = Function.prototype[Symbol.hasInstance];
  Object.defineProperty(C, Symbol.hasInstance, {
    value(o) {
      return test.call(this, o);
    },
    configurable: true,
  });
  const { setDefaultHighWaterMark: set } = C;
  C.setDefaultHighWaterMark = (objectMode, value) => (
    set(objectMode, value),
    inEngine("setDefaultHighWaterMark", objectMode, value)
  );
}

module.exports = {
  // Bun's have none, and one would lead a context of node:vm to the main realm.
  dropPrototypes(exports) {
    const holders = new Set([exports, exports.prototype ?? exports]);
    for (const holder of holders)
      for (const key of Reflect.ownKeys(holder)) {
        const { value, get, set } = Object.getOwnPropertyDescriptor(holder, key);
        for (const f of [value, get, set]) {
          if (typeof f !== "function" || !f.prototype || key === "constructor") continue;
          if (!(f.name[0] <= "Z")) (holders.add(f), (f.prototype = undefined));
          else if (f.name !== "EventEmitter" && !f.name.startsWith("URL")) holders.add(f).add(f.prototype);
        }
      }
  },
  twin(root, name, path) {
    const C = path.split(".").reduce((o, key) => (key ? o[key] : o), root);
    if (!path) adaptStream(C);
    __annotations.twin(C, name, path);
    __annotations.twin(C.prototype, name, `${path}.prototype`);
  },
  $makeError,
  $makeAbortError: (message = "The operation was aborted", options) =>
    codedError("AbortError", "ABORT_ERR", message, options),
  $toClass(C, name, Base) {
    C.prototype = Object.create(Base.prototype, { constructor: { value: C, writable: true, configurable: true } });
    Object.setPrototypeOf(Object.defineProperty(C, "name", { value: name }), Base);
  },
  $asyncContext: () => hasContext() || undefined,
  $isCallable: x => typeof x === "function",
  $isObject: x => Object(x) === x,
  $toLength: x => Math.max(Math.trunc(x) || 0, 0),
  $inheritsBlob: x => x instanceof Blob,
  $inheritsReadableStream: x => x instanceof ReadableStream,
  $inheritsWritableStream: x => x instanceof WritableStream,
  $inheritsTransformStream: x =>
    [TransformStream, CompressionStream, DecompressionStream, TextEncoderStream, TextDecoderStream].some(
      C => x instanceof C,
    ),
  $webStreamClosedPromise: stream => inEngine("promises.finished", stream),
  $webStreamControllerError: (stream, error) => inEngine("addAbortSignal", AbortSignal.abort(error.cause), stream),
  $newCppFunction: () => __annotations.isStandardOutput,
  $cpp: () => false,
  $bindgen: (file, name) => ({ domainToASCII, domainToUnicode, idnaToASCII })[name],
  $fileURLToPath(given) {
    const url = URL.parse(given);
    return url?.href.startsWith("file:///") && !/%(?![2-7][\dA-E])/.test(url.pathname)
      ? decodeURIComponent(url.pathname)
      : engineCall("node:url", "fileURLToPath", given);
  },
  $internal: {
    SafeSet: Set,
    SafeArrayIterator: function (list) {
      return list;
    },
    kEmptyObject: Object.freeze({ __proto__: null }),
    kWeakHandler: Symbol("kWeak"),
    resistStopPropagation: options => ((options.$kResistStopPropagation = true), options),
    isInsideNodeModules: () => true,
    enabledHooksExist: () => false,
    get AsyncResource() {
      return engineModule(["node:async", "hooks"].join("_")).AsyncResource;
    },
    once: callback =>
      function (...args) {
        const f = callback;
        callback = undefined;
        return f?.apply(this, args);
      },
    validateString: validator("string", x => typeof x === "string"),
    validateBoolean: validator("boolean", x => typeof x === "boolean"),
    validateFunction: validator("function", x => typeof x === "function"),
    validateObject: validator("object", x => typeof x === "object" && x && !Array.isArray(x)),
    validateAbortSignal: validator(
      "AbortSignal",
      x => x === undefined || (typeof x === "object" && x && "aborted" in x),
    ),
    validateInteger(x, name, least = Number.MIN_SAFE_INTEGER, most = Number.MAX_SAFE_INTEGER) {
      if (typeof x !== "number") throw $ERR_INVALID_ARG_TYPE(name, "number", x);
      if (!Number.isInteger(x)) throw $ERR_OUT_OF_RANGE(name, "an integer", x);
      if (x < least || x > most) throw $ERR_OUT_OF_RANGE(name, `>= ${least} && <= ${most}`, x);
    },
    newStreamReadableFromReadableStream: (...args) => inEngine("Readable.fromWeb", ...args),
    newStreamWritableFromWritableStream: (...args) => inEngine("Writable.fromWeb", ...args),
    newStreamDuplexFromReadableWritablePair: (...args) => inEngine("Duplex.fromWeb", ...args),
    newReadableStreamFromStreamReadable: (...args) => inEngine("Readable.toWeb", ...args),
    newWritableStreamFromStreamWritable: (...args) => inEngine("Writable.toWeb", ...args),
    newReadableWritablePairFromDuplex: (...args) => inEngine("Duplex.toWeb", ...args),
  },
};
