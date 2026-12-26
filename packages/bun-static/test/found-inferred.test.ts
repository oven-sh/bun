// What test/fuzzers/inferred has found. Each program has to print what it does in plain Bun.

import { $ } from "bun";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "../src/parse";
import { resolve } from "../src/scope";
import { hasTier } from "./tier";

const { Lowering } = hasTier ? await import("../src/lower") : ({} as never);

const directory = mkdtempSync(join(tmpdir(), "bun-static-found-"));
afterAll(() => rmSync(directory, { recursive: true }));
const pathOf = (name: string) => join(import.meta.dir, "found/inferred", name);
let count = 0;
async function agrees(file: string, ...flags: string[]) {
  const exe = join(directory, `program${count++}`);
  const report =
    await $`BUN_STATIC_VERIFY=1 ${process.execPath} ${import.meta.dir}/../cli.ts ${file} -o ${exe} --check ${flags}`.text();
  expect(await $`${exe}`.text()).toBe(await $`${process.execPath} ${file}`.text());
  return (rmSync(exe), report);
}
const slow = (name: string, body: () => Promise<unknown>) => test.concurrent.skipIf(!hasTier)(name, body, 600_000);

slow("a closed program", async () => expect(await agrees(pathOf("closed.js"))).not.toContain("dynamic"));
slow("an open program", () => agrees(pathOf("open.js"), "--without", "parts"));
slow("an open program without layouts", () => agrees(pathOf("open.js"), "--without", "parts,layouts"));
slow("calls of parenthesized chains inside each other", () => agrees(pathOf("chains.js"), "--without", "parts"));
slow("contexts after steps", () => agrees(join(import.meta.dir, "steps/contexts.mjs"), "--without", "parts"));
slow("copies from a dynamic object", () => agrees(pathOf("copies.js"), "--without", "closed"));
slow("frames with a cell where others have a value", () => agrees(pathOf("frames.js"), "--without", "closed,parts"));
// What runs during the build, and what runs later. Each needs a program of its own, since it may be what makes that open.
for (const list of ["changes", "stays-closed"])
  for (const [n, line] of readFileSync(pathOf(list + ".txt"), "utf8")
    .trim()
    .split("\n")
    .entries())
    slow(line, async () => {
      const [file, [early, late]] = [join(directory, `${list}${n}.mjs`), line.split(" | ")];
      await Bun.write(file, `${early} console.log(String((zero => { ${late} })(process.argv.length - 2)));`);
      const report = await agrees(file);
      if (list === "stays-closed") expect(report).not.toContain("dynamic");
    });

slow("functions that cost nothing are not inlined without end", async () => {
  const [file, exe] = [join(directory, "levels.mjs"), join(directory, "levels")];
  const level = (_: unknown, n: number) => `function f${n + 1}(x) { return f${n}(f${n}(x)); }\n`;
  const levels = Array.from({ length: 26 }, level).join("");
  await Bun.write(file, `function f0(x) { return x; }\n${levels}console.log(f26(process.argv.length));`);
  await using build = Bun.spawn([process.execPath, join(import.meta.dir, "../cli.ts"), file, "-o", exe], {
    timeout: 120_000,
  });
  expect(await build.stdout.text()).not.toContain("dynamic");
  expect(await build.exited).toBe(0);
  expect(await $`${exe}`.text()).toBe("2\n");
});
slow("a variable of using is constant", async () => {
  const file = join(directory, "using.mjs");
  await Bun.write(
    file,
    `async function main() {
      using a = { [Symbol.dispose]() {} };
      await using b = null;
      function first() { a = 0; }
      function second() { b++; }
      for (const f of [first, second]) try { f(); } catch (error) { console.log(error.name); }
    }
    main();`,
  );
  await agrees(file, "--without", "bundler");
});
slow("the top of a marked file has no this", async () => {
  const file = join(directory, "marked.js");
  await Bun.write(file, "// @bun\nconsole.log(typeof this, process.argv.length);");
  await agrees(file);
});
for (const name of ["this.js", "this.cjs"])
  slow(`the top of ${name} has its exports for this`, async () => {
    const file = join(directory, name);
    await Bun.write(file, `(root => (root.n = process.argv.length))(this); console.log(typeof this, this.n);`);
    await agrees(file);
  });

const PADDING = `\nconsole.log("${Buffer.alloc(110_000, "x")}".slice(process.argv.length).length);`;
for (const [name, code] of Object.entries({
  "this.js": "(root => (root.n = process.argv.length))(this); console.log(typeof this, this.n);",
  "return.js": "if (process.argv.length) return console.log('early');",
  "arguments.cjs": "console.log(typeof arguments);",
  "marked.js": "// @bun\nconsole.log(typeof this);",
}))
  slow(`the top of a large ${name}`, async () => {
    const file = join(directory, `large-${name}`);
    await Bun.write(file, code + PADDING);
    expect(await agrees(file)).not.toContain("dynamic");
  });

slow("objects stay values past a finalizer, a callback for super and an unread field", async () => {
  const file = join(directory, "values.mjs");
  const cases = Array.from({ length: 200 }, (_, n) => `case ${n}: if (n) return new Point(${n}, "p" + n); break;`);
  await Bun.write(
    file,
    `class Point { constructor(x, unread) { this.x = x; this.unread = unread; } }
    class Base { constructor(f) { this.f = f; } }
    class Heir extends Base { n = 1; constructor() { super(() => this.n); } }
    const [origin, counts] = [new Point(0, "origin"), [0]];
    function run(n) { try { switch (n) { ${cases.join("")} } if (n < 0) throw new Error(); return origin; } finally { ${"counts[0]++;".repeat(20)} } }
    console.log(run(process.argv.length).x, run(0).x, new Heir().f());`,
  );
  const report = await agrees(file, "--explain");
  expect(report).toContain("value Point");
  expect(report).not.toMatch(/let this|unborn/);
});

slow("a verified build does not pass over a fault in the closed attempt", async () => {
  const [file, fault, exe] = ["faulty.mjs", "fault.ts", "faulty"].map(name => join(directory, name));
  await Bun.write(file, "console.log(process.argv.length);");
  await Bun.write(
    fault,
    `import { Inference } from ${JSON.stringify(join(import.meta.dir, "../src/infer"))};
    const { typeOf } = Inference.prototype;
    Inference.prototype.typeOf = function (...args) { if (!this.snapshot.open) throw new TypeError("planted"); return typeOf.apply(this, args); };`,
  );
  const build = (verifies: string) =>
    $`BUN_STATIC_VERIFY=${verifies} ${process.execPath} --preload ${fault} ${import.meta.dir}/../cli.ts ${file} -o ${exe}`;
  expect(await build("").text()).toContain("dynamic: planted");
  const { stderr, exitCode } = await build("1").nothrow().quiet();
  expect([`${stderr}`, exitCode]).toEqual([expect.stringContaining("planted"), 1]);
});

test.skipIf(!hasTier).each([
  ["[other[key()], other[key()]]", false],
  ["[list[1], list[0]]", false],
  ["[other[0], other[list.push(1)]]", true],
  ["[list[4], ...other]", true],
  ["[list[1] = 5, other]", true],
])("%s = list pays for a check of its end: %p", (pattern, pays) => {
  const program: any = parse(`let list, other, key; ${pattern} = list;`);
  resolve(program, false);
  expect(Lowering.prototype["mayLengthen"](program.body[1].expression.left, 0)).toBe(pays);
});
