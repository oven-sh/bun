"use dough";
import { EventEmitter, errorMonitor } from "node:events";
import * as grams from "node:io/datagrams";
import * as raw from "node:io/raw";
import { getSystemErrorMessage, getSystemErrorName } from "node:util";
import { lookup } from "./dns-lookup.ts";

const errors = require("internal/errors"), AGAIN = -11, BAD = -9, BYTES = "of type string or an instance of Buffer, TypedArray, or DataView";
const notRunning = () => $$coded("Error", "ERR_SOCKET_DGRAM_NOT_RUNNING", "Not running"), notJoined = () => $$coded("Error", "ERR_SOCKET_DGRAM_NOT_CONNECTED", "Not connected");
const isJoined = () => $$coded("Error", "ERR_SOCKET_DGRAM_IS_CONNECTED", "Already connected");
const outside = name => $$coded("RangeError", "ERR_BUFFER_OUT_OF_BOUNDS", `"${name}" is outside of buffer bounds`);

function failure(errno, syscall, address, port) {
  const code = getSystemErrorName(errno), where = address === undefined ? "" : ` ${address}${port ? ":" + port : ""}`;
  return Object.assign(new Error(`${syscall} ${code}${where}`), address === undefined ? { errno, code, syscall } : { errno, syscall, port, address, code });
}

function portFrom(given) {
  const port = typeof given === "string" && given.trim() !== "" ? +given : given;
  if (typeof port !== "number" || port !== port >>> 0 || port > 65535 || port === 0) throw $$coded("RangeError", "ERR_SOCKET_BAD_PORT", `Port should be > 0 and < 65536. Received ${$$inspected(given)}`);
  return port;
}

function bytesOf(it) {
  return typeof it === "string" ? Buffer.from(it) : ArrayBuffer.isView(it) ? Buffer.from(it.buffer, it.byteOffset, it.byteLength) : undefined;
}

function partOf(it, offset, length) {
  const all = bytesOf(it), from = offset >>> 0, count = length >>> 0;
  if (!all) throw errors.ERR_INVALID_ARG_TYPE("buffer", BYTES, it);
  if (from > all.length) throw outside("offset");
  if (from + count > all.length) throw outside("length");
  return all.subarray(from, from + count);
}

export class Socket extends EventEmitter {
  #fd = -1;
  #options;
  #reading;
  #queue;
  #isHeld = true;
  #isClosed = false;
  #isBegun = false;
  #isJoining = false;
  #isJoined = false;

