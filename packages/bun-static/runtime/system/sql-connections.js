// What the connections to Postgres and MySQL have in common, as in src/sql_jsc/shared: the socket, TLS, the timers and the rows.
// The state of the protocol is in sql_jsc/static_tier.rs. Its natives give nothing once a connection has failed.
const { SecureChannel, codedError } = require("./channels");
const {
  DISCONNECTED,
  MAX_REPEATS,
  askAboutIdentity,
  callBack,
  define,
  invalidArgument,
  noteDial,
  outOfMemory,
  passOn,
  socketOf,
  startTimer,
  tlsOf,
  withJobs,
  withoutContext,
} = require("./databases");
const { flushLater } = require("./deferred");
const { connect, addressIn, withoutBrackets } = require("./sockets");

const [CONNECTING, STARTING, READY, CLOSED] = [0, 1, 2, 3];
const [DISABLE, VERIFY_CA, VERIFY_FULL] = [0, 3, 4];
const [IDLE_TIMEOUT, CONNECTION_TIMEOUT, LIFETIME_TIMEOUT] = [0, 1, 2];
const TIMEOUT_CODES = ["IDLE_TIMEOUT", "CONNECTION_TIMEOUT", "LIFETIME_TIMEOUT"];
const [OBJECTS, RAW] = [0, 2];
/** As in rows.h and SQLDataCell.h. */
const [WITH_BIGINTS, AS_BYTES] = [1, 2];
const [DATE, JSON_TEXT, INT32_ARRAY, FLOAT32_ARRAY] = [6, 8, 14, 15];

const { setPrototypeOf } = Object;
const { parse } = JSON;

/** Bun__SQLError__create, for a list of the message, the code, and the names and values of the other fields. */
function sqlError(name, list) {
  if (!list[1]) return outOfMemory();
  const error = new Error(list[0]);
  $prelude.dropPlace(error, true);
  setPrototypeOf(error, require("internal/sql/errors")[name].prototype);
  (define(error, "name", name), define(error, "code", list[1]));
  for (let n = 2; n < list.length; n += 2) define(error, list[n], list[n + 1]);
  return error;
}

const millisecondsOf = x => Math.min(Math.max(+x, 0), 2 ** 31 - 1) >>> 0;
function refuseNull(text, name) {
  if (text.includes("\0")) throw invalidArgument(`${name} must not contain null bytes`);
  return text;
}
/** Of the arguments of createConnection, those that both protocols take. */
function settingsOf(binding, args) {
  const { 0: host, 1: port, 2: user, 3: password, 4: database, 5: sslMode, 6: options, 8: path } = args;
  refuseNull(`${host}`, "hostname");
  const tls = sslMode === DISABLE ? undefined : tlsOf(options, sslMode >= VERIFY_CA);
  if (sslMode !== DISABLE && !tls?.context) {
    // The engine has the words for it.
    args[9] = args[10] = () => {};
    $engineNative(binding)
      .createConnection(...args)
      .close();
    throw invalidArgument("Invalid TLS options");
  }
  return {
    host: `${host}`,
    port,
    user: refuseNull(`${user}`, "username"),
    password: refuseNull(`${password}`, "password"),
    database: refuseNull(`${database}`, "database"),
    path: refuseNull(`${path}`, "path"),
    sslMode,
    tls,
    onConnect: args[9],
    onClose: args[10],
    idleTimeout: millisecondsOf(args[11]),
    connectionTimeout: millisecondsOf(args[12]),
    maxLifetime: millisecondsOf(args[13]),
    onRetire: args[16],
    transform: args[19],
  };
}

/**
 * It is the owner of its channel. A subclass has error(code, message), hasRequests, stage, open(), onSecure(), onData(bytes),
 * onWritable(), canFlush, drain(), sayGoodbye() and rejectAll(error).
 */
class Connection {
  phase = CONNECTING;
  channel = undefined;
  /** The same, once TLS has begun. */
  secure = undefined;
  isReading = false;
  /** Whether the natives may have something to send. */
  hasOutput = false;
  hasBackpressure = false;
  #socket;
  #isHeld = true;
  #timer;
  #lifetimeTimer;
  #isCheckedOut = false;
  #isTooOld = false;

