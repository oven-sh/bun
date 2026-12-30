// What the compiler reads in place of src/js/node/https.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 67a9cf56fec8c485bbe0a09ab71cad836eb6403abfaca8ae174ee19bc4938b30.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// Hardcoded module "node:https"
// The client portions (Agent, request, get) are a port of Node.js's lib/https.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js
// Loads node:_http_server, which fills httpServerParts.
require("node:http");
const { ClientRequest } = require("node:_http_client");
const { Agent: HttpAgent } = require("node:_http_agent");
const { isIP } = require("internal/net/isIP");
const { isURL, urlToHttpOptions } = require("internal/url");
const { kEmptyObject, once } = require("internal/shared");
const { validateObject } = require("internal/validators");
const {
  kProxyConfig,
  checkShouldUseProxy,
  kWaitForProxyTunnel,
  kPerRequestCheckServerIdentity,
  getMaxHTTPHeaderSize,
  isTlsSymbol,
  httpServerParts,
  serverSymbol,
  tlsSymbol,
} = require("internal/http");
const { kSNIContexts } = require("internal/net/symbols");
const buntls = Symbol.for("::buntls::");
const setListenerSecureContext = $bindgen("Listener.bind.ts", "setSecureContext");
const addServerName = $bindgen("Listener.bind.ts", "addServerName");
const { validateHeaderValue } = require("node:_http_common");
const { isAnyArrayBuffer, isDataView } = require("node:util/types");

const ArrayPrototypeShift = Array.prototype.shift;
const ArrayPrototypeJoin = Array.prototype.join;
const ArrayPrototypeMap = Array.prototype.map;
const ObjectAssign = Object.assign;
const ObjectDefineProperties = Object.defineProperties;
const ObjectSetPrototypeOf = Object.setPrototypeOf;
const ReflectDefineProperty = Reflect.defineProperty;
const ArrayPrototypeUnshift = Array.prototype.unshift;
const JSONStringify = JSON.stringify;
const WeakMapPrototypeGet = WeakMap.prototype.get;
const WeakMapPrototypeSet = WeakMap.prototype.set;

type HttpsRequestOptions = import("node:https").RequestOptions & { _defaultAgent?: import("node:https").Agent };

interface ProxyTunnelError extends Error {
  code: "ERR_PROXY_TUNNEL";
  statusCode?: number;
  proxyTunnelTimeout?: number;
}

function request(...args: [input?: unknown, options?: unknown, cb?: unknown]) {
  let options: HttpsRequestOptions = {};

  if (typeof args[0] === "string") {
    const urlStr = ArrayPrototypeShift.$call(args);
    options = urlToHttpOptions(new URL(urlStr));
  } else if (isURL(args[0])) {
    options = urlToHttpOptions(ArrayPrototypeShift.$call(args));
  }

  if (args[0] && typeof args[0] !== "function") {
    ObjectAssign.$call(null, options, ArrayPrototypeShift.$call(args));
  }

  options._defaultAgent = https.globalAgent;
  ArrayPrototypeUnshift.$call(args, options);

  return new ClientRequest(...(args as any));
}

function get(input, options, cb) {
  const req = request(input, options, cb);
  req.end();
  return req;
}

