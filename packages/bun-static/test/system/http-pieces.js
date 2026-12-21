// Responses that the kernel takes only a part of, and the names of headers that are no ordinary keys.

import { once } from "node:events";
import http from "node:http";
import net from "node:net";

let respond;
const server = http.createServer((request, response) => respond(request, response));
await once(server.listen(0, "127.0.0.1"), "listening");
async function exchange(lines = [], body = "") {
  const socket = net.connect(server.address().port, "127.0.0.1");
  socket.write(["GET / HTTP/1.1", "Host: a", "Connection: close", ...lines, "\r\n"].join("\r\n") + body, "latin1");
  return Buffer.concat(await socket.toArray()).latin1Slice();
}

// The first case stops in a head, the second in a body, and the last in a trailer.
const HUGE = 9e6;
for (const [headSize, size, count, trailerSize] of [
  [HUGE, 5000, 1, 1],
  [1, HUGE, 2, 1],
  [1, 70001, 200, 1],
  [1, 5003, 2000, 1],
  [1, 70001, 1, HUGE],
]) {
  const [head, trailer] = [headSize, trailerSize].map(length => "".padEnd(length, "abcdefg"));
  const chunkAt = n => Buffer.alloc(size + 3, `${n}é,`).subarray(3);
  respond = (_, response) => {
    response.sendDate = false;
    response.writeHead(200, { A: head, Trailer: "B" }).addTrailers({ B: trailer });
    for (let n = 1; n < count; n++) response.write(chunkAt(n));
    response.end(chunkAt(count));
  };
  let wanted = `HTTP/1.1 200 OK\r\nA: ${head}\r\nTrailer: B\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n`;
  for (let n = 1; n <= count; n++) wanted += `${size.toString(16)}\r\n${chunkAt(n).latin1Slice()}\r\n`;
  console.log((await exchange()) === `${wanted}0\r\nB: ${trailer}\r\n\r\n`);
}

respond = ({ headers }, response) => (console.log(Object.entries(headers).join(" "), headers.accept), response.end());
for (const names of [
  ["ACCEPT", "x-Mixed", "lower"],
  ["Accept", "aCCEPT"],
  ["X-Twice", "x-twice"],
  ["Set-Cookie"],
  ["2", "1", "-1", "01"],
  ["Constructor", "__PROTO__", "toString"],
  ["Length", "$$path", "$$state", "Then", "Z", "^"],
  ["Long".repeat(100)],
  Array.from({ length: 150 }, (_, n) => `N${n}`),
])
  for (let n = 0; n < 2; n++) await exchange(names.map((name, k) => `${name}: ${k}é`));

// Nothing that the program has replaced takes part in a copy.
class Odd extends Uint8Array {
  get buffer() {
    return new ArrayBuffer(HUGE);
  }
}
respond = (_, response) => response.end(new Odd(HUGE).fill(65));
console.log((await exchange()).endsWith("A".repeat(HUGE)));
const { allocUnsafe } = Buffer;
Buffer.allocUnsafe = size => (size === 5 && console.log("replaced"), allocUnsafe(size));
respond = (request, response) => request.pipe(response.setHeader("Content-Length", 5));
console.log((await exchange(["Content-Length: 5"], "hello")).slice(-5));
server.close();
