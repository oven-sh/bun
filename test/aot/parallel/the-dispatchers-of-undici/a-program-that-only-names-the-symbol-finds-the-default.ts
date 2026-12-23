// What a copy of undici in a bundle does. Nothing here imports the module.
using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("sent") });
const dispatcher = (globalThis as any)[Symbol.for("undici.globalDispatcher.1")];

await new Promise((onComplete, onError) => {
  const onData = (chunk: Uint8Array) => console.log(dispatcher.constructor.name, String(chunk));
  const opts = { origin: server.url.origin, path: "/", method: "GET" };
  dispatcher.dispatch(opts, { onConnect() {}, onHeaders() {}, onData, onComplete, onError });
});

/* Output:
Agent sent
*/
