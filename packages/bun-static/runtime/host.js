// The static half of the bridge to the engine. engine.js is the other half. prelude.js explains the notation.
//
// A message to the engine is an operation's name, values, and what is owed to the event loop. One from the engine is an
// operation's number and values. A value is one of the tags of protocol.js and what that tag needs.
//
// "use reserve" gives a function more stack than its callers have, so that an overflow leaves no message half written.
//
// Whatever `send` is given is inferred to be readable, writable and callable with anything that `receive` can return.

/** Once the engine has objects of the program, it runs the event loop and ends the process. */
let engineLeads = false;
let exposesObjects = false;
let announcedJobs = 0;
let nextId = 0;
let sweepAt = 64;
const hostObjects = new Map();
const exposed = new Map();
const exposedIds = new Map();
const shown = new Map();
const shownIds = new Map();
const environments = new Map();
const symbols = new Map();
const symbolIds = new Map();
const takeInteger = () => $c_host_take_number() | 0;
const newId = () => (nextId = (nextId + 1) & 0x7fffffff);

// Questions about primitives, which expose nothing and keep their results typed.

function sendPrimitive(x) {
  "use shared";
  if (typeof x === "number") ($c_host_number(Tag.NUMBER), $c_host_number(x));
  else if (typeof x === "string") ($c_host_number(Tag.STRING), $c_host_text(x));
  else if (typeof x === "bigint") ($c_host_number(Tag.BIGINT), $c_host_text(x.$$value));
  else if ($is(x, "object")) ($c_host_number(Tag.SOME_OBJECT), $c_host_number(+$is(x, "array")));
  else $c_host_number(x === undefined ? Tag.UNDEFINED : x === null ? Tag.NULL : x ? Tag.TRUE : Tag.FALSE);
}
/** The answer as text. */
function ask(what, ...values) {
  if (!__mixed) return $c_sys_trap(what);
  $c_host_text(what);
  for (const value of values) sendPrimitive(value);
  return answer();
}
const withCode = (error, code) => ((error.code = code), error);
function answer() {
  "use shared";
  $c_host_number(0);
  $c_host_switch();
  const error = $c_host_take_text();
  const text = $c_host_take_text();
  if (!error) return text;
  const code = $c_host_take_text();
  if (code) throw withCode(error === "RangeError" ? new RangeError(text) : new TypeError(text), code);
  throw error === "RangeError"
    ? new RangeError(text)
    : error === "SyntaxError"
      ? new SyntaxError(text)
      : new TypeError(text);
}

// BigInt is its decimal digits.

const bigint = digits => (digits === "0" ? $box("zero", digits) : $box("bigint", digits));
function hashOf(key) {
  // A built-in function and the handle to the engine's version of it are one key.
  if (typeof key === "function") return $hash($is(key, "host") || $is(key, "shared") ? 0 : key);
  return $hash(typeof key === "bigint" ? key.$$value : key);
}
const bigintOperators = {};
/** An operator, for operands that may be BigInts. A unary one has a number as its second operand. */
function bigintOperator(op, unary) {
  const compares = op in { lt: 0, le: 0, gt: 0, ge: 0 };
  return (left, right) => {
    const a = toPrimitive(left, op === "+" ? "default" : op === "tostring" ? "string" : "number");
    if (op === "tostring") return textOfPrimitive(a);
    if (op === "tonumber")
      return typeof a !== "bigint"
        ? +a
        : unary
          ? a
          : throwTypeError("Conversion from 'BigInt' to 'number' is not allowed.");
    const b = toPrimitive(right, op === "+" ? "default" : "number");
    if (typeof a !== "bigint" && typeof b !== "bigint") return $operator(a, b, op);
    if (op === "+" && (typeof a === "string" || typeof b === "string")) return textOfPrimitive(a) + textOfPrimitive(b);
    const result = ask("arithmetic on a BigInt", op, a, b, unary);
    return compares ? result === "true" : bigint(result);
  };
}
const textOfPrimitive = x => (typeof x === "bigint" ? x.$$value : `${x}`);
__native(BigInt, function (given) {
  "use call";
  const x = toPrimitive(given, "number");
  return typeof x === "bigint" ? x : bigint(Number.isSafeInteger(x) ? `${x}` : ask("converting to a BigInt", x));
});
implement(BigInt.prototype, {
  toString(radix) {
    return radix === undefined ? this.$$value : ask("this method of a primitive", this, "toString", +radix);
  },
  valueOf() {
    return this;
  },
});

