import { dlopen } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { closeSync, fsyncSync, openSync, readFileSync, statfsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { BUILT, groupsOf, Sets, UNUSED } from "../src/parts/groups";
import { targetsASAN } from "./tier";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  const env = { ...bunEnv, BUN_STATIC_MIN_PLANNED: "0", BUN_STATIC_FREQUENT_LEAD: "4" };
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** With a profile of a run without arguments. Compares that and another run with Bun, and returns a map. */
async function build(source: string, map: string, ...flags: string[]) {
  using cwd = tempDir("bun-static-pages", { "main.mjs": "// @bun\n" + source });
  const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--no-bundle", "--sealed"];
  expect(await run(cwd, ...command, "--record", "profile")).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, "./main")).toEqual(await run(cwd, bunExe(), "main.mjs"));
  expect(await run(cwd, ...command, "--profile", "profile", "--keep", "kept", ...flags)).toMatchObject({ exitCode: 0 });
  for (const args of [[], ["all"]])
    expect(await run(cwd, "./main", ...args)).toEqual({
      ...(await run(cwd, bunExe(), "main.mjs", ...args)),
      exitCode: 0,
    });
  return await Bun.file(`${cwd}/kept/${map}`).text();
}
/** Tries what `open_watcher` of pages.h does. */
function canWatchWrites() {
  if (/^Seccomp:\s*[^0\s]/m.test(readFileSync("/proc/self/status", "latin1"))) return false;
  const { syscall, ioctl } = dlopen("libc.so.6", {
    syscall: { args: ["i64", "i64"], returns: "int" },
    ioctl: { args: ["int", "u64", "ptr"], returns: "int" },
  }).symbols;
  const [SYS_userfaultfd, USER_MODE_ONLY] = [process.arch === "x64" ? 323 : 282, 1];
  const [UFFDIO_API, UFFD_API, WP_ASYNC] = [0xc018aa3fn, 0xaan, 1n << 15n];
  const fd = syscall(SYS_userfaultfd, USER_MODE_ONLY);
  if (fd < 0) return false;
  using _ = { [Symbol.dispose]: () => closeSync(fd) };
  return !ioctl(fd, UFFDIO_API, BigUint64Array.of(UFFD_API, WP_ASYNC, 0n));
}
/** These decide how any disk is treated. */
const [QUICK_DISK, SLOW_DISK] = [1e9, 0].map(time => `BUN_STATIC_MAX_READ_TIME=${time}`);
/** For when the tests are run with BUN_STATIC_UPPER_HEAP. The upper heap takes back the advice that they look for. */
const STAYS_LOW = "BUN_STATIC_UPPER_SEED=0";
/** Drops a file from the page cache, and returns whether its file system has done so. */
function evict(path: string) {
  const { posix_fadvise, mincore, mmap, munmap } = dlopen("libc.so.6", {
    posix_fadvise: { args: ["int", "i64", "i64", "int"], returns: "int" },
    mincore: { args: ["ptr", "u64", "ptr"], returns: "int" },
    mmap: { args: ["ptr", "u64", "int", "int", "int", "i64"], returns: "ptr" },
    munmap: { args: ["ptr", "u64"], returns: "int" },
  }).symbols;
  const [fd, { size }, DONTNEED] = [openSync(path, "r"), statSync(path), 4];
  using _ = { [Symbol.dispose]: () => closeSync(fd) };
  fsyncSync(fd);
  posix_fadvise(fd, 0, 0, DONTNEED);
  const [PROT_READ, MAP_SHARED] = [1, 1];
  const [bytes, cached] = [mmap(null, size, PROT_READ, MAP_SHARED, fd, 0), new Uint8Array(size / 4096 + 1)];
  expect([mincore(bytes, size, cached), munmap(bytes, size)]).toEqual([0, 0]);
  return !cached.includes(1);
}

