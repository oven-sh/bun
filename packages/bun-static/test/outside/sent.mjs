import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";

const [, , how, size] = process.argv;
function count(stream) {
  let sum = 0;
  stream.on("data", chunk => (sum += chunk.length)).on("end", () => (console.log(sum), process.exit()));
}
const listen = (server, connect) =>
  server.listen(0, "127.0.0.1", () => connect({ host: "127.0.0.1", port: server.address().port }));
if (how === "net") listen(net.createServer(count), to => net.connect(to).end(Buffer.alloc(+size)));
if (how === "http")
  listen(
    http.createServer((_, response) => response.end(Buffer.alloc(+size))),
    to => http.get(to, count),
  );
if (how === "numbers") {
  const numbers = new Float64Array(size / 8);
  const sum = data => createHash("sha256").update(data).digest("hex");
  if (sum(numbers) === sum(new Uint8Array(+size)))
    console.log(Math.min(new Blob([numbers]).size, new Blob([numbers.buffer]).size));
}
if (how === "child") console.log(execFileSync("head", ["-c", size, "/dev/zero"], { maxBuffer: Infinity }).length);