for (const name of ["setBigUint64", "setBigInt64"])
  implement(DataView.prototype, {
    [name](position, given, little) {
      const offset = +position;
      const x = toPrimitive(given, "number");
      const digits =
        typeof x === "number" ? throwTypeError("Invalid argument type in ToBigInt operation") : BigInt(x).$$value;
      const sign = digits[0] === "-" ? -1 : 1;
      let [high, low] = [0, 0];
      for (let i = +(sign < 0); i < digits.length; i++) {
        const sum = low * 10 + sign * ($c_str_code(digits, i) - 48);
        high = (high * 10 + Math.floor(sum / 2 ** 32)) | 0;
        low = sum >>> 0;
      }
      const at = positionIn(this.$$view, offset, 8);
      $c_bytes_set(this.$$view, little ? at : at + 4, 4, +!little, low | 0);
      $c_bytes_set(this.$$view, little ? at + 4 : at, 4, +!little, high);
    },
  });

// Symbols. The key of one is "#" and a well-known name, or "@" and a name in the registry.

const registry = new Map();
function newSymbol(description, key) {
  "use shared";
  const symbol = $c_symbol_new(Symbol.iterator);
  $store(symbol, "description", description);
  $store(symbol, "key", key);
  return symbol;
}
function symbolFor(key, description) {
  "use shared";
  if (!registry.size)
    for (let n = 0, s; (s = $c_symbol_at(Symbol.iterator, n)) !== undefined; n++)
      if (s?.$$key) registry.set(s.$$key, s);
  if (!registry.has(key)) registry.set(key, newSymbol(description, key));
  return registry.get(key) ?? Symbol.iterator;
}
__native(Symbol, function (description) {
  "use call";
  return newSymbol(description === undefined ? undefined : `${description}`, "");
});

// Values

