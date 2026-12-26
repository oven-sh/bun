// Other code reads and extends the objects of a server.
const run = require(process.argv[2]);
const [read, mark] = [run("x => x.params.id"), run("x => void (x.user = 'me')")];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: {
    "/:id"(request) {
      console.log(read(request), request.params.id, Reflect.ownKeys(request));
      mark(request);
      console.log(request.user, request.params.id, request.cookies.size, Reflect.ownKeys(request));
      return new Response();
    },
  },
});
async function main() {
  console.log((await fetch(`${server.url}1`)).status);
  for (const o of [new Response(), new Headers(), new Blob(), new ReadableStream(), new MessageChannel()])
    console.log((mark(o), o.user), Reflect.ownKeys(o));
  require("node:vm").runInNewContext("0");
  console.log((await fetch(`${server.url}2`)).status);
  await server.stop(true);
}
main();
