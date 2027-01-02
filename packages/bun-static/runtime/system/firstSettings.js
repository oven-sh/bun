// The first input of a client of the engine's node:http2, which cannot take the handle and so listens for "data".
//
// Bun runs the jobs after each frame, and a client that waits for the server's settings may count on that. grpc-js only watches a
// connection from such a job on, and goes on using it for ever if it has ended by then. So that read is passed on in two pieces.
// Other reads stay whole, since each piece may be answered, and a write that fails loses the responses that are still unread.

const [PREFACE_SIZE, HEADER_SIZE] = [24, 9];
const [DATA, HEADERS, SETTINGS] = [0, 1, 4];
const ACK = 1;
const EPIPE = -32;

const isSettings = (type, flags) => type === SETTINGS && !(flags & ACK);
const isOfRequest = type => type === DATA || type === HEADERS;

/** Finds the first frame of some kind. */
class FrameFinder {
  isFound = false;
  #isWanted;
  #header = [];
  #sizeToSkip;
  constructor(sizeToSkip, isWanted) {
    [this.#sizeToSkip, this.#isWanted] = [sizeToSkip, isWanted];
  }
  get hasEnded() {
    return this.isFound && this.#sizeToSkip <= 0;
  }
  /** Returns where it ends in these bytes, or -1. */
  read(bytes) {
    let at = this.#sizeToSkip;
    while (!this.isFound && at < bytes.length) {
      if (this.#header.push(bytes[at++]) < HEADER_SIZE) continue;
      const [high, middle, low, type, flags] = this.#header.splice(0);
      at += (high << 16) | (middle << 8) | low;
      this.isFound = this.#isWanted(type, flags);
    }
    this.#sizeToSkip = at - bytes.length;
    return this.isFound && at <= bytes.length ? at : -1;
  }
}

const isFlowing = socket => socket.readableFlowing && !socket.readableLength && !socket.destroyed;
/** Bun takes all frames of a read, even if a job has paused or destroyed the socket. */
function passAnyway(socket, bytes) {
  try {
    socket.emit("data", bytes);
  } catch (error) {
    $prelude.report(error);
  }
}

/** The "reader" of a handle until the settings have come or the client has sent a request. */
class SettingsReader {
  #handle;
  #settings;
  #request = new FrameFinder(PREFACE_SIZE, isOfRequest);
  /** Those of the read with the settings. */
  #pieces;
  #reportFailure;
  #hasAnswered = false;
  constructor(handle, settings) {
    [this.#handle, this.#settings] = [handle, settings];
  }
  onOutput(bytes) {
    this.#request.read(bytes);
    if (!this.#pieces && (this.#hasAnswered || this.#request.isFound)) this.onClose();
  }
  onData(bytes) {
    // A job may run the loop.
    if (this.#pieces) return void this.#pieces.push(bytes);
    const [handle, socket, end] = [
      this.#handle,
      this.#handle.data,
      this.#hasAnswered ? -1 : this.#settings.read(bytes),
    ];
    if (end < 0 || !socket) return handle.handlers.data(handle, bytes);
    const pieces = (this.#pieces = end < bytes.length ? [bytes.subarray(0, end), bytes.subarray(end)] : [bytes]);
    const [wasFlowing, { bytesWritten }] = [isFlowing(socket), handle];
    try {
      for (let n = 0; n < pieces.length; n++) {
        if (wasFlowing ? !isFlowing(socket) : n && socket.destroyed && !socket.readableLength)
          passAnyway(socket, pieces[n]);
        else if (handle.reader === this) handle.handlers.data(handle, pieces[n]);
        "finishEvent" in handle ? this.#finishSecurePiece() : $prelude.runJobs();
        if (!n && handle.bytesWritten > bytesWritten && !socket.writableLength)
          [this.#hasAnswered, this.#request] = [true, new FrameFinder(0, isOfRequest)];
      }
    } finally {
      this.#pieces = undefined;
      // If a job has corked the socket, the second answer has yet to be written.
      if (!this.#ignoresBrokenPipe || !socket.writableCorked || !socket.writableLength) this.onClose();
      this.#reportFailure?.();
    }
  }
  /**
   * A peer that has closed resets at the answer to the first piece, so that to the second fails. In one write both would have been
   * lost without an error, and the next read finds the end.
   */
  get #ignoresBrokenPipe() {
    return this.#hasAnswered && !this.#request.isFound;
  }
  /** A write that fails in that read ends the socket only after its frames and their jobs. Returns whether it is one. */
  takesFailure(callback, error) {
    if (this.#ignoresBrokenPipe && error.code === "EPIPE") callback();
    else if (this.#pieces) this.#reportFailure = () => callback(error);
    else return false;
    return true;
  }
  /** TLS delays such a failure by itself. */
  #finishSecurePiece() {
    const handle = this.#handle;
    for (handle.finishEvent(); this.#ignoresBrokenPipe && handle.channel?.lateErrno === EPIPE; handle.finishEvent())
      ((handle.channel.lateErrno = 0), handle.channel.onDrain(0));
  }
  onDrain() {}
  isPeerGone() {
    return false;
  }
  onClose() {
    if (this.#handle.reader === this) this.#handle.reader = undefined;
  }
}

/** Jobs cannot run inside a call of the program, so the input has to come from the loop. */
const readsInLoop = handle =>
  !!handle?.channel && (handle.channel instanceof require("./channels").Channel || "finishEvent" in handle);
/** By socket, a function that returns the finder of the settings and stops feeding it. */
const earlyFinders = new WeakMap();
/** Before its first write, a new session gets what has been read earlier. That may end inside of a frame. */
function noteEarlyInput(socket) {
  const finder = new FrameFinder(0, isSettings);
  const read = bytes => finder.read(bytes);
  const stop = () => (socket.removeListener("data", read), finder);
  socket.prependListener("data", read);
  earlyFinders.set(socket, stop);
  // It may never write.
  $prelude.soon(stop);
}
/** For the rest of the turn, a failure of their writes waits for the jobs of the earlier input. */
const handlesWithJobs = new WeakSet();
function beginReading(socket, handle) {
  const finder = earlyFinders.get(socket)?.() ?? new FrameFinder(0, isSettings);
  if (!readsInLoop(handle)) return;
  const { buffer, bufferIndex } = socket._readableState;
  for (const bytes of buffer.slice(bufferIndex)) finder.read(bytes);
  if (!finder.hasEnded) handle.reader ??= new SettingsReader(handle, finder);
  else (handlesWithJobs.add(handle), $prelude.soon(() => handlesWithJobs.delete(handle)));
}
function noteOutput(socket, bytes, isFirst) {
  const handle = socket._handle;
  if (isFirst) beginReading(socket, handle);
  if (handle?.reader instanceof SettingsReader) handle.reader.onOutput(bytes);
}
function takesFailure(handle, callback, error) {
  if (handlesWithJobs.has(handle)) return ($prelude.soon(callback, error), true);
  return handle.reader instanceof SettingsReader && handle.reader.takesFailure(callback, error);
}

module.exports = { noteEarlyInput, noteOutput, takesFailure };
