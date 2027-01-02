// An upload that has stalled behind an unread response does not keep the process alive.
import { once } from "node:events";
import net from "node:net";
import { checkpoint, log } from "./common.js";

if (process.env.UPLOAD_URL) {
  const body = new ReadableStream({ pull: controller => controller.enqueue(new Uint8Array(2 ** 16)) });
  globalThis.response = await fetch(process.env.UPLOAD_URL, { method: "POST", body });
} else {
  const server = net.createServer({ pauseOnConnect: true }, socket => {
    socket.on("error", () => {}).unref();
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    socket.write(Buffer.alloc(2 ** 21));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const env = { ...process.env, UPLOAD_URL: `http://127.0.0.1:${server.address().port}/` };
  const child = Bun.spawn([process.execPath, process.argv[1]], { env, timeout: 3e4 });
  const [socket] = await once(server, "connection");
  checkpoint();
  log(await child.exited);
  (socket.destroy(), server.close());
}
