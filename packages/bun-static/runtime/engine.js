// The engine's half of the bridge, which AOT compiles together with the functions that could not be static.
// It starts when the static program first needs it. host.js describes the messages.

function bridge(roots, units) {
  const { exchange, collect, newArray, setKnownLength } = process.binding("static_tier");
  const firstArray = newArray(new Proxy([], {}));
  const hostObjects = new Map();
  const hostIds = new Map();
  const symbols = new Map();
  const symbolIds = new Map();
  const wrappers = new Map();
  const shown = new Map();
  /** What a date was when it was last sent. */
  const times = new WeakMap();
  const staticIds = new WeakMap();
  const proxies = new WeakSet();
  const shared = new Map();
  const instances = new Map();
  const collected = new FinalizationRegistry(id => {
    if (wrappers.get(id)?.deref()) return;
    wrappers.delete(id);
    request(Op.RELEASE, id);
  });
  const { isArrayBuffer } = require("node:util/types");
  let nextId = 0;
  let sentBytes = 0;
  let reading = 0;
  let checksRejections = false;
  const isShown = o => staticIds.get(o) < 0;
  const fail = what => request(Op.FAIL, what);

  // Values

  function encode(out, x) {
    if (typeof x === "number") out.push(Tag.NUMBER, x);
    else if (typeof x === "string") out.push(Tag.STRING, x);
    else if (typeof x === "bigint") out.push(Tag.BIGINT, `${x}`);
    else if (typeof x === "boolean" || x == null)
      out.push(x === undefined ? Tag.UNDEFINED : x === null ? Tag.NULL : x ? Tag.TRUE : Tag.FALSE);
    else if (typeof x === "symbol") {
      if (!symbolIds.has(x)) (symbolIds.set(x, ~symbols.size), symbols.set(~symbols.size, x));
      const name = x.description?.slice("Symbol.".length);
      out.push(
        Tag.SYMBOL,
        symbolIds.get(x),
        Symbol.keyFor(x) !== undefined
          ? `@${x.description}`
          : Object.hasOwn(Symbol, name) && Symbol[name] === x
            ? `#${name}`
            : "",
      );
      encode(out, x.description);
    } else if (staticIds.has(x)) out.push(Tag.STATIC, staticIds.get(x));
    else if (adapted.has(x)) encode(out, adapted.get(x));
    else {
      let tag = typeof x === "function" ? Tag.HOST_FUNCTION : Tag.HOST;
      if (!hostIds.has(x)) {
        hostIds.set(x, (nextId = (nextId + 1) | 0));
        hostObjects.set(nextId, x);
        if ((ArrayBuffer.isView(x) || isArrayBuffer(x)) && (sentBytes += x.byteLength) > 16 << 20)
          ((tag = Tag.HOST_LARGE), (sentBytes = 0));
      }
      out.push(tag, hostIds.get(x));
    }
  }
  function decode(next) {
    const tag = next();
    if (tag < Tag.NUMBER) return tag === Tag.UNDEFINED ? undefined : tag === Tag.NULL ? null : tag === Tag.TRUE;
    const x = next();
    switch (tag) {
      case Tag.BIGINT:
        return BigInt(x);
      case Tag.SOME_OBJECT:
        return x ? [] : {};
      case Tag.HOST:
        return hostObjects.get(x);
      case Tag.SHARED:
        return INSPECTORS.has(builtin(x)) ? adapt(builtin(x)) : builtin(x);
      case Tag.STATIC:
        return wrap(x, next);
      case Tag.SYMBOL: {
        const [key, description] = [next(), decode(next)];
        if (!symbols.has(x))
          symbols.set(x, !key ? Symbol(description) : key[0] === "@" ? Symbol.for(description) : Symbol[key.slice(1)]);
        symbolIds.set(symbols.get(x), x);
        return symbols.get(x);
      }
    }
    return x;
  }
  // A stand-in has accessors where the real object has data.
  const accessor = (o, key, how) =>
    function (value) {
      return how === "get" ? Reflect.get(o, key, this) : Reflect.set(o, key, value, this);
    };
  /** Follows a path of snapshot.ts. */
  function builtin(path) {
    if (shared.has(path)) return shared.get(path);
    const [root, ...steps] = JSON.parse(path);
    let o = roots.get(root)();
    if (/^node:(assert|util|v8)/.test(root))
      for (const key of Object.keys(o)) if (INSPECTING.test(key)) INSPECTORS.add(o[key]);
    for (const [how, name] of steps) {
      const key = name?.symbol ? (Symbol[name.symbol.slice("Symbol.".length)] ?? Symbol.for(name.symbol)) : name;
      o =
        how === "value"
          ? o[key]
          : how === "new"
            ? new o(...name)
            : how === "prototype"
              ? Object.getPrototypeOf(o)
              : accessor(o, key, how);
    }
    if (path.startsWith('["node:util",["value","types"],')) INSPECTORS.add(o);
    shared.set(path, o);
    return o;
  }
  function wrap(id, next) {
    const known = id < 0 ? shown.get(id) : wrappers.get(id)?.deref();
    const kind = next();
    let o = known;
    if (kind === "view") {
      const [name, buffer, offset, length] = [next(), decode(next), next(), next()];
      o ??= name === "Buffer" ? Buffer.from(buffer, offset, length) : new globalThis[name](buffer, offset, length);
    } else if (kind === "buffer") {
      const buffer = next();
      o ??= buffer;
    } else if (kind === "pattern") {
      const [source, flags] = [next(), next()];
      (o ??= new RegExp(source, flags)).lastIndex = decode(next);
    } else if (kind === "primitive") {
      const value = decode(next);
      o ??= Object(value);
    } else if (kind === "date") {
      const time = next();
      if (!Object.is(times.get((o ??= new Date())), time)) times.set(o, o.setTime(time));
    } else if (kind === "closure") {
      const [name, length] = [next(), next()];
      o ??= new Wrapper(
        Object.defineProperties(function () {}.bind(), { name: { value: name }, length: { value: length } }),
        true,
      ).proxy;
    } else if (kind === "array") setKnownLength((o ??= new Wrapper([], false).proxy), next());
    else if (kind !== "promise") o ??= new Wrapper(kind === "function" ? function () {}.bind() : {}, false).proxy;
    if (known) return known;
    const deferred = kind === "promise" && Promise.withResolvers();
    o ??= deferred.promise;
    staticIds.set(o, id);
    if (deferred) unsubscribed.push(deferred);
    if (id < 0) return (shown.set(id, o), o);
    wrappers.set(id, new WeakRef(o));
    allowance -= WRAPPER_BYTES + (kind === "buffer" ? o.byteLength : 0);
    collected.register(o, id, wrappers.get(id));
    return o;
  }
  const [WRAPPER_BYTES, LEAST_ALLOWANCE] = [512, 32 << 20];
  let allowance = LEAST_ALLOWANCE;
  function releaseWrappers() {
    allowance = LEAST_ALLOWANCE + collect();
    for (const [id, reference] of wrappers)
      if (!reference.deref()) (wrappers.delete(id), collected.unregister(reference), request(Op.RELEASE, id));
  }
  const unsubscribed = [];
  function follow(deferred) {
    const state = request(Op.THEN, deferred.promise, deferred);
    if (state) OPERATIONS.settle(deferred, true, ...unwrapped([state[0], state[1]], PRINTED_DEPTH));
  }

  // A static object, as the engine sees it. Its state stays static. The target only has what a proxy's invariants need.

  const keyOf = key =>
    typeof key === "string" && key.charCodeAt(0) < 58 && `${key & 0x7fffffff}` === key ? +key : key;
  const COLLECTIONS = [Map, Set, WeakMap, WeakSet].map(C => C.prototype);
  const methods = new Map();
  for (const proto of COLLECTIONS)
    for (const name of ["get", "set", "add", "has", "delete", "clear", "forEach", "keys", "values", "entries"])
      if (name in proto)
        methods.set(proto[name], function (a, b) {
          return proxies.has(this) ? request(Op.METHOD, this, name, a, b) : proto[name].call(this, a, b);
        });
  for (const name of "union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom".split(
    " ",
  ))
    methods.set(Set.prototype[name], function (other) {
      return Set.prototype[name].call(proxies.has(this) ? new Set(request(Op.METHOD, this, "values")) : this, other);
    });
  for (const proto of [Map.prototype, WeakMap.prototype])
    for (const name of ["getOrInsert", "getOrInsertComputed"])
      methods.set(proto[name], function (key, x) {
        if (!proxies.has(this)) return proto[name].call(this, key, x);
        if (!request(Op.METHOD, this, "has", key))
          request(Op.METHOD, this, "set", key, name === "getOrInsert" ? x : x(key));
        return request(Op.METHOD, this, "get", key);
      });
  function sourceText() {
    return proxies.has(this) ? request(Op.SOURCE, this) : Function.prototype.toString.call(this);
  }
  function accessorOf(holder, key, isSetter) {
    if (!isShown(holder)) return request(Op.ACCESSOR, holder, keyOf(key), isSetter);
    return function () {
      return request(Op.GET, proxies.has(this) ? this : holder, keyOf(key));
    };
  }
  const hasSetter = (o, key) => !!o && !!Object.prototype.__lookupSetter__.call(o, key);
  class Wrapper {
    #prototype;
    /** The target, once it has a copy of every key. Static code may still delete one. */
    #closed;
    constructor(target, isClosure) {
      this.isClosure = isClosure;
      const proxy = new Proxy(target, this);
      proxies.add((this.proxy = Array.isArray(target) ? newArray(proxy, firstArray) : proxy));
    }
    #length() {
      return setKnownLength(this.proxy, request(Op.GET, this.proxy, "length"));
    }
    #isImplicit(key) {
      return this.isClosure && (key === "name" || key === "length" || key === "prototype");
    }
    #flags(key) {
      const flags = request(Op.FLAGS, this.proxy, keyOf(key));
      if (flags < 0) delete this.#closed?.[key];
      return flags;
    }
    getPrototypeOf() {
      return (this.#prototype ??= request(Op.PROTOTYPE, this.proxy));
    }
    setPrototypeOf(_, prototype) {
      return prototype === this.getPrototypeOf() || fail("the engine changing the prototype of a static object");
    }
    getOwnPropertyDescriptor(target, key) {
      if (this.#isImplicit(key)) return Reflect.getOwnPropertyDescriptor(target, key);
      const flags = this.#flags(key);
      if (flags < 0) return;
      const d = { enumerable: !(flags & 1), configurable: !(flags & 4) };
      if (flags & 8)
        Object.assign(d, {
          get: accessorOf(this.proxy, key, false),
          set: flags & 2 ? undefined : accessorOf(this.proxy, key, true),
        });
      else Object.assign(d, { value: request(Op.GET, this.proxy, keyOf(key)), writable: !(flags & 2) });
      if (d.configurable) return d;
      Reflect.defineProperty(target, key, d);
      return Reflect.getOwnPropertyDescriptor(target, key);
    }
    has(target, key) {
      if (this.#isImplicit(key)) return key in target;
      return this.#flags(key) >= 0 || (!!this.getPrototypeOf() && key in this.getPrototypeOf());
    }
    get(target, key, receiver) {
      if (this.#isImplicit(key)) return target[key];
      if (key === "length" && Array.isArray(target)) return this.#length();
      const flags = this.#flags(key);
      if (flags >= 0)
        return flags & 8
          ? Reflect.apply(accessorOf(this.proxy, key, false) ?? (() => {}), receiver, [])
          : request(Op.GET, this.proxy, keyOf(key));
      const prototype = this.getPrototypeOf();
      if (key === "toString" && prototype === Function.prototype && !isShown(this.proxy)) return sourceText;
      if (key === "stack" && receiver instanceof Error) return Error.prototype.toString.call(receiver);
      if (!COLLECTIONS.includes(prototype)) return prototype ? Reflect.get(prototype, key, receiver) : undefined;
      if (key === "size") return request(Op.METHOD, receiver, key);
      const member = Reflect.get(prototype, key, receiver);
      return methods.get(member) ?? member;
    }
    set(target, key, value, receiver) {
      if (this.#isImplicit(key))
        return key === "prototype" && fail("the engine replacing .prototype of a static closure");
      const flags = this.#flags(key);
      // The engine would not ask an array to define a name.
      if (flags < 0 && receiver === this.proxy && Array.isArray(target) && !hasSetter(this.getPrototypeOf(), key))
        return this.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
      if (flags < 0) return Reflect.set(this.getPrototypeOf() ?? { __proto__: null }, key, value, receiver);
      if (flags & 2) return false;
      if (!(flags & 8) && receiver !== this.proxy) return Reflect.set({ __proto__: null }, key, value, receiver);
      flags & 8
        ? Reflect.apply(accessorOf(this.proxy, key, true), receiver, [value])
        : request(Op.SET, this.proxy, keyOf(key), value);
      if (key === "length" && Array.isArray(target)) this.#length();
      return true;
    }
    defineProperty(target, key, given) {
      const old = this.getOwnPropertyDescriptor(target, key);
      if (!old && !this.isExtensible(target)) return false;
      const model = old ? Object.defineProperty({}, key, old) : {};
      if (!Reflect.defineProperty(model, key, given)) return false;
      const d = Object.getOwnPropertyDescriptor(model, key);
      const same = name => !!old && Object.is(old[name], d[name]);
      const flags = !d.enumerable | (d.writable ? 0 : 2) | (d.configurable ? 0 : 4);
      if (Object.keys(d).every(same)) return true;
      if (this.#isImplicit(key)) return Reflect.defineProperty(target, key, d);
      if (!("value" in d) && old && "get" in old && same("get") && same("set"))
        request(Op.RESTRICT, this.proxy, keyOf(key), d.set ? flags & ~2 : flags);
      else if (!("value" in d)) {
        if (Array.isArray(target) && typeof keyOf(key) === "number") fail("an array element with attributes");
        request(Op.DEFINE, this.proxy, keyOf(key), d.get, flags, d.set);
      } else if (d.writable && ["writable", "enumerable", "configurable"].every(same))
        request(Op.SET, this.proxy, keyOf(key), d.value);
      // Sealing and freezing come here element by element, and an array has one set of attributes for all of them.
      else if (flags && Array.isArray(target) && (typeof keyOf(key) === "number" || key === "length"))
        same("value") && same("enumerable") && !d.configurable && !this.isExtensible(target)
          ? request(Op.FREEZE, this.proxy, flags & 6)
          : fail("an array element with attributes");
      else request(Op.DEFINE, this.proxy, keyOf(key), d.value, flags);
      if (Array.isArray(target)) this.#length();
      return d.configurable || Reflect.defineProperty(target, key, d);
    }
    deleteProperty(target, key) {
      const flags = this.#isImplicit(key) ? -1 : this.#flags(key);
      if (flags >= 0 && flags & 4) return false;
      if (flags >= 0) request(Op.DELETE, this.proxy, keyOf(key));
      return Reflect.deleteProperty(target, key);
    }
    ownKeys(target) {
      if (this.#closed) for (const key of Reflect.ownKeys(target)) this.#isImplicit(key) || this.#flags(key);
      const keys = this.isClosure ? Reflect.ownKeys(target) : [];
      if (Array.isArray(target)) {
        for (let n = 0, { length } = this.proxy; n < length; n++) if (this.#flags(n) >= 0) keys.push(`${n}`);
        keys.push("length");
      }
      return [...new Set(keys.concat(request(Op.KEYS, this.proxy)))];
    }
    isExtensible(target) {
      if (this.#closed) return false;
      if (!request(Op.IS_CLOSED, this.proxy)) return true;
      for (const key of this.ownKeys(target))
        Reflect.defineProperty(target, key, this.getOwnPropertyDescriptor(target, key));
      this.#closed = target;
      return !Object.preventExtensions(Object.setPrototypeOf(target, this.getPrototypeOf()));
    }
    preventExtensions(target) {
      request(Op.FREEZE, this.proxy, 0);
      return !this.isExtensible(target);
    }
    apply(_, self, args) {
      if (!isShown(this.proxy)) return request(Op.CALL, this.proxy, self, ...args);
      const name = [util().inspect.custom, "toString", "valueOf", "toJSON", Symbol.toPrimitive].find(
        key => self?.[key] === this.proxy,
      );
      if (!name) fail("the engine calling a function that it was only shown");
      return unwrapped([
        name === util().inspect.custom ? request(Op.CALL, self, ...args) : request(Op.CONVERT, self, name, args[0]),
      ])[0];
    }
    construct(_, args, newTarget) {
      return newTarget === this.proxy
        ? request(Op.NEW, this.proxy, ...args)
        : fail("the engine extending a static class");
    }
  }

  /** Copies without wrappers, for built-ins that look through a proxy or refuse one. */
  function unwrapped(values, limit = Infinity) {
    const seen = new Map();
    function copyOf(o, depth) {
      if (Object(o) !== o) return o;
      // The printer looks through a proxy.
      if (limit === PRINTED_DEPTH && proxyTargets.has(o)) return copyOf(proxyTargets.get(o), depth);
      if (seen.has(o)) return seen.get(o).copy;
      if (depth > limit || !holdsWrapper(o)) return adapted.get(o) ?? o;
      seen.set(o, { copy: emptyLike(o), depth });
      return seen.get(o).copy;
    }
    const copies = values.map(x => copyOf(x, 0));
    for (const [o, { copy, depth }] of seen) {
      const inner = x => copyOf(x, depth + 1);
      const entries = () => (isShown(o) ? request(Op.METHOD, o) : o);
      if (copy instanceof Map) for (const [key, value] of entries()) copy.set(inner(key), inner(value));
      if (copy instanceof Set) for (const value of entries()) copy.add(inner(value));
      for (const key of Reflect.ownKeys(o)) {
        const d = Object.getOwnPropertyDescriptor(o, key);
        if ("value" in d) d.value = inner(d.value);
        else d.get &&= onOriginal(d.get);
        Reflect.defineProperty(copy, key, d);
      }
      originals.set(copy, o);
      const prototype = Object.getPrototypeOf(o);
      Object.setPrototypeOf(copy, proxies.has(prototype) ? copyOf(prototype, depth) : prototype);
    }
    return copies;
  }
  function emptyLike(o) {
    const isInstance = C => o instanceof C && !Object.hasOwn(o, "constructor");
    if (typeof o !== "function") return Array.isArray(o) ? [] : new ([Map, Set, Error].find(isInstance) ?? Object)();
    // The printer takes a function's name from its source.
    const name = JSON.stringify(`${o.name}`);
    const isClass = Object.getOwnPropertyDescriptor(o, "prototype")?.writable === false;
    const code = isClass ? "class {}" : "function () { return f.apply(this, arguments); }";
    return new Function("f", `return { ${name}: ${code} }[${name}]`)(onOriginal(o));
  }
  const proxyTargets = new WeakMap();
  const originals = new WeakMap();
  const onOriginal = f =>
    function (...args) {
      INSPECTORS.add(util().inspect);
      return f.apply(originals.get(this) ?? this, args);
    };
  function holdsWrapper(root) {
    const reached = new Set([root]);
    for (const o of reached) {
      if (proxies.has(o)) return true;
      if (typeof o !== "object" || !o || ArrayBuffer.isView(o) || util().types.isProxy(o)) continue;
      if (util().types.isMap(o) || util().types.isSet(o)) for (const entry of o) reached.add(entry);
      for (const key of Object.keys(o)) reached.add(Object.getOwnPropertyDescriptor(o, key).value);
    }
    return false;
  }
  const util = () => require("node:util");
  const INSPECTORS = new Set([
    ...Object.values(console),
    structuredClone,
    Bun.inspect,
    Bun.deepEquals,
    Bun.deepMatch,
    Object.prototype.toString,
    Error.isError,
    MessagePort.prototype.postMessage,
    BroadcastChannel.prototype.postMessage,
    performance.mark,
    performance.measure,
  ]);
  const INSPECTING = /^(inspect|format|serialize)|deep/i;
  const PRINTERS = new Set([console.log, console.error, console.warn, console.info, console.debug]);
  /** More levels than those print. */
  const PRINTED_DEPTH = 8;
  // An entry must not go when its key's wrapper is collected.
  const pinned = new Set();
  const pin = o => (staticIds.has(o) && pinned.add(o), o);
  // prettier-ignore
  const adapters = new Map([
    [WeakMap, class WeakMap extends globalThis.WeakMap { set(key, value) { return super.set(pin(key), value); } }],
    [WeakSet, class WeakSet extends globalThis.WeakSet { add(key) { return super.add(pin(key)); } }],
  ]);
  const adapted = new Map();
  /** A version of a built-in that the engine can call with wrappers. */
  function adapt(f) {
    if (typeof f === "function" && INSPECTORS.has(f) && !adapters.has(f)) {
      adapters.set(f, new Proxy(f, { apply: (_, self, args) => callWithCopies(f, self, ...args) }));
      adapted.set(adapters.get(f), f);
    }
    return adapters.get(f) ?? f;
  }
  /** A part of its state is a copy, which is renewed each time that it is sent. */
  const goesStale = o => times.has(o) || (proxies.has(o) && Array.isArray(o));
  /** Native code tells an async generator function by its class. */
  const asBody = f =>
    proxies.has(f) && typeof f === "function" && /^async (function ?)?\*/.test(request(Op.SOURCE, f))
      ? async function* (...args) {
          return yield* f(...args);
        }
      : f;
  function withBody(options) {
    const body = proxies.has(options) && Object.getOwnPropertyDescriptor(options, "body")?.value;
    return typeof body === "function" ? { ...options, body: asBody(body) } : options;
  }
  function call(f, self, ...args) {
    f = adapted.get(f) ?? f;
    if (f === fetch) args = args.map(withBody);
    if (self === performance && f === performance.now) return request(Op.NOW);
    if (f === Object.freeze && proxies.has(args[0])) return (request(Op.FREEZE, args[0], 6), args[0]);
    if (f === Function.prototype.call && INSPECTORS.has(self)) return call(self, ...args);
    return INSPECTORS.has(f)
      ? callWithCopies(f, self, ...args)
      : Reflect.apply((proxies.has(self) && methods.get(f)) || f, self, args);
  }
  function callWithCopies(f, self, ...args) {
    f = adapted.get(f) ?? f;
    const [copy, ...copies] = unwrapped(
      [proxies.has(self) && self, ...args],
      PRINTERS.has(f) ? PRINTED_DEPTH : f === Error.isError || f === Object.prototype.toString ? 0 : Infinity,
    );
    return Reflect.apply(f, copy || self, copies);
  }

  // Requests from the static program

  // prettier-ignore
  const OPERATORS = {
    "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b, "**": (a, b) => a ** b,
    "&": (a, b) => a & b, "|": (a, b) => a | b, "^": (a, b) => a ^ b, "<<": (a, b) => a << b, ">>": (a, b) => a >> b, ">>>": (a, b) => a >>> b,
    lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b, leq: (a, b) => a == b, min: Math.min, max: Math.max,
  };
  const MODULES = {
    Buffer: () => Buffer,
    emitter: () => new (require("node:events"))(),
    hash: () => require("node:crypto").createHash("md5"),
    "node:os": () => require("node:os"),
    "node:path": () => require("node:path"),
    "node:process": () => process,
    "node:util": util,
  };
  const QUESTIONS = {
    "arithmetic on a BigInt": (op, a, b, unary) => OPERATORS[op](a, unary ? BigInt(b) : b),
    "encoding text": (text, from, to) => Buffer.from(text, from).toString(to),
    "this input to a host API": (module, name, ...args) => MODULES[module]()[name](...args),
    "this access to a Buffer": (length, name, ...args) => Buffer.allocUnsafe(length)[name](...args),
    "joining buffers": (at, x) =>
      (at < 0 ? Buffer.concat([Buffer.alloc(0)], x) : Buffer.concat([...Array(at).fill(Buffer.alloc(0)), x])).length,
    "the bytes of a view": (id, at, view = hostObjects.get(id)) =>
      Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString("latin1", at, at + 65536),
    "making a date": (how, ...args) => (how === "new" ? +new Date(...args) : Date[how](...args)),
    "this method of a date": (time, name, ...args) => new Date(time)[name](...args),
    "converting to a BigInt": BigInt,
    "this method of a primitive": (x, name, ...args) => x[name](...args),
    "a format string in console.log": (fd, ...items) => (fd === 1 ? console.log(...items) : console.error(...items)),
    "this pattern"(source, flags, text, lastIndex) {
      const match = Object.assign(new RegExp(source, flags), { lastIndex }).exec(text);
      return match ? match.indices.map(range => range ?? [-1, -1]) : "";
    },
    "checking a pattern": RegExp,
    "listing the properties of a built-in": path => ["", ...Object.getOwnPropertyNames(builtin(path))].join("\n"),
    same: (id, path) => hostObjects.get(id) === builtin(path),
    release: (...ids) => ids.forEach(id => (hostIds.delete(hostObjects.get(id)), hostObjects.delete(id))),
  };
  const OPERATIONS = {
    call,
    read(...operands) {
      reading++;
      try {
        return callWithCopies(...operands);
      } finally {
        if (!--reading) shown.clear();
      }
    },
    new(F, ...args) {
      const made = new F(...(F === Response ? args.map(asBody) : F === Request ? args.map(withBody) : args));
      if (F === Proxy) proxyTargets.set(made, args[0]);
      return made;
    },
    get: (o, key) => o[key],
    set: (o, key, value) => void (o[key] = value),
    has: (o, key) => key in o,
    delete: (o, key) => delete o[key],
    instanceof: (o, C) => o instanceof C,
    unbox: o => ([Number, String, Boolean, BigInt].some(C => o instanceof C) ? o.valueOf() : o),
    error: (name, message) =>
      /Error$/.test(name) && name in globalThis
        ? new globalThis[name](message)
        : Object.assign(new Error(message), { name }),
    reject: reason => void Promise.reject(reason),
    handle: promise => void promise.catch(() => {}),
    raise: error =>
      queueMicrotask(() => {
        throw error;
      }),
    keys: Object.keys,
    enumerate(o) {
      const keys = [];
      for (const key in o) keys.push(key);
      return keys;
    },
    list: (...items) => items,
    settle(deferred, handled, fulfilled, value) {
      if (handled) deferred.promise.catch(() => {});
      fulfilled ? deferred.resolve(value) : deferred.reject(value);
    },
    run(unit, id, callee, self, ...args) {
      let f = instances.get(id);
      if (!f) {
        const variable = (...operands) => request(Op.VARIABLE, id, ...operands);
        f = units[unit](variable, callee, (o, key, ...args) => call(o[key], o, ...args), adapt, goesStale);
        id < 0 ? instances.set(id, f) : collected.register(variable, id);
      }
      return Reflect.apply(f, self, args);
    },
  };

  function message(op, values) {
    const out = [op, values.length];
    for (const value of values) encode(out, value);
    return out;
  }
  function request(op, ...values) {
    if (isShown(values[0])) return request(Op.INSPECT, staticIds.get(values[0]), op, ...values.slice(1));
    return awaitReply(exchange(message(op, values), true));
  }
  const runJob = () => request(Op.JOB);
  const reportRejections = () => ((checksRejections = false), request(Op.REJECTIONS));
  function awaitReply(items) {
    for (;;) {
      const owed = items.pop();
      for (let n = 0; n < owed >> 1; n++) queueMicrotask(runJob);
      // A tick that a microtask asks for comes after all other microtasks.
      if (owed & 1 && !checksRejections && (checksRejections = true))
        queueMicrotask(() => process.nextTick(reportRejections));
      const [name] = items;
      const question = QUESTIONS[name];
      const values = [];
      let at = 1;
      const next = () => items[at++];
      let reply;
      try {
        while (at < items.length) values.push(decode(next));
        for (let deferred; (deferred = unsubscribed.shift());) follow(deferred);
        if (allowance < 0 && !question) releaseWrappers();
        if (name === "return") return values[0];
        if (name === "throw") throw values[0];
        reply = question ? ["", `${question(...values)}`] : message(Op.RETURN, [OPERATIONS[name](...values)]);
      } catch (error) {
        if (name === "return" || name === "throw") throw error;
        reply = question ? [error.name, error.message, error.code ?? ""] : message(Op.THROW, [error]);
      }
      items = exchange(reply);
    }
  }
  awaitReply(exchange());
}
