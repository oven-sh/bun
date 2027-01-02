// The WebSockets of Bun.serve: their options, the upgrade and ServerWebSocket.

const { linesFor, refuseVersion } = require("./answers");
const { anyBytesIn, codedTypeError } = require("./interfaces");
const { asNativeClass, receivers, call, whileCorked } = require("./serving");

const invalid = message => codedTypeError("ERR_INVALID_ARG_TYPE", message);

// Options, as in WebSocketServerContext.rs

/** The bits of uWebSockets for the compressor and for the decompressor. */
// prettier-ignore
const COMPRESSIONS = new Map([
  [false, [0, 0]], ["disable", [0, 0]], [true, [1, 1]], ["shared", [1, 1]], ["dedicated", [248, 15]],
  ["3KB", [145, 11]], ["4KB", [146, 12]], ["8KB", [163, 13]], ["16KB", [180, 14]],
  ["32KB", [197, 15]], ["64KB", [214, 15]], ["128KB", [231, 15]], ["256KB", [248, 15]],
]);
function copyOfCompression(given) {
  if (!$isObject(given)) return given;
  const { compress, decompress } = $optionsIn(given);
  return { compress, decompress };
}
function compressionOf(given) {
  if (given == null || typeof given === "boolean") return given ? 1 | (1 << 8) : 0;
  if (!$isObject(given)) return;
  const { compress, decompress } = given;
  const [ours, theirs] = [COMPRESSIONS.get(compress ?? false)?.[0], COMPRESSIONS.get(decompress ?? false)?.[1]];
  if (ours === undefined || theirs === undefined) return;
  return ours || theirs ? (compress == null ? 1 : ours) | ((theirs || 1) << 8) : 0;
}
/** Undefined if the engine has to say what is wrong with them. */
function readWebSocketOptions(given) {
  const options = $optionsIn(given);
  const handlers = { __proto__: null };
  for (const name of ["error", "message", "open", "close", "drain", "ping", "pong"]) {
    const handler = options[name] ?? "";
    if (handler !== "" && typeof handler !== "function") return;
    handlers[name] = handler || undefined;
  }
  const perMessageDeflate = copyOfCompression(options.perMessageDeflate);
  const compression = compressionOf(perMessageDeflate);
  const numbers = [
    options.maxPayloadLength ?? 2 ** 24,
    options.idleTimeout ?? 120,
    options.backpressureLimit ?? 2 ** 24,
  ];
  const flags = [options.closeOnBackpressureLimit ?? false, options.sendPings ?? true, options.publishToSelf ?? false];
  if (compression === undefined || !numbers.every(Number.isSafeInteger) || flags.some(x => typeof x !== "boolean"))
    return;
  const [maxLength, timeout, limit] = numbers.map(n => Math.min(Math.max(n, 0), 2 ** 32 - 1));
  if (timeout > 960) return;
  const behavior = [compression, maxLength, timeout && Math.max(timeout, 8), limit, flags[0], flags[1]];
  // For a later move to the engine. The program may have changed its object by then.
  const asRead = () => ({
    ...handlers,
    perMessageDeflate,
    maxPayloadLength: numbers[0],
    idleTimeout: numbers[1],
    backpressureLimit: numbers[2],
    closeOnBackpressureLimit: flags[0],
    sendPings: flags[1],
    publishToSelf: flags[2],
  });
  return { asRead, handlers, behavior, publishesToSelf: flags[2], context: $sys.context() };
}

// The upgrade

// prettier-ignore
const OF_HANDSHAKE = ["upgrade", "connection", ...["accept", "key", "version", "protocol", "extensions"].map(x => `sec-websocket-${x}`)];
function upgrade(exchange, request, options) {
  if (exchange.isOver || !exchange.mayUpgrade) return false;
  const { Headers, fieldsOf } = require("./headers");
  const headers = Reflect.get(require("./bodies").Request.prototype, "headers", request);
  const offered = name => Headers.prototype.get.call(headers, name) ?? "";
  const [key, protocols, extensions] = ["key", "protocol", "extensions"].map(x => offered(`sec-websocket-${x}`));
  if (!/(^|,)[ \t]*websocket[ \t]*(,|$)/i.test(offered("upgrade")) || !/^[A-Za-z\d+/]{22}==$/.test(key)) return false;
  if (offered("sec-websocket-version") !== "13") return (refuseVersion(exchange), false);

  if (options != null && !$isObject(options)) throw invalid("upgrade options must be an object");
  const { data, headers: given } = $optionsIn(options ?? {});
  if (given != null && !$isObject(given)) throw invalid("upgrade options.headers must be a Headers or an object");
  const fields = given == null ? undefined : fieldsOf(new Headers(given));
  const protocol = fields?.get("sec-websocket-protocol") ?? protocols;
  for (const name of OF_HANDSHAKE) fields?.remove(name);
  // A getter of the options may have done anything.
  if (exchange.isOver || !exchange.mayUpgrade || !$sys.exchangeCanUpgrade(exchange.id)) return false;

  const lines = linesFor(exchange, fields);
  exchange.onUpgrade();
  receivers.set(exchange.id, new Peer(exchange, data));
  const isUpgraded = call($sys.exchangeUpgrade, [exchange.id, lines, key, protocol, extensions]) === 1;
  if (!isUpgraded) receivers.delete(exchange.id);
  exchange.endBody();
  return isUpgraded;
}

