// A parser of node:http does not go on after a timeout has ended one of its callbacks.

import { createServer } from "node:http";
import { Duplex } from "node:stream";
import { runInNewContext } from "node:vm";

const socket = new Duplex({ read() {}, write: (chunk, encoding, done) => done() });
const feed = text => socket.emit("data", Buffer.from(text));
function onData(chunk) {
  console.log(String(chunk));
  while (chunk.length === 4);
}
const server = createServer(request => request.on("data", onData));
server.on("clientError", error => console.log(error.code)).emit("connection", socket);
feed("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 100\r\n\r\nfirst");
await new Promise(setImmediate);
try {
  runInNewContext("feed('spin')", { feed }, { timeout: 500 });
} catch (error) {
  console.log(error.code);
}
feed("later");