test("a profile keeps many runs apart, however many sets of them there are", () => {
  // Each run has three counters of its own. The next is unused, and the others all differ.
  const [sets, counters] = [new Sets(), new Uint32Array(20000)];
  for (let run = 0; run < 100; run++)
    counters.forEach((set, n) => {
      if (n < 300 ? n % 100 === run : n > 300 && (n >> (run % 15)) & 1) counters[n] = sets.with(set, run);
    });
  const { groups, places, runs } = groupsOf(counters, sets);
  expect(new Set(groups.slice(0, 300).map(group => places[group])).size).toBe(100);
  expect([...new Set(groups.slice(0, 300).map(group => runs[group]))]).toEqual([1]);
  expect([...groups.filter(group => places[group] >= BUILT)]).toEqual([UNUSED]);
});

test.skipIf(!hasTier)("matchers are in the order of their patterns", async () => {
  const { compilePattern, lowerMatchers } = await import("../src/parts/matchers");
  const codes = ["/(a|bc)+d", "/(a|bc)+(d|ef)+g", "/a+"].map(name => compilePattern(name).code!);
  expect(lowerMatchers(codes, false, [], true, false).chosen).toEqual([0, 1, 2]);
});

const isOnDisk = statfsSync(tmpdir()).type !== 0x01021994;
test.if(hasTier && !isASAN && isOnDisk && !!Bun.which("cc"))(
  "pages that keep being evicted are left to the kernel",
  async () => {
    using cwd = tempDir("bun-static-pages", {
      "main.mjs": `
      import { readFileSync } from "node:fs";
      const isByPage = () => /^VmFlags:.* wr .* rr /m.test(readFileSync("/proc/self/smaps", "latin1"));
      const end = Date.now() + 1000 * process.argv[2];
      console.log(isByPage());
      while (isByPage() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
      console.log(isByPage());`,
      "evict.c": `
      #include <pthread.h>
      #include <sys/mman.h>
      #include <unistd.h>
      static void* evict(void* _) { for (;;) usleep(100000), madvise(0, 1 << 28, MADV_PAGEOUT); }
      __attribute__((constructor)) static void start(void) { pthread_t t; pthread_create(&t, 0, evict, 0); }`,
    });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--sealed"];
    for (const step of [
      [...command, "--record", "profile"],
      ["./main", "0"],
      [...command, "--profile", "profile"],
      ["cc", "-shared", "-fPIC", "-pthread", "evict.c", "-o", "evict.so"],
      ["dd", "of=main", "oflag=nocache", "conv=notrunc,fdatasync", "count=0"],
    ])
      expect(await run(cwd, ...step)).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, "./main", "1.5")).toMatchObject({ stdout: "true\ntrue\n" });
    expect(await run(cwd, "env", "LD_PRELOAD=./evict.so", "./main", "20")).toMatchObject({ stdout: "true\nfalse\n" });
  },
);

