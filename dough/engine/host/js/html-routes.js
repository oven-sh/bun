"use strict";
// HTML routes and the development server, laid over the routes of `Bun.serve`. tools/from-rust/configs/bun/pages.rs has the other side.
const path = require("internal/paths");
const rust = binding.translated();
const METHODS = "CONNECT DELETE GET HEAD OPTIONS PATCH POST PUT TRACE".split(" ");
const PASSED_ON = "development app fetch hostname host unix port id".split(" ");
const { option } = binding;
const isObject = v => Object(v) === v;
const isBundle = v => isObject(v) && rust.classOf(v) >= 0 && typeof option(v, "index") === "string";
const isManifest = v => typeof option(v, "index") === "string" && Array.isArray(option(v, "files"));
const isRouter = v => typeof option(v, "dir") === "string" && option(v, "style") !== undefined;
const byMethod = v => isObject(v) && typeof v !== "function" && METHODS.some(name => Object.hasOwn(v, name));
const elsewhere = () => {};

// -- what has been bundled ahead of time --

function bundled({ index, files }, more) {
  let page;
  for (const file of files) {
    if (option(file, "headers") === undefined || typeof option(file, "path") !== "string") continue;
    const isCarried = file.path.startsWith("/$bunfs/");
    let found;
    try {
      found = binding.fs().statSync(file.path);
    } catch {}
    if (!found || found.isDirectory()) {
      const what = `Bundled file ${JSON.stringify(file.path)} ${found ? "cannot be a directory" : "not found"}`;
      const error = new TypeError(`${what}. You may want to configure --asset-naming or \`naming\` when bundling.`);
      throw Object.assign(error, { code: "ERR_INVALID_ARG_TYPE" });
    }
    const body = isCarried ? binding.fs().readFileSync(file.path) : binding.net().file(file.path);
    const response = new Response(body, { headers: file.headers });
    const relative = path.relative(isCarried ? "/$bunfs/root" : binding.cwd(), path.resolve(file.path));
    if (file.path === index) page = response;
    else more[path.join("/", relative.replaceAll("\\", "/"))] = { GET: response };
  }
  return page;
}

// -- requests --

class Exchange {
  resolve;
  answer;
  isAnswered = false;
  isCounted = false;
  status = 0;

  constructor(site, request) {
    const { url, method, params } = request;
    this.site = site;
    this.request = request;
    this.url = url.startsWith("/") ? url : url.slice(url.indexOf("/", url.indexOf("//") + 2));
    this.method = method.toLowerCase();
    this.parameter = option(params, "route") ?? option(params, "asset") ?? "";
  }

  give(answer) {
    if (this.resolve) return this.resolve(answer);
    this.isAnswered = true;
    this.answer = answer;
  }

  /** Without a development server only a build can fail. */
  reply(status, fields, body, closes) {
    const reason = status === 500 && !exports.isHot(this.site) ? "Build Failed" : "";
    binding.net().answerPage(this.request, (this.status = status), reason, fields.flat(), body, closes);
    this.give();
  }

  /** Who waits for a bundle is a connection, not a pending request. */
  wait() {
    const { server } = this.site;
    const count = () => this.isCounted || ((this.isCounted = true), binding.net().overlookRequest(server, false));
    if (!this.isCounted) (binding.net().overlookRequest(server, true), this.request.signal.addEventListener("abort", count));
    return new Promise(resolve => (this.resolve = answer => (count(), resolve(answer))));
  }

  giveWhatComesOf(f, ...given) {
    try {
      this.give(f.call(this.site.server, this.request, ...given));
    } catch (error) {
      this.give(Promise.reject(error));
    }
  }
}

/** It asks what does not change any more, once for all, so that the host can send it by itself. */
class Inquiry extends Exchange {
  constructor(site, known) {
    super(site, { url: "/", method: "GET", params: {}, headers: new Map([["if-none-match", known?.headers.get("etag")]]) });
    this.known = known;
  }

  reply(status, fields, body) {
    this.give(status === 304 ? this.known : binding.net().bundled(fields, body));
  }
}

class Listener {
  constructor(tell) {
    this.tell = tell;
  }
}

