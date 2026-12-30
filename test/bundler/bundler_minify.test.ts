import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  normalizeBunSnapshot,
  runCommandMaxRSS,
  tempDir,
  withoutAsanQuarantine,
} from "harness";
import mangleCases from "./esbuild/mangle-cases";
import { itBundled, itMinified, type BundlerTestInput } from "./expectBundled";

describe("minified syntax", () => {
  const transpiler = new Bun.Transpiler({
    loader: "jsx",
    target: "browser",
    inline: true,
    minify: { restructure: true, whitespace: true },
    tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "h" } },
  });
  const minify = (code: string) => transpiler.transformSync(code).trim();

  test.each(
    Object.entries({
      ...mangleCases,
      Numbers: [
        ["x = [100, 1000, 1200, 12000, 1e21, 1.5e100]", "x=[100,1e3,1200,12e3,1e21,15e99];"],
        ["x = [0.5, -0.01, 0.001, 0.0001, 0.00012, 1.5, 5e-324]", "x=[.5,-.01,.001,1e-4,12e-5,1.5,5e-324];"],
        ["x = [999999999999, 1000000000001, 0xffff0000ffff0000]", "x=[999999999999,0xe8d4a51001,0xffff0000ffff0000];"],
        ["x = [2 ** 64, 1.7976931348623157e308]", "x=[18446744073709552e3,17976931348623157e292];"],
        ["x = [0..a, 1001..a, 1000..a, 0.5.a, 1000000000001..a]", "x=[0 .a,1001 .a,1e3.a,.5.a,0xe8d4a51001.a];"],
        ["x = a ? 0.5 : 1000 in b", "x=a?.5:1e3 in b;"],
        ["x = (a) => class { #b; c = (a ? 2 : 2).#b }", "x=(a)=>class{#b;c=2 .#b};"],
      ],
      // Libraries find the parameters and the body in `fn.toString()` by the parentheses
      ArrowParameters: [["x = [a => b(a), async (a) => b(a)]", "x=[(a)=>b(a),async(a)=>b(a)];"]],
      OptionalChainOnNull: [
        ["x = [undefined?.a, null?.[a].b(c), null?.(a).b]", "x=[void 0,void 0,void 0];"],
        ["x = (a(), null)?.b.c", "x=(a(),void 0);"],
        ["x = (null?.a).b", "x=(void 0).b;"],
      ],
      JSXSpread: [["x = <a b {...null} {...{ c }} {...d} />", `x=h("a",{b:!0,c,...d});`]],
      IndexedArray: [["x([0, class extends a {}][1])", "x(class extends a{});"]],
      FoldAfterInlining: [
        ["x = () => { let dev = false; return dev ? a() : b() }", "x=()=>b();"],
        ["x = () => { let dev = true; if (!dev) a() }", "x=()=>{};"],
        ["x = () => { let n = 1; return a(`<${n + 2}>`) }", `x=()=>a("<3>");`],
      ],
      // A bookmarklet that evaluates to a string replaces the page
      ArrowCallStays: [["(() => { a.b = 'c' })()", `(()=>{a.b="c"})();`]],
      NoNewTailCalls: [["x = () => { try { return a() } finally {} }", "x=()=>{try{return a()}finally{}};"]],
    }),
  )("%s", (_, cases) => {
    expect(cases.map(([input]) => [input, minify(input)])).toEqual(cases);
  });

  test.each([
    "a = {}; return a != null ? (a.b?.c).d : undefined",
    "return a != null ? (0, a.b)() : undefined",
    "a != null && a.b(log(1)); return a == null ? undefined : /* @__PURE__ */ a.b(log(2)), 0",
    "a = { b() { return this === a } }; return [(a != null ? a.b : undefined)(), (b ? a.b : a.b)``, (() => a.b)()()]",
    "a = { b: 1 }; delete (a != null ? a.b : undefined); delete (b ? a.b : a.b); delete (() => a.b)(); return a",
    "return (() => a?.b)?.().c",
    "return [undefined]?.[0].a",
    "return typeof (a ? unbound : unbound)",
    "return a ? typeof unbound : typeof (0, unbound)",
    "return 1 / (a ? 0 : -0)",
    "with ({ get a() { return log(1) } }) return [a ? a : b, a === null || a === undefined]",
    "with ({ Boolean: () => 1 }) return Boolean(a)",
    "with ({ get c() { log(1) } }) { var c; switch (c) {} }",
    "with ({ get c() { log(1) } }) { { var c; if (c) {} } }",
    "with ({ get c() { log(1) } }) { var c; (() => { c })() }",
    "with ({ get c() { return log(1) } }) { var c; return [c ? c : b, c === null || c === undefined] }",
    "(() => eval('var a = 1'))(); return a",
    "try { (() => document)() } catch { return 1 }",
    "a = (() => class {})(); return a.name",
    "a = '1'; return a + 1n === 11n",
    "return [Boolean(...[], 0, log(1)), Boolean(...''), Number(1n), /a/ig.toString(), String.fromCharCode(233, 0xd800)]",
    "return { ...{ a: 1, get b() { return this.a } } }",
    "a = { get c() { b = 1 } }; const d = b; if (a) log({ ...a, d })",
    "a = { __proto__: { c: 1 }, ...{ m() { return super.c } }, ...{ [b]() { return eval('super.c') } } }; return [a.m(), a[b]()]",
    "return [{ ['__proto__']: 1 }, { ...{ __proto__: { a: 1 } } }.a, { '01': 1, '-0': 2, [-1]: 3, [`a-b`]: 4, ['a' + 'b']: 5 }]",
    "let __proto__ = null; return typeof { __proto__, a: __proto__ }.toString",
    "const c = 'a-b'; return [{ [c]: class {} }[c].name, { ['d']: () => {} }.d.name, { e: function () {}, f: 1 }.e.name]",
    "new class { ['constructor']() { log(1) } static ['constructor'] = 1 }",
    "return Object.keys(new class { ['#constructor'] = 1; static ['#constructor']() {} })",
    "(async () => { ({ then: () => log(1) }).valueOf() })()",
    "for (;;) { if (g().next().done) break; function* g() {} }",
    "for (;;) { if (log(a = () => c) > 1) break; let c = 1; log(a()) }",
    "a = 'b' in {} || 1; for (; log(a) < 2; );",
    "var c = 'b' in {}, d = () => 'b' in {}; for (; log(c) < 2; ) log(d())",
    "if (g().next().value) return; log(1); function* g() {}",
    "switch (a) { case undefined: c = 1; break; var c } return 'c' in globalThis",
    "switch (a) { case 1: let c; break; default: return typeof c }",
    "switch (a) { case typeof c: let c }",
    "for (a of [1, 2]) switch (a) { case 1: if (a) break; log(0); break; default: log(a) }",
    "try { throw 1 } catch (c) { var c = 2 } return c",
    "try { throw 1 } catch (c) { return eval('c') }",
    "a = { toString() { log(1) } }; !class { static [a] = -1n }; return 1",
    "a = { toString() { log(1) } }; void class { [a]() {} }; return 1",
    "a = { toString() { log(1) } }; return [class { static [a] = 1 }, 2][1]",
    "!class extends a {}; return 1",
    "((c = c) => {})(); return 1",
    "(function (c = [typeof d], d) {})(); return 1",
    "((c, d = c, e = () => e) => {})(); return 1",
    "(function () { try { class C extends a {} } catch { log(1) } })(); return 2",
    "try { return Boolean(class extends a {}) } catch { return false }",
    "try { const C = class extends a {}; return C ? 'yes' : 'no' } catch { return 'no' }",
    "try { const C = [class extends a {}]; return C ? 'yes' : 'no' } catch { return 'no' }",
    "try { const C = class { static D = class extends a {} }; return C ? 'yes' : 'no' } catch { return 'no' }",
    "try { return { C: class extends a {}, is: true }.is } catch { return false }",
    "switch (0) { case class extends a {}: } return 1",
    "switch (0) { case class extends a {}: break; case 1: } return 1",
    "switch (class extends a {}) { case 1: } return 1",
    "a = { toString() { log(1) } }; switch (0) { case class { [a] = 1 }: } return 1",
    "if (0 === class extends a {}) {} return 1",
    "try { [0].map(() => { (() => { class C extends a {} })() }) } catch { return false }",
    "if (a) x: for (;;) { if (b) break x } else log(1)",
    "return [null?.a[(0, 'b')], undefined?.()[true && 'b'].c()]",
    "for (const g of [async function* () { return void log(0) }, async function* () { if (!a) return; return 1 }]) g().next().then(() => log(g === b)), b = g",
  ])("means the same: %s", async body => {
    async function run(code: string) {
      const log: unknown[] = [];
      try {
        log.push(
          new Function(`${code}; return f`)()((value: unknown) => log.push(typeof value === "function" || value)),
        );
      } catch (error) {
        log.push((error as Error).name);
      }
      await new Promise(setImmediate);
      return log;
    }
    const code = `function f(log, a, b) { ${body} }`;
    const expected = await run(code);
    expect(expected).not.toContain("SyntaxError");
    expect(await run(minify(code))).toEqual(expected);
  });

  test("an empty `if` still tests whether a class extends a constructor", () => {
    const transpiler = new Bun.Transpiler({ minify: { syntax: true } });
    expect(transpiler.transformSync("export default b => { if (0 === class extends b {}) {} }")).toContain(
      "class extends b",
    );
    expect(transpiler.transformSync("export default b => { if (0 === class {}) {} }")).not.toContain("class");
  });

  test.each([
    ["if (a === #) return #;", 4999],
    ["if (a === #) return log(#);", undefined],
    ["if (a === #) return; log(#);", undefined],
    ["if (a === #) return 1;", 1],
  ])("a long run of `%s` does not nest deeply", (statement, expected) => {
    const body = Array.from({ length: 5000 }, (_, i) => statement.replaceAll("#", String(i))).join("");
    const code = minify(`function f(log, a) { ${body} return a + 1 }`);
    expect(code.split(/[?{]/).length).toBeLessThan(300);
    expect(new Function(`${code}; return f`)()(() => {}, 4999)).toBe(expected);
  });

  test.each([
    "if (a === #) return 1;",
    "if (a === #) {} else ",
    "if (a === #) b = 1; else ",
    "if (!a[#]) b = #; else ",
    "a === # ? b = 1 : ",
  ])("a long chain of `%s` does not become one expression", link => {
    const body = Array.from({ length: 200 }, (_, i) => link.replaceAll("#", String(i))).join("");
    const code = minify(`function f(a, b) { ${body} b = 2; b() }`);
    expect(Math.max(...code.split(/[;:]/).map(run => run.split(/\?|\|\|/).length))).toBeLessThan(140);
  });

  test.each([
    ["if (a === #) {} else ", "log(a)"],
    ["if (a === #) {} else ", "return 1"],
    ["if (a === #) {} else if (a === -#) return #; else ", "return 1"],
    ["if (!(a !== #)) {} else ", "return 1"],
    ["if (!a[#]) return #; else ", "return 1"],
    ["if (!a[#]) throw #; else ", "throw 1"],
    ["if (!a[#]) for (;;) return #; else ", "return 1"],
  ])("a long chain of `%s` before `%s` does not nest deeply", (link, last) => {
    // An unoptimized build runs out of stack in the parser at about 800
    const length = 600 / link.match(/\bif\b/g)!.length;
    const chain = Array.from({ length }, (_, i) => link.replaceAll("#", String(i + 1))).join("");
    const before = `function f(log, a) { ${chain} ${last} }`;
    const after = minify(before);
    // "else if" and "a ? 1 : b ? 2 : 3" do not add a level, but "a ? b ? 3 : 2 : 1" does
    expect(after.replaceAll("else if", "").match(/\bif\b|\?a/g)!.length).toBeLessThan(300);

    const ones = (length: number) => Array.from({ length }, () => 1);
    for (const a of [1, 200, length, -200, -length, 2000, ones(0), ones(200), ones(length), ones(length + 1)]) {
      const run = (code: string) => {
        const logged: unknown[] = [];
        try {
          return [new Function(`${code}; return f`)()((value: unknown) => logged.push(value), a), logged];
        } catch (thrown) {
          return [String(thrown)];
        }
      };
      expect(run(after)).toEqual(run(before));
    }
  });

  test.each([
    ["a[#] ? ", "1", " : 0"],
    ["a[#] ? ", "log(a.length)", " : 0"],
    ["a[#] ? ", "a[#]", " : b"],
    ["a[#] && (", "a.length", ")"],
    ["a[#] || (", "a.length", ")"],
    ["a[#] ?? (", "a.length", ")"],
  ])("a long nest of `%s%s%s` gets few parentheses", (open, inner, close) => {
    const length = 400;
    const opens = Array.from({ length }, (_, i) => open.replace("#", String(i))).join("");
    const nest = opens + inner.replace("#", "0") + Buffer.alloc(close.length * length, close);
    const before = `function f(log, a, b) { return ${nest} }`;
    const after = minify(before);
    let depth = 0;
    let deepest = 0;
    for (const [token] of after.matchAll(/[()]/g)) {
      depth += token === "(" ? 1 : -1;
      deepest = Math.max(deepest, depth);
    }
    expect(deepest).toBeLessThan(10);

    const filled = (count: number, value: unknown) => Array.from({ length: count }, () => value);
    for (const a of [filled(0, 1), filled(200, 1), filled(length, 1), filled(length, 0), filled(length, null)]) {
      const run = (code: string) => {
        const logged: unknown[] = [];
        return [new Function(`${code}; return f`)()((value: unknown) => logged.push(value), a, 2), logged];
      };
      expect(run(after)).toEqual(run(before));
    }
  });

  test("branches with long tests do not become one expression", () => {
    const branch = `if (${Array(100).fill("a()").join("||")}) return 1;`;
    const code = minify(`function f(a) { ${Array(20).fill(branch).join("")} a() }`);
    expect(Math.max(...code.split(";").map(run => run.split("||").length))).toBe(200);
  });

  test("only so many nested tests are joined", () => {
    expect(minify(`function f(a) { ${Buffer.alloc(8 * 50, "if (a())")} throw a }`).match(/\bif\b/g)).toHaveLength(2);
  });

  test("deeply nested branches do not become one expression", () => {
    const code = minify(`function f(a) { ${Buffer.alloc(15 * 70, "if (a()) { a();")} ${Buffer.alloc(70, "}")} }`);
    expect(code).toMatch(/\bif ?\(/);
  });

  test("a spread stays if it has more items than a call can have arguments", () => {
    expect(minify(`f(...[${Buffer.alloc(2 * 65536, "0,")}])`).slice(0, 8)).toBe("f(...[0,");
  });

  test.each([
    ["= 1", "a(x#)", "return [@]"],
    ["", "x#", "return [@]"],
    ["= []", "x#", "if (a) a = [@]; return a"],
    ["= []", "x#", "switch (a) { case String: a = [@] } return a"],
  ])("only so many of `let x %s` are searched for as `%s` in `%s`", (value, use, stmt) => {
    const withVariables = (length: number) => {
      const list = (item: string) => Array.from({ length }, (_, i) => item.replace("#", String(i))).join();
      return `function f(a) { let ${list(`x# ${value}`)}; ${stmt.replace("@", list(use))} }`;
    };
    expect(minify(withVariables(20))).not.toContain("let");
    const [before, after] = [withVariables(500), minify(withVariables(500))];
    expect(after).toContain("let");
    expect(new Function(`${after}; return f(String)`)()).toEqual(new Function(`${before}; return f(String)`)());
  });

  test("is not what bun run does", () => {
    const code = `function f(a) {\n  while (a)\n    if (typeof a === "string")\n      a = (() => Boolean(a ? a : 0.5))();\n  a();\n  a();\n  return;\n}\n`;
    expect(new Bun.Transpiler({ loader: "js", target: "bun" }).transformSync(code)).toBe(code);
  });
});

