// What the compiler reads in place of src/js/node/_http_agent.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 afcf83c8a9e3f09ec06482ab363b966f3dd913c233dfdaf99b23577a7037a63a.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// This is a port of Node.js's lib/_http_agent.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_agent.js
const EventEmitter = require("node:events");
const http = require("internal/http");
const { parseProxyConfigFromEnv, checkShouldUseProxy } = http;
// A symbol taken out of a pattern is a plain `symbol` for the type checker, and what it keys is untyped.
const kProxyConfig: typeof http.kProxyConfig = http.kProxyConfig;
const kWaitForProxyTunnel: typeof http.kWaitForProxyTunnel = http.kWaitForProxyTunnel;
const kPerRequestCheckServerIdentity: typeof http.kPerRequestCheckServerIdentity = http.kPerRequestCheckServerIdentity;
const shared = require("internal/shared");
const { kEmptyObject, once, builtinChannel } = shared;
const { validateNumber, validateOneOf, validateString } = require("internal/validators");
const { isIP } = require("internal/net/isIP");
const netSymbols = require("internal/net/symbols");
const kDestroyOnRead: typeof netSymbols.kDestroyOnRead = netSymbols.kDestroyOnRead;
const handleHasPendingRead: (handle: unknown) => boolean = $bindgen("socket_body.bind.ts", "hasPendingRead");

const kOnKeylog = Symbol("onkeylog");
const kRequestOptions = Symbol("requestOptions");
const kRequestAsyncResource = Symbol("requestAsyncResource");
// The frame of the Bun.ModuleGraph an Agent was made in, if any. Its sockets are opened in that
// graph's context (or the host's), not in that of whichever request needed one: a disposed graph's
// sockets close without a word, and an agent of the host's that a graph had used would wait on
// them for ever.
const kOwnerFrame = Symbol("ownerFrame");
const AsyncContextFrame = require("internal/async_context_frame");
const ObjectDefineProperty = Object.defineProperty;

// kDestroyOnRead only acts when the event loop polls for I/O. Data that
// reached the OS socket buffer after the last poll has not been seen by it
// yet, so check for it directly before handing an idle socket to a request.
function hasPendingRead(socket: $Node.HttpClientSocket) {
  // A socket that is still connecting has nothing to read yet, and a pending
  // connect error must be reported to the request rather than swallowed here.
  if (socket.connecting) return false;
  return handleHasPendingRead(socket._handle);
}

function freeSocketErrorListener(this: $Node.HttpClientSocket, err: Error) {
  const socket = this;
  $debug("SOCKET ERROR on FREE socket:", err.message, err.stack);
  socket.destroy();
  socket.emit("agentRemove");
}

type SocketCreatedCallback = (err: Error | null, socket?: $Node.HttpClientSocket | null) => void;

