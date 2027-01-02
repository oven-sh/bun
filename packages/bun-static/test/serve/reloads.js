// No client is refused in a reload, even if that moves the server to the engine.
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync } from "node:fs";
import { connect as connectSecurely } from "node:tls";
import { key, leaf } from "../system/peers/network.json";
import { ask, brief, head, open, serve, show, until } from "./common.js";

/** Only the engine takes routes with a prototype. */
const unusual = routes => (process.env.ENGINE_AT ? { __proto__: {}, ...routes } : routes);
const answer = text => () => new Response(text);
async function askAgain(client, path, end) {
  client.text = "";
  client.send(head(`GET ${path}`));
  await Promise.race([client.closed, until(() => client.socket.closed || client.text.endsWith(end))]);
  show(path, brief(client.text.replace(/^(last-modified|etag).*/gim, "")));
}

await Bun.write("file", "content");
for (const start of [serve, options => Bun.serve({ unix: "socket", ...options })]) {
  const slow = Promise.withResolvers();
  const server = start({ fetch: () => slow.promise });
  const busy = open(server, head("GET /slow"));
  await until(() => server.pendingRequests);
  // It has connected, but has not been accepted.
  const waiting = open(server);
  await new Promise(process.nextTick);
  const routes = { "/bytes": new Response("bytes"), "/file": Bun.file("file"), "/get": { GET: new Response("got") } };
  server.reload({ fetch: answer("new"), routes: unusual(routes) });
  const clients = [waiting, open(server)];
  for (const client of clients)
    for (const [path, end] of Object.entries({ "/": "new", "/bytes": "bytes", "/file": "content", "/get": "got" }))
      await askAgain(client, path, end);
  show(server.pendingRequests, server.closeIdleConnections());
  await Promise.all(clients.map(({ closed }) => closed));
  const stopped = server.stop().then(() => show("stopped"));
  await Bun.sleep(1);
  show(existsSync("socket"), server.pendingRequests);
  slow.resolve(new Response("slow"));
  await stopped;
  show(brief(await busy.closed));
}
{
  using server = serve({ tls: { key, cert: leaf }, fetch: answer("old") });
  const get = async keepalive =>
    show(await (await fetch(server.url, { keepalive, tls: { rejectUnauthorized: false } })).text());
  await get(false);
  server.reload({ routes: unusual({ "/": new Response("new") }) });
  for (const keepalive of [true, false]) await get(keepalive);
}
// The requests that have arrived behind the one that reloads get their answers.
const post = path => head(`POST ${path}`, "Content-Length: 1") + "a";
// The parser joins that many.
const chunks = head("POST /body", "Transfer-Encoding: chunked") + "1\r\na\r\n".repeat(5000) + "0\r\n\r\n";
const others = head("GET /bytes") + head("GET /file") + post("/new") + head("GET /last");
for (const first of [
  head("GET /now"),
  post("/now"),
  post("/body"),
  head("GET /later"),
  head("GET /stream"),
  chunks,
  "",
]) {
  const fetch = ({ url }) => new Response(new URL(url).pathname);
  const routes = { "/bytes": new Response("/bytes"), "/file": Bun.file("file") };
  const reload = () => (server.reload({ fetch, routes: unusual(routes) }), new Response("/old"));
  const server = serve({
    idleTimeout: 0,
    routes: {
      "/": answer("ready"),
      "/now": reload,
      "/body": request => request.text().then(reload),
      "/later": () => Bun.sleep(1).then(reload),
      "/stream": () =>
        new Response(async function* () {
          yield "/old";
          await Bun.sleep(1).then(reload);
        }),
    },
  });
  const client = open(server, head("GET /"));
  await until(() => client.text.endsWith("ready"));
  await new Promise(resolve => client.socket.write(first + others, resolve));
  // The server has not read them yet.
  if (!first) reload();
  await until(() => client.socket.closed || client.text.endsWith("/last"));
  show(client.text.match(/HTTP\/1.1 \d+|content(?!-)|^\/[a-z]+/gm));
  await Promise.all([server.stop(), client.closed]);
}
// So do those that are still on their way, since the connection stays open.
for (const tls of [undefined, { key, cert: leaf }])
  for (const first of ["/now", "/later", "/large"])
    for (const cut of [0, 5, post("/new").length - 1]) {
      const fetch = async request => new Response(new URL(request.url).pathname + (await request.text()));
      const routes = { "/huge": new Response(Buffer.alloc(2e6, "-")) };
      const reload = size => (
        server.reload({ fetch, routes: unusual(routes) }),
        new Response("-".repeat(size) + "old")
      );
      const server = serve({
        tls,
        routes: { "/now": () => reload(0), "/later": () => Bun.sleep(1).then(reload), "/large": () => reload(8e6) },
      });
      const socket = tls
        ? connectSecurely({ host: "127.0.0.1", port: server.port, rejectUnauthorized: false })
        : open(server).socket;
      let text = "";
      socket.on("data", bytes => (text += `${bytes}`.replace(/-+/g, ""))).on("error", () => {});
      // Behind a request that the static server has begun to answer, that route would be a redirect.
      const rest = post("/new") + head(cut > 5 ? "GET /small" : "GET /huge") + head("GET /last");
      socket.write(head(`GET ${first}`) + rest.slice(0, cut));
      await until(() => socket.closed || text.endsWith("old"));
      socket.write(rest.slice(cut));
      await until(() => socket.closed || text.endsWith("/last"));
      show(text.match(/HTTP\/1.1 \d+|close|^\/[a-z]+/gm), server.pendingRequests);
      await Promise.all([server.stop(), until(() => socket.closed)]);
    }
{
  using server = serve({ routes: { "/": new Response(Buffer.alloc(2e7)) } });
  const { socket } = open(server, head("GET /"));
  await new Promise(resolve => socket.once("data", () => resolve(socket.pause())));
  show(server.pendingRequests);
  server.reload({ routes: { "/": new Response("small") } });
  await ask(server, "GET /");
  show(server.pendingRequests);
  socket.destroy();
  await until(() => !server.pendingRequests);
}
{
  const storage = new AsyncLocalStorage();
  using server = serve({
    fetch() {
      throw storage.enterWith("of the request");
    },
    error: () => new Response(`${storage.getStore()}`),
  });
  await ask(server, "GET /");
}
// The rejection of a handler that has closed its own connection counts as handled.
for (const schedule of [f => f(), queueMicrotask]) {
  const server = serve({
    async fetch(request) {
      schedule(() => server.stop(true));
      return new Response(await request.text());
    },
  });
  show(brief(await open(server, head("POST /", "Content-Length: 5") + "ab").closed));
}
