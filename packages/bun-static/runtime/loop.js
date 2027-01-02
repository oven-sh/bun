// The event loop, until the engine leads. After that the queues stay here, and the engine has entries of its own for theirs.

const ticks = [];
/** How many of the first jobs and ticks the engine knows of, and how many jobs have run ahead of their microtasks. */
let announcedJobs = 0;
let announcedTicks = 0;
let earlyJobs = 0;
/** The microtasks that the engine starts with. */
let loaderJobs = 0;
/** In Bun, the first tick of all does not wait for the other jobs. */
let hasTicked = false;
/** The top level is a job too. Its ticks wait if an import has made their queue. */
let isInJob = false;
function noteLoadedStreams() {
  hasTicked ||= __mentions.loadsStreams || __mentions.importsStreams;
  isInJob = __mentions.importsStreams;
}
if (!__inParts) noteLoadedStreams();
/** While a top level awaits, timers run even if they are not referenced. A program in parts has several. */
let topLevels = 0;
let engineAwaits = false;
const beginTopLevel = () => void topLevels++;
const endTopLevel = () => void (!--topLevels && engineAwaits && engine("endTopLevel"));
function finishTopLevel() {
  while (isInJob && jobs.length && !engineLeads) runInOwnContext($shift(jobs));
  isInJob = false;
}
const leaveToEngine = () => engine("return", (engineAwaits = topLevels > 0));
/** Those of src/library.ts keep the built-ins that they find. So preloads wait until they are initialized. */
let lacksModules = __mentions.endsModules;
let expectsPreloads = false;
/** As $startWithEngine of the system library. */
function awaitPreloads() {
  if (!__mentions.preloads) return warnOfPreloads();
  expectsPreloads = $c_host_expect_preloads();
  if (!__inParts) warnOfPreloads();
  if (!lacksModules) endModules();
}
function endModules() {
  lacksModules = false;
  if (!expectsPreloads) return;
  expectsPreloads = false;
  // What the build has left in these belongs behind the rest of the top level.
  const [heldJobs, heldRejections] = [[], []];
  while (jobs.length) $push(heldJobs, $shift(jobs));
  while (rejections.length) $push(heldRejections, $shift(rejections));
  // The reply comes once they have all run.
  if (engine("isInPreload")) engine("return", false);
  while (heldJobs.length) $push(jobs, $shift(heldJobs));
  while (heldRejections.length) $push(rejections, $shift(heldRejections));
}
const warnOfPreloads = () => $c_host_warn_of_preloads(__mentions.preloads ? 1 : 0);
const hasFirstTick = () => !hasTicked && ticks.length > 0;
const inCurrentContext = job => job;
function runJob(job) {
  "use inline";
  __open ? callJob(job) : job();
}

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
/** The engine calls this in a microtask, which stands for the jobs of those that wait. In a closed program, a fulfilled promise has its value already. */
function settleNow(promise, isFulfilled, value) {
  if (__open && !isFulfilled && $is(value, "host")) noteNativeRejection(promise, value);
  const count = jobs.length;
  if (!isFulfilled) rejectPromise(promise, value);
  else __open ? fulfill(promise, value) : settle(promise, FULFILLED);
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
    while (jobs.length && !engineLeads && !hasFirstTick()) runJob(__open ? $c_dyn_take_job(jobs) : $shift(jobs));
    isInJob = false;
    if (engineLeads) return runJobsEarly(loaderJobs);
  } while (ticks.length);
  if (failedStream) reportFailedWrite();
}
/** As `unhandled_error_counter`. Only immediates, and a top level that awaits, keep the loop going then. */
let hasFailed = false;
/** How many calls on files the loop has yet to take from threads, and the function that does. See files.js. */
let lateFileJobs = 0;
let pollFileJobs;
/** As `is_event_loop_alive_excluding_immediates` and `is_event_loop_alive`. */
const isLoopActive = () => !hasFailed && heldTimers + waitingTasks.length + lateFileJobs > 0;
const isLoopAlive = () => immediates.length > 0 || isLoopActive();
/** As `handleRejectedPromises`. */
function reportRejections() {
  "use shared";
  if (engineLeads) return leaveRest(Rest.REJECTIONS);
  for (const promise of rejections) {
    if (promise.$$handled) continue;
    (printUncaught(rejectionOf(promise)), (hasFailed = true));
    if (exitCode !== undefined) exitCode = 1;
  }
  $truncate(rejections, 0);
  if (hasEntryFailed) $c_sys_exit(1);
}
/** Nothing is left that could settle what a top level awaits. */
function reportUnsettled(isQuiet) {
  "use rare";
  if (exitCode) return;
  exitCode = 13;
  if (isQuiet) return;
  $c_sys_write(2, "Warning: Detected unsettled top-level await at file://");
  ($c_sys_write(2, __inParts ? scriptPath() : (__script ?? "")), $c_sys_write(2, "\n\n"));
}
/** Whether this turn is one of `wait_for_entry_point`. It is not if the entry ends in a task, which Bun runs before it. */
let awaitsEntry = false;
const waitingTasks = [];
/** How many of the first ones belong to the next turn. */
let dueTasks = 0;
/** For work that Bun does on another thread. The callback comes behind the next immediates. */
function soon(f) {
  $push(waitingTasks, inCurrentContext(f));
  if (engineLeads) engine("addTask", false);
}
const runWaitingTask = () => void (waitingTasks.length && runInOwnContext($shift(waitingTasks)));
/** Since the timeouts last had their turn. */
let hasRunTasks = false;
/** As `EventLoop::tick`. */
function runDueTasks() {
  while (dueTasks > 0 && !engineLeads) (dueTasks--, (hasRunTasks = true), runWaitingTask(), finishTurn());
  if (engineLeads) leaveRest(Rest.TASKS);
  else if (rejections.length) reportRejections();
}
/** As `Run::start`. The compiler calls this behind the top level. */
function drainJobs() {
  (finishTopLevel(), finishTurn(), (awaitsEntry = true));
  if (!engineLeads) reportRejections();
  // The top level and its jobs come before the first refill, and the batch behind that is never empty.
  else ($c_host_wake(Infinity, Guest.IS_AMONG_TASKS), leaveRest(Rest.REFILL | Rest.TASKS | (1 << 8)));
  while (
    topLevels > 0 &&
    timeouts.length + immediates.length + waitingTasks.length + lateFileJobs > 0 &&
    !engineLeads
  ) {
    (runTimers(), reportRejections());
    if (topLevels > 0 && !engineLeads && (runDueTasks(), engineLeads)) leaveRest(Rest.WAIT_FOR_ENTRY);
  }
  for (awaitsEntry = false; isLoopAlive() && !engineLeads; runTimers()) runDueTasks();
  if (engineLeads) leaveLoop();
  if (topLevels > 0 && !hasFailed) reportUnsettled(false);
  reportRejections();
  if (hasFailed || exitCode !== undefined) $c_sys_exit(hasFailed ? 1 : exitCode | 0);
}
/** What the engine has to do of the turn that it has started in, as in src/jsc/event_loop.rs. The next byte counts the refills so far. */
// prettier-ignore
const Rest = { TASKS: 1, REFILL: 2, POLL: 4, REJECTIONS: 8, WAIT_FOR_ENTRY: 16, END_OF_TURN: 32, END_OF_BEFORE_EXIT: 64, IMMEDIATES: 128 };
let restOfTurn = 0;
const leaveRest = steps => void (restOfTurn |= steps);
/** How many of the engine's first immediates stand for timers of that turn. */
let timersOfTurn = 0;
function leaveLoop() {
  if (!(restOfTurn & Rest.WAIT_FOR_ENTRY)) leaveRest(Rest.END_OF_TURN);
  ($c_host_leave_turn(restOfTurn, timersOfTurn | 0), leaveToEngine());
}
/** As in natives/Natives.h. */
const Guest = {
  KEEPS_ALIVE: 1,
  EXPECTS_EVENTS: 2,
  HAS_DUE_IMMEDIATES: 4,
  HAS_NEW_IMMEDIATES: 8,
  IS_AMONG_JOBS: 16,
  IS_AMONG_IMMEDIATES: 32,
  IS_DRAINING: 128,
  PAUSES: 256,
  HAS_FAILED: 512,
  HAS_PRINTED_ERROR: 1024,
  HAS_DRAINED: 2048,
  IS_COMMON_JS: 4096,
  IS_AMONG_TASKS: 8192,
  HAS_NEW_TASKS: 16384,
  HAS_POSTED: 32768,
  PUTS_TASKS_FIRST: 65536,
  HAS_ARRIVALS: 131072,
};
/** Comes before the first request that is more than a question. */
function handOver() {
  "use reserve";
  "use shared";
  "use rare";
  if (hasMarks && refusesEngine) throwTypeError("Only the engine has this export");
  engineLeads = true;
  if (__open && !__inParts ? __mentions.timeLimits : __mentions.vm) $c_host_allow_timeouts();
  if (__open ? __mentions.detaches : __mentions.byteStreams) $c_host_allow_detaching(__mentions.byteStreams ? 1 : 0);
  beforeHandOver();
  const now = $c_sys_clock(1);
  for (; hasDueTimeout() && !keepsTimeouts(); timersOfTurn++) nextTimeout().$$moveToEngine(-1);
  for (; immediates.length && !keepsImmediates(); $shift(immediates).$$moveToEngine(-1))
    if (dueImmediates > 0) (dueImmediates--, (timersOfTurn += +timerHas($at(immediates, 0), TimerIs.WAITING)));
  if (timersOfTurn || (hasBegunImmediates && !keepsImmediates())) leaveRest(Rest.IMMEDIATES);
  while (timeouts.length && !keepsTimeouts()) {
    const timer = nextTimeout();
    timer.$$moveToEngine($max(Math.ceil(timer.$$due - now), 0));
  }
  if (hasTicked) (engine("prepareTicks", isInJob), (loaderJobs = $c_host_microtasks() - announcedJobs));
  // Making a stream puts EventEmitter.prototype above the process.
  if (__mentions.emitterOfProcess && hasTicked) engine("get", process, "stdout");
  if (exitCode !== undefined) engine("set", process, "exitCode", exitCode);
  if (failedStream) reportFailedWrite();
  afterHandOver(now);
}
const beforeHandOver = () => {};
function afterHandOver(began) {
  for (let n = 0; n < waitingTasks.length; n++) engine("addTask", n + 1 === dueTasks);
  if (lateFileJobs) planFilePoll();
  if (!hasFailed) return;
  const code = engine("get", process, "exitCode");
  $c_host_wake(Infinity, Guest.HAS_FAILED | Guest.HAS_PRINTED_ERROR);
  // The program may have set it since.
  if (code !== undefined) engine("set", process, "exitCode", exitCode);
}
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
const addToHeap = timer => ($push(timeouts, timer), placeTimeout(timer, timeouts.length - 1));
const addTimeout = timer => addToHeap(timer);
const removeTimeout = timer => removeFromHeap(timer);
const noteNewDue = timer => placeTimeout(timer, timer.$$place | 0);
const beforeNewDelay = timer => {};
function removeFromHeap(timer) {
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
/** How many of the first ones belong to this turn of the loop. */
let dueImmediates = 0;
/** From the first immediate of a turn up to its timeouts. */
let hasBegunImmediates = false;
/** Behind an immediate that throws, the ticks and the jobs wait for the next one. */
let hasThrown = false;
function runImmediates() {
  "use shared";
  if (immediates.length) $c_sys_wipe();
  // The engine is told of them all.
  for (dueImmediates = immediates.length; dueImmediates > 0 && !engineLeads;) {
    dueImmediates--;
    if (!mayRunImmediate($at(immediates, 0))) $shift(immediates).$$stop(true);
    else if (((hasThrown = false), $shift(immediates).$$fire(), !hasThrown || !dueImmediates)) finishTurn();
  }
}
const mayRunImmediate = timer => timerHas(timer, TimerIs.WAITING) && (timerHas(timer, TimerIs.HELD) || isLoopActive());
const mayLoopWait = () => (awaitsEntry ? topLevels > 0 : isLoopActive());
/** As `auto_tick_active`. */
function runTimers() {
  "use shared";
  ((hasBegunImmediates = true), runImmediates());
  (immediates.length || waitingTasks.length || lateFileJobs) && !engineLeads ? $c_sys_busy_turn() : $c_sys_wipe();
  if (pollFileJobs && lateFileJobs && !engineLeads) (pollFileJobs(), finishTurn());
  hasBegunImmediates = false;
  if (engineLeads) return leaveRest(Rest.POLL);
  const isQuiet = !immediates.length && !rejections.length;
  // As `static_tasks_end_turn`.
  if ((dueTasks = waitingTasks.length) && isQuiet && !hasFailed && !hasRunTasks) return;
  hasRunTasks = false;
  if (!timeouts.length) return;
  if (isQuiet && !dueTasks && !lateFileJobs && mayLoopWait())
    $c_sys_sleep($min($c_sys_lull(), $max($at(timeouts, 0).$$due - $c_sys_clock(1), 0)));
  for (dueUntil = $c_sys_clock(1); hasDueTimeout(); finishTurn()) $at(timeouts, 0).$$fire();
}
/** Equal delays keep their order even if the clock has not moved. */
const dueIn = delay => (lastDue = $max($c_sys_clock(1), lastDue + 1e-5)) + delay;
/** Inference cannot tell that a bit is never set, so a path to the engine also has to test "engineLeads". */
// prettier-ignore
const TimerIs = {
  WAITING: 1, HELD: 2, FIRING: 4, REPEATING: 8, EXACT: 16, POSTPONED: 32, MOVED: 64, SENT: 128,
  /** Only a "_repeat" that its callback sets starts it again. */
  CLEARED: 256,
  /** An interval, by its own callback. */
  REFRESHED: 512,
  /** The program has asked for its number. */
  NUMBERED: 1024,
  /** It has "$$fields", since the program has set one. */
  EDITED: 2048,
  /** It holds the loop again when it starts. */
  RELEASED: 4096,
  /** Its "$$callback" passes arguments on. Given true, that returns the function and the arguments. */
  WRAPPED: 8192,
  /** As in Bun, its number clears it only once. */
  UNNUMBERED: 16384,
  /** As `is_housekeeping`. Not even a top-level await waits for it. */
  BACKGROUND: 32768,
};
const timerHas = (timer, bit) => (timer.$$timerState & bit) !== 0;
const markTimer = (timer, bit, isOn) =>
  void (timer.$$timerState = isOn ? timer.$$timerState | bit : timer.$$timerState & ~bit);
/** What only inherits from a timer would take that one's place among those that wait. */
const isHeirOfTimer = timer => __open && !$hasOwn(timer, "$$number");
const contextOfTimer = () => (__open && __mentions.context ? inCurrentContext(() => {}) : undefined);
const callTimer = timer => void $call(timer.$$callback, timer);
const newTimerNumber = () => (timerCount = timerCount < freshNumbers ? (timerCount + 1) & 0x7fffffff : numberToReuse());
/** An immediate has a negative delay. "run" is called on the timer. */
class Timer {
  constructor(run, delay, repeats) {
    "use shared";
    if (__open && (typeof run !== "function" || typeof delay !== "number"))
      throw new CodedTypeError("Illegal constructor", "ERR_ILLEGAL_CONSTRUCTOR");
    this.$$isCopied = true;
    this.$$number = newTimerNumber();
    this.$$callback = run;
    this.$$timerContext = contextOfTimer();
    this.$$delay = delay;
    this.$$timerState = repeats ? TimerIs.HELD | TimerIs.REPEATING : TimerIs.HELD;
    this.$$due = 0;
    this.$$place = -1;
  }
  $$change(isWaiting, isHeld) {
    "use shared";
    const both = TimerIs.WAITING | TimerIs.HELD;
    const before = this.$$timerState | 0;
    const after = (before & ~both) | (isWaiting ? TimerIs.WAITING : 0) | (isHeld ? TimerIs.HELD : 0);
    if (!(before & TimerIs.MOVED)) heldTimers += +((after & both) === both) - +((before & both) === both);
    this.$$timerState = after;
  }
  $$start() {
    "use shared";
    this.$$change(true, timerHas(this, TimerIs.HELD));
    if (this.$$delay >= 0) this.$$due = dueIn(this.$$delay);
    if (engineLeads && (timerHas(this, TimerIs.SENT) || !(this.$$delay < 0 ? keepsImmediates() : keepsTimeouts())))
      this.$$moveToEngine(this.$$delay);
    else if (this.$$delay < 0) $push(immediates, this);
    else addTimeout(this);
    return this;
  }
  $$moveToEngine(delay) {
    "use reserve";
    "use shared";
    if (!timerHas(this, TimerIs.WAITING)) return;
    this.$$noteMove(delay === this.$$delay);
    engine(
      "startTimer",
      this.$$number,
      delay,
      timerHas(this, TimerIs.REPEATING) && timerHas(this, TimerIs.EXACT),
      // A timeout that is due fires in any case.
      timerHas(this, TimerIs.HELD) || (delay < 0 && this.$$delay >= 0),
    );
  }
  $$noteMove(isExact) {
    "use reserve";
    // If there is no room for it, nothing has changed yet.
    timersInEngine.set(this.$$number, this);
    if (timerHas(this, TimerIs.HELD) && !timerHas(this, TimerIs.MOVED)) heldTimers--;
    (markTimer(this, TimerIs.MOVED, true), markTimer(this, TimerIs.EXACT, isExact));
  }
  $$stop(hasFired) {
    "use shared";
    this.$$change(false, timerHas(this, TimerIs.HELD));
    removeTimeout(this);
    if (!engineLeads || !timerHas(this, TimerIs.MOVED)) return;
    markTimer(this, TimerIs.MOVED, false);
    if (timersInEngine.delete(this.$$number) && !hasFired) engine("stopTimer", this.$$number);
  }
  $$fire() {
    "use shared";
    if (!timerHas(this, TimerIs.WAITING)) return;
    if (engineLeads && timerHas(this, TimerIs.POSTPONED)) {
      const left = Math.ceil(this.$$due - $c_sys_clock(1));
      markTimer(this, TimerIs.POSTPONED, false);
      if (left > 0) return this.$$moveToEngine(left);
    }
    if (!this.$$callback) return this.$$cancel();
    const repeats = timerHas(this, TimerIs.REPEATING);
    if (!repeats) this.$$stop(timerHas(this, TimerIs.EXACT));
    else if (!timerHas(this, TimerIs.EXACT)) (this.$$stop(false), this.$$start());
    this.$$timerState = (this.$$timerState & ~TimerIs.REFRESHED) | TimerIs.FIRING;
    try {
      callTimer(this);
    } finally {
      if (timerHas(this, TimerIs.EDITED)) heedFields?.(this, repeats);
      markTimer(this, TimerIs.FIRING, false);
      if (timerHas(this, TimerIs.NUMBERED) && !timerHas(this, TimerIs.WAITING)) noteNumber(this);
      if (this.$$delay < 0) ((this.$$callback = undefined), (this.$$timerContext = undefined));
    }
  }
  $$cancel() {
    "use shared";
    if (isHeirOfTimer(this)) return;
    if (timerHas(this, TimerIs.WAITING)) (this.$$stop(false), dropImmediate(this));
    if (timerHas(this, TimerIs.NUMBERED) && !timerHas(this, TimerIs.FIRING)) numberedTimers.delete(this.$$number);
    if (this.$$delay < 0) this.$$callback = undefined;
    this.$$timerState = (this.$$timerState & ~TimerIs.FIRING) | TimerIs.CLEARED;
  }
  $$hold(isHeld) {
    "use shared";
    if (isHeirOfTimer(this) || (isHeld && timerHas(this, TimerIs.RELEASED))) return this;
    markTimer(this, TimerIs.RELEASED, false);
    if (
      engineLeads &&
      timerHas(this, TimerIs.MOVED) &&
      (timerHas(this, TimerIs.SENT) || isHeld !== timerHas(this, TimerIs.HELD))
    )
      engine("changeTimer", this.$$number, isHeld ? "ref" : "unref");
    return (this.$$change(timerHas(this, TimerIs.WAITING), isHeld), this);
  }
  $$send() {
    "use reserve";
    if (keepsTimeouts()) markTimer(this, TimerIs.SENT, true);
    const isImmediate =
      keepsImmediates() && this.$$delay < 0 && timerHas(this, TimerIs.WAITING) && !timerHas(this, TimerIs.MOVED);
    if (!isImmediate && (!keepsTimeouts() || this.$$place < 0)) return sendCopy("timer", this.$$number);
    // The engine's code may change it, so the engine keeps it from now on. An immediate keeps its place here too.
    const age = isImmediate ? 0 : Math.floor($c_sys_clock(1) + this.$$delay - this.$$due);
    const [id, delay] = [numberOnly(this.$$number), numberOnly(this.$$delay)];
    const [repeats, isHeld] = [+timerHas(this, TimerIs.REPEATING), +timerHas(this, TimerIs.HELD)];
    (this.$$noteMove(true), removeTimeout(this), $c_host_note_timer(id, delay, repeats, isHeld, numberOnly(age)));
    sendCopy("timer", id);
  }
  get _destroyed() {
    return !timerHas(this, TimerIs.WAITING) && !timerHas(this, TimerIs.FIRING);
  }
  hasRef() {
    if (engineLeads && timerHas(this, TimerIs.SENT) && timerHas(this, TimerIs.MOVED))
      return !!engine("askTimer", this.$$number);
    return (
      timerHas(this, TimerIs.HELD) &&
      (timerHas(this, TimerIs.WAITING) || (timerHas(this, TimerIs.FIRING) && this.$$delay >= 0))
    );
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
    if (this.$$delay >= 0 && !timerHas(this, TimerIs.NUMBERED | TimerIs.UNNUMBERED) && !isHeirOfTimer(this))
      (markTimer(this, TimerIs.NUMBERED, true), noteNumber(this));
    return this.$$number;
  }
}
function noteNumber(timer) {
  "use shared";
  if (timerHas(timer, TimerIs.WAITING | TimerIs.FIRING)) return void numberedTimers.set(timer.$$number, timer);
  numberedTimers.delete(timer.$$number);
  keepIdleTimer(timer);
}
/** A timeout that has fired may be cleared by its number, and then "refresh" does nothing. The number must not keep it. */
const keepIdleTimer = timer => {};
const idleTimer = number => {};
/** The engine's timer takes the current context, which has to be the one that made this timer. */
function startInOwnContext(timer) {
  if (!__open || !__mentions.context) return void timer.$$start();
  const restore = inCurrentContext(() => {});
  runInOwnContext(() => (timer.$$timerContext?.(), timer.$$start()));
  restore();
}
/** An interval starts again before its callback. */
const hasRestarted = timer =>
  timerHas(timer, TimerIs.FIRING) && timerHas(timer, TimerIs.REPEATING) && timerHas(timer, TimerIs.WAITING);
/** The last "_idleStart" that was read, with its fraction. Next.js copies it to the timeouts that must fire right behind that one. */
let exactStart = 0;
/** Bun's clock does not begin with the process, so it never says 0. */
const shownStart = () => Math.floor(exactStart) || 1;
const heedStart = (timer, start) => void (Number.isFinite(start) && moveStart(timer, $min(+start, 2 ** 42)));
function moveStart(timer, start) {
  const delay = timer.$$delay;
  let due = (start === shownStart() ? (exactStart += 1e-5) : $max(start, -delay)) + delay;
  // Those that are overdue wait for the next turn, in their order, or this one might never end.
  if (due <= dueUntil) due = dueUntil + 1e-5 + 0.5 / (1 + dueUntil - due);
  if (timer.$$place >= 0) return void ((timer.$$due = due), noteNewDue(timer));
  timer.$$stop(false);
  timer.$$delay = $min($max(Math.ceil(due - $c_sys_clock(1)), 1), 2 ** 31 - 1);
  startInOwnContext(timer);
  beforeNewDelay(timer);
  timer.$$delay = delay;
  markTimer(timer, TimerIs.EXACT, false);
}
/** As in src/runtime/timer/TimeoutObject.rs, they only count when it is refreshed, and after its callback. */
function fieldsOfTimer(timer) {
  "use shared";
  (markTimer(timer, TimerIs.EDITED, true), (heedFields = finishEditedTimer));
  return (timer.$$fields ??= { idleTimeout: timer.$$delay, repeat: usualRepeat(timer), call: undefined });
}
const usualRepeat = timer => (timerHas(timer, TimerIs.REPEATING) ? timer.$$delay : null);
/** Only a program that sets a field has this code. */
let heedFields;
const mayStartAgain = timer =>
  !timerHas(timer, TimerIs.CLEARED) &&
  (!timerHas(timer, TimerIs.EDITED) ||
    (timer.$$fields?.idleTimeout !== -1 && !(timerHas(timer, TimerIs.REPEATING) && timer.$$fields?.repeat === null)));
function holdAgain(timer) {
  if (timerHas(timer, TimerIs.RELEASED)) (markTimer(timer, TimerIs.RELEASED, false), timer.$$hold(true));
}
function finishEditedTimer(timer, wasInterval) {
  if (!wasInterval) return makeInterval(timer, timer.$$fields);
  if (mayStartAgain(timer)) return holdAgain(timer);
  if (!timerHas(timer, TimerIs.REFRESHED)) timer.$$stop(false);
  if (!timerHas(timer, TimerIs.WAITING)) return;
  if (timerHas(timer, TimerIs.HELD)) (timer.$$hold(false), markTimer(timer, TimerIs.RELEASED, true));
  if (timer.$$givenDue === timer.$$due) heedStart(timer, timer.$$givenStart);
}
function makeInterval(timer, fields) {
  const { idleTimeout, repeat } = fields;
  if (repeat === null || typeof idleTimeout !== "number" || idleTimeout === -1) return;
  fields.idleTimeout = repeat;
  if (repeat !== -1) timer.$$stop(false);
  beforeNewDelay(timer);
  timer.$$delay = typeof repeat === "number" && !(repeat < 1 || repeat > 2 ** 31 - 1) ? repeat | 0 : 1;
  (markTimer(timer, TimerIs.REPEATING, true), markTimer(timer, TimerIs.EXACT, false));
  if (repeat !== -1) (markTimer(timer, TimerIs.CLEARED, false), startAgain(timer));
}
function startAgain(timer) {
  startInOwnContext(timer);
  if (timerHas(timer, TimerIs.NUMBERED)) noteNumber(timer);
}
/** The callback, then its arguments. */
const callOf = timer =>
  timer.$$fields?.call ?? (timerHas(timer, TimerIs.WRAPPED) ? timer.$$callback(true) : [timer.$$callback]);
/** What "_onTimeout" was set to. A promise is what Bun.sleep has there. */
function callGiven() {
  const [f, ...args] = this.$$fields.call;
  f instanceof Promise ? f.$$state === PENDING && resolvePromise(f, undefined) : $call(f, this, ...args);
}
class Timeout extends Timer {
  get _idleStart() {
    exactStart = this.$$due - this.$$delay;
    return this.$$givenDue === this.$$due ? this.$$givenStart : shownStart();
  }
  set _idleStart(start) {
    if (isHeirOfTimer(this)) return;
    if (timerHas(this, TimerIs.WAITING) && !hasRestarted(this)) heedStart(this, start);
    [this.$$givenStart, this.$$givenDue] = [start, this.$$due];
  }
  get _idleTimeout() {
    return timerHas(this, TimerIs.EDITED) ? this.$$fields?.idleTimeout : this.$$delay;
  }
  set _idleTimeout(value) {
    fieldsOfTimer(this).idleTimeout = value;
  }
  get _repeat() {
    return timerHas(this, TimerIs.EDITED) ? this.$$fields?.repeat : usualRepeat(this);
  }
  set _repeat(value) {
    fieldsOfTimer(this).repeat = value;
  }
  get _onTimeout() {
    return callOf(this)[0];
  }
  set _onTimeout(f) {
    (fieldsOfTimer(this).call = callOf(this))[0] = f;
    ((this.$$callback = f ? callGiven : undefined), (this.$$timerContext = undefined));
  }
  close() {
    return (this.$$cancel(), this);
  }
  refresh() {
    if (isHeirOfTimer(this)) return this;
    if (timerHas(this, TimerIs.CLEARED | TimerIs.EDITED | TimerIs.FIRING)) {
      if (!mayStartAgain(this)) return this;
      holdAgain(this);
      if (timerHas(this, TimerIs.REPEATING)) markTimer(this, TimerIs.REFRESHED, true);
      if (hasRestarted(this)) {
        if (this.$$givenDue !== undefined) this.$$givenDue = undefined;
        // An interval of the engine starts again without a new "$$due".
        if (engineLeads && timerHas(this, TimerIs.MOVED)) this.$$due = $c_sys_clock(1) + this.$$delay;
        return this;
      }
    }
    // A watchdog is refreshed far more often than it is due, so the engine only hears of it then.
    if (
      engineLeads &&
      timerHas(this, TimerIs.MOVED) &&
      !timerHas(this, TimerIs.REPEATING) &&
      this.$$delay >= 1000 &&
      $c_sys_clock(1) + this.$$delay >= this.$$due
    )
      ((this.$$due = $c_sys_clock(1) + this.$$delay), markTimer(this, TimerIs.POSTPONED, true));
    else if (engineLeads && timerHas(this, TimerIs.MOVED) && timerHas(this, TimerIs.EXACT))
      ((this.$$due = $c_sys_clock(1) + this.$$delay), engine("changeTimer", this.$$number, "refresh"));
    else if (this.$$place >= 0) ((this.$$due = dueIn(this.$$delay)), noteNewDue(this));
    else (this.$$stop(false), startAgain(this));
    return this;
  }
}
class Immediate extends Timer {}
for (const C of [Timeout, Immediate]) {
  for (const key of __inParts ? [Symbol.dispose, Symbol.toPrimitive] : []) {
    const member = Object.getOwnPropertyDescriptor(Timer.prototype, key);
    Object.defineProperty(member.value, "name", { value: "" });
    Object.defineProperty(C.prototype, key, member);
  }
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: C.name });
}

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
const callerWithAll = (f, args) =>
  function (isAsked) {
    if (isAsked) return [f, ...args];
    $call(f, this, ...args);
  };