  constructor(id, settings) {
    this.id = id;
    this.settings = settings;
  }
  dial() {
    noteDial();
    const { host, port, path } = this.settings;
    const open = () => {
      (this.channel = this.#socket.channel).owner = this;
      this.channel.repeats = MAX_REPEATS;
      this.open();
    };
    const close = () => this.failAs("CONNECTION_REFUSED", "Failed to connect");
    const target = path ? { __proto__: null, path } : { __proto__: null, host, port };
    this.#socket = withoutContext(connect, target, { open, close });
    return (this.resetTimeout(), this);
  }
  keepAlive(isHeld) {
    if (isHeld !== this.#isHeld) this.#socket.hold((this.#isHeld = isHeld));
  }

  startTLS() {
    const { tls, sslMode } = this.settings;
    const name = withoutBrackets(tls.name);
    const checksName = sslMode === VERIFY_FULL && !tls.check;
    this.channel = this.secure = new SecureChannel(this.channel, this);
    this.secure.start(
      tls.context.id,
      addressIn(name) ? "" : name,
      "",
      undefined,
      tls.verifies,
      checksName ? name : "",
      true,
    );
  }
  onHandshake(isComplete, error) {
    const { tls, sslMode } = this.settings;
    const checksName = tls.verifies && sslMode === VERIFY_FULL && !tls.check;
    if (!isComplete || (error && tls.verifies))
      return withJobs(() => this.fail($withoutStack(define(error ?? new Error(""), "errno", 0))));
    if (checksName && !(tls.name && $sys.tlsHasName(this.secure.id, withoutBrackets(tls.name))))
      return this.onHandshake(false, error);
    try {
      if (tls.check) askAboutIdentity(tls.check, tls.name, this.secure);
    } catch (reason) {
      $prelude.runJobs();
      return withJobs(() => this.fail(reason));
    }
    if (tls.check) $prelude.runJobs();
  }
  onEstablished() {
    if (this.phase !== CLOSED) this.onSecure();
  }
  onRenegotiated(error) {
    if (error && this.settings.tls.verifies) this.onHandshake(false, error);
  }
  onEvent() {}
  onFailure(error) {
    this.onHandshake(false, error);
  }
  onEnd() {
    this.onClose();
  }
  onClose(errno) {
    if (this.phase === READY) this.failAs("CONNECTION_CLOSED", "Connection closed");
    else if (this.secure && !this.secure.hasOutcome && !errno)
      this.onHandshake(false, codedError("ECONNRESET", DISCONNECTED));
    else this.failAs("CONNECTION_FAILED", "Connection closed before the connection was established");
  }
  onDrain(errno) {
    // A failure shows when the input has been read.
    if (errno || this.phase === CLOSED) return;
    this.hasBackpressure = false;
    this.onWritable();
  }
  send() {
    while (!this.hasBackpressure && this.hasOutput && this.phase !== CLOSED) {
      const rest = $sys.sqlOutput(this.id, socketOf(this.channel));
      rest ? (this.hasBackpressure = !passOn(this.channel, rest)) : (this.hasOutput = false);
    }
  }
  flush() {
    if (this.canFlush) flushLater(this);
  }
  flushAtEndOfTurn() {
    if (this.hasBackpressure || this.phase === CLOSED) return;
    this.drain();
    if (this.canFlush) $prelude.soon(() => this.flush());
  }
  flushEarly() {}

  failAs(code, message) {
    if (this.phase !== CLOSED) this.fail(this.error(code, message));
  }
  /** In this order: the socket closes, the pool hears of it and may dial again, and the requests are rejected. */
  fail(error) {
    if (this.phase === CLOSED) return;
    (this.#timer?.close(), this.#lifetimeTimer?.close(), this.sayGoodbye());
    this.phase = CLOSED;
    (this.secure?.close(), this.#socket.close());
    if (this.settings.onClose) callBack(this.settings.onClose, undefined, error);
    this.rejectAll(error);
    $sys.sqlFree(this.id);
  }
  close() {
    this.failAs("CONNECTION_CLOSED", "Connection closed");
  }

  set isCheckedOut(value) {
    this.#isCheckedOut = value;
  }
  get #isIdle() {
    return this.phase === READY && !this.#isCheckedOut && !this.hasRequests;
  }
  get #timeout() {
    const { connectionTimeout, idleTimeout } = this.settings;
    return this.phase < READY ? connectionTimeout : idleTimeout && this.#isIdle ? idleTimeout : 0;
  }
  #failAfter(kind, milliseconds, stage = "") {
    this.failAs(TIMEOUT_CODES[kind], $sys.sqlTimeoutText(this.id, kind, milliseconds)[0] + stage);
  }
  #onTimeout = () =>
    withJobs(() => {
      if (!this.#timeout) return;
      if (this.phase === READY) this.#failAfter(IDLE_TIMEOUT, this.#timeout);
      else this.#failAfter(CONNECTION_TIMEOUT, this.#timeout, this.stage);
    });
  /** A read resets the idle timeout at its end, and leaves the connection timeout running. */
  resetTimeout() {
    if (this.isReading) return;
    this.#timer?.close();
    const delay = this.#timeout;
    this.#timer = delay ? startTimer(this.#onTimeout, delay) : undefined;
  }
  beginLifetime() {
    const { maxLifetime, onRetire } = this.settings;
    const end = () => {
      if (this.phase !== READY || this.#isIdle) return this.#failAfter(LIFETIME_TIMEOUT, maxLifetime);
      this.#isTooOld = true;
      if (onRetire) callBack(onRetire);
    };
    if (maxLifetime) this.#lifetimeTimer ??= startTimer(() => withJobs(end), maxLifetime);
  }
  /** Returns whether it has closed. */
  retireIfIdle() {
    const isDue = this.#isTooOld && this.#isIdle;
    if (isDue) this.#failAfter(LIFETIME_TIMEOUT, this.settings.maxLifetime);
    return isDue;
  }
  /** The name that the program has for a column. */
  renamed(name) {
    const { transform } = this.settings;
    return `${transform(name)}`.toWellFormed();
  }
}

/** Each element is its size and its value, with the highest byte first. */
function typedArrayOf(bytes, tag) {
  const words = new Int32Array(bytes.length / 8);
  for (let n = 0, at = 4; n < words.length; n++, at += 8)
    words[n] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
  return tag === FLOAT32_ARRAY ? new Float32Array(words.buffer) : words;
}
function finished(x, tag) {
  if (tag === DATE) return x === Infinity || x === -Infinity ? x : new Date(x);
  if (tag === JSON_TEXT) return parse(x);
  return typedArrayOf(x, tag);
}
/** The key of each column in a row. Of those with one name, only the last has it. */
function keysOf(fields, width) {
  const keys = [];
  const places = new Map();
  for (let n = 0; n < fields.length; n += width) {
    const name = fields[n];
    if (places.has(name)) keys[places.get(name)] = undefined;
    places.set(name, keys.length);
    $arrayPush(keys, name);
  }
  return keys;
}

/** What createQuery returns. */
class Request {
  mode = OBJECTS;
  /** The Query of the program, until that has heard the last of this. */
  target = undefined;
  /** For each result that nothing shares its description with, what makes that. */
  #undescribed;

  constructor(query, values, rows, hasBigInts, isSimple) {
    if (!Array.isArray(values) || $prelude.partsOfProxy(values)) throw invalidArgument("values must be an array");
    if (isSimple && values.length) throw invalidArgument("simple query cannot have parameters");
    this.query = `${query}`;
    this.values = values;
    this.rows = rows;
    this.hasBigInts = hasBigInts;
    this.isSimple = isSimple;
  }
  setMode(mode) {
    this.mode = mode;
  }
  setPendingValue(rows) {
    this.rows = rows;
  }
  describeLater(describe) {
    return (this.#undescribed ??= []).push(describe) - 1;
  }
  describeResult(number) {
    const describe = this.#undescribed?.[number];
    return describe ? ((this.#undescribed[number] = undefined), describe()) : null;
  }
  /** Takes those that come next in the input. */
  readRows(id, statement) {
    const how = (this.hasBigInts ? WITH_BIGINTS : 0) | (this.mode === RAW ? AS_BYTES : 0);
    const count = this.rows?.length;
    if (count && !$prelude.canGrowTo(16 * count)) throw ((this.rows = undefined), outOfMemory());
    const unfinished = [];
    const rows = $sys.sqlRows(id, how, this.mode === OBJECTS ? statement.keys : undefined, unfinished);
    if (!rows) throw outOfMemory();
    for (let n = 0; n < unfinished.length; n += 3) {
      const holder = unfinished[n];
      const key = unfinished[n + 1];
      holder[key] = finished(holder[key], unfinished[n + 2]);
    }
    const all = (this.rows ??= []);
    for (let n = 0; n < rows.length; n++) $arrayPush(all, rows[n]);
  }
}

module.exports = { STARTING, READY, CLOSED, RAW, Connection, Request, keysOf, settingsOf, sqlError };
