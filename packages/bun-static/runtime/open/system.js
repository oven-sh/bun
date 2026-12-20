// What a program with the system library has instead or besides: its own asynchronous context, and an event loop that waits for input.

/**
 * The library sets these:
 * - supply(key) returns a descriptor, and poll(timeout, round) whether there was an event that one busy descriptor does not explain.
 * - pollBatch() is as poll, for the events that the last wait has found.
 * - uncaught(error, origin, goesOn) and rejected(reason, promise) are for a loop that is static. The process goes on if they return.
 * - handled(promise) comes when such a promise gets a handler after all.
 * - drained() may give that loop more to do, and finish() comes when it has not.
 * - isQuiet() says whether warnings are turned off.
 * - loosen() comes before a collection that the program asks for, or that a rest begins with.
 * - handOver() comes when the engine takes the lead.
 */
const SYSTEM_HOOKS = Object.create(null);

// What the library replaces. The compiler lists its modules by each of their names, and calls the function for each member.

const [SYSTEM_MODULES, LOADED_MODULES, NAMESPACES, ORIGINALS, SUPPLIED] = [0, 1, 2, 3, 4].map(() =>
  Object.create(null),
);
/** The compiler gives all of these accessors the code of the next two functions. */
function suppliedLater(path, key, holder, original) {
  if (original) ORIGINALS[path] = original;
  SUPPLIED[path] = holder;
  const forMember = f => Object.defineProperties(f, { $$supplies: { value: path }, $$suppliedKey: { value: key } });
  return { get: forMember(function get() {}), set: forMember(function set(value) {}) };
}
const getSupplied = function callee() {
  "use single";
  "use rare";
  const [path, key] = [textOnly(callee.$$supplies), callee.$$suppliedKey];
  return $c_dyn_get_for(supply(path, key), key, this);
};
const setSupplied = function callee(value) {
  "use single";
  "use rare";
  const [path, key] = [textOnly(callee.$$supplies), callee.$$suppliedKey];
  orThrow(setProperty(supply(path, key), key, value, this));
};
const suppliedPath = (o, key) => ($c_dyn_flags(o, key) >= ACCESSOR ? $c_dyn_own(o, key)[0]?.$$supplies : undefined);
function supply(path, key) {
  "use shared";
  "use rare";
  const o = objectOnly(SUPPLIED[path]);
  if (suppliedPath(o, key) === undefined) return o;
  const [d, flags] = [SYSTEM_HOOKS.supply(path), $c_dyn_flags(o, key) & (UNLISTED | PERMANENT)];
  $hasOwn(d, "get") ? $c_dyn_put_accessor(o, key, d.get, d.set, flags) : $c_dyn_put(o, key, d.value, flags);
  if ($hasOwn(d, "value") && $is(d.value, "object")) $c_dyn_note_module(objectOnly(d.value));
  return o;
}
function settleMember(o, key) {
  const path = isBuiltin(o) ? suppliedPath(o, key) : undefined;
  if (path !== undefined) supply(path, key);
}
function knownModule(name) {
  "use shared";
  if (typeof name !== "string") return;
  const id = SYSTEM_MODULES[name];
  if (id === undefined)
    return MODULES[name] ?? MODULES[textOnly(name).startsWith("node:") ? name.slice(5) : `node:${name}`];
  if (LOADED_MODULES[id]) return LOADED_MODULES[id];
  const [module, imports] = [objectOnly(SYSTEM_HOOKS.supply(id).value), $create(null)];
  for (const key of $c_dyn_keys(module, WITH_NAMES))
    if ($c_dyn_flags(module, key) < ACCESSOR) imports[key] = $c_dyn_own(module, key);
  module.$$imports ??= imports;
  $c_dyn_note_module(module);
  return (LOADED_MODULES[id] = module);
}
/** It would bring in the prelude's versions of the modules that the library replaces. */
const spelledModule = name => undefined;
__native(__module, name => {
  "use generic";
  return $fold(builtinModule, name) ?? knownModule(name) ?? loadInEngine(name);
});
const importModule = (name, options) =>
  knownModule(name) ? Promise.resolve(namespaceOf(name)) : engine("import", name, options);
