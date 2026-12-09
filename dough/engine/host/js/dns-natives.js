"use strict";
// What node:dns finds in native code in Bun, and Bun.dns
const errors = require("internal/errors");
const general = require("internal/net-natives");
const net = binding.net();
const natives = Object.create(general.$natives);
module.exports = Object.create(general, { $natives: { __proto__: null, value: natives } });

const TYPES = { __proto__: null, A: 1, AAAA: 28, ANY: 255, CAA: 257, CNAME: 5, MX: 15, NAPTR: 35, NS: 2, PTR: 12, SOA: 6, SRV: 33, TLSA: 52, TXT: 16 };
const IN_ANY = "CNAME A AAAA MX NS TXT SRV PTR NAPTR SOA TLSA CAA".split(" ");
const CODES = { __proto__: null, 1: "ENODATA", 2: "EFORMERR", 3: "ESERVFAIL", 4: "ENOTFOUND", 5: "ENOTIMP", 6: "EREFUSED", 8: "EBADNAME", 10: "EBADRESP" };
Object.assign(CODES, { 9: "EBADFAMILY", 15: "ENOMEM", 17: "EBADSTR", 18: "EBADFLAGS", 25: "ESERVICE" });
/** By what `getaddrinfo` returns */
const OF_STATUS = { [-1]: 18, [-2]: 4, [-3]: -3001, [-4]: 10, [-5]: 4, [-6]: 9, [-7]: 11, [-8]: 25, [-9]: 9, [-10]: 15, [-11]: 3, [-105]: 17 };
Object.assign(CODES, { 11: "ECONNREFUSED", 12: "ETIMEOUT", 24: "ECANCELLED", 26: "ENOSERVER", [-3001]: "EAI_AGAIN" });
const [NO_DATA, FORMAT_ERROR, NOT_FOUND, NOT_IMPLEMENTED, BAD_NAME, BAD_FAMILY, BAD_RESPONSE, CANCELLED] = [1, 2, 4, 5, 8, 9, 10, 24];
const [INVALID, AGAIN, NO_NAME] = [-22, -3001, -3008];
const capitalized = type => type[0] + type.slice(1).toLowerCase();
const utf8 = text => (/[\x80-\xff]/.test(text) ? Buffer.from(text, "latin1").toString() : text);
const addressIn = text => (text.includes("\0") ? undefined : general.$natives.canonicalizeIP(text));
const isHidden = name => /\.onion\.?$/.test(name);
const isForMulticast = name => /\.local\.?$/i.test(name);

const HOST = /^\w[\w.-]*$/;

/** Undefined if it cannot be */
function inAscii(name) {
  if (!/[^\0-\x7f]/.test(name)) return name.toLowerCase();
  return (Buffer.byteLength(name) <= 1024 && require("internal/whatwg-url").idnaToASCII(name)) || undefined;
}

function shaped(type, [, ttl, n, t], isAny, isForNode) {
  const octets = isForNode ? text => text : utf8;
  switch (type) {
    case "A":
    case "AAAA":
      return { address: t[0], ttl };
    case "MX":
      return { exchange: t[0], priority: n[0] };
    case "TXT":
      return isAny ? { entries: t.map(octets) } : t.map(octets);
    case "SRV":
      return { name: t[0], port: n[2], priority: n[0], weight: n[1] };
    case "NAPTR":
      return { flags: utf8(t[0]), service: utf8(t[1]), regexp: utf8(t[2]), replacement: t[3], order: n[0], preference: n[1] };
    case "SOA":
      return { nsname: t[0], hostmaster: t[1], serial: n[0], refresh: n[1], retry: n[2], expire: n[3], minttl: n[4] };
    case "TLSA":
      return { certUsage: n[0], selector: n[1], match: n[2], data: Uint8Array.from(t[0], c => c.charCodeAt(0)).buffer };
    case "CAA":
      return { critical: n[0] };
    default:
      return isAny ? { value: t[0] } : t[0];
  }
}

