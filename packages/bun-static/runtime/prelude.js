// The standard library. It is compiled with the program, and each call site gets its own specialization.
//
// `$name(...)` is an operation of the compiler, `$c_name(...)` a function of runtime.h, and `.$$name` an internal slot.
// "use shared": one specialization per class of receiver. "use factory": `new` is a plain call. "use call": no `new`.
// "use generic": one per call site, however many classes arrive. "use inherited": its computed keys may name built-in members.
// "use new": a call of it needs `new`. "use no receiver": without `new`, it has no `this`.
// "use visible": it sees changes to built-ins as the program does. Other functions may go on with the originals.
// "use single": one instance of it and of each function in it, in an open program. "use prototype": as a closure, it has one.
// "use frame": a stack trace shows it as a built-in.
// "use method": a function expression that is no constructor.
// "use exposure": it does all that the engine might ask of an object, most of which never happens.
// "use inline": always inlined. "use list": in parts, it is not compiled once more for each small count of arguments.
// "use rare": never inlined. "use dense": the length of a sparse array is that of its dense part. "use sparse": it is the whole one,
// and `$at`, `$present` and stores reach the rest. Without either, reading the length makes the array dense.
// "use room": as in the program, a list that the heap has no room for throws.
// Each use of a rest parameter may be another list.
// A method of a collection whose first parameter is named `f` checks that it is callable.

/** What `this` of a built-in has to be: a constructor's instance, or a kind of types.ts. */
function receiverOf(proto, key) {
  const C = proto.constructor;
  if ([Map, Set, RegExp, ArrayBuffer, DataView].includes(C)) return C;
  if ([Number, Boolean, Symbol, BigInt].includes(C) || (C === String && (key === "valueOf" || key === "toString")))
    return C.name.toLowerCase();
  if (proto === String.prototype) return "%coercible";
  if (proto === Iterator.prototype && typeof key === "string") return "%object";
  if (C === Array && key !== "toString" && key !== "join" && key !== "slice" && key !== "push") return "%indexed";
  if (C.name === "TypedArray" && key !== "toString" && key !== Symbol.toStringTag) return "%typed";
}
/** The methods as they are before the program has run. */
const FIRST_METHODS = {};
for (const C of [Array, Map, Set, Object.getPrototypeOf(Int8Array)])
  FIRST_METHODS[C.name] = Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(C.prototype)).map(([key, d]) => [key, d.value]),
  );
const { reduce: LIST_REDUCE, map: LIST_MAP } = FIRST_METHODS.Array;
const { set: VIEW_SET, sort: VIEW_SORT, reverse: VIEW_REVERSE } = FIRST_METHODS.TypedArray;
const badReceiver = () => throwTypeError("Incompatible receiver");
function refusalOf(method) {
  try {
    method.call({});
  } catch ({ message }) {
    return message;
  }
}
function onWrapper(x, method, kind, ...args) {
  const value = primitiveIn(x);
  if (kind === "number" && typeof value !== kind)
    return throwTypeError(`thisNumberValue called on incompatible ${typeof x}`);
  if (value === undefined || typeof value !== kind) return throwTypeError($fold(refusalOf, method) ?? "Type error");
  return $call(method, value, ...args);
}
const toObject = x => ($nonnull(x), $is(x, "object") ? x : wrap(x));
function wrap(x) {
  "use rare";
  const wrapper = $create($prototypeOf(x));
  wrapper.$$primitive = x;
  if (typeof x === "string") {
    for (let i = 0; $seesCharacters() && i < x.length; i++)
      ($define(wrapper, i, x.charAt(i)), $attributes(wrapper, i, READ_ONLY | PERMANENT));
    $define(wrapper, "length", x.length);
    $attributes(wrapper, "length", UNLISTED | READ_ONLY | PERMANENT);
  }
  return wrapper;
}
/** What `new` does with these. */
const WRAPPERS = new Map([
  [Number, (...args) => wrap(Number(...args))],
  [Boolean, x => wrap(!!x)],
  [String, (...args) => wrap(args.length ? `${args[0]}` : "")],
]);
const primitiveIn = x =>
  $is(x, "object") && x.$$primitive !== undefined && $hasOwn(x, "$$primitive") ? x.$$primitive : undefined;
const refusalOfNothing = ({ name }) => `Array.prototype.${name} requires that |this| not be null or undefined`;
function notAnArray(x, method, _, ...args) {
  if (x == null) return throwTypeError($fold(refusalOfNothing, method) ?? "Type error");
  const generic = $fold(genericMethod, method);
  if (generic && $is(x, "object")) return generic(x, lengthOfAny(x), ...args);
  if ($fold(isConcat, method) && !$is(x, "host") && !$is(x, "shared")) return [].concat(toObject(x), ...args);
  if (typeof x === "string" && $fold(isReader, method)) return strayArrayMethod(x, method, _, ...args);
  return __mixed ? forward(method, x, ...args) : $unsupported("an array method on something else");
}
const takesSpread = (x, method) =>
  !$is(x, "host") &&
  !$is(x, "shared") &&
  ($fold(isConcat, method) || (!!$fold(genericMethod, method) && $is(x, "object")));
function spreadOnOther(x, method, args) {
  "use rare";
  return $fold(isConcat, method)
    ? [toObject(x)].concat(...args)
    : $fold(genericMethod, method)(x, lengthOfAny(x), ...args);
}
const toInteger = x => Math.trunc(x) || 0;
const lengthOfAny = o => $min($max(toInteger(o.length), 0), Number.MAX_SAFE_INTEGER);
const startIn = (length, n) => (n < 0 ? $max(length + n, 0) : $min(n, length));
/** Replaces `count` elements with `items`, and returns the new length. */
function replaceElements(o, length, start, count, items) {
  const growth = items.length - count;
  if (length + growth > Number.MAX_SAFE_INTEGER) throwTypeError("Cannot make an array longer than (2 ** 53) - 1");
  for (let n = 0; growth && n < length - start - count; n++) {
    const from = growth < 0 ? start + count + n : length - 1 - n;
    from in o ? (o[from + growth] = o[from]) : delete o[from + growth];
  }
  for (let n = 1; n <= -growth; n++) delete o[length - n];
  for (let n = 0; n < items.length; n++) o[start + n] = $at(items, n);
  return (o.length = length + growth);
}
/** The methods that programs borrow for lists of their own, step by step as specified. */
const GENERIC_METHODS = {
  __proto__: null,
  indexOf(o, length, item, from) {
    for (let i = length && startIn(length, toInteger(from)); i < length; i++) if (i in o && o[i] === item) return i;
    return -1;
  },
  forEach(o, length, visit, self) {
    $callable(visit);
    for (let i = 0; i < length; i++) if (i in o) $call(visit, self, o[i], i, o);
  },
  map(o, length, change, self) {
    const out = ($callable(change), arrayLength(length), []);
    for (let i = 0; i < length; i++) i in o ? $push(out, $call(change, self, o[i], i, o)) : appendHole(out);
    return out;
  },
  filter(o, length, test, self) {
    const out = ($callable(test), []);
    for (let i = 0, item; i < length; i++) if (i in o && $call(test, self, (item = o[i]), i, o)) $push(out, item);
    return out;
  },
  some(o, length, test, self) {
    for (let i = ($callable(test, "Array.prototype.some callback must be a function"), 0); i < length; i++)
      if (i in o && $call(test, self, o[i], i, o)) return true;
    return false;
  },
  every(o, length, test, self) {
    for (let i = ($callable(test, "Array.prototype.every callback must be a function"), 0); i < length; i++)
      if (i in o && !$call(test, self, o[i], i, o)) return false;
    return true;
  },
  find(o, length, test, self) {
    for (let i = ($callable(test, "Array.prototype.find callback must be a function"), 0), item; i < length; i++)
      if ($call(test, self, (item = o[i]), i, o)) return item;
  },
  includes(o, length, item, from) {
    for (let i = length && startIn(length, toInteger(from)); i < length; i++)
      if (sameValueZero(o[i], item)) return true;
    return false;
  },
  reduce(o, length, combine, ...initial) {
    let i = ($callable(combine, "Array.prototype.reduce callback must be a function"), 0);
    while (!initial.length && i < length && !(i in o)) i++;
    let sum = initial.length
      ? initial[0]
      : i < length
        ? o[i++]
        : throwTypeError("reduce of empty array with no initial value");
    for (; i < length; i++) if (i in o) sum = combine(sum, o[i], i, o);
    return sum;
  },
  pop(o, length) {
    const last = length ? o[length - 1] : undefined;
    return (replaceElements(o, length, length && length - 1, length && 1, []), last);
  },
  shift(o, length) {
    const first = length ? o[0] : undefined;
    return (replaceElements(o, length, 0, length && 1, []), first);
  },
  unshift: (o, length, ...items) => replaceElements(o, length, 0, 0, items),
  splice(o, length, ...args) {
    const start = startIn(length, toInteger(args[0]));
    const count = args.length === 1 ? length - start : $min($max(toInteger(args[1]), 0), length - start);
    const removed = (arrayLength(count), []);
    for (let i = start; i < start + count; i++) i in o ? $push(removed, o[i]) : appendHole(removed);
    return (replaceElements(o, length, start, count, tail(args, 2)), removed);
  },
};
const keepsLength = method => /^(sort|reverse|fill|copyWithin)$/.test(method.name);
const isForEach = method => method.name === "forEach";
const genericMethod = method => GENERIC_METHODS[method.name];
/** For a method that only inference sees arrive at another object, in all likelihood. The engine would expose that object. */
function strayArrayMethod(x, method, _, ...args) {
  "use rare";
  const generic = $fold(genericMethod, method);
  if (generic && $is(x, "object")) return generic(x, lengthOfAny(x), ...args);
  const [f] = args;
  const whole = typeof x === "string" && typeof f === "function" && f.length !== 1 && f.length !== 2 ? wrap(x) : x;
  if (typeof x === "string" && typeof f === "function" && $fold(isForEach, method)) {
    for (let i = 0; i < x.length; i++) $call(f, args[1], x[i], i, whole);
    return;
  }
  if (typeof x === "string" && !$fold(isConcat, method)) needList(x.length);
  const list = $fold(isConcat, method) ? [toObject(x)] : Array.prototype.slice.call(x);
  if ($fold(isWalker, method) && typeof f === "function")
    return $call(method, list, (_, i) => $call(f, args[1], x[i], i, whole));
  if ($fold(isReducer, method) && typeof f === "function")
    return $call(method, list, (sum, _, i) => f(sum, x[i], i, whole), ...tail(args, 1));
  const result = $call(method, list, ...args);
  if (!$fold(isMutator, method)) return result;
  for (let i = 0, n = $max(indexOf(x.length), list.length); i < n; i++) i in list ? (x[i] = list[i]) : delete x[i];
  if (!$fold(keepsLength, method)) x.length = list.length;
  return result === list ? x : result;
}
/** The arguments that a method of arrays converts, which may change the array. */
const POSITIONS = {
  __proto__: null,
  slice: [0, 1],
  splice: [0, 1],
  toSpliced: [0, 1],
  with: [0],
  flat: [0],
  fill: [1, 2],
  copyWithin: [0, 1, 2],
  indexOf: [1],
  lastIndexOf: [1],
  includes: [1],
};
const isReader = method => !isConcat(method) && !isMutator(method);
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
function unsupportedFunction(what) {
  return function () {
    "use factory";
    $unsupported(what);
  };
}
/** Of a view. `$position` goes as far. */
const MAX_BYTES = __maxBytes;
/** For a string. It may be 2 ** 31. */
const TOO_LONG = __tooLong;
const BEHIND_ALL_MATCHES = __maxText;
/** Of an ArrayBuffer. */
const MAX_BUFFER = 2 ** 32 - 1;
/** The ids of timers, and of what the engine is sent, start over behind this. */
const MAX_ID = __maxId;
const indexOf = x => $position(+x);
const farPosition = n => (n < 0 ? 0 - ($min(-n, 4294967295) >>> 0) : $min(n, 4294967295) >>> 0);
function relative(x, length, fallback) {
  if (x === undefined) return fallback;
  const n = length > __maxPosition ? farPosition(+x) : indexOf(x);
  return n < 0 ? $max(length + n, 0) : $min(n, length);
}

// Errors

for (const E of [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError]) {
  __native(E, function (message, options) {
    "use shared";
    "use no receiver";
    if (!(this instanceof E)) return new E(message, options);
    this.$$error = true;
    this.$$frames = $c_frames_capture(10);
    // One that is stored later is listed. See `flags_of` in object.h.
    this.$$lacks_message = message === undefined;
    this.$$lacks_cause = !($is(options, "object") && "cause" in options);
    if (message !== undefined && !this.$$lacks_message) this.message = `${message}`;
    if ($is(options, "object") && !this.$$lacks_cause) this.cause = options.cause;
  });
}
function framesOf(error, isReport) {
  const frames = error.$$frames;
  return typeof frames === "string" ? $c_frames_text(frames, isReport) : "";
}
Object.defineProperty(Error.prototype, "stack", {
  get() {
    $runtimeOnly();
    return __mixed ? Error.prototype.toString.call(this) + framesOf(this, 0) : $unsupported("error.stack");
  },
  // Only the build calls this. At run time the store is an ordinary one.
  set(value) {
    Object.defineProperty(this, "stack", { value, writable: true, configurable: true });
  },
});
implement(Error.prototype, {
  toString() {
    "use shared";
    const { name = "Error" } = objectOnly(this);
    const first = `${name}`;
    const { message = "" } = objectOnly(this);
    const second = `${message}`;
    return first && second ? `${first}: ${second}` : first + second;
  },
});
// How a message that ends in one of these quotes the source. See static_tier/wording.h.
const [QUOTES_ACCESS, QUOTES_CALLEE, QUOTES_CALLER, , , QUOTES_ITERABLE, QUOTES_CLASS, QUOTES_APPLIED, QUOTES_NOTHING] =
  "\x01\x02\x03\x04\x05\x06\x07\x08\x09";
const describeValue = x => (typeof x === "string" ? `"${x}"` : `${x}`);
const hasFrames = () => Object.getOwnPropertyDescriptor(Error, "stackTraceLimit")?.value > 0;
const quotesSource = () => $fold(hasFrames);
/** The compiler keeps all of its messages in one string. */
const newTypeError = (messages, from, to, value, className) =>
  errorAbout($c_str_slice(messages, from, to), value, className);
function errorAbout(form, value, className) {
  "use shared";
  const isInstance = className ? className !== "Symbol()" : $is(value, "object");
  return new TypeError(
    $c_word_error(form, form.charCodeAt(0) ? "" : className || describeValue(value), +isInstance, +quotesSource()),
  );
}
function throwTypeError(message) {
  "use shared";
  throw new TypeError(message);
}
/** A recursion's check of the stack may also be that for a timeout of node:vm, which passTimeout has to recognize. */
const newStackOverflow = isText =>
  __open && __mentions.limitsFromDisk && $c_host_may_stop()
    ? "Script execution was terminated"
    : new RangeError(isText ? "Out of memory" : "Maximum call stack size exceeded.");
