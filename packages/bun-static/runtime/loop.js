// The event loop, until the engine leads. After that the queues stay here, and the engine has entries of its own for theirs.

const ticks = [];
/** How many of the first jobs and ticks the engine knows of, and how many jobs have run ahead of their microtasks. */
let announcedJobs = 0;
let announcedTicks = 0;
let earlyJobs = 0;
/** The microtasks that the engine starts with. */
let loaderJobs = 0;
/** In Bun, the first tick of all does not wait for the other jobs. */
let hasTicked = __mentions.loadsStreams || __mentions.importsStreams;
/** The top level is a job too. Its ticks wait if an import has made their queue. */
let isInJob = __mentions.importsStreams;
const noteContext = () => {};
/** While a top level awaits, timers run even if they are not referenced. A program in parts has several. */
let topLevels = 0;
let engineAwaits = false;
const beginTopLevel = () => void topLevels++;
const endTopLevel = () => void (!--topLevels && engineAwaits && engine("endTopLevel"));
const waitsForAnything = () => topLevels > 0;
const hasTimersToRun = () => heldTimers > 0 || (waitsForAnything() && timeouts.length + immediates.length > 0);
function finishTopLevel() {
  while (isInJob && jobs.length && !engineLeads) runInOwnContext($shift(jobs));
  isInJob = false;
}
const leaveToEngine = () => engine("return", (engineAwaits = topLevels > 0));
const hasFirstTick = () => !hasTicked && ticks.length > 0;
const inCurrentContext = job => job;
const runJob = job => void job();

function runInOwnContext(job) {
  if (!__open || !__mentions.context) return runJob(job);
  try {
    ($c_host_enter(0), runJob(job));
  } finally {
    $c_host_enter(0);
  }
}
/** At least one. */
function runUnannouncedJobs() {
  runInOwnContext($shift(jobs));
}
/** While the engine has no microtasks of its own, the order is the same without it. */
function runJobsEarly(others) {
  "use shared";
  while (
    jobs.length &&
    earlyJobs < 1024 &&
    !hasFirstTick() &&
    $c_host_microtasks() === others + announcedJobs + earlyJobs
  ) {
    if (announcedJobs) (announcedJobs--, earlyJobs++, runInOwnContext($shift(jobs)));
    else runUnannouncedJobs();
  }
}
/** The engine also runs the ticks behind the first microtask after their queue was made. So that may only stand for one job. */
let hasOldTickQueue = false;
/** Returns how many of its next microtasks the engine need not report. */
function runAnnouncedJob() {
  if (earlyJobs) return (earlyJobs--, 0);
  announcedJobs--;
  if (jobs.length) runInOwnContext($shift(jobs));
  if (hasTicked && !hasOldTickQueue) hasOldTickQueue = true;
  else runJobsEarly(0);
  const count = earlyJobs;
  return ((earlyJobs = 0), count);
}
/** The engine calls this in a microtask, which stands for the jobs of those that wait. */
function settleNow(promise, isFulfilled, value) {
  if (__open && !isFulfilled && $is(value, "host")) noteNativeRejection(promise, value);
  const count = jobs.length;
  isFulfilled ? fulfill(promise, value) : rejectPromise(promise, value);
  if (jobs.length !== count + 1) return;
  try {
    ((settling = (settling + 1) | 0), runInOwnContext($pop(jobs)));
  } finally {
    settling = (settling - 1) | 0;
  }
}
let settling = 0;
/** Whether a job that was queued now would be the next thing to run. */
const goesOn = isJob =>
  !!isJob && !jobs.length && !hasFirstTick() && (!engineLeads || (!settling && $c_host_microtasks() === earlyJobs));
const goesOnWith = (isJob, promise) => goesOn(isJob) && promise.$$state === FULFILLED;
function mayHideThen(x) {
  if (!__open || isExotic(x)) return __open;
  const above = $prototypeOf(x);
  return above !== Object.prototype && above !== Array.prototype;
}
const lacksThen = x =>
  !$is(x, "object") ||
  !((__open ? isPromise(x) || mayHideThen(x) : x instanceof Promise) || $is(x, "host") || "then" in x);
