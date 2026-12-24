// What the prelude would ask of the engine comes here first. Undefined lets the request go on.

const { hasOwnProperty, toString, valueOf } = Object.prototype;
const isCount = x => typeof x === "number" && x >>> 0 === x;
const isOwnBuffer = x => $prelude.isBytes(x) && x instanceof Uint8Array;
/** It may be the original of a static one, which only the engine can tell. */
const isEngineFunction = x => typeof x === "function" && $prelude.isHost(x);
const ENCODINGS = /^(utf-?8|utf-?16le|ucs-?2|latin1|binary|ascii|hex|base64(url)?)$/;

function callBuiltin(f, self, a, b, c, d) {
  const { name } = f;
  switch (name) {
    case "[Symbol.asyncIterator]": {
      const { prototype } = Object.getPrototypeOf(async function* () {});
      return f === Object.getPrototypeOf(prototype)[Symbol.asyncIterator] ? self : undefined;
    }
    case "toLocaleString":
    case "toLocaleDateString":
    case "toLocaleTimeString":
      if (
        typeof self === "number"
          ? f === Number.prototype[name]
          : typeof self === "bigint" && f === BigInt.prototype[name]
      )
        return require("./numerals").numberInLocale(self, a, b);
      return f === Date.prototype[name] && self instanceof Date
        ? require("./intl").dateInLocale(Date.prototype.getTime.call(self), name, a, b)
        : undefined;
    case "localeCompare":
      return f === String.prototype[name] && typeof self === "string" && typeof a === "string"
        ? $optional("./collation")?.localeCompare(self, a, b, c)
        : undefined;
    case "get byteLength":
      return require("node:util/types").isSharedArrayBuffer(self) ? $prelude.sizeOfBuffer(self) : undefined;
    case "byteLength":
      return f === Buffer.byteLength ? $typedArrayOf(a)?.byteLength : undefined;
    case "fill":
      return f === Buffer.prototype.fill && isOwnBuffer(self) ? fillBuffer(self, a, b, c, d) : undefined;
    case "search": {
      const key = ["indexOf", "lastIndexOf", "includes"].find(key => f === Buffer.prototype[key]);
      return key && isOwnBuffer(self) ? searchBuffer(self, key, a, b, c, d) : undefined;
    }
    case "copy":
      if (
        f !== Buffer.prototype.copy ||
        !isOwnBuffer(self) ||
        !isOwnBuffer(a) ||
        ![b, c, d].every(isCount) ||
        c > self.length
      )
        return;
      return b >= a.length || c >= d ? 0 : d > self.length ? self.copy(a, b, c, self.length) : undefined;
    case "toJSON":
      if (f === Buffer.prototype.toJSON && isOwnBuffer(self)) return { type: "Buffer", data: [...self] };
      if (f !== URLSearchParams.prototype.toJSON || $prelude.isHost(self) || !(self instanceof URLSearchParams)) return;
      return Object.fromEntries(valuesByName(self));
    case "inspect":
      if (
        f !== Buffer.prototype.inspect ||
        !isOwnBuffer(self) ||
        $prelude.engineLeads() ||
        b?.showHidden ||
        self.length > 1e5
      )
        return;
      if (Reflect.ownKeys(self).length !== self.length || self.constructor !== Buffer) return;
      return `<Buffer ${self.toString("hex", 0, 50).replace(/..(?!$)/g, "$& ")}${self.length > 50 ? ` ... ${self.length - 50} more byte${self.length > 51 ? "s" : ""}` : ""}>`;
    case "decode":
      return $optional("./decoders")?.decodeWith(self, a, b);
    case "anonymous":
      return require("./urls").inspected(f, self, a, b);
    case "hexSlice":
    case "latin1Slice":
    case "utf8Slice":
      if (f !== Buffer.prototype[name] || !isOwnBuffer(self) || !isCount(a) || !isCount(b) || a > b || b > self.length)
        return;
      return Buffer.prototype.toString.call(self, name.slice(0, -"Slice".length), a, b);
  }
  if (name.endsWith("DeepStrictEqual") && f === require("node:util").isDeepStrictEqual && !c)
    return require("./equality").isDeepStrictEqual(a, b);
  if ($hasThreads && Object.hasOwn(Atomics, name) && f === Atomics[name])
    return $optional("./threads").sharedBuffers().atomically(name, a, b, c, d);
  if ($hasThreads && f === SharedArrayBuffer.prototype.slice)
    return $optional("./threads").sharedBuffers().slice(self, a, b);
  // Otherwise only the engine can start another thread.
  if (!$prelude.engineLeads() && Object.hasOwn(Atomics, name) && f === Atomics[name])
    return require("./memory").atomically(name, a, b, c, d);
  return require("./leftovers").get(f)?.(self, a, b);
}
function valuesByName(query) {
  const all = new Map();
  for (const [name, text] of query) {
    const before = all.get(name);
    typeof before === "object" ? before.push(text) : all.set(name, before === undefined ? text : [before, text]);
  }
  return all;
}
function fillBuffer(bytes, value, from, to = bytes.length, encoding) {
  if (from === undefined) [from, to, encoding] = [0, bytes.length];
  if (!isCount(from) || !isCount(to) || to > bytes.length || !(encoding === undefined || ENCODINGS.test(encoding)))
    return;
  if (value == null) return (Uint8Array.prototype.fill.call(bytes, 0, from, to), bytes);
  const part = (typeof value === "string" || (isOwnBuffer(value) && value.length > 0)) && Buffer.from(value, encoding);
  if (!part.length) return;
  for (let at = from; at < to; at++) bytes[at] = part[(at - from) % part.length];
  return bytes;
}
function searchBuffer(bytes, name, value, from, end, encoding) {
  if (typeof end === "string") [end, encoding] = [undefined, end];
  if (typeof from === "string") [from, encoding] = [undefined, from];
  if (end !== undefined || ![undefined, "utf8", "utf-8", "latin1", "binary"].includes(encoding)) return;
  const part = typeof value === "string" ? Buffer.from(value, encoding) : value;
  if (
    !(typeof part === "number" || (isOwnBuffer(part) && part.length)) ||
    !(from === undefined || Number.isInteger(from))
  )
    return;
  if (from < 0 && (from += bytes.length) < 0 && name === "lastIndexOf") return -1;
  return Buffer.prototype[name].call(
    bytes,
    part,
    from === undefined ? from : Math.max(Math.min(from, bytes.length), 0),
  );
}

