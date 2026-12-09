"use dough";
import { load16, u64 } from "dough";
import { big32, isEqual, putBig32 } from "../../../bun/crypto/bytes.ts";
import type { Bytes } from "../../../bun/crypto/reader.ts";
import { Writer } from "../../../bun/crypto/writer.ts";
import { Address, Family } from "../../../bun/net/address.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { Binding, DatagramSocket, Receiver } from "../../../bun/net/datagram.ts";
import { drive, Driver, KeepAlive } from "../../../bun/net/poller.ts";
import { Connection, Ticket } from "../../../bun/quic/connection.ts";
import { Engine } from "../../../bun/quic/engine.ts";
import { Http3 } from "../../../bun/quic/http3.ts";
import { VERSIONS } from "../../../bun/quic/keys.ts";
import type { Version } from "../../../bun/quic/keys.ts";
import { Application, randomBytes, Settings } from "../../../bun/quic/link.ts";
import type { Path, Registry } from "../../../bun/quic/link.ts";
import { flush, Socket } from "../../../bun/quic/socket.ts";
import type { Security } from "../../../bun/quic/tls.ts";
import { Code } from "../../../bun/quic/wire.ts";
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isBinary, Native, typeErrorWith, utf8 } from "../net/shared.ts";
import { bytesOf, errorWithCode, invalidArgument } from "../system.ts";
import { Config } from "./security.ts";
import { SessionObject } from "./session.ts";
import { addressFrom, addressValue, amountIn, flagIn, Handle, isListed, objectIn, script, tell, textIn, valueIn } from "./shared.ts";
import { withGlobal } from "../renewal.ts";

const enum State {
  Bound,
  Receiving,
  Listening,
  Closing,
  Busy,
  MostPerHost = 6,
  MostInAll = 8,
}

const enum Figure {
  DestroyedAt = 1,
  BytesReceived,
  BytesSent,
  PacketsReceived,
  PacketsSent,
  ServerSessions,
  ClientSessions,
  Busy,
  Resets = 13,
  ResetsHeldBack,
  Blocked = 18,
}

const enum Point {
  BeforePoll,
  AfterPoll,
  AfterJobs,
}

/** A pass after the next poll carries out a close that a handler has asked for, once a peer on this loop has read what the handler has written. */
const enum FollowUp {
  None,
  Requested,
  AfterNextPoll,
}

/** How the sessions with certain options behave */
class Manner {
  readonly settings = new Settings();
  readonly isHttp: boolean;
  private readonly mostFields: int;
  private readonly mostBytes: int;
  private readonly offersConnect: boolean;
  private readonly offersDatagrams: boolean;

  constructor(
    isServer: boolean,
    config: Config,
    options: JS,
    private readonly origins: Bytes,
  ) {
    const isHttp = config.isHttp, { settings } = this, p = settings.parameters;
    if (isHttp === null) {
      const advice = "use a separate QuicEndpoint for each";
      throw typeErrorWith("ERR_INVALID_ARG_VALUE", "options.alpn cannot mix HTTP/3 and non-HTTP/3 protocols on one endpoint; " + advice);
    }
    this.isHttp = isHttp;
    settings.handshakeTimeout = amountIn(options, "handshakeTimeout", 4294967) ?? 10000;
    settings.keepAlive = amountIn(options, "keepAlive") ?? 0;
    const given = objectIn(options, "transportParams"), window = isServer ? 1048576 : 6291456;
    const four = addressFrom(valueIn(given, "preferredAddressIpv4")), six = addressFrom(valueIn(given, "preferredAddressIpv6"));
    if (isServer) settings.prefer(four, six);
    p.bidiLocal = amountIn(given, "initialMaxStreamDataBidiLocal") ?? window;
    p.bidiRemote = amountIn(given, "initialMaxStreamDataBidiRemote") ?? window;
    p.uni = amountIn(given, "initialMaxStreamDataUni") ?? window;
    p.data = amountIn(given, "initialMaxData") ?? (isServer ? 1572864 : 15728640);
    p.streamsBidi = amountIn(given, "initialMaxStreamsBidi") ?? 100;
    p.streamsUni = amountIn(given, "initialMaxStreamsUni") ?? (isServer ? 3 : 100);
    p.idle = 1000 * (amountIn(given, "maxIdleTimeout", 4294967) ?? 10);
    p.payload = amountIn(given, "maxUdpPayloadSize", 65527) || 65527;
    p.forbidsMigration = flagIn(given, "disableActiveMigration", false);
    p.datagram = amountIn(given, "maxDatagramFrameSize", 65535) ?? -1;
    p.ids = 8;
    const application = objectIn(options, "application");
    this.offersConnect = flagIn(application, "enableConnectProtocol", false);
    this.offersDatagrams = flagIn(application, "enableDatagrams", false);
    this.mostFields = amountIn(application, "maxHeaderPairs", 65535) ?? 0;
    this.mostBytes = amountIn(application, "maxHeaderLength") ?? 0;
  }