/** The compiler fills in the names that Bun's modules export. */
const EXPORTS = Object.create(null);
function namespaceOf(name) {
  "use shared";
  const [module, id] = [knownModule(name), textOnly(name).replace("node:", "")];
  if (NAMESPACES[id]) return NAMESPACES[id];
  const namespace = (NAMESPACES[id] = $create(null));
  const keys = EXPORTS[id]
    ? textOnly(EXPORTS[id]).split(" ")
    : [...$c_dyn_keys(objectOnly(module), WITH_NAMES), "default"].sort();
  for (const key of keys) {
    // Reading a member may load more of the library, or start the engine.
    const get = () => {
      const value = key === "default" ? module : imported(module, key);
      return ($c_dyn_put(namespace, key, value, READ_ONLY | PERMANENT), value);
    };
    $c_dyn_put_accessor(namespace, key, get, undefined, PERMANENT);
  }
  $c_dyn_put(namespace, Symbol.toStringTag, "Module", UNLISTED | READ_ONLY | PERMANENT);
  return ($c_dyn_close(namespace, 0), namespace);
}
/** The engine's version of a module gets what the program stores in these members. It is no twin otherwise. */
function mirror(o, module, keys) {
  [o.$$twinIn, o.$$mirrored] = [module, $create(null)];
  for (const key of keys) o.$$mirrored[key] = o[key];
  $c_dyn_watch(objectOnly(o));
}
function changeMirrored(o, key, d) {
  if (!$hasOwn(o, "$$mirrored")) return false;
  const first = o.$$mirrored[key];
  if (first && d && $hasOwn(d, "value")) tellEngine("mirror", o.$$twinIn, key, d.value === first ? undefined : d.value);
  return true;
}

// Asynchronous context. The engine has a frame for each one in which it was called, and static code finds that again when it is called back.

