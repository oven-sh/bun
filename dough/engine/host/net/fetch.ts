"use dough";
"use on demand";
import { latin1, staleBytes } from "dough";
import { before, lowered } from "../../../bun/net/ascii.ts";
import { Offer, Warming } from "../../../bun/http/pool.ts";
import { CONTENT_DISPOSITION, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_TYPE, Fields, FieldValue, named, TRANSFER_ENCODING, UPGRADE, valueOf } from "../../../bun/http/fields.ts";
import { basicAuthorization } from "../../../bun/http/proxy.ts";
import { Method } from "../../../bun/http/request-head.ts";
import { Parts, percentDecoded } from "../../../bun/http/url.ts";
import { Bytes, Reused, WORTH_REUSING } from "../../../bun/net/queue.ts";
import { Digits } from "../../../bun/simd/base64.ts";
import { Container, Deflater, Flush, packAtOnce, Strategy } from "../../../bun/zlib/deflater.ts";
import { decodeBase64, decodedLength, LastChunk } from "../../builtins/base64.ts";
import * as E from "../../index.ts";
import { Args, Block, JSObject, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf } from "../system.ts";
import { asBlob, BlobObject, FileFacts, FileKind, UNKNOWN } from "./blob.ts";
import { alreadyUsed, bodyFrom, EMPTY_BODY, Message, NO_BODY, Streamed, USED } from "./body.ts";
import type { Body } from "./body.ts";
import { Fetching, hasRequestBody, placeFor, Plan } from "./fetch-call.ts";
import { commonPool, Compression, compressionFrom, defineSession, Route, Session } from "./fetch-options.ts";
import { usualTerms } from "./s3.ts";
import { Terms } from "./s3-options.ts";
import { expectSigned, Failure, fieldsToSend } from "./s3-request.ts";
import { NetworkSink } from "./s3-sink.ts";
import { Errand } from "../../../bun/s3/signing.ts";
import { ReadableObject } from "../streams/readable.ts";
import { verbosityFrom } from "./fetch-verbose.ts";
import { expectRoomFor, fieldValue, someFieldsFrom } from "./headers.ts";
import { Incoming } from "./incoming.ts";
import { choice, methodFrom, numberOfMethod, REDIRECTS, RequestObject } from "./request.ts";
import { ResponseObject } from "./response.ts";
import { copyOf, files, hrefOf, isBinary, newError, newUint8Array, option, promiseOf, refuse, systemError, typeErrorWith, unwrapped, utf8 } from "./shared.ts";
import { SignalObject } from "../web/signals.ts";
import { cancelQuietly } from "../streams/bodies.ts";

const RANGE = named("range");
const AUTHORIZATION = named("authorization");
const PROTOCOLS = ["http2", "h2", "http3", "h3", "http1.1", "h1"];

function respondWith(blob: BlobObject, url: string, text: string): ResponseObject {
  const response = new ResponseObject();
  response.body = blob;
  response.url = url;
  response.statusText = text;
  return response;
}

function unescaped(text: string): Uint8Array | null {
  if (text.includes("%")) return percentDecoded(text, false);
  return utf8(text);
}

function fromBase64(text: string): Uint8Array | null {
  const digits = text.includes("%") ? latin1(percentDecoded(text, false)!) : text, out = staleBytes(decodedLength(digits));
  const { failed, written } = decodeBase64(digits, Digits.Standard, LastChunk.Loose, out, true);
  if (failed) return null;
  if (written < out.length) return out.slice(0, written);
  return out;
}

function isPlainType(type: string): boolean {
  const slash = type.indexOf("/");
  for (let i = 0; i < type.length; i++) if (i !== slash && (type[i] < "a" || type[i] > "z") && !"+-.0123456789".includes(type[i])) return false;
  return slash > 0 && slash + 1 < type.length;
}