  newApplication(): Application {
    if (!this.isHttp) return new Application();
    const http = new Http3();
    [http.mostFields, http.mostBytes, http.offersConnect, http.offersDatagrams] = [this.mostFields, this.mostBytes, this.offersConnect, this.offersDatagrams];
    http.origins = this.origins;
    return http;
  }
}

/** It has been sent with a version that is not spoken here. */
class Probe {
  readonly id: Bytes = randomBytes(8);
  readonly until: number = performance.now() + 10000;
  constructor(
    readonly session: SessionObject,
    readonly version: u32,
    readonly least: u32,
  ) {}
}

class Motor extends Engine {
  constructor(readonly owner: EndpointObject) {
    super();
  }
  protected accept(version: Version, path: Path, first: Bytes): Connection {
    return this.owner.accept(version, path, first);
  }
  protected showAround(sender: Uint8Array): void {
    for (const each of driven.slice()) if (each !== this.owner) each.blocks(sender);
  }
  get isServer(): boolean {
    return this.owner.serves;
  }
  get isClosing(): boolean {
    return this.owner.state.is(State.Closing);
  }
  securityFor(name: string): Security {
    return this.owner.securityFor(name);
  }
}

class Ear extends Receiver {
  constructor(private readonly owner: EndpointObject) {
    super();
  }
  received(payload: Uint8Array, sender: Uint8Array): void {
    this.owner.received(payload.slice(), sender.subarray(0, load16(sender, 0) === Family.V4 ? 16 : 28));
  }
  paused(mayGoOn: boolean): void {
    this.owner.paused();
  }
  drained(): void {
    this.owner.drained();
  }
  failed(error: int, isAboutWhatWasSent: boolean): void {}
}

let isDriven = false;
let driven: EndpointObject[] = [];
withGlobal(() => void (driven = []));

/** Handlers do not run in the context of what has happened to run before. */
function apart<T>(body: () => T): T {
  const before = E.asyncContext.current;
  E.asyncContext.current = undefined;
  const result = body();
  E.asyncContext.current = before;
  return result;
}

class Passes extends Driver {
  beforePoll(): number {
    return apart(() => driven.slice().reduce<number>((least, each) => Math.min(least, each.pass(Point.BeforePoll)), Infinity));
  }

  afterPoll(): void {
    apart(() => driven.slice().forEach(each => void each.pass(Point.AfterPoll)));
  }

  afterJobs(): boolean {
    const due = driven.filter(each => each.isPending && !each.isBusy);
    apart(() => due.forEach(each => void each.pass(Point.AfterJobs)));
    return due.length > 0;
  }

  beforeExit(): void {
    script.isOver = true;
    this.afterJobs();
  }
}

function closedError(): JSObject {
  return errorWithCode(realm.errorProto, "ERR_QUIC_ENDPOINT_CLOSED", "Endpoint is closed");
}

function originsIn(tls: JS): Bytes {
  const given = valueIn(tls, "origins"), all = new Writer();
  for (const each of E.isArray(given) ? E.listFrom(given) : []) {
    const bytes = utf8(typeof each === "string" ? each : "");
    if (bytes.length > 0 && bytes.length < 65536) all.sized(2, bytes);
  }
  return all.from(0).slice();
}

