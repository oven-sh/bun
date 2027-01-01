// Keeps records and waits, in a way that could make hibernating do harm. Prints by how many megabytes it has grown.
import { readFileSync } from "node:fs";
import { createDeflate } from "node:zlib";

const size = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const wait = time => new Promise(resolve => setTimeout(resolve, time));
const many = (length, make) => Array.from({ length }, (_, n) => make(n));
const recordOf = n => ({ n, name: "r" + n, place: { x: n / 3, y: [n] } });
const groups = many(1500, first => ({ records: many(100, n => recordOf(100 * first + n)) }));
const kept = [];
function read() {
  let next = 0;
  for (const { records } of groups)
    for (const { n, name, place } of records)
      if (n !== next++ || name.length < 2 || place.x !== n / 3 || place.y[0] !== n) throw new Error("wrong record");
}
async function until(isDone, seconds, step = 1000) {
  for (const end = performance.now() + 1000 * seconds; performance.now() < end && !isDone();) await wait(step);
}
async function sizeAtRest() {
  // This pays for one.
  while (process.cpuUsage().user < 1e6) read();
  await wait(6000);
  return size();
}
// This ends in the first turn after something has been stowed.
async function leave() {
  const before = process.memoryUsage().heapUsed;
  await until(() => process.memoryUsage().heapUsed < before - 4e6, 60, 20);
}
async function growthSince(before, seconds) {
  await wait(2000);
  await until(() => size() < before + 1, seconds);
  return size() - before;
}
async function dropStreams() {
  const streams = [many(20000, recordOf)];
  for (let n = 0; n < 200; n++) {
    const stream = createDeflate();
    streams.push(stream);
    stream.resume().write(crypto.getRandomValues(new Uint8Array(60000)));
    await new Promise(resolve => stream.flush(resolve));
  }
}
const cases = {
  waits: () => wait(15000),
  async serves() {
    Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    await wait(15000);
  },
  async blocks() {
    await wait(3000);
    Bun.sleepSync(12000);
    await wait(2000);
  },
  async grows(goal) {
    await sizeAtRest();
    await leave();
    await wait(1000);
    while (size() < goal) kept.push(Buffer.alloc(1 << 18, 1));
    const before = size();
    read();
    return size() - before;
  },
  async drops() {
    const before = await sizeAtRest();
    await dropStreams();
    return growthSince(before, 60);
  },
  async reads() {
    const before = await sizeAtRest();
    await leave();
    await wait(1000);
    read();
    return growthSince(before, 5);
  },
  async interrupts() {
    const { stdin } = process;
    const before = await sizeAtRest();
    await leave();
    stdin.setRawMode(true).resume();
    return growthSince(before, 5);
  },
  async indexes() {
    const records = groups.flatMap(group => group.records);
    for (const key of [r => r, r => r.name, r => r.place, r => r.place.y]) kept.push(records.map(key));
    const before = await sizeAtRest();
    await wait(10000);
    return growthSince(before, 5);
  },
};
const growth = await cases[process.argv[2]](+process.argv[3]);
read();
console.log(JSON.stringify({ growth, kept: kept.length }));
process.exit();
