"use dough";
"use on demand";
import { atom } from "dough";
import { isMainThread } from "node:worker_threads";
import { Method, METHODS } from "../../../bun/http/request-head.ts";
import { Priority, Router } from "../../../bun/http/router.ts";
import { Outline } from "../../../bun/http/url.ts";
import { parse6 } from "../../../bun/net/address.ts";
import { Behavior } from "../../../bun/websocket/server.ts";
import { hasColors, pretty } from "../../../bun/text/colors.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { binding, builtin, isLoaded } from "../builtins.ts";
import { translated, usual } from "../translated.ts";
import { Call, fixedRoute, Info, Missing, Route } from "./serve-routes.ts";
import { given, Handler, isInteger, option, outOfRange, refuse, strictBoolean, stringish, todo, variable } from "./shared.ts";
import { Security, securityOfServer, sharedIn } from "./tls-options.ts";

const ALL = METHODS.map((name, i) => i);
const IN_ROUTES = ["CONNECT", "DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT", "TRACE"];
const ANY = -1;
const MORE = "Learn more at https://bun.com/docs/api/http";
const NO_ROUTES =
  "Bun.serve() expects 'routes' to be an object shaped like:\n\n  {\n    \"/path\": {\n      GET: (req) => new Response(\"Hello\"),\n" +
  '      POST: (req) => new Response("Hello"),\n    },\n    "/path2/:param": new Response("Hello"),\n' +
  '    "/path3/:param1/:param2": (req) => new Response("Hello")\n  }\n\n' + MORE;
const NO_ROUTE =
  "'routes' expects a Record<string, Response | HTMLBundle | {[method: string]: (req: BunRequest) => Response|Promise<Response>}>\n\n" +
  'To bundle frontend apps on-demand with Bun.serve(), import HTML files.\n\nExample:\n\n```js\nimport { serve } from "bun";\nimport app from "./app.html";\n\n' +
  'serve({\n  routes: {\n    "/index.json": Response.json({ message: "Hello World" }),\n    "/app": app,\n    "/path/:param": (req) => {\n' +
  "      const param = req.params.param;\n      return Response.json({ message: `Hello ${param}` });\n    },\n" +
  '    "/path": {\n      GET(req) {\n        return Response.json({ message: "Hello World" });\n      },\n      POST(req) {\n' +
  '        return Response.json({ message: "Hello World" });\n      },\n    },\n  },\n\n  fetch(request) {\n    return new Response("fallback response");\n' +
  "  },\n});\n```\n\nSee https://bun.com/docs/api/http for more information.";
const NOTHING_TO_SERVE =
  'Bun.serve() needs either:\n\n  - A routes object:\n     routes: {\n       "/path": {\n         GET: (req) => new Response("Hello")\n       }\n     }\n\n' +
  '  - Or a fetch handler:\n     fetch: (req) => {\n       return new Response("Hello")\n     }\n\n' + MORE;
const TELL_US = "\n\nIf you run into this, please file an issue and we will add support for it.";

class Entry<T extends Route> implements Value {
  constructor(
    readonly path: string,
    readonly method: int,
    readonly route: T,
  ) {}
}

function parameterNames(path: string): string[] {
  const names: string[] = [];
  for (const segment of path.split("/")) {
    if (!segment.startsWith(":")) continue;
    const name = segment.slice(1);
    if (name !== "" && name[0] >= "0" && name[0] <= "9") todo("Route parameter names cannot start with a number." + TELL_US);
    if (names.includes(name)) todo("Support for duplicate route parameter names is not yet implemented." + TELL_US);
    names.push(name);
  }
  return names;
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false;
  return true;
}

export class Events {
  error: Handler | null = null;
  message: Handler | null = null;
  open: Handler | null = null;
  close: Handler | null = null;
  drain: Handler | null = null;
  ping: Handler | null = null;
  pong: Handler | null = null;
  publishesToSelf = false;
  readonly behavior = new Behavior();

