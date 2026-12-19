// Byte streams over a socket, and TLS over any of them.
//
// Each calls its "owner": onOpen(), onData(bytes), onEnd(), onDrain(errno) and onClose(errno). Closing it calls nothing.
// write(bytes) returns true, false if onDrain will follow, or an errno. The bytes must not change until then.

const { READABLE, WRITABLE, FAILED, HUNG_UP, Watch, noteSent } = require("./loop");

const [EBADF, EAGAIN, EPIPE, ENOTSOCK] = [-9, -11, -32, -88];
const pendingError = fd => -Math.max($sys.socketOption(fd, 1, 4, -1), 0);

/** After a write that returned false: the program may change its buffer before the rest is sent. */
function copyLast({ queue }, bytes) {
  if (queue?.at(-1) === bytes) queue[queue.length - 1] = Buffer.from(bytes);
}

const MAX_JOINED = 64 * 1024;
/** Saves a call of the kernel for each of many small writes. */
function joinFirst(queue) {
  let [count, size] = [0, 0];
  while (count < queue.length && (size += queue[count].length) <= MAX_JOINED) count++;
  if (count < 2) return;
  const joined = Buffer.concat(queue.slice(0, count));
  while (--count) queue.shift();
  queue[0] = joined;
}

class Channel {
  queue = [];
  /** How much of the first has been sent, and how much of all has not. */
  offset = 0;
  unsent = 0;
  isPaused = false;
  hasEnded = false;
  wantsEnd = false;
  /** Whether a reset closes it while it does not read. */
  watchesInPause = false;
  constructor(fd, owner, isConnecting) {
    this.fd = fd;
    this.owner = owner;
    this.isConnecting = isConnecting;
    this.watch = new Watch(fd, events => this.#onEvents(events));
    this.#update();
  }
  #update() {
    if (this.fd < 0) return;
    const input = this.hasEnded || (this.isPaused && this.watchesInPause) ? FAILED : this.isPaused ? 0 : READABLE;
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
  #flush() {
    noteSent();
    while (this.unsent) {
      if (this.queue.length > 1) joinFirst(this.queue);
      const count = $sys.writeSome(this.fd, this.queue[0], this.offset);
      if (count === EAGAIN) return false;
      if (count < 0) return ((this.queue = []), (this.offset = this.unsent = 0), count);
      this.unsent -= count;
      if ((this.offset += count) < this.queue[0].length) return false;
      (this.queue.shift(), (this.offset = 0));
    }
    if (this.wantsEnd && $sys.socketShutDown(this.fd) === ENOTSOCK) $prelude.soon(() => this.fd < 0 || this.#finish(0));
    return true;
  }
  #onEvents(events) {
    if (this.isConnecting) {
      const error = events & (FAILED | HUNG_UP) && pendingError(this.fd);
      if (error) return this.#finish(error);
      this.isConnecting = false;
      if (!this.unsent) this.#flush();
      return (this.#update(), this.owner.onOpen());
    }
    if (this.isPaused && this.watchesInPause && !this.hasEnded && events & (FAILED | HUNG_UP)) {
      if (events & FAILED) return this.#finish(pendingError(this.fd));
      // Both sides have ended, and the input can still be read.
      ((this.watchesInPause = false), this.#update());
    }
    // Input comes first: a peer that refuses the rest of a request may have said why.
    if (events !== WRITABLE && !this.hasEnded && !this.isPaused) {
      const bytes = $sys.readSome(this.fd);
      if (bytes.length) this.owner.onData(bytes);
      else if (typeof bytes === "number") bytes === EAGAIN || this.#finish(bytes);
      else if (this.wantsEnd && !this.unsent) this.#finish(0);
      else ((this.hasEnded = true), this.#update(), this.owner.onEnd());
      if (this.fd < 0 || events & (FAILED | HUNG_UP)) return;
    }
    if (this.unsent && events !== READABLE) {
      const status = this.#flush();
      if (status) return (this.#update(), this.owner.onDrain(status === true ? 0 : status));
    }
    if (this.hasEnded && events & (FAILED | HUNG_UP)) this.#finish(pendingError(this.fd));
  }
  write(bytes) {
    if (this.fd < 0 || this.wantsEnd) return this.fd < 0 ? EBADF : EPIPE;
    if (!bytes.length) return !this.unsent;
    this.queue.push(bytes);
    this.unsent += bytes.length;
    const status = this.queue.length === 1 && !this.isConnecting && this.#flush();
    return (status || this.#update(), status);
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
    if (this.fd < 0) return;
    (this.watch.want(0), noteSent());
    if (resets) $sys.socketResetOnClose(this.fd);
    if (this.fd > 2) $sys.closeDescriptor(this.fd);
    [this.fd, this.watch, this.queue, this.unsent] = [-1, undefined, [], 0];
  }
}

const codedError = (code, message) => Object.assign(new Error(message), { code });
const releaser = id => () => $sys.tlsFree(id);

/** The owner also has onHandshake(isComplete, error), onFailure(error), and onEvent(isSession, bytes). It closes this to refuse the server. */
class SecureChannel {
  id = 0;
  feeds = 0;
  queue = [];
  offset = 0;
  waiting = 0;
  isEstablished = false;
  isClosed = false;
  hasEnded = false;
  wantsEnd = false;
  owesDrain = false;
  constructor(below, owner) {
    this.below = below;
    this.owner = owner;
    below.owner = this;
  }
  get fd() {
    return this.below.fd;
  }
  get unsent() {
    return this.waiting + this.below.unsent;
  }
  /** Takes the arguments of tlsOpen. */
  start(...settings) {
    if (this.isClosed) return;
    this.id = $sys.tlsOpen(...settings);
    this.token = $prelude.whenUnused(releaser(this.id));
    this.below.pause(false);
    this.#shakeHands();
  }
  #send() {
    const { below } = this;
    const isReady = below instanceof Channel && !below.unsent && !below.isConnecting && !below.wantsEnd;
    const left = $sys.tlsOutput(this.id, isReady && !$sys.isWithout("pieces") ? below.fd : -1);
    if (typeof left === "number") return (noteSent(), left > 0 || left);
    return left ? below.write(left) : !below.unsent;
  }
  #flush() {
    if (!this.isEstablished) return !this.waiting;
    // A slow peer does not make all of a large write exist twice.
    while (this.waiting && !this.below.unsent) {
      const count = $sys.tlsWrite(this.id, this.queue[0], this.offset);
      if (count > 0) this.waiting -= count;
      if (count > 0 && (this.offset += count) === this.queue[0].length) (this.queue.shift(), (this.offset = 0));
      const status = count < 0 ? count : this.#send();
      if (status < 0) return ((this.queue = []), (this.offset = this.waiting = 0), status);
      if (!count) break;
    }
    if (this.wantsEnd && !this.waiting) ($sys.tlsShutDown(this.id), this.#send(), this.below.end());
    return !this.unsent;
  }
  #report() {
    for (const [isSession, bytes] of $sys.tlsEvents(this.id) ?? [])
      this.isClosed || this.owner.onEvent(isSession, bytes);
  }
  #shakeHands() {
    const outcome = $sys.tlsHandshake(this.id);
    if (!outcome?.[0]) this.#send();
    if ((this.#report(), this.isClosed)) return;
    if (!outcome) return void (this.wantsEnd && !this.waiting && this.below.end());
    // The client's last message, and what has been written, wait until the owner has accepted the server.
    let isAccepted = false;
    try {
      this.owner.onHandshake(outcome[0], outcome[1] ? codedError(outcome[1], outcome[2]) : null);
      isAccepted = outcome[0];
    } finally {
      isAccepted ? (this.isEstablished = !this.isClosed) : this.onClose(0);
    }
  }
  onOpen() {
    this.owner.onOpen();
  }
  onData(input) {
    $sys.tlsFeed(this.id, input);
    // A stream below may answer inside a write, and that must not overtake what has been read.
    if (this.feeds++) return;
    try {
      do ((this.feeds = 1), this.#read());
      while (this.feeds > 1 && !this.isClosed);
    } finally {
      this.feeds = 0;
    }
  }
  #read() {
    const isFirst = !this.isEstablished;
    if (isFirst && (this.#shakeHands(), !this.isEstablished)) return;
    const [bytes, end] = $sys.tlsRead(this.id);
    (this.#send(), this.#report());
    if (this.waiting || this.wantsEnd) this.onDrain(0);
    if (bytes.length && !this.isClosed) this.owner.onData(bytes);
    // Whoever awaits the handshake still finds the connection.
    if (end === true) isFirst ? queueMicrotask(() => process.nextTick(() => this.onEnd())) : this.onEnd();
    else if (end !== undefined && !this.isClosed) (this.owner.onFailure(codedError("EPROTO", end)), this.onClose(0));
  }
  onDrain(errno) {
    const status = !this.isClosed && (errno || this.#flush());
    if (status && this.owesDrain) ((this.owesDrain = false), this.owner.onDrain(status === true ? 0 : status));
  }
  onEnd() {
    if (this.feeds > 1) return queueMicrotask(() => this.onEnd());
    if (!this.isEstablished || (this.wantsEnd && !this.unsent)) this.onClose(0);
    else if (!this.hasEnded && !this.isClosed) ((this.hasEnded = true), this.owner.onEnd());
  }
  // These two come from the TLS below this, to a proxy.
  onEvent() {}
  onFailure(error) {
    if (!this.isClosed) this.owner.onFailure(error);
  }
  onClose(errno) {
    if (!this.isClosed) (this.close(), this.owner.onClose(errno));
  }
  write(bytes) {
    if (this.isClosed || this.wantsEnd) return this.isClosed ? EBADF : EPIPE;
    if (bytes.length) (this.queue.push(bytes), (this.waiting += bytes.length));
    const status = this.#flush();
    return ((this.owesDrain = !status), status);
  }
  end() {
    if (this.wantsEnd || this.isClosed) return;
    this.wantsEnd = true;
    this.isEstablished ? this.#flush() : this.id && !this.waiting && this.below.end();
  }
  pause(isPaused) {
    this.below.pause(isPaused);
  }
  hold(isHeld) {
    this.below.hold(isHeld);
  }
  close(resets) {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.isEstablished && !resets && this.below instanceof Channel) $sys.socketDeliverOnClose(this.fd);
    if (this.isEstablished && !resets) ($sys.tlsShutDown(this.id), this.#send());
    $sys.tlsFree(this.id);
    if (this.token) this.token.release = undefined;
    [this.queue, this.waiting] = [[], 0];
    this.below.close(resets);
  }
}

module.exports = { copyLast, Channel, SecureChannel, codedError };
