import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// With `useDefineForClassFields: false` TypeScript lowers instance fields to
// `this.x = init` in the constructor, after parameter-property assignments.
// https://github.com/oven-sh/bun/issues/10961

async function run(dir: string, entry = "index.ts") {
  await using proc = Bun.spawn({
    cmd: [bunExe(), entry],
    env: bunEnv,
    cwd: dir,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("tsconfig compilerOptions.useDefineForClassFields", () => {
  test.concurrent("false: field initializers see parameter properties (#10961)", async () => {
    using dir = tempDir("udfcf-param-prop", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        class Logger { createChildContext(n: string) { return new Logger(); } }
        class PlayerManager { constructor(public log: Logger) {} }
        class GameServer {
          private _playerManager = new PlayerManager(this._log.createChildContext("pm"));
          constructor(private _log: Logger) {}
          get playerManager() { return this._playerManager; }
        }
        const gs = new GameServer(new Logger());
        console.log(gs.playerManager instanceof PlayerManager);
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("true");
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: matches tsc/esbuild ordering and [[Set]] semantics", async () => {
    using dir = tempDir("udfcf-order", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        const order: string[] = [];
        let setterCalled = false;
        class Base {
          set p(v: any) { setterCalled = true; }
          get p() { return "getter"; }
          constructor(..._a: any[]) { order.push("Base"); }
        }
        class Derived extends Base {
          a = (order.push("a"), this.x + 1);
          b: number;
          p: any = "field";
          #d = (order.push("#d"), 7);
          constructor(public x: number) { super(x); order.push("ctor"); }
          getD() { return this.#d; }
        }
        const d = new Derived(10);
        process.stdout.write(JSON.stringify({
          order,
          a: d.a,
          hasB: "b" in d,
          p: d.p,
          setterCalled,
          priv: d.getD(),
        }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      order: ["Base", "a", "#d", "ctor"],
      a: 11,
      hasB: false,
      p: "getter",
      setterCalled: true,
      priv: 7,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["useDefineForClassFields: false", { useDefineForClassFields: false }, ""],
    ["experimentalDecorators", { experimentalDecorators: true }, "@dec"],
  ])("%s: a field does not read the constructor's variables", async (_, compilerOptions, decorator) => {
    using dir = tempDir("udfcf-shadowed", {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "index.ts": `
        function dec(..._: any[]) {}
        function value() { return "outer"; }
        let key = "k";
        key += "1";
        class C {
          ${decorator} field = value();
          constructor(public value: any) {}
        }
        class WithKey {
          ${decorator} [(() => key)()] = value();
          constructor(public value: any, key: string) {
            this[key] = value;
          }
        }
        class WithFoldedKey {
          ${decorator} [true ? key : "k3"] = value();
          constructor(key: string) {}
        }
        namespace N {
          export const inner = [value()];
          export class InNamespace {
            ${decorator} field = inner;
            constructor(N: any) {}
          }
        }
        console.log(JSON.stringify([new C("own"), new WithKey("own", "k2"), new WithFoldedKey("k2"), new N.InNamespace("own")]));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([
      { field: "outer", value: "own" },
      { k1: "outer", value: "own", k2: "own" },
      { k1: "outer" },
      { field: ["outer"] },
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["useDefineForClassFields: false", { useDefineForClassFields: false }, ""],
    ["experimentalDecorators", { experimentalDecorators: true }, "@dec"],
  ])("%s: super() can return the same object again", async (_, compilerOptions, decorator) => {
    using dir = tempDir("udfcf-same-object", {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "index.ts": `
        function dec(..._: any[]) {}
        let value = ["outer"], only: any;
        class Base { constructor() { return (only ??= this); } }
        class Shadowed extends Base {
          ${decorator} field = value;
          constructor(value: string) { super(); }
        }
        new Shadowed("own");
        console.log(JSON.stringify(new Shadowed("own")), Reflect.ownKeys(Shadowed.prototype));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(stdout).toBe('{"field":["outer"]} [ "constructor" ]\n');
    expect(exitCode).toBe(0);
  });

  test.concurrent("a constructor keeps its `arguments` if the key of a decorated field uses that name", async () => {
    using dir = tempDir("udfcf-arguments", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { experimentalDecorators: true } }),
      "index.ts": `
        function dec(..._: any[]) {}
        function make(_key: string) {
          class C {
            [key: string]: any;
            @dec [arguments[0]] = 1;
            constructor(..._args: any[]) { this.count = arguments.length; }
          }
          return new C("k", 2);
        }
        console.log(JSON.stringify(make("k")));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ k: 1, count: 2 });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: synthesizes constructor when none is declared", async () => {
    using dir = tempDir("udfcf-synth", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        class NoCtor { a = 1; b: number; }
        class ExtNoCtor extends NoCtor { c = this.a + 1; }
        const e = new ExtNoCtor();
        process.stdout.write(JSON.stringify({ a: e.a, c: e.c, hasB: "b" in e }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ a: 1, c: 2, hasB: false });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: computed literal keys use [[Set]] semantics", async () => {
    using dir = tempDir("udfcf-computed", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        let sets = 0;
        class Base { set lit(v: any) { sets++; } get lit() { return "g"; } }
        class C extends Base {
          ["lit"]: any = this.x;
          [0] = this.x * 2;
          constructor(public x: number) { super(); }
        }
        const c = new C(3);
        process.stdout.write(JSON.stringify({ sets, lit: c.lit, zero: c[0] }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ sets: 1, lit: "g", zero: 6 });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: computed non-literal key keeps the class native", async () => {
    using dir = tempDir("udfcf-computed-dyn", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        const order: string[] = [];
        const K = Symbol();
        class C {
          a = (order.push("a"), 1);
          [K]: any = (order.push("K"), this.a);
          b = (order.push("b"), 2);
        }
        const c: any = new C();
        let called = 0;
        const key = () => (called++, "k");
        class D { [key()]: any; a = 1; }
        new D();
        new D();
        process.stdout.write(JSON.stringify({ order, K: c[K], called }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ order: ["a", "K", "b"], K: 1, called: 1 });
    expect(exitCode).toBe(0);
  });

  const prelude = `// @ts-nocheck
    const log = [];
    const key = name => (log.push("key " + name), name);
    class Base {
      static inherited = "base";
      static set a(value) { log.push("static set " + value); }
      set a(value) { log.push("set " + value); }
    }
  `;
  test.concurrent.each([
    [
      "a static field without a value is not created",
      `class Parent { static table = "inherited"; }
       class A extends Parent { static table: string; static name: string; static "b"?: 1; static 0; static ["c"]; static d = undefined; }
       class B { @(() => {}) method() {} static a; }
       log.push(Object.keys(A), A.table, A.name, Object.keys(B), Object.keys(class { static a; }));`,
      [["d"], "inherited", "A", [], []],
    ],
    [
      "a static field without a value keeps its private name, its accessor, its decorator and its computed key",
      `class A { static #a; static accessor b; @(() => () => 1) static c; static [key("d")]; static has = #a in this; }
       log.push(A.has, "b" in A, A.c);`,
      ["key d", true, true, 1],
    ],
    [
      "a static field names its function",
      `class A extends Base { static arrow = () => {}; static NotFound = class extends Error {}; static [key("b")] = function () {}; }
       log.push(A.arrow.name, A.NotFound.name, A.b.name);`,
      ["key b", "arrow", "NotFound", "b"],
    ],
    [
      "an inherited read-only property does not throw",
      `class A extends Base { static name = "B"; static [key("length")] = 1; static [Symbol.hasInstance] = () => true; }
       class B extends WebSocket { static OPEN = 2; @(() => {}) static CLOSED = 4; }
       class C extends Map { tag = "C"; [Symbol.toStringTag] = this.tag; static [Symbol.species] = Set; }
       log.push(A.name, A.length, 0 instanceof A, B.OPEN, B.CLOSED, String(new C()), C[Symbol.species].name);`,
      ["key length", "B", 1, true, 2, 4, "[object C]", "Set"],
    ],
    [
      "fields next to a computed key, an accessor or a standard decorator do not throw either",
      `const { toStringTag } = Symbol;
       class A extends Map { [toStringTag] = "A"; }
       class B extends Map { [key("b")] = 1; size = 2; }
       class C extends Map { accessor c; size = 3; }
       class D extends Map { @(() => {}) d() {} size = 4; }
       log.push(String(new A()), new B().size, new C().size, new D().size);`,
      ["key b", "[object A]", 2, 3, 4],
    ],
    [
      "a computed key keeps its context",
      `let read;
       const A = class { a; [await key("b")] = 1; };
       class B { #hidden = 2; [((read = object => object.#hidden), "c")] = 3; }
       log.push(A.name, Object.getOwnPropertyNames(A).sort(), Object.keys(new A()), read(new B()));
       export {};`,
      ["key b", "A", ["length", "name", "prototype"], ["a", "b"], 2],
    ],
    [
      "each class of a loop keeps its computed keys",
      `const classes = [];
       for (const name of ["a", "b"]) classes.push(class extends Base { [name] = 1; });
       for (const name of ["c", "d"]) { class A { [name] = 2; } classes.push(A); }
       log.push(classes.map(Class => new Class()));`,
      [[{ a: 1 }, { b: 1 }, { c: 2 }, { d: 2 }]],
    ],
    [
      "each class of a parameter default or a field keeps its computed keys and its name",
      `const dec = value => () => () => value;
       function make(k, A = class { [k] = 1; }, { B = class { accessor [k] = 2; x = this[k]; } } = {}, C = class { @dec(k) x; }) {
         return [A, B, C];
       }
       class Outer { D = class { [this.k] = 3; }; list = [class { [this.k] = 4; }]; constructor(public k) {} }
       const classes = [...make("a"), ...make("b"), ...[new Outer("c"), new Outer("d")].flatMap(o => [o.D, ...o.list])];
       classes.push(((k, o = { [k]: class { [k] = 5; } }) => o[k])("E"));
       log.push(classes.map(Class => Class.name + JSON.stringify(new Class())).join(" "));`,
      [`A{"a":1} B{"x":2} C{"x":"a"} A{"b":1} B{"x":2} C{"x":"b"} {"c":3} {"c":4} {"d":3} {"d":4} E{"E":5}`],
    ],
    [
      "each class of a loop head keeps its computed keys",
      `const classes = [];
       let i = 0;
       for (; classes.push(class { [i++] = 1; }) < 5; classes.push(class { [i++] = 1; }));
       while (classes.push(class { [i++] = 1; }) < 7);
       do; while (classes.push(class { [i++] = 1; }) < 9);
       for (const { A = class { [i++] = 1; } } of [0, 0]) classes.push(A);
       for (const { B = class { [i++] = 1; } } in [0, 0]) classes.push(B);
       a: for (const Class of [class { [i++] = 1; }]) for (classes.push(Class); ; ) continue a;
       while (!classes.push(class { [await i++] = 1; }));
       [...(function* () { while (!classes.push(class { [(yield, i++)] = 1; })); })()];
       for (const C = class { [i++] = 1; }, D = class { @(() => {}) x = 1; }; !classes.push(C, D); );
       log.push(classes.map(Class => Class.name + Object.keys(new Class())).join(" "));`,
      ["0 1 2 3 4 5 6 7 8 A9 A10 B11 B12 13 14 15 C16 Dx"],
    ],
    [
      "each class that cannot be wrapped in a function keeps its computed keys",
      `const classes = [];
       let i = 0;
       while ((await 0, classes.push(class { [i++] = 1; }) < 2));
       while (classes.push(class extends Base { [await i++] = 1; constructor() { if (i) super(); } }) < 4);
       [...(function* () { while (classes.push(class { [(yield, i++)] = 1; }) < 6); })()];
       classes.push(...["A", "B"].map((k, _, __, o = { [k]: class { [i++] = 1; } }) => o[k]));
       log.push(classes.map(Class => Class.name + Object.keys(new Class())).join(" "));`,
      ["0 1 2 3 4 5 A6 B7"],
    ],
    [
      "fields next to accessors, standard decorators and computed keys name their functions",
      `const dec = () => {};
       let k = "g";
       class A { @dec m() {} a = class { @dec x; }; b = class {}; c = () => {}; #d = () => {}; d = this.#d; }
       class B { accessor x; e = function () {}; }
       class C { f = class { @dec m() {} }; [k] = class { @dec x; }; }
       log.push([A, B, C].flatMap(Class => Object.values(new Class())).map(value => value.name).join(" "));`,
      ["a b c #d e f g"],
    ],
    [
      "the computed key of a function is converted once",
      `let n = 0;
       const k = { toString: () => "k" + n++ }, symbol = Symbol("s");
       class A extends Base { [k] = () => 1; static [k] = () => 2; [Object(symbol)] = () => 3; }
       log.push(new A().k0(), new A().k0.name, A.k1(), new A()[symbol](), n);`,
      [1, "k0", 2, 3, 2],
    ],
    [
      "the computed key of a function is converted once next to a local named Reflect",
      `let n = 0, Reflect;
       class A { [{ toString: () => "k" + n++ }] = () => 1; }
       log.push(new A().k0(), new A().k0.name, n);`,
      [1, "k0", 1],
    ],
    [
      "a constructor that gets no fields is left alone",
      `const logger = { a: 1 };
       class A extends Base { [Symbol.toStringTag] = "A"; x = logger.a; constructor(logger) { if (logger) super(); else super(1); } }
       log.push(new A().x, String(A).includes("constructor(logger)"), String(A).includes("__super"));`,
      [1, true, false],
    ],
    [
      "a class with an accessor keeps the name of its variable",
      `function register(Class) { log.push(Class.name); }
       function setup() { const Model = class { accessor id = 1; }; register(Model); }
       setup();`,
      ["Model"],
    ],
  ])("false: %s", async (_, code, expected) => {
    using dir = tempDir("udfcf", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `${prelude}\n${code}\nconsole.log(JSON.stringify(log));`,
    });
    expect(await run(String(dir))).toEqual({ stdout: JSON.stringify(expected) + "\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("false: with experimental decorators, a class with an accessor assigns its fields", async () => {
    const compilerOptions = { useDefineForClassFields: false, experimentalDecorators: true };
    using dir = tempDir("udfcf-accessor", {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "index.ts": `// @ts-nocheck
        class A { a = this.p.length; accessor [String("b")] = this.a + 1; accessor #c = this.b + 1; d = this.#c; constructor(public p: string) {} }
        console.log(JSON.stringify(new A("abc")));
      `,
    });
    expect(await run(String(dir))).toEqual({ stdout: `{"p":"abc","a":3,"d":5}\n`, stderr: "", exitCode: 0 });
  });

  test.concurrent("false: fields still name their functions when the output is transpiled again", async () => {
    const tsconfig = { compilerOptions: { useDefineForClassFields: false } };
    using dir = tempDir("udfcf-twice", {
      "index.js": new Bun.Transpiler({ loader: "ts", tsconfig }).transformSync(`
        class A { accessor x; a = () => {}; b = class { [process.pid] = 1; }; }
        console.log(new A().a.name, new A().b.name);
      `),
    });
    expect(await run(String(dir), "index.js")).toEqual({ stdout: "a b\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("false: in node_modules, only plain instance fields are assigned", async () => {
    using dir = tempDir("udfcf-package", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `import "pkg";`,
      "node_modules/pkg/index.ts": `${prelude}
        class Plain extends Base { ["a"] = 1; static a = 2; static b: number; }
        class Tagged extends Map { [Symbol.toStringTag] = "Tagged"; static [Symbol.species] = Map; }
        class Decorated extends Base { @(() => {}) a = 3; }
        class Accessor extends Base { a = 4; accessor b; }
        log.push(new Plain(), Object.keys(Plain), String(new Tagged()), new Decorated(), new Accessor());
        console.log(JSON.stringify(log));
        export {};
      `,
    });
    const stdout = JSON.stringify(["set 1", {}, ["a"], "[object Tagged]", { a: 3 }, { a: 4 }]) + "\n";
    expect(await run(String(dir))).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  for (const useDefineForClassFields of [true, false]) {
    test.concurrent(`${useDefineForClassFields}: fields are initialized wherever super() is called`, async () => {
      const bodies = [
        "try { super(1) } finally {}",
        "{ super(1) }",
        "if (p) super(1); else super(2)",
        "if (p) { super(1); return } super(2)",
        "p ? super(1) : super(2)",
        "key(), super(1), key()",
        "return key(), super(1), this",
        "return super(1)",
        "if (super(1), this.p !== 2) throw 0",
        "switch (super(1), this.p) { case undefined: throw 0 }",
        "for (super(1); this.p !== 2; ) throw 0",
        "if (super(1).a !== 3) throw 0",
        "const init = () => super(...[1]); init()",
        "class Inner extends Parent { [super(1).p]() {} constructor() { super(2) } } new Inner()",
      ];
      const classes = bodies.map(body => `class extends Parent { a = args; constructor(public p) { ${body} } }`);
      using dir = tempDir("udfcf-super", {
        "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields } }),
        "index.ts": `${prelude}
          var args = 3;
          class Parent { constructor(public arg) {} }
          for (const Class of [${classes.join(",\n")}]) console.log(JSON.stringify(new Class(2)));
        `,
      });
      const stdout = bodies.map(() => '{"arg":1,"p":2,"a":3}\n').join("");
      expect(await run(String(dir))).toEqual({ stdout, stderr: "", exitCode: 0 });
    });
  }

  for (const explicit of [true, false]) {
    test.concurrent(`${explicit ? "true" : "unset"}: keeps native class-field ([[Define]]) semantics`, async () => {
      using dir = tempDir("udfcf-define", {
        "tsconfig.json": JSON.stringify({
          compilerOptions: explicit ? { useDefineForClassFields: true } : {},
        }),
        "index.ts": `
          let setterCalled = false;
          class Base { set p(v: any) { setterCalled = true; } get p() { return "getter"; } }
          class C extends Base { p: any = "field"; b: number; }
          const c = new C();
          process.stdout.write(JSON.stringify({
            setterCalled,
            p: c.p,
            ownP: Object.prototype.hasOwnProperty.call(c, "p"),
            hasB: "b" in c,
          }));
        `,
      });
      const { stdout, stderr, exitCode } = await run(String(dir));
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ setterCalled: false, p: "field", ownP: true, hasB: true });
      expect(exitCode).toBe(0);
    });
  }

  test.concurrent("false: standard-decorated field keeps its initializer for the decorator", async () => {
    using dir = tempDir("udfcf-std-dec", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        function dec(_v: any, _ctx: any) { return (v: any) => v * 10; }
        class C {
          @dec a = 1;
          constructor(public x: number) {}
        }
        process.stdout.write(JSON.stringify({ a: new C(5).a }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ a: 10 });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: static method named 'constructor' is not treated as the constructor", async () => {
    using dir = tempDir("udfcf-static-ctor", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
      "index.ts": `
        class C {
          x = 1;
          static constructor() { return "static"; }
        }
        process.stdout.write(JSON.stringify({ x: new C().x, s: C.constructor() }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ x: 1, s: "static" });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: decorated field initializers also see parameter properties", async () => {
    using dir = tempDir("udfcf-decorated", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { useDefineForClassFields: false, experimentalDecorators: true },
      }),
      "index.ts": `
        let decorated: string | undefined;
        function dec(_t: any, k: string) { decorated = k; }
        const order: string[] = [];
        class Foo {
          @dec a = (order.push("a=" + this.x), this.x);
          b = (order.push("b=" + this.x), this.x);
          constructor(public x: number) { order.push("ctor"); }
        }
        new Foo(5);
        process.stdout.write(JSON.stringify({ order, decorated }));
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ order: ["a=5", "b=5", "ctor"], decorated: "a" });
    expect(exitCode).toBe(0);
  });

  test.concurrent("false: Bun.Transpiler honors the option", async () => {
    const t = new Bun.Transpiler({
      loader: "ts",
      tsconfig: { compilerOptions: { useDefineForClassFields: false } },
    });
    const out = t.transformSync(`
      class A {
        v = this.x + 1;
        constructor(public x: number) {}
      }
    `);
    expect(out).toContain("this.x = x");
    expect(out).toContain("this.v = this.x + 1");
    // No declaration-only native class field for the parameter property.
    expect(out).not.toMatch(/^\s*x;\s*$/m);
  });
});
