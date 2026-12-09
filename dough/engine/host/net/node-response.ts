"use dough";
import { fixed, identityHash, isSameWord, latin1 } from "dough";
import { Name, scanFields, SET_COOKIE } from "../../../bun/http/fields.ts";
import { scanTrailers } from "../../../bun/http/node-head.ts";
import { addHead, Reply } from "../../../bun/http/node-replies.ts";
import { Pause } from "../../../bun/http/node-server.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { KeepAlive } from "../../../bun/net/poller.ts";
import { Loan, Socket } from "../../../bun/net/socket.ts";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { encodingIn } from "../buffers.ts";
import { onOneLine } from "../console.ts";
import { checkpoint } from "../loop.ts";
import { errorWithCode, invalidArgument, specificType, strings } from "../system.ts";
import { encode, Encoding } from "../text.ts";
import { Link } from "./node-socket.ts";
import { ServerObject } from "./serve.ts";
import { Handler, isBinary, newNodeBuffer, newUint8Array, typeErrorWith, withBytes } from "./shared.ts";
import { spelledAt } from "./spellings.ts";
import { eachGlobal, former, withGlobal } from "../renewal.ts";

/** An object of that shape has got the property for a field that is spelled so. */
class Step implements Value {
  constructor(
    readonly from: E.Shape,
    readonly spelled: string,
    readonly key: Atom,
    /** Since when `Object.prototype` has no such property: see `keyEpochs` */
    readonly epoch: u32,
  ) {}
}

const NO_STEP = new Step(E.NO_SHAPE, "", "", 0);
const steps = fixed<Step>(256, NO_STEP);
let usualFields: u32 = 4;
withGlobal(() => void steps.fill(NO_STEP));

const epochOf = (key: Atom): u32 => E.keyEpochs[E.hashOfName(key) & (E.KINDS_OF_KEYS - 1)];

function keyFor(spelled: string, made: JSObject): Atom | null {
  const from = made.shape, at = (from.hash ^ identityHash(spelled)) & 255;
  if (steps[at].from === from && isSameWord(steps[at].spelled, spelled) && steps[at].epoch === epochOf(steps[at].key)) return steps[at].key;
  const name = Name.of(spelled), key = E.keyOfString(name?.lower ?? lowered(spelled));
  if (name === SET_COOKIE || typeof key !== "string" || E.isNumericKey(key)) return null;
  if (from.find(key) >= 0 || realm.objectProto.shape.find(key) >= 0) return null;
  E.consult(made, null, key);
  if (!from.isDict) steps[at] = new Step(from, spelled, key, epochOf(key));
  return key;
}

/** The numbers are those of `NodeHTTPResponseFlags` in internal/http. */
export const enum Is {
  Closed = 1,
  Complete = 2,
  Ended = 4,
  InListener = 8,
  Current = 16,
  Pending = 32,
  /** What it is given waits for its turn. */
  Holding = 64,
  /** It has been answered, and nobody reads its body. */
  Parked = 128,
  ThrownWhileQueued = 256,
}

const enum Body {
  None = 0,
  Pending = 2,
  Done = 4,
  Aborted = 8,
}

const enum Event {
  None,
  Abort,
  Timeout,
  Parsed,
}

const NOTHING = new Uint8Array(0);
export const duties = { count: 0 };

class Duty {
  private readonly keep = new KeepAlive();
  private isOn = false;

  set(yes: boolean): void {
    if (yes !== this.isOn) duties.count += yes ? 1 : -1;
    this.isOn = yes;
    this.keep.set(yes);
  }
}

const LEAST_LENT = 16384;

class Sender extends E.Borrower {
  constructor(
    block: E.Block,
    private readonly socket: Socket,
  ) {
    super(block);
  }

  copyNow(): void {
    this.socket.buyOut();
  }
}

class Pinned extends Loan {
  private constructor(
    private readonly block: E.Block,
    private readonly upTo: usize,
    private readonly length: usize,
    /** In place of a pin, where no `ArrayBuffer` has been made yet */
    private readonly sender: Sender | null,
  ) {
    super();
  }