function throwTooLong() {
  "use shared";
  "use rare";
  throw newStackOverflow(true);
}
/** What has more characters or bytes than this throws if the heap has no room for it. */
const HUGE = 2 ** 20;
function needRoom(bytes) {
  "use shared";
  "use rare";
  if (!$c_has_room(bytes < 2 ** 32 ? bytes >>> 0 : 256 * ($min(bytes / 256 + 1, 2 ** 31) >>> 0))) throwTooLong();
}
/** For those of a typed array, which need not be in the heap. */
function needRoomForBytes(bytes) {
  "use shared";
  "use rare";
  if (!$c_has_room_for_bytes(bytes >>> 0)) throwTooLong();
  if (__inParts && bytes > MAX_BYTES) hasHugeBytes = true;
}
/** For one view of them. */
function needBuffer(size) {
  "use shared";
  "use rare";
  size > MAX_BYTES ? throwTooLong() : needRoomForBytes(size);
}
let hasHugeBytes = false;
/** For what makes an array in one step. Where nothing could catch the error, the runtime ends the program. */
const needList = length => void (__catches && length > 2 ** 29 && throwTooLong());
/** For what gathers pieces for as long as its input likes. No piece is large enough to ask for room itself. */
const isHeapNearlyFull = () => $c_is_nearly_full();
/** The same for a list of such pieces, which may need so many bytes next. */
const canGrowTo = bytes => !isHeapNearlyFull() && bytes < 2 ** 32 && $c_has_room(bytes >>> 0);
/** For the same, if what holds the pieces may next need so many bytes. */
function needRoomToGrow(bytes) {
  "use shared";
  "use rare";
  isHeapNearlyFull() ? throwTooLong() : needRoom($min(bytes + $min(bytes / 4, 4 * HUGE) + HUGE, 2 ** 32 - 1));
}
/** For a list of so many small values that have just been made. It takes none of them, which would mix their types. */
const needRoomForNext = count => void ((count & 16383) === 16383 && needRoomToGrow(16 * count));
/** Appends a text that has just been made. */
function pushText(list, text) {
  needRoomForNext(list.length);
  $push(list, text);
}
/** A long sum of strings is only copied when it is read. */
const needRoomToRead = s => void (s.length > HUGE && !$c_str_can_be_flat(s) && throwTooLong());
function repeatFar(s, length) {
  "use shared";
  "use rare";
  if (length >= TOO_LONG || !$c_str_fits(length | 0, +$c_str_is_wide(s))) throwTooLong();
  return $c_str_repeat(s, length | 0);
}
function padFar(s, length, filler, atEnd) {
  "use rare";
  const unit = filler === undefined ? " " : `${filler}`;
  return unit ? ($c_str_pad(s, unit, $min(length, 2 ** 31) >>> 0, atEnd) ?? throwTooLong()) : s;
}
/** For a list that is about to be made, with elements as large as the engine's. While the heap can grow, it is just tried. */
function needRoomForList(count) {
  "use shared";
  "use rare";
  if ($c_exceeds_limit(count >>> 0)) throwTooLong();
}
function needRoomToDecode(bytes, from, to, encoding, isStandard = false) {
  "use shared";
  "use rare";
  const code = encodingOf(encoding);
  if ($c_bytes_text_fits(bytes, from, to, code)) return;
  // A closed program would have one more kind of error, wherever it decodes.
  if ((__open || __mentions.stringLimit) && !isStandard)
    if (to - from >= (code === 7 ? 2 ** 30 : code > 4 ? 3 * 2 ** 29 - 2 : 2 ** 31))
      throw withCode(new Error("Cannot create a string longer than 2147483647 characters"), "ERR_STRING_TOO_LONG");
  throwTooLong();
}
function fromUTF8(bytes, end) {
  if (bytes.length > HUGE && !$c_bytes_text_fits(bytes, 0, end, 0)) throwTooLong();
  return $c_bytes_text(bytes, 0, end, 1);
}
function latin1Of(bytes) {
  if (bytes.length > HUGE && !$c_str_fits(bytes.length, 0)) throwTooLong();
  return $c_bytes_text(bytes, 0, bytes.length, 0);
}
const utf8Of = s => (s.length > HUGE && !$c_str_utf8_fits(s) && throwTooLong(), $c_str_utf8(s));
const utf16Of = s => (s.length > HUGE && !$c_str_fits(2 * s.length, 0) && throwTooLong(), $c_str_utf16(s));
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
const storeLastPrototype = value =>
  void ($is(value, "object") && throwTypeError("Cannot set prototype of immutable prototype object"));
const throwFixedPrototype = () =>
  throwTypeError("Cannot replace the prototype of a constructor through a computed key. Build with --without closed");
function deleteFromPrimitive(_, key) {
  if (hasOwn(this, key)) throwPermanent();
}
function convertedLength(given) {
  const length = +given >>> 0;
  if (length !== +given) throw new RangeError("Invalid array length");
  return length;
}
const isFrozenList = list => !__open && $mayBeFrozen(list) && !!($attributes(list, undefined) & READ_ONLY);
/** A change to one that is not extensible may fail half way, so it goes step by step. */
const isClosedList = list => $mayBeFrozen(list) && !!($attributes(list, undefined) & 16);
// The shift undoes any widening of the range, with which this store would be a call of the function itself.
function storeLength(value) {
  if (isFrozenList(this)) throwReadOnly();
  this.length = convertedLength(value) >>> 0;
}
function refuseToFixElements(view) {
  if (!view.length) return;
  $freeze(view, 0);
  throwTypeError("Attempting to store non-configurable property on a typed array at index: 0");
}
const ignoreChange = () => {};
const sloppyThis = x => (x == null ? globalThis : toObject(x));
function storeLengthQuietly(value) {
  "use sloppy";
  if (!isFrozenList(this)) this.length = convertedLength(value) >>> 0;
}
function storeText(value, key) {
  this[key] = `${value}`;
}
function storeNumber(value, key) {
  // These keys are names, under which a value is kept as it is.
  if (key == null || typeof key === "boolean") this[`${key}`] = value;
  else this[key] = +value;
}
const throwNoConstructor = () => $refuse(undefined, "function is not a constructor" + QUOTES_CALLER);
const throwNeedsNewFor = name => throwTypeError(`Cannot call a class constructor ${name && `${name} `}without |new|`);
const refusers = Object.create(null);
/** Called by the compiler. */
const refuserOfCalls = message => (refusers[message] ??= () => throwTypeError(message));
const callers = Object.create(null);
const callerOf = C => (callers[C.name] ??= (...args) => C(...args));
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
      ? hostOnly(engine("error", textOnly(error.name), textOnly(error.message), framesOf(error, 0)))
      : "uncaught exception";
const reportable = error => (__mentions.uncaught ? error : $is(error, "object") ? copyOfError(error) : error);
let hasEntryFailed = false;
function rejectModule(promise, error) {
  if (engineLeads) engine("failTopLevel", reportable(error));
  else ((hasEntryFailed = true), rejectPromise(promise, error));
}
let attemptsToReport = 0;
/** Outside of parts, nothing is below to catch it. So the process ends at once, as in Node.js. */
function uncaught(error) {
  "use shared";
  // If it cannot cross, the error that says so comes here too. There may be no room for that one either.
  if (engineLeads && ++attemptsToReport > 2) ($c_host_text("refuse"), awaitEngine());
  if (engineLeads) engine("throw", reportable(error));
  (printUncaught(error), $c_sys_exit(1));
}
function printUncaught(error) {
  "use shared";
  const text = error instanceof Error ? error.message : error;
  const name = error instanceof Error && error.name;
  $c_sys_write(2, `${typeof name === "string" && name !== "Error" ? name : "error"}: `);
  $c_sys_write(
    2,
    `${typeof text === "string" ? text : "uncaught exception"}${error instanceof Error ? framesOf(error, 1) : ""}\n`,
  );
}

// Conversions

function callForPrimitive(o, key) {
  "use visible";
  if (key === "valueOf") {
    const method = o.valueOf;
    return typeof method === "function" ? $call(method, o) : o;
  }
  if (!__typesBodies) {
    const method = o.toString;
    return typeof method === "function" ? $call(method, o) : o;
  }
  // The `toString` of arrays has one instance for all. Among those are gifts, whose `join` may return anything.
  if (!$is(o, "array")) {
    const method = o.toString;
    return typeof method === "function" ? $call(method, o) : o;
  }
  const method = o.toString;
  if (method !== textOfArray) return typeof method === "function" ? $call(method, o) : o;
  const join = o.join;
  if (join === joinOfArray) return joinWithCommas(o);
  return typeof join === "function" ? $call(join, o) : taggedText(o);
}
function joinWithCommas(list) {
  "use shared";
  return $call(joinOfArray, list);
}
const toPrimitiveOrSymbol = (x, hint) => ($is(x, "object") ? convertObject(x, hint) : x);
function convertObject(x, hint) {
  "use visible";
  "use rare";
  const custom = x[Symbol.toPrimitive];

  const first =
    custom != null ? $call(custom, x, hint) : callForPrimitive(x, hint === "string" ? "toString" : "valueOf");
  if (!$is(first, "object")) return first;
  if (custom != null) return throwTypeError("Symbol.toPrimitive returned an object");
  const second = callForPrimitive(x, hint === "string" ? "valueOf" : "toString");
  return $is(second, "object") ? throwTypeError("No default value") : second;
}
function toKey(x, hint) {
  if (typeof x === "string") return x;
  const key = toPrimitiveOrSymbol(x, hint);
  return typeof key === "bigint" ? textOfBigInt(key, 10) : key;
}
function toPrimitive(x, hint) {
  if (typeof x === "number") return x;
  if (typeof x === "string") return x;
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
  return typeof x === "bigint" || typeof y === "bigint" ? compareBigInts("leq", x, y) : x == y;
}
const sameValueZero = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && a !== a && b !== b);

// Iteration. Built-in iterators have a protocol without result objects.