function fetchData(url: string): JS {
  const comma = url.indexOf(","), given = url.slice(5, Math.max(comma, 5)).trim(), last = given.lastIndexOf(";");
  const isBase64 = last >= 0 && lowered(given.slice(last + 1).trim()) === "base64";
  E.byteCount(url.length);
  const bytes = comma < 0 ? null : isBase64 ? fromBase64(url.slice(comma + 1)) : unescaped(url.slice(comma + 1));
  if (bytes === null) throw typeErrorWith("ERR_INVALID_URL", "failed to fetch the data URL");
  const blob = BlobObject.of(bytes), written = isBase64 ? given.slice(0, last) : given;
  const type = isPlainType(written) ? written : E.toStr(files.call("typeOfData", written));
  blob.type = lowered(type);
  const response = respondWith(blob, url, "OK");
  response.fields = new Fields();
  response.fields.append(CONTENT_TYPE, fieldValue("Content-Type", type));
  return response;
}

function fetchFile(href: string): JS {
  const found = files.object("resolve", href);
  const blob = asBlob(found.getProp("blob")).copy();
  const file = href.startsWith("file:") ? blob.file : null;
  const facts = file === null ? null : FileFacts.at(file.path);
  if (facts?.kind === FileKind.Directory) throw asTypeError(systemError(-21, "read", file!.path));
  const opened = facts === null ? (file?.open() ?? 0) : 0;
  if (typeof opened !== "number") opened[Symbol.dispose]();
  else if (opened < 0) throw asTypeError(systemError(opened, "stat", file!.path));
  return respondWith(blob, E.toStr(found.getProp("url")), "");
}

function asTypeError(e: JS): JS {
  if (e instanceof JSObject && e.getProp("syscall") !== undefined) e.setProto(realm.typeErrorProto);
  return e;
}

/** What `fetch` has been given to look for options in. The first has the say. */
class Sources {
  readonly all: JSObject[] = [];

  /** The first value that `accepts` likes. */
  find(name: Atom, accepts: (v: JS) => boolean): JS {
    for (const o of this.all) {
      const v = option(o, name);
      if (accepts(v)) return v;
    }
    return undefined;
  }

  flag(name: Atom, otherwise: boolean): boolean {
    const v = this.find(name, each => typeof each === "boolean" || typeof each === "number");
    return v === undefined ? otherwise : E.toInt32(v) !== 0;
  }
}

function readRoute(from: Sources, session: Session | null): Route {
  const route = new Route();
  let hasTls = false;
  for (const o of from.all) {
    const tls = route.security === null ? option(o, "tls") : undefined;
    if (tls instanceof JSObject) route.readTls(tls);
    hasTls ||= tls instanceof JSObject;
  }
  if (session !== null && !hasTls) {
    route.security = session.route.security;
    route.rejects = session.route.rejects;
  }
  from.find("unix", v => route.readUnix(v) || (typeof v !== "string" && E.toBoolean(v) && refuse("fetch: 'unix' must be a string")));
  return route;
}

function readProxy(from: Sources, session: Session | null, route: Route): void {
  const hasUnix = route.unix !== "";
  for (const o of from.all) if (!route.hasPolicy) route.readProxy(option(o, "proxy"));
  if (session === null) return;
  if (!hasUnix && route.proxy === null) route.unix = session.route.unix;
  if (route.hasPolicy) return;
  route.isDirect = session.route.isDirect;
  route.proxy = hasUnix ? null : session.route.proxy;
}

function readLimits(from: Sources, plan: Plan, request: RequestObject | null): void {
  const protocol = unwrapped(from.find("protocol", v => typeof unwrapped(v) === "string"));
  if (typeof protocol === "string" && !PROTOCOLS.includes(protocol)) refuse('fetch: \'protocol\' must be "http2", "h2", "http3", "h3", "http1.1", or "h1"');
  if (typeof protocol === "string") plan.route.offer = protocol.endsWith("3") ? Offer.Three : protocol.endsWith("2") ? Offer.Two : Offer.One;
  const timeout = from.find("timeout", v => typeof v === "boolean" || typeof v === "number");
  if (typeof timeout === "number") plan.timeout = timeout >= 1 && timeout < Infinity ? Math.min(Math.ceil(timeout / 1000), 1e6) >>> 0 : timeout <= -1 ? plan.timeout : 0;
  if (timeout === false) plan.timeout = 0;
  let redirect = -1;
  for (const o of from.all) if (redirect < 0) redirect = choice(o, "redirect", REDIRECTS);
  plan.redirect = redirect >= 0 ? redirect : (request?.redirect ?? 0);
}