  static of(v: JS, socket: Socket): Loan | null {
    if (!(v instanceof E.TypedArray) || v.byteLength <= LEAST_LENT || !v.block.staysIfPinned()) return null;
    return new Pinned(v.block, v.offset + v.byteLength, v.byteLength, v.hasBuffer ? null : new Sender(v.block, socket));
  }

  get size(): usize {
    return this.length;
  }

  begin(): void {
    if (this.sender === null) return void this.block.pins++;
    this.block.isBorrowed = true;
    E.borrowers.add(this.sender);
  }

  last(count: usize): View<Uint8Array> {
    const isThere = this.upTo <= this.block.bytes.length && count <= this.upTo;
    return this.block.bytes.subarray(isThere ? this.upTo - count : 0, isThere ? this.upTo : 0);
  }

  end(): void {
    if (this.sender === null) this.block.pins--;
    else E.borrowers.delete(this.sender);
  }
}

let responseShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(responseShape, (responseShape = it)), () => E.NO_SHAPE);

function fail(code: string, message: string): never {
  throw errorWithCode(realm.errorProto, code, message);
}

export function report(thrown: JS): undefined {
  E.host.report(thrown);
}

function encodingNamed(v: JS): int {
  const usual = encodingIn(v);
  if (usual >= 0 || typeof v !== "string") return usual;
  const name = lowered(v);
  return name === "buffer" ? Encoding.Utf8 : name === "utf-16le" || name === "ucs-2" ? Encoding.Utf16 : encodingIn(name);
}

function expectChunk(chunk: JS): JS {
  if (typeof chunk === "string" || chunk == null || isBinary(chunk)) return chunk;
  if (chunk instanceof E.StringObject) return E.toStr(chunk);
  invalidArgument("chunk", "of type string or an instance of Buffer or Uint8Array", chunk);
}

function expectCallback(f: JS): void {
  if (f !== undefined && !E.isCallable(f)) invalidArgument("callback", "of type function", f);
}

/** What `withBytes` takes */
export function encoded(given: JS, encoding: JS): JS {
  if (given == null) return "";
  const chunk = expectChunk(given);
  if (encoding === undefined || !E.toBoolean(encoding)) return chunk;
  const name = encoding instanceof E.StringObject ? E.toStr(encoding) : encoding;
  const how = encodingNamed(name);
  if (how < 0) throw typeErrorWith("ERR_UNKNOWN_ENCODING", "Unknown encoding: " + (typeof name === "string" ? name : onOneLine(name)));
  if (how === Encoding.Utf8 || isBinary(chunk)) return chunk;
  const text = E.toStr(chunk);
  E.byteCount(text.length * 2);
  return newUint8Array(encode(text, how as Encoding));
}

function whole(v: JS): u32 {
  return v === undefined ? 0 : E.toInt32(v) >>> 0;
}

const enum Part {
  Information,
  Head,
  EndOfHead,
  Trailers,
  Chunk,
  LastChunk,
}

class Held {
  constructor(
    readonly part: Part,
    readonly bytes: Uint8Array,
    readonly says: u32,
    /** In place of `bytes`. It is pinned. */
    readonly given: E.TypedArray | null,
  ) {}
}

function unpin(all: Held[] | null): null {
  if (all !== null) for (const { given } of all) if (given !== null) given.block.pins--;
  return null;
}

function toLatin1(text: string): string {
  let at = 0;
  while (at < text.length && text.charCodeAt(at) < 256) at++;
  if (at === text.length) return text;
  let all = text.slice(0, at);
  for (; at < text.length; at++) all += text.charCodeAt(at) < 256 ? text[at] : "?";
  return all;
}

/** What a request and its response of node:http have in common */
export class NodeResponse extends Loose {
  is: u16;
  onAbort: Handler | null = null;
  onRoom: Handler | null = null;
  onData: Handler | null = null;
  written: number = 0;
  trailers: Uint8Array | null = null;
  private body: Body;
  private held: Held[] | null = null;
  private heldBytes: int = 0;
  private hasFlushedHead = false;
  private readonly keep = new Duty();
  private readonly keepForBody = new Duty();

