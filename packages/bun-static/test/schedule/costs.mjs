// Each case prints what some bytes cost, as a multiple of their count.
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";

const [name, given] = process.argv.slice(2);
const size = +given;
const memory = () => 1024 * parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
const sample = Buffer.alloc(size);
const kept = (globalThis.kept = []);
async function costOf(total, add) {
  const fill = async bytes => {
    for (let n = 0; n < bytes / size; n++)
      (add(sample.fill(Math.random() + "")), n % 16 || (await new Promise(setImmediate)));
    return (Bun.gc(true), memory());
  };
  const before = await fill(total / 4);
  return ((await fill(total)) - before) / total;
}
const CASES = {
  buffers: () => costOf(4e8, bytes => kept.push(Buffer.from(bytes))),
  async output() {
    const server = http.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    net.connect(server.address().port, "127.0.0.1").pause().write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
    const [, response] = await once(server, "request");
    return costOf(1e8, bytes => response.write(bytes.toString("latin1")));
  },
  async file() {
    writeFileSync("file.bin", sample);
    const read = async total => {
      for (let sum = 0; sum < total;) for await (const chunk of Bun.file("file.bin").stream()) sum += chunk.length;
      return (Bun.gc(true), memory());
    };
    const before = await read(1e8);
    return ((await read(3e8)) - before) / 3e8;
  },
  wide: () => CASES.message(129, "語"),
  async message(first = 130, start = "") {
    const { promise, resolve } = Promise.withResolvers();
    const message = (_, bytes) => resolve(bytes.length / size);
    const websocket = { maxPayloadLength: 2 ** 31 - 1, message, close: () => resolve(0) };
    const fetch = (request, server) => void server.upgrade(request);
    const { port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch, websocket });
    const socket = net.connect(port, "127.0.0.1").on("error", () => {});
    socket.write("GET / HTTP/1.1\r\nHost: a\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n");
    socket.write("Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
    await once(socket, "data");
    const frame = Buffer.alloc(14 + size);
    (frame.set([first, 255]), frame.writeUInt32BE(size, 6), frame.write(start, 14), socket.write(frame));
    return promise;
  },
};
console.log(String(await CASES[name]()));
process.exit();