/** The number of a failure, or what the script gets */
function records(asked, entries, isForNode, withTtl) {
  if (typeof entries === "number") return entries;
  if (asked === "A" || asked === "AAAA") return entries.map(e => (isForNode && !withTtl ? e[3][0] : shaped(asked, e)));
  const isAny = asked === "ANY";
  const of = type => {
    const all = entries.filter(e => e[0] === TYPES[type]).slice(0, type === "SOA" ? 1 : undefined);
    return all.map(e => {
      const made = shaped(type, e, isAny, isForNode);
      if (isAny || (isForNode && /MX|SRV|CAA/.test(type))) made.type = type;
      else if (isForNode && /NAPTR|SOA/.test(type)) made.type = undefined;
      if (type !== "CAA" || (isAny && e[3][0] === "type")) return made;
      const value = isForNode ? e[3][1] : utf8(e[3][1]);
      return Object.defineProperty(made, utf8(e[3][0]), { __proto__: null, value, enumerable: true, writable: true, configurable: true });
    });
  };
  if (isAny) return IN_ANY.flatMap(of);
  const found = of(asked);
  if (found.length === 0 && /^(NS|PTR|CNAME|SOA)$/.test(asked)) return asked === "SOA" ? BAD_RESPONSE : NO_DATA;
  return asked === "SOA" ? found[0] : found;
}

class Channel {
  /** What has been asked in this turn of the loop, and who waits for it */
  #asked = new Map();
  #turn = -1;

  constructor(resolver) {
    this.resolver = resolver;
  }

  forget() {
    this.#asked = new Map();
  }

