"use strict";
// Worker, and what it is like to be one.
const errors = require("internal/errors");
const web = require("internal/web");
const messages = require("internal/messages");
const { dispatch, send, take } = messages;
const { dispatchAt, shut } = binding.events();
const [MESSAGE, OPEN, FAILURE, EXIT, QUESTION, ANSWER, UNBORN, PROCESS, BREAK, CODE] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const NOT_IN_WORKERS = "_debugEnd _debugProcess _startProfilerIdleNotifier _stopProfilerIdleNotifier";
binding.whenAskedFor(binding.hangBell);
const NO_STRINGS = "--disallow-code-generation-from-strings";
const SHARE_ENV = Symbol.for("nodejs.worker_threads.SHARE_ENV");

const thread = (exports.thread = { id: 0, name: "", data: null, isNode: false, environmentData: new Map(), whenLoaded: [] });

function pathOf(specifier) {
  if (!specifier.startsWith("file://")) return specifier;
  try {
    return require("url").fileURLToPath(specifier);
  } catch {
    throw new TypeError(`Invalid file URL: "${specifier}"`);
  }
}

let refusal;

const isText = path => /^(blob|data):/.test(path);
const isForResolver = path => binding.hasTranslated && (!isText(path) || binding.isCompiled()) && binding.keyOfBuiltin(path) === undefined;

function located(path) {
  if (isForResolver(path)) {
    const found = binding.translated().locateWorker(path);
    return typeof found === "string" ? found : void ([refusal] = found);
  }
  const here = binding.cwd() + "/";
  return (path.startsWith("./") ? undefined : binding.resolve(path, here + ".", false)) ?? binding.resolve(here + path, here + ".", false);
}

const whyNot = path => (/^blob:.{36}/.test(path) ? "Blob URL is missing" : `Could not find the entry point "${path}"`);
const missing = path => `BuildMessage: ${refusal ?? whyNot(path)}`;

function preloadsIn({ preload }) {
  if (preload != null && typeof preload !== "string" && !Array.isArray(preload)) throw new Error("preload must be an array or string");
  const all = Array.from(typeof preload === "string" ? [preload] : (preload ?? []), name => `${name}`).filter(Boolean);
  if (all.length * 24 > binding.mostAllocated()) throw new RangeError("Out of memory");
  return all.map(pathOf).map(path => {
    const found = located(path);
    if (found === undefined) throw new TypeError(missing(path));
    return found;
  });
}

function stringsIn(options, name) {
  if (!options[name]) return;
  errors.expectArray(options[name], "options." + name);
  return Array.from(options[name], String);
}

const OF_PROCESS = ["title", "debugPort", "exposesGc"];
exports.settings = () => ({ zone: binding.chosenZone(), kept: OF_PROCESS.map(binding.kept), longestHead: binding.longestHead() });

exports.adopt = function ({ zone, kept, longestHead }) {
  if (zone !== null) binding.setLocalZone(zone);
  OF_PROCESS.forEach((name, i) => binding.keep(name, kept[i]));
  binding.longestHead(longestHead);
};

const BANS = ["--no-addons", "--no-ffi-cc"];

function flagsIn(options) {
  const flags = stringsIn(options, "execArgv");
  if (flags === undefined) return;
  const wrong = flags.find(flag => flag === NO_STRINGS || flag.startsWith(NO_STRINGS + "="));
  if (wrong !== undefined) throw errors.maker("ERR_WORKER_INVALID_EXEC_ARGV", Error, "Initiated Worker with invalid execArgv flags: " + wrong)();
  return binding.strictness() === 2 ? [...flags, NO_STRINGS + "=strict"] : flags;
}

/** The third and fourth of the switches among the options */
/** Of the flags that a worker is given, only these mean something to the host. */
function bansIn(flags = []) {
  const end = flags.findIndex(flag => flag[0] !== "-" || flag === "--");
  return flags.slice(0, end < 0 ? Infinity : end).filter(flag => BANS.includes(flag));
}

