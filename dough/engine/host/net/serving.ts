"use dough";
"use on demand";
import { EMPTY } from "dough";
import { latin1 } from "dough";
import { Asks, Range } from "../../../bun/http/conditions.ts";
import { CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, Fields, FieldValue, SET_COOKIE, TRANSFER_ENCODING } from "../../../bun/http/fields.ts";
import { Initials, valueOf } from "../../../bun/http/fields.ts";
import { HTML, isDownloaded, OTHER, sniff, TEXT, usualForm } from "../../../bun/http/mime.ts";
import { Flow, FromFile, Outlet, Source } from "../../../bun/http/outlet.ts";
import { Method } from "../../../bun/http/request-head.ts";
import { Channel, Exchange, Head, Reply, Unfinished } from "../../../bun/http/reply.ts";
import { hasNullBody, lineFor } from "../../../bun/http/status.ts";
import type { Status } from "../../../bun/http/status.ts";
import { Bytes } from "../../../bun/net/queue.ts";
import { RestOfFile, Unclaimed } from "../../../bun/net/rest.ts";
import { VERSION } from "../../../bun/websocket/client.ts";
import { Room } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { Block, JSPromise, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { printThrown } from "../console.ts";
import { Printer } from "../inspect.ts";
import { checkpoint, drain } from "../loop.ts";
import { errorWithCode } from "../system.ts";
import { BlobObject, FileFacts, FileKind, FileStore, UNKNOWN } from "./blob.ts";
import { isCarriedFile } from "./file-blobs.ts";
import { alreadyUsed, EMPTY_BODY, Failed, Nothing, Streamed, USED } from "./body.ts";
import { Incoming, Producer } from "./incoming.ts";
import { ResponseObject } from "./response.ts";
import { ServerObject } from "./serve.ts";
import { ACCEPT_RANGES, BYTES, Conditions, isSendable, NOTHING, validatorsIn } from "./serve-routes.ts";
import { errorPage } from "./pages.ts";
import { FromIncoming, FromStream, Hesitant } from "./serve-stream.ts";
import { ServedRequest } from "./served-request.ts";
import { cookies, Handler, newError, quietly, refuse, survive, systemError, utf8 } from "./shared.ts";
import { Fact, ReadableObject, State } from "../streams/readable.ts";
import { lockNatively } from "../streams/bodies.ts";

const TEXT_VALUE = valueOf(TEXT);
const OTHER_VALUE = valueOf(OTHER);
const WELCOME = "Welcome to Bun! To get started, return a Response object.";
const SORRY = "Something went wrong!";
const TOO_LARGE = "Request body exceeded maxRequestBodySize";
let hasWarned = false;

const SENT_BEFORE = "Response body already used. A Response body can only be sent once; create a new Response for each request.";

class Upload extends Producer {
  constructor(private readonly connection: Channel) {
    super();
  }

  pauseBody(): void {
    this.connection.pause();
  }

  resumeBody(): void {
    this.connection.resume();
  }

  wantedBody(): void {
    this.connection.want();
  }

  cancelBody(): void {
    this.connection.resume();
  }
}

class Undecided extends Hesitant {
  constructor(
    private readonly serving: Serving,
    private readonly response: ResponseObject,
    private readonly status: Status,
  ) {
    super();
  }

  begin(outlet: Outlet): void {
    quietly(() => this.serving.beginLate(this.response, this.status, outlet));
  }

  thinkAgain(reason: JS): void {
    quietly(() => this.serving.thinkAgain(reason));
  }
}

class Awaited extends E.Reaction {
  constructor(private readonly serving: Serving) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    "use no throw if short";
    E.bottom.isReaction = true;
    this.serving.settled(value, rejected);
    E.bottom.isReaction = false;
  }
}

function discard(v: JS): void {
  if (v instanceof JSPromise) v.handled ||= v.state !== E.State.Pending;
  const value = v instanceof JSPromise && v.state === E.State.Fulfilled ? v.value : v;
  if (value instanceof ResponseObject) quietly(() => value.discard());
}

