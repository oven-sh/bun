// A server that adds up a body, and a client that sends one of the given length.

import { once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";

const size = Number(process.argv[3]);
const piece = Buffer.alloc(1e5, "x");
if (process.argv[2] === "wide") piece.write("\u3042");
const server = createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", chunk => (body += chunk));
  request.on("end", () => {
    let count = 0;
    for (let at = 9; at < 9999; at++) count += body.charCodeAt(at) === 120;
    // The pieces and the whole.
    const copies = (1024 * process.resourceUsage().maxRSS) / size / (process.argv[2] === "wide" ? 2 : 1);
    console.log(body.length, count, copies < 2.6);
    response.end(body);
  });
}).listen(0, "127.0.0.1");
await once(server, "listening");

const socket = connect(server.address().port, "127.0.0.1");
socket.write("POST / HTTP/1.1\r\nHost: a\r\nConnection: close\r\nContent-Length: " + size + "\r\n\r\n");
for (let sent = 0; sent < size; sent += piece.length) if (!socket.write(piece)) await once(socket, "drain");
let received = 0;
for await (const chunk of socket) received += chunk.length;
console.log(Math.floor(received / piece.length));
server.close();
