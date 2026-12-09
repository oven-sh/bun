"use dough";
"use on demand";
import type { Errno } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { imagination } from "../../../bun/net/imagined.ts";
import { rehearse, Show, Speaks } from "../rehearsal/shows.ts";
import { Tls, TlsContext } from "../../../bun/crypto/tls.ts";
import { CONNECTION, Fields, FieldValue, named, SET_COOKIE, UPGRADE, valueOf, writeField } from "../../../bun/http/fields.ts";
import { Flow } from "../../../bun/http/outlet.ts";
import { Method, METHODS, RequestHead } from "../../../bun/http/request-head.ts";
import { Router, Search } from "../../../bun/http/router.ts";
import { Channel, Exchange, Reply, Unanswered } from "../../../bun/http/reply.ts";
import { App, Connections } from "../../../bun/http/server.ts";
import { lineFor } from "../../../bun/http/status.ts";
import { Outline } from "../../../bun/http/url.ts";
import { Address, Family } from "../../../bun/net/address.ts";
import { Listener, ListenOptions } from "../../../bun/net/listener.ts";
import { QuicListener } from "../../../bun/http3/serving.ts";
import { Binding } from "../../../bun/net/datagram.ts";
import { Security as QuicSecurity } from "../../../bun/quic/tls.ts";
import { claim, currentOwner, KeepAlive, post, soon, Task } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Bytes } from "../../../bun/net/queue.ts";
import { Socket } from "../../../bun/net/socket.ts";
import { ACCEPT, EXTENSIONS, KEY, PROTOCOL, VERSION } from "../../../bun/websocket/client.ts";
import { acceptFor, hasBrokenCompression, negotiate } from "../../../bun/websocket/handshake.ts";
import { Topics } from "../../../bun/websocket/server.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, JSPromise, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { errorWithCode, expose } from "../system.ts";
import { blobFrom } from "./blob.ts";
import { hasRequestBody } from "./fetch-call.ts";
import { fieldsFrom, someFieldsFrom } from "./headers.ts";
import { listenError, listenOn, removeSocketFile } from "./listeners.ts";
import { NodeSite } from "./node-socket.ts";
import { methodFrom, RequestObject, shapes } from "./request.ts";
import { answerPage, askPages, bundled, ClosePages, hasDevelopmentServer, hasPages } from "./pages.ts";
import { ResponseObject } from "./response.ts";
import { clampedToU32, Config } from "./serve-config.ts";
import { Call, isSendable, NOTHING, Route } from "./serve-routes.ts";
import { defineRoutedRequest, ServedRequest } from "./served-request.ts";
import { Accepts, defineServerWebSocket, opcodeOf, outcome, payloadFrom, ServerWebSocket, withPayload } from "./server-websocket.ts";
import { Asker, contextForQuic, switchByName } from "./tls-options.ts";
import { Serving } from "./serving.ts";
import { hrefOf, Native, newError, option, promiseOf, quietly, refuse, rejected, resolved, utf8 } from "./shared.ts";
import { before } from "../../../bun/net/ascii.ts";
import { newUrl } from "./url.ts";
import { eachGlobal, former, withGlobal } from "../renewal.ts";

const SWITCHING = lineFor("101 Switching Protocols");
const TOO_LARGE = lineFor("413 Request Entity Too Large");
const FORBIDDEN = lineFor("403 Forbidden");
const ALT_SVC = named("alt-svc");
const MOST_REFUSED = 256;
const USER_AGENT = named("user-agent");
let serverShapes: Gc<Map<string, E.Shape>> = new Map<string, E.Shape>();
eachGlobal<Gc<Map<string, E.Shape>>>(it => former(serverShapes, (serverShapes = it)), () => new Map<string, E.Shape>());

export function describeAddress(address: Address | null): JS {
  if (address === null || address.family === Family.Unix) return null;
  const o = E.newObject();
  o.create("address", address.ip);
  o.create("family", address.family === Family.V6 ? "IPv6" : "IPv4");
  o.create("port", address.port);
  return o;
}

function turnAway(reply: Unanswered, line: Bytes): void {
  const head = reply.take()?.startWith(line, false);
  head?.closeAfterwards();
  head?.endBare();
}

