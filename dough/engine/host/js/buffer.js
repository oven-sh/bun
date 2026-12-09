"use strict";
const errors = require("internal/errors");
const MAX_LENGTH = 2 ** 32;
const [UTF8, UTF16, LATIN1, ASCII, BASE64, BASE64URL, HEX] = [0, 1, 2, 3, 4, 5, 6];
const encodings = Object.assign(Object.create(null), {
  "utf8": UTF8, "utf-8": UTF8, "ucs2": UTF16, "ucs-2": UTF16, "utf16le": UTF16, "utf-16le": UTF16, "latin1": LATIN1, "binary": LATIN1,
  "ascii": ASCII, "base64": BASE64, "base64url": BASE64URL, "hex": HEX,
});

const isView = ArrayBuffer.isView;
const isAnyArrayBuffer = v => binding.kindOf(v).endsWith("ArrayBuffer");
const isBytes = v => binding.kindOf(v) === "Uint8Array";
const getterOf = (on, name) => Function.prototype.call.bind(Object.getOwnPropertyDescriptor(on, name).get);
const typed = Object.getPrototypeOf(Uint8Array.prototype);
const [lengthOf, bufferOf, offsetOf] = ["length", "buffer", "byteOffset"].map(name => getterOf(typed, name));
const [fillWith, setFrom, copyWithin] = ["fill", "set", "copyWithin"].map(name => Function.prototype.call.bind(typed[name]));
const sizeOf = binding.byteLengthOf;
const isDetached = binding.isDetached;
/** All that it has, whatever kind of view it is */
const bytesOf = (v, start = 0, end = sizeOf(v)) => new Uint8Array(binding.bufferOf(v), binding.byteOffsetOf(v) + start, end - start);
const badType = (name, type, v) => errors.ERR_INVALID_ARG_TYPE(name, "of type " + type, v);
const notBytes = (name, v) => errors.ERR_INVALID_ARG_TYPE(name, "an instance of Buffer or Uint8Array", v);
const outOfRange = errors.ERR_OUT_OF_RANGE;
const between = (name, least, most, v) => outOfRange(name, `>= ${least} and <= ${most}`, v);
const known = name => encodings[name] ?? encodings[name.toLowerCase()];

function encodingOf(v, isStrict, name = `${v}`) {
  const e = known(name);
  if (e !== undefined) return e;
  if (isStrict) errors.expectString(v, "encoding");
  throw errors.ERR_UNKNOWN_ENCODING(name);
}

const encodingToFill = v => (v == null || v === "" ? UTF8 : encodingOf(v, true));

class FastBuffer extends Uint8Array {}

function allocated(size) {
  if (typeof size !== "number") throw badType("size", "number", size);
  if (!(size >= 0 && size <= MAX_LENGTH)) throw outOfRange("size", `>= 0 && <= ${MAX_LENGTH}`, size);
  return new FastBuffer(size);
}

function over(buffer, offset, length) {
  if (isDetached(buffer)) throw new TypeError("Buffer is detached");
  const size = sizeOf(buffer);
  offset = +offset || 0;
  if (offset > size || Math.trunc(offset) < 0) throw errors.ERR_BUFFER_OUT_OF_BOUNDS("offset");
  if (length === undefined) return new FastBuffer(buffer, offset);
  length = +length;
  if (length > size - offset) throw errors.ERR_BUFFER_OUT_OF_BOUNDS("length");
  return new FastBuffer(buffer, offset, length > 0 ? length : 0);
}