  /** `tell` has the context of the caller, but for promises, which are settled first. */
  ask(key, send, tell, isPromise) {
    if (this.#turn !== (this.#turn = net.occasion())) this.forget();
    const asked = this.#asked;
    const waiting = { tell, isPromise, context: binding.asyncContext() };
    if (asked.has(key)) return void asked.get(key).push(waiting);
    const all = [waiting];
    const tellAll = answer => {
      if (asked.get(key) === all) asked.delete(key);
      if (all.length === 1 && isPromise) return tell(answer);
      if (all.length === 1) return binding.setAsyncContext(waiting.context), tell(answer);
      for (const each of all) if (each.isPromise) each.tell(answer);
      for (const each of all.filter(one => !one.isPromise)) {
        binding.setAsyncContext(each.context);
        net.soon(each.tell, answer);
      }
    };
    const early = send(tellAll);
    if (early === undefined) return void asked.set(key, all);
    net.takeTurn();
    if (this === ofSystem && early !== BAD_NAME) return asked.set(key, all), net.inTurn(tellAll, early);
    if (isPromise && typeof early !== "number") tell(early);
    else net.soon(tell, early);
  }

  query(type, name, tell, isPromise) {
    const ascii = inAscii(name);
    const key = ascii === undefined ? name : ascii.replace(/([^.\\])\.$/, "$1");
    this.ask(type + " " + key, later => (ascii === undefined ? BAD_NAME : this.resolver.ask(later, ascii, TYPES[type])), tell, isPromise);
  }

  reverse(address, otherNames, tell, isPromise) {
    const send = later => (address === undefined ? NOT_IMPLEMENTED : this.resolver.reverse(later, address, otherNames));
    const isHushed = answer => typeof answer === "number" && answer !== CANCELLED && address !== undefined && this !== ofSystem;
    this.ask("? " + otherNames + address, send, answer => tell(isHushed(answer) ? NOT_FOUND : answer), isPromise);
  }

  lookUp(name, family, hints, tell, isPromise) {
    const send = later => (net.isWellFormed(name) ? this.resolver.lookUp(later, name, family, hints) : BAD_NAME);
    this.ask(family + " " + hints + " " + name, send, tell, isPromise);
  }

  /** Of what has been preloaded. The answer has the status, the error and the addresses. */
  askLibrary(name, port, flags, family, type, protocol, tell, isPromise) {
    const all = [name, port, flags, { __proto__: null, 4: 2, 6: 10 }[family] ?? 0, type, protocol];
    this.ask("! " + all, later => (net.isWellFormed(name) ? net.askForAddresses(later, ...all) : BAD_NAME), tell, isPromise);
  }

  getServers() {
    return this.resolver.servers;
  }

  setServers(servers) {
    if (!Array.isArray(servers)) throw coded(TypeError, "ERR_INVALID_ARG_TYPE", "Expected servers to be a array for 'setServers'.");
    const all = [];
    for (const triple of servers) {
      if (!Array.isArray(triple)) throw coded(TypeError, "ERR_INVALID_ARG_TYPE", "Expected triple to be a array for 'setServers'.");
      const family = triple[0] | 0,
        port = portNumber(+triple[2] || 0),
        address = addressIn(`${triple[1]}`);
      if (family !== 4 && family !== 6) throw coded(TypeError, "ERR_INVALID_ARG_TYPE", "Invalid address family");
      if (address?.includes(":") !== (family === 6)) throw coded(TypeError, "ERR_INVALID_IP_ADDRESS", `Invalid IP address: "${triple[1]}"`);
      all.push(address, port);
    }
    this.forget();
    this.resolver.setServers(...all);
  }
}

const coded = (Kind, code, message) => binding.coded(new Kind(message), code);

function portNumber(n) {
  if (n !== n) throw coded(RangeError, "ERR_SOCKET_BAD_PORT", "Invalid port number");
  if (n > -1 && n < 65536) return Math.trunc(n);
  throw coded(RangeError, "ERR_SOCKET_BAD_PORT", `Port number out of range: ${Math.abs(n) < 2 ** 63 ? Math.trunc(n) : n < 0 ? -(2n ** 63n) : 2n ** 63n - 1n}`);
}

let ofAll, ofSystem, wrapOfAll;
const shared = () => (ofAll ??= new Channel(new net.Resolver()));
const system = () => (ofSystem ??= new Channel(net.systemResolver()));

// -- node:dns --

function expectQuestion(request, name) {
  if (Object(request) !== request) throw errors.ERR_INVALID_ARG_TYPE("req", "of type object", request);
  errors.expectString(name, "name");
}

function completing(request, type) {
  const { oncomplete, ttl } = request;
  return answer => {
    const found = records(type, answer, true, ttl);
    if (typeof found === "number") oncomplete.call(request, CODES[found]);
    else oncomplete.call(request, 0, found);
  };
}

class ChannelWrap {
  #channel;

  constructor(timeout, tries, maxTimeout) {
    this.#channel =
      timeout instanceof Channel ? timeout : new Channel(new net.Resolver(timeout, Math.max(tries, 1), Math.min(maxTimeout, 2147483647)));
  }

  getHostByAddr(request, name) {
    expectQuestion(request, name);
    const address = addressIn(inAscii(name) ?? "");
    if (address === undefined) return INVALID;
    this.#channel.reverse(address, true, completing(request, "PTR"), false);
    return 0;
  }

  getServers() {
    return this.#channel.getServers();
  }

