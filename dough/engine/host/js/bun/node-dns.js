// From Bun's src/js/node/dns by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_MISSING_ARGS } = require("internal/node-natives");
var {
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
} = require("internal/bun/dns"), { isIP } = require("internal/bun/net/isIP"), { kCustomPromisifyArgsSymbol } = require("internal/bun/shared"), {
  validateFunction,
  validatePort,
  validateString,
  validateStringWithoutNullBytes
} = require("internal/bun/validators");
function lookup(hostname, options, callback) {
  if (hostname)
    validateStringWithoutNullBytes(hostname, "hostname");
  if (typeof options === "function")
    callback = options, options = void 0;
  else if (options === void 0 || typeof options === "number" || typeof options === "object")
    validateFunction(callback, "callback");
  else
    validateFunction(arguments.length === 2 ? options : callback, "callback");
  let parsed = parseLookupOptions(options);
  if (!hostname) {
    if (emitInvalidHostnameWarning(hostname), parsed.all)
      process.nextTick(callback, null, []);
    else
      process.nextTick(callback, null, null, parsed.family === 6 ? 6 : 4);
    return {};
  }
  let matchedFamily = isIP(hostname);
  if (matchedFamily !== 0) {
    if (parsed.all)
      process.nextTick(callback, null, [{ address: hostname, family: matchedFamily }]);
    else
      process.nextTick(callback, null, hostname, matchedFamily);
    return {};
  }
  try {
    return startLookup(hostname, parsed, callback);
  } catch (err) {
    if (!(err instanceof DNSException))
      throw err;
    return process.nextTick(callback, err), {};
  }
}
function lookupService(address, port, callback) {
  if (arguments.length !== 3)
    throw $ERR_MISSING_ARGS("address", "port", "callback");
  if (validateString(address, "address"), isIP(address) === 0)
    throw $ERR_INVALID_ARG_VALUE("address", address);
  return validatePort(port), validateFunction(callback, "callback"), startLookupService(address, +port + 0, callback);
}
Object.defineProperty(lookup, kCustomPromisifyArgsSymbol, { __proto__: null, value: ["address", "family"] });
Object.defineProperty(lookupService, kCustomPromisifyArgsSymbol, { __proto__: null, value: ["hostname", "service"] });
var { Resolver, prototype, resolveMap } = createResolverClass((bindingName) => function query(name, callback) {
  let options;
  if (arguments.length > 2)
    options = callback, callback = arguments[2];
  return validateStringWithoutNullBytes(name, "name"), validateFunction(callback, "callback"), startQuery(this, bindingName, name, !!options?.ttl, callback);
});
prototype.resolve = function resolve(hostname, rrtype, callback) {
  let resolver;
  if (typeof rrtype === "string")
    resolver = resolveMap[rrtype];
  else if (typeof rrtype === "function")
    resolver = resolveMap.A, callback = rrtype;
  else
    throw $ERR_INVALID_ARG_TYPE("rrtype", "string", rrtype);
  if (resolver === void 0)
    throw $ERR_INVALID_ARG_VALUE("rrtype", rrtype);
  return resolver.call(this, hostname, callback);
};
var in_default = {
  lookup,
  lookupService,
  Resolver,
  getDefaultResultOrder,
  setDefaultResultOrder,
  setServers: defaultResolverSetServers,
  ADDRCONFIG: cares.AI_ADDRCONFIG,
  ALL: cares.AI_ALL,
  V4MAPPED: cares.AI_V4MAPPED,
  ...errorCodes,
  ...bindDefaultResolver(prototype),
  get promises() {
    return require("dns/promises");
  }
};
module.exports = in_default;

// From src/js/node/dns.ts:
// Hardcoded module "node:dns"
// https://github.com/nodejs/node/blob/v26.12.1/lib/dns.js
