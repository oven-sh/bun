// A server that is not in development has no /bun:info route: the request is the handler's to answer
const off = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  development: false,
  fetch: request => new Response("handler " + new URL(request.url).pathname),
});
// Without `development`, and without --watch or --hot, a server is not in development
const plain = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: request => new Response("handler " + new URL(request.url).pathname),
});
for (const server of [off, plain]) {
  const response = await fetch(`http://127.0.0.1:${server.port}/bun:info`);
  console.log(response.status, await response.text(), server.development);
  await server.stop(true);
}
console.log("stopped");
