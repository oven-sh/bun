import { errorOf, latin1, Path, sys } from "dough";
import { Tls, TlsContext } from "../../bun/crypto/tls.ts";
import { xxHash64 } from "../../bun/hash/xxhash.ts";
import { Asks, Range, Validators } from "../../bun/http/conditions.ts";
import { CONNECTION, CONTENT_DISPOSITION, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, Fields, FieldValue, Initials, LAST_MODIFIED, named, TRANSFER_ENCODING, UPGRADE, valueOf, Written } from "../../bun/http/fields.ts";
import { HTML, isDownloaded, OTHER, TEXT, usualForm } from "../../bun/http/mime.ts";
import { Outlet } from "../../bun/http/outlet.ts";
import { Channel, Exchange, Head, Reply, Unanswered } from "../../bun/http/reply.ts";
import { Method, METHODS, RequestHead } from "../../bun/http/request-head.ts";
import { Priority, Router, Search } from "../../bun/http/router.ts";
import { App } from "../../bun/http/server.ts";
import { hasNullBody, lineFor } from "../../bun/http/status.ts";
import type { Status } from "../../bun/http/status.ts";
import { isAuthority, looselyDecoded, originForm } from "../../bun/http/url.ts";
import { Address, Family, parse6 } from "../../bun/net/address.ts";
import { Listener, ListenOptions } from "../../bun/net/listener.ts";
import { KeepAlive } from "../../bun/net/poller.ts";
import { Bytes } from "../../bun/net/queue.ts";
import { RestOfFile, Unclaimed } from "../../bun/net/rest.ts";
import type { Socket } from "../../bun/net/socket.ts";
import { ACCEPT, EXTENSIONS, KEY, PROTOCOL, VERSION } from "../../bun/websocket/client.ts";
import { acceptFor, hasBrokenCompression, negotiate } from "../../bun/websocket/handshake.ts";
import { $Arriving, $Served, $Source, Blob, Headers, Request, Response } from "./bodies.ts";
import { $CodedError, $CodedTypeError, $isOutOfRange } from "./coded.ts";
import { BunFile } from "./node-bun-files.ts";
import { unlinkSync } from "./node-fs.ts";
import { called, Circle, clampedToU32, Events, outcome, refuse, ServerWebSocket, survive, withPayload } from "./sockets-of-servers.ts";
import { URL } from "./url.ts";
import { option, Security, variable } from "./ways.ts";

export { Request as BunRequest, ServerWebSocket };
export { Request as BunRequest };

const NOTHING = new Bytes(new Uint8Array(0)), ZERO = valueOf("0"), BYTES = valueOf("bytes"), TEXT_VALUE = valueOf(TEXT), ACCEPT_RANGES = named("accept-ranges");
const SWITCHING = lineFor("101 Switching Protocols"), TOO_LARGE = lineFor("413 Request Entity Too Large"), ALL = METHODS.map((name, i) => i), ANY = -1;
const SENT_BEFORE = "Response body already used. A Response body can only be sent once; create a new Response for each request.", TOO_LONG = "Request body exceeded maxRequestBodySize";
const NOTHING_TO_SERVE =
  'Bun.serve() needs either:\n\n  - A routes object:\n     routes: {\n       "/path": {\n         GET: (req) => new Response("Hello")\n       }\n     }\n\n' +
  '  - Or a fetch handler:\n     fetch: (req) => {\n       return new Response("Hello")\n     }\n\nLearn more at https://bun.com/docs/api/http';

type Described = $Shared<{ address: string; family: string; port: number }>;
type Run = (request: Request, serving: Serving) => void;

function describe(address: Address | null): Described | null {
  return address === null || address.family === Family.Unix ? null : { address: address.ip, family: address.family === Family.V6 ? "IPv6" : "IPv4", port: address.port };
}

function isSendable(status: int): status is Status {
  return status >= 100 && status <= 999;
}

function dateIn(text: string | null): number {
  const time = text === null ? NaN : Date.parse(text);
  return time >= 0 ? time : NaN;
}

function validatorsIn(fields: Fields): Validators {
  return new Validators(fields.get(ETAG) ?? "", dateIn(fields.get(LAST_MODIFIED)));
}

/** What a request makes its answer depend on */
function statusUnder(asked: Fields, known: Validators): Status {
  const match = asked.get(named("if-match")), none = asked.get(named("if-none-match"));
  if (match ? !known.matches(match) : known.isNewerThan(dateIn(asked.get(named("if-unmodified-since"))))) return 412;
  return (none ? known.matchesWeakly(none) : known.isNoNewerThan(dateIn(asked.get(named("if-modified-since"))))) ? 304 : 200;
}

function rangeUnder(asked: Fields, size: int, known: Validators): Range {
  const condition = asked.get(named("if-range"));
  return Range.of(condition === null || known.allowsRange(condition, dateIn(condition)) ? asked.get(named("range")) : null, size);
}

