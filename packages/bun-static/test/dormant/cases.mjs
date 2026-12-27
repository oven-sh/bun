// Each case waits until most of its heap is dormant, and then goes on in its own way.
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { closeSync, openSync, promises, readFileSync, readSync, writeSync } from "node:fs";
import { createGzip, gunzipSync } from "node:zlib";
import { drowsy, inaccessible, pause } from "./inaccessible.mjs";
import { below, digest, thing } from "./things.mjs";

const wait = ms => new Promise(done => setTimeout(done, ms));
const resident = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;
const atFirst = inaccessible();
const asleep = () => inaccessible() - atFirst;

let rows;
const row = n => ({ id: n, name: "row " + n, tags: [n % 7, "tag"], place: { line: n % 80 } });
const checkRows = () => rows.forEach((it, n) => assert(JSON.stringify(it) === JSON.stringify(row(n))));
async function sleep() {
  rows ??= Array.from({ length: 150_000 }, (_, n) => row(n));
  // Work pays for a rest.
  for (const end = performance.now() + 500; performance.now() < end;);
  while (asleep() < 15) await pause();
  // Some may have been compressed since the last look.
  for (const before = resident() + asleep() - drowsy(); resident() > before - 0.6 * asleep();) await pause();
  await wait(500);
}
async function sleepAgain() {
  const before = asleep();
  globalThis.more = Array.from({ length: 50_000 }, (_, n) => row(n));
  for (const end = performance.now() + 5000; performance.now() < end;);
  while (asleep() < before + 4) await pause();
}
/** Enough of it gets old for some full collections. */
function churn() {
  const recent = [];
  for (let n = 0; n < 1_000_000; n++) recent[n % 50_000] = row(n);
}
// It loads from the address that it is given.
const LOADER = "0061736d0100000001060160017f017f030201000503010001070501016600000a0901070020002802000b";
const loader = () => new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(LOADER, "hex"))).exports.f;

