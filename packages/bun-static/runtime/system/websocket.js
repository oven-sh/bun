// The WebSocket client, as src/runtime/webcore/WebSocket.rs. handshake.js opens it, or leaves it to the engine.
// Spelled: \bWebSocket\b

// prettier-ignore
const { asInterface, constructInEngine, codedTypeError, anyBytesIn, piecesOf, copyOf, decodeText, ByteBuffer, joinOwned, joinShort } = require("./interfaces");
const { CloseEvent, ErrorEvent, messageEvent, defineHandler, setInEngine } = require("./events");
const { optionsFrom, planOf, Handshake } = require("./handshake");

const [CONNECTING, OPEN, CLOSING, CLOSED] = [0, 1, 2, 3];
const [MORE, TEXT, BINARY, CLOSE, PING, PONG] = [0, 1, 2, 8, 9, 10];
const [COMPRESSED, FRAGMENT] = [64, -1];
const [MAX_CONTROL, MAX_MESSAGE, MAX_PONGS] = [125, 128 * 2 ** 20, 16 * 2 ** 20];
const [CLOSING_TIME, MAX_QUOTED, MAX_UNCHECKED] = [30e3, 1024, 2 ** 20];
const NOTHING = Buffer.alloc(0);
const crypto = require("node:crypto");
const isCloseCode = n => (n >= 1000 && n <= 1003) || (n >= 1007 && n <= 1014) || (n >= 3000 && n <= 4999);

const [DEFLATE_RAW, INFLATE_RAW, SYNC_FLUSH, MIN_COMPRESSED] = [5, 6, 2, 860];
const END_OF_FLUSH = Buffer.from([0, 0, 255, 255]);
/** For those who have subscribed since a socket was made. */
const publish = (name, message) =>
  $optional("node:diagnostics_channel")?.channel(`undici:websocket:${name}`).publish(message);
