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
      "computed.cjs": `exports.default = ${keyed("Map").replace("WeakMap", 'globalThis[["Weak", "Map"].join("")]')};`,
      "refs.txt": `/* bun:jsc */ const refs = [];
        return Base => [(o = new Base()) => (refs.length < 5000 && (o.id = refs.push(new WeakRef(o)) - 1), o), o => refs[o.id].deref() === o];`,
      "brand.mjs": `export default Base => {
        class Derived extends Base { #brand; static has = o => #brand in o; }
        return [() => new Derived(), Derived.has];
      };`,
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

test.concurrent.skipIf(!hasTier).each(["moved", "embedded", "compiled"] as const)(
  "the private fields of %s code stay",
  async kind => {
    const derive =
      "function derive(Base) { return class extends Base { #x = 1; static has = o => #x in o && o.#x; }; }";
    const loads = {
      moved: derive,
      embedded: `import path from "./derive.mjs" with { type: "file" };
        const { derive } = await import(process.argv[9] ?? path);`,
      compiled: `import Module from "node:module";
        const made = new Module("/derive.js");
        made._compile("exports.derive = ${derive}", "/derive.js");
        const { derive } = made.exports;`,
    };
    using cwd = tempDir("bun-static-release", {
      "derive.mjs": `export ${derive}`,
      "rules.sig": "aot derive",
      "main.mjs": `${loads[kind]}
        const Derived = process.argv.length && derive(class {});
        const kept = Array.from({ length: 5000 }, () => new Derived());
        await new Promise(resolve => setImmediate(resolve));
        Bun.gc(true);
        console.log(kept.filter(o => Derived.has(o)).length);`,
    });
    await build(cwd, "main.mjs", kind === "moved" ? "--signatures=rules.sig" : "--allow-code-from-disk");
    expect(await run(cwd, "./main")).toBe("5000\n");
  },
  600_000,
);

