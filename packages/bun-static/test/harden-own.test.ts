// What test/harden/own.ts has found.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { build, CLI, run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

/** Builds it with a profile of a run without arguments, and runs it with one. */
function prints(title: string, expected: string, source: string) {
  async function check(flags: string) {
    using directory = scratch();
    const [file, exe, profile] = ["main.mjs", "main", "profile"].map(directory.file);
    await Bun.write(file, source);
    await build(file, exe, ["--sealed", "--record", profile]);
    expect(await run([exe])).toMatchObject({ code: 0 });
    await Bun.file(exe).delete();
    await build(file, exe, [...flags.split(" "), "--profile", profile]);
    expect(await run([exe, "late"])).toEqual({ out: expected + "\n", errors: "", code: 0 });
  }
  test.concurrent.skipIf(!hasTier).each(["--sealed", "--sealed --check"])(title + " (%s)", check, 600_000);
}
/** Calls a function at each of the last depths at which that is possible. */
const AT_END_OF_STACK = `
  function atEndOfStack(f) {
    let left = 100;
    function dive() { try { dive(); } catch {} if (left-- > 0) f(); }
    process.argv[2] ? dive() : f();
  }`;

prints(
  "an await goes on once if the stack overflows while its callee returns",
  "1",
  `${AT_END_OF_STACK}
  let most = 0;
  async function thenable() { return { then: resolve => resolve(1) }; }
  async function caller(counter) {
    try { await thenable(); } catch {}
    most = Math.max(most, ++counter.n);
  }
  atEndOfStack(() => caller({ n: 0 }));
  process.on("unhandledRejection", () => {});
  setImmediate(() => console.log(most));`,
);

prints(
  "the number that an owned string spells may outlive it",
  "19995",
  `let last;
  function parse(a, b) { last = +(a + b + "5"); }
  for (let n = 0; n < 2000; n++) parse(process.argv[9] ?? "", n);
  console.log(last);`,
);

prints(
  "a loop does not drop what an earlier run of it has returned",
  "1999000",
  `let tick = 0, sum = 0;
  function make(x) { for (let k = 0; k < 70; k++) { const m = new Map([["a", x]]); if (k) return m; } }
  function use() {
    let older, last;
    for (let k = 0; k < 3; k++) { const m = make(tick); older = last; last = m; }
    sum += older.get("a");
  }
  for (const end = process.pid && 2000; tick < end; tick++) use();
  console.log(sum);`,
);

test.concurrent.skipIf(!hasTier)(
  "a frame does not keep what only an unused variable gets",
  async () => {
    using directory = scratch();
    const [file, exe] = ["main.mjs", "main"].map(directory.file);
    await Bun.write(
      file,
      `function* ignores(x) { yield 1; let unused = x; yield 2; }
      const kept = [];
      function start(n) { const list = []; list.unshift(n); kept.push(ignores(list)); }
      for (let n = process.argv.length; n < 9; n++) start(n);
      console.log(kept.length);`,
    );
    const flags = ["--sealed", "--without", "inference", "--check"];
    await run(
      [process.execPath, join(import.meta.dir, "../cli.ts"), file, "-o", exe, ...flags],
      { BUN_STATIC_DANGLING: "1" },
      600,
    );
    expect(await run([exe])).toEqual({ out: "7\n", errors: "", code: 0 });
  },
  600_000,
);

prints(
  "a method that a program has given to numbers may keep its operand",
  "999000",
  `const kept = [];
  Number.prototype.push = x => kept.push(x);
  function add(n) { const to = n & 1 ? [] : 5; to.push([n]); }
  for (let n = 0, end = process.pid && 2000; n < end; n++) add(n);
  console.log(kept.reduce((sum, x) => sum + x[0], 0));`,
);

prints(
  "the result of arithmetic may have a method that only BigInts were given",
  "1999000",
  `const kept = [];
  BigInt.prototype.keep = x => kept.push(x);
  function add(big, n) { (big * big).keep([n]); }
  for (let n = 0, end = process.pid && 2000; n < end; n++) add(BigInt(n), n);
  console.log(kept.reduce((sum, x) => sum + x[0], 0));`,
);