function nothingFor(isKnownMethod: boolean, reply: Unanswered): void {
  const head = reply.start(isKnownMethod ? 404 : 501);
  head?.closeAfterwards();
  head?.end(NOTHING);
}

/** A response that takes its time, and that no script has a part in */
class Counted extends Exchange {
  constructor(
    private readonly server: ServerObject,
    private readonly flow: Flow | null,
  ) {
    super();
  }

  drained(): void {
    this.flow?.drained();
  }

  finished(): void {
    this.server.completed();
  }

  aborted(): void {
    this.flow?.aborted();
    this.server.completed();
  }
}

/** Whether it is going to be. */
export function secure(socket: Socket, config: Config): boolean {
  const security = config.security;
  if (security.length === 0) return false;
  const context = security[0].someContext(true);
  if (context === null) socket.close();
  else socket.secure(Tls.server(context, false, security.length > 1), new Uint8Array(0));
  return true;
}

class Site extends App {
  router: Router<Route>;

  constructor(private readonly server: ServerObject) {
    super();
    this.router = server.config.router();
    this.idleTimeout = server.config.idleTimeout;
    this.speaks1 = server.config.speaks1;
    this.speaks2 = server.config.speaks2;
  }

  accepted(socket: Socket): void {
    super.accepted(socket);
    if (secure(socket, this.server.config)) socket.setTimeout(10);
  }

  isCalled(tls: Tls): boolean {
    return switchByName(tls, this.server.config.security);
  }

  serve(head: RequestHead, bytes: Uint8Array, reply: Own<Reply>): void {
    using unanswered = new Unanswered(reply);
    E.attempt<void>(
      () => this.route(head, bytes, unanswered),
      thrown => E.host.report(thrown),
    );
  }

  private route(head: RequestHead, bytes: Uint8Array, unanswered: Unanswered): void {
    const method = head.method(bytes);
    for (let skips = 0; !unanswered.isTaken; skips++) {
      const search = new Search(skips);
      const route = this.router.find(method, head.path(bytes), search);
      if (route === null) return nothingFor(method >= 0, unanswered);
      if (head.expectsContinue && skips === 0) unanswered.connection.invite(head.contentLength > this.server.config.mostBodyBytes);
      route.serve(this.server, head, bytes, method, search, unanswered);
    }
  }

  left(): void {
    this.server.checkIfClosed();
  }
}

class QuicSite extends QuicListener {
  /** `spare`: for when there is no memory for another */
  constructor(
    site: Site,
    private readonly config: Config,
    private readonly spare: TlsContext,
  ) {
    super(site);
  }

  securityFor(name: string): QuicSecurity {
    const security = new QuicSecurity(E.attempt<TlsContext>(() => contextForQuic(name, this.config.security), () => this.spare));
    security.takesEarlyData = false;
    return security;
  }
}

class Fulfill extends Task {
  constructor(private readonly promise: JSPromise) {
    super();
  }

  run(): void {
    this.promise.fulfill(undefined);
  }
}

const IN_HOST = "#%<>?^/:@[\\]|";
const IN_PATH = '#%<>?^"`{}';

function escaped(path: string, forbidden: string): string {
  let text = "";
  for (const byte of utf8(path)) {
    const c = String.fromCharCode(byte);
    text += byte <= 32 || byte >= 127 || forbidden.includes(c) ? "%" + byte.toString(16).toUpperCase().padStart(2, "0") : c;
  }
  return text;
}

function kindOf(v: JS): string {
  const kind = v === null ? "null" : v instanceof E.JSBigInt ? "bigInt" : v instanceof JSObject ? "object" : E.typeOf(v);
  return kind[0].toUpperCase() + kind.slice(1);
}

function isValidKey(key: string): boolean {
  const isDigit = (c: string): boolean => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "+" || c === "/";
  return key.length === 24 && key.endsWith("==") && [...key.slice(0, 22)].every(isDigit);
}

/** Under `--hot`, by their `id` */
const kept = new Map<string, ServerObject>();

let inspector: JS = undefined;
withGlobal(() => void (inspector = undefined));

function tellInspector(what: string, server: ServerObject, options: JS): void {
  if (inspector !== undefined) quietly(() => void E.call4(inspector, undefined, what, server, options, server.pages));
}

