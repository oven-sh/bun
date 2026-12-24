// Waiting for descriptors and for threads. It goes on working when the engine takes over the event loop.

const [READABLE, WRITABLE, FAILED, HUNG_UP, POLLRDHUP] = [1, 4, 8, 16, 0x2000];
const watches = [];

/** Of the watch that was served last. A new one goes on from there, or a chain of them would keep a round from ending. */
let [lastRound, lastTurns] = [0, 0];
/** How many watches wait for their task, and whether a timeout waits for those. Each then takes all the turns of a round. */
let [arrivals, areLate] = [0, false];
/** While the engine leads: the descriptors that have had events since the poll of this turn, or have begun to wait. */
const recent = [];
/** There may be no poll for a long time. */
const MAX_RECENT = 1024;
function noteRecent(watch) {
  if (!watch.isOfThread && $prelude.engineLeads() && recent.length < MAX_RECENT) recent.push(watch.fd);
}
/** Whether the batch may have more, and whether the poll of this turn has only gone on with an old one. */
let [hasLeftovers, isPollStale] = [false, false];
/** Unlike the arrivals, those need a poll for each read. */
function othersHaveMore() {
  if (recent.length === MAX_RECENT) return true;
  while (recent.length) {
    const watch = watches[recent.pop()];
    if (watch && !watch.isOfThread && $sys.socketEvents(watch.fd, watch.events)) return true;
  }
  return false;
}
$prelude.hooks.urgeArrivals = () => (areLate = arrivals > 0) && !isPollStale && !othersHaveMore();
let nextWatch;