class Site {
  server;
  user = { __proto__: null };
  calls = { __proto__: null };
  fixed = { __proto__: null };
  pages = [];
  /** For each key that has a page, the methods for which it has been built for good */
  built = new Map();
  settled = new Map();
  isChanging = true;

  /** It keeps what is for the host, and gives what is for the bundler. */
  take(asGiven) {
    const options = binding.unpolluted(asGiven);
    const routes = options.routes === undefined ? options.static : options.routes;
    const hasRoutes = isObject(routes) && !Array.isArray(routes);
    const [calls, fixed, seen, built] = [{ __proto__: null }, { __proto__: null }, { __proto__: null }, new Map()];
    const sort = (key, v, keep, show) => {
      if (isBundle(v) || isRouter(v)) return (built.set(key, new Set()), show(v));
      show(v === false ? v : elsewhere);
      keep(typeof v === "function" ? calls : fixed, isManifest(v) ? (bundled(v, fixed) ?? v) : v);
    };
    for (const key of hasRoutes ? Object.keys(routes) : []) {
      const v = routes[key];
      const names = byMethod(v) ? METHODS.filter(name => Object.hasOwn(v, name) && v[name] !== undefined) : [];
      for (const name of names) {
        sort(
          key,
          v[name],
          (to, it) => ((to[key] ??= {})[name] = it),
          it => ((seen[key] ??= {})[name] = it),
        );
      }
      if (v === undefined || names.length > 0) continue;
      sort(
        key,
        v,
        (to, it) => (to[key] = it),
        it => (seen[key] = it),
      );
    }
    const given = { __proto__: null, http2: options.http2 || options.http3 };
    if (hasRoutes) given.routes = seen;
    for (const name of PASSED_ON) given[name] = options[name];
    return [given, () => this.keep(options, hasRoutes ? calls : this.calls, fixed, built)];
  }

  keep(options, calls, fixed, built) {
    Object.assign(this, { calls, fixed, built });
    for (const name of ["fetch", "websocket"]) this.user[name] = options[name] ?? this.user[name];
    this.user.websocket = options.webSocket ?? this.user.websocket;
  }

  otherwise(request) {
    return this.user.fetch ? this.user.fetch.call(this.server, request, this.server) : new Response("", { status: 404 });
  }

  serve(handler, request, whenBuilt) {
    const exchange = new Exchange(this, request);
    handler(exchange);
    if (!exchange.isAnswered) return exchange.wait();
    if (exchange.status === 200 || exchange.status === 304) whenBuilt?.();
    return exchange.answer;
  }

  inquire(handler, known) {
    const exchange = new Inquiry(this, known);
    handler(exchange);
    return exchange.answer;
  }

  isWanted(key, method, request) {
    if (request.method === "HEAD" && (method === "LOCAL" || key.startsWith("/_bun/"))) return false;
    if (method === "UPGRADE") return request.headers.has("sec-websocket-key");
    return method !== "LOCAL" || /^(127\.|::1$|::ffff:127\.)/.test(this.server.requestIP(request)?.address);
  }

  routes() {
    const routes = { __proto__: null, ...this.calls };
    const add = (key, v) => {
      const old = routes[key];
      const rest = typeof old === "function" ? Object.fromEntries(METHODS.map(name => [name, old])) : byMethod(old) ? old : {};
      routes[key] = byMethod(v) ? { ...rest, ...v } : byMethod(old) ? { ...Object.fromEntries(METHODS.map(name => [name, v])), ...old } : v;
    };
    for (const key in this.fixed) add(key, this.fixed[key]);
    const isWellKnown = Object.keys(routes).some(key => key.startsWith("/.well-known/"));
    const [isHot, settled] = [exports.isHot(this), new Map()];
    for (const [key, method, handler] of this.pages) {
      if (!key.startsWith("/") || (method === "LOCAL" && isWellKnown)) continue;
      const built = this.built.get(key);
      const note = () => this.server.development || (built.add(method), exports.setPages(this, this.pages));
      let run = request => (this.isWanted(key, method, request) ? this.serve(handler, request, isHot ? undefined : note) : this.otherwise(request));
      if (!isHot && built?.has(method) !== false) settled.set(method + key, (run = this.inquire(handler, this.settled.get(method + key))));
      add(key, method === "" ? run : { [METHODS.includes(method) ? method : "GET"]: run });
    }
    this.settled = settled;
    return routes;
  }