function typeOf(blob: BlobObject): string | null {
  if (blob.type !== "") return usualForm(blob.contentType);
  if (blob.store === null) return null;
  return (blob.isOfBody ? null : sniff(blob.view())) ?? (blob.wasText || (blob.facts & Fact.Text) !== 0 ? TEXT : OTHER);
}

function disposition(blob: BlobObject): FieldValue | null {
  const name = blob.fileName?.split("/").findLast(part => part !== "") ?? "";
  const bytes = utf8(name);
  const canBeQuoted = bytes.every(c => c === 9 || (c >= 32 && c !== 34 && c !== 92 && c !== 127));
  return name === "" || !canBeQuoted ? null : FieldValue.of('inline; filename="' + latin1(bytes.subarray(0, 992)) + '"');
}

/** -1 unless it is nothing but digits */
function lengthIn(fields: Fields | null): int {
  const text = fields?.get(CONTENT_LENGTH) ?? "";
  const length = text !== "" && [...text].every(c => c >= "0" && c <= "9") ? Number(text) : -1;
  return Number.isSafeInteger(length) ? ((0 + length) as int) : -1;
}

/** What there is to say about a blob, unless it has been said */
class Description implements Value {
  private readonly type: FieldValue | null;
  private readonly name: FieldValue | null;

  constructor(fields: Fields | null, blob: BlobObject) {
    const given = fields?.get(CONTENT_TYPE) || null;
    const type = given === null ? typeOf(blob) : usualForm(given);
    this.type = given === null && type !== null ? FieldValue.of(type) : null;
    this.name = fields?.has(CONTENT_DISPOSITION) !== true && isDownloaded(type ?? OTHER) ? disposition(blob) : null;
  }

  writeTo(head: Head | null): void {
    if (this.type !== null) head?.field(CONTENT_TYPE, this.type);
    if (this.name !== null) head?.field(CONTENT_DISPOSITION, this.name);
  }
}

/** A request that a script answers */
export class Serving extends Exchange {
  isUpgradable = false;
  private isUpgraded = false;
  private isInside = true;
  /** The server counts it until the script has returned. */
  /** How many calls are under way that it counts as pending for */
  private holds = 1;
  private isCounted = true;
  private isOver = false;
  private hasTriedErrorHandler = false;
  /** What the handler of errors is taking its time with */
  private failure: JS = undefined;
  private hasFailure = false;
  private failureStatus: Status = 500;
  private isBodyRefused = false;
  private body: Incoming | null = null;
  private bodyBytes = 0;
  private flow: Flow | null = null;

  constructor(
    readonly server: ServerObject,
    private readonly request: ServedRequest,
    private reply: Reply | null,
    readonly connection: Channel,
  ) {
    super();
  }

  expectBody(length: int): void {
    const body = new Incoming(new Upload(this.connection), Math.min(length, 262144), length);
    body.markIfWanted = 1048576;
    if (this.connection.version === 1) body.mark = body.markIfWanted;
    this.request.body = this.body = body;
  }

  // ── what happens to the connection ──

  received(bytes: Uint8Array, isLast: boolean): void {
    const body = this.body;
    if (body === null) return;
    this.bodyBytes += bytes.length;
    if (this.bodyBytes > this.server.config.mostBodyBytes) return this.refuseBody();
    if (isLast) this.body = null;
    this.holds++;
    body.add(bytes);
    if (isLast) body.end();
    checkpoint();
    this.letGo();
  }

  roomForBody(): Room | null {
    return this.body?.offered() ?? null;
  }

  private refuseBody(): void {
    this.isBodyRefused = true;
    this.connection.refuseBody();
    checkpoint();
  }

  drained(): void {
    this.flow?.drained();
  }

  timedOut(): void {
    if (hasWarned || !this.server.config.isDevelopment || this.server.config.hasIdleTimeout) return;
    hasWarned = true;
    process.stderr.write("warn: Bun.serve() timed out a request after 10 seconds. Pass `idleTimeout` to configure.\n");
  }