describe("bundler", () => {
  // A direct eval at the top level of a file the bundler wraps in a CommonJS
  // closure can reach that file's top-level names, so they are not renamed.
  itBundled("minify/DirectEvalKeepsTopLevelNamesOfWrappedFile", {
    files: {
      "/entry.js": /* js */ `
        var secret = 'top'
        function helper() { return 'fn' }
        console.log(eval('secret'), eval('helper()'))
      `,
    },
    minifyIdentifiers: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("secret");
    },
    run: { stdout: "top fn" },
  });

  // A symbol read through a `with` body keeps its original name. The renamer
  // must not give that name to another symbol the body can see, such as the
  // parameter of the enclosing function: `function f(obj) { var t = 1; with
  // (obj) { return t } }` printed as `function f(t) { var t = 1; with (t)
  // return t }` reads the local instead of `obj.t`. Each `f_` function pins
  // one of the 54 single-character names the minifier can produce, so
  // whichever name the (most used) parameter slot gets, one `with` body breaks
  // without the fix. `hoisted` and `merged` declare the pinned `var` twice, so
  // the reference that the `with` pins is a link to the function-level symbol,
  // which has to keep its name too. `braceless` declares the `var` in the
  // `with` scope itself, which the hoisting walk starts above.
  const singleCharNames = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$"];
  const withPinnedNamesSource = [
    ...singleCharNames.map(n => `function f_${n}(obj) { var ${n} = 1; obj.p; obj.p; with (obj) { return ${n}; } }`),
    "function hoisted(obj) { var t = 1; obj.p; obj.p; with (obj) { var t = 2; } return [t, obj.t]; }",
    "function merged(obj) { var t = 1; obj.p; obj.p; { var t = 2; with (obj) { return t; } } }",
    "function braceless(obj) { obj.p; obj.p; with (obj) var t = 2; return [t, obj.t]; }",
    "const bad = [];",
    ...singleCharNames.map(n => `if (f_${n}({}) !== 1 || f_${n}({ ${n}: 9 }) !== 9) bad.push("${n}");`),
    `if (JSON.stringify([hoisted({}), hoisted({ t: 9 })]) !== "[[2,null],[1,2]]") bad.push("hoisted");`,
    `if (merged({}) !== 2 || merged({ t: 9 }) !== 9) bad.push("merged");`,
    `if (JSON.stringify([braceless({}), braceless({ t: 9 })]) !== "[[2,null],[null,2]]") bad.push("braceless");`,
    "console.log(JSON.stringify(bad));",
  ].join("\n");
  itBundled("minify/WithStatementPinnedNameNotReusedByEnclosingScope", {
    files: {
      "/entry.js": withPinnedNamesSource,
    },
    format: "cjs",
    minifyIdentifiers: true,
    run: { stdout: "[]" },
  });
  // `bun build --no-bundle` names symbols through the same reserved set.
  itBundled("minify/WithStatementPinnedNameNotReusedByEnclosingScopeNoBundle", {
    files: {
      "/entry.js": withPinnedNamesSource,
    },
    bundling: false,
    format: "cjs",
    minifyIdentifiers: true,
    run: { stdout: "[]" },
  });
  // A direct eval in a class keeps the `#private` names of that class. The
  // names of a class next to the eval are renamed, and that class can read the
  // kept ones: `class A { #n; m() { eval(""); return class { #x; g(o) { return
  // o.#n } } } }` printed with `#n` for `#x` reads the inner field. `Outer`
  // keeps all 54 one-character names and `Inner` reads each of them, so
  // whichever name the minifier has for `#own`, it is one of those without the fix.
  const evalPinnedPrivateNamesSource = [
    "export function f() {",
    "  class Outer {",
    ...singleCharNames.map(n => `    #${n} = "${n}";`),
    "    make() {",
    '      eval("1");',
    "      return class Inner {",
    '        #own = "own";',
    `        read(o) { return [${singleCharNames.map(n => `o.#${n}`).join(", ")}].join("") + this.#own; }`,
    "      };",
    "    }",
    "  }",
    "  const outer = new Outer();",
    "  return new (outer.make())().read(outer);",
    "}",
  ].join("\n");
  const evalPinnedPrivateNamesOutput = singleCharNames.join("") + "own";
  // `Outer` keeps every name of one character, so `#own` gets a new `#private`
  // name of two. As a public field, or with the name `#own`, it would print the same.
  const renamedOwnField = /#[\w$]{2} = "own"/;
  itBundled("minify/DirectEvalPinnedPrivateNameNotReusedByNestedClass", {
    files: {
      "/entry.js": evalPinnedPrivateNamesSource + "\nconsole.log(f());",
    },
    minifyIdentifiers: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(renamedOwnField);
    },
    run: { stdout: evalPinnedPrivateNamesOutput },
  });
  itBundled("minify/DirectEvalPinnedPrivateNameNotReusedByNestedClassNoBundle", {
    files: {
      "/entry.js": evalPinnedPrivateNamesSource + "\nconsole.log(f());",
    },
    bundling: false,
    minifyIdentifiers: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(renamedOwnField);
    },
    run: { stdout: evalPinnedPrivateNamesOutput },
  });
  // `Inner extends Outer` has the fields of both classes, so the wrong read
  // does not throw: `this.#n` gives the value of the inner field.
  itBundled("minify/DirectEvalPinnedPrivateNameNotReusedBySubclass", {
    files: {
      "/entry.js": [
        "class Outer {",
        ...singleCharNames.map(n => `  #${n} = "${n}";`),
        "  static make() {",
        '    eval("1");',
        "    return class Inner extends Outer {",
        '      #own = "own";',
        `      read() { return [${singleCharNames.map(n => `this.#${n}`).join(", ")}].join("") + this.#own; }`,
        "    };",
        "  }",
        "}",
        "console.log(new (Outer.make())().read());",
      ].join("\n"),
    },
    minifyIdentifiers: true,
    run: { stdout: evalPinnedPrivateNamesOutput },
  });
  // The names of a chunk come from one table: a class of another file takes
  // the same names as `Inner`.
  itBundled("minify/DirectEvalPinnedPrivateNameNotReusedAcrossFiles", {
    files: {
      "/entry.js": /* js */ `
        import { f } from "./pinned.js";
        import { Counter } from "./counter.js";
        console.log(f(), new Counter().bump());
      `,
      "/pinned.js": evalPinnedPrivateNamesSource,
      "/counter.js": /* js */ `
        export class Counter { #count = 1; #step = 2; bump() { return (this.#count += this.#step); } }
      `,
    },
    minifyIdentifiers: true,
    run: { stdout: evalPinnedPrivateNamesOutput + " 3" },
  });
  itBundled("minify/DirectEvalPinnedPrivateNameNotReusedWithSplitting", {
    files: {
      "/a.js": /* js */ `
        import { f } from "./pinned.js";
        console.log("a", f());
      `,
      "/b.js": /* js */ `
        import { f } from "./pinned.js";
        console.log("b", f());
      `,
      "/pinned.js": evalPinnedPrivateNamesSource,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minifyIdentifiers: true,
    outdir: "/out",
    format: "esm",
    backend: "cli",
    run: [
      { file: "/out/a.js", stdout: "a " + evalPinnedPrivateNamesOutput },
      { file: "/out/b.js", stdout: "b " + evalPinnedPrivateNamesOutput },
    ],
  });
  // The same reserved names without --minify. The parameter "require_dep"
  // meets the wrapper of dep.cjs, which the function calls, so it is numbered.
  // It cannot take "require_dep2", the `var` that the `with` body reads.
  itBundled("minify/WithStatementPinnedNameNotReusedWithoutMinify", {
    files: {
      "/entry.js": /* js */ `
        const { read } = require("./sloppy.cjs");
        console.log(JSON.stringify([read("arg", {}), read("arg", { require_dep2: 9 })]));
      `,
      "/sloppy.cjs": /* js */ `
        module.exports.read = function (require_dep, obj) {
          var require_dep2 = 1;
          var seen = require_dep + "," + require("./dep.cjs").value;
          with (obj) {
            return [seen, require_dep2];
          }
        };
      `,
      "/dep.cjs": /* js */ `
        module.exports.value = "dep";
      `,
    },
    format: "cjs",
    minifyIdentifiers: false,
    run: { stdout: `[["arg,dep",1],["arg,dep",9]]` },
  });
  // `bun build --no-bundle` keeps the export names. They were pinned after the
  // reserved names were computed, so a local in a nested function could take
  // one of them and shadow the export it reads.
  itBundled("minify/NoBundleExportNameNotReusedByLocal", {
    files: {
      "/entry.js": [
        ...singleCharNames.map(n => `export const ${n} = "${n}";`),
        "export function check() {",
        "  let local = 0; local; local;",
        "  const bad = [];",
        ...singleCharNames.map(n => `  if (${n} !== "${n}") bad.push("${n}");`),
        "  return bad;",
        "}",
        "console.log(JSON.stringify(check()));",
      ].join("\n"),
    },
    bundling: false,
    minifyIdentifiers: true,
    run: { stdout: "[]" },
  });
  // Every kind of export takes one-character names here, and each test below
  // declares 54 other names, one for each one-character name the minifier can
  // produce. So every export name is wanted by one of them, whatever the
  // character frequency of the file is.
  const exportKinds: ((n: string) => [declaration: string, read: string])[] = [
    n => [`export const ${n} = "${n}";`, n],
    n => [`export let ${n} = "${n}";`, n],
    n => [`export var ${n} = "${n}";`, n],
    n => [`export function ${n}() { return "${n}"; }`, `${n}()`],
    n => [`export class ${n} { static value = "${n}"; }`, `${n}.value`],
    n => [`const ${n} = "${n}"; export { ${n} };`, n],
    n => [`export const { ${n} } = { ${n}: "${n}" };`, n],
  ];
  const everyExportKind = singleCharNames.map((n, i) => exportKinds[i % exportKinds.length](n));
  const exportDeclarations = everyExportKind.map(([declaration]) => declaration);
  const exportChecks = singleCharNames.map((n, i) => `if (${everyExportKind[i][1]} !== "${n}") bad.push("${n}");`);
  // A parameter, a local and a catch binding of a function that reads the
  // exports: `export const t = ...; export function label(item) { return
  // t(item.name) }` printed as `function label(t) { return t(t.name) }`.
  itBundled("minify/NoBundleExportNameNotReusedInFunction", {
    files: {
      "/entry.js": [
        ...exportDeclarations,
        `export function check(${singleCharNames.map((_, i) => `param${i} = ${i}`).join(", ")}) {`,
        "  const bad = [];",
        `  let local = [${singleCharNames.map((_, i) => `param${i}`).join(", ")}].join();`,
        `  if (local !== "${singleCharNames.map((_, i) => i).join()}") bad.push("params " + local);`,
        "  try { throw local.length; } catch (caught) { if (caught !== local.length) bad.push('caught ' + caught); }",
        ...exportChecks,
        "  return bad;",
        "}",
        "console.log(JSON.stringify(check()));",
      ].join("\n"),
    },
    bundling: false,
    minifyIdentifiers: true,
    run: { stdout: "[]" },
  });
  // An import and a private top-level name: `import { a } from "./x.js";
  // export const t = a` printed as `import { a as t } from "./x.js"; export
  // const t = t`, which does not parse.
  itBundled("minify/NoBundleExportNameNotReusedAtTopLevel", {
    files: {
      "/entry.js": [
        `import fromDefault, { fromNamed } from "./imported.js";`,
        `import * as fromNamespace from "./imported.js";`,
        `function privateFunction() { return "function"; }`,
        `class PrivateClass { static value = "class"; }`,
        ...singleCharNames.map((_, i) => `const private${i} = ${i};`),
        ...exportDeclarations,
        "const bad = [];",
        `const imports = [fromDefault, fromNamed, fromNamespace.fromNamed, privateFunction(), PrivateClass.value].join();`,
        `if (imports !== "default,named,named,function,class") bad.push("imports " + imports);`,
        `const privates = [${singleCharNames.map((_, i) => `private${i}`).join(", ")}].join();`,
        `if (privates !== "${singleCharNames.map((_, i) => i).join()}") bad.push("privates " + privates);`,
        ...exportChecks,
        "console.log(JSON.stringify(bad));",
      ].join("\n"),
      "/imported.js": `export const fromNamed = "named"; export default "default";`,
    },
    bundling: false,
    minifyIdentifiers: true,
    run: { stdout: "[]" },
  });
  // The second `var t` replaces the symbol of the export, which then links to
  // it. The pin has to follow that link: `export var t = 1; var t = 2` printed
  // as `export var r = 1; var r = 2` exports no `t`.
  itBundled("minify/NoBundleExportNameKeptWhenDeclaredAgain", {
    files: {
      "/entry.js": `export var t = 1;\nvar t = 2;\nexport function read() { return t; }`,
    },
    runtimeFiles: {
      "/importer.js": `import { t, read } from "./out.js";\nconsole.log(t, read());`,
    },
    bundling: false,
    minifyIdentifiers: true,
    run: { file: "/importer.js", stdout: "2 2" },
  });
  itBundled("minify/DefaultExportOfNamedExpressionAcrossChunks", {
    files: {
      "/a.js": /* js */ `
        import inc from './inc.js'
        import User from './user.js'
        import Decorated from './decorated.js'
        console.log("a", inc(1), new User(1).value, new Decorated().kind)
      `,
      "/b.js": /* js */ `
        import inc from './inc.js'
        import User from './user.js'
        import Decorated from './decorated.js'
        console.log("b", inc(2), new User(2).value, new Decorated().kind)
      `,
      "/inc.js": /* js */ `
        export default (function inc(n) { return n + 1 })
      `,
      "/user.js": /* js */ `
        export default (class User { constructor(value) { this.value = value } })
      `,
      "/decorated.js": /* js */ `
        function dec(value) { return value }
        export default @dec class Decorated { kind = "decorated" }
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minifyIdentifiers: true,
    outdir: "/out",
    format: "esm",
    backend: "cli",
    run: [
      { file: "/out/a.js", stdout: "a 2 1 decorated" },
      { file: "/out/b.js", stdout: "b 3 2 decorated" },
    ],
  });
  itBundled("minify/DefaultExportOfNamedExpressionKeepsItsName", {
    files: {
      "/entry.js": /* js */ `
        import Controller from './controller.js'
        import Model from './model.js'
        console.log(Controller.name, Model.name)
      `,
      "/controller.js": /* js */ `
        export default (function Controller(a) { return a })
      `,
      "/model.js": /* js */ `
        export default (class Model { value = 1 })
      `,
    },
    minifySyntax: true,
    run: { stdout: "Controller Model" },
  });
  itBundled("minify/ParameterDeclaredAgainInBody", {
    files: {
      "/entry.js": /* js */ `
        function withVar(a, read = other => a) { var a = 3; return [a, read(9)]; }
        function withFunction(a, read = other => a) { function a() {} return [typeof a, read(9)]; }
        function withTwoVars(a, read = () => { let other = [9]; return other.length && a; }) { var a, a; return read(); }
        function underIf(a, read = other => a) { if (read) var a = 3; return [a, read(9)]; }
        const arrow = ({ a }, read = other => a) => { var a = 3; return [a, read(9)]; };
        console.log(JSON.stringify([withVar(7), withFunction(7), withTwoVars(7), underIf(7), arrow({ a: 7 })]));
      `,
    },
    minifyIdentifiers: true,
    run: { stdout: '[[3,7],["function",7],7,[3,7],[3,7]]' },
  });
  itBundled("minify/TemplateStringFolding", {
    files: {
      "/entry.js": /* js */ `
        capture(\`\${1}-\${2}-\${3}-\${null}-\${undefined}-\${true}-\${false}\`);
        capture(\`\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C\`.length)
        capture(\`\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C\`.length === 8)
        capture(\`\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C\`.length == 8)
        capture(\`\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C\`.length === 1)
        capture(\`\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C\`.length == 1)
        capture("\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C".length)
        capture("\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C".length === 8)
        capture("\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C".length == 8)
        capture("\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C".length === 1)
        capture("\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C".length == 1)
        capture('\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C'.length)
        capture('\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C'.length === 8)
        capture('\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C'.length == 8)
        capture('\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C'.length === 1)
        capture('\\uD83D\\uDE0B \\uD83D\\uDCCB \\uD83D\\uDC4C'.length == 1)
        capture(\`😋📋👌\`.length === 6)
        capture(\`😋📋👌\`.length == 6)
        capture(\`😋📋👌\`.length === 2)
        capture(\`😋📋👌\`.length == 2)
        capture(\`\\n\`.length)
        capture(\`\n\`.length)
        capture("\\uD800\\uDF34".length)
        capture("\\u{10334}".length)
        capture("𐌴".length)
      `,
    },
    capture: [
      '"1-2-3-null-undefined-true-false"',
      "8",
      "!0",
      "!0",
      "!1",
      "!1",
      "8",
      "!0",
      "!0",
      "!1",
      "!1",
      "8",
      "!0",
      "!0",
      "!1",
      "!1",
      "!0",
      "!0",
      "!1",
      "!1",
      "1",
      "1",
      "2",
      "2",
      "2",
    ],
    minifySyntax: true,
    target: "bun",
  });
  itBundled("minify/StringAdditionFolding", {
    files: {
      "/entry.js": /* js */ `
        capture("Objects are not valid as a React child (found: " + (childString === "[object Object]" ? "object with keys {" + Object.keys(node).join(", ") + "}" : childString) + "). " + "If you meant to render a collection of children, use an array " + "instead.")
      `,
    },
    capture: [
      '"Objects are not valid as a React child (found: " + (childString === "[object Object]" ? "object with keys {" + Object.keys(node).join(", ") + "}" : childString) + "). If you meant to render a collection of children, use an array instead."',
    ],
    minifySyntax: true,
  });
  itBundled("minify/FunctionExpressionRemoveName", {
    files: {
      "/entry.js": /* js */ `
        export var AB = function A() { };
        export var CD = function B() { return 1; };
        export var EF = function C() { C(); };
        export var GH = function() { };
        export var IJ = class D { };
        export var KL = class E { constructor() {} };
        export var MN = class F { method() { return F; } };
        export var OP = class { };
      `,
    },
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // With minify-identifiers, variable names are minified but we check function/class name removal
      // Function names with 0 usage should be removed
      expect(code).toMatch(/var \w+ = function\(\) \{/); // AB function without name
      expect(code).toContain("return 1"); // CD function
      // Function name with self-reference should be kept (minified)
      expect(code).toMatch(/function \w+\(\) \{\s*\w+\(\)/); // EF function with self-reference
      // Class names with 0 usage should be removed
      expect(code).toMatch(/\w+ = class \{/); // Classes without names
      // Class name with self-reference should be kept (minified)
      expect(code).toMatch(/class \w+ \{[\s\S]*return \w+/); // MN class with self-reference
    },
    minifySyntax: true,
    minifyIdentifiers: true,
    target: "bun",
  });
  itBundled("minify/ImportedConstantsAreFoldedIfThatIsShorter", {
    files: {
      "/entry.js": `import { a, b } from "./b.js"; f(100 / a, 0.1 * a, a + 1, a * 2, a << 1, a << 24, b >>> 0, b ** a, a - b);`,
      "/b.js": `export const a = 3, b = -1;`,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyRestructure: true,
    onAfterBundle: api => api.expectFile("/out.js").toBe("f(100/3,.1*3,4,6,6,3<<24,-1>>>0,(-1)**3,4);\n"),
  });
  itBundled("minify/KeepNamesPreservesNames", {
    files: {
      "/entry.js": /* js */ `
        export var AB = function A() { };
        export var CD = function B() { return 1; };
        export var EF = function C() { C(); };
        export var GH = function() { };
        export var IJ = class D { };
        export var KL = class E { constructor() {} };
        export var MN = class F { method() { return F; } };
        export var OP = class { };
      `,
    },
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // With keepNames, all names should be preserved even when minifying
      expect(code).toContain("function A()");
      expect(code).toContain("function B()");
      expect(code).toContain("function C()");
      expect(code).toContain("class D");
      expect(code).toContain("class E");
      expect(code).toContain("class F");
      // Anonymous functions/classes stay anonymous
      expect(code).toMatch(/\w+ = function\(\) \{\}/); // GH stays anonymous
      expect(code).toMatch(/\w+ = class \{\s*\}/); // OP stays anonymous
    },
    minifySyntax: true,
    minifyIdentifiers: false, // Don't minify identifiers to make testing easier
    keepNames: true,
    target: "bun",
  });
  const keptNames = /* js */ `
    const log = (...values) => console.log(values.map(value => value.name).join());
    log(hoisted, hoisted(), function named() {}, class Named {}, new function Ctor() {}().constructor);
    function hoisted() { "use strict"; return afterReturn; function afterReturn() {} }

    const arrow = () => {}, Anonymous = class extends class {} {};
    let assigned, or, and = 1, nullish;
    assigned = () => {}, or ||= function () {}, and &&= class {}, nullish ??= async () => {};
    log(arrow, Anonymous, assigned, or, and, nullish);

    var [item = () => {}] = [], { shorthand = () => {}, key: value = class {} } = {};
    log(item, shorthand, value);
    [item = function* () {}] = [], { shorthand = class {}, key: value = () => {} } = {};
    ((param = () => {}) => log(item, shorthand, value, param))();

    class Fields { static own = { name: this.name }; #private = () => {}; public = this.#private }
    class OwnName { static get name() { return "getter" } }
    function once() { const single = () => {}; return single }
    function id(x) { return x }
    const unnamed = id(() => {});
    { log(Fields.own, new Fields().public, OwnName, once(), unnamed, block); function block() {} }
  `;
  const keptNamesStdout = [
    "hoisted,afterReturn,named,Named,Ctor",
    "arrow,Anonymous,assigned,or,and,nullish",
    "item,shorthand,value",
    "item,shorthand,value,param",
    "Fields,#private,getter,single,,block",
  ].join("\n");
  for (const minify of [false, true]) {
    for (const splitting of [false, true]) {
      itBundled(`minify/KeepNames${minify ? "Minified" : "Collisions"}${splitting ? "Splitting" : ""}`, {
        files: {
          "/entry.js": /* js */ `
            import a, { Object } from "./a.js";
            import b from "./b.js";
            const c = await import("./c.js");
            console.log(a.name, b.name, c.default.name, Object.name);
          `,
          "/a.js": keptNames + `export default function () {} export function Object() {}`,
          "/b.js": keptNames + `export default class {}`,
          "/c.js": keptNames + `export default () => {}`,
        },
        outdir: "/out",
        splitting,
        target: "bun",
        keepNames: true,
        minifySyntax: minify,
        minifyWhitespace: minify,
        minifyIdentifiers: minify,
        run: { file: "/out/entry.js", stdout: (keptNamesStdout + "\n").repeat(3) + "default default default Object" },
      });
    }
  }
  itBundled("minify/KeepNamesLeavesTheFirstParametersOfAClass", {
    files: {
      "/entry.js": /* js */ `
        import * as other from "./other.js";
        class A {}
        class B { constructor(b) {} field }
        class C { constructor(c) {} static method() {} field }
        class D { constructor(d) {} field; static seen = this.name }
        class E { get; static seen = this.name; static constructor(x) {} ["constructor"](y) {} constructor(e) {} field }
        class F { static instance; constructor(f) {} }
        for (const it of [A, B, C, D, E, F]) console.log(it.name, /\\((.*?)\\)/.exec(it)?.[1]);
        console.log(D.seen, E.seen, Object.keys(other).length);
      `,
      "/other.js": `export class A {} export class B {} export class C {} export class D {} export class E {} export class F {}`,
    },
    keepNames: true,
    minifyWhitespace: true,
    target: "bun",
    run: { stdout: "A undefined\nB b\nC c\nD d\nE x\nF f\nD E 6" },
  });
  itBundled("minify/KeepNamesEvaluatesComputedKeysInOrder", {
    files: {
      "/entry.js": /* js */ `
        class Example { static [console.log("field")] = console.log(this.name); [console.log("method")]() {} }
      `,
    },
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "field\nmethod\nExample" },
  });
  itBundled("minify/KeepNamesNoBundle", {
    files: { "/entry.js": keptNames },
    bundling: false,
    keepNames: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    // `bun run` would inline `single`.
    run: { stdout: keptNamesStdout, runtime: "node" },
  });
  for (const bundling of [true, false]) {
    itBundled(`minify/KeepNamesToStringIsSelfContained${bundling ? "" : "NoBundle"}`, {
      files: {
        "/entry.js": /* js */ `
          export var Object = null;
          function worker() {
            const arrow = () => {};
            function inner() {}
            return [arrow.name, inner.name, class Local {}.name];
          }
          class Processor {}
          class WithStatic { static id = 1 }
          const elsewhere = value => new Function("return " + value)();
          console.log(worker.name, ...elsewhere(worker)(), elsewhere(WithStatic).name);
          console.log(Processor.name, typeof new (elsewhere(Processor))());
        `,
      },
      bundling,
      keepNames: true,
      minifySyntax: true,
      minifyIdentifiers: true,
      run: { stdout: "worker arrow inner Local WithStatic\nProcessor object" },
    });
    itBundled(`minify/KeepNamesUsesNoHelperOutsideOfAFunction${bundling ? "" : "NoBundle"}`, {
      files: {
        "/entry.js": /* js */ `
          function many() { function f1() {} function f2() {} function f3() {} return [f1, f2, f3]; }
          function one() { function f4() {} const a = () => {}; class C1 {} return [f4, a, C1]; }
          const parameter = (b = () => {}) => [b];
          class Fields { #c = () => {}; all = [this.#c, function f5() {}, class C2 {}] }
          const Expression = class {};
          const elsewhere = value => new Function("return " + value)();
          const log = values => console.log(values.map(value => value.name).join());
          log([many, one, parameter, Fields, Expression]);
          log([many, one, parameter].flatMap(value => elsewhere(value)()));
          log(new (elsewhere(Fields))().all);
          export {};
        `,
      },
      bundling,
      keepNames: true,
      minifyIdentifiers: true,
      minifyWhitespace: true,
      run: { stdout: "many,one,parameter,Fields,Expression\nf1,f2,f3,f4,a,C1,b\n#c,f5,C2" },
    });
    for (const [name, prologue, shadow, stdout] of [
      ["PinnedByEval", `"use strict";`, `var Object, Reflect, globalThis; eval("");`, "false"],
      ["DeclaredByEval", "", `eval("var Object, Reflect, globalThis");`, "false"],
      ["InterceptedByWith", "", `with (new Proxy({}, { has: () => true }))`, "false"],
      ["OutOfReachOfEval", `"use strict";`, `{ let Object; } eval("var Reflect");`, "true"],
    ]) {
      itBundled(`minify/KeepNamesWithGlobals${name}${bundling ? "" : "NoBundle"}`, {
        files: {
          "/entry.cjs": /* js */ `
            ${prologue}
            function sandbox() {
              ${shadow} return function () {
                const arrow = () => {};
                function inner() {}
                return [arrow.name, inner.name, class Local {}.name];
              };
            }
            console.log(sandbox()().join() === "arrow,inner,Local");
          `,
        },
        outfile: bundling && prologue ? "/out.mjs" : "/out.cjs",
        ...(bundling ? { format: prologue ? "esm" : "cjs" } : { bundling }),
        keepNames: true,
        minifyIdentifiers: true,
        run: { stdout },
      });
    }
  }
  for (const format of ["esm", "cjs", "iife"] as const) {
    itBundled(`minify/KeepNamesOfHoistedFunctions_${format}`, {
      files: {
        "/entry.js": /* js */ `
          import "./cycle.js";
          console.log(Object.freeze(frozen).name, replaced.name, custom.name);
          replaced = null;
          const unused = [1, 2];
          function frozen() {}
          function replaced() {}
          export function inCycle() {}
          export function custom() {}
          for (const key of [0, 1]) {
            switch (key) {
              default:
                console.log(Object.freeze(inCase).name);
              case 2:
                function inCase() {}
                break;
              case 1:
                console.log(inCase.name);
            }
          }
          switch (process.pid) {
            default:
              console.log(inDefault.name);
              function inDefault() {}
          }
        `,
        "/cycle.js": /* js */ `
          import { inCycle, custom } from "./entry.js";
          console.log(Object.freeze(inCycle).name);
          Object.defineProperty(custom, "name", { value: "mine" });
        `,
      },
      format,
      minifyIdentifiers: true,
      minifyWhitespace: true,
      keepNames: true,
      run: { stdout: "inCycle\nfrozen replaced mine\ninCase\ninCase\ninDefault" },
    });
  }
  itBundled("minify/KeepNamesOfAssignmentInObjectLiteral", {
    files: {
      "/entry.js": /* js */ `
        function create(cache) { return { api: cache = (function () { return class LongName extends Error {}; })() }; }
        console.log(create().api.name);
      `,
    },
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "LongName" },
  });
  itBundled("minify/KeepNamesDoesNotRenameLocals", {
    files: {
      "/entry.js": /* js */ `
        const outer = ({ onChange = () => {} }, [fn = () => {}] = []) => {
          function declared() { const returned = () => {}; return returned; }
          class Local {}
          let assigned;
          assigned = () => {};
          return [onChange, fn, declared, declared(), Local, assigned, function named() {}];
        };
        console.log(outer({}).map(value => value.name).join(), /defineProperty/.test(outer));
      `,
    },
    target: "bun",
    keepNames: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    run: { stdout: "onChange,fn,declared,returned,Local,assigned,named false" },
  });
  itBundled("minify/KeepNamesLeavesWhatLibrariesReadInFunctionText", {
    files: {
      "/entry.js": /* js */ `
        console.log([
          a => { let b; ({ b = () => {} } = a); },
          a => { let b; ({ key: b = () => {} } = a); },
          { method(a) { a.b = class B {}; } }.method,
        ].map(String).filter(text => text.includes("defineProperty")));
        console.log({ afterCall(a) { a(); return class B {}; } }.afterCall(Date).name);
      `,
    },
    target: "bun",
    keepNames: true,
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    run: { stdout: "[]\nB" },
  });
  itBundled("minify/KeepNamesOfBlockFunctionBesideEval", {
    files: {
      "/entry.cjs": /* js */ `
        function g() { if (Date) { function f() {} } return f.name }
        function other(code) { return eval(code) }
        console.log(g(), other("1"));
      `,
    },
    format: "cjs",
    keepNames: true,
    run: { stdout: "f 1" },
  });
  itBundled("minify/KeepNamesAddsNoSpaceAfterAFunction", {
    files: { "/entry.js": String.raw`console.log(/=> \S+\(/.test((a, b) => { return (b = () => a)(); }))` },
    target: "bun",
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "true" },
  });
  itBundled("minify/KeepNamesRenamesGlobalsOfGeneratedCode", {
    files: {
      "/entry.js": /* js */ `
        function missing() { class Error {} try { require("missing"); } catch (e) { return [Error.name, typeof e.message]; } }
        async function builtin() { function globalThis() {} return [globalThis.name, typeof (await import("bun"))]; }
        console.log(...missing(), ...(await builtin()));
      `,
    },
    target: "bun",
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "Error string globalThis object" },
  });
  itBundled("minify/KeepNamesRenamesWhatWouldClash", {
    files: {
      "/entry.cjs": /* js */ `
        function hoisted() { function twice() { return 1; } { function twice() { return 2; } } return twice; }
        function reserved() { function await() {} function static() {} function NaN() {} return [await, static, NaN, 0 / 0]; }
        function dirname() {}
        console.log(hoisted()(), [hoisted(), ...reserved(), dirname].map(value => value.name ?? typeof value).join());
      `,
    },
    banner: "const dirname = 1;",
    outfile: "/out.mjs",
    keepNames: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    run: { stdout: "2 twice,await,static,NaN,number,dirname" },
  });
  test.each([
    ["function someName#() {}", "@"],
    ["const someName# = () => {};", "@"],
    ["class someName# {}", "@"],
    ["function someName#() {}", "use(() => { @ });"],
  ])("keepNames adds little more than the name for each `%s` in `%s`", async (declaration, place) => {
    const statement = `${declaration} use(${Array(10).fill("someName#")});`;
    const statements = Array.from({ length: 40 }, (_, i) => statement.replaceAll("#", String(10 + i)));
    using dir = tempDir("keep-names-size", { "entry.js": place.replace("@", statements.join("\n")) });
    async function size(keepNames: boolean) {
      const minify = { whitespace: true, identifiers: true, keepNames };
      return (await Bun.build({ entrypoints: [`${dir}/entry.js`], minify })).outputs[0].size;
    }
    const added = ((await size(true)) - (await size(false))) / statements.length;
    expect(added).toBeWithin("someName10".length, `name(a,"someName10");`.length);
  });
  itBundled("minify/KeepNamesAddsNoPluginFrame", {
    files: {
      "/entry.js": /* js */ `
        function plugin() { return new Error().stack; }
        function other() { return [plugin()]; }
        console.log(require("./pattern.js").test(other()[0]), other.name);
      `,
      "/pattern.js": String.raw`module.exports = /at\s(?:.*\.)?plugin\s/`,
    },
    target: "bun",
    minifyIdentifiers: true,
    keepNames: true,
    run: { stdout: "false other" },
  });
  itBundled("minify/KeepNamesWithComputedStaticName", {
    files: {
      "/entry.js": /* js */ `
        let key = "name";
        class Method { static [key]() { return "method"; } }
        class Getter { static get [key]() { return "getter"; } }
        class Other { static [Symbol.iterator]() {} }
        console.log(Method.name(), Getter.name, Other.name);
      `,
    },
    minifyIdentifiers: true,
    minifyWhitespace: true,
    keepNames: true,
    run: { stdout: "method getter Other" },
  });
  itBundled("minify/KeepNamesDefinesADataProperty", {
    files: {
      "/entry.js": /* js */ `
        function plugin() {}
        console.log(JSON.stringify(Object.getOwnPropertyDescriptor(plugin, "name")));
      `,
    },
    minifyIdentifiers: true,
    keepNames: true,
    run: { stdout: `{"value":"plugin","writable":false,"enumerable":false,"configurable":true}` },
  });
  itBundled("minify/KeepNamesWithGlobalsDeclaredByEvalInSloppyOutput", {
    files: {
      "/entry.js": /* js */ `
        export function run() { eval("var Object"); return () => { const arrow = () => {}; return arrow; }; }
        console.log(typeof run()());
      `,
    },
    outfile: "/out.cjs",
    format: "cjs",
    target: "bun",
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "function" },
  });
  itBundled("minify/KeepNamesWithGlobalsPinnedByARemovedFile", {
    files: {
      "/entry.js": `import { used } from "pkg"; function declared() {} console.log(declared.name, used);`,
      "/node_modules/pkg/package.json": `{ "sideEffects": false }`,
      "/node_modules/pkg/index.js": `import "./with.js"; export let used = 1;`,
      "/node_modules/pkg/with.js": `var Reflect = 1; with ({}) console.log(Reflect);`,
    },
    outfile: "/out.cjs",
    format: "cjs",
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "declared 1" },
  });
  itBundled("minify/KeepNamesWithGlobalsPinnedByAnotherFile", {
    files: {
      "/entry.js": `import "./with.js"; function declared() {} console.log(typeof declared);`,
      "/with.js": `var Reflect = 1; with ({}) console.log(Reflect);`,
    },
    outfile: "/out.cjs",
    format: "cjs",
    keepNames: true,
    minifyIdentifiers: true,
    run: { stdout: "1\nfunction" },
  });
  itBundled("minify/KeepNamesInCycleOfOutputFiles", {
    files: {
      "/entry.js": /* js */ `
        import "./cycle.js";
        export function frozen() {}
        function replaced() {}
        export function replace() { replaced = null; }
        console.log(Object.isFrozen(frozen), replaced);
      `,
    },
    runtimeFiles: {
      "/cycle.js": /* js */ `
        import { frozen, replace } from "./out.js";
        Object.freeze(frozen);
        replace();
      `,
    },
    external: ["*"],
    minifyIdentifiers: true,
    keepNames: true,
    run: { stdout: "true null" },
  });
  itBundled("minify/KeepNamesAddsNothingWithoutRenaming", {
    files: { "/entry.js": `export function f() { const g = () => {}; class C {} return [g, C, function h() {}] }` },
    keepNames: true,
    minifySyntax: true,
    onAfterBundle: api => api.expectFile("/out.js").not.toContain("name"),
  });
  itBundled("minify/KeepNamesWithMinifyIdentifiers", {
    files: {
      "/entry.js": /* js */ `
        export var AB = function A() { };
        export var CD = function B() { return 1; };
        export var EF = class C { };
      `,
    },
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // With keepNames + minifyIdentifiers, names are preserved but minified
      // The original names A, B, C should still exist (though minified)
      expect(code).toMatch(/function \w+\(\)/); // Functions should have names
      expect(code).toMatch(/class \w+/); // Classes should have names
      // Should not have anonymous functions/classes
      expect(code).not.toContain("function()");
      expect(code).not.toContain("class {");
    },
    minifySyntax: true,
    minifyIdentifiers: true,
    keepNames: true,
    target: "bun",
  });
  itBundled("minify/PrivateIdentifiersNameCollision", {
    files: {
      "/entry.js": /* js */ `
        class C {
          ${new Array(500)
            .fill(null)
            .map((_, i) => `#identifier${i} = 123;`)
            .join("\n")}
          a = 456;

          getAllValues() {
            return [
              ${new Array(500)
                .fill(null)
                .map((_, i) => `this.#identifier${i}`)
                .join(",")}
            ]
          }
        }
        
        const values = new C().getAllValues();
        for (const value of values) {
          if(value !== 123) { throw new Error("Expected 123!"); }
        }

        console.log("a = " + new C().a);
      `,
    },
    minifyIdentifiers: true,
    run: { stdout: "a = 456" },
  });
  itBundled("minify/MergeAdjacentVars", {
    files: {
      "/entry.js": /* js */ `
        var a = 1;
        var b = 2;
        var c = 3;
        
        // some code to prevent inlining
        a = 4;
        console.log(a, b, c)
        b = 5;
        console.log(a, b, c)
        c = 6;
        console.log(a, b, c)
      `,
    },
    minifySyntax: true,
    run: { stdout: "4 2 3\n4 5 3\n4 5 6" },
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect([...code.matchAll(/var /g)]).toHaveLength(1);
    },
  });
  itBundled("minify/UnusedCommaAndStrictEqChains", {
    // Exercises the reusable binary-comma simplification stack, including
    // recursive re-entry while an outer frame's stack slice is still live.
    files: {
      "/entry.js": /* js */ `
        function eff(n) { console.log(n); return n; }
        // Deep left-nested comma chain.
        (${new Array(60)
          .fill(null)
          .map((_, i) => `eff(${i + 1})`)
          .join(", ")});
        // Comma chain whose right operands are themselves comma chains.
        (eff(61), (eff(62), (eff(63), eff(64)), eff(65)), eff(66));
        // Unused strict-eq/ne: pure comparison dropped, operand side effects kept.
        (eff(67) === (eff(68), eff(69)), eff(70));
        ((eff(71), eff(72)) !== eff(73), (eff(74), eff(75)) === eff(76));
        console.log("done");
      `,
    },
    minifySyntax: true,
    run: {
      stdout:
        new Array(76)
          .fill(null)
          .map((_, i) => String(i + 1))
          .join("\n") + "\ndone",
    },
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).not.toContain("===");
      expect(code).not.toContain("!==");
    },
  });
  itBundled("minify/Infinity", {
    files: {
      "/entry.js": /* js */ `
        capture(Infinity);
        capture(-Infinity);
        capture(Infinity + 1);
        capture(-Infinity - 1);
        capture(Infinity / 0);
        capture(-Infinity / 0);
        capture(Infinity * 0);
        capture(-Infinity * 0);
        capture(Infinity % 1);
        capture(-Infinity % 1);
        capture(Infinity ** 1);
        capture(-(Infinity ** 1));
        capture(~Infinity);
        capture(~-Infinity);
      `,
    },
    capture: [
      "1 / 0",
      "-1 / 0",
      "1 / 0",
      "-1 / 0",
      "1 / 0",
      "-1 / 0",
      "NaN",
      "NaN",
      "NaN",
      "NaN",
      "1 / 0",
      "-1 / 0",
      "-1",
      "-1",
    ],
    minifySyntax: true,
  });
  itBundled("minify+whitespace/Infinity", {
    files: {
      "/entry.js": /* js */ `
        capture(Infinity);
        capture(-Infinity);
        capture(Infinity + 1);
        capture(-Infinity - 1);
        capture(Infinity / 0);
        capture(-Infinity / 0);
        capture(Infinity * 0);
        capture(-Infinity * 0);
        capture(Infinity % 1);
        capture(-Infinity % 1);
        capture(Infinity ** 1);
        capture((-Infinity) ** 2);
        capture(~Infinity);
        capture(~-Infinity);
      `,
    },
    capture: ["1/0", "-1/0", "1/0", "-1/0", "1/0", "-1/0", "NaN", "NaN", "NaN", "NaN", "1/0", "1/0", "-1", "-1"],
    minifySyntax: true,
    minifyWhitespace: true,
  });
  // Numeric property names that would be printed as "1/0" (Infinity) or "-1" (inlined const
  // enums) are not valid syntax in property-name position and must become computed properties.
  // The negative const enum key case is https://github.com/oven-sh/bun/issues/14687
  itBundled("minify/NumericPropertyKeysPrintedAsComputed", {
    files: {
      "/entry.ts": /* ts */ `
        import { E } from "./enum";
        const obj = { 1e999: "inf", [E.Negative]: "neg" };
        const { 1e999: destructured } = obj;
        class C {
          1e999() { return "method"; }
          static 1e999 = "static";
        }
        console.log(JSON.stringify([obj[Infinity], obj[-1], destructured, new C()[Infinity](), C[Infinity]]));
      `,
      "enum.ts": /* ts */ `
        export const enum E { Negative = -1 }
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    run: {
      stdout: '["inf","neg","inf","method","static"]',
    },
  });
  // https://github.com/oven-sh/bun/issues/40688: the same-target destructuring
  // transform must apply to every eligible run of declarations, not only the
  // run at the head of the list.
  itBundled("minify/SameTargetDestructuringAfterOtherDecl", {
    files: {
      "/entry.js": /* js */ `
        var Math_random = Math.random;
        var Math_random2 = Math.random;
        var x = Math_random2() + Math_random();
        var Math_cos = Math.cos;
        var Math_sin = Math.sin;
        console.log(typeof Math_cos(x), typeof Math_sin(x));
      `,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("{ random: Math_random, random: Math_random2 } = Math");
      api.expectFile("/out.js").toContain("{ cos: Math_cos, sin: Math_sin } = Math");
    },
    run: { stdout: "number number" },
  });
  itBundled("minify/SameTargetDestructuringMultipleRuns", {
    files: {
      "/entry.js": /* js */ `
        var o = { a: 1, b: 2 };
        var p = { a: 3, b: 4 };
        var w = o.a;
        var x = o.b;
        var y = p.a;
        var z = p.b;
        var mid = w + x;
        var q = p.a;
        var r = p.b;
        console.log(w, x, y, z, mid, q, r);
      `,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("{ a: w, b: x } = o");
      api.expectFile("/out.js").toContain("{ a: y, b: z } = p");
      api.expectFile("/out.js").toContain("{ a: q, b: r } = p");
    },
    run: { stdout: "1 2 3 4 3 3 4" },
  });
  // A destructuring group evaluates its target once, before any assignment.
  // A declarator that rebinds the target itself must end the group, or a
  // later member reads the old target instead of the rebound one.
  itBundled("minify/SameTargetDestructuringStopsWhenTargetRebound", {
    files: {
      "/entry.js": /* js */ `
        var o = { a: 1, o: { b: 99 } };
        var a = o.a;
        var o = o.o;
        var b = o.b;
        console.log(a, b);
        var p = { x: { y: 5 }, y: 7 };
        var p = p.x;
        var c = p.y;
        console.log(c);
      `,
    },
    minifySyntax: true,
    run: { stdout: "1 99\n5" },
  });
  // A `var` that re-declares a parameter or an earlier `var` gets its own
  // symbol, linked to the existing one. The rebound-target check must compare
  // the linked symbols, or `var n = n.next, n = n.next` folds into
  // `{ next: n, next: n } = n` and both members read the original `n`.
  const sameTargetRedeclaredFiles = {
    "/entry.js": /* js */ `
      const L = { v: 0, next: { v: 1, next: { v: 2, next: null } } };
      function param(n) { var n = n.next, n = n.next; return n.v; }
      function redecl() { var n = L; var n = n.next, n = n.next; return n.v; }
      function later(n) { var n = n.next, v = n.v; var n; return v; }
      function mixed(n) { var a = n.next, n = n.next, b = n.v; return [a.v, n.v, b].join(""); }
      console.log(param(L), redecl(), later(L), mixed(L));
    `,
  };
  itBundled("minify/SameTargetDestructuringSkipsRedeclaredTarget", {
    files: sameTargetRedeclaredFiles,
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("var n = n.next, n = n.next");
      api.expectFile("/out.js").toContain("var n = L, n = n.next, n = n.next");
      api.expectFile("/out.js").toContain("var n = n.next, v = n.v, n;");
      api.expectFile("/out.js").toContain("var { next: a, next: n } = n, b = n.v");
    },
    run: { stdout: "2 2 1 111" },
  });
  itBundled("minify/SameTargetDestructuringSkipsRedeclaredTargetWithoutMinify", {
    files: sameTargetRedeclaredFiles,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("var n = n.next, n = n.next");
      api.expectFile("/out.js").toContain("var n = n.next, v = n.v;");
      api.expectFile("/out.js").toContain("var { next: a, next: n } = n, b = n.v");
    },
    run: { stdout: "2 2 1 111" },
  });
  // The pattern reads its target once where the declarators read it once
  // each. An unbound global may be an accessor on globalThis, and a getter on
  // the first property may reassign a variable the file assigns somewhere.
  // Only a declared symbol that nothing assigns, or a known pure global such
  // as `Math`, reads as the same value both times.
  itBundled("minify/SameTargetDestructuringSkipsUnstableTarget", {
    files: {
      "/entry.js": /* js */ `
        let reads = 0;
        Object.defineProperty(globalThis, "CFG", {
          get() {
            reads++;
            return { host: "h", port: 1 };
          },
          configurable: true,
        });
        function globalHead() {
          reads = 0;
          var h = CFG.host, p = CFG.port;
          return [h, p, reads];
        }
        function globalMid() {
          reads = 0;
          var z = 0, h = CFG.host, p = CFG.port;
          return [z, h, p, reads];
        }
        function getterReassigns() {
          var cur = { get a() { cur = nxt; return "a1"; }, b: "b1" }, nxt = { a: "a2", b: "b2" };
          var x = cur.a, y = cur.b;
          return x + y;
        }
        function blockHoisted() {
          var swap;
          { var o; swap = () => { o = { a: "a2", b: "b2" }; }; }
          var o = { get a() { swap(); return "a1"; }, b: "b1" };
          var a = o.a, b = o.b;
          return a + b;
        }
        function stable(param) {
          var local = { a: "a1", b: "b1" };
          var a = local.a, b = local.b;
          var c = param.a, d = param.b;
          var cos = Math.cos, sin = Math.sin;
          return [a + b, c + d, typeof cos(0), typeof sin(0)];
        }
        var top = { get a() { swapTop(); return "a1"; }, b: "b1" };
        var swapTop = () => eval("top = { a: 'a2', b: 'b2' }");
        var ta = top.a, tb = top.b;
        console.log(JSON.stringify([globalHead(), globalMid(), getterReassigns(), blockHoisted(), stable({ a: "a2", b: "b2" }), ta + tb]));
      `,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("var h = CFG.host, p = CFG.port");
      api.expectFile("/out.js").toContain("var z = 0, h = CFG.host, p = CFG.port");
      // `--minify-syntax` merges the adjacent `var` statements, so these runs
      // start mid-list.
      api.expectFile("/out.js").toContain(", x = cur.a, y = cur.b;");
      api.expectFile("/out.js").toContain(", a = o.a, b = o.b;");
      api.expectFile("/out.js").toContain("{ a, b } = local");
      api.expectFile("/out.js").toContain("{ a: c, b: d } = param");
      api.expectFile("/out.js").toContain("{ cos, sin } = Math");
      // The direct eval can assign any top-level variable.
      api.expectFile("/out.js").toContain(", ta = top.a, tb = top.b;");
    },
    run: { stdout: '[["h",1,2],[0,"h",1,2],"a1b2","a1b2",["a1b1","a2b2","number","number"],"a1b2"]' },
  });
  // A `using` declaration admits only identifier bindings, so the transform
  // must not rewrite its declarators into an object pattern.
  itBundled("minify/SameTargetDestructuringSkipsUsingDecls", {
    files: {
      "/entry.js": /* js */ `
        const obj = { x: null, y: null };
        function mk() {
          return { r: null, w: null, v: 1, [Symbol.dispose]() {} };
        }
        function f() {
          using a = obj.x, b = obj.y;
          return [a, b];
        }
        function g() {
          using db = mk(), a = db.r, b = db.w;
          return [db.v, a, b];
        }
        console.log(JSON.stringify(f()), JSON.stringify(g()));
      `,
    },
    minifySyntax: true,
    target: "bun",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("using a = obj.x, b = obj.y");
      api.expectFile("/out.js").toContain("using db = mk(), a = db.r, b = db.w");
    },
    run: { stdout: "[null,null] [1,null,null]" },
  });
  // These are only recognized when they are the callee itself. Other functions get the array as `this`.
  itBundled("minify/CallOfArrayItemResolvedAtBuildTime", {
    files: {
      "/entry.js": /* js */ `
        import { macro } from "./macro.ts" with { type: "macro" };
        import * as macros from "./macro.ts" with { type: "macro" };
        import { feature } from "bun:bundle";
        import { getThis } from "./this.js";
        console.log([require][0]("./a.cjs"));
        console.log([require]?.[0]("./b.cjs"));
        console.log([[require]][0][0]?.("./c.cjs"));
        console.log(typeof [require.resolve][0]("./a.cjs"));
        console.log([macro][0]("argument"));
        console.log([macros.macro][0]("namespace"));
        console.log([feature][0]("ON") ? "on" : "off");
        console.log(Array.isArray([getThis][0]()));
      `,
      "/a.cjs": `module.exports = "a";`,
      "/b.cjs": `module.exports = "b";`,
      "/c.cjs": `module.exports = "c";`,
      "/this.js": `export function getThis() { return this; }`,
      "/macro.ts": `export function macro(value) { return "macro " + value; }`,
    },
    features: ["ON"],
    minifySyntax: true,
    target: "bun",
    onAfterBundle(api) {
      // The required files are also next to the output, so a call that is not bundled works too.
      expect(api.readFile("/out.js").match(/\[[^\[\]]+\](\?\.)?\[0\]/g)).toEqual(["[getThis][0]"]);
    },
    run: { stdout: "a\nb\nc\nstring\nmacro argument\nmacro namespace\non\ntrue" },
  });
  itBundled("minify/InlineArraySpread", {
    files: {
      "/entry.js": /* js */ `
        capture([1, 2, ...[3, 4], 5, 6, ...[7, ...[...[...[...[8, 9]]]]], 10, ...[...[...[...[...[...[...[11]]]]]]]]);
        capture([1, 2, ...[3, 4], 5, 6, ...[7, [...[...[...[8, 9]]]]], 10, ...[...[...[...[...[...[...11]]]]]]]);
      `,
    },
    capture: ["[1,2,3,4,5,6,7,8,9,10,11]", "[1,2,3,4,5,6,7,[8,9],10,...11]"],
    minifySyntax: true,
    minifyWhitespace: true,
  });
  itBundled("minify/InlineLongArraySpread", {
    files: { "/entry.js": `console.log([...[${Buffer.alloc(2 * 65_000, "0,")}], 1].length)` },
    minifySyntax: true,
    onAfterBundle(api) {
      expect(api.readFile("/out.js").includes("...")).toBe(false);
    },
  });
  itBundled("minify/ForAndWhileLoopsWithMissingBlock", {
    files: {
      "/entry.js": /* js */ `
        {
          var n = 0;
          for (let i = 0; i < 10; i++) i;
        }
        {
          var j = 0;
          for (let i in [1, 2, 3]) i;
        }
        {
          var k = 0;
          for (let i of [1, 2, 3]) i;
        }
        console.log("PASS");
      `,
    },
    minifyWhitespace: true,
    run: {
      stdout: "PASS",
    },
  });
  itBundled("minify/MissingExpressionBlocks", {
    files: {
      "/entry.js": /* js */ `
        var r = 1;
        var g;
        g = () => {
          if (r) {
            undefined;
          }
        };
        
        g = () => {
          if (r) {
          } else if (r) {
            undefined;
          }
        };
        
        g = () => {
          if (r) {
            undefined;
          } else if (r) {
            undefined;
          }
        };
        
        g = () => {
          if (r) {
          } else if (r) {
          } else {
            undefined;
          }
        };
        
        g = () => {
          if (r) {
          } else if (r) {
            undefined;
          } else {
          }
        };
        
        g = () => {
          if (r) {
            undefined;
          } else if (r) {
          } else {
          }
        };
        
        g = () => {
          if (r) {
            undefined;
          } else if (r) {
            undefined;
          } else {
          }
        };
        
        g = () => {
          if (r) {
            undefined;
          } else if (r) {
            undefined;
          } else {
            undefined;
          }
        };
        
        g = () => {
          if (r) {
            undefined;
          } else if (r) {
          } else {
            undefined;
          }
        };
        
        g = () => {
          while (r) {
            undefined;
          }
        };
        
        g = () => {
          do undefined;
          while (r);
        };
        
        g = () => {
          for (;;) undefined;
        };
        
        g = () => {
          for (let i = 0; i < 10; i++) undefined;
        };
        g = () => {
          for (let i in [1, 2, 3]) undefined;
        };
        g = () => {
          for (let i of [1, 2, 3]) undefined;
        };
        
        g = () => {
          switch (r) {
            case 1:
              undefined;
            case 23: {
              undefined;
            }
          }
        };
        
        g = () => {
          let gg;
          gg = () => undefined;
        };
        
        console.log("PASS");
      `,
    },
    minifyWhitespace: true,
    minifySyntax: true,
    run: {
      stdout: "PASS",
    },
  });
  // https://github.com/oven-sh/bun/issues/5501
  itBundled("minify/BunRequireStatement", {
    files: {
      "/entry.js": /* js */ `
        export function test(ident) {
          return require(ident);
        }

        test("fs");
        console.log("PASS");
      `,
    },
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    target: "bun",
    backend: "cli",
    run: {
      stdout: "PASS",
    },
  });
  // https://github.com/oven-sh/bun/issues/6750
  itBundled("minify/SwitchUndefined", {
    files: {
      "/entry.js": /* js */ `
        switch (1) {
          case undefined: {
          }
        }
        console.log("PASS");
      `,
    },
    minifyWhitespace: true,
    minifySyntax: false,
    minifyIdentifiers: false,
    target: "bun",
    backend: "cli",
    run: {
      stdout: "PASS",
    },
  });
  itBundled("minify/RequireInDeadBranch", {
    files: {
      "/entry.ts": /* js */ `
        if (0 !== 0) {
          require;
        }
      `,
    },
    outfile: "/out.js",
    minifySyntax: true,
    onAfterBundle(api) {
      // This should not be marked as a CommonJS module
      api.expectFile("/out.js").not.toContain("require");
      api.expectFile("/out.js").not.toContain("module");
    },
  });
  itBundled("minify/TypeOfRequire", {
    files: {
      "/entry.ts": /* js */ `
        capture(typeof require); 
      `,
    },
    outfile: "/out.js",
    capture: ['"function"'],
    minifySyntax: true,
    onAfterBundle(api) {
      // This should not be marked as a CommonJS module
      api.expectFile("/out.js").not.toContain("require");
      api.expectFile("/out.js").not.toContain("module");
    },
  });
  itBundled("minify/RequireMainToImportMetaMain", {
    files: {
      "/entry.ts": /* js */ `
        capture(require.main === module); 
        capture(require.main !== module); 
        capture(require.main == module); 
        capture(require.main != module); 
        capture(!(require.main === module)); 
        capture(!(require.main !== module)); 
        capture(!(require.main == module)); 
        capture(!(require.main != module)); 
        capture(!!(require.main === module)); 
        capture(!!(require.main !== module)); 
        capture(!!(require.main == module)); 
        capture(!!(require.main != module)); 
      `,
    },
    outfile: "/out.js",
    capture: [
      "import.meta.main",
      "!import.meta.main",
      "import.meta.main",
      "!import.meta.main",
      "!import.meta.main",
      "import.meta.main",
      "!import.meta.main",
      "import.meta.main",
      "import.meta.main",
      "!import.meta.main",
      "import.meta.main",
      "!import.meta.main",
    ],
    minifySyntax: true,
    onAfterBundle(api) {
      // This should not be marked as a CommonJS module
      api.expectFile("/out.js").not.toContain("require");
      api.expectFile("/out.js").not.toContain("module");
    },
  });
  itBundled("minify/ConstantFoldingUnaryPlusString", {
    files: {
      "/entry.ts": `
        // supported
        capture(+'1.0');
        capture(+'-123.567');
        capture(+'8.325');
        capture(+'100000000');
        capture(+'\\u0030\\u002e\\u0031');
        capture(+'\\x30\\x2e\\x31');
        capture(+'NotANumber');
        // not supported
        capture(+'æ');
      `,
    },
    minifySyntax: true,
    capture: [
      "1",
      "-123.567",
      "8.325",
      "1e8",
      "0.1",
      "0.1",
      "NaN",
      // untouched
      '+"æ"',
    ],
  });
  itBundled("minify/ImportMetaHotTreeShaking", {
    files: {
      "/entry.ts": `
        import { value } from "./other.ts";
        capture(import.meta.hot);
        if (import.meta.hot) {
          throw new Error("FAIL");
        }
        import.meta.hot.accept(() => {"FAIL";value});
        import.meta.hot.dispose(() => {"FAIL";value});
        import.meta.hot.on(() => {"FAIL";value});
        import.meta.hot.off(() => {"FAIL";value});
        import.meta.hot.send(() => {"FAIL";value});
        import.meta.hot.invalidate(() => {"FAIL";value});
        import.meta.hot.prune(() => {"FAIL";value});
        capture(import.meta.hot.accept());
        capture("This should remain");
        import.meta.hot.accept(async() => {
          await import("crash");
          require("crash");
        });
        capture(import.meta.hot.data);
        capture(import.meta.hot.data.value ??= "hello");
      `,
      "other.ts": `
        capture("hello");
        export const value = "hello";
      `,
    },
    outfile: "/out.js",
    capture: ['"hello"', "void 0", "void 0", '"This should remain"', "{}", '"hello"'],
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("FAIL");
      api.expectFile("/out.js").not.toContain("import.meta.hot");
    },
  });
  itMinified("minify/AssignmentToInheritedPropertyOfNewObject", {
    files: {
      "/entry.js": /* js */ `
        const inherited = {
          ${Object.getOwnPropertyNames(Object.prototype)
            .map(name => `["${name}"]: [{}.${name} ||= "FAIL", {}.${name} ??= "FAIL", { ...0 }.${name} ||= "FAIL"],`)
            .join("\n")}
        };
        for (const [name, values] of Object.entries(inherited))
          for (const value of values) if (value !== {}[name]) console.log(name, value);
        console.log({}.other ||= 1, {}.other ??= 2, { ...0 }.other ||= 3);
      `,
    },
    run: { stdout: "1 2 3" },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("console.log(1, 2, ");
    },
  });
  itBundled("minify/ProductionMode", {
    files: {
      "/entry.jsx": `
        import {foo} from 'dev-trap';
        capture(process.env.NODE_ENV);
        capture(1232 + 521)
        console.log(<div>Hello</div>);
      `,
      "/node_modules/react/jsx-dev-runtime.js": `
        throw new Error("Should not use dev runtime");
      `,
      "/node_modules/react/jsx-runtime.js": `
        export function jsx(type, props) {
          return {type, props};
        }
        export const Fragment = (globalThis.doNotDCE = Symbol.for("jsx-runtime"));
      `,
      "/node_modules/dev-trap/package.json": `{
        "name": "dev-trap",
        "exports": {
          "development": "./dev.js",
          "default": "./prod.js"
        }
      }`,
      "/node_modules/dev-trap/dev.js": `
        throw new Error("FAIL");
      `,
      "/node_modules/dev-trap/prod.js": `
        export const foo = "production";
      `,
    },
    capture: ['"production"', "1753"],
    production: true,
    onAfterBundle(api) {
      const output = api.readFile("out.js");

      expect(output).not.toContain("FAIL");

      // Check minification
      expect(output).not.toContain("\t");
      expect(output).not.toContain("  ");

      // Check NODE_ENV is inlined
      expect(output).toContain('"production"');
      expect(output).not.toContain("process.env.NODE_ENV");

      // Check JSX uses production runtime
      expect(output).toContain("jsx-runtime");
    },
  });
  itBundled("minify/UnusedInCommaExpression", {
    files: {
      "/entry.ts": `
        let flag = computeSomethingUnknown();
        // the expression 'flag === 1' has no side effects
        capture((flag === 1234 ? "a" : "b", "c"));
        // 'flag == 1234' may invoke a side effect
        capture((flag == 1234 ? "a" : "b", "c"));
        // 'unbound' may invoke a side effect
        capture((unbound ? "a" : "b", "c"));
        // two side effects
        capture((flag == 1234 ? "a" : unbound, "c"));
        // two side effects 2
        capture(([flag == 1234] ? unbound : other, "c"));
        // new expression
        capture((new Date(), 123));
        // call expression
        const funcWithNoSideEffects = () => 1;
        capture((/* @__PURE__ */ funcWithNoSideEffects(), 456));
      `,
    },
    minifySyntax: true,
    capture: [
      // 'flag' cannot throw on access or comparison via '==='
      '"c"',
      // 0 is inserted instead of 1234 because it is shorter and invokes the same coercion side effects
      '(flag == 0, "c")',
      // 'unbound' may throw on access
      '(unbound, "c")',
      // 0 is not inserted here because the result of 'flag == 1234' is used by the ternary
      '(flag == 1234 || unbound, "c")',
      // || is not inserted since the condition is always true, can simplify '1234' to '0'
      '(flag == 0, unbound, "c")',
      "123",
      "456",
    ],
  });

  itBundled("minify/TrimCodeInDeadControlFlow", {
    files: {
      "/entry.js": /* js */ `
        // Basic dead code elimination after return
        function test1() {
          return 'foo'; 
          try { 
            return 'bar';
          } catch {}
        }

        // Keep var declarations in dead try block
        function test2() {
          return foo = true; 
          try { 
            var foo;
          } catch {}
        }

        // Keep var declarations in dead catch block
        function test3() {
          return foo = true; 
          try {} catch { 
            var foo;
          }
        }

        // Complex async function with dead code after early return
        async function test4() {
          if (true) return { status: "disabled_for_development" };
          try {
            const response = await httpClients.releasesApi.get();
            if (!response.ok) return { status: "no_release_found" };
            if (response.statusCode === 204) return { status: "up_to_date" };
          } catch (error) {
            return { status: "no_release_found" };
          }
          return { status: "downloading" };
        }

        console.log(test1());
        console.log(test2());
        console.log(test3());
        test4().then(result => console.log(result.status));
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const file = api.readFile("out.js");
      expect(file).toContain('function test1(){return"foo"}');
      expect(file).toContain("return foo=!0;try{var foo}catch{}");
      expect(file).toContain("return foo=!0;try{}catch{var foo}");
      expect(file).toContain('async function test4(){return{status:"disabled_for_development"}}');
      expect(file).not.toContain("no_release_found");
      expect(file).not.toContain("downloading");
      expect(file).not.toContain("up_to_date");
    },
    run: {
      stdout: "foo\ntrue\ntrue\ndisabled_for_development",
    },
  });

  itBundled("minify/ErrorConstructorOptimization", {
    files: {
      "/entry.js": /* js */ `
        // Test all Error constructors
        capture(new Error());
        capture(new Error("message"));
        capture(new Error("message", { cause: "cause" }));
        
        capture(new TypeError());
        capture(new TypeError("type error"));
        
        capture(new SyntaxError());
        capture(new SyntaxError("syntax error"));
        
        capture(new RangeError());
        capture(new RangeError("range error"));
        
        capture(new ReferenceError());
        capture(new ReferenceError("ref error"));
        
        capture(new EvalError());
        capture(new EvalError("eval error"));
        
        capture(new URIError());
        capture(new URIError("uri error"));
        
        capture(new AggregateError([], "aggregate error"));
        capture(new AggregateError([new Error("e1")], "multiple"));
        
        // Test with complex arguments
        const msg = "dynamic";
        capture(new Error(msg));
        capture(new TypeError(getErrorMessage()));
        
        // Test that other constructors are not affected
        capture(new Date());
        capture(new Map());
        capture(new Set());
        
        function getErrorMessage() { return "computed"; }
      `,
    },
    capture: [
      "Error()",
      'Error("message")',
      'Error("message", { cause: "cause" })',
      "TypeError()",
      'TypeError("type error")',
      "SyntaxError()",
      'SyntaxError("syntax error")',
      "RangeError()",
      'RangeError("range error")',
      "ReferenceError()",
      'ReferenceError("ref error")',
      "EvalError()",
      'EvalError("eval error")',
      "URIError()",
      'URIError("uri error")',
      'AggregateError([], "aggregate error")',
      'AggregateError([Error("e1")], "multiple")',
      "Error(msg)",
      "TypeError(getErrorMessage())",
      "/* @__PURE__ */ new Date",
      "/* @__PURE__ */ new Map",
      "/* @__PURE__ */ new Set",
    ],
    minifySyntax: true,
    target: "bun",
  });

  itBundled("minify/ErrorConstructorWithVariables", {
    files: {
      "/entry.js": /* js */ `
        function capture(val) { console.log(val); return val; }
        // Test that Error constructors work with variables and expressions
        const e1 = new Error("test1");
        const e2 = new TypeError("test2");
        const e3 = new SyntaxError("test3");
        
        capture(e1.message);
        capture(e2.message);
        capture(e3.message);
        
        // Test that they're still Error instances
        capture(e1 instanceof Error);
        capture(e2 instanceof TypeError);
        capture(e3 instanceof SyntaxError);
        
        // Test with try-catch
        try {
          throw new RangeError("out of range");
        } catch (e) {
          capture(e.message);
        }
      `,
    },
    capture: [
      "val",
      "e1.message",
      "e2.message",
      "e3.message",
      "e1 instanceof Error",
      "e2 instanceof TypeError",
      "e3 instanceof SyntaxError",
      "e.message",
    ],
    minifySyntax: true,
    target: "bun",
    run: {
      stdout: "test1\ntest2\ntest3\ntrue\ntrue\ntrue\nout of range",
    },
  });

  itBundled("minify/ErrorConstructorPreservesSemantics", {
    files: {
      "/entry.js": /* js */ `
        function capture(val) { console.log(val); return val; }
        // Verify that Error() and new Error() have identical behavior
        const e1 = new Error("with new");
        const e2 = Error("without new");
        
        // Both should be Error instances
        capture(e1 instanceof Error);
        capture(e2 instanceof Error);
        
        // Both should have the same message
        capture(e1.message === "with new");
        capture(e2.message === "without new");
        
        // Both should have stack traces
        capture(typeof e1.stack === "string");
        capture(typeof e2.stack === "string");
        
        // Test all error types
        const errors = [
          [new TypeError("t1"), TypeError("t2")],
          [new SyntaxError("s1"), SyntaxError("s2")],
          [new RangeError("r1"), RangeError("r2")],
        ];
        
        for (const [withNew, withoutNew] of errors) {
          capture(withNew.constructor === withoutNew.constructor);
        }
      `,
    },
    capture: [
      "val",
      "e1 instanceof Error",
      "e2 instanceof Error",
      'e1.message === "with new"',
      'e2.message === "without new"',
      'typeof e1.stack === "string"',
      'typeof e2.stack === "string"',
      "withNew.constructor === withoutNew.constructor",
    ],
    minifySyntax: true,
    target: "bun",
    run: {
      stdout: "true\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue",
    },
  });

  itBundled("minify/AdditionalGlobalConstructorOptimization", {
    files: {
      "/entry.js": /* js */ `
        // Test Array constructor
        capture(new Array());
        capture(new Array(3));
        capture(new Array(1, 2, 3));
        capture(new Array(...unknownValue));
        capture(new Array(5, ...unknownValue));
        
        // Test Array with non-numeric single arguments (should convert to literal)
        capture(new Array("string"));
        capture(new Array(true));
        capture(new Array(null));
        capture(new Array(undefined));
        capture(new Array({}));
        
        // Test Object constructor
        capture(new Object());
        capture(new Object(null));
        capture(new Object({ a: 1 }));
        
        // Test Function constructor
        capture(new Function("return 42"));
        capture(new Function("a", "b", "return a + b"));
        
        // Test RegExp constructor
        capture(new RegExp("test"));
        capture(new RegExp("test", "gi"));
        capture(new RegExp(/abc/));
        
        // Test with variables
        const pattern = "\\d+";
        capture(new RegExp(pattern));
        
        // Test that other constructors are preserved
        capture(new Date());
        capture(new Map());
        capture(new Set());
      `,
    },
    capture: [
      "[]", // new Array() -> []
      "Array(3)", // new Array(3) stays as Array(3) because it creates sparse array
      `[
  1,
  2,
  3
]`, // new Array(1, 2, 3) -> [1, 2, 3]
      "Array(...unknownValue)", // a spread may leave a single number behind, which is a length
      "Array(5, ...unknownValue)",
      `[
  "string"
]`, // new Array("string") -> ["string"]
      `[
  !0
]`, // new Array(true) -> [true] (minified to !0)
      `[
  null
]`, // new Array(null) -> [null]
      `[
  void 0
]`, // new Array(undefined) -> [void 0]
      `[
  {}
]`, // new Array({}) -> [{}]
      "{}", // new Object() -> {}
      "{}", // new Object(null) -> {}
      "{ a: 1 }", // new Object({ a: 1 }) -> { a: 1 }
      'Function("return 42")',
      'Function("a", "b", "return a + b")',
      'new RegExp("test")',
      'new RegExp("test", "gi")',
      "new RegExp(/abc/)",
      "new RegExp(pattern)",
      "/* @__PURE__ */ new Date",
      "/* @__PURE__ */ new Map",
      "/* @__PURE__ */ new Set",
    ],
    minifySyntax: true,
    target: "bun",
  });

  itBundled("minify/ArrayConstructorWithNumberAndMinifyWhitespace", {
    files: {
      "/entry.js": /* js */ `
        capture(new Array(0));
        capture(new Array(1));
        capture(new Array(2));
        capture(new Array(3));
        capture(new Array(4));
        capture(new Array(5));
        capture(new Array(6));
        capture(new Array(7));
        capture(new Array(8));
        capture(new Array(9));
        capture(new Array(10));
        capture(new Array(11));
        capture(new Array(4.5));
      `,
    },
    capture: [
      "[]", // new Array() -> []
      "[,]", // new Array(1) -> [undefined]
      "[,,]", // new Array(2) -> [undefined, undefined]
      "[,,,]", // new Array(3) -> [undefined, undefined, undefined]
      "[,,,,]", // new Array(4) -> [undefined, undefined, undefined, undefined]
      "[,,,,,]", // new Array(5) -> [undefined x 5]
      "[,,,,,,]", // new Array(6) -> [undefined x 6]
      "[,,,,,,,]", // new Array(7) -> [undefined x 7]
      "[,,,,,,,,]", // new Array(8) -> [undefined x 8]
      "[,,,,,,,,,]", // new Array(9) -> [undefined x 9]
      "[,,,,,,,,,,]", // new Array(10) -> [undefined x 10]
      "Array(11)", // new Array(11) -> Array(11)
      "Array(4.5)", // new Array(4.5) is Array(4.5) because it's not an integer
    ],
    minifySyntax: true,
    minifyWhitespace: true,
    target: "bun",
  });

  itBundled("minify/GlobalConstructorSemanticsPreserved", {
    files: {
      "/entry.js": /* js */ `
        function capture(val) { console.log(val); return val; }
        
        // Test Array semantics
        const a1 = new Array(1, 2, 3);
        const a2 = Array(1, 2, 3);
        capture(JSON.stringify(a1) === JSON.stringify(a2));
        capture(a1.constructor === a2.constructor);
        
        // Test sparse array semantics - new Array(5) creates sparse array
        const sparse = new Array(5);
        capture(sparse.length === 5);
        capture(0 in sparse === false); // No element at index 0
        capture(JSON.stringify(sparse) === "[null,null,null,null,null]");

        // Single-arg variable case: must preserve sparse semantics
        const n = 3;
        const a3 = new Array(n);
        const a4 = Array(n);
        capture(a3.length === a4.length && a3.length === 3 && a3[0] === undefined);

        // A spread can leave a single number behind at runtime, and then it is a length
        const none = [];
        const a5 = new Array(5, ...none);
        capture(a5.length === 5);
        capture(0 in a5 === false);
        
        // Test Object semantics
        const o1 = new Object();
        const o2 = Object();
        capture(typeof o1 === typeof o2);
        capture(o1.constructor === o2.constructor);
        
        // Test Function semantics
        const f1 = new Function("return 1");
        const f2 = Function("return 1");
        capture(typeof f1 === typeof f2);
        capture(f1() === f2());
        
        // Test RegExp semantics
        const r1 = new RegExp("test", "g");
        const r2 = RegExp("test", "g");
        capture(r1.source === r2.source);
        capture(r1.flags === r2.flags);
      `,
    },
    capture: [
      "val",
      "JSON.stringify(a1) === JSON.stringify(a2)",
      "a1.constructor === a2.constructor",
      "sparse.length === 5",
      "0 in sparse === !1",
      'JSON.stringify(sparse) === "[null,null,null,null,null]"',
      "a3.length === a4.length && a3.length === 3 && a3[0] === void 0",
      "a5.length === 5",
      "0 in a5 === !1",
      "typeof o1 === typeof o2",
      "o1.constructor === o2.constructor",
      "typeof f1 === typeof f2",
      "f1() === f2()",
      "r1.source === r2.source",
      "r1.flags === r2.flags",
    ],
    minifySyntax: true,
    target: "bun",
    run: {
      stdout: "true\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue",
    },
  });

  itBundled("minify/TypeofUndefinedOptimization", {
    files: {
      "/entry.js": /* js */ `
        // Test all equality operators with typeof undefined
        console.log(typeof x !== 'undefined');
        console.log(typeof x != 'undefined');
        console.log('undefined' !== typeof x);
        console.log('undefined' != typeof x);

        console.log(typeof x === 'undefined');
        console.log(typeof x == 'undefined');
        console.log('undefined' === typeof x);
        console.log('undefined' == typeof x);

        // These should not be optimized
        console.log(typeof x === 'string');
        console.log(x === 'undefined');
        console.log('undefined' === y);
        console.log(typeof x === 'undefinedx');
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const file = api.readFile("out.js");
      expect(normalizeBunSnapshot(file)).toMatchInlineSnapshot(
        `"console.log(typeof x<"u");console.log(typeof x<"u");console.log(typeof x<"u");console.log(typeof x<"u");console.log(typeof x>"u");console.log(typeof x>"u");console.log(typeof x>"u");console.log(typeof x>"u");console.log(typeof x==="string");console.log(x==="undefined");console.log(y==="undefined");console.log(typeof x==="undefinedx");"`,
      );
    },
  });

  // https://github.com/oven-sh/bun/issues/26371
  // Minified bundler output missing semicolon between statements when
  // using both default and named imports from "bun" module
  itBundled("minify/BunImportSemicolonInsertion", {
    files: {
      "/entry.js": /* js */ `
        import bun, { embeddedFiles } from "bun"
        console.log(typeof embeddedFiles)
        console.log(typeof bun.argv)
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    target: "bun",
    run: {
      stdout: "object\nobject",
    },
  });

  itBundled("minify/BunImportNamespaceAndNamed", {
    files: {
      "/entry.js": /* js */ `
        import * as bun from "bun"
        import { embeddedFiles } from "bun"
        console.log(typeof embeddedFiles)
        console.log(typeof bun.argv)
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    target: "bun",
    run: {
      stdout: "object\nobject",
    },
  });

  itBundled("minify/BunImportDefaultNamespaceAndNamed", {
    files: {
      "/entry.js": /* js */ `
        import bun, * as bunNs from "bun"
        import { embeddedFiles } from "bun"
        console.log(typeof embeddedFiles)
        console.log(typeof bun.argv)
        console.log(typeof bunNs.argv)
      `,
    },
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    target: "bun",
    run: {
      stdout: "object\nobject\nobject",
    },
  });

  // https://github.com/oven-sh/bun/issues/31722
  // An arrow whose body is a single `return <value>` collapses to a shorthand
  // expression body when minifying: `(a) => { return a; }` becomes `(a) => a`.
  itBundled("minify/ArrowReturnToExpressionBody", {
    files: {
      "/entry.js": /* js */ `
        export const withArgs = (a, b, c) => { return a + b * c; };
        export const noArgs = () => { return 42; };
        export const asyncArrow = async x => { return x + 1; };
        export const nested = () => () => { return 1; };
      `,
    },
    minifySyntax: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toContain("(a, b, c) => a + b * c");
      expect(code).toContain("() => 42");
      expect(code).toContain("async (x) => x + 1");
      expect(code).toContain("() => () => 1");
      // The collapsed arrows must not keep the `{ return ... }` block body.
      expect(code).not.toMatch(/=>\s*\{\s*return/);
    },
  });

  // A bare `return;` (no value) cannot be expressed as a shorthand arrow body,
  // so the block body must be preserved even when minifying.
  itBundled("minify/ArrowBareReturnKeepsBlock", {
    files: {
      "/entry.js": /* js */ `
        export const bare = (x) => { return; };
        export const undef = (x) => { return undefined; };
        export function fn(a) { return a + 1; }
      `,
    },
    minifySyntax: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // Bare `return;` and `return undefined;` (normalized to `return;`) stay as blocks.
      expect(code).toMatch(/bare = \(x\) => \{\s*return;?\s*\}/);
      expect(code).toMatch(/undef = \(x\) => \{\s*return;?\s*\}/);
      // Function declarations are never rewritten into arrows.
      expect(code).toContain("function fn(a)");
    },
  });

  // https://github.com/oven-sh/bun/issues/14586
  // Enough top-level bindings to exhaust every single-char name. With `$`
  // unreferenced it sorts last in the head alphabet, so it is the 54th name
  // the minifier would otherwise hand out.
  const manyDecls = Array.from({ length: 60 }, (_, i) => `class C${i} { m${i}() {} }`).join("\n");
  const manyRefs = Array.from({ length: 60 }, (_, i) => `C${i}`).join(",");
  itBundled("minify/IdentifiersNeverBareDollar", {
    files: {
      "/entry.js": /* js */ `
        ${manyDecls}
        console.log(${manyRefs});
      `,
    },
    minifyIdentifiers: true,
    minifyWhitespace: true,
    target: "browser",
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // No bare `$` identifier (allow `$` inside longer names like `a$`/`$a`).
      const bareDollar = /(?<![A-Za-z0-9_$])\$(?![A-Za-z0-9_$])/;
      expect(bareDollar.test(code)).toBe(false);
    },
  });
  itBundled("minify/IdentifiersDollarStillUsableWhenReferenced", {
    files: {
      "/entry.js": /* js */ `
        $(document).ready(() => {});
        ${manyDecls}
        console.log(${manyRefs});
      `,
    },
    minifyIdentifiers: true,
    minifyWhitespace: true,
    target: "browser",
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      // The unbound reference to `$` must be preserved verbatim; reserving
      // the name must not break referencing an existing global `$`.
      expect(code).toContain("$(document)");
      // Count bare `$` occurrences: exactly the one reference above.
      const bareDollar = /(?<![A-Za-z0-9_$])\$(?![A-Za-z0-9_$])/g;
      expect([...code.matchAll(bareDollar)].length).toBe(1);
    },
  });
  // The reservation is scoped to the minify renamer; the non-minifying
  // `NumberRenamer` must keep user-written `$` bindings verbatim (React
  // Compiler emits `let $ = _c(n)` inside every optimized component).
  itBundled("minify/IdentifiersDollarPreservedWithoutMinify", {
    files: {
      "/entry.js": /* js */ `
        function Component() {
          let $ = _c(3);
          return $[0];
        }
        console.log(Component);
      `,
    },
    minifyIdentifiers: false,
    target: "browser",
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toContain("let $ = _c(3)");
      expect(code).toContain("return $[0]");
      expect(code).not.toContain("$2");
    },
  });

  // Without minifySyntax the block body must be preserved verbatim.
  itBundled("minify/ArrowReturnNotCollapsedWithoutMinifySyntax", {
    files: {
      "/entry.js": /* js */ `
        export const foo = (a) => { return a + 1; };
      `,
    },
    minifySyntax: false,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toMatch(/=>\s*\{\s*return a \+ 1;?\s*\}/);
    },
  });

  // The collapse is gated on bundling, so minify-syntax alone (no bundle) must
  // keep the block body. The runtime transpiler (`bun run`/`bun test`) forces
  // minify-syntax on for bun targets but never bundles, so collapsing here
  // would change `Function.prototype.toString()` output at runtime.
  itBundled("minify/ArrowReturnNotCollapsedWhenNotBundling", {
    files: {
      "/entry.js": /* js */ `
        export const foo = (a) => { return a + 1; };
      `,
    },
    bundling: false,
    minifySyntax: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toMatch(/=>\s*\{\s*return a \+ 1;?\s*\}/);
    },
  });

  // A single-use `let` is substituted into whichever child of the next
  // expression reads it. `a` is used where the substitution must happen;
  // `keep` where a side effect in between must block it.
  itBundled("minify/SingleUseSubstitutionIntoEachChild", {
    files: {
      "/entry.js": /* js */ `
        export function newTarget(c) { let a = c; return new a(); }
        export function newArgs(c, v) { let a = v; return new c(1, a); }
        export function spread(v) { let a = v; return [...a]; }
        export async function awaited(v) { let a = v; return await a; }
        export function* yielded(v) { let a = v; yield a; }
        export function dynamicImport(v) { let a = v; return import(a); }
        export function unary(v) { let a = v; return -a; }
        export function dot(v) { let a = v; return a.b; }
        export function binaryLeft(v, w) { let a = v; return a + w; }
        export function binaryRight(v, w) { let a = v; return w + a; }
        export function ifTest(v, w, u) { let a = v; return a ? w : u; }
        export function ifYes(v, w, u) { let a = v; return w ? a : u; }
        export function ifNo(v, w, u) { let a = v; return w ? u : a; }
        export function indexTarget(v, i) { let a = v; return a[i]; }
        export function indexIndex(v, i) { let a = i; return v[a]; }
        export function callTarget(v) { let a = v; return a(); }
        export function array(v) { let a = v; return [1, a, 2]; }
        export function objectValue(v) { let a = v; return { k: 1, v: a }; }
        export function objectComputedKey(v) { let a = v; return { [a]: 1 }; }
        export function templateTag(t) { let a = t; return a\`x\`; }
        export function templateParts(v) { let a = v; return \`1-\${v}-\${a}\`; }

        export function newArgsWithSideEffect(c) { let keep = g(); return new c(keep); }
        export function* yieldWithoutOperand(v) { let keep = v; yield; return keep; }
        export function mutatingUnary(v) { let keep = v; return keep++; }
        export function binaryRightAfterSideEffect(w) { let keep = g(); return w.z + keep; }
        export function updateAssignment() { let keep = g(); total += keep; }
        export function ifBranchWithSideEffect(w, u) { let keep = g(); return w ? keep : u; }
        export function optionalCallArg() { let keep = g(); return f?.(keep); }
        export function callTargetChangingThis(o) { let keep = o.m; return keep(); }
        export function objectValueAfterComputedKey() { let keep = g(); return { [k()]: 1, v: keep }; }
        export function templatePartAfterSideEffect() { let keep = g(); return \`\${h()}-\${keep}\`; }
      `,
    },
    minifySyntax: true,
    minifyIdentifiers: false,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).not.toContain("let a");
      for (const substituted of [
        "new c;",
        "new c(1, v)",
        "[...v]",
        "await v",
        "yield v",
        "import(v)",
        "return -v",
        "return v.b",
        "return v + w",
        "return w + v",
        "v ? w : u",
        "w ? v : u",
        "w ? u : v",
        "return v()",
        "[1, v, 2]",
        "{ k: 1, v }",
        "{ [v]: 1 }",
        "t`x`",
        "`1-${v}-${v}`",
      ]) {
        expect(code).toContain(substituted);
      }
      // indexTarget and indexIndex both end up here.
      expect(code.match(/return v\[i\];/g)).toHaveLength(2);
      expect(code.match(/let keep = /g)).toHaveLength(10);
    },
  });

  // Every top-level statement of /esm.js hoists, so it gets no `init_esm()`
  // wrapper and `require("./esm.js")` prints as `__toCommonJS(exports_esm)`
  // alone: the first token after whichever keyword comes before it.
  const requireEsmAfterKeyword: BundlerTestInput = {
    files: {
      "/entry.js": /* js */ `
        function afterReturn() { return require("./esm.js").get(); }
        function afterTypeof() { return typeof require("./esm.js"); }
        function afterThrow() { try { throw require("./esm.js").get(); } catch (e) { return e; } }
        function afterVoid() { return void require("./esm.js"); }
        function* afterYield() { yield require("./esm.js").get(); }
        async function afterAwait() { return await require("./esm.js").get(); }
        function afterCase(x) { switch (x) { case require("./esm.js").get(): return "matched"; } return "no match"; }
        function afterIn() { return "val" in require("./esm.js"); }
        function afterInstanceof(x) { return x instanceof require("./esm.js").Base; }
        function afterElse(c) { if (c) return "then"; else require("./esm.js").record("else"); return globalThis.seen.join(); }
        function afterDo() { do require("./esm.js").record("do"); while (false); return globalThis.seen.join(); }
        function afterOf() { const out = []; for (const x of require("./esm.js").chars) out.push(x); return out.join(); }
        function afterForIn() { const out = []; for (const k in require("./esm.js")) out.push(k); return out.sort().join(); }
        function afterExtends() { return class extends require("./esm.js").Base {}; }
        console.log("return", afterReturn());
        console.log("typeof", afterTypeof());
        console.log("throw", afterThrow());
        console.log("void", afterVoid());
        console.log("yield", afterYield().next().value);
        console.log("await", await afterAwait());
        console.log("case", afterCase("v4"));
        console.log("in", afterIn());
        console.log("instanceof", afterInstanceof(afterExtends().prototype));
        console.log("else", afterElse(false));
        console.log("do", afterDo());
        console.log("of", afterOf());
        console.log("for-in", afterForIn());
        console.log("extends", afterExtends().tag);
      `,
      "/esm.js": /* js */ `
        export const val = "v4";
        export const chars = "ab";
        export function get() { return val; }
        export function record(x) { (globalThis.seen ??= []).push(x); }
        export class Base { static tag = "base"; }
      `,
    },
    target: "bun",
    run: {
      stdout: `
        return v4
        typeof object
        throw v4
        void undefined
        yield v4
        await v4
        case matched
        in true
        instanceof true
        else else
        do else,do
        of a,b
        for-in Base,chars,get,record,val
        extends base
      `,
    },
  };
  itMinified("minify/CallsKeepTheirThis", {
    files: {
      "/entry.ts": /* ts */ `
        function kind(this: unknown, ..._: unknown[]) { return typeof this; }
        function decorator(_: unknown, __: unknown) {}
        const object = { kind };
        function inlinedTag() { const tag = object.kind; return tag\`\`; }
        class Decorated {
          @decorator #kind = kind;
          method() { return this.#kind(); }
          value() { return (0, this.#kind)(); }
        }
        namespace Space {
          export let member = kind;
          export const called = [member(), member\`\`];
        }
        console.log(JSON.stringify({
          inlinedTag: inlinedTag(),
          privateMethod: new Decorated().method(),
          privateValue: new Decorated().value(),
          namespaceMember: Space.called,
        }));
      `,
    },
    run: {
      stdout:
        '{"inlinedTag":"undefined","privateMethod":"object","privateValue":"undefined","namespaceMember":["object","object"]}',
    },
  });

  itMinified("minify/CallWithFoldedKeyKeepsReExportedNamespace", {
    files: {
      "/entry.ts": /* ts */ `
        import { handlers } from "./index.js";
        enum Action { Create = "create" }
        console.log(handlers[Action.Create](), handlers["cre" + "ate"]\`\`);
      `,
      "/index.js": `export * as handlers from "./handlers.js"`,
      "/handlers.js": `export function create() { return this.base; } export const base = "ok"`,
    },
    run: { stdout: "ok ok" },
  });

  itMinified("minify/IndirectCallsAreNotMethodCalls", {
    files: {
      "/entry.js": /* js */ `
        globalThis.log = { info: value => value };
        function dropAfterInlining() { const one = Number(1); return one + (0, log.info)(1); }
        exports.requireAfterInlining = function () { const one = Number(1); return one + (0, module.require)("./missing.cjs"); };
        console.log("dropAfterInlining", dropAfterInlining());
        if (import.meta.hot) globalThis.dispose = import.meta.hot.dispose;
        (0, console.log)("afterHotMember");
      `,
    },
    drop: ["log.info"],
    target: "bun",
    run: { stdout: "dropAfterInlining 2\nafterHotMember" },
  });

  itBundled("minify/PureIIFEIsInlinedAfterTreeShaking", {
    files: {
      "/entry.js": /* js */ `
        var unused = /* @__PURE__ */ (() => a.b())();
        var used = /* @__PURE__ */ (() => (a.b(), a.c))();
        (/* @__PURE__ */ (() => a.b)())(used, () => /* @__PURE__ */ (() => ({ a }))());
      `,
    },
    minifyRestructure: true,
    minifyWhitespace: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toBe("var used=(a.b(),a.c);(()=>a.b)()(used,()=>({a}));\n");
    },
  });

  itMinified("minify/FastRefreshKeepsItsImport", {
    files: {
      "/entry.jsx": `export function App() { return useThing(); }`,
      "/node_modules/react-refresh/runtime.js": /* js */ `
        export const register = component => console.log(component.name);
        export const createSignatureFunctionForTransform = () => component => component;
      `,
    },
    backend: "cli",
    external: ["react-refresh/runtime"],
    reactFastRefresh: true,
    run: { stdout: "App" },
  });

  itMinified("minify/SameFilesAreBundled", {
    files: {
      "/entry.js": /* js */ `
        export const hidden = () => [require(String("./missing")), import((() => "./missing")())];
        console.log(require((console.log("test"), globalThis.a) ? "./a.js" : "./b.js"), require(globalThis.a ? "./a.js" : "./a.js"));
      `,
      "/a.js": `module.exports = "a"`,
      "/b.js": `module.exports = "b"`,
    },
    outfile: "/out/entry.js",
    run: { stdout: "test\nb a" },
  });

  itMinified("minify/TopLevelVarOfWrappedModuleStaysOutOfLoop", {
    files: {
      "/entry.js": `const { a, b } = require("./esm.js"); console.log(a, b);`,
      "/esm.js": `var a = 0; for (; a < 2; ) a++; for (var b; !b; ) b = 3; export { a, b };`,
    },
    treeShaking: false,
    run: { stdout: "2 3" },
  });

  for (const bundling of [true, false]) {
    itBundled(`minify/InOperatorMovedIntoForInitializer${bundling ? "" : "NoBundle"}`, {
      files: {
        "/entry.js": /* js */ `
          function empty() {}
          console.log([
            (o, a) => { empty(a = () => { if ("x" in o) throw 0; return 0; }, 0); while (o.y) o.y--; return a(); },
            (o, a) => { a = () => { if ("x" in o) throw 0; return 1; }; while (o.y) o.y--; return a(); },
            o => { var f = (a = "x" in o) => a; for (var i = 0; i < 1; i++); return f(); },
            (o, a) => { ({ a = "x" in o } = o); while (o.y) o.y--; return a; },
            o => { [o["x" in o]] = [2]; while (o.y) o.y--; return o.false; },
            o => { var { a = "x" in o, ["x" in o]: b } = o; while (o.y) o.y--; return a; },
          ].map(f => f({})).join());
        `,
      },
      bundling,
      minifyRestructure: true,
      run: { stdout: "0,1,false,false,2,false" },
    });
  }

  itMinified("minify/FieldsAfterSuperAfterEarlyReturn", {
    files: {
      "/entry.ts": /* ts */ `
        class Derived extends Object {
          constructor(public a: number) { if (!a) return; super(); for (; this.a < 2; ) this.a++; }
        }
        console.log(new Derived(1).a);
      `,
    },
    run: { stdout: "2" },
  });

  itBundled("minify/FunctionTextHasNoQuotedKeysInPatterns", {
    files: { "/entry.js": `console.log(String(({ "a": a }) => { const { "b": c } = a; return { "d": c }; }))` },
    target: "bun",
    minifyWhitespace: true,
    run: { stdout: `({a})=>{const{b:c}=a;return{"d":c}}` },
  });

  itBundled("minify/InliningDoesNotNameFunction", {
    files: {
      "/entry.js": /* js */ `
        console.log(JSON.stringify([
          () => { let a = (0, () => {}); return { k: a }; },
          () => { let a = 1; return { k: a ? () => {} : 0 }; },
          () => { let a = 1; return { k: a && class {} }; },
          k => { let a = (0, () => {}); k = a; return { k }; },
          () => { let a = (0, () => {}); let k = a; return { k, again: k }; },
        ].map(f => f().k.name)));
      `,
    },
    minifySyntax: true,
    run: { stdout: '["","","","",""]' },
  });

  itBundled("minify/FunctionTextHasNoSingleUseAlias", {
    files: {
      "/entry.js": /* js */ `
        console.log([
          function (a, b) { const alias = a; return { ...b, c: alias.c }; },
          (a, b) => { try { const alias = a; return { ...b, c: alias.c }; } catch {} },
          function (a) { try { const alias = a; return JSON.stringify(alias.c); } catch {} },
        ].map(String).filter(text => !/\\ba\\.c/.test(text)));

        let n = 0;
        function outer(a) { const before = n; return { ...a, before }; }
        function array(a) { const before = [n]; return { ...a, before }; }
        function local(b) { var a = { get c() { b++; } }; const before = b; return { ...a, before }; }
        const counter = { get c() { n++; } };
        console.log(outer(counter).before, ...array(counter).before, local(2).before);
      `,
    },
    target: "bun",
    minifySyntax: true,
    run: ["/entry.js", "/out.js"].map(file => ({ file, stdout: "[]\n0 1 2" })),
  });

  itBundled("minify/FunctionTextKeepsCallOfInlinedCommonJSExport", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from "./lib.cjs";
        import { cjs, own } from "./lib.cjs";
        console.log([
          function (a) { const f = ns.cjs; return f(a); },
          function (a) { const f = cjs; return f(a); },
          own,
        ].map(String).filter(text => !/return [\\w.]+\\(a\\)/.test(text)));
      `,
      "/lib.cjs": /* js */ `
        exports.own = function (a) { const f = exports.cjs; return f(a); };
        Object.assign(exports, { cjs() {} });
      `,
    },
    target: "bun",
    minifySyntax: true,
    run: { stdout: "[]" },
  });

  itBundled("minify/FunctionTextKeepsStartOfReturn", {
    files: {
      "/entry.js": /* js */ `
        import { cjs } from "./lib.cjs";
        console.log([
          function (a) { return (a?.b ? a.c : a.d)(); },
          function (a) { return ("b" in a || a.c).d; },
          function (a) { return (0, a.b)\`c()\`; },
          function (a) { return (0, cjs)(a); },
          function (a) { let dev = false; return dev ? a : a.b(); },
          function (a) { const b = { ["c"]: 1 }; return !b ? a : a.b(); },
          function (a) { return (0, () => a)().b(); },
        ].map(String).filter(text => !/return \\S+\\(/.test(text)));
        console.log(String(function ({ a = cjs\`\`, b }) {}).split(")")[0].endsWith("b }"));
      `,
      "/lib.cjs": `Object.assign(module.exports, { cjs() {} })`,
    },
    target: "bun",
    minifySyntax: true,
    run: ["/entry.js", "/out.js"].map(file => ({ file, stdout: "[]\ntrue" })),
  });

  for (const backend of ["cli", "api"] as const) {
    itBundled(`minify/FunctionTextStaysByDefault_${backend}`, {
      files: {
        "/entry.js": /* js */ `
          import { OFF, id } from "./lib.js";
          /* @__NO_SIDE_EFFECTS__ */ function pure(a) { return [a]; }
          for (const fn of [
            ({ a, ...b }) => { if (a != null) a(b); },
            ({ a }) => !("b" in a) ? a.c() : a.d(),
            ({ a }) => /* @__PURE__ */ (() => a)(),
            ({ a }) => id(a).b,
            ({ a }) => { OFF && a(); pure(a); switch (1) { case 2: return a(); } },
            ({ a = function id() {} }) => id(a),
            ({ a }) => { a.b = 1; return a(); },
            ({ a }) => { const b = function () {}; return b; },
          ]) console.log(String(fn).replace(/function id\\d*/, "function"));
        `,
        "/lib.js": `export const OFF = false; export function id(a) { return a; }`,
      },
      backend,
      target: "bun",
      minifySyntax: true,
      minifyWhitespace: true,
      keepNames: true,
      run: {
        stdout: `
          ({a,...b})=>{if(a!=null)a(b)}
          ({a})=>!("b"in a)?a.c():a.d()
          ({a})=>(()=>a)()
          ({a})=>id(a).b
          ({a})=>{switch(OFF&&a(),pure(a),1){case 2:return a()}}
          ({a=function(){}})=>id(a)
          ({a})=>(a.b=1,a())
          ({a})=>{let b=function(){};return b}
        `,
      },
    });
  }

  itBundled("minify/FunctionTextStaysWithoutMinifySyntax", {
    files: {
      "/entry.js": /* js */ `
        /* @__NO_SIDE_EFFECTS__ */ function pure(a) { return [a]; }
        console.log(String(({ a = (function () {}) }) => { pure(a); switch (1) { case 2: a(); } try {} catch { a(); } return pure(a); }));
      `,
    },
    target: "node",
    minifyWhitespace: true,
    emitDCEAnnotations: true,
    run: {
      stdout: "({a=function(){}})=>{pure(a);switch(1){case 2:a()}try{}catch{a()}return pure(a)}",
      runtime: "node",
    },
  });

  itBundled("minify/FunctionTextLimitsNothingAtTopLevel", {
    files: {
      "/entry.js": /* js */ `
        switch ("web") { case "native": require("missing"); }
        const inFunctions = [a => { const { first = () => {} } = a; return first; }, function ({ second = () => {} }) {}];
        const { third = class Named {} } = globalThis;
        console.log(third.name, require("./lib.cjs").name, require("./lib.mjs").fifth.name, /name/.test(inFunctions));
      `,
      "/lib.cjs": `const { fourth = () => {} } = globalThis; module.exports = fourth;`,
      "/lib.mjs": `export const [fifth = () => {}] = [];`,
    },
    target: "bun",
    minifyIdentifiers: true,
    keepNames: true,
    run: { stdout: "Named fourth fifth false" },
  });

  describe("exports that are declared after a top-level throw stay", () => {
    const sources = {
      "if and else": "if (globalThis.missing) throw 'no'; else throw 'thrown'; let x; export { x }",
      "let": "throw 'thrown'; let x = 1; export { x }",
      "destructuring": "throw 'thrown'; export const { x } = { x: 1 }",
      "class": "throw 'thrown'; class x {} export { x }",
      "after using": "using f = null; globalThis.missing?.(); throw 'thrown'; class x {} export { x }",
    };
    const modes = [{ syntax: true }, { syntax: true, restructure: true }];

    test.each(
      Object.entries(sources).flatMap(([name, source]) => modes.map(minify => [name, minify, source] as const)),
    )("%s, %j", async (_, minify, source) => {
      using dir = tempDir("export-after-throw", {
        "entry.js": source,
        "import-bundled.mjs": "import { x } from './bundled.mjs'; x;",
        "import-transpiled.mjs": "import { x } from './transpiled.mjs'; x;",
      });
      const { outputs } = await Bun.build({ entrypoints: [`${dir}/entry.js`], minify });
      await Bun.write(`${dir}/bundled.mjs`, outputs[0]);
      const transpiler = new Bun.Transpiler({ target: "browser", minify } as any);
      await Bun.write(`${dir}/transpiled.mjs`, transpiler.transformSync(source));

      // A missing export is a SyntaxError before any of the file runs
      const errorOf = (file: string) => import(`${dir}/${file}`).then(() => "nothing", String);
      expect([await errorOf("import-bundled.mjs"), await errorOf("import-transpiled.mjs")]).toEqual([
        "thrown",
        "thrown",
      ]);
    });
  });

  test("declarations after a throw in a function are removed", () => {
    const transpiler = new Bun.Transpiler({ minify: { syntax: true, whitespace: true } } as any);
    expect(transpiler.transformSync("export function f() { throw 0; let a = 1; class b {} }")).toBe(
      "export function f(){throw 0}",
    );
  });

  // Some libraries read `fn.toString()`.
  describe.concurrent("functions are only restructured on request", () => {
    const functions = [
      ["a => f(a)", "(a)=>f(a)", "(a)=>f(a)"],
      ["a => { if (a) f(); }", "(a)=>{if(a)f()}", "(a)=>{a&&f()}"],
      ["a => { if (a) return 1; return 2; }", "(a)=>{if(a)return 1;return 2}", "(a)=>a?1:2"],
      ["function (a) { f(a); return; }", "function(a){f(a);return}", "function(a){f(a)}"],
      ["async a => { if (a) await f(); }", "async(a)=>{if(a)await f()}", "async(a)=>{a&&await f()}"],
      ["a => f(!g ? 1 : a)", "(a)=>f(!g?1:a)", "(a)=>f(g?a:1)"],
      ["a => f((function () {}))", "(a)=>f(function(){})", "(a)=>f((function(){}))"],
    ];
    const [source, kept, restructured] = [0, 1, 2].map(i => `use(${functions.map(row => row[i])});`);
    const normalize = (code: string) => code.trim().replace(new RegExp(`\\b${code["use((".length]}\\b`, "g"), "a");

    test.each([
      ["--minify", kept],
      ["--production", kept],
      ["--minify --no-bundle", kept],
      ["--minify --minify-restructure", restructured],
      ["--minify-whitespace --minify-restructure", restructured],
      ["--minify-whitespace --minify-restructure --no-bundle", restructured],
    ])("bun build %s", async (flags, expected) => {
      using dir = tempDir("restructure", { "entry.js": source });
      const cmd = [bunExe(), "build", "entry.js", ...flags.split(" ")];
      await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(normalize(stdout)).toBe(expected);
      expect(exitCode).toBe(0);
    });

    test.each([
      [true, kept],
      [{ whitespace: true, syntax: true, restructure: false }, kept],
      [{ whitespace: true, restructure: true }, restructured],
    ])("minify: %j", async (minify, expected) => {
      using dir = tempDir("restructure", { "entry.js": source });
      const { outputs } = await Bun.build({ entrypoints: [`${dir}/entry.js`], minify });
      const transpiler = new Bun.Transpiler({ target: "browser", minify } as any);
      const codes = [await outputs[0].text(), transpiler.transformSync(source), await transpiler.transform(source)];
      expect(codes.map(normalize)).toEqual([expected, expected, expected]);
    });
  });

  itMinified("minify/SingleUseInliningRemovesDeadBranches", {
    files: {
      "/entry.js": /* js */ `
        import { feature } from "bun:bundle";
        const cases = [
          a => { let mode = MODE; return mode === "development" ? "REMOVE" : 1; },
          a => { let mode = MODE; return mode !== "production" && "REMOVE"; },
          a => { let mode = MODE; return typeof mode === "undefined" ? "REMOVE" : 2; },
          a => { let mode = MODE; return mode + "!" == "test!" ? "REMOVE" : 3; },
          a => { let mode = MODE; return mode.length < 5 ? "REMOVE" : 4; },
          a => { let level = LEVEL; return +level > 1 ? "REMOVE" : 5; },
          a => { let config = { debug: DEBUG }; return config.debug ? "REMOVE" : 6; },
          a => { let debug = DEBUG; return a && debug ? "REMOVE" : 7; },
          a => { let debug = a() && DEBUG; return debug ? "REMOVE" : 8; },
          a => { let tool = feature("OFF") ? a() : null; return tool !== null ? "REMOVE" : 9; },
        ];
        console.log(cases.map(f => f(() => console.log("called"))).join());
      `,
    },
    define: { MODE: '"production"', LEVEL: '"1"', DEBUG: "false" },
    dce: true,
    run: { stdout: "called\n1,false,2,3,4,5,6,7,8,9" },
  });

  itBundled("minify/SingleUseInliningRemovesDeadBranchesNoBundle", {
    files: {
      "/entry.js": /* js */ `
        export function f(a) { let dev = DEV; const b = dev ? "REMOVE" : a; return [b, b]; }
        export function g(a) { let dev = DEV; dev && a("REMOVE"); }
      `,
    },
    define: { DEV: "false" },
    bundling: false,
    minifySyntax: true,
    dce: true,
  });

  itBundled("minify/LiteralIsFoldedAfterInlining", {
    files: {
      "/entry.ts": /* ts */ `
        enum E { S = "s" }
        export function b(x) { let v = E.S; return x && \`a\${v}\`; }
        export function c(x) { let v = { y: x }; return v.y + 1; }
        export function d(x) { let v = { y: x }; return v.y() + 1; }
      `,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      expect(api.readFile("/out.js").match(/(?<=return ).*(?=;)/g)).toEqual(['x && "as"', "x + 1", "{ y: x }.y() + 1"]);
    },
  });

  itMinified("minify/InlinedImportPathUnderOperatorIsBundled", {
    files: {
      "/entry.js": /* js */ `
        let m;
        for (const load of [
          async a => { let path = "./a.js"; m = await import(path); },
          async a => { let name = "b"; m = await import(\`./\${name}.js\`); },
          async a => { let name = "c"; m = a ? await import("./" + name + ".js") : null; },
          async a => { const path = a ? "./d.js" : "./a.js"; m = await import(path); },
          async a => { let path = "./e.js"; const loaded = await import(path); m = loaded; },
        ]) {
          await load(true);
          console.log(m.default);
        }
      `,
      ...Object.fromEntries([..."abcde"].map(name => [`/${name}.js`, `export default "${name}"`])),
    },
    outdir: "/out",
    run: { file: "/out/entry.js", stdout: "a\nb\nc\nd\ne" },
  });

  itMinified("minify/InlinedPartOfImportPathIsBundled", {
    files: {
      "/entry.ts": /* ts */ `
        enum E { S = "v1" }
        for (const f of [
          async () => { let s = E.S; const m = await import(\`./\${s}.js\`); return m.default ?? 0; },
          async () => { let n = 1; const m = await import(\`./v\${n}.js\`); return m.default ?? 0; },
          async m => { const paths = ["./v1.js"]; m = await import(paths[0]); return m.default; },
          () => { const env = process.env; const off = (!env.FLAG).toString(); return "off=" + off; },
          () => { const fns = [() => {}]; const o = { k: fns[0] }; return o.k.name === ""; },
          () => { let name = NAME; return name[0] + NAME[2]; },
        ]) console.log(await f());
      `,
      "/v1.js": `export default 1`,
    },
    outfile: "/out/entry.js",
    define: { "process.env.FLAG": '"1"', NAME: '"Élan"' },
    run: { stdout: "1\n1\n1\noff=false\ntrue\nÉa" },
  });

  itMinified("minify/HiddenImportPathIsNotBundled", {
    files: {
      "/entry.js": /* js */ `
        export default [
          async a => { let path = "./hidden.js"; return await import(path); },
          async a => { let path = "./hidden.js"; if (a === 1) a = await import(path); },
          async a => { let path = "./hidden.js"; if (a === 1) a = 2; else a = await import(path); },
          async a => { let path = "./hidden.js"; switch (a) { case 1: a = await import(path); } },
          async a => { let path = "./hidden.js"; return a() ? import(path) : null; },
          async a => { const path = () => "./hidden.js"; a = await import(path()); },
          async a => { const path = "./hidden.js".toString(); a = await import(path); },
          a => { let path = "./hidden.js"; a = require(path); },
          a => { const path = String("./hidden.js") || a; return require(path); },
          a => { const path = \`./\${"hidden".toString()}.js\`; return require(path); },
          a => { const path = { a: "./hidden.js", b: 1 }.a; return import(path); },
          a => { const path = a ? "./hidden.js" : "./hidden.js"; return require(path); },
          a => { const n = { a: 1, b: 2 }.a; return require(\`./missing\${n}.js\`); },
          a => { const n = { a: { n: 1 }, b: 2 }.a.n; return require(\`./missing\${n}.js\`); },
          a => { const path = \`./missing\${a ? 1 : 1}.js\`; return require(path); },
          a => { const path = String("./hidden.js"); return require(path); },
          a => { const path = (() => "./hidden.js")(); return require(path); },
          a => (() => module)().require("./hidden.js"),
          a => (() => require)()("./hidden.js"),
        ];
      `,
      "/hidden.js": `console.log("REMOVE")`,
    },
    target: "bun",
    dce: true,
  });

  itBundled("minify/UnaryOperatorIsFoldedAfterInlining", {
    files: {
      "/entry.js": /* js */ `
        export function a(x) { let v = !!x.y; return !v; }
        export function b() { let v = "abc"; return !v; }
        export function c() { let v = 1; return ~v; }
        export function d() { let v = require; return typeof v; }
      `,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      expect(api.readFile("/out.js").match(/(?<=return ).*(?=;)/g)).toEqual(["!x.y", "!1", "-2", '"function"']);
    },
  });

  itMinified("minify/OptionalCallDoesNotJoinChains", {
    files: {
      "/entry.js": /* js */ `
        function id(a) { return a; }
        try { id?.(id(globalThis.none?.a)).b; } catch (e) { console.log(e.name); }
      `,
    },
    run: { stdout: "TypeError" },
  });

  itMinified("minify/UndefinedDefineEndsOptionalChain", {
    files: {
      "/entry.js": /* js */ `
        for (const f of [() => a?.b.c(), () => a?.b[0], () => a?.b(), () => a?.b?.c.d])
          try { console.log(f()); } catch (e) { console.log(e.name); }
      `,
    },
    define: { "a.b": "undefined" },
    run: { stdout: "TypeError\nTypeError\nTypeError\nundefined" },
  });

  itMinified("minify/FoldingUncoversNothing", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        const list = { a: echo([]), b: 1 }.a, unnamed = [() => {}]["0"];
        list.push(1);
        function id(a) { return a; }
        try { id?.(list.none?.a).b; } catch (e) { console.log(e.name, list.length, unnamed.name.length); }
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    target: "bun",
    run: { stdout: "TypeError 1 0" },
  });

  itMinified("minify/NoBundleDoesNotInlineConstants", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        const path = "optional", list = echo([]);
        list.push(1);
        console.log(list.length);
        export const load = () => import(path);
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    bundling: false,
    onAfterBundle: api => api.expectFile("/out.js").toContain("import(path)"),
    run: { stdout: "1" },
  });

  itMinified("minify/InlinedMacroResultIsReducedToItsMember", {
    files: {
      "/entry.js": /* js */ `
        import { load } from "./macro.js" with { type: "macro" };
        const config = load();
        console.log([
          () => { let keys = config.keys; return "key=" + keys.public; },
          () => { let all = config; return all.keys.beta ? "REMOVE" : "stable"; },
          () => { let name = "public"; return "" + config.keys[name]; },
          () => { let i = 1; return 1 + load().list[i].n; },
          () => { let keys = config.keys; let text = String(keys.public); return text + "!"; },
          () => { let keys = config.keys; return "" + keys.names?.[0]; },
        ].map(f => f()).join());
      `,
      "/macro.js": /* js */ `
        export const load = () => ({
          keys: { public: "a", other: "REMOVE", beta: false, names: ["b", "REMOVE"] },
          list: ["REMOVE", { n: 1, other: "REMOVE" }],
        });
      `,
    },
    dce: true,
    run: { stdout: "key=a,stable,a,2,a!,b" },
  });

  itBundled("minify/InlinedMacroIsCalled", {
    files: {
      "/entry.js": /* js */ `
        import { feature } from "bun:bundle";
        import { echo } from "./macro.js" with { type: "macro" };
        import * as macros from "./macro.js" with { type: "macro" };
        console.log([
          () => { const get = echo; return "v" + get(1); },
          () => { const all = macros; return "v" + all.echo(2); },
          () => { const has = feature; return has("A") ? "on" : "off"; },
        ].map(f => f()).join());
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    minifySyntax: true,
    run: ["/entry.js", "/out.js"].map(file => ({ file, stdout: /^v1,v2,off$/m })),
  });

  itMinified("minify/VariableComputedFromMacroCanBeAssigned", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        const early = () => (d++, e++, f++);
        let a = Number(echo("80")), b = Boolean(echo(1)), c = echo(null)?.d;
        let d = echo(1), { e } = echo({ e: 2 }), [f] = echo([3]);
        const read = () => [a, b, c, d, e, f].join();
        a++, b = !b, c ??= "c", early();
        console.log(read());
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    run: { stdout: "81,false,c,2,3,4" },
  });

  itMinified("minify/ConstOfEarlierCaseIsMacroArgumentAndPath", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        switch (Date) { case Date: const path = "./dep.cjs"; default: console.log(echo(path), require(path)); }
      `,
      "/macro.js": `export const echo = a => a;`,
      "/dep.cjs": `module.exports = 1`,
    },
    outfile: "/out/entry.js",
    run: { stdout: "./dep.cjs 1" },
  });

  itBundled("minify/ConstOfEarlierCaseIsNoPathNoBundle", {
    files: {
      "/entry.js": /* js */ `
        try { switch (Date) { case 0: const path = "node:os"; default: require(path); } } catch (e) { console.log(e.name); }
      `,
    },
    bundling: false,
    target: "bun",
    minifySyntax: true,
    run: ["/entry.js", "/out.js"].map(file => ({ file, stdout: "ReferenceError" })),
  });

  itMinified("minify/AssignedMacroResultIsNoPath", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        function set(value) { path = value; }
        let path = echo("./missing");
        set("node:path");
        console.log(require(path).posix.sep);
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    target: "bun",
    run: { stdout: "/" },
  });

  itMinified("minify/DefaultValueOfDestructuredMacroResult", {
    files: {
      "/entry.js": `import { a, b } from "./lib.js"; console.log(a, b);`,
      "/lib.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        export const { a = 1 } = echo({ a: undefined }), [b = 2] = echo([undefined]);
        const { c = Date.unset, off = false } = echo({ c: undefined, off: undefined });
        if (c || off) require("missing");
        console.log(echo(a), echo(b), echo(c));
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    run: { stdout: "1 2 undefined\n1 2" },
  });

  for (const [name, code] of Object.entries({
    DeadAssignment: `if (!x) x = "b";`,
    AssignmentToLaterVar: `function f() { x = "b"; var x; }`,
  })) {
    itBundled(`minify/MacroResultIsAnArgumentBeside${name}NoBundle`, {
      files: {
        "/entry.js": /* js */ `
          import { echo } from "./macro.js" with { type: "macro" };
          let x = echo("a");
          ${code}
          console.log(echo(x));
        `,
        "/macro.js": `export const echo = a => a;`,
      },
      bundling: false,
      target: "bun",
      minifySyntax: true,
      run: ["/entry.js", "/out.js"].map(file => ({ file, stdout: /^a$/m })),
    });
  }

  itMinified("minify/UnusedAssignmentToMacroResult", {
    files: {
      "/entry.js": /* js */ `
        import { echo } from "./macro.js" with { type: "macro" };
        function above() { a = 0; }
        let a = echo(1), b = echo(2);
        function below() { b++, [b] = [], { b } = {}; }
        if (b !== 2) require("./missing");
        console.log(a, b, echo(echo(a) + a + b));
      `,
      "/macro.js": `export const echo = a => a;`,
    },
    run: { stdout: "1 2 4" },
  });

  for (const bundling of [true, false]) {
    for (const [name, code] of Object.entries({
      "": `let a = echo(1); a += 1; console.log(a);`,
      InPattern: `let a = echo(1); ({ a = 2 } = {}); console.log(a);`,
      InLaterCase: `switch (process.pid) { default: let a = echo(1); globalThis.read = () => a; case 0: a++; }`,
    })) {
      itMinified(`minify/AssignmentToInlinedMacroResult${name}IsReported${bundling ? "" : "NoBundle"}`, {
        files: {
          "/entry.js": `import { echo } from "./macro.js" with { type: "macro" }; ${code}`,
          "/macro.js": `export const echo = a => a;`,
        },
        bundling,
        target: "bun",
        bundleErrors: { "/entry.js": [`Cannot assign to "a" because the result of its macro is inlined`] },
      });
    }
  }

  for (const keepNames of [false, true]) {
    itBundled(`minify/DefinedPathReadsShadowedGlobal${keepNames ? "KeepNames" : ""}`, {
      files: {
        "/entry.js": /* js */ `
          function process() {}
          function outer() { function Math() {} return [typeof Math, typeof PI]; }
          console.log(typeof process, typeof import.meta.env, ...outer());
        `,
      },
      define: { "import.meta.env": "process.env", PI: "Math.PI" },
      target: "bun",
      keepNames,
      minifyIdentifiers: true,
      run: { stdout: "function object function number" },
    });
  }

  for (const [name, code] of Object.entries({ Script: ``, DirectEval: `eval(""); export {}` })) {
    itBundled(`minify/DefinedPathReadsShadowedGlobalNoBundle${name}`, {
      files: {
        "/entry.js": `function process() {} function other() {} console.log(typeof import.meta.env, other.name); ${code}`,
      },
      define: { "import.meta.env": "process.env" },
      bundling: false,
      minifyIdentifiers: true,
      run: { stdout: "object other" },
    });
  }

  itMinified("minify/NumberOfDefineWithNonASCIISpace", {
    files: { "/entry.js": `console.log(Number(PORT), +PORT)` },
    define: { PORT: '"80\u00a0"' },
    run: { stdout: "80 80" },
  });

  itBundled("minify/InlinedObjectUnderOperatorMatchesDefine", {
    files: {
      "/entry.js": /* js */ `
        Object.assign(process.env, { WHEN: "run" });
        for (const f of [
          () => { const env = process.env; return env.WHEN ?? "REMOVE"; },
          () => { const env = process.env; const when = env.WHEN; return when || "REMOVE"; },
          a => { const env = process.env; if (env.WHEN !== "build") a = "REMOVE"; return a; },
          () => { const env = process.env; return env.WHEN; },
          a => { const env = process.env; if (a !== 1) a = env.WHEN; return a; },
        ]) console.log(f("build"));
      `,
    },
    define: { "process.env.WHEN": '"build"' },
    minifyRestructure: true,
    dce: true,
    run: { stdout: "build\nbuild\nbuild\nrun\nrun" },
  });

  itMinified("minify/PropertyOfInlinedModuleVariableIsRewritten", {
    files: {
      "/entry.js": /* js */ `
        import { meta } from "./meta.js";
        import cjs from "./lib.cjs";
        console.log([...meta, ...cjs].map(f => f()).join());
      `,
      "/meta.js": /* js */ `
        export const meta = [
          () => { const meta = import.meta; return meta.main === true; },
          () => { const meta = import.meta; return meta["file"] ?? 0; },
          () => { const meta = import.meta; const hot = meta.hot; return hot ? 0 : "cold"; },
        ];
      `,
      "/lib.cjs": /* js */ `
        module.exports = [
          () => { const m = module; return m.filename || 0; },
          () => { const m = module; return m.require("./dep.cjs") || 0; },
          () => { const r = require; return r.resolve("./dep.cjs").endsWith("dep.cjs") || 0; },
          () => { const r = require; return r.main === module; },
        ];
        globalThis.unused = () => { const r = require; return r.resolve("./missing") || 0; };
      `,
      "/dep.cjs": `module.exports = "dep"`,
    },
    outfile: "/out/entry.js",
    target: "bun",
    format: "cjs",
    run: { stdout: "false,meta.js,cold,lib.cjs,dep,true,false" },
  });

  itBundled("minify/InlinedModuleRequireThatIsBundledNeedsNoHelper", {
    files: {
      "/entry.js": `function f() { const m = module; return m.require("./dep.cjs") || 0; } console.log(f());`,
      "/dep.cjs": `module.exports = 1`,
    },
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("__require");
    },
    run: { stdout: "1" },
  });

  itMinified("minify/InlinedRequireUnderOperatorIsBundled", {
    files: {
      "/entry.js": /* js */ `
        for (const f of [
          () => { const load = require; return load("./x.cjs").a + 1; },
          () => { const load = require; const x = load("./x.cjs"); return x.a + 2; },
          () => { const load = require; return load("./x.cjs").a; },
          () => { let path = "./x.cjs"; const x = require(path); return x.a + 3; },
          a => { const load = require; if (load("./later.cjs")) {} else a = "falsy"; return a; },
        ]) console.log(f());
      `,
      "/x.cjs": `exports.a = "bundled";`,
    },
    runtimeFiles: { "/x.cjs": `exports.a = "run time";`, "/later.cjs": `module.exports = 0;` },
    target: "bun",
    run: { stdout: "bundled1\nbundled2\nrun time\nrun time3\nfalsy" },
  });

  for (const [name, alias, use] of [
    ["Require", "require", `alias("./x.cjs").WHEN`],
    ["Define", "process.env", "alias.WHEN"],
  ]) {
    const cases = {
      "const a = @; log(a + 0)": "0",
      "const a = @; a + 0 && log(1)": "1",
      "const a = @; const b = [a]; b[0] && log(1)": "1",
      "const a = @; a ? log(1) : log(0)": "1",
      "const a = @; if (!a) log(0); else log(1)": "1",
      "if (!@) log(0); else log(1)": "1",
      "if (!@) return log(0); else return log(1)": "1",
      "if (!@) {} else log(1)": "1",
      "switch (@ + 0) { case -1: log(1) }": "1",
      "if (@) {} else log(0)": "0",
      "const a = @; switch (a) { case 0: log(0) }": "0",
      "const a = @; if (a) { if (log) log(1) } log(0)": "0",
      "const a = @; if (a) {} else return log(0)": "0",
      "if (@ ? true : false) { if (log) log(1) }": "1",
      "if (@ ? true : false) {} else log(0); log(1)": "1",
      "if (@ ? true : false) log(1)": "1",
      "if (@) { if (log) return log(1) } log(0)": "0",
    };
    itMinified(`minify/Inlined${name}FollowsOperatorsOfTheSource`, {
      files: {
        "/entry.js": /* js */ `
          Object.assign(process.env, { WHEN: "0" });
          ${Object.keys(cases)
            .map(
              body => `(log => { const alias = ${alias}; ${body.replace("@", `${use}.indexOf("0")`)} })(console.log);`,
            )
            .join("\n")}
        `,
        "/x.cjs": `exports.WHEN = "1";`,
      },
      runtimeFiles: { "/x.cjs": `exports.WHEN = "0";` },
      define: { "process.env.WHEN": '"1"' },
      target: "bun",
      run: { stdout: Object.values(cases).join("\n") },
    });
  }

  itMinified("minify/InlinedValueThatPicksACallIsBundled", {
    files: {
      "/entry.js": /* js */ `
        for (const f of [
          log => { const load = require, a = load("./x.cjs").a; a ? log("bundled") : log("run time"); },
          log => { const load = require, a = load("./x.cjs").a; if (!a) log("run time"); else log("bundled"); },
          async log => { let path = "./x.cjs"; const a = (await import(path)).a; a ? log("bundled") : log("run time"); },
        ]) await f(console.log);
      `,
      "/x.cjs": `exports.a = true;`,
    },
    runtimeFiles: { "/x.cjs": `exports.a = false;` },
    target: "bun",
    run: { stdout: "bundled\nbundled\nbundled" },
  });

  itMinified("minify/InlinedPathBehindNullCheck", {
    files: {
      "/entry.js": /* js */ `
        for (const f of [
          a => { let path = "./x.js"; return a == null ? 0 : import(path); },
          a => { let path = "./x.js"; return a === null || a === undefined ? 0 : import(path); },
        ]) console.log((await f(1)).default);
      `,
      "/x.js": `export default "bundled";`,
    },
    runtimeFiles: { "/x.js": `export default "run time";` },
    target: "bun",
    run: { stdout: "run time\nbundled" },
  });

  itBundled("minify/LocalJSXFactoryKeepsOrderAndThis", {
    files: {
      "/entry.jsx": /* jsx */ `
        /** @jsxRuntime classic */ /** @jsx L.h */
        let state = "loading";
        function load() { state = "ready"; return { h: tag => tag }; }
        function order() { const L = load(); const element = <a />; return [state, element]; }
        async function imported() { const L = await import("./lib.js"); return <b />; }
        console.log(...order(), await imported());
      `,
      "/lib.js": `export const prefix = "x-"; export function h(tag) { return this.prefix + tag; }`,
    },
    minifySyntax: true,
    run: ["/entry.jsx", "/out.js"].map(file => ({ file, stdout: "ready a x-b" })),
  });

  itMinified("minify/SingleUseInliningKeepsMeaning", {
    files: {
      "/entry.js": /* js */ `
        const log = [];
        const effect = value => (log.push(value), value);
        globalThis.v = "global";
        function indirectEval(v) { let prefix = effect(""); return prefix + (0, eval)("v"); }
        function typeofUnbound() { let x = unbound; return typeof x; }
        function branch() { let y = effect("always"); let x = false; return x && y || 0; }
        function importOptions(a) { let x = a; return [import("node:os", void (a = "after")), x]; }
        async function hiddenImport(m) { let path = "./missing.js"; m = await import(path); return m; }
        log.push(indirectEval("local"), branch(), importOptions("before")[1]);
        try { typeofUnbound(); } catch (e) { log.push(e.name); }
        hiddenImport().catch(() => console.log(log.join()));
      `,
    },
    run: { stdout: ",always,global,0,before,ReferenceError" },
  });

  itBundled("minify/RequireEsmWithoutInitAfterKeyword", {
    ...requireEsmAfterKeyword,
    minifyWhitespace: true,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).not.toContain("init_esm");
      // What comes before each inlined require(), in source order.
      const before = [...code.matchAll(/(\w+ ?)__toCommonJS\(exports_esm\)/g)].map(match => match[1]);
      expect(before).toEqual([
        "return ",
        "typeof ",
        "throw ",
        "void ",
        "yield ",
        "await ",
        "case ",
        "in ",
        "instanceof ",
        "else ",
        "do ",
        "of ",
        "in ",
        "extends ",
      ]);
    },
  });
  // `bun build --minify`: `__toCommonJS` gets a one-letter name, so the glued form is `returns(...)`.
  itBundled("minify/RequireEsmWithoutInitAfterKeywordAllMinify", {
    ...requireEsmAfterKeyword,
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    backend: "cli",
  });

  itMinified("minify/UnusedRequireEsmWithoutInit", {
    files: {
      "/entry.js": /* js */ `
        function afterIf(a) { if (a) console.log("if"); require("./esm.js"); }
        function beforeFor(a) { require("./esm.js"); for (a = 0; a < 1; a++) console.log("for"); }
        function beforeCall() { require("./esm.js"); console.log("call"); }
        afterIf(1), beforeFor(), beforeCall();
      `,
      "/esm.js": `export function get() {}`,
    },
    run: { stdout: "if\nfor\ncall" },
  });

  // https://github.com/oven-sh/bun/issues/30669
  itBundled("minify/RequireBunAfterKeyword", {
    files: {
      "/entry.js": /* js */ `
        function afterReturn() { return require("bun"); }
        function afterTypeof() { return typeof require("bun"); }
        function afterIn() { return "version" in require("bun"); }
        function importAfterReturn() { return import("bun"); }
        async function importAfterAwait() { return await import("bun"); }
        console.log("return", afterReturn() === Bun);
        console.log("typeof", afterTypeof());
        console.log("in", afterIn());
        console.log("return import()", (await importAfterReturn()).version === Bun.version);
        console.log("await import()", (await importAfterAwait()).version === Bun.version);
      `,
    },
    target: "bun",
    minifyWhitespace: true,
    onAfterBundle(api) {
      const before = [...api.readFile("/out.js").matchAll(/(\w+ ?)globalThis\.Bun/g)].map(match => match[1]);
      expect(before).toEqual(["return ", "typeof ", "in "]);
    },
    run: {
      stdout: `
        return true
        typeof object
        in true
        return import() true
        await import() true
      `,
    },
  });
});

