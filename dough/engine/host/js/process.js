"use strict";
const errors = require("internal/errors");
const { defer } = binding;
const named = (name, f) => Object.defineProperty(f, "name", { __proto__: null, value: name });
const badType = message => errors.maker("ERR_INVALID_ARG_TYPE", TypeError, message)();

// -- events --

let ipc;
let stateOf;

class Emitter {
  #state = { owner: this, all: new Map(), most: 10 };

  static {
    stateOf = o => (#state in o ? o.#state : undefined);
  }
}

function EventEmitter() {
  return Object.setPrototypeOf(new Emitter(), new.target === undefined ? proto : Object.getPrototypeOf(this));
}

/** Any object will do. It gets an emitter to keep its listeners. */
function stateFor(self, method) {
  if (self === p) return own;
  if (Object(self) !== self) throw errors.maker("ERR_INVALID_THIS", TypeError, `Can only call EventEmitter.${method} on instances of EventEmitter`)();
  let known = stateOf(self);
  if (known === undefined) {
    const { _events: held } = self;
    known = held === p ? own : Object(held) === held ? stateOf(held) : undefined;
  }
  if (known !== undefined) return known;
  const made = EventEmitter();
  Object.defineProperty(self, "_events", { __proto__: null, value: made, writable: true, enumerable: true, configurable: true });
  return Object.assign(stateOf(made), { owner: self });
}

function need(count, given) {
  if (given < count) throw errors.ERR_MISSING_ARGS.plain();
}

const keyOf = name => (typeof name === "string" || typeof name === "symbol" ? name : `${name}`);
const NOBODY = Object.freeze([]);

function expectListener(listener, method) {
  if (listener != null && Object(listener) !== listener) throw badType(`Argument 2 ('listener') to EventEmitter.${method} must be an object`);
}

function change(state, key, list, isAdded) {
  if (list.length > 0) state.all.set(key, list);
  else state.all.delete(key);
  if (state === own) listenersChanged(key, isAdded);
}

function without(list, entry) {
  const at = list.indexOf(entry);
  return at < 0 ? list : list.toSpliced(at, 1);
}

/** What a listener throws goes to who listens for errors, or else it has not been caught. */
function fire(state, key, args) {
  const list = state.all.get(key), self = state.owner;
  if (list === undefined) {
    if (key === "error" && args.length > 0 && self !== undefined) binding.reportError(args[0]);
    return false;
  }
  let hasFired = false;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (entry.isOnce) change(state, key, without(state.all.get(key) ?? NOBODY, entry), false);
    if (typeof entry.listener !== "function") continue;
    hasFired = true;
    try {
      entry.listener.apply(self, args);
    } catch (e) {
      if (key !== "error" && state.all.has("error")) fire(state, "error", [e]);
      else binding.reportThrown(binding.letFly(e));
    }
  }
  return hasFired;
}

function add(self, method, given, name, listener, isOnce, isFirst) {
  const state = stateFor(self, method);
  need(2, given);
  const key = keyOf(name);
  if (state.all.has("newListener")) fire(state, "newListener", [name, listener]);
  expectListener(listener, "addListener");
  const list = state.all.get(key), entry = { listener, isOnce };
  if (listener != null) change(state, key, list === undefined ? [entry] : list.toSpliced(isFirst ? 0 : list.length, 0, entry), true);
  return (state.owner = self);
}

function remove(self, given, name, listener) {
  const state = stateFor(self, "removeListener");
  need(1, given);
  const key = keyOf(name);
  if (given < 2) return state.all.has(key) && change(state, key, NOBODY, false), self;
  expectListener(listener, "removeListener");
  const list = state.all.get(key) ?? NOBODY;
  let at = list.length - 1;
  while (at >= 0 && list[at].listener !== listener) at--;
  if (at >= 0) change(state, key, list.length === 1 ? NOBODY : list.toSpliced(at, 1), false);
  return (state.owner = self);
}

function listenersOf(self, given, name) {
  const state = stateFor(self, "listeners");
  need(1, given);
  return state.all.get(keyOf(name)) ?? NOBODY;
}

