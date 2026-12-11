// The standard library. It is compiled with the program, and each call site gets its own specialization.
//
// `$name(...)` is an operation of the compiler, `$c_name(...)` a function of runtime.h, and `.$$name` an internal slot.
// "use shared": one specialization per class of receiver. "use factory": `new` is a plain call. "use call": no `new`.
// "use generic": one per call site, however many classes arrive. "use inherited": its computed keys may name built-in members.
// "use rare": never inlined. "use dense": the length of a sparse array is that of its dense part.
// A method of a collection whose first parameter is named `f` checks that it is callable.

/** What `this` of a built-in has to be: a constructor's instance, or a kind of types.ts. */
function receiverOf(proto, key) {
  const C = proto.constructor;
  if ([Map, Set, RegExp, ArrayBuffer, DataView].includes(C)) return C;
  if ([Number, Boolean, Symbol, BigInt].includes(C) || (C === String && (key === "valueOf" || key === "toString")))
    return C.name.toLowerCase();
  if (C === Array && key !== "toString" && key !== "join" && key !== "slice" && key !== "push") return "%indexed";
  if (C.name === "TypedArray" && key !== "toString" && key !== Symbol.toStringTag) return "%typed";
}
const badReceiver = () => throwTypeError("Incompatible receiver");
function onWrapper(x, method, kind, ...args) {
  const value = primitiveIn(x);
  if (value === undefined || typeof value !== kind) return badReceiver();
  return $call(method, value, ...args);
}
const toObject = x => (x == null ? badReceiver() : $is(x, "object") ? x : wrap(x));
function wrap(x) {
  "use rare";
  const wrapper = $create($prototypeOf(x));
  wrapper.$$primitive = x;
  if (typeof x === "string") {
    for (let i = 0; i < x.length; i++)
      ($define(wrapper, i, x.charAt(i)), $attributes(wrapper, i, READ_ONLY | PERMANENT));
    $define(wrapper, "length", x.length);
    $attributes(wrapper, "length", UNLISTED | READ_ONLY | PERMANENT);
  }
  return wrapper;
}
const primitiveIn = x =>
  $is(x, "object") && x.$$primitive !== undefined && $hasOwn(x, "$$primitive") ? x.$$primitive : undefined;
const notAnArray = (x, method, _, ...args) =>
  x == null ? badReceiver() : __mixed ? forward(method, x, ...args) : $unsupported("an array method on something else");
/** For a method that only inference sees arrive at another object, in all likelihood. The engine would expose that object. */
function strayArrayMethod(x, method, _, ...args) {
  "use rare";
  const list = $fold(isConcat, method) ? [x] : Array.prototype.slice.call(x);
  const [f] = args;
  if ($fold(isWalker, method) && typeof f === "function")
    return $call(method, list, (_, i) => $call(f, args[1], x[i], i, x));
  if ($fold(isReducer, method) && typeof f === "function")
    return $call(method, list, (sum, _, i) => f(sum, x[i], i, x), ...tail(args, 1));
  const result = $call(method, list, ...args);
  if (!$fold(isMutator, method)) return result;
  for (let i = 0, n = $max(indexOf(x.length), list.length); i < n; i++) i in list ? (x[i] = list[i]) : delete x[i];
  x.length = list.length;
  return result === list ? x : result;
}
const isConcat = method => method.name === "concat";
const isWalker = method => /^(forEach|map|flatMap|filter|some|every|find)/.test(method.name);
const isReducer = method => method.name.startsWith("reduce");
const isMutator = method => /^(pop|shift|unshift|splice|sort|reverse|fill|copyWithin)$/.test(method.name);
const objectOnly = x => ($is(x, "object") ? x : throwTypeError("Type error"));
function implement(target, members) {
  for (const key of Reflect.ownKeys(members)) {
    const ours = Object.getOwnPropertyDescriptor(members, key);
    const native = Object.getOwnPropertyDescriptor(target, key);
    __native(native.get ?? native.value, ours.get ?? ours.value, receiverOf(target, key));
  }
}
function unsupportedFunction(what, defer) {
  return function (first) {
    "use factory";
    if (defer && this && arguments.length < 2 && /^(undefined|utf-?8)$/.test(first)) return defer([]);
    $unsupported(what);
  };
}
const indexOf = x => $position(+x);
function relative(x, length, fallback) {
  if (x === undefined) return fallback;
  const n = indexOf(x);
  return n < 0 ? $max(length + n, 0) : $min(n, length);
}

// Errors

for (const E of [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError]) {
  __native(E, function (message, options) {
    "use shared";
    if (!(this instanceof E)) return new E(message, options);
    this.$$error = true;
    if (message !== undefined) this.message = `${message}`;
    if ($is(options, "object") && "cause" in options) this.cause = options.cause;
  });
}
Object.defineProperty(Error.prototype, "stack", {
  get() {
    $runtimeOnly();
    return __mixed ? Error.prototype.toString.call(this) : $unsupported("error.stack");
  },
  // Only the build calls this. At run time the store is an ordinary one.
  set(value) {
    Object.defineProperty(this, "stack", { value, writable: true, configurable: true });
  },
});
implement(Error.prototype, {
  toString() {
    "use shared";
    const { name = "Error", message = "" } = objectOnly(this);
    const first = `${name}`;
    const second = `${message}`;
    return first && second ? `${first}: ${second}` : first + second;
  },
});
/** The compiler keeps all of its messages in one string, in which a NUL stands for the offending value. */
function newTypeError(messages, from, to, value) {
  const at = $c_str_find($c_str_slice(messages, from, to), "\0", 0);
  return new TypeError(
    at < 0
      ? $c_str_slice(messages, from, to)
      : $c_str_slice(messages, from, from + at) + value + $c_str_slice(messages, from + at + 1, to),
  );
}
function throwTypeError(message) {
  "use shared";
  throw new TypeError(message);
}
const newStackOverflow = () => new RangeError("Maximum call stack size exceeded.");
const throwReadOnly = () => throwTypeError("Attempted to assign to readonly property.");
const throwPermanent = () => throwTypeError("Unable to delete property.");
const throwLocked = () =>
  throwTypeError("Cannot change a built-in object, because those are read-only in a compiled executable");
const throwLeftOut = () =>
  throwTypeError(
    "A built-in method that a computed key has found can only be called right there in statically compiled code",
  );
const FIXED_PROTOTYPE = "Cannot set __proto__ through a computed key in statically compiled code";
const storePrototype = value => void (($is(value, "object") || value === null) && throwTypeError(FIXED_PROTOTYPE));
function deleteFromPrimitive(_, key) {
  if (hasOwn(this, key)) throwPermanent();
}
function storeLength(value) {
  this.length = arrayLength(+value, "Invalid array length");
}
function storeText(value, key) {
  this[key] = `${value}`;
}
function storeNumber(value, key) {
  this[key] = +value;
}
const throwNoConstructor = () => throwTypeError("function is not a constructor");
const throwNeedsNew = () => throwTypeError("Cannot call a class constructor without |new|");
function throwReferenceError(message) {
  "use shared";
  throw new ReferenceError(message);
}
const textOnly = x => (typeof x === "string" ? x : "");
/** Exposing an error that is only reported would expose all that it refers to. */
const copyOfError = error =>
  $is(error, "host")
    ? error
    : error instanceof Error
      ? hostOnly(engine("error", textOnly(error.name), textOnly(error.message)))
      : "uncaught exception";
const reportable = error => (__mentions.uncaught ? error : $is(error, "object") ? copyOfError(error) : error);
const rejectModule = (promise, error) =>
  void (engineLeads ? engine("raise", reportable(error)) : rejectPromise(promise, error));
function uncaught(error) {
  "use shared";
  if (engineLeads) engine("throw", reportable(error));
  const text = error instanceof Error ? error.message : error;
  $c_sys_write(2, `error: ${typeof text === "string" ? text : "uncaught exception"}\n`);
  $c_sys_exit(1);
}

// Conversions