function redirectsFrom(v: JS): int {
  if (v === undefined) return 127;
  if (typeof v !== "number" || !(v >= 0) || !Number.isInteger(v)) refuse("fetch: 'maxRedirects' must be a non-negative integer");
  return (Math.min(v, 126) | 0) + 1;
}

function signalFrom(v: JS): SignalObject | null {
  return v === null || v instanceof SignalObject ? v : refuse("signal is not of type AbortSignal.");
}

/** A stream of a file remains one. */
function simplified(message: Message): Body {
  const body = message.body;
  const origin = body instanceof Streamed ? body.stream.origin : null;
  return origin instanceof BlobObject && origin.file !== null ? body : message.simplify();
}

function takeBody(request: RequestObject): Body {
  if (request.isUnusable) throw alreadyUsed("Request body already used");
  if (request.impliedType !== "") request.allFields();
  const body = simplified(request);
  if (body instanceof Incoming) request.toStream();
  if (body instanceof Incoming || body instanceof Streamed) return request.body;
  if (body !== NO_BODY) request.body = USED;
  return body;
}

function givenBody(v: JS): Body {
  const holder = new ResponseObject();
  holder.body = E.attempt<Body>(
    () => bodyFrom(v),
    thrown => {
      throw asTypeError(thrown);
    },
  );
  return simplified(holder);
}

function reused(bytes: Uint8Array): Reused {
  return E.attempt<Reused>(
    () => (E.byteCount(bytes.length), Reused.of(bytes)),
    thrown => {
      throw asTypeError(thrown);
    },
  );
}

function hasContent(body: Body): boolean {
  return typeof body === "string" || body instanceof Streamed || (body instanceof Block && body.byteLength > 0) || (body instanceof BlobObject && body.size > 0);
}

function invalidField(name: string, value: string): JS {
  return typeErrorWith("ERR_HTTP_INVALID_HEADER_VALUE", 'Invalid value "' + value + '" for header "' + name + '"');
}

/** What is wrong, if anything. */
function readFraming(plan: Plan): JS {
  const length = plan.fields.get(CONTENT_LENGTH);
  const encoding = plan.fields.get(TRANSFER_ENCODING);
  const isNumber = length !== null && length !== "" && length.length < 16 && [...length].every(c => c >= "0" && c <= "9");
  if (isNumber) plan.declaredLength = Number(length) as int;
  if (plan.wantsUpgrade) return undefined;
  if (length !== null && !isNumber) return invalidField("Content-Length", length);
  if (encoding === null) return undefined;
  plan.declaredLength = -1;
  const codings = lowered(encoding).split(",").map(c => c.trim()).filter(c => c !== "");
  const isKnown = (c: string): boolean => ["gzip", "x-gzip", "deflate", "br", "zstd", "identity"].includes(c);
  return codings.pop() === "chunked" && codings.every(isKnown) ? undefined : invalidField("Transfer-Encoding", encoding);
}

function refuseToSend(body: Body, reason: JS): never {
  if (body instanceof Streamed) cancelQuietly(body.stream, reason);
  throw reason;
}

