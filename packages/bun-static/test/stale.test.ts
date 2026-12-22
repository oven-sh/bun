import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { readUnlinked } from "../src/stale";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

/** For each call, the number of words of the frame that are needed, without the saved registers. */
function liveWords(...lines: string[]) {
  const stdin = Buffer.from(`Block 0\n${lines.join("\n")}\n\n`);
  const { stdout } = Bun.spawnSync([bunExe(), "--static-tier", "--assemble", "--unlinked", "--live-words"], {
    env: bunEnv,
    stdin,
  });
  const [{ live, saves }] = readUnlinked(stdout);
  const isSave = (word: number) => saves.some((distance, n) => n & 1 && distance === 8 * ((word >> 1) + 1));
  const words = [...Array(live[0] >> 2).keys()].filter(word => !isSave(word));
  return [...live].filter((_, n) => n && n % 2 === 0).map(bits => words.filter(word => (bits >> word) & 1).length);
}

async function runIn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}

describe.concurrent.skipIf(!hasTier)("stale words", () => {
  test("a list is needed from its first store to its last call, and any other slot always", () => {
    const around = (slot: string, ...more: string[]) =>
      liveWords(
        ...["Parameters", slot, "Const i 4096", ...more, "Call v 1"],
        ...["Store 3 2 0 0", "Call v 1", "Store 3 2 8 0", "Call v 1 2", "Call v 1 2", "Call v 1", "Oops"],
      );
    expect(around("Slot 16 1")).toEqual([0, 4, 4, 4, 0]);
    expect(around("Slot 16")).toEqual([4, 4, 4, 4, 4]);
    // Its address may be in a global variable, but nowhere else.
    expect(around("Slot 16 1", "Store 2 3 0 0")).toEqual([0, 4, 4, 4, 0]);
    expect(around("Slot 16 1", "Load i 3 0 0", "Store 2 4 0 0")).toEqual([4, 4, 4, 4, 4]);
    expect(around("Slot 16 1", "Store 3 2 8 0")).toEqual([4, 4, 4, 4, 4]);
  });

  test("are not needed to keep new.target", async () => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale", "targets.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference", "--check");
    for (const seed of [1, 2, 3])
      expect(await run("env", `BUN_STATIC_STRESS=${seed}`, "./main", "100")).toEqual(["done", ""]);
  }, 600_000);

  test.each([
    ["counter.mjs", "--without=parts"],
    ["deep.mjs", "--without=inference"],
  ])(
    "and numbers are no roots for the inspector, %s",
    async (name, flag) => {
      using cwd = tempDir("bun-static-stale", {});
      const { RUNTIME } = await import("../src/runtime");
      const run = (seed: number, ...cmd: string[]) =>
        runIn(String(cwd), "env", "BUN_STATIC_LAYOUT=0", "BUN_STATIC_INSPECT=" + seed, ...cmd);
      const source = join(import.meta.dir, "stale", name);
      await run(1, bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", flag);
      for (const seed of [1, 3, 4, 15, 21, 27])
        expect(await run(seed, "./main", String(RUNTIME.HEAP))).toEqual(["done", ""]);
    },
    600_000,
  );

  test("are not left by deep tail calls", async () => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, "env", "BUN_STATIC_INSPECT=1", ...cmd);
    const source = join(import.meta.dir, "stale", "tails.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=closed");
    expect(await run("./main", "2000000")).toEqual(["4321", ""]);
  }, 600_000);

  test
    .skipIf(isASAN)
    .each([
      ["list.mjs --without=inference"],
      ["versions.mjs --without=inference"],
      ["versions.mjs --without=closed"],
      ["classes.mjs --without=inference"],
      ["classes.mjs --without=closed"],
    ])(
    "do not keep what has left a queue: %s",
    async command => {
      using cwd = tempDir("bun-static-stale", {});
      const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
      const [name, ...flags] = command.split(" ");
      const source = join(import.meta.dir, "stale", name);
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", ...flags);
      // About one run in a hundred keeps a node all the same.
      const runs = await Promise.all([1, 2, 3].map(() => run("./main", "2000000")));
      const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[0];
      expect(result).toBe((await run(bunExe(), source, "2000000"))[0]);
      expect(+peak).toBeLessThan(80);
    },
    600_000,
  );

  test.skipIf(isASAN).each([
    ["do not show through what a frame has not written", "holes.mjs"],
    ["are not left by the earlier steps of an iterator", "steps.mjs"],
  ])(
    "%s",
    async (_, file) => {
      using cwd = tempDir("bun-static-stale", {});
      const run = async (...cmd: string[]) => (await runIn(`${cwd}`, ...cmd))[0];
      const source = join(import.meta.dir, "stale", file);
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference");
      const leaking = [];
      for (const name of (await run("./main")).split(",")) {
        const peaks = await Promise.all([1, 2, 3].map(() => run("./main", name)));
        if (!peaks.some(peak => +peak < 80)) leaking.push(name);
      }
      expect(leaking).toEqual([]);
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "keep nothing in a heap of a few megabytes",
    async () => {
      using cwd = tempDir("bun-static-stale", {});
      const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
      const source = join(import.meta.dir, "stale/small.mjs");
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference");
      // In any one run, a number may look like the address.
      expect(await Promise.all([1, 2, 3].map(() => run("./main")))).toContainEqual(["undefined true", ""]);
    },
    600_000,
  );

  test("are not those of a list or a closure that a callee still reads", async () => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/lent.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference", "--check");
    expect(await run("./main")).toEqual(await run(bunExe(), source));
  }, 600_000);
});

