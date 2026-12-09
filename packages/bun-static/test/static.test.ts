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

/** For programs that allocate more than there are addresses, which --check never reuses. */
async function unchecked(body: string) {
  const { exe } = await build("", body);
  expect(await run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe)).toMatchObject({ stderr: "", exitCode: 0 });
  return exe;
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
    ["unsupported: the host API Proxy", "console.log(new Proxy({}, {}).x);", []],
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
    expect(stderr).toContain("unsupported: the host API Date");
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
    const exe = await unchecked(
      "for (let i = 0; i < 150; i++) { const o: any = { data: new Float64Array(n * 2e6) }; o.self = o; } console.log('done');",
    );
    expect(await run(exe)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });

  test("a cycle that holds another through an acyclic object goes in one collection", async () => {
    const exe = await unchecked(
      `for (let i = 0; i < 20000; i++) {
        const inner: any = { data: new Uint8Array(n * 2000) }; inner.self = inner;
        const outer: any = { list: [inner] }; outer.self = outer;
      }`,
    );
    const { stderr, exitCode } = await run("env", "BUN_STATIC_STATS=1", exe);
    // 80 MB of garbage, and a threshold that stays at 2 MB.
    expect(+/collections: (\d+)/.exec(stderr)![1]).toBeGreaterThan(30);
    expect(exitCode).toBe(0);
  });

  test("the built-ins that the prelude relies on cannot be replaced", async () => {
    const { stderr, exitCode } = await build(
      "Array.prototype.push = () => 0;",
      "console.log(new RegExp(`${n}`).test('2'));",
    );
    expect({ stderr, exitCode }).toEqual({ stderr: "error: unsupported: replacing the built-in push\n", exitCode: 1 });
  });
});