export class ServerObject extends Loose {
  readonly topics = new Topics();
  /** What serves its HTML routes */
  pages: JSObject | null = null;
  pending: int = 0;
  /** Those of them that keep nobody waiting */
  parked: int = 0;
  overlooked: int = 0;
  /** By the package `ws` */
  adopted: int = 0;
  readonly cached = new Map<string, JS>();
  site: Connections;
  private readonly isForNode: boolean;
  private readonly keep = new KeepAlive();
  private readonly sockets = new Set<ServerWebSocket>();
  private listener: Listener | null = null;
  private quic: QuicSite | null = null;
  private alternative: FieldValue | null = null;
  private isListening = false;
  private claim: Possession | null = null;
  private allClosed: JSPromise | null = null;
  isTerminated = false;
  private isClosing = false;

  constructor(readonly config: Config) {
    super(serverShapes.get((config.isDevelopment ? "Debug" : "") + config.scheme.toUpperCase() + "Server")!);
    this.isForNode = config.onNodeRequest !== undefined;
    this.site = this.isForNode ? new NodeSite(this) : new Site(this);
  }

  private failToListen(error: int): never {
    const { hostname, port, unix, fd } = this.config;
    if (unix !== "" || fd >= 0) throw listenError(error, "", -1, fd >= 0 ? "" : unix, "");
    const inUse = "Failed to start server. Is port " + port + " in use?";
    const message = error === -13 ? "permission denied " + (hostname || "0.0.0.0") + ":" + port : error === -98 ? inUse : "";
    throw listenError(error, hostname, port, "", message);
  }

  private open(options: ListenOptions): Listener | Errno {
    const { hostname, port, unix, fd } = this.config;
    return fd >= 0 ? listenOn(fd) : unix !== "" ? Listener.unix(unix, options) : Listener.tcp(hostname, port, options);
  }

  listen(): void {
    const c = this.config;
    if (this.isForNode) c.dropHttp2("for node:http servers");
    else if (hasDevelopmentServer(this.pages)) c.dropHttp2("while the development server (HTML imports with HMR) is active");
    if (this.site instanceof Site) this.site.speaks2 = c.speaks2;
    const options = new ListenOptions();
    options.reusesPort = c.reusesPort;
    options.isOnly6 = c.isOnly6;
    options.defersAccept = true;
    for (const security of c.security) security.settle(Asker.Server);
    if (c.speaks3 && c.unix !== "") process.stderr.write("warn: http3: true with a unix socket \u2014 HTTP/3 listener skipped\n");
    const refused: Listener[] = [];
    let listener = c.speaks1 || c.speaks2 ? this.listenForStreams(options) : null;
    while (c.speaks3 && c.unix === "" && !imagination.isOn && !this.listenForQuic()) {
      if (listener !== null) refused.push(listener);
      if (listener === null || c.port !== 0 || refused.length > MOST_REFUSED) {
        const port = this.port;
        for (const each of refused) each.close();
        throw newError("Failed to listen on UDP port " + port + " for HTTP/3");
      }
      listener = this.listenForStreams(options);
    }
    for (const each of refused) each.close();
    if (listener !== null) listener.isForCrowds = !hasDevelopmentServer(this.pages);
    c.listensOn(this.port);
    this.isListening = true;
    this.claim = claim(() => void this.stop(true));
    this.keep.set(true);
    if (imagination.invites && listener !== null) this.invite(listener);
  }

  private listenForStreams(options: ListenOptions): Listener {
    const listener = this.open(options);
    if (typeof listener === "number") this.failToListen(listener);
    listener.acceptor = this.site;
    return (this.listener = listener);
  }

  private listenForQuic(): boolean {
    const { site, config } = this;
    if (!(site instanceof Site)) return true;
    const quic = new QuicSite(site, config, contextForQuic("", config.security));
    if (!quic.listen(config.hostname, this.port & 65535, (config.reusesPort ? Binding.ReusesPort : 0) | (config.isOnly6 ? Binding.Only6 : 0))) return false;
    this.quic = quic;
    this.alternative = FieldValue.of('h3=":' + this.port + '"; ma=86400');
    return true;
  }

