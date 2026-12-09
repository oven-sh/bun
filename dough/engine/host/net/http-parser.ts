"use dough";
import { latin1 } from "dough";
import { ALL_METHODS, Eof, FLUSH, Found, Messages, PRI } from "../../../bun/http/messages.ts";
import { heads } from "../../../bun/http/request-head.ts";
import { codeOf, reasonOf, Wrong } from "../../../bun/http/wrong.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Named } from "../printable.ts";
import { errorWithCode, expose, integer, specificType, strings } from "../system.ts";
import { spelledAt } from "./spellings.ts";
import { copyOf, newError, newNodeBuffer, refuseThis, typeErrorWith, withBytes } from "./shared.ts";

const enum On {
  Beginning,
  Fields,
  Head,
  Body,
  End,
}

const enum State {
  New,
  Ready,
  Removed,
  Closed,
}

const AT_A_TIME = 31;
const CONSTANTS =
  "REQUEST 1 RESPONSE 2 kOnMessageBegin 0 kOnHeaders 1 kOnHeadersComplete 2 kOnBody 3 kOnMessageComplete 4 kOnExecute 5 kOnTimeout 6 kLenientNone 0 kLenientHeaders 1 " +
  "kLenientChunkedLength 2 kLenientKeepAlive 4 kLenientTransferEncoding 8 kLenientVersion 16 kLenientDataAfterClose 32 kLenientOptionalLFAfterCR 64 " +
  "kLenientOptionalCRLFAfterChunk 128 kLenientOptionalCRBeforeLF 256 kLenientSpacesAfterChunkSize 512 kLenientHeaderValueRelaxed 1024 kLenientAll 1023";

class Connections extends Loose {
  readonly all = new Set<Parser>();
  readonly active = new Set<Parser>();

  expired(forHead: number, forAll: number): JS {
    const expired = [...this.active].filter(p => p.hasExpired(forHead, forAll));
    for (const p of expired) this.active.delete(p);
    return E.arrayOf(expired.map<JS>(p => p));
  }
}

/** What is being read. A parser that is used again reads something else. */
class Stream {
  readonly held = new Queue();
  first = "";
  fields: string[] = [];
  hasFlushed = false;

  constructor(readonly messages: Messages) {
    this.forgetFields();
  }

  forgetLimit(): void {
    this.messages.fieldsLeft = this.messages.isRequest ? -1 : Infinity;
  }

  forgetFields(): void {
    this.fields = [];
    this.messages.places = AT_A_TIME;
  }

  text(from: usize, to: usize): string {
    return latin1(this.held.waiting().subarray(from, to));
  }

  trimmed(): string[] {
    return this.fields.map((text, i) => (i % 2 === 0 ? text : withoutBlanks(text)));
  }
}

function withoutBlanks(text: string): string {
  let end = text.length;
  while (end > 0 && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)) end--;
  return end === text.length ? text : text.slice(0, end);
}

function parseError(what: Wrong, count: int): JS {
  const e = newError("Parse Error");
  e.append("bytesParsed", count, P.All);
  e.append("code", codeOf(what), P.All);
  e.append("reason", reasonOf(what), P.All);
  return e;
}

class Parser extends Loose {
  private state = State.New;
  private stream: Stream | null = null;
  private connections: Connections | null = null;
  private input: JS = undefined;
  private hasHead = false;
  private hasBegun = false;
  private pinned: E.Block | null = null;
  /** 0 between messages */
  private start: number = 0;

  get isClosed(): boolean {
    return this.state === State.Closed;
  }

  get isIdle(): boolean {
    return !this.isClosed && (this.start === 0 || !this.hasBegun);
  }

  get isHeadComplete(): boolean {
    return this.hasHead;
  }

  get duration(): number {
    return this.start === 0 ? 0 : performance.now() - this.start;
  }

  hasExpired(forHead: number, forAll: number): boolean {
    const shorter = forAll > 0 && forHead > forAll ? forAll : forHead;
    const longer = forAll > 0 && forHead > forAll ? forHead : forAll;
    return !this.isClosed && ((longer > 0 && this.duration > longer) || (shorter > 0 && this.duration > shorter && !this.hasHead));
  }