  private static handler(from: JSObject, name: Atom): Handler | null {
    const f = given(from, name);
    return f === undefined ? null : E.isCallable(f) ? new Handler(f) : refuse("websocket expects a function for the '" + name + "' option");
  }

  private static integer(from: JSObject, name: Atom): number | null {
    const v = option(from, name);
    return v == null ? null : isInteger(v) ? E.toNumber(v) : refuse("websocket expects " + name + " to be an integer");
  }

  private static flag(from: JSObject, name: Atom, otherwise: boolean): boolean {
    const v = option(from, name);
    return v == null ? otherwise : typeof v === "boolean" ? v : refuse("websocket expects " + name + " to be a boolean");
  }

  /** The place in `SIZES`, or -1 if it is not given */
  private static size(from: JSObject, name: Atom): int {
    const v = given(from, name);
    if (v === undefined || typeof v === "boolean") return v === undefined ? -1 : v ? 1 : 0;
    const found = typeof v === "string" ? SIZES.indexOf(v) : -1;
    if (found >= 0) return found;
    refuse("websocket expects a valid " + name + ' option, either "disable" "shared" "dedicated" "3KB" "4KB" "8KB" "16KB" "32KB" "64KB" "128KB" or "256KB"');
  }

  private readCompression(v: JS): void {
    const b = this.behavior;
    if (v == null || typeof v === "boolean") return void (b.negotiates = b.compresses = v === true);
    if (!(v instanceof JSObject)) refuse("websocket expects perMessageDeflate to be a boolean or an object");
    const compress = Events.size(v, "compress");
    const decompress = Events.size(v, "decompress");
    b.negotiates = compress > 0 || decompress > 0;
    b.compresses = compress !== 0;
    b.serverBits = SERVER_BITS[Math.max(compress, 0)];
    b.clientBits = CLIENT_BITS[Math.max(decompress, 0)];
  }

  constructor(from: JSObject) {
    const b = this.behavior;
    this.error = Events.handler(from, "error");
    this.message = Events.handler(from, "message");
    this.open = Events.handler(from, "open");
    this.close = Events.handler(from, "close");
    this.drain = Events.handler(from, "drain");
    this.ping = Events.handler(from, "ping");
    this.pong = Events.handler(from, "pong");
    this.readCompression(option(from, "perMessageDeflate"));
    b.mostBytes = clampedToU32(Events.integer(from, "maxPayloadLength") ?? b.mostBytes);
    const seconds = Math.max(Events.integer(from, "idleTimeout") ?? b.idleTimeout, 0);
    if (seconds > 960) refuse("websocket expects idleTimeout to be 960 or less");
    b.idleTimeout = seconds === 0 ? 0 : Math.max(seconds, 8) & 1023;
    b.mostBuffered = clampedToU32(Events.integer(from, "backpressureLimit") ?? b.mostBuffered);
    b.closesWhenFull = Events.flag(from, "closeOnBackpressureLimit", false);
    b.sendsPings = Events.flag(from, "sendPings", true);
    this.publishesToSelf = Events.flag(from, "publishToSelf", false);
  }
}

const SIZES = "disable shared dedicated 3KB 4KB 8KB 16KB 32KB 64KB 128KB 256KB".split(" ");
const SERVER_BITS = new Uint8Array([0, 0, 15, 9, 9, 10, 11, 12, 13, 14, 15]);
const CLIENT_BITS = new Uint8Array([0, 0, 15, 11, 12, 13, 14, 15, 15, 15, 15]);

export function clampedToU32(n: number): u32 {
  return Math.min(Math.max(n, 0), 4294967295) >>> 0;
}

function portFrom(v: JS): u16 {
  const n = E.toNumber(v);
  if (!Number.isInteger(n)) outOfRange("options.port", "an integer", n);
  return n >= 0 && n <= 65535 ? n & 65535 : outOfRange("options.port", ">= 0 and <= 65535", n);
}

function usualPort(): u16 {
  for (const text of [variable("BUN_PORT"), variable("PORT"), variable("NODE_PORT")]) if (String(Number(text) & 65535) === text) return Number(text) & 65535;
  return usual.port;
}

