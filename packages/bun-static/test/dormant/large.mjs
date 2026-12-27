// What happens to dormant pages in a heap that is large, or near one of its ends.
import assert from "node:assert";
import { scrypt, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { promisify } from "node:util";
import { pause } from "./inaccessible.mjs";
import { asleep, check, resident, row, sleep } from "./resting.mjs";
import { digest, thing } from "./things.mjs";

/** Enough of it gets old for some full collections. */
function churn(meanwhile) {
  const recent = [];
  for (let n = 0; n < 1_000_000; n++) {
    recent[n % 50_000] = row(n);
    if (n % 10_000 === 0) meanwhile?.();
  }
}

/** Has malloc give the memory that would be left if all pages were awake. Each step of "r" is 4 MB. */
function takeWhatIsLeft(derive) {
  const r = Math.floor((process.env.BUN_STATIC_MEMORY_MB - resident() - asleep()) / 4);
  return derive("", "", 1, { N: 2 ** 15, r, maxmem: 2 ** 30 });
}

const CASES = {
  async "keep their bytes outside"() {
    const makers = [
      n => new Uint8Array(600).fill(n),
      n => new Uint8Array(700).fill(n).subarray(100),
      n => new Uint8Array(600).fill(n).buffer,
      n => new DataView(new Uint8Array(600).fill(n).buffer),
    ];
    const holders = Array.from({ length: 8000 }, (_, n) => ({ bytes: makers[n % 4](n) }));
    await sleep();
    churn(() => Array.from({ length: 100 }, () => new Uint8Array(600)));
    assert(asleep() > 10);
    holders.forEach(({ bytes }, n) => assert(new Uint8Array(bytes.buffer ?? bytes).every(it => it === n % 256)));
  },
  async "give up the bytes outside of dead holders"() {
    const holders = Array.from({ length: 20_000 }, (_, n) => ({ bytes: n % 200 ? null : Buffer.alloc(1 << 20, 1) }));
    await sleep();
    holders.length = 0;
    churn();
    assert(resident() < 100);
  },
  async "keep their cells in spans"() {
    const text = n => (n + "x".repeat(4500)).toUpperCase();
    const holders = Array.from({ length: 12_000 }, (_, n) => ({ it: n % 2 ? text(n) : Buffer.from(text(n)) }));
    await sleep();
    churn(() => Array.from({ length: 100 }, (_, n) => text(-n)));
    holders.forEach(({ it }, n) => assert(it.toString() === text(n)));
  },
  async "wake at the end of the lower heap"() {
    const rows = await sleep();
    const hasUpperHeap = () => /^\w{8,9}-\w{9} /m.test(readFileSync("/proc/self/maps", "latin1"));
    const more = [];
    while (!hasUpperHeap()) more.push(Array.from({ length: 1000 }, (_, n) => row(n)));
    assert(asleep() < 1);
    for (let n = 0; n < rows.length; n += 2) rows[n] = row(n);
    churn();
  },
  async "wake when the gap is closed"() {
    await sleep();
    globalThis.untouched = new ArrayBuffer(1.8e9);
    assert(asleep() < 1);
  },
  async "count against the memory"() {
    globalThis.unread = Array.from({ length: 600_000 }, (_, n) => row(n));
    await sleep();
    // They have to wake while there is still room for them.
    for (const more = []; asleep() > 1;) {
      assert(resident() + 0.7 * asleep() < process.env.BUN_STATIC_MEMORY_MB);
      (globalThis.more = more).push(Array.from({ length: 1000 }, (_, n) => row(n)));
    }
  },
  async "count against the memory of other threads"() {
    globalThis.unread = Array.from({ length: 600_000 }, (_, n) => row(n));
    // Only those of a server ask for memory.
    const server = createServer().listen(0, "127.0.0.1");
    await sleep();
    await takeWhatIsLeft(promisify(scrypt));
    assert(asleep() < 1);
    server.close();
  },
  async "wake in a collection that malloc starts"() {
    const things = Array.from({ length: 20_000 }, thing);
    const before = digest(things);
    await sleep();
    takeWhatIsLeft(scryptSync);
    assert(asleep() < 1);
    churn();
    assert(digest(things) === before);
  },
  async "stay asleep in a lull"() {
    await sleep();
    // They have an eighth of the memory. That calls for a look at all of the heap after 11 seconds.
    for (const end = performance.now() + 14_000; performance.now() < end; await pause()) assert(asleep() > 10);
  },
  async "give up the bytes of dead holders in a lull"() {
    const holders = Array.from({ length: 20_000 }, (_, n) => ({ bytes: n % 200 ? null : Buffer.alloc(1 << 20, 1) }));
    await sleep();
    holders.length = 0;
    for (const end = performance.now() + 20_000; resident() > 80; await pause()) assert(performance.now() < end);
  },
};
await CASES[process.argv[2]]();
check();
console.log("done");