/** `writes` is false for the engine's built-ins that only look at a value. Their objects have negative ids. */
function sender(objects, ids, writes) {
  function sendObject(o) {
    "use reserve";
    if (writes && !$is(o, "typed") && !(o instanceof ArrayBuffer)) exposesObjects = true;
    if (!ids.has(o)) (ids.set(o, writes ? newId() : ~newId()), objects.set(writes ? nextId : ~nextId, o));
    $c_host_number(Tag.STATIC);
    $c_host_number(ids.get(o));
    // Built-ins of the engine do not accept a proxy for the first five, so it makes one of its own.
    if ($is(o, "typed")) sendView(o, o.constructor.name);
    else if (o instanceof DataView && o.$$view) sendView(o.$$view, "DataView");
    else if (o instanceof ArrayBuffer && o.$$bytes) ($c_host_text("buffer"), $c_host_bytes(o.$$bytes));
    else if (o instanceof RegExp && o.$$pattern)
      ($c_host_text("pattern"),
        $c_host_text(o.$$pattern.source),
        $c_host_text(o.$$pattern.flags),
        sendPrimitive(o.$$lastIndex));
    else if (primitiveIn(o) !== undefined) ($c_host_text("primitive"), send(o.$$primitive));
    else if (o instanceof Date) ($c_host_text("date"), $c_host_number(o.$$time));
    else if ($is(o, "closure")) ($c_host_text("closure"), $c_host_text(o.$$name), $c_host_number(o.$$length));
    else if ($is(o, "array")) ($c_host_text("array"), $c_host_number(o.length));
    else $c_host_text(o instanceof Promise ? "promise" : typeof o === "function" ? "function" : "object");
  }
  return x => {
    "use reserve";
    "use shared";
    if ($is(x, "host")) ($c_host_number(Tag.HOST), $c_host_number(x.$$value));
    else if ($is(x, "shared")) ($c_host_number(Tag.SHARED), $c_host_text(x.$$path));
    else if ($is(x, "object")) sendObject(x);
    else if (typeof x !== "symbol") sendPrimitive(x);
    else {
      if (!symbolIds.has(x)) (symbolIds.set(x, newId()), symbols.set(nextId, x));
      $c_host_number(Tag.SYMBOL);
      $c_host_number(symbolIds.get(x));
      $c_host_text(x.$$key);
      sendPrimitive(x.$$description);
    }
  };
}
const send = sender(exposed, exposedIds, true);
const show = sender(shown, shownIds, false);
function sendView(view, name) {
  "use reserve";
  $c_host_text("view");
  $c_host_text(name);
  send(view.buffer);
  $c_host_number(view.byteOffset);
  $c_host_number(view.length);
}
function receive() {
  "use shared";
  const tag = takeInteger();
  if (tag === Tag.NUMBER) return $c_host_take_number();
  if (tag === Tag.STRING) return $c_host_take_text();
  if (tag === Tag.BIGINT) return bigint($c_host_take_text());
  if (tag < Tag.NUMBER) return tag === Tag.UNDEFINED ? undefined : tag === Tag.NULL ? null : tag === Tag.TRUE;
  const id = takeInteger();
  if (tag === Tag.STATIC) return exposed.get(id) ?? $c_sys_trap("the engine keeping an object that it was only shown");
  if (tag === Tag.SYMBOL) {
    const key = $c_host_take_text();
    const description = takeInteger() === Tag.STRING ? $c_host_take_text() : undefined;
    if (symbols.has(id)) return symbols.get(id);
    const symbol = key ? symbolFor(key, description) : newSymbol(description, key);
    symbolIds.set(symbol, id);
    symbols.set(id, symbol);
    return symbol;
  }
  if (tag === Tag.HOST_LARGE) sweepAt = 0;
  if (!hostObjects.has(id)) hostObjects.set(id, tag !== Tag.HOST_FUNCTION ? $box("object", id) : $box("function", id));
  return hostObjects.get(id);
}
/** Lets go of the engine's objects that only the table still counts, each time it has doubled. */
function sweepHostObjects() {
  "use shared";
  if (hostObjects.size < sweepAt) return;
  $c_host_text("release");
  for (let i = 0; i < hostObjects.$$keys.length; i++) {
    if (!isLive(hostObjects, i) || !$c_has_one_owner($at(hostObjects.$$values, i))) continue;
    sendPrimitive($at(hostObjects.$$keys, i));
    hostObjects.delete($at(hostObjects.$$keys, i));
  }
  sweepAt = 2 * hostObjects.size + 64;
  answer();
}

// Requests to the engine

