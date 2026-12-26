// fetch and Bun.FetchSession: which requests are static, and with what settings. exchange.js sends them.
// Spelled: \bfetch\b|FetchSession

const { parseURL } = require("./heads");
const { constructInEngine, asInterface, hide, isDictionary, codedTypeError, bytesIn } = require("./interfaces");

/** The engine has to have a request that one of these has a say in. */
const VARIABLES = [
  "BUN_CONFIG_HTTP_IDLE_TIMEOUT",
  "BUN_CONFIG_MAX_HTTP_REQUESTS",
  "BUN_CONFIG_VERBOSE_FETCH",
  "BUN_FEATURE_FLAG_DISABLE_ADDRCONFIG",
  "BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE",
  "BUN_FEATURE_FLAG_DISABLE_IPV4",
  "BUN_FEATURE_FLAG_DISABLE_IPV6",
  "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT",
  "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT",
];
const CHANNELS =
  "request:create request:bodySent request:bodyChunkSent request:bodyChunkReceived request:headers request:trailers request:error client:sendHeaders websocket:open websocket:close websocket:socket_error websocket:ping websocket:pong";
let hasOptions;
function isPipe(path) {
  const reply = path && $sys.fileCall("stat", path, "", true);
  return !!reply && !reply.pop() && reply[2] >> 12 === 1;
}
/** Bun reads the authorities on another thread, so the program runs on until they come. */
const mayWaitForTrust = env => isPipe(env.SSL_CERT_FILE) || isPipe(env.NODE_EXTRA_CA_CERTS);
/** Takes more names of diagnostics channels. */
function isWatched(more = "") {
  const { env } = process;
  // Bun reads neither a replaced process.env nor what that inherits.
  if (env !== $firstEnv || Object.getPrototypeOf(env) !== Object.prototype || $prelude.isPolluted()) return true;
  if ($isInModuleGraph()) return true;
  hasOptions ??= $hasEngineOptions() || mayWaitForTrust(env) || VARIABLES.some(name => $sys.startupVariable(name));
  if (hasOptions || VARIABLES.some(name => env[name])) return true;
  const channels = $prelude.engineLeads() && $prelude.knownModule(["diagnostics", "channel"].join("_"));
  return (
    channels &&
    `${CHANNELS} ${more}`
      .trim()
      .split(" ")
      .some(name => channels.hasSubscribers(`undici:${name}`))
  );
}

// Each of these returns undefined for what it leaves to the engine.

const flagOf = x => (typeof x === "boolean" ? x : typeof x === "number" ? Math.abs(x) >= 1 : undefined);
const isWeb = url => url?.protocol === "http:" || url?.protocol === "https:";
function addressIn(text) {
  const url = parseURL(text);
  if (url === "") throw new RangeError("Out of memory");
  return url;
}
function tlsFrom(options = {}, pool = undefined) {
  const given = $optionsIn(options);
  const {
    rejectUnauthorized = $optionsIn(process.env).NODE_TLS_REJECT_UNAUTHORIZED !== "0",
    checkServerIdentity,
    ALPNProtocols,
    serverName = given.servername,
    requestCert = false,
  } = given;
  const servername = serverName ?? "";
  if (
    Array.isArray(options) ||
    typeof requestCert !== "boolean" ||
    typeof rejectUnauthorized !== "boolean" ||
    typeof servername !== "string" ||
    servername.includes("\0") ||
    ALPNProtocols != null ||
    (checkServerIdentity != null && !(typeof checkServerIdentity === "function" && rejectUnauthorized))
  )
    return;
  const context = require("./sockets").contextFor(given, () => pool?.idle.map(link => link.context));
  return context && { context, servername, rejectUnauthorized, checkServerIdentity };
}
const variable = name =>
  [process.env[name] || process.env[name.toUpperCase()]].find(x => x && x !== '""' && x !== "''");
const noProxyList = () => variable("no_proxy") ?? variable("NO_PROXY") ?? "";
const NO_PROXIES = { isOwn: false, plain: undefined, secure: undefined, fields: undefined, exceptions: undefined };
const mayNameProxy = env =>
  env.http_proxy || env.HTTP_PROXY || env.https_proxy || env.HTTPS_PROXY || env.all_proxy || env.ALL_PROXY;
/** Bun verifies the host in a variable as it is written there, so that "0x7f000001" is a name. */
const hasRespelledHost = (text, url) =>
  url?.protocol === "https:" && /\/\/(?:.*@)?(\[.*\]|[^:/]*)/.exec(text)?.[1].toLowerCase() !== url.hostname;