// HTTPS agents.
// See ProxyConfig in internal/http.ts for how the connection should be handled
// when the agent is configured to use a proxy server. Port of Node.js's
// getTunnelConfigForProxiedHttps() and establishTunnel():
// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js
function getTunnelConfigForProxiedHttps(agent, reqOptions) {
  if (agent[kProxyConfig] === undefined || agent[kProxyConfig] === null) {
    return null;
  }
  if ((reqOptions.protocol || agent.protocol) !== "https:") {
    return null;
  }
  const shouldUseProxy = checkShouldUseProxy(agent[kProxyConfig], reqOptions);
  $debug(`getTunnelConfigForProxiedHttps should use proxy for ${reqOptions.host}:${reqOptions.port}:`, shouldUseProxy);
  if (shouldUseProxy === false || shouldUseProxy === null || shouldUseProxy === undefined) {
    return null;
  }
  const { auth } = agent[kProxyConfig];
  // The request is a HTTPS request, assemble the payload for establishing the tunnel.
  const ipType = isIP(reqOptions.host);
  // The request target must put IPv6 address in square brackets.
  // Here reqOptions is already processed by urlToHttpOptions so we'll add them back if necessary.
  // See https://www.rfc-editor.org/rfc/rfc3986#section-3.2.2
  const requestHost = ipType === 6 ? `[${reqOptions.host}]` : reqOptions.host;
  const requestPort = reqOptions.port || agent.defaultPort;
  const endpoint = `${requestHost}:${requestPort}`;
  // The ClientRequest constructor should already have validated the host and the port.
  // When the request options come from a string invalid characters would be stripped away,
  // when it's an object ERR_INVALID_CHAR would be thrown. Validate again in case
  // agent.createConnection() is called with invalid options.
  validateHeaderValue("host", endpoint);

  let payload = `CONNECT ${endpoint} HTTP/1.1\r\n`;
  // The parseProxyConfigFromEnv() method should have already validated the authorization header
  // value.
  if (auth) {
    payload += `proxy-authorization: ${auth}\r\n`;
  }
  if (agent.keepAlive || agent.maxSockets !== Infinity) {
    payload += "proxy-connection: keep-alive\r\n";
  }
  payload += `host: ${endpoint}`;
  payload += "\r\n\r\n";

  const result = {
    __proto__: null,
    proxyTunnelPayload: payload,
    maxHeaderSize: reqOptions.maxHeaderSize || getMaxHTTPHeaderSize(),
    requestOptions: {
      // Options used for the request sent after the tunnel is established.
      __proto__: null,
      // Dead today (the spread below always carries a servername set by
      // normalizeServerName), kept for upstream parity - parenthesized so the
      // fallback reads as intended if it ever becomes live. Upstream parses
      // this as `(servername || ipType) ? undefined : host`.
      servername: reqOptions.servername || (ipType ? undefined : reqOptions.host),
      ...reqOptions,
    },
  };
  return result;
}

