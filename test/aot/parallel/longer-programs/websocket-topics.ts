// A program that runs for a while: WebSocket clients that publish to topics.
const server = Bun.serve<{ name: string }>({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req, server) {
    const name = new URL(req.url).pathname.slice(1);
    return server.upgrade(req, { data: { name } }) ? undefined : new Response("x", { status: 400 });
  },
  websocket: {
    open(ws) {
      ws.subscribe("all");
      if (ws.data.name.length % 2) ws.subscribe("odd");
      ws.send("hello " + ws.data.name);
    },
    message(ws, text) {
      const [topic, ...words] = String(text).split(" ");
      ws.send("self " + words.length);
      server.publish(topic, ws.data.name + ":" + words.join(" "));
    },
  },
});
const clients = await Promise.all(
  ["a", "bb", "ccc"].map(
    name =>
      new Promise<{ name: string; ws: WebSocket; got: string[] }>(done => {
        const ws = new WebSocket(server.url.href.replace("http", "ws") + name);
        const got: string[] = [];
        ws.onmessage = e => {
          got.push(e.data);
          if (got.length === 1) done({ name, ws, got });
        };
      }),
  ),
);
for (let i = 0; i < 300; i++) {
  const c = clients[i % 3];
  const before = clients.map(x => x.got.length);
  c.ws.send((i % 2 ? "all" : "odd") + " m" + i + " x");
  const want = clients.map((x, k) => before[k] + (i % 2 ? 1 : x.name.length % 2) + (k === i % 3 ? 1 : 0));
  for (let t = 0; t < 2000 && clients.some((x, k) => x.got.length < want[k]); t++) await Bun.sleep(0);
}
for (const c of clients)
  console.log(
    c.name,
    c.got.length,
    c.got.slice(0, 2).join("|"),
    c.got
      .filter(t => !t.startsWith("self"))
      .slice(-2)
      .join("|"),
  );
clients.forEach(c => c.ws.close());
server.stop(true);