declare global {
  namespace $Node {
    /** With the options of `net.connect()` and `tls.connect()`, which every connection of the agent gets. */
    interface AgentOptions {
      __proto__?: null;
      defaultPort?: number;
      protocol?: string;
      noDelay?: boolean;
      path?: string | null;
      keepAlive?: boolean;
      keepAliveMsecs?: number;
      maxSockets?: number;
      maxFreeSockets?: number;
      maxTotalSockets?: number;
      scheduling?: "fifo" | "lifo";
      agentKeepAliveTimeoutBuffer?: number;
      proxyEnv?: Record<string, string | undefined>;
      timeout?: number;
      [option: string]: unknown;
    }

    interface Agent extends EventEmitter {
      constructor: AgentConstructor;
      options: AgentOptions;
      defaultPort: number;
      protocol: string;
      requests: Dictionary<ClientRequest[]>;
      sockets: Dictionary<HttpClientSocket[]>;
      freeSockets: Dictionary<HttpClientSocket[]>;
      keepAliveMsecs: number;
      keepAlive: boolean;
      maxSockets: number;
      maxFreeSockets: number;
      maxTotalSockets: number;
      totalSocketCount: number;
      scheduling: "fifo" | "lifo";
      agentKeepAliveTimeoutBuffer: number;
      createConnection(options: ClientRequestOptions, callback?: SocketCreatedCallback): HttpClientSocket | undefined;
      getName(options?: ClientRequestOptions): string;
      addRequest(
        req: ClientRequest,
        options: ClientRequestOptions | string,
        port?: number | string,
        localAddress?: string,
      ): void;
      createSocket(req: ClientRequest, options: ClientRequestOptions, callback: SocketCreatedCallback): void;
      removeSocket(socket: HttpClientSocket, options: ClientRequestOptions | undefined): void;
      keepSocketAlive(socket: HttpClientSocket): boolean;
      reuseSocket(socket: HttpClientSocket, req: ClientRequest): void;
      destroy(): void;
      [kOnKeylog]?: (this: HttpClientSocket, keylog: Buffer) => void;
      readonly [kOwnerFrame]?: unknown;
    }

    type AgentConstructor = typeof Agent;

    interface ClientRequest {
      [kRequestOptions]?: ClientRequestOptions;
      [kRequestAsyncResource]?: InstanceType<typeof import("./async_hooks").default.AsyncResource> | null;
    }

    interface HttpClientSocket {
      _handle?: unknown;
      [kDestroyOnRead]?: boolean;
    }
  }
}

function hasOnlyUnrefedSockets({ sockets }: any): boolean {
  const { kUserUnrefed } = require("internal/net/symbols");
  let hasSocket = false;
  for (const name in sockets) {
    for (let i = 0; i < sockets[name].length; i++) {
      if (!sockets[name][i][kUserUnrefed]) return false;
      hasSocket = true;
    }
  }
  return hasSocket;
}

// The queues of a Thread are dropped when it ends, and the sockets that they wait for may never close.
function abandonQueues(agent: any) {
  const { requests } = agent;
  const isUnrefed = hasOnlyUnrefedSockets(agent);
  for (const name in requests) {
    const queue = requests[name];
    // A subclass can have replaced the table with one that all threads share.
    if (queue.some(require("internal/threads").refusesThisThread)) continue;
    delete requests[name];
    dropEmptySocketsEntry(agent, name);
    for (let i = 0; i < queue.length; i++) {
      const resource = queue[i][kRequestAsyncResource];
      if (resource) resource.runInAsyncScope(failAbandonedRequest, undefined, queue[i], isUnrefed);
      else failAbandonedRequest(queue[i], isUnrefed);
    }
  }
}

function failAbandonedRequest(req: any, isUnrefed: boolean) {
  const { throwConcurrentAccessError, excuseIfThreadIsEnding } = require("internal/threads");
  req[kRequestOptions] = null;
  // The main thread would have exited in this one's place.
  if (isUnrefed || req.destroyed) req.once("error", () => {});
  if (req.destroyed) return void req.onSocket(null);
  if (!isUnrefed) require("internal/threads").warnOnceOfCutOff("A request that was waiting for a socket");
  try {
    throwConcurrentAccessError(
      "The thread of this request ended while it was waiting for a socket. Await the response there",
    );
  } catch (error) {
    if (isUnrefed) excuseIfThreadIsEnding(error as Error);
    req.onSocket(null, error);
  }
}

// A socket belongs to the thread that connected it.
function giveEachThreadItsOwnPool(agent: object) {
  const { perThread } = require("internal/threads");
  const newTable = () => ({ __proto__: null });
  Object.$defineProperty(agent, "requests", perThread(newTable));
  Object.$defineProperty(agent, "sockets", perThread(newTable));
  Object.$defineProperty(agent, "freeSockets", perThread(newTable));
  Object.$defineProperty(
    agent,
    "totalSocketCount",
    perThread(() => 0),
  );
}

