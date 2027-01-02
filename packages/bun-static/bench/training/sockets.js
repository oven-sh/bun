// node:net.

import net from "node:net";
import { chunk, event, repeat } from "./common.js";

let count = 0;
const server = net.createServer(s => (count++ % 2 ? s.pipe(s) : s.setNoDelay().on("data", d => s.write(d))));
await event(server.listen(0, "127.0.0.1"), "listening");
let socket;
await repeat(12000, async n => {
  socket ??= net.connect(server.address().port, "127.0.0.1").setTimeout(n % 3 ? 0 : 1e5);
  (socket.write(chunk(n)), await event(socket, "data"));
  if (!(n % 8)) (await event(socket.end(), "close"), (socket = undefined));
});