  private invite(listener: Listener): void {
    const c = this.config;
    const roots = [c.onRequest?.f, c.onNodeRequest, ...c.calls.map(each => each.route.handler?.f)];
    const show = new Show(listener, c.security.length > 0, c.speaks1 ? Speaks.Http : Speaks.OnlyHttp2, c.speaks2, roots);
    for (const { path, method } of c.calls) show.clues.addPath(path, lowered(method < 0 ? "" : METHODS[method]));
    for (const { path } of c.fixed) show.clues.addPath(path, "get");
    rehearse(show);
  }

  // ── requests ──

  dispatch(route: Call, head: RequestHead, bytes: Uint8Array, method: int, search: Search, isUpgrade: boolean, reply: Unanswered): void {
    const handler = route.handler ?? this.config.onRequest;
    if (handler === null) return turnAway(reply, FORBIDDEN);
    const mayHaveBody = hasRequestBody(method);
    if (mayHaveBody && head.contentLength > this.config.mostBodyBytes) return turnAway(reply, TOO_LARGE);
    const request = new ServedRequest(route.handler === null ? shapes.request : shapes.routed, method, head, bytes.slice(), this.config.security.length > 0);
    if (route.handler !== null) request.setParameters(route.names, head.path(bytes), search.parameters);
    const connection = reply.connection;
    const serving = new Serving(this, request, reply.take(), connection);
    request.serving = connection.exchange = serving;
    serving.isUpgradable = isUpgrade && !connection.isMultiplexed;
    if (mayHaveBody && (head.contentLength > 0 || head.isChunked)) serving.expectBody(head.contentLength);
    this.pending++;
    connection.sendWhatWaits();
    serving.run(handler);
  }

  /** The other way to get here */
  advertise(connection: Channel): void {
    if (this.alternative !== null && connection.version !== 3) writeField(connection.draft(), ALT_SVC.lower, this.alternative);
  }

  count(connection: Channel, flow: Flow | null = null): void {
    if (!connection.watch(new Counted(this, flow))) return flow?.aborted();
    this.pending++;
    flow?.start();
  }

  completed(): void {
    this.pending--;
    this.checkIfClosed();
  }

  socketOpened(socket: ServerWebSocket): void {
    this.sockets.add(socket);
  }

  socketClosed(socket: ServerWebSocket): void {
    if (this.sockets.delete(socket)) this.checkIfClosed();
  }

  get socketCount(): int {
    return this.sockets.size + this.adopted;
  }

  private servingOf(request: RequestObject): Serving | null {
    return request instanceof ServedRequest ? request.serving : null;
  }

  private static fieldsOfUpgrade(options: JS): Fields {
    const headers = options instanceof JSObject ? option(options, "headers") : undefined;
    return headers == null ? new Fields() : headers instanceof JSObject ? fieldsFrom(headers) : refuse("upgrade options.headers must be a Headers or an object");
  }

  upgrade(request: JS, options: JS): boolean {
    const events = this.config.websocket;
    if (events === null) refuse('To enable websocket support, set the "websocket" object in Bun.serve({})');
    if (this.isTerminated) return false;
    if (!(request instanceof RequestObject)) refuse("upgrade requires a Request object");
    const serving = this.servingOf(request);
    if (serving === null || !(request instanceof ServedRequest)) return false;
    if (serving.server !== this) refuse("upgrade() must be called on the same server that received the request");
    if (serving.isAnswered || !serving.isUpgradable) return false;
    const asked = request.allFields();
    const key = asked.get(KEY) ?? "";
    if (!asked.lists(UPGRADE, "websocket") || !isValidKey(key)) return false;
    if (asked.get(VERSION) !== "13") return serving.refuseUpgrade();
    if (options != null && !(options instanceof JSObject)) refuse("upgrade options must be an object");
    if (asked.has(EXTENSIONS) && hasBrokenCompression(asked.get(USER_AGENT) ?? "")) asked.set(EXTENSIONS, valueOf(""));
    const offers = asked.get(EXTENSIONS) ?? "";
    const offered = asked.get(PROTOCOL) ?? "";
    const data = options == null ? undefined : option(options, "data");
    const fields = ServerObject.fieldsOfUpgrade(options);
    const protocols = fields.get(PROTOCOL) ?? offered;
    const agreement = events.behavior.negotiates ? negotiate(offers, events.behavior.serverBits, events.behavior.clientBits) : null;
    for (const name of [UPGRADE, CONNECTION, ACCEPT, KEY, VERSION, PROTOCOL, EXTENSIONS]) fields.delete(name);
    const cookies = serving.changedCookies();
    const head = serving.isUpgradable ? serving.beginUpgrade(SWITCHING) : null;
    if (head === null) return false;
    head.fields(fields);
    for (const c of cookies) head.spelledField(SET_COOKIE, c);
    head.spelledField(UPGRADE, valueOf("websocket"));
    head.spelledField(CONNECTION, valueOf("Upgrade"));
    head.spelledField(ACCEPT, valueOf(acceptFor(key)));
    if (protocols !== "") head.spelledField(PROTOCOL, valueOf(before(protocols, ",")));
    if (agreement !== null) head.spelledField(EXTENSIONS, valueOf(agreement.response));
    const socket = head.upgrade();
    if (socket !== null) new ServerWebSocket(this, events, data, request.fate).open(socket, agreement);
    return socket !== null;
  }