function Agent(this: $Node.Agent, options?: $Node.AgentOptions): void {
  if (!(this instanceof Agent)) return new Agent(options) as any;

  EventEmitter.$call(this);

  this.options = { __proto__: null, ...options };
  // (Only an Agent made inside a graph has one.)
  const ownerFrame = AsyncContextFrame.currentGraphFrame();
  if (ownerFrame !== undefined) ObjectDefineProperty(this, kOwnerFrame, { __proto__: null, value: ownerFrame });

  this.defaultPort = this.options.defaultPort || 80;
  this.protocol = this.options.protocol || "http:";

  if (this.options.noDelay === undefined) this.options.noDelay = true;

  // Don't confuse node:net and make it think that we're connecting to a pipe
  this.options.path = null;
  this.requests = { __proto__: null } as $Node.Dictionary<$Node.ClientRequest[]>;
  this.sockets = { __proto__: null } as $Node.Dictionary<$Node.HttpClientSocket[]>;
  this.freeSockets = { __proto__: null } as $Node.Dictionary<$Node.HttpClientSocket[]>;
  this.keepAliveMsecs = this.options.keepAliveMsecs || 1000;
  this.keepAlive = this.options.keepAlive || false;
  this.maxSockets = this.options.maxSockets || Agent.defaultMaxSockets;
  this.maxFreeSockets = this.options.maxFreeSockets || 256;
  this.scheduling = this.options.scheduling || "lifo";
  this.maxTotalSockets = this.options.maxTotalSockets!;
  this.totalSocketCount = 0;
  if (USES_THREADS) giveEachThreadItsOwnPool(this);

  this.agentKeepAliveTimeoutBuffer =
    typeof this.options.agentKeepAliveTimeoutBuffer === "number" &&
    this.options.agentKeepAliveTimeoutBuffer >= 0 &&
    Number.isFinite(this.options.agentKeepAliveTimeoutBuffer)
      ? this.options.agentKeepAliveTimeoutBuffer
      : 1000;

  const proxyEnv = this.options.proxyEnv;
  if (typeof proxyEnv === "object" && proxyEnv !== null) {
    this[kProxyConfig] = parseProxyConfigFromEnv(proxyEnv, this.protocol);
    $debug(`new ${this.protocol} agent with proxy config`, this[kProxyConfig]);
  }

  validateOneOf(this.scheduling, "scheduling", ["fifo", "lifo"]);

  const maxTotalSockets = this.maxTotalSockets;
  if (maxTotalSockets !== undefined) {
    validateNumber(maxTotalSockets, "maxTotalSockets", 1);
  } else {
    this.maxTotalSockets = Infinity;
  }

  this.on("free", (socket: $Node.HttpClientSocket, options: $Node.ClientRequestOptions | undefined) => {
    const name = this.getName(options);
    $debug("agent.on(free)", name);

    // TODO: socket.destroy(err) might have been called before coming here and have an 'error' scheduled.
    // In the case of socket.destroy() below this 'error' has no handler and could cause unhandled exception.
    if (!socket.writable) {
      socket.destroy();
      return;
    }

    // Bytes a freed socket holds or receives have no request: the next request
    // would parse them as its response (https://hackerone.com/reports/3582376).
    // Destroy it here if they are buffered, in node:net if they arrive later.
    if (socket.readableLength > 0 || socket.readableEnded) {
      $debug("BUFFERED DATA on FREE socket - destroying poisoned socket");
      socket.destroy();
      return;
    }

    const requests = this.requests[name];
    if (requests?.length) {
      if (hasPendingRead(socket)) {
        // onClose() will create a new socket for the pending request.
        $debug("PENDING DATA on released socket - destroying");
        socket.destroy();
        return;
      }
      const req = requests.shift()!;
      const reqAsyncRes = req[kRequestAsyncResource];
      if (reqAsyncRes) {
        // Run request within the original async context.
        reqAsyncRes.runInAsyncScope(setRequestSocket, undefined, this, req, socket);
        req[kRequestAsyncResource] = null;
      } else {
        setRequestSocket(this, req, socket);
      }
      if (requests.length === 0) {
        delete this.requests[name];
      }
      return;
    }

    // If there are no pending requests, then put it in the freeSockets pool, but only if we're allowed to do so.
    const req = socket._httpMessage;
    // Node decides this in https.Agent#keepSocketAlive, which agent-base style Agents never reach.
    if (!req || !req.shouldKeepAlive || !this.keepAlive || options?.[kPerRequestCheckServerIdentity]) {
      socket.destroy();
      return;
    }

    const freeSockets = this.freeSockets[name] || [];
    const freeLen = freeSockets.length;
    let count = freeLen;
    const namedSockets = this.sockets[name];
    if (namedSockets) count += namedSockets.length;

    if (
      this.totalSocketCount > this.maxTotalSockets ||
      count > this.maxSockets ||
      freeLen >= this.maxFreeSockets ||
      !this.keepSocketAlive(socket)
    ) {
      socket.destroy();
      return;
    }

    this.freeSockets[name] = freeSockets;
    socket._httpMessage = null;
    this.removeSocket(socket, options);

    socket.once("error", freeSocketErrorListener);
    socket[kDestroyOnRead] = true;
    freeSockets.push(socket);
  });

  // Don't emit keylog events unless there is a listener for them.
  this.on("newListener", maybeEnableKeylog);
}
$toClass(Agent, "Agent", EventEmitter);

