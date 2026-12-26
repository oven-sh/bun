// The engine's ws and node:http2, with the library's agents, servers and modules.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { log } from "./common.js";
import { key, leaf, middle, other, root } from "./peers/network.json";

const outcome = (o, name) => new Promise(resolve => o.on(name, () => resolve(name)).on("error", e => resolve(e.code)));
const refusal = () => Object.assign(new Error(), { code: "REFUSED" });
const refusing =
  connect =>
  (...args) =>
    connect(...args).destroy(refusal());
const GUARDS = [
  [dns, "lookup", () => (_name, _options, done) => process.nextTick(done, refusal())],
  [net, "connect", refusing],
  [tls, "connect", refusing],
  [tls, "createSecureContext", create => options => create({ ...options, ca: other })],
];
async function withEachGuard(f) {
  for (const [module, name, wrap] of GUARDS) {
    const first = module[name];
    module[name] = wrap(first);
    log(name, await f());
    module[name] = first;
  }
  log(await f());
}
await withEachGuard(() => {});

if (process.env.ENGINE_AT) {
  const [WebSocket, http2] = [require("ws"), require("node:http2")];
  const identity = { key, cert: leaf + middle };
  const fetch = (request, server) => void server.upgrade(request);
  const secure = Bun.serve({ port: 0, tls: identity, fetch, websocket: { message() {} } });
  const open = options => outcome(new WebSocket("wss://localhost:" + secure.port, options), "open");
  class Plain extends https.Agent {}
  class Custom extends https.Agent {
    createConnection(...args) {
      return (log("custom"), super.createConnection(...args));
    }
  }
  for (const Agent of [http.Agent, https.Agent, Plain, Custom])
    for (const options of [{}, { tls: { rejectUnauthorized: true } }, { tls: { ca: other }, family: 4 }])
      log(await open({ agent: new Agent({ rejectUnauthorized: false }), ...options }));

  const servers = { http: http2.createServer().listen(0), https: http2.createSecureServer(identity).listen(0) };
  const trust = { ca: root, servername: "b.a.test" };
  const connect = scheme =>
    outcome(http2.connect(scheme + "://localhost:" + servers[scheme].address().port, trust), "connect");
  await withEachGuard(async () => [await connect("http"), await connect("https"), await open({ ...trust, family: 4 })]);

  const sockets = new WebSocket.Server({ noServer: true });
  const server = http.createServer(request =>
    sockets.handleUpgrade(request, request.socket, Buffer.alloc(0), peer => peer.on("message", x => peer.send(x))),
  );
  await outcome(server.listen(0), "listening");
  const client = new WebSocket("ws://127.0.0.1:" + server.address().port);
  await outcome(client, "open");
  for (const size of [1, 1e6, 1]) log((client.send(Buffer.alloc(size)), await outcome(client, "message")));
  process.exit();
}
