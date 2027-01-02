import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "../../../test/harness";
import { findAddressings } from "../src/addresses";
import { readUnlinked, sizeOfRow } from "../src/stale";
import { ProgramText } from "../src/text";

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
  const size = sizeOfRow(live);
  const rows = [...live.keys()].filter(n => n % size === 1).map(n => live[n + 1] | live[n + size - 1]);
  return rows.map(bits => words.filter(word => (bits >> word) & 1).length);
}

async function runIn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}

describe.concurrent.skipIf(!hasTier)("stale words", () => {
  test("a list is needed from its first store to its last call, and any other slot from its first use", () => {
    const around = (slot: string, ...more: string[]) =>
      liveWords(
        ...["Parameters", slot, "Const i 4096", ...more, "Call v 1"],
        ...["Store 3 2 0 0", "Call v 1", "Store 3 2 8 0", "Call v 1 2", "Call v 1 2", "Call v 1", "Oops"],
      );
    expect(around("Slot 16 1")).toEqual([0, 2, 4, 4, 0]);
    expect(around("Slot 16")).toEqual([0, 4, 4, 4, 4]);
    // Its address may be in a global variable, but nowhere else.
    expect(around("Slot 16 1", "Store 2 3 0 0")).toEqual([0, 2, 4, 4, 0]);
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

  const VIEW = "first => () => first.id";
  test.skipIf(isASAN).each([
    ["parts", `let peek = (${VIEW})(queue.head);`, "[peek(), (peek = null)][0]"],
    ["inference", `let peek = (${VIEW})(queue.head);`, "[peek(), (peek = null)][0]"],
    [
      "closed,parts",
      `const viewOf = ${VIEW}, views = new Set([viewOf(queue.head)]);`,
      "[[...views][0](), views.clear()][0]",
    ],
    [
      "parts",
      "class View { at = queue.tail; read = () => this.at.id } const app = { view: new View() };",
      "[app.view.read(), (app.view = null)][0]",
    ],
  ])(
    "a dead closure does not keep the first node of a queue, without %s: %s",
    async (without, setup, once) => {
      using cwd = tempDir("bun-static-stale", {
        "queue.mjs": `class Node { next = null; constructor(id) { this.id = id; this.name = "n" + id; } }
          class Queue {
            head = new Node(7);
            tail = this.head;
            step(id) { this.tail = this.tail.next = new Node(id); return (this.head = this.head.next); }
          }
          export const queue = new Queue();
          ${setup}
          queue.step(8);
          export function once() { return ${once}; }`,
        "main.mjs": `import { readFileSync } from "node:fs";
          import { once, queue } from "./queue.mjs";
          setTimeout(async () => {
            let total = once();
            for (let id = 0; id < +process.argv[2]; id++)
              if (((total += queue.step(id).name.length), id % 5000 === 0)) await new Promise(done => setImmediate(done));
            console.log(total + "\\n" + (parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10));
          });`,
      });
      const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without);
      const runs = await Promise.all([1, 2, 3].map(() => run("./main", "5000000")));
      const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[0];
      expect(result).toBe("38888897");
      expect(+peak).toBeLessThan(100);
    },
    600_000,
  );

  const READER = `let peek = (${VIEW})(queue.head);`;
  const MIXIN = "const mix = Base => class extends Base { n = 3; }, Mixed = mix(Node), more = () => new Mixed(1).n;";
  test.each([
    [
      "a queue of closures",
      `function newQueue() { let tail = new Node(7); return () => (tail = tail.next = new Node(tail.id)).id; }
      let peek = newQueue(); ${MIXIN}`,
    ],
    ["a reader in front of a class", READER + MIXIN],
    ["a reader in front of a prototype", READER + "const o = { __proto__: new Node(3) }, more = () => o.id;"],
  ])(
    "a program stays closed with %s",
    async (_, setup) => {
      using cwd = tempDir("bun-static-stale", {
        "main.mjs": `class Node { next = null; constructor(id) { this.id = id; } }
          class Queue { head = new Node(7); tail = this.head; push(id) { this.tail = this.tail.next = new Node(id); } }
          const queue = new Queue();
          ${setup}
          (queue.push(process.argv.length), console.log(peek(), more()), (peek = null));`,
      });
      const report = await runIn(`${cwd}`, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main");
      expect(report[0]).toMatch(/^\d+ functions; classes/);
      expect((await runIn(`${cwd}`, "./main"))[0]).toBe("7 3");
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

  test.skipIf(isASAN)(
    "a number of the image keeps nothing in a small heap that holds much of the engine's",
    async () => {
      using cwd = tempDir("bun-static-stale", {});
      const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
      const source = join(import.meta.dir, "stale/elsewhere.mjs");
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=parts");
      // In any one run, another word may look like the address.
      expect(await Promise.all([1, 2, 3].map(() => run("./main")))).toContainEqual(["true 256", ""]);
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
  QUEUES.push("variable", "list", "set", "record", "secret");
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

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=closed,parts"])(
  "a cache that the build has made is freed once it is replaced, %s",
  async flag => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/reload.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", flag);
    const runs = await Promise.all([1, 2, 3].map(() => run("./main", "128")));
    const [total, peak] = runs.sort((a, b) => +a[1] - +b[1])[0];
    expect(total).toBe("306");
    expect(+peak).toBeLessThan(680);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "a prebuilt cache is freed once it is replaced",
  async () => {
    using cwd = tempDir("bun-static-stale", {
      "main.mjs": `const state = { list: [] };
        function fill(count) {
          for (let n = 0; n < count; n++) state.list.push(new Uint8Array(2 ** 20).fill(1));
        }
        fill(+process.argv[2]);
        for (let round = 0; round < 40; round++) {
          await new Promise(resolve => setImmediate(resolve));
          Bun.gc(true);
          if (round === 2) ((state.list = []), fill(1));
        }
        console.log(process.memoryUsage().heapUsed < 50e6, state.list[0][0]);`,
    });
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--sealed"];
    await run(...build, "--without=inference", "--record", "profile");
    await run("./main", "1");
    await run(...build, "--without=inference", "--profile", "profile");
    expect(await Promise.all([1, 2, 3].map(() => run("./main", "100")))).toContainEqual(["true 1", ""]);
  },
  600_000,
);

test.concurrent
  .skipIf(!hasTier)
  .each([
    "current.close.bind(current)",
    "Object.create({ current })",
    "[current].values()",
    "(function* (x) { yield x; })(current)",
  ])(
  "an unused %s keeps an object of the build that alone leads to a long chain",
  async holder => {
    const text = await Bun.file(join(import.meta.dir, "stale/bound.mjs")).text();
    using cwd = tempDir("bun-static-stale", {
      "main.mjs": text.replace("(shared = chain())", "chain()").replace("current.close.bind(current)", holder),
    });
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main");
    expect(await run("./main")).toEqual(await run(bunExe(), "main.mjs"));
  },
  600_000,
);

test.skipIf(!hasTier).each(["owners", "bound"])(
  "a field or a variable that only the build uses keeps the target of a weak reference: %s",
  async name => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, `stale/${name}.mjs`);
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
  async function outputOf(source: string, ...flags: string[]) {
    using cwd = tempDir("bun-static-stale", {
      "main.mjs": `import { ptr, read } from "bun:ffi";
        const make = (size, byte = 1) => new Uint8Array(size + process.argv.length).fill(byte);
        ${source}`,
    });
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without];
    await runIn(`${cwd}`, ...build, ...flags);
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

  test("only keeps the bytes of a small buffer once its caller has returned", async () => {
    const source = `let collected = 0;
      const registry = new FinalizationRegistry(() => collected++);
      function use() {
        const bytes = make(64);
        registry.register(bytes, 0);
        return read.u8(ptr(bytes));
      }
      for (let n = 0; n < 100; n++) use();
      for (let n = 0; n < 5; n++) Bun.gc(true);
      await new Promise(resolve => setImmediate(resolve));
      console.log(collected > 90, typeof registry);`;
    expect(await outputOf(source)).toBe("true object");
  }, 600_000);

  test("a function that leads to it keeps its variables", async () => {
    const path = join(import.meta.dir, "stale", "held.mjs");
    expect(await outputOf(`import ${JSON.stringify(path)};`)).toBe("lost: none");
  }, 600_000);

  test("a function that leads to it can make any number of tail calls of itself", async () => {
    const source = `let total = 0;
      function add(bytes) {
        total += read.u8(ptr(bytes));
      }
      function step(n, bytes) {
        if (!n) return total;
        if (n % 1e6 === 0) add(bytes);
        return step(n - 1, bytes);
      }
      console.log(step(5e6, make(8)));`;
    expect(await outputOf(source, ...(without === "inference" ? ["--sealed"] : []))).toBe("5");
  }, 600_000);

  test.skipIf(isASAN)(
    "a caller does not keep what has nothing to do with it",
    async () => {
      const source = `const small = make(8);
      async function serve(gate) {
        const body = make(4e6);
        small[0] = body[process.argv.length];
        const address = ptr(small);
        await gate;
        return read.u8(address);
      }
      function advance() {
        const first = { next: null, bytes: make(1) };
        let last = first;
        first.bytes[0] = 2;
        ptr(small);
        for (let n = 0; n < 100; n++) ((last = last.next = { next: null, bytes: make(4e6) }), Bun.gc(true));
        return process.memoryUsage.rss() + last.bytes[0] + (last.next ? 1 : 0);
      }
      const [all, { promise, resolve }] = [[], Promise.withResolvers()];
      for (let n = 0; n < 100; n++) (all.push(serve(promise)), Bun.gc(true));
      const input = make(2e8);
      if (input[0] + input[1] !== 2) process.exit(1);
      await new Promise(resolve => setImmediate(resolve));
      // In parts, a module keeps all its variables.
      const size = advance() - ${without === "inference" ? 2e8 : 0};
      resolve();
      console.log((await Promise.all(all)).length, size < 2e8);`;
      expect(await outputOf(source)).toBe("100 true");
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "a wait does not keep a variable that has only been near it",
    async () => {
      const source = `let total = 0;
      function log(value) {
        total += read.u8(ptr(Buffer.from(typeof value)));
      }
      async function serve(gate) {
        const body = make(4e6);
        log(body);
        if (gate) return await gate;
        return body[0];
      }
      function* steps() {
        const body = make(4e6);
        log(body[0] + body.length);
        yield 1;
      }
      const queue = { last: null };
      function advance() {
        const node = { next: null, bytes: make(4e6) };
        if (queue.last && !queue.last.next) queue.last.next = node;
        return (queue.last = node);
      }
      async function main() {
        const [all, generators, { promise, resolve }] = [[], [], Promise.withResolvers()];
        const first = advance();
        log(first.bytes[0] + first.bytes.length);
        for (let n = 0; n < 100; n++) {
          await new Promise(resolve => setImmediate(resolve));
          (all.push(serve(promise)), generators.push(steps()), generators[n].next(), advance(), Bun.gc(true));
        }
        const size = process.memoryUsage.rss();
        resolve();
        console.log((await Promise.all(all)).length, generators.every(g => g.next().done), size < 3e8);
      }
      await main();`;
      expect(await outputOf(source)).toBe("100 true true");
    },
    600_000,
  );

  test("a new CString is a string", async () => {
    const source = `import { CString } from "bun:ffi";
      const text = new CString(ptr(make(2, 97)), 0, 2);
      console.log(typeof text, text === "aa", new Set(["aa"]).has(text), new CString(0) || "empty", [...text].join());`;
    expect(await outputOf(source)).toBe("string true true empty a,a");
  }, 600_000);

  test("a CString is a string however it is constructed", async () => {
    const source = `import { CString } from "bun:ffi";
      const given = [ptr(make(2, 97)), 0, 2];
      function Wrapper() { return new CString(...given); }
      const all = [new (CString.bind(null, ...given))(), new CString(...given), new Wrapper()];
      console.log(all.map(x => typeof x).join(), new Map([["aa", 1]]).get(new CString(given[0], 0, 2)));`;
    expect(await outputOf(source)).toBe("string,string,object 1");
  }, 600_000);

  test("a CString with another new.target is a string, also beside web classes", async () => {
    const source = `import { CString } from "bun:ffi";
      globalThis.kept = [new Response("a"), new Headers(), new Request("http://a/"), new Blob([])];
      console.log(Reflect.construct(CString, [ptr(make(2, 97)), 0, 2], class {}));`;
    expect(await outputOf(source)).toBe("aa");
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
          const { ptr: toPtr } = Bun.FFI;
          const address = toPtr(this.body);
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

test("the ways to an address are found through aliases and callers, and only with bun:ffi", () => {
  const source = `const { ptr: where, dlopen } = Bun.FFI;
const { symbols } = dlopen("", { fill: { args: ["buffer"] }, now: { args: [] } });
function inner(a) { return where(a); }
function outer(a) { return inner(a); }
function native(a) { symbols.fill(a); }
function scalar(a) { symbols.now(a); }
function shadowed(a, where) { return where(a); }
function alike(a) { return toPtr(a); }
function idle(a) { outer(1); }`;
  const namesIn = (text: string) =>
    findAddressings(new ProgramText(text)).flatMap(end => /function (\w+).*$/.exec(text.slice(0, end))?.[1] ?? []);
  expect(namesIn(source)).toEqual(["inner", "outer", "native"]);
  expect(namesIn(source.replace("Bun.FFI", "other"))).toEqual([]);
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

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=inference", "--without=closed,parts"])(
  "a member of a built-in keeps none of its former values, %s",
  async flag => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/members.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", flag);
    const latest = "config3,busy39,cache2,hidden1";
    for (const start of ["last", "before", "after"]) {
      // In any one run, a number may look like the address.
      const runs = await Promise.all([1, 2, 3].map(() => run("./main", start)));
      expect(runs, start).toContainEqual([latest, latest, "config,busy", ""]);
    }
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "the frames of a server keep no buffers",
  async () => {
    using cwd = tempDir("bun-static-stale", {});
    const [cli, source] = ["../cli.ts", "stale/served.mjs"].map(name => join(import.meta.dir, name));
    await runIn(`${cwd}`, bunExe(), cli, source, "-o", "main", "--without=inference");
    await using proc = Bun.spawn({ cmd: ["./main"], cwd: `${cwd}`, env: bunEnv });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    expect(await (await fetch(`http://127.0.0.1:${port}`)).json()).toBeLessThan(120);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "the frames of a native keep nothing while it calls back",
  async () => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/callbacks.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference");
    // Of 100. The runtime's own frames have a few holes too.
    expect(parseInt((await run("./main"))[0])).toBeLessThan(25);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=inference"])(
  "the frames of a built-in keep nothing that its callback makes, %s",
  async flag => {
    using cwd = tempDir("bun-static-stale", {});
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/callers.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", flag);
    for (const name of (await run("./main"))[0].split(" ")) {
      const [first, megabytes] = await run("./main", name);
      expect(first).toBe("4001000");
      expect(+megabytes, name).toBeLessThan(50);
    }
  },
  600_000,
);

// Whether such an address ends up in a hole of a later frame depends on the compiler, and on which allocation happens to need a page.
test.concurrent.skipIf(!hasTier || isASAN).each(["--without=parts", "--without=inference"])(
  "taking pages does not leave the address of the next one on the stack, %s",
  async flag => {
    using cwd = tempDir("bun-static-stale", {});
    const { RUNTIME } = await import("../src/runtime");
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/pages.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", flag);
    const addresses = ["&state.stack_top", "&state.pages", "HEAP"].map(name => RUNTIME[name]);
    const sizes = [2 ** RUNTIME.PAGE_BITS, RUNTIME["sizeof(Page)"]];
    const [found] = await run("./main", ...[...addresses, ...sizes].map(String));
    expect(JSON.parse(found)).toEqual({ objects: 0, buffers: 0, texts: 0, growth: 0 });
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN || isDebug)(
  "the runtime's frames have few holes while a getter runs",
  async () => {
    using cwd = tempDir("bun-static-stale", {});
    const { RUNTIME } = await import("../src/runtime");
    const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
    const source = join(import.meta.dir, "stale/getters.mjs");
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", "--without=inference");
    const { named, computed, spread } = JSON.parse((await run("./main", String(RUNTIME["&state.stack_top"])))[0]);
    // The first has no such frame, and the second only the slots that the compiler spills to.
    expect(computed - named).toBeLessThan(4);
    expect(spread - named).toBeLessThan(20);
  },
  600_000,
);

test.skipIf(!hasTier)("a compiler that cannot read the live words is refused", () => {
  const { stderr, exitCode } = Bun.spawnSync([bunExe(), "--static-tier", "--assemble", "--unlinked"], { env: bunEnv });
  expect(`${stderr}`).toContain("older than this Bun");
  expect(exitCode).toBe(1);
});