  constructor(type, listener) {
    super();
    const options = typeof type === "object" && type !== null ? type : { type }, { signal } = options;
    $$check(!options.receiveBlockList && !options.sendBlockList);
    for (const name of ["recvBufferSize", "sendBufferSize"]) if (options[name] !== undefined) errors.expectInteger(options[name], "options." + name, 0, 4294967295);
    if (options.lookup !== undefined) errors.expectFunction(options.lookup, "lookup");
    if (options.type !== "udp4" && options.type !== "udp6") throw $$coded("TypeError", "ERR_SOCKET_BAD_TYPE", "Bad socket type specified. Valid types are: udp4, udp6");
    this.#options = { ...options };
    this.type = options.type;
    if (typeof listener === "function") this.on("message", listener);
    if (signal === undefined) return;
    if (typeof signal !== "object" || signal === null || !("aborted" in signal)) throw errors.ERR_INVALID_ARG_TYPE("options.signal", "of type AbortSignal", signal);
    const stop = () => this.#isClosed || this.close();
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true }), this.once("close", () => signal.removeEventListener("abort", stop));
  }

  #find(name, done) {
    const is4 = this.type === "udp4";
    (this.#options.lookup ?? lookup)(name || (is4 ? "127.0.0.1" : "::1"), is4 ? 4 : 6, done);
  }

  #whenBound(run) {
    if (this.#fd >= 0) return run();
    if (!this.#isBegun) this.bind({ port: 0, exclusive: true });
    if (this.#queue) return this.#queue.push(run);
    const drop = () => ((this.#queue = undefined), this.off("listening", go)), go = () => {
      const all = this.#queue;
      this.off(errorMonitor, drop);
      this.#queue = undefined;
      for (const it of all) it();
    };
    this.#queue = [run];
    this.once(errorMonitor, drop).once("listening", go);
  }

  #complain(errno, errqueue) {
    if (this.#isJoined || !errqueue) this.emit("error", Object.assign(new Error("recvmsg " + getSystemErrorName(errno)), { code: getSystemErrorName(errno), syscall: "recvmsg", errno, errqueue }));
  }

  #listen() {
    this.#reading = raw.watch(this.#fd, false, () => {
      this.#listen();
      for (let errno; !this.#isClosed && (errno = grams.complaint(this.#fd)) < 0; ) this.#complain(errno, true);
      for (let reads = 0; reads < 32 && !this.#isClosed; reads++) {
        const got = grams.receive(this.#fd);
        if (typeof got === "number") return got === AGAIN || this.#complain(got, false);
        this.emit("message", got[0], { port: got[1], address: got[2], size: got[0].length, family: got[3] });
      }
    });
    this.#reading.isWaitedFor = this.#isHeld;
  }

  bind(port, address) {
    if (this.#isClosed) throw notRunning();
    if (this.#isBegun) throw $$coded("Error", "ERR_SOCKET_ALREADY_BOUND", "Socket is already bound");
    const done = arguments[arguments.length - 1], { reuseAddr, reusePort, ipv6Only, recvBufferSize, sendBufferSize } = this.#options;
    this.#isBegun = true;
    if (typeof done === "function") {
      const drop = () => this.off("error", drop).off("listening", go), go = () => (drop(), done.call(this));
      this.on("error", drop).on("listening", go);
    }
    if (typeof port === "object" && port !== null) $$check(port.fd === undefined && port.recvStart === undefined), ({ port, address } = port);
    if (typeof port === "function") port = 0;
    if (typeof address === "function" || !address) address = this.type === "udp4" ? "0.0.0.0" : "::";
    this.#find(address, (e, ip) => {
      if (this.#isClosed) return;
      const fd = e ? -1 : grams.bound(ip, +port || 0, !!reuseAddr, !!reusePort, !!ipv6Only);
      if (fd < 0) return (this.#isBegun = false), this.emit("error", e ?? failure(fd, "bind", ip, port));
      this.#fd = fd;
      if (recvBufferSize) this.setRecvBufferSize(recvBufferSize);
      if (sendBufferSize) this.setSendBufferSize(sendBufferSize);
      this.#listen();
      this.emit("listening");
    });
    return this;
  }

  connect(port, address, done) {
    port = portFrom(port);
    if (typeof address === "function") [address, done] = ["", address];
    errors.expectString((address ??= ""), "address");
    if (this.#isJoining || this.#isJoined) throw isJoined();
    $$check(!this.#isClosed);
    this.#isJoining = true;
    this.#whenBound(() => {
      if (done) this.once("connect", done);
      this.#find(address, (e, ip) => {
        if (this.#isClosed) return;
        e ??= grams.join(this.#fd, ip, port) < 0 ? new Error("Failed to connect socket") : null;
        [this.#isJoining, this.#isJoined] = [false, !e];
        process.nextTick(() => (!e ? this.emit("connect") : done ? (this.off("connect", done), done(e)) : this.emit("error", e)));
      });
    });
  }

  disconnect() {
    if (!this.#isJoined) throw notJoined();
    grams.join(this.#fd, "", 0);
    this.#isJoined = false;
  }

  sendto(buffer, offset, length, port, address, done) {
    errors.expectNumber(offset, "offset"), errors.expectNumber(length, "length"), errors.expectNumber(port, "port"), errors.expectString(address, "address");
    this.send(buffer, offset, length, port, address, done);
  }

  send(buffer, offset, length, port, address, done) {
    const joined = this.#isJoined;
    if (joined) {
      if (typeof length !== "number") done = offset;
      else if (((buffer = partOf(buffer, offset, length)), typeof port === "function")) [port, done] = [null, port];
      if (port || address) throw isJoined();
    } else if (address || (port && typeof port !== "function")) buffer = partOf(buffer, offset, length);
    else [port, address, done] = [offset, length, port];
    const parts = Array.isArray(buffer) ? buffer.map(bytesOf) : [bytesOf(buffer)];
    if (parts.includes(undefined)) throw errors.ERR_INVALID_ARG_TYPE(Array.isArray(buffer) ? "buffer list arguments" : "buffer", BYTES, buffer);
    if (!joined) port = portFrom(port);
    if (typeof done !== "function") done = undefined;
    if (typeof address === "function") [address, done] = [undefined, address];
    else if (address != null) errors.expectString(address, "address");
    if (this.#isClosed) throw notRunning();
    const put = (e, ip) => {
      if (e) return process.nextTick(done ?? (() => this.emit("error", e)), e);
      if (this.#isClosed) return;
      const count = grams.send(this.#fd, Buffer.concat(parts), ip, port ?? 0);
      if (count === AGAIN) return raw.watch(this.#fd, true, () => put(null, ip));
      if (done) count < 0 ? process.nextTick(done, failure(count, "send", address, port)) : process.nextTick(done, null, count);
    };
    this.#whenBound(() => (joined ? put(null, "") : this.#find(address, put)));
  }

  close(done) {
    if (typeof done === "function") this.on("close", done);
    if (this.#queue) return this.#queue.push(() => this.close()), this;
    if (this.#isClosed) throw notRunning();
    this.#reading?.stop();
    if (this.#fd >= 0) raw.close(this.#fd);
    [this.#fd, this.#isClosed] = [-1, true];
    process.nextTick(() => this.emit("close"));
    return this;
  }

  async [Symbol.asyncDispose]() {
    if (!this.#isClosed) await new Promise(go => this.close(go));
  }

  address() {
    if (this.#isClosed) throw notRunning();
    if (this.#fd < 0) throw failure(BAD, "getsockname");
    const [address, family, port] = raw.address(this.#fd, false);
    return { address, family, port };
  }

  remoteAddress() {
    if (this.#fd < 0) throw notRunning();
    if (!this.#isJoined) throw notJoined();
    const [address, family, port] = raw.address(this.#fd, true);
    return { address, family, port };
  }

  #set(call, run) {
    const result = this.#fd < 0 ? BAD : run(this.#fd);
    if (result < 0) throw failure(result, call);
  }

  #setHops(call, ttl, four, six) {
    errors.expectNumber(ttl, "ttl");
    this.#set(call, fd => (ttl >= 1 && ttl < 256 ? grams.optionOfEither(fd, four, six, ttl | 0) : -22));
    return ttl;
  }

  setBroadcast(yes) {
    this.#set("setBroadcast", fd => raw.option(fd, 1, 6, yes ? 1 : 0));
    return yes;
  }

  setTTL(ttl) {
    return this.#setHops("setTTL", ttl, 2, 16);
  }

  setMulticastTTL(ttl) {
    return this.#setHops("setMulticastTTL", ttl, 33, 18);
  }

  setMulticastLoopback(yes) {
    this.#set("setMulticastLoopback", fd => grams.optionOfEither(fd, 34, 19, yes ? 1 : 0));
    return yes;
  }

  setMulticastInterface(address) {
    if (this.#fd < 0) throw notRunning();
    errors.expectString(address, "interfaceAddress");
    this.#set("setMulticastInterface", fd => grams.sendThrough(fd, address));
  }

  #enter(joins, group, through, source) {
    const errno = grams.membership(this.#fd, `${group}`, source ?? "", `${through ?? ""}`, joins);
    if (errno === 0) return true;
    const code = getSystemErrorName(errno);
    throw Object.assign(new Error(`${code}: ${getSystemErrorMessage(errno)}, setsockopt`), { code, syscall: "setsockopt", errno });
  }

  #enterAll(joins, group, through) {
    if (this.#fd < 0) throw notRunning();
    if (!group) throw errors.ERR_MISSING_ARGS('"multicastAddress" argument');
    return this.#enter(joins, group, through);
  }

  #enterFor(joins, source, group, through) {
    if (this.#fd < 0) throw notRunning();
    errors.expectString(source, "sourceAddress"), errors.expectString(group, "groupAddress");
    return this.#enter(joins, group, through, source);
  }

  addMembership(group, through) {
    return this.#enterAll(true, group, through);
  }

  dropMembership(group, through) {
    return this.#enterAll(false, group, through);
  }

  addSourceSpecificMembership(source, group, through) {
    return this.#enterFor(true, source, group, through);
  }

  dropSourceSpecificMembership(source, group, through) {
    return this.#enterFor(false, source, group, through);
  }

  #hold(isHeld) {
    this.#isHeld = isHeld;
    if (this.#reading) this.#reading.isWaitedFor = isHeld;
    return this;
  }

  ref() {
    return this.#hold(true);
  }

  unref() {
    return this.#hold(false);
  }

  #size(isForReceiving, size) {
    if (size >>> 0 !== size) throw $$coded("TypeError", "ERR_SOCKET_BAD_BUFFER_SIZE", "Buffer size must be a positive integer");
    const errno = this.#fd < 0 ? BAD : size === 0 ? grams.bufferSize(this.#fd, isForReceiving) : raw.option(this.#fd, 1, isForReceiving ? 8 : 7, size | 0);
    if (errno >= 0) return errno;
    const info = { errno, code: getSystemErrorName(errno), message: getSystemErrorMessage(errno), syscall: isForReceiving ? "uv_recv_buffer_size" : "uv_send_buffer_size" };
    throw Object.assign($$coded("Error", "ERR_SOCKET_BUFFER_SIZE", `Could not get or set buffer size: ${info.syscall} returned ${info.code} (${info.message})`), { name: "SystemError", info, errno, syscall: info.syscall });
  }

  setRecvBufferSize(size) {
    this.#size(true, size);
  }

  setSendBufferSize(size) {
    this.#size(false, size);
  }

  getRecvBufferSize() {
    return this.#size(true, 0);
  }

  getSendBufferSize() {
    return this.#size(false, 0);
  }

  getSendQueueSize() {
    $$check(!this.#isClosed);
    return 0;
  }

  getSendQueueCount() {
    return this.getSendQueueSize();
  }

  [Symbol.for("nodejs.util.inspect.custom")]() {
    $$check(false);
  }
}

export function createSocket(type, listener) {
  return new Socket(type, listener);
}

$$old(Socket, false);
