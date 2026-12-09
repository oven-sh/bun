// From Bun's src/js/node/tls by tools/port-node.ts
"use strict";
const { $ERR_CRYPTO_OPERATION_FAILED, $ERR_INTERNAL_ASSERTION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_SSL_NO_CIPHER_MATCH, $ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS, $ERR_TLS_CERT_ALTNAME_FORMAT, $ERR_TLS_CERT_ALTNAME_INVALID, $ERR_TLS_INVALID_CONTEXT, $ERR_TLS_INVALID_STATE, $ERR_TLS_RENEGOTIATION_DISABLED, $ERR_TLS_RENEGOTIATION_UNSUPPORTED, $ERR_TLS_REQUIRED_SERVER_NAME, $ERR_TLS_SNI_FROM_SERVER, $isArray, $natives, $toClass } = require("internal/net-natives");
var { isAnyArrayBuffer, isArrayBufferView } = require("util/types"), net = require("net"), Duplex = require("internal/bun/streams/duplex"), EventEmitter = require("events"), addServerName = $natives.addServerName, setListenerSecureContext = $natives.setSecureContext, firstFlightBeforeFin = $natives.firstFlightBeforeFin, { throwNotImplemented, kInternalAssertionSuffix } = require("internal/bun/shared"), { idnaToASCII } = require("internal/bun/url"), {
  throwOnInvalidTLSArray,
  nativeCiphersAndVersions,
  normalizePemKeyOption,
  processPfxOptions,
  readSecureContextOptions,
  stripTls13CipherNames,
  validateSecureContextOptions,
  SSL_OP_CIPHER_SERVER_PREFERENCE,
  hasStreamMethods
} = require("internal/bun/tls"), {
  validateString,
  validateNumber,
  validateUint32,
  validateInt32,
  validateBuffer,
  validateFunction
} = require("internal/bun/validators"), { Server: NetServer, Socket: NetSocket } = net, {
  kAcceptedTLS,
  kArmHandshakeTimeout,
  kPreHandshakeWrite,
  kSecureConnectDone,
  kSNIContexts,
  kStandaloneWrap,
  kUpgradeClientTLS,
  kVerifyError
} = require("internal/bun/net/symbols"), getBundledRootCertificates = $natives.getBundledRootCertificates, getExtraCACertificates = $natives.getExtraCACertificates, maybeWarnAboutExtraCACerts = $natives.loadExtraCACertificates, getSystemCACertificates = $natives.getSystemCACertificates, getOpenSSLDefaultCertificates = $natives.getOpenSSLDefaultCertificates, canonicalizeIP = $natives.canonicalizeIP, parseCACertificates = $natives.parseCACertificates, getTLSDefaultCiphers = $natives.getTLSDefaultCiphers, setTLSDefaultCiphers = $natives.setTLSDefaultCiphers, getTLSDefaultCA = $natives.getDefaultCA, setTLSDefaultCA = $natives.setDefaultCA, getDefaultCACertificateTypes = $natives.getDefaultCACertificateTypes, selectServerName = $natives.selectServerName, _VALID_CIPHERS_SET;
function getValidCiphersSet() {
  if (!_VALID_CIPHERS_SET)
    _VALID_CIPHERS_SET = /* @__PURE__ */ new Set([
      "DES-CBC3-SHA",
      "AES128-SHA",
      "AES256-SHA",
      "PSK-AES128-CBC-SHA",
      "PSK-AES256-CBC-SHA",
      "AES128-GCM-SHA256",
      "AES256-GCM-SHA384",
      "ECDHE-ECDSA-AES128-SHA",
      "ECDHE-ECDSA-AES256-SHA",
      "ECDHE-RSA-AES128-SHA",
      "ECDHE-RSA-AES256-SHA",
      "ECDHE-ECDSA-AES128-SHA256",
      "ECDHE-RSA-AES128-SHA256",
      "ECDHE-ECDSA-AES128-GCM-SHA256",
      "ECDHE-ECDSA-AES256-GCM-SHA384",
      "ECDHE-RSA-AES128-GCM-SHA256",
      "ECDHE-RSA-AES256-GCM-SHA384",
      "ECDHE-PSK-AES128-CBC-SHA",
      "ECDHE-PSK-AES256-CBC-SHA",
      "ECDHE-RSA-CHACHA20-POLY1305",
      "ECDHE-ECDSA-CHACHA20-POLY1305",
      "ECDHE-PSK-CHACHA20-POLY1305"
    ]);
  return _VALID_CIPHERS_SET;
}
var _CIPHER_LIST_SELECTORS;
function getCipherListSelectors() {
  if (!_CIPHER_LIST_SELECTORS)
    _CIPHER_LIST_SELECTORS = /* @__PURE__ */ new Set([
      "DEFAULT",
      "ALL",
      "COMPLEMENTOFDEFAULT",
      "COMPLEMENTOFALL",
      "HIGH",
      "MEDIUM",
      "LOW",
      "PSK",
      "aNULL",
      "eNULL",
      "NULL",
      "EXPORT",
      "EXP",
      "kRSA",
      "aRSA",
      "RSA",
      "kDHE",
      "kEDH",
      "DH",
      "DHE",
      "EDH",
      "kECDHE",
      "kEECDH",
      "ECDHE",
      "EECDH",
      "ECDH",
      "aECDSA",
      "ECDSA",
      "aDSS",
      "DSS",
      "kPSK",
      "aPSK",
      "AES",
      "AES128",
      "AES256",
      "AESGCM",
      "AESCCM",
      "CHACHA20",
      "3DES",
      "DES",
      "RC4",
      "RC2",
      "MD5",
      "SHA",
      "SHA1",
      "SHA256",
      "SHA384",
      "CAMELLIA",
      "ARIA",
      "SRP",
      "TLSv1",
      "TLSv1.0",
      "TLSv1.2",
      "TLSv1.3",
      "SSLv3",
      "FIPS"
    ]);
  return _CIPHER_LIST_SELECTORS;
}
function checkCipherMatch(ciphers) {
  let ciphersSet = getValidCiphersSet(), requested = StringPrototypeSplit.call(ciphers, ":"), sawLegacyEntry = !1, sawUsableEntry = !1;
  for (let r of requested) {
    if (!r)
      continue;
    if (StringPrototypeIncludes.call(r, "@SECLEVEL")) {
      let err = Error("error:0f000076:SSL routines:OPENSSL_internal:INVALID_COMMAND");
      throw err.code = "ERR_SSL_INVALID_COMMAND", err.library = "SSL routines", err.function = "OPENSSL_internal", err.reason = "INVALID_COMMAND", err;
    }
    if (StringPrototypeStartsWith.call(r, "TLS_"))
      continue;
    sawLegacyEntry = !0;
    let first = StringPrototypeCharCodeAt.call(r, 0);
    if (first === 33 || first === 45 || first === 43 || first === 64 || StringPrototypeIncludes.call(r, "+") || getCipherListSelectors().has(r) || ciphersSet.has(r))
      sawUsableEntry = !0;
  }
  if (sawLegacyEntry && !sawUsableEntry)
    throw $ERR_SSL_NO_CIPHER_MATCH();
}
var SymbolReplace = Symbol.replace, RegExpPrototypeSymbolReplace = RegExp.prototype[SymbolReplace], RegExpPrototypeExec = RegExp.prototype.exec, ObjectAssign = Object.assign, StringPrototypeStartsWith = String.prototype.startsWith, StringPrototypeSlice = String.prototype.slice, StringPrototypeIncludes = String.prototype.includes, StringPrototypeSplit = String.prototype.split, StringPrototypeIndexOf = String.prototype.indexOf, StringPrototypeSubstring = String.prototype.substring, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, StringPrototypeEndsWith = String.prototype.endsWith, StringFromCharCode = String.fromCharCode, StringPrototypeCharCodeAt = String.prototype.charCodeAt, StringPrototypeToLowerCase = String.prototype.toLowerCase, ArrayPrototypeIncludes = Array.prototype.includes, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypeForEach = Array.prototype.forEach, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeSome = Array.prototype.some, ArrayPrototypeReduce = Array.prototype.reduce, ArrayPrototypeSort = Array.prototype.sort, ObjectFreeze = Object.freeze;
function parseCertString() {
  throwNotImplemented("Not implemented");
}
var warnOnAllowUnauthorized = !0;
function getAllowUnauthorized() {
  let allowUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0";
  if (allowUnauthorized && warnOnAllowUnauthorized)
    warnOnAllowUnauthorized = !1, process.emitWarning("Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections and HTTPS requests insecure by disabling certificate verification.");
  return allowUnauthorized;
}
function unfqdn(host) {
  return RegExpPrototypeSymbolReplace.call(/[.]$/, host, "");
}
function toLowerCase(c) {
  return StringFromCharCode(32 + StringPrototypeCharCodeAt.call(c, 0));
}
function splitHost(host) {
  return StringPrototypeSplit.call(RegExpPrototypeSymbolReplace.call(/[A-Z]/g, unfqdn(host), toLowerCase), ".");
}
function check(hostParts, pattern, wildcards) {
  if (!pattern)
    return !1;
  let patternParts = splitHost(pattern);
  if (hostParts.length !== patternParts.length)
    return !1;
  if (ArrayPrototypeIncludes.call(patternParts, ""))
    return !1;
  let isBad = (s) => RegExpPrototypeExec.call(/[^\u0021-\u007F]/u, s) !== null;
  if (ArrayPrototypeSome.call(patternParts, isBad))
    return !1;
  for (let i = hostParts.length - 1;i > 0; i -= 1)
    if (hostParts[i] !== patternParts[i])
      return !1;
  let hostSubdomain = hostParts[0], patternSubdomain = patternParts[0], patternSubdomainParts = StringPrototypeSplit.call(patternSubdomain, "*");
  if (patternSubdomainParts.length === 1 || StringPrototypeIncludes.call(patternSubdomain, "xn--"))
    return hostSubdomain === patternSubdomain;
  if (!wildcards)
    return !1;
  if (patternSubdomainParts.length > 2)
    return !1;
  if (patternParts.length <= 2)
    return !1;
  let { 0: prefix, 1: suffix } = patternSubdomainParts;
  if (hostSubdomain === "")
    return !1;
  if (prefix.length + suffix.length > hostSubdomain.length)
    return !1;
  if (!StringPrototypeStartsWith.call(hostSubdomain, prefix))
    return !1;
  if (!StringPrototypeEndsWith.call(hostSubdomain, suffix))
    return !1;
  return !0;
}
var jsonStringPattern = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/;
function splitEscapedAltNames(altNames) {
  let result = [], currentToken = "", offset = 0;
  while (offset !== altNames.length) {
    let nextSep = StringPrototypeIndexOf.call(altNames, ", ", offset), nextQuote = StringPrototypeIndexOf.call(altNames, '"', offset);
    if (nextQuote !== -1 && (nextSep === -1 || nextQuote < nextSep)) {
      currentToken += StringPrototypeSubstring.call(altNames, offset, nextQuote);
      let match = RegExpPrototypeExec.call(jsonStringPattern, StringPrototypeSubstring.call(altNames, nextQuote));
      if (!match)
        throw $ERR_TLS_CERT_ALTNAME_FORMAT();
      currentToken += JSON.parse(match[0]), offset = nextQuote + match[0].length;
    } else if (nextSep !== -1)
      currentToken += StringPrototypeSubstring.call(altNames, offset, nextSep), ArrayPrototypePush.call(result, currentToken), currentToken = "", offset = nextSep + 2;
    else
      currentToken += StringPrototypeSubstring.call(altNames, offset), offset = altNames.length;
  }
  return ArrayPrototypePush.call(result, currentToken), result;
}
function checkServerIdentity(hostname, cert) {
  let { subject, subjectaltname: altNames } = cert, dnsNames = [], ips = [];
  hostname = "" + hostname;
  let hostnameASCII = RegExpPrototypeExec.call(/[^\u0000-\u007F]/, hostname) === null ? hostname : idnaToASCII(hostname);
  hostname = unfqdn(hostname);
  let hostnameASCIIWithoutFQDN = unfqdn(hostnameASCII);
  if (altNames) {
    let splitAltNames = StringPrototypeIncludes.call(altNames, '"') ? splitEscapedAltNames(altNames) : StringPrototypeSplit.call(altNames, ", ");
    ArrayPrototypeForEach.call(splitAltNames, (name) => {
      if (StringPrototypeStartsWith.call(name, "DNS:"))
        ArrayPrototypePush.call(dnsNames, StringPrototypeSlice.call(name, 4));
      else if (StringPrototypeStartsWith.call(name, "IP Address:"))
        ArrayPrototypePush.call(ips, canonicalizeIP(StringPrototypeSlice.call(name, 11)));
    });
  }
  let valid = !1, reason = "Unknown reason";
  if (net.isIP(hostname)) {
    let ip = canonicalizeIP(hostname);
    if (valid = ip !== void 0 && ArrayPrototypeIncludes.call(ips, ip), !valid)
      reason = `IP: ${hostname} is not in the cert's list: ` + ArrayPrototypeJoin.call(ips, ", ");
  } else if (RegExpPrototypeExec.call(/^(?:(?:\d+|0x[\da-f]*)(?:\.|$)){1,4}$/i, hostnameASCIIWithoutFQDN) !== null)
    reason = "Host is a non-canonical IP address";
  else {
    let hasDnsNames = dnsNames.length > 0;
    if (hasDnsNames || subject?.CN) {
      let hostParts = RegExpPrototypeExec.call(/[^A-Za-z0-9._-]/, hostnameASCIIWithoutFQDN) === null ? splitHost(hostnameASCIIWithoutFQDN) : [], wildcard = (pattern) => check(hostParts, pattern, !0);
      if (hasDnsNames) {
        if (valid = ArrayPrototypeSome.call(dnsNames, wildcard), !valid)
          reason = `Host: ${hostname}. is not in the cert's altnames: ${altNames}`;
      } else {
        let cn = subject.CN;
        if (Array.isArray(cn))
          valid = ArrayPrototypeSome.call(cn, wildcard);
        else if (cn)
          valid = wildcard(cn);
        if (!valid)
          reason = `Host: ${hostname}. is not cert's CN: ${cn}`;
      }
    } else
      reason = "Cert does not contain a DNS name";
  }
  if (!valid)
    return $ERR_TLS_CERT_ALTNAME_INVALID(reason, hostname, cert);
}
var NativeSecureContext = $natives.SecureContext;
function sniName(servername) {
  if (typeof servername !== "string")
    return servername;
  let nul = StringPrototypeIndexOf.call(servername, "\x00");
  return nul === -1 ? servername : StringPrototypeSlice.call(servername, 0, nul);
}
function newNativeSecureContext(options, cached = !1) {
  maybeWarnAboutExtraCACerts(), options = processPfxOptions(options), options.servername = sniName(options.servername);
  let pfxExtraCAs = options._pfxExtraCACerts, ticketKeys = options.ticketKeys, sessionIdContext = options.sessionIdContext;
  if (pfxExtraCAs || ticketKeys != null || sessionIdContext != null)
    cached = !1;
  if (options.key = normalizePemKeyOption(options.key, options.passphrase) || null, options.cert ||= null, options.ca ||= null, options.sessionTimeout ??= 0, options.ecdhCurve === void 0)
    options.ecdhCurve = DEFAULT_ECDH_CURVE;
  let rejectUnauthorized = options.rejectUnauthorized;
  if (rejectUnauthorized !== void 0 && typeof rejectUnauthorized !== "boolean")
    options.rejectUnauthorized = !0;
  if (options.allowPartialTrustChain !== void 0)
    options.allowPartialTrustChain = !!options.allowPartialTrustChain;
  if (options.honorCipherOrder)
    options.secureOptions = options.secureOptions | 0 | SSL_OP_CIPHER_SERVER_PREFERENCE;
  ObjectAssign(options, nativeCiphersAndVersions(options, DEFAULT_MIN_VERSION, DEFAULT_MAX_VERSION));
  let ctx = (cached ? NativeSecureContext.intern : NativeSecureContext.createPrivate)(options);
  if (pfxExtraCAs)
    for (let pem of pfxExtraCAs)
      ctx.addCACert(pem);
  if (sessionIdContext != null)
    ctx.setSessionIdContext(sessionIdContext);
  if (ticketKeys != null)
    ctx.setTicketKeys(ticketKeys);
  return ctx;
}
var InternalSecureContext = class SecureContext {
  context;
  servername;
  constructor(options, cached = !1) {
    this.servername = options.servername, this.context = newNativeSecureContext(options, cached);
  }
};
function validateContextOptions(options, matchCiphers) {
  validateSecureContextOptions(options);
  let { ciphers, cert, key, ca, crl, servername, secureOptions } = options;
  if (matchCiphers && ciphers)
    checkCipherMatch(ciphers);
  if (cert)
    throwOnInvalidTLSArray("options.cert", cert);
  if (key)
    throwOnInvalidTLSArray("options.key", key);
  if (ca)
    throwOnInvalidTLSArray("options.ca", ca);
  if (crl)
    throwOnInvalidTLSArray("options.crl", crl);
  if (servername != null)
    validateString(servername, "options.servername");
  if (secureOptions != null)
    validateNumber(secureOptions, "options.secureOptions");
}
function newSecureContext(options, cached, matchCiphers = !1) {
  return options = readSecureContextOptions(options || {}), validateContextOptions(options, matchCiphers), new InternalSecureContext(options, cached);
}
function SecureContext(options) {
  return createSecureContext(options);
}
SecureContext.prototype = InternalSecureContext.prototype;
InternalSecureContext.prototype.constructor = SecureContext;
function createSecureContext(options) {
  if (options instanceof InternalSecureContext)
    return options;
  return newSecureContext(options, !1);
}
var ksecureContext = Symbol("ksecureContext"), kcheckServerIdentity = Symbol("kcheckServerIdentity"), ksession = Symbol("ksession"), kservername = Symbol("kservername"), krenegotiationDisabled = Symbol("renegotiationDisabled"), buntls = Symbol.for("::buntls::"), kNativeSecureContextCtor = Symbol.for("::buntlsnativesecurecontextctor::"), kUpgradeServerTLS = Symbol.for("::bunUpgradeServerTLS::");
function defaultSessionIdContext() {
  let digest = Bun.CryptoHasher.hash("sha1", ArrayPrototypeJoin.call(process.argv, " "), "hex");
  return StringPrototypeSlice.call(digest, 0, 32);
}
function takeServerCallbacks(target, options) {
  let sniCallback = options.SNICallback;
  if (sniCallback)
    validateFunction(sniCallback, "options.SNICallback"), target._SNICallback = sniCallback;
  let alpnCallback = options.ALPNCallback;
  if (alpnCallback) {
    if (validateFunction(alpnCallback, "options.ALPNCallback"), options.ALPNProtocols)
      throw $ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS();
    target._ALPNCallback = alpnCallback;
  }
}
function TLSSocket(socket, options) {
  this[kAcceptedTLS] = null, this[ksecureContext] = void 0, this.ALPNProtocols = void 0, this[kcheckServerIdentity] = void 0, this[ksession] = void 0, this[kservername] = void 0, this.alpnProtocol = null, this._secureEstablished = !1, this._rejectUnauthorized = !1, this._securePending = !0, this._newSessionPending = void 0, this._controlReleased = !1, this.secureConnecting = !1, this._SNICallback = void 0, this.servername = void 0, this.authorized = !1, this.authorizationError = null, this[krenegotiationDisabled] = void 0, this.encrypted = !0;
  let isDuplex = socket instanceof Duplex, isOtherStream = !isDuplex && !!socket && hasStreamMethods(socket);
  if (!isDuplex && !isOtherStream && socket && (options !== void 0 || socket instanceof EventEmitter))
    throw $ERR_INVALID_ARG_TYPE("socket", "Duplex", socket);
  let isNetSocketOrDuplex = isDuplex || isOtherStream;
  if (isNetSocketOrDuplex)
    options = { ...options, allowHalfOpen: socket.allowHalfOpen, onread: null };
  else {
    options = options || socket || {};
    let wrapped = options.socket;
    if (wrapped instanceof Duplex || wrapped && hasStreamMethods(wrapped))
      options = { ...options, allowHalfOpen: wrapped.allowHalfOpen, onread: null };
  }
  this._rejectUnauthorized = !!options.rejectUnauthorized, NetSocket.call(this, options.readable === void 0 && options.writable === void 0 && options.typeOfService === void 0 ? options : { ...options, readable: void 0, writable: void 0, typeOfService: void 0 }), this.on("error", this._tlsError);
  let isServer = !!options.isServer;
  if (this.isServer = isServer, this._requestCert = !!options.requestCert || !isServer, isServer)
    takeServerCallbacks(this, options);
  let { ALPNProtocols, secureContext } = options;
  if (ALPNProtocols) {
    if (convertALPNProtocols(ALPNProtocols, this), this.ALPNProtocols === void 0 && typeof ALPNProtocols !== "string" && !isAnyArrayBuffer(ALPNProtocols))
      throw TypeError("Must give a Buffer as first argument");
  }
  if (secureContext) {
    if (!(secureContext.context instanceof NativeSecureContext))
      throw $ERR_TLS_INVALID_CONTEXT("context must be a SecureContext");
    let ciphers = options.ciphers;
    if (ciphers)
      validateString(ciphers, "options.ciphers"), checkCipherMatch(ciphers);
  }
  if (this[ksecureContext] = secureContext || newSecureContext(options, !0, !0), !secureContext)
    this[kservername] = options.servername;
  this.secureConnecting = !0;
  let checkServerIdentityOption = options.checkServerIdentity;
  if (checkServerIdentityOption !== void 0)
    validateFunction(checkServerIdentityOption, "options.checkServerIdentity");
  if (this[kcheckServerIdentity] = checkServerIdentityOption || checkServerIdentity, this[ksession] = options.session || null, isNetSocketOrDuplex)
    if (isServer)
      this[kUpgradeServerTLS](socket, this[buntls](null));
    else {
      this._rejectUnauthorized = ObjectPrototypeHasOwnProperty.call(options, "rejectUnauthorized") ? options.rejectUnauthorized !== !1 : !getAllowUnauthorized(), this[kStandaloneWrap] = !0, this[kUpgradeClientTLS](socket, options.servername);
      let handle = this._handle;
      if (handle)
        handle._parentWrap = this;
    }
}
$toClass(TLSSocket, "TLSSocket", NetSocket);
var kSSLShim = Symbol("kSSLShim");
Object.defineProperty(TLSSocket.prototype, "ssl", {
  configurable: !0,
  enumerable: !1,
  get() {
    if (this.destroyed)
      return null;
    let shim = this[kSSLShim];
    if (!shim) {
      let sock = this;
      shim = this[kSSLShim] = {
        verifyError() {
          return sock[kVerifyError] ?? null;
        },
        get fd() {
          return sock._handle?.fd;
        }
      };
    }
    return shim;
  },
  set(value) {
    Object.defineProperty(this, "ssl", { value, writable: !0, enumerable: !1, configurable: !0 });
  }
});
TLSSocket.prototype._tlsError = function _tlsError(err) {
  if (this.emit("_tlsError", err), this._controlReleased)
    return err;
  return null;
};
TLSSocket.prototype._emitTLSError = function _emitTLSError(err) {
  let e = this._tlsError(err);
  if (e)
    this.emit("error", e);
};
TLSSocket.prototype._releaseControl = function _releaseControl() {
  if (this._controlReleased)
    return !1;
  return this._controlReleased = !0, this.removeListener("error", this._tlsError), !0;
};
TLSSocket.prototype._destroySSL = function _destroySSL() {
  this.secureConnecting = !1, this._secureEstablished = !1;
};
TLSSocket.prototype._start = function _start() {};
TLSSocket.prototype._final = function _final(callback) {
  if (this.secureConnecting && this[kPreHandshakeWrite])
    return this.once(kSecureConnectDone, NetSocket.prototype._final.bind(this, callback));
  return NetSocket.prototype._final.call(this, callback);
};
TLSSocket.prototype.getSession = function getSession() {
  return this._handle?.getSession?.();
};
TLSSocket.prototype.getEphemeralKeyInfo = function getEphemeralKeyInfo() {
  let info = this._handle?.getEphemeralKeyInfo?.();
  if (info == null)
    return info;
  return { type: info.type, name: info.name, size: info.size };
};
TLSSocket.prototype.getCipher = function getCipher() {
  return this._handle?.getCipher?.();
};
TLSSocket.prototype.getSharedSigalgs = function getSharedSigalgs() {
  return this._handle?.getSharedSigalgs?.();
};
TLSSocket.prototype.getProtocol = function getProtocol() {
  return this._handle?.getTLSVersion?.() ?? null;
};
TLSSocket.prototype.getFinished = function getFinished() {
  return this._handle?.getTLSFinishedMessage?.() || void 0;
};
TLSSocket.prototype.getPeerFinished = function getPeerFinished() {
  return this._handle?.getTLSPeerFinishedMessage?.() || void 0;
};
TLSSocket.prototype.isSessionReused = function isSessionReused() {
  return this._handle?.isSessionReused?.() ?? !1;
};
TLSSocket.prototype.renegotiate = function renegotiate(options, callback) {
  if (options === null || typeof options !== "object")
    throw $ERR_INVALID_ARG_TYPE("options", "object", options);
  if (callback !== void 0)
    validateFunction(callback, "callback");
  if (this.destroyed)
    return;
  if (this[krenegotiationDisabled]) {
    let error = $ERR_TLS_RENEGOTIATION_DISABLED();
    if (typeof callback === "function")
      process.nextTick(callback, error);
    return !1;
  }
  let socket = this._handle;
  if (!socket)
    return;
  let requestCert = !!this._requestCert, rejectUnauthorized = !!this._rejectUnauthorized, { requestCert: requestCertOption, rejectUnauthorized: rejectUnauthorizedOption } = options;
  if (requestCertOption !== void 0)
    requestCert = !!requestCertOption;
  if (rejectUnauthorizedOption !== void 0)
    rejectUnauthorized = !!rejectUnauthorizedOption;
  if (requestCert !== this._requestCert || rejectUnauthorized !== this._rejectUnauthorized)
    socket.setVerifyMode?.(requestCert, rejectUnauthorized), this._requestCert = requestCert, this._rejectUnauthorized = rejectUnauthorized;
  let error = $ERR_TLS_RENEGOTIATION_UNSUPPORTED();
  if (typeof callback === "function")
    process.nextTick(callback, error);
  return !1;
};
TLSSocket.prototype.disableRenegotiation = function disableRenegotiation() {
  return this[krenegotiationDisabled] = !0, this._handle?.disableRenegotiation?.();
};
TLSSocket.prototype.getTLSTicket = function getTLSTicket() {
  return this._handle?.getTLSTicket?.();
};
TLSSocket.prototype[kNativeSecureContextCtor] = NativeSecureContext;
TLSSocket.prototype.setKeyCert = function setKeyCert(context) {
  let ctx = context?.context ? context : newSecureContext(context, !0);
  if (this.isServer)
    this._handle?.setKeyCert?.(ctx.context);
};
TLSSocket.prototype.exportKeyingMaterial = function exportKeyingMaterial(length, label, context) {
  if (validateUint32(length, "length", !0), validateString(label, "label"), context !== void 0)
    validateBuffer(context, "context");
  if (!this._secureEstablished)
    throw $ERR_TLS_INVALID_STATE();
  if (context)
    return this._handle?.exportKeyingMaterial?.(length, label, context);
  return this._handle?.exportKeyingMaterial?.(length, label);
};
TLSSocket.prototype.setMaxSendFragment = function setMaxSendFragment(size) {
  return validateInt32(size, "size"), this._handle?.setMaxSendFragment?.(size) || !1;
};
TLSSocket.prototype.enableTrace = function enableTrace() {};
TLSSocket.prototype.setServername = function setServername(name) {
  if (validateString(name, "name"), this.isServer)
    throw $ERR_TLS_SNI_FROM_SERVER();
  this[kservername] = name, this.servername = name, this._handle?.setServername?.(name);
};
TLSSocket.prototype.setSession = function setSession(session) {
  if (this[ksession] = session, typeof session === "string")
    session = Buffer.from(session, "latin1");
  return this._handle?.setSession?.(session);
};
TLSSocket.prototype.getPeerCertificate = function getPeerCertificate(detailed) {
  let handle = this._handle;
  if (handle)
    return (arguments.length < 1 ? handle.getPeerCertificate?.() : handle.getPeerCertificate?.(!detailed)) || {};
  return null;
};
TLSSocket.prototype.getCertificate = function getCertificate() {
  let handle = this._handle;
  if (!handle)
    return null;
  return handle.getCertificate?.() || {};
};
TLSSocket.prototype.getPeerX509Certificate = function getPeerX509Certificate() {
  let cert = this.getPeerCertificate(!0);
  if (!cert || !cert.raw)
    return this._handle?.getPeerX509Certificate?.();
  let { X509Certificate } = require("crypto"), seen = /* @__PURE__ */ new Map, toX509 = (chainCert) => {
    if (!chainCert || !chainCert.raw)
      return;
    let cached = seen.get(chainCert);
    if (cached)
      return cached;
    let x509 = new X509Certificate(chainCert.raw);
    seen.set(chainCert, x509);
    let issuerCertificate = chainCert.issuerCertificate;
    if (issuerCertificate && issuerCertificate !== chainCert) {
      let issuer = toX509(issuerCertificate);
      if (issuer)
        Object.defineProperty(x509, "issuerCertificate", {
          __proto__: null,
          value: issuer,
          configurable: !0,
          enumerable: !1
        });
    }
    return x509;
  };
  return toX509(cert);
};
TLSSocket.prototype.getX509Certificate = function getX509Certificate() {
  return this._handle?.getX509Certificate?.();
};
TLSSocket.prototype[buntls] = function(host) {
  let ctx = this[ksecureContext], servername = this.servername || this[kservername];
  if (servername == null)
    servername = host && !net.isIP(host) ? host : "";
  return {
    ALPNProtocols: this.ALPNProtocols,
    checkServerIdentity: this[kcheckServerIdentity],
    builtinCheckServerIdentity: checkServerIdentity,
    session: this[ksession],
    rejectUnauthorized: this._rejectUnauthorized,
    requestCert: this._requestCert,
    secureContext: ctx?.context,
    servername,
    serverName: sniName(servername)
  };
};
function SNICallback(servername, callback) {
  callback(null, selectServerName(this.server[kSNIContexts], servername));
}
function Server(options, secureConnectionListener) {
  if (!(this instanceof Server))
    return new Server(options, secureConnectionListener);
  if (typeof options === "function")
    secureConnectionListener = options, options = {};
  else if (options != null && typeof options !== "object")
    throw $ERR_INVALID_ARG_TYPE("options", "object", options);
  if (options != null)
    takeServerCallbacks(this, options);
  NetServer.apply(this, [options]), this.key = void 0, this.cert = void 0, this.ca = void 0, this.crl = void 0, this.allowPartialTrustChain = void 0, this.sessionIdContext = void 0, this.sessionTimeout = void 0, this.ticketKeys = void 0, this.sigalgs = void 0, this.ecdhCurve = void 0, this.passphrase = void 0, this.secureOptions = void 0;
  let serverOptions = options instanceof InternalSecureContext ? void 0 : options;
  if (this._requestCert = serverOptions?.requestCert === !0 ? !0 : void 0, this._rejectUnauthorized = serverOptions?.rejectUnauthorized !== !1, this.servername = void 0, this.ALPNProtocols = void 0, serverOptions?.ALPNProtocols)
    convertALPNProtocols(serverOptions.ALPNProtocols, this);
  this._sharedCreds = void 0;
  let contexts = this[kSNIContexts] = /* @__PURE__ */ new Map;
  this.addContext = function(hostname, context) {
    if (!hostname)
      throw $ERR_TLS_REQUIRED_SERVER_NAME();
    if (typeof hostname !== "string")
      throw TypeError("hostname must be a string");
    if (!(context instanceof InternalSecureContext))
      context = newSecureContext(context, !0);
    let handle = this._handle;
    if (handle)
      addServerName(handle, hostname, context.context);
    contexts.delete(hostname), contexts.set(hostname, context);
  };
  let listenerContext, contextOptions = { __proto__: null };
  this.setSecureContext = function(options) {
    let isContext = options instanceof InternalSecureContext, given = isContext ? {} : options, staged = contextOptions;
    if (given) {
      given = readSecureContextOptions(given), given.pfx ||= void 0, given.key ||= void 0, given.passphrase ||= void 0, given.cert ||= void 0, given.clientCertEngine ||= void 0, given.ca ||= void 0, given.minVersion ||= void 0, given.maxVersion ||= void 0, given.secureProtocol ||= void 0, given.crl ||= void 0, given.ciphers ||= void 0, given.secureOptions ||= void 0, given.sessionIdContext ||= void 0, given.sessionTimeout ||= void 0, given.ticketKeys ||= void 0, given.servername ||= void 0, validateContextOptions(given, !0), given = processPfxOptions(given);
      let ca = given.ca, pfxExtraCAs = given._pfxExtraCACerts;
      if (pfxExtraCAs?.length)
        ca ??= getTLSDefaultCA(), ca = ca == null ? pfxExtraCAs : Array.isArray(ca) ? [...ca, ...pfxExtraCAs] : [ca, ...pfxExtraCAs];
      let secureOptions = given.secureOptions || 0;
      if (given.honorCipherOrder !== !1)
        secureOptions |= SSL_OP_CIPHER_SERVER_PREFERENCE;
      staged = {
        __proto__: null,
        key: given.key,
        cert: given.cert,
        ca,
        crl: given.crl,
        allowPartialTrustChain: !!given.allowPartialTrustChain,
        sessionIdContext: given.sessionIdContext ?? defaultSessionIdContext(),
        sessionTimeout: given.sessionTimeout,
        ticketKeys: given.ticketKeys || this.ticketKeys,
        sigalgs: given.sigalgs,
        ecdhCurve: given.ecdhCurve,
        passphrase: given.passphrase,
        servername: given.servername,
        secureOptions,
        ciphers: given.ciphers,
        secureProtocol: given.secureProtocol,
        minVersion: given.minVersion,
        maxVersion: given.maxVersion
      };
    }
    let own = new InternalSecureContext({
      ...given,
      pfx: void 0,
      _pfxExtraCACerts: void 0,
      ...staged,
      requestCert: this._requestCert === !0,
      rejectUnauthorized: this._rejectUnauthorized
    });
    if (listenerContext = own.context, given) {
      let handle = this._handle;
      if (handle)
        setListenerSecureContext(handle, listenerContext);
      contextOptions = staged, ObjectAssign(this, staged);
    }
    this._sharedCreds = isContext ? options : own;
  }, this[buntls] = function(host) {
    return [
      {
        serverName: sniName(this.servername || host || "localhost"),
        secureContext: listenerContext,
        rejectUnauthorized: this._rejectUnauthorized,
        requestCert: this._requestCert,
        ALPNProtocols: this.ALPNProtocols,
        contexts
      },
      TLSSocket
    ];
  }, this.setSecureContext(options ?? {}), maybeWarnAboutExtraCACerts();
  let handshakeTimeout = options && options.handshakeTimeout || 120000;
  if (validateNumber(handshakeTimeout, "options.handshakeTimeout"), this._handshakeTimeout = handshakeTimeout, this.on("connection", (socket) => {
    if (!socket)
      return;
    if (socket[kAcceptedTLS] === this) {
      socket[kAcceptedTLS] = null;
      return;
    }
    let wrapped = new TLSSocket(socket, {
      secureContext: this._sharedCreds,
      isServer: !0,
      requestCert: this._requestCert,
      rejectUnauthorized: this._rejectUnauthorized,
      SNICallback: this._SNICallback ?? (contexts.size ? SNICallback : void 0),
      ALPNProtocols: this.ALPNProtocols,
      ALPNCallback: this._ALPNCallback
    });
    wrapped.server = this, wrapped._requestCert = this._requestCert, wrapped._rejectUnauthorized = this._rejectUnauthorized, this[kArmHandshakeTimeout](wrapped);
  }), secureConnectionListener)
    this.on("secureConnection", secureConnectionListener);
}
$toClass(Server, "Server", NetServer);
Server.prototype[kNativeSecureContextCtor] = NativeSecureContext;
Server.prototype.getTicketKeys = function getTicketKeys() {
  return this._sharedCreds.context.getTicketKeys();
};
Server.prototype.setTicketKeys = function setTicketKeys(keys) {
  if (!isArrayBufferView(keys))
    throw $ERR_INVALID_ARG_TYPE("buffer", ["Buffer", "TypedArray", "DataView"], keys);
  if (keys.byteLength !== 48)
    throw $ERR_INTERNAL_ASSERTION("Session ticket keys must be a 48-byte buffer" + kInternalAssertionSuffix);
  this._sharedCreds.context.setTicketKeys(keys);
};
function createServer(options, connectionListener) {
  return new Server(options, connectionListener);
}
var DEFAULT_ECDH_CURVE = "auto", DEFAULT_MIN_VERSION = "TLSv1.2", DEFAULT_MAX_VERSION = "TLSv1.3";
{
  let execArgv = process.execArgv, hasFlag = (flag) => execArgv.includes(flag);
  if (hasFlag("--tls-min-v1.0"))
    DEFAULT_MIN_VERSION = "TLSv1";
  else if (hasFlag("--tls-min-v1.1"))
    DEFAULT_MIN_VERSION = "TLSv1.1";
  else if (hasFlag("--tls-min-v1.2"))
    DEFAULT_MIN_VERSION = "TLSv1.2";
  else if (hasFlag("--tls-min-v1.3"))
    DEFAULT_MIN_VERSION = "TLSv1.3";
  if (hasFlag("--tls-max-v1.3"))
    DEFAULT_MAX_VERSION = "TLSv1.3";
  else if (hasFlag("--tls-max-v1.2"))
    DEFAULT_MAX_VERSION = "TLSv1.2";
}
function normalizeConnectArgs(listArgs) {
  let args = net._normalizeArgs(listArgs);
  if (listArgs[1] !== null && typeof listArgs[1] === "object")
    ObjectAssign(args[0], listArgs[1]);
  else if (listArgs[2] !== null && typeof listArgs[2] === "object")
    ObjectAssign(args[0], listArgs[2]);
  return args;
}
function connect(...args) {
  let normal = normalizeConnectArgs(args), options = normal[0], servername = options.servername, allowUnauthorized = getAllowUnauthorized();
  if (options.checkServerIdentity === void 0 && ObjectPrototypeHasOwnProperty.call(options, "checkServerIdentity"))
    validateFunction(void 0, "options.checkServerIdentity");
  if (ObjectPrototypeHasOwnProperty.call(options, "minDHSize"))
    validateNumber(options.minDHSize, "options.minDHSize", 1);
  if (servername && net.isIP(servername))
    throw $ERR_INVALID_ARG_VALUE("options.servername", servername, "Setting the TLS ServerName to an IP address is not permitted.");
  let rejectUnauthorized = ObjectPrototypeHasOwnProperty.call(options, "rejectUnauthorized") ? options.rejectUnauthorized !== !1 : !allowUnauthorized, connectOptions = {
    checkServerIdentity,
    ...options,
    ALPNProtocols: options.ALPNProtocols,
    rejectUnauthorized,
    isServer: !1
  };
  if (!ObjectPrototypeHasOwnProperty.call(options, "ciphers") || connectOptions.ciphers == null)
    connectOptions.ciphers = getDefaultCiphers();
  normal[0] = connectOptions;
  let createContext = tlsExports.createSecureContext;
  if (createContext !== createSecureContext && !connectOptions.secureContext)
    connectOptions.secureContext = createContext(connectOptions);
  let tlssock = new TLSSocket(connectOptions);
  tlssock._releaseControl();
  let timeout = options.timeout;
  if (timeout)
    tlssock.setTimeout(timeout);
  if (!options.socket)
    tlssock.once("connect", onConnectStart);
  try {
    return tlssock.connect(normal);
  } catch (error) {
    if (!options.handle)
      tlssock.destroy();
    throw error;
  }
}
function onConnectStart() {
  firstFlightBeforeFin(this._handle);
}
function getCiphers() {
  let ciphers = ["tls_aes_128_gcm_sha256", "tls_aes_256_gcm_sha384", "tls_chacha20_poly1305_sha256"];
  for (let name of getValidCiphersSet())
    ArrayPrototypePush.call(ciphers, StringPrototypeToLowerCase.call(name));
  return ArrayPrototypeSort.call(ciphers);
}
function convertProtocols(protocols) {
  let lens = Array(protocols.length), buff = Buffer.allocUnsafe(ArrayPrototypeReduce.call(protocols, (p, c, i) => {
    let len = Buffer.byteLength(c);
    if (len > 255) {
      let err = RangeError(`The byte length of the protocol at index ${i} exceeds the maximum length. It must be <= 255. Received ${len}`);
      throw err.code = "ERR_OUT_OF_RANGE", err;
    }
    return lens[i] = len, p + 1 + len;
  }, 0)), offset = 0;
  for (let i = 0, c = protocols.length;i < c; i++)
    buff[offset++] = lens[i], buff.write(protocols[i], offset), offset += lens[i];
  return buff;
}
function convertALPNProtocols(protocols, out) {
  if (Array.isArray(protocols))
    out.ALPNProtocols = convertProtocols(protocols);
  else if (isArrayBufferView(protocols))
    out.ALPNProtocols = Buffer.from(protocols.buffer.slice(protocols.byteOffset, protocols.byteOffset + protocols.byteLength));
}
var bundledRootCertificates;
function cacheBundledRootCertificates() {
  return bundledRootCertificates ||= getBundledRootCertificates(), bundledRootCertificates;
}
var defaultCACertificates;
function cacheDefaultCACertificates() {
  if (defaultCACertificates)
    return defaultCACertificates;
  defaultCACertificates = [];
  let types = getDefaultCACertificateTypes();
  for (let i = 0;i < types.length; ++i) {
    let certs = getCACertificates(types[i]);
    for (let j = 0;j < certs.length; ++j)
      ArrayPrototypePush.call(defaultCACertificates, certs[j]);
  }
  if (ArrayPrototypeIncludes.call(types, "bundled")) {
    let certs = getOpenSSLDefaultCertificates();
    for (let i = 0;i < certs.length; ++i)
      if (!ArrayPrototypeIncludes.call(defaultCACertificates, certs[i]))
        ArrayPrototypePush.call(defaultCACertificates, certs[i]);
  }
  return ObjectFreeze(defaultCACertificates), defaultCACertificates;
}
var systemCACertificates;
function cacheSystemCACertificates() {
  return systemCACertificates ||= getSystemCACertificates(), systemCACertificates;
}
var extraCACertificates;
function cacheExtraCACertificates() {
  return extraCACertificates ||= getExtraCACertificates(), extraCACertificates;
}
function setDefaultCACertificates(certs) {
  if (!$isArray(certs)) {
    let received;
    if (certs === null)
      received = "null";
    else if (typeof certs === "object")
      received = `an instance of ${certs.constructor?.name ?? "Object"}`;
    else if (typeof certs === "string")
      received = `type string ('${certs}')`;
    else
      received = `type ${typeof certs} (${String(certs)})`;
    let error = TypeError(`The "certs" argument must be an instance of Array. Received ${received}`);
    throw error.code = "ERR_INVALID_ARG_TYPE", error;
  }
  let snapshot = [];
  for (let i = 0;i < certs.length; i++) {
    let cert = certs[i];
    if (typeof cert !== "string" && !isArrayBufferView(cert))
      throw $ERR_INVALID_ARG_TYPE(`certs[${i}]`, "string or an instance of ArrayBufferView", cert);
    snapshot.push(cert);
  }
  let normalized = parseCACertificates(snapshot);
  if (normalized.length === 0 && snapshot.length > 0)
    throw $ERR_CRYPTO_OPERATION_FAILED("No valid certificates found in the provided array");
  setTLSDefaultCA(normalized);
}
function getCACertificates(type = "default") {
  switch (validateString(type, "type"), type) {
    case "default":
      return getTLSDefaultCA() ?? cacheDefaultCACertificates();
    case "bundled":
      return cacheBundledRootCertificates();
    case "system":
      return cacheSystemCACertificates();
    case "extra":
      return cacheExtraCACertificates();
    default:
      throw $ERR_INVALID_ARG_VALUE("type", type);
  }
}
function getDefaultCiphers() {
  let ciphers = getTLSDefaultCiphers();
  return `TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256${ciphers ? ":" + ciphers : ""}`;
}
var tlsExports = {
  CLIENT_RENEG_LIMIT: 3,
  CLIENT_RENEG_WINDOW: 600,
  connect,
  convertALPNProtocols,
  createSecureContext,
  createServer,
  get DEFAULT_CIPHERS() {
    return getDefaultCiphers();
  },
  set DEFAULT_CIPHERS(value) {
    if (value)
      validateString(value, "value.ciphers"), checkCipherMatch(value), value = stripTls13CipherNames(value).cipherList, newNativeSecureContext({ ciphers: value });
    setTLSDefaultCiphers(value);
  },
  get DEFAULT_ECDH_CURVE() {
    return DEFAULT_ECDH_CURVE;
  },
  set DEFAULT_ECDH_CURVE(value) {
    DEFAULT_ECDH_CURVE = value;
  },
  get DEFAULT_MAX_VERSION() {
    return DEFAULT_MAX_VERSION;
  },
  set DEFAULT_MAX_VERSION(value) {
    DEFAULT_MAX_VERSION = value;
  },
  get DEFAULT_MIN_VERSION() {
    return DEFAULT_MIN_VERSION;
  },
  set DEFAULT_MIN_VERSION(value) {
    DEFAULT_MIN_VERSION = value;
  },
  getCiphers,
  setDefaultCACertificates,
  parseCertString,
  SecureContext,
  Server,
  TLSSocket,
  checkServerIdentity,
  get rootCertificates() {
    return cacheBundledRootCertificates();
  },
  getCACertificates
};
Object.defineProperty(tlsExports, "rootCertificates", { configurable: !1 });
var in_default = tlsExports;
module.exports = in_default;

// From src/js/node/tls.ts:
// https://github.com/Jarred-Sumner/uSockets/blob/fafc241e8664243fc0c51d69684d5d02b9805134/src/crypto/openssl.cpp#L519-L523