function packed(bytes: Own<Uint8Array>, { encoding, level }: Compression): Own<Uint8Array> {
  const isGzip = encoding === "gzip", most = bytes.length + (isGzip ? 18 : 10) + 5 * Math.ceil(bytes.length / 5000);
  if (!isGzip && encoding !== "deflate") return copyOf(bytesOf(files.call("compress", newUint8Array(bytes), encoding, level), "body"));
  const given: int = typeof level === "number" ? (level as int) : 6, wanted = given >= 0 && given <= 12 ? given : 6;
  const container = isGzip ? Container.Gzip : Container.Zlib;
  if (most <= 524288) return copyOf(packAtOnce(bytes, container, wanted, true));
  return copyOf(new Deflater(container, 15, 8, wanted < 9 ? wanted : 9, Strategy.Default).pack(bytes, Flush.Finish));
}

function start(plan: Plan, bytes: Own<Uint8Array>, compression: Compression | null): JSPromise {
  if (compression === null || bytes.length === 0 || plan.fields.has(CONTENT_ENCODING)) {
    if (!(plan.body instanceof Reused)) plan.body = new Bytes(bytes);
  } else {
    plan.add(CONTENT_ENCODING.spelled, valueOf(compression.encoding));
    plan.body = new Bytes(packed(bytes, compression));
  }
  return launch(plan);
}

function launch(plan: Plan): JSPromise {
  const promise = E.newPromise();
  new Fetching(plan, promise).start();
  return promise;
}

function uploaded(url: string, failure: Failure | null): ResponseObject {
  const response = new ResponseObject();
  response.url = url;
  response.body = failure?.message ?? EMPTY_BODY;
  response.status = failure === null ? 200 : 500;
  response.statusText = failure?.code ?? "";
  return response;
}

function upload(plan: Plan, terms: Terms, stream: ReadableObject): JS {
  if (plan.method !== Method.Put && plan.method !== Method.Post) throw newError("Only POST and PUT do support body when using S3");
  const { fields, url } = plan, errand = terms.describing("PUT", url.href.slice(4), fields.get(CONTENT_TYPE) ?? "");
  errand.disposition = fields.get(CONTENT_DISPOSITION) ?? "";
  errand.encoding = fields.get(CONTENT_ENCODING) ?? "";
  const promise = E.newPromise(), sink = new NetworkSink(terms.credentials, errand, terms.manner, plan.route);
  sink.ifOver = failure => promise.fulfill(uploaded(url.href, failure));
  sink.pipe(stream).whenSettled(() => {}, reason => promise.reject(reason));
  return promise;
}

function sendToS3(plan: Plan, options: JS, body: Body, compression: Compression | null): JS {
  check(plan, body);
  const terms = usualTerms().with(options instanceof JSObject ? option(options, "s3") : undefined);
  if (body instanceof Streamed) return upload(plan, terms, body.stream);
  if (body instanceof BlobObject && body.remote !== null) return upload(plan, terms, body.toStream());
  if (plan.method === Method.Post) plan.method = Method.Put;
  const signed = expectSigned(terms.credentials.sign(new Errand(plan.verb, plan.url.href.slice(4))));
  plan.url = new Parts(signed.url);
  plan.replaceFields(fieldsToSend(signed, plan.fields.get(RANGE) ?? "", plan.fields.get(CONTENT_TYPE) ?? ""));
  return send(plan, body, compression);
}

function check(plan: Plan, body: Body): void {
  if (!hasRequestBody(plan.method) && (hasContent(body) || plan.body instanceof Reused) && !plan.wantsUpgrade) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "fetch() request with GET/HEAD method cannot have body.");
  if (plan.signal !== null && plan.signal.isAborted) refuseToSend(body, plan.signal.reason);
}

