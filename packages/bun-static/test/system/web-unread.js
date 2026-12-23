// A response that nothing reads neither stops its upload nor keeps its connection for good.
import { once } from "node:events";
import net from "node:net";
import { checkpoint, log } from "./common.js";

let closed;
const server = net.createServer(socket => {
  closed = new Promise(resolve => socket.on("error", () => {}).on("close", resolve));
  socket.once("data", head => {
    socket.write("HTTP/1.1 200 OK\r\nContent-Length: 100000000\r\n\r\n");
    if (head.includes("POST")) return socket.write(Buffer.alloc(2 ** 21));
    const timer = setInterval(() => socket.write("a"), 20);
    socket.on("close", () => clearInterval(timer));
  });
});
await once(server.listen(0, "127.0.0.1"), "listening");
const url = `http://127.0.0.1:${server.address().port}/`;

const { readable, writable } = new TransformStream();
const writer = writable.getWriter();
writer.write("a");
const response = await fetch(url, { method: "POST", body: readable });
checkpoint();
for (let n = 0; n < 8; n++) await writer.write(new Uint8Array(2 ** 23));
log("sent", await writer.close(), await response.body.cancel());

// The timer above leaves the program no rest.
await (async () => void (await (await fetch(url)).body.getReader().read()))();
await closed;
log("closed");
server.close();
