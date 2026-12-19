// WebSocket to the loopback, or straight to a server that TLS verifies. Any other is the engine's.

const { asInterface, constructInEngine, joinBytes, tag, viewOf } = require("./interfaces");

const [CONNECTING, OPEN, CLOSING, CLOSED] = [0, 1, 2, 3];
const [MORE, TEXT, BINARY, CLOSE, PING, PONG] = [0, 1, 2, 8, 9, 10];
const COMPRESSED = 64;
const [MAX_CONTROL, MAX_MESSAGE, MAX_PONGS] = [125, 128 * 2 ** 20, 16 * 2 ** 20];
const [HANDSHAKE_TIME, CLOSING_TIME] = [120e3, 30e3];
const TOKEN = /^[\w!#$%&'*+.^`|~-]+$/;
const NOTHING = Buffer.alloc(0);
const crypto = require("node:crypto");
const isCloseCode = n => (n >= 1000 && n <= 1003) || (n >= 1007 && n <= 1014) || (n >= 3000 && n <= 4999);
const isPlain = x => $isObject(x) && Object.getPrototypeOf(x) === Object.prototype;

/** Undefined for what the engine has to do or to refuse. */
function planOf(target, given = {}) {
  const url = (typeof target === "string" || target instanceof URL) && URL.parse(target);
  const options = typeof given === "string" || Array.isArray(given) ? { protocols: given } : given;
  if (!/^(ws:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|wss:\/\/[^/@]+)\/[^#]*$/.test(url?.href) || !isPlain(options))
    return;
  if ($prelude.isPolluted()) return;
  const { headers = {}, protocols: wanted = [], tls, ...others } = options;
  if (!isPlain(headers) || !(tls === undefined || isPlain(tls)) || Object.values(others).some(x => x !== undefined))
    return;
  const [protocols, fields] = [[wanted].flat(), Object.entries(headers)];
  const areTokens = list =>
    list.every(x => typeof x === "string" && TOKEN.test(x)) &&
    new Set(list.map(x => x.toLowerCase())).size === list.length;
  const isUsual = ([name, value]) =>
    typeof value === "string" &&
    !/[^ -~]/.test(value) &&
    !/^(host|connection|upgrade|sec-websocket-.*|content-length|transfer-encoding)$/i.test(name);
  if (!areTokens(protocols) || !areTokens(Object.keys(headers)) || !fields.every(isUsual)) return;
  if (url.protocol === "ws:") return { url, protocols, fields, tls: undefined };
  const { isWatched, tlsFrom } = require("./fetch");
  if (
    $sys.isWithout("wss") ||
    $prelude.engineLeads() ||
    isWatched() ||
    options.proxy !== undefined ||
    "perMessageDeflate" in options
  )
    return;
  if (process.env.BUN_CONFIG_WS_HANDSHAKE_TIMEOUT || process.env.BUN_CONFIG_WS_CLOSE_TIMEOUT) return;
  const settings = tlsFrom(tls);
  if (settings?.rejectUnauthorized) return { url, protocols, fields, tls: settings };
}
const [DEFLATE_RAW, INFLATE_RAW, SYNC_FLUSH, MIN_COMPRESSED] = [5, 6, 2, 860];
const END_OF_FLUSH = Buffer.from([0, 0, 255, 255]);
/** RFC 7692. */
class Compression {
  #deflater = 0;
  #inflater = 0;
  #room = Buffer.allocUnsafe(32768);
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
    if (bytes.length < MIN_COMPRESSED || bits === 8) return;
    const out = $sys.codecDrain(
      (this.#deflater ||= this.#open(DEFLATE_RAW, bits)),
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
    const [input, room, pieces] = [Buffer.concat([payload, END_OF_FLUSH]), this.#room, []];
    const step = left => $sys.codecStep(id, SYNC_FLUSH, input, input.length - left, left, room, 0, room.length);
    if (this.terms.server_no_context_takeover) $sys.codecReset(id);
    let result = step(input.length);
    // The message before has ended the stream.
    if (result?.[1] === input.length && result[0] === room.length) ($sys.codecReset(id), (result = step(input.length)));
    for (let size = 0; result?.length === 2; result = step(result[1])) {
      pieces.push($sys.copyOfBytes(room, 0, room.length - result[0]));
      if ((size += room.length - result[0]) > MAX_MESSAGE) return null;
      if (result[0]) return Buffer.concat(pieces);
    }
  }
  close() {
    ($sys.codecClose(this.#deflater), $sys.codecClose(this.#inflater));
  }
}
function refusalOf(fields, key, protocols, offersCompression) {
  const value = name => fields.filter((_, n) => n & 1 && fields[n - 1].toLowerCase() === name).join();
  const [upgrade, connection] = [value("upgrade"), value("connection")];
  const [accept, protocol, version] = ["accept", "protocol", "version"].map(name => value(`sec-websocket-${name}`));
  const expected = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  const extensions = value("sec-websocket-extensions");
  const compression = offersCompression && extensions ? Compression.agreedIn(extensions) : undefined;
  const problems = [
    [version && version !== "13", "Invalid websocket version"],
    [protocol && !protocols.includes(protocol), "Mismatch client protocol"],
    [extensions && !compression, "Unsupported websocket extension"],
    [!upgrade, "Missing upgrade header"],
    [!connection, "Missing connection header"],
    [!accept, "Missing websocket accept header"],
    [!protocol && protocols.length, "Missing client protocol"],
    [!/(^|,)\s*upgrade\s*(,|$)/i.test(connection), "Invalid connection header"],
    [upgrade.toLowerCase() !== "websocket", "Invalid upgrade header"],
    [accept !== expected, "Mismatch websocket accept header"],
  ];
  return [problems.find(([isThere]) => isThere)?.[1], protocol, compression];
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
function frameOf(opcode, payload) {
  const { length } = payload;
  const start = length <= MAX_CONTROL ? 6 : length < 65536 ? 8 : 14;
  const [frame, mask] = [Buffer.alloc(start + length), newMask()];
  [frame[0], frame[1]] = [128 | opcode, 128 | (start === 6 ? length : start === 8 ? 126 : 127)];
  if (start > 6) start === 8 ? frame.writeUInt16BE(length, 2) : frame.writeUInt32BE(length, 6);
  (frame.set(mask, start - 4), frame.set(payload, start));
  return ($sys.bytesMask(frame.subarray(start), mask), frame);
}
const closePayload = (code, reason) =>
  code === 1005 ? NOTHING : Buffer.concat([Buffer.from([code >> 8, code]), Buffer.from(reason)]);
function payloadOf(data) {
  if ($inheritsBlob(data)) return require("./bodies").bytesInBlob(data) ?? { blob: data, length: data.size };
  return (data = viewOf(data) ?? `${data}`) && $prelude.isHost(data) ? joinBytes([data]) : data;
}
function eventOf(C, type, members) {
  const event = Object.setPrototypeOf(new Event(type), C.prototype);
  for (const key in members) Object.defineProperty(event, key, { value: members[key], configurable: true });
  return tag(event, C.name);
}

class WebSocket extends EventTarget {
  #url;
  #context = $sys.context();
  #state = CONNECTING;
  #connection;
  #timer;
  #protocol = "";
  #binaryType = "nodebuffer";
  #handlers = {};
  #neverSent = 0;
  #isPaused = false;
  #hasSentClose = false;
  /** The input, how much more of it the next frame needs, and whether a turn for that is coming. */
  #input = [];
  #missing = 0;
  #isReading = false;
  /** What to do when the input has been used up. */
  #atEnd;
  #message;
  #compression;
  /** The frames that wait, from the first whose Blob is being read. */
  #backlog = [];
  constructor(target, options = undefined) {
    const plan = planOf(target, options);
    if (!plan) return constructInEngine(WebSocket, new.target, [...arguments]);
    super();
    this.#connect(plan);
  }
  #connect({ url, protocols, fields, tls }) {
    const key = crypto.randomBytes(16).toString("base64");
    const { HTTPParser } = require("./http");
    let [parser, interim, received, status] = [new HTTPParser(), 0, []];
    parser.initialize(HTTPParser.RESPONSE);
    parser[HTTPParser.kOnHeaders] = more => received.push(...more);
    parser[HTTPParser.kOnHeadersComplete] = (...facts) => ((status = facts[5]), 2);
    parser[HTTPParser.kOnMessageComplete] = () => {};
    const lines = [
      `GET ${url.href.slice(url.origin.length)} HTTP/1.1\r\nHost: ${url.host}\r\nConnection: Upgrade\r\nUpgrade: websocket`,
      `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}`,
      ...(tls ? ["Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits"] : []),
      ...(protocols.length ? [`Sec-WebSocket-Protocol: ${protocols.join(", ")}`] : []),
      ...fields.map(([name, value]) => `${name}: ${value.trim()}`),
    ];
    const open = () => this.#connection.write(Buffer.from(`${lines.join("\r\n")}\r\n\r\n`));
    const data = bytes => {
      if (!parser) return this.#take(bytes);
      const used = parser.execute(bytes);
      if (typeof used !== "number") return this.#fail("Invalid response", "HPE_INVALID_CONSTANT");
      if (status === undefined) return;
      if (status >= 100 && status < 200 && status !== 101) {
        // Or a server could go on forever.
        if (++interim > 100) return this.#fail("Invalid response", "HPE_INVALID_CONSTANT");
        (([received, status] = [[]]), parser.initialize(HTTPParser.RESPONSE));
        return used < bytes.length && data(bytes.subarray(used));
      }
      parser = parser.close();
      if (status !== 101) return this.#fail("Expected 101 status code", "", 0, status);
      const [refusal, protocol, compression] = refusalOf(received, key, protocols, !!tls);
      if (refusal) return this.#fail(refusal);
      [this.#state, this.#protocol, this.#compression] = [OPEN, protocol, compression];
      if ((clearTimeout(this.#timer), this.#isPaused)) this.pause();
      (this.#take(bytes.subarray(used)), this.#fire(new Event("open")));
    };
    const close = error => {
      if (error?.stage === "tls") {
        const reason =
          error.code === "ERR_TLS_CERT_ALTNAME_INVALID"
            ? "Hostname/IP does not match certificate's altnames"
            : error.syscall
              ? "Client network socket disconnected before secure TLS connection was established"
              : error.message;
        return this.#fail("TLS handshake failed", error.code, 0, reason);
      }
      if (error && error.stage !== "transfer") return this.#fail("Failed to connect", error.code);
      this.#atEnd = () => (parser ? this.#fail("Connection ended", "ECONNRESET") : this.#finish(1006, ""));
      this.#readSoon();
    };
    this.#url = url;
    this.#connection = require("./sockets").connect(
      { host: url.hostname, port: url.port || (tls ? 443 : 80), tls },
      { open, data, close },
    );
    this.#timer = setTimeout(() => this.#fail("Timeout"), HANDSHAKE_TIME);
  }
  #fire(event) {
    ($sys.setContext(this.#context), super.dispatchEvent(event));
  }
  #finish(code, reason, error) {
    const connection = this.#connection;
    if (!connection) return;
    (clearTimeout(this.#timer), this.#compression?.close());
    // What has been queued still goes out, the closing frame included.
    if (this.#hasSentClose && connection.channel.unsent && !this.#atEnd) {
      const close = () => (clearTimeout(timer), connection.close());
      const timer = setTimeout(close, CLOSING_TIME);
      connection.handlers = { data() {}, drain: close, close };
    } else connection.close();
    [this.#state, this.#connection, this.#input, this.#message] = [CLOSING, undefined, []];
    $prelude.soon(() => {
      this.#state = CLOSED;
      if (error)
        this.#fire(eventOf(ErrorEvent, "error", { message: error.message, error, filename: "", lineno: 0, colno: 0 }));
      this.#fire(eventOf(CloseEvent, "close", { wasClean: code !== 1006, code, reason }));
    });
  }
  #fail(text, code, closeCode, detail) {
    if (closeCode) this.#sendClose(closeCode, "");
    const error = new Error(
      `WebSocket connection to '${this.#url}' failed: ${text}${detail === undefined ? "" : `: ${detail}`}`,
    );
    this.#finish(1006, "", Object.assign(error, code && { code }, detail !== undefined && { detail: `${detail}` }));
  }
  #sendClose(code, reason) {
    if (!this.#hasSentClose) this.#queue(CLOSE, closePayload(code, reason));
    this.#hasSentClose = true;
  }

  #take(bytes) {
    this.#input.push(bytes);
    // The rest waits in the kernel until these frames have had their turns.
    if (this.#isReading) this.#connection.pause();
    if ((this.#missing -= bytes.length) <= 0) this.#readSoon();
  }
  /** Each frame has a turn of its own, so that promise jobs run between two messages. */
  #readSoon() {
    if (this.#isReading) return;
    this.#isReading = true;
    $prelude.soon(() => {
      this.#isReading = false;
      if (!this.#connection || (this.#state === OPEN && this.#isPaused)) return;
      if (!(this.#missing = this.#readFrame() ?? 0))
        this.#input.length || this.#atEnd || this.#isPaused ? this.#readSoon() : this.#connection?.resume();
      else this.#atEnd ? this.#atEnd() : this.#connection.resume();
    });
  }
  /** Returns how many bytes it lacks, if any. */
  #readFrame() {
    if (!this.#input.length) return 1;
    const [bytes] = this.#input.length === 1 ? this.#input : (this.#input = [Buffer.concat(this.#input)]);
    if (bytes.length < 2) return 1;
    const [first, second] = [bytes[0], bytes[1]];
    const [text, code, detail] = violationIn(first, second, !!this.#message, !!this.#compression) ?? [];
    if (text) return this.#fail(`Protocol error - ${text}`, `WS_ERR_${code}`, 1002, detail);
    const [opcode, start] = [first & 15, second < 126 ? 2 : second === 126 ? 4 : 10];
    if (bytes.length < start) return 1;
    const length =
      start === 2
        ? second
        : start === 4
          ? 256 * bytes[2] + bytes[3]
          : bytes.subarray(2, start).reduce((sum, byte) => 256 * sum + byte, 0);
    if (opcode < CLOSE && length + (this.#message?.size ?? 0) > MAX_MESSAGE)
      return this.#fail("Message too big", "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH", 1009);
    if (bytes.length < start + length) return start + length - bytes.length;
    const payload = bytes.subarray(start, start + length);
    this.#input = start + length < bytes.length ? [bytes.subarray(start + length)] : [];
    if (opcode >= CLOSE || (opcode && first & 128)) return void this.#deliver(first & 127, payload);
    const message = (this.#message ??= { opcode: first & 127, size: 0, room: NOTHING });
    if ((message.size += length) > message.room.length)
      message.room = Buffer.concat([message.room, payload], Math.min(2 * message.size, MAX_MESSAGE));
    message.room.set(payload, message.size - length);
    if (first < 128) return;
    this.#message = undefined;
    this.#deliver(message.opcode, message.room.subarray(0, message.size));
  }
  #deliver(opcode, payload) {
    if (opcode & COMPRESSED) {
      const plain = this.#compression.inflate(payload);
      if (plain === null) return this.#fail("Message too big", "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH", 1009);
      return plain
        ? this.#deliver(opcode - COMPRESSED, plain)
        : this.#fail("Invalid compressed data", "Z_DATA_ERROR", 1007);
    }
    const code = opcode === CLOSE && payload.length ? payload.readUInt16BE(0) : undefined;
    if (code !== undefined && !isCloseCode(code))
      return this.#fail("Protocol error - invalid close code", "WS_ERR_INVALID_CLOSE_CODE", 1002, code);
    const text = opcode === TEXT ? payload : opcode === CLOSE && payload.subarray(2);
    if (text && !$sys.bytesAreText(text, false))
      return this.#fail("Server sent invalid UTF8", "WS_ERR_INVALID_UTF8", 1007);
    if (opcode === CLOSE) return (this.#sendClose(code ?? 1005, text), this.#finish(code ?? 1005, text.toString()));
    if (this.#state !== OPEN) return;
    if (opcode === PING && this.bufferedAmount < MAX_PONGS) this.#send(PONG, payload);
    const type = this.#binaryType;
    const data = text
      ? text.toString()
      : type === "blob"
        ? new Blob([payload])
        : type === "arraybuffer"
          ? joinBytes([payload]).buffer
          : Buffer.from(payload);
    const name = opcode === PING ? "ping" : opcode === PONG ? "pong" : "message";
    this.#fire(
      eventOf(MessageEvent, name, { data, origin: this.#url.origin, lastEventId: "", source: null, ports: [] }),
    );
  }
  #send(opcode, data) {
    const bytes = typeof data === "string" ? Buffer.from(data) : data;
    if (this.#state === CONNECTING) throw new DOMException("The object is in an invalid state.", "InvalidStateError");
    if (this.#state !== OPEN) return void (this.#neverSent += opcode < CLOSE ? bytes.length : 0);
    if (opcode > CLOSE && bytes.length > MAX_CONTROL)
      throw new RangeError(
        `The data size must not be greater than ${MAX_CONTROL} bytes. Received ${bytes.length} bytes.`,
      );
    this.#queue(opcode, bytes);
  }
  #queue(opcode, bytes) {
    const backlog = this.#backlog;
    if (!bytes.blob && !backlog.length) return this.#write(opcode, bytes);
    const entry = { opcode, bytes: !bytes.blob && Buffer.from(bytes) };
    backlog.push(entry);
    const arrive = content => {
      for (entry.bytes = joinBytes([content]); backlog[0]?.bytes; backlog.shift())
        this.#write(backlog[0].opcode, backlog[0].bytes);
    };
    bytes.blob?.bytes().then(arrive, error => this.#finish(1006, "", error));
  }
  #write(opcode, bytes) {
    if (this.#atEnd || !this.#connection) return;
    const deflated = this.#compression?.deflate(bytes);
    this.#connection.write(deflated ? frameOf(opcode | COMPRESSED, deflated) : frameOf(opcode, bytes));
  }

  get URL() {
    return this.#url.href;
  }
  get url() {
    return this.#url.href;
  }
  get readyState() {
    return this.#state;
  }
  get bufferedAmount() {
    return this.#neverSent + ((this.#state && this.#connection?.channel.unsent) || 0);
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
    if (!(#url in this)) setInEngine(this, "binaryType", type);
    else if (/^(blob|arraybuffer|nodebuffer)$/.test(type)) this.#binaryType = `${type}`;
  }
  get isPaused() {
    return this.#isPaused && this.#state < CLOSING;
  }
  send(data) {
    const payload = payloadOf(data);
    this.#send(typeof payload === "string" ? TEXT : BINARY, payload);
  }
  ping(data = undefined) {
    this.#send(PING, payloadOf(data ?? ""));
  }
  pong(data = undefined) {
    this.#send(PONG, payloadOf(data ?? ""));
  }
  close(given = undefined, why = "") {
    const code = given === undefined ? given : Math.min(Math.max(Math.round(given) || 0, 0), 65535);
    const reason = Buffer.from(`${why}`);
    if (code !== undefined && !isCloseCode(code))
      throw new DOMException(
        `The close code must be a valid WebSocket close code (1000-1014, excluding the reserved codes 1004-1006, or in the range of 3000 to 4999). Received ${code}.`,
        "InvalidAccessError",
      );
    if (reason.length > MAX_CONTROL - 2)
      throw new SyntaxError(
        `The close reason must not be greater than 123 UTF-8 bytes. Received ${reason.length} bytes.`,
      );
    if (this.#state === CONNECTING) this.terminate();
    if (this.#state !== OPEN) return;
    this.#state = CLOSING;
    (this.#sendClose(code ?? (reason.length ? 1000 : 1005), reason), this.#readSoon());
    this.#timer = setTimeout(() => this.terminate(), CLOSING_TIME);
  }
  terminate() {
    if (this.#state === CONNECTING) return this.#fail("WebSocket is closed before the connection is established");
    ((this.#hasSentClose = false), this.#finish(1006, ""));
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
    for (const type of ["open", "message", "error", "close"]) {
      function listener(event) {
        if (typeof this.#handlers[type] === "function") this.#handlers[type].call(this, event);
      }
      Object.defineProperty(this.prototype, `on${type}`, {
        get() {
          return this.#handlers[type] ?? null;
        },
        set(f) {
          if (!(#url in this)) return void setInEngine(this, `on${type}`, f);
          (this.#handlers[type] = $isObject(f) ? f : null)
            ? this.addEventListener(type, listener)
            : this.removeEventListener(type, listener);
        },
        configurable: true,
      });
    }
    asInterface(this, o => $isObject(o) && #url in o);
    for (const [key, value] of Object.entries({ CONNECTING, OPEN, CLOSING, CLOSED }))
      for (const o of [this, this.prototype]) Object.defineProperty(o, key, { value, enumerable: true });
  }
}
const setInEngine = (o, key, value) =>
  $prelude.engine("reflect", "set", $prelude.original("WebSocket").prototype, key, value, o);
$provide("WebSocket", WebSocket);