/** -1 unless it is nothing but digits */
function lengthIn(fields: Fields): int {
  const text = fields.get(CONTENT_LENGTH) ?? "", length = text !== "" && [...text].every(c => c >= "0" && c <= "9") ? Number(text) : -1;
  return Number.isSafeInteger(length) ? (length as int) : -1;
}

function disposition(name: string): FieldValue | null {
  const bytes = new TextEncoder().encode(name.split("/").findLast(part => part !== "") ?? "");
  return bytes.length === 0 || !bytes.every(c => c === 9 || (c >= 32 && c !== 34 && c !== 92 && c !== 127)) ? null : FieldValue.of('inline; filename="' + latin1(bytes.subarray(0, 992)) + '"');
}

abstract class Route {
  abstract serve(site: Site, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void;
}

class Missing extends Route {
  serve(site: Site, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const answer = reply.start(404);
    if (reply.connection.isMultiplexed) answer?.endBare();
    else answer?.end(NOTHING);
  }
}

class Static extends Route {
  private readonly written: Written;
  private readonly known: Validators;

  constructor(
    private readonly status: Status,
    fields: Fields,
    private readonly body: Bytes,
  ) {
    super();
    const tag = fields.has(ETAG) || body.bytes.length === 0 ? null : valueOf('"' + xxHash64(0n, body.bytes).toString(16).padStart(16, "0") + '"');
    this.written = new Written(fields, tag, false);
    if (tag !== null) fields.append(ETAG, tag);
    this.known = validatorsIn(fields);
  }

  serve(site: Site, request: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const status = this.status === 200 && method <= Method.Head && request.isConditional ? statusUnder(Fields.parse(bytes, request.fieldsStart, false, Initials.OfConditions), this.known) : this.status;
    const head = reply.start(status);
    if (head === null) return;
    head.written(this.written);
    if (method === Method.Head || status !== this.status) {
      if (status !== 304 && status >= 200 && (status !== 204 || reply.connection.isMultiplexed)) head.spelledField(CONTENT_LENGTH, status !== this.status || hasNullBody(status) ? ZERO : FieldValue.number(this.body.bytes.length));
      head.endBare();
    } else if (status === 304) {
      head.endBare();
    } else {
      head.end(hasNullBody(status) ? NOTHING : this.body);
      if (reply.connection.watch(new Counted(site))) site.pending++;
    }
  }
}

class Counted extends Exchange {
  constructor(private readonly site: Site) {
    super();
  }

  finished(): void {
    this.site.completed();
  }

  aborted(): void {
    this.site.completed();
  }
}

/** It leads to a function. Without names that is `fetch`. */
class Call extends Route {
  constructor(
    private readonly run: Run,
    private readonly names: $Shared<string[]> | null,
    private readonly isForUpgrades: boolean,
  ) {
    super();
  }

  forUpgrades(): Call {
    return new Call(this.run, this.names, true);
  }

  private parameters(path: Uint8Array, bounds: usize[]): $Shared<$Record<string>> | undefined {
    if (this.names === null) return undefined;
    const found: $Shared<$Record<string>> = new $Record<string>();
    this.names.forEach((name, i) => void (name === "" || found.$set(name, i * 2 < bounds.length ? looselyDecoded(path.subarray(bounds[i * 2], bounds[i * 2 + 1])) : "")));
    return found;
  }

  serve(site: Site, head: RequestHead, bytes: Uint8Array, method: int, search: Search, reply: Unanswered): void {
    const fields = Fields.parse(bytes, head.fieldsStart, false, Initials.All), mayHaveBody = method !== Method.Get && method !== Method.Head && method !== Method.Trace;
    if (this.isForUpgrades && !(head.hasUpgrade && fields.get(KEY)?.length === 24)) return;
    if (mayHaveBody && head.contentLength > site.mostBodyBytes) {
      const refusal = reply.take()?.startWith(TOO_LARGE, false);
      refusal?.closeAfterwards();
      return refusal?.endBare();
    }
    const { connection } = reply, path = originForm($decodeUtf8(bytes.subarray(head.methodEnd + 1, head.targetEnd))), host = latin1(bytes.subarray(head.hostStart, head.hostEnd));
    const body = mayHaveBody && (head.contentLength > 0 || head.isChunked) ? new $Arriving(() => connection.resume(), () => connection.resume()) : null;
    const request = new Request(new $Served(path.startsWith("/") && isAuthority(host) ? site.scheme + "://" + host + path : path, METHODS[method], fields, body, this.parameters(head.path(bytes), search.parameters)), undefined);
    const serving = new Serving(site, request, reply.take(), connection, body);
    connection.exchange = serving;
    serving.isUpgradable = this.isForUpgrades && !connection.isMultiplexed;
    site.servings.set(request, serving);
    site.pending++;
    connection.sendWhatWaits();
    $tellLater(() => serving.run(this.run));
  }
}

/** A request that the program answers */
class Serving extends Exchange {
  isUpgradable = false;
  private isUpgraded = false;
  private isOver = false;
  private hasTriedToMend = false;
  private failure: unknown = undefined;
  private failureStatus: Status = 500;
  private isBodyRefused = false;
  private bodyBytes: number = 0;
  private outlet = new Outlet(null);
  private source: $Source | null = null;
  private isReading = false;
  private isFlushDue = false;

