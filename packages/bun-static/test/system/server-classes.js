// What frameworks do with the classes of node:http, with and without TLS.
import { AsyncLocalStorage } from "node:async_hooks";
import channels from "node:diagnostics_channel";
import { EventEmitter, once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, root } from "./peers/network.json";

const identity = { key, cert: leaf + middle };
const client = { host: "127.0.0.1", ca: root, servername: "b.a.test" };
const listening = async server => (await once(server.listen(0, client.host), "listening"), server.address().port);
const textOf = async stream => Buffer.concat(await stream.toArray()).toString();
const closed = server => once(server.close(), "close");

const published = [];
for (const name of ["http.server.request.start", "http.server.response.finish", "http.client.request.start"])
  channels.subscribe(name, ({ request }) => published.push([name, request.url ?? request.path]));
const [storage, traced] = [new AsyncLocalStorage(), channels.tracingChannel("route")];
traced.start.bindStore(storage, context => context.url);
traced.subscribe({ asyncEnd: context => published.push(context.result) });

const request = Object.create(http.IncomingMessage.prototype, {
  agentName: {
    get() {
      return this.headers["user-agent"];
    },
  },
});
const response = Object.create(http.ServerResponse.prototype);
response.json = function (value) {
  this.setHeader("Content-Type", "application/json").end(JSON.stringify(value));
};
class Request extends http.IncomingMessage {}
class Response extends http.ServerResponse {}
async function route(req, res) {
  const classes = [req instanceof Request, res instanceof Response, req.socket instanceof tls.TLSSocket];
  (Object.setPrototypeOf(req, request), Object.setPrototypeOf(res, response));
  const body = await traced.tracePromise(async () => (await textOf(req)) + storage.getStore(), { url: req.url });
  res.json([classes, req.agentName, body, req.socket.servername, req.socket.alpnProtocol]);
}
for (const [module, connect] of [
  [http, net.connect],
  [https, tls.connect],
])
  for (const classes of [{}, { IncomingMessage: Request, ServerResponse: Response }]) {
    class Server extends module.Server {
      name = "subclass";
    }
    const server = new Server({ ...(module === https && identity), ...classes }, route);
    log(
      server.name,
      [EventEmitter, tls.Server, http.Server, https.Server].map(C => server instanceof C),
    );
    const [port, agent] = [await listening(server), new module.Agent({ keepAlive: true })];
    for (const path of ["/first", "/second"]) {
      const sent = module.request({ ...client, port, path, agent, method: "PUT", headers: { "User-Agent": "test" } });
      const [answer] = await once(sent.end("body"), "response");
      log(answer.statusCode, answer.headers["content-type"], await textOf(answer), published.splice(0).sort());
      if (module === https) checkpoint();
    }
    for (const bad of [
      "GET / HTTP/9\r\n\r\n",
      "GET / HTTP/1.1\r\n\r\n",
      "POST / HTTP/1.1\r\nContent-Length: x\r\n\r\n",
    ]) {
      const socket = connect({ ...client, port });
      socket.write(bad);
      log((await textOf(socket)).split("\r\n")[0]);
    }
    (agent.destroy(), await closed(server));
  }

const context = tls.createSecureContext(identity);
const secret = Buffer.from("0123456789abcdef");
const shared = { ciphers: "PSK-AES128-CBC-SHA", maxVersion: "TLSv1.2", checkServerIdentity() {} };
for (const [ours, theirs] of [
  [identity, {}],
  [{ SNICallback: (name, done) => (log(name), setImmediate(done, null, context)) }, {}],
  [{ SNICallback: (_, done) => done(Object.assign(new Error(), { code: "UNKNOWN_NAME" })) }, {}],
  [{ ...identity, ALPNProtocols: ["b", "a"] }, { ALPNProtocols: ["a", "b"] }],
  [{ ...identity, ALPNProtocols: ["b"] }, { ALPNProtocols: ["a"] }],
  [{ ...identity, ALPNCallback: ({ protocols }) => protocols[1] }, { ALPNProtocols: ["a", "b"] }],
  [{ ...identity, ca: root, requestCert: true }, identity],
  [{ ...identity, requestCert: true, rejectUnauthorized: false }, identity],
  [{ ...identity, requestCert: true }, { maxVersion: "TLSv1.2" }],
  [{ ...identity, minVersion: "TLSv1.3" }, { maxVersion: "TLSv1.2" }],
  [
    { ...shared, pskCallback: (_, name) => (log(name), secret) },
    { ...shared, pskCallback: () => ({ psk: secret, identity: "me" }) },
  ],
]) {
  const seen = [];
  const server = tls.createServer(ours, socket => {
    const { authorized, authorizationError, alpnProtocol, servername } = socket;
    seen.push(authorized, authorizationError, alpnProtocol, servername, socket.getPeerCertificate()?.subject);
    socket.end(socket.getProtocol());
  });
  server.on("tlsClientError", error => seen.push(error.code));
  const socket = tls.connect({ ...client, port: await listening(server), ...theirs });
  const outcome = await textOf(socket).catch(error => error.code);
  (await closed(server), log(outcome, seen));
}