function maybeEnableKeylog(this: $Node.Agent, eventName: $Node.EventName) {
  if (eventName === "keylog") {
    this.removeListener("newListener", maybeEnableKeylog);
    // Future sockets will listen on keylog at creation.
    const agent = this;
    this[kOnKeylog] = function onkeylog(this: $Node.HttpClientSocket, keylog: Buffer) {
      agent.emit("keylog", keylog, this);
    };
    // Existing sockets will start listening on keylog now. agent.sockets
    // maps names to socket arrays, so flatten before attaching (upstream
    // iterates the outer object and calls .on() on the arrays).
    for (const socket of Object.values(this.sockets).flat() as $Node.HttpClientSocket[]) {
      socket.on("keylog", this[kOnKeylog]);
    }
  }
}

Agent.defaultMaxSockets = Infinity;

Agent.prototype.createConnection = function createConnection(this: $Node.Agent, ...args: unknown[]) {
  const normalized = require("node:net")._normalizeArgs(args);
  const options = normalized[0];
  const cb = normalized[1];

  const shouldUseProxy = checkShouldUseProxy(this[kProxyConfig], options);
  $debug(`http createConnection should use proxy for ${options.host}:${options.port}:`, shouldUseProxy);
  if (!shouldUseProxy) {
    return require("node:net").createConnection(...args);
  }

  const connectOptions = {
    ...this[kProxyConfig]!.proxyConnectionOptions,
  };
  const proxyProtocol = this[kProxyConfig]!.protocol;
  if (proxyProtocol === "http:") {
    return require("node:net").connect(connectOptions, cb);
  } else if (proxyProtocol === "https:") {
    return require("node:tls").connect(connectOptions, cb);
  }
  // This should be unreachable because proxy config should be null for other protocols.
  $assert(false, `Unexpected proxy protocol ${proxyProtocol}`);
};

// The name that getName() made last. Every request asks for it several times and looks sockets up under it.
const cachedName: { host: string | undefined; port: unknown; name: string } = {
  host: undefined,
  port: undefined,
  name: "",
};
Agent.prototype.getName = function getName(this: $Node.Agent, options: $Node.ClientRequestOptions = kEmptyObject) {
  const { host, port, localAddress, family, socketPath } = options;
  const isCacheable =
    !(USES_THREADS && require("internal/threads").onSpawnedThread()) &&
    typeof host === "string" &&
    (typeof port === "number" || typeof port === "string" || port === undefined) &&
    !localAddress &&
    family !== 4 &&
    family !== 6 &&
    !socketPath;
  if (isCacheable && host === cachedName.host && port === cachedName.port) return cachedName.name;

  let name = host || "localhost";

  name += ":";
  if (port) name += port;

  name += ":";
  if (localAddress) name += localAddress;

  // Pacify parallel/test-http-agent-getname by only appending the ':' when options.family is set.
  if (family === 4 || family === 6) name += `:${family}`;

  if (socketPath) name += `:${socketPath}`;

  if (isCacheable) {
    cachedName.host = host;
    cachedName.port = port;
    cachedName.name = name;
  }
  return name;
};

