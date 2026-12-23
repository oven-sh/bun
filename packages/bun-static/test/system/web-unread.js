// A response that nothing reads neither stops its upload nor keeps its connection for good.
import { once } from "node:events";
import net from "node:net";
import { checkpoint, log } from "./common.js";

if (process.env.ECHO) {
  const body = new ReadableStream({ pull: controller => controller.enqueue(new Uint8Array(2 ** 16)) });
  globalThis.response = await fetch(process.env.ECHO, { method: "POST", body });
  await once(process, "beforeExit");
  process.exit();
}
const echo = net.createServer(socket => {
  socket.write("HTTP/1.1 200 OK\r\n\r\n");
  socket.on("error", () => {}).pipe(socket);
});
await once(echo.listen(0, "127.0.0.1"), "listening");
const env = { ...process.env, ECHO: `http://127.0.0.1:${echo.address().port}/` };
log("stalled", await Bun.spawn([process.execPath, process.argv[1]], { env, timeout: 3e4 }).exited);
echo.close();

let closed;
const server = net.createServer(socket => {
  closed = new Promise(resolve => socket.on("error", () => {}).on("close", resolve));
  socket.once("data", head => {
    socket.write("HTTP/1.1 200 OK\r\nContent-Length: 100000000\r\n\r\n");
    if (head.includes("/large")) return socket.write(Buffer.alloc(2 ** 21));
    const timer = setInterval(() => socket.write("a"), 20);
    socket.on("close", () => clearInterval(timer));
  });
});
await once(server.listen(0, "127.0.0.1"), "listening");
const url = `http://127.0.0.1:${server.address().port}/`;

const { readable, writable } = new TransformStream();
const writer = writable.getWriter();
writer.write("a");
const response = await fetch(`${url}large`, { method: "POST", body: readable });
checkpoint();
for (let n = 0; n < 8; n++) await writer.write(new Uint8Array(2 ** 23));
log("sent", await writer.close(), await response.body.cancel());

const controller = new AbortController();
const dropped = new WeakRef(await fetch(`${url}large`, { signal: controller.signal }).then(({ body }) => body));
await Bun.sleep(100);
// Bun.gc would close the connection itself.
for (let n = 0; n < 100 && dropped.deref(); n++) {
  await new Promise(setImmediate);
  for (let k = 0; k < 20; k++) globalThis.garbage = Array.from({ length: 1e4 }, () => [k]);
}
controller.abort();
const late = Promise.withResolvers();
const timer = setTimeout(late.resolve, 4000, "still open");
log(await Promise.race([closed.then(() => "aborted"), late.promise]), clearTimeout(timer));

// The interval above leaves the program no rest.
await (async () => void (await (await fetch(url)).body.getReader().read()))();
await closed;
log("closed");
server.close();