/** Calls back with the events of a descriptor for as long as it has them, in the context that made it. */
class Watch {
  #events = 0;
  #isHeld = true;
  #isSource = true;
  context = $sys.context();
  round = lastRound;
  turns = lastTurns;
  /** Whether the callback may get input that has gone meanwhile, which saves a call of the kernel. */
  takesStaleInput = false;
  /** Whether another thread has the descriptor in Bun, so that its events are tasks there. */
  isOfThread = false;
  /** Those that wait for their task. */
  #arrived = 0;
  constructor(fd, callback) {
    this.fd = fd;
    this.callback = callback;
  }
  get events() {
    return this.#events;
  }
  #change(events, isHeld) {
    const difference = (events && isHeld ? 1 : 0) - (this.#events && this.#isHeld ? 1 : 0);
    if (this.#isSource && !events !== !this.#events) $prelude.expectEvents(events ? 1 : -1);
    [this.#events, this.#isHeld] = [events, isHeld];
    if (difference) $prelude.hold(difference);
  }
  /** Returns an errno, which is -EPERM for a regular file. It has to want nothing before its descriptor is closed. */
  want(events) {
    if (events === this.#events) return 0;
    const error = $sys.changeWatch(this.fd, this.#events, events, this.takesStaleInput);
    if (error && events) return error;
    while (watches.length <= this.fd) watches.push(undefined);
    watches[this.fd] = events ? this : undefined;
    if (events) noteRecent(this);
    return (this.#change(events, this.#isHeld), 0);
  }
  callInTask(events) {
    if (this.#arrived) this.turns = Infinity;
    else ($prelude.afterPoll(Watch.#call, this), arrivals++);
    [this.#arrived, areLate] = [events, areLate || !!this.round];
  }
  static #call(watch) {
    let events = watch.#events && watch.#arrived & (watch.#events | FAILED | HUNG_UP);
    let left = areLate ? MAX_TURNS : 0;
    [watch.#arrived, areLate] = [0, --arrivals > 0 && areLate];
    for (let isSlow = false; events;) {
      ($prelude.shedLoad(), $sys.setContext(watch.context), watch.callback(events));
      if (!left-- || !watch.#isSource) return;
      // Without the jobs, the input that has piled up becomes one chunk, as in Bun.
      if (isSlow && events === READABLE && watch.#eventsByNow(POLLRDHUP) === READABLE) continue;
      const start = $prelude.clock(1);
      $prelude.runJobs();
      isSlow = $prelude.clock(1) > start + SLOW_JOBS;
      events = watch.#eventsByNow(0);
    }
  }
  #eventsByNow(others) {
    return !this.#events || (hasSent && $prelude.hasImmediates())
      ? 0
      : $sys.socketEvents(this.fd, this.#events | others);
  }
  /** It is called right after the current event, whether or not it has input. */
  goNext() {
    nextWatch = this;
  }
  /** Whether a top-level await waits for it, even if it is not held. */
  expect(isSource) {
    if (isSource !== this.#isSource && this.#events) $prelude.expectEvents(isSource ? 1 : -1);
    return ((this.#isSource = isSource), this);
  }
  inBackground() {
    return this.expect(false).hold(false);
  }
  /** Whether it keeps the process alive while it wants something. */
  hold(isHeld) {
    return (isHeld === this.#isHeld || this.#change(this.#events, isHeld), this);
  }
}
/** Enough to empty the pipe of a child and to see its end. Descriptors take turns, so the others have had as many. */
const MAX_TURNS = 6;
/** In milliseconds. If the program takes that long for a chunk, joining the next ones is worth the copy. */
const SLOW_JOBS = 0.05;
/** The answer to what a turn has sent over a socket comes after its immediates. */
let hasSent = false;
const noteSent = () => void (hasSent = true);
/** A watch whose "turns" are infinite has ended this round, but for the rest of the batch. */
let endedRound = -1;
function serveNext() {
  const watch = nextWatch;
  ((nextWatch = undefined), $prelude.runJobs());
  if (watches[watch.fd] === watch) ($sys.setContext(watch.context), watch.callback(READABLE));
}
function serve(event, round) {
  if (!(hasLeftovers = event >= 0)) return;
  const watch = watches[Math.floor(event / 65536)];
  if (!watch) return true;
  [watch.turns, watch.round] = [round && round === watch.round && watch !== jobWatch ? watch.turns + 1 : 1, round];
  [lastRound, lastTurns] = [round, watch.turns];
  noteRecent(watch);
  if (watch.isOfThread && $prelude.engineLeads()) watch.callInTask(event % 65536);
  else ($prelude.shedLoad(), $sys.setContext(watch.context), watch.callback(event % 65536));
  if (nextWatch) serveNext();
  if (round && watch.turns === Infinity) endedRound = round;
  return watch.turns < MAX_TURNS || round === endedRound;
}
const polling = {
  /** The round that has fetched the batch, or zero if that was the poll of a turn. */
  round: 0,
  /** Changes with each poll of a turn, and each that finds nothing. */
  count: 0,
  hasImmediates: false,
};
$prelude.hooks.pollBatch = () => serve($sys.nextEvent(0, true));
let isPollDue = false;
$prelude.hooks.beforePoll = () => void ([isPollDue, polling.round] = [true, 0]);
$prelude.pollWith((timeout, round, hasImmediates, onlyOfBatch) => {
  polling.hasImmediates = !!hasImmediates;
  if (!round && !onlyOfBatch) for (isPollStale = hasLeftovers; recent.length;) recent.pop();
  if (!round) [hasSent, isPollDue, polling.round] = [hasSent && !!onlyOfBatch, false, 0];
  else if (round !== polling.round) {
    const event = $sys.nextEvent(0, true);
    if (event >= 0) return serve(event, round);
    isPollDue ? (isPollDue = false) : (polling.round = round);
  } else if (arrivals) {
    // Another batch may only make the burst larger, so that more connections end than their pool keeps.
    const event = $sys.nextEvent(0, true);
    if (event >= 0 || !othersHaveMore()) return serve(event, round);
  }
  onlyOfBatch ||= (hasSent && hasImmediates) || round === endedRound;
  const event = $sys.nextEvent(timeout, onlyOfBatch);
  if (!onlyOfBatch && !(round && event >= 0)) polling.count = (polling.count + 1) | 0;
  return serve(event, round);
});

const jobs = $prelude.newPrivateMap();
let [jobCount, jobWatch] = [0];
const withFile = callback => number => callback($sys.takeFile(number));
/** Returns whether any had finished. */
function takeJobs(isOfPoll) {
  const [before, sheddings] = [jobs.size, $prelude.shedLoad()];
  try {
    // The signal may come after its job has been taken.
    for (let done = $sys.takeJob(true); done; done = jobs.size && $sys.takeJob(false)) {
      const { callback, context, peek } = jobs.get(done[0]);
      const task = done.length > 2 ? callback : withFile(callback);
      ($sys.setContext(context), isOfPoll ? $prelude.afterPoll(task, done[1]) : $prelude.soon(task, done[1]));
      (jobs.delete(done[0]), $prelude.hold(-1));
      peek?.(done[1]);
      if ($prelude.shedLoad() === sheddings) continue;
      // The other results stay outside the heap until the program has dealt with these.
      ((jobWatch.turns = Infinity), $sys.setJobSignal());
      break;
    }
  } catch (error) {
    // No signal would come for the rest.
    throw ($prelude.soon(takeJobs), error);
  }
  return ($sys.setContext(undefined), jobs.size < before);
}
$prelude.hooks.takeJobs = takeJobs;
$prelude.hooks.someJobHas = (test, most) => {
  if (jobs.size > most) return true;
  const passes = x => (!$prelude.isTypedArray(x) && Array.isArray(x) ? x.some(test) : test(x));
  let found = false;
  jobs.forEach(({ args }) => {
    for (let n = 0; n < args.length; n++) found ||= passes(args[n]);
  });
  return found;
};
/** Returns its id, unless it has failed. */
function addJob(callback, args) {
  if (!jobWatch) {
    const fd = $sys.jobSignal();
    const watch = new Watch(fd, takeJobs).inBackground();
    if (fd < 0 || watch.want(READABLE)) return void $prelude.soon(callback, -24);
    (jobWatch = watch).context = undefined;
  }
  jobs.set(++jobCount, { callback, args, context: $sys.context(), peek: undefined });
  return ($prelude.hold(1), jobCount);
}
/** As in "inThread(result => {}, $sys.sync, fd)". The function must not touch a Handles. */
function inThread(callback, native, ...args) {
  if (addJob(callback, args)) $sys.startJob(jobCount, native, ...$prelude.elementsOf(args));
}
/** The same for a call on a file. If its reply comes soon, this returns that and does not call back. See awaitOrAdd in StaticLoop.cpp. */
function awaitFileJob(callback, place, name, { file, other, a, b, c, d }) {
  const id = addJob(callback, [name, file, other]);
  const reply = id && $sys.awaitJob(place, id, $sys.fileJob, name, file, other, a, b, c, d);
  if (reply) (jobs.delete(id), $prelude.hold(-1));
  return reply;
}
const countOfJobs = () => jobs.size;
/** The test gets the list of each one's arguments. */
function someJob(test) {
  let found = false;
  if (jobs.size) jobs.forEach(({ args }) => void (found ||= test(args)));
  return found;
}
/** The function gets the result as soon as it is taken, and so must not run any code of the program. */
function peekAtLatestJob(f) {
  const job = jobs.get(jobCount);
  if (job) job.peek = f;
}

module.exports = {
  READABLE,
  WRITABLE,
  FAILED,
  HUNG_UP,
  Watch,
  inThread,
  awaitFileJob,
  peekAtLatestJob,
  countOfJobs,
  someJob,
  noteSent,
  polling,
};
