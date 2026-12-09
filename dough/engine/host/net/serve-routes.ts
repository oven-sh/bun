"use dough";
"use on demand";
import { Descriptor, latin1, Path } from "dough";
import * as sys from "../../../bun/sys/calls.ts";
import type { Errno } from "dough";
import { xxHash64 } from "../../../bun/hash/xxhash.ts";
import { ascii, spells } from "../../../bun/http/bytes.ts";
import { Asks, Range, Validators } from "../../../bun/http/conditions.ts";
import { CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, Fields, FieldValue, LAST_MODIFIED, LOCATION, named } from "../../../bun/http/fields.ts";
import { Initials, scanFields, valueOf, Written } from "../../../bun/http/fields.ts";
import { byExtension, HTML, JSON_TYPE, longForm, OTHER, TEXT } from "../../../bun/http/mime.ts";
import { FromFile, Outlet, Source } from "../../../bun/http/outlet.ts";
import { Method, RequestHead } from "../../../bun/http/request-head.ts";
import { Search } from "../../../bun/http/router.ts";
import { Channel, Head, Unanswered } from "../../../bun/http/reply.ts";
import { hasNullBody, httpDate } from "../../../bun/http/status.ts";
import type { Status } from "../../../bun/http/status.ts";
import { subpath } from "../../../bun/http/subpath.ts";
import { literalAddress } from "../../../bun/net/address.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { Bytes } from "../../../bun/net/queue.ts";
import { RestOfFile, Unclaimed } from "../../../bun/net/rest.ts";
import { parseDate } from "../../builtins/date-parse.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Handle, handleOf } from "../processes.ts";
import { Fact } from "../streams/readable.ts";
import { BlobObject, FileFacts, FileKind, openToRead } from "./blob.ts";
import { EMPTY_BODY, Failed, NO_BODY, Streamed, USED } from "./body.ts";
import { Incoming } from "./incoming.ts";
import { Bundled, ResponseObject } from "./response.ts";
import { ServerObject } from "./serve.ts";
import { Handler, option, pages, refuse, todo } from "./shared.ts";
import { expectRoomFor } from "./headers.ts";

export const NOTHING = new Bytes(new Uint8Array(0));
export const ACCEPT_RANGES = named("accept-ranges");
export const BYTES = valueOf("bytes");
const ZERO = FieldValue.number(0);
const KEY = ascii("sec-websocket-key");

export abstract class Route {
  /** It leaves the reply alone if it is not for it to answer. */
  abstract serve(server: ServerObject, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void;
}

function hasField(head: RequestHead, bytes: Uint8Array, test: (name: usize, colon: usize, length: int) => boolean): boolean {
  let found = false;
  scanFields(bytes, head.fieldsStart, (name, colon, start, end) => (found = test(name, colon, end - start)));
  return found;
}

export class Missing extends Route {
  serve(server: ServerObject, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const answer = reply.start(404);
    if (reply.connection.isMultiplexed) answer?.endBare();
    else answer?.end(NOTHING);
  }
}

/** It leads to a function. */
export class Call extends Route {
  /** Without a handler it is `fetch`. `names` are those of the parameters. */
  constructor(
    readonly handler: Handler | null,
    readonly names: string[],
    private readonly isForUpgrades: boolean,
  ) {
    super();
  }

  forUpgrades(): Call {
    return new Call(this.handler, this.names.slice(), true);
  }

