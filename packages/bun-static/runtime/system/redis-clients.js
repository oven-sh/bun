// The socket, the timers and the promises of a Bun.RedisClient, as in js_valkey.rs. The steps come in the same order.
// The state of the client is in valkey_jsc/static_tier.rs.
const { SecureChannel, codedError: tlsError } = require("./channels");
const {
  DISCONNECTED,
  MAX_REPEATS,
  askAboutIdentity,
  callBack,
  define,
  inScope,
  noteDial,
  outOfMemory,
  passOn,
  socketOf,
  startTimer,
  tlsOf,
  withJobs,
  withoutContext,
} = require("./databases");
const { flushLater, unflushed } = require("./deferred");
const { codedError } = require("./errors");
const { releaseWith } = require("./finalizers");
const { addressIn, connect, contextFor, withoutBrackets } = require("./sockets");

const NONE = -1;
/** The bits of redisState. */
const [IS_CONNECTED, IS_DIALING, IS_CONNECTING, REJECTS, IS_SUBSCRIBER, MAY_UNSUBSCRIBE] = [1, 2, 4, 8, 16, 32];
const [IS_AWAITED, IS_AWAITED_BY_WORK, IS_AWAITED_BY_HANDLERS] = [64, 128, 256];
/** The events of a read. */
const [IGNORED, RESOLVED, REFUSED, REJECTED, CONNECTED, MESSAGE] = [0, 2, 3, 4, 5, 6];
const [SUBSCRIBED, UNSUBSCRIBED, PUSHED, UNASKED, BROKEN, BUSY, NOT_RESTORED] = [7, 8, 9, 10, 11, 12, 13];
/** The last item of a list that stands for a value. */
const [LIST, RECORD, SERVER_ERROR, BIGINT, ERROR] = [0, 1, 2, 3, 4];
/** Sent and Reason of client.rs. */
const [BUFFERED, BATCHED] = [0, 1];
const [REQUESTED, RETRIES_USED_UP] = [0, 2];
/** About what the natives have for a client. */
const SESSION_SIZE = 512;

const CODES = {
  __proto__: null,
  AuthenticationFailed: "AUTHENTICATION_FAILED",
  ConnectionClosed: "CONNECTION_CLOSED",
  InvalidBulkString: "INVALID_BULK_STRING",
  InvalidCommand: "INVALID_COMMAND",
  InvalidInteger: "INVALID_INTEGER",
  InvalidResponseType: "INVALID_RESPONSE_TYPE",
  ServerError: "SERVER_ERROR",
};
const [MAX_UNBATCHED, MAX_UNCOUNTED] = [2 ** 14, 2 ** 23];
const BINARY_KEY =
  "The reply has a key that is not UTF-8 text, which an object cannot hold. error.reply has it as [key, value] pairs";
const redisError = (code, message) => codedError(Error, "ERR_REDIS_" + code, message, "RedisError");
const closedError = (message = "Connection closed") => redisError("CONNECTION_CLOSED", message);
const nameError = name =>
  codedError(Error, "ERR_TLS_CERT_ALTNAME_INVALID", `Hostname/IP does not match certificate's altnames: Host: ${name}`);

const valueOf = x => (Array.isArray(x) ? valueOfList(x) : x);
function valueOfList(items) {
  switch (items.pop()) {
    case LIST:
      for (let n = 0, error; n < items.length; n++) {
        const item = items[n];
        if (!Array.isArray(item)) continue;
        if (item[item.length - 1] !== SERVER_ERROR) items[n] = valueOfList(item);
        else items[n] = error = error ? $prelude.errorLike(error, item[0]) : valueOfList(item);
      }
      return items;
    case RECORD: {
      const record = { __proto__: null };
      for (let n = 0; n < items.length; n += 2) record[valueOf(items[n])] = valueOf(items[n + 1]);
      return record;
    }
    case SERVER_ERROR:
      return redisError("SERVER_ERROR", items[0]);
    case BIGINT:
      return BigInt(items[0]);
    case ERROR:
      return redisError(CODES[items[0]] ?? "INVALID_RESPONSE", items[1]);
  }
  return define(
    codedError(TypeError, "ERR_ENCODING_INVALID_ENCODED_DATA", BINARY_KEY),
    "reply",
    valueOf(items[0]),
    false,
  );
}

function areInert(values) {
  for (let n = 0; n < values.length; n++) if ($isObject(values[n]) && !$prelude.tellsItsLength(values[n])) return false;
  return true;
}

