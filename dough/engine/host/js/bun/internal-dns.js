// From Bun's src/js/internal/dns by tools/port-node.ts
"use strict";
const { $ERR_DNS_SET_SERVERS_FAILED, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_IP_ADDRESS, $natives, $rejectPromiseWithFirstResolvingFunctionCallCheck, $resolvePromiseWithFirstResolvingFunctionCallCheck } = require("internal/dns-natives");
var { isIP } = require("internal/bun/net/isIP"), { hasObserver, reportUncaughtException, startPerf, stopPerf } = require("internal/bun/shared"), {
  validateArray,
  validateBoolean,
  validateInt32,
  validateNumber,
  validateOneOf,
  validatePort,
  validateString,
  validateStringWithoutNullBytes,
  validateUint32
} = require("internal/bun/validators"), ArrayPrototypeForEach = Array.prototype.forEach, ArrayPrototypePush = Array.prototype.push, FunctionPrototypeBind = Function.prototype.bind, NumberParseInt = Number.parseInt, RegExpPrototypeExec = RegExp.prototype.exec, internalErrorName = $natives.internalErrorName, getRuntimeDefaultResultOrderOption = $natives.getRuntimeDefaultResultOrderOption, globalChannel = $natives.globalChannel, preferAsyncStack = $natives.preferAsyncStack, setConnectResultOrder = $natives.setConnectResultOrder, kPerfHooksContext = Symbol("kPerfHooksDnsContext"), setPromise;

class ReqWrap {
  #promise;
  static {
    setPromise = (req, promise) => {
      req.#promise = promise;
    };
  }
  resolve(value) {
    let promise = this.#promise;
    if (promise)
      $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, value);
  }
  reject(err) {
    let promise = this.#promise;
    if (!promise)
      return;
    preferAsyncStack(err, promise), $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
  }
}

class GetAddrInfoReqWrap extends ReqWrap {
}

class GetNameInfoReqWrap extends ReqWrap {
}

class QueryReqWrap extends ReqWrap {
}
var AI_ADDRCONFIG = 32, AI_ALL = 16, AI_V4MAPPED = 8, DNS_ORDER_VERBATIM = 0, DNS_ORDER_IPV4_FIRST = 1, DNS_ORDER_IPV6_FIRST = 2, cares = {
  getaddrinfo: $natives.getaddrinfo,
  getnameinfo: $natives.getnameinfo,
  canonicalizeIP: $natives.canonicalizeIP,
  AI_ADDRCONFIG,
  AI_ALL,
  AI_V4MAPPED,
  DNS_ORDER_VERBATIM,
  DNS_ORDER_IPV4_FIRST,
  DNS_ORDER_IPV6_FIRST,
  GetAddrInfoReqWrap,
  GetNameInfoReqWrap,
  QueryReqWrap,
  get ChannelWrap() {
    return $natives.ChannelWrap;
  }
}, UV_EAI_NODATA = -3007, UV_EAI_NONAME = -3008;

class DNSException extends Error {
  errno;
  constructor(code, syscall, hostname) {
    let errno;
    if (typeof code === "number")
      errno = code, code = code === UV_EAI_NODATA || code === UV_EAI_NONAME ? "ENOTFOUND" : internalErrorName(code);
    super(`${syscall} ${code}${hostname ? ` ${hostname}` : ""}`);
    if (this.errno = errno, this.code = code, this.syscall = syscall, hostname)
      this.hostname = hostname;
  }
  get ["constructor"]() {
    return Error;
  }
}
var IANA_DNS_PORT = 53, IPv6RE = /^\[([^[\]]*)\]/, addrSplitRE = /(^.+?)(?::(\d+))?$/;
function parseServer(server) {
  let family = isIP(server);
  if (family !== 0)
    return [family, server, IANA_DNS_PORT];
  let split = RegExpPrototypeExec.call(addrSplitRE, server), host = (RegExpPrototypeExec.call(IPv6RE, server) ?? split)?.[1];
  if (host === void 0 || (family = isIP(host)) === 0)
    throw $ERR_INVALID_IP_ADDRESS(server);
  let port = NumberParseInt(split?.[2] ?? "") || IANA_DNS_PORT;
  return validatePort(port), [family, host, port];
}

