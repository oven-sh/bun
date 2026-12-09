"use dough";
"use on demand";
import { errorOf, latin1, weak } from "dough";
import type { Descriptor, Errno } from "dough";
import { before, lowered } from "../../../bun/net/ascii.ts";
import { parse6 } from "../../../bun/net/address.ts";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { Version } from "../../../bun/crypto/tls-suites.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { Call, Caller, limits, Question } from "../../../bun/http/client.ts";
import { Offer, Place, Pool } from "../../../bun/http/pool.ts";
import { CONNECTION, CONTENT_LENGTH, Fields, FieldValue, HOST, Name, named, TRANSFER_ENCODING, valueOf, writeField } from "../../../bun/http/fields.ts";
import { Method, METHODS } from "../../../bun/http/request-head.ts";
import { Coding, ResponseHead } from "../../../bun/http/response-head.ts";
import { hasNullBody } from "../../../bun/http/status.ts";
import { Parts } from "../../../bun/http/url.ts";
import { alternativeTo, noteAlternatives } from "../../../bun/http3/alternatives.ts";
import { claim, KeepAlive, soon, Task } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Bytes, Queue, Reused } from "../../../bun/net/queue.ts";
import { LostRest, Rest, RestOfFile } from "../../../bun/net/rest.ts";
import { Room } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { newDOMException } from "../../web/dom-exception.ts";
import { standForTask } from "../loop.ts";
import { errorOfSystem, errorWithCode, whenCollected } from "../system.ts";
import { BlobObject, textOf } from "./blob.ts";
import { Failed, NO_BODY, Streamed, USED } from "./body.ts";
import { Route } from "./fetch-options.ts";
import { showRequest, showResponse, Verbosity } from "./fetch-verbose.ts";
import { HeadersObject } from "./headers.ts";
import { Consumer, Incoming, Producer } from "./incoming.ts";
import { Redirect } from "./request.ts";
import { ResponseObject } from "./response.ts";
import { abortError, joined, quietly, resolved, shared, utf8, variable } from "./shared.ts";
import { Sink } from "./sink.ts";
import { rejectsByDefault, Security, usualSecurity } from "./tls-options.ts";
import { Trouble, WRONG_NAME } from "./tls-trouble.ts";
import { textOfHead, Trace } from "./trace.ts";
import { parsed } from "./url.ts";
import { OnAbort, SignalObject } from "../web/signals.ts";
import { Follower } from "../web/events.ts";
import { cancelQuietly, lockNatively } from "../streams/bodies.ts";
import { pump } from "../streams/pump.ts";

const ACCEPT = named("accept");
const ACCEPT_ENCODING = named("accept-encoding");
const ALT_SVC = named("alt-svc");
const USER_AGENT = named("user-agent");
const OF_THE_BODY = ["content-encoding", "content-language", "content-location", "content-type"].map(named);
const CREDENTIALS = ["authorization", "proxy-authorization", "cookie"].map(named);
const NOTHING = new Bytes(new Uint8Array(0));
const ADVICE = "For more information, pass `verbose: true` in the second argument to fetch()";
let agent = "Bun/1.4.6";
export function introduceAs(name: string): void {
  if (name !== "" && !name.includes("\r") && !name.includes("\n") && !name.includes("\0")) agent = latin1(utf8(name));
}

function usualTimeout(): u32 {
  const seconds = Number(variable("BUN_CONFIG_HTTP_IDLE_TIMEOUT") || "300");
  return seconds >= 0 ? Math.min(seconds, 14340) >>> 0 : 300;
}

export function hasRequestBody(method: int): boolean {
  return method !== Method.Get && method !== Method.Head && method !== Method.Trace;
}

export const versions = { offersTwo: false, offersThree: false };

function isSwitchedOn(name: Atom): boolean {
  return !["", "0", "false"].includes(variable(name));
}

function offerFor(route: Route, isDirect: boolean): Offer {
  if (route.offer !== Offer.Either || !isDirect) return route.offer === Offer.Two ? Offer.Two : Offer.One;
  return versions.offersTwo || isSwitchedOn("BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT") ? Offer.Either : Offer.One;
}

