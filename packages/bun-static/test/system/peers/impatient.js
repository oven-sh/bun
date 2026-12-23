// Notes each request in a file, and hangs up on a client that sends none for two seconds. Prints its ports.
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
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
// This one answers before it has been asked.
const eager = tls.createServer({ key, cert: leaf + middle, maxVersion: "TLSv1.2" }, socket =>
  socket
    .on("error", () => {})
    .resume()
    .end("HTTP/1.1 503 Busy\r\nContent-Length: 4\r\n\r\nbusy"),
);
await once(eager.listen(0, "127.0.0.1"), "listening");
ports.push(eager.address().port);
console.log(JSON.stringify(ports));
process.stdin.on("end", process.exit).resume();