  private conclude(): void {
    const body = this.body;
    this.body = this.flow = this.request.serving = null;
    if (this.isBodyRefused) body?.fail(newError(TOO_LARGE));
    else body?.cutOff();
    this.isOver = true;
    this.holds++;
    this.letGo();
  }

  private letGo(): void {
    if (--this.holds > 0 || !this.isOver || !this.isCounted) return;
    this.isCounted = false;
    this.server.completed();
  }

  finished(): void {
    this.flow?.finished();
    this.conclude();
  }

  aborted(): void {
    const flow = this.flow;
    const reply = this.reply;
    this.reply = null;
    reply?.abandon();
    this.request.serving = null;
    flow?.revoke();
    if (!this.isBodyRefused) this.request.fate.abort();
    else this.request.fate.abort(flow === null ? TOO_LARGE : (flow.cause = TOO_LARGE));
    flow?.aborted();
    this.holds++;
    this.conclude();
    drain();
    this.letGo();
  }

  get isAnswered(): boolean {
    return this.reply === null;
  }

  /** Null if it has been answered. */
  private start(status: Status): Head | null {
    const reply = this.reply;
    this.reply = null;
    return reply?.start(status) ?? null;
  }

  /** For who writes it all by himself */
  startAs(status: Status, reason: string): Head | null {
    this.isUpgradable = false;
    if (reason === "") return this.start(status);
    const line = lineFor(status + " " + reason), reply = this.reply;
    this.reply = null;
    return reply?.startWith(line, false) ?? null;
  }

  refuseUpgrade(): false {
    const head = this.start(426);
    head?.spelledField(VERSION, valueOf("13"));
    head?.closeAfterwards();
    head?.endBare();
    return false;
  }

  /** The head of the response that agrees to it */
  beginUpgrade(line: Bytes): Head | null {
    const reply = this.reply;
    this.reply = null;
    if (reply === null) return null;
    this.isUpgraded = true;
    this.request.serving = null;
    this.isOver = true;
    if (this.holds === 0) this.server.pending--, (this.isCounted = false);
    return reply.startWith(line, true);
  }

  // ── what the script returns ──

  run(handler: Handler): void {
    const server = this.server;
    let hasThrown = false;
    const result = handler.call(server, this.request, server, undefined, 2, thrown => {
      hasThrown = true;
      return thrown;
    });
    drain();
    if (this.isAnswered) this.ignore(result, hasThrown);
    else if (hasThrown || result instanceof E.ErrorObject) this.handle(result);
    else if (!(result instanceof JSPromise)) this.resolved(result);
    else if (result.state === E.State.Pending) this.waitFor(result);
    else this.unwrap(result);
    this.isInside = false;
    this.letGo();
  }

  settled(value: JS, isRejected: boolean): void {
    this.holds++;
    if (isRejected) this.rejected(value);
    else this.resolved(value);
    this.letGo();
  }

  private waitFor(promise: JSPromise): void {
    quietly(() => promise.react(new Awaited(this)));
  }

  private unwrap(promise: JSPromise): void {
    promise.handled = true;
    if (promise.state === E.State.Fulfilled) this.resolved(promise.value);
    else this.rejected(promise.value);
  }

  private ignore(result: JS, hasThrown: boolean): void {
    if (this.isUpgraded && (hasThrown || result instanceof E.ErrorObject)) this.reportLate(result);
    else if (!(result instanceof JSPromise) || result.state === E.State.Fulfilled) discard(result);
    else if (!this.isUpgraded) this.waitFor(result);
  }

  private resolved(value: JS): void {
    const { failure, hasFailure } = this;
    this.failure = undefined;
    this.hasFailure = false;
    if (this.isAnswered) discard(value);
    else if (hasFailure && !(value instanceof ResponseObject && isSendable(value.status))) this.giveUp(failure, this.failureStatus);
    else if (!(value instanceof ResponseObject)) this.complain(value);
    else if (isSendable(value.status)) this.send(value, value.status);
    else this.handle(newError("Cannot send a Response with status " + value.status + ". HTTP status codes must be between 100 and 999 (Response.error() returns status 0)."));
  }