  serve(server: ServerObject, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    if (this.isForUpgrades && !(head.hasUpgrade && hasField(head, bytes, (name, colon, length) => length === 24 && spells(bytes, name, colon, KEY)))) return;
    server.dispatch(this, head, bytes, method, search, this.isForUpgrades, reply);
  }
}

function isLocal(host: string, own: string): boolean {
  const end = host.startsWith("[") ? host.indexOf("]") + 1 : host.includes(":") ? host.lastIndexOf(":") : host.length;
  const name = host.slice(0, end), port = host.slice(end + 1);
  if (end === 0 || (end < host.length && (host[end] !== ":" || port === "" || ![...port].every(c => c >= "0" && c <= "9")))) return false;
  return name === "localhost" || (name.length > 10 && name.endsWith(".localhost")) || literalAddress(name, 0) !== null || name === own;
}

/** For tools on the same machine */
export class Info extends Route {
  serve(server: ServerObject, request: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const { unix, hostname } = server.config;
    const host = lowered(latin1(bytes.subarray(request.hostStart, request.hostEnd)));
    if (unix === "" && !(isLocal(host, lowered(hostname)) && reply.connection.remoteAddress()?.isLoopback === true)) return;
    if (reply.connection.isMultiplexed) return;
    const text = E.toStr(pages.call("info"));
    const head = reply.start(200);
    head?.spelledField(CONTENT_TYPE, valueOf(JSON_TYPE));
    head?.spelledField(named("Cache-Control"), valueOf("public, max-age=3600"));
    head?.spelledField(named("Age"), ZERO);
    head?.endWithText(text);
  }
}

export function dateIn(text: string | null): number {
  const time = text === null ? NaN : parseDate(text);
  return time >= 0 ? time : NaN;
}

const IF_MATCH = named("if-match");
const IF_MODIFIED_SINCE = named("if-modified-since");
const IF_NONE_MATCH = named("if-none-match");
const IF_RANGE = named("if-range");
const IF_UNMODIFIED_SINCE = named("if-unmodified-since");
const RANGE = named("range");

/** What a request makes its answer depend on */
export class Conditions {
  constructor(private readonly fields: Fields) {}

  /** Null if there are none. */
  static of(head: RequestHead, bytes: Uint8Array): Conditions | null {
    return head.isConditional ? new Conditions(Fields.parse(bytes, head.fieldsStart, false, Initials.OfConditions)) : null;
  }

  fail(known: Validators): boolean {
    const match = this.fields.get(IF_MATCH);
    return match ? !known.matches(match) : known.isNewerThan(dateIn(this.fields.get(IF_UNMODIFIED_SINCE)));
  }

  /** The client has it already. */
  areFresh(known: Validators): boolean {
    const none = this.fields.get(IF_NONE_MATCH);
    return none ? known.matchesWeakly(none) : known.isNoNewerThan(dateIn(this.fields.get(IF_MODIFIED_SINCE)));
  }

  range(size: int, known: Validators): Range {
    const condition = this.fields.get(IF_RANGE);
    return Range.of(condition === null || known.allowsRange(condition, dateIn(condition)) ? this.fields.get(RANGE) : null, size);
  }
}

export function validatorsIn(fields: Fields | null): Validators {
  return new Validators(fields?.get(ETAG) ?? "", dateIn(fields?.get(LAST_MODIFIED) ?? null));
}

export function isSendable(status: int): status is Status {
  return status >= 100 && status <= 999;
}

function withTypeOf(blob: BlobObject, given: Fields | null): Fields {
  const fields = given?.clone() ?? new Fields();
  const type = (blob.hasSetType || blob.file !== null) && blob.contentType !== "" ? FieldValue.of(blob.contentType) : null;
  if (type !== null && !fields.has(CONTENT_TYPE)) fields.append(CONTENT_TYPE, type);
  expectRoomFor(fields);
  return fields;
}

class Static extends Route {
  private readonly written: Written;
  private readonly known: Validators;

  constructor(
    private readonly status: Status,
    fields: Fields,
    private readonly body: Bytes,
    isInOrder: boolean = false,
  ) {
    super();
    const isTagged = fields.has(ETAG) || body.bytes.length === 0;
    const tag = isTagged ? null : valueOf('"' + xxHash64(0n, body.bytes).toString(16).padStart(16, "0") + '"');
    this.written = new Written(fields, tag, isInOrder);
    if (tag !== null) fields.append(ETAG, tag);
    this.known = validatorsIn(fields);
  }

  static of(response: ResponseObject): Static {
    response.prepareToSend();
    const status = response.status;
    if (!isSendable(status)) {
      refuse("Cannot use a Response with status " + status + " as a static route. HTTP status codes must be between 100 and 999 (Response.error() returns status 0).");
    }
    const wasText = (response.factsOfBody & Fact.Text) !== 0;
    const body = response.simplify();
    if (body === USED) refuse("Response body has already been used");
    if (body instanceof Streamed || body instanceof Incoming || body instanceof Failed) {
      refuse("Body must be fully buffered before it can be used in a static route. Consider calling new Response(await response.blob()) to buffer the body.");
    }
    const blob = response.asBlob();
    if (body !== NO_BODY && body !== EMPTY_BODY) response.body = blob.copy();
    if (wasText && !response.allFields().has(CONTENT_TYPE)) response.allFields().append(CONTENT_TYPE, valueOf(TEXT));
    return new Static(status, withTypeOf(blob, response.fields), new Bytes(blob.view()), response instanceof Bundled);
  }