function callForPrimitive(o, key) {
  if (key === "valueOf") {
    const method = o.valueOf;
    return typeof method === "function" ? $call(method, o) : o;
  }
  const method = o.toString;
  return typeof method === "function" ? $call(method, o) : o;
}
const toPrimitiveOrSymbol = (x, hint) => ($is(x, "object") ? convertObject(x, hint) : x);
function convertObject(x, hint) {
  "use rare";
  const custom = x[Symbol.toPrimitive];
  const first =
    custom != null ? $call(custom, x, hint) : callForPrimitive(x, hint === "string" ? "toString" : "valueOf");
  if (!$is(first, "object")) return first;
  const second = custom != null ? x : callForPrimitive(x, hint === "string" ? "valueOf" : "toString");
  return $is(second, "object") ? throwTypeError("No default value") : second;
}
function toKey(x, hint) {
  const key = toPrimitiveOrSymbol(x, hint);
  return typeof key === "bigint" ? key.$$value : key;
}
function toPrimitive(x, hint) {
  const value = toPrimitiveOrSymbol(x, hint);
  return typeof value === "symbol"
    ? throwTypeError(hint === "number" ? "Cannot convert a symbol to a number" : "Cannot convert a symbol to a string")
    : value;
}
const toNumeric = x => (typeof x === "number" ? x : convertToNumeric(x));
function convertToNumeric(x) {
  "use rare";
  const value = toPrimitive(x, "number");
  return typeof value === "bigint" ? value : +value;
}
function looseEquals(a, b) {
  if (a == null || b == null) return a == null && b == null;
  if ($is(a, "object") && $is(b, "object")) return a === b;
  const x = toPrimitiveOrSymbol(a, "default");
  const y = toPrimitiveOrSymbol(b, "default");
  if (typeof x === "symbol" || typeof y === "symbol") return x === y;
  return typeof x === "bigint" || typeof y === "bigint"
    ? ask("arithmetic on a BigInt", "leq", x, y) === "true"
    : x == y;
}
const sameValueZero = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && a !== a && b !== b);

// Iteration. Built-in iterators have a protocol without result objects.

class Steps {
  next() {
    return this.$$step() ? { value: this.$$current(), done: false } : { value: undefined, done: true };
  }
  $$close() {}
  $$abandon() {}
}
Object.setPrototypeOf(Steps.prototype, Iterator.prototype);
implement(Iterator.prototype, {
  [Symbol.iterator]() {
    return this;
  },
});
function closeQuietly(iterator) {
  try {
    iterator.$$close();
  } catch {}
}
class ProtocolSteps {
  constructor(iterator) {
    this.$$iterator = iterator;
    this.$$next = iterator.next;
    this.$$last = undefined;
  }
  $$step() {
    const result = $call(this.$$next, this.$$iterator);
    if (!$is(result, "object")) return throwTypeError("Iterator result interface is not an object.");
    this.$$last = result;
    return !result.done;
  }
  $$current() {
    return this.$$last.value;
  }
  $$close() {
    const close = this.$$iterator.return;
    if (close != null && !$is($call(close, this.$$iterator), "object"))
      throwTypeError("Iterator result interface is not an object.");
  }
  $$abandon() {
    closeQuietly(this);
  }
}
function iterate(source) {
  const iterator = source[Symbol.iterator]();
  return iterator instanceof Steps ? iterator : new ProtocolSteps(iterator);
}
class IndexSteps extends Steps {
  constructor(list, kind) {
    super();
    this.$$list = list;
    this.$$kind = kind;
    this.$$index = -1;
  }
  $$step() {
    const next = this.$$index + 1;
    const more = next < this.$$list.length;
    this.$$index = more ? next : 536870912;
    return more;
  }
  $$current() {
    if (this.$$kind === "keys") return this.$$index;
    const value = $at(this.$$list, this.$$index);
    return this.$$kind === "values" ? value : [this.$$index, value];
  }
}
class Generator extends Steps {
  constructor(frame) {
    super();
    this.$$frame = frame;
    this.$$done = false;
    this.$$running = false;
  }
  $$run(mode, value) {
    if (this.$$running) throwTypeError("Generator is executing");
    this.$$running = true;
    try {
      return $call(this.$$frame, undefined, mode, value);
    } finally {
      this.$$running = false;
    }
  }
  $$resume(mode, value) {
    const frame = this.$$frame;
    if (this.$$run(mode, value)) return { value: $load(frame, "value"), done: false };
    const fresh = !this.$$done || mode === 1;
    this.$$done = true;
    return { value: fresh ? $load(frame, "result") : undefined, done: true };
  }
  next(value) {
    return this.$$resume(0, value);
  }
  throw(error) {
    return this.$$resume(2, error);
  }
  return(value) {
    return this.$$resume(1, value);
  }
  $$step() {
    return this.$$run(0) || !(this.$$done = true);
  }
  $$current() {
    return $load(this.$$frame, "value");
  }
  $$close() {
    this.$$run(1);
  }
  $$abandon() {
    closeQuietly(this);
  }
}
Object.defineProperty(Generator.prototype, Symbol.toStringTag, { value: "Generator" });
const newGenerator = frame => new Generator(frame);
function checkDelegated(mode, sent) {
  if (mode === 2 || (mode === 0 && sent !== undefined)) $unsupported("sending a value or an error through yield*");
}
function delegatedResult(inner) {
  if (inner instanceof Generator) return $load(inner.$$frame, "result");
  if (inner instanceof ProtocolSteps) return inner.$$current();
}
function append(out, source) {
  if ($is(source, "indexed")) $reserve(out, out.length + source.length);
  for (const item of source) $push(out, item);
  return out;
}
function appendHole(out) {
  out.length++;
}
/** Takes an iterable apart, one element of the pattern at a time. */
class Taker {
  constructor(steps) {
    this.$$steps = steps;
    this.$$more = true;
  }
  $$skip() {
    if (!this.$$more) return false;
    // An iterator that throws is not closed.
    this.$$more = false;
    return (this.$$more = this.$$steps.$$step());
  }
  $$abandon() {
    if (this.$$more) this.$$steps.$$abandon();
  }
  $$next() {
    if (this.$$skip()) return this.$$read();
  }
  $$read() {
    this.$$more = false;
    const value = this.$$steps.$$current();
    this.$$more = true;
    return value;
  }
  $$rest() {
    const out = [];
    while (this.$$skip()) $push(out, this.$$read());
    return out;
  }
  $$close() {
    if (this.$$more) this.$$steps.$$close();
  }
}
const take = source => new Taker(iterate(source));
function tail(list, from) {
  const out = [];
  for (let i = from; i < list.length; i++) $push(out, $at(list, i));
  return out;
}

// Arrays

