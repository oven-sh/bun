"use dough";
"use on demand";
import { EMPTY, utf8Length } from "dough";
import { CONTENT_TYPE, Fields, FieldValue } from "../../../bun/http/fields.ts";
import { boundaryOf, TEXT, URL_ENCODED, usualForm } from "../../../bun/http/mime.ts";
import { parseDecodedJSON, parseJSON } from "../../builtins/json-quick.ts";
import * as E from "../../index.ts";
import { Block, JSObject, JSPromise, P, Peek, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Printable, Printer } from "../inspect.ts";
import * as Streams from "../streams/bodies.ts";
import { Into } from "../streams/consume.ts";
import { Fact, ReadableObject } from "../streams/readable.ts";
import { tee } from "../streams/tee.ts";
import { bytesOf, errorWithCode } from "../system.ts";
import { As, blobFrom, BlobObject, jsonOf, textOf, UNKNOWN } from "./blob.ts";
import { HeadersObject } from "./headers.ts";
import { Collector, Feed, Incoming, streamFrom } from "./incoming.ts";
import { BlobMaker, copyOf, isBinary, Native, newUint8Array, promiseOf, quietly, rejected, sizeText, then, utf8 } from "./shared.ts";
import { formFrom, FormObject } from "./form.ts";
import { ParamsObject } from "./url.ts";

export class Nothing {}
export const NO_BODY = new Nothing();
export const EMPTY_BODY = new Nothing();
export const USED = new Nothing();

export class Streamed {
  wasSent = false;

  constructor(
    readonly stream: ReadableObject,
    /** Of what it has been made of */
    public type: string = "",
    /** The message has received it itself. */
    readonly isReceived: boolean = false,
  ) {}

  /** Null unless it is native, and nobody has touched it. */
  feed(evenIfTouched: boolean = false): Incoming | null {
    const origin = evenIfTouched ? this.stream.supply?.origin : this.stream.origin;
    return origin instanceof Feed ? origin.incoming : null;
  }
}

export class Failed {
  constructor(readonly reason: JS) {}
}

/** The block and the blob are private. */
export type Body = string | Block | BlobObject | Streamed | Incoming | Failed | Nothing;

function ofBytes(bytes: Own<Uint8Array>): Body {
  return E.blockOf(bytes);
}

function typed(blob: BlobObject, type: string): BlobObject {
  blob.type = type;
  blob.hasSetType = true;
  return blob;
}

function ofObject(v: JSObject): Body {
  if (v instanceof E.StringObject) return E.toStr(v) || EMPTY_BODY;
  if (isBinary(v)) return bytesOf(v, "body").length === 0 ? EMPTY_BODY : ofBytes(copyOf(bytesOf(v, "body")));
  if (v instanceof BlobObject) return v.copy();
  if (v instanceof BlobMaker) return v.toBlob();
  if (v instanceof FormObject) return v.encode();
  if (v instanceof ParamsObject) return typed(BlobObject.of(utf8(v.text())), URL_ENCODED);
  const stream = Streams.asStream(v);
  if (stream === null) return blobFrom(v, false, true);
  if (stream.isUnusable) E.throwType("Body object should not be disturbed or locked");
  return new Streamed(stream);
}

export function bodyFrom(v: JS): Body {
  if (typeof v === "string") return v === "" ? EMPTY_BODY : v;
  return v == null ? NO_BODY : v instanceof JSObject ? ofObject(v) : blobFrom(v, false);
}

export function alreadyUsed(message: string): JSObject {
  return errorWithCode(realm.typeErrorProto, "ERR_BODY_ALREADY_USED", message);
}

function convert(bytes: Own<Uint8Array>, as: As, type: string | null, facts: u8): JS {
  if (as === As.Text) return textOf(bytes);
  if (as === As.JSON) return bytes.length === 0 ? null : parseDecodedJSON(textOf(bytes));
  if (as === As.ArrayBuffer) return E.newBuffer(E.blockOf(bytes));
  if (as === As.Bytes) return newUint8Array(bytes);
  if (as === As.FormData) return formFrom(bytes, boundaryOf(type ?? "") ?? "");
  return withType(withFacts(BlobObject.of(bytes), facts), type);
}

function withFacts(blob: BlobObject, facts: u8): BlobObject {
  blob.facts = facts;
  return blob;
}

function withType(blob: BlobObject, type: string | null, orElseText: boolean = true): BlobObject {
  if (blob.type !== "") return blob;
  return type ? typed(blob, usualForm(type)) : blob.store === null || !orElseText ? blob : typed(blob, TEXT);
}

class Conversion extends Collector {
  readonly promise: JSPromise = E.newPromise();
  /** Until it is all there */
  from: Incoming | null = null;

