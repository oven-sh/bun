// Servers of node:http. Bun's module takes its usual path, over connections.js and responses.js in the place of uWS.

const MEMBERS = ["_connectionListener", "Server", "ServerResponse", "IncomingMessage", "OutgoingMessage"];
let ours;
/** Frameworks put the prototypes of the module under each request. So whichever side's classes the program meets first are the ones that it keeps. */
function serverClass(http, messages, options) {
  const isUnread = key => Object.getOwnPropertyDescriptor(http, key)?.get;
  if (!ours && MEMBERS.every(isUnread) && !needsEngine(options)) {
    ours = { ...require("node/_http_server"), ...messages };
    for (const key of MEMBERS) http[key] = key[0] === "_" ? ours[key] : $standsFor(ours[key], `node:http.${key}`);
  }
  return ours?.Server ?? $inEngine("node:http.Server");
}
const needsEngine = options =>
  process.env.NODE_UNIQUE_ID ||
  ["pfx", "cert", "key", "ca"].some(key => options?.[key]) ||
  ["IncomingMessage", "ServerResponse"].some(key => options?.[key] && $prelude.comesFromHost(options[key]));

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
  constructor({ tls, onNodeHTTPRequest, ...place }) {
    if (tls) throw new TypeError(`The static tier does not support the option "tls" of listen(). Use node:https`);
    const shared = Object.assign(this.#shared, { onRequest: onNodeHTTPRequest });
    const open = handle => {
      [handle.handlers, handle.data] = [shared.handlers, shared.data];
      this.#connections.add(new (require("./connections").NodeHTTPServerSocket)(shared, handle));
      (handle.setNoDelay(true), handle.onOpen());
    };
    try {
      this.#listener = require("./handles").listen({ ...place, exclusive: !place.reusePort, socket: { open } });
    } catch (error) {
      throw error.syscall === "listen" ? Object.assign(error, { address: place.hostname }) : error;
    }
    [this.hostname, this.port] = [place.hostname, this.address?.port];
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
$provide("node_http_binding.bind.ts:setBunServerSocketHandlers", (server, handlers, _, data) =>
  configure(server, { handlers, data }),
);
$provide("Timer.bind.ts:timerClockMs", () => Math.floor($prelude.clock(1)));

const GRAMMAR_OF_BUN = 4;
/** Bun.serve takes other requests than node:http, and closes its connections with more care. */
const markAsOfBun = server =>
  configure(server[require("internal/http").serverSymbol], { isOfBun: true, leniency: GRAMMAR_OF_BUN });

module.exports = { markAsOfBun, serverClass, needsEngine, Listening };