describe.concurrent.skipIf(!hasTier).each([
  ["closed", []],
  ["open", ["--without=closed"]],
  ["open", ["--without=closed,layouts,parts"]],
])("the objects of the build: %s %j", (kind, flags) => {
  const source = join(import.meta.dir, "stale/build.mjs");
  const QUEUES = ["single", "filled", "several", "map", "table", "empty", "pair", "parent", "ring", "state"];
  async function build(cwd: string, ...more: string[]) {
    const lines = await runIn(
      cwd,
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
      source,
      "-o",
      "main",
      ...flags,
      ...more,
    );
    expect(lines.join()).not.toContain("compiled in parts");
    expect(lines.join().includes("some objects are dynamic") ? "open" : "closed").toBe(kind);
  }

  test.skipIf(isASAN)(
    "keep nothing once they are dead",
    async () => {
      using cwd = tempDir("bun-static-stale", {});
      await build(`${cwd}`);
      for (const name of QUEUES) {
        // A stale word keeps a node in a few runs of a hundred.
        const runs = await Promise.all([1, 2, 3].map(() => runIn(`${cwd}`, "./main", name, "3000000")));
        const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[0];
        expect(result, name).toBe((await runIn(`${cwd}`, bunExe(), source, name, "3000000"))[0]);
        expect(+peak, name).toBeLessThan(100);
      }
    },
    600_000,
  );

  test("stay as long as they are in use", async () => {
    using cwd = tempDir("bun-static-stale", {});
    await build(`${cwd}`, "--check");
    for (const name of QUEUES) {
      const [result] = await runIn(`${cwd}`, "./main", name, "10000");
      expect(result, name).toBe((await runIn(`${cwd}`, bunExe(), source, name, "10000"))[0]);
    }
  }, 600_000);
});

