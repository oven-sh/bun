// Bun.RedisClient: its URL and its options as in js_valkey.rs, over redis-clients.js and redis-commands.js.
// A Bun.ModuleGraph closes the connections that belong to it, and only knows those of the engine.
// Spelled: ^(?=[^]*?([bB]un\d*"?\)*\??\.(RedisClient|redis)\b|(?:\.Bun;|"bun"\))(?<=(?<alias>\w+) ?= ?(?:globalThis\.Bun;|__module\("bun"\)))[^]*?\b\k<alias>\??\.(RedisClient|redis)\b|\} = (?<=\b(RedisClient|redis)\b.{4,200})(await [\w.]+\()?(globalThis\.)?Bun\b))(?![^]*?\b(ModuleGraph|__withoutClients)\b)
const { invalidArgument, tlsOf } = require("./databases");
const { codedError } = require("./errors");
const { Client } = require("./redis-clients");
const { integerIn, methods, textOf } = require("./redis-commands");
const { isDisabled } = require("./sockets");

const PIPELINES = !isDisabled("REDIS_AUTO_PIPELINING");
const MAX_WITHOUT_PROTOCOL = 2039;
const PROTOCOLS =
  "redis, valkey, rediss, valkeys, redis+tls, valkey+tls, redis+unix, valkey+unix, redis+tls+unix, valkey+tls+unix";
/** Options of TLS that make an object count as such. The engine is asked about the others. */
const USUAL_FOR_TLS = ["ca", "cert", "key", "caFile", "certFile", "serverName", "servername", "checkServerIdentity"];

/** The URL, and what an error says about it behind the address. */
function defaultURL() {
  const [redis, valkey] = [$sys.startupVariable("REDIS_URL"), $sys.startupVariable("VALKEY_URL")];
  if (redis || valkey) return [redis || valkey, ""];
  const reason = redis === "" ? "REDIS_URL is empty" : valkey === "" ? "VALKEY_URL is empty" : "REDIS_URL is not set";
  return ["valkey://localhost:6379", ` (${reason})`];
}
function parsed(text) {
  const isWhole = !text || text.includes("://");
  if (!isWhole && Buffer.byteLength(text) > MAX_WITHOUT_PROTOCOL) throw invalidArgument("URL is too long.");
  const url = URL.parse(isWhole ? text : "valkey://" + text);
  if (!url) throw invalidArgument("Invalid URL format");
  return url;
}
function credential(encoded, name) {
  if (!encoded.includes("%")) return encoded;
  const binary = encoded.replace(/%([\da-f]{2})/gi, (_, digits) => String.fromCharCode(parseInt(digits, 16)));
  const text = textOf(Buffer.from(binary, "latin1"));
  if (typeof text === "string") return text;
  throw codedError(
    URIError,
    "ERR_INVALID_URI",
    `The ${name} in the Redis URL does not decode to UTF-8. Encode it with encodeURIComponent().`,
  );
}
function databaseIn(url) {
  const digits = url.pathname.slice(1);
  // The engine has the words for it, and also takes a sign and separators.
  if (!/^\d{0,9}$/.test(digits)) new ($inEngine("Bun.RedisClient"))(url.href);
  return +digits.replaceAll("_", "");
}