  constructor(
    private link: Link | null,
    private fields: Uint8Array | null,
    hasBody: boolean,
    isCurrent: boolean,
    readonly server: ServerObject,
  ) {
    super(responseShape);
    this.is = Is.InListener | Is.Pending | (isCurrent ? Is.Current : Is.Holding);
    this.body = hasBody ? Body.Pending : Body.None;
    this.keep.set(true);
    if (hasBody) this.keepForBody.set(true);
  }

  private isAny(what: u32): boolean {
    return (this.is & what) !== 0;
  }

  /** While it is open */
  private reader(): Link | null {
    return this.isAny(Is.Closed) ? null : this.link;
  }

  /** If it is its turn, too */
  writer(): Link | null {
    return this.isAny(Is.Current) && !this.isClosing ? this.reader() : null;
  }

  get isClosing(): boolean {
    return this.isAny(Is.Closed) || (!this.isAny(Is.Complete | Is.Ended) && this.link?.closesSoon === true);
  }

  get flagsToShow(): u32 {
    return this.isClosing ? this.is | Is.Closed : this.is;
  }

  unless(what: u32): NodeResponse | null {
    return this.isAny(what) ? null : this;
  }

  get bodyState(): int {
    return this.body;
  }

  get backlog(): int {
    return this.isAny(Is.Complete | Is.Closed) ? 0 : this.isAny(Is.Holding) ? this.heldBytes : (this.link?.unsealed ?? 0);
  }

  private get holds(): boolean {
    return (this.is & (Is.Holding | Is.Closed | Is.Complete)) === Is.Holding;
  }

  private hold(part: Part, bytes: Uint8Array, says: u32 = 0): void {
    (this.held ??= []).push(new Held(part, bytes.slice(), says, null));
    this.heldBytes += bytes.length;
  }

  // ── how long it counts as pending ──

  private leaveBody(to: Body): boolean {
    if (this.body !== Body.Pending) return false;
    this.reader()?.forgetReader(this);
    this.body = to;
    this.updateParked();
    this.keepForBody.set(false);
    return true;
  }

  updateParked(): void {
    const link = this.link;
    const isPending = this.body === Body.Pending;
    const isParked = isPending && this.isAny(Is.Complete) && link !== null && link.isWaitingForReader && link.backlog === 0;
    if (isParked === this.isAny(Is.Parked)) return;
    this.is = isParked ? this.is | Is.Parked : this.is & ~Is.Parked;
    this.server.parked += isParked ? 1 : -1;
    this.keepForBody.set(isPending && !isParked);
    if (isParked) link?.park(true);
  }

  private get isStillPending(): boolean {
    if (this.isAny(Is.Closed)) return false;
    return !this.isAny(Is.Ended) || this.body === Body.Pending || !this.isAny(Is.Complete);
  }

  settleIfDone(): void {
    if (!this.isAny(Is.Pending) || this.isStillPending) return;
    this.is &= ~Is.Pending;
    this.onData = this.held = unpin(this.held);
    this.leaveBody(this.isAny(Is.Closed) ? Body.Aborted : Body.Done);
    this.keep.set(false);
    this.server.completed();
  }

  complete(): void {
    if (this.isAny(Is.Complete)) return;
    this.is |= Is.Complete;
    this.keep.set(false);
    if (this.body === Body.Pending) this.updateParked();
    this.settleIfDone();
  }

  stopReadingIfUseless(): void {
    const isUseless = this.isAny(Is.Closed) || (this.isAny(Is.Ended) && this.onData === null);
    if (isUseless && this.leaveBody(this.isAny(Is.Closed) ? Body.Aborted : Body.Done)) this.settleIfDone();
  }

  markClosed(): void {
    this.is |= Is.Closed;
    this.leaveBody(Body.Aborted);
  }

  /** The next response has it, or the socket itself. */
  loseConnection(): void {
    const isUnfinished = this.isAny(Is.Pending);
    if (isUnfinished) this.link?.forgetReader(this);
    this.link = null;
    this.is &= ~Is.Current;
    if (!isUnfinished) return;
    this.markClosed();
    if (this.isAny(Is.Ended)) this.complete();
    else this.settleIfDone();
  }