function engine(operation, ...values) {
  "use reserve";
  "use shared";
  $c_host_text(operation);
  for (const value of values) send(value);
  return awaitEngine();
}
function awaitEngine() {
  "use reserve";
  "use shared";
  engineLeads = true;
  for (;;) {
    $c_host_number(2 * (jobs.length - announcedJobs) + (rejections.length > 0));
    announcedJobs = jobs.length;
    $c_host_switch();
    const request = takeInteger();
    const values = [];
    for (let n = takeInteger(); n > 0; n--) $push(values, receive());
    sweepHostObjects();
    if (request === Op.RETURN) return values[0];
    if (request === Op.THROW) throw values[0];
    let result;
    try {
      if (request === Op.INSPECT) {
        const found = inspect(shown.get(values[0]), values[1], values[2], values[3], values[4]);
        ($c_host_text("return"), show(found));
        continue;
      }
      result = serve(request, values);
      $c_host_text("return");
    } catch (error) {
      // Any code may throw these two, so exposing one would make every message in the program unknown.
      if (exposesObjects) result = error;
      else result = error instanceof TypeError || error instanceof RangeError ? copyOfError(error) : error;
      $c_host_text("throw");
    }
    send(result);
  }
}
/** infer.ts calls these for an operation on an object of the engine. The first three have the callee in their own place. */
const ON_HOST = {
  call: function callee(...args) {
    return engine("call", callee, this, ...args);
  },
  read: function callee(...args) {
    return showTo(callee, this, ...args);
  },
  new: function callee(...args) {
    return engine("new", callee, ...args);
  },
  get(_, key) {
    "use shared";
    return engine("get", this, key);
  },
  set(value, key) {
    "use shared";
    engine("set", this, key, value);
  },
  has(_, key) {
    "use shared";
    return !!engine("has", this, key);
  },
  own(_, key) {
    "use shared";
    return !!forward(Object.hasOwn, undefined, this, key);
  },
  delete(_, key) {
    "use shared";
    engine("delete", this, key);
  },
};
/** Calls the engine's own version of a built-in. */
const forward = (f, self, ...args) => engine("call", f, self, ...args);
let showing = 0;
function showTo(f, self, ...args) {
  "use reserve";
  $c_host_text("read");
  for (const value of [f, self, ...args]) show(value);
  showing++;
  try {
    return awaitEngine();
  } finally {
    if (!--showing) (shown.clear(), shownIds.clear());
  }
}
const isArray = x => ($is(x, "host") ? !!forward(Array.isArray, undefined, x) : $is(x, "array"));
const prototypeOf = o => ($is(o, "host") ? forward(Object.getPrototypeOf, undefined, o) : $prototypeOf(o));
/** The body of a function that engine.ts has moved. `variables` reads and writes those around it. */
function runInEngine(unit, variables, isUnique, callee, self, ...args) {
  const id = isUnique ? -isUnique : newId();
  environments.set(id, variables);
  return engine("run", unit, id, callee, self, ...args);
}
/** A built-in comes back from the engine as an object of the engine. */
function strictEquals(a, b) {
  if (typeof a === "bigint") return typeof b === "bigint" && a.$$value === b.$$value;
  if ($is(a, "shared") && $is(b, "shared")) return a.$$path === b.$$path;
  if ($is(a, "host") && $is(b, "shared")) return ask("same", a.$$value, b.$$path) === "true";
  if ($is(a, "shared") && $is(b, "host")) return ask("same", b.$$value, a.$$path) === "true";
  return $operator(a, b, "identical");
}
function instanceOf(o, C) {
  if ($is(C, "host")) return !!engine("instanceof", o, C);
  const custom = objectOnly(C)[Symbol.hasInstance];
  if (custom != null && custom !== Function.prototype[Symbol.hasInstance]) return !!$call(custom, C, o);
  $callable(C);
  const target = C.$$boundTarget;
  if (target !== undefined) return instanceOf(o, target);
  if ($is(C, "ordinary") && !$is(o, "host")) return o instanceof C;
  while ($is(o, "object")) if ((o = prototypeOf(o)) === objectOnly(C.prototype)) return true;
  return false;
}

// Requests from the engine. It walks prototype chains itself.

