// A timeout of node:vm ends a listener of a request's signal, but not what the server has left to do.
import vm from "node:vm";
import { ask, head, open, serve, show, until } from "./common.js";

const spin = () => {
  for (;;);
};
const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
function limited(f) {
  try {
    vm.runInNewContext("f()", { f }, { timeout: 1000 });
  } catch (error) {
    show(error.code);
  }
}
let onabort, socket;
const options = {
  fetch(request, server) {
    request.signal.onabort = onabort;
    if (!server.upgrade(request)) return onabort ? new Promise(() => {}) : new Response("alive");
  },
  websocket: { open: given => void (socket = given), message() {}, close: (_, code) => show("close", code) },
};
using server = serve(options);
for (onabort of process.env.ENGINE_AT ? [() => {}, spin, block] : []) {
  socket = undefined;
  new WebSocket(server.url);
  await until(() => socket);
  limited(() => socket.terminate());
  show(server.pendingWebSockets);

  using other = serve(options);
  const client = open(other, head("GET /"));
  await until(() => other.pendingRequests);
  limited(() => other.stop(true));
  show(await client.closed);
}
onabort = null;
await ask(server, "GET /");