function heedsAlternatives(): boolean {
  return versions.offersThree || isSwitchedOn("BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT");
}

function withoutBrackets(name: string): string {
  return name.startsWith("[") && name.endsWith("]") && parse6(name.slice(1, -1)) !== null ? name.slice(1, -1) : name;
}

function placeForQuic(url: Parts, port: u16, security: Security): Place {
  const { options } = security;
  if (options.ciphers !== null || options.maxVersion < Version.Tls13) return unusable("HTTP3Unsupported");
  const place = new Place(url.hostname, port, "", security.serverName || url.bareHostname, joined([url.hostname, String(port), security.key], "\0"));
  place.offer = Offer.Three;
  place.tls = security.contextForQuic(false);
  return place;
}

function unusable(flaw: string): Place {
  const place = new Place("", 0, "", "", "");
  place.unusable = flaw;
  return place;
}

function forHttp({ options }: Security, offer: Offer): void {
  options.alpn = offer === Offer.One ? ["http/1.1"] : offer === Offer.Two ? ["h2"] : ["h2", "http/1.1"];
  options.asksForProofs = true;
}

export function placeFor(url: Parts, route: Route, offersHttp: boolean = true): Place {
  const proxy = route.proxyFor(url);
  const first = proxy?.url ?? url;
  const isTunnel = proxy !== null && url.scheme !== "http";
  const security = url.isSecure || first.isSecure ? (route.security?.current() ?? usualSecurity(false)) : null;
  if (security !== null) security.options.rejectUnauthorized = route.rejects ?? rejectsByDefault();
  const ofProxy = isTunnel && first.isSecure ? (route.securityOfProxy ?? security?.copy() ?? null) : null;
  if (ofProxy !== null && route.securityOfProxy !== null) ofProxy.options.ignoresHost = route.checkIdentityOfProxy !== undefined;
  if (security !== null) security.options.ignoresHost = route.checkIdentity !== undefined && (proxy === null || isTunnel);
  const flaw = security?.flaw() || ofProxy?.flaw() || "";
  if (flaw !== "") return unusable(flaw);
  const key = joined([route.unix, proxy?.key ?? "", proxy === null || isTunnel ? url.scheme + url.host : "", security?.key ?? ""], "\0");
  const isNamed = proxy === null || isTunnel;
  const place = new Place(first.hostname, first.port, route.unix, withoutBrackets((isNamed ? security?.serverName : "") ?? "") || (isNamed ? url : first).bareHostname, key);
  const isChecked = route.checkIdentity !== undefined && security?.options.rejectUnauthorized === true;
  const isDirect = proxy === null && route.unix === "" && security !== null && !isChecked;
  if (route.offer === Offer.Three) return isDirect && security !== null ? placeForQuic(url, url.port, security) : unusable("HTTP3Unsupported");
  const mayGoElsewhere = isDirect && offersHttp && route.offer === Offer.Either && !route.avoidsQuic && route.security?.isPlain !== false;
  const elsewhere = mayGoElsewhere && heedsAlternatives() ? alternativeTo(url.hostname, url.port) : 0;
  if (elsewhere !== 0 && security !== null) {
    const other = placeForQuic(url, elsewhere, security);
    other.isAlternative = true;
    return other;
  }
  if (security !== null && route.security?.isPlain === false) place.family = security.key;
  place.offer = offersHttp ? offerFor(route, isDirect) : Offer.One;
  if (security !== null) forHttp(security, place.offer);
  if (ofProxy !== null) forHttp(ofProxy, Offer.One);
  if (place.offer === Offer.Two && !isDirect) return place;
  place.tls = isTunnel && !url.isSecure ? null : (security?.context(false) ?? null);
  const isStrict = security !== null && security.options.rejectUnauthorized && !isChecked;
  place.resumes = isStrict && offersHttp && !isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE");
  place.tlsOfProxy = ofProxy?.context(false) ?? null;
  place.nameOfProxy = route.securityOfProxy?.serverName ?? "";
  if (isTunnel) place.tunnel = proxy?.connectTo(url) ?? null;
  return place;
}