  private rejected(reason: JS): void {
    if (!this.isAnswered) this.handle(reason);
    else if (this.isUpgraded) this.reportLate(reason);
  }

  private reportLate(error: JS): void {
    const handler = this.hasTriedErrorHandler ? null : this.server.config.onError;
    if (handler === null) return survive(error);
    const result = handler.call(this.server, error, undefined, undefined, 1, thrown => survive(thrown));
    if (result instanceof E.ErrorObject) survive(result);
    else discard(result);
  }

  private complain(value: JS): void {
    let failure: JS = undefined;
    const printer = new Printer(0, 2, false);
    const text = E.attempt(
      () => {
        printer.value(value);
        return ", but received '" + printer.out.finish() + "'";
      },
      thrown => {
        failure = thrown;
        return "";
      },
    );
    process.stderr.write("error: Expected a Response object" + text + "\n");
    if (text === "" && !this.isAnswered) return this.handle(failure);
    if (this.server.config.isDevelopment) this.sendText(200, TEXT_VALUE, WELCOME, true);
    else this.start(204)?.end(NOTHING);
  }

  private sendText(status: Status, type: FieldValue, text: string, tellsLength: boolean): void {
    const head = this.start(status);
    if (head === null) return;
    head.field(CONTENT_TYPE, type);
    if (this.request.method !== Method.Head) return head.endWithText(text);
    if (tellsLength) head.field(CONTENT_LENGTH, FieldValue.number(text.length));
    head.endBare();
  }

  /** An error, before anything has been sent */
  private handle(error: JS, usual: Status = 500): void {
    const handler = this.hasTriedErrorHandler ? null : this.server.config.onError;
    if (handler === null) return this.giveUp(error, usual);
    this.hasTriedErrorHandler = true;
    let hasThrown = false;
    const result = handler.call(this.server, error, undefined, undefined, 1, thrown => {
      hasThrown = true;
      return thrown;
    });
    if (this.isAnswered) return this.ignore(result, hasThrown);
    if (hasThrown || result instanceof E.ErrorObject) return this.giveUp(result, 500);
    if (result instanceof JSPromise) {
      if (result.state === E.State.Pending) {
        this.failure = error;
        this.hasFailure = true;
        this.failureStatus = usual;
        return this.waitFor(result);
      }
      result.handled = true;
      if (result.state === E.State.Rejected) return this.giveUp(result.value, 500);
    }
    const response = result instanceof JSPromise ? result.value : result;
    if (!(response instanceof ResponseObject) || !isSendable(response.status)) return this.giveUp(error, usual);
    const status = response.status;
    drain();
    if (this.isAnswered) discard(response);
    else this.send(response, status);
  }

  private giveUp(error: JS, status: Status): void {
    this.isUpgradable = false;
    if (status !== 500) {
      if (this.server.config.isDevelopment) quietly(() => printThrown(error, null));
      return this.start(status)?.end(NOTHING);
    }
    if (!this.server.config.isDevelopment) return survive(error), this.sendText(500, valueOf("text/plain"), SORRY, true);
    this.sendText(500, valueOf(HTML), errorPage(() => this.sayWhatFailed(), () => survive(error)), false);
  }

  private sayWhatFailed(): string {
    const message = this.request.methodName + " - " + E.attempt(() => (this.isInside ? this.request.target() : this.request.href()), () => "") + " failed";
    process.stderr.write(message + "\n");
    return message;
  }

  // ── the response ──

  changedCookies(): FieldValue[] {
    const jar = this.request.jar;
    return jar === undefined ? [] : E.listFrom(cookies.call("changes", jar)).map(c => FieldValue.of(E.toStr(c)) ?? refuse("Invalid cookie"));
  }