/** One attempt. It is the owner of its channel, and tells the client nothing once it is no longer that one's. */
class Dial {
  socket = undefined;
  channel = undefined;
  secure = undefined;
  tls = undefined;
  /** A list of what it has failed with. */
  failure = undefined;
  hasBackpressure = false;

  constructor(client, tls) {
    noteDial();
    const { host, port, path } = client.settings;
    [this.client, this.tls] = [client, tls];
    const target = path ? { __proto__: null, path } : { __proto__: null, host, port };
    const handlers = { open: () => this.#open(), close: error => this.#onRefusal(error) };
    this.socket = withoutContext(connect, target, handlers);
    // This may fail at once.
    if (path) withoutContext(() => this.socket.advance());
  }
  get #name() {
    return withoutBrackets(this.tls.name || this.client.settings.host);
  }
  #open() {
    const { tls } = this;
    (this.channel = this.socket.channel).owner = this;
    this.channel.repeats = MAX_REPEATS;
    if (!tls) return this.client.start();
    const name = this.#name;
    this.channel = this.secure = new SecureChannel(this.channel, this);
    this.secure.start(
      tls.context.id,
      addressIn(name) ? "" : name,
      "",
      undefined,
      tls.verifies,
      tls.check ? "" : name,
      true,
    );
  }
  #onRefusal({ code, stage }) {
    const { host, port, path, note } = this.client.settings;
    const place = path || `${withoutBrackets(host)}:${port}${note}`;
    this.failure = [closedError(stage === "lookup" ? `getaddrinfo ${code} ${host}` : `connect ${code} ${place}`)];
    this.onClose();
  }
  #failHandshake(error) {
    withJobs(() => inScope(this.client.fail, this.client, [error]));
  }
  onHandshake(isComplete, error) {
    const [{ tls, secure, client }, name] = [this, this.#name];
    if (isComplete && !tls.verifies) return;
    if (!isComplete && error?.code === "ERR_TLS_CERT_ALTNAME_INVALID") return this.#failHandshake(nameError(name));
    if (!isComplete || error) return this.onFailure(error ?? new Error(""));
    if (!tls.check) return !name || $sys.tlsHasName(secure.id, name) || this.#failHandshake(nameError(name));
    try {
      withJobs(() => inScope(askAboutIdentity, undefined, [tls.check, name || "localhost", secure]));
    } catch (reason) {
      if (client.dial === this) this.#failHandshake(reason);
    }
  }
  onEstablished() {
    this.client.start();
  }
  onRenegotiated(error) {
    if (error && this.tls.verifies) this.#failHandshake($withoutStack(define(error, "errno", 0)));
  }
  onEvent() {}
  /** Of TLS. The channel closes next. */
  onFailure(error) {
    $withoutStack(define(error, "errno", 0));
    if (!this.client.breakSession(error)) this.#failHandshake(error);
  }
  onData(bytes) {
    withJobs(() => this.client.read(this, bytes));
  }
  onDrain(errno) {
    // A failure shows when the input has been read.
    if (errno || this.client.dial !== this) return;
    this.hasBackpressure = false;
    (this.client.sendNext(), this.client.updateHold());
  }
  onEnd() {
    this.onClose();
  }
  onClose(errno) {
    const { client, secure } = this;
    if (client.dial !== this) return;
    if (!secure || secure.hasOutcome || errno) return withJobs(() => client.closeSocket(false));
    // That is how a full server looks.
    const error = $withoutStack(define(tlsError("ECONNRESET", DISCONNECTED), "errno", 0));
    withJobs(() => inScope(client.failForNow, client, [error]));
  }
}

class Session {
  constructor({ user, password, database, maxRetries, reconnects, queuesOffline, pipelines }) {
    this.id = $sys.redisOpen(user, password, database, maxRetries, reconnects, queuesOffline, pipelines);
  }
  release() {
    $sys.redisFree(this.id);
  }
}

class Client {
  onconnect = undefined;
  onclose = undefined;
  dial = undefined;
  /** The arguments of the innermost command that is being put together. */
  gathered = undefined;
  /** What the method was called with. */
  given = undefined;
  /** Those of the commands in their order, from an index on. */
  #promises = [];
  #first = 0;
  /** A list for each channel. */
  #listeners;
  #connecting;
  #connectsAsDuplicate = false;
  #hello;
  #hasDialed = false;
  #isHeld = false;
  #timer;
  #retryTimer;

