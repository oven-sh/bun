// An upload may take longer than its timeout, as long as it gets any further.

import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { checkpoint } from "../../system/common.js";
import { key, leaf as cert } from "../../system/peers/network.json";

const [TIMEOUT, DURATION, PAUSE, SIZE] = [3000, 6000, 100, 2 ** 24];
let end;
const isSlow = () => performance.now() < end;
/** A request ends with a dot, or with the last chunk behind one. */
function serve(socket) {
  let [tail, count] = ["", 0];
  socket.on("error", () => {});
  socket.on("data", bytes => {
    if (!tail && bytes.includes("/stuck")) return socket.pause();
    tail = (tail + bytes.subarray(-8)).slice(-8);
    if (/\.(\r\n0\r\n\r\n)?$/.test(tail)) return socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nok");
    if (!isSlow() || (count += bytes.length) < 2 ** 17) return;
    count = 0;
    setTimeout(() => socket.resume(), PAUSE);
    socket.pause();
  });
}
const bytes = Buffer.alloc(SIZE, "a").fill(".", SIZE - 1);
fs.writeFileSync("body", bytes);
const BODIES = {
  bytes: () => bytes,
  file: () => Bun.file("body"),
  chunk: () => new ReadableStream({ pull: async it => (await Bun.sleep(1), it.enqueue(bytes), it.close()) }),
  async *trickle() {
    while (isSlow()) yield await Bun.sleep(PAUSE).then(() => "a");
    yield ".";
  },
};
// The kernel keeps less for a Unix socket than for TCP.
const pathOf = scheme => `\0slow-uploads-${process.pid}-${scheme}`;
await once(net.createServer(serve).listen(pathOf("http")), "listening");
await once(tls.createServer({ key, cert }, serve).listen(pathOf("https")), "listening");
async function post(scheme, path, kind) {
  const options = { method: "POST", unix: pathOf(scheme), timeout: TIMEOUT, tls: { rejectUnauthorized: false } };
  const text = fetch(`${scheme}://localhost/${path}`, { ...options, body: BODIES[kind]() }).then(it => it.text());
  return [scheme, path, kind, await text.catch(error => error.name)].join(" ");
}
checkpoint();
end = performance.now() + DURATION;
const all = [];
for (const scheme of ["http", "https"])
  for (const path of ["slow", "stuck"]) for (const kind in BODIES) all.push(post(scheme, path, kind));
console.log((await Promise.all(all)).join("\n"));
process.exit();