  publish(args: Args): JS {
    if (args.at(0) == null) refuse("server.publish() expects a topic string as its first argument");
    const topic = E.toStr(args.at(0));
    if (args.length < 2) refuse("server.publish() expects a message as its second argument");
    const compresses = args.at(2) === undefined || E.toBoolean(args.at(2));
    const payload = payloadFrom("publish", args.at(1), Accepts.EvenNothing);
    if (this.config.websocket === null) return 0;
    if (topic === "") throw newError("publish requires a topic string");
    return withPayload(payload, bytes => outcome(this.topics.publish(topic, null, bytes, opcodeOf(payload), compresses), bytes.length));
  }

  requestIP(request: JS): JS {
    if (!(request instanceof RequestObject)) refuse("server.requestIP() expects a Request object");
    return this.config.unix !== "" ? null : describeAddress(this.servingOf(request)?.connection.remoteAddress() ?? null);
  }

  timeout(request: JS, seconds: JS): JS {
    if (request == null) throw errorWithCode(realm.typeErrorProto, "ERR_MISSING_ARGS", "Not enough arguments to 'timeout'. Expected 2.");
    if (typeof seconds !== "number") throw newError("timeout() requires a number");
    if (!(request instanceof RequestObject)) refuse("timeout() requires a Request object");
    this.servingOf(request)?.connection.setTimeout(Math.min(clampedToU32(seconds), 255));
    return undefined;
  }

  private requestFor(given: JS, init: JS): RequestObject {
    if (given instanceof RequestObject) return given.copyTo(new RequestObject(shapes.request, given.method));
    const input = (given instanceof JSObject ? hrefOf(E.toStr(given)) : "") || given;
    if (typeof input !== "string") refuse("fetch() expects a string, but received " + kindOf(input));
    if (input === "") throw newError("fetch() URL must not be a blank string.");
    const request = new RequestObject(shapes.request, Method.Get);
    const { hostname, target } = new Outline(input);
    request.url = hostname !== "" ? input : this.config.base + target;
    if (!(init instanceof JSObject)) return request;
    const method = option(init, "method");
    if (method !== undefined) request.setMethod(methodFrom(method));
    const headers = option(init, "headers");
    if (headers !== undefined) request.fields = someFieldsFrom(headers);
    const body = option(init, "body");
    if (body !== undefined) request.body = blobFrom(body, false, true);
    return request;
  }

  fetch(input: JS, init: JS): JS {
    const handler = this.config.onRequest;
    if (handler === null) throw newError("fetch() requires the server to have a fetch handler");
    const request = this.requestFor(input, init);
    const result = handler.call(this, request, this, undefined, 2, rejected);
    if (result instanceof E.ErrorObject) throw result;
    if (result == null) throw newError("fetch() returned an empty value");
    if (result instanceof ResponseObject) result.url = request.url;
    return result;
  }

  reload(options: JS): JS {
    if (this.pages === null && hasPages(options)) this.pages = E.toObject(askPages("openLate", this, this.config.development, this.config.onRequest?.f, this.config.speaks2 || this.config.speaks3));
    this.change(this.pages === null ? options : askPages("change", this.pages, options));
    tellInspector("routes", this, options);
    return this;
  }