// prettier-ignore
function callMethod(collection, name, a, b) {
  switch (name) {
    case "get": return collection.get(a);
    case "set": return collection.set(a, b);
    case "add": return collection.add(a);
    case "has": return collection.has(a);
    case "delete": return collection.delete(a);
    case "clear": return collection.clear();
    case "forEach": return collection.forEach(a, b);
    case "keys": return collection.keys();
    case "values": return collection.values();
    case "entries": return collection.entries();
  }
  return collection.size;
}
function serve(request, values) {
  "use shared";
  const [o, name, value] = values;
  switch (request) {
    case Op.JOB:
      announcedJobs--;
      return void (jobs.length && $shift(jobs)());
    case Op.REJECTIONS:
      for (const promise of rejections.splice(0)) if (!promise.$$handled) engine("reject", promise.$$reason);
      return;
    case Op.RELEASE:
      return void (exposedIds.delete(exposed.get(o)), exposed.delete(o), environments.delete(o));
    case Op.VARIABLE:
      return environments.get(o)(name, values.length > 2, value);
    case Op.NOW:
      return $c_sys_clock(1);
    case Op.FAIL:
      return typeof o === "string" && $c_sys_trap(o);
  }
  if (o instanceof Promise) {
    // Unless the program subscribes too, a rejection is for the engine's promise to report.
    const handled = o.$$handled || 1;
    subscribe(o, () =>
      engine(
        "settle",
        name,
        o.$$handled === true,
        o.$$state === FULFILLED,
        o.$$state === FULFILLED ? $load(o, "value") : o.$$reason,
      ),
    );
    return void (o.$$handled = handled);
  }
  const object = wrapped(o);
  switch (request) {
    case Op.CALL:
      return $call(object, name, ...tail(values, 2));
    case Op.NEW:
      return $is(object, "constructor") ? new object(...tail(values, 1)) : throwNoConstructor();
    case Op.SOURCE:
      return typeof object === "function" ? object.$$source : badReceiver();
    case Op.FREEZE:
      return $freeze(object, typeof name === "number" ? name & 7 : 0);
    case Op.METHOD:
      return callMethod(
        object instanceof Map
          ? object
          : object instanceof Set
            ? object
            : object instanceof WeakMap
              ? object
              : object instanceof WeakSet
                ? object
                : undefined,
        name,
        value,
        values[3],
      );
  }
  const key = keyOnly(name);
  if (request === Op.RESTRICT) return void $attributes(object, key, typeof value === "number" ? value & 7 : 0);
  if (request === Op.ACCESSOR) {
    const found = $raw("describe", object, key);
    return found instanceof Accessor ? (value ? found.$$set : found.$$get) : undefined;
  }
  if (request !== Op.SET && request !== Op.DEFINE && request !== Op.DELETE) return readExposed(request, object, key);
  if (request === Op.DELETE) delete object[key];
  else if (request === Op.SET) object[key] = value;
  else {
    if ($hasOwn(object, key) && $attributes(object, key)) $attributes(object, key, 0);
    const flags = values[3];
    if (values.length > 4 && !__mentions.defining) cannot("the engine defining an accessor on a static object");
    $define(object, key, __mentions.defining && values.length > 4 ? new Accessor(value, values[4]) : value);
    if (typeof flags === "number") $attributes(object, key, flags & 7);
  }
}
const cannot = what => $c_sys_trap(what);
const keyOnly = x => (typeof x === "string" ? x : typeof x === "symbol" ? x : typeof x === "number" ? x : "");
// Each of these exists twice, so that what is only shown does not mix with what is exposed.
const onlyWrapped = () => o => {
  if (
    !$is(o, "object") ||
    $is(o, "host") ||
    $is(o, "typed") ||
    o instanceof DataView ||
    o instanceof ArrayBuffer ||
    o instanceof RegExp ||
    o instanceof Date ||
    o instanceof Promise
  )
    return $c_sys_trap("this request of the engine");
  return o;
};
const reader = () => (request, o, key) => {
  if (request === Op.PROTOTYPE) return $prototypeOf(o);
  if (request === Op.IS_CLOSED) return !!($attributes(o, undefined) & 16);
  if (request === Op.GET) return key === "length" ? o.length : o[key];
  if (request === Op.FLAGS) return $hasOwn(o, key) ? wrapperFlags(flagsOf(o, key), $raw("peek", o, key)) : -1;
  const names = [];
  $keys(names, o, 2);
  return hostOnly(engine("list", ...names, ...ownSymbols(o)));
};
const wrapperFlags = (flags, found) =>
  found instanceof Accessor ? (found.$$set ? flags & ~READ_ONLY : flags) | ACCESSOR : flags;