function arrayLength(n, message = "Array length must be a positive integer of safe magnitude.") {
  if (n !== n >>> 0) throw new RangeError(message);
  return n >>> 0;
}
function filled(count, value) {
  const length = typeof count === "number" ? arrayLength(count) : 1;
  const out = [];
  $reserve(out, length);
  for (let i = 0; i < length; i++) $push(out, value);
  return out;
}
function copyRange(out, list, from, to) {
  if (to > from) $reserve(out, out.length + to - from);
  for (let i = from; i < to; i++) $present(list, i) ? $push(out, $at(list, i)) : appendHole(out);
  return out;
}
function reverseRange(list, from, to) {
  for (to--; from < to; from++, to--) $swap(list, from, to);
  return list;
}
function insertAt(list, at, items) {
  const length = list.length;
  append(list, items);
  for (let i = length - 1; i >= at; i--) $swap(list, i, i + items.length);
  for (let i = 0; i < items.length; i++) $put(list, at + i, $at(items, i));
}
const isLess = order => (typeof order === "boolean" ? !order : order < 0);
function mergeSort(list, compare) {
  const length = list.length;
  let from = [];
  $reserve(from, length);
  let absent = 0;
  let holes = 0;
  for (let i = 0; i < length; i++) {
    if (!$present(list, i)) holes++;
    const item = $at(list, i);
    item === undefined ? $put(list, absent++, item) : $push(from, item);
  }
  const count = from.length;
  let order = new Int32Array(count);
  let merged = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  for (let width = 1; width < count; width *= 2) {
    for (let start = 0; start < count; start += 2 * width) {
      const middle = $min(start + width, count);
      const end = $min(middle + width, count);
      for (let i = start, j = middle, k = start; k < end; k++) {
        const right = i >= middle || (j < end && isLess(compare($at(from, $at(order, j)), $at(from, $at(order, i)))));
        merged[k] = $at(order, right ? j++ : i++);
      }
    }
    const spare = order;
    order = merged;
    merged = spare;
  }
  if (absent) reverseRange(list, 0, $min(length, list.length));
  for (let i = 0; i < count; i++)
    $is(list, "typed") || i < list.length
      ? $put(list, i, $at(from, $at(order, i)))
      : $push(list, $at(from, $at(order, i)));
  while (holes) delete list[length - holes--];
  return list;
}
const byText = (a, b) => (`${a}` < `${b}` ? -1 : 0);
const byNumber = (a, b) => (a < b || (a === a && b !== b) || (a === b && 1 / a < 1 / b) ? -1 : 0);
/** A copy of an array of the engine. */
const local = (x, wanted) => ($is(x, "host") && wanted && isArray(x) ? arrayFrom(x) : x);
function flattenInto(out, list, depth) {
  for (let i = 0; i < list.length; i++) {
    if (!$present(list, i)) continue;
    const item = local($at(list, i), depth > 0);
    depth > 0 && $is(item, "array") ? flattenInto(out, item, depth - 1) : $push(out, item);
  }
  return out;
}
function concatItem(out, item) {
  if (__mentions.spreadable && $is(item, "object") && item[Symbol.isConcatSpreadable] !== undefined)
    $unsupported("Symbol.isConcatSpreadable");
  $is(item, "array") ? copyRange(out, item, 0, item.length) : $push(out, item);
}
function listOf(x) {
  const out = [];
  for (let i = 0, n = indexOf(objectOnly(x).length); i < n; i++) $push(out, x[i]);
  return out;
}
function arrayFrom(source, f) {
  if (f !== undefined) $callable(f);
  const out = [];
  if (source[Symbol.iterator] != null)
    for (const item of source) $push(out, f === undefined ? item : f(item, out.length));
  else
    for (let i = 0, n = indexOf(source.length); i < n; i++) $push(out, f === undefined ? source[i] : f(source[i], i));
  return out;
}
__native(Array, function (...items) {
  "use factory";
  const length = items[0];
  if (items.length !== 1 || typeof length !== "number") return items;
  const out = [];
  out.length = arrayLength(length);
  return out;
});
implement(Array, {
  isArray: x => isArray(x),
  of(...items) {
    return this === Array || !this ? items : $unsupported("extending Array");
  },
  from(source, f, self) {
    if (this && this !== Array) $unsupported("extending Array");
    return arrayFrom(source, self === undefined ? f : f?.bind(self));
  },
});
const joining = [];
/** An array that contains itself is empty the second time. */
function nestedText(outer, inner) {
  "use shared";
  $push(joining, outer);
  try {
    return joining.includes(inner) ? "" : `${inner}`;
  } finally {
    $pop(joining);
  }
}
const TypedArray = Object.getPrototypeOf(Int8Array);
for (const proto of [Array.prototype, TypedArray.prototype]) {
  implement(proto, {
    at(index) {
      const { length } = this;
      const n = indexOf(index);
      const i = n < 0 ? n + length : n;
      if (i >= 0) return this[i];
    },
    forEach(f, self) {
      for (let i = 0, n = this.length; i < n && i < this.length; i++)
        if ($present(this, i)) $call(f, self, $at(this, i), i, this);
    },
    some(f, self) {
      for (let i = 0, n = this.length; i < n && i < this.length; i++)
        if ($present(this, i) && $call(f, self, $at(this, i), i, this)) return true;
      return false;
    },
    every(f, self) {
      for (let i = 0, n = this.length; i < n && i < this.length; i++)
        if ($present(this, i) && !$call(f, self, $at(this, i), i, this)) return false;
      return true;
    },
    find(f, self) {
      for (let i = 0, n = this.length; i < n; i++) {
        const item = this[i];
        if ($call(f, self, item, i, this)) return item;
      }
    },
    findIndex(f, self) {
      for (let i = 0, n = this.length; i < n; i++) if ($call(f, self, this[i], i, this)) return i;
      return -1;
    },
    reduce(f, ...initial) {
      const n = this.length;
      let i = 0;
      if (!initial.length) while (i < n && !$present(this, i)) i++;
      let sum = initial.length
        ? initial[0]
        : i < n
          ? $at(this, i++)
          : throwTypeError("reduce of empty array with no initial value");
      for (; i < n && i < this.length; i++) if ($present(this, i)) sum = f(sum, $at(this, i), i, this);
      return sum;
    },
    indexOf(item, from) {
      if (
        from === undefined &&
        $is(item, "object") &&
        !$is(item, "host") &&
        !$is(item, "shared") &&
        $holdsReferences(this)
      )
        return this.length ? $c_array_find(this, item) : -1;
      for (let i = relative(from, this.length, 0); i < this.length; i++)
        if ($at(this, i) === item && $present(this, i)) return i;
      return -1;
    },
    includes(item, from) {
      for (let i = relative(from, this.length, 0); i < this.length; i++)
        if (sameValueZero($at(this, i), item)) return true;
      return false;
    },
    join(separator) {
      const between = separator === undefined ? "," : `${separator}`;
      if ($holdsStrings(this)) return $c_str_join(this, between);
      const start = $c_text_begin();
      let at = start;
      try {
        for (let i = 0, n = indexOf(this.length); i < n; i++) {
          if (i) at = $c_text_add(at, between);
          const item = this[i];
          if (item != null) at = $c_text_add(at, $is(item, "array") ? nestedText(this, item) : `${item}`);
        }
        return $c_text_end(start, at);
      } finally {
        $c_text_reset(start);
      }
    },
    toString() {
      "use shared";
      return this.join();
    },
    fill(given, from, to) {
      const value = $is(this, "typed") ? +given : given;
      for (
        let i = relative(from, this.length, 0), n = $min(relative(to, this.length, this.length), this.length);
        i < n;
        i++
      )
        $put(this, i, value);
      return this;
    },
    reverse() {
      return reverseRange(this, 0, this.length);
    },
    sort(compare) {
      if (compare !== undefined) $callable(compare);
      return mergeSort(this, compare ?? ($is(this, "typed") ? byNumber : byText));
    },
    keys() {
      return new IndexSteps(this, "keys");
    },
    values() {
      return new IndexSteps(this, "values");
    },
    entries() {
      return new IndexSteps(this, "entries");
    },
  });
}
implement(Array.prototype, {
  push(...items) {
    if (!$is(this, "indexed")) {
      let length = $max(indexOf(this.length), 0);
      for (const item of items) this[length++] = item;
      return (this.length = length);
    }
    items.length === 1 ? $push(this, items[0]) : append(this, items);
    return this.length;
  },
  pop() {
    if (this.length) return $pop(this);
  },
  shift() {
    if (this.length) return $shift(this);
  },
  unshift(...items) {
    insertAt(this, 0, items);
    return this.length;
  },
  slice(from, to) {
    if ($is(this, "indexed"))
      return copyRange([], this, relative(from, this.length, 0), relative(to, this.length, this.length));
    const out = [];
    const length = $max(indexOf(this.length), 0);
    for (let i = relative(from, length, 0), n = relative(to, length, length); i < n; i++)
      stillHas(this, i) ? $push(out, this[i]) : appendHole(out);
    return out;
  },
  splice(start, count, ...items) {
    const first = indexOf(start);
    const wanted = indexOf(count);
    const length = this.length;
    const from = relative(first, length, 0);
    const n = arguments.length === 1 ? length - from : $min($max(wanted, 0), length - from);
    const removed = copyRange([], this, from, from + n);
    if (n === items.length) {
      for (let i = 0; i < items.length; i++) $put(this, from + i, $at(items, i));
      return removed;
    }
    if (n) for (let i = from + n; i < length; i++) $swap(this, i - n, i);
    $truncate(this, length - n);
    if (items.length) insertAt(this, from, items);
    return removed;
  },
  concat(...items) {
    const out = copyRange([], this, 0, this.length);
    for (const item of items) concatItem(out, local(item, true));
    return out;
  },
  map(f, self) {
    const out = [];
    $reserve(out, this.length);
    for (let i = 0, n = this.length; i < n; i++)
      $present(this, i) ? $push(out, $call(f, self, $at(this, i), i, this)) : appendHole(out);
    return out;
  },
  filter(f, self) {
    const out = [];
    for (let i = 0, n = this.length; i < n && i < this.length; i++) {
      const item = $at(this, i);
      if ($present(this, i) && $call(f, self, item, i, this)) $push(out, item);
    }
    return out;
  },
  flat(depth) {
    return flattenInto([], this, depth === undefined ? 1 : indexOf(depth));
  },
  flatMap(f, self) {
    const out = [];
    for (let i = 0, n = this.length; i < n && i < this.length; i++) {
      if (!$present(this, i)) continue;
      const item = local($call(f, self, $at(this, i), i, this), true);
      $is(item, "array") ? flattenInto(out, item, 0) : $push(out, item);
    }
    return out;
  },
  toSorted(compare) {
    if (compare !== undefined) $callable(compare);
    return mergeSort(tail(this, 0), compare ?? byText);
  },
  toReversed() {
    return reverseRange(tail(this, 0), 0, this.length);
  },
});
for (const Typed of [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
]) {
  const name = Typed.name;
  Object.defineProperty(Typed.prototype, "$$size", { value: Typed.BYTES_PER_ELEMENT });
  __native(Typed, function (source, offset, length) {
    "use factory";
    if (source instanceof ArrayBuffer) return viewOfBuffer($typed(name, 0), source, offset, length);
    if (!$is(source, "object")) return $typed(name, arrayLength(Math.trunc(source) || 0));
    const items = $is(source, "indexed") ? source : arrayFrom(source);
    const out = $typed(name, items.length);
    out.set(items);
    return out;
  });
}
implement(TypedArray.prototype, {
  set(source, offset) {
    if ($is(source, "host")) return void showTo(TypedArray.prototype.set, this, source, offset);
    const at = indexOf(offset);
    if (at < 0 || at + source.length > this.length)
      throw new RangeError("Range consisting of offset and length are out of bounds");
    if ($is(this, "typed") && $is(source, "typed") && source.constructor === this.constructor)
      return $c_bytes_copy(this, at, source, this.$$size);
    const items = this.$$buffer && source.$$buffer === this.$$buffer ? source.slice() : source;
    for (let i = 0; i < items.length; i++) this[at + i] = +items[i];
  },
  slice(start, end) {
    const from = relative(start, this.length, 0);
    const count = $max(relative(end, this.length, this.length) - from, 0);
    const out = this instanceof Buffer ? $typed("Buffer", count) : new this.constructor(count);
    for (let i = 0; i < out.length; i++) out[i] = $at(this, from + i);
    return out;
  },
});

