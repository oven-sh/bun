// From Bun's src/js/node/_http_agent by tools/port-node.ts
"use strict";
const { $ERR_INVALID_URL, $natives, $toClass } = require("internal/net-natives");
var EventEmitter = require("events"), {
  parseProxyConfigFromEnv,
  kProxyConfig,
  checkShouldUseProxy,
  kWaitForProxyTunnel,
  kPerRequestCheckServerIdentity
} = require("internal/bun/http"), { getLazy, kEmptyObject, once, builtinChannel } = require("internal/bun/shared"), { validateNumber, validateOneOf, validateString } = require("internal/bun/validators"), { isIP } = require("internal/bun/net/isIP"), { kDestroyOnRead } = require("internal/bun/net/symbols"), handleHasPendingRead = $natives.hasPendingRead, kOnKeylog = Symbol("onkeylog"), kRequestOptions = Symbol("requestOptions"), kRequestAsyncResource = Symbol("requestAsyncResource"), kOwnerFrame = Symbol("ownerFrame"), AsyncContextFrame = require("internal/bun/async_context_frame"), ObjectDefineProperty = Object.defineProperty;
function hasPendingRead(socket) {
  if (socket.connecting)
    return !1;
  return handleHasPendingRead(socket._handle);
}
function freeSocketErrorListener(err) {
  let socket = this;
  socket.destroy(), socket.emit("agentRemove");
}
function Agent(options) {
  if (!(this instanceof Agent))
    return new Agent(options);
  EventEmitter.call(this), this.options = { __proto__: null, ...options };
  let ownerFrame = AsyncContextFrame.currentGraphFrame();
  if (ownerFrame !== void 0)
    ObjectDefineProperty(this, kOwnerFrame, { __proto__: null, value: ownerFrame });
  if (this.defaultPort = this.options.defaultPort || 80, this.protocol = this.options.protocol || "http:", this.options.noDelay === void 0)
    this.options.noDelay = !0;
  this.options.path = null, this.requests = { __proto__: null }, this.sockets = { __proto__: null }, this.freeSockets = { __proto__: null }, this.keepAliveMsecs = this.options.keepAliveMsecs || 1000, this.keepAlive = this.options.keepAlive || !1, this.maxSockets = this.options.maxSockets || Agent.defaultMaxSockets, this.maxFreeSockets = this.options.maxFreeSockets || 256, this.scheduling = this.options.scheduling || "lifo", this.maxTotalSockets = this.options.maxTotalSockets, this.totalSocketCount = 0, this.agentKeepAliveTimeoutBuffer = typeof this.options.agentKeepAliveTimeoutBuffer === "number" && this.options.agentKeepAliveTimeoutBuffer >= 0 && Number.isFinite(this.options.agentKeepAliveTimeoutBuffer) ? this.options.agentKeepAliveTimeoutBuffer : 1000;
  let proxyEnv = this.options.proxyEnv;
  if (typeof proxyEnv === "object" && proxyEnv !== null)
    this[kProxyConfig] = parseProxyConfigFromEnv(proxyEnv, this.protocol);
  validateOneOf(this.scheduling, "scheduling", ["fifo", "lifo"]);
  let maxTotalSockets = this.maxTotalSockets;
  if (maxTotalSockets !== void 0)
    validateNumber(maxTotalSockets, "maxTotalSockets", 1);
  else
    this.maxTotalSockets = 1 / 0;
  this.on("free", (socket, options) => {
    let name = this.getName(options);
    if (!socket.writable) {
      socket.destroy();
      return;
    }
    if (socket.readableLength > 0 || socket.readableEnded) {
      socket.destroy();
      return;
    }
    let requests = this.requests[name];
    if (requests?.length) {
      if (hasPendingRead(socket)) {
        socket.destroy();
        return;
      }
      let req = requests.shift(), reqAsyncRes = req[kRequestAsyncResource];
      if (reqAsyncRes)
        reqAsyncRes.runInAsyncScope(setRequestSocket, void 0, this, req, socket), req[kRequestAsyncResource] = null;
      else
        setRequestSocket(this, req, socket);
      if (requests.length === 0)
        delete this.requests[name];
      return;
    }
    let req = socket._httpMessage;
    if (!req || !req.shouldKeepAlive || !this.keepAlive || options?.[kPerRequestCheckServerIdentity]) {
      socket.destroy();
      return;
    }
    let freeSockets = this.freeSockets[name] || [], freeLen = freeSockets.length, count = freeLen, namedSockets = this.sockets[name];
    if (namedSockets)
      count += namedSockets.length;
    if (this.totalSocketCount > this.maxTotalSockets || count > this.maxSockets || freeLen >= this.maxFreeSockets || !this.keepSocketAlive(socket)) {
      socket.destroy();
      return;
    }
    this.freeSockets[name] = freeSockets, socket._httpMessage = null, this.removeSocket(socket, options), socket.once("error", freeSocketErrorListener), socket[kDestroyOnRead] = !0, freeSockets.push(socket);
  }), this.on("newListener", maybeEnableKeylog);
}
$toClass(Agent, "Agent", EventEmitter);
function maybeEnableKeylog(eventName) {
  if (eventName === "keylog") {
    this.removeListener("newListener", maybeEnableKeylog);
    let agent = this;
    this[kOnKeylog] = function onkeylog(keylog) {
      agent.emit("keylog", keylog, this);
    };
    for (let socket of Object.values(this.sockets).flat())
      socket.on("keylog", this[kOnKeylog]);
  }
}
var tls = getLazy(() => require("tls")), net = getLazy(() => require("net"));
Agent.defaultMaxSockets = 1 / 0;
Agent.prototype.createConnection = function createConnection(...args) {
  let normalized = net()._normalizeArgs(args), options = normalized[0], cb = normalized[1];
  if (!checkShouldUseProxy(this[kProxyConfig], options))
    return net().createConnection(...args);
  let connectOptions = {
    ...this[kProxyConfig].proxyConnectionOptions
  }, proxyProtocol = this[kProxyConfig].protocol;
  if (proxyProtocol === "http:")
    return net().connect(connectOptions, cb);
  else if (proxyProtocol === "https:")
    return tls().connect(connectOptions, cb);
};
Agent.prototype.getName = function getName(options = kEmptyObject) {
  let { host, port, localAddress, family, socketPath } = options, name = host || "localhost";
  if (name += ":", port)
    name += port;
  if (name += ":", localAddress)
    name += localAddress;
  if (family === 4 || family === 6)
    name += `:${family}`;
  if (socketPath)
    name += `:${socketPath}`;
  return name;
};
var onClientRequestErrorChannel = builtinChannel("http.client.request.error");
function handleSocketAfterProxy(err, req) {
  if (err.code === "ERR_PROXY_TUNNEL") {
    if (err.proxyTunnelTimeout)
      req.emit("timeout");
    if (onClientRequestErrorChannel.hasSubscribers)
      onClientRequestErrorChannel.publish({ request: req, error: err });
    req.emit("error", err);
  }
}
Agent.prototype.addRequest = function addRequest(req, options, port, localAddress) {
  if (typeof options === "string")
    options = {
      __proto__: null,
      host: options,
      port,
      localAddress
    };
  options = { __proto__: null, ...options, ...this.options };
  let socketPath = options.socketPath;
  if (socketPath)
    options.path = socketPath;
  normalizeServerName(options, req);
  let name = this.getName(options);
  this.sockets[name] ||= [];
  let freeSockets = this.freeSockets[name], socket;
  if (freeSockets) {
    while (freeSockets.length && freeSockets[0].destroyed)
      freeSockets.shift();
    socket = this.scheduling === "fifo" ? freeSockets.shift() : freeSockets.pop();
    while (socket && hasPendingRead(socket))
      socket.destroy(), socket = this.scheduling === "fifo" ? freeSockets.shift() : freeSockets.pop();
    if (!freeSockets.length)
      delete this.freeSockets[name];
  }
  let sockLen = (freeSockets ? freeSockets.length : 0) + this.sockets[name].length;
  if (socket)
    this.reuseSocket(socket, req), setRequestSocket(this, req, socket), this.sockets[name].push(socket);
  else if (sockLen < this.maxSockets && this.totalSocketCount < this.maxTotalSockets)
    try {
      this.createSocket(req, options, onSocketCreated.bind(this, req, name));
    } catch (err) {
      throw dropEmptySocketsEntry(this, name), err;
    }
  else if (this.requests[name] ||= [], req[kRequestOptions] = options, req[kRequestAsyncResource] = new (require("async_hooks")).AsyncResource("QueuedRequest"), this.requests[name].push(req), options[kPerRequestCheckServerIdentity])
    destroyOneFreeSocket(this);
};
function dropEmptySocketsEntry(agent, name) {
  let { sockets } = agent;
  if (sockets[name]?.length === 0)
    delete sockets[name];
}
function destroyOneFreeSocket(agent) {
  let freeSockets = agent.freeSockets;
  for (let name in freeSockets) {
    let idle = freeSockets[name].find((socket) => !socket.destroyed);
    if (idle)
      return idle.destroy();
  }
}
Agent.prototype.createSocket = function createSocket(req, options, cb) {
  options = { __proto__: null, ...options, ...this.options };
  let socketPath = options.socketPath;
  if (socketPath)
    options.path = socketPath;
  normalizeServerName(options, req);
  let timeout = req.timeout || this.options.timeout || void 0;
  if (timeout)
    options.timeout = timeout;
  let name = this.getName(options);
  options._agentKey = name, options.encoding = null;
  let requesterFrame = AsyncContextFrame.current(), requesterGraph = AsyncContextFrame.currentGraph(), oncreate = once((err, s) => requesterGraph === AsyncContextFrame.currentGraph() ? onSocketReady.call(this, err, s) : AsyncContextFrame.run(requesterFrame, onSocketReady, this, err, s));
  function onSocketReady(err, s) {
    let done = cb;
    if (cb = void 0, err)
      return done(err);
    this.sockets[name] ||= [], this.sockets[name].push(s), this.totalSocketCount++, installListeners(this, s, options), done(null, s);
  }
  let keepAlive = this.keepAlive;
  if (keepAlive)
    options.keepAlive = keepAlive, options.keepAliveInitialDelay = this.keepAliveMsecs;
  let ownerFrame = this[kOwnerFrame], newSocket = AsyncContextFrame.graphOf(ownerFrame) === AsyncContextFrame.currentGraph() ? this.createConnection(options, oncreate) : AsyncContextFrame.run(ownerFrame, this.createConnection, this, options, oncreate);
  if (newSocket && !newSocket[kWaitForProxyTunnel])
    oncreate(null, newSocket);
};
function normalizeServerName(options, req) {
  if (!options.servername && options.servername !== "")
    options.servername = calculateServerName(options, req);
}
function calculateServerName(options, req) {
  let servername = options.host, hostHeader = req.getHeader("host");
  if (hostHeader)
    if (validateString(hostHeader, "options.headers.host"), hostHeader[0] === "[") {
      let index = hostHeader.indexOf("]");
      if (index === -1)
        servername = hostHeader;
      else
        servername = hostHeader.substring(1, index);
    } else
      servername = hostHeader.split(":", 1)[0];
  if (isIP(servername))
    servername = "";
  return servername;
}
function installListeners(agent, s, options) {
  function onFree() {
    agent.emit("free", s, options);
  }
  s.on("free", onFree);
  function onClose() {
    agent.totalSocketCount--, agent.removeSocket(s, options);
  }
  s.on("close", onClose);
  function onTimeout() {
    let sockets = agent.freeSockets;
    if (Object.keys(sockets).some((name) => sockets[name].includes(s)))
      return s.destroy();
  }
  s.on("timeout", onTimeout);
  function onRemove() {
    agent.totalSocketCount--, agent.removeSocket(s, options), s.removeListener("close", onClose), s.removeListener("free", onFree), s.removeListener("timeout", onTimeout), s.removeListener("agentRemove", onRemove);
  }
  if (s.on("agentRemove", onRemove), agent[kOnKeylog])
    s.on("keylog", agent[kOnKeylog]);
}
Agent.prototype.removeSocket = function removeSocket(s, options) {
  let name = this.getName(options), sets = [this.sockets];
  if (!s.writable)
    sets.push(this.freeSockets);
  for (let sk = 0;sk < sets.length; sk++) {
    let sockets = sets[sk], socket = sockets[name];
    if (socket) {
      let index = socket.indexOf(s);
      if (index !== -1) {
        if (socket.splice(index, 1), socket.length === 0)
          delete sockets[name];
      }
    }
  }
  let req, queueName = name, requests = this.requests;
  if (requests[name]?.length)
    req = requests[name][0];
  else {
    let keys = Object.keys(requests);
    for (let i = 0;i < keys.length; i++) {
      let prop = keys[i];
      if (this.sockets[prop]?.length)
        break;
      req = this.requests[prop][0], options = req[kRequestOptions], queueName = prop;
      break;
    }
  }
  if (req && options) {
    req[kRequestOptions] = void 0;
    let created = !1, onCreated = (err, socket) => {
      created = !0, onSocketCreatedForPending.call(this, req, queueName, err, socket);
    };
    try {
      this.createSocket(req, options, onCreated);
    } catch (err) {
      if (created)
        throw err;
      onCreated(err, null);
    }
  }
};
function onSocketCreated(req, name, err, socket) {
  if (err) {
    dropEmptySocketsEntry(this, name), handleSocketAfterProxy(err, req), req.onSocket(socket, err);
    return;
  }
  setRequestSocket(this, req, socket);
}
function onSocketCreatedForPending(req, queueName, err, socket) {
  if (err) {
    let queue = this.requests[queueName], index = queue ? queue.indexOf(req) : -1;
    if (index !== -1) {
      if (queue.splice(index, 1), queue.length === 0)
        delete this.requests[queueName];
    }
    dropEmptySocketsEntry(this, queueName), handleSocketAfterProxy(err, req), req.onSocket(null, err);
    return;
  }
  socket.emit("free");
}
Agent.prototype.keepSocketAlive = function keepSocketAlive(socket) {
  socket.setKeepAlive(!0, this.keepAliveMsecs), socket.unref();
  let agentTimeout = this.options.timeout || 0, canKeepSocketAlive = !0, res = socket._httpMessage?.res;
  if (res) {
    let keepAliveHint = res.headers["keep-alive"];
    if (keepAliveHint) {
      let hint = /^timeout=(\d+)/.exec(keepAliveHint)?.[1];
      if (hint) {
        let serverHintTimeout = Number.parseInt(hint) * 1000 - this.agentKeepAliveTimeoutBuffer;
        if (serverHintTimeout = serverHintTimeout > 0 ? serverHintTimeout : 0, serverHintTimeout === 0)
          canKeepSocketAlive = !1;
        else if (serverHintTimeout < agentTimeout)
          agentTimeout = serverHintTimeout;
      }
    }
  }
  if (socket.timeout !== agentTimeout)
    socket.setTimeout(agentTimeout);
  return canKeepSocketAlive;
};
Agent.prototype.reuseSocket = function reuseSocket(socket, req) {
  socket.removeListener("error", freeSocketErrorListener), socket[kDestroyOnRead] = !1, req.reusedSocket = !0, socket.ref();
};
Agent.prototype.destroy = function destroy() {
  let sets = [this.freeSockets, this.sockets];
  for (let s = 0;s < sets.length; s++) {
    let set = sets[s], keys = Object.keys(set);
    for (let v = 0;v < keys.length; v++) {
      let setName = set[keys[v]];
      for (let n = 0;n < setName.length; n++)
        setName[n].destroy();
    }
  }
};
function setRequestSocket(agent, req, socket) {
  req.onSocket(socket);
  let agentTimeout = agent.options.timeout || 0;
  if (req.timeout === void 0 || req.timeout === agentTimeout)
    return;
  socket.setTimeout(req.timeout);
}
function shouldUseEnvProxy() {
  let value = process.env.NODE_USE_ENV_PROXY;
  if (Boolean(value) === !1 || value === "0")
    return !1;
  let httpProxy = process.env.http_proxy || process.env.HTTP_PROXY, httpsProxy = process.env.https_proxy || process.env.HTTPS_PROXY;
  if (httpProxy && URL.canParse(httpProxy) === !1)
    throw $ERR_INVALID_URL(httpProxy);
  if (httpsProxy && URL.canParse(httpsProxy) === !1)
    throw $ERR_INVALID_URL(httpsProxy);
  return !0;
}
var in_default = {
  Agent,
  globalAgent: new Agent({
    keepAlive: !0,
    scheduling: "lifo",
    timeout: 5000,
    proxyEnv: shouldUseEnvProxy() ? process.env : void 0
  }),
  shouldUseEnvProxy
};
module.exports = in_default;

// From src/js/node/_http_agent.ts:
// This is a port of Node.js's lib/_http_agent.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_agent.js
