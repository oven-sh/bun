import { createHash } from "node:crypto";

export const THREADS = Number(process.env.THREADS ?? 8);
const SERIAL = process.env.SERIAL === "1";
export const OVERLAP = THREADS > 1 && !SERIAL;
const ids = Array.from({ length: THREADS }, (_, id) => id);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const flags = new Int32Array(new SharedArrayBuffer(12));
const FAILED = 0, ARRIVED = 1, AWAKE = 2;

// The first failure ends the process, because the other threads may never return.
function fail(line) {
  if (Atomics.exchange(flags, FAILED, 1)) for (;;) Atomics.wait(flags, FAILED, 1, 1000);
  console.log(line.replace(/\s+/g, " ").slice(0, 400));
  process.exit(1);
}

export function threw(error) {
  if (process.env.STACK) console.error(error);
  fail(`throw: ${error?.name}: ${error?.message}`);
}

export function same(what, got, want) {
  if (got === want) return;
  const a = String(got), b = String(want);
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  at = Math.max(0, at - 20);
  fail(`wrong: ${what}: got ${a.slice(at, at + 50)}, want ${b.slice(at, at + 50)}`);
}

// A barrier, so that the work overlaps. It spins at the end to start them at once.
export function together(count = THREADS) {
  if (!OVERLAP) return;
  const all = (Math.floor(Atomics.add(flags, ARRIVED, 1) / count) + 1) * count;
  Atomics.notify(flags, ARRIVED);
  for (let n; (n = Atomics.load(flags, ARRIVED)) < all; ) Atomics.wait(flags, ARRIVED, n, 1000);
  Atomics.add(flags, AWAKE, 1);
  while (Atomics.load(flags, AWAKE) < all);
}

// `start(id)` returns a Thread. With SERIAL=1, each is joined before the next starts.
export async function joinAll(start) {
  if (!SERIAL) return Promise.all(ids.map(id => start(id).asyncJoin())).catch(threw);
  const results = [];
  for (const id of ids) results.push(await start(id).asyncJoin().catch(threw));
  return results;
}

// With `golden`, each thread returns an array of strings.
export async function finish(start, golden) {
  const results = await joinAll(start);
  if (golden) {
    const hashes = results.map(texts => createHash("sha1").update(JSON.stringify(texts)).digest("hex").slice(0, 12));
    if (process.env.GOLDEN) return console.log(JSON.stringify(hashes));
    for (const id of ids) same(`output of thread ${id} differs from node's`, hashes[id], golden[id]);
  }
  console.log("ok");
}