function proxiesFrom(given) {
  if (given === false || (given === undefined && !mayNameProxy(process.env))) return NO_PROXIES;
  if (typeof given === "symbol") return;
  const isOwn = given != null && given !== "";
  const { url, headers, respectNoProxy = true } = $isObject(given) && !(given instanceof URL) ? given : { url: given };
  const all = !isOwn && !/^socks\w*:\/\//i.test(variable("all_proxy")) ? variable("all_proxy") : undefined;
  const texts = isOwn ? [`${url}`, `${url}`] : [variable("http_proxy") ?? all, variable("https_proxy") ?? all];
  if (!isOwn && !texts[0] && !texts[1]) return NO_PROXIES;
  // Bun does not repair the address in a variable.
  if (texts.some(text => text && (text.includes("\\") || (!isOwn && !/^https?:\/\/(?!\/)[!-~]+$/i.test(text))))) return;
  const [plain, secure] = texts.map(text => (text === undefined ? text : parseURL(text)));
  if (!isOwn && (hasRespelledHost(texts[0], plain) || hasRespelledHost(texts[1], secure))) return;
  const { Fields, fieldsFrom } = require("./headers");
  const fields = headers == null ? new Fields() : $isObject(headers) && fieldsFrom(headers);
  if (!fields || typeof respectNoProxy !== "boolean" || [plain, secure].some(x => x !== undefined && !isWeb(x))) return;
  return {
    isOwn,
    plain,
    secure,
    fields,
    exceptions: respectNoProxy ? noProxyList() : "",
  };
}
function compressionFrom(given = false) {
  if (given === false || given === null) return {};
  const { encoding, level } = $isObject(given) ? given : { encoding: given === true ? "gzip" : given };
  const [least, usual, most] =
    encoding === "zstd"
      ? [1, 3, 22]
      : encoding === "br"
        ? [0, 6, 11]
        : encoding === "gzip" || encoding === "deflate"
          ? [0, 6, 9]
          : [];
  if (usual && (level == null || (Number.isInteger(level) && level >= least && level <= most)))
    return { encoding, level: level ?? usual };
}

