// The engine's half of the bridge, which AOT compiles together with the functions that could not be static.
// It starts when the static program first needs it. host.js describes the messages.

function bridge(roots, units, open) {
  const binding = process.binding("static_tier");
  // Preloads come first. See HeldEntry in BunStaticTier.cpp.
  if (typeof binding === "function") return binding(__start);
  let isInPreload = binding.isInPreload();
  /** Static code only hears of their last changes with the request behind them. */
  let tellsOfPreloads = isInPreload;
  const { idOf, handlerOf, newWrapper, wrapperAt, setKnownLength, setPosition, collect } = binding;
  // The program may delete these, or put something in their place that leads back here.
  const { Buffer, Date, Request, Response, TextDecoder, TextEncoder, URL, URLSearchParams, WeakRef } = globalThis;
  const { Function, Promise, fetch, performance, structuredClone } = globalThis;
  const [{ reject, withResolvers }, functionText] = [Promise, Function.prototype.toString];
  const newResolvers = () => Reflect.apply(withResolvers, Promise, []);
  const textOfFunction = f => Reflect.apply(functionText, f, []);
  let { getBuiltinModule } = process;
  const { parse, stringify } = JSON;
  /** What a date or a URL was when it was last sent. */
  const times = new WeakMap();
  const shared = new Map();
  const instances = new Map();
  const collected = new FinalizationRegistry(id => request(Op.RELEASE, id));
  const types = require("node:util/types");
  const { isArrayBuffer, isAnyArrayBuffer, isBoxedPrimitive, isPromise, isProxy, isSymbolObject, isTypedArray } = types;
  const isStatic = o => idOf(o) !== undefined;
  const isWrapper = o => handlerOf(o) !== undefined;
  const isShown = o => idOf(o) < 0;
  const fail = what => request(Op.FAIL, what);
  open?.operations.offerPlugins?.(binding.askPlugins);

  const isTracing = process.env.BUN_STATIC_STATS === "requests";
  const [tracedPaths, printError] = [new Map(), console.error];
  /** Any executable can be asked for this, so it has none of the program's data. The keys of an object may be data too. */
  function trace(name, values) {
    const kind = o =>
      isStatic(o) ? "static" : (tracedPaths.get(o) ?? (typeof o === "function" ? o.name : o.constructor?.name));
    const hasMember =
      /^(get|set|has|delete|change)$/.test(name) && (values[0] === process || tracedPaths.has(values[0]));
    const nameAt = /^(original|reflect|format)$/.test(name) ? 0 : hasMember ? 1 : -1;
    const show = (x, n) =>
      Object(x) === x ? `<${kind(x)}>` : n === nameAt || x === null ? String(x).slice(0, 30) : typeof x;
    const parts = values.slice(0, 3).map(show);
    printError(`request: ${name} ${parts.join(" ").replaceAll("\n", " ")}`);
  }
  function generalRequest(op, o, ...values) {
    if (isTracing && values[0] !== "constructor")
      trace(
        Object.keys(Op).find(name => Op[name] === op),
        [o, ...values],
      );
    return binding.request(op, o, ...values);
  }
  const request = isTracing ? generalRequest : binding.request;

  // The values that static_tier/bridge.h does not convert itself

  /** For the modules that static code has a copy of: objects that have their private symbols as keys. */
  const streams = () => require("node:stream");
  const SAMPLES = {
    events: () => [MODULES.emitter()],
    utils: () => [new (streams().Readable)()._readableState, streams().Readable.ReadableState.prototype],
    transform: () => [new (streams().Transform)()],
    destroy: () => [new (streams().Readable)({ construct() {} }).destroy()._events],
    readable: () => [Object.assign(SAMPLES.utils()[0], { errored: 1, defaultEncoding: 1, decoder: 1, encoding: 1 })],
    writable() {
      const state = new (streams().Writable)({ write() {} }).end("a", () => {})._writableState;
      return [
        Object.assign(state, { errored: 1, defaultEncoding: 1, writecb: 1, afterWriteTickInfo: 1, buffered: [] }),
      ];
    },
  };
  const PRIVATE_NAMES =
    /^(shapeMode|k(Capture|State|OnConstructed|Callback|Construct|Destroy|(Errored|(Default)?Encoding|Decoder|OnFinished|WriteCb|AfterWriteTickInfo|Buffered)Value))$/;
  const privateSymbols = {};
  const symbolsOf = module =>
    (privateSymbols[module] ??= (SAMPLES[module]?.() ?? (module[0] === "[" ? [builtin(module)] : [])).flatMap(
      Object.getOwnPropertySymbols,
    ));
  const promisifySymbol = () =>
    (privateSymbols.promisify ??= Object.getOwnPropertySymbols(firstAt(require("node:fs"), "read") ?? 0))[0];
  /**
   * By these, requests, agents and sockets tell each other what is safe. Each of the three may be of either tier.
   * AOT only hands them out if the executable may load code. Otherwise see findSymbols.
   */
  const NETWORK_SYMBOLS = ["kDestroyOnRead", "kPerRequestCheckServerIdentity", "kProxyConfig", "kWaitForProxyTunnel"];
  /** A hook may hand one over while it is being looked for. */
  function networkSymbol(name, given) {
    const known = binding.networkSymbol(name) ?? privateSymbols[name];
    return known ?? (network?.findSymbols(name), (privateSymbols[name] ??= given ?? Symbol(name)));
  }
  /** What the rest of this file needs of the code for the modules of the network. */
  let network;
  function symbolOf(key, description) {
    if (key.startsWith("%network ")) return networkSymbol(description);
    if (key === PROMISIFY_KEY) return promisifySymbol() ?? Symbol(description);
    if (key[0] === "%")
      return symbolsOf(key.slice(1, key.indexOf(" "))).find(x => x.description === description) ?? Symbol(description);
    return !key ? Symbol(description) : key[0] === "@" ? Symbol.for(description) : Symbol[key.slice(1)];
  }
  function keyOfSymbol(x) {
    if (x.description === "customPromisifyArgs" && x === promisifySymbol()) return PROMISIFY_KEY;
    if (NETWORK_SYMBOLS.includes(x.description) && x === networkSymbol(x.description, x))
      return `%network ${x.description}`;
    if (PRIVATE_NAMES.test(x.description))
      for (const module in SAMPLES) if (symbolsOf(module).includes(x)) return `%${module} ${x.description}`;
    const name = x.description?.slice("Symbol.".length);
    if (Symbol.keyFor(x) !== undefined) return `@${x.description}`;
    return Object.hasOwn(Symbol, name) && Symbol[name] === x ? `#${name}` : "";
  }
  const { BigInt } = globalThis;
  const convertBigInt = x => (x[0] === "-" ? -BigInt(`0x${x.slice(1)}`) : BigInt(`0x${x}`));
  const newTarget = constructs => (constructs ? function () {}.bind() : () => {});
  /** The paths of the modules that no other object leads to. Each would cost time at every switch, so it is only followed once some code has it. */
  const ISOLATED_MODULES = "cluster crypto fs inspector os perf_hooks timers util v8 vm worker_threads zlib"
    .split(" ")
    .map(name => `["node:${name}"]`);
  const exposedModules = new Set();
  function exposeModule(module) {
    exposedModules.add(module);
    if (overwritten && followedBuiltins.has(module)) binding.followObject(module);
  }
  function builtinAt(path, position) {
    const o = standIns?.get(builtin(path)) ?? builtin(path);
    if (position >= 0) setPosition(o, position);
    if (open && ISOLATED_MODULES.includes(path)) exposeModule(o);
    if (open && path.startsWith('["node:vm"') && !/"(is|runInThis)Context"/.test(path)) expectRealms();
    return INSPECTORS.has(o) ? adapt(o) : o;
  }
  /**
   * The built-ins that keep their identity even if the engine is the first to send them. Looking them all up would load every module and class.
   * So they are listed by a mark, which is the name of a class or a key of a module, and get their positions when something with that mark crosses.
   */
  const unnamed = new Map();
  for (let n = 0; open && n < open.marks.length; n++) unnamed.set(open.marks[n], n);
  let [namesAll, namesGlobals] = [false, false];
  /**
   * In the place of a root: all globals, the modules that followModule does not hear of, and their classes.
   * Their other members may read the environment when they are made.
   */
  const GLOBALS = "*";
  const isOfGlobals = ([root, ...steps]) =>
    (/^[^:]+$|:(buffer|module|sqlite|string_decoder)$/.test(root) || isAlsoGlobal(root, steps)) &&
    steps.every(([how, key]) => how === "value" && (key === "prototype" || isCapital(key[0])));
  /**
   * The paths of these classes start at a module, but a preload has them without that.
   * MessagePort cannot be among them, since its module wraps "close" when it loads.
   */
  const isAlsoGlobal = (root, [[, key] = []]) =>
    root.startsWith("node:") && ["TextDecoder", "TextEncoder"].includes(key);
  /** With `root`, only those whose paths start there. Returns whether `wanted` is among them. */
  function nameMarked(mark, root, wanted) {
    const left = unnamed.get(mark);
    const listed = typeof left === "number" ? open.named(left) : left;
    if (!listed || (root && root !== GLOBALS && !listed.includes(`,["${root}"`))) return false;
    // An object that is only above a member may have a better path elsewhere.
    const isDue = path =>
      root === GLOBALS ? isOfGlobals(path) : !root || (path[0] === root && !path.some(step => step[0] === "prototype"));
    const { now = [], later } = Object.groupBy(parse(listed), x => (isDue(x[1]) ? "now" : "later"));
    unnamed.delete(mark);
    let isFound = false;
    for (const [position, path] of now)
      try {
        const o = builtin(stringify(path));
        (setPosition(o, position), (isFound ||= o === wanted));
      } catch (error) {
        // Otherwise AOT has left it out, so the engine cannot send it.
        if (error instanceof RangeError) unnamed.set(mark, left);
      }
    if (later && !unnamed.has(mark)) unnamed.set(mark, stringify(later));
    if (later && namesAll) nameMarked(mark);
    return isFound;
  }
  /** Each path leads back to nameAllOf. With a full stack, every level would try all marks again. */
  const rootsBeingNamed = new Set();
  function nameAllOf(root) {
    if (rootsBeingNamed.has(root)) return;
    try {
      rootsBeingNamed.add(root);
      for (const mark of [...unnamed.keys()]) nameMarked(mark, root);
    } finally {
      rootsBeingNamed.delete(root);
    }
  }
  /** The modules that have been loaded. */
  const loadedRoots = new Set();
  /** Comes before whatever could change a mark, where a path leads, or what a module finds when it loads. Any code but Bun's own could. */
  function nameAll() {
    // Loading the modules has effects that a preload must not cause, such as connecting a worker of a cluster.
    if (isInPreload) {
      nameMarked(null);
      if (!namesGlobals) ((namesGlobals = true), nameAllOf(GLOBALS));
      return;
    }
    namesAll = true;
    if (!unnamed.size) return;
    for (const mark of [...unnamed.keys()]) nameMarked(mark);
    if (!unnamed.size) binding.setMarks();
  }
  /** Most programs change some of these, which does none of that. */
  const SETTINGS = new Map([
    [process, ["stdin", "stdout", "stderr"]],
    [Error, ["stackTraceLimit", "prepareStackTrace"]],
  ]);
  /** Through these modules the program can run such code, or replace a built-in, and no request tells. */
  const RUNS_CODE = /^(node:|bun:)?(vm|module|repl|inspector|test|ffi)\b/;
  function expectModule(name) {
    // AOT may have compiled an embedded script, so that the engine gets no text.
    if (typeof name === "string" && /\/\$bunfs\/.*\.[cm]?[jt]sx?$/.test(name))
      ((hasUnknownText = true), expectCode(false, ""));
    if (typeof name !== "string" || !(/^(node:|bun:|bun$)/.test(name) || roots.has(`node:${name}`))) nameAll();
  }
  /** Returns whether it has a mark. */
  function identify(o) {
    const C = typeof o === "function" ? o : ownValue(o, "constructor");
    const name = typeof C === "function" && !isProxy(C) && ownValue(C, "name");
    // Without AOT, the names of a few end in a number.
    const mark = typeof name === "string" && (name.at(-1) <= "9" ? name.replace(/\d+$/, "") : name);
    // Several modules have a Worker, for one.
    if (unnamed.has(mark) && ![mark, ...loadedRoots].some(root => nameMarked(mark, root, o))) nameMarked(mark);
    const keys = C === o ? [] : open.keys.filter(key => Object.hasOwn(o, key));
    return (keys.forEach(key => nameMarked(key)), C !== undefined || keys.length > 0);
  }
  /** AOT's built-ins keep their prototypes. So the program gets a copy of a function or a namespace that it has cut off from this realm. */
  let standIns;
  function cutOff(o, prototype) {
    if (Object.hasOwn(o, "prototype") || Object.hasOwn(o, "constructor") || o === globalThis) return;
    const { method } = {
      method(...args) {
        return call(o, this, ...args);
      },
    };
    const copy = Object.defineProperties(typeof o === "function" ? method : {}, Object.getOwnPropertyDescriptors(o));
    (standIns ??= new Map()).set(o, Object.setPrototypeOf(copy, prototype));
    for (const holder of standIns.values())
      for (const key of Reflect.ownKeys(holder)) {
        const value = standIns.get(ownValue(holder, key));
        if (value) Reflect.defineProperty(holder, key, { value });
      }
    binding.forgetBuiltins();
  }
  // A stand-in has accessors where the real object has data.
  function accessor(o, key, how) {
    const { f } = {
      f(value) {
        const holder = firstAccessors.get(o)?.get(key) ?? o;
        return how === "get" ? Reflect.get(holder, key, this) : Reflect.set(holder, key, value, this);
      },
    };
    if (open) accessedMembers.set(f, { o, key });
    return isTracing ? Object.defineProperty(f, "name", { value: `${how} ${String(key)}` }) : f;
  }
  let httpBinding, subscriber;
  let hasRealms = false;
  /** The prototypes of functions whose constructors the program has replaced. AOT has locked these, so a script would still find them. */
  const tamed = new Set();
  function refuseTaming() {
    throw new TypeError("A statically compiled program cannot hide the constructors of functions from a script");
  }
  function changeConstructor(o, d) {
    if (o !== Function.prototype && (typeof o !== "object" || Reflect.getPrototypeOf(o) !== Function.prototype)) return;
    if (d?.value === o.constructor) tamed.delete(o);
    else if (!d || "value" in d || "get" in d || "set" in d) hasRealms ? refuseTaming() : tamed.add(o);
  }
  /** Native code calls this before it makes a context or sets a time limit, however the program has come by node:vm. */
  function expectRealms(refusesTimeout) {
    // The build cannot see what code from disk spells, and that code can always be stopped.
    if (refusesTimeout && !__readsDisk)
      throw new TypeError('A statically compiled program can only set a timeout if it spells "node:vm" and "timeout"');
    if (hasRealms) return;
    if (tamed.size) refuseTaming();
    // It must not stop halfway.
    if (binding.isDeep()) throw new RangeError("Maximum call stack size exceeded.");
    nameAll();
    if (open) expectCode(true);
    hasRealms = true;
    binding.expectRealms();
  }
  let markAsUncloneable;
  /** What static code has marked so. The serializer only sees their copies. */
  const uncloneables = new WeakSet();
  /** The texts of the scripts that have yet to run in this realm. Others have their own built-ins. */
  const scriptTexts = new WeakMap();
  let Script, runScript, SourceTextModule;
  function loaded(name, module) {
    if (name.includes(":")) loadedRoots.add(name);
    if (open && /^(node:)?vm$/.test(name))
      for (const key of ["runInThisContext", "compileFunction", "createScript", "Script", "SourceTextModule"])
        (addEvaluator(module[key]), (hasVM = true));
    if (open && /^(node:)?vm$/.test(name))
      SPECIAL.add((runScript ??= (Script ??= module.Script).prototype.runInThisContext));
    if (open && /^(node:)?vm$/.test(name)) SourceTextModule ??= module.SourceTextModule;
    if (open && /^(node:)?worker_threads$/.test(name))
      for (const f of [module.markAsUntransferable, (markAsUncloneable ??= module.markAsUncloneable)]) addMarker(f);
    if (/^(node:)?(util|v8)$/.test(name)) findReaders(name.replace("node:", ""), module);
    if (/^(node:)?assert(\/|$)/.test(name)) addInspector(module.partialDeepStrictEqual);
    // Nothing tells "observe" of a module that this file loads by its name. These two connect, and need the program's changes.
    if (open && /^(node:)?http2$/.test(name)) getBuiltinModule("tls");
    if (open && /^(node:)?ws$/.test(name)) observer("ws", module);
    if (open && /^(node:)?_tls_wrap$/.test(name)) observer("_tls_wrap", module);
    network?.noteModule(name);
    // Their streams get the operators from node:stream, which the program's import of that has not loaded here.
    if (__usesOperators && /^(node:)?(crypto|net|tls|worker_threads)$/.test(name)) streams();
    if (__usesOperators === 2 && /^(node:)?child_process$/.test(name)) streams();
    if (open?.postsMessages) findSerializers(name.replace("node:", ""), module);
    if (__givers) findGivers(name.replace("node:", ""), module);
    if (open) RUNS_CODE.test(name) ? nameAll() : nameMarked(name);
    if (isInPreload) nameAllOf(name);
    return module;
  }
  /** What each function that stands for an accessor of static code reads or writes. */
  const accessedMembers = new Map();
  /** Follows a path of snapshot.ts. */
  function builtin(path) {
    if (shared.has(path)) return shared.get(path);
    const [root, ...steps] = parse(path);
    // By now, a global may be the system library's version, which is asking for this one.
    let o = isInPreload && isAlsoGlobal(root, steps) ? globalThis : firstValues.get(globalThis)?.get(root);
    o ??= loaded(root, roots.get(root)());
    // `process` only inherits from EventEmitter once that has been loaded.
    if (open && root === "process" && steps[0]?.[0] === "prototype" && steps[1]?.[0] === "prototype")
      require("node:events");
    for (const [how, name] of steps) {
      const key = name?.symbol
        ? (Symbol[name.symbol.slice("Symbol.".length)] ??
          Object.getOwnPropertySymbols(o).find(x => x.description === name.symbol) ??
          Symbol.for(name.symbol))
        : name;
      // A class of streams inherits the others as members once their module has been loaded.
      if (how === "value" && typeof o === "function" && !(key in o)) streams();
      o =
        how === "value"
          ? (firstValues.get(o)?.get(key) ?? replaced.get(o)?.get(key) ?? o[key])
          : how === "prototype"
            ? Object.getPrototypeOf(o)
            : accessor(o, key, how);
    }
    if (isTracing) tracedPaths.set(o, [root, ...steps.map(([how, name]) => name?.symbol ?? name ?? how)].join("."));
    if (open && !steps.length && /^(eval|Function|\(.*)$/.test(root)) addEvaluator(o);
    shared.set(path, o);
    if (overwritten) followBuiltin(o, path);
    return o;
  }
  /** One that the program knows has been through `loaded`. */
  const moduleAt = name => (roots.has(name) ? builtin(`["${name}"]`) : getBuiltinModule(name));
  const memberAt = (module, path) => path.split(".").reduce((o, key) => (key ? firstAt(o, key) : o), moduleAt(module));
  /** Behind the names is a list of their values. */
  function withProperties(o, names) {
    const values = names.pop();
    for (const name of Object.keys(o)) Reflect.deleteProperty(o, name);
    names.forEach((name, n) =>
      Reflect.defineProperty(o, name, {
        get: () => values[n],
        set: x => (values[n] = x),
        enumerable: true,
        configurable: true,
      }),
    );
    return o;
  }
  const { getTime, setTime } = Date.prototype;
  const compilePattern = RegExp.prototype.compile;
  const { transfer } = ArrayBuffer.prototype;
  const isDetached = o => isArrayBuffer(o) && Reflect.get(ArrayBuffer.prototype, "detached", o);
  /** The buffers that unfinished calls of static code have. See system/attached.js. */
  const pinnedBuffers = new WeakSet();
  function pinBuffer(o, isPinned) {
    if (!isArrayBuffer(o) || pinnedBuffers.has(o) === isPinned) return;
    isPinned ? pinnedBuffers.add(o) : pinnedBuffers.delete(o);
    binding.pinBuffer(o, isPinned);
  }
  /** A copy of the prototype of an interface, from before the program changed the library's. The library goes on using this one. */
  const firstPrototypes = new Map();
  /** By a locked method of such a prototype, an object with what static code reads in its place. */
  const replacements = new WeakMap();
  function replaceForStatic(method, key, given) {
    const members = replacements.getOrInsert(method, { __proto__: null });
    if (!(key in members)) members[key] = method;
    Reflect.defineProperty(members, key, given ?? { value: undefined });
    return members;
  }
  /** For plain.h. The first is null while the program has replaced it. */
  const DATE_METHODS = ["toJSON", "toISOString", "valueOf", Symbol.toPrimitive].map(key => Date.prototype[key]);
  const [dateToJSON] = DATE_METHODS;
  /** The library has no use for the original of this method, so it is replaced in a built-in too. */
  function replaceToJSON(method, given) {
    if (typeof method !== "function") return;
    const isBack = replaceLocked(method, "toJSON", given);
    if (method === dateToJSON) DATE_METHODS[0] = isBack ? method : null;
  }
  /** Returns whether that puts back the original. */
  function replaceLocked(method, key, given) {
    const members = replaceForStatic(method, key, given);
    const isBack = key => ownValue(members, key) === method;
    // It may have two keys, as "entries" does.
    if (Reflect.ownKeys(members).every(isBack)) replacements.delete(method);
    return isBack(key);
  }
  /** The tags of locked prototypes whose instances are all the engine's, unless there is the system library. */
  const LOCKED_INTERFACES = ["Blob", "CookieMap", "Headers", "Request", "Response"];
  const firstPrototypeOf = o =>
    firstPrototypes.getOrInsertComputed(o, () =>
      Object.create(Object.getPrototypeOf(o), Object.getOwnPropertyDescriptors(o)),
    );
  /** For an object that the program never sees, so that its changes to the prototype do not apply. */
  const withFirstMembers = o => Object.setPrototypeOf(o, firstPrototypeOf(Object.getPrototypeOf(o)));
  /** See streamMirrors.js. One function takes the controller, and the other what lets the stream start. */
  /** As in streamMirrors.js. One function takes all the steps of a stream, since each that crosses takes a wrapper. */
  const Step = { CONTROLLER: 0, START: 1, CHUNK: 2, CLOSE: 3, ABORT: 4, SIGNAL: 5, ENDED: 6, FAILED: 7 };
  const stepOf = (run, step) => value => run(step, value);
  function newStream(name, steps, highWaterMark, size, take, takeStart) {
    steps.start = controller => (take(withFirstMembers(controller)), new Promise(takeStart));
    return new (firstAt(globalThis, name))(steps, { __proto__: null, highWaterMark, size });
  }
  function whenStreamEnds(stream, ...both) {
    Reflect.apply(Promise.prototype.then, binding.endingOfStream(stream), both);
  }
  /** What stands for the program's process.env, and a function that returns the object that has its variables. */
  let environment, currentVariables;
  function newEnvironment(variables, handler) {
    currentVariables ??= () => variables;
    return (environment = binding.noteEnvironment(new Proxy(variables, handler)));
  }
  /** The paths of the library's classes of which an instance has crossed, and for the others, what is to run then. */
  const [crossedClasses, atFirstInstance] = [new Set(), new Map()];
  /** Makes or renews what stands for a static object of a kind that a plain wrapper will not do for. */
  function copy(kind, o, id, a, b, c, d) {
    switch (kind) {
      case "view":
        if (isDetached(b)) {
          const empty = Object.setPrototypeOf(new ArrayBuffer(0), Object.getPrototypeOf(b));
          return ((o = copy(kind, o, id, a, empty, 0, 0)), transfer.call(empty), o);
        }
        return a === "Buffer"
          ? Buffer.from(b, c, d)
          : new (firstValues.get(globalThis)?.get(a) ?? globalThis[a])(b, c, d);
      case "decorated":
        if (isWrapper(a)) return a;
        if (b !== undefined || (hasRealms && !o)) Reflect.setPrototypeOf(a, b ?? null);
        if (c) closing.add(a);
        return (undecorated.add(a), binding.followLater(), a);
      case "pinned":
        return (pinBuffer(a, true), a);
      case "pattern":
        if (times.get((o ??= new RegExp(a, b))) !== c || !open || !times.has(o))
          (times.set(o, c), o.lastIndex === c || Reflect.set(o, "lastIndex", c));
        return o;
      case "date":
        if (!Object.is(times.get((o ??= new Date())), a)) times.set(o, setTime.call(o, a));
        return o;
      case "url":
        if (o && times.get(o) !== a && binding.isUntold(o)) return o;
        if (o && times.get(o) !== a) Reflect.set(URL.prototype, "href", a, binding.followText(o, 0));
        // The last operand of each is the other, or its id. See `url_of_query`.
        if (!o && c && id > 0) binding.joinQuery((o = new URL(a)), typeof c === "number" ? wrapperAt(c) : c);
        times.set((o ??= new URL(a)), a);
        return open ? followed(o, id, b) : withProperties(followed(o, id, b), [...arguments].slice(6));
      case "query":
        if (c && id > 0) o ??= binding.queryOfCopy(c);
        if (o && typeof times.get(o) === "object") return o;
        if (o && times.get(o) !== a) {
          if (binding.isUntold(o)) return o;
          const { keys, delete: remove, append } = URLSearchParams.prototype;
          const now = stateOf(binding.followText(o, 0), kind);
          const same = a === now || a.startsWith(`${now}&`) ? now.length : 0;
          if (!same) for (const name of new Set(keys.call(o))) remove.call(o, name);
          for (const [name, value] of new URLSearchParams(a.slice(same))) append.call(o, name, value);
        }
        return (times.set((o ??= new URLSearchParams(a)), a), followed(o, id, b));
    }
    if (kind === "proxy") return c ? newEnvironment(a, b) : new Proxy(a, b);
    if (kind === "revoked") return binding.revoke(o ?? new Proxy(a, {}));
    // It has settled, and comes back ahead of the job that would tell. The value of a promise may lead back to it.
    if (kind === "promise" && o && !subscriptions)
      unsubscribed.push({ promise: o, id: undefined, isEarly: true, isPending: false, isLate: false });
    if (o) return o;
    if (kind === "too deep") throw new RangeError("Maximum call stack size exceeded.");
    if (kind === "primitive") return Object(a);
    if (kind === "detached") return ((o = new ArrayBuffer(0)).transfer(), o);
    if (kind === "coder") return a ? new TextDecoder(a, { fatal: b, ignoreBOM: c }) : new TextEncoder();
    if (kind === "file") {
      const file = a === 0 ? Bun.stdin : Bun.file(a);
      // Slices and streams end at the size that the program was told. A write to an earlier copy may have ended that.
      if (b) c ? Reflect.get(file, "size") : binding.seenOfFile(file, 8 /* Seen.KEEP_SIZE */, b);
      return file;
    }
    if (kind === "bound") return newWrapper(binding.blankBeside(a, b), id);
    if (kind === "twin") return addTwin(memberAt(a, b));
    if (kind === "promise") {
      const { promise } = newResolvers();
      return (unsubscribed.push({ promise, id, isEarly: false, isPending: !a, isLate: false }), promise);
    }
    if (kind === "timer") {
      const timer = timers.get(a) ?? setTimeout(() => {}).close();
      // It has one number in both tiers.
      const value = () => (request(Op.PASS_TIMER, globalThis, a, true), a);
      if (overwritten) numberers.add(value);
      return (
        overwritten && Reflect.defineProperty(timer, Symbol.toPrimitive, { value, writable: true, configurable: true }),
        timer
      );
    }
    o = newWrapper(Object.defineProperties(newTarget(true), { name: { value: a }, length: { value: b } }), id);
    return ((handlerOf(o).isClosure = true), o);
  }

  const [lent, overdue] = [[], new Map()];
  function hasChanged({ o, kind }) {
    const [now, sent] = [stateOf(o, kind), times.get(o)];
    if (Object.is(now, sent)) return false;
    // See `repeat_changes`.
    if (sent === true) return true;
    // Static code may spell it differently.
    return (
      kind === "date" || kind === "pattern" || now !== stateOf(new (kind === "url" ? URL : URLSearchParams)(sent), kind)
    );
  }
  function lend(kind, known, id, a, b, c, d) {
    const o = copy(kind, known, id, a, b, c, d);
    if (kind === "timer" && overwritten) (timerCopies.add(o), undecorated.add(o), binding.followLater());
    if (kind !== "date" && kind !== "pattern" && kind !== "url" && kind !== "query") return o;
    // Each tier tells the other of its changes as it makes them.
    if (open && b && id > 0 && (kind === "url" || kind === "query")) return o;
    // The last place is used over and over.
    const at = binding.lend();
    if (at === 1024 && lent[at] && hasChanged(lent[at])) overdue.set(lent[at].o, lent[at]);
    lent[at] = { o, kind, isLate: false };
    if (binding.isJobOfPause() && !keptByJobs.has(id)) {
      if (keptByJobs.size > keptLimit) findLateChanges();
      keptByJobs.set(id, { kind, held: keptByJobs.size < 1024 && o });
    }
    return o;
  }
  /** What jobs have got in this pause, by id. A call of theirs ends the loan, but they may change it after that. Only the first ones are held. */
  const keptByJobs = new Map();
  /** The indices that static code has in its Array.prototype. */
  const inheritedElements = new Set();
  /** The range of the holes that have been found in static arrays. A copy has them too, and AOT has locked its prototype. */
  let [firstHole, lastHole] = [Infinity, -1];
  let keptLimit = 1024;
  /** Leaves them to the next `reclaim`, and forgets the copies that have gone. */
  function findLateChanges() {
    for (const [id, { kind }] of keptByJobs) {
      const loan = { o: wrapperAt(id), kind, isLate: true };
      try {
        if (!times.has(loan.o)) keptByJobs.delete(id);
        else if (!overdue.has(loan.o) && hasChanged(loan)) overdue.set(loan.o, loan);
      } catch {
        // The program has replaced "toString".
      }
    }
    keptLimit = 2 * keptByJobs.size + 1024;
  }
  function resume() {
    // With an empty loan, it calls `reclaim` first.
    if (keptByJobs.size) (findLateChanges(), keptByJobs.clear(), (keptLimit = 1024), binding.lend());
    return binding.resume();
  }
  /** The copy of a URL or a query only tells of its changes if the original does. */
  function followed(o, id, tells) {
    return tells && id > 0 ? binding.followText(o, id) : o;
  }
  function stateOf(o, kind) {
    if (kind === "date") return getTime.call(o);
    if (kind === "pattern") return o.lastIndex;
    return kind === "url" ? URL.prototype.toString.call(o) : URLSearchParams.prototype.toString.call(o);
  }
  /** If the program has changed the original too, that may have been later. */
  function update(o, kind) {
    const [now, sent] = [stateOf(o, kind), times.get(o)];
    // The reply may renew the copy.
    if (request(Op.RENEW, o, kind, now, sent) && Object.is(times.get(o), sent)) times.set(o, now);
  }
  const STATEFUL = [undefined, "date", "pattern", "url", "query"];
  function handBack(o, number, hasProperties) {
    if (number && hasChanged({ o, kind: STATEFUL[number] })) update(o, STATEFUL[number]);
    if (!hasProperties || handedBack.has(o) || handedBack.add(o).size > 1) return;
    // One may lead to the next.
    try {
      for (const copy of handedBack) giveProperties(copy);
    } finally {
      handedBack.clear();
    }
  }
  const handedBack = new Set();
  /** Once the engine runs scripts, the properties that a copy had when it last agreed with its object. */
  const agreed = new WeakMap();
  function noteProperties(o) {
    const all = new Map();
    for (const key of binding.addedKeys(o)) all.set(key, Reflect.getOwnPropertyDescriptor(o, key));
    // The flags are for "lastIndex", which is not among the keys.
    if (!Object.isExtensible(o)) all.closure = types.isRegExp(o) && Object.isFrozen(o) ? 6 : 0;
    return (agreed.set(o, all), all);
  }
  /** The methods that give the copies of timers their numbers. No script has added those. */
  const numberers = new WeakSet();
  const FIELDS = ["value", "writable", "get", "set", "enumerable", "configurable"];
  /** Static code gets those that a script has changed. */
  function giveProperties(o) {
    const [before, now] = [agreed.get(o), noteProperties(o)];
    for (const key of before?.keys() ?? []) if (!now.has(key)) request(Op.DELETE, o, key);
    for (const [key, d] of now) {
      const old = before?.get(key);
      if (numberers.has(d.value) || (old && FIELDS.every(name => Object.is(old[name], d[name])))) continue;
      // One from before the first script may be out of date.
      if (!before && decorationsAsSet(o).has(key) && request(Op.FLAGS, o, key) >= 0) continue;
      if (!old) decorationsAsSet(o).add(key);
      defineInOriginal(o, key, d);
    }
    if (now.closure !== undefined && now.closure !== before?.closure) request(Op.FREEZE, o, now.closure);
  }
  const warnOfAddon = () =>
    isQuiet() || warnOfUnseen("what an addon does to the properties of a buffer, a date or the like");
  /** An addon seals or freezes a copy. */
  function closeOriginal(o, change) {
    // Of PropertyChange in BunStaticTierLikeness.h.
    const [CLOSING, FREEZING] = [3, 5];
    if (!open) return change !== CLOSING && warnOfAddon();
    // It cannot catch up with its original once it is closed.
    if (change === CLOSING) request(Op.ORIGINAL, o);
    else request(Op.FREEZE, o, change === FREEZING ? 6 : 4);
  }
  /** An addon has changed this one. The others may be out of date. */
  function giveProperty(o, key) {
    if (!open) return warnOfAddon();
    if (binding.hasOtherCode() && !agreed.has(o)) giveProperties(o);
    const d = Reflect.getOwnPropertyDescriptor(o, key);
    if (d) return (agreed.get(o)?.set(key, d), decorationsAsSet(o).add(key), defineInOriginal(o, key, d));
    (agreed.get(o)?.delete(key), decorationsAsSet(o).delete(key));
    const flags = request(Op.FLAGS, o, key);
    if (flags >= 0 && !(flags & 4)) request(Op.DELETE, o, key);
  }
  function defineInOriginal(o, key, d) {
    const isData = Object.hasOwn(d, "value");
    const [x, y] = [isData ? "value" : "get", isData ? "writable" : "set"];
    request(Op.DEFINE, o, key, x, d[x], y, d[y], "enumerable", d.enumerable, "configurable", d.configurable);
  }
  /** At the end of a request, static code gets what that has changed in the copies. */
  function reclaim(from, to) {
    for (let n = from; n < to; lent[n++] = undefined) if (lent[n] && hasChanged(lent[n])) renew(lent[n]);
    if (overdue.size) for (const [o, loan] of overdue) (overdue.delete(o), hasChanged(loan) && renew(loan));
  }
  function renew({ o, kind, isLate }) {
    if (isLate) return update(o, kind);
    const now = stateOf(o, kind);
    (times.set(o, now), request(Op.RENEW, o, kind, now));
  }
  const giveBack = buffer => request(Op.DETACH, buffer);
  /** By object and key, the descriptors of the accessors that stand for static properties. See OwnProperties. */
  const shownProperties = new WeakMap();
  const shownOn = real => shownProperties.getOrInsertComputed(real, () => ({ __proto__: null }));
  const adopt = real => request(Op.RENEW, real, "properties");

  const { nanoseconds } = Bun;
  /** When the program will have run for long enough to pay for the last collection for a lock. */
  let paidAt = 0;
  let eachTick;
  /** For how many ticks in a row a database of the engine has had a lock, and after how many to collect fully. */
  let [lockedTicks, lockedLimit] = [0, 2];
  const checksOfStreams = new WeakMap();
  /** Bun's native code calls these. */
  const nativeHooks = {
    __proto__: null,
    /** For `ask_static_tier` in ReadableStream.rs. */
    beforeWrite: (stream, hasTakenBody) => checksOfStreams.get(stream)?.(hasTakenBody),
    /** Before the timer of the collector collects. A dropped statement or connection keeps its lock until its handle has gone too. */
    tick(hasLock) {
      eachTick?.();
      if (!hasLock) return void ((lockedTicks = 0), (lockedLimit = 2));
      request(Op.SWEEP);
      if (++lockedTicks < lockedLimit || nanoseconds() < paidAt) return;
      lockedLimit = lockedTicks + (lockedTicks < 64 ? lockedTicks : 64);
      const start = nanoseconds();
      (collect(), (paidAt = start + 20 * (nanoseconds() - start)));
    },
  };
  const isTooLong = x => typeof x === "string" && x.length >= 2 ** 19 && binding.isTooLong(x);
  const refuseLength = follower => request(Op.SETTLED, follower, false, new RangeError("Out of memory"));
  const rejectFollower = (reason, follower) =>
    isTooLong(reason) ? refuseLength(follower) : request(Op.SETTLED, follower, false, withStack(reason));
  const [unsubscribed, unpaired] = [[], []];
  function pairAll() {
    for (let place; (place = unpaired.shift());)
      try {
        request(Op.PAIR, process, ...place);
      } catch {
        // The stack is full, or static code has only asked a question.
        return (unpaired.push(place), binding.followLater());
      }
  }
  /** By a copy that has settled early, the promise that has its earlier reactions until their turn. */
  const takenReactions = new WeakMap();
  /** How many requests of `follow` are in progress. */
  let subscriptions = 0;
  /** The pending promises whose request has failed, as on a full stack. Each message tries them again. */
  const postponed = [];
  function follow() {
    if (unpaired.length) pairAll();
    while (!subscriptions && postponed.length) unsubscribed.push(postponed.shift());
    let failure;
    for (let deferred; (deferred = unsubscribed.shift());) {
      subscriptions++;
      try {
        const { promise, id, isLate } = deferred;
        const state = isLate ? request(Op.THEN, promise, deferred, id, true) : request(Op.THEN, promise, deferred, id);
        if (state) OPERATIONS.settle(deferred, true, state[0], state[1]);
      } catch (error) {
        // A late one has nothing to do with this message.
        if (!deferred.isLate) failure ??= { error };
        // Only a settled one is looked at again when it next crosses.
        if (deferred.isPending) ((deferred.isLate = true), postponed.push(deferred));
      } finally {
        subscriptions--;
      }
    }
    if (failure || postponed.length) binding.followLater();
    if (failure) throw failure.error;
    if (isDecorating) return;
    try {
      isDecorating = true;
      for (const o of undecorated) decorate(o);
    } finally {
      (undecorated.clear(), (isDecorating = false));
    }
  }
  const [undecorated, closing] = [new Set(), new Set()];
  let isDecorating = false;
  /** A view's buffer is cut off with it. */
  const hiddenBuffers = new WeakMap();
  function reparentCopy(o, prototype) {
    if (prototype !== ArrayBuffer.prototype || !hiddenBuffers.has(o)) Reflect.setPrototypeOf(o, prototype);
    if (!hasRealms || !isTypedArray(o) || OPERATIONS.inherits(prototype, Object.prototype)) return;
    const buffer = Reflect.get(Uint8Array.prototype, "buffer", o);
    if (Reflect.getPrototypeOf(buffer) === ArrayBuffer.prototype)
      Reflect.setPrototypeOf(buffer, hiddenBuffers.getOrInsert(buffer, binding.foreignBuffers(prototype)));
  }
  /** The keys that a copy has been given: a list, or a set once the engine has changed them. */
  const decorations = new WeakMap();
  function decorationsAsSet(o) {
    let keys = decorations.get(o);
    if (!keys || Array.isArray(keys)) decorations.set(o, (keys = new Set(keys)));
    return keys;
  }
  /** These are the engine's own timers, and keep their members. */
  const timerCopies = new WeakSet();
  /** Gives a copy the prototype and the properties of its static object. */
  function decorate(o) {
    const mayDiffer = binding.hasOtherCode();
    if (mayDiffer) giveProperties(o);
    const [known, items, keys] = [decorations.get(o), request(Op.DECORATIONS, o), []];
    const isTimer = timerCopies.has(o);
    if (!isTimer) reparentCopy(o, items[0]);
    for (let at = 1; at < items.length;) {
      const [key, flags, x] = [items[at++], items[at++], items[at++]];
      const y = flags & 8 ? items[at++] : !(flags & 2);
      const [enumerable, configurable] = [!(flags & 1), !(flags & 4)];
      if (isTimer && key in Object(Reflect.getPrototypeOf(o))) continue;
      keys.push(key);
      Reflect.defineProperty(
        o,
        key,
        flags & 8 ? { get: x, set: y, enumerable, configurable } : { value: x, writable: y, enumerable, configurable },
      );
    }
    let n = 0;
    if (known)
      for (const key of known) if (key !== keys[n++] && request(Op.FLAGS, o, key) < 0) Reflect.deleteProperty(o, key);
    if (known || keys.length) decorations.set(o, keys);
    if (mayDiffer) noteProperties(o);
    if (!closing.size || !closing.delete(o)) return;
    if (Object.hasOwn(o, "lastIndex") && request(Op.FLAGS, o, "lastIndex") & 2)
      Reflect.defineProperty(o, "lastIndex", { writable: false });
    Reflect.preventExtensions(o);
  }

  // A static object, as the engine sees it. Its state stays static. The target only has what a proxy's invariants need.

  const keyOf = key =>
    typeof key === "string" && key.charCodeAt(0) < 58 && `${key & 0x7fffffff}` === key ? +key : key;
  const COLLECTIONS = [Map, Set, WeakMap, WeakSet, WeakRef, FinalizationRegistry].map(C => C.prototype);
  const methods = new Map();
  for (const proto of COLLECTIONS)
    for (const name of "get set add has delete clear forEach keys values entries deref register unregister".split(" "))
      if (name in proto)
        methods.set(proto[name], function (a, b, c) {
          return isWrapper(this) ? request(Op.METHOD, this, name, a, b, c) : proto[name].call(this, a, b, c);
        });
  for (const name of "union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom".split(
    " ",
  ))
    methods.set(Set.prototype[name], function (other) {
      return Set.prototype[name].call(isWrapper(this) ? new Set(request(Op.METHOD, this, "values")) : this, other);
    });
  for (const proto of [Map.prototype, WeakMap.prototype])
    for (const name of ["getOrInsert", "getOrInsertComputed"])
      methods.set(proto[name], function (key, x) {
        if (!isWrapper(this)) return proto[name].call(this, key, x);
        const computes = name !== "getOrInsert";
        const isWeak = proto === WeakMap.prototype;
        // An empty one throws for wrong arguments.
        if (computes && typeof x !== "function") proto[name].call(isWeak ? new WeakMap() : new Map(), key, x);
        if (request(Op.METHOD, this, "has", key)) return request(Op.METHOD, this, "get", key);
        if (isWeak && Object(key) !== key) proto[name].call(new WeakMap(), key, Object);
        const value = computes ? x(key === 0 ? 0 : key) : x;
        return (request(Op.METHOD, this, "set", key, value), value);
      });
  function sourceText() {
    return isWrapper(this) ? request(Op.SOURCE, this) : textOfFunction(this);
  }
  function accessorOf(holder, key, isSetter) {
    if (!isShown(holder)) return request(Op.ACCESSOR, holder, keyOf(key), isSetter);
    return function () {
      return request(Op.GET, isStatic(this) ? this : holder, keyOf(key));
    };
  }
  let reparentings = 0;
  /** A request returns this, with a prototype in it, if the static objects on the way there lack the key. */
  const INHERITED = [null];
  const leave = what => ((INHERITED[0] = what), INHERITED);
  /**
   * bridge.h makes these, with `id`, `proxy`, `prototype` and `reparentings`. `closed` is the target, once it has a copy of every key. Static code may still delete one.
   * With a field that `has_own_field` does not list as a cache, a wrapper stays as long as its object. What a cache hands out has to keep the wrapper itself.
   */
  class Wrapper {
    length() {
      return setKnownLength(this.proxy, request(Op.GET, this.proxy, "length"));
    }
    isImplicit(key) {
      return this.isClosure && (key === "name" || key === "length" || key === "prototype");
    }
    flags(key) {
      const flags = request(Op.FLAGS, this.proxy, keyOf(key));
      if (flags < 0) delete this.closed?.[key];
      return flags;
    }
    parent() {
      if (!(++climbs & 0xffff)) checkChain(this.proxy);
      if (this.reparentings !== reparentings) [this.prototype, this.reparentings] = [undefined, reparentings];
      const known = this.prototype;
      return known === undefined ? (this.prototype = request(Op.PROTOTYPE, this.proxy)) : known;
    }
    setPrototypeOf(_, prototype) {
      if (open) return request(Op.PROTOTYPE, this.proxy, prototype);
      return prototype === this.parent() || fail("the engine changing the prototype of a static object");
    }
    describe(target, key) {
      if (this.isImplicit(key)) return Reflect.getOwnPropertyDescriptor(target, key);
      const flags = this.flags(key);
      if (flags < 0) {
        const value = this.trace && !this.closed ? this.trace[key] : undefined;
        return value === undefined ? undefined : { enumerable: false, configurable: true, value, writable: true };
      }
      const enumerable = !(flags & 1);
      const configurable = !(flags & 4);
      const d =
        flags & 8
          ? {
              enumerable,
              configurable,
              get: accessorOf(this.proxy, key, false),
              set: flags & 2 ? undefined : accessorOf(this.proxy, key, true),
            }
          : { enumerable, configurable, value: request(Op.GET, this.proxy, keyOf(key)), writable: !(flags & 2) };
      if (configurable) return d;
      // An export in a cycle passes for a getter while it is undefined, and the target may have it as data by then.
      if (!Reflect.defineProperty(target, key, d) && flags & 8)
        Reflect.defineProperty(target, key, { __proto__: null, value: undefined });
      // The target of a new wrapper would not.
      if (flags === EXPORT_FLAGS) binding.anchorWrapper(this.proxy);
      return Reflect.getOwnPropertyDescriptor(target, key);
    }
    has(target, key) {
      if (this.isImplicit(key)) return key in target;
      if (key === "stack" && Error.isError(this.proxy)) return true;
      if (this.flags(key) >= 0) return true;
      const prototype = this.parent();
      if (prototype !== Array.prototype) return prototype !== null && key in prototype;
      if (key in prototype || inheritedElements.has(key)) return true;
      const index = keyOf(key);
      if (index !== key && index < firstHole) firstHole = index;
      if (index !== key && index > lastHole) lastHole = index;
      return false;
    }
    get(target, key, receiver) {
      if (this.isImplicit(key)) return target[key];
      if (key === "length" && Array.isArray(target)) return this.length();
      const flags = !open || this.closed ? this.flags(key) : -1;
      if (flags >= 0)
        return flags & 8
          ? Reflect.apply(accessorOf(this.proxy, key, false) ?? (() => {}), receiver, [])
          : request(Op.GET, this.proxy, keyOf(key));
      const found = open ? request(Op.LOOKUP, this.proxy, key, receiver) : INHERITED;
      if (found !== INHERITED) return found;
      const prototype = open ? INHERITED[0] : this.parent();
      if (key === "toString" && typeof target === "function" && !isShown(this.proxy)) {
        const method = prototype && Reflect.get(prototype, key, receiver);
        return method === Function.prototype.toString ? sourceText : (method ?? undefined);
      }
      if (key === "stack" && receiver instanceof Error)
        return Error.prototype.toString.call(receiver) + parserFrame(receiver) + request(Op.FRAMES, this.proxy);
      if (!COLLECTIONS.includes(prototype)) return prototype ? Reflect.get(prototype, key, receiver) : undefined;
      if (key === "size" && key in prototype && isWrapper(receiver)) return request(Op.METHOD, receiver, key);
      const member = Reflect.get(prototype, key, receiver);
      return methods.get(member) ?? member;
    }
    set(target, key, value, receiver) {
      if (this.isImplicit(key))
        return key === "prototype" && fail("the engine replacing .prototype of a static closure");
      if (open) {
        const isDone = request(Op.STORE, this.proxy, key, receiver, value);
        if (Array.isArray(target)) this.length();
        if (isDone !== INHERITED) return isDone;
        return binding.store(INHERITED[0] ?? { __proto__: null }, key, value, receiver);
      }
      const flags = this.flags(key);
      if (flags < 0) return binding.store(this.parent() ?? { __proto__: null }, key, value, receiver);
      if (flags & 2 || flags === EXPORT_FLAGS) return false;
      if (!(flags & 8) && receiver !== this.proxy) return binding.store({ __proto__: null }, key, value, receiver);
      flags & 8
        ? Reflect.apply(accessorOf(this.proxy, key, true), receiver, [value])
        : request(Op.SET, this.proxy, keyOf(key), value);
      if (key === "length" && Array.isArray(target)) this.length();
      return true;
    }
    // For BunStaticTierGuard.h, these three do what involves no prototype, accessor or other receiver. Otherwise they return INHERITED,
    // with null in it for a key that is missing, the accessor to call, or false if it takes a descriptor.
    hasOwn(_, key) {
      // An error only gets it at the first read.
      if (key === "stack" && Error.isError(this.proxy) && this.flags(key) < 0) {
        if (!open) return true;
        request(Op.LOOKUP, this.proxy, key, this.proxy);
      }
      return this.isClosure ? leave(false) : this.flags(key) >= 0 || leave(null);
    }
    getOwn(_, key) {
      return open && !this.isClosure ? request(Op.OWN, this.proxy, key) : leave(false);
    }
    setOwn(target, key, value, receiver) {
      if (!open || this.isClosure || receiver !== this.proxy)
        return this.hasOwn(target, key) === true ? leave(false) : INHERITED;
      const isDone = request(Op.OWN, receiver, key, value);
      if (isDone === true && Array.isArray(target)) this.length();
      return isDone;
    }
    defineProperty(target, key, given) {
      if (open) {
        if (!request(Op.DEFINE, this.proxy, key, ...Object.entries(given).flat())) return false;
        if (Array.isArray(target)) this.length();
        return given.configurable || !!this.describe(target, key);
      }
      const old = this.trace && this.flags(key) < 0 ? undefined : this.describe(target, key);
      if (!old && !this.isExtensible(target)) return false;
      const model = old ? Object.defineProperty({}, key, old) : {};
      if (!Reflect.defineProperty(model, key, given)) return false;
      const d = Object.getOwnPropertyDescriptor(model, key);
      const same = name => !!old && Object.is(old[name], d[name]);
      const flags = !d.enumerable | (d.writable ? 0 : 2) | (d.configurable ? 0 : 4);
      if (Object.keys(d).every(same)) return true;
      if (old?.writable && !old.configurable && this.flags(key) === EXPORT_FLAGS) return false;
      if (this.isImplicit(key)) return ((this.hasOwnTarget = true), Reflect.defineProperty(target, key, d));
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
      if (Array.isArray(target)) this.length();
      return d.configurable || Reflect.defineProperty(target, key, d);
    }
    deleteProperty(target, key) {
      const flags = this.isImplicit(key) ? ((this.hasOwnTarget = true), -1) : this.flags(key);
      if (flags >= 0 && flags & 4) return false;
      if (flags >= 0) request(Op.DELETE, this.proxy, keyOf(key));
      return Reflect.deleteProperty(target, key);
    }
    ownKeys(target) {
      if (this.closed) for (const key of Reflect.ownKeys(target)) this.isImplicit(key) || this.flags(key);
      if (open) return request(Op.KEYS, this.proxy);
      const keys = this.isClosure ? Reflect.ownKeys(target) : [];
      const { string = [], symbol = [] } = Object.groupBy(request(Op.KEYS, this.proxy), key => typeof key);
      if (Array.isArray(target)) {
        for (let n = 0, end = request(Op.KEYS, this.proxy, "dense"); n < end; n++)
          if (this.flags(n) >= 0) keys.push(`${n}`);
        for (const key of string) if (`${key >>> 0}` === key && key < 2 ** 32 - 1) keys.push(key);
        keys.push("length");
      } else if (Error.isError(this.proxy) && !this.closed && (this.trace ??= traceOf(this.proxy)))
        string.splice(string.indexOf("stack") >>> 0, 0, ...Object.keys(this.trace));
      return [...new Set(keys.concat(string, symbol))];
    }
    /** For UtilInspect.cpp: an empty array that has the other keys of this one. */
    withoutElements() {
      const copy = [];
      for (const key of open ? request(Op.KEYS, this.proxy, true) : request(Op.KEYS, this.proxy))
        if (key !== "length")
          Reflect.defineProperty(copy, key, {
            __proto__: null,
            enumerable: Reflect.getOwnPropertyDescriptor(this.proxy, key)?.enumerable,
          });
      return copy;
    }
    isExtensible(target) {
      if (this.closed) return false;
      if (!request(Op.IS_CLOSED, this.proxy)) return true;
      for (const key of this.ownKeys(target)) Reflect.defineProperty(target, key, this.describe(target, key));
      this.closed = target;
      return !Object.preventExtensions(Object.setPrototypeOf(target, this.parent()));
    }
    preventExtensions(target) {
      request(Op.FREEZE, this.proxy, 0);
      return !this.isExtensible(target);
    }
    apply(_, self, args) {
      if (this.id > 0) return request(Op.CALL, this.proxy, self, ...args);
      const isAt = key => (originals.get(self) ?? self)?.[key] === this.proxy;
      if (isAt(CUSTOM_INSPECT)) return request(Op.CALL, self, ...args);
      const name = ["toString", "valueOf", "toJSON", Symbol.toPrimitive].find(isAt);
      if (name) return request(Op.CONVERT, self, name, args[0]);
      // A printer only asks whether to name an object after this class.
      if (isAt(Symbol.hasInstance)) return Function.prototype[Symbol.hasInstance].call(self, args[0]);
      const items = isAt(Symbol.iterator) && request(Op.CONTENTS, self, "iterated");
      return items ? Array.from(items, likenessOf).values() : refuseShown();
    }
    construct(_, args, newTarget) {
      if (open) return request(Op.NEW, this.proxy, newTarget, ...args);
      return newTarget === this.proxy
        ? request(Op.NEW, this.proxy, ...args)
        : fail("the engine extending a static class");
    }
  }

  // Native code that reads an object's internals asks for its likeness: a shallow copy of the same class, which crosses back as the original.

  const CUSTOM_INSPECT = Symbol.for("nodejs.util.inspect.custom");
  const FLAVORS = ["function", "async function", "function*", "async function*"];
  // prettier-ignore
  const BLANKS = {
    Object: () => ({}), Array: () => [], Map: () => new Map(), Set: () => new Set(), Error: o => binding.blankError(typeOfError(o)),
    WeakMap: () => new WeakMap(), WeakSet: () => new WeakSet(),
  };
  /** In the order of JSC::ErrorType. */
  const ERROR_TYPES = ["", "Eval", "Range", "Reference", "Syntax", "Type", "URI", "Aggregate", "Suppressed"];
  function typeOfError(o) {
    while (isWrapper(o)) o = Reflect.getPrototypeOf(o);
    const isOfType = (name, type) => type > 0 && globalThis[`${name}Error`]?.prototype === o;
    return Math.max(ERROR_TYPES.findIndex(isOfType), 0);
  }
  /** The contents of these cannot be filled in afterwards. */
  const REMAKES = {
    // Except for its elements, which may be too many for a call.
    Arguments: () =>
      (function () {
        return arguments;
      })(),
    WeakRef: o => new WeakRef(contentsOf(o)[0] ?? {}),
    "Map keys": o => new Map(contentsOf(o).map(key => [key, key])).keys(),
    "Map values": o => new Map(contentsOf(o).entries()).values(),
    "Map entries": o => new Map(contentsOf(o)).entries(),
    "Set keys": o => new Set(contentsOf(o)).keys(),
    "Set values": o => new Set(contentsOf(o)).values(),
    "Set entries": o => new Set(contentsOf(o).map(entry => entry[0])).entries(),
    Generator: () => (function* () {})(),
    AsyncGenerator: () => (async function* () {})(),
    "Array Iterator": () => [].values(),
    "String Iterator": () => ""[Symbol.iterator](),
    "RegExp String Iterator": () => "".matchAll(/a/g),
    "Iterator Helper": () => [].values().take(0),
  };
  function contentsOf(o, kind) {
    const list = request(Op.CONTENTS, o);
    return list
      ? (copyAtOnce(list)?.[0] ?? Array.from(list))
      : Array.from(request(Op.METHOD, o, kind === "Map" ? "entries" : "values"));
  }
  const taken = [];
  /** A copy of a plain object or array, and its prototype. */
  function copyAtOnce(o, how = Copy.SHALLOW) {
    if (typeof o !== "object" || !(lastCopy = request(Op.COPY, o, how))) return;
    const whole = taken.pop();
    if (lastCopy !== Copy.SHALLOW || !Array.isArray(whole[0])) return whole;
    for (let all = whole[0], portion = all; portion.length === COPIED_ELEMENTS;) {
      if (!request(Op.COPY, o, -all.length)) return;
      portion = taken.pop()[0];
      for (let n = 0; n < portion.length; n++) all[all.length] = portion[n];
    }
    return whole;
  }
  let lastCopy;
  /** For a function that only reads it, and shows it to no code. A wrapper for each object in it would take far longer. */
  function dataOf(o, how) {
    if (!isWrapper(o) || (hasRealms && how !== Copy.TREE)) return o;
    if (binding.turns() !== lastTurn) epoch++;
    const whole = copyAtOnce(o, how);
    // The printer is about to ask for the members.
    const data = !whole ? !hasRealms && collectionOfData(o) : lastCopy === how ? whole[0] : void renewed(o, whole);
    return ((lastTurn = binding.turns()), data || o);
  }
  /**
   * What "wholeOf" has found for the search for buffers. It holds until static code runs.
   * If there is a buffer, the serializer gets another root and does not ask, so this must not keep any data then.
   */
  let searched;
  /** See BunStaticTierLikeness.h. */
  function wholeOf(o, isForSearch) {
    if (o === environment) return o;
    const found = searched?.id === handlerOf(o).id && searched.turn === binding.turns() ? searched : copyToSerialize(o);
    searched = isForSearch && !found.hasViews ? found : undefined;
    return !found.copy ? o : isForSearch && !found.hasViews ? undefined : found.copy;
  }
  function copyToSerialize(root) {
    if (binding.turns() !== lastTurn) epoch++;
    const hasPlans = open?.postsMessages;
    // Only a plan leaves out what has been marked.
    const mayBePlain = hasPlans || !markAsUncloneable;
    const whole = mayBePlain ? copyAtOnce(root, hasPlans ? Copy.SERIALIZED : Copy.SMALL_TREE) : undefined;
    lastTurn = binding.turns();
    return { id: handlerOf(root).id, turn: lastTurn, copy: whole?.[0], hasViews: hasPlans && whole?.[1] };
  }
  function collectionOfData(o) {
    const kind = typeof o === "object" && (handlerOf(o).shell?.kind ?? request(Op.KIND, o));
    const C = kind === "Map" ? Map : kind === "Set" && Set;
    if (!C || Reflect.getPrototypeOf(o) !== C.prototype || Reflect.ownKeys(o).length) return;
    const list = request(Op.CONTENTS, o);
    const items = list && copyAtOnce(list, Copy.WIDE_TREE)?.[0];
    return (binding.release(list), items && new C(items));
  }
  const [copyIds, originals, functionMakers] = [new WeakMap(), new WeakMap(), new Map()];
  const standFor = (o, copy) => (copyIds.set(copy, idOf(o)), originals.set(copy, o), copy);
  const ownValue = (o, key) => Reflect.getOwnPropertyDescriptor(o, key)?.value;
  function blankFunction(f, flavor, isBare) {
    // The printer takes a function's name from its source.
    const own = ownValue(f, "name");
    const name = stringify(typeof own === "string" && own[0] !== "[" ? own.replace(/^bound /, "") : "");
    const d = isBare ? undefined : Reflect.getOwnPropertyDescriptor(f, "prototype");
    const code = d?.writable === false ? "class {}" : d || flavor ? `${FLAVORS[flavor]} () {}` : "() => {}";
    if (functionMakers.size > 1024) functionMakers.clear();
    return functionMakers.getOrInsertComputed(`return { ${name}: ${code} }[${name}]`, text => new Function(text))();
  }
  /** A likeness that may not be filled in yet. That of a prototype is the prototype of that of its class. */
  function shellOf(o) {
    // In a WeakMap, those of a long chain would take the collector quadratic time.
    const handler = handlerOf(o);
    if (handler.shell) return handler.shell;
    let kind = request(Op.KIND, o);
    if (kind in REMAKES && hasRealms && !(o instanceof Object)) kind = "Object";
    if (kind in REMAKES) return { copy: standFor(o, REMAKES[kind](o)), kind };
    const C = kind === "Object" && ownValue(o, "constructor");
    const isPrototype = typeof C === "function" && isWrapper(C) && !isCutOff(C) && ownValue(C, "prototype") === o;
    const copy = isPrototype ? shellOf(C).copy.prototype : kind >= 0 ? blankFunction(o, kind) : BLANKS[kind](o);
    // The wrapper of the class has to stay while "fill" replaces the constructor. A new one would get a likeness with another prototype.
    return (handler.shell ??= { copy: standFor(o, copy ?? {}), kind, owner: isPrototype && C });
  }
  const areSame = (a, b) => a.length === b.length && a.every((x, n) => Object.is(x, b[n]));
  /** Native code may be in the middle of the copy, so what has not changed stays where it is. */
  function fill(copy, o, kind, inner) {
    if (kind === "Map" || kind === "Set") {
      const { clear, forEach, set, add } = (kind === "Map" ? Map : Set).prototype;
      const [old, items] = [[], []];
      for (const x of contentsOf(o, kind)) set ? items.push(inner(x[0]), inner(x[1])) : items.push(inner(x));
      forEach.call(copy, (value, key) => (set ? old.push(key, value) : old.push(value)));
      if (!areSame(old, items)) clear.call(copy);
      for (let n = 0; n < items.length;) set ? set.call(copy, items[n++], items[n++]) : add.call(copy, items[n++]);
    }
    let keys = Reflect.ownKeys(o);
    if (kind === "Arguments") {
      // It is new, and its keys are in order.
      for (const key of Reflect.ownKeys(copy)) if (!keys.includes(key)) Reflect.deleteProperty(copy, key);
    } else if (!areSame(keys, Reflect.ownKeys(copy)))
      for (const key of Reflect.ownKeys(copy))
        if (!(kind >= 0 && /^(name|length)$/.test(String(key)))) Reflect.deleteProperty(copy, key);
    // The printer lists symbols among the names.
    if (typeof keys.at(-1) === "symbol" && isWrapper(o)) keys = new Set([...request(Op.KEYS, o, true), ...keys]);
    for (const key of keys) {
      const d = !(kind >= 0 && key === "prototype" && key in copy) && Reflect.getOwnPropertyDescriptor(o, key);
      if (!d) continue;
      if ("value" in d) ((d.value = inner(d.value, key)), (d.writable = true));
      d.configurable = kind !== "Array" || key !== "length";
      if (!(kind >= 0 && ownValue(copy, key) === (d.value ?? NaN))) Reflect.defineProperty(copy, key, d);
    }
  }
  /** The likeness of a function leads to the main realm, and a getter from a context of node:vm could get it. */
  const isCutOff = f => hasRealms && typeof f === "function" && !(f instanceof Object);
  function memberOfLikeness(value, key) {
    if (typeof value !== "function" || !isWrapper(value) || isCutOff(value)) return value;
    if (key === "constructor") return shellOf(value).copy;
    if (key !== CUSTOM_INSPECT) return value;
    // The printer knows that it would go on forever only if it gets back the very object.
    const { [key]: method } = {
      [key](...args) {
        const result = Reflect.apply(value, this, args);
        return result === (originals.get(this) ?? this) ? this : result;
      },
    };
    return (handlerOf(value).inspector ??= method);
  }
  const parserFrame = error => (error instanceof SyntaxError ? "\n    at <parse> (:0)" : "");
  function headerOf(error) {
    const name = ownValue(error, "name") ?? ownValue(Object.getPrototypeOf(error) ?? error, "name") ?? "Error";
    return [name, ownValue(error, "message")].filter(x => x && typeof x === "string").join(": ");
  }
  /** In a closed program, an error only has frames. These are the hidden properties that the engine would make of them. */
  function traceOf(error) {
    const frames = request(Op.FRAMES, error, "listed");
    if (!frames) return false;
    const [, sourceURL, line, column] = /^ +at (?:.*? \(|async )?(.*):(\d+):(\d+)\)?$/m.exec(frames) ?? [];
    const place = line && { originalLine: +line, originalColumn: +column, line: +line, column: +column, sourceURL };
    return { __proto__: null, ...place, stack: headerOf(error) + parserFrame(error) + frames };
  }
  function withFrames(error, frames) {
    const header = headerOf(error);
    if (frames) Reflect.defineProperty(error, "stack", { value: header + frames, writable: true, configurable: true });
    return error;
  }
  let [epoch, lastTurn] = [0, 0];
  function renewed(o, whole) {
    const handler = handlerOf(o);
    if (!handler) return o;
    let { shell } = handler;
    if (handler.remade?.epoch === epoch) return handler.remade.copy;
    if (isCutOff(o) && !shell?.isBare)
      shell = handler.shell = { copy: standFor(o, blankFunction(o, 0, true)), kind: 0, isBare: true };
    if (shell?.epoch === epoch) return shell.copy;
    whole ??= copyAtOnce(o);
    const source = whole ? whole[0] : o;
    if (!shell && whole && !Object.hasOwn(source, "constructor"))
      shell = handler.shell = { copy: standFor(o, source), kind: Array.isArray(source) ? "Array" : "Object" };
    const { copy, kind } = (shell ??= shellOf(o));
    // A printer may use up an iterator. It only has to be the same one each time if it can be in a cycle.
    if (kind in REMAKES && Reflect.ownKeys(o).length) handler.remade = shell;
    if (copy === source);
    else if (whole && shell.isWhole && kind === "Array")
      for (let n = 0, length = (copy.length = source.length); n < length; n++) copy[n] = source[n];
    else fill(copy, source, kind, memberOfLikeness);
    shell.isWhole = !!whole;
    if (!(kind > 0)) Reflect.setPrototypeOf(copy, renewed(whole ? whole[1] : Reflect.getPrototypeOf(o)));
    if (kind === "Error" && !Object.hasOwn(copy, "stack")) withFrames(copy, request(Op.FRAMES, o));
    return ((shell.epoch = epoch), copy);
  }
  function likenessOf(o) {
    if (binding.turns() !== lastTurn) epoch++;
    const copy = renewed(o && o === environment ? currentVariables() : o);
    return ((lastTurn = binding.turns()), copy);
  }
  /** How many getters the readers below have run. */
  let getterCalls = 0;
  /**
   * For Bun's serializer, which has just asked for the likeness: a function that returns the next keys and values, if to clone one may run code.
   * That may change the rest. The count, which the function takes too, grows whenever the serializer may have run any.
   * Null for an error, if to clone it runs none.
   */
  function readerOf(o, count) {
    const shell = handlerOf(o)?.shell;
    if (shell?.kind === "Error") return isInertError(shell.copy) ? null : undefined;
    if (!shell || !(shell.kind === "Object" || shell.kind === "Array" || (open && isCollection(shell)))) return;
    if (shell.searchedIn !== shell.epoch) [shell.searchedIn, shell.isFlat] = [shell.epoch, hasOnlyLeaves(shell)];
    if (shell.isFlat) return;
    const members = membersToClone(o, shell, () => count + getterCalls);
    return latest => ((count = latest), members.next().value);
  }
  const isInertError = error =>
    ["name", "message", "stack"].every(key => {
      let d;
      for (let o = error; o && !d; o = Reflect.getPrototypeOf(o))
        if (isProxy(o)) return false;
        else d = Reflect.getOwnPropertyDescriptor(o, key);
      return !d || (!d.get && Object(d.value) !== d.value);
    });
  const isCollection = ({ kind }) => kind === "Map" || kind === "Set";
  function hasOnlyLeaves({ copy, kind, isWhole }) {
    const isLeaf = x => typeof x !== "object" || !x;
    if (isWhole && kind === "Array") return [].every.call(copy, isLeaf);
    // Nothing of an object is read after its last member.
    if (isWhole) return Object.values(copy).every((x, n, all) => n === all.length - 1 || isLeaf(x));
    let areLeaves = true;
    const look = (value, key) => (areLeaves &&= isLeaf(key) && isLeaf(value));
    if (isCollection({ kind })) (kind === "Map" ? Map : Set).prototype.forEach.call(copy, look);
    return areLeaves && Object.values(Object.getOwnPropertyDescriptors(copy)).every(d => !d.get && isLeaf(d.value));
  }
  /** The serializer writes an element from here on by its name. */
  const FIRST_NAMED_INDEX = 2 ** 32 - 3;
  /** The key of an element is a number, and the parts of an entry have none. Only the last value of a run is an object. */
  function* membersToClone(o, { copy, kind, isWhole }, version) {
    let run = [];
    /** Returns whether the run is over. */
    const add = (key, value) => run.push(key, value) >= 512 || typeof value === "object" || typeof value === "function";
    const take = (full = run) => ((run = []), full);
    const read = d => (d.get ? (getterCalls++, Reflect.apply(d.get, o, [])) : d.value);
    let [source, seenIn, reads] = [copy, version(), 0];
    /** After code has run, the object itself is asked, until a new copy of so many members pays. */
    function update(count) {
      if (seenIn !== version()) [source, isWhole, seenIn, reads] = [o, false, version(), 0];
      const whole = source === o && reads++ === count >>> 5 && copyAtOnce(o);
      if (whole) [source, isWhole] = [whole[0], true];
    }
    if (kind === "Map" || kind === "Set") {
      const [C, method] = kind === "Map" ? [Map, "entries"] : [Set, "values"];
      // It has to be in its place before any code runs.
      const cursor = request(Op.METHOD, o, method);
      for (let items = C.prototype[method].call(copy), behind = 0, step; !(step = items.next()).done;) {
        const item = step.value;
        behind++;
        for (const part of C === Map ? [item[0], item[1]] : [item]) {
          if (!add(undefined, part)) continue;
          if (behind && items !== cursor) (request(Op.SKIP, cursor, 0, behind), (behind = 0));
          yield take();
        }
        if (seenIn !== version()) items = cursor;
      }
    } else if (kind === "Array") {
      const { length } = copy;
      for (let n = 0, indices = [], at = 0, listedIn; n < length; n++) {
        if ((update(length), isWhole)) {
          if (n >= source.length) break;
          if (add(n, source[n])) yield take();
          continue;
        }
        const d = Reflect.getOwnPropertyDescriptor(source, n);
        if (d) {
          if (d.get && run.length) yield take();
          if (add(n < FIRST_NAMED_INDEX ? n : `${n}`, read(d))) yield take();
          continue;
        }
        if (listedIn !== seenIn) {
          // To list the elements is in vain if code runs soon.
          const end = Math.min(n + 32 * indices.length, length);
          if (open && ((n = request(Op.SKIP, o, n, end)) < end || n === length)) {
            n--;
            continue;
          }
          [indices, at, listedIn] = [Object.getOwnPropertyNames(source), 0, seenIn];
          indices.length = indices.indexOf("length");
        }
        while (at < indices.length && indices[at] < n) at++;
        n = (at < indices.length ? indices[at] : length) - 1;
      }
    }
    ((reads = 0), update(0));
    const keys = isWhole && kind === "Array" ? [] : Object.keys(source);
    for (const key of keys) {
      if (kind === "Array" && `${key >>> 0}` === key && key !== "4294967295") continue;
      if ((update(keys.length), isWhole)) {
        if (Object.hasOwn(source, key) && add(key, source[key])) yield take();
        continue;
      }
      const d = Reflect.getOwnPropertyDescriptor(source, key);
      if (d?.get && run.length) yield take();
      if (d && add(key, read(d))) yield take();
    }
    if (run.length) return run;
  }
  /** For Bun's native code, which tells a missing option from an undefined one, and takes none from Object.prototype. */
  function optionOf(o, key, receiver) {
    const found = open ? request(Op.LOOKUP, o, key, receiver) : INHERITED;
    if (found !== INHERITED) return found;
    const handler = handlerOf(o);
    const isOwn = !open && (handler.isImplicit(key) || handler.flags(key) >= 0);
    const above = isOwn ? o : open ? INHERITED[0] : handler.parent();
    if (!above || above === Object.prototype) return INHERITED;
    if (!isOwn && isWrapper(above)) return optionOf(above, key, receiver);
    return isOwn || key in above ? Reflect.get(o, key, receiver) : INHERITED;
  }
  /** Deep copies, for built-ins that ask for no likeness. `ready` may map objects to their copies. */
  function unwrapped(values, ready) {
    const seen = new Map();
    function copyOf(o) {
      if (ready?.has(o)) return ready.get(o);
      if (seen.has(o)) return seen.get(o).copy;
      const kind = isWrapper(o)
        ? request(Op.KIND, o)
        : PLAIN_KINDS.get(Object(o) === o && !isProxy(o) && Object.getPrototypeOf(o));
      if (!(kind in BLANKS)) return kind in REMAKES ? likenessOf(o) : (adapted.get(o) ?? o);
      const { copy } = seen.getOrInsert(o, { copy: BLANKS[kind](o), kind });
      if (uncloneables.has(o)) markAsUncloneable(copy);
      return isWrapper(o) ? standFor(o, copy) : copy;
    }
    const copies = values.map(copyOf);
    for (const [o, { copy, kind }] of seen) {
      fill(copy, o, kind, copyOf);
      Object.setPrototypeOf(copy, likenessOf(Object.getPrototypeOf(o)));
      // A getter may lead to one of those as well.
      for (const key of ready?.size ? Object.keys(copy) : []) {
        const { get } = Reflect.getOwnPropertyDescriptor(copy, key);
        const known = () => new Map([...ready, ...seen.entries().map(([o, { copy }]) => [o, copy])]);
        if (get) Reflect.defineProperty(copy, key, { get: () => unwrapped([Reflect.apply(get, o, [])], known())[0] });
      }
    }
    return copies;
  }
  const PLAIN_KINDS = new Map([Object, Array].map(C => [C.prototype, C.name]));
  const util = () => require("node:util");
  const INSPECTORS = new WeakSet();
  const [tableOf, printTable] = [Bun.inspect.table, console.table];
  /** These only look at the class of an object. */
  const TESTS = new Set([Object.prototype.toString, ...Object.values(types)]);
  /** These may be told to move a buffer. */
  const firstMovers = open ? [structuredClone, MessagePort.prototype.postMessage, ...open.postMessage] : [];
  const MOVERS = new WeakSet(firstMovers);
  /** The functions that bridge.h has to leave to `call`. */
  const SPECIAL = new WeakSet([fetch, performance.now, Object.freeze, Function.prototype.call, ...methods.keys()]);
  /** Text crosses much faster than instances. */
  const jsonResponse = Response.json;
  SPECIAL.add(jsonResponse).add(getBuiltinModule);
  function respondWithJSON(value, options) {
    const text = request(Op.JSON, value);
    // False means that the program has not looked at the value. Otherwise its toJSON has run already.
    return text === false ? jsonResponse(value, options) : respondWithText(text, options);
  }
  const respondWithText = (text, options) => jsonResponse(text ? binding.rawJSON(text) : { toJSON() {} }, options);
  /** As `Reader` in host.js. */
  const BODY_READERS = ["json", "bytes", "arrayBuffer"];
  /** The inverse of `parse`. Unlike `stringify`, it keeps -0 and the infinities, calls no toJSON, and takes any depth. */
  function textOfParsed(root) {
    let text = "";
    for (const waiting = [{ before: "", x: root }]; waiting.length;) {
      const { before, x } = waiting.pop();
      text += before;
      if (typeof x === "number") text += Object.is(x, -0) ? "-0" : `${x}`.replace("Infinity", "1e999");
      else if (Object(x) !== x) text += stringify(x) ?? "";
      else {
        const [isList, keys] = [Array.isArray(x), listedNames(x)];
        text += isList ? "[" : "{";
        waiting.push({ before: isList ? "]" : "}", x: undefined });
        for (let n = keys.length; n--;)
          waiting.push({ before: (n ? "," : "") + (isList ? "" : `${stringify(keys[n])}:`), x: x[keys[n]] });
      }
    }
    return text;
  }
  const { __lookupGetter__ } = Object.prototype;
  const isInert = o => !isProxy(o) && !isStatic(o);
  const listedNames = Object.keys;
  const { isRawJSON } = JSON;
  const addInspector = f => typeof f === "function" && (INSPECTORS.add(f), SPECIAL.add(f));
  [console.table, tableOf, Bun.deepMatch, ...TESTS, ...firstMovers].forEach(addInspector);
  if (open) SPECIAL.add(Function.prototype.bind);
  /** For these, a copy of plain data does as well. Each has a function that returns the arguments to use. */
  const READERS = new Map();
  const addReader = (f, prepare) => typeof f === "function" && !isProxy(f) && (READERS.set(f, prepare), SPECIAL.add(f));
  /** For arguments that come straight from the program. Their wrappers would keep all of the data until the next collection. */
  function callReader(f, self, given) {
    const args = READERS.get(f)([...given]);
    for (let n = args.length; n--;) if (args[n] !== given[n]) binding.release(given[n]);
    return Reflect.apply(f, self, args);
  }
  const allPrinted = args =>
    args.length > 1 && args.some(x => typeof x === "string" && x.includes("%"))
      ? args
      : args.map(x => dataOf(x, Copy.PRINTED));
  const withData = (args, how) => (args.length && (args[0] = dataOf(args[0], how)), args);
  const firstAsTree = (args, how = Copy.TREE) => (args[1] == null && !markAsUncloneable ? withData(args, how) : args);
  for (const key of ["log", "info", "debug", "warn", "error"]) addReader(console[key], allPrinted);
  for (const f of __readers) addReader(f, firstAsTree);
  addReader(Bun.inspect, args => withData(args, Copy.PRINTED));
  /** Each is searched once, before the program can have changed it. */
  const modulesWithReaders = new Set(["util", "v8"]);
  function findReaders(name, module) {
    if (!modulesWithReaders.delete(name)) return;
    if (name === "v8") return void addReader(module.serialize, firstAsTree);
    const { inspect, format } = module;
    const abridges = options =>
      inspect.defaultOptions?.maxArrayLength === 100 && !(Object(options) === options && "maxArrayLength" in options);
    addReader(inspect, args => (abridges(args[1]) ? withData(args, Copy.PRINTED) : args));
    addReader(format, args => (abridges() ? allPrinted(args) : args));
  }
  /** Nothing else has the results of these. See static_tier/gifts.h. */
  const GIVERS = new Set();
  function addGivers(o, ...keys) {
    for (const key of keys)
      if (typeof o?.[key] === "function" && !isProxy(o[key])) (GIVERS.add(o[key]), SPECIAL.add(o[key]));
  }
  /** The methods of statements, which need none of the tests in "call". */
  const BINDERS = new Set();
  /** Only then does bun:sqlite take a wrapper for an object of named parameters. */
  function isOrdinary(o) {
    const kind = request(Op.KIND, o);
    return kind === "Object" || kind === "Arguments" || kind === "WeakRef" || kind === "Array";
  }
  const isNamespace = o => !(o instanceof Object) && ownValue(o, Symbol.toStringTag) === "Module";
  /** Bun.gc, once there are statements. An unfinished one keeps its transaction until its handle has gone too. */
  let finisher;
  let knowsStatements = false;
  function findGivers(name, module) {
    if (name === "child_process") addGivers(module, "execSync", "execFileSync");
    if (name === "crypto")
      for (const C of [module.Cipheriv, module.Decipheriv]) addGivers(C?.prototype, "update", "final");
    if (name !== "bun:sqlite" || knowsStatements) return;
    knowsStatements = true;
    const sample = new module.Database();
    for (const query of ["select 1", "select ?"]) addGivers(sample.query(query), "all", "get", "values");
    const { raw, run, iterate } = sample.query("select ?");
    for (const f of [raw, run, iterate, sample.run]) BINDERS.add(f);
    if (typeof Bun.gc === "function") SPECIAL.add((finisher = Bun.gc));
    sample.close();
  }
  let stepInForm;
  for (const f of __givers || []) addGivers([f?.name === "FormData" ? (stepInForm = new f().keys().next) : f], 0);
  /** An alias of YAML is the same object again. */
  const { isTree } = binding;
  const give = (f, result) =>
    (f === stepInForm ? !copiesEntry(result) : __givers.includes(f) && f === Bun.YAML.parse && !isTree(result))
      ? result
      : binding.give(result);
  if (__givers)
    for (const C of [Response, Request, Blob, ReadableStream]) addGivers(C.prototype, "json", "bytes", "arrayBuffer");
  // A copy takes more of the program's heap than a handle.
  if (stepInForm) binding.expectForms(stepInForm, open ? 2 ** 24 : 2 ** 23);
  const copiesEntry = step => binding.copiesEntry(step.done);
  /** A copy of their first argument does as well. See static_tier/messages.h. */
  const portMethods = open?.postsMessages ? MessagePort.prototype : undefined;
  const postToPort = portMethods?.postMessage;
  const SERIALIZERS = new WeakSet(portMethods && [postToPort, Worker.prototype.postMessage]);
  /** Each is searched once, before the program can have changed it. */
  const modulesWithSerializers = new Set(["v8", "bun:jsc", "worker_threads"]);
  function findSerializers(name, module) {
    if (!modulesWithSerializers.delete(name)) return;
    if (name === "worker_threads") {
      const post = module.Worker?.prototype?.postMessage;
      return void (typeof post === "function" && !isProxy(post) && SERIALIZERS.add(post));
    }
    if ([module.serialize, module.deserialize].some(f => typeof f !== "function" || isProxy(f))) return;
    (SERIALIZERS.add(module.serialize), DESERIALIZERS.add(module.deserialize), SPECIAL.add(module.deserialize));
  }
  const DESERIALIZERS = new Set();
  const EVALUATORS = new Set();
  const addEvaluator = f => (EVALUATORS.add(f), SPECIAL.add(f));
  const CHANGES_BUILTIN =
    /\b(?:(?:[A-Z]\w{2,8}\d)?Array|String|Number|Boolean|BigInt|Object|Function|Date|RegExp|(?:Weak)?(?:Map|Set)|Promise|Math|JSON|Reflect|Symbol)(?:\.prototype(?!\.\w+\.)|\.\w+\s*[|?]*=[^=]|\s*,\s*["'{]|\[)/;
  /** Whether a text has seemed to change a built-in by its name. The seal silently refuses a change to one that static code has passed. */
  let textChangesBuiltin = false;
  const expectTexts = (...texts) => expectSources(texts, true);
  function expectSources(texts, runsHere) {
    if (texts.length) nameAll();
    for (const text of texts)
      if (typeof text === "string") {
        // That is how text is kept from the global variables.
        if (tamed.size && /\bwith\s*\(/.test(text)) refuseTaming();
        textChangesBuiltin ||= CHANGES_BUILTIN.test(text);
        expectCode(false, runsHere ? text : undefined);
      }
  }
  let unseen;
  function warnOnce(text) {
    if ((unseen ??= new Set()).size < unseen.add(text).size)
      try {
        firstAt(getBuiltinModule("fs"), "writeSync")(2, `warn: ${text}\n`);
      } catch {
        // The program must go on even if stderr is full or closed.
      }
  }
  const warnOfUnseen = what => warnOnce(`statically compiled code does not see ${what}`);

  // Static code hears of what text or a module changes in the built-ins that both tiers have. See static_tier/changes.h.

  const { env } = process;
  /** For each such member, the Former of its first change. Only once such code may run. */
  let overwritten;
  /** The latest values of the members that have native setters. */
  let nativeValues;
  /** Of a Bun.ModuleGraph. */
  let onDisposal;
  const frameNatives = new Map();
  const lexicalHolders = new Map();
  /** For each object of MIRRORED, what tells of a change to a key. It returns whether the table has that key. */
  const mirrors = new Map();
  const twins = [];
  function addTwin(o) {
    if (!twins.includes(o)) (twins.push(o), overwritten && binding.followObject(o));
    return o;
  }
  function followBuiltin(o, path) {
    if (Object(o) !== o || isProxy(o)) return;
    const [root, ...steps] = parse(path);
    const key = steps.length ? String(steps.at(-1).at(-1)) : root;
    const isHolder =
      typeof o === "function"
        ? isCapital(key[0]) || (key === root && root.includes(":"))
        : key === root || STREAMS.includes(key);
    if (!isHolder && !HOLDERS.has(key)) return;
    followedBuiltins.add(o);
    // The library's classes of streams cross as these. Nothing else would lead to followModule.
    if (root === "node:stream" && staticModules !== undefined) getBuiltinModule(root);
    if (o === Object.prototype || (LANGUAGE.test(root) && o !== ofAsyncGenerators())) ofLanguage.add(o);
    // A preload may have got to it first. Some members of modules are frozen from the start.
    const isLate = isClosed(o) && (ofLanguage.has(o) || Object.hasOwn(globalThis, nameOfHolder(o).split(".")[0]));
    if (!ISOLATED_MODULES.includes(path) || exposedModules.has(o)) binding.followObject(o, isLate);
  }
  const followedBuiltins = new Set();
  /** Those of them that static code freezes together with the engine. */
  const ofLanguage = new Set();
  /** Where their paths start. That to Function.prototype starts at "isNaN". The system library has its own WeakRef and a few others. */
  const LANGUAGE =
    /^(\(.*|isNaN|Object|Function|(\w+\d(Clamped)?)?Array|String|Number|Boolean|Symbol|BigInt|RegExp|Date|(Eval|Range|Reference|Syntax|Type|URI|Aggregate|Suppressed)?Error|(Weak)?(Map|Set)|Promise|Iterator|(Shared)?ArrayBuffer|DataView|Math|JSON|Reflect|Proxy|Atomics)$/;
  /** The engine's Object.prototype is never extensible. */
  const isClosed = o => (o === Object.prototype ? Object.isSealed(o) : !Object.isExtensible(o));
  function followMethod(f) {
    f = adapted.get(f) ?? f;
    if (followedBuiltins.has(f) || places.has(f) || twins.includes(f) || !isOwnFunction(f)) return;
    (ofLanguage.add(f), binding.followObject(f, isClosed(f)));
  }
  const isCapital = letter => letter >= "A" && letter <= "Z";
  const isClassName = key => (isCapital(key[0]) && key !== key.toUpperCase() && !key.includes("_")) || key === "ECDH";
  /** The members of modules, besides classes, that have members which a program may change. */
  const HOLDERS = new Set(
    "promises types win32 posix strict scheduler finished realpath realpathSync startupSnapshot constants STATUS_CODES METHODS signals errno inspect promisify asyncWrapProviders prototype".split(
      " ",
    ),
  );
  /** The name of the module, the path and the module of each of their followed objects. The system library may have its own there. */
  const places = new Map();
  function followPlace(o, ...place) {
    if (Object(o) === o && !isProxy(o) && !places.has(o))
      (places.set(o, place), binding.followObject(o), addPair(o, ...place));
  }
  /** The objects of Op.PAIR, and by number each with its place. Some would arrive as the system library's version. */
  const [paired, pairs] = [new Set(), []];
  function addPair(o, name, path, module) {
    // With moved code, this runs before static code can take a request.
    if (staticModules === undefined || paired.has(o) || twins.includes(o) || (!path && followedBuiltins.has(o))) return;
    const id = pairs.push([o, name, path]) - 1;
    (paired.add(o), unpaired.push([name, path, id, followedBuiltins.has(module) && module]), pairAll());
  }
  /** The system library has made its version of a member of a global, such as Intl.NumberFormat. */
  function followVersion(name, root, key, isInterface) {
    const o = firstAt(root, key);
    if (Object(o) !== o || isProxy(o) || isWrapper(o) || (typeof o === "function" && !isOwnFunction(o))) return;
    // Its prototype stands for the library's.
    if (isInterface) return addPair(o, name, key, root);
    followLate(o, name, key, root);
    if (typeof o === "function") followLate(ownValue(o, "prototype"), name, key + ".prototype", root);
  }
  function followLate(holder, ...place) {
    if (!holder || places.has(holder)) return;
    // Other code has changed these before.
    const changed = Reflect.ownKeys(holder).filter(key => {
      const d = Reflect.getOwnPropertyDescriptor(holder, key);
      const f = ownValue(d, "value") ?? ownValue(d, "get");
      // Sealing alone has every member count as overwritten.
      if (overwritten.get(holder)?.delete(key) && !Object.isSealed(holder)) return true;
      if (typeof f !== "function" || isOwnFunction(f) || isStatic(f)) return false;
      return !/^(async|class) [^{]*\{ \[native code\] \}$/.test(textOfFunction(f));
    });
    followPlace(holder, ...place);
    const own = changed.length && request(Op.OWN_VERSION, process, ...place);
    for (const key of own && own !== holder ? changed : [])
      tellChange(holder, key, Object.hasOwn(own, key) ? Former.DATA : Former.ABSENT, undefined);
  }
  /** The engine's node:fs/promises once other code has it, and whether the system library has loaded its own. */
  let filePromises, hasFileHandles;
  /**
   * For a class of UNEXPORTED in open/system.js. Its place has no name, and only leads to warnings.
   * No member is passed on, since each tier may run its own copy of a patch.
   */
  function followUnexported(name) {
    if (name === "FileHandle" && ((hasFileHandles = true), !filePromises)) return;
    followLate(binding.unexportedPrototype(name, filePromises), "", name + ".prototype", undefined);
  }
  function warnOfUnexported(o, key, former) {
    if (former === Former.ABSENT && !(key in Object(Reflect.getPrototypeOf(o))))
      entryOf(additions, o, new Set()).add(key);
    const name = `${places.get(o)[1]}.${String(key)}`;
    if (!additions.get(o)?.has(key) && (!isQuiet() || remedyFor(name))) warnOnce(textOfReplaced(name));
  }
  const textOfReplaced = name =>
    `${name} was replaced by code outside of this executable, and its own code goes on using the original${remedyFor(name)}`;
  /** It saves static code two requests for each of them. */
  function listOfMembers(id) {
    const [o] = pairs[id];
    let list = "\n";
    for (const key of Object.getOwnPropertyNames(o)) {
      const value = ownValue(o, key);
      list += isPlain(value)
        ? `${key} ${typeof value} ${value}\n`
        : `${key} ${isOwnFunction(value) ? "function" : ""}\n`;
    }
    return list;
  }
  const nameOfPair = id => pairs[id].slice(1).filter(Boolean).join(".").replace("globalThis.", "");
  const isPlain = x => Object(x) !== x && typeof x !== "symbol";
  const isMirrored = (path, key) =>
    MIRRORED.split("\n").some(line => line.split(":").every((words, n) => words.split(" ").includes(n ? key : path)));
  const isQuiet = () => ownValue(env, "NODE_NO_WARNINGS") === "1" || ownValue(process, "noProcessWarnings");
  /** Without the system library, there is only one copy of the network's modules. With inference, a preload would still be missed. */
  const remedyFor = owner =>
    /^(node:(net|tls|https?|_http_agent)|Listener|(TCP|UDP|ServerWeb)Socket)\b/.test(owner)
      ? '. Build with "--without system,inference" to make it apply'
      : "";
  function warnOfMissed(key, owner) {
    // Warnings are mostly turned off for the sake of deprecations, and a missed hook of the network may be a check of access.
    if (isQuiet() && (!remedyFor(owner) || /STATUS_CODES|METHODS/.test(owner + String(key)))) return;
    warnOnce(
      `code that is not statically compiled does not see what the program has done to "${String(key)}" of ${owner}${remedyFor(owner)}`,
    );
  }
  /** For each proxy that warns: the function behind it, and whether that is inherited. */
  const unpatched = new WeakMap();
  // A new member may be half of a patch: a mark that it has been made, or the original of a function that it replaces.
  // Other code's copy of that patch would then skip itself. So a module has no new members while it lacks another change.

  /** By module, or by global class: the names of the changes that it lacks, and by name the new members. */
  const patches = new Map();
  const patchAt = name => patches.getOrInsertComputed(name, () => ({ lacked: new Set(), added: new Map() }));
  const patchOf = (name, path) =>
    patchAt(
      name === "node:process" || /^(globalThis|crypto|[A-Z]\w+)$/.test(name) ? path.split(".")[0] : name.split("/")[0],
    );
  function isHeldBack([name, path], key) {
    const [{ lacked, added }, member] = [patchOf(name, path), `${name} ${path} ${String(key)}`];
    return lacked.has("new " + member) || (lacked.size > 0 && added.has(member));
  }
  function putMember(o, key, d) {
    try {
      return d ? Reflect.defineProperty(o, key, { __proto__: null, ...d }) : Reflect.deleteProperty(o, key);
    } catch {
      // AOT has locked it.
      return false;
    } finally {
      binding.forgetChange(o, key);
    }
  }
  function putAddition({ o, key, owner }, given) {
    missed.get(o)?.delete(key);
    entryOf(additions, o, new Set())[given ? "add" : "delete"](key);
    if (!given) overwritten.get(o)?.delete(key);
    if (!putMember(o, key, given)) missChange(o, key, given, owner);
  }
  function lackChange({ lacked, added }, name, isLacked, isEarlier) {
    const wasWhole = !lacked.size;
    lacked[isLacked ? "add" : "delete"](name);
    if (wasWhole === !lacked.size) return;
    for (const it of added.values()) {
      const { o, key, given } = it;
      if (!isLacked) Object.hasOwn(o, key) || putAddition(it, given);
      if (!isLacked || overwritten.get(o)?.has(key)) continue;
      // Other code may have come to rely on an older one.
      if (isEarlier || it.textCount === textCount || !hasSign(typeof key === "symbol" ? IMPLICIT_SIGNS : [key || "["]))
        (putAddition(it, undefined), missChange(o, key, given, it.owner));
    }
  }
  /**
   * The program changes the system library's version of an object. The engine takes a new member or a plain value.
   * It keeps its own functions and objects, whose classes and state are others, and warns. An earlier change has come before the pair.
   */
  function takeMember(id, key, given, kind, isEarlier) {
    const [[o, name, path], owner] = [pairs[id], nameOfPair(id)];
    if (isMirrored(owner.replace("node:", "").replace("http.Agent", "_http_agent.Agent"), key)) return;
    // graceful-fs puts these behind accessors, only to open a file again when there are too many.
    if (name === "node:fs" && /(Read|Write)Stream$/.test(String(key)) && given?.set) return;
    // One that other code loads would not wrap the engine's `close`.
    if (key === Symbol.for("graceful-fs.queue")) return;
    const put = d => putMember(o, key, d);
    const [patch, member] = [patchOf(name, path), `${name} ${path} ${String(key)}`];
    let [holder, d] = [o];
    while (holder && !isProxy(holder) && !(d = Reflect.getOwnPropertyDescriptor(holder, key)))
      holder = Reflect.getPrototypeOf(holder);
    const field = d && Object.hasOwn(d, "get") ? "get" : "value";
    const held = d?.[field];
    const [own, isInherited] = unpatched.get(held) ?? [held, holder !== o];
    const value = given && ownValue(given, "value");
    if (!name && (typeof own !== "function" || additions.get(o)?.has(key))) return;
    if (!d || additions.get(o)?.has(key)) {
      // Such a function takes the library's instances only.
      const isLacked = !!given && kind !== Member.CHANGED && path.endsWith(".prototype");
      if (isLacked || !given) patch.added.delete(member);
      lackChange(patch, "new " + member, isLacked, isEarlier);
      if (isLacked) return missChange(o, key, given, owner);
      const it = { o, key, given, owner, textCount: isEarlier ? -1 : textCount };
      // Another copy of the patch would have a symbol of its own.
      const isNamed = typeof key === "symbol" ? Symbol.keyFor(key) !== undefined : keyOf(key) === key;
      if (given && isNamed && (!d || patch.added.has(member))) {
        // That has the texts counted.
        if (!d && !hasNewMisses) binding.pollAfter(2);
        patch.added.set(member, it);
        if (!d && patch.lacked.size) return missChange(o, key, given, owner);
      }
      return putAddition(it, given);
    }
    if (field === "value" && isPlain(own) && (!given || (Object.hasOwn(given, "value") && isPlain(value))))
      return void (put(given && !isInherited ? { value } : given) || warnOfMissed(key, owner));
    const first = firstValues.get(o)?.get(key);
    // Other code has replaced it, and the program puts back its original.
    if (
      kind === Member.ORIGINAL &&
      overwritten.get(o)?.has(key) &&
      typeof first === "function" &&
      put({ value: first })
    )
      return (overwritten.get(o).delete(key), lackChange(patch, member, false));
    const isSame =
      kind === Member.ORIGINAL || (given ? own !== undefined && Object.is(ownValue(given, field), own) : isInherited);
    lackChange(patch, member, !isSame, isEarlier);
    // Nothing would call it.
    if (!isSame && typeof own === "function" && given && Object.hasOwn(given, "value") && typeof value !== "function")
      return field === "value" ? warnOfMissed(key, owner) : missChange(o, key, given, owner);
    if (unpatched.has(held)) return void (isSame && put(isInherited ? undefined : { [field]: own }));
    if (isSame) return void missed.get(o)?.delete(key);
    // Bun's modules take another course unless these are their own, so no proxy may stand for them.
    if (
      path.endsWith("prototype") &&
      /^(_|(open|write|assignSocket|addRequest|createConnection|createSocket)$)/.test(String(key))
    )
      return missChange(o, key, given, owner, IMPLICIT_SIGNS);
    if (!name && isInherited) return missChange(o, key, given, owner, IMPLICIT_SIGNS);
    if (path === "Assert.prototype") return missChange(o, key, given, owner);
    // These are compared by identity.
    if (typeof own !== "function" || isClassName(String(key)) || key === "constructor")
      return path.endsWith("prototype") ? missChange(o, key, given, owner) : warnOfMissed(key, owner);
    // It may never be called.
    const handler = {
      __proto__: null,
      apply: (f, self, args) => (warnOfMissed(key, owner), delete handler.apply, Reflect.apply(f, self, args)),
    };
    const proxy = new Proxy(own, handler);
    if (field === "value" && !isInherited && isOwnFunction(own)) entryOf(entryOf(firstValues, o, new Map()), key, own);
    unpatched.set(proxy, [own, isInherited]);
    if (!put({ ...(isInherited && { ...d, enumerable: given.enumerable, configurable: true }), [field]: proxy }))
      missChange(o, key, given, owner);
  }

  // AOT has locked most built-ins of the language, and this file needs others as they are. So a change of the program's stays with static code.
  // Nothing tells when other code reads such a member. The warning comes if its text has the name.

  /** By object and key: the descriptor, the name of the object, and whether the texts so far have been searched. */
  const missed = new Map();
  /** By word, whether a text so far has it. */
  const knownWords = new Map();
  let [textCount, hasUnknownText, hasNewMisses] = [0, false, false];
  function missChange(o, key, given, owner, signs) {
    entryOf(missed, o, new Map()).set(key, { given, owner, isSearched: false, signs });
    if (((hasNewMisses = true), overwritten)) binding.pollAfter(2);
  }
  /** The language looks these up by itself, as it does symbols. */
  const IMPLICIT_KEYS = "__proto__ exec join next return then toString valueOf".split(" ");
  /** Code that has none of these leads to no such lookup. */
  const IMPLICIT_SIGNS = ". [ + ` await of new instanceof String Number".split(" ");
  /** Returns words or operators of which code needs one to get to a member. */
  function signsOf(o, key, { given }) {
    // A "for...in" finds such a member on every object.
    const signs = o === Object.prototype && given?.enumerable ? ["in"] : [];
    if (key === "toJSON" || key === "toISOString") return [...signs, key, "toJSON", "stringify", "json"];
    if (key === "__proto__" && !nameOfHolder(o).endsWith(".prototype"))
      return Object.hasOwn(globalThis, nameOfHolder(o)) ? [nameOfHolder(o)] : [];
    // The program's own arrays inherit such an element here too.
    if (o === Array.prototype && keyOf(key) !== key) return ["Array", "[]", "[,"];
    const isImplicit = typeof key === "symbol" || !key || keyOf(key) !== key || IMPLICIT_KEYS.includes(key);
    return isImplicit ? [...signs, ...IMPLICIT_SIGNS] : [...signs, key];
  }
  function hasSign(words, text) {
    if (hasUnknownText) return words.length > 0;
    if (text !== undefined) return words.some(word => binding.hasWord(word, text));
    if (knownWords.size > 256) knownWords.clear();
    return words.some(word => knownWords.getOrInsertComputed(word, () => binding.hasWord(word, undefined)));
  }
  /** Those of core-js do what the engine's do. */
  function isPolyfill(key, given) {
    if (!Object.hasOwn(globalThis, "__core-js_shared__")) return false;
    // It deletes a member before it defines that, and does not mark its iterators.
    if (!given || key === Symbol.iterator) return true;
    const f = ownValue(given, "value") ?? ownValue(given, "get");
    return typeof f === "function" && unlessThrown(Op.IS_POLYFILL, globalThis, f);
  }
  function nameOfHolder(o) {
    if (o === globalThis) return "globalThis";
    const C = ownValue(o, "constructor") ?? firstValues.get(o)?.get("constructor");
    if (typeof C === "function" && ownValue(C, "prototype") === o) return `${ownValue(C, "name")}.prototype`;
    const name = ownValue(o, typeof o === "function" ? "name" : Symbol.toStringTag);
    return (typeof name === "string" && name) || "a built-in";
  }
  let switchesToWait = 1;
  /** Takes a text that is about to run, or null for what other code has evaluated. Nothing tells of that, so it is searched ever more rarely. */
  function searchMissed(text) {
    if (typeof text === "string" && ++textCount)
      for (const [word, isFound] of knownWords) knownWords.set(word, isFound || binding.hasWord(word, text));
    if (text === null && hasNewMisses) text = undefined;
    if (!missed.size || !textCount || !(hasNewMisses || text !== undefined)) return;
    ((hasNewMisses = false), binding.pollAfter(0));
    for (const [o, members] of missed) {
      for (const [key, it] of members) {
        const isNew = !it.isSearched;
        it.isSearched = true;
        const signs = (it.signs ??= signsOf(o, key, it));
        if (isNew && isPolyfill(key, it.given)) members.delete(key);
        else if ((text !== undefined && hasSign(signs, text)) || (isNew && hasSign(signs, undefined)))
          (members.delete(key), warnOfMissed(key, it.owner ?? nameOfHolder(o)));
      }
      if (!members.size) missed.delete(o);
    }
    if (text === null) switchesToWait *= 1.5;
    if (missed.size && switchesToWait < 2 ** 31) binding.pollAfter(switchesToWait | 0);
  }
  /** For an operation that runs no other code. The program may yet undo its change. */
  const withoutSearch =
    f =>
    (...args) => {
      if (hasNewMisses && overwritten) binding.pollAfter(0);
      const result = f(...args);
      // The first switch ends this operation.
      if (hasNewMisses && overwritten) binding.pollAfter(2);
      return result;
    };
  /** By object and key, what is to be done once there is other code. */
  const laterChanges = new Map();
  function changeLater(o, key, given, change) {
    const changes = entryOf(entryOf(laterChanges, o, new Map()), key, []);
    if (changes.push({ given, change }) < 32) return;
    // Those behind it only change its attributes.
    const at = changes.findLastIndex(
      ({ given }) => !given || Object.hasOwn(given, "value") || Object.hasOwn(given, "get"),
    );
    laterChanges.get(o).set(
      key,
      changes.filter((_, n) => n === at || n > Math.max(at, 24)),
    );
  }
  /** These keep what they are given in variables of their module. "joinCopies" has those of the network. */
  const SETTERS = [
    "setDefaultHighWaterMark",
    "INSPECT_MAX_BYTES",
    "defaultMaxListeners",
    "captureRejections",
    "syncBuiltinESMExports",
  ];
  /** Static code passes a setting on to the engine in turn. */
  let isRepeating = false;
  /** The names of the modules that static code may have a version of, once it has told them. It uses the engine's objects for the others. */
  let staticModules;
  function followModule(module, name) {
    // It is about to be imported. Loading it this way leads back here.
    if (module === null) return expectImport(getBuiltinModule(name), name);
    // Its namespace is being made.
    if (!name) return importedExports(module);
    network?.noteModule(name, module);
    if (Object(module) !== module || isProxy(module) || followedModules.has(module)) return;
    followedModules.add(module);
    const isLazy = key => Object.hasOwn(Reflect.getOwnPropertyDescriptor(module, key), "get");
    if (isInPreload && open) lazyExports.set(module, Object.keys(module).filter(isLazy));
    // See nameAll.
    if (isInPreload && roots.has(name)) moduleAt(name);
    // Static code may know it as a member of that one.
    if (/\/(strict|win32)$/.test(name)) getBuiltinModule(name.split("/")[0]);
    const hasVersion = followedBuiltins.has(module) || (staticModules?.includes(` ${name.split("/")[0]}`) ?? true);
    const follow = (o, path) => hasVersion && followPlace(o, name, path, module);
    const repeated = (f, key, isMethod) =>
      new Proxy(f, {
        apply(_, self, args) {
          if (isRepeating) return;
          const result = Reflect.apply(f, self, args);
          try {
            isRepeating = true;
            return (request(Op.REPEAT, module, name, key, isMethod, ...args), result);
          } finally {
            isRepeating = false;
          }
        },
      });
    function followMember(x, key) {
      if (key === "promises") followModule(x, name + "/promises");
      else if ((HOLDERS.has(key) || key.endsWith(".prototype")) && !isWrapper(x)) follow(x, key);
      else if (typeof x === "function" && !isProxy(x)) {
        (follow(x, key), follow(ownValue(x, "prototype"), key + ".prototype"));
        // As in node:tty.
        const get = hasVersion && Reflect.getOwnPropertyDescriptor(x, "prototype")?.get;
        if (
          isOwnFunction(get) &&
          Reflect.defineProperty(x, "prototype", { get: following(get, "prototype", x, key + ".") })
        )
          binding.forgetChange(x, "prototype");
      }
      return x;
    }
    function following(get, key, holder = module, prefix = "") {
      const getter = new Proxy(get, {
        apply(_, self) {
          const had = ownValue(holder, key);
          const value = Reflect.apply(get, self, []);
          // It may have put the value in its place.
          if (had !== ownValue(holder, key)) binding.forgetChange(holder, key);
          return followMember(value, prefix + key);
        },
      });
      return (followingGetters.add(getter), getter);
    }
    for (const key of Object.getOwnPropertyNames(module)) {
      const isHolder = HOLDERS.has(key) || isClassName(key);
      if (!isHolder && !SETTERS.includes(key)) continue;
      const { value, get, set, configurable } = Reflect.getOwnPropertyDescriptor(module, key);
      if (isHolder) {
        // A getter loads what it gives.
        if (!isOwnFunction(get) && !followingGetters.has(get)) followMember(value, key);
        else if (Reflect.defineProperty(module, key, { get: following(get, key) })) binding.forgetChange(module, key);
      } else if (!isOwnFunction(value ?? set)) continue;
      else if (set && !configurable) {
        polled.push({ module, name, key, value: module[key] });
        // The other one is kept under a symbol of the prototype.
        if (key === "defaultMaxListeners") binding.followGetter(get);
      } else if (Reflect.defineProperty(module, key, { [set ? "set" : "value"]: repeated(value ?? set, key, !set) })) {
        binding.forgetChange(module, key);
        // The system library's calls this one in turn.
        if (key === "syncBuiltinESMExports") entryOf(entryOf(firstValues, module, new Map()), key, value);
      }
    }
    follow(module, "");
    if (name === "node:vm") expectScripts();
    if (name === "node:fs/promises" && ((filePromises ??= module), hasFileHandles)) followUnexported("FileHandle");
    if (name === "node:os") for (const key of ["signals", "errno"]) follow(module.constants?.[key], "constants." + key);
    if (name === "node:util")
      for (const key of ["defaultOptions", "styles", "colors"]) follow(module.inspect?.[key], "inspect." + key);
  }
  /** By module, what Op.IMPORTED has given for the import that is under way. */
  const importedMembers = new Map();
  /** For each module that followModule has heard of in a preload, the keys of its first accessors. */
  const lazyExports = new Map();
  function settleImports(module, name) {
    // For the other modules, this also comes before a require.
    if (name.startsWith("node:") && lazyExports.has(module))
      unlessThrown(Op.IMPORTED, process, name, undefined, ` ${lazyExports.get(module).join(" ")} `);
  }
  function expectImport(module, name) {
    if (isInPreload) return settleImports(module, name);
    const members = places.has(module) && staticModules !== undefined && request(Op.IMPORTED, process, name, module);
    if (!members) return void importedMembers.delete(module);
    importedMembers.set(module, members);
    // AOT takes the exports from the fields of a module that never had another member, without asking for the next function.
    const key = Symbol();
    if (Reflect.defineProperty(module, key, { __proto__: null, configurable: true }))
      (Reflect.deleteProperty(module, key), binding.forgetChange(module, key));
  }
  /** The program's own import of the module has come before those changes. */
  function importedExports(module) {
    const earlier = importedMembers.get(module);
    if (!importedMembers.delete(module)) return;
    const members = Object.setPrototypeOf(Object.getOwnPropertyDescriptors(module), null);
    for (const [key, given] of Object.entries(earlier)) {
      const held = ownValue(module, key);
      const isFirst = given === undefined || given === replaced.get(module)?.get(key);
      const value = isFirst ? (firstValues.get(module)?.get(key) ?? given) : unpatched.has(held) ? held : given;
      if (value !== undefined) members[key] = { value, enumerable: true };
      else if (additions.get(module)?.has(key)) delete members[key];
      else if (firstMembers.get(module)?.get(key)) members[key] = firstMembers.get(module).get(key);
    }
    const copy = { __proto__: null };
    for (const key in members) Reflect.defineProperty(copy, key, { __proto__: null, ...members[key] });
    return copy;
  }
  let defaultHook = open && Error.prepareStackTrace;
  /** An open program starts without one, so it puts back undefined. See open/traces.js. */
  const orDefaultHook = (o, key, value) =>
    key === "prepareStackTrace" && value === undefined && replaced.get(o).get(key) === undefined ? defaultHook : value;
  const NATIVE_SETTERS = new Map(
    Object.entries({ title: process, prepareStackTrace: Error, onmessage: globalThis, onerror: globalThis }),
  );
  const hasNativeValue = (o, key) => NATIVE_SETTERS.get(key) === o;
  const [followedModules, followingGetters] = [new Set(), new Set()];
  /** The settings whose setters cannot be replaced. */
  const polled = [];
  function pollSettings() {
    for (const setting of polled) {
      const { module, name, key, value } = setting;
      try {
        if (value !== (setting.value = module[key])) request(Op.REPEAT, module, name, key, false, setting.value);
      } catch {
        warnOfChange(key);
      }
    }
  }
  const poll = () => (hasEarlyStreams && shareStreams(), pollSettings(), searchMissed(null));
  const expectCode = (keepsWrappers, text) => (binding.expectCode(keepsWrappers), expectChanges(text));
  /** The seal only refuses a change silently if evaluated text has been given the built-in. */
  function expectModuleText(text) {
    ((textChangesBuiltin = true), expectChanges(text));
  }
  let [hasVM, expectsScripts] = [false, false];
  const expectScripts = () => void (expectsScripts ||= (request(Op.SHARE, process, true), true));
  function expectChanges(text) {
    if (open && !overwritten) {
      (nameAll(), (staticModules = request(Op.SHARE, process)), followAll());
      for (const members of laterChanges.values())
        for (const changes of members.values()) for (const { change } of changes) change();
      (laterChanges.clear(), unpaired.push([""]), pairAll());
    }
    if (hasVM) expectScripts();
    if (!open) return;
    searchMissed(text);
    if (text) network.noteText(text);
    // That changes nothing in the engine, so only the text tells of it.
    if (text?.includes("preventExtensions(Object.prototype)")) warnOfFreezing(Object.prototype);
    if (text?.includes("STATUS_CODES") || text?.includes("METHODS")) binding.expectElements();
  }
  /** By path, those that system/process.js calls. The engine's code may replace them with functions that call that file's. */
  const processMethods = new Map();
  const PROCESS_METHODS =
    "on once addListener prependListener prependOnceListener off removeAllListeners emit listeners eventNames exit reallyExit kill _kill";
  function followAll() {
    for (const key of PROCESS_METHODS.split(" ")) processMethods.set("process." + key, firstAt(process, key));
    // The engine makes these when they are first read, and then they could not be told from what has been stored there.
    for (const key of ["crypto", "navigator", ...TIMER_NAMES.split(" ")]) ownValue(globalThis, key);
    for (const key of "arch argv argv0 browser execArgv execPath features hrtime memoryUsage pid platform release version versions".split(
      " ",
    ))
      ownValue(process, key);
    nativeValues = {};
    for (const [key, o] of NATIVE_SETTERS) nativeValues[key] = key === "title" ? o.title : ownValue(o, key);
    overwritten = new Map();
    binding.shareTimers();
    binding.followObject(globalThis);
    shared.forEach(followBuiltin);
    followIterators();
    for (const o of [...twins, ...mirrors.keys()]) binding.followObject(o);
    for (const key of ["features", "hrtime", "memoryUsage", "release", "versions"])
      followPlace(firstAt(process, key), "node:process", key, process);
    if (staticModules?.includes(" node:util/types")) followPlace(types, "node:util/types", "", types);
    else if (loadedRoots.has("node:util")) followPlace(types, "node:util", "types", moduleAt("node:util"));
    const crypto = firstAt(globalThis, "crypto");
    if (followedBuiltins.has(crypto)) followPlace(crypto.subtle, "crypto", "subtle", crypto);
    // With moved code, static code has yet to get the reply to its first request, and would take another for that.
    if (staticModules === undefined) ((hasEarlyStreams = true), binding.pollAfter(1));
    else shareStreams();
    // "require" finds these in its cache, and so does not tell of them.
    for (const name of loadedRoots)
      if (!name.startsWith("node:") && !(name in globalThis) && staticModules?.includes(` ${name} `))
        getBuiltinModule(name);
  }
  const STREAMS = ["stdout", "stderr"];
  let hasEarlyStreams = false;
  function shareStreams() {
    hasEarlyStreams = false;
    for (const key of STREAMS) if (binding.holds(key, process)) shareStream(key);
  }
  const TERMINAL_FACTS = ["isTTY", "columns", "rows"];
  /** The engine's code may keep or change one that the engine has made, so static code must not make a second. */
  function shareStream(key) {
    const stream = ownValue(process, key);
    if (Object(stream) !== stream || isStatic(stream) || places.has(stream)) return;
    if (followedBuiltins.has(stream) || request(Op.STREAM, process, key, stream) !== stream) return;
    // These were stored before it was followed.
    for (const member of Object.keys(stream)) {
      const value = ownValue(stream, member);
      if (
        typeof value === "function" ? !isOwnFunction(value) : TERMINAL_FACTS.includes(member) && !stream.getWindowSize
      )
        tellChange(stream, member, Former.DATA, undefined);
    }
  }
  const isOwnFunction = f =>
    typeof f === "function" &&
    !isProxy(f) &&
    binding.originOf(f) === f &&
    /^function [^{]*\{\s*\[native code\]\s*\}$/.test(textOfFunction(f));
  /** Whether the engine has only made a member of its own, which static code has its version of. */
  function isOwnChange(o, key, former, old, d) {
    const value = d?.get ?? d?.value;
    if (o === process && /^_(events|maxListeners|exiting)/.test(String(key))) return true;
    if (!d || overwritten.get(o)?.has(key)) return false;
    if (o === Error && key === "prepareStackTrace" && value !== defaultHook) return false;
    // Only its setter replaces that accessor.
    if (o === globalThis && key === "self") return false;
    const wasOwnGetter = former === Former.ACCESSOR && (isOwnFunction(old) || followingGetters.has(old));
    if (former === Former.LAZY || (wasOwnGetter && !replaced.get(o)?.has(key)))
      return typeof value === "function" ? isOwnFunction(value) : !isStatic(value) && (o !== globalThis || !!value);
    return isOwnFunction(value) && (isStatic(o) || (former === Former.ABSENT && ownValue(value, "name") === key));
  }
  /** The accessors of "followGlobal". Once a getter has been replaced, it has a list with its last value. */
  const forwarders = new WeakMap();
  const endForwarder = (get, read) => forwarders.has(get) && !forwarders.get(get) && forwarders.set(get, [read()]);
  /** To the engine's code, such a variable has a value. It may have kept a part of the descriptor, or put it back. */
  function dropForwarders(o, key, old) {
    const read = () => request(Op.GET, o, key);
    endForwarder(old, read);
    const { get, set } = Reflect.getOwnPropertyDescriptor(o, key) ?? {};
    if (forwarders.has(get))
      return Reflect.defineProperty(o, key, { value: (forwarders.get(get) ?? [read()])[0], writable: true });
    return !forwarders.has(set) || Reflect.defineProperty(o, key, { set: undefined });
  }
  const timerReplacements = new WeakSet();
  /** Their methods work for the objects of both tiers. */
  const COMMON_CLASSES = /^(Object|EventEmitter|Stream|Readable|Writable|Duplex|Transform)\d*$/;
  function inheritsOwnMethod(o, key) {
    while ((o = Reflect.getPrototypeOf(o)) && !isProxy(o))
      if (Object.hasOwn(o, key)) return !COMMON_CLASSES.test(ownValue(o, "constructor")?.name);
    return false;
  }
  const warnOfChange = key => warnOfUnseen(`what other code has done to "${String(key)}" of a built-in`);
  const isOverflow = error =>
    Object(error) === error && ownValue(error, "message") === "Maximum call stack size exceeded.";
  /** Whether a built-in has that function elsewhere. */
  function isAlias(o, key, f) {
    // The functions of these need not have the names of their members.
    const isBeside = other => other !== key && (firstValues.get(o)?.get(other) ?? ownValue(o, other)) === f;
    if (typeof f === "function" && twins.includes(o) && Reflect.ownKeys(o).some(isBeside)) return true;
    const name = typeof f === "function" && ownValue(f, "name");
    const hasIt = other => (other !== o || name !== key) && ownValue(other, name) === f;
    return typeof name === "string" && [globalThis, types, ...followedBuiltins, ...followedModules].some(hasIt);
  }
  /** The engine's versions of these take no static objects, so neither does a replacement that calls them. */
  const needsRealReceiver = (o, key) =>
    o === Function.prototype
      ? key === "toString"
      : COLLECTIONS.includes(o) && methods.has(firstValues.get(o)?.get(key));
  /** The same goes for most of util.types, and for these interfaces, whose instances of the system library cross as wrappers. */
  const staysInLibrary = name =>
    typeof name === "string" &&
    /Stream.|(Transform|coder|ompression)Stream$|QueuingStrategy$|^DOMException$/.test(name);
  /** It may run a getter of the program's. Only a full stack is worth another try. */
  function unlessThrown(...args) {
    try {
      return request(...args);
    } catch (error) {
      if (isOverflow(error)) throw error;
    }
  }
  /** For other code's wrapper of a module's class, and for the prototype of both, the system library's version of that prototype. */
  const ownPrototypes = new WeakMap();
  /** Comes before static code has the wrapper in the place of its class. */
  function noteClass(C) {
    const { prototype } = C;
    if (!places.has(prototype)) return;
    const own = ownPrototypes.get(prototype) ?? unlessThrown(Op.OWN_VERSION, process, ...places.get(prototype));
    if (own) ownPrototypes.set(prototype, own).set(C, own);
  }
  const { isPrototypeOf } = Object.prototype;
  const isOfOwnVersion = (o, C) => ownPrototypes.has(C) && Reflect.apply(isPrototypeOf, ownPrototypes.get(C), [o]);
  /** The change may be to getOrInsert, which AOT does not lock. */
  const entryOf = (map, key, first) => (map.has(key) || map.set(key, first), map.get(key));
  function tellChange(o, key, how, old) {
    try {
      passChange(o, key, how, old);
    } catch (error) {
      if (isOverflow(error)) throw error;
      warnOfChange(key);
    }
  }
  /** For a member with a native setter, the old value is INHERITED. */
  function passChange(o, key, how, old) {
    const former = how & 3;
    if (o === env) return typeof key === "string" && request(Op.CHANGED_VARIABLE, key, ownValue(env, key));
    if (overwritten && old === INHERITED && (key === "" || key === "__proto__")) return passState(o, key);
    if (!overwritten || mirrors.get(o)?.(key)) return;
    if (how & Change.IS_LOCKED) return passRestriction(o, key);
    if (typeof key === "symbol") pollSettings();
    if (o === globalThis && !dropForwarders(o, key, old)) return;
    let d = Reflect.getOwnPropertyDescriptor(o, key);
    const isKept =
      former && d?.configurable === false && Object.is(former === Former.LAZY ? null : old, d.get ?? d.value);
    // Otherwise it would be taken for a replacement, which these do not take.
    if (isKept && ofLanguage.has(o) && Object.isSealed(o)) return passRestriction(o, key);
    const isFixed = () => o === globalThis || (places.get(o)?.[1].endsWith(".prototype") && !twins.includes(o));
    if (isKept && isFixed() && Object.isSealed(o)) return passState(o, "");
    if (old === INHERITED) {
      if (!hasNativeValue(o, key) || nativeValues[key] === o[key]) return;
      d = { value: o[key], writable: true, configurable: true };
      [old, nativeValues[key]] = [nativeValues[key], d.value];
    }
    if (isOwnChange(o, key, former, old, d)) {
      if (o === process && STREAMS.includes(key)) shareStream(key);
      if (former !== Former.ABSENT || !isAlias(o, key, d?.value)) return;
      how |= Change.IS_ALIAS;
    }
    if (places.get(o)?.[0] === "") return warnOfUnexported(o, key, former);
    const earlier = entryOf(overwritten, o, new Map());
    const first = earlier.get(key);
    if (former === Former.DATA && isOwnFunction(old)) entryOf(entryOf(firstValues, o, new Map()), key, old);
    if (first === Former.LAZY && isOwnFunction(d?.value) && ownValue(d.value, "name") === key)
      how |= Change.IS_ORIGINAL;
    const given = d?.get ?? d?.value;
    if (
      needsRealReceiver(o, key) &&
      typeof given === "function" &&
      !isStatic(given) &&
      given !== functionText &&
      !methods.has(given)
    ) {
      // Each module of core-js wraps toString, only to disguise its own functions. So does Sentry.
      if (
        o !== Function.prototype ||
        !("__core-js_shared__" in globalThis || (key === "toString" && "__SENTRY__" in globalThis))
      )
        request(Op.CHANGED, o, key, Change.IS_UNSEEN, undefined, "value", given);
      return;
    }
    if (tellsOfPreloads && former !== Former.ABSENT && typeof given === "function" && !isStatic(given)) {
      const tag = ownValue(o, Symbol.toStringTag);
      if (o === types && key !== "isEventTarget") how |= Change.IS_UNSEEN;
      else if (tag === "Intl.PluralRules" && key === "select" && !places.has(o)) how |= Change.IS_UNSEEN;
      else if (key !== "constructor" && staysInLibrary(tag)) how |= Change.IS_UNSEEN_BY_LIBRARY;
    }
    const place = twins.includes(o) ? undefined : places.get(o);
    // Each has its own copy of a patch.
    if (place && former === Former.ABSENT && typeof given === "function" && isHeldBack(place, key)) return;
    const own = place && unlessThrown(Op.OWN_VERSION, process, ...place);
    // That request may have made it a twin.
    const isKnown = !place || followedBuiltins.has(o) || twins.includes(o);
    const tell = holder => request(Op.CHANGED, holder, key, how, old, ...Object.entries(d ?? {}).flat());
    const holder = own || (isKnown && o);
    if (!holder) return;
    if (isKnown && holder !== o) tell(o);
    // The new method would call the engine's with an object of the system library, which has other internals.
    if (
      holder !== o &&
      place[1].endsWith(".prototype") &&
      ((first ?? former) !== Former.ABSENT || inheritsOwnMethod(o, key))
    ) {
      const name = [place[0], place[1], String(key)].join(".");
      const text = textOfReplaced(name);
      if (first === undefined) isQuiet() && remedyFor(name) ? warnOnce(text) : process.emitWarning(text);
      return void entryOf(earlier, key, former);
    }
    if (former === Former.ABSENT && first === undefined) entryOf(additions, o, new Set()).add(key);
    const wasAdded = !d && additions.get(o)?.delete(key);
    if (holder !== o && typeof d?.value === "function" && typeof key === "string" && isClassName(key))
      noteClass(d.value);
    const taken = tell(holder);
    // Nothing else tells of the length of a list.
    if (!d && Array.isArray(o) && o !== Array.prototype)
      request(Op.CHANGED, holder, "length", Former.DATA, undefined, "value", o.length, "writable", true);
    const isOver = taken !== Taken.AS_GIVEN || wasAdded || (!d && first === Former.ABSENT);
    isOver ? earlier.delete(key) : entryOf(earlier, key, former);
    if (o === globalThis && taken === Taken.NOT) binding.followGlobal(key, false);
    if (isOver || typeof d?.value !== "function" || typeof key !== "string") return;
    if (TIMER_NAMES.split(" ").includes(key) && !isWrapper(d.value) && !isOwnFunction(d.value))
      (timerReplacements.add(d.value), SPECIAL.add(d.value));
    if (holder !== o && first === undefined) unlessThrown(Op.ACCEPT, process, place[0].split("/")[0], key);
  }
  /** Even if warnings are off, which they mostly are for the sake of deprecations. */
  function warnOfFreezing(o) {
    if (!(o && unlessThrown(Op.FREEZE_BUILTIN, o)))
      warnOnce("statically compiled code does not see that other code has frozen or sealed a built-in");
  }
  /** A member has kept its value, and has become read-only or permanent. */
  function passRestriction(o, key) {
    // The object's own state is told next.
    const d = ofLanguage.has(o) && !Object.isFrozen(o) && Reflect.getOwnPropertyDescriptor(o, key);
    if (d) request(Op.FREEZE_BUILTIN, o, !d.configurable, d.writable === false, key);
  }
  /** Static code has one of its own, which is not the one that this stands for. See replaceGenerators. */
  const ofAsyncGenerators = () => Reflect.getPrototypeOf(async function* () {}).prototype;
  /** No path leads to their prototypes, so freezing one only leads to a warning. */
  function followIterators() {
    const samples = [[], "", new Map(), new Set(), "".matchAll(/a/g), [].keys().take(0)].map(o => o[Symbol.iterator]());
    samples.push(async function* () {}.prototype, ofAsyncGenerators());
    for (const o of samples.map(Reflect.getPrototypeOf))
      (followedBuiltins.add(o), binding.followObject(o, isClosed(o)));
  }
  function passClosing(o) {
    if (!isClosed(o)) return;
    request(Op.FREEZE_BUILTIN, o, Object.isSealed(o), Object.isFrozen(o));
    // Nothing would tell if the same had been done to Object.prototype.
    if (Object.hasOwn(o, "constructor") && !Object.isSealed(o) && !isClosed(Object.prototype))
      warnOfFreezing(Object.prototype);
  }
  /** An object has got another prototype, or without a key, can no longer be extended or has been sealed or frozen. */
  function passState(o, key) {
    if (!key && ofLanguage.has(o)) return passClosing(o);
    // Asking for the library's version would make that.
    if (!key && places.has(o) && !twins.includes(o) && !followedBuiltins.has(o)) return warnOfFreezing();
    const own = places.has(o) && !twins.includes(o) && unlessThrown(Op.OWN_VERSION, process, ...places.get(o));
    const holder = own || ((followedBuiltins.has(o) || twins.includes(o)) && o);
    if (!holder) return;
    // The system library sets up its modules and their subclasses later than Bun does, and would fail to.
    if (!key) return warnOfFreezing(holder);
    // Bun links the prototypes of `process` and of its streams late.
    if (o === processPrototype || isOwnFunction(Reflect.getPrototypeOf(o))) return;
    // Only the engine has instances of such a class.
    if (holder !== o || twins.includes(o) || !places.get(o)?.[1].endsWith(".prototype")) warnOfChange(key);
  }
  /** Behind a change that static code has asked for. */
  function forgetChange(o, key) {
    binding.forgetChange(o, key);
    if (!overwritten) return;
    if (hasNativeValue(o, key)) nativeValues[key] = ownValue(o, key);
    // Each may cost time at every switch.
    if (o === globalThis && binding.followGlobal(key, true) > 512 && request(Op.LEND, o, key))
      binding.followGlobal(key, false);
  }

  /** Functions that mark their argument. Static code then leaves it to the engine to clone that. */
  const MARKERS = new Set();
  const addMarker = f => (MARKERS.add(f), SPECIAL.add(f));
  const anchor = o => isStatic(o) && request(Op.ANCHOR, o, [o]);
  const adapters = new Map();
  const adapted = new WeakMap();
  /** A version of a built-in that the engine can call with wrappers. */
  function adapt(f) {
    if (typeof f === "function" && INSPECTORS.has(f) && !adapters.has(f)) {
      adapters.set(f, new Proxy(f, { apply: (_, self, args) => callWithCopies(f, self, ...args) }));
      adapted.set(adapters.get(f), f);
    }
    return adapters.get(f) ?? f;
  }
  /** A part of its state is a copy, which is renewed each time that it is sent. */
  const goesStale = o => times.has(o) || (isWrapper(o) && Array.isArray(o));
  /** Native code tells an async generator function by its class. */
  const asBody = f =>
    isWrapper(f) && typeof f === "function" && FLAVORS[request(Op.KIND, f)] === "async function*"
      ? async function* (...args) {
          return yield* f(...args);
        }
      : f;
  function withBody(options) {
    const body = isWrapper(options) && Object.getOwnPropertyDescriptor(options, "body")?.value;
    return typeof body === "function" ? { ...options, body: asBody(body) } : options;
  }
  const withBodies = (F, args) => (F === Response ? args.map(asBody) : F === Request ? args.map(withBody) : args);
  function call(f, self, ...args) {
    f = adapted.get(f) ?? f;
    if (timerReplacements.has(f)) return binding.callForTimer(() => Reflect.apply(f, self, args));
    if (EVALUATORS.has(f)) expectTexts(...args);
    if (f === runScript && scriptTexts.has(self)) (expectChanges(scriptTexts.get(self)), scriptTexts.delete(self));
    if (open && f === getBuiltinModule) return OPERATIONS.module(args[0]);
    if (MARKERS.has(f)) anchor(args[0]);
    if (f === markAsUncloneable && Object(args[0]) === args[0]) {
      uncloneables.add(args[0]);
      if (isWrapper(args[0])) f(shellOf(args[0]).copy);
    }
    if (DESERIALIZERS.has(f)) return binding.noteDeserialized(Reflect.apply(f, self, args), args[0]);
    if (f === fetch) args = args.map(withBody);
    if (READERS.has(f)) args = READERS.get(f)(args);
    if (f === jsonResponse && typeof args[0] === "object" && isWrapper(args[0])) return respondWithJSON(...args);
    if (f === jsonResponse && !DATE_METHODS[0] && types.isDate(args[0])) return respondWithJSON(...args);
    if (self === performance && f === performance.now) return request(Op.NOW);
    if (f === Object.freeze && isWrapper(args[0])) return (request(Op.FREEZE, args[0], 6), args[0]);
    if (f === Function.prototype.call && INSPECTORS.has(self)) return call(self, ...args);
    if (f === Function.prototype.apply && MOVERS.has(self))
      return Reflect.apply((...list) => call(self, args[0], ...list), undefined, args[1] ?? []);
    if (f === Function.prototype.bind && MOVERS.has(self) && args.length < 2) {
      const bound = Reflect.apply(f, self, args);
      return (MOVERS.add(bound), addInspector(bound), bound);
    }
    return INSPECTORS.has(f)
      ? callWithCopies(f, self, ...args)
      : Reflect.apply((isWrapper(self) && methods.get(f)) || f, self, args);
  }
  function callWithCopies(f, self, ...args) {
    f = adapted.get(f) ?? f;
    if (TESTS.has(f)) return f.call(likenessOf(self), isWrapper(args[0]) ? shellOf(args[0]).copy : args[0]);
    if (READERS.has(f)) return Reflect.apply(f, self, READERS.get(f)(args));
    if (f === tableOf || f === printTable) {
      const rows = args[0];
      // Unlike a serializer, it looks at prototypes, and leaves out what is deep.
      if (firstAsTree(args, Copy.WIDE_TREE)[0] !== rows) return Reflect.apply(f, self, args);
    }
    // The copy of an iterator would be empty.
    if (f === tableOf && !(args[0] instanceof Map)) return Reflect.apply(f, self, args);
    if (!MOVERS.has(f)) return Reflect.apply(f, self, INSPECTORS.has(f) ? unwrapped(args) : args);
    const buffer = f.name.endsWith("read") && ArrayBuffer.isView(args[0]) && args[0].buffer;
    if (f === structuredClone || f.name.endsWith("postMessage")) listTransfer(args, f !== structuredClone);
    const options = buffer ? [buffer] : (f !== structuredClone || !Array.isArray(args[1])) && args[1];
    return followTransfer(options, f, self, args);
  }
  /** A closed program then forgets what it has shown, so whatever comes back of that has to be the engine's own. */
  function callWithShown(f, self, ...args) {
    let result;
    try {
      result = disown(callWithCopies(f, self, ...args));
    } catch (error) {
      args.forEach(disown);
      throw error;
    }
    return isShown(result) ? refuseShown() : result;
  }
  function disown(o) {
    if (isShown(o) && !isWrapper(o) && (ArrayBuffer.isView(o) || times.has(o))) copyIds.delete(o);
    return o;
  }
  function refuseShown() {
    throw new TypeError("In a closed program, this API can only read its arguments. Build it --without closed.");
  }
  const isOtherIterable = x => Object(x) === x && !Array.isArray(x) && typeof x[Symbol.iterator] === "function";
  /** A transfer list may be any iterable, and "followTransfer" has to go through it again. */
  function listTransfer(args, mayBeList) {
    const options = args[1];
    if (Object(options) !== options || Array.isArray(options)) return;
    const list = mayBeList && isOtherIterable(options) ? options : ownValue(options, "transfer");
    if (!isOtherIterable(list)) return;
    const iterator = list[Symbol.iterator]();
    const rest = { [Symbol.iterator]: () => iterator };
    // Bun has its own error for a broken one.
    const transfer = typeof iterator?.next === "function" ? [...rest] : rest;
    args[1] = list === options ? transfer : { transfer };
  }
  /** Whoever gets the bytes of a static buffer keeps them where they are. */
  function followTransfer(options, f, self, args) {
    const list = Array.isArray(options)
      ? options
      : Object(options) === options && (ownValue(options, "transfer") ?? ownValue(options, "transferList"));
    if (!open || !Array.isArray(list)) return Reflect.apply(f, self, args);
    const moved = [];
    for (const o of list) {
      // The call throws there, and a sparse list may be very long.
      if (Object(o) !== o) break;
      if (isArrayBuffer(o) && isStatic(o)) moved.push(o);
    }
    try {
      return Reflect.apply(f, self, args);
    } finally {
      for (const o of moved) if (isDetached(o)) request(Op.DETACH, o);
    }
  }

  // Requests from the static program

  // prettier-ignore
  const OPERATORS = {
    "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b, "**": (a, b) => a ** b,
    "&": (a, b) => a & b, "|": (a, b) => a | b, "^": (a, b) => a ^ b, "<<": (a, b) => a << b, ">>": (a, b) => a >> b, ">>>": (a, b) => a >>> b,
    lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b, leq: (a, b) => a == b, min: Math.min, max: Math.max,
    asIntN: BigInt.asIntN, asUintN: BigInt.asUintN,
  };
  const MODULES = {
    Buffer: () => Buffer,
    globalThis: () => globalThis,
    Intl: () => Intl,
    URL: () => URL,
    query: () => new URLSearchParams(),
    "query prototype": () => URLSearchParams.prototype,
    decoder: () => new TextDecoder(),
    "string decoder": () => new (require("node:string_decoder").StringDecoder)(),
    "node:crypto": () => require("node:crypto"),
    "node:fs": () => require("node:fs"),
    emitter: () => new (require("node:events"))(),
    hash: () => require("node:crypto").createHash("md5"),
    "node:os": () => require("node:os"),
    "node:path": () => require("node:path"),
    "node:path/win32": () => require("node:path").win32,
    "node:process": () => process,
    "node:util": util,
  };
  /** What the members of built-ins were before the program replaced them. */
  const replaced = new WeakMap();
  /** What the engine itself had, where the program has replaced a member of the system library. */
  const firstValues = new WeakMap();
  let observer;
  const firstAt = (o, key) => firstValues.get(o)?.get(key) ?? o[key];
  /** For each accessor of a prototype that the program has replaced, an object that still has it. */
  const firstAccessors = new WeakMap();
  /** The descriptors that the engine had where static code has replaced an accessor. */
  const firstMembers = new WeakMap();
  const processPrototype = Reflect.getPrototypeOf(process);
  const additions = new WeakMap();
  const callOriginal = (o, name, args) =>
    Reflect.apply(
      firstAt(Object.hasOwn(o, name) || firstValues.get(o)?.has(name) ? o : Object.getPrototypeOf(o), name),
      o,
      args,
    );
  /** See spelled/intl.js. */
  function fromSetup(setup) {
    const [locale, ...lines] = setup.split("\n");
    const options = {};
    for (let at = 0; at < lines.length; at += 2)
      options[lines[at]] = lines[at + 1][0] === '"' ? lines[at + 1].slice(1) : parse(lines[at + 1]);
    return [locale, options];
  }
  const [firstZones, variables] = [new Map(), process.env];
  /** The default formatters serve one zone. With a list of locales, one is made for the current zone. */
  const isInLaterZone = name => firstZones.getOrInsert(name, variables.TZ) !== variables.TZ;
  const QUESTIONS = {
    "this use of Intl": (setup, kind, name, x) =>
      callOriginal(kind === "Date" ? new Date(x) : x, name, fromSetup(setup)),
    "arithmetic on a BigInt": (op, a, b) => OPERATORS[op](a, b),
    "encoding text": (text, from, to) => Buffer.from(text, from).toString(to),
    "this input to a host API": (module, name, ...args) => callOriginal(MODULES[module](), name, args),
    "this access to a Buffer": (length, name, ...args) => Buffer.allocUnsafe(length)[name](...args),
    "joining buffers": (at, x) =>
      (at < 0 ? Buffer.concat([Buffer.alloc(0)], x) : Buffer.concat([...Array(at).fill(Buffer.alloc(0)), x])).length,
    "making a date": (how, ...args) => (how === "new" ? +new Date(...args) : callOriginal(Date, how, args)),
    "this method of a date": (time, name, ...args) =>
      callOriginal(new Date(time), name, name.startsWith("toLocale") && isInLaterZone(name) ? [[]] : args),
    "converting to a BigInt": x => BigInt(x),
    "this method of a primitive": (x, name, ...args) => x[name](...args),
    "a format string in console.log": (fd, ...items) => callOriginal(console, fd === 1 ? "log" : "error", items),
    "this pattern"(source, flags, text, lastIndex) {
      const match = Object.assign(new RegExp(source, flags), { lastIndex }).exec(text);
      return match ? match.indices.map(range => range ?? [-1, -1]) : "";
    },
    "checking a pattern": RegExp,
    "an odd delay": delay => void setTimeout(() => {}, delay).close(),
    "this exit code": code => ((process.exitCode = code), process.exitCode),
    "listing the properties of a built-in": path => ["", ...Object.getOwnPropertyNames(builtin(path))].join("\n"),
    same: (o, path) => o === builtin(path),
  };
  /** Those that run the static ones with the same ids. */
  const [timers, rejections] = [new Map(), new Map()];
  let timerLimit = 64;
  const { setTimeout, setInterval, setImmediate } = globalThis;
  const runTimer = (id, repeats) => (repeats || timers.delete(id), request(Op.TIMER, id));
  const runTask = kind => request(Op.TIMER, kind);
  const isPlainView = o =>
    (o.constructor === Uint8Array || o.constructor === Buffer) && ArrayBuffer.isView(o) && o.length > 64;
  /** An error of Bun's asynchronous calls gets its stack from the functions that await it, and these are static. */
  function withStack(error) {
    if (!Error.isError(error) || isStatic(error) || Object.hasOwn(error, "stack")) return error;
    const C = [Error, TypeError, RangeError].find(C => Object.getPrototypeOf(error) === C.prototype);
    const message = ownValue(error, "message");
    if (C && typeof message === "string")
      Reflect.defineProperty(error, "stack", { value: `${C.name}: ${message}`, writable: true, configurable: true });
    return error;
  }
  /** The engine has the files of workers under other names than the program knows. */
  function fileOfWorker(name) {
    if (typeof name !== "string" && !(name instanceof URL)) return name;
    const url = /^(file:|\.)/.test(name) && URL.parse(name, "file:///$bunfs/root/");
    return __workers.get(url?.host === "" ? Bun.fileURLToPath(url) : name) ?? name;
  }
  /** Likewise for `fork()`, which takes a relative path from the child's directory. */
  function fileOfFork(name, cwd) {
    const pathOf = x => (x?.protocol === "file:" ? Bun.fileURLToPath(x.href) : x);
    const parts = [pathOf(cwd) ?? "", pathOf(name)];
    if (parts.some(part => typeof part !== "string")) return name;
    return __forks.get(getBuiltinModule("node:path").resolve("/$bunfs/root", ...parts)) ?? name;
  }
  if (__processes) {
    const { fork: original } = __processes;
    __processes.fork = function fork(name, ...rest) {
      const { execPath, env, cwd } = (rest[0] == null || Array.isArray(rest[0]) ? rest[1] : rest[0]) ?? {};
      const isOwn = (execPath || process.execPath) === process.execPath && !(env || process.env).BUN_BE_BUN;
      return original(isOwn ? fileOfFork(name, cwd) : name, ...rest);
    };
  }
  /** The system library has a `fork()` of its own. */
  function nativeAt(key) {
    const f = binding.native(key);
    if (key.endsWith(":jsFunctionPartialDeepStrictEqual")) addInspector(f);
    if (!__processes || !key.endsWith(":moduleToForkInExecutable")) return f;
    return (name, cwd, hasBeBun) => f(fileOfFork(name, cwd), cwd, hasBeBun);
  }
  /** A script's class may have the same name. */
  function isOfHost(F, name) {
    if (typeof F !== "function" || !(F instanceof Function) || F.name !== name) return false;
    if (textOfFunction(F).includes("[native code]")) return true;
    // That of node:worker_threads has its text, and the program may have replaced the export.
    return typeof F.prototype?.getHeapSnapshot === "function" || isOfHost(Object.getPrototypeOf(F), name);
  }
  function newConsole(F, args, target) {
    if (isWrapper(args[0]) && ownValue(args[0], "inspectOptions") instanceof Map)
      args = [{ ...args[0], inspectOptions: new Map(args[0].inspectOptions) }];
    const made = Reflect.construct(F, args, target);
    return (addInspector(made.table), made);
  }
  /** For a class that needs more than `Reflect.construct`. */
  function makerOf(F) {
    const { name } = F;
    if ((name === "Worker" || name === "Console") && isOfHost(F, name))
      return name === "Worker" ? newWorker : newConsole;
  }
  let climbs = 0;
  /** The engine lets its code close a cycle through a wrapper, as through any proxy. A walk would never end. */
  function checkChain(o) {
    const seen = new Set();
    for (; open && Object(o) === o && (isWrapper(o) || !isProxy(o)); o = Reflect.getPrototypeOf(o)) {
      if (seen.has(o)) throw new TypeError("cyclic __proto__ value");
      (seen.add(o), (climbs = 1));
    }
  }
  let nextWorkerData;
  function forWorker(given) {
    const [ready, transfer] = [new Map(), Symbol.for("::bunStaticTransfer::")];
    const hasGetter = Object(given[1]) === given[1] && Reflect.getOwnPropertyDescriptor(given[1], "transferList")?.get;
    if (hasGetter) given = given.with(1, { __proto__: Reflect.getPrototypeOf(given[1]), ...given[1] });
    const list = Object(given[1]) === given[1] && ownValue(given[1], "transferList");
    // node:worker_threads transfers a FileHandle through symbols of its own.
    for (const o of Array.isArray(list) ? list : []) {
      const get = (_, key) =>
        typeof key === "symbol" ? data => unwrapped([o[transfer](key.description, data)])[0] : o[key];
      if (isWrapper(o) && transfer in o) ready.set(o, new Proxy({}, { get }));
    }
    if (nextWorkerData && !ready.size) ready.set(...nextWorkerData);
    const args = unwrapped(given, ready);
    if (!__workers.size || !args.length) return args;
    const preload = Object(args[1]) === args[1] && ownValue(args[1], "preload");
    if (preload) args[1] = { ...args[1], preload: [preload].flat().map(fileOfWorker) };
    return [fileOfWorker(args[0]), ...args.slice(1)];
  }
  function newWorker(F, args, target) {
    args = forWorker(args);
    const post = open && F.prototype.postMessage;
    if (typeof post === "function") (MOVERS.add(post), addInspector(post), SPECIAL.add(Function.prototype.apply));
    return followTransfer(args[1], Reflect.construct, undefined, [F, args, target]);
  }
  const { group, groupEnd } = console;
  let consoleIndent = 0;
  /** From then on, bridge.h constructs these itself, unless the arguments need more. See "only_constructs". */
  const USUAL_CLASSES = new WeakSet();
  const OPERATIONS = {
    call(f, self, ...args) {
      if (GIVERS.has(f)) return give(f, Reflect.apply(f, self, args));
      if (READERS.has(f)) return callReader(f, self, args);
      if (finisher && f === finisher && args[0]) collect();
      return knowsStatements && BINDERS.has(f) ? Reflect.apply(f, self, args) : call(f, self, ...args);
    },
    read: open
      ? (f, self, ...args) => (READERS.has(f) ? callReader(f, self, args) : callWithCopies(f, self, ...args))
      : callWithShown,
    indentConsole(_, __, depth) {
      for (; consoleIndent < depth; consoleIndent++) group();
      for (; consoleIndent > depth; consoleIndent--) groupEnd();
    },
    prepareTicks(isInJob) {
      // That is about the start of the program, which has yet to come.
      if (isInPreload && isInJob !== undefined) return void (startsInJob = isInJob);
      if (!originalNextTick && binding.isDeep()) return;
      originalNextTick ??= process.nextTick;
      if (isInJob) binding.ageTickQueue();
    },
    failWrite(fd, errno, meaning) {
      const error = Object.assign(new Error(`${meaning}, write`), {
        syscall: "write",
        errno,
        code: meaning.split(":")[0],
      });
      const stream = fd === 1 ? process.stdout : process.stderr;
      const report = setImmediate(() => stream.emit("error", error));
      // The writes of one turn have one error, and the engine may make the next.
      stream.once(require("node:events").errorMonitor, () => clearImmediate(report));
    },
    addTask: isDue => binding.addTask(runTask, isDue),
    startTimer(id, delay, repeats, isHeld) {
      const timer =
        delay < 0 ? setImmediate(runTimer, id) : (repeats ? setInterval : setTimeout)(runTimer, delay, id, repeats);
      // It is due already.
      if (delay === 0) timer._idleStart--;
      timers.set(id, isHeld ? timer : timer.unref());
      if (timers.size < timerLimit) return;
      // The engine's code may have cleared some.
      for (const [id, { _destroyed }] of timers) if (_destroyed) request(Op.TIMER, id, true);
      timerLimit = 2 * timers.size + 64;
    },
    moveTimer(id, delay, repeats, isHeld, age) {
      OPERATIONS.startTimer(id, delay, repeats, isHeld);
      if (age) timers.get(id)._idleStart -= age;
    },
    noteInstance: path => (crossedClasses.add(path), atFirstInstance.get(path)?.()),
    // Without a computed read of Intl itself, AOT would lock its classes.
    format: (name, setup) => new (firstValues.get(Intl)?.get(name) ?? Intl[name])(...fromSetup(setup)),
    claimWarning(code) {
      const { emitWarning } = process;
      let isFirst = false;
      process.emitWarning = () => void (isFirst = true);
      // The warning itself reads this, so a getter above `process` must not run here too.
      const hides =
        !Object.hasOwn(process, "noDeprecation") &&
        Reflect.defineProperty(process, "noDeprecation", { value: false, configurable: true });
      firstAt(getBuiltinModule("node:util"), "deprecate")(() => {}, "", code)();
      if (hides) delete process.noDeprecation;
      return ((process.emitWarning = emitWarning), isFirst);
    },
    adoptEvent: binding.adoptEvent,
    followDispatch: binding.followDispatch,
    adoptPort: binding.adoptPort,
    followPort: binding.followPort,
    isDeep: binding.isDeep,
    finishDispatch: binding.finishDispatch,
    addAbortAlgorithm: binding.addAbortAlgorithm,
    addResistingListener(target, type, f, once) {
      const add = firstAt(firstAt(globalThis, "EventTarget").prototype, "addEventListener");
      Reflect.apply(add, target, [type, f, binding.resistingOptions(once)]);
    },
    removeAbortAlgorithm: binding.removeAbortAlgorithm,
    fakeTimer(name, mayBeTraced) {
      const start = globalThis.setTimeout;
      if (!isWrapper(start) && !timerReplacements.has(start) && (start.clock || (mayBeTraced && start !== setTimeout)))
        return globalThis[name];
    },
    changeTimer: (id, method) => void timers.get(id)?.[method](),
    stopTimer: id => void (timers.get(id)?.[Symbol.dispose](), timers.delete(id)),
    /** Whether it is referenced, unless the engine's code has cleared it. */
    askTimer: id => (timers.get(id)?._destroyed ? undefined : timers.get(id)?.hasRef()),
    new(F, ...args) {
      const make = makerOf(F);
      if (make) return make(F, args, F);
      if (EVALUATORS.has(F)) expectSources(args, F !== Script && F !== SourceTextModule);
      const made = new F(...withBodies(F, args));
      if (F === Script && typeof args[0] === "string") scriptTexts.set(made, args[0]);
      if (F === SourceTextModule && made.context === undefined) expectChanges(args[0]);
      if (F === Response && typeof args[0] === "object" && !undecorated.size) binding.releaseBytes(args[0]);
      if (!EVALUATORS.has(F)) USUAL_CLASSES.add(F);
      return made;
    },
    /** See host.js. The copies have no prototypes, so no code can come by them. */
    newFromCopies(F, ...items) {
      // That would make a list of any headers. No option is taken from there.
      if (Symbol.iterator in Object.prototype) return;
      let at = 0;
      function next() {
        const size = items[at++];
        if (size === undefined) return items[at++];
        const copy = size < 0 ? Object.setPrototypeOf([], null) : { __proto__: null };
        for (let n = 0; n < ~size; n++) copy[n] = items[at++];
        for (let n = 0; n < size; n++) copy[items[at++]] = next();
        return copy;
      }
      const first = next();
      return at < items.length ? OPERATIONS.new(F, first, next()) : OPERATIONS.new(F, first);
    },
    respondWithText,
    /** Checks what src/bodies.ts expects. Returns nothing if the bytes do not tell what that reader gives. */
    bytesOfRequest(o, reader) {
      const name = BODY_READERS[reader];
      if (o?.[name] !== Request.prototype[name])
        fail("replacing a method of a request that the build took for a server's");
      if (binding.hasPlainBody(o)) return Reflect.apply(Request.prototype.bytes, o, []);
    },
    freeBody: bytes => void transfer.call(bytes.buffer, 0),
    readRequest: (o, reader) => Reflect.apply(Request.prototype[BODY_READERS[reader]], o, []),
    /** A text or new bytes that give the same result. */
    sourceOfResult(promise, reader) {
      const result = binding.resultOf(promise);
      return BODY_READERS[reader] === "json" ? textOfParsed(result) : new Uint8Array(result.slice(0));
    },
    /** The operands have got their wrappers. */
    wrap() {},
    /** As "construct". It follows a plan for the copy of `data`. */
    startWorker(target, F, file, options, data, ...leaves) {
      const copies = binding.followPlan(leaves);
      try {
        nextWorkerData = copies && [data, copies[0]];
        return OPERATIONS.construct(target, F, file, options);
      } finally {
        nextWorkerData = undefined;
      }
    },
    /** Returns the function itself if it needs the original. That of node:worker_threads calls that of a port. */
    post(f, self, options, ...leaves) {
      if (ownValue(portMethods, "postMessage") !== postToPort || !SERIALIZERS.has(f)) return f;
      const args = binding.followPlan(leaves);
      if (!args) return f;
      if (options !== undefined) args[1] = options;
      return followTransfer(args[1], f, self, args);
    },
    get: (o, key) => o[key],
    set: (o, key, value) => void (o[key] = value),
    has: (o, key) => key in o,
    delete: (o, key) => delete o[key],
    instanceof: (o, C) => o instanceof C || (!!overwritten && isStatic(o) && isOfOwnVersion(o, C)),
    isAnyArrayBuffer,
    textOfData: (o, ancestor, gap, indent) => binding.textOfData(o, ancestor, gap, indent) ?? OPERATIONS.rawText(o),
    textOfElements: binding.textOfData,
    rawText: o => isRawJSON(o) && o.rawJSON,
    unbox: o => (isBoxedPrimitive(o) && !isSymbolObject(o) ? o.valueOf() : o),
    error: (name, message, frames) =>
      withFrames(
        /Error$/.test(name) && name in globalThis
          ? new globalThis[name](message)
          : Object.assign(new Error(message), { name }),
        frames,
      ),
    trace(error, frames) {
      const stack = Error.isError(error) && (ownValue(error, "stack") ?? "");
      if (typeof stack === "string" && !stack.includes("\n")) withFrames(error, frames);
    },
    reject: (reason, number) => void rejections.set(number, Reflect.apply(reject, Promise, [reason])),
    handle(x) {
      const promise = rejections.get(x) ?? x;
      if (isPromise(promise)) (rejections.delete(x), binding.handle(promise, () => {}));
    },
    originOf: binding.originOf,
    callThen: binding.callThen,
    /** A plain promise for one of another realm or class. */
    plainPromise: x =>
      isPromise(x) ? new Promise((...both) => Reflect.apply(Promise.prototype.then, x, both)) : undefined,
    keys: o => binding.packKeys(o) ?? listedNames(o),
    enumerate(o) {
      const packed = binding.packKeys(o);
      if (packed && !listedNames(Object.prototype).length) return packed;
      const keys = [];
      for (const key in o) keys.push(key);
      return keys;
    },
    take: (...pair) => void taken.push(pair),
    takePlanned: (...leaves) => void taken.push([binding.followPlan(leaves, true)[0], leaves.some(ArrayBuffer.isView)]),
    detach: buffer => (isDetached(buffer) || transfer.call(buffer, 0), isDetached(buffer)),
    wasmMemory: address => binding.wasmMemory(address),
    enterWith: (storage, store) => storage.enterWith(store),
    watch: binding.watch,
    advance: binding.advance,
    offered: id => binding.offered(id),
    nameOfViewWalker: (f, view) =>
      isTypedArray(view) &&
      "forEach some every find findIndex findLast findLastIndex reduce reduceRight"
        .split(" ")
        .find(name => f === Int8Array.prototype[name] && textOfFunction(f).includes("[native code]")),
    iteratesElements: o => o[Symbol.iterator] === Uint8Array.prototype.values,
    iteratorOf: (o, method = o[Symbol.iterator]) =>
      (Array.isArray(o) ? method === Array.prototype.values : method === Uint8Array.prototype.values && isPlainView(o))
        ? o
        : method,
    /** A job that calls this stands for the reactions, and says how many jobs have run ahead of their microtasks. See reactions.h. */
    settle({ promise, id, isEarly }, handled, fulfilled, value, early = -1) {
      if (handled && !fulfilled) OPERATIONS.handle(promise);
      if (early >= 0) {
        const owner = takenReactions.get(promise) ?? promise;
        return binding.settleInTurn(owner, fulfilled, value, id, early + earlyJobs, runJob);
      }
      const owner = isEarly && binding.takeReactions(promise);
      if (owner) takenReactions.set(promise, owner);
      binding.settle(promise, fulfilled, value);
    },
    /** As "settle", for the follower of Op.RESULT. It has no id. */
    settleInTurn: (promise, fulfilled, value, early) =>
      binding.settleInTurn(promise, fulfilled, value, -1, early + earlyJobs, runJob),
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

  if (open) {
    binding.setMarks("constructor", ...open.keys);
    units.length || __readsDisk || open.loadsCode ? nameAll() : nameMarked(null);
    // This half of the bridge has to keep working, so it goes on with the originals of these.
    const language = [
      Object,
      Function,
      Array,
      String,
      Number,
      Boolean,
      Symbol,
      Error,
      Map,
      Set,
      WeakMap,
      WeakSet,
      WeakRef,
      Promise,
      RegExp,
      Reflect,
      JSON,
      Proxy,
    ];
    const kept = new Set([...language, ...language.map(C => C.prototype), Iterator.prototype]);
    /** Apart from these members, which programs often replace. The last is for the package "colors". */
    const FOR_OTHER_CODE = new Map([
      [globalThis, ["Promise"]],
      [String.prototype, ["bold"]],
    ]);
    /** Comes behind a change that the engine has not made. */
    function keepMember(o, key, given, isOriginal) {
      const d = Reflect.getOwnPropertyDescriptor(o, key);
      const field = given && ["value", "get", "set"].find(name => Object.hasOwn(given, name));
      // Only its attributes change. Or a package disguises the functions that it has wrapped, as Sentry and zone.js do.
      if ((given && d && !field) || (o === Function.prototype && key === "toString")) return;
      const isFirst = () => [ownValue(d, field), replaced.get(o).get(key) ?? o].some(x => Object.is(x, given[field]));
      const isSame = isOriginal || (given ? d && isFirst() : !d);
      isSame ? missed.get(o)?.delete(key) : missChange(o, key, given);
      lackChange(patchAt(nameOfHolder(o).split(".")[0]), String(key), !isSame);
    }
    const { bind } = Function.prototype;
    let evaluate;
    /** In a chain of frames of node:async_hooks, the "storage" whose value is the static context. */
    const STORAGE = {};
    function ownFrameIn(frame) {
      while (frame && frame.storage !== STORAGE) frame = frame.prev;
      return frame;
    }
    /** The copies of static lists of disabled storages. Neither ever changes. */
    const masks = new WeakMap();
    /** As "enterWith" would make it from the other one. */
    function frameFor(context, other, masked) {
      const frame = {
        __proto__: null,
        storage: STORAGE,
        value: context,
        prev: other,
        masked: masked && masks.getOrInsertComputed(masked, list => Array.from(list)),
      };
      for (let last = frame, own; (own = ownFrameIn(last.prev)); last.prev = own.prev)
        for (; last.prev !== own; last = last.prev) last.prev = { __proto__: null, ...last.prev };
      return frame;
    }

    /** The objects of MIRRORED that have been loaded. */
    const mirrored = [];
    const mirroredAt = path => mirrored.find(it => it.path === path);
    const loadedModules = new Map();
    /** By path and key, what static code has done while no module of the network is loaded here. */
    const waitingChanges = new Map();
    /** Whether static code has the system library, and not just stand-ins for the objects here. */
    let hasCopies = false;
    /** Whether static code knows of a change anyway. */
    let knowsSetting = false;
    function ownMember(o, key) {
      const d = Reflect.getOwnPropertyDescriptor(o, key);
      return d && { __proto__: null, ...d };
    }
    const isSameMember = (a, b) => (a && b ? Object.keys(a).every(name => Object.is(a[name], b[name])) : a === b);
    /** Those that a global agent gives itself. A replaced "on" may have wrapped them, and does so in both tiers. */
    const firstListeners = new Set();
    function addMirrored(path, o, keys) {
      const [first, last] = [new Map(), new Map()];
      for (const key of keys ?? Object.keys(o)) {
        const d = ownMember(o, key);
        if (d) last.set(key, d);
        if (d?.value && keys) first.set(key, d.value);
        if (typeof d?.value === "function") firstValues.getOrInsert(o, new Map()).set(key, d.value);
      }
      const it = { path, o, keys, first, last };
      mirrored.push(it);
      if (path.endsWith("globalAgent")) for (const f of Object.values(o._events ?? {})) firstListeners.add(f);
      mirrors.set(o, key => (keys?.includes(key) ?? typeof key === "string") && (tellMirrored(it, key), true));
      if (overwritten) binding.followObject(o);
    }
    /** Nothing tells of it when one built-in module loads another. */
    const loadHolder = path => mirroredAt(path) || getBuiltinModule(path.split(".")[0]);
    function takeChange(path, key, d) {
      // Native code has the defaults of TLS too.
      if (loadedModules.size || (path === "tls" && d && "setting" in d)) loadHolder(path);
      const it = mirroredAt(path);
      if (!it) return void waitingChanges.getOrInsert(path, new Map()).set(key, d);
      const { o, first, last } = it;
      if (d && "setting" in d)
        return quietly(() => (key.startsWith("set") ? firstAt(o, key)(d.setting) : Reflect.set(o, key, d.setting)));
      if (d?.isOriginal && first.has(key)) d.value = first.get(key);
      d ? Reflect.defineProperty(o, key, d) : Reflect.deleteProperty(o, key);
      Object.hasOwn(o, key) ? last.set(key, ownMember(o, key)) : last.delete(key);
    }
    function tellMirrored({ path, o, first, last }, key) {
      const d = ownMember(o, key);
      if (isSameMember(d, last.get(key))) return;
      if (hasCopies && key === "createSecureContext" && !contextSteps) recordContexts();
      const fields = d ? [...Object.entries(d).flat(), "isOriginal", !!d.value && d.value === first.get(key)] : [];
      const tell = holder => request(Op.MIRROR, holder, key, ...fields);
      const isTaken = (hasCopies && o !== globalThis && tell(path)) || tell(o);
      // Compiled code takes it for a constant, which may not have been looked up yet.
      if (!isTaken) firstValues.get(o)?.delete(key);
      Object.hasOwn(o, key) ? last.set(key, ownMember(o, key)) : last.delete(key);
    }
    function quietly(f) {
      const before = knowsSetting;
      try {
        return ((knowsSetting = true), f());
      } finally {
        knowsSetting = before;
      }
    }
    /** For each proxy of the next function, the function behind it. */
    const proxied = new WeakMap();
    function withApply(f, apply) {
      const proxy = new Proxy(f, { __proto__: null, apply });
      return (proxied.set(proxy, f), proxy);
    }
    /** Takes a member that is a function or has a setter, and what to tell if not its argument. */
    function followSetting(path, o, key, read) {
      const d = ownMember(o, key);
      const field = d.set ? "set" : "value";
      d[field] = withApply(d[field], (f, self, args) => {
        Reflect.apply(f, self, args);
        if (!knowsSetting) quietly(() => request(Op.MIRROR, path, key, "setting", read ? read() : args[0]));
      });
      if (d.value) firstValues.getOrInsert(o, new Map()).set(key, d.value);
      (Reflect.defineProperty(o, key, d), binding.forgetChange(o, key));
    }
    /** By each context of TLS, the calls that have made it. See withOwnContexts in system/tls.js. */
    let contextSteps;
    /** By each that stands for a static one, what changes that. */
    const contextFollowers = new WeakMap();
    function recordContexts() {
      const Context = nativeAt("SecureContext.bind.ts:SecureContext");
      contextSteps = new WeakMap();
      for (const name of ["createPrivate", "addCACert", "setSessionIdContext", "setTicketKeys"]) {
        const holder = name in Context ? Context : Context.prototype;
        holder[name] = withApply(holder[name], (f, self, args) => {
          const result = Reflect.apply(f, self, args);
          holder === Context ? contextSteps.set(result, [args[0]]) : contextSteps.get(self)?.push([name, args[0]]);
          contextFollowers.get(self)?.(self, name, args[0]);
          return result;
        });
      }
    }
    const inherits = (o, prototype) => Reflect.apply(isPrototypeOf, prototype, [o]);
    /** What replaces a method gets the objects of both tiers, but only has the original of its own. */
    function acceptStaticObjects({ path, o, first }) {
      for (const [key, method] of first) {
        const methodFor = self => (!inherits(self, o) && request(Op.MIRROR, path, key, "receiver", self)) || method;
        const value = withApply(method, (_, self, args) => {
          const chosen = methodFor(self);
          if (chosen !== method) return Reflect.apply(chosen, self, args);
          if (key === "removeSocket" && isWrapper(args[0])) guardPool(self, args[1]);
          if (key === "connect") checkSocket(self, Array.isArray(args[0]) ? args[0][0] : args[0]);
          if (key === "listen") checkOwnServer(self);
          if (key === "addRequest") checkAgent(self, args[0]);
          if (key === "onSocket") checkRequest(self, args[0]);
          return key === "addRequest" ? pickSocket(method, self, args) : Reflect.apply(method, self, args);
        });
        (first.set(key, value), takeChange(path, key, { __proto__: null, value }));
      }
    }
    /** How many agents are looking for an idle socket. */
    let picking = 0;
    function pickSocket(addRequest, agent, args) {
      try {
        return (picking++, Reflect.apply(addRequest, agent, args));
      } finally {
        picking--;
      }
    }
    /** An agent does not reuse a socket that has got data meanwhile. It cannot tell that of a static one, so its list skips those. */
    function guardPool(agent, options) {
      const sockets = agent.freeSockets?.[agent.getName(options)];
      if (!Array.isArray(sockets) || Object.hasOwn(sockets, "shift")) return;
      for (const [key, value] of (takers ??= ["pop", "shift"].map(key => [key, withApply([][key], takeIdle)])))
        Reflect.defineProperty(sockets, key, { __proto__: null, value, writable: true, configurable: true });
    }
    let takers;
    function takeIdle(take, sockets) {
      for (;;) {
        const socket = Reflect.apply(take, sockets, []);
        if (!picking || !isWrapper(socket) || !request(Op.MIRROR, "input", "", "socket", socket)) return socket;
        socket.destroy();
      }
    }
    const hasInstance = Function.prototype[Symbol.hasInstance];
    const acceptingTests = new WeakSet();
    /** The Symbol.hasInstance that a class would have without acceptInstances. */
    function inheritedTest(C) {
      let test;
      do test = (C = Reflect.getPrototypeOf(C))?.[Symbol.hasInstance];
      while (acceptingTests.has(test));
      return test ?? hasInstance;
    }
    /**
     * Makes "instanceof" true for the objects of the system library's version of a class too.
     * Code goes by that to choose between TLS and plain text, to keep the settings of an agent, and to tell which events to check.
     * Takes the name of the module for the class of its clients, and otherwise the path of the class.
     */
    function acceptInstances(C, name) {
      const [{ prototype }, known] = [C, new WeakMap()];
      const isVersion = o => request(Op.MIRROR, name, "", "prototype", o);
      // Bun's modules would take over the handle of a socket or a server, and cannot use a static one.
      const isForModules = name !== "net" && !name.includes(".");
      const { value } = {
        value(o) {
          const test = inheritedTest(C);
          // A proxy of the class has its prototype too.
          if (this?.prototype !== prototype || !Object.hasOwn(this, "prototype")) return Reflect.apply(test, this, [o]);
          if (test !== hasInstance && Reflect.apply(test, this, [o])) return true;
          if (Object(o) !== o) return false;
          while ((o = Reflect.getPrototypeOf(o))) {
            if (o === prototype) return test === hasInstance;
            if (isWrapper(o) && known.getOrInsertComputed(o, isVersion))
              return isForModules || !binding.isCalledByModule();
          }
          return false;
        },
      };
      if (Object.hasOwn(C, Symbol.hasInstance)) return;
      acceptingTests.add(value);
      putMember(C, Symbol.hasInstance, { value, configurable: true });
    }
    /** Bun's compiled modules leave their fast paths for a class with a new member. So this waits until there is a need. */
    function expectInstances(C, path) {
      if (crossedClasses.has(path)) acceptInstances(C, path);
      else atFirstInstance.set(path, () => acceptInstances(C, path));
    }
    /** The modules that have only been loaded for their symbols. Static code need not keep up with those until other code has one. */
    const unobserved = new Map();
    let isFindingSymbols = false;
    function observeRest(isNested) {
      const all = [...unobserved];
      unobserved.clear();
      for (const [name, module] of all) observe(name, module, isNested);
    }
    /** It only loads a module that Bun would have loaded by now. An agent reads the environment for its proxy. */
    function findSymbols(name) {
      if (!hasCopies || isFindingSymbols) return;
      const note = x => NETWORK_SYMBOLS.includes(x.description) && (privateSymbols[x.description] ??= x);
      try {
        isFindingSymbols = true;
        if (name !== "kDestroyOnRead") probeAgent(firstAt(getBuiltinModule("_http_agent"), "Agent"), note);
        else Object.getOwnPropertySymbols(new (firstAt(getBuiltinModule("net"), "Socket"))()).forEach(note);
      } catch (error) {
        // With an invalid proxy there are no agents here. A full stack does not last.
        if (!error?.code) throw error;
      } finally {
        isFindingSymbols = false;
      }
      if (loadedModules.size) observeRest();
    }
    /** Calls its original methods, and stops each at its first use of a symbol. */
    function probeAgent(Agent, note) {
      const nothing = () => {};
      function trap(_, key) {
        if (typeof key === "symbol") throw key;
        return nothing;
      }
      const spy = new Proxy({}, { __proto__: null, get: trap, set: trap });
      function find(f, self, ...args) {
        try {
          Reflect.apply(f, self, args);
        } catch (x) {
          if (typeof x !== "symbol") throw x;
          note(x);
        }
      }
      let onFree;
      const on = (name, f) => name === "free" && (onFree = f);
      const agent = { __proto__: Agent.prototype, on, getName: nothing, createConnection: () => spy };
      Reflect.apply(Agent, agent, [{ keepAlive: true }]);
      find(onFree, agent, { writable: true, _httpMessage: spy }, spy);
      // The class may have got another prototype since.
      const prototype = mirroredAt("_http_agent.Agent.prototype")?.o ?? Agent.prototype;
      const original = key => firstAt(prototype, key);
      find(original("createSocket"), agent, {}, { servername: "" }, nothing);
      find(original("createConnection"), spy, {});
    }
    let followsChannels = false;
    /** Those that the library's observers have made. They get its entries already. */
    const observersOfLibrary = new WeakSet();
    /** An observer of the engine has to get the entries of the library's modules too. */
    function followObservers(module) {
      const prototype = firstAt(module, "PerformanceObserver")?.prototype;
      const ofEntries = {
        __proto__: firstAt(module, "PerformanceEntry")?.prototype,
        toJSON() {
          return { ...this };
        },
      };
      const adderFor = listener => (name, entryType, startTime, duration, detail) =>
        listener.bufferEntry({ __proto__: ofEntries, name, entryType, startTime, duration, detail });
      const listenerOf = self =>
        self[Object.getOwnPropertySymbols(self).find(key => key.description === "kNodeObserver")];
      function apply(f, self, args) {
        if (!inherits(self, prototype) || observersOfLibrary.has(self)) return Reflect.apply(f, self, args);
        const [earlier, result] = [listenerOf(self), Reflect.apply(f, self, args)];
        const listener = listenerOf(self) ?? earlier;
        if (listener) request(Op.MIRROR, "observer", "", "value", listener, "add", adderFor(listener));
        return result;
      }
      for (const key of ["observe", "disconnect"])
        if (prototype && isOwnFunction(ownValue(prototype, key)))
          putMember(prototype, key, { value: withApply(prototype[key], apply) });
    }
    /** Takes the name of a built-in module that code has got, and the module if there is other code. */
    function noteModule(name, module) {
      if (!hasCopies || isFindingSymbols) return;
      noteBases();
      if (unobserved.size && /^(node:)?(_?http|net)/.test(name)) observeRest();
      if (/^(node:)?http2$/.test(name)) request(Op.MIRROR, "files", "");
      if (/^(node:)?perf_hooks$/.test(name) && module) followObservers(module);
      // Their classes are compared as those of node:http.
      if (/^(node:)?_http_(incoming|outgoing|server|common)$/.test(name)) loadHolder("http");
      if (!followsChannels && /^(node:)?diagnostics_channel$/.test(name) && !isSubscribing)
        ((followsChannels = true), request(Op.MIRROR, "channels", ""));
    }
    /** Whether it is this file that loads that module. */
    let isSubscribing = false;
    /** That of the module, once static code has given it. */
    let nameOfChannels;
    function withChannels(f) {
      try {
        return ((isSubscribing = true), f(getBuiltinModule(nameOfChannels)));
      } finally {
        isSubscribing = false;
      }
    }

    let comparesClass = false;
    const noteText = text =>
      void (comparesClass ||= text.includes("TLSSocket") && RegExp(COMPARES_TLS_SOCKET).test(text));

    // A hook is a function in the modules of the network, or in their classes, that is not Bun's. It may decide whether a connection goes on.
    // If only one tier has it, the clients and servers of the other must not miss it in silence.
    // The tier with the hook does not make them instead: they would be of other classes, and the checks of their own code would fail.
    //
    // There are too many ways to install one. So this compares what the tiers have, and does not go by how it got there.

    /** The objects that may have or inherit a hook. It is for the first of its line, which is in MIRRORED, and for what inherits from that. */
    const HOOKED = [
      ["net.Socket.prototype", "net"],
      ["tls.TLSSocket.prototype", "tls"],
      ["http.ClientRequest.prototype", "http.IncomingMessage.prototype"],
      ["_http_agent.Agent.prototype"],
      ["_http_agent.globalAgent", "_http_agent.globalAgent._events"],
      ["https.Agent.prototype"],
      ["https.globalAgent", "https.globalAgent._events"],
    ];
    /** By the class of a server, those of its connections. An https.Server is a tls.Server too. */
    const SERVERS = {
      "net.Server": ["net.Socket"],
      "tls.Server": ["tls.TLSSocket"],
      "http.Server": ["net.Socket", "http.IncomingMessage", "http.OutgoingMessage", "http.ServerResponse"],
      "https.Server": ["http.IncomingMessage", "http.OutgoingMessage", "http.ServerResponse"],
    };
    /** An object of MIRRORED, its listeners, or the prototype of a class, if its module has been loaded. */
    function hookedAt(path) {
      if (mirroredAt(path)) return mirroredAt(path).o;
      if (path === "https.Server.prototype") return ofHttpsServers;
      if (path === "tls.Server.prototype" && ofHttpsServers && !loadedModules.has("tls"))
        return Reflect.getPrototypeOf(ofHttpsServers);
      const [name, key, last] = path.split(".");
      if (last === "_events") return mirroredAt(`${name}.${key}`)?.o._events;
      const C = last && loadedModules.get(name) && firstAt(loadedModules.get(name), key);
      if (isOwnFunction(C)) return C.prototype;
    }
    /** Takes a field of a descriptor. Bun has deprecated accessors of its own. */
    function isHook(field, f) {
      if (typeof f !== "function" || followingGetters.has(f)) return false;
      const behind = proxied.get(f) ?? unpatched.get(f)?.[0];
      if (behind) return isHook(field, behind);
      if (isWrapper(f)) return request(Op.MIRROR, "hook", field, "value", f);
      return !isOwnFunction(f) || (field === "value" && WRAPS_FUNCTION.test(ownValue(f, "name")));
    }
    let methodsOfBun;
    const isMethodOfBun = key => (methodsOfBun ??= new Set(request(Op.MIRROR, "methods", "").split(" "))).has(key);
    /** Whether a client may come to a member. It may store any field, but calls no new method with a name of its own. */
    function mayBeCalled(o, path, key, field) {
      if (key in Object.prototype || key === INSPECT_KEY || key === Symbol.dispose) return false;
      if (!field || key === "_construct" || path.endsWith("._events") || (isMethodOfBun(key) && key in o)) return true;
      return path.includes(".") && (field === "set" || typeof key === "symbol");
    }
    const INSPECT_KEY = Symbol.for("nodejs.util.inspect.custom");
    /** Each tier has its own private symbols. So what overrides a method in one may only be a new member in the other. */
    const isSameHook = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && (b[3] || !a[3]);
    /** By object, for each: the key, the field of the descriptor, the function, and whether it overrides a symbol. */
    const ownHooks = new Map();
    function findOwnHooks(o, parent) {
      const [hooks, shared] = [[], mirrored.find(it => it.o === o)?.keys];
      for (const key of Reflect.ownKeys(o))
        for (const [field, value] of Object.entries(ownMember(o, key)))
          // The listeners of an emitter have no prototype.
          for (const f of !parent && Array.isArray(value) ? value : [value])
            if (!shared?.includes(key) && !firstListeners.has(f) && isHook(field, f))
              hooks.push([key, field, f, typeof key === "symbol" && !!parent && key in parent]);
      return (binding.rememberObject(o), hooks);
    }
    /** As in system/mirrors.js. */
    function hooksOf(o) {
      if (!o || o === Object.prototype) return [];
      if (isWrapper(o) || isProxy(o)) return [["[[Prototype]]", "", o]];
      const parent = Reflect.getPrototypeOf(o);
      const { hooks } = ownHooks.getOrInsertComputed(o, () => ({ hooks: findOwnHooks(o, parent), parent }));
      return [...hooks, ...hooksOf(parent)];
    }
    /** An agent changes with each of its sockets. */
    function hasSameHooks(o) {
      const { hooks, parent } = ownHooks.get(o);
      ownHooks.delete(o);
      if (parent !== Reflect.getPrototypeOf(o)) return false;
      const present = (hooksOf(o), ownHooks.get(o).hooks);
      return present.length === hooks.length && present.every((hook, n) => isSameHook(hook, hooks[n]));
    }
    /** By path, until static code changes one. */
    const staticHooks = new Map();
    function staticHooksAt(path) {
      if (staticHooks.has(path)) return staticHooks.get(path);
      const given = request(Op.MIRROR, "hooks", path);
      const hooks = given && Array.from(given, hook => [...hook]);
      return (staticHooks.set(path, hooks), hooks);
    }
    /** Any request has static code take those changes here that it does share. */
    const tellChanges = () => request(Op.MIRROR, "compares", "");
    const memberOf = (o, key) => o && (ownMember(o, key) ?? memberOf(Reflect.getPrototypeOf(o), key));
    function compareHooks(path, base = path) {
      const o = hookedAt(path);
      const given = o && hookedAt(base) && staticHooksAt(path);
      if (!given) return [];
      const ours = hooksOf(o);
      // The library has some of the members here. Any other function of Bun's may call one of the program's, as a mock does.
      const counts = ([key, field, f]) =>
        field
          ? isHook(field, f) || (!isWrapper(f) && memberOf(o, key)?.[field] !== f)
          : !mirrored.some(it => it.o === f);
      const theirs = given.filter(counts);
      // What replaces a class only has the original of its own tier, even if both modules export it.
      const isShared = (hook, others, isOfProgram) =>
        (path.includes(".") || !/(Socket|Server)$/.test(String(hook[0])) || isWrapper(hook[2]) !== isOfProgram) &&
        others.some(other => isSameHook(hook, other));
      const isStored = (key, f) => ownValue(o, key) === f && overwritten?.get(o)?.has(key);
      const only = (hooks, others, isOfProgram) =>
        hooks
          .filter(hook => !isShared(hook, others, isOfProgram) && mayBeCalled(o, path, ...hook))
          .map(([key, , f, , isOwn = isStored(key, f)]) => ({ path, key, f, base, isOfProgram, isOwn }));
      return [...only(ours, theirs, false), ...only(theirs, ours, true)];
    }
    /** The last result of unsharedHooks, until either tier changes or loads such an object. */
    let comparison;
    /** The like for missedByServer, by its arguments. */
    const serverComparisons = new Map();
    function forgetChangedHooks() {
      for (let o; (o = binding.takeChangedObject());) {
        const last = comparison;
        comparison = undefined;
        hasSameHooks(o) ? (comparison = last) : serverComparisons.clear();
      }
    }
    /** Those for clients that one tier lacks. */
    function unsharedHooks() {
      forgetChangedHooks();
      if (!comparison || comparison.changes !== staticChanges) {
        tellChanges();
        const all = HOOKED.flatMap(paths => paths.flatMap(path => compareHooks(path, paths[0])));
        const hooks = all.filter(hook => hook.key !== "Server" && (isRefused(hook) || !reported.has(idOfHook(hook))));
        const ifInProgram = hooks.length ? Hooks.ALL_IN_PROGRAM : Hooks.ALL_IN_BOTH;
        const finding = hooks.every(hook => hook.isOfProgram) ? ifInProgram : Hooks.UNKNOWN;
        comparison = { hooks, finding, changes: staticChanges };
      }
      return (binding.rememberFinding(comparison.finding), comparison.hooks);
    }
    let staticChanges = 0;
    function misses(o, { base, isOfProgram }) {
      const holder = hookedAt(base);
      if (o === holder || inherits(o, holder)) return isOfProgram;
      return !isOfProgram && request(Op.MIRROR, base, "", "instance", o);
    }
    /** Takes sockets, requests and agents. Returns why they must not be used, if there is a reason. */
    function refusalOfParts(...parts) {
      for (const hook of unsharedHooks()) {
        if (!parts.some(o => o && misses(o, hook))) continue;
        if (isRefused(hook))
          return refusalOfTier(
            !hook.isOfProgram,
            `has replaced "${String(hook.key)}" of TLSSocket.prototype${remedyFor("node:tls")}`,
          );
        warnOfHook(hook);
      }
    }
    const isRefused = ({ path, key, isOwn }) =>
      path === "tls.TLSSocket.prototype" && isOwn && (key === Symbol.for("::buntls::") || isMethodOfBun(key));
    /** No later client needs to be checked for these. */
    const reported = new Set();
    const idOfHook = ({ path, key, isOfProgram }) => `${path} ${String(key)} ${isOfProgram}`;
    function warnOfHook(hook) {
      if (reported.has(idOfHook(hook))) return;
      const { path, key, f, isOfProgram } = hook;
      // Several classes may inherit it.
      for (const other of [hook, ...(comparison?.hooks ?? [])])
        if (other.key === key && other.f === f) reported.add(idOfHook(other));
      comparison = undefined;
      if (isOfProgram) warnOfMissed(key, "node:" + path);
      else warnOfUnseen(`what other code has done to "${String(key)}" of node:${path}${remedyFor("node:" + path)}`);
    }
    function refusalOfTier(isOfProgram, reason) {
      const names = ["statically compiled code", "code that is not statically compiled"];
      const [client, other] = isOfProgram ? names : names.reverse();
      return `A TLS connection of ${client} is not supported, because ${other} ${reason}`;
    }
    function refuseWith(refusal) {
      if (refusal) throw new Error(refusal);
    }
    // Static code calls these for its own objects too.
    function checkSocket(socket, options) {
      if (options?.fd != null) checkSentSocket();
      else if (unsharedHooks().length) refuseWith(refusalOfParts(socket));
    }
    /** It may be for any server, and that need not listen. */
    function checkSentSocket() {
      const names = ["net.Server", "tls.Server", "http.Server"].filter(
        name => !ownServers.has(name) && hookedAt(name + ".prototype"),
      );
      for (const name of names) ownServers.add(name);
      if (names.length) (checkServer(false, ...names), checkBases());
    }
    function checkAgent(agent, clientRequest) {
      if (unsharedHooks().length) refuseWith(refusalOfParts(agent, clientRequest));
    }
    /** The socket may be older than the hook. */
    function checkRequest(clientRequest, socket) {
      for (const hook of unsharedHooks())
        if (socket && (misses(clientRequest, hook) || misses(socket, hook))) warnOfHook(hook);
    }
    /** Takes the keys of SERVERS that it is an instance of. */
    function missedByServer(isOfProgram, ...names) {
      forgetChangedHooks();
      const id = isOfProgram + names.join();
      if (serverComparisons.has(id)) return serverComparisons.get(id);
      tellChanges();
      const classes = new Set(names.flatMap(name => [name, ...SERVERS[name]]));
      const modules = ["net", "tls"].filter(name => names.includes(name + ".Server"));
      const hooks = [...modules, ...classes.values().map(name => name + ".prototype")].flatMap(path =>
        compareHooks(path),
      );
      const missed = hooks.filter(hook => hook.isOfProgram !== isOfProgram);
      return (serverComparisons.set(id, missed), missed);
    }
    function checkServer(isOfProgram, ...names) {
      const missed = missedByServer(isOfProgram, ...names);
      // Several of them may inherit the same one.
      for (const [hook] of Map.groupBy(missed, hook => hook.key).values()) warnOfHook(hook);
    }
    /** Those keys for all that have listened here. */
    const ownServers = new Set();
    function checkOwnServer(server) {
      for (const name of Object.keys(SERVERS)) {
        const prototype = hookedAt(name + ".prototype");
        if (prototype && inherits(server, prototype)) ownServers.add(name);
      }
      checkServer(false, ...ownServers);
      checkBases();
    }
    /** A module keeps the classes that it finds, and may have been loaded sooner than in Bun. */
    const BASES = { __proto__: null, tls: ["net.Socket", "net.Server"], http2: ["net.Server", "tls.Server"] };
    const classAt = path => ownValue(loadedModules.get(path.split(".")[0]) ?? {}, path.split(".")[1]);
    /** Those classes, by the name of each module that has been loaded. */
    const foundBases = new Map();
    function noteBases() {
      for (const name in BASES)
        if (!foundBases.has(name) && (loadedModules.has(name) || loadedRoots.has("node:" + name)))
          foundBases.set(
            name,
            BASES[name].map(path => [path, classAt(path)]),
          );
    }
    function checkBases() {
      for (const [name, bases] of foundBases)
        for (const [path, found] of bases)
          if (classAt(path) !== found && isHook("value", classAt(path)))
            warnOnce(`node:${name} was loaded before ${path} was replaced, and goes on using the original`);
    }
    /** The proxy for each "listen". Two classes have the same. */
    const checkingListens = new Map();
    function checkServers(prototype) {
      const check = (listen, self, args) => (checkOwnServer(self), Reflect.apply(listen, self, args));
      const listen = prototype && ownValue(prototype, "listen");
      if (isOwnFunction(listen))
        putMember(prototype, "listen", {
          value: checkingListens.getOrInsertComputed(listen, f => withApply(f, check)),
        });
    }
    /** Their prototype, once code has come to it. */
    let ofHttpsServers;
    /** The class extends what tls.Server is when it is first used, so this must not read it sooner. */
    function checkServersOfHttps(module) {
      function note(prototype) {
        const C = (checkServers((ofHttpsServers = prototype)), prototype && ownValue(prototype, "constructor"));
        if (isOwnFunction(C)) expectInstances(C, "https.Server");
      }
      function follow(key, field, prototypeOf) {
        const f = ownMember(module, key)?.[field];
        function apply(f, self, args) {
          const result = Reflect.apply(f, self, args);
          if (!ofHttpsServers) (serverComparisons.clear(), note(prototypeOf(result)));
          return result;
        }
        if (!f || isHook(field, f)) return;
        const proxy = withApply(f, apply);
        if (field === "get") followingGetters.add(proxy);
        putMember(module, key, { [field]: proxy });
      }
      if (isOwnFunction(ownValue(module, "Server"))) note(module.Server.prototype);
      follow("Server", "get", C => C.prototype);
      follow("createServer", "value", Reflect.getPrototypeOf);
    }
    /** Static code is about to change one, or has loaded a module. */
    function forgetHooks(hasLoaded) {
      (staticChanges++, staticHooks.clear(), serverComparisons.clear());
      if (hasLoaded) comparison = undefined;
      // If there are none here, it has them all whatever it does.
      const isPlain = ({ hooks, parent }) => !hooks.length && !isWrapper(parent) && !isProxy(parent);
      const hasNone = comparison?.finding && ownHooks.values().every(isPlain);
      binding.rememberFinding(hasNone ? Hooks.ALL_IN_PROGRAM : Hooks.UNKNOWN);
      if (ownServers.size) enqueue(() => checkServer(false, ...ownServers));
    }
    /** Whether code may be handed a socket that it has not asked for. */
    function hasHooks() {
      const isHooked = ({ o, keys, first }) =>
        o !== globalThis && keys?.some(key => typeof ownValue(o, key) === "function" && o[key] !== first.get(key));
      const hasSubscribers = name => withChannels(module => firstAt(module, "hasSubscribers")(name));
      const stages = name => [`${name}.created`, `${name}.start`];
      const channels = ["net.client.socket", ...stages("http.client.request"), ...stages("http2.client.stream")];
      return mirrored.some(isHooked) || (nameOfChannels !== undefined && channels.some(hasSubscribers));
    }
    /** Returns why a client of TLS must not connect even if it has all hooks, if there is a reason. */
    const refusalOfClient = isOfProgram =>
      (isOfProgram ? comparesClass : request(Op.MIRROR, "compares", "")) &&
      hasHooks() &&
      refusalOfTier(isOfProgram, 'tells a TLSSocket by its constructor or prototype. Use "instanceof"');
    function checkClients(TLSSocket) {
      const [{ prototype }, seen] = [TLSSocket, new WeakSet()];
      function check(method, self, args) {
        if (inherits(self, prototype) && !self.isServer && !seen.has(self)) {
          refuseWith(refusalOfParts(self) || refusalOfClient(false));
          // node:tls keeps the class that it finds, and may have been loaded sooner than in Bun.
          const Socket = ownValue(loadedModules.get("net") ?? {}, "Socket");
          if (Socket !== Reflect.getPrototypeOf(TLSSocket) && isHook("value", Socket))
            warnOnce("node:tls was loaded before net.Socket was replaced, and goes on using the original");
          seen.add(self);
        }
        return Reflect.apply(method, self, args);
      }
      // "connect" of the module calls the first ahead of any hook. Every handshake needs the second.
      for (const key of ["_releaseControl", Symbol.for("::buntls::")])
        putMember(prototype, key, { value: withApply(ownValue(prototype, key), check) });
    }
    /** By path, the global agents of static code that have a proxy for one that has yet to be loaded here. */
    const waitingAgents = new Map();
    /** A global agent reads its proxy from the environment when it is made. The variable may be gone when the other tier makes its own. */
    function shareProxy(path, isNew, hasReadEnvironment, getAgent) {
      const own = mirroredAt(path)?.o;
      if (own && isNew) return void (own.options?.proxyEnv && copyProxy(own, getAgent()));
      if (hasReadEnvironment) own ? copyProxy(getAgent(), own) : waitingAgents.set(path, getAgent());
    }
    function copyProxy(from, to) {
      const key = networkSymbol("kProxyConfig");
      if (from[key]) to[key] = from[key];
    }
    function joinCopies(module, name) {
      const classes = { net: "Socket", tls: "TLSSocket", http: "ClientRequest", https: "Agent", _http_agent: "Agent" };
      const C = Object.hasOwn(classes, name) && firstAt(module, classes[name]);
      ((comparison = undefined), serverComparisons.clear(), binding.rememberFinding(Hooks.UNKNOWN));
      if (isOwnFunction(C)) acceptInstances(C, name);
      const keys = name === "http" ? ["IncomingMessage", "OutgoingMessage", "ServerResponse"] : [];
      if (name === "net" || name === "tls" || name === "http")
        for (const key of ["Server", ...keys])
          if (isOwnFunction(firstAt(module, key))) expectInstances(firstAt(module, key), `${name}.${key}`);
      noteBases();
      if (name === "tls") {
        if (isOwnFunction(C)) checkClients(C);
        followSetting(name, module, "setDefaultCACertificates", module.getCACertificates);
        followSetting(name, module, "DEFAULT_CIPHERS", () => nativeAt("rare_data.bind.ts:getTLSDefaultCiphers")());
        for (const key of ["MIN_VERSION", "MAX_VERSION", "ECDH_CURVE"]) followSetting(name, module, "DEFAULT_" + key);
      }
      if (name === "net")
        for (const end of ["", "AttemptTimeout"]) followSetting(name, module, "setDefaultAutoSelectFamily" + end);
      if (name === "http") {
        checkServers(hookedAt("http.Server.prototype"));
        const apply = (f, self, args) => (loadHolder("https"), Reflect.apply(f, self, args));
        Reflect.set(module, "setGlobalProxyFromEnv", withApply(module.setGlobalProxyFromEnv, apply));
        binding.forgetChange(module, "setGlobalProxyFromEnv");
        followSetting(name, module, "maxHeaderSize");
      }
      if (name === "https") checkServersOfHttps(module);
      if (name.startsWith("dns")) followSetting(name, module, "setDefaultResultOrder");
      for (const it of mirrored.filter(({ path }) => path.split(".")[0] === name)) {
        if (it.path.endsWith(".prototype")) acceptStaticObjects(it);
        if (waitingAgents.has(it.path)) copyProxy(waitingAgents.get(it.path), it.o);
        waitingChanges.get(it.path)?.forEach((d, key) => takeChange(it.path, key, d));
        waitingChanges.delete(it.path);
      }
    }
    /** Takes a module of the network that has been loaded. */
    function observe(name, value, isNested) {
      if (loadedModules.has(name)) return;
      if (isFindingSymbols) return void unobserved.set(name, value);
      loadedModules.set(name, value);
      for (const line of MIRRORED.split("\n").filter(line => line.includes(name))) {
        const [paths, keys] = line.split(":");
        for (const path of paths.split(" ")) {
          const [root, ...steps] = path.split(".");
          // The program may have put an agent of its own there already.
          const o = root === name && steps.reduce((o, key) => o && !isWrapper(o) && firstAt(o, key), value);
          if (o && !isWrapper(o)) addMirrored(path, o, keys ? keys.trim().split(" ") : undefined);
        }
      }
      if (hasCopies) joinCopies(value, name);
      observeRest(isNested);
      if (name === "http" || name === "https") loadHolder("_http_agent");
      if (name === "dns") loadHolder("dns/promises");
      if (name === "tls" && hasCopies) loadHolder("net");
      // Otherwise another module asks for this one, and must not be loaded twice.
      if (isNested) return;
      if (name === "https" || name === "_http_client") loadHolder("http");
      if (name === "http2" || name === "_tls_wrap") loadHolder("tls");
      askForChanges();
      // It has copied that before the changes came.
      if (name === "_tls_wrap" && hasCopies) putMember(value, "connect", { value: loadedModules.get("tls").connect });
    }
    function askForChanges() {
      if (!hasCopies || !loadedModules.size) return;
      // The engine's own imports come before it knows of the copies.
      if (loadedModules.has("tls")) loadHolder("net");
      for (const path of waitingChanges.keys()) loadHolder(path);
      request(Op.MIRROR, "start", /http(?!2)|ws/.test([...loadedModules.keys()].join()) ? "all" : "sockets");
    }
    [observer, network] = [observe, { findSymbols, noteModule, noteText }];
    addMirrored("globalThis", globalThis, ["fetch"]);

    addOperations(open.operations, {
      warnOfChange,
      takeMember: withoutSearch(takeMember),
      listOfMembers,
      followVersion: withoutSearch(followVersion),
      followUnexported: withoutSearch(followUnexported),
      isInPair: withoutSearch((id, key) => key in pairs[id][0]),
      hasInPair(id, key, value) {
        const [o, , path] = pairs[id];
        // The getters of a prototype take an instance.
        if (path.endsWith("prototype") && Reflect.apply(__lookupGetter__, o, [key])) return false;
        return [o[key]].includes(value);
      },
      missPrototype: id => warnOfMissed("__proto__", nameOfPair(id)),
      followMethod,
      warnOfSealed: key => void (textChangesBuiltin && warnOfChange(key)),
      contextSteps: made => contextSteps.get(made.context),
      followContext: (context, f) => void (contextSteps ?? recordContexts(), contextFollowers.set(context, f)),
      construct(target, F, ...args) {
        let made;
        if (target === F) made = OPERATIONS.new(F, ...args);
        else {
          const make = makerOf(F);
          // Only a call of `Reflect.construct` that is written out has no frame in a stack trace.
          made = make ? make(F, args, target) : Reflect.construct(F, withBodies(F, args), target);
        }
        // Static code takes it for a pointer. A new "CString" of "bun:ffi" is a string.
        return typeof made === "string" ? made : Object(made);
      },
      reflect(name, ...args) {
        if (name === "getPrototypeOf" && !(++climbs & 0xffff)) checkChain(args[0]);
        args[0] = firstPrototypes.get(args[0]) ?? args[0];
        const isForWrapper = name === "set" && args.length > 3 && isWrapper(args[3]) && Object(args[0]) === args[0];
        const isElement = isForWrapper && ArrayBuffer.isView(args[0]) && /^(0|[1-9]\d*)$/.test(String(args[1]));
        return (isForWrapper && !isElement ? binding.store : Reflect[name])(...args);
      },
      meta: () => (nameAll(), open.operations.meta()),
      require: () => (nameAll(), open.operations.require()),
      load(name) {
        expectModule(name);
        return __addons.has(name) ? __addons.get(name)() : loaded(name, open.operations.require()(name));
      },
      import(name, options) {
        expectModule(name);
        return open.operations.import(name, options).then(module => {
          if (typeof name === "string" && !name.includes("/")) exposeModule(module.default);
          return loaded(name, module);
        });
      },
      answer,
      step(iterator, next, end) {
        const result = call(next, iterator);
        if (Object(result) !== result) throw new TypeError("Iterator result interface is not an object.");
        if (next === stepInForm && copiesEntry(result) && !result.done) return binding.give(result.value);
        return result.done ? end : result.value;
      },
      callMember: (module, path, ...args) => quietly(() => memberAt(module, path)(...args)),
      expectCopies: () => ((hasCopies = true), new Map(loadedModules).forEach(joinCopies)),
      shareProxy,
      askForChanges,
      /** Static code is about to get a module of which the library has a copy. Changes have to hold for both tiers. */
      prepareForProgram: name => void (expectChanges(), getBuiltinModule(name)),
      refusalOfClient,
      hasUnsharedHooks: ofEitherTier => unsharedHooks().some(hook => ofEitherTier || !hook.isOfProgram),
      forgetHooks,
      isHook,
      isProxy,
      noteObserver: o => void observersOfLibrary.add(o),
      checkSocket,
      checkAgent,
      checkRequest,
      followFiles: () => void (expectChanges(), getBuiltinModule("fs")),
      checkServer,
      warnOfLostHook: (path, key) => warnOfMissed(key, "node:" + path),
      /** Another module may load that one, which nothing would tell of. */
      expectRefusals: () => void (loadedModules.size && loadHolder("tls")),
      /** The engine makes sockets and servers for the handles that another process sends or asks for. */
      expectHandles: (isStarting, name) => observe(name, undefined, isStarting),
      mirror(path, key, ...fields) {
        const d = { __proto__: null };
        for (let n = 0; n < fields.length; n += 2) d[fields[n]] = fields[n + 1];
        takeChange(path, key, fields.length ? d : undefined);
      },
      agentClasses: () => [loadedModules.get("http")?.Agent, loadedModules.get("https")?.Agent],
      methodFor(path, key, self) {
        const it = mirroredAt(path);
        return it && inherits(self, it.o) ? it.first.get(key) : undefined;
      },
      nameServers: () => (binding.hasResolver() ? OPERATIONS.original("Bun.dns.getServers")().join() : undefined),
      plain: () => ({}),
      blankBeside: binding.blankBeside,
      /** That of objects, in the realm that the object leads to. */
      prototypeBeside: o => Object.getPrototypeOf(binding.blankBeside(o, undefined)),
      bind: (f, ...args) => Reflect.apply(bind, f, args),
      subscribe(module, name, f) {
        nameOfChannels = module;
        const channel = withChannels(exports => firstAt(exports, "channel")(name));
        // All of them have the same one.
        channel.unsubscribe((subscriber ??= f));
        if (f) channel.subscribe(subscriber);
      },
      /** Tells static code of every other subscriber and store. A channel takes this prototype once it has one. */
      followChannels(module, _, f) {
        [followsChannels, nameOfChannels] = [true, module];
        const channel = firstAt(getBuiltinModule(module), "channel")(Symbol());
        const active = (channel.subscribe(f), Object.getPrototypeOf(channel));
        channel.unsubscribe(f);
        for (const key of ["subscribe", "unsubscribe", "bindStore", "unbindStore"])
          active[key] = new Proxy(active[key], {
            apply(method, receiver, args) {
              const result = Reflect.apply(method, receiver, args);
              if (result !== false && args[0] !== subscriber && typeof receiver.name === "string")
                f(key, receiver.name, args[0], args[1]);
              return result;
            },
          });
      },
      collect,
      weaken: o => WeakRef.prototype.deref.bind(new WeakRef(o)),
      makeError: binding.makeError,
      native: nativeAt,
      copySecureContext: binding.copySecureContext,
      /** A tls.SecureContext whose own members are those of a static one. `ask` calls a function of Reflect on that. */
      shareSecureContext(prototype, ask, ...members) {
        // Printing goes by this, and not through the traps.
        const copy = { __proto__: prototype };
        for (let n = 0; n < members.length; n += 2) copy[members[n]] = members[n + 1];
        function update(key) {
          const d = ask("getOwnPropertyDescriptor", key);
          d ? Reflect.defineProperty(copy, key, { __proto__: null, ...d }) : Reflect.deleteProperty(copy, key);
        }
        const updateAll = () => [...Reflect.ownKeys(copy), ...ask("ownKeys")].forEach(key => update(key));
        const handler = {
          __proto__: null,
          // Each connection reads this one several times.
          get: (_, key, self) =>
            key === "context" ? ask("get", key, self) : (update(key), Reflect.get(copy, key, self)),
          ownKeys: () => (updateAll(), Reflect.ownKeys(copy)),
          preventExtensions: () => (ask("preventExtensions"), updateAll(), Reflect.preventExtensions(copy)),
        };
        for (const name of ["set", "has", "getOwnPropertyDescriptor"])
          handler[name] = (...args) => (update(args[1]), Reflect[name](...args));
        for (const name of ["defineProperty", "deleteProperty"])
          handler[name] = (_, key, d) => ask(name, key, d) && (update(key), true);
        return new Proxy(copy, handler);
      },
      addLoader: (_, extension, load) => void (getBuiltinModule("module")._extensions[extension] = load),
      moduleCache: () => getBuiltinModule("module")._cache,
      describeResponse: binding.describeResponse,
      pairsInLines: text => text.split("\0").map(line => line.split("\n")),
      copyOfBlob: (Blob, blob) => new Blob([blob]),
      seenOfFile: (blob, step, argument) => binding.seenOfFile(blob, step, argument),
      beforeWrite: (stream, check) => void checksOfStreams.set(stream, check),
      /** For `start_static_download` in ReadableStream.rs. */
      watchBodies: () => void (nativeHooks.onUseOfBody = stream => checksOfStreams.get(stream)?.(false, true)),
      eachTick: f => void (eachTick = f),
      isRegularArray(list) {
        if (isProxy(list)) return false;
        for (let n = 0; n < list.length; n++) if (ownValue(list, n) === undefined) return false;
        return true;
      },
      /** Returns whether it is a Blob of a file on a disk. */
      amend: (o, ...list) => binding.amend(o, list) === true,
      /** Its clones do not wait for each other to be cancelled. "amend" does that too. */
      markAsBody: stream => binding.markAsBody(stream),
      pin: pinBuffer,
      /** For an object that only the library has. */
      newReadable(highWaterMark, size, run, isOpen, type, autoAllocateChunkSize) {
        const [pull, cancel] = [() => run(Step.CHUNK), stepOf(run, Step.ABORT)];
        const steps = { __proto__: null, pull, cancel, type, autoAllocateChunkSize };
        const stream = newStream("ReadableStream", steps, highWaterMark, size, stepOf(run, Step.CONTROLLER), () => {});
        if (isOpen) whenStreamEnds(stream, stepOf(run, Step.ENDED), stepOf(run, Step.FAILED));
        return stream;
      },
      newWritable(highWaterMark, size, run, hasStarted) {
        const take = controller => (
          controller.signal.addEventListener("abort", () => run(Step.SIGNAL, controller.signal.reason)),
          run(Step.CONTROLLER, controller)
        );
        const [write, close, abort] = [stepOf(run, Step.CHUNK), () => run(Step.CLOSE), () => run(Step.ABORT)];
        const steps = { __proto__: null, write, close, abort };
        const takeStart = start => hasStarted || run(Step.START, start);
        const stream = newStream("WritableStream", steps, highWaterMark, size, take, takeStart);
        if (hasStarted) binding.startWritable(stream);
        return (whenStreamEnds(stream, undefined, () => run(Step.FAILED)), stream);
      },
      withFirstMembers,
      lockWritable: stream => withFirstMembers(new (firstAt(globalThis, "WritableStreamDefaultWriter"))(stream)),
      unlockWritable: writer => writer.releaseLock(),
      watchReal: binding.watchReal,
      /** Removes it if there is no getter. */
      showProperty(real, key, get, set, enumerable) {
        const shown = shownOn(real);
        if (!get) return (delete shown[key], Reflect.deleteProperty(real, key));
        Reflect.defineProperty(real, key, (shown[key] = { __proto__: null, get, set, enumerable, configurable: true }));
      },
      /** Each key that a script has added, removed or redefined, and then whether only its attributes differ. */
      changedProperties(real) {
        const [shown, changes] = [shownOn(real), []];
        for (const key of Reflect.ownKeys(shown)) if (!Object.hasOwn(real, key)) changes.push(key, false);
        for (const key of Reflect.ownKeys(real)) {
          const d = Object.getOwnPropertyDescriptor(real, key);
          const isShown = key in shown && ownValue(d, "get") === shown[key].get;
          if (!isShown || d.enumerable !== shown[key].enumerable) changes.push(key, isShown);
        }
        return changes;
      },
      takeQueueOfStream: binding.takeQueueOfStream,
      showUseOfStream: binding.showUseOfStream,
      errorOfWritable: binding.errorOfWritable,
      claimInput: binding.claimInput,
      lendInput: binding.lendInput,
      lendStream: (blob, getStream) => binding.lendStream(blob, getStream),
      mayHaveNativeSource: binding.mayHaveNativeSource,
      isLoopAlive: binding.isLoopAlive,
      handleOfStream: binding.handleOfStream,
      continueStream: binding.continueStream,
      /** Static options would need a wrapper, and a request for each of them. */
      newResponse: (body, statusText, headers, method) =>
        OPERATIONS.new(Response, body, { __proto__: null, statusText, headers, method }),
      bytesInMemory: blob => Bun.peek(new Blob([blob]).bytes()),
      giveNative: (file, name, list) => binding.native(file + ":" + name)([...list]),
      /** A call of the wrapper itself is slower, and has a frame that would show in the stacks of errors. */
      joinLoop: (f, polls) =>
        binding.joinLoop(
          (turn, detail) => void (turn < 0 ? resume() : request(Op.CALL, f, undefined, turn, detail)),
          runTimer,
          polls,
        ),
      /** Unlike that of bun:jsc, this runs the ticks first. */
      finishTurn(isAmongJobs) {
        if (isAmongJobs) binding.finishJobs();
        (httpBinding ??= binding.native("NodeHTTP.cpp:createNodeHTTPInternalBinding")).drainMicrotasks();
        return binding.isIdle();
      },
      original: path =>
        processMethods.get(path) ??
        path.split(".").reduce((o, key) => (key.includes(":") ? moduleAt(key) : firstAt(o, key)), globalThis),
      askAboutFrame: (frame, question) =>
        frameNatives.getOrInsertComputed(question, () => binding.native("ModuleGraph.cpp:jsFunction" + question))(
          frame,
        ),
      /** For a global variable that is no member of the global object. */
      lexicalHolder: name =>
        binding.holds(name) &&
        lexicalHolders.getOrInsertComputed(name, () =>
          firstAt(
            globalThis,
            "eval",
          )(`"use strict"; ({ get ${name}() { return ${name} }, set ${name}(_${name}) { ${name} = _${name} } })`),
        ),
      onDisposal: f => void (onDisposal = f),
      trackContexts: binding.trackContexts,
      reportRejections: binding.reportRejections,
      /** Makes each "run" in progress look at the frames again, as any "disable" does. */
      countMask(frame, masked) {
        if (frame) masks.set(masked, (frame.masked = [...(frame.masked ?? []), masked[masked.length - 1]]));
        const storage = new (firstAt(getBuiltinModule("async_hooks"), "AsyncLocalStorage"))();
        storage.constructor.snapshot()(() => (storage.enterWith(), storage.disable()));
      },
      frame: frameFor,
      lenderOf: frame => ownFrameIn(frame)?.value,
      setLender(frame, context) {
        if (frame.storage === STORAGE) frame.value = context;
        else frame.prev = frameFor(context, frame.prev);
      },
      module(name) {
        const module = getBuiltinModule(name);
        return module && loaded(name, module);
      },
      reparent(o, prototype) {
        o = adapted.get(o) ?? o;
        nameAll();
        try {
          if (!kept.has(o) && Reflect.setPrototypeOf(o, prototype)) return binding.forgetChange(o, "__proto__");
        } catch {
          // As below.
        }
        prototype === Reflect.getPrototypeOf(o) ? missed.get(o)?.delete("__proto__") : missChange(o, "__proto__", {});
        if (Object.isExtensible(o) && !OPERATIONS.inherits(prototype, Object.prototype)) cutOff(o, prototype);
      },
      followGlobal(o, key) {
        const d = { get: () => request(Op.GET, o, key), set: x => request(Op.SET, o, key, x) };
        forwarders.set(d.get, undefined).set(d.set, undefined);
        // The change that made the variable may have been dropped for a later one.
        Reflect.defineProperty(o, key, { ...d, enumerable: true, configurable: true });
        forgetChange(o, key);
      },
      inherits(o, from) {
        for (let n = 0; n < 1000 && o && o !== from && (isWrapper(o) || !isProxy(o)); n++)
          o = Reflect.getPrototypeOf(o);
        return o === from;
      },
      lacksAddition: (o, key) => OPERATIONS.inherits(o, Object.prototype) && !(key in o),
      reparented(copy, prototype) {
        reparentings = binding.countReparenting();
        if (typeof copy === "number") copy = wrapperAt(copy);
        if (copy && !isWrapper(copy)) return (reparentCopy(copy, prototype), true);
      },
      touch() {},
      recompiled(id, source, flags) {
        const copy = wrapperAt(id);
        if (!times.has(copy)) return;
        try {
          compilePattern.call(copy, source, flags);
          times.set(copy, 0);
        } catch {
          // Its "lastIndex" is read-only, but it has the new pattern.
        }
      },
      valuesOf: Object.values,
      keysOf(o, mode) {
        if (!mode) return OPERATIONS.enumerate(o);
        const isWanted = key =>
          mode & (typeof key === "string" ? 2 : 4) && (mode & 1 || Object.prototype.propertyIsEnumerable.call(o, key));
        if ((mode & 3) !== 2 || !isInert(o)) return Reflect.ownKeys(o).filter(isWanted);
        const keys = OPERATIONS.keys(o);
        if (mode & 4) for (const key of Object.getOwnPropertySymbols(o)) if (isWanted(key)) keys.push(key);
        return keys;
      },
      changeInterface(o, key, given, isOfLibrary) {
        const method = ownValue(firstPrototypeOf(o), key);
        OPERATIONS.changeMember(o, key, given, undefined, isOfLibrary);
        if (typeof method === "function" && ownValue(o, key) === method) replaceForStatic(method, key, given);
      },
      /** Returns whether it has saved the "change", which is much slower. */
      changeAgain(o, key, value) {
        if (!replaced.get(o)?.has(key) || !Reflect.getOwnPropertyDescriptor(o, key)?.writable) return false;
        return (Reflect.set(o, key, orDefaultHook(o, key, value)), forgetChange(o, key), true);
      },
      change(o, key, given, old, isOfInterface) {
        const method =
          !isOfInterface && LOCKED_INTERFACES.includes(ownValue(o, Symbol.toStringTag)) && ownValue(o, key);
        withoutSearch(isOfInterface ? OPERATIONS.changeInterface : OPERATIONS.changeMember)(o, key, given, old);
        if (typeof method === "function" && key !== "constructor" && ownValue(o, key) === method)
          replaceLocked(method, key, given);
      },
      changeMember(o, key, given, old, isOfLibrary) {
        if (key === "constructor") changeConstructor(o, given);
        if (key === "nextTick") OPERATIONS.prepareTicks();
        // Taking the samples later would run the program's code.
        if (key === "nextTick" || Object.hasOwn(o, "prependListener") || Object.hasOwn(o, "_destroy"))
          Object.keys(SAMPLES).forEach(symbolsOf);
        if (!replaced.get(o)?.has(key) && Object.hasOwn(o, "constructor")) {
          const d = Reflect.getOwnPropertyDescriptor(o, key);
          if (d?.get) firstAccessors.getOrInsert(o, new Map()).set(key, Object.create(null, { [key]: d }));
        }
        replaced.getOrInsert(o, new Map()).getOrInsert(key, old);
        if (!additions.get(o)?.has(key)) {
          if (isStatic(old)) firstValues.getOrInsert(o, new Map()).getOrInsertComputed(key, () => o[key]);
          // A built-in such as console.log arrives as the engine's own. Other values may be settings, which have to stay current.
          else if (typeof old === "function" || (o === globalThis && key === "console"))
            firstValues.getOrInsert(o, new Map()).getOrInsert(key, old);
        }
        // The system library asks `process` for the methods that it inherits.
        if ((o === process || o === processPrototype) && key in processPrototype)
          firstValues.getOrInsert(process, new Map()).getOrInsertComputed(key, () => process[key]);
        const isOriginal = () => (key in o && !additions.get(o)?.has(key)) || keyOf(key) !== key;
        const isSetting = SETTINGS.get(o)?.includes(key);
        if (o === Array.prototype && keyOf(key) !== key) {
          inheritedElements[given ? "add" : "delete"](key);
          if (given && +key >= firstHole && +key <= lastHole)
            warnOnce("an API that has already copied a sparse array does not see a new element of Array.prototype");
        }
        if (FOR_OTHER_CODE.get(o)?.includes(key)) {
          if (!overwritten) return changeLater(o, key, given, () => OPERATIONS.changeMember(o, key, given));
          if (given && isPolyfill(key, given)) given = { ...given, value: firstAt(o, key) };
        } else if (
          o === Object.prototype ||
          (!isSetting && kept.has(o === globalThis ? (replaced.get(o).get(key) ?? 0) : isOriginal() && o))
        ) {
          // Reading a descriptor takes requests, and other code may never come.
          if (!overwritten) return changeLater(o, key, given, () => keepMember(o, key, given, isOfLibrary));
          // Other code may have replaced it too.
          const first = firstValues.get(o)?.get(key);
          const value = given && ownValue(given, "value");
          const isBack = !!first && (value === first || value === replaced.get(o).get(key));
          if (!isBack || ownValue(o, key) === first) return keepMember(o, key, given, isOfLibrary);
          given = { ...given, value: first };
        }
        if (!isOriginal()) additions.getOrInsert(o, new Set()).add(key);
        else if (!isSetting) nameAll();
        if (o === globalThis) endForwarder(Reflect.getOwnPropertyDescriptor(o, key)?.get, () => given?.value);
        if (old === undefined && o !== globalThis && !isStatic(o) && !firstMembers.get(o)?.has(key))
          firstMembers.getOrInsert(o, new Map()).set(key, Reflect.getOwnPropertyDescriptor(o, key));
        // Here, that accessor would read itself.
        const accessed = accessedMembers.get(given?.get);
        if (accessed?.o === o && accessed.key === key) given = firstMembers.get(o)?.get(key);
        // Static code has "self" as a value, and a store to that leaves it writable.
        if (
          o === globalThis &&
          old !== undefined &&
          Reflect.getOwnPropertyDescriptor(o, key)?.set &&
          given &&
          "value" in given
        )
          given = { writable: true, ...given };
        if (o === Error && key === "prepareStackTrace" && !Object.hasOwn(o, key)) defaultHook = undefined;
        // With other attributes, it would lose its native setter.
        if (o === Error && key === "prepareStackTrace" && given && "value" in given && given.writable !== false)
          if (OPERATIONS.changeAgain(o, key, given.value)) return;
        // What is put back in a twin is static code's version.
        if (isStatic(o) && isStatic(given?.value) && given.value === replaced.get(o).get(key))
          given = { ...given, value: firstValues.get(o).get(key) };
        let isMade = false;
        try {
          isMade = given ? Reflect.defineProperty(o, key, given) : Reflect.deleteProperty(o, key);
        } catch {
          // AOT has locked it, so only static code sees the change.
        }
        // To put back the original succeeds even then.
        if (key === "toJSON" && (!isMade || replacements.has(ownValue(o, key)))) replaceToJSON(ownValue(o, key), given);
        if (isMade) (overwritten ? missed : laterChanges).get(o)?.delete(key);
        else if (overwritten) keepMember(o, key, given, isOfLibrary);
        else changeLater(o, key, given, () => keepMember(o, key, given, isOfLibrary));
        if (o === globalThis && key === "fetch") mirrored[0].last.set(key, ownMember(o, key));
        // A program may go through ever new names.
        const isGone = !given && !isStatic(o) && additions.get(o)?.size > 256 && additions.get(o).delete(key);
        if (isGone && replaced.get(o).get(key) === undefined) replaced.get(o).delete(key);
        if (isGone) firstMembers.get(o)?.delete(key);
        forgetChange(o, key);
        // Static code asks for a variable that it lacks.
        if (isGone && overwritten && o === globalThis) binding.followGlobal(key, false);
      },
      /** The first worker that shares the variables replaces their object. */
      sharedEnvironment() {
        currentVariables = () => (isStatic(process.env) ? env : process.env);
        const forward =
          (_, trap) =>
          (_, ...args) =>
            Reflect[trap](currentVariables(), ...args.slice(0, trap === "get" ? 1 : 2));
        return new Proxy({}, new Proxy({}, { get: forward }));
      },
      environment(name, value) {
        value === undefined ? delete env[name] : (env[name] = value);
        forgetChange(env, name);
      },
      evaluate(scope, self, code, isSloppy, declares, outer, lexical) {
        expectTexts(code);
        if (declares && typeof code === "string" && /\bvar\b|\bfunction[\s*/]+[^\s*(]/.test(code))
          return evaluateDeclaring(scope, self, code, outer, lexical);
        evaluate ??= [
          `with (__scope) return function () { "use strict"; return eval(__code); }.apply(__self, __scope.arguments);`,
          `with (__scope) return eval(__code);`,
        ].map(body => new Function("__scope", "__self", "__code", body));
        if (isSloppy && typeof code === "string") keepVariables(scope, code);
        return evaluate[+isSloppy].call(self, scope, self, code);
      },
    });
  }

  /** Text cannot delete a real variable. */
  function keepVariables(scope, code) {
    if (!code.includes("delete")) return;
    const deletion = /\.?delete(?:[\s(]|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/.*\n)+([\w$\xaa-\u1fff\u3001-\ufefe]+)([.[]?)/g;
    for (let found; (found = deletion.exec(code));)
      if (found[0][0] !== "." && !found[2] && Object.hasOwn(scope, found[1]))
        Object.defineProperty(scope, found[1], { configurable: false });
  }
  /** The brackets that open there, if they get a value. */
  function patternAt(code, at) {
    const piece = /([{[])|([}\]])(\s*(?:=(?![=>])|of\b|in\b))?|"[^"\n]*"|'[^'\n]*'/g;
    piece.lastIndex = at;
    for (let found, depth = 0; (found = piece.exec(code));)
      if (!(depth += found[1] ? 1 : found[2] ? -1 : 0)) return found[3] ? code.slice(at, found.index + 1) : "";
    return code.slice(at);
  }
  /** The names that sloppy text may declare in its function, and for each whether it may be that of a function. */
  function declarationsIn(code) {
    const names = new Map();
    const piece = /\s+|(?:#!|\/\/).*|\/\*[^]*?\*\/|(["'])(.*?)\1(?!\s*(?:[`([.,?*+<=>%&|^-]|\/[^/*]))\s*;?/y;
    if (code.includes("use strict"))
      for (let found; (found = piece.exec(code));) if (found[2] === "use strict") return names;
    const start =
      /\bvar\b|\bfunction\b[\s*]*|,(?!\s*(?:(?:\[+|\{\s*"?\w+"?: *\[*)?[\d"'(-]|[\w$]+ *[:.([)\]]|[{[][^=]{200}))/g;
    const comment = /\s*(?:\/\/.*|\/\*[^]*?\*\/)/y;
    const target = /\s*(?:([A-Za-z_$\xaa-\u1fff\u3001-\ufefe][\w$\xaa-\u1fff\u3001-\ufefe]*)|[{[])/y;
    let unpacks;
    for (let found; (found = start.exec(code));) {
      let at = (comment.lastIndex = start.lastIndex);
      while (comment.test(code)) at = comment.lastIndex;
      target.lastIndex = at;
      const named = target.exec(code);
      if (named?.[1]) names.set(named[1], names.get(named[1]) || found[0][0] === "f");
      else if (named && (found[0] === "var" || (unpacks ??= /[}\]]\s*=[^=>]/.test(code))))
        for (const name of patternAt(code, at).match(/[\w$\xaa-\u1fff\u3001-\ufefe]+(?=\s*[,=}\]/])/g) ?? [])
          names.getOrInsert(name, false);
    }
    return names;
  }
  /** By the variables of the blocks around the call, whose names no `var` can have. */
  let declarers;
  let lastCode, lastNames;
  const STARTS_STRICT = /^(\s|\/\/.*\n|\/\*([^*]|\*(?!\/))*\*\/)*["']use strict["']/;
  /** What the text declares is a variable of one of those functions, and goes to the object above the scope. */
  function evaluateDeclaring(scope, self, code, outer, lexical) {
    if (code !== lastCode) ((lastNames = declarationsIn(code)), (lastCode = code));
    const [names, accessors, known, around] = [lastNames, new Map(), [], `,${outer},`];
    const front = { __proto__: null, eval: globalThis.eval, __code: code };
    let inside;
    function accessorOf(name) {
      try {
        if (/^(__(scope|self|code|keep)|arguments|eval|true|false|null|this|function|new|\d.*)$/.test(name)) return;
        const [get, set] = inside(`[() => ${name}, __self => ${name} = __self]`);
        if (get() !== globalThis[name] || !(name in globalThis)) return { get, set, configurable: true };
      } catch {}
    }
    // A function is stored past the scope.
    function passOn(name) {
      const own = accessors.getOrInsertComputed(name, accessorOf);
      if (own?.get() !== undefined) ((scope[name] = own.get()), own.set(undefined));
    }
    function passOnAtUse(name) {
      known.push(name);
      Object.defineProperty(front, name, {
        get: () => (passOn(name), scope[name]),
        set: value => (passOn(name), (scope[name] = value)),
      });
    }
    const declared = Object.getPrototypeOf(scope);
    function share(name, accessor) {
      Object.defineProperty(declared, name, accessor);
      if (name in globalThis) declared.__hides = true;
      if ((name in globalThis || !nested) && declared.__fixed.includes(`,${name},`))
        warnOfUnseen(`the variable ${name} that eval has declared`);
    }
    // The text may call the functions around it, which use these.
    const nested = code.includes("use strict") && STARTS_STRICT.test(code) ? "" : declared.__nested;
    const early = [...names.keys()].filter(name => nested.includes(`,${name},`));
    const taken = [];
    for (const [name, isFunction] of names)
      if (around.includes(`,${name},`)) name in scope && taken.push(name);
      else if (isFunction && name in scope) passOnAtUse(name);
    /** The declarations are made before the first statement runs. They hide those of the functions around. */
    function begin() {
      for (const name of taken) {
        if (!accessors.getOrInsertComputed(name, accessorOf)) continue;
        Object.getPrototypeOf(scope).__hides = delete scope[name];
        if (names.get(name) && name in scope) passOnAtUse(name);
      }
      for (const name of early) {
        const accessor = !(name in scope) && accessors.getOrInsertComputed(name, accessorOf);
        if (accessor) (share(name, accessor), shared.push(name), Object.defineProperty(front, name, accessor));
      }
      keepVariables(scope, code);
    }
    const shared = [];
    if (!taken.length && early.every(name => name in scope)) begin();
    else ((front.__keep = begin), (front.__code = "var __keep = __keep();" + code.replace(/^(#!|[ \t]*-->)/, "//")));
    const run = (declarers ??= new Map()).getOrInsertComputed(lexical, () => {
      const block = `${lexical && `let ${lexical};`} with (__scope) with (__self) return eval(__code);`;
      return new Function("__scope", "__self", "__keep", `__keep((__code, __self) => eval(__code)); { ${block} }`);
    });
    try {
      return run.call(self, scope, front, f => (inside = f));
    } finally {
      // Only these change the variables while it runs.
      if (accessors.size && /\b(eval|delete)\b/.test(code)) accessors.clear();
      for (const [name, isFunction] of names) {
        if (shared.includes(name)) continue;
        const isNew = !known.includes(name) && !(name in scope);
        const accessor = (isNew || isFunction) && accessors.getOrInsertComputed(name, accessorOf);
        if (accessor) isNew ? share(name, accessor) : passOn(name);
      }
    }
  }

  /** Object.assign would touch several pages of the engine that nothing else needs. */
  function addOperations(...tables) {
    for (const table of tables) for (const name of Object.keys(table)) OPERATIONS[name] = table[name];
  }
  function serve(name, ...values) {
    if (isTracing) trace(name, values);
    return OPERATIONS[name](...values);
  }
  function answer(name, ...values) {
    if (isTracing) trace(name, values);
    try {
      const reply = QUESTIONS[name](...values);
      // That arrives as the string of its words.
      return typeof reply === "bigint" && (name === "arithmetic on a BigInt" || name === "converting to a BigInt")
        ? reply
        : `${reply}`;
    } catch (error) {
      throw `${error.name}${Object.hasOwn(error, "code") ? "!" : ""} ${error.code ?? ""} ${error.message}`;
    }
  }
  const enqueue = queueMicrotask;
  // The first read of this one has an effect on the order of ticks.
  let originalNextTick, startsInJob;
  let hasTicked = false;
  function nextTick(f) {
    // The first call needs more stack than a request has, and would not work again if it ran out.
    if (!hasTicked && binding.isDeep()) return enqueue(() => nextTick(f));
    (OPERATIONS.prepareTicks(), originalNextTick(f), (hasTicked = true));
  }
  let earlyJobs = 0;
  const runJob = () => void (earlyJobs = earlyJobs ? earlyJobs - 1 : request(Op.JOB) + earlyJobs);
  const runTick = () => void (request(Op.TICK, binding.isLastTick()) && binding.finishJobs());
  let checksRejections = false;
  const reportRejections = () => ((checksRejections = false), request(Op.REJECTIONS));
  function owe(ticks, hasRejections) {
    while (ticks--) (nextTick(runTick), hasTicked && binding.markTick());
    // A tick that a microtask asks for comes after all other microtasks.
    if (hasRejections && !checksRejections && (checksRejections = true)) enqueue(() => nextTick(reportRejections));
  }
  // A proxy finds its traps faster in an object whose layout AOT has not chosen.
  const traps = Object.defineProperties(structuredClone({}), Object.getOwnPropertyDescriptors(Wrapper.prototype));
  // No lookup is cached that gets as far as the guard, where the traps move. So these have other names too, and fields have defaults.
  [traps.getPrototypeOf, traps.getOwnPropertyDescriptor] = [traps.parent, traps.describe];
  traps.isClosure = traps.closed = traps.shell = traps.trace = undefined;
  if (!isTracing) [traps.apply, traps.applySlowly] = [binding.apply, traps.apply];
  // prettier-ignore
  binding.connect(serve, answer, open ? lend : copy, builtinAt, symbolOf, keyOfSymbol, convertBigInt, newTarget, owe, follow,
    likenessOf, wholeOf, readerOf, optionOf, isOrdinary, isNamespace, reclaim, giveBack, handBack, expectRealms, identify, expectModuleText, followModule, poll, request, tellChange, () => onDisposal?.(), traps, copyIds, times, adapted, SPECIAL, INHERITED, Object.keys(Walk).map(name => [][name]),
    DATE_METHODS, SERIALIZERS, replacements, adopt, nativeHooks, refuseLength, rejectFollower, OPERATIONS.moveTimer, OPERATIONS.noteInstance, giveProperty, closeOriginal, OPERATIONS, USUAL_CLASSES, runJob, 3 << 19, isTracing);
  binding.watchSources(copyIds, originals, times, decorations);
  if (open) binding.observe(observer);
  if (open && units.length) (binding.expectCode(false), followAll());
  /** What the entry awaits. */
  let topLevel;
  OPERATIONS.endTopLevel = () => topLevel?.resolve();
  OPERATIONS.failTopLevel = error => (topLevel ??= newResolvers()).reject(error);
  const promiseOfEntry = isWaiting => (isWaiting ? (topLevel ??= newResolvers()) : topLevel)?.promise;
  OPERATIONS.isInPreload = () => isInPreload;
  /** A preload may have changed them before "process.env" was the program's, or have kept that object. */
  OPERATIONS.copyVariables = copy => {
    for (const name of new Set([...Object.keys(copy), ...Object.getOwnPropertyNames(env)]))
      if (!Object.hasOwn(env, name)) delete copy[name];
      else if (env[name] !== copy[name]) env[name] === undefined ? delete copy[name] : (copy[name] = env[name]);
  };
  const isWaiting = binding.run();
  if (!isInPreload) return promiseOfEntry(isWaiting);
  /** Nothing leads to followModule for this module. */
  function followSync(module, key) {
    module[key] = new Proxy(module[key], {
      apply(f, self, args) {
        Reflect.apply(f, self, args);
        if (isInPreload) request(Op.IMPORTED, process, "*", undefined, " ");
      },
    });
    binding.forgetChange(module, key);
  }
  if (open) followSync(require("node:module"), "syncBuiltinESMExports");
  /** A hook such as require-in-the-middle only changes a module once that is loaded, which static code does without the engine. */
  function showModules() {
    const hook = process.getBuiltinModule;
    if (hook === getBuiltinModule || typeof hook !== "function") return;
    getBuiltinModule = hook;
    const names = ` ${[...roots.keys(), staticModules].join(" ")} `;
    // A module that a string names is compiled into the executable.
    for (const name of new Set(names.match(/(?<= (node:)?)(diagnostics_channel|dns|net|tls|http[s2]?)(?= )/g)))
      try {
        hook(name);
      } catch {
        // The program may never load it.
      }
  }
  // The program waits in $startWithEngine or endModules.
  binding.holdEntry(() => {
    isInPreload = false;
    if (open) (nameAll(), showModules(), unlessThrown(Op.IMPORTED, process, "", undefined, " "));
    tellsOfPreloads = false;
    if (startsInJob !== undefined) OPERATIONS.prepareTicks(startsInJob);
    return promiseOfEntry(binding.resume());
  });
}
