// Waiting for descriptors and for threads. It goes on working when the engine takes over the event loop.

const [READABLE, WRITABLE, FAILED, HUNG_UP, POLLRDHUP] = [1, 4, 8, 16, 0x2000];
const EPOLLONESHOT = 2 ** 30;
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
$prelude.hooks.urgeArrivals = () => (areLate = arrivals > 0) && !isPollStale && !isCrowded() && !othersHaveMore();

// Input piles up during a spell in which nothing is read. Bun takes all of it before a timeout, with larger reads and batches.
// Here those stay small, which saves memory, and there are more of them after a spell. Times are in milliseconds.

/** An ordinary handler or collection is shorter. */
const MIN_SPELL = 40;
/** When the loop has last looked for input, when the last spell has ended, and how much time the long ones have taken. */
let [lastLook, endOfSpell, timeOfSpells] = [0, 0, 0];
function noteLook(hasWaited) {
  const now = $prelude.clock(1);
  const spell = hasWaited ? 0 : now - lastLook - ($prelude.engineLeads() ? $sys.takeTimeOfWaits() : 0);
  if (spell > MIN_SPELL) [timeOfSpells, endOfSpell] = [timeOfSpells + spell, now];
  lastLook = now;
}
/** Until the next poll. */
const eagerWatches = [];
const READ_SIZE = 65536;
/** The descriptor whose read has just filled the room. */
let filled = -1;
/** As much as one read of uSockets takes, and all those for one event. In between, the length of the spell decides. */
const [MAX_QUEUED_READS, MAX_REPEATS] = [8, 88];
/** All descriptors together get so long in a turn for input that was not yet queued at their first read, and twice that for the rest. */
const MAX_REPEAT_TIME = 100;
const MAX_REPEATS_OF_TURN = 128;
let [timeOfRepeats, repeatsOfTurn] = [0, 0];
/** With so many events, uSockets reads each socket once. The other is the size of "batch" in StaticLoop.cpp. */
const [BUSY_BATCH, FULL_BATCH] = [25, 256];
const RECENT_SPELL = 100;
/** When its poll has begun. Those that timeouts wait for do not count. */
let startOfTurn = 0;
/** Whether a spell may have left more ready descriptors than one batch has. */
const isCrowded = () =>
  endOfSpell > startOfTurn - RECENT_SPELL && $sys.sizeOfBatch() === FULL_BATCH && !$sys.batchHasClients();
/** While timeouts wait for what has arrived: a time by which they were due. Otherwise zero. */
let dueBy = 0;
/** For so long they also wait for what has arrived since, which saves telling the two apart. */
const PATIENCE = 5;
/** Such an event comes again with the next poll. */
let leftOutAfter = 0;
$prelude.hooks.hasLeftOutAfter = time => leftOutAfter === time;
let nextWatch;
/** Changes when a busy descriptor has another event. That would be the next turn in Bun, while a round has several. */
let pass = 0;
/** See afterWholeTurn. */
let [firstPass, awaitsSignal, turnTask] = [0, false];

