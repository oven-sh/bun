// The less central parts of the standard library. prelude.js explains the notation.

// Arrays

for (const proto of [Array.prototype, TypedArray.prototype]) {
  implement(proto, {
    lastIndexOf(item, from) {
      const start = arguments.length < 2 ? -1 : indexOf(from);
      for (let i = start < 0 ? this.length + start : $min(start, this.length - 1); i >= 0; i--)
        if ($at(this, i) === item && $present(this, i)) return i;
      return -1;
    },
    findLast(f, self) {
      for (let i = this.length - 1; i >= 0; i--) {
        const item = this[i];
        if ($call(f, self, item, i, this)) return item;
      }
    },
    findLastIndex(f, self) {
      for (let i = this.length - 1; i >= 0; i--) if ($call(f, self, this[i], i, this)) return i;
      return -1;
    },
    reduceRight(f, ...initial) {
      let i = this.length - 1;
      if (!initial.length) while (i >= 0 && !$present(this, i)) i--;
      let sum = initial.length
        ? initial[0]
        : i >= 0
          ? $at(this, i--)
          : throwTypeError("reduceRight of empty array with no initial value");
      for (; i >= 0; i--) if (i < this.length && $present(this, i)) sum = f(sum, $at(this, i), i, this);
      return sum;
    },
    copyWithin(target, start, end) {
      const at = relative(target, this.length, 0);
      const items = this.slice(start, end);
      for (let i = 0; i < items.length && at + i < this.length; i++)
        $present(items, i) ? $put(this, at + i, $at(items, i)) : delete this[at + i];
      return this;
    },
  });
}
const ARGUMENTS = Object.create(Object.prototype, {
  length: { value: 0 },
  callee: { get: () => throwTypeError("'arguments', 'callee', and 'caller' cannot be accessed in this context.") },
  [Symbol.iterator]: { value: Array.prototype.values },
});

// Buffers. A typed array owns its bytes until someone asks for its buffer, which then takes them over.