describe.concurrent.skipIf(!hasTier).each([PARTS, OPEN, `${PARTS} --check`])("code with weak keys, %s", flags => {
  const LOAD = `import { createRequire } from "node:module";
    const path = process.cwd() + "/plugin.cjs";
    const plugin = createRequire(path)(path);
    const turn = () => new Promise(resolve => setImmediate(resolve));`;

  test("keeps what it ties to each kind of object", async () => {
    using cwd = tempDir("bun-static-release", {
      "plugin.cjs": `class Same { constructor(o) { return o; } }
        class Field extends Same { #x = 1; static has = o => #x in o; }
        class Method extends Same { #x() {} static has = o => #x in o; }
        const finalized = new Set();
        const registry = new FinalizationRegistry(held => finalized.add(held));
        exports.ties = {
          map: [o => new (class extends WeakMap {})([[o, 1]]), (o, map) => map.has(o)],
          set: [o => new WeakSet([o]), (o, set) => set.has(o)],
          part: [o => new WeakSet([o.buffer ?? o.searchParams ?? o]), (o, set) => set.has(o.buffer ?? o.searchParams ?? o)],
          ref: [o => new WeakRef(o), (o, ref) => ref.deref() === o],
          target: [(o, held = Symbol()) => (registry.register(o, held), held), (o, held) => !finalized.has(held)],
          token: [o => registry.register(finalized, 1, o), o => registry.unregister(o)],
          field: [o => void new Field(o), Field.has],
          method: [o => void new Method(o), Method.has],
        };
        exports.read = o => o.n;
        exports.tables = count => Array.from({ length: count }, () => new WeakMap());`,
      "main.mjs": `${LOAD}
        const kinds = () => [{}, [], () => {}, class {}, new Error(), new Map(), new Date(), new Uint8Array(1), Promise.resolve(),
          /a/, new URL("a:b"), new URLSearchParams()];
        const tied = Object.entries(plugin.ties).flatMap(([name, [tie, has]]) =>
          kinds().map((o, n) => ({ name: name + n, o, has, holder: tie(o) })),
        );
        const tables = plugin.tables(+process.argv[2]);
        for (let round = 0; round < 3; round++) {
          await turn();
          for (let n = 0; n < 1e4; n++) plugin.read({ n });
          Bun.gc(true);
        }
        await turn();
        console.log(tied.length, tables.length, tied.filter(({ o, has, holder }) => !has(o, holder)).map(x => x.name));`,
    });
    await build(cwd, "main.mjs", ...flags.split(" "), "--allow-code-from-disk");
    for (const count of ["0", "20000"]) expect(await run(cwd, "./main", count)).toBe(`96 ${count} []\n`);
  }, 600_000);

  test("keeps the query of a URL, and its private fields", async () => {
    using cwd = tempDir("bun-static-release", {
      "plugin.cjs": `class Same { constructor(o) { return o; } }
        class Field extends Same { #x = 1; static has = o => #x in o; }
        exports.tie = url => void new Field(url.searchParams);
        exports.has = url => Field.has(url.searchParams);
        let query;
        exports.take = url => void (query = url.searchParams);
        exports.add = url => (query.set("d", 1), [url.href, query === url.searchParams, Reflect.ownKeys(query).length].join());
        exports.read = o => o.n;`,
      "main.mjs": `${LOAD}
        const [url, other] = [new URL("a:b?c"), new URL("a:b")];
        plugin.tie(url);
        plugin.take(other);
        for (let round = 0; round < 3; round++) {
          await turn();
          for (let n = 0; n < 1e4; n++) plugin.read({ n });
          Bun.gc(true);
        }
        console.log(plugin.has(url), plugin.add(other));`,
    });
    await build(cwd, "main.mjs", ...flags.split(" "), "--allow-code-from-disk");
    expect(await run(cwd, "./main")).toBe("true a:b?d=1,true,0\n");
  }, 600_000);

  test("cancels a callback that is already due", async () => {
    using cwd = tempDir("bun-static-release", {
      "plugin.cjs": `const called = [], cache = new WeakMap();
        const registry = new FinalizationRegistry(held => called.push(held));
        exports.open = tokens => (tokens.forEach(token => registry.register({}, 1, token)), Bun.gc(true));
        exports.close = token => registry.unregister(token);
        exports.link = o => void (o.back = cache.get(o) ?? { o });
        exports.calls = () => called.length;`,
      "main.mjs": `${LOAD}
        let cancelled = 0;
        for (let round = 0; round < 3; round++) {
          const tokens = Array.from({ length: 100 }, (_, n) => ({ n }));
          plugin.open(tokens);
          for (let n = 0; n < 1e4; n++) plugin.link({ n });
          for (const token of tokens) cancelled += plugin.close(token);
          await turn();
        }
        console.log(cancelled, plugin.calls());`,
    });
    await build(cwd, "main.mjs", ...flags.split(" "), "--allow-code-from-disk");
    expect(await run(cwd, "./main")).toBe("300 0\n");
  }, 600_000);

  test.skipIf(isASAN || flags.includes("check"))(
    "keeps neither the wrappers of other objects nor large keys",
    async () => {
      using cwd = tempDir("bun-static-release", {
        "plugin.cjs": `const known = new WeakSet();
          exports.read = o => o.n;
          exports.add = o => void known.add(o);`,
        "main.mjs": `${STATUS}
          ${LOAD}
          const kind = process.argv[2];
          const kept = Array.from({ length: kind === "live" ? 3e5 : 0 }, (_, n) => ({ n }));
          if (kind === "many") for (let n = 0; n < 5e4; n++) plugin.add({ n });
          for (const make of kind === "live" ? [() => /a/, () => new Error(), () => new URL("a:b")] : [])
            for (let n = 0; n < 3e4; n++) plugin.read(make());
          const before = megabytes("VmHWM");
          for (const o of kept) plugin.read(o);
          const pass = kind === "none" ? plugin.read : plugin.add;
          for (let n = 0; kind !== "live" && n < 50; n++) pass({ bytes: new Uint8Array(2e7).fill(1) });
          console.log(megabytes("VmHWM") - before, kept.length);`,
      });
      await build(cwd, "main.mjs", flags, "--allow-code-from-disk");
      expect(parseInt(await run(cwd, "./main", "live"))).toBeLessThan(50);
      for (const kind of ["none", "few", "many"]) expect(parseInt(await run(cwd, "./main", kind))).toBeLessThan(300);
    },
    600_000,
  );
});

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