export class EndpointObject extends Handle {
  isPending = false;
  verifiesClients = false;
  private isClosing = false;
  private isClosed = false;
  private owesClose = false;
  private socket: Socket | null = null;
  private local: Address | null = null;
  private wanted: Address = Address.parse("127.0.0.1", 0)!;
  private binding: u32 = 0;
  private sizes: u32[] = [];
  private readonly keep = new KeepAlive();
  private readonly motor: Motor;
  private manner: Manner | null = null;
  private config: Config | null = null;
  private security: Security | null = null;
  private readonly named = new Map<string, Security>();
  private options: JS = undefined;
  private nextPass: number = Infinity;
  private followUp: FollowUp = FollowUp.None;
  private readonly sessions = new Set<SessionObject>();
  private readonly newcomers: SessionObject[] = [];
  private probes: Probe[] = [];
  private blockList: JSObject | null = null;
  private listAllows = false;
  private defersEnds = false;
  /** Who has raised it first sends what is written meanwhile. */
  private depth: int = 0;
  private isReceiving = false;

  constructor(shape: E.Shape, options: JS) {
    super(shape, 24, 19);
    this.motor = new Motor(this);
    this.wanted = addressFrom(valueIn(options, "address")) ?? this.wanted;
    this.binding = (flagIn(options, "ipv6Only", false) ? Binding.Only6 : 0) | (flagIn(options, "reusePort", false) ? Binding.ReusesPort : 0);
    const size = (name: Atom): u32 => amountIn(options, name, 2147483647) ?? 0;
    this.sizes = [size("udpReceiveBufferSize"), size("udpSendBufferSize"), size("udpTTL")];
    this.blockList = objectIn(options, "blockList");
    this.listAllows = textIn(options, "blockListPolicy") === "allow";
    this.motor.sendsResets = valueIn(options, "disableStatelessReset") !== true;
    const atOnce = amountIn(options, "statelessResetBurst") ?? 0, rate = valueIn(options, "statelessResetRate");
    if (atOnce > 0) (this.motor.resetsAtOnce = atOnce), (this.motor.resetsPerSecond = typeof rate === "number" ? rate : 0);
  }

  get isBusy(): boolean {
    return this.depth > 0;
  }

  get serves(): boolean {
    return this.manner !== null;
  }

  // ── passes ──

  private enlist(): void {
    if (!driven.includes(this)) driven.unshift(this);
    if (!isDriven) drive(new Passes());
    isDriven = true;
  }

  private delist(): void {
    driven = driven.filter(each => each !== this);
  }

  private get patience(): number {
    if (this.isClosed) return this.owesClose ? 0 : Infinity;
    return Math.max(Math.min(this.motor.dueAt, this.nextPass) - performance.now(), 0);
  }

  /** What has arrived goes before the clock. */
  private get isTime(): boolean {
    return this.patience === 0 && (this.motor.dueAt === 0 || this.socket?.hasUnread !== true);
  }

  passAt(time: number): void {
    this.nextPass = Math.min(this.nextPass, time);
  }

  /** How long the next one can wait */
  pass(point: Point): number {
    if (this.isBusy) return 0;
    const isDue = point === Point.AfterPoll && this.followUp === FollowUp.AfterNextPoll;
    if (isDue) this.followUp = FollowUp.None;
    else if (point === Point.BeforePoll && this.followUp === FollowUp.Requested) this.followUp = FollowUp.AfterNextPoll;
    const runs = this.isClosed ? point !== Point.AfterJobs && this.owesClose : isDue || this.isPending || this.isTime;
    if (runs && this.isClosed) {
      this.tellClose(0, 0);
    } else if (runs) {
      this.defersEnds = point === Point.AfterJobs;
      this.process();
      this.defersEnds = false;
    }
    return runs || (this.followUp !== FollowUp.None && !this.isClosed) ? 0 : this.patience;
  }

  private eachSession(use: (session: SessionObject) => void): void {
    for (const session of [...this.sessions]) if (this.sessions.has(session)) use(session);
  }

  drive(): void {
    if (this.isClosed || this.motor.isProcessing) return;
    this.depth++;
    this.isPending = false;
    this.motor.process();
    this.send();
    this.depth--;
  }

  private send(): void {
    flush();
    for (const { socket } of driven) socket?.report();
  }

  schedule(): void {
    if (this.isClosed) return;
    if (this.depth === 0) this.drive();
    else if (this.followUp === FollowUp.None) this.followUp = FollowUp.Requested;
    this.isPending = true;
  }