class Bytes extends Uint8Array {}
__native(ArrayBuffer, function (length, options) {
  "use shared";
  if (!(this instanceof ArrayBuffer) || this.$$bytes)
    throwTypeError("calling ArrayBuffer constructor without new is invalid");
  if (options !== undefined) $unsupported("resizable buffers");
  this.$$bytes = $typed("Bytes", arrayLength(Math.trunc(length) || 0));
});
function bufferOf(view) {
  "use shared";
  if (!$is(view, "typed")) return throwTypeError("Receiver should be a typed array view");
  const known = view.$$buffer;
  if (known) return known;
  const buffer = new ArrayBuffer(0);
  $c_bytes_adopt(buffer.$$bytes, view, view.$$size);
  return (view.$$buffer = buffer);
}
function attach(view, buffer, offset, count) {
  if (!$is(view, "typed") || view.length || view.$$buffer)
    return throwTypeError("Receiver should be a typed array view");
  if (!$c_bytes_view(view, buffer.$$bytes, offset, count, view.$$size))
    throw new RangeError("Length out of range of buffer");
  view.$$buffer = buffer;
  return view;
}
/** emit.ts looks for this name. */
function viewOfBuffer(view, buffer, start, length) {
  const offset = indexOf(start);
  const rest = buffer.byteLength - offset;
  if (offset % view.$$size || (length === undefined && rest % view.$$size))
    throw new RangeError("Byte offset is not aligned");
  return attach(view, buffer, offset, indexOf(length === undefined ? rest / view.$$size : length));
}
implement(ArrayBuffer, { isView: x => $is(x, "typed") || x instanceof DataView });
implement(ArrayBuffer.prototype, {
  get byteLength() {
    return this.$$bytes.length;
  },
  slice(start, end) {
    return attach(new Uint8Array(0), this, 0, this.byteLength).slice(start, end).buffer;
  },
});
implement(TypedArray, {
  from(source, f, self) {
    return new this(Array.from(source, f, self));
  },
  of(...items) {
    return new this(items);
  },
});
implement(TypedArray.prototype, {
  get [Symbol.toStringTag]() {
    if ($is(this, "typed")) return this instanceof Buffer ? "Uint8Array" : this.constructor.name;
  },
  get buffer() {
    return bufferOf(this);
  },
  get length() {
    return this.length;
  },
  get byteLength() {
    return this.length * this.$$size;
  },
  get byteOffset() {
    const buffer = this.$$buffer;
    return buffer ? $c_bytes_offset(this, buffer.$$bytes) : 0;
  },
  subarray(start, end) {
    const from = relative(start, this.length, 0);
    const count = $max(relative(end, this.length, this.length) - from, 0);
    return attach(
      this instanceof Buffer ? $typed("Buffer", 0) : new this.constructor(0),
      this.buffer,
      this.byteOffset + from * this.$$size,
      count,
    );
  },
  map(f, self) {
    const out = this instanceof Buffer ? $typed("Buffer", this.length) : new this.constructor(this.length);
    for (let i = 0; i < this.length; i++) out[i] = +$call(f, self, $at(this, i), i, this);
    return out;
  },
  filter(f, self) {
    const items = Array.prototype.filter.call(this, f, self);
    return this instanceof Buffer ? Buffer.from(items) : new this.constructor(items);
  },
});
__native(DataView, function (buffer, start, length) {
  "use shared";
  if (!(buffer instanceof ArrayBuffer)) return throwTypeError("Expected ArrayBuffer for the first argument.");
  const offset = indexOf(start);
  this.$$view = attach(
    new Uint8Array(0),
    buffer,
    offset,
    length === undefined ? buffer.byteLength - offset : indexOf(length),
  );
});
function positionIn(view, position, size) {
  const at = indexOf(position);
  if (at < 0 || at + size > view.length) throw new RangeError("Out of bounds access");
  return at;
}
for (const key of ["buffer", "byteLength", "byteOffset"]) {
  implement(DataView.prototype, {
    get [key]() {
      return this.$$view[key];
    },
  });
}
for (const type of ["Int8", "Uint8", "Int16", "Uint16", "Int32", "Uint32", "Float32", "Float64"]) {
  const size = globalThis[`${type}Array`].BYTES_PER_ELEMENT;
  const kind = type[0];
  const unused = 32 - 8 * size;
  implement(DataView.prototype, {
    [`get${type}`](position, little) {
      const view = this.$$view;
      const at = positionIn(view, position, size);
      if (kind === "F") return $c_bytes_get_float(view, at, size, +!little);
      const bits = $c_bytes_get(view, at, size, +!little) << unused;
      return kind === "I" ? bits >> unused : bits >>> unused;
    },
    [`set${type}`](position, given, little) {
      const view = this.$$view;
      const offset = +position;
      const index = indexOf(offset);
      const value = index < 0 || offset > Number.MAX_SAFE_INTEGER ? 0 : +given;
      const at = positionIn(view, index, size);
      kind === "F"
        ? $c_bytes_set_float(view, at, size, +!little, +value)
        : $c_bytes_set(view, at, size, +!little, value | 0);
    },
  });
}

// Property attributes, with the flags of object.h.

const UNLISTED = 1;
const READ_ONLY = 2;
const PERMANENT = 4;
const ACCESSOR = 8;
const hasOwn = (o, key) =>
  $is(o, "object")
    ? (o instanceof RegExp && key === "lastIndex") || (!($is(o, "typed") && key === "length") && $hasOwn(o, key))
    : typeof o === "string"
      ? key === "length" || (typeof key !== "symbol" && `${key >>> 0}` === `${key}` && key < o.length)
      : o == null && badReceiver();
function flagsOf(o, key) {
  if (!$is(o, "object")) return READ_ONLY | PERMANENT | (key === "length" ? UNLISTED : 0);
  if (($is(o, "indexed") && key === "length") || (o instanceof RegExp && key === "lastIndex"))
    return UNLISTED | PERMANENT | $attributes(o, undefined);
  return $attributes(o, typeof key === "symbol" ? key : `${key}`);
}
const slotGetter = slot =>
  function () {
    return this[slot];
  };
const placeholder = (name, length) =>
  Object.defineProperties(() => {}, { name: { value: name }, length: { value: length } });
