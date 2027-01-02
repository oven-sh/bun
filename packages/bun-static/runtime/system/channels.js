// Byte streams over a socket, and TLS over any of them.
//
// Each calls its "owner": onOpen(), onData(bytes), onEnd(), onDrain(errno) and onClose(errno). Closing it calls nothing.
// onData also gets whether the event loop has called it, so that jobs may run.
// write(bytes) returns true, false if onDrain will follow, or an errno. The bytes must not change until then.
// An owner may also have onLoss(size), which hears of output that has waited and is dropped, even by closing.
// And it may have onProgress(), which hears when the socket has room for more of such output, before that is sent.
// One that has "closesAtFailure" may get the input that waits before it hears that the peer has refused its output.

const { Backlog, discard, isCrowded } = require("./backlogs");
const { READABLE, WRITABLE, FAILED, HUNG_UP, Watch, afterWholeTurn, noteSent } = require("./loop");

const [EBADF, EAGAIN, EPIPE, EPROTO, ENOTSOCK, ECONNRESET] = [-9, -11, -32, -71, -88, -104];
const pendingError = fd => -Math.max($sys.socketOption(fd, 1, 4, -1), 0);
const [TCP, TCP_INFO, TCP_CLOSE] = [6, 11, 7];
const isSocket = fd => $sys.socketOption(fd, 1, 3, -1) > 0;

const PLAIN = {};
/** For an optional method. One that the program has added to all objects does not count. */
const has = (o, key) => o[key] !== undefined && o[key] !== PLAIN[key];

/** After a write that returned false: the program may change its buffer before the rest is sent. */
function copyLast(channel, bytes) {
  if (channel.queue?.at(-1) === bytes) moveLast(channel, bytes);
}
/** So much may exist twice for a moment. */
const MAX_MOVED = 2 ** 20;
/** After a write that has to wait. */
function relieveHeap(channel) {
  const bytes = channel.queue.at(-1);
  if (bytes && !(bytes instanceof Backlog) && (bytes.length <= MAX_MOVED || isCrowded(bytes))) moveLast(channel, bytes);
}
/** In a backlog, the bytes take their own size and are freed when they are sent, as in uWebSockets. */
function moveLast(channel, bytes) {
  const { queue } = channel;
  if (queue.length === 1) [queue[0], channel.offset] = [new Backlog().add(bytes, channel.offset), 0];
  else if (queue.at(-2) instanceof Backlog) (queue.at(-2).add(bytes, 0), queue.pop());
  else queue[queue.length - 1] = new Backlog().add(bytes, 0);
}
/** So much more of the first part has been sent. Returns whether that was the rest of it. */
function advance(channel, count) {
  const first = channel.queue[0];
  const isSent = first instanceof Backlog ? !first.length : (channel.offset += count) >= first.length;
  return isSent && (channel.queue.shift(), (channel.offset = 0), true);
}
function dropQueue(channel, size) {
  for (const part of channel.queue) discard(part);
  [channel.queue, channel.offset] = [[], 0];
  if (size && has(channel.owner, "onLoss")) channel.owner.onLoss(size);
}
/** The owner may pause instead of hearing of the end of the input. That comes again when it resumes. It gets the size of what came with the end. */
const delaysEnd = (owner, size) => has(owner, "delaysEnd") && owner.delaysEnd(size);

/** As in uSockets, so many steps in each turn. Otherwise all the connections of a burst begin their work at once. */
const MAX_HANDSHAKES = 5;
let [handshakes, turnOfHandshakes, arePaced] = [0, 0, false];
/** Of those whose input waits for that. It goes first, so that a handshake ends before another begins. */
let lastParked;
function admitsHandshake() {
  const turn = $sys.turnOfLoop();
  if (!arePaced && turn !== turnOfHandshakes) [handshakes, turnOfHandshakes] = [0, turn];
  return handshakes++ < MAX_HANDSHAKES || !(arePaced ||= afterWholeTurn(resumeHandshakes));
}
function resumeHandshakes(turns) {
  const hadAny = !!lastParked;
  for (let n = 0; n < turns * MAX_HANDSHAKES && lastParked; n++) lastParked.channel.unpark();
  [handshakes, arePaced] = [(1 - turns) * MAX_HANDSHAKES, hadAny && afterWholeTurn(resumeHandshakes)];
}

