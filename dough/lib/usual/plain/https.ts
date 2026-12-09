"use dough";
import { urlToHttpOptions } from "node:url";
import { Agent as Plain, kOwnJudge, ways } from "./http-agent.ts";
import { ClientRequest } from "./http-client.ts";
import { equip, kListener, setUp } from "./http-server.ts";
import { checkServerIdentity, connect, Server as Listener } from "./tls.ts";

const errors = require("internal/errors"), ids = new WeakMap(), TEXTS = "ca cert clientCertEngine ciphers key pfx rejectUnauthorized servername minVersion maxVersion secureProtocol crl honorCipherOrder ecdhCurve dhparam secureOptions sessionIdContext sigalgs privateKeyIdentifier privateKeyEngine";
let count = 0;

ways.judge = checkServerIdentity;

function keyOf(it) {
  if (typeof it !== "object" || it === null) return `${it}`;
  if (Array.isArray(it)) return it.map(each => (each == null ? "" : keyOf(each))).join();
  if (ArrayBuffer.isView(it)) return `${it instanceof DataView ? Buffer.from(it.buffer, it.byteOffset, it.byteLength) : it}`;
  if (it instanceof ArrayBuffer) return `${Buffer.from(it)}`;
  if (it.pem != null) return keyOf(it.pem);
  if (!ids.has(it)) ids.set(it, ++count);
  return `[object #${ids.get(it)}]`;
}

export function Agent(options) {
  if (!(this instanceof Agent)) return new Agent(options);
  Plain.call(this, { ...options, defaultPort: options?.defaultPort ?? 443, protocol: options?.protocol ?? "https:" });
  Object.assign(this, { maxCachedSessions: this.options.maxCachedSessions ?? 100, _sessionCache: { map: {}, list: [] } });
}

Object.setPrototypeOf(Agent.prototype, Plain.prototype);
Object.setPrototypeOf(Agent, Plain);

Object.assign(Agent.prototype, {
  createConnection(options) {
    $$check(typeof options === "object" && options !== null);
    const key = !options[kOwnJudge] && options._agentKey, session = key && this._getSession(key), socket = connect(session ? { session, ...options } : options);
    return key ? socket.on("session", it => this._cacheSession(key, it)).once("close", hasFailed => hasFailed && this._evictSession(key)) : socket;
  },

  getName(options = {}) {
    const part = name => {
      const it = options[name];
      if (["rejectUnauthorized", "honorCipherOrder", "secureOptions"].includes(name)) return it === undefined ? "" : it;
      return !it || (name === "servername" && it === options.host) ? "" : name === "sigalgs" ? JSON.stringify(it) : keyOf(it);
    };
    $$unheeded(options, "pfx certFile keyFile caFile");
    const more = [options.allowPartialTrustChain && "allowPartialTrustChain", options.secureContext && "secureContext=" + keyOf(options.secureContext), options.ca && keyOf(options.ca) === "" && "ca=empty", options[kOwnJudge]];
    return [Plain.prototype.getName.call(this, options), ...TEXTS.split(" ").map(part), ...more.filter(it => it)].join(":");
  },

  _getSession(key) {
    return this._sessionCache.map[key];
  },

  _cacheSession(key, session) {
    const { map, list } = this._sessionCache;
    if (this.maxCachedSessions === 0) return;
    if (!map[key] && list.length >= this.maxCachedSessions) delete map[list.shift()];
    if (!map[key]) list.push(key);
    map[key] = session;
  },

  _evictSession(key) {
    const { map, list } = this._sessionCache;
    if (list.includes(key)) list.splice(list.indexOf(key), 1), delete map[key];
  },
});

export const globalAgent = new Agent({ keepAlive: true, scheduling: "lifo", timeout: 5000, proxyEnv: undefined });

export function Server(options, listener) {
  if (!(this instanceof Server)) return new Server(options, listener);
  if (typeof options === "function") [options, listener] = [{}, options];
  else if (options != null) errors.expectObject(options, "options");
  const secure = new Listener({ noDelay: true, ALPNProtocols: options?.ALPNCallback ? undefined : ["http/1.1"], ...options, allowHalfOpen: true });
  setUp.call(this, { ...options, [kListener]: secure }, listener);
  this[kListener] = secure;
  this.on("tlsClientError", (e, socket) => this.emit("clientError", e, socket) || socket.destroy(e));
}

Object.setPrototypeOf(Server.prototype, Listener.prototype);
Object.setPrototypeOf(Server, Listener);
for (const name of ["addContext", "setSecureContext", "getTicketKeys", "setTicketKeys"]) {
  Server.prototype[name] = function (...args) {
    return this[kListener][name](...args);
  };
}
equip(Server.prototype);

export function createServer(options, listener) {
  return new Server(options, listener);
}

export function request(...args) {
  const options = typeof args[0] === "string" ? urlToHttpOptions(new URL(args.shift())) : args[0] instanceof URL ? urlToHttpOptions(args.shift()) : {};
  if (args[0] && typeof args[0] !== "function") Object.assign(options, args.shift());
  options._defaultAgent = $$exported("https", "globalAgent", globalAgent);
  return new ClientRequest(options, ...args);
}

export function get(input, options, done) {
  const made = request(input, options, done);
  made.end();
  return made;
}