  private list(): void {
    const connections = this.connections;
    if (connections === null) return;
    connections.all.delete(this);
    connections.active.delete(this);
    if (this.state === State.Removed) return;
    connections.all.add(this);
    if (this.start !== 0) connections.active.add(this);
  }

  close(): void {
    this.state = State.Closed;
    this.stream = null;
  }

  retire(): void {
    if (this.state !== State.Ready) return;
    this.state = State.Removed;
    this.stream = null;
    this.list();
  }

  initialize(args: Args): void {
    const type = E.toInt32(args.at(0));
    const most = args.at(2);
    const lenient = args.at(3);
    const connections = args.at(4);
    if (this.isClosed) return;
    if (type !== 1 && type !== 2) throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "type" argument is invalid. Received ' + specificType(args.at(0)));
    if (connections != null && !(connections instanceof Connections)) return;
    this.connections = connections ?? null;
    const isFlags = typeof lenient === "number" && (lenient | 0) === lenient;
    this.stream = new Stream(new Messages(type === 1, isFlags ? E.toInt32(lenient) & 2047 : 0, typeof most === "number" && most >= 1 ? Math.min(Math.trunc(most), 0x3fffffff) : heads.most));
    this.state = State.Ready;
    this.hasHead = this.hasBegun = false;
    if (connections != null) this.begin();
  }

  /** There is a time for the first request to come in. */
  begin(): void {
    this.start = performance.now();
    this.list();
  }

  pause(yes: boolean): void {
    if (yes) this.stream?.messages.pause();
    else this.stream?.messages.resume();
  }

  currentBuffer(): JS {
    return newNodeBuffer(this.input === undefined ? new Uint8Array(0) : withBytes(this.input, copyOf));
  }

  /** Null if there is none, or if looking for it has put an end to the stream. */
  private callback(on: On, stream: Stream): JSObject | null {
    const f = this.getProp(on);
    return this.stream === stream && f instanceof JSObject && E.isCallable(f) ? f : null;
  }

  private flush(stream: Stream): void {
    const f = this.callback(On.Fields, stream);
    if (f === null) return;
    E.call2(f, this, strings(stream.trimmed()), stream.messages.isRequest ? stream.first : "");
    stream.hasFlushed = true;
    if (stream.messages.isRequest) stream.first = "";
  }

  private gotName(stream: Stream): void {
    if (stream.messages.fieldsLeft >= 0) return this.flush(stream), stream.forgetFields();
    stream.messages.fieldsLeft = Infinity;
    const most = this.getProp("maxHeaderPairs");
    if (typeof most === "number" && most > 0) stream.messages.fieldsLeft = Math.trunc(most / 2);
  }

  private gotField(stream: Stream): void {
    const { nameStart, nameEnd, from, to } = stream.messages;
    stream.fields.push(spelledAt(stream.held.waiting(), nameStart, nameEnd), stream.text(from, to));
  }

  private gotHead(stream: Stream): void {
    this.hasHead = true;
    const f = this.callback(On.Head, stream);
    if (f === null) return;
    const hasFlushed = stream.hasFlushed;
    if (hasFlushed) this.flush(stream);
    if (this.stream !== stream) return;
    const { isRequest, major, minor, method, status, isUpgrade, keepsAlive, hasBadText } = stream.messages;
    const fields = hasFlushed ? undefined : strings(stream.trimmed());
    stream.forgetFields();
    stream.forgetLimit();
    const list: JS[] = isRequest
      ? [major, minor, fields, method, hasFlushed ? undefined : stream.first, undefined, undefined, isUpgrade, keepsAlive]
      : [major, minor, fields, undefined, undefined, status, hasBadText ? "" : stream.first, isUpgrade, keepsAlive];
    const answer = E.toInt32(E.callWith(f, this, list));
    if (answer === 1 || answer === 2) stream.messages.skipBody(answer === 2);
    else if (answer !== 0) stream.messages.wrong = answer === 21 ? Wrong.PausedAfterHead : Wrong.HeadCompleteCallback;
  }