export function codeOfLookUp(error: int): string {
  const name = "ADDRFAMILY AGAIN BADFLAGS CANCELED FAIL FAMILY MEMORY - - OVERFLOW SERVICE SOCKTYPE - BADHINTS PROTOCOL".split(" ").at(-3000 - error);
  return name === undefined || name === "-" || !isOfLookUp(error) ? "ENOTFOUND" : "EAI_" + name;
}

export function lookUpError(proto: JSObject, hostname: string, error: int, call: string = "getaddrinfo", path: string = ""): JSObject {
  return errorOfSystem(proto, call + " " + codeOfLookUp(error) + " " + hostname, codeOfLookUp(error), path, call, hostname, error);
}

/** What the options come to */
export class Plan {
  method: int = Method.Get;
  /** The name of `Method.Other` */
  token = "";
  fields = new Fields();
  body: Bytes | Streamed = NOTHING;
  /** The part of a file that goes in the place of `body` */
  file: BlobObject | null = null;
  /** Of a stream. -1 if it is not known */
  declaredLength: int = -1;
  redirect: int = Redirect.Follow;
  redirectsLeft: int = 127;
  signal: SignalObject | null = null;
  keepsAlive = true;
  unpacks = true;
  verbosity: Verbosity = Verbosity.None;
  wantsUpgrade = false;
  private readonly added: Name[] = [];
  private readonly spellings: string[] = [];
  private readonly usualTimeout: u32 = usualTimeout();
  timeout: u32 = this.usualTimeout;

  constructor(
    public url: Parts,
    readonly route: Route,
    readonly pool: Pool,
  ) {}

  get verb(): string {
    return this.method === Method.Other ? this.token : METHODS[this.method];
  }

  /** It goes after those of the script. */
  add(spelled: string, value: FieldValue): void {
    const name = named(spelled);
    this.fields.append(name, value);
    if (!this.added.includes(name)) this.added.push(name), this.spellings.push(spelled);
  }

  /** Names and values, one after the other, instead of what it has had */
  replaceFields(all: string[]): void {
    this.fields = new Fields();
    this.added.length = this.spellings.length = 0;
    for (let i = 0; i < all.length; i += 2) {
      const value = all[i + 1] === "" ? null : FieldValue.of(all[i + 1]);
      if (value !== null) this.add(all[i], value);
    }
  }

  /** It says so if it has no body. */
  private get declaresNothing(): boolean {
    return this.method !== Method.Other && hasRequestBody(this.method);
  }

  private writeFraming(out: Queue): void {
    const body = this.body;
    if (body instanceof Bytes) {
      const length = this.file?.size ?? body.bytes.length;
      const isWanted = length > 0 || this.declaresNothing || this.fields.get(CONTENT_LENGTH) === "0";
      if (isWanted) out.addLatin1("Content-Length: " + length + "\r\n");
    } else if (this.declaredLength >= 0) {
      out.addLatin1("Content-Length: " + this.declaredLength + "\r\n");
    } else if (!this.wantsUpgrade) {
      writeField(out, TRANSFER_ENCODING.spelled, valueOf(this.fields.get(TRANSFER_ENCODING) ?? "chunked"));
    }
  }

  head(isShown: boolean = false): Bytes {
    const { fields, url } = this;
    const out = new Queue();
    const proxy = url.isSecure || isShown ? null : this.route.proxyFor(url);
    out.addLatin1(this.verb + (proxy === null ? " " : " http://" + url.host) + url.target + " HTTP/1.1\r\n");
    if (proxy !== null) out.addLatin1("Proxy-Connection: Keep-Alive\r\n");
    proxy?.writeFields(out);
    fields.writeSortedTo(out, this.added);
    this.added.forEach((name, i) => fields.writeAs(out, name, this.spellings[i]));
    if (!fields.has(CONNECTION) && this.keepsAlive) out.addLatin1("Connection: keep-alive\r\n");
    if (!fields.has(USER_AGENT)) out.addLatin1("User-Agent: " + agent + "\r\n");
    if (!fields.has(ACCEPT)) out.addLatin1("Accept: */*\r\n");
    if (!fields.has(HOST)) out.addLatin1("Host: " + url.host + "\r\n");
    if (!fields.has(ACCEPT_ENCODING) && this.unpacks) out.addLatin1("Accept-Encoding: gzip, deflate, br, zstd\r\n");
    this.writeFraming(out);
    out.addLatin1("\r\n");
    return new Bytes(out.take());
  }

