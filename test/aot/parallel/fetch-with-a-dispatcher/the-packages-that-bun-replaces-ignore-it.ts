// The real node-fetch, isomorphic-fetch and @vercel/fetch use node:http, which knows no dispatcher.
using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("native") });
(globalThis as any)[Symbol.for("undici.globalDispatcher.1")] = {
  dispatch(_opts: unknown, handler: any) {
    handler.onHeaders(200, [], () => {}, "OK");
    handler.onData("dispatched");
    handler.onComplete([]);
  },
};

for (const send of [fetch, require("node-fetch"), require("isomorphic-fetch"), require("@vercel/fetch")()]) {
  console.log(await (await send(server.url.href)).text());
}

/* Output:
dispatched
native
native
native
*/