/** An accessor defined at run time is stored as the property's value. infer.ts sends the accesses that may find one here. */
class Accessor {
  constructor(get, set) {
    this.$$get = get;
    this.$$set = set;
  }
}
function through(o, found) {
  "use generic";
  return found instanceof Accessor ? found.$$get && $call(found.$$get, o) : found;
}
const THROUGH = {
  copy: (to, from) => assignSlowly(to, from),
  spread: (to, from) => spreadSlowly(to, from),
  get(o, key) {
    "use inherited";
    "use generic";
    return through(o, $raw("get", o, key));
  },
  ownValue: (o, key) => through(o, $raw("ownValue", o, key)),
  set(o, key, value) {
    "use generic";
    const found = $raw("peek", o, key);
    found instanceof Accessor
      ? found.$$set
        ? $call(found.$$set, o, value)
        : throwReadOnly()
      : $raw("set", o, key, value);
  },
};
const keyedGetters = new Map();
/** Called by the compiler. The key stays a constant even where callers have to share a copy of the function. */
function getThrough(key) {
  if (!keyedGetters.has(key))
    keyedGetters.set(key, o => {
      const found = $raw("get", o, key);
      return found instanceof Accessor ? found.$$get && $call(found.$$get, o) : found;
    });
  return keyedGetters.get(key);
}
const describers = new Map();
/** Called by the compiler. The result yields the functions of an accessor that every instance of a class has. */
function describer(d) {
  const { get, set, getter, setter } = d;
  const constant = new Accessor(get, set);
  const inSlots = getter ?? setter;
  if (!describers.has(d))
    describers.set(d, function () {
      return inSlots ? new Accessor(getter && this[getter], setter && this[setter]) : constant;
    });
  return describers.get(d);
}
const isElementKey = key => key === "length" || (typeof key === "string" && `${key >>> 0}` === key);
function defineProperty(o, name, d) {
  if (!$is(o, "object")) return throwTypeError("Properties can only be defined on Objects.");
  const key = typeof name === "symbol" ? name : `${name}`;
  const isAccessor = "get" in d || "set" in d;
  if (isAccessor && !__mixed) $unsupported("defining an accessor at run time");
  const { get, set } = d;
  if (
    isAccessor &&
    ("value" in d || "writable" in d || [get, set].some(f => f !== undefined && typeof f !== "function"))
  )
    throwTypeError("Invalid property descriptor");
  if ($is(o, "indexed") && ($fold(isElementKey, key) ?? isElementKey(key))) {
    if (!d.enumerable || !d.writable || !d.configurable || !("value" in d))
      $unsupported("an array element with attributes", o);
    return ((o[key] = key === "length" ? throwReadOnly() : d.value), o);
  }
  const existed = $hasOwn(o, key);
  const old = existed ? $attributes(o, key) : UNLISTED | READ_ONLY | PERMANENT;
  const found = existed ? $raw("describe", o, key) : undefined;
  const was = found instanceof Accessor ? found : undefined;
  const isData = "value" in d || "writable" in d;
  if (existed && old & PERMANENT) {
    const changes = was
      ? isData || ("get" in d && get !== was.$$get) || ("set" in d && set !== was.$$set)
      : isAccessor || (old & READ_ONLY && (d.writable || ("value" in d && !Object.is(d.value, found))));
    if (changes || d.configurable || ("enumerable" in d && !d.enumerable === !(old & UNLISTED)))
      throwTypeError("Attempting to change an unconfigurable property.");
    if (was || old & READ_ONLY) return o;
  }
  if (existed) $attributes(o, key, 0);
  if (isAccessor) $define(o, key, new Accessor("get" in d ? get : was?.$$get, "set" in d ? set : was?.$$set));
  else if ("value" in d || !existed || (was && isData)) $define(o, key, d.value);
  const flag = (name, bit) => (name in d ? (d[name] ? 0 : bit) : old & bit);
  const flags =
    flag("enumerable", UNLISTED) |
    (isAccessor ? READ_ONLY : flag("writable", READ_ONLY)) |
    flag("configurable", PERMANENT);
  if (flags || o instanceof Error) $attributes(o, key, flags);
  return o;
}
function describe(o, name) {
  "use inherited";
  const key = toKey(name, "string");
  if ($is(o, "shared") && !$hasOwn(o, "$$inherited")) return $unsupported("describing a member of a built-in");
  if (!hasOwn(o, key)) return;
  const flags = flagsOf(o, key);
  const found = $raw("describe", o, key);
  if (found instanceof Accessor)
    return { get: found.$$get, set: found.$$set, enumerable: !(flags & UNLISTED), configurable: !(flags & PERMANENT) };
  return {
    value:
      o instanceof RegExp && key === "lastIndex"
        ? o.$$lastIndex
        : $is(o, "object")
          ? $ownValue(o, key)
          : key === "length"
            ? o.length
            : o[indexOf(key)],
    writable: !(flags & READ_ONLY),
    enumerable: !(flags & UNLISTED),
    configurable: !(flags & PERMANENT),
  };
}
function ownNames(o) {
  "use dense";
  if (!$is(o, "object")) return typeof o === "string" ? [...keysOf(o, false), "length"] : keysOf(o, false);
  if ($is(o, "shared")) return ask("listing the properties of a built-in", o.$$path).split("\n").slice(1);
  if ($is(o, "closure") && $is(o, "constructor")) return $unsupported(".prototype of a run-time function", o);
  const out = [];
  if ($is(o, "indexed")) for (let i = 0; i < o.length; i++) $present(o, i) && $push(out, `${i}`);
  const names = [];
  $keys(names, o, 2);
  while ($is(o, "array") && names.length && isElementKey(names[0]) && +names[0] < 2 ** 32 - 1)
    $push(out, $shift(names));
  if (o instanceof RegExp) $push(out, "lastIndex");
  if (($is(o, "indexed") && !$is(o, "typed")) || $is(o, "closure")) $push(out, "length");
  if ($is(o, "closure")) $push(out, "name");
  return append(out, names);
}
function ownSymbols(o) {
  if (o == null) return badReceiver();
  const names = [];
  if ($is(o, "host")) return arrayFrom(forward(Object.getOwnPropertySymbols, undefined, o));
  if ($is(o, "object")) $keys(names, o, 6);
  return append([], names);
}
const ownKeys = o => append(ownNames(o), ownSymbols(o));
const copier = defines =>
  function copySlowly(to, from, ...except) {
    if (from == null) return;
    for (const key of namesOf(from, false)) {
      if (except.includes(key) || !isStillOwn(from, key)) continue;
      const value = $is(from, "indexed") || !$is(from, "object") ? from[key] : $ownValue(from, key);
      defines ? $define(to, key, value) : (to[key] = value);
    }
    const symbols = [];
    if ($is(from, "remote")) {
      for (const key of Object.getOwnPropertySymbols(from))
        if (Object.prototype.propertyIsEnumerable.call(from, key)) to[key] = from[key];
    } else if ($is(from, "object")) $keys(symbols, from, 4);
    for (const key of symbols) if (!except.includes(key)) to[key] = from[key];
  };