  private gotEnd(stream: Stream): void {
    this.start = 0;
    this.list();
    if (stream.fields.length > 0) this.flush(stream);
    stream.forgetFields();
    const f = this.callback(On.End, stream);
    if (f !== null) E.call0(f, this);
  }

  private tell(found: Found, stream: Stream): void {
    const { from, to } = stream.messages;
    if (found === Found.Field) return this.gotField(stream);
    if (found === Found.Name) return this.gotName(stream);
    if (found === Found.Head) return this.gotHead(stream);
    if (found === Found.End) return this.gotEnd(stream);
    if (found === Found.FirstText) return void (stream.first = stream.text(from, to));
    if (found === Found.MoreOfValue) return void stream.fields.push((stream.fields.pop() ?? "") + stream.text(from, to));
    if (found === Found.Body) {
      const f = this.callback(On.Body, stream);
      if (f !== null) E.call1(f, this, newNodeBuffer(copyOf(stream.held.waiting().subarray(from, to))));
      return;
    }
    this.hasHead = false;
    this.hasBegun = true;
    stream.first = "";
    stream.forgetLimit();
    this.begin();
    const f = this.callback(On.Beginning, stream);
    if (f !== null) E.call0(f, this);
  }

  private static blameFor(found: Found): Wrong {
    if (found === Found.Beginning) return Wrong.MessageBeginCallback;
    return found === Found.Head ? Wrong.HeadCompleteCallback : found === Found.End ? Wrong.MessageCompleteCallback : Wrong.Callback;
  }

  /** What follows where it has stopped is for the script to bring again. */
  private stop(stream: Stream, before: usize): int {
    const count = Math.max(stream.messages.position - before, 0);
    const kept = stream.held.waiting().slice(0, stream.messages.position);
    stream.held.clear();
    stream.held.add(kept.subarray(stream.messages.done()));
    return count;
  }

  private read(stream: Stream, before: usize, size: usize): JS {
    for (;;) {
      const found = stream.messages.next(stream.held.waiting());
      if (found === Found.Nothing && stream.messages.hasSwitched) return this.stop(stream, before);
      if (found === Found.Nothing) {
        stream.held.drop(stream.messages.done());
        return size;
      }
      if (found !== Found.Body || stream.messages.to < stream.held.length || stream.messages.isBodyOver) this.pin();
      const wasPaused = stream.messages.wrong === Wrong.Paused;
      if (found !== Found.Failure) {
        E.attempt(
          () => this.tell(found, stream),
          thrown => {
            stream.messages.wrong = Parser.blameFor(found);
            throw thrown;
          },
        );
      }
      if (this.stream !== stream) return size;
      const wrong = stream.messages.wrong;
      if (found !== Found.Failure && (wasPaused || wrong === Wrong.Nothing || wrong === Wrong.Paused)) continue;
      const count = this.stop(stream, before);
      return stream.messages.isUpgrade ? count : parseError(wrong, count);
    }
  }

  /** What a script can take away in spite of that is copied. */
  private pin(): void {
    const input = this.input;
    if (this.pinned !== null || !(input instanceof E.BufferView)) return;
    if (input.block.isResizable || input.block.isPinned()) this.input = this.currentBuffer();
    (this.pinned = input.block).pins++;
  }

  private letGo(): void {
    if (this.pinned !== null) this.pinned.pins--;
    this.pinned = null;
    this.input = undefined;
  }

  private expectInitialized(): void {
    if (this.state === State.New) throw errorWithCode(realm.errorProto, "ERR_INVALID_STATE", "HTTPParser is not initialized");
  }

