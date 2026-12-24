// The native side of a session of node:http2. It follows h2_frame_parser.rs, and has the same protocol engine through static_h2.rs.
// Spelled: http2

const fields = require("./http2-fields");
const { Handle, bytesOf } = require("./handles");

/** The operations and the events of static_h2.rs. */
const [CONFIGURE, SETTINGS, FEED, BEGIN_READ, RECEIVE, END_READ, FRAME, GO_AWAY, WINDOW] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const [OPEN, SKIP_TO, DESCRIBE, COUNT_OPEN, OUTPUT_SIZE, CLEAR, STATE, TAKES_DATA] = [9, 10, 11, 12, 13, 14, 15, 16];
const [END, CLOSE, RELEASE, PAUSE, RESUME, PADDING] = [17, 18, 19, 20, 21, 22];
const [DATA, HEADERS, TRAILERS, PROMISE, IS_OVER_MEMORY] = [23, 24, 25, 26, 27];
const [HAS_WINDOW, STALL, NEXT_UNSTALLED] = [28, 29, 30];
const [ON_ERROR, ON_INVALID_FRAMES, ON_LOCAL_SETTINGS, ON_REMOTE_SETTINGS, ON_CUSTOM_SETTING] = [0, 1, 2, 3, 4];
const [ON_PING, ON_GO_AWAY, ON_WINDOW, ON_ALTSVC, ON_ORIGIN, ON_OPEN, ON_PROMISE] = [5, 6, 7, 8, 9, 10, 11];
const [ON_HEADERS, ON_DATA, ON_END, ON_RESET, ON_REJECTED] = [12, 13, 14, 15, 16];
const OPTIONS = ["maxSessionMemory", "maxHeaderListPairs", "maxSettings", "maxSessionInvalidFrames", "paddingStrategy"];
const [MAX_BLOCK_LENGTH, STRICT_WHITESPACE, RESET_LIMIT] = [5, 6, 7];
const OVER_LIMIT = 1;

/** Of the protocol: states, types of frames, their flags, and errors. */
const [IDLE, RESERVED_LOCAL, RESERVED_REMOTE, CLOSED_LOCAL, CLOSED_REMOTE, CLOSED] = [1, 3, 4, 5, 6, 7];
const [HEADERS_FRAME, RESET_FRAME, PING_FRAME, ALTSVC_FRAME, ORIGIN_FRAME] = [1, 3, 6, 10, 12];
const [END_STREAM, PADDED] = [1, 8];
const [FRAME_SIZE_ERROR, REFUSED_STREAM, CANCEL, COMPRESSION_ERROR, ENHANCE_YOUR_CALM] = [6, 7, 8, 9, 11];
const [LIBRARY_PROTOCOL_ERROR, EBADF] = [-505, -9];
const [MAX_FRAME, MAX_DATA, MAX_BATCH, WITHOUT_CALLBACK] = [16384, 16374, 256 * 1024, 16];
/** Whole frames, and a multiple of 32 bytes, since other offsets are slow to copy from. */
const MAX_PIECE = 16 * MAX_DATA;

const clamped = x => Math.min(Math.max(Math.trunc(x) || 0, 0), 2 ** 32 - 1);
const latin1 = text => Buffer.from(text, "latin1");
const withLength = text => String.fromCharCode(text.length >> 8, text.length & 255) + text;
const afterJobs = f => queueMicrotask(() => process.nextTick(f));
const releaser = id => () => $sys.h2Free(id);
function checkId(id, name) {
  if (Number.isInteger(id)) return;
  const { codedError } = require("./errors");
  if (typeof id !== "number") throw codedError(TypeError, "ERR_INVALID_ARG_TYPE", `${name} must be a number`);
  throw codedError(RangeError, "ERR_OUT_OF_RANGE", `${name} must be an integer (received ${id})`);
}

/** As in Bun, one session at a time holds output back. That only shows on streams of the program, so the others are not noted. */
let holder;
/** The sessions that flush once the jobs have run, and how often that has happened. */
const flushing = [];
let pass = 1;
/** Since the last turn of the event loop. Streams of the program need no such turn to answer, so the third pass waits for one. */
let passesInRow = 0;
/** The sessions with frames that wait for the end of a pause. See admitsWindow in StaticAdmission.h. */
const postponing = new Set();
const MAX_POSTPONED = 64 * 1024;

class Stream {
  /** The stream of the module. Until there is one, its handlers get the id. */
  context;
  /** The data that waits: frames of "parts", "size", "sent", "ends" and "callback". */
  queue = undefined;
  /** A part that is a number stands for so many bytes of this. */
  backlog = undefined;
  isPromised = false;
  isReleased = false;
  hasSentHead = false;
  hasReportedClose = false;
  waitsForTrailers = false;
  constructor(id) {
    this.id = this.context = id;
  }
}

class H2FrameParser {
  #id;
  #token;
  /** Undefined once it is detached. */
  #session;
  #handlers;
  #isServer;
  #context = $sys.context();
  /** Whether promise jobs run after each callback. */
  #isOutermost = false;

  #streams = new Map();
  /** The streams with a queue are in one of these two. The second wait for their own window. */
  #queued = new Set();
  #stalled = new Set();
  /** Those of the first whose queue has begun with a frame that needs no window. */
  #needNoWindow = new Set();
  #hasNewWindows = false;
  #queuedFrames = 0;
  #queuedSize = 0;
  #notedShare = 0;
  #isSendingQueues = false;
  /** Weak references to released streams that have unread data, and the length at which to look for dead ones. */
  #unread = [];
  #unreadLimit = 16;

