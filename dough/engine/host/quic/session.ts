"use dough";
import { nanoseconds, u64 } from "dough";
import type { Bytes } from "../../../bun/crypto/reader.ts";
import type { Address } from "../../../bun/net/address.ts";
import type { Connection } from "../../../bun/quic/connection.ts";
import { End, Fate, Watcher } from "../../../bun/quic/link.ts";
import type { Path } from "../../../bun/quic/link.ts";
import type { Stream } from "../../../bun/quic/stream.ts";
import type { Parameters } from "../../../bun/quic/wire.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { copyOf, isBinary, Native, newNodeBuffer } from "../net/shared.ts";
import { bytesOf } from "../system.ts";
import type { EndpointObject } from "./endpoint.ts";
import { Outcome, parametersValue, usualApplication } from "./outcome.ts";
import { addressValue, codeOf, decoded, flagIn, Handle, objectIn, tell, textIn, valueIn } from "./shared.ts";
import { State as OfStream, StreamObject } from "./stream.ts";
import { eachGlobal, former } from "../renewal.ts";

const enum State {
  Listeners = 0,
  Closing = 4,
  Graceful,
  Completed = 8,
  Confirmed,
  MayOpen,
  HasPriorities,
  HasHeaders,
  Application = 14,
  NoError = 16,
  InternalError = 24,
  LargestDatagram = 32,
  LastDatagram = 40,
  MostPending = 48,
}

const enum Figure {
  DestroyedAt = 2,
  CompletedAt,
  ConfirmedAt,
  Received = 6,
  Sent,
  BidiIn,
  BidiOut,
  UniIn,
  UniOut,
  Repeated = 13,
  Window = 17,
  Latest,
  Least,
  Variation,
  Smoothed,
  DatagramsReceived = 23,
  DatagramsSent,
  DatagramsAcknowledged,
  DatagramsLost,
  PacketsSent = 28,
  PacketsReceived,
  PacketsLost,
  BytesReceived,
  Pings = 33,
}

const enum Listener {
  Path = 1,
  Datagram = 2,
  DatagramStatus = 4,
  Ticket = 8,
  Token = 16,
  Origin = 32,
}

const enum Kind {
  Other,
  Arrival,
  PeerClosed,
  Refusal,
  Closed,
  GoAway,
}

class Event {
  constructor(
    readonly kind: Kind,
    readonly deliver: () => void,
  ) {}
}

class Farewell {
  constructor(
    readonly isOfApplication: boolean,
    readonly code: u64,
    readonly reason: string,
  ) {}

  get isPlain(): boolean {
    return !this.isOfApplication && this.code === 0n;
  }
}

class Abort {
  constructor(
    readonly stream: Stream,
    public stop: u64 | null,
    public reset: u64 | null,
    readonly writes: int,
  ) {}
}

class Datagram {
  constructor(
    readonly id: int,
    readonly bytes: Bytes,
  ) {}
}

class LateTicket {
  readonly due: number = performance.now() + TICKET_DELAY;
  constructor(readonly bytes: Bytes) {}
}

const HANDSHAKE_FAILURE = 0x128n;
const BAD_CERTIFICATE = 0x12an;
const CERTIFICATE_REQUIRED = 0x174n;
const NO_PROTOCOL = 0x178n;
const TICKET_DELAY = 500;
let shape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(shape, (shape = it)), () => E.NO_SHAPE);

function budgetOf(peer: Parameters): u16 {
  return Math.min(Math.max(peer.datagram - 3, 0), 1150);
}

function applicationError(code: u64): JS {
  return E.arrayOf(["application", E.bigFromU64(code), undefined, undefined]);
}

function record(name: string): string {
  return '\x1e{"time":' + String(nanoseconds() / 1000000n) + ',"name":"connectivity:' + name + '","data":{}}\n';
}

