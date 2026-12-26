// The usual requests to Bun.serve.
const item = { id: 1, name: "an ordinary name", tags: ["a", "b"] };
async function* lines() {
  for (let n = 0; n < 20; n++) yield `line ${n}\n`;
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  routes: {
    "/items/:id": {
      GET: ({ params, headers }) =>
        Response.json(item, { headers: { "x-id": params.id, "x-host": headers.get("host") } }),
      POST: async request => Response.json(await request.json(), { status: 201 }),
    },
    "/cookie": ({ cookies }) => (cookies.set("next", cookies.get("last"), { httpOnly: true }), new Response("set")),
    "/later": async () => (await new Promise(setImmediate), new Response(new Uint8Array(100))),
    "/hello": () => new Response("hello"),
    "/page": () => new Response("<p>", { headers: { "Content-Type": "text/html", "Cache-Control": "no-store" } }),
    "/moved": () => Response.redirect("/hello"),
    "/nothing": () => new Response(null, { status: 204 }),
    "/blob": () => new Response(new Blob(["blob"])),
    "/client": request => new Response(server.requestIP(request).address + request.signal.aborted),
    "/fails": () => Promise.reject(item),
    "/echo": request => new Response(request.body),
    "/upload": async request => new Response(await request.bytes()),
    "/lines": () => new Response(lines),
    "/stream": () => new Response(ReadableStream.from(["a", "b", new Uint8Array(3)])),
  },
  fetch: request => (server.upgrade(request) ? undefined : new Response(request.url + [...request.headers])),
  error: error => Response.json(error, { status: 400 }),
  websocket: {
    open: ws => ws.subscribe("all"),
    message: (ws, message) => (ws.publish("all", message), server.publish("none", message), ws.send(message)),
  },
});
const socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
await new Promise(resolve => (socket.onopen = resolve));
const ask = async (path, init) => (await fetch(server.url + path, init)).text();
for (let n = 0; n < 500; n++) {
  for (const path of ["", `items/${n}`, "cookie", "later", "lines", "stream"])
    await ask(path, { headers: { cookie: "a=b; last=c" } });
  for (const path of ["hello", "page", "moved", "nothing", "blob", "client", "fails"]) await ask(path);
  for (const path of ["echo", "upload"])
    await ask(path, { method: "POST", body: new Uint8Array(n % 4 ? 99 : 600_000) });
  await ask("items/1", { method: "POST", body: JSON.stringify(item) });
  socket.send(n % 2 ? "text" : new Uint8Array(9));
  await new Promise(resolve => (socket.onmessage = resolve));
}
server.stop(true);
