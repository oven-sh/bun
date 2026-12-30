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
$prelude.hooks.urgeArrivals = () => (areLate = arrivals > 0) && !isPollStale && !isBatchFull() && !othersHaveMore();

// A turn of Bun has an event of each descriptor that is ready, with up to eleven reads of 512 KB. So have those of a server's clients.
// With less, more of their requests would be half done at a time. Other descriptors have smaller events, which is fairer and saves memory.
// Only a timeout could tell. So before one fires, each descriptor gets the rest of its share: what Bun's event would have been, and no more.

/** When the loop has last looked for input, in milliseconds. */
let lastLook = 0;
/** When this turn has first done so. */
let startOfTurn = 0;
const [READ_SIZE, READ_SIZE_OF_BUN] = [65536, 524288];
/** Of a share. The small ones stand for Bun's first read, and the others have its size. */
const [SMALL_READS, MAX_READS] = [8, 18];
/** After such a read, uSockets reads again, up to so many times. */
const [NEARLY_WHOLE, MAX_REPEATS] = [READ_SIZE_OF_BUN - 24 * 1024, 10];
/** Enough to keep a client from counting as idle. It has the end of a record of TLS. */
const SIGN_OF_LIFE = 20 * 1024;
/** With so many events, uSockets reads each socket once. The other is the size of "batch" in StaticLoop.cpp. */
const [BUSY_BATCH, FULL_BATCH] = [25, 256];
const isBatchFull = () => $sys.sizeOfBatch() === FULL_BATCH;
/** While timeouts wait for what has arrived: a time by which they were due. Otherwise zero. */
let dueBy = 0;
/** Changes with each round, and each event that belongs to a share. If a watch comes again before that, all have had theirs. */
let progress = 0;
/** Whether a share has yet to end, of a watch in this batch. */
let owesMore = false;
/** Such an event comes again with the next poll. */
let leftOutAfter = 0;
$prelude.hooks.hasLeftOutAfter = time => leftOutAfter === time;
let nextWatch;
/** Changes when a busy descriptor has another event. That would be the next turn in Bun, while a round has several. */
let pass = 0;
/** See afterWholeTurn. */
let [firstPass, awaitsSignal, turnTask] = [0, false];