  #events = [];
  #nextEvent = 0;
  #reads = 0;
  /** Streams that leave the table after the read. */
  #finished = [];
  /** A stream of the program may answer inside a write, before the caller is ready for that. */
  #askedInPass = 0;
  #holdsInput = false;
  #hasHeldInput = false;
  /** The size of the input that waits for the end of a pause, and for how much of that it has its turn. */
  #postponed = 0;
  #owed = 0;
  /** Whether the peer has opened a stream since the last call of holdsFrames. */
  #hasOpened = false;

  /** The handle of node:net, unless the output goes through the session's stream. */
  #handle;
  #hasHandleClosed = false;
  #isFull = false;
  /** Whether data has been queued since the socket was last found to be full. */
  #hasUntried = false;
  /** Output that the transport has refused. */
  #refused = [];
  #refusedSize = 0;
  #hasRejectedSend = false;
  #isWriting = false;
  #willFlush = false;
  #hasCompressionError = false;

  #windowSize = 65535;
  #pings = 0;
  #maxPings = 10;
  #rejections = 0;
  #maxRejections = 100;
  #isStrict = true;
  #localCustom;
  #remoteCustom;
  #wantedCustom = [];

  constructor({ context, handlers, native, settings, type }) {
    this.#id = $sys.h2Open((this.#isServer = type === 0));
    this.#token = $prelude.whenUnused(releaser(this.#id));
    const options = $optionsIn(settings ?? {});
    (this.#sendSettings(options, true), this.#configure(options));
    [this.#session, this.#handlers] = [context, { __proto__: null, ...handlers }];
    (this.#attach(native), this.#wrote());
  }
  #run(operation, id = 0, a = 0, b = 0, bytes) {
    return $sys.h2Run(this.#id, operation, id, a, b, bytes);
  }
  #configure(options) {
    const withNumber = (name, use, value = options[name]) => typeof value === "number" && use(value);
    OPTIONS.forEach((name, key) => withNumber(name, n => this.#run(CONFIGURE, key, clamped(n))));
    withNumber("maxOutstandingPings", n => (this.#maxPings = clamped(n)));
    withNumber("maxSessionRejectedStreams", n => (this.#maxRejections = clamped(n)));
    withNumber("maxSendHeaderBlockLength", n => this.#run(CONFIGURE, MAX_BLOCK_LENGTH, n < 0 ? n >>> 0 : clamped(n)));
    withNumber("streamResetBurst", burst =>
      withNumber("streamResetRate", rate => this.#run(CONFIGURE, RESET_LIMIT, clamped(burst), clamped(rate))),
    );
    if (options.strictFieldWhitespaceValidation === false) this.#run(CONFIGURE, STRICT_WHITESPACE, 0);
    this.#isStrict = options.strictSingleValueFields !== false;
  }

  // Callbacks

  #call(f, context, receiver, a, b, c, d) {
    const [outer, isOutermost] = [$sys.context(), this.#isOutermost];
    if (context !== undefined || isOutermost) $sys.setContext(context);
    this.#isOutermost = false;
    try {
      return receiver ? f.call(receiver, a, b, c, d) : a === undefined ? f() : f(a, b);
    } catch (error) {
      $prelude.report(error);
    } finally {
      $sys.setContext(outer);
      if (isOutermost) ($prelude.runJobs(), (this.#isOutermost = true));
    }
  }
  #tell(handler, a, b, c) {
    const session = this.#session;
    return session && handler && this.#call(handler, this.#context, session, session, a, b, c);
  }
  #confirm(callback) {
    if (typeof callback === "function") this.#call(callback);
  }
  #fail(code, debug) {
    this.#tell(this.#handlers.error, code, this.#run(DESCRIBE)[1], debug && latin1(debug));
  }

  // The transport

  #attach(handle) {
    if (!(handle instanceof Handle)) return false;
    [this.#handle, this.#hasHandleClosed, this.#isFull] = [handle, false, false];
    return ((handle.reader ??= this), true);
  }
  #leave() {
    if (this.#handle?.reader === this) this.#handle.reader = undefined;
    if (this.#handle) [this.#handle, this.#isFull] = [undefined, false];
  }
  setNativeSocket(handle) {
    if ((this.#leave(), this.#attach(handle))) this.flush();
  }
  /** Whether no code of the program is between this and the socket. */
  get #isDirect() {
    return this.#handle?.channel?.fd >= 0;
  }
  #fromSocket(f, isOutermost = this.#isDirect) {
    const before = this.#isOutermost;
    this.#isOutermost = isOutermost;
    try {
      f();
    } finally {
      this.#isOutermost = before;
    }
  }
  onData(bytes) {
    (this.#fromSocket(() => this.read(bytes)), this.#noteBehind());
  }
  #noteBehind() {
    if (!this.#isServer) return;
    if (postponing.size && this.#isDirect) $sys.noteStreams(this.#handle.channel.fd, this.#streams.size, false);
    const most = Math.min(this.#queuedSize >>> 6, MAX_POSTPONED);
    const share = this.#postponed >= MAX_POSTPONED ? -1 : this.#queuedFrames && Math.max(most - this.#postponed, 1);
    if (share !== this.#notedShare && this.#isDirect)
      $sys.noteBehind(this.#handle.channel.fd, (this.#notedShare = share));
  }
  onDrain(errno) {
    if (errno) return this.#reject();
    this.#isFull = this.#hasUntried = false;
    this.#fromSocket(() => this.#flushAll());
  }
  onClose() {
    (this.#leave(), (this.#hasHandleClosed = true));
  }
  #reject() {
    if (this.#hasRejectedSend) return;
    this.#hasRejectedSend = true;
    const [handle, readsOn] = [this.#handle, !this.#isServer || !this.#reads];
    $prelude.soon(() => {
      // A peer that refuses the rest of a request may have said why. TLS has already waited for that.
      const channel = readsOn && handle === this.#handle && handle.channel;
      if (channel instanceof require("./channels").Channel) channel.readWaiting();
      if ((this.readRest(), handle === this.#handle)) handle.close();
    });
  }
  hasRejectedSend() {
    return this.#hasRejectedSend;
  }

  // Output

  get #isBehind() {
    return this.#isFull || this.#refusedSize > 0;
  }
  get #unsent() {
    return this.#refusedSize + ((this.#isFull && this.#handle?.writeQueueSize) || 0);
  }
  bufferSize() {
    return this.#unsent + this.#queuedSize;
  }
  #flushSoon() {
    if (this.#willFlush) return;
    this.#willFlush = true;
    if (flushing.push(this) > 1) return;
    if (!this.#isDirect && !passesInRow++)
      $prelude.outsideContexts(() => setImmediate(() => (passesInRow = 0)).unref());
    (this.#isDirect || passesInRow < 3 ? afterJobs : setImmediate)(H2FrameParser.#endPass);
  }
  static #endPass() {
    pass++;
    for (const parser of flushing.splice(0)) parser.#afterJobs();
  }
  #afterJobs() {
    this.#willFlush = false;
    if (this.#hasCompressionError) (this.#fail(COMPRESSION_ERROR), (this.#hasCompressionError = false));
    if (this.#hasUntried) this.#catchUp();
    // The jobs of each callback run there, and its frames still go out together.
    if (!this.#isSendingQueues || !this.#isDirect) this.#flushAll();
    this.#noteBehind();
  }
  /** One read may bring many requests. Their answers would pile up until the next turn, however fast the peer is. */
  #catchUp() {
    this.#hasUntried = false;
    if (!this.#isDirect || this.#isWriting || this.#handle.isWriting) return;
    // So onDrain only takes note.
    this.#isWriting = true;
    try {
      if (require("./channels").has(this.#handle.channel, "catchUp")) this.#handle.channel.catchUp();
    } finally {
      this.#isWriting = false;
    }
  }
  #flushAll() {
    if (this.flush()) this.#send();
  }
  /** Before a frame is added. This may run any code of the program. */
  #prepare() {
    for (let other; (other = holder) && other !== this; other.#send()) holder = undefined;
  }
  /** After a frame has been added. */
  #wrote(limit = MAX_FRAME) {
    this.#prepare();
    if (!this.#isDirect) holder = this;
    this.#flushSoon();
    if (this.#run(OUTPUT_SIZE) > limit) this.#send();
  }
  #writeFrame(type, id, payload) {
    (this.#prepare(), this.#run(FRAME, id, type, 0, payload), this.#wrote());
  }
  #send() {
    const channel = this.#handle?.channel;
    const size = this.#run(OUTPUT_SIZE);
    const fresh = $sys.h2Output(this.#id, channel?.isReady && !this.#refusedSize ? channel.fd : -1);
    if (channel) ((this.#handle.bytesWritten += size - (fresh?.length ?? 0)), require("./loop").noteSent());
    if (fresh) (this.#refused.push(fresh), (this.#refusedSize += fresh.length));
    const parts = this.#refused;
    if (!parts.length || this.#isWriting || (this.#handle ? !channel || this.#hasRejectedSend : this.#isFull)) return;
    if (channel?.wantsEnd) return;
    const bytes = parts.length > 1 ? Buffer.concat(parts) : parts[0];
    [this.#refused, this.#refusedSize, this.#isWriting] = [[], 0, bytes !== fresh];
    const status = channel
      ? +channel.write(bytes)
      : (this.#tell(this.#handlers.write, bytes, this.#hasHandleClosed) ?? EBADF);
    this.#isWriting = false;
    if (status >= 0 && this.#handle) this.#handle.bytesWritten += bytes.length;
    // A second session on a socket does not hear when that drains.
    if (status === 0 && (!channel || this.#handle?.reader === this)) this.#isFull = true;
    if (status < 0) (this.#refused.unshift(bytes), (this.#refusedSize += bytes.length));
    if (status < 0 && this.#isDirect) this.#reject();
  }
  /** Returns 0 unless queued data has become frames. */
  flush(hasDrained) {
    if (hasDrained && !this.#handle) this.#isFull = false;
    if (this.#isWriting) return 0;
    if (holder === this) holder = undefined;
    if (this.#refusedSize || this.#run(OUTPUT_SIZE)) this.#send();
    if (this.#isSendingQueues || !this.#queuedFrames) return 0;
    let count = 0;
    this.#isSendingQueues = true;
    try {
      for (let before; before !== count && !this.#isBehind;) {
        ((before = count), this.#unstall());
        for (const stream of this.#run(HAS_WINDOW) ? this.#queued : []) {
          if (this.#sendQueued(stream)) count++;
          else if (stream.queue && this.#run(STALL, stream.id))
            (this.#queued.delete(stream), this.#stalled.add(stream));
          if (this.#isBehind || !this.#run(HAS_WINDOW)) break;
        }
        for (const stream of this.#needNoWindow) {
          if (this.#isBehind) break;
          if ((this.#needNoWindow.delete(stream), this.#sendQueued(stream))) count++;
        }
      }
    } finally {
      this.#isSendingQueues = false;
      if (count && this.#isDirect) this.#flushSoon();
    }
    return count;
  }

  // Data

  #unstall() {
    if (!this.#hasNewWindows || !this.#stalled.size) return;
    this.#hasNewWindows = false;
    for (let id; (id = this.#run(NEXT_UNSTALLED));) {
      const stream = this.#streams.get(id);
      if (this.#stalled.delete(stream)) this.#queued.add(stream);
    }
  }
  #endQueue(stream) {
    (this.#queued.delete(stream), this.#stalled.delete(stream), this.#needNoWindow.delete(stream));
    stream.queue = undefined;
    stream.backlog?.clear();
  }
  #sendQueued(stream) {
    this.#prepare();
    const { id, queue, backlog } = stream;
    if (!queue || !this.#run(TAKES_DATA, id)) return false;
    const frame = queue[0];
    const flags = frame.ends && !stream.waitsForTrailers ? END_STREAM : 0;
    if (backlog?.length) frame.parts = frame.parts.map(part => (typeof part === "number" ? backlog.take(part) : part));
    if (frame.parts.length > 1) frame.parts = [Buffer.concat(frame.parts)];
    const count = frame.size || flags ? this.#run(DATA, id, frame.sent, flags, frame.parts[0]) : 0;
    if (frame.size && !count) return false;
    this.#queuedSize -= count;
    if ((frame.sent += count) < frame.size) return (this.#wrote(), true);
    (queue.shift(), this.#queuedFrames--);
    if (!queue.length) this.#endQueue(stream);
    (this.#wrote(), this.#confirm(frame.callback));
    if (frame.ends && !stream.queue) this.#afterLastData(stream, false);
    return true;
  }
  #enqueue(stream, bytes, from, callback, ends) {
    const queue = (stream.queue ??= (this.#queued.add(stream), []));
    let frame = queue.at(-1);
    if (!frame && from === bytes.length) this.#needNoWindow.add(stream);
    this.#queuedSize += bytes.length - from;
    if (this.#isFull && this.#isDirect) ((this.#hasUntried = true), this.#flushSoon());
    const { Backlog, isCrowded } = require("./backlogs");
    const isOutside = from < bytes.length && isCrowded(bytes);
    if (isOutside) (stream.backlog ??= new Backlog()).add(bytes, from);
    // A single copy is quicker, but stays whole until its last frame has gone.
    const most = bytes.length > MAX_PIECE && !$sys.hasMuchMemory() ? MAX_PIECE : 0;
    let [pieces, at] = isOutside ? [[bytes], from] : require("./copies").copiesOf(bytes, from, most);
    for (const piece of pieces) {
      do {
        if (!frame || (frame.size === MAX_DATA && at < piece.length))
          (queue.push((frame = { parts: [], size: 0, sent: 0, ends: false, callback: undefined })),
            this.#queuedFrames++);
        const count = Math.min(MAX_DATA - frame.size, piece.length - at);
        if (count)
          frame.parts.push(isOutside ? count : count === piece.length ? piece : piece.subarray(at, at + count));
        ((frame.size += count), (at += count));
      } while (at < piece.length);
      at = 0;
    }
    const superseded = frame.callback;
    [frame.ends, frame.callback] = [ends, callback];
    this.#confirm(superseded);
  }
  #dropQueue(stream) {
    const { queue } = stream;
    if (!queue) return;
    this.#endQueue(stream);
    for (const { size, sent, callback } of queue)
      ((this.#queuedSize -= size - sent), this.#queuedFrames--, this.#confirm(callback));
  }
  #afterLastData(stream, isQuiet) {
    if (!stream.waitsForTrailers) return this.#afterEnd(stream, isQuiet);
    return (this.#tell(this.#handlers.wantTrailers, stream.context), 0);
  }
  #afterEnd(stream, isQuiet) {
    const state = this.#run(END, stream.id, 1);
    if (state === CLOSED) this.#afterClose(stream);
    if (!isQuiet || state !== CLOSED_LOCAL) this.#tell(this.#handlers.streamEnd, stream.context, state);
    return state;
  }
  writeStream(id, data, encoding, ends, callback, defersCallback) {
    const stream = this.#streams.get(id);
    if (!stream) return (this.#confirm(callback), false);
    if (encoding !== undefined && encoding !== "buffer" && encoding !== "" && !Buffer.isEncoding(encoding))
      throw $ERR_INVALID_ARG_TYPE("write", "encoding", encoding);
    if (typeof data !== "string" && !ArrayBuffer.isView(data))
      throw $ERR_INVALID_ARG_TYPE("write", "Buffer or String", data);
    // A stream of the program could change the data meanwhile.
    const isExposed = typeof data !== "string" && (holder || !this.#isDirect);
    const bytes = isExposed ? Buffer.from(bytesOf(data)) : bytesOf(data, encoding);
    const flags = ends && !stream.waitsForTrailers ? END_STREAM : 0;
    const padding = bytes.length ? PADDED : 0;
    let [sent, waits] = [0, false];
    if (flags | padding && bytes.length <= MAX_DATA && !this.#isBehind && !stream.queue) this.#prepare();
    do {
      if (!this.#run(TAKES_DATA, id)) return (this.#confirm(callback), false);
      if (waits || this.#isBehind || stream.queue) return (this.#enqueue(stream, bytes, sent, callback, ends), 0);
      const count = flags | padding && this.#run(DATA, id, sent, flags | padding, bytes);
      [sent, waits] = [sent + count, !count];
      this.#wrote(bytes.length <= MAX_DATA ? MAX_FRAME : count && sent < bytes.length ? MAX_BATCH : 0);
      // A stream of the program may have opened the window meanwhile.
      if (waits && !this.#isDirect && sent < bytes.length) {
        const more = this.#run(TAKES_DATA, id) && !stream.queue && this.#run(DATA, id, sent, flags | padding, bytes);
        if (more) [sent, waits] = [sent + more, false];
      }
    } while (sent < bytes.length);
    const isDeferred = defersCallback && typeof callback === "function";
    if (!isDeferred) this.#confirm(callback);
    return (ends ? this.#afterLastData(stream, true) : 0) | (isDeferred ? WITHOUT_CALLBACK : 0);
  }
  noTrailers(id) {
    const stream = this.#openStream(id);
    if (!stream) return;
    stream.waitsForTrailers = false;
    if (this.writeStream(id, "", undefined, true) === CLOSED_LOCAL)
      this.#tell(this.#handlers.streamEnd, stream.context, CLOSED_LOCAL);
  }

  // Fields

  #failToCompress() {
    ((this.#hasCompressionError = true), this.#flushSoon());
  }
  validateRequest(headers) {
    fields.encodeFields(headers, fields.OF_REQUEST, this.#isStrict);
  }
  request(id, context, headers, sensitive, options, isInterim) {
    const stream = this.#openStream(id);
    if (!stream) return;
    const { paddingStrategy, waitForTrailers, endStream = false } = $optionsIn($isObject(options) ? options : {});
    let text;
    try {
      const allowed = this.#isServer ? fields.OF_RESPONSE : fields.OF_REQUEST;
      text = fields.encodeFields(headers, allowed, this.#isStrict, sensitive ?? {});
      if (typeof paddingStrategy === "number") this.#run(PADDING, id, clamped(paddingStrategy));
      if (typeof endStream !== "boolean") throw $ERR_INVALID_ARG_TYPE("options.endStream", "boolean", endStream);
    } catch (error) {
      if (this.#run(STATE, id) === IDLE) (this.#run(CLOSE, id), this.#forgetIfDone(stream));
      throw error;
    }
    this.#prepare();
    if (stream.hasSentHead || this.isStreamClosed(id)) return;
    if ($isObject(context)) stream.context = context;
    if (!this.#isServer && this.#run(IS_OVER_MEMORY, 0, clamped(this.bufferSize()))) {
      (this.#rejections++, this.#reset(stream, ENHANCE_YOUR_CALM, false));
      if (this.#rejections >= this.#maxRejections) this.#fail(ENHANCE_YOUR_CALM, "ENHANCE_YOUR_CALM");
      return;
    }
    const failure = this.#run(HEADERS, id, +endStream, +!isInterim, latin1(text));
    if (failure === OVER_LIMIT) {
      this.#tell(this.#handlers.frameError, stream.context, HEADERS_FRAME, FRAME_SIZE_ERROR);
      if (!this.#isServer) this.#reset(stream, REFUSED_STREAM, false);
      else if (!isInterim) this.#reset(stream, FRAME_SIZE_ERROR, true);
    } else if (failure) this.#failToCompress();
    else {
      stream.hasSentHead = !isInterim;
      if (!this.#isServer) this.#askedInPass = pass;
      this.#wrote();
      endStream ? this.#afterEnd(stream, false) : (stream.waitsForTrailers = waitForTrailers === true);
    }
  }
  sendTrailers(id, headers, sensitive) {
    const stream = this.#openStream(id);
    if (!stream) return;
    const text = fields.encodeFields(headers, fields.OF_TRAILERS, this.#isStrict, sensitive ?? {});
    if (!text) return this.noTrailers(id);
    this.#prepare();
    if (!this.#run(TAKES_DATA, id)) return;
    if (!this.#run(TRAILERS, id, 0, 0, latin1(text))) return void (this.#wrote(), this.#afterEnd(stream, false));
    this.#tell(this.#handlers.frameError, stream.context, HEADERS_FRAME, FRAME_SIZE_ERROR);
    this.#reset(stream, FRAME_SIZE_ERROR, true);
  }
  pushPromise(parent, id, headers, sensitive) {
    (checkId(parent, "parentId"), checkId(id, "promisedId"));
    const text = fields.encodeFields(headers, fields.OF_REQUEST, this.#isStrict, sensitive ?? {});
    this.#prepare();
    if (!this.#isServer || this.#run(STATE, id) !== IDLE || parent % 2 === 0 || this.isStreamClosed(parent))
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this.#run(PROMISE, id, parent, 0, latin1(text))) return (this.#failToCompress(), -1);
    return ((this.#askedInPass = pass), this.#flushSoon(), this.flush(), id);
  }

  // Streams

  #add(id) {
    const stream = new Stream(id);
    return (this.#streams.set(id, stream), stream);
  }
  #announce(stream) {
    const isOutermost = this.#isOutermost;
    this.#isOutermost = false;
    const context = this.#tell(this.#handlers.streamStart, stream.id);
    this.#isOutermost = isOutermost;
    if ($isObject(context) && !stream.hasReportedClose) stream.context = context;
  }
  #openStream(id) {
    return this.isStreamClosed(id) ? undefined : this.#streams.get(id);
  }
  #forgetIfDone(stream) {
    if (!(stream.isReleased || stream.context === stream.id) || !this.isStreamClosed(stream.id)) return;
    this.#reads ? this.#finished.push(stream) : this.#streams.delete(stream.id);
  }
  #afterClose(stream) {
    stream.hasReportedClose = true;
    (this.#forgetIfDone(stream), this.#dropQueue(stream));
  }
  #reset(stream, code, isSent) {
    if (!this.#run(CLOSE, stream.id, 1)) return;
    const { streamEnd, streamError } = this.#handlers;
    this.#afterClose(stream);
    if (isSent) this.#writeFrame(RESET_FRAME, stream.id, Buffer.from([code >> 24, code >> 16, code >> 8, code]));
    isSent && !code ? this.#tell(streamEnd, stream.context, CLOSED) : this.#tell(streamError, stream.context, code);
  }
  getNextStream() {
    this.#prepare();
    const id = this.#run(OPEN);
    return (id > 0 && this.#announce(this.#add(id)), id);
  }
  setNextStreamID(id) {
    this.#run(SKIP_TO, id >>> 0);
  }
  isStreamClosed(id) {
    return this.#run(STATE, id) === CLOSED;
  }
  hasOpenStreams() {
    return this.#run(COUNT_OPEN) > 0;
  }
  getStreamState(id) {
    if (!this.#streams.has(id)) return;
    const state = this.#run(STATE, id);
    return {
      localWindowSize: this.#run(DESCRIBE, id)[5],
      state,
      localClose: +(state === CLOSED_LOCAL || state === RESERVED_REMOTE || state === CLOSED),
      remoteClose: +(state === CLOSED_REMOTE || state === RESERVED_LOCAL || state === CLOSED),
      sumDependencyWeight: 0,
      weight: 16,
    };
  }
  getStreamContext(id) {
    const context = this.#streams.get(id)?.context;
    return context === id ? undefined : context;
  }
  setStreamContext(id, context) {
    const stream = this.#streams.get(id);
    if (stream && $isObject(context)) stream.context = context;
    else (this.#run(CLOSE, id), this.releaseStream(id));
  }
  setStreamReading(id, reads) {
    this.#run(reads ? RESUME : PAUSE, id);
    if (reads && this.#streams.has(id)) this.flush();
  }
  releaseStream(id, hasUnreadData) {
    const stream = this.#streams.get(id);
    if (!stream) return true;
    if (
      hasUnreadData &&
      stream.context !== id &&
      this.#unread.push(new (require("./references").WeakRef)(stream.context)) > this.#unreadLimit
    )
      this.#unreadLimit = 2 * (this.#unread = this.#unread.filter(weak => weak.deref())).length;
    stream.isReleased = true;
    return (this.#run(RELEASE, id), this.#forgetIfDone(stream), this.isStreamClosed(id));
  }
  rstStream(id, code) {
    if (this.#streams.has(id)) this.#reset(this.#streams.get(id), code, true);
  }
  emitErrorToAllStreams(code) {
    for (const stream of [...this.#streams.values()]) this.#reset(stream, code, false);
  }
  refusePushesAbove(last) {
    for (const stream of [...this.#streams.values()])
      if (stream.id > last && stream.id % 2 !== +this.#isServer) this.#reset(stream, REFUSED_STREAM, false);
  }
  forEachStream(callback, isForUnread) {
    const visit = (context, isClosed) =>
      $isObject(context) && this.#call(callback, undefined, undefined, context, isClosed);
    if (isForUnread) for (const weak of [...this.#unread]) visit(weak.deref(), true);
    else
      for (const stream of [...this.#streams.values()])
        if (!stream.hasReportedClose) visit(stream.context, this.isStreamClosed(stream.id));
  }

  // Input

  read(bytes) {
    if (!this.#session) return;
    this.#run(FEED, 0, 0, 0, bytesOf(bytes));
    // A large read is mostly data, which takes more memory here than it would with its streams.
    if (this.#askedInPass !== pass || this.#isDirect) return this.#receive(bytes.length >= MAX_POSTPONED);
    if (this.#holdsInput) return;
    // It comes before the immediates, unless one answer leads to the next.
    if (!this.#hasHeldInput) {
      afterJobs(() => afterJobs(() => this.readHeldInput()));
      setImmediate(() => ((this.#hasHeldInput = false), this.readHeldInput()));
    }
    this.#holdsInput = this.#hasHeldInput = true;
  }
  readHeldInput() {
    if (this.#holdsInput) ((this.#holdsInput = false), this.#receive());
  }
  /** One read may bring more requests than there is room to answer. */
  #mustWait() {
    const hasOpened = this.#hasOpened;
    this.#hasOpened = false;
    return this.#isServer && this.#isDirect && $sys.holdsFrames(this.#handle.channel.fd, this.#streams.size, hasOpened);
  }
  /** As resumeFrames in StaticLoop.cpp. */
  #resume() {
    const before = this.#postponed;
    (this.#fromSocket(() => this.#receive()), this.#noteBehind());
    this.#owed = Math.max(Math.min(this.#owed || before, before) - (before - this.#postponed), 0);
    if (!this.#owed) (postponing.delete(this), postponing.add(this));
  }
  static #retrySoon() {
    $prelude.outsideContexts(() => setImmediate(H2FrameParser.#retry));
  }
  static #retry() {
    try {
      let hasWaited = false;
      for (const parser of [...postponing]) {
        if (parser.#session && parser.#handle && parser.#postponed)
          (hasWaited = parser.#mustWait() || hasWaited) || parser.#resume();
        if (!parser.#session || !parser.#handle || !parser.#postponed) postponing.delete(parser);
      }
    } finally {
      if (postponing.size) H2FrameParser.#retrySoon();
    }
  }
  /** Before the end of the input. Returns whether any has waited. */
  readRest() {
    if (!this.#postponed || !this.#session) return false;
    // After a reset the socket is gone, but the jobs of each frame still come before the next.
    return (this.#fromSocket(() => this.#receive(true), !this.#reads), true);
  }
  #receive(takesAll) {
    (this.#prepare(), this.#run(BEGIN_READ, 0, +!!this.#unsent), this.#reads++);
    try {
      for (let status = 1, waits = false; this.#takeEvents(), status > 0 && this.#session;) {
        if (!takesAll && (waits || this.#hasOpened || this.#queuedFrames || this.#postponed)) waits = this.#mustWait();
        [this.#events, this.#nextEvent] = [this.#run(RECEIVE, 0, clamped(this.bufferSize()), +waits), 0];
        if ((status = this.#events.pop()) <= 0) this.#postponed = 0 - status;
        if (status < 0) (postponing.size || H2FrameParser.#retrySoon(), postponing.add(this));
      }
    } finally {
      this.#run(END_READ);
      if (!--this.#reads) while (this.#finished.length) this.#forgetIfDone(this.#finished.pop());
    }
    this.#events.length = 0;
    this.#flushAll();
  }
  #takeEvents() {
    for (let list, at; (at = this.#nextEvent) < (list = this.#events).length;) {
      this.#nextEvent += 4;
      list[at] < ON_OPEN
        ? this.#onSessionEvent(list[at], list[at + 1], list[at + 2], list[at + 3])
        : this.#onStreamEvent(list[at], list[at + 1], list[at + 2], list[at + 3]);
    }
    // What answers a flood has to meet the pressure of the transport.
    const size = this.#run(OUTPUT_SIZE);
    if (size) size > MAX_FRAME ? this.#send() : this.#isOutermost || this.#flushSoon();
  }
  #onSessionEvent(event, a, b, x) {
    const handlers = this.#handlers;
    switch (event) {
      case ON_ERROR:
        return (a && this.#tell(handlers.error, a, b, x), this.#tell(handlers.end, b, x));
      case ON_INVALID_FRAMES:
        return this.#fail("ERR_HTTP2_TOO_MANY_INVALID_FRAMES");
      case ON_LOCAL_SETTINGS:
        return this.#tell(handlers.localSettings, fields.decodeSettings(x, this.#localCustom));
      case ON_REMOTE_SETTINGS:
        this.#hasNewWindows = true;
        return this.#tell(handlers.remoteSettings, fields.decodeSettings(x, this.#remoteCustom));
      case ON_CUSTOM_SETTING:
        return this.#wantedCustom.includes(a) && (this.#remoteCustom ??= new Map()).set(a, b);
      case ON_PING:
        if (a && !this.#pings) return this.#fail(LIBRARY_PROTOCOL_ERROR, "unsolicited PING ACK");
        return ((this.#pings -= a), this.#tell(handlers.ping, x, !!a));
      case ON_GO_AWAY:
        return this.#tell(handlers.goaway, a, b, x);
      case ON_WINDOW:
        return ((this.#hasNewWindows = true), this.flush());
      case ON_ALTSVC:
        return this.#tell(handlers.altsvc, x.slice(0, b), x.slice(b), a);
      case ON_ORIGIN:
        const origins = [];
        for (let at = 2, end; at <= x.length && (end = at + x.readUInt16BE(at - 2)) <= x.length; at = end + 2)
          origins.push(x.toString("latin1", at, end));
        if (origins.length) this.#tell(handlers.origin, origins.length > 1 ? origins : origins[0]);
    }
  }
  #onStreamEvent(event, id, detail, x) {
    const [handlers, stream] = [this.#handlers, this.#streams.get(id)];
    switch (event) {
      case ON_OPEN:
        return ((this.#hasOpened = true), this.#announce(this.#add(id)));
      case ON_PROMISE:
        return ((this.#add(id).isPromised = true), this.#forgetIfDone(this.#streams.get(id)));
      case ON_HEADERS:
        const block = fields.decodeFields(x[0], x.slice(2));
        if (x[1] || !this.#isServer) this.#rejections = 0;
        if (!stream?.isPromised) return this.#tell(handlers.streamHeaders, stream?.context, block, detail);
        return ((stream.isPromised = false), this.#tell(handlers.streamPush, id, block, detail));
      case ON_DATA:
        return this.#tell(handlers.streamData, stream?.context, x);
      case ON_END:
        if (!stream || this.isStreamClosed(id)) return;
        const state = this.#run(END, id, 0);
        return (this.#tell(handlers.streamEnd, stream.context, state), state === CLOSED && this.#afterClose(stream));
      case ON_RESET:
        if (!stream) return;
        if (detail === CANCEL) this.#tell(handlers.aborted, stream.context);
        else this.#tell(handlers.streamError, stream.context, detail);
        return this.#afterClose(stream);
      case ON_REJECTED:
        if (++this.#rejections < this.#maxRejections) return;
        const debug = latin1("ENHANCE_YOUR_CALM");
        this.goaway(ENHANCE_YOUR_CALM, 0, debug);
        this.#onSessionEvent(ON_ERROR, ENHANCE_YOUR_CALM, this.#run(DESCRIBE)[1], debug);
    }
  }

  // The session

  #sendSettings(options, isFirst) {
    const [[payload, count, custom], wanted] = [fields.encodeSettings(options), options.remoteCustomSettings];
    if (!isFirst) this.#prepare();
    for (const [id, value] of custom)
      if ((this.#localCustom ??= new Map()).has(id) || this.#localCustom.size < fields.MAX_CUSTOM_SETTINGS)
        this.#localCustom.set(id, value);
    if (Array.isArray(wanted)) {
      const ids = wanted.filter(id => typeof id === "number" && id >= 0 && id <= 65535).map(Math.trunc);
      this.#wantedCustom = [...new Set([...this.#wantedCustom, ...ids])].slice(0, fields.MAX_CUSTOM_SETTINGS);
    }
    this.#run(SETTINGS, 0, count, +isFirst, payload);
  }
  settings(options, pending, entry) {
    if (!this.#session) return;
    this.#sendSettings($optionsIn(options), false);
    (pending.push(entry), (this.#askedInPass = pass), this.#wrote());
  }
  ping(given, pending, entry) {
    const payload = Buffer.from(bytesOf(given));
    if (payload.length !== 8) throw $ERR_HTTP2_PING_LENGTH();
    this.#prepare();
    if (!this.#session || this.#pings >= this.#maxPings) return false;
    return (pending.push(entry), this.#pings++, this.#writeFrame(PING_FRAME, 0, payload), true);
  }
  goaway(code, last, debug) {
    if (debug.byteLength + 8 >= 2 ** 24) return;
    const payload = Buffer.from(bytesOf(debug));
    (this.#prepare(), this.#run(GO_AWAY, Math.max(last | 0, 0), code, 0, payload), this.#wrote());
  }
  origin(given) {
    const origins = Array.isArray(given) ? given : typeof given === "string" ? [given] : [];
    const payload = origins.map(origin => withLength(fields.asBytes(`${origin}`))).join("");
    if (payload.length > MAX_FRAME) throw $ERR_HTTP2_ORIGIN_LENGTH();
    this.#writeFrame(ORIGIN_FRAME, 0, latin1(payload));
  }
  altsvc(origin, value, id) {
    const payload = withLength(fields.asBytes(`${origin}`)) + fields.asBytes(`${value}`);
    if (payload.length > MAX_FRAME) throw $ERR_HTTP2_ALTSVC_LENGTH();
    if (!id || this.#streams.has(id)) this.#writeFrame(ALTSVC_FRAME, id, latin1(payload));
  }
  setLocalWindowSize(size) {
    require("internal/validators").validateInteger(size, "windowSize", 0, 2 ** 31 - 1);
    (this.#run(WINDOW, 0, (this.#windowSize = size)), this.#wrote());
  }
  getFrameCounters() {
    const facts = this.#run(DESCRIBE);
    return { framesReceived: facts[6], framesSent: facts[7] };
  }
  getCurrentState() {
    const [nextStreamID, lastProcStreamID, remoteWindowSize, tableSize, localWindowSize] = this.#run(DESCRIBE);
    return {
      effectiveLocalWindowSize: this.#windowSize,
      effectiveRecvDataLength: this.#windowSize,
      nextStreamID,
      lastProcStreamID,
      remoteWindowSize,
      localWindowSize,
      deflateDynamicTableSize: tableSize,
      inflateDynamicTableSize: tableSize,
      outboundQueueSize: this.#queuedFrames,
    };
  }
  /** What the channel has taken is still sent. */
  detach() {
    for (const stream of [...this.#stalled, ...this.#queued]) this.#dropQueue(stream);
    (this.#run(CLEAR), this.#streams.clear());
    [this.#unread, this.#isFull, this.#holdsInput] = [[], false, false];
    (this.#send(), this.#leave());
    [this.#session, this.#refused, this.#refusedSize, this.#hasRejectedSend] = [undefined, [], 0, false];
  }
}
$provide("h2_frame_parser.bind.ts:H2FrameParser", H2FrameParser);
$provideLazily("node:http2", () =>
  $isClusterWorker() ? $prelude.engine("load", "node:http2") : require("node/http2"),
);