const notPromise = x => (__open ? x : x instanceof Promise ? throwTypeError("Type error") : x);
/** A job that awaits a call lends itself to the callee. This counts such calls, since a recursion that waits takes no stack. */
let jobDepth = 0;
const shareJob = depth => void (jobDepth = depth ? (+depth + 1) & 31 : 0);
const sharedJob = () => jobDepth;
/** Likewise from `for await` to a generator. */
let stepDepth = 0;
const NEXT_STEP = AsyncGenerator.prototype.next;
const offerStep = (depth, next) => void (stepDepth = depth && next === NEXT_STEP ? (+depth + 1) & 31 : 0);
function takeStep() {
  const depth = stepDepth;
  return ((stepDepth = 0), depth);
}
function runAnnouncedTick() {
  announcedTicks--;
  hasTicked = true;
  if (ticks.length) runInOwnContext($shift(ticks));
}
function finishTurn() {
  "use shared";
  do {
    while (ticks.length && !engineLeads) ((hasTicked = true), $shift(ticks)());
    if (engineLeads) return;
    isInJob = true;
    while (jobs.length && !engineLeads && !hasFirstTick()) runJob($shift(jobs));
    isInJob = false;
    if (engineLeads) return runJobsEarly(loaderJobs);
  } while (ticks.length);
  if (failedStream) reportFailedWrite();
  for (const promise of rejections) if (!promise.$$handled) uncaught(promise.$$reason);
  $truncate(rejections, 0);
}
/** Nothing is left that could settle what a top level awaits. */
function reportUnsettled(isQuiet) {
  "use rare";
  if (exitCode) return;
  exitCode = 13;
  if (isQuiet) return;
  $c_sys_write(2, "Warning: Detected unsettled top-level await at file://");
  ($c_sys_write(2, __script ?? ""), $c_sys_write(2, "\n\n"));
}
/** The compiler calls this behind the top level. */
function drainJobs() {
  (finishTopLevel(), finishTurn());
  while (hasTimersToRun() && !engineLeads) runTimers();
  if (engineLeads) leaveToEngine();
  else if (topLevels > 0) reportUnsettled(false);
  if (exitCode !== undefined) $c_sys_exit(exitCode | 0);
}
/** Comes before the first request that is more than a question. */
function handOver() {
  "use reserve";
  "use shared";
  "use rare";
  engineLeads = true;
  beforeHandOver();
  const now = $c_sys_clock(1);
  while (hasDueTimeout() && !keepsTimeouts()) nextTimeout().$$moveToEngine(-1);
  while (immediates.length && !keepsImmediates()) $shift(immediates).$$moveToEngine(-1);
  while (timeouts.length && !keepsTimeouts()) {
    const timer = nextTimeout();
    timer.$$moveToEngine($max(Math.ceil(timer.$$due - now), 1));
  }
  if (hasTicked) (engine("prepareTicks", isInJob), (loaderJobs = $c_host_microtasks() - announcedJobs));
  // Making a stream puts EventEmitter.prototype above the process.
  if (__mentions.emitterOfProcess && hasTicked) engine("get", process, "stdout");
  if (exitCode !== undefined) engine("set", process, "exitCode", exitCode);
  if (failedStream) reportFailedWrite();
  afterHandOver(now);
}
const beforeHandOver = () => {};
const afterHandOver = began => {};
/** Whether they stay in the heap below when the engine leads. */
const keepsTimeouts = () => false;
const keepsImmediates = () => false;
const dropImmediate = timer => {};

// Timers