const [assignSlowly, spreadSlowly] = [copier(false), copier(true)];
const allHave = (o, flags) =>
  ownKeys(o).every(key => ((flagsOf(o, key) | (flagsOf(o, key) & ACCESSOR && READ_ONLY)) & flags) === flags);
/** The accessors of an object literal are closures in its internal slots. */
function accessorFor(getter, setter) {
  const { get, set } = {
    get() {
      return this[getter]();
    },
    set(value) {
      this[setter](value);
    },
  };
  return { get: getter && get, set: setter && set, getter, setter, enumerable: true, configurable: true };
}
function defineProperties(o, descriptors) {
  objectOnly(o);
  for (const key of namesOf(descriptors, false)) defineProperty(o, key, ownValue(descriptors, key));
  for (const key of ownSymbols(descriptors)) defineProperty(o, key, ownValue(descriptors, key));
  return o;
}
implement(Object, {
  defineProperty,
  defineProperties,
  getOwnPropertyDescriptor: describe,
  getOwnPropertyDescriptors(o) {
    const out = {};
    for (const key of ownKeys(o)) $define(out, key, describe(o, key));
    return out;
  },
  getOwnPropertyNames: ownNames,
  getOwnPropertySymbols: ownSymbols,
  isFrozen: o =>
    !$is(o, "object") ||
    !!($attributes(o, undefined) & READ_ONLY) ||
    (__mentions.closing && !Object.isExtensible(o) && allHave(o, READ_ONLY | PERMANENT)),
  isExtensible: o => $is(o, "object") && !($attributes(o, undefined) & 16),
  setPrototypeOf: (o, proto) => ($prototypeOf(o) === proto ? o : $unsupported("changing a prototype at run time", o)),
  seal: o => ($is(o, "object") && $freeze(o, PERMANENT), o),
  preventExtensions: o => ($is(o, "object") && $freeze(o, 0), o),
});
implement(Object.prototype, {
  propertyIsEnumerable(key) {
    return hasOwn(this, key) && !(flagsOf(this, key) & UNLISTED);
  },
  isPrototypeOf(o) {
    while ($is(o, "object")) if ((o = prototypeOf(o)) === this) return true;
    return false;
  },
});
implement(Reflect, {
  apply: (f, self, args) => $call(f, self, ...listOf(args)),
  construct: (F, args, target = F) =>
    target === F ? new F(...listOf(args)) : $unsupported("Reflect.construct with a new target"),
  get: (o, key, ...self) =>
    !self.length || self[0] === o
      ? THROUGH.get(objectOnly(o), key)
      : __mixed
        ? forward(Reflect.get, undefined, o, key, ...self)
        : $c_sys_trap("this use of Reflect.get"),
  has: (o, key) => key in o,
  getPrototypeOf: o => prototypeOf(objectOnly(o)),
  setPrototypeOf: (o, proto) => $unsupported("changing a prototype at run time", objectOnly(o)),
  preventExtensions: o => ($freeze(objectOnly(o), 0), true),
  getOwnPropertyDescriptor: (o, key) => describe(objectOnly(o), key),
  ownKeys: o => ownKeys(objectOnly(o)),
});
implement(Symbol, {
  keyFor: s => (typeof s !== "symbol" ? badReceiver() : s.$$key[0] === "@" ? s.$$description : undefined),
  for: name => $fold(Symbol.for, `${name}`) ?? symbolFor(`@${name}`, `${name}`),
});
implement(Error, { captureStackTrace: o => (o instanceof Error ? undefined : $unsupported("error.stack")) });

