"use dough";
// Bun.udpSocket, and what node:dgram needs besides
import { imagination } from "../../../bun/net/imagined.ts";
import { Broadcast, rehearse } from "../rehearsal/shows.ts";
import type { Errno } from "dough";
import { Descriptor, EMPTY, errorOf, load16, load32, sys } from "dough";
import { lookUpNow, NOT_FOUND, TRY_AGAIN } from "../../../bun/dns/at-once.ts";
import { Address, Family, isWellFormed, literalAddress } from "../../../bun/net/address.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { Binding, DatagramSocket, Receiver, unfitForDatagrams } from "../../../bun/net/datagram.ts";
import { isSame } from "../../../bun/simd/scan.ts";
import { claim, isLeftOver, KeepAlive } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { ELEMENT_NAMES } from "../../builtins/typed-array.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { privateName } from "../diagnostics.ts";
import { checkpoint } from "../loop.ts";
import { succeeded } from "../processes.ts";
import { errorOfSystem, expose, integer } from "../system.ts";
import { wrongProperty } from "../validators.ts";
import { lookUpError } from "./fetch-call.ts";
import { describeAddress } from "./serve.ts";
import { binaryValue } from "./server-websocket.ts";
import { copyOf, Handler, isBinary, Native, newError, option, refuse, resolved, systemError, withBytes } from "./shared.ts";
import { adopt } from "./sockets.ts";
import { eachGlobal, former } from "../renewal.ts";