const proto = {
  constructor: EventEmitter,
  addListener(name, listener) {
    return add(this, "addListener", arguments.length, name, listener, false, false);
  },
  on(name, listener) {
    return add(this, "addListener", arguments.length, name, listener, false, false);
  },
  once(name, listener) {
    return add(this, "once", arguments.length, name, listener, true, false);
  },
  prependListener(name, listener) {
    return add(this, "prependListener", arguments.length, name, listener, false, true);
  },
  prependOnceListener(name, listener) {
    return add(this, "prependOnceListener", arguments.length, name, listener, true, true);
  },
  removeListener(name, listener) {
    return remove(this, arguments.length, name, listener);
  },
  off(name, listener) {
    return remove(this, arguments.length, name, listener);
  },
  removeAllListeners(name) {
    const state = stateFor(this, "removeAllListeners");
    for (const key of arguments.length === 0 ? [...state.all.keys()] : [keyOf(name)]) if (state.all.has(key)) change(state, key, [], false);
    state.owner = arguments.length === 0 ? undefined : this;
    return this;
  },
  emit(name, ...args) {
    const state = stateFor(this, "emit");
    need(1, arguments.length);
    const key = keyOf(name);
    return (key === "error" || state.all.has(key)) && fire(state, key, args);
  },
  eventNames() {
    return [...stateFor(this, "eventNames").all.keys()];
  },
  listenerCount(name) {
    return listenersOf(this, arguments.length, name).length;
  },
  listeners(name) {
    return listenersOf(this, arguments.length, name).map(entry => entry.listener);
  },
  rawListeners(name) {
    return listenersOf(this, arguments.length, name).map(entry => entry.listener);
  },
  setMaxListeners(most) {
    const state = stateFor(this, "setMaxListeners");
    if (arguments.length === 0) return;
    if (typeof most !== "number") throw new TypeError("The maxListeners argument must be a number");
    state.most = most >>> 0;
  },
  getMaxListeners() {
    return stateFor(this, "getMaxListeners").most;
  },
};
Object.defineProperties(proto, { constructor: { __proto__: null, enumerable: false }, [Symbol.toStringTag]: { __proto__: null, value: "EventEmitter", configurable: true } });
EventEmitter.defaultMaxListeners = 10;
Object.defineProperty(EventEmitter, "prototype", { __proto__: null, value: proto, writable: false, configurable: false });

const p = (module.exports = binding.newDeferring(proto));
binding.tickFor(p);
const own = { owner: p, all: new Map(), most: 10 };
const emit = (name, ...args) => fire(own, name, args);
const isHeard = name => own.all.has(name);

const watched = new Set();
const deliver = number => {
  for (const name of [...watched]) if (require("constants")[binding.privateName("groups")].signals[name] === number) emit(name, name, number);
};

function listenersChanged(name, isAdded) {
  if (name === "message" || name === "disconnect") return ipc?.listenersChanged(isAdded);
  if (name === "memoryPressure" && (own.all.get(name)?.length ?? 0) === Number(isAdded))
    binding.watchPressure(isAdded ? level => emit(name, level) : undefined);
  if (typeof name !== "string" || !name.startsWith("SIG")) return;
  const { signals } = require("constants")[binding.privateName("groups")];
  if (!Object.hasOwn(signals, name) || isHeard(name) === watched.has(name)) return;
  if (isHeard(name)) watched.add(name);
  else watched.delete(name);
  binding.watchSignal(signals[name], watched.has(name) || [...watched].some(other => signals[other] === signals[name]), deliver);
}

// -- the environment --

function valuesOf(name) {
  const all = binding.execArgv;
  return all.flatMap((arg, i) => (arg === name ? [all[i + 1] ?? ""] : arg.startsWith(name + "=") ? [arg.slice(name.length + 1)] : []));
}
const isGiven = name => binding.execArgv.includes(name);
/** Those of the process hold for all threads, whatever a worker has been given. */
function shownFlags() {
  const all = binding.ownFlags ?? binding.execArgv, end = all.indexOf("--unseen");
  return all.slice(0, end < 0 ? all.length : end);
}
binding.shownFlags = shownFlags;