// A weak collection is a Map that drops the keys which nothing else counts, each time it has doubled.

const sweep = (map, limit) => limit;
__native(sweep, (map, limit) => {
  if (map.size < limit) return limit;
  const keys = map.$$keys;
  // A value may be the last owner of another key, on either side of it.
  for (let before = -1, backward = false; before !== map.size; backward = !backward) {
    before = map.size;
    for (let n = 0; n < keys.length; n++) {
      const i = backward ? keys.length - 1 - n : n;
      if (isLive(map, i) && $c_has_one_owner($at(keys, i))) map.delete($at(keys, i));
    }
  }
  return 2 * map.size + 8;
});
function weakKey(key, what) {
  if (typeof key === "symbol" && Symbol.keyFor(key) === undefined) return key;
  return Object(key) === key ? key : throwTypeError(`${what} must be objects or non-registered symbols`);
}
class WeakMap {
  #entries = new Map();
  #limit = 8;
  constructor(entries) {
    if (entries != null) for (const entry of entries) this.set(entry[0], entry[1]);
  }
  get(key) {
    return this.#entries.get(key);
  }
  set(key, value) {
    this.#limit = sweep(this.#entries, this.#limit);
    this.#entries.set(weakKey(key, "WeakMap keys"), value);
    return this;
  }
  has(key) {
    return this.#entries.has(key);
  }
  delete(key) {
    return this.#entries.delete(key);
  }
}
class WeakSet {
  #map = new WeakMap();
  constructor(items) {
    if (items != null) for (const item of items) this.add(item);
  }
  add(key) {
    this.#map.set(weakKey(key, "WeakSet values"), true);
    return this;
  }
  has(key) {
    return this.#map.has(key);
  }
  delete(key) {
    return this.#map.delete(key);
  }
}
for (const Weak of [WeakMap, WeakSet]) {
  __mirror(globalThis[Weak.name].prototype, Weak.name, Weak.prototype);
  Object.defineProperty(Weak.prototype, Symbol.toStringTag, { value: Weak.name });
  globalThis[Weak.name] = Weak;
}

// Text

