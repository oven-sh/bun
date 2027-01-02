// The "tls" options of Bun's servers.

// prettier-ignore
const OF_TLS = [
  "key", "cert", "ca", "crl", "keyFile", "certFile", "caFile", "dhParamsFile", "passphrase", "ciphers", "sigalgs", "ecdhCurve",
  "serverName", "servername", "secureOptions", "minVersion", "maxVersion", "lowMemoryMode", "requestCert", "rejectUnauthorized",
  "sessionTimeout", "allowPartialTrustChain", "clientRenegotiationLimit", "clientRenegotiationWindow",
];
// prettier-ignore
const TLS_DEFAULTS = { __proto__: null, lowMemoryMode: false, requestCert: false, allowPartialTrustChain: false,
  secureOptions: 0, sessionTimeout: 0, clientRenegotiationLimit: 0, clientRenegotiationWindow: 0 };
/** Bun does not take the proxy of an array for an array. */
const mayBeProxyOfList = x => Array.isArray(x) && ($prelude.isHost(x) || !!$prelude.partsOfProxy(x));
/** Whether that value leaves TLS off, as in "given" of SSLConfig.rs. */
const isUnset = (key, x) =>
  x === undefined ||
  x === (TLS_DEFAULTS[key] ?? null) ||
  (Array.isArray(x) && !mayBeProxyOfList(x) && !x.length && ["key", "cert", "ca", "crl"].includes(key));
const hasNoTLS = options => [...OF_TLS, "ALPNProtocols"].every(key => isUnset(key, options[key]));
/** Whether none of its members is set, not even one that is unknown here. It runs nothing of the program. */
function isBlank(o) {
  if (!$isObject(o) || $prelude.isHost(o) || $prelude.partsOfProxy(o) || Array.isArray(o)) return false;
  if (![null, Object.prototype].includes(Object.getPrototypeOf(o))) return false;
  return Object.getOwnPropertyNames(o).every(
    key => Object.hasOwn(Object.getOwnPropertyDescriptor(o, key), "value") && isUnset(key, o[key]),
  );
}

module.exports = { OF_TLS, TLS_DEFAULTS, hasNoTLS, isBlank, mayBeProxyOfList };