const onClientRequestErrorChannel = builtinChannel("http.client.request.error");

function handleSocketAfterProxy(err: Error & { proxyTunnelTimeout?: boolean }, req: $Node.ClientRequest) {
  if (err.code === "ERR_PROXY_TUNNEL") {
    if (err.proxyTunnelTimeout) {
      req.emit("timeout"); // Propagate the timeout from the tunnel to the request.
    }
    // Node does not publish this one.
    if (onClientRequestErrorChannel.hasSubscribers) {
      onClientRequestErrorChannel.publish({ request: req, error: err });
    }
    req.emit("error", err);
  }
}

Agent.prototype.addRequest = function addRequest(
  this: $Node.Agent,
  req: $Node.ClientRequest,
  options: $Node.ClientRequestOptions | string,
  port?: number | string /* legacy */,
  localAddress?: string /* legacy */,
) {
  // Legacy API: addRequest(req, host, port, localAddress)
  if (typeof options === "string") {
    options = {
      __proto__: null,
      host: options,
      port,
      localAddress,
    };
  }

  // Here the agent options will override per-request options.
  options = { __proto__: null, ...options, ...this.options };
  const socketPath = options.socketPath;
  if (socketPath) options.path = socketPath;

  normalizeServerName(options, req);

  const name = this.getName(options);
  this.sockets[name] ||= [];

  const freeSockets = this.freeSockets[name];
  let socket: $Node.HttpClientSocket | undefined;
  if (freeSockets) {
    while (freeSockets.length && freeSockets[0].destroyed) {
      freeSockets.shift();
    }
    socket = this.scheduling === "fifo" ? freeSockets.shift() : freeSockets.pop();
    while (socket && hasPendingRead(socket)) {
      $debug("PENDING DATA on FREE socket - destroying");
      socket.destroy();
      socket = this.scheduling === "fifo" ? freeSockets.shift() : freeSockets.pop();
    }
    if (!freeSockets.length) delete this.freeSockets[name];
  }

  const freeLen = freeSockets ? freeSockets.length : 0;
  const sockLen = freeLen + this.sockets[name].length;

  // Reusing a socket from the pool.
  if (socket) {
    this.reuseSocket(socket, req);
    setRequestSocket(this, req, socket);
    this.sockets[name].push(socket);
  } else if (sockLen < this.maxSockets && this.totalSocketCount < this.maxTotalSockets) {
    $debug("call onSocket", sockLen, freeLen);
    // If we are under maxSockets create a new one.
    try {
      this.createSocket(req, options, onSocketCreated.bind(this, req, name));
    } catch (err) {
      dropEmptySocketsEntry(this, name);
      throw err;
    }
  } else {
    $debug("wait for socket");
    // We are over limit so we'll add it to the queue.
    this.requests[name] ||= [];

    // Used to create sockets for pending requests from different origin
    req[kRequestOptions] = options;
    // Used to capture the original async context.
    req[kRequestAsyncResource] = new (require("node:async_hooks").AsyncResource)("QueuedRequest");

    this.requests[name].push(req);
    if (USES_THREADS) require("internal/threads").visitWhenThreadIsEnding(this, abandonQueues);

    // It can take no pooled socket, and only maxTotalSockets blocks it: an idle socket gives up its slot.
    if (options[kPerRequestCheckServerIdentity]) destroyOneFreeSocket(this);
  }
};

// Node leaves the entry that addRequest() made when no socket ever joins it.
function dropEmptySocketsEntry(agent: $Node.Agent, name: string) {
  const { sockets } = agent;
  if (sockets[name]?.length === 0) delete sockets[name];
}