  constructor(
    readonly site: Site,
    private readonly request: Request,
    private reply: Reply | null,
    readonly connection: Channel,
    private body: $Arriving | null,
  ) {
    super();
  }

  received(bytes: Uint8Array, isLast: boolean): void {
    const { body } = this;
    if (body === null) return;
    this.isBodyRefused = (this.bodyBytes += bytes.length) > this.site.mostBodyBytes;
    if (this.isBodyRefused) return this.connection.refuseBody();
    if (isLast) this.body = null;
    if (!body.add(bytes, isLast)) this.connection.pause();
  }

  drained(): void {
    $tellLater(() => this.sendMore());
  }

  private conclude(): void {
    const { body, source } = this;
    this.body = this.source = null;
    this.isOver = true;
    this.site.servings.delete(this.request);
    $tellLater(() => {
      source?.cancel(this.request.$cause());
      body?.fail(this.isBodyRefused ? new Error(TOO_LONG) : this.request.$cause());
      this.site.completed();
    });
  }

  finished(): void {
    this.conclude();
  }

  aborted(): void {
    const { reply } = this;
    this.reply = null;
    reply?.abandon();
    this.outlet.abandon();
    $tellLater(() => this.request.$abort(this.isBodyRefused ? TOO_LONG : "The connection was closed."));
    this.conclude();
  }

  get isAnswered(): boolean {
    return this.reply === null;
  }

  /** Null if it has been answered. */
  private start(status: Status): Head | null {
    const { reply } = this;
    this.reply = null;
    return reply?.start(status) ?? null;
  }

  refuseUpgrade(): false {
    const head = this.start(426);
    head?.spelledField(VERSION, valueOf("13"));
    head?.closeAfterwards();
    head?.endBare();
    return false;
  }

  beginUpgrade(): Head | null {
    const { reply } = this;
    this.reply = null;
    if (reply === null) return null;
    this.isUpgraded = this.isOver = true;
    this.site.servings.delete(this.request);
    this.site.pending--;
    return reply.startWith(SWITCHING, true);
  }

  run(handler: Run): void {
    try {
      if (!this.isOver) handler(this.request, this);
    } catch (e) {
      this.rejected(e);
    }
  }

  take<T>(made: T): void {
    $asMade(made, it => {
      if (it instanceof Response) this.send(it);
      else if ($isPromise(it)) it.then(value => this.take(value), (e: unknown) => this.rejected(e));
      else if (it instanceof Error) this.rejected(it);
      else this.complain(it);
    }, "Response Promise Error", () => this.complain(made));
  }

  private rejected(reason: unknown): void {
    if (!this.isAnswered) this.handle(reason, 500);
    else if (this.isUpgraded) survive(reason);
  }

  private complain<T>(value: T): void {
    if (this.isAnswered) return;
    if (this.hasTriedToMend) return this.giveUp(this.failure, this.failureStatus);
    console.error("error: Expected a Response object, but received '" + Bun.inspect(value, { depth: 2 }) + "'");
    if (this.site.isDevelopment) this.sendText(200, TEXT_VALUE, "Welcome to Bun! To get started, return a Response object.");
    else $below(() => this.start(204)?.end(NOTHING));
  }

  private sendText(status: Status, type: FieldValue, text: string): void {
    $below(() => {
      const head = this.start(status);
      if (head === null) return;
      head.field(CONTENT_TYPE, type);
      if (this.request.method !== "HEAD") return head.endWithText(text);
      head.field(CONTENT_LENGTH, FieldValue.number(text.length));
      head.endBare();
    });
  }

  /** An error, before anything has been sent */
  private handle(e: unknown, usual: Status): void {
    const mend = this.hasTriedToMend ? null : this.site.onError;
    if (mend === null) return this.giveUp(e, usual);
    this.hasTriedToMend = true;
    this.failure = e;
    this.failureStatus = usual;
    try {
      mend(e, this);
    } catch (other) {
      if (!this.isAnswered) this.giveUp(other, 500);
    }
  }

  /** The page for developers has no more than the message. */
  private giveUp(e: unknown, status: Status): void {
    this.isUpgradable = false;
    if (status !== 500) return this.site.isDevelopment && survive(e), $below(() => this.start(status)?.end(NOTHING));
    if (!this.site.isDevelopment) return survive(e), this.sendText(500, valueOf("text/plain"), "Something went wrong!");
    const message = this.request.method + " - " + new URL(this.request.url, "http://localhost").pathname + " failed";
    console.error(message);
    survive(e);
    this.sendText(500, valueOf(HTML), message);
  }

  private begin(status: Status, fields: Fields): Head | null {
    const head = this.start(status);
    head?.fields(fields);
    return head;
  }

