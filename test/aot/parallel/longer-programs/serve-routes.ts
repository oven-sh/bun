// A program that runs for a while: Bun.serve with routes, parameters and a fallback.
const users = ["ann", "bob", "cid"];
let calls = 0;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: {
    "/": new Response("home"),
    "/users/:id": req => {
      calls++;
      const user = users[+req.params.id];
      return user
        ? Response.json({ user, query: Object.fromEntries(new URL(req.url).searchParams) })
        : new Response("none", { status: 404 });
    },
    "/echo": {
      POST: async req => new Response((await req.text()).split("").reverse().join("")),
      GET: () => new Response("post only", { status: 405 }),
    },
    "/files/*": req => new Response(new URL(req.url).pathname.slice(7)),
  },
  fetch: () => new Response("fallback", { status: 404 }),
  error: e => new Response(e.message, { status: 500 }),
});
const out: string[] = [];
let total = 0;
for (let i = 0; i < 400; i++) {
  const all = await Promise.all(
    ["/", "/users/" + (i % 4) + "?k=" + i, "/files/a/" + i, "/x" + i].map(path =>
      fetch(server.url + path.slice(1)).then(async r => [r.status, await r.text()] as const),
    ),
  );
  for (const [status, text] of all) total += status + text.length;
  if (i % 80 === 0) out.push(all.map(a => a.join(":")).join(" | "));
  const echo = await fetch(server.url + "echo", { method: "POST", body: "abc" + i });
  total += (await echo.text()).charCodeAt(0);
}
console.log(out.join("\n"));
console.log(total, calls, (await fetch(server.url + "echo")).status);
server.stop(true);