// Map and Set: entries in insertion order, and a table with the buckets followed by (hash, next) per entry.
// Every entry has a serial number, which lets an iterator find its place after deleted entries are squeezed out.

const NO_TABLE = new Int32Array(0);
const NO_SERIALS = new Float64Array(0);
function initializeTable() {
  this.$$keys = [];
  this.$$table = NO_TABLE;
  this.$$buckets = 0;
  this.$$size = 0;
  this.$$serials = NO_SERIALS;
  this.$$removed = 0;
}
const isLive = (map, i) => map.$$buckets === 0 || $at(map.$$table, map.$$buckets + 2 * i) >= 0;
const serialOf = (map, i) => (i < map.$$serials.length ? $at(map.$$serials, i) : i + map.$$removed);
function link(table, buckets, i, hash) {
  table[buckets + 2 * i] = hash;
  table[buckets + 2 * i + 1] = $at(table, hash & (buckets - 1));
  table[hash & (buckets - 1)] = i + 1;
}
const tableMethods = {
  $$rehash() {
    "use shared";
    const keys = this.$$keys;
    const size = this.$$size;
    const buckets = 1 << (32 - $c_num_clz((size + (size >> 1)) | 3));
    const table = new Int32Array(3 * buckets);
    const serials = size < keys.length ? new Float64Array(size) : this.$$serials;
    for (let i = 0, to = 0; i < keys.length; i++) {
      if (!isLive(this, i)) continue;
      link(table, buckets, to, this.$$buckets ? $at(this.$$table, this.$$buckets + 2 * i) : hashOf($at(keys, i)));
      if (size < keys.length) {
        serials[to] = serialOf(this, i);
        $swap(keys, to, i);
        if (this.$$values) $swap(this.$$values, to, i);
      }
      to = (to + 1) | 0;
    }
    this.$$removed += $max(keys.length - size, 0);
    $truncate(keys, size);
    if (this.$$values) $truncate(this.$$values, size);
    this.$$serials = serials;
    this.$$table = table;
    this.$$buckets = buckets;
  },
  $$find(key, hash) {
    "use shared";
    if (this.$$size === 0) return -1;
    if (this.$$unhashed && this.$$buckets === 0) this.$$rehash();
    const table = this.$$table;
    const buckets = this.$$buckets;
    for (let i = $at(table, hash & (buckets - 1)) - 1; i >= 0; i = $at(table, buckets + 2 * i + 1) - 1)
      if ($at(table, buckets + 2 * i) === hash && sameValueZero($at(this.$$keys, i), key)) return i;
    return -1;
  },
  $$insert(key, hash) {
    "use shared";
    if (this.$$keys.length >= this.$$buckets) this.$$rehash();
    link(this.$$table, this.$$buckets, this.$$keys.length, hash);
    $push(this.$$keys, typeof key === "number" ? key + 0 : key);
    this.$$size = (this.$$size + 1) & 536870911;
  },
};
class EntrySteps extends Steps {
  constructor(map, kind) {
    super();
    this.$$map = map;
    this.$$kind = kind;
    this.$$index = -1;
    this.$$serial = -1;
    this.$$removed = map.$$removed;
  }
  $$step() {
    const map = this.$$map;
    const length = map.$$keys.length;
    let i = this.$$index + 1;
    if (this.$$removed !== map.$$removed) for (i = 0; i < length && serialOf(map, i) <= this.$$serial;) i++;
    this.$$removed = map.$$removed;
    while (i < length && !isLive(map, i)) i++;
    this.$$index = i < length ? i : 536870912;
    this.$$serial = i < length ? serialOf(map, i) : Infinity;
    return i < length;
  }
  $$current() {
    const map = this.$$map;
    if (this.$$kind === "keys") return $at(map.$$keys, this.$$index);
    const value = $at(map.$$values ?? map.$$keys, this.$$index);
    return this.$$kind === "values" ? value : [$at(map.$$keys, this.$$index), value];
  }
}
__native(Map, function (entries) {
  initializeTable.call(this);
  this.$$values = [];
  if (entries != null) for (const entry of entries) this.set(objectOnly(entry)[0], entry[1]);
});
__native(Set, function (items) {
  initializeTable.call(this);
  if (items != null) for (const item of items) this.add(item);
});
for (const proto of [Map.prototype, Set.prototype]) {
  for (const key in tableMethods) Object.defineProperty(proto, key, { value: tableMethods[key] });
  implement(proto, {
    get size() {
      return this.$$size;
    },
    has(key) {
      return this.$$find(key, hashOf(key)) >= 0;
    },
    delete(key) {
      const i = this.$$find(key, hashOf(key));
      if (i < 0) return false;
      this.$$table[this.$$buckets + 2 * i] = -1;
      this.$$size = (this.$$size - 1) & 536870911;
      $clear(this.$$keys, i);
      if (this.$$values) $clear(this.$$values, i);
      return true;
    },
    clear() {
      this.$$removed += this.$$keys.length;
      this.$$size = this.$$buckets = 0;
      this.$$table = NO_TABLE;
      this.$$serials = NO_SERIALS;
      $truncate(this.$$keys, 0);
      if (this.$$values) $truncate(this.$$values, 0);
    },
    forEach(f, self) {
      for (const steps = new EntrySteps(this, "values"); steps.$$step();)
        $call(f, self, steps.$$current(), $at(this.$$keys, steps.$$index), this);
    },
    keys() {
      return new EntrySteps(this, "keys");
    },
    values() {
      return new EntrySteps(this, "values");
    },
    entries() {
      return new EntrySteps(this, "entries");
    },
  });
}
implement(Map.prototype, {
  get(key) {
    const i = this.$$find(key, hashOf(key));
    if (i >= 0) return $at(this.$$values, i);
  },
  set(key, value) {
    const hash = hashOf(key);
    const i = this.$$find(key, hash);
    if (i >= 0) $put(this.$$values, i, value);
    else {
      this.$$insert(key, hash);
      $push(this.$$values, value);
    }
    return this;
  },
});
implement(Set.prototype, {
  add(key) {
    const hash = hashOf(key);
    if (this.$$find(key, hash) < 0) this.$$insert(key, hash);
    return this;
  },
});