  question(): Question {
    const question = new Question(this.method, this.head());
    question.body = this.body instanceof Bytes ? this.body : null;
    const file = this.file;
    if (file !== null) question.file = () => restOf(file);
    question.follows = this.redirect === Redirect.Follow;
    question.refusesRedirects = this.redirect === Redirect.Error;
    question.isChunked = this.declaredLength < 0 && !this.wantsUpgrade;
    question.wantsUpgrade = this.wantsUpgrade;
    question.keepsAlive = this.keepsAlive && !this.fields.closes;
    question.unpacks = this.unpacks;
    question.timeout = this.timeout;
    question.usualTimeout = this.usualTimeout;
    return question;
  }

  /** The fields that subscribers want sent, if they are others */
  announce(trace: Trace, isFirst: boolean): Fields | null {
    const { body, fields } = this;
    const all = fields.all().flatMap(f => [f.name.spelled, f.value.text]);
    if (!fields.has(USER_AGENT)) all.push("User-Agent", agent);
    if (!fields.has(ACCEPT)) all.push("Accept", "*/*");
    if (!fields.has(ACCEPT_ENCODING) && this.unpacks) all.push("Accept-Encoding", "gzip, deflate, br, zstd");
    const length = this.file?.size ?? (body instanceof Bytes ? body.bytes.length : this.declaredLength);
    const isDeclared = length > 0 || (length === 0 && this.declaresNothing);
    return trace.create(isFirst, this.verb, this.url, all, !(body instanceof Bytes) || length > 0, isDeclared ? 0 + length : null);
  }

  /** What is wrong, if anything. */
  follow(status: int, location: string): string {
    if (status !== 303 && this.body instanceof Streamed) return "RequestBodyNotReusable";
    const href = parsed(location, parsed(this.url.href, null))?.href ?? "";
    if (href === "") return "RedirectURLInvalid";
    const from = this.url;
    const to = new Parts(before(href, "#"));
    if (!to.isHttp) return "UnsupportedRedirectProtocol";
    this.url = to;
    if (status === 303 ? this.method !== Method.Get && this.method !== Method.Head : status <= 302 && this.method === Method.Post) {
      this.method = Method.Get;
      for (const name of OF_THE_BODY) this.fields.delete(name);
    }
    if (!from.hasOriginOf(to)) {
      for (const name of CREDENTIALS) this.fields.delete(name);
      this.fields.delete(HOST);
      this.route.unix = "";
    }
    if (!hasRequestBody(this.method)) (this.body = NOTHING), (this.file = null);
    return --this.redirectsLeft === 0 ? "TooManyRedirects" : "";
  }
}

function restOf(part: BlobObject): Rest {
  const opened = E.attempt<Descriptor | Errno>(() => part.file?.open() ?? -9, () => -9);
  return typeof opened === "number" ? new LostRest() : new RestOfFile(opened, part.offset, part.size);
}

/** The body of the request, if it is a stream */
class Upload extends Sink {
  private isOver = false;
  private written: int = 0;

  constructor(private readonly fetching: Fetching) {
    super("FetchRequestBodySink", 7);
  }

  start(mark: int): void {}

  /** Whether there is room for more */
  send(bytes: Uint8Array): boolean {
    if (this.isOver) return true;
    this.written += bytes.length;
    const declared = this.fetching.plan.declaredLength;
    if (declared < 0 || this.written <= declared) return this.fetching.write(bytes, this.written === declared);
    this.isOver = true;
    this.fetching.mismatch(this.written);
    return true;
  }

  write(bytes: Uint8Array): boolean {
    if (this.send(bytes) && !this.isOver) this.fetching.askForRoom();
    return this.isOver;
  }

  flush(waits: boolean): JS {
    return this.isWaitedFor ? this.wait(this.waitedFor) : resolved(0);
  }

  end(): JS {
    return 0;
  }

  fail(reason: JS): void {}

  conclude(): void {
    if (this.isOver) return;
    this.isOver = true;
    if (this.written < this.fetching.plan.declaredLength) this.fetching.mismatch(this.written);
    else this.fetching.endBody();
  }

