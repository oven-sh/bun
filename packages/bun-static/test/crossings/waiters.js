// All requests wait for the same promise.
const change = Promise.withResolvers();
let waiting = 0;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch() {
    if (++waiting === 20) setImmediate(() => change.resolve(new Response(null, { status: 204 })));
    return change.promise;
  },
});
const responses = await Promise.all(Array.from({ length: 20 }, () => fetch(server.url)));
console.log(responses.map(response => response.status).join());
await server.stop();