const READS_ONLY =
  /^(at|concat|flat|includes|join|slice|with|(lastI|i)ndexOf|to(Reversed|Sorted|Spliced)|(every|some|filter|find\w*|flatMap|map|forEach|reduce\w*))$/;
/** Elements that were defined one by one are out of line. If they cannot change, a copy is as good. The result is in a list. */
function onFrozenArray(f, self, ...args) {
  const match = f === Array.prototype[f.name] && READS_ONLY.exec(f.name);
  if (!match || $prelude.partsOfProxy(self) || !Object.isFrozen(self)) return;
  if (Object.getPrototypeOf(self) !== Array.prototype || Reflect.ownKeys(self).length !== self.length + 1) return;
  const [copy, [callback]] = [[], args];
  for (let n = 0; n < self.length; n++)
    if (Object.hasOwn(Object.getOwnPropertyDescriptor(self, n) ?? {}, "value")) copy.push(self[n]);
    else return;
  if (match[4] && typeof callback === "function")
    args[0] = function (...given) {
      return callback.apply(this, given.with(-1, self));
    };
  return [f.apply(copy, args)];
}

function construct(C, a, b, c) {
  if (C === SuppressedError)
    return Object.defineProperties(Object.setPrototypeOf(new Error(c), C.prototype), {
      error: { __proto__: null, value: a, writable: true, configurable: true },
      suppressed: { __proto__: null, value: b, writable: true, configurable: true },
    });
  if (C === TextDecoder) return $optional("./decoders")?.newDecoder(a, b);
  if (C === Intl.Segmenter) return require("./intl").newSegmenter(a, b);
  if (C === Intl.Collator) return $optional("./collation")?.newCollator(a, b);
  if (C === SharedArrayBuffer && $hasThreads && b?.maxByteLength === undefined) {
    const length = Math.trunc(a) || 0;
    if (length >= 0 && length <= 2 ** 29) return $optional("./threads").sharedBuffers().newSharedBuffer(length);
  }
  if (C === SharedArrayBuffer && isCount((a ??= 0)) && a < 2 ** 28 && b === undefined && !$prelude.engineLeads())
    return $prelude.newSharedBuffer(a);
  if (C === BigInt64Array || C === BigUint64Array) return $optional("./views")?.newBigView(C, a, b, c);
  if (C === Float16Array && a === undefined) return $optional("./views")?.emptyFloat16Array();
}

