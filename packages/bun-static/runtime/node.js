// The host APIs that programs call in their loops, where a trip to the engine would cost more than the call itself.
// Only ordinary input is handled here. The engine does the rest, and words the errors. prelude.js explains the notation.

const askModule = (module, name, ...args) => ask("this input to a host API", module, name, ...args);
/** For arguments that the function is known to reject. */
const refuse = (module, name, ...args) => throwTypeError(askModule(module, name, ...args));
const isUpTo = (x, limit) => typeof x === "number" && x === (x | 0) && x >= 0 && x <= limit;
const numberOnly = x => (typeof x === "number" ? x : NaN);

// Buffer. "Binary" is a string with one character for each byte.

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_URL = `${BASE64.slice(0, 62)}-_`;
const SEXTETS = Int8Array.from({ length: 128 }, (_, c) =>
  Math.max(...[BASE64, BASE64_URL].map(digits => digits.indexOf(String.fromCharCode(c)))),
);
const isUTF8 = encoding => encoding === "utf8" || encoding === "utf-8";
const isLatin1 = encoding => encoding === "latin1" || encoding === "binary";
const isBytes = x => $is(x, "typed") && x instanceof Uint8Array;
/** Undefined unless every character is a digit. */
function unpackDigits(text, bits) {
  let end = text.length;
  while (bits === 6 && text.charCodeAt(end - 1) === 61) end--;
  const out = new Uint8Array(Math.floor((end * bits) / 8));
  for (let i = 0, at = 0, held = 0, count = 0; i < end; i++) {
    const c = text.charCodeAt(i) | 0;
    const digit = bits === 6 ? (SEXTETS[c] ?? -1) : digitValue(c) | 0;
    if (digit >> bits) return;
    held = (held << bits) | digit;
    if ((count = (count + bits) & 15) >= 8) out[at++] = held >> (count &= 7);
  }
  return $c_bytes_text(out, 0, out.length, 0);
}
function packDigits(bytes, from, to, bits, digits, group) {
  const out = new Uint8Array(Math.ceil(Math.ceil(((to - from) * 8) / bits) / group) * group);
  let at = 0,
    held = 0,
    count = 0;
  for (let i = from; i < to; i++) {
    held = (held << 8) | bytes[i];
    for (count = (count + 8) & 15; count >= bits;)
      out[at++] = $c_str_code(digits, (held >> (count = (count - bits) & 15)) & ((1 << bits) - 1));
  }
  if (count) out[at++] = $c_str_code(digits, (held << (bits - count)) & ((1 << bits) - 1));
  while (at < out.length) out[at++] = 61;
  return $c_bytes_text(out, 0, out.length, 0);
}
function toBinary(text, encoding) {
  if (isUTF8(encoding)) return $c_str_utf8(text);
  if (isLatin1(encoding) || encoding === "ascii") return text;
  const binary =
    encoding === "hex"
      ? unpackDigits(text, 4)
      : encoding === "base64" || encoding === "base64url"
        ? unpackDigits(text, 6)
        : undefined;
  return binary ?? ask("encoding text", text, encoding, "latin1");
}
function textOfBytes(bytes, from, to, encoding) {
  if (isUTF8(encoding)) return $c_bytes_text(bytes, from, to, 1);
  if (encoding === "hex") return packDigits(bytes, from, to, 4, "0123456789abcdef", 1);
  if (encoding === "base64") return packDigits(bytes, from, to, 6, BASE64, 4);
  if (encoding === "base64url") return packDigits(bytes, from, to, 6, BASE64_URL, 1);
  const binary = $c_bytes_text(bytes, from, to, 0);
  if (!binary && bytes.length && !isLatin1(encoding) && encoding !== "ascii")
    ask("encoding text", " ", "latin1", encoding);
  return isLatin1(encoding) || (encoding === "ascii" && $c_str_utf8(binary).length === binary.length)
    ? binary
    : ask("encoding text", binary, "latin1", encoding);
}
const filledWith = (bytes, binary) => ($c_bytes_write(bytes, 0, binary), bytes);
/** The engine shares the bytes, so it can write them although it is only shown them. */
function onBytes(method, self, ...args) {
  "use rare";
  return __mixed ? showTo(method, self, ...args) : $c_sys_trap("these arguments of a Buffer method");
}
const isTooLarge = size => typeof size === "number" && size > 2 ** 29;
function allocator(name) {
  const { [name]: allocate } = {
    [name]: function (size) {
      "use factory";
      if ($fold(isTooLarge, size)) $unsupported("a typed array this long");
      return $typed(
        "Buffer",
        typeof size === "number" && size >= 0 && size < 2 ** 32 ? size >>> 0 : refuse("Buffer", name, size),
      );
    },
  };
  return allocate;
}
const [allocUnsafe, allocZeroed] = [allocator("allocUnsafe"), allocator("alloc")];
const compareBytes = (a, b) => ($is(a, "typed") && $is(b, "typed") ? $c_bytes_compare(a, b) : 0);
Object.assign(HOST.Buffer, {
  allocUnsafe,
  allocUnsafeSlow: allocator("allocUnsafeSlow"),
  alloc: function (size, fill, encoding) {
    "use factory";
    const out = allocZeroed(size);
    if (fill !== undefined && out.length)
      typeof fill === "string" ? out.fill(fill, 0, out.length, encoding) : out.fill(fill);
    return out;
  },
  byteLength: function byteLength(x, encoding) {
    if (typeof x === "string")
      return encoding === undefined || isUTF8(encoding)
        ? $c_str_utf8(x).length
        : +askModule("Buffer", "byteLength", x, encoding);
    return $is(x, "typed") ? x.byteLength : numberOnly(onBytes(byteLength, Buffer, x));
  },
  isEncoding: name =>
    isUTF8(name) ||
    isLatin1(name) ||
    name === "hex" ||
    name === "base64" ||
    askModule("Buffer", "isEncoding", name) === "true",
  concat: function concat(list, length) {
    "use factory";
    if (!$is(list, "array")) return hostOnly(onBytes(concat, Buffer, list, length));
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const part = list[i];
      if ($is(part, "host")) return hostOnly(onBytes(concat, Buffer, list, length));
      total += isBytes(part) ? part.length : throwTypeError(ask("joining buffers", i, part));
    }
    const out = allocUnsafe(
      length === undefined || !list.length
        ? total
        : isUpTo(length, 2 ** 31)
          ? length
          : +ask("joining buffers", -1, length),
    );
    let at = 0;
    for (const part of list) if ($is(part, "typed")) at = (at + $c_bytes_move(out, at, part, 0, part.length)) | 0;
    return out;
  },
});
Object.assign(HOST["Buffer.prototype"], {
  write: function write(text, ...rest) {
    const [a, b, c] = rest;
    const at = typeof a === "string" && rest.length === 1 ? 0 : rest.length ? a : 0;
    const most = typeof b === "string" || b === undefined ? this.length : b;
    const encoding =
      (typeof a === "string" ? a : typeof b === "string" ? b : b === undefined ? undefined : c) ?? "utf8";
    if (
      $is(this, "typed") &&
      typeof text === "string" &&
      typeof encoding === "string" &&
      encoding &&
      isUpTo(at, this.length) &&
      isUpTo(most, this.length) &&
      (c === undefined || typeof b === "number") &&
      text.length <= 2 * $min(numberOnly(most), this.length - numberOnly(at))
    ) {
      const binary = toBinary(text, encoding);
      if (binary.length <= numberOnly(most) && numberOnly(at) + binary.length <= this.length)
        return $c_bytes_write(this, numberOnly(at) | 0, binary);
    }
    return numberOnly(onBytes(write, this, text, ...rest));
  },
  copy: function copy(target, at = 0, from = 0, to = this.length) {
    return $is(this, "typed") &&
      $is(target, "typed") &&
      isBytes(this) &&
      isBytes(target) &&
      isUpTo(at, 2 ** 31) &&
      isUpTo(from, this.length) &&
      isUpTo(to, 2 ** 31)
      ? $c_bytes_move(target, numberOnly(at) | 0, this, numberOnly(from) | 0, numberOnly(to) | 0)
      : numberOnly(onBytes(copy, this, target, at, from, to));
  },
  fill: function fill(value, ...rest) {
    const [from = 0, to = this.length] = rest;
    if (
      isBytes(this) &&
      typeof value === "number" &&
      isUpTo(from, this.length) &&
      isUpTo(to, this.length) &&
      (rest[0] !== undefined || rest[1] === undefined)
    )
      $is(this, "typed") && $c_bytes_fill(this, numberOnly(from) | 0, numberOnly(to) | 0, value & 255);
    else if (__mixed) forward(fill, this, value, ...rest);
    else if (typeof value !== "number") $unsupported("filling a Buffer with this");
    else $c_sys_trap("these arguments of a Buffer method");
    return this;
  },
  equals: function equals(other) {
    return isBytes(this) && isBytes(other) ? !compareBytes(this, other) : !!onBytes(equals, this, other);
  },
  compare: function compare(other, ...rest) {
    return isBytes(this) && isBytes(other) && !rest.length
      ? compareBytes(this, other)
      : numberOnly(onBytes(compare, this, other, ...rest));
  },
});
for (const [kind, size] of [
  ["Int8", 1],
  ["UInt8", 1],
  ["Int16", 2],
  ["UInt16", 2],
  ["Int32", 4],
  ["UInt32", 4],
  ["Float", 4],
  ["Double", 8],
])
  for (const order of size > 1 ? ["LE", "BE"] : [""]) {
    const [reader, writer] = ["read", "write"].map(verb => verb + kind + order);
    const [big, isFloat, isSigned, spare] = [+(order === "BE"), !kind.includes("Int"), kind[0] === "I", 32 - 8 * size];
    const least = isFloat ? -Infinity : isSigned ? -(2 ** (8 * size - 1)) : 0;
    const most = isFloat ? Infinity : least + 2 ** (8 * size) - 1;
    const methods = {
      [reader](at = 0) {
        if (!$is(this, "typed")) return $is(this, "host") ? numberOnly(onBytes(read, this, at)) : badReceiver();
        if (!isUpTo(at, this.length - size)) throwTypeError(ask("this access to a Buffer", this.length, reader, at));
        if (isFloat) return $c_bytes_get_float(this, numberOnly(at) | 0, size, big);
        const bits = $c_bytes_get(this, numberOnly(at) | 0, size, big);
        return isSigned ? (bits << spare) >> spare : bits;
      },
      [writer](given, at = 0) {
        if (!$is(this, "typed"))
          return $is(this, "host") ? numberOnly(onBytes(write, this, +given, at)) : badReceiver();
        const value = +given;
        if (!isUpTo(at, this.length - size) || value < least || value > most)
          throwTypeError(ask("this access to a Buffer", this.length, writer, value, at));
        const position = numberOnly(at) | 0;
        isFloat
          ? $c_bytes_set_float(this, position, size, big, value)
          : $c_bytes_set(this, position, size, big, value | 0);
        return position + size;
      },
    };
    const { [reader]: read, [writer]: write } = methods;
    for (const name of [reader, writer])
      HOST["Buffer.prototype"][name] = HOST["Buffer.prototype"][name.replace("UInt", "Uint")] = methods[name];
  }

