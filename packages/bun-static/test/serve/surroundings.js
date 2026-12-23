// A server among contexts, other realms, replaced globals and the objects of the engine.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { openSync, writeSync } from "node:fs";
import { runInNewContext, runInThisContext } from "node:vm";
import embedded from "../system/peers/network.json" with { type: "file" };
import { ask, attempt, brief, checkpoint, describe, head, open, pattern, serve, show, until } from "./common.js";

const frame = text => String.fromCharCode(129, 128 | text.length, 0, 0, 0, 0) + text;
async function connect(server) {
  const fields = ["Upgrade: websocket", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13"];
  const client = open(server, head("GET /", "Connection: Upgrade", ...fields));
  await until(() => client.text);
  return ((client.text = ""), client);
}
const later = () => new Promise(resolve => setTimeout(resolve, 1, new Response("later")));

{
  // The process ends with the entry, and has failed, even if the engine only starts later.
  using server = serve({ fetch() {} });
  Promise.reject(new Error("unhandled"));
  await later();
  show(process.exitCode);
  process.exitCode = 5;
}
{
  // A response that waits for its client leaves a large heap. Under ASan the heap cannot get that large.
  const ballast = [1, 2, 3].map(() => new Uint8Array(process.env.IS_ASAN ? 0 : 4e8));
  using server = serve({ fetch: () => new Response(pattern(2e7)) });
  show(brief(await open(server, head("GET /", "Connection: close")).closed), ballast.splice(0).length);
}
{
  const storage = new AsyncLocalStorage();
  const note = (...values) => show(storage.getStore() ?? "none", ...values);
  let newest;
  const server = serve({
    routes: {
      "/idle": new Response(),
      "/wait": request => new Promise(() => (request.signal.onabort = () => note(server.closeIdleConnections()))),
    },
    fetch: request => void storage.run("upgrade", () => server.upgrade(request)),
    websocket: {
      open: socket => ((newest = socket).subscribe("all"), note("open")),
      message: socket => (note("message"), storage.enterWith("left behind"), socket.send("a")),
      close: socket => note("close", socket.publish("all", "gone")),
    },
  });
  open(server, head("GET /idle"));
  const [client] = [await connect(server), await connect(server), await connect(server)];
  client.send(frame("1") + frame("2"));
  await until(() => client.text.length === 6);
  storage.run("close", () => newest.close());
  open(server, head("GET /wait"));
  await until(() => server.pendingRequests);
  storage.run("stop", () => server.stop(true));
}
checkpoint();
{
  class Derived extends Promise {
    then() {
      throw new Error("not called");
    }
  }
  const results = [
    () => new Derived(resolve => resolve(later())),
    () => Object.setPrototypeOf(later(), null),
    () => Object.create(Promise.prototype),
    () => new Proxy(later(), {}),
    () => runInNewContext("(async () => await later())()", { later }),
    () => runInNewContext("Promise.reject(1)"),
  ].slice(0, process.env.ENGINE_AT ? undefined : 2);
  const error = () => runInNewContext("(async () => await later())()", { later });
  using server = serve({ routes: { "/:n": ({ params }) => results[params.n]() }, error, development: false });
  for (const n in results) await ask(server, `GET /${n}`);
}
{
  execFileSync("mkfifo", ["pipe"]);
  const fd = openSync("pipe", "r+");
  const routes = {
    "/": () => new Response(Bun.file(embedded)),
    "/listed": () => new Response(Bun.embeddedFiles[0] ?? Bun.file(embedded)),
    "/pipe": Bun.file("pipe"),
  };
  using server = serve({ routes });
  for (const path of process.env.ENGINE_AT ? ["", "listed"] : [""])
    for (const range of ["bytes=1-8", "bytes=-3", "bytes=9999999-"]) {
      const response = await fetch(server.url + path, { headers: { range } });
      show(response.status, response.headers.get("content-range"), [await response.text()]);
    }
  const client = open(server, head("GET /pipe"));
  await until(() => server.pendingRequests);
  writeSync(fd, "written later");
  await until(() => client.text.includes("written later"));
}
checkpoint();
if (process.env.ENGINE_AT) {
  const rewritten = (body, element) => new HTMLRewriter().on("p", { element }).transform(new Response(body));
  const [blob, sockets] = [await rewritten("blob", () => {}).blob(), []];
  const optionsOf = version => ({
    fetch: (request, given) => (given.upgrade(request) ? undefined : Response.json(given === server)),
    error: error => new Response(describe(error)),
    websocket: {
      open: socket => (sockets.push(socket), socket.subscribe("all")),
      message: (socket, text) => socket.publish("all", version + text),
    },
  });
  const routes = {
    "/throws": () => rewritten("<p>", () => BigInt("a")),
    "/missing": () => rewritten(Bun.file("missing"), () => {}),
    "/cookies"({ cookies }) {
      for (const [name, Cookie] of Object.entries({ a: Bun.Cookie, b: runInThisContext("Bun.Cookie") })) {
        const cookie = new Cookie(name, "first", { expires: 1e9, httpOnly: true });
        (cookies.set(cookie), cookies.set(Cookie.parse(`${name}2=a%20b; Domain=a.b; Max-Age=3`)));
        Object.assign(cookie, { value: "a b", expires: 2e9 });
        show(cookie, `${cookie}`, cookies.get(name));
      }
      return new Response();
    },
  };
  using server = serve({ ...optionsOf("old "), routes });
  for (const path in routes) await ask(server, `GET ${path}`);
  const before = await connect(server);
  show(
    sockets[0].send(blob),
    attempt(() => sockets[0].send(runInThisContext("Bun.file('a')"))),
  );
  // Only the engine takes routes with a prototype.
  server.reload({ ...optionsOf("new "), routes: { __proto__: {}, ...routes } });
  const after = await connect(server);
  (before.send(frame("before")), after.send(frame("after")));
  await until(() => before.text.endsWith("after") && after.text.endsWith("before"));
  show(brief(before.text), brief(after.text), server.subscriberCount("all"), server.pendingWebSockets);
  for (const path of ["/", "/cookies"]) await ask(server, `GET ${path}`);
}
if (process.env.ENGINE_AT) {
  // These requests have begun before the engine takes over.
  const answer = text => () => new Response(text);
  using server = serve({ fetch: answer("old"), routes: { "/a": answer("old a"), "/b": new Response("old b") } });
  const clients = ["/", "/a", "/b", "/", "/a", "/c"].map(path => open(server, `GET ${path} HTTP/1.1\r\n`));
  const finish = client => (client.send("Host: example\r\nConnection: close\r\n\r\n"), client.closed);
  await ask(server, "GET /");
  server.reload({
    fetch: answer("new"),
    routes: { "__proto__": { "/b": answer("inherited") }, "/a": answer("new a"), "/c": new Response("c") },
  });
  for (const client of clients.splice(0, 3)) show(brief(await finish(client)));
  show(/^HTTP.1.1 307[^]*location: \.\/c\r|\nc$/i.test(await finish(clients.pop())));
  server.reload({ fetch: answer("newer") });
  for (const client of clients) show(brief(await finish(client)));
}
{
  // Nothing takes these errors, but the entry is still waiting.
  const message = (socket, text) => (text === "rejects" ? Promise.reject(text) : socket.send(JSON.parse(text)));
  using server = serve({ fetch: request => void server.upgrade(request), websocket: { message } });
  const client = await connect(server);
  if (process.env.ENGINE_AT !== "2") client.send(frame("throws") + frame("rejects"));
  client.send(frame('"alive"'));
  await until(() => client.text);
  show(brief(client.text));
  setInterval(() => {}, 1000);
}
{
  await Bun.write("file", "content");
  for (const name of ["Headers", "Blob"]) globalThis[name] = class {};
  Object.defineProperty(Object.prototype, "head", { value: 2, writable: true });
  const routes = {
    "/": ({ cookies }) =>
      new Response(async function* () {
        yield cookies.get("a");
      }),
    "/file": Bun.file("file"),
  };
  using server = serve({ routes });
  await ask(server, "GET /", "Cookie: a=b");
}