function establishTunnel(agent, socket, tunnelConfig, afterSocket) {
  const { proxyTunnelPayload, maxHeaderSize } = tunnelConfig;
  // Once the tunnel outcome is decided the raw socket belongs to the TLS
  // wrap; stop reading from it and never re-register the readable listener.
  let tunnelDone = false;
  // By default, the socket is in paused mode. Read to look for the 200
  // connection established response.
  function read() {
    let chunk;
    while (tunnelDone === false && (chunk = socket.read()) !== null) {
      if (onProxyData(chunk) !== -1) {
        break;
      }
    }
    if (tunnelDone === false) {
      // once(), not on(): read() re-registers on every incomplete pass, so a
      // persistent listener would double per fragmented response chunk and
      // cleanup()'s single removeListener would leave the extras attached.
      socket.once("readable", read);
    }
  }

  function cleanup() {
    tunnelDone = true;
    socket.removeListener("end", onProxyEnd);
    socket.removeListener("error", onProxyError);
    socket.removeListener("readable", read);
    socket.setTimeout(0); // Clear the timeout for the tunnel establishment.
  }

  function onProxyError(err) {
    $debug("onProxyError", err);
    cleanup();
    afterSocket(err, socket);
  }

  // Read the headers from the chunks and check for the status code. If it fails we
  // clean up the socket and return an error. Otherwise we establish the tunnel.
  let buffer;
  function onProxyData(chunk) {
    $debug("onProxyData", chunk.length);
    buffer = buffer === undefined ? chunk : Buffer.concat([buffer, chunk], buffer.length + chunk.length);
    const headerEndIndex = buffer.indexOf("\r\n\r\n");
    const headerLength = headerEndIndex === -1 ? buffer.length : headerEndIndex + 4;
    if (headerLength > maxHeaderSize) {
      $debug(`Proxy response headers exceed ${maxHeaderSize} bytes, cleaning up`);
      cleanup();
      afterSocket($ERR_PROXY_TUNNEL(`Proxy response headers exceeded ${maxHeaderSize} bytes`), socket);
      return headerLength;
    }
    if (headerEndIndex === -1) return headerEndIndex;
    const statusLine = buffer.subarray(0, buffer.indexOf("\r\n")).toString();
    const statusCode = statusLine.split(" ")[1];
    if (statusCode !== "200") {
      $debug(`onProxyData receives ${statusCode}, cleaning up`);
      cleanup();
      const targetHost = proxyTunnelPayload.split("\r")[0].split(" ")[1];
      const message = `Failed to establish tunnel to ${targetHost} via ${agent[kProxyConfig].href}: ${statusLine}`;
      const err: ProxyTunnelError = $ERR_PROXY_TUNNEL(message);
      err.statusCode = parseInt(statusCode);
      afterSocket(err, socket);
    } else {
      // https://datatracker.ietf.org/doc/html/rfc9110#CONNECT
      // RFC 9110 says that it can be 2xx but in the real world, proxy clients generally only
      // accepts 200.
      // Proxy servers are not supposed to send anything after the headers - the payload must be
      // be empty. So after this point we will proceed with the tunnel e.g. starting TLS handshake.
      $debug("onProxyData receives 200, establishing tunnel");
      cleanup();

      // Reuse the tunneled socket to perform the TLS handshake with the endpoint,
      // then send the request.
      const { requestOptions } = tunnelConfig;
      tunnelConfig.requestOptions = null;
      requestOptions.socket = socket;
      let tunneledSocket;
      function onTLSHandshakeError(err) {
        $debug("Propagate error event from tunneled socket to tunnel socket");
        afterSocket(err, tunneledSocket);
      }
      function onTLSHandshakeSuccess() {
        $debug("TLS handshake over tunnel succeeded");
        tunneledSocket.removeListener("error", onTLSHandshakeError);
        afterSocket(null, tunneledSocket);
      }
      function onTunneledSocketFree() {
        $debug("Propagate free event from tunneled socket to tunnel socket");
        socket.emit("free");
      }
      // https://github.com/nodejs/node/blob/ada8c5c9f82f620885820a2268e19dbf8a2228d5/lib/https.js#L295-L308
      try {
        tunneledSocket = require("node:tls").connect(requestOptions, onTLSHandshakeSuccess);
      } catch (err) {
        $debug("tls.connect() over tunnel threw", err);
        socket.destroy();
        afterSocket(err, socket);
        return headerEndIndex;
      }
      tunneledSocket.on("free", onTunneledSocketFree);
      tunneledSocket.on("error", onTLSHandshakeError);
      const agentKey = requestOptions._agentKey;
      if (agentKey && !requestOptions[kPerRequestCheckServerIdentity]) {
        // The tunneled socket carries the TLS session with the target; cache
        // it (and evict on close) under the target's agent key.
        tunneledSocket.on("session", onSocketSession.bind(agent, agentKey));
        tunneledSocket.once("close", onSocketClose.bind(agent, agentKey));
      }
    }
    return headerEndIndex;
  }

  function onProxyEnd() {
    cleanup();
    const err = $ERR_PROXY_TUNNEL("Connection to establish proxy tunnel ended unexpectedly");
    afterSocket(err, socket);
  }

  const proxyTunnelTimeout = tunnelConfig.requestOptions.timeout;
  // It may be worth a separate timeout error/event.
  // But it also makes sense to treat the tunnel establishment timeout as
  // a normal timeout for the request.
  function onProxyTimeout() {
    $debug("onProxyTimeout", proxyTunnelTimeout);
    cleanup();
    const err: ProxyTunnelError = $ERR_PROXY_TUNNEL(
      `Connection to establish proxy tunnel timed out after ${proxyTunnelTimeout}ms`,
    );
    err.proxyTunnelTimeout = proxyTunnelTimeout;
    afterSocket(err, socket);
  }

  if (proxyTunnelTimeout && proxyTunnelTimeout > 0) {
    $debug("proxy tunnel setTimeout", proxyTunnelTimeout);
    socket.setTimeout(proxyTunnelTimeout, onProxyTimeout);
  }

  socket.on("error", onProxyError);
  socket.on("end", onProxyEnd);
  socket.write(proxyTunnelPayload);

  read();
}

