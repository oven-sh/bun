// From Bun's src/js/internal/tls by tools/port-node.ts
"use strict";
const { $ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED, $ERR_CRYPTO_UNSUPPORTED_OPERATION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_OUT_OF_RANGE, $ERR_TLS_INVALID_PROTOCOL_METHOD, $ERR_TLS_INVALID_PROTOCOL_VERSION, $ERR_TLS_PROTOCOL_VERSION_CONFLICT, $inheritsBlob, $isArray, $isObject, $isTypedArrayView, $natives } = require("internal/net-natives");
var { isTypedArray, isArrayBuffer, isArrayBufferView } = require("util/types"), { validateString, validateBuffer } = require("internal/bun/validators"), StringPrototypeSplit = String.prototype.split, StringPrototypeReplace = String.prototype.replace, StringPrototypeStartsWith = String.prototype.startsWith, StringPrototypeIncludes = String.prototype.includes, ArrayPrototypeFilter = Array.prototype.filter, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypeSome = Array.prototype.some, ArrayPrototypeMap = Array.prototype.map;
function isPemObject(obj) {
  return $isObject(obj) && "pem" in obj;
}
function isPemArray(obj) {
  return $isArray(obj) && obj.every(isPemObject);
}
function isValidTLSItem(obj) {
  if (typeof obj === "string" || isTypedArray(obj) || isArrayBuffer(obj) || $inheritsBlob(obj) || isPemArray(obj))
    return !0;
  return !1;
}
function findInvalidTLSItem(obj) {
  if ($isArray(obj))
    for (var i = 0, length = obj.length;i < length; i++) {
      let item = obj[i];
      if (!isValidTLSItem(item))
        return item;
    }
  return obj;
}
function throwOnInvalidTLSArray(name, value) {
  if (!isValidTLSArray(value))
    throw $ERR_INVALID_ARG_TYPE(name, VALID_TLS_ERROR_MESSAGE_TYPES, findInvalidTLSItem(value));
}
function isValidTLSArray(obj) {
  if (isValidTLSItem(obj))
    return !0;
  if ($isArray(obj)) {
    for (var i = 0, length = obj.length;i < length; i++) {
      let item = obj[i];
      if (!isValidTLSItem(item))
        return !1;
    }
    return !0;
  }
  return !1;
}
var VALID_TLS_ERROR_MESSAGE_TYPES = "string or an instance of Buffer, TypedArray, or DataView", protocolVersionCode = $natives.protocolVersionCode;
function toProtocolVersion(which, version, fallback) {
  if (version == null)
    return typeof fallback === "string" ? protocolVersionCode(fallback) : 0;
  let code = typeof version === "string" ? protocolVersionCode(version) : 0;
  if (code === 0)
    throw $ERR_TLS_INVALID_PROTOCOL_VERSION(JSON.stringify(version), which);
  return code;
}
var _SECURE_PROTOCOL_METHODS;
function validateSecureProtocol(secureProtocol, minVersion, maxVersion) {
  if (secureProtocol === void 0 || secureProtocol === null)
    return;
  if (secureProtocol) {
    if (minVersion != null)
      throw $ERR_TLS_PROTOCOL_VERSION_CONFLICT(JSON.stringify(minVersion), JSON.stringify(secureProtocol));
    if (maxVersion != null)
      throw $ERR_TLS_PROTOCOL_VERSION_CONFLICT(JSON.stringify(maxVersion), JSON.stringify(secureProtocol));
  }
  if (typeof secureProtocol !== "string")
    throw $ERR_INVALID_ARG_TYPE("options.secureProtocol", "string", secureProtocol);
  let message;
  if (secureProtocol.startsWith("SSLv2_"))
    message = "SSLv2 methods disabled";
  else if (secureProtocol.startsWith("SSLv3_"))
    message = "SSLv3 methods disabled";
  else if (_SECURE_PROTOCOL_METHODS ??= /* @__PURE__ */ new Set([
    "TLS_method",
    "TLS_client_method",
    "TLS_server_method",
    "SSLv23_method",
    "SSLv23_client_method",
    "SSLv23_server_method",
    "TLSv1_method",
    "TLSv1_client_method",
    "TLSv1_server_method",
    "TLSv1_1_method",
    "TLSv1_1_client_method",
    "TLSv1_1_server_method",
    "TLSv1_2_method",
    "TLSv1_2_client_method",
    "TLSv1_2_server_method"
  ]), !_SECURE_PROTOCOL_METHODS.has(secureProtocol))
    message = `Unknown method: ${secureProtocol}`;
  if (message !== void 0)
    throw $ERR_TLS_INVALID_PROTOCOL_METHOD(message);
}
function secureProtocolToVersionRange(secureProtocol) {
  if (typeof secureProtocol !== "string")
    return null;
  let name;
  if (secureProtocol === "TLSv1_method" || secureProtocol === "TLSv1_client_method" || secureProtocol === "TLSv1_server_method")
    name = "TLSv1";
  else if (secureProtocol === "TLSv1_1_method" || secureProtocol === "TLSv1_1_client_method" || secureProtocol === "TLSv1_1_server_method")
    name = "TLSv1.1";
  else if (secureProtocol === "TLSv1_2_method" || secureProtocol === "TLSv1_2_client_method" || secureProtocol === "TLSv1_2_server_method")
    name = "TLSv1.2";
  else
    return null;
  let version = protocolVersionCode(name);
  return [version, version];
}
var SUPPORTED_ECDH_GROUPS = /* @__PURE__ */ new Set([
  "P-256",
  "prime256v1",
  "P-384",
  "secp384r1",
  "P-521",
  "secp521r1",
  "X25519",
  "x25519",
  "X25519MLKEM768",
  "MLKEM1024"
]);
function validateSecureContextOptions(options) {
  let {
    ciphers,
    key,
    passphrase,
    ecdhCurve,
    minVersion,
    maxVersion,
    privateKeyIdentifier,
    privateKeyEngine,
    sessionIdContext,
    sessionTimeout,
    sigalgs,
    ticketKeys,
    clientCertEngine,
    dhparam,
    secureProtocol
  } = options;
  if (validateSecureProtocol(secureProtocol, minVersion, maxVersion), ciphers !== void 0 && ciphers !== null)
    validateString(ciphers, "options.ciphers");
  if (passphrase !== void 0 && passphrase !== null)
    validateString(passphrase, "options.passphrase");
  if (sigalgs !== void 0 && sigalgs !== null) {
    if (validateString(sigalgs, "options.sigalgs"), sigalgs === "")
      throw $ERR_INVALID_ARG_VALUE("options.sigalgs", sigalgs);
  }
  if (privateKeyIdentifier !== void 0 && privateKeyIdentifier !== null) {
    if (privateKeyEngine === void 0 || privateKeyEngine === null)
      throw $ERR_INVALID_ARG_VALUE("options.privateKeyEngine", privateKeyEngine);
    if (key)
      throw $ERR_INVALID_ARG_VALUE("options.privateKeyIdentifier", privateKeyIdentifier);
    if (typeof privateKeyIdentifier !== "string")
      throw $ERR_INVALID_ARG_TYPE("options.privateKeyIdentifier", ["string", "null", "undefined"], privateKeyIdentifier);
    if (typeof privateKeyEngine !== "string")
      throw $ERR_INVALID_ARG_TYPE("options.privateKeyEngine", ["string", "null", "undefined"], privateKeyEngine);
    throw $ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED("Custom engines not supported by this OpenSSL");
  }
  if (ecdhCurve !== void 0) {
    if (validateString(ecdhCurve, "options.ecdhCurve"), ecdhCurve !== "auto") {
      for (let curve of StringPrototypeSplit.call(ecdhCurve, ":"))
        if (!SUPPORTED_ECDH_GROUPS.has(curve)) {
          let err = Error("Failed to set ECDH curve");
          throw err.code = "ERR_CRYPTO_OPERATION_FAILED", err;
        }
    }
  }
  if (clientCertEngine !== void 0 && clientCertEngine !== null) {
    if (typeof clientCertEngine !== "string")
      throw $ERR_INVALID_ARG_TYPE("options.clientCertEngine", ["string", "null", "undefined"], clientCertEngine);
    throw $ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED("Custom engines not supported by this OpenSSL");
  }
  if (dhparam === "auto")
    throw $ERR_CRYPTO_UNSUPPORTED_OPERATION("Automatic DH parameter selection is not supported");
  if (sessionIdContext !== void 0 && sessionIdContext !== null)
    validateString(sessionIdContext, "options.sessionIdContext");
  if (ticketKeys !== void 0 && ticketKeys !== null) {
    validateBuffer(ticketKeys, "options.ticketKeys");
    let ticketKeysByteLength = ticketKeys.byteLength;
    if (ticketKeysByteLength !== 48)
      throw $ERR_INVALID_ARG_VALUE("options.ticketKeys", ticketKeysByteLength, "must be exactly 48 bytes");
  }
  if (sessionTimeout !== void 0 && sessionTimeout !== null) {
    if (typeof sessionTimeout !== "number")
      throw $ERR_INVALID_ARG_TYPE("options.sessionTimeout", "number", sessionTimeout);
    if (!Number.isInteger(sessionTimeout))
      throw $ERR_OUT_OF_RANGE("options.sessionTimeout", "an integer", sessionTimeout);
    if (sessionTimeout < 0 || sessionTimeout > 2147483647)
      throw $ERR_OUT_OF_RANGE("options.sessionTimeout", ">= 0 && <= 2147483647", sessionTimeout);
  }
}
function readSecureContextOptions(options) {
  return {
    __proto__: null,
    pfx: options.pfx,
    key: options.key,
    passphrase: options.passphrase,
    cert: options.cert,
    clientCertEngine: options.clientCertEngine,
    ca: options.ca,
    minVersion: options.minVersion,
    maxVersion: options.maxVersion,
    secureProtocol: options.secureProtocol,
    crl: options.crl,
    sigalgs: options.sigalgs,
    ciphers: options.ciphers,
    ecdhCurve: options.ecdhCurve,
    dhparam: options.dhparam,
    honorCipherOrder: options.honorCipherOrder,
    secureOptions: options.secureOptions,
    sessionIdContext: options.sessionIdContext,
    sessionTimeout: options.sessionTimeout,
    ticketKeys: options.ticketKeys,
    privateKeyIdentifier: options.privateKeyIdentifier,
    privateKeyEngine: options.privateKeyEngine,
    allowPartialTrustChain: options.allowPartialTrustChain,
    servername: options.servername,
    serverName: options.serverName,
    keyFile: options.keyFile,
    certFile: options.certFile,
    caFile: options.caFile,
    dhParamsFile: options.dhParamsFile,
    lowMemoryMode: options.lowMemoryMode,
    requestCert: options.requestCert,
    rejectUnauthorized: options.rejectUnauthorized,
    clientRenegotiationLimit: options.clientRenegotiationLimit,
    clientRenegotiationWindow: options.clientRenegotiationWindow
  };
}
var ignoredByHttpsServer = {
  dhparam: void 0,
  keyFile: void 0,
  certFile: void 0,
  caFile: void 0,
  dhParamsFile: void 0,
  lowMemoryMode: void 0,
  serverName: void 0,
  clientRenegotiationLimit: void 0,
  clientRenegotiationWindow: void 0
}, SSL_OP_CIPHER_SERVER_PREFERENCE = 4194304, NativeSecureContext;
function processPfxOptions(options) {
  if (options == null || options.pfx == null)
    return options;
  NativeSecureContext ??= $natives.SecureContext;
  let out = { ...options }, keys = out.key == null ? [] : Array.isArray(out.key) ? [...out.key] : [out.key], certs = out.cert == null ? [] : Array.isArray(out.cert) ? [...out.cert] : [out.cert], pfxCAs = [], entries = Array.isArray(out.pfx) ? out.pfx : [out.pfx];
  for (let entry of entries) {
    let buf = entry, passphrase = out.passphrase;
    if (entry != null && typeof entry === "object" && !Buffer.isBuffer(entry) && !$isTypedArrayView(entry)) {
      let entryBuf = entry.buf;
      if (entryBuf !== void 0)
        buf = entryBuf, passphrase = entry.passphrase || passphrase;
    }
    let parsed = NativeSecureContext.parsePkcs12(buf, passphrase), parsedCA = parsed.ca;
    if (keys.push(parsed.key), certs.push(parsedCA ? parsed.cert + parsedCA : parsed.cert), parsedCA)
      pfxCAs.push(parsedCA);
  }
  if (out.key = keys.length === 1 ? keys[0] : keys, out.cert = certs.length === 1 ? certs[0] : certs, pfxCAs.length)
    out._pfxExtraCACerts = pfxCAs;
  return out.pfx = void 0, out;
}
function hasPemObject(key) {
  if (!key)
    return !1;
  if ($isArray(key))
    return ArrayPrototypeSome.call(key, isPemKeyEntry);
  return isPemKeyEntry(key);
}
function isPemKeyEntry(k) {
  return k && typeof k === "object" && !isArrayBufferView(k) && "pem" in k;
}
function normalizePemKeyOption(key, ctxPassphrase) {
  if (!key || !hasPemObject(key))
    return key;
  let entries = $isArray(key) ? key : [key];
  return ArrayPrototypeMap.call(entries, (k) => {
    if (!isPemKeyEntry(k))
      return k;
    let passphrase = k.passphrase !== void 0 ? k.passphrase : ctxPassphrase;
    if (passphrase == null)
      return k.pem;
    let { createPrivateKey } = require("crypto");
    return createPrivateKey({ key: k.pem, passphrase }).export({ type: "pkcs8", format: "pem" });
  });
}
function tlsCipherFilter(a) {
  return !StringPrototypeStartsWith.call(a, "TLS_");
}
function stripTls13CipherNames(ciphers) {
  if (!StringPrototypeIncludes.call(ciphers, "TLS_"))
    return { cipherList: ciphers, tls13Only: !1 };
  let parts = StringPrototypeSplit.call(ciphers, ":"), kept = ArrayPrototypeFilter.call(parts, tlsCipherFilter), cipherList = ArrayPrototypeJoin.call(kept, ":");
  return { cipherList, tls13Only: cipherList === "" && kept.length !== parts.length };
}
function nativeCiphersAndVersions(options, defaultMinVersion, defaultMaxVersion) {
  let { ciphers } = options, minVersion = toProtocolVersion("minimum", options.minVersion, defaultMinVersion), maxVersion = toProtocolVersion("maximum", options.maxVersion, defaultMaxVersion);
  if (ciphers) {
    let stripped = stripTls13CipherNames(ciphers);
    if (ciphers = stripped.cipherList, stripped.tls13Only)
      minVersion = protocolVersionCode("TLSv1.3");
  }
  let range = secureProtocolToVersionRange(options.secureProtocol);
  if (range)
    minVersion = range[0], maxVersion = range[1];
  return { ciphers, minVersion, maxVersion };
}
function unsealPfxForNative(tls) {
  if (tls.pfx == null || tls.pfx === Object.prototype.pfx)
    return tls;
  let {
    key,
    cert,
    _pfxExtraCACerts: pfxCAs
  } = processPfxOptions({ pfx: tls.pfx, passphrase: tls.passphrase, key: tls.key, cert: tls.cert }), { ca } = tls, unsealed = require("internal/bun/shared").withMembers(tls, { key, cert, ca, pfx: void 0 });
  if (!pfxCAs)
    return unsealed;
  if (ca)
    unsealed.ca = $isArray(ca) ? [...ca, ...pfxCAs] : [ca, ...pfxCAs];
  return unsealed;
}
var nodeClientTlsKeys = [
  "rejectUnauthorized",
  "ca",
  "cert",
  "key",
  "pfx",
  "passphrase",
  "servername",
  "checkServerIdentity",
  "ciphers",
  "secureOptions",
  "minVersion",
  "maxVersion",
  "crl",
  "sigalgs",
  "ecdhCurve",
  "allowPartialTrustChain"
];
function nodeClientTlsToNative(options) {
  if (options.dhparam = void 0, validateSecureContextOptions(options), options.ciphers)
    options.ciphers = StringPrototypeReplace.call(options.ciphers, /:?@SECLEVEL=\d/g, "");
  let { ciphers, minVersion, maxVersion } = nativeCiphersAndVersions(options);
  options.ciphers = ciphers, options.minVersion = minVersion || void 0, options.maxVersion = maxVersion || void 0;
  let tls;
  for (let i = 0;i < nodeClientTlsKeys.length; i++) {
    let name = nodeClientTlsKeys[i], value = options[name];
    if (value == null || value === "")
      continue;
    if (name === "rejectUnauthorized")
      value = value !== !1;
    else if (name === "allowPartialTrustChain") {
      if (value !== !0)
        continue;
    } else if (name === "key")
      value = normalizePemKeyOption(value, options.passphrase);
    (tls ??= { __proto__: null })[name] = value;
  }
  return tls && unsealPfxForNative(tls);
}
function tlsHandshakeError(verifyError) {
  let verifyErrorCode = verifyError ? verifyError.code : void 0;
  if (verifyErrorCode && verifyErrorCode !== "ECONNRESET") {
    let reason = verifyError.reason || verifyError.message || "TLS handshake failed", err = Error(reason), match = /^error:[0-9a-f]+:([^:]*):([^:]*):(.+)$/.exec(reason);
    if (match)
      err.library = match[1], err.function = match[2], err.reason = match[3], err.code = `ERR_SSL_${match[3]}`;
    else
      err.code = verifyErrorCode;
    return err;
  }
  return new (require("internal/bun/shared")).ConnResetException("socket hang up");
}
function hasStreamMethods(stream) {
  return typeof stream.pause === "function" && typeof stream.resume === "function" && typeof stream.on === "function" && typeof stream.once === "function" && typeof stream.write === "function" && typeof stream.end === "function" && typeof stream.destroy === "function";
}
module.exports = {
  SSL_OP_CIPHER_SERVER_PREFERENCE,
  hasStreamMethods,
  ignoredByHttpsServer,
  nativeCiphersAndVersions,
  nodeClientTlsKeys,
  nodeClientTlsToNative,
  normalizePemKeyOption,
  processPfxOptions,
  readSecureContextOptions,
  stripTls13CipherNames,
  throwOnInvalidTLSArray,
  tlsHandshakeError,
  unsealPfxForNative,
  validateSecureContextOptions
};