HOST["TextEncoder.prototype"] = {
  encode(text = "") {
    const binary = $c_str_utf8(`${text}`);
    return filledWith(new Uint8Array(binary.length), binary);
  },
};
let hasStreamed = false;
HOST["TextDecoder.prototype"] = {
  // One that is static was made during the build, without options.
  decode: function decode(bytes, options) {
    if (options !== undefined) hasStreamed = true;
    if (!$is(this, "shared") || !$is(bytes, "typed") || !isBytes(bytes) || hasStreamed)
      return textOnly(onBytes(decode, this, bytes, options));
    return $c_bytes_text(bytes, bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0, bytes.length, 1);
  },
};

// node:path

function normalizedParts(path, keepsParents) {
  "use shared";
  const parts = [];
  for (const part of path.split("/"))
    if (part !== "..") part && part !== "." && parts.push(part);
    else if (parts.length && parts.at(-1) !== "..") parts.pop();
    else if (keepsParents) parts.push(part);
  return parts;
}
function normalizePath(path) {
  "use shared";
  const root = path.startsWith("/") ? "/" : "";
  const rest = normalizedParts(path, !root).join("/");
  return root && !rest ? root : root + (rest || ".") + (path.endsWith("/") ? "/" : "");
}
/** Where the last name ends. */
function beforeSlashes(path) {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return end;
}
function lastName(path) {
  "use shared";
  const end = beforeSlashes(path);
  return end ? path.slice(path.lastIndexOf("/", end - 1) + 1, end) : "";
}
const absoluteParts = path => normalizedParts(path.startsWith("/") ? path : `${process.cwd()}/${path}`, false);
const onPath = (name, f) => ({
  [name]: path => (typeof path === "string" ? f(path) : refuse("node:path", name, path)),
});
Object.assign(
  HOST["node:path"],
  onPath("normalize", normalizePath),
  onPath("isAbsolute", path => path.startsWith("/")),
  onPath("dirname", path => {
    const at = path.lastIndexOf("/", beforeSlashes(path) - 1);
    return at < 0 ? "." : path.slice(0, at < 2 && path.startsWith("/") ? at + 1 : at);
  }),
  onPath("extname", path => {
    const end = beforeSlashes(path);
    let at = end - 1;
    while (at > 0 && path.charCodeAt(at) !== 46 && path.charCodeAt(at) !== 47) at--;
    return at > 0 &&
      path.charCodeAt(at) === 46 &&
      path.charCodeAt(at - 1) !== 47 &&
      (at < end - 1 || lastName(path) !== "..")
      ? path.slice(at, end)
      : "";
  }),
  {
    basename(path, suffix) {
      if (typeof path === "string") {
        const name = lastName(path);
        if (suffix === undefined) return name;
        if (typeof suffix === "string" && suffix.length < name.length)
          return name.endsWith(suffix) ? name.slice(0, name.length - suffix.length) : name;
      }
      return askModule("node:path", "basename", path, suffix);
    },
    join(...paths) {
      let joined = "";
      for (const path of paths)
        if (typeof path !== "string") refuse("node:path", "join", ...paths);
        else if (path) joined = joined ? `${joined}/${path}` : path;
      return normalizePath(joined);
    },
    resolve(...paths) {
      let joined = "";
      for (let i = paths.length - 1; i >= 0 && !joined.startsWith("/"); i--) {
        const path = paths[i];
        if (typeof path !== "string") refuse("node:path", "resolve", ...paths);
        else if (path) joined = `${path}/${joined}`;
      }
      return `/${absoluteParts(joined).join("/")}`;
    },
    relative(from, to) {
      if (typeof from !== "string" || typeof to !== "string") return refuse("node:path", "relative", from, to);
      const [a, b] = [absoluteParts(from), absoluteParts(to)];
      let common = 0;
      while (common < a.length && a[common] === b[common]) common++;
      return a.slice(common).fill("..").concat(b.slice(common)).join("/");
    },
  },
);

