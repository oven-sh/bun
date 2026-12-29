// The compiler does not follow what require() answers. It reads the literal that is written in the call: the route stays
const server = require("bun").serve({ port: 0, development: true, fetch: () => new Response("x") });
const answer = await fetch(`http://127.0.0.1:${server.port}/bun:info`);
console.log(answer.status, answer.headers.get("content-type"), (await answer.text()).length > 0);
server.stop(true);
