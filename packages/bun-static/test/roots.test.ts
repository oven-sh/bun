// Each of these programs leaves words where the collector looks for roots, which hit nodes of a linked queue without being references.
// If one passed for a reference, it would keep all later nodes.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const { RUNTIME } = hasTier ? await import("../src/runtime") : ({} as never);

const program = (declarations: string, statements: string) => `
  import { readFileSync } from "node:fs";
  ${declarations}
  function pass(queue, count) {
    let total = 0;
    for (let id = 0; id < count; id++) {
      queue.tail = queue.tail.next = { next: null, id, name: "n" + id, scores: [id, 1, 2, 3] };
      if (queue.size < 30_000) queue.size++;
      else queue.head = queue.head.next;
      total += queue.head.id + queue.head.name.length + queue.head.scores[id & 3];
    }
    return total;
  }
  // The free storage of each size then has the address of the last node all over it.
  function litter(queue) {
    for (let round = 0; round < 40; round++) {
      queue.lists = [];
      for (let n = 0; n < 2000; n++) queue.lists.push(new Array(2 + (n % 80)).fill(queue.tail));
    }
    queue.size += queue.lists[0][0].id & 1;
    queue.lists = [];
  }
  function prepare(queue) {
    ${statements}
  }
  function start() {
    const first = { next: null, id: 0, name: "", scores: [0, 0, 0, 0] };
    return { head: first, tail: first, size: 0, lists: [] };
  }
  function main(count) {
    const queue = start();
    let total = 0;
    for (let round = 0; round < count; round++) {
      total += pass(queue, 1000);
      if (round === 1) prepare(queue);
    }
    console.log(total, result());
    console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
  }
  main(Number(process.argv[2]));`;

const times = (count: number, text: (n: number) => string) => Array.from({ length: count }, (_, n) => text(n));
/** The starts of pages, wherever the heap may begin. */
const addresses = (text: (address: number, n: number) => string) =>
  times(2400, n => text(RUNTIME.HEAP + n * 31 * 8192, n));
const numberWith = (low: number) => `${new Float64Array(new Uint32Array([low, 0x40000000]).buffer)[0]}`;
const textWith = (word: number) => JSON.stringify(Buffer.from(new Uint32Array([word]).buffer).toString("latin1"));
const amongObjects = (value: (address: number) => string) =>
  program(
    `const all = [${addresses(at => `{ note: null }, ${value(at)}`)}];
     const result = () => JSON.stringify(all).length;`,
    `const note = { note: "" + queue.size };
     for (let n = 0; n < all.length; n++) {
       const x = all[n];
       if (typeof x === "object") (x.note = note.note), (all[n] = note), note.note.length > 9 && console.log(x.note);
     }`,
  );
/** The variables are local, so the collector may find their storage without its owner. The addresses are those above. */
const inFrame = (declarations: string, withAddress: string, use: string) =>
  program(
    `let sum = 0;
     const result = () => sum;`,
    `${declarations}
     for (let n = 0; n < 2400; n++) {
       const address = ${RUNTIME.HEAP} + n * 31 * 8192, number = 2 + address * 2 ** -51;
       ${withAddress}
     }
     for (let n = 0; n < 2400; n++) sum += pass(queue, 1000) + ${use};`,
  );