function inCurrentContext(job) {
  const context = $c_dyn_context();
  return context ? () => void ($c_dyn_enter(context), job()) : job;
}
function runInOwnContext(job) {
  const outer = $c_dyn_context();
  try {
    ($c_dyn_enter(undefined), (runningJob = job), job());
  } catch (error) {
    report(error);
  } finally {
    runningJob = undefined;
    $c_dyn_enter(outer);
  }
}
const currentContext = () => $c_dyn_context();
const enterContext = context => $c_dyn_enter(context);
function noteContext(promise) {
  if (promise.$$first) $c_dyn_pass_context(promise);
}
const frameOfEngine = () => ($c_host_context() ? handleFor($c_host_context(), false) : undefined);
const enterFrame = frame => $c_host_enter(frame ? frame.$$id | 0 : 0);
/** The context that the innermost call has given the engine a frame for. */
let lentContext;
let [waitingCalls, contextEntries] = [0, 0];
function lend(context) {
  if (context && !context.$$lent) (context.$$lent = engine("frame", context)).$$lender = context;
}
function beginSetup() {
  if (!$c_begin_setup()) throw newStackOverflow();
}
function giveLead() {
  "use rare";
  beginSetup();
  try {
    (handOver(), replayChanges());
  } finally {
    $c_end_setup();
  }
}
function awaitInContext(operation, values) {
  "use reserve";
  "use shared";
  const found = withoutEngine(operation, values);
  if (found !== values) return found;
  if (!engineLeads) giveLead();
  if (tracesCallers && !operation.endsWith("Timer")) printCallers();
  const [outer, context] = [frameOfEngine(), $c_dyn_context()];
  const isCall = operation === "call" || operation === "construct";
  const lends = isCall && outer?.$$lender !== context;
  if (lends) lend(context);
  for (let i = 0; i < values.length; i++) $put(values, i, sendable($at(values, i)));
  $c_host_text(operation);
  for (const value of values) send(value);
  if (!isCall) return awaitEngine();
  const [lentBefore, entriesBefore] = [lentContext, contextEntries];
  try {
    return (waitingCalls++, lends && ((lentContext = context), enterFrame(context?.$$lent)), awaitEngine());
  } finally {
    const hasEntered = (waitingCalls--, contextEntries !== entriesBefore);
    if (hasEntered) $c_dyn_enter(frameOfEngine() && (frameOfEngine().$$lender ?? context));
    if (lends || hasEntered) ((lentContext = lentBefore), enterFrame(outer));
  }
}
function callInEngine(f, self, args) {
  return awaitInContext("call", listOnly($any([f, self, ...args])));
}
function engine(operation, ...values) {
  return awaitInContext(textOnly(operation), listOnly($any(values)));
}
function callForEngine(f, self, values) {
  const [outer, frame] = [$c_dyn_context(), frameOfEngine()];
  const context = frame?.$$lender ?? (frame || outer !== lentContext ? outer : undefined);
  try {
    $c_dyn_enter(context);
    return values.length === 3 ? $call(f, self, values[2]) : $call(f, self, ...argumentsAmong(values));
  } finally {
    // The caller goes on in what "enterWith" has entered.
    const entered = $c_dyn_context();
    $c_dyn_enter(outer);
    if (waitingCalls && entered !== context) (contextEntries++, lend(entered), enterFrame(entered?.$$lent));
  }
}
let tracesCallers;
function printCallers() {
  "use shared";
  const o = $create(null);
  noteFrames(o, 4, true);
  $c_sys_write(2, `callers:${callSitesOf(o).map(site => ` ${textOfSite(site)}`)}\n`);
}
const beforeQuestion = () => void ((tracesCallers ??= environmentHas("BUN_STATIC_STATS=requests")) && printCallers());
function environmentHas(wanted) {
  for (let i = 0, entry; (entry = $c_sys_environment(i)) !== undefined; i++) if (entry === wanted) return true;
  return false;
}

// The event loop