function createConnection(...args) {
  // XXX: This signature (port, host, options) is different from all the other
  // createConnection() methods. The trailing callback argument is only used
  // by Node.js's proxy tunneling.
  let options;
  if (args[0] !== null && typeof args[0] === "object") {
    options = args[0];
  } else if (args[1] !== null && typeof args[1] === "object") {
    options = { ...args[1] };
  } else if (args[2] === null || typeof args[2] !== "object") {
    options = {};
  } else {
    options = { ...args[2] };
  }
  if (typeof args[0] === "number") {
    options.port = args[0];
  }
  if (typeof args[1] === "string") {
    options.host = args[1];
  }
  let cb;
  const lastArg = args[args.length - 1];
  if (typeof lastArg === "function") {
    cb = lastArg;
  }

  $debug("https createConnection", options);

  const agentKey = options._agentKey;
  const reuseSession = agentKey && !options[kPerRequestCheckServerIdentity];
  if (reuseSession) {
    const session = this._getSession(agentKey);
    if (session) {
      $debug("reuse session for %j", agentKey);
      options = {
        session,
        ...options,
      };
    }
  }

  let socket;
  const tunnelConfig = getTunnelConfigForProxiedHttps(this, options);

  if (tunnelConfig === null) {
    socket = require("node:tls").connect(options);
  } else {
    const connectOptions = {
      ...this[kProxyConfig].proxyConnectionOptions,
    };
    $debug("Create proxy socket", connectOptions);
    const agent = this;
    function onError(err) {
      cleanupAndPropagate(err, socket);
    }
    const proxyTunnelTimeout = tunnelConfig.requestOptions.timeout;
    function onTimeout() {
      const err: ProxyTunnelError = $ERR_PROXY_TUNNEL(
        `Connection to establish proxy tunnel timed out after ${proxyTunnelTimeout}ms`,
      );
      err.proxyTunnelTimeout = proxyTunnelTimeout;
      cleanupAndPropagate(err, socket);
    }
    const cleanupAndPropagate = once(function cleanupAndPropagateImpl(err, currentSocket) {
      $debug("cleanupAndPropagate", err);
      socket.removeListener("error", onError);
      socket.removeListener("timeout", onTimeout);
      // An error occurred during tunnel establishment, in that case just destroy the socket
      // and propagate the error to the callback.

      // Node does not destroy after a status code, and nothing else closes that connection: https://github.com/nodejs/node/blob/v26.3.0/lib/https.js#L389-L393
      if (err && err.code === "ERR_PROXY_TUNNEL") {
        socket.destroy();
      }
      // This error should go to:
      // -> oncreate in Agent.prototype.createSocket
      // -> closure in Agent.prototype.addRequest or Agent.prototype.removeSocket
      if (cb) {
        cb(err, currentSocket);
      }
    });
    function onProxyConnection() {
      socket.removeListener("error", onError);
      establishTunnel(agent, socket, tunnelConfig, cleanupAndPropagate);
    }
    if (this[kProxyConfig].protocol === "http:") {
      socket = require("node:net").connect(connectOptions, onProxyConnection);
    } else {
      socket = require("node:tls").connect(connectOptions, onProxyConnection);
    }

    socket.on("error", onError);
    if (proxyTunnelTimeout) {
      socket.setTimeout(proxyTunnelTimeout, onTimeout);
    }
    socket[kWaitForProxyTunnel] = true;
  }

  if (reuseSession && tunnelConfig === null) {
    // Cache new session for reuse. On the proxy-tunnel path `socket` is the
    // connection to the proxy, not the target - establishTunnel attaches
    // these listeners to the tunneled target socket instead, so the proxy's
    // session is never cached under the target's key.
    socket.on("session", onSocketSession.bind(this, agentKey));

    // Evict session on error
    socket.once("close", onSocketClose.bind(this, agentKey));
  }

  return socket;
}