  private someCookies(): FieldValue[] {
    return E.attempt<FieldValue[]>(
      () => this.changedCookies(),
      thrown => {
        quietly(() => printThrown(thrown, null));
        return [];
      },
    );
  }

  /** What every response begins with. Null if it is too late. */
  private begin(status: Status, fields: Fields | null): Head | null {
    if (this.request.jar === undefined) {
      const head = this.start(status);
      if (fields !== null) head?.fields(fields);
      return head;
    }
    const changed = this.someCookies();
    const head = this.start(status);
    if (fields !== null) head?.fields(fields);
    for (const c of changed) head?.spelledField(SET_COOKIE, c);
    return head;
  }

  private send(response: ResponseObject, status: Status): void {
    E.attempt<void>(
      () => this.trySending(response, status),
      thrown => (this.isAnswered ? survive(thrown) : this.handle(thrown)),
    );
  }

  private trySending(response: ResponseObject, given: Status): void {
    this.isUpgradable = false;
    response.prepareToSend();
    const status = isSendable(response.status) ? response.status : given;
    if (hasNullBody(status)) return this.sendNothing(response, status);
    if (this.request.method === Method.Head) return this.sendHead(response, status);
    const body = typeof response.body === "string" ? response.body : response.simplify();
    if (body === USED) return this.handle(alreadyUsed(SENT_BEFORE));
    if (!(body instanceof Nothing)) response.body = USED;
    if (body instanceof Failed) return this.handle(body.reason);
    if (body instanceof Streamed) return this.sendStream(response, status, body);
    if (body instanceof Incoming) return this.relay(response, status, body, null);
    if (body instanceof BlobObject) return body.file === null ? this.sendBlob(response, status, body) : this.sendFile(response, status, body, body.file!);
    const fields = response.takeFields(), bytes = body instanceof Block ? body.take() : null;
    const head = this.begin(status, fields);
    if (head === null) return;
    const type = typeof body === "string" ? TEXT_VALUE : body instanceof Block ? OTHER_VALUE : null;
    if (type !== null && fields?.says(CONTENT_TYPE) !== true) head.field(CONTENT_TYPE, type);
    this.server.advertise(this.connection);
    if (typeof body === "string") head.endWithText(body);
    else if (bytes !== null) head.endWithOwn(bytes);
    else head.end(NOTHING);
  }

  private sendNothing(response: ResponseObject, status: Status): void {
    const fields = response.takeFields();
    const length = lengthIn(fields);
    const head = this.begin(status, fields);
    if (head === null) return;
    using unfinished = new Unfinished(head);
    this.server.advertise(this.connection);
    if (response.body instanceof Streamed || response.body instanceof Incoming) response.discard();
    if (this.isOver) return;
    if (status !== 304) return unfinished.take()?.end(NOTHING);
    if (length >= 0) unfinished.head?.field(CONTENT_LENGTH, FieldValue.number(length));
    unfinished.take()?.endBare();
  }

  private sendHeadOfNothing(fields: Fields | null, status: Status, isEmpty: boolean): void {
    const isChunked = !this.connection.isMultiplexed && fields?.has(TRANSFER_ENCODING) === true;
    const told = lengthIn(fields), length = told < 0 && isEmpty ? 0 : told;
    const head = this.begin(status, fields);
    if (head === null) return;
    this.server.advertise(this.connection);
    if (isChunked || (told < 0 && (fields?.unpackedFrom ?? 0) !== 0)) return head.endWithoutLength(true);
    if (length < 0) return head.endWithoutLength(false);
    head.field(CONTENT_LENGTH, FieldValue.number(length));
    head.endBare();
  }