  cancel(reason: JS): void {
    this.isOver = true;
    this.release(false);
    this.tellClosed(reason);
  }
}

class Relay extends Consumer {
  constructor(
    private readonly upload: Upload,
    private readonly fetching: Fetching,
  ) {
    super();
  }

  take(bytes: Uint8Array): boolean {
    return this.upload.send(bytes);
  }

  gotAll(): void {
    this.upload.conclude();
  }

  gotError(reason: JS): void {
    this.fetching.giveUp(reason);
  }
}

let knowsLimit = false;

export function learnLimit(): void {
  if (knowsLimit) return;
  knowsLimit = true;
  if (shared.binding?.getProp("isInTests") === true) return;
  const most = Number(variable("BUN_CONFIG_MAX_HTTP_REQUESTS"));
  if (Number.isInteger(most) && most >= 1 && most <= 65535) limits.mostActive = most | 0;
}

class Download extends Producer {
  constructor(private readonly fetching: Fetching) {
    super();
  }

  pauseBody(): void {
    this.fetching.pause();
  }

  resumeBody(): void {
    this.fetching.resume();
  }

  cancelBody(): void {
    this.fetching.hangUp(true);
    this.fetching.trace?.failed(abortError(), true);
  }

  wantedBody(reader: JSObject | null): void {
    this.fetching.keep.set(true);
    this.fetching.trace?.tieTo(reader);
  }

  changedHands(): void {
    this.fetching.changedHands();
  }
}

class Leftover extends Task {
  constructor(private readonly fetching: Fetching) {
    super();
  }

  run(): void {
    this.fetching.cancelLeftover();
  }
}

export class Fetching extends Caller implements Alone {
  readonly keep = new KeepAlive();
  readonly trace: Trace | null = Trace.begin();
  private call: Call | null = null;
  private upload: Upload | null = null;
  private relayed: Incoming | null = null;
  private incoming: Incoming | null = null;
  private isRedirected = false;
  /** Where the first redirect came from */
  private asked = "";
  private listener: Follower | null = null;
  private claim: Possession | null = null;

  private signal: Weak<SignalObject> | null = null;

  /** `promise` is let go when it is settled, so that the response can be collected. */
  constructor(
    readonly plan: Plan,
    private promise: JSPromise | null,
  ) {
    super();
  }

  start(): void {
    const place = placeFor(this.plan.url, this.plan.route);
    this.claim = claim(() => this.abandon());
    if (this.claim?.isForsaken === true) return;
    this.keep.set(true);
    if (this.plan.signal !== null) this.heed(this.plan.signal);
    this.attempt(place);
  }

  /** Who can give the signal keeps it. */
  private heed(signal: SignalObject): void {
    this.signal = weak<SignalObject>(1);
    this.signal[0] = signal;
    this.plan.signal = null;
    this.listen(new OnAbort(reason => this.abort(reason)));
  }

  private listen(listener: Follower | null): void {
    const before = this.listener, signal = this.signal?.[0];
    this.listener = listener;
    if (before !== null) signal?.unfollow(before);
    if (listener !== null) signal?.follow(listener);
  }

  /** Null if a subscriber has called it off */
  private tracedQuestion(trace: Trace): Question | null {
    const plan = this.plan;
    const own: Fields = plan.fields;
    plan.fields = plan.announce(trace, !this.isRedirected) ?? own;
    const question = plan.question();
    question.onlooker = trace;
    trace.head = textOfHead(plan.head(true).bytes);
    plan.fields = own;
    return this.promise === null ? null : question;
  }

  /** That is called first */
  private host = "";

  private attempt(place: Place): void {
    const question = this.trace === null ? this.plan.question() : this.tracedQuestion(this.trace);
    if (question === null) return;
    if (this.plan.verbosity !== Verbosity.None) showRequest(this.plan, question, place);
    this.host = place.host;
    learnLimit();
    this.call = new Call(this, place, question, this.plan.pool);
    this.call.start();
  }

  // ── the body of the request ──