  private send(response: Response): void {
    const { status } = response;
    if (this.isAnswered) return response.$discard();
    if (!isSendable(status)) return this.handle(new Error("Cannot send a Response with status " + status + ". HTTP status codes must be between 100 and 999 (Response.error() returns status 0)."), 500);
    try {
      $below(() => this.trySending(response, status));
    } catch (e) {
      if (this.isAnswered) survive(e);
      else this.handle(e, 500);
    }
  }

  private trySending(response: Response, status: Status): void {
    const fields = response.headers.$fields, isHead = this.request.method === "HEAD", type = response.$usualType(), sort = response.$sortOfBody();
    this.isUpgradable = false;
    if (fields.unpackedFrom !== 0) fields.delete(CONTENT_ENCODING), fields.delete(CONTENT_LENGTH);
    if (hasNullBody(status)) return response.$discard(), this.sendNothing(fields, status);
    if ($mentions("node:bun/files") && response.$file() !== null) return this.sendFile(fields, status, response.$file() as BunFile);
    if (isHead && sort < 2) return this.sendHeadOfNothing(fields, status, sort === 1);
    if (response.bodyUsed) throw new $CodedTypeError("ERR_BODY_ALREADY_USED", SENT_BEFORE);
    const given = response.$source(), whole = given?.atOnce() ?? null, source = whole === null ? given : null, bytes = whole !== null ? whole.$items : given === null ? response.$taken() : NOTHING.bytes;
    if (isHead) source?.cancel(undefined);
    const head = this.begin(status, fields);
    if (head === null) return;
    if (source !== null && isHead) return head.endWithoutLength(true);
    if (source !== null) return this.stream(head, source);
    if (type !== "" && !fields.says(CONTENT_TYPE)) head.field(CONTENT_TYPE, valueOf(type));
    if (!isHead) return head.endWithCopy(bytes);
    head.field(CONTENT_LENGTH, FieldValue.number(bytes.length));
    head.endBare();
  }

  private sendNothing(fields: Fields, status: Status): void {
    const length = lengthIn(fields), head = this.begin(status, fields);
    if (status !== 304) return head?.end(NOTHING);
    if (length >= 0) head?.field(CONTENT_LENGTH, FieldValue.number(length));
    head?.endBare();
  }

  private sendHeadOfNothing(fields: Fields, status: Status, isEmpty: boolean): void {
    const isChunked = !this.connection.isMultiplexed && fields.has(TRANSFER_ENCODING), length = Math.max(lengthIn(fields), isEmpty ? 0 : -1), head = this.begin(status, fields);
    if (isChunked || length < 0) return head?.endWithoutLength(isChunked);
    head?.field(CONTENT_LENGTH, FieldValue.number(length));
    head?.endBare();
  }

  /** Of a file that cannot be opened */
  private statusFor(error: int): Status {
    return this.hasTriedToMend ? 500 : error === -2 || error === -20 || error === -21 || error === -36 ? 404 : error === -13 || error === -1 ? 403 : 500;
  }

  private sendFile(given: Fields, status: Status, blob: BunFile): void {
    const path = blob.$path, name = typeof path === "string" ? Path.of(path) : null, facts = new BigInt64Array(18);
    const opened = typeof path !== "string" ? sys.duplicate(path, 1030, 3) : name === null ? -22 : sys.open(-100, name, 0o2004000, 0);
    if (typeof opened === "number") return this.handle(errorOf(opened, name === null ? "fstat" : "open", blob.name ?? "", undefined), name === null ? 500 : this.statusFor(opened));
    const kind = sys.describe(opened, facts) < 0 ? 0o40000 : Number(facts[3] & 0o170000n), size = Number(facts[6]) as int;
    using file = new Unclaimed(opened);
    if (kind === 0o40000) return this.handle(new SystemError("Cannot stream a directory as a response body", "EISDIR", -21, "read", blob.name, undefined), this.statusFor(-21));
    check(kind === 0o100000);
    const fields = given.clone(), start = Math.min(blob.$from, size), length = Math.max(Math.min(blob.$to, size) - start, 0) as int, hasRange = fields.has(CONTENT_RANGE), isHead = this.request.method === "HEAD";
    const range = length < size || status !== 200 || !(isHead || this.request.method === "GET") || hasRange ? new Range(Asks.All, start, length) : rangeUnder(this.request.headers.$fields, size, validatorsIn(fields));
    const type = usualForm(fields.get(CONTENT_TYPE) || OTHER), isImplied = fields.get(CONTENT_TYPE) === blob.type;
    if (isImplied) fields.delete(CONTENT_TYPE);
    const isSlice = range.asks === Asks.All && name !== null && range.length < size && (fields.count === 0 || hasRange), called = !fields.has(CONTENT_DISPOSITION) && isDownloaded(type) ? disposition(blob.name ?? "") : null;
    const head = this.begin(range.asks === Asks.Nothing ? 416 : range.asks === Asks.Part || isSlice ? 206 : status, fields);
    if (head === null) return;
    if (range.asks !== Asks.Nothing) {
      if (isImplied) head.field(CONTENT_TYPE, valueOf(type));
      if (called !== null) head.field(CONTENT_DISPOSITION, called);
      head.field(CONTENT_LENGTH, FieldValue.number(range.length));
    }
    if (range.asks !== Asks.All || (isSlice && !hasRange)) head.field(CONTENT_RANGE, valueOf(range.describe(isSlice ? "*" : String(size))));
    if (range.asks !== Asks.All) head.field(ACCEPT_RANGES, BYTES);
    if (range.asks === Asks.Nothing) head.end(NOTHING);
    else if (isHead) head.endBare();
    else head.endWithRest(new RestOfFile(file.take(), range.start, range.length, name !== null));
  }