/** By channel, the errno of output that has failed while there was input. Another try may give another one. */
let laterFailures;

class Channel {
  below = undefined;
  /** Whether a thread may send what is being written. See sendBehind. */
  posts = false;
  isHttp = false;
  queue = [];
  /** How much of the first has been sent, and how much of all has not. */
  offset = 0;
  unsent = 0;
  isPaused = false;
  hasEnded = false;
  wantsEnd = false;
  /** Whether a reset closes it while it does not read. */
  watchesInPause = false;
  /** Whether a reset first delivers the rest of the input, even in a pause, and is no error of the output that waits. */
  drainsOnReset = false;
  /** Whether its input is for a handshake that is paced, and its link in the list of those that wait. */
  isShakingHands = false;
  #parked;
  constructor(fd, owner, isConnecting) {
    this.fd = fd;
    this.owner = owner;
    this.isConnecting = isConnecting;
    this.watch = new Watch(fd, events =>
      this.isShakingHands && events === READABLE && !admitsHandshake() ? this.#park() : this.#onEvents(events),
    );
    if (isConnecting) this.watch.noteNew();
    this.isSocket = this.watch.takesStaleInput = !!isConnecting || isSocket(fd);
    this.#update();
    if (fd > 2) $optional("./module-graphs")?.own(this, channel => channel.close(false));
  }
  /** Whether native code may write to the descriptor. */
  get isReady() {
    return !this.unsent && !this.isConnecting && !this.wantsEnd;
  }
  #park() {
    if (this.#parked) return;
    const link = { channel: this, earlier: lastParked, later: undefined };
    if (lastParked) lastParked.later = link;
    ((lastParked = this.#parked = link), this.#update());
  }
  unpark() {
    if (!this.#parked) return;
    const { earlier, later } = this.#parked;
    if (earlier) earlier.later = later;
    later ? (later.earlier = earlier) : (lastParked = earlier);
    ((this.#parked = undefined), this.#update());
  }
  #update() {
    if (this.fd < 0) return;
    const input =
      this.hasEnded || (this.isPaused ? this.watchesInPause : this.#parked) ? FAILED : this.isPaused ? 0 : READABLE;
    const error = this.watch.want(this.isConnecting ? WRITABLE : input | (this.unsent ? WRITABLE : 0));
    // What cannot be watched is always ready.
    if (error === -1 ? input === READABLE : error)
      $prelude.soon(
        () => this.fd < 0 || (error === -1 ? (this.#onEvents(READABLE), this.#update()) : this.#finish(error)),
      );
  }
  #finish(errno) {
    this.close();
    this.owner.onClose(errno);
  }
  get #wouldLoseInput() {
    const { owner } = this;
    if (this.isPaused || this.hasEnded || !has(owner, "closesAtFailure") || !owner.closesAtFailure) return false;
    return $sys.socketHasData(this.fd);
  }
  /** Closing would lose what the peer sent before it left. If so, the output stays, and fails again after that input. */
  #putsOff(errno) {
    if (errno !== EPIPE && errno !== ECONNRESET) return false;
    if (!this.watch.isOfClient || !this.#wouldLoseInput) return false;
    // This makes another event certain, and an end of the input.
    $sys.socketShutDownInput(this.fd);
    return ((laterFailures ??= new WeakMap()).set(this, errno), true);
  }
  get #hasPutOffFailure() {
    return !!this.unsent && !!laterFailures?.has(this);
  }
  #flush(mayPutOff) {
    for (noteSent(); this.unsent;) {
      const first = this.queue[0];
      const count =
        first instanceof Backlog
          ? first.write(this.fd, this.isSocket)
          : $sys.writeSome(this.fd, first, this.offset, this.isSocket);
      if (count === EAGAIN) return false;
      if (count < 0) {
        const errno = laterFailures?.get(this) ?? count;
        if (mayPutOff && this.#putsOff(errno)) return false;
        return (dropQueue(this, this.unsent), (this.unsent = 0), errno);
      }
      this.unsent -= count;
      if (!advance(this, count)) return false;
    }
    if (this.wantsEnd && $sys.socketShutDown(this.fd) === ENOTSOCK) $prelude.soon(() => this.fd < 0 || this.#finish(0));
    return true;
  }
  /** The event comes again for as long as this does not close it. */
  #onReset() {
    const bytes = this.hasEnded ? EAGAIN : this.watch.read(this.isSocket);
    if (bytes === EAGAIN) this.#finish(pendingError(this.fd) || ECONNRESET);
    else if (typeof bytes === "number") this.#finish(bytes);
    else if (bytes.length) this.owner.onData(bytes, true);
    else this.#onEnd();
  }
  /** Even in a pause, passes on the next event of a connection that has been reset. Returns whether it has been. */
  readAfterReset() {
    const wasReset = this.fd >= 0 && $sys.socketOption(this.fd, TCP, TCP_INFO, -1) % 256 === TCP_CLOSE;
    return wasReset && (this.#onReset(), true);
  }
  #onEnd() {
    if (delaysEnd(this.owner, 0)) return;
    // That is no end of the peer's: the write may have taken the error of a reset.
    if (this.#hasPutOffFailure) this.#onEvents(WRITABLE);
    else if (this.wantsEnd && !this.unsent) this.#finish(0);
    else ((this.hasEnded = true), this.#update(), this.owner.onEnd());
  }
  #onEvents(events) {
    if (this.isConnecting) {
      const error = events & (FAILED | HUNG_UP) && pendingError(this.fd);
      if (error) return this.#finish(error);
      this.isConnecting = false;
      if (!this.unsent) this.#flush();
      return (this.#update(), this.owner.onOpen());
    }
    if (this.#hasPutOffFailure && !this.#wouldLoseInput) events = WRITABLE;
    if (this.watch?.isOfClient) return this.#onEventsOfClient(events);
    if (this.drainsOnReset && events & FAILED) return this.#onReset();
    if (this.isPaused && this.watchesInPause && !this.hasEnded && events & (FAILED | HUNG_UP)) {
      if (events & FAILED) return this.#finish(pendingError(this.fd));
      // Both sides have ended, and the input can still be read.
      ((this.watchesInPause = false), this.#update());
    }
    // Input comes first: a peer that refuses the rest of a request may have said why.
    if (events !== WRITABLE && !this.hasEnded && !this.isPaused) {
      const bytes = this.watch.read(this.isSocket);
      if (typeof bytes === "number") bytes === EAGAIN || this.#finish(bytes);
      else if (bytes.length) this.owner.onData(bytes, true);
      else this.#onEnd();
      if (this.fd < 0 || events & (FAILED | HUNG_UP)) return;
    }
    if (this.unsent && events !== READABLE) {
      if (has(this.owner, "onProgress")) this.owner.onProgress();
      const status = this.#flush();
      if (status) return (this.#update(), this.owner.onDrain(status === true ? 0 : status));
    }
    if (this.hasEnded && events & (FAILED | HUNG_UP)) this.#finish(pendingError(this.fd));
  }
  /** As us_internal_dispatch_ready_poll, so that the same input leaves the connections of a server in the same states. */
  #onEventsOfClient(events) {
    if (events & FAILED) {
      while (this.fd >= 0) ($sys.setContext(this.watch.context), this.#onReset(), $prelude.runJobs());
      return;
    }
    if (events !== READABLE && this.unsent && has(this.owner, "onProgress")) this.owner.onProgress();
    const status = events !== READABLE && this.unsent && this.#flush(true);
    if (status) (this.#update(), this.owner.onDrain(status === true ? 0 : status));
    if (events === WRITABLE) return;
    if (status) $prelude.runJobs();
    const hasHungUp = events & HUNG_UP;
    for (let count = 0; this.fd >= 0 && !this.hasEnded && !this.isPaused; count++) {
      const { watch } = this;
      const bytes = watch.read(true);
      if (typeof bytes === "number") return bytes === EAGAIN || this.#finish(bytes);
      const goesOn = hasHungUp || watch.readsAgain(bytes.length, count);
      $sys.setContext(watch.context);
      bytes.length ? this.owner.onData(bytes, true) : this.#onEnd();
      if (!goesOn) return;
      $prelude.runJobs();
    }
    if (this.fd < 0 || !hasHungUp) return;
    // Both sides have ended, and the input can still be read.
    this.hasEnded ? this.#finish(pendingError(this.fd)) : ((this.watchesInPause = false), this.#update());
  }
  /** "offered" is how many of them have just been sent that way. */
  write(bytes, offered) {
    if (this.fd < 0 || this.wantsEnd) return this.fd < 0 ? EBADF : EPIPE;
    if (!bytes.length) return !this.unsent;
    const count =
      offered || (this.isReady ? (noteSent(), $sys.writeSome(this.fd, bytes, 0, this.isSocket, this.posts)) : EAGAIN);
    if (count === bytes.length) return true;
    if (count < 0 && count !== EAGAIN) return count;
    if (count > 0) this.offset = count;
    this.queue.push(bytes);
    this.unsent += bytes.length - Math.max(count, 0);
    return (relieveHeap(this), this.#update(), false);
  }
  /** Sends what the socket takes at once, and keeps nothing. The texts are in Latin-1. Returns the count or an errno. */
  offer(before, bytes, after) {
    if (!this.isSocket) return 0;
    const count = (noteSent(), $sys.sendBetween(this.fd, before, bytes, after));
    return count === EAGAIN ? 0 : count;
  }
  /** Sends what waits, if there is room by now. onDrain still follows. */
  retry() {
    const status = this.#flush(true);
    if (status)
      (this.#update(), $prelude.soon(() => this.fd < 0 || this.unsent || this.owner.onDrain(Math.min(status, 0))));
  }
  /** The same, but it calls onDrain at once. */
  catchUp() {
    if (!this.isConnecting) this.#onEvents(WRITABLE);
  }
  /** Reads once, if that brings data. */
  readWaiting() {
    if (this.fd >= 0 && !this.isConnecting && $sys.socketHasData(this.fd)) this.#onEvents(READABLE);
  }
  end() {
    if (this.wantsEnd || this.fd < 0) return;
    this.wantsEnd = true;
    if (!this.unsent && !this.isConnecting) this.#flush();
  }
  pause(isPaused) {
    if (this.isPaused !== isPaused) ((this.isPaused = isPaused), this.#update());
  }
  hold(isHeld) {
    this.watch?.hold(isHeld);
  }
  close(resets) {
    const { fd } = this;
    if (fd < 0) return;
    this.forget();
    if (resets) $sys.socketResetOnClose(fd);
    if (fd > 2) $sys.closeDescriptor(fd);
  }
  /** Leaves the descriptor open. */
  forget() {
    $optional("./module-graphs")?.disown(this);
    (this.watch.want(0), noteSent());
    dropQueue(this, this.unsent);
    [this.fd, this.watch, this.unsent] = [-1, undefined, 0];
    this.unpark();
  }
}

const MAX_HELD = 512 * 1024;
const codedError = (code, message) => Object.assign(new Error(message), { code });
const errorOf = outcome => (outcome[1] ? codedError(outcome[1], outcome[2]) : null);
const releaser = id => () => $sys.tlsFree(id);
/** Whether a write has failed, and the report of that waits for the input. Such writes leave nothing unsent. */
const failsLate = channel => channel instanceof SecureChannel && channel.lateErrno < 0;
/** So many of those may answer one piece of the input, whose rest is then still read. Any more count as lost. */
const MAX_LATE_WRITES = 64;

/** The owner also has onHandshake(isComplete, error), onFailure(error), and onEvent(isSession, bytes). It closes this to refuse the peer. */
class SecureChannel {
  isHttp = false;
  id = 0;
  feeds = 0;
  queue = [];
  offset = 0;
  waiting = 0;
  /** Of the handshake. An end then has to wait for its last message. */
  hasOutcome = false;
  /** That has taken the error of a reset, and the next read looks like an end. */
  wasGoodbyeRefused = false;
  /** For the questions of StaticTLSServers.h, if there can be any. */
  answer = undefined;
  acceptor = undefined;
  /** Whether its handshake counts for MAX_HANDSHAKES. One that another thread has in Bun must not depend on the turns of this one. */
  isPaced = false;
  hasBegun = false;
  isEstablished = false;
  isClosed = false;
  hasEnded = false;
  wantsEnd = false;
  owesDrain = false;
  /** What is written between a bad record and the report of it only waits. */
  hasFailed = false;
  /** The errno of a write that has failed, while the report of that waits for the input. */
  lateErrno = 0;
  /** Whether it says no goodbye, which would tell the peer that the stream is whole. */
  isCut = false;
  /** Whether the end of the handshake was kept from the peer, which can then read nothing more. */
  isMute = false;
  hasReadGoodbye = false;
  #owesGoodbye = false;
  hasWrittenAfterEnd = false;
  staysHalfOpen = true;
  /** Whether no code of the program is on the stack below the input that is being read. */
  isInEvent = false;
  constructor(below, owner) {
    this.below = below;
    this.owner = owner;
    below.owner = this;
  }
  get fd() {
    return this.below.fd;
  }
  get isReady() {
    return false;
  }
  get unsent() {
    return this.waiting + this.below.unsent;
  }
  /** Takes the arguments of tlsOpen. */
  start(...settings) {
    if (this.isClosed) return;
    this.adopt($sys.tlsOpen(...settings));
    this.goOn();
  }
  adopt(id) {
    this.id = id;
    this.token = $prelude.whenUnused(releaser(id));
  }
  /** Begins the handshake, or resumes it after an answer. */
  goOn() {
    if (this.isClosed) return;
    if (!this.hasBegun) ((this.hasBegun = true), this.below.pause(false));
    this.onData();
  }
  #send() {
    const { below } = this;
    if (this.isMute) return $sys.tlsOutput(this.id, -1) ? EPROTO : true;
    const isReady = below instanceof Channel && below.isReady;
    const left = $sys.tlsOutput(this.id, isReady && !$sys.isWithout("pieces") ? below.fd : -1, below.posts);
    if (typeof left === "number") return (noteSent(), left > 0 || left);
    return left ? below.write(left) : !below.unsent;
  }
  #flush() {
    if (!this.isEstablished || this.hasFailed) return !this.waiting;
    // A slow peer does not make all of a large write exist twice. But a stream may end before it asks for more.
    for (let held = 0; this.waiting && (!this.below.unsent || this.below.stream);) {
      const first = this.queue[0];
      const count = first instanceof Backlog ? first.encrypt(this.id) : $sys.tlsWrite(this.id, first, this.offset);
      if (count > 0) ((this.waiting -= count), advance(this, count));
      // Each write to a stream is much work for it.
      if (count > 0 && this.waiting && this.below.stream && (held += count) < MAX_HELD) continue;
      held = 0;
      const status = count < 0 ? count : this.#send();
      if (status < 0) return (dropQueue(this, this.waiting + Math.max(count, 0)), (this.waiting = 0), status);
      if (!count) break;
    }
    if (this.wantsEnd && !this.waiting) (this.#sayGoodbye(), this.below.end());
    return !this.unsent;
  }
  /** For an owner that gives up in onHandshake. There is no such message if the peer's came last, or after a write. */
  dropLastMessage() {
    if (this.isEstablished || this.isClosed || !$sys.tlsOutput(this.id, -1)) return;
    this.isMute = this.isCut = true;
    $prelude.soon(() => this.onClose(0));
  }
  #sayGoodbye() {
    if (this.isCut) return;
    $sys.tlsShutDown(this.id);
    // Nobody would read it, and the stream may fail for it.
    if (this.below.stream?._readableState?.ended && !this.hasWrittenAfterEnd) $sys.tlsOutput(this.id, -1);
    else if (this.#send() < 0 && this.fd >= 0 && !this.below.wantsEnd) this.wasGoodbyeRefused = true;
  }
  #report() {
    for (const [isSession, bytes] of $sys.tlsEvents(this.id) ?? [])
      this.isClosed || this.owner.onEvent(isSession, bytes);
  }
  #shakeHands() {
    const { id, answer, below } = this;
    this.acceptor?.noteHandshake();
    const outcome = answer ? $sys.callingBack(answer, $sys.tlsHandshake, [id, true]) : $sys.tlsHandshake(id);
    if (this.isPaced && below instanceof Channel) ((below.isShakingHands = !outcome), below.unpark());
    if (!outcome?.[0]) this.#send();
    if ((this.#report(), this.isClosed)) return;
    if (!outcome) return void (this.wantsEnd && !this.waiting && this.below.end());
    // The client's last message, and what has been written, wait until the owner has accepted the server.
    let isAccepted = false;
    try {
      this.hasOutcome = true;
      this.owner.onHandshake(outcome[0], errorOf(outcome));
      isAccepted = outcome[0];
    } finally {
      isAccepted ? (this.isEstablished = !this.isClosed) : this.onClose(0);
    }
  }
  onOpen() {
    this.owner.onOpen();
  }
  onData(input, isEvent) {
    // Nothing would ever take what follows the end.
    if (!this.hasReadGoodbye && !this.hasFailed) $sys.tlsFeed(this.id, input);
    if (input && has(this.owner, "onRecords")) this.owner.onRecords(input.length);
    // A stream below may answer inside a write, and that must not overtake what has been read.
    if (!this.hasBegun || this.isClosed || this.feeds++) return;
    try {
      this.isInEvent = !!isEvent;
      do ((this.feeds = 1), this.#read());
      while (this.feeds > 1 && !this.isClosed);
    } finally {
      [this.feeds, this.isInEvent] = [0, false];
    }
  }
  #read() {
    const [isFirst, context] = [!this.isEstablished, $sys.context()];
    if (isFirst && (this.#shakeHands(), !this.isEstablished)) return;
    if (isFirst && has(this.owner, "onEstablished")) this.owner.onEstablished();
    if (isFirst && this.isClosed) return;
    const [bytes, end, renegotiation] = $sys.tlsRead(this.id);
    this.hasFailed = end !== undefined && end !== true;
    this.hasReadGoodbye ||= end === true;
    // The end of the handshake leaves in one segment with what has been written before.
    const sendsLater = isFirst && this.waiting && end === undefined && this.below.isReady;
    // A connection of node:http stops reading while there is any output, even if that is not its own.
    if (!sendsLater && !this.#send() && has(this.owner, "leaveHttp")) this.owesDrain = true;
    if (renegotiation && !this.isClosed && has(this.owner, "onRenegotiated"))
      this.owner.onRenegotiated(errorOf(renegotiation));
    this.#report();
    // What comes with the end of a renegotiation is delivered before the writes that have waited for that.
    const retriesLater = !isFirst && this.waiting;
    if (!retriesLater && (this.waiting || this.wantsEnd)) this.onDrain(0);
    if (sendsLater) this.#send();
    // Each of these is an event of its own, whatever context an earlier one has entered.
    if (bytes.length && !this.isClosed) ($sys.setContext(context), this.owner.onData(bytes));
    if (retriesLater) this.onDrain(0);
    if (end === undefined) return;
    if (end === true && (this.#owesGoodbye = this.delaysEnd(bytes.length))) return;
    if (bytes.length && has(this.owner, "finishEvent")) this.owner.finishEvent();
    $sys.setContext(context);
    // Whoever awaits the handshake still finds the connection.
    if (end === true) isFirst ? queueMicrotask(() => process.nextTick(() => this.#onGoodbye())) : this.#onGoodbye();
    else if (!this.isClosed) (this.owner.onFailure(codedError("EPROTO", end)), this.onClose(0));
  }
  delaysEnd(size) {
    return !this.isClosed && delaysEnd(this.owner, size);
  }
  #onGoodbye() {
    if (has(this.below, "stopWaiting")) this.below.stopWaiting();
    this.staysHalfOpen ? this.onEnd() : this.onClose(0);
  }
  onDrain(errno) {
    if (this.isClosed || this.lateErrno) return;
    const status = errno || this.#flush();
    if (status < 0 && this.#failsAfterInput(status)) return;
    // Any later poll would have found the reset first.
    errno === ECONNRESET && this.below.drainsOnReset ? this.onClose(errno) : this.#finishWrite(status);
  }
  #finishWrite(status) {
    if (status && this.owesDrain) ((this.owesDrain = false), this.owner.onDrain(status === true ? 0 : status));
  }
  onEnd() {
    if (this.feeds > 1) return queueMicrotask(() => this.onEnd());
    // One event may bring both the input and what looks like its end.
    const errno = this.hasReadGoodbye || this.isClosed ? 0 : this.lateErrno;
    if (errno) ((this.lateErrno = 0), this.#finishWrite(errno));
    if (!this.isEstablished && !this.isClosed && has(this.owner, "onEarlyEnd")) this.owner.onEarlyEnd();
    if (!this.isEstablished || (this.wantsEnd && !this.unsent)) this.onClose(0);
    else if (!this.hasEnded && !this.isClosed) ((this.hasEnded = true), this.owner.onEnd());
  }
  onLoss(size) {
    if (has(this.owner, "onLoss")) this.owner.onLoss(size);
  }
  onProgress() {
    if (has(this.owner, "onProgress")) this.owner.onProgress();
  }
  // These two come from the TLS below this, to a proxy.
  onEvent() {}
  onFailure(error) {
    if (!this.isClosed) this.owner.onFailure(error);
  }
  onClose(errno) {
    if (this.wasGoodbyeRefused && !this.hasReadGoodbye && !this.hasEnded && !this.hasFailed) errno ||= ECONNRESET;
    if (!this.isClosed) (this.close(), this.owner.onClose(errno));
  }
  write(bytes) {
    if (this.isClosed || this.wantsEnd) return this.isClosed ? EBADF : EPIPE;
    if (bytes.length)
      (this.queue.push(bytes),
        (this.waiting += bytes.length),
        (this.hasWrittenAfterEnd = this.hasEnded || this.hasReadGoodbye));
    let status = this.#flush();
    if (this.waiting) relieveHeap(this);
    if (status < 0 && this.#failsAfterInput(status)) status = false;
    return ((this.owesDrain = !status), status);
  }
  get #hasInput() {
    return this.below instanceof Channel && !this.below.isPaused && !this.hasEnded && $sys.socketHasData(this.fd);
  }
  /** What the peer sent before it closed is not lost to a write that fails. */
  #failsAfterInput(errno) {
    if (errno === EPROTO || this.fd < 0 || !(this.feeds || this.#hasInput)) return false;
    $prelude.soon(() => {
      if (!this.lateErrno) return;
      this.lateErrno = 0;
      if (!this.isClosed && !this.#failsAfterInput(errno)) this.#finishWrite(errno);
    });
    return ((this.lateErrno = errno), true);
  }
  end() {
    if (this.wantsEnd || this.isClosed) return;
    this.wantsEnd = true;
    if (this.isEstablished) this.#flush();
    else if (this.id && !this.waiting && !this.hasOutcome) ((this.isCut = true), this.below.end());
  }
  pause(isPaused) {
    this.below.pause(isPaused);
    if (isPaused || !this.#owesGoodbye) return;
    this.#owesGoodbye = false;
    $prelude.soon(() => this.isClosed || this.#onGoodbye());
  }
  catchUp() {
    if (has(this.below, "catchUp")) this.below.catchUp();
  }
  readAfterReset() {
    return this.below.readAfterReset();
  }
  hold(isHeld) {
    this.below.hold(isHeld);
  }
  close(resets) {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.isEstablished && !resets && this.below instanceof Channel) $sys.socketDeliverOnClose(this.fd);
    if (this.isEstablished && !resets && !this.waiting) this.#sayGoodbye();
    $sys.tlsFree(this.id);
    if (this.token) this.token.release = undefined;
    (dropQueue(this, this.waiting), (this.waiting = 0));
    this.below.close(resets);
  }
}

module.exports = { has, copyLast, failsLate, MAX_LATE_WRITES, Channel, SecureChannel, codedError };