  execute(input: JS): JS {
    if (!(input instanceof E.BufferView)) return undefined;
    this.expectInitialized();
    const size = withBytes(input, bytes => bytes.length);
    const stream = this.stream;
    if (stream === null) return this.isClosed ? undefined : size;
    if (this.input !== undefined) E.throwType("HTTPParser.execute is not reentrant");
    if (stream.messages.wrong !== Wrong.Nothing) return stream.messages.isUpgrade ? size : parseError(stream.messages.wrong, size);
    if (input.block.isDetached) E.throwType("Buffer is detached");
    const before = stream.held.length;
    withBytes(input, bytes => stream.held.add(bytes));
    if (stream.held.hasGap) {
      this.close();
      E.throwRange("Out of memory");
    }
    this.input = input;
    const result = E.attempt<JS>(
      () => this.read(stream, before, size),
      thrown => {
        this.letGo();
        throw thrown;
      },
    );
    this.letGo();
    return result;
  }

  finish(): JS {
    this.expectInitialized();
    const stream = this.stream;
    if (stream === null) return undefined;
    const eof = stream.messages.finish();
    if (eof === Eof.Completes) this.gotEnd(stream);
    return eof === Eof.CutsShort && !stream.messages.isUpgrade ? parseError(Wrong.UnexpectedEof, 0) : undefined;
  }
}

function defineConnections(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, arity: u8, body: Own<(c: Connections, args: Args) => JS>): void =>
    proto.append(name, E.newNative(name, arity, (self, args) => (self instanceof Connections ? body(self, args) : undefined)), P.All);
  act("all", 0, c => E.arrayOf([...c.all].map<JS>(p => p)));
  act("idle", 0, c => E.arrayOf([...c.all].filter(p => p.isIdle).map<JS>(p => p)));
  act("active", 0, c => E.arrayOf([...c.active].map<JS>(p => p)));
  act("expired", 2, (c, args) => c.expired(E.toInt32(args.at(0)) >>> 0, E.toInt32(args.at(1)) >>> 0));
  E.tag(proto, "ConnectionsList");
  const shape = E.rootShape(proto);
  return E.constructor("ConnectionsList", 0, proto, (self, args, newTarget) => (newTarget === undefined ? undefined : new Connections(E.shapeFor(newTarget, () => shape))));
}

function defineParser(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, arity: u8, body: Own<(p: Parser, args: Args) => JS>): void =>
    proto.append(name, E.newNative(name, arity, (self, args) => body(self instanceof Parser ? self : refuseThis("HTTPParser", self), args)), P.All);
  act("close", 0, p => void p.close());
  act("free", 0, p => undefined);
  act("remove", 0, p => void p.retire());
  act("execute", 0, (p, args) => p.execute(args.at(0)));
  act("finish", 0, p => p.finish());
  act("initialize", 0, (p, args) => void p.initialize(args));
  act("pause", 0, p => void p.pause(true));
  act("resume", 0, p => void p.pause(false));
  act("consume", 0, p => undefined);
  act("unconsume", 0, p => undefined);
  act("getCurrentBuffer", 0, p => (p.isClosed ? undefined : p.currentBuffer()));
  act("duration", 0, p => (p.isClosed ? undefined : p.duration));
  act("headersCompleted", 0, p => (p.isClosed ? undefined : p.isHeadComplete));
  E.tag(proto, "HTTPParser");
  const shape = E.rootShape(proto);
  const c = E.constructor("HTTPParser", 0, proto, (self, args, newTarget) => (newTarget === undefined ? undefined : new Parser(E.shapeFor(newTarget, () => shape))));
  const pairs = CONSTANTS.split(" ");
  for (let i = 0; i < pairs.length; i += 2) c.create(E.keyOfString(pairs[i]), E.toNumber(pairs[i + 1]));
  return c;
}

class Binding extends Named {
  nativeName(): string {
    return "ProcessBindingHTTPParser";
  }
}

export function defineHttpParser(into: JSObject): void {
  expose(into, "httpParser", 0, () => {
    const all = new Binding(realm.objectShape);
    all.create("methods", strings(ALL_METHODS.filter((name, i) => i < PRI || i > FLUSH)));
    all.create("allMethods", strings(ALL_METHODS));
    all.create("HTTPParser", defineParser());
    all.create("ConnectionsList", defineConnections());
    return all;
  });
  expose(into, "longestHead", 0, () => heads.most);
  expose(into, "setLongestHead", 1, (self, args) => void (heads.most = integer(args.at(0), "maxHeaderSize", 1, 9007199254740991)));
}
