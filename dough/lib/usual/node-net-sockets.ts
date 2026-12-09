import { Buffer } from "./bytes.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError, $isOutOfRange } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import { addressesOf } from "./node-dns-lookup.ts";
import EventEmitter from "./node-events.ts";
import { unlinkSync } from "./node-fs.ts";
import * as raw from "./node-io-raw.ts";
import { isIP } from "./node-net.ts";
import { getSystemErrorMessage, getSystemErrorName } from "./node-util-errors.ts";
import { $Done, $listener, $setting, $tick, addAbortSignal, Duplex } from "./streams.ts";
import { $asCallback, $Timeout, clearTimeout, setTimeout } from "./timers.ts";
import { $watchFor, Watch } from "./watching.ts";

export type AddressInfo = $Shared<{ family: string; address: string; port: number }>;

const AGAIN = -11, NO_PORT = -1;
let triesFamilies = true, patience = 500;

class Failure extends Error {
  code: string;

  constructor(
    public errno: number,
    public syscall: string,
    public address?: string,
    public port?: number,
  ) {
    const code = getSystemErrorName(errno), where = address === undefined ? "" : " " + address + (port === undefined || port < 0 ? "" : ":" + port);
    super(syscall + " " + code + (syscall === "listen" ? ": " + getSystemErrorMessage(errno) : "") + where);
    this.code = code;
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    const listens = this.syscall === "listen";
    if (listens) visit("code", this.code);
    visit("errno", this.errno);
    visit("syscall", this.syscall);
    if (listens) visit("address", this.address);
    if (this.address !== undefined) visit("port", this.port);
    if (!listens && this.address !== undefined) visit("address", this.address);
    if (!listens) visit("code", this.code);
  }
}

function portFrom<T>(given: T, name: string): number {
  const port = $asMade(given, (it): number => (check(typeof it === "number" || typeof it === "string"), typeof it === "number" ? it : typeof it === "string" && it.trim() !== "" ? Number(it) : NaN));
  if (!(Number.isInteger(port) && port >= 0 && port <= 65535)) throw new $CodedRangeError("ERR_SOCKET_BAD_PORT", name + " should be >= 0 and < 65536. Received " + $textOf(given));
  return port;
}

function isPath<T>(given: T): boolean {
  return $asMade(given, (it): boolean => typeof it === "string" && !(it !== "" && Number(it) >= 0));
}

function isRecord(given): boolean {
  if ($isDynamic(given)) $leaveClosed("What is asked of this socket is not known");
  return typeof given === "object" && given !== null;
}

function textIn<T>(given: T): string | undefined {
  return $asMade(given, (it): string | undefined => (typeof it === "string" ? it : undefined));
}

/** The last, if it is a function */
function hearLast(to: EventEmitter, name: string, a, b, c, d): void {
  if (typeof d === "function") to.once(name, d);
  else if (typeof c === "function") to.once(name, c);
  else if (typeof b === "function") to.once(name, b);
  else if (typeof a === "function") to.once(name, a);
}

class Place {
  readonly address: string | undefined;
  readonly family: string | undefined;
  readonly port: number | undefined;

  constructor(fd: i32, isRemote: boolean) {
    const found = fd < 0 ? null : raw.placeOf(fd, isRemote);
    this.address = found?.ip;
    this.family = found === null ? undefined : found.family === 2 ? "IPv4" : "IPv6";
    this.port = found?.port;
  }
}

class Ended extends Error {
  code = "EPIPE";

  $isNameless(): void {}
}

export class Socket extends Duplex {
  #fd: i32 = -1;
  #reading: Watch | null = null;
  #writing: Watch | null = null;
  #timer: $Timeout | undefined = undefined;
  #isHeld = true;
  #near = new Place(-1, false);
  #far = new Place(-1, true);
  readonly #tuning: i32[] = [];
  #written = 0;
  $left: (() => void) | null = null;
  connecting = false;
  bytesRead = 0;
  timeout: number = 0;
  server: Server | undefined = undefined;

