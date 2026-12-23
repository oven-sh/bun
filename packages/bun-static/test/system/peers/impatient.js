// Notes each request in a file, and hangs up on a client that sends none for two seconds. Prints its ports.
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { key, leaf, middle } from "./network.json";

const timers = new Map();
async function respond(request, response) {
  clearTimeout(timers.get(request.socket.remotePort));
  let length = 0;
  await once(
    request.on("data", chunk => (length += chunk.length)),
    "end",
  );
  fs.writeFileSync(`.${request.url}`, "");
  response.setHeader("connection", "close").end(`${length}`);
}
const ports = [];
for (const server of [http.createServer(respond), https.createServer({ key, cert: leaf + middle }, respond)]) {
  server.on("connection", socket =>
    timers.set(
      socket.remotePort,
      setTimeout(() => socket.destroy(), 2000),
    ),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  ports.push(server.address().port);
}
console.log(JSON.stringify(ports));
process.stdin.on("end", process.exit).resume();