function inheritedBy(bans) {
  const all = binding.translated()?.optionsForWorker();
  for (const [i, name] of BANS.entries())
    if (all !== undefined && bans.includes(name)) all[9][0] = all[9][0].slice(0, 2 + i) + "\x01" + all[9][0].slice(3 + i);
  return all;
}

function environmentIn({ env, shareEnv }) {
  if (env === SHARE_ENV || shareEnv === true) return require("process"), binding.shareEnvironment();
  if (env != null && Object(env) !== env)
    throw errors.ERR_INVALID_ARG_TYPE("options.env", "of type object or one of undefined, null, or worker_threads.SHARE_ENV", env);
  return Object.fromEntries(Object.entries(env ?? (require("process"), binding.ownEnvironment())).map(([name, value]) => [name, `${value}`]));
}

const notRunning = errors.maker("ERR_WORKER_NOT_RUNNING", Error, "Worker instance not running");

function heapStatistics() {
  const { heapUsed: heapSize, heapTotal: heapCapacity, external: extraMemorySize } = require("internal/process-system").memoryUsage();
  return {
    total_heap_size: heapSize,
    total_heap_size_executable: heapSize >> 1,
    total_physical_size: heapCapacity,
    total_available_size: Math.max(heapCapacity - heapSize, 0),
    used_heap_size: heapSize,
    heap_size_limit: heapCapacity * 10,
    malloced_memory: heapSize,
    peak_malloced_memory: heapCapacity,
    does_zap_garbage: false,
    number_of_native_contexts: 1,
    number_of_detached_contexts: 0,
    total_global_handles_size: 8192,
    used_global_handles_size: 2208,
    external_memory: extraMemorySize,
    total_allocated_bytes: heapSize,
  };
}

const answers = {
  __proto__: null,
  getHeapSnapshot: () => Bun.generateHeapSnapshot("v8"),
  getHeapStatistics: heapStatistics,
  startCpuProfileInternal: () => require("internal/node-natives").$natives.jsFunction_startCPUProfiler(),
  stopCpuProfileInternal: () => require("internal/node-natives").$natives.jsFunction_stopCPUProfiler(),
  cpuUsageInternal: () => require("internal/process-system").timeUsed(true),
};

function answer(question) {
  try {
    send(binding.parentLine, ANSWER, { value: answers[question]() });
  } catch (error) {
    send(binding.parentLine, ANSWER, { error });
  }
}

function errorEvent(message, error) {
  const event = web.trusted(new web.ErrorEvent("error", { __proto__: null, message, error }));
  return error === undefined ? Object.defineProperty(event, "error", { __proto__: null, value: error }) : event;
}

