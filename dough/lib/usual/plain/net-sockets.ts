"use dough";
import { EventEmitter } from "node:events";
import { unlinkSync } from "node:fs";
import * as raw from "node:io/raw";
import { isIP } from "node:net";
import { addAbortSignal, Duplex } from "node:stream";
import { getSystemErrorMessage, getSystemErrorName } from "node:util";
import { lookup } from "./dns-lookup.ts";

const errors = require("internal/errors"), AGAIN = -11, kAdopt = Symbol("adopt");
let triesFamilies = true, patience = 500;

export const kHasNews = Symbol("has news");

const kNormal = Symbol("normalizedArgs"), kLeft = Symbol("left");

function failure(errno, syscall, address, port) {
  const code = getSystemErrorName(errno), where = address === undefined ? "" : ` ${address}${port === undefined ? "" : ":" + port}`;
  return Object.assign(new Error(`${syscall} ${code}${where}`), address === undefined ? { errno, syscall, code } : { errno, syscall, port, address, code });
}

function portFrom(given, name) {
  $$check(typeof given === "string" || typeof given === "number");
  const port = typeof given === "string" && given.trim() !== "" ? +given : given;
  if (typeof port !== "number" || port !== port >>> 0 || port > 65535) throw $$coded("RangeError", "ERR_SOCKET_BAD_PORT", `${name} should be >= 0 and < 65536. Received ${given}`);
  return port;
}

export function durationOf(ms, name) {
  errors.expectNumber(ms, name);
  if (ms < 0 || !Number.isFinite(ms)) throw errors.ERR_OUT_OF_RANGE(name, "a non-negative finite number", ms);
  if (ms > 2147483647) process.emitWarning(`${ms} does not fit into a 32-bit signed integer.\nTimer duration was truncated to 2147483647.`, "TimeoutOverflowWarning");
  return Math.min(ms, 2147483647);
}

export function normalized(args) {
  if (args[0]?.[kNormal]) return args[0];
  const [first, second] = args, last = args.at(-1), isPath = typeof first === "string" && !(first !== "" && +first >= 0);
  const options = typeof first === "object" && first !== null ? first : isPath ? { path: first } : { port: first, ...(typeof second === "string" && { host: second }) };
  return Object.assign([options, typeof last === "function" ? last : null], { [kNormal]: true });
}

function writeTooLate(chunk, encoding, done) {
  if (!this.writableEnded) return Duplex.prototype.write.call(this, chunk, encoding, done);
  const e = Object.assign(new Error("This socket has been ended by the other party"), { code: "EPIPE" }), told = typeof encoding === "function" ? encoding : done;
  if (typeof told === "function") process.nextTick(told, e);
  this.destroy(e);
  return false;
}

function afterEnd() {
  if (!this.allowHalfOpen) this.write = writeTooLate;
}

export class Socket extends Duplex {
  #fd = -1;
  #reading;
  #writing;
  #timer;
  #isHeld = true;
  #near = [];
  #far = [];
  #tuning = [];
  connecting = false;
  bytesRead = 0;
  timeout = 0;
  server = undefined;
  _hadError = false;
  #written = 0;

  constructor(options = {}) {
    $$unheeded(options, "onread fd handle blockList typeOfService objectMode readableObjectMode writableObjectMode");
    super({ ...options, allowHalfOpen: !!options.allowHalfOpen, emitClose: false, autoDestroy: true, signal: undefined, read: undefined, write: undefined });
    this.on("end", afterEnd);
    if (options.noDelay) this.setNoDelay();
    if (options.keepAlive) this.setKeepAlive(true, options.keepAliveInitialDelay);
    if (options.signal) addAbortSignal(options.signal, this);
  }