  constructor(
    private readonly as: As,
    private readonly type: string | null,
    private readonly facts: u8,
  ) {
    super();
  }

  collected(bytes: Own<Uint8Array>): void {
    const block = E.blockOf(bytes);
    this.from = null;
    E.attempt(
      () => this.promise.resolve(convert(block.take(), this.as, this.type, this.facts)),
      thrown => this.promise.reject(thrown),
    );
  }

  notCollected(reason: JS): void {
    this.from = null;
    this.promise.reject(reason);
  }
}

const CONSUMERS = ["text", "json", "arrayBuffer", "bytes", "blob", "formData"];

/** What a request and a response have in common. */
export abstract class Message extends Printable {
  body: Body = NO_BODY;
  /** Of a block. The other forms have their own. */
  private facts: u8 = 0;
  /** Null until there are any. */
  fields: Fields | null = null;
  protected headers: HeadersObject | null = null;
  private stream: JS = undefined;
  /** For all of a body that was on its way */
  private awaited: Conversion | null = null;

  /** Where they have yet to be read. */
  knownFields(): Fields | null {
    return this.fields;
  }

  allFields(): Fields {
    const known = this.knownFields();
    if (known !== null) return known;
    const made = new Fields();
    this.fields = made;
    this.noteType();
    this.madeFields(made);
    return made;
  }

  protected madeFields(fields: Fields): void {}

  /** The type of a blob is that of the message, unless it says otherwise. */
  noteType(from: Message = this): void {
    const type = from.impliedType;
    if (type === "" || this.fields?.has(CONTENT_TYPE) !== false) return;
    const value = FieldValue.of(type);
    if (value !== null) this.fields?.set(CONTENT_TYPE, value);
  }

  get impliedType(): string {
    const body = this.body;
    return body instanceof BlobObject ? body.contentType : body instanceof Streamed || body instanceof Incoming ? body.type : "";
  }

  get factsOfBody(): u8 {
    const body = this.body;
    if (typeof body === "string") return Fact.Text;
    if (body instanceof Streamed) return body.stream.facts;
    return body instanceof BlobObject || body instanceof Incoming ? body.facts : body instanceof Block ? this.facts : 0;
  }

  headersObject(): HeadersObject {
    return (this.headers ??= new HeadersObject(this.allFields()));
  }

  /** What has arrived, or what a stream that nobody has touched was made of, needs no stream. */
  simplify(): Body {
    const body = this.body;
    if (body instanceof Incoming) {
      const reason = body.reason;
      this.facts = body.facts;
      if (body.isOver) this.body = reason === EMPTY ? ofBytes(body.takeAll()) : new Failed(reason);
      if (body.isComplete && body.type !== "") this.retype(body.type, body.givenType || body.type);
    } else if (body instanceof Streamed) {
      const feed = body.feed();
      if (feed !== null && !feed.isComplete) return body;
      const origin = Streams.takeOrigin(body.stream);
      this.facts = body.stream.facts;
      if (feed !== null) this.body = ofBytes(feed.takeAll());
      else if (origin !== undefined) this.body = withFacts(origin instanceof BlobObject ? origin : new BlobObject(null), this.facts);
      if (this.body !== body && body.type !== "" && body.type !== this.impliedType) this.retype(body.type);
    }
    return this.body;
  }

  private retype(type: string, given: string = type): void {
    const blob = this.asBlob();
    this.body = typed(blob, given);
    blob.hasCommonType = given !== type;
  }

  /** Of a body that is all there */
  asBlob(): BlobObject {
    const body = this.body;
    if (body instanceof BlobObject) return body;
    const facts = this.factsOfBody;
    const made = typeof body === "string" ? BlobObject.of(utf8(body)) : body instanceof Block ? BlobObject.of(body.take()) : new BlobObject(null);
    made.isOfBody = true;
    return withFacts(made, facts);
  }

  /** `UNKNOWN` if it is not known */
  size(): int {
    const body = this.body;
    if (typeof body === "string") return utf8Length(body);
    if (body instanceof Block) return body.byteLength;
    if (body instanceof Incoming) return body.isComplete ? body.buffered : body.expected || body.brought;
    if (body instanceof Streamed) return body.feed(true)?.expected || (body.feed(true)?.brought ?? 0);
    return body instanceof BlobObject ? body.knownSize() : 0;
  }

  private makeStream(body: Body): ReadableObject | null {
    const awaited = this.awaited?.promise;
    if (body === USED) return awaited?.state === E.State.Pending ? Streams.pendingStream(awaited) : Streams.usedStream();
    if (body === NO_BODY) return null;
    if (body instanceof Streamed) return body.stream;
    if (body instanceof Incoming) return streamFrom(body);
    if (body instanceof Failed) return Streams.erroredStream(body.reason);
    return body === EMPTY_BODY ? Streams.emptyStream() : this.asBlob().toStream();
  }