function onSocketSession(agentKey, session) {
  this._cacheSession(agentKey, session);
}

function onSocketClose(agentKey, err) {
  if (err) this._evictSession(agentKey);
}

function Agent(options): void {
  if (!(this instanceof Agent)) return new Agent(options) as any;

  options = { __proto__: null, ...options };
  options.defaultPort ??= 443;
  options.protocol ??= "https:";
  HttpAgent.$call(this, options);

  this.maxCachedSessions = this.options.maxCachedSessions;
  if (this.maxCachedSessions === undefined) this.maxCachedSessions = 100;

  this._sessionCache = {
    map: {},
    list: [],
  };
  if (USES_THREADS)
    Object.$defineProperty(
      this,
      "_sessionCache",
      require("internal/threads").perThread(() => ({ map: {}, list: [] })),
    );
}
$toClass(Agent, "Agent", HttpAgent);
Agent.prototype.createConnection = createConnection;

// `"" + value` is "[object ...]" for every value but a string, a Buffer, a TypedArray or an array of those.
const poolKeyObjectIds = new WeakMap<object, number>();
let poolKeyObjectCount = 0;
function poolKeyPart(value: unknown): unknown {
  if (typeof value !== "object" || value === null || $isTypedArrayView(value)) return value;
  if ($isArray(value)) return ArrayPrototypeJoin.$call(ArrayPrototypeMap.$call(value, poolKeyPart), ",");
  if (isAnyArrayBuffer(value)) return Buffer.from(value as ArrayBufferLike);
  if (isDataView(value)) {
    const { buffer, byteOffset, byteLength } = value as DataView;
    return Buffer.from(buffer, byteOffset, byteLength);
  }
  // A key entry. Its passphrase only decrypts the pem, so it stays out of the name.
  const { pem } = value as { pem?: unknown };
  if (pem != null) return poolKeyPart(pem);
  // Any other object (a Blob, a BunFile) has no contents to read here: key it by identity.
  return poolKeyOfIdentity(value);
}

function poolKeyOfIdentity(value: object) {
  let id = WeakMapPrototypeGet.$call(poolKeyObjectIds, value);
  if (USES_THREADS && id === undefined) {
    id = require("internal/threads").exclusively(() => {
      let stored = WeakMapPrototypeGet.$call(poolKeyObjectIds, value);
      if (stored === undefined) WeakMapPrototypeSet.$call(poolKeyObjectIds, value, (stored = ++poolKeyObjectCount));
      return stored;
    });
  }
  if (id === undefined) WeakMapPrototypeSet.$call(poolKeyObjectIds, value, (id = ++poolKeyObjectCount));
  return `[object #${id}]`;
}

// getPfxAgentKey() of https://github.com/nodejs/node/commit/9f03017f38 (CVE-2026-56850)
type PfxEntry = { buf?: unknown; passphrase?: unknown } | null | undefined;
function pfxPoolKey(pfx: unknown, passphrase: unknown) {
  let entries: unknown[];
  if ($isArray(pfx)) entries = pfx;
  // Bun also takes one { buf, passphrase } entry outside an array.
  else if ($isObject(pfx) && !$isTypedArrayView(pfx) && (pfx as PfxEntry)!.buf !== undefined) entries = [pfx];
  else return poolKeyPart(pfx);

  let key = "";
  for (let i = 0; i < entries.length; i++) {
    const value = entries[i] as PfxEntry;
    const raw = value?.buf || value;
    const pass = value?.passphrase || passphrase;
    key += `:${poolKeyPart(raw)}:${pass}`;
  }
  return key;
}

/**
 * Gets a unique name for a set of options.
 */