function integerOption(options, name, usual) {
  const x = options[name];
  return x === undefined ? usual : Number.isNaN(x) ? 0 : integerIn(x, name, 2 ** 32 - 1);
}
/** True stands for the defaults at the time of each dial. */
function tlsOption(given) {
  if (given == null || typeof given === "boolean") return given;
  if (!$isObject(given)) throw invalidArgument("Expected tls to be a boolean or object for 'tls'.");
  const [tls, options] = [tlsOf(given, true), $optionsIn(given)];
  const isUsual =
    options.rejectUnauthorized != null ||
    USUAL_FOR_TLS.some(name => options[name] && (name === "ca" || !Array.isArray(options[name])));
  if (!tls?.context || !isUsual) new ($inEngine("Bun.RedisClient"))("redis://localhost", { tls: given });
  if (tls?.context) given = require("./contexts").snapshotOf(tls.context, options);
  return { ...tls, context: undefined, given: tls && given };
}
function settingsOf(address, given) {
  const { 0: text, 1: note } = address == null ? defaultURL() : [`${address}`, ""];
  const url = parsed(text);
  const protocol = /^(?:redis|valkey)(s(?=:)|\+tls)?(\+unix)?:$/.exec(url.protocol);
  if (!protocol) throw new Error(`Expected url protocol to be one of ${PROTOCOLS}`);
  const { 1: isSecure, 2: isUnix } = protocol;
  const [user, password] = [credential(url.username, "username"), credential(url.password, "password")];
  if (isUnix && !url.pathname)
    throw invalidArgument("Expected unix socket path after valkey+unix:// or valkey+tls+unix://");
  if (!isUnix && url.port === "0") throw invalidArgument("Port 0 is not valid for TCP connections");
  const options = $isObject(given) ? $optionsIn(given) : { __proto__: null };
  const idleTimeout = integerOption(options, "idleTimeout", 0);
  const connectionTimeout = integerOption(options, "connectionTimeout", 10000);
  const { autoReconnect = true } = options;
  const maxRetries = integerOption(options, "maxRetries", 20);
  const { enableOfflineQueue = true, enableAutoPipelining = PIPELINES } = options;
  return {
    host: isUnix ? "" : url.hostname,
    port: +url.port || 6379,
    path: isUnix ? url.pathname : "",
    note,
    user,
    password,
    idleTimeout,
    connectionTimeout,
    maxRetries,
    reconnects: !!autoReconnect,
    queuesOffline: !!enableOfflineQueue,
    pipelines: !!enableAutoPipelining,
    tls: tlsOption(options.tls) || !!isSecure,
    database: isUnix ? 0 : databaseIn(url),
  };
}

/** Its subclass adds a private field to any object. */
class Given {
  constructor(o) {
    return o;
  }
}
class Wrapper extends Given {
  #client;
  constructor(prototype, settings) {
    super(Object.create(prototype));
    this.#client = new Client(this, settings);
  }
  static clientOf(o) {
    if (typeof o === "object" && o !== null && #client in o) return o.#client;
  }
}
const { clientOf } = Wrapper;

function RedisClient(address = undefined, options) {
  if (!new.target)
    throw codedError(TypeError, "ERR_ILLEGAL_CONSTRUCTOR", "RedisClient constructor cannot be invoked without 'new'");
  const own = new.target.prototype;
  return new Wrapper($isObject(own) ? own : prototype, settingsOf(address, options));
}
const { prototype } = RedisClient;

function wrongReceiver(o) {
  const received = o === undefined ? "" : `, but received ${require("./wording").typeText(o)}`;
  throw codedError(TypeError, "ERR_INVALID_THIS", `Expected this to be instanceof RedisClient${received}`);
}
function describeMethod(method) {
  const { [method.name]: value } = {
    [method.name](...values) {
      return method.run(clientOf(this) ?? wrongReceiver(this), values);
    },
  };
  if (method.length) Object.defineProperty(value, "length", { value: method.length });
  return { value, writable: true, enumerable: true };
}
function describeAccessor(name, field, isWritable) {
  function clientFor(o, what) {
    const client = clientOf(o);
    if (!client) throw new TypeError(`The RedisClient.${name} ${what} can only be used on instances of RedisClient`);
    return client;
  }
  const model = {
    get [name]() {
      return clientFor(this, "getter")[field];
    },
    set [name](value) {
      const client = clientFor(this, "setter");
      ((client[field] = value), client.updateHold());
    },
  };
  const { get, set } = Object.getOwnPropertyDescriptor(model, name);
  return { get, set: isWritable ? set : undefined, enumerable: true };
}
const members = [
  ...methods().map(method => [method.name, describeMethod(method)]),
  ["bufferedAmount", describeAccessor("bufferedAmount", "bufferedAmount")],
  ["connected", describeAccessor("connected", "isConnected")],
  ...["onclose", "onconnect"].map(name => [name, describeAccessor(name, name, true)]),
];
delete prototype.constructor;
for (const { 0: name, 1: descriptor } of members.sort((a, b) => (a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1)))
  Object.defineProperty(prototype, name, descriptor);
Object.defineProperty(prototype, "constructor", { value: RedisClient, writable: true, configurable: true });
Object.defineProperty(prototype, Symbol.toStringTag, { value: "RedisClient", configurable: true });
Object.defineProperty(RedisClient, "prototype", { writable: false });

module.exports = { clientWith: settings => clientOf(new Wrapper(prototype, settings)) };

$provide("Bun.RedisClient", $standsFor(RedisClient, "Bun.RedisClient"));
$provideLazily("Bun.redis", () => new RedisClient());