function report(error, origin, goesOn) {
  "use shared";
  if (engineLeads) engine("call", engine("original", "reportError"), undefined, error);
  else SYSTEM_HOOKS.uncaught ? SYSTEM_HOOKS.uncaught(error, origin, goesOn) : uncaught(error);
}
/** The engine would only tell the listeners when it next wakes up. */
const beforeRejection = () => void (SYSTEM_HOOKS.hearsRejections?.() && newTimer(() => {}, -1, false));
const noteLateHandler = promise => void (promise.$$isReported && SYSTEM.soon(SYSTEM_HOOKS.handled, promise));
const rejectModule = (_, error) => report(error, __mentions.commonJSEntry ? undefined : "unhandledRejection");
function runTopLevel() {
  try {
    runParts();
  } catch (error) {
    // What a module has queued runs before anything looks at its promise.
    if (!__mentions.commonJSEntry) (finishTopLevel(), finishTurn(true));
    rejectModule(undefined, error);
  }
}
function runReporting(job) {
  try {
    ((runningJob = job), job());
  } catch (error) {
    report(error);
  }
  runningJob = undefined;
  $c_dyn_enter(undefined);
}
globalThis.__parts = () => ($runtimeOnly(), runReporting(runTopLevel));
/** Up to the first that throws, has to do with the engine, or queues the first tick of all. */
function runSomeJobs() {
  try {
    ((runningJob = undefined), $c_dyn_run_jobs(hasTicked ? 0 : 1));
  } catch (error) {
    (report(error), $c_dyn_enter(undefined));
  }
}
function runUnannouncedJobs() {
  const outer = $c_dyn_context();
  try {
    ($c_dyn_enter(undefined), runSomeJobs());
  } finally {
    $c_dyn_enter(outer);
  }
}
let runsJobs = false;
const weakTargetOf = o => SYSTEM_HOOKS.weakTargetOf?.(o);
function beforeHandOver() {
  $c_dyn_stop_jobs();
  if (!runsJobs || !hasTicked) return;
  const waiting = tail(ticks, 0);
  ($truncate(ticks, 0), engine("withholdTicks"));
  for (const tick of waiting) $push(ticks, tick);
}
function finishTurn(keepsRejections) {
  "use shared";
  do {
    while (ticks.length && !engineLeads) ((hasTicked = true), runReporting($shift(ticks)));
    if (engineLeads) return;
    runsJobs = true;
    while (jobs.length && !engineLeads && !hasFirstTick()) runSomeJobs();
    runsJobs = false;
    if (engineLeads) return runJobsEarly(loaderJobs);
    for (
      let n = ticks.length || keepsRejections ? 0 : rejections.length;
      n > 0 && rejections.length && !engineLeads;
      n--
    ) {
      const promise = $shift(rejections);
      if (promise.$$handled) continue;
      promise.$$isReported = true;
      sealRejected(promise);
      runReporting(() => (SYSTEM_HOOKS.rejected ?? SYSTEM.report)(promise.$$reason, promise));
    }
  } while (ticks.length || jobs.length || (rejections.length && !keepsRejections));
}
/** The jobs have the same stack as when the engine runs them for the caller. */
function finishNestedTurn() {
  const outer = isDraining;
  try {
    ((isDraining = true), finishTurn(true));
  } finally {
    isDraining = outer;
  }
}
function newTimer(given, delay, repeats) {
  "use shared";
  const context = $c_dyn_context();
  let nextDue = 0;
  function run(timer) {
    const due = timer.$$due;
    if (timer.$$isSent && delay >= 0 && timer.$$isFiring) {
      const now = $c_sys_clock(1);
      // Once for all that are due, or input could start timers faster than they end.
      if ($max(due, nextDue) > dueUntil) ((dueUntil = now), catchUp(true), restInEngine(false));
      if (repeats) nextDue = now + delay;
    }
    if (timer.$$callback && timer.$$due === due) runReporting(() => ($c_dyn_enter(context), given(timer)));
  }
  return (delay < 0 ? new Immediate(run, delay, false) : new Timeout(run, delay, repeats)).$$start();
}
const startInOwnContext = timer => void timer.$$start();
/** What "soon" was given, each with its argument and its context. */
const tasks = [];
function runTask() {
  "use shared";
  if (!tasks.length) return;
  const [f, value, context] = [$shift(tasks), $shift(tasks), $shift(tasks)];
  runReporting(() => ($c_dyn_enter(context), f(value)));
}
function runTasks() {
  "use shared";
  // As in Bun, a rejection counts as unhandled only after all that has finished with it, here or on a thread.
  for (let batches = 2; batches > 0 && tasks.length; batches--) {
    for (let n = tasks.length; n > 0 && !engineLeads; n -= 3) (runTask(), finishTurn(true));
    if (!rejections.length || !SYSTEM_HOOKS.takeJobs?.()) break;
  }
  finishTurn();
}
/** A program often shows a key in an immediate. Those do not wait for whatever else has arrived. */
let hasKeys = false;
function runImmediates() {
  "use shared";
  hasKeys = false;
  for (let n = immediates.length; n > 0 && immediates.length; n--) ($shift(immediates).$$fire(), finishTurn(true));
}
function finishEvent() {
  "use shared";
  finishTurn();
  if (!hasKeys || engineLeads) return;
  // They do wait for a timeout that is due, as in Bun.
  if (timeouts.length && $at(timeouts, 0).$$due <= $c_sys_clock(1)) return;
  (runImmediates(), finishTurn());
}
let pollRound = 0;
function pollOnce() {
  "use shared";
  let hasEvent = true;
  return (runReporting(() => (hasEvent = !!SYSTEM_HOOKS.poll?.(0, pollRound, immediates.length > 0))), hasEvent);
}
function finishEngineTurn() {
  "use shared";
  if (ticks.length || jobs.length || $c_host_microtasks()) engine("finishTurn");
}
/** What has arrived comes before a timeout. A child takes a few steps from its exit to its "close". */
function catchUp(isForEngine) {
  "use shared";
  pollRound++;
  for (let steps = 4; steps > 0; steps--) {
    for (let n = 256, goesOn = true; n > 0 && goesOn && engineLeads === isForEngine; n--)
      ((goesOn = pollOnce()), isForEngine ? finishEngineTurn() : finishEvent());
    if (!tasks.length) return;
    if (isForEngine) for (let n = tasks.length; n > 0; n -= 3) (runTask(), finishEngineTurn());
    else runTasks();
  }
}
function rest() {
  "use shared";
  (SYSTEM.collect(), $c_sys_rest());
}
function beforeServing(request) {
  if (request === Op.CALL || request === Op.SETTLED || request === Op.JOB || request === Op.TIMER) $c_sys_pause();
}
/** The engine's loop does not say when it waits, so a timer finds that out. */
let mayRestSoon = false;
function restInEngine(isTimer) {
  "use shared";
  SYSTEM_HOOKS.eachTurn?.($c_sys_clock(1));
  if (mayRestSoon && !isTimer) return;
  const delay = $c_sys_until_rest($c_sys_clock(1));
  if ((mayRestSoon = delay < 2 ** 30 && !(isTimer && !delay))) engine("wakeAfter", delay, () => restInEngine(true));
  else if (!delay) rest();
}
/** A loop that has other work need not look for input again until then. */
let quietUntil = 0;
function runTimers() {
  "use shared";
  runImmediates();
  runTasks();
  if (engineLeads || !isBusy()) return;
  if (!immediates.length && !tasks.length) $c_sys_hurry(0);
  $c_sys_pause();
  const now = $c_sys_clock(1);
  SYSTEM_HOOKS.eachTurn?.(now);
  let timeout =
    immediates.length || tasks.length ? 0 : timeouts.length ? $max($at(timeouts, 0).$$due - now, 0) : 2 ** 30;
  if (timeout && !(timeout = $min(timeout, $c_sys_until_rest(now)))) rest();
  if (!SYSTEM_HOOKS.poll) timeout && $c_sys_sleep(timeout);
  else if (timeout || now >= quietUntil)
    (runReporting(() => (quietUntil = SYSTEM_HOOKS.poll(Math.ceil(timeout)) ? 0 : now + 0.25)), finishEvent());
  if (engineLeads || !isBusy()) return;
  dueUntil = $c_sys_clock(1);
  if (hasDueTimeout() || (immediates.length && !quietUntil)) catchUp(false);
  for (; hasDueTimeout() && !engineLeads; finishTurn(hasDueTimeout())) $at(timeouts, 0).$$fire();
  finishTurn();
}
let holds = 0;
let eventSources = 0;
/** From the first "beforeExit" on, only what is referenced counts. */
let hasBeenIdle = false;
const waitsForAnything = () => topLevels > 0 && !hasBeenIdle;
const isBusy = () => hasTimersToRun() || holds > 0 || tasks.length > 0 || (eventSources > 0 && waitsForAnything());
function drainJobs() {
  (finishTopLevel(), finishTurn());
  do {
    while (isBusy() && !engineLeads) runTimers();
    if (!engineLeads) SYSTEM_HOOKS.takeSignals?.();
    if (!engineLeads && !isBusy()) ((hasBeenIdle = true), runReporting(() => SYSTEM_HOOKS.drained?.()), finishTurn());
  } while (isBusy() && !engineLeads);
  if (!engineLeads && topLevels > 0) (SYSTEM_HOOKS.uncork?.(), reportUnsettled(!!SYSTEM_HOOKS.isQuiet?.()));
  if (!engineLeads) runReporting(() => SYSTEM_HOOKS.finish?.());
  if (engineLeads) leaveToEngine();
  if (exitCode !== undefined) $c_sys_exit(exitCode | 0);
}
/** Waking the engine is slow, so that serves all that one wait has found. */
function pollForEngine() {
  let hasEvent = false;
  runReporting(() => (hasEvent = !!SYSTEM_HOOKS.poll(0)));
  while (hasEvent && (finishEngineTurn(), !tasks.length))
    runReporting(() => ((hasEvent = false), (hasEvent = !!SYSTEM_HOOKS.pollBatch())));
  if (!tasks.length) $c_sys_hurry(0);
  restInEngine(false);
}
/** The engine calls this for as long as the first timeout is due, and comes before its own. */
function fireForEngine() {
  if (hasDueTimeout()) $at(timeouts, 0).$$fire();
  else if (timeouts.length)
    ((dueUntil = $max($c_sys_clock(1), $at(timeouts, 0).$$due)), catchUp(true), restInEngine(false));
}
const keepsTimeouts = () => true;
function beforeSwitch() {
  "use reserve";
  $c_host_wake(timeouts.length ? $at(timeouts, 0).$$due : Infinity, +(holds + heldTimers > 0), +(eventSources > 0));
}
/** The reasons are those of Guest::Turn. */
const takeTurn = reason => void (reason === 0 ? pollForEngine() : fireForEngine());
const joinEngine = () => engine("joinLoop", reason => takeTurn(reason), !!SYSTEM_HOOKS.poll);
let lostTime = 0;
function afterHandOver(began) {
  beforeQuestion();
  for (let n = tasks.length; n > 0; n -= 3) newTimer(runTask, -1, false);
  joinEngine();
  // AOT would not have lost that time.
  lostTime = $c_sys_clock(1) - began;
  for (let n = 0; n < timeouts.length; n++) $at(timeouts, n).$$due += lostTime;
  SYSTEM_HOOKS.handOver?.();
}