/** A binary heap. */
const timeouts = [];
const immediates = [];
const timersInEngine = new Map();
/** Those whose ids the program has asked for. */
const numberedTimers = new Map();
/** How many keep the process alive, besides those in the engine. */
let heldTimers = 0;
let timerCount = 0;
/** As `freshIds` in host.js. */
let freshNumbers = MAX_ID;
function numberToReuse() {
  "use shared";
  "use rare";
  let number = timerCount;
  do number = (number + 1) & MAX_ID;
  while (!number || timersInEngine.has(number) || numberedTimers.has(number));
  return ((freshNumbers = 0), number);
}
let lastDue = 0;
function placeTimeout(timer, at) {
  "use shared";
  while (at > 0 && timer.$$due < $at(timeouts, (at - 1) >> 1).$$due) at = moveTimeout((at - 1) >> 1, at);
  for (let child; (child = (2 * at + 1) | 0) < timeouts.length; at = moveTimeout(child, at)) {
    if (child + 1 < timeouts.length && $at(timeouts, child + 1).$$due < $at(timeouts, child).$$due) child++;
    if (timer.$$due <= $at(timeouts, child).$$due) break;
  }
  $put(timeouts, at, timer);
  timer.$$place = at;
}
const moveTimeout = (from, to) => ($put(timeouts, to, $at(timeouts, from)), ($at(timeouts, to).$$place = to), from);
function removeTimeout(timer) {
  "use shared";
  const at = timer.$$place | 0;
  if (at < 0 || at >= timeouts.length) return;
  const last = $pop(timeouts);
  timer.$$place = -1;
  if (at < timeouts.length) placeTimeout(last, at);
}
function nextTimeout() {
  const timer = $at(timeouts, 0);
  return (removeTimeout(timer), timer);
}
/** The time at which this turn of the loop looked at the timeouts. */
let dueUntil = 0;
const hasDueTimeout = () => timeouts.length > 0 && $at(timeouts, 0).$$due <= dueUntil;
function runTimers() {
  "use shared";
  for (let n = immediates.length; n > 0 && immediates.length; n--) ($shift(immediates).$$fire(), finishTurn());
  if (!timeouts.length || !hasTimersToRun()) return;
  if (!immediates.length) $c_sys_sleep($max($at(timeouts, 0).$$due - $c_sys_clock(1), 0));
  for (dueUntil = $c_sys_clock(1); hasDueTimeout(); finishTurn()) $at(timeouts, 0).$$fire();
}
/** Equal delays keep their order even if the clock has not moved. */
const dueIn = delay => (lastDue = $max($c_sys_clock(1), lastDue + 1e-5)) + delay;
class Timer {
  /** An immediate has a negative delay. */
  constructor(run, delay, repeats) {
    "use shared";
    this.$$isCopied = true;
    this.$$number = timerCount = timerCount < freshNumbers ? (timerCount + 1) & 0x7fffffff : numberToReuse();
    this.$$callback = run;
    this.$$enterContext = __open && __mentions.context ? inCurrentContext(() => {}) : undefined;
    this.$$delay = delay;
    this.$$repeats = repeats;
    this.$$isHeld = true;
    this.$$isWaiting = this.$$isFiring = this.$$isExact = this.$$isPostponed = false;
    this.$$isMoved = this.$$isSent = false;
    this.$$due = 0;
    this.$$place = -1;
  }
  $$change(isWaiting, isHeld) {
    "use shared";
    if (!this.$$isMoved) heldTimers += +(isWaiting && isHeld) - +(this.$$isWaiting && this.$$isHeld);
    this.$$isWaiting = isWaiting;
    this.$$isHeld = isHeld;
  }
  $$start() {
    "use shared";
    this.$$change(true, this.$$isHeld);
    if (this.$$delay >= 0) this.$$due = dueIn(this.$$delay);
    if (engineLeads && (this.$$isSent || !(this.$$delay < 0 ? keepsImmediates() : keepsTimeouts())))
      this.$$moveToEngine(this.$$delay);
    else if (this.$$delay < 0) $push(immediates, this);
    else {
      $push(timeouts, this);
      placeTimeout(this, timeouts.length - 1);
    }
    return this;
  }
  $$moveToEngine(delay) {
    "use reserve";
    "use shared";
    if (!this.$$isWaiting) return;
    this.$$noteMove(delay === this.$$delay);
    engine("startTimer", this.$$number, delay, this.$$repeats && this.$$isExact, this.$$isHeld);
  }
  $$noteMove(isExact) {
    "use reserve";
    if (this.$$isHeld && !this.$$isMoved) heldTimers--;
    ((this.$$isMoved = true), (this.$$isExact = isExact));
    timersInEngine.set(this.$$number, this);
  }
  $$stop(hasFired) {
    "use shared";
    this.$$change(false, this.$$isHeld);
    removeTimeout(this);
    if (!engineLeads || !this.$$isMoved) return;
    this.$$isMoved = false;
    if (timersInEngine.delete(this.$$number) && !hasFired) engine("stopTimer", this.$$number);
  }
  $$fire() {
    "use shared";
    if (!this.$$isWaiting) return;
    const left = this.$$isPostponed ? Math.ceil(this.$$due - $c_sys_clock(1)) : 0;
    this.$$isPostponed = false;
    if (left > 0) return this.$$moveToEngine(left);
    if (!this.$$repeats) this.$$stop(true);
    else if (!this.$$isExact) (this.$$stop(false), this.$$start());
    this.$$isFiring = true;
    try {
      $call(this.$$callback, undefined, this);
    } finally {
      // The callback may have cleared or refreshed it.
      if (this.$$isFiring && !this.$$isWaiting) numberedTimers.delete(this.$$number);
      this.$$isFiring = false;
    }
  }
  $$cancel() {
    "use shared";
    if (this.$$isWaiting) (this.$$stop(false), dropImmediate(this));
    numberedTimers.delete(this.$$number);
    this.$$callback = undefined;
    this.$$isFiring = false;
  }
  $$hold(isHeld) {
    "use shared";
    if (engineLeads && this.$$isMoved && (this.$$isSent || isHeld !== this.$$isHeld))
      engine("changeTimer", this.$$number, isHeld ? "ref" : "unref");
    return (this.$$change(this.$$isWaiting, isHeld), this);
  }
  $$send() {
    "use reserve";
    if (keepsTimeouts()) this.$$isSent = true;
    const isImmediate = keepsImmediates() && this.$$delay < 0 && this.$$isWaiting && !this.$$isMoved;
    if (!isImmediate && (!keepsTimeouts() || this.$$place < 0)) return sendCopy("timer", this.$$number);
    // The engine's code may change it, so the engine keeps it from now on. An immediate keeps its place here too.
    const age = isImmediate ? 0 : Math.floor($c_sys_clock(1) + this.$$delay - this.$$due);
    (removeTimeout(this), this.$$noteMove(true));
    sendCopy("timer", this.$$number, "[" + this.$$delay + "," + this.$$repeats + "," + this.$$isHeld + "]", age);
  }
  get _destroyed() {
    return !this.$$isWaiting && !this.$$isFiring;
  }
  hasRef() {
    if (engineLeads && this.$$isSent && this.$$isMoved) return !!engine("askTimer", this.$$number);
    return this.$$isHeld && (this.$$isWaiting || (this.$$isFiring && this.$$delay >= 0));
  }
  ref() {
    return this.$$hold?.(true);
  }
  unref() {
    return this.$$hold?.(false);
  }
  [Symbol.dispose]() {
    this.$$cancel();
  }
  [Symbol.toPrimitive]() {
    if (this.$$isWaiting) numberedTimers.set(this.$$number, this);
    return this.$$number;
  }
}
/** The engine's timer takes the current context, which has to be the one that made this timer. */
function startInOwnContext(timer) {
  if (!__open || !__mentions.context) return void timer.$$start();
  const restore = inCurrentContext(() => {});
  runInOwnContext(() => (timer.$$enterContext(), timer.$$start()));
  restore();
}
class Timeout extends Timer {
  get _idleStart() {
    return Math.floor(this.$$due - this.$$delay);
  }
  set _idleStart(start) {
    if (!this.$$isWaiting || !Number.isFinite(start)) return;
    const delay = this.$$delay;
    this.$$stop(false);
    this.$$delay = $max(Math.ceil(start + delay - $c_sys_clock(1)), 1);
    startInOwnContext(this);
    [this.$$delay, this.$$isExact] = [delay, false];
  }
  get _idleTimeout() {
    return this.$$delay;
  }
  set _idleTimeout(delay) {
    delay >= 0 ? ((this.$$delay = delayOf(delay)), (this.$$isExact = false)) : this.$$cancel();
  }
  get _repeat() {
    return this.$$repeats ? this.$$delay : null;
  }
  set _repeat(delay) {
    this.$$repeats = delay != null;
    if (this.$$repeats) this._idleTimeout = delay;
    if (this.$$repeats && this.$$isFiring && !this.$$isWaiting) this.$$start();
  }
  get _onTimeout() {
    const run = this.$$callback;
    return run ? () => run(this) : null;
  }
  set _onTimeout(f) {
    typeof f === "function" ? (this.$$callback = timer => void $call(f, timer)) : this.$$cancel();
  }
  close() {
    return (this.$$cancel(), this);
  }
  refresh() {
    // A watchdog is refreshed far more often than it is due, so the engine only hears of it then.
    if (
      engineLeads &&
      this.$$isMoved &&
      !this.$$repeats &&
      this.$$delay >= 1000 &&
      $c_sys_clock(1) + this.$$delay >= this.$$due
    )
      [this.$$due, this.$$isPostponed] = [$c_sys_clock(1) + this.$$delay, true];
    else if (engineLeads && this.$$isMoved && this.$$isExact)
      ((this.$$due = $c_sys_clock(1) + this.$$delay), engine("changeTimer", this.$$number, "refresh"));
    else if (this.$$place >= 0) ((this.$$due = dueIn(this.$$delay)), placeTimeout(this, this.$$place | 0));
    else if (this.$$callback) (this.$$stop(false), startInOwnContext(this));
    return this;
  }
}
class Immediate extends Timer {}
for (const C of [Timeout, Immediate]) Object.defineProperty(C.prototype, Symbol.toStringTag, { value: C.name });