const CASES = {
  async "goes on working"() {
    const things = Array.from({ length: 5000 }, thing);
    const [changing, lasting] = [things.filter((_, n) => n % 50 === 0), things.filter((_, n) => n % 50)];
    const before = digest(lasting);
    await sleep();
    for (let n = 0; n < 300; n++) changing[below(changing.length)].change();
    const changed = digest(changing);
    churn();
    assert(asleep() > 10);
    assert(digest(lasting) === before && digest(changing) === changed);
  },
  async "hands bytes and texts to the system"() {
    const text = n => ("line " + n + ",").repeat(1 + (n % 40));
    const makers = [
      text,
      n => ("ab" + text(n)).slice(2),
      n => Buffer.from(text(n)),
      n => new TextEncoder().encode(text(n)),
      n => Uint8Array.from("ab" + text(n), unit => unit.charCodeAt(0)).subarray(2),
    ];
    const all = makers.map(make => Array.from({ length: 2000 }, (_, n) => make(n)));
    const rooms = Array.from({ length: 2000 }, (_, n) => new Uint8Array(text(n).length));
    await sleep();
    const expected = Array.from({ length: 2000 }, (_, n) => text(n)).join("");
    for (const pieces of all) {
      await promises.writeFile("pieces", pieces[999]);
      assert(readFileSync("pieces", "latin1") === text(999));
      const file = openSync("pieces", "w");
      for (const piece of pieces) writeSync(file, piece);
      closeSync(file);
      assert(readFileSync("pieces", "latin1") === expected);
    }
    const file = openSync("pieces", "r");
    for (const room of rooms) readSync(file, room);
    assert(Buffer.concat(rooms).toString() === expected);
    assert(execFileSync("echo", [rows[70_000].name], { encoding: "utf8" }) === "row 70000\n");
  },
  async "collects on request"() {
    let holders = Array.from({ length: 20_000 }, () => ({ target: {} }));
    const refs = holders.filter((_, n) => n % 1000 === 0).map(it => new WeakRef(it.target));
    await sleep();
    holders = holders.length = 0;
    Bun.gc(true);
    assert(refs.filter(ref => ref.deref()).length < 3);
  },
  async "keeps the weak entries of dormant symbols"() {
    const notes = new WeakMap();
    const holders = Array.from({ length: 5000 }, () => ({ key: Symbol() }));
    holders.forEach(({ key }, n) => notes.set(key, row(n)));
    await sleep();
    for (let n = 0; n < 200_000; n++) notes.set(Symbol(), row(-n));
    holders.forEach(({ key }, n) => assert(notes.get(key).name === "row " + n));
  },
  async "frees dead pages without expanding them"() {
    const more = Array.from({ length: 300_000 }, (_, n) => row(n));
    rows = [];
    await sleep();
    more.length = 0;
    Bun.gc(true);
    assert(asleep() < 1);
  },
  async "forgets the contents of pages that are freed at work"() {
    const lists = Array.from({ length: 6000 }, () => []);
    for (const list of lists) for (let n = 0; n < 400; n++) list.push(n + 0.5);
    const emptied = lists.slice(0, 3000);
    for (const list of emptied) while (list.length) list.pop();
    await sleep();
    // This replaces their storage without reading it.
    for (const list of emptied) list.length = 600;
    const buffers = [new Uint8Array(6e7), new Uint8Array(6e7)];
    for (let n = 0; n < 400; n++) {
      buffers.push(new Uint8Array(65536));
      assert(!buffers.at(-1).some(Boolean));
    }
    assert(lists[5999][399] === 399.5);
  },
  async "stays asleep in the slots of objects that are awake"() {
    const keys = Array.from({ length: 39 }, (_, n) => "key" + n);
    const owners = Array.from({ length: 60_000 }, () => ({}));
    for (const owner of owners) for (const key of keys) owner[key] = 1;
    // Objects that are all alike are not marked in lanes.
    for (let n = 0; n < owners.length; n += 2) owners[n].last = 1;
    rows = [];
    await sleep();
    assert(owners.every(owner => Object.getPrototypeOf(owner) === Object.prototype));
    churn();
    globalThis.unread = owners;
  },
  async "stays asleep while other pieces of texts get their own characters"() {
    const text = "abc".repeat(1000).toUpperCase();
    const pieces = Array.from({ length: 600_000 }, (_, n) => text.substr(n % 1000, 300));
    rows = [];
    await sleep();
    const others = Array.from({ length: 3000 }, (_, n) => (n + "x".repeat(100_000)).toUpperCase().slice(0, 300));
    assert(resident() < 100 && others.every((it, n) => it === String(n).padEnd(300, "X")));
    globalThis.unread = pieces;
  },
  async "stays asleep through another rest"() {
    await sleep();
    await sleepAgain();
    [globalThis.unread, rows] = [rows, []];
  },
  async "falls asleep again soon after a timer"() {
    await sleep();
    const before = asleep();
    // This is too little work to pay for a rest, which would only come after 30 seconds.
    for (let n = 0; n < rows.length * 0.75; n++) assert(rows[n].tags[0] + rows[n].place.line + rows[n].name.length);
    assert(asleep() < before * 0.6);
    const end = performance.now() + 20_000;
    for (; asleep() < before * 0.9; await pause()) assert(performance.now() < end);
    while (drowsy() > before * 0.2) await pause();
  },
  async "keeps what dormant owners have open"() {
    const streams = Array.from({ length: 50 }, () => createGzip());
    await Promise.all(streams.map(stream => new Promise(done => stream.write("abc", done))));
    await sleep();
    // This makes the library look at all that is open, but not at the owners.
    for (let n = 0; n < 1000; n++) {
      const decoder = new TextDecoder("shift_jis");
      (decoder.decode(Buffer.of(0x82), { stream: true }), decoder.decode());
    }
    await sleepAgain();
    for (const stream of streams)
      assert(gunzipSync(Buffer.concat(await stream.end("def").toArray())).toString() === "abcdef");
  },
  async "frees the buffers of dead holders"() {
    const holders = Array.from({ length: 20_000 }, (_, n) => ({ bytes: n % 200 ? null : Buffer.alloc(1 << 20, 1) }));
    await sleep();
    holders.length = 0;
    for (let n = 0; n < 8; n++) churn();
    const { heapUsed } = process.memoryUsage();
    assert(heapUsed < 100 * 2 ** 20);
  },
  async "starts the engine"() {
    await sleep();
    const code = new Bun.Transpiler({ loader: "ts" }).transformSync("let id: number = " + rows[30_000].id);
    assert(asleep() < 1 && code.includes("30000"));
  },
  async "has WebAssembly before"() {
    const load = loader();
    await sleep();
    assert.throws(() => load(1 << 20), WebAssembly.RuntimeError);
  },
  async "has WebAssembly after"() {
    await sleep();
    const load = loader();
    assert(load(rows[9000].id) === 0);
    checkRows();
    assert.throws(() => load(1 << 20), WebAssembly.RuntimeError);
  },
  async "listens to the signal"() {
    let count = 0;
    const listener = () => count++;
    process.on("SIGSEGV", listener);
    await sleep();
    assert(rows[10_000].id === 10_000);
    process.off("SIGSEGV", listener);
    assert(rows[20_000].id === 20_000);
    process.on("SIGSEGV", listener);
    process.kill(process.pid, "SIGSEGV");
    while (!count) await wait(10);
    checkRows();
    await wait(10);
    assert(count === 1);
  },
};
if (!process.argv[2]) console.log(Object.keys(CASES).join("\n"));
else {
  await CASES[process.argv[2]]();
  checkRows();
  console.log("done");
}
