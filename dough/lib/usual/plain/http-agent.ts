"use dough";
// Connections that requests take in turn
import { EventEmitter } from "node:events";
import { isIP } from "node:net";
import { connect, kHasNews } from "./net-sockets.ts";

const errors = require("internal/errors"), kHow = Symbol("how");

/** The request has a way of its own to tell who answers. */
export const kOwnJudge = Symbol("own judge"), ways = { judge: undefined };

$$check([undefined, "", "0"].includes(process.env.NODE_USE_ENV_PROXY));

function failIdle() {
  this.destroy();
  this.emit("agentRemove");
}

function spoil() {
  this.destroy();
}

function drop(lists, name, it) {
  const at = lists[name]?.indexOf(it) ?? -1;
  if (at >= 0) lists[name].splice(at, 1);
  if (lists[name]?.length === 0) delete lists[name];
}

function settled(agent, req, given) {
  const options = { __proto__: null, ...given, ...agent.options };
  if (options.socketPath) options.path = options.socketPath;
  if (options.servername || options.servername === "") return options;
  const named = req.getHeader("host");
  if (named) errors.expectString(named, "options.headers.host");
  const host = !named ? options.host : named[0] !== "[" ? named.split(":", 1)[0] : named.includes("]") ? named.slice(1, named.indexOf("]")) : named;
  options.servername = isIP(host) ? "" : host;
  return options;
}

function hand(agent, req, socket) {
  req.onSocket(socket);
  if (req.timeout !== undefined && req.timeout !== (agent.options.timeout || 0)) socket.setTimeout(req.timeout);
}

function release(agent, socket, how) {
  const name = agent.getName(how), waiting = agent.requests[name], req = socket._httpMessage;
  if (!socket.writable || socket.readableLength > 0 || socket.readableEnded) return socket.destroy();
  if (waiting?.length > 0) {
    if (socket[kHasNews]?.()) return socket.destroy();
    hand(agent, waiting[0], socket);
    return drop(agent.requests, name, waiting[0]);
  }
  if (!req || !req.shouldKeepAlive || !agent.keepAlive || how?.[kOwnJudge]) return socket.destroy();
  const free = agent.freeSockets[name] ?? [], count = free.length + (agent.sockets[name]?.length ?? 0);
  if (agent.totalSocketCount > agent.maxTotalSockets || count > agent.maxSockets || free.length >= agent.maxFreeSockets || !agent.keepSocketAlive(socket)) return socket.destroy();
  agent.freeSockets[name] = free;
  socket._httpMessage = null;
  agent.removeSocket(socket, how);
  free.push(socket.once("error", failIdle).on("data", spoil));
}

function follow(agent, socket, how) {
  const on = {
    free: () => agent.emit("free", socket, how),
    close: () => (agent.totalSocketCount--, agent.removeSocket(socket, how)),
    timeout: () => Object.values(agent.freeSockets).some(all => all.includes(socket)) && socket.destroy(),
    agentRemove() {
      on.close();
      for (const [name, f] of Object.entries(on)) socket.removeListener(name, f);
    },
  };
  for (const [name, f] of Object.entries(on)) socket.on(name, f);
}

export function Agent(given) {
  if (!(this instanceof Agent)) return new Agent(given);
  EventEmitter.call(this);
  const options = (this.options = { __proto__: null, ...given }), { agentKeepAliveTimeoutBuffer: spare, maxTotalSockets } = options;
  $$unheeded(options, "proxyEnv");
  Object.assign(this, { defaultPort: options.defaultPort || 80, protocol: options.protocol || "http:" });
  if (options.noDelay === undefined) options.noDelay = true;
  options.path = null;
  Object.assign(this, { requests: { __proto__: null }, sockets: { __proto__: null }, freeSockets: { __proto__: null }, keepAliveMsecs: options.keepAliveMsecs || 1000, keepAlive: options.keepAlive || false });
  Object.assign(this, { maxSockets: options.maxSockets || Agent.defaultMaxSockets, maxFreeSockets: options.maxFreeSockets || 256, scheduling: options.scheduling || "lifo", maxTotalSockets: maxTotalSockets ?? Infinity });
  Object.assign(this, { totalSocketCount: 0, agentKeepAliveTimeoutBuffer: Number.isFinite(spare) && spare >= 0 ? spare : 1000 });
  errors.expectOneOf(this.scheduling, "scheduling", ["fifo", "lifo"]);
  if (maxTotalSockets !== undefined) errors.expectNumber(maxTotalSockets, "maxTotalSockets", 1);
  this.on("free", (socket, how) => release(this, socket, how));
  this.on("newListener", name => $$check(name !== "keylog"));
}