prints(
  "a function of a module may get members and a prototype",
  "1999000 object 1",
  `import { basename, dirname, join } from "node:path";
  const kept = [];
  join.call = x => (kept.push(x), "");
  dirname.tag = {};
  Object.setPrototypeOf(basename, { inherited: 1 });
  function give(n) { join.call([n], "a"); }
  setTimeout(() => {
    for (let n = 0; n < 2000; n++) give(n);
    console.log(kept.reduce((sum, x) => sum + x[0], 0), typeof dirname.tag, basename.inherited);
  });`,
);

prints(
  "a store into a constant string keeps nothing",
  "1000",
  `let failures = 0;
  const target = { a: 0 };
  function set(o, x) { o.a = x; }
  function tries(n) { try { set("text", [n]); } catch { failures++; } }
  for (let n = 0, end = process.pid && 20000; n < end; n++) n % 20 ? set(target, n) : tries(n);
  console.log(failures);`,
);

prints(
  "a method of arrays that is inlined does not keep another kind of object",
  "20000",
  `const list = [1];
  let kept;
  function walk(n) {
    let o = { n };
    if (o.n >= 0) o = list;
    kept = o.reduce((sum, x, k, all) => all, 0);
    return kept[0];
  }
  let sum = 0;
  for (let n = 0, end = process.pid && 20000; n < end; n++) sum += walk(n);
  console.log(sum);`,
);

prints(
  "nor does a getter or a method of another object",
  "40000",
  `let kept;
  const other = { get a() { kept = this; return 1; }, b() { kept = this; return 1; } };
  function read(n) {
    let o = { a: n };
    if (n >= 0) o = other;
    return o.a;
  }
  function call(n) {
    let o = { n };
    if (o.n >= 0) o = other;
    return o.b();
  }
  let sum = 0;
  for (let n = 0, end = process.pid && 20000; n < end; n++) sum += read(n) + call(n);
  console.log(kept === other && sum);`,
);

prints(
  "the verifier knows that an object is not its own string",
  "[object Object]",
  `let last;
  const other = JSON.parse(process.argv[9] ?? '"s"');
  function show(n) { const one = n & 255 ? other : { n }; last = \`\${one}\`; }
  for (let n = 0; n <= 1 << 17; n++) show(n);
  console.log(last);`,
);

test.concurrent.skipIf(!hasTier).each([
  ["--without parts", {}],
  ["--without closed,parts", {}],
  ["--without inference", {}],
  ["--without inference --sealed --check", { BUN_STATIC_DANGLING: "1" }],
])(
  "an async generator still answers after a request at the end of the stack (%s)",
  async (flags, env) => {
    using directory = scratch();
    const [file, exe] = ["main.mjs", "main"].map(directory.file);
    await Bun.write(
      file,
      `const depthOf = n => (n ? depthOf(n - 1) + 1 : 0);
      async function* items() { try { yield 1; yield depthOf(3); } finally { depthOf(2); } }
      const all = [];
      let left = 0, unanswered = 0;
      async function ask(g, how) {
        try { how === 0 ? await g.next() : how === 1 ? await g.return() : await g.throw(1); } catch {}
      }
      function dive(how) { try { dive(how); } catch {} if (left > 0) ask(all[--left], how).catch(() => {}); }
      async function close(g) { unanswered++; await g.return(); unanswered--; }
      async function main() {
        for (let steps = 0; steps < 2; steps++)
          for (let how = 0; how < 3; how++) {
            for (all.length = 0; left < 5000; left++) if ((all.push(items()), steps)) await all[left].next();
            dive(how);
            for (const g of all) close(g);
          }
        setTimeout(() => console.log(unanswered), 0);
      }
      main();`,
    );
    expect(await run([...CLI, file, "-o", exe, ...flags.split(" ")], env, 600)).toMatchObject({ code: 0 });
    expect(await run([exe])).toEqual({ out: "0\n", errors: "", code: 0 });
  },
  600_000,
);