/** All threads that share it have a copy, which they compare with what is in `memory`: a lock, a version, a length and JSON. */
function sharedWith(memory, env, traps) {
  const head = new Int32Array(memory, 0, 3);
  let seen = -1;
  const locked = todo => binding.atOnce(() => inTurn(todo));
  function inTurn(todo) {
    while (Atomics.exchange(head, 0, 1) !== 0);
    try {
      if (head[1] !== seen) {
        for (const key of Object.keys(env)) delete env[key];
        Object.assign(env, JSON.parse(Buffer.from(memory, 12, head[2]).toString()));
      }
      todo?.();
    } finally {
      seen = head[1];
      Atomics.store(head, 0, 0);
    }
  }
  const reads = trap => (...args) => (Atomics.load(head, 1) === seen || locked(), trap(...args));
  // As the program finds it
  const has = (to, key) => to !== null && (Object.hasOwn(to, key) || has(Object.getPrototypeOf(to), key));
  const writes = trap => (...args) => {
    let result;
    locked(() => {
      result = trap(...args);
      const text = Buffer.from(JSON.stringify(env));
      if (memory.byteLength < 12 + text.length) memory.grow(12 + text.length);
      head[2] = text.copy(new Uint8Array(memory), 12);
      head[1]++;
    });
    return result;
  };
  const all = Object.fromEntries(["get", "has", "ownKeys", "getOwnPropertyDescriptor"].map(name => [name, reads(name === "has" ? has : Reflect[name])]));
  for (const name of Object.keys(traps)) all[name] = writes(traps[name]);
  return all;
}

function newEnvironment() {
  if (!binding.sharedEnvironment) return binding.guardEnvironment(binding.environment());
  const env = {};
  const store = (to, key, value) => ((to[key] = value), key === "TZ" && binding.isMainThread && binding.setLocalZone(value), true);
  const traps = sharedWith(binding.sharedEnvironment, env, { store, deleteProperty: Reflect.deleteProperty });
  const set = (to, key, value, receiver = p.env) =>
    receiver === p.env ? traps.store(to, `${key}`, `${value}`) : Reflect.set({}, key, value, receiver);
  function defineProperty(to, key, given) {
    const d = { __proto__: null, ...given };
    if ("get" in d || "set" in d)
      throw errors.ERR_INVALID_OBJECT_DEFINE_PROPERTY("'process.env' does not accept an accessor(getter/setter) descriptor");
    if ("value" in d && d.configurable && d.writable && d.enumerable) return set(to, key, d.value);
    if (!("value" in d) && key in to) return true;
    throw errors.ERR_INVALID_OBJECT_DEFINE_PROPERTY("'process.env' only accepts a configurable, writable, and enumerable data descriptor");
  }
  return new Proxy(env, { __proto__: null, ...traps, set, defineProperty });
}
let environment;
/** Whatever has been put in the place of `process.env` */
binding.ownEnvironment = () => (environment ??= newEnvironment());
binding.shareEnvironment = () => {
  if (binding.sharedEnvironment) return binding.sharedEnvironment;
  const text = Buffer.from(JSON.stringify(p.env));
  const memory = (binding.sharedEnvironment = new SharedArrayBuffer(12 + text.length, { maxByteLength: 1 << 26 }));
  new Int32Array(memory, 0, 3)[2] = text.copy(new Uint8Array(memory), 12);
  p.env = environment = newEnvironment();
  binding.replaceInTable(require("bun"), "env", environment);
  return memory;
};

// -- the end --

let exitCode = binding.kept("exitCode") ?? 0;
let showsExitCode = false;
let isExiting = false;
let captured = null;
let isHandling = false;
let endsOnFailure = false;

function setExitCode(code) {
  if (code == null) return;
  if (typeof code === "string" && code !== "" && !Number.isNaN(+code)) code = +code;
  exitCode = (Number.isSafeInteger(code) ? code : errors.expectInteger(code, "code")) % 256 & 255;
  showsExitCode = true;
  binding.keep("exitCode", exitCode);
  binding.onCode?.(exitCode);
}

binding.codeSoFar = () => exitCode;

/** What it throws comes in a list. */
function runLastWish() {
  try {
    binding.whenProcessExits?.();
    return [];
  } catch (e) {
    return [e];
  }
}

function sayGoodbye() {
  showsExitCode ||= exitCode > 0;
  if (isExiting) return;
  isExiting = true;
  const thrown = runLastWish();
  Object.defineProperty(p, "_exiting", { __proto__: null, value: true, writable: true, enumerable: true, configurable: true });
  emit("exit", exitCode);
  thrown.forEach(binding.reportError);
}