class Ear extends Watcher {
  constructor(private readonly owner: SessionObject) {
    super();
  }
  sawHello(): void {
    this.owner.announce();
  }
  established(): void {
    this.owner.established();
  }
  failed(): void {
    this.owner.push(() => this.owner.reportHandshake(false));
  }
  confirmed(): void {
    this.owner.push(() => this.owner.confirmed());
  }
  wentAway(): void {
    this.owner.push(() => tell("onSessionGoaway", this.owner, E.bigFromInt(-1)), Kind.GoAway);
  }
  peerClosed(isOfApplication: boolean, code: u64, reason: Bytes): void {
    if (this.owner.link !== null) this.owner.peerClosed(new Farewell(isOfApplication, code, decoded(reason)));
  }
  closed(): void {
    this.owner.closed();
  }
  newToken(token: Bytes): void {
    this.owner.push(() => this.owner.deliverToken(token));
  }
  newTicket(ticket: Bytes): void {
    this.owner.push(() => this.owner.deliverTicket(ticket));
  }
  newKey(line: string): void {
    this.owner.push(() => tell("onSessionKeyLog", this.owner, line));
  }
  newStream(stream: Stream): void {
    this.owner.opened(stream);
  }
  nextDatagram(room: int): Bytes | null {
    return this.owner.nextDatagram(room);
  }
  datagram(bytes: Bytes, isEarly: boolean): void {
    this.owner.push(() => this.owner.deliverDatagram(bytes, isEarly), Kind.Arrival);
  }
  fateOfDatagram(id: int, fate: Fate): void {
    this.owner.push(() => this.owner.deliverFate(id, fate));
  }
  earlyDataFailed(): void {
    this.owner.earlyDataFailed();
  }
  moved(from: Path, to: Path): void {
    const isValid = to.isValid;
    this.owner.push(() => this.owner.deliverMove(from, to, isValid));
  }
  origins(list: Bytes): void {
    this.owner.push(() => this.owner.deliverOrigins(list));
  }
}

export class SessionObject extends Handle {
  link: Connection | null = null;
  /** That of a server, until the handshake is over */
  private unborn: Connection | null = null;
  local: Address | null = null;
  remote: Address | null = null;
  private events: Event[] = [];
  private aborts: Abort[] = [];
  private writes: int = 0;
  /** It must not go out together with what has been written in the same pass. */
  private stashed: Farewell | null = null;
  private deferred: Farewell | null = null;
  private ofPeer: Farewell | null = null;
  private ofSelf: Farewell | null = null;
  private last: Connection | null = null;
  private dropsNewest = false;
  private logs = false;
  private readonly datagrams: Datagram[] = [];
  private nextDatagramId: int = 1;
  private readonly tickets: LateTicket[] = [];
  private hasGivenTicket = false;
  private hasGivenToken = false;
  private waitsForStreams = false;
  private readonly asked: Gc<StreamObject[]>[] = [[], []];
  private readonly streams = new Set<StreamObject>();
  private hasReported = false;
  private isAnnounced = false;
  private owesReport = false;
  private rejectsUnverified = true;
  private isPeerRejected = false;
  private outcome: Outcome | null = null;
  private hasToldOfClose = false;
  private isDestroyed = false;
  private application: JSObject | null = null;

  /** Who only asks for versions has no parameters. */
  constructor(
    private endpoint: EndpointObject | null,
    readonly isServer: boolean,
    readonly isHttp: boolean,
    private readonly own: Parameters | null,
  ) {
    super(shape, 56, 35);
    const { state } = this;
    state.setU64(State.NoError, isHttp ? 0x100n : 0n);
    state.setU64(State.InternalError, isHttp ? 0x102n : 1n);
    state.set(State.MayOpen);
    if (own === null) return;
    state.set(State.Application, isHttp ? 2 : 1);
    state.set(State.HasHeaders, isHttp ? 1 : 2);
    state.set(State.HasPriorities, isHttp ? 1 : 0);
  }

  follow(c: Connection): void {
    c.watcher = new Ear(this);
    if (this.isServer) this.unborn = c;
    else this.link = c;
    this.local = c.path.via.address;
    this.remote = c.path.remote;
  }

  configure(options: JS): void {
    this.dropsNewest = textIn(options, "datagramDropPolicy") === "drop-newest";
    this.logs = flagIn(options, "qlog", false);
    this.rejectsUnverified = textIn(options, "verifyPeer") !== "manual";
    this.application = objectIn(options, "application");
  }

  announce(): void {
    if (this.isAnnounced) return;
    this.isAnnounced = true;
    this.endpoint?.announce(this);
  }

  get waitsForHello(): boolean {
    return this.unborn !== null && !this.isAnnounced;
  }