  write(bytes: Uint8Array, isAll: boolean): boolean {
    this.trace?.sent(bytes);
    if (isAll) this.trace?.sentAll(true);
    return this.call?.write(bytes) ?? true;
  }

  askForRoom(): void {
    this.call?.askForRoom();
  }

  endBody(): void {
    this.call?.endBody();
  }

  mismatch(written: int): void {
    const message = "Request body of " + written + " bytes does not match the Content-Length of " + this.plan.declaredLength;
    const e = errorWithCode(realm.errorProto, "ERR_HTTP_CONTENT_LENGTH_MISMATCH", message);
    quietly(() => resolved(undefined).whenSettled(() => this.giveUp(e), () => {}));
  }

  private startUpload(body: Streamed): void {
    const upload = new Upload(this);
    this.upload = upload;
    E.attempt(
      () => this.pump(body, upload),
      thrown => this.giveUp(thrown),
    );
  }

  private pump(body: Streamed, upload: Upload): void {
    if (body.stream.isUnusable) return this.giveUp(errorWithCode(realm.errorProto, "ERR_STREAM_CANNOT_PIPE", "Stream already used, please create a new one"));
    const feed = body.feed();
    if (feed !== null) {
      this.relayed = feed;
      lockNatively(body.stream);
      return feed.pipe(new Relay(upload, this), body.stream);
    }
    const result = pump(body.stream, upload);
    if (result instanceof JSPromise) result.whenSettled(() => upload.conclude(), reason => this.giveUp(reason ?? abortError()));
    else upload.conclude();
  }

  hasRoom(): void {
    const body = this.plan.body;
    if (this.upload === null && body instanceof Streamed) this.startUpload(body);
    else if (this.relayed !== null) this.relayed.proceed();
    else this.upload?.tellReady();
  }

  private cancelUpload(reason: JS): void {
    const { upload, relayed } = this;
    const body = this.plan.body;
    this.plan.body = NOTHING;
    this.relayed = null;
    relayed?.cancel();
    if (upload !== null) upload.cancel(undefined);
    else if (body instanceof Streamed) quietly(() => cancelQuietly(body.stream, reason));
  }

  // ── the end ──

  hangUp(isPolite: boolean = false): void {
    const call = this.call;
    this.call = null;
    if (isPolite) call?.skipRest();
    else call?.abort();
    this.keep.set(false);
    this.claim?.delist();
  }

  private abandon(): void {
    this.hangUp();
    this.listen(null);
    this.promise = null;
    this.incoming?.fail(abortError());
    soon(new Leftover(this), null);
  }

  cancelLeftover(): void {
    quietly(() => this.cancelUpload(abortError()));
  }

  private abort(reason: JS): void {
    this.trace?.aborted(reason);
    this.giveUp(reason);
  }

  giveUp(reason: JS, isByChoice: boolean = true): void {
    "use no throw if short";
    this.hangUp();
    this.listen(null);
    this.promise?.reject(reason);
    this.promise = null;
    this.incoming?.fail(reason);
    this.cancelUpload(reason);
    this.trace?.failed(reason, isByChoice);
    this.trace?.tell();
  }

  private errorFor(failure: string, error: int, proto: JSObject = realm.typeErrorProto): JSObject {
    if (failure === "Timeout") return newDOMException("TimeoutError", "The operation timed out.");
    if (failure === "RequestBodyNotReusable") return realm.newError(realm.typeErrorProto, "Request body is a ReadableStream and cannot be replayed for this redirect");
    if (failure === "RequestBodyLengthMismatch") return errorWithCode(realm.errorProto, "ERR_HTTP_CONTENT_LENGTH_MISMATCH", "The file became shorter while it was being uploaded");
    const path = this.promise !== null && this.isRedirected ? this.asked : this.plan.url.shown;
    const isUnknown = isOfLookUp(error);
    const name = error < 0 && !isUnknown ? errorOf(error, "connect", "").code : "";
    const code = failure === "ConnectionClosed" ? "ECONNRESET" : failure === "TLSHandshakeFailed" ? "EPROTO" : name || (failure === "ConnectionRefused" ? "ECONNREFUSED" : failure);
    if (isUnknown) return lookUpError(realm.typeErrorProto, this.host, error, "getaddrinfo", path);
    const call = failure === "ConnectionRefused" || (failure === "FailedToOpenSocket" && name !== "") ? "connect" : "";
    return errorOfSystem(proto, messageFor(failure, code, path), code, path, call, "", 0);
  }