  toStream(): ReadableObject | null {
    const body = this.body instanceof Incoming ? this.simplify() : this.body;
    const type = this.impliedType;
    const stream = this.makeStream(body);
    if (body instanceof Incoming && stream !== null) stream.facts = body.facts | Fact.Native;
    if (body !== USED && stream !== null) this.body = new Streamed(stream, type, body instanceof Incoming || (body instanceof Streamed && body.isReceived));
    return stream;
  }

  private bodyStream(): JS {
    return this.stream === undefined ? (this.stream = this.toStream()) : this.stream;
  }

  get hasShownStream(): boolean {
    return this.stream !== undefined;
  }

  private get isUsed(): boolean {
    const body = this.body;
    return body === USED || (body instanceof Streamed && body.stream.isDisturbed);
  }

  get isUnusable(): boolean {
    const body = this.body;
    return body === USED || (body instanceof Streamed && body.stream.isUnusable);
  }

  expectUsable(): void {
    if (this.isUnusable) throw alreadyUsed("Body is disturbed or locked");
  }

  private contentType(): string | null {
    return this.knownFields()?.get(CONTENT_TYPE) ?? (this.impliedType || null);
  }

  private consumeStream(body: Streamed, as: As, type: string | null): JS {
    const feed = body.feed();
    const { facts } = body.stream;
    if (feed === null) {
      const all = Streams.consumeBody(body.stream, as as int as Into, boundaryOf(type ?? ""));
      if (as !== As.Blob || !(all instanceof JSPromise)) return all;
      return then(all, blob => (blob instanceof BlobObject ? withType(withFacts(blob, facts), type, (facts & Fact.Native) !== 0) : blob));
    }
    const conversion = new Conversion(as, type, facts);
    Streams.lockFor(body.stream, conversion.promise);
    feed.collect(conversion);
    return conversion.promise;
  }

  private consumeBlob(blob: BlobObject, as: As, type: string | null): JS {
    blob.isOfBody &&= as !== As.Blob;
    if (as === As.Blob) return withType(blob, type);
    return as === As.FormData ? convert(copyOf(blob.view()), as, type, 0) : blob.to(as);
  }

  private consumeNow(body: Body, as: As, type: string | null): JS {
    if (typeof body === "string" && as <= As.JSON) {
      const text = body.startsWith("\ufeff") ? body.slice(1) : body;
      return as === As.Text ? text : parseJSON(text);
    }
    if (typeof body === "string") return convert(utf8(body), as, type, Fact.Text);
    if (body instanceof Block) return convert(body.take(), as, type, this.facts);
    if (body instanceof BlobObject) return this.consumeBlob(body, as, type);
    return as === As.JSON ? jsonOf("") : convert(new Uint8Array(0), as, type, 0);
  }

  consume(as: As): JS {
    const before = this.body;
    if (before === USED) return rejected(alreadyUsed("Body already used"));
    if (before instanceof Streamed && before.stream.isDisturbed) return rejected(alreadyUsed("Body already used"));
    if (before instanceof Streamed && before.stream.isUnusable) {
      return rejected(errorWithCode(realm.typeErrorProto, "ERR_INVALID_STATE", "Invalid state: ReadableStream is locked"));
    }
    const impliesType = this.impliedType !== "";
    const body = this.simplify();
    if (body instanceof Failed) {
      this.body = USED;
      return rejected(body.reason);
    }
    const type = as === As.Blob || as === As.FormData ? this.contentType() : null;
    if (as === As.FormData && boundaryOf(type ?? "") === null) {
      return rejected(errorWithCode(realm.typeErrorProto, "ERR_FORMDATA_PARSE_ERROR", "Can't decode form data from body because of incorrect MIME type/boundary"));
    }
    if (impliesType) this.allFields();
    if (body !== NO_BODY) this.body = USED;
    if (body instanceof Streamed) return this.consumeStream(body, as, type);
    if (!(body instanceof Incoming)) return promiseOf(() => this.consumeNow(body, as, type));
    const conversion = new Conversion(as, type, body.facts);
    conversion.from = body;
    this.awaited = conversion;
    body.collect(conversion);
    return conversion.promise;
  }

  /** A blob, bytes or a stream. A rejected promise if it cannot be had. */
  take(): JS {
    if (this.isUnusable) return rejected(alreadyUsed("Body already used"));
    const body = this.simplify();
    if (body instanceof Streamed || body instanceof Incoming) return this.toStream();
    if (body instanceof Failed) return this.consume(As.Bytes);
    if (body !== NO_BODY) this.body = USED;
    return body instanceof BlobObject ? body : this.consumeNow(body, As.Bytes, null);
  }

