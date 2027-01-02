// The queries of node:dns, and Bun.dns. It follows dns.rs and answer_jsc.rs, and has the same client through static_dns.rs.
// Spelled: \bdns\b

const { READABLE, Watch, inThread } = require("./loop");

/** The operations of static_dns.rs, and why it declines one. */
const [REPORT, SERVERS, SET_SERVERS, SET_LOCAL_ADDRESS, QUERY, REVERSE, LOOKUP, NAME_INFO] = [0, 1, 2, 3, 4, 5, 6, 7];
const [FAIL_AS_GETADDRINFO, POLL, TIME_OUT, CANCEL, HAS_REQUESTS] = [8, 9, 10, 11, 12];
const [INVALID, FOR_SYSTEM, FOR_SYSTEM_AS_LOCAL] = [1, 2, 3];
const [EINVAL, DNS_ENOTFOUND] = [-22, 4];

// prettier-ignore
const TYPES = { A: 1, Any: 255, Aaaa: 28, Caa: 257, Cname: 5, Mx: 15, Naptr: 35, Ns: 2, Ptr: 12, Srv: 33, Soa: 6, Tlsa: 52, Txt: 16 };
const FIELDS = {
  __proto__: null,
  A: ["address", "ttl"],
  AAAA: ["address", "ttl"],
  CAA: ["critical"],
  MX: ["exchange", "priority"],
  NAPTR: ["flags", "service", "regexp", "replacement", "order", "preference"],
  SOA: ["nsname", "hostmaster", "serial", "refresh", "retry", "expire", "minttl"],
  SRV: ["name", "port", "priority", "weight"],
  TLSA: ["certUsage", "selector", "match", "data"],
};

/** Strings come with a character for each byte. */
function decoded(x) {
  if (typeof x === "string") return Buffer.from(x, "latin1").toString();
  return typeof x === "object" ? new Uint8Array(x).buffer : x;
}
function recordOf([type, ...values], isAny, isForNode, ttl) {
  const octets = text => (isForNode ? text : decoded(text));
  if (type === "TXT") return isAny ? { entries: values.map(octets), type } : values.map(octets);
  if (!FIELDS[type]) return isAny ? { value: decoded(values[0]), type } : decoded(values[0]);
  if (type[0] === "A" && isForNode && !ttl && !isAny) return values[0];
  const entries = FIELDS[type].map((name, n) => [name, decoded(values[n])]);
  if (isAny || (isForNode && ["MX", "SRV", "CAA"].includes(type))) entries.push(["type", type]);
  else if (isForNode && ["NAPTR", "SOA"].includes(type)) entries.push(["type", undefined]);
  if (type === "CAA" && !(isAny && values[1] === "type")) entries.push([decoded(values[1]), octets(values[2])]);
  return Object.fromEntries(entries);
}
function recordsOf(list, asked, isForNode, ttl) {
  const records = list.map(record => recordOf(record, asked === "Any", isForNode, ttl));
  return asked === "Soa" ? records[0] : records;
}

const releaser = id => () => $sys.dnsFree(id);

class Client {
  #options;
  #id = 0;
  #token;
  #watch;
  #timer;
  #waiting = new Map();
  #lastRequest = 0;

