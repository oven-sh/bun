// A connection of a server of node:http. It follows HttpContext.h of bun-uws and JSNodeHTTPServerSocket.cpp, over their parser.
// Until an upgrade, it stands between the channel and the handle of node:net.

const { copyLast, failsLate, MAX_LATE_WRITES } = require("./channels");
const { NodeHTTPResponse, guarded, areJoined } = require("./responses");

const [EBADF, EPIPE, ECONNRESET] = [-9, -32, -104];
/** Why it does not read. */
const [FOR_BODY, FOR_FLOOD, FOR_SOCKET] = [1, 2, 4];
/** The events of static_http_parser.rs. */
const [HEAD, BODY, END, DONE] = [0, 1, 2, 3];
const ASKS_FOR_UPGRADE = 6;
const [MAX_CORKED, MAX_JOINED, PARSE_ERROR_TIMEOUT] = [128 * 1024, 128 * 1024, 10e3];
const latin1 = text => Buffer.from(text, "latin1");

/** A request keeps more headers than this in one text, unless its listener reads them. */
const MAX_SEPARATE_FIELDS = 24;
/** After so many of those in a row, the parser makes that text already. That is faster unless they are read. */
const MIN_JOINED_IN_A_ROW = 16;
let joinedInARow = 0;

/** What may have output that waits. */
const corkable = new Set();
const uncorkOthers = $prelude.hooks.uncork;
$prelude.hooks.uncork = () => (uncorkOthers?.(), corkable.forEach(connection => connection.uncork()));
$prelude.hooks.mayCork?.();

/** The first way does not clear the bytes that it is about to fill. */
const copyOfBody = (input, from, to) => $sys.copyAsBuffer(input, from, to) ?? $copyOfRange(input, from, to);

class NodeHTTPServerSocket {
  #server;
  #handle;
  #channel;
  /** The same, or the one below its TLS. */
  #socket;
  #parser;
  #duplex = null;
  #onclose;
  #closeError = 0;
  /** Its responses, until the module has heard of the close. */
  #closing;
  #isHeld = false;
  #isParked = false;
  /** Whether a write to the socket has had to wait during this body. An exit with unread input would lose its end. */
  #hasLongWrite = false;
  #nextLook;

  #pauses = 0;
  /** The response whose request is getting its body. */
  #reader;
  #isParsing = false;
  #isStopped = false;
  #isDetached = false;
  #isTunnel = false;
  #passesReads = false;
  #hasPartialHead = false;
  #hasPartialBody = false;
  #bodyEndsWithInput = false;
  #parseError = 0;
  #timer;
  /** When the request began, or 0 between two. */
  #since = $prelude.clock(1);
  #hasHead = false;
  #hasTimedOut = false;
  #notifiesAfterRead = false;
  #detachesAfterRead = false;
  #leavesAfterBody = false;
  /** Whether the server has given the socket away, and calls leaveHttp behind its last messages. */
  isLeaving = false;

  #current = null;
  #waiting = [];
  #isResponding = false;
  #isIdle = true;
  /** Output in Latin-1 that waits for the end of the read, or for a tick. */
  #corked = "";
  #willUncork = false;
  /** What a broken connection did not take. It counts as unsent, so that writers stop. */
  #lost = 0;
  #lateWrites = 0;

  #hasEnded = false;
  #isShutDown = false;
  #peerEnded = false;
  #closesAfterResponse = false;
  #closesAfterAll = false;
  #closesAfterMessage = false;
  #closesAfterDrain = false;
  #closesWhenIdle = false;
  #shutsDownAfterDrain = false;

