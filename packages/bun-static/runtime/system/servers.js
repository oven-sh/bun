// Servers of node:http. Bun's module takes its usual path, over connections.js and responses.js in the place of uWS.

const extendsEngine = C => typeof C === "function" && ($prelude.isHost(C) || extendsEngine(Object.getPrototypeOf(C)));
const needsEngine = options =>
  $isClusterWorker() ||
  ($sharesObjects() && ["pfx", "cert", "key", "ca"].some(key => options?.[key])) ||
  extendsEngine(options?.IncomingMessage) ||
  extendsEngine(options?.ServerResponse);

const members = { __proto__: null };
function memberOfHttp(key) {
  return (members[key] ??= $classOfServers(`node:http.${key}`, require("node/_http_server")[key]));
}
const serverClass = options => ($sharesObjects() && $leavesHttpClasses(!needsEngine(options)), memberOfHttp("Server"));

const [IPPROTO_TCP, TCP_DEFER_ACCEPT] = [6, 9];
/** What the module needs of the result of Bun.serve. */
class Listening {
  #listener;
  #connections = new Set();
  #onDrained;
  /** What its connections see. */
  #shared = {
    context: $sys.context(),
    isHeld: true,
    forget: connection => (this.#connections.delete(connection), this.#connections.size || this.#onDrained?.()),
  };
  id = "";
  static configure(server, changes) {
    Object.assign(server.#shared, changes);
  }
  constructor({ onNodeHTTPRequest, ...place }) {
    const shared = Object.assign(this.#shared, { onRequest: onNodeHTTPRequest });
    try {
      const hostname = place.hostname && `${place.hostname}`.replace(/^\[(.*:.*)\]$/, "$1");
      this.#listener = require("./handles").listen({ ...place, hostname, exclusive: !place.reusePort });
      // As in uWS, a connection only counts once it has sent something, or after a second.
      if (!place.unix) $sys.socketOption(this.#listener.fd, IPPROTO_TCP, TCP_DEFER_ACCEPT, 1);
    } catch (error) {
      throw error.syscall === "listen" ? Object.assign(error, { address: place.hostname }) : error;
    }
    this.#listener.prepare = handle => {
      [handle.handlers, handle.data] = [shared.handlers, shared.data];
      this.#connections.add(new (require("./connections").NodeHTTPServerSocket)(shared, handle, !!place.tls));
    };
    [this.hostname, this.port] = [place.hostname, this.address?.port];
  }
  hasAccepted(handle) {
    return handle?.listener === this.#listener;
  }
  get tls() {
    return this.#listener.tls;
  }
  get address() {
    const [address, family, port] = $sys.socketName(this.#listener.fd, false) ?? [];
    return this.#listener.unix ?? (family ? { address, family, port } : null);
  }
  #hold(isHeld) {
    this.#shared.isHeld = isHeld;
    for (const connection of this.#connections) connection.updateHold();
  }
  ref() {
    (this.#listener.ref(), this.#hold(true));
  }
  unref() {
    (this.#listener.unref(), this.#hold(false));
  }
  closeIdleConnections() {
    return [...this.#connections].filter(connection => connection.closeIfIdle()).length;
  }
  stop() {
    this.#listener.stop();
    return new Promise(resolve => (this.#connections.size ? (this.#onDrained = resolve) : resolve()));
  }
}
const { configure } = Listening;
$provide("node_http_binding.bind.ts:setServerAppFlags", (server, leniency, allowsHalfOpen) =>
  configure(server, { leniency, allowsHalfOpen }),
);
$provide("node_http_binding.bind.ts:setServerCustomOptions", (server, leniency, allowsHalfOpen, size, onClientError) =>
  configure(server, {
    leniency,
    allowsHalfOpen,
    maxHeaderSize: size >= 1 ? Math.min(Math.trunc(size), 2 ** 28) : 0,
    onClientError,
  }),
);
$provide("node_http_binding.bind.ts:setServerMaxHeadersCount", (server, maxHeadersCount) =>
  configure(server, { maxHeadersCount }),
);
$provide("node_http_binding.bind.ts:setBunServerSocketHandlers", (server, handlers, protocols, data) => {
  configure(server, { handlers, data });
  if (server.tls) server.tls.ALPNProtocols = Buffer.from(protocols);
});
$provide("Timer.bind.ts:timerClockMs", () => Math.floor($prelude.clock(1)));

module.exports = { serverClass, memberOfHttp, needsEngine, Listening };
