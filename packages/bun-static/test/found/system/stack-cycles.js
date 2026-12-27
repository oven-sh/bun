// As full-stack.js. The server puts the library on a cycle of the call graph, so that it has checks of the stack too.
const log = (...values) => console.log(...values);
/** Tries it with more and more room until it returns. */
function atOverflow(f) {
  function descend() {
    try {
      return descend() + 1;
    } catch {
      return (f(), 0);
    }
  }
  descend();
}
async function server() {
  const server = Bun.serve({ port: 0, fetch: () => new Response("a") });
  log(await (await fetch(server.url)).text());
  let promise;
  atOverflow(() => void (promise = server.stop()));
  await promise;
}
async function file() {
  let promise;
  atOverflow(() => void (promise = Bun.write("file", "abc")));
  log(await promise);
  atOverflow(() => void (promise = Bun.file("file").text()));
  log(await promise);
}

if (process.argv[2]) for (const f of [server, file]) await f();
else log("all");