  /** No script has heard of it. */
  refuse(code: u64): void {
    (this.unborn ?? this.link)?.abort(code, "", false);
    this.tearDown();
  }

  push(deliver: Own<() => void>, kind: Kind = Kind.Other): void {
    this.events.push(new Event(kind, deliver));
  }

  schedule(): void {
    this.endpoint?.schedule();
  }

  private hears(listener: Listener): boolean {
    return (this.state.u32(State.Listeners) & listener) !== 0;
  }

  private refresh(c: Connection): void {
    const r = c.recovery;
    this.record(Figure.Received, c.bytesReceived);
    this.record(Figure.Sent, c.bytesSent);
    this.record(Figure.Repeated, r.lostPackets);
    this.record(Figure.Window, r.window);
    this.record(Figure.Latest, r.hasSample ? r.smoothed * 1e6 : 0);
    this.record(Figure.Least, r.least * 1e6);
    this.record(Figure.Variation, r.hasSample ? r.variation * 1e6 : 0);
    this.record(Figure.Smoothed, r.hasSample ? r.smoothed * 1e6 : 0);
    this.record(Figure.PacketsSent, c.packetsSent);
    this.record(Figure.PacketsReceived, c.packetsReceived);
    this.record(Figure.PacketsLost, r.lostPackets);
    this.record(Figure.BytesReceived, c.bytesReceived);
    this.record(Figure.Pings, c.pingsReceived);
  }

  /** There is room for microtasks between the end and what has happened before. */
  deliver(defersEnd: boolean): void {
    if (this.link !== null) this.refresh(this.link);
    this.deliverLateTickets();
    let defers = defersEnd;
    while (this.events.length > 0) {
      const { kind } = this.events[0];
      if (defers && (kind === Kind.Closed || kind === Kind.GoAway)) return this.schedule();
      defers ||= kind !== Kind.PeerClosed && kind !== Kind.Refusal && kind !== Kind.Closed;
      const event = this.events.shift()!;
      if (this.isDestroyed) return;
      E.attempt(event.deliver, thrown => E.host.report(thrown));
    }
  }

  // ── the handshake ──

  private get refusesPeer(): boolean {
    return !this.isServer && this.rejectsUnverified && this.outcome?.flaw != null;
  }

  private abort(code: u64, reason: string): void {
    this.ofSelf = new Farewell(false, code, reason);
    this.link?.abort(code, reason, false);
  }

  established(): void {
    const c = (this.unborn ?? this.link)!;
    const isRefused = this.isServer && this.endpoint?.admits(this) === false;
    this.unborn = null;
    this.link = c;
    if (this.isServer) this.applyStashed();
    if (isRefused) return c.abort(2n, "", false);
    this.outcome = new Outcome(c);
    this.push(() => (this.isServer || this.refusesPeer ? this.reportHandshake(true) : void (this.owesReport = true)));
    if (!this.refusesPeer) return;
    this.isPeerRejected = true;
    this.abort(BAD_CERTIFICATE, "peer certificate verification failed");
  }

  confirmed(): void {
    this.state.set(State.Confirmed);
    const next = this.streams.size > 0 ? Kind.Other : (this.events.find(e => e.kind !== Kind.Other && e.kind !== Kind.GoAway)?.kind ?? Kind.Other);
    if (!this.owesReport || next === Kind.Refusal || next === Kind.Closed) return;
    this.owesReport = false;
    this.reportHandshake(true);
  }

  reportHandshake(isGood: boolean): void {
    if (this.hasReported) return;
    this.hasReported = true;
    const { outcome, state } = this;
    const lacksCertificate = isGood && this.isServer && this.endpoint?.verifiesClients === true && outcome?.peerCertificate == null;
    this.isPeerRejected ||= lacksCertificate;
    state.set(State.Completed, isGood ? 1 : 0);
    state.set(State.Confirmed, isGood ? 1 : 0);
    state.set(State.MayOpen, isGood && !this.isPeerRejected ? 1 : 0);
    state.setU16(State.LargestDatagram, isGood && outcome !== null ? budgetOf(outcome.peer) : 0);
    if (!isGood || outcome === null) return;
    this.stamp(Figure.CompletedAt);
    this.stamp(Figure.ConfirmedAt);
    const { name, protocol, cipher, flaw, triedEarlyData, hasEarlyData } = outcome;
    tell("onSessionHandshake", this, name, protocol, cipher, "TLSv1.3", flaw?.message, flaw?.code, triedEarlyData, hasEarlyData);
    this.log('\x1e{"qlog_version":"0.3","qlog_format":"JSON-SEQ","title":"bun node:quic"}\n' + record("connection_started"), false);
    if (triedEarlyData && !hasEarlyData && !this.isServer) tell("onSessionEarlyDataRejected", this);
    if (!lacksCertificate || this.link === null) return;
    this.abort(CERTIFICATE_REQUIRED, "peer did not provide a certificate");
    this.schedule();
  }

