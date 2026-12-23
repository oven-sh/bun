// The thread of a static worker, as src/jsc/web_worker.rs and src/jsc/webcore/GlobalScope.rs. workers.js is its parent's side.

const { ErrorEvent, defineHandler } = require("./events");
const { postOwn } = require("./mail");
const { Delivery, takeNotices, listenToThreads, setReceiver, sendDraft } = require("./mailbox");
const { listForScope, pack, unpack } = require("./parcels");
const { Inbox, Report } = require("./workers");

const control = $sys.beginWorker();
const count = $sys.openMessage(control, false);
const pipe = $sys.takeAttachment(0);
const setup = unpack(count);
/** "workerData" and the data of the environment. */
let data = unpack($sys.openMessage(pipe, false));

function takeData() {
  const taken = data;
  return ((data = undefined), taken);
}

const report = (...what) => (pack(what), sendDraft(control));

// The global scope

const [Scope, handlers] = [class extends EventTarget {}, new Map()];
for (const type of ["message", "error"]) defineHandler(Scope, type, () => handlers);
const target = new Scope();
$prelude.showTargetAs(target, globalThis);

/** The State of "parentPort". */
let parentPort;
let isListening = false;

$prelude.watchListeners(target, {
  listenersChanged() {
    if (isListening === $prelude.listenersOf(target, "message").length > 0) return;
    $prelude.hold((isListening = !isListening) ? 1 : -1);
    parentPort?.setScope(isListening ? target : undefined);
  },
});

const { addEventListener, removeEventListener, dispatchEvent } = EventTarget.prototype;
const scope = {
  addEventListener(type, listener) {
    addEventListener.apply(target, arguments);
  },
  removeEventListener(type, listener) {
    removeEventListener.apply(target, arguments);
  },
  dispatchEvent(event) {
    return dispatchEvent.apply(target, arguments);
  },
  postMessage(message, options = undefined) {
    (pack(message, listForScope(options)), sendDraft(pipe));
  },
};

function setParentPort(port) {
  parentPort = require("./threadPorts").stateOf(port);
  parentPort.isHeldBack = true;
}

const streams = [];
function setStdioPorts(ports) {
  $ofWorker.stream = fd =>
    (streams[fd] = require("builtins/ProcessObjectInternals").getNodeWorkerStdioStream(process, fd, ports));
}

// Questions of the parent

const ANSWERS = {
  nothing() {},
  usage: () => process.threadCpuUsage(),
  snapshot: () => Bun.generateHeapSnapshot("v8"),
  statistics() {
    const { heapUsed: size, heapTotal: capacity, external } = process.memoryUsage();
    // prettier-ignore
    return {
      total_heap_size: size, total_heap_size_executable: size / 2, total_physical_size: capacity, total_available_size: Math.max(capacity - size, 0),
      used_heap_size: size, heap_size_limit: 10 * capacity, malloced_memory: size, peak_malloced_memory: capacity, does_zap_garbage: false,
      number_of_native_contexts: 1, number_of_detached_contexts: 0, total_global_handles_size: 8192, used_global_handles_size: 2208,
      external_memory: external, total_allocated_bytes: size,
    };
  },
};

function answer() {
  const count = $sys.openMessage(control, false);
  if (count >= 0) report(Report.ANSWER, ANSWERS[unpack(count)]());
}

// Its life

/** In place of printing it. The thread then ends. */
function reportUncaught(error) {
  let message = "";
  try {
    message = typeof error === "string" ? error : Bun.inspect(error, { depth: 32 });
  } catch (other) {
    error = other;
  }
  $prelude.fire(target, new ErrorEvent("error", { message, error }));
  // The parent may exit as soon as it hears of the error.
  for (const stream of streams.slice(1)) stream?.[require("internal/worker/stdio").kFlushSync]();
  $sys.refuseToStop();
  try {
    const code = $isObject(error) && error.code;
    if (setup.isOfNode) return report(Report.ERROR, message, [error], typeof code === "string" ? code : undefined);
  } catch {}
  report(Report.ERROR, message);
}

function start() {
  $ofWorker = { reportUncaught, stream: undefined };
  const [{ env }, given] = [process, new Map(setup.env)];
  // To set it would change the zone, which all threads have in common.
  setup.zone === undefined ? given.delete("TZ") : given.set("TZ", setup.zone);
  for (const name of Object.keys(env)) if (!given.has(name)) delete env[name];
  for (const [name, value] of given) if (env[name] !== value) env[name] = value;
  process.argv.splice(1, Infinity, setup.script.path, ...setup.argv);
  if (setup.execArgv) process.execArgv.length = 0;
  setup.env = undefined;

  report(Report.ONLINE);
  if (!listenToThreads()) throw new Error("Worker initialization failure: EMFILE");
  if (!setup.isOfNode) return;
  for (const key of ["_debugEnd", "_debugProcess", "_startProfilerIdleNotifier", "_stopProfilerIdleNotifier"])
    delete process[key];
  require("node/worker_threads");
}

let afterScript;

/** Once the script has run up to its first "await". */
function takeMessages() {
  if (parentPort) ((parentPort.isHeldBack = false), parentPort.start());
  afterScript?.();
  setReceiver(control, { hearOfMessages: answer, hearOfClose() {} });
  ($sys.listenToPort(control, Delivery.EACH), takeNotices());
  new Inbox(pipe, () => target).listen();
}

/** The function evaluates a module, and returns a promise if that awaits. */
function run(evaluate) {
  (postOwn(takeMessages), $prelude.beginWorker());
  if (setup.script.module) $prelude.runInstead(() => evaluate(setup.script.module));
}

// prettier-ignore
module.exports = { setup, takeData, target, scope, setParentPort, setStdioPorts, afterScript: f => void (afterScript = f), start, run };