  /** "wrapper" is what the program has. */
  constructor(wrapper, settings) {
    const session = new Session(settings);
    [this.wrapper, this.settings, this.id] = [wrapper, settings, session.id];
    releaseWith(this, session, SESSION_SIZE);
  }
  #is(bit) {
    return !!($sys.redisState(this.id) & bit);
  }
  get isConnected() {
    return this.#is(IS_CONNECTED);
  }
  get isSubscriber() {
    return this.#is(IS_SUBSCRIBER);
  }
  get mayUnsubscribe() {
    return this.#is(MAY_UNSUBSCRIBE);
  }
  get bufferedAmount() {
    return $sys.redisBuffered(this.id)[0] + (this.dial?.hasBackpressure ? this.dial.channel.unsent : 0);
  }
  updateHold() {
    const state = $sys.redisState(this.id);
    const isHeld = !!(
      state & IS_AWAITED ||
      (state & IS_AWAITED_BY_WORK && (this.#listeners?.size || this.dial?.hasBackpressure)) ||
      (state & IS_AWAITED_BY_HANDLERS && (typeof this.onconnect === "function" || typeof this.onclose === "function"))
    );
    if (isHeld !== this.#isHeld) this.#hold(isHeld);
  }
  #hold(isHeld) {
    this.#isHeld = isHeld;
    this.dial?.socket.hold(isHeld);
    isHeld ? this.#retryTimer?.ref() : this.#retryTimer?.unref();
  }

  #takePromise() {
    const promises = this.#promises;
    const promise = promises[this.#first];
    promises[this.#first++] = undefined;
    if (this.#first >= 64 && 2 * this.#first >= promises.length)
      [this.#promises, this.#first] = [promises.slice(this.#first), 0];
    return promise;
  }
  #reject(count, error) {
    while (count--) $prelude.rejectPromise(this.#takePromise(), error);
  }
  #settle(value, isRejected) {
    const promise = this.#takePromise();
    try {
      value = valueOf(value);
    } catch (error) {
      [value, isRejected] = [error, true];
    }
    isRejected ? $prelude.rejectPromise(promise, value) : $prelude.resolvePromise(promise, value);
  }

  connect(isDuplicate) {
    if (this.isConnected) return fulfilled(this.#hello);
    if (this.#connecting) return this.#connecting;
    const promise = (this.#connecting = $sys.pendingPromise());
    this.#connectsAsDuplicate ||= isDuplicate;
    $sys.redisConnect(this.id);
    return (this.ensureDialing(), this.#reconnect(), this.updateHold(), promise);
  }
  #takeConnecting() {
    const promise = this.#connecting;
    return ((this.#connecting = undefined), promise);
  }
  ensureDialing() {
    if (!this.#hasDialed && ((this.#hasDialed = true), $sys.redisDial(this.id, false))) this.#dial();
  }
  #cancelRetry() {
    (this.#retryTimer?.close(), (this.#retryTimer = undefined));
  }
  #reconnect() {
    this.#cancelRetry();
    if ($sys.redisDial(this.id, true)) this.#dial();
  }
  #dial() {
    const tls = this.settings.tls === true ? tlsOf({ __proto__: null }, true) : this.settings.tls;
    if (tls?.given && tls.context && !require("./contexts").isCurrent(tls.context, tls.given)) tls.context = undefined;
    // A file may have changed.
    if (tls && !(tls.context ??= tls.given && contextFor(tls.given))) {
      const error = closedError("Failed to create TLS context");
      return (this.fail(error), this.#giveUpDial([error]));
    }
    const dial = new Dial(this, tls);
    if (dial.failure) return this.#giveUpDial(dial.failure);
    this.dial = dial;
    (this.#hold(true), this.updateHold(), this.#resetTimeout());
  }
  #giveUpDial(failure) {
    $sys.redisGiveUpDial(this.id);
    // Later, since "onclose" may dial and fail in the same way.
    require("./mail").postOwn(() => withoutContext(withJobs, () => this.#onLost(failure)));
  }
  start() {
    ($sys.redisStart(this.id), this.#flush());
  }
  get #timeout() {
    const { idleTimeout, connectionTimeout } = this.settings;
    return this.isConnected ? idleTimeout : this.#is(IS_CONNECTING) ? connectionTimeout : 0;
  }
  #resetTimeout() {
    const delay = this.#timeout;
    this.#timer?.close();
    this.#timer = delay ? startTimer(() => withJobs(() => this.#onTimeout()), delay) : undefined;
  }
  #onTimeout() {
    const delay = this.#timeout;
    const [code, what] = this.isConnected ? ["IDLE_TIMEOUT", "Idle"] : ["CONNECTION_TIMEOUT", "Connection"];
    if (delay) this.failForNow(redisError(code, `${what} timeout reached after ${delay}ms`));
  }

  close() {
    // From "checkServerIdentity", before the client's certificate is sent.
    if (this.#is(IS_DIALING) && this.dial?.secure?.hasOutcome) this.dial.secure.dropLastMessage();
    if (!$sys.redisClose(this.id)) return;
    this.#cancelRetry();
    this.dial ? this.closeSocket(false) : this.#onLost(undefined, true);
  }
  closeSocket(resets) {
    const { dial } = this;
    if (!dial) return;
    this.dial = undefined;
    // A peer that has stopped reading would never get the end of the last record.
    const below = dial.secure?.below;
    if (!resets && below?.unsent) resets = (below.retry(), below.unsent > 0);
    (dial.secure?.close(resets), dial.socket.close(resets));
    this.#onLost(dial.failure);
  }
  fail(error) {
    const count = $sys.redisFail(this.id);
    if (count === NONE) return;
    if (this.dial) this.dial.failure = [error];
    (this.#reject(count, error), this.closeSocket(true));
  }
  /** For a reason that passes. */
  failForNow(error) {
    if (!$sys.redisAbandon(this.id)) return this.fail(error);
    ((this.dial.failure = [error]), this.closeSocket(true));
  }
  /** Returns whether that counts as a lost connection, and not as a failed handshake. */
  breakSession(error) {
    const count = $sys.redisBreak(this.id);
    if (count !== NONE) ((this.dial.failure = [error]), this.#reject(count, error));
    return count !== NONE;
  }
  /** "throws" is whether the caller gets what "onclose" throws. */
  #onLost(failure, throws) {
    const { 0: undone, 1: count, 2: delay, 3: reason } = $sys.redisLose(this.id);
    (unflushed.delete(this), this.#timer?.close(), this.#undo(undone));
    let error = reason !== REQUESTED && failure ? failure[0] : closedError();
    if (reason === RETRIES_USED_UP)
      error = define(closedError("Max reconnection attempts reached"), "cause", error, false);
    this.#reject(count, error);
    try {
      if (!delay) return inScope(this.#onClosed, this, [error, throws]);
      this.#retryTimer = startTimer(() => this.#reconnect(), delay);
      this.#isHeld = false;
    } finally {
      this.updateHold();
    }
  }
  #onClosed(error, throws) {
    const [promise, { onclose, wrapper }] = [this.#takeConnecting(), this];
    if (promise) $prelude.rejectPromise(promise, error);
    if (typeof onclose === "function")
      throws ? Reflect.apply(onclose, wrapper, [error]) : callBack(onclose, wrapper, error);
  }

  /** Takes a string or bytes. */
  addArgument(x) {
    // The code of a later one could detach it.
    if (typeof x !== "string" && x.length && !areInert(this.given)) x = new Uint8Array(x);
    $arrayPush((this.gathered ??= []), x);
  }
  #enqueue(name, reply) {
    const { id, gathered = [] } = this;
    let at = 0;
    for (let n = 1; n < gathered.length; n++) if (gathered[n].length > gathered[at].length) at = n;
    for (let n = 0, count = 0; n < gathered.length; n++)
      if (n !== at && $sys.redisArgument(id, count++, gathered[n]) === undefined) throw outOfMemory();
    const sent = $sys.redisSend(id, name, reply, gathered.length, at, gathered[at]);
    if (sent === undefined) throw outOfMemory();
    // It has been copied, and will be once more.
    if (gathered[at]?.length > MAX_UNCOUNTED) $sys.countNative(2 * gathered[at].length);
    return sent;
  }
  /** A rejected promise, if a command can neither be sent nor wait. */
  refusal() {
    if (!this.#is(REJECTS)) return;
    const promise = $sys.pendingPromise();
    return ($prelude.rejectPromise(promise, closedError($sys.redisRejection(this.id)[0])), promise);
  }
  send(name, reply) {
    this.ensureDialing();
    let promise = this.refusal();
    if (!promise) {
      const sent = this.#enqueue(name, reply);
      $arrayPush(this.#promises, (promise = $sys.pendingPromise()));
      // In the output, a command takes a third of the room.
      if (sent === BATCHED && (this.#promises.length - this.#first) % MAX_UNBATCHED === 0) $sys.redisBatch(this.id);
      if (sent === BATCHED) flushLater(this);
      else if (sent === BUFFERED) this.#flush();
    }
    return (this.updateHold(), promise);
  }
  #flush() {
    const { dial } = this;
    for (
      let rest;
      dial?.channel && !dial.hasBackpressure && (rest = $sys.redisOutput(this.id, socketOf(dial.channel)));
    )
      dial.hasBackpressure = !passOn(dial.channel, rest);
  }
  sendNext() {
    if ($sys.redisAdvance(this.id)) flushLater(this);
    this.#flush();
  }
  flushAtEndOfTurn() {
    ($sys.redisBatch(this.id), this.#flush());
  }
  flushEarly() {}

  read(dial, bytes) {
    for (let event, isFirst = true; (event = $sys.redisRead(this.id, bytes, isFirst)); isFirst = false) {
      const kind = event[event.length - 1];
      if (kind === BROKEN) this.fail(valueOf(event[0]));
      else if (kind === BUSY) this.failForNow(valueOf(event[0]));
      else if (kind !== IGNORED) inScope(this.#handle, this, [event]);
      // The program has closed this socket, and may have dialed the next.
      if (this.dial !== dial) break;
      this.sendNext();
    }
    if (this.settings.idleTimeout && this.isConnected) this.#resetTimeout();
    this.updateHold();
  }
  #handle(event) {
    const kind = event.pop();
    const first = event[0];
    if (kind === RESOLVED || kind === REFUSED) return this.#settle(first, kind === REFUSED);
    if (kind >= SUBSCRIBED && kind <= UNASKED) this.sendNext();
    switch (kind) {
      case REJECTED:
        return (this.#undo(event[1]), this.#settle(first, true));
      case CONNECTED:
        return this.#onConnected(first);
      case MESSAGE:
        return callBack(this.#onMessage, this, first, event[1]);
      case SUBSCRIBED:
        return this.#settle(this.#listeners?.size ?? 0);
      case UNSUBSCRIBED:
        return this.#settle(undefined);
      case PUSHED:
        return this.#settle(first);
      case NOT_RESTORED:
        return process.emitWarning(first, undefined, "ERR_REDIS_SERVER_ERROR");
    }
  }
  #onConnected(hello) {
    (this.#resetTimeout(), this.#flush());
    const isDuplicate = this.#connectsAsDuplicate;
    try {
      this.#hello = hello = valueOf(hello);
    } catch (error) {
      this.#connectsAsDuplicate = false;
      if (this.#connecting) $prelude.rejectPromise(this.#takeConnecting(), error);
      return this.fail(error);
    }
    const { onconnect, wrapper } = this;
    if (typeof onconnect === "function") queueMicrotask(() => onconnect(wrapper, hello));
    if (!this.#connecting) return;
    this.#connectsAsDuplicate = false;
    $prelude.resolvePromise(this.#takeConnecting(), isDuplicate ? wrapper : hello);
  }

  #onMessage(channel, message) {
    [channel, message] = [valueOf(channel), valueOf(message)];
    const listeners = this.#listeners?.get(channel) ?? [];
    for (let n = 0, { length } = listeners; n < length; n++) callBack(listeners[n], undefined, message, channel);
    this.sendNext();
  }
  addListener(channel, listener) {
    $arrayPush((this.#listeners ??= new Map()).getOrInsert(channel, []), listener);
    (this.sendNext(), this.updateHold());
  }
  /** Returns how many are left. */
  #keepListeners(channel, keeps) {
    const left = this.#listeners?.get(channel)?.filter(keeps) ?? [];
    left.length ? this.#listeners.set(channel, left) : this.#listeners?.delete(channel);
    return left.length;
  }
  /** Takes the channel and the range of each group of listeners whose subscription has failed. */
  #undo(list) {
    for (let n = 0; n < list.length; n += 3)
      this.#keepListeners(list[n], (_, at) => at < list[n + 1] || at >= list[n + 2]);
  }
  /** Returns whether it was the last. */
  removeListener(channel, listener) {
    const listeners = this.#listeners?.get(channel) ?? [];
    $sys.redisForget(
      this.id,
      channel,
      Uint8Array.from(listeners, other => other === listener),
    );
    return !this.#keepListeners(channel, other => other !== listener) && listeners.length > 0;
  }
  removeListeners(channel) {
    (this.#listeners?.delete(channel), $sys.redisForget(this.id, channel));
  }
  removeAllListeners() {
    (this.#listeners?.clear(), $sys.redisForgetAll(this.id));
  }
}
function fulfilled(value) {
  const promise = $sys.pendingPromise();
  return ($prelude.resolvePromise(promise, value), promise);
}

module.exports = { Client, fulfilled, redisError };