function Buffer(value, encodingOrOffset, length) {
  const usual = binding.usualBuffer(value, encodingOrOffset, length);
  if (usual !== undefined) return usual;
  if (arguments.length === 0) return new FastBuffer(0);
  if (Number.isSafeInteger(value) && !Object.is(value, -0)) {
    if (typeof encodingOrOffset === "string") throw badType("string", "string", value);
    if (value < 0 || value > MAX_LENGTH) throw between("size", 0, MAX_LENGTH, value);
  }
  if (typeof value === "number") return allocated(value);
  if (value == null || typeof value === "boolean") {
    throw new TypeError("The first argument must be of type string or an instance of Buffer, ArrayBuffer, Array or an Array-like object. Received " + value);
  }
  if (typeof value === "string" || binding.kindOf(value) === "String") {
    return new FastBuffer(binding.encode(`${value}`, typeof encodingOrOffset === "string" ? encodingOf(encodingOrOffset) : UTF8));
  }
  if (isAnyArrayBuffer(value)) return over(value, encodingOrOffset, length);
  if (isView(value) && isDetached(value)) throw new RangeError("Buffer is detached");
  if (binding.kindOf(value) === "DataView") return new FastBuffer(bytesOf(value));
  if (!Array.isArray(value)) return new FastBuffer(isView(value) && sizeOf(value) === 0 ? 0 : value);
  const made = new FastBuffer(value.length);
  setFrom(made, value);
  return made;
}
const proto = FastBuffer.prototype;
Object.defineProperty(Buffer, "prototype", { __proto__: null, value: proto, writable: false, configurable: false });
Object.defineProperty(proto, "constructor", { __proto__: null, value: Buffer, writable: true, configurable: true });
Object.defineProperty(proto, Symbol.toStringTag, { __proto__: null, value: "Uint8Array", configurable: true });
Object.defineProperty(proto, Symbol.species, { __proto__: null, value: Buffer, enumerable: true });
Object.setPrototypeOf(Buffer, Uint8Array);
binding.bufferPrototype = proto;
binding.Buffer = Buffer;

function repeatIn(b, pattern, offset, end) {
  setFrom(b, pattern.subarray(0, end - offset), offset);
  for (let done = pattern.length; offset + done < end; done *= 2) copyWithin(b, offset + done, offset, Math.min(offset + done, end - done));
}

function fillWithText(b, text, encoding, offset, end) {
  if (text === "") return void fillWith(b, 0, offset, end);
  const pattern = new Uint8Array(binding.encode(text.slice(0, (end - offset) * 2 + 4), encoding));
  if (pattern.length === 0) throw errors.ERR_INVALID_ARG_VALUE("value", text);
  repeatIn(b, pattern, offset, end);
}