  private log(text: string, isLast: boolean): void {
    if (!this.logs) return;
    this.logs = !isLast;
    tell("onSessionQlog", this, text, isLast);
  }

  earlyDataFailed(): void {
    const cancel = (): void => {
      const code = this.state.u64(State.InternalError) || 1n;
      for (const stream of this.streams) stream.cancelEarly(code);
    };
    this.events.unshift(new Event(Kind.Other, cancel));
    this.schedule();
  }

  deliverToken(token: Bytes): void {
    if (!this.hears(Listener.Token) || this.hasGivenToken) return;
    this.hasGivenToken = true;
    tell("onSessionNewToken", this, newNodeBuffer(token.slice()), addressValue(this.remote));
  }

  deliverTicket(ticket: Bytes): void {
    if (!this.hears(Listener.Ticket)) return;
    if (this.hasGivenTicket) return this.tickets.push(new LateTicket(ticket)), this.schedule();
    this.hasGivenTicket = true;
    tell("onSessionTicket", this, newNodeBuffer(ticket.slice()));
  }

  private deliverLateTickets(): void {
    if (this.isDestroyed || this.hasToldOfClose || this.state.is(State.Graceful)) this.tickets.length = 0;
    const now = this.streams.size === 0 ? performance.now() : Infinity;
    while (this.tickets.length > 0 && this.tickets[0].due <= now) {
      const { bytes } = this.tickets.shift()!;
      if (this.hears(Listener.Ticket)) tell("onSessionTicket", this, newNodeBuffer(bytes.slice()));
    }
    if (this.tickets.length > 0) this.endpoint?.passAt(this.tickets[0].due);
  }

  deliverMove(from: Path, to: Path, isValid: boolean): void {
    if (!this.hears(Listener.Path)) return;
    const here = addressValue(to.via.address), there = addressValue(to.remote), result = isValid ? "success" : "aborted";
    if (this.isServer) tell("onSessionPathValidation", this, result, here, there, addressValue(from.via.address), addressValue(from.remote), undefined);
    else tell("onSessionPathValidation", this, result, here, there, undefined, undefined, to.isPreferred);
  }

  deliverOrigins(list: Bytes): void {
    if (!this.hears(Listener.Origin)) return;
    const all: JS[] = [];
    for (let at = 0; at + 2 <= list.length; ) {
      const end = at + 2 + list[at] * 256 + list[at + 1];
      if (end <= list.length) all.push(decoded(list.subarray(at + 2, end)));
      at = end;
    }
    tell("onSessionOrigin", this, E.arrayOf(all));
  }

  // ── streams ──

  private register(): StreamObject {
    const stream = new StreamObject(this);
    this.streams.add(stream);
    return stream;
  }

  forget(stream: StreamObject): void {
    this.streams.delete(stream);
    for (const kind of [0, 1]) {
      const at = this.asked[kind].indexOf(stream);
      if (at >= 0) this.asked[kind].splice(at, 1), this.link?.cancelStream(kind);
    }
  }

  private about(stream: StreamObject, deliver: Own<() => void>, kind: Kind = Kind.Other): void {
    this.push(() => (this.streams.has(stream) ? deliver() : undefined), kind);
  }

  open(kind: int, body: JS): JS {
    if (this.link === null) return undefined;
    const stream = this.register();
    this.asked[kind].push(stream);
    this.count(kind === 1 ? Figure.UniOut : Figure.BidiOut);
    if (isBinary(body)) stream.setBody(body);
    this.link?.askForStream(kind);
    stream.wasPending = stream.raw === null;
    this.schedule();
    return stream;
  }