suite("library", () => {
  const ATTEMPT = "const attempt = f => { try { return f(); } catch (e) { return e.name; } };";
  // prettier-ignore
  test.each([
    ["an index of -0", "const dirs = [0, 1, -1], list = ['a', 'b', 'c'];", "const d = -dirs[n - 2]; console.log(d, list[d * 2]);"],
    ["a buffer is constructed once", ATTEMPT, "const b = new ArrayBuffer(n * 8), v = new Uint32Array(b); console.log(attempt(() => ArrayBuffer.call(b, 0)), v.length);"],
    ["views share bytes and keep them alive", "const make = n => new Uint8Array(n * 8).fill(255).subarray(8);", "const v = make(n), f = new Float64Array(v.buffer, 8); console.log([f[0], 'x'][n - 2]); new DataView(v.buffer).setFloat64(8, 1.5, true); console.log(f[0], v.join(), v.byteOffset);"],
    ["own properties of a string", "", "const s = 'a' + n; console.log(Object.hasOwn(s, 'link'), s.hasOwnProperty('1'), s.hasOwnProperty(2));"],
    ["extending Object", "class A extends Object { constructor(public n) { super(); } }", "console.log(new A(n).n, typeof new Object());"],
    ["freezing what is not stored to", "class P { get() { return 1; } }", "Object.freeze(P.prototype); console.log(new P().get(), Object.freeze(/a/).test('a' + n));"],
    ["a store to a sealed object", "const state = Object.seal({ count: 0 });", "state.count += n; console.log(state.count);"],
    ["assigning beside a hidden property", "", "const o = Object.defineProperty({ a: n }, 'id', { value: 1 }); console.log(JSON.stringify(Object.assign(o, { b: 2 })));"],
    ["a backreference that ignores case", "", "console.log(/([\"']).*?\\1/i.test(`'café${n}'`));"],
    ["Object(x) === x", "", "for (const x of [n, 's', [n], null]) console.log(Object(x) === x, x !== Object(x)); console.log(Object(n ? [1] : 's').length);"],
    ["built-ins check their receiver", `${ATTEMPT} const size = Object.getOwnPropertyDescriptor(Map.prototype, 'size').get;`, "for (const f of [size, Symbol.prototype.toString, Number.prototype.valueOf, WeakMap.prototype.has]) console.log(attempt(() => typeof f.call(new Set([n]))));"],
    ["negative indices", "", "const a = []; a[1 - n] = 'x' + n; console.log(a[-1], a.at(-1), a.length, Object.keys(a).join());"],
    ["a reviver and __proto__", "", "console.log(JSON.stringify(JSON.parse(`{\"__proto__\":${n}}`, (k, v) => v)));"],
    ["toPrecision", "", "console.log((n * 1e21).toPrecision(25), (n * -1e-5).toPrecision(100), (n + 0.5).toPrecision(1), (n - 2).toPrecision(3));"],
    ["an enumerable message", "", "console.log(Object.keys(Object.defineProperty(new Error('m' + n), 'message', { enumerable: true })).join());"],
    ["a constructor that returns another object", "function F(x) { if (x instanceof F) return x; this.x = [x]; }", "const a = new F(n); console.log(new F(a) === a, a.x[0]);"],
    ["a variable is read between an append and its store", "function make(n) { let s = 'a' + n; return x => { const next = s + x; const prev = s; s = next; return prev + '>' + next; }; }", "console.log(make(n)('b'));"],
    ["a symbol as an index", "const s = Symbol(), table = new Uint8Array([10, 20, 30]);", "console.log(table[n > 1 ? s : 1]);"],
    ["attributes do not reorder keys", "const o = Object.defineProperty({}, 'a', { value: 1, writable: true, enumerable: true }); o.b = 2;", "console.log(JSON.stringify([o, { a: n, b: n }]));"],
    ["getters that a computed key does not reach", "class Bag { get when() { return new Date(); } put(k) { this[k] = 1; return this; } }", "console.log(JSON.stringify(new Bag().put('k' + n)));"],
    ["weak collections look empty during the build", "const key = {}, map = new WeakMap([[key, 1]]), s = JSON.stringify([map, new WeakSet()]);", "console.log(s, map.get(key));"],
    ["invalid patterns", ATTEMPT, "for (const [p, f] of [['\\\\-', 'u'], ['{', 'u'], ['(?<1>a)', ''], ['(?<=a)*', ''], ['[\\\\-]', 'u']]) console.log(attempt(() => !new RegExp(p + n, f)));"],
    ["built-in modules in any order", "import { EventEmitter } from 'node:events'; import { Readable } from 'node:stream'; import { sep } from 'node:path'; import posix from 'node:path/posix';", "console.log(typeof EventEmitter, typeof Readable, sep, typeof posix);"],
    ["sorting arguments", "const sorted = a => [].join.call([].sort.call(a)); function f() { return sorted(arguments); }", "console.log(f(10, 9, n));"],
    ["a loop whose integer guesses fail", "function f(list, at) { let sum = 0; for (let i = 0; i < 4; i++) sum += (list[at++] * 3) | 0; return sum + ' ' + at; }", "for (const at of [0, 0.5, n, 2 ** 31 - n, -0]) console.log(f([1, n, 2.5, , 2 ** 40], at));"],
    ["every power of two", "", "for (let x = 5e-324; x < Infinity; x *= n) console.log(x);"],
    ["a limit that is not always the length", "", "const a = [new Int32Array(2), new Uint32Array(2), new Int16Array(2), new Uint16Array(2)][n & 3], i = (n + 1) & 7; for (let k = 'length'; ; k = 'byteLength') { if (i < a[k]) console.log(a[i]); if (k === 'byteLength') break; }"],
    ["a host function patched during the build", "Date.now = () => 42;", "console.log(Date.now());"],
    ["a throw between an append and its store", `${ATTEMPT} let s = ''; function add(x, o) { const next = s + x; const {} = o; s = next; }`, "add('a' + n, 1); add('b', 1); attempt(() => add('c', null)); console.log(s);"],
    ["an escaped k without named groups", "", "console.log(/\\k</.test('k<' + n));"],
    ["text", "const tag = (s, x) => s.raw[0] + x + Object.keys(s);", "console.log(decodeURI(encodeURIComponent('é/😀' + n)), `Straße${n}`.toUpperCase(), tag`\\n${n}`, /\\p{L}+/u.exec(n + 'éあ')[0]);"],
  ])("%s", async (_, declarations, body) => {
    await agrees(declarations, body);
  });

  // prettier-ignore
  test.each([
    ["a base constructor that returns an object", "let one; class A { constructor() { if (one) return one; one = this; } } class B extends A {}", "console.log(new B() === new B());"],
    ["a computed store to an accessor or read-only property", "const base = Object.freeze({ a: 1, b: 2, c: 3, d: 4, e: 5 });", "const o = Object.create(base); for (const k of Object.keys(base)) o[k] = n;"],
    ["storing something other than a string in process.env", "", "process.env.X = n;"],
    ["a read-only property", "const a = Object.defineProperty([1], 'x', { value: 1 });", "a.x = n;"],
    ["wrapper objects", "", "console.log(Object(n) instanceof Number);"],
    ["a property that may hide an inherited accessor", "class A { set x(v) {} }", "const a = Object.defineProperty(new A(), 'x', { value: n, writable: true }); a.x = 7; console.log(a.x);"],
    ["listing the keys of an object with accessors and deletions", "const o = { a: 1, get b() { return 2; } };", "delete o['k' + n]; console.log(Object.keys(o).join());"],
    ["this operand of a built-in", "const u = new Uint8Array(new SharedArrayBuffer(8));", "console.log(u.subarray(n).length);"],
    ["a computed name on a typed array", "", "const u = new Uint8Array(1); u['k' + n] = 1; console.log(u['k' + n]);"],
    ["restricting a prototype whose properties are overridden", "class P { f() {} }", "Object.freeze(P.prototype); new P().f = n;"],
    ["changing a read-only property", "const o = Object.seal({ a: 0 });", "o.b = n;"],
  ])("unsupported: %s", async (message, declarations, body) => {
    const { exe } = await build(declarations, body, "--allow-traps");
    expect(await run(exe)).toEqual({ stdout: "", stderr: expect.stringContaining(message), exitCode: 70 });
  });

  test.each([
    ["map", "const key = { n }; for (let i = 0; i < 600; i++) new WeakMap().set(key, new Uint8Array(n * 4e6));"],
    [
      "key",
      "const map = new WeakMap(), kept = {}; map.set(kept, 1); for (let i = 0; i < 600; i++) map.set({ i }, new Uint8Array(n * 4e6)); if (!map.has(kept)) throw 1;",
    ],
    [
      "chain of keys",
      "const parents = new WeakMap(); for (let i = 0; i < 20000; i++) { let p = { data: new Uint8Array(n * 5e5) }; for (let d = 0; d < 4; d++) { const c = { data: null }; parents.set(c, p); p = c; } }",
    ],
  ])("a weak entry goes with its %s", async (_, body) => {
    expect(await run(await unchecked(body))).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  test("NODE_ENV is read at run time", async () => {
    const { exe } = await build("", "console.log(process.env.NODE_ENV);");
    expect(await run("env", "NODE_ENV=other", exe)).toEqual({ stdout: "other\n", stderr: "", exitCode: 0 });
  });

  test("an assigned stack is an ordinary property", async () => {
    await agrees(
      "",
      "const e = Object.assign(new Error(), { stack: 'a' }); e.stack = 'b' + n; console.log(e.stack);",
      "--allow-traps",
    );
  });

  test("a subclass of a typed array is refused whatever its name", async () => {
    const { stderr, exitCode } = await build(
      "class Bytes extends Uint8Array {} const b = new Bytes(2);",
      "console.log(b[n]);",
    );
    expect({ stderr, exitCode }).toEqual({ stderr: "error: unsupported: Bytes\n", exitCode: 1 });
  });

  test("a copy by computed key keeps the type of each field", async () => {
    const copy =
      "class To {} function copy(from) { const to = new To(); for (const k in from) to[k] = from[k]; return to; }";
    expect(await agrees(copy, "console.log(copy({ a: n & 7, b: 's' + n, c: [n], d: null, e: 0.5 }).a);")).toContain(
      ".a [N32] hole | 0..7\n",
    );
  });

  test("--assume-env is checked at startup, and does not swallow a delete", async () => {
    const { exe } = await build(
      "const debug = !!process.env.A_FLAG; delete process.env.GONE;",
      "console.log(debug, process.env.GONE, process.env.KEPT);",
      "--assume-env",
    );
    expect(await run("env", "GONE=1", "KEPT=2", exe)).toEqual({
      stdout: "false undefined 2\n",
      stderr: "",
      exitCode: 0,
    });
    expect(await run("env", "A_FLAG=1", exe)).toEqual({
      stdout: "",
      stderr: "fatal: this program was built for an environment without A_FLAG\n",
      exitCode: 70,
    });
  });
});