Object.assign(Buffer, {
  poolSize: 8192,
  alloc(size) {
    const fill = arguments[1], encoding = arguments[2];
    const b = allocated(size);
    if (b.length === 0 || fill === undefined) return b;
    if (typeof fill === "string") fillWithText(b, fill, encodingToFill(encoding), 0, b.length);
    else if (!isView(fill)) fillWith(b, +fill & 255);
    else if (sizeOf(fill) === 0) throw errors.ERR_INVALID_ARG_VALUE("value", fill);
    else repeatIn(b, bytesOf(fill), 0, b.length);
    return b;
  },
  allocUnsafe: size => allocated(size),
  allocUnsafeSlow: size => allocated(size),
  byteLength(value, encoding) {
    if (typeof value !== "string") {
      if (isView(value) || isAnyArrayBuffer(value)) return sizeOf(value);
      throw badType("string", "string or an instance of Buffer or ArrayBuffer", value);
    }
    const e = (typeof encoding === "string" && known(encoding)) || UTF8;
    if (e === UTF8) return binding.utf8Length(value);
    if (e !== BASE64 && e !== BASE64URL) return e === UTF16 ? value.length * 2 : e === HEX ? value.length >>> 1 : value.length;
    let n = value.length;
    if (value[n - 1] === "=" && --n > 1 && value[n - 1] === "=") n--;
    return Math.floor((n * 3) / 4);
  },
  compare(a, b) {
    if (!isView(a)) throw notBytes("buf1", a);
    if (!isView(b)) throw notBytes("buf2", b);
    return binding.compareBytes(a, b);
  },
  concat(list, total) {
    if (arguments.length === 0) return new FastBuffer(0);
    if (!Array.isArray(list)) throw errors.ERR_INVALID_ARG_TYPE("list", "an instance of Array", list);
    const parts = [];
    for (let i = 0, n = list.length; i < n; i++) parts[i] = list[i];
    if (parts.length === 0) return new FastBuffer(0);
    let size = 0;
    for (let i = 0; i < parts.length; i++) {
      if (!isBytes(parts[i])) throw notBytes(`list[${i}]`, parts[i]);
      if (isDetached(parts[i])) throw new TypeError("ArrayBufferView is detached");
      size += sizeOf(parts[i]);
    }
    if (total !== undefined) size = errors.expectInteger(total, "length", 0, MAX_LENGTH);
    if (size > MAX_LENGTH) {
      throw new RangeError(
        `JavaScriptCore typed arrays are currently limited to ${MAX_LENGTH} bytes. To use an array this large, use an ArrayBuffer instead. If this is causing issues for you, please file an issue in Bun's GitHub repository.`,
      );
    }
    const all = new FastBuffer(size);
    for (let i = 0, at = 0; i < parts.length && at < size; at += sizeOf(parts[i++])) {
      setFrom(all, bytesOf(parts[i], 0, Math.min(sizeOf(parts[i]), size - at)), at);
    }
    return all;
  },
  copyBytesFrom(view) {
    const offset = arguments[1], length = arguments[2];
    if (!isView(view)) throw badType("view", "TypedArray", view);
    const count = binding.kindOf(view) === "DataView" ? sizeOf(view) : lengthOf(view);
    if (count === 0) return new FastBuffer(0);
    const start = offset === undefined ? 0 : errors.expectInteger(offset, "offset", 0);
    if (start >= count) return new FastBuffer(0);
    const end = length === undefined ? count : Math.min(start + errors.expectInteger(length, "length", 0), count);
    return new FastBuffer(bytesOf(view, (start * sizeOf(view)) / count, (end * sizeOf(view)) / count));
  },
  from(value) {
    const encodingOrOffset = arguments[1], length = arguments[2];
    if (typeof value === "string") return Buffer(value, encodingOrOffset);
    if (typeof value === "object" && value !== null) {
      if (isAnyArrayBuffer(value) || (isView(value) && binding.kindOf(value) !== "DataView")) return Buffer(value, encodingOrOffset, length);
      const inner = value.valueOf && value.valueOf();
      if (inner != null && inner !== value && (typeof inner === "string" || typeof inner === "object")) {
        return Buffer.from(inner, encodingOrOffset, length);
      }
      const count = value.length;
      if (count !== undefined || isAnyArrayBuffer(value.buffer)) return typeof count !== "number" || count <= 0 ? new FastBuffer(0) : Buffer(value);
      const { type, data } = value;
      if (type === "Buffer" && Array.isArray(data)) return Buffer(data);
      const toPrimitive = value[Symbol.toPrimitive];
      const primitive = typeof toPrimitive === "function" ? toPrimitive.call(value, "string") : undefined;
      if (typeof primitive === "string") return Buffer(primitive, encodingOrOffset);
    }
    throw badType("first argument", "string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object", value);
  },
  isBuffer: v => v instanceof Buffer,
  isEncoding: name => typeof name === "string" && known(name) !== undefined,
});

function expectBuffer(self, name) {
  if (isBytes(self)) return;
  if (self == null) throw new TypeError("Cannot convert undefined or null to object");
  throw errors.withCode("ERR_INVALID_THIS", `Can only call Buffer.${name} on instances of Buffer`);
}

function expectView(self) {
  if (!isView(self)) throw new TypeError("Expected ArrayBufferView");
}

function expectAttached(view) {
  if (isDetached(view)) throw new TypeError("ArrayBufferView is detached");
}

function startOfSearch(size, offset, needed, forward) {
  if (offset < 0) return offset + size >= 0 ? offset + size : forward || needed === 0 ? 0 : -1;
  return offset + needed <= size ? offset : needed === 0 ? size : forward ? -1 : size - 1;
}