// The runtime transpiler (`bun run`/`bun test`) implicitly enables
// minify-syntax for bun targets but never bundles. A block-bodied arrow must
// keep its block body there so `Function.prototype.toString()` is unchanged —
// libraries like Elysia parse handler source via `.toString()`.
// https://github.com/oven-sh/bun/issues/31722
test("runtime transpiler does not collapse single-return arrow bodies", async () => {
  using dir = tempDir("arrow-runtime-tostring", {
    "index.js": /* js */ `
      const withArgs = (a, b, c) => { return a + b * c; };
      const noArgs = () => { return 42; };
      console.log(JSON.stringify([withArgs.toString(), noArgs.toString()]));
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const [withArgs, noArgs] = JSON.parse(stdout) as [string, string];
  // The block body (and its `return`) must survive the runtime transpile.
  expect(withArgs).toContain("return a + b * c");
  expect(withArgs).toContain("{");
  expect(noArgs).toContain("return 42");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

describe.concurrent("generated code", () => {
  const repeat = (count: number, text: string) => Buffer.alloc(count * text.length, text).toString();
  async function timeOfBuild(code: string, ...flags: string[]) {
    using dir = tempDir("generated-code", { "entry.ts": code });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--minify", ...flags, "entry.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
    });
    expect(await proc.exited).toBe(0);
    // Windows counts in ticks of 15.6 ms.
    return Number(proc.resourceUsage()!.cpuTime.total) + 15_600;
  }

  async function maxRSSOfBuild(code: string) {
    using dir = tempDir("generated-code", { "entry.ts": code });
    const { stderr, exitCode, maxRSS } = await runCommandMaxRSS({
      cmd: [bunExe(), "build", "--minify", "entry.ts", "--outfile=out.js"],
      cwd: String(dir),
      env: withoutAsanQuarantine(bunEnv),
    });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return maxRSS;
  }

  test("an unused object is not copied for each comma around it", async () => {
    const object = `{ ...a, ${repeat(40_000, "b: c,")} }`;
    const nested = (depth: number) => repeat(depth, "a && (") + object + repeat(depth, ", f())");
    const [few, many] = await Promise.all([maxRSSOfBuild(nested(1)), maxRSSOfBuild(nested(100))]);
    // The copies would take 560 MB.
    expect(many - few).toBeLessThan(isASAN ? 300e6 : 150e6);
  });

  test("a comma is not copied for each negation around it", async () => {
    const nested = (op: string) => repeat(200, `x = ${repeat(300, op + "(a,")}b${repeat(300, ")")};`);
    const [not, minus] = await Promise.all([maxRSSOfBuild(nested("!")), maxRSSOfBuild(nested("-"))]);
    // The copies would take 420 MB.
    expect(not - minus).toBeLessThan(isASAN ? 250e6 : 150e6);
  });

  test("a nested condition is not searched for a constant at each level", async () => {
    const code = repeat(5, `if (${repeat(300, "a && !(")}b${repeat(300, ")")}) f();`);
    const [plain, restructured] = await Promise.all([timeOfBuild(code), timeOfBuild(code, "--minify-restructure")]);
    expect(restructured / plain).toBeLessThan(8);
  });

  test("many calls that can end a script take linear time", async () => {
    const calls = repeat(isDebug ? 10_000 : 100_000, "{ f() }");
    const [last, other] = await Promise.all([calls, calls + "f()"].map(it => timeOfBuild(it, "--minify-restructure")));
    expect(last / other).toBeLessThan(3);
  });
});

test("adding imported strings does not copy the sum for each of them", async () => {
  async function maxRSS(count: number) {
    using dir = tempDir("late-string-addition", {
      "lib.ts": `export enum E { a = "${Buffer.alloc(500, "x")}" }`,
      "entry.ts": `import { E } from "./lib"; f(${Array(count).fill("E.a").join(" + ")})`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--minify", "--minify-restructure", "entry.ts"],
      env: bunEnv,
      cwd: String(dir),
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.replace(/x+/, text => String(text.length))).toBe(`f("${count * 500}");\n`);
    expect(exitCode).toBe(0);
    return proc.resourceUsage()!.maxRSS;
  }
  const [few, many] = await Promise.all([maxRSS(2), maxRSS(3000)]);
  // The copies would take 2.2 GB.
  expect(many - few).toBeLessThan(500e6);
});

// `Bun.Transpiler` prints through the same path as `bun build --no-bundle`.
// The exports keep their names and take every one-character name the minifier
// can produce, so the import and the parameter each need a longer name.
// `label(item)` printed as `function label(t) { return t(t.name) }`.
test.each(["transformSync", "transform"] as const)(
  "minify.identifiers: %s gives no import or parameter the name of an export",
  async method => {
    const exportNames = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$"];
    const output = await new Bun.Transpiler({ loader: "js", minify: { identifiers: true } } as any)[method](
      [
        `import { imported } from "./imported.js";`,
        ...exportNames.map(name => `export const ${name} = "${name}";`),
        `export function label(item) { return t(item.name) + " #" + item.id + imported; }`,
      ].join("\n"),
    );
    const [, importAlias] = output.match(/import \{ imported as ([\w$]+) \}/)!;
    const [, parameter] = output.match(/function label\(([\w$]+)\)/)!;
    expect({
      importAlias: exportNames.includes(importAlias) ? `${importAlias} is an export` : "ok",
      parameter: exportNames.includes(parameter) ? `${parameter} is an export` : "ok",
      body: output.includes(`return t(${parameter}.name) + " #" + ${parameter}.id + ${importAlias};`),
    }).toEqual({ importAlias: "ok", parameter: "ok", body: true });
  },
);

// The second `var t` replaces the symbol of the export, which then links to
// it, so the export is pinned only if the pin follows that link.
test.each(["transformSync", "transform"] as const)(
  "minify.identifiers: %s keeps the name of an export that is declared again",
  async method => {
    const output = await new Bun.Transpiler({ loader: "js", minify: { identifiers: true } } as any)[method](
      "export var t = 1;\nvar t = 2;\nexport function read() { return t; }\n",
    );
    expect(output).toBe("export var t = 1;\nvar t = 2;\nexport function read() {\n  return t;\n}\n");
  },
);

describe.each(["bun", "node", "browser"] as const)("minify.whitespace, target %s", target => {
  test.concurrent.each(["é", "café", "中文", "a\u{1d49c}", "a\u200d"])(
    "keeps the space between the name %j and a keyword",
    async name => {
      using dir = tempDir("minify-name-keyword", {
        "entry.js": `
          import lib from "./lib.cjs";
          const o = { ${name}: "k" }, d = { ${name}: new Date(0) }, out = [];
          class A { #${name}; static has(x) { return #${name} in x } }
          out.push(o.${name} in { k: 1 }, d.${name} instanceof Date, A.has(new A()), lib.has);
          for (o.${name} in { a: 1 }) out.push(o.${name});
          for (o.${name} of [2]) out.push(o.${name});
          for (const ${name} of [3]) out.push(${name});
          console.log(JSON.stringify(out));
        `,
        "lib.cjs": `exports.${name} = "k"; exports.has = exports.${name} in { k: 1 }; module.exports = module.exports;`,
      });
      for (const minify of [false, { whitespace: true }, true]) {
        const { outputs } = await Bun.build({ entrypoints: [`${dir}/entry.js`], target, minify });
        await Bun.write(`${dir}/out.mjs`, outputs[0]);
        await using proc = Bun.spawn({ cmd: [bunExe(), "out.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ minify, stdout, stderr, exitCode }).toEqual({
          minify,
          stdout: '[true,true,true,true,"a",2,3]\n',
          stderr: "",
          exitCode: 0,
        });
      }
    },
  );
});
