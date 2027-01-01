// Reads stdin, a pipe, a terminal, a socket or a device for a stream, as FileReader.rs and PosixBufferedReader in PipeReader.rs.
// When Bun reads, and when it waits, decides which input a program gets, which is left for others, and when the process ends.

const { Watch, READABLE, FAILED, HUNG_UP, countOfJobs, someJob, polling } = require("./loop");
const { TERMINAL, guardOf, unguard } = require("./pipes");
const { joinOwned } = require("./interfaces");
const { DONE, react, Deferred } = require("./readable");

/** As "FileType". A file is what cannot be waited for. */
const [FILE, PIPE, NONBLOCKING_PIPE, SOCKET] = [0, 1, 2, 3];
const [NOT_STARTED, FLOWING, PAUSED] = [0, 1, 2];
/** The upper bits of a mode. */
const [S_IFIFO, S_IFDIR, S_IFSOCK] = [1, 4, 12];
/** What a read gives instead of bytes. */
const [END, EPERM, EAGAIN, EISDIR] = [0, -1, -11, -21];
const [HIGH_WATER_MARK, USUAL_PIPE, LONGEST_READ, SHORT_READ] = [2 ** 14, 2 ** 16, 2 ** 18, 2 ** 12];
/** Since one has let the loop have a turn. */
let pullsOfFiles = 0;
/** The readers of stdin that wait for an event. Bun.file(0) makes more than one. */
const rivals = [];
/** Whether a job with these arguments reads stdin, as that of Bun.stdin.text() does. See "request" in files.js. */
const readsInput = args =>
  (args[0] === "awaitPart" || args[0] === "readFile") && (args[1] === 0 || args[1] === "/dev/stdin");
const isStandardTarget = target => typeof target === "number" && target < 3;
const failure = (errno, syscall, fd) => require("./errors").systemError(errno, syscall, undefined, undefined, fd);

