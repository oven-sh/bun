import { describe, expect, test } from "bun:test";
import { once } from "node:events";
import { readdirSync, truncateSync } from "node:fs";
import { createServer } from "node:http";
import { release, totalmem } from "node:os";
import { join } from "node:path";
import { unzipSync } from "node:zlib";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const hugePages = Bun.file("/sys/kernel/mm/transparent_hugepage/enabled");
const canJoinPages =
  process.arch === "x64" &&
  parseFloat(release()) > 6 &&
  (await hugePages.exists()) &&
  !(await hugePages.text()).includes("[never]");
const hasSmallPages =
  hasTier &&
  /KernelPageSize:\s+4 kB/.test(await Bun.file("/proc/self/smaps").text()) &&
  !((await hugePages.exists()) && (await hugePages.text()).includes("[always]"));

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const buildUnsealed = (cwd: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags);
const build = (cwd: string, ...flags: string[]) => buildUnsealed(cwd, "--sealed", ...flags);
const PEAK = `import { readFileSync } from "node:fs";
const peak = () => /VmHWM:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;`;

describe.concurrent.skipIf(!hasTier || isASAN)("peak memory", () => {
  test.each(["inference", "parts"])(
    "what a local list has given up is freed, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
function main(name, size) {
  const text = "x".repeat(size), jobs = [];
  for (let n = 0; n < 400; n++) jobs.push(n + text + n);
  let count = 0;
  while (jobs.length) count += !/^y/.test(name === "pop" ? jobs.pop() : jobs.shift());
  return count;
}
console.log(main(process.argv[2], process.argv.length << 20), peak() < 500);`,
      });
      await build(cwd, "--without", without);
      for (const name of ["pop", "shift"]) expect(await run(cwd, "./main", name)).toBe("400 true\n");
    },
    300_000,
  );

  test("what the callbacks of a function that runs once have captured is freed", async () => {
    const data = "Buffer.alloc(process.argv.length << 23, 1)";
    const steps = [
      `(() => { const data = ${data}; return [0].map(n => data[n])[0]; })()`,
      `(data => use(n => data[n]))(${data})`,
      `(() => { let data; try { data = ${data}; } catch {} return use(n => data[n]); })()`,
      `(() => { const data = ${data}, at = n => n ? at(n - 1) : data[n]; return use(n => at(n)); })()`,
      `await (async () => { const data = ${data}; function at(n) { return data[n]; } return await 0, use(at); })()`,
      `(() => { const data = ${data}, first = use(n => data[n]); return kept[kept.length] = { get: () => first }; })().get()`,
    ];
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const use = f => f(5), kept = [];
let sum = 0;
${steps.map(step => `sum += ${step};\n`.repeat(16)).join("")}
console.log(sum, peak() < 250);`,
    });
    await buildUnsealed(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("96 true\n");
  }, 300_000);

  test("the closures that such a callback makes have no copies of those variables", async () => {
    const names = Array.from({ length: 12 }, (_, n) => "list" + n);
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
(() => {
  const ${names.map(name => `${name} = [1]`)};
  const all = Array.from({ length: process.argv.length << 20 }, (_, n) => () => [${names}][n]);
  console.log(all.length, all[0]()[0], peak() < 200);
})();`,
    });
    await buildUnsealed(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("2097152 1 true\n");
  }, 300_000);

  test.skipIf(!hasSmallPages)(
    "a page of spare room in an array takes no memory",
    async () => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
const length = Number(process.argv[2]), lists = [], before = peak();
while (lists.length < 4096) {
  const list = [];
  while (list.length < length) list.push(process.argv[0]);
  lists.push(list);
}
console.log(lists.every(list => list[length - 1].length) && peak() - before);`,
      });
      await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "parts");
      // Both have room for 4096 elements, in four pages of the system.
      expect(+(await run(cwd, "./main", "2060")) / +(await run(cwd, "./main", "4090"))).toBeLessThan(0.87);
    },
    300_000,
  );

  test.each(["parts", "closed,parts"])(
    "a list as long as a huge text has no elements, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
const text = "x".repeat(process.argv.length * 27e7), made = new Array(text.length), list = [];
made[1] = list[text.length] = 1;
console.log(made.length, list.length, made[1] + list[text.length], peak() < 700);`,
      });
      await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without);
      expect(await run(cwd, "./main")).toBe("540000000 540000001 2 true\n");
    },
    300_000,
  );

  test.each(["--sealed", "--without=inference", "--without=parts", "--without=closed,parts"])(
    "ropes that are read one after another are freed, %s",
    async flag => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
function main(name, size) {
  const text = "x".repeat(size), jobs = [];
  for (let n = 0; n < 60; n++) jobs.push(n + text + n);
  let count = 0;
  for (let n = 0; n < 60; jobs[n++] = "") count += name === "search" ? !jobs[n].includes("yz") : !/^y/.test(jobs[n]);
  return count;
}
console.log(main(process.argv[2], process.argv.length * 1e7), peak() < 700);`,
      });
      await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", flag);
      for (const name of ["search", "pattern"]) expect(await run(cwd, "./main", name), name).toBe("60 true\n");
    },
    300_000,
  );

  test("the copies of a small dictionary share a shape", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const kept = [];
function areSmall(prefix, copy, change) {
  const [source, before] = [{}, peak()];
  for (let n = 0; n < 10; n++) source[prefix + process.argv.length + n] = n;
  change?.(source);
  for (let n = 0; n < 2e5; n++) kept.push(copy(source));
  return peak() - before < 45 && JSON.stringify(kept.at(-1)) === JSON.stringify(source);
}
const assigned = o => Object.assign({}, o);
console.log(areSmall("a", assigned), areSmall("b", assigned, Object.freeze), areSmall("c", o => ({ ...o })));`,
    });
    await build(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("true true true\n");
  }, 300_000);

  test.each(["inference", "parts", "closed,parts"])(
    "long data is not held twice, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
import { gunzipSync, gzipSync } from "node:zlib";
const name = process.argv[2], size = process.argv.length * 1e8;
const results = {
  bytes: () => gzipSync(Buffer.alloc(size, "ab"), { level: 1 }).length < 2e7,
  text: () => gzipSync("a".repeat(size), { level: 1 }).length < 2e7,
  output: () => gunzipSync(readFileSync("packed")).lastIndexOf(98) === size - 1,
  file: async () => (await Bun.file("plain").text()).length === size,
  marked: async () => (await Bun.file("marked").text()).startsWith("é字"),
  others: () => ["é", "字", "\\ud800", ""].map(s => s.repeat(size / 200)).every(s => gunzipSync(gzipSync(s)).equals(Buffer.from(s))),
};
console.log(await results[name](), peak() < 400);`,
        plain: "",
        marked: "\ufeffé字" + Buffer.alloc(2e6, "a"),
        packed: Buffer.from(Bun.gzipSync(Buffer.alloc(3e8, "ab"), { level: 1 })),
      });
      truncateSync(join(`${cwd}`, "plain"), 3e8);
      await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without);
      for (const name of ["bytes", "text", "output", "file", "marked", "others"])
        expect(await run(cwd, "./main", name), name).toBe("true true\n");
    },
    300_000,
  );

  test.skipIf(totalmem() < 2 ** 35)(
    "a decoder takes steps for what no static buffer can hold",
    async () => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `import { gunzipSync, gzipSync } from "node:zlib";
const member = gzipSync(Buffer.alloc(process.argv.length * 5e6));
console.log(gunzipSync(Buffer.concat(Array(220).fill(member))).length);`,
      });
      await build(cwd, "--without", "inference");
      expect(await run(cwd, "./main")).toBe("2200000000\n");
    },
    300_000,
  );

  test.each(["inference", "closed"])(
    "a pattern does not keep the text that it is from, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
let count = 0;
for (let n = 0; n < 200; n++) {
  const text = (n + " some words of a document").repeat(2e4 * process.argv.length).toUpperCase();
  count += new RegExp(text.slice(0, 100)).test(text);
}
console.log(count, peak() < 100);`,
      });
      await build(cwd, "--without", without);
      expect(await run(cwd, "./main")).toBe("200 true\n");
    },
    300_000,
  );

  test.each(["inference", "parts", "closed"])(
    "the holes of long arrays stay far below a limit, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
const pages = Array.from({ length: 200 }, (_, n) => [0.5, n]);
for (const page of pages) page.length = parseInt("100000" + process.argv.length);
console.log(pages.every((page, n) => page[1] === n && page.length === 1000002), peak() < 100);`,
      });
      await build(cwd, "--without", without);
      expect(await run(cwd, "env", "BUN_STATIC_MEMORY_MB=512", "./main")).toBe("true true\n");
    },
    300_000,
  );

  test("a program rests again after work that has not made its heap grow", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `import { readFileSync } from "node:fs";
const size = () => /RssAnon:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
async function shrinks() {
  const before = size();
  for (let n = 0; n < 100 && size() > before - 6; n++) await Bun.sleep(500);
  return size() <= before - 6;
}
const blocks = [], ring = [];
for (let n = 0; n < 400; n++) blocks.push(new Uint8Array(1e5 + process.argv.length).fill(1));
blocks.length = 280;
console.log(await shrinks());
blocks.length = 160;
Bun.gc(true);
for (let n = 0; n < 60; n++) ring[n % 2] = new Uint8Array(1e5).fill(2);
console.log(await shrinks(), blocks.length, ring.length);`,
    });
    await build(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("true\ntrue 160 2\n");
  }, 300_000);

  test.each([
    ["inference", "true"],
    ["inference,trimming", "false"],
  ])(
    "a program that never rests gives back the pages that stay free, --without %s: %s",
    async (without, shrinks) => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `import { readFileSync } from "node:fs";
const size = () => /RssAnon:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
const filled = n => new Uint8Array(1e5 + process.argv.length).fill(n);
const ring = [];
// Few survive. Slow collections would let the heap grow until its free pages are given back even without trimming.
function work() {
  for (let n = 0; n < 2e5; n++) ring[n % 500] = { n };
  Bun.gc(false);
}
for (let n = 0; n < 20; n++) work();
let blocks = Array.from({ length: 100 }, (_, n) => filled(n + 1));
const before = size();
blocks = blocks.filter((_, n) => n % 20 === 19);
// Or the heap may grow before they are freed, and then so many pages are free that they are given back even without trimming.
Bun.gc(true);
const cpu = () => process.cpuUsage().user;
// That takes a few full collections, which may be seconds apart.
for (let n = 0, start = cpu(); size() > before - 6 && (n < 100 || cpu() < start + ${shrinks === "true" ? 60e6 : 4e6}); n++) work();
console.log(size() <= before - 6);
const fresh = Array.from({ length: 100 }, () => new Uint8Array(1e5));
console.log(blocks.every((b, n) => b.every(x => x === 20 * n + 20)), fresh.every(b => !b.some(Boolean)));`,
      });
      await build(cwd, "--without", without);
      expect(await run(cwd, "./main")).toBe(`${shrinks}\ntrue true\n`);
    },
    300_000,
  );

  test("rejections that overlap do not keep their stores", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage();
process.on("unhandledRejection", n => console.log(n, storage.getStore()[0], peak() < 100));
for (let n = 0, last; n <= 3e4; n++) {
  const next = storage.run(Array(1000).fill(n), () => Promise.reject(n));
  if (n !== 1001) await last?.catch(() => {});
  last = next;
}`,
    });
    await build(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("1000 1000 true\n30000 30000 true\n");
  }, 300_000);

  test("a file with an invalid byte takes no more room than its text", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "in": Buffer.alloc(3e3 + 1, "あ"),
      "main.mjs": `${PEAK}
const before = peak(), all = Array.from({ length: 1e4 }, () => readFileSync("in", "utf8"));
console.log(all.at(-1).slice(999) === "あ\\ufffd", peak() - before < 48);`,
    });
    await build(cwd, "--without", "inference");
    expect(await run(cwd, "./main")).toBe("true true\n");
  }, 300_000);

  test.each([
    ["closed", "parts", /^\d+ functions;/, "read buffer join wide log write output"],
    ["open", "closed,parts", /^some objects are dynamic/, "read buffer join wide log write output"],
    ["in parts", "inference", /in parts/, "read buffer join wide log"],
  ])(
    "a long text is in memory once: %s",
    async (_, without, summary, ways) => {
      using cwd = tempDir("bun-static-peaks", {
        "in": Buffer.alloc(32e6, "a line\n"),
        "main.mjs": `${PEAK}
import { writeFileSync } from "node:fs";
const [way, before] = [process.argv[2], peak()];
const joined = line => Array.from({ length: 32e3 }, () => line).join("\\n");
const text = way === "buffer" ? "" : way === "read" ? readFileSync("in", "utf8") : joined(way === "wide" ? "あ".repeat(499) : "x".repeat(999));
const size = way === "buffer" ? readFileSync("in").length : text.length;
if (way === "write") writeFileSync("out", text);
if (way === "log") console.log(text);
if (way === "output") process.stdout.write(text + "\\n");
console.log(way, size > 15e6, peak() - before < 48);`,
      });
      // "build" seals the program, which would put it in parts.
      const cli = join(import.meta.dir, "../cli.ts");
      expect(await run(cwd, bunExe(), cli, "main.mjs", "-o", "main", "--without", without)).toMatch(summary);
      for (const way of ways.split(" "))
        expect((await run(cwd, "./main", way)).split("\n").at(-2)).toBe(`${way} true true`);
    },
    300_000,
  );

  test("a profile orders the code of workers", async () => {
    const names = ["never", "sometimes", "always"];
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `const listener = () => {};
if (process.argv[2]) {
  process.on("SIGTRAP", listener);
  const worker = new Worker(new URL("./worker.mjs", import.meta.url));
  process.off("SIGTRAP", listener).on("SIGTRAP", listener).off("SIGTRAP", listener);
  worker.onmessage = ({ data }) => (console.log(data.join()), worker.terminate());
  worker.postMessage(process.argv.slice(2));
}`,
      "worker.mjs": `${names.map(name => `function ${name}(n) { return n ? ${name}(n - 1) + n : "${name}"; }`).join("\n")}
const all = new Map(Object.entries({ ${names} }));
self.onmessage = ({ data }) => postMessage(data.map(name => all.get(name)(2)));`,
    });
    await build(cwd, "--record", "profile");
    for (const args of [[], ["sometimes", "always"], ["always"]]) await run(cwd, "./main", ...args);
    expect(readdirSync(`${cwd}/profile.engine`)).toHaveLength(2);
    await build(cwd, "--profile", "profile", "--save-profile", "saved");
    await build(cwd, "--profile", "saved", "--keep", "kept");
    const order = await Bun.file(`${cwd}/kept/main-static-engine/static-engine.order`).text();
    expect([...new Set(order.match(/(?<= )(never|sometimes|always)$/gm))]).toEqual(["always", "sometimes"]);
    expect(await run(cwd, "./main", ...names)).toBe("never12,sometimes12,always12\n");
    expect(readdirSync(`${cwd}/profile.engine`)).toHaveLength(2);
    await build(cwd, "--record", "profile");
    expect(readdirSync(`${cwd}/profile.engine`)).toEqual([]);
  });

  test("the heap of a large program only gets the huge pages that it fills", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `import { readFileSync } from "node:fs";
const prebuilt = Array.from({ length: 4000 }, (_, n) => (n + ",").padEnd(1000, "x"));
const anonymous = () => +/Anonymous: +([0-9]+)/.exec(readFileSync("/proc/self/smaps_rollup", "utf8"))[1];
const kept = [], step = () => { for (let n = 0; n < 100; n++) kept.push(prebuilt[n + process.argv.length].toUpperCase()); };
for (let n = 0; n < 30; n++) step();
let last = anonymous(), most = 0;
for (let n = 0; n < 100; n++) {
  if (n === 70) kept.push(new Uint8Array(5e6));
  step(), Bun.gc(true);
  most = Math.max(most, -last + (last = anonymous()));
}
console.log(most < 900, kept.length);`,
    });
    await build(cwd, "--without", "inference", "--record", "profile");
    await run(cwd, "./main");
    await build(cwd, "--without", "inference", "--profile", "profile");
    expect(await run(cwd, "./main")).toBe("true 13001\n");
  });

  // This only tells where transparent huge pages are set to "always", as on Debian.
  test.each([[[]], [["--without", "inference"]]])(
    "a small program takes no huge page, with %j",
    async flags => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `import { readFileSync } from "node:fs";
console.log(readFileSync("/proc/self/smaps", "utf8"));`,
      });
      await build(cwd, ...flags);
      // Those of the tier lie above Bun's executable, in the low 4 GB.
      const mappings = (await run(cwd, "./main")).split(/^(?=\w+-\w+ )/m).filter(text => /^[3-9a-f]\w{7}-/.test(text));
      expect(mappings).not.toBeEmpty();
      expect(mappings.filter(text => /^AnonHugePages: +[1-9]/m.test(text))).toEqual([]);
    },
    300_000,
  );

  test.skipIf(!canJoinPages)(
    "huge pages that a rest has split are joined once they are full again",
    async () => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `import { readFileSync } from "node:fs";
const prebuilt = Array.from({ length: 4000 }, (_, n) => (n + ",").padEnd(1000, "x"));
const size = name => parseInt(readFileSync("/proc/self/smaps_rollup", "utf8").split(name + ":")[1]) >> 10;
const filled = n => new Uint8Array(6e4 + process.argv.length).fill(n);
function collect(isDone, most) {
  for (const end = Date.now() + most; !isDone() && Date.now() < end; ) Bun.gc(true);
  return isDone();
}
async function main() {
  const blocks = Array.from({ length: 640 }, (_, n) => filled(n));
  for (let n = 0; n < 64; n++) Bun.gc(true);
  console.log(collect(() => size("AnonHugePages") >= 24, 3e4));
  for (let n = 0; n < 640; n += 4) blocks[n] = undefined;
  blocks.length = 400;
  for (let n = 0; n < 100 && size("AnonHugePages") > 4; n++) await Bun.sleep(500);
  const wasSplit = size("AnonHugePages") <= 4, untouched = new Uint8Array(7e6);
  for (let n = 0; n < 7e6; n += 1e6) untouched[n] = 1;
  const before = size("Anonymous");
  console.log(wasSplit, collect(() => size("Anonymous") > before + 3, 1e3));
  for (let n = 0; n < 400; n += 4) blocks[n] = filled(n);
  console.log(collect(() => size("AnonHugePages") >= 16, 3e4), blocks.every((b, n) => b.every(x => x === n % 256)), untouched[0]);
}
if (prebuilt[process.argv.length].startsWith("3")) main();`,
      });
      await build(cwd, "--without", "inference", "--record", "profile");
      await run(cwd, "./main");
      await build(cwd, "--without", "inference", "--profile", "profile");
      expect(await run(cwd, "./main", "all")).toBe("true\ntrue false\ntrue true 1\n");
    },
    300_000,
  );

  test("the long source of a pattern that the profile has is not copied, even if that was not used", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const [word, ...subjects] = process.argv.slice(2);
const anonymous = () => /RssAnon:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
const letters = "[" + "€ab".repeat(1000 * word.length) + "]", middle = Array.from({ length: 100 }, (_, n) => (n || "") + letters).join("|");
const before = anonymous(), make = (first, last, flags) => new RegExp("^(?:" + first + middle + ")" + last, flags);
const patterns = [make(word, "one"), make("one", word, "i"), make("one", "two"), make("two", "two"), make("six", "two")];
console.log(anonymous() - before < 5, subjects.map(s => patterns.map(p => +p.test(s)).join("")).join());`,
    });
    await build(cwd, "--without", "inference", "--record", "profile");
    await run(cwd, "./main", "one");
    await build(cwd, "--without", "inference", "--profile", "profile", "--keep-recorded-patterns");
    const subjects = ["one€one", "oneAone", "7btwo", "tenaone", "7aten"];
    expect(await run(cwd, "./main", "one", ...subjects)).toBe("true 11000,01000,00111,00000,00000\n");
    // These have the same length, and differ at one end.
    expect(await run(cwd, "./main", "ten", ...subjects)).toEndWith(" 00000,00000,00111,10000,01000\n");
  });

  test("a loop does not keep the objects that it has replaced", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
function rows(count, size) {
  let last = [0];
  for (let n = 0; n < count; n++) {
    const row = [n];
    for (let k = 0; k < size; k++) row.push(last[0] + k);
    last = row;
  }
  return last.length;
}
function states(count, size) {
  let state = { data: "", turn: 0 };
  for (let n = 0; n < count; n++) state = { data: Buffer.alloc(8 * size, n), turn: state.turn + 1 };
  return state.turn;
}
function queue(count, size) {
  let last = [0, null];
  for (let n = 0; n < count; n++) last = last[1] = [new Array(size).fill(n), null];
  return last[0].length;
}
function descent(count, size) {
  let last = { children: [] };
  for (let n = 0; n < count; n++) {
    const next = { children: [], data: new Array(size).fill(n) };
    last.children.push(next);
    last = next;
  }
  return last.children.length;
}
const [size, count] = process.argv.slice(2).map(Number);
for (let left = size ? 1 : 3000; left--; ) for (const f of [rows, states, queue, descent].slice(0, count)) f(size ? 1000 : 5, size);
console.log(peak());`,
    });
    await build(cwd, "--record", "profile");
    await run(cwd, "./main", "0");
    expect(await build(cwd, "--profile", "profile", "--explain")).toContain("owned by the region");
    expect(+(await run(cwd, "./main", "100000", "3"))).toBeLessThan(40);
    // An old node keeps the later ones until a full collection. All of them have 800 MB.
    expect(+(await run(cwd, "./main", "100000"))).toBeLessThan(120);
  });

  test("a loop whose objects are all owned still collects what they grow into", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
function list(n) { const all = []; while (n--) all.push(n); return all.length; }
function lists(n) { const all = []; for (const k of [0, 1]) { const one = []; while (one.length < n) one.push(k); all.push(one); } return all.length; }
function table(n) { const all = new Map(); while (n--) all.set(n, n); return all.size; }
function record(n) { const o = {}; ${Array.from("abcdefghijklmnopqrstuvwxyz", key => `o.${key} = n;`).join(" ")} return o[process.title]; }
function* boxed(n) { for (;;) { const all = []; while (all.length < n) all.push(n); yield; all.pop(); } }
const count = +process.argv[2];
for (const f of [list, lists, table, record]) for (let left = count; left--; ) f(40);
let left = count;
for (const _ of boxed(40)) if (!left--) break;
console.log(peak());`,
    });
    for (const flags of [
      ["--without", "inference"],
      ["--record", "profile"],
      ["--profile", "profile"],
    ]) {
      await build(cwd, ...flags);
      expect(+(await run(cwd, "./main", "500000"))).toBeLessThan(flags[0] === "--record" ? Infinity : 40);
    }
  });

  test("a loop that fills a pile does not keep its earlier turns", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const text = process.argv[2].repeat(2000);
const field = n => text.split(",")[n & 7].length;
for (let left = +process.argv[3]; left--; ) globalThis.last = field(left);
console.log(peak());`,
    });
    await build(cwd, "--record", "profile");
    await run(cwd, "./main", "abcdefghi,", "300");
    await build(cwd, "--profile", "profile");
    expect(+(await run(cwd, "./main", "abcdefghi,", "30000"))).toBeLessThan(40);
  });

  test("symbols that are each the key of one object do not pile up, and later ones still share shapes", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const kept = [];
for (let n = 0; n < +process.argv[2]; n++) {
  const key = Symbol("a description that takes some room, " + n);
  globalThis.last = { [key]: n };
  if (n % 5000 === 0) kept.push(last);
}
const late = Symbol(process.argv[2]);
globalThis.last = Array.from({ length: process.argv[2] / 4 }, (_, n) => ({ n, [late]: n }));
const isWhole = (o, n) => Reflect.ownKeys(o).map(key => key.description.slice(36) + o[key]).join() === \`\${5000 * n}\`.repeat(2);
console.log(kept.every(isWhole) ? peak() : NaN);`,
    });
    await build(cwd);
    expect(+(await run(cwd, "./main", "2000000"))).toBeLessThan(70);
  });

  test("a sum with a line of a long text does not keep the text", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
globalThis.kept = [];
for (let n = 0; n < 200; n++) {
  let text = "";
  while (text.length < 3e6) text += process.argv[2].repeat(2000) + "\\n";
  kept.push((globalThis.line = text.slice(0, 2000)) + "\\n");
}
console.log(peak());`,
    });
    await build(cwd);
    expect(+(await run(cwd, "./main", "a"))).toBeLessThan(150);
  });

  test("a long JSON text takes a short ending without a copy", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const text = JSON.stringify(Array(40_000).fill(process.argv[2].repeat(1000)));
const before = peak();
globalThis.kept = [text, text + "\\n"];
console.log(peak() - before);`,
    });
    await build(cwd);
    for (const letter of "a\u3042") expect(+(await run(cwd, "./main", letter))).toBeLessThan(10);
  });

  test.each([[[]], [["--check"]]])("sums with a long JSON text stay apart %j", async flags => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `let seed = process.argv.length;
const below = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const piece = () => pick("abc\\xe9\\u3042").repeat(below(pick([3, 40, 1100, 10_000])));
for (let round = 0; round < 1500; round++) {
  const size = pick([65_400, 131_000, 180_000]) + below(pick([200, 9000]));
  const value = below(3) ? [pick('a"\\u3042').repeat(size)] : Array(size >> 1).fill(7);
  const all = [JSON.stringify(value)];
  for (let n = 0; n < 6; n++) {
    let text = pick(all);
    switch (below(6)) {
      case 0: text = piece() + text; break;
      case 1: text = \`\${text}\\n\${piece()}\`; break;
      case 2: text = text.slice(below(2), text.length - below(2)) + piece(); break;
      case 3: for (let left = below(3000); left--; ) text += left; break;
      case 4: text = Object.keys({ [text]: 1 })[0];
      default: text += piece();
    }
    all.push(text);
  }
  console.log(all.map(text => Bun.hash.crc32(text)).join(), JSON.parse(all[0]).length);
}`,
    });
    await build(cwd, ...flags);
    expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), "main.mjs"));
  });

  test("a response takes no more room for coming in short pieces", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": String.raw`${PEAK}
import { createServer } from "node:net";
const [framing, how] = process.argv.slice(2);
const text = "abcdefghijk".repeat(18_000), bytes = Buffer.from(text), line = framing + "\r\n?\r\n";
const chunks = Buffer.alloc(bytes.length * line.length, line);
bytes.forEach((byte, n) => (chunks[(n + 1) * line.length - 3] = byte));
const closed = Promise.withResolvers();
const server = createServer({ noDelay: true }, socket => socket.on("close", closed.resolve).once("data", async () => {
  socket.write("HTTP/1.1 200 OK\r\nConnection: close\r\n");
  if (framing) return socket.write("Transfer-Encoding: chunked\r\n\r\n"), socket.write(chunks), socket.end("0\r\n\r\n");
  socket.write("\r\n");
  for (const letter of text) socket.write(letter), await new Promise(setImmediate);
  socket.end();
})).listen(0, "127.0.0.1", async () => {
  const before = peak(), response = await fetch("http://127.0.0.1:" + server.address().port);
  if (how === "later") await closed.promise;
  const isWhole = text === (await (how === "blob" ? await response.blob() : response).text());
  console.log(isWhole && peak() - before);
  server.close();
});`,
    });
    await build(cwd, "--without", "inference");
    for (const framing of ["001", "1;a"]) expect(+(await run(cwd, "./main", framing, "later"))).toBeLessThan(11);
    for (const how of ["later", "text", "blob"]) expect(+(await run(cwd, "./main", "", how))).toBeLessThan(11);
  });

  test("a frame of a WebSocket takes no more room for coming byte by byte", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": String.raw`${PEAK}
import { createHash } from "node:crypto";
import { createServer } from "node:net";
const text = "abcdefghijkl".repeat(2 ** 14);
const server = createServer({ noDelay: true }, socket => socket.once("data", async head => {
  const key = /key: (\S+)/i.exec(head)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  socket.write("HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + createHash("sha1").update(key).digest("base64") + "\r\n\r\n");
  // It begins in the read that has the frame before it.
  socket.write(Buffer.from([129, 1, 33, 129, 127, 0, 0, 0, 0, 0, 3, 0, 0]));
  for (const letter of text) socket.write(letter), await new Promise(setImmediate);
})).listen(0, "127.0.0.1", () => {
  const before = peak();
  new WebSocket("ws://127.0.0.1:" + server.address().port).onmessage = ({ data }) => {
    if (data !== "!") console.log(data === text ? peak() - before : "wrong"), process.exit();
  };
});`,
    });
    await build(cwd, "--without", "inference");
    expect(+(await run(cwd, "./main"))).toBeLessThan(11);
  });

  test("the engine does not keep each short chunk of a body that it gathers", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": String.raw`${PEAK}
import { connect } from "node:net";
import { runInThisContext } from "node:vm";
const read = runInThisContext("/* bun:jsc */ async request => " + process.argv[2]);
const text = "abcdefghijk".repeat(2000), chunks = Buffer.from(text.replace(/./g, "001\r\n$&\r\n") + "0\r\n\r\n");
const { port } = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: async request => Response.json(text === (await read(request))) });
const post = () => new Promise(resolve => {
  const socket = connect(port, "127.0.0.1").once("data", answer => resolve(answer.includes("true")));
  socket.write("POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n"), socket.write(chunks);
});
const before = (await post(), peak());
const answers = await Promise.all(Array.from({ length: 50 }, post));
console.log(answers.every(Boolean) ? peak() - before : "wrong"), process.exit();`,
    });
    await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference");
    for (const read of [
      "request.text()",
      "Buffer.from(await request.bytes()).toString()",
      "Buffer.from(await request.arrayBuffer()).toString()",
      "(await request.blob()).text()",
      "Promise.all([request.clone().text(), request.text()]).then(([a, b]) => a === b && a)",
    ])
      expect(+(await run(cwd, "./main", read)), read).toBeLessThan(90);
  });

  test("a long text is compressed in pieces, with the same result", async () => {
    using server = Bun.serve({
      port: 0,
      async fetch(request) {
        const bytes = await request.bytes();
        if (request.url.endsWith("moved")) return Response.redirect("/", 307);
        return Response.json([bytes.length, Bun.hash.crc32(bytes), Bun.hash.crc32(unzipSync(bytes))]);
      },
    });
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const [url, measures] = process.argv.slice(2);
let seed = 1;
const below = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const noise = (size, range) => Buffer.alloc(size).map(() => below(range));
const post = async (body, compress, path = "") => (await fetch(url + path, { method: "POST", body, compress })).json();
const makers = [
  size => noise(size, 256).toString("base64"),
  size => noise(size, 256).toString("latin1"),
  size => noise(size, 256).toString("utf16le"),
  size => Array.from(noise(size, 5), n => ["😀", "😁", "€", "é", '"'][n]).join(""),
  size => noise(size, 3).join(""),
  size => noise(1 + below(40_000), 128).toString().repeat(1 + (size >> 14)),
];
if (measures === "time") {
  const list = ['€€"😀'.repeat(3e6)], now = () => process.cpuUsage().user;
  const time = async (make, start = now()) => (await post(make(JSON.stringify(list)), "gzip"), now() - start);
  console.log((await time(text => text)) / (await time(text => Buffer.from(text))));
} else if (measures) {
  const body = (await post("first", "gzip"), makers[0](3e5).repeat(100));
  const before = (body.indexOf("?"), peak());
  console.log((await post(body, "gzip"), peak() - before));
} else
  for (let round = 0; round < 99; round++) {
    const parts = Array.from({ length: 1 + below(4) }, () => makers[below(6)](100_000 + below(400_000)));
    const make = [() => parts.join(""), () => parts.reduce((a, b) => a + b), () => JSON.stringify(parts), () => parts[0] + JSON.stringify(parts) + "é"][below(4)];
    const [text, bytes] = [make(), Buffer.from(make())];
    const compress = round % 11 < 10 ? { encoding: below(2) ? "gzip" : "deflate", level: round % 11 } : "gzip";
    // The second text goes to a thread.
    const [first, ...others] = await Promise.all([post(text, compress, below(5) ? "" : "moved"), post(make(), compress), post(bytes, compress)]);
    console.log(others.every(other => other.join() === first.join()), first[2] === Bun.hash.crc32(bytes));
  }`,
    });
    await build(cwd);
    expect(await run(cwd, "./main", server.url.href)).toBe("true true\n".repeat(99));
    expect(+(await run(cwd, "./main", server.url.href, "measure"))).toBeLessThan(55);
    // One long string is not escaped again for each piece.
    expect(+(await run(cwd, "./main", server.url.href, "time"))).toBeLessThan(3);
  });

  test("a long body takes the room of the last, once that has been sent", async () => {
    const server = createServer(async (request, response) => {
      if (request.url === "/early") (response.writeHead(200).write(" "), await Bun.sleep(200));
      const bytes = Buffer.concat(await request.toArray().catch(() => []));
      if (request.url === "/moved") return void response.writeHead(307, { location: "/early" }).end();
      if (request.url === "/slow") await Bun.sleep(100);
      response.end(`${Bun.hash.crc32(bytes.length && request.headers["content-encoding"] ? unzipSync(bytes) : bytes)}`);
    });
    await once(server.listen(0), "listening");
    using _ = { [Symbol.dispose]: () => void server.close() };
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const [url, measures] = process.argv.slice(2);
let seed = 1;
const below = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const pieces = [2, 256, 256].map(range => Buffer.alloc(75e3).map(() => below(range)).toString("base64"));
const text = (count, kind) => JSON.stringify([seed, "€", Array(count).fill(pieces[kind])]);
const post = (path, body, compress, signal) => fetch(url + path, { method: "POST", body, compress, signal });
if (measures === "changed") {
  const body = "é".repeat(4e5), [first, second] = process.argv.slice(4);
  delete globalThis[first], (Buffer[second] = s => s.length);
  console.log((await (await post("", body)).json()) === Bun.hash.crc32(Buffer.from(body)));
} else if (measures) {
  const before = (await post("", text(9, 1), "gzip"), peak());
  for (let n = 0, isDone; n < 12; n++, isDone = false) {
    post("slow", text(200 + n, 1), measures === "gzip").then(() => (isDone = true));
    // The body gets old.
    for (; !isDone; await new Promise(setImmediate)) globalThis.last = Array.from({ length: 999 }, (_, k) => [k]);
  }
  console.log(peak() - before);
} else
  await Promise.all([1, 2].map(async () => {
    for (let round = 0; round < 40; round++) {
      const body = text(below(2) ? 3 + below(20) : 80 + below(20), below(3)) + ["", "", "\\ud800"][below(3)];
      if (!below(6)) await post("", body, true, AbortSignal.timeout(below(9))).catch(() => {});
      (await post(["", "early", "moved"][below(3)], body, !below(2))).json().then(sum => console.log(sum === Bun.hash.crc32(Buffer.from(body))));
    }
  }));`,
    });
    await build(cwd);
    const url = `http://localhost:${(server.address() as { port: number }).port}/`;
    expect(await run(cwd, "./main", url)).toBe("true\n".repeat(80));
    expect(await run(cwd, "./main", url, "changed", "WeakRef", "byteLength")).toBe("true\n");
    for (const coding of ["none", "gzip"]) expect(+(await run(cwd, "./main", url, coding))).toBeLessThan(32);
  });

  test("a body that zstd only compresses in steps", async () => {
    using server = Bun.serve({
      port: 0,
      fetch: async request => Response.json(Bun.zstdDecompressSync(await request.bytes()).length),
    });
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `const init = { method: "POST", body: "a".repeat(1e6), compress: { encoding: "zstd", level: 9 } };
console.log(await (await fetch(process.argv[2], init)).text());`,
    });
    await build(cwd);
    expect(await run(cwd, "./main", server.url.href)).toBe("1000000\n");
  });

  test("dropped contexts are freed, and others stay contexts", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
import vm from "node:vm";
const kept = [];
for (let n = 0; n < 1000; n++) {
  const sandbox = vm.createContext(Object.assign(Object.create(null), { n }));
  vm.runInContext("let list = new Array(1e5).fill(n)", sandbox);
  if (n % 100 === 0) kept.push(sandbox);
  await new Promise(setImmediate);
}
const code = "list[5] + this.constructor.constructor('return typeof process')()";
console.log(JSON.stringify([peak(), kept.map(sandbox => vm.runInContext(code, sandbox))]));`,
    });
    await build(cwd);
    const [peak, results] = JSON.parse(await run(cwd, "./main"));
    expect(results).toEqual(Array.from({ length: 10 }, (_, n) => `${100 * n}undefined`));
    expect(peak).toBeLessThan(400);
  });

  test("what a new length has cut off is freed", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const bytes = Buffer.alloc(1e6, "x");
function main(step) {
  const all = [];
  for (let n = 0; n < 200 * step; n++) all.push("");
  let total = 0;
  while (all.length > 3 * step) {
    for (let k = 1; k < 4; k++) all[all.length - k] = bytes.toString("latin1");
    all.length -= step + 1;
    all.push(bytes.toString("latin1"));
    total += all[all.length - 1].length + all[all.length - 2].length;
  }
  return total;
}
console.log(main(+process.argv[2]), peak() < 150);`,
    });
    await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "parts");
    for (const step of ["3", "70"]) expect(await run(cwd, "./main", step)).toBe("197000000 true\n");
  }, 300_000);

  test.each(["inference", "closed,parts"])(
    "what splice has cut off is freed, --without %s",
    async without => {
      using cwd = tempDir("bun-static-peaks", {
        "main.mjs": `${PEAK}
function main(name, count) {
  const [bytes, jobs] = [Buffer.alloc(6e8 / count, "x"), []];
  for (let n = 0; n < count; n++) jobs.push({ text: "", jobs });
  let total = 0;
  while (jobs.length) {
    const at = name === "first" ? 0 : jobs.length - 1;
    total += (jobs[at].text = bytes.toString("latin1")).length;
    jobs.splice(at, 1);
  }
  return total;
}
console.log(main(process.argv[2], +process.argv[3]), peak() < 150);`,
      });
      await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without);
      for (const name of ["last", "first"])
        for (const count of ["400", "20000"])
          expect([name, count, await run(cwd, "./main", name, count)]).toEqual([name, count, "600000000 true\n"]);
    },
    300_000,
  );

  test("a long field of a form is decoded as in Bun, with few copies", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const PIECES = ["&", "=", "a", "+", "%", "%4", "%41", "%2B", "%26", "%EF%BB%BF", "\\xef\\xbb\\xbf"];
for (const byte of [0x80, 0x9f, 0xa9, 0xbf, 0xc3, 0xe5, 0xed, 0xf0, 0xff]) PIECES.push(String.fromCharCode(byte), "%" + byte.toString(16));
let seed = 1;
const some = length => Array.from({ length }, () => PIECES[(seed = (seed * 48271) % 2147483647) % PIECES.length]).join("");
if (process.argv[2]) {
  const bytes = Buffer.alloc(6e7, process.argv[2]);
  const before = peak();
  console.log([...FormData.from(bytes)].length, peak() - before < +process.argv[3]);
} else
  for (let n = 0; n < 100; n++) {
    const text = some(2000) + (n % 2 ? some(3).replaceAll("&", "b") : "a").repeat(2 ** 17) + some(n % 7);
    console.log(Bun.hash.crc32(JSON.stringify([...FormData.from(Buffer.from(text, "latin1"))])));
  }`,
    });
    await build(cwd);
    expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), "main.mjs"));
    for (const [unit, most] of Object.entries({ "a": 90, "a+b%2B": 90, "%E5%AD%97a": 90, "字abc": 120 }))
      expect([unit, await run(cwd, "./main", unit, `${most}`)]).toEqual([unit, "1 true\n"]);
  }, 300_000);

  test("the marks of long cells take no memory", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const before = peak();
const all = [new Uint8Array(+process.argv[2])];
for (let n = 0; n < 3; n++) Bun.gc(true);
console.log(peak() - before + all[0][before]);`,
    });
    await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main");
    expect(+(await run(cwd, "env", "BUN_STATIC_BYTES_INSIDE=1", "./main", "2e9"))).toBeLessThan(20);
    expect(+(await run(cwd, "env", "BUN_STATIC_BYTES_INSIDE=1", "./main", "1e9"))).toBeLessThan(10);
  }, 300_000);

  test("blank buffers outside the heap stay untouched when they are replaced", async () => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `${PEAK}
const all = Array.from({ length: 360 }, () => new Uint8Array(2 ** 23));
for (const bytes of all.slice(-40)) bytes.fill(1, 0, 500);
for (const bytes of all.slice(-8)) bytes[100_001] = bytes[bytes.length - 1] = 1;
const before = peak();
all.fill(all[0], -48);
Bun.gc(true);
for (let n = 312; n < 360; n++) all[n] = new Uint8Array(2 ** 23);
console.log(peak() - before < 150, all.slice(-48).some(bytes => bytes.includes(1)));`,
    });
    await build(cwd);
    expect(await run(cwd, "./main")).toBe("true false\n");
  }, 300_000);

  test.each([[[]], [["--check"]]])("a weak entry that only the engine leads to keeps its context %j", async flags => {
    using cwd = tempDir("bun-static-peaks", {
      "main.mjs": `import vm from "node:vm";
function make() {
  const sandbox = vm.createContext({});
  return (vm.runInContext("let state = 42", sandbox), sandbox);
}
const [put, take, ignore] = vm.runInNewContext("const all = []; [x => all.push(x) - 1, n => all[n], () => {}]");
const [map, key] = [new WeakMap(), {}];
const keyFor = (value, own = {}) => (map.set(own, value), own);
const ways = [
  [() => keyFor(make()), own => map.get(own)],
  [() => ({ own: keyFor(make()) }), holder => map.get(holder.own)],
  [() => keyFor(keyFor([make()])), own => map.get(map.get(own))[0]],
  [() => ({ other: new WeakMap().set(key, make()) }), holder => holder.other.get(key)],
  [() => keyFor(new WeakMap().set(key, make())), own => map.get(own).get(key)],
];
const ids = ways.map(([hide]) => [put(hide()), put(hide()), put(hide())]);
for (let n = 0; n < 600; n++) {
  ignore(...Array.from({ length: 100 }, () => ({})));
  await new Promise(setImmediate);
}
console.log(ways.flatMap(([, find], n) => ids[n].map(id => vm.isContext(find(take(id))))).join());`,
    });
    await build(cwd, ...flags);
    expect(await run(cwd, "./main")).toBe(`${Array(15).fill(true)}\n`);
  });
});
