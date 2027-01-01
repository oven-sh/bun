// A review only reads all of the build's heap if dead objects there may keep much. See static_tier/appraisal.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

/** What the build makes, and how a run has that keep its rows. */
const HOLDERS = {
  property: ["{ rows: null }", "it.rows = rows"],
  newProperties: ["{}", "for (let n = 0; n < 40; n++) it['p' + n] = rows"],
  element: ["Array(500).fill(null)", "it[400] = rows"],
  longArray: ["Array(9000).fill(null)", "it[8000] = rows"],
  grownArray: ["[1]", "it.push(...rows.slice(0, 99), rows)"],
  map: ["new Map([[1, 2]])", "it.set(1, rows)"],
  closure: ["[{ rows: null }].map(box => () => box)[0]", "it().rows = rows"],
  list: ["{ next: null }", "it.next = { rows }; for (let n = 0; n < 1000; n++) it.next = { next: it.next }"],
  prototype: ["{ rows: null }", "it.rows = rows; for (let n = 0; n < 999; n++) sum += Object.create(it).rows.length"],
  weakKey: ["{}", "(kept = new WeakMap()).set(it, rows)"],
  weakMap: ["new WeakMap()", "it.set((kept = {}), rows)"],
  ownWeakKey: ["{ key: null }", "(kept = new WeakMap()).set((it.key = {}), rows)"],
  ownWeakMap: ["{ map: null }", "(it.map = new WeakMap()).set((kept = {}), rows)"],
  chainOfKeys: ["{}", "const key = {}; (kept = new WeakMap()).set(key, rows).set(it, key)"],
  registeredTarget: ["{}", "(kept = new FinalizationRegistry(() => {})).register(it, rows)"],
};
const each = (text: (name: string, made: string, fill: string) => string) =>
  Object.entries(HOLDERS).map(([name, [made, fill]]) => text(name, made, fill));
// (module (memory 512) (func (export "f")))
const MODULE = [...Buffer.from("0061736d0100000001040160000003020100050401008004070501016600000a040102000b", "hex")];
const source = `import { readFileSync } from "node:fs";
  const table = Array.from({ length: 30000 }, (_, n) => ({ n, name: "the item number " + n, list: [n, n + 1] }));
  const holders = { ${each((name, made) => `${name}: ${made}`)} };
  const fillers = { ${each((name, _, fill) => `${name}(it, rows) { ${fill}; }`)} };
  const [name, how = "alive"] = process.argv.slice(2), history = [];
  const make = length => Array.from({ length }, (_, n) => ({ n, text: ("n" + n).padEnd(400, "x").toUpperCase() }));
  const makers = {
    alive: () => make(5000),
    dropped: () => make(5000),
    growing: () => [],
    replacing: () => [],
    instance: () => new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([${MODULE}]))),
    stowed: owner => Array.from({ length: 30000 }, (_, n) => ({ n, more: { owner, list: [n, n] } })),
  };
  let kept, ref, sum = table[name.length].n;
  function fill() {
    const rows = makers[how](holders[name]);
    fillers[name](holders[name], rows);
    ref = new WeakRef(rows);
  }
  function work() {
    globalThis.junk = Array.from({ length: 2000 }, (_, n) => ({ n, list: [n] }));
    for (const end = performance.now() + 6; performance.now() < end; );
  }
  async function turns(count, job, delay = 0) {
    while (count--) await new Promise(resolve => setTimeout(() => (job(), setTimeout(resolve)), delay));
  }
  const collect = () => turns(1, () => Bun.gc(true));
  async function main() {
    await turns(1, fill);
    if (how === "stowed") await turns(2000, work, 3);
    if (how !== "alive") holders[name] = null;
    // The attic takes no buffers.
    const grow = () => history.push(how === "stowed" ? make(2500).map(() => new Uint8Array(500).fill(1)) : make(2500));
    for (let n = 0; n < 20; n++) await turns(1, grow), await collect();
    if (how === "replacing") history.length = 0;
    if (how === "growing" || how === "replacing")
      for (let n = 0; n < 8; n++) await turns(1, () => ref.deref()?.push(make(2500))), await collect();
    if (how === "replacing") while (ref.deref() && process.cpuUsage().user < 20e6) await collect();
    const [, mapped] = /^5d800000-[^]*?^Rss: *(\\d+)/m.exec(readFileSync("/proc/self/smaps", "latin1")) ?? [];
    console.log(JSON.stringify({ isKept: !!ref.deref(), isRead: mapped > 3000, sum, kept }));
  }
  main();`;