test.skipIf(!hasTier)(
  "a field or a variable that only the build uses keeps the target of a weak reference",
  async () => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/owners.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main");
    expect(await run("./main")).toEqual(await run(bunExe(), source));
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each(["--without=parts", "--without=closed,parts", "--without=inference", "--sealed"])(
  "ptr() of bun:ffi keeps its buffer until the caller returns, %s",
  async flag => {
    // These end up in several procedures.
    const others = Array.from(
      { length: 2000 },
      (_, n) => `if (process.argv[9] === "${n}") console.log("${"x".repeat(99)}");`,
    );
    const source = await Bun.file(join(import.meta.dir, "stale/addresses.mjs")).text();
    using cwd = tempDir("bun-static-stale", {
      "main.mjs": flag.endsWith("parts") ? source : source.replace("// Other statements", others.join("\n")),
    });
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", flag);
    const lines = (await run("./main")).filter(Boolean);
    expect(lines.filter(line => !line.endsWith(" true"))).toEqual([]);
    expect(lines).toHaveLength(12);
  },
  600_000,
);

describe.concurrent.skipIf(!hasTier).each(["parts", "closed,parts", "inference"])("ptr() without %s", without => {
  async function outputOf(source: string) {
    using cwd = tempDir("bun-static-stale", {
      "main.mjs": `import { ptr, read } from "bun:ffi";
        const make = (size, byte = 1) => new Uint8Array(size + process.argv.length).fill(byte);
        ${source}`,
    });
    await runIn(`${cwd}`, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without);
    return (await runIn(`${cwd}`, "./main"))[0];
  }

  test("keeps the latest small buffers of a loop", async () => {
    const source = `const same = [make(1000), make(4e6), make(4e6)];
      function pack(makeOne, byte) {
        const addresses = [];
        for (let n = 0; n < 1000; n++) addresses.push(ptr(makeOne(100, byte)));
        return addresses;
      }
      let lost = 0;
      for (const makeOne of [make, (size, byte) => Bun.allocUnsafe(size).fill(byte)])
        for (let round = 0; round < 20; round++) {
          const addresses = pack(makeOne, 1);
          for (let n = 0; n < 3000; n++) for (const bytes of same) ptr(bytes);
          Bun.gc(true);
          pack(makeOne, 2);
          for (const address of addresses) lost += read.u8(address, 63) !== 1;
        }
      const before = process.memoryUsage.rss();
      for (let n = 0; n < 1e4; n++) ptr(make(5e4));
      console.log(lost, ${isASAN} || process.memoryUsage.rss() - before < 1e8);`;
    expect(await outputOf(source)).toBe("0 true");
  }, 600_000);

  test("a new CString is a string", async () => {
    const source = `import { CString } from "bun:ffi";
      const text = new CString(ptr(make(2, 97)), 0, 2);
      console.log(typeof text, text === "aa", new Set(["aa"]).has(text), new CString(0) || "empty", [...text].join());`;
    expect(await outputOf(source)).toBe("string true true empty a,a");
  }, 600_000);

  const REUSE = `async function reuse() {
    for (let round = 0; round < 4; round++) {
      await new Promise(resolve => setImmediate(resolve));
      Bun.gc(true);
      for (let n = 0; n < 200; n++) ptr(make(1e5, 7));
    }
  }`;

  test("a module keeps the buffers that it does not read again", async () => {
    const source = `${REUSE}
      export const bytes = make(1e5), owner = { bytes: make(1e5) };
      export let last = make(1);
      last = make(1e5);
      const addresses = [...[bytes, owner.bytes].map(x => ptr(x)), ptr(last)];
      reuse().then(() => console.log(addresses.map(address => read.u8(address, 63)).join()));`;
    expect(await outputOf(source)).toBe("1,1,1");
  }, 600_000);

  test.each(["", "new WeakRef(process.argv);"])(
    "a caller keeps its parameters while it waits %s",
    async other => {
      const source = `${REUSE}
      async function write(bytes, { header }, ...rest) {
        const addresses = [ptr(bytes), ptr(header), ...rest.map(x => ptr(x))];
        await reuse();
        return addresses.map(address => read.u8(address, 63));
      }
      class Request {
        body = make(1e5);
        async send() {
          const address = Bun.FFI.ptr(this.body);
          await reuse();
          return read.u8(address, 63);
        }
      }
      ${other}
      console.log([await write(make(1e5), { header: make(1e5) }, make(1e5)), await new Request().send()].join());`;
      expect(await outputOf(source)).toBe("1,1,1,1");
    },
    600_000,
  );
});

test.concurrent.skipIf(!hasTier)(
  "the name of bun:ffi alone keeps no object on the heap",
  async () => {
    async function classesWith(name: string) {
      using cwd = tempDir("bun-static-stale", {
        "main.mjs": `const bytes = new Uint8Array(process.argv.length);
          const places = process.argv.map((_, at) => ({ bytes, at }));
          for (const place of places) console.log("${name}", place.bytes[place.at]);`,
      });
      const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main"];
      await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
      return (await Promise.all([proc.stdout.text(), proc.stderr.text()])).join("").match(/classes: .*/)![0];
    }
    expect(await classesWith("bun:ffi")).toBe(await classesWith("other"));
  },
  600_000,
);

describe.concurrent.skipIf(!hasTier)("a field that only the build uses keeps what native code has", () => {
  const cc = Bun.which("cc") ?? Bun.which("clang");
  async function compare(cwd: string, load: string, lend: string, show: string, isIntact: string) {
    await Bun.write(
      join(cwd, "main.js"),
      `class Pool {
        all = Array.from({ length: 16 }, () => ({ bytes: null }));
        free = [...this.all];
      }
      const pool = new Pool();
      function lend(size) {
        return pool.free.map((owner, id) => {
          pool.free[id] = null;
          return ${lend}((owner.bytes = new Uint8Array(size).fill(id)));
        });
      }
      ${load};
      const loans = lend(2048 * process.argv.length);
      const items = [];
      for (let round = 0; round < 6; round++) {
        await new Promise(resolve => setImmediate(resolve));
        for (let id = 0; id < 100_000; id++) items.push({ name: "n" + id });
        for (let id = 0; id < 1000; id++) ${show}(new Uint8Array(4096).fill(255));
        Bun.gc(true);
      }
      console.log(loans.every((loan, id) => ${isIntact}), pool.free.length, items[5].name);`,
    );
    await runIn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", "--without=closed,parts");
    for (const cmd of [[bunExe(), "main.js"], ["./main"]]) expect(await runIn(cwd, ...cmd)).toEqual(["true 16 n5", ""]);
  }

  test.each(['import { ptr, read } from "bun:ffi"', "const { ptr, read } = Bun.FFI"])(
    "%s",
    async load => {
      using cwd = tempDir("bun-static-stale", {});
      await compare(`${cwd}`, load, "ptr", "ptr", "read.u8(loan, 100) === id");
    },
    600_000,
  );

  test
    .skipIf(!cc)
    .each([
      'const addon = require("./addon.node")',
      'const addon = {}; process.dlopen({ exports: addon }, ["./addon", "node"].join("."))',
      'const addon = require("./" + (process.argv[9] ?? "addon") + ".node")',
    ])(
    "%s",
    async load => {
      using cwd = tempDir("bun-static-stale", {});
      const [headers, source] = ["../../../src/runtime/napi", "addons/addon.c"].map(path =>
        join(import.meta.dir, path),
      );
      await runIn(`${cwd}`, cc!, "-shared", "-fPIC", `-I${headers}`, source, "-o", "addon.node");
      await compare(`${cwd}`, load, "addon.wrap", "addon.isWrapped", "!addon.finalized()");
    },
    600_000,
  );
});

test.skipIf(!hasTier || isASAN)(
  "a loop at the top level leaves nothing in a register that the runtime saves",
  async () => {
    const loops = [
      "for (let n = 0; n < 800; n++) list.push(BYTES);",
      "for (let n = 0; n < 800; n++) list[n] = BYTES;",
      "for (let n = 0; n < 800; n++) list = { next: list, bytes: BYTES };",
      "for (let n = 0; n < 40; n++) for (let k = 0; k < 20; k++) list.push(BYTES);",
      "for (;;) if (list.push(BYTES) >= 800) break;",
      "do list.push(BYTES); while (list.length < 800);",
      "while (list.length < 800) list.push(BYTES);",
    ];
    const steps = loops.map(
      loop => `list = [];
        ${loop.replace("BYTES", "new Uint8Array(128 * 1024).fill(1)")}
        held = rss();
        list = null;
        Bun.gc(true);
        if (held - rss() > 50e6) console.log(${JSON.stringify(loop)});`,
    );
    const source = ["const rss = () => process.memoryUsage.rss();", "let list, held;", ...steps].join("\n");
    using cwd = tempDir("bun-static-stale", { "main.mjs": source });
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without=inference");
    expect(await run("./main")).toEqual([...loops, ""]);
  },
  600_000,
);

test.skipIf(!hasTier)("a compiler that cannot read the live words is refused", () => {
  const { stderr, exitCode } = Bun.spawnSync([bunExe(), "--static-tier", "--assemble", "--unlinked"], { env: bunEnv });
  expect(`${stderr}`).toContain("older than this Bun");
  expect(exitCode).toBe(1);
});