let sharedRoom;
/** RFC 7692. */
class Compression {
  #deflater = 0;
  #inflater = 0;
  terms = {
    server_no_context_takeover: 0,
    client_no_context_takeover: 0,
    server_max_window_bits: 0,
    client_max_window_bits: 0,
  };
  /** Undefined if the server may not answer so. */
  static agreedIn(answer) {
    const [[name, ...terms], made] = [answer.split(";").map(require("./headers").trimmed), new Compression()];
    for (const term of terms) {
      const [, flag, key = flag, , bits = 15] = /^(?:(\w+_takeover)|(\w+_bits)=("?)([89]|1[0-5])\3)$/.exec(term) ?? [];
      if (made.terms[key] !== 0) return;
      made.terms[key] = +bits;
    }
    if (name === "permessage-deflate") return made;
  }
  get description() {
    const shown = ([key, bits]) =>
      bits % 15 ? `; ${key}=${bits}` : bits && key.endsWith("takeover") ? `; ${key}` : "";
    return "permessage-deflate" + Object.entries(this.terms).map(shown).join("");
  }
  #open(mode, bits) {
    return $sys.codecOpen(mode, new Int32Array([bits || 15, -1, 8, 0]), -1);
  }
  /** Undefined if it goes as it is. */
  deflate(bytes) {
    const { client_max_window_bits: bits, client_no_context_takeover: forgets } = this.terms;
    const out = $sys.codecDrain(
      (this.#deflater ||= this.#open(DEFLATE_RAW, bits === 8 ? 9 : bits)),
      bytes,
      SYNC_FLUSH,
      bytes.length + 256,
      2 ** 28,
    );
    if (forgets || !out) $sys.codecReset(this.#deflater);
    return out?.subarray(0, -END_OF_FLUSH.length);
  }
  /** Undefined for bad data, and null for too much. */
  inflate(payload) {
    const id = (this.#inflater ||= this.#open(INFLATE_RAW, this.terms.server_max_window_bits));
    const [input, room, pieces] = [
      Buffer.concat([payload, END_OF_FLUSH]),
      (sharedRoom ??= Buffer.allocUnsafe(32768)),
      [],
    ];
    const step = left => $sys.codecStep(id, SYNC_FLUSH, input, input.length - left, left, room, 0, room.length);
    if (this.terms.server_no_context_takeover) $sys.codecReset(id);
    let result = step(input.length);
    // The message before has ended the stream.
    if (result?.[1] === input.length && result[0] === room.length) ($sys.codecReset(id), (result = step(input.length)));
    for (let size = 0; result?.length === 2; result = step(result[1])) {
      pieces.push($sys.copyOfBytes(room, 0, room.length - result[0]));
      if ((size += room.length - result[0]) > MAX_MESSAGE) return null;
      if (result[0]) return Buffer.concat(pieces);
      if (size > MAX_UNCHECKED && $prelude.isHeapNearlyFull()) throw new RangeError("Out of memory");
    }
  }
  close() {
    ($sys.codecClose(this.#deflater), $sys.codecClose(this.#inflater));
  }
}
/** Of the first two bytes of a frame: a text, the end of a code, and a detail. */
function violationIn(first, second, isInMessage, mayCompress) {
  const opcode = first & 15;
  if (first & 48) return ["RSV2 and RSV3 must be clear", "UNEXPECTED_RSV_2_3"];
  if (first & COMPRESSED && !(mayCompress && opcode !== MORE && opcode < CLOSE))
    return ["RSV1 must be clear", "UNEXPECTED_RSV_1"];
  if ((opcode & 7) > 2) return ["unsupported control frame", "INVALID_OPCODE", opcode];
  if (opcode < CLOSE && (opcode === MORE) !== isInMessage) return ["unexpected opcode", "INVALID_OPCODE", opcode];
  if (opcode >= CLOSE && first < 128) return ["control frame is fragmented", "EXPECTED_FIN"];
  if (opcode >= CLOSE && ((second & 127) > MAX_CONTROL || (opcode === CLOSE && second === 1)))
    return ["invalid control frame", "INVALID_CONTROL_PAYLOAD_LENGTH", second & 127];
  if (second & 128) return ["unexpected mask from server", "UNEXPECTED_MASK"];
}
let [masks, usedMasks] = [NOTHING, 0];
function newMask() {
  if (usedMasks === masks.length) [masks, usedMasks] = [crypto.randomBytes(256), 0];
  return $sys.copyOfBytes(masks, usedMasks, (usedMasks += 4));
}
const { utf8Write } = Buffer.prototype;
const sizeOf = payload => (typeof payload === "string" ? Buffer.byteLength(payload) : payload.length);
/** Of a text or bytes. Without those, only its head. */
function frameOf(opcode, payload, length) {
  const start = length <= MAX_CONTROL ? 6 : length < 65536 ? 8 : 14;
  const [frame, mask] = [Buffer.allocUnsafe(payload ? start + length : start), newMask()];
  [frame[0], frame[1]] = [128 | opcode, 128 | (start === 6 ? length : start === 8 ? 126 : 127)];
  if (start > 6) start === 8 ? frame.writeUInt16BE(length, 2) : frame.fill(0, 2, 6).writeUInt32BE(length, 6);
  frame.set(mask, start - 4);
  if (length && payload)
    typeof payload === "string" ? utf8Write.call(frame, payload, start) : frame.set(payload, start);
  return ($sys.bytesMask(frame.subarray(start), mask), frame);
}
const closePayload = (code, reason) =>
  code === 1005 ? NOTHING : Buffer.concat([Buffer.from([code >> 8, code]), Buffer.from(reason)]);
/** A text, or bytes that are only to be read. */
function payloadOf(data, method) {
  if (typeof data === "string" || ($sys.areUsualBytes(data) && data.length)) return data;
  const buffer = ArrayBuffer.isView(data) ? data.buffer : data;
  if (buffer instanceof ArrayBuffer ? buffer.resizable : buffer instanceof SharedArrayBuffer) {
    const expected = buffer === data ? "ArrayBuffer" : "ArrayBufferView";
    throw codedTypeError(
      "ERR_INVALID_ARG_TYPE",
      `Argument 1 ('data') to WebSocket.${method} must be an instance of ${expected}`,
    );
  }
  const bytes = anyBytesIn(data);
  if (bytes) return bytes;
  const isOfEngine = $prelude.isHost(data) && ($inheritsBlob(data) || data[Symbol.toStringTag] === "BuildArtifact");
  const part = $hasBlobBrand?.(data)
    ? require("./blobs").partOf(data)
    : isOfEngine && require("./enginebodies").partOfBlob(data);
  if (part === false) return `${data}`;
  if (part?.bytes) return part.bytes;
  throw new Error(`${method} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first`);
}
/** As an error names it. */
function shownAddress(href) {
  const text = require("./heads").parseURL(href).withoutCredentials;
  return text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED / 2 - 1)}...${text.slice(2 - MAX_QUOTED / 2)}` : text;
}

class WebSocket extends EventTarget {
  #url;
  #origin;
  #context = $sys.context();
  #state = CONNECTING;
  #connection;
  #timer;
  #protocol = "";
  #binaryType = "nodebuffer";
  #handlers = new Map();
  #neverSent = 0;
  #isPaused = false;
  #hasRead = false;
  #hasSentClose = false;
  /** The code and the reason in the closing frame of the server. */
  #farewell;
  /** The input, how much of its first piece has been read, how much more the next frame needs, and whether a turn for that is coming. */
  #input = [];
  #offset = 0;
  #missing = 0;
  #isReading = false;
  /** What to do when the input has been used up. */
  #atEnd;
  #message;
  /** Those for the frames being read, while the socket takes nothing. Each would need far more room in its queue. */
  #pongs;
  #compression;
  constructor(target, given = undefined) {
    if (!arguments.length) return constructInEngine(WebSocket, new.target, []);
    const [address, options] = [`${target}`, optionsFrom(given)];
    const plan = planOf(address, options);
    if (!plan) return constructInEngine(WebSocket, new.target, [address, options]);
    super();
    const { href, protocol, host } = plan.url;
    [this.#url, this.#origin] = [href, `${protocol}//${host}`];
    ({ connection: this.#connection, timer: this.#timer } = new Handshake(plan, {
      fail: (text, code, detail) => this.#fail(text, code, 0, detail),
      respond: (head, rest) => this.#respond(head, rest),
      setProtocol: text => (this.#protocol = text),
      open: (compression, rest) => this.#open(compression, rest, !!plan.proxy),
    }));
  }
  #respond({ status, statusText, lines }, rest) {
    if (this.#isHeard("handshake")) {
      const body = Buffer.from(status === 101 ? NOTHING : rest);
      const data = { statusCode: status, statusMessage: statusText, rawHeaders: [...lines], body };
      this.#fire(messageEvent("handshake", data, this.#origin));
    }
    return this.#state === CONNECTING;
  }
  #open(compression, rest, isProxied) {
    const close = error => {
      const isBadRecord = error?.code === "EPROTO" && !isProxied;
      this.#atEnd = () => (isBadRecord ? this.#fail("TLS handshake failed") : this.#terminate());
      this.#readSoon();
    };
    this.#connection.handlers = { data: bytes => this.#take(bytes), close };
    [this.#state, this.#compression, this.#timer] = [OPEN, compression, clearTimeout(this.#timer)];
    this.#connection.watchInPause();
    if (this.#isPaused) this.#connection.pause();
    if (rest.length) (this.#input.push(rest), this.#readSoon());
    this.#announce("open", new Event("open"));
  }
  #isHeard(type) {
    return $prelude.mayHaveListener(this, type);
  }
  /** What nothing listens to yet waits for a turn. */
  #announce(type, event) {
    this.#isHeard(type) ? this.#fire(event) : $prelude.soon(() => this.#fire(event));
  }
  #fire(event) {
    ($sys.setContext(this.#context), $prelude.fire(this, event));
  }
  #finish(code, reason, error, wasClean = false) {
    const connection = this.#connection;
    if (!connection) return;
    (clearTimeout(this.#timer), this.#compression?.close());
    ((this.#neverSent = this.#unsent), (this.#pongs = undefined), connection.close());
    [this.#state, this.#connection, this.#input, this.#message] = [CLOSING, undefined, []];
    $prelude.soon(() => {
      this.#state = CLOSED;
      if (error) this.#fire(new ErrorEvent("error", { __proto__: null, message: error.message, error }));
      this.#fire(new CloseEvent("close", { __proto__: null, wasClean, code, reason }));
      if ($prelude.engineLeads()) publish("close", { websocket: this, code, reason });
    });
  }
  #fail(text, code, closeCode, detail) {
    if (closeCode) this.#sendClose(closeCode, "");
    const error = new Error(
      `WebSocket connection to '${shownAddress(this.#url)}' failed: ${text}${detail === undefined ? "" : `: ${detail}`}`,
    );
    this.#finish(1006, "", Object.assign(error, code && { code }, detail !== undefined && { detail: `${detail}` }));
  }
  #recover(error) {
    if (!(error instanceof RangeError && error.message === "Out of memory")) throw error;
    this.#failForMemory();
  }
  /** No message may follow one that is lost. */
  #failForMemory() {
    [this.#input, this.#message] = [[]];
    this.#fail("Failed to allocate memory");
  }
  #sendClose(code, reason) {
    if (this.#hasSentClose) return;
    [this.#state, this.#hasSentClose] = [CLOSING, true];
    (this.#write(CLOSE, closePayload(code, reason)), this.#awaitEnd(this.#unsent));
  }
  /** The server has more time as long as it takes some of what is unsent. */
  #awaitEnd(unsent) {
    const expire = () => (this.#unsent && this.#unsent < unsent ? this.#awaitEnd(this.#unsent) : this.#terminate());
    this.#timer = $prelude.setTimeout(expire, CLOSING_TIME);
  }

  #take(bytes) {
    if (this.#farewell) return;
    // The next piece could not fail without ending the process.
    if (this.#missing > MAX_UNCHECKED && $prelude.isHeapNearlyFull()) return this.#failForMemory();
    (this.#input.push(bytes), joinShort(this.#input));
    // The rest waits in the kernel until these frames have had their turns.
    if (this.#isReading) this.#connection.pause();
    if ((this.#missing -= bytes.length) <= 0 && !this.#isReading) this.#read();
  }
  #readSoon() {
    if (!this.#isReading) ((this.#isReading = true), $prelude.soon(() => this.#read()));
  }
  #read() {
    // What came with the handshake waits too.
    if (this.#isPaused && this.#state === OPEN && !this.#atEnd && !this.#hasRead) return void (this.#isReading = false);
    this.#hasRead = true;
    this.#isReading = true;
    try {
      while (this.#connection && (this.#missing = this.#readOrFail() ?? 0) <= 0)
        if (this.#missing !== FRAGMENT && (this.#input.length || this.#atEnd)) $prelude.runJobs();
    } finally {
      this.#isReading = false;
    }
    this.#sendPongs();
    if (this.#atEnd) this.#atEnd();
    else if (this.#state !== OPEN || !this.#isPaused) this.#connection?.resume();
  }
  #readOrFail() {
    try {
      return this.#readFrame();
    } catch (error) {
      this.#recover(error);
    }
  }
  /** Returns how many bytes it lacks, if any, or FRAGMENT if the message goes on. */
  #readFrame() {
    if (!this.#input.length) return 1;
    if (this.#input.length > 1) {
      if (this.#offset) this.#input[0] = this.#input[0].subarray(this.#offset);
      [this.#input, this.#offset] = [[joinOwned(this.#input)], 0];
    }
    const [bytes, at] = [this.#input[0], this.#offset];
    if (bytes.length < at + 2) return 1;
    const [first, second] = [bytes[at], bytes[at + 1]];
    const violation = violationIn(first, second, !!this.#message, !!this.#compression);
    if (violation) return this.#fail(`Protocol error - ${violation[0]}`, `WS_ERR_${violation[1]}`, 1002, violation[2]);
    const [opcode, start] = [first & 15, at + (second < 126 ? 2 : second === 126 ? 4 : 10)];
    if (bytes.length < start) return 1;
    const length =
      second < 126
        ? second
        : second === 126
          ? 256 * bytes[at + 2] + bytes[at + 3]
          : bytes.subarray(at + 2, start).reduce((sum, byte) => 256 * sum + byte, 0);
    if (length >= 2 ** 53)
      return this.#fail("Payload length over 2^53 - 1", "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH", 1009);
    if (opcode < CLOSE && length + (this.#message?.buffer.size ?? 0) > MAX_MESSAGE)
      return this.#fail("Message too big", "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH", 1009);
    const end = start + length;
    if (bytes.length < end) return end - bytes.length;
    this.#offset = end < bytes.length ? end : (this.#input.pop(), 0);
    if (first === (128 | TEXT) && this.#state === OPEN) {
      const text = decodeText(bytes, start, end);
      // Otherwise it may be invalid.
      if (!text.includes("\ufffd")) {
        if (!this.#offset) $sys.freeBytes(bytes);
        return void this.#announce("message", messageEvent("message", text, this.#origin));
      }
    }
    if (opcode >= CLOSE || (opcode && first & 128)) return void this.#deliver(first & 127, bytes.subarray(start, end));
    const message = (this.#message ??= { opcode: first & 127, buffer: new ByteBuffer() });
    message.buffer.addRange(bytes, start, end);
    if (first < 128) return FRAGMENT;
    this.#message = undefined;
    const payload = message.buffer.take();
    (this.#deliver(message.opcode, payload), $sys.freeBytes(payload));
  }
  #deliver(opcode, payload) {
    if (opcode & COMPRESSED) {
      const plain = this.#compression.inflate(payload);
      if (plain === null) return this.#fail("Message too big", "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH", 1009);
      return plain
        ? this.#deliver(opcode - COMPRESSED, plain)
        : this.#fail("Invalid compressed data", "Z_DATA_ERROR", 1007);
    }
    const code = opcode === CLOSE && payload.length ? 256 * payload[0] + payload[1] : undefined;
    if (code !== undefined && !isCloseCode(code))
      return this.#fail("Protocol error - invalid close code", "WS_ERR_INVALID_CLOSE_CODE", 1002, code);
    const text = opcode === TEXT ? payload : opcode === CLOSE && payload.subarray(2);
    if (text && !$sys.bytesAreText(text, false))
      return this.#fail("Server sent invalid UTF8", "WS_ERR_INVALID_UTF8", 1007);
    if (opcode === CLOSE) {
      [this.#farewell, this.#input] = [[code ?? 1005, decodeText(text)], []];
      (this.#sendClose(code ?? 1005, text), this.#atEnd || this.#connection.end());
    }
    if (this.#state !== OPEN) return;
    if (opcode === PING) this.#answer(payload);
    const name = opcode === PING ? "ping" : opcode === PONG ? "pong" : "message";
    if (opcode < CLOSE || this.#isHeard(name)) this.#dispatch(name, payload, text);
    if (opcode > CLOSE && $prelude.engineLeads()) publish(name, { payload: Buffer.from(payload), websocket: this });
  }
  #dispatch(name, payload, text) {
    const type = this.#binaryType;
    const data = text
      ? decodeText(text)
      : type === "blob"
        ? new Blob([payload])
        : type === "arraybuffer"
          ? copyOf(payload).buffer
          : Buffer.from(payload);
    const event = messageEvent(name, data, this.#origin);
    name === "message" ? this.#announce(name, event) : this.#fire(event);
  }
  #answer(payload) {
    const unsent = this.#unsent;
    if (!unsent) this.#write(PONG, payload);
    else if (unsent < MAX_PONGS && !this.#atEnd)
      (this.#pongs ??= new ByteBuffer()).add(frameOf(PONG, payload, payload.length));
  }
  #sendPongs() {
    const pongs = this.#pongs;
    if (pongs) ((this.#pongs = undefined), this.#connection?.write(pongs.take()));
  }
  #send(opcode, payload) {
    if (this.#state === CONNECTING)
      throw require("./signals").thrownException("The object is in an invalid state.", "InvalidStateError");
    if (this.#state !== OPEN) return void (this.#neverSent += opcode < CLOSE ? sizeOf(payload) : 0);
    if (opcode > CLOSE && sizeOf(payload) > MAX_CONTROL)
      throw new RangeError(
        `The data size must not be greater than ${MAX_CONTROL} bytes. Received ${sizeOf(payload)} bytes.`,
      );
    if (this.#atEnd && opcode < CLOSE) this.#neverSent += sizeOf(payload);
    try {
      this.#write(opcode, payload);
    } catch (error) {
      this.#recover(error);
    }
  }
  #write(opcode, payload) {
    if (this.#atEnd || !this.#connection) return;
    this.#sendPongs();
    const size = sizeOf(payload);
    if ($prelude.isHost(payload)) {
      const head = frameOf(opcode, undefined, size);
      this.#connection.write(head);
      for (const piece of piecesOf(payload)) ($sys.bytesMask(piece, head.subarray(-4)), this.#connection.write(piece));
      return;
    }
    const deflated =
      size >= MIN_COMPRESSED &&
      this.#compression?.deflate(typeof payload === "string" ? Buffer.from(payload) : payload);
    this.#connection.write(
      deflated ? frameOf(opcode | COMPRESSED, deflated, deflated.length) : frameOf(opcode, payload, size),
    );
  }
  get #unsent() {
    return Math.min(
      this.#neverSent + (this.#pongs?.size ?? 0) + ((this.#state && this.#connection?.unsent) || 0),
      2 ** 32 - 1,
    );
  }
  #terminate() {
    if (this.#state === CONNECTING) return this.#fail("WebSocket is closed before the connection is established");
    const [code, reason] = this.#farewell ?? [1006, ""];
    this.#finish(code, reason, undefined, !!this.#farewell && !this.#connection?.unsent);
  }

  get URL() {
    return this.#url;
  }
  get url() {
    return this.#url;
  }
  get readyState() {
    return this.#state;
  }
  get bufferedAmount() {
    return this.#unsent;
  }
  get protocol() {
    return this.#protocol;
  }
  get extensions() {
    return this.#compression?.description ?? "";
  }
  get binaryType() {
    return this.#binaryType;
  }
  set binaryType(type) {
    if (!($isObject(this) && #url in this)) setInEngine("WebSocket", "binaryType", this, type);
    else if (/^(blob|arraybuffer|nodebuffer)$/.test(type)) this.#binaryType = `${type}`;
  }
  get isPaused() {
    return this.#isPaused && this.#state < CLOSING;
  }
  send(data) {
    const payload = payloadOf(data, "send");
    this.#send(typeof payload === "string" ? TEXT : BINARY, payload);
  }
  ping(data = undefined) {
    this.#send(PING, payloadOf(data ?? "", "ping"));
  }
  pong(data = undefined) {
    this.#send(PONG, payloadOf(data ?? "", "pong"));
  }
  close(given = undefined, why = "") {
    const code = given === undefined ? given : Math.min(Math.max(Math.round(given) || 0, 0), 65535);
    const reason = Buffer.from(`${why}`);
    if (code !== undefined && !isCloseCode(code))
      throw require("./signals").thrownException(
        `The close code must be a valid WebSocket close code (1000-1014, excluding the reserved codes 1004-1006, or in the range of 3000 to 4999). Received ${code}.`,
        "InvalidAccessError",
      );
    if (reason.length > MAX_CONTROL - 2)
      throw new SyntaxError(
        `The close reason must not be greater than 123 UTF-8 bytes. Received ${reason.length} bytes.`,
      );
    if (this.#state === CONNECTING) this.#terminate();
    if (this.#state !== OPEN) return;
    (this.#sendClose(code ?? (reason.length ? 1000 : 1005), reason), this.#readSoon());
  }
  terminate() {
    this.#terminate();
  }
  pause() {
    if (((this.#isPaused = true), this.#state === OPEN)) this.#connection.pause();
    return this.#state < CLOSING;
  }
  resume() {
    if (((this.#isPaused = false), this.#state === OPEN)) this.#readSoon();
    return this.#state < CLOSING;
  }
  static {
    const handlersOf = o => $isObject(o) && #url in o && o.#handlers;
    for (const type of ["open", "message", "error", "close"]) defineHandler(this, type, handlersOf);
    const { prototype } = asInterface(this, handlersOf);
    Object.defineProperty(prototype, "URL", { enumerable: false });
    for (const f of [prototype.ping, prototype.pong]) Object.defineProperty(f, "length", { value: 1 });
    for (const [key, value] of Object.entries({ CONNECTING, OPEN, CLOSING, CLOSED }))
      for (const o of [this, this.prototype]) Object.defineProperty(o, key, { value, enumerable: true });
  }
}
$provide("WebSocket", WebSocket);
module.exports = { WebSocket, Compression };
