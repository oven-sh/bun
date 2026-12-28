// The less central parts of the standard library. prelude.js explains the notation.

// Arrays

for (const proto of [Array.prototype, TypedArray.prototype]) {
  implement(proto, {
    lastIndexOf(item, from) {
      "use sparse";
      const start = arguments.length < 2 || !this.length ? -1 : $isSparse(this) ? farPosition(+from) : indexOf(from);
      let i = start < 0 ? this.length + start : $min(start, this.length - 1);
      if ((__open || $is(this, "typed")) && findsBits(this, item))
        return item === item ? findBits(this, item, i, -1) : -1;
      for (; i >= 0; i--) if ($at(this, i) === item && $present(this, i)) return i;
      return -1;
    },
    findLast(f, self) {
      "use sparse";
      for (let i = this.length - 1; i >= 0; i--) {
        const item = this[i];
        if ($call(f, self, item, i, this)) return item;
      }
    },
    findLastIndex(f, self) {
      "use sparse";
      for (let i = this.length - 1; i >= 0; i--) if ($call(f, self, this[i], i, this)) return i;
      return -1;
    },
    reduceRight(f, ...initial) {
      "use sparse";
      let i = this.length - 1;
      if (!initial.length) while (i >= 0 && !$present(this, i)) i--;
      let sum = initial.length
        ? initial[0]
        : i >= 0
          ? $at(this, i--)
          : throwTypeError(
              `${$is(this, "typed") ? "TypedArray.prototype." : ""}reduceRight of empty array with no initial value`,
            );
      for (; i >= 0; i--) if ($has(this, i)) sum = f(sum, $item(this, i), i, this);
      return sum;
    },
    copyWithin(target, start, end) {
      "use sparse";
      const { length } = this;
      const at = relative(target, length, 0);
      const from = relative(start, length, 0);
      const to = relative(end, length, length);
      if (__open && $is(this, "typed") && at < length && from < to) checkAttached(this);
      if ($is(this, "typed")) return ($c_typed_move(this, at, this, from, to - from, this.$$size), this);
      if (__open && isDynamicArray(this)) return ($c_dyn_move(this, at, from, to - from), this);
      const count = $min($min(to, this.length) - from, this.length - at);
      for (let n = 0; n < count; n++) {
        const i = from < at ? count - 1 - n : n;
        if (!$present(this, from + i)) delete this[at + i];
        else if ($isSparse(this)) this[at + i] = $at(this, from + i);
        else $put(this, at + i, $at(this, from + i));
      }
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
  const size = Math.trunc(length) || 0;
  if ($fold(isTooLarge, size, MAX_BYTES)) $unsupported("a buffer this long");
  this.$$bytes = newBytes(size >= 0 && size <= MAX_BUFFER ? size >>> 0 : refuseLength(size, "length"));
  if (!__open && __mentions.byteStreams) this.$$epoch = $c_bytes_epoch();
});
function newBytes(size) {
  "use inline";
  if (size > HUGE) needRoomForBytes(size);
  const bytes = $typed("Bytes", size > 2 ** 29 ? 0 : size);
  return (size > 2 ** 29 && $c_bytes_lengthen(bytes, size), bytes);
}
const isSharedBuffer = x => false;
const DETACHED = "Underlying ArrayBuffer has been detached from the view or out-of-bounds";
const checkAttached = view =>
  void (__mentions.detaches && !view.length && view.$$buffer?.$$detached && throwTypeError(DETACHED));
function bufferOf(view) {
  "use shared";
  if (!$is(view, "typed")) return throwTypeError("Receiver should be a typed array view");
  const known = view.$$buffer;
  if (known) return known;
  const buffer = new ArrayBuffer(0);
  $c_bytes_adopt(buffer.$$bytes, view, view.$$size);
  view.$$buffer = buffer;
  if (__inParts && exposesObjects) $c_dyn_note_buffer(view);
  return buffer;
}
function attach(view, buffer, offset, count) {
  if (!$is(view, "typed") || view.length || view.$$buffer)
    return throwTypeError("Receiver should be a typed array view");
  if (__mentions.detaches && buffer.$$detached) throwTypeError("Buffer is already detached");
  if (!$c_bytes_view(view, buffer.$$bytes, offset, count, view.$$size))
    throw new RangeError(
      count > 2 ** 29 && offset + count * view.$$size <= buffer.$$bytes.length
        ? "Out of memory"
        : "Length out of range of buffer",
    );
  view.$$buffer = buffer;
  return view;
}
function toIndex(given, what) {
  const n = +given;
  const index = indexOf(n);
  if (!(index >>> 29) && (MAX_BYTES < 2 ** 31 || index >= 0)) return index;
  return index < 0 || n > Number.MAX_SAFE_INTEGER ? refuseLength(n, what) : n < 2 ** 32 ? n >>> 0 : 2 ** 32 + (n & 7);
}
/** Whether a view of that length would be. */
const isForEngine = (buffer, count, size) =>
  __inParts && count > 2 ** 29 && count * size > MAX_BYTES && buffer.$$bytes.length > MAX_BYTES;
/** emit.ts looks for this name. */
function viewOfBuffer(view, buffer, start, length) {
  const offset = toIndex(start, "byteOffset");
  if (offset % view.$$size) throw new RangeError("byteOffset modulo TypedArray.BYTES_PER_ELEMENT must be 0");
  const rest = buffer.$$bytes.length - offset;
  if (length === undefined && rest % view.$$size)
    throw new RangeError("ArrayBuffer length minus the byteOffset is not a multiple of the element size");
  const count = length === undefined ? (rest / view.$$size) >>> 0 : toIndex(length, "length");
  return isForEngine(buffer, count, view.$$size)
    ? engine("new", view.constructor, buffer, offset, count)
    : attach(view, buffer, offset, count);
}
implement(ArrayBuffer, { isView: x => $is(x, "typed") || x instanceof DataView });
implement(ArrayBuffer.prototype, {
  get byteLength() {
    return this.$$bytes.length;
  },
  slice(start, end) {
    if (!__open && __mentions.byteStreams && this.$$detached) throwTypeError("Receiver is detached");
    const { length } = this.$$bytes;
    const from = relative(start, length, 0);
    const out = new ArrayBuffer($max(relative(end, length, length) - from, 0));
    return ($c_typed_move(out.$$bytes, 0, this.$$bytes, from, length, 1), out);
  },
});
const copyOfView = view => (view instanceof Buffer ? new Uint8Array(view) : new view.constructor(view));
implement(TypedArray, {
  from(source, f, self) {
    // The callback may detach it.
    if (!__open && __mentions.byteStreams && f !== undefined && $is(source, "typed"))
      source = (checkAttached(source), copyOfView(source));
    return f === undefined && $is(source, "typed") ? new this(source) : new this(Array.from(source, f, self));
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
    return buffer && !(__mentions.detaches && buffer.$$detached) ? $c_bytes_offset(this, buffer.$$bytes) : 0;
  },
  subarray(start, end) {
    const from = relative(start, this.length, 0);
    const count = $max(relative(end, this.length, this.length) - from, 0);
    // A conversion may have changed the species.
    if (__open && !$isRegular(this)) return partOfSpecies($any(this), from, count);
    if (__open || __mentions.byteStreams) checkAttached(this);
    const buffer = bufferOf(this);
    return attach(viewLike(this, 0), buffer, $c_bytes_offset(this, buffer.$$bytes) + from * this.$$size, count);
  },
  map(f, self) {
    const out = viewLike(this, this.length);
    for (let i = 0, n = this.length; i < n; i++) out[i] = +$call(f, self, $item(this, i), i, this);
    return out;
  },
  filter(f, self) {
    const items = [];
    let [kept, count] = [undefined, 0];
    for (let from = 0, n = this.length; from < n;) {
      const end = $min(from + MOST_FILTERED, n);
      for (let i = from; i < end; i++) {
        const item = $item(this, i);
        if ($call(f, self, item, i, this)) $push(items, item);
      }
      if (items.length >= MOST_FILTERED) count = moveItems(items, (kept ??= viewLike(this, n)), count);
      from = end;
    }
    // The callback may have changed the species.
    if (__open && !$isRegular(this)) {
      kept ??= viewLike(this, items.length);
      return withFirstOf(kept, viewOfSpecies(viewOnly($any(this)), moveItems(items, kept, count)));
    }
    if (kept) return withFirstOf(kept, viewLike(this, $min(moveItems(items, kept, count), kept.length)));
    return this instanceof Buffer ? Buffer.from(items) : new this.constructor(items);
  },
  toReversed() {
    return $call(VIEW_REVERSE, copyOfView(this));
  },
  toSorted(compare) {
    if (compare !== undefined && typeof compare !== "function")
      throwTypeError("TypedArray.prototype.toSorted requires the comparator argument to be a function or undefined");
    return $call(VIEW_SORT, copyOfView(this), compare);
  },
  with(index, given) {
    const [{ length }, n, value] = [this, indexOf(index), +given];
    const at = n < 0 ? n + length : n;
    if (at < 0 || at >= this.length)
      throw new RangeError(
        index === Infinity || index === -Infinity ? "index should be integer" : "index is out of range",
      );
    const out = copyOfView(this);
    return ((out[at] = value), out);
  },
});
/** A list of more would take many times their size. */
const MOST_FILTERED = 2 ** 24;
/** Returns where they end. */
function moveItems(items, view, at) {
  "use rare";
  const end = (at + items.length) >>> 0;
  for (let i = 0; i < items.length; i++) view[at + i] = +$at(items, i);
  return ((items.length = 0), end);
}
function withFirstOf(view, out) {
  "use rare";
  for (let i = 0; i < out.length && i < view.length; i++) out[i] = +view[i];
  return out;
}
__native(DataView, function (buffer, start, length) {
  "use shared";
  "use new";
  if (!(buffer instanceof ArrayBuffer) && !(__open && isAnyBuffer(buffer)))
    return throwTypeError("Expected ArrayBuffer for the first argument.");
  const offset = toIndex(start, "byteOffset");
  if (__mentions.detaches && $is(length, "object") && buffer.$$detached) throwTypeError("Buffer is already detached");
  if (offset > buffer.$$bytes.length && !(__mentions.detaches && buffer.$$detached))
    throw new RangeError("byteOffset exceeds source ArrayBuffer byteLength");
  const count = length === undefined ? buffer.byteLength - offset : farPosition(+length);
  if (isForEngine(buffer, count, 1)) return engine("new", DataView, buffer, offset, count);
  this.$$view = attach(new Uint8Array(0), buffer, offset, count);
});
function throwOutOfView(view, at) {
  "use shared";
  "use rare";
  if (at <= -1 || at > Number.MAX_SAFE_INTEGER) refuseLength(at, "byteOffset");
  if (__open || __mentions.byteStreams) checkAttached(view);
  throw new RangeError("Out of bounds access");
}
function positionIn(view, position, size) {
  const offset = +position;
  const at = indexOf(offset);
  if (at < 0 || at + size > view.length) return throwOutOfView(view, offset);
  return at;
}
for (const key of ["buffer", "byteLength", "byteOffset"]) {
  implement(DataView.prototype, {
    get [key]() {
      if ((__open || __mentions.byteStreams) && key !== "buffer") checkAttached(this.$$view);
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
      const at = positionIn(view, offset, size);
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
      : ($nonnull(o), false);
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
  spread: (to, from, ...except) => spreadSlowly(to, from, ...except),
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
  assign(o, key, value) {
    "use generic";
    "use sloppy";
    const found = $raw("peek", o, key);
    found instanceof Accessor ? found.$$set && $call(found.$$set, o, value) : $raw("set", o, key, value);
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
const hidingSetters = new Map();
/** Called by the compiler. The result stands for the setter of an inherited accessor, which an object may have hidden. */
function hidingSetter(d, key, isQuiet) {
  const { set } = d;
  function storeOverAccessor(value) {
    if (!$hasOwn(this, key)) return void (set ? $call(set, this, value) : throwReadOnly());
    const found = $raw("ownValue", this, key);
    if (found instanceof Accessor) found.$$set ? $call(found.$$set, this, value) : throwReadOnly();
    else $raw("set", this, key, value);
  }
  function storeOverAccessorQuietly(value) {
    "use sloppy";
    if (!$hasOwn(this, key)) return void (set && $call(set, this, value));
    const found = $raw("ownValue", this, key);
    found instanceof Accessor ? found.$$set && $call(found.$$set, this, value) : $raw("set", this, key, value);
  }
  if (!hidingSetters.has(d)) hidingSetters.set(d, [storeOverAccessor, storeOverAccessorQuietly]);
  return hidingSetters.get(d)[+isQuiet];
}
const isElementKey = key => key === "length" || (typeof key === "string" && `${key >>> 0}` === key);
const isNameOrLength = key => key === "name" || key === "length";
/** Why a property that is not configurable cannot become `d`, or "". */
function refusedChange(flags, d, value, get, set) {
  if (d.configurable) return "Attempting to change configurable attribute of unconfigurable property.";
  if ("enumerable" in d && !d.enumerable === !(flags & UNLISTED))
    return "Attempting to change enumerable attribute of unconfigurable property.";
  if (flags & ACCESSOR ? "value" in d || "writable" in d : "get" in d || "set" in d)
    return "Attempting to change access mechanism for an unconfigurable property.";
  if ("set" in d && d.set !== set) return "Attempting to change the setter of an unconfigurable property.";
  if ("get" in d && d.get !== get) return "Attempting to change the getter of an unconfigurable property.";
  if (flags & READ_ONLY && d.writable) return "Attempting to change writable attribute of unconfigurable property.";
  return flags & READ_ONLY && "value" in d && !Object.is(d.value, value)
    ? "Attempting to change value of a readonly property."
    : "";
}
// The exports of a namespace that the loader has marked pass for data that can be written. See src/namespaces.ts.
const hasMarks = __inParts || __spells(/\b__later\.markNamespace\b/);
const isMarked = o => $is(o, "object") && !$is(o, "remote") && $hasOwn(o, "$$exportRules");
function markNamespace(o, from) {
  const rules = typeof from === "string" ? from : isMarked(from) ? from.$$exportRules : undefined;
  if (typeof rules === "string" && $is(o, "object") && !$is(o, "remote")) o.$$exportRules = rules;
}
const isExport = (o, key, flags) =>
  (flags & (UNLISTED | PERMANENT)) === PERMANENT && typeof key !== "symbol" && isMarked(o);
/** Its descriptor, unless it is to be seen as the getter that it is. So is one that throws. */
function exportOf(o, key, isGetter) {
  const [GETTER, DATA, BUILT_IN] = ["0", "2", "3"];
  const rules = o.$$exportRules;
  if (typeof rules !== "string") return;
  const at = rules.length > 1 ? rules.indexOf(`<${key}>`) : -1;
  const rule = isGetter ? rules[at < 0 ? 0 : at - 1] : DATA;
  try {
    if (rule === BUILT_IN && __open && !__inParts && hasPendingGetter(key)) return;
    if (rule === BUILT_IN)
      return { value: builtinExport(o, key), writable: true, enumerable: true, configurable: false };
    const value = rule === GETTER ? undefined : __open ? $c_dyn_get_for(o, key, o) : $ownValue(o, key);
    if (value !== undefined || rule === DATA) return { value, writable: true, enumerable: true, configurable: false };
  } catch {}
}
/** While it is set, a request that would give the engine the lead throws instead. */
let refusesEngine = false;
/** Whether the program has given a built-in a getter of that name before the engine leads. It would see the refusal. */
const hasPendingGetter = key => false;
function builtinExport(o, key) {
  const outer = refusesEngine;
  try {
    refusesEngine = true;
    return __open ? $c_dyn_get_for(o, key, o) : $ownValue(o, key);
  } finally {
    refusesEngine = outer;
  }
}
/** Why an export with that value cannot become `d`, or "". */
function refusedExport(d, value) {
  if ("get" in d || "set" in d) return "Cannot change module namespace object's binding to accessor";
  if ("writable" in d && !d.writable)
    return "Cannot change module namespace object's binding to non-writable attribute";
  if ("enumerable" in d && !d.enumerable)
    return "Cannot replace module namespace object's binding with non-enumerable attribute";
  if (d.configurable) return "Cannot replace module namespace object's binding with configurable attribute";
  return "value" in d && !Object.is(d.value, value) ? "Cannot replace module namespace object's binding's value" : "";
}
/** With `isQuiet`, a refusal gives false. */
function defineProperty(o, name, d, isQuiet) {
  if (!$is(o, "object")) return throwTypeError("Properties can only be defined on Objects.");
  const given = toKey(name, "string");
  const key = typeof given === "symbol" ? given : `${given}`;
  if (!$is(d, "object")) return throwTypeError("Property description must be an object.");
  const isAccessor = "get" in d || "set" in d;
  if (isAccessor && !__mixed) $unsupported("defining an accessor at run time");
  const { get, set } = d;
  if (get !== undefined) $callable(get, "Getter must be a function.");
  if (set !== undefined) $callable(set, "Setter must be a function.");
  if (isAccessor && ("value" in d || "writable" in d))
    throwTypeError(
      `Invalid property.  '${"value" in d ? "value" : "writable"}' present on property with getter or setter.`,
    );
  if ($is(o, "indexed") && ($fold(isElementKey, key) ?? isElementKey(key))) {
    if (!d.enumerable || !d.writable || !d.configurable || !("value" in d))
      $unsupported("an array element with attributes", o);
    if ($is(o, "typed") && +key >= o.length)
      throwTypeError(`Attempting to store out-of-bounds property on a typed array at index: ${key}`);
    return ((o[key] = key === "length" ? throwReadOnly() : d.value), o);
  }
  const existed = $hasOwn(o, key);
  if (isQuiet && !existed && !Object.isExtensible(o)) return false;
  const old = existed ? $attributes(o, key) : UNLISTED | READ_ONLY | PERMANENT;
  const found = existed ? $raw("describe", o, key) : undefined;
  const was = found instanceof Accessor ? found : undefined;
  const isData = "value" in d || "writable" in d;
  if (hasMarks && isMarked(o) && isExport(o, key, old)) {
    const own = exportOf(o, key, !!was);
    const refusal = own && refusedExport(d, own.value);
    if (own) return refusal ? !isQuiet && throwTypeError(refusal) : o;
  }
  if (existed && old & PERMANENT) {
    const refusal = refusedChange(was ? old | ACCESSOR : old & ~ACCESSOR, d, found, was?.$$get, was?.$$set);
    if (refusal) return !isQuiet && throwTypeError(refusal);
    if (was || old & READ_ONLY) return o;
  }
  // The runtime has these two attributes for every closure of a class.
  if ($fold(isNameOrLength, key) && $is(o, "closure") && (d.writable || d.enumerable))
    $unsupported("making the name or length of a function writable or enumerable", o);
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
  const key = ($nonnull(o), toKey(name, "string"));
  if ($is(o, "shared") && !$hasOwn(o, "$$inherited")) return $unsupported("describing a member of a built-in");
  if (!hasOwn(o, key)) return;
  const flags = flagsOf(o, key);
  const found = $raw("describe", o, key);
  if (hasMarks && isMarked(o) && isExport(o, key, flags)) {
    const own = exportOf(o, key, found instanceof Accessor);
    if (own) return own;
  }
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
function namesOfBuiltin(o) {
  const members = (o.$$ownNames ?? ask("listing the properties of a built-in", o.$$path)).split("\n").slice(1);
  const additions = $is(o, "inherited") ? o : o.$$additions;
  if (additions === undefined) return members;
  const [indices, rest, added] = [[], [], []];
  $keys(added, additions, 2);
  for (const name of added)
    if (!members.includes(name)) $push(name !== "length" && isElementKey(name) ? indices : rest, name);
  return append(append(indices, members), rest);
}
function ownNames(o) {
  "use dense";
  if (!$is(o, "object")) return typeof o === "string" ? [...keysOf(o, false), "length"] : keysOf(o, false);
  if ($is(o, "shared")) return namesOfBuiltin(o);
  if ($is(o, "closure") && $is(o, "constructor")) return $unsupported(".prototype of a run-time function", o);
  const out = [];
  if ($is(o, "indexed")) for (let i = 0; i < o.length; i++) $present(o, i) && pushText(out, `${i}`);
  const names = [];
  $keys(names, o, 2);
  while (
    ($is(o, "array") || o instanceof RegExp || $is(o, "closure")) &&
    names.length &&
    isElementKey(names[0]) &&
    +names[0] < 2 ** 32 - 1
  )
    $push(out, $shift(names));
  if (o instanceof RegExp) $push(out, "lastIndex");
  if (($is(o, "indexed") && !$is(o, "typed")) || $is(o, "closure")) $push(out, "length");
  if (!$is(o, "closure")) return append(out, names);
  $push(out, "name");
  for (const name of names) if (!isNameOrLength(name)) $push(out, name);
  return out;
}
function ownSymbols(o) {
  $nonnull(o);
  const names = [];
  if ($is(o, "host")) return arrayFrom(forward(Object.getOwnPropertySymbols, undefined, o));
  if ($is(o, "object")) $keys(names, o, 6);
  return append([], names);
}
const ownKeys = o => append(ownNames(o), ownSymbols(o));
const copier = defines =>
  function copySlowly(to, from, ...except) {
    "use sparse";
    if (from == null) return;
    // As unpackNames, but one at a time. A list of many indices as strings would be far larger than the copy.
    if ($is(from, "remote")) {
      const packed = engine("keys", from);
      for (let i = 0, index = 0, made = 0, count = numberOnly(packed.length); i < count; i++) {
        const item = packed[i];
        for (let n = typeof item === "number" && item < 0 ? item : -1; n < 0; n++) {
          const key = typeof item === "number" ? `${(index = item < 0 ? index + 1 : item)}` : `${item}`;
          if ((needRoomForNext(made++), except.includes(key))) continue;
          const value = $ownValue(from, key);
          defines ? $define(to, key, value) : (to[key] = value);
        }
      }
      for (const key of Object.getOwnPropertySymbols(from))
        if (Object.prototype.propertyIsEnumerable.call(from, key)) to[key] = from[key];
      return;
    }
    const keys = namesOf(from, false);
    if ($is(from, "indexed") || typeof from === "string") needRoomToCopy(keys.length, $is(to, "indexed"));
    for (const key of keys) {
      if (except.includes(key) || !isStillOwn(from, key)) continue;
      const value = $is(from, "indexed") || !$is(from, "object") ? from[key] : $ownValue(from, key);
      defines ? $define(to, key, value) : (to[key] = value);
    }
    const symbols = [];
    if ($is(from, "object")) $keys(symbols, from, 4);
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
  const symbols = [];
  if ($is(descriptors, "object")) $keys(symbols, descriptors, 4);
  for (const key of symbols) defineProperty(o, key, ownValue(descriptors, key));
  return o;
}
implement(Object, {
  defineProperty: (o, key, d) => defineProperty(o, key, d),
  defineProperties,
  getOwnPropertyDescriptor: describe,
  getOwnPropertyDescriptors(o) {
    const out = {};
    for (const key of ownKeys(o)) {
      const d = describe(o, key);
      if (d) $define(out, key, d);
    }
    return out;
  },
  getOwnPropertyNames: ownNames,
  getOwnPropertySymbols: ownSymbols,
  isFrozen: o =>
    !$is(o, "object") ||
    !!($attributes(o, undefined) & READ_ONLY) ||
    (__mentions.closing && !Object.isExtensible(o) && allHave(o, READ_ONLY | PERMANENT)),
  isSealed: o => !$is(o, "object") || (!Object.isExtensible(o) && allHave(o, PERMANENT)),
  isExtensible: o => $is(o, "object") && !($attributes(o, undefined) & 16),
  setPrototypeOf: (o, proto) => (
    $nonnull(o, "Cannot set prototype of undefined or null"),
    $prototypeOf(o) === proto ? o : $unsupported("changing a prototype at run time", o)
  ),
  seal: o => ($is(o, "typed") && refuseToFixElements(o), $is(o, "object") && $freeze(o, PERMANENT), o),
  preventExtensions: o => ($is(o, "object") && $freeze(o, 0), o),
});
implement(Object.prototype, {
  propertyIsEnumerable(name) {
    const key = toKey(name, "string");
    return hasOwn(this, key) && !(flagsOf(this, key) & UNLISTED);
  },
  isPrototypeOf(o) {
    if ($is(o, "object")) $nonnull(this);
    while ($is(o, "object")) if ((o = prototypeOf(o)) === this) return true;
    return false;
  },
});
const reflected = (o, name) =>
  $is(o, "object") ? o : throwTypeError(`Reflect.${name} requires the first argument be an object`);
implement(Reflect, {
  apply(f, self, args) {
    $callable(f, "Reflect.apply requires the first argument be a function");
    if (!$is(args, "object")) $refuse(args, "Reflect.apply requires the third argument be an object");
    return $call(f, self, ...listOf(args));
  },
  construct: (F, args, target = F) =>
    target === F ? new F(...listOf(args)) : $unsupported("Reflect.construct with a new target"),
  get: (o, key, ...self) =>
    !self.length || self[0] === o
      ? THROUGH.get(reflected(o, "get"), key)
      : __mixed
        ? forward(Reflect.get, undefined, o, key, ...self)
        : $c_sys_trap("this use of Reflect.get"),
  has: (o, key) => key in reflected(o, "has"),
  defineProperty: (o, key, d) =>
    $is(o, "indexed") || (o instanceof RegExp && key === "lastIndex")
      ? $unsupported("an array element with attributes")
      : !!defineProperty(reflected(o, "defineProperty"), key, d, true),
  getPrototypeOf: o => prototypeOf(reflected(o, "getPrototypeOf")),
  setPrototypeOf: (o, proto) => $unsupported("changing a prototype at run time", objectOnly(o)),
  preventExtensions: o => ($freeze(reflected(o, "preventExtensions"), 0), true),
  getOwnPropertyDescriptor: (o, key) => describe(reflected(o, "getOwnPropertyDescriptor"), key),
  ownKeys: o => ownKeys(reflected(o, "ownKeys")),
});
implement(Symbol, {
  keyFor: s =>
    typeof s !== "symbol"
      ? throwTypeError("Symbol.keyFor requires that the first argument be a symbol")
      : s.$$key[0] === "@"
        ? s.$$description
        : undefined,
  for(given) {
    const name = `${given}`;
    return $fold(Symbol.for, name) ?? registeredSymbol(name);
  },
});
implement(Error, {
  captureStackTrace(o) {
    if (!(o instanceof Error)) return $unsupported("error.stack");
    if (!o.$$error) o.$$frames = $c_frames_capture(10);
  },
});

// A weak collection is a Map whose dead entries the collector overwrites. See weak.h.

const sweep = (map, limit) => limit;
__native(sweep, (map, limit) => (map.$$keys.length < limit ? limit : dropDeadEntries(map, limit)));
/** Returns the length of the lists at which to do this again. The table is never full before that. */
function dropDeadEntries(map, limit) {
  "use shared";
  "use rare";
  const keys = map.$$keys;
  if (!limit) return ($c_weak_watch(keys, map.$$values), 8);
  if (!map.$$buckets) map.$$rehash();
  for (let i = -1; (i = $c_weak_next_dead(keys, i + 1)) >= 0;) {
    map.$$table[map.$$buckets + 2 * i] = -1;
    map.$$size = (map.$$size - 1) & 536870911;
  }
  return (squeezeEntries(map), map.$$buckets);
}
/** As "$$rehash", for a map that has no iterators. */
function squeezeEntries(map) {
  const { $$keys: keys, $$values: values, $$size: size, $$table: old, $$buckets: before } = map;
  const buckets = 1 << (32 - $c_num_clz((size + (size >> 1)) | 15));
  const table = buckets <= before && before <= 4 * keys.length ? old : new Int32Array(3 * buckets);
  if (size < keys.length)
    for (let i = 0, to = 0; to < size && i < keys.length; i++)
      if ($at(old, before + 2 * i) >= 0) ($swap(keys, to, i), $swap(values, to, i), (to = (to + 1) | 0));
  $c_weak_link(table, old, size && keys.length);
  ($truncate(keys, size), $truncate(values, size));
  map.$$table = table;
  map.$$buckets = table === old ? before : buckets;
}
const weakenSymbol = key => {};
__native(weakenSymbol, key => void (typeof key === "symbol" && $c_symbol_weaken(key)));
function weakKey(key, what) {
  if (typeof key === "symbol" && Symbol.keyFor(key) === undefined) return (weakenSymbol(key), key);
  return Object(key) === key ? key : throwTypeError(`${what} must be objects or non-registered symbols`);
}
let isWeakMap, isWeakSet;
class WeakMap {
  #entries = new Map();
  #limit = 0;
  static {
    isWeakMap = o => #limit in o;
  }
  constructor(entries) {
    if (entries != null) addEntries(this, entries, "WeakMap");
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
  getOrInsert(key, value) {
    return this.#entries.has(key) ? this.#entries.get(key) : ($call(WeakMap.prototype.set, this, key, value), value);
  }
  getOrInsertComputed(key, make) {
    (this.#entries,
      weakKey(key, "WeakMap keys"),
      $callable(make, "WeakMap.prototype.getOrInsertComputed requires the callback argument to be callable."));
    if (this.#entries.has(key)) return this.#entries.get(key);
    const value = make(key);
    return ($call(WeakMap.prototype.set, this, key, value), value);
  }
  delete(key) {
    return this.#entries.delete(key);
  }
}
class WeakSet {
  #map = new WeakMap();
  static {
    isWeakSet = o => #map in o;
  }
  constructor(items) {
    if (items != null) addItems(this, items, "WeakSet");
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
const { has: WEAK_HAS, get: WEAK_GET, set: WEAK_SET } = WeakMap.prototype;
for (const [name, value] of Object.entries({
  getOrInsert(key, value) {
    return WEAK_HAS.call(this, key) ? WEAK_GET.call(this, key) : (WEAK_SET.call(this, key, value), value);
  },
  getOrInsertComputed(key, make) {
    const isThere = WEAK_HAS.call(this, key);
    weakKey(key, "WeakMap keys");
    if (typeof make !== "function")
      throwTypeError("WeakMap.prototype.getOrInsertComputed requires the callback argument to be callable.");
    if (isThere) return WEAK_GET.call(this, key);
    const value = make(key);
    return (WEAK_SET.call(this, key, value), value);
  },
}))
  Object.defineProperty(WeakMap.prototype, name, { value, writable: true, configurable: true });
for (const Weak of [WeakMap, WeakSet]) {
  __mirror(globalThis[Weak.name].prototype, Weak.name, Weak.prototype);
  tagged(Weak, Weak.name);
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
/** For `str_map_case`: Latin, Greek, Cyrillic, Armenian, Hebrew and Arabic. What a sigma turns into depends on its place. */
const nearCases = upper =>
  (caseTables[2 + upper] ??= Uint16Array.from({ length: 0x700 }, (_, code) => {
    const changed = String.fromCharCode(code)[upper ? "toUpperCase" : "toLowerCase"]();
    return changed.length > 1 || (code === 0x3a3 && !upper) ? 0xffff : changed.charCodeAt(0);
  }));
function changeCaseSlowly(s, upper) {
  "use shared";
  const mapped = $c_str_map_case(s, upper ? $fold(nearCases, 1) : $fold(nearCases, 0));
  if (mapped !== undefined) return mapped;
  if (s.length > HUGE) needRoom(s.length);
  const table = upper ? $fold(caseTable, 1) : $fold(caseTable, 0);
  if (!upper && s.includes("\u03a3")) return textOnly(nativeText(Native.icuLowerCase, s));
  let out = "";
  for (let i = 0; i < s.length;) {
    const code = s.codePointAt(i) | 0;
    if (code < 128) {
      out += $c_str_unit((code - (upper ? 97 : 65)) >>> 0 < 26 ? code ^ 32 : code);
      i++;
      continue;
    }
    let row = 0;
    for (let step = 8192; step >= 4; step >>= 1) if (table[row + step] <= code) row += step;
    if (table[row] !== code) out += codePointText(code);
    else for (let n = 1; n < 4 && table[row + n]; n++) out += codePointText(table[row + n] | 0);
    i += code > 0xffff ? 2 : 1;
  }
  return out;
}
const changeCase = (s, upper) => $c_str_case(s, upper) ?? changeCaseSlowly(s, upper);
function encodeURIText(input, keepsReserved) {
  const text = `${input}`;
  const out = $c_str_escape_uri(text, keepsReserved);
  if (out === undefined) throw new URIError("String contained an illegal UTF-16 sequence.");
  if (out.length < text.length) throwTooLong();
  return out;
}
function decodeURIText(input, keepsReserved) {
  const text = `${input}`;
  const out = $c_str_unescape_uri(text, keepsReserved);
  if (out === undefined) throw new URIError("URI error");
  return text && !out ? throwTooLong() : out;
}
implement(globalThis, {
  encodeURI: x => encodeURIText(x, 1),
  encodeURIComponent: x => encodeURIText(x, 0),
  decodeURI: x => decodeURIText(x, 1),
  decodeURIComponent: x => decodeURIText(x, 0),
});
implement(String, {
  raw({ raw }, ...values) {
    const parts = [];
    for (let i = 0, length = indexOf(raw.length); i < length; i++) {
      stopIfLate();
      if (i && i <= values.length) $push(parts, `${values[i - 1]}`);
      $push(parts, `${raw[i]}`);
    }
    return parts.join("");
  },
});
implement(String.prototype, {
  normalize(given = "NFC") {
    const [s, form] = [textOf(this), `${given}`];
    const n = form === "NFC" ? 0 : form === "NFD" ? 1 : form === "NFKC" ? 2 : form === "NFKD" ? 3 : -1;
    const out = n < 0 ? undefined : !$c_str_is_wide(s) && $c_str_utf8_size(s) === s.length ? s : $c_str_normalize(s, n);
    if (out === "" && s !== "") throwTooLong();
    return out ?? ask("this method of a primitive", s, "normalize", form);
  },
});
implement(Number.prototype, {
  toExponential(digits) {
    const n = indexOf(digits);
    if (isFinite(this) && (n < 0 || n > 100))
      throw new RangeError("toExponential() argument must be between 0 and 100");
    return $c_num_exponential(+this, digits === undefined ? -1 : n);
  },
  toPrecision(precision) {
    if (precision === undefined) return `${this}`;
    const n = indexOf(precision);
    if (isFinite(this) && (n < 1 || n > 100)) throw new RangeError("toPrecision() argument must be between 1 and 100");
    return $c_num_precision(+this, n);
  },
});

function revive(holder, key, reviver) {
  const value = holder[key];
  if (typeof value === "object" && value !== null) {
    for (const name of keysOf(value, false)) {
      const revived = revive(value, name, reviver);
      // The reviver may have frozen it.
      try {
        revived === undefined ? delete value[name] : $define(value, name, revived);
      } catch {}
    }
  }
  return $call(reviver, holder, key, value);
}
const reviveAll = (value, reviver, text) => revive({ "": value }, "", reviver);

// The host. Calling any of this ends the build-time part of the program.

const now = () => __now();
__native(now, () => (__mentions.fakeTime ? +ask("making a date", "now") : Math.floor($c_sys_clock(0))));
const isBuffer = () => false;
__native(isBuffer, x => ($is(x, "host") ? !!forward(isBuffer, undefined, x) : x instanceof Buffer));
const isMap = x => __types.isMap(x);
const isSet = x => __types.isSet(x);
const isTypedArray = x => __types.isTypedArray(x);
__native(isMap, x => $is(x, "object") && $hasOwn(x, "$$values"));
__native(isSet, x => $is(x, "object") && $hasOwn(x, "$$keys") && !isMap(x));
__native(isTypedArray, x => $is(x, "typed"));
const binding = name => (name === "util" ? __module("node:util").types : __outside());
__native(binding, name =>
  __open && name === "util" ? __module("node:util").types : $unsupported("the host API process.binding"),
);
for (const key of ["resolve", "cache", "main", "extensions"])
  Object.defineProperty(__module, key, {
    get: unsupportedFunction(`require.${key}`),
    set(value) {
      Object.defineProperty(__module, key, { value, writable: true, enumerable: true });
    },
    configurable: true,
  });
/** For a name that is no constant. */
const spelledModule = name => undefined;
/** It copies "connect" of node:tls, which the program may have replaced by then. */
const isLoadedLate = name => __open && (name === "_tls_wrap" || name === "node:_tls_wrap") && !__hasLoaded(name);
const builtinModule = name => (__isBuiltin(name) && !isLoadedLate(name) ? __module(name) : undefined);
__native(__module, name => $fold(builtinModule, name) ?? $unsupported("this require"));
// Strings have these methods too. Their results stay typed, so that "a string or a buffer" does not come to mean anything.
const bufferSearch = (step, convert) =>
  function search(...args) {
    const at = findBytes(this, step, ...args);
    if (at !== undefined) return convert(at);
    if (!__mixed) $c_sys_trap("this search in a Buffer");
    try {
      const found = showTo(search, this, ...args);
      return convert(typeof found === "number" ? found : found === true ? 0 : -1);
    } catch (error) {
      if (__open || !$is(error, "host")) throw error;
      ask("this access to a Buffer", 1, "indexOf", isBytes(args[0]) ? "" : args[0], args[1], args[2]);
      return throwTypeError("Invalid arguments for searching a Buffer");
    }
  };
const isEmptied = x => __mentions.detaches && $is(x, "typed") && !x.length && !!x.$$buffer?.$$detached;
function refuseBounds(name) {
  "use rare";
  throw new CodedRangeError(`"${name}" is outside of buffer bounds`, "ERR_BUFFER_OUT_OF_BOUNDS");
}
/** emit.ts looks for this name. */
function bufferOver(buffer, start, count) {
  if (__mentions.detaches && buffer.$$detached) throwTypeError("Buffer is detached");
  const size = buffer.$$bytes.length;
  const offset = +start || 0;
  if (offset <= -1 || offset > size) return refuseBounds("offset");
  const length = count === undefined ? size - (offset >>> 0) : +count;
  if (length > size - offset && count !== undefined) return refuseBounds("length");
  if (isForEngine(buffer, length, 1)) return engine("new", Buffer, buffer, offset, length);
  const view = $typed("Buffer", 0);
  if (!$c_bytes_view(view, buffer.$$bytes, offset >>> 0, length > 0 ? length >>> 0 : 0, 1)) refuseBounds("length");
  return ((view.$$buffer = buffer), view);
}
/** What `Buffer.from` takes for an object that is no list. */
function bufferSourceOf(o) {
  "use visible";
  if (typeof o === "function") return refuse("Buffer", "from", o);
  const { valueOf } = o;
  const inner = valueOf && valueOf !== Object.prototype.valueOf ? o.valueOf() : undefined;
  if (typeof inner === "string") return inner;
  if ($is(inner, "typed") || inner instanceof ArrayBuffer || (__open && $is(inner, "host"))) return inner;
  // In a closed program, the result of the usual `valueOf` has the types of all that it is called on.
  if (__open && typeof inner === "object" && inner !== null && inner !== o) return bufferSourceOf(inner);
  if (__open && isSharedBuffer(o)) return o;
  const { length } = o;
  if (typeof length === "number") return o;
  if (length !== undefined || o.buffer instanceof ArrayBuffer || (__open && isAnyBuffer(o.buffer))) return "";
  if (__open && $is(o.buffer, "host") && engine("isAnyArrayBuffer", o.buffer)) return "";
  const data = o.type === "Buffer" ? o.data : undefined;
  if (__open || $is(data, "host") ? isArray(data) : $is(data, "array")) return data;
  const text = typeof o[Symbol.toPrimitive] === "function" && o[Symbol.toPrimitive]("string");
  if (typeof text === "string") return text;
  // The message describes the object itself, not a copy.
  return __open && text === false && (!valueOf || primitiveIn(o) !== undefined)
    ? forward(Buffer.from, Buffer, o)
    : refuse("Buffer", "from", o);
}
function bufferOfText(text, encoding) {
  "use inline";
  if (__inParts && text.length > MAX_BYTES / 3 && isTooLongToEncode(text, encoding))
    return hostOnly(forward(Buffer.from, Buffer, text, encoding));
  if (text.length > HUGE && (typeof encoding !== "string" || isUTF8(encoding)))
    return encodedInto($typed("Buffer", roomForUTF8(text)), text);
  const binary = toBinary(text, typeof encoding === "string" ? textOnly(encoding) : "utf8");
  if (binary.length > HUGE) needBuffer(binary.length);
  return filledWith($typed("Buffer", binary.length), binary);
}
function bufferOfItems(items, length) {
  "use inline";
  if (length > HUGE) length > MAX_BYTES ? refuseLength(0, "") : needRoomForBytes(length);
  const out = $typed("Buffer", $max(indexOf(length), 0));
  for (let i = 0; i < out.length; i++) out[i] = +items[i];
  return out;
}
function bufferOfOther(o, second, third) {
  "use rare";
  const source = bufferSourceOf(o);
  if (typeof source === "string") return bufferOfText(source, second);
  if (__open && $is(source, "host")) return forward(Buffer.from, Buffer, source, second, third);
  if (__open ? isAnyBuffer(source) : source instanceof ArrayBuffer) return bufferOver(source, second, third);
  return bufferOfItems(source, __open && $is(source, "array") ? lengthOfList(source) : +source.length);
}
const bufferView = () =>
  function view(start, end) {
    if ($is(this, "host")) return forward(view, this, start, end);
    if (__open && (!$is(this, "typed") || !isBytes(this))) return (onBytes(view, this), badReceiver());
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
const watchedEnvironment = variables => variables;
const sharedArguments = list => list;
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
  return (environment = watchedEnvironment(variables));
});
Math.random = () => $c_sys_random();
Object.assign(globalThis, {
  Promise,
  global: globalThis,
  self: globalThis,
  queueMicrotask: job => void $push(jobs, callbackOnly(job, "globalThis", "queueMicrotask")),
});
globalThis.__later = f => __postpone(f);
__native(__later, f => f());
globalThis.__annotations = { region: body => $region(body), noHeap: body => $noHeap(body) };
/** What works of the host's globals and modules. Their other members exist, but are unsupported. */
const HOST = {
  Buffer: {
    isBuffer,
    from: function (source, ...rest) {
      "use factory";
      $runtimeOnly();
      if (!__mixed) return $unsupported("the host API Buffer.from");
      if (__open ? isAnyBuffer(source) : source instanceof ArrayBuffer) return bufferOver(source, rest[0], rest[1]);
      source = localBytes(source);
      if (isEmptied(source)) throw new RangeError("Buffer is detached");
      if ($is(source, "typed") && isBytes(source)) return resized(source, source.length);
      if ($is(source, "host")) return forward(Buffer.from, Buffer, source, ...rest);
      if (typeof primitiveIn(source) === "string") {
        if (__open && ($prototypeOf(source) !== String.prototype || $hasOwn(source, "valueOf")))
          return forward(Buffer.from, Buffer, source, ...rest);
        source = primitiveIn(source);
      }
      if (typeof source === "string") return bufferOfText(source, rest[0]);
      if (!$is(source, "object")) return refuse("Buffer", "from", source);
      if (__open && !$is(source, "typed") && (!$is(source, "array") || source.valueOf !== Object.prototype.valueOf))
        return bufferOfOther(source, rest[0], rest[1]);
      const items = !$is(source, "indexed") && source.type === "Buffer" ? source.data : source;
      if ($isSparse(items)) return SPARSE.toBytes(Buffer.alloc(SPARSE.length(items)), items);
      let length;
      if ($is(items, "array")) length = __open ? lengthOfList(items) : items.length;
      else if (items === source && typeof source !== "function") length = items.length;
      return typeof length === "number" ? bufferOfItems(items, length) : bufferOfOther(source, rest[0], rest[1]);
    },
  },
  "Buffer.prototype": {
    toString: function toString(encoding, start, end) {
      if (__open && !$is(this, "host") && !isBytes(this)) return textOnly(onBytes(toString, this));
      if (!$is(this, "typed"))
        return $is(this, "host") ? textOnly(forward(toString, this, encoding, start, end)) : badReceiver(undefined);
      const length = this.length;
      if (!length) return "";
      const name = `${encoding === undefined ? "utf8" : encoding}`;
      // An unknown encoding is refused before the positions are converted.
      if (typeof start === "object" || typeof end === "object") textOfBytes(this, 0, 0, name);
      const first = start === undefined ? 0 : +start;
      const from = clamp(first, length);
      const to = clamp(end === undefined || first > length ? length : end, length);
      return textOfBytes(this, from, $max(from, to), name);
    },
    [Symbol.toStringTag]: "Uint8Array",
    indexOf: bufferSearch(1, at => at),
    lastIndexOf: bufferSearch(-1, at => at),
    includes: bufferSearch(1, at => at >= 0),
    slice: bufferView(),
    subarray: bufferView(),
    toJSON() {
      return {
        type: "Buffer",
        data: __open && !($is(this, "typed") && this instanceof Uint8Array) ? Array.from(this) : [...this],
      };
    },
  },
  performance: { now: () => $c_sys_clock(1) },
  process: {
    [Symbol.toStringTag]: "process",
    platform: "linux",
    arch: __arch,
    browser: false,
    version: `v${__versions.node}`,
    versions: { ...__versions },
    get env() {
      return readEnvironment();
    },
    get argv() {
      "use shared";
      if (argv) return argv;
      const list = [$c_sys_arg(0)];
      for (let i = 0; i < $c_sys_argc(); i++) $push(list, $c_sys_arg(i));
      // Programs compare it with `import.meta` to find out whether they are the entry point.
      if (__inParts) list[1] = scriptPath();
      else if (__script) list[1] = __script;
      return (argv = sharedArguments(list));
    },
    binding,
    emitWarning(warning, ...rest) {
      if (!__mixed) $unsupported("the host API process.emitWarning");
      if (__open || __mentions.warning) return void forward(process.emitWarning, process, warning, ...rest);
      try {
        showTo(process.emitWarning, process, $is(warning, "object") ? copyOfError(warning) : warning, ...rest);
      } catch {
        // An error of the engine would reach every handler of the program.
        throwTypeError("Invalid arguments of process.emitWarning()");
      }
    },
  },
  "node:path": { sep: "/", delimiter: ":" },
  "node:path.win32": { sep: "\\", delimiter: ";" },
  "node:os": Object.defineProperty({ EOL: "\n" }, "EOL", { writable: false }),
  "node:util": {
    inherits(sub, base) {
      if (sub == null || base == null || base.prototype === undefined) refuse("node:util", "inherits", sub, base);
      Object.defineProperty(sub, "super_", { __proto__: null, value: base, writable: true, configurable: true });
      Object.setPrototypeOf(sub.prototype, base.prototype);
    },
  },
  "node:util.types": { isMap, isSet, isTypedArray },
  "node:util.inspect": { custom: Symbol.for("nodejs.util.inspect.custom") },
};
