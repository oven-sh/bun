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
  else $c_host_number(x === undefined ? Tag.UNDEFINED : x === null ? Tag.NULL : x ? Tag.TRUE : Tag.FALSE);
}
/** The answer as text. */
function ask(what, ...values) {
  if (!__mixed) return $c_sys_trap(what);
  $c_host_text(what);
  for (const value of values) sendPrimitive(value);
  return answer();
}
function answer() {
  "use shared";
  $c_host_number(0);
  $c_host_switch();
  const error = $c_host_take_text();
  const text = $c_host_take_text();
  if (!error) return text;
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
    const a = toPrimitive(left, op === "+" ? "default" : "number");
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
    else if (o instanceof Date) ($c_host_text("date"), $c_host_number(o.$$time));
    else if ($is(o, "closure")) ($c_host_text("closure"), $c_host_text(o.$$name), $c_host_number(o.$$length));
    else
      $c_host_text(
        o instanceof Promise ? "promise" : typeof o === "function" ? "function" : $is(o, "array") ? "array" : "object",
      );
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
    case Op.FREEZE:
      return $freeze(object);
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
  if (request !== Op.SET && request !== Op.DEFINE && request !== Op.DELETE) return readExposed(request, object, key);
  if ($is(object, "indexed")) {
    if (typeof key === "number")
      request === Op.DELETE ? delete object[key & 0x7fffffff] : (object[key & 0x7fffffff] = value);
    else if (key === "length") object.length = arrayLength(typeof value === "number" ? value : NaN);
    else $c_sys_trap("the engine changing a named property of a static array");
  } else if (request === Op.DELETE) delete object[key];
  else if (request === Op.SET) object[key] = value;
  else {
    if ($hasOwn(object, key) && $attributes(object, key)) $attributes(object, key, 0);
    $define(object, key, value);
    const flags = values[3];
    if (typeof flags === "number") $attributes(object, key, flags & 7);
  }
}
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
  if (request !== Op.KEYS) {
    if (!$is(o, "indexed"))
      return request === Op.GET
        ? o[key]
        : $hasOwn(o, key)
          ? wrapperFlags($attributes(o, key), $raw("peek", o, key))
          : -1;
    if (typeof key === "number")
      return request === Op.GET ? o[key & 0x7fffffff] : $hasOwn(o, key & 0x7fffffff) ? $attributes(o, key) : -1;
    if (key === "length") return request === Op.GET ? o.length : UNLISTED | PERMANENT | $attributes(o, undefined);
  }
  const names = [];
  $keys(names, o, 2);
  if (request === Op.KEYS) return hostOnly(engine("list", ...names, ...ownSymbols(o)));
  if (request === Op.FLAGS) return names.includes(key) ? $attributes(o, key) : -1;
  return !$is(o, "indexed")
    ? undefined
    : key === "index"
      ? o.index
      : key === "input"
        ? o.input
        : key === "groups"
          ? o.groups
          : key === "raw"
            ? o.raw
            : $c_sys_trap("the engine reading a named property of a static array");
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
  return readShown(request, o, keyOnly(name));
}

// A date is a number. The engine does the calendar.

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
    args.length < 2 && Number.isInteger(x) && Math.abs(x) <= 8.64e15
      ? +x + 0
      : +ask("making a date", "new", x, ...tail(args, 1).map(n => +n));
}
const timeOf = date => date?.$$time ?? throwTypeError("Type error");
const hidden = value => ({ value, writable: true, configurable: true });
for (const name of Object.getOwnPropertyNames(globalThis.Date.prototype).filter(name => name !== "constructor")) {
  const kind = /^(getTime|valueOf)$/.test(name) ? "time" : /^(toJSON|toLocale|get|set|to)/.exec(name)[0];
  const { [name]: method } = {
    [name](...args) {
      if ($is(this, "host")) return forward(method, this, ...args);
      if (kind === "toJSON") return isFinite(this) ? this.toISOString() : null;
      const time = timeOf(this);
      if (kind === "time") return time;
      if (name === "toTemporalInstant" || (kind === "toLocale" && args.length)) return showTo(method, this, ...args);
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
  now: hidden(now),
  parse: hidden(text => +ask("making a date", "parse", `${text}`)),
  UTC: hidden((...args) => +ask("making a date", "UTC", ...args.map(n => +n))),
});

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

/** One class stands for these, so that a table which may be asked for "constructor" gains one type rather than eleven. */
function inheritedMembers() {
  return new Map(
    Object.getOwnPropertyNames(Object.prototype)
      .filter(key => key !== "__proto__")
      .map(key => {
        const f = Object.prototype[key];
        const member = Object.create(Function.prototype, { name: { value: f.name }, length: { value: f.length } });
        __alias(Object.assign(member, { $$inherited: true, $$source: `${f}` }), f);
        return [key, member];
      }),
  );
}