  change(options: JS): JS {
    return this.become(new Config(options, this.config));
  }

  private become(to: Config): JS {
    this.config.change(to);
    const isPlain = this.site instanceof NodeSite && this.site.handlers === null && this.site.connectionCount() === 0;
    if (isPlain && to.onNodeRequest === undefined) this.serveBy(new Site(this));
    else if (this.site instanceof Site && this.isForNode && to.onNodeRequest !== undefined) this.serveBy(new NodeSite(this));
    if (this.site instanceof Site) this.site.router = this.config.router();
    return this;
  }

  private serveBy(site: Connections): void {
    this.site.closeAll();
    this.site = site;
    if (this.listener !== null) this.listener.acceptor = site;
  }

  takeOver(to: Config | null, options: JS): JS {
    this.claim?.delist();
    this.claim = claim(() => void this.stop(true));
    this.keep.giveTo(currentOwner());
    this.listener?.giveTo(currentOwner());
    if (to === null || this.pages !== null) return this.reload(options);
    this.become(to);
    tellInspector("routes", this, options);
    return this;
  }

  // ── the end ──

  private get isClosed(): boolean {
    return this.pending <= this.parked && !this.isListening && this.socketCount + this.site.connectionCount() === 0 && this.quic?.isReleased !== false;
  }

  checkIfClosed(): void {
    if (this.isListening || this.isClosing || !this.isClosed) return;
    const promise = this.allClosed;
    this.allClosed = null;
    if (this.pages !== null) soon(new ClosePages(this.pages));
    if (promise !== null) post(new Fulfill(promise));
    this.keep.set(false);
    this.claim?.delist();
  }

  holdIfStopping(): void {
    if (!this.isListening) this.reference(true);
  }

  private whileClosing(close: () => void): void {
    this.isClosing = true;
    close();
    this.isClosing = false;
    this.checkIfClosed();
  }

  closeIdle(): int {
    let count = 0;
    if (!this.isClosing) this.whileClosing(() => void (count = this.site.closeIdle(false)));
    return count;
  }

  private stopListening(): void {
    this.isListening = false;
    tellInspector("close", this, undefined);
    this.listener?.close();
    this.listener = null;
    for (const security of this.config.security) security.retire();
    if (this.config.fd < 0) removeSocketFile(this.config.unix);
  }

  private terminate(): void {
    this.isTerminated = true;
    this.keep.set(false);
    this.site.closeAll();
    for (const socket of [...this.sockets].reverse()) socket.link?.end(1001, "Server closed");
  }

  whenClosed(): JSPromise {
    return this.isClosed ? resolved(undefined) : (this.allClosed ??= E.newPromise());
  }

  stop(isAbrupt: boolean): JS {
    const promise = this.whenClosed();
    const { isListening, quic } = this;
    if (isListening && this.config.isKept) kept.delete(this.config.id);
    if (isListening) this.stopListening();
    if (quic !== null && (isListening || isAbrupt)) this.whileClosing(() => quic.stop(isAbrupt));
    if (isAbrupt && !this.isTerminated && (isListening || !this.isClosing)) this.whileClosing(() => this.terminate());
    else if (isListening) this.whileClosing(() => void (this.isForNode || this.site.closeIdle(true)));
    return promise;
  }

  reference(yes: boolean): JS {
    this.keep.set(yes && !this.isClosed);
    return this;
  }

  get port(): int {
    return this.listener?.address()?.port ?? this.quic?.address?.port ?? this.config.port;
  }

  address(): JS {
    return this.config.unix || describeAddress(this.listener?.address() ?? (this.isListening ? (this.quic?.address ?? null) : null));
  }

  url(): JS {
    const { unix, hostname } = this.config;
    if (unix === "") return newUrl(this.config.origin(hostname || "localhost", this.port) + "/");
    if (unix.length > 1 && unix.startsWith("\0")) return newUrl("abstract://" + escaped(unix.slice(1), IN_HOST) + "/");
    const host = before(unix, "/");
    return newUrl("unix://" + escaped(host, IN_HOST) + escaped(unix.slice(host.length), IN_PATH));
  }
}