/** Called by the compiler for each build-time object. */
function internalSlots(o, isMap, isSet, isRegExp) {
  if (typeof o === "symbol")
    return {
      $$description: o.description,
      $$key:
        Symbol.keyFor(o) !== undefined
          ? `@${o.description}`
          : Object.values(Object.getOwnPropertyDescriptors(Symbol)).some(d => d.value === o)
            ? `#${o.description.slice("Symbol.".length)}`
            : "",
    };
  if (__types.isBoxedPrimitive(o))
    return {
      $$primitive: (__types.isStringObject(o)
        ? String
        : __types.isNumberObject(o)
          ? Number
          : __types.isBooleanObject(o)
            ? Boolean
            : __types.isSymbolObject(o)
              ? Symbol
              : BigInt
      ).prototype.valueOf.call(o),
    };
  if (typeof o === "bigint") return { $$value: `${o}` };
  if (ArrayBuffer.isView(o) && o instanceof DataView)
    return { $$view: new Uint8Array(o.buffer, o.byteOffset, o.byteLength) };
  if (ArrayBuffer.isView(o) && !(o instanceof Bytes)) return { $$buffer: o.buffer };
  if (__types.isArrayBuffer(o)) return { $$bytes: new Bytes(o) };
  if (isRegExp) return { $$pattern: knownPattern(o.source, o.flags), $$lastIndex: o.lastIndex };
  if (!isMap && !isSet) return;
  const { keys, values } = isMap ? Map.prototype : Set.prototype;
  const slots = { $$unhashed: true };
  initializeTable.call(slots);
  slots.$$keys = [...keys.call(o)];
  slots.$$size = slots.$$keys.length;
  if (isMap) slots.$$values = [...values.call(o)];
  return slots;
}

// Objects and functions

function keysOf(o, inherited) {
  "use dense";
  if ($is(o, "remote")) return arrayFrom(engine(inherited ? "enumerate" : "keys", o), key => `${key}`);
  const out = [];
  if (typeof o === "string") for (let i = 0; i < o.length; i++) $push(out, `${i}`);
  else if ($is(o, "indexed")) for (let i = 0; i < o.length; i++) $present(o, i) && $push(out, `${i}`);
  // The runtime fills an array of strings only, and the program may store anything in `out`.
  const names = [];
  if ($is(o, "object")) inherited ? $keys(names, o, 1) : $keys(names, o, 0);
  else if (o == null && !inherited) throwTypeError("undefined or null is not an object");
  return append(out, names);
}
/** As keysOf, for a caller that only reads the list. */
function namesOf(o, inherited) {
  if (!$is(o, "object") || $is(o, "indexed") || $is(o, "remote")) return keysOf(o, inherited);
  const names = [];
  inherited ? $keys(names, o, 1) : $keys(names, o, 0);
  return names;
}
const isStillOwn = (o, key) => !$losesKeys(o) || $is(o, "remote") || hasOwn(o, key);
const isStillListed = (o, key) => !$losesKeys(o) || stillHas(o, key);
const stillHas = (o, key) => !$is(o, "object") || key in o;
const ownValue = (o, key) => ($is(o, "indexed") || !$is(o, "object") ? o[key] : $ownValue(o, key));
__native(Object, function (x) {
  "use factory";
  // As a base constructor.
  if ($is(this, "object") && this.Object !== Object) return;
  return x == null ? {} : toObject(x);
});
implement(Object, {
  keys: o => keysOf(o, false),
  values(o) {
    const out = [];
    for (const key of namesOf(o, false)) if (isStillOwn(o, key)) $push(out, ownValue(o, key));
    return out;
  },
  entries(o) {
    const out = [];
    for (const key of namesOf(o, false)) if (isStillOwn(o, key)) $push(out, [key, ownValue(o, key)]);
    return out;
  },
  fromEntries(entries) {
    const out = {};
    for (const entry of entries) $define(out, objectOnly(entry)[0], entry[1]);
    return out;
  },
  assign(target, ...sources) {
    for (const source of sources)
      $is(target, "plain") && !(target instanceof RegExp) && $is(source, "plain")
        ? $copy(target, source)
        : assignSlowly(target, source);
    return target;
  },
  create: (proto, descriptors) =>
    proto !== null && !$is(proto, "object")
      ? throwTypeError("Object prototype may only be an Object or null.")
      : descriptors !== undefined
        ? defineProperties($create(proto), descriptors)
        : $create(proto),
  freeze(o) {
    if ($is(o, "typed") && o.length)
      throwTypeError("Attempting to store non-configurable property on a typed array at index: 0");
    return ($is(o, "object") && $freeze(o, READ_ONLY | PERMANENT), o);
  },
  getPrototypeOf: o => (o == null ? objectOnly(o) : prototypeOf(o)),
  hasOwn: (o, key) => hasOwn(o, key),
  is: (a, b) => sameValueZero(a, b) && (typeof a !== "number" || typeof b !== "number" || a !== 0 || 1 / a === 1 / b),
});
function builtinTag(x) {
  if (x == null) return x === null ? "Null" : "Undefined";
  const tag = x[Symbol.toStringTag];
  if (typeof tag === "string") return tag;
  x = primitiveIn(x) ?? x;
  if ($is(x, "indexed")) return $is(x, "array") ? "Array" : "Arguments";
  if (typeof x === "object")
    return x instanceof Error ? "Error" : x instanceof RegExp ? "RegExp" : x instanceof Date ? "Date" : "Object";
  return typeof x === "string"
    ? "String"
    : typeof x === "number"
      ? "Number"
      : typeof x === "boolean"
        ? "Boolean"
        : "Function";
}
implement(Object.prototype, {
  valueOf() {
    "use shared";
    return toObject(this);
  },
  hasOwnProperty(key) {
    return hasOwn(this, key);
  },
  toString() {
    "use shared";
    return `[object ${builtinTag(this)}]`;
  },
  get __proto__() {
    return $prototypeOf(this);
  },
});
for (const { prototype } of [String, Number, Boolean, Symbol]) {
  implement(prototype, {
    valueOf() {
      "use shared";
      return this;
    },
  });
}
__native(Function.prototype, () => {});
// The build runs instrumented text.
const nativeSource = Function.prototype.toString;
Function.prototype.toString = {
  toString() {
    return __source(this) || nativeSource.call(this);
  },
}.toString;
implement(Function.prototype, {
  get arguments() {
    return ARGUMENTS.callee;
  },
  get caller() {
    return ARGUMENTS.callee;
  },
  call(self, ...args) {
    return $call(this, self, ...args);
  },
  apply(self, args) {
    return args == null ? $call(this, self) : $call(this, self, ...($is(args, "array") ? args : listOf(args)));
  },
  toString() {
    "use shared";
    return !__mixed
      ? $c_sys_trap("the source text of a function")
      : typeof this === "function"
        ? this.$$source
        : throwTypeError("Type error");
  },
});
function bind(self, ...bound) {
  const target = this;
  if (typeof target !== "function") throwTypeError("|this| is not a function inside Function.prototype.bind");
  if (arguments.length <= 1) return (...args) => target.call(self, ...args);
  return (...args) => target.call(self, ...bound, ...args);
}
const BOUND = {
  target() {
    return $bound(this, "target");
  },
  name() {
    "use shared";
    return `bound ${textOnly($bound(this, "target").name)}`;
  },
  length() {
    "use shared";
    return $max(indexOf($bound(this, "target").length), 0);
  },
  remaining() {
    "use shared";
    return $max(indexOf($bound(this, "target").length) - $bound(this, "bound").length, 0);
  },
};
// Replaced during the build too, because a native bound function cannot be looked into.
Function.prototype.bind = function (...args) {
  const length = Math.max(this.length - Math.max(args.length - 1, 0), 0);
  return Object.defineProperties(bind.apply(this, args), {
    name: { value: `bound ${this.name}` },
    length: { value: length },
  });
};
__native(Function.prototype.bind, bind);
implement(Symbol.prototype, {
  [Symbol.toPrimitive]() {
    return this;
  },
  get description() {
    return this.$$description;
  },
  toString() {
    return `Symbol(${this.$$description ?? ""})`;
  },
});

// Numbers