const caseTables = [];
/** Rows of a code point that changes and the up to three that it changes to. */
function caseTable(upper) {
  if (caseTables[upper]) return caseTables[upper];
  const rows = [];
  for (let code = 0; code < 0x20000; code++) {
    const c = String.fromCodePoint(code);
    const changed = upper ? c.toUpperCase() : c.toLowerCase();
    if (changed !== c) rows.push(code, ...[...`${changed}\0\0`].slice(0, 3).map(c => c.codePointAt(0)));
  }
  return (caseTables[upper] = new Int32Array(rows));
}
function changeCaseSlowly(s, upper) {
  "use shared";
  const table = upper ? $fold(caseTable, 1) : $fold(caseTable, 0);
  if (!upper && s.includes("\u03a3")) return ask("this method of a primitive", s, "toLowerCase");
  let out = "";
  for (let i = 0; i < s.length;) {
    const code = s.codePointAt(i) | 0;
    let row = 0;
    for (let step = 8192; step >= 4; step >>= 1) if (table[row + step] <= code) row += step;
    if (table[row] !== code) out += codePointText(code);
    else for (let n = 1; n < 4 && table[row + n]; n++) out += codePointText(table[row + n] | 0);
    i += code > 0xffff ? 2 : 1;
  }
  return out;
}
const changeCase = (s, upper) => $c_str_case(s, upper) ?? changeCaseSlowly(s, upper);
function encodeURIText(input, kept) {
  "use shared";
  let out = "";
  for (const c of `${input}`) {
    const code = c.codePointAt(0) | 0;
    if (digitValue(code) < 36 || "-_.!~*'()".includes(c) || kept.includes(c)) out += c;
    else if (code >> 11 === 0x1b) throw new URIError("String contained an illegal UTF-16 sequence.");
    else {
      const more = (code > 127) + (code > 0x7ff) + (code > 0xffff);
      for (let n = more; n >= 0; n--) {
        const byte =
          n < more ? 128 | ((code >> (6 * n)) & 63) : more ? ((0xff80 >> n) | (code >> (6 * n))) & 255 : code;
        out += `%${"0123456789ABCDEF"[byte >> 4]}${"0123456789ABCDEF"[byte & 15]}`;
      }
    }
  }
  return out;
}
function escapedByte(s, at) {
  "use shared";
  const high = digitValue(s.charCodeAt(at + 1));
  const low = digitValue(s.charCodeAt(at + 2));
  if (s[at] !== "%" || high > 15 || low > 15) throw new URIError("URI error");
  return (high << 4) | low;
}
function decodeURIText(input, kept) {
  "use shared";
  const s = `${input}`;
  let out = "";
  let from = 0;
  for (let at; (at = s.indexOf("%", from)) >= 0;) {
    let code = escapedByte(s, at);
    const more = (code >= 0xc0) + (code >= 0xe0) + (code >= 0xf0);
    let valid = code < 128 || (code >= 0xc2 && code <= 0xf4);
    if (more) code &= 63 >> more;
    for (let n = 1; n <= more; n++) {
      valid &&= escapedByte(s, at + 3 * n) >> 6 === 2;
      code = (code << 6) | (escapedByte(s, at + 3 * n) & 63);
    }
    if (!valid || code >> 11 === 0x1b || code > 0x10ffff || (more > 1 && code < 2 << (5 * more)))
      throw new URIError("URI error");
    const c = codePointText(code);
    out += kept.includes(c) ? s.slice(from, at + 3) : s.slice(from, at) + c;
    from = at + 3 * more + 3;
  }
  return out + s.slice(from);
}
implement(globalThis, {
  encodeURI: x => encodeURIText(x, ";/?:@&=+$,#"),
  encodeURIComponent: x => encodeURIText(x, ""),
  decodeURI: x => decodeURIText(x, ";/?:@&=+$,#"),
  decodeURIComponent: x => decodeURIText(x, ""),
});
implement(String, {
  raw: ({ raw }, ...values) =>
    arrayFrom(raw, (part, i) => (i && i <= values.length ? `${values[i - 1]}${part}` : `${part}`)).join(""),
});
implement(String.prototype, {
  normalize(form = "NFC") {
    return /[^\0-\x7f]/.test(this)
      ? ask("this method of a primitive", textOf(this), "normalize", `${form}`)
      : textOf(this);
  },
});
function exponential(x, digits) {
  "use shared";
  if (digits < 0 || digits > 100) throw new RangeError("The number of digits is out of range");
  return $c_num_exponential(x, digits);
}
implement(Number.prototype, {
  toExponential(digits) {
    if (!isFinite(this)) return `${this}`;
    if (digits !== undefined) return exponential(+this, indexOf(digits));
    for (let n = 0; ; n++) if (+exponential(+this, n) === this) return exponential(+this, n);
  },
  toPrecision(precision) {
    if (precision === undefined || !isFinite(this)) return `${this}`;
    const digits = indexOf(precision) - 1;
    const text = exponential(+this, digits);
    const exponent = +text.slice(text.indexOf("e") + 1);
    if (exponent < -6 || exponent > digits) return text;
    const all = "0".repeat(Math.max(-exponent, 0)) + text.slice(+(this < 0), text.indexOf("e")).replace(".", "");
    const point = Math.max(exponent, 0) + 1;
    return `${this < 0 ? "-" : ""}${all.slice(0, point)}${point < all.length ? "." : ""}${all.slice(point)}`;
  },
});
function revive(holder, key, reviver) {
  const value = holder[key];
  if (typeof value === "object" && value !== null) {
    for (const name of keysOf(value, false)) {
      const revived = revive(value, name, reviver);
      revived === undefined ? delete value[name] : $define(value, name, revived);
    }
  }
  return $call(reviver, holder, key, value);
}

