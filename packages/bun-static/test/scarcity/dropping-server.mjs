import { drop, fill, work } from "./dropped.mjs";

function answer(step) {
  if (step === "/stop") setTimeout(() => server.stop(true), 100);
  return step === "/fill" ? fill() : step === "/drop" ? drop() : work();
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: request => new Response(String(answer(new URL(request.url).pathname))),
});
console.log(server.port);