// Connections

/** The state of a ServerWebSocket. */
class Peer {
  isOpen = false;
  binaryType = "nodebuffer";
  address;
  constructor({ id, listener, closing }, data) {
    this.id = id;
    this.listener = listener;
    this.closing = closing;
    this.data = data;
    this.socket = new ServerWebSocket(this);
  }
  /** Gives the handler, and makes its context the current one if it has any. */
  #enter(name) {
    const { handlers, context } = this.listener.webSocket;
    return ($sys.setContext(context ?? $sys.context()), handlers[name]);
  }
  #report(error) {
    const handler = this.#enter("error");
    handler ? handler(error, this.socket) : $prelude.report(error);
  }
  onOpen() {
    this.isOpen = true;
    this.listener.peers++;
    try {
      this.#enter("open")?.(this.socket);
    } catch (error) {
      this.close($sys.peerClose);
      this.#report(error);
    }
  }
  /** The connection has gone during the upgrade. */
  onAbort() {
    this.closing.abort();
  }
  onMessage(name, message) {
    try {
      this.#enter(name)?.(this.socket, typeof message === "string" ? message : this.#asBinary(message));
    } catch (error) {
      this.#report(error);
    }
  }
  #asBinary(bytes) {
    const type = this.binaryType;
    if (type === "nodebuffer") return bytes;
    return type === "uint8array"
      ? new Uint8Array(bytes.buffer)
      : type === "arraybuffer"
        ? bytes.buffer
        : require("./contents").valueOfBytes(bytes, "blob");
  }
  onWritable() {
    try {
      if (this.isOpen) this.#enter("drain")?.(this.socket);
    } catch (error) {
      this.#report(error);
    }
  }
  onClose(code, reason) {
    this.isOpen = false;
    receivers.delete(this.id);
    try {
      this.closing.abort();
      this.#enter("close")?.(this.socket, code, reason);
    } catch (error) {
      this.#report(error);
    } finally {
      this.listener.peers--;
    }
  }

  close(native, code = 0, reason = "") {
    if (!this.isOpen) return;
    this.isOpen = false;
    call(native, [this.id, code, reason]);
  }
  send(name, accepts, message, compresses) {
    if (!this.isOpen) return 0;
    checkCompression(name, compresses);
    return call($sys.peerSend, [this.id, payloadOf(name, accepts, message), compresses === true]) || 0;
  }
  sendControl(name, opcode, message) {
    if (!this.isOpen) return 0;
    const payload = payloadOf(name, CONTROL, message ?? "");
    const size = Buffer.byteLength(payload);
    if (size > 125) throw new RangeError(`The data size must not be greater than 125 bytes. Received ${size} bytes.`);
    return call($sys.peerSend, [this.id, payload, false, opcode]) || 0;
  }
  publish(name, accepts, topic, message, compresses) {
    topic = validTopic(name, topic, accepts === TEXT);
    checkCompression(name, compresses);
    const payload = payloadOf(name, accepts, message);
    const { id, webSocket, real, isTerminated } = this.listener;
    if (!topic || isTerminated) return 0;
    const sender = this.isOpen && !webSocket.publishesToSelf ? this.id : 0;
    const size = call($sys.serverPublish, [id, sender, topic, payload, compresses === true]);
    return real?.publish(topic, payload, compresses === true) || size || 0;
  }
  withTopic(name, native, topic) {
    return this.isOpen && call(native, [this.id, validTopic(name, topic, false)]) === 1;
  }
}

/** What a function takes as a message. The first two convert other values to text. */
const [ANY, ANY_OR_NULL] = [0, 1];
const [TEXT, BINARY, CONTROL] = ["a string", "a Blob or BufferSource", "a string, Blob, or BufferSource"];
function payloadOf(name, accepts, message) {
  if (typeof message === "object" && message instanceof String) message = `${message}`;
  if (typeof message === "string" && accepts !== BINARY) return message;
  if (message == null && accepts === ANY) throw new Error(`${name} requires a non-empty message`);
  const bytes = accepts !== TEXT && $isObject(message) && (anyBytesIn(message) ?? bytesOfBlob(name, message));
  if (bytes) return bytes;
  if (typeof accepts === "string") throw new Error(`${name} expects ${accepts}`);
  return `${message}`;
}
function bytesOfBlob(name, blob) {
  if (!$inheritsBlob(blob)) return;
  const bytes = (require("./blobs").partOf(blob) ?? require("./enginebodies").partOfBlob(blob))?.bytes;
  if (bytes instanceof Uint8Array) return bytes;
  throw new Error(`${name} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first`);
}
function validTopic(name, topic, mayBeEmpty) {
  if (typeof topic === "object" && topic instanceof String) topic = `${topic}`;
  if (typeof topic !== "string") throw $ERR_INVALID_ARG_TYPE("topic", "string", topic);
  if (!topic && !mayBeEmpty) throw new Error(`${name} requires a non-empty topic name`);
  return topic;
}
function checkCompression(name, compresses) {
  if (compresses !== undefined && typeof compresses !== "boolean")
    throw new Error(`${name} expects compress to be a boolean`);
}
/** For server.publish. */
function publish({ id, webSocket }, topic, rest) {
  if (topic == null) throw invalid("server.publish() expects a topic string as its first argument");
  topic = `${topic}`;
  if (!rest.length) throw invalid("server.publish() expects a message as its second argument");
  const payload = payloadOf("publish", ANY_OR_NULL, rest[0]);
  if (!webSocket) return 0;
  if (!topic) throw new Error("publish requires a topic string");
  return call($sys.serverPublish, [id, 0, topic, payload, rest[1] === undefined || !!rest[1]]) || 0;
}