  opened(raw: Stream): void {
    if (((raw.id & 1) === 0) === this.isServer) return this.peerOpened(raw);
    const stream = this.asked[(raw.id >> 1) & 1].shift();
    if (stream === undefined) return raw.drop();
    stream.bind(raw);
    this.about(stream, () => (stream.wasPending ? tell("onStreamAvailable", stream) : undefined), Kind.Arrival);
  }

  private peerOpened(raw: Stream): void {
    const stream = this.register();
    stream.bind(raw);
    stream.hasWritten = true;
    this.count(stream.isOneWay ? Figure.UniIn : Figure.BidiIn);
    this.about(stream, () => this.introduce(stream), Kind.Arrival);
    if (stream.state.is(OfStream.Reset)) this.streamWasReset(stream, stream.resetCode);
    if (stream.stoppedWith !== null) this.streamWasStopped(stream, stream.stoppedWith);
  }

  private introduce(stream: StreamObject): void {
    if ((this.link === null && stream.state.is(OfStream.Reset)) || this.isPeerRejected) return void (stream.isHidden = true);
    if (!this.state.is(State.Graceful) || this.isHttp) return tell("onStreamCreated", this, stream, stream.isOneWay ? 1 : 0);
    stream.isHidden = true;
    stream.raw?.close();
  }

  wake(stream: StreamObject): void {
    this.about(stream, () => (stream.isHidden ? undefined : stream.wakeUp()));
  }

  streamWasReset(stream: StreamObject, code: u64): void {
    this.about(stream, () => {
      if (stream.state.is(OfStream.WantsReset) && !stream.isHidden) tell("onStreamReset", stream, applicationError(code));
    });
  }

  streamWasStopped(stream: StreamObject, code: u64): void {
    this.about(stream, () => {
      stream.obeyStop(code);
      if (stream.state.is(OfStream.WantsStop) && !stream.isHidden) tell("onStreamStopSending", stream, applicationError(code));
    });
  }

  streamHasHeaders(stream: StreamObject, fields: JS, kind: int): void {
    this.about(stream, () => (stream.state.is(OfStream.WantsHeaders) ? tell("onStreamHeaders", stream, fields, kind) : undefined));
  }

  streamIsBlocked(stream: StreamObject): void {
    this.about(stream, () => (stream.state.is(OfStream.WantsBlock) ? tell("onStreamBlocked", stream) : undefined));
  }

  streamHasDrained(stream: StreamObject): void {
    this.about(stream, () => tell("onStreamDrain", stream));
  }

  askForTrailers(stream: StreamObject): void {
    this.about(stream, () => tell("onStreamTrailers", stream));
  }

  streamClosed(stream: StreamObject): void {
    this.about(stream, () => {
      if (stream.hasToldOfClose) return;
      stream.hasToldOfClose = true;
      if (stream.isHidden) return this.forget(stream);
      if (this.link === null && stream.wasCutShort) return;
      stream.endReadSide();
      if (this.streams.has(stream)) tell("onStreamClose", stream, undefined);
      this.forget(stream);
    });
  }

  noteWrite(): void {
    this.writes++;
  }

  willAbort(stream: Stream): boolean {
    return this.aborts.some(each => each.stream === stream);
  }

  abortLater(stream: Stream, stop: u64 | null, reset: u64 | null): void {
    const known = this.aborts.find(each => each.stream === stream);
    if (known === undefined) this.aborts.push(new Abort(stream, stop, reset, this.writes));
    else (known.stop ??= stop), (known.reset ??= reset);
    this.schedule();
  }

  /** The peer hears nothing of a stream that is given up at once, if another one is written to in the same turn. */
  carryOutAborts(): void {
    for (const { stream, stop, reset, writes } of this.aborts.splice(0)) {
      if (writes !== this.writes) {
        stream.drop();
        continue;
      }
      if (stop !== null) stream.stopSending(stop);
      if (reset !== null) stream.reset(reset);
      else stream.close();
    }
  }

  // ── datagrams ──

  allowEarlyDatagrams(): void {
    if (this.link?.knowsPeer === true) this.state.setU16(State.LargestDatagram, budgetOf(this.link!.peer));
  }

  private tellFate(id: int, fate: string): void {
    if (this.hears(Listener.DatagramStatus)) tell("onSessionDatagramStatus", this, E.bigFromInt(id), fate);
  }