function end(code, isAbrupt = false) {
  exitCode = code;
  sayGoodbye();
  binding.exit(exitCode, isAbrupt);
}

function handle(thrown, origin) {
  let isIntact = true;
  try {
    isIntact = typeof p._fatalException === "function";
  } catch {}
  if (!isIntact) end(6);
  emit("uncaughtExceptionMonitor", thrown, origin);
  if (captured === null) return isHeard("uncaughtException") && (emit("uncaughtException", thrown, origin), true);
  try {
    captured(thrown, origin);
  } catch (e) {
    binding.printThrown(binding.letFly(e));
    end(1);
  }
  return true;
}

binding.onUncaught = (thrown, origin) => {
  const isMain = binding.parentLine === undefined;
  if (!isMain && binding.isInTests) return false;
  if (isHandling && isMain) binding.printThrown(thrown), end(7, true);
  if (isHandling) return (exitCode = 1), false;
  isHandling = true;
  let isHandled = false;
  try {
    isHandled = handle(thrown, origin);
  } finally {
    isHandling = false;
  }
  if (isHandled) return true;
  if (endsOnFailure && isMain) binding.printThrown(thrown), end(1, true);
  exitCode = 1;
  return false;
};

binding.forgetFailure = () => void (exitCode = 0);

binding.onBeforeExit = isWatching => {
  endsOnFailure = !isWatching && !binding.isDeferred(globalThis, "process");
  const isFired = isHeard("beforeExit");
  emit("beforeExit", exitCode);
  return isFired;
};

binding.sayGoodbye = code => ((exitCode = code), sayGoodbye());

binding.onUnsettled = () => void (exitCode ||= 13);

binding.onExit = (code, insists) => {
  endsOnFailure ||= insists || code === 0;
  if (insists) sayGoodbye();
  else end(code === 0 ? exitCode : code);
};

// -- warnings and rejections --

const hidden = value => ({ __proto__: null, value, writable: true, configurable: true });
const internals = () => require("internal/bun/process-internals");
let ofSystem, ofMachine;
const system = () => (ofSystem ??= require("internal/process-system"));
const machine = () => (ofMachine ??= require("internal/os"));

function raise(warning) {
  throw warning;
}

function issue(warning) {
  const isDeprecation = warning.name === "DeprecationWarning";
  if ((isDeprecation && p.noDeprecation) || p._exiting) return;
  if (isDeprecation && p.throwDeprecation) binding.nextTick(raise, warning);
  else binding.nextTick(emit, "warning", warning);
}

function warn(warning, type, code) {
  let detail;
  if (type === "DeprecationWarning" && p.noDeprecation) return;
  if (Object(type) === type && !Array.isArray(type)) {
    type.ctor;
    ({ code, detail, type } = type);
    type ||= "Warning";
  }
  if (type === undefined) type = "Warning";
  errors.expectString(type, "type");
  if (typeof code === "function") code = undefined;
  if (code !== undefined) errors.expectString(code, "code");
  if (typeof warning === "string") {
    warning = Object.defineProperty(new Error(warning || "Warning"), "name", hidden(type));
    Error.captureStackTrace(warning, warn);
  } else if (!Error.isError(warning) || warning instanceof DOMException) {
    throw errors.ERR_INVALID_ARG_TYPE("warning", "of type string or Error", warning);
  }
  if (code !== undefined) Object.defineProperty(warning, "code", hidden(code));
  if (typeof detail === "string") Object.defineProperty(warning, "detail", hidden(detail));
  issue(warning);
}

let printer;

function onWarning(warning) {
  const file = valuesOf("--redirect-warnings").at(-1) ?? (binding.variableAtFirst("NODE_REDIRECT_WARNINGS") || undefined);
  (printer ??= internals().createOnWarning(p, file, valuesOf("--disable-warning"), system().writeWarning))(warning);
}

const ORIGIN =
  "This error originated either by throwing inside of an async function without a catch block, " +
  "or by rejecting a promise which was not handled with .catch().";
const isErrorLike = v => Object(v) === v && Object.hasOwn(v, "stack");
const harmlessText = v => (Object(v) === v ? "[object Object]" : String(v));