function search(b, [value, offset, end, encoding], forward) {
  const before = sizeOf(b);
  if (typeof end === "string") [encoding, end] = [end, undefined];
  end = +end;
  if (typeof offset === "string") [encoding, offset] = [offset, NaN];
  offset = Math.min(Math.max(+offset, -0x80000000), 0x80000000);
  if (offset !== offset) offset = forward ? 0 : before;
  const isByte = typeof value === "number";
  const isText = typeof value === "string";
  const name = isByte || encoding === undefined ? "utf8" : `${encoding}`;
  if (isText) value = new Uint8Array(binding.encode(value, encodingOf(name)));
  else if (isByte) value = Uint8Array.of(value);
  else if (!isBytes(value)) throw errors.ERR_INVALID_ARG_TYPE("value", "one of type number or string or an instance of Buffer or Uint8Array", value);
  if (isDetached(b)) return -1;
  const unit = known(name) === UTF16 ? 2 : 1;
  const size = isText ? sizeOf(b) - (sizeOf(b) % unit) : sizeOf(b);
  const needed = sizeOf(value);
  end = end !== end ? size : Math.trunc(Math.min(Math.max(end, 0), size));
  end -= end % unit;
  offset = startOfSearch(size, Math.trunc(offset), needed, forward);
  if (needed === 0) return Math.min(offset, end) + 0;
  if (offset < 0 || end === 0 || needed > end || needed < unit || (forward && offset + needed > end)) return -1;
  return binding.findBytes(b, value, Math.min(offset, end - 1), forward, end, unit);
}

function swapped(b, size) {
  expectBuffer(b, "swap" + size * 8);
  if (sizeOf(b) % size !== 0) throw errors.ERR_INVALID_BUFFER_SIZE(`${size * 8}-bits`);
  for (let i = 0; i < sizeOf(b); i += size) bytesOf(b, i, i + size).reverse();
  return b;
}

function toCopyOffset(v) {
  if (Number.isInteger(v)) return v;
  const n = +v;
  return Math.abs(n) <= Number.MAX_SAFE_INTEGER ? Math.floor(n) : 0;
}

function toSliceOffset(v, size) {
  const n = Math.trunc(+v) || 0;
  return n < 0 ? Math.max(n + size, 0) : Math.min(n, size);
}

function slice(start, end) {
  expectBuffer(this, "slice");
  const [size, offset] = [sizeOf(this), offsetOf(this)];
  start = toSliceOffset(start, size);
  end = end === undefined ? size : toSliceOffset(end, size);
  if (isDetached(this)) throw new TypeError("Buffer is detached");
  return new FastBuffer(bufferOf(this), offset + start, Math.max(end - start, 0));
}

const put = (b, text, offset, length, encoding) => binding.encodeInto(text, b, Math.min(offset, sizeOf(b)), Math.min(length, MAX_LENGTH), encoding);