function destroyOneFreeSocket(agent: $Node.Agent) {
  const freeSockets = agent.freeSockets;
  for (const name in freeSockets) {
    const idle = freeSockets[name].find(socket => !socket.destroyed);
    if (idle) return idle.destroy();
  }
}

Agent.prototype.createSocket = function createSocket(
  this: $Node.Agent,
  req: $Node.ClientRequest,
  options: $Node.ClientRequestOptions,
  cb: SocketCreatedCallback | undefined,
) {
  options = { __proto__: null, ...options, ...this.options };
  const socketPath = options.socketPath;
  if (socketPath) options.path = socketPath;

  normalizeServerName(options, req);

  // Make sure per-request timeout is respected.
  const timeout = req.timeout || this.options.timeout || undefined;
  if (timeout) {
    options.timeout = timeout;
  }

  const name = this.getName(options);
  options._agentKey = name;

  $debug("createConnection", name);
  options.encoding = null;

  // The socket is opened as the Agent's owner (below), but the request that is waiting for it is
  // its requester's: a proxy tunnel answers from the proxy connection's callbacks, which run as
  // the owner. When that is another Bun.ModuleGraph's context than the requester's (or the host's),
  // what follows runs in the requester's frame; otherwise wherever the answer came in, as in node.
  const requesterFrame = AsyncContextFrame.current();
  const requesterGraph = AsyncContextFrame.currentGraph();
  const oncreate = (
    USES_THREADS ? (require("internal/threads").onceOnThread((req as any)?.$owningThread) as typeof once) : once
  )((err: Error | null, s?: $Node.HttpClientSocket | null) =>
    requesterGraph === AsyncContextFrame.currentGraph()
      ? onSocketReady.$call(this, err, s)
      : AsyncContextFrame.run(requesterFrame, onSocketReady, this, err, s),
  );
  function onSocketReady(this: $Node.Agent, err: Error | null, s?: $Node.HttpClientSocket | null) {
    // `cb` is onSocketCreated.bind(this, req); release it from this closure's
    // scope so retaining this arrow past its call cannot retain req.
    const done = cb;
    cb = undefined;
    if (err) return done!(err);
    this.sockets[name] ||= [];
    this.sockets[name].push(s!);
    this.totalSocketCount++;
    $debug("sockets", name, this.sockets[name].length, this.totalSocketCount);
    installListeners(this, s!, options);
    done!(null, s);
  }
  const keepAlive = this.keepAlive;
  if (keepAlive) {
    options.keepAlive = keepAlive;
    options.keepAliveInitialDelay = this.keepAliveMsecs;
  }

  const ownerFrame = this[kOwnerFrame];
  const newSocket =
    AsyncContextFrame.graphOf(ownerFrame) === AsyncContextFrame.currentGraph()
      ? this.createConnection(options, oncreate)
      : AsyncContextFrame.run(ownerFrame, this.createConnection, this, options, oncreate);
  if (newSocket && !newSocket[kWaitForProxyTunnel]) oncreate(null, newSocket);
};

function normalizeServerName(options: $Node.ClientRequestOptions, req: $Node.ClientRequest) {
  if (!options.servername && options.servername !== "") options.servername = calculateServerName(options, req);
}

function calculateServerName(options: $Node.ClientRequestOptions, req: $Node.ClientRequest) {
  let servername = options.host;
  const hostHeader = req.getHeader("host") as string | undefined;
  if (hostHeader) {
    validateString(hostHeader, "options.headers.host");

    // abc => abc
    // abc:123 => abc
    // [::1] => ::1
    // [::1]:123 => ::1
    if (hostHeader[0] === "[") {
      const index = hostHeader.indexOf("]");
      if (index === -1) {
        // Leading '[', but no ']'. Need to do something...
        servername = hostHeader;
      } else {
        servername = hostHeader.substring(1, index);
      }
    } else {
      servername = hostHeader.split(":", 1)[0];
    }
  }
  // Don't implicitly set invalid (IP) servernames.
  if (isIP(servername)) servername = "";
  return servername;
}

