// fetch and Bun.FetchSession: which requests are static, and with what settings. exchange.js sends them.

const { constructInEngine, asInterface, hide, isDictionary } = require("./interfaces");

/** The engine has to have a request that one of these has a say in. */
const VARIABLES = [
  "BUN_CONFIG_HTTP_IDLE_TIMEOUT",
  "BUN_CONFIG_MAX_HTTP_REQUESTS",
  "BUN_CONFIG_VERBOSE_FETCH",
  "BUN_FEATURE_FLAG_DISABLE_ADDRCONFIG",
  "BUN_FEATURE_FLAG_DISABLE_IPV4",
  "BUN_FEATURE_FLAG_DISABLE_IPV6",
  "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT",
  "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT",
];
const CHANNELS =
  "request:create request:bodySent request:bodyChunkSent request:bodyChunkReceived request:headers request:trailers request:error client:sendHeaders";
let hasOptions;
function isWatched({ env } = process) {
  // Bun reads neither a replaced process.env nor Object.prototype.
  if (env !== $firstEnv || $prelude.isPolluted()) return true;
  if ((hasOptions ??= $hasEngineOptions()) || VARIABLES.some(name => env[name])) return true;
  const channels = $prelude.engineLeads() && $prelude.knownModule(["diagnostics", "channel"].join("_"));
  return channels && CHANNELS.split(" ").some(name => channels.hasSubscribers(`undici:${name}`));
}

// Each of these returns undefined for what it leaves to the engine.

const flagOf = x => (typeof x === "boolean" ? x : typeof x === "number" ? Math.abs(x) >= 1 : undefined);
const isWeb = url => url?.protocol === "http:" || url?.protocol === "https:";
function tlsFrom(options = {}) {
  const given = $optionsIn(options);
  const {
    rejectUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
    checkServerIdentity,
    ALPNProtocols,
  } = given;
  const servername = given.serverName ?? given.servername ?? "";
  if (
    typeof rejectUnauthorized !== "boolean" ||
    typeof servername !== "string" ||
    servername.includes("\0") ||
    (checkServerIdentity ?? ALPNProtocols) != null
  )
    return;
  const context = require("./sockets").contextFor(given);
  return context && { context, servername, rejectUnauthorized };
}
const variable = name =>
  [process.env[name] || process.env[name.toUpperCase()]].find(x => x && x !== '""' && x !== "''");
const NO_PROXIES = { __proto__: null };
function proxiesFrom(given) {
  if (given === false) return NO_PROXIES;
  const isOwn = given != null && given !== "";
  const { url, headers, respectNoProxy = true } = $isObject(given) && !(given instanceof URL) ? given : { url: given };
  const all = !isOwn && !/^socks\w*:\/\//i.test(variable("all_proxy")) ? variable("all_proxy") : undefined;
  const texts = isOwn ? [`${url}`, `${url}`] : [variable("http_proxy") ?? all, variable("https_proxy") ?? all];
  if (!isOwn && !texts[0] && !texts[1]) return NO_PROXIES;
  if (texts.some(text => text?.includes("\\"))) return;
  const [plain, secure] = texts.map(text => (text === undefined ? text : URL.parse(text)));
  const fields = require("./headers").fieldsFrom(headers ?? undefined);
  if (!fields || typeof respectNoProxy !== "boolean" || [plain, secure].some(x => x !== undefined && !isWeb(x))) return;
  return {
    isOwn,
    plain,
    secure,
    fields,
    exceptions: (respectNoProxy && (variable("no_proxy") ?? variable("NO_PROXY"))) || "",
  };
}
function compressionFrom(given = false) {
  if (given === false || given === null) return {};
  const { encoding, level } = $isObject(given) ? given : { encoding: given === true ? "gzip" : given };
  const [least, usual, most] =
    encoding === "zstd" ? [1, 3, 22] : encoding === "gzip" || encoding === "deflate" ? [0, 6, 9] : [];
  if (usual && (level == null || (Number.isInteger(level) && level >= least && level <= most)))
    return { encoding, level: level ?? usual };
}

/** Bun also looks for these among the properties of a request. */
const OPTION =
  /^(url|method|headers|body|redirect|signal|(de)?compress|maxRedirects|session|tls|protocol|timeout|keepalive|verbose|unix|proxy)$/;
const hasOwnOption = input => $isObject(input) && Object.getOwnPropertyNames(input).some(key => OPTION.test(key));