// node:crypto

const hashPrototype = () => __module("node:crypto").Hash.prototype;
function newHash(size) {
  const hash = $create($fold(hashPrototype, 0));
  hash.$$algorithm = size;
  hash.$$context = new Uint8Array(256);
  hash.$$finished = false;
  return hash;
}
function contextOf(hash) {
  if (hash.$$finished) throw withCode(new Error("Digest already called"), "ERR_CRYPTO_HASH_FINALIZED");
  return hash.$$context ?? badReceiver();
}
HOST["node:crypto"] = {
  createHash: function createHash(name, options) {
    const size =
      name === "md5" ? 16 : name === "sha1" ? 20 : name === "sha256" ? 32 : name === "sha512" ? 64 : undefined;
    if (size === undefined || options !== undefined || __sharesHashes)
      return __mixed ? hostOnly(forward(createHash, undefined, name, options)) : $unsupported("this hash");
    const hash = newHash(size);
    return ($c_bytes_hash(hash.$$context, size, 0, hash.$$context), hash);
  },
};
HOST["node:crypto.Hash.prototype"] = {
  update: function update(data, encoding) {
    if ($is(this, "host")) return hostOnly(forward(update, this, data, encoding));
    const context = contextOf(this);
    if (typeof data === "string") {
      if (data.length & 1 && textOnly(encoding).toLowerCase() === "hex") refuse("hash", "update", data, encoding);
      const binary = toBinary(data, typeof encoding === "string" && Buffer.isEncoding(encoding) ? encoding : "utf8");
      $c_bytes_hash(context, this.$$algorithm | 0, 1, filledWith(new Uint8Array(binary.length), binary));
    } else if (!ArrayBuffer.isView(data)) refuse("hash", "update", data);
    else if ($is(data, "host"))
      for (let at = 0, part; (part = ask("the bytes of a view", data.$$value, at)); at += part.length)
        $c_bytes_hash(context, this.$$algorithm | 0, 1, filledWith(new Uint8Array(part.length), part));
    else {
      const bytes = isBytes(data) ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      if ($is(bytes, "typed")) $c_bytes_hash(context, this.$$algorithm | 0, 1, bytes);
    }
    return this;
  },
  digest: function digest(given) {
    const encoding = $is(given, "object") ? `${given}` : given;
    if ($is(this, "host")) return forward(digest, this, encoding);
    const out = $typed("Buffer", this.$$algorithm & 127);
    $c_bytes_hash(contextOf(this), out.length, 2, out);
    this.$$finished = true;
    return typeof encoding === "string" && Buffer.isEncoding(encoding)
      ? textOfBytes(out, 0, out.length, encoding)
      : out;
  },
};