/** Shows written pages as if they were in swap, or no page at all, like some sandboxes. */
const SHIM = `#include <stdlib.h>
  #include <sys/syscall.h>
  #include <unistd.h>
  ssize_t pread(int fd, void* to, size_t size, off_t at) {
    ssize_t got = syscall(SYS_pread64, fd, to, size, at);
    for (unsigned long* entry = to; size == 1024 && (char*)entry < (char*)to + got; entry++)
      if (*getenv("PAGES") == 'h') *entry = 0;
      else if (*entry >> 61 == 4) *entry = 1ul << 62;
    return got;
  }
  ssize_t pread64(int fd, void* to, size_t size, off_t at) { return pread(fd, to, size, at); }`;

describe.skipIf(!hasTier || isASAN)("a heap that grows", () => {
  let cwd: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(exitCode, stderr).toBe(0);
    return stdout;
  }
  const outcome = async (cmd: string[], env = {}) => JSON.parse(await run(cmd, env));
  const cli = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--sealed", "--without=inference"];
  const build = (name: string, ...flags: string[]) => run([...cli, "-o", name, "--profile", "profile", ...flags]);
  const hasPagemap = existsSync("/proc/self/pagemap");
  const hasCompiler = !!Bun.which("cc");
  const UNREAD = { isKept: true, isRead: false };
  const FREED = { isKept: false, isRead: true };
  beforeAll(async () => {
    cwd = tempDir("bun-static-appraisal", { "main.mjs": source, "shim.c": SHIM });
    await run([...cli, "-o", "main", "--record", "profile"]);
    await run(["./main", "property"]);
    await build("main");
    if (hasCompiler) await run(["cc", "-shared", "-fPIC", "shim.c", "-o", "shim.so"]);
  }, 300_000);
  afterAll(() => cwd[Symbol.dispose]());

  describe.concurrent.each(Object.keys(HOLDERS))("%s", name => {
    test.skipIf(!hasPagemap)("does not make the build resident if that is alive", async () => {
      expect(await outcome(["./main", name])).toMatchObject(UNREAD);
    });
    test("loses what only a dead object of the build has", async () => {
      expect(await outcome(["./main", name, "dropped"])).toMatchObject(FREED);
    });
    test.skipIf(!hasCompiler).each(["swapped", "hidden"])("loses it too if the pages are %s", async PAGES => {
      const env = { PAGES, LD_PRELOAD: `${cwd}/shim.so` };
      expect(await outcome(["./main", name, "dropped"], env)).toMatchObject(FREED);
    });
  });

  test.concurrent.each([
    ["what a dead object only comes to keep later", "growing"],
    ["that too if it takes the place of other data", "replacing"],
    ["the memory of a WebAssembly instance", "instance"],
  ])("loses %s", async (_, how) => expect(await outcome(["./main", "property", how])).toMatchObject(FREED), 300_000);

  test.concurrent(
    "loses a dead object that what it keeps in the attic leads back to",
    async () => {
      await build("attic", "--with=attic");
      expect(await outcome(["./attic", "property", "stowed"])).toMatchObject(FREED);
    },
    300_000,
  );

  test.concurrent(
    "always reads the build without appraisals",
    async () => {
      await build("without", "--without=appraisals");
      expect(await outcome(["./without", "property"])).toMatchObject({ isKept: true, isRead: true });
    },
    300_000,
  );
});
