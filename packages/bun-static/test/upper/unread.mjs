// The connection of a response that nobody can read any more is closed.
import { once } from "node:events";
import net from "node:net";

let open = 0;
const server = net.createServer(socket => {
  socket.on("error", () => {}).on("close", () => open--);
  socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npart"));
});
await once(server.listen(0, "127.0.0.1"), "listening");
async function ask() {
  open++;
  await (await fetch("http://127.0.0.1:" + server.address().port)).body.getReader().read();
}
for (let round = 0; round < 3; round++) {
  await ask();
  for (let n = 0; n < 40 && open; n++) (Bun.gc(true), await Bun.sleep(5));
  console.log(open);
}
process.exit();
