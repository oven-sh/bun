import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const CLI = join(import.meta.dir, "../cli.ts");
const fixture = (name: string) => readFileSync(join(import.meta.dir, "annotations", name), "utf8");

function project(files: Record<string, string>) {
  const directory = tempDir("bun-static-annotations", files);
  async function run(env: object, ...cmd: string[]) {
    if (isASAN) cmd.unshift("setarch", "-R");
    await using proc = Bun.spawn({ cmd, cwd: `${directory}`, stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const build = (env: object, ...flags: string[]) =>
    run(env, bunExe(), CLI, "main.js", "-o", "main", "--sealed", ...flags);
  async function outcome(env: object, ...flags: string[]) {
    expect(await build(env, ...flags)).toMatchObject({ exitCode: 0 });
    return run(env, "./main");
  }
  return { directory, run, build, outcome, [Symbol.dispose]: () => directory[Symbol.dispose]() };
}
const AUDITED = { BUN_STATIC_AUDIT: "1" };

describe.concurrent.skipIf(!hasTier)("annotations", () => {
  describe.each([
    ["trees.js", undefined],
    ["owners.js", undefined],
    ["lasting.js", undefined],
    ["hostile.js", { stdout: "2,3,,false,1,object,,s31 3 items,size true\n", stderr: "", exitCode: 0 }],
  ])("%s", (name, fixed) => {
    test.each([
      ["audited", AUDITED, []],
      ["doubted", { BUN_STATIC_DOUBT: "1" }, []],
      ["under stress", { BUN_STATIC_STRESS: "200", ROUNDS: "3000" }, ["--check"]],
      ["without the solver", AUDITED, ["--without", "solver"]],
      ["with records", AUDITED, ["--with", "records", "--check"]],
    ])("%s", async (_, env, flags) => {
      using it = project({ "main.js": fixture(name) });
      expect(await it.outcome(env, ...flags)).toEqual(fixed ?? (await it.run(env, bunExe(), "main.js")));
    });
    test("with a profile, and with one that lies", async () => {
      using it = project({ "main.js": fixture(name) });
      const expected = fixed ?? (await it.run({}, bunExe(), "main.js"));
      expect(await it.outcome({}, "--record", "profile")).toEqual(expected);
      for (const env of [AUDITED, { BUN_STATIC_CHAOS: "3" }, { BUN_STATIC_FICKLE: "1" }])
        expect(await it.outcome(env, "--profile", "profile")).toEqual(expected);
    });
  });

  test.each([
    [
      'class A { constructor() { "use class A { n: int }";\nthis.n = 0.5; } }',
      /main.js:2:\d+: A { n: int }: this value has another type/,
    ],
    [
      'class A { n = 1; constructor() { "use class A { readonly n }"; }\nset() { this.n++; } }',
      /main.js:2:\d+: A { readonly n }: it is assigned to/,
    ],
    [
      'function A(f) { "use class A { a, b }"; this.a = 1;\nf(this); this.b = 2; }',
      /main.js:2:\d+: class A: when other code can first see it, it has { a }/,
    ],
    ['function A(f) { "use class A { a }"; if (f) return; this.a = 1; }', /it has {  }/],
    ['function A(f) { "use class A { a, b }"; this.a = () => this.b; f(this.a); this.b = 2; }', /it has { a }/],
    ['function A(f) { "use class A { a, b }"; this.a = f; this.a(); this.b = 2; }', /it has { a }/],
    ['function A() { "use class A { a, b }"; this.a = 1; delete this.a; this.b = 2; }', /it has { a }/],
    ['class A { "#a" = 1; constructor() { "use class A { #a }"; } }', /it has { \? }/],
    [
      'class A { #a; constructor() { "use class A { #a }"; } }\n{ class A { #a; constructor() { "use class A"; } } globalThis.B = A; }',
      /main.js:2:\d+: class A: it has private members, and also matches .*main.js:1:/,
    ],
    ['function A(f) { "use class A { a }"; eval("f(this)"); this.a = 1; }', /it has {  }/],
    ['function A(f) { "use class A { a }"; this.a = 1; return f; }', /it returns a value/],
    ['class A { a = this.f(); constructor() { "use class A { a }"; } f() {} }', /used before it has its fields/],
    ['class A extends Map { a; constructor() { "use class A { a }"; super(); } }', /it has a superclass/],
    ['class A { constructor() { "use class A { a }"; this.a = 1; } set a(_) {} }', /a method has the name of a field/],
    ['function A() { "use struct S { a, b }"; return { b: 1, a: 2 }; }', /struct S: this matches nothing/],
    [
      'function A() { "use struct S { x }"; "use class A { owned s: S }"; this.s = { x: 1 }; this.s = { x: 2 }; }',
      /it is assigned to/,
    ],
    ['function A() { "use struct S { owned s: S }"; }', /a struct that owns nothing/],
    ['function A() { "use struct S { rare n: int }"; }', /has to allow undefined/],
    ['function A(a) { "use let a: Missing"; return a; }', /there is no type "Missing"/],
    [
      'const all = []; function keep(x) {\nall[0] = x; }\nfunction A(f) { "use borrowed f: function"; keep([f]); }',
      /main.js:2:\d+: borrowed f: function: stored in an older/,
    ],
    ['function A(list) { "use borrowed list: array"; return () => list; }', /borrowed list: array: returned/],
    ['function A(list, o) { "use borrowed list: array"; o.list = list; }', /stored in another operand/],
    ['function A(list, f) { "use borrowed list: array"; list.forEach(f); }', /unknown callback/],
  ])("the build refuses %s", async (source, message) => {
    using it = project({ "main.js": source + "\nglobalThis.A = A;" });
    expect(await it.build({})).toMatchObject({ stderr: expect.stringMatching(message), exitCode: 1 });
  });

  test("the build refuses each way to tell an owned struct from an ordinary one", async () => {
    const [SHARED, LOST, ASSIGNED] = ["may be shared", "out of sight", "assigned to"];
    const cases = [
      ["return { inner: a }", SHARED],
      ["const p = { x: 1, y: 1 }; a({ inner: p }); p.x++", SHARED],
      ["const p = { x: 1, y: 1 }; a(p); return { inner: p }", SHARED],
      ["const p = { x: 1, y: 1 }; a(() => p); return { inner: p }", SHARED],
      ["const p = { x: a, y: 1 }; p.x(); return { inner: p }", SHARED],
      ["const p = { x: 1, y: 1 }; p.x = p; return { inner: p }", SHARED],
      ["const p = { x: 1, y: 1 }; while (a({ inner: p }));", SHARED],
      ["const p = { x: 1, y: 1 }; try { a({ inner: p }); } catch { return p.x; }", SHARED],
      ["const p = { x: 1, y: 1 }; yield { inner: p }; return p.x", SHARED],
      ["return { inner: yield }", SHARED],
      ["const make = () => (a.kept = { x: 1, y: 1 }); return { inner: make() }", SHARED],
      ["a.inner = { x: 1, y: 1 }", ASSIGNED],
      ["a.inner.y++", ASSIGNED],
      ["a(a.inner)", LOST],
      ["a.inner.x()", LOST],
      ["return [a.inner].indexOf(a.inner)", LOST],
      ["yield a.inner", LOST],
      ["throw a.inner", LOST],
      ["return a.inner === a", LOST],
      ["return a.inner.z", LOST],
      ["return a.inner[a]", LOST],
      ["return { ...a.inner }.x", LOST],
      ["return (a.first ? a.inner : a.other).x", LOST],
      ["return (a ? a.inner : { x: 1, y: 1 }).x", LOST],
      ['"use let p: Outer"; const p = a.inner; return p.x + p.y', "another type"],
      ["return { other: { x: a.inner.x, y: a.other.y } }"],
    ];
    using it = project({
      "main.js": cases.map(([text], n) => `globalThis.f${n} = function* (a) { ${text} };\n`).join(""),
      "rules":
        "struct Inner { x, readonly y: int }\nstruct Outer { owned inner: Inner }\nstruct Next { owned other: Inner }",
    });
    const { stderr } = await it.build({}, "--signatures", "rules");
    const verdictOf = (n: number, why = "") => RegExp(`js:${n + 1}:\\d+: .*(${why})`).exec(stderr)?.[1];
    expect(cases.map(([text, why], n) => [text, verdictOf(n, why)])).toEqual(cases.map(([text, why]) => [text, why]));
  });

  test("classes whose names have the same checksum keep their private members apart", async () => {
    const classOf = (name: string) => `class ${name} {
      #v = "${name}"; #m() {} constructor() { "use class ${name} { #, #v: string }"; }
      static read(o) { try { return o.#v; } catch { return [#v in o, #m in o].join(); } }
    }`;
    using it = project({
      "main.js": `${classOf("plumless")} ${classOf("buckeroo")}
        globalThis.all = [new plumless(), new buckeroo()];
        const seen = new Set();
        for (let n = process.argv.length; n < 9000; n++) seen.add(all.map(plumless.read) + " " + all.map(buckeroo.read));
        console.log(...seen);`,
    });
    for (const flag of ["--record", "--profile"])
      expect((await it.outcome(AUDITED, flag, "profile")).stdout).toBe("plumless,false,false false,false,buckeroo\n");
  });

  test("only its own file has the use of an owned field", async () => {
    using it = project({
      "boxes.js": `
        export function box(n) {
          "use struct Size { width: int, marks: object }";
          "use struct Box { owned size: Size, name: string }";
          return { size: { width: n, marks: [] }, name: "box" };
        }
        export const [FIRST, widen] = [box(1), (it, n) => (it.size.width += n)];
        FIRST.size.marks.push(process.argv.length);
        export const MARKS = [FIRST.size.marks.length];`,
      "main.js": `
        const { box, widen, FIRST, MARKS } = await import("./boxes.js");
        const acts = [n => box(n).size, n => ({ ...box(n) }), n => JSON.stringify(box(n)), n => (box(n).size = n),
          n => widen({ size: { width: n } }, 1), n => widen(Object.create(box(n)), 1), n => widen(box(n), 0.5)];
        let refused = 0;
        for (const act of acts) for (let n = 0; n < 1000; n++) try { act(n); } catch (error) { refused += /annotation/.test(error); }
        console.log(refused, widen(FIRST, 2), MARKS[0], new Set([1]).size);`,
    });
    for (const flag of ["--record", "--profile"])
      expect((await it.outcome(AUDITED, flag, "profile")).stdout).toBe("7000 3 1 1\n");
  });

  test("signatures apply to a dependency, also to what the build makes of it", async () => {
    using it = project({
      "node_modules/pairs/index.js": `
        export const pair = (head, tail) => ({ head, tail });
        export const FIRST = pair(1, pair(2, null));
        export function each(list, visit) { for (; list; list = list.tail) visit(list.head); }`,
      "main.js": `
        const { pair, each, FIRST } = await import("pairs");
        FIRST.tail.tail = pair(3, null);
        Bun.gc(true);
        each(FIRST, n => console.log(n));
        for (const act of [() => pair("1", null), () => each({ head: 1, tail: null }, String), () => (FIRST.more = 1)])
          try { act(); } catch (error) { console.log(error.message); }`,
      "rules":
        "in pairs/index.js\n struct Pair {\n head: int # a comment\n tail: Pair | null\n }\nin pairs/index.js each\n let list: Pair | null\n borrowed visit: function",
    });
    expect((await it.outcome(AUDITED, "--signatures", "rules", "--verify-prebuilt")).stdout.split("\n")).toEqual([
      ..."123",
      'A value of type string breaks the annotation "Pair { head: int }"',
      'A value of type object breaks the annotation "list: Pair | null"',
      'A change to "more" of Object breaks its annotation',
      "",
    ]);
    expect((await it.outcome({}, "--signatures", "rules", "--without", "annotations")).stdout).toBe("1\n2\n3\n");
  });

  test("what the compiler proposes holds for the runs that it has seen", async () => {
    const namesakes = "{ class Twin { #a; } (globalThis.twins ??= []).push(new Twin()); }\n".repeat(2);
    using it = project({ "main.js": fixture("trees.js").replace(/^ *"use .*\n/gm, "") + namesakes });
    const expected = await it.run({}, bunExe(), "main.js");
    expect(await it.outcome({}, "--observe", "rows")).toEqual(expected);
    const { stdout } = await it.run({}, bunExe(), CLI, "--propose", "rows");
    expect(stdout).toContain("private left: Tree | null");
    expect(stdout).toContain("rare readonly remark: any");
    await Bun.write(`${it.directory}/rules`, stdout);
    expect(await it.outcome(AUDITED, "--signatures", "rules")).toEqual(expected);
  });
});
