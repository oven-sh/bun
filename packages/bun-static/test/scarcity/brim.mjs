// A server with little memory left, for brim.test.ts.
import { readFileSync } from "node:fs";
import http2 from "node:http2";
import { peak } from "./peak.mjs";

const read = name => readFileSync("/proc/" + process.pid + "/" + name, "utf8");
const size = () => parseInt(read("status").split("RssAnon:")[1]) >> 10;
const bytes = (count, value = 1) => new Uint8Array(count).fill(value);
const [kept, recent, streams] = [[], [], []];

/** The kilobytes of small pages that are far from the heap. */
function sizeOfTables() {
  const mappings = read("smaps").matchAll(/^[0-9a-f]{11,}-[^]*?Anonymous: +(\d+)[^]*?AnonHugePages: +(\d+)/gm);
  return [...mappings].reduce((sum, [, all, huge]) => sum + (+all - +huge), 0);
}
function growTables() {
  const before = (Bun.gc(true), sizeOfTables());
  for (let n = 0; n < 4; n++) (kept.push(bytes(29 << 20)), Bun.gc(true), Bun.gc(true));
  return sizeOfTables() - before;
}

const [lasting, held] = [bytes(50000), bytes(50000)];
let event, served;
async function reuse(round) {
  // The engine has a view of it from now on.
  event ??= new MessageEvent("", { data: held });
  const [fresh, decorated] = [bytes(50000, round), Object.assign(bytes(50000, round), { round })];
  const bodies = [lasting.fill(round), lasting.subarray(9), fresh.buffer, fresh, new DataView(fresh.buffer), decorated];
  const responses = [...bodies, held.fill(round), held.subarray(9)].map(body => new Response(body));
  for (const view of [lasting, fresh, decorated]) view.fill(0);
  const copies = await Promise.all(responses.map(response => response.bytes()));
  const isRight = copy => copy.length > 49990 && copy.every(byte => byte === round);
  return copies.every(isRight) && fresh.length === 50000 && Bun.hash(event.data) === Bun.hash(copies[6]);
}

async function answer(path) {
  const [, name, value] = path.split("/");
  if (name === "bytes") return bytes(300000, +value);
  if (name === "fill" || name === "alone") while (size() < +value) kept.push(bytes(1 << 20));
  // A listener that is not referenced only counts for 100 ms after its last traffic. The next full collection sets the pace.
  if (name === "alone") (await (served.unref(), Bun.sleep(300)), Bun.gc(true));
  if (name === "churn" || name === "alone") for (let n = 0; n < 4000; n++) recent[n % 8] = bytes(100000);
  if (name === "alone") served.ref();
  return String(name === "tables" ? growTables() : name === "reuse" ? await reuse(+value) : peak());
}

/** Only the first chunk of each is taken at once. */
function writeToAll() {
  for (const stream of streams) for (let n = 0; n <= 20; n++) stream.write(bytes(n ? 200000 : 1));
}

if (process.argv[2] === "serve") {
  const fetch = async ({ url }) => new Response(await answer(new URL(url).pathname));
  served = Bun.serve({ port: 0, hostname: "127.0.0.1", http2: true, idleTimeout: 100, fetch });
  console.log(served.port);
} else {
  const server = http2.createServer({ maxSessionMemory: 1000 }).on("stream", async (stream, headers) => {
    stream.on("error", () => {}).respond();
    if (headers[":path"] !== "/join") stream.end(await answer(headers[":path"]));
    else if (streams.push(stream) === 50) setImmediate(writeToAll);
  });
  server.listen(0, "127.0.0.1", () => console.log(server.address().port));
}