const NOWHERE = new Uint8Array(0);
const INVALID = -22;
let shape = E.NO_SHAPE;
let flagsShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(shape, (shape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(flagsShape, (flagsShape = it)), () => E.NO_SHAPE);

function truthy(o: JSObject, name: Atom): JS {
  const v = option(o, name);
  return v == null || v === "" ? undefined : v;
}

function portFrom(v: JS, name: string, least: u8): u16 {
  const n = E.toNumber(v);
  return Number.isInteger(n) && n >= least && n <= 65535
    ? n & 0xffff
    : refuse(`Expected "${name}" to be an integer between ${least} and 65535`);
}

function int32From(v: JS, name: string): i32 {
  return integer(v, name, -2147483648, 2147483647) | 0;
}

function peersAt(host: string, port: u16): Address[] {
  if (!isWellFormed(host)) throw lookUpError(realm.errorProto, host, NOT_FOUND);
  const found = lookUpNow(host, port);
  if (typeof found !== "number") return found;
  const e = lookUpError(realm.errorProto, host, found === TRY_AGAIN ? found : NOT_FOUND, "connect");
  e.create("name", "DNSException");
  throw e;
}

/** The numbers that `getaddrinfo()` has for its errors are taken for those of the system. */
function boundTo(host: string, port: u16, flags: u32, ear: Ear): DatagramSocket | Errno {
  const found = lookUpNow(host, port);
  return typeof found !== "number" ? bound(found[0], (flags | Binding.HearsOfErrors) >>> 0, ear) : found === NOT_FOUND ? -2 : found === TRY_AGAIN ? -3 : -5;
}

function closed(): never {
  throw newError("Socket is closed");
}

class Options {
  hostname = "0.0.0.0";
  port: u16 = 0;
  flags: i32 = 0;
  fd: i32 = -1;
  isShared = false;
  binaryType = "nodebuffer";
  private elements: int = -1;
  peer = "";
  peerPort: u16 = 0;

  constructor(from: JS, socket: UdpObject) {
    if (!(from instanceof JSObject)) refuse("Bun.udpSocket() expects an options object");
    const port = truthy(from, "port");
    if (port !== undefined) this.port = portFrom(port, "port", 0);
    const flags = truthy(from, "flags");
    if (flags !== undefined) this.flags = typeof flags === "number" ? int32From(flags, "flags") : wrongProperty("flags", "number", flags);
    const fd = option(from, "fd");
    if (fd != null && typeof fd !== "number") wrongProperty("fd", "number", fd);
    if (fd != null && (this.fd = int32From(fd, "fd")) < 0) refuse('Expected "fd" to be a non-negative integer');
    const hostname = truthy(from, "hostname");
    if (hostname !== undefined) this.hostname = typeof hostname === "string" ? hostname : refuse('Expected "hostname" to be a string');
    this.isShared = E.toBoolean(from.getProp(privateName("sharedFd")));
    const handlers = truthy(from, "socket");
    if (handlers !== undefined) this.readHandlers(from, handlers, socket);
    const connect = truthy(from, "connect");
    if (connect === undefined) return;
    if (!(connect instanceof JSObject)) refuse('Expected "connect" to be an object');
    const peer = truthy(connect, "hostname");
    if (typeof peer !== "string") refuse('Expected "connect.hostname" to be a string');
    this.peerPort = portFrom(truthy(connect, "port") ?? refuse('Expected "connect.port" to be an integer'), "connect.port", 1);
    this.peer = peer;
  }

  wrap(payload: Uint8Array): JS {
    if (this.elements < 0) return binaryValue(payload, this.binaryType);
    const kind = this.elements as E.Elem,
      bytes = payload.length & (0 - E.sizeOfElem(kind));
    return E.newView(kind, realm.typedShapes[kind], E.blockOf(copyOf(payload)), realm, 0, bytes);
  }

  private readHandlers(from: JSObject, handlers: JS, socket: UdpObject): void {
    if (!(handlers instanceof JSObject)) refuse('Expected "socket" to be an object');
    const type = truthy(from, "binaryType");
    if (type !== undefined && typeof type !== "string") refuse('Expected "socket.binaryType" to be a string');
    const name = lowered(type ?? "buffer");
    this.elements = ELEMENT_NAMES.findIndex(of => of.toLowerCase() + "array" === name);
    if (this.elements < 0 && !["buffer", "nodebuffer", "arraybuffer"].includes(name)) {
      refuse(`Expected "socket.binaryType" to be 'arraybuffer', 'uint8array', or 'buffer'`);
    }
    this.binaryType = name === "buffer" ? "nodebuffer" : name;
    const handler = (name: Atom): Handler | null => {
      const f = truthy(handlers, name);
      return f === undefined ? null : E.isCallable(f) ? new Handler(f) : refuse(`Expected "socket.${name}" to be a function`);
    };
    socket.onData = handler("data") ?? socket.onData;
    socket.onDrain = handler("drain") ?? socket.onDrain;
    socket.onError = handler("error") ?? socket.onError;
  }
}

class Ear extends Receiver {
  private readonly lastSender = new Uint8Array(28);
  private lastName = "";

  constructor(private readonly owner: UdpObject) {
    super();
  }

  private nameOf(sender: Uint8Array, is6: boolean): string {
    const size = is6 ? 28 : 8;
    if (this.lastName !== "" && isSame(sender.subarray(4, size), this.lastSender.subarray(4, size)) && sender[0] === this.lastSender[0])
      return this.lastName;
    this.lastSender.set(sender);
    const zone = is6 ? load32(sender, 24) : 0;
    return (this.lastName = new Address(sender.slice()).ip + (zone === 0 ? "" : zone === 1 ? "%lo" : "%" + zone));
  }

  received(payload: Uint8Array, sender: Uint8Array): void {
    const { owner } = this;
    const port = sender[2] * 256 + sender[3];
    if (owner.onData === null || port === 0) return;
    const is6 = load16(sender, 0) === Family.V6;
    const flags = new E.PlainObject(flagsShape, 2);
    flags.slots[0] = false;
    flags.slots[1] = is6;
    const data = E.attempt<JS>(
      () => owner.options!.wrap(payload),
      thrown => owner.report(thrown),
    );
    if (data !== undefined)
      owner.onData?.callWith(owner, [owner, data, port, this.nameOf(sender, is6), flags], thrown => owner.report(thrown));
    checkpoint();
  }

  drained(): void {
    const { owner } = this;
    owner.onDrain?.call(owner, owner, undefined, undefined, 1, thrown => owner.report(thrown));
    checkpoint();
  }

  failed(error: int, isAboutWhatWasSent: boolean): void {
    const e = systemError(error, "recv", "");
    if (isAboutWhatWasSent) e.append("errqueue", true, P.All);
    this.owner.report(e);
    checkpoint();
  }
}

class UdpObject extends Loose {
  socket: DatagramSocket | null = null;
  options: Options | null = null;
  onData: Handler | null = null;
  onDrain: Handler | null = null;
  onError: Handler | null = null;
  isConnected = false;
  readonly keep = new KeepAlive();
  private claim: Possession | null = null;
  private readonly cached = new Map<string, JS>();
  private lastHost: JS = undefined;
  private lastAddress: Address | null = null;

  report(thrown: JS): JS {
    if (this.onError === null) E.host.report(thrown);
    else this.onError.call(this, thrown, undefined, undefined, 1, again => void E.host.report(again));
    return undefined;
  }

  once(name: string, get: () => JS): JS {
    if (!this.cached.has(name)) this.cached.set(name, get());
    return this.cached.get(name);
  }

  open(how: Options): void {
    this.options = how;
    if (how.fd < 0 && !isWellFormed(how.hostname)) throw lookUpError(realm.errorProto, how.hostname, NOT_FOUND);
    const peers = how.peer === "" ? [] : peersAt(how.peer, how.peerPort);
    const ear = new Ear(this);
    const made = how.fd >= 0 ? adopting(how.fd, ear) : boundTo(how.hostname, how.port, how.flags >>> 0, ear);
    if (typeof made === "number") {
      if (made === -17 && how.fd >= 0) throw systemError(made, "open", "");
      const call = how.fd >= 0 ? "open" : "bind",
        code = errorOf(made, call, "").code;
      const message = call + " " + code + (how.fd >= 0 ? "" : " " + how.hostname);
      const e = errorOfSystem(realm.errorProto, message, code, "", call, "", how.fd >= 0 ? made : 0 - made);
      if (how.fd < 0) e.create("address", how.hostname);
      throw e;
    }
    made.isShared = how.isShared;
    const result = peers.length === 0 ? 0 : made.connect(peers);
    if (result < 0) made.close();
    succeeded(result, "connect", "");
    this.isConnected = peers.length > 0;
    this.socket = made;
    if (this.onDrain !== null) made.askForRoom();
    live.set(this.number, made);
    this.keep.set(true);
    this.claim = claim(() => this.close());
  }

  get number(): i32 {
    return this.socket?.descriptor()?.number ?? -1;
  }

  close(): void {
    live.set(this.number, null).delete(this.number);
    this.socket?.close();
    this.socket = null;
    this.keep.set(false);
    this.claim?.delist();
  }

  connect(host: string, port: i32): void {
    if (this.isConnected) throw newError("Socket is already connected");
    const socket = this.socket ?? closed();
    if (socket.connect(peersAt(host, port === (port & 0xffff) ? port & 0xffff : 0)) < 0) throw newError("Failed to connect socket");
    this.isConnected = true;
    this.cached.delete("address");
    this.cached.delete("remoteAddress");
  }

  disconnect(): void {
    if (!this.isConnected) throw newError("Socket is not connected");
    if ((this.socket ?? closed()).disconnect() < 0) throw newError("Failed to disconnect socket");
    this.isConnected = false;
  }

  /** It is only good until the next one. */
  private destination(port: JS, host: JS): Address {
    const number = portFrom(port, "port", 1);
    if (host !== this.lastHost || typeof host !== "string") this.lastAddress = literalAddress(E.toStr(host), 0);
    this.lastHost = host;
    const address = this.lastAddress ?? refuse("Invalid address");
    address.bytes[2] = number >> 8;
    address.bytes[3] = number;
    return address;
  }

  send(args: Args): boolean {
    if (this.socket === null) closed();
    if (this.isConnected && (args.at(1) !== undefined || args.at(2) !== undefined))
      refuse("Cannot specify destination on connected socket");
    const to = this.isConnected ? null : this.destination(args.at(1), args.at(2));
    const data = args.at(0);
    if (!isPayload(data)) refuse("Expected ArrayBufferView or string as first argument");
    const payload = data instanceof E.StringObject ? E.toStr(data) : data;
    const socket = this.socket ?? closed();
    return (
      succeeded(
        withBytes(payload, bytes => socket.send(bytes, to === null ? NOWHERE : to.bytes)),
        "send",
        "",
      ) > 0
    );
  }

  sendMany(packets: JS): int {
    if (this.socket === null) closed();
    if (!(packets instanceof E.JSArray)) refuse("Expected first argument to be a array for 'sendMany'.");
    const each = this.isConnected ? 1 : 3,
      length = packets.length;
    if (length % each !== 0) refuse("Expected 3 arguments for each packet");
    if (length > 16777216) E.throwRange("Out of memory");
    const payloads: JS[] = [],
      addresses: Address[] = [];
    for (let i = 0; i < length; i += each) {
      const data = packets.get(i as E.Index, packets);
      if (!isPayload(data)) refuse("Expected ArrayBufferView or string as payload");
      payloads.push(data instanceof E.StringObject ? E.toStr(data) : data);
      if (each === 3)
        addresses.push(
          new Address(this.destination(packets.get((i + 1) as E.Index, packets), packets.get((i + 2) as E.Index, packets)).bytes.slice()),
        );
      if (packets.length !== length) refuse("Mismatch between array length property and number of items");
    }
    const sent = (this.socket ?? closed()).sendMany(payloads.length, (i, add) =>
      withBytes(payloads[i], bytes => add(bytes, each === 1 ? NOWHERE : addresses[i].bytes)),
    );
    return succeeded(sent, "send", "");
  }

  /** `prepare` looks at the arguments, which may close it. */
  change<T>(prepare: () => T, act: (socket: DatagramSocket, given: T) => int): int {
    if (this.socket === null) succeeded(-9, "setsockopt", "");
    const given = prepare();
    return succeeded(act(this.socket ?? closed(), given), "setsockopt", "");
  }

  setMembership(group: JS, source: JS | Empty, through: JS, joins: boolean): boolean {
    if (this.socket === null) succeeded(-9, "setsockopt", "");
    const needed = (v: JS): Address => literalAddress(E.toStr(v), 0) ?? (succeeded(INVALID, "setsockopt", ""), closed());
    const from = source === EMPTY ? null : needed(source as JS);
    const to = needed(group);
    if (from !== null && from.family !== to.family) refuse("Family mismatch between source and group addresses");
    const by = through === undefined ? null : literalAddress(E.toStr(through), 0);
    if (by !== null && by.family !== to.family) {
      refuse(
        from === null ? "Family mismatch between address and interface" : "Family mismatch among source, group and interface addresses",
      );
    }
    succeeded((this.socket ?? closed()).setMembership(to, from, by, joins), "setsockopt", "");
    return true;
  }
}

function isPayload(v: JS): boolean {
  return typeof v === "string" || isBinary(v) || v instanceof E.StringObject;
}

/** Descriptors that scripts know by their numbers, and may bind, hand on or close */
const spare = new Set<i32>();
const live = new Map<i32, DatagramSocket | null>();

function bound(address: Address, how: u32, ear: Ear): DatagramSocket | Errno {
  if (!imagination.isOn) return DatagramSocket.bound(address, how, ear);
  const made = DatagramSocket.pretending(address, ear);
  if (typeof made !== "number" && imagination.invites) rehearse(new Broadcast(made));
  return made;
}

function adopting(number: i32, ear: Ear): DatagramSocket | int {
  const fd = adopt(number);
  if (typeof fd === "number") return fd;
  const why = unfitForDatagrams(fd);
  if (why !== 0) return (fd.release(), why);
  spare.delete(number);
  sys.setOption(fd, 1, 2, 1);
  return DatagramSocket.adopting(fd, ear);
}

function borrowing(number: i32, use: (fd: Descriptor) => int): int {
  const socket = live.get(number);
  if (socket != null) return socket.with(use);
  const fd = Descriptor.adopt(number);
  if (typeof fd === "number") return -9;
  const result = use(fd);
  fd.release();
  return result;
}

function exposeDescriptors(to: JSObject): void {
  const ifSpare = (args: Args, call: string, use: (fd: Descriptor) => int): undefined => {
    const number = E.toInt32(args.at(0));
    if (!spare.has(number)) succeeded(-9, "open", "");
    return void succeeded(borrowing(number, use), call, "");
  };
  expose(to, "dgramIsFdAdopted", 1, (self, args) => Descriptor.isOwned(E.toInt32(args.at(0))));
  expose(to, "dgramNewSocketFd", 2, (self, args) => {
    const fd = sys.socket(E.toBoolean(args.at(0)) ? Family.V6 : Family.V4, E.toBoolean(args.at(1)) ? 0o4001 : 0o4002);
    const number = typeof fd === "number" ? succeeded(fd, "open", "") | 0 : fd.release();
    spare.add(number);
    return number;
  });
  expose(to, "dgramAdoptFd", 1, (self, args) => {
    const number = E.toInt32(args.at(0));
    if (number < 0) succeeded(-9, "open", "");
    borrowing(number, fd => sys.setOption(fd, 1, 2, 1));
    return live.has(number) ? undefined : void spare.add(number);
  });
  expose(to, "dgramBindFd", 4, (self, args) => {
    const address = Address.parse(E.toStr(args.at(1)), E.toInt32(args.at(2)) & 0xffff),
      flags = E.toInt32(args.at(3));
    return ifSpare(args, "bind", fd => {
      if (address === null) return INVALID;
      if ((flags & 1) !== 0 && address.family === Family.V6) sys.setOption(fd, 41, 26, 1);
      if ((flags & 4) !== 0) sys.setOption(fd, 1, 2, 1);
      return sys.bind(fd, address.bytes);
    });
  });
  expose(to, "dgramListenFd", 1, (self, args) => ifSpare(args, "listen", fd => sys.listen(fd, 511)));
  expose(to, "dgramGetSockNameFd", 1, (self, args) => {
    const number = E.toInt32(args.at(0));
    let found: Address | null = null;
    const ask = (fd: Descriptor): int => ((found = Address.local(fd)) === null ? INVALID : 0);
    succeeded(spare.has(number) || live.has(number) ? borrowing(number, ask) : -9, "open", "");
    return describeAddress(found);
  });
  expose(to, "kindOfSocket", 1, (self, args) => {
    const type = new Uint8Array(4);
    let family = 0;
    borrowing(E.toInt32(args.at(0)), fd => ((family = Address.local(fd)?.family ?? 0), sys.getOption(fd, 1, 3, type)));
    if (family === Family.V4 || family === Family.V6) return type[0] === 2 ? "UDP" : type[0] === 1 ? "TCP" : "UNKNOWN";
    return family === Family.Unix && type[0] === 1 ? "PIPE" : "UNKNOWN";
  });
  expose(to, "dgramCloseFd", 1, (self, args) => {
    const number = E.toInt32(args.at(0));
    const fd = spare.delete(number) ? Descriptor.adopt(number) : -9;
    return typeof fd === "number" ? undefined : void fd[Symbol.dispose]();
  });
}

export function defineDatagrams(n: JSObject): void {
  const c = new Native<UdpObject>("UDPSocket", v => (v instanceof UdpObject ? v : null));
  c.method("addMembership", 2, (s, args) => s.setMembership(args.at(0), EMPTY, args.at(1), true));
  c.getter("address", s => s.once("address", () => describeAddress(s.socket?.local ?? null) ?? undefined));
  c.method("addSourceSpecificMembership", 3, (s, args) => s.setMembership(args.at(1), args.at(0), args.at(2), true));
  c.getter("binaryType", s => s.once("binaryType", () => (s.options!.binaryType === "nodebuffer" ? "buffer" : s.options!.binaryType)));
  c.method("close", 0, s => void s.close());
  c.getter("closed", s => s.socket === null);
  c.method("dropMembership", 2, (s, args) => s.setMembership(args.at(0), EMPTY, args.at(1), false));
  c.method("dropSourceSpecificMembership", 3, (s, args) => s.setMembership(args.at(1), args.at(0), args.at(2), false));
  c.getter("fd", s => s.number);
  c.getter("hostname", s => s.once("hostname", () => s.options!.hostname));
  c.getter("port", s => s.once("port", () => s.socket?.local?.port));
  c.method("ref", 0, s => void s.keep.set(s.socket !== null));
  c.method("reload", 1, (s, args) => void (s.options = new Options(args.at(0), s)));
  c.getter("remoteAddress", s =>
    s.once("remoteAddress", () => (s.isConnected ? describeAddress(s.socket?.remote ?? null) : null) ?? undefined),
  );
  c.method("send", 3, (s, args) => s.send(args));
  c.method("sendMany", 3, (s, args) => s.sendMany(args.at(0)));
  c.method(
    "setBroadcast",
    1,
    (s, args) => (
      s.change(
        () => E.toBoolean(args.at(0)),
        (socket, yes) => socket.setBroadcast(yes),
      ),
      args.at(0)
    ),
  );
  c.method("setMulticastInterface", 1, (s, args) => {
    return (
      s.change(
        () => literalAddress(E.toStr(args.at(0)), 0),
        (socket, to) => (to === null ? 1 : socket.setInterface(to)),
      ) === 0
    );
  });
  c.method(
    "setMulticastLoopback",
    1,
    (s, args) => (
      s.change(
        () => E.toBoolean(args.at(0)),
        (socket, yes) => socket.setLoopback(yes),
      ),
      args.at(0)
    ),
  );
  c.method("setMulticastTTL", 1, (s, args) =>
    s.change(
      () => E.toInt32(args.at(0)),
      (socket, most) => socket.setHops(most, true) || most,
    ),
  );
  c.method("setTTL", 1, (s, args) =>
    s.change(
      () => E.toInt32(args.at(0)),
      (socket, most) => socket.setHops(most, false) || most,
    ),
  );
  c.method("unref", 0, s => void s.keep.set(false));
  c.disposesLike("close");
  shape = c.seal();
  flagsShape = realm.objectShape.with("truncated", P.All).with("ipv6", P.All);
  expose(n, "udpSocket", 1, (self, args) => {
    if (isLeftOver()) return E.newPromise();
    const made = new UdpObject(shape);
    made.open(new Options(args.at(0), made));
    return resolved(made);
  });
  const natives = E.newObject();
  const own = (args: Args): UdpObject => {
    const v = args.at(0);
    return v instanceof UdpObject ? v : refuse("Expected a UDPSocket");
  };
  expose(natives, "connect", 3, (self, args) => void own(args).connect(E.toStr(args.at(1)), E.toInt32(args.at(2))));
  expose(natives, "disconnect", 1, (self, args) => void own(args).disconnect());
  expose(natives, "getFd", 1, (self, args) => own(args).number);
  expose(natives, "bufferSize", 3, (self, args) => {
    return own(args).change(
      () => E.toInt32(args.at(1)),
      (socket, size) => socket.bufferSize(size, E.toBoolean(args.at(2))),
    );
  });
  exposeDescriptors(natives);
  n.append("datagrams", natives, P.All);
}