Object.assign(proto, {
  compare(target, targetStart, targetEnd, start, end) {
    expectBuffer(this, "compare");
    if (!isBytes(target)) throw notBytes("target", target);
    const index = (v, name, otherwise) => (v === undefined ? otherwise : errors.expectInteger(v, name, 0, MAX_LENGTH));
    end = index(end, "sourceEnd", sizeOf(this));
    start = index(start, "sourceStart", 0);
    targetEnd = index(targetEnd, "targetEnd", sizeOf(target));
    targetStart = index(targetStart, "targetStart", 0);
    if (targetEnd > sizeOf(target)) throw between("targetEnd", 0, sizeOf(target), targetEnd);
    if (end > sizeOf(this)) throw between("sourceEnd", 0, sizeOf(this), end);
    if (start >= end) return targetStart >= targetEnd ? 0 : -1;
    return targetStart >= targetEnd ? 1 : binding.compareBytes(bytesOf(this, start, end), bytesOf(target, targetStart, targetEnd));
  },
  copy(target, targetStart, start, end) {
    if (!isBytes(this)) throw notBytes("source", this);
    if (!isView(target)) throw notBytes("target", target);
    if ((targetStart = toCopyOffset(targetStart)) < 0) throw outOfRange("targetStart", ">= 0", targetStart);
    if ((start = toCopyOffset(start)) < 0 || start > sizeOf(this)) throw outOfRange("sourceStart", `>= 0 && <= ${sizeOf(this)}`, start);
    if (end !== undefined && (end = toCopyOffset(end)) < 0) throw outOfRange("sourceEnd", ">= 0", end);
    const n = Math.min(Math.min(end ?? Infinity, sizeOf(this)) - start, sizeOf(target) - targetStart);
    if (n <= 0) return 0;
    setFrom(bytesOf(target), bytesOf(this, start, start + n), targetStart);
    return n;
  },
  equals(other) {
    expectBuffer(this, "equals");
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    if (!isView(other)) throw notBytes("otherBuffer", other);
    return binding.compareBytes(this, other) === 0;
  },
  fill(value, offset, end, encoding) {
    expectBuffer(this, "fill");
    const size = sizeOf(this);
    if (typeof value === "string") {
      if (offset === undefined || typeof offset === "string") [encoding, offset, end] = [offset, undefined, undefined];
      else if (typeof end === "string") [encoding, end] = [end, undefined];
      encoding = encodingToFill(encoding);
    }
    if (offset === undefined) end = undefined;
    offset = offset === undefined ? 0 : errors.expectInteger(offset, "offset", 0, MAX_LENGTH);
    end = end === undefined ? size : errors.expectInteger(end, "end", 0, size);
    if (offset >= end) return this;
    if (isView(value) && sizeOf(value) === 0) throw errors.withCode("ERR_INVALID_ARG_VALUE", "Buffer cannot be empty");
    if (typeof value !== "string" && !isView(value)) value = +value & 255;
    if (offset >= (end = Math.min(end, sizeOf(this)))) return this;
    if (typeof value === "string") fillWithText(this, value, encoding, offset, end);
    else if (typeof value === "number") fillWith(this, value, offset, end);
    else repeatIn(this, bytesOf(value), offset, end);
    return this;
  },
  includes(value, offset, encoding) {
    expectBuffer(this, "includes");
    return search(this, arguments, true) !== -1;
  },
  indexOf(value, offset, encoding) {
    expectBuffer(this, "indexOf");
    return search(this, arguments, true);
  },
  inspect(depth, options) {
    expectBuffer(this, "inspect");
    const [most, size] = [mostInspected, sizeOf(this)];
    let text = binding.spacedHex(this, Math.trunc(Math.min(most, size)));
    let hasAny = text !== "";
    if (size > most) text += ` ... ${size - most} more byte${size - most > 1 ? "s" : ""}`;
    const keys = options ? binding.namedKeys(this, options.showHidden) : [];
    if (keys.length > 0) {
      hasAny = true;
      text += (size > 0 ? ", " : " ") + keys.map(key => `${key.description ?? key}: ${binding.inspectOnOneLine(this[key])}`).join(", ");
    }
    return `<Buffer${text}${hasAny ? "" : " "}>`;
  },
  lastIndexOf(value, offset, encoding) {
    expectBuffer(this, "lastIndexOf");
    return search(this, arguments, false);
  },
  slice,
  subarray: slice,
  swap16() {
    return swapped(this, 2);
  },
  swap32() {
    return swapped(this, 4);
  },
  swap64() {
    return swapped(this, 8);
  },
  toJSON() {
    return { type: "Buffer", data: Array.from(this) };
  },
  toString(encoding, start, end, _) {
    expectBuffer(this, "toString");
    const size = sizeOf(this);
    if (size === 0) return "";
    encoding = encoding === undefined ? UTF8 : encodingOf(encoding);
    if ((start = +start) > size) return "";
    end = end === undefined ? size : Math.min(Math.max(Math.trunc(+end) || 0, 0), size);
    return binding.decode(this, start >= 0 ? Math.trunc(start) : 0, end, encoding);
  },
  write(string, offset, length, encoding) {
    expectBuffer(this, "write");
    if (offset === undefined) return errors.expectString(string, "string"), put(this, string, 0, MAX_LENGTH, UTF8);
    if (length === undefined && typeof offset === "string") {
      [string, encoding] = [`${string}`, encodingOf(offset)];
      expectAttached(this);
      return put(this, string, 0, MAX_LENGTH, encoding);
    }
    errors.expectInteger(offset, "offset", 0, sizeOf(this));
    if (typeof length === "string") [encoding, length] = [length, undefined];
    if (length !== undefined) errors.expectInteger(length, "length", 0, sizeOf(this));
    errors.expectString(string, "string");
    if (!encoding) return put(this, string, offset, length ?? MAX_LENGTH, UTF8);
    length ??= sizeOf(this) - offset;
    encoding = encodingOf(encoding);
    expectAttached(this);
    return put(this, string, offset, length, encoding);
  },
});
proto[Symbol.for("nodejs.util.inspect.custom")] = proto.inspect;
Object.defineProperty(proto, "offset", { __proto__: null, get() { return this instanceof Buffer ? this.byteOffset : undefined; }, configurable: true });
Object.defineProperty(proto, "parent", { __proto__: null, get() { return this instanceof Buffer ? this.buffer : undefined; }, configurable: true });

