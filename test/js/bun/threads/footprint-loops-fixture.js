// Threads that share a native thread each get an event loop. Checks what is left of those, and uses them again.
import assert from "node:assert";
import { readFileSync } from "node:fs";

const [protocol, afterwards, limitInKB] = process.argv.slice(2);
const count = limitInKB ? 200 : 40;
const hostname = "127.0.0.1";
const tls = protocol === "TLS" ? JSON.parse(process.env.TEST_TLS) : undefined;
const body = Buffer.alloc(60_000, "abcdefg");
const residentKB = () => parseInt(readFileSync("/proc/self/smaps_rollup", "utf8").split("Anonymous:")[1]);

function send(socket) {
  socket.data += socket.write(body.subarray(socket.data));
}
using listener = Bun.listen({ hostname, port: 0, tls, data: 0, socket: { data: send, drain: send } });
const { port } = listener;

async function download(state) {
  const { promise, resolve, reject } = Promise.withResolvers();
  let length = 0;
  function data(_, chunk) {
    if (!chunk.equals(body.subarray(length, (length += chunk.length)))) reject(new Error("wrong bytes"));
    if (length === body.length) resolve();
  }
  const socket = {
    open: it => void it.write("?"),
    data,
    error: (_, error) => reject(error),
    close: () => reject(new Error("cut short")),
  };
  using _ = await Bun.connect({ hostname, port, tls: tls && { rejectUnauthorized: false }, socket });
  await promise;
  if (Atomics.sub(state, "left", 1) === 1) Atomics.notify(state, "left");
  for (let left; (left = Atomics.load(state, "left"));) await Atomics.waitAsync(state, "left", left).value;
}

function burst(length, job) {
  const state = { left: length };
  return Promise.all(Array.from({ length }, () => new Thread(job, state).asyncJoin()));
}

// Allocating postpones what an idle native thread gives back.
const busy = { goesOn: afterwards === "busy", garbage: [] };
new Thread(async () => {
  while (Atomics.load(busy, "goesOn")) {
    busy.garbage = Array.from({ length: 200 }, (_, index) => ({ index }));
    await Bun.sleep(5);
  }
});

await burst(2, download);
Bun.gc(true);
const before = limitInKB && residentKB();
await burst(count, download);
for (let round = 0, end = performance.now() + 20_000; limitInKB; round++) {
  if (round % 10 === 0) Bun.gc(true);
  const each = (residentKB() - before) / count;
  if (each <= limitInKB) break;
  assert(performance.now() < end, each + " KB for each loop");
  await Bun.sleep(100);
}
Atomics.store(busy, "goesOn", false);

await burst(count, async state => {
  await download(state);
  const udp = await Bun.udpSocket({ hostname });
  assert(udp.send("x", udp.port, hostname));
  udp.close();
  using server = Bun.serve({ hostname, port: 0, fetch: () => new Response("served") });
  assert.strictEqual(await (await fetch(server.url)).text(), "served");
});
console.log("ok");