const MODES = { closed: [], open: ["--without=closed"], parts: ["--without=inference"] };
const CASES: [name: string, modes: (keyof typeof MODES)[], source: () => string][] = [
  ["texts", ["closed"], () => amongObjects(textWith)],
  ["numbers in an array", ["closed", "open"], () => amongObjects(numberWith)],
  [
    "numbers in variables",
    ["closed", "parts"],
    () =>
      program(
        `let ${addresses((_, n) => `v${n} = null`)};
         const result = () => [${addresses((_, n) => `v${n}`)}].join().length;
         function setAll(x) { ${addresses((_, n) => `v${n} = x`)} }
         function setNumbers() { ${addresses((at, n) => `v${n} = ${numberWith(at)}`)} }`,
        `setAll("" + queue.size);
         if (result()) setNumbers();`,
      ),
  ],
  [
    "the hashes of constructors",
    ["parts"],
    () =>
      program(
        `${times(20_000, n => `function C${n}() { init(this); }`).join("\n")}
         function init(o) { o.x = 1; }
         const all = [${times(20_000, n => `C${n}`)}];
         const result = () => new all[process.argv.length]().x;`,
        `for (const C of all) C.note = "" + queue.size;`,
      ),
  ],
  [
    "the spare room of a symbol's description",
    ["open"],
    () =>
      program(
        `const all = [], result = () => all.map(symbol => symbol.description).join().length;`,
        `litter(queue);
         for (let n = 0; n < 500; n++) all.push(Symbol("s".repeat(n)));`,
      ),
  ],
  [
    "the spare room of a string of the image's objects",
    ["closed", "open"],
    () =>
      program(
        `const all = [${times(500, () => `{ text: "" }`)}], result = () => all.map(o => o.text).join().length;`,
        `litter(queue);
         all.forEach((o, n) => (o.text = "s".repeat(n)));`,
      ),
  ],
  [
    "the spare room of a function's keys",
    ["parts"],
    () =>
      program(
        `${times(60, n => `function f${n}() {}`).join("\n")}
         const all = [${times(60, n => `f${n}`)}], result = () => all.flatMap(Object.keys).length;`,
        `litter(queue);
         all.forEach((f, n) => { for (let key = 0; key < n; key++) f["key " + key] = key; delete f["key 0"]; });`,
      ),
  ],
  [
    "the characters of strings that are as small as views",
    ["parts"],
    () =>
      program(
        `let ${addresses((_, n) => `v${n}`)};
         const result = () => [${addresses((_, n) => `v${n}`)}].join().length;
         const spell = word => String.fromCharCode(...new Uint8Array(new Uint32Array([word]).buffer));`,
        `${addresses((at, n) => `v${n} = spell(${at})`)}`,
      ),
  ],
  [
    "the freed keys of shapes that caches still have",
    ["open", "parts"],
    () =>
      program(
        `const readers = [${times(300, n => `(o, other) => other ? other.name : o.key + ${n}`)}], result = () => sum;
         let sum = 0;`,
        `readers.forEach((read, n) => {
           const o = { key: n };
           for (let key = 0; key < 100 + 8 * n; key++) o["key " + key] = key;
           for (let round = 0; round < 500; round++) sum += read(o);
         });
         sum += pass(queue, 200_000);
         // Only now do the caches get cards, from their neighbors.
         const other = Object.create({ name: 1 });
         for (const read of readers) for (let round = 0; round < 500; round++) sum += read(other, other);`,
      ),
  ],
  [
    "the characters of short strings",
    ["closed", "open"],
    () =>
      inFrame(
        "const texts = [];",
        "texts.push(String.fromCharCode(0, (address >> 8) & 255, (address >> 16) & 255, address >> 24).repeat(3));",
        "texts[n].charCodeAt(n & 7)",
      ),
  ],
  ["an array of numbers", ["closed", "open"], () => inFrame("const all = [];", "all.push(number);", "all[n]")],
  [
    "short typed arrays",
    ["open"],
    () =>
      inFrame(
        "const even = new Uint32Array(1200), odd = new Uint32Array(1200);",
        "n & 1 ? (odd[n >> 1] = address) : (even[n >> 1] = address);",
        "(even[n >> 1] >> 20) + (odd[n >> 1] >> 20)",
      ),
  ],
  [
    "numbers among strings",
    ["open"],
    () => inFrame("const all = [];", `all.push(number, "s" + n);`, "String(all[n]).length"),
  ],
  [
    "numbers in the rows of an array",
    ["closed", "open"],
    () => inFrame("const rows = [];", `rows.push({ name: "s" + n, number });`, "rows[n].name.length + rows[n].number"),
  ],
  ["numbers in a dictionary", ["closed"], () => inFrame("const all = {};", `all["s" + n] = number;`, `all["s" + n]`)],
  [
    "the spare room of an array that has grown",
    ["open"],
    () =>
      inFrame(
        "const names = []; litter(queue), (sum += pass(queue, 1000)), litter(queue);",
        `names.push("s" + n, "t" + n);`,
        "names[n].length",
      ),
  ],
  [
    "what the allocator has left where a later frame has a hole",
    ["closed", "open"],
    () =>
      program(
        `let sum = 0;
         const result = () => sum;
         const first = () => ({ id: 0, name: "", next: null });`,
        `let head = first(), tail = head;
         for (let id = 0; id < 20_000_000; id++) {
           tail = tail.next = { id, name: "n" + (id & 1023), next: null };
           if (id >= 30_000) (sum += head.name.length + (head.id & 1)), (head = head.next);
         }`,
      ),
  ],
];

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}
const build = (cwd: string, mode: keyof typeof MODES, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...MODES[mode], ...flags);

