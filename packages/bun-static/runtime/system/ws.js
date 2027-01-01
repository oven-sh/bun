// What Bun's own "ws" needs of native code.
// Spelled: ["'`]ws["'`]

const { BINARY, CLOSE, PING, PONG, NO_STATUS, Frames, errorOf, failureOf } = require("./frames");

const [CONNECTING, OPEN, CLOSING, CLOSED] = [0, 1, 2, 3];
const [MAX_CORKED, MAX_PONGS, ABNORMAL, BODY_TIME] = [16 * 1024, 16 * 2 ** 20, 1006, 120e3];

function payloadOf(data, opcode) {
  if (typeof data === "string") return data;
  if (ArrayBuffer.isView(data))
    return $prelude.engineLeads() || $prelude.isHost(data) ? require("./interfaces").anyBytesIn(data) : data;
  const part = $hasBlobBrand?.(data) ? require("./blobs").partOf(data) : require("./enginebodies").partOfBlob(data);
  if (part?.bytes) return part.bytes;
  const method = opcode === PING ? "ping" : opcode === PONG ? "pong" : "send";
  throw new Error(`${method} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first`);
}

/** One side of a connection. A subclass has flush(), end(), terminate(), bufferedAmount, and hears of the last frame. */
class Peer {
  frames = undefined;
  context = $sys.context();
  answersPings = false;
  /** Whether promise jobs run between two messages. */
  isOutermost = true;
  isCorked = false;
  hasStopped = false;
  /** Since the last frame that it has read. See MAX_LATE_WRITES. */
  lateWrites = 0;
  #isReading = false;
  #more;
  constructor(owner, handlers) {
    [this.owner, this.handlers] = [owner, handlers];
  }
  tell(handler, a, b, c, d) {
    const outer = $sys.context();
    $sys.setContext(this.context);
    try {
      return this.owner && handler.call(this.owner, a, b, c, d);
    } catch (error) {
      $prelude.report(error);
    } finally {
      $sys.setContext(outer);
    }
  }
  onData(bytes) {
    // A stream may answer inside a write.
    if (this.#isReading) return void (this.#more ??= []).push(bytes);
    this.#isReading = true;
    try {
      for (; bytes; bytes = this.#more?.shift())
        for (let frame = !this.hasStopped && this.frames.read(bytes); frame;) {
          this.#take(frame[0], frame[1], frame[2]);
          if (this.isOutermost) $prelude.runJobs();
          frame = frame[3] && !this.hasStopped && this.frames.read();
        }
    } finally {
      this.#isReading = false;
    }
  }
  #take(kind, payload, code) {
    const { handlers } = this;
    this.lateWrites = 0;
    if (kind === PING && this.answersPings && this.bufferedAmount <= MAX_PONGS) this.pong(payload);
    if (kind > CLOSE) return this.tell(kind === PING ? handlers.ping : handlers.pong, payload);
    if (kind > 0 && kind < CLOSE) return this.tell(handlers.message, payload, kind === BINARY);
    this.hasStopped = true;
    (this.frames.writeClose(code, kind < 0 ? "" : payload), this.flush());
    this.onLastFrame(kind, payload, code);
    this.end();
  }
  send(data, opcode, isFinal, compresses) {
    if (this.frames.hasSentClose) return;
    const payload = payloadOf(data, opcode);
    // No other message can follow one that has been sent in part, or that only the compressor knows.
    let hasBegun = compresses;
    try {
      (this.frames.write(payload, opcode, isFinal, compresses), (hasBegun = true));
      if (!this.isCorked || !((this.corkedSize += data.length + 2) < MAX_CORKED) || this.bufferedAmount) this.flush();
    } catch (error) {
      if (hasBegun) this.terminate();
      throw error;
    }
  }
  ping(data = "") {
    this.send(data, PING, true, false);
  }
  pong(data = "") {
    this.send(data, PONG, true, false);
  }
  close(code = NO_STATUS, reason = "") {
    (this.frames.writeClose(code, reason), this.flush());
  }
}

/** Follows WebSocket.rs of uws_sys. It stands between a channel that a server of node:http has accepted and its handle. */
class Served extends Peer {
  #handle;
  #channel;
  /** What a broken connection did not take. */
  #lost = 0;
  /** A channel that has closed no longer says so. */
  #isBehind = false;
  corkedSize = 0;
  isServed = true;
  constructor(owner, handlers, handle) {
    super(owner, handlers);
    [this.#handle, this.#channel] = [handle, handle.channel];
    this.context = $optional("./module-graphs")?.contextOfOwner(this.#channel.below ?? this.#channel);
    [handle.channel, this.#channel.owner] = [new Bypass(this, this.#channel), this];
    (this.#channel.pause(false), this.#channel.hold(true));
  }
  onData(bytes) {
    const { corkable } = require("./connections");
    ((this.isCorked = true), corkable.add(this));
    try {
      super.onData(bytes);
    } finally {
      ((this.isCorked = false), corkable.delete(this), this.uncork());
    }
  }
  onLastFrame(kind, payload, code) {
    this.tell(this.handlers.close, kind < 0 ? kind : code, payload);
  }
  get closesAtFailure() {
    return true;
  }
  onDrain(errno) {
    if (errno) return this.terminate();
    ((this.#isBehind = false), this.#handle.onDrain(0));
    if (!this.hasStopped) this.tell(this.handlers.drain);
  }
  /** As long as anything is left, the handler only restarts the timeout of the socket. */
  onProgress() {
    if (!this.hasStopped) this.tell(this.handlers.drain);
  }
  onFailure() {
    this.terminate();
  }
  onEnd() {
    this.terminate();
  }
  onClose() {
    this.terminate();
  }
  onEvent(isSession, x) {
    this.#handle.onEvent(isSession, x);
  }
  uncork() {
    if (this.corkedSize) this.flush();
  }
  flush() {
    if (this.#channel.unsent && require("./channels").has(this.#channel, "retry")) this.#channel.retry();
    const rest = this.frames.outputFor(this.#channel);
    this.corkedSize = 0;
    const status = !rest || this.#channel.write(rest);
    if (status < 0 || (status === false && this.#losesLate())) this.#lost += rest.length;
    this.#isBehind ||= !!this.#channel.unsent;
  }
  #losesLate() {
    const { failsLate, MAX_LATE_WRITES } = require("./channels");
    return failsLate(this.#channel) && (!!this.#lost || ++this.lateWrites > MAX_LATE_WRITES);
  }
  get bufferedAmount() {
    return this.#channel.unsent + this.#lost;
  }
  getBufferedAmount() {
    return this.bufferedAmount;
  }
  end() {
    this.#channel.end();
  }
  pause() {
    // That would drop the input that a late failure waits for.
    if (this.#lost && require("./channels").failsLate(this.#channel)) return;
    if (!this.hasStopped) this.#channel.pause(true);
  }
  resume() {
    this.#channel.pause(false);
  }
  terminate(resets) {
    const handle = this.#handle;
    if (!handle.channel) return;
    this.uncork();
    [handle.channel, handle.hasSentAll, this.#lost] = [undefined, !this.#isBehind && !this.#lost, 0];
    (this.#channel.close(resets), this.frames.close());
    $prelude.soon(() => handle.onClose(0));
    if (!this.hasStopped) ((this.hasStopped = true), this.tell(this.handlers.close, ABNORMAL, Buffer.alloc(0)));
  }
}
$hidesFields(Served, "ServerWebSocket");
/** What the handle of that has for a channel. */
class Bypass {
  isHttp = false;
  isBorrowed = true;
  #served;
  #channel;
  constructor(served, channel) {
    [this.#served, this.#channel] = [served, channel];
  }
  get fd() {
    return this.#channel.fd;
  }
  get unsent() {
    return this.#channel.unsent;
  }
  write(bytes) {
    return (this.#served.uncork(), this.#channel.write(Buffer.from(bytes)));
  }
  end() {
    (this.#served.uncork(), this.#channel.end());
  }
  pause(isPaused) {
    isPaused ? this.#served.pause() : this.#served.resume();
  }
  hold() {}
  close(resets) {
    this.#served.terminate(resets);
  }
}
const [AUTO_PONG, SKIP_UTF8_VALIDATION] = [1, 2];
$provide(
  "node_http_binding.bind.ts:upgradeSocketToWebSocket",
  (server, handle, owner, handlers, handshake, maxLength, flags, deflate) => {
    const channel = server.hasAccepted?.(handle) && !handle.above && handle.channel;
    if (!channel || channel.owner !== handle || channel.unsent || channel.wantsEnd || channel.hasEnded) return;
    const served = new Served(owner, handlers, handle);
    served.frames = new Frames(served, true, maxLength, !(flags & SKIP_UTF8_VALIDATION), deflate);
    served.answersPings = !!(flags & AUTO_PONG);
    const bytes = Buffer.from(handshake);
    handle.bytesWritten += bytes.length;
    return (channel.write(bytes), served);
  },
);
$provide("node_http_binding.bind.ts:sendWebSocketFrame", (served, data, opcode, isFinal, compresses) => {
  served.send(data, opcode, isFinal, compresses);
  return served.bufferedAmount ? -1 : 1;
});
$provide("node_http_binding.bind.ts:closedWithAllDataSent", handle => !!handle.hasSentAll);

/** The two that follow websocket_client.rs. */
class Dialled extends Peer {
  readyState = OPEN;
  url = "";
  isServer = false;
  onLastFrame(kind, payload, code) {
    const { error, conclude } = this.handlers;
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSING;
    if (kind < 0) this.tell(error, errorOf(this.url, ...failureOf(kind, payload, this.isServer)), false);
    else this.tell(conclude, code, payload.toString());
  }
  close(code, reason) {
    if (this.readyState === OPEN) ((this.readyState = CLOSING), super.close(code, reason));
  }
}
$hidesFields(Dialled, "WebSocket");

class OverStream extends Dialled {
  bufferedAmount = 0;
  constructor({ isServer, url, maxPayload, skipUTF8Validation, deflate }, owner, handlers) {
    super(owner, handlers);
    [this.url, this.isServer, this.isOutermost] = [url, isServer, false];
    this.frames = new Frames(this, isServer, maxPayload, !skipUTF8Validation, deflate);
  }
  flush() {
    const bytes = this.frames.outputFor();
    if (bytes) this.tell(this.handlers.write, bytes);
  }
  end() {
    if (this.readyState !== CLOSED) this.tell(this.handlers.end);
  }
  pause() {}
  resume() {}
  terminate() {
    this.tell(this.handlers.destroy);
  }
}
$provide("WebSocket.bind.ts:createWebSocketOverStream", (...args) => new OverStream(...args));
$provide("WebSocket.bind.ts:feed", (peer, chunk) => {
  if (!ArrayBuffer.isView(chunk)) throw new TypeError("Expected a Uint8Array");
  peer.onData(require("./contexts").ownBytes(chunk));
});
$provide("WebSocket.bind.ts:streamClosed", peer => {
  [peer.readyState, peer.hasStopped] = [CLOSED, true];
  peer.frames.close();
});

class Client extends Dialled {
  #connection;
  #timer;
  #neverSent = 0;
  #isHeld = true;
  /** The frames that have come with the response, until they are delivered. */
  #rest;
  #isPaused = false;
  #isProxied;
  constructor(plan, { maxPayload, autoPong, skipUTF8Validation }, owner, handlers) {
    super(owner, handlers);
    [this.readyState, this.url, this.answersPings] = [CONNECTING, plan.url.href, autoPong];
    this.#isProxied = !!plan.proxy;
    const end = (isCutShort, isReset) => {
      if (this.#disconnect()) ((this.readyState = CLOSED), this.tell(handlers.body, null, isCutShort, isReset));
    };
    const response = (status, text, fields, rest) => {
      const accepted = this.tell(handlers.handshake, status, text, fields, !!rest);
      if (!this.#connection) return;
      if (!accepted) return void (this.#timer = setTimeout(end, BODY_TIME, true, false).unref());
      this.frames = new Frames(this, false, maxPayload, !skipUTF8Validation, accepted.deflate);
      this.#open(rest);
    };
    this.#connection = require("./upgrades").requestUpgrade(plan, {
      response,
      body: bytes => (this.#timer?.refresh(), this.tell(handlers.body, bytes)),
      end,
      fail: (...failure) => this.#finish(errorOf(this.url, ...failure)),
    });
  }
  #open(rest) {
    this.#connection.handlers = {
      data: bytes => (this.#deliverRest(), this.onData(bytes)),
      drain: () => this.tell(this.handlers.drain),
      close: () => (this.#deliverRest(), this.#finish()),
    };
    ((this.readyState = OPEN), this.hold(this.#isHeld), this.#connection.watchInPause());
    this.#rest = rest;
    (this.tell(this.handlers.open), $prelude.runJobs());
    if (!this.#isPaused || this.readyState !== OPEN) this.#deliverRest();
  }
  #disconnect() {
    const connection = this.#connection;
    [this.#neverSent, this.#connection, this.hasStopped] = [this.bufferedAmount, undefined, true];
    this.#timer = clearTimeout(this.#timer);
    return (connection?.close(), this.frames?.close(), !!connection);
  }
  #finish(error) {
    if (!this.#disconnect()) return;
    this.readyState = CLOSING;
    $prelude.soon(() => {
      this.readyState = CLOSED;
      if (error) this.tell(this.handlers.error, error, this.#isProxied);
      this.tell(this.handlers.close);
    });
  }
  get bufferedAmount() {
    return this.#neverSent + ((this.frames && this.#connection?.unsent) || 0);
  }
  flush() {
    const rest = this.frames.outputFor(this.#connection?.channel);
    if (rest) this.#connection.write(rest);
  }
  end() {
    this.#connection?.end();
  }
  pause() {
    ((this.#isPaused = true), this.#connection?.pause());
  }
  resume() {
    ((this.#isPaused = false), this.#connection?.resume());
    if (this.#rest) $prelude.soon(() => this.#isPaused || this.#deliverRest());
  }
  #deliverRest() {
    const rest = this.#rest;
    if (rest) ((this.#rest = undefined), this.onData(rest));
  }
  terminate() {
    if (this.#rest) {
      [this.readyState, this.frames.hasSentClose, this.isOutermost] = [CLOSING, true, false];
      this.#deliverRest();
    }
    const isEarly = this.readyState === CONNECTING;
    this.#finish(isEarly && errorOf(this.url, "WebSocket is closed before the connection is established"));
  }
  hold(isHeld) {
    this.#isHeld = isHeld;
    if (this.frames) this.#connection?.hold(isHeld);
  }
  remoteAddress() {
    const [address, family, port] = $sys.socketName(this.#connection?.channel?.fd ?? -1, true) ?? [];
    return family && { address, family, port };
  }
}
/** A client that planUpgrade refuses is the engine's. */
const inEngine = (name, ...args) => $engineFunction(`WebSocket.bind.ts:${name}`)(...args);
$provide("WebSocket.bind.ts:createWebSocket", (url, options, owner, handlers) => {
  const plan = require("./upgrades").planUpgrade(url, options);
  if (plan) return new Client(plan, options, owner, handlers);
  // Native code only finds them in an object of its own.
  const table = Object.assign($prelude.engine("plain"), handlers);
  return inEngine("createWebSocket", url, options, owner, table);
});
$provide("WebSocket.bind.ts:sendFrame", (peer, data, opcode, isFinal, compresses) => {
  if (!(peer instanceof Peer)) return inEngine("sendFrame", peer, data, opcode, isFinal, compresses);
  return peer.readyState === OPEN && (peer.send(data, opcode, isFinal, compresses), true);
});
$provide("WebSocket.bind.ts:detach", peer =>
  peer instanceof Peer ? (peer.owner = undefined) : inEngine("detach", peer),
);
$provide("WebSocket.bind.ts:setRef", (peer, isHeld) =>
  peer instanceof Peer ? peer.hold(isHeld) : inEngine("setRef", peer, isHeld),
);
$provide("WebSocket.bind.ts:remoteAddress", peer =>
  peer instanceof Peer ? peer.remoteAddress() : inEngine("remoteAddress", peer),
);

$provideLazily("node:ws", () => ($isClusterWorker() ? $prelude.engine("module", "ws") : require("thirdparty/ws")));