function asUncaught(reason) {
  try {
    if (isErrorLike(reason)) return reason;
  } catch {
    return reason;
  }
  const message = `${ORIGIN} The promise rejected with the reason "${harmlessText(reason)}".`;
  const e = errors.maker("ERR_UNHANDLED_REJECTION", Error, message)();
  Object.getPrototypeOf(e).name = "UnhandledPromiseRejection";
  return e;
}

function warnAbout(reason) {
  const advice = "To terminate the bun process on unhandled promise rejection, use the CLI flag `--unhandled-rejections=strict`.";
  const warning = new Error(`Unhandled promise rejection. ${ORIGIN} ${advice}`);
  Object.defineProperty(warning, "name", hidden("UnhandledPromiseRejectionWarning"));
  let text = harmlessText(reason);
  try {
    if (isErrorLike(reason)) warning.stack = text = reason.stack;
  } catch {}
  try {
    warn(text, warning.name);
  } catch {}
  issue(warning);
}

const modeOfRejections = () => valuesOf("--unhandled-rejections").at(-1) ?? "bun";

binding.onUnhandled = (reason, promise) => {
  if (binding.parentLine !== undefined && binding.isInTests) return false;
  const mode = modeOfRejections();
  if (mode === "strict") binding.reportRejection(asUncaught(reason));
  const isHandled = isHeard("unhandledRejection");
  emit("unhandledRejection", reason, promise);
  if (mode === "warn" || (!isHandled && (mode === "strict" || mode === "warn-with-error-code"))) warnAbout(reason);
  if (!isHandled && mode === "warn-with-error-code") exitCode = 1;
  const isLeft = !isHandled && (mode === "bun" || (mode === "throw" && captured === null && !isHeard("uncaughtException")));
  if (!isHandled && mode === "throw") binding.reportRejection(asUncaught(reason));
  if (mode !== "bun") binding.drainTicksAndJobs();
  return !isLeft;
};

binding.onHandled = promise =>
  binding.soon(() => {
    if (modeOfRejections() !== "bun") warn("Promise rejection was handled asynchronously", "PromiseRejectionHandledWarning");
    emit("rejectionHandled", promise);
  });

// -- the object --

function refer(to, symbol, name) {
  if (to == null) return;
  const f = to[Symbol.for(symbol)] || to[name];
  if (typeof f === "function") Reflect.apply(f, to, []);
}