function installListeners(agent: $Node.Agent, s: $Node.HttpClientSocket, options: $Node.ClientRequestOptions) {
  function onFree() {
    $debug("CLIENT socket onFree");
    agent.emit("free", s, options);
  }
  s.on("free", onFree);

  function onClose() {
    $debug("CLIENT socket onClose");
    // This is the only place where sockets get removed from the Agent.
    // If you want to remove a socket from the pool, just close it.
    // All socket errors end in a close event anyway.
    agent.totalSocketCount--;
    agent.removeSocket(s, options);
  }
  s.on("close", onClose);

  function onTimeout() {
    $debug("CLIENT socket onTimeout");

    const sockets = agent.freeSockets;
    if (Object.keys(sockets).some(name => sockets[name].includes(s))) {
      return s.destroy();
    }
  }
  s.on("timeout", onTimeout);

  function onRemove() {
    $debug("CLIENT socket onRemove");
    agent.totalSocketCount--;
    agent.removeSocket(s, options);
    s.removeListener("close", onClose);
    s.removeListener("free", onFree);
    s.removeListener("timeout", onTimeout);
    s.removeListener("agentRemove", onRemove);
  }
  s.on("agentRemove", onRemove);

  if (agent[kOnKeylog]) {
    s.on("keylog", agent[kOnKeylog]);
  }
}

Agent.prototype.removeSocket = function removeSocket(
  this: $Node.Agent,
  s: $Node.HttpClientSocket,
  options: $Node.ClientRequestOptions | undefined,
) {
  const name = this.getName(options);
  $debug("removeSocket", name, "writable:", s.writable);
  const sets = [this.sockets];

  if (!s.writable) sets.push(this.freeSockets);

  for (let sk = 0; sk < sets.length; sk++) {
    const sockets = sets[sk];
    const socket = sockets[name];

    if (socket) {
      const index = socket.indexOf(s);
      if (index !== -1) {
        socket.splice(index, 1);
        if (socket.length === 0) delete sockets[name];
      }
    }
  }

  let req: $Node.ClientRequest | undefined;
  let queueName = name;
  const requests = this.requests;
  if (requests[name]?.length) {
    $debug("removeSocket, have a request, make a socket");
    req = requests[name][0];
  } else {
    const keys = Object.keys(requests);
    for (let i = 0; i < keys.length; i++) {
      const prop = keys[i];
      if (this.sockets[prop]?.length) break;
      $debug("removeSocket, have a request with different origin, make a socket");
      req = this.requests[prop][0];
      options = req[kRequestOptions];
      queueName = prop;
      break;
    }
  }

  if (req && options) {
    req[kRequestOptions] = undefined;
    let created = false;
    const onCreated: SocketCreatedCallback = (err, socket) => {
      created = true;
      onSocketCreatedForPending.$call(this, req, queueName, err, socket);
    };
    try {
      this.createSocket(req, options, onCreated);
    } catch (err) {
      // Nobody called this function for the request, so the request has to get the error.
      if (created) throw err;
      onCreated(err as Error, null);
    }
  }
};

function onSocketCreated(
  this: $Node.Agent,
  req: $Node.ClientRequest,
  name: string,
  err: Error | null,
  socket?: $Node.HttpClientSocket | null,
) {
  if (err) {
    dropEmptySocketsEntry(this, name);
    handleSocketAfterProxy(err, req);
    req.onSocket(socket, err);
    return;
  }

  setRequestSocket(this, req, socket!);
}

function onSocketCreatedForPending(
  this: $Node.Agent,
  req: $Node.ClientRequest,
  queueName: string,
  err: Error | null,
  socket?: $Node.HttpClientSocket | null,
) {
  if (err) {
    // failAbandonedRequest() has failed it.
    if (USES_THREADS && req[kRequestOptions] === null) return;
    // No socket of this name may ever free and take the failed request out: left at the head it blocks removeSocket().
    const queue = this.requests[queueName];
    const index = queue ? queue.indexOf(req) : -1;
    if (index !== -1) {
      queue.splice(index, 1);
      if (queue.length === 0) delete this.requests[queueName];
    }
    dropEmptySocketsEntry(this, queueName);
    handleSocketAfterProxy(err, req);
    req.onSocket(null, err);
    return;
  }

  socket!.emit("free");
}