const sharedPool = { idle: [], lifetime: 300e3, size: 64 };
function planOf(input, init, bound) {
  if (!isDictionary(init) || isWatched()) return;
  const {
    decompress,
    compress,
    maxRedirects = 126,
    session: named,
    tls: ownTLS,
    protocol,
    timeout,
    keepalive,
    verbose,
  } = init ?? {};
  const session = (bound ?? named) == null ? { pool: sharedPool } : settingsIn?.(bound ?? named);
  if (!session || verbose || protocol !== undefined || !(Number.isInteger(maxRedirects) && maxRedirects >= 0)) return;
  if (Array.isArray(ownTLS) || hasOwnOption(input)) return;
  let { unix, proxy } = init ?? {};
  if (!unix && !proxy) [unix, proxy] = [session.unix, proxy === false ? proxy : session.proxy];
  if (typeof unix === "string" && /^[^/\0]/.test(unix)) unix = process.cwd() + "/" + unix;
  if (unix && (proxy || typeof unix !== "string" || unix.length > 100 || unix.includes("\0", 1))) return;
  const [proxies, compression] = [proxiesFrom(proxy), compressionFrom(compress)];
  const parts = proxies && compression && require("./bodies").requestParts(input, init);
  if (!parts || !isWeb(parts.url) || parts.fields.map.has("upgrade")) return;
  const { method, body, fields, url } = parts;
  const streams = !!body.stream && body.content === undefined;
  if ((streams || body.content?.length) && (method === "GET" || method === "HEAD")) return;
  if (streams && (fields.map.has("content-length") || fields.map.has("transfer-encoding"))) return;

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
  let tls = !isLazy && tlsFrom(options);
  if (!isLazy && !tls) return;
  const isUnlimited = typeof timeout === "number" ? !Number.isFinite(timeout) || !(timeout | 0) : timeout === false;
  return Object.assign(parts, {
    streams,
    proxies,
    compression,
    unix: unix || undefined,
    tls: () => (tls ||= tlsFrom(kept)),
    pool: session.pool,
    redirectsLeft: Math.min(maxRedirects, 126),
    decompresses: flagOf(decompress) ?? true,
    keepsAlive: flagOf(keepalive) ?? session.keepAlive !== false,
    timeout: isUnlimited
      ? 0
      : typeof timeout === "number" && timeout > 0
        ? Math.min(Math.ceil(timeout / 1e3), 2e6) * 1e3
        : 300e3,
  });
}
const isTextual = x => typeof x === "string" || (Array.isArray(x) && x.every(item => typeof item === "string"));
function send(args, session) {
  let plan;
  try {
    plan = planOf(args[0], args[1], session);
  } catch (error) {
    return Promise.reject(error);
  }
  if (plan) return require("./exchange").exchange(plan);
  return (session ? $prelude.engine("get", session, "fetch") : $prelude.original("fetch"))(...args);
}
const fetcher = (name, session) =>
  Object.defineProperty({ [name]: (...args) => send(args, session) }[name], "length", { value: 1 });
const fetch = fetcher("fetch");
fetch.preconnect = (...args) => $inEngine("fetch.preconnect")(...args);

const copyOf = o =>
  Object.fromEntries(Reflect.ownKeys(o).map(key => [key, Array.isArray(o[key]) ? [...o[key]] : o[key]]));
let settingsIn;
const newRealSession = (C, target, options) => constructInEngine(C, target, [options], "Bun.FetchSession");
$provideLazily(
  "Bun.FetchSession",
  () =>
    class FetchSession {
      #settings;
      #fetch;
      constructor(options = undefined) {
        const { tls, proxy, unix, keepAlive } = $optionsIn(options ?? {});
        const isUsual =
          isDictionary(options) &&
          (tls == null || Object.getPrototypeOf(tls) === Object.prototype) &&
          (keepAlive === undefined || typeof keepAlive === "boolean") &&
          (unix == null || (typeof unix === "string" && unix && !proxy)) &&
          (proxy == null || proxiesFrom(proxy));
        if (!isUsual) return newRealSession(FetchSession, new.target, options);
        const kept = { tls: tls ? copyOf(tls) : undefined, proxy, unix, keepAlive };
        this.#settings = { ...kept, pool: { ...sharedPool, idle: [] } };
        $prelude.crossesAs(this, () => newRealSession(FetchSession, FetchSession, kept));
      }
      close() {
        for (const link of [...this.#settings.pool.idle]) link.close();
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
$provide("Bun.fetch", fetch);
module.exports = { isWatched, tlsFrom };