  private statusFor(head: RequestHead, bytes: Uint8Array, method: int): Status {
    const conditions = this.status === 200 && method <= Method.Head ? Conditions.of(head, bytes) : null;
    return conditions === null ? this.status : conditions.fail(this.known) ? 412 : conditions.areFresh(this.known) ? 304 : 200;
  }

  serve(server: ServerObject, request: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const status = this.statusFor(request, bytes, method);
    const head = reply.start(status);
    if (head === null) return;
    head.written(this.written);
    server.advertise(reply.connection);
    if (method === Method.Head || status !== this.status) {
      const tells = status !== 304 && status >= 200 && (status !== 204 || reply.connection.isMultiplexed);
      if (tells) head.spelledField(CONTENT_LENGTH, status !== this.status || hasNullBody(status) ? ZERO : FieldValue.number(this.body.bytes.length));
      head.endBare();
    } else if (status === 304) {
      head.endBare();
    } else {
      head.end(hasNullBody(status) ? NOTHING : this.body);
      server.count(reply.connection);
    }
  }
}

function statusFor(conditions: Conditions | null, method: int, usual: Status, known: Validators, range: Range): Status {
  if (conditions !== null && method <= Method.Head && usual === 200) {
    if (conditions.fail(known)) return 412;
    if (conditions.areFresh(known)) return 304;
  }
  return range.asks === Asks.Nothing ? 416 : range.asks === Asks.Part ? 206 : usual;
}

function writeRange(head: Head, range: Range, size: int): void {
  head.field(CONTENT_RANGE, valueOf(range.describe(String(size))));
  head.field(ACCEPT_RANGES, BYTES);
}

function sendPart(server: ServerObject, to: Channel, head: Own<Head>, file: Unclaimed, at: int, length: int, method: int): void {
  if (method === Method.Head) return head.endBare();
  head.endWithRest(new RestOfFile(file.take(), at, length));
  server.count(to);
}

/** What has no body, or null if it has one. */
function endEarly(head: Own<Head>, status: Status, range: Range, size: int): Head | null {
  if (hasNullBody(status) && status !== 205) {
    head.endBare();
    return null;
  }
  const isEmpty = status === 205 || status === 412;
  if (!isEmpty && range.asks !== Asks.All) writeRange(head, range, size);
  if (!isEmpty && range.asks !== Asks.Nothing) return head;
  head.end(NOTHING);
  return null;
}

class File extends Route {
  private readonly written: Written;

  constructor(
    private readonly status: Status,
    private readonly fields: Fields,
    private readonly blob: BlobObject,
  ) {
    super();
    this.written = new Written(fields);
  }

  serve(server: ServerObject, request: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const opened = openToRead(this.blob.file?.path ?? "");
    if (typeof opened === "number") return;
    const facts = FileFacts.of(opened);
    using file = new Unclaimed(opened);
    if (facts === null || facts.kind === FileKind.Directory) return;
    const offset = Math.min(this.blob.offset, facts.size);
    const size = Math.min(this.blob.size, facts.size - offset);
    const isRegular = facts.kind !== FileKind.Pipe && facts.kind !== FileKind.Character && facts.kind !== FileKind.Socket;
    const conditions = Conditions.of(request, bytes);
    const known = new Validators(this.fields.get(ETAG) ?? "", dateIn(this.fields.get(LAST_MODIFIED)) || facts.modified);
    const hasRanges = method <= Method.Head && isRegular && this.status === 200 && !this.fields.has(CONTENT_RANGE);
    const range = (hasRanges ? conditions?.range(size, known) : null) ?? new Range(Asks.All, 0, size);
    const status = statusFor(conditions, method, this.status, known, range);
    const connection = reply.connection;
    const begun = reply.start(status);
    if (begun === null) return;
    begun.written(this.written);
    server.advertise(connection);
    if (!this.fields.has(LAST_MODIFIED)) begun.field(LAST_MODIFIED, valueOf(httpDate(facts.modified)));
    const head = endEarly(begun, status, range, size);
    if (head === null) return;
    if (!isRegular && method !== Method.Head) return server.count(connection, new FromFile(new Outlet(head), new Source(file.take())));
    if (isRegular) head.field(CONTENT_LENGTH, FieldValue.number(range.length));
    sendPart(server, connection, head, file, offset + range.start, range.length, method);
  }
}

/** To read, without waiting, and as if there were nothing above the directory */
const BELOW = new BigUint64Array([0o2004000n, 0n, 0x12n]);

class Directory extends Route {
  constructor(
    private readonly root: Handle,
    private readonly prefix: string,
  ) {
    super();
  }