  /** Its number, or 0 */
  sendDatagram(data: JS): int {
    if (this.link === null || !isBinary(data) || this.link.application.takesDatagrams === false) return 0;
    const most = this.state.u16(State.LargestDatagram), mostPending = this.state.u16(State.MostPending);
    if (most === 0 || bytesOf(data, "data").length > most) return 0;
    const made = new Datagram(this.nextDatagramId, copyOf(bytesOf(data, "data"))), id = this.nextDatagramId++;
    const isFull = mostPending > 0 && this.datagrams.length >= mostPending;
    if (isFull) this.tellFate(this.dropsNewest ? id : this.datagrams.shift()!.id, "abandoned");
    if (isFull && !this.dropsNewest && this.link === null) return 0;
    this.state.setU64(State.LastDatagram, u64(id));
    if (isFull && this.dropsNewest) return id;
    this.datagrams.push(made);
    this.link?.wantToSendDatagram();
    this.schedule();
    return id;
  }

  nextDatagram(room: int): Bytes | null {
    const c = this.link, next = this.datagrams.at(0);
    if (c === null || next === undefined) return null;
    const isHopeless = next.bytes.length > this.state.u16(State.LargestDatagram);
    if (next.bytes.length > room && !isHopeless) return (c.wantsToSendDatagram = true), null;
    this.datagrams.shift();
    c.wantsToSendDatagram = this.datagrams.length > 0;
    if (next.bytes.length > room) return this.push(() => this.tellFate(next.id, "abandoned")), null;
    this.count(Figure.DatagramsSent);
    c.datagramId = next.id;
    return next.bytes;
  }

  deliverDatagram(bytes: Bytes, isEarly: boolean): void {
    this.count(Figure.DatagramsReceived);
    if (this.hears(Listener.Datagram) && !this.isPeerRejected) tell("onSessionDatagram", this, newNodeBuffer(bytes.slice()), isEarly);
  }

  deliverFate(id: int, fate: Fate): void {
    this.count(fate === Fate.Lost ? Figure.DatagramsLost : Figure.DatagramsAcknowledged);
    this.tellFate(id, fate === Fate.Lost ? "lost" : "acknowledged");
  }

  // ── the end ──

  peerClosed(how: Farewell): void {
    this.push(() => void (this.ofPeer = how), !how.isOfApplication && how.code !== 0n ? Kind.Refusal : Kind.PeerClosed);
  }

  fail(code: u64, reason: string): void {
    this.peerClosed(new Farewell(false, code, reason));
    this.push(() => this.reportClose(), Kind.Closed);
  }

  closed(): void {
    const { unborn } = this;
    this.aborts.length = 0;
    this.last = this.link;
    this.unborn = this.link = null;
    if (unborn === null) return this.push(() => this.reportClose(), Kind.Closed);
    if (!this.isAnnounced) return this.tearDown();
    const code = unborn.endCode;
    this.fail(code, unborn.end === End.ByPeer || code === 0n ? "" : code === NO_PROTOCOL ? "no application protocol" : "handshake failed");
    this.schedule();
  }

  private tellClose(type: int, code: u64, reason: string): void {
    this.endpoint?.forget(this);
    tell("onSessionClose", this, type, E.bigFromU64(code), reason || undefined, undefined);
  }

  private reportClose(): void {
    if (this.hasToldOfClose) return;
    this.hasToldOfClose = true;
    this.state.set(State.Closing);
    this.stamp(Figure.DestroyedAt);
    const said = this.ofPeer ?? this.ofSelf, c = this.last, end = c?.end ?? End.None;
    this.log(record("connection_closed"), true);
    if (said !== null) this.tellClose(said.isOfApplication ? 1 : 0, said.code, said.reason);
    else if (end === End.ByError || end === End.Reset) this.tellClose(0, end === End.Reset || c!.endsApplication ? 1n : c!.endCode, c!.endReason);
    else if (end === End.TimedOut && !this.hasReported) this.tellClose(0, HANDSHAKE_FAILURE, "handshake timed out");
    else this.tellClose(end === End.TimedOut ? 3 : end === End.NoVersion ? 2 : 0, 0n, "");
  }

