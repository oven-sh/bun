// Routes, reloading and the members of a server.
import { existsSync } from "node:fs";
import { ask, attempt, brief, checkpoint, describe, head, membersOf, open, serve, show, until } from "./common.js";

const named = name => request => Response.json([name, request.params]);
const fixed = new Response("fixed", { headers: { "x-b": "1", "X-A": "2", "cache-control": "none", "etag": '"1"' } });
let last;
const server = serve({
  routes: {
    "/": named("root"),
    "/users/:id": named("user"),
    "/users/me": named("me"),
    "/users/:id/:__proto__": request => named("both")((last = request).clone()),
    "/api/*": named("rest"),
    "/api/off": false,
    "/methods": { GET: named("get"), POST: new Response("posted", { status: 201 }) },
    "/fixed": fixed,
    "/again": fixed,
    "/json": Response.json([1]),
    "/moved": Response.redirect("/"),
    "/blob": new Blob(["a"], { type: "text/css" }),
    "/cookies"({ cookies }) {
      (cookies.set("seen", cookies.get("a"), { httpOnly: true }), cookies.delete("b"));
      return Response.json(cookies, { headers: { "set-cookie": "own=1" } });
    },
  },
});
const paths = [
  "/",
  "/users/a%20b%ff",
  "/users/me?x",
  "/users/é/2",
  "/users/",
  "/api/a/b",
  "/api/off",
  "/methods",
  "/fixed",
  "/again",
  "/json",
  "/moved",
  "/blob",
  "/other",
];
for (const path of paths) for (const method of ["GET", "HEAD", "POST", "PUT"]) await ask(server, `${method} ${path}`);
await ask(server, "GET /fixed", 'If-None-Match: "1"');
await ask(server, "GET /fixed", 'If-Match: "2"');
await ask(server, "GET /cookies", "Cookie: a=%E2%82%AC; b=2");
show(
  await fixed.text(),
  [...fixed.headers],
  last instanceof Request,
  last.constructor.name,
  `${last}`,
  Object.prototype.toString.call(last.params),
);
show(membersOf(Object.getPrototypeOf(last)));
show(await server.fetch("/").catch(describe));
for (const count of [0, 1, 61, 62]) {
  const names = Array.from({ length: count }, (_, n) => "/:p" + n).join("");
  const look = ({ params }) =>
    Response.json([!Object.getPrototypeOf(params), Object.getOwnPropertyDescriptor(params, "p0")]);
  using server = serve({ routes: { ["/:" + names]: look } });
  await ask(server, "GET /a" + "/1".repeat(count));
}
checkpoint();

for (const options of [
  { fetch: named("fetch") },
  { fetch: named("not of node:http"), onNodeHTTPRequest() {} },
  { routes: { "/*": () => (server.reload({ routes: {} }), new Response("once")) } },
]) {
  show(server.reload(options) === server);
  for (const path of ["/", "/fixed", "/api/off", "/other"]) await ask(server, `GET ${path}`);
}

show(membersOf(Object.getPrototypeOf(server)));
const factsOf = server => {
  const { address, development, hostname, id, pendingRequests, pendingWebSockets, port, protocol, url } = server;
  const facts = JSON.stringify([
    address,
    development,
    hostname,
    id,
    pendingRequests,
    pendingWebSockets,
    port,
    protocol,
    url,
  ]);
  return port ? facts.replaceAll(port, "PORT") : facts;
};
const fetch = async request => new Response(`${request.method} ${request.url} ${await request.text()}`);
for (const options of [
  {},
  { hostname: "0.0.0.0", id: "name", development: {} },
  { hostname: "localhost", port: "0", reusePort: true },
  { unix: "socket" },
]) {
  const other = Bun.serve({ port: 0, fetch, ...options });
  show(
    factsOf(other),
    (await (await other.fetch("/a?b", { method: "POST", body: "c" })).text()).replace(other.port, "PORT"),
  );
  if (options.unix) await ask(other, "GET /");
  show(await other.stop(), other.port, existsSync("socket"));
}
show(attempt(() => serve({ fetch, port: server.port })).replace(server.port, "PORT"));
show(attempt(() => Bun.serve({ fetch, unix: "missing/socket" })));
const foreign = new Request("http://example/");
for (const name of ["requestIP", "timeout", "upgrade", "publish", "subscriberCount"])
  for (const args of [[], [foreign], [foreign, 1], ["a", 1]])
    show(
      name,
      attempt(() => server[name](...args)),
    );

// Stopping waits for what is in progress.
let respond;
server.reload({ routes: { "/wait": () => new Promise(resolve => (respond = resolve)) } });
const [idle, busy] = [open(server, head("GET /")), open(server, head("GET /wait"))];
await until(() => respond && idle.text);
let hasStopped = false;
const stopped = server.stop().then(() => (hasStopped = true));
show(brief(await idle.closed), hasStopped, server.pendingRequests, server.closeIdleConnections());
respond(new Response("last"));
show(brief(await busy.closed), await stopped);
// This one does not keep the process alive.
serve({ fetch }).unref().ref().unref();