function indexFrom(v, otherwise) {
  if (v === undefined) return otherwise;
  const n = Math.trunc(+v) || 0;
  if (n < 0) throw errors.withCode("ERR_OUT_OF_RANGE", "Index out of range");
  return n;
}

function expectText(v) {
  if (typeof v !== "string") throw errors.withCode("ERR_INVALID_ARG_TYPE", "argument must be a string");
}

function writeExactly(b, string, offset = 0, length = undefined, encoding) {
  offset = +offset;
  if (length !== undefined) length = +length;
  const size = sizeOf(b);
  if (offset < 0 || offset > size) throw errors.ERR_BUFFER_OUT_OF_BOUNDS("offset");
  if (offset === offset && (length < 0 || length > size - offset)) throw errors.ERR_BUFFER_OUT_OF_BOUNDS("length");
  expectText(string);
  return put(b, string, Math.trunc(offset) || 0, length === undefined ? (offset === offset ? size : 0) : Math.max(Math.trunc(length) || 0, 0), encoding);
}

function writeAsFits(b, string, offset, length, encoding) {
  expectText(string);
  const at = indexFrom(offset, 0);
  if (Object(offset) === offset) expectAttached(b);
  if (at > sizeOf(b)) throw errors.ERR_BUFFER_OUT_OF_BOUNDS("offset");
  const most = indexFrom(length, sizeOf(b) - at);
  if (Object(length) === length) expectAttached(b);
  return put(b, string, at, most, encoding);
}

for (const name of ["ascii", "base64", "base64url", "hex", "latin1", "ucs2", "utf16le", "utf8"]) {
  const encoding = encodings[name];
  const write = encoding === UTF8 || encoding === LATIN1 || encoding === ASCII ? writeExactly : writeAsFits;
  proto[name + "Slice"] = function (start, end) {
    expectView(this);
    const size = sizeOf(this);
    if (size === 0 || (start = indexFrom(start, 0)) >= (end = indexFrom(end, size))) return "";
    if (end > size) throw errors.withCode("ERR_OUT_OF_RANGE", "Index out of range");
    return binding.decode(this, start, end, encoding);
  };
  proto[name + "Write"] = function (string, offset, length) {
    expectView(this);
    return write(this, string, offset, length, encoding);
  };
}

function expectOffset(offset) {
  if (typeof offset !== "number") throw badType("offset", "number", offset);
}

/** The bytes that are meant */
function place(b, offset, size) {
  expectOffset(offset);
  if (!isView(b)) throw badType("buf", "Buffer", b);
  if (Math.floor(offset) !== offset) throw outOfRange("offset", "an integer", offset);
  if (binding.kindOf(b) === "DataView") throw between("offset", 0, NaN, offset);
  if (lengthOf(b) < size) throw errors.ERR_BUFFER_OUT_OF_BOUNDS();
  if (offset < 0 || offset + size > lengthOf(b)) throw between("offset", 0, lengthOf(b) - size, offset);
  return bytesOf(b, offset, offset + size);
}