const shadow = (self, name, value) => void Object.defineProperty(self, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
const VERSION = "26.12.1";

/** A getter without a setter is for what is made when it is first used. */
const table = {
  get _eval() {
    return binding.evaluated;
  },
  set _eval(code) {},
  _getActiveHandles: () => [],
  _getActiveRequests: () => [],
  _kill(pid, signal) {
    if (arguments.length < 2) throw new Error("Not enough arguments");
    return system().reallyKill(pid | 0, signal | 0, watched);
  },
  _linkedBinding() {},
  _preload_modules: [],
  get _rawDebug() {
    return named("", internals().rawDebug);
  },
  _tickCallback() {},
  abort: _ => binding.abort(),
  get allowedNodeEnvironmentFlags() {
    return internals().buildAllowedNodeEnvironmentFlags();
  },
  get loadEnvFile() {
    return named("", internals().loadEnvFile);
  },
  get finalization() {
    return internals().createProcessFinalization(p);
  },
  arch: binding.arch,
  get argv() {
    return binding.argv.slice();
  },
  get argv0() {
    return system().argv0();
  },
  assert(ok) {
    if (!ok) throw errors.ERR_ASSERTION(arguments[1] || "assertion error");
  },
  availableMemory: () => machine().freemem(),
  binding(name) {
    if (isGiven("--pending-deprecation") && !binding.isCalledByHost()) system().deprecateBinding(warn);
    return system().bindingNamed(`${name}`);
  },
  browser: false,
  channel: undefined,
  chdir(directory) {
    return system().chdir(directory);
  },
  get config() {
    return system().config();
  },
  get connected() {
    return false;
  },
  set connected(yes) {},
  constrainedMemory: () => machine().allowedMemory(),
  cpuUsage: since => system().timeUsed(false, since),
  threadCpuUsage: since => system().timeUsed(true, since),
  cwd: _ => binding.existingCwd(),
  get debugPort() {
    return binding.kept("debugPort") ?? 9229;
  },
  set debugPort(port) {
    port = Number.isFinite(+port) ? +port : 0;
    const wrong = "process.debugPort must be 0 or in range 1024 to 65535";
    if ((port !== 0 && port < 1024) || port > 65535) throw Object.assign(new RangeError(wrong), { code: "ERR_OUT_OF_RANGE" });
    binding.keep("debugPort", Math.floor(port));
  },
  disconnect: undefined,
  dlopen(module) {
    return system().dlopen(arguments);
  },
  emitWarning(warning) {
    warn(warning, arguments[1], arguments[2]);
  },
  get env() {
    return binding.ownEnvironment();
  },
  get execArgv() {
    return shownFlags();
  },
  get execPath() {
    return binding.isStandalone ? (binding.programFile()?.[0] ?? binding.readlink("/proc/self/exe")) : binding.argv[0];
  },
  execve: (execPath, args, env) => system().execve(execPath, args, env, warn),
  exit(code) {
    if (binding.isOnStage()) throw new Error("The rehearsal goes on");
    setExitCode(code);
    sayGoodbye();
    const { reallyExit } = p;
    if (typeof reallyExit !== "function") throw new TypeError("process.reallyExit is not a function");
    Reflect.apply(reallyExit, p, [exitCode]);
  },
  get exitCode() {
    return this === p && showsExitCode ? exitCode : undefined;
  },
  set exitCode(code) {
    if (this === p) setExitCode(code);
  },
  _fatalException(thrown) {
    return handle(thrown, arguments[1] ? "unhandledRejection" : "uncaughtException");
  },
  get features() {
    return system().features();
  },
  getActiveResourcesInfo: () => [],
  getBuiltinModule(name) {
    errors.expectString(name, "moduleName");
    return binding.builtinCalled(name);
  },
  hasUncaughtExceptionCaptureCallback: () => captured !== null,
  hrtime() {
    return system().hrtime(arguments[0]);
  },
  isBun: true,
  kill: (pid, signal) => system().kill(pid, signal),
  get mainModule() {
    return binding.mainModule();
  },
  get memoryUsage() {
    return system().memoryUsage;
  },
  moduleLoadList: [],
  get nextTick() {
    return binding.whenAskedFor(binding.openQueueOfTicks), binding.nextTick;
  },
  openStdin: () => system().openStdin(),
  get pid() {
    return binding.pid();
  },
  platform: "linux",
  get ppid() {
    return binding.ppid();
  },
  set ppid(value) {
    shadow(this, "ppid", value);
  },
  reallyExit(code) {
    exitCode = Number.isInteger(code) ? code & 255 : 0;
    if (!isExiting) (isExiting = true), runLastWish().forEach(binding.reportError);
    binding.exit(exitCode, true);
  },
  ref: to => refer(to, "nodejs.ref", "ref"),
  get release() {
    return {
      name: "node",
      sourceUrl: `https://github.com/oven-sh/bun/releases/download/bun-v${Bun.version}/bun-linux-${binding.arch === "x64" ? "x64" : "aarch64"}.zip`,
      headersUrl: `https://nodejs.org/download/release/v${VERSION}/node-v${VERSION}-headers.tar.gz`,
    };
  },
  get report() {
    return system().report(captured !== null);
  },
  resourceUsage: () => system().resourceUsage(),
  get revision() {
    return Bun.revision;
  },
  send: undefined,
  setSourceMapsEnabled(yes) {
    errors.expectBoolean(yes, "enabled");
    binding.sourceMapsEnabled = yes;
  },
  setUncaughtExceptionCaptureCallback(f) {
    if (f !== null && typeof f !== "function") throw errors.ERR_INVALID_ARG_TYPE("fn", "of type function or null", f);
    if (f !== null && captured !== null) throw errors.ERR_UNCAUGHT_EXCEPTION_CAPTURE_ALREADY_SET();
    captured = f;
  },
  get stderr() {
    return require("internal/stdio").stream(2, p);
  },
  get stdin() {
    return require("internal/stdio").stream(0, p);
  },
  get stdout() {
    return require("internal/stdio").stream(1, p);
  },
  get title() {
    return binding.kept("title") ?? valuesOf("--title").at(-1) ?? system().argv0();
  },
  set title(text) {
    if (typeof text === "string") binding.keep("title", text);
  },
  umask: mask => system().umask(mask),
  unref: to => refer(to, "nodejs.unref", "unref"),
  uptime: _ => binding.now() / 1000,
  version: "v" + VERSION,
  get versions() {
    return system().versions(VERSION);
  },
  getegid: binding.getegid,
  geteuid: binding.geteuid,
  getgid: binding.getgid,
  getgroups: binding.getgroups,
  getuid: binding.getuid,
  setegid: id => system().become("setegid", id),
  seteuid: id => system().become("seteuid", id),
  setgid: id => system().become("setgid", id),
  setgroups: groups => system().setgroups(groups),
  initgroups: (user, extraGroup) => system().initgroups(user, extraGroup),
  setuid: id => system().become("setuid", id),
  _exiting: false,
  _debugEnd() {},
  _debugProcess() {},
  _startProfilerIdleNotifier() {},
  _stopProfilerIdleNotifier() {},
  [Symbol.toStringTag]: "process",
};
for (const key of Reflect.ownKeys(table)) {
  const d = { __proto__: null, ...Object.getOwnPropertyDescriptor(table, key) };
  if (d.get !== undefined && d.set === undefined) defer(p, key, d.get);
  else Object.defineProperty(p, key, d);
}
Object.defineProperty(p, "exitCode", { __proto__: null, configurable: false });
binding.haveManyMainModules = () =>
  void Object.defineProperty(p, "mainModule", { __proto__: null, get: binding.mainModule, set: m => shadow(p, "mainModule", m), enumerable: true, configurable: true });
if (binding.isInTests) binding.haveManyMainModules();
binding.hastenClocks(p);
p.hrtime.bigint = binding.bigint;

binding.emitOnProcess = emit;
binding.listenersOnProcess = name => own.all.get(name)?.length ?? 0;
binding.onWarning = warn;

/** A worker learns them late. */
const ODD_VALUE =
  "Assigning any value other than a string, number, or boolean to a process.env property is deprecated. " +
  "Please make sure to convert the value to a string before setting process.env with it.";

binding.applyFlags = () => {
  for (const [flag, name] of [
    ["--trace-warnings", "traceProcessWarnings"],
    ["--trace-deprecation", "traceDeprecation"],
    ["--throw-deprecation", "throwDeprecation"],
    ["--no-deprecation", "noDeprecation"],
    ["--pending-deprecation", "pendingDeprecation"],
    ["--no-warnings", "noProcessWarnings"],
  ]) {
    if (isGiven(flag)) Object.defineProperty(p, name, { __proto__: null, value: true, writable: false, enumerable: true, configurable: true });
  }
  if (isGiven("--pending-deprecation") || binding.getenv("NODE_PENDING_DEPRECATION") === "1")
    binding.whenOddValueIsStored(() => warn(ODD_VALUE, "DeprecationWarning", "DEP0104"));
  if (isGiven("--no-warnings") || binding.getenv("NODE_NO_WARNINGS") === "1") p.off("warning", onWarning);
};
p.on("warning", onWarning);

binding.onCommand = () => {
  if (!binding.isDeferred(p, "execArgv")) p.execArgv = shownFlags();
  binding.applyFlags();
  if (binding.parentLine !== undefined || !binding.getenv("NODE_CHANNEL_FD")) return;
  const [fd, mode] = [binding.getenv("NODE_CHANNEL_FD"), binding.getenv("NODE_CHANNEL_SERIALIZATION_MODE")];
  const isUnread = "NODE_CHANNEL_FD" in p.env;
  delete p.env.NODE_CHANNEL_FD;
  delete p.env.NODE_CHANNEL_SERIALIZATION_MODE;
  if (/^\d+$/.test(fd)) (ipc = require("internal/ipc")).install(p, +fd, mode, p.env.NODE_UNIQUE_ID !== undefined);
  else if (isUnread) console.warn(`warn: Failed to parse IPC channel number '${fd}'`);
};
if (!binding.awaitsCommand) binding.onCommand();