  setServers(servers) {
    if (this.#channel !== ofAll && this.#channel.resolver.isBusy) return false;
    this.#channel.setServers(servers);
    return true;
  }

  setLocalAddress(first, second) {
    const all = (second === undefined ? [first] : [first, second]).map(v => addressIn(`${v}`));
    if (all.includes(undefined)) throw coded(TypeError, "ERR_INVALID_ARG_VALUE", "Invalid IP address.");
    const [six, four] = [true, false].map(is6 => all.filter(address => address.includes(":") === is6));
    if (all.length > 1 && six.length !== 1)
      throw coded(TypeError, "ERR_INVALID_ARG_VALUE", `Cannot specify two IPv${six.length ? 6 : 4} addresses.`);
    this.#channel.resolver.setOrigin(four.at(0) ?? "", six.at(0) ?? "");
  }

  cancel() {
    this.#channel.forget();
    this.#channel.resolver.cancel();
  }

  static {
    for (const type of Object.keys(TYPES)) {
      this.prototype["query" + capitalized(type)] = function (request, name) {
        expectQuestion(request, name);
        this.#channel.query(type, name, completing(request, type), false);
        return 0;
      };
    }
  }
}

const statusOf = failure => ([NO_DATA, FORMAT_ERROR, NOT_FOUND, BAD_NAME, BAD_FAMILY].includes(failure) ? NO_NAME : AGAIN);

Object.assign(natives, {
  ChannelWrap,
  preferAsyncStack: net.preferAsyncStack,
  globalChannel: () => (wrapOfAll ??= new ChannelWrap(shared())),
  getRuntimeDefaultResultOrderOption() {
    const given = (binding.isMainThread ? binding.execArgv : []).join("=").match(/--dns-result-order=(\w+)/)?.[1];
    return { __proto__: null, ipv4first: given, 4: "ipv4first", ipv6first: given, 6: "ipv6first" }[given] ?? "verbatim";
  },
  setConnectResultOrder(order) {
    if (Bun.isMainThread) net.tryFirst(order);
  },
  getaddrinfo(request, hostname, family, hints, order) {
    const name = isForMulticast(hostname) ? hostname : inAscii(hostname);
    if (!name || name.length > 255) return INVALID;
    const { oncomplete } = request;
    if (net.isPreloaded("getaddrinfo")) {
      const rank = address => (address.includes(":") === (order === 1) ? 1 : 0);
      const pass = answer => {
        if (typeof answer === "number" || answer[2].length === 0) return oncomplete.call(request, (answer[1] ?? NO_NAME) || -3007);
        oncomplete.call(request, 0, order === 1 || order === 2 ? answer[2].toSorted((a, b) => rank(a) - rank(b)) : [...answer[2]]);
      };
      return system().askLibrary(name, 0, hints, family, 1, 0, pass, false), 0;
    }
    const tell = answer => {
      if (typeof answer === "number") return oncomplete.call(request, statusOf(answer));
      const all = answer.map(e => e[3][0]);
      const of = is6 => all.filter(address => address.includes(":") === is6);
      oncomplete.call(request, 0, order === 1 ? [...of(false), ...of(true)] : order === 2 ? [...of(true), ...of(false)] : all);
    };
    if (hints & 4 && addressIn(name) === undefined) net.soon(tell, NOT_FOUND);
    else system().lookUp(name, family, hints, tell, false);
    return 0;
  },
  getnameinfo(request, ip, port) {
    const address = addressIn(ip)?.replace(/^::ffff:(?=.*\.)/, "");
    if (address === undefined) return INVALID;
    const { oncomplete } = request;
    if (net.isPreloaded("getnameinfo")) {
      const pass = ([, error, [found, service]]) => {
        const host = error === 0 && (/[^\0-\x7f]/.test(found) ? inAscii(utf8(found)) : found);
        if (HOST.test(host || "")) oncomplete.call(request, 0, host, utf8(service));
        else oncomplete.call(request, error || NO_NAME);
      };
      return net.askForName(pass, address + (address.includes(":") ? ip.replace(/^[^%]*/, "") : ""), port), 0;
    }
    system().reverse(address, false, answer => {
      const names = records("PTR", answer);
      if (typeof names === "number" || !HOST.test(names[0])) oncomplete.call(request, typeof names === "number" ? statusOf(names) : NO_NAME);
      else oncomplete.call(request, 0, names[0], net.serviceAt(port) || `${port}`);
    });
    return 0;
  },
});

// -- Bun.dns --

function promised(syscall, hostname, ask, result) {
  const { promise, resolve, reject } = Promise.withResolvers();
  ask(answer => {
    const found = result(answer);
    if (typeof found !== "number") return resolve(found);
    const e = new Error(`${syscall} ${CODES[found]}${hostname === undefined ? "" : " " + hostname}`);
    const facts = { __proto__: null, code: "DNS_" + CODES[found], syscall, ...(hostname === undefined ? {} : { hostname }), errno: found };
    for (const name in facts) Object.defineProperty(e, name, { __proto__: null, value: facts[name], writable: true, enumerable: true });
    e.name = "DNSException";
    if (!net.preferAsyncStack(e, promise))
      Object.defineProperty(e, "stack", { __proto__: null, value: `DNSException: ${e.message}`, writable: true, configurable: true });
    reject(e);
  });
  return promise;
}

function text(v, name, method, mayBeEmpty) {
  errors.expectString(v, name);
  if (v === "" && !mayBeEmpty) throw coded(TypeError, "ERR_INVALID_ARG_TYPE", `Expected ${name} to be a non-empty string for '${method}'.`);
  return v;
}

const invalid = (message, v) => coded(TypeError, "ERR_INVALID_ARG_VALUE", message + errors.describe(v));

const resolved = (type, name) =>
  promised(
    "query" + capitalized(type),
    name,
    tell => shared().query(type, name, tell, true),
    answer => records(type, answer),
  );

const mustBe = (name, what) => coded(TypeError, "ERR_INVALID_ARG_TYPE", `LookupOptions.${name} must be ${what}`);
const saturated = n => Math.min(Math.max(n, -2147483648), 2147483647) | 0;

function choice(given, name, all) {
  if (given == null || given === "") return 0;
  if (given instanceof String) given = `${given}`;
  if (typeof given !== "string" && (typeof given !== "number" || name === "Backend"))
    throw mustBe(name[0].toLowerCase() + name.slice(1), name === "Backend" ? "a string" : "of type string or number");
  const key = typeof given === "number" ? saturated(given) : given;
  if (!Object.hasOwn(all, key) || (typeof given === "string" && /^\d/.test(given)))
    throw new Error(`Invalid options passed to lookup(): Invalid${name}`);
  return all[key];
}

function lookup(hostname, options) {
  if (typeof hostname !== "string") throw coded(TypeError, "ERR_INVALID_ARG_TYPE", "hostname must be a string");
  text(hostname, "hostname", "lookup");
  const { port, family, socketType, socktype, protocol, backend, flags } = binding.unpolluted(Object(options));
  if (port != null && port !== "") {
    if (typeof port !== "number") throw mustBe("port", "a number");
    portNumber(port);
  }
  const wanted = choice(family, "Family", { 0: 0, 4: 4, 6: 6, IPv4: 4, IPv6: 6, ipv4: 4, ipv6: 6, any: 0 });
  const type = choice((socketType ?? socktype ?? "") === "" ? 1 : (socketType ?? socktype), "SocketType", { 0: 0, 1: 1, 2: 2, stream: 1, dgram: 2, tcp: 1, udp: 2 });
  const over = choice(protocol, "Protocol", { 0: 0, 6: 6, 17: 17, tcp: 6, udp: 17 });
  if (flags != null && typeof flags !== "number") throw mustBe("flags", "a number");
  const isOwn = choice(backend ?? "c-ares", "Backend", { "c-ares": 1, c_ares: 1, cares: 1, async: 1, libc: 0, system: 0, getaddrinfo: 0 });
  if (flags != null && (saturated(flags) & ~56) !== 0) throw invalid('The "flags" argument is invalid. Received ', flags);
  const name = (isForMulticast(hostname) ? hostname : inAscii(hostname)) ?? hostname;
  const isUpToSystem = () => net.isLocalhost(name) || name.includes(":") || (shared().resolver.isGuessing && !isHidden(name) && !/^[\d.]+$/.test(name));
  if (net.isPreloaded("getaddrinfo") && (!isOwn || isForMulticast(name) || isUpToSystem())) {
    const ask = tell => system().askLibrary(isOwn && net.isLocalhost(name) ? "localhost" : name, +port || 0, flags | 0, wanted, type, over, tell, true);
    return promised("getaddrinfo", net.isWellFormed(name) ? undefined : hostname, ask, answer => {
      if (typeof answer === "number" || answer[0] !== 0) return typeof answer === "number" ? NOT_FOUND : (OF_STATUS[answer[0]] ?? NOT_IMPLEMENTED);
      return answer[2].map(address => ({ address, family: address.includes(":") ? 6 : 4, ttl: 0 }));
    });
  }
  const channel = isOwn && !isForMulticast(name) && !isUpToSystem() ? shared() : system();
  const isOddNumber = channel === ofAll && /(^|\.)(\d+|0x[\da-f]*)\.?$/.test(name) && addressIn(name) === undefined;
  const ask = tell => (isOddNumber ? net.soon(tell, NOT_FOUND) : channel.lookUp(isOwn && net.isLocalhost(name) ? "localhost" : name, wanted, flags | 0, tell, true));
  return promised("getaddrinfo", net.isWellFormed(name) ? undefined : hostname, ask, answer => {
    if (typeof answer !== "number") return answer.map(([type, ttl, , [address]]) => ({ address, family: type === TYPES.A ? 4 : 6, ttl: channel === ofSystem ? 0 : ttl }));
    if (channel === ofSystem && answer !== BAD_FAMILY) return statusOf(answer) === NO_NAME ? NOT_FOUND : AGAIN;
    return answer === NO_DATA || answer === BAD_NAME ? NOT_FOUND : answer;
  });
}

const ofBun = () => ({
  lookup,
  resolve(name, record) {
    errors.expectString(name, "name");
    const type = typeof record !== "string" || record === "" ? "A" : record === record.toLowerCase() ? record.toUpperCase() : record;
    if (!Object.hasOwn(TYPES, type))
      throw invalid(`The property "record" is invalid. Expected one of: ${Object.keys(TYPES).join(", ")}, received `, record);
    return resolved(type, text(name, "name", "resolve"));
  },
  ...Object.fromEntries(
    "SRV TLSA TXT SOA NAPTR MX CAA NS PTR CNAME ANY".split(" ").map(type => {
      const method = "resolve" + capitalized(type);
      return [method, name => resolved(type, text(name, "hostname", method, type === "NS" || type === "SOA"))];
    }),
  ),
  getServers: () => shared().getServers(),
  setServers: servers => shared().setServers(servers),
  reverse: ip =>
    promised(
      "getHostByAddr",
      text(ip, "ip", "reverse"),
      tell => shared().reverse(addressIn(ip), true, tell, true),
      answer => records("PTR", answer),
    ),
  lookupService(ip, port) {
    text(ip, "address", "lookupService");
    errors.expectNumber(port, "port");
    const number = portNumber(port),
      address = ip.includes("%") ? undefined : addressIn(ip)?.replace(/^::ffff:(?=.*\.)/, "");
    if (address === undefined) throw invalid('The "address" argument is invalid. Received ', ip);
    return promised(
      "getnameinfo",
      ip,
      tell => shared().reverse(address, false, tell, true),
      answer => {
        const names = records("PTR", answer);
        return typeof names === "number" ? names : [names[0], net.serviceAt(number) || `${number}`];
      },
    );
  },
  prefetch(hostname, port) {
    if (typeof hostname !== "string") throw coded(TypeError, "ERR_INVALID_ARG_TYPE", "hostname must be a string");
    if (port != null) errors.expectInteger(port, "port", 0, 65535);
    net.prefetch(hostname);
  },
  getCacheStats() {
    const [cacheHitsCompleted, cacheHitsInflight, cacheMisses, size, errors, totalCount] = net.namesKept();
    return { cacheHitsCompleted, cacheHitsInflight, cacheMisses, size, errors, totalCount };
  },
  ADDRCONFIG: 32,
  ALL: 16,
  V4MAPPED: 8,
});
natives.bunDns = () => {
  const all = ofBun();
  const lengths = { __proto__: null, prefetch: 1, getCacheStats: 0 };
  return binding.dress(all, Object.keys(all).map(name => (typeof all[name] === "function" ? `${name}/${lengths[name] ?? 2}` : name)).join(" "), "c");
};
