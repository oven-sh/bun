// A reader that only begins to wait after a collection still keeps the process alive, which nothing else here does.
import net from "node:net";
import { log } from "./common.js";

let socket;
const server = net.createServer(accepted => {
  socket = accepted.unref();
  socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n"));
});
async function open(rest) {
  const reader = (await fetch(`http://127.0.0.1:${server.address().port}/`)).body.getReader();
  for (let n = 0; n < 3; n++) (await Bun.sleep(2), Bun.gc(true));
  setTimeout(() => socket.end(rest), 50).unref();
  return reader;
}
server.listen(0, "127.0.0.1", async () => {
  server.unref();
  log((await (await open("2\r\nab\r\n0\r\n\r\n")).read()).value.length);
  log(await (await open("0\r\n\r\n")).closed);
});