function warnOfLeak(emitter, type, count, most) {
  const warning = new Error(leakMessage(emitter, type, count, most));
  $any(process).emitWarning(Object.assign(warning, { name: "MaxListenersExceededWarning", emitter, type, count }));
}

// Native resources

const tokens = [];
let [tokenLimit, survivorLimit] = [16, 128];
function dropReleased() {
  for (let n = tokens.length - 1; n >= 0; n--)
    if (!$at(tokens, n).release) ($put(tokens, n, $at(tokens, tokens.length - 1)), $pop(tokens));
}
function releaseUnused(isForced) {
  "use shared";
  if (isForced) tokens.length ? $c_settle_all() : $c_collect_all();
  else if (tokens.length) $c_settle();
  for (let n = tokens.length - 1; n >= 0; n--) {
    if ($at(tokens, n).release && !$c_has_one_owner($at(tokens, n))) continue;
    const { release } = $at(tokens, n);
    ($put(tokens, n, $at(tokens, tokens.length - 1)), $pop(tokens));
    if (release) SYSTEM.soon(release);
  }
  tokenLimit = 2 * tokens.length + 16;
  if (tokens.length <= survivorLimit) return;
  // Native memory does not bring the next collection any closer.
  ((survivorLimit = tokens.length), releaseUnused(true));
  survivorLimit = 2 * tokens.length + 128;
}