Agent.prototype.getName = function getName(options = kEmptyObject) {
  let name = HttpAgent.prototype.getName.$call(this, options);

  const {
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
    secureContext,
    pskCallback,
  } = options;

  name += ":";
  const caStart = name.length;
  if (ca) name += poolKeyPart(ca);
  const caIsEmpty = ca && name.length === caStart;

  name += ":";
  if (cert) name += poolKeyPart(cert);

  name += ":";
  if (clientCertEngine) name += clientCertEngine;

  name += ":";
  if (ciphers) name += ciphers;

  name += ":";
  if (key) name += poolKeyPart(key);

  name += ":";
  if (pfx) name += pfxPoolKey(pfx, passphrase);

  name += ":";
  if (rejectUnauthorized !== undefined) name += rejectUnauthorized;

  name += ":";
  if (servername && servername !== host) name += servername;

  name += ":";
  if (minVersion) name += minVersion;

  name += ":";
  if (maxVersion) name += maxVersion;

  name += ":";
  if (secureProtocol) name += secureProtocol;

  name += ":";
  if (crl) name += poolKeyPart(crl);

  name += ":";
  if (honorCipherOrder !== undefined) name += honorCipherOrder;

  name += ":";
  if (ecdhCurve) name += ecdhCurve;

  name += ":";
  if (dhparam) name += poolKeyPart(dhparam);

  name += ":";
  if (secureOptions !== undefined) name += secureOptions;

  name += ":";
  if (sessionIdContext) name += sessionIdContext;

  name += ":";
  if (sigalgs) name += JSONStringify(sigalgs);

  name += ":";
  if (privateKeyIdentifier) name += privateKeyIdentifier;

  name += ":";
  if (privateKeyEngine) name += privateKeyEngine;

  // Node's name has no part for these, so a name without them stays Node's name.
  if (certFile) name += `:certFile=${JSONStringify(certFile)}`;
  if (keyFile) name += `:keyFile=${JSONStringify(keyFile)}`;
  if (caFile) name += `:caFile=${JSONStringify(caFile)}`;
  if (allowPartialTrustChain) name += ":allowPartialTrustChain";
  if (secureContext) name += `:secureContext=${poolKeyPart(secureContext)}`;
  if (typeof pskCallback === "function") name += `:pskCallback=${poolKeyOfIdentity(pskCallback)}`;
  // It trusts nothing, so it can't take what the default roots verified.
  if (caIsEmpty) name += ":ca=empty";

  const perRequestCheckServerIdentity = options[kPerRequestCheckServerIdentity];
  if (perRequestCheckServerIdentity) name += `:${perRequestCheckServerIdentity}`;

  return name;
};

Agent.prototype._getSession = function _getSession(key) {
  return this._sessionCache.map[key];
};

Agent.prototype._cacheSession = function _cacheSession(key, session) {
  // Cache is disabled
  if (this.maxCachedSessions === 0) return;

  // Fast case - update existing entry
  const sessionMap = this._sessionCache.map;
  if (sessionMap[key]) {
    sessionMap[key] = session;
    return;
  }

  // Put new entry
  if (this._sessionCache.list.length >= this.maxCachedSessions) {
    const oldKey = this._sessionCache.list.shift();
    $debug("evicting %j", oldKey);
    delete this._sessionCache.map[oldKey];
  }

  this._sessionCache.list.push(key);
  this._sessionCache.map[key] = session;
};

Agent.prototype._evictSession = function _evictSession(key) {
  const index = this._sessionCache.list.indexOf(key);
  if (index === -1) return;

  this._sessionCache.list.splice(index, 1);
  delete this._sessionCache.map[key];
};

const { shouldUseEnvProxy } = require("node:_http_agent");

// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js#L82-L97
function Server(options, requestListener): void {
  if (!(this instanceof Server)) return new Server(options, requestListener) as any;
  if (USES_THREADS || !serverClassLinked) linkServerClass();
  if (typeof options === "function") {
    requestListener = options;
    options = {};
  } else if (options == null) {
    options = {};
  } else {
    validateObject(options, "options");
    // tls.Server gets the caller's own enumerable options, as in Node. What Node reads by name is still found on the caller's object.
    options = { __proto__: options, ...options };
  }
  if (!options.ALPNProtocols && !options.ALPNCallback) {
    // http/1.0 is not defined as a Protocol ID in the IANA registry, so
    // ALPN requests are always answered with http/1.1.
    options.ALPNProtocols = ["http/1.1"];
  }
  httpServerParts.initHttpServer!.$call(this, options, requestListener);
  const optionsALPNProtocols = options.ALPNProtocols;
  if (optionsALPNProtocols) {
    require("node:tls").convertALPNProtocols(optionsALPNProtocols, this);
  }
  this.ALPNCallback = options.ALPNCallback;
  const blockList = options.blockList;
  if (blockList) {
    if (!$bindgen("BlockList.bind.ts", "BlockList").isBlockList(blockList)) {
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", blockList);
    }
    this.blockList = blockList;
  }
  return this;
}
// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js#L115-L122, with the tls.Server link deferred to first use.
$toClass(Server, "Server", require("node:events"));
ObjectDefineProperties(Server.prototype, httpServerParts.serverPrototypeDescriptors!);
// A listener of this class speaks TLS whatever its options hold.
Server.prototype[isTlsSymbol] = true;

let serverClassLinked = false;
function linkServerClass() {
  // A plain flag does not publish the links to another thread.
  if (USES_THREADS && require("internal/threads").exclusively(() => serverClassLinked)) return;
  const TLSServer = require("node:tls").Server;
  ObjectSetPrototypeOf(Server.prototype, TLSServer.prototype);
  ObjectSetPrototypeOf(Server, TLSServer);
  if (USES_THREADS) require("internal/threads").exclusively(() => (serverClassLinked = true));
  else serverClassLinked = true;
}

// Replaces the accessor with a data property. On a frozen `exports` defineProperty returns false and the accessor stays.
function materializeServerExport(value) {
  if (USES_THREADS) $defineIfStillLazy(https, "Server", { value, writable: true, configurable: true }, false);
  else ReflectDefineProperty(https, "Server", { value, writable: true, configurable: true });
  return value;
}

Server.prototype.addContext = function addContext(hostname, context) {
  const tlsServer = this[tlsSymbol];
  // What addServerName() refuses must not be kept for the next listen().
  if (USES_THREADS && this[serverSymbol]) {
    require("internal/threads").checkOwner(this[serverSymbol], "A listening socket");
    if (context instanceof require("node:tls").SecureContext)
      require("internal/threads").checkSecureContext(context.context);
  }
  tlsServer.addContext(hostname, context);
  const handle = this[serverSymbol];
  if (handle) addServerName(handle, hostname, tlsServer[kSNIContexts].$get(hostname).context);
};

Server.prototype.setSecureContext = function setSecureContext(options) {
  validateObject(options, "options");
  const tlsServer = this[tlsSymbol];
  // Inherits, because tls.Server reads each option by name: one that is inherited, a getter or non-enumerable counts, as in Node.
  tlsServer.setSecureContext({ __proto__: options, ...require("internal/tls").ignoredByHttpsServer });
  const handle = this[serverSymbol];
  if (handle) setListenerSecureContext(handle, tlsServer[buntls](null)[0].secureContext);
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
    keepAlive: true,
    scheduling: "lifo",
    timeout: 5000,
    proxyEnv: shouldUseEnvProxy() ? process.env : undefined,
  }),
  get Server() {
    if (USES_THREADS) {
      const before = $hashOfProperty(https, "Server");
      linkServerClass();
      $defineIfStillLazy(https, "Server", { value: Server, writable: true, configurable: true }, before);
      return Server;
    }
    if (!serverClassLinked) linkServerClass();
    return materializeServerExport(Server);
  },
  set Server(value) {
    materializeServerExport(value);
  },
  createServer,
  get,
  request,
};
export default https;