  // ── what happens to the connection ──

  private tellData(handler: Handler | null, chunk: JS, isLast: boolean, event: Event): void {
    if (isLast && event === Event.None && this.body === Body.Pending) {
      this.body = Body.Done;
      this.updateParked();
    }
    if (handler !== null) {
      handler.call(undefined, chunk, isLast, event, 3, report);
      checkpoint();
    }
    if (!isLast) return;
    this.keepForBody.set(false);
    this.settleIfDone();
  }

  received(bytes: Uint8Array, isLast: boolean): void {
    const handler = this.onData;
    if (bytes.length > 0 || !isLast) this.tellData(handler, bytes.length === 0 ? undefined : newNodeBuffer(bytes.slice()), false, Event.None);
    if (isLast) this.tellData(handler, undefined, true, Event.None);
  }

  parsed(): void {
    if (this.reader() !== null) this.tellData(this.onData, undefined, false, Event.Parsed);
  }

  aborted(): void {
    if (!this.isAny(Is.Complete)) {
      this.markClosed();
      this.onAbort?.call(this, Event.Abort, undefined, undefined, 1, report);
      this.onAbort = null;
      checkpoint();
      this.tellData(this.onData, undefined, true, Event.Abort);
      if (this.isAny(Is.Ended)) this.complete();
    }
    this.link = null;
    this.settleIfDone();
  }

  drained(): void {
    const link = this.reader();
    if (link === null || (link.backlog > 0 && !this.isAny(Is.Complete))) return;
    link.wantsRoom = false;
    if (this.isAny(Is.Complete)) return;
    if (this.isAny(Is.Ended)) this.complete();
    const handler = this.onRoom;
    this.onRoom = null;
    handler?.call(undefined, this.written, undefined, undefined, 1, report);
    checkpoint();
  }

  /** The promise of the handler of the request is settled. */
  concluded(hasFailed: boolean): void {
    this.stopReadingIfUseless();
    if (this.isAny(Is.Complete) || this.isClosing) return;
    this.onAbort = null;
    this.leaveBody(Body.Done);
    const link = this.writer();
    if (link !== null && hasFailed) {
      if ((link.reply & Reply.HasStatus) === 0) link.fail500();
      link.endParts(false);
    } else if (link !== null) {
      link.wantsRoom = false;
      if ((link.reply & Reply.IsPending) !== 0) link.endBare(false);
    }
    this.complete();
  }

  /** The handler of the request has thrown. */
  breakOff(): void {
    if (!this.isAny(Is.Current)) return void (this.is |= Is.ThrownWhileQueued);
    if (this.isAny(Is.Ended)) return;
    const link = this.isAny(Is.Complete) ? null : this.writer();
    if (link !== null && (link.reply & Reply.IsPending) !== 0) {
      if ((link.reply & Reply.HasStatus) !== 0) link.endBare(true);
      else if (link.backlog === 0) link.endParts(true);
      else link.giveUpReply();
    }
    this.is |= Is.Ended;
    this.complete();
  }

  dispatched(isAwaited: boolean): void {
    const link = this.link;
    if (link !== null && !isAwaited && (this.isAny(Is.Complete) || (link.reply & Reply.IsPending) === 0)) this.stopReadingIfUseless();
  }

  // ── the request ──

  setOnData(f: JS): void {
    if (f == null || this.isAny(Is.Closed) || this.body !== Body.Pending) {
      this.onData = null;
      if (this.leaveBody(Body.Done)) this.settleIfDone();
      return;
    }
    this.onData = E.isCallable(f) ? new Handler(f) : null;
    this.link?.setReader(this);
  }

  pause(): boolean {
    const link = this.reader();
    if (link === null || (this.isAny(Is.Complete | Is.Ended) && this.body !== Body.Pending)) return false;
    link.pauseReads(Pause.Body);
    this.updateParked();
    return true;
  }

