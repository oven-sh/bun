import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isLinux, tempDir } from "../../../test/harness";

const root = join(import.meta.dir, "..");
const suite = describe.concurrent.skipIf(!isLinux || process.arch !== "x64" || !Bun.which(process.env.CC ?? "clang"));
const directory = tempDir("bun-static", {});
afterAll(() => directory[Symbol.dispose]());
let count = 0;

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** `body` runs at run time, with `n` being 2. */
async function build(declarations: string, body: string, ...flags: string[]) {
  const exe = join(String(directory), `${count++}`);
  await Bun.write(
    `${exe}.ts`,
    `import { region, noHeap, i32, must } from "${root}/index.ts";\n${declarations}\nfunction main(n) {${body}}\nmain(process.argv.length);`,
  );
  return {
    exe,
    ...(await run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe, "--check", "--explain", ...flags)),
  };
}

/** Checks that the program behaves as under Bun, without use-after-free or leaks, and returns the explanation. */
async function agrees(declarations: string, body: string, ...flags: string[]) {
  const { exe, stdout, stderr } = await build(declarations, body, ...flags);
  expect(stderr).toBe("");
  const expected = await run(bunExe(), `${exe}.ts`);
  expect(await run(exe)).toEqual({ stdout: expected.stdout, stderr: "", exitCode: 0 });
  return stdout;
}

const LINK = "class Link { constructor(public next: Link | null) {} }";
const RING = `${LINK} function ring() { const a = new Link(null); a.next = new Link(a); return a; }`;

suite("strategies", () => {
  test.each([
    [
      "value Point",
      "class Point { constructor(public x, public y) {} }",
      "const a = [new Point(n, 1)]; a.push(a[0]); console.log(a[1].x, a[5]?.x);",
    ],
    [
      "stack Counter",
      "class Counter { n = 0; add() { this.n++; } }",
      "const c = new Counter(); c.add(); console.log(c.n);",
    ],
    ["unique Link", LINK, "let l = null; for (let i = 0; i < n * 1e6; i++) l = new Link(l); console.log(!l.next);"],
    ["counted Link", LINK, "const l = new Link(null); console.log(new Link(l).next === new Link(l).next);"],
    ["region Link", RING, "for (let i = 0; i < n; i++) console.log(region(() => !ring().next));"],
  ])("%s needs no collector", async (strategy, declarations, body) => {
    expect(await agrees(declarations, body, "--no-collector")).toContain(strategy);
  });

  test("cycles are collected", async () => {
    expect(
      await agrees(
        RING,
        "const kept = ring(); for (let i = 0; i < 1e5; i++) ring(); console.log(kept.next.next === kept);",
      ),
    ).toContain("cyclic Link");
  });

  test.each([
    ["it is returned", "kept = region(ring);"],
    ["it is stored in the variable", "region(() => { outer = ring(); }); kept = outer;"],
    ["it is stored in Array", "const a = []; region(() => { a.push(ring()); }); kept = a[0];"],
    ["it is thrown", "try { region(() => { throw ring(); }); } catch (e) { kept = e; }"],
  ])("an object stays out of its region when %s", async (reason, body) => {
    expect(await agrees(`${RING} let outer;`, `let kept; ${body} console.log(kept.next.next === kept);`)).toContain(
      `outlives its region: ${reason}`,
    );
  });
});

suite("contracts", () => {
  test.each([
    ["Link may be part of a cycle", "console.log(!ring());", ["--no-collector"]],
    ["noHeap: this may allocate", "console.log(noHeap(() => !ring()));", []],
    ["unsupported: the global Proxy", "console.log(new Proxy({}, {}).x);", []],
  ])("%s", async (message, body, flags) => {
    const { stderr, exitCode } = await build(RING, body, ...flags);
    expect(stderr).toContain(message);
    expect(exitCode).toBe(1);
  });

  test("a build-time catch cannot hide an unsupported Date", async () => {
    const { stderr, exitCode } = await build(
      "let ok = true; try { ok = +new Date(1) === 1; } catch { ok = false; }",
      "console.log(ok);",
    );
    expect(stderr).toContain("unsupported: the built-in Date");
    expect(exitCode).toBe(1);
  });

  test("noHeap accepts values and checks", async () => {
    await agrees("const make = x => ({ x: i32(x) });", "console.log(noHeap(() => must(make(n)).x));");
  });
});