  [kAdopt](fd) {
    [this.#fd, this.#near, this.#far] = [fd, raw.address(fd, false), raw.address(fd, true)];
    for (const it of this.#tuning.splice(0)) raw.option(fd, ...it);
    return this;
  }

  /** What has come is lost. */
  [kHasNews]() {
    return !this.connecting && this.#fd >= 0 && raw.receive(this.#fd) !== AGAIN;
  }

  #watch(fd, isForWriting, run) {
    const made = raw.watch(fd, isForWriting, run);
    made.isWaitedFor = this.#isHeld;
    return made;
  }

  #tune(...how) {
    if (this.#fd < 0) this.#tuning.push(how);
    else raw.option(this.#fd, ...how);
  }

  #try(hosts, port) {
    const [host, ...rest] = hosts, fd = raw.connect(host, port ?? -1);
    const fail = errno => (rest.length > 0 ? this.#try(rest, port) : this.destroy(failure(errno, "connect", host, port)));
    if (fd < 0) return process.nextTick(fail, fd);
    this.#writing = this.#watch(fd, true, () => {
      const errno = raw.failure(fd);
      this.#fd = -1;
      if (errno < 0) return raw.close(fd), fail(errno);
      this[kAdopt](fd).connecting = false;
      this.#timer?.refresh();
      this.emit("connect");
      this.emit("ready");
      if (this.readable && !this.isPaused()) this.read(0);
    });
    this.#fd = fd;
  }

