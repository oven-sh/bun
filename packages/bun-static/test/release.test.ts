// Memory that the program can no longer reach is given back.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, entry: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags);
const [PARTS, OPEN] = ["--without=inference", "--without=closed,parts"];
const STATUS = `import { readFileSync } from "node:fs";
const megabytes = name => parseInt(readFileSync("/proc/self/status", "utf8").split(name + ":")[1]) >> 10;`;
/** By how many megabytes the peak grows from the first step to the last. */
async function growth(flag: string, start: string, step: string, count: number, end = "") {
  using cwd = tempDir("bun-static-release", {
    "main.mjs": `${STATUS}
      ${start}
      let before = megabytes("VmHWM");
      for (let n = 0; n < ${count}; n++) {
        ${step}
        if (!n) before = megabytes("VmHWM");
      }
      console.log(megabytes("VmHWM") - before, ${end});`,
  });
  await build(cwd, "main.mjs", flag);
  return parseInt(await run(cwd, "./main"));
}
/** How many of 125 megabytes in a list Bun.gc(true) gives back. */
async function released(flag: string, drop: string) {
  using cwd = tempDir("bun-static-release", {
    "main.mjs": `${STATUS}
      const list = [];
      function fill() {
        for (let n = 0; n < 500 * process.argv.length; n++) list.push(new Uint8Array(1 << 17).fill(1));
        return list[5][0];
      }
      const before = fill() * megabytes("RssAnon");
      ${drop}
      Bun.gc(true);
      console.log(before - megabytes("RssAnon"), list.length);
      if (process.argv[9]) console.log(new WeakRef({}).deref());`,
  });
  await build(cwd, "main.mjs", flag);
  return parseInt(await run(cwd, "./main"));
}

describe.concurrent.skipIf(!hasTier || isASAN)("memory is released", () => {
  test.each([PARTS, OPEN])(
    "though a detached buffer stays, %s",
    async flag => {
      const step = `const { buffer } = new Uint8Array(5e5).fill(1);
        kept.push(buffer);
        n % 2 ? buffer.transfer() : buffer.transfer(8);`;
      expect(await growth(flag, "const kept = [];", step, 1000, "kept[5].detached")).toBeLessThan(120);
    },
    600_000,
  );

  test.each([PARTS, OPEN])(
    "though light cycles hold much of the engine's heap, %s",
    async flag => {
      const start = `const make = new Function(process.argv[9] ?? "owner", "/* bun:jsc */ return { owner, list: new Array(1e5).fill(1) }");`;
      expect(await growth(flag, start, "const owner = { n }; owner.made = make(owner);", 800)).toBeLessThan(250);
    },
    600_000,
  );

  test("by Bun.gc(true), in an open program that has yet to make a WeakRef", async () => {
    expect(await released(OPEN, "list.length = 0;")).toBeGreaterThan(60);
  }, 600_000);

  // Native code may still have the address of a view, and it only holds that view.
  test.each([PARTS, OPEN])(
    "but not while a view of it stays, %s",
    async flag => {
      const drop = "list.forEach((view, n) => void (n % 4 ? view.buffer.transfer() : view.buffer.transfer(8)));";
      expect(await released(flag, drop)).toBeLessThan(20);
    },
    600_000,
  );

  test("by wide records that share their keys", async () => {
    const start = `const keys = Array.from({ length: 38 * process.argv.length }, (_, n) => "column" + n), rows = [];`;
    const step = "rows.push(Object.fromEntries(keys.map(key => [key, n])));";
    // About 70. With a shape each, they would take 280.
    expect(await growth(PARTS, start, step, 1e5, "rows[5].length")).toBeLessThan(150);
  }, 600_000);
});

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN])(
  "a few weak keys of the engine stay during a turn in which its heap grows, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {
      "main.mjs": `const text = "/* bun:jsc */ const map = new globalThis['Weak' + 'Map']; return key => map.has(key) || !map.set(key, new Array(1e5).fill(1))";
        const isKnown = new Function(process.argv[9] ?? "", text)();
        const keys = Array.from({ length: 200 }, (_, n) => ({ n }));
        console.log([0, 1].map(() => keys.filter(key => isKnown(key)).length).join());`,
    });
    await build(cwd, "main.mjs", flag);
    expect(await run(cwd, "./main")).toBe("0,200\n");
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN])(
  "what the engine's code ties to a static object stays as long as that does, %s",
  async flag => {
    const keyed = (kind: string) => `Base => {
      const known = new Weak${kind}();
      return [(o = new Base()) => ((known.set ?? known.add).call(known, o, [o]), o), o => known.has(o)];
    }`;
    const plugins = {
      "map.cjs": `exports.default = ${keyed("Map")};`,
      "set.mjs": `export default ${keyed("Set")};`,
      "text.txt": `/* bun:jsc */ return ${keyed("Map")};`,
      "fields.mjs": `export default Base => {
        class Derived extends Base { #value = 1; static has = o => #value in o && o.#value; }
        return [() => new Derived(), Derived.has];
      };`,
    };
    using cwd = tempDir("bun-static-release", {
      ...plugins,
      "main.mjs": `${STATUS}
        import { createRequire } from "node:module";
        const path = process.argv[2];
        const plugin = path.endsWith("txt")
          ? new Function(readFileSync(path, "utf8"))()
          : (path.endsWith("cjs") ? createRequire(path)(path) : await import(path)).default;
        const [make, isKnown] = plugin(class {});
        const kept = Array.from({ length: 5000 }, () => make());
        await new Promise(resolve => setImmediate(resolve));
        const before = megabytes("VmHWM");
        for (let n = 0; n < 3e4; n++) make().bytes = new Uint8Array(3e4).fill(1);
        Bun.gc(true);
        console.log(kept.filter(o => isKnown(o)).length, ${isASAN} || megabytes("VmHWM") - before < 300);`,
    });
    await build(cwd, "main.mjs", flag, "--allow-code-from-disk");
    for (const name in plugins)
      expect(name + (await run(cwd, "./main", join(`${cwd}`, name)))).toBe(name + "5000 true\n");
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN, `${PARTS} --check`])(
  "a detached buffer's memory stays while it is in use, %s",
  async flags => {
    using cwd = tempDir("bun-static-release", {});
    const entry = join(import.meta.dir, "detached/in-use.mjs");
    await build(cwd, entry, ...flags.split(" "));
    expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), entry));
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN, "--sealed"])(
  "a buffer stays attached until its calls of node:fs have ended, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {});
    const entry = join(import.meta.dir, "detached/files.mjs");
    await build(cwd, entry, flag);
    expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), entry));
  },
  600_000,
);

// The inspector also collects while a view is only held by the stack, and an object is unfinished.
test.concurrent.skipIf(!hasTier || isASAN).each([OPEN, "--sealed"])(
  "every kind of collection keeps the memory of a detached view, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {});
    const [cli, entry] = ["../cli.ts", "detached/in-use.mjs"].map(path => join(import.meta.dir, path));
    await run(cwd, "env", "BUN_STATIC_INSPECT=1", bunExe(), cli, entry, "-o", "main", flag);
    const expected = await run(cwd, bunExe(), entry);
    for (const seed of [1, 2, 3, 4, 5])
      expect(await run(cwd, "env", `BUN_STATIC_INSPECT=${seed}`, "./main")).toBe(expected);
  },
  600_000,
);