  private sendHead(response: ResponseObject, status: Status): void {
    const body = response.simplify();
    if (body instanceof BlobObject && body.file !== null) return this.sendFile(response, status, body, body.file!);
    if (body instanceof BlobObject && isCarriedFile(body)) return this.sendCarried(response, status, body);
    const fields = response.takeFields();
    if (body instanceof Nothing || body instanceof Failed) return this.sendHeadOfNothing(fields, status, body === EMPTY_BODY);
    const size = body instanceof BlobObject && body.remote !== null ? 0 : response.size();
    const description = body instanceof BlobObject ? new Description(fields, body) : null;
    const head = this.begin(status, fields);
    if (head === null) return;
    using unfinished = new Unfinished(head);
    if (body instanceof Streamed || body instanceof Incoming) {
      this.server.advertise(this.connection);
      response.discard();
      return this.isOver ? undefined : unfinished.take()?.endWithoutLength(true);
    }
    if (description === null) response.body = USED;
    if (description === null && fields?.says(CONTENT_TYPE) !== true) unfinished.head?.field(CONTENT_TYPE, typeof body === "string" ? TEXT_VALUE : OTHER_VALUE);
    description?.writeTo(unfinished.head);
    this.server.advertise(this.connection);
    unfinished.head?.field(CONTENT_LENGTH, FieldValue.number(size));
    unfinished.take()?.endBare();
  }

  private sendCarried(response: ResponseObject, status: Status, blob: BlobObject): void {
    const fields = response.takeFields(), range = this.rangeOf(blob, blob.size, status, fields), isHead = this.request.method === Method.Head;
    const description = new Description(fields, blob);
    const head = this.begin(range.asks === Asks.Nothing ? 416 : range.asks === Asks.Part ? 206 : status, fields);
    if (head === null) return;
    if (range.asks !== Asks.Nothing) {
      description.writeTo(head);
      this.server.advertise(this.connection);
      if (isHead) head.field(CONTENT_LENGTH, FieldValue.number(range.length));
    }
    if (range.asks !== Asks.All) {
      head.field(CONTENT_RANGE, valueOf(range.describe(String(blob.size))));
      head.field(ACCEPT_RANGES, BYTES);
    }
    if (range.asks === Asks.Nothing) head.end(NOTHING);
    else if (isHead) head.endBare();
    else head.end(new Bytes(blob.view().subarray(range.start, range.start + range.length)));
  }

  private sendBlob(response: ResponseObject, status: Status, blob: BlobObject): void {
    if (isCarriedFile(blob)) return this.sendCarried(response, status, blob);
    const fields = response.takeFields();
    const description = new Description(fields, blob);
    const head = this.begin(status, fields);
    if (head === null) return;
    description.writeTo(head);
    this.server.advertise(this.connection);
    head.end(new Bytes(blob.view()));
  }

  private rangeOf(blob: BlobObject, size: int, status: Status, fields: Fields | null): Range {
    const isWhole = blob.offset === 0 && (blob.size === UNKNOWN || blob.size === size);
    const start = Math.min(blob.offset, size);
    if (!isWhole || status !== 200 || this.request.method > Method.Head || fields?.has(CONTENT_RANGE) === true) {
      return new Range(Asks.All, start, Math.min(blob.size, size - start));
    }
    return new Conditions(this.request.someFields(Initials.OfConditions)).range(size, validatorsIn(fields));
  }

  private sendRegular(response: ResponseObject, status: Status, blob: BlobObject, file: Unclaimed, size: int): void {
    const fields = response.takeFields();
    const range = this.rangeOf(blob, size, status, fields);
    const hasRange = fields?.has(CONTENT_RANGE) === true;
    const isSlice = range.asks === Asks.All && blob.file?.path !== "" && range.length < size && (fields === null || hasRange);
    const description = new Description(fields, blob);
    const head = this.begin(range.asks === Asks.Nothing ? 416 : range.asks === Asks.Part || isSlice ? 206 : status, fields);
    if (head === null) return;
    if (range.asks !== Asks.Nothing) {
      description.writeTo(head);
      this.server.advertise(this.connection);
      head.field(CONTENT_LENGTH, FieldValue.number(range.length));
    }
    if (range.asks !== Asks.All || (isSlice && !hasRange)) head.field(CONTENT_RANGE, valueOf(range.describe(isSlice ? "*" : String(size))));
    if (range.asks !== Asks.All) head.field(ACCEPT_RANGES, BYTES);
    if (range.asks === Asks.Nothing) head.end(NOTHING);
    else if (this.request.method === Method.Head) head.endBare();
    else head.endWithRest(new RestOfFile(file.take(), range.start, range.length, blob.file?.isByNumber === false));
  }

