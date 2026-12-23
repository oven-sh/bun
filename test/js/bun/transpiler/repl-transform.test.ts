import { describe, expect, test } from "bun:test";
import vm from "node:vm";

describe("Bun.Transpiler replMode", () => {
  describe("basic transform output", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    test("simple expression wrapped in value object", () => {
      const result = transpiler.transformSync("42");
      // Should contain value wrapper
      expect(result).toContain("value:");
    });

    test("variable declaration with await", () => {
      const result = transpiler.transformSync("var x = await 1");
      // Should hoist var declaration
      expect(result).toContain("var x");
      // Should have async wrapper
      expect(result).toContain("async");
    });

    test("const becomes var with await", () => {
      const result = transpiler.transformSync("const x = await 1");
      // const should become var for REPL persistence (becomes context property)
      expect(result).toContain("var x");
      expect(result).not.toContain("const x");
    });

    test("let becomes var with await", () => {
      const result = transpiler.transformSync("let x = await 1");
      // let should become var for REPL persistence (becomes context property)
      expect(result).toContain("var x");
      expect(result).not.toContain("let x");
      expect(result).toContain("async");
    });

    test("no async wrapper when no await", () => {
      const result = transpiler.transformSync("var x = 1; x + 5");
      // Should still have value wrapper for the last expression
      expect(result).toContain("value:");
      // Should not wrap in async when no await
      expect(result).not.toMatch(/\(\s*async\s*\(\s*\)\s*=>/);
    });

    test("function declaration with await", () => {
      const result = transpiler.transformSync("await 1; function foo() { return 42; }");
      // Should hoist function declaration
      expect(result).toContain("var foo");
      expect(result).toContain("async");
    });

    test("class declaration with await", () => {
      const result = transpiler.transformSync("await 1; class Bar { }");
      // Should hoist class declaration with var (not let) for vm context persistence
      expect(result).toContain("var Bar");
      expect(result).toContain("async");
    });

    // https://github.com/oven-sh/bun/issues/31225
    test("top-level `this` is preserved (not rewritten to `exports`)", () => {
      const result = transpiler.transformSync("this");
      // In REPL mode, top-level `this` must survive the visit pass so the
      // surrounding arrow IIFE inherits `this` from the global scope.
      // Before the fix, it was rewritten to `exports`, which isn't bound in
      // the IIFE and blew up with `ReferenceError: exports is not defined`.
      expect(result).toContain("this");
      expect(result).not.toContain("exports");
    });

    test("`this` inside a nested call is preserved", () => {
      const result = transpiler.transformSync("console.log(this)");
      expect(result).toContain("console.log(this)");
      expect(result).not.toContain("console.log(exports)");
    });
  });

  describe("REPL session with node:vm", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    async function runRepl(code: string, context?: object) {
      const ctx = vm.createContext(context ?? { console, Promise });
      const transformed = transpiler.transformSync(code);
      return await vm.runInContext(transformed, ctx);
    }

    test("simple expression returns value object", async () => {
      const result = await runRepl("42");
      expect(result).toEqual({ value: 42 });
    });

    test("arithmetic expression", async () => {
      const result = await runRepl("2 + 3 * 4");
      expect(result).toEqual({ value: 14 });
    });

    test("string expression", async () => {
      const result = await runRepl('"hello world"');
      expect(result).toEqual({ value: "hello world" });
    });

    test("object literal (auto-detected)", async () => {
      // Object literals don't need parentheses - the transpiler auto-detects them
      const result = await runRepl("{a: 1, b: 2}");
      expect(result).toEqual({ value: { a: 1, b: 2 } });
    });

    test("array literal", async () => {
      const result = await runRepl("[1, 2, 3]");
      expect(result).toEqual({ value: [1, 2, 3] });
    });

    test("await expression", async () => {
      const result = await runRepl("await Promise.resolve(100)");
      expect(result).toEqual({ value: 100 });
    });

    test("await with variable", async () => {
      const ctx = vm.createContext({ Promise });
      const code1 = transpiler.transformSync("var x = await Promise.resolve(10)");
      await vm.runInContext(code1, ctx);
      expect(ctx.x).toBe(10);

      const code2 = transpiler.transformSync("x * 2");
      const result = await vm.runInContext(code2, ctx);
      expect(result).toEqual({ value: 20 });
    });
  });

  describe("variable persistence across lines", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    async function runReplSession(lines: string[]) {
      const ctx = vm.createContext({ console, Promise });
      const results: any[] = [];

      for (const line of lines) {
        const transformed = transpiler.transformSync(line);
        const result = await vm.runInContext(transformed, ctx);
        results.push(result?.value ?? result);
      }

      return { results, context: ctx };
    }

    test("var persists across lines", async () => {
      const { results, context } = await runReplSession(["var x = 10", "x + 5", "x = 20", "x"]);

      expect(results[1]).toBe(15);
      expect(results[3]).toBe(20);
      expect(context.x).toBe(20);
    });

    test("let persists with await", async () => {
      const { results } = await runReplSession(["let y = await Promise.resolve(100)", "y * 2"]);

      expect(results[1]).toBe(200);
    });

    test("function declarations persist", async () => {
      const { results, context } = await runReplSession(["await 1; function add(a, b) { return a + b; }", "add(2, 3)"]);

      expect(results[1]).toBe(5);
      expect(typeof context.add).toBe("function");
    });

    test("class declarations persist to vm context", async () => {
      // Class declarations use 'var' hoisting so they persist to vm context
      const { results, context } = await runReplSession([
        "await 1; class Counter { constructor() { this.count = 0; } inc() { this.count++; } }",
        "new Counter()",
      ]);

      // The class is returned in the result's value
      expect(typeof results[0]).toBe("function");
      expect(results[0].name).toBe("Counter");

      // The class should be accessible in subsequent REPL lines
      expect(results[1]).toBeInstanceOf(context.Counter);
      expect(typeof context.Counter).toBe("function");
    });
  });

  // A lowering declares temporaries beside the statement it rewrites and imports its helpers, and
  // the parser prints the same names for every input. They must stay in the wrapper of their input.
  describe.each(["transformSync", "transform"] as const)("temporaries of a lowering (%s)", method => {
    // A lowered input imports its helpers from "bun:wrap".
    const evalOptions = { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER };
    // A field decorator: the field starts at its initial value plus `amount`.
    // A decorated field reads the temporaries of its class when an instance is made.
    const add = (amount: number) => () => (initial: number) => initial + amount;
    const legacy = { tsconfig: { compilerOptions: { experimentalDecorators: true } } };

    function replTranspiler(options: Bun.TranspilerOptions = {}) {
      const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true, ...options });
      return async (line: string) => await transpiler[method](line);
    }

    /** The names that the inputs added to `context`, read from inside it. */
    function addedNames(context: vm.Context, globals: Record<string, unknown> = {}): string[] {
      return (vm.runInContext("Object.keys(globalThis)", context) as string[])
        .filter(name => !Object.hasOwn(globals, name))
        .sort();
    }

    /** Evaluates the lines in one context. */
    async function runSession(
      lines: string[],
      { options, globals = {} }: { options?: Bun.TranspilerOptions; globals?: Record<string, unknown> } = {},
    ) {
      const transform = replTranspiler(options);
      const context = vm.createContext({ ...globals });
      const results: any[] = [];
      for (const line of lines) {
        const result = await vm.runInContext(await transform(line), context, evalOptions);
        results.push(result?.value ?? result);
      }
      return { results, added: addedNames(context, globals) };
    }

    test("a lowered class keeps working after later inputs", async () => {
      const { results, added } = await runSession(
        [
          "class P { @add(100) v = 1 }",
          "class Q { @add(200) v = 2 }",
          "[new P().v, new Q().v]",
          "function tagged(value) { return class extends value { tag = value.name } }",
          "@tagged class R {}",
          "@tagged class S {}",
          "[new R().tag, new S().tag]",
          // An `accessor` field with a computed key has a temporary too.
          "class E { accessor [k] = 3 }",
          "new E().key",
        ],
        { globals: { add, k: "key" } },
      );
      expect({ fieldDecorators: results[2], classDecorators: results[6], accessor: results[8], added }).toEqual({
        fieldDecorators: [101, 202],
        classDecorators: ["R", "S"],
        accessor: 3,
        added: ["E", "P", "Q", "R", "S", "tagged"],
      });
    });

    test("a class with a legacy decorator keeps its own temporaries after a later one", async () => {
      const { results, added } = await runSession(
        [
          // The key of a decorated field is read through a temporary.
          "class A { @dec [k1] = 1 }",
          "class B { @dec [k2] = 2 }",
          "[Object.keys(new A()), Object.keys(new B())]",
          // So is the initializer of a field, when the constructor has a parameter that it names.
          "var x = 1; class C { @dec y = 'c' + x; constructor(x) {} }",
          "class D { @dec y = 'd' + x; constructor(x) {} }",
          "[new C(0).y, new D(0).y]",
        ],
        { options: legacy, globals: { dec: () => {}, k1: "a", k2: "b" } },
      );
      expect({ keys: results[2], initializers: results[5], added }).toEqual({
        keys: [["a"], ["b"]],
        initializers: ["c1", "d1"],
        added: ["A", "B", "C", "D", "x"],
      });
    });

    // Each input declares `K<n>`, a class expression with a decorated field,
    // and the other names listed.
    test.each([
      ["in a declaration", [], (n: number) => `var K${n} = class { @add(${n}00) x = ${n} }`],
      // The temporaries of these three are registered in the scope of the enum (#38761).
      [
        "in an enum initializer in a block",
        [],
        (n: number) => `var K${n}; { enum E { A = (K${n} = class { @add(${n}00) x = ${n} }, 0) } }`,
      ],
      [
        "in an enum initializer in a namespace",
        ["N"],
        (n: number) =>
          `var K${n}; namespace N${n} { export enum E { A = (K${n} = class { @add(${n}00) x = ${n} }, 0) } }`,
      ],
      [
        "in an enum initializer in a function",
        ["h"],
        (n: number) =>
          `var K${n}; function h${n}() { enum E { A = (K${n} = class { @add(${n}00) x = ${n} }, 0) } }; h${n}()`,
      ],
    ] as [string, string[], (n: number) => string][])(
      "a lowered class expression %s keeps working after a later input",
      async (_, names, input) => {
        const { results, added } = await runSession([input(1), input(2), "[new K1().x, new K2().x]"], {
          globals: { add },
        });
        expect({ values: results[2], added }).toEqual({
          values: [101, 202],
          added: ["K", ...names].flatMap(name => [name + 1, name + 2]).sort(),
        });
      },
    );

    test("one output evaluated twice makes two classes", async () => {
      const transform = replTranspiler();
      const context = vm.createContext({ add, made: [] });
      const code = await transform("class K { @add(made.length * 100) x = 1 }; made.push(K); made.map(K => new K().x)");
      const first = await vm.runInContext(code, context, evalOptions);
      const second = await vm.runInContext(code, context, evalOptions);
      expect([first.value, second.value]).toEqual([[1], [1, 101]]);
    });

    test("inputs that overlap dispose their own resources", async () => {
      const transform = replTranspiler();
      const log: string[] = [];
      const holding = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const globals = { log, holding, release };
      const context = vm.createContext({ ...globals });
      const resource = (name: string) => `{ async [Symbol.asyncDispose]() { log.push("dispose ${name}") } }`;

      const first = vm.runInContext(
        await transform(
          `await using a = ${resource("a")}; holding.resolve(); await release.promise; log.push("first done")`,
        ),
        context,
        evalOptions,
      );
      // The first input holds `a` and waits. The second one runs to its end.
      await holding.promise;
      await vm.runInContext(
        await transform(`await using b = ${resource("b")}; log.push("second done")`),
        context,
        evalOptions,
      );
      release.resolve();
      await first;

      expect(log).toEqual(["second done", "dispose b", "first done", "dispose a"]);
      // Neither the stack of a lowered `using` nor a helper is global.
      expect(addedNames(context, globals)).toEqual([]);
    });

    test.each([
      [
        "TC39",
        {},
        // The first input has evaluated the decorators of `u` and waits for those of `v`.
        "class P { @add(1000) u = 0; @add(await gate.promise) v = 1 }",
        "class Q { @add(2000) u = 0; @add(200) v = 2 }",
        "[new P().u, new P().v, new Q().u, new Q().v]",
        [1000, 101, 2000, 202],
      ],
      [
        "legacy",
        legacy,
        // The first input has evaluated the key of its method and waits for the decorator.
        "class P { @told(await gate.promise) [key('p')]() {} }",
        "class Q { @told(200) [key('q')]() {} }",
        "told.calls",
        ["200 Q.q", "100 P.p"],
      ],
    ] as [string, Bun.TranspilerOptions, string, string, string, unknown][])(
      "inputs that overlap keep their own %s decorators",
      async (_, options, first, second, read, expected) => {
        const transform = replTranspiler(options);
        const gate = Promise.withResolvers<number>();
        // A legacy method decorator: records the member that it is given.
        const told = Object.assign(
          (tag: number) => (target: any, name: string) =>
            void told.calls.push(`${tag} ${target.constructor.name}.${name}`),
          { calls: [] as string[] },
        );
        const context = vm.createContext({ add, told, key: (name: string) => name, gate });
        const run = async (line: string) => (await vm.runInContext(await transform(line), context, evalOptions)).value;

        const suspended = vm.runInContext(await transform(first), context, evalOptions);
        // The second input runs to its end.
        await run(second);
        gate.resolve(100);
        await suspended;
        expect(await run(read)).toEqual(expected);
      },
    );

    test("a `using` that is not lowered stays in the wrapper", async () => {
      const transform = replTranspiler({ target: "bun" });
      const log: string[] = [];
      const globals = { log };
      const context = vm.createContext({ ...globals });
      const code = await transform(
        "using r = { v: 1, [Symbol.dispose]() { log.push('dispose') } }; log.push('body'); r.v",
      );
      expect(code).toContain("using r =");
      const result = await vm.runInContext(code, context, evalOptions);
      expect({ value: result.value, log, added: addedNames(context, globals) }).toEqual({
        value: 1,
        log: ["body", "dispose"],
        added: [],
      });
    });

    test("a temporary stays in the wrapper when the input declares a variable of its name", async () => {
      // The temporaries of a class are the variables that its wrapper declares with no value.
      const output = await replTranspiler()("class P { @add(100) v = 1 }");
      const temporaries = Array.from(output.matchAll(/^  var (_[\w$]+);$/gm), match => match[1]);
      expect(temporaries.length).toBeGreaterThan(0);
      // A variable and a temporary of one name print as one name, in a module too, so the value
      // of the variable is not checked.
      const declared = `var ${temporaries.join(", ")}; `;
      const { results } = await runSession(
        [declared + "class P { @add(100) v = 1 }", declared + "class Q { @add(200) v = 2 }", "[new P().v, new Q().v]"],
        { globals: { add } },
      );
      expect(results[2]).toEqual([101, 202]);
    });

    test("the module of a named import stays in the wrapper", async () => {
      const { results, added } = await runSession([
        "var import_path = 'mine'; import { join } from 'path'; import_path",
        "import { sep } from 'path'; [typeof join, typeof sep, import_path]",
      ]);
      expect({ first: results[0], second: results[1], added }).toEqual({
        first: "mine",
        second: ["function", "string", "mine"],
        added: ["import_path", "join", "sep"],
      });
    });

    test("every name the input declares persists beside a lowered class", async () => {
      const { results, added } = await runSession(
        [
          `class Lowered { @add(100) x = 1 }
           var v = 2; let l = 3; const c = 4;
           var { a, b: [, d, ...rest], ...others } = { a: 5, b: [0, 6, 7], e: 8 };
           var twice = 0; var twice = 19;
           function fn() { return 9 }
           async function afn() {}
           function* gen() {}
           class Cls { static v = 10 }
           abstract class Abs { static v = 11 }
           import def, { join, sep as separator } from "node:path";
           import * as ns from "node:path";
           import both, * as star from "node:path";
           import req = require("node:path");
           enum En { A = 12 }
           const enum ConstEn { A = 13 }
           namespace Ns { export const v = 14 }
           for (var i = 0; i < 15; i++);
           var merged; function merged() { return 16 }`,
          `[new Lowered().x, v, l, c, a, d, rest, others, fn(), typeof afn, typeof gen, Cls.v, Abs.v,
            def === ns.default, join === def.join, separator === def.sep, req === def, both === star.default,
            En.A, En[12], ConstEn.A, Ns.v, i, merged(), twice]`,
          // A pattern that declares no name still reports its value.
          "var [] = [1, 2]",
          "var {} = { a: 1 }",
        ],
        { globals: { add, require } },
      );
      expect(results.slice(2)).toEqual([[1, 2], { a: 1 }]);
      expect(results[1]).toEqual([
        ...[101, 2, 3, 4, 5, 6, [7], { e: 8 }, 9, "function", "function", 10, 11],
        ...[true, true, true, true, true],
        ...[12, "A", 13, 14, 15, 16, 19],
      ]);
      expect(added).toEqual(
        [
          ...["Lowered", "v", "l", "c", "a", "d", "rest", "others", "twice", "fn", "afn", "gen", "Cls", "Abs"],
          ...["def", "join", "separator", "ns", "both", "star", "req", "En", "ConstEn", "Ns", "i", "merged"],
        ].sort(),
      );
    });

    test.each([
      ["TC39", {}],
      ["legacy", legacy],
    ] as [string, Bun.TranspilerOptions][])(
      "a class declaration with %s decorators reports the class, as one without does",
      async (_, options) => {
        const { results } = await runSession(
          [
            "function dec() {}",
            "function tagged(value) { return class extends value { static tag = value.name } }",
            "class Plain {}",
            "@tagged class Tagged {}",
            "class Method { @dec m() {} }",
            "class Field { @dec p = 1 }",
            "class StaticField { @dec static s = 1 }",
            "[Plain, Tagged, Method, Field, StaticField]",
          ],
          { options },
        );
        const [Plain, Tagged, Method, Field, StaticField] = results[7];
        expect({
          Plain: results[2] === Plain,
          Tagged: results[3] === Tagged,
          Method: results[4] === Method,
          Field: results[5] === Field,
          StaticField: results[6] === StaticField,
          tag: Tagged.tag,
        }).toEqual({ Plain: true, Tagged: true, Method: true, Field: true, StaticField: true, tag: "Tagged" });

        // A lowered class that no statement follows is the last expression itself.
        const kept = await replTranspiler(options)("class Kept { constructor(public a: number) {} }");
        expect(kept).toMatch(/value: Kept = class Kept\b/);

        // Only a declaration at the top level of a replMode input is followed by a read of its name.
        const nested = await replTranspiler(options)("function inner() { @tagged class Local {} }");
        expect(nested).not.toMatch(/^\s*Local;$/m);
        const notReplMode = await replTranspiler({ ...options, replMode: false })("@tagged class Tagged {}");
        expect(notReplMode).not.toMatch(/^\s*Tagged;$/m);
      },
    );
  });

  describe("object literal detection", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    async function runRepl(code: string, context?: object) {
      const ctx = vm.createContext(context ?? { console, Promise });
      const transformed = transpiler.transformSync(code);
      return await vm.runInContext(transformed, ctx);
    }

    test("{a: 1} parsed as object literal, not block", async () => {
      const result = await runRepl("{a: 1}");
      expect(result.value).toEqual({ a: 1 });
    });

    test("{a: 1, b: 2} parsed as object literal", async () => {
      const result = await runRepl("{a: 1, b: 2}");
      expect(result.value).toEqual({ a: 1, b: 2 });
    });

    test("{foo: await bar()} parsed as object literal", async () => {
      const ctx = vm.createContext({
        bar: async () => 42,
      });
      const code = transpiler.transformSync("{foo: await bar()}");
      const result = await vm.runInContext(code, ctx);
      expect(result.value).toEqual({ foo: 42 });
    });

    test("{x: 1}; is NOT wrapped (has trailing semicolon)", async () => {
      // With semicolon, it's explicitly a block statement
      const code = transpiler.transformSync("{x: 1};");
      // The output should NOT treat this as an object literal
      // It should be a block with a labeled statement, no value wrapper
      expect(code).not.toContain("value:");
      expect(code).toContain("x:");
    });

    test("whitespace around object literal is handled", async () => {
      const result = await runRepl("  { a: 1 }  ");
      expect(result.value).toEqual({ a: 1 });
    });
  });

  describe("edge cases", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    test("empty input", () => {
      const result = transpiler.transformSync("");
      expect(result).toBe("");
    });

    test("whitespace only", () => {
      const result = transpiler.transformSync("   \n\t  ");
      expect(result.trim()).toBe("");
    });

    test("comment only produces empty output", () => {
      // Comments are stripped by the transpiler
      const result = transpiler.transformSync("// just a comment");
      expect(result.trim()).toBe("");
    });

    test("TypeScript types stripped", () => {
      const result = transpiler.transformSync("const x: number = await Promise.resolve(42)");
      expect(result).not.toContain(": number");
    });

    test("multiple await expressions", async () => {
      const ctx = vm.createContext({ Promise });
      const code = transpiler.transformSync("await 1; await 2; await 3");
      const result = await vm.runInContext(code, ctx);
      // Last expression should be wrapped
      expect(result).toEqual({ value: 3 });
    });

    test("destructuring assignment persists", async () => {
      const ctx = vm.createContext({ Promise });
      const code = transpiler.transformSync("var { a, b } = await Promise.resolve({ a: 1, b: 2 })");
      await vm.runInContext(code, ctx);
      expect(ctx.a).toBe(1);
      expect(ctx.b).toBe(2);
    });

    test("array destructuring persists", async () => {
      const ctx = vm.createContext({ Promise });
      const code = transpiler.transformSync("var [x, y, z] = await Promise.resolve([10, 20, 30])");
      await vm.runInContext(code, ctx);
      expect(ctx.x).toBe(10);
      expect(ctx.y).toBe(20);
      expect(ctx.z).toBe(30);
    });
  });

  describe("no transform cases", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    test("async function expression - no async wrapper", () => {
      const result = transpiler.transformSync("async function foo() { await 1; }");
      // await inside async function doesn't trigger TLA transform
      // The top level has no await
      expect(result).not.toMatch(/^\(async/);
    });

    test("arrow async function - no async wrapper", () => {
      const result = transpiler.transformSync("const fn = async () => await 1");
      // await inside arrow function doesn't trigger TLA transform
      expect(result).not.toMatch(/^\(async\s*\(\)/);
    });
  });

  describe("a function declared in a block", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    test.each([
      [
        "const and a switch that calls it first",
        [
          "const f = 1; let r; switch (0) { case 0: r = f(); break; case 1: function f() { return 5 } } [f, r].join()",
          "f",
        ],
        ["1,5", 1],
      ],
      [
        "const and a switch on it",
        ["const f = 1; let r; switch (f) { case 1: r = typeof f; function f() {} } [f, r].join()", "f"],
        ["1,function", 1],
      ],
      [
        "const and a switch with a variable",
        [
          "const f = 1; let r; switch (0) { case 0: let x = 2; case 1: r = f(); break; case 2: function f() { return x } } [f, r].join()",
          "f",
        ],
        ["1,2", 1],
      ],
      [
        "const and a switch in a switch",
        [
          "const f = 1; let r; { switch (2) { case 1: function f() { return 5 } case 2: switch (0) { default: r = f() } } } [f, r].join()",
          "f",
        ],
        ["1,5", 1],
      ],
      [
        "const and a switch in a loop",
        [
          "const f = 1; const r = []; for (const it of [0, 1, 2]) switch (it) { case 1: function f() { return it } break; case 2: r.push(f()); continue; case 0: r.push(f()) } [f, r].join()",
          "f",
        ],
        ["1,0,2", 1],
      ],
      [
        "const and a switch with default in the middle",
        [
          "const f = 1; let r; switch (9) { case 1: r = 0; break; default: r = f(); case 2: function f() { return 5 } } [f, r].join()",
          "f",
        ],
        ["1,5", 1],
      ],
      [
        "const and a labeled switch with two of it",
        [
          "const f = 1; let r; out: switch (0) { case 0: r = f(); for (;;) break out; case 1: function f() { return 4 } function f() { return 5 } } [f, r].join()",
          "f",
        ],
        ["1,5", 1],
      ],
      [
        "nothing, in a switch that does not reach it",
        ["switch (0) { case 0: break; case 1: function f() {} } f", "f"],
        [undefined, undefined],
      ],
      [
        "another in a later case",
        ["switch (0) { case 0: function f() { return 1 } break; case 1: function f() { return 2 } } f()", "f()"],
        [2, 2],
      ],
      ["nothing, in a switch, and an assignment", ["switch (1) { case 1: function f() {} } f = 7; f", "f"], [7, 7]],
      [
        "a function",
        ["function f() { return 1 } { function f() { return 2 } } f.name + f()", "f.name + f()"],
        ["f2", "f2"],
      ],
      [
        "a function, read in front",
        ["const r = f(); { function f() { return 2 } } function f() { return 1 } [r, f()].join()", "f()"],
        ["1,2", 2],
      ],
      ["const", ["const f = 1; { function f() {} } f", "f"], [1, 1]],
      ["let", ["let f = 1; { function f() {} } f", "f"], [1, 1]],
      ["a destructured const", ["const { f } = { f: 1 }; { function f() {} } f", "f"], [1, 1]],
      ["a class", ["class f { static value = 1 }; { function f() {} } f.value", "f.value"], [1, 1]],
      ["const after the block", [";{ function f() {} } const f = 1; f", "f"], [1, 1]],
      ["const and await", ["const f = await 1; { function f() {} } f", "f"], [1, 1]],
      ["const and nested blocks", ["const f = 1; { { function f() {} } } f", "f"], [1, 1]],
      ["const and a loop", ["const f = 1; for (const it of [1]) { function f() {} } f", "f"], [1, 1]],
      ["const and try", ["const f = 1; try { function f() {} } catch {} f", "f"], [1, 1]],
      ["const, switch and await", ["const f = 1; switch (1) { case 1: function f() {} } await 0; f", "f"], [1, 1]],
      ["await", [";{ function f() {} } await 0; typeof f", "typeof f"], ["function", "function"]],
      ["const and switch", ["const f = 1; switch (1) { case 1: function f() {} } f", "f"], [1, 1]],
      [
        "const and a call in the block",
        ["const f = 1; let r; { r = f(); function f() { return 5 } } f + r", "f"],
        [6, 1],
      ],
      ["const and an assignment in the block", ["const f = 1; { function f() {} f = 7 } f", "f"], [1, 1]],
      [
        "a let in the block around it",
        ["let r; { let f = 1; { function f() {} } r = f } r", "typeof f"],
        [1, "undefined"],
      ],
      ["nothing", [";{ function f() {} } typeof f", "typeof f"], ["function", "function"]],
      ["nothing, read in front", ["typeof f; { function f() {} }", "typeof f"], [undefined, "function"]],
      [
        "nothing, read from outside before the declaration",
        ["const g = () => typeof f; let r; { r = g(); function f() {} } r", "typeof f"],
        ["undefined", "function"],
      ],
      ["eval", [';{ function f() {} eval("") } typeof f', "typeof f"], ["function", "function"]],
      [
        "nothing, in a switch",
        ["switch (1) { case 1: function f() {} } typeof f", "typeof f"],
        ["function", "function"],
      ],
      ["nothing, in a block that does not run", ["if (0) { function f() {} } f", "f"], [undefined, undefined]],
      ["var", ["var f = 1; { function f() {} } typeof f", "typeof f"], ["function", "function"]],
      ["an assignment afterwards", [";{ function f() {} } f = 7; f", "f"], [7, 7]],
      ["a strict line", ["'use strict'; const f = 1; { function f() {} } f", "f"], [1, 1]],
      ["const in a function", ["function g() { const f = 1; { function f() {} } return f } g()", "g()"], [1, 1]],
      [
        "nothing in a function",
        ["function g() { { function f() {} } return typeof f } g()", "typeof f"],
        ["function", "undefined"],
      ],
    ])("beside %s", async (_, lines, expected) => {
      const context = vm.createContext({});
      const values: unknown[] = [];
      for (const line of lines) {
        const result = await vm.runInContext(transpiler.transformSync(line), context);
        values.push(result?.value);
      }
      expect(values).toEqual(expected);
    });
  });

  test("a function beside eval in a switch does not hide a variable when minified", () => {
    const transpiler = new Bun.Transpiler({ loader: "js", replMode: true, minify: true });
    const context = vm.createContext();
    vm.runInContext(transpiler.transformSync(`switch (1) { case 1: function f() {} eval(""); } f = 5`), context);
    expect(context.f).toBe(5);
  });

  test("a variable beside a function and eval in a switch persists when minified", () => {
    const transpiler = new Bun.Transpiler({ loader: "js", replMode: true, minify: true });
    const context = vm.createContext();
    const input = `switch (1) { case 1: function f() {} eval(""); } if (1) { var f = 5 } f`;
    const result = vm.runInContext(transpiler.transformSync(input), context);
    expect({ value: result.value, f: context.f }).toEqual({ value: 5, f: 5 });
  });

  describe("import statements", () => {
    const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });

    test("a source import is what import.source() resolves to, and a default import still reads .default", () => {
      const source = transpiler.transformSync(`import source w from "./a.wasm"`);
      // A module source is no namespace: there is no .default to read.
      expect(source).toContain(`value: w = await import.source("./a.wasm")\n`);
      expect(source).not.toContain(".default");
      expect(transpiler.transformSync(`import x from "./m"`)).toContain(`value: x = (await import("./m")).default\n`);
    });
  });

  describe("replMode option", () => {
    test("replMode false by default", () => {
      const transpiler = new Bun.Transpiler({ loader: "tsx" });
      const result = transpiler.transformSync("42");
      // Without replMode, no value wrapper
      expect(result).not.toContain("value:");
    });

    test("replMode true adds transforms", () => {
      const transpiler = new Bun.Transpiler({ loader: "tsx", replMode: true });
      const result = transpiler.transformSync("42");
      // With replMode, value wrapper should be present
      expect(result).toContain("value:");
    });
  });
});