describe.concurrent.skipIf(!hasTier || isASAN)("the pages that a run needs", () => {
  test("lack what only the build runs", async () => {
    const declare = (name: string) =>
      `function ${name}(n) { try { return n ? [n, ...${name}(n - 1)] : []; } catch { return ["${name}"]; } }`;
    const map = await build(
      `${["never", "built", "both", "late"].map(declare).join("\n")}
var table = built(5).concat(both(4));
console.log(table, both(process.argv.length), late(3));
if (process.argv[2]) console.log(never(2), built(3));`,
      "perf.map",
    );
    expect([...new Set(map.match(/\b(never|built|both|late)(?=@)/g))]).toEqual(["both", "late", "never", "built"]);
  });

  // A single read is too short for a piece of its own.
  test.each([
    ["[x[n], x[n], x, n]", "[1, 2, 3]", "[1]"],
    ["x[n] = n", "[1, 2, 3]", "[1, 2]"],
    ["[x.length, x.length, x, n]", "[1, 2, 3]", "{ length: 3 }"],
  ])("have the slow path of %s if a run has taken it", async (use, usual, other) => {
    const map = await build(
      `function always(x, n) { return ${use}; }
function mostly(x, n) { return ${use}; }
let count = 0;
for (let n = process.argv.length; n < 3000; n++)
  count += !!Reflect.apply([always, mostly][n & 1], null, [n % 100 === 1 ? ${other} : ${usual}, 2]);
console.log(count);`,
      "perf.map",
    );
    const pieces = (name: string) => map.split(` ${name}@`).length - 1;
    expect([pieces("always"), pieces("mostly")]).toEqual([2, 1]);
  });

  test("lack the strings that no run has looked up", async () => {
    const keys = Array.from({ length: 3000 }, (_, n) => "key" + n);
    await build(
      `function rarely(o) { return [${keys.map(key => "o." + key)}].reduce((a, b) => a + b); }
var o = {};
for (let n = 0; n < (process.argv[2] ? 6000 : 20); n++) o["key" + n] = n;
console.log(o.key7, process.argv[2] && [rarely(o), rarely(JSON.parse(JSON.stringify(o)))]);`,
      "data.map",
    );
  });

  test.each(["f.added = 1", "Object.setPrototypeOf(f, null)", "delete f.length"])(
    "have the functions together for which a run does %s",
    async change => {
      const names = Array.from({ length: 20000 }, (_, n) => "f" + n);
      const growth = await build(
        `import { existsSync, readFileSync, writeFileSync } from "node:fs";
${names.map((name, n) => `function ${name}() { return ${n}; }`).join("\n")}
var all = [${names}];
function copied() {
  const sizes = readFileSync("/proc/self/smaps", "latin1").matchAll(/\\/main$[^]*?^Anonymous: *(\\d+)/gm);
  return sizes.reduce((sum, [, size]) => sum + +size, 0);
}
function changeFrom(first) {
  const before = copied();
  for (let n = first; n < all.length; n += 50) { const f = all[n]; ${change}; }
  return copied() - before;
}
console.log(all.reduce((sum, f) => sum + f(), process.argv.length));
const growth = [changeFrom(0), process.argv[2] && changeFrom(1)];
if (copied() && existsSync("kept")) writeFileSync("kept/growth", JSON.stringify(growth));`,
        "growth",
      );
      const [recorded, other] = JSON.parse(growth);
      expect(recorded).toBeLessThan(other / 2);
    },
  );

  test("have each long class of characters once", async () => {
    const forms = String.raw`\p{L}+N (?:a|\p{L}|\p{N})*?N (?<=\p{L})N(?!\p{Lu}) (\p{L})\1|N ^(?:\p{L}{2,3}\s?)+N$ [^\p{L}]?N\P{Lu} (?:(?:\p{L}|-)*,)*N`;
    const patterns = forms
      .split(" ")
      .flatMap(form =>
        Array.from({ length: 30 }, (_, n) => `/${form.replace(/(?<!{)N/, "(?:" + n + ")")}/${n % 3 ? "gu" : "giu"}`),
      );
    const source = `var makers = [${patterns.map(pattern => "() => " + pattern)}];
var texts = ["\\u00e9t\\u00e91 \\u65e5\\u65e5\\u672c12x", "\\u{1d400}\\u{1d401}3\\u0391", "ab \\u03b1\\u03b27", "\\u2014".repeat(3000) + "\\u0436-,21\\u0436", "abc4d"];
for (const make of makers.filter((_, n) => process.argv[2] || n % 10 < 2))
  for (const pattern of [make(), new RegExp(make(), "u"), new RegExp(make().source + "", "yu")])
    console.log(JSON.stringify(texts.map(text => text.match(pattern))));`;
    const maps = await Promise.all([build(source, "data.map"), build(source, "data.map", "--without", "pages")]);
    const [shared, apart] = maps.map(map => +/(\d+) atoms/.exec(map)![1]);
    expect(apart - shared).toBeGreaterThan(patterns.length * 5000);
  });

  test.each([false, true])("leave the descriptors of a program as they are (by page: %p)", async byPage => {
    await build(
      `import { closeSync, readdirSync, readlinkSync } from "node:fs";
for (const fd of readdirSync("/proc/self/fd"))
  try {
    if (readlinkSync("/proc/self/fd/" + fd).includes("userfaultfd")) fd < ${byPage ? 63 : Infinity} ? console.log(fd) : process.argv[2] && closeSync(+fd);
  } catch {}
console.log(Bun.spawnSync(["ls", "-l", "/proc/self/fd"]).stdout.includes("userfaultfd"));`,
      "data.map",
      ...(byPage ? ["--map-by-page"] : []),
    );
  });

  test("are mapped one by one without a profile too", async () => {
    using cwd = tempDir("bun-static-pages", {
      "main.mjs": `import { readFileSync } from "node:fs";
import { rows } from "./rows.mjs";
console.log(readFileSync("/proc/self/smaps", "latin1"), rows[process.argv.length].name);`,
      "rows.mjs": `export const rows = Array.from({ length: 5000 }, (_, n) => ({ name: "row" + n }));`,
    });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference"];
    expect(await run(cwd, ...command, "--sealed", "--map-by-page")).toMatchObject({ exitCode: 0 });
    const { stdout, ...rest } = await run(cwd, "./main");
    expect({ end: stdout.slice(-5), ...rest }).toEqual({ end: "row2\n", stderr: "", exitCode: 0 });

    const { IMAGE, CODE, HEAP, SHAPES } = (await import("../src/runtime")).RUNTIME;
    const mappings = Array.from(
      stdout.matchAll(/^(\w+)-\w+ \S+ (\w+) .*\/main$[^]*?^VmFlags:(.*)/gm),
      ([, from, offset, flags]) => ({ from: parseInt(from, 16), offset: parseInt(offset, 16), flags }),
    ).sort((a, b) => a.offset - b.offset);
    // What the system has loaded of it is not used.
    const ofImage = mappings.slice(mappings.findIndex(({ from }) => from === IMAGE)).filter(m => m.from >= IMAGE);
    const [notes, builtShapes] = [expect.any(Number), expect.any(Number)];
    expect(ofImage.map(({ from, flags }) => [from, flags.includes(" uw")])).toEqual(
      [IMAGE, SHAPES, CODE, notes, HEAP, builtShapes].map(from => [from, canWatchWrites()]),
    );
  });

  test.each(["", "--sealed", "--sealed --profile profile", "--without pages"])(
    "are all that a start from the disk reads of what programs share, with the options %p",
    async flags => {
      using cwd = tempDir("bun-static-pages", {
        "main.mjs": `import { readFileSync, writeFileSync } from "node:fs";
const words = process.argv.slice(2).concat("b a \\u00e4".split(new RegExp(" " + (process.argv[9] ?? "+"))));
function described() { return new Error(words.sort(new Intl.Collator("de").compare).join()); }
console.log(described().message, /at (\\w+)/.exec(described().stack)[1], String(described).includes("compare"));
writeFileSync("smaps", readFileSync("/proc/self/smaps"));
if (process.argv[2]) {
  console.log(Object.keys(require(process.argv[2])).length);
  writeFileSync("smaps with engine", readFileSync("/proc/self/smaps"));
}`,
      });
      const cli = join(import.meta.dir, "../cli.ts");
      const command = ["env", "-u", "BUN_STATIC_MIN_PLANNED", bunExe(), cli, "main.mjs", "-o", "main"];
      const without = flags.includes("pages") ? ["--without=inference,pages"] : ["--without=inference"];
      if (flags.includes("profile")) {
        expect(await run(cwd, ...command, ...without, "--sealed", "--record=profile")).toMatchObject({ exitCode: 0 });
        expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
      }
      const more = flags.startsWith("--sealed") ? flags.split(" ") : [];
      expect(await run(cwd, ...command, ...without, ...more)).toMatchObject({ exitCode: 0 });

      const { IMAGE, CODE } = (await import("../src/runtime")).RUNTIME;
      async function adviceOf(disk: string, ...args: string[]) {
        const expected = await run(cwd, bunExe(), "main.mjs", ...args);
        expect(await run(cwd, "env", STAYS_LOW, disk, "./main", ...args)).toEqual({ ...expected, exitCode: 0 });
        return adviceIn("smaps");
      }
      function adviceIn(file: string) {
        const mappings = Array.from(
          readFileSync(join(cwd, file), "latin1").matchAll(/^(\w+)-\w+ .*\/main$[^]*?^VmFlags:(.*)/gm),
          ([, from, flags]) => ({ from: parseInt(from, 16), flags }),
        );
        return {
          byPage: mappings.some(({ from, flags }) => from >= IMAGE && from < CODE && flags.includes(" rr")),
          inPieces: mappings.some(({ from, flags }) => from >= CODE && flags.includes(" dd")),
        };
      }
      // Some hosts read all of an executable when it first runs, and again once it has been written back.
      evict(join(cwd, "main"));
      await adviceOf(QUICK_DISK);
      for (const args of [[], ["node:punycode"]]) {
        const isSparing = evict(join(cwd, "main")) && !flags.includes("pages");
        expect(await adviceOf(QUICK_DISK, ...args)).toEqual({ byPage: isSparing, inPieces: isSparing });
        if (args.length) expect(adviceIn("smaps with engine")).toEqual({ byPage: false, inPieces: false });
        expect(await adviceOf(QUICK_DISK, ...args)).toEqual({ byPage: false, inPieces: false });
      }
      evict(join(cwd, "main"));
      expect(await adviceOf(SLOW_DISK)).toEqual({ byPage: false, inPieces: false });
    },
  );

  test.each([
    ["waits", "await new Promise(resolve => setTimeout(resolve, 100))"],
    ["never waits", "Bun.sleepSync(20)"],
  ])("are read as usual once the start of a program that %s is over", async (_, pause) => {
    using cwd = tempDir("bun-static-pages", {
      "main.mjs": `import { readFileSync } from "node:fs";
const mappings = () => readFileSync("/proc/self/smaps", "latin1").matchAll(/\\/main$[^]*?^VmFlags:(.*)/gm);
const hasAdvice = () => mappings().some(([, flags]) => / rr| dd/.test(flags));
console.log(hasAdvice());
while (hasAdvice() && performance.now() < 60e3) ${pause};
console.log(hasAdvice());`,
    });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without=inference"];
    expect(await run(cwd, ...command)).toMatchObject({ exitCode: 0 });
    evict(join(cwd, "main"));
    expect(await run(cwd, "env", SLOW_DISK, "./main")).toEqual({ stdout: "false\nfalse\n", stderr: "", exitCode: 0 });
    const stdout = `${evict(join(cwd, "main"))}\nfalse\n`;
    expect(await run(cwd, "env", STAYS_LOW, QUICK_DISK, "./main")).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(isASAN || targetsASAN)("are read as usual once the upper heap needs a copy of all code", async () => {
    using cwd = tempDir("bun-static-pages", {
      "main.mjs": `import { readFileSync } from "node:fs";
function report() {
  const smaps = readFileSync("/proc/self/smaps", "latin1");
  const hasAdvice = smaps.matchAll(/\\/main$[^]*?^VmFlags:(.*)/gm).some(([, flags]) => / rr| dd/.test(flags));
  const hasUpperHeap = /^\\w+-1(?!0000)\\w{8} rw/m.test(smaps);
  console.log(hasAdvice, hasUpperHeap);
}
const faults = () => +readFileSync("/proc/self/stat", "latin1").split(" ")[11];
report();
const before = faults();
const rows = Array.from({ length: 2e5 * process.argv.length }, (_, n) => ({ name: "row " + n }));
console.error(String(faults() - before));
report();
console.log(rows.every(({ name }, n) => name === "row " + n));`,
    });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without=inference"];
    expect(await run(cwd, "env", "BUN_STATIC_LOWER_HEAP=8", ...command)).toMatchObject({ exitCode: 0 });
    evict(join(cwd, "main"));
    expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
    async function faultsWith(disk: string) {
      const isSparing = evict(join(cwd, "main")) && disk === QUICK_DISK;
      const { stderr, ...rest } = await run(cwd, "env", disk, "./main");
      expect(rest).toEqual({ stdout: `${isSparing} false\nfalse true\ntrue\n`, exitCode: 0 });
      return +stderr;
    }
    expect(await faultsWith(QUICK_DISK)).toBeLessThan(1.5 * (await faultsWith(SLOW_DISK)) + 32);
  });

  test.each([false, true])(
    "are only read in small pieces for a profile if there is much code (%p)",
    async hasProfile => {
      using cwd = tempDir("bun-static-pages", {
        "main.mjs": `import { readFileSync } from "node:fs";
const mappings = readFileSync("/proc/self/smaps", "latin1").matchAll(/\\/main$[^]*?^VmFlags:(.*)/gm);
console.log(mappings.some(([, flags]) => / rr| dd/.test(flags)));`,
      });
      const env = ["env", "-u", "BUN_STATIC_MIN_PLANNED", "BUN_STATIC_LARGE_CODE=0"];
      const command = [
        ...env,
        bunExe(),
        join(import.meta.dir, "../cli.ts"),
        "main.mjs",
        "-o",
        "main",
        "--without=inference",
      ];
      if (hasProfile) {
        expect(await run(cwd, ...command, "--record=profile")).toMatchObject({ exitCode: 0 });
        expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
        command.push("--profile=profile");
      }
      expect(await run(cwd, ...command)).toMatchObject({ exitCode: 0 });
      evict(join(cwd, "main"));
      expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
      const stdout = `${evict(join(cwd, "main")) && hasProfile}\n`;
      expect(await run(cwd, "env", STAYS_LOW, QUICK_DISK, "./main")).toEqual({ stdout, stderr: "", exitCode: 0 });
    },
  );

  test("are not read one by one in a long constant that the profile lacks", async () => {
    const pages = 1000;
    using cwd = tempDir("bun-static-pages", {
      "main.mjs": `import { readFileSync } from "node:fs";
const faults = () => +readFileSync("/proc/self/stat", "latin1").split(" ")[11];
function search(text) { return "${Buffer.alloc(4096 * pages, "abc")}".indexOf(text); }
const before = faults();
console.log(JSON.stringify([process.argv[2] && search(process.argv[2]), faults() - before]));`,
    });
    const cli = ["env", "-u", "BUN_STATIC_MIN_PLANNED", bunExe(), join(import.meta.dir, "../cli.ts")];
    const command = [...cli, "main.mjs", "-o", "main", "--without=inference", "--sealed"];
    expect(await run(cwd, ...command, "--record=profile")).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, ...command, "--profile=profile")).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, "./main")).toMatchObject({ exitCode: 0 });
    async function faultsWith(disk: string) {
      evict(join(cwd, "main"));
      const [found, faults] = JSON.parse((await run(cwd, "env", disk, "./main", "x")).stdout);
      expect(found).toBe(-1);
      return faults;
    }
    expect(await faultsWith(QUICK_DISK)).toBeLessThan((await faultsWith(SLOW_DISK)) + pages / 4);
  });

  test("have the moves in front of like calls once", async () => {
    let seed = 1;
    const pick = (...all: string[]) => all[(seed = (seed * 48271) % 2147483647) % all.length];
    const operand = () => pick(..."abcdabcd", "0", "null", "1.5", `"s${seed % 999}"`, "[b, a]", `o.k${seed % 999}`);
    const call = () => `${pick("mix", "o.mix", "last")}(${Array.from({ length: +pick(..."123446") }, operand)})`;
    const statement = () =>
      pick(
        `${pick(..."abcd")} = ${call()};`,
        `if (${call()} > 50) [a, b, c] = [c, a, b];`,
        `try { c = ${call()}, d = fail(d, b); } catch (e) { a = mix(e.message, /at (f\\d+)/.exec(e.stack)[1], a, c); }`,
      );
    const bodies = Array.from({ length: 400 }, () => statement() + statement() + statement());
    const source = `function mix(...all) { return [...JSON.stringify(all)].reduce((n, c) => (31 * n + c.charCodeAt()) % 101, 0); }
function last(a, b, c, d) { return mix(d, c, b, a) + 1; }
function fail(x, y) { if (mix(x, y) % 2) throw new Error("odd"); return y; }
function deep(n) { return deep(n + 1) + 1; }
var o = { mix }, all = [${bodies.map((body, n) => `function f${n}(a, b, c, d) { ${body} return [a, b, c, d]; }`)}];
console.log(all.slice(process.argv[2] ? 0 : 300).map((f, n) => f(n, "b", [n], -n)).join());
try { if (process.argv[2]) deep(0); } catch (e) { console.log(e.name); }`;
    const sizeOf = async (...flags: string[]) =>
      (await build(source, "perf.map", ...flags))
        .match(/\w+(?= f\d+@)/g)!
        .reduce((sum, size) => sum + parseInt(size, 16), 0);
    // With the floor, most of the code is fast paths.
    expect(await sizeOf()).toBeLessThan(0.95 * (await sizeOf("--without", "leads")));
    expect(await sizeOf("--without", "floor")).toBeLessThan(0.85 * (await sizeOf("--without", "floor,leads")));
  });

  test("have columns that overlap", async () => {
    const keys = Array.from({ length: 400 }, (_, n) => "k" + n);
    const map = await build(
      `var keys = ${JSON.stringify(keys)};
var readers = [${keys.map(key => `o => o.${key}`)}];
function main(count) {
  const make = n => { const o = {}; for (let k = 0; k < 60; k++) o[keys[(13 * n + 7 * k) % 400]] = n + k; return o; };
  let [all, hash] = [Array.from({ length: count }, (_, n) => make(n)), 0];
  for (let round = 0; round < 20; round++) for (const o of all) for (const read of readers) hash = (31 * hash + (read(o) ?? -1)) | 0;
  console.log(hash);
}
main(process.argv[2] ? 400 : 30);`,
      "data.map",
    );
    const sizes = Array.from(map.matchAll(/(\d+) K\d\n(\d+)/g), ([, from, to]) => +to - +from);
    expect(Math.max(...sizes)).toBeWithin(400 * 128, 400 * 256);
  });
});

