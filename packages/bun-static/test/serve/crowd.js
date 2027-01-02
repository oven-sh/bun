// One turn serves more sockets than one wait finds, and the other descriptors lose no events by that.
import { createServer } from "node:net";
import { checkpoint, head, open, serve, show, until } from "./common.js";

let [served, inFirstTurn] = [0];
using server = serve({
  idleTimeout: 0,
  fetch() {
    if (!served++) setImmediate(() => (inFirstTurn = served));
    return new Response("done");
  },
});
const other = createServer(socket => socket.on("data", () => socket.write("done")));
await new Promise(resolve => other.listen(0, "127.0.0.1", resolve));
const clients = Array.from({ length: 440 }, (_, n) => open(n % 11 ? server : other.address(), head("GET /")));
const answers = () => until(() => clients.every(({ text }) => text.endsWith("done")));
await answers();
for (let round = 0; round < 3; round++, checkpoint()) {
  await new Promise(setImmediate);
  [served, inFirstTurn] = [0];
  for (const client of clients) ((client.text = ""), client.send(head("GET /")));
  (await answers(), await until(() => inFirstTurn));
  show(served, inFirstTurn > 256);
}
for (const { socket } of clients) socket.end();
other.close();