class ResolverBase {
  _handle;
  constructor(options = void 0) {
    let { timeout = -1, tries = 4, maxTimeout = 0 } = { ...options };
    validateInt32(timeout, "options.timeout", -1), validateInt32(tries, "options.tries", 1), validateUint32(maxTimeout, "options.maxTimeout"), this._handle = new cares.ChannelWrap(timeout, tries, maxTimeout);
  }
  cancel() {
    this._handle.cancel();
  }
  getServers() {
    return this._handle.getServers() || [];
  }
  setServers(servers) {
    validateArray(servers, "servers");
    let newSet = [];
    if (ArrayPrototypeForEach.call(servers, (server, index) => {
      validateString(server, `servers[${index}]`), ArrayPrototypePush.call(newSet, parseServer(server));
    }), !this._handle.setServers(newSet))
      throw $ERR_DNS_SET_SERVERS_FAILED(require("internal/bun/util/inspect").format('c-ares failed to set servers: "There are pending queries." [%s]', servers));
  }
  setLocalAddress(ipv4, ipv6) {
    if (validateStringWithoutNullBytes(ipv4, "ipv4"), ipv6 !== void 0)
      validateStringWithoutNullBytes(ipv6, "ipv6");
    this._handle.setLocalAddress(ipv4, ipv6);
  }
}
var defaultHandle, defaultResolver = {
  get _handle() {
    return defaultHandle ??= globalChannel();
  }
};
function defaultResolverSetServers(servers) {
  ResolverBase.prototype.setServers.call(defaultResolver, servers);
}
function createResolverClass(resolver) {
  function named(bindingName) {
    return Object.defineProperty(resolver(bindingName), "name", { __proto__: null, value: bindingName });
  }
  let resolveMap = { __proto__: null };

  class Resolver extends ResolverBase {
  }
  let prototype = Resolver.prototype;
  return prototype.resolveAny = resolveMap.ANY = named("queryAny"), prototype.resolve4 = resolveMap.A = named("queryA"), prototype.resolve6 = resolveMap.AAAA = named("queryAaaa"), prototype.resolveCaa = resolveMap.CAA = named("queryCaa"), prototype.resolveCname = resolveMap.CNAME = named("queryCname"), prototype.resolveMx = resolveMap.MX = named("queryMx"), prototype.resolveNs = resolveMap.NS = named("queryNs"), prototype.resolveTlsa = resolveMap.TLSA = named("queryTlsa"), prototype.resolveTxt = resolveMap.TXT = named("queryTxt"), prototype.resolveSrv = resolveMap.SRV = named("querySrv"), prototype.resolvePtr = resolveMap.PTR = named("queryPtr"), prototype.resolveNaptr = resolveMap.NAPTR = named("queryNaptr"), prototype.resolveSoa = resolveMap.SOA = named("querySoa"), prototype.reverse = named("getHostByAddr"), { Resolver, prototype, resolveMap };
}
function bindDefaultResolver(source) {
  let bind = (method) => FunctionPrototypeBind.call(method, defaultResolver);
  return {
    getServers: bind(source.getServers),
    resolve: bind(source.resolve),
    resolve4: bind(source.resolve4),
    resolve6: bind(source.resolve6),
    resolveAny: bind(source.resolveAny),
    resolveCaa: bind(source.resolveCaa),
    resolveCname: bind(source.resolveCname),
    resolveMx: bind(source.resolveMx),
    resolveNaptr: bind(source.resolveNaptr),
    resolveNs: bind(source.resolveNs),
    resolvePtr: bind(source.resolvePtr),
    resolveSoa: bind(source.resolveSoa),
    resolveSrv: bind(source.resolveSrv),
    resolveTlsa: bind(source.resolveTlsa),
    resolveTxt: bind(source.resolveTxt),
    reverse: bind(source.reverse)
  };
}
var validDnsOrders = ["verbatim", "ipv4first", "ipv6first"], validFamilies = [0, 4, 6], dnsOrder;
function setDefaultResultOrder(value) {
  validateOneOf(value, "dnsOrder", validDnsOrders), dnsOrder = value, setConnectResultOrder(value);
}
function getDefaultResultOrder() {
  return dnsOrder ??= getRuntimeDefaultResultOrderOption();
}
function parseLookupOptions(options) {
  let hints = 0, family = 0, all = !1, order = getDefaultResultOrder();
  if (typeof options === "number")
    validateOneOf(options, "family", validFamilies), family = options + 0;
  else if (options !== void 0 && typeof options !== "object")
    throw $ERR_INVALID_ARG_TYPE("options", ["integer", "object"], options);
  else if (options != null) {
    let value;
    if ((value = options.hints) != null) {
      if (validateNumber(value, "options.hints"), hints = value >>> 0, (hints & ~(AI_ADDRCONFIG | AI_ALL | AI_V4MAPPED)) !== 0)
        throw $ERR_INVALID_ARG_VALUE("hints", hints);
    }
    if ((value = options.family) != null)
      if (value === "IPv4")
        family = 4;
      else if (value === "IPv6")
        family = 6;
      else
        validateOneOf(value, "options.family", validFamilies), family = value + 0;
    if ((value = options.all) != null)
      validateBoolean(value, "options.all"), all = value;
    if ((value = options.verbatim) != null)
      validateBoolean(value, "options.verbatim"), order = value ? "verbatim" : "ipv4first";
    if ((value = options.order) != null)
      validateOneOf(value, "options.order", validDnsOrders), order = value;
  }
  return { family, hints, all, order };
}
var invalidHostnameWarningEmitted = !1;
function emitInvalidHostnameWarning(hostname) {
  if (invalidHostnameWarningEmitted)
    return;
  invalidHostnameWarningEmitted = !0, process.emitWarning(`The provided hostname "${String(hostname)}" is not a valid hostname, and is supported in the dns module solely for compatibility.`, "DeprecationWarning", "DEP0118");
}
function stopObserving(req, detail) {
  if (hasObserver("dns"))
    stopPerf(req, kPerfHooksContext, { detail });
}
function onlookup(err, addresses) {
  if (err)
    return this.callback(new DNSException(err, "getaddrinfo", this.hostname));
  if (this.callback(null, addresses[0], this.family || isIP(addresses[0])), this[kPerfHooksContext])
    stopObserving(this, { addresses });
}
function onlookupall(err, addresses) {
  if (err)
    return this.callback(new DNSException(err, "getaddrinfo", this.hostname));
  let family = this.family;
  for (let i = 0;i < addresses.length; i++) {
    let address = addresses[i];
    addresses[i] = { address, family: family || isIP(address) };
  }
  if (this.callback(null, addresses), this[kPerfHooksContext])
    stopObserving(this, { addresses });
}
function onlookupservice(err, hostname, service) {
  if (err)
    return this.callback(new DNSException(err, "getnameinfo", this.hostname));
  if (this.callback(null, hostname, service), this[kPerfHooksContext])
    stopObserving(this, { hostname, service });
}
function onresolve(err, result) {
  if (err)
    return this.callback(new DNSException(err, this.bindingName, this.hostname));
  if (this.callback(null, result), this[kPerfHooksContext])
    stopObserving(this, { result });
}
function guardCompletion(complete) {
  return function oncomplete(err, result, second) {
    try {
      complete.call(this, err, result, second);
    } catch (thrown) {
      reportUncaughtException(thrown);
    }
  };
}
var completeLookup = guardCompletion(onlookup), completeLookupAll = guardCompletion(onlookupall), completeLookupService = guardCompletion(onlookupservice), completeQuery = guardCompletion(onresolve);
function startLookup(hostname, options, callback, promise) {
  let { family, hints, order: orderName } = options, req = new GetAddrInfoReqWrap;
  if (req.callback = callback, req.family = family, req.hostname = hostname, req.oncomplete = options.all ? completeLookupAll : completeLookup, promise)
    setPromise(req, promise);
  let order = orderName === "ipv4first" ? DNS_ORDER_IPV4_FIRST : orderName === "ipv6first" ? DNS_ORDER_IPV6_FIRST : DNS_ORDER_VERBATIM, err = cares.getaddrinfo(req, hostname, family, hints, order);
  if (err)
    throw new DNSException(err, "getaddrinfo", hostname);
  if (hasObserver("dns"))
    startPerf(req, kPerfHooksContext, { type: "dns", name: "lookup", detail: { hostname, family, hints, verbatim: order === DNS_ORDER_VERBATIM, order: orderName } });
  return req;
}
function startLookupService(address, port, callback, promise) {
  let req = new GetNameInfoReqWrap;
  if (req.callback = callback, req.hostname = address, req.port = port, req.oncomplete = completeLookupService, promise)
    setPromise(req, promise);
  let err = cares.getnameinfo(req, address, port);
  if (err)
    throw new DNSException(err, "getnameinfo", address);
  if (hasObserver("dns"))
    startPerf(req, kPerfHooksContext, { type: "dns", name: "lookupService", detail: { host: address, port } });
  return req;
}
function startQuery(resolver, bindingName, hostname, ttl, callback, promise) {
  let req = new QueryReqWrap;
  if (req.bindingName = bindingName, req.callback = callback, req.hostname = hostname, req.oncomplete = completeQuery, req.ttl = ttl, promise)
    setPromise(req, promise);
  let err = resolver._handle[bindingName](req, hostname);
  if (err)
    throw new DNSException(err, bindingName, hostname);
  if (hasObserver("dns"))
    startPerf(req, kPerfHooksContext, { type: "dns", name: bindingName, detail: { host: hostname, ttl } });
  return req;
}
var errorCodes = {
  NODATA: "ENODATA",
  FORMERR: "EFORMERR",
  SERVFAIL: "ESERVFAIL",
  NOTFOUND: "ENOTFOUND",
  NOTIMP: "ENOTIMP",
  REFUSED: "EREFUSED",
  BADQUERY: "EBADQUERY",
  BADNAME: "EBADNAME",
  BADFAMILY: "EBADFAMILY",
  BADRESP: "EBADRESP",
  CONNREFUSED: "ECONNREFUSED",
  TIMEOUT: "ETIMEOUT",
  EOF: "EOF",
  FILE: "EFILE",
  NOMEM: "ENOMEM",
  DESTRUCTION: "EDESTRUCTION",
  BADSTR: "EBADSTR",
  BADFLAGS: "EBADFLAGS",
  NONAME: "ENONAME",
  BADHINTS: "EBADHINTS",
  NOTINITIALIZED: "ENOTINITIALIZED",
  LOADIPHLPAPI: "ELOADIPHLPAPI",
  ADDRGETNETWORKPARAMS: "EADDRGETNETWORKPARAMS",
  CANCELLED: "ECANCELLED"
}, in_default = {
  DNSException,
  bindDefaultResolver,
  cares,
  createResolverClass,
  defaultResolverSetServers,
  emitInvalidHostnameWarning,
  errorCodes,
  getDefaultResultOrder,
  parseLookupOptions,
  setDefaultResultOrder,
  startLookup,
  startLookupService,
  startQuery
};
module.exports = in_default;

// From src/js/internal/dns.ts:
// What "node:dns" and "node:dns/promises" share.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/dns/utils.js