const hostOnly = x => ($is(x, "host") ? x : undefined);
const [wrapped, wrappedShown, readExposed, readShown] = [onlyWrapped(), onlyWrapped(), reader(), reader()];
const CUSTOM_INSPECT = Symbol.for("nodejs.util.inspect.custom");
function inspect(subject, request, name, a, b) {
  "use shared";
  if (subject instanceof Promise)
    return subject.$$state === FULFILLED
      ? [true, $load(subject, "value")]
      : subject.$$state === REJECTED && [false, subject.$$reason];
  const o = wrappedShown(subject);
  if (request === Op.METHOD) return o instanceof Map ? [...o] : o instanceof Set ? [...o] : undefined;
  if (request === Op.CALL) return o[CUSTOM_INSPECT](keyOnly(name), hostOnly(a), hostOnly(b));
  if (request === Op.CONVERT)
    return name === "toJSON"
      ? o.toJSON("")
      : toPrimitiveOrSymbol(o, name === "toString" || a === "string" ? "string" : "number");
  return readShown(request, o, keyOnly(name));
}

// A date is a number. The engine does what these functions answer NaN to, and most of the text.

const DAY = 86400000;
const DATE_FIELDS = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds", "Day"];
const zoneOffset = time => (__mentions.timeZone ? NaN : $c_sys_zone_offset(time));
const quotient = (a, b) => (a / b) | 0;
function dateField(time, field) {
  "use shared";
  if (!(time >= 0 && time < 2e14)) return NaN;
  const days = quotient(time, DAY);
  const ms = (time - days * DAY) | 0;
  if (field > 2)
    return field === 3
      ? quotient(ms, 3600000)
      : field === 4
        ? quotient(ms, 60000) % 60
        : field === 5
          ? quotient(ms, 1000) % 60
          : field === 6
            ? ms % 1000
            : (days + 4) % 7;
  // https://howardhinnant.github.io/date_algorithms.html#civil_from_days
  const inEra = (days + 719468) % 146097;
  const year = quotient(inEra - quotient(inEra, 1460) + quotient(inEra, 36524) - quotient(inEra, 146096), 365);
  const inYear = inEra - (365 * year + (year >> 2) - quotient(year, 100));
  const sinceMarch = quotient(5 * inYear + 2, 153);
  return field === 2
    ? inYear - quotient(153 * sinceMarch + 2, 5) + 1
    : field
      ? (sinceMarch + 2) % 12
      : year + 400 * quotient(days + 719468, 146097) + +(sinceMarch > 9);
}
function timeFrom(fields, isLocal) {
  const [given, month = 0, day = 1, hours = 0, minutes = 0, seconds = 0, ms = 0] = fields;
  const months = given * 12 + month - 2;
  if (!fields.every(n => n === (n | 0)) || !(given > 99 && months > 0 && months < 1e5)) return NaN;
  const year = quotient(months, 12);
  const days =
    365 * year +
    (year >> 2) -
    quotient(year, 100) +
    quotient(year, 400) +
    quotient(153 * (months % 12) + 2, 5) +
    day -
    719469;
  const clock = ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
  const time = Math.abs(days) < 1e7 && Math.abs(clock) < 1e14 ? days * DAY + clock : NaN;
  if (!isLocal) return time;
  const offset = zoneOffset(time - DAY);
  return offset === zoneOffset(time + DAY) ? time - offset : NaN;
}
const orAsk = (found, what, ...args) => (found === found ? found : +ask(what, ...args));
function parseDate(text) {
  "use shared";
  const match =
    !__mentions.lastMatch &&
    /^(\d{4})-(\d\d)-(\d\d)(?:T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{3}))?Z)?$/.exec(text);
  const time = match
    ? timeFrom(
        match.slice(1).map((n, i) => +(n ?? 0) - +(i === 1)),
        false,
      )
    : NaN;
  return orAsk(match && dateField(time, 1) === match[2] - 1 ? time : NaN, "making a date", "parse", text);
}
function textOfDate(time, isISO) {
  "use shared";
  const two = n => (n < 10 ? `0${n}` : `${n}`);
  const [year, month, day] = [dateField(time, 0), dateField(time, 1), two(dateField(time, 2))];
  const clock = `${two(dateField(time, 3))}:${two(dateField(time, 4))}:${two(dateField(time, 5))}`;
  if (isISO) return `${year}-${two(month + 1)}-${day}T${clock}.${`${dateField(time, 6)}`.padStart(3, "0")}Z`;
  return `${"SunMonTueWedThuFriSat".substr(3 * dateField(time, 7), 3)}, ${day} ${"JanFebMarAprMayJunJulAugSepOctNovDec".substr(3 * month, 3)} ${year} ${clock} GMT`;
}
const clipTime = time => (Math.abs(time) <= 8.64e15 ? Math.trunc(time) + 0 : NaN);
const timeOfFields = (how, fields) => orAsk(timeFrom(fields, how === "new"), "making a date", how, ...fields);