  constructor(server, handle, isSecure) {
    const { channel } = handle;
    [this.#socket, this.#isIdle] = isSecure ? [channel.below, false] : [channel, true];
    [this.#server, this.#handle, this.#channel] = [server, handle, channel];
    handle.channel = channel.owner = this;
    this.#socket.watch.context = $optional("./module-graphs")?.contextOfOwner(this.#socket);
    this.#socket.drainsOnReset = false;
    this.#parser = $sys.requestParser(require("./http").defaultHeaderSize());
    (channel.hold(false), this.updateHold(), corkable.add(this));
  }

  // TLS

  onHandshake(isComplete, error) {
    [this.#isIdle, this.#since] = [true, $prelude.clock(1)];
    this.#handle.onHandshake(isComplete, error);
  }
  onEstablished() {
    this.#handle.onEstablished();
  }
  onEvent(isSession, x) {
    this.#handle.onEvent(isSession, x);
  }
  onFailure(error) {
    this.#handle.onFailure(error);
  }

  // Input

  get #readsBehindShutdown() {
    return !!this.#reader && !this.#leavesAfterBody;
  }
  get #isDrainingBeforeClose() {
    return this.#closesAfterResponse && !this.#isResponding;
  }
  get #owesNothing() {
    return !this.#isResponding && !this.#waiting.length;
  }
  #call(f) {
    (guarded(undefined, f), $prelude.runJobs());
  }
  #noteUnheardRead() {
    this.#call(() => this.#duplex?._unrefTimer());
  }
  onData(bytes) {
    this.#read(bytes);
    // Before any other input, which may be that of a client in this process. It is a task in Bun, and so may not follow a fatal error.
    if (this.#closing && ($prelude.runJobs(), !$prelude.hasFailed() && !$prelude.engineLeads())) this.#reportClose();
  }
  #read(bytes) {
    const handle = this.#handle;
    handle.bytesRead += bytes.length;
    if (this.#shutsDownAfterDrain && this.#isShutDown) this.#noteUnheardRead();
    if (this.closed || (this.#isShutDown && !this.#isDetached && !this.#readsBehindShutdown)) return;
    if (this.#passesReads) this.#call(() => handle.handlers.data(handle, Buffer.from(bytes)));
    if (this.closed) return;
    if (this.#isStopped) return void (this.#parseError && !this.#isDetached && this.#reportParseError(bytes));
    if (this.#isDrainingBeforeClose) return;

    const wasIdle = this.#isIdle;
    let outcome;
    [this.#isParsing, this.#isIdle] = [true, false];
    try {
      outcome = this.#parse(bytes);
    } catch (error) {
      // The rest of the read is lost, so the next one would start in the middle of a message.
      throw (this.#finish(0), error);
    } finally {
      this.#isParsing = false;
    }
    if (this.closed) return;
    if (typeof outcome === "object") return this.#leaveBehindBody(outcome);
    if (this.#parseError) {
      this.#isStopped = true;
      (this.#reportParseError(bytes), this.#detachIfDue());
      if (!this.closed && this.#owesNothing)
        this.#timer = setTimeout(() => this.#finish(0), PARSE_ERROR_TIMEOUT).unref();
    }
    if (this.#closesAfterMessage) return this.#finish(0);
    if (outcome && this.#notifiesAfterRead) {
      this.#notifiesAfterRead = false;
      (this.#detachIfDue(), this.#current?.onReadParsed());
    }
    if (outcome && this.#hasPartialHead) {
      if (!this.#since) [this.#since, this.#hasHead] = [$prelude.clock(1), false];
      this.#noteUnheardRead();
    } else if (outcome && wasIdle && this.#owesNothing && !this.#hasPartialBody) this.#isIdle = true;
    this.uncork();
    if (outcome || (this.#parseError && !this.#isShutDown)) this.#closeIfDone();
  }
  #reportParseError(bytes) {
    guarded(this.#server.context, () => this.#server.onClientError(this, this.#parseError, bytes));
    $prelude.runJobs();
  }
  /** Returns whether it has taken everything, or else what follows the body of an upgrade. */
  #parse(input) {
    const server = this.#server;
    const channel = this.#channel;
    for (let from = 0; from < input.length;) {
      const list = $sys.requestParserRead(
        this.#parser,
        input,
        from,
        server.maxHeaderSize,
        server.maxHeadersCount,
        server.leniency,
        joinedInARow === MIN_JOINED_IN_A_ROW ? MAX_SEPARATE_FIELDS : 2 ** 30,
      );
      let [at, leaves] = [0, false];
      while (list[at] !== DONE) {
        const [event, first] = [list[at], at + 2];
        at = first + list[at + 1];
        if (event === END) leaves = this.#leavesAfterBody;
        const goesOn =
          event === HEAD
            ? this.#onHead(list, first, at, input)
            : event === BODY
              ? this.#onBody(list[first], list[first + 1], list[first + 2], input)
              : this.#onMessageEnd(at > first ? list.slice(first, at) : undefined);
        if (goesOn) continue;
        // A listener of the body's end has taken the connection, and what follows belongs to it.
        const rest = leaves && channel.owner !== this && list[at] === DONE && input.subarray(list[at + 2]);
        if (rest && rest.length && channel.fd >= 0) channel.owner.onData(Buffer.from(rest));
        return false;
      }
      [from, this.#parseError, this.#hasPartialHead] = [list[at + 2], list[at + 3], list[at + 4]];
      [this.#hasPartialBody, this.#bodyEndsWithInput] = [list[at + 5], list[at + 6]];
      if (leaves) return Buffer.from(input.subarray(from));
      if (this.#parseError) return false;
      if (this.#isTunnel) break;
    }
    return true;
  }
  #onHead(list, at, end, input) {
    if (this.#isDrainingBeforeClose) return (this.uncork(), this.#closeIfDone(), false);
    if (this.#isStopped || this.#isShutDown) return false;
    const [bits, isAncient, isLast, hasLength] = [list[at], list[at + 1], list[at + 2], list[at + 3]];
    const [hasEncoding, after, method, target] = [list[at + 4], list[at + 5], list[at + 6], list[at + 7]];
    const isConnect = method === "CONNECT";
    const hasBody = !isConnect && !!(hasLength || hasEncoding);
    this.#since ||= $prelude.clock(1);
    this.#isTunnel ||= isConnect;
    this.#lateWrites = 0;
    [this.#hasHead, this.#hasPartialHead, this.#hasPartialBody, this.#isIdle] = [true, false, hasLength, false];

    const awaitsDrain = !!this.#current?.awaitsDrain;
    if (this.unsent || awaitsDrain) this.#pause(FOR_FLOOD, true);
    const waits = !this.#owesNothing || awaitsDrain;
    const fields = end === at + 9 ? list[at + 8] : list.slice(at + 8, end);
    const hasMany = areJoined(fields) || fields.length > 2 * MAX_SEPARATE_FIELDS;
    const response = new NodeHTTPResponse(this, fields, hasBody, isAncient, isLast, waits);
    waits ? this.#waiting.push(response) : this.#begin(response, isLast);
    const handsOff = isConnect || (!hasBody && (bits & ASKS_FOR_UPGRADE) === ASKS_FOR_UPGRADE);
    const rest = handsOff && after ? Buffer.from(input.subarray(input.length - after)) : undefined;
    const url = /[^\0-\x7f]/.test(target) ? latin1(target).toString() : target;
    const { onRequest, context } = this.#server;
    response.dispatch(context, () =>
      onRequest(url, method, bits, response, hasBody, this, false, this.#duplex, !!isAncient, rest, waits),
    );
    if (hasMany) joinedInARow = response.joinFields() ? Math.min(joinedInARow + 1, MIN_JOINED_IN_A_ROW) : 0;
    if (!this.closed) this.#hasPartialBody = hasBody;
    return (this.updateHold(), !this.closed && (!this.#isShutDown || this.#readsBehindShutdown));
  }
  #onBody(from, to, isLast, input) {
    this.#lateWrites = 0;
    if (isLast) this.#noteMessageEnd();
    this.#reader?.onBody(to - from === input.length ? input : copyOfBody(input, from, to), isLast);
    return isLast || (!this.closed && (!this.#isShutDown || this.#readsBehindShutdown));
  }
  #noteMessageEnd() {
    this.#since = 0;
    this.#hasHead = this.#hasTimedOut = this.#hasPartialBody = this.#hasLongWrite = false;
    if (!this.#leavesAfterBody && this.#owesNothing) this.#isIdle = true;
  }
  #onMessageEnd(trailers) {
    const leaves = this.#leavesAfterBody;
    (this.#noteMessageEnd(), (this.#leavesAfterBody = false));
    if (this.#endBody(trailers)) $prelude.runJobs();
    if (this.#closesAfterMessage) this.#finish(0);
    return !this.closed && (!this.#isShutDown || leaves);
  }
  #endBody(trailers) {
    const reader = this.#reader;
    if (reader) (reader.onBodyEnd(trailers), (this.#reader = undefined), this.updateHold());
    return !!reader;
  }
  #leaveBehindBody(rest) {
    const socket = this.#duplex;
    if (this.closed) return;
    if (!this.leaveHttp()) this.detachParser(true);
    this.#call(() => this.#onclose(socket, rest));
  }
  onEnd() {
    const [leaves, isDetached] = [this.#leavesAfterBody, this.#isDetached];
    this.#peerEnded = true;
    this.#call(() => this.#handle.onEnd());
    if (this.closed) return;
    if (leaves) {
      this.#leavesAfterBody = false;
      return (this.#endBody(), $prelude.runJobs(), this.#leaveBehindBody(Buffer.alloc(0)));
    }
    if (isDetached) return;
    if (this.unsent || this.#current?.awaitsDrain || (this.#server.allowsHalfOpen && !this.#owesNothing))
      this.#closesAfterAll = true;
    else this.#finish(0);
  }
  #pause(reason, isOn) {
    if (isOn && reason !== FOR_SOCKET && this.#isDetached) return;
    // That would drop the input that a late failure waits for.
    if (isOn && this.#lost && failsLate(this.#channel)) return;
    const before = this.#pauses;
    this.#pauses = isOn ? before | reason : before & ~reason;
    if (!before === !this.#pauses) return;
    (this.#channel?.pause(!!this.#pauses), this.updateHold());
    // No read is going to tell.
    if (this.#pauses && this.#lost) $prelude.soon(() => this.#pauses && this.#finish(0));
  }

  // Output

  #transmit(bytes, mayChange, offered) {
    const channel = this.#channel;
    if (!channel || this.#isShutDown) return;
    const status = this.#lost ? EPIPE : channel.write(bytes, offered);
    if (status === false && mayChange) copyLast(channel, bytes);
    if (status < 0) this.#lose(status, bytes.length);
    else if (status === false && failsLate(channel) && ++this.#lateWrites > MAX_LATE_WRITES)
      (this.#pause(this.#pauses, false), (this.#lost += bytes.length));
    if (status !== true) this.updateHold();
  }
  #lose(errno, count) {
    if (!this.#lost && this.#pauses) $prelude.soon(() => this.#finish(errno === ECONNRESET ? errno : 0));
    this.#lost += count;
  }
  /** Sends what is corked and then the rest, as far as that needs no copy. Returns how much of the rest is dealt with. */
  #offer(bytes, after) {
    const before = this.#corked;
    if (!this.#channel?.isReady || this.#lost || this.#isShutDown) return 0;
    const status = this.#channel.offer(before, bytes, after);
    const count = status < 0 ? before.length + bytes.length + after.length : status;
    this.#corked = count < before.length ? before.slice(count) : "";
    if (status < 0) (this.#lose(status, count), this.updateHold());
    return Math.max(count - before.length, 0);
  }
  uncork() {
    if (this.#corked) this.#offer("", "");
    const text = this.#corked;
    if (text) ((this.#corked = ""), this.#transmit(latin1(text)));
  }
  dropCorked() {
    this.#corked = "";
  }
  uncorkSoon(hasHead) {
    if (hasHead && !this.#isParsing) this.uncork();
    if (this.#isParsing || this.#willUncork || !this.#corked) return;
    this.#willUncork = true;
    process.nextTick(() => ((this.#willUncork = false), this.uncork()));
  }
  /** Strings are in Latin-1. */
  send(before, data, after, isCopy) {
    if (typeof data === "string") this.#corked += before + data + after;
    else ((this.#corked += before), this.#sendBytes(data, after, isCopy));
    if (this.#corked.length >= MAX_CORKED || this.unsent) this.uncork();
  }
  #sendBytes(data, after, isCopy) {
    const count = this.#offer(data, after);
    if (count >= data.length) return ((this.#corked += after.slice(count - data.length)), this.uncork());
    if (this.#corked && data.length <= MAX_JOINED) {
      this.#transmit(Buffer.concat([latin1(this.#corked), data, latin1(after)]));
      this.#corked = "";
    } else (this.uncork(), this.#transmit(data, !isCopy, count), (this.#corked = after), this.uncork());
  }
  onDrain(errno) {
    if (errno) return this.#lose(errno, 1);
    if (this.#handle.isWriting) this.#call(() => this.#handle.onDrain(0));
    if (!this.unsent) this.#current?.onDrain();
    if (this.closed || this.unsent) return;
    (this.#pause(FOR_FLOOD, false), this.updateHold());
    if (!this.#shouldClose) return;
    if (this.#shutsDownAfterDrain && !this.#isShutDown) return (this.#shutDown(), this.#peerEnded && this.#finish(0));
    if (!this.#isResponding || this.#closesAfterDrain || (this.#closesAfterAll && !this.#server.allowsHalfOpen))
      (this.#shutDown(), this.#finish(0));
  }

  // Closing

  get #shouldClose() {
    return (
      this.#closesAfterResponse ||
      this.#closesAfterDrain ||
      (this.#closesAfterAll && !this.#waiting.length) ||
      (this.#closesWhenIdle && this.#isIdle)
    );
  }
  #closeIfDone() {
    if (this.#shouldClose && !this.#isResponding && !this.unsent) (this.#shutDown(), this.#finish(0));
  }
  #shutDown() {
    this.#isShutDown = true;
    (this.#channel?.end(), this.#pause(FOR_FLOOD, false));
  }
  /** Returns the responses that it had. */
  #release() {
    const responses = [...(this.#current ? [this.#current] : []), ...this.#waiting];
    [this.#channel, this.#waiting, this.#corked, this.#lost] = [undefined, [], "", 0];
    ($sys.requestParserFree(this.#parser), clearTimeout(this.#timer), corkable.delete(this));
    for (const response of responses) response.onClosed();
    return (this.updateHold(), this.#server.forget(this), responses);
  }
  #finish(errno, resets) {
    if (this.#leavesAfterBody && !this.closed)
      ((this.#leavesAfterBody = false), this.#endBody(), errno && $prelude.runJobs());
    if (this.closed) return;
    this.#channel.close(resets);
    this.#closeError = errno;
    this.#closing = this.#release();
    // A handler that waits for a file has yet to listen to the "close" of its response.
    const report = () => (this.#reportClose(), require("./loop").refillTasks());
    $prelude.engineLeads() ? require("./mail").postOwn(report) : $prelude.soon(report);
  }
  #reportClose() {
    const responses = this.#closing;
    if (!responses) return;
    this.#closing = undefined;
    for (const response of responses) response.release();
    guarded(undefined, () => this.#onclose?.());
    guarded(undefined, () => this.#handle.onClose(this.#closeError));
    this.#duplex = this.#current = this.#onclose = this.#reader = null;
  }
  onClose(errno) {
    this.#finish(errno);
  }
  /** An unanswered request keeps the process alive. A body that nothing reads behind its answer does not. */
  updateHold() {
    const isBusy = !!this.#waiting.length || this.#current?.finished === false;
    this.#isParked = !!this.#pauses && (!!this.#reader || this.#isParked) && !isBusy && !this.unsent;
    const isDone = this.#isParked && !this.#isDelivering();
    const isHeld = !this.closed && (isBusy || (!isDone && (!!this.#reader || this.#server.isHeld)));
    if (isHeld !== this.#isHeld) ((this.#isHeld = isHeld), $prelude.hold(isHeld ? 1 : -1));
  }
  /** Whether the kernel still has some of a long write. No event tells when that is over. */
  #isDelivering() {
    this.#hasLongWrite &&= !this.closed && $sys.socketHasOutput(this.#channel.fd);
    if (this.#hasLongWrite)
      this.#nextLook ??= setTimeout(() => ((this.#nextLook = undefined), this.updateHold()), 50).unref();
    return this.#hasLongWrite;
  }

  // For the handle

  get isHttp() {
    return true;
  }
  get fd() {
    return this.#channel?.fd ?? -1;
  }
  get unsent() {
    return (this.#channel?.unsent ?? 0) + this.#lost;
  }
  write(bytes) {
    if (this.closed || (this.#isShutDown && bytes.length)) return this.closed ? EBADF : EPIPE;
    if (!this.#hasEnded) (this.uncork(), this.#transmit(bytes, true));
    this.#hasLongWrite ||= !!this.#hasPartialBody && bytes.length > 0 && this.unsent > 0;
    return !this.unsent;
  }
  end() {
    if (this.closed || this.#hasEnded) return;
    this.#hasEnded = true;
    (this.#detachIfDue(), this.uncork());
    if (this.unsent) this.#closesAfterResponse = this.#shutsDownAfterDrain = true;
    else this.#shutDown();
  }
  pause(isPaused) {
    this.#pause(FOR_SOCKET, isPaused);
  }
  hold() {}
  closeForHandle(resets) {
    if (resets) this.#finish(0, true);
    else if (!this.#shutsDownAfterDrain || this.unsent || this.#isShutDown) this.close();
    else (([this.#shutsDownAfterDrain, this.#closesAfterDrain] = [false, true]), this.setCut(false));
  }

  // For the responses

  get isClosing() {
    return this.#closesAfterMessage;
  }
  #begin(response, isLast) {
    this.#current?.release();
    [this.#current, this.#isResponding, this.#isIdle, this.#closesAfterResponse] = [response, true, false, !!isLast];
  }
  startResponse(response, isLast) {
    return this.#waiting[0] === response && (this.#begin(this.#waiting.shift(), isLast), true);
  }
  finishResponse(isLast) {
    [this.#isResponding, this.#isIdle] = [false, !this.#waiting.length];
    this.#closesAfterResponse ||= isLast;
    this.uncork();
    if (!this.#isParsing) this.#closeIfDone();
  }
  countWritten(count) {
    this.#handle.bytesWritten += count;
  }
  setReader(response, reads) {
    if (reads || this.#reader === response) this.#reader = reads ? response : undefined;
  }
  setCut(isCut) {
    if (this.#channel?.below) this.#channel.isCut = isCut;
  }
  get hasQueue() {
    return this.#waiting.length > 0;
  }
  /** Whether too many responses wait for each to have a copy of its output. */
  get isCrowded() {
    return this.#waiting.length > 2;
  }
  pauseBody(isPaused) {
    this.#pause(FOR_BODY, isPaused);
  }
  notifyWhenReadParsed() {
    return this.#isParsing && (this.#notifiesAfterRead = true);
  }
  closeAfterMessage(dropsOutput) {
    if (!this.#isParsing || this.#isTunnel) return false;
    if (dropsOutput) this.dropCorked();
    return (this.#closesAfterMessage = true);
  }

  // For the module

  get duplex() {
    return this.#duplex;
  }
  set duplex(socket) {
    this.#duplex = socket;
  }
  get onclose() {
    return this.#onclose;
  }
  set onclose(callback) {
    this.#onclose = callback;
  }
  get closed() {
    return !this.#channel;
  }
  get closeError() {
    return this.#closeError || undefined;
  }
  get peerEnded() {
    return this.#peerEnded;
  }
  get finSent() {
    return this.#hasEnded && this.#isShutDown && !this.closed;
  }
  get response() {
    return this.#current;
  }
  close() {
    this.uncork();
    if (!this.closeAfterMessage(false)) this.#finish(0);
  }
  closeIfIdle() {
    if (this.closed || !this.#isIdle) return false;
    const hasRefused = !this.#since && this.#isStopped && !this.#parseError;
    if (!hasRefused && ((this.#since && this.#reader) || this.#hasPartialBody || this.#hasPartialHead)) return false;
    if (this.#since && this.unsent) return ((this.#closesWhenIdle = true), false);
    return (this.uncork(), this.#finish(0), true);
  }
  copyAccessors(to, from) {
    $making(() => Object.defineProperties(to, Object.getOwnPropertyDescriptors(from)));
  }
  isRequestTimedOut(forHead, forAll) {
    if (this.closed || this.#isDetached || this.#hasTimedOut || !this.#since) return false;
    const age = $prelude.clock(1) - this.#since;
    return (this.#hasTimedOut = (forHead >= 1 && !this.#hasHead && age > forHead) || (forAll >= 1 && age > forAll));
  }
  setRawReads(isOn) {
    this.#passesReads = isOn;
  }
  stopParsing() {
    this.#isStopped = true;
  }
  /** Returns whether the end of the input has cut a request short. */
  finishParsing() {
    if (this.closed || this.#isStopped) return false;
    if (this.#bodyEndsWithInput) ((this.#bodyEndsWithInput = false), this.#noteMessageEnd(), this.#endBody());
    return (this.#isStopped = !this.closed && !!(this.#hasPartialHead || this.#hasPartialBody));
  }
  detachParser(hasTakenRest) {
    this.#isStopped = this.#passesReads = this.#isDetached = true;
    this.#isTunnel ||= hasTakenRest;
    if (hasTakenRest) this.isLeaving = true;
    this.#pause(FOR_BODY | FOR_FLOOD, false);
  }
  #detachIfDue() {
    if (this.#detachesAfterRead) this.detachParser(false);
  }
  detachParserAfterRead() {
    if (!this.#hasEnded && this.notifyWhenReadParsed()) this.#detachesAfterRead = true;
    else this.detachParser(false);
  }
  leaveHttpAfterBody() {
    [this.#passesReads, this.#leavesAfterBody] = [false, true];
    this.isLeaving = true;
  }
  get leavesAfterBody() {
    return this.#leavesAfterBody;
  }
  leaveHttp() {
    const [handle, channel] = [this.#handle, this.#channel];
    this.isLeaving = false;
    if ((this.uncork(), this.closed || this.#hasEnded)) return false;
    for (const response of this.#release()) response.release();
    [handle.channel, channel.owner, this.#socket.drainsOnReset, handle.hasLeftHttp] = [channel, handle, true, true];
    (channel.pause(false), channel.pause(!!(this.#pauses & FOR_SOCKET)), channel.hold(handle.isHeld));
    this.#duplex = this.#current = this.#reader = null;
    return true;
  }
}

const isolated = callback => error => {
  try {
    callback(error);
  } catch (thrown) {
    $prelude.report(thrown);
  }
};
/** Over TLS the writes of one tick make a batch, in which a callback that throws would keep the others from being called. */
function isolateCallbacks(socket) {
  const { _writev } = socket;
  if (!_writev) return;
  socket._writev = function (entries, done) {
    if (!this._writableState.allNoop) for (const entry of entries) entry.callback = isolated(entry.callback);
    return _writev.call(this, entries, done);
  };
}

module.exports = { NodeHTTPServerSocket, corkable, isolateCallbacks };