function isProduction(): boolean {
  const names: Atom[] = ["NODE_ENV", "BUN_ENV"];
  if (variable("NODE_ENV") === "production" || (variable("BUN_ENV") || variable("NODE_ENV")) === "production") return true;
  const env = isLoaded("process") || !isMainThread ? (builtin("process"), E.invoke0(binding(), "ownEnvironment")) : undefined;
  return env instanceof JSObject && names.some(name => option(env, name) === "production");
}

export class Config {
  isDevelopment: boolean = !isProduction();
  development: JS = undefined;
  reusesPort: boolean = variable("NODE_UNIQUE_ID") !== "";
  isOnly6 = false;
  speaks1 = true;
  speaks2 = false;
  speaks3 = false;
  hasRoutes = false;
  calls: Entry<Call>[] = [];
  fixed: Entry<Route>[] = [];
  negative: string[] = [];
  hasIdleTimeout = false;
  idleTimeout: u8 = 10;
  websocket: Events | null = null;
  port: u16 = usualPort();
  base = "";
  hostname = "";
  unix = "";
  /** To listen on in place of an address, or -1 */
  fd: i32 = -1;
  id = "";
  /** For the next run under `--hot` */
  isKept = false;
  mostBodyBytes: number = 134217728;
  onError: Handler | null = null;
  onRequest: Handler | null = null;
  onNodeRequest: JS = undefined;
  contextOfNodeRequest: JS = E.asyncContext.current;
  readonly security: Security[] = [];

  private readMethods(path: string, methods: JSObject): boolean {
    let found = false;
    let get: Call | null = null;
    let hasHead = false;
    for (const name of IN_ROUTES) {
      const key = E.keyOfString(name);
      const v = methods.hasOwn(key) ? methods.getProp(key) : undefined;
      found ||= methods.hasOwn(key);
      if (v === undefined) continue;
      const names = parameterNames(path);
      const route = E.isCallable(v) ? new Call(new Handler(v), names, false) : fixedRoute(path, v);
      if (route instanceof Call) this.calls.push(new Entry(path, METHODS.indexOf(name), route));
      else if (route !== null) this.fixed.push(new Entry(path, METHODS.indexOf(name), route));
      if (route instanceof Call && name === "GET") get = route;
      hasHead ||= route !== null && name === "HEAD";
    }
    if (get !== null && !hasHead) this.calls.push(new Entry(path, Method.Head, get));
    return found;
  }

  private readRoute(path: string, v: JS): void {
    if (v === undefined || path === "") return;
    if (!path.startsWith("/")) refuse('Invalid route "' + path + "\". Path must start with '/'");
    if (!isAscii(path)) refuse('Invalid route "' + path + '". Please encode all non-ASCII characters in the path.');
    if (v === false) return void this.negative.push(path);
    if (E.isCallable(v)) return void this.calls.push(new Entry(path, ANY, new Call(new Handler(v), parameterNames(path), false)));
    if (v instanceof JSObject && this.readMethods(path, v)) return;
    const route = fixedRoute(path, v) ?? refuse(NO_ROUTE);
    this.fixed.push(new Entry(path, ANY, route));
  }

  private readRoutes(from: JSObject): void {
    const named = option(from, "routes");
    const routes = named === undefined ? option(from, "static") : named;
    if (routes === undefined || routes instanceof E.JSArray) return;
    if (!(routes instanceof JSObject)) refuse(NO_ROUTES);
    this.hasRoutes = true;
    for (const key of E.enumerableKeys(routes)) this.readRoute(E.toStr(E.keyToValue(key)), routes.getProp(key));
  }

  private readDevelopment(v: JS): void {
    this.development = v;
    if (v === undefined) return;
    if (v instanceof JSObject) for (const name of ["hmr", "console", "chromeDevToolsAutomaticWorkspaceFolders"]) strictBoolean(v, atom(name));
    this.isDevelopment = E.toBoolean(v);
    this.reusesPort = !this.isDevelopment;
  }