  tearDown(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    const all = [...this.streams];
    this.streams.clear();
    for (const stream of all) stream.tearDown();
    this.asked[0].length = this.asked[1].length = this.events.length = 0;
    const c = this.link ?? this.unborn;
    if (c !== null) c.watcher = null;
    this.link = this.unborn = this.last = this.application = null;
    this.endpoint?.forget(this);
    this.endpoint = null;
  }

  private farewellIn(options: JS): Farewell {
    if (!(options instanceof JSObject)) return new Farewell(false, 0n, "");
    const isOfApplication = textIn(options, "type") === "application", code = codeOf(valueIn(options, "code"));
    return (this.ofSelf = new Farewell(isOfApplication, code, textIn(options, "reason") ?? ""));
  }

  private say(how: Farewell): void {
    if (how.isPlain && how.reason === "") this.link?.close();
    else this.link?.abort(how.code > 0xffffffffn ? 0xffffffffn : how.code, how.reason.split("\0")[0], how.isOfApplication);
  }

  private some(test: (stream: StreamObject) => boolean): boolean {
    for (const stream of this.streams) if (!stream.isPending && test(stream)) return true;
    return false;
  }

  private sayGracefully(how: Farewell): void {
    this.waitsForStreams ||= this.isHttp && how.isPlain && this.some(() => true);
    if (this.waitsForStreams) this.link?.application.goAway();
    if (this.waitsForStreams || this.some(s => s.hasUndelivered)) this.deferred = how;
    else this.say(how);
  }

  /** Whether there was one */
  applyStashed(): boolean {
    const how = this.stashed;
    if (this.link === null || how === null) return false;
    this.stashed = null;
    this.sayGracefully(how);
    return true;
  }

  finishDeferred(): void {
    const how = this.deferred;
    if (how === null || this.isDestroyed || this.some(s => this.waitsForStreams || s.hasUndelivered)) return;
    this.deferred = null;
    this.say(how);
    this.schedule();
  }

  closeGracefully(options: JS): void {
    if (this.isDestroyed) return;
    const how = this.farewellIn(options);
    this.state.set(State.Graceful);
    if (this.link === null) return this.isServer && !this.hasToldOfClose ? void (this.stashed = how) : this.reportClose();
    if (this.endpoint?.isBusy === true) this.stashed = how;
    else this.sayGracefully(how);
    this.schedule();
  }

  private leave(options: JS): void {
    if (options instanceof JSObject) return this.say(this.farewellIn(options)), this.endpoint?.drive();
    this.link?.acknowledgeNow();
    this.endpoint?.drive();
    this.link?.vanish();
  }

  destroy(options: JS): void {
    if (this.isDestroyed) return;
    try {
      if (this.hasToldOfClose || this.link === null) return;
      try {
        this.leave(options);
      } finally {
        this.schedule();
      }
    } finally {
      this.tearDown();
    }
  }

  static install(): void {
    const c = new Native<SessionObject>("QuicSession", v => (v instanceof SessionObject ? v : null));
    const certificate = (der: Bytes | null | undefined): JS => (der == null ? undefined : newNodeBuffer(der.slice()));
    c.method("applicationOptions", 0, s => (s.application ??= usualApplication()));
    c.method("destroy", 1, (s, args) => void s.destroy(args.at(0)));
    c.method("getCertificate", 0, s => certificate(s.link?.tls?.chosen ?? s.link?.tls?.context.shown.leaf ?? s.outcome?.certificate));
    c.method("getEphemeralKey", 0, s => s.outcome?.ephemeralKey());
    c.method("getLocalAddress", 0, s => addressValue(s.local));
    c.method("getPeerCertificate", 0, s => certificate(s.outcome?.peerCertificate));
    c.method("getRemoteAddress", 0, s => addressValue(s.remote));
    c.method("gracefulClose", 1, (s, args) => void s.closeGracefully(args.at(0)));
    c.method("localTransportParams", 0, s => parametersValue(s.own, true));
    c.method("openStream", 2, (s, args) => s.open(args.at(0) === 1 ? 1 : 0, args.at(1)));
    c.method("remoteTransportParams", 0, s => {
      const told = s.link?.told ?? s.outcome?.peer ?? null;
      return told === null ? undefined : parametersValue(told, false);
    });
    c.method("sendDatagram", 1, (s, args) => E.bigFromInt(s.sendDatagram(args.at(0))));
    c.method("updateKey", 0, () => false);
    shape = c.seal();
  }
}