/** Calls back with the events of a descriptor for as long as it has them, in the context that made it. */
class Watch {
  #events = 0;
  #isHeld = true;
  #isSource = true;
  context = $sys.context();
  round = lastRound;
  turns = lastTurns;
  /** It counts its first events from here. Otherwise the connections of a burst would make room for more of their kind. */
  pass = -64;
  /** Whether the callback may get input that has gone meanwhile, which saves a call of the kernel. */
  takesStaleInput = false;
  /** Whether another thread has the descriptor in Bun, so that its events are tasks there. */
  isOfThread = false;
  /** Those that wait for their task. */
  #arrived = 0;
  /** The "timeOfSpells" that it has caught up with. It is infinite while the input never runs dry. */
  #caughtUp = timeOfSpells;
  /** While it catches up, which it does once in a turn. */
  #backlog;
  #turnOfBacklog = -1;
  /** A time by which all of its input has been read, and one at which it had no events at all. */
  #dryAt = 0;
  #newAt = 0;
  /** When a read has last filled the room. */
  #filledAt = 0;
  /** How many have not done so since, up to two. */
  #shortReads = 2;
  /** Only for a socket, since the requests for a pipe's answers may not be counted. */
  #sendsWhenFilled = -1;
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
  /** For a descriptor that has just been made. */
  noteNew() {
    return (noteLook(false), ([this.#newAt, this.#caughtUp] = [lastLook, timeOfSpells]), this);
  }
  /** Bun reads at the end of this callback, without a poll. So what has come during a spell before that is not new. */
  noteEagerRead() {
    eagerWatches.push(this);
  }
  static endEagerReads() {
    for (const watch of eagerWatches.splice(0)) if (endOfSpell > watch.#newAt) watch.#newAt = 0;
  }
  /** Returns bytes, which are empty at the end, or an errno. */
  read(isSocket) {
    const result = $sys.readSome(this.fd, isSocket);
    const isFull = typeof result !== "number" && result.length === READ_SIZE;
    if (isFull && isSocket) this.#sendsWhenFilled = sends;
    return (this.#noteRead(isFull), result);
  }
  /** Whether the last read has filled its room, which is an eighth of Bun's. */
  get isAmidRead() {
    return !this.#shortReads;
  }
  /** Before a socket is closed. Unread input would make that a reset, which drops the output. */
  skipRestOfRead() {
    if (this.isAmidRead) $sys.socketSkipRestOfRead(this.fd, READ_SIZE);
  }
  #noteRead(mayHaveMore) {
    this.#shortReads = mayHaveMore ? 0 : this.#shortReads ? 2 : 1;
    if (!mayHaveMore)
      return void ([this.#dryAt, this.#caughtUp, this.#backlog, filled] = [lastLook, timeOfSpells, undefined, -1]);
    (noteLook(false), ([filled, this.#filledAt] = [this.fd, lastLook]));
    if (timeOfSpells <= this.#caughtUp || this.#backlog || this.#turnOfBacklog === startOfTurn) return;
    // Small turns keep a server fair, and many connections from filling the memory.
    if ($sys.sizeOfBatch() >= BUSY_BATCH || $sys.isAccepted(this.fd)) return;
    const queuedReads = Math.min($sys.queuedInput(this.fd) / READ_SIZE, MAX_QUEUED_READS);
    this.#backlog = { queuedReads, repeats: 0, timeLeft: timeOfSpells - this.#caughtUp };
  }
  deliver(events) {
    const sendsBefore = sends;
    filled = -1;
    ($prelude.shedLoad(), $sys.setContext(this.context), this.callback(events));
    if (filled === this.fd && this.#backlog) this.#catchUp(sendsBefore);
  }
  #catchUp(sendsBefore) {
    const backlog = this.#backlog;
    const sheddings = $prelude.shedLoad();
    // One short read is not the end if the peer has been waiting for room.
    for (let wasFull; filled === this.fd || (wasFull && sends === sendsBefore); backlog.repeats++) {
      wasFull = filled === this.fd;
      const start = lastLook;
      // For the other descriptors, the spell goes on.
      ($prelude.runJobs(), noteLook(false), (endOfSpell = lastLook));
      backlog.timeLeft -= lastLook - start;
      timeOfRepeats += lastLook - start;
      // It goes on after its pause.
      if (!(this.#events & READABLE) || $prelude.shedLoad() !== sheddings) return;
      const events = $sys.admittedEvents(this.fd, this.#events);
      if (!(events & READABLE)) break;
      const hasTime = backlog.timeLeft > 0 && timeOfRepeats < MAX_REPEAT_TIME;
      const limit = hasTime ? MAX_REPEATS : timeOfRepeats < 2 * MAX_REPEAT_TIME ? backlog.queuedReads : 0;
      if (backlog.repeats >= limit || ++repeatsOfTurn > MAX_REPEATS_OF_TURN) {
        if (wasFull) this.#caughtUp = Infinity;
        break;
      }
      ((filled = -1), $sys.setContext(this.context), this.callback(events));
    }
    this.#caughtUp = Math.max(this.#caughtUp, timeOfSpells);
    [this.#backlog, this.#turnOfBacklog] = [undefined, startOfTurn];
  }
  /** Whether the events have come after that time. There is no telling when the input has ended. */
  areNewerThan(time, events) {
    if (this.isOfThread || this.#events & EPOLLONESHOT) return false;
    // Input that never runs dry has had its share by now.
    if (this.#caughtUp === Infinity && this.#filledAt >= time && lastLook > time + MAX_REPEAT_TIME) return true;
    if (this.#newAt >= time) return true;
    if (this.#mayWaitForRoom() && lastLook < startOfTurn + MAX_REPEAT_TIME) return false;
    return this.#dryAt >= time && events === READABLE && !$sys.socketEvents(this.fd, POLLRDHUP);
  }
  /** One short read after a full one may only mean that the peer does. Once something has been sent, more input may be a new answer. */
  #mayWaitForRoom() {
    return this.#shortReads < 2 && this.#sendsWhenFilled === sends && !$sys.isAccepted(this.fd);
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
      watch.deliver(events);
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
let sends = 0;
const noteSent = () => void ([hasSent, sends] = [true, (sends + 1) | 0]);
/** A watch whose "turns" are infinite has ended this round, but for the rest of the batch. */
let endedRound = -1;
function serveNext() {
  const watch = nextWatch;
  ((nextWatch = undefined), $prelude.runJobs());
  if (watches[watch.fd] === watch) ($sys.setContext(watch.context), watch.callback(READABLE));
}
/** A watch has had a second turn in this round, so the kernel has been through all that were ready. */
let lappedRound = -1;
function serve(event, round) {
  if (!(hasLeftovers = event >= 0)) return;
  const watch = watches[Math.floor(event / 65536)];
  if (!watch) return true;
  if (round === watch.round) lappedRound = round;
  [watch.turns, watch.round] = [round && round === watch.round && watch !== jobWatch ? watch.turns + 1 : 1, round];
  [lastRound, lastTurns] = [round, watch.turns];
  if (watch.pass < 0) watch.pass++;
  else if (turnTask && watch !== jobWatch) watch.pass = watch.pass === pass ? ++pass : pass;
  noteRecent(watch);
  if (watch.isOfThread && $prelude.engineLeads()) watch.callInTask(event % 65536);
  else if (dueBy && lastLook > dueBy + PATIENCE && watch.areNewerThan(dueBy, event % 65536)) leftOutAfter = dueBy;
  else watch.deliver(event % 65536);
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
$prelude.pollWith((timeout, round, hasImmediates, onlyOfBatch, timeoutsDueBy) => {
  [polling.hasImmediates, dueBy] = [!!hasImmediates, timeoutsDueBy];
  noteLook(false);
  if (eagerWatches.length) Watch.endEagerReads();
  if (!round && !onlyOfBatch && !dueBy) [startOfTurn, timeOfRepeats, repeatsOfTurn] = [lastLook, 0, 0];
  const needsAll = !!dueBy && !!round && round !== lappedRound && isCrowded();
  if (!round && !onlyOfBatch) for (isPollStale = hasLeftovers; recent.length;) recent.pop();
  if (!round) [hasSent, isPollDue, polling.round] = [hasSent && !!onlyOfBatch, false, 0];
  else if (round !== polling.round) {
    const event = $sys.nextEvent(0, true);
    if (event >= 0) return serve(event, round);
    isPollDue ? (isPollDue = false) : (polling.round = round);
  } else if (arrivals && !needsAll) {
    // Another batch may only make the burst larger, so that more connections end than their pool keeps.
    const event = $sys.nextEvent(0, true);
    if (event >= 0 || !othersHaveMore()) return serve(event, round);
  }
  onlyOfBatch = !needsAll && (onlyOfBatch || (hasSent && hasImmediates) || round === endedRound);
  const event = $sys.nextEvent(timeout, onlyOfBatch);
  if (timeout) noteLook(true);
  if (!onlyOfBatch && !(round && event >= 0)) polling.count = (polling.count + 1) | 0;
  return serve(event, round);
});

const jobs = $prelude.newPrivateMap();
let [jobCount, jobWatch] = [0];
const withFile = callback => number => callback($sys.takeFile(number)[1]);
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
  $sys.setContext(undefined);
  if (awaitsSignal) ($prelude.afterPoll(endWholeTurn), (awaitsSignal = false));
  return jobs.size < before;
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
function watchJobs() {
  const fd = $sys.jobSignal();
  const watch = new Watch(fd, takeJobs).inBackground();
  return fd >= 0 && !watch.want(READABLE) && (((jobWatch = watch).context = undefined), true);
}
/**
 * Calls back after what is one turn in Bun: an event of each descriptor that is ready, and the results of the threads.
 * The task gets how many such turns it has been. Only one may wait. Returns whether it will.
 */
function afterWholeTurn(task) {
  if (!jobWatch && !watchJobs()) return false;
  [firstPass, awaitsSignal, turnTask] = [++pass, true, task];
  return ($sys.setJobSignal(), true);
}
function endWholeTurn() {
  const task = turnTask;
  ((turnTask = undefined), task(Math.min(pass - firstPass + 1, MAX_TURNS + 2)));
}
/** Returns its id, unless it has failed. */
function addJob(callback, args) {
  if (!jobWatch && !watchJobs()) return void $prelude.soon(callback, -24);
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
  afterWholeTurn,
  inThread,
  awaitFileJob,
  peekAtLatestJob,
  countOfJobs,
  someJob,
  noteSent,
  polling,
};