Object.setPrototypeOf(Agent.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Agent, EventEmitter);
Agent.defaultMaxSockets = Infinity;

Object.assign(Agent.prototype, {
  createConnection(...args) {
    return connect(...args);
  },

  getName({ host, port, localAddress, family, socketPath } = {}) {
    return `${host || "localhost"}:${port || ""}:${localAddress || ""}${family === 4 || family === 6 ? ":" + family : ""}${socketPath ? ":" + socketPath : ""}`;
  },

  addRequest(req, given, port, localAddress) {
    const options = settled(this, req, typeof given === "string" ? { host: given, port, localAddress } : given), name = this.getName(options), busy = (this.sockets[name] ||= []), free = this.freeSockets[name] ?? [];
    const next = () => (this.scheduling === "fifo" ? free.shift() : free.pop());
    while (free[0]?.destroyed) free.shift();
    let socket = next();
    for (; socket?.[kHasNews]?.(); socket = next()) socket.destroy();
    if (free.length === 0) delete this.freeSockets[name];
    if (socket) {
      this.reuseSocket(socket, req);
      hand(this, req, socket);
      (this.sockets[name] ||= []).push(socket);
    } else if (free.length + busy.length < this.maxSockets && this.totalSocketCount < this.maxTotalSockets) {
      try {
        this.createSocket(req, options, (e, made) => (e ? (drop(this.sockets, name), req.onSocket(made, e)) : hand(this, req, made)));
      } catch (e) {
        drop(this.sockets, name);
        throw e;
      }
    } else {
      req[kHow] = options;
      (this.requests[name] ||= []).push(req);
      if (options[kOwnJudge]) Object.values(this.freeSockets).flat().find(it => !it.destroyed)?.destroy();
    }
  },

  createSocket(req, given, done) {
    const options = settled(this, req, given), timeout = req.timeout || this.options.timeout;
    if (timeout) options.timeout = timeout;
    const name = (options._agentKey = this.getName(options));
    options.encoding = null;
    let isMade = false;
    const made = (e, socket) => {
      if (isMade) return;
      isMade = true;
      if (e) return done(e);
      (this.sockets[name] ||= []).push(socket);
      this.totalSocketCount++;
      follow(this, socket, options);
      done(null, socket);
    };
    if (this.keepAlive) Object.assign(options, { keepAlive: this.keepAlive, keepAliveInitialDelay: this.keepAliveMsecs });
    const socket = this.createConnection(options, made);
    if (socket) made(null, socket);
  },

  removeSocket(socket, how) {
    const name = this.getName(how), [first] = Object.keys(this.requests);
    for (const lists of socket.writable ? [this.sockets] : [this.sockets, this.freeSockets]) if (lists[name]?.includes(socket)) drop(lists, name, socket);
    const queue = this.requests[name]?.length > 0 ? name : this.sockets[first]?.length > 0 ? undefined : first, req = this.requests[queue]?.[0], options = queue === name ? how : req?.[kHow];
    if (!req || !options) return;
    req[kHow] = undefined;
    let isMade = false;
    const made = (e, it) => {
      isMade = true;
      if (!e) return it.emit("free");
      drop(this.requests, queue, req);
      drop(this.sockets, queue);
      req.onSocket(null, e);
    };
    try {
      this.createSocket(req, options, made);
    } catch (e) {
      if (isMade) throw e;
      made(e, null);
    }
  },

  keepSocketAlive(socket) {
    socket.setKeepAlive(true, this.keepAliveMsecs);
    socket.unref();
    const hint = /^timeout=(\d+)/.exec(socket._httpMessage?.res?.headers["keep-alive"] ?? "")?.[1], usual = this.options.timeout || 0;
    const hinted = hint ? Math.max(hint * 1000 - this.agentKeepAliveTimeoutBuffer, 0) : Infinity, timeout = hinted > 0 && hinted < usual ? hinted : usual;
    if (socket.timeout !== timeout) socket.setTimeout(timeout);
    return hinted > 0;
  },

  reuseSocket(socket, req) {
    socket.removeListener("error", failIdle).removeListener("data", spoil);
    req.reusedSocket = true;
    socket.ref();
  },

  destroy() {
    for (const lists of [this.freeSockets, this.sockets]) for (const all of Object.values(lists)) for (const socket of all) socket.destroy();
  },
});

$$unlisted(Agent.prototype);

export const globalAgent = new Agent({ keepAlive: true, scheduling: "lifo", timeout: 5000, proxyEnv: undefined });