function Date(...args) {
  $runtimeOnly();
  if (!__mixed) $unsupported("the host API Date");
  if (!(this instanceof Date)) return ask("this method of a date", now(), "toString");
  const [first] = args;
  const x = !args.length
    ? now()
    : first instanceof Date
      ? first.$$time
      : toPrimitive(first, $is(first, "host") ? "number" : "default");
  this.$$time =
    args.length > 1
      ? timeOfFields("new", [+x, ...tail(args, 1).map(n => +n)])
      : typeof x === "string"
        ? parseDate(x)
        : clipTime(+x);
}
const timeOf = date => date?.$$time ?? throwTypeError("Type error");
const hidden = value => ({ value, writable: true, configurable: true });
for (const name of Object.getOwnPropertyNames(globalThis.Date.prototype).filter(name => name !== "constructor")) {
  const kind = /^(getTime|valueOf)$/.test(name) ? "time" : /^(toJSON|toLocale|get|set|to)/.exec(name)[0];
  const field = DATE_FIELDS.indexOf(name.replace(/^[gs]et(UTC)?/, ""));
  const [isField, isLocal, isPlainText] = [field >= 0, !name.includes("UTC"), /^to(ISO|UTC|GMT)/.test(name)];
  const { [name]: method } = {
    [name](...args) {
      if ($is(this, "host")) return forward(method, this, ...args);
      if (kind === "toJSON") return isFinite(this) ? this.toISOString() : null;
      const time = timeOf(this);
      if (kind === "time") return time;
      if (name === "toTemporalInstant" || (kind === "toLocale" && args.length)) return showTo(method, this, ...args);
      if (isPlainText && dateField(time, 7) >= 0) return textOfDate(time, name === "toISOString");
      if (name === "setTime") return (this.$$time = clipTime(+args[0]));
      if (name === "getTimezoneOffset") return orAsk(0 - zoneOffset(time) / 60000, "this method of a date", time, name);
      if (isField) {
        const shifted = isLocal ? time + zoneOffset(time) : time;
        if (kind === "get")
          return time === time ? orAsk(dateField(shifted, field), "this method of a date", time, name) : NaN;
        const given = args.slice(0, (field < 3 ? 3 : 7) - field).map(n => +n);
        const fields = [0, 1, 2, 3, 4, 5, 6].map(n =>
          n >= field && n - field < given.length ? +given[n - field] : n === field ? NaN : dateField(shifted, n),
        );
        return (this.$$time = orAsk(timeFrom(fields, isLocal), "this method of a date", time, name, ...given));
      }
      if (kind === "set") return (this.$$time = +ask("this method of a date", time, name, ...args.map(n => +n)));
      return kind === "get" ? +ask("this method of a date", time, name) : ask("this method of a date", time, name);
    },
  };
  Object.defineProperty(Date.prototype, name, hidden(method));
}
Object.defineProperty(
  Date.prototype,
  Symbol.toPrimitive,
  hidden(function (hint) {
    return hint === "number" ? this.valueOf() : this.toString();
  }),
);
globalThis.Date = Object.defineProperties(Date, {
  length: { value: 7 },
  now: hidden(now),
  parse: hidden(text => parseDate(`${text}`)),
  UTC: hidden((...args) =>
    timeOfFields(
      "UTC",
      args.map(n => +n),
    ),
  ),
});