function newTimer(run, delay, repeats) {
  "use shared";
  return (delay < 0 ? new Immediate(run, delay, false) : new Timeout(run, delay, repeats)).$$start();
}
function delayOf(given) {
  const delay = +(given ?? 1);
  // The engine words the warning.
  if (__mixed && !(delay >= 0 && delay < 2 ** 31) && (delay === delay || typeof given === "number"))
    ask("an odd delay", delay);
  return delay >= 1 && delay < 2 ** 31 ? delay | 0 : 1;
}
const callbackOnly = (f, module, name) => ($runtimeOnly(), typeof f === "function" ? f : refuse(module, name, f));
function startTimer(name, given, delay, ...args) {
  const f = callbackOnly(given, "globalThis", name);
  const run = timer => void $call(f, timer, ...args);
  return newTimer(run, name === "setImmediate" ? -1 : delayOf(delay), name === "setInterval");
}
/** In parts, the spelling alone does not leave the timers to the engine. */
const startFakeTimer = (name, ...args) => (engineLeads ? engine("fakeTimer", name)?.(...args) : undefined);
function clearTimer(clear, x, isImmediate) {
  if (x == null) return;
  if ($is(x, "host")) return void forward(clear, undefined, x);
  const timer = typeof x === "number" || typeof x === "string" ? numberedTimers.get(+x) : x;
  if (timer instanceof Timer && timer.$$delay < 0 === isImmediate) timer.$$cancel();
}
function later(delay, value) {
  const promise = ($runtimeOnly(), newPromise());
  newTimer(() => void resolvePromise(promise, value), delay, false);
  return promise;
}
// The test runner replaces the engine's.
if (!__mentions.fakeTime)
  provide("", {
    setTimeout: (f, delay, ...args) =>
      (__mentions.testRunner && startFakeTimer("setTimeout", f, delay, ...args)) ||
      startTimer("setTimeout", f, delay, ...args),
    setInterval: (f, delay, ...args) =>
      (__mentions.testRunner && startFakeTimer("setInterval", f, delay, ...args)) ||
      startTimer("setInterval", f, delay, ...args),
    setImmediate: (f, ...args) => startTimer("setImmediate", f, 0, ...args),
    clearTimeout: x => clearTimer(clearTimeout, x, false),
    clearInterval: x => clearTimer(clearInterval, x, false),
    clearImmediate: x => clearTimer(clearImmediate, x, true),
  });
provide("node:timers/promises", {
  setTimeout: function wait(delay = 1, value, options) {
    return typeof delay === "number" && options === undefined
      ? later(delayOf(delay), value)
      : fallBack(wait, undefined, delay, value, options);
  },
  setImmediate: function wait(value, options) {
    return options === undefined ? later(-1, value) : fallBack(wait, undefined, value, options);
  },
});
const announceTick = (f, args) => {};
HOST["process.nextTick"] = (given, ...args) => {
  const f = callbackOnly(given, "node:process", "nextTick");
  if (__mentions.tickHooks) announceTick(f, args);
  $push(
    ticks,
    inCurrentContext(() => void f(...args)),
  );
};