/** "$prelude" of the library. */
const SYSTEM = {
  hooks: SYSTEM_HOOKS,
  report: error => void report(error),
  /** If nothing listens, the process only ends after this turn. */
  reportAndGoOn: error => void report(error, undefined, true),
  knownModule: name => knownModule(name),
  /** The built-in function that the library has replaced. It may be static too. */
  original: path => ORIGINALS[path] ?? engine("original", path),
  /** One of OPERATIONS in engine.js. */
  engine: (...args) => engine(...args),
  beginSetup: () => beginSetup(),
  endSetup: () => $c_end_setup(),
  engineLeads: () => engineLeads,
  isPolluted: () => isPolluted(),
  /** It may only have answered questions. */
  engineHasStarted: () => $c_host_microtasks() >= 0,
  /** Gives a member of the engine's version of a built-in this value, if the engine ever starts. */
  shareWithEngine: (o, key, value) => tellEngine("change", o, key, plainly(value), undefined),
  mirror: (o, module, keys) => mirror(o, module, keys),
  noteStream: () => ($c_dyn_changes_builtin(), noteStream()),
  askForKeys: () => void $c_sys_note_keys(),
  /** Someone at a terminal waits for what the program does next. */
  hurry: () => $c_sys_hurry(1),
  setLater: (module, key, value) => tellEngine("setMember", module, key, value),
  exit: code => $c_sys_exit(numberOnly(code) | 0),
  /** Milliseconds by the wall (0) or by the clock of the timers (1), whatever the program has replaced. */
  clock: kind => $c_sys_clock(numberOnly(kind) | 0),
  /** As in Bun's own modules, these are never fake. */
  setTimeout: (f, delay, ...args) => startTimer("setTimeout", f, delay, ...args),
  setInterval: (f, delay, ...args) => startTimer("setInterval", f, delay, ...args),
  printError: text => $c_sys_write(2, textOnly(text)),
  isHost: x => $is(x, "host"),
  parseBytes,
  comesFromHost(f) {
    while (typeof f === "function" && !isFromHost(f)) f = $prototypeOf(f);
    return typeof f === "function" && !FUNCTION_PROTOTYPES.includes(f);
  },
  /** When the engine is to see the object, it gets what "make.call(o)" returns once, and that comes back as the object. */
  crossesAs: (o, make) => makeSlot(o, make),
  /** That result, if there is one yet. */
  crossed: o => o.$$real,
  pollWith: poll => void ((SYSTEM_HOOKS.poll = poll), engineLeads && joinEngine()),
  /** Calls a function of one of the engine's modules, if and as soon as the engine starts. */
  callLater: (module, name, value) => tellEngine("callMember", module, name, value),
  /** The like for a native function that takes a list, so that the engine need not load its module. */
  giveLater: (file, name, list) => tellEngine("giveNative", file, name, list),
  /** Runs the ticks and the promise jobs in the middle of a turn. */
  runJobs() {
    const outer = $c_dyn_context();
    if (($c_dyn_enter(undefined), !engineLeads)) finishNestedTurn();
    // One of them may have started it.
    if (engineLeads) finishEngineTurn();
    $c_dyn_enter(outer);
  },
  /** Counts what keeps the process alive. */
  hold(difference) {
    $c_dyn_changes_builtin();
    holds += numberOnly(difference);
  },
  /** Counts what may still call the program, even if it is not referenced. A top-level await waits for that. */
  expectEvents(difference) {
    $c_dyn_changes_builtin();
    eventSources += numberOnly(difference);
  },
  noteKeys: () => void (hasKeys = true),
  isHeapNearlyFull,
  /** Calls back in a turn of its own, as finished input does. */
  soon(f, value) {
    ($push(tasks, f), $push(tasks, value), $push(tasks, $c_dyn_context()));
    if (engineLeads) newTimer(runTask, -1, false);
  },
  /** Returns a token for the owner to keep. Its "release", which must not refer to the owner, is called some time after the last one has gone. */
  whenUnused(release) {
    if (tokens.length >= tokenLimit && (dropReleased(), 2 * tokens.length > tokenLimit)) releaseUnused();
    const token = $any({ release });
    return ($push(tokens, token), token);
  },
};