async function collectAsync(items, f, self) {
  if (f !== undefined) $callable(f);
  const out = [];
  for await (const item of (items[Symbol.asyncIterator] ?? items[Symbol.iterator]) ? items : Array.from(items))
    $push(out, f ? await $call(f, self, item, out.length) : item);
  return out;
}
// During the build, the real one would make a promise that is not the prelude's.
Array.fromAsync = function fromAsync(items, f = undefined, self) {
  $runtimeOnly();
  return collectAsync(items, f, self);
};

// The arguments that a built-in of the prelude looks into.
for (const [holder, names] of [
  [
    Object,
    "keys values entries assign freeze seal preventExtensions create defineProperty defineProperties setPrototypeOf isFrozen isExtensible",
  ],
  [Object, "getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols"],
  [Reflect, "getOwnPropertyDescriptor ownKeys setPrototypeOf preventExtensions"],
  [String.prototype, "match matchAll replace replaceAll search split includes startsWith endsWith"],
  [
    globalThis,
    "RegExp DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array",
  ],
  [ArrayBuffer, "isView"],
  [Error, "captureStackTrace"],
  [{ isMap, isSet, isTypedArray }, "isMap isSet isTypedArray"],
])
  for (const name of names.split(" ")) __inspects(holder[name], 0);

const opaques = new Map();
/**
 * Called by the compiler: what a computed key finds in place of a member of a built-in prototype.
 * A few classes stand for all of them, so that a table which may be asked for "constructor" gains two types rather than twelve.
 */
function opaque(original, key, holder) {
  if (opaques.has(original)) return opaques.get(original);
  const member =
    key === "__proto__" || key === "prototype"
      ? original === Object.prototype
        ? Object.defineProperty({ $$inherited: "Object.prototype" }, "__proto__", { value: null })
        : { $$inherited: "a built-in prototype" }
      : Object.assign(
          Object.create(Function.prototype, { name: { value: original.name }, length: { value: original.length } }),
          {
            $$inherited: holder === Object.prototype ? "a method of Object.prototype" : "a built-in method",
            $$source: `function ${original.name}() { [native code] }`,
          },
        );
  __alias(member, original);
  opaques.set(original, member);
  return member;
}
const callInherited = function callee(x) {
  "use rare";
  // prettier-ignore
  switch (callee.name) {
    case "Object": return Object(x);
    case "valueOf": return toObject(this);
    case "toString": return `[object ${builtinTag(this)}]`;
    case "toLocaleString": return `${toObject(this)}`;
    case "hasOwnProperty": return hasOwn(this, x);
    case "propertyIsEnumerable": return Object.prototype.propertyIsEnumerable.call(this, x);
    case "isPrototypeOf": return Object.prototype.isPrototypeOf.call(this, x);
  }
  if (this == null || callee.name.startsWith("__define")) throwTypeError("invalid getter usage");
};
const constructInherited = function callee(x) {
  return callee.name === "Object" ? Object(x) : throwNoConstructor();
};