  private askInAnotherWay(isOne: boolean): void {
    if (isOne) this.plan.route.offer = Offer.One;
    this.plan.route.avoidsQuic = true;
    E.attempt(
      () => this.attempt(placeFor(this.plan.url, this.plan.route)),
      thrown => this.giveUp(thrown),
    );
  }

  failed(code: string, error: int, message: string): void {
    standForTask();
    if (code === "HTTP11Required" || code === "HTTP3AlternativeFailed") return this.askInAnotherWay(code === "HTTP11Required");
    const e = this.errorFor(code, error);
    if (message !== "") quietly(() => void e.setProp("message", message));
    this.giveUp(e, false);
  }

  private distrust(code: string, message: string): void {
    const [e, cause] = [realm.typeErrorProto, realm.errorProto].map(proto => this.errorFor(code, 0, proto));
    if (message !== "") quietly(() => void (e.setProp("message", message), cause.setProp("message", message)));
    if (code !== WRONG_NAME) e.append("cause", cause, P.All);
    this.giveUp(e, false);
  }

  refusedByProxy(head: ResponseHead, bytes: Uint8Array): void {
    const text = E.attempt(() => textOf(bytes.subarray(head.textStart, head.textEnd)), () => "");
    const e = errorWithCode(realm.errorProto, "ERR_PROXY_TUNNEL", "Proxy refused to open a tunnel: " + head.status + " " + text);
    e.append("status", head.status, P.All);
    e.append("statusText", text, P.All);
    e.append("headers", new HeadersObject(Fields.parse(bytes, head.fieldsStart, false)), P.All);
    this.giveUp(e, false);
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    const trouble = tls.state === TlsState.Failed ? Trouble.of(tls) : null;
    if (trouble?.isProtocolError === true) this.failed("TLSHandshakeFailed", 0, "");
    else if (trouble !== null) this.distrust(trouble.exactCode, trouble.code === WRONG_NAME ? "" : trouble.message);
    const verdict = trouble === null ? this.plan.route.verdictOn(tls, false, thrown => thrown) : undefined;
    if (verdict === WRONG_NAME) this.distrust(WRONG_NAME, "");
    else if (verdict !== undefined) this.giveUp(verdict, false);
    return this.call !== null;
  }

  // ── the response ──

  pause(): void {
    this.call?.pause();
    this.keep.set(this.incoming?.isTaken === true);
  }

  get readsBody(): boolean {
    return this.incoming?.isRead === true;
  }

  changedHands(): void {
    this.call?.reconsider();
  }

  resume(): void {
    this.call?.resume();
    this.keep.set(this.call !== null);
  }

  private redirect(status: int, location: string, hasBody: boolean): void {
    const upload = this.upload;
    if (hasBody) this.call?.abort();
    this.isRedirected = true;
    this.asked ||= this.plan.url.shown;
    this.trace?.ended();
    this.trace?.tell();
    if (this.promise === null) return;
    E.attempt(
      () => {
        const trouble = this.plan.follow(status, location);
        if (trouble !== "") return this.failed(trouble, 0, "");
        upload?.cancel(undefined);
        this.plan.route.avoidsQuic = false;
        this.attempt(placeFor(this.plan.url, this.plan.route));
      },
      thrown => this.giveUp(thrown),
    );
  }

  /** What has not been read is lost if the signal says so. */
  private spoil(response: JS, reason: JS): void {
    const isTakenOver = response instanceof ResponseObject && response.body instanceof Streamed && response.body.stream.isConsumed;
    if (isTakenOver && this.incoming?.isAwaited === false) this.incoming.fail(abortError());
    this.abort(reason);
    if (!(response instanceof ResponseObject) || response.body === USED || response.body === NO_BODY) return;
    const body = response.body;
    if (body instanceof Streamed) body.stream.failAll(reason);
    else response.body = new Failed(reason);
  }

