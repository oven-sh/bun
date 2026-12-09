import { errorOf } from "dough";
import type { Tls } from "../../bun/crypto/tls.ts";
import { isOfLookUp } from "../../bun/dns/at-once.ts";
import { Call, Caller, limits, Question } from "../../bun/http/client.ts";
import { CONNECTION, CONTENT_LENGTH, Fields, HOST, Initials, named, valueOf } from "../../bun/http/fields.ts";
import { Pool } from "../../bun/http/pool.ts";
import { basicAuthorization } from "../../bun/http/proxy.ts";
import { Method, METHODS } from "../../bun/http/request-head.ts";
import { Coding, ResponseHead } from "../../bun/http/response-head.ts";
import { hasNullBody } from "../../bun/http/status.ts";
import { Parts, percentDecoded } from "../../bun/http/url.ts";
import { KeepAlive } from "../../bun/net/poller.ts";
import { Bytes, Queue } from "../../bun/net/queue.ts";
import { AbortSignal, DOMException } from "./abort.ts";
import { $Arriving, $fetched, $Parsed, $Source, Headers, Request, Response } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError, $CodedTypeError } from "./coded.ts";
import { BunFile } from "./node-bun-files.ts";
import { statSync } from "./node-fs.ts";
import { fileURLToPath } from "./node-url.ts";
import { URL } from "./url.ts";
import { mustLack, option, Route, Trouble, variable, WRONG_NAME } from "./ways.ts";

const ADVICE = "For more information, pass `verbose: true` in the second argument to fetch()";
const NOTHING = new Bytes(new Uint8Array(0)), AUTHORIZATION = named("authorization"), ACCEPT = named("accept"), ACCEPT_ENCODING = named("accept-encoding"), USER_AGENT = named("user-agent");
const OF_THE_BODY = ["content-encoding", "content-language", "content-location", "content-type"].map(named), CREDENTIALS = ["authorization", "proxy-authorization", "cookie", "host"].map(named);
const pool = new Pool(64, 300, null);
let knowsLimit = false;

function heedLimit(): void {
  if (knowsLimit) return;
  const most = Number(variable("BUN_CONFIG_MAX_HTTP_REQUESTS"));
  knowsLimit = true;
  if (Number.isInteger(most) && most >= 1 && most <= 65535) limits.mostActive = most | 0;
}

class Failure extends $CodedTypeError {
  constructor(
    code: string,
    message: string,
    public path: string,
    public syscall: string | undefined,
    public hostname: string | undefined,
    public errno: number,
    options?,
  ) {
    super(code, message, options);
  }

  toString(): string {
    return this.name + ": " + this.message;
  }

  $eachOwn(visit): void {
    visit("code", this.code);
    visit("path", this.path);
    if (this.syscall !== undefined) visit("syscall", this.syscall);
    if (this.hostname !== undefined) visit("hostname", this.hostname);
    visit("errno", this.errno);
  }
}

class Refused extends $CodedError {
  constructor(
    public status: number,
    public statusText: string,
    public headers: Headers,
  ) {
    super("ERR_PROXY_TUNNEL", "Proxy refused to open a tunnel: " + status + " " + statusText);
  }