/** The prelude only reads digits that are regular, and names of encodings in lower case. */
function convertText(text, from, to) {
  const [source, target] = [`${from}`.toLowerCase(), `${to}`.toLowerCase()];
  if (!ENCODINGS.test(source) || !ENCODINGS.test(target)) return;
  if (source !== from || target !== to) return Buffer.from(text, source).toString(target);
  if (to === "ascii") return text.replace(/[\x80-\xff]/g, c => String.fromCharCode(c.charCodeAt(0) & 127));
  if (/[^\0-\x7f]/.test(text) || (from !== "hex" && /=[\s=]*[^\s=]/.test(text))) return;
  const digits = from === "hex" ? /^[\da-f]*/i.exec(text)[0] : text.replace(/[^\w+/-]/g, "");
  const whole = digits.length % (from === "hex" ? 2 : 4) === 1 ? digits.slice(0, -1) : digits;
  if (whole !== text) return Buffer.from(whole, from).toString(to);
}
const warnings = new Set();
function warnOfDelay(delay) {
  const [kind, text] =
    delay > 0
      ? ["Overflow", "does not fit into a 32-bit signed integer"]
      : delay < 0
        ? ["Negative", "is a negative number"]
        : ["NaN", "is not a number"];
  if (!warnings.has(kind))
    $provided("process.emitWarning", require("./process"))(
      `${delay} ${text}.\nTimeout duration was set to 1.`,
      `Timeout${kind}Warning`,
    );
  if (kind !== "Overflow") warnings.add(kind);
}
/** One of QUESTIONS in engine.js. */
function answer(what, ...values) {
  const [a, b, c, d] = values;
  switch (what) {
    case "an odd delay":
      return (warnOfDelay(a), "");
    case "making a date":
      return require("./dates").makeDate(...values);
    case "this method of a date":
      return require("./dates").callMethod(...values);
    case "encoding text":
      return convertText(a, b, c);
    case "this group name":
      return a.replace(/\\u(?:\{(\w+)\}|(\w{4}))/g, (_, long, short) =>
        String.fromCodePoint(parseInt(long ?? short, 16)),
      );
    case "this method of a primitive":
      if (b === "toLowerCase") return $sys.icuLowerCase(a);
      if (b === "toLocaleString") return require("./numerals").numberInLocale(a);
      return /^toLocale\w+Case$/.test(b) && (c === "en" || c === "en-US") ? a[b.replace("Locale", "")]() : undefined;
    case "this input to a host API":
      if (a === "node:process" && b === "cwd")
        throw Object.assign(require("./errors").systemError(-2, "uv_cwd"), {
          message:
            "ENOENT: process.cwd failed with error no such file or directory, the current working directory was likely removed without changing the working directory, uv_cwd",
        });
      if (a === "Buffer" && b === "isEncoding") return typeof c === "string" && ENCODINGS.test(c.toLowerCase());
      if (typeof c !== "string" || typeof d !== "string") return;
      if (a === "node:path" && b === "basename") return $sys.windowsPath(0, c, d);
      if (a !== "Buffer" || b !== "byteLength") return;
      if (d !== d.toLowerCase()) return Buffer.byteLength(c, d.toLowerCase());
      if (d === "hex") return c.length >> 1;
      if (d === "base64" || d === "base64url")
        return Math.floor(((c.length - c.endsWith("=") - c.endsWith("==")) * 3) / 4);
  }
}

/** One of OPERATIONS in engine.js, as open/requests.js offers them. */
function request(operation, ...operands) {
  const [a, b] = operands;
  switch (operation) {
    case "makeError":
      return require("./wording").makeError(...operands);
    case "load":
      return require("./loading").refuseIfAbsent(a, "require-call");
    case "import": {
      const error = b === undefined && require("./loading").errorIfAbsent(a, "import-statement");
      return error ? Promise.reject(error) : undefined;
    }
    case "keysOf":
    case "has":
      return require("./globals")[operation](b);
  }
}
function refuse(error) {
  if (error) throw error;
}

// The first three return their operands to let the request go on.
module.exports = {
  call(operands) {
    const [f, self, a, b, c, d] = $prelude.elementsOf(operands);
    const isOnHandle = $prelude.isHost(self);
    if (isOnHandle && (f === hasOwnProperty || f === toString || f === valueOf)) return operands;
    const onCopy = !isOnHandle && Array.isArray(self) && onFrozenArray(...operands);
    if (onCopy) return onCopy[0];
    if (f === structuredClone)
      return ((operands.length > 2 && require("./cloning").cloneWithOptions(a, b, operands.length > 3)) || [
        operands,
      ])[0];
    if (typeof f.name !== "string") return operands;
    const result = callBuiltin(f, self, a, b, c, d);
    if (result != null) return result;
    const assertions = $optional("./assertions");
    const assertion = assertions?.counterpartOf(f);
    if (assertion && !isEngineFunction(a) && !isEngineFunction(b))
      return assertions.callFromStandIn(assertion, self, operands.slice(2));
    if (operands.length > 2) refuse(require("./refusals").ofCall(f, self, a, b));
    return operands;
  },
  construct(operands) {
    // Only a SharedArrayBuffer gets here for a derived class.
    const isDerived = operands[0] !== operands[1];
    const made = isDerived && !$hasThreads ? undefined : construct(operands[1], operands[2], operands[3], operands[4]);
    return made && isDerived ? Object.setPrototypeOf(made, operands[0].prototype) : (made ?? operands);
  },
  request: (operation, operands) => request(operation, ...operands) ?? operands,
  answer: (...question) => answer(...question) ?? refuse(require("./refusals").ofQuestion(...question)),
  newMeta: () => require("./loading").newMeta(),
  extensions: () => require("./loading").extensions(),
  cache: () => require("./loading").cache(),
  resolver: () => require("./loading").resolve,
};