  private expectBody(response: ResponseObject, length: int): void {
    const incoming = new Incoming(new Download(this), Math.max(length, 0));
    incoming.facts = response.fields?.unpackedFrom ?? 0;
    response.body = this.incoming = incoming;
    this.keep.set(false);
    const { tether } = incoming;
    whenCollected(response, () => tether.to?.abandon());
    this.trace?.tieTo(response);
    if (this.listener === null) return;
    const weak = new E.JSWeakRef(E.NO_SHAPE, response);
    this.listen(new OnAbort(reason => this.spoil(weak.deref(), reason)));
  }

  gotHead(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    standForTask();
    E.attempt(
      () => this.respond(head, bytes, hasBody),
      thrown => this.giveUp(thrown),
    );
  }

  private respond(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    const status = head.status;
    const fields = Fields.parse(bytes, head.fieldsStart, false);
    const { url, route } = this.plan;
    if (url.isSecure && fields.has(ALT_SVC) && route.unix === "" && heedsAlternatives()) noteAlternatives(url.hostname, url.port, fields.get(ALT_SVC) ?? "");
    if (this.plan.verbosity !== Verbosity.None) showResponse(bytes);
    this.trace?.answered(head, bytes);
    if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
      const location = bytes.subarray(head.locationStart, head.locationEnd);
      if (this.plan.redirect === Redirect.Follow && location.length > 0) return this.redirect(status, textOf(location), hasBody);
      if (this.plan.redirect === Redirect.Error) return this.trace?.ended(), this.failed("UnexpectedRedirect", 0, "");
    }
    const response = new ResponseObject();
    if (this.plan.unpacks && head.coding >= Coding.Gzip) fields.unpackedFrom = (1 << head.coding) & 255;
    response.fields = fields;
    response.status = status;
    response.statusText = textOf(bytes.subarray(head.textStart, head.textEnd));
    response.url = before(this.plan.url.href, "#");
    response.isRedirected = this.isRedirected;
    const isNull = (hasNullBody(status) && status !== 101) || this.plan.method === Method.Head;
    if (hasBody && !isNull) {
      this.expectBody(response, head.contentLength);
    } else {
      if (!isNull) response.body = E.newBlock(0);
      this.finish(hasBody);
    }
    this.promise?.fulfill(response);
    this.promise = null;
    if (status === 101) this.trace?.ended();
    this.trace?.tell();
  }

  private finish(hasRest: boolean = false): void {
    this.trace?.ended();
    this.hangUp(hasRest);
    this.isThrough();
  }

  isThrough(): void {
    if (this.plan.body instanceof Reused) this.plan.body.end();
    this.cancelUpload(undefined);
  }

  roomForBody(): Room | null {
    return this.trace?.wantsReceived === true ? null : (this.incoming?.offered() ?? null);
  }

  gotBody(bytes: Uint8Array, isLast: boolean): void {
    const incoming = this.incoming;
    if (incoming !== null) incoming.brought += bytes.length;
    incoming?.add(bytes);
    this.passedOn(incoming, isLast);
  }

  gotUnpacked(bytes: Own<Uint8Array>, isLast: boolean): void {
    const incoming = this.incoming;
    if (incoming !== null) incoming.brought += bytes.length;
    incoming?.adopt(bytes);
    this.passedOn(incoming, isLast);
  }

  private passedOn(incoming: Incoming | null, isLast: boolean): void {
    standForTask();
    if (isLast) incoming?.end();
    if (isLast) this.finish();
    this.trace?.tell();
  }
}

function messageFor(failure: string, code: string, path: string): string {
  if (failure === "ConnectionClosed") return code + ": The socket connection was closed unexpectedly. " + ADVICE;
  if (failure === "FailedToOpenSocket") return code + ": Was there a typo in the url or port?";
  if (failure === "TooManyRedirects") return code + ": The response redirected too many times. " + ADVICE;
  if (failure === "ConnectionRefused") return code + ": Unable to connect. Is the computer able to access the url?";
  if (failure === "TLSHandshakeFailed") return code + ": The TLS handshake failed. Does the server speak TLS on this port?";
  if (failure === "RedirectURLInvalid") return code + ": Redirect URL in Location header is invalid.";
  return code + ' fetching "' + path + '". ' + ADVICE;
}