function send(plan: Plan, body: Body, compression: Compression | null): JS {
  if (!plan.url.isHttp) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "protocol must be http:, https: or s3:");
  check(plan, body);
  const credentials = basicAuthorization(plan.url);
  if (credentials !== "" && !plan.fields.has(AUTHORIZATION)) plan.add(AUTHORIZATION.spelled, valueOf(credentials));
  if (body instanceof BlobObject) body.file?.forget();
  const kind = body instanceof BlobObject ? (body.file?.look()?.kind ?? 0) : 0;
  const isEndless = compression === null && (kind === FileKind.Pipe || kind === FileKind.Socket);
  if (body instanceof BlobObject && (body.remote !== null || (isEndless && body.size === UNKNOWN))) return send(plan, new Streamed(body.toStream()), null);
  if (body instanceof Streamed) {
    const trouble = readFraming(plan);
    if (trouble !== undefined) refuseToSend(body, trouble);
    plan.body = body;
    return launch(plan);
  }
  if (!(body instanceof BlobObject)) return start(plan, typeof body === "string" ? utf8(body) : body instanceof Block ? body.take() : new Uint8Array(0), compression);
  if (kind === FileKind.Regular && compression === null && !plan.url.isSecure && plan.route.offer <= Offer.Either && plan.route.proxy === null && isLarge(body)) {
    plan.file = body.resolveSize() > 0 ? body : null;
    plan.route.offer = Offer.One;
    return launch(plan);
  }
  if (body.isInMemory && compression === null) {
    plan.body = new Bytes(body.view());
    return launch(plan);
  }
  return E.attempt<JS>(
    () => start(plan, body.readNow(), compression),
    thrown => {
      throw asTypeError(thrown);
    },
  );
}

function isLarge(blob: BlobObject): boolean {
  const opened = (blob.file?.look()?.size ?? 0) >= 32768 ? blob.file!.open() : -1;
  if (typeof opened === "number") return false;
  opened[Symbol.dispose]();
  return true;
}

function urlOf(input: JS, request: RequestObject | null, from: Sources): string {
  if (request !== null) return request.href();
  if (typeof input === "string") return input;
  const href = input instanceof RequestObject ? "" : hrefOf(E.toStr(input));
  if (href !== "") return href;
  if (input instanceof JSObject) from.all.push(input);
  const url = input instanceof JSObject ? option(input, "url") : undefined;
  if (url === undefined) throw typeErrorWith("ERR_INVALID_URL", "fetch() URL is invalid");
  return E.toStr(url);
}

function noteType(plan: Plan, body: Body, hadFields: boolean): void {
  const fields = plan.fields;
  expectRoomFor(fields);
  if (!(body instanceof BlobObject) || body.type === "" || fields.has(CONTENT_TYPE) || !(hadFields || body.hasSetType || body.file !== null)) return;
  const type = FieldValue.of(body.contentType);
  if (type === null) return;
  expectRoomFor(fields, CONTENT_TYPE.spelled.length + type.text.length);
  plan.add(CONTENT_TYPE.spelled, type);
}

/** `localhost:3000/path` */
function lacksScheme(text: string): boolean {
  const port = before(text.slice(text.indexOf(":") + 1), "/");
  return text.includes(":") && port !== "" && port.length <= 5 && [...port].every(c => c >= "0" && c <= "9");
}

function sessionFrom(v: JS): Session | null {
  return v === undefined ? null : v instanceof Session ? v : refuse("fetch: 'session' must be a Bun.FetchSession");
}

function inputIn(args: Args): JS {
  if (args.length === 0) throw typeErrorWith("ERR_MISSING_ARGS", 'The "input" argument must be specified');
  return args.at(0);
}