const callerWithOne = (f, x) =>
  function (isAsked) {
    if (isAsked) return [f, x];
    $call(f, this, x);
  };
function startTimer(name, given, delay, ...args) {
  const f = callbackOnly(given, "globalThis", name);
  const run = args.length > 1 ? callerWithAll(f, args) : args.length ? callerWithOne(f, args[0]) : f;
  const timer = newTimer(run, name === "setImmediate" ? -1 : delayOf(delay), name === "setInterval");
  if (args.length) markTimer(timer, TimerIs.WRAPPED, true);
  return timer;
}
/** In parts, the spelling alone does not leave the timers to the engine. */
function startFakeTimer(name, ...args) {
  const start = engineLeads && engine("fakeTimer", name, __mentions.tracedTimers);
  return start && forward(start, undefined, ...args);
}
const isOwnTimer = x => x instanceof Timer || (__open && $is(x, "object") && $hasOwn(x, "$$timerState"));
/** One Bun.ModuleGraph cannot reach the timers of another by their numbers. */
function isOfOtherGraph(timer) {
  if (!__open || !__mentions.context || !__mentions.moduleGraphs) return false;
  const own = currentGraph();
  if (!own) return false;
  const restore = inCurrentContext(() => {});
  let owner;
  runInOwnContext(() => void (timer.$$timerContext?.(), (owner = currentGraph())));
  restore();
  return (owner ?? own) !== own;
}
const currentGraph = () => {};
/** Once it runs code other than its own, the engine numbers its timers from here. See shareTimers in bridge.h. */
const FIRST_ENGINE_TIMER = 2 ** 30;
const namesEngineTimer = x =>
  (typeof x === "number" || typeof x === "string") && +x >= FIRST_ENGINE_TIMER && !numberedTimers.has(+x);
