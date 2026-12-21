// When the closed attempt gives up.

import { describe, expect, test } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasTier } from "./tier";

/** Why the program is not closed, and how often inference has run to its end. */
async function attempt(head: string, body: string, tail = "") {
  using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-lookout-"));
  const entry = join(directory.path, "a.mjs");
  const work = `n += JSON.stringify([n, n + 0.5].map(x => ({ x, y: x.toFixed(n) })).sort((a, b) => a.x - b.x)).length;`;
  await Bun.write(
    entry,
    `${head}
    function main(n) { ${body}; ${work.repeat(20)} ${tail}; console.log(n); }
    main(process.argv.length);`,
  );
  const build = `
    import { compileProgram } from ${JSON.stringify(join(import.meta.dir, "../src/compile.ts"))};
    const end = reason => (console.log(reason), process.exit());
    await compileProgram(${JSON.stringify(entry)}, "", { script: "a", beforeOpening: end });
    end("closed");`;
  await using proc = Bun.spawn({
    cmd: [process.execPath, "-e", build],
    env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1", BUN_STATIC_STATS: "1", BUN_STATIC_VERIFY: "1" },
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
  return { reason: stdout.trim(), finished: stderr.match(/inferred \d+ instances/g)?.length ?? 0 };
}

describe.concurrent.skipIf(!hasTier)("the closed attempt", () => {
  test("ends at what the program does", async () => {
    expect(await attempt("", "if (n > 9) Math.extra = n")).toEqual({
      reason: "changing a built-in object at run time\n  in main: `Math.extra = n`",
      finished: 0,
    });
  });
  test("ends at what a built-in does for the program", async () => {
    expect(await attempt("", "if (n > 9) Object.setPrototypeOf({ n }, { m: n })")).toEqual({
      reason: "changing a prototype at run time\n  in main: `Object.setPrototypeOf({ n }, { m: n })`",
      finished: 0,
    });
  });
  test("ends at the engine, if the program cannot share it", async () => {
    expect(await attempt(`import hooks from "node:async_hooks";`, "hooks.executionAsyncId()")).toEqual({
      reason: "the engine, in a program that uses asynchronous context",
      finished: 0,
    });
  });
  test("goes on past what only the engine may do", async () => {
    const head = "const settings = { get size() { return 1; } };";
    expect(await attempt(head, "Bun.peek(settings)")).toEqual({ reason: "closed", finished: 1 });
  });
  test("goes on past what cannot run", async () => {
    expect(await attempt("", `if (typeof n === "string") Math.extra = n`)).toEqual({ reason: "closed", finished: 1 });
  });
  test.each([
    ["an index", "const list = [n];", "list", "2 ** 31", "n"],
    ["a key", "const f = () => n;", "f", '"prototype"', '"a" + n'],
  ])("goes on past what only holds while %s has one value", async (_, head, object, first, later) => {
    // So large a function has one instance for all its calls.
    const store = `function store(o, key, n) { if (n > 9) o[key] = n; ${"n += n % 7;".repeat(200)} return n; }`;
    const [body, tail] = [`${head} store(${object}, ${first}, n)`, `store(${object}, ${later}, n)`];
    expect(await attempt(store, body, tail)).toEqual({ reason: "closed", finished: 1 });
  });
  test("starts over with the hashes of the engine", async () => {
    const body = `const hash = createHash("sha256"); Bun.peek(hash); hash.end("a")`;
    expect(await attempt(`import { createHash } from "node:crypto";`, body)).toEqual({ reason: "closed", finished: 2 });
  });
});
