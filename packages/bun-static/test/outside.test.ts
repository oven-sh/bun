// More bytes than the heap holds, and long typed arrays. See "Bytes outside" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "../../../test/harness";
import { parse } from "../src/parse";
import { children, type Node } from "../src/scope";
import { hasTier, targetsASAN } from "./tier";

const CLI = join(import.meta.dir, "../cli.ts");
const MODES = {
  closed: ["--without=parts"],
  open: ["--without=closed,parts"],
  dynamic: ["--without=closed,layouts,parts"],
  parts: ["--without=inference"],
  sealed: ["--without=inference", "--sealed"],
};
const sourceOf = (name: string) => join(import.meta.dir, "outside", `${name}.mjs`);

async function run(cwd: string, ...cmd: unknown[]) {
  await using proc = Bun.spawn({ cmd: cmd.map(String), cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim();
}
async function build(name: string, flags: string[], ...variables: string[]) {
  const cwd = tempDir("bun-static-outside", {});
  return (await run(cwd, "env", ...variables, bunExe(), CLI, sourceOf(name), "-o", "main", ...flags), cwd);
}

// They may be longer than any view. Before you add a use, see "#hasShape" in src/open/emit.ts.
test("the bytes of a buffer only go to native functions and to these places", async () => {
  const cwd = join(import.meta.dir, "../runtime");
  const uses: string[] = [];
  for (const file of new Bun.Glob("**/*.js").scanSync({ cwd })) {
    const text = await Bun.file(join(cwd, file)).text();
    function visit(parent: Node) {
      for (const n of children(parent)) {
        visit(n);
        if (n.type !== "MemberExpression" && parent.type !== "ObjectPattern") continue;
        const key = n.property ?? n.key;
        if ((key?.name ?? key?.value) !== "$$bytes") continue;
        const isSet = parent.type === "ArrayPattern" || (parent.operator === "=" && parent.left === n);
        const isMeasured = parent.property?.name === "length" || text.startsWith("{ length } =", parent.start);
        if (isSet || isMeasured || parent.callee?.name?.startsWith("$c_")) continue;
        uses.push(`${file}: ${text.slice(Math.max(parent.start, n.start - 30), parent.end).trim()}`);
      }
    }
    if (text.includes("$$bytes")) visit(parse(text));
  }
  expect(uses.sort()).toMatchInlineSnapshot(`
    [
      "host.js: o instanceof ArrayBuffer && o.$$bytes",
      "library.js: is instanceof ArrayBuffer) || this.$$bytes",
      "node.js: x instanceof ArrayBuffer) && x.$$bytes",
      "open/node.js: $$primitive ?? x.$$handled ?? x.$$bytes",
      "open/system.js: all = bufferOf(bytes).$$bytes",
      "open/utilities.js: $any(buffer.$$bytes)",
      "open/utilities.js: buffer.$$bytes.$$window",
      "open/utilities.js: cloneOfBytes(x.$$bytes)",
      "open/webassembly.js: $hasOwn(source, "$$bytes") ? source.$$bytes : undefined",
      "spelled/language.js: stanceof SharedArrayBuffer && this.$$bytes",
    ]
  `);
});

describe.concurrent.skipIf(!hasTier)("a small program that acts as a large one", () => {
  for (const [mode, flags] of Object.entries(MODES))
    test.each([
      ["held", 300],
      ["symbols", 4e5],
      ["longest", 1000],
      ["long", 1600],
      ["lent", 3e5],
    ])(
      `%s, ${mode}`,
      async (name, size) => {
        using cwd = await build(name, flags, "BUN_STATIC_ACT_LARGE=1");
        expect(await run(cwd, "./main", size)).toBe(await run(cwd, bunExe(), sourceOf(name), size));
      },
      300_000,
    );
});

describe.skipIf(!hasTier || isASAN || targetsASAN || isDebug)("outside", () => {
  for (const [mode, flags] of Object.entries(MODES)) {
    test.concurrent.each([
      ["held", 6000],
      ["long", 16e8],
      ["lengths", 0x30000000],
      ["longest", 42e8],
      ["overlap", 4e8],
      ["walked", 3e9],
      ["symbols", 1e7],
    ])(
      `%s is as in Bun, ${mode}`,
      async (name, size) => {
        using cwd = await build(name, flags);
        expect(await run(cwd, "./main", size)).toBe(await run(cwd, bunExe(), sourceOf(name), size));
      },
      300_000,
    );

    test.concurrent(
      `garbage is collected, ${mode}`,
      async () => {
        using cwd = await build("dropped", flags);
        expect(await run(cwd, "./main", 3000)).toBe("3003 true");
      },
      300_000,
    );
  }

  test.concurrent.each(["closed", "open", "parts"] as const)(
    "under stress, %s",
    async mode => {
      using cwd = await build("held", [...MODES[mode], "--check"]);
      expect(await run(cwd, "./main", 300)).toBe(await run(cwd, bunExe(), sourceOf("held"), 300));
    },
    300_000,
  );

  test.skipIf(process.arch !== "x64")(
    "no cache takes a long view for another object",
    async () => {
      using cwd = await build("spelled", MODES.dynamic, "BUN_STATIC_ACT_LARGE=1");
      expect(await run(cwd, "./main", 0x30000000)).toBe("true 524288");
    },
    300_000,
  );

  test.concurrent.each(["--sealed", "--check"])(
    "nothing as long as a shape is taken for a model, %s",
    async flag => {
      const { RUNTIME } = await import("../src/runtime");
      using cwd = await build("models", [...MODES.parts, flag]);
      const args = [RUNTIME.SHAPES, flag === "--check" ? 3 : 3000];
      expect(await run(cwd, "./main", ...args)).toBe(await run(cwd, bunExe(), sourceOf("models"), ...args));
    },
    300_000,
  );

  test("bytes that their owner frees leave nothing behind", async () => {
    using cwd = await build("owned", MODES.closed);
    expect(await run(cwd, "./main", 17)).toBe("17 true true");
  }, 300_000);

  test("the inspector stays in the lower heap, also with bytes outside", async () => {
    using cwd = await build("owned", MODES.closed, "BUN_STATIC_INSPECT=101");
    // This seed reuses no storage, and the loop never collects.
    expect(await run(cwd, "sh", "-c", "./main 0 2>&1; echo $?")).toBe("fatal: out of memory\n70");
  }, 300_000);

  test("pages that objects have left go back while bytes take their place", async () => {
    using cwd = await build("../moving/sizes", MODES.parts, "BUN_STATIC_ACT_LARGE=1");
    expect(await run(cwd, "./main", "buffers in the place of objects")).toBe("small");
  }, 300_000);

  test("it goes on when the space has run out", async () => {
    using cwd = await build("exhausted", MODES.parts);
    expect(await run(cwd, "./main")).toBe("RangeError true");
  }, 300_000);

  test("a set that cannot grow throws", async () => {
    using cwd = await build("entries", MODES.parts);
    expect(await run(cwd, "./main", 1e8)).toBe("RangeError true 1");
  }, 300_000);

  test.each([
    ["closed", ""],
    ["dynamic", ""],
    ["parts", "getOrInsert"],
  ] as const)(
    "so does a map, %s %s",
    async (mode, how) => {
      using cwd = await build("pairs", MODES[mode]);
      expect(await run(cwd, "./main", 1e8, how)).toBe("RangeError true 1");
    },
    300_000,
  );

  test.each(["net", "http", "child", "numbers"])(
    "the system library takes more than 512 MB at once: %s",
    async how => {
      using cwd = await build("sent", MODES.parts);
      expect(await run(cwd, "./main", how, 55e7)).toBe("550000000");
    },
    300_000,
  );

  test.each([
    ["text", 2e8, 1],
    ["answer", 55e7, 2],
  ])(
    "a long %s has no more copies than in Bun",
    async (how, size, copies) => {
      using cwd = await build("copies", MODES.parts);
      await using proc = Bun.spawn({ cmd: ["./main", how, `${size}`], cwd: `${cwd}`, env: bunEnv, stdin: "pipe" });
      const reader = proc.stdout.getReader();
      const read = async () => +Buffer.from((await reader.read()).value!).toString();
      const body = Buffer.alloc(how === "text" ? size : 1, "a");
      const response = await fetch(`http://127.0.0.1:${await read()}`, { method: "POST", body });
      expect(how === "text" ? await response.json() : (await response.blob()).size).toBe(size);
      proc.stdin.end();
      expect(await read()).toBe(copies);
      expect(await proc.exited).toBe(0);
    },
    300_000,
  );
});