  private process(): void {
    if (this.isClosed) return;
    if (this.depth === 0 && this.followUp === FollowUp.None) this.eachSession(s => void s.applyStashed());
    this.depth++;
    this.nextPass = Infinity;
    if (!this.defersEnds) this.eachSession(s => s.carryOutAborts());
    this.drive();
    if (this.serves) this.record(Figure.Resets, this.motor.resetsSent), this.record(Figure.ResetsHeldBack, this.motor.resetsHeldBack);
    while (this.newcomers.length > 0) tell("onSessionNew", this, this.newcomers.shift()!);
    this.eachSession(s => (s.deliver(this.defersEnds), s.finishDeferred()));
    this.sweepProbes();
    this.adjustKeep();
    if (this.isClosing && this.isEmpty) this.finishClose();
    this.depth--;
    if (this.isPending) this.drive();
  }

  private get isEmpty(): boolean {
    return this.sessions.size === 0 && this.motor.connections.length === 0;
  }

  private adjustKeep(): void {
    if (!this.isClosed && this.socket !== null) this.keep.set(this.state.is(State.Listening) || this.sessions.size > 0);
  }

  // ── datagrams ──

  blocks(sender: Uint8Array): boolean {
    if (this.blockList === null || isListed(this.blockList, new Address(sender.slice())) === this.listAllows) return false;
    this.count(Figure.Blocked);
    return true;
  }

  /** Who is closing discards new streams rather than announcing them. */
  private beginBatch(): void {
    let hasClosed = false;
    this.eachSession(s => void (hasClosed = s.applyStashed() || hasClosed));
    if (hasClosed) this.drive();
    this.isReceiving = true;
    this.depth++;
  }

  received(payload: Bytes, sender: Uint8Array): void {
    if (!this.isReceiving) this.beginBatch();
    const { socket } = this;
    if (payload.length === 0 || socket === null) return;
    this.count(Figure.PacketsReceived);
    this.count(Figure.BytesReceived, payload.length);
    if (this.blocks(sender) || this.answersProbe(payload)) return;
    const from = sender.slice();
    const engine = this.motor.receive(payload, socket, from, other => other instanceof Motor && !other.owner.blocks(from));
    if (engine instanceof Motor && engine !== this.motor) apart(() => engine.owner.process());
  }

  paused(): void {
    if (!this.isReceiving) return;
    this.isReceiving = false;
    apart(() => this.process());
    this.depth--;
  }

  drained(): void {
    this.socket?.drained();
    for (const each of driven) each.motor.wake();
  }

  // ── versions ──

  private probe(remote: Address, version: u32, least: u32): JS {
    const session = new SessionObject(this, false, false, null), probe = new Probe(session, version, least);
    const packet = new Uint8Array(1200);
    packet[0] = 0xc0;
    putBig32(packet, 1, version);
    packet[5] = packet[14] = 8;
    packet.set(randomBytes(8), 6);
    packet.set(probe.id, 15);
    session.remote = remote;
    this.probes.push(probe);
    this.schedule();
    this.sessions.add(session);
    this.count(Figure.ClientSessions);
    this.socket?.post(packet, remote);
    this.send();
    return session;
  }

  private answersProbe(payload: Bytes): boolean {
    if (this.probes.length === 0 || payload.length < 16 || payload[0] < 128 || big32(payload, 1) !== 0 || payload[5] !== 8) return false;
    const probe = this.probes.find(each => isEqual(each.id, payload.subarray(6, 14)));
    if (probe === undefined || payload[14] > 20 || payload.length < 15 + payload[14]) return false;
    const offered: JS[] = [], { session, version, least } = probe;
    for (let at = 15 + payload[14]; at + 4 <= payload.length; at += 4) offered.push(big32(payload, at));
    this.probes = this.probes.filter(each => each !== probe);
    session.push(() => tell("onSessionVersionNegotiation", session, version, E.arrayOf(offered), E.arrayOf([least, version])));
    this.schedule();
    return true;
  }

  private sweepProbes(): void {
    const now = performance.now();
    for (const { session, until } of this.probes) {
      if (until <= now) session.fail(0x128n, "handshake failed");
      this.passAt(until);
    }
    if (this.probes.length > 0) this.probes = this.probes.filter(each => each.until > now);
  }

