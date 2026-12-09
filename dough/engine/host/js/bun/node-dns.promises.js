// From Bun's src/js/node/dns.promises by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $ERR_MISSING_ARGS, $newPromise, $rejectPromiseWithFirstResolvingFunctionCallCheck } = require("internal/node-natives");
var {
  bindDefaultResolver,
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
} = require("internal/bun/dns"), { isIP } = require("internal/bun/net/isIP"), { validatePort, validateString, validateStringWithoutNullBytes } = require("internal/bun/validators");
function settle(err, result) {
  if (err)
    this.reject(err);
  else
    this.resolve(result);
}
function settleLookup(err, address, family) {
  settle.call(this, err, { address, family });
}
function settleLookupService(err, hostname, service) {
  settle.call(this, err, { hostname, service });
}
function lookup(hostname, options) {
  if (hostname)
    validateStringWithoutNullBytes(hostname, "hostname");
  let parsed = parseLookupOptions(options);
  if (!hostname)
    return emitInvalidHostnameWarning(hostname), Promise.resolve(parsed.all ? [] : { address: null, family: parsed.family === 6 ? 6 : 4 });
  let matchedFamily = isIP(hostname);
  if (matchedFamily !== 0) {
    let result = { address: hostname, family: matchedFamily };
    return Promise.resolve(parsed.all ? [result] : result);
  }
  let promise = $newPromise();
  try {
    startLookup(hostname, parsed, parsed.all ? settle : settleLookup, promise);
  } catch (err) {
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
  }
  return promise;
}
function lookupService(address, port) {
  if (arguments.length !== 2)
    throw $ERR_MISSING_ARGS("address", "port");
  if (validateString(address, "address"), isIP(address) === 0)
    throw $ERR_INVALID_ARG_VALUE("address", address);
  validatePort(port);
  let promise = $newPromise();
  try {
    startLookupService(address, +port + 0, settleLookupService, promise);
  } catch (err) {
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
  }
  return promise;
}
var { Resolver, prototype, resolveMap } = createResolverClass((bindingName) => function query(name, options) {
  validateStringWithoutNullBytes(name, "name");
  let ttl = !!options?.ttl, promise = $newPromise();
  try {
    startQuery(this, bindingName, name, ttl, settle, promise);
  } catch (err) {
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
  }
  return promise;
});
prototype.resolve = function resolve(hostname, rrtype) {
  let resolver = resolveMap.A;
  if (rrtype !== void 0)
    validateString(rrtype, "rrtype"), resolver = resolveMap[rrtype];
  if (resolver === void 0)
    throw $ERR_INVALID_ARG_VALUE("rrtype", rrtype);
  return resolver.call(this, hostname);
};
var in_default = {
  lookup,
  lookupService,
  Resolver,
  getDefaultResultOrder,
  setDefaultResultOrder,
  setServers: defaultResolverSetServers,
  ...errorCodes,
  ...bindDefaultResolver(prototype)
};
module.exports = in_default;

// From src/js/node/dns.promises.ts:
// Hardcoded module "node:dns/promises"
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/dns/promises.js