function expectRange(value, least, most, size) {
  if (!(value < least || value > most)) return;
  const n = typeof least === "bigint" ? "n" : "";
  const power = `2${n} ** ${size * 8 - (least < 0 ? 1 : 0)}${n}`;
  throw size <= 4 ? between("value", least, most, value) : outOfRange("value", `>= ${least < 0 ? `-(${power})` : "0" + n} and < ${power}`, value);
}

function readInteger(b, offset, size, little, signed) {
  const bytes = place(b, offset, size);
  let v = 0;
  for (let i = 0; i < size; i++) v = v * 256 + bytes[little ? size - 1 - i : i];
  return signed && v >= 2 ** (size * 8 - 1) ? v - 2 ** (size * 8) : v;
}

function writeInteger(b, value, offset, size, little, signed) {
  value = +value;
  if (size === 1) expectOffset(offset);
  expectRange(value, signed ? -(2 ** (size * 8 - 1)) : 0, 2 ** (size * 8 - (signed ? 1 : 0)) - 1, size);
  const bytes = place(b, offset, size);
  const low = size === 3 ? 2 : 4;
  for (let i = 0; i < size; i++) bytes[little ? i : size - 1 - i] = i < low ? value >> (8 * i) : Math.floor(value / 256 ** low) >> (8 * (i - low));
  return offset + size;
}

function expectWidth(size) {
  if (typeof size !== "number") throw badType("byteLength", "number", size);
  if (size >= 1 && size <= 6 && (size | 0) === size) return size;
  throw outOfRange("byteLength", Math.floor(size) === size ? ">= 1 and <= 6" : "an integer", size);
}

const scratch = new DataView(new ArrayBuffer(8));
const scratchBytes = new Uint8Array(scratch.buffer);
const orZero = v => (v === undefined ? 0 : v);

for (const little of [false, true]) {
  const end = little ? "LE" : "BE";
  for (const [name, signed] of [["Int", true], ["UInt", false]]) {
    for (const size of [1, 2, 4]) {
      const suffix = name + size * 8 + (size === 1 ? "" : end);
      proto["read" + suffix] = function (offset) {
        return readInteger(this, orZero(offset), size, little, signed);
      };
      proto["write" + suffix] = function (value, offset) {
        return writeInteger(this, value, orZero(offset), size, little, signed);
      };
    }
    proto["read" + name + end] = function (offset, size) {
      if (offset === undefined) expectOffset(offset);
      return readInteger(this, offset, expectWidth(size), little, signed);
    };
    proto["write" + name + end] = function (value, offset, size) {
      return writeInteger(this, value, offset, expectWidth(size), little, signed);
    };
  }
  for (const [name, type, size] of [["Float", "Float32", 4], ["Double", "Float64", 8], ["BigInt64", "BigInt64", 8], ["BigUInt64", "BigUint64", 8]]) {
    proto["read" + name + end] = function (offset) {
      scratchBytes.set(place(this, orZero(offset), size));
      return scratch["get" + type](0, little);
    };
    proto["write" + name + end] = function (value, offset) {
      scratch["set" + type](0, value, little);
      place(this, orZero(offset), size).set(scratchBytes.subarray(0, size));
      return orZero(offset) + size;
    };
  }
  for (const [name, least, most] of [["BigInt64", -(2n ** 63n), 2n ** 63n - 1n], ["BigUInt64", 0n, 2n ** 64n - 1n]]) {
    const write = proto["write" + name + end];
    proto["write" + name + end] = function (value, offset, _) {
      if (typeof value !== "bigint") throw badType("value", "bigint", value);
      expectRange(value, least, most, 8);
      return write.call(this, value, offset);
    };
  }
}

function SlowBuffer() {
  return allocated(arguments[0]);
}
Object.defineProperty(SlowBuffer, "prototype", { __proto__: null, value: proto, writable: false, configurable: false });