function defineServer(name: Atom): void {
  const c = new Native<ServerObject>(name, v => (v instanceof ServerObject ? v : null));
  const cached = (key: Atom, get: Own<(s: ServerObject) => JS>): void =>
    c.getter(key, s => {
      if (!s.cached.has(key)) s.cached.set(key, get(s));
      return s.cached.get(key);
    });
  cached("address", s => s.address());
  c.method("closeIdleConnections", 0, s => s.closeIdle());
  c.getter("development", s => s.config.isDevelopment);
  c.method("fetch", 1, (s, args) => promiseOf(() => s.fetch(args.at(0), args.at(1))));
  c.getter("hostname", s => (s.config.unix !== "" ? undefined : s.config.hostname || "localhost"));
  c.getter("id", s => s.config.id);
  c.getter("pendingRequests", s => s.pending - s.overlooked);
  c.getter("pendingWebSockets", s => s.socketCount);
  c.getter("port", s => (s.config.unix !== "" ? undefined : s.port));
  c.getter("protocol", s => s.config.scheme);
  c.method("publish", 3, (s, args) => s.publish(args));
  c.method("ref", 0, s => s.reference(true));
  c.method("reload", 2, (s, args) => s.reload(args.at(0)));
  c.method("requestIP", 1, (s, args) => s.requestIP(args.at(0)));
  c.method("stop", 1, (s, args) => s.stop(args.at(0) === true));
  c.method("subscriberCount", 1, (s, args) => s.topics.count(E.toStr(args.at(0) ?? refuse("subscriberCount requires a topic name as a string"))));
  c.method("timeout", 2, (s, args) => s.timeout(args.at(0), args.at(1)));
  c.method("unref", 0, s => s.reference(false));
  c.method("upgrade", 1, (s, args) => s.upgrade(args.at(0), args.at(1)));
  cached("url", s => s.url());
  c.disposes(self => void (self instanceof ServerObject && self.stop(true)));
  serverShapes.set(name, c.seal());
}

export function defineServe(into: JSObject): void {
  for (const name of ["HTTPServer", "DebugHTTPServer", "HTTPSServer", "DebugHTTPSServer"]) defineServer(name);
  defineRoutedRequest();
  defineServerWebSocket();
  expose(into, "serve", 1, (self, args) => {
    const pages = hasPages(args.at(0)) ? E.toObject(askPages("open", args.at(0))) : null;
    const config = new Config(pages === null ? args.at(0) : pages.getProp("options"), null);
    const before = config.isKept ? kept.get(config.id) : undefined;
    if (before !== undefined && pages !== null) askPages("close", pages);
    if (before !== undefined) return before.takeOver(pages === null ? config : null, args.at(0));
    const server = new ServerObject(config);
    server.pages = pages;
    pages?.setProp("server", server);
    E.attempt(
      () => server.listen(),
      thrown => {
        if (pages !== null) askPages("close", pages);
        throw thrown;
      },
    );
    if (config.isKept) kept.set(config.id, server);
    tellInspector("listen", server, args.at(0));
    return server;
  });
  expose(into, "overseeServers", 1, (self, args) => void (inspector = args.at(0)));
  expose(into, "changeRoutes", 2, (self, args) => (s => void (s instanceof ServerObject && s.change(args.at(1))))(args.at(0)));
  expose(into, "disownSocket", 1, (self, args) => (s => void (s instanceof ServerWebSocket && s.server.socketClosed(s)))(args.at(0)));
  expose(into, "bundled", 2, (self, args) => bundled(args.at(0), args.at(1)));
  expose(into, "answerPage", 6, (self, args) => {
    const request = args.at(0), status = E.toInt32(args.at(1));
    if (request instanceof ServedRequest && isSendable(status)) answerPage(request, status, E.toStr(args.at(2)), args.at(3), args.at(4), args.at(5) === true);
    return undefined;
  });
  expose(into, "overlookRequest", 2, (self, args) => {
    const server = args.at(0);
    if (server instanceof ServerObject) server.overlooked += args.at(1) === true ? 1 : -1;
    return undefined;
  });
  expose(into, "holdServer", 2, (self, args) => {
    const server = args.at(0);
    if (server instanceof ServerObject) args.at(1) === true ? server.pending++ : server.completed();
    return undefined;
  });
}