const READS_PER_TURN = 4;
/** A turn of the loop has so many reads, and then the bytes that are queued by then. */
class TurnBudget {
  #turn;
  #reads = 0;
  #owed = 0;
  /** How many of the queued bytes a read may take. */
  share(queued) {
    const turn = $sys.turnOfLoop();
    if (turn !== this.#turn) [this.#turn, this.#reads] = [turn, 0];
    return this.#reads++ <= READS_PER_TURN ? (this.#owed = queued) : Math.min(this.#owed, queued);
  }
  charge(count) {
    this.#owed -= count;
  }
}

const [GRACE_PERIOD, GRACE_BYTES, BYTES_PER_PERIOD, BULK] = [20, 2 ** 21, 2 ** 17, USUAL_PIPE / 2];
/**
 * A reader empties a pipe faster than its writer wakes up to fill it again. After unref(), that alone must not cut the input short.
 * So this keeps the process alive while input that is wanted comes in bulk. Its budget is never renewed, since the writer may never stop.
 */
class Grace {
  #budget = GRACE_BYTES;
  #hasInput;
  #isWanted;
  #isInBulk = false;
  /** The bytes of this period. */
  #count = 0;
  #timer;
  constructor(hasInput, isWanted) {
    [this.#hasInput, this.#isWanted] = [hasInput, isWanted];
  }
  get isPossible() {
    return this.#isInBulk;
  }
  /** The first period does not end it, so the writer has a whole one after this turn. */
  update() {
    if (!this.#isInBulk) return;
    if (!this.#isWanted()) this.#timer?.unref();
    else if (this.#timer) this.#timer.ref();
    else ((this.#count = BULK), this.#wait());
  }
  /** Nothing tells it when a listener is removed. Returns whether it has only now let go of the process for that. */
  letsGo() {
    return !!this.#timer?.hasRef() && !this.#isWanted() && (this.#timer.unref(), true);
  }
  /** Whether the input is ready. It blocks for up to a period, in case the writer has yet to wake up. */
  awaitsInput() {
    for (let n = 0; n < GRACE_PERIOD && !this.#hasInput(); n++) Bun.sleepSync(1);
    return this.#hasInput();
  }
  #wait() {
    if (this.#budget < BYTES_PER_PERIOD) return;
    this.#budget -= BYTES_PER_PERIOD;
    this.#timer = setTimeout(() => {
      this.#isInBulk = this.#count >= BULK || this.#hasInput();
      [this.#timer, this.#count] = [undefined, 0];
      if (this.#isInBulk && this.#isWanted()) this.#wait();
    }, GRACE_PERIOD);
  }
  charge(count) {
    this.#isInBulk ||= count >= BULK;
    if (!this.#timer) return;
    this.#count += count;
    if ((this.#budget -= count) <= 0) this.end();
  }
  end() {
    if (this.#timer) this.#timer = void clearTimeout(this.#timer);
  }
}

/** Less than that may be an answer that is meant for the next reader. */
const BACKLOG = 2 ** 10;
const queuedAfterMoment = fd => ($sys.sleepFor(1), $sys.queuedInput(fd));
/** Whether its writer is far ahead, or still writing. It blocks for up to two milliseconds. */
function isBeingFilled(fd) {
  const queued = $sys.queuedInput(fd) || queuedAfterMoment(fd);
  return queued >= BACKLOG || (queued > 0 && queuedAfterMoment(fd) > queued);
}

/** In milliseconds. Work that takes no longer is done before Bun's first poll. */
const QUICK_WORK = 4;

/** This is also the "$bunNativePtr" of its stream, for process.stdin and internal/streams/native-readable. */
class FileReader {
  #feed;
  #fd = -1;
  #type = FILE;
  #isTerminal = false;
  #guard;
  #watch;
  #budget = new TurnBudget();
  #grace = new Grace(
    () => $sys.inputEvents(this.#fd) > 0,
    () => this.#isWanted(),
  );
  #watchesExit = false;
  /** A function, while process.stdin has the lock. That one reads even if nothing listens. */
  hasListeners;
  /** The position in a file, and the size that it had. */
  #at = 0;
  #size = 0;
  #limit = Infinity;
  #toSkip = 0;
  /** A file that Bun gives in one chunk comes in one. A larger one on stdin comes in smaller chunks, which takes far less memory. */
  #chunkSize = LONGEST_READ;
  #flow = NOT_STARTED;
  /** By the flow, or because it has buffered enough. */
  #isPaused = false;
  /** Bun asks for one event at a time. The watch stays on meanwhile, which saves calls of the kernel. */
  #isArmed = false;
  /** The count of polls at that time. */
  #armedAt = 0;
  #isArmedByTask = false;
  #lateRound = 0;
  /** The time of Bun's first poll, or zero if that is over. */
  #firstPoll;
  #isHeld = true;
  /** The release of a lock has let go of the process, and not process.stdin. */
  #isReleased = false;
  /** Whether a read of its stream waits. Otherwise it only reads ahead. */
  #isAwaited = false;
  #isRival = false;
  #lastCount = 0;
  /** While it delivers all that there was. A stream pulls again at once, and need not ask the kernel. */
  #isDrained = false;
  #hasFailed = false;
  #isAbandoned = false;
  isDone = false;
  /** That of a read, until a pull gets it. */
  #error;
  #buffered = [];
  #bufferedSize = 0;
  #pending;
  /** What the last pull is to fill, if anything. */
  #view;
  /** The handle of the engine's stream, once that has taken over. */
  #successor;
  onClose;
  /** Gives a chunk to a read of the stream and returns true, if one waits. */
  offer;
  /** Takes a FileFeed. */
  constructor(feed) {
    this.#feed = feed;
  }

  start() {
    const { target } = this.#feed;
    const isStandard = isStandardTarget(target);
    const fd = (this.#fd = isStandard ? $sys.openInput(target) : this.#feed.takeDescriptor());
    if (fd !== target) this.#guard = guardOf(fd);
    this.#watch = new Watch(fd, events => this.#onEvent(events)).hold(this.#isHeld);
    const [errno, mode, size] = $sys.statusOfInput(fd);
    const kind = mode >> 12;
    if (errno || kind === S_IFDIR) throw (this.#close(), failure(errno || EISDIR, "fstat", errno ? fd : undefined));
    this.#isTerminal = isStandard && $sys.streamKind(fd) === TERMINAL;
    const isNonblocking = (this.#isTerminal || !isStandard) && $sys.isNonblocking(fd);
    if (kind === S_IFSOCK) this.#type = SOCKET;
    else if (kind === S_IFIFO || this.#isTerminal || (isNonblocking && this.#canBePolled()))
      this.#type = isNonblocking ? NONBLOCKING_PIPE : PIPE;
    this.#size = size;
    if (this.#type !== FILE && !isStandard) $optional("./module-graphs")?.own(this, reader => reader.#abandon());
    if (this.#type === FILE && (!size || size > LONGEST_READ)) this.#chunkSize = USUAL_PIPE;
    [this.#at, this.#toSkip, this.#limit] = this.#feed.extent(this.#type === FILE);
    this.#flow = FLOWING;
    if (this.#limit) this.#arm();
    return HIGH_WATER_MARK;
  }
  /**
   * The next chunk, false at the end, or a promise of either. The closer is a list, which tells that a chunk is the last.
   * If there is a view, a chunk that fits goes into that, and its length takes its place.
   */
  pull(view, closer) {
    const size = (this.#view = view)?.length ?? this.#chunkSize;
    if (this.#isTerminal) $prelude.askForKeys();
    let bytes = this.drain();
    if (!bytes && !this.isDone && !this.#isArmed && this.#flow !== PAUSED) {
      if (this.#mustYield()) return this.#pullLater(view, closer);
      this.#isDrained && !view ? this.#arm() : (bytes = this.#readForPull(size));
      this.#isDrained = false;
    }
    if (this.#isAbandoned) return new Deferred().promise;
    if (bytes) return ((closer[0] = this.isDone && !this.#error), this.#fitted(bytes));
    if (!this.isDone) return (this.#pending = new Deferred()).promise;
    const error = this.#error;
    if (!error) return false;
    throw ((this.#error = undefined), error);
  }
  /**
   * Any other device takes no turns, as in Bun, since each event in between might start one more stream.
   * After the first, its chunks are so large that a CompressionStream gives them to a thread. The loop runs meanwhile, as in Bun.
   */
  #isFileOnStdin() {
    return this.#type === FILE && this.#feed.target === 0;
  }
  /** A file never makes it wait, and may be endless. Timers and other input get their turn in between. */
  #mustYield() {
    return this.#isFileOnStdin() && ++pullsOfFiles > READS_PER_TURN;
  }
  /** Calls it unless the pull that waits has been answered or paused by then. */
  #afterTurn(f) {
    const pending = this.#pending;
    $prelude.soon(() => {
      pullsOfFiles = 0;
      if (this.#pending === pending && !this.isDone && this.#flow !== PAUSED) f();
    });
  }
  #pullLater(view, closer) {
    const pending = (this.#pending = new Deferred());
    this.#afterTurn(() => {
      try {
        this.#takePending().resolve(this.pull(view, closer));
      } catch (error) {
        pending.reject(error);
      }
    });
    return pending.promise;
  }
  #fitted(bytes) {
    return bytes.length <= this.#view?.length ? (this.#view.set(bytes), bytes.length) : bytes;
  }
  /** What has been read with no pull waiting for it, if anything. */
  drain() {
    if (!this.#bufferedSize) return;
    this.#bufferedSize = 0;
    return this.#buffered.length > 1 ? joinOwned(this.#buffered.splice(0)) : this.#buffered.pop();
  }
  updateRef(isHeld) {
    this.#isReleased = false;
    this.#hold(isHeld);
    // The caller may be about to add or remove a listener.
    if (!isHeld && this.#grace.isPossible) react(DONE, () => this.#linger());
  }
  get isReleased() {
    return this.#isReleased;
  }
  noteRelease() {
    this.#isReleased ||= this.#isHeld;
    [this.#isAwaited, this.hasListeners] = [false, undefined];
    this.#hold(false);
  }
  /** After a release, the process only stays while a read waits. */
  noteReads(isWaiting) {
    this.#isAwaited = isWaiting;
    this.#isReleased ? this.#hold(isWaiting) : this.#linger();
  }
  #hold(isHeld) {
    this.#isHeld = isHeld;
    this.#successor ? this.#successor.updateRef(isHeld) : this.#watch?.hold(isHeld);
    this.#linger();
  }
  #linger() {
    if (this.#isHeld || this.#isTerminal) return;
    if (!this.#isArmed || !this.#isAsked()) return void this.#grace.letsGo();
    this.#grace.update();
    if (!this.#lastCount || !this.#isWanted()) return;
    this.#watchExit();
  }
  #isWanted() {
    return this.hasListeners?.() ?? true;
  }
  #watchExit() {
    if (this.#watchesExit || this.#feed.target !== 0) return;
    this.#watchesExit = true;
    if ($sys.startupVariable("NODE_NO_WARNINGS") === "1") return;
    // There is no "beforeExit" with process.exit(), and its listeners may keep the process going.
    process.prependOnceListener("beforeExit", () => process.prependOnceListener("exit", () => this.#warnIfCutShort()));
  }
  /** Bun may well have read all of it. */
  #warnIfCutShort() {
    if (this.#isHeld || !this.#isArmed || !this.#isAsked() || !this.#isWanted() || $prelude.hooks.isQuiet?.()) return;
    const [fd, grace] = [this.#fd, this.#grace];
    // At its end it is ready too.
    if (grace.isPossible ? grace.awaitsInput() && $sys.queuedInput(fd) > 0 : isBeingFilled(fd))
      $prelude.printError("warn: exiting before the end of stdin, because unref() was called on it\n");
  }
  setFlowing(flows) {
    if (this.#successor) return this.#successor.setFlowing(flows);
    const flow = flows ? FLOWING : PAUSED;
    if (this.#flow === NOT_STARTED || this.#flow === flow) return;
    this.#flow = flow;
    if (!flows) return this.#pause();
    this.#isPaused = false;
    if (this.isDone || this.#isArmed || this.#hasFailed) return;
    if (this.#mustYield()) return void (this.#pending && this.#afterTurn(() => this.#readChunks(0, false)));
    const events = this.#type === PIPE && this.#limit ? $sys.inputEvents(this.#fd) : undefined;
    events === 0 ? this.#arm() : this.#readChunks(events ?? 0, false);
  }
  statusOfFile() {
    if (!this.isDone) return this.#feed.statusOfFile();
  }
  cancel() {
    this.onClose = undefined;
    this.#end();
  }

  /** A file of the engine's, with what has yet to be read. */
  realRest() {
    const { target } = this.#feed;
    const file = $inEngine("Bun.file")(this.#isTerminal || target === 0 ? target : this.#fd);
    return this.#limit < Infinity ? file.slice(this.#at, this.#at + this.#limit) : file.slice(this.#at);
  }
  /** Leaves the rest to that handle of the engine's, which has been started and released if this one has. */
  passTo(successor) {
    const isArmed = this.#isArmed;
    (this.#close(), (this.#successor = successor));
    this.#isReleased ? (this.#isReleased = false) : successor.updateRef(this.#isHeld);
    // That one waits for an event until it has been paused. This one would not.
    if (!isArmed) successor.setFlowing(false);
    successor.setFlowing(this.#flow !== PAUSED);
  }

  #canBePolled() {
    const errno = this.#watch.want(READABLE);
    return (this.#watch.want(0), errno !== EPERM);
  }
  #arm() {
    if (this.#isPaused || this.#type === FILE) return;
    const errno = this.#watch.want(READABLE);
    if (errno) return this.#fail(errno, "epoll_ctl");
    [this.#isArmed, this.#armedAt, this.#isArmedByTask] = [true, polling.count, $prelude.isInTask()];
    if (!this.#isRival && this.#feed.target === 0) ((this.#isRival = true), rivals.push(this));
    ($prelude.awaitNextPoll(), this.#linger());
  }
  #disarm() {
    this.#grace.end();
    if (this.#isRival) ((this.#isRival = false), rivals.splice(rivals.indexOf(this), 1));
    [this.#isArmed, this.#lateRound] = [false, 0];
    this.#watch?.want(0);
  }
  #pause() {
    ((this.#isPaused = true), this.#disarm());
  }
  /** Its Bun.ModuleGraph is gone. No read is answered any more. */
  #abandon() {
    [this.#pending, this.onClose, this.#isAbandoned] = [undefined, undefined, true];
    this.#close();
  }
  #close() {
    ((this.isDone = true), this.#disarm());
    if (this.#type !== FILE && this.#guard) $optional("./module-graphs")?.disown(this);
    if (this.#guard) this.#guard = void (unguard(this.#guard), $sys.closeDescriptor(this.#fd));
  }
  #takePending() {
    const pending = this.#pending;
    return ((this.#pending = undefined), pending);
  }
  #end() {
    (this.#close(), this.#takePending()?.resolve(false));
    if (!this.#bufferedSize) this.onClose = void this.onClose?.();
  }
  #fail(errno, syscall = this.#type === FILE ? "pread" : this.#type === SOCKET ? "recv" : "read") {
    const { target } = this.#feed;
    const fd = isStandardTarget(target) && this.#type === PIPE ? target : this.#fd;
    const error = failure(errno, syscall, syscall === "read" ? fd : undefined);
    this.#close();
    this.#pending ? this.#takePending().reject(error) : (this.#error = error);
  }

  #isAsked() {
    return this.#view ? !!this.#pending : this.#isAwaited;
  }
  /** Reading ahead must not take input that another stream or a thread has been asked for. */
  #givesWay() {
    // A file is read at a position of its own, and has no event that would make it try again.
    if (this.#type === FILE || this.#feed.target !== 0 || this.#isAsked()) return false;
    // The event comes again until the thread has taken the input.
    if (someJob(readsInput)) return ($sys.sleepFor(0.05), true);
    return rivals.length > (this.#isRival ? 1 : 0) && rivals.some(other => other.#isAsked());
  }
  /** Bytes, or else END or an errno. */
  #readOnce(most, isReady, wantsBuffer) {
    if (!this.#limit) return END;
    if (this.#givesWay()) return EAGAIN;
    const [fd, isFile] = [this.#fd, this.#type === FILE];
    // A read of a pipe may block, and one of a terminal stops a job in the background.
    if (!isFile && !isReady && !$sys.inputEvents(fd)) return EAGAIN;
    const queued = this.#queued(isReady);
    let wanted = queued < 0 ? most : queued;
    if (!isFile && wanted && (wanted = this.#budget.share(wanted)) <= 0) return EAGAIN;
    // The count of a terminal lacks the ^D that may end a line.
    wanted = Math.min(!wanted ? most : this.#isTerminal ? wanted + 1 : wanted, most, this.#limit, LONGEST_READ);
    const room = queued >= SHORT_READ ? $sys.roomFor(wanted) : undefined;
    const count = $sys.readInput(fd, room, wanted, isFile ? this.#at : -1, this.#type === SOCKET);
    if (count <= 0) return ((this.#hasFailed = count !== END && count !== EAGAIN), count);
    this.#limit -= count;
    this.#lastCount = count;
    if (isFile) [this.#at, this.#chunkSize] = [this.#at + count, this.#isFileOnStdin() ? USUAL_PIPE : LONGEST_READ];
    else (this.#budget.charge(count), this.#grace.charge(count));
    if (!room) return $sys.takeInput(wantsBuffer);
    if (count === wanted) return room;
    const bytes = $sys.copyOfBytes(room, 0, count) ?? room.slice(0, count);
    if (count > USUAL_PIPE) $sys.discardBytes(room, 0, count);
    return bytes;
  }
  /** How much there is to read, or less than zero. Devices do not tell, nor do the files of the kernel and those that grow. */
  #queued(isReady) {
    if (this.#type === FILE) return this.#size || this.#lastCount < SHORT_READ ? this.#size - this.#at : Infinity;
    // A copy of no more than that costs less than the question. The next read of a socket may be far longer.
    const limit = this.#type === PIPE ? USUAL_PIPE : SHORT_READ;
    return isReady && this.#lastCount <= limit ? -1 : $sys.queuedInput(this.#fd);
  }
  /** As "read_into". It only waits for an event if there was nothing. */
  #readForPull(size) {
    this.#isPaused = false;
    if (this.#hasFailed) return;
    for (;;) {
      const result = this.#readOnce(size < HIGH_WATER_MARK && this.#type !== FILE ? USUAL_PIPE : size, false, false);
      if (typeof result === "number") return void this.#stop(result);
      if (!this.#limit) this.#end();
      const bytes = this.#withoutSkipped(result);
      if (bytes) return bytes;
    }
  }
  #withoutSkipped(bytes) {
    const count = Math.min(this.#toSkip, bytes.length);
    this.#toSkip -= count;
    if (count < bytes.length) return count ? bytes.slice(count) : bytes;
  }
  #stop(reason) {
    reason === END ? this.#end() : reason === EAGAIN ? this.isDone || this.#arm() : this.#fail(reason);
  }
  /** Whether Bun would yet have to poll, and may end without. Until then, input that nobody wants is left for others. */
  #isPremature() {
    if (this.#firstPoll === 0) return false;
    const now = $prelude.clock(1);
    this.#firstPoll ??= polling.count <= 1 ? now + QUICK_WORK : 0;
    if (now < this.#firstPoll && !$prelude.isSureToPoll(countOfJobs()) && !(this.#isAsked() && this.#isWanted()))
      // The event comes again at once.
      return ($sys.sleepFor(0.05), true);
    return ((this.#firstPoll = 0), false);
  }
  #onEvent(events) {
    if (!this.#isHeld && (this.#grace.letsGo() || this.#isPremature())) return $prelude.awaitNextPoll();
    // Input that has missed the poll of this turn is for the next. The program may pause before that.
    // A read that has been waiting all along gets it at once, unless an immediate is next.
    const { round, count, hasImmediates } = polling;
    const isOverdue = this.#armedAt !== count && this.#isHeld && this.#isAsked() && !hasImmediates;
    if (round && !isOverdue && (this.#lateRound ||= round) === round) {
      // Bun polls between a task and the timeouts, but not between an event and those.
      if (this.#isArmedByTask) this.#watch.putOff();
      return $prelude.awaitNextPoll();
    }
    [this.#isArmed, this.#lateRound] = [false, 0];
    if (this.#isTerminal) $prelude.hurry();
    this.#readChunks(events, true);
  }
  /** As "read_chunks". There are no events unless it is known to be ready. */
  #readChunks(events, isInEvent) {
    const isPipe = this.#type === PIPE;
    for (let isReady = events > 0; ;) {
      const most = this.#type === FILE ? this.#chunkSize : LONGEST_READ;
      // It goes straight to process.stdin, which would have to make a Buffer of it.
      const wantsBuffer = isInEvent && this.#isAwaited && !!this.#pending && !!this.hasListeners;
      let bytes, reason;
      do {
        const result = this.#readOnce(most - (bytes?.length ?? 0), isReady, wantsBuffer);
        isReady = isPipe;
        if (typeof result === "number") reason = result;
        else [bytes, reason] = [bytes ? joinOwned([bytes, result]) : result, this.#limit ? undefined : END];
      } while (reason === undefined && !isPipe && bytes.length < most / 2);
      // A pull that the last chunk causes has to find it done.
      if (reason === END) this.#close();
      bytes &&= this.#withoutSkipped(bytes);
      const hasHungUp = events & (HUNG_UP | FAILED);
      const isAllOfPipe = isPipe && !this.#isTerminal && !hasHungUp && bytes?.length < LONGEST_READ;
      this.#isDrained = reason === EAGAIN || isAllOfPipe;
      const goesOn = !bytes || this.#deliver(bytes, isInEvent);
      this.#isDrained = false;
      if (reason !== undefined) return this.#stop(reason);
      if (this.isDone || !(goesOn || hasHungUp)) return;
      // A pipe has one read for each event, until its writer has gone.
      if (isPipe && !(hasHungUp && (events = $sys.inputEvents(this.#fd)))) return this.#arm();
    }
  }
  /** Returns whether it has room for more. */
  #deliver(bytes, isInEvent) {
    if (!this.#pending) {
      this.#buffered.push(bytes);
      this.#bufferedSize += bytes.length;
      return (this.#flow === FLOWING && this.#bufferedSize < HIGH_WATER_MARK) || (this.#pause(), false);
    }
    // The pieces of a paste are better shown together. Outside of raw mode, each line is one.
    if (this.#isTerminal && bytes.length < 256 && bytes[bytes.length - 1] !== 10) $prelude.noteKeys(bytes[0] >= 32);
    if (!isInEvent || !this.#bypassesPull(bytes)) this.#takePending().resolve(this.#fitted(bytes));
    // The program may pause it, or pull again, before it goes on.
    if (isInEvent) $prelude.runJobs();
    return true;
  }
  /** If a read takes the chunk, the stream would pull again at once, only to wait. The pull that waits stands for that one. */
  #bypassesPull(bytes) {
    if (!this.#isDrained || this.isDone || this.#view || !this.offer(bytes)) return false;
    if (this.#isTerminal) $prelude.askForKeys();
    this.#isDrained = false;
    return (this.#stop(EAGAIN), true);
  }
}

module.exports = { FileReader };