  websocket() {
    const user = this.user.websocket;
    if (!this.pages.some(it => it[1] === "UPGRADE") || (user && !isObject(user))) return user;
    const either = (name, own) =>
      function (ws, ...given) {
        return ws.data instanceof Listener ? own(ws, ...given) : option(user, name)?.call(this, ws, ...given);
      };
    return {
      __proto__: user ?? null,
      open: either("open", ws => (ws.data.tell(ws, true), binding.net().disownSocket(ws))),
      message: either("message", (ws, message) => ws.data.tell(ws, Buffer.from(message))),
      close: either("close", ws => ws.data.tell(ws, false)),
      drain: either("drain", elsewhere),
      ping: either("ping", elsewhere),
      pong: either("pong", elsewhere),
    };
  }

  forHost(options) {
    return { __proto__: options, routes: this.routes(), static: undefined, webSocket: undefined, websocket: this.websocket() };
  }
}

exports.open = function (options) {
  const site = new Site();
  const [given, keep] = site.take(options);
  [site.change, site.end] = rust.openPages(site, given);
  keep();
  site.options = site.forHost(options);
  site.isChanging = false;
  return site;
};

/** For a server that has had none */
exports.openLate = (server, development, fetch = elsewhere, http2) =>
  Object.assign(exports.open({ development, fetch, http2 }), { server });

exports.close = site => site.end();
exports.isHot = site => site.pages.some(it => it[1] === "UPGRADE");

exports.change = function (site, options) {
  const [given, keep] = site.take(options);
  site.isChanging = true;
  try {
    site.change(given);
  } finally {
    site.isChanging = false;
  }
  keep();
  return site.forHost(options);
};

// -- for Rust --

exports.setPages = function (site, pages) {
  if (!site) return;
  site.pages = pages;
  if (!site.isChanging) binding.net().changeRoutes(site.server, site.forHost(null));
};
let connections = 0;
exports.arePagesInspected = () => binding.isInspected?.("BunFrontendDevServer") === true;
exports.nextConnectionToPages = () => connections++;
exports.tellOfPages = function (event, serverId, values) {
  const [name, ...keys] = event.split(" ");
  binding.tellInspector("BunFrontendDevServer." + name, { serverId, ...Object.fromEntries(keys.map((key, i) => [key, values[i]])) });
};
exports.holdForPages = (site, yes) => binding.net().holdServer(site?.server, yes);
exports.listenersToPages = (site, topic) => site?.server.subscriberCount(topic) ?? 0;
exports.publishToPages = (site, topic, message) => void site?.server.publish(topic, message);
exports.countPage = exchange => void (exchange.isCounted = true);
exports.askSocketOfPage = (ws, what, given) => ws[what](given) !== 0;

exports.fieldOfPage = (exchange, name) => exchange.request.headers.get(name) || undefined;
exports.answerPage = (exchange, ...given) => exchange.reply(...given);
exports.watchPage = (exchange, tell) => exchange.request.signal.addEventListener("abort", () => tell());
exports.takeTimeForPage = ({ site, request }) => site.server.timeout(request, 0);
exports.readPage = (exchange, tell) => void exchange.request.bytes().then(tell, elsewhere);
exports.passOnPage = exchange => exchange.giveWhatComesOf(request => exchange.site.otherwise(request));
exports.renderPage = (exchange, render, given) => exchange.giveWhatComesOf(render, ...given);
exports.upgradePage = function ({ site, request }, exchange, tell) {
  const isDone = site.server.upgrade(request, { data: new Listener(tell) });
  exchange.give(isDone ? undefined : new Response(undefined, { status: 400 }));
  return isDone;
};

function run(code, filename) {
  const vm = require("vm");
  return vm.runInThisContext(code, { __proto__: null, filename, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
}
exports.startServerOfPages = function (code, isSeparate) {
  const load = require("module").createRequire(binding.cwd() + "/");
  const bakeBuiltin = name => (it => Object.create(it, { default: { value: it } }))(load(name));
  return run(code, "bake://server-runtime.js")(isSeparate, { require: load, resolve: name => name, bakeBuiltin });
};
exports.patchServerOfPages = code => run(code, "bake://server.patch.js");
