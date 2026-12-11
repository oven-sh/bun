import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const root = join(import.meta.dir, "..");
const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const suite = describe.concurrent.skipIf(!hasTier);
const directory = tempDir("bun-static", {});
afterAll(() => directory[Symbol.dispose]());
let count = 0;

async function run(...cmd: string[]) {
  // Such a build has a brk heap, which the kernel may place among the fixed addresses of the tier.
  if (isASAN) cmd.unshift("setarch", "-R");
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
    ...(await run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe, "--image", "--check", "--explain", ...flags)),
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
  expect(await run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe, "--image")).toMatchObject({
    stderr: "",
    exitCode: 0,
  });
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
    ["a prototype made at run time", "const derive = n => Object.create({ a: 'a' + n, b: [n] });", "const o = derive(n); o.a += '!'; Object.getPrototypeOf(o).b = [7]; console.log(o.a, o.b[0], 'b' in o, Object.getPrototypeOf(o).a, Object.keys(o).join());"],
    ["a constant table keeps its range", "const table = { __proto__: null, a: 1, b: 2, c: 3, d: 4 };", "if (table['k' + n] > 4) new Date();"],
    ["methods defined under computed names", "class A { constructor(public x) {} }", "Object.defineProperty(A.prototype, 'p' + n, { value: () => 1, writable: true }); console.log(new A(n).p2());"],
    ["mixed values sent to a generator", "function* g() { for (;;) console.log(typeof (yield 1)); }", "const it = g(); for (const v of [[n], { a: n }, { b: n }, { c: n }, () => n]) it.next(v);"],
    ["util.types", "const { isMap, isSet, isTypedArray } = process.binding('util'), early = [isTypedArray([]), isSet(new (class extends Set { size() {} })())];", "console.log(early.join(), isTypedArray(new Uint8Array(n)), isMap(new Map()), isMap(Object.create(Map.prototype)), isSet(new Set()), isSet(n));"],
    ["text", "const tag = (s, x) => s.raw[0] + x + Object.keys(s);", "console.log(decodeURI(encodeURIComponent('é/😀' + n)), `Straße${n}`.toUpperCase(), tag`\\n${n}`, /\\p{L}+/u.exec(n + 'éあ')[0]);"],
  ])("%s", async (_, declarations, body) => {
    await agrees(declarations, body);
  });

  // prettier-ignore
  test.each([
    ["a base constructor that returns an object", "let one; class A { constructor() { if (one) return one; one = this; } } class B extends A {}", "console.log(new B() === new B());"],
    ["Object.create with this prototype", "", "console.log(Object.create(new RegExp('a' + n)).lastIndex);"],
    ["restricting a prototype", "", "const p = {}; p['ba'.slice(n - 1)] = 1; Object.freeze(p); Object.create(p).a = 2;"],
    ["a property that may hide an inherited accessor", "class A { set x(v) {} }", "const a = Object.defineProperty(new A(), 'x', { value: n, writable: true }); a.x = 7; console.log(a.x);"],
    ["restricting a prototype whose properties are overridden", "class P { f() {} }", "Object.freeze(P.prototype); new P().f = n;"],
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

suite("fuzz", () => {
  test("a spread follows a field whose new type another field already has", async () => {
    expect(await run(bunExe(), join(root, "test/fuzz.ts"), "231", "1")).toEqual({
      stdout: "0 of 1 failed\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

suite("signatures", () => {
  async function signed(text: string) {
    const path = join(String(directory), `${count++}.sig`);
    await Bun.write(path, text);
    return `--signatures=${path}`;
  }
  const TREE = `class Tree { children = []; constructor(public parent) { parent?.children.push(this); } }
    const leaf = () => new Tree(new Tree(null));`;

  // prettier-ignore
  test.each([
    ["a weak field, whose target lives to the end of the function", "weak Tree.parent", TREE, "const root = new Tree(null), child = new Tree(root); console.log(child.parent.children.length);"],
    ["a weak field that outlives its target unread", "weak Tree.parent", TREE, "const t = leaf(); console.log('parent' in t); t.parent = null; console.log(t.parent);"],
    ["a weak field by computed key", "weak Tree.parent", TREE, "const root = new Tree(null); console.log(new Tree(root)['parent'.slice(n - 2)] === root);"],
    ["a weak field in a loop and a try", "weak Tree.parent", TREE, "for (let i = 0; i < n; i++) try { const root = i ? new Tree(null) : leaf(), child = new Tree(root); console.log(child.parent.children.length); } catch {}"],
    ["types", "type Both = Point | {id} & !array\nin * main\nlist[_]: Both\nf(`a${_}`): number\nlist.none(_): unreached", "function Point() {} Point.prototype = { id: 1 }; const f = s => s < 'b' ? 1 : s;", "const list = [new Point(), { id: n }]; if (!n) list.none(1); console.log(list[0].id, list[1].id, f(`a${n}`), f(`b${n}`), list.none?.(1));"],
    ["an owner that was loaded", "weak Tree.parent", TREE, "const h = { root: new Tree(null) }, { root } = h; h.root = null; const child = new Tree(root); console.log(!root.parent); console.log(!child.parent);"],
    ["an owner assigned in a branch", "weak Tree.parent", TREE, "let root, child; if (n) { root = new Tree(null); child = new Tree(root); } console.log(!child.parent);"],
    ["an indirect owner", "weak Tree.parent", TREE, "const doc = [new Tree(null)], child = new Tree(doc[0]); console.log(doc.length); console.log(!child.parent);"],
    ["an owner across an await", "weak Tree.parent", TREE, "(async () => { const root = new Tree(null), child = new Tree(root); await !root; console.log(!child.parent); })();"],
    ["an owner before an exit", "weak Tree.parent", `${TREE} function serve(root) { const c = new Tree(root); console.log(!c.parent); process.exit(0); }`, "serve(new Tree(null));"],
    ["the closures of built-ins", "weak function.self", "function A(n) { const self = this; this.f = function () { return self; }; this.g = [].join.bind([n]); }", "const a = new A(n); console.log(a.g(), a.f() === a);"],
    ["optional chains", "_.g(_): unreached\no?.f: undefined", "", "const o = n ? null : { f: { g() {} } }; console.log(o?.f.g(1), o?.f);"],
    ["a weak capture", "weak function & @Counter.this", "class Counter { n = 0; add = () => ++this.n; }", "const c = new Counter(), { add } = c; console.log(add(), add());"],
  ])("%s", async (_, rule, declarations, body) => {
    await agrees(declarations, body, await signed(`${rule}\nacyclic`));
  });

  test("the collector frees a weak target, and a copy stores to a weak field", async () => {
    const body = `const kept = new Tree(null);
      for (let i = 0; i < 2e4; i++) { const t = new Tree(null); t.children.push(t); if (i % 5000 === 0) Object.assign(kept, { parent: t }); }`;
    await agrees(TREE, body, await signed("weak Tree.parent"));
  });

  test("a variable lets go of its value when it is assigned", async () => {
    const { exe } = await build(
      TREE,
      "let t = new Tree(null); t = new Tree(t); console.log(!t.parent);",
      await signed("weak Tree.parent"),
    );
    expect(await run(exe)).toMatchObject({ stderr: expect.stringContaining("does not hold"), exitCode: 70 });
  });

  const PAIR = "const root = new Tree(null), child = new Tree(root); console.log(!root);";
  // prettier-ignore
  test.each([
    ["an endless loop", `${PAIR} while (true) if (!child.parent || n++ > 4) fail(child);`],
    ["a finally", `${PAIR} try { if (n) throw 1; } finally { console.log(!child.parent); }`],
    ["a throwing call in a loop", `${PAIR} for (let i = 0; i < n; i++) if (i) fail(child);`],
    ["a repeated var", "for (var i = 0; i < n; i++) { if (i) console.log(!child.parent); var root = new Tree(null), child = new Tree(root); }"],
    ["a throwing call in a branch", "let root = null; if (n) { root = new Tree(null); fail(new Tree(root)); } console.log(!root);"],
    ["a throwing call before an await", `(async () => { ${PAIR} if (n) fail(child); await 0; })().catch(console.log);`],
    ["an async closure", "const make = root => async () => { const c = new Tree(root); console.log(!root); console.log(!c.parent); }; make(new Tree(null))();"],
    ["a rest parameter", "((...args) => { const c = new Tree(args[0]); console.log(args.length); console.log(!c.parent); })(new Tree(null));"],
    ["noHeap around something else", `${PAIR} console.log(noHeap(() => { let s = 0, c; for (let i = 0; i < n; i++) { c = { i }; s += ++c.i; } return s; }));`],
  ])("an owner lasts through %s", async (_, body) => {
    await agrees(`${TREE} function fail(c) { throw c.parent.children.length; }`, `try { ${body} } catch (e) { console.log(e); }`, await signed("weak Tree.parent\nacyclic"));
  });

  test("acyclic leaves the collector out", async () => {
    const { exe } = await build(TREE, "console.log(!leaf());");
    const compile = (...flags: string[]) =>
      run(bunExe(), join(root, "cli.ts"), `${exe}.ts`, "-o", exe, "--image", ...flags);
    expect((await compile()).stdout).toEndWith("cycle collector linked\n");
    expect((await compile(await signed("weak Tree.parent\nacyclic"))).stdout).toEndWith("no collector\n");
    expect(await run(exe)).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
    expect((await compile("--no-collector", await signed("acyclic"))).stderr).toContain("may be part of a cycle");
  });

  test.each([
    ["in * main\nlist[_]: number", "const list = [1, 'a', [], 3]; console.log(new Held(list[n + 1]).x);"],
    ["generic same", "console.log(new Held(same(n > 1 ? 3 : 1)).x, same('s' + n));"],
  ])("%j narrows a field", async (rule, body) => {
    const declarations = `class Held { constructor(public x) {} } function same(x) { if (x === "${"-".repeat(250)}") throw 1; return x; }`;
    expect(await agrees(declarations, body)).not.toContain(".x [i32] 1..3");
    expect(await agrees(declarations, body, await signed(rule))).toContain(".x [i32] 1..3");
  });

  test.each([
    ["n: string", "console.log(n);", "signature 1, `n: string` does not hold"],
    ["console.log(_): unreached", "console.log(n);", "signature 1, `console.log(_): unreached` does not hold"],
    ["weak Tree.parent", "console.log(!leaf().parent);", "signature 1, `weak Tree.parent` does not hold"],
    ["acyclic", "const t = new Tree(null); t.parent = t; process.exit(0);", "`acyclic` does not hold: Tree -> Tree"],
  ])("a false %j stops the program", async (rule, body, message) => {
    const { exe } = await build(TREE, body, await signed(rule));
    expect(await run(exe)).toEqual({ stdout: "", stderr: `fatal: ${message}\n`, exitCode: 70 });
  });

  test.each([
    ["missing: number", "it matches nothing"],
    ["weak Tree.missing", "it matches nothing"],
    ["weak Tree.children", "it can hold Array"],
    ["n: Missing", 'there is no type or function "Missing"'],
    ["weak function.own", "the variable is shared"],
    ["in missing.js", "it matches nothing"],
    ["weak typed.__slot_buffer", "it names an internal slot"],
    ["cyclic", "it is not a rule"],
  ])("%j fails the build", async (rule, message) => {
    const { stderr, exitCode } = await build(
      TREE,
      "const own = { f: () => own }; console.log(n, !leaf(), !own.f());",
      await signed(rule),
    );
    expect(stderr).toStartWith(`error: signature 1, \`${rule}\`: ${message}`);
    expect(exitCode).toBe(1);
  });

  test("build Date.now keeps initialization in the build", async () => {
    await agrees(
      "const start = Date.now(), A = (() => class {})();",
      "console.log(!new A(), Date.now() >= start);",
      await signed("build Date.now"),
    );
  });
});

suite("conformance", () => {
  const SHOW = "function show(f) { try { console.log(JSON.stringify(f())); } catch (e) { console.log(e.name); } }";
  // prettier-ignore
  test.each([
    ["parameters before their initialization", "", ["((a = a) => a)()", "((a = b, b = n) => a)()", "((a, b = a) => b)(n)", "{ const { a = b, b = n } = {}; return a; }"]],
    ["a default does not see the body's variables", "let x = 1; function f(g = () => x) { var x = 2; x++; return [g(), x]; }", ["f()"]],
    ["derived constructors", "class A {} class B extends A { constructor(k) { if (k === 0) this.x = 1; if (k !== 1) super(); if (k === 2) super(); if (k === 3) return 1; } }", [0, 1, 2, 3, 4].map(k => `new B(${k})`)],
    ["a key is converted once", "", ["{ let calls = 0; const o = { a: n }, k = { toString: () => (calls++, 'a') }; o[k] += 1; o[k]++; o[k] &&= 9; return [o, calls]; }"]],
    ["callbacks are checked first", "", ["[].map(n)", "new Map().forEach(n)", "[].sort(null)", "new Promise(n)", "show.bind.call(n)", "[].keys.call(null)"]],
    ["entries are objects", "", ["new Map([n])", "Object.fromEntries(['a' + n])"]],
    ["invalid patterns", "", ["(?i)a", "(?ii:a)", "(?-:a)", "{1}", "a{1}{2}", "(?", "a{", "\\u{41zz}", "\\x1", "[\\d-a]", "\\01"].flatMap(p => ["", "u"].map(f => `!new RegExp(${JSON.stringify(p)}.slice(n - 2), '${f}')`))],
    ["an own __proto__", "const parse = n => JSON.parse(`{\"__proto__\":${n}}`);", ["({ ...parse(n) })", "Object.fromEntries(Object.entries(parse(n)))", "{ const o = parse(n); for (const k in o) o[k] = 5; return o; }"]],
    ["sealed objects", "const a = Object.seal([0]), o = Object.seal({ a: 1 });", ["(a[0] = n, a)", "delete o['k' + n]"]],
    ["defining over what is inherited", "const base = Object.freeze({ k2: 1 });", ["Object.defineProperty(Object.create(base), 'k' + n, { value: 5, enumerable: true })"]],
    ["errors", "function E(m) { this.message = this.stack = m; } E.prototype = Object.create(Error.prototype); class P extends Error { stack = []; }", ["new E(n)", "new P('m')", "Error.prototype.toString.call({})"]],
    ["host prototypes", "import { EventEmitter } from 'node:events'; import { Readable } from 'node:stream';", ["Buffer.prototype instanceof Uint8Array", "Readable.prototype instanceof EventEmitter", "DOMException.prototype instanceof Error"]],
    ["modules at run time", "import { argv } from 'node:process';", ["argv.length", "require('node:path').sep"]],
    ["names", "class A { #m() {} static get name() { throw 1; } f() { return this.#m.name; } }", ["new A().f()"]],
    ["the host", "import { readFileSync } from 'node:fs';", ["process.arch", "{ try { readFileSync('/proc/self/mem', 'utf8'); } catch (e) { return e.code; } }"]],
    ["an offset is converted once", "", ["{ let calls = 0; new DataView(new ArrayBuffer(n)).setInt8({ valueOf: () => calls++ }, n); return calls; }"]],
    ["a key in a generator", "function* g(o, k) { o[k] += 1; yield o; }", ["{ let calls = 0; return [...g({ a: n, b: 9 }, { toString: () => 'ab'[calls++] })]; }"]],
    ["read-only properties", "const a = Object.defineProperty([1], 'x', { value: 1 }), o = Object.seal({ a: 0 }), sealed = Object.seal([3, 1]);", ["a.x = n", "o.b = `${n}x`", "delete Object.freeze(() => n).name", "{ const a = [1]; a[-n] = 5; Object.freeze(a); delete a[-n]; }", "sealed.sort()", "sealed.pop()"]],
    ["closed arrays", "const holey = Object.preventExtensions([1, , 3]), sealed = Object.seal([3, 1, 2]);", ["holey.fill(n)", "sealed.length = n + 1", "sealed.length = n"]],
    ["names that a computed key may spell", "const key = s => s.slice(process.argv.length - 2);", ["[1, 2][key('length')]", "typeof 'a'[key('trim')]", "({})[key('__proto__')] === Object.prototype", "({})[key('toString')]()", "({ a: 1 })[key('hasOwnProperty')]('a')", "new Map([[1, 2]])[key('size')]", "new TypeError()[key('name')]", "(() => n)[key('length')]", "key('push') in []", "{ const o = {}; o[key('__proto__')] = 1; return Object.keys(o).length; }"]],
    ["keys of arrays that are no indices", "const key = s => s.slice(process.argv.length - 2);", ["{ const a = [1]; a[key('x')] = 5; a[n / 4] = 6; a[[0][n]] = 7; a[2 ** 32 + n] = 8; return [a.x, a[0.5], a.undefined, a.length, Object.keys(a)].join(); }", "{ const a = [1, 2]; a[key('length')] = 1; return a.join(); }", "{ const a = []; a[key('push')] = 1; a.push(2); }", "{ const u = new Uint8Array(1), k = [0][n]; u[key('k')] = 300; u[k] = 0.5; u[-1] = 1; return [u[key('k')], u[k], u[-1]].join(); }", "{ const u = new Float64Array(1); u[0] = { valueOf: () => n }; return u[0]; }", "[].length = -n", "delete [][key('length')]", "delete 'ab'[n - 1]"]],
    ["wrapper objects", "const early = new Number(3);", ["Object(n) instanceof Number", "Object(n) + early", "Object.keys(Object('a' + n)).join()", "JSON.stringify([Object(n), Object('s')])", "({}).toString.call(Object(true))", "Number.prototype.toString()", "Number.prototype.toFixed.call(Object('1'))"]],
    ["computed stores that are refused or run code", "const base = Object.freeze({ a: 1, b: 2, c: 3, d: 4, e: 5 }); class S { set x(v) { this.y = v; } }", ["{ const o = Object.create(base); for (const k of Object.keys(base)) o[k] = `${n}x`; }", "Object.assign(/a/g, { lastIndex: n }).lastIndex", "Object.assign(new S(), { x: n }).y", "Object.assign(Object.preventExtensions({ n }), { z: `${n}x` })", "{ const p = { a: n }, o = Object.create(p); let s = ''; for (const k in o) s += o[k]; return s; }"]],
    ["descriptors", "class G { get x() { return 4; } }", ["Object.getOwnPropertyDescriptor(G.prototype, 'x').get.call()", "Object.getOwnPropertyDescriptor({ get a() { return n; } }, 'a').get()", "JSON.stringify(Object.getOwnPropertyDescriptors(a => n))", "Object.getOwnPropertyNames(/a/).join()", "((a, b) => n).bind(0, 1).length", "{ function F() { this.n = n; } return new F().constructor === F; }"]],
    ["the last match and indices", "", ["/(a)(b)/.test(n + 'abc') && RegExp.$2 + RegExp.rightContext", "/(?<x>b)/d.exec(n + 'b').indices.groups.x.join()"]],
    ["accessors among other keys", "const o = { a: 1, get b() { return 2; }, c: 3 }, like = { get 0() { return 'x'; } };", ["(delete o[n], Object.keys(o).join())", "like[n - 2]"]],
    ["an iterable is taken apart step by step", "", ["{ let a = 0, b = 0; try { [a, b] = (function* () { yield n; throw 0; })(); } catch {} return a + ',' + b; }", "{ const [, x, ...y] = new Set([0, 1, n, 3]); return x + ':' + y; }"]],
    ["messages", "const said = f => { try { f(); } catch (e) { return e.message; } }, o = { a: null };", ["said(() => o.a.b)", "said(() => o.z.b())", "said(() => o.f(n))", "{ const a = [n]; a.push([a, 1]); return a.join(); }"]],
    ["stack overflow", "const down = o => (o.k < 0 ? 0 : down({ k: o.k + 1, s: `${o.k}x` }) + o.s.length);", ["down({ k: n, s: '' })"]],
    ["in on a closure", "", ["'name,length'.slice(n - 2).split(',').map(k => k in (() => n))"]],
    ["buffers", "class B extends ArrayBuffer {}", ["new B(n).byteLength", "new Float64Array(1).fill({ valueOf: () => n })[0]"]],
  ])("%s", async (_, declarations, expressions) => {
    await agrees(declarations + SHOW, expressions.map(e => `show(() => ${e});`).join("\n"));
  });

  // prettier-ignore
  test.each([
    ["an array method on something else", "[].pop.call({ length: NaN });"],
    ["require.cache", "console.log(typeof require.cache, require('node:path').sep);"],
    ["extending Promise", "Promise.resolve.call(main, n);"],
    ["changing a built-in object", "Promise.resolve().then = n;"],
  ])("unsupported: %s", async (message, body) => {
    const { exe } = await build("", body, "--allow-traps");
    expect(await run(exe)).toEqual({ stdout: "", stderr: expect.stringContaining(message), exitCode: 70 });
  });
});

suite("tiers", () => {
  async function executable(source: string, ...flags: string[]) {
    const exe = join(String(directory), `${count++}`);
    await Bun.write(`${exe}.js`, `const n = process.argv.length;\n${source}`);
    return { exe, ...(await run(bunExe(), join(root, "cli.ts"), `${exe}.js`, "-o", exe, ...flags)) };
  }
  const traced = (...cmd: string[]) => run("env", "BUN_STATIC_STATS=1", ...cmd);
  const STATIC = "cycle collections: 0\n";
  const RARE = `console.log("once");
    if (n > 2) console.log(new URL("/b", "http://a").href);
    console.log(n);`;

  test("a rare path runs in the engine, and the program goes on", async () => {
    const { exe, stderr } = await executable(RARE);
    expect(stderr).toBe("");
    expect(await traced(exe)).toEqual({ stdout: "once\n2\n", stderr: STATIC, exitCode: 0 });
    expect(await traced(exe, "rare")).toEqual({
      stdout: "once\nhttp://a/b\n3\n",
      stderr: "starting the engine\n",
      exitCode: 0,
    });
    expect((await run("env", "BUN_BE_BUN=1", exe, "-p", "1 + 4")).stdout).toBe("5\n");
  });

  const POINT =
    "class P { #z = 1; constructor(x) { this.x = x; } get twice() { return 2 * this.x; } add(k) { return this.x + k + this.#z; } }";
  // A static member is what keeps a class out of the static tier.
  const MOVED = "class M { static m; }";
  // prettier-ignore
  test.each([
    ["BigInt", 0, "const b = 2n ** BigInt(32 * n); let c = -b; c++; log(b, c, b - b ? 1 : 0, b === 1n << 64n, b > 1, new Set([b, b * 1n]).size, typeof b, b.toString(16), Number(b)); try { b + n; } catch (e) { log(e.name); }"],
    ["64-bit stores", 0, "const v = new DataView(new ArrayBuffer(8)); for (const x of [BigInt(n), -5n, 2n ** 70n - 3n]) for (const little of [false, true]) v.setBigInt64(0, x, little), log(new Uint8Array(v.buffer).join());"],
    ["arrays in native code", 0, "import { spawnSync } from 'node:child_process'; import { parseArgs, styleText } from 'node:util'; const list = ['-v', `${n}`]; log(Bun.YAML.stringify({ list }), new Blob(list).size, new Bun.CookieMap([list]).get('-v'), parseArgs({ args: list, strict: false }), `${spawnSync('echo', list).stdout}`, styleText(['red', 'bold'], 'a', { validateStream: false }), (await new Bun.Archive({ a: '', b: '', c: '' }).files(['a', 'b'])).size);"],
    ["array operations", 1, "const all = [[n, 1], [, 'a', {}], [], Object.assign([1], { x: 2 })]; function f(a) { class A { static s = 1; } const o = []; for (const k in a) { o.push(k); if (k == '0') a.push(9); } for (const v of a) o.push(v); const [p, ...q] = a; a[5] = 1; a.unshift(7); a.splice(1, 1, 's', 't'); a.reverse(); a.length = 6; delete a[2]; return JSON.stringify([ o, p, q, a, [0].concat(a), [a].flat(), a.map(x => [x]), a.slice(1), a.indexOf(1), a.includes(undefined), a.join(), '' + a, Object.keys(a), Object.entries(a), { ...a }, [...a], Array.from(a), Math.max.apply( 0, a.filter(x => x > 0), ), new Set(a).size, [...new Uint8Array(a)], a.toSorted(), a.with(0, 1), a.toReversed(), a.at(-1), a.fill(3, 4), a.copyWithin(0, 4), a.sort(), a.pop(), a.shift(), 2 in a, 9 in a, Object.isFrozen(Object.freeze(a)), Reflect.set(a, 0, 1), Object.create(a)[0], A.s, ]); } for (const a of all) log(f(a), a.length);"],
    ["arrays and the collector", 0, "let t = 0; for (let i = 0; i < 300; i++) { t += Buffer.concat([Buffer.from('a' + i), Uint8Array.of(n)]).length + new Blob(['' + i, 'b']).size; if (i % 100 == 0) Bun.gc(true); } log( t, await new Response(async function* () { yield 'a' + n; }).text(), );"],
    ["an array that grows meanwhile", 1, "const l = [Buffer.from('a')]; const add = [() => l.push(Buffer.from('b'))]; function f(a) { class A { static s = 1; } add[0](); const x = '' + Buffer.concat(a); add[0](); return x + Buffer.concat(l) + A.s; } log(f(l));"],
    ["errors of readFileSync", 0, "import fs from 'node:fs'; for (const p of ['/nope', '/tmp', '/etc/passwd/x']) try { fs.readFileSync(p, 'utf8'); } catch (e) { log(e.message, e.code, e.errno, e.syscall, e.path, Object.keys(e).join()); }"],
    ["closing in a pattern, and fromAsync", 0, "function* g() { try { yield undefined; yield 2; } finally { log('closed'); } } try { const [{ a }] = g(); } catch (e) { log(e.name); } log(await Array.fromAsync({ length: 2 }, (_, i) => Promise.resolve(i * n)));"],
    ["lists of buffers", 0, "import fs from 'node:fs'; import { Console } from 'node:console'; fs.writevSync(1, [Buffer.from('a' + n)]); new Console(process.stdout).info([n]);"],
    ["own properties that are no fields", 0, "const get = (o, k) => (Object.hasOwn(o, k) ? o[k] : 'none'); function make(x) { return function f(a) { return x; }; } const keys = 'length,name,lastIndex,prototype'.split(',', 2 * n); for (const k of keys.slice(0, 3)) log(get([1, n], k), get('abc', k), get(make(n), k), get(/a/g, k)); log(keys[3] in make(n));"],
    ["an heir of String.prototype", 0, "function Safe(x) { this.val = x; } log(JSON.stringify(Object.assign(Object.create(String.prototype), new Safe(n))), JSON.stringify(Object(n)));"],
    ["names on an array", 1, `function f(a) { ${MOVED} a.foo = 5; a[-1] = 6; Object.assign(a, { z: 1 }); return Reflect.set(a, 'q', 1); } const a = [n]; log(f(a), a.foo, Object.keys(a));`],
    ["sealing a getter", 1, `function f(o) { ${MOVED} return Object.isSealed(Object.seal(o)) && (o.y = 7) + o.x; } log(f({ a: n, get x() { return this.a; }, set y(v) { this.a = v; } }));`],
    ["deleting from a closed object", 1, `function f(o) { ${MOVED} return Object.keys(Object.preventExtensions(o)).join() + ('a' in o); } const o = { a: n, b: 1 }, l = [1, n]; log(f(o), f(l)); delete o.a; l.pop(); log(f(o), f(l));`],
    ["apply after a push", 1, `function f(a, add) { ${MOVED} add(11); return Math.max.apply(0, a); } const a = [n]; log(f(a, x => a.push(x)));`],
    ["borrowed array methods", 0, "const { forEach, concat, reduce } = Array.prototype; const l = { 0: n, 1: 3, length: 2, forEach, concat, reduce }; l.forEach((x, i, o) => { o[i] = x * 2; }); log(l[0], l.concat([1]).length, l.reduce((a, b, _, o) => a + b + (o === l)));"],
    ["a target that throws", 0, "function* g() { try { yield 1; } finally { log('closed'); } } const o = Object.freeze({ a: n }); try { [o.a] = g(); } catch { log('caught'); }"],
    ["a getter that deletes", 0, "log(Object.entries({ get a() { delete this.b; return 1; }, b: n, c: 3 }).join());"],
    ["a closed typed array", 0, "const u = Object.preventExtensions(new Uint8Array(n)); u[0] = u[5] = 1; log(u.join());"],
    ["callbacks that call what they are given", 0, "import net from 'node:net'; const say = (...a) => log(...a); const s = net.createServer(c => c.pipe(c)).listen({ port: 0 }, () => { const c = net.connect({ port: s.address().port }, () => c.end(Uint8Array.of(65))); c.on('data', d => { say(d); s.close(); }); });"],
    ["names on a typed array", 0, "const u = new Uint8Array(1), k = [0][n]; u[k] = 'hello world ' + n; const v = u[k]; u[k] = 'other thing ' + n; log(v); u['  undefined'.slice(n)] = { a: n, valueOf: () => 1 }; log('v=' + u[k]);"],
    ["two spellings of one key", 0, "const a = ['s' + n], k = [0][n]; a[n / 8] = 't'; a['0.5'] = { n }; a.undefined = { n }; a['-1'] = [n]; log('' + a[n / 4], '' + a[k], '' + a[1 - n]); Object.assign(a, { 1.5: { n }, null: { n } }); log('' + a[3 / n], '' + a[n ? null : 0]);"],
    ["describing what a closure does not store", 0, "function make(x) { return function f() { return x; }; } log(Object.getOwnPropertyDescriptor(make(n), '  prototype'.slice(n)).value?.length);"],
    ["for-in after an empty array", 1, `function f(a) { ${MOVED} let s = ''; for (const k in a) s += k; return s; } log(f([]), f(Object.assign([], { x: n })));`],
    ["appending to a frozen string", 0, "const o = Object.freeze({ s: 'abc' + n }); function f(o) { o.s += 'x'; } try { f(o); } catch {} log(o.s);"],
    ["splicing a sealed array", 0, "const a = Object.seal([1, n, 3]); log(a.splice(0, 1, 9).join(), a.join());"],
    ["returning from inside a pattern", 0, "function* g() { try { yield; } finally { log('closed'); } } function* h() { const [a = yield] = g(); } const i = h(); i.next(); i.return(n);"],
    ["walking __proto__", 0, "let c = 0; for (let o = [n]; o && c < 100; o = o['  __proto__'.slice(n)]) c++, log(typeof o, '' + { n }['  __proto__'.slice(n)]);"],
    ["constructing a bound function", 1, "function P(x) { this.x = x; } function f() { return new (P.bind(null, n))().x; } log(f());"],
    ["a rest list that grows", 0, "function f(steps, ...rest) { return steps ? f(steps - 1, ...rest, steps) : [...rest].join(); } for (const k of [11, 12, 13, 40]) log(f(k + n));"],
    ["require in moved code", 1, `import { argv } from 'node:process'; function f() { ${MOVED} return require('node:path').basename('/a/b' + argv.length); } log(f());`],
    ["a generator that resumes itself", 0, "function* g() { try { it.next(); } catch (e) { log(e.message); } yield n; throw 1; } const it = g(); log(it.next().value); try { it.next(); } catch {} log(it.next().done, it.return(n).value); const h = (function* () { for (const m of ['return', 'throw']) try { h[m](); } catch (e) { log(e.name); } })(); log(h.next().done, h.next().done);"],
    ["instanceof a bound function", 0, "class A {} const B = A.bind(null, n); log(new A() instanceof B, {} instanceof B.bind());"],
    ["numeric names on a typed array", 0, "const u = new Uint8Array(1); for (const k of '0.5,-0,NaN,1e3,x'.split(',', 3 * n)) u[k] = 7, log(u[k], k in u); u.undefined = 3; log(u[[0][n]]); try { Object.freeze(u); } catch (e) { log(e.message); }"],
    ["a number in process.env", 0, "process.env.MADE_UP = n; log(typeof process.env.MADE_UP, process.env.MADE_UP);"],
    ["an error of the engine as an event", 0, "import fs from 'node:fs'; import EventEmitter from 'node:events'; try { try { fs.statSync('/nope' + n); } catch (e) { new EventEmitter().emit('error', e); } } catch (e) { log(e.code); }"],
    ["lists of locales", 0, "log('i'.repeat(n).toLocaleUpperCase(Intl.getCanonicalLocales(['tr', 'en'])), 'i'.toLocaleUpperCase([new Intl.Locale('tr')]), JSON.stringify(String.fromCharCode(0xd800 + n)));"],
    ["an array keyed by timestamps", 0, "const a = []; for (const t of '1700000000,5,900000000'.split(',', 2 * n)) a[+t] = t; const o = { a }; for (const k in o.a) log(k, o.a[k]);"],
    ["a hash that the engine gets", 0, "import { createHash } from 'node:crypto'; log(createHash('md5').update('a' + n).copy().digest('hex'));"],
    ["a static Buffer as a typed array", 0, "import { gzipSync } from 'node:zlib'; const b = new Buffer.alloc(40 * n, 7); b.set(gzipSync('a'), 1); log(Uint8Array.prototype.subarray.call(b, 1, 3), Uint8Array.prototype.slice.call(b, 0, 2));"],
    ["the timing of events.once", 0, "import E, { once } from 'node:events'; const e = new E(); let state = n; (async () => (await once(e, 'x'), log(state)))(); e.emit('x'); for (let i = 0; i < 9; i++) await state++;"],
    ["dates", 0, "const d = new Date(Date.UTC(2000, n)); d.setUTCDate(40); log(JSON.stringify([d]), d - 1, d, d instanceof Date);"],
    ["printing", 0, `class P { constructor(x) { this.x = x; } get twice() {} add() {} } const o = { p: new P(n), m: new Map([[1, [n]]]), s: new Set([n]), r: /a/g, t: new Uint8Array(n) }; o.o = o; log(o); log("%d!", n);`],
    ["shared bytes", 0, "const a = new Uint8Array(8); new TextEncoder().encodeInto('h' + n, a.subarray(1)); new DataView(a.buffer).setFloat16(4, n); log(a.join(), new TextDecoder().decode(a.slice(1, 3)));"],
    ["buffers", 0, "const b = Buffer.from('é' + n); b.subarray(2)[0]++; log(b, b.toString('hex'), b.indexOf('3'), Buffer.concat([b, b]).length, b.byteOffset >= 0, JSON.stringify(b), b.map(x => x + 1).join(), Buffer.isBuffer(b), {}.toString.call(b));"],
    ["the event loop", 0, "setTimeout(async x => { log(x.n, await Bun.sleep(0)); process.exitCode = 3; }, 0, { n }); Promise.resolve().then(() => log('a')).then(() => log('b')); process.on('exit', code => log(code));"],
    ["promises both ways", 0, "Promise.allSettled([(async () => n)(), Promise.reject(n)]).then(all => log(JSON.stringify(all)));"],
    ["an uncaught error", 0, "setTimeout(() => { throw new Error('x'); }, 0);"],
    ["symbols", 0, "const s = Symbol('s' + n), p = new Proxy({ [s]: n }, {}); log(p[s], Reflect.ownKeys(p)[0] === s, Symbol.for('k' + n) === Symbol.for('k2'));"],
    ["a key that Object.prototype has", 0, "const counts = {}; for (const w of ('a constructor a' + n).split(' ')) counts[w] = (counts[w] || 0) + 1; log(JSON.stringify(counts));"],
    ["patterns", 0, "log('aé1'.replace(new RegExp('(\\\\p{L}){' + n + '}', 'gu'), '$1'), /b/d.exec('ab').indices[0][0]);"],
    ["accessors at run time", 0, "const o = {}; let v = n; Object.defineProperty(o, 'a', { get: () => v, set(x) { v = 2 * x; }, enumerable: true }); o.a++; log(o.a, JSON.stringify({ ...o }));"],
    ["classes at run time", 0, "function f(k) { class C { x = k; get y() { return k++; } copy() { return new C(); } } return new C(); } log(f(n).y, f(5).copy().x);"],
    ["a function that changes its surroundings", 1, `${POINT} function outer(p) { let calls = 0; const f = q => { ${MOVED} calls++; q.x = "4"; q.list = [q.twice, q.add(1)]; return q; }; return [f(p) === p, p.x, p.list.join(), calls, f(p) instanceof P]; } log(...outer(new P(n)));`],
    ["arrays and maps behind wrappers", 1, `function f(a, m) { ${MOVED} a.push(...m.keys()); a.reverse().pop(); m.set("z", m.size); } const a = [n, 1], m = new Map([["k", n]]); f(a, m); log(a.join(), m.get("z"));`],
    ["exceptions both ways", 1, `function f(g) { ${MOVED} try { g(); } finally { log("finally"); } null.x; } const mine = new RangeError("r"); for (const g of [() => { throw mine; }, () => {}]) try { f(g); } catch (e) { log(e === mine, e instanceof TypeError, e.constructor === TypeError); }`],
    ["recursion through both tiers", 1, `function f(g) { ${MOVED} return g(g) + 1; } try { f(g => f(g)); } catch (e) { log(e.name); } log(f(() => n));`],
    ["async generators", 0, "async function* g() { yield n; yield 3; } async function sum() { let s = 0; for await (const x of g()) s += x; return s; } sum().then(log);"],
    ["node:events", 0, "import { EventEmitter } from 'node:events'; const e = new EventEmitter(); e.on('a', x => log(x)); e.emit('a', n); log('_eventsCount' in process);"],
    ["groups after what only the engine can match", 0, "const r = new RegExp('(\\\\p{L}+)[ (](?<d>\\\\d{' + n + '})(?<!x)', 'u'); log('é 12'.replace(r, '$2 $1'), r.exec('é 12').groups.d); try { new RegExp('\\\\p{L}(' + n, 'u'); } catch (e) { log(e.name); }"],
    ["a detached method", 1, "function mk(k) { class C { m(x) { return k + x; } } return new C(); } log([1, 2].map(mk(n).m).join(), mk(1).m.call(mk(2), 0));"],
    ["printers that the engine calls", 1, `import util, { inspect } from "node:util"; function f(o) { ${MOVED} return [inspect(o), util.format("%o", o), structuredClone(o).n].join(); } log(f({ n })); Bun.sleep(0).then(() => ({ n })).then(log);`],
    ["a static key in the engine's WeakMap", 1, `function f(o) { ${MOVED} return new WeakMap([[o, 1]]); } const o = { n }, m = f(o); setTimeout(() => (Bun.gc(true), log(m.get(o))), 0);`],
    ["a handler of uncaught errors", 0, "class E extends Error { code = 'X'; } process.on('uncaughtException', e => log(e.code, e instanceof E)); throw new E('x');"],
    ["methods of collections that only the engine has", 0, "const m = new Map(); log([...new Set([1, n]).union(new Set([n, 3]))].join(), m.getOrInsert(1, n), m.getOrInsertComputed(1, () => 0), m.size);"],
    ["node:assert", 0, "import assert from 'node:assert'; class E extends Error {} assert.throws(() => { throw new E('x' + n); }, E); assert.deepStrictEqual({ a: [n] }, { a: [2] }); try { assert.deepEqual([n], [1]); } catch (e) { log(e.code); }"],
    ["printing a long list and a promise", 0, "let list = null; for (let v = 0; v < 20000 * n; v++) list = { v, next: list }; log(list, Promise.resolve(n));"],
    ["the clock and the indentation", 1, `function f() { ${MOVED} return performance.now(); } const before = performance.now(); console.group("g"); log(f() >= before);`],
    ["an overflow while calling the engine", 0, "const u = new URL('a:b'), t = new Uint8Array(1); function down(k) { try { down(k + 1); } catch { crypto.getRandomValues(t); } } down(n); log(u.href);"],
    ["a template for the engine", 0, "log(await Bun.$`echo hi ${n}`.text());"],
    ["a rejection that is handled late", 1, `function f(p) { ${MOVED} } const p = (async () => { throw new Error('y'); })(); f(p); await null; await null; try { await p; } catch { log('caught'); }`],
    ["an error after a top-level await", 0, "process.on('unhandledRejection', () => log('wrong')); await null; throw new Error('x');"],
    ["a built-in as a key", 0, "const names = new Map([[TypeError, 'type'], [Object, 'object']]); try { new URL('' + n); } catch (e) { log(names.get(e.constructor)); }"],
    ["a date that changes", 1, `const d = new Date(0); function f() { ${MOVED} return d.getTime(); } log(f()); d.setTime(n); log(f());`],
    ["objects that convert to BigInts", 0, "class M { constructor(c) { this.c = c; } valueOf() { return this.c; } } const o = new M(BigInt(n)); log(o < new M(10n), o * o);"],
    ["custom inspectors", 1, "import util from 'node:util'; class A { x = { n }; [Symbol.for('nodejs.util.inspect.custom')](d, o, inspect) { return util.inspect(this.x) + inspect(this.x); } } log([new A(), new A()]);"],
    ["type tests in moved code", 1, `function f(e) { ${MOVED} return [Error.isError(e), Object.prototype.toString.call(e)].join(); } log(f(new Error("y" + n)));`],
    ["requests to an async generator", 0, "async function* g() { try { log(yield n); yield* [Promise.resolve(3)]; } finally { await 0; log('end'); } } const it = g(); [it.next(), it.next('s'), it.return(7), it.next(), it.throw(8)].forEach((p, k) => p.then(r => log(k, r.value, r.done), e => log(k, e))); for await (const x of [1, Promise.resolve(2), 3, 4, 5]) log('x', x); for await (const x of g()) break;"],
    ["a built-in method under a computed key", 1, "function call(name) { return 'ab'[name](); } log(call('toUpperCase'.slice(n - 2)));"],
    ["accessors and sealing through a proxy", 2, `${POINT} const p = new Proxy(new P(n), {}), list = [n]; Object.seal(p); Object.freeze(new Proxy(list, {})); log(p.twice, Reflect.set(p, "y", 1), Object.isFrozen(list), new Proxy({ n }, {}));`],
    ["many objects of the engine", 0, "const kept = new URL('http://kept'); let s = 0; for (let i = 0; i < 1500 * n; i++) s += new URL('http://a/' + i).href.length; log(s, kept.host);"],
  ])("with the engine: %s", async (_, moved, body) => {
    const { exe, stdout, stderr } = await executable(`console.log("once");\n${body.replace(/\blog\b/g, "console.log")}`, "--check");
    expect(stderr).toBe("");
    expect(stdout.split("runs in AOT").length - 1).toBe(moved);
    const expected = await run(bunExe(), `${exe}.js`);
    expect(await run(exe)).toEqual({ ...expected, stderr: expected.stderr && expect.stringContaining("error: x") });
    // With a debug build, each of these is almost 2 GB.
    await Bun.file(exe).delete();
  });

  test.each([
    "const a = ['x'], t = 850000000 * n; a[t] = 'late' + n; a[t / 2] = 'early'; a[`${t + 1}`] = 'text'; a.name = 1; log(a.length, a[t], a[t - 1], t in a, Object.entries(a).join()); delete a[t + 1]; for (const k in a) log(k, a[k]); a.length = t; log(a.length, a[t], Object.keys(a).join()); a.length = n; a.push(1); log(a.join(), a[t / 2], new Array(t * 2).length);",
    "const a = [11]; a[850000000 * n] = 22; for (let i = 0; i < 4; i++) if (i < a.length) log(a[i]); const j = (n * 5000) & 0xffff; if (j < a.length) a[j] = 3.5; log(Object.getOwnPropertyNames(a).join());",
  ])("with the sparse rule: %#", async body => {
    using files = tempDir("bun-static-sparse", { "rules.sig": "sparse" });
    const { exe, stderr } = await executable(
      body.replace(/\blog\b/g, "console.log"),
      "--check",
      `--signatures=${files}/rules.sig`,
    );
    expect(stderr).toBe("");
    expect(await run(exe)).toEqual(await run(bunExe(), `${exe}.js`));
    await Bun.file(exe).delete();
  });

  test.each([
    [
      "more buffers in one turn than the heap holds",
      "let at; for (let i = 0; i < 50; i++) at = Buffer.alloc(n << 25).indexOf(0); console.log(at + n);",
      [],
    ],
    [
      "an encoder of the build needs no engine",
      `import { echo } from ${JSON.stringify(join(import.meta.dir, "hosts/echo.js"))}; console.log(echo("" + n));`,
      [STATIC],
    ],
  ])("%s", async (_, source, [stats]) => {
    const { exe } = await executable(source);
    expect(await traced(exe)).toEqual({
      stdout: "2\n",
      stderr: stats ?? expect.stringContaining("starting the engine"),
      exitCode: 0,
    });
    await Bun.file(exe).delete();
  });

  const fixture = (name: string) => JSON.stringify(join(import.meta.dir, "hosts", name));
  test.each(["buffer", "date", "events", "path"])("random input to a host API: %s", async name => {
    const { exe, stderr } = await executable(`import ${fixture(`${name}.js`)};`, "--check");
    expect(stderr).toBe("");
    const zone = ["env", "TZ=America/New_York"];
    expect(await run(...zone, exe)).toEqual(await run(...zone, bunExe(), `${exe}.js`));
    await Bun.file(exe).delete();
  });

  // prettier-ignore
  test.each([
    ["classes stay static", "const count = process.argv.length; let mode = 'quiet'; if (process.env.PATH) mode = 'loud'; const settings = { mode }; class A { static made = 0; say() { return count + settings.mode + ++A.made; } } module.exports = () => new A().say();", "--strict"],
    ["an object that changes later", "const list = [1]; const before = process.argv.length + list.length; list.push(2); module.exports = () => before;", "--check"],
    ["a function as an object", "function api() {} const c = Object.assign(api, { debug: !!process.env.PATH }); const seen = api.debug; module.exports = () => `${seen} ${c === api}`;", "--check"],
    ["a global that changes later", "const debug = process.env.MADE_UP || globalThis.LATER; globalThis.LATER = true; module.exports = () => debug;", "--check"],
    ["a later store through a pattern", "let mode = 'quiet'; if (process.env.PATH) mode = 'loud'; [mode] = ['quiet']; module.exports = () => mode;", "--check"],
    ["a built-in that is replaced later", "const id = Math.random(); Math.random = () => 7; module.exports = () => id < 1;", "--check"],
    ["a failure that is caught", "function load() { try { return require('./inner.cjs'); } catch { return () => 'fallback'; } } module.exports = load();", "--check"],
  ])("a dependency that reads the host while it initializes: %s", async (_, source, flag) => {
    using files = tempDir("bun-static-dependency", {
      "dependency.cjs": source,
      "inner.cjs": "const text = require('fs').readFileSync('/nonexistent', 'utf8'); module.exports = () => text;",
    });
    const { exe } = await executable(`import f from ${JSON.stringify(join(String(files), "dependency.cjs"))}; console.log(f());`, flag);
    expect(await run(exe)).toEqual({ stdout: (await run(bunExe(), `${exe}.js`)).stdout, stderr: "", exitCode: 0 });
    await Bun.file(exe).delete();
  });

  test.each([
    "process.env.MADE_UP = `${n}`; console.log(Bun.env.MADE_UP);",
    "process.env.TZ = 'Etc/GMT-' + n; console.log(new Date(0).getHours());",
    "import E, { setMaxListeners } from 'node:events'; setMaxListeners(n); console.log(new E().getMaxListeners());",
    "Array.prototype.x = n; console.log([].x);",
    "console.log(new Error().stack.includes(' at ') * n);",
    "const e = new Error(); e.stack = e.stack.split('\\n')[1].trim(); console.log(n);",
    "import { AsyncLocalStorage } from 'node:async_hooks'; const s = new AsyncLocalStorage(); s.run(n, async () => console.log(await 0 + s.getStore()));",
    `function install(root) { ${MOVED} root.answer = n; } install(globalThis); console.log(globalThis.answer);`,
    "const a = new Uint8Array(n); console.log(a.buffer.transfer().byteLength + a.length);",
    "const b = new Uint8Array(1); b.tag = n; console.log(new Proxy(b, {}).tag);",
    "const s = Object('a' + n); s.tag = n; console.log(new Proxy(s, {}).tag);",
    "const a = Object.preventExtensions([n, 2]); Reflect.defineProperty(a, 0, { writable: false }); a[1] = 9; console.log(a[0]);",
    "function make(x) { return function F() { this.x = x; }; } const F = make(n); console.log(Object.getPrototypeOf(new F()).constructor === F && n);",
    "const o = { n }; new Proxy(Object, {}).setPrototypeOf(o, null); console.log(o.n);",
    "const o = { n }; Object.setPrototypeOf(new Proxy(o, {}), null); console.log(o.n);",
    "const o = { n }; new Proxy(o, {}).__proto__ = null; console.log(o.n);",
    `function f(o) { ${MOVED} return require('node:util').inspect(o)[5]; } console.log(f({ n }));`,
    "console.log(require('  node:path'.slice(n)).sep.length * n);",
    "Object.defineProperty(process, 'answer', { get: () => n }); console.log(process.answer);",
    "const o = { n }; console.log(new WeakRef(o).deref().n);",
    "const d = new Date(0); d.tag = n; console.log(new Proxy(d, {}).tag);",
  ])("what cannot be split is compiled with AOT: %s", async source => {
    const { exe, stderr } = await executable(source);
    expect(stderr).toStartWith("note: compiled with AOT");
    expect(await traced(exe)).toEqual({ stdout: "2\n", stderr: "", exitCode: 0 });
  });

  test("--strict makes a use of the engine an error", async () => {
    const { exe, stderr, exitCode } = await executable(RARE, "--strict");
    expect(stderr).toStartWith("error: unsupported:");
    expect(await Bun.file(exe).exists()).toBe(false);
    expect(exitCode).toBe(1);
  });

  test("--strict has nothing to fall back to at run time", async () => {
    const { exe } = await executable(RARE, "--strict", "--allow-traps");
    expect(await traced(exe)).toEqual({ stdout: "once\n2\n", stderr: STATIC, exitCode: 0 });
    expect(await run(exe, "rare")).toMatchObject({ stdout: "once\n", exitCode: 70 });
  });

  test("both tiers see the environment of the run", async () => {
    const { exe } = await executable(
      `console.log(process.env.NODE_ENV, n > 2 ? new Function("return 1")() : 0);`,
      "--allow-traps",
    );
    expect((await run("env", "NODE_ENV=staging", exe)).stdout).toBe("staging 0\n");
    expect((await run("env", "NODE_ENV=staging", exe, "rare")).stdout).toBe("staging 1\n");
  });

  test("a bad signature file is no reason to fall back", async () => {
    await Bun.write(`${directory}/bad.sig`, "garbage here");
    expect(await executable("", "--signatures", `${directory}/bad.sig`)).toMatchObject({
      stderr: expect.stringContaining("it is not a rule"),
      exitCode: 1,
    });
  });

  test.each(["--strict", "--allow-traps"])(
    "what an executable built with %s compiles is its own program",
    async flag => {
      const { exe } = await executable(`console.log(6, n${flag === "--strict" ? "" : ", new URL('a:b')"});`, flag);
      await Bun.write(`${exe}.js`, "const n = process.argv.length;\nconsole.log(7, n);");
      await run("env", "BUN_BE_BUN=1", exe, "compile", `${exe}.js`, "--outfile", `${exe}.next`);
      expect(await run(`${exe}.next`)).toEqual({ stdout: "7 2\n", stderr: "", exitCode: 0 });
    },
  );

  test("arguments on the stack", async () => {
    const names = Array.from({ length: 24 }, (_, n) => `a${n}`);
    const values = names.map((_, n) => [`n + ${n}`, `n / ${n + 2}`, `n > ${n}`, `n * 1.${n}`][n % 4]);
    await agrees(
      `function f(k, ${names}) { return k ? f(k - 1, ${names}) + k : [${names}].join(); }`,
      `console.log(f(n, ${values}));`,
    );
  });
});
