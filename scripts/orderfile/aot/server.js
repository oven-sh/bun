// The client is a child, which is not traced: a server does not need the code of fetch().
if (process.argv[2] === "client") {
  const ask = async (_, client) => {
    for (let i = 0; i < 400; i++) {
      const init = i % 3 ? {} : { method: "POST", body: JSON.stringify({ client }) };
      await (await fetch(`${process.argv[3]}items/${i % 50}?client=${client}`, init)).text();
    }
  };
  console.log(JSON.stringify({ clients: (await Promise.all(Array.from({ length: 32 }, ask))).length }));
} else {
  const items = new Map();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.method === "POST")
        return request.json().then(item => new Response(`${items.set(pathname, item).size}`));
      if (!items.has(pathname))
        return new Response("missing", { status: 404, headers: { "cache-control": "no-store" } });
      return Response.json({ item: items.get(pathname), agent: request.headers.get("user-agent") });
    },
  });
  const client = Bun.spawn([process.execPath, "client", `http://127.0.0.1:${server.port}/`]);
  console.log((await client.stdout.json()).clients);
  process.exit(await client.exited);
}