function toValidate(input, isAboutUtf8) {
  if (!isView(input) && !isAnyArrayBuffer(input)) throw errors.withCode("ERR_INVALID_ARG_TYPE", "First argument must be an ArrayBufferView");
  if (isAboutUtf8 && isView(input)) expectAttached(input);
  if (isDetached(input)) throw errors.ERR_INVALID_STATE("Cannot validate on a detached buffer");
  return input;
}

function cannotTranscode(code, errno) {
  return Object.assign(new Error(`Unable to transcode Buffer [${code}]`), { code, errno });
}

const transcode = (source, from, to) => {
  if (!isBytes(source)) throw notBytes("source", source);
  if (sizeOf(source) === 0) return new FastBuffer(0);
  [from, to] = [from, to].map(v => known(`${v ?? ""}` || "utf8"));
  if (sizeOf(source) === 0) return new FastBuffer(0);
  if (!(from <= ASCII && to <= ASCII)) throw cannotTranscode("U_ILLEGAL_ARGUMENT_ERROR", 1);
  if (to === UTF16 && (from === LATIN1 || from === ASCII)) return new FastBuffer(binding.widened(source).buffer);
  if (from !== UTF8 && sizeOf(source) >= (from === UTF16 ? 2 ** 31 - 1 : 2 ** 30)) throw new RangeError("Out of memory");
  let text = binding.decode(source, 0, sizeOf(source), from === ASCII ? LATIN1 : from);
  const isSound = from === UTF8 ? to !== UTF16 || binding.isUtf8(source) : from !== UTF16 || to !== UTF8 || (text !== "" && text.isWellFormed());
  if (!isSound) throw cannotTranscode("U_INVALID_CHAR_FOUND", 10);
  if (from === ASCII && to !== UTF16) text = text.replace(/[^\0-\x7f]/g, "\ufffd");
  if (from === UTF16) text = text.toWellFormed() + (to === UTF16 && sizeOf(source) % 2 === 1 ? "\ufffd" : "");
  if (to === LATIN1 || to === ASCII) return new FastBuffer(binding.substituted(text, to === ASCII).buffer);
  return new FastBuffer(binding.encode(text, to));
};

exports = module.exports = binding.newDeferring(Object.prototype, { Buffer, SlowBuffer });
for (const name of ["Blob", "File"]) binding.defer(exports, name, () => binding.net()[name]);

let mostInspected = 50;
Object.defineProperty(exports, "INSPECT_MAX_BYTES", {
  __proto__: null,
  get: () => mostInspected,
  set: n => void (mostInspected = errors.expectNumber(n, "INSPECT_MAX_BYTES", 0)),
  enumerable: true,
});
Object.assign(exports, {
  kMaxLength: MAX_LENGTH,
  kStringMaxLength: 2 ** 31 - 1,
  constants: { MAX_LENGTH, MAX_STRING_LENGTH: 2 ** 31 - 1 },
  atob,
  btoa,
  transcode,
  resolveObjectURL: url => require("internal/object-urls").resolve(`${url}`),
  isAscii: input => binding.isAscii(toValidate(input, false)),
  isUtf8: input => binding.isUtf8(toValidate(input, true)),
});

binding.hastenBuffers(Buffer, proto, exports);
proto.toLocaleString = proto.toString;
for (const name of "readBigInt64 readBigUInt64 readDouble readFloat readInt16 readInt32 writeDouble writeFloat writeUInt16 writeUInt32".split(" ")) {
  const little = proto[name + "LE"];
  proto[name] = function () {
    return little.apply(this, arguments);
  };
  binding.dress(proto, `${name}/${little.length}`);
}
binding.dress(Buffer, "from=/3 isBuffer=/1");
binding.dress(proto, "toJSON=/0");
for (const name of Object.keys(proto)) if (/UInt/.test(name) && name !== "readBigUInt64") proto[name.replace("UInt", "Uint")] = proto[name];