/** How much is left of the downloads that this step has not kept up with, and that may end soon. */
let arrears = 0;
/** What a download can get in the refills of one turn, and the most that they are made for. */
const [MOST_OF_REFILLS, MAX_ARREARS] = [6 * READ_SIZE_OF_BUN, 12 * READ_SIZE_OF_BUN];
$prelude.hooks.beginStep = () => void (arrears = 0);
$prelude.hooks.needsRefill = () => arrears > 0 && arrears <= MAX_ARREARS;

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
  /** Of a download: how much of its body may yet come. Between two of those it is zero. */
  restOfBody = 0;
  /** Those that wait for their task. */
  #arrived = 0;
  /** When it has had its last two events, and a time at which it had none at all. */
  #servedAt = 0;
  #servedBefore = 0;
  #newAt = 0;
  /** The "dueBy" of its latest share, and how many events that has had. */
  #shareOf = 0;
  #shared = 0;
  /** The round of its last event, if the callback has left that for another. */
  #putOffIn = 0;
  /** The large reads of a share may take as long as it has gone without any. So a stream that is served in each turn gets none. */
  #largeUntil = 0;
  /** Whether the next read has Bun's size. */
  #readsMuch = false;
  /** The "progress" at its latest event. */
  progress = -1;
  /** How many reads have not filled the room since one has, up to two. */
  #shortReads = 2;
  /** Only for a socket, since the requests for a pipe's answers may not be counted. */
  #sendsWhenFilled = -1;
  /** Of a client: when its last event with a large read has ended, or -1 during one. */
  #endOfLarge = 0;
  constructor(fd, callback) {
    this.fd = fd;
    this.callback = callback;
    this.isOfClient = $sys.isAccepted(fd);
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
    return ((this.#newAt = $prelude.clock(1)), this);
  }
  /** Bun reads at the end of this callback, without a poll. So that comes before timeouts, unless they are waiting already. */
  noteEagerRead() {
    if (!$prelude.timeoutsWait()) this.#newAt = 0;
  }
  /** Returns bytes, which are empty at the end, or an errno. */
  read(isSocket) {
    if (this.isOfClient) return this.#readClient();
    const queued = this.#readsMuch ? Math.min($sys.queuedInput(this.fd), READ_SIZE_OF_BUN) : 0;
    const result = queued > READ_SIZE ? readMuch(this.fd, queued, isSocket) : $sys.readSome(this.fd, isSocket);
    const isFull = typeof result !== "number" && result.length >= READ_SIZE;
    if (isFull && isSocket) this.#sendsWhenFilled = sends;
    return (this.noteRead(isFull), result);
  }
  #readClient() {
    $prelude.beforeInput();
    const end = this.#endOfLarge;
    // In Bun, such a timeout or immediate comes before any more input. It may finish the requests of the last event.
    if (end > 0 && ($prelude.hasTimeoutBy(end) || (end > startOfTurn && polling.hasImmediates)))
      return readMuch(this.fd, SIGN_OF_LIFE, true);
    const result = $sys.readClient(this.fd);
    if (typeof result !== "number" && result.length > SIGN_OF_LIFE) this.#endOfLarge = -1;
    return result;
  }
  noteRead(mayHaveMore) {
    if (mayHaveMore) owesMore = true;
    [this.#readsMuch, this.#shortReads] = [false, mayHaveMore ? 0 : this.#shortReads ? 2 : 1];
  }
  /** Whether the event of a client goes on after a read of that size, which so many have come before. */
  readsAgain(size, count) {
    return size >= NEARLY_WHOLE && this.isOfClient && count < MAX_REPEATS && $sys.sizeOfBatch() < BUSY_BATCH;
  }
  /** Whether it is a client that has had its event of this turn. */
  get hasHadTurn() {
    return this.isOfClient && this.#servedAt >= startOfTurn;
  }
  /** The kernel has kept it until it had input. Otherwise all of a burst would be accepted before any is answered. */
  static readAccepted(fd) {
    const watch = watches[fd];
    if (watch && watch.#events & READABLE && $sys.socketHasData(fd)) (watch.deliver(READABLE), $prelude.runJobs());
  }
  deliver(events) {
    [this.#servedBefore, this.#servedAt, this.#putOffIn] = [this.#servedAt, lastLook, 0];
    ($sys.setContext(this.context), this.callback(events));
    if (this.#endOfLarge < 0) this.#endOfLarge = $prelude.clock(1);
  }
  /** The callback takes nothing of this event. If there is another round, that has it again. */
  putOff() {
    this.#putOffIn = polling.round;
  }
  /** Whether the events belong to its share for timeouts that were due by that time. */
  takesForShare(time, events) {
    if (this.#newAt >= time && !this.isOfThread) return false;
    if (this.#shareOf !== time)
      (this.#beginShare(), ([this.#shareOf, this.#shared] = [time, +(this.#servedAt >= time)]));
    else if (this.#putOffIn && this.#putOffIn !== polling.round) return true;
    return (!this.#shared || this.#goesOn(this.#shared, events)) && (this.#shared++, true);
  }
  #beginShare() {
    this.#largeUntil = 2 * lastLook - this.#servedBefore;
  }
  #goesOn(count, events) {
    // That thread does not wait for the loop.
    if (this.isOfThread && count < MAX_TURNS) return true;
    const hasEnded = () => !!(events & (FAILED | HUNG_UP) || $sys.socketEvents(this.fd, POLLRDHUP));
    // The end of the input and that of the descriptor are events of their own here.
    if (this.#shortReads && !this.#mayWaitForRoom()) return count < MAX_READS + 2 && hasEnded();
    if (count < SMALL_READS) return true;
    const hasTime = $prelude.clock(1) < this.#largeUntil;
    return (this.#readsMuch = hasTime && count < MAX_READS && $sys.sizeOfBatch() < BUSY_BATCH);
  }
  /** One short read after a full one may only mean that the peer does. Once something has been sent, more input may be a new answer. */
  #mayWaitForRoom() {
    return this.#shortReads < 2 && this.#sendsWhenFilled === sends;
  }
  callInTask(events) {
    if (this.#arrived) this.turns = Infinity;
    else ($prelude.afterPoll(Watch.#call, this), arrivals++);
    [this.#arrived, areLate] = [events, areLate || !!this.round];
  }
  static #call(watch) {
    const events = watch.#events && watch.#arrived & (watch.#events | FAILED | HUNG_UP);
    const isLate = areLate;
    watch.#beginShare();
    [watch.#arrived, areLate] = [0, --arrivals > 0 && areLate];
    if (!events) return;
    $prelude.isRefill() ? watch.#takeChunk(events) : watch.#takeStep(events, isLate);
    if (isLate && watch.#isBehind() && watch.restOfBody <= MOST_OF_REFILLS) arrears += watch.restOfBody;
  }
  /** Whether it has had a full read of a body, or so much has piled up that it pauses until the jobs have run. */
  #isBehind() {
    return this.restOfBody > 0 && (this.#shortReads < 2 || !this.#events);
  }
  /** As in Bun, a refill has one chunk, so that other tasks get as far. A long download would gain nothing by it. */
  #takeChunk(events) {
    const isBehind = this.#isBehind();
    if (!isBehind || this.restOfBody <= MOST_OF_REFILLS) ((this.#readsMuch = isBehind), this.deliver(events));
  }
  #takeStep(events, isLate) {
    for (let isSlow = false, count = 1; events; count++) {
      this.deliver(events);
      if (!isLate || !this.#isSource || !this.#events || !this.#goesOn(count, 0)) return;
      // Without the jobs, the input that has piled up becomes one chunk, as in Bun.
      if (isSlow && events === READABLE && this.#eventsByNow(POLLRDHUP) === READABLE) continue;
      const start = $prelude.clock(1);
      $prelude.runJobs();
      isSlow = $prelude.clock(1) > start + SLOW_JOBS;
      events = this.#eventsByNow(0);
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
    // A connection goes through here between two answers.
    return ((this.#isSource = isSource), (this.restOfBody = 0), this);
  }
  /** A body without a length may end soon, until it has had the nine chunks of a turn. */
  noteBody(left, received) {
    this.restOfBody = left ?? (received < 9 * READ_SIZE_OF_BUN ? MOST_OF_REFILLS : Infinity);
  }
  inBackground() {
    return this.expect(false).hold(false);
  }
  /** Whether it keeps the process alive while it wants something. */
  hold(isHeld) {
    return (isHeld === this.#isHeld || this.#change(this.#events, isHeld), this);
  }
}
function readMuch(fd, size, isSocket) {
  const room = Buffer.allocUnsafeSlow(size);
  const count = $sys.readInput(fd, room, size, -1, isSocket);
  return count < 0 ? count : count < size ? Buffer.from(room.subarray(0, count)) : room;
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
function serve(event, round) {
  if (!(hasLeftovers = event >= 0)) return;
  const watch = watches[Math.floor(event / 65536)];
  if (!watch) return true;
  if (round !== lastRound) progress = (progress + 1) | 0;
  [watch.turns, watch.round] = [round && round === watch.round && watch !== jobWatch ? watch.turns + 1 : 1, round];
  [lastRound, lastTurns] = [round, watch.turns];
  if (watch.pass < 0) watch.pass++;
  else if (turnTask && watch !== jobWatch) watch.pass = watch.pass === pass ? ++pass : pass;
  noteRecent(watch);
  const events = event % 65536;
  if (watch.isOfThread && $prelude.engineLeads()) watch.callInTask(events);
  else if (!dueBy) watch.deliver(events);
  else if (watch.takesForShare(dueBy, events)) ((progress = (progress + 1) | 0), watch.deliver(events));
  // The one would not come again, and the other only makes tasks.
  else if (watch.events & EPOLLONESHOT || watch === jobWatch) watch.deliver(events);
  else leftOutAfter = dueBy;
  if (nextWatch) serveNext();
  if (round && watch.turns === Infinity) endedRound = round;
  if (round && dueBy) return watch.progress !== progress && ((watch.progress = progress), true);
  return watch.turns < MAX_TURNS || round === endedRound;
}
const polling = {
  /** The round that has fetched the batch, or zero if that was the poll of a turn. */
  round: 0,
  /** Changes with each poll of a turn, and each that finds nothing. */
  count: 0,
  hasImmediates: false,
};
/** A round makes up for small events. Those of a client are whole, so it only gets a second one as its share before a timeout. */
function nextOfRound(onlyOfBatch) {
  for (;;) {
    let event = $sys.nextEvent(0, true);
    if (event < 0 && !onlyOfBatch) [event, onlyOfBatch] = [$sys.nextEvent(0, false), true];
    const watch = event >= 0 && !dueBy && watches[Math.floor(event / 65536)];
    // What is left out has to come again with the next poll.
    if (!watch || !watch.hasHadTurn || watch.events & EPOLLONESHOT) return event;
  }
}
$prelude.hooks.pollBatch = () => serve($sys.nextEvent(0, true));
let isPollDue = false;
$prelude.hooks.beforePoll = () => void ([isPollDue, polling.round] = [true, 0]);
$prelude.pollWith((timeout, round, hasImmediates, onlyOfBatch, timeoutsDueBy) => {
  [polling.hasImmediates, dueBy] = [!!hasImmediates, timeoutsDueBy];
  lastLook = $prelude.clock(1);
  if (dueBy && round) {
    let event = $sys.nextEvent(0, true);
    if (event < 0 && (owesMore || isBatchFull()))
      [owesMore, polling.round, event] = [false, round, $sys.nextEvent(0, false)];
    if (event >= 0) return serve(event, round);
  }
  if (!round && !onlyOfBatch) for ([startOfTurn, isPollStale] = [lastLook, hasLeftovers]; recent.length;) recent.pop();
  if (!round) [hasSent, isPollDue, polling.round] = [hasSent && !!onlyOfBatch, false, 0];
  else if (round !== polling.round) {
    const event = nextOfRound(true);
    if (event >= 0) return serve(event, round);
    isPollDue ? (isPollDue = false) : (polling.round = round);
  } else if (arrivals) {
    // Another batch may only make the burst larger, so that more connections end than their pool keeps.
    const event = nextOfRound(true);
    if (event >= 0 || !othersHaveMore()) return serve(event, round);
  }
  onlyOfBatch ||= (hasSent && hasImmediates) || round === endedRound;
  const event = round ? nextOfRound(onlyOfBatch) : $sys.nextEvent(timeout, onlyOfBatch);
  if (timeout) lastLook = $prelude.clock(1);
  if (!onlyOfBatch && !(round && event >= 0)) polling.count = (polling.count + 1) | 0;
  return serve(event, round);
});

/** One with a "call" is that of files.js, which has neither "args" nor "peek" and needs no closure. */
const jobs = $prelude.newPrivateMap();
let [jobCount, jobWatch] = [0];
const withFile = callback => number => callback($sys.takeFile(number)[1]);
/** Only a thread can find a pipe in the place of a Blob's file. */
const nameOnThread = ({ name }) => (name === "readPart" ? "awaitPart" : name);
const argumentsOf = job => (job.call ? [nameOnThread(job), job.call.file, job.call.other] : job.args);
let endFileJob;
const endWithFile = job => ((job.reply = $sys.takeFile(job.reply)[1]), endFileJob(job));
/** Returns whether any had finished. A task leaves the signal to the next poll. */
function takeJobs(isOfPoll, isOfTask = false) {
  const before = jobs.size;
  try {
    // The signal may come after its job has been taken.
    for (let done = $sys.takeJob(!isOfTask); done; done = jobs.size && $sys.takeJob(false)) {
      const job = jobs.get(done[0]);
      let [task, value] = [job.callback, done[1]];
      if (job.call) [job.reply, task, value] = [value, done.length > 2 ? endFileJob : endWithFile, job];
      else if (done.length <= 2) task = withFile(task);
      $sys.setContext(job.context);
      if (isOfTask) $prelude.post(task, value);
      else isOfPoll ? $prelude.afterPoll(task, value) : $prelude.soon(task, value);
      (jobs.delete(done[0]), $prelude.hold(-1));
      if (!job.call) job.peek?.(done[1]);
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
/** As in `EventLoop::tick`, what the threads have finished by the end of a task comes before its immediates. */
function refillTasks() {
  if (jobs.size && !awaitsSignal) $prelude.engineLeads() ? takeJobs(false, true) : $prelude.askForRefill();
}
$prelude.hooks.someJobHas = (test, most) => {
  if (jobs.size > most) return true;
  const passes = x => (!$prelude.isTypedArray(x) && Array.isArray(x) ? x.some(test) : test(x));
  let found = false;
  jobs.forEach(job => {
    const args = argumentsOf(job);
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
function addJob(job) {
  if (!jobWatch && !watchJobs()) return;
  job.context = $sys.context();
  jobs.set(++jobCount, job);
  return ($prelude.hold(1), jobCount);
}
const EMFILE = -24;
/** As in "inThread(result => {}, $sys.sync, fd)". The function must not touch a Handles. */
function inThread(callback, native, ...args) {
  if (!addJob({ call: undefined, callback, args, context: undefined, peek: undefined }))
    $prelude.soon(callback, EMFILE);
  else $sys.startJob(jobCount, native, ...$prelude.elementsOf(args));
}
/** The same for a call on a file. All of them have one callback, which gets the job. If its reply comes soon, this returns that and does not call back. See awaitOrAdd in StaticLoop.cpp. */
function awaitFileJob(job, place, end) {
  endFileJob = end;
  const { file, other, a, b, c, d } = job.call;
  const id = addJob(job);
  if (!id) return void ((job.reply = EMFILE), $prelude.soon(end, job));
  const reply = $sys.awaitJob(place, id, $sys.fileJob, nameOnThread(job), file, other, a, b, c, d);
  if (reply) (jobs.delete(id), $prelude.hold(-1));
  return reply;
}
const countOfJobs = () => jobs.size;
/** The test gets the list of each one's arguments. */
function someJob(test) {
  let found = false;
  if (jobs.size) jobs.forEach(job => void (found ||= test(argumentsOf(job))));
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
  refillTasks,
  countOfJobs,
  someJob,
  noteSent,
  polling,
};