  // ── sessions ──

  /** Anyone can forge the address of a first packet, so only a finished handshake counts. */
  private hasEnoughOf(peer: Address | null): boolean {
    const most = this.state.u16(State.MostPerHost);
    return most > 0 && [...this.sessions].filter(s => s.isServer && s.link !== null && s.remote?.ip === peer?.ip).length >= most;
  }

  admits(session: SessionObject): boolean {
    if (!this.hasEnoughOf(session.remote)) return true;
    this.count(Figure.Busy);
    return false;
  }

  accept(version: Version, path: Path, first: Bytes): Connection {
    const manner = this.manner!, most = this.state.u16(State.MostInAll);
    const c = Connection.server(this.motor, manner.settings, manner.newApplication(), version, path, first);
    if (this.isClosing) return c.refuse(Code.Refused), c;
    if (this.state.is(State.Busy) || (most > 0 && this.sessions.size >= most) || this.hasEnoughOf(path.remote)) {
      this.count(Figure.Busy);
      return c.refuse(Code.Refused), c;
    }
    const session = new SessionObject(this, true, manner.isHttp, manner.settings.parameters);
    E.attempt(() => session.configure(this.options), thrown => E.host.report(thrown));
    session.follow(c);
    this.sessions.add(session);
    return c;
  }

  announce(session: SessionObject): void {
    this.newcomers.push(session);
    this.count(Figure.ServerSessions);
  }

  forget(session: SessionObject): void {
    this.sessions.delete(session);
    const at = this.newcomers.indexOf(session);
    if (at >= 0) this.newcomers.splice(at, 1);
    if (this.probes.length > 0) this.probes = this.probes.filter(each => each.session !== session);
  }

  securityFor(name: string): Security {
    const host = lowered(name), dot = host.indexOf(".");
    if (name === "") return this.security!;
    return this.named.get(host) ?? (dot < 0 ? undefined : this.named.get("*" + host.slice(dot))) ?? this.named.get("*") ?? this.security!;
  }

  private nameContexts(entries: JS, replaces: boolean): void {
    const built = new Map<string, Security>(), all = E.toObject(entries);
    for (const key of E.enumerableKeys(all)) {
      const value = all.getProp(key);
      if (!(value instanceof JSObject)) continue;
      const config = new Config(value, true);
      if (config.options.alpn.length === 0) config.options.alpn = this.config?.options.alpn.slice() ?? ["h3"];
      config.options.requestCert = this.config?.options.requestCert ?? config.options.requestCert;
      config.takesEarlyData = this.config?.takesEarlyData ?? config.takesEarlyData;
      built.set(lowered(E.toStr(E.keyToValue(key))), config.build());
    }
    if (replaces) this.named.clear();
    for (const [name, security] of built) this.named.set(name, security);
  }

  // ── for scripts ──

  private expectOpen(): void {
    if (this.isClosed || this.isClosing) throw closedError();
  }

  private adjusted(udp: DatagramSocket): int {
    const [receiving, sending, hops] = this.sizes;
    const results = [receiving && udp.bufferSize(receiving | 0, true), sending && udp.bufferSize(sending | 0, false), hops && udp.setHops(hops | 0, false)];
    return results.find(result => result < 0) ?? 0;
  }

  /** It does not throw if it fails. */
  private bind(): boolean {
    if (this.socket !== null) return true;
    this.enlist();
    const udp = DatagramSocket.bound(this.wanted, this.binding, new Ear(this));
    const result = typeof udp === "number" ? udp : this.adjusted(udp);
    if (typeof udp === "number" || result < 0) {
      if (typeof udp !== "number") udp.close();
      this.finishClose();
      this.tellClose(1, 0 - result);
      return false;
    }
    this.socket = new Socket(udp, (packets, bytes) => (this.count(Figure.PacketsSent, packets), this.count(Figure.BytesSent, bytes)));
    this.local = this.socket.address;
    this.state.set(State.Bound);
    this.state.set(State.Receiving);
    this.adjustKeep();
    return true;
  }

