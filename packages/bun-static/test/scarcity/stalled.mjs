// Prints the kilobytes that are kept for each client that does not read, and then whether all have got the right bytes.
import { once } from "node:events";
import http from "node:http";
import net from "node:net";

const [COUNT, kind, path] = [300, process.argv[2], "\0stalled" + process.pid];
const bytesFor = n => (kind === "same" ? Buffer.alloc(6e5, "abcdefg") : Buffer.alloc(4e5 + 437 * n, 1e5 + n + ","));
const size = () => (Bun.gc(true), process.memoryUsage().heapUsed);
const [server, clients] = [http.createServer().listen(path), []];
const before = size();
for (let n = 0; n < COUNT; n++) {
  (clients[n] = net.connect(path).pause()).write("GET / HTTP/1.0\r\n\r\n");
  const [, response] = await once(server, "request");
  response.end(kind === "bytes" ? bytesFor(n) : bytesFor(n).toString());
}
const kept = size() - before;
let isRight = true;
for (const [n, client] of clients.entries()) {
  const answer = Buffer.concat(await client.toArray());
  isRight &&= answer.subarray(answer.indexOf("\r\n\r\n") + 4).equals(bytesFor(n));
}
console.log((kept / COUNT) >> 10, isRight);
process.exit();
