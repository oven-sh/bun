// N sequential fetches against a Bun.serve in the same process; no setImmediate, no timers
const N = +process.argv[2] || 200;
const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
for (let i = 0; i < N; i++) await (await fetch(server.url)).text();
server.stop(true);