function defineWorker() {
  class Worker extends web.EventTarget {
    #asked = [];
    /** What its shell has started ends with it. */
    #processes = new Set();
    #line;
    #id;
    #code;
    #codeIfStopped = 0;
    #isEnding = false;
    #hasNoThread;
    #isNode;

    constructor(specifier, options = undefined, ofNode = undefined) {
      if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
      if (typeof specifier !== "string" && (ofNode !== undefined || !(specifier instanceof URL)))
        throw errors.ERR_INVALID_ARG_TYPE("filename", "of type string or an instance of URL", specifier);
      super();
      binding.expectWorker();
      const hasOptions = ofNode !== undefined || Object(options) === options;
      options ??= { __proto__: null };
      const path = pathOf(`${specifier}`);
      if (/^(blob|data):/.test(path)) binding.expectLenience();
      const orders = {
        path,
        preload: preloadsIn(options),
        env: hasOptions ? environmentIn(options) : binding.variablesAtFirst(),
        variables: binding.variablesToHandOn(),
        argv: stringsIn(options, "argv") ?? [],
        execArgv: binding.execArgv,
        ownFlags: flagsIn(options) ?? binding.ownFlags,
        settings: exports.settings(),
        strictness: binding.strictness(),
        isInTests: binding.isInTests,
        forbidden: binding.forbid(0),
        roots: binding.chooseRoots(),
        name: `${options.name ?? ""}`,
        isEval: !!options.eval,
        isNode: (this.#isNode = ofNode !== undefined),
        environmentData: thread.environmentData,
        data: "workerData" in Object(options) ? options.workerData : options.data,
        id: (this.#id = binding.numberForWorker()),
        mustTranspile: binding.mustTranspile(),
      };
      orders.inherited = inheritedBy(bansIn(orders.ownFlags));
      // This thread has read the directories. If it finds nothing, the other one looks again.
      if (isForResolver(path)) orders.found = binding.translated().locateWorker(path);
      const { port1, port2 } = new messages.MessageChannel();
      messages.postFirst(port1, orders, options.transferList);
      const blobs = require("internal/object-urls").forWorker();
      port1.postMessage(blobs, [blobs.port]);
      port1.close();
      this.#line = binding.startWorker();
      this.#hasNoThread = binding.isOver(this.#line);
      send(this.#line, OPEN, port2, [port2]);
      binding.referenceLine(this.#line, options.ref !== false);
      binding.listen(this.#line, () => this.#deliver());
      binding.nextTick(() => {
        if (typeof process.emit !== "function") throw new TypeError(`${require("internal/bun/util/inspect").inspect(process.emit)} is not a function`);
        process.emit("worker", ofNode ?? this);
      });
    }

    #deliver() {
      const message = take(this.#line);
      if (message === undefined) return binding.isOver(this.#line) && this.#end();
      if (message.kind === OPEN) this.#codeIfStopped = 1;
      if (message.kind === EXIT) this.#code = message.data;
      else if (message.kind === CODE) this.#codeIfStopped = message.data;
      else if (message.kind === FAILURE) this.#fail(message.data);
      else if (message.kind === UNBORN) this.#failToStart(`Worker initialization failure: ${message.data}`);
      else if (message.kind === ANSWER) this.#answered(message.data);
      else if (message.kind === PROCESS) this.#processes[message.data > 0 ? "add" : "delete"](Math.abs(message.data));
      else if (this.#isEnding || message.kind === BREAK) return;
      else if (message.kind === OPEN) dispatchAt(this, web.trusted(new web.Event("open")));
      else dispatch(this, message);
    }

    #fail(failure) {
      const { message, error, code } = { __proto__: null, ...failure };
      if (code !== undefined) Object.defineProperty(error, "code", { __proto__: null, value: code, writable: true, configurable: true, enumerable: true });
      dispatchAt(this, errorEvent(message, error));
    }

    #failToStart(message) {
      if (!this.#isNode) return this.#fail({ message: "Error: " + message, error: null });
      this.#code = 0;
      this.#fail({ message: "", error: errors.maker("ERR_WORKER_INIT_FAILED", Error, message)() });
    }

    #ask(question) {
      const asked = Promise.withResolvers();
      if (this.#line === null || this.#isEnding) asked.reject(notRunning());
      else this.#asked.push(asked), send(this.#line, QUESTION, question);
      return asked.promise;
    }

    #answered(given) {
      const { resolve, reject } = this.#asked.shift();
      if (Object.hasOwn(given, "error")) reject(given.error);
      else resolve(given.value);
    }

    #end() {
      if (this.#hasNoThread) this.#failToStart("Worker initialization failure: EAGAIN");
      binding.closeLine(this.#line);
      this.#line = null;
      this.#id = -1;
      for (const pid of this.#processes) binding.killAndReap(pid);
      for (const { reject } of this.#asked.splice(0)) reject(notRunning());
      const code = this.#code ?? (this.#isEnding ? this.#codeIfStopped : 1);
      const reason = code === 0 ? "Worker terminated normally" : "Worker exited abnormally";
      dispatchAt(this, web.trusted(new web.CloseEvent("close", { __proto__: null, code, reason, wasClean: code === 0 })));
      shut(this, true);
      return false;
    }

    postMessage(message, options = undefined) {
      if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
      send(this.#line, MESSAGE, message, messages.transferToWorker(options));
    }

    ref() {
      if (this.#line !== null) binding.referenceLine(this.#line, true);
    }

    terminate() {
      this.#isEnding = true;
      shut(this, true);
      if (this.#line !== null) binding.terminate(this.#line);
    }

    get threadId() {
      return this.#id;
    }

    unref() {
      if (this.#line !== null) binding.referenceLine(this.#line, false);
    }

    getHeapSnapshot(options = undefined) {
      if (options !== undefined) {
        if (typeof options !== "object" || options === null || Array.isArray(options))
          throw errors.ERR_INVALID_ARG_TYPE("options", "of type object", options);
        for (const name of ["exposeInternals", "exposeNumericValues"]) {
          const value = options[name];
          if (value !== undefined && typeof value !== "boolean") throw errors.ERR_INVALID_ARG_TYPE("options." + name, "of type boolean", value);
        }
      }
      return this.#ask("getHeapSnapshot");
    }

    getHeapStatistics() {
      return this.#ask("getHeapStatistics");
    }

    startCpuProfileInternal() {
      return this.#ask("startCpuProfileInternal");
    }

    stopCpuProfileInternal() {
      return this.#ask("stopCpuProfileInternal");
    }

    cpuUsageInternal() {
      return this.#ask("cpuUsageInternal");
    }
  }
  errors.webInterface(Worker);
  for (const name of Object.keys(answers)) if (name.endsWith("Internal")) Object.defineProperty(Worker.prototype, name, { __proto__: null, enumerable: false });
  Object.defineProperty(Worker.prototype, "threadId", { __proto__: null, configurable: false });
  for (const type of ["error", "message", "messageerror"]) web.handlerProperty(Worker.prototype, type);
  return Worker;
}

let defined;
Object.defineProperty(exports, "Worker", { __proto__: null, get: () => (defined ??= defineWorker()) });

function codeOf(thrown) {
  try {
    const code = Object(thrown) === thrown ? thrown.code : undefined;
    return typeof code === "string" ? code : undefined;
  } catch {}
}

function textOf(thrown) {
  if (thrown instanceof errors.ResolveMessage) return "error: " + errors.partsOfResolveMessage(thrown)[1];
  return Error.isError(thrown) && !(Bun.inspect.custom in thrown) ? binding.textOfThrown(thrown) : Object(thrown) === thrown ? Bun.inspect(thrown) : String(thrown);
}

/** The thread's own listeners hear of it first, and may end it. */
let untold;

function fromNowhere(error) {
  for (const key of ["stack", "line", "column"]) delete error[key];
  return error;
}

function reportFailure(thrown) {
  if (thrown instanceof errors.BuildMessage) thrown = fromNowhere(new SyntaxError(thrown.message));
  untold = [textOf(thrown), thrown];
  web.dispatchEvent(errorEvent(...untold));
  return tellOfFailure();
}

function tellOfFailure() {
  const [message, thrown] = untold;
  untold = undefined;
  // What follows waits for what has gone by other ports.
  send(binding.parentLine, BREAK);
  if (thread.isNode && !(thrown instanceof errors.ResolveMessage)) {
    try {
      return send(binding.parentLine, FAILURE, { message: "", error: thrown, code: codeOf(thrown) });
    } catch {}
  }
  return send(binding.parentLine, FAILURE, { message, error: null });
}

function listenToParent() {
  binding.listen(binding.parentLine, () => {
    const message = take(binding.parentLine);
    return message !== undefined && (message.kind === QUESTION ? answer(message.data) : dispatch(globalThis, message));
  });
}

exports.postMessage = function postMessage(message, options = undefined) {
  if (binding.parentLine !== undefined) send(binding.parentLine, MESSAGE, message, messages.transferToParent(options));
};

/** A thread that runs a module of the host */
exports.startForHost = function (name, orders) {
  const line = binding.startWorker();
  send(line, OPEN, { name, orders, env: binding.variablesAtFirst(), variables: binding.variablesToHandOn(), roots: binding.chooseRoots() });
  return line;
};

exports.begin = function (lack) {
  const line = binding.parentLine;
  if (lack < 0) return send(line, UNBORN, require("constants")[binding.privateName("groups")].errorMap().get(lack)[0]), binding.exit(1);
  const port = take(line, true).data;
  if (!(port instanceof messages.MessagePort)) {
    binding.environment = () => port.env;
    binding.inheritVariables(port.variables);
    binding.chooseRoots(port.roots);
    return require(port.name).begin(port.orders);
  }
  const orders = messages.receiveMessageOnPort(port).message;
  require("internal/object-urls").join(messages.receiveMessageOnPort(port).message);
  port.close();
  ({ id: thread.id, name: thread.name, isNode: thread.isNode, environmentData: thread.environmentData } = orders);
  thread.data = orders.data;
  binding.onLeave = code => (untold && tellOfFailure(), send(line, EXIT, code));
  binding.onShellProcess = (pid, isRunning) => send(line, PROCESS, isRunning ? pid : -pid);
  binding.onFailure = reportFailure;
  if (orders.env instanceof SharedArrayBuffer) binding.sharedEnvironment = orders.env;
  else binding.environment = () => orders.env;
  binding.inheritVariables(orders.variables);
  binding.beforeTranslated(() => binding.translated().inheritOptions(orders.inherited, orders.variables), orders.mustTranspile);
  const isGone = orders.path.startsWith("blob:") && !require("internal/loading").hasBlob(orders.path);
  const path = typeof orders.found === "string" ? orders.found : isGone ? undefined : located(orders.path);
  const place = binding.isCompiled() ? binding.translated().placeWorker(path ?? orders.path, isText(orders.path)) : "";
  if (place === "apart") binding.forgetCompiled();
  binding.argv.push(orders.isEval ? "[worker eval]" : (path ?? orders.path), ...orders.argv);
  Object.assign(binding, { execArgv: orders.execArgv, ownFlags: orders.ownFlags });
  binding.forbid(orders.forbidden);
  binding.chooseRoots(orders.roots);
  binding.beAsStrict(orders.strictness);
  binding.takeFlags([...orders.execArgv, ...bansIn(orders.ownFlags)]);
  exports.adopt(orders.settings);
  if (orders.isInTests) binding.mocking().prepareWorker();
  if (binding.applyFlags) Object.assign(process, { argv: binding.argv.slice(), execArgv: binding.shownFlags() }), binding.applyFlags();
  if (thread.isNode) for (const name of NOT_IN_WORKERS.split(" ")) delete process[name];
  for (const type of ["error", "message"]) web.handlerProperty(globalThis, type);
  Object.defineProperty(globalThis, "postMessage", { __proto__: null, value: exports.postMessage, writable: true, enumerable: true, configurable: true });
  web.watchListeners(globalThis, (type, count) => type === "message" && !thread.isNode && binding.referenceLine(line, count > 0));
  send(line, OPEN);
  if (path === undefined || binding.keyOfBuiltin(path) !== undefined) {
    const builtin = `BuildMessage: Cannot use "${orders.path}" as an entry point: it resolves to a builtin module`;
    send(line, FAILURE, { message: path && binding.keyOfBuiltin(orders.path) === undefined ? builtin : missing(orders.path), error: null });
    binding.exit(1);
  }
  if (place === "refused") {
    const why = "this executable loads code from disk, so a Worker starts only at the files that the build saw a Worker start at.";
    send(line, FAILURE, { message: `BuildMessage: Cannot start a Worker at '${path}': ${why} Pass the file to bun compile as another entry point.`, error: null });
    binding.exit(1);
  }
  if (thread.isNode) require("worker_threads");
  if (orders.execArgv.length > 0 || orders.ownFlags?.length > 0) require("internal/flags").apply();
  binding.runMain(path, undefined, orders.preload, () => {
    messages.held.forEach(port => (messages.held.delete(port), port.start()));
    for (const todo of thread.whenLoaded) todo();
    listenToParent();
    if (!thread.isNode) binding.soon(() => (binding.onCode = code => send(line, CODE, code))(binding.codeSoFar?.() ?? 0));
  });
};