Agent.prototype.keepSocketAlive = function keepSocketAlive(this: $Node.Agent, socket: $Node.HttpClientSocket) {
  socket.setKeepAlive(true, this.keepAliveMsecs);
  socket.unref();

  let agentTimeout = this.options.timeout || 0;
  let canKeepSocketAlive = true;
  const res = socket._httpMessage?.res;

  if (res) {
    const keepAliveHint = res.headers["keep-alive"];

    if (keepAliveHint) {
      const hint = /^timeout=(\d+)/.exec(keepAliveHint as string)?.[1];

      if (hint) {
        // Let the timer expire before the announced timeout to reduce the likelihood of ECONNRESET errors
        let serverHintTimeout = Number.parseInt(hint) * 1000 - this.agentKeepAliveTimeoutBuffer;
        serverHintTimeout = serverHintTimeout > 0 ? serverHintTimeout : 0;
        if (serverHintTimeout === 0) {
          // Cannot safely reuse the socket because the server timeout is too short
          canKeepSocketAlive = false;
        } else if (serverHintTimeout < agentTimeout) {
          agentTimeout = serverHintTimeout;
        }
      }
    }
  }

  if (socket.timeout !== agentTimeout) {
    socket.setTimeout(agentTimeout);
  }

  return canKeepSocketAlive;
};

Agent.prototype.reuseSocket = function reuseSocket(
  this: $Node.Agent,
  socket: $Node.HttpClientSocket,
  req: $Node.ClientRequest,
) {
  $debug("have free socket");
  socket.removeListener("error", freeSocketErrorListener);
  socket[kDestroyOnRead] = false;
  req.reusedSocket = true;
  socket.ref();
};

Agent.prototype.destroy = function destroy(this: $Node.Agent) {
  const sets = [this.freeSockets, this.sockets];
  for (let s = 0; s < sets.length; s++) {
    const set = sets[s];
    const keys = Object.keys(set);
    for (let v = 0; v < keys.length; v++) {
      const setName = set[keys[v]];
      for (let n = 0; n < setName.length; n++) {
        setName[n].destroy();
      }
    }
  }
};

function setRequestSocket(agent: $Node.Agent, req: $Node.ClientRequest, socket: $Node.HttpClientSocket) {
  req.onSocket(socket);
  const agentTimeout = agent.options.timeout || 0;
  if (req.timeout === undefined || req.timeout === agentTimeout) {
    return;
  }
  socket.setTimeout(req.timeout);
}

// Like Node.js: NODE_USE_ENV_PROXY opts the global agents into proxying via
// the HTTP_PROXY/HTTPS_PROXY/NO_PROXY environment variables.
function shouldUseEnvProxy() {
  const value = process.env.NODE_USE_ENV_PROXY;
  if (Boolean(value) === false || value === "0") {
    return false;
  }
  // Like Node.js's startup EnvHttpProxyAgent setup: configured proxy URLs are
  // parsed eagerly, so an unparsable URL throws a TypeError (Invalid URL).
  const httpProxy = process.env.http_proxy || process.env.HTTP_PROXY;
  const httpsProxy = process.env.https_proxy || process.env.HTTPS_PROXY;
  if (httpProxy && URL.canParse(httpProxy) === false) {
    throw $ERR_INVALID_URL(httpProxy);
  }
  if (httpsProxy && URL.canParse(httpsProxy) === false) {
    throw $ERR_INVALID_URL(httpsProxy);
  }
  return true;
}

export default {
  Agent,
  globalAgent: new Agent({
    keepAlive: true,
    scheduling: "lifo",
    timeout: 5000,
    proxyEnv: shouldUseEnvProxy() ? process.env : undefined,
  }),
  shouldUseEnvProxy,
};