__native(unescape, text =>
  `${text}`.split("%").reduce((out, part) => {
    const [from, to] = part[0] === "u" ? [1, 5] : [0, 2];
    let code = 0;
    for (let i = from; i < to; i++)
      code = digitValue(part.charCodeAt(i)) < 16 ? code * 16 + digitValue(part.charCodeAt(i)) : NaN;
    return code === code ? out + String.fromCharCode(code) + part.slice(to) : `${out}%${part}`;
  }),
);

// node:assert

HOST["node:assert"] = function ok(...args) {
  const [value, message] = args;
  if (value) return;
  if (!__mixed) $c_sys_trap("a failed assertion");
  args.length > 1
    ? forward(ok, undefined, value, message)
    : args.length
      ? forward(ok, undefined, value)
      : forward(ok, undefined);
};
HOST["node:assert"].ok = HOST["node:assert"];

// node:events. The engine's methods work on these objects too, so `_events` is as in src/js/node/events.ts.

const [SHAPE_MODE, CAPTURE] = [Symbol("shapeMode"), Symbol("kCapture")];
function EventEmitter() {
  const isPrepared = this._events !== undefined && this._events !== Object.getPrototypeOf(this)._events;
  if (!isPrepared) forgetListeners(this);
  this._maxListeners ??= undefined;
  this[SHAPE_MODE] = isPrepared;
  this[CAPTURE] = false;
}
function forgetListeners(emitter) {
  emitter._events = Object.create(null);
  emitter._eventsCount = 0;
}
const listenerOnly = f => (typeof f === "function" ? f : refuse("emitter", "on", "", f));
const listOfListeners = found => (found === undefined ? [] : typeof found === "function" ? [found] : [...found]);
function insertListener(emitter, type, f, atFront) {
  if (!emitter._events) forgetListeners(emitter);
  else if (emitter._events.newListener !== undefined) emitter.emit("newListener", type, f.listener ?? f);
  const found = emitter._events[type];
  if (found === undefined) return ((emitter._events[type] = f), emitter._eventsCount++, emitter);
  const list = (emitter._events[type] = listOfListeners(found));
  atFront ? list.unshift(f) : list.push(f);
  const most = emitter._maxListeners ?? 10;
  if (found.warned) list.warned = true;
  else if (__mixed && most > 0 && list.length > most) {
    list.warned = true;
    process.emitWarning(
      `Possible EventEmitter memory leak detected. ${list.length} ${String(type)} listeners added to [${emitter.constructor?.name}]. MaxListeners is ${most}. Use emitter.setMaxListeners() to increase limit`,
      "MaxListenersExceededWarning",
    );
  }
  return emitter;
}
function onlyOnce(emitter, type, f) {
  let hasFired = false;
  const wrapper = function onceWrapper(...args) {
    if (hasFired) return;
    hasFired = true;
    emitter.removeListener(type, onceWrapper);
    return f.call(emitter, ...args);
  };
  wrapper.listener = f;
  return wrapper;
}
Object.assign(EventEmitter.prototype, {
  setMaxListeners(n) {
    this._maxListeners = typeof n === "number" && n >= 0 ? n : refuse("emitter", "setMaxListeners", n);
    return this;
  },
  getMaxListeners() {
    return this._maxListeners ?? 10;
  },
  emit(type, ...args) {
    const found = this._events?.[type];
    if (typeof found === "function") found.call(this, ...args);
    else if (found !== undefined) for (const f of found) f.call(this, ...args);
    else if (type === "error") unhandledEvent(...args);
    return found !== undefined;
  },
  addListener(type, listener) {
    return insertListener(this, type, listenerOnly(listener), false);
  },
  prependListener(type, listener) {
    return insertListener(this, type, listenerOnly(listener), true);
  },
  once(type, listener) {
    return (this.on(type, onlyOnce(this, type, listenerOnly(listener))), this);
  },
  prependOnceListener(type, listener) {
    return (this.prependListener(type, onlyOnce(this, type, listenerOnly(listener))), this);
  },
  removeListener(type, listener) {
    listenerOnly(listener);
    const events = this._events;
    const found = events?.[type];
    const list = listOfListeners(found);
    const at = list.findLastIndex(f => f === listener || f.listener === listener);
    if (at < 0) return this;
    list.splice(at, 1);
    if (found.warned) list.warned = true;
    if (list.length) events[type] = list.length === 1 ? list[0] : list;
    else (this._eventsCount--, delete events[type]);
    if (events.removeListener !== undefined || (type === "removeListener" && !this._eventsCount))
      this.emit("removeListener", type, listener.listener ?? listener);
    return this;
  },
  removeAllListeners(type) {
    const events = this._events;
    if (events === undefined) return this;
    if (!arguments.length) {
      if (events.removeListener !== undefined) {
        for (const key of Reflect.ownKeys(events)) if (key !== "removeListener") this.removeAllListeners(key);
        this.removeAllListeners("removeListener");
      }
      forgetListeners(this);
    } else if (events.removeListener !== undefined)
      for (const f of listOfListeners(events[type]).reverse()) this.removeListener(type, f);
    else if (events[type] !== undefined) (this._eventsCount--, delete events[type]);
    return this;
  },
  listeners(type) {
    return listOfListeners(this._events?.[type]).map(f => f.listener ?? f);
  },
  rawListeners(type) {
    return listOfListeners(this._events?.[type]);
  },
  listenerCount(type, listener) {
    const found = this._events?.[type];
    if (listener != null) return listOfListeners(found).filter(f => f === listener || f.listener === listener).length;
    return found === undefined ? 0 : typeof found === "function" ? 1 : found.length;
  },
  eventNames() {
    return this._eventsCount > 0 ? Reflect.ownKeys(this._events) : [];
  },
  _eventsCount: 0,
});
Object.assign(EventEmitter.prototype, {
  on: EventEmitter.prototype.addListener,
  off: EventEmitter.prototype.removeListener,
});
function unhandledEvent(context) {
  "use rare";
  if ($is(context, "host") ? forward(Error.isError, undefined, context) : context instanceof Error) throw context;
  const text =
    $is(context, "object") && __mixed
      ? textOnly(showTo(__module("node:util").inspect, undefined, context))
      : askModule("node:util", "inspect", context);
  const error = withCode(new Error(`Unhandled error. (${text})`), "ERR_UNHANDLED_ERROR");
  error.context = context;
  throw error;
}
EventEmitter.once = function once(emitter, type, options) {
  if (options !== undefined || $is(emitter, "remote") || !(emitter instanceof EventEmitter))
    return __mixed ? forward(once, undefined, emitter, type, options) : $c_sys_trap("this use of events.once");
  return nextEvent(emitter, type);
};
const nextEvent = async (emitter, type) => {
  return new Promise((resolve, reject) => {
    const fail = error => (emitter.removeListener(type, succeed), reject(error));
    const succeed = (...args) => (emitter.removeListener("error", fail), resolve(args));
    emitter.once(type, succeed);
    if (type !== "error") emitter.once("error", fail);
  });
};
if (!__mentions.emitterOptions) HOST["node:events"] = EventEmitter;

// The process

HOST.process.cwd = () => $c_sys_directory() ?? askModule("node:process", "cwd");
HOST.process.getBuiltinModule = function getBuiltinModule(name) {
  return (
    $fold(builtinModule, name) ?? (__mixed ? forward(getBuiltinModule, process, name) : $unsupported("this require"))
  );
};
HOST["node:os"].homedir = () => ($runtimeOnly(), process.env.HOME || askModule("node:os", "homedir"));
HOST["node:tty"] = { isatty: fd => isUpTo(fd, 2 ** 31) && $c_sys_is_terminal(numberOnly(fd) | 0) };