  constructor(options?) {
    if ($isDynamic(options) || (options != null && ("onread" in options || "fd" in options || "handle" in options || "blockList" in options || "typeOfService" in options || "objectMode" in options || "readableObjectMode" in options || "writableObjectMode" in options))) $leaveClosed("What is asked of this socket is not known");
    super({ allowHalfOpen: !!$setting(options, "allowHalfOpen"), emitClose: false, highWaterMark: $setting(options, "highWaterMark") });
    const signal = $setting(options, "signal");
    if ($setting(options, "noDelay")) this.setNoDelay();
    if ($setting(options, "keepAlive")) this.setKeepAlive(true, $setting(options, "keepAliveInitialDelay"));
    if (signal != null) addAbortSignal(signal, this);
  }

  $adopt(fd: i32): void {
    const tuning = this.#tuning.splice(0);
    this.#fd = fd;
    this.#near = new Place(fd, false);
    this.#far = new Place(fd, true);
    for (let i = 0; i < tuning.length; i += 3) raw.option(fd, tuning[i], tuning[i + 1], tuning[i + 2]);
  }

  #watch(fd: i32, isForWriting: boolean, run: Own<() => void>): Watch {
    const made = $watchFor(fd, isForWriting, run);
    made.isWaitedFor = this.#isHeld;
    return made;
  }

  #tune(level: i32, name: i32, value: i32): void {
    if (this.#fd < 0) this.#tuning.push(level, name, value);
    else raw.option(this.#fd, level, name, value);
  }

  #fail(hosts: $Shared<string[]>, at: int, port: number, errno: number): void {
    if (at + 1 < hosts.length) this.#try(hosts, at + 1, port);
    else this.destroy(new Failure(errno, "connect", hosts[at], port < 0 ? undefined : port));
  }

  #try(hosts: $Shared<string[]>, at: int, port: number): void {
    const fd = raw.connect(hosts[at], port) | 0;
    if (fd < 0) return $tick(() => this.#fail(hosts, at, port, fd));
    this.#fd = fd;
    this.#writing = this.#watch(fd, true, () => {
      const errno = raw.failure(fd);
      this.#fd = -1;
      if (errno < 0) return raw.close(fd), this.#fail(hosts, at, port, errno);
      this.$adopt(fd);
      this.connecting = false;
      this.#timer?.refresh();
      this.emit("connect");
      this.emit("ready");
      if (this.readable && !this.isPaused()) this.read(0);
    });
  }

  $dial(host: string, port: number, family: number, triesAll: boolean): void {
    check(!this.destroyed);
    this.connecting = true;
    if (port < 0 || isIP(host) > 0) return $tick(() => void (this.destroyed || this.#try([host], 0, port)));
    const found = (all: $Shared<string[]>): void => {
      if (this.destroyed) return;
      for (const it of all) this.emit("lookup", null, it, isIP(it), host);
      this.#try(triesAll ? all : [all[0]], 0, port);
    };
    const fail = (e: unknown): void => void (this.destroyed || (this.emit("lookup", e, undefined, undefined, host), this.destroy(e)));
    addressesOf(host, family).then(all => $tick(() => found(all)), (e: unknown) => $tick(() => fail(e)));
  }

  #connectBy(options): void {
    if ("blockList" in options || "localAddress" in options || "localPort" in options || "lookup" in options || "hints" in options || "autoSelectFamilyAttemptTimeout" in options) $leaveClosed("More is asked of this socket");
    if (this.destroyed && $setting(options, "signal")?.aborted === true) return;
    const path: string | undefined = $setting(options, "path") ?? undefined, given = $setting(options, "port");
    if (given === undefined && path === undefined) throw new $CodedTypeError("ERR_MISSING_ARGS", 'The "options" or "port" or "path" argument must be specified');
    const port = path ? NO_PORT : portFrom(given, "Port");
    this.$dial(path || ($setting(options, "host") ?? "localhost"), port, $setting(options, "family") ?? 0, $setting(options, "autoSelectFamily") ?? triesFamilies);
  }

  connect(a, b?, c?): this {
    if (isRecord(a)) this.#connectBy(a);
    else if (isPath(a)) this.$dial(textIn(a)!, NO_PORT, 0, true);
    else this.$dial(textIn(b) ?? "localhost", portFrom(a, "Port"), 0, triesFamilies);
    hearLast(this, "connect", undefined, undefined, b, c);
    return this;
  }

  _read(size: number): void {
    if (this.connecting) return void this.once("connect", $listener(() => this._read(size)));
    if (this.#fd >= 0 && this.#reading === null) this.#reading = this.#watch(this.#fd, false, () => this.#take());
  }

  #take(): void {
    this.#reading = null;
    if (this.#fd < 0) return;
    const chunk = raw.receive(this.#fd);
    if (chunk === AGAIN) return this._read(0);
    if (typeof chunk === "number") return void this.destroy(new Failure(chunk, "read"));
    if (chunk.length === 0) return void (this.push(null), this.read(0));
    this.bytesRead += chunk.length;
    this.#timer?.refresh();
    let wantsMore = true;
    $asCallback(() => void (wantsMore = this.push(chunk)));
    if (wantsMore) this._read(0);
  }

  #send(bytes: Buffer, done: $Done): void {
    const count = raw.send(this.#fd, bytes);
    if (count < 0) return done(new Failure(count, "write"));
    this.#timer?.refresh();
    if (count === bytes.length) return done(undefined);
    this.#writing = this.#watch(this.#fd, true, () => this.#send(bytes.subarray(count | 0), done));
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    if (this.connecting) return void this.once("connect", $listener(() => this._write(chunk, encoding, done)));
    if (this.#fd < 0) return done(new $CodedError("ERR_SOCKET_CLOSED", "Socket is closed"));
    const bytes = chunk as Buffer;
    this.#written += bytes.length;
    this.#send(bytes, done);
  }

  _final(done: $Done): void {
    if (this.connecting) return void this.once("connect", $listener(() => this._final(done)));
    if (this.#fd >= 0) raw.shut(this.#fd);
    $tick(() => done(undefined));
  }

  _destroy(e: unknown, done: $Done): void {
    const isInUse = this.connecting || this.#fd >= 0, tell = (): void => void this.emit("close", !!e);
    this.connecting = false;
    this.#reading?.stop();
    this.#writing?.stop();
    clearTimeout(this.#timer);
    if (this.#fd >= 0) raw.close(this.#fd);
    this.$adopt(-1);
    done(e);
    if (isInUse) setImmediate(tell);
    else $tick(tell);
    this.$left?.();
  }

  $tooLate(): Error {
    return this.readableEnded && !this.allowHalfOpen ? new Ended("This socket has been ended by the other party") : super.$tooLate();
  }

  /** What has come is lost. */
  $hasNews(): boolean {
    return !this.connecting && this.#fd >= 0 && raw.receive(this.#fd) !== AGAIN;
  }

  destroySoon(): void {
    if (this.writable) this.end();
    if (this.writableFinished) this.destroy();
    else this.once("finish", $listener(() => void this.destroy()));
  }

  setTimeout(ms: number, done?): this {
    if (this.destroyed) return this;
    if (!(ms >= 0 && ms < Infinity)) $isOutOfRange("msecs", "a non-negative finite number", ms);
    check(ms <= 2147483647);
    this.timeout = ms;
    clearTimeout(this.#timer);
    this.#timer = ms === 0 ? undefined : setTimeout(() => void this.emit("timeout"), ms).unref();
    if (done !== undefined && ms === 0) this.removeListener("timeout", done);
    else if (done !== undefined) this.once("timeout", done);
    return this;
  }

  setNoDelay(isOn: boolean = true): this {
    this.#tune(6, 1, isOn ? 1 : 0);
    return this;
  }

  setKeepAlive(isOn: boolean = false, delay: number = 0): this {
    this.#tune(1, 9, isOn ? 1 : 0);
    if (isOn && delay >= 1000) this.#tune(6, 4, (delay / 1000) | 0);
    return this;
  }

  #hold(isHeld: boolean): this {
    this.#isHeld = isHeld;
    for (const it of [this.#reading, this.#writing]) if (it !== null) it.isWaitedFor = isHeld;
    return this;
  }

  ref(): this {
    return this.#hold(true);
  }

  unref(): this {
    return this.#hold(false);
  }

  address(): $Shared<{ address: string | undefined; family: string | undefined; port: number | undefined }> {
    return { address: this.localAddress, family: this.localFamily, port: this.localPort };
  }

  get pending(): boolean {
    return this.#fd < 0 || this.connecting;
  }

  get readyState(): string {
    return this.connecting ? "opening" : this.readable && this.writable ? "open" : this.readable ? "readOnly" : this.writable ? "writeOnly" : "closed";
  }

  get bytesWritten(): number {
    return this.#written;
  }

  get bufferSize(): number | undefined {
    return this.writable ? this.writableLength : undefined;
  }

  get localAddress(): string | undefined {
    return this.#near.address;
  }

  get localFamily(): string | undefined {
    return this.#near.family;
  }

  get localPort(): number | undefined {
    return this.#near.port;
  }

  get remoteAddress(): string | undefined {
    return this.#far.address;
  }

  get remoteFamily(): string | undefined {
    return this.#far.family;
  }

  get remotePort(): number | undefined {
    return this.#far.port;
  }
}

export function connect(a, b?, c?): Socket {
  const made = isRecord(a) ? new Socket(a) : new Socket(), timeout: number = (isRecord(a) ? $setting(a, "timeout") : undefined) ?? 0;
  if (timeout) made.setTimeout(timeout);
  return made.connect(a, b, c);
}

export class Server extends EventEmitter {
  #fd: i32 = -1;
  #path: string | undefined = undefined;
  #waiting: Watch | null = null;
  #isHeld = true;
  #count = 0;
  #isClosing = false;
  readonly #pauses: boolean;
  readonly #make: () => Socket;
  maxConnections: number | undefined = undefined;

  constructor(options?, listener?) {
    super();
    const given = isRecord(options) ? options : undefined, allowHalfOpen = !!$setting(given, "allowHalfOpen"), noDelay = !!$setting(given, "noDelay"), keepAlive = !!$setting(given, "keepAlive");
    check($setting(given, "blockList") === undefined);
    const keepAliveInitialDelay: number = $setting(given, "keepAliveInitialDelay") ?? 0, highWaterMark = $setting(given, "highWaterMark");
    this.#pauses = !!$setting(given, "pauseOnConnect");
    this.#make = () => new Socket({ allowHalfOpen, noDelay, keepAlive, keepAliveInitialDelay, highWaterMark });
    if (typeof options === "function") this.on("connection", options);
    else if (listener != null) this.on("connection", listener);
  }

  private $isNeverShown(): void {}

  $welcome(socket: Socket): void {}

  #accept(): void {
    this.#waiting = $watchFor(this.#fd, false, () => {
      const fd = raw.accept(this.#fd) | 0;
      this.#accept();
      if (fd < 0) return;
      if (this.#count >= (this.maxConnections ?? Infinity)) return void (raw.close(fd), this.emit("drop"));
      const socket = this.#make();
      socket.$adopt(fd);
      this.#count++;
      socket.server = this;
      socket.$left = () => (this.#count--, this.#tellIfOver());
      if (this.#pauses) socket.pause();
      this.$welcome(socket);
      this.emit("connection", socket);
      if (!this.#pauses) socket.read(0);
    });
    this.#waiting.isWaitedFor = this.#isHeld;
  }

  #tellIfOver(): void {
    if (!this.#isClosing || this.#count > 0) return;
    this.#isClosing = false;
    $tick(() => void this.emit("close"));
  }

  #bind(given: string | undefined, port: number, backlog: number, isOnly6: boolean): void {
    const host = port >= 0 && given === "localhost" ? "127.0.0.1" : given;
    check(port < 0 || host === undefined || isIP(host) > 0);
    const first = raw.listen(host ?? "::", port, backlog | 0, isOnly6), fd = (first === -97 && host === undefined ? raw.listen("0.0.0.0", port, backlog | 0, isOnly6) : first) | 0;
    if (fd < 0) return $tick(() => void this.emit("error", new Failure(fd, "listen", host ?? "::", port)));
    this.#fd = fd;
    this.#path = port < 0 ? host : undefined;
    this.#accept();
    $tick(() => void (this.#fd === fd && this.emit("listening")));
  }

  #listenBy(options): void {
    if ("handle" in options || "fd" in options || "reusePort" in options || "readableAll" in options || "writableAll" in options) $leaveClosed("More is asked of this server");
    const path = $setting(options, "path"), signal = $setting(options, "signal"), backlog: number = $setting(options, "backlog") ?? 511;
    if ("port" in options) this.#bind($setting(options, "host"), portFrom(options.port ?? 0, "options.port"), backlog, !!$setting(options, "ipv6Only"));
    else if (typeof path === "string") this.#bind(path, NO_PORT, backlog, false);
    else throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'options' must have the property \"port\" or \"path\". Received " + $inspected(options));
    if (signal != null && this.#fd >= 0) signal.addEventListener("abort", () => void this.close(), { once: true });
  }

  listen(a?, b?, c?, d?): this {
    if (this.#fd >= 0) throw new $CodedError("ERR_SERVER_ALREADY_LISTEN", "Listen method has been called more than once without closing.");
    if (isRecord(a)) this.#listenBy(a);
    else if (typeof a === "function") this.#bind(undefined, 0, 511, false);
    else if (isPath(a)) this.#bind(textIn(a), NO_PORT, 511, false);
    else this.#bind(textIn(b), portFrom(a ?? 0, "options.port"), 511, false);
    hearLast(this, "listening", a, b, c, d);
    return this;
  }

  close(done?): this {
    if (typeof done === "function" && this.#fd >= 0) this.once("close", done);
    else if (typeof done === "function") this.once("close", $listener(() => void $calledWith(done, new $CodedError("ERR_SERVER_NOT_RUNNING", "Server is not running."), (i: int) => undefined, 1)));
    this.$shut();
    return this;
  }

  $shut(): void {
    if (this.#fd >= 0) this.#waiting!.stop(), raw.close(this.#fd);
    if (this.#path !== undefined && this.#path[0] !== "\0") unlinkSync(this.#path);
    this.#fd = -1;
    this.#path = undefined;
    this.#isClosing = true;
    this.#tellIfOver();
  }

  address(): AddressInfo | string | null {
    if (this.#fd < 0 || this.#path !== undefined) return this.#path ?? null;
    const { address, family, port } = new Place(this.#fd, false);
    return { family: family!, address: address!, port: port! };
  }

  getConnections(done): this {
    process.nextTick(done, null, this.#count);
    return this;
  }

  #hold(isHeld: boolean): this {
    this.#isHeld = isHeld;
    if (this.#waiting !== null) this.#waiting.isWaitedFor = isHeld;
    return this;
  }

  ref(): this {
    return this.#hold(true);
  }

  unref(): this {
    return this.#hold(false);
  }

  get listening(): boolean {
    return this.#fd >= 0;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this.listening) await new Promise<void>(resolve => void this.close(() => resolve(undefined)));
  }
}

export function createServer(options?, listener?): Server {
  return new Server(options, listener);
}

export function getDefaultAutoSelectFamily(): boolean {
  return triesFamilies;
}

export function setDefaultAutoSelectFamily(value: boolean): void {
  triesFamilies = value;
}

export function getDefaultAutoSelectFamilyAttemptTimeout(): number {
  return patience;
}

export function setDefaultAutoSelectFamilyAttemptTimeout(value: number): void {
  check(Number.isInteger(value) && value >= 1 && value <= 2147483647);
  patience = Math.max(value, 10);
}

export { connect as createConnection, Socket as Stream };
