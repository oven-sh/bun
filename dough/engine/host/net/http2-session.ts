"use dough";
// A connection of HTTP/2 that tells a script what happens
import { Connection, Fault } from "../../../bun/http2/connection.ts";
import { Field } from "../../../bun/http2/hpack.ts";
import { Code, Custom, Kind, LONGEST_DATA } from "../../../bun/http2/outbound.ts";
import { Allowance, Padding, Settings, State, Stream } from "../../../bun/http2/stream.ts";
import { loop, soon, Task } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { Args, JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { JSWeakRef } from "../../weak.ts";
import { afterJobs, afterYield, checkpoint } from "../loop.ts";
import { errorWithCode, invalidArgument } from "../system.ts";
import { addWanted, customFrom, Draft, noteCustom, Purpose, sectionValue, settingsFrom, settingsValue } from "./http2-fields.ts";
import { copyOf, Handler, newNodeBuffer, newUint8Array, option, quietly, refuse, utf8, withBytes } from "./shared.ts";
import { Tap } from "./socket-state.ts";
import { SocketObject } from "./sockets.ts";
import { withGlobal } from "../renewal.ts";

export const enum On {
  StreamStart,
  StreamHeaders,
  StreamEnd,
  StreamData,
  StreamError,
  RemoteSettings,
  LocalSettings,
  WantTrailers,
  Ping,
  End,
  GoAway,
  Aborted,
  Write,
  Alternative,
  Origin,
  FrameError,
  StreamPush,
  Error,
}
const HANDLERS =
  "streamStart streamHeaders streamEnd streamData streamError remoteSettings localSettings wantTrailers ping end goaway aborted write " +
  "altsvc origin frameError streamPush error";
const NOT_CALLED = 16;

export class Exchange extends Stream {
  context: JS = undefined;

  get value(): JS {
    return this.context ?? this.id;
  }
}

export class Callback extends Task {
  constructor(private readonly f: JS) {
    super();
  }

  run(): void {
    quietly(() => void E.call0(this.f, undefined));
    checkpoint();
  }
}

class Flush extends Task {
  constructor(private readonly session: Session) {
    super();
  }

  run(): void {
    this.session.atLeisure();
  }
}

class ReadHeld extends Task {
  constructor(private readonly session: Session) {
    super();
  }

  run(): void {
    this.session.readHeld();
  }
}

const enum Draining {
  No,
  /** It is only there to send what it has left. */
  Output,
  OutputThenEnd,
}

class Wire extends Tap {
  constructor(private readonly session: Session) {
    super();
  }

  received(bytes: Uint8Array): void {
    this.session.read(bytes);
  }

  drained(): void {
    this.session.gotRoom();
  }

  closed(): void {
    this.session.socketClosed();
  }

  putsOffEnd(): boolean {
    return this.session.putsOffEnd();
  }
}

function bufferOfText(text: string): JS {
  return newNodeBuffer(new TextEncoder().encode(text));
}

function paddingOf(v: JS, otherwise: Padding): Padding {
  return typeof v !== "number" ? otherwise : v >>> 0 === 1 ? Padding.Aligned : v >>> 0 === 2 ? Padding.Most : Padding.None;
}

function queue(pending: JS, entry: JS): void {
  if (!(pending instanceof E.JSArray)) invalidArgument("pending", "of type array", pending);
  pending.push(entry);
}

/** Among those whose writes run scripts, the one that collects frames. The next to do so makes it write them. */
let corked: Session | null = null;
withGlobal(() => void (corked = null));

class Handlers {
  constructor(readonly all: (Handler | null)[]) {}

  /** Sessions share them if they can. */
  static of(given: JSObject, side: 0 | 1): Handlers {
    const all = HANDLERS.split(" ").map<JS>(name => {
      const f = option(given, E.keyOfString(name));
      if (E.toBoolean(f) && !E.isCallable(f)) refuse('Expected "' + name + '" callback to be a function');
      return E.toBoolean(f) ? f : undefined;
    });
    const isPlain = E.asyncContext.current === undefined, known = usual[side];
    if (isPlain && known !== NO_HANDLERS && all.every((f, i) => f === known.all[i]?.f)) return known;
    const made = new Handlers(all.map<Handler | null>(f => (f === undefined ? null : new Handler(f))));
    if (isPlain) usual[side] = made;
    return made;
  }
}

const NO_HANDLERS = new Handlers([]);
const usual = [NO_HANDLERS, NO_HANDLERS];
withGlobal(() => void usual.fill(NO_HANDLERS));

export class Session extends Connection<Exchange> {
  private context: JS = undefined;
  private handlers: Handlers = NO_HANDLERS;
  private socket: SocketObject | null = null;
  private isTapping = false;
  private wasClosed = false;
  private isWriting = false;
  private isDead = false;
  private cannotCompress = false;
  private readonly flusher = new Flush(this);
  /** The stream of the script has said that it has enough. */
  private isFull = false;
  private draining: Draining = Draining.No;
  /** The other side may be in this process, and answer before the script listens. */
  private hasJustAsked = false;
  private readonly held = new Queue();
  private readInDrain = -1;
  /** Those that have been closed with something left to read */
  private unread: JSWeakRef[] = [];
  private unreadAfterPruning = 0;
  private readonly custom: Custom[] = [];
  private readonly wanted: u16[] = [];
  private readonly remoteCustom: Custom[] = [];
  private longestBlock = 65536;
  private wantsSingleValues = true;

  // ── what it tells ──

  private tell(what: On, a: JS, b: JS = undefined, c: JS = undefined): void {
    const { context } = this,
      handler = this.handlers.all[what];
    if (context === undefined || handler === null) return;
    if (c === undefined) handler.call(context, context, a, b, 3, thrown => E.host.report(thrown));
    else handler.callWith(context, [context, a, b, c], thrown => E.host.report(thrown));
    checkpoint();
  }

  /** There may be no memory for it. */
  private tellWith(what: On, a: JS, bytes: Uint8Array, last: JS = undefined): void {
    const chunk = E.attempt<JS>(
      () => newNodeBuffer(copyOf(bytes)),
      thrown => E.host.report(thrown),
    );
    if (chunk === undefined) return;
    if (what === On.Ping) this.tell(what, chunk, last);
    else if (what === On.GoAway) this.tell(what, a, last, chunk);
    else this.tell(what, a, chunk);
  }

  private hears(what: On): boolean {
    return this.context !== undefined && this.handlers.all[what] !== null;
  }

  protected newStream(id: u32): Exchange {
    return new Exchange(id);
  }

  protected started(s: Exchange): void {
    const { context } = this,
      handler = this.handlers.all[On.StreamStart];
    const made = context === undefined ? undefined : handler?.call(context, context, s.id, undefined, 2, thrown => E.host.report(thrown));
    if (made instanceof JSObject && !s.isClosed) s.context = made;
  }

  protected isHeld(s: Exchange): boolean {
    return s.context !== undefined;
  }

  protected ended(s: Exchange): void {
    this.tell(On.StreamEnd, s.value, s.state);
  }

  protected failed(s: Exchange, code: u32): void {
    this.tell(On.StreamError, s.value, code);
  }

  protected canceled(s: Exchange): void {
    this.tell(On.Aborted, s.value);
  }

  protected wantsTrailers(s: Exchange): void {
    this.tell(On.WantTrailers, s.value);
  }

  protected broke(code: int, why: string): void {
    const text = bufferOfText(why);
    if (code !== Code.None) this.tell(On.Error, code, this.lastId, text);
    this.tell(On.End, this.lastId, text);
  }

  protected gotSection(s: Exchange, fields: Field[], flags: u8, isPromise: boolean): void {
    const section = E.attempt<JS>(
      () => sectionValue(fields),
      thrown => E.host.report(thrown),
    );
    if (section !== undefined) this.tell(isPromise ? On.StreamPush : On.StreamHeaders, isPromise ? s.id : s.value, section, flags);
  }

  protected gotData(s: Exchange | undefined, bytes: Uint8Array): void {
    this.tellWith(On.StreamData, s?.value, bytes);
  }

  protected confirmed(settings: Settings): void {
    this.tell(On.LocalSettings, settingsValue(settings, this.custom));
  }

  protected gotSettings(settings: Settings): void {
    this.tell(On.RemoteSettings, settingsValue(settings, this.remoteCustom));
  }

  protected gotCustom(id: u16, value: u32): void {
    if (this.wanted.includes(id)) noteCustom(this.remoteCustom, id, value);
  }

  protected gotPing(payload: Uint8Array, isAck: boolean): void {
    this.tellWith(On.Ping, undefined, payload, isAck);
  }

  protected pingedUnasked(): void {
    this.tell(On.Error, Fault.Protocol, this.lastId, bufferOfText("unsolicited PING ACK"));
  }

  protected gotGoAway(code: u32, lastId: u32, why: Uint8Array): void {
    this.tellWith(On.GoAway, code, why, lastId);
  }

  protected gotAlternative(id: u32, origin: string, value: string): void {
    this.tell(On.Alternative, origin, value, id);
  }

  protected gotOrigins(origins: string[]): void {
    this.tell(On.Origin, origins.length === 1 ? origins[0] : E.arrayOf(origins.map<JS>(origin => origin)));
  }

  protected gotTooMuchNonsense(): void {
    this.tell(On.Error, "ERR_HTTP2_TOO_MANY_INVALID_FRAMES", this.lastId);
  }

  // ── how it gets in ──

  protected get writesRunScripts(): boolean {
    return this.socket === null || this.socket?.more.stream !== null;
  }

  read(bytes: Uint8Array): void {
    if (this.draining !== Draining.No) return;
    if (this.held.length === 0 && !(this.hasJustAsked && this.writesRunScripts)) return this.receive(bytes);
    if (this.held.length === 0 && this.readInDrain === loop.drains) afterYield(new ReadHeld(this));
    else if (this.held.length === 0) soon(new ReadHeld(this));
    this.held.add(bytes);
    if (!this.hasJustAsked) this.readHeld();
  }

  readHeld(): void {
    if (this.held.length === 0) return;
    this.readInDrain = loop.drains;
    this.receive(this.held.take());
  }

  // ── how it gets out ──

  cork(): void {
    while (corked !== null && corked !== this) corked.transmit();
    if (this.writesRunScripts) corked = this;
  }

  protected flushLater(): void {
    afterJobs(this.flusher);
  }

  atLeisure(): void {
    this.hasJustAsked = false;
    this.isDead &&= this.isBlocked;
    if (this.isDead) this.socket?.socket?.closeAfterSending();
    if (this.cannotCompress) this.tell(On.Error, Code.Compression, this.lastId);
    this.cannotCompress = false;
    this.due();
  }

  gotRoom(): void {
    while (this.flush() > 0 && !this.isBlocked);
    if (this.draining === Draining.No || this.owesOutput) return;
    const socket = this.draining === Draining.OutputThenEnd ? this.socket : null;
    this.draining = Draining.No;
    this.out.clear();
    this.detachSocket();
    socket?.shutDown(false);
  }

  private get owesOutput(): boolean {
    return this.out.length > 0 && !this.isDead && this.isTapping && !this.writesRunScripts && this.socket?.takesWrites === true;
  }

  putsOffEnd(): boolean {
    if (this.draining === Draining.No || !this.owesOutput) return false;
    this.draining = Draining.OutputThenEnd;
    return true;
  }

  get hasRejectedSend(): boolean {
    return this.isDead || (this.socket?.isSecure === true && (this.socket?.socket?.refusal ?? 0) !== 0);
  }

  flushFor(isDrained: boolean): int {
    this.isFull &&= !isDrained;
    return this.flush();
  }

  protected transmit(): int {
    const owner = this.socket;
    if (corked === this) corked = null;
    if (owner === null) return this.writeThroughScript();
    if (this.out.length === 0 && !this.out.hasGap) return 0;
    const sent = this.out.hasGap ? -12 : owner.sendFromTap(this.out.waiting());
    if (sent > 0) this.out.drop(sent);
    this.isBlocked = sent < 0 || this.out.length > 0;
    if (sent < 0 && !this.isDead) afterJobs(this.flusher);
    this.isDead ||= sent < 0;
    owner.more.stream?.passOn();
    return Math.max(sent, 0);
  }

  private writeThroughScript(): int {
    if (this.isWriting || this.isFull) return 0;
    this.isBlocked = false;
    let written = 0;
    while (this.out.length > 0 && !this.isBlocked) {
      const { context } = this,
        bytes = this.out.take(),
        chunk = newNodeBuffer(bytes.slice());
      this.isWriting = true;
      const result =
        context === undefined
          ? -1
          : this.handlers.all[On.Write]?.call(context, context, chunk, this.wasClosed, 3, thrown => E.host.report(thrown));
      this.isWriting = false;
      this.isBlocked = result !== 1;
      this.isFull = result === 0;
      if (result === 0 || result === 1) {
        written += bytes.length;
      } else {
        const since = this.out.take();
        this.out.add(bytes);
        this.out.add(since);
      }
    }
    return written;
  }

  private detachSocket(): void {
    const socket = this.socket;
    if (socket !== null && this.isTapping) socket.tap = null;
    this.socket = null;
  }

  socketClosed(): void {
    this.wasClosed = true;
    this.socket = null;
    if (this.draining !== Draining.No) this.out.clear();
    this.draining = Draining.No;
  }

  attach(socket: JS): void {
    this.detachSocket();
    if (!(socket instanceof SocketObject)) return;
    this.isTapping = socket.tap === null;
    socket.tap ??= new Wire(this);
    this.socket = socket;
    this.wasClosed = this.isBlocked = false;
    this.flush();
  }

  detach(keepsOutput: boolean): void {
    for (const s of this.those) this.dropWaiting(s);
    this.forgetAll();
    this.unread = [];
    this.isFull = false;
    this.transmit();
    if (keepsOutput && this.owesOutput) {
      this.draining ||= Draining.Output;
    } else {
      this.draining = Draining.No;
      this.detachSocket();
      this.out.clear();
    }
    this.held.clear();
    this.isDead = false;
    this.isOver = true;
    this.context = undefined;
  }

  // ── what scripts do ──

  configure(options: JSObject): void {
    const context = option(options, "context"),
      handlers = option(options, "handlers"),
      settings = option(options, "settings");
    if (!(handlers instanceof JSObject)) refuse('Expected "handlers" to be an object');
    this.handlers = Handlers.of(handlers, this.isServer ? 1 : 0);
    if (this.handlers.all[On.Write] === null) refuse('Expected at least "write" callback');
    if (settings instanceof JSObject) this.limit(this.load(settings));
    this.attach(option(options, "native"));
    this.context = context;
    this.isBlocked = !this.isServer;
    this.greet();
  }

  private limit(options: JSObject): void {
    const amount = (name: Atom, least: number, otherwise: number): number => {
      const v = option(options, name);
      return typeof v !== "number" ? otherwise : Math.max(v >= 0 ? Math.trunc(Math.min(v, 4294967295)) : 0, least);
    };
    this.longestSection = this.local.longestSection;
    this.allowsPush = this.local.allowsPush !== 0;
    this.mostPings = amount("maxOutstandingPings", 0, this.mostPings);
    this.mostMemory = amount("maxSessionMemory", 1, this.mostMemory);
    this.mostFields = amount("maxHeaderListPairs", 4, this.mostFields);
    this.mostSettings = amount("maxSettings", 1, this.mostSettings);
    this.mostRejected = amount("maxSessionRejectedStreams", 0, this.mostRejected);
    this.mostInvalid = amount("maxSessionInvalidFrames", 0, this.mostInvalid);
    this.isStrict = option(options, "strictFieldWhitespaceValidation") !== false;
    const burst = amount("streamResetBurst", 1, 0),
      rate = amount("streamResetRate", 1, 0);
    if (burst > 0 && rate > 0) this.theirResets = new Allowance(burst, rate);
    const longest = option(options, "maxSendHeaderBlockLength");
    if (typeof longest === "number") this.longestBlock = Math.min(longest, 2147483647) >>> 0;
    this.wantsSingleValues = option(options, "strictSingleValueFields") !== false;
    this.padding = paddingOf(option(options, "paddingStrategy"), this.padding);
  }

  private load(options: JSObject): JSObject {
    const wished = settingsFrom(options, this.local),
      before = this.local,
      custom = customFrom(options);
    this.cork();
    addWanted(this.wanted, options);
    for (const { id, value } of custom) noteCustom(this.custom, id, value);
    this.local = this.local === before ? wished : wished.over(this.local);
    this.customToSend = custom;
    return options;
  }

  changeSettings(options: JS, pending: JS, entry: JS): void {
    this.load(E.toObject(options));
    if (!this.hears(On.LocalSettings)) return;
    queue(pending, entry);
    this.hasJustAsked = true;
    this.sendSettings();
    this.relieve();
  }

  sendPing(payload: Uint8Array, pending: JS, entry: JS): boolean {
    this.cork();
    if (!this.hears(On.Ping) || !this.mayPing) return false;
    queue(pending, entry);
    this.ping(payload);
    this.relieve();
    return true;
  }

  get those(): Exchange[] {
    return [...this.streams.values()];
  }

  stillOpen(id: u32): Exchange | null {
    const s = this.streams.get(id);
    return s === undefined || s.isClosed ? null : s;
  }

  /** Without one it has never been heard of. */
  setContext(s: Exchange, context: JS): void {
    if (context instanceof JSObject) return void (s.context = context);
    this.release(s);
    this.close(s);
  }

  letGo(s: Exchange, isUnread: boolean): boolean {
    const context = s.context;
    if (!isUnread || !(context instanceof JSObject)) return this.release(s);
    if (this.unread.length >= 2 * this.unreadAfterPruning + 16) {
      this.unread = this.unread.filter(each => each.deref() !== undefined);
      this.unreadAfterPruning = this.unread.length;
    }
    this.unread.push(new JSWeakRef(E.NO_SHAPE, context));
    return this.release(s);
  }

  forEach(f: JS, isUnread: boolean): void {
    const call = (stream: JS, isClosed: boolean): void => {
      if (stream !== undefined) quietly(() => void E.call2(f, undefined, stream, isClosed));
    };
    if (isUnread) for (const each of this.unread.slice()) call(each.deref(), true);
    else for (const s of this.those) if (!s.wasToldClosed) call(s.context, s.isClosed);
  }

  draft(purpose: Purpose, headers: JS, sensitive: JSObject | null): Draft {
    const draft = new Draft(purpose, sensitive, this.wantsSingleValues);
    draft.read(headers);
    return draft;
  }

  private isTooMuch(draft: Draft): boolean {
    return draft.bound + 5 > this.longestBlock;
  }

  private failToCompress(): void {
    this.cannotCompress = true;
    this.flushLater();
  }

  private refuse(s: Exchange, isInformational: boolean): void {
    this.tell(On.FrameError, s.value, Kind.Headers, Code.FrameSize);
    if (!this.isServer) this.reset(s, Code.Refused, false);
    else if (!isInformational) this.reset(s, Code.FrameSize, true);
  }

  private spare(s: Exchange): void {
    this.rejected++;
    this.reset(s, Code.Calm, false);
    if (this.rejected >= this.mostRejected) this.tell(On.Error, Code.Calm, this.lastId, bufferOfText("ENHANCE_YOUR_CALM"));
  }

  request(s: Exchange, args: Args): void {
    const context = args.at(1),
      options = args.at(4),
      isInformational = E.toBoolean(args.at(5));
    let waits = false;
    let ends = false;
    const prepare = (): Draft => {
      const draft = this.draft(this.isServer ? Purpose.Response : Purpose.Request, args.at(2), E.toObject(args.at(3)));
      if (!(options instanceof JSObject)) return draft;
      s.padding = paddingOf(option(options, "paddingStrategy"), s.padding);
      waits = option(options, "waitForTrailers") === true;
      const endStream = option(options, "endStream");
      if (endStream !== undefined && typeof endStream !== "boolean") invalidArgument("options.endStream", "of type boolean", endStream);
      ends = endStream === true;
      return draft;
    };
    const draft = E.attempt<Draft>(prepare, thrown => {
      if (s.state === State.Idle) this.close(s);
      throw thrown;
    });
    this.cork();
    if (s.isClosed || s.sentFinalHeaders) return;
    s.method = draft.method;
    if (context instanceof JSObject) s.context = context;
    if (!this.isServer && this.buffered > this.mostMemory * 1048576) return this.spare(s);
    if (this.isTooMuch(draft)) return this.refuse(s, isInformational);
    if (draft.isTooLong) return this.failToCompress();
    s.sentFinalHeaders = !isInformational;
    s.endsWithHeaders = ends;
    this.hasJustAsked ||= !this.isServer;
    this.sendHeaders(s, draft.fields, ends, true);
    if (ends) this.closeLocally(s);
    else s.waitsForTrailers = waits;
    this.relieve();
  }

  endWithoutTrailers(s: Exchange): void {
    s.waitsForTrailers = false;
    this.write(s, "", true, undefined, false, true);
  }

  sendTrailers(s: Exchange, headers: JS, sensitive: JS): void {
    const draft = this.draft(Purpose.Trailers, headers, E.toObject(sensitive));
    if (draft.fields.length === 0) return this.endWithoutTrailers(s);
    this.cork();
    if (!s.takesData) return;
    if (this.isTooMuch(draft) || draft.isTooLong) {
      this.tell(On.FrameError, s.value, Kind.Headers, Code.FrameSize);
      return this.reset(s, Code.FrameSize, true);
    }
    this.sendHeaders(s, draft.fields, true, false);
    this.closeLocally(s);
  }

  push(parent: u32, promised: u32, headers: JS, sensitive: JS): int {
    const draft = this.draft(Purpose.Request, headers, E.toObject(sensitive));
    this.cork();
    const s = this.streams.get(promised);
    if (s === undefined || !this.isServer || s.state !== State.Idle || this.stillOpen(parent)?.isLocal !== false)
      throw errorWithCode(realm.errorProto, "ERR_HTTP2_INVALID_STREAM", "The stream has been destroyed");
    if (draft.isTooLong) return this.failToCompress(), -1;
    this.hasJustAsked = true;
    this.sendPromise(parent, s, draft.fields);
    this.flush();
    return promised;
  }

  private fitsOneFrame(s: Exchange, chunk: JS, ends: boolean): boolean {
    const length = withBytes(chunk, bytes => bytes.length);
    return length === 0 ? ends && !s.waitsForTrailers : length <= LONGEST_DATA;
  }

  /** The state in which it has left the stream, if it has ended it, or -1 if the stream takes nothing any more */
  write(s: Exchange, data: JS, ends: boolean, callback: JS, defers: boolean, tells: boolean): int {
    // Scripts may run before all of it is out.
    const chunk =
      typeof data === "string"
        ? data.length > 16384
          ? newUint8Array(utf8(data))
          : data
        : this.writesRunScripts || corked !== null
          ? newUint8Array(withBytes(data, copyOf))
          : data;
    if (corked !== null && !this.isBlocked && !s.isWaiting && this.fitsOneFrame(s, chunk, ends)) this.cork();
    for (let at = 0, total = 1; at < total; this.relieve()) {
      if (!s.takesData) return E.isCallable(callback) && new Callback(callback).run(), -1;
      const taken = withBytes(chunk, bytes => this.offer(s, bytes.subarray(Math.min(at, (total = bytes.length))), ends));
      if (taken < 0) {
        const done = E.isCallable(callback) ? new Callback(callback) : null;
        withBytes(chunk, bytes => this.keep(s, bytes.subarray(Math.min(at, bytes.length)), done, ends))?.run();
        if (s.waiting.hasGap) this.reset(s, Code.Internal, true);
        return 0;
      }
      at += taken;
    }
    const isPutOff = defers && E.isCallable(callback);
    if (!isPutOff && E.isCallable(callback)) new Callback(callback).run();
    if (!ends) return isPutOff ? NOT_CALLED : 0;
    if (!s.waitsForTrailers) return this.closeLocally(s, tells) | (isPutOff ? NOT_CALLED : 0);
    this.wantsTrailers(s);
    return isPutOff ? NOT_CALLED : 0;
  }
}