// prettier-ignore
const BINARY_TYPES = {
  __proto__: null, nodebuffer: "nodebuffer", Buffer: "nodebuffer", buffer: "nodebuffer", blob: "blob",
  arraybuffer: "arraybuffer", ArrayBuffer: "arraybuffer", uint8array: "uint8array", Uint8Array: "uint8array",
};
class ServerWebSocket {
  #peer;
  constructor(peer = undefined) {
    if (!(peer instanceof Peer)) throw new Error("Cannot construct ServerWebSocket");
    this.#peer = peer;
  }
  get binaryType() {
    return this.#peer.binaryType;
  }
  set binaryType(type) {
    if (typeof type !== "string" && !(type instanceof String))
      throw invalid("ServerWebSocket.binaryType must be a string");
    if (!BINARY_TYPES[type])
      throw invalid('ServerWebSocket.binaryType must be "nodebuffer", "arraybuffer", "uint8array", or "blob"');
    this.#peer.binaryType = BINARY_TYPES[type];
  }
  close(code, reason, _) {
    if (!this.#peer.isOpen) return;
    if (code !== undefined && typeof code !== "number") throw invalid("close requires a numeric code or undefined");
    this.#peer.close($sys.peerEnd, (code ?? 1000) | 0, reason === undefined ? "" : `${reason}`);
  }
  cork(callback) {
    if (typeof callback !== "function") throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    return whileCorked(this.#peer.id, () => Reflect.apply(callback, this, [this]));
  }
  get data() {
    return this.#peer.data;
  }
  set data(data) {
    this.#peer.data = data;
  }
  getBufferedAmount() {
    return (this.#peer.isOpen && $sys.peerBuffered(this.#peer.id)) || 0;
  }
  get isPaused() {
    return this.#peer.isOpen && $sys.peerIsPaused(this.#peer.id) === 1;
  }
  isSubscribed(topic) {
    return this.#peer.withTopic("isSubscribed", $sys.peerIsSubscribed, topic);
  }
  pause() {
    if (this.#peer.isOpen) call($sys.peerPause, [this.#peer.id, true]);
  }
  ping(message) {
    return this.#peer.sendControl("ping", 9, message);
  }
  pong(message) {
    return this.#peer.sendControl("pong", 10, message);
  }
  publish(topic, message, compresses) {
    return this.#peer.publish("publish", ANY, topic, message, compresses);
  }
  publishBinary(topic, message, compresses = undefined) {
    return this.#peer.publish("publishBinary", BINARY, topic, message, compresses);
  }
  publishText(topic, message, compresses = undefined) {
    return this.#peer.publish("publishText", TEXT, topic, message, compresses);
  }
  get readyState() {
    return this.#peer.isOpen ? 1 : 3;
  }
  get remoteAddress() {
    return (this.#peer.address ??= $sys.peerAddress(this.#peer.id)[0]);
  }
  resume() {
    if (this.#peer.isOpen) call($sys.peerPause, [this.#peer.id, false]);
  }
  send(message, compresses) {
    return this.#peer.send("send", ANY, message, compresses);
  }
  sendBinary(message, compresses) {
    return this.#peer.send("sendBinary", BINARY, message, compresses);
  }
  sendText(message, compresses) {
    return this.#peer.send("sendText", TEXT, message, compresses);
  }
  subscribe(topic) {
    return this.#peer.withTopic("subscribe", $sys.peerSubscribe, topic);
  }
  get subscriptions() {
    return (this.#peer.isOpen && $sys.peerSubscriptions(this.#peer.id)) || [];
  }
  terminate() {
    this.#peer.close($sys.peerClose);
  }
  unsubscribe(topic) {
    return this.#peer.withTopic("unsubscribe", $sys.peerUnsubscribe, topic);
  }
}
asNativeClass(ServerWebSocket);
$prelude.addUnexported("ServerWebSocket", ServerWebSocket.prototype);

module.exports = { publish, readWebSocketOptions, upgrade };