// The host. Calling any of this ends the build-time part of the program.

const now = () => __now();
__native(now, () => Math.floor($c_sys_clock(0)));
const isBuffer = () => false;
__native(isBuffer, x => ($is(x, "host") ? !!forward(isBuffer, undefined, x) : x instanceof Buffer));
const isMap = x => __types.isMap(x);
const isSet = x => __types.isSet(x);
const isTypedArray = x => __types.isTypedArray(x);
__native(isMap, x => $is(x, "object") && $hasOwn(x, "$$values"));
__native(isSet, x => $is(x, "object") && $hasOwn(x, "$$keys") && !isMap(x));
__native(isTypedArray, x => $is(x, "typed"));
const binding = name => (name === "util" ? __module("node:util").types : __outside());
__native(binding, unsupportedFunction("the host API process.binding"));
for (const key of ["resolve", "cache", "main", "extensions"])
  Object.defineProperty(__module, key, { get: unsupportedFunction(`require.${key}`) });
const builtinModule = name => (__isBuiltin(name) ? __module(name) : undefined);
__native(__module, name => $fold(builtinModule, name) ?? $unsupported("this require"));
// Strings have these methods too. Their results stay typed, so that "a string or a buffer" does not come to mean anything.
const bufferSearch = convert =>
  function search(...args) {
    if (!__mixed) $unsupported("searching a Buffer");
    try {
      const found = showTo(search, this, ...args);
      return convert(typeof found === "number" ? found : found === true);
    } catch {
      return throwTypeError("Invalid arguments for searching a Buffer");
    }
  };
const bufferView = () =>
  function view(start, end) {
    if ($is(this, "host")) return forward(view, this, start, end);
    const from = relative(start, this.length, 0);
    return attach(
      $typed("Buffer", 0),
      bufferOf(this),
      this.byteOffset + from,
      $max(relative(end, this.length, this.length) - from, 0),
    );
  };