suite("semantics", () => {
  test.each([
    [
      "a borrow ends at an overwrite in a callee",
      "const cut = l => { l.next = null; }; const l = new Link(new Link(new Link(null))); const second = l.next; cut(l); console.log(!second.next);",
    ],
    ["a false annotation throws", "try { i32(n / 4); } catch (e) { console.log(e.name); }"],
    ["a false type is ignored", "const x: number = `${n}` as any; console.log(x + 1);"],
    ["NaN in a union", "const x = [NaN, 'x'][n - 2]; console.log(x === x, Object.is(x, NaN));"],
    [
      "negative zero and rounding counters",
      "let c = 2 ** 53 - 2; for (let i = 0; i < 3 * n; i++) c++; console.log(c, -n % 2, (n - 2) * -1);",
    ],
    [
      "anything can be added to Object.keys",
      "const k: any[] = Object.keys({ a: n, b: n }); k.push(0.5); console.log(k.join());",
    ],
    [
      "appends do not show through an earlier string",
      "let s = 'x'.repeat(100) + n; s += 'a'; const t = s + 'b', u = s + 'c'; console.log(s, t, u);",
    ],
    [
      "a Map changes under its iterator",
      "const m = new Map([[0, 0]]); let s = 0; for (const [k] of m) { s += k; m.delete(k); if (k < 99) m.set(k + 1, n); } console.log(s);",
    ],
    [
      "recursive async functions",
      "const f = async k => (k ? g(k - 1) : 'done'), g = async k => f(k); f(n).then(console.log);",
    ],
    [
      "recursion through an executor",
      "const f = k => new Promise(r => r(k ? f(k - 1) : 'done')); f(n).then(console.log);",
    ],
    [
      "regular expressions",
      "console.log(`a${n}b33`.replace(/(\\d)\\1?/g, '<$1>'), new RegExp(`^(?:x|y{${n}})+?$`).test('xyy'));",
    ],
  ])("%s", async (_, body) => {
    await agrees(LINK, body);
  });
});

suite("memory", () => {
  test.each([
    [
      "regions nest to any depth",
      `${LINK} const nest = k => region(() => { const inner = k ? nest(k - 1) : null; console.log(k, !inner?.next); return k < 3 ? new Link(inner) : null; });
      const deep = () => region(() => region(() => region(() => !region(() => new Link(new Link(null))).next.next)));`,
      "nest(n * 3); console.log(deep());",
    ],
    ["a symbol that is only a key", "const source = { [Symbol()]: 1, a: 2 };", "console.log({ ...source, n }.a);"],
    [
      "a constructor closes a cycle by computed key",
      "class A { constructor(key, wrap) { this[key] = wrap ? [this] : null; } }",
      "new A('a', false); for (let i = 0; i < n; i++) console.log(!new A('b' + i, true));",
    ],
    [
      "a string under construction is dropped by a throw",
      "const bad = { toJSON() { throw 1; }, toString() { throw 2; } };",
      "const list = ['x'.padEnd(n * 1e6), bad]; let sum = 0; for (let i = 0; i < 600; i++) try { i % 2 ? list.join() : JSON.stringify(list); } catch (e) { sum += e; } console.log(sum);",
    ],
    [
      "a failed read has its code",
      "import { readFileSync } from 'node:fs';",
      "for (const path of ['/missing' + n, '/']) try { readFileSync(path, 'utf8'); } catch (e) { console.log(e.code); }",
    ],
  ])("%s", async (_, declarations, body) => {
    await agrees(declarations, body);
  });

  test("small cycles that hold large buffers are collected in time", async () => {
    const { exe } = await build(
      "",
      "for (let i = 0; i < 150; i++) { const o: any = { data: new Float64Array(n * 2e6) }; o.self = o; } console.log('done');",
    );
    // --check never reuses an address, so it would run out of them.
    await run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe);
    expect(await run(exe)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });

  test("the built-ins that the prelude relies on cannot be replaced", async () => {
    const { stderr, exitCode } = await build(
      "Array.prototype.push = () => 0;",
      "console.log(new RegExp(`${n}`).test('2'));",
    );
    expect({ stderr, exitCode }).toEqual({ stderr: "error: unsupported: replacing the built-in push\n", exitCode: 1 });
  });
});