  private readOn(): void {
    this.reader()?.resumeReads(Pause.Body);
    if (this.isAny(Is.Parked)) this.updateParked();
  }

  resume(): boolean {
    this.readOn();
    return this.reader() !== null && !this.isAny(Is.Complete | Is.Ended);
  }

  tellWhenParsed(): boolean {
    return this.reader()?.tellWhenParsed() === true;
  }

  takeRawFields(): JS {
    const bytes = this.fields;
    this.fields = null;
    if (bytes === null) return undefined;
    const all: string[] = [];
    scanFields(
      bytes,
      0,
      (at, colon, start, end) => (all.push(spelledAt(bytes, at, colon), latin1(bytes.subarray(start, end))), false),
    );
    return strings(all);
  }

  /** Undefined if there is more to it than one property for each */
  fieldsAsObject(): JS {
    const bytes = this.fields;
    if (bytes === null) return undefined;
    const made = new E.PlainObject(realm.objectShape, usualFields);
    let isPlain = true;
    scanFields(bytes, 0, (at, colon, start, end) => {
      const key = keyFor(spelledAt(bytes, at, colon), made);
      if (key !== null) made.append(key, latin1(bytes.subarray(start, end)), P.All);
      return !(isPlain = key !== null);
    });
    usualFields = Math.min(Math.max((made.shape.count + 1) & ~1, 4), 32);
    return isPlain ? made : undefined;
  }

  takeTrailers(isLenient: boolean): JS {
    const bytes = this.trailers;
    this.trailers = null;
    if (bytes === null) return undefined;
    const all: string[] = [];
    const count = scanTrailers(
      bytes,
      isLenient,
      (at, colon, start, end) => void (all.length < 398 && all.push(latin1(bytes.subarray(at, colon)), latin1(bytes.subarray(start, end)))),
    );
    return count === 0 ? undefined : strings(all);
  }

  // ── the response ──

  private static expectPending(link: Link): void {
    if ((link.reply & Reply.IsPending) === 0) fail("ERR_HTTP_HEADERS_SENT", "Stream is already ended");
  }

  /** Names and values by turns */
  private static textsOf(fields: JS): E.JSArray {
    if (!(fields instanceof E.JSArray)) return strings([]);
    if (fields.isSimple() && fields.elems.every(v => typeof v === "string")) return fields;
    return strings(E.listFrom(fields).map(v => toLatin1(E.toStr(v))));
  }

