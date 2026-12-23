// A server that is not in development has no /bun:info route: the request is the handler's to answer
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  development: false,
  fetch: request => new Response("handler " + new URL(request.url).pathname),
});
const response = await fetch(`http://127.0.0.1:${server.port}/bun:info`);
console.log(response.status, await response.text(), server.development);
await server.stop(true);
console.log("stopped");