test.concurrent.skipIf(!hasTier)("without a profile, a lazy module is apart from what each start needs", async () => {
  // Each is long enough for a part of its own.
  const numbers = [0, 1, 2, 3];
  using cwd = tempDir("bun-static-pages", {
    ...Object.fromEntries(
      numbers.map(n => [
        `lazy${n}.cjs`,
        `console.log("lazy", "${Buffer.alloc(200_000, `${n}`)}".indexOf(process.argv[2]));`,
      ]),
    ),
    "main.cjs": `const all = [${numbers.map(n => `() => require("./lazy${n}.cjs")`)}];
for (const load of all.slice(0, process.argv.length)) load();`,
  });
  const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", "-o", "main", "--without", "inference"];
  expect(await run(cwd, ...command, "--keep", "kept")).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, "./main", "bcd")).toEqual({ ...(await run(cwd, bunExe(), "main.cjs", "bcd")), exitCode: 0 });
  const [map, source] = await Promise.all(
    ["perf.map", "program.js"].map(name => Bun.file(join(cwd, "kept", name)).text()),
  );

  const texts = Array.from(map.matchAll(/@(\d+)$/gm), ([, from]) => source.substr(+from, 100));
  const bodies = texts.flatMap((text, n) => (/^function\(\)[^]*"lazy"/.test(text) ? n : []));
  expect(bodies.map(n => n - bodies[0])).toEqual(numbers);
});