  writeHead(status: JS, message: JS, fields: JS, usual: JS, seconds: JS): void {
    const code = status === undefined ? 200 : Math.min(Math.max(E.toInt32(status), 100), 999);
    const text = message == null ? "" : toLatin1(E.toStr(message));
    const which = whole(usual);
    const timeout = whole(seconds);
    const texts = NodeResponse.textsOf(fields);
    if (this.isAny(Is.Complete | Is.Ended)) fail("ERR_STREAM_ALREADY_FINISHED", "Stream is already ended");
    if (this.isClosing) return;
    const link = this.writer();
    if (link !== null) NodeResponse.expectPending(link);
    const hasHead = link !== null ? (link.reply & Reply.HasStatus) !== 0 : this.held?.some(each => each.part === Part.Head) === true;
    if (hasHead) fail("ERR_HTTP_HEADERS_SENT", "Stream already started");
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c < 32 && c !== 9) || c === 127) throw typeErrorWith("ERR_INVALID_CHAR", "Invalid character in statusMessage");
    }
    const field = (i: int): string => {
      const v = texts.elems[i];
      return typeof v === "string" ? v : "";
    };
    if (link !== null) return link.gotHead(addHead(link.socket.out, code, text, texts.elems.length, field, which, timeout));
    if (!this.holds) return;
    const out = new Queue();
    const says = addHead(out, code, text, texts.elems.length, field, which, timeout);
    this.hold(Part.Head, out.waiting(), says);
  }

  private expectLength(data: JS, expected: JS, isLast: boolean): void {
    if (typeof expected !== "number") return;
    const total = this.written + withBytes(data, bytes => bytes.length);
    const most = Math.max(Math.trunc(expected), 0) || 0;
    if (isLast ? total === most : total <= most) return;
    fail(
      "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
      "Response body's content-length of " + total + " byte(s) does not match the content-length of " + most + " byte(s) set in header",
    );
  }

  private writable(): Link | null {
    if (this.isAny(Is.Complete | Is.Ended)) fail("ERR_STREAM_WRITE_AFTER_END", "Stream already ended");
    const link = this.writer();
    if (link !== null && (link.reply & Reply.IsPending) === 0) fail("ERR_STREAM_WRITE_AFTER_END", "Stream already ended");
    return link;
  }

  /** It answers like a socket that has taken nothing. */
  private holdChunk(data: JS, isLast: boolean): JS {
    const before = this.heldBytes;
    if (data instanceof E.TypedArray && data.byteLength > 0 && data.block.staysIfPinned()) {
      data.block.pins++;
      (this.held ??= []).push(new Held(isLast ? Part.LastChunk : Part.Chunk, new Uint8Array(0), 0, data));
      this.heldBytes += data.byteLength;
    } else {
      withBytes(data, bytes => this.hold(isLast ? Part.LastChunk : bytes.length === 0 ? Part.EndOfHead : Part.Chunk, bytes));
    }
    const length = this.heldBytes - before;
    this.written += length;
    if (isLast) this.is |= Is.Ended;
    return -length - 1;
  }

  private send(data: JS, callback: JS, expected: JS): JS {
    const link = this.writable();
    if (link === null && (!this.holds || this.isClosing)) return 0;
    this.expectLength(data, expected, false);
    if (link === null) return this.holdChunk(data, false);
    link.socket.buyOut();
    link.socket.offer = Pinned.of(data, link.socket);
    const length = withBytes(data, bytes => (link.write(bytes), bytes.length));
    link.socket.offer = null;
    this.written += length;
    if (link.backlog === 0) {
      link.wantsRoom &&= this.onRoom !== null;
      return length;
    }
    if (callback !== undefined) this.onRoom = new Handler(callback);
    link.wantsRoom ||= callback !== undefined || length > 16384;
    return -Math.max(length, 1);
  }

  /** After the last of it has been put. Whether all of it is out */
  private conclude(link: Link): boolean {
    this.onAbort = null;
    this.is |= Is.Ended;
    link.finish();
    if (!link.isGone && link.backlog > 0) return (link.wantsRoom = true), false;
    this.complete();
    return true;
  }

  private sendLast(data: JS, expected: JS): JS {
    const link = this.writable();
    if (link === null && (!this.holds || this.isClosing)) return undefined;
    this.expectLength(data, expected, true);
    if (link === null) return this.holdChunk(data, true);
    this.readOn();
    link.socket.buyOut();
    const length = withBytes(data, bytes => (link.endReply(bytes), bytes.length));
    this.written += length;
    return this.conclude(link) ? length : -length - 1;
  }

  write(args: Args): JS {
    expectCallback(args.at(2));
    return this.send(encoded(args.at(0), args.at(1)), args.at(2), args.at(3));
  }

  end(args: Args): JS {
    expectCallback(args.at(2));
    return this.sendLast(encoded(args.at(0), args.at(1)), args.at(3));
  }

  private expectOpen(): void {
    if (this.isAny(Is.Complete | Is.Closed)) fail("ERR_STREAM_ALREADY_FINISHED", "Stream is already ended");
  }

  writeHeadAndEnd(args: Args): JS {
    const chunk = expectChunk(args.at(3));
    this.expectOpen();
    const data = encoded(chunk, args.at(4));
    this.expectLength(data, args.at(5), true);
    this.writeHead(args.at(0), args.at(1), args.at(2), args.at(6), args.at(7));
    return this.sendLast(data, undefined);
  }

  writeHeadAndWrite(args: Args): JS {
    const chunk = expectChunk(args.at(3));
    expectCallback(args.at(5));
    this.expectOpen();
    const data = encoded(chunk, args.at(4));
    this.expectLength(data, args.at(6), false);
    this.writeHead(args.at(0), args.at(1), args.at(2), args.at(7), args.at(8));
    const result = this.send(data, args.at(5), undefined);
    this.writer()?.flushUnlessParsing();
    return result;
  }

  /** Undefined if there is something to complain about, which is left to `writeHeadAndEnd` */
  writeWhole(args: Args): JS {
    const chunk = args.at(3);
    const isUsual = (typeof chunk === "string" || chunk == null || isBinary(chunk)) && args.at(4) == null && args.at(5) === undefined;
    return isUsual && (this.is & (Is.Complete | Is.Closed | Is.Ended | Is.Current)) === Is.Current ? this.writeHeadAndEnd(args) : undefined;
  }

  private sendAhead(bytes: Uint8Array): void {
    if (this.isAny(Is.Complete | Is.Ended) || this.isClosing) return;
    const link = this.writer();
    if (link === null) return this.holds ? this.hold(Part.Information, bytes) : undefined;
    link.writeRaw(bytes);
  }

  inform(chunk: JS, encoding: JS): void {
    if (chunk == null) return;
    const data = encoded(chunk, encodingNamed(encoding) < 0 ? undefined : encoding);
    const link = this.isAny(Is.Complete | Is.Ended) ? null : this.writer();
    if (link !== null) NodeResponse.expectPending(link);
    withBytes(data, bytes => this.sendAhead(bytes));
  }

  setTrailers(trailers: string): void {
    if (trailers === "" || this.isAny(Is.Complete | Is.Ended) || this.isClosing) return;
    const link = this.writer();
    if (link !== null) link.trailers = toLatin1(trailers);
    else if (this.holds) this.hold(Part.Trailers, encode(toLatin1(trailers), Encoding.Latin1));
  }

  flushHead(): void {
    const link = this.writer();
    link?.flushHead();
    if (link !== null) this.hasFlushedHead = true;
    else if (this.holds && !this.isClosing) this.hold(Part.EndOfHead, NOTHING);
  }

  private replay(link: Link, { part, bytes, says, given }: Held): void {
    if (part === Part.Information) return link.socket.out.add(bytes);
    if (part === Part.EndOfHead) return link.flushHead();
    if (part === Part.Trailers) return void (link.trailers = latin1(bytes));
    if (part === Part.Chunk) return given === null ? link.write(bytes) : withBytes(given, now => link.write(now));
    if (part === Part.Head) return link.socket.out.add(bytes), link.gotHead(says);
    this.readOn();
    if (given === null) link.endReply(bytes);
    else withBytes(given, now => link.endReply(now));
    this.conclude(link);
  }

  /** It is its turn. */
  start(): boolean {
    const link = this.link;
    if (!this.holds || (this.is & (Is.ThrownWhileQueued | Is.Ended)) === Is.ThrownWhileQueued) return false;
    if (link === null || !link.owner.startQueued(this)) return false;
    this.is = (this.is & ~Is.Holding) | Is.Current;
    const onRoom = this.onRoom;
    const held = this.held?.slice();
    this.held = null;
    if (held === undefined) return true;
    for (const each of held) if (!this.isAny(Is.Closed)) this.replay(link, each);
    unpin(held);
    if (!this.isAny(Is.Complete)) {
      if (!this.isAny(Is.Closed)) link.flush();
      if (this.isAny(Is.Closed)) return true;
      link.wantsRoom = this.isAny(Is.Ended) || link.backlog > 0;
      if (link.wantsRoom) return true;
    }
    this.onRoom = null;
    onRoom?.callNow(0);
    return true;
  }

  setOnRoom(f: JS): void {
    this.onRoom = this.isAny(Is.Complete | Is.Closed) || !E.isCallable(f) ? null : new Handler(f);
    const link = this.writer();
    if (this.onRoom !== null && link !== null && link.backlog > 0) link.wantsRoom = true;
  }

  setOnAbort(f: JS): void {
    if (!this.isAny(Is.Closed)) this.onAbort = this.isAny(Is.Complete | Is.Ended) || !E.isCallable(f) ? null : new Handler(f);
  }

  abort(): void {
    const link = this.link;
    if (this.isAny(Is.Complete | Is.Ended | Is.Closed) || !this.isAny(Is.Current)) return;
    if (link?.closeAfterMessage(this.isAny(Is.InListener) && !this.hasFlushedHead) === true) return;
    if (link !== null && (link.reply & Reply.HasStatus) === 0) return;
    this.readOn();
    if (this.body === Body.Pending) link?.forgetReader(this);
    this.markClosed();
    if (link !== null && (link.reply & Reply.HasEnded) !== 0) return;
    link?.giveUpReply();
    this.complete();
  }
}