  connect(...args) {
    const [options, done] = normalized(args), { path, host = "localhost", family = 0 } = options;
    if (options.port === undefined && path == null) throw errors.ERR_MISSING_ARGS('"options" or "port" or "path" argument');
    if (this.destroyed && options.signal?.aborted) return this;
    $$check(!options.localAddress && !options.localPort);
    if (this.destroyed) this._undestroy(), (this.bytesRead = this.#written = 0), (this.#reading = undefined);
    if (this.write === writeTooLate) this.write = Socket.prototype.write;
    $$unheeded(options, "hints autoSelectFamilyAttemptTimeout blockList");
    const port = path ? undefined : portFrom(options.port, "Port");
    if (done) this.once("connect", done);
    this.connecting = true;
    if (path || isIP(host)) return process.nextTick(() => this.destroyed || this.#try([path || host], port)), this;
    (options.lookup ?? lookup)(host, { family, all: true }, (e, found) => {
      if (this.destroyed) return;
      if (e) return this.emit("lookup", e, undefined, undefined, host), this.destroy(e);
      for (const it of found) this.emit("lookup", null, it.address, it.family, host);
      this.#try(found.slice(0, (options.autoSelectFamily ?? triesFamilies) ? Infinity : 1).map(it => it.address), port);
    });
    return this;
  }

  _read() {
    if (this.connecting) return void this.once("connect", () => this._read());
    if (this.#fd < 0 || this.#reading !== undefined) return;
    this.#reading = this.#watch(this.#fd, false, () => this.#take());
  }

  #take() {
    this.#reading = undefined;
    if (this.#fd < 0) return;
    const chunk = raw.receive(this.#fd);
    if (chunk === AGAIN) return this._read();
    if (typeof chunk === "number") return this.destroy(failure(chunk, "read"));
    if (chunk.length === 0) return this.push(null), this.read(0);
    this.bytesRead += chunk.length;
    this.#timer?.refresh();
    let wantsMore = true;
    $$asCallback(() => (wantsMore = this.push(chunk)));
    if (wantsMore) this._read();
  }

  #send(bytes, done) {
    const count = raw.send(this.#fd, bytes);
    if (count < 0) return done(failure(count, "write"));
    this.#timer?.refresh();
    if (count === bytes.length) return done();
    this.#writing = this.#watch(this.#fd, true, () => this.#send(bytes.subarray(count), done));
  }

  _write(chunk, encoding, done) {
    if (this.connecting) return void this.once("connect", () => this._write(chunk, encoding, done));
    if (this.#fd < 0) return done($$coded("Error", "ERR_SOCKET_CLOSED", "Socket is closed"));
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
    this.#written += bytes.length;
    this.#send(bytes, done);
  }

  _final(done) {
    if (this.connecting) return void this.once("connect", () => this._final(done));
    if (this.#fd >= 0) raw.shut(this.#fd);
    process.nextTick(done);
  }

  _destroy(e, done) {
    this.connecting = false;
    this.#reading?.stop();
    this.#writing?.stop();
    clearTimeout(this.#timer);
    if (this.#fd >= 0) raw.close(this.#fd);
    [this.#fd, this.#near, this.#far] = [-1, [], []];
    done(e);
    process.nextTick(() => (this.emit("close", !!e), this[kLeft]?.(), (this[kLeft] = undefined)));
  }

  destroySoon() {
    if (this.writable) this.end();
    if (this.writableFinished) this.destroy();
    else this.once("finish", this.destroy);
  }

  resetAndDestroy() {
    $$lacking();
  }

  setTimeout(ms, done) {
    if (this.destroyed) return this;
    this.timeout = ms;
    const time = durationOf(ms, "msecs");
    clearTimeout(this.#timer);
    this.#timer = ms === 0 ? undefined : setTimeout(() => this.emit("timeout"), time).unref();
    if (done !== undefined) this[ms === 0 ? "removeListener" : "once"]("timeout", done);
    return this;
  }

  setNoDelay(isOn = true) {
    this.#tune(6, 1, +!!isOn);
    return this;
  }

  setKeepAlive(isOn = false, delay = 0) {
    this.#tune(1, 9, +!!isOn);
    if (isOn && delay >= 1000) this.#tune(6, 4, Math.trunc(delay / 1000));
    return this;
  }

  #hold(isHeld) {
    this.#isHeld = isHeld;
    for (const it of [this.#reading, this.#writing]) if (it !== undefined) it.isWaitedFor = isHeld;
    return this;
  }

  ref() {
    return this.#hold(true);
  }

  unref() {
    return this.#hold(false);
  }

  address() {
    return { address: this.localAddress, family: this.localFamily, port: this.localPort };
  }

  get pending() {
    return this.#fd < 0 || this.connecting;
  }

  get readyState() {
    return this.connecting ? "opening" : this.readable && this.writable ? "open" : this.readable ? "readOnly" : this.writable ? "writeOnly" : "closed";
  }

  get bytesWritten() {
    return this.#written;
  }

  get bufferSize() {
    return this.writable ? this.writableLength : undefined;
  }

  static {
    ["Address", "Family", "Port"].forEach((name, i) => {
      Object.defineProperty(this.prototype, "local" + name, {
        get() {
          return this.#near[i];
        },
      });
      Object.defineProperty(this.prototype, "remote" + name, {
        get() {
          return this.#far[i];
        },
      });
    });
  }
}

export function adopted(fd, options) {
  return new Socket(options)[kAdopt](fd);
}

export function connect(...args) {
  const both = normalized(args), socket = new Socket(both[0]);
  if (both[0].timeout) socket.setTimeout(both[0].timeout);
  return socket.connect(both);
}

export class Server extends EventEmitter {
  #fd = -1;
  #path;
  #options;
  #waiting;
  #isHeld = true;
  #count = 0;
  #isClosing = false;
  maxConnections = undefined;

  constructor(options, listener) {
    super();
    if (typeof options === "function") [options, listener] = [{}, options];
    if (options != null) errors.expectObject(options, "options");
    $$unheeded((this.#options = options ?? {}), "blockList");
    if (listener) this.on("connection", listener);
  }

  #accept() {
    this.#waiting = raw.watch(this.#fd, false, () => {
      const fd = raw.accept(this.#fd);
      this.#accept();
      if (fd < 0) return;
      if (this.#count >= this.maxConnections) return raw.close(fd), this.emit("drop");
      const { allowHalfOpen, noDelay, keepAlive, keepAliveInitialDelay, highWaterMark, pauseOnConnect } = this.#options, socket = adopted(fd, { allowHalfOpen, noDelay, keepAlive, keepAliveInitialDelay, highWaterMark });
      this.#count++;
      socket.server = this;
      socket[kLeft] = () => (this.#count--, this.#tellIfOver());
      if (pauseOnConnect) socket.pause();
      this.emit("connection", socket);
      if (!pauseOnConnect) socket.read(0);
    });
    this.#waiting.isWaitedFor = this.#isHeld;
  }

  #tellIfOver() {
    if (!this.#isClosing || this.#count > 0) return;
    this.#isClosing = false;
    process.nextTick(() => this.emit("close"));
  }

  listen(...args) {
    const [given, done] = normalized(args), options = args.length === 0 || typeof args[0] === "function" || ("port" in given && given.port == null) ? { ...given, port: 0 } : given;
    if (this.#fd >= 0) throw $$coded("Error", "ERR_SERVER_ALREADY_LISTEN", "Listen method has been called more than once without closing.");
    if (options.port === undefined && typeof options.path !== "string") throw errors.ERR_INVALID_ARG_VALUE("options", options, 'must have the property "port" or "path"');
    const port = options.port === undefined ? undefined : portFrom(options.port, "options.port"), host = port === undefined ? options.path : options.host === "localhost" ? "127.0.0.1" : options.host;
    $$check(port === undefined || host === undefined || isIP(host) > 0);
    $$unheeded(options, "handle _handle fd reusePort readableAll writableAll");
    const on = where => raw.listen(where, port ?? -1, options.backlog ?? 511, !!options.ipv6Only), first = on(host ?? "::"), fd = first === -97 && host === undefined ? on("0.0.0.0") : first;
    if (done) this.once("listening", done);
    if (fd < 0) {
      const code = getSystemErrorName(fd), address = host ?? "::", e = new Error(`listen ${code}: ${getSystemErrorMessage(fd)} ${address}${port === undefined ? "" : ":" + port}`);
      return process.nextTick(() => this.emit("error", Object.assign(e, { code, errno: fd, syscall: "listen", address, port: port ?? -1 }))), this;
    }
    [this.#fd, this.#path] = [fd, port === undefined ? host : undefined];
    this.#accept();
    options.signal?.addEventListener("abort", () => this.close(), { once: true });
    process.nextTick(() => this.#fd === fd && this.emit("listening"));
    return this;
  }

  close(done) {
    if (typeof done === "function") this.once("close", this.#fd >= 0 ? done : () => done($$coded("Error", "ERR_SERVER_NOT_RUNNING", "Server is not running.")));
    if (this.#fd >= 0) this.#waiting.stop(), raw.close(this.#fd);
    if (this.#path !== undefined && this.#path[0] !== "\0") unlinkSync(this.#path);
    [this.#fd, this.#path, this.#isClosing] = [-1, undefined, true];
    this.#tellIfOver();
    return this;
  }

  address() {
    if (this.#fd < 0 || this.#path !== undefined) return this.#path ?? null;
    const [address, family, port] = raw.address(this.#fd, false);
    return { family, address, port };
  }

  getConnections(done) {
    process.nextTick(done, null, this.#count);
    return this;
  }

  #hold(isHeld) {
    this.#isHeld = isHeld;
    if (this.#waiting !== undefined) this.#waiting.isWaitedFor = isHeld;
    return this;
  }

  ref() {
    return this.#hold(true);
  }

  unref() {
    return this.#hold(false);
  }

  get listening() {
    return this.#fd >= 0;
  }

  async [Symbol.asyncDispose]() {
    if (this.listening) await new Promise(resolve => this.close(resolve));
  }
}

export function createServer(options, listener) {
  return new Server(options, listener);
}

export function getDefaultAutoSelectFamily() {
  return triesFamilies;
}

export function setDefaultAutoSelectFamily(value) {
  errors.expectBoolean(value, "value");
  triesFamilies = value;
}

export function getDefaultAutoSelectFamilyAttemptTimeout() {
  return patience;
}

export function setDefaultAutoSelectFamilyAttemptTimeout(value) {
  patience = Math.max(errors.expectInteger(value, "value", 1, 2147483647), 10);
}

export { connect as createConnection, Socket as Stream };

$$unlisted(Socket.prototype, "_parent _parentWrap _host _port _pendingData _pendingEncoding isServer _handle _server _peername _sockname _closeAfterHandlingError _onTimeout _bytesDispatched _connecting _reset _getpeername _getsockname setTypeOfService getTypeOfService _unrefTimer parser _paused");
$$unlisted(Server.prototype, "_connections _handle _usingWorkers workers _unref allowHalfOpen keepAlive keepAliveInitialDelay highWaterMark pauseOnConnect noDelay _emitCloseIfDrained getsockname");
$$old(Socket, true);
$$old(Server, true);