__native(Boolean, function (x) {
  "use call";
  return !!x;
});
implement(Boolean.prototype, {
  toString() {
    return this ? "true" : "false";
  },
});
__native(Number, function (x) {
  "use call";
  const value = toPrimitive(x, "number");
  return !arguments.length ? 0 : typeof value === "bigint" ? +value.$$value : +value;
});
implement(Number, {
  isInteger: x => typeof x === "number" && x - Math.trunc(x) === 0,
  isSafeInteger: x => typeof x === "number" && Math.trunc(x) === x && Math.abs(x) <= 9007199254740991,
  isFinite: x => typeof x === "number" && x - x === 0,
  isNaN: x => typeof x === "number" && x !== x,
});
function digitValue(code) {
  if (code >= 48 && code <= 57) return code - 48;
  return (code | 32) >= 97 && (code | 32) <= 122 ? (code | 32) - 87 : 99;
}
implement(globalThis, {
  isNaN: x => Number.isNaN(+x),
  isFinite: x => Number.isFinite(+x),
  parseFloat: x => $c_str_float(`${x}`),
  parseInt(input, radix) {
    "use shared";
    const s = `${input}`.trim();
    let base = radix | 0;
    let start = s[0] === "-" || s[0] === "+" ? 1 : 0;
    if ((base === 0 || base === 16) && s[start] === "0" && (s.charCodeAt(start + 1) | 32) === 120) {
      base = 16;
      start += 2;
    }
    base ||= 10;
    let value = 0;
    let i = start;
    for (; i < s.length && digitValue(s.charCodeAt(i)) < base; i++) value = value * base + digitValue(s.charCodeAt(i));
    if (i === start || base < 2 || base > 36) return NaN;
    if (base === 10 && i > 15) return +s.slice(0, i);
    return s[0] === "-" ? -value : value;
  },
});
implement(Number.prototype, {
  toString(radix) {
    if (typeof this !== "number") return throwTypeError("Not a number");
    const base = radix === undefined ? 10 : indexOf(radix);
    if (base < 2 || base > 36) throw new RangeError("toString() radix argument must be between 2 and 36");
    if (base === 10 || this === 0 || this - this !== 0) return `${this}`;
    if (!Number.isSafeInteger(this)) return ask("this method of a primitive", this, "toString", base);
    let out = "";
    for (let n = Math.abs(this); n > 0; n = Math.floor(n / base))
      out = "0123456789abcdefghijklmnopqrstuvwxyz".charAt(n % base) + out;
    return this < 0 ? `-${out}` : out;
  },
  toFixed(digits) {
    const n = indexOf(digits);
    if (n < 0 || n > 100) throw new RangeError("toFixed() argument must be between 0 and 100");
    return $c_num_fixed(+this, n);
  },
});
implement(Math, {
  floor: x => $round(+x, "floor"),
  ceil: x => $round(+x, "ceil"),
  trunc: x => $round(+x, "trunc"),
  round: x => $round(+x, "round_half_up"),
  abs: x => ((x = +x) < 0 ? 0 - x : x + 0),
  sign: x => ((x = +x) < 0 ? -1 : x > 0 ? 1 : x),
  min: (...xs) => (xs.length === 2 ? $min(xs[0], xs[1]) : xs.length ? xs.reduce((a, b) => $min(a, b)) * 1 : Infinity),
  max: (...xs) => (xs.length === 2 ? $max(xs[0], xs[1]) : xs.length ? xs.reduce((a, b) => $max(a, b)) * 1 : -Infinity),
  hypot: (...xs) =>
    xs.length === 2
      ? $c_hypot(+xs[0], +xs[1])
      : __mixed
        ? +forward(Math.hypot, undefined, ...xs)
        : $unsupported("Math.hypot without two arguments"),
  pow: (a, b) => a ** b,
  imul: (a, b) => $c_num_imul(a | 0, b | 0),
  clz32: x => $c_num_clz(x | 0),
  fround: x => $c_num_fround(+x),
  atan2: (y, x) => $c_atan2(+y, +x),
  sqrt: x => $c_sqrt(+x),
  cbrt: x => $c_cbrt(+x),
  sin: x => $c_sin(+x),
  cos: x => $c_cos(+x),
  tan: x => $c_tan(+x),
  asin: x => $c_asin(+x),
  acos: x => $c_acos(+x),
  atan: x => $c_atan(+x),
  sinh: x => $c_sinh(+x),
  cosh: x => $c_cosh(+x),
  tanh: x => $c_tanh(+x),
  exp: x => $c_exp(+x),
  expm1: x => $c_expm1(+x),
  log: x => $c_log(+x),
  log2: x => $c_log2(+x),
  log10: x => $c_log10(+x),
  log1p: x => $c_log1p(+x),
});

// Strings

const textOf = x => (x == null ? throwTypeError("undefined or null is not a string") : `${x}`);
const notRegExp = x => (x instanceof RegExp ? throwTypeError("Argument cannot be a RegExp") : `${x}`);
function inLocale(name, change) {
  const original = String.prototype[name];
  return function (locale) {
    const s = textOf(this);
    if (locale === undefined) return change(s);
    return __mixed && $is(locale, "object")
      ? textOnly(showTo(original, s, locale))
      : ask("this method of a primitive", s, name, locale);
  };
}
const clamp = (x, length) => $min($max(indexOf(x), 0), length);
const isSpace = c => (c < 128 ? c === 32 || (c >= 9 && c <= 13) : +$c_str_unit(c) === 0);
function trimmed(s, start, end) {
  "use shared";
  let from = 0;
  let to = s.length;
  if (start) while (from < to && isSpace($c_str_code(s, from))) from++;
  if (end) while (to > from && isSpace($c_str_code(s, to - 1))) to--;
  return $c_str_slice(s, from, to);
}
function padding(s, length, filler) {
  const count = indexOf(length) - s.length;
  const unit = filler === undefined ? " " : `${filler}`;
  return count > 0 && unit ? unit.repeat(Math.ceil(count / unit.length)).slice(0, count) : "";
}
function codePointText(code) {
  if (code !== code >>> 0 || code > 0x10ffff)
    throw new RangeError("Arguments contain a value that is out of range of code points");
  return code > 0xffff
    ? $c_str_unit(0xd7c0 + (code >> 10)) + $c_str_unit(0xdc00 | (code & 1023))
    : $c_str_unit(code | 0);
}
__native(String, function (x) {
  "use call";
  return !arguments.length ? "" : typeof x === "symbol" ? x.toString() : `${x}`;
});
implement(String, {
  fromCharCode: (...codes) =>
    codes.length === 1 ? $c_str_unit(codes[0] & 65535) : codes.map(c => $c_str_unit(c & 65535)).join(""),
  fromCodePoint: (...codes) =>
    codes.length === 1 ? codePointText(+codes[0]) : codes.map(c => codePointText(+c)).join(""),
});
implement(String.prototype, {
  toString() {
    return this;
  },
  charCodeAt(index) {
    return $codeAt(textOf(this), +index);
  },
  codePointAt(index) {
    const s = textOf(this);
    const i = indexOf(index);
    if (i < 0 || i >= s.length) return;
    const first = $c_str_code(s, i);
    return first >> 10 === 0x36 && s.charCodeAt(i + 1) >> 10 === 0x37
      ? ((first - 0xd7c0) << 10) | (s.charCodeAt(i + 1) & 1023)
      : first;
  },
  charAt(index) {
    return textOf(this)[indexOf(index)] ?? "";
  },
  at(index) {
    const s = textOf(this);
    const i = indexOf(index);
    return s[i < 0 ? i + s.length : i];
  },
  slice(from, to) {
    const s = textOf(this);
    return $c_str_slice(s, relative(from, s.length, 0), relative(to, s.length, s.length));
  },
  substring(from, to) {
    const s = textOf(this);
    const a = clamp(from, s.length);
    const b = to === undefined ? s.length : clamp(to, s.length);
    return $c_str_slice(s, $min(a, b), $max(a, b));
  },
  substr(start, length) {
    const s = textOf(this);
    const from = relative(start, s.length, 0);
    return $c_str_slice(s, from, length === undefined ? s.length : from + indexOf(length));
  },
  indexOf(part, from) {
    return $c_str_find(textOf(this), `${part}`, indexOf(from));
  },
  lastIndexOf(part, from) {
    const s = textOf(this);
    const text = `${part}`;
    let i = isNaN(from) ? s.length : clamp(from, s.length);
    while (i >= 0 && !$c_str_matches(s, text, i)) i--;
    return i;
  },
  includes(part, from) {
    return $c_str_find(textOf(this), notRegExp(part), indexOf(from)) >= 0;
  },
  startsWith(part, at) {
    const s = textOf(this);
    return $c_str_matches(s, notRegExp(part), clamp(at, s.length));
  },
  endsWith(part, end) {
    const s = textOf(this);
    const text = notRegExp(part);
    return $c_str_matches(s, text, (end === undefined ? s.length : clamp(end, s.length)) - text.length);
  },
  concat(...parts) {
    return parts.reduce((a, b) => `${a}${b}`, textOf(this));
  },
  repeat(count) {
    const s = textOf(this);
    const n = indexOf(count);
    if (n < 0 || count === Infinity)
      throw new RangeError("String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity");
    const start = $c_text_begin();
    let at = start;
    if (s) for (let i = 0; i < n; i++) at = $c_text_add(at, s);
    return $c_text_end(start, at);
  },
  padStart(length, filler) {
    const s = textOf(this);
    return padding(s, length, filler) + s;
  },
  padEnd(length, filler) {
    const s = textOf(this);
    return s + padding(s, length, filler);
  },
  trim() {
    return trimmed(textOf(this), true, true);
  },
  trimStart() {
    return trimmed(textOf(this), true, false);
  },
  trimEnd() {
    return trimmed(textOf(this), false, true);
  },
  toLowerCase() {
    return changeCase(textOf(this), 0);
  },
  toLocaleUpperCase: inLocale("toLocaleUpperCase", s => s.toUpperCase()),
  toLocaleLowerCase: inLocale("toLocaleLowerCase", s => s.toLowerCase()),
  toUpperCase() {
    return changeCase(textOf(this), 1);
  },
  [Symbol.iterator]() {
    const s = textOf(this);
    const out = [];
    for (let i = 0; i < s.length;) $push(out, $c_str_slice(s, i, (i += s.codePointAt(i) > 0xffff ? 2 : 1)));
    return new IndexSteps(out, "values");
  },
});