  giveAway(): void {
    if (this.body !== NO_BODY) this.body = USED;
  }

  /** Null if it is not all there. */
  takeInMemory(): BlobObject | null {
    const body = this.simplify();
    if (body instanceof Streamed || body instanceof Incoming || body instanceof Failed) return null;
    this.awaited?.from?.discard();
    this.awaited = null;
    const blob = this.asBlob();
    if (body !== NO_BODY) this.body = USED;
    return blob;
  }

  /** What counts is whether this one has a reader. */
  private decoded(): ReadableObject {
    const bytes = this.toStream() ?? Streams.emptyStream(), origin = bytes.supply?.origin, text = Streams.decoded(bytes);
    if (origin instanceof Feed) origin.stream = text;
    return text;
  }

  private textStream(): JS {
    this.expectUsable();
    if (this.impliedType !== "") this.allFields();
    const body = this.body;
    if (body === NO_BODY) return Streams.emptyStream();
    const isWhole = typeof body === "string" || body instanceof Block || (body instanceof BlobObject && body.isInMemory);
    const stream = isWhole ? Streams.streamOfText(E.toStr(this.consumeNow(body, As.Text, null))) : this.decoded();
    this.body = USED;
    return stream;
  }

  private splitStream(): Body {
    const type = this.impliedType;
    const both = tee(this.toStream() ?? Streams.emptyStream(), true);
    if (this.body === USED) return new Streamed(both[1], type);
    this.body = new Streamed(both[0], type, this.body instanceof Streamed && this.body.isReceived);
    if (this.stream !== undefined) this.stream = both[0];
    return new Streamed(both[1], type);
  }

  /** For a clone */
  split(): Body {
    const before = this.body;
    if (before instanceof Streamed && (before.stream.isUnusable || before.stream.supply?.isReadOnce() === true)) {
      const { isDisturbed, isLocked, supply } = before.stream;
      return isDisturbed || (isLocked && supply !== null) ? USED : this.splitStream();
    }
    let body = this.simplify();
    if (before instanceof Streamed && body !== before) this.stream = undefined;
    if (body instanceof Block || (typeof body === "string" && (body === "\ufeff" || !body.isWellFormed()))) {
      const blob = this.asBlob();
      blob.isOfBody = false;
      body = this.body = blob;
    }
    if (body instanceof Streamed || body instanceof Incoming || (body instanceof BlobObject && body.file?.yieldsOnce === true)) return this.splitStream();
    return body instanceof BlobObject ? body.copy() : body === USED ? EMPTY_BODY : body;
  }

  /** Nobody is going to send it. */
  discard(): void {
    const body = this.body;
    if (body === NO_BODY || body === EMPTY_BODY || (body instanceof Incoming && body.endsByItself)) return;
    if (body instanceof Incoming) body.cancel();
    if (body instanceof Streamed && body.stream.isConsumed) return;
    this.body = USED;
    if (body instanceof Streamed && !body.stream.isLocked) quietly(() => Streams.cancelQuietly(body.stream, undefined));
  }

  protected title(name: string): string {
    const size = this.size();
    return size === UNKNOWN ? name + " {" : name + " (" + sizeText(size) + ") {";
  }

  protected printHeaders(to: Printer): void {
    to.line("<r>headers<d>:<r> ");
    if (to.isForTests) to.out.add("Headers {}");
    else to.value(this.headersObject());
  }

  protected printBody(to: Printer, follows: boolean): void {
    const body = this.body;
    if (body instanceof Nothing || body instanceof Failed || (body instanceof Incoming && !body.isComplete)) return;
    if (body instanceof Streamed && (body.feed(true)?.reason ?? EMPTY) !== EMPTY) return;
    if (follows) to.comma();
    to.newLine();
    if (body instanceof BlobObject) body.print(to);
    else if (body instanceof Streamed && to.isForTests) to.out.add("ReadableStream {}");
    else if (body instanceof Streamed) to.plain(body.stream);
    else to.pretty("<r>Blob<r> (<yellow>" + sizeText(this.size()) + "<r>)");
  }

  static defineBody<T extends Message>(c: Native<T>, name: Atom): void {
    if (name === "body") c.getter(name, m => m.bodyStream());
    else if (name === "bodyUsed") c.getter(name, m => m.isUsed);
    else if (name === "headers") c.getter(name, m => m.headersObject(), P.Enumerable, c.name === "Request" ? Peek.RequestHeaders : Peek.ResponseHeaders);
    else if (name === "textStream") c.method(name, 0, m => m.textStream());
    else Message.defineConsumer(c, name, CONSUMERS.indexOf(name) as As);
  }

  private static defineConsumer<T extends Message>(c: Native<T>, name: Atom, as: As): void {
    c.method(name, 0, m => m.consume(as));
  }
}
