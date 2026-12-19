// Bun's native code takes no options from Object.prototype.
import { scryptSync } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { key, leaf, middle, root } from "../../system/peers/network.json";

const log = (...values) => console.log(JSON.stringify(values));
const inherit = members => Object.assign(Object.prototype, members);
const outcome = f => Promise.try(f).catch(error => error.code);
const serve = (fetch, more) => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch, ...more });
const secureServer = () => serve(() => new Response("trusted"), { tls: { key, cert: leaf + middle } });
const get = (url, init) => outcome(() => fetch(url, init).then(response => response.text()));

const CASES = {
  async children() {
    const cmd = ["sh", "-c", 'echo $0 $GIVEN; [ "$PWD" = / ] && echo moved'];
    inherit({ env: { GIVEN: "inherited" }, cwd: "/", argv0: "other", PATH: "/none" });
    log(String(Bun.spawnSync(cmd).stdout), await Bun.spawn({ cmd }).stdout.text(), !!Bun.which("sh"));
    log(await Bun.spawn(cmd, Object.create({ argv0: "of a parent" })).stdout.text());
  },
  async files() {
    (fs.writeFileSync("a", "old"), fs.mkdirSync("d/e", { recursive: true }));
    inherit({ flag: "a", mode: 0o777, encoding: "hex", recursive: true, throwIfNoEntry: false });
    (fs.writeFileSync("a", "61", {}), fs.writeFileSync("b", "", { flag: "wx" }));
    log(fs.readFileSync("a", { encoding: "utf8" }), fs.statSync("b").mode & 0o111);
    log(await outcome(() => fs.statSync("none", {})), await outcome(() => fs.mkdirSync("f/g", 0o700)));
    await outcome(() => fs.rmSync("d", { force: true }));
    log(fs.readdirSync(".", {}).sort(), fs.readFileSync(fs.openSync("a"), {}).length);
  },
  messages() {
    inherit({ headers: { added: "1" }, status: 302, method: "POST", redirect: "manual", type: "text/html" });
    const [request, response] = [new Request("http://a.test/"), new Response(null)];
    log(request.method, request.redirect, [...request.headers], response.status, [...response.headers]);
    log(new Blob([]).type, new Response(null, new Response(null, { status: 404 })).status);
  },
  cost: () => (inherit({ N: 2, r: 2 }), log(scryptSync("a", "b", 8).toString("hex"))),
  async verification() {
    using server = secureServer();
    inherit({ NODE_TLS_REJECT_UNAUTHORIZED: "0" });
    const socket = tls.connect(server.port, "127.0.0.1");
    (log(await outcome(() => once(socket, "secureConnect"))), socket.destroy());
  },
  async requestsUnderWay() {
    using secure = secureServer();
    using plain = serve(() => Response.redirect(secure.url.href));
    fs.writeFileSync("root.pem", root);
    const replies = [get(plain.url.href), get(secure.url.href, { tls: { ca: root, serverName: "other.test" } })];
    inherit({ caFile: "root.pem", serverName: "localhost", secure: { hostname: "127.0.0.1" } });
    log(await Promise.all(replies));
  },
  async session() {
    using server = secureServer();
    inherit({ tls: { rejectUnauthorized: false } });
    const session = new Bun.FetchSession();
    delete Object.prototype.tls;
    log(await get(server.url.href, { session }));
  },
  async addresses() {
    using server = serve(({ url }) => (log(new URL(url).hostname), new Response()));
    inherit({ unix: "none", host: "other.test" });
    await once(net.connect(server.port, "127.0.0.1").end("GET / HTTP/1.0\r\nHost: a.test\r\n\r\n").resume(), "close");
  },
  async handshake() {
    using server = serve(({ headers }) => (log(headers.has("added")), new Response()));
    inherit({ headers: { added: "1" } });
    await new Promise(resolve => (new WebSocket("ws://127.0.0.1:" + server.port).onclose = resolve));
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