// JSON

const isOmitted = x => x === undefined || typeof x === "function" || typeof x === "symbol";
function jsonValue(holder, x, key, replacer) {
  const method = ($is(x, "object") || typeof x === "bigint") && x.toJSON;
  const value = typeof method === "function" ? $call(method, x, `${key}`) : x;
  const result = replacer ? $call(replacer, holder, `${key}`, value) : value;
  return local($is(result, "host") ? engine("unbox", result) : (primitiveIn(result) ?? result), true);
}
function writeJSON(at, x, gap, indent, depth, replacer) {
  "use shared";
  if (typeof x === "bigint") return throwTypeError("JSON.stringify cannot serialize BigInt.");
  if (typeof x === "string") return $c_text_quote(at, x);
  if (typeof x === "number") return $c_text_add(at, x - x === 0 ? `${x}` : "null");
  if (typeof x !== "object" || x === null) return $c_text_add(at, x === true ? "true" : x === false ? "false" : "null");
  if (depth > 5000) throwTypeError("JSON.stringify cannot serialize cyclic structures.");
  const inner = gap && indent + gap;
  const first = (at = $c_text_add(at, $is(x, "array") ? "[" : "{"));
  if ($is(x, "array")) {
    for (let i = 0; i < x.length; i++) {
      if (i) at = $c_text_add(at, ",");
      at = writeJSON($c_text_add(at, inner), jsonValue(x, $at(x, i), i, replacer), gap, inner, depth + 1, replacer);
    }
  } else {
    for (const key of namesOf(x, false)) {
      const value = jsonValue(x, ownValue(x, key), key, replacer);
      if (isOmitted(value)) continue;
      if (at > first) at = $c_text_add(at, ",");
      at = $c_text_add($c_text_quote($c_text_add(at, inner), key), gap ? ": " : ":");
      at = writeJSON(at, value, gap, inner, depth + 1, replacer);
    }
  }
  return $c_text_add(at > first ? $c_text_add(at, indent) : at, $is(x, "array") ? "]" : "}");
}
class JSONReader {
  constructor(text) {
    "use shared";
    this.text = text;
    this.at = 0;
  }
  expect(condition) {
    "use shared";
    if (!condition) throw new SyntaxError("JSON Parse error");
  }
  peek() {
    "use shared";
    for (; ; this.at++) {
      const c = this.text.charCodeAt(this.at);
      if (c !== 32 && c !== 10 && c !== 13 && c !== 9) return c;
    }
  }
  eat(code) {
    "use shared";
    return this.peek() === code && ++this.at > 0;
  }
  word(word) {
    return (
      this.text.charCodeAt(this.at) === word.charCodeAt(0) &&
      $c_str_matches(this.text, word, this.at) &&
      (this.at += word.length) > 0
    );
  }
  digits() {
    "use shared";
    const start = this.at;
    while (digitValue(this.text.charCodeAt(this.at)) < 10) this.at++;
    this.expect(this.at > start);
  }
  string(isKey) {
    "use shared";
    this.expect(this.eat(34));
    const text = this.text;
    for (let out = "", i = this.at; ; i++) {
      const c = text.charCodeAt((i = $c_str_plain_end(text, i)));
      this.expect(c >= 32);
      const piece = isKey ? $c_key_slice(text, this.at, i) : $c_str_slice(text, this.at, i);
      out = out ? out + piece : piece;
      this.at = i + 1;
      if (c === 34) return out;
      const escape = '"\\/bfnrtu'.indexOf(text[++i] ?? "?");
      let code = escape === 8 ? 0 : '"\\/\b\f\n\r\t'.charCodeAt(escape);
      for (let n = 0; escape === 8 && n < 4; n++) {
        this.expect(digitValue(text.charCodeAt(++i)) < 16);
        code = (code << 4) | digitValue(text.charCodeAt(i));
      }
      this.expect(escape >= 0);
      out += String.fromCharCode(code);
      this.at = i + 1;
    }
  }
  value() {
    "use shared";
    const first = this.peek();
    if (first === 34) return this.string(false);
    if (first === 91 && this.eat(91)) {
      const list = [];
      if (this.eat(93)) return list;
      do $push(list, this.value());
      while (this.eat(44));
      this.expect(this.eat(93));
      return list;
    }
    if (first === 123 && this.eat(123)) {
      const object = {};
      if (this.eat(125)) return object;
      do {
        const key = this.string(true);
        this.expect(this.eat(58));
        $define(object, key, this.value());
      } while (this.eat(44));
      this.expect(this.eat(125));
      return object;
    }
    if (first > 48 && first <= 57) {
      const { text } = this;
      let [end, value] = [this.at, 0];
      for (let c; end < this.at + 9 && (c = text.charCodeAt(end)) >= 48 && c <= 57; end++)
        value = (value * 10 + c - 48) | 0;
      const next = text.charCodeAt(end);
      if (next === 44 || next === 93 || next === 125) return ((this.at = end), value);
    }
    if (first === 116 && this.word("true")) return true;
    if (first === 102 && this.word("false")) return false;
    if (first === 110 && this.word("null")) return null;
    const start = this.at;
    this.word("-");
    if (!this.word("0")) this.digits();
    if (this.word(".")) this.digits();
    if (this.word("e") || this.word("E")) {
      if (!this.word("+")) this.word("-");
      this.digits();
    }
    return +this.text.slice(start, this.at);
  }
}
implement(JSON, {
  stringify(input, replacer, space) {
    if (replacer && typeof replacer !== "function") $unsupported("a list as a JSON replacer");
    const value = jsonValue(replacer && { "": input }, input, "", replacer);
    if (isOmitted(value)) return;

    const gap =
      typeof space === "number" ? " ".repeat(clamp(space, 10)) : typeof space === "string" ? space.slice(0, 10) : "";
    const start = $c_text_begin();
    try {
      return $c_text_end(start, writeJSON(start, value, gap, gap ? "\n" : "", 0, replacer));
    } finally {
      $c_text_reset(start);
    }
  },
  parse(text, reviver) {
    const reader = new JSONReader(`${text}`);
    const value = reader.value();
    reader.expect(isNaN(reader.peek()));
    return typeof reviver === "function" ? revive({ "": value }, "", reviver) : value;
  },
});

// Promises. A reaction is a function without arguments, which reads the outcome from the promise it waited for.

