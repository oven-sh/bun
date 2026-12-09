// From Bun's src/js/node/https by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_PROXY_TUNNEL, $isArray, $isObject, $isTypedArrayView, $natives, $toClass } = require("internal/net-natives");
var http = require("http"), { isIP } = require("internal/bun/net/isIP"), { isURL, urlToHttpOptions } = require("internal/bun/url"), { kEmptyObject, once } = require("internal/bun/shared"), { validateObject } = require("internal/bun/validators"), {
  kProxyConfig,
  checkShouldUseProxy,
  kWaitForProxyTunnel,
  kPerRequestCheckServerIdentity,
  getMaxHTTPHeaderSize,
  isTlsSymbol,
  httpServerParts,
  serverSymbol,
  tlsSymbol
} = require("internal/bun/http"), { kSNIContexts } = require("internal/bun/net/symbols"), buntls = Symbol.for("::buntls::"), setListenerSecureContext = $natives.setSecureContext, addServerName = $natives.addServerName, { validateHeaderValue } = require("_http_common"), { isAnyArrayBuffer, isDataView } = require("util/types"), ArrayPrototypeShift = Array.prototype.shift, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypeMap = Array.prototype.map, { assign: ObjectAssign, defineProperties: ObjectDefineProperties, setPrototypeOf: ObjectSetPrototypeOf } = Object, ReflectDefineProperty = Reflect.defineProperty, ArrayPrototypeUnshift = Array.prototype.unshift, JSONStringify = JSON.stringify, WeakMapPrototypeGet = WeakMap.prototype.get, WeakMapPrototypeSet = WeakMap.prototype.set;
function request(...args) {
  let options = {};
  if (typeof args[0] === "string") {
    let urlStr = ArrayPrototypeShift.call(args);
    options = urlToHttpOptions(new URL(urlStr));
  } else if (isURL(args[0]))
    options = urlToHttpOptions(ArrayPrototypeShift.call(args));
  if (args[0] && typeof args[0] !== "function")
    ObjectAssign.call(null, options, ArrayPrototypeShift.call(args));
  return options._defaultAgent = https.globalAgent, ArrayPrototypeUnshift.call(args, options), new http.ClientRequest(...args);
}
function get(input, options, cb) {
  let req = request(input, options, cb);
  return req.end(), req;
}
function getTunnelConfigForProxiedHttps(agent, reqOptions) {
  if (agent[kProxyConfig] === void 0 || agent[kProxyConfig] === null)
    return null;
  if ((reqOptions.protocol || agent.protocol) !== "https:")
    return null;
  let shouldUseProxy = checkShouldUseProxy(agent[kProxyConfig], reqOptions);
  if (shouldUseProxy === !1 || shouldUseProxy === null || shouldUseProxy === void 0)
    return null;
  let { auth } = agent[kProxyConfig], ipType = isIP(reqOptions.host), requestHost = ipType === 6 ? `[${reqOptions.host}]` : reqOptions.host, requestPort = reqOptions.port || agent.defaultPort, endpoint = `${requestHost}:${requestPort}`;
  validateHeaderValue("host", endpoint);
  let payload = `CONNECT ${endpoint} HTTP/1.1\r
`;
  if (auth)
    payload += `proxy-authorization: ${auth}\r
`;
  if (agent.keepAlive || agent.maxSockets !== 1 / 0)
    payload += `proxy-connection: keep-alive\r
`;
  return payload += `host: ${endpoint}`, payload += `\r
\r
`, {
    __proto__: null,
    proxyTunnelPayload: payload,
    maxHeaderSize: reqOptions.maxHeaderSize || getMaxHTTPHeaderSize(),
    requestOptions: {
      __proto__: null,
      servername: reqOptions.servername || (ipType ? void 0 : reqOptions.host),
      ...reqOptions
    }
  };
}
function establishTunnel(agent, socket, tunnelConfig, afterSocket) {
  let { proxyTunnelPayload, maxHeaderSize } = tunnelConfig, tunnelDone = !1;
  function read() {
    let chunk;
    while (tunnelDone === !1 && (chunk = socket.read()) !== null)
      if (onProxyData(chunk) !== -1)
        break;
    if (tunnelDone === !1)
      socket.once("readable", read);
  }
  function cleanup() {
    tunnelDone = !0, socket.removeListener("end", onProxyEnd), socket.removeListener("error", onProxyError), socket.removeListener("readable", read), socket.setTimeout(0);
  }
  function onProxyError(err) {
    cleanup(), afterSocket(err, socket);
  }
  let buffer;
  function onProxyData(chunk) {
    buffer = buffer === void 0 ? chunk : Buffer.concat([buffer, chunk], buffer.length + chunk.length);
    let headerEndIndex = buffer.indexOf(`\r
\r
`), headerLength = headerEndIndex === -1 ? buffer.length : headerEndIndex + 4;
    if (headerLength > maxHeaderSize)
      return cleanup(), afterSocket($ERR_PROXY_TUNNEL(`Proxy response headers exceeded ${maxHeaderSize} bytes`), socket), headerLength;
    if (headerEndIndex === -1)
      return headerEndIndex;
    let statusLine = buffer.subarray(0, buffer.indexOf(`\r
`)).toString(), statusCode = statusLine.split(" ")[1];
    if (statusCode !== "200") {
      cleanup();
      let message = `Failed to establish tunnel to ${proxyTunnelPayload.split("\r")[0].split(" ")[1]} via ${agent[kProxyConfig].href}: ${statusLine}`, err = $ERR_PROXY_TUNNEL(message);
      err.statusCode = parseInt(statusCode), afterSocket(err, socket);
    } else {
      let onTLSHandshakeError = function(err) {
        afterSocket(err, tunneledSocket);
      }, onTLSHandshakeSuccess = function() {
        tunneledSocket.removeListener("error", onTLSHandshakeError), afterSocket(null, tunneledSocket);
      }, onTunneledSocketFree = function() {
        socket.emit("free");
      };
      cleanup();
      let { requestOptions } = tunnelConfig;
      tunnelConfig.requestOptions = null, requestOptions.socket = socket;
      let tunneledSocket;
      try {
        tunneledSocket = require("tls").connect(requestOptions, onTLSHandshakeSuccess);
      } catch (err) {
        return socket.destroy(), afterSocket(err, socket), headerEndIndex;
      }
      tunneledSocket.on("free", onTunneledSocketFree), tunneledSocket.on("error", onTLSHandshakeError);
      let agentKey = requestOptions._agentKey;
      if (agentKey && !requestOptions[kPerRequestCheckServerIdentity])
        tunneledSocket.on("session", onSocketSession.bind(agent, agentKey)), tunneledSocket.once("close", onSocketClose.bind(agent, agentKey));
    }
    return headerEndIndex;
  }
  function onProxyEnd() {
    cleanup();
    let err = $ERR_PROXY_TUNNEL("Connection to establish proxy tunnel ended unexpectedly");
    afterSocket(err, socket);
  }
  let proxyTunnelTimeout = tunnelConfig.requestOptions.timeout;
  function onProxyTimeout() {
    cleanup();
    let err = $ERR_PROXY_TUNNEL(`Connection to establish proxy tunnel timed out after ${proxyTunnelTimeout}ms`);
    err.proxyTunnelTimeout = proxyTunnelTimeout, afterSocket(err, socket);
  }
  if (proxyTunnelTimeout && proxyTunnelTimeout > 0)
    socket.setTimeout(proxyTunnelTimeout, onProxyTimeout);
  socket.on("error", onProxyError), socket.on("end", onProxyEnd), socket.write(proxyTunnelPayload), read();
}
function createConnection(...args) {
  let options;
  if (args[0] !== null && typeof args[0] === "object")
    options = args[0];
  else if (args[1] !== null && typeof args[1] === "object")
    options = { ...args[1] };
  else if (args[2] === null || typeof args[2] !== "object")
    options = {};
  else
    options = { ...args[2] };
  if (typeof args[0] === "number")
    options.port = args[0];
  if (typeof args[1] === "string")
    options.host = args[1];
  let cb, lastArg = args[args.length - 1];
  if (typeof lastArg === "function")
    cb = lastArg;
  let agentKey = options._agentKey, reuseSession = agentKey && !options[kPerRequestCheckServerIdentity];
  if (reuseSession) {
    let session = this._getSession(agentKey);
    if (session)
      options = {
        session,
        ...options
      };
  }
  let socket, tunnelConfig = getTunnelConfigForProxiedHttps(this, options);
  if (tunnelConfig === null)
    socket = require("tls").connect(options);
  else {
    let onError = function(err) {
      cleanupAndPropagate(err, socket);
    }, onTimeout = function() {
      let err = $ERR_PROXY_TUNNEL(`Connection to establish proxy tunnel timed out after ${proxyTunnelTimeout}ms`);
      err.proxyTunnelTimeout = proxyTunnelTimeout, cleanupAndPropagate(err, socket);
    }, onProxyConnection = function() {
      socket.removeListener("error", onError), establishTunnel(agent, socket, tunnelConfig, cleanupAndPropagate);
    }, connectOptions = {
      ...this[kProxyConfig].proxyConnectionOptions
    }, agent = this, proxyTunnelTimeout = tunnelConfig.requestOptions.timeout, cleanupAndPropagate = once(function cleanupAndPropagateImpl(err, currentSocket) {
      if (socket.removeListener("error", onError), socket.removeListener("timeout", onTimeout), err && err.code === "ERR_PROXY_TUNNEL")
        socket.destroy();
      if (cb)
        cb(err, currentSocket);
    });
    if (this[kProxyConfig].protocol === "http:")
      socket = require("net").connect(connectOptions, onProxyConnection);
    else
      socket = require("tls").connect(connectOptions, onProxyConnection);
    if (socket.on("error", onError), proxyTunnelTimeout)
      socket.setTimeout(proxyTunnelTimeout, onTimeout);
    socket[kWaitForProxyTunnel] = !0;
  }
  if (reuseSession && tunnelConfig === null)
    socket.on("session", onSocketSession.bind(this, agentKey)), socket.once("close", onSocketClose.bind(this, agentKey));
  return socket;
}
function onSocketSession(agentKey, session) {
  this._cacheSession(agentKey, session);
}
function onSocketClose(agentKey, err) {
  if (err)
    this._evictSession(agentKey);
}
function Agent(options) {
  if (!(this instanceof Agent))
    return new Agent(options);
  if (options = { __proto__: null, ...options }, options.defaultPort ??= 443, options.protocol ??= "https:", http.Agent.call(this, options), this.maxCachedSessions = this.options.maxCachedSessions, this.maxCachedSessions === void 0)
    this.maxCachedSessions = 100;
  this._sessionCache = {
    map: {},
    list: []
  };
}
$toClass(Agent, "Agent", http.Agent);
Agent.prototype.createConnection = createConnection;
var poolKeyObjectIds = /* @__PURE__ */ new WeakMap, poolKeyObjectCount = 0;
function poolKeyPart(value) {
  if (typeof value !== "object" || value === null || $isTypedArrayView(value))
    return value;
  if ($isArray(value))
    return ArrayPrototypeJoin.call(ArrayPrototypeMap.call(value, poolKeyPart), ",");
  if (isAnyArrayBuffer(value))
    return Buffer.from(value);
  if (isDataView(value)) {
    let { buffer, byteOffset, byteLength } = value;
    return Buffer.from(buffer, byteOffset, byteLength);
  }
  let { pem } = value;
  if (pem != null)
    return poolKeyPart(pem);
  let id = WeakMapPrototypeGet.call(poolKeyObjectIds, value);
  if (id === void 0)
    WeakMapPrototypeSet.call(poolKeyObjectIds, value, id = ++poolKeyObjectCount);
  return `[object #${id}]`;
}
function pfxPoolKey(pfx, passphrase) {
  let entries;
  if ($isArray(pfx))
    entries = pfx;
  else if ($isObject(pfx) && !$isTypedArrayView(pfx) && pfx.buf !== void 0)
    entries = [pfx];
  else
    return poolKeyPart(pfx);
  let key = "";
  for (let i = 0;i < entries.length; i++) {
    let value = entries[i], raw = value?.buf || value, pass = value?.passphrase || passphrase;
    key += `:${poolKeyPart(raw)}:${pass}`;
  }
  return key;
}
Agent.prototype.getName = function getName(options = kEmptyObject) {
  let name = http.Agent.prototype.getName.call(this, options), {
    ca,
    cert,
    clientCertEngine,
    ciphers,
    key,
    pfx,
    passphrase,
    rejectUnauthorized,
    servername,
    host,
    minVersion,
    maxVersion,
    secureProtocol,
    crl,
    honorCipherOrder,
    ecdhCurve,
    dhparam,
    secureOptions,
    sessionIdContext,
    sigalgs,
    privateKeyIdentifier,
    privateKeyEngine,
    certFile,
    keyFile,
    caFile,
    allowPartialTrustChain,
    secureContext
  } = options;
  name += ":";
  let caStart = name.length;
  if (ca)
    name += poolKeyPart(ca);
  let caIsEmpty = ca && name.length === caStart;
  if (name += ":", cert)
    name += poolKeyPart(cert);
  if (name += ":", clientCertEngine)
    name += clientCertEngine;
  if (name += ":", ciphers)
    name += ciphers;
  if (name += ":", key)
    name += poolKeyPart(key);
  if (name += ":", pfx)
    name += pfxPoolKey(pfx, passphrase);
  if (name += ":", rejectUnauthorized !== void 0)
    name += rejectUnauthorized;
  if (name += ":", servername && servername !== host)
    name += servername;
  if (name += ":", minVersion)
    name += minVersion;
  if (name += ":", maxVersion)
    name += maxVersion;
  if (name += ":", secureProtocol)
    name += secureProtocol;
  if (name += ":", crl)
    name += poolKeyPart(crl);
  if (name += ":", honorCipherOrder !== void 0)
    name += honorCipherOrder;
  if (name += ":", ecdhCurve)
    name += ecdhCurve;
  if (name += ":", dhparam)
    name += poolKeyPart(dhparam);
  if (name += ":", secureOptions !== void 0)
    name += secureOptions;
  if (name += ":", sessionIdContext)
    name += sessionIdContext;
  if (name += ":", sigalgs)
    name += JSONStringify(sigalgs);
  if (name += ":", privateKeyIdentifier)
    name += privateKeyIdentifier;
  if (name += ":", privateKeyEngine)
    name += privateKeyEngine;
  if (certFile)
    name += `:certFile=${JSONStringify(certFile)}`;
  if (keyFile)
    name += `:keyFile=${JSONStringify(keyFile)}`;
  if (caFile)
    name += `:caFile=${JSONStringify(caFile)}`;
  if (allowPartialTrustChain)
    name += ":allowPartialTrustChain";
  if (secureContext)
    name += `:secureContext=${poolKeyPart(secureContext)}`;
  if (caIsEmpty)
    name += ":ca=empty";
  let perRequestCheckServerIdentity = options[kPerRequestCheckServerIdentity];
  if (perRequestCheckServerIdentity)
    name += `:${perRequestCheckServerIdentity}`;
  return name;
};
Agent.prototype._getSession = function _getSession(key) {
  return this._sessionCache.map[key];
};
Agent.prototype._cacheSession = function _cacheSession(key, session) {
  if (this.maxCachedSessions === 0)
    return;
  let sessionMap = this._sessionCache.map;
  if (sessionMap[key]) {
    sessionMap[key] = session;
    return;
  }
  if (this._sessionCache.list.length >= this.maxCachedSessions) {
    let oldKey = this._sessionCache.list.shift();
    delete this._sessionCache.map[oldKey];
  }
  this._sessionCache.list.push(key), this._sessionCache.map[key] = session;
};
Agent.prototype._evictSession = function _evictSession(key) {
  let index = this._sessionCache.list.indexOf(key);
  if (index === -1)
    return;
  this._sessionCache.list.splice(index, 1), delete this._sessionCache.map[key];
};
var { shouldUseEnvProxy } = require("_http_agent");
function Server(options, requestListener) {
  if (!(this instanceof Server))
    return new Server(options, requestListener);
  if (!serverClassLinked)
    linkServerClass();
  if (typeof options === "function")
    requestListener = options, options = {};
  else if (options == null)
    options = {};
  else
    validateObject(options, "options"), options = { __proto__: options, ...options };
  if (!options.ALPNProtocols && !options.ALPNCallback)
    options.ALPNProtocols = ["http/1.1"];
  httpServerParts.initHttpServer.call(this, options, requestListener);
  let optionsALPNProtocols = options.ALPNProtocols;
  if (optionsALPNProtocols)
    require("tls").convertALPNProtocols(optionsALPNProtocols, this);
  this.ALPNCallback = options.ALPNCallback;
  let blockList = options.blockList;
  if (blockList) {
    if (!$natives.BlockList.isBlockList(blockList))
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", blockList);
    this.blockList = blockList;
  }
  return this;
}
$toClass(Server, "Server", require("events"));
ObjectDefineProperties(Server.prototype, httpServerParts.serverPrototypeDescriptors);
Server.prototype[isTlsSymbol] = !0;
var serverClassLinked = !1;
function linkServerClass() {
  let TLSServer = require("tls").Server;
  ObjectSetPrototypeOf(Server.prototype, TLSServer.prototype), ObjectSetPrototypeOf(Server, TLSServer), serverClassLinked = !0;
}
function materializeServerExport(value) {
  return ReflectDefineProperty(https, "Server", { value, writable: !0, configurable: !0 }), value;
}
Server.prototype.addContext = function addContext(hostname, context) {
  let tlsServer = this[tlsSymbol];
  tlsServer.addContext(hostname, context);
  let handle = this[serverSymbol];
  if (handle)
    addServerName(handle, hostname, tlsServer[kSNIContexts].get(hostname).context);
};
Server.prototype.setSecureContext = function setSecureContext(options) {
  validateObject(options, "options");
  let tlsServer = this[tlsSymbol];
  tlsServer.setSecureContext({ __proto__: options, ...require("internal/bun/tls").ignoredByHttpsServer });
  let handle = this[serverSymbol];
  if (handle)
    setListenerSecureContext(handle, tlsServer[buntls](null)[0].secureContext);
};
Server.prototype.getTicketKeys = function getTicketKeys() {
  return this[tlsSymbol].getTicketKeys();
};
Server.prototype.setTicketKeys = function setTicketKeys(keys) {
  this[tlsSymbol].setTicketKeys(keys);
};
function createServer(options, requestListener) {
  return new Server(options, requestListener);
}
var https = {
  Agent,
  globalAgent: new Agent({
    keepAlive: !0,
    scheduling: "lifo",
    timeout: 5000,
    proxyEnv: shouldUseEnvProxy() ? process.env : void 0
  }),
  get Server() {
    if (!serverClassLinked)
      linkServerClass();
    return materializeServerExport(Server);
  },
  set Server(value) {
    materializeServerExport(value);
  },
  createServer,
  get,
  request
}, in_default = https;
module.exports = in_default;

// From src/js/node/https.ts:
// Hardcoded module "node:https"
// The client portions (Agent, request, get) are a port of Node.js's lib/https.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js