class Steps {
  next() {
    return this.$$step() ? { value: this.$$current(), done: false } : { value: undefined, done: true };
  }
  $$close() {
    closeSteps(this);
  }
  $$abandon() {
    if (__open) closeQuietly(this);
  }
}
const closeSteps = steps => {};
const tagged = (C, value) => Object.defineProperty(C.prototype, Symbol.toStringTag, { value, configurable: true });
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
/** For a timeout of node:vm, in each turn of a loop that may never end. */
function stopIfLate() {
  "use inline";
  if (__open && __mentions.vm && $c_host_stops_loop()) throw "Script execution was terminated";
}
class ProtocolSteps {
  constructor(iterator, ...known) {
    this.$$iterator = iterator;
    this.$$next = known.length ? known[0] : iterator.next;
    this.$$last = undefined;
  }
  $$step() {
    stopIfLate();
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
function throwNotIterable(x, refusal) {
  const what = $is(x, "object") ? "{}" : typeof x === "boolean" ? x : typeof x === "number" ? "number" : "value";
  throw errorAbout(refusal ?? `${what} is not iterable${QUOTES_ITERABLE}`, undefined, "");
}
function iterate(source, refusal) {
  if (!__open && $is(source, "host") && (kindOfHost(source) === HostKind.LIST || iteratesAsBytes(source)))
    return new HostSteps(source);
  const method = source[Symbol.iterator];
  const iterator = typeof method === "function" ? $call(method, source) : throwNotIterable(source, refusal);
  if (__mentions.forms && $is(iterator, "host")) return stepsOfHost(iterator);
  return iterator instanceof Steps ? iterator : new ProtocolSteps(iteratorResult(iterator));
}
const stepsFrom = iterator => (iterator instanceof Steps ? iterator : new ProtocolSteps(iteratorResult(iterator)));
class IndexSteps extends Steps {
  constructor(list, kind) {
    super();
    this.$$list = list;
    this.$$kind = kind;
    this.$$index = -1;
  }
  $$step() {
    "use sparse";
    const next = this.$$index + 1;
    const more = next < this.$$list.length;
    this.$$index = more ? next : $isSparse(this.$$list) ? 2 ** 32 : MAX_BYTES;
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
    if (this.$$run(mode, value)) return { value: $fromFrame(frame, "value"), done: false };
    const fresh = !this.$$done || mode === 1;
    this.$$done = true;
    return { value: fresh ? $fromFrame(frame, "result") : undefined, done: true };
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
    return $fromFrame(this.$$frame, "value");
  }
  $$close() {
    this.$$run(1) || (this.$$done = true);
  }
  $$abandon() {
    closeQuietly(this);
  }
}
Object.defineProperty(Generator.prototype, Symbol.toStringTag, { value: "Generator", configurable: true });
const newGenerator = frame => new Generator(frame);
function checkDelegated(mode, sent) {
  if (mode === 2 || (mode === 0 && sent !== undefined)) $unsupported("sending a value or an error through yield*");
}
const isFinishedGenerator = source => !$is(source, "host") && source instanceof Generator && source.$$done;
function delegatedResult(inner, wasDone) {
  if (inner instanceof Generator) return wasDone ? undefined : $fromFrame(inner.$$frame, "result");
  if (inner instanceof ProtocolSteps) return inner.$$current();
}
const isDynamicArray = list => __open && $isDynamic(list) && $is(list, "array");
/** Whether the runtime can copy from the one to the other, which is new or regular. */
const areDynamic = (out, list) => isDynamicArray(out) && $isDynamic(list);
function append(out, source) {
  "use room";
  if (typeof source === "string") needList(out.length + source.length);
  if ($isSparse(source)) SPARSE.limit(source);
  if ($is(source, "indexed") && !$isSparse(out))
    (needList(out.length + source.length), $reserve(out, out.length + source.length));
  if (!__open && $is(source, "array") && source.length > 8 && $c_array_append(out, source, 0, source.length))
    return out;
  for (const item of source) {
    // A match takes far more than its text.
    if (!__open && !$is(source, "host") && source instanceof MatchSteps) needRoomForNext(out.length);
    if (!$is(source, "indexed") && typeof source !== "string" && !$isSparse(out)) needList(out.length + 1);
    if (!$is(source, "indexed") && !$isSparse(out)) $reserve(out, out.length + 1);
    $push(out, item);
  }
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
  /** For an elision. The iterator of an array has read the element all the same. */
  $$pass() {
    if (!this.$$more) return;
    const steps = this.$$steps;
    this.$$more = false;
    if (!(this.$$more = steps.$$step()) || !__open) return;
    const list = steps.$$list;
    if (list && !$is(list, "typed") && !($is(list, "indexed") && $isRegular(list))) this.$$read();
  }
  $$abandon() {
    if (this.$$more) this.$$steps.$$abandon();
  }
  $$next() {
    if (!this.$$more) return;
    const steps = this.$$steps;
    this.$$more = false;
    if (!steps.$$step()) return;
    const value = steps.$$current();
    this.$$more = true;
    return value;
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
function takesTail(out, list, from) {
  "use room";
  "use rare";
  $reserve(out, list.length - from);
  return $c_array_append(out, list, from, list.length);
}
function tail(list, from) {
  "use room";
  if ($isSparse(list)) SPARSE.limit(list);
  const out = [];
  if (!__open && $is(list, "array") && list.length - from > 12 && takesTail(out, list, from)) return out;
  if (__open && $is(list, "indexed") && areDynamic(out, list))
    ($reserve(out, $max(list.length - from, 0)), $c_dyn_append(out, list, from, list.length, 0));
  else for (let i = from; i < list.length; i++) $push(out, $at(list, i));
  return out;
}
/** With undefined for each hole. */
function appendItems(out, list, from, to) {
  if (__open && areDynamic(out, list)) $c_dyn_append(out, list, from, to, 0);
  else for (let i = from; i < to; i++) $push(out, $at(list, i));
}

// Arrays

function arrayLength(n, message = "Array length must be a positive integer of safe magnitude.") {
  if (n !== n >>> 0) throw new RangeError(message);
  return n >>> 0;
}
function filled(count, value) {
  "use room";
  const length = typeof count === "number" ? arrayLength(count) : 1;
  const out = [];
  $reserve(out, length);
  for (let i = 0; i < length; i++) $push(out, value);
  return out;
}
const unclamped = (given, index) => (typeof given === "number" ? Math.trunc(given) || 0 : index);
/** For an array with a fixed layout that has elements in its side table. As in the engine, most of these try each position. */
const SPARSE = {
  length(list) {
    "use sparse";
    return list.length;
  },
  /** In front of what makes it dense. */
  limit(list) {
    "use sparse";
    if (list.length > 2 ** 27) throwTooLong();
  },
  copy(out, list, from, to) {
    "use sparse";
    "use rare";
    const at = out.length - from;
    if (to > from) out.length = arrayLength(at + to, "Invalid array length");
    for (let i = from; i < to; i++) if ($present(list, i)) out[(at + i) >>> 0] = $at(list, i);
    return out;
  },
  map(out, list, f, self) {
    "use sparse";
    "use rare";
    for (let i = 0, n = (out.length = list.length); i < n; i++)
      if ($present(list, i)) out[i] = $call(f, self, $at(list, i), i, list);
    return out;
  },
  spliced(out, list, start, count, items) {
    "use sparse";
    "use rare";
    const { length } = list;
    const from = start < 0 ? Math.max(length + start, 0) : Math.min(start, length);
    const end = Math.min(from + Math.max(count, 0), length);
    if (from + length - end > 2 ** 27) throwTooLong();
    for (let i = 0; i < from; i++) $push(out, list[i]);
    for (let i = 0; i < items.length; i++) $push(out, $at(items, i));
    for (let i = end; i < length; i++) $push(out, list[i >>> 0]);
  },
  toBytes(out, list) {
    "use sparse";
    "use rare";
    for (let i = 0; i < out.length; i++) if ($present(list, i)) out[i] = +$at(list, i);
    return out;
  },
  /** For one that is too long for `out`, unless `f` throws or shortens it. */
  items(out, list, f) {
    "use sparse";
    "use rare";
    for (const item of list) {
      if (out.length >= 2 ** 27) throwTooLong();
      $push(out, f === undefined ? item : f(item, out.length));
    }
  },
  pop(list) {
    "use sparse";
    "use rare";
    const length = $max(list.length - 1, 0);
    const last = list[length];
    return ((list.length = length), last);
  },
  /** Replaces `count` elements, and returns the first of those. */
  replace(list, start, count, items) {
    "use sparse";
    "use rare";
    const [{ length }, first, added] = [list, list[start], items ? items.length : 0];
    const total = arrayLength(length + added - count, "Invalid array length");
    const [places, rest] = SPARSE.cut(list, start, start + count);
    for (let n = 0; items && n < items.length; n++) list[(start + n) >>> 0] = $at(items, n);
    for (let n = 0; n < rest.length; n++) list[($at(places, n) + added - count) >>> 0] = $at(rest, n);
    return ((list.length = total), first);
  },
  reverse(list) {
    "use sparse";
    "use rare";
    const { length } = list;
    const [places, items] = SPARSE.cut(list, 0, 0);
    for (let n = items.length - 1; n >= 0; n--) list[(length - 1 - $at(places, n)) >>> 0] = $at(items, n);
    return ((list.length = length), list);
  },

  clear(list, from, to) {
    "use sparse";
    "use rare";
    if (from && list.length === to && !(__mentions.closing && isClosedList(list)))
      ((list.length = from >>> 0), (list.length = to));
    else for (let i = from; i < to; i++) if ($present(list, i)) delete list[i];
  },
  /** Shortens the array, and returns the positions and the elements that it had from `from` on. */
  cut(list, length, from) {
    "use sparse";
    const [places, items] = [[], []];
    for (let i = from; i < list.length; i++) if ($present(list, i)) ($push(places, i), $push(items, $at(list, i)));
    list.length = length >>> 0;
    return [places, items];
  },
};
function copyRange(out, list, from, to) {
  "use room";
  if ($isSparse(list) || $isSparse(out)) return SPARSE.copy(out, list, from, to);
  if (to > from) $reserve(out, out.length + to - from);
  if (__open && $is(list, "indexed") && areDynamic(out, list)) return ($c_dyn_append(out, list, from, to, 1), out);
  if (to - from > 8 && $c_array_append(out, list, from, to)) return out;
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
  $rotate(list, at, length);
}
const isLess = order => (typeof order === "boolean" ? !order : +order < 0);
/** The list only changes once all comparisons are done, since one may throw or look at it. */
function sortList(list, compare) {
  "use room";
  "use sparse";
  const length = list.length;
  if (length < 2) return list;
  if ($direction(compare) && length > HUGE && $is(list, "array") && !$isSparse(list) && !isClosedList(list))
    if (!(isDynamicArray(list) && $state(list)) && $c_sort_by_difference(list, $direction(compare))) return list;
  if ($is(list, "typed") && length > 2 ** 28 && compare !== undefined) return sortLongView(list, compare);
  const from = [];
  const isSparse = $isSparse(list);
  if (!isSparse) $reserve(from, length);
  let absent = 0;
  let holes = 0;
  for (let i = 0; i < length; i++) {
    if (isSparse && !$present(list, i)) continue;
    const item = $at(list, i);
    item !== undefined ? $push(from, item) : $present(list, i) ? absent++ : holes++;
  }
  const count = from.length;
  const direction = __inParts && $isDynamic(compare) ? $c_dyn_direction(compare) : $direction(compare);
  const order =
    compare === undefined
      ? orderOfTexts(from)
      : direction && count > 128 && $c_sort_by_difference(from, direction)
        ? undefined
        : mergeSort(from, compare, !$is(list, "typed"));

  if (__mentions.detaches && $is(list, "typed") && !list.length) return list;
  const isOdd =
    $isSparse(list) ||
    (__open && isDynamicArray(list) && (!$isRegular(list) || (holes > 0 && !!($state(list) & CLOSED))));
  if (isOdd) for (let i = 0; i < count; i++) list[i] = $at(from, order ? $at(order, i) : i);
  else
    for (let i = 0; i < count; i++) {
      const item = $at(from, order ? $at(order, i) : i);
      $is(list, "typed") || i < list.length ? $put(list, i, item) : $push(list, item);
    }
  if (absent && !isOdd && !holes && list.length === length)
    for (let i = count; i < list.length; i++) $put(list, i, undefined);
  else
    for (let i = count; absent && i < count + absent; i++)
      isOdd ? (list[i] = undefined) : i < list.length ? $put(list, i, undefined) : $push(list, undefined);
  if (isSparse) SPARSE.clear(list, count + absent, length);
  while (holes) delete list[length - holes--];
  return list;
}
/** No list has room for twice its elements. */
function sortLongView(view, compare) {
  "use rare";
  const { length } = view;
  const [all, left] = [viewLike(view, length), viewLike(view, length)];
  $c_typed_move(all, 0, view, 0, length, view.$$size);
  for (let width = 1; width < length; width = $min(2 * width, length) >>> 0)
    for (let start = 0, end = 0; start + width < length; start = end) {
      let right = (start + width) >>> 0;
      end = $min(right + width, length) >>> 0;
      if ((stopIfLate(), !isLess(compare($item(all, right), $item(all, right - 1))))) continue;
      $c_typed_move(left, 0, all, start, width, view.$$size);
      for (let i = 0, to = start; i < width && to < end; to++)
        all[to] = +(right < end && isLess(compare($item(all, right), $item(left, i))) ? all[right++] : left[i++]);
    }
  return ($c_typed_move(view, 0, all, 0, view.length, view.$$size), view);
}
function orderOfTexts(list) {
  if (list.length > HUGE / 8) needRoom(4 * list.length);
  const order = $typed("Int32Array", list.length);
  // What comes last needs more than the list of texts.
  if (list.length > HUGE / 16) needRoom(16 * list.length);
  if ($holdsStrings(list)) return ($c_text_order(order, list), order);
  const texts = [];
  $reserve(texts, list.length);
  for (let i = 0; i < list.length; i++) pushText(texts, `${$at(list, i)}`);
  if (texts.length > HUGE / 8) needRoomToGrow(32 * texts.length);
  return ($c_text_order(order, texts), order);
}
// Powersort, with the comparisons of JavaScriptCore in their order. So a comparator that answers NaN or at random gives the same result.

/** It may leave more elements behind the sorted ones. */
function mergeSort(list, compare, gallops) {
  "use room";
  const count = list.length;
  // The start and the power of each run that waits.
  const waiting = [];
  let patience = 7;
  for (let start = 0, end = 0; start < count;) {
    const next = end < count ? sortRun(list, compare, end, count) : count;
    if (!end && next === count) return;
    if (!end && count > HUGE / 16) $reserve(list, 2 * count);
    // The left run of a merge trades places with these, so nothing gets a second owner.
    if (!end) for (let i = 0; i < count; i++) $push(list, $at(list, 0));
    const power =
      end < count ? $c_num_clz((((start + end) * 2 ** 30) / count) ^ (((end + next) * 2 ** 30) / count)) : -1;
    while (waiting.length && $at(waiting, waiting.length - 1) > power) {
      const middle = start;
      start = ($pop(waiting), $pop(waiting));
      patience = mergeRuns(list, compare, start, middle, end, gallops, patience) | 0;
    }
    if (end) ($push(waiting, start), $push(waiting, power));
    start = end;
    end = next | 0;
  }
}
/** Returns its end. */
function sortRun(list, compare, start, count) {
  let i = start + 1;
  if (count >= 8 && i < count) {
    const descends = isLess(compare($at(list, i), $at(list, start)));
    for (i++; i < count && isLess(compare($at(list, i), $at(list, i - 1))) === descends;) i++;
    if (descends) reverseRange(list, start, i);
  }
  for (const end = i - start > 8 ? 0 : $min(start + 64, count); i < end; i++) {
    let low = start;
    for (let high = i; low < high;) {
      const middle = (low + high) >> 1;
      isLess(compare($at(list, i), $at(list, middle))) ? (high = middle) : (low = middle + 1);
    }
    if (low < i) $sink(list, low, i);
  }
  while (i < count && !isLess(compare($at(list, i), $at(list, i - 1)))) i++;
  return i;
}
/** Where the element at `key` belongs in the other run. */
function gallop(list, compare, key, isFromLeft, from, to, backwards) {
  "use rare";
  let low = from;
  for (let high = to, step = 0; low < high;) {
    const leaps = step >= 0 && step < to - from;
    const at = !leaps ? (low + high) >> 1 : backwards ? to - 1 - step : from + step;
    const isBefore = isLess(compare($at(list, isFromLeft ? at : key), $at(list, isFromLeft ? key : at))) === isFromLeft;
    isBefore ? (low = (at + 1) | 0) : (high = at | 0);
    step = leaps && isBefore !== backwards ? (step << 1) | 1 : -1;
  }
  return low;
}
/** It gallops once a run has won `patience` times in a row, and returns that for the next merge. */
function mergeRuns(list, compare, to, right, end, gallops, patience) {
  for (let side = 0; gallops && side < 2; side++) {
    const at = gallop(list, compare, right - side, !!side, side ? right : to, side ? end : right, !!side);
    if (at === right) return patience;
    side ? (end = at) : (to = at);
  }
  let left = list.length >> 1;
  const stop = (left + right - to) | 0;
  for (let i = 0; left + i < stop; i++) $swap(list, to + i, left + i);
  for (let leftWins = 0, rightWins = 0; left < stop && right < end;) {
    // A branch would be mispredicted half of the time.
    const won = 0 - +isLess(compare($at(list, right), $at(list, left)));
    $swap(list, to, (right & won) | (left & ~won));
    ((to = (to + 1) | 0), (right = (right - won) | 0), (left = (left - ~won) | 0));
    ((rightWins = (rightWins + 1) & won), (leftWins = (leftWins + 1) & ~won));
    if (!gallops || leftWins + rightWins < patience) continue;
    for (let inRight = false; left < stop && right < end; inRight = !inRight) {
      const from = (inRight ? right : left) | 0;
      const at = gallop(list, compare, inRight ? left : right, inRight, from, inRight ? end : stop, false);
      for (let i = from; i < at; i++) $swap(list, to++, i);
      $swap(list, to++, inRight ? left++ : right++);
      inRight ? (right = at) : ((left = at), (leftWins = at - from));
      if (!inRight || left === stop || right === end) continue;
      const pays = leftWins >= 7 || at - from >= 7;
      patience = pays ? $max(patience - 1, 1) : patience + 1;
      if (!pays) break;
    }
    leftWins = rightWins = 0;
  }
  while (left < stop) $swap(list, to++, left++);
  return patience;
}
/** -2 if that takes a loop. */
const findInteger = (list, x) =>
  typeof x === "number" && (x | 0) === x && !$isSparse(list) && list.length > 16
    ? $c_array_find_integer(list, x | 0)
    : -2;
/** Whether `findBits` will do for a search with `===`. */
const findsBits = (list, item) =>
  $is(list, "typed") ||
  (__open &&
    isDynamicArray(list) &&
    list.length > 32 &&
    (typeof item === "number" ? !!item : $isDynamic(item) && $is(item, "object")));
function findBits(list, item, from, step) {
  if ($is(list, "typed")) return typeof item === "number" ? $c_typed_find(list, list.$$format, item, from, step) : -1;
  if (!__open || !$isDynamic(list)) return -1;
  if (typeof item === "number") return $c_dyn_find(list, item, from, step);
  return $isDynamic(item) ? $c_dyn_find(list, item, from, step) : -1;
}
/** A copy of an array of the engine. */
const local = (x, wanted) => ($is(x, "host") && wanted && isArray(x) ? arrayFrom(x) : x);
const spreadable = local;
function flattenInto(out, list, depth) {
  "use room";
  "use sparse";
  stopIfLate();
  for (let i = 0, n = list.length; i < n; i++) {
    if (!$has(list, i)) continue;
    const item = spreadable($item(list, i), depth > 0);
    depth > 0 && $is(item, "array") ? flattenInto(out, item, depth - 1) : (needList(out.length + 1), $push(out, item));
  }
  return out;
}
function concatItem(out, item) {
  "use sparse";
  if (__mentions.spreadable && $is(item, "object") && item[Symbol.isConcatSpreadable] !== undefined)
    $unsupported("Symbol.isConcatSpreadable");
  addListOrItem(out, item);
}
function addListOrItem(out, item) {
  "use room";
  "use sparse";
  "use inline";
  if (__inParts && $is(item, "array") && !$isSparse(item) && !$isSparse(out)) needList(out.length + item.length);
  $is(item, "array") ? copyRange(out, item, 0, item.length) : $push(out, item);
}
const spreadsByIndex = () => true;
function listOf(x) {
  const out = [];
  const length = indexOf(objectOnly(x).length);
  if (length > 2 ** 27) throw newStackOverflow();
  for (let i = 0; i < length; i++) $push(out, x[i]);
  return out;
}
const NOT_A_METHOD =
  ".from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function";
function checkFrom(name, source, f) {
  if (f !== undefined && typeof f !== "function")
    throwTypeError(`${name}.from requires that the second argument, when provided, be a function`);
  if (source == null) throwTypeError(`${name}.from requires an array-like object - not null or undefined`);
}
const withReceiver = (f, self) => f && ((item, i) => $call(f, self, item, i));
function arrayFrom(source, f) {
  "use room";
  "use visible";
  if (f !== undefined) $callable(f);
  if (__open && isProxy(source)) return listOnly(listFrom($any(Array), $any(source), $any(f), undefined));
  const out = [];
  const method = kindOfHost(source) === HostKind.LIST ? Array.prototype.values : source[Symbol.iterator];
  if (method != null && typeof method !== "function") throwTypeError(`Array${NOT_A_METHOD}`);
  if (method != null) {
    if ($is(source, "typed") || typeof source === "string") needList(source.length);
    if ($isSparse(source) && SPARSE.length(source) > 2 ** 28) SPARSE.items(out, source, f);
    else if ($is(source, "indexed") || $is(source, "host"))
      for (const item of source) $push(out, f === undefined ? item : f(item, out.length));
    else
      for (const steps = stepsFrom($call(method, source)); steps.$$step();) {
        const item = steps.$$current();
        try {
          if ((out.length & 16383) === 16383 && steps instanceof MatchSteps) needRoomForNext(out.length);
          $push(out, f === undefined ? item : f(item, out.length));
        } catch (error) {
          throw (steps.$$abandon(), error);
        }
      }
  } else {
    const length = indexOf(source.length);
    if (length >= 2 ** 29) refuseLength(0, "");
    if (length > HUGE) needRoomForList(length);
    const blank = __open && source.$$blank;
    for (let i = 0; i < length; i++) {
      const item = blank && $isRegular(blank) ? undefined : source[i];
      $push(out, f === undefined ? item : f(item, i));
    }
  }
  return out;
}
__native(Array, function (...items) {
  "use room";
  "use factory";
  const length = items[0];
  if (items.length !== 1 || typeof length !== "number") return items;
  const out = [];
  if (length > 2 ** 17) $c_array_expect(length >>> 0);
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
    checkFrom("Array", source, f);
    return arrayFrom(source, self === undefined ? f : withReceiver(f, self));
  },
});
/** The addresses of the arrays that are converting an element. One that is reached again from there is empty. */
const joining = [];
function isJoining(address) {
  "use shared";
  return joining.length > 64 ? isJoiningDeeply(address) : joining.includes(address);
}
/** Where each address has last been added behind the first ones. */
const joinedAt = new Map();
function isJoiningDeeply(address) {
  "use shared";
  "use rare";
  // Bun's stack ends much sooner.
  if (joining.length > 20000) throw newStackOverflow(false);
  for (let n = 0; n <= 64; n++) if (joining[n] === address) return true;
  if (joining[joinedAt.get(address) ?? 0] === address) return true;
  if (joinedAt.size > 2 * joining.length) {
    joinedAt.clear();
    for (let n = 65; n < joining.length; n++) joinedAt.set($at(joining, n), n);
  }
  return (joinedAt.set(address, joining.length), false);
}
function nestedText(outer, inner) {
  stopIfLate();
  $push(joining, $c_address_of(outer));
  try {
    return `${inner}`;
  } finally {
    $pop(joining);
  }
}
const TypedArray = Object.getPrototypeOf(Int8Array);
for (const proto of [Array.prototype, TypedArray.prototype]) {
  implement(proto, {
    at(index) {
      "use sparse";
      const { length } = this;
      const n = $isSparse(this) ? farPosition(+index) : indexOf(index);
      const i = n < 0 ? n + length : n;
      if (i >= 0 && i < length) return this[i];
    },
    forEach(f, self) {
      "use sparse";
      for (let i = 0, n = this.length; i < n; i++) if ($has(this, i)) $call(f, self, $item(this, i), i, this);
    },
    some(f, self) {
      "use sparse";
      for (let i = 0, n = this.length; i < n; i++)
        if ($has(this, i) && $call(f, self, $item(this, i), i, this)) return true;
      return false;
    },
    every(f, self) {
      "use sparse";
      for (let i = 0, n = this.length; i < n; i++)
        if ($has(this, i) && !$call(f, self, $item(this, i), i, this)) return false;
      return true;
    },
    find(f, self) {
      "use sparse";
      for (let i = 0, n = this.length; i < n; i++) {
        const item = this[i];
        if ($call(f, self, item, i, this)) return item;
      }
    },
    findIndex(f, self) {
      "use sparse";
      for (let i = 0, n = this.length; i < n; i++) if ($call(f, self, this[i], i, this)) return i;
      return -1;
    },
    reduce(f, ...initial) {
      "use sparse";
      const n = this.length;
      let i = 0;
      if (!initial.length) while (i < n && !$present(this, i)) i++;
      let sum = initial.length
        ? initial[0]
        : i < n
          ? $at(this, i++)
          : throwTypeError(
              `${$is(this, "typed") ? "TypedArray.prototype." : ""}reduce of empty array with no initial value`,
            );
      for (; i < n; i++) if ($has(this, i)) sum = f(sum, $item(this, i), i, this);
      return sum;
    },
    indexOf(item, from) {
      "use sparse";
      if (
        from === undefined &&
        $is(item, "object") &&
        !$is(item, "host") &&
        !$is(item, "shared") &&
        $holdsReferences(this) &&
        !$isSparse(this)
      )
        return this.length ? $c_array_find(this, item) : -1;
      const found = from === undefined ? findInteger(this, item) : -2;
      if (found > -2) return found;
      let i = this.length && relative(from, this.length, 0);
      if ((__open || $is(this, "typed")) && findsBits(this, item))
        return item === item ? findBits(this, item, i, 1) : -1;
      for (; i < this.length; i++) if ($at(this, i) === item && $present(this, i)) return i;
      return -1;
    },
    includes(item, from) {
      "use sparse";
      const { length } = this;
      const found = from === undefined ? findInteger(this, item) : -2;
      if (found > -2) return found >= 0;
      let i = length && relative(from, length, 0);
      if ((__open || $is(this, "typed")) && item !== undefined && findsBits(this, item))
        return findBits(this, item, i, 1) >= 0;
      for (; i < this.length; i++) if (sameValueZero($at(this, i), item)) return true;
      return item === undefined && i < length;
    },
    join(separator) {
      "use sparse";
      const { length } = this;
      const between = separator === undefined ? "," : `${separator}`;
      if ($holdsStrings(this) && !$is(separator, "object")) return $c_str_join(this, between) ?? throwTooLong();
      // As in "new Array(n).join(s)".
      if ($is(this, "array") && !$isSparse(this) && length > 2 && this.length === length && $at(this, 0) == null) {
        let empty = 1;
        while (empty < length && $at(this, empty) == null) empty++;
        if (empty === length) return repeatFar(between, (length - 1) * between.length);
      }
      const start = $c_text_begin();
      let at = start;
      try {
        for (let i = 0, n = $is(this, "array") && $isSparse(this) ? this.length : indexOf(length); i < n; i++) {
          if (i) at = $c_text_add(at, between);
          const item = this[i];
          if (!$is(item, "object")) at = item == null ? at : $c_text_add(at, `${item}`);
          else if (joining.length && isJoining($c_address_of(this))) return "";
          else at = $c_text_add(at, nestedText(this, item));
        }
        return $c_text_end(start, at) ?? throwTooLong();
      } finally {
        $c_text_reset(start);
      }
    },
    toString() {
      "use shared";
      return (__open && ($is(this, "array") || $is(this, "typed"))) || typeof this.join === "function"
        ? this.join()
        : taggedText(this);
    },
    fill(given, from, to) {
      "use sparse";
      const value = $is(this, "typed") ? +given : given;
      const start = relative(from, this.length, 0);
      const end = $min(relative(to, this.length, this.length), this.length);
      if ((__open || __mentions.byteStreams) && $is(this, "typed") && !end) checkAttached(this);
      // The earlier call makes up for the checks of a view that may be detached.
      const fewest = (__open ? __mentions.detaches && !__inParts : __mentions.byteStreams) ? 16 : 65;
      if ($is(this, "typed") && end - start >= fewest)
        ($put(this, start, value), $c_typed_repeat(this, start, end, this.$$size));
      else if (__open && isDynamicArray(this)) $c_dyn_fill(this, value, start, end);
      else if ($isSparse(this)) for (let i = start; i < end; i++) this[i] = value;
      else for (let i = start; i < end; i++) $put(this, i, value);
      return this;
    },
    reverse() {
      if ($isSparse(this)) return SPARSE.reverse(this);
      if ($is(this, "typed")) $c_typed_reverse(this, this.$$size);
      else __open && isDynamicArray(this) ? $c_dyn_reverse(this) : reverseRange(this, 0, this.length);
      return this;
    },
    sort(compare) {
      "use sparse";
      if (compare !== undefined && typeof compare !== "function")
        throwTypeError(
          `${$is(this, "typed") ? "Typed" : ""}Array.prototype.sort requires the comparator argument to be a function or undefined`,
        );
      if ((__open || __mentions.byteStreams) && $is(this, "typed")) checkAttached(this);
      if (this.length < 2) return this;
      return $is(this, "typed") && compare === undefined && (__open || proto !== Array.prototype)
        ? ($c_typed_sort(this, this.$$format), this)
        : sortList(this, compare);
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
    "use room";
    "use sparse";
    if (!$is(this, "indexed")) {
      if (!$is(this, "object") && typeof this !== "string") return ($nonnull(this), items.length);
      let length = $max(indexOf(this.length), 0);
      for (const item of items) this[length++] = item;
      return (this.length = length);
    }
    items.length === 1
      ? $push(this, items[0])
      : !__open && !items.length && $mayBeFrozen(this) && isFrozenList(this)
        ? throwReadOnly()
        : append(this, items);
    return this.length;
  },
  pop() {
    if ($isSparse(this)) return SPARSE.pop(this);
    if (this.length) return $pop(this);
    if (!__open) $changes(this, 0);
  },
  shift() {
    if (!__open && __mentions.closing && isClosedList(this)) return GENERIC_METHODS.shift(this, this.length);
    if ($isSparse(this)) return SPARSE.replace(this, 0, 1);
    if (this.length) return $shift(this);
    if (!__open) $changes(this, 0);
  },
  unshift(...items) {
    "use sparse";
    if (!__open && __mentions.closing && isClosedList(this)) return replaceElements(this, this.length, 0, 0, items);
    $isSparse(this) ? SPARSE.replace(this, 0, 0, items) : insertAt(this, 0, items);
    return this.length;
  },
  slice(from, to) {
    "use sparse";
    if ($is(this, "indexed")) {
      const { length } = this;
      const start = relative(from, length, 0);
      const end = relative(to, length, length);
      const part = [];
      if (__open || !($is(from, "object") || $is(to, "object")) || end <= this.length)
        return copyRange(part, this, start, end);
      // A conversion has shortened the array.
      copyRange(part, this, start, this.length);
      if (end > start && !$stays(this, end - 1)) part.length = (end - start) >>> 0;
      return part;
    }
    const out = [];
    const length = $max(indexOf(this.length), 0);
    for (let i = relative(from, length, 0), n = relative(to, length, length); i < n; i++)
      stillHas(this, i) ? $push(out, this[i]) : appendHole(out);
    return out;
  },
  splice(start, count, ...items) {
    "use sparse";
    const first = $isSparse(this) ? farPosition(+start) : indexOf(start);
    const wanted = $isSparse(this) ? farPosition(+count) : indexOf(count);
    const length = this.length;
    const from = relative(first, length, 0);
    const n = arguments.length === 1 ? length - from : $min($max(wanted, 0), length - from);
    const removed = copyRange([], this, from, from + n);
    if (!__open && __mentions.closing && isClosedList(this))
      return (replaceElements(this, length, from, n, items), removed);
    if ($isSparse(this)) return (SPARSE.replace(this, from, n, items), removed);
    if (n === items.length) {
      for (let i = 0; i < items.length; i++) $put(this, from + i, $at(items, i));
      if (!__open) $changes(this, 0);
      return removed;
    }
    if (n) $rotate(this, from, from + n);
    $truncate(this, length - n);
    if (items.length) insertAt(this, from, items);
    return removed;
  },
  concat(...items) {
    "use sparse";
    const out = [];
    $is(this, "array") ? copyRange(out, this, 0, this.length) : $push(out, this);
    for (const item of items) concatItem(out, local(item, true));
    return out;
  },
  map(f, self) {
    "use room";
    const out = [];
    if ($isSparse(this)) return SPARSE.map(out, this, f, self);
    $reserve(out, this.length);
    for (let i = 0, n = this.length; i < n; i++)
      ($is(this, "dense") ? $stays(this, i) : $has(this, i))
        ? $push(out, $call(f, self, $item(this, i), i, this))
        : appendHole(out);
    return out;
  },
  filter(f, self) {
    "use room";
    "use sparse";
    const out = [];
    for (let i = 0, n = this.length; i < n; i++) {
      if (!$has(this, i)) continue;
      const item = $item(this, i);
      if ($call(f, self, item, i, this)) $push(out, item);
    }
    return out;
  },
  flat(depth) {
    return flattenInto([], this, depth === undefined ? 1 : indexOf(depth));
  },
  flatMap(f, self) {
    "use room";
    "use sparse";
    const out = [];
    for (let i = 0, n = this.length; i < n; i++) {
      if (!$has(this, i)) continue;
      const item = spreadable($call(f, self, $item(this, i), i, this), true);
      $is(item, "array") ? flattenInto(out, item, 0) : $push(out, item);
    }
    return out;
  },
  toSorted(compare) {
    if (compare !== undefined && typeof compare !== "function")
      throwTypeError("Array.prototype.toSorted requires the comparator argument to be a function or undefined");
    return sortList(tail(this, 0), compare);
  },
  with(index, value) {
    const [out, n] = [tail(this, 0), indexOf(index)];
    if (n >= out.length || n < -out.length) throw new RangeError("Array index out of range");
    return ($put(out, n < 0 ? n + out.length : n, value), out);
  },
  toSpliced(start, count, ...items) {
    "use room";
    const [first, wanted] = [indexOf(start), indexOf(count)];
    const out = [];
    if ($isSparse(this))
      return (
        SPARSE.spliced(
          out,
          this,
          unclamped(start, first),
          arguments.length === 1 ? Infinity : unclamped(count, wanted),
          items,
        ),
        out
      );
    const { length } = this;
    const from = relative(first, length, 0);
    const end = arguments.length === 1 ? length : $min(from + $max(wanted, 0), length);
    $reserve(out, from + items.length + $max(length - end, 0));
    appendItems(out, this, 0, from);
    for (let i = 0; i < items.length; i++) $push(out, $at(items, i));
    return (appendItems(out, this, end, length), out);
  },
  toReversed() {
    const out = tail(this, 0);
    return __open && isDynamicArray(out) ? ($c_dyn_reverse(out), out) : reverseRange(out, 0, out.length);
  },
});
/** For a length that the static heap cannot have. */
const unusualView = (C, length) =>
  __open && __readsBytes && C === Buffer ? hostOnly(engine("new", C, length)) : refuseLength(length, "length");
function refuseLength(n, what) {
  "use shared";
  "use rare";
  throw new RangeError(
    n < 0
      ? `${what} cannot be negative`
      : n > Number.MAX_SAFE_INTEGER
        ? `${what} larger than (2 ** 53) - 1`
        : "Out of memory",
  );
}
/** In the order of elements.h. */
const FORMATS = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" ");
/** A new typed array of the same kind. */
const viewLike = (view, count) =>
  __open
    ? (count > HUGE / 8 && needRoomForBytes(count * viewOnly(view).$$size), $c_dyn_view_like(viewOnly(view), count))
    : view instanceof Buffer
      ? $typed("Buffer", count)
      : new view.constructor(count);
for (const [format, Typed] of FORMATS.map(name => globalThis[`${name}Array`]).entries()) {
  Object.defineProperty(Typed.prototype, "$$format", { value: format });
  const [name, size, limit] = [
    Typed.name,
    Typed.BYTES_PER_ELEMENT,
    Math.max(
      Math.min(2 ** 29, Math.floor((__inParts ? 2 ** 31 : MAX_BUFFER) / Typed.BYTES_PER_ELEMENT)),
      MAX_BYTES / Typed.BYTES_PER_ELEMENT,
    ),
  ];
  Object.defineProperty(Typed.prototype, "$$size", { value: Typed.BYTES_PER_ELEMENT });
  __native(Typed, function (source, offset, length) {
    "use factory";
    "use new";
    if (
      source instanceof ArrayBuffer ||
      (__open && (isSharedBuffer(source) || ($is(source, "plain") && $hasOwn(source, "$$bytes"))))
    )
      return viewOfBuffer($typed(name, 0), source, offset, length);
    if (!$is(source, "object")) {
      const count = Math.trunc(source) || 0;
      if ($fold(isTooLarge, count, limit))
        return __open ? engine("new", Typed, count) : $unsupported("a typed array this long");
      if (count > HUGE / 8 && count <= limit) needRoomForBytes(count * size);
      return count >= 0 && count <= limit ? $typed(name, count >>> 0) : unusualView(Typed, count);
    }
    const items = $is(source, "typed") || ($is(source, "list") && spreadsByIndex(source)) ? source : arrayFrom(source);
    if ($isSparse(items) && SPARSE.length(items) >= 2 ** 29) refuseLength(0, "");
    const count = $is(items, "indexed") ? items.length : 0;
    if (size > 1 && count > limit) return __inParts ? engine("new", Typed, items) : refuseLength(0, "");
    if (count > HUGE / 8) needRoomForBytes(count * size);
    const out = $typed(name, count);
    __open && $is(items, "list") ? convertItems(out, items) : $call(VIEW_SET, out, items);
    return out;
  });
}
function convertItems(view, items) {
  for (let i = __open && isDynamicArray(items) ? $c_dyn_copy_numbers(view, 0, items) : 0; i < items.length; i++) {
    const item = $at(items, i);
    // Its conversion may change the list.
    if ($is(item, "object")) return convertCopy(view, items, i);
    view[i] = +item;
  }
}
function throwOutOfRange() {
  throw new RangeError("Range consisting of offset and length are out of bounds");
}
function setItems(view, at, source) {
  const length = at < 0 ? 0 : $max(indexOf(source.length), 0);
  if (at < 0 || at + length > view.length) throwOutOfRange();
  for (let i = 0; i < length; i++) view[at + i] = +source[i];
}
function throwNoRoom(view) {
  "use shared";
  "use rare";
  (checkAttached(view), throwOutOfRange());
}
function convertCopy(view, items, from) {
  "use rare";
  for (const item of tail(items, from)) view[from++] = +item;
}
implement(TypedArray.prototype, {
  set(source, offset) {
    if ($is(source, "host")) return void showTo(TypedArray.prototype.set, this, source, offset);
    const at = indexOf(offset);
    if (!$is(source, "indexed")) return setItems(this, at, source);
    if (at < 0 || at + ($isSparse(source) ? SPARSE.length(source) : source.length) > this.length)
      !__open && __mentions.byteStreams ? throwNoRoom(this) : throwOutOfRange();
    if (!$is(source, "typed")) for (let i = 0; i < source.length; i++) this[at + i] = +source[i];
    else if (source.$$format === this.$$format) $c_bytes_copy(this, at, source, this.$$size);
    else $c_typed_convert(this, this.$$format, at, source, source.$$format);
  },
  slice(start, end) {
    const from = relative(start, this.length, 0);
    const count = $max(relative(end, this.length, this.length) - from, 0);
    const out = viewLike(this, count);
    if ($is(out, "typed") && out.$$format === this.$$format) $c_typed_move(out, 0, this, from, count, this.$$size);
    else for (let i = 0; i < out.length; i++) out[i] = $at(this, from + i);
    return out;
  },
});

// Map and Set: entries in insertion order, and a table with the buckets followed by (hash, next) per entry.
// Every entry has a serial number, which lets an iterator find its place after deleted entries are squeezed out.

const NO_TABLE = new Int32Array(0);
const NO_SERIALS = new Float64Array(0);
/** So many need no table, until one is deleted. */
const FEW_KEYS = 4;
/** A table is a little quicker to search, so the first maps of a program get one anyway. */
let spareTables = 2 ** 14;
const takeSpareTable = () => spareTables > 0 && ((spareTables = (spareTables - 1) | 0), true);
function initializeTable() {
  this.$$keys = [];
  this.$$table = NO_TABLE;
  this.$$buckets = 0;
  this.$$size = 0;
  this.$$serials = NO_SERIALS;
  this.$$removed = 0;
  // The entries in front of it are deleted.
  this.$$oldest = 0;
}
const isLive = (map, i) => map.$$buckets === 0 || $at(map.$$table, map.$$buckets + 2 * i) >= 0;
const serialOf = (map, i) => (i < map.$$serials.length ? $at(map.$$serials, i) : i + map.$$removed);
const bucketsOf = ({ length }) => length & (length >> 1);
function link(table, buckets, i, hash) {
  table[buckets + 2 * i] = hash;
  table[buckets + 2 * i + 1] = $at(table, hash & (buckets - 1));
  table[hash & (buckets - 1)] = i + 1;
}
/** Anyone can compute keys that collide. A table that has had such a chain hashes with a secret, and has one more word to say so. */
const MAX_CHAIN = 32;
const hasSecret = table => (table.length & 1) > 0;
const mayNeedSecret = key =>
  !__inParts && (typeof key === "string" || typeof key === "number" || typeof key === "bigint");
function secretHashOf(key, hash) {
  if (typeof key === "number") return $c_num_secret_hash(key);
  if (typeof key === "bigint") return $c_str_secret_hash(key.$$value);
  return typeof key === "string" ? $c_str_secret_hash(key) : hash;
}
function findWithSecret(map, key) {
  "use shared";
  "use rare";
  const { $$keys: keys, $$table: table, $$buckets: buckets } = map;
  const hash = secretHashOf(key, 0);
  for (let i = $at(table, hash & (buckets - 1)) - 1; i >= 0; i = $at(table, buckets + 2 * i + 1) - 1)
    if ($at(table, buckets + 2 * i) === hash && sameValueZero($at(keys, i), key)) return i;
  return ~MAX_CHAIN;
}
/** Returns the hash for a new key. */
function useSecret(map, key) {
  "use shared";
  "use rare";
  const { $$keys: keys, $$table: old, $$buckets: buckets } = map;
  if (hasSecret(old)) return secretHashOf(key, 0);
  const table = new Int32Array(3 * buckets + 1);
  for (let i = 0; i < keys.length; i++) {
    const hash = $at(old, buckets + 2 * i);
    if (hash < 0) table[buckets + 2 * i] = -1;
    else link(table, buckets, i, secretHashOf($at(keys, i), hash));
  }
  map.$$table = table;
  return secretHashOf(key, 0);
}
function unlink(table, buckets, i) {
  let at = $at(table, buckets + 2 * i) & (buckets - 1);
  while ($at(table, at) !== i + 1) at = buckets + 2 * $at(table, at) - 1;
  table[at] = $at(table, buckets + 2 * i + 1);
  table[buckets + 2 * i] = -1;
}
function fitLists(map) {
  "use shared";
  "use rare";
  $shrink(map.$$keys, map.$$size);
  if (map.$$values) $shrink(map.$$values, map.$$size);
}
const tableMethods = {
  $$rehash() {
    "use shared";
    const keys = this.$$keys;
    const size = this.$$size;
    // As in tables.h. Bun's tables end earlier.
    if (size > 7 * 2 ** 23) refuseLength(0, "");
    const buckets = 1 << (32 - $c_num_clz((size + (size >> 1)) | (size >= (this.$$buckets ? 1 : FEW_KEYS) ? 15 : 3)));
    const old = this.$$table;
    const before = bucketsOf(old);
    // The lists will soon double too, where nothing can be refused. To do that here raises the peak, so only if room is short.
    if (buckets > 2 ** 17 && buckets > before && $c_exceeds_limit((4 * buckets) >>> 0)) {
      (needRoomForList(buckets), $reserve(keys, buckets));
      if (this.$$values) (needRoomForList(buckets), $reserve(this.$$values, buckets));
    }
    const table = buckets === before ? old : new Int32Array(3 * buckets + (old.length & 1));
    const serials = size < keys.length ? new Float64Array(size) : this.$$serials;
    if (buckets === before) for (let i = 0; i < buckets; i++) table[i] = 0;
    const onlyGrows = before > 0 && size === keys.length;
    if (onlyGrows) $c_relink_chains(table, old, size);
    for (let i = 0, to = 0; !onlyGrows && i < keys.length; i++) {
      const hash = before ? $at(old, before + 2 * i) : hashOf($at(keys, i));
      if (hash < 0) continue;
      link(table, buckets, to, hash);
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
    if (buckets < before) fitLists(this);
    this.$$serials = serials;
    this.$$oldest = 0;
    this.$$table = table;
    this.$$buckets = buckets;
  },
  /** Negative if it is not there: for a key with content, the complement of the length of its chain, or of MAX_CHAIN if it needs the secret. */
  $$find(key, hash) {
    "use shared";
    if (!this.$$table.length) {
      if (!this.$$unhashed) {
        const keys = this.$$keys;
        for (let i = 0; i < keys.length; i++) if (sameValueZero($at(keys, i), key)) return i;
        return -1;
      }
      this.$$rehash();
    }
    const table = this.$$table;
    const buckets = bucketsOf(table);
    let misses = -1;
    for (let i = $at(table, hash & (buckets - 1)) - 1; i >= 0; i = $at(table, buckets + 2 * i + 1) - 1) {
      if ($at(table, buckets + 2 * i) === hash && sameValueZero($at(this.$$keys, i), key)) return i;
      misses = (misses - 1) | 0;
    }
    return !mayNeedSecret(key) ? -1 : hasSecret(table) ? findWithSecret(this, key) : misses | -0x80000000;
  },
  $$insert(key, hash, misses) {
    "use shared";
    const keys = this.$$keys;
    if (keys.length >= this.$$buckets && (keys.length >= FEW_KEYS || takeSpareTable())) this.$$rehash();
    if (mayNeedSecret(key) && misses <= ~MAX_CHAIN) hash = useSecret(this, key);
    const table = this.$$table;
    if (table.length) link(table, bucketsOf(table), keys.length, hash);
    $push(keys, typeof key === "number" ? key + 0 : key);
    this.$$size = (this.$$size + 1) & 536870911;
  },
};
class EntrySteps extends Steps {
  constructor(map, kind) {
    super();
    if (map.$$keys.length > 4 * map.$$size + 32) map.$$rehash();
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
    if (i < length && map.$$size === length && map.$$removed === 0) return ((this.$$serial = this.$$index = i), true);
    if (this.$$removed !== map.$$removed) for (i = 0; i < length && serialOf(map, i) <= this.$$serial;) i++;
    this.$$removed = map.$$removed;
    const starts = i === 0;
    if (starts) i = map.$$oldest;
    while (i < length && !isLive(map, i)) i++;
    if (starts) map.$$oldest = $min(i, length);
    this.$$index = i < length ? i : MAX_BYTES;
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
const SetSteps = EntrySteps;
Object.defineProperty(EntrySteps.prototype, Symbol.toStringTag, {
  get() {
    return this.$$map instanceof Set ? "Set Iterator" : "Map Iterator";
  },
  configurable: true,
});

__native(Map, function (entries) {
  "use new";
  if (!(__open ? $is(this, "object") : this instanceof Map))
    return throwTypeError("calling Map constructor without new is invalid");
  initializeTable.call(this);
  this.$$values = [];
  if (entries != null && !copiesTable(this, entries, Map)) addEntries(this, entries, "Map");
});
__native(Set, function (items) {
  "use new";
  if (!(__open ? $is(this, "object") : this instanceof Set))
    return throwTypeError("calling Set constructor without new is invalid");
  initializeTable.call(this);
  if (items != null && !copiesTable(this, items, Set)) addItems(this, items, "Set");
});
/** See open/replaced.js. */
const hasReplacedMembers = false;
const memberForCaller = (o, key) => {};
function addEntries(map, entries, name) {
  "use visible";
  "use sparse";
  const set = __inParts && hasReplacedMembers ? memberForCaller(map, "set") : map.set;
  if (typeof set !== "function") throwTypeError(`'set' property of a ${name} should be callable.`);
  for (const entry of entries)
    $is(entry, "object")
      ? $call(set, map, entry[0], entry[1])
      : throwTypeError(name === "Map" ? "Type error" : "WeakMap requires that an entry be an Object.");
}
/** In a closed program, only a subclass or the object itself can have other methods. */
function copiesTable(to, from, C) {
  "use generic";
  if (
    __open ||
    $is(from, "host") ||
    !(from instanceof C) ||
    to.constructor !== C ||
    from[Symbol.iterator] !== C.prototype[Symbol.iterator]
  )
    return false;
  if ((!from.$$buckets && from.$$size > FEW_KEYS) || from.$$size !== from.$$keys.length) return false;
  append(to.$$keys, from.$$keys);
  if (C === Map) append(to.$$values, from.$$values);
  if (from.$$buckets) to.$$table = new Int32Array(from.$$table);
  to.$$buckets = from.$$buckets;
  to.$$size = from.$$size;
  return true;
}
function addItems(set, items, name) {
  "use sparse";
  "use visible";
  const add = __inParts && hasReplacedMembers ? memberForCaller(set, "add") : set.add;
  if (typeof add !== "function") throwTypeError(`'add' property of a ${name} should be callable.`);
  for (const item of items) $call(add, set, item);
}
for (const proto of [Map.prototype, Set.prototype]) {
  const Cursor = proto === Set.prototype ? SetSteps : EntrySteps;
  for (const key in tableMethods) Object.defineProperty(proto, key, { value: tableMethods[key] });
  implement(proto, {
    get size() {
      return this.$$size;
    },
    has(key) {
      if (__open) return findKey(this, key) >= 0;
      return this.$$find(key, hashOf(key)) >= 0;
    },
    delete(key) {
      const i = __open ? findKey(this, key) : this.$$find(key, hashOf(key));
      if (i < 0) return false;
      if (!this.$$buckets) this.$$rehash();
      unlink(this.$$table, this.$$buckets, i);
      this.$$size = (this.$$size - 1) & 536870911;
      $clear(this.$$keys, i);
      if (this.$$values) $clear(this.$$values, i);
      if (this.$$buckets > 8 * this.$$size + 16) this.$$rehash();
      return true;
    },
    clear() {
      const wasLong = this.$$buckets > 16;
      this.$$removed += this.$$keys.length;
      this.$$size = this.$$buckets = this.$$oldest = 0;
      this.$$table = NO_TABLE;
      this.$$serials = NO_SERIALS;
      $truncate(this.$$keys, 0);
      if (this.$$values) $truncate(this.$$values, 0);
      if (wasLong) fitLists(this);
    },
    forEach(f, self) {
      for (const steps = new EntrySteps(this, "values"); steps.$$step();)
        $call(f, self, steps.$$current(), $at(this.$$keys, steps.$$index), this);
    },
    keys() {
      return __open ? stepsOver(this, Cursor, "keys") : new Cursor(this, "keys");
    },
    values() {
      return __open ? stepsOver(this, Cursor, "values") : new Cursor(this, "values");
    },
    entries() {
      return __open ? stepsOver(this, Cursor, "entries") : new Cursor(this, "entries");
    },
  });
}
implement(Map.prototype, {
  get(key) {
    const i = __open ? findKey(this, key) : this.$$find(key, hashOf(key));
    if (i >= 0) return $at(this.$$values, i);
  },
  set(key, value) {
    const hash = hashOf(key);
    const i = __open && $isDynamic(this) ? findKey(this, key) : this.$$find(key, hash);
    if (i >= 0) $put(this.$$values, i, value);
    else {
      this.$$insert(key, hash, i);
      $push(this.$$values, value);
    }
    return this;
  },
});
implement(Set.prototype, {
  add(key) {
    const hash = hashOf(key);
    const i = __open && $isDynamic(this) ? findKey(this, key) : this.$$find(key, hash);
    if (i < 0) this.$$insert(key, hash, i);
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
            : (privateKeys.get(o) ?? ""),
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
  if (!__open && __types.isNativeError(o)) return { $$error: true };
  if (typeof o === "bigint") return { $$value: wordsOfBigInt(o) };
  if (ArrayBuffer.isView(o) && o instanceof DataView)
    return { $$view: new Uint8Array(o.buffer, o.byteOffset, o.byteLength) };
  if (ArrayBuffer.isView(o) && !(o instanceof Bytes)) return { $$buffer: o.buffer };
  if (__types.isArrayBuffer(o)) return { $$bytes: new Bytes(o) };
  if (isRegExp) return { $$pattern: knownPattern(o.source, o.flags), $$lastIndex: o.lastIndex };
  if (isMap || isSet) return slotsOfTable(o, isMap);
}
function slotsOfTable(o, isMap) {
  const { keys, values } = isMap ? Map.prototype : Set.prototype;
  const slots = {};
  initializeTable.call(slots);
  slots.$$keys = [...keys.call(o)];
  slots.$$size = slots.$$keys.length;
  if (isMap) slots.$$values = [...values.call(o)];
  slots.$$unhashed = true;
  return slots;
}

// Objects and functions

/** See packKeys in bridge.h. */
function unpackNames(packed) {
  "use dense";
  const [out, count] = [[], numberOnly(packed.length)];
  for (let i = 0, index = 0; i < count; i++) {
    const key = packed[i];
    if (typeof key !== "number") $push(out, `${key}`);
    else if (key >= 0) pushText(out, `${(index = key)}`);
    else for (let n = key; n < 0; n++) pushText(out, `${++index}`);
  }
  return out;
}
function keysOf(o, inherited) {
  "use dense";
  if ($is(o, "remote")) return unpackNames(engine(inherited ? "enumerate" : "keys", o));
  const out = [];
  if (typeof o === "string") for (let i = 0; i < o.length; i++) pushText(out, `${i}`);
  else if ($is(o, "indexed")) for (let i = 0; i < o.length; i++) $present(o, i) && pushText(out, `${i}`);
  // The runtime fills an array of strings only, and the program may store anything in `out`.
  const names = [];
  if ($is(o, "object")) inherited ? $keys(names, o, 1) : $keys(names, o, 0);
  else if (!inherited) $nonnull(o);
  return append(out, names);
}
/** For a caller that makes so many elements of a list, or else properties or entries of a table, which take far more. */
const needRoomToCopy = (count, isList) => void (count > HUGE / 8 && needRoomToGrow((isList ? 24 : 112) * count));
/** As keysOf, for a caller that only reads the list. */
function namesOf(o, inherited) {
  if (!$is(o, "object") || $is(o, "indexed") || $is(o, "remote")) {
    const keys = keysOf(o, inherited);
    return (inherited || needRoomToCopy(keys.length, true), keys);
  }
  const names = [];
  inherited ? $keys(names, o, 1) : $keys(names, o, 0);
  return names;
}
/** `Object.keys(o).length`, or -1. The compiler has that call behind this one, for what it does to the class. */
const countKeys = (method, o) => (method === KEYS && $is(o, "plain") && !$is(o, "remote") ? $c_reflect_count(o) : -1);
const KEYS = Object.keys;
/** For a `for in` that ends with the first own key. */
function firstNames(o) {
  if (!$is(o, "object") || $is(o, "indexed") || $is(o, "remote")) return keysOf(o, true);
  const names = [];
  $keys(names, o, 17);
  if (!names.length) $keys(names, o, 1);
  return names;
}
const isStillOwn = (o, key) => !$losesKeys(o) || $is(o, "remote") || hasOwn(o, key);
const isStillListed = (o, key) => !$losesKeys(o) || stillHas(o, key);
const stillHas = (o, key) => !$is(o, "object") || key in o;
const ownValue = (o, key) => ($is(o, "indexed") || !$is(o, "object") ? o[key] : $ownValue(o, key));
__native(Object, function (x) {
  "use factory";
  return x == null ? {} : toObject(x);
});
/** What `super()` calls in its place. */
function BaseObject() {
  "use factory";
}
implement(Object, {
  keys: o => keysOf(o, false),
  values(o) {
    $nonnull(o, "Object.values requires that input parameter not be null or undefined");
    const out = [];
    for (const key of namesOf(o, false)) if (isStillOwn(o, key)) $push(out, ownValue(o, key));
    return out;
  },
  entries(o) {
    $nonnull(o, "Object.entries requires that input parameter not be null or undefined");
    const out = [];
    for (const key of namesOf(o, false))
      if (isStillOwn(o, key)) {
        if ($is(o, "indexed") || typeof o === "string") needRoomForNext(out.length);
        $push(out, [key, ownValue(o, key)]);
      }
    return out;
  },
  fromEntries(entries) {
    "use sparse";
    $nonnull(entries, "\0 is not an object" + QUOTES_NOTHING);
    const out = {};
    for (const entry of entries)
      $is(entry, "object")
        ? $define(out, entry[0], entry[1])
        : throwTypeError("Object.fromEntries requires the first iterable parameter yields objects");
    return out;
  },
  assign(target, ...sources) {
    $nonnull(target, "Object.assign requires that input parameter not be null or undefined");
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
    if ($is(o, "typed")) refuseToFixElements(o);
    return ($is(o, "object") && $freeze(o, READ_ONLY | PERMANENT), o);
  },
  getPrototypeOf: o => ($nonnull(o), prototypeOf(o)),
  hasOwn: (o, key) => hasOwn(o, key),
  is: (a, b) => sameValueZero(a, b) && (typeof a !== "number" || typeof b !== "number" || a !== 0 || 1 / a === 1 / b),
});
/** The usual answers are constants, which compare by address. */
function taggedText(x) {
  "use visible";
  if (x == null) return x === null ? "[object Null]" : "[object Undefined]";
  const tag = x[Symbol.toStringTag];
  if (typeof tag === "string") return `[object ${tag}]`;
  if ($is(x, "array")) return "[object Array]";
  if (__open && $isDynamic(x) && $c_dyn_is_record(x)) return "[object Object]";
  x = primitiveIn(x) ?? x;
  if (typeof x === "object") return taggedTextOfObject(x);
  if (typeof x === "string") return "[object String]";
  if (typeof x === "number") return "[object Number]";
  return typeof x === "boolean"
    ? "[object Boolean]"
    : typeof x === "function"
      ? "[object Function]"
      : "[object Object]";
}
function taggedTextOfObject(x) {
  if ($is(x, "indexed")) return $is(x, "array") ? "[object Array]" : "[object Arguments]";
  return x instanceof Error && x.$$error
    ? "[object Error]"
    : x instanceof RegExp && x.$$pattern
      ? "[object RegExp]"
      : x instanceof Date && x.$$time !== undefined
        ? "[object Date]"
        : x.$$arguments
          ? "[object Arguments]"
          : "[object Object]";
}
implement(Object.prototype, {
  valueOf() {
    "use shared";
    return toObject(this);
  },
  hasOwnProperty(key) {
    if (this == null) toKey(key, "string");
    return hasOwn(this, key);
  },
  toString() {
    "use shared";
    return taggedText(this);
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
const FUNCTION_PROTOTYPES = [() => {}, async () => {}, function* () {}, async function* () {}].map(
  Object.getPrototypeOf,
);
__native(Function.prototype, () => {});
// The build runs instrumented text.
const nativeSource = Function.prototype.toString;
Function.prototype.toString = {
  toString() {
    return __source(this) || nativeSource.call(this);
  },
}.toString;
const isSloppyText = f => false;
implement(Function.prototype, {
  get arguments() {
    return isSloppyText(this) ? null : ARGUMENTS.callee;
  },
  get caller() {
    return isSloppyText(this) ? null : ARGUMENTS.callee;
  },
  call(self, ...args) {
    $callable(this, "\0 is not a function" + QUOTES_APPLIED);
    return $call(this, self, ...args);
  },
  apply(self, args) {
    if (typeof this !== "function" && (args == null || $is(args, "object")))
      (args && listOf(args), $refuse(this, "\0 is not a function" + QUOTES_APPLIED));
    if (args == null) return $call(this, self);
    if (!$is(args, "object"))
      $refuse(args, "second argument to Function.prototype.apply must be an Array-like object" + QUOTES_APPLIED);
    return $call(this, self, ...($is(args, "array") && spreadsByIndex(args) ? args : listOf(args)));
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
  if (arguments.length <= 1) return (...args) => callWith(target, self, ...args);
  if (arguments.length === 2) return (...args) => callWith(target, self, bound[0], ...args);
  return (...args) => callWith(target, self, ...bound, ...args);
}
const callWith = (f, self, ...args) => Reflect.apply(f, self, args);
__native(callWith, (f, self, ...args) => $call(f, self, ...args));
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
  maker() {
    "use shared";
    return $bound(this, "target").constructor;
  },
  tag() {
    "use shared";
    return $bound(this, "target")[Symbol.toStringTag];
  },
  remaining() {
    "use shared";
    return $max(indexOf($bound(this, "target").length) - $bound(this, "bound").length, 0);
  },
};
// Replaced during the build too, because a native bound function cannot be looked into.
Function.prototype.bind = {
  bind(...args) {
    const length = Math.max(this.length - Math.max(args.length - 1, 0), 0);
    return Object.defineProperties(bind.apply(this, args), {
      name: { value: `bound ${this.name}` },
      length: { value: length },
    });
  },
}.bind;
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
  return !arguments.length ? 0 : typeof value === "bigint" ? $c_big_number(value.$$value) : +value;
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
    if (typeof input === "number" && input >= 1 && input < 1e15 && (radix === undefined || radix === 10))
      return $round(input, "trunc");
    const s = `${input}`;
    const base = +radix | 0;
    const value = $c_str_digits(s, base || 10);
    return value < 0 ? parseInteger(s.trim(), base) : value;
  },
});
function parseInteger(s, base) {
  "use shared";
  "use rare";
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
  // The engine adds these up from the last digit.
  if (value >= 2 ** 53 && !(base & (base - 1)))
    for (let unit = ((value = 0), 1); --i >= start; unit *= base) value += digitValue(s.charCodeAt(i)) * unit || 0;
  return s[0] === "-" ? -value : value;
}
implement(Number.prototype, {
  toString(radix) {
    if (typeof this !== "number") return throwTypeError("Not a number");
    const base = radix === undefined ? 10 : indexOf(radix);
    if (base < 2 || base > 36) throw new RangeError("toString() radix argument must be between 2 and 36");
    if (base === 10 || this === 0 || this - this !== 0) return `${this}`;
    return this === this >>> 0 ? $c_num_digits(this >>> 0, base) : $c_num_radix(this, base);
  },
  toFixed(digits) {
    const n = indexOf(digits);
    if (n < 0 || n > 100) throw new RangeError("toFixed() argument must be between 0 and 100");
    return $c_num_fixed(+this, n);
  },
});
function lengthOfVector(xs) {
  "use shared";
  let [most, sum] = [0, 0];
  for (const given of xs) {
    const x = Math.abs(given);
    if (x === Infinity) return x;
    if (x > most) [sum, most] = [$c_num_fused(sum, (most / x) * (most / x), 1), x];
    else if (x !== 0) sum = $c_num_fused(x / most, x / most, sum);
  }
  return $c_sqrt(sum) * most;
}
const ROUNDERS = { floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc };
implement(Math, {
  floor: x => $round(+x, "floor"),
  ceil: x => $round(+x, "ceil"),
  trunc: x => $round(+x, "trunc"),
  round: x => $round(+x, "round_half_up"),
  abs: x => ((x = +x) < 0 ? 0 - x : x + 0),
  sign: x => ((x = +x) < 0 ? -1 : x > 0 ? 1 : x),
  min: (...xs) =>
    xs.length === 2
      ? $min(+xs[0], +xs[1])
      : xs.length === 3
        ? $min($min(+xs[0], +xs[1]), +xs[2])
        : xs.length === 4
          ? $min($min($min(+xs[0], +xs[1]), +xs[2]), +xs[3])
          : xs.length
            ? +$call(LIST_REDUCE, xs, (a, b) => $min(+a, +b))
            : Infinity,
  max: (...xs) =>
    xs.length === 2
      ? $max(+xs[0], +xs[1])
      : xs.length === 3
        ? $max($max(+xs[0], +xs[1]), +xs[2])
        : xs.length === 4
          ? $max($max($max(+xs[0], +xs[1]), +xs[2]), +xs[3])
          : xs.length
            ? +$call(LIST_REDUCE, xs, (a, b) => $max(+a, +b))
            : -Infinity,
  hypot: (...xs) =>
    xs.length === 2
      ? $c_hypot(+xs[0], +xs[1])
      : xs.length === 3
        ? $c_hypot3(+xs[0], +xs[1], +xs[2])
        : lengthOfVector($call(LIST_MAP, xs, x => +x)),
  pow: (a, b) => (+a) ** +b,
  imul: (a, b) => $c_num_imul(+a | 0, +b | 0),
  clz32: x => $c_num_clz(+x | 0),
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
  asinh: x => $c_asinh(+x),
  acosh: x => $c_acosh(+x),
  atanh: x => $c_atanh(+x),
  exp: x => $c_exp(+x),
  expm1: x => $c_expm1(+x),
  log: x => $c_log(+x),
  log2: x => $c_log2(+x),
  log10: x => $c_log10(+x),
  log1p: x => $c_log1p(+x),
});

// Strings

const textOf = x => (x == null ? throwTypeError("undefined or null is not a string") : `${x}`);
const notRegExp = (x, name) =>
  isRegExp(x) ? throwTypeError(`Argument to String.prototype.${name} cannot be a RegExp`) : `${x}`;
/** The default locale is that too, unless native code has called setlocale(). */
const isAmerican = locale =>
  locale === undefined ? !__mentions.nativeCode || $c_sys_has_usual_locale() : locale === "en" || locale === "en-US";
/** Empty if only the engine knows it. */
const usualLocale = () => (isAmerican(undefined) ? "en-US" : "");
function inLocale(name, change) {
  const original = String.prototype[name];
  return function (locale) {
    const s = textOf(this);
    if (isAmerican(locale)) return change(s);
    if (typeof locale === "string" && locale.length < 6 && nativeNumber(Native.icuHasLocale, locale))
      return (
        nativeText(
          Native.icuChangeCase,
          s,
          locale.length === 3 || locale[3] === "-" || !"tr az lt el".includes(locale.slice(0, 2))
            ? ""
            : locale.slice(0, 2),
          name === "toLocaleUpperCase",
        ) ?? throwTooLong()
      );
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
  const unit = filler === undefined || count <= 0 ? " " : `${filler}`;
  if (count + s.length >= TOO_LONG && unit) throw new RangeError("Out of memory");
  if (__inParts && count > HUGE && unit) return repeatFar(unit, count);
  return count > 0 ? $c_str_repeat(unit, count) : "";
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
function textOfUnits(codes) {
  const units = $typed("Uint16Array", codes.length);
  for (let i = 0; i < codes.length; i++) units[i] = +$at(codes, i);
  return $c_str_of_units(units);
}
implement(String, {
  fromCharCode: (...codes) => (codes.length === 1 ? $c_str_unit(+codes[0] & 65535) : textOfUnits(codes)),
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
    const at = +from;
    return $c_str_find_last(s, text, at === at ? clamp(at, s.length) : s.length);
  },
  includes(part, from) {
    return $c_str_find(textOf(this), notRegExp(part, "includes"), indexOf(from)) >= 0;
  },
  startsWith(part, at) {
    const s = textOf(this);
    return $c_str_matches(s, notRegExp(part, "startsWith"), clamp(at, s.length));
  },
  endsWith(part, end) {
    const s = textOf(this);
    const text = notRegExp(part, "endsWith");
    return $c_str_matches(s, text, (end === undefined ? s.length : clamp(end, s.length)) - text.length);
  },
  concat(...parts) {
    const s = textOf(this);
    return parts.length === 1
      ? `${s}${parts[0]}`
      : parts.length === 2
        ? `${s}${parts[0]}${parts[1]}`
        : parts.reduce((a, b) => `${a}${b}`, s);
  },
  repeat(given) {
    const s = textOf(this);
    const count = +given;
    const n = indexOf(count);
    if (n < 0 || count === Infinity)
      throw new RangeError("String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity");
    if (n * s.length > HUGE) return repeatFar(s, n * s.length);
    return $c_str_repeat(s, (n * s.length) | 0);
  },
  padStart(length, filler) {
    const s = textOf(this);
    if (typeof length === "number" && length > HUGE && length > 2 * s.length) return padFar(s, length, filler, 0);
    return padding(s, length, filler) + s;
  },
  padEnd(length, filler) {
    const s = textOf(this);
    if (typeof length === "number" && length > HUGE && length > 2 * s.length) return padFar(s, length, filler, 1);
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
    return new TextSteps(textOf(this));
  },
});
class TextSteps extends Steps {
  constructor(text) {
    super();
    this.$$subject = text;
    this.$$from = this.$$to = 0;
  }
  $$step() {
    const s = this.$$subject;
    const at = (this.$$from = this.$$to);
    if (!(at < s.length)) return false;
    this.$$to = at + ($c_str_code(s, at) >> 10 === 0x36 && s.charCodeAt(at + 1) >> 10 === 0x37 ? 2 : 1);
    return true;
  }
  $$current() {
    const s = this.$$subject;
    const at = this.$$from;
    return at + 1 === this.$$to ? s.charAt(at) : s.slice(at, at + 2);
  }
}
// A closed program loops over a string without an iterator.
function startsPair(s, at) {
  "use inline";
  return $c_str_code(s, at) >> 10 === 0x36 && endsPair(s, at + 1);
}
function endsPair(s, at) {
  "use rare";
  return s.charCodeAt(at) >> 10 === 0x37;
}
function pairAt(s, at) {
  "use rare";
  return s.slice(at, at + 2);
}
function singleAt(s, at) {
  "use inline";
  return $c_str_unit($c_str_code(s, at));
}
tagged(TextSteps, "String Iterator");
tagged(IndexSteps, "Array Iterator");

// JSON

const isOmitted = x => x === undefined || typeof x === "function" || typeof x === "symbol";
function jsonValue(holder, x, key, replacer) {
  "use visible";
  let value = x;
  if ($is(x, "object") || typeof x === "bigint") {
    // Only for such a plain read does inference know which classes have which method. Else one of the engine would expose them all.
    const method = x.toJSON;
    if (typeof method === "function") value = $call(method, x, `${key}`);
  }
  if (replacer) stopIfLate();
  const result = replacer ? $call(replacer, holder, `${key}`, value) : value;
  return $is(result, "host") ? (kindOfHost(result) ? result : engine("unbox", result)) : unboxed(result);
}
function unboxed(x) {
  const inner = primitiveIn(x);
  if (inner === undefined || typeof inner === "symbol") return x;
  return !__open ? inner : typeof inner === "number" ? +x : typeof inner === "string" ? `${x}` : inner;
}
const rawTextOf = x => "";
function listedNames(list) {
  "use rare";
  // A computed key does not find the members of built-ins, such as the name of an error.
  if (!__open) $unsupported("a list as a JSON replacer");
  const names = [];
  let seen;
  for (const item of listOf(list)) {
    const inner = primitiveIn(item) ?? item;
    const name = (typeof inner === "string" || typeof inner === "number") && `${item}`;
    if (name === false) continue;
    if (names.length < 64 ? !names.includes(name) : isFirstOf((seen ??= $create(null)), names, name))
      $push(names, name);
  }
  return names;
}
function isFirstOf(seen, names, name) {
  "use rare";
  for (let n = names.length - 1; n >= 0 && !seen[$at(names, n)]; n--) seen[$at(names, n)] = true;
  return !seen[name];
}
function lengthToWrite(list) {
  "use rare";
  const length = indexOf(objectOnly(list).length);
  if (length > 2 ** 27) throw new RangeError("Out of memory");
  return length;
}
/** The id of the last element that the engine has left out of the text of its list. It is not asked about that one again. */
let mixedId = 0;
/** The engine is not told of that. See "lacksAddition" in open/objects.js. */
const allHaveToJSON = () => __open && $c_dyn_flags(Object.prototype, "toJSON") >= 0;
function writeJSON(at, x, gap, indent, depth, replacer, names, ancestor) {
  "use shared";
  if (typeof x === "bigint") return throwTypeError("JSON.stringify cannot serialize BigInt.");
  if (typeof x === "string") return $c_text_quote(at, x);
  if (typeof x === "number") return $c_text_number(at, x);
  if (typeof x !== "object" || x === null) return $c_text_add(at, x === true ? "true" : x === false ? "false" : "null");
  if (rawTextOf(x)) return $c_text_add(at, rawTextOf(x));
  if (x === ancestor) throwTypeError("JSON.stringify cannot serialize cyclic structures.");
  if (depth >= 40000 || at >= TOO_LONG) throw newStackOverflow(depth < 40000);
  // A cycle soon leads back to the one at the last depth that is a power of two.
  if (!(depth & (depth - 1))) ancestor = x;
  const inner = gap && indent + gap;
  // See static_tier/plain.h. That only looks so deep.
  const mayBePlain = $is(x, "host") && !replacer && !names && depth < 30000 && !gap.includes("\n") && !allHaveToJSON();
  if ($is(x, "host")) {
    const text =
      mayBePlain && idOf(x) !== mixedId
        ? engine("textOfData", x, hostOnly(ancestor), gap, indent)
        : !kindOfHost(x) && engine("rawText", x);
    if (typeof text === "string") return $c_text_add(at, text);
  }
  if ($is(x, "array") || ((__open ? isExotic(x) : $is(x, "host")) && isArray(x))) {
    if ($isSparse(x)) SPARSE.limit(x);
    const n = $is(x, "array") && (!__open || $isRegular(x)) ? x.length : lengthToWrite(x);
    const first = (at = $c_text_unit(at, 91));
    for (let i = 0, misses = 0; i < n; i++) {
      // If several in a row are not plain, few of the rest will be.
      if ($is(x, "host") && mayBePlain && at < TOO_LONG && !(misses & ++misses)) {
        const text = engine("textOfElements", x, hostOnly(ancestor), gap, indent, i, n);
        if (typeof text === "string") {
          at = $c_text_add(i ? $c_text_unit(at, 44) : at, text);
          [i, misses] = [$c_host_end_of_elements() - 1, 0];
          continue;
        }
      }
      at = $c_text_add(i ? $c_text_unit(at, 44) : at, inner);
      const given = !$is(x, "array") || (__open && !$isRegular(x)) ? x[i] : i < x.length ? $at(x, i) : undefined;
      if ($is(x, "host") && $is(given, "host") && kindOfHost(x) === HostKind.LIST) mixedId = idOf(given) | 0;
      if (!replacer && typeof given === "number") at = $c_text_number(at, given);
      else if (!replacer && typeof given === "string") at = $c_text_quote(at, given);
      else at = writeJSON(at, jsonValue(x, given, i, replacer), gap, inner, depth + 1, replacer, names, ancestor);
    }
    return $c_text_unit(at > first ? $c_text_add(at, indent) : at, 93);
  }
  const first = (at = $c_text_unit(at, 123));
  for (const key of names ?? namesOf(x, false)) {
    const given = names || (!__open && replacer && !isStillOwn(x, key)) ? x[key] : ownValue(x, key);
    if (!replacer && typeof given === "number") at = $c_text_number($c_text_key(at, first, inner, key), given);
    else if (!replacer && typeof given === "string") at = $c_text_quote($c_text_key(at, first, inner, key), given);
    else {
      const value = jsonValue(x, given, key, replacer);
      if (isOmitted(value)) continue;
      at = writeJSON($c_text_key(at, first, inner, key), value, gap, inner, depth + 1, replacer, names, ancestor);
    }
  }
  return $c_text_unit(at > first ? $c_text_add(at, indent) : at, 125);
}
// See static_tier/json_tokens.h.
const lastOfJSON = () => $c_re_capture(1);
function refuseJSON(text) {
  "use shared";
  "use rare";
  const problem = $c_json_problem(text);
  // A valid text has a string that has found no room.
  if (__inParts && !problem) throwTooLong();
  throw new SyntaxError(problem);
}
/** As "next_look" in json.h. */
let nextLookInJSON = 0;
function needRoomForJSON(growth) {
  "use shared";
  "use rare";
  nextLookInJSON = $c_re_capture(0) + 2 ** 16;
  needRoomToGrow(growth);
}
/** Takes a value and the character behind it. */
function readJSON(text, depth) {
  const leaf = $c_json_leaf(text);
  return leaf === undefined ? readMembers(text, depth) : leaf;
}
/** The same as readMembers, without the stack. That still makes the objects, which so have its classes. */
function readDeepMembers(text) {
  "use shared";
  "use rare";
  const [holders, keys] = [[], []];
  for (let value, count = 0; ; value = $c_json_leaf(text)) {
    if ((count++, $c_re_capture(0) > nextLookInJSON)) needRoomForJSON(16 * count);
    if (value === undefined) {
      const end = lastOfJSON() + 2;
      value = readMembers(text, -1);
      if (!$c_json_take(text, end)) {
        $push(holders, value);
        if (end === 125) $push(keys, $c_json_key(text) ?? refuseJSON(text));
        continue;
      }
      $c_json_take(text, 0);
    }
    for (;;) {
      const holder = holders[holders.length - 1];
      if (!$is(holder, "object")) return value;
      if ($is(holder, "array")) $push(holder, value);
      else $define(holder, $pop(keys) ?? "", value);
      if (lastOfJSON() === 44) {
        if (!$is(holder, "array")) $push(keys, $c_json_key(text) ?? refuseJSON(text));
        break;
      }
      if (lastOfJSON() !== ($is(holder, "array") ? 93 : 125)) refuseJSON(text);
      if ($is(holder, "plain")) $c_reflect_trim(holder);
      ($c_json_take(text, 0), $pop(holders), (value = holder));
    }
  }
}
/** With a negative depth, it reads nothing. */
function readMembers(text, depth) {
  "use shared";
  "use expected lengths";
  if (depth > 1000) return readDeepMembers(text);
  if (lastOfJSON() === 91) {
    const list = [];
    if (depth < 0) return list;
    if (!$c_json_take(text, 93))
      do {
        if ($c_re_capture(0) > nextLookInJSON) needRoomForJSON(16 * list.length);
        needList(list.length + 1);
        $push(list, readJSON(text, depth + 1));
      } while (lastOfJSON() === 44);
    return lastOfJSON() === 93 ? ($c_json_take(text, 0), list) : refuseJSON(text);
  }
  if (lastOfJSON() !== 123) refuseJSON(text);
  const object = {};
  if (depth < 0) return object;
  let count = 0;
  if (!$c_json_take(text, 125))
    do {
      if ((count++, $c_re_capture(0) > nextLookInJSON)) needRoomForJSON(64 * count);
      $define(object, $c_json_key(text) ?? refuseJSON(text), readJSON(text, depth + 1));
    } while (lastOfJSON() === 44);
  if ($is(object, "plain")) $c_reflect_trim(object);
  return lastOfJSON() === 125 ? ($c_json_take(text, 0), object) : refuseJSON(text);
}
implement(JSON, {
  stringify(input, given, spacing) {
    const names = $is(given, "object") && isArray(given) ? listedNames(given) : undefined;
    const replacer = typeof given === "function" ? given : undefined;
    const space = $is(spacing, "host") ? engine("unbox", spacing) : unboxed(spacing);
    const value = jsonValue(replacer && { "": input }, input, "", replacer);
    if (isOmitted(value)) return;

    const gap =
      typeof space === "number" ? " ".repeat(clamp(space, 10)) : typeof space === "string" ? space.slice(0, 10) : "";
    const start = $c_text_begin();
    try {
      return $c_text_end(start, writeJSON(start, value, gap, gap ? "\n" : "", 0, replacer, names)) ?? throwTooLong();
    } finally {
      $c_text_reset(start);
    }
  },
  parse(given, reviver) {
    const text = `${given}`;
    needRoomToRead(text);
    nextLookInJSON = text.length > HUGE ? 0 : 2 * HUGE;
    const value = ($c_re_set(0, 0), readJSON(text, 0));
    if (lastOfJSON() >= 0) refuseJSON(text);
    return typeof reviver === "function" ? reviveAll(value, reviver, text) : value;
  },
});

// Promises. A reaction is a function without arguments, which reads the outcome from the promise it waited for.

const jobs = [];
const rejections = [];
const PENDING = 0;
const FULFILLED = 1;
const REJECTED = 2;
const INTERNAL = {};
const newPromise = () => new Promise(INTERNAL);
/** Whether a promise knows those that wait for it. In parts, its reactions tell. */
const HAS_LEADS = !__inParts && __mentions.leads;
/** One that the engine waits for leads to itself. The last lead of one that the loader watches is `leadMark`. */
function noteLead(promise, next) {
  if (promise.$$state !== PENDING) return;
  if (promise.$$lead !== undefined) addLead(promise, next);
  else promise.$$lead = next;
}
let leadMark;
function addLead(promise, next) {
  if (hasLeadMark(promise)) $push(jobs, announceLead);
  $push((promise.$$leads ??= []), next);
}
function hasLeadMark(promise) {
  const others = promise.$$leads;
  return !!leadMark && (others ? others[others.length - 1] : promise.$$lead) === leadMark;
}
const watchLeads = promise => void (hasLeadMark(promise) || noteLead(promise, (leadMark ??= newPromise())));
function findLeads(first) {
  const [found, seen] = [[], new Set()];
  for (let at = 0, promise = first; promise; promise = found[at++]) {
    if (promise.$$state !== PENDING) continue;
    const others = promise.$$leads;
    for (let n = 0, next = promise.$$lead; next !== undefined; next = others?.[n++]) {
      const lead = next === promise ? first : next;
      if (lead !== leadMark && !seen.has(lead)) (seen.add(lead), $push(found, lead));
    }
  }
  return found;
}
/** For the loader: the promises that wait for one, as JavaScriptCore would find. It is among them if the trail is lost. */
function leadsOf(first, watches) {
  const found = findLeads(first, watches);
  for (let at = 0, promise = first; watches && promise; promise = found[at++])
    if (promise.$$state === PENDING) watchLeads(promise);
  return found;
}
let leadSignal;
/** For the loader: it is fulfilled when something new waits for a promise that is watched. */
const nextLead = () => (leadSignal ??= newPromise());
function announceLead() {
  const signal = leadSignal;
  leadSignal = undefined;
  if (signal) resolvePromise(signal, undefined);
}
/** For the loader, which runs the modules of an import() in none. */
function swapContext(context) {
  if (!__open) return;
  const outer = currentContext();
  return (enterContext(context), outer);
}
function forgetLeads(promise) {
  if (HAS_LEADS) promise.$$lead = undefined;
  if (HAS_LEADS && promise.$$leads) promise.$$leads = undefined;
}
/** For a closed program. See open/reactions.js for the others. */
function settle(promise, state) {
  promise.$$state = state;
  forgetLeads(promise);
  const first = promise.$$first;
  if (first === undefined) return;
  promise.$$first = undefined;
  $push(jobs, first);
  if (promise.$$others) (append(jobs, promise.$$others), (promise.$$others = undefined));
}
function subscribe(promise, reaction) {
  // Only the engine has subscribed so far.
  if (promise.$$handled === 1 && promise.$$state === REJECTED) handleCopy(promise);
  else if (typeof promise.$$handled === "number" && promise.$$handled > 1) engine("handle", promise.$$handled);
  promise.$$handled = true;
  if (promise.$$state !== PENDING) {
    if (promise.$$state === REJECTED) while (rejections.at(-1)?.$$handled) rejections.pop();
    $push(jobs, reaction);
  } else if (promise.$$first === undefined) promise.$$first = reaction;
  else {
    $push((promise.$$others ??= []), reaction);
    if (promise.$$copyId) $c_host_note_reaction(promise.$$copyId | 0);
  }
}
const rejectionOf = promise => (__open ? promise.$$value : promise.$$reason);
const noteRejection = () => {};
const noteNativeRejection = () => {};
/** A timeout of node:vm passes the handlers of the prelude too. */
function passTimeout(reason) {
  "use inline";
  if (reason === "Script execution was terminated" && $c_host_is_stopping()) throw reason;
}
function rejectPromise(promise, reason) {
  if (__open) passTimeout(reason);
  if (__open) noteRejection(promise, reason);
  else promise.$$reason = reason;
  if (!promise.$$handled) $push(rejections, promise);
  if (__open && __mentions.unhandled && __mentions.context) keepRejectionContext(promise);
  __open ? settleRejected(promise, reason) : settle(promise, REJECTED);
}
function resolvePromise(promise, value) {
  if (value instanceof Promise) {
    if (value === promise) return rejectPromise(promise, new TypeError("Cannot resolve a promise with itself"));
    const inner = value;
    if (HAS_LEADS) noteLead(inner, promise);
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
  else $push(jobs, () => callThen(promise, method, value));
}
/** The resolving functions belong to the realm of "then". */
function callThen(promise, then, thenable) {
  const target = engineLeads ? foreignTargetOf(then) : undefined;
  if ($is(target, "host")) callForeignThen(promise, then, thenable, target);
  else execute(promise, (resolve, reject) => $call(then, thenable, resolve, reject));
}
const isPlainPromise = value => value instanceof Promise;
const enterNothing = () => {};
/**
 * The engine awaits a thenable without a promise in between, which saves a job if the thenable gives a promise.
 * Any other that it gives is asked in the context of the `await`, which `enter` enters.
 */
function resolveAwaited(promise, value, enter) {
  if (__open && $is(value, "host") && $c_host_is_promise(idOf(value) | 0))
    return void $push(jobs, () => void followInEngine(promise, value, x => x, false));
  let then;
  try {
    if ($is(value, "object")) then = value.then;
  } catch (error) {
    return rejectPromise(promise, error);
  }
  const method = then;
  if (typeof method !== "function") fulfill(promise, value);
  else if (value instanceof Promise && isPlainPromise(value, method) && (!__open || value.constructor === Promise)) {
    if (HAS_LEADS) noteLead(value, promise);
    $push(jobs, () => passWaiter(promise, value));
  } else {
    const first = __open ? (enter ?? inCurrentContext(enterNothing)) : undefined;
    $push(jobs, () => (__open && first !== enterNothing && first(), callAwaitedThen(promise, method, value, first)));
  }
}
function callAwaitedThen(promise, then, thenable, enter) {
  const target = engineLeads ? foreignTargetOf(then) : undefined;
  if ($is(target, "host")) return callForeignThen(promise, then, thenable, target);
  let done = false;
  const reject = (0, reason => void (done || ((done = true), rejectPromise(promise, reason))));
  try {
    $call(then, thenable, value => void (done || ((done = true), resolveAwaited(promise, value, enter))), reject);
  } catch (error) {
    if (__open) passTimeout(error);
    reject(error);
  }
}
/** The only reaction of a promise comes right behind the job that settles it. */
function passWaiter(promise, inner) {
  const waiter = promise.$$first;
  promise.$$first = undefined;
  subscribe(inner, () => follow(promise, inner));
  if (waiter !== undefined) subscribe(inner, waiter);
}
/** As `toPromise`, where the program does not get the result. */
function toAwaited(value) {
  if (value instanceof Promise) return value;
  // Inference would follow a second pair of resolving functions to all that might have a "then".
  if (!__mentions.thenables || $is(value, "host")) return toPromise(value);
  const promise = newPromise();
  return (resolveAwaited(promise, value), promise);
}
function fulfill(promise, value) {
  $store(promise, "value", value);
  settle(promise, FULFILLED);
}
function follow(promise, settled) {
  settled.$$state === FULFILLED
    ? fulfill(promise, $load(settled, "value"))
    : rejectPromise(promise, rejectionOf(settled));
}
function toPromise(value) {
  if (value instanceof Promise) return value;
  const promise = newPromise();
  if ($is(value, "host") && $c_host_is_promise(idOf(value) | 0))
    $c_host_read_result(idOf(value) | 0) ? fulfill(promise, takeRead()) : followInEngine(promise, value, x => x, false);
  else resolvePromise(promise, value);
  return promise;
}
function settledValue(promise) {
  if (promise.$$state === REJECTED) throw rejectionOf(promise);
  return $load(promise, "value");
}
function execute(promise, executor) {
  $callable(executor, "Promise constructor takes a function argument");
  let done = false;
  const once = () => !done && (done = true);
  const reject = (0, reason => void (once() && rejectPromise(promise, reason)));
  try {
    executor(value => void (once() && resolvePromise(promise, value)), reject);
  } catch (error) {
    if (__open) passTimeout(error);
    reject(error);
  }
}
/** The engine's `finally`, which takes fewer ticks than the specified one. */
function afterEither(promise, f) {
  const next = newPromise();
  if (HAS_LEADS) noteLead(promise, next);
  subscribe(promise, () => {
    try {
      afterFinally(promise, next, f());
    } catch (error) {
      rejectPromise(next, error);
    }
  });
  return next;
}
function afterFinally(promise, next, given) {
  const result = __open ? ownPromise(given) : given;
  const then = $is(result, "object") ? result.then : undefined;
  if (typeof then !== "function") return follow(next, promise);
  const isPlain =
    then === Promise.prototype.then &&
    (!__open || $is(result, "host") || (isPromise(result) && result.constructor === Promise));
  const awaited = !isPlain ? newPromise() : __open && !$is(result, "host") ? result : toPromise(result);
  if (!isPlain) callAwaitedThen(awaited, then, result, enterNothing);
  if (HAS_LEADS) noteLead(awaited, next);
  subscribe(awaited, () =>
    awaited.$$state === REJECTED ? rejectPromise(next, rejectionOf(awaited)) : follow(next, promise),
  );
}
class Promise {
  constructor(executor) {
    $runtimeOnly();
    this.$$state = PENDING;
    this.$$handled = false;
    this.$$reason = this.$$first = this.$$others = undefined;
    if (HAS_LEADS) this.$$lead = this.$$leads = undefined;
    if (!__open) this.$$copyId = undefined;
    if (this.constructor !== Promise) $unsupported("extending Promise");
    if (executor !== INTERNAL) execute(this, executor);
  }
  then(onValue, onError) {
    if (!(this instanceof Promise)) return throwTypeError("|this| is not a Promise");
    const next = newPromise();
    if (HAS_LEADS) noteLead(this, next);
    subscribe(this, () => {
      try {
        if (this.$$state === FULFILLED && typeof onValue === "function")
          resolvePromise(next, onValue($load(this, "value")));
        else if (this.$$state === REJECTED && typeof onError === "function")
          resolvePromise(next, onError(rejectionOf(this)));
        else if (typeof onValue === "function") rejectPromise(next, rejectionOf(this));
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
    return typeof f === "function" && this instanceof Promise ? afterEither(this, f) : this.then();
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
  static withResolvers() {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    let resolve, reject;
    const promise = new Promise((a, b) => void ((resolve = a), (reject = b)));
    return { promise, resolve, reject };
  }
  static all(items) {
    return gather(
      this,
      items,
      (all, p) => p.$$state === REJECTED && rejectPromise(all, rejectionOf(p)),
      (all, list) =>
        fulfill(
          all,
          list.map(p => $load(p, "value")),
        ),
    );
  }
  static allSettled(items) {
    const outcome = p =>
      p.$$state === REJECTED
        ? { status: "rejected", reason: rejectionOf(p) }
        : { status: "fulfilled", value: $load(p, "value") };
    return gather(
      this,
      items,
      () => {},
      (all, list) => fulfill(all, list.map(outcome)),
    );
  }
  static race(items) {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    const first = newPromise();
    try {
      for (const item of items) {
        const promise = toPromise(item);
        subscribe(promise, () => void (first.$$state === PENDING && follow(first, promise)));
      }
    } catch (error) {
      rejectPromise(first, error);
    }
    return first;
  }
  static try(f, ...args) {
    if (objectOnly(this) !== Promise) $unsupported("extending Promise");
    try {
      return toPromise(f(...args));
    } catch (error) {
      return Promise.reject(error);
    }
  }
  static any(items) {
    return $unsupported("this member of Promise");
  }
}
function countSettled(gathering, finish) {
  const { all, promises } = gathering;
  gathering.arrived = (gathering.arrived + 1) | 0;
  if (all.$$state === PENDING && gathering.arrived === promises.length) finish(all, promises);
}
/** `each` may settle the result early. Otherwise `finish` gets all of the promises. */
function gather(C, items, each, finish) {
  if (objectOnly(C) !== Promise) $unsupported("extending Promise");
  const all = newPromise();
  const promises = [];
  // A reaction captures no more than this and its promise. Those that are fulfilled already share theirs.
  const gathering = { all, promises, arrived: 0 };
  const arrive = () => countSettled(gathering, finish);
  try {
    for (const item of items) {
      const promise = toPromise(item);
      $push(promises, promise);
      if (HAS_LEADS) noteLead(promise, all);
      if (promise.$$state === FULFILLED) subscribe(promise, arrive);
      else
        subscribe(promise, () => {
          if (gathering.all.$$state === PENDING) each(gathering.all, promise);
          countSettled(gathering, finish);
        });
    }
  } catch (error) {
    rejectPromise(all, error);
  }
  if (!promises.length && all.$$state === PENDING) finish(all, promises);
  return all;
}
for (const key of Reflect.ownKeys(globalThis.Promise))
  if (!(key in Promise))
    Object.defineProperty(Promise, key, {
      get: () => (__mixed ? engine("get", Promise, key) : $unsupported("this member of Promise")),
    });
tagged(Promise, "Promise");

const iteratorResult = x => ($is(x, "object") ? x : throwTypeError("Iterator result interface is not an object."));
/** Its frame runs for as long as there are requests. A mode is as in Generator. */
class AsyncGenerator {
  constructor() {
    this.$$frame = undefined;
    this.$$requests = [];
    this.$$state = "new";
  }
  next(value) {
    "use frame";
    return requestOf(this, 0, value);
  }
  return(value) {
    "use frame";
    return requestOf(this, 1, value);
  }
  throw(error) {
    "use frame";
    return requestOf(this, 2, error);
  }
  [Symbol.asyncIterator]() {
    return this;
  }
  $$request(mode, value) {
    // An overflow on the way into the frame, or in its answer, would leave it busy for good.
    $needStack();
    const promise = newPromise();
    $push(this.$$requests, { mode, value, promise });
    if (this.$$state === "done" || (this.$$state === "new" && mode)) this.$$drain();
    else if (this.$$state !== "busy") ((this.$$state = "busy"), $call(this.$$frame, undefined));
    // On a borrowed job, the frame would get to this request before anything awaits the first.
    else $push(jobs, () => {});
    return promise;
  }
  $$yield(value) {
    fulfill($shift(this.$$requests).promise, { value, done: false });
    return this.$$requests.length > 0 || ((this.$$state = "waiting"), false);
  }
  $$oldest() {
    return $at(this.$$requests, 0);
  }
  $$sent() {
    const { mode, value } = $at(this.$$requests, 0);
    if (mode === 2) throw value;
    return value;
  }
  $$returns() {
    return $at(this.$$requests, 0).mode === 1;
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
    let given;
    try {
      given = toAwaited($at(this.$$requests, 0).value);
    } catch (error) {
      return this.$$fail(error);
    }
    const promise = given;
    subscribe(promise, () =>
      promise.$$state === FULFILLED ? this.$$finish($load(promise, "value")) : this.$$fail(rejectionOf(promise)),
    );
  }
}
Object.defineProperty(AsyncGenerator.prototype, Symbol.toStringTag, { value: "AsyncGenerator", configurable: true });
const requestOf = (generator, mode, value) =>
  $is(generator, "object") && $hasOwn(generator, "$$requests")
    ? generator.$$request(mode, value)
    : Promise.reject(new TypeError("|this| should be an async generator"));
const closeIfPossible = iterator => iterator.return?.();
const newAsyncGenerator = () => new AsyncGenerator();
function iterateAsync(source) {
  const method = source[Symbol.asyncIterator];
  if (method != null) {
    const iterator = iteratorResult($call(method, source));
    return $is(iterator, "host") ? stepsOfStream(iterator) : iterator;
  }
  const other = source[Symbol.iterator];
  if (typeof other !== "function") throwTypeError("iterable should have an iterator symbol");
  const iterator = iteratorResult($call(other, source));
  if (__open && __mentions.entersContext) return new LiftedSteps(iterator, iterator.next);
  return unbound(lifted(iterator, iterator.next));
}
/** Its methods need no receiver. If a loop passed it to a "next" that may be the engine's, inference would take it for exposed. */
class UnboundIterator {
  constructor(methods) {
    this.next = methods.next;
    this.return = methods.return;
    this.throw = methods.throw;
  }
}
const unbound = methods => (__open ? methods : new UnboundIterator(methods));
const receiverOfSteps = iterator => (iterator instanceof UnboundIterator ? undefined : iterator);
const lifted = (iterator, next) => ({
  next: (...x) => liftedStep(iterator, next, true, ...x),
  return: (...x) => liftedStep(iterator, iterator.return, false, ...x),
  throw: (...x) => liftedStep(iterator, iterator.throw, true, ...x),
});
function returnQuietly(iterator) {
  try {
    closeIfPossible(iterator);
  } catch {}
}
function liftedStep(iterator, method, closes, ...sent) {
  try {
    if (!closes && method == null) return toPromise({ value: sent[0], done: true });
    if (method == null) closeIfPossible(iterator);
    const { done, value } = iteratorResult($call(method, iterator, ...sent));
    const abandon = error => {
      if (closes && !done) returnQuietly(iterator);
      throw error;
    };
    try {
      return $call(Promise.prototype.then, toAwaited(value), value => ({ value, done: !!done }), abandon);
    } catch (error) {
      return abandon(error);
    }
  } catch (error) {
    return Promise.reject(error);
  }
}