  $eachOwn(visit): void {
    visit("code", this.code);
    visit("status", this.status);
    visit("statusText", this.statusText);
    visit("headers", this.headers);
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

function usualTimeout(): u32 {
  const seconds = Number(variable("BUN_CONFIG_HTTP_IDLE_TIMEOUT") || "300");
  return seconds >= 0 ? Math.min(seconds, 14340) >>> 0 : 300;
}

class Fetching extends Caller {
  private readonly keep = new KeepAlive();
  private readonly fields: Fields;
  private readonly signal: AbortSignal;
  private readonly abort: () => void;
  private call: Call | null = null;
  private arriving: $Arriving | null = null;
  private body: Bytes = NOTHING;
  private source: $Source | null = null;
  private isSending = false;
  private url: Parts;
  private method: int;
  /** Where the first redirect came from */
  private asked = "";
  private host = "";
  left = 127;
  keepsAlive = true;
  unpacks = true;
  timeout = usualTimeout();

  constructor(
    private readonly request: Request,
    private readonly route: Route,
    private promise: Promise<Response> | null,
  ) {
    super();
    this.url = new Parts(request.url.split("#")[0]);
    this.method = METHODS.indexOf(request.method);
    this.fields = request.headers.$fields.clone();
    this.signal = request.signal;
    this.abort = () => $below(() => this.giveUp(this.signal.reason));
    const who = basicAuthorization(this.url, true);
    if (who !== "" && !this.fields.has(AUTHORIZATION)) this.fields.append(AUTHORIZATION, valueOf(who));
  }

  private get takesBody(): boolean {
    return this.method !== Method.Get && this.method !== Method.Head && this.method !== Method.Trace;
  }

  private head(): Bytes {
    const { fields, url } = this, out = new Queue(), proxy = url.isSecure ? null : this.route.proxyFor(url), length = this.body.bytes.length;
    out.addLatin1(METHODS[this.method] + (proxy === null ? " " : " http://" + url.host) + url.target + " HTTP/1.1\r\n");
    if (proxy !== null) out.addLatin1("Proxy-Connection: Keep-Alive\r\n");
    proxy?.writeFields(out);
    fields.writeSortedTo(out, [], false);
    if (!fields.has(CONNECTION) && this.keepsAlive) out.addLatin1("Connection: keep-alive\r\n");
    if (!fields.has(USER_AGENT)) out.addLatin1("User-Agent: " + navigator.userAgent + "\r\n");
    if (!fields.has(ACCEPT)) out.addLatin1("Accept: */*\r\n");
    if (!fields.has(HOST)) out.addLatin1("Host: " + url.host + "\r\n");
    if (!fields.has(ACCEPT_ENCODING) && this.unpacks) out.addLatin1("Accept-Encoding: gzip, deflate, br, zstd\r\n");
    if (this.source !== null) out.addLatin1("Transfer-Encoding: chunked\r\n");
    else if (length > 0 || this.takesBody || fields.get(CONTENT_LENGTH) === "0") out.addLatin1("Content-Length: " + length + "\r\n");
    out.addLatin1("\r\n");
    return new Bytes(out.take());
  }

  private attempt(): void {
    const question = new Question(this.method, this.head()), place = this.route.placeFor(this.url, true);
    question.body = this.source === null ? this.body : null;
    question.follows = this.request.redirect === "follow";
    question.refusesRedirects = this.request.redirect === "error";
    question.isChunked = true;
    question.keepsAlive = this.keepsAlive && !this.fields.closes;
    question.unpacks = this.unpacks;
    question.timeout = this.timeout;
    question.usualTimeout = usualTimeout();
    this.host = place.host;
    this.call = new Call(this, place, question, pool);
    this.call.start();
  }

  start(body: Own<Uint8Array>, source: $Source | null): void {
    this.body = new Bytes(body);
    this.source = source;
    this.keep.set(true);
    this.signal.$first.push(this.abort);
    $below(() => this.carefully(() => this.attempt()));
  }

  hasRoom(): void {
    $tellLater(() => this.sendMore());
  }

  private sendMore(): void {
    const { source } = this;
    if (source === null || this.isSending) return;
    this.isSending = true;
    source.next().then(
      (part: Buffer | undefined) => {
        this.isSending = false;
        if (this.source === null) return;
        if (part === undefined) this.source = null;
        $below(() => void (part === undefined ? this.call?.endBody() : this.call?.write(part.$items) === true && this.call?.askForRoom()));
      },
      (e: unknown) => $below(() => this.giveUp(e)),
    );
  }

  isThrough(): void {
    const { source } = this;
    this.source = null;
    if (source !== null) $tellLater(() => source.cancel(undefined));
  }

  private hangUp(isPolite: boolean, listens: boolean): void {
    const { call } = this, heard = this.signal.$first, at = listens ? -1 : heard.indexOf(this.abort);
    this.call = null;
    if (isPolite) call?.skipRest();
    else call?.abort();
    this.keep.set(false);
    if (at >= 0) heard.splice(at, 1);
    this.isThrough();
  }

  private giveUp(reason: unknown): void {
    const { promise, arriving } = this;
    this.hangUp(false, false);
    this.promise = null;
    $tellLater(() => {
      promise?.$fail(reason);
      arriving?.fail(reason);
    });
  }

  private carefully(work: () => void): void {
    try {
      work();
    } catch (e) {
      this.giveUp(e);
    }
  }

  private get path(): string {
    return this.promise !== null && this.asked !== "" ? this.asked : this.url.shown;
  }

  private errorFor(failure: string, error: int, message: string): Error {
    if (failure === "Timeout") return new DOMException("The operation timed out.", "TimeoutError");
    if (failure === "RequestBodyNotReusable") return new TypeError("Request body is a ReadableStream and cannot be replayed for this redirect");
    if (isOfLookUp(error)) {
      const name = "ADDRFAMILY AGAIN BADFLAGS CANCELED FAIL FAMILY MEMORY - - OVERFLOW SERVICE SOCKTYPE - BADHINTS PROTOCOL".split(" ").at(-3000 - error) ?? "-", code = name === "-" ? "ENOTFOUND" : "EAI_" + name;
      return new Failure(code, "getaddrinfo " + code + " " + this.host, this.path, "getaddrinfo", this.host, error);
    }
    const name = error < 0 ? errorOf(error, "connect", "", undefined).code : "";
    const code = failure === "ConnectionClosed" ? "ECONNRESET" : failure === "TLSHandshakeFailed" ? "EPROTO" : name || (failure === "ConnectionRefused" ? "ECONNREFUSED" : failure);
    const call = failure === "ConnectionRefused" || (failure === "FailedToOpenSocket" && name !== "") ? "connect" : undefined;
    return new Failure(code, message || messageFor(failure, code, this.path), this.path, call, undefined, 0);
  }

  failed(failure: string, error: int, message: string): void {
    this.carefully(() => this.giveUp(this.errorFor(failure, error, message)));
  }

  refusedByProxy(head: ResponseHead, bytes: Uint8Array): void {
    this.carefully(() => this.giveUp(new Refused(head.status, $decodeUtf8(bytes.subarray(head.textStart, head.textEnd)), new Headers(new $Parsed(Fields.parse(bytes, head.fieldsStart, false, Initials.All))))));
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    this.carefully(() => this.distrust(Trouble.of(tls)));
    return this.call !== null;
  }

  private distrust(trouble: Trouble | null): void {
    if (trouble === null) return;
    if (trouble.code === "EPROTO" || trouble.code === WRONG_NAME) return this.failed(trouble.code === "EPROTO" ? "TLSHandshakeFailed" : WRONG_NAME, 0, "");
    this.giveUp(new Failure(trouble.exactCode, trouble.message, this.path, undefined, undefined, 0, { cause: new $CodedError(trouble.exactCode, trouble.message) }));
  }

  private follow(status: int, location: string, hasBody: boolean): void {
    if (hasBody) this.call?.abort();
    this.asked ||= this.url.shown;
    if (status !== 303 && (this.source !== null || this.isSending)) return this.failed("RequestBodyNotReusable", 0, "");
    const from = this.url, href = URL.parse(location, from.href)?.href ?? "";
    if (href === "") return this.failed("RedirectURLInvalid", 0, "");
    const to = new Parts(href.split("#")[0]);
    if (!to.isHttp) return this.failed("UnsupportedRedirectProtocol", 0, "");
    this.url = to;
    if (status === 303 ? this.method !== Method.Get && this.method !== Method.Head : status <= 302 && this.method === Method.Post) {
      this.method = Method.Get;
      for (const name of OF_THE_BODY) this.fields.delete(name);
    }
    if (!from.hasOriginOf(to)) {
      for (const name of CREDENTIALS) this.fields.delete(name);
      this.route.unix = "";
    }
    if (!this.takesBody) (this.body = NOTHING), this.isThrough();
    if (--this.left === 0) this.failed("TooManyRedirects", 0, "");
    else this.attempt();
  }

  get readsBody(): boolean {
    return this.arriving?.isWanted === true;
  }

  private want(): void {
    $below(() => (this.call?.reconsider(), this.call?.resume()));
    this.keep.set(this.call !== null);
  }

  gotHead(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    this.carefully(() => this.respond(head, bytes, hasBody));
  }

  private respond(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    const { status } = head, location = bytes.subarray(head.locationStart, head.locationEnd), isSentOn = status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
    if (isSentOn && this.request.redirect === "follow" && location.length > 0) return this.follow(status, $decodeUtf8(location), hasBody);
    if (isSentOn && this.request.redirect === "error") return this.failed("UnexpectedRedirect", 0, "");
    const isNull = hasNullBody(status) || this.method === Method.Head, fields = Fields.parse(bytes, head.fieldsStart, false, Initials.All);
    if (this.unpacks && head.coding >= Coding.Gzip) fields.unpackedFrom = (1 << head.coding) & 255;
    if (hasBody && !isNull) (this.arriving = new $Arriving(() => this.want(), () => $below(() => this.hangUp(true, false)))), this.keep.set(false);
    else this.hangUp(hasBody, false);
    const { promise } = this, response = $fetched(status, $decodeUtf8(bytes.subarray(head.textStart, head.textEnd)), fields, this.url.href, this.asked !== "", isNull, this.arriving);
    this.promise = null;
    $tellLater(() => promise?.$accept(response));
  }

  gotBody(bytes: Uint8Array, isLast: boolean): void {
    if (this.arriving?.add(bytes, isLast) === false) this.call?.pause(), this.keep.set(this.arriving?.isWanted === true);
    if (isLast) this.hangUp(false, true);
  }
}

function fromData(href: string): Response {
  const comma = href.indexOf(","), type = href.slice(5, comma), isPacked = type.toLowerCase().endsWith(";base64");
  if (comma < 0) throw new $CodedTypeError("ERR_INVALID_URL", "failed to fetch the data URL");
  const bytes = Buffer.$of(percentDecoded(href.slice(comma + 1).split("#")[0], false)!);
  return new Response(isPacked ? Buffer.from(bytes.toString("latin1"), "base64") : bytes, { statusText: "OK", headers: { "content-type": (isPacked ? type.slice(0, -7) : type) || "text/plain;charset=US-ASCII" } }).$comesFrom(200, href, false);
}

function fromFile(href: string): Response {
  const path = fileURLToPath(href);
  try {
    if (statSync(path).isDirectory()) throw $failure(-21, "read", path);
  } catch (e) {
    const { code, message, syscall, errno } = e as SystemError;
    throw new Failure(code, message, path, syscall, undefined, errno);
  }
  return new Response(new BunFile(path, undefined, 0, Infinity)).$comesFrom(200, href, false);
}

/** `localhost:3000/path` */
function lacksScheme(text: string): boolean {
  const port = text.slice(text.indexOf(":") + 1).split("/")[0];
  return text.includes(":") && port !== "" && port.length <= 5 && [...port].every(c => c >= "0" && c <= "9");
}

function begin(fetching: Fetching, request: Request): void {
  const source = request.$source(), body = source === null ? request.$taken().slice() : new Uint8Array(0);
  if ((request.method === "GET" || request.method === "HEAD") && (source !== null || body.length > 0)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "fetch() request with GET/HEAD method cannot have body.");
  request.signal.throwIfAborted();
  fetching.start(body, source);
}

export function fetch<I>(input: I, init?): Promise<Response> {
  mustLack(init, "verbose"), mustLack(init, "protocol"), mustLack(init, "compress"), mustLack(init, "s3"), mustLack(init, "session");
  const promise = new Promise<Response>();
  heedLimit();
  try {
    const given = $asMade(input, (it): string => (it instanceof Request ? it.url : $textOf(it))), text = lacksScheme(given) ? "http://" + given : given;
    if (!URL.canParse(text)) throw new $CodedTypeError("ERR_INVALID_URL", text === "" ? "fetch() URL must not be a blank string." : "fetch() URL is invalid");
    const { protocol, href } = new URL(text);
    if (protocol === "data:") return promise.$accept(fromData(href)), promise;
    if (protocol === "file:" && $mentions("node:bun/files")) return promise.$accept(fromFile(href)), promise;
    check(protocol !== "s3:" && protocol !== "file:" && protocol !== "blob:");
    if (protocol !== "http:" && protocol !== "https:") throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "protocol must be http:, https: or s3:");
    const request = text === given ? new Request(input, init) : new Request(text, init), fetching = new Fetching(request, new Route(init, false), promise);
    const timeout = option(init, "timeout"), redirects: number = option(init, "maxRedirects") ?? 126;
    if (!(redirects >= 0) || !Number.isInteger(redirects)) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "fetch: 'maxRedirects' must be a non-negative integer");
    fetching.left = (Math.min(redirects, 126) | 0) + 1;
    fetching.keepsAlive = option(init, "keepalive") !== false;
    fetching.unpacks = option(init, "decompress") !== false;
    if (typeof timeout === "number") fetching.timeout = timeout >= 1 && timeout < Infinity ? Math.min(Math.ceil(timeout / 1000), 1e6) >>> 0 : timeout <= -1 ? fetching.timeout : 0;
    if (timeout === false) fetching.timeout = 0;
    begin(fetching, request);
  } catch (e) {
    promise.$fail(e);
  }
  return promise;
}