const jobs = [];
const rejections = [];
const PENDING = 0;
const FULFILLED = 1;
const REJECTED = 2;
const INTERNAL = {};
function drainJobs() {
  while (jobs.length && !engineLeads) $shift(jobs)();
  if (engineLeads) engine("return");
  for (const promise of rejections) if (!promise.$$handled) uncaught(promise.$$reason);
}
const newPromise = () => new Promise(INTERNAL);
function settle(promise, state) {
  promise.$$state = state;
  const first = promise.$$first;
  if (first === undefined) return;
  promise.$$first = undefined;
  $push(jobs, first);
  if (promise.$$others) append(jobs, promise.$$others);
  promise.$$others = undefined;
}
function subscribe(promise, reaction) {
  // Only the engine has subscribed so far.
  if (promise.$$handled === 1 && promise.$$state === REJECTED) engine("handle", promise);
  promise.$$handled = true;
  if (promise.$$state !== PENDING) {
    if (promise.$$state === REJECTED) while (rejections.at(-1)?.$$handled) rejections.pop();
    $push(jobs, reaction);
  } else if (promise.$$first === undefined) promise.$$first = reaction;
  else $push((promise.$$others ??= []), reaction);
}
function rejectPromise(promise, reason) {
  promise.$$reason = reason;
  if (!promise.$$handled) $push(rejections, promise);
  settle(promise, REJECTED);
}
function resolvePromise(promise, value) {
  if (value instanceof Promise) {
    if (value === promise) return rejectPromise(promise, new TypeError("Cannot resolve a promise with itself"));
    const inner = value;
    return $push(jobs, () => subscribe(inner, () => follow(promise, inner)));
  }
  let then;
  try {
    if ($is(value, "object")) then = value.then;
  } catch (error) {
    return rejectPromise(promise, error);
  }
  const method = then;
  if (typeof method !== "function") fulfill(promise, value);
  else $push(jobs, () => execute(promise, (resolve, reject) => $call(method, value, resolve, reject)));
}
function fulfill(promise, value) {
  $store(promise, "value", value);
  settle(promise, FULFILLED);
}
function follow(promise, settled) {
  settled.$$state === FULFILLED ? fulfill(promise, $load(settled, "value")) : rejectPromise(promise, settled.$$reason);
}
function toPromise(value) {
  if (value instanceof Promise) return value;
  const promise = newPromise();
  resolvePromise(promise, value);
  return promise;
}
function settledValue(promise) {
  if (promise.$$state === REJECTED) throw promise.$$reason;
  return $load(promise, "value");
}
function execute(promise, executor) {
  $callable(executor);
  let done = false;
  const once = () => !done && (done = true);
  const reject = reason => void (once() && rejectPromise(promise, reason));
  try {
    executor(value => void (once() && resolvePromise(promise, value)), reject);
  } catch (error) {
    reject(error);
  }
}
class Promise {
  constructor(executor) {
    $runtimeOnly();
    this.$$state = PENDING;
    this.$$handled = false;
    this.$$reason = this.$$first = this.$$others = undefined;
    if (this.constructor !== Promise) $unsupported("extending Promise");
    if (executor !== INTERNAL) execute(this, executor);
  }
  then(onValue, onError) {
    if (!(this instanceof Promise)) return badReceiver(this);
    const next = newPromise();
    subscribe(this, () => {
      try {
        if (this.$$state === FULFILLED && typeof onValue === "function")
          resolvePromise(next, onValue($load(this, "value")));
        else if (this.$$state === REJECTED && typeof onError === "function")
          resolvePromise(next, onError(this.$$reason));
        else if (typeof onValue === "function") rejectPromise(next, this.$$reason);
        else follow(next, this);
      } catch (error) {
        rejectPromise(next, error);
      }
    });
    return next;
  }
  catch(onError) {
    return this.then(undefined, onError);
  }
  finally(f) {
    const after = () => toPromise(f()).then(() => settledValue(this));
    return typeof f === "function" ? this.then(after, after) : this.then();
  }
  static resolve(value) {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    return toPromise(value);
  }
  static reject(reason) {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    const promise = newPromise();
    rejectPromise(promise, reason);
    return promise;
  }
  static all(items) {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    const all = newPromise();
    const promises = [];
    try {
      for (const item of items) $push(promises, toPromise(item));
    } catch (error) {
      rejectPromise(all, error);
    }
    let waiting = promises.length;
    for (const promise of promises) {
      subscribe(promise, () => {
        if (all.$$state !== PENDING) return;
        if (promise.$$state === REJECTED) rejectPromise(all, promise.$$reason);
        else if (--waiting === 0)
          fulfill(
            all,
            promises.map(p => $load(p, "value")),
          );
      });
    }
    if (!waiting && all.$$state === PENDING) fulfill(all, []);
    return all;
  }
}
for (const key of Reflect.ownKeys(globalThis.Promise))
  if (!(key in Promise))
    Object.defineProperty(Promise, key, {
      get: () => (__mixed ? engine("get", Promise, key) : $unsupported("this member of Promise")),
    });
Object.defineProperty(Promise.prototype, Symbol.toStringTag, { value: "Promise" });

const iteratorResult = x => ($is(x, "object") ? x : throwTypeError("Iterator result interface is not an object."));
/** Its frame runs for as long as there are requests. A mode is as in Generator. */
class AsyncGenerator {
  constructor() {
    this.$$frame = undefined;
    this.$$requests = [];
    this.$$state = "new";
  }
  next(value) {
    return this.$$request(0, value);
  }
  return(value) {
    return this.$$request(1, value);
  }
  throw(error) {
    return this.$$request(2, error);
  }
  [Symbol.asyncIterator]() {
    return this;
  }
  $$request(mode, value) {
    const promise = newPromise();
    $push(this.$$requests, { mode, value, promise });
    if (this.$$state === "done" || (this.$$state === "new" && mode)) this.$$drain();
    else if (this.$$state !== "busy") ((this.$$state = "busy"), $call(this.$$frame, undefined));
    return promise;
  }
  $$yield(value) {
    fulfill($shift(this.$$requests).promise, { value, done: false });
    return this.$$requests.length > 0 || ((this.$$state = "waiting"), false);
  }
  $$first() {
    return $at(this.$$requests, 0);
  }
  $$sent() {
    const { mode, value } = this.$$first();
    if (mode === 2) throw value;
    return value;
  }
  $$returns() {
    return this.$$first().mode === 1;
  }
  $$finish(value) {
    "use shared";
    fulfill($shift(this.$$requests).promise, { value, done: true });
    this.$$drain();
  }
  $$fail(error) {
    "use shared";
    rejectPromise($shift(this.$$requests).promise, error);
    this.$$drain();
  }
  $$drain() {
    "use shared";
    this.$$frame = undefined;
    while (this.$$requests.length && !this.$$returns()) {
      const { mode, value, promise } = $shift(this.$$requests);
      mode ? rejectPromise(promise, value) : fulfill(promise, { value: undefined, done: true });
    }
    this.$$state = this.$$requests.length ? "busy" : "done";
    if (!this.$$requests.length) return;
    const promise = toPromise(this.$$first().value);
    subscribe(promise, () =>
      promise.$$state === FULFILLED ? this.$$finish($load(promise, "value")) : this.$$fail(promise.$$reason),
    );
  }
}
Object.defineProperty(AsyncGenerator.prototype, Symbol.toStringTag, { value: "AsyncGenerator" });
const closeIfPossible = iterator => iterator.return?.();
const newAsyncGenerator = () => new AsyncGenerator();
function iterateAsync(source) {
  const method = source[Symbol.asyncIterator];
  if (method != null) return objectOnly($call(method, source));
  const iterator = source[Symbol.iterator]();
  const { next } = iterator;
  const step = (method, closes, ...sent) => {
    try {
      if (!closes && method == null) return toPromise({ value: sent[0], done: true });
      if (method == null) closeIfPossible(iterator);
      const { done, value } = iteratorResult($call(method, iterator, ...sent));
      return toPromise(value).then(
        value => ({ value, done: !!done }),
        error => {
          try {
            if (closes && !done) iterator.return?.();
          } catch {}
          throw error;
        },
      );
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return {
    next: (...x) => step(next, true, ...x),
    return: (...x) => step(iterator.return, false, ...x),
    throw: (...x) => step(iterator.throw, true, ...x),
  };
}

// Output

function printable(x) {
  if ($is(x, "object")) return __mixed ? "" : $c_sys_trap("console.log of an object");
  return Object.is(x, -0) ? "-0" : typeof x === "bigint" ? `${x}n` : String(x);
}
function print(fd, items) {
  for (const item of items)
    if (__mixed && (__mentions.groups || $is(item, "object")))
      return void showTo(fd === 1 ? console.log : console.error, console, ...items);
  const first = items[0];
  if (items.length > 1 && typeof first === "string") {
    for (let i = first.indexOf("%"); i >= 0; i = first.indexOf("%", i + 1))
      if ("sdifoOjc%".includes(first[i + 1] ?? " "))
        return void ask(
          "a format string in console.log",
          fd,
          ...items.map(x => (typeof x === "symbol" ? x.toString() : x)),
        );
  }
  $c_sys_write(fd, items.map(printable).join(" ") + "\n");
}