// Under ASan, the heap is elsewhere, and its shadow would count.
describe.concurrent.skipIf(!hasTier || isASAN)("these are no roots:", () => {
  for (const [name, modes, source] of CASES)
    test.each(modes)(
      `${name}, %s`,
      async mode => {
        using cwd = tempDir("bun-static-roots", { "main.mjs": source() });
        await build(cwd, mode);
        // Now and then, a word of the stack keeps a node.
        const runs = await Promise.all([1, 2, 3].map(() => run(cwd, "./main", "3000")));
        const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[1];
        expect(result).toBe((await run(cwd, bunExe(), "main.mjs", "3000"))[0]);
        expect(+peak).toBeLessThan(120);
      },
      600_000,
    );

  test("numbers in short arrays of the build", async () => {
    using cwd = tempDir("bun-static-roots", {
      "main.mjs": program(
        `const rows = Array.from({ length: 60 }, () => Array.from({ length: 80 }, () => null));
         const result = () => rows.join().length;`,
        `for (let n = 0; n < 2400; n++) {
           const row = rows[n % 60], at = 2 * Math.floor(n / 60);
           row[at] = 2 + (${RUNTIME.HEAP} + n * 31 * 8192) * 2 ** -51, row[at + 1] = "s" + n;
         }`,
      ),
    });
    await build(cwd, "parts", "--sealed");
    const runs = await Promise.all([1, 2, 3].map(() => run(cwd, "./main", "3000")));
    // A complete collection would end the leak near 120 MB.
    expect(runs.map(([, peak]) => +peak).sort((a, b) => a - b)[1]).toBeLessThan(75);
  }, 600_000);

  // These would hit a cell in too few runs.
  test("the registers that Bun and the start have used", async () => {
    using cwd = tempDir("bun-static-roots", {
      "main.mjs": `
        import { openSync, readSync } from "node:fs";
        const fd = openSync("/proc/self/mem", "r"), halves = new Uint32Array(64);
        readSync(fd, halves, 0, 8, ${RUNTIME["&state.stack_top"]});
        console.log(readSync(fd, halves, 0, 256, halves[0] - 256));
        console.log(halves.filter((half, n) => n & 1 && half >= 256 && half < 65536).length);`,
    });
    await build(cwd, "parts");
    const [bytes, foreign] = await run(cwd, "./main");
    expect(bytes).toBe("256");
    // One is the link to Bun's last frame, which is not searched. Its place depends on the processor.
    expect(+foreign).toBeLessThanOrEqual(1);
  }, 600_000);

  test("the padding of cells in the upper heap", async () => {
    const [, , source] = CASES.find(([name]) => name === "the spare room of a function's keys")!;
    using cwd = tempDir("bun-static-roots", { "main.mjs": source() });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...MODES.parts];
    await run(cwd, "env", "BUN_STATIC_LOWER_HEAP=0.01", ...command);
    expect(+(await run(cwd, "./main", "3000"))[1]).toBeLessThan(120);
  }, 600_000);

  test("what earlier cells have left in the spare room of arrays, in a large heap", async () => {
    using cwd = tempDir("bun-static-roots", {
      "main.mjs": `
        import { openSync, readSync } from "node:fs";
        const fd = openSync("/proc/self/mem", "r"), halves = new Uint32Array(1 << 18);
        const kept = Array.from({ length: 800 }, () => new Array(1 << 14).fill(halves));
        // The low halves of two doubles.
        const DEAD = 0x13572468, LIVE = 0x24681357;
        function filled(length, half) {
          const list = [halves];
          while (list.length < length) list.push(1 + half * 2 ** -52);
          return list;
        }
        for (let n = 0; n < 1_000_000; n++) n % 101 ? kept[800] = filled(12, DEAD) : kept.push(filled(11, LIVE));
        let live = 0, stale = 0;
        // The heap starts anywhere in the first half of this.
        for (let at = ${RUNTIME.HEAP}; at < ${RUNTIME.HEAP + (1 << 30)}; at += halves.byteLength) {
          readSync(fd, halves, 0, halves.byteLength, at);
          for (let n = 0; n < halves.length; n++) if (halves[n] === LIVE) live++, stale += halves[n + 2] === DEAD;
          halves.fill(0);
        }
        console.log(live > 9000, stale);`,
    });
    await build(cwd, "parts");
    expect(await run(cwd, "./main")).toEqual(["true 0", ""]);
  }, 600_000);
});

describe.concurrent.skipIf(!hasTier || isASAN)("tracing the image", () => {
  test("reads nothing behind the last symbol", async () => {
    using cwd = tempDir("bun-static-roots", {
      "main.mjs": `
        // This gives symbols a word for attributes, so that their last field is at their very end.
        for (const x of [{ a: 1 }, Symbol("s" + process.argv.length)])
          console.log(Object.isFrozen(Object.freeze(x)), Object.getOwnPropertyDescriptor(x, "a")?.value);
        const all = [];
        for (let n = 0; n < 1_000_000; n++) all.push(Symbol("a rather long description " + n));
        console.log(all[5].description, Symbol.keyFor(all[7]), Symbol.keyFor(Symbol.for("s" + process.argv.length)));`,
    });
    await build(cwd, "closed");
    expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  }, 600_000);

  test("does not read a long array for the card of its neighbor", async () => {
    using cwd = tempDir("bun-static-roots", {
      "main.mjs": `
        import { readFileSync } from "node:fs";
        const all = [[""], Array.from({ length: 3_000_000 }, (_, n) => n % 3 ? n + 0.5 : "s")];
        const kept = [];
        for (let n = process.argv.length; n < 2_000_000; n++) kept.push(all[0][0] = "s" + n + all[n & 1].length);
        const smaps = readFileSync("/proc/self/smaps", "utf8");
        console.log(parseInt(smaps.split("\\n${RUNTIME.IMAGE.toString(16)}-")[1].split("Rss:")[1]) >> 10);
        console.log(kept[5], all[0][0]);`,
    });
    await build(cwd, "closed");
    expect(+(await run(cwd, "./main"))[0]).toBeLessThan(12);
  }, 600_000);
});