  private stream(head: Own<Head>, source: $Source): void {
    this.outlet.attach(head);
    this.source = source;
    $tellLater(() => this.sendMore());
    this.flushLater();
  }

  /** After the jobs, which may bring more */
  private flushLater(): void {
    if (this.isFlushDue) return;
    this.isFlushDue = true;
    $asTask(() => {
      this.isFlushDue = false;
      $below(() => this.outlet.commit(false));
    });
  }

  private sendMore(): void {
    const { source } = this;
    if (source === null || this.isReading) return;
    this.isReading = true;
    source.next().then(
      (part: Buffer | undefined) => {
        this.isReading = false;
        if (part === undefined) this.source = null;
        else this.flushLater();
        $below(() => void (part === undefined ? this.outlet.endChunks(NOTHING.bytes) : this.outlet.write(part.$items, false) && this.drained()));
      },
      (e: unknown) => {
        this.source = null;
        survive(e);
        $below(() => this.outlet.abandon());
      },
    );
  }
}

class Entry<T extends Route> {
  constructor(
    readonly path: string,
    readonly method: int,
    readonly route: T,
  ) {}
}

function parameterNames(path: string): $Shared<string[]> {
  const names = path.split("/").filter(it => it.startsWith(":")).map(it => it.slice(1));
  check(new Set(names).size === names.length && !names.some(it => it[0] >= "0" && it[0] <= "9"));
  return names;
}

function runnerOf(f, server: Server): Run {
  return (request, serving) => serving.take(called(f, server, request, server));
}

class Routes {
  readonly calls: Entry<Call>[] = [];
  readonly fixed: Entry<Route>[] = [];
  readonly negative: string[] = [];

  constructor(private readonly server: Server) {}

  private fix(path: string, method: int, response: Response): void {
    const { status } = response;
    if (!isSendable(status)) refuse("Cannot use a Response with status " + status + " as a static route. HTTP status codes must be between 100 and 999 (Response.error() returns status 0).");
    if ($mentions("node:bun/files") && response.$file() !== null) return void this.fixed.push(new Entry<Route>(path, method, new Call((request, serving) => serving.take(response.clone()), [], false)));
    if (response.bodyUsed) refuse("Response body has already been used");
    const copy = response.clone(), type = copy.$usualType();
    if (copy.$source() !== null) refuse("Body must be fully buffered before it can be used in a static route. Consider calling new Response(await response.blob()) to buffer the body.");
    if (type === TEXT && !copy.headers.$fields.has(CONTENT_TYPE)) copy.headers.$fields.append(CONTENT_TYPE, TEXT_VALUE);
    this.fixed.push(new Entry<Route>(path, method, new Static(status, copy.headers.$fields, new Bytes(copy.$taken().slice()))));
  }

  /** Whether it is something to serve */
  private add<T>(path: string, method: int, to: T, alsoForHead: boolean): boolean {
    return $asMade(to, (it): boolean => {
      if (it instanceof Response) return this.fix(path, method, it), true;
      if (it instanceof Blob) return this.fix(path, method, new Response(it)), true;
      if ($kindOf(it) !== $Kind.Function) return false;
      const call = new Call(runnerOf($isDynamic(to) ? to : it, this.server), parameterNames(path), false);
      this.calls.push(new Entry(path, method, call));
      if (alsoForHead) this.calls.push(new Entry(path, Method.Head, call));
      return true;
    }, "Response Blob Function", (): boolean => false);
  }

  private addFor(path: string, methods, name): boolean {
    const to = option(methods, name);
    return to !== undefined && this.add(path, METHODS.indexOf(name), to, name === "GET" && option(methods, "HEAD") === undefined);
  }

  read(path: string, to): void {
    if (to === undefined || path === "") return;
    if (!path.startsWith("/")) refuse('Invalid route "' + path + "\". Path must start with '/'");
    if ([...path].some(c => c > "\x7f")) refuse('Invalid route "' + path + '". Please encode all non-ASCII characters in the path.');
    if (to === false) return void this.negative.push(path);
    if (this.add(path, ANY, to, false)) return;
    const found = [this.addFor(path, to, "CONNECT"), this.addFor(path, to, "DELETE"), this.addFor(path, to, "GET"), this.addFor(path, to, "HEAD"), this.addFor(path, to, "OPTIONS")];
    check([...found, this.addFor(path, to, "PATCH"), this.addFor(path, to, "POST"), this.addFor(path, to, "PUT"), this.addFor(path, to, "TRACE")].includes(true));
  }