function own(v: JS): NodeResponse {
  if (v instanceof NodeResponse) return v;
  throw typeErrorWith("ERR_INVALID_THIS", "Expected this to be instanceof NodeHTTPResponse, but received " + specificType(v));
}

export function defineNodeResponse(): void {
  const proto = E.newProto(realm.objectProto);
  E.method(proto, "abort", 0, r => void own(r).abort());
  E.accessor(proto, "bufferedAmount", r => own(r).backlog, null);
  E.method(proto, "end", 2, (r, args) => own(r).end(args));
  E.accessor(proto, "finished", r => (own(r).is & Is.Complete) !== 0, null);
  E.accessor(proto, "flags", r => own(r).flagsToShow, null);
  E.method(proto, "forgetHandlers", 0, r => void (own(r).setOnData(undefined), own(r).setOnAbort(undefined)));
  E.method(proto, "tellOfAbort", 1, (r, args) => void own(r).setOnAbort(args.at(0)));
  E.method(proto, "flushHeaders", 0, r => void own(r).flushHead());
  E.accessor(proto, "hasBody", r => own(r).bodyState, null);
  E.method(proto, "headersObject", 0, r => own(r).fieldsAsObject());
  E.method(proto, "notifyWhenReadParsed", 0, r => own(r).tellWhenParsed());
  E.accessor(
    proto,
    "onabort",
    r => own(r).unless(Is.Closed)?.onAbort?.f,
    (r, args) => void own(r).setOnAbort(args.at(0)),
  );
  E.accessor(
    proto,
    "ondata",
    r => own(r).onData?.f,
    (r, args) => void own(r).setOnData(args.at(0)),
  );
  E.accessor(
    proto,
    "onwritable",
    r => own(r).unless(Is.Closed | Is.Complete | Is.Ended)?.onRoom?.f,
    (r, args) => void own(r).setOnRoom(args.at(0)),
  );
  E.method(proto, "pause", 0, r => own(r).pause());
  E.method(proto, "resume", 0, r => own(r).resume());
  E.method(proto, "setTrailers", 1, (r, args) => void own(r).setTrailers(E.toStr(args.at(0))));
  E.method(proto, "start", 0, r => own(r).start());
  E.method(proto, "takeRawHeaders", 1, r => own(r).takeRawFields());
  E.method(proto, "takeRequestTrailers", 0, (r, args) => own(r).takeTrailers(E.toBoolean(args.at(0))));
  E.method(proto, "write", 3, (r, args) => own(r).write(args));
  E.method(proto, "writeContinue", 0, r => void own(r).inform("HTTP/1.1 100 Continue\r\n\r\n", undefined));
  E.method(proto, "writeHead", 3, (r, args) => void own(r).writeHead(args.at(0), args.at(1), args.at(2), args.at(3), args.at(4)));
  E.method(proto, "writeHeadAndEnd", 8, (r, args) => own(r).writeHeadAndEnd(args));
  E.method(proto, "writeHeadAndWrite", 9, (r, args) => own(r).writeHeadAndWrite(args));
  E.method(proto, "writeInformational", 1, (r, args) => void own(r).inform(args.at(0), args.at(1)));
  E.method(proto, "writeWholeResponse", 8, (r, args) => own(r).writeWhole(args));
  for (let i = 0; i < proto.shape.count; i++) proto.setFlags(i, (proto.shape.flagsAt(i) & ~E.P.Configurable) | E.P.Enumerable);
  E.tag(proto, "NodeHTTPResponse");
  responseShape = E.rootShape(proto);
}