  /** Of a file that cannot be opened */
  private statusFor(error: int): Status {
    if (this.hasTriedErrorHandler) return 500;
    return error === -2 || error === -20 || error === -21 || error === -36 ? 404 : error === -13 || error === -1 ? 403 : 500;
  }

  private sendFile(response: ResponseObject, status: Status, blob: BlobObject, store: FileStore): void {
    const opened = store.open();
    if (typeof opened === "number") return this.handle(systemError(opened, store.isByNumber ? "fstat" : "open", store.path), store.isByNumber ? 500 : this.statusFor(opened));
    const facts = FileFacts.of(opened);
    using file = new Unclaimed(opened);
    if (facts === null || facts.kind === FileKind.Directory) {
      const e = systemError(-21, "read", store.path);
      e.setProp("message", "Cannot stream a directory as a response body");
      return this.handle(e, this.statusFor(-21));
    }
    if (facts.kind === FileKind.Regular) return this.sendRegular(response, status, blob, file, facts.size);
    const fields = response.takeFields();
    const description = new Description(fields, blob);
    const head = this.begin(status, fields);
    if (head === null) return;
    description.writeTo(head);
    this.server.advertise(this.connection);
    if (this.request.method === Method.Head) return head.endWithoutLength(false);
    this.startFlow(new FromFile(new Outlet(head), new Source(file.take())));
  }

  private startFlow(flow: Flow): void {
    this.flow = flow;
    flow.start();
  }

  private open(response: ResponseObject, status: Status, make: (outlet: Outlet) => Flow): void {
    const head = this.begin(status, response.takeFields());
    if (head === null) return;
    this.server.advertise(this.connection);
    this.startFlow(make(new Outlet(head)));
  }

  private sendStream(response: ResponseObject, status: Status, body: Streamed): void {
    if (body.wasSent && body.stream.state === State.Closed) return this.handle(alreadyUsed(SENT_BEFORE));
    if (body.stream.isLocked) return this.handle(errorWithCode(realm.errorProto, "ERR_STREAM_CANNOT_PIPE", "Stream already used, please create a new one"));
    const feed = body.feed();
    if (body.feed(true)?.wasCancelled === true) return this.handle(alreadyUsed(SENT_BEFORE));
    const failure = body.stream.state === State.Errored ? EMPTY : (body.feed(true)?.reason ?? EMPTY);
    if (failure !== EMPTY) return this.handle(failure);
    const config = this.server.config;
    response.body = body;
    body.wasSent = true;
    if (feed !== null) return lockNatively(body.stream), this.relay(response, status, feed, body.stream);
    const isSecure = config.security.length > 0, site = this.server.pages;
    this.open(response, status, outlet => new FromStream(outlet, body.stream, isSecure, config.isDevelopment, this.isInside, site));
  }

  private relay(response: ResponseObject, status: Status, from: Incoming, stream: ReadableObject | null): void {
    const site = this.server.pages;
    if (from.mayFailAtOnce) this.startFlow(new FromIncoming(new Outlet(null), from, stream, new Undecided(this, response, status), site));
    else this.open(response, status, outlet => new FromIncoming(outlet, from, stream, null, site));
  }

  beginLate(response: ResponseObject, status: Status, outlet: Outlet): void {
    outlet.attach(this.begin(status, response.takeFields()));
    if (outlet.isOpen) this.server.advertise(this.connection);
  }

  thinkAgain(reason: JS): void {
    this.flow = null;
    if (!this.isAnswered) this.handle(reason);
  }
}