  router(fetch: Run | null, upgrades: boolean): Router<Route> {
    const router = new Router<Route>(), usual = fetch === null ? null : new Call(fetch, null, false), otherwise: Route = usual ?? new Missing();
    let isCovered = false;
    const add = (path: string, method: int, route: Route): void => {
      router.add(method === ANY ? ALL : [method], path, method === ANY ? Priority.Low : Priority.Medium, route);
      isCovered ||= path === "/*" && method === ANY;
    };
    for (const { path, method, route } of this.calls) {
      add(path, method, route);
      if (upgrades && (method === ANY || method === Method.Get)) router.add([Method.Get], path, Priority.High, route.forUpgrades());
    }
    const hasUpgradesForAll = isCovered;
    for (const path of this.negative) {
      router.add([Method.Head], path, Priority.Medium, otherwise);
      router.add(ALL, path, Priority.Low, otherwise);
    }
    for (const { path, method, route } of this.fixed) {
      if (method <= Method.Head && !this.calls.some(c => c.method === Method.Head && c.path === path)) router.add([Method.Head], path, Priority.Medium, route);
      add(path, method, route);
    }
    if (upgrades && !hasUpgradesForAll && usual !== null) router.add([Method.Get], "/*", Priority.High, usual.forUpgrades());
    if (!isCovered) router.add(ALL, "/*", Priority.Low, otherwise);
    return router;
  }
}

class Site extends App {
  router = new Router<Route>();
  readonly servings = new Map<Request, Serving>();
  readonly circle = new Circle(() => this.left());
  readonly keep = new KeepAlive();
  security: TlsContext | null = null;
  onError: ((e: unknown, serving: Serving) => void) | null = null;
  allClosed: Promise<void> | null = null;
  mostBodyBytes: number = 134217728;
  pending = 0;
  isDevelopment = true;
  isListening = false;
  isClosing = false;

  get scheme(): string {
    return this.security === null ? "http" : "https";
  }

  accepted(socket: Socket): void {
    super.accepted(socket);
    if (!$mentions("node:bun/secure") || this.security === null) return;
    socket.secure(Tls.server(this.security, false, false), NOTHING.bytes);
    socket.setTimeout(10);
  }

  private route(head: RequestHead, bytes: Uint8Array, unanswered: Unanswered): void {
    const method = head.method(bytes);
    for (let skips = 0; !unanswered.isTaken; skips++) {
      const search = new Search(skips), route = this.router.find(method, head.path(bytes), search);
      if (route === null) {
        const answer = unanswered.start(method >= 0 ? 404 : 501);
        answer?.closeAfterwards();
        return answer?.end(NOTHING);
      }
      if (head.expectsContinue && skips === 0) unanswered.connection.invite(head.contentLength > this.mostBodyBytes);
      route.serve(this, head, bytes, method, search, unanswered);
    }
  }

  serve(head: RequestHead, bytes: Uint8Array, reply: Own<Reply>): void {
    using unanswered = new Unanswered(reply);
    try {
      this.route(head, bytes, unanswered);
    } catch (e) {
      $tellLater(() => survive(e));
    }
  }

  get isClosed(): boolean {
    return this.pending <= 0 && !this.isListening && this.circle.sockets.size + this.connectionCount() === 0;
  }

  completed(): void {
    this.pending--;
    this.left();
  }

  left(): void {
    if (this.isClosing || !this.isClosed) return;
    const promise = this.allClosed;
    this.allClosed = null;
    if (promise !== null) $asTask(() => promise.$accept(undefined));
    this.keep.set(false);
  }

  whileClosing(close: () => void): void {
    this.isClosing = true;
    $below(close);
    this.isClosing = false;
    this.left();
  }
}

class Taken extends SystemError {
  constructor(
    error: int,
    message: string,
    path: string,
    public address: string | undefined,
    public port: number | undefined,
  ) {
    super(message || errorOf(error, "listen", path, undefined).message, errorOf(error, "", "", undefined).code, error, "listen", path || undefined, undefined);
  }

  $eachOwn(visit): void {
    visit("code", this.code);
    if (this.path !== undefined) visit("path", this.path);
    visit("syscall", this.syscall);
    visit("errno", this.errno);
    if (this.address !== undefined) visit("address", this.address);
    if (this.port !== undefined) visit("port", this.port);
  }
}

function usualPort(): number {
  for (const text of [variable("BUN_PORT"), variable("PORT"), variable("NODE_PORT")]) if (String(Number(text) & 65535) === text) return Number(text);
  return 3000;
}

function isValidKey(key: string): boolean {
  return key.length === 24 && key.endsWith("==") && [...key.slice(0, 22)].every(c => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "+" || c === "/");
}

export class Server {
  readonly #site = new Site();
  #hostname = "";
  #unix = "";
  #id = "";
  #port: u16 = 0;
  #listener: Listener | null = null;
  #routes = new Routes(this);
  #fetch: Run | null = null;
  #ask: ((request: Request) => Promise<Response>) | null = null;
  #isTerminated = false;
  #url: URL | null = null;