  private readIdleTimeout(v: JS): void {
    if (v == null) return;
    if (!isInteger(v)) refuse("Bun.serve expects idleTimeout to be an integer");
    const seconds = Math.max(E.toNumber(v), 0);
    if (seconds > 255) refuse("Bun.serve expects idleTimeout to be 255 or less");
    this.hasIdleTimeout = true;
    this.idleTimeout = seconds & 255;
  }

  private readSecurity(from: JSObject): void {
    const tls = given(from, "tls");
    const shared = this.onNodeRequest !== undefined && tls instanceof JSObject ? sharedIn(tls) : null;
    if (shared !== null) return void this.security.push(shared.copy());
    for (const each of tls instanceof E.JSArray ? E.listFrom(tls) : E.toBoolean(tls) ? [tls] : []) {
      const security = securityOfServer(each);
      if (security === null) continue;
      if (this.security.length > 0 && security.serverName === "") refuse("SNI tls object must have a serverName");
      this.security.push(security);
    }
    const inline = this.security.length === 0 ? securityOfServer(from) : null;
    if (inline !== null) this.security.push(inline);
  }

  /** `why` there is nothing but HTTP/1 on the socket */
  dropHttp2(why: string): void {
    if (!this.speaks2) return;
    if (!this.speaks1) refuse("http1: false with http2: true is not supported " + why);
    process.stderr.write(pretty("<yellow>warn<r><d>:<r> ", hasColors(2)) + "http2: true is ignored " + why + "\n");
    this.speaks2 = false;
    for (const { options } of this.security) options.alpn = [];
  }

  private readVersions(from: JSObject, has3: boolean, has2: boolean, has1: boolean): void {
    if (has3 && this.security.length === 0) refuse("HTTP/3 requires 'tls' to be set");
    if (!has1 && !has2 && !has3) refuse("Cannot disable http1 without enabling http2 or http3");
    if (!has1 && !has2 && this.unix !== "") refuse("Cannot disable http1 with a unix socket — HTTP/3 over AF_UNIX is not supported");
    this.speaks1 = has1;
    this.speaks2 = has2;
    this.speaks3 = has3;
    for (const { options } of this.security) {
      options.alpn = !has2 ? [] : has1 ? ["h2", "http/1.1"] : ["h2"];
      options.needsProtocol = !has1;
    }
  }

  get scheme(): string {
    return this.security.length > 0 ? "https" : "http";
  }

  origin(hostname: string, port: int): string {
    const host = parse6(hostname) !== null ? "[" + hostname + "]" : hostname;
    return this.scheme + "://" + host + (port === (this.security.length > 0 ? 443 : 80) ? "" : ":" + port);
  }

  listensOn(port: int): void {
    const url = new Outline(this.base);
    if (url.port === "0") this.base = this.base.slice(0, url.portStart) + port + this.base.slice(url.portStart + 1);
  }

  private settleBase(): void {
    if (this.base === "") {
      if (!isAscii(this.hostname)) refuse("Unicode hostnames must already be encoded for now.\nnew URL(input).hostname should do the trick.");
      this.base = this.origin(this.hostname || "0.0.0.0", this.port);
    } else {
      const given = new Outline(this.base);
      if (given.hostname === "") refuse("baseURI must have a hostname");
      if (!isAscii(this.base)) refuse("Unicode baseURI must already be encoded for now.\nnew URL(baseURI).toString() should do the trick.");
      if (given.scheme === "") this.base = this.origin(given.hostname, this.port) + given.target;
    }
    const url = new Outline(this.base);
    if (url.hostname === "") refuse("baseURI must have a hostname");
    if (url.hasCredentials) refuse("baseURI can't have a username or password");
    while (this.base.endsWith("/")) this.base = this.base.slice(0, -1);
    while (this.base.startsWith("/")) this.base = this.base.slice(1);
  }