function fetch(input: JS, init: JS, bound: Session | null): JS {
  const from = new Sources();
  if (init instanceof JSObject) from.all.push(init);
  const request = input instanceof RequestObject && input.isPlain ? input : null;
  const text = urlOf(input, request, from);
  if (text === "") throw typeErrorWith("ERR_INVALID_URL", "fetch() URL must not be a blank string.");
  const whole = hrefOf(lacksScheme(text) ? "http://" + text : text);
  if (whole === "") throw typeErrorWith("ERR_INVALID_URL", "fetch() URL is invalid");
  const href = whole.startsWith("s3:") ? whole : before(whole, "#");
  if (href.startsWith("data:")) return fetchData(href);
  const method = from.find("method", v => v != null && v !== "");
  const unpacks = from.flag("decompress", true);
  const compression = compressionFrom(from.find("compress", v => v !== undefined));
  const redirects = redirectsFrom(from.find("maxRedirects", v => v != null));
  const session = bound ?? sessionFrom(from.find("session", v => v != null));
  const route = readRoute(from, session);
  const plan = new Plan(new Parts(href), route, session?.pool ?? commonPool);
  plan.token = method === undefined ? (request?.methodName ?? "GET") : methodFrom(method);
  plan.method = numberOfMethod(plan.token);
  plan.unpacks = unpacks;
  plan.redirectsLeft = redirects;
  readLimits(from, plan, request);
  plan.keepsAlive = from.flag("keepalive", session?.keepsAlive ?? true) && !(route.checkIdentity !== undefined && plan.url.isSecure);
  if (session !== null && route.security === session.route.security) route.checkIdentity ??= session.route.checkIdentity;
  plan.verbosity = verbosityFrom(from.find("verbose", v => v === "curl" || typeof v === "boolean"));
  readProxy(from, session, route);
  const signal = from.find("signal", v => v !== undefined);
  plan.signal = signal === undefined ? (request?.signalToShare() ?? null) : signalFrom(signal);
  const content = from.find("body", v => v !== undefined);
  if (compression === null && isBinary(content) && bytesOf(content, "body").length >= WORTH_REUSING) plan.body = reused(bytesOf(content, "body"));
  const body = plan.body instanceof Reused ? EMPTY_BODY : content !== undefined ? givenBody(content) : request !== null ? takeBody(request) : NO_BODY;
  const headers = from.find("headers", v => v !== undefined);
  const fields = headers !== undefined ? someFieldsFrom(headers) : (request?.cloneFields() ?? null);
  if (fields !== null) plan.fields = fields;
  const upgrade = plan.fields.get(UPGRADE);
  plan.wantsUpgrade = upgrade !== null && lowered(upgrade).split(",").some(each => !["", "h2", "h2c"].includes(each.trim()));
  noteType(plan, body, fields !== null);
  if (route.proxy !== null && route.unix !== "") throw typeErrorWith("ERR_INVALID_ARG_VALUE", "fetch() cannot use a proxy with a unix socket.");
  const viaScheme = route.proxyFor(plan.url)?.url.scheme ?? "http";
  if (viaScheme !== "http" && viaScheme !== "https") throw typeErrorWith("UnsupportedProxyProtocol", 'UnsupportedProxyProtocol fetching "' + plan.url.shown + '". For more information, pass `verbose: true` in the second argument to fetch()');
  if (plan.url.scheme === "s3") return sendToS3(plan, init, body, compression);
  return plan.url.scheme === "file" || (plan.url.scheme === "blob" && href.length === 41) ? fetchFile(href) : send(plan, body, compression);
}

function preconnect(args: Args): JS {
  if (args.length === 0) throw typeErrorWith("ERR_MISSING_ARGS", 'The "url" argument must be specified');
  const href = hrefOf(E.toStr(args.at(0)));
  if (href === "") refuse("Invalid URL");
  const url = new Parts(href);
  if (!url.isHttp) refuse("URL must be HTTP or HTTPS");
  if (url.port === 0) refuse("Invalid port");
  const route = new Route();
  route.offer = Offer.One;
  if (route.proxyFor(url) === null) Warming.start(placeFor(url, route), commonPool);
  return undefined;
}

export function defineFetch(into: JSObject): void {
  for (const name of ["fetch", "fetchOfBun"]) {
    const f = E.newNative("fetch", 1, (self, args) => promiseOf(() => fetch(inputIn(args), args.at(1), null)));
    f.defineOrThrow("preconnect", E.dataDesc(E.newNative("preconnect", 1, (self, args) => preconnect(args)), P.Enumerable));
    into.append(E.keyOfString(name), f, P.All);
  }
  into.append("FetchSession", defineSession((session, args) => promiseOf(() => fetch(inputIn(args), args.at(1), session))), P.All);
}