  constructor(options) {
    const site = this.#site, listening = new ListenOptions(), development = option(options, "development"), idle: number = option(options, "idleTimeout") ?? 10, port = Number(option(options, "port") ?? usualPort());
    if (!Number.isInteger(idle)) refuse("Bun.serve expects idleTimeout to be an integer");
    if (idle > 255) refuse("Bun.serve expects idleTimeout to be 255 or less");
    if (!Number.isInteger(port)) $isOutOfRange("options.port", "an integer", port);
    if (port < 0 || port > 65535) $isOutOfRange("options.port", ">= 0 and <= 65535", port);
    this.#port = port & 65535;
    this.#hostname = option(options, "hostname") || option(options, "host") || "";
    this.#unix = option(options, "unix") ?? "";
    this.#id = option(options, "id") ?? "";
    if (this.#unix !== "" && this.#hostname !== "") refuse("Cannot specify both hostname and unix");
    site.isDevelopment = development === undefined ? variable("NODE_ENV") !== "production" && variable("BUN_ENV") !== "production" : !!development;
    site.idleTimeout = Math.max(idle, 0) & 255;
    site.mostBodyBytes = Math.max(option(options, "maxRequestBodySize") ?? site.mostBodyBytes, 0);
    site.speaks1 = option(options, "http1") ?? true;
    site.speaks2 = option(options, "http2") ?? false;
    if (!site.speaks1 && !site.speaks2) refuse("Cannot disable http1 without enabling http2 or http3");
    this.reload(options);
    if ($mentions("node:bun/secure") && option(options, "tls")) check(!Array.isArray(option(options, "tls"))), (site.security = new Security(option(options, "tls")).forServer(site.speaks1, site.speaks2));
    listening.reusesPort = option(options, "reusePort") ?? (development === undefined ? variable("NODE_UNIQUE_ID") !== "" : !development);
    listening.isOnly6 = option(options, "ipv6Only") ?? false;
    listening.defersAccept = true;
    const listener = this.#unix !== "" ? Listener.unix(this.#unix, listening) : Listener.tcp(this.#hostname, this.#port, listening);
    if (typeof listener === "number") throw this.#failureToListen(listener);
    listener.acceptor = site;
    this.#listener = listener;
    this.#port = listener.address()?.port ?? this.#port;
    site.isListening = true;
    site.keep.set(true);
  }

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  #failureToListen(error: int): Error {
    if (this.#unix !== "") return new Taken(error, "", this.#unix, this.#unix, undefined);
    const message = error === -13 ? "permission denied " + (this.#hostname || "0.0.0.0") + ":" + this.#port : error === -98 ? "Failed to start server. Is port " + this.#port + " in use?" : "";
    return new Taken(error, message, "", this.#hostname || undefined, this.#port);
  }

  reload(options): this {
    const site = this.#site, routes = option(options, "routes") ?? option(options, "static"), fetch = option(options, "fetch"), error = option(options, "error"), websocket = option(options, "websocket");
    if (error != null && typeof error !== "function") refuse("Expected error to be a function");
    if (fetch != null && typeof fetch !== "function") refuse("Expected fetch() to be a function");
    const next = new Routes(this);
    if (routes !== undefined) $eachProperty(routes, (path, to) => next.read(path, to));
    else next.calls.push(...this.#routes.calls);
    if (fetch == null && this.#fetch === null && next.calls.length + next.fixed.length === 0) refuse(NOTHING_TO_SERVE);
    if (websocket != null) site.circle.events = new Events(websocket);
    if (error != null) site.onError = (e, serving) => serving.take(called(error, this, e));
    if (fetch != null) this.#fetch = runnerOf(fetch, this);
    if (fetch != null && $mentions("fetch")) this.#ask = async request => ((await called(fetch, this, request, this)) ?? $failing("fetch() returned an empty value")) as Response;
    this.#routes = next;
    site.router = next.router(this.#fetch, site.circle.events !== null);
    return this;
  }

  async fetch<I>(input: I, init?): Promise<Response> {
    if (this.#ask === null) throw new Error("fetch() requires the server to have a fetch handler");
    const request = $asMade(input, (it): Request => (it instanceof Request ? it.clone() : new Request(new URL($textOf(it), this.#origin(this.#hostname || "0.0.0.0")), init))), made = await this.#ask(request);
    return made.$comesFrom(made.status, request.url, made.redirected);
  }

  upgrade(request: Request, options?): boolean {
    const { circle } = this.#site, { events } = circle, serving = this.#site.servings.get(request), asked = request.headers.$fields, key = asked.get(KEY) ?? "";
    if (events === null) refuse('To enable websocket support, set the "websocket" object in Bun.serve({})');
    if (this.#isTerminated || serving === undefined || serving.isAnswered || !serving.isUpgradable || !asked.lists(UPGRADE, "websocket") || !isValidKey(key)) return false;
    if (asked.get(VERSION) !== "13") return $below(() => void serving.refuseUpgrade()), false;
    const offers = hasBrokenCompression(asked.get(named("user-agent")) ?? "") ? "" : (asked.get(EXTENSIONS) ?? ""), fields = new Headers(option(options, "headers")).$fields;
    const protocols = fields.get(PROTOCOL) ?? asked.get(PROTOCOL) ?? "", agreement = events.behavior.negotiates ? negotiate(offers, events.behavior.serverBits, events.behavior.clientBits) : null;
    for (const name of [UPGRADE, CONNECTION, ACCEPT, KEY, VERSION, PROTOCOL, EXTENSIONS]) fields.delete(name);
    const head = serving.beginUpgrade();
    if (head === null) return false;
    head.fields(fields);
    head.spelledField(UPGRADE, valueOf("websocket"));
    head.spelledField(CONNECTION, valueOf("Upgrade"));
    head.spelledField(ACCEPT, valueOf(acceptFor(key)));
    if (protocols !== "") head.spelledField(PROTOCOL, valueOf(protocols.split(",")[0]));
    if (agreement !== null) head.spelledField(EXTENSIONS, valueOf(agreement.response));
    const socket = head.upgrade();
    if (socket !== null) new ServerWebSocket(circle, option(options, "data"), request).$open(socket, agreement);
    return $tellAll(), socket !== null;
  }

  publish<T>(topic: string, data: T, compress: boolean = true): number {
    if (this.#site.circle.events === null) return 0;
    if (topic === "") throw new Error("publish requires a topic string");
    const sent = withPayload("publish", data, (bytes, opcode) => outcome(this.#site.circle.topics.publish(topic, null, bytes, opcode, compress), bytes.length));
    return $tellAll(), sent;
  }

  subscriberCount(topic: string): number {
    return this.#site.circle.topics.count(topic);
  }

  requestIP(request: Request): Described | null {
    return describe(this.#site.servings.get(request)?.connection.remoteAddress() ?? null);
  }

  timeout(request: Request, seconds: number): void {
    this.#site.servings.get(request)?.connection.setTimeout(Math.min(clampedToU32(seconds), 255));
  }

  closeIdleConnections(): number {
    let count = 0;
    if (!this.#site.isClosing) this.#site.whileClosing(() => void (count = this.#site.closeIdle(false)));
    return count;
  }

  #terminate(): void {
    this.#isTerminated = true;
    this.#site.keep.set(false);
    this.#site.closeAll();
    for (const socket of [...this.#site.circle.sockets].reverse()) socket.$dismiss();
  }

  stop(isAbrupt?: boolean): Promise<void> {
    const site = this.#site, promise = site.isClosed ? Promise.resolve() : (site.allClosed ??= new Promise<void>()), { isListening } = site;
    site.isListening = false;
    this.#listener?.close();
    this.#listener = null;
    try {
      if (isListening && this.#unix !== "" && !this.#unix.startsWith("\0")) unlinkSync(this.#unix);
    } catch {}
    if (isAbrupt === true && !this.#isTerminated && (isListening || !site.isClosing)) site.whileClosing(() => this.#terminate());
    else if (isListening) site.whileClosing(() => void site.closeIdle(true));
    return promise;
  }

  ref(): this {
    this.#site.keep.set(!this.#site.isClosed);
    return this;
  }

  unref(): this {
    this.#site.keep.set(false);
    return this;
  }

  #origin(hostname: string): string {
    return this.protocol + "://" + (parse6(hostname) !== null ? "[" + hostname + "]" : hostname) + ":" + this.#port + "/";
  }

  get url(): URL {
    return (this.#url ??= new URL(this.#unix === "" ? this.#origin(this.#hostname || "localhost") : "unix://" + this.#unix));
  }

  get address(): Described | string | null {
    return this.#unix || describe(this.#listener?.address() ?? null);
  }

  get port(): number | undefined {
    return this.#unix === "" ? this.#port : undefined;
  }

  get hostname(): string | undefined {
    return this.#unix === "" ? this.#hostname || "localhost" : undefined;
  }

  get protocol(): string {
    return this.#site.scheme;
  }

  get development(): boolean {
    return this.#site.isDevelopment;
  }

  get id(): string {
    return this.#id;
  }

  get pendingRequests(): number {
    return this.#site.pending;
  }

  get pendingWebSockets(): number {
    return this.#site.circle.sockets.size;
  }

  [Symbol.dispose](): void {
    this.stop(true);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.stop(true);
  }
}

function $failing(message: string): never {
  throw new Error(message);
}

export function serve(options): Server {
  return new Server(options);
}
