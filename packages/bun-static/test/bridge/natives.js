// Static objects as the arguments of native code.
import util from "node:util";
import v8 from "node:v8";
import vm from "node:vm";

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return [e.name, e.code, e.message].join(" ");
  }
}
console.log("run time");

// A missing option
{
  const server = Bun.serve({
    port: 0,
    fetch: (request, server) => void server.upgrade(request, { data: request.headers.has("sec-websocket-extensions") }),
    websocket: { open: socket => socket.send(`${socket.data}`), message() {} },
  });
  for (const options of [{}, { perMessageDeflate: false }]) {
    const socket = new WebSocket(server.url.href, options);
    console.log(await new Promise(resolve => (socket.onmessage = event => resolve(event.data))));
    socket.close();
  }
  server.stop(true);
  console.log(attempt(() => new Request({})));
}
// Many keys
{
  const table = {
    get first() {
      return 1;
    },
  };
  for (let n = 0; n < 3e5; n++) table["k" + n] = n;
  console.log(vm.runInThisContext("Reflect.ownKeys")(table).length);
}
// Buffers in collections, and a proxy for an instance
{
  console.log(v8.deserialize(v8.serialize([new Map([[Buffer.from("k"), new Set([Buffer.from("v")])]])])));
  class Point {
    x = 1;
  }
  console.log(util.isDeepStrictEqual(new Proxy(new Point(), {}), new Point()));
}
// Detached buffers
{
  const [sent, unsent] = [new Uint8Array(4), new Uint8Array(4)];
  const sizeOf = vm.runInThisContext("view => () => view.length")(sent);
  (sent.buffer.transfer(), unsent.buffer.transfer());
  console.log(sizeOf(), vm.runInThisContext("view => view.buffer.detached")(unsent), Bun.inspect(unsent));
}
// The stack of an awaited failure
await (async () => {
  try {
    await Bun.connect({ hostname: "127.0.0.1", port: 1, socket: { data() {} } });
  } catch (error) {
    console.log(error.stack.split("\n")[0]);
  }
})();
// JSON of instances
{
  class Row {
    #id = 1;
    when = new Date(0);
    inner = { toJSON: key => key + this.#id };
  }
  console.log(
    await Response.json([new Row(), undefined], { status: 201 }).text(),
    attempt(() => Response.json([1n])),
  );
}
// A polyfill's store is ignored
crypto.subtle = {};
console.log(typeof crypto.subtle.digest);