  private prepare(options: JS): void {
    this.options = options;
    const tls = valueIn(options, "tls"), origins = originsIn(tls), config = new Config(tls, true);
    if (config.options.alpn.length === 0) config.options.alpn = ["h3"];
    this.config = config;
    const named = objectIn(tls, "sni");
    if (named !== null) this.nameContexts(named, true);
    this.security = config.build();
    this.verifiesClients = config.options.requestCert;
    const manner = new Manner(true, config, options, origins);
    this.expectOpen();
    this.manner = manner;
  }

  listen(options: JS): void {
    this.expectOpen();
    if (!this.bind()) return;
    if (this.manner === null) this.prepare(options);
    this.state.set(State.Listening);
    this.adjustKeep();
  }

  connect(address: JS, options: JS, given: JS): JS {
    const remote = addressFrom(address) ?? invalidArgument("address", "an instance of SocketAddress", address);
    this.expectOpen();
    if (!this.bind()) return undefined;
    const version = amountIn(options, "version");
    if (version !== null && !VERSIONS.some(v => v.number === version)) return this.probe(remote, version, amountIn(options, "minVersion") ?? 1);
    const config = new Config(valueIn(options, "tls"), false), security = config.build();
    const manner = new Manner(false, config, options, new Uint8Array(0));
    manner.settings.usesPreferred = amountIn(options, "preferredAddressPolicy") === 1;
    const session = new SessionObject(this, false, manner.isHttp, manner.settings.parameters);
    session.configure(options);
    this.expectOpen();
    const owner = config.digest(), offered = config.takesEarlyData && isBinary(given) ? Ticket.from(bytesOf(given, "ticket").slice()) : null;
    const c = Connection.client(this.motor, manner.settings, manner.newApplication(), VERSIONS[0], this.socket!, remote);
    c.owner = owner;
    session.follow(c);
    c.greet(security, config.serverName, offered !== null && isEqual(offered.owner, owner) ? offered : null);
    this.motor.connections.push(c);
    session.allowEarlyDatagrams();
    this.sessions.add(session);
    this.count(Figure.ClientSessions);
    this.schedule();
    return session;
  }

  private tearDown(): boolean {
    if (this.isClosed) return false;
    this.isClosed = true;
    this.isPending = false;
    flush();
    this.socket?.close();
    this.motor.shutDown();
    this.socket = this.security = this.manner = this.config = null;
    this.named.clear();
    this.options = undefined;
    this.state.set(State.Closing);
    for (const flag of [State.Bound, State.Receiving, State.Listening]) this.state.set(flag, 0);
    this.stamp(Figure.DestroyedAt);
    return true;
  }

  private finishClose(): void {
    if (!this.tearDown()) return;
    this.keep.set(true);
    this.owesClose = true;
    this.enlist();
  }

  private tellClose(context: int, status: int): void {
    this.owesClose = false;
    this.keep.set(false);
    tell("onEndpointClose", this, context, status);
    this.delist();
  }

  private closeGracefully(): void {
    if (this.isClosed || this.isClosing) return;
    this.isClosing = true;
    this.state.set(State.Closing);
    this.state.set(State.Listening, 0);
    this.eachSession(s => (s.waitsForHello || this.newcomers.includes(s) ? s.refuse(u64(Code.Refused)) : undefined));
    if (this.isEmpty) this.finishClose();
    else this.schedule();
  }

  private release(): void {
    this.owesClose = false;
    this.tearDown();
    this.delist();
    this.keep.set(false);
  }

  static install(): JSObject {
    const c = new Native<EndpointObject>("QuicEndpoint", v => (v instanceof EndpointObject ? v : null));
    c.method("address", 0, e => addressValue(e.local));
    c.method("closeGracefully", 0, e => void e.closeGracefully());
    c.method("connect", 3, (e, args) => e.connect(args.at(0), args.at(1), args.at(2)));
    c.method("listen", 1, (e, args) => void e.listen(args.at(0)));
    c.method("markBusy", 1, (e, args) => void e.state.set(State.Busy, E.toBoolean(args.at(0)) ? 1 : 0));
    c.method("releaseSocket", 0, e => void e.release());
    c.method("setSNIContexts", 2, (e, args) => {
      if (e.isClosed) throw closedError();
      return void e.nameContexts(args.at(0), args.at(1) === true);
    });
    return c.finish(0, (args, shape) => new EndpointObject(shape, args.at(0)));
  }
}