let argv;
let environment;
const ENVIRONMENT = {};
function readEnvironment() {
  return __environment();
}
__native(readEnvironment, () => {
  "use shared";
  if (environment) return environment;
  const variables = $create(ENVIRONMENT);
  for (let i = 0, entry; (entry = $c_sys_environment(i)) !== undefined; i++) {
    const at = entry.indexOf("=");
    if (at > 0) $define(variables, entry.slice(0, at), entry.slice(at + 1));
  }
  return (environment = variables);
});
Math.random = () => $c_sys_random();
Object.assign(globalThis, {
  Promise,
  global: globalThis,
  self: globalThis,
  queueMicrotask: job => void $push(jobs, job),
});
globalThis.__later = f => __postpone(f);
__native(__later, f => f());
globalThis.__annotations = { region: body => $region(body), noHeap: body => $noHeap(body) };
const READ_ERRORS = [
  ["EPERM", -1, "operation not permitted"],
  ["ENOENT", -2, "no such file or directory"],
  ["EACCES", -13, "permission denied"],
  ["ENOTDIR", -20, "not a directory"],
  ["EISDIR", -21, "illegal operation on a directory"],
  ["EMFILE", -24, "too many open files"],
  ["ENAMETOOLONG", -36, "name too long"],
  ["ELOOP", -40, "too many symbolic links encountered"],
];
/** What works of the host's globals and modules. Their other members exist, but are unsupported. */
const HOST = {
  Buffer: {
    isBuffer,
    from(source, ...rest) {
      $runtimeOnly();
      if (!__mixed) return $unsupported("the host API Buffer.from");
      if (source instanceof ArrayBuffer) return viewOfBuffer($typed("Buffer", 0), source, rest[0], rest[1]);
      if ($is(source, "host")) return forward(Buffer.from, Buffer, source, ...rest);
      source = primitiveIn(source) ?? source;
      if (typeof source === "string") {
        const binary = toBinary(source, textOnly(rest[0]) || "utf8");
        return filledWith($typed("Buffer", binary.length), binary);
      }
      const items = objectOnly(source).type === "Buffer" ? source.data : source;
      if (items.length === undefined)
        return throwTypeError(
          "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object.",
        );
      const out = $typed("Buffer", $max(indexOf(items.length), 0));
      for (let i = 0; i < out.length; i++) out[i] = +items[i];
      return out;
    },
  },
  "Buffer.prototype": {
    toString: function toString(encoding, start, end) {
      if (!$is(this, "typed"))
        return $is(this, "host") ? textOnly(forward(toString, this, encoding, start, end)) : badReceiver(undefined);
      const from = clamp(start, this.length);
      return textOfBytes(
        this,
        from,
        $max(from, clamp(end === undefined ? this.length : end, this.length)),
        `${encoding ?? "utf8"}`,
      );
    },
    [Symbol.toStringTag]: "Uint8Array",
    indexOf: bufferSearch(found => +found),
    lastIndexOf: bufferSearch(found => +found),
    includes: bufferSearch(found => !!found),
    slice: bufferView(),
    subarray: bufferView(),
    toJSON() {
      return { type: "Buffer", data: [...this] };
    },
  },
  performance: { now: () => $c_sys_clock(1) },
  console: {
    log: (...items) => print(1, items),
    error: (...items) => print(2, items),
    warn: (...items) => print(2, items),
  },
  process: {
    [Symbol.toStringTag]: "process",
    platform: "linux",
    arch: __arch,
    browser: false,
    version: `v${__versions.node}`,
    versions: { node: __versions.node, bun: __versions.bun },
    get env() {
      return readEnvironment();
    },
    get argv() {
      "use shared";
      if (argv) return argv;
      const list = [$c_sys_arg(0)];
      for (let i = 0; i < $c_sys_argc(); i++) $push(list, $c_sys_arg(i));
      return (argv = list);
    },
    stdout: __host({
      get isTTY() {
        return $c_sys_is_terminal(1) || undefined;
      },
      write(text, ...rest) {
        if (typeof text === "string" && !rest.length && !engineLeads) return ($c_sys_write(1, text), true);
        return __mixed ? !!forward(process.stdout.write, process.stdout, text, ...rest) : $c_sys_trap("writing bytes");
      },
    }),
    binding,
    emitWarning(warning, ...rest) {
      if (!__mixed) $unsupported("the host API process.emitWarning");
      try {
        showTo(process.emitWarning, process, $is(warning, "object") ? copyOfError(warning) : warning, ...rest);
      } catch {
        // An error of the engine would reach every handler of the program.
        throwTypeError("Invalid arguments of process.emitWarning()");
      }
    },
    exit: code => (engineLeads && forward(process.exit, process, code), $c_sys_exit(code | 0)),
  },
  "node:path": { sep: "/", delimiter: ":" },
  "node:os": { EOL: "\n" },
  "node:util": {
    inherits(sub, base) {
      Object.defineProperty(sub, "super_", { value: base, writable: true, configurable: true });
      Object.setPrototypeOf(sub.prototype, base.prototype);
    },
  },
  "node:util.types": { isMap, isSet, isTypedArray },
  "node:util.inspect": { custom: Symbol.for("nodejs.util.inspect.custom") },
  "node:fs": {
    readFileSync: function readFileSync(path, encoding) {
      if (path == null) return throwTypeError("path must be a string or a file descriptor");
      if (typeof path !== "string" || (encoding !== "utf8" && encoding !== "utf-8"))
        return __mixed
          ? forward(readFileSync, undefined, path, encoding)
          : $c_sys_trap("readFileSync without a path and utf8");
      const text = $c_sys_read(path);
      if (text !== undefined) return text;
      const code = $c_sys_read_error();
      const [, errno, meaning] = READ_ERRORS.find(entry => entry[0] === code) ?? [code, -4094, "unknown error"];
      const error = new Error(`${code}: ${meaning}, ${code === "EISDIR" ? "read" : `open '${path}'`}`);
      error.code = code;
      if (code !== "EISDIR") error.path = path;
      error.syscall = code === "EISDIR" ? "read" : "open";
      error.errno = errno;
      throw error;
    },
  },
};