const invalidURL = message => codedTypeError("ERR_INVALID_URL", message);
/** The arguments of a call, as InitSources in src/runtime/webcore/fetch/RequestInit.rs. */
class Call {
  /** The state of the first argument, if it is a Request that the program has not changed. */
  request;
  /** The first argument, if it is any other object with options. */
  #input;
  #init;
  constructor(input, init) {
    const { stateOfRequest, pristineState } = require("./bodies");
    const isRequest = stateOfRequest(input);
    if ($isObject(init)) this.#init = $optionsIn(init);
    if (isRequest) this.request = pristineState(input);
    let text = this.request ? this.request.url : isRequest ? undefined : `${input}`;
    this.url = text && addressIn(text);
    if (!this.url && !this.request && $isObject(input) && !(input instanceof String)) {
      const { url } = (this.#input = $optionsIn(input));
      this.url = url !== undefined && addressIn((text = `${url}`));
    }
    if (!this.url) throw invalidURL(text === "" ? "fetch() URL must not be a blank string." : "fetch() URL is invalid");
    if (this.url.href.includes("#")) this.url.dropHash();
  }
  option(key) {
    const value = this.#init?.[key];
    return value === undefined ? this.#input?.[key] : value;
  }
  /** Whether both arguments say how to connect. Which one counts then depends on the values. */
  get isAmbiguous() {
    if (!this.#input || !this.#init) return false;
    return ["tls", "proxy", "unix", "session"].some(key => key in this.#init && key in this.#input);
  }
  get method() {
    let given = this.#init?.method;
    if (given == null || given === "") given = this.#input?.method;
    return given == null || given === "" ? (this.request?.method ?? "GET") : require("./bodies").methodFrom(given);
  }
  get redirect() {
    return (
      require("./bodies").choiceOf("redirect", this.#init?.redirect ?? this.#input?.redirect) ??
      this.request?.redirect ??
      "follow"
    );
  }
  get signal() {
    const signal = this.option("signal");
    if (signal === undefined) return this.request?.signal;
    if (signal === null || signal instanceof AbortSignal) return signal ?? undefined;
    throw codedTypeError("ERR_INVALID_ARG_TYPE", "signal is not of type AbortSignal.");
  }
  /** For the option "body". */
  bodyOf(given) {
    const [{ bodyFrom, alreadyUsed }, { request }] = [require("./body"), this];
    if (given !== undefined || !request)
      return $formEntriesOf?.(given) ? require("./uploads").withTypeErrors(() => bodyFrom(given)) : bodyFrom(given);
    if (!request.body.isUsable) throw alreadyUsed("Request body already used");
    if (request.body.type) request.ensureFields();
    return request.body;
  }
  /** For the option "headers". */
  fieldsOf(given) {
    const fields = given === undefined ? this.request?.copyOfFields() : require("./bodies").fieldsOfOption(given);
    return fields ?? new (require("./headers").Fields)();
  }
}

const absolute = path => (typeof path === "string" && /^[^/\0]/.test(path) ? $prelude.directory() + "/" + path : path);
const sharedPool = { idle: [], lifetime: 300e3, size: 64 };
function planOf(call, bound) {
  const { url, method } = call;
  if ($optional("./name-statistics")?.counts(url.hostname)) return;
  const [decompress, compress, maxRedirects] = [
    call.option("decompress"),
    call.option("compress"),
    call.option("maxRedirects") ?? 126,
  ];
  const [named, ownTLS] = [bound ?? call.option("session"), call.option("tls")];
  let unix = call.option("unix");
  const [protocol, timeout, { redirect }, keepalive] = [
    call.option("protocol"),
    call.option("timeout"),
    call,
    call.option("keepalive"),
  ];
  const session = named == null ? { pool: sharedPool } : settingsIn?.(named);
  if (!session || call.option("verbose") || !(Number.isInteger(maxRedirects) && maxRedirects >= 0)) return;
  if (Array.isArray(ownTLS) || (protocol != null && protocol !== "http1.1" && protocol !== "h1")) return;
  let proxy = call.option("proxy");
  if (!unix && !proxy) [unix, proxy] = [session.unix, proxy === false ? proxy : session.proxy];
  unix = absolute(unix);
  if (unix && (proxy || typeof unix !== "string" || unix.length > 100 || unix.includes("\0", 1))) return;
  const [proxies, compression] = [proxiesFrom(proxy), compressionFrom(compress)];
  if (!proxies || !compression) return;
  const { signal } = call;
  const content = call.option("body");
  if (require("./body").isBodyForEngine(content)) return;
  // The engine sends what it has without a copy.
  const headers = call.option("headers");
  if ($prelude.isHost(headers)) return;
  if ($prelude.isHost(content) ? $inheritsReadableStream(content) : $prelude.isHost($hasBlobBrand?.(content)?.bytes))
    return;

  // Plain HTTP only needs the usual settings after a redirect.
  const options = $isObject(ownTLS) ? ownTLS : session.tls;
  const isLazy =
    url.protocol === "http:" &&
    (!options ||
      (Object.getPrototypeOf(options) === Object.prototype &&
        Reflect.ownKeys(options).every(key => key === "ca" && isTextual(options.ca))));
  const kept = isLazy && {
    ca: options?.ca?.slice(),
    rejectUnauthorized: process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
  };
  const [ca, ciphers] = [$tlsDefaults?.ca, $tlsDefaults?.ciphers];
  let tls = !isLazy && tlsFrom(options, session.pool);
  if (!isLazy && !tls) return;
  const isUnlimited = typeof timeout === "number" ? !Number.isFinite(timeout) || !(timeout | 0) : timeout === false;
  const body = call.bodyOf(content);
  const fields = call.fieldsOf(headers);
  const upgrades = !!fields
    .get("upgrade")
    ?.split(",")
    .some(name => !/^[ \t]*(h2c?[ \t]*)?$/i.test(name));
  const isPlain = body.kind && url.protocol === "http:" && !proxies.isOwn && proxies.plain?.protocol !== "https:";
  return {
    url,
    method,
    redirect,
    signal,
    fields,
    upgrades,
    load: body.kind
      ? require("./uploads").loadOf(body, upgrades ? "" : method, !!compression.encoding, isPlain, signal)
      : undefined,
    proxies,
    compression,
    unix: unix || undefined,
    tls: () => (tls ||= require("./contexts").withDefaults({ ca, ciphers }, () => tlsFrom(kept))),
    pool: session.pool,
    redirectsLeft: Math.min(maxRedirects, 126),
    decompresses: flagOf(decompress) ?? true,
    // No other request may have a connection that the callback of this one has accepted.
    keepsAlive: flagOf(keepalive) ?? session.keepAlive !== false,
    hasOwnCheck: !!tls?.checkServerIdentity && options === ownTLS,
    timeout: isUnlimited
      ? 0
      : typeof timeout === "number" && timeout > 0
        ? Math.min(Math.ceil(timeout / 1e3), 2e6) * 1e3
        : 300e3,
  };
}
const isTextual = x => typeof x === "string" || (Array.isArray(x) && x.every(item => typeof item === "string"));
function send(args, session) {
  let plan;
  try {
    const call =
      args.length && !isWatched() && !require("./bodies").isMessageOfEngine(args[0]) && new Call(args[0], args[1]);
    const local = call && !isWeb(call.url) && require("./localfetch").localResponse(call);
    if (local) return Promise.resolve(local);
    if (call && isWeb(call.url) && !call.isAmbiguous) plan = planOf(call, session);
  } catch (error) {
    return Promise.reject(error);
  }
  if (plan) return require("./exchange").exchange(plan);
  return (session ? $prelude.engine("get", session, "fetch") : $prelude.original("fetch"))(...args);
}
const fetcher = (name, session) =>
  Object.defineProperty({ [name]: (...args) => send(args, session) }[name], "length", { __proto__: null, value: 1 });
const fetch = fetcher("fetch");
const { preconnect } = {
  preconnect(given) {
    const url = (typeof given === "string" || given instanceof URL) && !isWatched() && parseURL(given);
    const plan = isWeb(url) && url.port !== "0" && planOf(new Call(url.href));
    plan ? require("./exchange").preconnect(plan) : $inEngine("fetch.preconnect")(...arguments);
  },
};
fetch.preconnect = preconnect;

function copyOfItem(x) {
  const bytes = bytesIn(x);
  if (bytes) return Buffer.from(bytes);
  return Array.isArray(x) ? x.map(copyOfItem) : (require("./contexts").textOfItem(x) ?? x);
}
const OF_CONNECTION = [
  "requestCert",
  "rejectUnauthorized",
  "serverName",
  "servername",
  "checkServerIdentity",
  "ALPNProtocols",
];
/** A session has its blobs and its paths as they are when it is made. Undefined if the engine has to say what is wrong. */
function copyOfTLS(options) {
  const { NAMES, FILES, settingsOf, stampOf } = require("./contexts");
  const copy = {};
  for (const name of [...NAMES, ...OF_CONNECTION]) {
    const value = $optionOf(options, name);
    if (value !== undefined) copy[name] = FILES.includes(name) ? absolute(value) : copyOfItem(value);
  }
  const settings = settingsOf($optionsIn(copy), true);
  return settings && stampOf(settings) !== undefined ? copy : undefined;
}
function copyOfProxy(proxy) {
  const { url, headers, respectNoProxy } = proxy instanceof URL ? { __proto__: null, url: proxy } : $optionsIn(proxy);
  return { url: `${url}`, headers: headers && new (require("./headers").Headers)(headers), respectNoProxy };
}
let settingsIn;
const closeIdle = pool => [...pool.idle].forEach(link => link.close());
/** What is still under way then finds no room in it. */
const releaserOf = pool => () => ((pool.size = 0), closeIdle(pool));
const newRealSession = (C, target, options) => constructInEngine(C, target, [options], "Bun.FetchSession");
$provideLazily(
  "Bun.FetchSession",
  () =>
    class FetchSession {
      #settings;
      #fetch;
      #token;
      constructor(options = undefined) {
        const { tls, proxy, unix, keepAlive } = $optionsIn(options ?? {});
        const isUsual =
          isDictionary(options) &&
          (tls == null ||
            (Object.getPrototypeOf(tls) === Object.prototype &&
              typeof (tls.checkServerIdentity ?? Object) === "function")) &&
          (keepAlive === undefined || typeof keepAlive === "boolean") &&
          (unix == null || (typeof unix === "string" && unix && !proxy)) &&
          (proxy == null || proxiesFrom(proxy));
        const copy = isUsual && tls ? copyOfTLS(tls) : undefined;
        if (!isUsual || (tls && !copy)) return newRealSession(FetchSession, new.target, options);
        const kept = {
          tls: copy,
          proxy: $isObject(proxy) ? copyOfProxy(proxy) : proxy,
          unix: absolute(unix),
          keepAlive,
        };
        this.#settings = { ...kept, pool: { ...sharedPool, idle: [] } };
        this.#token = $prelude.whenUnused(releaserOf(this.#settings.pool));
        $prelude.crossesAs(this, () => newRealSession(FetchSession, FetchSession, kept));
      }
      close() {
        closeIdle(this.#settings.pool);
        if ($prelude.crossed(this)) $prelude.crossed(this).close();
      }
      get fetch() {
        return (this.#fetch ??= fetcher("bound fetch", this));
      }
      static {
        asInterface(this, (settingsIn = o => ($isObject(o) && #settings in o ? o.#settings : undefined)));
        hide(this.prototype, Symbol.dispose, this.prototype.close);
      }
    },
);
$provide("fetch", fetch);
$provideLazily("Bun.fetch", () => Object.assign(fetcher("fetch"), { preconnect }));
module.exports = { isWatched, tlsFrom, noProxyList };