  /** `before` is what it is going to change, if anything. */
  constructor(from: JS, before: Config | null) {
    if (!(from instanceof JSObject)) refuse("Bun.serve expects an object");
    this.readDevelopment(option(from, "development"));
    this.readRoutes(from);
    this.readIdleTimeout(option(from, "idleTimeout"));
    const websocket = given(from, "webSocket") ?? given(from, "websocket");
    if (websocket instanceof JSObject) this.websocket = new Events(websocket);
    else if (websocket !== undefined) refuse("Expected websocket to be an object");
    const port = given(from, "port");
    if (port !== undefined) this.port = portFrom(port);
    this.base = E.toStr(given(from, "baseURI") ?? usual.origin);
    this.hostname = stringish(from, "hostname") || stringish(from, "host");
    this.unix = stringish(from, "unix");
    if (this.unix !== "" && this.hostname !== "") refuse("Cannot specify both hostname and unix");
    this.id = E.toStr(option(from, "id") ?? "");
    this.isKept = translated.hotRun >= 0 && (this.id !== "" || option(from, "id") === undefined);
    if (this.isKept) this.id ||= "[http]-" + (this.unix === "" ? "tcp:" + (this.hostname || "localhost") + ":" + this.port : "unix:" + this.unix);
    const flag = (name: Atom, otherwise: boolean): boolean => (option(from, name) === undefined ? otherwise : E.toBoolean(option(from, name)));
    this.reusesPort = flag("reusePort", this.reusesPort);
    this.isOnly6 = flag("ipv6Only", false);
    const has3 = flag("http3", false);
    const has2 = flag("http2", false);
    const has1 = flag("http1", true);
    const most = option(from, "maxRequestBodySize");
    if (typeof most === "number") this.mostBodyBytes = Math.max(most, 0) || 0;
    const error = given(from, "error");
    if (error !== undefined) this.onError = E.isCallable(error) ? new Handler(error) : refuse("Expected error to be a function");
    const fetch = given(from, "fetch");
    if (fetch !== undefined) this.onRequest = E.isCallable(fetch) ? new Handler(fetch) : refuse("Expected fetch() to be a function");
    this.onNodeRequest = given(from, "onNodeHTTPRequest");
    if (this.onNodeRequest !== undefined && !E.isCallable(this.onNodeRequest)) refuse("Expected onNodeHTTPRequest to be a function");
    if (this.onNodeRequest !== undefined && option(from, "fd") !== undefined) this.fd = E.toInt32(option(from, "fd"));
    if (this.isKept && this.fd >= 0 && option(from, "id") === undefined) this.id = "[http]-fd:" + this.fd;
    const isServed = this.onNodeRequest !== undefined || (before !== null && (before.onRequest !== null || (before.calls.length > 0 && !this.hasRoutes)));
    if (fetch === undefined && this.fixed.length + this.calls.length === 0 && !isServed) refuse(NOTHING_TO_SERVE);
    this.readSecurity(from);
    this.readVersions(from, has3, has2, has1);
    this.settleBase();
  }

  change(to: Config): void {
    this.onRequest = to.onRequest ?? this.onRequest;
    this.onError = to.onError ?? this.onError;
    if (to.onNodeRequest !== undefined) this.contextOfNodeRequest = to.contextOfNodeRequest;
    this.onNodeRequest = to.onNodeRequest ?? this.onNodeRequest;
    this.websocket = to.websocket ?? this.websocket;
    this.fixed = to.fixed.slice();
    this.negative = to.negative.slice();
    if (to.hasRoutes) this.calls = to.calls.slice();
  }

  router(): Router<Route> {
    const router = new Router<Route>();
    const upgrades = this.websocket !== null;
    const fetch = new Call(null, [], false);
    const otherwise = this.onRequest !== null ? fetch : new Missing();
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
      const goesForHead = method <= Method.Head && !this.calls.some(c => c.method === Method.Head && c.path === path);
      if (goesForHead) router.add([Method.Head], path, Priority.Medium, route);
      add(path, method, route);
    }
    if (upgrades && !hasUpgradesForAll) router.add([Method.Get], "/*", Priority.High, fetch.forUpgrades());
    if (this.isDevelopment) router.add([Method.Get], "/bun:info", Priority.Medium, new Info());
    if (!isCovered) router.add(ALL, "/*", Priority.Low, otherwise);
    return router;
  }
}