  private open(relative: string): Descriptor | Errno {
    const path = Path.of(relative);
    const root = this.root.waiting.descriptor();
    return path === null || root === null ? -2 : sys.openBelow(root, path, BELOW, 24);
  }

  private static miss(reply: Unanswered, status: Status, location: FieldValue | null): void {
    const head = reply.start(status);
    if (location !== null) head?.field(LOCATION, location);
    head?.end(NOTHING);
  }

  serve(server: ServerObject, request: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const path = latin1(request.path(bytes));
    const relative = subpath(path, this.prefix);
    if (relative === null) return Directory.miss(reply, 404, null);
    const isIndex = relative === "" || relative.endsWith("/");
    const opened = this.open(isIndex ? relative + "index.html" : relative);
    if (typeof opened === "number") return Directory.miss(reply, 404, null);
    const facts = FileFacts.of(opened);
    using file = new Unclaimed(opened);
    if (!isIndex && facts?.kind === FileKind.Directory) {
      const target = latin1(bytes.subarray(request.methodEnd + 1, request.targetEnd));
      return Directory.miss(reply, 301, FieldValue.of(path + "/" + (target.includes("?") ? target.slice(target.indexOf("?")) : "")));
    }
    if (facts === null || facts.kind !== FileKind.Regular) return Directory.miss(reply, 404, null);
    const conditions = Conditions.of(request, bytes);
    const known = new Validators('W/"' + facts.size.toString(16) + "-" + Math.floor(facts.modified / 1000).toString(16) + '"', facts.modified);
    const range = (method <= Method.Head ? conditions?.range(facts.size, known) : null) ?? new Range(Asks.All, 0, facts.size);
    const status = statusFor(conditions, method, 200, known, range);
    const begun = reply.start(status);
    if (begun === null) return;
    server.advertise(reply.connection);
    begun.field(CONTENT_TYPE, valueOf(isIndex ? HTML : longForm(byExtension(relative) ?? OTHER)));
    begun.field(LAST_MODIFIED, valueOf(httpDate(facts.modified)));
    begun.field(ETAG, valueOf(known.tag));
    const head = endEarly(begun, status, range, facts.size);
    if (head === null) return;
    if (range.asks === Asks.All) head.field(ACCEPT_RANGES, BYTES);
    head.field(CONTENT_LENGTH, FieldValue.number(range.length));
    sendPart(server, reply.connection, head, file, range.start, range.length, method);
  }
}

function directory(path: string, options: JSObject, root: JS): Route {
  if (typeof root !== "string") refuse('The "dir" property must be of type string.');
  if (!path.endsWith("/*")) refuse("To mount a directory, make sure the path ends in `/*`");
  if (option(options, "style") !== undefined) refuse("FrameworkRouter is currently only supported when `development: true`");
  if (path.includes(":")) refuse("Directory routes do not support :parameters; use a fixed prefix ending in `/*`");
  if (path.includes("//")) refuse("Directory route paths cannot contain empty segments");
  return new Directory(handleOf(openToRead(root, 0o200000), "open", root) as Handle, path.slice(0, -1));
}

/** Null if it does not stand for a response. */
export function fixedRoute(path: string, v: JS): Route | null {
  if (!(v instanceof JSObject)) return null;
  const root = option(v, "dir");
  if (root != null) return directory(path, v, root);
  if (v instanceof BlobObject) return v.file === null ? new Static(200, withTypeOf(v, null), new Bytes(v.copy().view())) : new File(200, withTypeOf(v, null), v.copy());
  if (!(v instanceof ResponseObject)) return null;
  const body = v.simplify();
  const status = v.status;
  if (!(body instanceof BlobObject) || body.file === null || !isSendable(status)) return Static.of(v);
  if (body.file?.isByNumber === true) todo("Support serving files from a file descriptor. Please pass a path instead.");
  return new File(status, withTypeOf(body, v.fields), body.copy());
}