test.concurrent.skipIf(!hasTier || isASAN).each([PARTS, OPEN])(
  "transfer(0) gives back the memory of a buffer whose views stay, %s",
  async flag => {
    const step =
      "const view = new Uint8Array(4 << 20).fill(1); kept.push(view, view.subarray(n)); view.buffer.transfer(0);";
    expect(await growth(flag, "const kept = [];", step, 100, "kept.length")).toBeLessThan(200);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each([PARTS, OPEN])(
  "transfer(0) leaves the pages to the next buffer if its views soon die, but not after Bun.gc(true), %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {
      "main.mjs": `${STATUS}
        const latest = [];
        for (let n = 0; n < 200; n++) (latest[n % 4] = new Uint8Array(8 << 20).fill(1)).buffer.transfer(0);
        const [faults, before] = [process.resourceUsage().minorPageFault, megabytes("RssAnon")];
        Bun.gc(true);
        console.log(faults < 100_000, before - megabytes("RssAnon") > 24, latest.length);
        if (process.argv[9]) console.log(new WeakRef({}).deref());`,
    });
    await build(cwd, "main.mjs", flag);
    expect(await run(cwd, "./main")).toBe("true true 4\n");
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each([PARTS, OPEN])(
  "transfer(0) also leaves the pages to the next buffer if its views die after seconds, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {
      "main.mjs": `const latest = [];
        let faults;
        for (let round = 0; round < 4; round++) {
          faults = process.resourceUsage().minorPageFault;
          for (let n = 0; n < 500; n++) {
            (latest[n] = new Uint8Array(1 << 18).fill(1)).buffer.transfer(0);
            // A program that waits in the event loop is idle, and gives them all back.
            Bun.sleepSync(8);
          }
        }
        console.log(process.resourceUsage().minorPageFault - faults, latest.length);`,
    });
    await build(cwd, "main.mjs", flag);
    // A round fills 32,000 pages.
    expect(parseInt(await run(cwd, "./main"))).toBeLessThan(10_000);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([
  [PARTS, []],
  [OPEN, []],
  [`${PARTS} --check`, []],
  // Only buffers outside the heap share their first and last pages.
  [PARTS, ["BUN_STATIC_ACT_LARGE=1"]],
] as [string, string[]][])(
  "transfer(0) gives back no memory that is in use, %s %j",
  async (flags, variables) => {
    using cwd = tempDir("bun-static-release", {});
    const [cli, entry] = ["../cli.ts", "detached/spent.mjs"].map(path => join(import.meta.dir, path));
    await run(cwd, "env", ...variables, bunExe(), cli, entry, "-o", "main", ...flags.split(" "));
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

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN])(
  "the engine only detaches a buffer that no call of node:fs has, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {});
    const entry = join(import.meta.dir, "detached/engine.mjs");
    await build(cwd, entry, flag);
    expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), entry));
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN])(
  "a buffer stays attached while it is being compressed, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {});
    const entry = join(import.meta.dir, "detached/codecs.mjs");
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

test.concurrent.skipIf(!hasTier).each([PARTS, OPEN])(
  "a collection in beforeExit lets the program end, %s",
  async flag => {
    using cwd = tempDir("bun-static-release", {
      "main.mjs": `let [count, called] = [0, 0];
        globalThis.registry = new FinalizationRegistry(() => called++);
        registry.register(registry, 1);
        for (let n = 0; n < 100 * process.argv.length; n++) registry.register({ n }, 1);
        process.on("beforeExit", () => (++count < 100 ? Bun.gc(true) : process.exit()));
        process.on("exit", () => console.log(count < 10, called > 0));`,
    });
    await build(cwd, "main.mjs", flag);
    expect(await run(cwd, "./main")).toBe("true true\n");
  },
  600_000,
);