  constructor(...options) {
    this.#options = options;
  }
  #call(operation, request, number, text) {
    if (!this.#id) this.#token = $prelude.whenUnused(releaser((this.#id = $sys.dnsOpen(...this.#options))));
    return $sys.dnsRun(this.#id, operation, request, number, text);
  }
  /**
   * Unless that is declined, the callback later gets 0 and a list, or the number of an error and a list of its code.
   * One that only settles a promise need not wait for a turn of its own.
   */
  run(operation, number, text, callback, onlySettles) {
    const request = callback && (this.#lastRequest = (this.#lastRequest + 1) >>> 0);
    const result = this.#call(operation, request, number, text);
    const outer = $sys.context();
    if (callback && !result) this.#waiting.set(request, { callback, context: outer, onlySettles });

    const [set, isInUse, delay, ...answers] = this.#call(REPORT);
    const settled = [];
    for (let n = 0; n < answers.length; n += 2) {
      const [{ callback, context, onlySettles }, [error, ...list]] = [this.#waiting.get(answers[n]), answers[n + 1]];
      (this.#waiting.delete(answers[n]), $sys.setContext(context));
      if (onlySettles && (!request || (answers[n] === request && !error))) settled.push([callback, error, list]);
      else $prelude.soon(() => callback(error, list));
      // It takes a turn all the same.
      if (onlySettles && answers[n] === request) $prelude.soon(() => {});
    }
    ($sys.setContext(undefined), this.#timer?.close());
    this.#timer = delay < 0 ? undefined : $prelude.setTimeout(() => this.run(TIME_OUT), Math.ceil(delay));
    if (isInUse) (this.#watch ??= new Watch(set, () => this.run(POLL))).want(READABLE);
    else if (set >= 0) ((this.#watch = void this.#watch?.want(0)), $sys.closeDescriptor(set));
    $sys.setContext(outer);
    for (const [callback, error, list] of settled) callback(error, list);
    return result;
  }
  getServers() {
    return (this.#call(SERVERS) || []).map(([ip, port]) =>
      port === 53 ? ip : ip.includes(":") ? `[${ip}]:${port}` : `${ip}:${port}`,
    );
  }
  setServers(servers) {
    const isPlain = server =>
      Array.isArray(server) && familyOf(server[1]) === server[0] && server[0] && isPort(server[2]);
    // The engine either throws, or has converted them.
    if (!Array.isArray(servers) || ![...servers].every(isPlain)) servers = serversByEngine(servers);
    this.run(
      SET_SERVERS,
      0,
      servers.map(([, ip, port]) => port.toString(16).padStart(4, "0") + ip.split("%")[0]).join("\n"),
    );
    if (this === shared) $prelude.callLater("node:dns", "setServers", this.getServers());
  }
}
const shared = new Client(-1, 4, 0);
/** The engine's code may have given its resolver other servers. */
function mayBeChanged() {
  if (!$prelude.engineLeads()) return false;
  if ($optional("./external")) return true;
  const theirs = $prelude.engine("nameServers");
  return theirs !== undefined && theirs !== shared.getServers().join();
}
const familyOf = ip => (typeof ip === "string" ? $sys.dnsFamily(ip) : 0);
const isPort = port => Number.isInteger(port) && port >= 0 && port <= 65535;
function serversByEngine(given) {
  const channel = new ($engineNative("dns_internals.bind.ts:ChannelWrap"))(-1, 4, 0);
  return (channel.setServers(given), [...channel.getServers()]).map(text => {
    const [, ip = text, port = 53] = /^\[(.*)\]:(\d+)$/.exec(text) ?? /^([\d.]+):(\d+)$/.exec(text) ?? [];
    return [0, ip, +port];
  });
}

// node:dns

const invalidValue = message => require("./errors").codedError(TypeError, "ERR_INVALID_ARG_VALUE", message);

class ChannelWrap {
  #client;
  #options;
  #servers;
  #localAddresses;
  /** For the queries of a Bun.ModuleGraph, which end with it. */
  #ofEngine;
  constructor(...options) {
    [this.#options, this.#client] = [options, options[0] === shared ? shared : new Client(...options)];
  }
  #forEngine() {
    if (this.#client === shared) return (this.#ofEngine ??= $engineNative("dns_internals.bind.ts:globalChannel")());
    const channel = (this.#ofEngine ??= new ($engineNative("dns_internals.bind.ts:ChannelWrap"))(...this.#options));
    if (this.#servers) channel.setServers(this.#servers);
    if (this.#localAddresses) channel.setLocalAddress(...this.#localAddresses);
    return channel;
  }
  get #isLeft() {
    return this.#client === shared && mayBeChanged();
  }
  #ask(method, request, operation, type, name, convert) {
    if ($isInModuleGraph() || this.#isLeft) return this.#forEngine()[method](request, name);
    if (!$isObject(request)) throw $ERR_INVALID_ARG_TYPE("req", "object", request);
    const { oncomplete } = request;
    const finish = (error, list) =>
      oncomplete.call(request, error && list[0], error ? undefined : convert(list), undefined);
    return this.#client.run(operation, type, name, finish) && EINVAL;
  }
  getHostByAddr(request, ip) {
    return this.#ask("getHostByAddr", request, REVERSE, 0, ip, list => list.map(decoded));
  }
  static {
    for (const [asked, type] of Object.entries(TYPES))
      this.prototype["query" + asked] = function (request, name) {
        const ttl = request?.ttl;
        return this.#ask("query" + asked, request, QUERY, type, name, list => recordsOf(list, asked, true, ttl));
      };
  }
  getServers() {
    return this.#isLeft ? [...this.#forEngine().getServers()] : this.#client.getServers();
  }
  setServers(servers) {
    if (this.#client !== shared && this.#client.run(HAS_REQUESTS)) return false;
    return (this.#client.setServers(servers), (this.#servers = servers), true);
  }
  setLocalAddress(first, second) {
    const family = familyOf(first);
    if (!family) throw invalidValue("Invalid IP address.");
    this.#client.run(SET_LOCAL_ADDRESS, 0, first);
    second ??= family === 4 ? "::" : "0.0.0.0";
    if (familyOf(second) === family) throw invalidValue(`Cannot specify two IPv${family} addresses.`);
    if (this.#client.run(SET_LOCAL_ADDRESS, 0, second)) throw invalidValue("Invalid IP address.");
    this.#localAddresses = [first, second];
  }
  cancel() {
    (this.#client.run(CANCEL), this.#ofEngine?.cancel());
  }
}
const globalChannel = () => new ChannelWrap(shared);

function getnameinfo(request, ip, port) {
  if ($isInModuleGraph()) return $engineNative("dns_internals.bind.ts:getnameinfo")(request, ip, port);
  if (!familyOf(ip)) return EINVAL;
  const finish = found =>
    typeof found !== "number" ? request.oncomplete(0, ...found.map(decoded)) : request.oncomplete(found);
  return (inThread(finish, $sys.lookUpName, ip, port), 0);
}

// Bun.dns. Each of these returns undefined to leave its arguments to the engine.

function exception(errno, code, syscall, hostname) {
  const error = new Error(`${syscall} ${code}${hostname === undefined ? "" : ` ${hostname}`}`);
  Object.assign(error, { code: "DNS_" + code, syscall }, hostname && { hostname }, { errno });
  // A store would fail if Error.prototype is frozen.
  Object.defineProperty(error, "name", {
    __proto__: null,
    value: "DNSException",
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return Object.defineProperty(error, "stack", {
    __proto__: null,
    value: "DNSException: " + error.message,
    writable: true,
    configurable: true,
  });
}
function promised(syscall, operation, number, name, convert) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const finish = (error, list) => (error ? reject(exception(error, list[0], syscall, name)) : resolve(convert(list)));
  if (!shared.run(operation, number, name, finish, true)) return promise;
}
function query(asked, name) {
  if (typeof name !== "string" || !name || name.includes("..") || !asked || $isInModuleGraph()) return;
  return promised("query" + asked, QUERY, TYPES[asked], name, list => recordsOf(list, asked, false));
}
function resolve(name, type = "A") {
  const isMeant = asked => type === asked.toUpperCase() || type === asked.toLowerCase();
  return query(Object.keys(TYPES).find(isMeant), name);
}
function reverse(ip) {
  if (familyOf(ip)) return promised("getHostByAddr", REVERSE, 0, ip, list => list.map(decoded));
}
function lookupService(ip, port) {
  if (typeof ip !== "string" || !isPort(port) || $isInModuleGraph()) return;
  return promised("getnameinfo", NAME_INFO, port, ip, ([host, service]) => [decoded(host), decoded(service)]);
}

const FLAGS = { ADDRCONFIG: 32, ALL: 16, V4MAPPED: 8 };
// prettier-ignore
const FAMILIES = new Map([[0, 0], ["any", 0], [4, 4], ["IPv4", 4], ["ipv4", 4], [6, 6], ["IPv6", 6], ["ipv6", 6]]);
function lookup(name, given = {}) {
  if (typeof name !== "string" || !$isObject(given) || $isInModuleGraph()) return;
  if (!familyOf(name) && !/^(?=.{1,253}$)[\w-]{1,63}(\.[\w-]{1,63})*\.?$/.test(name)) return;
  const options = $optionsIn(given);
  const [family, flags, backend] = [FAMILIES.get(options.family ?? 0), options.flags ?? 0, options.backend ?? "c-ares"];
  const hasOthers = (options.port ?? options.socketType ?? options.socktype ?? options.protocol) !== undefined;
  if (family === undefined || hasOthers || name.includes("%")) return;
  if (typeof flags !== "number" || flags !== (flags & (FLAGS.ADDRCONFIG | FLAGS.ALL | FLAGS.V4MAPPED))) return;
  if (!["c-ares", "system", "libc", "getaddrinfo"].includes(backend)) return;
  if (backend === "c-ares" && mayBeChanged()) return;

  const { promise, resolve, reject } = Promise.withResolvers();
  let declined = 0;
  function finish(error, list) {
    if (!error) return resolve(list.map(([address, ttl]) => ({ address, family: address.includes(":") ? 6 : 4, ttl })));
    const isMissing = !declined && (list[0] === "ENODATA" || list[0] === "EBADNAME");
    reject(exception(isMissing ? DNS_ENOTFOUND : error, isMissing ? "ENOTFOUND" : list[0], "getaddrinfo"));
  }
  function afterSystem(found) {
    const list = typeof found !== "number" && found.map(address => [address, 0]);
    list ? finish(0, list) : shared.run(FAIL_AS_GETADDRINFO, found, "", finish);
  }
  declined = backend === "c-ares" ? shared.run(LOOKUP, family, name, finish, true) : FOR_SYSTEM;
  if (declined === INVALID) return;
  const asked = declined === FOR_SYSTEM_AS_LOCAL ? "localhost" : name;
  if (declined) require("./addresses").askSystem(afterSystem, asked, family, flags, true);
  return promise;
}

const DONE = Symbol();
$provideLazily("Bun.dns", () => {
  const members = { lookup, resolve };
  for (const asked of ["Srv", "Tlsa", "Txt", "Soa", "Naptr", "Mx", "Caa", "Ns", "Ptr", "Cname", "Any"])
    members["resolve" + asked] = name => query(asked, name);
  Object.assign(members, {
    getServers: () => shared.getServers(),
    setServers: servers => (shared.setServers(servers), DONE),
    reverse,
    lookupService,
    // Only the connections of the engine have the cache that this fills.
    prefetch: (name, port = 443) =>
      typeof name === "string" && isPort(port) && !$prelude.engineHasStarted() ? DONE : undefined,
    getCacheStats() {},
  });
  const dns = {};
  for (const [name, f] of Object.entries(members)) {
    const value = (...args) => {
      const result =
        (f !== lookup && mayBeChanged() ? undefined : f(...args)) ?? $leaveToEngine("Bun.dns." + name, ...args);
      return result === DONE ? undefined : result;
    };
    const length = name === "getCacheStats" ? 0 : name === "prefetch" ? 1 : 2;
    dns[name] = Object.defineProperties(value, { length: { value: length }, name: { value: name } });
  }
  for (const name of Object.keys(Object.assign(dns, FLAGS))) Object.defineProperty(dns, name, { configurable: false });
  return dns;
});

module.exports = { ChannelWrap, globalChannel, getnameinfo };