function clearTimer(clear, x, isImmediate) {
  if (!x) return;
  if ($is(x, "host") || (__open && engineLeads && namesEngineTimer(x)))
    return void ((__mentions.tracedTimers && startFakeTimer(clear.name, x)) || forward(clear, undefined, x));
  if (typeof x === "number" || (typeof x === "string" && `${+x}` === x))
    clearNumbered(numberedTimers.get(+x) ?? idleTimer(+x));
  else if (isOwnTimer(x) && x.$$delay < 0 === isImmediate) x.$$cancel();
}
function clearNumbered(timer) {
  if (!timer || !timerHas(timer, TimerIs.NUMBERED) || isOfOtherGraph(timer)) return;
  (timer.$$cancel(), numberedTimers.delete(timer.$$number));
  (markTimer(timer, TimerIs.NUMBERED, false), markTimer(timer, TimerIs.UNNUMBERED, true));
}
function later(delay, value) {
  const promise = ($runtimeOnly(), newPromise());
  newTimer(() => void resolvePromise(promise, value), delay, false);
  return promise;
}
function afterTask(value) {
  const promise = ($runtimeOnly(), newPromise());
  soon(() => void resolvePromise(promise, value));
  return promise;
}
// The test runner replaces the engine's, and so does node:trace_events.
if (!__mentions.fakeTime)
  provide("", {
    setTimeout: (f, delay, ...args) =>
      ((__mentions.testRunner || __mentions.tracedTimers) && startFakeTimer("setTimeout", f, delay, ...args)) ||
      startTimer("setTimeout", f, delay, ...args),
    setInterval: (f, delay, ...args) =>
      ((__mentions.testRunner || __mentions.tracedTimers) && startFakeTimer("setInterval", f, delay, ...args)) ||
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
