import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  hideFromStackTrace,
  integersThatNeedRounding,
  isASAN,
  isDebug,
  tempDir,
} from "harness";
import { SourceMap } from "node:module";
import { join } from "path";

describe("Bun.Transpiler", () => {
  const transpiler = new Bun.Transpiler({
    loader: "tsx",
    define: {
      "process.env.NODE_ENV": JSON.stringify("development"),
      user_undefined: "undefined",
      user_nested: "location.origin",
      "hello.earth": "hello.mars",
      "Math.log": "console.error",
    },
    macro: {
      react: {
        bacon: `${import.meta.dir}/macro-check.js`,
      },
    },
    platform: "browser",
  });
  const transpilerMinifySyntax = new Bun.Transpiler({
    loader: "tsx",
    define: {
      "process.env.NODE_ENV": JSON.stringify("development"),
      user_undefined: "undefined",
      user_nested: "location.origin",
      "hello.earth": "hello.mars",
      "Math.log": "console.error",
    },
    macro: {
      react: {
        bacon: `${import.meta.dir}/macro-check.js`,
      },
    },
    minify: { syntax: true },
    platform: "browser",
  });

  const ts = {
    parsed: (code, trim = true, autoExport = false, minify = false) => {
      if (autoExport) {
        code = "export default (" + code + ")";
      }

      var out = (minify ? transpilerMinifySyntax : transpiler).transformSync(code, "ts");
      if (autoExport && out.startsWith("export default ")) {
        out = out.substring("export default ".length);
      }

      if (trim) {
        out = out.trim();

        if (out.endsWith(";")) {
          out = out.substring(0, out.length - 1);
        }

        return out.trim();
      }

      return out;
    },

    parsedMin: (code, trim = true, autoExport = false) => {
      return ts.parsed(code, trim, autoExport, true);
    },

    expectPrinted: (code, out) => {
      expect(ts.parsed(code, true, true)).toBe(out);
    },

    expectPrinted_: (code, out) => {
      expect(ts.parsed(code, !out.endsWith(";\n"), false)).toBe(out);
    },

    transpiledOutput: code => {
      return ts.parsed(code, false, false);
    },

    expectPrintedMin_: (code, out) => {
      expect(ts.parsedMin(code, !out.endsWith(";\n"), false)).toBe(out);
    },

    expectParseError: (code, message) => {
      try {
        ts.parsed(code, false, false);
      } catch (er) {
        var err = er;
        if (er instanceof AggregateError) {
          err = er.errors[0];
        }
        expect(err.message).toBe(message);

        return;
      }

      throw new Error("Expected parse error for code\n\t" + code);
    },
  };
  hideFromStackTrace(ts.expectPrinted_);
  hideFromStackTrace(ts.expectPrinted);
  hideFromStackTrace(ts.expectParseError);

  it("handles errors when parsing macros", () => {
    expect(() => {
      new Bun.Transpiler({ macro: "hi" });
    }).toThrow("Unexpected hi");
  });

  it("normalizes \\r\\n", () => {
    ts.expectPrinted_("console.log(`\r\n\r\n\r\n`)", "console.log(`\n\n\n`);\n");
  });

  it.each(["js", "ts"])("a line break after a postfix operator ends the statement (%s)", loader => {
    const print = code => new Bun.Transpiler({ loader }).transformSync(code).trim();
    expect(print("a++\n(b)()")).toBe("a++;\nb();");
    expect(print("a--\n[b, c] = [c, b]")).toBe("a--;\n[b, c] = [c, b];");
    expect(print("x = y + a++\n[b].c()")).toBe("x = y + a++;\n[b].c();");
    expect(print("a++\n`${b}`.c()")).toBe("a++;\n`${b}`.c();");
    expect(print("x = a++\n+ b")).toBe("x = a++ + b;");
    expect(print("x = (a++)\n[b]")).toBe("x = (a++)[b];");
  });

  it("doesn't hang indefinitely #2746", () => {
    // this test passes by not hanging
    expect(() => {
      console.log("1");
      const y = transpiler.transformSync(`
        class Test {
          test() {
          
        }
      `);
      console.error(y);
    }).toThrow();
  });

  describe("property access inlining", () => {
    it("bails out with spread", () => {
      ts.expectPrintedMin_("const a = [...b][0];", "const a = [...b][0]");
      ts.expectPrintedMin_("const a = {...b}[0];", "const a = { ...b }[0]");
    });
    it("bails out with multiple items", () => {
      ts.expectPrintedMin_("const a = [b, c][0];", "const a = [b, c][0]");
    });
    it("works", () => {
      ts.expectPrintedMin_('const a = ["hey"][0];', 'const a = "hey"');
    });
    it("works nested", () => {
      ts.expectPrintedMin_('const a = ["hey"][0][0];', 'const a = "h"');
    });
    it("bails out when the array item is an optional chain", () => {
      // Folding `[a?.b][0]` to `a?.b` is unsafe when the result lands as the
      // target of a surrounding optional-chain continuation: the two chains
      // would be spliced into one. `[[a?.b]][0]?.[0].c` must not become
      // `a?.b.c`, which short-circuits to `undefined` for `a == null` instead
      // of throwing on the trailing `.c`.
      ts.expectPrintedMin_("x = [[a?.b]][0]?.[0].c", "x = [a?.b]?.[0].c");
      ts.expectPrintedMin_("x = [[a?.b]][0]?.[0]()", "x = [a?.b]?.[0]()");
      ts.expectPrintedMin_("x = [[a?.b]][0]?.[0][c]", "x = [a?.b]?.[0][c]");
      ts.expectPrintedMin_("x = ({ f: [a?.b] }).f?.[0].c", "x = [a?.b]?.[0].c");
      ts.expectPrintedMin_("x = [[a?.[b]]][0]?.[0].c", "x = [a?.[b]]?.[0].c");
      ts.expectPrintedMin_("x = [[a?.()]][0]?.[0].c", "x = [a?.()]?.[0].c");
      // Continuation (not Start) on the inlined item's outermost node:
      ts.expectPrintedMin_("x = [[a?.b.c]][0]?.[0].d", "x = [a?.b.c]?.[0].d");
      ts.expectPrintedMin_("x = [[a?.b[c]]][0]?.[0].d", "x = [a?.b[c]]?.[0].d");
      ts.expectPrintedMin_("x = [[a?.b()]][0]?.[0].d", "x = [a?.b()]?.[0].d");
      // Multi-item path (expr_can_be_removed_if_unused): a @__PURE__ optional
      // call is removable, so the second fold arm sees it.
      ts.expectPrintedMin_("x = [[0, /* @__PURE__ */ a?.()]][0]?.[1].c", "x = [0, a?.()]?.[1].c");
      ts.expectPrintedMin_("x = [0, /* @__PURE__ */ a?.()][1]", "x = [0, a?.()][1]");

      // The outer `?.` on an array literal is dropped at parse time, so these
      // reach the fold with `optional_chain == None` on the index and the
      // printer adds the `(a?.b)` wrapper itself. Keep bailing on the fold so
      // the wrapper isn't load-bearing.
      ts.expectPrintedMin_("x = [a?.b][0]", "x = [a?.b][0]");
      ts.expectPrintedMin_("x = [a?.b]?.[0]", "x = [a?.b][0]");
      ts.expectPrintedMin_("x = [a?.b][0].c", "x = [a?.b][0].c");
      ts.expectPrintedMin_("x = [a?.b]?.[0].c", "x = [a?.b][0].c");
      ts.expectPrintedMin_("x = [a?.b][0]()", "x = [a?.b][0]()");

      // Same bailout protects LHS / delete / new / tagged-template positions
      // from becoming `a?.b = v` / `delete a?.b` / `new a?.b()`.
      ts.expectPrintedMin_("[a?.b][0] = v", "[a?.b][0] = v");
      ts.expectPrintedMin_("delete [a?.b][0]", "delete [a?.b][0]");
      ts.expectPrintedMin_("x = new [a?.b][0]()", "x = new [a?.b][0]");
      ts.expectPrintedMin_("[a?.b][0]`x`", "[a?.b][0]`x`");

      // Same predicate on the sibling `{f: x}.f -> x` fold: `new a?.b` /
      // `a?.b`x`` are syntax errors, so bail there too.
      ts.expectPrintedMin_("x = new ({f: a?.b}).f()", "x = new { f: a?.b }.f");
      ts.expectPrintedMin_("x = new ({f: a?.[b]}).f()", "x = new { f: a?.[b] }.f");
      ts.expectPrintedMin_("x = new ({f: a?.b.c}).f()", "x = new { f: a?.b.c }.f");
      ts.expectPrintedMin_("({f: a?.b}).f`x`", "({ f: a?.b }).f`x`");
      ts.expectPrintedMin_("x = ({f: a?.b}).f", "x = { f: a?.b }.f");

      // Non-chain items are still inlined.
      ts.expectPrintedMin_("x = [[y]][0]?.[0].c", "x = y.c");
      ts.expectPrintedMin_("x = [a.b][0].c", "x = a.b.c");
      ts.expectPrintedMin_("x = [(a?.b)][0]", "x = [a?.b][0]");
      ts.expectPrintedMin_("x = ({f: y}).f", "x = y");
      ts.expectPrintedMin_("x = new ({f: C}).f()", "x = new C");
    });
    it("bails out when the index is called, deleted or assigned", () => {
      // The literal is `this`.
      ts.expectPrintedMin_("x = [obj.m][0]()", "x = [obj.m][0]()");
      ts.expectPrintedMin_("x = [obj[m]][0]()", "x = [obj[m]][0]()");
      ts.expectPrintedMin_("x = [obj.m][0]", "x = obj.m");
      ts.expectPrintedMin_("x = [y][0]()", "x = [y][0]()");
      ts.expectPrintedMin_("x = [y][0]``", "x = [y][0]``");
      ts.expectPrintedMin_("x = ({ f: y }).f()", "x = { f: y }.f()");
      ts.expectPrintedMin_("x = ({ f: y }).f``", "x = { f: y }.f``");
      ts.expectPrintedMin_("delete [obj.p][0]", "delete [obj.p][0]");

      // `[x][0] = v` writes into the temporary, not `x`. Same for `"s"[n]`.
      ts.expectPrintedMin_("[obj.p][0] = 5", "[obj.p][0] = 5");
      ts.expectPrintedMin_("[obj.p][0] += 5", "[obj.p][0] += 5");
      ts.expectPrintedMin_("[obj.p][0]++", "[obj.p][0]++");
      ts.expectPrintedMin_("[x][0] = 1", "[x][0] = 1");
      ts.expectPrintedMin_("[,][0] = 1", "[,][0] = 1");
      ts.expectPrintedMin_('"foo"[2] = 1', '"foo"[2] = 1');
      ts.expectPrintedMin_('["a", "b"][1] = 1', '["a", "b"][1] = 1');
      ts.expectPrintedMin_("({ a: [obj.p][0] } = {})", "({ a: [obj.p][0] } = {})");
    });
    it("preserves runtime semantics when inlining from a literal index", async () => {
      const src = `
        var a = null;
        function check(label, fn, expected) {
          var got;
          try { got = "=> " + fn(); } catch (e) { got = e.constructor.name; }
          console.log(label + ": " + (got === expected ? "ok" : got + " (want " + expected + ")"));
        }
        check("chain .c",   () => [[a?.b]][0]?.[0].c, "TypeError");
        check("chain ()",   () => [[a?.b]][0]?.[0](), "TypeError");
        check("chain [0]",  () => [[a?.b]][0]?.[0][0], "TypeError");
        check("chain obj",  () => ({ f: [a?.b] }).f?.[0].c, "TypeError");
        check("chain flat", () => [a?.b][0].c, "TypeError");
        check("chain ?.[", () => [a?.b]?.[0].c, "TypeError");
        check("chain cont", () => [[a?.b.c]][0]?.[0].d, "TypeError");
        check("chain pure", () => [[0, /* @__PURE__ */ a?.()]][0]?.[1].c, "TypeError");
        var obj = { n: "obj", m() { return this === obj; } };
        check("this",       () => [obj.m][0](), "=> false");
        var o2 = { p: 1 };
        check("assign",     () => ([o2.p][0] = 5, o2.p), "=> 1");
        var ab = { b: class {} };
        check("new obj",    () => new ({ f: ab?.b }).f() instanceof ab.b, "=> true");
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", src],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout.trim().split("\n")).toEqual([
        "chain .c: ok",
        "chain (): ok",
        "chain [0]: ok",
        "chain obj: ok",
        "chain flat: ok",
        "chain ?.[: ok",
        "chain cont: ok",
        "chain pure: ok",
        "this: ok",
        "assign: ok",
        "new obj: ok",
      ]);
      expect(exitCode).toBe(0);
    });
    it("bails out on optional-chain index into enum", () => {
      const pre = "enum Foo { A }\nenum Bar { 'a-b' = 1 }\n";
      const lastLine = out => out.trimEnd().split("\n").at(-1);
      expect(lastLine(ts.parsed(pre + 'export let y = Foo["A"];', false))).toBe("export let y = 0 /* A */;");
      expect(lastLine(ts.parsed(pre + 'export let y = Foo?.["A"];', false))).toBe('export let y = Foo?.["A"];');
      expect(lastLine(ts.parsed(pre + 'export let y = Foo?.["A"]();', false))).toBe('export let y = Foo?.["A"]();');
      expect(lastLine(ts.parsed(pre + 'export let y = Bar?.["a-b"];', false))).toBe('export let y = Bar?.["a-b"];');
      expect(lastLine(ts.parsedMin(pre + 'export let y = Foo?.["A"];', false))).toBe("export let y = Foo?.A;");
      expect(lastLine(ts.parsedMin(pre + 'export let y = Bar?.["a-b"];', false))).toBe('export let y = Bar?.["a-b"];');
    });

    // `B = "a" + "b"` is folded into a rope, and every inlined `A.B` pointed at
    // that rope. Folding a template literal around it used to append the
    // template's text onto the rope itself, so the member's declaration and all
    // of its other uses changed too.
    describe("template literal around an inlined string enum member", () => {
      const pre = 'enum A { B = "a" + "b", C = B + "c" }\n';
      const decl = 'var A;\n((A) => {\n  A.B = "ab";\n  A.C = "abc";\n})(A ||= {});\n';

      it("member as the first part of the literal", () => {
        expect(ts.parsedMin(pre + "console.log(`${A.B}-x`, A.B);", false)).toBe(
          decl + 'console.log("ab-x", "ab" /* B */);\n',
        );
      });
      it("member after a part that cannot be folded", () => {
        expect(ts.parsedMin(pre + "console.log(`${y}${A.B}-x`, A.B);", false)).toBe(
          decl + 'console.log(`${y}ab-x`, "ab" /* B */);\n',
        );
      });
      it("member derived from another rope member", () => {
        expect(ts.parsedMin(pre + "console.log(`${A.C}-x`, A.C);", false)).toBe(
          decl + 'console.log("abc-x", "abc" /* C */);\n',
        );
      });
      it("template inside the enum body, which folds even without minification", () => {
        expect(ts.parsed('enum A { B = "a" + "b", C = `${B}-c`, D = `${B}` }\nconsole.log(A.B);', false)).toBe(
          'var A;\n((A) => {\n  A["B"] = "ab";\n  A["C"] = "ab-c";\n  A["D"] = "ab";\n})(A ||= {});\nconsole.log("ab" /* B */);\n',
        );
      });
      it("at runtime, including the same member in several templates", async () => {
        // Not concurrent: before the fix the second template crashed the
        // transpiler and the fourth one made it loop forever, and the test
        // runner only kills a dangling child of a non-concurrent test.
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `enum Routes {
              Base = "/api" + "/v1",
              Users = Base + "/users",
              Health = "/health",
            }
            function tail(prefix: string) {
              return \`\${prefix}\${Routes.Base}/y\`;
            }
            console.log(
              [
                \`\${Routes.Base}/posts\`,
                tail("q"),
                \`\${Routes.Users}!\`,
                \`\${Routes.Base}\${Routes.Base}\`,
                Routes.Base,
                Routes.Users,
                Routes.Health,
                JSON.stringify(Routes),
              ].join("\\n"),
            );`,
          ],
          env: bunEnv,
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({
          stdout: [
            "/api/v1/posts",
            "q/api/v1/y",
            "/api/v1/users!",
            "/api/v1/api/v1",
            "/api/v1",
            "/api/v1/users",
            "/health",
            '{"Base":"/api/v1","Users":"/api/v1/users","Health":"/health"}',
            "",
          ].join("\n"),
          stderr: "",
          exitCode: 0,
        });
      });
    });
  });

  describe("TypeScript", () => {
    it("import Foo = Baz.Bar", () => {
      ts.expectPrinted_("import Foo = Baz.Bar;\nexport default Foo;", "const Foo = Baz.Bar;\nexport default Foo");
    });

    it("ternary should parse correctly when parsing typescript fails", () => {
      ts.expectPrinted_(
        "var c = Math.random() ? ({ ...{} }) : ({ ...{} })",
        "var c = Math.random() ? { ...{} } : { ...{} }",
      );
    });

    it('reports Expected ":" for a conditional expression missing its colon', () => {
      const err = ts.expectParseError;
      err("let x = a ? b;", 'Expected ":" but found ";"');
      err("(a ? b)", 'Expected ":" but found ")"');
      err("x = a ? b c", 'Expected ":" but found "c"');
    });

    it("arrow function return type between the ? and : of a conditional", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // "(b) : c => d" is only an arrow function with a return type when another
      // ":" follows its body. Otherwise the ":" pairs with the "?".
      exp("x = a ? (b) : c => d", "x = a ? b : (c) => d;\n");
      exp("x = a ? (b) : c => d : e", "x = a ? (b) => d : e;\n");
      exp("x = a ? (b) : (c) => d", "x = a ? b : (c) => d;\n");
      exp("x = a ? (b = 1) : c => c + 1", "x = a ? b = 1 : (c) => c + 1;\n");
      exp("const r = a ? (x = 1) : y => y + 1", "const r = a ? x = 1 : (y) => y + 1;\n");
      exp("x = a ? (b) : c => { return d }", "x = a ? b : (c) => {\n  return d;\n};\n");
      exp("x = a ? (b) : c => { return d } : e", "x = a ? (b) => {\n  return d;\n} : e;\n");
      exp("x = a ? (b) : c => d ? e : f", "x = a ? b : (c) => d ? e : f;\n");
      exp("x = a ? (b) : c => d ? e : f : g", "x = a ? (b) => d ? e : f : g;\n");
      exp("x = a ? (b) : c => e : f ? (g) : h => i", "x = a ? (b) => e : f ? g : (h) => i;\n");
      exp("x = a ? (b) : c => e : f ? (g) : h => i : j", "x = a ? (b) => e : f ? (g) => i : j;\n");
      exp("x = [a ? (b) : c => d, e]", "x = [a ? b : (c) => d, e];\n");
      exp("x = f(a ? (b) : c => d, e)", "x = f(a ? b : (c) => d, e);\n");
      exp("x = a ? (b, c) : d => e : f", "x = a ? (b, c) => e : f;\n");
      exp("x = a ? ([b], {c}) : d => e : f", "x = a ? ([b], { c }) => e : f;\n");
      exp("x = a ? (...b) : d => e : f", "x = a ? (...b) => e : f;\n");
      exp("x = a ? (b?: number) : d => e : f", "x = a ? (b) => e : f;\n");
      exp("x = a ? (b) : c<d> => e : f", "x = a ? (b) => e : f;\n");
      exp("x = a ? (b) : c is d => e : f", "x = a ? (b) => e : f;\n");
      exp("a ? (1 + 2) : (3 + 4)", "a ? 1 + 2 : 3 + 4;\n");

      // The same rule for "async (...)": a call to "async" or an async arrow
      exp("x = a ? async (b) : c => d", "x = a ? async(b) : (c) => d;\n");
      exp("x = a ? async (b) : c => d : e", "x = a ? async (b) => d : e;\n");
      exp("x = a ? async (b) : c => await d : e", "x = a ? async (b) => await d : e;\n");
      exp("x = a ? async (b) : c => d ? e : f", "x = a ? async(b) : (c) => d ? e : f;\n");
      exp("x = a ? async(...b) : c", "x = a ? async(...b) : c;\n");
      exp("x = a ? async(b, ...c, ...d) : e", "x = a ? async(b, ...c, ...d) : e;\n");
      exp("x = a ? 1 + async(b) : c", "x = a ? 1 + async(b) : c;\n");
      exp("x = a ? !async(...b) : c", "x = a ? !async(...b) : c;\n");
      exp("x = a ? async (...b): c => d : e", "x = a ? async (...b) => d : e;\n");

      // https://github.com/evanw/esbuild/issues/4241
      exp("x = a ? (b = c) : d", "x = a ? b = c : d;\n");
      exp("x = a ? (b = c) : d => e", "x = a ? b = c : (d) => e;\n");
      exp("x = a ? (b = c) : T => d : (e = f)", "x = a ? (b = c) => d : e = f;\n");
      exp("x = a ? (b = c) : T => d : (e = f) : T => g", "x = a ? (b = c) => d : (e = f) => g;\n");
      exp("x = a ? b ? c : (d = e) : f => g", "x = a ? b ? c : d = e : (f) => g;\n");
      exp("x = a ? b ? (c = d) => e : (f = g) : h => i", "x = a ? b ? (c = d) => e : f = g : (h) => i;\n");
      exp("x = a ? b ? (c = d) : T => e : (f = g) : h => i", "x = a ? b ? (c = d) => e : f = g : (h) => i;\n");
      exp(
        "x = a ? b ? (c = d) : T => e : (f = g) : (h = i) : T => j",
        "x = a ? b ? (c = d) => e : f = g : (h = i) => j;\n",
      );
      exp("x = a ? (b) : T => c : d", "x = a ? (b) => c : d;\n");
      exp("x = a ? b - (c) : d => e", "x = a ? b - c : (d) => e;\n");
      exp("x = a ? b = (c) : T => d : e", "x = a ? b = (c) => d : e;\n");
      err("x = a ? (b = c) : T => d : (e = f) : g", 'Expected ";" but found ":"');
      err("x = a ? b ? (c = d) : T => e : (f = g)", 'Expected ":" but found end of file');
      err("x = a ? - (b) : c => d : e", 'Expected ";" but found ":"');
      err("x = a ? b - (c) : d => e : f", 'Expected ";" but found ":"');
      err("x = a ? (b) : (c) => d : e", 'Expected ";" but found ":"');

      // Newlines are important (they trigger backtracking)
      exp("x = (\n  a ? (b = c) : { d: e }\n)", "x = a ? b = c : { d: e };\n");

      // The attempt to parse the arrow body must see the same parser state as
      // the real parse: private names and the "in" operator.
      exp(
        "x = class { #y; y = a ? (b : T) : T => this.#y : c }",
        "x = class {\n  #y;\n  y = a ? (b) => this.#y : c;\n};\n",
      );
      exp("for (x = a ? () : T => b in c : d; ; ) ;", "for (x = a ? () => b in c : d;; )\n  ;\n");

      // A discarded attempt must leave no scopes, symbols, import records or
      // enum bookkeeping behind.
      exp(
        "x = a ? (b) : c => { function f(q = () => { let z = 1; return z }) { class K { #p; m() { return this.#p } } return new K } return f() }",
        "x = a ? b : (c) => {\n  function f(q = () => {\n    let z = 1;\n    return z;\n  }) {\n\n    class K {\n      #p;\n      m() {\n        return this.#p;\n      }\n    }\n    return new K;\n  }\n  return f();\n};\n",
      );
      exp(
        "x = a ? (b) : c => { import('d'); return import.meta.url }",
        'x = a ? b : (c) => {\n  import("d");\n  return import.meta.url;\n};\n',
      );
      exp(
        "x = a ? (b) : c => { import('d'); return import.meta.url } : e",
        'x = a ? (b) => {\n  import("d");\n  return import.meta.url;\n} : e;\n',
      );
      const enumBody = "enum E { A = 1, B = A * 2 } return E.B";
      const enumOut =
        '  let E;\n  ((E) => {\n    E[E["A"] = 1] = "A";\n    E[E["B"] = 2] = "B";\n  })(E ||= {});\n  return 2 /* B */;\n';
      exp(`x = a ? (b) : c => { ${enumBody} }`, `x = a ? b : (c) => {\n${enumOut}};\n`);
      exp(`x = a ? (b) : c => { ${enumBody} } : e`, `x = a ? (b) => {\n${enumOut}} : e;\n`);
      exp(
        "x = a ? (b) : c => { return a ? (b) : c => d : e } : f",
        "x = a ? (b) => {\n  return a ? (b) => d : e;\n} : f;\n",
      );

      // A legal comment scanned between "?" and "(" waits in the lexer for the
      // next statement. The attempt's block body or import() takes it. The real
      // parse must still get it.
      exp("x = a ? /*! L */ (b) : T => { let y = 1 } : c", "x = a ? (b) => {\n  /*! L */\n  let y = 1;\n} : c;\n");
      exp("x = a ? /*! L */ (b) : c => { return d }", "x = a ? b : (c) => {\n  /*! L */\n  return d;\n};\n");
      exp('x = a ? /*! L */ (b) : T => import("m") : c', 'x = a ? (b) => import("m") : c;\n');

      // The outcome of an attempt does not depend on where its ":" is reached from.
      // "async (h) : R => ..." is tried as an async arrow function first. In its
      // body "await" is a keyword, so "/x? class { p = /" is a regular expression,
      // and "(a) : T => #q in o" is tried outside a class. The attempt for
      // "async (h)" is then discarded, and the real parse reads
      // "await / x ? class { ... } : no". It reaches the same "(a) :" inside the
      // class this time.
      exp(
        "x = y ? async (h) : R => await /x? class { p = /.y/g.test(s) ? (a) : T => #q in o : e; #q = 1 } : no;",
        "x = y ? async(h) : (R) => await / x ? class {\n  p = /.y/g.test(s) ? (a) => #q in o : e;\n  #q = 1;\n} : no;\n",
      );
      // The same in parentheses: the ": e" was taken for a type annotation of "p" and dropped.
      exp(
        "x = y ? async (h) : R => await /x? class { #p = 1; static async m(){ q = (p = /.y/g.test(s) ? (a) : T => #p in o : e) => body; } } : no;",
        "x = y ? async(h) : (R) => await / x ? class {\n  #p = 1;\n  static async m() {\n    q = (p = /.y/g.test(s) ? (a) => #p in o : e) => body;\n  }\n} : no;\n",
      );
      // An attempt outside the class that said "no" because of "#q" made the attempt for "async (h)" say "yes".
      exp(
        "x = y ? async (h) : R => await /x? class { #q = 1; p = /.y/g.test(s) ? async (d) : U => await /r/ /(#q in o)/y : e } : no;",
        "x = y ? async(h) : (R) => await / x ? class {\n  #q = 1;\n  p = /.y/g.test(s) ? async (d) => await /r/ / (#q in o) / y : e;\n} : no;\n",
      );
      // The attempt reaches ": T" after "(p = await /x? async (a, c = /.y/g)", which is not
      // async: "await" is a name there, and the "z" on the next line is an error. The real
      // parse reaches the same ":" after "async (a, c = /.y/g)", where "await z" is the body.
      exp(
        "x = y ? async (h) : R => q ? (p = await /x? async (a, c = /.y/g) : T => await\nz : no) : w;",
        "x = y ? async(h) : (R) => q ? p = await / x ? async (a, c = /.y/g) => await z : no : w;\n",
      );
      // The second visit of the ":" happens inside the attempt for "async (h2)",
      // where a debug build does not compute a memo hit again.
      exp(
        "x = w ? async (h2) : R2 => await /P/ /[q ? async (h) : R => await /y] ? class { p = /.y/g.test(s) ? (a) : T => #q in o : e; #q = 1 } : no : z;",
        "x = w ? async (h2) => await /P/ / [q ? async(h) : (R) => await / y] ? class {\n  p = /.y/g.test(s) ? (a) => #q in o : e;\n  #q = 1;\n} : no : z;\n",
      );
      exp(
        "x = w ? async (h2) : R2 => await /P/ /[y ? async (h) : R => q ? (p = await /x? async (a, c = /.y/g) : T => await\nz : no) : w] : z2;",
        "x = w ? async (h2) => await /P/ / [y ? async(h) : (R) => q ? p = await / x ? async (a, c = /.y/g) => await z : no : w] : z2;\n",
      );
      // The real parse takes a memo hit at a ":" that holds both outcomes.
      exp(
        "x = y ? async (h) : R => await /x? class { p = /.y/g.test(s) ? (a) : T => o.p || ( u ? async (b) : U => #q in o : w ) : e; #q = 1 } : no;",
        "x = y ? async(h) : (R) => await / x ? class {\n  p = /.y/g.test(s) ? (a) => o.p || (u ? async (b) => #q in o : w) : e;\n  #q = 1;\n} : no;\n",
      );
      exp(
        "x = y ? async (h) : R => await /x? class { p = /.y/g.test(s) ? async (a) : T => #q in o : e; #q = 1 } : no;",
        "x = y ? async(h) : (R) => await / x ? class {\n  p = /.y/g.test(s) ? async (a) => #q in o : e;\n  #q = 1;\n} : no;\n",
      );
      exp(
        "x = w ? (k) : K => (y ? async (h) : R => await /x? class { p = /.y/g.test(s) ? (a) : T => #q in o : e; #q = 1 } : no) : z;",
        "x = w ? (k) => y ? async(h) : (R) => await / x ? class {\n  p = /.y/g.test(s) ? (a) => #q in o : e;\n  #q = 1;\n} : no : z;\n",
      );
      // This one was printed without the ": g" through the stale outcome. It is an error, as without "await /x? ... /".
      err(
        "x = y ? async (h) : R => await /x? class { #q = 1; m() { q = c1 ? /.y/g.test(s) ? (a) : T => #q in o : g; } } : no;",
        'Expected ":" but found ";"',
      );

      // The attempt parses the body, so an attempt nested in the body must not
      // run again when the body is parsed for real: 2^40 parses would hang.
      for (const [head, call] of [
        ["(b)", "b"],
        ["async (b)", "async(b)"],
      ]) {
        let kept = "d";
        let discarded = "d";
        let keptOut = "d";
        let discardedOut = "d";
        for (let i = 0; i < 40; i++) {
          kept = `a ? ${head} : c => ${kept} : e`;
          keptOut = `a ? ${head} => ${keptOut} : e`;
          discarded = `a ? ${head} : c => ${discarded}`;
          discardedOut = `a ? ${call} : (c) => ${discardedOut}`;
        }
        exp(`x = ${kept}`, `x = ${keptOut};\n`);
        exp(`x = ${discarded}`, `x = ${discardedOut};\n`);
      }
    });

    it("the ? and : of a conditional reach an arrow function body and the right side of an assignment", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // An arrow function body is still between the "?" and ":". "(c) : d => e"
      // in it is an arrow function only when another ":" follows.
      exp("x = a ? b => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? b => ({ c }) : d => ({ d })", "x = a ? (b) => ({ c }) : (d) => ({ d });\n");
      exp("x = a ? (b) => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? (b, c) => (d) : e => f", "x = a ? (b, c) => d : (e) => f;\n");
      exp("x = a ? async b => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");
      exp("x = a ? async (b) => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");
      exp("x = a ? async => (c) : d => e", "x = a ? (async) => c : (d) => e;\n");
      exp("x = a ? b => c => (d) : e => f", "x = a ? (b) => (c) => d : (e) => f;\n");
      exp("x = a ? b => (c) : d => e : f", "x = a ? (b) => (c) => e : f;\n");
      exp("x = a ? b => (c): T => d : e", "x = a ? (b) => (c) => d : e;\n");
      exp("x = a ? b => async (c) : d => e", "x = a ? (b) => async(c) : (d) => e;\n");
      exp("x = a ? b => async (c): T => d : e", "x = a ? (b) => async (c) => d : e;\n");

      // The body of an arrow function with a return type. Without the rule this
      // printed "x = a ? b : (T) => (c) => e".
      exp("x = a ? (b): T => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? (b): T => (c) : d => e : f", "x = a ? (b) => (c) => e : f;\n");
      exp("x = a ? async (b): T => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");
      exp("x = a ? (b): T => (c): U => d : e", "x = a ? (b) => (c) => d : e;\n");
      exp("x = a ? (b): T => c ? (d) : e => f : g", "x = a ? b : (T) => c ? (d) => f : g;\n");
      exp("x = a ? (b): T => c ? (d) : e => f : g : h", "x = a ? (b) => c ? (d) => f : g : h;\n");

      // TypeScript gives the first ":" to "(b)" in each of these: "(b): c => (d)" is an arrow function
      // that ends before the second ":". "T => e" is then the false branch, and "T[] => e" is an error.
      exp("x = a ? (b) : c => (d): T => e", "x = a ? (b) => d : (T) => e;\n");
      err("x = a ? (b) : c => (d): T[] => e", "Unexpected ]");
      err("x = a ? (b) : c => async (d): Promise<T> => e", 'Expected ";" but found "=>"');
      exp("x = a ? b : c => (d): T[] => e", "x = a ? b : (c) => (d) => e;\n");
      exp("x = a ? (b.c) : d => (e): T[] => f", "x = a ? b.c : (d) => (e) => f;\n");

      // TypeScript reports an error for each of these. The attempt
      // for "(b)" finds its second ":", and what follows is read as it is elsewhere: type
      // arguments in parentheses before "=>" are dropped.
      exp("x = a ? (b) : c => (d): (P<R>) => e", "x = a ? (b) => d : (P) => e;\n");
      // These can only be parameters
      exp("x = a ? (b) : c => <T, U>(d): R => e", "x = a ? b : (c) => (d) => e;\n");
      exp("x = a ? (b) : c => (d,): T => e", "x = a ? b : (c) => (d) => e;\n");
      exp("x = a ? (b) : c => (d, e?): R => f", "x = a ? b : (c) => (d, e) => f;\n");
      exp("x = a ? (b) : c => ({ d = 1 }): R => f", "x = a ? b : (c) => ({ d = 1 }) => f;\n");
      for (const parameters of ["c: C", "", "...c", "c?"]) {
        err(`x = a ? b => (${parameters}): void => { f(1; } : d`, 'Expected ")" but found ";"');
      }
      err("x = <T, U>(y);", 'Expected "=>" but found ";"');
      // ... except behind "async", where they can be arguments
      exp("x = async<T, U>(y)", "x = async(y);\n");
      exp("x = a ? (b): T => async(c,) : d => e", "x = a ? (b) => async(c) : (d) => e;\n");

      // The operand of "yield" is a new expression too. This is JavaScript that TypeScript 6.0 refuses.
      err("function* g() { x = a ? yield (c) : d => e }", 'Expected ":" but found "}"');

      // The right side of each assignment operator
      exp("x = a ? b = (c) : d => e", "x = a ? b = c : (d) => e;\n");
      exp("x = a ? b = (c) : d => e : f", "x = a ? b = (c) => e : f;\n");
      exp("x = a ? b = c = (d) : e => f", "x = a ? b = c = d : (e) => f;\n");
      exp("x = a ? b = c => (d) : e => f", "x = a ? b = (c) => d : (e) => f;\n");
      exp("x = a ? b => c = (d) : e => f", "x = a ? (b) => c = d : (e) => f;\n");
      for (const op of [
        "+=",
        "-=",
        "*=",
        "**=",
        "/=",
        "%=",
        "<<=",
        ">>=",
        ">>>=",
        "|=",
        "&=",
        "^=",
        "||=",
        "&&=",
        "??=",
      ]) {
        exp(`x = a ? b ${op} (c) : d => e`, `x = a ? b ${op} c : (d) => e;\n`);
        exp(`x = a ? b ${op} (c) : d => e : f`, `x = a ? b ${op} (c) => e : f;\n`);
      }

      // Type parameters before the parentheses
      exp("x = a ? <T>(b) : c => d", "x = a ? b : (c) => d;\n");
      exp("x = a ? <T>(b): c => d : e", "x = a ? (b) => d : e;\n");
      exp("x = a ? <T>(b) => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? <T,>(b) => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? async <T>(b) : c => d", "x = a ? async(b) : (c) => d;\n");
      exp("x = a ? async <T>(b): c => d : e", "x = a ? async (b) => d : e;\n");
      exp("x = a ? async <T>(b) => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");

      // The false branch of a conditional in one of these positions
      exp("x = a ? b ? c : d = (e) : f => g", "x = a ? b ? c : d = e : (f) => g;\n");
      exp("x = a ? b ? c : q => (e) : f => g", "x = a ? b ? c : (q) => e : (f) => g;\n");
      exp("x = a ? q => b ? c : (d) : e => f", "x = a ? (q) => b ? c : d : (e) => f;\n");
      exp("x = a ? q = b ? c : (d) : e => f", "x = a ? q = b ? c : d : (e) => f;\n");
      exp("x = a ? q => b ? (c) : d => e : f : g", "x = a ? (q) => b ? (c) => e : f : g;\n");
      exp("x = a ? (b): T => c ? d : (e) : f => g", "x = a ? (b) => c ? d : e : (f) => g;\n");

      // TypeScript starts again inside brackets and in a block body
      exp("x = a ? b => [(c): T => d] : e", "x = a ? (b) => [(c) => d] : e;\n");
      exp("x = a ? b => f((c): T => d) : e", "x = a ? (b) => f((c) => d) : e;\n");
      exp("x = a ? b => { return (c) } : d => e", "x = a ? (b) => {\n  return c;\n} : (d) => e;\n");
      exp("x = a ? b => `${(c)}` : d => e", "x = a ? (b) => `${c}` : (d) => e;\n");

      // ... and after "()", "(...b", "(b:" and "(b?", which can only be parameters
      exp("x = a ? () => (b): T => c : d", "x = a ? () => (b) => c : d;\n");
      exp("x = a ? (b: B) => (c): T => d : e", "x = a ? (b) => (c) => d : e;\n");
      exp("x = a ? (...b) => (c): T => d : e", "x = a ? (...b) => (c) => d : e;\n");
      exp("x = a ? (b?) => (c): T => d : e", "x = a ? (b) => (c) => d : e;\n");
      exp("x = a ? async () => (b): T => c : d", "x = a ? async () => (b) => c : d;\n");
      exp("x = a ? (): T => (b): U => c : d", "x = a ? () => (b) => c : d;\n");
      err("x = a ? () => (b) : c => d", 'Expected ":" but found end of file');
      err("x = a ? (b: B) => (c) : d => e", 'Expected ":" but found end of file');
      err("x = a ? (...b) => (c) : d => e", 'Expected ":" but found end of file');
      err("x = a ? (b?) => (c) : d => e", 'Expected ":" but found end of file');

      // Such a body takes "(d) : e => f" as an arrow function, so no ":" is left for "(b)"
      exp("x = a ? (b) : c => () => (d) : e => f", "x = a ? b : (c) => () => (d) => f;\n");
      exp("x = a ? (b): T => () => (b) : d => e", "x = a ? b : (T) => () => (b) => e;\n");
      exp("x = a ? (b): T => (q: Q) => (c) : d => e", "x = a ? b : (T) => (q) => (c) => e;\n");
      exp("x = a ? (b): T => (...r) => (c) : d => e", "x = a ? b : (T) => (...r) => (c) => e;\n");
      exp("x = a ? q => (b): T => () => (c) : d => e", "x = a ? (q) => b : (T) => () => (c) => e;\n");
      exp("x = a ? q = (b): T => () => (c) : d => e", "x = a ? q = b : (T) => () => (c) => e;\n");
      exp("x = a ? (b) : c => async (...r): R => d", "x = a ? b : (c) => async (...r) => d;\n");
      exp("x = a ? (b) : c => async (): R => d", "x = a ? b : (c) => async () => d;\n");
      exp("x = a ? (b) : c => async (r: R): S => d", "x = a ? b : (c) => async (r) => d;\n");
      exp("x = a ? (b?): T => c : d", "x = a ? (b) => c : d;\n");
      exp("x = a ? (b?, c): T => d : e", "x = a ? (b, c) => d : e;\n");
      exp("x = a ? (b): T => (c?): U => (d) : e => f", "x = a ? b : (T) => (c) => (d) => f;\n");
      exp("x = a ? q => (b?): T => (c) : d => e : f", "x = a ? (q) => (b) => (c) => e : f;\n");

      // "({ b }: B)" and "<T>()" are not decided at first sight, so their body is still between the "?" and ":"
      exp("x = a ? ({ b }: B) => (c) : d => e", "x = a ? ({ b }) => c : (d) => e;\n");
      exp("x = a ? ({ b }: B): T => (c) : d => e", "x = a ? ({ b }) => c : (d) => e;\n");
      exp("x = a ? <T>() => (b) : c => d", "x = a ? () => b : (c) => d;\n");
      exp("x = a ? <T>(b: B) => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? async <T>() => (b) : c => d", "x = a ? async () => b : (c) => d;\n");
      exp("x = a ? async <T>(b: B) => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");

      // "async (" is read as before: a call, unless a second ":" follows the body
      exp("x = a ? async() : d => e", "x = a ? async() : (d) => e;\n");
      exp("x = a ? async() : 0", "x = a ? async() : 0;\n");
      exp("x = a ? b ? async() : 0 : c", "x = a ? b ? async() : 0 : c;\n");
      exp("x = a ? async(...b) : c => d", "x = a ? async(...b) : (c) => d;\n");
      exp("x = a ? async (): T => b : () => c", "x = a ? async () => b : () => c;\n");
      exp("x = a ? async (): T => { return b; } : () => c", "x = a ? async () => {\n  return b;\n} : () => c;\n");
      exp("x = a ? async (): T => b ? async() : 0 : () => c", "x = a ? async () => b ? async() : 0 : () => c;\n");
      exp("x = a ? async (): T => (b): U => c : d", "x = a ? async () => (b) => c : d;\n");

      // ... also in an arrow function body and on the right side of an assignment
      exp("x = a ? q => async() : d => e", "x = a ? (q) => async() : (d) => e;\n");
      exp("x = a ? (q) => async() : d => e", "x = a ? (q) => async() : (d) => e;\n");
      exp("x = a ? async q => async(...r) : d => e", "x = a ? async (q) => async(...r) : (d) => e;\n");
      exp("x = a ? q = async() : d => e", "x = a ? q = async() : (d) => e;\n");
      exp("x = a ? b ? c : q => async() : d => e", "x = a ? b ? c : (q) => async() : (d) => e;\n");
      exp("x = a ? q => async (): T => b : c", "x = a ? (q) => async () => b : c;\n");
      exp("x = a ? q = async (): T => b : c", "x = a ? q = async () => b : c;\n");

      // ... but there only if no reading leaves a ":" for the conditional. Each of these has an "async"
      // arrow function with a return type that leaves one, so they stay the errors that they are
      // in TypeScript 6.0.
      err("x = a ? q => async (): T => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? q = async (): T => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? q += async (...b): T => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? q => async() : T => (b): number => b", 'Expected ":" but found end of file');
      err("x = a ? q => b ? c : async (): T => (d) : e => f", 'Expected ":" but found end of file');
      // Directly in the branch the call stays
      exp("x = a ? async (): T => (d) : e => f", "x = a ? async() : (T) => (d) => f;\n");
      exp("x = a ? async() : T => (b): number => b", "x = a ? async() : (T) => (b) => b;\n");

      // ... but not in the body of "(b): c =>". There "async ():" starts an arrow function at first
      // sight, as in TypeScript: a call would leave its ":" to "(b)".
      exp("x = a ? (b) : c => q => async (): S => d", "x = a ? b : (c) => (q) => async () => d;\n");
      exp("x = a ? (b) : c => q = async (): S => d", "x = a ? b : (c) => q = async () => d;\n");
      exp("x = a ? (b) : c => (q) => async (): S => d", "x = a ? b : (c) => (q) => async () => d;\n");
      exp("x = a ? (b) : c => k ? d : async (...r): S => e", "x = a ? b : (c) => k ? d : async (...r) => e;\n");

      // The first item decides what is seen at first sight, whatever follows it
      exp("x = a ? (b, c?) => (d) : e => f", "x = a ? (b, c) => d : (e) => f;\n");
      exp("x = a ? (b, c?, d) => (e) : f => g", "x = a ? (b, c, d) => e : (f) => g;\n");
      exp("x = a ? (b, c: C) => (d) : e => f", "x = a ? (b, c) => d : (e) => f;\n");
      exp("x = a ? (b = 1, c: C) => (d) : e => f", "x = a ? (b = 1, c) => d : (e) => f;\n");
      exp("x = a ? ({ b }: B, c?) => (d) : e => f", "x = a ? ({ b }, c) => d : (e) => f;\n");
      exp("x = a ? ([b]: B = g) => (d) : e => f", "x = a ? ([b] = g) => d : (e) => f;\n");
      err("x = a ? (b?, c) => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? (b?, c?) => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? (b: B, c) => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? (b: B = 1) => (d) : e => f", 'Expected ":" but found end of file');
      err("x = a ? (b: B = 1, c) => (d) : e => f", 'Expected ":" but found end of file');

      // Directly between the "?" and ":", such a head with a return type is read as before: it
      // needs a second ":", and its return type is read again with errors on
      exp("x = a ? async (b: B): T => (c) : d => e : f", "x = a ? async (b) => (c) => e : f;\n");
      exp("x = a ? async (...b): T => c", "x = a ? async(...b) : (T) => c;\n");
      err("x = a ? (): T => b", 'Expected "=>" but found ":"');
      err("x = a ? (b: B): T => c", 'Unexpected ":"');
      err("x = a ? (): => b : c", "Unexpected =>");
      err("x = a ? (b: B): => c : d", "Unexpected =>");
      // ... and so is a head in an arrow function body now
      err("x = a ? q => (b): => c : d", "Unexpected =>");
      err("x = a ? q => (b?): T => c", 'Expected ":" but found end of file');

      // The two carries together: the right side of an assignment in the body of "(b): T =>"
      exp("x = a ? (b): T => q = (c) : d => e", "x = a ? (b) => q = c : (d) => e;\n");
      exp("x = a ? (b): T => q += (c) : d => e", "x = a ? (b) => q += c : (d) => e;\n");
      exp("x = a ? async (b): T => q = (c) : d => e", "x = a ? async (b) => q = c : (d) => e;\n");
      exp("x = a ? r => (b): T => q = (c) : d => e", "x = a ? (r) => (b) => q = c : (d) => e;\n");
      exp("x = a ? (b): T => q => (c) : d => e", "x = a ? (b) => (q) => c : (d) => e;\n");
      exp("x = a ? (b): T => q = r => (c) : d => e", "x = a ? (b) => q = (r) => c : (d) => e;\n");
      exp("x = a ? (b): T => q = (c): U => d : e", "x = a ? (b) => q = (c) => d : e;\n");
      exp("x = a ? q = (b): T => r = (c) : d => e", "x = a ? q = (b) => r = c : (d) => e;\n");

      // Parentheses behind "<T extends X>" can only be parameters, so they need no second ":"
      exp("x = a ? <T extends X>(b): U => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? <T extends X>(b): U => (c) : d => e : f", "x = a ? (b) => (c) => e : f;\n");
      exp("x = a ? async <T extends X>(b): U => (c) : d => e", "x = a ? async (b) => c : (d) => e;\n");
      err("x = a ? <T extends X>(b): U => c", 'Expected ":" but found end of file');
      err("x = a ? <T extends X>(b): U => async() : d => e", 'Expected ":" but found end of file');

      // Nor do "<T>(b: B)", "<T>()" and "<T>(...b)", which are no cast. They take no attempt: an
      // error is the one of the body or of the conditional, not an unexpected ":" at the parameter.
      exp("x = a ? <T>(b: B): U => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? <T>(): U => (c) : d => e", "x = a ? () => c : (d) => e;\n");
      exp("x = a ? <T>(...b): U => (c) : d => e", "x = a ? (...b) => c : (d) => e;\n");
      exp("x = a ? async <T>(): U => (c) : d => e", "x = a ? async () => c : (d) => e;\n");
      err("x = a ? <T>(b: B): U => c", 'Expected ":" but found end of file');
      err("x = a ? <T>(b: B): U => { return (c; } : d", 'Expected ")" but found ";"');

      // The operand of a "<T>" cast in these positions takes no return type either
      exp("x = a ? q => <B[]>(b) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? (p): T => <B[]>async (b) : d => e", "x = a ? (p) => async(b) : (d) => e;\n");
      exp("x = a ? <B[]>(b) : d => (e) : f => g", "x = a ? b : (d) => (e) => g;\n");
      exp("x = a ? <B[]>async (b) : d => (e) : f => g", "x = a ? async(b) : (d) => (e) => g;\n");
      exp(
        "x = a ? q => async (): T => <B[]>({ c }) : T => async()",
        "x = a ? (q) => async () => ({ c }) : (T) => async();\n",
      );
      exp("x = a ? (b) : c => async (d?): T => <B[]>(e) : f => g", "x = a ? (b) => async (d) => e : (f) => g;\n");

      // A cast in parentheses before "=>" is read as it was, and its body is between the "?" and ":"
      exp("x = a ? (b as B) => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
    });

    it("arrow function attempts between the ? and : of a conditional leave nothing behind and run once", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // Scopes, private names, "in" and enum values
      exp(
        "x = a ? q => (b) : c => { function f(p = () => { let z = 1; return z }) { class K { #p; m() { return this.#p } } return new K } return f() }",
        "x = a ? (q) => b : (c) => {\n  function f(p = () => {\n    let z = 1;\n    return z;\n  }) {\n\n    class K {\n      #p;\n      m() {\n        return this.#p;\n      }\n    }\n    return new K;\n  }\n  return f();\n};\n",
      );
      exp(
        "x = a ? (b = () => { let z = 1; return z }, c = class { #p; m() { return this.#p } }): T => b : e",
        "x = a ? (b = () => {\n  let z = 1;\n  return z;\n}, c = class {\n  #p;\n  m() {\n    return this.#p;\n  }\n}) => b : e;\n",
      );
      exp(
        "x = a ? (b = () => { let z = 1; return z }, c = class { #p; m() { return this.#p } }) : T => b",
        "x = a ? (b = () => {\n  let z = 1;\n  return z;\n}, c = class {\n  #p;\n  m() {\n    return this.#p;\n  }\n}) : (T) => b;\n",
      );
      exp(
        "x = a ? q => (b = function () { var v; return v }): T => { let y = b; return y } : e",
        "x = a ? (q) => (b = function() {\n  var v;\n  return v;\n}) => {\n  let y = b;\n  return y;\n} : e;\n",
      );
      exp(
        "x = a ? q => (b): T => { enum E { A = 1, B = A * 2 } return E.B } : e",
        'x = a ? (q) => (b) => {\n  let E;\n  ((E) => {\n    E[E["A"] = 1] = "A";\n    E[E["B"] = 2] = "B";\n  })(E ||= {});\n  return 2 /* B */;\n} : e;\n',
      );
      exp(
        "x = a ? q => (b) : c => { import('d'); return import.meta.url }",
        'x = a ? (q) => b : (c) => {\n  import("d");\n  return import.meta.url;\n};\n',
      );
      exp(
        "x = class { #y; y = a ? q => (b): T => this.#y : c }",
        "x = class {\n  #y;\n  y = a ? (q) => (b) => this.#y : c;\n};\n",
      );
      exp(
        "for (x = a ? q => (b = c in d): T => e in f : g; ; ) ;",
        "for (x = a ? (q) => (b = c in d) => e in f : g;; )\n  ;\n",
      );
      exp(
        "function* g() { x = a ? q => (b) : c => d; x = a ? yield (b): T => c : d }",
        "function* g() {\n  x = a ? (q) => b : (c) => d;\n  x = a ? yield (b) => c : d;\n}",
      );

      // A legal comment is printed once
      exp("x = a ? (/*! L */ b): T => { let y = 1 } : c", "x = a ? (b) => {\n  /*! L */\n  let y = 1;\n} : c;\n");
      exp(
        "x = a ? (b = /*! L */ 1): T => { let y = 1 } : c",
        "x = a ? (b = 1) => {\n  /*! L */\n  let y = 1;\n} : c;\n",
      );
      exp(
        "x = a ? q => /*! L */ (b): T => { let y = 1 } : c",
        "x = a ? (q) => (b) => {\n  /*! L */\n  let y = 1;\n} : c;\n",
      );
      exp(
        "x = a ? q => /*! L */ (b) : c => { return d }",
        "x = a ? (q) => b : (c) => {\n  /*! L */\n  return d;\n};\n",
      );
      exp("x = a ? q = /*! L */ (b) : c => { return d }", "x = a ? q = b : (c) => {\n  /*! L */\n  return d;\n};\n");

      // Each attempt runs once. An attempt nested in a body or in parameters that ran again when
      // they are parsed for real would take 2^40 parses here.
      const chains = [
        [s => `a ? q => (p): T => ${s} : e`, s => `a ? (q) => (p) => ${s} : e`],
        [s => `a ? q => (p) : c => ${s}`, s => `a ? (q) => p : (c) => ${s}`],
        [s => `a ? q = (p): T => ${s} : e`, s => `a ? q = (p) => ${s} : e`],
        [s => `a ? q = (p) : c => ${s}`, s => `a ? q = p : (c) => ${s}`],
        [s => `a ? <T>(p): T => ${s} : e`, s => `a ? (p) => ${s} : e`],
        [s => `a ? (p = ${s}): T => p : e`, s => `a ? (p = ${s}) => p : e`],
      ];
      for (const [wrap, wrapOut] of chains) {
        let code = "d";
        let out = "d";
        for (let i = 0; i < 40; i++) {
          code = wrap(code);
          out = wrapOut(out);
        }
        exp(`x = ${code}`, `x = ${out};\n`);
      }

      // TypeScript reads "(p = await /x? ... : no)" as parameters first, where "await" is a name and
      // "/" divides, so it gives up on "async (h, k)" and takes both scripts. The attempt here reads
      // "await" as the operator: "/x? async (a, c = /" is then a regular expression, the parentheses
      // end behind "/.y/g", and the ":" behind them ends the attempt. Only a name "await" before "/"
      // does this. TypeScript prints "x = y ? async(h, k) : (R) => ..." for each of these.
      err(
        "x = y ? async (h, k) : R => (p = await /x? async (a, c = /.y/g) : T => await z : no) => body;",
        '"await" can only be used inside an "async" function',
      );
      err(
        "x = y ? async (h, k) : R => (p = await /x? async w => async (a, c = /.y/g) : T => await /u ? 1 /g : no) => body;",
        'Expected ";" but found ")"',
      );
      // ... and not each is an error
      exp(
        'x = y ? async (h, k) : R => (p = await /x? async (a, c = ")" + /.y/g) : T => await /u + / + "[" : no) => body + "]" /g;',
        'x = y ? async (h, k) => p = await /x? async (a, c = ")" + /.y / g : (T) => await / u + / + "[" : no) => body + "]" /g;\n',
      );
      // "async (h, k!)" cannot be parameters, so there is no attempt
      exp(
        "x = y ? async (h, k!) : R => (p = await /x? async (a, c = /.y/g) : T => await z : no) => body;",
        "x = y ? async(h, k) : (R) => (p = await / x ? async (a, c = /.y/g) => await z : no) => body;\n",
      );
      // The attempt for "async (h)" reaches ": T" after "async (p = await /x? async (...a, c = /.y/g)", whose
      // body is still between the "?" and ":". The real parse reaches it after "async (...a, c = /.y/g)",
      // which starts an arrow function at first sight: its body is a new expression.
      exp(
        "x = y ? async (h) : R => Q ? async (p = await /x? async (...a, c = /.y/g) : T => (d) : e => f) : w;",
        "x = y ? async(h) : (R) => Q ? async(p = await / x ? async(...a, c = /.y/g) : (T) => (d) => f) : w;\n",
      );
    });

    it("the ? and : of a conditional in TSX", () => {
      const tsx = new Bun.Transpiler({ loader: "tsx" });
      const exp = (code, out) => expect(tsx.transformSync(code)).toBe(out);
      const err = (code, message) => {
        let error;
        try {
          tsx.transformSync(code);
        } catch (e) {
          error = e instanceof AggregateError ? e.errors[0] : e;
        }
        expect(error?.message).toBe(message);
      };

      exp("x = a ? b => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? (b): T => (c) : d => e", "x = a ? (b) => c : (d) => e;\n");
      exp("x = a ? b = (c) : d => e", "x = a ? b = c : (d) => e;\n");
      exp("x = a ? q => <T,>(b): T => c : d", "x = a ? (q) => (b) => c : d;\n");

      // "<T,>(" starts an arrow function at first sight in TSX, so its body is read as if outside the conditional
      exp("x = a ? <T,>(b): T => (c): U => d : e", "x = a ? (b) => (c) => d : e;\n");
      exp("x = a ? async <T,>(b): T => (c): U => d : e", "x = a ? async (b) => (c) => d : e;\n");
      err("x = a ? <T,>(b) => (c) : d => e", 'Expected ":" but found end of file');
      err("x = a ? async <T,>(b) => (c) : d => e", 'Expected ":" but found end of file');
    });

    it("every transpiler API takes a conditional whose branches are arrow functions", async () => {
      const code = `import { v } from "m";
import type { T } from "n";
export const pick = byId ? id => ({ id, v }) : name => ({ name });
export const next = byId ? (n): number => (n) : n => n + 1;
`;
      const out = `import { v } from "m";
export const pick = byId ? (id) => ({ id, v }) : (name) => ({ name });
export const next = byId ? (n) => n : (n) => n + 1;
`;
      for (const loader of ["ts", "tsx"]) {
        const t = new Bun.Transpiler({ loader });
        expect(t.transformSync(code)).toBe(out);
        expect(await t.transform(code)).toBe(out);
        expect(t.scan(code)).toEqual({
          exports: ["next", "pick"],
          imports: [{ kind: "import-statement", path: "m" }],
        });
        expect(t.scanImports(code)).toEqual([{ kind: "import-statement", path: "m" }]);
      }
    });

    it("runs conditionals whose branches are arrow functions", async () => {
      using dir = tempDir("ts-conditional-arrow-branches", {
        "index.ts": `
          const byId = false;
          const pick = byId ? id => ({ id }) : name => ({ name });
          console.log(JSON.stringify(pick("a")));
          const next = byId ? (n): number => (n) : n => n + 1;
          console.log(typeof next, next(1));
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: '{"name":"a"}\nfunction 2\n', stderr: "", exitCode: 0 });
    });

    it("bun -e runs JavaScript with a conditional whose branches are arrow functions", async () => {
      // "bun -e" reads its argument with the TypeScript parser. This is TypeScript's
      // parserArrowFunctionExpression8, which is JavaScript too.
      const script = "const f = 1 ? y => ({ y }) : z => ({ z }); console.log(JSON.stringify(f(2)));";
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: '{"y":2}\n', stderr: "", exitCode: 0 });
    });

    it("prints TypeScript's parserArrowFunctionExpression8 to 17 as TypeScript does", () => {
      // tests/cases/conformance/parser/ecmascript5/ArrowFunctionExpressions of microsoft/TypeScript
      const transpiler = new Bun.Transpiler({ loader: "ts", deadCodeElimination: false });
      const cases = [
        ["x ? y => ({ y }) : z => ({ z })", "x ? (y) => ({ y }) : (z) => ({ z })"],
        ["b ? (c) : d => e", "b ? c : (d) => e"],
        ["a ? (b) : c => (d) : e => f", "a ? (b) => d : (e) => f"],
        ["a ? b ? c : (d) : e => f", "a ? b ? c : d : (e) => f"],
        ["a ? (b) => (c): d => e", "a ? (b) => c : (d) => e"],
        ["a ? () => a() : (): any => null", "a ? () => a() : () => null"],
        ["a() ? (b: number, c?: string): void => d() : e", "a() ? (b, c) => d() : e"],
        ["false ? (param): string => param : null", "false ? (param) => param : null"],
        ["true ? false ? (param): string => param : null : null", "true ? false ? (param) => param : null : null"],
        ["a ? b : (c) : d => e", "a ? b : (c) => e"],
      ];
      for (const [code, out] of cases) expect(transpiler.transformSync(`${code};`)).toBe(`${out};\n`);
    });

    it("reads the lines of TypeScript's test for `async(` between the ? and : as TypeScript's fix does", () => {
      const exp = ts.expectPrinted_;

      // From tests/cases/compiler/parenthesizedAsyncArrowFunction.ts of
      // https://github.com/microsoft/TypeScript/pull/64233, which was open when this was written:
      // the conditionals that this parser reads as that fix does. TypeScript 6.0 reports an error
      // where a ":" follows "async()" or "async(...c)".
      const lines = [
        ["a ? async() : 0", "a ? async() : 0"],
        ["a ? async() : x => x", "a ? async() : (x) => x"],
        ["a ? a ? async() : 0 : b", "a ? a ? async() : 0 : b"],
        ["a ? x => async() : x => x", "a ? (x) => async() : (x) => x"],
        ["a ? async (): Promise<number> => b : () => b", "a ? async () => b : () => b"],
        ["a ? async (): Promise<number> => { return b; } : () => b", "a ? async () => {\n  return b;\n} : () => b"],
        ["a ? async (): Promise<number> => a ? async() : 0 : () => b", "a ? async () => a ? async() : 0 : () => b"],
        ["a ? (): number => b : () => b", "a ? () => b : () => b"],
        ["a ? async(...c) : 0", "a ? async(...c) : 0"],
        ["a ? async(...c) : x => x", "a ? async(...c) : (x) => x"],
        ["a ? async (...c: number[]): Promise<number> => c.length : () => 0", "a ? async (...c) => c.length : () => 0"],
        [
          "a ? async() : x => async (...c): Promise<number> => c.length",
          "a ? async() : (x) => async (...c) => c.length",
        ],
        ["a ? async() : x => async (): Promise<number> => b", "a ? async() : (x) => async () => b"],
        ["a ? (b) : x => async (): T => 0", "a ? b : (x) => async () => 0"],
        ["a ? (x): number => (b): T => 0", "a ? (x) => b : (T) => 0"],
        ["a ? async <U>(): Promise<number> => (b): T => 0", "a ? async () => b : (T) => 0"],
        ["a ? async() : {}", "a ? async() : {}"],
        ["a ? (c): U => (b) : x => x", "a ? (c) => b : (x) => x"],
        ["a ? async() : function() {}", "a ? async() : function() {}"],
        ['a ? async() : "b"', 'a ? async() : "b"'],
        ["a ? (c) : 0", "a ? c : 0"],
        ["a ? async (): T => async() : b", "a ? async () => async() : b"],
        ["a ? a ? async() : T => b : async (): T => b", "a ? a ? async () => b : async() : (T) => b"],
        ["a ? async (): T => async() : (d): number => d", "a ? async () => async() : (d) => d"],
        ["a ? async (): T => a ? async() : b : d => d", "a ? async () => a ? async() : b : (d) => d"],
        [
          "a ? d => a ? (0) : a ? async(b) : async() : (d => d = a)",
          "a ? (d) => a ? 0 : a ? async(b) : async() : (d) => d = a",
        ],
        ["a ? d => d = async () => async() : (d => d = 0)", "a ? (d) => d = async () => async() : (d) => d = 0"],
        ["a ? d = (d): T => a ? 0 : async(...c) : T => b", "a ? d = d : (T) => a ? 0 : async (...c) => b"],
        [
          "a ? async (): T => async (): T => (d): T => b : a ? d => (d): T => async(...c) : T => b",
          "a ? async () => async () => (d) => b : a ? (d) => d : (T) => async (...c) => b",
        ],
        ["a ? async (): T => (d): T => async() : b", "a ? async () => (d) => async() : b"],
        ["(a ? async (): T => (d): T => async() : b)", "a ? async () => (d) => async() : b"],
        [
          "a ? d = (d): T => a ? 0 : async(...c) : T => a ? d = (d): T => a ? 0 : async(...c) : T => b",
          "a ? d = d : (T) => a ? 0 : async (...c) => a ? d = d : (T) => a ? 0 : async (...c) => b",
        ],
        [
          "a ? async (c = a ? async() : d => d): T => async() : b",
          "a ? async (c = a ? async() : (d) => d) => async() : b",
        ],
        ["a ? a ? (d): T => a ? async() : b : d => d : b", "a ? a ? (d) => a ? async() : b : (d) => d : b"],
        ["a ? async() : (d => d)", "a ? async() : (d) => d"],
        ["a ? async() : d => (a ? async() : d => d)", "a ? async() : (d) => a ? async() : (d) => d"],
        ["a ? async (x): T => async (): T => b", "a ? async(x) : (T) => async () => b"],
        ["a ? async (x): T => async() : x => x", "a ? async(x) : (T) => async () => x"],
      ];
      for (const [code, out] of lines) exp(`x = ${code};`, `x = ${out};\n`);
    });

    it('a call of "async" before a ":" stays a call', async () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // The parentheses are tried as parameters first. Spread arguments stay spread when they are not.
      exp("x = a ? async(b, ...c) : d", "x = a ? async(b, ...c) : d;\n");
      exp("x = a ? async(b, ...[c, d]) : e", "x = a ? async(b, ...[c, d]) : e;\n");
      exp("x = a ? async(...b) : c => d", "x = a ? async(...b) : (c) => d;\n");
      exp("x = a ? async(...b, c) : d", "x = a ? async(...b, c) : d;\n");
      exp("x = a ? async<T>(...b) : c", "x = a ? async(...b) : c;\n");
      exp("x = a ? q = async(...b) : c", "x = a ? q = async(...b) : c;\n");
      exp("x = a ? q => async(b, ...c) : d", "x = a ? (q) => async(b, ...c) : d;\n");
      exp("x = a ? b ? c : async(...d) : e", "x = a ? b ? c : async(...d) : e;\n");
      exp("switch (x) { case async(b, ...c): break }", "switch (x) {\n  case async(b, ...c):\n    break;\n}");

      // A spread of an assignment is an error for parameters only
      exp("x = a ? async(b, ...c = d) : e", "x = a ? async(b, ...c = d) : e;\n");
      exp("x = a ? ([...b = c]) : d", "x = a ? [...b = c] : d;\n");
      err("x = async(...b = c) => 0", "A rest argument cannot have a default initializer");
      err("x = (...a = 1) => 0", "A rest argument cannot have a default initializer");
      err("x = ([...a = 1]) => 0", "A rest argument cannot have a default initializer");
      err("x = async (...a = 1): T => 0", "A rest argument cannot have a default initializer");
      err("x = a ? async (b, ...c = d): T => e : f", "A rest argument cannot have a default initializer");

      // Above assignment level the ":" cannot be a return type
      exp("x = a ? !async(b, ...c) : d", "x = a ? !async(b, ...c) : d;\n");
      exp("x = a ? 1 + async(b) : d", "x = a ? 1 + async(b) : d;\n");
      exp("x = a ? 1 + <T>(b) : c", "x = a ? 1 + b : c;\n");
      exp("switch (x) { case 1 + async(b): break }", "switch (x) {\n  case 1 + async(b):\n    break;\n}");
      exp(
        "async function f() { x = a ? await async(b) : d }",
        "async function f() {\n  x = a ? await async(b) : d;\n}",
      );
      err("x = 1 + async(b) => c", "Unexpected =>");

      // An async arrow function keeps its rest parameter
      exp("x = a ? async (...b): T => c : d", "x = a ? async (...b) => c : d;\n");
      exp("x = a ? async (b, ...c): T => d : e", "x = a ? async (b, ...c) => d : e;\n");

      using dir = tempDir("ts-async-call-before-colon", {
        "index.ts": `
          function async(...parts: string[]) { return parts.join("+"); }
          const now = true, more = ["b", "c"];
          console.log(now ? async("a", ...more) : "none");
          console.log(now ? 1 + async("a").length : 0);
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "a+b+c\n2\n", stderr: "", exitCode: 0 });
    });

    it('a spread argument of a call of "async" maps to its own column', async () => {
      const source = "x = a ? async(b, ...c) : d;\n";
      using dir = tempDir("ts-async-spread-sourcemap", { "entry.ts": source });
      const result = await Bun.build({ entrypoints: [join(String(dir), "entry.ts")], sourcemap: "external" });
      expect(result.success).toBe(true);
      const code = await result.outputs.find(output => output.kind === "entry-point").text();
      const map = new SourceMap(await result.outputs.find(output => output.kind === "sourcemap").json());
      const lines = code.split("\n");
      const line = lines.findIndex(text => text.includes("...c"));
      const entry = map.findEntry(line, lines[line].indexOf("...c"));
      expect({ line: entry.originalLine, column: entry.originalColumn }).toEqual({
        line: 0,
        column: source.indexOf("...c"),
      });
    });

    it("emitDecoratorMetadata in an arrow function with a return type in a true branch", async () => {
      const script = `
        const tsconfig = { compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true } };
        const transpiler = new Bun.Transpiler({ loader: "ts", tsconfig });
        for (const head of ["()", "(b)", "(b: B)"]) {
          const out = transpiler.transformSync(
            "x = a ? " + head + ": T => { class A { @d() p: Date; @d() q: Map<K, V>; } return A; } : null;",
          );
          console.log(head, ...out.matchAll(/"design:type", typeof (\\w+)/g).map(m => m[1]));
        }`;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("() Date Map\n(b) Date Map\n(b: B) Date Map\n");
      expect(exitCode).toBe(0);
    });

    it("emitDecoratorMetadata behind an arrow function attempt in an arrow function body", () => {
      const tsconfig = { compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true } };
      const transpiler = new Bun.Transpiler({ loader: "ts", tsconfig });
      const body = "{ class A { @d() p: Date; @d() q: Map<K, V>; } return A; }";
      const types = code =>
        [...transpiler.transformSync(code).matchAll(/"design:type", typeof (\w+)/g)].map(match => match[1]);

      // The attempt for "(b): T =>" is kept
      expect(types(`x = a ? q => (b): T => ${body} : null;`)).toEqual(["Date", "Map"]);
      expect(types(`x = a ? q = (b): T => ${body} : null;`)).toEqual(["Date", "Map"]);
      // ... and discarded: the class is in the false branch
      expect(types(`x = a ? q => (b) : T => ${body};`)).toEqual(["Date", "Map"]);
      expect(types(`x = a ? q = (b) : T => ${body};`)).toEqual(["Date", "Map"]);
      expect(types(`x = a ? q => async (b) : T => ${body};`)).toEqual(["Date", "Map"]);
    });

    it("a discarded arrow function attempt leaves no JSX import behind", () => {
      const scanner = new Bun.Transpiler({ loader: "tsx" });
      // In the attempt for "async (h) : R =>", "/x? class { p = /" is a regular expression and
      // "[<div/>]" is JSX. The real parse reads "/.y + [<div/>] /g" as a regular expression.
      expect(
        scanner.scanImports(
          "x = y ? async (h) : R => await /x? class { p = /.y + [<div/>] /g.test(s) ? (a) : T => d : e } : no;",
        ),
      ).toEqual([]);
      // The same behind a private name. The attempt reads past it, outside of the class.
      expect(
        scanner.scanImports(
          "x = y ? async (h) : R => await /x? class { #q = 1; p = /.y + (#q in o) + [<div/>] /g.test(s) ? (a) : T => d : e } : no;",
        ),
      ).toEqual([]);
    });

    it("parentheses that cannot be parameters are not an arrow function with a return type", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // A cast, "!", type arguments or more parentheses cannot stand in a parameter, so the ":"
      // behind them is not a return type.
      exp("x = a ? () => (b as B) : d => e", "x = a ? () => b : (d) => e;\n");
      exp("x = a ? (v: V) => (v as T) : v => f(v)", "x = a ? (v) => v : (v) => f(v);\n");
      exp("x = a ? q => (b as B) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (b satisfies B) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (b!) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (<B>b) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (<B>(b)) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => ((b)) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (b<T>) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q => (b<<T>() => void>) : d => e", "x = a ? (q) => b : (d) => e;\n");
      exp("x = a ? q = (b!) : d => e", "x = a ? q = b : (d) => e;\n");
      exp("x = y ? a ? (b as B) : c => d : e", "x = y ? a ? b : (c) => d : e;\n");
      exp("x = y ? a ? ((b)) : c => d : e", "x = y ? a ? b : (c) => d : e;\n");
      exp("switch (x) { case (b as B): d => e; }", "switch (x) {\n  case b:\n}");

      // Without the rule these two printed "a ? p : (R) => (b) => e" and "a ? async() : (T) => (b) => e"
      exp("x = a ? (p): R => (b as B) : d => e", "x = a ? (p) => b : (d) => e;\n");
      exp("x = a ? async (): T => (b as B) : d => e", "x = a ? async () => b : (d) => e;\n");

      // One of several items, or inside an array or an object
      exp("x = y ? a ? (b, c!) : d => e : f", "x = y ? a ? (b, c) : (d) => e : f;\n");
      exp("x = y ? a ? (b, c<T>) : d => e : f", "x = y ? a ? (b, c) : (d) => e : f;\n");
      exp("x = y ? a ? ((b), c) : d => e : f", "x = y ? a ? (b, c) : (d) => e : f;\n");
      exp("x = y ? a ? (c, <B>(b)) : d => e : f", "x = y ? a ? (c, b) : (d) => e : f;\n");
      exp("x = y ? a ? (b = c, d!) : e => f : g", "x = y ? a ? (b = c, d) : (e) => f : g;\n");
      exp("x = y ? a ? ([<B>(b)]) : d => e : f", "x = y ? a ? [b] : (d) => e : f;\n");
      exp("x = y ? a ? ({ b: (c) }) : d => e : f", "x = y ? a ? { b: c } : (d) => e : f;\n");
      exp("x = y ? a ? ({ k: <B>(b) }) : d => e : f", "x = y ? a ? { k: b } : (d) => e : f;\n");
      exp("x = a ? () => ([b!] = c) : d => e", "x = a ? () => [b] = c : (d) => e;\n");
      exp("x = a ? () => ({ b: c! } = d) : e => f", "x = a ? () => ({ b: c } = d) : (e) => f;\n");

      // A default value may hold any of them
      exp("x = a ? (b = c as C): T => d : e", "x = a ? (b = c) => d : e;\n");
      exp("x = a ? (b = (c), { d = (e) }): T => f : g", "x = a ? (b = c, { d = e }) => f : g;\n");
      exp("x = (a: A = b as B, [c = (d)]): T => e", "x = (a = b, [c = d]) => e;\n");

      // TypeScript reports an error for each of these
      err("x = (b as B): T => c", 'Expected ";" but found ":"');
      err("x = (b!): T => c", 'Expected ";" but found ":"');
      err("x = (<B>(b)): T => c", 'Expected ";" but found ":"');
      err("x = (b<<T>() => void>): U => c", 'Expected ";" but found ":"');
      err("x = a ? (b as B) : c => d : e", 'Expected ";" but found ":"');
      err("x = a ? ((b)) : c => d : e", 'Expected ";" but found ":"');
      err("x = a ? (b, c as C) : d => e : f", 'Expected ";" but found ":"');
      err("x = a ? ({ b: (c) }) : d => e : f", 'Expected ";" but found ":"');
      err("x = ((y)): void => 0", 'Expected ";" but found ":"');
      err("x = ([ (y) ]): void => 0", 'Expected ";" but found ":"');
      err("x = async (b as B): T => c", 'Expected ";" but found ":"');
      err("x = (b!: T): U => c", 'Unexpected ":"');
      err("x = a ? (b!: T): U => c : d", 'Unexpected ":"');

      // A call of "async" with such an argument stays a call, and keeps its spread
      exp("x = y ? a ? async(b as B, ...c) : d => e : f", "x = y ? a ? async(b, ...c) : (d) => e : f;\n");
      exp("x = a ? q => async(c, ...b!) : d => e", "x = a ? (q) => async(c, ...b) : (d) => e;\n");
      exp("x = a ? z + async(c as C) : d", "x = a ? z + async(c) : d;\n");
      exp("switch (x) { case async((b), ...c): d => e; }", "switch (x) {\n  case async(b, ...c):\n}");

      // The items are not converted to parameters. That reported an error for this rest item.
      exp("switch (x) { case ([...b! = c]): f(); }", "switch (x) {\n  case [...b = c]:\n    f();\n}");

      // The same after type parameters
      exp("x = a ? <T>(b as B) : c => d", "x = a ? b : (c) => d;\n");
      exp("x = a ? async <T>(b as B) : c => d", "x = a ? async(b) : (c) => d;\n");
      err("x = <T>(b as B): U => c", 'Expected ";" but found ":"');
      err("x = async <T>(b as B): U => c", 'Expected ";" but found ":"');
      err("x = <T,>(b as B): U => c", 'Expected "=>" but found ":"');

      // A cast in parentheses before "=>" is read as it was. TypeScript reports an error.
      exp("x = a ? (b as B) => c : d", "x = a ? (b) => c : d;\n");

      // The operand of a "<T>" cast is a unary expression in TypeScript, so a ":" behind its
      // parentheses is not a return type
      exp("x = a ? (p): T => <B[]>(b) : d => e", "x = a ? (p) => b : (d) => e;\n");
      exp("x = a ? () => <B[]>(b) : c => d", "x = a ? () => b : (c) => d;\n");
      exp("x = a ? async (): T => <B[]>(b) : c => d", "x = a ? async () => b : (c) => d;\n");
      exp("x = a ? async() : c => <B[]>({ c }) : b => [c]", "x = a ? async () => ({ c }) : (b) => [c];\n");
      exp("x = a ? <A[]><B[]>(b) : c => d", "x = a ? b : (c) => d;\n");
      exp("x = a ? <A[]><T>(b) : c => d", "x = a ? b : (c) => d;\n");
      exp("switch (x) { case <B[]>(b): d => e; }", "switch (x) {\n  case b:\n}");
      exp("switch (x) { case <B[]>async (b): d => e; }", "switch (x) {\n  case async(b):\n}");
      err("x = <B[]>(b): T => c", 'Expected ";" but found ":"');
      err("x = <B[]>async (b): T => c", 'Expected ";" but found ":"');
      err("x = <A[]><T>(b): U => c", 'Expected ";" but found ":"');
      err("x = a ? <B[]>(b) : c => d : e", 'Expected ";" but found ":"');

      // ... and before "=>" it is read as it was. TypeScript reports an error.
      exp("x = <B[]>(b) => c", "x = (b) => c;\n");
      exp("x = <B[]>b => c", "x = (b) => c;\n");
      exp("x = a ? <B[]>(b) => c : d", "x = a ? (b) => c : d;\n");
    });

    it("a legacy decorator behind a <T> cast ends before the name of its member", () => {
      const transpiler = new Bun.Transpiler({
        loader: "ts",
        tsconfig: { compilerOptions: { experimentalDecorators: true } },
      });
      const decorated = code =>
        [...transpiler.transformSync(code).matchAll(/\(\[\n\s*(.*)\n\], C\.prototype, "(\w+)"/g)].map(match => [
          match[1],
          match[2],
        ]);
      expect(decorated("class C { @<any>new Foo ['k']() {} }")).toEqual([["new Foo", "k"]]);
      expect(decorated("class C {\n  @<any>new Foo ['k']\n  m() {}\n}")).toEqual([["new Foo", "k"]]);
      expect(decorated("class C { @<any>dec ['k']() {} }")).toEqual([["dec", "k"]]);
    });

    describe("a rest item in parentheses that are not parameters", () => {
      // [loader, code, line, column]
      const cases = [
        ["ts", "x = (c, ...b!): T => d", 1, 9],
        ["ts", "x = (c!, ...b): T => d", 1, 10],
        ["ts", "x = (...[b!]): T => d", 1, 6],
        ["ts", "x = a ? (c, ...(b)) : d => e : f", 1, 13],
        ["ts", "x = (1, ...b): T => d", 1, 9],
        ["ts", "x = (c,\n  ...b)", 2, 3],
        ["js", "x = (c, ...b)", 1, 9],
      ];

      it.each(cases)("%s: %j is a located syntax error", (loader, code, line, column) => {
        let error;
        try {
          new Bun.Transpiler({ loader }).transformSync(code);
        } catch (e) {
          error = e instanceof AggregateError ? e.errors[0] : e;
        }
        expect({ message: error?.message, line: error?.position?.line, column: error?.position?.column }).toEqual({
          message: 'Unexpected "..."',
          line,
          column,
        });
      });
    });

    // TypeScript is the oracle: no expectation is stored. Loading it takes a debug build about a minute.
    it.skipIf(isDebug || isASAN)("prints what TypeScript prints for parentheses that hold a cast", () => {
      const typescript = require("typescript");
      const wrapped = item => [
        `${item} as B`,
        `${item} satisfies B`,
        `${item}!`,
        `<B>${item}`,
        `<B[]>${item}`,
        `${item}<T>`,
        `${item}<<T>() => void>`,
      ];
      const items = ["b", "(b)", ...wrapped("b"), ...wrapped("(b)")];
      const heads = items.flatMap(item => [
        `(${item})`,
        `(c, ${item})`,
        `([${item}])`,
        `({ k: ${item} })`,
        `(${item}, ...r)`,
        `(c, ...${item})`,
      ]);
      // The parentheses of a cast operand
      heads.push("<B[]>(b)", "<B[]>(b, c)", "<B[]>({ b })", "<A[]><B[]>(b)");
      const positions = [
        head => `x = a ? ${head} : d => e;`,
        head => `x = a ? ${head} : d => (e): T => f;`,
        head => `x = a ? ${head} : d;`,
        head => `x = a ? async ${head} : d => e;`,
        head => `x = a ? <T>${head} : d => e;`,
        head => `x = a ? async <T>${head} : d => e;`,
        head => `x = y ? a ? ${head} : d => e : f;`,
        head => `x = y ? a ? async ${head} : d => e : f;`,
        head => `x = a ? p ? c : ${head} : d => e;`,
        head => `x = a ? () => ${head} : d => e;`,
        head => `x = a ? (v: V) => ${head} : d => e;`,
        head => `x = a ? q => ${head} : d => e;`,
        head => `x = a ? q => async ${head} : d => e;`,
        head => `x = a ? q = ${head} : d => e;`,
        head => `x = a ? (p): R => ${head} : d => e;`,
        head => `x = a ? q => { return ${head}; } : d => e;`,
        head => `switch (x) { case ${head}: d => e; }`,
        head => `switch (x) { case async ${head}: d => e; }`,
        head => `x = ${head};`,
      ];
      const inputs = heads.flatMap(head => positions.map(position => position(head)));
      const accepted = inputs.filter(
        code => typescript.createSourceFile("x.ts", code, typescript.ScriptTarget.ESNext).parseDiagnostics.length === 0,
      );
      expect(accepted.length).toBeGreaterThan(inputs.length / 2);
      const emitted = typescript
        .transpileModule(accepted.map((code, i) => `"#${i}";\n${code}\n`).join(""), {
          compilerOptions: { target: "esnext", module: "esnext" },
        })
        .outputText.split(/^"#\d+";\n/m)
        .slice(1);
      expect(emitted.length).toBe(accepted.length);

      const asTypeScript = new Bun.Transpiler({ loader: "ts", deadCodeElimination: false });
      const asJavaScript = new Bun.Transpiler({ loader: "js", deadCodeElimination: false });
      const print = (transpiler, code) => {
        try {
          return transpiler.transformSync(code);
        } catch (e) {
          return `error: ${(e instanceof AggregateError ? e.errors[0] : e).message}`;
        }
      };
      const different = accepted.filter((code, i) => print(asTypeScript, code) !== print(asJavaScript, emitted[i]));
      expect(different).toEqual([]);
    });

    // TypeScript is the oracle here too. The statements come from a generator with a fixed seed, so a
    // failure lists the statements that differ.
    it.skipIf(isDebug || isASAN).each(["ts", "tsx"])(
      "prints what TypeScript prints for generated conditionals with arrow functions: %s",
      loader => {
        const typescript = require("typescript");
        const tsx = loader === "tsx";
        let seed = 11;
        const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        const pick = list => list[Math.floor(random() * list.length)];
        const names = ["b", "c", "d", "e"];
        const parameters = [
          ...["(b)", "(b)", "()", "(b, c)", "(b: B)", "(b?)", "(...b)", "(b = c)"],
          ...["({ b })", "({ b }: B)", "([b])", "(b, c: C)", "(b?, c)", "(...b: B[])"],
        ];
        const parentheses = [
          "(b)",
          "(b)",
          "(b, c)",
          "(b = c)",
          "({ b })",
          "([b])",
          "(b as B)",
          "(b!)",
          "((b))",
          "(b.c)",
        ];
        const typeParameters = tsx ? ["<T,>", "<T extends X>"] : ["<T>", "<T extends X>", "<T,>"];
        const prefixes = ["", "", "", "async ", "async ", ...typeParameters, `async ${typeParameters[0]}`];
        const operators = [
          "=",
          "+=",
          "-=",
          "*=",
          "**=",
          "/=",
          "%=",
          "<<=",
          ">>=",
          ">>>=",
          "|=",
          "&=",
          "^=",
          "||=",
          "&&=",
          "??=",
        ];
        const atom = () => pick(["c", "(c)", "({ c })", "async()", "async(c)", "f(c)", "[c]", "c.d", "c as C", "0"]);
        const head = () => {
          const r = random();
          if (r < 0.2) return pick(names);
          if (r < 0.27) return "async " + pick(names);
          const returnType = random() < 0.45 ? ": " + pick(["T", "U", "T[]", "(T)", "Promise<T>"]) : "";
          return pick(prefixes) + pick(parameters) + returnType;
        };
        const expression = depth => {
          const r = random();
          if (depth <= 0 || r < 0.2) return atom();
          if (r < 0.5) return `${head()} => ${expression(depth - 1)}`;
          if (r < 0.62)
            return pick(tsx ? ["", "", "", "async "] : ["", "", "", "async ", "<T>", "async <T>"]) + pick(parentheses);
          if (r < 0.74) return `${pick(names)} ${pick(operators)} ${expression(depth - 1)}`;
          if (r < 0.82) return `k ? ${expression(depth - 1)} : ${expression(depth - 1)}`;
          if (r < 0.87) return tsx ? `${expression(depth - 1)} as B` : `<B[]>${expression(depth - 1)}`;
          if (r < 0.91) return `(${expression(depth - 1)})`;
          if (r < 0.94) return `[${expression(depth - 1)}]`;
          if (r < 0.97) return `f(${expression(depth - 1)})`;
          return `${pick(names)} => { return ${expression(depth - 1)}; }`;
        };
        const tail = depth => {
          const r = random();
          if (r < 0.45) return `${pick(names)} => ${expression(depth)}`;
          if (r < 0.55) return `T => ${expression(depth)}`;
          if (r < 0.65) return `(${pick(names)}) => ${expression(depth)}`;
          return expression(depth);
        };
        const inputs = new Set();
        while (inputs.size < 2000) {
          const depth = 1 + Math.floor(random() * 3);
          const r = random();
          const branches = `a ? ${expression(depth)} : ${tail(depth - 1)}`;
          inputs.add(
            r < 0.55
              ? `x = ${branches};`
              : r < 0.8
                ? `x = ${branches} : ${tail(0)};`
                : `x = y ? ${branches} : ${tail(0)};`,
          );
        }

        const file = `x.${loader}`;
        const accepted = [...inputs].filter(
          code => typescript.createSourceFile(file, code, typescript.ScriptTarget.ESNext).parseDiagnostics.length === 0,
        );
        expect(accepted.length).toBeGreaterThan(inputs.size / 2);
        const emitted = typescript
          .transpileModule(accepted.map((code, i) => `"#${i}";\n${code}\n`).join(""), {
            fileName: file,
            compilerOptions: { target: "esnext", module: "esnext", jsx: "preserve" },
          })
          .outputText.split(/^"#\d+";\n/m)
          .slice(1);
        expect(emitted.length).toBe(accepted.length);

        const asTypeScript = new Bun.Transpiler({ loader, deadCodeElimination: false });
        const asJavaScript = new Bun.Transpiler({ loader: tsx ? "jsx" : "js", deadCodeElimination: false });
        const print = (transpiler, code) => {
          try {
            return transpiler.transformSync(code);
          } catch (e) {
            return `error: ${(e instanceof AggregateError ? e.errors[0] : e).message}`;
          }
        };
        const different = accepted.filter((code, i) => print(asTypeScript, code) !== print(asJavaScript, emitted[i]));
        expect(different).toEqual([]);
      },
    );

    it("type-only import syntax", () => {
      const exp = ts.expectPrinted_;
      const errStartsWith = (code, prefix) => {
        let message;
        try {
          ts.parsed(code, false, false);
        } catch (er) {
          message = (er instanceof AggregateError ? er.errors[0] : er).message;
        }
        expect(message).toStartWith(prefix);
      };

      exp("import type foo from 'bar'; x", "x;\n");
      exp("import type foo from 'bar'\nx", "x;\n");
      exp("import type from from 'bar'; x", "x;\n");
      exp("import type * as foo from 'bar'; x", "x;\n");
      exp("import type {foo, bar as baz} from 'bar'; x", "x;\n");
      exp("import type foo = require('bar'); x", "x;\n");
      exp("import type foo = bar.baz; x", "x;\n");
      exp("import type from = require('bar'); x", "x;\n");

      // "type" is a regular binding name here
      exp("import type = bar; type", "const type = bar;\n");
      exp("import type = foo.bar; type", "const type = foo.bar;\n");
      exp("import type = require('type'); type", 'const type = require("type");\n');
      exp("import type from 'bar'; type", 'import type from "bar";\ntype;\n');
      exp("import type from `bar`; type", 'import type from "bar";\ntype;\n');
      exp("import type, { a } from 'mod'; type, a", 'import type, { a } from "mod";\ntype, a;\n');
      exp("import { type } from 'mod'; type", 'import { type } from "mod";\ntype;\n');

      errStartsWith("import type", 'Expected "from" but found ""');
      errStartsWith("import type foo, * as foo from 'bar'", 'Expected "from" but found ","');
      errStartsWith("import type foo, {foo} from 'bar'", 'Expected "from" but found ","');
      errStartsWith("import type from, * as foo from 'bar'", 'Expected "from" but found ","');
      errStartsWith("import type from, {foo} from 'bar'", 'Expected "from" but found ","');
      errStartsWith("import type * as foo = require('bar')", 'Expected "from" but found "="');
      errStartsWith("import type {foo} = require('bar')", 'Expected "from" but found "="');

      // Where only "import foo = bar" is valid, "import type from 'mod'" is not a default import
      errStartsWith("export import type from 'mod'", 'Expected "=" but found "from"');
      errStartsWith("namespace N { import type from 'mod' }", 'Expected "=" but found "from"');
      exp("export import type from = require('mod'); x", "x;\n");
      exp("export import type = require('mod'); type", 'export const type = require("mod");\n');
    });

    it("runs TypeScript that tsc accepts at these parse edges", async () => {
      using dir = tempDir("ts-parse-edges", {
        "mod.ts": "export default 'default export';",
        "index.ts": `
          import type from from "./mod";
          import type from = require("./mod");
          import type { T } from "./mod";
          type U = number;
          export type
          { U };
          export type
          * as ns from "./mod";
          declare const unused: T;
          const a = true, d = "d";
          let x: any;
          x = a ? (d) : c => c;
          console.log(x);
          x = a ? (d) : c => d : "e";
          console.log(x("arg"));
          const r = a ? (x = 1) : y => y + 1;
          console.log(r);
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("d\narg\n1\n");
      expect(exitCode).toBe(0);
    });

    it("contextual keywords used as plain identifiers keep their statements", () => {
      const exp = ts.expectPrinted_;

      exp("declare = t => 0;", "declare = (t) => 0;\n");
      exp("declare = (...t) => R;", "declare = (...t) => R;\n");
      exp("declare.foo = 1;", "declare.foo = 1;\n");
      exp("interface = t => 0;", "interface = (t) => 0;\n");
      exp("type = t => 0;", "type = (t) => 0;\n");
      exp("namespace = t => 0;", "namespace = (t) => 0;\n");
      exp("module = t => 0;", "module = (t) => 0;\n");
      exp("abstract = t => 0;", "abstract = (t) => 0;\n");
      exp("global = t => 0;", "global = (t) => 0;\n");
      exp(
        "abstract = () => {}\nclass Foo { m() { return 1 } }",
        "abstract = () => {};\n\nclass Foo {\n  m() {\n    return 1;\n  }\n}",
      );

      exp("declare const x: number", "");
      exp("declare let x: number", "");
      exp("declare function f(): void", "");
      exp("declare class Foo {}", "");
    });

    it("contextual keywords followed by a newline apply ASI instead of acting as modifiers", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // Statement-level "declare": a newline splits into "declare;" + the following declaration.
      exp("declare\nfunction foo() { return 1 }\nfoo()", "declare;\nfunction foo() {\n  return 1;\n}\nfoo();\n");
      exp("declare\nlet x = 1\nuse(x)", "declare;\nlet x = 1;\nuse(x);\n");
      exp("declare\nclass Foo {}\nnew Foo", "declare;\n\nclass Foo {\n}\nnew Foo;\n");
      exp("declare function foo(): void", "");
      exp("declare let x: number", "");

      // Statement-level "abstract": a newline splits into "abstract;" + "class Foo {}".
      exp("abstract\nclass Foo {}\nnew Foo", "abstract;\n\nclass Foo {\n}\nnew Foo;\n");
      exp("abstract class Foo { abstract bar(): void }\nnew Foo", "class Foo {\n}\nnew Foo;\n");

      // Statement-level "interface": a newline splits into three statements.
      exp("interface\nFoo\n{ sideEffect() }", "interface;\nFoo;\n{\n  sideEffect();\n}");
      exp("interface Foo { x: number }", "");

      // "export interface \n Foo {}" is a syntax error, matching esbuild.
      err("export interface\nFoo {}", 'Unexpected "interface"');
      // "export default interface \n Foo {}" is allowed (the interface name can be on the next line).
      exp("export default interface\nFoo {}", "");
      exp("export default interface Foo {}", "");

      // "export default abstract \n class A {}" exports the identifier `abstract` and declares A separately.
      exp(
        "export default abstract\nclass A { foo() { return 1 } }\nnew A",
        "export default abstract;\n\nclass A {\n  foo() {\n    return 1;\n  }\n}\nnew A;\n",
      );
      exp("export default abstract class A {}", "export default class A {\n}");

      // Class body "declare": a newline makes it a field named "declare" followed by a method.
      exp(
        "class Foo { declare\n foo() { return 1 } }\nnew Foo().foo()",
        "class Foo {\n  declare;\n  foo() {\n    return 1;\n  }\n}\nnew Foo().foo();\n",
      );
      exp("class Foo { declare foo: number }", "class Foo {\n}");

      // Class body "abstract": a newline makes it a field named "abstract" followed by a method.
      exp("abstract class A { abstract\n foo() {} }\nnew A", "class A {\n  abstract;\n  foo() {}\n}\nnew A;\n");
      exp("abstract class A { abstract foo(): void }\nnew A", "class A {\n}\nnew A;\n");

      // Class body "accessor": a newline makes it a field named "accessor" followed by a field.
      exp("class A { accessor\n x = 1 }\nnew A", "class A {\n  accessor;\n  x = 1;\n}\nnew A;\n");

      // Class body "get"/"set" followed by "*": the asterisk starts a generator; the prior word is a field.
      exp("class A { get\n *x() {} }\nnew A", "class A {\n  get;\n  *x() {}\n}\nnew A;\n");
      exp("class A { set\n *x() {} }\nnew A", "class A {\n  set;\n  *x() {}\n}\nnew A;\n");
      // "get"/"set" without the generator star still bind to the next key across a newline.
      exp("class A { get\n x() { return 1 } }", "class A {\n  get x() {\n    return 1;\n  }\n}");

      // "declare X" where X is not a valid ambient declaration is rejected, so a
      // newline-split keyword cannot leave the remainder as live runtime code.
      err("declare interface\nFoo\n{ sideEffect() }", 'Unexpected "interface"');
      err("declare abstract\nclass Foo {}", 'Unexpected "abstract"');
      err("declare type\nFoo = number", 'Unexpected "type"');
      err("declare namespace\nFoo { sideEffect() }", 'Unexpected "namespace"');
      err("declare module\nFoo { sideEffect() }", 'Unexpected "module"');
      err("declare declare\nlet x = 1", 'Unexpected "declare"');
      err("declare foo", 'Unexpected "foo"');
      err("declare foo: bar", 'Unexpected "foo"');
      err("declare module : es2015", 'Unexpected "module"');
      err("export declare interface\nFoo {}", 'Unexpected "interface"');
      err("export declare abstract\nclass Foo {}", 'Unexpected "abstract"');
      // All valid "declare X" forms still emit nothing.
      exp("declare function f(): void", "");
      exp("declare class C {}", "");
      exp("declare enum E { A }", "");
      exp("declare namespace N { let x: number }", "");
      exp("declare abstract class C {}", "");
      exp("export declare function f(): void", "");
      exp("export declare const x: number", "");
      // "export abstract \n class" and "export declare \n class" fall through silently like esbuild.
      exp("export abstract\nclass Foo {}\nnew Foo", "abstract;\n\nclass Foo {\n}\nnew Foo;\n");
      exp("export declare\nclass Foo {}\nnew Foo", "declare;\n\nclass Foo {\n}\nnew Foo;\n");
      exp("export declare\nlet x = 1\nuse(x)", "declare;\nlet x = 1;\nuse(x);\n");
      // Inside an ambient body the flag is propagated for body semantics, but the whole
      // block is erased regardless, so newline-split keywords in the body are harmless.
      exp("declare namespace N { abstract\nclass Foo {} }", "");
      exp("declare namespace N { declare\nlet x: number }", "");
      exp('declare module "m" { abstract\n class Foo {} }', "");
      exp("declare global { abstract\nclass Foo {} }\nexport {}", "export {};\n");

      // Decorators before "declare"/"abstract" with a newline must still demand a class.
      err("function dec(c){return c}\n@dec declare\nclass Foo {}", 'Unexpected "declare"');
      err("function dec(c){return c}\n@dec abstract\nclass Foo {}", 'Unexpected "abstract"');
      err("function dec(c){return c}\n@dec export default abstract\nclass Foo {}", 'Unexpected "abstract"');
    });

    it("does not crash when export default abstract is an expression followed by a class", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      exp("export default abstract = 1\nclass Foo {}", "export default abstract = 1;\n\nclass Foo {\n}");
      exp("export default abstract ?? 1\nclass Foo {}", "export default abstract ?? 1;\n\nclass Foo {\n}");
      exp("export default abstract = 1", "export default abstract = 1;\n");

      exp("export default abstract class Foo { abstract bar(): void }", "export default class Foo {\n}");
      exp("export default abstract class {}", "export default class {\n}");

      err("@dec export default abstract = 1", 'Expected "class" but found end of file');
      err("@dec(() => 0) export default abstract = 1\nclass Foo {}", 'Expected "class" but found "class"');
    });

    it("scope tracking stays balanced when a contextual keyword starts a larger expression", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      exp("declare = (...t) => R;e((a) => {(u=> uge);\r\n})", "declare = (...t) => R;\ne((a) => {});\n");
      exp("declare = t => 0; () => () => 0", "declare = (t) => 0;\n");
      exp("declare = function () {}; () => () => 0", "declare = function() {};\n");
      exp("declare = t => 0; function f() { () => 0; }\nf();", "declare = (t) => 0;\nfunction f() {}\nf();\n");

      exp(
        "abstract = (t) => 0\nclass Foo { m() { return () => () => 0 } }",
        "abstract = (t) => 0;\n\nclass Foo {\n  m() {\n    return () => () => 0;\n  }\n}",
      );
      err("type = (t) => 0 Foo = number; () => () => 0", 'Expected ";" but found "Foo"');
      err("namespace = (t) => 0 Foo { () => () => 0 }", 'Expected ";" but found "Foo"');
      err("module = (t) => 0 Foo { () => () => 0 }", 'Expected ";" but found "Foo"');
    });

    it("scope tracking stays balanced for a forward-declared function inside an if", () => {
      const exp = ts.expectPrinted_;

      // A function declaration in a single-statement `if`/`else` body gets a fake
      // block scope so it can be wrapped when it has a body. A TypeScript forward
      // declaration (no body) emits nothing, so that fake block scope must be
      // discarded from the scope order; otherwise the next statement's scope is
      // read out of sync and the parser pops past the topmost scope.
      exp("if(l)function f(ag): g;\nfor (g in {}) {}", "if (l)\n  ;\nfor (g in {}) {}");
      exp("if (x) function f(): void;\nfor (y in {}) {}", "if (x)\n  ;\nfor (y in {}) {}");
      exp("if (x) {} else function g(): void;\nfor (z in {}) {}", "if (x) {}\nfor (z in {}) {}");

      // A function declaration with a body in the same position is still wrapped.
      exp("if(l)function f(ag): g {}\nfor (g in {}) {}", "if (l) {\n  function f(ag) {}\n}\nfor (g in {}) {}");

      // The exact fuzz repro: ts loader, dead-code elimination, trailing \r.
      const dce = new Bun.Transpiler({ loader: "ts", target: "browser", deadCodeElimination: true });
      expect(dce.transformSync("if(l)function f(ag): g;\r\nfor (g in {}) {}\r")).toBe(
        "if (l)\n  ;\nfor (g in {}) {}\n",
      );
    });

    it("export default interface that is not an interface declaration does not crash", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;
      const unexpected = 'Unexpected "interface"';

      // "interface" turns out to start an expression or a labeled statement, not an
      // interface declaration. None of these can be a default export value.
      err("export default interface=2", unexpected);
      err("export default interface + 1", unexpected);
      err("export default interface.foo()", unexpected);
      err("export default interface => 1", unexpected);
      err("export default interface: 2", unexpected);

      // The exact fuzz repro: tsx loader, no trailing newline.
      expect(() => transpiler.transformSync("export default interface=2")).toThrow(unexpected);

      // Same shapes through the plain JavaScript loader must not crash either.
      const js = new Bun.Transpiler({ loader: "js" });
      expect(() => js.transformSync("export default interface=2")).toThrow(unexpected);
      expect(() => js.transformSync("export default interface => 1")).toThrow(unexpected);
      expect(() => js.transformSync("export default interface: 2")).toThrow(unexpected);

      // Real interface declarations still parse and get erased.
      exp("export default interface Foo {}", "");
      exp("export default interface Foo { bar(): void }\nexport const x = 1;", "export const x = 1;\n");
    });

    it("export default of an identifier written with unicode escapes does not crash", () => {
      // `\u{66}` decodes to `f`, but the decoded buffer lives outside the source
      // contents, so the parse-time Ref is tagged AllocatedName rather than
      // SourceContentsSlice. The visit pass must still replace it with a real
      // symbol before calling record_declared_symbol.
      const exp = ts.expectPrinted_;
      exp("export default \\u{66}", "export default f");
      exp("export default \\u0066", "export default f");
      exp("export default \\u{66}oo", "export default foo");
      exp("const \\u{66} = 1; export default \\u{66};", "const f = 1;\nexport default f;\n");
      exp("export default (function \\u{66}() {})", "export default (function f() {})");
      exp("export default (class \\u{66} {})", "export default (class f {\n})");
      exp("export default function \\u{66}() {}", "export default function f() {}");
      exp("export default class \\u{66} {}", "export default class f {\n}");

      // The exact fuzz repro used the ts loader with target:"node".
      const node = new Bun.Transpiler({ loader: "ts", target: "node" });
      expect(node.transformSync("export default \\u{66}")).toBe("export default f;\n");

      // The same shape through the plain JavaScript loader.
      const js = new Bun.Transpiler({ loader: "js" });
      expect(js.transformSync("export default \\u{66}")).toBe("export default f;\n");
      expect(js.transformSync("export default \\u0066oo")).toBe("export default foo;\n");

      // exports.eliminate marks the default export dead and returns early before
      // the default_name ref is rewritten to a symbol. record_on_exit must not
      // feed that parse-time ref to record_declared_symbol.
      const elim = new Bun.Transpiler({ loader: "ts", exports: { eliminate: ["default"] } });
      expect(elim.transformSync("export default foo")).toBe("");
      expect(elim.transformSync("export default \\u{66}")).toBe("");
      expect(elim.transformSync("export default \\u{66}oo")).toBe("");
    });

    it("rejects export clauses inside a non-declare namespace", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // Fuzz repro: an export clause referencing a sibling namespace member
      // used to panic in the printer ("index out of bounds" on import_records).
      err("namespace M {\rexport import M_A = M;}\r\nexport namespace M {\rexport {M_A as a};}\r", "Unexpected {");
      err("namespace M { export import M_A = M; }\nexport namespace M { export { M_A as a }; }", "Unexpected {");

      // esbuild and tsc (TS1194) both reject export declarations in a namespace.
      err("namespace M { const x = 1; export { x }; }", "Unexpected {");
      err("namespace M { export {}; }", "Unexpected {");
      err("module M { const x = 1; export { x }; }", "Unexpected {");
      err("namespace M { export { x } from 'y'; }", "Unexpected {");
      err("namespace M { export * from 'y'; }", "Unexpected *");

      // Still allowed in ambient contexts, where the body is type-only and erased.
      exp("declare namespace M { export { x }; }", "");
      exp("declare module 'm' { export { x }; }", "");
      exp("declare namespace M { export * from 'y'; }", "");
      exp("declare namespace A { namespace B { export { x }; } }", "");

      // "export import" aliases inside a namespace keep working.
      exp("namespace M { export import M_A = M; }", "var M;\n((M) => {\n  M.M_A = M;\n})(M ||= {})");
    });

    it("should parse empty type parameters", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;
      exp("type X<> = never;var x: X", "var x");
      exp("interface X<> {};var x: X", "var x");
      err("class Foo<> {}", 'Expected identifier but found ">"');
      err("function foo<>(): void {}", 'Expected identifier but found ">"');
      err("const x: Foo<> = {}", "Unexpected >");
    });

    it("does not crash on an unterminated template literal after type arguments", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;
      err("new C<T>\n`", "Unterminated string literal");
      err("new C<T>`", "Unterminated string literal");
      err("f<T>`", "Unterminated string literal");
      exp("new C<T>`ok`", "new C`ok`;\n");
      exp("f<T>`ok`", "f`ok`;\n");
    });

    it("reports a parse error for a truncated class-in-extends without tripping the scope-order assert", async () => {
      // An unterminated class-in-extends pushes two ClassBody scopes at the same
      // EOF loc during error recovery. Run in a subprocess so the debug-only
      // scope-order assert surfaces as a test failure instead of killing the runner.
      const cases = {
        "class o extends class": 'Expected "{" but found end of file',
        "(class extends class": 'Expected "{" but found end of file',
        "class o extends (class": 'Expected "{" but found end of file',
        "class o extends class extends class": 'Expected "{" but found end of file',
      };
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const t = new Bun.Transpiler({ loader: "tsx", target: "bun" });
            const out = [];
            for (const input of ${JSON.stringify(Object.keys(cases))}) {
              try {
                t.transformSync(input);
                out.push("<no error>");
              } catch (e) {
                out.push((e instanceof AggregateError ? e.errors[0] : e).message);
              }
            }
            process.stdout.write(JSON.stringify(out));
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
        stdout: Object.values(cases),
        stderr: "",
        exitCode: 0,
      });
    });

    it("should parse infer extends ternary correctly #9959", () => {
      ts.expectPrinted_("type Foo<T> = T extends infer U ? U : never;", "");
      ts.expectPrinted_("var foo: Foo extends string | infer Foo extends string ? Foo : never", "var foo");
      ts.expectPrinted_("var foo: Foo extends string & infer Foo extends string ? Foo : never", "var foo");
    });

    it("deeply nested infer constraints in template literal types do not hang the parser", async () => {
      // Every `infer X extends` constraint attempt that backtracks gets re-parsed as
      // the `extends` clause of a conditional type. Without memoizing backtracked
      // attempts, that re-parse repeats the attempts nested inside it, so inputs that
      // nest the pattern inside template literal types take O(2^depth) time (found by
      // fuzzing Bun.build with a ~140-level input).
      const fill = (n, unit) => Buffer.alloc(n * unit.length, unit).toString();
      const depth = 128;
      // Shape found by fuzzing: every constraint attempt fails near EOF (hard error).
      const malformed =
        "type LengthDown<\r\n  ? unknown extends " + fill(depth, "`${infer own extends ") + "`${infer $Rest}`\r";
      // Valid variant: every constraint parses but is followed by "?", so every level
      // backtracks and re-parses the constraint as part of a conditional type.
      const valid =
        "type X = " + fill(depth, "`${infer o extends ") + "number" + fill(depth, " ? 0 : 1}`") + ";\nexport {};\n";

      using dir = tempDir("ts-infer-constraint-hang", {
        "malformed.ts": malformed,
        "valid.ts": valid,
        "check.ts": `
          const malformed = await Bun.build({ entrypoints: ["./malformed.ts"], target: "browser", throw: false });
          if (malformed.success) throw new Error("malformed input should fail to parse");
          const valid = await Bun.build({ entrypoints: ["./valid.ts"], target: "browser", throw: false });
          if (!valid.success) throw new Error("valid input should build: " + valid.logs.join("\\n"));
          console.log("DONE");
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "check.ts"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 30_000,
        killSignal: "SIGKILL",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toContain("DONE");
      expect(exitCode).toBe(0);
    }, 90_000);

    it("type arguments in expression require a bare '>' closer", () => {
      // TypeScript's "parseTypeArgumentsInExpression" only accepts a bare ">"
      // to close the list, so a ">=" (or ">>", ">>>", ">>=", ">>>=") forces
      // backtracking to the relational/shift interpretation. Previously we
      // split the ">=" and committed to the type-argument parse, turning e.g.
      // "f('s', x < 0, x >= 0 ? a : b)" into "f('s', x = b)".
      const exp = ts.expectPrinted_;

      exp('f("s", x < 0, x >= 0 ? "p:" + x : undefined);', 'f("s", x < 0, x >= 0 ? "p:" + x : undefined);\n');
      exp("f(x < y, x >= z);", "f(x < y, x >= z);\n");
      exp("const a = (x < 0, x >= 0 ? y : z);", "const a = (x < 0, x >= 0 ? y : z);\n");
      exp("f<x>=g<y>;", "f < x >= g;\n");
      exp("f<x>>g<y>;", "f < x >> g;\n");
      exp("f<x>>>g<y>;", "f < x >>> g;\n");
      exp("new C(a < b, a >= b);", "new C(a < b, a >= b);\n");

      // Nested type arguments still work: the inner list runs in a type
      // context and strips one ">" from ">>" before the outer closer sees it.
      exp("f<Array<number>>();", "f();\n");
      exp("f<Array<Array<number>>>();", "f();\n");
      exp("new f<Array<number>>();", "new f;\n");
      exp("const g = f<Array<number>>;", "const g = f;\n");

      // A bare ">" followed by "=" on the next token still commits.
      exp("f<x> = g<y>;", "f = g;\n");
    });

    it("does not turn '<' ... '>=' into an assignment at runtime", async () => {
      const source = `
        const out: unknown[] = [];
        const f = (...a: unknown[]) => out.push(a);
        let x: number = 5;
        f("s", x < 0, x >= 0 ? "p:" + x : undefined);
        out.push(x);
        class C { constructor(...a: unknown[]) { out.push(a); } }
        let a: number = 1, b: number = 2;
        new C(a < b, a >= b);
        out.push(a);
        console.log(JSON.stringify(out));
      `;
      using dir = tempDir("ts-ge-type-args", { "entry.ts": source });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "run", "entry.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) expect(stderr).toBe("");
      expect({ stdout: stdout.trim(), exitCode }).toEqual({
        stdout: JSON.stringify([["s", false, "p:5"], 5, [true, false], 1]),
        exitCode: 0,
      });
    });

    it.todo("instantiation expressions", async () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // TODO: fix Unexpected end of file in these cases
      // exp("f<number>", "f;\n");
      // exp("f<number, boolean>", "f;\n");
      // exp("f.g<number>", "f.g;\n");
      exp("f<number>.g", "f.g;\n");
      // exp("f<number>.g<number>", "f.g;\n");
      // exp("f['g']<number>", 'f["g"];\n');
      // exp("(f<number>)<number>", "f;\n");

      // Function call
      exp("const x1 = f<true>\n(true);", "const x1 = f(true);\n");
      // Relational expression
      // exp("const x1 = f<true>\ntrue;", "const x1 = f;\ntrue;\n");
      // Instantiation expression
      // exp("const x1 = f<true>;\n(true);", "const x1 = f;\ntrue;\n");

      // Trailing commas are not allowed
      exp("const x = Array<number>\n(0);", "const x = Array(0);\n");
      // TODO: make these errors
      // exp("const x = Array<number>;\n(0);", "const x = Array;\n0;\n");
      // err("const x = Array<number,>\n(0);", 'Expected identifier but found ">"');
      // err("const x = Array<number,>;\n(0);", 'Expected identifier but found ">"');

      exp("f<number>?.();", "f?.();\n");
      exp("f?.<number>();", "f?.();\n");
      exp("f<<T>() => T>?.();", "f?.();\n");
      exp("f?.<<T>() => T>();", "f?.();\n");

      exp("f<number>['g'];", 'f < number > ["g"];\n');

      exp("type T21 = typeof Array<string>; f();", "f();\n");
      exp("type T22 = typeof Array<string, number>; f();", "f();\n");

      exp("f<x>, g<y>;", "f, g;\n");
      exp("f<<T>() => T>;", "f;\n");
      exp("f.x<<T>() => T>;", "f.x;\n");
      exp("f['x']<<T>() => T>;", 'f["x"];\n');
      exp("f<x>g<y>;", "f < x > g;\n");
      exp("f<x>=g<y>;", "f < x >= g;\n");
      exp("f<x>>g<y>;", "f < x >> g;\n");
      exp("f<x>>>g<y>;", "f < x >>> g;\n");
      err("f<x>>=g<y>;", "Invalid assignment target");
      err("f<x>>>=g<y>;", "Invalid assignment target");
      exp("f<x> = g<y>;", "f = g;\n");
      err("f<x> > g<y>;", "Unexpected >");
      err("f<x> >> g<y>;", "Unexpected >>");
      err("f<x> >>> g<y>;", "Unexpected >>>");
      err("f<x> >= g<y>;", "Unexpected >=");
      err("f<x> >>= g<y>;", "Unexpected >>=");
      err("f<x> >>>= g<y>;", "Unexpected >>>=");
      exp("a([f<x>]);", "a([f]);\n");
      exp("f<x> ? g<y> : h<z>;", "f ? g : h;\n");
      exp("{ f<x> }", "f");
      exp("f<x> + g<y>;", "f < x > +g;\n");
      exp("f<x> - g<y>;", "f < x > -g;\n");
      exp("f<x> * g<y>;", "f * g;\n");
      exp("f<x> *= g<y>;", "f *= g;\n");
      exp("f<x> == g<y>;", "f == g;\n");
      exp("f<x> ?? g<y>;", "f ?? g;\n");
      exp("f<x> in g<y>;", "f in g;\n");
      exp("f<x> instanceof g<y>;", "f instanceof g;\n");
      exp("f<x> as g<y>;", "f;\n");
      exp("f<x> satisfies g<y>;", "f;\n");

      err("const a8 = f<number><number>;", "Unexpected ;");
      err("const b1 = f?.<number>;", "Parse error");
      // err("const b1 = f?.<number>;", 'Expected "(" but found ";"');

      // TODO: why are the JSX tests failing but only in Bun.Transpiler? They
      // work when run manually

      // See: https://github.com/microsoft/TypeScript/issues/48711
      // exp("type x = y\n<number>\nz", "z;\n");
      // exp("type x = y\n<number>\nz\n</number>", '/* @__PURE__ */ React.createElement("number", null, "z");\n');
      exp("type x = typeof y\n<number>\nz", "z;\n");
      // exp("type x = typeof y\n<number>\nz\n</number>", '/* @__PURE__ */ React.createElement("number", null, "z");\n');
      exp("interface Foo { \n (a: number): a \n <T>(): void \n }", "");
      exp("interface Foo { \n (a: number): a \n <T>(): void \n }", "");
      exp("interface Foo { \n (a: number): typeof a \n <T>(): void \n }", "");
      exp("interface Foo { \n (a: number): typeof a \n <T>(): void \n }", "");
      // err("type x = y\n<number>\nz\n</number>", "Unterminated regular expression");
      // errX(
      //   "type x = y\n<number>\nz",
      //   'Unexpected end of file before a closing "number" tag\n<stdin>: NOTE: The opening "number" tag is here:',
      // );
      err("type x = typeof y\n<number>\nz\n</number>", "Syntax Error!!");
      // errX(
      //   "type x = typeof y\n<number>\nz",
      //   'Unexpected end of file before a closing "number" tag\n<stdin>: NOTE: The opening "number" tag is here:',
      // );

      // See: https://github.com/microsoft/TypeScript/issues/48654
      exp("x<true> y", "x < true > y;\n");
      exp("x<true>\ny", "x;\ny;\n");
      exp("x<true>\nif (y) {}", "x;\nif (y)");
      exp("x<true>\nimport 'y'", 'x;\nimport"y";\n');
      exp("x<true>\nimport('y')", 'x;\nimport("y");\n');
      exp("x<true>\na(import.meta)", "x;\na(import.meta);\n");
      exp("x<true> import('y')", 'x < true > import("y");\n');
      exp("x<true> import.meta", "x < true > import.meta;\n");
      exp("new x<number> y", "new x < number > y");
      exp("new x<number>\ny", "new x;\ny");
      exp("new x<number>\nif (y) {}", "new x;\nif (y)");
      exp("new x<true>\nimport 'y'", 'new x;\nimport"y"');
      exp("new x<true>\nimport('y')", 'new x;\nimport("y")');
      exp("new x<true>\na(import.meta)", "new x;\na(import.meta)");
      exp("new x<true> import('y')", 'new x < true > import("y")');
      exp("new x<true> import.meta", "new x < true > import.meta");

      // See: https://github.com/microsoft/TypeScript/issues/48759
      err("x<true>\nimport<T>('y')", "Unexpected <");
      err("new x<true>\nimport<T>('y')", "Unexpected <");

      // See: https://github.com/evanw/esbuild/issues/2201
      // err("return Array < ;", "Unexpected ;");
      // err("return Array < > ;", "Unexpected >");
      // err("return Array < , > ;", "Unexpected ,");
      exp("return Array < number > ;", "return Array;\n");
      exp("return Array < number > 1;", "return Array < number > 1;\n");
      exp("return Array < number > +1;", "return Array < number > 1;\n");
      exp("return Array < number > (1);", "return Array(1);\n");
      exp("return Array < number >> 1;", "return Array < number >> 1;\n");
      exp("return Array < number >>> 1;", "return Array < number >>> 1;\n");
      exp("return Array < Array < number >> ;", "return Array;\n");
      exp("return Array < Array < number > > ;", "return Array;\n");
      err("return Array < Array < number > > 1;", "Unexpected >");
      exp("return Array < Array < number >> 1;", "return Array < Array < number >> 1;\n");
      err("return Array < Array < number > > +1;", "Unexpected >");
      exp("return Array < Array < number >> +1;", "return Array < Array < number >> 1;\n");
      exp("return Array < Array < number >> (1);", "return Array(1);\n");
      exp("return Array < Array < number > > (1);", "return Array(1);\n");
      exp("return Array < number > in x;", "return Array in x;\n");
      exp("return Array < Array < number >> in x;", "return Array in x;\n");
      exp("return Array < Array < number > > in x;", "return Array in x;\n");
      exp("for (var x = Array < number > in y) ;", "x = Array;\nfor (x in y)\n  ;\nvar x;\n");
      // exp("for (var x = Array < Array < number >> in y) ;", "x = Array;\nfor (var x in y)\n  ;\n");
      exp("for (var x = Array < Array < number >> in y) ;", "x = Array;\nfor (x in y)\n  ;\nvar x;\n");
      // exp("for (var x = Array < Array < number > > in y) ;", "x = Array;\nfor (var x in y)\n  ;\n");
      exp("for (var x = Array < Array < number > > in y) ;", "x = Array;\nfor (x in y)\n  ;\nvar x;\n");

      // See: https://github.com/microsoft/TypeScript/pull/49353
      exp("F<{}> 0", "F < {} > 0;\n");
      exp("F<{}> class F<T> {}", "F < {} > class F {\n};\n");
      exp("f<{}> function f<T>() {}", "f < {} > function f() {\n};\n");
      exp("F<{}>\nabc()", "F;\nabc();\n");

      // TODO: why are there two newlines here?
      exp("F<{}>()\nclass F<T> {}", "F();\n\nclass F {\n}");

      exp("f<{}>()\nfunction f<T>() {}", "let f = function() {\n};\nf()");
    });

    it("malformed enums", () => {
      const err = ts.expectParseError;

      err("enum Foo { [2]: 'hi' }", 'Expected identifier but found "["');
      err("enum [] { a }", 'Expected identifier but found "["');
    });

    it("rejects yield/await/this/super in enum initializers", () => {
      const err = ts.expectParseError;
      const exp = ts.expectPrinted_;

      // The enum body is lowered into an arrow IIFE, so an enclosing function's
      // generator/async context must not leak into initializer expressions.
      err("function *f() { enum x { y = yield 1 } }", 'Cannot use "yield" outside a generator function');
      err("async function f() { enum x { y = await 1 } }", '"await" can only be used inside an "async" function');
      err("async function f() { const enum x { y = await 1 } }", '"await" can only be used inside an "async" function');
      err("let g = async () => { enum x { y = await 1 } }", '"await" can only be used inside an "async" function');
      err("enum x { y = await 1 }", '"await" can only be used inside an "async" function');
      err("enum x { y = this }", 'Cannot use "this" here');
      err("enum x { y = () => this }", 'Cannot use "this" here');
      err("class C { m() { enum x { y = this } } }", 'Cannot use "this" here');
      err("class C extends B { m() { enum x { y = super.foo } } }", 'Unexpected "super"');
      err("class C extends B { constructor() { super(); enum x { y = super() } } }", 'Unexpected "super"');
      err("class C { static { enum x { y = super.foo } } }", 'Unexpected "super"');
      err("declare enum x { y = await 1 }", '"await" can only be used inside an "async" function');
      err("declare enum x { y = this }", 'Cannot use "this" here');

      // A nested function establishes its own context, so these remain valid.
      exp(
        "function *f() { enum x { y = (function*() { yield 1 })() } }",
        'function* f() {\n  let x;\n  ((x) => {\n    x[x["y"] = function* () {\n      yield 1;\n    }()] = "y";\n  })(x ||= {});\n}',
      );
      exp(
        "async function f() { enum x { y = (async () => await 1)() } }",
        'async function f() {\n  let x;\n  ((x) => {\n    x[x["y"] = (async () => await 1)()] = "y";\n  })(x ||= {});\n}',
      );
      exp(
        "enum x { y = (function() { return this })() }",
        'var x;\n((x) => {\n  x[x["y"] = function() {\n    return this;\n  }()] = "y";\n})(x ||= {})',
      );
      // The enclosing context is restored after the body: sibling statements
      // keep their yield/await/super permissions.
      exp(
        "function *f() { enum x { y = 1 } yield 1; }",
        'function* f() {\n  let x;\n  ((x) => {\n    x[x["y"] = 1] = "y";\n  })(x ||= {});\n  yield 1;\n}',
      );
      exp(
        "async function f() { enum x { y = 1 } await 1; }",
        'async function f() {\n  let x;\n  ((x) => {\n    x[x["y"] = 1] = "y";\n  })(x ||= {});\n  await 1;\n}',
      );
      exp(
        "class C extends B { m() { enum x { y = 1 } super.foo(); } }",
        'class C extends B {\n  m() {\n    let x;\n    ((x) => {\n      x[x["y"] = 1] = "y";\n    })(x ||= {});\n    super.foo();\n  }\n}',
      );
    });

    it("rejects await/this/return in namespace bodies", () => {
      const err = ts.expectParseError;
      const exp = ts.expectPrinted_;

      err("namespace x { export const y = await 1; }", '"await" can only be used inside an "async" function');
      err("namespace x { await 1; }", '"await" can only be used inside an "async" function');
      err("namespace x { return 1; }", "A return statement cannot be used here");
      err("namespace x { return; }", "A return statement cannot be used here");
      err("namespace x { const y: string = this; }", 'Cannot use "this" here');
      err("namespace x { export const y = () => this; }", 'Cannot use "this" here');
      err("namespace x.y { return 1; }", "A return statement cannot be used here");
      err("module x { return 1; }", "A return statement cannot be used here");
      err("declare namespace x { export const y = this; }", 'Cannot use "this" here');
      err("namespace x { for await (const y of []); }", 'Cannot use "await" outside an async function');

      // The namespace body lowers into a non-async arrow, where "await" is a
      // valid binding identifier; the module-level reserved-word rule must
      // not leak into it.
      exp("namespace x { let await = 1; }", "var x;\n((x) => {\n  let await = 1;\n})(x ||= {})");
      exp(
        "namespace x { export function f() { return 1; } }",
        "var x;\n((x) => {\n  function f() {\n    return 1;\n  }\n  x.f = f;\n})(x ||= {})",
      );
      exp(
        "namespace x { export const y = async () => await 1; }",
        "var x;\n((x) => {\n  x.y = async () => await 1;\n})(x ||= {})",
      );
      // Class methods and fields introduce their own "this" binding.
      exp(
        "namespace x { export class C { m() { return this } } }",
        "var x;\n((x) => {\n\n  class C {\n    m() {\n      return this;\n    }\n  }\n  x.C = C;\n})(x ||= {})",
      );
      exp(
        "namespace x { export class C { f = this } }",
        "var x;\n((x) => {\n\n  class C {\n    f = this;\n  }\n  x.C = C;\n})(x ||= {})",
      );
      // The enclosing context is restored after the body: top-level await is
      // still accepted immediately after a namespace.
      exp("namespace x { export const y = 1; } await 1;", "var x;\n((x) => {\n  x.y = 1;\n})(x ||= {});\nawait 1");
    });

    describe.each([
      ["namespace x { export const y = VALUE }", "x.y"],
      ["namespace x.z { export const y = VALUE }", "x.z.y"],
      ["namespace x { export namespace z { export const y = VALUE } }", "x.z.y"],
      ["enum x { y = VALUE }", "x.y"],
      ["namespace x { export enum z { y = VALUE } }", "x.z.y"],
    ])("this in %s", (container, result) => {
      it.each([
        "new (class { n = 1; m(a = this.n) { return a } })().m()",
        "(class { static n = 1; static m(a = this.n) { return a } }).m()",
        "new (class { n = 1; #m(a = this.n) { return a } m() { return this.#m() } })().m()",
        "new (class { n = 1; *m(a = this.n) { yield a } })().m().next().value",
        "new (class { n = 1; constructor(public a = this.n) {} })().a",
        "Object.assign(new (class { n = 1; a; set m({ a = this.n }) { this.a = a } })(), { m: {} }).a",
        "({ n: 1, m(a = this.n) { return a } }).m()",
        "Object.assign({ n: 1, a: 0, set m([a = this.n]) { this.a = a } }, { m: [] }).a",
        "(function (this: any, a = this.n) { return a }).call({ n: 1 })",
        "(function (this: any, { [this.k]: a }) { return a }).call({ k: 'n' }, { n: 1 })",
        "(function (this: any, ...[a = this.n]) { return a }).call({ n: 1 })",
        "(function (this: any, a = () => this.n) { return a() }).call({ n: 1 })",
        "(function (this: any, a = (b = this.n) => b) { return a() }).call({ n: 1 })",
        "(function (this: any, a = <T,>(b = this.n) => b) { return a() }).call({ n: 1 })",
        "(function (this: any, a = true ? (b): any => this.n : 0) { return a() }).call({ n: 1 })",
        "(function (this: any, a = class extends this.B {}) { return a.n }).call({ B: class { static n = 1 } })",
        "(function (this: any, a = { [this.k]: 1 }) { return a.n }).call({ k: 'n' })",
        "(() => { function f(this: any, a = this.n) { return a } return f.call({ n: 1 }) })()",
        "((a = function (this: any, b = this.n) { return b }) => a.call({ n: 1 }))()",
        "(false ? (b) : c => function (this: any, a = this.n) { return a })().call({ n: 1 })",
      ])("is the receiver in the parameters of %s", value => {
        expect(new Function(`${ts.parsed(container.replace("VALUE", value))}; return ${result}`)()).toBe(1);
      });

      it.each([
        "(a = this) => a",
        "async (a = this) => a",
        "<T,>(a = this) => a",
        "({ a = this }) => a",
        "(a = function (b = 1) {}, c = this) => a",
        "[function (a = 1) {}, this]",
        "[{ m(a = 1) {} }, this]",
        "[x ? (b) : c => function (a = 1) {}, this]",
        "{ [this.k](a = 1) {} }",
        "class { m(a = 1) {} [this.k]() {} }",
        "class extends this.B { m(a = 1) {} }",
        "class { @d(this) m(a = 1) {} }",
        "function (a = () => { enum z { y = this } }) {}",
      ])("is rejected in %s", value => {
        ts.expectParseError(container.replace("VALUE", value), 'Cannot use "this" here');
      });
    });

    it("allows this in the parameters of a declaration in a namespace", () => {
      ts.expectPrinted_(
        "namespace x { export function f(this: any, a = this.n) {} }",
        "var x;\n((x) => {\n  function f(a = this.n) {}\n  x.f = f;\n})(x ||= {})",
      );
      ts.expectPrinted_(
        "namespace x { export class C { m(a = this.n) {} } }",
        "var x;\n((x) => {\n\n  class C {\n    m(a = this.n) {}\n  }\n  x.C = C;\n})(x ||= {})",
      );
      ts.expectParseError("namespace x { function f(a = 1) {} this }", 'Cannot use "this" here');
      ts.expectParseError("namespace x { function f(a?): void; function f(a) {} this }", 'Cannot use "this" here');
    });

    it.each([true, false])("this in a namespace with experimentalDecorators: %p", experimentalDecorators => {
      const transpiler = new Bun.Transpiler({
        loader: "ts",
        tsconfig: { compilerOptions: { experimentalDecorators } },
      });
      const errors = member => {
        try {
          transpiler.transformSync(`namespace x { export class C { ${member} } }`);
          return [];
        } catch (e) {
          return (e.errors ?? [e]).map(it => it.message);
        }
      };
      expect(errors("m(@d() a = this) {}")).toEqual([]);
      expect(errors("m(@d() a, b = this) {}")).toEqual([]);
      expect(errors("@d() m(a = this) {}")).toEqual([]);
      expect(errors("m(@d(function (b = this) {}) a) {}")).toEqual([]);
      expect(errors("m(@d(this) a) {}")).toEqual(['Cannot use "this" here']);
      expect(errors("m(a = this, @d(() => this) b) {}")).toEqual(['Cannot use "this" here']);
      expect(errors("constructor(@d(this) a) {}")).toEqual(['Cannot use "this" here']);
    });

    it("doesn't crash with functions assigned to enum values", () => {
      const exp = ts.expectPrinted_;

      expect(
        ts.transpiledOutput(
          `
enum ABC {
  A = () => {},
}
function foo() {}
`,
          "hi",
        ),
      ).toMatchInlineSnapshot(`
        "var ABC;
        ((ABC) => {
          ABC[ABC["A"] = () => {}] = "A";
        })(ABC ||= {});
        function foo() {}
        "
      `);
    });

    // TODO: fix all the cases that report generic "Parse error"
    it("types", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      exp("let x: T extends number\n ? T\n : number", "let x;\n");
      exp("let x: {y: T extends number ? T : number}", "let x;\n");
      exp("let x: {y: T \n extends: number}", "let x;\n");
      exp("let x: {y: T \n extends?: number}", "let x;\n");
      exp("let x: (number | string)[]", "let x;\n");
      exp("let x: [string[]?]", "let x;\n");
      exp("let x: [number?, string?]", "let x;\n");
      exp("let x: [a: number, b?: string, ...c: number[]]", "let x;\n");
      exp("type x =\n A\n | B\n C", "C;\n");
      exp("type x =\n | A\n | B\n C", "C;\n");
      exp("type x =\n A\n & B\n C", "C;\n");
      exp("type x =\n & A\n & B\n C", "C;\n");
      exp("type x = [-1, 0, 1]\na([])", "a([]);\n");
      exp("type x = [-1n, 0n, 1n]\na([])", "a([]);\n");
      exp("type x = {0: number, readonly 1: boolean}\na([])", "a([]);\n");
      exp("type x = {'a': number, readonly 'b': boolean}\na([])", "a([]);\n");
      exp("type\nFoo = {}", "type;\nFoo = {};\n");
      exp("export type\n{ Foo } \n x", "x;\n");
      exp("export type\n* from 'foo' \n x", "x;\n");
      exp("export type\n* as ns from 'foo' \n x", "x;\n");
      err("export type\nFoo = {}", 'Unexpected newline after "type"');
      exp("let x: {x: 'a', y: false, z: null}", "let x;\n");
      exp("let x: {foo(): void}", "let x;\n");
      exp("let x: {['x']: number}", "let x;\n");
      exp("let x: {['x'](): void}", "let x;\n");
      exp("let x: {[key: string]: number}", "let x;\n");
      exp("let x: {[keyof: string]: number}", "let x;\n");
      exp("let x: {[readonly: string]: number}", "let x;\n");
      exp("let x: {[infer: string]: number}", "let x;\n");
      exp("let x: [keyof: string]", "let x;\n");
      exp("let x: [readonly: string]", "let x;\n");
      exp("let x: [infer: string]", "let x;\n");
      exp("let x: [keyof?: string]", "let x;\n");
      exp("let x: [readonly?: string]", "let x;\n");
      exp("let x: [infer?: string]", "let x;\n");
      exp("let x: [import?: string]", "let x;\n");
      exp("let x: [new?: string]", "let x;\n");
      exp("let x: [typeof?: string]", "let x;\n");
      exp("let x: [function?: string]", "let x;\n");
      exp("let x: [a: number, readonly?: string, ...infer: number[]]", "let x;\n");
      err("let x: A extends B ? keyof : string", "Unexpected :");
      err("let x: A extends B ? readonly : string", "Unexpected :");
      err("let x: A extends B ? infer : string", 'Expected identifier but found ":"');
      err("let x: {[new: string]: number}", 'Expected "(" but found ":"');
      err("let x: {[import: string]: number}", 'Expected "(" but found ":"');
      err("let x: {[typeof: string]: number}", 'Expected identifier but found ":"');
      exp("let x: () => void = Foo", "let x = Foo;\n");
      exp("let x: new () => void = Foo", "let x = Foo;\n");
      exp("let x = 'x' as keyof T", 'let x = "x";\n');
      exp("let x = [1] as readonly [number]", "let x = [1];\n");
      exp("let x = 'x' as keyof typeof Foo", 'let x = "x";\n');
      exp("let fs: typeof import('fs') = require('fs')", 'let fs = require("fs");\n');
      exp("let fs: typeof import('fs').exists = require('fs').exists", 'let fs = require("fs").exists;\n');
      exp("let fs: typeof import('fs', { assert: { type: 'json' } }) = require('fs')", 'let fs = require("fs");\n');
      exp(
        "let fs: typeof import('fs', { assert: { 'resolution-mode': 'import' } }) = require('fs')",
        'let fs = require("fs");\n',
      );
      exp("let x: <T>() => Foo<T>", "let x;\n");
      exp("let x: new <T>() => Foo<T>", "let x;\n");
      exp("let x: <T extends object>() => Foo<T>", "let x;\n");
      exp("let x: new <T extends object>() => Foo<T>", "let x;\n");
      exp("type Foo<T> = {[P in keyof T]?: T[P]}", "");
      exp("type Foo<T> = {[P in keyof T]+?: T[P]}", "");
      exp("type Foo<T> = {[P in keyof T]-?: T[P]}", "");
      exp("type Foo<T> = {readonly [P in keyof T]: T[P]}", "");
      exp("type Foo<T> = {-readonly [P in keyof T]: T[P]}", "");
      exp("type Foo<T> = {+readonly [P in keyof T]: T[P]}", "");
      exp("type Foo<T> = {[infer in T]?: Foo}", "");
      exp("type Foo<T> = {[keyof in T]?: Foo}", "");
      exp("type Foo<T> = {[asserts in T]?: Foo}", "");
      exp("type Foo<T> = {[abstract in T]?: Foo}", "");
      exp("type Foo<T> = {[readonly in T]?: Foo}", "");
      exp("type Foo<T> = {[satisfies in T]?: Foo}", "");
      exp("let x: number! = y", "let x = y;\n");
      // TODO: dead code elimination causes this to become "y;\n" because !
      // operator is side effect free on an identifier
      // exp("let x: number \n !y", "let x;\n!y;\n");
      exp("const x: unique = y", "const x = y;\n");
      exp("const x: unique<T> = y", "const x = y;\n");
      exp("const x: unique\nsymbol = y", "const x = y;\n");
      exp("let x: typeof a = y", "let x = y;\n");
      exp("let x: typeof a.b = y", "let x = y;\n");
      exp("let x: typeof a.if = y", "let x = y;\n");
      exp("let x: typeof if.a = y", "let x = y;\n");
      exp("let x: typeof readonly = y", "let x = y;\n");
      err("let x: typeof readonly Array", 'Expected ";" but found "Array"');
      exp("let x: `y`", "let x;\n");
      err("let x: tag`y`", 'Expected ";" but found "`y`"');
      exp("let x: { <A extends B>(): c.d \n <E extends F>(): g.h }", "let x;\n");
      // exp("type x = a.b \n <c></c>", '/* @__PURE__ */ React.createElement("c", null);\n');
      exp("type Foo = a.b \n | c.d", "");
      exp("type Foo = a.b \n & c.d", "");
      exp("type Foo = \n | a.b \n | c.d", "");
      exp("type Foo = \n & a.b \n & c.d", "");
      exp("type Foo = Bar extends [infer T] ? T : null", "");
      exp("type Foo = Bar extends [infer T extends string] ? T : null", "");
      exp("type Foo = {} extends infer T extends {} ? A<T> : never", "");
      exp("type Foo = {} extends (infer T extends {}) ? A<T> : never", "");
      exp("let x: A extends B<infer C extends D> ? D : never", "let x;\n");
      exp("let x: A extends B<infer C extends D ? infer C : never> ? D : never", "let x;\n");
      exp("type Foo = `${infer T extends `${infer U extends `${infer V}`}`}`", "");
      exp("type Foo = `${infer T extends `${infer U extends string ? 1 : 2}` ? 3 : 4}`", "");
      exp("let x: T extends infer U extends `${infer V extends W ? 1 : 2}` ? U : never", "let x;\n");
      exp("let x: ([e1, e2, ...es]: any) => any", "let x;\n");
      exp("let x: (...[e1, e2, es]: any) => any", "let x;\n");
      exp("let x: (...[e1, e2, ...es]: any) => any", "let x;\n");
      exp("let x: (y, [e1, e2, ...es]: any) => any", "let x;\n");
      exp("let x: (y, ...[e1, e2, es]: any) => any", "let x;\n");
      exp("let x: (y, ...[e1, e2, ...es]: any) => any", "let x;\n");

      exp("let x: A.B<X.Y>", "let x;\n");
      exp("let x: A.B<X.Y>=2", "let x = 2;\n");
      exp("let x: A.B<X.Y<Z>>", "let x;\n");
      exp("let x: A.B<X.Y<Z>>=2", "let x = 2;\n");
      exp("let x: A.B<X.Y<Z<T>>>", "let x;\n");
      exp("let x: A.B<X.Y<Z<T>>>=2", "let x = 2;\n");

      exp("a((): A<T>=> 0)", "a(() => 0);\n");
      exp("a((): A<B<T>>=> 0)", "a(() => 0);\n");
      exp("a((): A<B<C<T>>>=> 0)", "a(() => 0);\n");

      exp("let foo: any\n<x>y", "let foo;\ny;\n");
      // expectPrintedTSX(t, "let foo: any\n<x>y</x>", 'let foo;\n/* @__PURE__ */ React.createElement("x", null, "y");\n');
      err("let foo: (any\n<x>y)", 'Expected ")" but found "<"');

      exp("let foo = bar as (null)", "let foo = bar;\n");
      exp("let foo = bar\nas (null)", "let foo = bar;\nas(null);\n");
      err("let foo = (bar\nas (null))", 'Expected ")" but found "as"');

      exp("a as any ? b : c;", "a ? b : c;\n");
      exp("a as any ? async () => b : c;", "a || c;\n");

      exp("foo as number extends Object ? any : any;", "foo;\n");
      exp("foo as number extends Object ? () => void : any;", "foo;\n");
      exp(
        "let a = b ? c : d as T extends T ? T extends T ? T : never : never ? e : f;",
        "let a = b ? c : d ? e : f;\n",
      );
      err("type a = b extends c", 'Expected "?" but found end of file');
      err("type a = b extends c extends d", 'Expected "?" but found "extends"');
      err("type a = b ? c : d", 'Expected ";" but found "?"');

      exp("let foo: keyof Object = 'toString'", 'let foo = "toString";\n');
      exp("let foo: keyof\nObject = 'toString'", 'let foo = "toString";\n');
      exp("let foo: (keyof\nObject) = 'toString'", 'let foo = "toString";\n');

      exp("type Foo = Array<<T>(x: T) => T>\n x", "x;\n");
      // expectPrintedTSX(t, "<Foo<<T>(x: T) => T>/>", "/* @__PURE__ */ React.createElement(Foo, null);\n");

      // Certain built-in types do not accept type parameters
      exp("x as 1 < 1", "x < 1;\n");
      exp("x as 1n < 1", "x < 1;\n");
      exp("x as -1 < 1", "x < 1;\n");
      exp("x as -1n < 1", "x < 1;\n");
      exp("x as '' < 1", "x < 1;\n");
      exp("x as `` < 1", "x < 1;\n");
      exp("x as any < 1", "x < 1;\n");
      exp("x as bigint < 1", "x < 1;\n");
      exp("x as false < 1", "x < 1;\n");
      exp("x as never < 1", "x < 1;\n");
      exp("x as null < 1", "x < 1;\n");
      exp("x as number < 1", "x < 1;\n");
      exp("x as object < 1", "x < 1;\n");
      exp("x as string < 1", "x < 1;\n");
      exp("x as symbol < 1", "x < 1;\n");
      exp("x as this < 1", "x < 1;\n");
      exp("x as true < 1", "x < 1;\n");
      exp("x as undefined < 1", "x < 1;\n");
      exp("x as unique symbol < 1", "x < 1;\n");
      exp("x as unknown < 1", "x < 1;\n");
      exp("x as void < 1", "x < 1;\n");
      err("x as Foo < 1", 'Expected ">" but found end of file');

      // These keywords are valid tuple labels
      exp("type _false = [false: string]", "");
      exp("type _function = [function: string]", "");
      exp("type _import = [import: string]", "");
      exp("type _new = [new: string]", "");
      exp("type _null = [null: string]", "");
      exp("type _this = [this: string]", "");
      exp("type _true = [true: string]", "");
      exp("type _typeof = [typeof: string]", "");
      exp("type _void = [void: string]", "");

      // These keywords are invalid tuple labels
      err("type _break = [break: string]", "Unexpected break");
      err("type _case = [case: string]", "Unexpected case");
      err("type _catch = [catch: string]", "Unexpected catch");
      err("type _class = [class: string]", "Unexpected class");
      err("type _const = [const: string]", 'Unexpected "const"');
      err("type _continue = [continue: string]", "Unexpected continue");
      err("type _debugger = [debugger: string]", "Unexpected debugger");
      err("type _default = [default: string]", "Unexpected default");
      err("type _delete = [delete: string]", "Unexpected delete");
      err("type _do = [do: string]", "Unexpected do");
      err("type _else = [else: string]", "Unexpected else");
      err("type _enum = [enum: string]", "Unexpected enum");
      err("type _export = [export: string]", "Unexpected export");
      err("type _extends = [extends: string]", "Unexpected extends");
      err("type _finally = [finally: string]", "Unexpected finally");
      err("type _for = [for: string]", "Unexpected for");
      err("type _if = [if: string]", "Unexpected if");
      err("type _in = [in: string]", "Unexpected in");
      err("type _instanceof = [instanceof: string]", "Unexpected instanceof");
      err("type _return = [return: string]", "Unexpected return");
      err("type _super = [super: string]", "Unexpected super");
      err("type _switch = [switch: string]", "Unexpected switch");
      err("type _throw = [throw: string]", "Unexpected throw");
      err("type _try = [try: string]", "Unexpected try");
      err("type _var = [var: string]", "Unexpected var");
      err("type _while = [while: string]", "Unexpected while");
      err("type _with = [with: string]", "Unexpected with");

      // TypeScript 4.1
      exp("let foo: `${'a' | 'b'}-${'c' | 'd'}` = 'a-c'", 'let foo = "a-c";\n');

      // TypeScript 4.2
      exp("let x: abstract new () => void = Foo", "let x = Foo;\n");
      exp("let x: abstract new <T>() => Foo<T>", "let x;\n");
      exp("let x: abstract new <T extends object>() => Foo<T>", "let x;\n");
      err("let x: abstract () => void = Foo", 'Expected ";" but found "("');
      err("let x: abstract <T>() => Foo<T>", 'Expected ";" but found "("');
      err("let x: abstract <T extends object>() => Foo<T>", 'Expected "?" but found ">"');

      // TypeScript 4.7
      // jsxErrorArrow := "The character \">\" is not valid inside a JSX element\n" +
      //   "NOTE: Did you mean to escape it as \"{'>'}\" instead?\n"
      exp("type Foo<in T> = T", "");
      exp("type Foo<out T> = T", "");
      exp("type Foo<in out> = T", "");
      exp("type Foo<out out> = T", "");
      exp("type Foo<in out out> = T", "");
      exp("type Foo<in X, out Y> = [X, Y]", "");
      exp("type Foo<out X, in Y> = [X, Y]", "");
      exp("type Foo<out X, out Y extends keyof X> = [X, Y]", "");
      err("type Foo<i\\u006E T> = T", 'Expected identifier but found "i\\u006E"');
      err("type Foo<ou\\u0074 T> = T", 'Expected ">" but found "T"');
      err("type Foo<in in> = T", 'The modifier "in" is not valid here');
      err("type Foo<out in> = T", 'The modifier "in" is not valid here');
      err("type Foo<out in T> = T", 'The modifier "in" is not valid here');
      err("type Foo<public T> = T", 'Expected ">" but found "T"');
      err("type Foo<in out in T> = T", 'The modifier "in" is not valid here');
      err("type Foo<in out out T> = T", 'The modifier "out" is not valid here');
      exp("class Foo<in T> {}", "class Foo {\n}");
      exp("class Foo<out T> {}", "class Foo {\n}");
      exp("export default class Foo<in T> {}", "export default class Foo {\n}");
      exp("export default class Foo<out T> {}", "export default class Foo {\n}");
      exp("export default class <in T> {}", "export default class {\n}");
      exp("export default class <out T> {}", "export default class {\n}");
      exp("interface Foo<in T> {}", "");
      exp("interface Foo<out T> {}", "");
      exp("declare class Foo<in T> {}", "");
      exp("declare class Foo<out T> {}", "");
      exp("declare interface Foo<in T> {}", "");
      exp("declare interface Foo<out T> {}", "");
      err("function foo<in T>() {}", 'The modifier "in" is not valid here');
      err("function foo<out T>() {}", 'The modifier "out" is not valid here');
      err("export default function foo<in T>() {}", 'The modifier "in" is not valid here');
      err("export default function foo<out T>() {}", 'The modifier "out" is not valid here');
      err("export default function <in T>() {}", 'The modifier "in" is not valid here');
      err("export default function <out T>() {}", 'The modifier "out" is not valid here');
      // "out" is a name unless another name follows. "a << out" is first read as the type arguments "<<out>() => T>".
      exp("x = a << out", "x = a << out;\n");
      exp("x = (a << out) + 1", "x = (a << out) + 1;\n");
      exp("x = a << out as number", "x = a << out;\n");
      exp("x = a << out in b", "x = a << out in b;\n");
      exp("x = a << out\nconst y = 1", "x = a << out;\nconst y = 1;\n");
      err("x = a << out T", 'Expected ";" but found "T"');
      exp("foo<<out>(x: out) => out>(y)", "foo(y);\n");
      exp("function foo<out>(x: out) {}", "function foo(x) {}");
      exp("function foo<T, out extends T = T>(x: out) {}", "function foo(x) {}");
      exp("x = <out,>(x: out) => x", "x = (x) => x;\n");
      exp("let x: <out>(x: out) => void", "let x;\n");
      exp("let x: { y<out>(): out }", "let x;\n");
      exp("class Foo { foo<out>(x: out) {} }", "class Foo {\n  foo(x) {}\n}");
      err("function foo<out const T>() {}", 'The modifier "out" is not valid here');
      err("let foo: Foo<in T>", "Unexpected in");
      err("let foo: Foo<out T>", 'Expected ">" but found "T"');
      err("declare function foo<in T>()", 'The modifier "in" is not valid here');
      err("declare function foo<out T>()", 'The modifier "out" is not valid here');
      err("declare let foo: Foo<in T>", "Unexpected in");
      err("declare let foo: Foo<out T>", 'Expected ">" but found "T"');
      exp("Foo = class <in T> {}", "Foo = class {\n}");
      exp("Foo = class <out T> {}", "Foo = class {\n}");
      exp("Foo = class Bar<in T> {}", "Foo = class Bar {\n}");
      exp("Foo = class Bar<out T> {}", "Foo = class Bar {\n}");
      err("foo = function <in T>() {}", 'The modifier "in" is not valid here');
      err("foo = function <out T>() {}", 'The modifier "out" is not valid here');
      err("class Foo { foo<in T>(): T {} }", 'The modifier "in" is not valid here');
      err("class Foo { foo<out T>(): T {} }", 'The modifier "out" is not valid here');
      err("foo = { foo<in T>(): T {} }", 'The modifier "in" is not valid here');
      err("foo = { foo<out T>(): T {} }", 'The modifier "out" is not valid here');
      err("<in T>() => {}", 'The modifier "in" is not valid here');
      err("<out T>() => {}", 'The modifier "out" is not valid here');
      err("<in T, out T>() => {}", 'The modifier "in" is not valid here');
      err("let x: <in T>() => {}", 'The modifier "in" is not valid here');
      err("let x: <out T>() => {}", 'The modifier "out" is not valid here');
      err("let x: <in T, out T>() => {}", 'The modifier "in" is not valid here');
      err("let x: new <in T>() => {}", 'The modifier "in" is not valid here');
      err("let x: new <out T>() => {}", 'The modifier "out" is not valid here');
      err("let x: new <in T, out T>() => {}", 'The modifier "in" is not valid here');

      err("let x: { y<in T>(): any }", 'The modifier "in" is not valid here');
      err("let x: { y<out T>(): any }", 'The modifier "out" is not valid here');
      err("let x: new <in T, out T>() => {}", 'The modifier "in" is not valid here');

      // expectPrintedTSX(t, "<in T></in>", "/* @__PURE__ */ React.createElement(\"in\", { T: true });\n")
      // expectPrintedTSX(t, "<out T></out>", "/* @__PURE__ */ React.createElement(\"out\", { T: true });\n")
      // expectPrintedTSX(t, "<in out T></in>", "/* @__PURE__ */ React.createElement(\"in\", { out: true, T: true });\n")
      // expectPrintedTSX(t, "<out in T></out>", "/* @__PURE__ */ React.createElement(\"out\", { in: true, T: true });\n")
      // expectPrintedTSX(t, "<in T extends={true}></in>", "/* @__PURE__ */ React.createElement(\"in\", { T: true, extends: true });\n")
      // expectPrintedTSX(t, "<out T extends={true}></out>", "/* @__PURE__ */ React.createElement(\"out\", { T: true, extends: true });\n")
      // expectPrintedTSX(t, "<in out T extends={true}></in>", "/* @__PURE__ */ React.createElement(\"in\", { out: true, T: true, extends: true });\n")
      // errX(t, "<in T,>() => {}", "Expected \">\" but found \",\"\n")
      // errX(t, "<out T,>() => {}", "Expected \">\" but found \",\"\n")
      // errX(t, "<in out T,>() => {}", "Expected \">\" but found \",\"\n")
      // errX(t, "<in T extends any>() => {}", jsxErrorArrow+"Unexpected end of file before a closing \"in\" tag\n<stdin>: NOTE: The opening \"in\" tag is here:\n")
      // errX(t, "<out T extends any>() => {}", jsxErrorArrow+"Unexpected end of file before a closing \"out\" tag\n<stdin>: NOTE: The opening \"out\" tag is here:\n")
      // errX(t, "<in out T extends any>() => {}", jsxErrorArrow+"Unexpected end of file before a closing \"in\" tag\n<stdin>: NOTE: The opening \"in\" tag is here:\n")
      exp("class Container { get data(): typeof this.#data {} }", "class Container {\n  get data() {}\n}");
      exp("const a: typeof this.#a = 1;", "const a = 1;\n");
      err("const a: typeof #a = 1;", 'Expected identifier but found "#a"');

      // TypeScript 5.0
      exp("class Foo<const T> {}", "class Foo {\n}");
      exp("class Foo<const T extends X> {}", "class Foo {\n}");
      exp("Foo = class <const T> {}", "Foo = class {\n}");
      exp("Foo = class Bar<const T> {}", "Foo = class Bar {\n}");
      exp("function foo<const T>() {}", "function foo() {}");
      exp("foo = function <const T>() {}", "foo = function() {}");
      exp("foo = function bar<const T>() {}", "foo = function bar() {}");
      exp("class Foo { bar<const T>() {} }", "class Foo {\n  bar() {}\n}");
      exp("interface Foo { bar<const T>(): T }", "");
      exp("interface Foo { new bar<const T>(): T }", "");
      exp("let x: { bar<const T>(): T }", "let x;\n");
      exp("let x: { new bar<const T>(): T }", "let x;\n");
      exp("foo = { bar<const T>() {} }", "foo = { bar() {} }");
      exp("x = <const>(y)", "x = y;\n");
      exp("export let f = <const T>() => {}", "export let f = () => {};\n");
      exp("export let f = <const const T>() => {}", "export let f = () => {};\n");
      exp("export let f = async <const T>() => {}", "export let f = async () => {};\n");
      exp("export let f = async <const const T>() => {}", "export let f = async () => {};\n");
      exp("let x: <const T>() => T = y", "let x = y;\n");
      exp("let x: <const const T>() => T = y", "let x = y;\n");
      exp("let x: new <const T>() => T = y", "let x = y;\n");
      exp("let x: new <const const T>() => T = y", "let x = y;\n");
      err("type Foo<const T> = T", 'The modifier "const" is not valid here');
      err("interface Foo<const T> {}", 'The modifier "const" is not valid here');
      err("let x: <const>() => {}", 'Expected identifier but found ">"');
      err("let x: new <const>() => {}", 'Expected identifier but found ">"');
      err("let x: Foo<const T>", 'Expected ">" but found "T"');
      err("x = <T,>(y)", 'Expected "=>" but found end of file');
      err("x = <const T>(y)", 'Expected "=>" but found end of file');
      err("x = <T extends X>(y)", 'Expected "=>" but found end of file');
      err("x = async <T,>(y)", 'Expected "=>" but found end of file');
      err("x = async <const T>(y)", 'Expected "=>" but found end of file');
      err("x = async <T extends X>(y)", 'Expected "=>" but found end of file');
      err("x = <const const>() => {}", 'Expected ">" but found "const"');
      exp("class Foo<const const const T> {}", "class Foo {\n}");
      exp("class Foo<const in out T> {}", "class Foo {\n}");
      exp("class Foo<in const out T> {}", "class Foo {\n}");
      exp("class Foo<in out const T> {}", "class Foo {\n}");
      exp("class Foo<const in const out const T> {}", "class Foo {\n}");
      err("class Foo<in const> {}", 'Expected identifier but found ">"');
      err("class Foo<out const> {}", 'Expected identifier but found ">"');
      err("class Foo<in out const> {}", 'Expected identifier but found ">"');
      // expectPrintedTSX(t, "<const>(x)</const>", '/* @__PURE__ */ React.createElement("const", null, "(x)");\n');
      // expectPrintedTSX(t, "<const const/>", '/* @__PURE__ */ React.createElement("const", { const: true });\n');
      // expectPrintedTSX(t, "<const const></const>", '/* @__PURE__ */ React.createElement("const", { const: true });\n');
      // expectPrintedTSX(t, "<const T/>", '/* @__PURE__ */ React.createElement("const", { T: true });\n');
      // expectPrintedTSX(t, "<const T></const>", '/* @__PURE__ */ React.createElement("const", { T: true });\n');
      // expectPrintedTSX(
      //   t,
      //   "<const T>(y) = {}</const>",
      //   '/* @__PURE__ */ React.createElement("const", { T: true }, "(y) = ");\n',
      // );
      // expectPrintedTSX(
      //   t,
      //   "<const T extends/>",
      //   '/* @__PURE__ */ React.createElement("const", { T: true, extends: true });\n',
      // );
      // expectPrintedTSX(
      //   t,
      //   "<const T extends></const>",
      //   '/* @__PURE__ */ React.createElement("const", { T: true, extends: true });\n',
      // );
      // expectPrintedTSX(
      //   t,
      //   "<const T extends>(y) = {}</const>",
      //   '/* @__PURE__ */ React.createElement("const", { T: true, extends: true }, "(y) = ");\n',
      // );
      // expectPrintedTSX(t, "<const T,>() => {}", "() => {};\n");
      // expectPrintedTSX(t, "<const T, X>() => {}", "() => {};\n");
      // expectPrintedTSX(t, "<const T, const X>() => {}", "() => {};\n");
      // expectPrintedTSX(t, "<const T, const const X>() => {}", "() => {};\n");
      // expectPrintedTSX(t, "<const T extends X>() => {}", "() => {};\n");
      // expectPrintedTSX(t, "async <const T,>() => {}", "async () => {};\n");
      // expectPrintedTSX(t, "async <const T, X>() => {}", "async () => {};\n");
      // expectPrintedTSX(t, "async <const T, const X>() => {}", "async () => {};\n");
      // expectPrintedTSX(t, "async <const T, const const X>() => {}", "async () => {};\n");
      // expectPrintedTSX(t, "async <const T extends X>() => {}", "async () => {};\n");
      // errX(
      //   t,
      //   "<const T>() => {}",
      //   jsxErrorArrow +
      //     'Unexpected end of file before a closing "const" tag\n<stdin>: NOTE: The opening "const" tag is here:\n',
      // );
      // errX(
      //   t,
      //   "<const const>() => {}",
      //   jsxErrorArrow +
      //     'Unexpected end of file before a closing "const" tag\n<stdin>: NOTE: The opening "const" tag is here:\n',
      // );
      // errX(t, "<const const T,>() => {}", 'Expected ">" but found ","');
      // errX(
      //   t,
      //   "<const const T extends X>() => {}",
      //   jsxErrorArrow +
      //     'Unexpected end of file before a closing "const" tag\n<stdin>: NOTE: The opening "const" tag is here:\n',
      // );
      // `async <const T>() => {}` is valid in the `ts` loader. The
      // "Unexpected const" error for it is TSX-only.
      exp("x = async <const T>() => {}", "x = async () => {};\n");
      exp("x = async <const const T>() => {}", "x = async () => {};\n");
      err("async <const const>() => {}", "Unexpected const");

      // TODO: why doesn't this one fail?
      // err("async <const const T,>() => {}", "Unexpected const");
      // err("async <const const T extends X>() => {}", "Unexpected const");
    });

    describe("a signature parameter in a type literal that is not a binding", () => {
      // [code, message, line, column]
      const cases = [
        ["type T = { foo(1): void }", "Unexpected 1", 1, 16],
        ["let x: { foo(1): void }", "Unexpected 1", 1, 14],
        ["interface I { foo(1): void }", "Unexpected 1", 1, 19],
        ['function g() :{ a("/y") }', 'Unexpected "/y"', 1, 19],
        ["function f(a: { m(1): void }) {}", "Unexpected 1", 1, 19],
        ["x as { m(1): void }", "Unexpected 1", 1, 10],
        ["type T = { (1): void }", "Unexpected 1", 1, 13],
        ["type T = { new (1): void }", "Unexpected 1", 1, 17],
        ["type T = { foo(...1): void }", "Unexpected 1", 1, 19],
        ["type T = { foo([1]): void }", "Unexpected 1", 1, 17],
        ["type T = { foo({ a: 1 }): void }", "Unexpected 1", 1, 21],
        ["const a = 1;\n\ntype T = { foo(a, true): void };\n", "Unexpected true", 3, 19],
        ["type T = { foo(", "Unexpected end of file", 1, 15],
      ];

      it.each(cases)("%j is a located syntax error from every API", async (code, message, line, column) => {
        const thrown = { name: "BuildMessage", message, line, column };
        const actual = {};
        for (const api of ["scan", "scanImports", "transformSync", "transform"]) {
          try {
            await transpiler[api](code, "ts");
            actual[api] = "did not throw";
          } catch (e) {
            actual[api] = { name: e.name, message: e.message, line: e.position?.line, column: e.position?.column };
          }
        }
        expect(actual).toEqual({ scan: thrown, scanImports: thrown, transformSync: thrown, transform: thrown });
      });

      it("logs nothing when the parameter list is a speculative parse", () => {
        const exp = ts.expectPrinted_;
        const err = ts.expectParseError;

        // "(" starts arrow function arguments or a parenthesized type. The
        // failed attempt at the first must not report the token it stopped on.
        exp("let x: (1 | 2)[] = []", "let x = [];\n");
        exp('let x: ("a" | "b")[] = []', "let x = [];\n");
        exp("let x: (typeof y)[] = []", "let x = [];\n");
        exp("let x: (() => void)[] = []", "let x = [];\n");

        // The type literal is inside a failed attempt at an arrow function
        // return type or at type arguments. The error comes from the parse
        // that follows the attempt.
        err('const f = () :{ a("/y") } => 1', 'Expected "=>" but found ":"');
        err("f<{ m(1): void }>()", 'Expected identifier but found "1"');

        exp("let x: (a: number, [b]: [number], { c, d: [e] }: T, ...f: any[]) => void = y", "let x = y;\n");
        exp("type T = { foo(this: Window, a?: number, [b]: [number], { c, d: [e] }: T, ...f: any[]): void }", "");
      });

      it("bun run and bun build print the located error", async () => {
        using dir = tempDir("ts-signature-parameter", {
          "in.ts": "const a = 1;\n\ntype T = { foo(1): void };\nconsole.log(a);\n",
        });
        const results = await Promise.all(
          [
            ["run", "in.ts"],
            ["build", "in.ts"],
          ].map(async args => {
            await using proc = Bun.spawn({
              cmd: [bunExe(), ...args],
              env: { ...bunEnv, NO_COLOR: "1" },
              cwd: String(dir),
              stdout: "pipe",
              stderr: "pipe",
            });
            const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
            const lines = stderr.split("\n").map(l => l.trim());
            return {
              stdout,
              error: lines.find(l => l.startsWith("error: ")),
              at: lines.find(l => l.startsWith("at "))?.slice(-"in.ts:3:16".length),
              exitCode,
            };
          }),
        );
        const printed = { stdout: "", error: "error: Unexpected 1", at: "in.ts:3:16", exitCode: 1 };
        expect(results).toEqual([printed, printed]);
      });
    });

    it("non-null assertion with new operator", () => {
      const exp = ts.expectPrinted_;

      // Basic non-null assertion with new operator on nested class
      exp(
        "const obj = { a: class Abc {} }; const instance = new obj!.a();",
        "const obj = { a: class Abc {\n} };\nconst instance = new obj.a",
      );

      // with constructor
      exp(
        "const obj = { a: class Abc { constructor(x) { this.x = x; }} }; const instance = new obj!.a(1);",
        "const obj = { a: class Abc {\n  constructor(x) {\n    this.x = x;\n  }\n} };\nconst instance = new obj.a(1)",
      );

      // Non-null assertion with new operator on nested property
      exp(
        "const obj = { nested: { Class: class NestedClass {} } }; const instance = new obj!.nested.Class();",
        "const obj = { nested: { Class: class NestedClass {\n} } };\nconst instance = new obj.nested.Class",
      );

      // Multiple non-null assertions in new expression
      exp(
        "const obj = { a: { b: class DeepClass {} } }; const instance = new obj!.a!.b();",
        "const obj = { a: { b: class DeepClass {\n} } };\nconst instance = new obj.a.b",
      );

      // Non-null assertion with new operator and method call
      exp(
        "const obj = { getClass() { return class MyClass {}; } }; const C = obj!.getClass(); const instance = new C();",
        "const obj = { getClass() {\n  return class MyClass {\n  };\n} };\nconst C = obj.getClass();\nconst instance = new C",
      );
    });

    it("modifiers", () => {
      const exp = ts.expectPrinted_;

      exp("class Foo { public foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { private foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { protected foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { declare foo: number }", "class Foo {\n}");
      exp("class Foo { declare public foo: number }", "class Foo {\n}");
      exp("class Foo { public declare foo: number }", "class Foo {\n}");
      exp("class Foo { override foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { override public foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { public override foo: number }", "class Foo {\n  foo;\n}");
      exp("class Foo { declare override public foo: number }", "class Foo {\n}");
      exp("class Foo { declare foo = 123 }", "class Foo {\n}");

      exp("class Foo { public static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { private static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { protected static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { declare static foo: number }", "class Foo {\n}");
      exp("class Foo { declare public static foo: number }", "class Foo {\n}");
      exp("class Foo { public declare static foo: number }", "class Foo {\n}");
      exp("class Foo { public static declare foo: number }", "class Foo {\n}");
      exp("class Foo { override static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { override public static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { public override static foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { public static override foo: number }", "class Foo {\n  static foo;\n}");
      exp("class Foo { declare override public static foo: number }", "class Foo {\n}");
      exp("class Foo { declare static foo = 123 }", "class Foo {\n}");
      exp("class Foo { static declare foo = 123 }", "class Foo {\n}");

      exp("let x: abstract new () => void = Foo", "let x = Foo");
      exp("let x: abstract new <T>() => Foo<T>", "let x");
    });

    it("as", () => {
      const exp = ts.expectPrinted_;
      exp("x as 1 < 1", "x < 1");
      exp("x as 1n < 1", "x < 1");
      exp("x as -1 < 1", "x < 1");
      exp("x as -1n < 1", "x < 1");
      exp("x as '' < 1", "x < 1");
      exp("x as `` < 1", "x < 1");
      exp("x as any < 1", "x < 1");
      exp("x as bigint < 1", "x < 1");
      exp("x as false < 1", "x < 1");
      exp("x as never < 1", "x < 1");
      exp("x as null < 1", "x < 1");
      exp("x as number < 1", "x < 1");
      exp("x as object < 1", "x < 1");
      exp("x as string < 1", "x < 1");
      exp("x as symbol < 1", "x < 1");
      exp("x as this < 1", "x < 1");
      exp("x as true < 1", "x < 1");
      exp("x as undefined < 1", "x < 1");
      exp("x as unique symbol < 1", "x < 1");
      exp("x as unknown < 1", "x < 1");
      exp("x as void < 1", "x < 1");
    });

    it("class constructor", () => {
      const fixtures = [
        [
          `class Test {
            b: string;
          
            constructor(private a: string) {
              this.b = a;
            }
          }`,

          `
class Test {
  a;
  b;
  constructor(a) {
    this.a = a;
    this.b = a;
  }
}
                  `.trim(),
        ],
        [
          `class Test extends Bar {
            b: string;
          
            constructor(private a: string) {
              super();
              this.b = a;
            }
          }`,

          `
class Test extends Bar {
  a;
  b;
  constructor(a) {
    super();
    this.a = a;
    this.b = a;
  }
}
                  `.trim(),
        ],
      ];

      for (const [code, out] of fixtures) {
        expect(ts.parsed(code, false, false).trim()).toBe(out);
        expect(
          ts
            .parsed("var Test = " + code.trim(), false, false)
            .trim()
            .replaceAll("\n", "")
            .replaceAll("  ", ""),
        ).toBe(("var Test = " + out.trim() + ";\n").replaceAll("\n", "").replaceAll("  ", ""));
      }
    });

    it("import Foo = require('bar')", () => {
      ts.expectPrinted_("import React = require('react')", 'const React = require("react")');
    });

    it("import type Foo = require('bar')", () => {
      ts.expectPrinted_("import type Foo = require('bar')", "");
    });

    it("unused import = gets removed", () => {
      ts.expectPrinted_("import Foo = Baz.Bar;", "");
    });

    it("export import Foo = Baz.Bar", () => {
      ts.expectPrinted_("export import Foo = Baz.Bar;", "export const Foo = Baz.Bar");
    });

    it("re-declaring an import binding that is kept in the output is an error", () => {
      const err = ts.expectParseError;

      err('import{Observable}from""\nimport{Observable} from "x"', '"Observable" has already been declared');
      err('import { Foo } from "./x";\nexport class Foo {}', '"Foo" has already been declared');
      err('import Foo from "./x";\nclass Foo {}', '"Foo" has already been declared');
      err('import * as Foo from "./x";\nclass Foo {}', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nfunction Foo() {}', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nvar Foo = 1;', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nvar Foo = 1;\nvar Foo = 2;', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nlet Foo = 1;', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nenum Foo {}', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nimport Foo = require("./y");', '"Foo" has already been declared');
      err('import { Foo } from "./x";\nimport Foo = Bar.Baz;', '"Foo" has already been declared');
      err('import { Foo, Foo } from "./x";', '"Foo" has already been declared');
    });

    it("re-declaring an elided import binding is allowed", () => {
      const exp = ts.expectPrinted_;

      exp('import type { Foo } from "./x";\nclass Foo {}', "class Foo {\n}");
      exp(
        'import { type Foo, Bar } from "./x";\nclass Foo {}\nconsole.log(Bar);',
        'import { Bar } from "./x";\n\nclass Foo {\n}\nconsole.log(Bar);\n',
      );
      exp('import { Foo } from "./x";\ndeclare class Foo {}\nnew Foo();', 'import { Foo } from "./x";\nnew Foo;\n');
      exp('import { foo } from "./x";\nfunction foo(): void;', 'import { foo } from "./x";\n');

      const trimming = new Bun.Transpiler({ loader: "ts", trimUnusedImports: true });
      expect(trimming.transformSync('import { Foo } from "./x";\nexport class Foo {}')).toBe("export class Foo {\n}\n");
      expect(trimming.transformSync('import{Observable}from""\nimport{Observable} from "x"')).toBe("");
      expect(trimming.transformSync('import { Foo } from "./x";\nnamespace Foo { export const x = 1 }')).toBe(
        "var Foo;\n((Foo) => {\n  Foo.x = 1;\n})(Foo ||= {});\n",
      );
    });

    it("export = {foo: 123}", () => {
      ts.expectPrinted_("export = {foo: 123}", "module.exports = { foo: 123 }");
    });

    it("export default class implements TypeScript regression", () => {
      expect(
        transpiler
          .transformSync(
            `
      export default class implements ITest {
        async* runTest(path: string): AsyncGenerator<number> {
          yield Math.random();
        }
      }
      `,
            "ts",
          )
          .trim(),
      ).toBe(
        `
export default class {
  async* runTest(path) {
    yield Math.random();
  }
}
      `.trim(),
      );
    });

    it("identifier named async followed by as/satisfies is not an arrow function", () => {
      // https://github.com/evanw/esbuild/issues/4027
      // https://github.com/microsoft/TypeScript/pull/8444
      ts.expectPrinted_("function f(async?) { g(async as boolean) }", "function f(async) {\n  g(async);\n}");
      ts.expectPrinted_("function f(async?) { g(async satisfies boolean) }", "function f(async) {\n  g(async);\n}");
      ts.expectPrinted_("function f(async?) { g(async in x) }", "function f(async) {\n  g(async in x);\n}");
      ts.expectPrinted_("function f() { g(async as => boolean) }", "function f() {\n  g(async (as) => boolean);\n}");
      ts.expectPrinted_(
        "function f() { g(async satisfies => boolean) }",
        "function f() {\n  g(async (satisfies) => boolean);\n}",
      );
      ts.expectPrinted_("let async = true; let x = async as boolean;", "let async = true;\nlet x = async;\n");
      ts.expectPrinted_(
        "let async = true; console.log(async satisfies boolean);",
        "let async = true;\nconsole.log(async);\n",
      );
      ts.expectPrinted_("const async = 1; export default async as any;", "const async = 1;\nexport default async;\n");
      ts.expectPrinted_("let f = async x => {}", "let f = async (x) => {}");
      ts.expectParseError("function f(async) { g(async as) }", "Unexpected )");

      // "for (async of" must stay rejected in TypeScript mode once the
      // lookahead above stops the arrow commit; see the [lookahead != async of]
      // restriction on the for-of grammar.
      ts.expectParseError("for (async of [7]);", 'For loop initializers cannot start with "async of"');
      ts.expectParseError("for (async\nof [7]);", 'For loop initializers cannot start with "async of"');
      ts.expectPrinted_("for (async.x of [7]);", "for (async.x of [7])\n  ;\n");
      ts.expectPrinted_("for (async as any of [7]);", "for ((async) of [7])\n  ;\n");
      ts.expectPrinted_("for (async satisfies T of [7]);", "for ((async) of [7])\n  ;\n");
      ts.expectPrinted_("for (async! of [7]);", "for ((async) of [7])\n  ;\n");
      ts.expectPrinted_("for (async of => {};;);", "for (async (of) => {};; )\n  ;\n");
      ts.expectPrinted_(
        "async function f() { for await (async of [7]); }",
        "async function f() {\n  for await ((async) of [7])\n    ;\n}",
      );
    });

    it("satisfies", () => {
      ts.expectPrinted_("const t1 = { a: 1 } satisfies I1;", "const t1 = { a: 1 };\n");
      ts.expectPrinted_("const t2 = { a: 1, b: 1 } satisfies I1;", "const t2 = { a: 1, b: 1 };\n");
      ts.expectPrinted_("const t3 = { } satisfies I1;", "const t3 = {};\n");
      ts.expectPrinted_("const t4: T1 = { a: 'a' } satisfies T1;", 'const t4 = { a: "a" };\n');
      ts.expectPrinted_("const t5 = (m => m.substring(0)) satisfies T2;", "const t5 = (m) => m.substring(0);\n");
      ts.expectPrinted_("const t6 = [1, 2] satisfies [number, number];", "const t6 = [1, 2];\n");
      ts.expectPrinted_("let t7 = { a: 'test' } satisfies A;", 'let t7 = { a: "test" };\n');
      ts.expectPrinted_("let t8 = { a: 'test', b: 'test' } satisfies A;", 'let t8 = { a: "test", b: "test" };\n');
      ts.expectPrinted_("export default {} satisfies Foo;", "export default {};\n");
      ts.expectPrinted_("export default { a: 1 } satisfies Foo;", "export default { a: 1 };\n");
      ts.expectPrinted_(
        "const p = { isEven: n => n % 2 === 0, isOdd: n => n % 2 === 1 } satisfies Predicates;",
        "const p = { isEven: (n) => n % 2 === 0, isOdd: (n) => n % 2 === 1 };\n",
      );
      ts.expectPrinted_(
        "let obj: { f(s: string): void } & Record<string, unknown> = { f(s) { }, g(s) { } } satisfies { g(s: string): void } & Record<string, unknown>;",
        "let obj = { f(s) {}, g(s) {} };\n",
      );
      ts.expectPrinted_(
        "const car = { start() { }, move(d) { }, stop() { } } satisfies Movable & Record<string, unknown>;",
        "const car = { start() {}, move(d) {}, stop() {} };\n",
      );
      ts.expectPrinted_("var v = undefined satisfies 1;", "var v = undefined;\n");
      ts.expectPrinted_("const a = { x: 10 } satisfies Partial<Point2d>;", "const a = { x: 10 };\n");
      ts.expectPrinted_(
        'const p = { a: 0, b: "hello", x: 8 } satisfies Partial<Record<Keys, unknown>>;',
        'const p = { a: 0, b: "hello", x: 8 };\n',
      );
      ts.expectPrinted_(
        'const p = { a: 0, b: "hello", x: 8 } satisfies Record<Keys, unknown>;',
        'const p = { a: 0, b: "hello", x: 8 };\n',
      );
      ts.expectPrinted_('const x2 = { m: true, s: "false" } satisfies Facts;', 'const x2 = { m: true, s: "false" };\n');
      ts.expectPrinted_(
        "export const Palette = { white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, d: 0 }, blue: { r: 0, g: 0, b: 255 }, } satisfies Record<string, Color>;",
        "export const Palette = { white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, d: 0 }, blue: { r: 0, g: 0, b: 255 } };\n",
      );
      ts.expectPrinted_('const a: "baz" = "foo" satisfies "foo" | "bar";', 'const a = "foo";\n');
      ts.expectPrinted_(
        'const b: { xyz: "baz" } = { xyz: "foo" } satisfies { xyz: "foo" | "bar" };',
        'const b = { xyz: "foo" };\n',
      );
    });

    it("rejects using declarations in ambient (declare) contexts", () => {
      const exp = ts.expectPrinted_;
      const err = ts.expectParseError;

      // These used to crash the parser with an index-out-of-bounds panic
      // because ambient ("declare") bindings are never declared as symbols.
      err("declare await using basic;var", 'Cannot use "declare" with an "await using" declaration');
      err("declare using basic;var", 'Cannot use "declare" with a "using" declaration');
      err("declare using x", 'Cannot use "declare" with a "using" declaration');
      err("declare await using x", 'Cannot use "declare" with an "await using" declaration');
      err("declare using x = foo()", 'Cannot use "declare" with a "using" declaration');
      err("declare await using x = foo()", 'Cannot use "declare" with an "await using" declaration');
      err("declare namespace NS { using x; }", 'Cannot use "declare" with a "using" declaration');
      err('declare module "m" { using x; }', 'Cannot use "declare" with a "using" declaration');
      err("declare global { await using x; }", 'Cannot use "declare" with an "await using" declaration');

      // "declare" on other declarations is still erased without error
      exp("declare const x: number; var y", "var y");
      exp("declare let x: number; var y", "var y");
      exp("declare var x: number; var y", "var y");
    });
  });

  describe("generated closures", () => {
    const input1 = `namespace test {
  export enum x { y }
}`;
    const output1 = `var test;
((test) => {
  let x;
  ((x) => {
    x[x["y"] = 0] = "y";
  })(x = test.x ||= {});
})(test ||= {})`;

    it("namespace with exported enum", () => {
      ts.expectPrinted_(input1, output1);
    });

    const input2 = `export namespace test {
  export enum x { y }
}`;
    const output2 = `export var test;
((test) => {
  let x;
  ((x) => {
    x[x["y"] = 0] = "y";
  })(x = test.x ||= {});
})(test ||= {})`;

    it("exported namespace with exported enum", () => {
      ts.expectPrinted_(input2, output2);
    });

    const input3 = `namespace first {
  export namespace second {
    enum x { y }
  }
}`;
    const output3 = `var first;
((first) => {
  let second;
  ((second) => {
    let x;
    ((x) => {
      x[x["y"] = 0] = "y";
    })(x ||= {});
  })(second = first.second ||= {});
})(first ||= {})`;

    it("exported inner namespace", () => {
      ts.expectPrinted_(input3, output3);
    });

    const input4 = `export enum x { y }`;
    const output4 = `export var x;
((x) => {
  x[x["y"] = 0] = "y";
})(x ||= {})`;

    it("exported enum", () => {
      ts.expectPrinted_(input4, output4);
    });

    it("enum in a nested scope uses let", () => {
      // tsc and esbuild both emit "let" for enums that aren't at the top level
      // so the binding doesn't leak out of the enclosing block/function scope.
      ts.expectPrinted_(
        `{ enum x { y } }`,
        `{
  let x;
  ((x) => {
    x[x["y"] = 0] = "y";
  })(x ||= {});
}`,
      );
      ts.expectPrinted_(
        `function f() { enum x { y } }`,
        `function f() {
  let x;
  ((x) => {
    x[x["y"] = 0] = "y";
  })(x ||= {});
}`,
      );
      // Top-level enum still emits "var" so sibling declarations can merge.
      ts.expectPrinted_(
        `enum x { y }`,
        `var x;
((x) => {
  x[x["y"] = 0] = "y";
})(x ||= {})`,
      );
    });

    it("enum in a block scope does not leak into the enclosing scope at runtime", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `{ enum a { b = 1 } }
          try {
            console.log(a);
          } catch (e) {
            console.log(e instanceof ReferenceError ? "ReferenceError" : e.constructor.name);
          }`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, exitCode }).toEqual({ stdout: "ReferenceError\n", exitCode: 0 });
      void stderr;
    });

    // https://github.com/evanw/esbuild/commit/108484982c8f1d74bd87ce172ae02a6ffe8ddce3
    it("same-named enums in separate block scopes do not merge at runtime", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `{
            enum a { b = 1 }
          }
          {
            enum a { c = 2 }
            console.log(JSON.stringify({ c: a.c, two: a[2], b: a.b, one: a[1] }));
          }`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout, exitCode }).toEqual({ stdout: '{"c":2,"two":"c"}\n', exitCode: 0 });
      void stderr;
    });

    const input5 = `namespace ns {
  export class ns {}
}`;
    const output5 = `var ns;
((_ns) => {

  class ns {
  }
  _ns.ns = ns;
})(ns ||= {})`;

    it("namespace argument renamed to avoid a member with the same name", () => {
      ts.expectPrinted_(input5, output5);
    });

    const input6 = `namespace m2 {
  class m2 {}
  class _m2 {}
}`;
    const output6 = `var m2;
((__m2) => {

  class m2 {
  }

  class _m2 {
  }
})(m2 ||= {})`;

    it("namespace argument does not collide with declarations in the namespace body", () => {
      ts.expectPrinted_(input6, output6);
    });

    // The runtime transpiler does not run a renamer, so the generated closure
    // argument must not shadow declarations inside the namespace body.
    it("namespace closure argument does not redeclare members at runtime", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `namespace m2 {
            class m2 {}
            class _m2 {}
            export const names = [m2.name, _m2.name];
          }
          console.log(JSON.stringify(m2.names));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      expect(stdout).toBe('["m2","_m2"]\n');
      expect(exitCode).toBe(0);
    });

    it.each([
      "namespace a { export let x = 1; export function f(a) { return x } } report(a.f({ x: 0 }))",
      "namespace a { export let x = 0; export function f(a) { x++ } } a.f({ x: 5 }); report(a.x)",
      "namespace a { export let x = 1; export function f() { { const a = { x: 0 }; return [a, x][1] } } } report(a.f())",
      "namespace a { export let x = 1; export function f() { { var a } return x } } report(a.f())",
      "namespace a { export let x = 1; try { throw 0 } catch (a) { report(x) } }",
      "namespace a { export let x = 1; export const f = function a() { return x } } report(a.f())",
      "namespace a { export let x = 1; export const K = class a { static y = x } } report(a.K.y)",
      "namespace a { export let x = 1; export function f(a, _a) { return x } } report(a.f(0, 0))",
      "namespace a { export let x = 1; export namespace b.a { report(x) } }",
      "namespace a { export let x = 1; export namespace a { export let a = x } } report(a.a.a)",
      "namespace a { for (var a of [0]); export function f() { return 1 } } report(a.f())",
      "namespace a { export let x = 1 } namespace a { export function f(a) { return x } } report(a.f({ x: 0 }))",
      "namespace a { export let x = 1 } namespace a.a.a { report(x) }",
      "let _a = 1; namespace a { export let a = _a } report(a.a)",
      "let _a = 1; namespace a { export let x = 0; export function f(a) { return x + _a } } report(a.f())",
      "enum a { x = [0].length, y = (a => x)({ x: 0 }) } report(a.y)",
      "enum a { x = [0].length, y = (a => x)({ x: 0 }), z = a.y } report(a.z)",
      "enum a { x = [0].length } enum a { y = (a => x)({ x: 0 }) } report(a.y)",
      "enum a { a = [0].length, y = (_a => a)({ a: 0 }) } report(a.y)",
      "let _a = 1; enum a { a, y = _a } report(a.y)",
    ])("closure argument beside another binding of its name: %s", code => {
      for (const out of [ts.parsed(code), ts.parsedMin(code)]) {
        let reported;
        new Function("report", out)(value => (reported = value));
        expect(reported).toBe(1);
      }
    });

    it("namespace argument keeps its name beside a binding that no export is read under", () => {
      expect(ts.parsed("namespace a { export function f(a) { return a } }")).toContain("((a) => {");
    });
  });

  describe("exports.replace", () => {
    const transpiler = new Bun.Transpiler({
      exports: {
        replace: {
          // export var foo = function() { }
          // =>
          // export var foo = "bar";
          foo: "bar",

          // export const getStaticProps = /* code */
          // =>
          // export var __N_SSG = true;
          getStaticProps: ["__N_SSG", true],
          getStaticPaths: ["__N_SSG", true],
          // export function getStaticProps(ctx) { /* code */ }
          // =>
          // export var __N_SSP = true;
          getServerSideProps: ["__N_SSP", true],
        },

        // Explicitly remove the top-level export, even if it is in use by
        // another part of the file
        eliminate: ["loader", "localVarToRemove"],
      },
      /* only per-file for now, so this isn't good yet */
      treeShaking: true,

      // remove non-bare unused exports, even if they may have side effects
      // Consistent with tsc & esbuild, this is enabled by default for TypeScript files
      // this flag lets you enable it for JavaScript files
      // this already existed, just wasn't exposed in the API
      trimUnusedImports: true,
    });

    it("a deletes dead exports and any imports only referenced in dead regions", () => {
      const out = transpiler.transformSync(`
    import {getUserById} from './my-database';

    export async function getStaticProps(ctx){
      return { props: { user: await getUserById(ctx.params.id)  } };
    }

    export default function MyComponent({user}) {
      getStaticProps();
      return <div id='user'>{user.name}</div>;
    }
  `);
      expect(out).not.toContain("my-database");
      expect(out).not.toContain("getUserById");
      expect(out).toContain("export var __N_SSG = true;");
      expect(out).toContain("export default function MyComponent(");
    });

    it("deletes dead exports and any imports only referenced in dead regions", () => {
      const output = transpiler.transformSync(`
        import deadFS from 'fs';
        import liveFS from 'fs';

        export var deleteMe = 100;

        export function loader() {
          deadFS.readFileSync("/etc/passwd");
          liveFS.readFileSync("/etc/passwd");
        }

        export function action() {
          require("foo");
          liveFS.readFileSync("/etc/passwd")
          deleteMe = 101;
        }

        export function baz() {
          require("bar");
        }
      `);
      expect(output.includes("loader")).toBe(false);
      expect(output.includes("react")).toBe(false);
      expect(output.includes("action")).toBe(true);
      expect(output.includes("deadFS")).toBe(false);
      expect(output.includes("liveFS")).toBe(true);
    });

    it("drops an import that only an eliminated export used", () => {
      const code = `
        import { db } from "./db";
        export function loader() { return db.query(); }
        export default function Page() { return 1; }
      `;
      for (const loader of ["js", "ts"]) {
        const elim = new Bun.Transpiler({ loader, exports: { eliminate: ["loader"] } });
        expect(elim.transformSync(code)).not.toContain("./db");
        expect(elim.scan(code).imports.map(i => i.path)).not.toContain("./db");
      }
    });

    it.each([false, true])("imports no helper for an eliminated class (experimentalDecorators: %p)", legacy => {
      const tsconfig = { compilerOptions: { experimentalDecorators: legacy } };
      const elim = new Bun.Transpiler({ loader: "ts", tsconfig, exports: { eliminate: ["default", "B"] } });
      expect(
        elim.transformSync(`@d export default class A { @d a = 1 } @d export class B {} export const c = 1;`),
      ).toBe("export const c = 1;\n");
    });

    it("drops the import of a statement that only re-exports eliminated exports", () => {
      const drop = [
        "export { loader } from './db';",
        "export { x as loader, y as action } from './db';",
        "export * as loader from './db';",
      ];
      const keep = [
        ["export { loader, kept } from './db';", 'export { kept } from "./db";\n'],
        ["export {} from './db';", 'export {  } from "./db";\n'],
      ];
      for (const loader of ["js", "ts"]) {
        const elim = new Bun.Transpiler({ loader, exports: { eliminate: ["loader", "action"] } });
        for (const code of drop) {
          expect([elim.transformSync(code), elim.scan(code).imports]).toEqual(["", []]);
        }
        for (const [code, output] of keep) {
          expect([elim.transformSync(code), elim.scan(code).imports.map(i => i.path)]).toEqual([output, ["./db"]]);
        }
      }
    });

    it.each(["source x", "defer * as x"])("drops `import %s` only where eliminated exports alone used it", clause => {
      for (const loader of ["js", "ts"]) {
        const elim = new Bun.Transpiler({ loader, exports: { eliminate: ["loader"] } });
        const code = `import ${clause} from "./db"; export const loader = () => x.y;`;
        expect([elim.transformSync(code), elim.scan(code).imports]).toEqual(["", []]);
        expect(elim.transformSync(`${code} use(x);`)).toBe(`import ${clause} from "./db";\nuse(x);\n`);
      }
    });

    it("keeps the import of a re-export that is replaced", () => {
      const replace = new Bun.Transpiler({ loader: "js", exports: { replace: { loader: 1 } } });
      expect(replace.transformSync("export { loader } from './db';")).toBe(
        'export var loader = 1;\nexport {  } from "./db";\n',
      );
      expect(replace.transformSync("export * as loader from './db';")).toBe("export var loader = 1;\n");
      const inject = new Bun.Transpiler({ loader: "js", exports: { replace: { loader: ["N", 1] } } });
      expect(inject.transformSync("export { loader } from './db';")).toBe(
        'export var N = 1;\nexport {  } from "./db";\n',
      );
      expect(inject.scan("export { loader } from './db';").imports.map(i => i.path)).toEqual(["./db"]);
    });

    it("matches an export clause by the exported name and drops the imports that only it used", () => {
      for (const loader of ["js", "jsx", "ts", "tsx"]) {
        const elim = new Bun.Transpiler({ loader, exports: { eliminate: ["loader"] } });
        const t = code => elim.transformSync(code).trim();
        expect(t("import { loader } from './db'; export { loader }; export const kept = 1;")).toBe(
          "export const kept = 1;",
        );
        expect(t("import { x } from './db'; export { x as loader }; export const kept = 1;")).toBe(
          "export const kept = 1;",
        );
        expect(t("import x from './db'; export { x as loader }; export const kept = x;")).toBe(
          'import x from "./db";\nexport const kept = x;',
        );
        expect(t("export function loader() {} export { loader as default }; export const kept = 1;")).toBe(
          "export const kept = 1;",
        );
      }
    });

    it("eliminates an export whose name is not ASCII", () => {
      const elim = new Bun.Transpiler({ loader: "js", exports: { eliminate: ["café", "naïve"] } });
      expect(elim.transformSync("export const café = 1;\nexport const naïve = 2;\nexport const kept = 3;\n")).toBe(
        "export const kept = 3;\n",
      );
    });

    it("with trimming off, an eliminated export takes only the imports it used", () => {
      const code = `
        import { db } from "./db";
        import { other } from "./default-only";
        import unused from "./side-effect";
        export function loader() { return db.query(); }
        export default other();
      `;
      for (const loader of ["js", "ts"]) {
        const elim = new Bun.Transpiler({
          loader,
          trimUnusedImports: false,
          treeShaking: false,
          exports: { eliminate: ["loader", "default"] },
        });
        const output = elim.transformSync(code);
        expect(output).not.toContain("./db");
        expect(output).not.toContain("./default-only");
        expect(output).toContain("./side-effect");
      }
    });

    it.todo("supports replacing exports", () => {
      const output = transpiler.transformSync(`
        import deadFS from 'fs';
        import anotherDeadFS from 'fs';
        import liveFS from 'fs';

        export var localVarToRemove = deadFS.readFileSync("/etc/passwd");
        export var localVarToReplace = 1;

        var getStaticProps = function () {
          deadFS.readFileSync("/etc/passwd")
        };

        export {getStaticProps}

        export function baz() {
          liveFS.readFileSync("/etc/passwd");
          require("bar");
        }
      `);
      expect(output.includes("loader")).toBe(false);
      expect(output.includes("react")).toBe(false);
      expect(output.includes("deadFS")).toBe(false);
      expect(output.includes("default")).toBe(false);
      expect(output.includes("anotherDeadFS")).toBe(false);
      expect(output.includes("liveFS")).toBe(true);
      expect(output.includes("__N_SSG")).toBe(true);
      expect(output.includes("localVarToReplace")).toBe(true);
      expect(output.includes("localVarToRemove")).toBe(false);
    });

    it("replaces and eliminates re-exports, exports without an initializer and hoistable exports", async () => {
      const keep = `export const keep = 1;\n`;
      const member = `var NS;\n((NS) => {\n  NS.A = 1;\n})(NS ||= {});\n`;
      // [exports option, source, printed module]
      const rows = [
        [
          { replace: { ReadStream: "x" } },
          `export { ReadStream, WriteStream } from "node:fs"`,
          `export var ReadStream = "x";\nexport { WriteStream } from "node:fs";\n`,
        ],
        [{ replace: { default: 1 } }, `export { default, b } from "x"`, `export default 1;\nexport { b } from "x";\n`],
        [{ replace: { a: ["N", true] } }, `export { a, b } from "x"`, `export var N = true;\nexport { b } from "x";\n`],
        [{ replace: { ns: 1 } }, `export * as ns from "x"`, `export var ns = 1;\n`],
        [{ eliminate: ["A"] }, `export let A`, ``],
        [{ eliminate: ["A"] }, `export let A, B = 1`, `export let B = 1;\n`],
        [{ replace: { A: 1 } }, `export let A`, `export let A = 1;\n`],
        [{ eliminate: ["A"] }, `namespace NS { export let A = 1 }`, member],
        [{ eliminate: ["A"] }, `export class A {}\n${keep}`, keep],
        [{ eliminate: ["default"] }, `export default 42;\n${keep}`, keep],
        [{ replace: { default: ["N", 1] } }, `export default 42;\n${keep}`, `export var N = 1;\n${keep}`],
        [{ replace: { default: ["N", 1] } }, `export default class A {}\n${keep}`, `export var N = 1;\n${keep}`],
      ];
      const print = rows =>
        rows.map(([exports, source]) => new Bun.Transpiler({ loader: "ts", exports }).transformSync(source));
      const result = await bunRun(["-e", `console.log(JSON.stringify((${print})(${JSON.stringify(rows)})))`]);
      expect(result).toEqual({
        stdout: JSON.stringify(rows.map(([, , module]) => module)),
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });

    it("keeps string replacement values valid after another module is parsed", async () => {
      using dir = tempDir("transpiler-replace-string-values", {
        "other.cjs": Array.from({ length: 300 }, (_, i) => `exports.s${i} = "other string ${i}";`).join("\n"),
        "entry.mjs": `
          const transpiler = new Bun.Transpiler({ exports: { replace: { foo: "bar", default: "dflt" } } });
          require("./other.cjs");
          console.log(
            JSON.stringify([
              transpiler.transformSync("export const foo = 1;"),
              transpiler.transformSync("export default 1;"),
            ]),
          );
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "entry.mjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe(JSON.stringify(['export const foo = "bar";\n', 'export default "dflt";\n']) + "\n");
      expect(exitCode).toBe(0);
    });

    it("takes a String object whose toString() loads a module as a replacement value", async () => {
      using dir = tempDir("transpiler-replace-string-object", {
        "other.cjs": `module.exports = 1;`,
        "entry.cjs": `
          const value = new String("ignored");
          value.toString = () => (require("./other.cjs"), "bar");
          const transpiler = new Bun.Transpiler({ exports: { replace: { foo: value } } });
          console.log(transpiler.transformSync("export const foo = 1;"));
        `,
      });
      expect(await bunRun(join(String(dir), "entry.cjs"))).toEqual({
        stdout: `export const foo = "bar";`,
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });

    it("prints `export default` for a replacement named default", () => {
      const transpiler = new Bun.Transpiler({ exports: { replace: { x: ["default", 5] } } });
      for (const source of [
        `export let x;`,
        `export var x;`,
        `export let x = 1;`,
        `export const x = 1;`,
        `export function x() {}`,
        `export class x {}`,
      ]) {
        expect(transpiler.transformSync(source)).toBe(`export default 5;\n`);
      }
      expect(transpiler.transformSync(`export let x, y;`)).toBe(`export default 5;\nexport let y;\n`);
      expect(transpiler.transformSync(`let x;\nexport { x };`)).toBe(`let x;\nexport default 5;\n`);
    });
  });

  const bunTranspiler = new Bun.Transpiler({
    loader: "tsx",
    define: {
      "process.env.NODE_ENV": JSON.stringify("development"),
      user_undefined: "undefined",
    },
    platform: "bun",
    macro: {
      inline: {
        whatDidIPass: `${import.meta.dir}/inline.macro.js`,
        promiseReturningFunction: `${import.meta.dir}/inline.macro.js`,
        promiseReturningCtx: `${import.meta.dir}/inline.macro.js`,
      },
      react: {
        bacon: `${import.meta.dir}/macro-check.js`,
      },
    },
    minify: {
      syntax: true,
    },
  });

  const code = `import { useParams } from "remix";
  import type { LoaderFunction, ActionFunction } from "remix";
  import { type xx } from 'mod';
  import { type xx as yy } from 'mod';
  import { type 'xx' as yy } from 'mod';
  import { type if as yy } from 'mod';
  import React, { type ReactNode, Component as Romponent, Component } from 'react';

  
  export const loader: LoaderFunction = async ({
    params
  }) => {
    console.log(params.postId);
  };
  
  export const action: ActionFunction = async ({
    params
  }) => {
    console.log(params.postId);
  };
  
  export default function PostRoute() {
    const params = useParams();
    console.log(params.postId);
  }





  `;

  it.todo("jsxFactory (two level)", () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      allowBunRuntime: false,
      tsconfig: JSON.stringify({
        compilerOptions: {
          jsxFragmentFactory: "foo.frag",
          jsx: "react",
          jsxFactory: "foo.factory",
        },
      }),
    });

    const element = bun.transformSync(`
export default <div>hi</div>
    `);

    expect(element.includes("var $jsxEl = foo.factory;")).toBe(true);

    const fragment = bun.transformSync(`
export default <>hi</>
    `);
    expect(fragment.includes("var $JSXFrag = foo.frag,")).toBe(true);
  });

  it.todo("jsxFactory (one level)", () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      allowBunRuntime: false,
      tsconfig: JSON.stringify({
        compilerOptions: {
          jsxFragmentFactory: "foo.frag",
          jsx: "react",
          jsxFactory: "h",
        },
      }),
    });

    const element = bun.transformSync(`
export default <div>hi</div>
    `);
    expect(element.includes("var jsxEl = h;")).toBe(true);

    const fragment = bun.transformSync(`
export default <>hi</>
    `);
    expect(fragment.includes("var JSXFrag = foo.frag,")).toBe(true);
  });

  it('logLevel: "error" throws', () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
      },
      logLevel: "error",
    });

    expect(() => bun.transformSync("bad??!?!?!")).toThrow("Unexpected ?");
  });

  it("invalid logLevel throws", () => {
    expect(
      () =>
        new Bun.Transpiler({
          loader: "jsx",
          define: {
            "process.env.NODE_ENV": JSON.stringify("development"),
          },
          logLevel: "poop",
        }),
    ).toThrow();
  });

  it("define with an empty-string key is ignored without leaving uninitialized slots", async () => {
    // `JSPropertyIterator` skips empty-name properties, but `names`/`values` were being
    // indexed by the property position instead of a dense counter, leaving garbage in the
    // skipped slot that `stringHashMapFromArrays` then tried to hash. Run in a subprocess
    // so a crash surfaces as a test failure instead of taking down the test runner.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const t = new Bun.Transpiler({ define: { "": "1", FOO: '"bar"' } });
          process.stdout.write(t.transformSync("console.log(FOO);", "js"));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe('console.log("bar");');
    expect(exitCode).toBe(0);
  });

  // prettier-ignore
  it.each([
    [{ "a.b": "1" }, "f(a['b'], a[`b`], a?.b, a?.['b'].c, a[b], (a) => a?.b)", "f(1, 1, 1, 1 .c, a[b], (a) => a?.b)"],
    [{ 'a["b-c"]': "1", "a['d'].e": "2", 'a["é.f"]': "3" }, `f(a["b-c"], a.d.e, a["é.f"])`, "f(1, 2, 3)"],
    [{ "import.meta.env.X": "1" }, `f(import.meta.env?.X, import.meta["env"]["X"])`, "f(1, 1)"],
    [{ a: "import.meta.default", c: "import.meta", d: "import.meta.env" }, "f(a, c, d.e)", "f(import.meta.default, import.meta, import.meta.env.e)"],
    [{ a: "this.b", c: "null.d" }, "f(function() {\n  g(a, c);\n})", "f(function() {\n  g(this.b, null.d);\n})"],
    [{ a: "default", b: "import.c", d: "e-f" }, "f(a, b, d)", `f("default", "import.c", "e-f")`],
    [{ a: "example.in", b: "db.default.svc", c: "redis.default" }, "f(a, b, c)", `f("example.in", "db.default.svc", "redis.default")`],
    [{ a: "Main.class", b: "db.import" }, "f(a, b)", `f("Main.class", "db.import")`],
    [{ a: "123n", b: "0x1_Fn", c: "NaN" }, "f(a, b, typeof c)", `f(123n, 0x1Fn, "number")`],
    [{ a: "false", b: '"s"', c: "{}" }, "f(a = 1, b++, [c] = d, { a } = d)", "f(a = 1, b++, [c] = d, { a } = d)"],
    [{ "a.b": "c.d", e: "c.e" }, "f(a.b = 1, a['b']++, delete a.b, { e = 1 } = g, { e })", "f(c.d = 1, c.d++, delete c.d, { e: c.e = 1 } = g, { e: c.e })"],
    [{ q: "a.b" }, "f(q(), q``, q?.(), (0, q)(), new q(1))", "f(a.b(), a.b``, a.b?.(), (0, a.b)(), new a.b(1))"],
    [{ a: "b.c", b: "d", "b.c": "a" }, "f(a, b, b.c)", "f(b.c, d, a)"],
    [{ a: '"éa"', b: '"aé"' }, "f(a.charCodeAt(2), b.charCodeAt(0), b.charCodeAt(1))", `f("éa".charCodeAt(2), 97, "aé".charCodeAt(1))`],
  ])("define %j", (define, code, expected) => {
    expect(new Bun.Transpiler({ define }).transformSync(code)).toBe(expected + ";\n");
  });

  it("counts the code units of a define and of a replaced export", () => {
    const transpiler = new Bun.Transpiler({
      define: { a: '"é😀"' },
      exports: { replace: { b: "日本" } },
      minify: { syntax: true },
      inline: true,
    });
    expect(transpiler.transformSync("export const b = 1;\nf(`${a}!`.length, (b + b).length);")).toBe(
      'export const b = "日本";\nf(4, 4);\n',
    );
  });

  it.concurrent.each(["a[b]", "a[0]", 'a["b"', "a.", "a b"])("the define key %s is an error", async key => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-bundle", `--define=${key}=1`, import.meta.path],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    expect(await proc.stderr.text()).toContain(`define key "${key}" must be an identifier or a property chain`);
    expect(await proc.exited).toBe(1);
  });

  // The automatic JSX runtime passes a lone spread object directly as props.
  describe("define with an object value", () => {
    it("prints the full object at every use after JSX spreads it", () => {
      const transpiler = new Bun.Transpiler({ loader: "jsx", define: { OBJ: '{"a":1}' } });
      const source = [
        `export const before = OBJ;`,
        `export const spread = <div {...OBJ} />;`,
        `export const child = <div {...{ ...OBJ }}>kid</div>;`,
        `export const after = OBJ;`,
      ].join("\n");
      const expected = `export const before = { a: 1 };
export const spread = jsxDEV_7x81h0kn("div", {
  a: 1
}, undefined, false, undefined, this);
export const child = jsxDEV_7x81h0kn("div", {
  a: 1,
  children: "kid"
}, undefined, false, undefined, this);
export const after = { a: 1 };
`;
      // The transpiler reuses its define table, so transform twice.
      expect([transpiler.transformSync(source), transpiler.transformSync(source)]).toEqual([expected, expected]);
    });

    // transform() parses on a pool thread, and every call shares the transpiler's define table.
    it("prints the full object in every concurrent transform()", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const transpiler = new Bun.Transpiler({ loader: "jsx", define: { OBJ: '{"a":1}' } });
            const source = Array.from(
              { length: 200 },
              (_, i) => "export const c" + i + " = <div {...OBJ}>kid</div>;\\nexport const p" + i + " = OBJ;",
            ).join("\\n");
            const outputs = await Promise.all(Array.from({ length: 8 }, () => transpiler.transform(source)));
            const uses = outputs[0].split("a: 1").length - 1;
            console.log(JSON.stringify({ distinct: new Set(outputs).size, uses }));
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
        stdout: JSON.stringify({ distinct: 1, uses: 400 }),
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  it("Array.prototype as external is an empty array", () => {
    const transform = external => new Bun.Transpiler({ external }).transformSync('import "a"; 1');
    expect(transform(Array.prototype)).toBe(transform([]));
  });

  it("define errors after an earlier config error don't corrupt the log", async () => {
    // An `external` with two `*` logs one error without aborting the constructor.
    // The four define-key errors that follow make the log's buffer grow.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const define = { "0x": "1", "1x": "1", "2x": "1", "3x": "1" };
          for (let i = 0; i < 20; i++) {
            const t = new Bun.Transpiler({ external: ["a*b*c"], define });
            if (i % 10 === 0) t.transformSync("export const a = 1;");
            if (i % 10 === 9) Bun.gc(true);
          }
          Bun.gc(true);
          console.log("constructed");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "constructed\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  it("JSX keys", () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
      },
      logLevel: "error",
    });

    expect(bun.transformSync("console.log(<div key={() => {}} points={() => {}}></div>);")).toBe(
      `console.log(jsxDEV_7x81h0kn("div", {
  points: () => {}
}, () => {}, false, undefined, this));
`,
    );

    expect(bun.transformSync("console.log(<div points={() => {}} key={() => {}}></div>);")).toBe(
      `console.log(jsxDEV_7x81h0kn("div", {
  points: () => {}
}, () => {}, false, undefined, this));
`,
    );

    expect(bun.transformSync("console.log(<div key={() => {}} key={() => {}}></div>);")).toBe(
      'console.log(jsxDEV_7x81h0kn("div", {}, () => {}, false, undefined, this));\n',
    );

    expect(bun.transformSync("console.log(<div key={() => {}}></div>, () => {});")).toBe(
      'console.log(jsxDEV_7x81h0kn("div", {}, () => {}, false, undefined, this), () => {});\n',
    );

    expect(bun.transformSync("console.log(<div key={() => {}} a={() => {}} key={() => {}}></div>, () => {});")).toBe(
      'console.log(jsxDEV_7x81h0kn("div", {\n  a: () => {}\n}, () => {}, false, undefined, this), () => {});\n',
    );

    expect(bun.transformSync("console.log(<div key={() => {}} key={() => {}} a={() => {}}></div>, () => {});")).toBe(
      'console.log(jsxDEV_7x81h0kn("div", {\n  a: () => {}\n}, () => {}, false, undefined, this), () => {});\n',
    );

    expect(bun.transformSync("console.log(<div points={() => {}} key={() => {}}></div>);")).toBe(
      `console.log(jsxDEV_7x81h0kn("div", {
  points: () => {}
}, () => {}, false, undefined, this));
`,
    );

    expect(bun.transformSync("console.log(<div key={() => {}}></div>);")).toBe(
      `console.log(jsxDEV_7x81h0kn("div", {}, () => {}, false, undefined, this));
`,
    );

    expect(bun.transformSync("console.log(<div></div>);")).toBe(
      `console.log(jsxDEV_7x81h0kn("div", {}, undefined, false, undefined, this));
`,
    );

    // key after spread props
    // https://github.com/oven-sh/bun/issues/7328
    expect(bun.transformSync(`console.log(<div {...obj} key="after" />, <div key="before" {...obj} />);`)).toBe(
      `console.log(createElement_mvmpqhxp(\"div\", {\n  ...obj,\n  key: \"after\"\n}), jsxDEV_7x81h0kn(\"div\", {\n  ...obj\n}, \"before\", false, undefined, this));
`,
    );
    expect(bun.transformSync(`console.log(<div {...obj} key="after" {...obj2} />);`)).toBe(
      `console.log(createElement_mvmpqhxp(\"div\", {\n  ...obj,\n  key: \"after\",\n  ...obj2\n}));
`,
    );
    expect(
      bun.transformSync(`// @jsx foo;
console.log(<div {...obj} key="after" />);`),
    ).toBe(
      `console.log(createElement_mvmpqhxp(\"div\", {\n  ...obj,\n  key: \"after\"\n}));
`,
    );
  });

  // Non-bundle transpile without `minify.identifiers` uses `Renamer::no_op`
  // (prints symbol.original_name verbatim), so the `generatedSymbolName`
  // hash suffix on the automatic JSX runtime import is the sole collision
  // guard against a user local of the same name in the first JSX element's
  // scope. With `minify.identifiers`, MinifyRenamer assigns distinct slots
  // and the hash suffix is not emitted.
  it("JSX automatic runtime import is not shadowed by a user local", () => {
    const input =
      "export function f() { let jsx: any; let jsxDEV: any; let Fragment: any; return [<><div /></>, jsx, jsxDEV, Fragment] }";

    const noop = new Bun.Transpiler({
      loader: "tsx",
      define: { "process.env.NODE_ENV": JSON.stringify("development") },
    }).transformSync(input);
    expect(noop).toContain("jsxDEV_7x81h0kn(");
    expect(noop).toContain("Fragment_8vg9x3sq,");
    expect(noop).toContain("let jsx;");
    expect(noop).toContain("let jsxDEV;");
    expect(noop).toContain("let Fragment;");
    expect(noop).not.toMatch(/\bjsxDEV\(/);

    const minified = new Bun.Transpiler({
      loader: "tsx",
      define: { "process.env.NODE_ENV": JSON.stringify("development") },
      minify: { identifiers: true },
      autoImportJSX: true,
    }).transformSync(input);
    expect(minified).not.toContain("_7x81h0kn");
    expect(minified).not.toContain("_8vg9x3sq");
    // Import aliases must not collide with the user's `let` bindings.
    const aliases = [...minified.matchAll(/\b\w+ as (\w+)\b/g)].map(m => m[1]);
    const locals = [...minified.matchAll(/\blet (\w+);/g)].map(m => m[1]);
    expect(aliases).toHaveLength(2);
    expect(locals).toHaveLength(3);
    for (const alias of aliases) {
      expect(locals).not.toContain(alias);
    }
  });

  it("JSX bare key prop followed by key with a value does not crash", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const t = new Bun.Transpiler({
            loader: "jsx",
            define: { "process.env.NODE_ENV": JSON.stringify("development") },
            logLevel: "error",
          });
          process.stdout.write(t.transformSync('console.log(<div key key="duplicate"></div>);'));
          process.stdout.write(t.transformSync('console.log(<div key className="x" key="duplicate"></div>);'));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      'console.log(jsxDEV_7x81h0kn("div", {}, "duplicate", false, undefined, this));\n' +
        'console.log(jsxDEV_7x81h0kn("div", {\n  className: "x"\n}, "duplicate", false, undefined, this));\n',
    );
    expect(exitCode).toBe(0);
  });

  it("parses TSX arrow functions correctly", () => {
    var transpiler = new Bun.Transpiler({
      loader: "tsx",
    });
    expect(transpiler.transformSync("console.log(A = <T = unknown,>() => null)")).toBe(
      "console.log(A = () => null);\n",
    );
    expect(transpiler.transformSync("const B = <T extends string>() => null")).toBe("const B = () => null;\n");
    expect(transpiler.transformSync("const element = <T extends/>")).toContain("jsxDEV");
    expect(transpiler.transformSync("const element2 = <T extends={true}/>")).toContain("jsxDEV");
    expect(transpiler.transformSync("const element3 = <T extends></T>")).toContain("jsxDEV");
  });

  it.todo("JSX", () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
      },
    });
    expect(bun.transformSync("export var foo = <div foo />")).toBe(
      `export var foo = jsxDEV_7x81h0kn("div", {
  foo: true
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var foo = <div foo={foo} />")).toBe(
      `export var foo = jsxDEV_7x81h0kn("div", {
  foo
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var foo = <div {...foo} />")).toBe(
      `export var foo = jsxDEV_7x81h0kn("div", {
  ...foo
}, undefined, false, undefined, this);
`,
    );

    expect(bun.transformSync("export var hi = <div {foo} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  foo
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var hi = <div {foo.bar.baz} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  baz: foo.bar.baz
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var hi = <div {foo?.bar?.baz} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  baz: foo?.bar?.baz
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var hi = <div {foo['baz'].bar?.baz} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  baz: foo["baz"].bar?.baz
}, undefined, false, undefined, this);
`,
    );

    // cursed
    expect(bun.transformSync("export var hi = <div {foo[() => true].hi} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  hi: foo[() => true].hi
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var hi = <Foo {process.env.NODE_ENV} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn(Foo, {
      NODE_ENV: "development"
    }, undefined, false, undefined, this);
    `,
    );

    expect(bun.transformSync("export var hi = <div {foo['baz'].bar?.baz} />")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  baz: foo["baz"].bar?.baz
}, undefined, false, undefined, this);
`,
    );
    try {
      bun.transformSync("export var hi = <div {foo}={foo}= />");
      throw new Error("Expected error");
    } catch (e) {
      expect(e.errors[0].message.includes('Expected ">"')).toBe(true);
    }

    expect(bun.transformSync("export var hi = <div {Foo}><Foo></Foo></div>")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  Foo,
  children: jsxDEV_7x81h0kn(Foo, {}, undefined, false, undefined, this)
}, undefined, false, undefined, this);
`,
    );
    expect(bun.transformSync("export var hi = <div {Foo}><Foo></Foo></div>")).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  Foo,
  children: jsxDEV_7x81h0kn(Foo, {}, undefined, false, undefined, this)
}, undefined, false, undefined, this);
`,
    );

    expect(bun.transformSync("export var hi = <div>{123}}</div>").trim()).toBe(
      `export var hi = jsxDEV_7x81h0kn("div", {
  children: [
    123,
    "}"
  ]
}, undefined, true, undefined, this);
      `.trim(),
    );
  });

  it("JSX spread children", () => {
    var bun = new Bun.Transpiler({
      loader: "jsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
      },
    });
    expect(bun.transformSync("export var foo = <div>{...a}b</div>")).toBe(
      `export var foo = jsxDEV_7x81h0kn("div", {
  children: [
    ...a,
    "b"
  ]
}, undefined, true, undefined, this);
`,
    );

    expect(bun.transformSync("export var foo = <div>{...a}</div>")).toBe(
      `export var foo = jsxDEV_7x81h0kn("div", {
  children: [...a]
}, undefined, true, undefined, this);
`,
    );
  });

  it("JSX tag names containing '-' or ':' are string tags regardless of case", () => {
    // Matches esbuild/Babel/TypeScript: a dashed (custom element) or namespaced
    // name is never a component reference, even when it starts uppercase.
    const bun = new Bun.Transpiler({
      loader: "jsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
      },
    });
    for (const [tag, expected] of [
      ["Foo-Bar", `"Foo-Bar"`],
      ["Ns:Comp", `"Ns:Comp"`],
      ["my-el", `"my-el"`],
      ["svg:path", `"svg:path"`],
      ["Foo", `Foo`],
      ["div", `"div"`],
    ]) {
      expect(bun.transformSync(`export var foo = <${tag} />`)).toBe(
        `export var foo = jsxDEV_7x81h0kn(${expected}, {}, undefined, false, undefined, this);\n`,
      );
    }
  });

  describe("JSX syntax", () => {
    const bun = new Bun.Transpiler({
      loader: "tsx",
      tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "h", jsxFragmentFactory: "F" } },
    });
    const evaluate = code => new Function("h", "F", bun.transformSync(`return ${code}`))((...args) => args, "F");

    it.each([
      ["<a :b/>", ["a:b", null]],
      ["<Te: st></Te :st>", ["Te:st", null]],
      ["<a-b /**/ : c-d/>", ["a-b:c-d", null]],
      ["<x a : b c- :d-={0}/>", ["x", { "a:b": true, "c-:d-": 0 }]],
      ["<a b=<c/>/>", ["a", { b: ["c", null] }]],
      ["<a b=<>c</> d-e=<f g=<i/>/>>j</a>", ["a", { b: ["F", null, "c"], "d-e": ["f", { g: ["i", null] }] }, "j"]],
      ["<a b='🙂 \n 🍕' c=' &amp;\n' d='\\u\n e'/>", ["a", { b: "🙂 \n 🍕", c: " &\n", d: "\\u\n e" }]],
      ["<a b='&#xyz;'>c &# d; &#; &#65;</a>", ["a", { b: "&#xyz;" }, "c &# d; &#; A"]],
    ])("%j", (code, expected) => {
      expect(evaluate(code)).toEqual(expected);
    });

    it.each([
      ["<x : />", 'Expected identifier after "x:" in namespaced JSX name'],
      ["<x y:=''/>", 'Expected identifier after "y:" in namespaced JSX name'],
      ["<a.b:c/>", 'Expected ">" but found ":"'],
      ["<a>{...}</a>", "Unexpected }"],
    ])("%j is an error", (code, message) => {
      let error;
      try {
        evaluate(code);
      } catch (e) {
        error = e.errors?.[0] ?? e;
      }
      expect(error?.message).toBe(message);
    });
  });

  // https://github.com/oven-sh/bun/issues/30958
  // A numeric JSX entity outside the Unicode range (0..=0x10FFFF) used to
  // trip a debug_assert in u16_lead (src/bun_core/lib.rs) when the lexer
  // encoded the value as a UTF-16 surrogate pair. The lexer must reject the
  // entity with the same "JSX entity escape is too big" diagnostic it emits
  // for i32-overflow, instead of forwarding an invalid code point.
  describe("rejects out-of-range numeric JSX entities without panicking", () => {
    const bun = new Bun.Transpiler({
      loader: "jsx",
      define: { "process.env.NODE_ENV": JSON.stringify("development") },
    });

    // Covers: the original fuzzer input (0x76B22B), max+1, i32::MAX, and the
    // negative-i32 path — parse_int::<i32> accepts a leading '-' so `&#-1;`
    // lands as a negative CodePoint that must be rejected before it reaches
    // the u32 cast in push_codepoint_utf16.
    it.each(["&#7777707;", "&#x110000;", "&#2147483647;", "&#-1;"])("%s is rejected", entity => {
      expect(() => bun.transformSync(`export var x = <div>${entity}</div>`)).toThrow(/JSX entity escape is too big/);
    });

    // Boundary: 0x10FFFF is the maximum valid code point and must still work.
    it("&#x10FFFF; (max valid) still transpiles", () => {
      expect(bun.transformSync("export var x = <div>&#x10FFFF;</div>")).toContain("jsxDEV_");
    });
  });

  it("require with a dynamic non-string expression", () => {
    var nodeTranspiler = new Bun.Transpiler({ platform: "node" });
    expect(nodeTranspiler.transformSync("require('hi' + bar)")).toBe('require("hi" + bar);\n');
  });

  it("CommonJS", () => {
    var nodeTranspiler = new Bun.Transpiler({ platform: "node", minify: { syntax: false } });

    // note: even if minify syntax is off, constant folding must happen within require calls
    expect(nodeTranspiler.transformSync("module.require('hi' + 123)")).toBe('require("hi123");\n');

    expect(nodeTranspiler.transformSync("module.require(1 ? 'foo' : 'bar')")).toBe('require("foo");\n');
    expect(nodeTranspiler.transformSync("require(1 ? 'foo' : 'bar')")).toBe('require("foo");\n');

    expect(nodeTranspiler.transformSync("module.require(unknown ? 'foo' : 'bar')")).toBe(
      'unknown ? require("foo") : require("bar");\n',
    );
  });

  describe("regressions", () => {
    it("unexpected super", () => {
      const input = `
      'use strict';

      const ErrorReportingMixinBase = require('./mixin-base');
      const PositionTrackingPreprocessorMixin = require('../position-tracking/preprocessor-mixin');
      const Mixin = require('../../utils/mixin');
      
      class ErrorReportingPreprocessorMixin extends ErrorReportingMixinBase {
          constructor(preprocessor, opts) {
              super(preprocessor, opts);
      
              this.posTracker = Mixin.install(preprocessor, PositionTrackingPreprocessorMixin);
              this.lastErrOffset = -1;
          }
      
          _reportError(code) {
              //NOTE: avoid reporting error twice on advance/retreat
              if (this.lastErrOffset !== this.posTracker.offset) {
                  this.lastErrOffset = this.posTracker.offset;
                  super._reportError(code);
              }
          }
      }
      
      module.exports = ErrorReportingPreprocessorMixin;
      

`;
      expect(transpiler.transformSync(input, "js").length > 0).toBe(true);
    });
  });

  describe("scanImports", () => {
    it("decodes non-ASCII specifiers as UTF-8", () => {
      const imports = transpiler.scanImports(`import a from "./módulo-ü.js"; import b from "pkg-日本";`, "js");
      expect(imports.map(i => i.path)).toEqual(["./módulo-ü.js", "pkg-日本"]);
      expect(transpiler.scan(`import a from "./módulo-ü.js";`, "js").imports.map(i => i.path)).toEqual([
        "./módulo-ü.js",
      ]);
    });

    it("reports import paths, excluding types", () => {
      const imports = transpiler.scanImports(code, "tsx");
      expect(imports.filter(({ path }) => path === "remix")).toHaveLength(1);
      expect(imports.filter(({ path }) => path === "mod")).toHaveLength(0);
      expect(imports.filter(({ path }) => path === "react")).toHaveLength(1);
      expect(imports).toHaveLength(2);
    });

    it("reports the path of a source import and of import.source()", () => {
      const code = `import source x from "./add.wasm"; x; import.source("./dynamic.wasm"); import.defer("./deferred.js");`;
      const imports = [
        { kind: "import-statement", path: "./add.wasm" },
        { kind: "dynamic-import", path: "./dynamic.wasm" },
        { kind: "dynamic-import", path: "./deferred.js" },
      ];
      expect(new Bun.Transpiler().scanImports(code)).toEqual(imports);
      expect(new Bun.Transpiler().scan(code)).toEqual({ exports: [], imports });
    });
  });

  const parsed = (code, trim = true, autoExport = false, transpiler_ = transpiler) => {
    if (autoExport) {
      code = "export default (" + code + ")";
    }

    var out = transpiler_.transformSync(code, "js");
    if (autoExport && out.startsWith("export default ")) {
      out = out.substring("export default ".length);
    }

    if (trim) {
      out = out.trim();

      if (out.endsWith(";")) {
        out = out.substring(0, out.length - 1);
      }

      return out.trim();
    }

    return out;
  };

  const expectPrinted = (code, out) => {
    expect(parsed(code, true, true)).toBe(out);
  };

  const expectPrinted_ = (code, out) => {
    expect(parsed(code, !out.endsWith(";\n"), false)).toBe(out);
  };

  const expectPrintedMin_ = (code, out) => {
    expect(parsed(code, !out.endsWith(";\n"), false, transpilerMinifySyntax)).toBe(out);
  };

  const expectPrintedNoTrim = (code, out) => {
    expect(parsed(code, false, false)).toBe(out);
  };

  const expectBunPrinted_ = (code, out) => {
    expect(parsed(code, !out.endsWith(";\n"), false, bunTranspiler)).toBe(out);
  };

  const expectParseError = (code, message) => {
    try {
      parsed(code, false, false);
    } catch (er) {
      var err = er;
      if (er instanceof AggregateError) {
        err = err.errors[0];
      }

      expect(er.message).toBe(message);

      return;
    }

    throw new Error("Expected parse error for code\n\t" + code);
  };

  describe("parser", () => {
    it("arrays", () => {
      expectPrinted("[]", "[]");
      expectPrinted("[,]", "[,]");
      expectPrinted("[1]", "[1]");
      expectPrinted("[1,]", "[1]");
      expectPrinted("[,1]", "[, 1]");
      expectPrinted("[1,2]", "[1, 2]");
      expectPrinted("[,1,2]", "[, 1, 2]");
      expectPrinted("[1,,2]", "[1, , 2]");
      expectPrinted("[1,2,]", "[1, 2]");
      expectPrinted("[1,2,,]", "[1, 2, ,]");
    });

    it("exponentiation", () => {
      expectPrinted_("(delete x) ** 0", "(delete x) ** 0");
      expectPrinted("(delete x.prop) ** 0", "(delete x.prop) ** 0");
      expectPrinted("(delete x[0]) ** 0", "(delete x[0]) ** 0");

      expectPrinted("(delete x?.prop) ** 0", "(delete x?.prop) ** 0");

      expectPrinted("(void x) ** 0", "(void x) ** 0");
      expectPrinted("(typeof x) ** 0", "(typeof x) ** 0");
      expectPrinted("(+x) ** 0", "(+x) ** 0");
      expectPrinted("(-x) ** 0", "(-x) ** 0");
      expectPrinted("(~x) ** 0", "(~x) ** 0");
      expectPrinted("(!x) ** 0", "(!x) ** 0");
      expectPrinted("(await x) ** 0", "(await x) ** 0");
      expectPrinted("(await -x) ** 0", "(await -x) ** 0");

      expectPrinted("--x ** 2", "--x ** 2");
      expectPrinted("++x ** 2", "++x ** 2");
      expectPrinted("x-- ** 2", "x-- ** 2");
      expectPrinted("x++ ** 2", "x++ ** 2");

      expectPrinted("(-x) ** 2", "(-x) ** 2");
      expectPrinted("(+x) ** 2", "(+x) ** 2");
      expectPrinted("(~x) ** 2", "(~x) ** 2");
      expectPrinted("(!x) ** 2", "(!x) ** 2");
      expectPrinted("(-1) ** 2", "(-1) ** 2");
      expectPrinted("(+1) ** 2", "1 ** 2");
      expectPrinted("(~1) ** 2", "(~1) ** 2");
      expectPrinted("(!1) ** 2", "false ** 2");
      expectPrinted("(void x) ** 2", "(void x) ** 2");
      expectPrinted_("(delete x) ** 2", "(delete x) ** 2");
      expectPrinted("(typeof x) ** 2", "(typeof x) ** 2");
      expectPrinted("undefined ** 2", "undefined ** 2");

      expectParseError("-x ** 2", "Unexpected **");
      expectParseError("+x ** 2", "Unexpected **");
      expectParseError("~x ** 2", "Unexpected **");
      expectParseError("!x ** 2", "Unexpected **");
      expectParseError("void x ** 2", "Unexpected **");
      expectParseError("delete x ** 2", "Unexpected **");
      expectParseError("typeof x ** 2", "Unexpected **");

      expectParseError("-x.y() ** 2", "Unexpected **");
      expectParseError("+x.y() ** 2", "Unexpected **");
      expectParseError("~x.y() ** 2", "Unexpected **");
      expectParseError("!x.y() ** 2", "Unexpected **");
      expectParseError("void x.y() ** 2", "Unexpected **");
      expectParseError("delete x.y() ** 2", "Unexpected **");
      expectParseError("typeof x.y() ** 2", "Unexpected **");

      expectParseError("delete x ** 0", "Unexpected **");
      expectParseError("delete x.prop ** 0", "Unexpected **");
      expectParseError("delete x[0] ** 0", "Unexpected **");
      expectParseError("delete x?.prop ** 0", "Unexpected **");
      expectParseError("void x ** 0", "Unexpected **");
      expectParseError("typeof x ** 0", "Unexpected **");
      expectParseError("+x ** 0", "Unexpected **");
      expectParseError("-x ** 0", "Unexpected **");
      expectParseError("~x ** 0", "Unexpected **");
      expectParseError("!x ** 0", "Unexpected **");
      expectParseError("await x ** 0", "Unexpected **");
      expectParseError("await -x ** 0", "Unexpected **");
    });

    it("for-of loop variable named async", () => {
      // "\u0061sync" is the identifier `async`, which is legal as a for-of loop
      // variable, but printing it as the raw token sequence `async of` is a
      // syntax error, so the printer must parenthesize it.
      expectPrinted_("for (\\u0061sync of [7]);", "for ((async) of [7])\n  ;\n");
      expectPrinted_("for ((async) of [7]);", "for ((async) of [7])\n  ;\n");
      expectPrinted_(
        "async function f() { for await (\\u0061sync of [7]); }",
        "async function f() {\n  for await ((async) of [7])\n    ;\n}",
      );

      // The same identifier needs no parentheses when it is not directly followed by `of`
      expectPrinted_("for (async.x of [7]);", "for (async.x of [7])\n  ;\n");
      expectPrinted_("for (\\u0061sync[0] of [7]);", "for (async[0] of [7])\n  ;\n");
      expectPrinted_("for (x[\\u0061sync] of [7]);", "for (x[async] of [7])\n  ;\n");
      expectPrinted_("for (\\u0061sync in x);", "for (async in x)\n  ;\n");

      // `let` as a for-of loop variable keeps its parentheses too
      expectPrinted_("for ((let) of [7]);", "for ((let) of [7])\n  ;\n");

      // The keyword spelling is a syntax error, which is why the parentheses matter
      expect(() => parsed("for (async of [7]);", false, false)).toThrow();
      expectParseError("for (async\nof [7]);", 'For loop initializers cannot start with "async of"');
      expectPrinted_(
        "async function f() { for await (async\nof [7]); }",
        "async function f() {\n  for await ((async) of [7])\n    ;\n}",
      );
    });

    it("first token of the output", async () => {
      // The printer tracks "position after the previous operator / number /
      // regexp" to decide when a space or parentheses are required. Those
      // positions start out as "none", which must not match the empty output.
      expectPrintedNoTrim("++x;", "++x;\n");
      expectPrintedNoTrim("--x;", "--x;\n");
      expectPrintedNoTrim("+x;", "+x;\n");
      expectPrintedNoTrim("-x;", "-x;\n");
      expectPrintedNoTrim("let;", "let;\n");
      expectPrintedNoTrim("delete x.y;", "delete x.y;\n");
      expectPrintedNoTrim("/a/.test(x);", "/a/.test(x);\n");

      // The same statements later in the output
      expectPrintedNoTrim("x;\n++x;", "x;\n++x;\n");
      expectPrintedNoTrim("x;\nlet;", "x;\nlet;\n");

      // The async form uses the printer's returned byte count to decide whether the output is empty
      const plain = new Bun.Transpiler({ loader: "js" });
      expect(await plain.transform("++x;")).toBe("++x;\n");
      expect(await plain.transform("x;")).toBe("x;\n");
      expect(await plain.transform("1;")).toBe("");

      // The rules themselves still apply between two tokens
      const minify = new Bun.Transpiler({ loader: "js", minifyWhitespace: true });
      const print = code => minify.transformSync(code);
      expect(print("++x;")).toBe("++x;");
      expect(print("+x;")).toBe("+x;");
      expect(print("x + ++y;")).toBe("x+ ++y;");
      expect(print("x - --y;")).toBe("x- --y;");
      expect(print("x + +y;")).toBe("x+ +y;");
      expect(print("x - -y;")).toBe("x- -y;");
      expect(print("x < !--y;")).toBe("x<! --y;");
      expect(print("x-- > y;")).toBe("x-- >y;");
      expect(print("x instanceof y;")).toBe("x instanceof y;");
      expect(print("a / /b/;")).toBe("a/ /b/;");
      expect(print("/a/ in b;")).toBe("/a/ in b;");
      expect(print("x = 1..toString();")).toBe("x=1 .toString();");
      expect(print("class A { #a; b = [1..#a, 1.5.#a, 1?.#a] }")).toBe("class A{#a;b=[1 .#a,1.5.#a,1?.#a]}");
    });

    it("await", () => {
      expectPrinted("await x", "await x");
      expectPrinted("await +x", "await +x");
      expectPrinted("await -x", "await -x");
      expectPrinted("await ~x", "await ~x");
      expectPrinted("await !x", "await !x");
      expectPrinted("await --x", "await --x");
      expectPrinted("await ++x", "await ++x");
      expectPrinted("await x--", "await x--");
      expectPrinted("await x++", "await x++");
      expectPrinted("await void x", "await void x");
      expectPrinted("await typeof x", "await typeof x");
      expectPrinted("await (x * y)", "await (x * y)");
      expectPrinted("await (x ** y)", "await (x ** y)");

      expectPrinted_("async function f() { await delete x }", "async function f() {\n  await delete x;\n}");

      // expectParseError(
      //   "await delete x",
      //   "Delete of a bare identifier cannot be used in an ECMAScript module"
      // );
    });

    it("import assert", () => {
      expectPrinted_(
        `import json from "./foo.json" assert { type: "json" };`,
        `import json from "./foo.json" with { type: "json" }`,
      );
      for (const statement of [
        `import"x"`,
        `import x from "x"`,
        `export * from "x"`,
        `export * as x from "x"`,
        `export { x } from "x"`,
      ]) {
        expectPrinted_(`${statement} with {}`, statement);
        expectPrinted_(`${statement}\nwith\n{\ntype\n:\n'css'\n,\n}`, `${statement} with { type: "css" }`);
        expectPrinted_(
          `${statement} with { if: 'a', 'type': 'json', 'c d': '', '': 'é' }`,
          `${statement} with { type: "json" }`,
        );
        expectParseError(`${statement} with { x: 'y', 'x': 'y' }`, `Duplicate import attribute "x"`);
        expectParseError(`${statement} assert { x: 'y', x: 'z' }`, `Duplicate import assertion "x"`);
        expectParseError(`${statement} with { x: y }`, `Expected string but found "y"`);
        expectParseError(`${statement} with { ['x']: 'y' }`, `Expected identifier but found "["`);
      }
      expectPrinted_(`import "x"\nassert(y)`, `import"x";\nassert(y)`);
      expectPrinted_(`import json from "./foo.json";`, `import json from "./foo.json"`);
      expectPrinted_(`import("./foo.json", { type: "json" });`, `import("./foo.json", { type: \"json\" })`);
    });

    it("import source, import.source() and import.defer()", () => {
      expectPrinted_(`import source x from "./add.wasm"; x`, `import source x from "./add.wasm";\nx`);
      expectPrinted_(`import source from from "./add.wasm"; from`, `import source from from "./add.wasm";\nfrom`);
      expectPrinted_(
        `import source source from "./add.wasm"; source`,
        `import source source from "./add.wasm";\nsource`,
      );
      expectPrinted_(`import.source("./add.wasm")`, `import.source("./add.wasm")`);
      expectPrinted_(`import.source(a + b)`, `import.source(a + b)`);
      expectPrinted_(`import.defer("./x.js")`, `import.defer("./x.js")`);
      expectPrinted_(`import.defer(a + b)`, `import.defer(a + b)`);

      ts.expectPrinted_(
        `import source x from "./add.wasm"; const y: WebAssembly.Module = x;`,
        `import source x from "./add.wasm";\nconst y = x`,
      );
      ts.expectPrinted_(
        `const x: WebAssembly.Module = await import.source("./add.wasm")`,
        `const x = await import.source("./add.wasm")`,
      );
      ts.expectPrinted_(`const ns: object = await import.defer("./x.js")`, `const ns = await import.defer("./x.js")`);

      const minified = new Bun.Transpiler({ loader: "js", minify: { whitespace: true } });
      expect(minified.transformSync(`import source x from "./add.wasm"; x; import.source("./add.wasm");`)).toBe(
        `import source x from"./add.wasm";x;import.source("./add.wasm");`,
      );
    });

    it("import source from '...' is a default import named source", () => {
      // These were default imports before source phase imports too.
      expectPrinted_(`import source from "./x.js"; source`, `import source from "./x.js";\nsource`);
      expectPrinted_(`import source, { a } from "./x.js"; source, a`, `import source, { a } from "./x.js";\nsource, a`);
    });

    it("an unused import source is removed from TypeScript and kept in JavaScript", () => {
      const code = `import source x from "./add.wasm";\nconsole.log(1);\n`;
      const options = { trimUnusedImports: true };
      expect(new Bun.Transpiler({ loader: "ts", ...options }).transformSync(code)).toBe("console.log(1);\n");
      expect(new Bun.Transpiler({ loader: "js", ...options }).transformSync(code)).toBe(code);
      // A binding that is read is kept.
      expect(
        new Bun.Transpiler({ loader: "ts", ...options }).transformSync(`import source x from "./add.wasm";\nx;\n`),
      ).toBe(`import source x from "./add.wasm";\nx;\n`);
    });

    it("import with unicode", () => {
      expectPrinted_(`import { name } from 'modထ';`, `import { name } from "modထ"`);
      expectPrinted_(`import { name } from 'mod\\u1011';`, `import { name } from "modထ"`);
      expectPrinted_(`import('modထ');`, `import("modထ")`);
      expectPrinted_(`import('mod\\u1011');`, `import("modထ")`);
    });
    it("import with quote", () => {
      expectPrinted_(`import { name } from '".ts';`, `import { name } from '".ts'`);
    });

    it("import with separator-only or trailing-separator path", () => {
      expectPrinted_(`import "/"`, `import"/"`);
      expectPrinted_(`import "//"`, `import"//"`);
      expectPrinted_(`import "///"`, `import"///"`);
      expectPrinted_(`import "foo//"`, `import"foo//"`);
      expectPrinted_(`import "foo///"`, `import"foo///"`);
      expectPrinted_(`export * from "/"`, `export * from "/"`);
      expectPrinted_(`export * from "foo//"`, `export * from "foo//"`);
      expectPrinted_(`export { a } from "/"`, `export { a } from "/"`);
    });

    it("empty string as import/export clause alias", () => {
      // ModuleExportName may be any well-formed string literal, including "".
      expectPrinted_(`import { "" as z } from "m"; z`, `import { "" as z } from "m";\nz`);
      expectPrinted_(`let z = 1; export { z as "" }`, `let z = 1;\n\nexport { z as "" }`);
      expectPrinted_(`export { "" as z } from "m"`, `export { "" as z } from "m"`);
      expectPrinted_(`export { z as "" } from "m"`, `export { z as "" } from "m"`);
      expectPrinted_(`export { "" as "" } from "m"`, `export { "" } from "m"`);
      expectPrinted_(`export * as "" from "m"`, `export * as "" from "m"`);
    });

    it("import clause with more than 65535 names", () => {
      // "a0000, a0001, ... affff": 65536 distinct names. Byte writes into one
      // Buffer keep this fast on debug builds, where per-name string concat is slow.
      const hex = Buffer.from("0123456789abcdef");
      const names = Buffer.alloc(65536 * 7, "a0000, ");
      for (let i = 0; i < 65536; i++) {
        names[i * 7 + 1] = hex[i >> 12];
        names[i * 7 + 2] = hex[(i >> 8) & 15];
        names[i * 7 + 3] = hex[(i >> 4) & 15];
        names[i * 7 + 4] = hex[i & 15];
      }
      const list = names.toString("latin1", 0, names.length - 2);
      const out = new Bun.Transpiler({ loader: "js" }).transformSync("import def, {" + list + '} from "./m.js";');
      expect(out).toBe("import def, { " + list + ' } from "./m.js";\n');
    });

    it("string quote selection", () => {
      expectPrinted_(`console.log("\\n")`, "console.log(`\n`)");
      expectPrinted_(`console.log("\\"")`, `console.log('"')`);
      expectPrinted_(`console.log('\\'')`, `console.log("'")`);
      expectPrinted_("console.log(`\\`hi\\``)", "console.log(`\\`hi\\``)");
      expectPrinted_(`console.log("ထ")`, `console.log("ထ")`);
      expectPrinted_(`console.log("\\u1011")`, `console.log("ထ")`);
    });

    it("unicode surrogates", () => {
      expectPrinted_(`console.log("𐌴")`, 'console.log("\\uD800\\uDF34")');
      expectPrinted_(`console.log("\\u{10334}")`, 'console.log("\\uD800\\uDF34")');
      expectPrinted_(`console.log("\\uD800\\uDF34")`, 'console.log("\\uD800\\uDF34")');
      expectPrinted_(`console.log("\\u{10334}" === "\\uD800\\uDF34")`, "console.log(true)");
      expectPrinted_(`console.log("\\u{10334}" === "\\uDF34\\uD800")`, "console.log(false)");
      expectPrintedMin_(`console.log("abc" + "def")`, 'console.log("abcdef")');
      expectPrintedMin_(`console.log("\\uD800" + "\\uDF34")`, 'console.log("\\uD800" + "\\uDF34")');
    });

    it("fold string addition", () => {
      expectPrinted_(
        `
const a = "[^aeiou]";
const b = a + "[^aeiouy]*";
console.log(a);
        `,
        `
const a = "[^aeiou]";
const b = a + "[^aeiouy]*";
console.log(a)
        `.trim(),
      );

      expectPrintedMin_(`export const foo = "a" + "b";`, `export const foo = "ab"`);
      expectPrintedMin_(
        `export const foo = "F" + "0" + "F" + "0123456789" + "ABCDEF" + "0123456789ABCDEFF0123456789ABCDEF00" + "b";`,
        `export const foo = "F0F0123456789ABCDEF0123456789ABCDEFF0123456789ABCDEF00b"`,
      );
      expectPrintedMin_(`export const foo = "a" + 1 + "b";`, `export const foo = "a1b"`);
      expectPrintedMin_(`export const foo = "a" + "b" + 1 + "b";`, `export const foo = "ab1b"`);
      expectPrintedMin_(`export const foo = "a" + "b" + 1 + "b" + "c";`, `export const foo = "ab1bc"`);
    });

    it("numeric constants", () => {
      expectBunPrinted_("export const foo = 1 + 2", "export const foo = 3");
      expectBunPrinted_("export const foo = 1 - 2", "export const foo = -1");
      expectBunPrinted_("export const foo = 1 * 2", "export const foo = 2");
    });

    it.todo("pass objects to macros", () => {
      var object = {
        helloooooooo: {
          message: [12345],
        },
      };

      const output = bunTranspiler.transformSync(
        `
        import {whatDidIPass} from 'inline';

        export function foo() {
         return whatDidIPass();
        }
      `,
        object,
      );
      expect(output).toBe(`export function foo() {
  return {
    helloooooooo: {
      message: [
        12345
      ]
    }
  };
}
`);
    });

    it.todo("macros can return a promise", () => {
      var object = {
        helloooooooo: {
          message: [12345],
        },
      };

      const output = bunTranspiler.transformSync(
        `
        import {promiseReturningFunction} from 'inline';

        export function foo() {
         return promiseReturningFunction();
        }
      `,
        object,
      );
      expect(output).toBe(`export function foo() {
  return 1;
}
`);
    });

    it.todo("macros can return a Response body", () => {
      // "promiseReturningCtx" is this:
      // export function promiseReturningCtx(expr, ctx) {
      //   return new Promise((resolve, reject) => {
      //     setTimeout(() => {
      //       resolve(ctx);
      //     }, 1);
      //   });
      // }
      var object = Response.json({ hello: "world" });

      const input = `
import {promiseReturningCtx} from 'inline';

export function foo() {
  return promiseReturningCtx();
}
`.trim();

      const output = `
export function foo() {
  return { hello: "world" };
}
`.trim();

      expect(bunTranspiler.transformSync(input, object).trim()).toBe(output);
    });

    it.todo("macros get dead code eliminated", () => {
      var object = Response.json({
        big: {
          object: {
            beep: "boop",
            huge: 123,
          },
          blobby: {
            beep: "boop",
            huge: 123,
          },
        },
        dead: "hello world!",
      });

      const input = `
import {promiseReturningCtx} from 'inline';

export const {dead} = promiseReturningCtx();
`.trim();

      const output = `
export const { dead } = { dead: "hello world!" };
`.trim();

      expect(bunTranspiler.transformSync(input, object).trim()).toBe(output);
    });

    it("rewrite string to length", () => {
      expectBunPrinted_(`export const foo = "a".length + "b".length;`, `export const foo = 2`);
      // check rope string
      expectBunPrinted_(`export const foo = ("a" + "b").length;`, `export const foo = 2`);
      expectBunPrinted_(
        // check UTF-16
        `export const foo = "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌".length;`,
        `export const foo = 52`,
      );
      // no rope string for non-ascii
      expectBunPrinted_(`export const foo = ("æ" + "™").length;`, `export const foo = ("æ" + "™").length`);
    });

    describe("Bun.js", () => {
      it.todo("require -> import.meta.require", () => {
        expectBunPrinted_(
          `export const foo = require('bar.node')`,
          `export const foo = import.meta.require("bar.node")`,
        );
        expectBunPrinted_(
          `export const foo = require('bar.node')`,
          `export const foo = import.meta.require("bar.node")`,
        );
      });

      it.todo("require.resolve -> import.meta.require.resolve", () => {
        expectBunPrinted_(
          `export const foo = require.resolve('bar.node')`,
          `export const foo = import.meta.require.resolve("bar.node")`,
        );
      });

      it.todo('require.resolve(path, {paths: ["blah"]}) -> import.meta.require.resolve', () => {
        expectBunPrinted_(
          `export const foo = require.resolve('bar.node', {paths: ["blah"]})`,
          `export const foo = import.meta.require.resolve("bar.node", { paths: ["blah"] })`,
        );
      });

      it.todo("require is defined", () => {
        expectBunPrinted_(
          `
const {resolve} = require;
console.log(resolve.length)
          `.trim(),
          `
const { resolve } = import.meta.require;
console.log(resolve.length)
          `.trim(),
        );
      });
    });

    describe("Browsers", () => {
      it('require.resolve("my-module") is untouched', () => {
        // we used to inline the string for this, but that is always incorrect as require.resolve builds an exact path.
        expectPrinted_(
          `export const foo = require.resolve('my-module')`,
          `export const foo = require.resolve("my-module")`,
        );
      });
    });

    it("define", () => {
      expectPrinted_(`export default typeof user_undefined === 'undefined';`, `export default true`);
      expectPrinted_(`export default typeof user_undefined !== 'undefined';`, `export default false`);

      expectPrinted_(`export default typeof user_undefined !== 'undefined';`, `export default false`);
      expectPrinted_(`export default !user_undefined;`, `export default true`);

      expectPrinted_(`export default user_nested;`, `export default location.origin`);
      expectPrinted_("hello.earth('hi')", 'hello.mars("hi")');
      expectPrinted_("Math.log('hi')", 'console.error("hi")');
    });

    it("jsx symbol should work", () => {
      expectBunPrinted_(`var x = jsx; export default x;`, "var x = jsx;\nexport default x");
    });

    it.todo("decls", () => {
      // expectParseError("var x = 0", "");
      // expectParseError("let x = 0", "");
      // expectParseError("const x = 0", "");
      // expectParseError("for (var x = 0;;) ;", "");
      // expectParseError("for (let x = 0;;) ;", "");
      // expectParseError("for (const x = 0;;) ;", "");

      // expectParseError("for (var x in y) ;", "");
      // expectParseError("for (let x in y) ;", "");
      // expectParseError("for (const x in y) ;", "");
      // expectParseError("for (var x of y) ;", "");
      // expectParseError("for (let x of y) ;", "");
      // expectParseError("for (const x of y) ;", "");

      // expectParseError("var x", "");
      // expectParseError("let x", "");
      expectParseError("const x", 'The constant "x" must be initialized');
      expectParseError("const {}", "This constant must be initialized");
      expectParseError("const []", "This constant must be initialized");
      // expectParseError("for (var x;;) ;", "");
      // expectParseError("for (let x;;) ;", "");
      expectParseError("for (const x;;) ;", 'The constant "x" must be initialized');
      expectParseError("for (const {};;) ;", "This constant must be initialized");
      expectParseError("for (const [];;) ;", "This constant must be initialized");

      // Make sure bindings are visited during parsing
      expectPrinted_("var {[x]: y} = {}", "var { [x]: y } = {}");
      expectPrinted_("var {...x} = {}", "var { ...x } = {}");

      // Test destructuring patterns
      expectPrinted_("var [...x] = []", "var [...x] = []");
      expectPrinted_("var {...x} = {}", "var { ...x } = {}");

      expectPrinted_("export var foo = ([...x] = []) => {}", "export var foo = ([...x] = []) => {}");

      expectPrinted_("export var foo = ({...x} = {}) => {}", "export var foo = ({ ...x } = {}) => {}");

      expectParseError("var [...x,] = []", 'Unexpected "," after rest pattern');
      expectParseError("var {...x,} = {}", 'Unexpected "," after rest pattern');
      expectParseError(
        "export default function() { return ([...x,] = []) => {} }",
        "Unexpected trailing comma after rest element",
      );
      expectParseError("({...x,} = {}) => {}", "Unexpected trailing comma after rest element");

      expectPrinted_("[b, ...c] = d", "[b, ...c] = d");
      expectPrinted_("([b, ...c] = d)", "[b, ...c] = d");
      expectPrinted_("({b, ...c} = d)", "({ b, ...c } = d)");
      expectPrinted_("({a = b} = c)", "({ a = b } = c)");
      expectPrinted_("({a: b = c} = d)", "({ a: b = c } = d)");
      expectPrinted_("({a: b.c} = d)", "({ a: b.c } = d)");
      expectPrinted_("[a = {}] = b", "[a = {}] = b");
      expectPrinted_("[[...a, b].x] = c", "[[...a, b].x] = c");
      expectPrinted_("[{...a, b}.x] = c", "[{ ...a, b }.x] = c");
      expectPrinted_("({x: [...a, b].x} = c)", "({ x: [...a, b].x } = c)");
      expectPrinted_("({x: {...a, b}.x} = c)", "({ x: { ...a, b }.x } = c)");
      expectPrinted_("[x = [...a, b]] = c", "[x = [...a, b]] = c");
      expectPrinted_("[x = {...a, b}] = c", "[x = { ...a, b }] = c");
      expectPrinted_("({x = [...a, b]} = c)", "({ x = [...a, b] } = c)");
      expectPrinted_("({x = {...a, b}} = c)", "({ x = { ...a, b } } = c)");

      expectPrinted_("(x = y)", "x = y");
      expectPrinted_("([] = [])", "[] = []");
      expectPrinted_("({} = {})", "({} = {})");
      expectPrinted_("([[]] = [[]])", "[[]] = [[]]");
      expectPrinted_("({x: {}} = {x: {}})", "({ x: {} } = { x: {} })");
      expectPrinted_("(x) = y", "x = y");
      expectParseError("([]) = []", "Invalid assignment target");
      expectParseError("({}) = {}", "Invalid assignment target");
      expectParseError("[([])] = [[]]", "Invalid assignment target");
      expectParseError("({x: ({})} = {x: {}})", "Invalid assignment target");
      expectParseError("(([]) = []) => {}", "Unexpected parentheses in binding pattern");
      expectParseError("(({}) = {}) => {}", "Unexpected parentheses in binding pattern");
      expectParseError("function f(([]) = []) {}", "Parse error");
      expectParseError(
        "function f(({}) = {}) {}",
        "Parse error",
        // 'Expected identifier but found "("\n'
      );

      expectPrintedNoTrim("for (x in y) ;", "for (x in y)\n  ;\n");
      expectPrintedNoTrim("for ([] in y) ;", "for ([] in y)\n  ;\n");
      expectPrintedNoTrim("for ({} in y) ;", "for ({} in y)\n  ;\n");
      expectPrintedNoTrim("for ((x) in y) ;", "for (x in y)\n  ;\n");
      expectParseError("for (x in y)", "Unexpected end of file");
      expectParseError("for ([] in y)", "Unexpected end of file");
      expectParseError("for ({} in y)", "Unexpected end of file");
      expectParseError("for ((x) in y)", "Unexpected end of file");
      expectParseError("for (([]) in y) ;", "Invalid assignment target");
      expectParseError("for (({}) in y) ;", "Invalid assignment target");

      expectPrintedNoTrim("for (x of y) ;", "for (x of y)\n  ;\n");
      expectPrintedNoTrim("for ([] of y) ;", "for ([] of y)\n  ;\n");
      expectPrintedNoTrim("for ({} of y) ;", "for ({} of y)\n  ;\n");
      expectPrintedNoTrim("for ((x) of y) ;", "for (x of y)\n  ;\n");
      expectPrintedNoTrim("for (x of y) {}", "for (x of y)\n  ;\n");
      expectPrintedNoTrim("for ([] of y) {}", "for ([] of y)\n  ;\n");
      expectPrintedNoTrim("for ({} of y) {}", "for ({} of y)\n  ;\n");
      expectPrintedNoTrim("for ((x) of y) {}", "for (x of y)\n  ;\n");
      expectParseError("for (x of y)", "Unexpected end of file");
      expectParseError("for ([] of y)", "Unexpected end of file");
      expectParseError("for ({} of y)", "Unexpected end of file");
      expectParseError("for ((x) of y)", "Unexpected end of file");
      expectParseError("for (([]) of y) ;", "Invalid assignment target");
      expectParseError("for (({}) of y) ;", "Invalid assignment target");

      expectParseError("[[...a, b]] = c", 'Unexpected "," after rest pattern');
      expectParseError("[{...a, b}] = c", 'Unexpected "," after rest pattern');
      expectParseError("({x: [...a, b]} = c)", 'Unexpected "," after rest pattern');
      expectParseError("({x: {...a, b}} = c)", 'Unexpected "," after rest pattern');
      expectParseError("[b, ...c,] = d", 'Unexpected "," after rest pattern');
      expectParseError("([b, ...c,] = d)", 'Unexpected "," after rest pattern');
      expectParseError("({b, ...c,} = d)", 'Unexpected "," after rest pattern');
      expectParseError("({a = b})", 'Unexpected "="');
      expectParseError("({x = {a = b}} = c)", 'Unexpected "="');
      expectParseError("[a = {b = c}] = d", 'Unexpected "="');

      expectPrintedNoTrim("for ([{a = {}}] in b) ;", "for ([{ a = {} }] in b)\n  ;\n");
      expectPrintedNoTrim("for ([{a = {}}] of b) ;", "for ([{ a = {} }] of b)\n  ;\n");
      expectPrintedNoTrim("for ({a = {}} in b) ;", "for ({ a = {} } in b)\n  ;\n");
      expectPrintedNoTrim("for ({a = {}} of b) ;", "for ({ a = {} } of b)\n  ;\n");
      expectParseError("for ([{a = {}}] in b)", "Unexpected end of file");
      expectParseError("for ([{a = {}}] of b)", "Unexpected end of file");
      expectParseError("for ({a = {}} in b)", "Unexpected end of file");
      expectParseError("for ({a = {}} of b)", "Unexpected end of file");

      // this is different from esbuild
      expectPrintedNoTrim("for ([{a = {}}] in b) {}", "for ([{ a = {} }] in b)\n  ;\n");
      expectPrintedNoTrim("for ([{a = {}}] of b) {}", "for ([{ a = {} }] of b)\n  ;\n");
      expectPrintedNoTrim("for ({a = {}} in b) {}", "for ({ a = {} } in b)\n  ;\n");
      expectPrintedNoTrim("for ({a = {}} of b) {}", "for ({ a = {} } of b)\n  ;\n");
      expectPrintedNoTrim("for (x in y) {}", "for (x in y)\n  ;\n");
      expectPrintedNoTrim("for ([] in y) {}", "for ([] in y)\n  ;\n");
      expectPrintedNoTrim("for ({} in y) {}", "for ({} in y)\n  ;\n");
      expectPrintedNoTrim("for ((x) in y) {}", "for (x in y)\n  ;\n");
      expectPrintedNoTrim("while (true) {}", "while (true)\n  ;\n");

      expectPrintedNoTrim("while (true) ;", "while (true)\n  ;\n");
      expectParseError("while (1)", "Unexpected end of file");

      expectParseError("({a = {}} in b)", 'Unexpected "="');
      expectParseError("[{a = {}}]\nof()", 'Unexpected "="');
      expectParseError("for ([...a, b] in c) {}", 'Unexpected "," after rest pattern');
      expectParseError("for ([...a, b] of c) {}", 'Unexpected "," after rest pattern');
    });

    it("binding pattern error locations point at the operator", () => {
      const parseErrorAt = code => {
        try {
          parsed(code, false, false);
        } catch (er) {
          const err = er instanceof AggregateError ? er.errors[0] : er;
          return { message: err.message, offset: err.position?.offset };
        }
        throw new Error("Expected parse error for code\n\t" + code);
      };

      expect(parseErrorAt("((...a = 1) => {})")).toEqual({
        message: "A rest argument cannot have a default initializer",
        offset: "((...a ".length,
      });
      expect(parseErrorAt("x = 1; ([...a = 1]) => {}")).toEqual({
        message: "A rest argument cannot have a default initializer",
        offset: "x = 1; ([...a ".length,
      });
      expect(parseErrorAt("a;b;(([]) = []) => {}")).toEqual({
        message: "Unexpected parentheses in binding pattern",
        offset: "a;b;(".length,
      });
      expect(parseErrorAt("a;b;(({}) = {}) => {}")).toEqual({
        message: "Unexpected parentheses in binding pattern",
        offset: "a;b;(".length,
      });
    });

    it("for-in and for-of loop initializers", () => {
      // Annex B: a plain identifier "var" binding may keep its initializer in a sloppy-mode for-in
      expectPrintedNoTrim("for (var x = 1 in y) ;", "x = 1;\nfor (x in y)\n  ;\nvar x;\n");

      // A destructuring binding can never have an initializer in a for-in/for-of head
      expectParseError("for (var [a] = 1 in y) ;", "for-in loop variables cannot have an initializer");
      expectParseError("for (var {a} = 1 in y) ;", "for-in loop variables cannot have an initializer");
      expectParseError("for (var [a] = 1 of y) ;", "for-of loop variables cannot have an initializer");
      expectParseError("for (var {a} = 1 of y) ;", "for-of loop variables cannot have an initializer");

      // "let" and "const" bindings can never have an initializer in a for-in/for-of head
      expectParseError("for (let x = 1 in y) ;", "for-in loop variables cannot have an initializer");
      expectParseError("for (let x = 1 of y) ;", "for-of loop variables cannot have an initializer");
      expectParseError("for (let [a] = 1 in y) ;", "for-in loop variables cannot have an initializer");
      expectParseError("for (let {a} = 1 of y) ;", "for-of loop variables cannot have an initializer");
      expectParseError("for (const x = 1 in y) ;", "for-in loop variables cannot have an initializer");
      expectParseError("for (const x = 1 of y) ;", "for-of loop variables cannot have an initializer");

      // for-in/for-of heads must have exactly one declaration
      expectParseError("for (var x, y in z) ;", "for-in loops must have a single declaration");
      expectParseError("for (let x, y in z) ;", "for-in loops must have a single declaration");
      expectParseError("for (let x, y of z) ;", "for-of loops must have a single declaration");

      // Declarations without an initializer are still allowed
      expectPrintedNoTrim("for (var x in y) ;", "for (x in y)\n  ;\nvar x;\n");
      expectPrintedNoTrim("for (var [a] in y) ;", "for ([a] in y)\n  ;\nvar a;\n");
      expectPrintedNoTrim("for (let [a] of y) ;", "for (let [a] of y)\n  ;\n");
      expectPrintedNoTrim("for (const {a} of y) ;", "for (const { a } of y)\n  ;\n");
    });

    it("regexp", () => {
      expectPrinted("/x/g", "/x/g");
      expectPrinted("/x/i", "/x/i");
      expectPrinted("/x/m", "/x/m");
      expectPrinted("/x/s", "/x/s");
      expectPrinted("/x/u", "/x/u");
      expectPrinted("/x/y", "/x/y");
      expectPrinted("/gimme/g", "/gimme/g");
      expectPrinted("/gimgim/g", "/gimgim/g");

      expectParseError("/x/msuygig", 'Duplicate flag "g" in regular expression');
    });

    it("identifier escapes", () => {
      expectPrinted_("var _\\u0076\\u0061\\u0072", "var _var");
      expectParseError("var \\u0076\\u0061\\u0072", 'Expected identifier but found "\\u0076\\u0061\\u0072"');
      expectParseError("\\u0076\\u0061\\u0072 foo", "Unexpected \\u0076\\u0061\\u0072");

      expectPrinted_("foo._\\u0076\\u0061\\u0072", "foo._var");
      expectPrinted_("foo.\\u0076\\u0061\\u0072", "foo.var");

      // expectParseError("\u200Ca", 'Unexpected "\\u200c"');
      // expectParseError("\u200Da", 'Unexpected "\\u200d"');
    });

    describe("dead code elimination", () => {
      const transpilerNoDCE = new Bun.Transpiler({ deadCodeElimination: false });
      it("should DCE with deadCodeElimination: true or by default", () => {
        expect(parsed("123", true, false)).toBe("");
        expect(parsed("[-1, 2n, null]", true, false)).toBe("");
        expect(parsed("true", true, false)).toBe("");
        expect(parsed("!0", true, false)).toBe("");
        expect(parsed('if (!1) "dead";', true, false)).toBe("if (false)");
        expect(parsed("if (!1) var x = 2;", true, false)).toBe("if (false)\n  var x");
        expect(parsed("if (undefined) { let y = Math.random(); }", true, false)).toBe("if (undefined) {}");
      });
      it("should not DCE with deadCodeElimination: false", () => {
        expect(parsed("123", true, false, transpilerNoDCE)).toBe("123");
        expect(parsed("[1, 2n, null]", true, false, transpilerNoDCE)).toBe("[1, 2n, null]");
        expect(parsed("true", true, false, transpilerNoDCE)).toBe("true");
        expect(parsed("!0", true, false, transpilerNoDCE)).toBe("!0");
        // A string statement that is kept prints as a template literal, which is never a directive.
        expect(parsed('if (!1) "dead";', true, false, transpilerNoDCE)).toBe("if (!1)\n  `dead`");
        expect(parsed("if (!1) var x = 2;", true, false, transpilerNoDCE)).toBe("if (!1)\n  var x = 2");
        expect(parsed("if (undefined) { let y = Math.random(); }", true, false, transpilerNoDCE)).toBe(
          "if (undefined) {\n  let y = Math.random();\n}",
        );
      });
    });
  });

  it("private identifiers", () => {
    expectParseError("#foo", "Unexpected #foo");
    expectParseError("#foo in this", "Unexpected #foo");
    expectParseError("this.#foo", 'Expected identifier but found "#foo"');
    expectParseError("this?.#foo", 'Expected identifier but found "#foo"');
    expectParseError("({ #foo: 1 })", 'Expected identifier but found "#foo"');
    expectParseError("class Foo { x = { #foo: 1 } }", 'Expected identifier but found "#foo"');
    expectParseError("class Foo { x = #foo }", 'Expected "in" but found "}"');
    expectParseError("class Foo { #foo; foo() { delete this.#foo } }", 'Deleting the private name "#foo" is forbidden');
    expectParseError(
      "class Foo { #foo; foo() { delete this?.#foo } }",
      'Deleting the private name "#foo" is forbidden',
    );
    expectParseError("class Foo extends Bar { #foo; foo() { super.#foo } }", 'Expected identifier but found "#foo"');
    expectParseError("class Foo { #foo = () => { for (#foo in this) ; } }", "Unexpected #foo");
    expectParseError("class Foo { #foo = () => { for (x = #foo in this) ; } }", "Unexpected #foo");
    expectPrinted_("class Foo { #foo }", "class Foo {\n  #foo;\n}");
    expectPrinted_("class Foo { #foo = 1 }", "class Foo {\n  #foo = 1;\n}");
    expectPrinted_("class Foo { #foo = #foo in this }", "class Foo {\n  #foo = #foo in this;\n}");
    expectPrinted_(
      "class Foo { #foo = #foo in (#bar in this); #bar }",
      "class Foo {\n  #foo = #foo in (#bar in this);\n  #bar;\n}",
    );
    expectPrinted_("class Foo { #foo() {} }", "class Foo {\n  #foo() {}\n}");
    expectPrinted_("class Foo { get #foo() {} }", "class Foo {\n  get #foo() {}\n}");
    expectPrinted_("class Foo { set #foo(x) {} }", "class Foo {\n  set #foo(x) {}\n}");
    expectPrinted_("class Foo { static #foo }", "class Foo {\n  static #foo;\n}");
    expectPrinted_("class Foo { static #foo = 1 }", "class Foo {\n  static #foo = 1;\n}");
    expectPrinted_("class Foo { static #foo() {} }", "class Foo {\n  static #foo() {}\n}");
    expectPrinted_("class Foo { static get #foo() {} }", "class Foo {\n  static get #foo() {}\n}");
    expectPrinted_("class Foo { static set #foo(x) {} }", "class Foo {\n  static set #foo(x) {}\n}");

    expectParseError("class Foo { #foo = #foo in #bar in this; #bar }", "Unexpected #bar");

    expectParseError("class Foo { #constructor }", 'Invalid field name "#constructor"');
    expectParseError("class Foo { #constructor() {} }", 'Invalid method name "#constructor"');
    expectParseError("class Foo { static #constructor }", 'Invalid field name "#constructor"');
    expectParseError("class Foo { static #constructor() {} }", 'Invalid method name "#constructor"');
    expectParseError("class Foo { #\\u0063onstructor }", 'Invalid field name "#constructor"');
    expectParseError("class Foo { #\\u0063onstructor() {} }", 'Invalid method name "#constructor"');
    expectParseError("class Foo { static #\\u0063onstructor }", 'Invalid field name "#constructor"');
    expectParseError("class Foo { static #\\u0063onstructor() {} }", 'Invalid method name "#constructor"');
    const errorText = '"#foo" has already been declared';
    expectParseError("class Foo { #foo; #foo }", errorText);
    expectParseError("class Foo { #foo; static #foo }", errorText);
    expectParseError("class Foo { static #foo; #foo }", errorText);
    expectParseError("class Foo { #foo; #foo() {} }", errorText);
    expectParseError("class Foo { #foo; get #foo() {} }", errorText);
    expectParseError("class Foo { #foo; set #foo(x) {} }", errorText);
    expectParseError("class Foo { #foo() {} #foo }", errorText);
    expectParseError("class Foo { get #foo() {} #foo }", errorText);
    expectParseError("class Foo { set #foo(x) {} #foo }", errorText);
    expectParseError("class Foo { get #foo() {} get #foo() {} }", errorText);
    expectParseError("class Foo { set #foo(x) {} set #foo(x) {} }", errorText);
    expectParseError("class Foo { get #foo() {} set #foo(x) {} #foo }", errorText);
    expectParseError("class Foo { set #foo(x) {} get #foo() {} #foo }", errorText);

    expectPrinted_(
      "class Foo { get #foo() {} set #foo(x) { this.#foo } }",
      "class Foo {\n  get #foo() {}\n  set #foo(x) {\n    this.#foo;\n  }\n}",
    );
    expectPrinted_(
      "class Foo { set #foo(x) { this.#foo } get #foo() {} }",
      "class Foo {\n  set #foo(x) {\n    this.#foo;\n  }\n  get #foo() {}\n}",
    );
    expectPrinted_("class Foo { #foo } class Bar { #foo }", "class Foo {\n  #foo;\n}\n\nclass Bar {\n  #foo;\n}");
    expectPrinted_("class Foo { foo = this.#foo; #foo }", "class Foo {\n  foo = this.#foo;\n  #foo;\n}");
    expectPrinted_("class Foo { foo = this?.#foo; #foo }", "class Foo {\n  foo = this?.#foo;\n  #foo;\n}");
    expectParseError(
      "class Foo { #foo } class Bar { foo = this.#foo }",
      'Private name "#foo" must be declared in an enclosing class',
    );
    expectParseError(
      "class Foo { #foo } class Bar { foo = this?.#foo }",
      'Private name "#foo" must be declared in an enclosing class',
    );
    expectParseError(
      "class Foo { #foo } class Bar { foo = #foo in this }",
      'Private name "#foo" must be declared in an enclosing class',
    );

    expectPrinted_(
      `class Foo {
  #if
  #im() { return this.#im(this.#if) }
  static #sf
  static #sm() { return this.#sm(this.#sf) }
  foo() {
    return class {
      #inner() {
        return [this.#im, this?.#inner, this?.x.#if]
      }
    }
  }
}
`,
      `class Foo {
  #if;
  #im() {
    return this.#im(this.#if);
  }
  static #sf;
  static #sm() {
    return this.#sm(this.#sf);
  }
  foo() {
    return class {
      #inner() {
        return [this.#im, this?.#inner, this?.x.#if];
      }
    };
  }
}`,
    );
  });

  it("type only exports", () => {
    let { expectPrinted_, expectParseError } = ts;
    expectPrinted_("export type {foo, bar as baz} from 'bar'", "");
    expectPrinted_("export type {foo, bar as baz}", "");
    expectPrinted_("export type {foo} from 'bar'; x", "x");
    expectPrinted_("export type {foo} from 'bar'\nx", "x");
    expectPrinted_("export type {default} from 'bar'", "");
    expectPrinted_("export { type } from 'mod'; type", 'export { type } from "mod";\ntype');
    expectPrinted_("export { type, as } from 'mod'", 'export { type, as } from "mod"');
    expectPrinted_("export { x, type foo } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, type as } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, type foo as bar } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, type foo as as } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { type as as } from 'mod'; as", 'export { type as as } from "mod";\nas');
    expectPrinted_("export { type as foo } from 'mod'; foo", 'export { type as foo } from "mod";\nfoo');
    expectPrinted_("export { type as type } from 'mod'; type", 'export { type } from "mod";\ntype');
    expectPrinted_("export { x, type as as foo } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, type as as as } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, type type as as } from 'mod'; x", 'export { x } from "mod";\nx');
    expectPrinted_("export { x, \\u0074ype y }; let x, y", "export { x };\nlet x, y");
    expectPrinted_("export { x, \\u0074ype y } from 'mod'", 'export { x } from "mod"');
    expectPrinted_("export { x, type if } from 'mod'", 'export { x } from "mod"');
    expectPrinted_("export { x, type y as if }; let x", "export { x };\nlet x");
    expectPrinted_("export { type x };", "");
    expectPrinted_("export { type as } from 'mod'", "");
    expectPrinted_("import { type as } from 'mod'", "");
  });

  it("delete + optional chain", () => {
    expectPrinted_("delete foo.bar.baz", "delete foo.bar.baz");
    expectPrinted_("delete foo?.bar.baz", "delete foo?.bar.baz");
    expectPrinted_("delete foo?.bar?.baz", "delete foo?.bar?.baz");
  });

  it("useDefineForConst TypeScript class initialization", () => {
    var { expectPrinted_ } = ts;
    expectPrinted_(
      `
class Foo {
  constructor(public x: string = "hey") {}
  bar: number;
}
`.trim(),
      `
class Foo {
  x;
  constructor(x = "hey") {
    this.x = x;
  }
  bar;
}
`.trim(),
    );
  });

  it("every label in a row before a loop names the loop", () => {
    expectPrinted_("a: b: while (true) { continue a; }", "a:\n  b:\n    while (true) {\n      continue a;\n    }");
    expectPrinted_("a: b: for (x of y) { continue a; }", "a:\n  b:\n    for (x of y) {\n      continue a;\n    }");
    expectPrinted_(
      "a: b: c: for (x in y) { continue b; }",
      "a:\n  b:\n    c:\n      for (x in y) {\n        continue b;\n      }",
    );
    expectParseError("a: b: { while (true) continue a; }", 'Cannot "continue" to label a');
    expectParseError("a: if (x) b: while (true) continue a;", 'Cannot "continue" to label a');
  });

  it("class static blocks", () => {
    expectPrinted_("class Foo { static {} }", "class Foo {\n  static {}\n}");
    expectPrinted_("class Foo { static {} x = 1 }", "class Foo {\n  static {}\n  x = 1;\n}");
    expectPrinted_("class Foo { static { this.foo() } }", "class Foo {\n  static {\n    this.foo();\n  }\n}");

    expectParseError("class Foo { static { yield } }", '"yield" is a reserved word and cannot be used in strict mode');
    expectParseError("class Foo { static { await } }", 'The keyword "await" cannot be used here');
    expectParseError("class Foo { static { return } }", "A return statement cannot be used here");
    expectParseError("class Foo { static { break } }", 'Cannot use "break" here');
    expectParseError("class Foo { static { continue } }", 'Cannot use "continue" here');
    expectParseError("x: { class Foo { static { break x } } }", 'There is no containing label named "x"');
    expectParseError("x: { class Foo { static { continue x } } }", 'There is no containing label named "x"');

    expect(parsed("class Foo { get #x() { this.#x = 1 } }")).toContain("this.#x = 1");
    expect(parsed("class Foo { get #x() { this.#x += 1 } }")).toContain("this.#x += 1");
    expect(parsed("class Foo { set #x(x) { this.#x } }")).toContain("this.#x");
    expect(parsed("class Foo { set #x(x) { this.#x += 1 } }")).toContain("this.#x += 1");

    // Writing to a method
    expect(parsed("class Foo { #x() { this.#x = 1 } }")).toContain("this.#x = 1");
    expect(parsed("class Foo { #x() { this.#x += 1 } }")).toContain("this.#x += 1");
  });

  it("class bodies keep `this` and the class name as written", () => {
    expectPrinted_(
      "class Foo { static x = this; static { this.y = Foo } z = () => this }",
      "class Foo {\n  static x = this;\n  static {\n    this.y = Foo;\n  }\n  z = () => this;\n}",
    );
    expectPrinted_("(class { static x = this })", "(class {\n  static x = this;\n})");
    expectPrinted_(
      "let Foo = class Bar { static self = Bar; m() { return Bar } }",
      "let Foo = class Bar {\n  static self = Bar;\n  m() {\n    return Bar;\n  }\n}",
    );
  });

  it("declarations named eval or arguments, and reserved words, in strict mode", () => {
    expectParseError(
      '"use strict"; var arguments = 1',
      'Declarations with the name "arguments" cannot be used in strict mode',
    );
    expectParseError(
      '"use strict"; function eval() {}',
      'Declarations with the name "eval" cannot be used in strict mode',
    );
    expectParseError('"use strict"; var package = 1', '"package" is a reserved word and cannot be used in strict mode');
    expectParseError(
      '"use strict"; let implements = 1',
      '"implements" is a reserved word and cannot be used in strict mode',
    );

    // Strict mode implied by `export`, by a class body, and by top-level await.
    expectParseError("export {}; let eval = 1", 'Declarations with the name "eval" cannot be used in strict mode');
    expectParseError(
      "class A { m(arguments) {} }",
      'Declarations with the name "arguments" cannot be used in strict mode',
    );
    expectParseError(
      "await 1; var arguments = 1",
      'Declarations with the name "arguments" cannot be used in strict mode',
    );

    // Sloppy mode allows all of them when the transpiler is not bundling.
    expectPrinted_(
      "var arguments = 1; var package = 2; function eval() {}",
      "var arguments = 1;\nvar package = 2;\nfunction eval() {}",
    );
  });

  describe("simplification", () => {
    const transpiler = new Bun.Transpiler({
      loader: "tsx",
      define: {
        "process.env.NODE_ENV": JSON.stringify("development"),
        user_undefined: "undefined",
      },
      macro: {
        react: {
          bacon: `${import.meta.dir}/macro-check.js`,
        },
      },
      platform: "browser",
      minify: { syntax: true },
    });

    const parsed = (code, trim = true, autoExport = false, transpiler_ = transpiler) => {
      if (autoExport) {
        code = "export default (" + code + ")";
      }

      var out = transpiler_.transformSync(code, "js");
      if (autoExport && out.startsWith("export default ")) {
        out = out.substring("export default ".length);
      }

      if (trim) {
        out = out.trim();

        if (out.endsWith(";")) {
          out = out.substring(0, out.length - 1);
        }

        return out.trim();
      }

      return out;
    };

    const expectPrinted = (code, out) => {
      expect(parsed(code, true, true)).toBe(out);
    };

    const expectPrinted_ = (code, out) => {
      expect(parsed(code, !out.endsWith(";\n"), false)).toBe(out);
    };

    const expectPrintedNoTrim = (code, out) => {
      expect(parsed(code, false, false)).toBe(out);
    };

    const expectBunPrinted_ = (code, out) => {
      expect(parsed(code, !out.endsWith(";\n"), false, bunTranspiler)).toBe(out);
    };

    it("unary operator", () => {
      expectPrinted("a = !(b, c)", "a = (b, !c)");
    });

    it.todo("const inlining", () => {
      var transpiler = new Bun.Transpiler({
        inline: true,
        platform: "bun",
        allowBunRuntime: false,
        minify: { syntax: true },
      });

      function check(input, output) {
        expect(
          transpiler
            .transformSync("export function hello() {\n" + input + "\n}")
            .trim()
            .replaceAll(/^  /gm, ""),
        ).toBe("export function hello() {\n" + output + "\n}".replaceAll(/^  /gm, ""));
      }
      hideFromStackTrace(check);

      check("const x = 1; return x", "return 1;");
      check("const x = 1; return x + 1", "return 2;");
      check("const x = 1; return x + x", "return 2;");
      check("const x = 1; return x + x + 1", "return 3;");
      check("const x = 1; return x + x + x", "return 3;");
      check(`const foo = "foo"; const bar = "bar"; return foo + bar`, `return "foobar";`);

      check(
        `
const a = "a";
const c = "b" + a;
const b = c + a;
const d = b + a;
console.log(a, b, c, d);
        `,
        `
const c = "ba", b = c + "a", d = b + "a";
console.log("a", b, c, d);
        `.trim(),
      );

      // check that it doesn't inline after "var"
      check(
        `
      const x = 1;
      const y = 2;
      var hey = "yo";
      const z = 3;
      console.log(x + y + z);
      `,
        `
var hey = "yo";
const z = 3;
console.log(3 + z);
        `.trim(),
      );

      // check that nested scopes can inline from parent scopes
      check(
        `
      const x = 1;
      const y = 2;
      var hey = "yo";
      const z = 3;
      function hey() {
        const boom = 3;
        return x + y + boom + hey;
      }
      hey();
      `,
        `
var hey = "yo";
const z = 3;
function hey() {
  return 6 + hey;
}
hey();
        `.trim(),
      );

      // check that we don't inline objects or arrays that aren't from macros
      check(
        `
        const foo = { bar: true };
        const array = [1];
        console.log(foo, array);
        `,
        `
const foo = { bar: !0 }, array = [1];
console.log(foo, array);
          `.trim(),
      );
    });

    it("leaves constructors that a with statement can shadow", () => {
      const transpiler = new Bun.Transpiler({ loader: "js", minify: { syntax: true } });
      const code = transpiler.transformSync(
        "with (scope) result = [new Array(1, 2), new Object(), new Error(), (new Set(), 0)];",
      );
      const made = [];
      const fake = name => class { constructor() { made.push(name); } }; // prettier-ignore
      new Function("scope", "result", code)({ Array: fake("A"), Object: fake("O"), Error: fake("E"), Set: fake("S") });
      expect(made).toEqual(["A", "O", "E", "S"]);
    });

    it("constant folding scopes", () => {
      var transpiler = new Bun.Transpiler({
        inline: true,
        platform: "bun",
        allowBunRuntime: false,
        minify: { syntax: true },
      });

      // Check that pushing/popping scopes doesn't cause a crash
      // We panic at runtime if the scopes are unbalanced, so this test just checks we don't have any crashes
      function check(input) {
        transpiler.transformSync(input);
      }

      check("var x; 1 ? 0 : ()=>{}; (()=>{})()");
      check("var x; 0 ? ()=>{} : 1; (()=>{})()");
      check("var x; 0 && (()=>{}); (()=>{})()");
      check("var x; 1 || (()=>{}); (()=>{})()");
      check("if (1) 0; else ()=>{}; (()=>{})()");
      check("if (0) ()=>{}; else 1; (()=>{})()");
      check(`
      var func = () => {};
      var x;
      1 ? 0 : func;
      (() => {})();
      switch (1) {
        case 0: {
          class Foo {
            static {
              function hey() {
                return class {
                  static {
                    var foo = class {
                      hey(arg) {
                        return 1;
                      }
                    };
                    new foo();
                  }
                };
              }
            }
          }
          new Foo();
        }
      }      
      `);
    });

    it("puts no call in tail position that the source has elsewhere", () => {
      var transpiler = new Bun.Transpiler({
        inline: true,
        platform: "bun",
        allowBunRuntime: false,
        minify: { syntax: true },
      });
      function check(input, output) {
        expect(
          transpiler
            .transformSync("export function hello() {\n" + input + "\n}")
            .trim()
            .replaceAll(/^  /gm, ""),
        ).toBe("export function hello() {\n" + output + "\n}".replaceAll(/^  /gm, ""));
      }

      check("let x = fn(); return x", "let x = fn();\nreturn x;");
      check("const x = a.b(); return x", "const x = a.b();\nreturn x;");
      check("let x = a?.b(); return x", "let x = a?.b();\nreturn x;");
      check("let x = fn`y`; return x", "let x = fn`y`;\nreturn x;");
      check("let x = arg0 ? fn() : 1; return x", "let x = arg0 ? fn() : 1;\nreturn x;");
      check("let x = arg0 || fn(); return x", "let x = arg0 || fn();\nreturn x;");
      check("let x = (arg0, fn()); return x", "let x = (arg0, fn());\nreturn x;");
      check("let x = fn(); return 1, x", "let x = fn();\nreturn x;");
      check("let x = new Error(); return x", "let x = Error();\nreturn x;");
      check('let x = require("a"); return x', 'let x = require("a");\nreturn x;');
      check('let x = require.resolve("a"); return x', 'let x = require.resolve("a");\nreturn x;');

      check("return new Error()", "return new Error;");
      check("return new Error(arg0)", "return new Error(arg0);");
      check(
        "return arg0 ? new TypeError(1) : new RangeError(2)",
        "return arg0 ? new TypeError(1) : new RangeError(2);",
      );
      check("return arg0 || new Error()", "return arg0 || new Error;");
      check("return arg0 && new Error()", "return arg0 && new Error;");
      check("return arg0 ?? new Error()", "return arg0 ?? new Error;");
      check("return arg0, new Error()", "return arg0, new Error;");
      check("return new AggregateError(arg0)", "return new AggregateError(arg0);");
      check("return new Function(arg0)", "return new Function(arg0);");
      check("return new Object(arg0)", "return new Object(arg0);");
      check("return new Array(arg0)", "return new Array(arg0);");
      check("return () => new Error()", "return () => new Error;");

      // No call comes of these.
      check("return new Object()", "return {};");
      check("return new Array()", "return [];");
      check("let x = new Foo(); return x", "return new Foo;");
      check("let x = arg0; return x", "return arg0;");

      // The function goes on after these calls.
      check("throw new Error()", "throw Error();");
      check("return [new Error()]", "return [Error()];");
      check("return fn(new Error())", "return fn(Error());");
      check("return new Error().stack", "return Error().stack;");
      check("return new Error() || arg0", "return Error() || arg0;");
      check("return new Error(), arg0", "return Error(), arg0;");
      check("let x = new Error(); throw x", "throw Error();");
      check("let x = fn(); throw x", "throw fn();");
      check("let x = fn(); return x + 2", "return fn() + 2;");
      check("let x = fn(); return x.y", "return fn().y;");
      check('let x = require("a"); return x.y', 'return require("a").y;');
      check("let x = fn(); return x || arg0", "return fn() || arg0;");
      check("let x = fn(); return [x]", "return [fn()];");
    });

    it.each([{}, { syntax: true }, { restructure: true }])(
      "keeps the this of a call in a with statement %j",
      minify => {
        const transpiler = new Bun.Transpiler({ loader: "js", inline: true, minify });
        const run = body =>
          new Function("scope", transpiler.transformSync(`function f() { with (scope) { ${body} } }`) + "; return f()")(
            {
              m() {
                "use strict";
                return typeof this;
              },
            },
          );
        expect(run("return [m(), (m)(), m?.(), m``]")).toEqual(Array(4).fill("object"));
        expect(run("return [(0, m)(), (true ? m : 0)(), (null ?? m)(), (0, m)``]")).toEqual(Array(4).fill("undefined"));
        expect(run("const a = m; return a()")).toBe("undefined");
        expect(run("const a = m; return a``")).toBe("undefined");
      },
    );

    it("comma operator transforms", () => {
      const expectPrinted = (code, out) => {
        expect(parsed(code, true, true, transpilerMinifySyntax)).toBe(out);
      };

      // Comma operator should be optimized when not used as call target
      expectPrinted("(0, 1)", "1");
      expectPrinted("(0, foo)", "foo");
      expectPrinted("(sideEffect(), foo)", "(sideEffect(), foo)");

      // Comma operator should preserve 'this' binding semantics when used as call target
      expectPrinted("(0, obj.method)()", "(0, obj.method)()");
      expectPrinted("(0, obj[key])()", "(0, obj[key])()");
      expectPrinted("(0, obj?.method)()", "(0, obj?.method)()");
      expectPrinted("(0, obj?.[key])()", "(0, obj?.[key])()");

      // Side effects should still be preserved in call context
      expectPrinted("(sideEffect(), obj.method)()", "(sideEffect(), obj.method)()");

      // Non-method calls should still be optimized even in call context
      expectPrinted("(0, func)()", "func()");
      expectPrinted("(0, getValue())()", "getValue()()");

      // Non-call target with function call as second value should be optimized
      expectPrinted("(0, obj.method)", "obj.method");
      expectPrinted("(0, obj[key])", "obj[key]");
      expectPrinted("(0, func())", "func()");
    });

    describe.each(["()", "?.()", "``", "`${z}`"])("x%s does not gain a `this`", call => {
      it.each([
        ["(1, x)", "x"],
        ["(1, x.y)", "(0, x.y)"],
        ["(1, x[y])", "(0, x[y])"],
        ["(1, x?.y)", "(0, x?.y)"],
        ["(true && x)", "x"],
        ["(true && x.y)", "(0, x.y)"],
        ["(false || x.y)", "(0, x.y)"],
        ["(null ?? x.y)", "(0, x.y)"],
        ["(true ? x.y : 0)", "(0, x.y)"],
        ["(false ? 0 : x.y)", "(0, x.y)"],
        ["(typeof x ? x.y : 0)", "(0, x.y)"],
        ["(1 && (null ?? x.y))", "(0, x.y)"],
        ["(0, [x.y][0])", "(0, x.y)"],
        ["(x.y)", "x.y"],
      ])("%s", (callee, printed) => {
        expect(parsed(callee + call, true, true, transpilerMinifySyntax)).toBe(printed + call);
      });
    });

    it("template tags keep their parentheses", () => {
      expect(parsed("(x?.y)``", true, true, transpilerMinifySyntax)).toBe("(x?.y)``");
      expect(parsed("new (x()``)()", true, true, transpilerMinifySyntax)).toBe("new (x())``");
    });

    it("constant folding", () => {
      const expectPrinted = (code, out) => {
        expect(parsed(code, true, true, transpilerMinifySyntax)).toBe(out);
      };

      // we have an optimization for numbers 0 - 100, -0 - -100 so we must test those specifically
      // https://github.com/oven-sh/bun/issues/2810
      for (let i = 1; i < 120; i++) {
        const inner = "${" + i + " * 1}";
        expectPrinted("console.log(`" + inner + "`)", 'console.log("' + i + '")');

        const innerNeg = "${" + -i + " * 1}";
        expectPrinted("console.log(`" + innerNeg + "`)", 'console.log("' + -i + '")');
      }

      expectPrinted("1 && 2", "2");
      expectPrinted("1 || 2", "1");
      expectPrinted("0 && 1", "0");
      expectPrinted("0 || 1", "1");

      expectPrinted("null ?? 1", "1");
      expectPrinted("undefined ?? 1", "1");
      expectPrinted("0 ?? 1", "0");
      expectPrinted("false ?? 1", "!1");
      expectPrinted('"" ?? 1', '""');

      expectPrinted("typeof undefined", '"undefined"');
      expectPrinted("typeof null", '"object"');
      expectPrinted("typeof false", '"boolean"');
      expectPrinted("typeof true", '"boolean"');
      expectPrinted("typeof 123", '"number"');
      expectPrinted("typeof 123n", '"bigint"');
      expectPrinted("typeof 'abc'", '"string"');
      expectPrinted("typeof function() {}", '"function"');
      expectPrinted("typeof (() => {})", '"function"');
      // Array/object/class literals may contain side effects in their
      // elements/properties, so `typeof` is not folded for them.
      expectPrinted("typeof {}", "typeof {}");
      expectPrinted("typeof {foo: 123}", "typeof { foo: 123 }");
      expectPrinted("typeof []", "typeof []");
      expectPrinted("typeof [0]", "typeof [0]");
      expectPrinted("typeof [null]", "typeof [null]");
      expectPrinted("typeof ['boolean']", 'typeof ["boolean"]');
      expectPrinted("typeof [sideEffect()]", "typeof [sideEffect()]");
      expectPrinted("typeof {x: sideEffect()}", "typeof { x: sideEffect() }");
      expectPrinted("typeof class { static x = sideEffect(); }", "typeof class {\n  static x = sideEffect();\n}");

      expectPrinted('typeof [] === "object"', 'typeof [] === "object"');
      expectPrinted("typeof {foo: 123} === typeof {bar: 123}", "typeof { foo: 123 } === typeof { bar: 123 }");
      expectPrinted("typeof {foo: 123} !== typeof 123", 'typeof { foo: 123 } !== "number"');

      // `!` folds to a boolean only when the operand has no side effects or
      // can be proven removable. Side-effecting operands are left intact.
      expectPrinted("![]", "!1");
      expectPrinted("!{}", "!1");
      expectPrinted("![1, 2, 3]", "!1");
      expectPrinted("!{ a: 1 }", "!1");
      expectPrinted("![sideEffect()]", "![sideEffect()]");
      expectPrinted("!{ x: sideEffect() }", "!{ x: sideEffect() }");
      expectPrinted("!(class { static x = sideEffect(); })", "!class {\n  static x = sideEffect();\n}");
      expectPrinted("!void sideEffect()", "!void sideEffect()");
      expectPrinted("!!void sideEffect()", "!!void sideEffect()");
      expectPrinted("!![sideEffect()]", "!![sideEffect()]");
      expectPrinted("!(sideEffect(), true)", "(sideEffect(), !1)");
      expectPrinted("!(sideEffect() || 1)", "!(sideEffect() || 1)");
      expectPrinted("!(sideEffect() && 0)", "!(sideEffect() && 0)");
      expectPrinted("!typeof sideEffect()", "!typeof sideEffect()");

      expectPrinted("undefined === undefined", "!0");
      expectPrinted("undefined !== undefined", "!1");
      expectPrinted("undefined == undefined", "!0");
      expectPrinted("undefined != undefined", "!1");

      expectPrinted("null === null", "!0");
      expectPrinted("null !== null", "!1");
      expectPrinted("null == null", "!0");
      expectPrinted("null != null", "!1");

      expectPrinted("undefined === null", "!1");
      expectPrinted("undefined !== null", "!0");
      expectPrinted("undefined == null", "!0");
      expectPrinted("undefined != null", "!1");

      expectPrinted("true === true", "!0");
      expectPrinted("true === false", "!1");
      expectPrinted("true !== true", "!1");
      expectPrinted("true !== false", "!0");
      expectPrinted("true == true", "!0");
      expectPrinted("true == false", "!1");
      expectPrinted("true != true", "!1");
      expectPrinted("true != false", "!0");

      expectPrinted("1 === 1", "!0");
      expectPrinted("1 === 2", "!1");
      expectPrinted("1 === '1'", '1 === "1"');
      expectPrinted("1 == 1", "!0");
      expectPrinted("1 == 2", "!1");
      expectPrinted("1 == '1'", '1 == "1"');

      expectPrinted("1 !== 1", "!1");
      expectPrinted("1 !== 2", "!0");
      expectPrinted("1 !== '1'", '1 !== "1"');
      expectPrinted("1 != 1", "!1");
      expectPrinted("1 != 2", "!0");
      expectPrinted("1 != '1'", '1 != "1"');

      expectPrinted('"" == 0', "!0");
      expectPrinted("1n == 1n", "!0");
      expectPrinted("1234n == 1234n", "!0");
      expectPrinted("1n == 2n", "!1");
      expectPrinted("!0n", "!0");
      expectPrinted("!1n", "!1");
      // Radix BigInt literals keep their source text, so folds that need a
      // decimal string bail out instead of producing a wrong constant.
      expectPrinted("0x00n == 0n", "0x00n == 0n");
      expectPrinted("0x10n == 16n", "0x10n == 16n");
      expectPrinted("0x10n == 0x10n", "!0");
      expectPrinted("!0x0n", "!0x0n");
      expectPrinted("!0x1n", "!0x1n");
      expectPrinted("`${0x10n}`", "`${0x10n}`");
      expectPrinted("`${0b1_0n}`", "`${0b10n}`");
      expectPrinted("`${10n}`", '"10"');

      expectPrinted("'a' === '\\x61'", "!0");
      expectPrinted("'a' === '\\x62'", "!1");
      expectPrinted("'a' === 'abc'", "!1");
      expectPrinted("'a' !== '\\x61'", "!1");
      expectPrinted("'a' !== '\\x62'", "!0");
      expectPrinted("'a' !== 'abc'", "!0");
      expectPrinted("'a' == '\\x61'", "!0");
      expectPrinted("'a' == '\\x62'", "!1");
      expectPrinted("'a' == 'abc'", "!1");
      expectPrinted("'a' != '\\x61'", "!1");
      expectPrinted("'a' != '\\x62'", "!0");
      expectPrinted("'a' != 'abc'", "!0");

      expectPrinted("'a' + 'b'", '"ab"');
      expectPrinted("'a' + 'bc'", '"abc"');
      expectPrinted("'ab' + 'c'", '"abc"');
      expectPrinted("x + 'a' + 'b'", 'x + "ab"');
      expectPrinted("x + 'a' + 'bc'", 'x + "abc"');
      expectPrinted("x + 'ab' + 'c'", 'x + "abc"');
      // x is converted to a primitive before y is called
      expectPrinted("x + 'a' + `b${y()}`", 'x + "a" + `b${y()}`');
      expectPrinted("x + `${y()}` + `${y()}`", "x + `${y()}` + `${y()}`");
      expectPrinted("x + '' + typeof y()", 'x + "" + typeof y()');
      expectPrinted("x + z + 'a' + `b${y()}`", "x + z + `ab${y()}`");
      expectPrinted("typeof x + 'a' + `b${y()}`", "typeof x + `ab${y()}`");
      expectPrinted("x + `${y()}` + 'a' + 1", "x + `${y()}a1`");
      expectPrinted("'a' + 1", '"a1"');
      expectPrinted("x * 'a' + 'b'", 'x * "a" + "b"');

      // the flags of a regular expression are sorted
      expectPrinted("/a/gi + ''", '"/a/gi"');
      expectPrinted("/a/ig + ''", '/a/ig + ""');
      expectPrinted("'' + /a/yg", '"" + /a/yg');

      // rope string push another rope string
      expectPrinted("'a' + ('b' + 'c') + 'd'", '"abcd"');
      expectPrinted("('a' + 'b') + 'c'", '"abc"');
      expectPrinted("'a' + ('b' + 'c')", '"abc"');
      expectPrinted("'a' + ('b' + ('c' + 'd')) + 'e'", '"abcde"');
      expectPrinted("'a' + ('b' + ('c' + ('d' + 'e')))", '"abcde"');
      expectPrinted("('a' + ('b' + ('c' + 'd'))) + 'e'", '"abcde"');
      expectPrinted("('a' + ('b' + 'c')) + ('d' + 'e')", '"abcde"');
      expectPrinted("('a' + 'b') + ('c' + 'd')", '"abcd"');
      expectPrinted("'a' + ('b' + 'c') + 'd'", '"abcd"');
      expectPrinted("'a' + ('b' + ('c' + 'd'))", '"abcd"');

      function check(input, output) {
        expect(transpiler.transformSync(input)).toEqual(output);
      }

      var output = `var boop = "bcd";\nconst ropy = "a" + boop + "d", ropy2 = "b" + boop;\n`;
      check(`var boop = ('b' + 'c') + 'd'; const ropy = "a" + boop + 'd'; const ropy2 = 'b' + boop;`, output);

      output = `var boop = "fbcd", ropy = "a" + boop + "d", ropy2 = "b" + (ropy + "d");\n`;
      check(`var boop = "f" + ("b" + "c") + "d";var ropy = "a" + boop + "d";var ropy2 = "b" + (ropy + "d")`, output);

      expectPrinted("'string' + `template`", `"stringtemplate"`);

      expectPrinted("`template` + 'string'", '"templatestring"');

      // TODO: string template simplification
      // expectPrinted("'string' + `a${foo}b`", "`stringa${foo}b`");
      // expectPrinted("'string' + tag`template`", '"string" + tag`template`;');
      // expectPrinted("`a${foo}b` + 'string'", "`a${foo}bstring`");
      // expectPrinted("tag`template` + 'string'", 'tag`template` + "string"');
      // expectPrinted("`template` + `a${foo}b`", "`templatea${foo}b`");
      // expectPrinted("`a${foo}b` + `template`", "`a${foo}btemplate`");
      // expectPrinted("`a${foo}b` + `x${bar}y`", "`a${foo}bx${bar}y`");
      // expectPrinted(
      //   "`a${i}${j}bb` + `xxx${bar}yyyy`",
      //   "`a${i}${j}bbxxx${bar}yyyy`"
      // );
      // expectPrinted(
      //   "`a${foo}bb` + `xxx${i}${j}yyyy`",
      //   "`a${foo}bbxxx${i}${j}yyyy`"
      // );
      // expectPrinted(
      //   "`template` + tag`template2`",
      //   "`template` + tag`template2`"
      // );
      // expectPrinted(
      //   "tag`template` + `template2`",
      //   "tag`template` + `template2`"
      // );

      expectPrinted("123", "123");
      expectPrinted("123 .toString()", "123 .toString()");
      expectPrinted("-123", "-123");
      expectPrinted("(-123).toString()", "(-123).toString()");
      expectPrinted("-0", "-0");
      expectPrinted("(-0).toString()", "(-0).toString()");
      expectPrinted("-0 === 0", "!0");

      expectPrinted("NaN", "NaN");
      expectPrinted("NaN.toString()", "NaN.toString()");
      expectPrinted("NaN === NaN", "!1");

      expectPrinted("Infinity", "1 / 0");
      expectPrinted("Infinity.toString()", "(1 / 0).toString()");
      expectPrinted("(-Infinity).toString()", "(-1 / 0).toString()");
      expectPrinted("Infinity === Infinity", "!0");
      expectPrinted("Infinity === -Infinity", "!1");

      expectPrinted("123n === 1_2_3n", "!0");
    });
    describe("type coercions", () => {
      const dead = `
      if ("") {
        TEST_FAIL
      }

      if (false) {
        TEST_FAIL
      }

      if (0) {
        TEST_FAIL
      }

      if (void 0) {
        TEST_FAIL
      }

      if (null) {
        TEST_FAIL
      }

      var should_be_true = typeof "" === "string" || false
      var should_be_false = typeof "" !== "string" && TEST_FAIL;
      var should_be_false_2 = typeof true === "string" && TEST_FAIL;
      var should_be_false_3 = typeof false === "string" && TEST_FAIL;
      var should_be_false_4 = typeof 123n === "string" && TEST_FAIL;
      var should_be_false_5 = typeof function(){} === "string" && TEST_FAIL;
      var should_be_kept = typeof globalThis.BACON  === "string" && TEST_OK;
      var should_be_kept_1 = typeof TEST_OK  === "string";

      var should_be_kept_2 = TEST_OK ?? true;
      var should_be_kept_4 = { "TEST_OK": true } ?? TEST_FAIL;
      var should_be_false_6 = false ?? TEST_FAIL;
      var should_be_true_7 = true ?? TEST_FAIL;
    `;
      const out = transpiler.transformSync(dead);

      for (let line of out.split("\n")) {
        it(line, () => {
          if (line.includes("should_be_kept")) {
            expect(line.includes("TEST_OK")).toBe(true);
          }

          if (line.includes("should_be_false")) {
            if (!line.includes("= !1")) throw new Error(`Expected false in "${line}"`);
            expect(line.includes("= !1")).toBe(true);
          }

          if (line.includes("TEST_FAIL")) {
            throw new Error(`"${line}"\n\tshould not contain TEST_FAIL`);
          }
        });
      }
    });
  });

  it("raw template literal contents", () => {
    expectPrinted("String.raw`\r`", "String.raw`\n`");
    expectPrinted("String.raw`\r\n`", "String.raw`\n`");
    expectPrinted("String.raw`\n`", "String.raw`\n`");
    expectPrinted("String.raw`\r\r\r\r\r\n\r`", "String.raw`\n\n\n\n\n\n`");
    expectPrinted("String.raw`\n\r`", "String.raw`\n\n`");
    var code = `String.raw\`
      <head>
        <meta charset="UTF-8" />
        <title>${"meow123"}</title>
        <link rel="stylesheet" href="/css/style.css" />
      </head>
    \``;
    var result = code;
    expectPrinted(code, code);

    code = `String.raw\`
      <head>\r\n\n\r\r\r
        <meta charset="UTF-8" />\r
        <title>${"meow123"}</title>\n
    
    \r
    \r
    \n\r
        <link rel="stylesheet" href="/css/style.css" />
      </head>
    \``;
    result = `String.raw\`
      <head>\n\n\n\n
        <meta charset="UTF-8" />
        <title>${"meow123"}</title>\n
    
    
    
    \n
        <link rel="stylesheet" href="/css/style.css" />
      </head>
    \``;
    expectPrinted(code, result);
  });

  describe("scan", () => {
    it("reports all export names", () => {
      const { imports, exports } = transpiler.scan(code);

      expect(exports[0]).toBe("action");
      expect(exports[2]).toBe("loader");
      expect(exports[1]).toBe("default");
      expect(exports).toHaveLength(3);

      expect(imports.filter(({ path }) => path === "remix")).toHaveLength(1);
      expect(imports.filter(({ path }) => path === "mod")).toHaveLength(0);
      expect(imports.filter(({ path }) => path === "react")).toHaveLength(1);
      expect(imports).toHaveLength(2);
    });
  });

  describe("transform", () => {
    // Async transform doesn't work in the test runner. Skipping for now.
    // This might be caused by incorrectly using shared memory between the two files.
    it.skip("supports macros", async () => {
      const out = await transpiler.transform(`
        import {keepSecondArgument} from 'macro:${require.resolve("./macro-check.js")}';

        export default keepSecondArgument("Test failed", "Test passed");
        export function otherNamesStillWork() {}
      `);
      expect(out.includes("Test failed")).toBe(false);
      expect(out.includes("Test passed")).toBe(true);

      // ensure both the import and the macro function call are removed
      expect(out.includes("keepSecondArgument")).toBe(false);
      expect(out.includes("otherNamesStillWork")).toBe(true);
    });

    it.todo("sync supports macros", () => {
      const out = transpiler.transformSync(`
        import {keepSecondArgument} from 'macro:${import.meta.dir}/macro-check.js';

        export default keepSecondArgument("Test failed", "Test passed");
        export function otherNamesStillWork() {

        }
      `);
      expect(out.includes("Test failed")).toBe(false);
      expect(out.includes("Test passed")).toBe(true);

      expect(out.includes("keepSecondArgument")).toBe(false);
      expect(out.includes("otherNamesStillWork")).toBe(true);
    });

    it("special identifier in import statement", () => {
      const out = transpiler.transformSync(`
        import {ɵtest} from 'foo'
      `);

      expect(out).toBe('import { ɵtest } from "foo";\n');
    });

    const importLines = ["import {createElement, bacon} from 'react';", "import {bacon, createElement} from 'react';"];
    describe("sync supports macros remap", () => {
      for (let importLine of importLines) {
        it.todo(importLine, () => {
          var thisCode = `
          ${importLine}
          
          export default bacon("Test failed", "Test passed");
          export function otherNamesStillWork() {
            return createElement("div");
          }
          
        `;
          var out = transpiler.transformSync(thisCode);
          try {
            expect(out.includes("Test failed")).toBe(false);
            expect(out.includes("Test passed")).toBe(true);

            expect(out.includes("bacon")).toBe(false);
            expect(out.includes("createElement")).toBe(true);
          } catch (e) {
            console.log("Failing code:\n\n" + out + "\n");
            throw e;
          }
        });
      }
    });

    it.todo("macro remap removes import statement if its the only used one", () => {
      const out = transpiler.transformSync(`
        import {bacon} from 'react';

        export default bacon("Test failed", "Test passed");
      `);

      expect(out.includes("Test failed")).toBe(false);
      expect(out.includes("Test passed")).toBe(true);

      expect(out.includes("bacon")).toBe(false);
      expect(out.includes("import")).toBe(false);
    });

    it("removes types", () => {
      expect(code.includes("mod")).toBe(true);
      expect(code.includes("xx")).toBe(true);
      expect(code.includes("ActionFunction")).toBe(true);
      expect(code.includes("LoaderFunction")).toBe(true);
      expect(code.includes("ReactNode")).toBe(true);
      expect(code.includes("React")).toBe(true);
      expect(code.includes("Component")).toBe(true);
      const out = transpiler.transformSync(code);

      expect(out.includes("ActionFunction")).toBe(false);
      expect(out.includes("LoaderFunction")).toBe(false);
      expect(out.includes("mod")).toBe(false);
      expect(out.includes("xx")).toBe(false);
      expect(out.includes("ReactNode")).toBe(false);
      const { exports } = transpiler.scan(out);
      exports.sort();

      expect(exports[0]).toBe("action");
      expect(exports[2]).toBe("loader");
      expect(exports[1]).toBe("default");
      expect(exports).toHaveLength(3);
    });

    it("#17961 - node target", async () => {
      // Issue #17961: Transpiler encoding issue with UTF-8 characters
      const transpiler = new Bun.Transpiler({
        loader: "ts",
        target: "node",
      });

      const input = `let list = ["•", "-", "◦", "▪", "▫"];`;
      const result = await transpiler.transform(input);
      expect(result).toBe(`let list = ["•", "-", "◦", "▪", "▫"];\n`);
    });

    it("#17961 - browser target", async () => {
      const transpiler = new Bun.Transpiler({
        loader: "ts",
        target: "browser",
      });

      const input = `let list = ["•", "-", "◦", "▪", "▫"];`;
      const result = await transpiler.transform(input);
      expect(result).toBe(`let list = ["•", "-", "◦", "▪", "▫"];\n`);
    });

    it("#17961 - bun target", async () => {
      const transpiler = new Bun.Transpiler({
        loader: "ts",
        target: "bun",
      });

      const input = `let list = ["•", "-", "◦", "▪", "▫"];\n`;
      const result = await transpiler.transform(input);
      expect(result).toBe(`let list = [\"\\u2022\", \"-\", \"\\u25E6\", \"\\u25AA\", \"\\u25AB\"];\n`);
    });
  });

  describe("edge cases", () => {
    it.todo("import statement with quoted specifier", () => {
      expectPrinted_(`import { "x.y" as xy } from "bar";`, `import {"x.y" as xy} from "bar"`);
    });

    it('`str` + "``"', () => {
      expectPrintedMin_('const x = `str` + "``";', 'const x = "str``"');
      expectPrintedMin_('const x = `` + "`";', 'const x = "`"');
      expectPrintedMin_('const x = `` + "``";', 'const x = "``"');
      expectPrintedMin_('const x = "``" + ``;', 'const x = "``"');
    });
  });

  it("scan on empty file does not segfault", () => {
    new Bun.Transpiler().scan("");
  });

  it("scanImports on empty file does not segfault", () => {
    new Bun.Transpiler().scanImports("");
  });

  it("transformSync treats an undefined context as omitted", () => {
    const transpiler = new Bun.Transpiler();
    expect(transpiler.transformSync("let a: number = 1;", "ts", undefined)).toBe("let a = 1;\n");
    expect(() => transpiler.transformSync("let a: number = 1;", "ts", null)).toThrow(
      "Expected context to be a object or loader for 'transformSync'.",
    );
  });

  it("preserves exotic directives", () => {
    expect(
      new Bun.Transpiler().transformSync(`"use client";
console.log("boop");
`),
    ).toBe(
      `"use client";
console.log("boop");
`,
    );
  });
  it("preserves use strict", () => {
    expect(
      new Bun.Transpiler().transformSync(`"use strict";
  console.log("boop");
  `),
    ).toBe(
      `"use strict";
console.log("boop");
`,
    );
  });
  it("preserves the directive prologue ahead of everything else", () => {
    // Each directive is printed, a repeated one too. "use asm" is removed on purpose.
    expect(
      new Bun.Transpiler().transformSync(`"use strict";
  'use client';
  "use asm";
  "use strict";
  console.log("boop");
  `),
    ).toBe(
      `"use strict";
"use client";
"use strict";
console.log("boop");
`,
    );
  });
  it("preserves directives in function bodies", () => {
    expect(
      new Bun.Transpiler().transformSync(
        `function f(a) { "use strict"; "use other"; return a }
  const g = () => { "use strict"; return 1 };
  class A { m() { "use strict"; return 2 } }`,
      ),
    ).toBe(
      `function f(a) {
  "use strict";
  "use other";
  return a;
}
const g = () => {
  "use strict";
  return 1;
};

class A {
  m() {
    "use strict";
    return 2;
  }
}
`,
    );
    expect(
      new Bun.Transpiler({ minifyWhitespace: true, minify: { syntax: true } }).transformSync(
        `function f(a) { "use strict"; return a }`,
      ),
    ).toBe(`function f(a){"use strict";return a}`);
  });
  it("only treats a string at the start of a module or function body as a directive", () => {
    // A block is not a directive prologue, so "use strict" does not make the
    // scope strict: `var eval` and `var yield` are accepted.
    expect(
      new Bun.Transpiler().transformSync(`{ 'use strict'; var eval = 1 }
  if (1) { 'use strict'; var yield = 1 }
  try { 'use strict'; var implements = 1 } finally { 'use strict'; var interface = 1 }
  class A { static { "use strict"; } }`),
    ).not.toContain('"use strict"');
    // A template literal is never a directive
    expect(new Bun.Transpiler().transformSync("function f() { `use strict`; var package = 1 }")).not.toContain(
      "use strict",
    );
    // A Use Strict Directive has no escape sequence, and a parenthesized string
    // ends the prologue. Neither makes the function strict.
    expect(
      new Bun.Transpiler().transformSync(`function f(a = 1) { "use\\x20strict"; var package = 1 }
  function g() { '\\u0075se strict'; var package = 2 }
  function h(a = 1) { ("use strict"); var package = 3 }
  function i(a = 1) { ("first"); "use strict"; var package = 4 }
  ("use strict"); var package = 5;`),
    ).not.toContain("use strict");
    // A namespace body is lowered to a function body and keeps its prologue, as in tsc
    expect(new Bun.Transpiler({ loader: "ts" }).transformSync(`namespace N { "use strict"; export const x = 1 }`))
      .toBe(`var N;
((N) => {
  "use strict";
  N.x = 1;
})(N ||= {});
`);
    // A directive prologue applies to the parameters as well
    expect(() => new Bun.Transpiler().transformSync(`function f(arguments) { "use strict" }`)).toThrow(
      'Declarations with the name "arguments" cannot be used in strict mode',
    );
    expect(() => new Bun.Transpiler().transformSync(`function f(a = 1) { "use strict"; return a }`)).toThrow(
      'Cannot use a "use strict" directive in a function with a non-simple parameter list',
    );
  });

  it("does not turn a string that is not a directive into one", () => {
    // Without dead-code elimination an unused string statement is kept. Printed as a
    // string at the head of a function body it would be a directive.
    const source = `
      function paren() { ("use strict"); return typeof this }
      function semicolon() { ;"use strict"; return typeof this }
      function template() { \`use strict\`; return typeof this }
      function folded() { "use " + "strict"; return typeof this }
      function inBlock() { { "use strict" } return typeof this }
      function inIf() { if (1) "use strict"; return typeof this }
      function real() { "use strict"; return typeof this }
      return [paren(), semicolon(), template(), folded(), inBlock(), inIf(), real()].join(" ");
    `;
    for (const options of [
      {},
      { minify: { syntax: true } },
      { deadCodeElimination: false },
      { deadCodeElimination: false, minify: { syntax: true } },
      { deadCodeElimination: false, minifyWhitespace: true, minify: { syntax: true, whitespace: true } },
    ]) {
      const output = new Bun.Transpiler(options).transformSync(`function probe() {${source}}`);
      // Indirect eval: the code around the functions is sloppy, like a CommonJS file.
      expect({ options, result: (0, eval)(`(function () { ${output}; return probe(); })()`) }).toEqual({
        options,
        result: "object object object object object object undefined",
      });
    }
  });

  it("keeps a template literal under minify only where it is a whole statement", () => {
    const transpiler = new Bun.Transpiler({
      deadCodeElimination: false,
      minifyWhitespace: true,
      minify: { syntax: true, whitespace: true },
    });
    expect(transpiler.transformSync('`abc def`.split(" ").forEach(f);`a`+g();`a`[h()];`x` in obj;')).toBe(
      '"abc def".split(" ").forEach(f);"a"+g();"a"[h()];"x"in obj;',
    );
    expect(transpiler.transformSync("function f(){`use strict`;return this}")).toBe(
      "function f(){`use strict`;return this}",
    );
  });

  it("does not change a string node that another expression shares", () => {
    // With `inline`, each use of a replaced export shares the node of its value.
    // A kept `foo;` statement prints as a template literal. The other uses do not.
    const transpiler = new Bun.Transpiler({
      exports: { replace: { foo: "bar" } },
      inline: true,
      deadCodeElimination: false,
    });
    const source = `export const foo = 1; console.log(foo);`;
    const first = transpiler.transformSync(source);
    transpiler.transformSync(`export const foo = 1; foo; console.log(foo);`);
    expect(transpiler.transformSync(source)).toBe(first);
  });

  it("can parse 'a<b>' as typescript", () => {
    ts.expectPrinted("a<b>", "a");
    expect(new Bun.Transpiler({ loader: "ts" }).transformSync(`a<b>`)).toBe(`a;\n`);
  });

  const prepareForSnapshot = code => {
    return code.replace(/(__using|__callDispose)_([a-z0-9]+)/g, "$1");
  };
  const expectCapturePrintedSnapshot = code => {
    const result = parsed(`(async() => {${code}})()`, false, false);
    expect(result).toEndWith("})();\n");
    const of_relevance = result
      .slice(result.indexOf("() => {") + 9, result.lastIndexOf("})();") - 1)
      .trim()
      .split("\n")
      .map(x => x.trim())
      .filter(x => x.length > 0)
      .join("\n");
    expect(prepareForSnapshot(of_relevance)).toMatchSnapshot();
  };
  const expectPrintedSnapshot = code => {
    expect(prepareForSnapshot(parsed(`${code}`, false, false))).toMatchSnapshot();
  };

  it("using statements work right", () => {
    expectCapturePrintedSnapshot(`using x = a;`);
    expectCapturePrintedSnapshot(`await using x = a;`);

    expectCapturePrintedSnapshot(`for (using a of b) c(a)`);
    expectCapturePrintedSnapshot(`for await (using a of b) c(a)`);
    expectCapturePrintedSnapshot(`for (await using a of b) c(a)`);
    expectCapturePrintedSnapshot(`for await (await using a of b) c(a)`);

    expectCapturePrintedSnapshot(`for (using a of b) { c(a); a(c) }`);
    expectCapturePrintedSnapshot(`for await (using a of b) { c(a); a(c) }`);
    expectCapturePrintedSnapshot(`for (await using a of b) { c(a); a(c) }`);
    expectCapturePrintedSnapshot(`for await (await using a of b) { c(a); a(c) }`);
  });

  it("await of the identifier 'using' is not an await using declaration", () => {
    // "await using" only starts a declaration when followed by an identifier on
    // the same line. Otherwise it's an "await" expression of the identifier "using".
    expectPrinted_(
      "async function f() { await using instanceof o }",
      "async function f() {\n  await using instanceof o;\n}",
    );
    expectPrinted_("async function f() { await using }", "async function f() {\n  await using;\n}");
    expectPrinted_("async function f() { await using\n x = 1 }", "async function f() {\n  await using;\n  x = 1;\n}");
    expectPrinted_("async function f() { await using.foo() }", "async function f() {\n  await using.foo();\n}");
    expectPrinted_(
      "async function f() { for (await using instanceof o;;); }",
      "async function f() {\n  for (await using instanceof o;; )\n    ;\n}",
    );
    expectBunPrinted_("await using instanceof o", "await using instanceof o");
  });

  it("using top level", () => {
    expectPrintedSnapshot(`
      using a = b;
      export function c(e) {
        using f = g(a);
        return f.h;
      }
      await using j = c(i);
      using k = l(m);
      export { k };
      import { using } from 'n';
      using o = using;
      await using p = await using;
      export var q = r;
    `);
  });
});

describe("await can only be used inside an async function message", () => {
  var transpiler = new Bun.Transpiler({
    logLevel: "debug",
  });

  function assertError(code, hasNote = false) {
    try {
      transpiler.transformSync(code);
      expect.unreachable();
    } catch (e) {
      function handle(error) {
        expect(error.message).toBe('"await" can only be used inside an "async" function');

        if (hasNote) {
          expect(error.notes).toHaveLength(1);
          expect(error.notes[0].message).toBe('Consider adding the "async" keyword here');
          expect(error.notes[0].position.lineText).toContain("foo");
        } else {
          expect(error.notes).toHaveLength(0);
        }
      }
      if (e instanceof AggregateError) {
        handle(e.errors[0]);
      } else {
        expect.unreachable();
      }
    }
  }
  it("in object method", () => {
    assertError(
      `const x = {
      foo() {
       await bar();
     }
    }`,
      true,
    );
  });

  it("in class method", () => {
    assertError(
      `class X {
      foo() {
       await bar();
     }
    }`,
      true,
    );
  });

  it("in function statement", () => {
    assertError(
      `function foo() {
      await bar();
    }`,
      true,
    );
  });

  it("in function expression", () => {
    assertError(
      `const foo = function() {
      await bar();
    }`,
      true,
    );
  });

  it("in arrow function", () => {
    assertError(
      `const foo = () => {
      await bar();
    }`,
      false,
    );
  });

  it("in arrow function with block body", () => {
    assertError(
      `const foo = () => {
      await bar();
    }`,
      false,
    );
  });

  it("in arrow function with expression body", () => {
    assertError(`const foo = () => await bar();`, false);
  });
});

describe("malformed function definition does not crash due to invalid scope initialization", () => {
  it("fails with a parse error and exits cleanly", async () => {
    const tests = ["function:", "function a() {function:}"];
    for (const code of tests) {
      for (const loader of ["js", "ts"]) {
        const transpiler = new Bun.Transpiler({ loader });
        expect(() => transpiler.transformSync(code)).toThrow("Parse error");
      }
    }
  });
});

it("does not crash with 9 comments and typescript type skipping", () => {
  const cmd = [bunExe(), "build", "--minify-identifiers", join(import.meta.dir, "fixtures", "9-comments.ts")];
  const { stdout, stderr, exitCode } = Bun.spawnSync({
    cmd,
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(stderr.toString()).toBe("");
  expect(stdout.toString()).toContain("success!");
  expect(exitCode).toBe(0);
});

it("does not crash with --minify-syntax and revisiting dot expressions", () => {
  const { stdout, stderr, exitCode } = Bun.spawnSync({
    cmd: [bunExe(), "-p", "[(()=>{})()][''+'c']"],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(stderr.toString()).toBe("");
  expect(stdout.toString()).toBe("undefined\n");
  expect(exitCode).toBe(0);
});

// The printer aborted the process on these inputs, so they run in subprocesses.
describe.concurrent("minify.identifiers on an empty source or a data loader", () => {
  const printed = stdout => ({ stdout, stderr: "", exitCode: 0, signalCode: null });
  const minified = "var key=1;export{key};export default {key};";

  it.each([
    [`new Bun.Transpiler({ minify: { identifiers: true } }).transformSync("")`, ""],
    [`new Bun.Transpiler({ minify: true }).transformSync(" ")`, ""],
    [`new Bun.Transpiler({ minify: true }).transformSync('{"key":1}', "json")`, minified],
    [`await new Bun.Transpiler({ minify: true }).transform('{"key":1}', "json")`, minified],
  ])("%s", async (expression, output) => {
    const result = await bunRun(["-e", `console.log(JSON.stringify(${expression}))`]);
    expect(result).toEqual(printed(JSON.stringify(output)));
  });

  it("the toml, yaml and text loaders", async () => {
    const result = await bunRun([
      "-e",
      `const browser = new Bun.Transpiler({ minify: true });
      const bun = new Bun.Transpiler({ minify: true, target: "bun" });
      console.log(JSON.stringify([
        browser.transformSync("key = 1", "toml"),
        bun.transformSync("key: 1", "yaml"),
        browser.transformSync("key", "text"),
      ]));`,
    ]);
    expect(result).toEqual(printed(JSON.stringify([minified, minified, 'export default "key";'])));
  });

  it.each([
    ["--minify", "data.json", '{"key":1}\n', minified],
    ["--minify-identifiers", "empty.js", "", ""],
  ])("bun build --no-bundle %s %s", async (flag, file, contents, output) => {
    using dir = tempDir("minify-identifiers-no-char-freq", { [file]: contents });
    const result = await bunRun(["build", "--no-bundle", flag, join(String(dir), file)]);
    expect(result).toEqual(printed(output));
  });
});

// Runs in a subprocess because a failure here aborts the process.
it.concurrent('data loaders print only `export default` when the only key is "default"', async () => {
  const result = await bunRun([
    "-e",
    `const transpiler = new Bun.Transpiler({ minify: { whitespace: true } });
    const output = [];
    for (const [loader, source] of [
      ["json", '{"default": 1}'],
      ["jsonc", '{"default": 1} // comment'],
      ["json5", "{default: 1}"],
      ["toml", "default = 1"],
      ["yaml", "default: 1"],
      ["xml", "<default>1</default>"],
    ]) {
      output.push([loader, transpiler.transformSync(source, loader), await transpiler.transform(source, loader)]);
    }
    console.log(JSON.stringify(output));`,
  ]);
  const number = "export default {default:1};";
  const string = 'export default {default:"1"};';
  const expected = ["json", "jsonc", "json5", "toml", "yaml"].map(loader => [loader, number, number]);
  expected.push(["xml", string, string]);
  expect(result).toEqual({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0, signalCode: null });
});

it("runtime transpiler stack overflows", async () => {
  expect(async () => await import("./fixtures/lots-of-for-loop.js")).toThrow(`Maximum call stack size exceeded`);
});

it("Bun.Transpiler.transformSync stack overflows", async () => {
  const code = await Bun.file(join(import.meta.dir, "fixtures", "lots-of-for-loop.js")).text();
  const transpiler = new Bun.Transpiler();
  expect(() => transpiler.transformSync(code)).toThrow(`Maximum call stack size exceeded`);
}, 60_000);

it("Bun.Transpiler.transform stack overflows", async () => {
  const code = await Bun.file(join(import.meta.dir, "fixtures", "lots-of-for-loop.js")).text();
  const transpiler = new Bun.Transpiler();
  expect(async () => await transpiler.transform(code)).toThrow(`Maximum call stack size exceeded`);
}, 60_000);

it("deeply nested expressions error instead of crashing the process", () => {
  const script = `
    const repeat = (fill, count) => Buffer.alloc(fill.length * count, fill).toString();
    const shapes = [
      n => repeat("- ", n) + "1",
      n => repeat("f(", n) + "1" + repeat(")", n),
      n => repeat("[", n) + "1" + repeat("]", n),
      n => "void " + repeat("- ", n) + "1",
      n => repeat("[", n) + "() => 1" + repeat("]", n) + ";{ let x; }",
      n => repeat("[", n) + "1" + repeat("]", n) + "; someLongIdentifier + anotherIdentifier;",
      n => "void ((x" + repeat(" ?? x", n) + ") < 1)",
      n => "(a" + repeat(" && a", n) + ") == 1;",
      n => "f() ? 1 : g()" + repeat(" || g()", n) + ";",
      n => "let " + repeat("[", n) + "x" + repeat("]", n) + " = y;",
    ];
    const minifyShapes = [
      n => "function f(){let x = 1; return a" + repeat(" && a", n) + " && x}",
      n =>
        "function f(){function g(){return x}" +
        repeat("[", n) +
        "1" +
        repeat("]", n) +
        ";let x = 1;return " +
        repeat("a", 500) +
        ";}",
    ];
    const check = (transpiler, src) => {
      try {
        transpiler.transformSync(src);
      } catch (e) {
        if (!/Maximum call stack size exceeded|StackOverflow/.test(String(e?.message))) throw e;
      }
    };
    for (const shape of shapes) {
      for (const n of [4000, 20000, 100000]) {
        check(new Bun.Transpiler({ loader: "js" }), shape(n));
      }
    }
    for (const shape of minifyShapes) {
      for (const n of [4000, 20000, 100000]) {
        check(new Bun.Transpiler({ loader: "js", minify: true }), shape(n));
      }
    }
    console.log("depth-ok");
  `;
  const { stdout, exitCode, signalCode } = Bun.spawnSync({
    cmd: [bunExe(), "-e", script],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(stdout.toString()).toBe("depth-ok\n");
  expect([exitCode, signalCode ?? undefined]).toEqual([0, undefined]);
}, 60_000);

it("moves import() and require() of a conditional into each branch", () => {
  const transpiler = new Bun.Transpiler({ loader: "js", deadCodeElimination: true });
  const branches = callee => `x = ${callee}(a ? "b" : c ? (d ? "e" : f) : "g");`;
  const output = callee => `x = a ? ${callee}("b") : c ? d ? ${callee}("e") : ${callee}(f) : ${callee}("g");\n`;
  for (const callee of ["import", "require", "require.resolve"]) {
    expect(transpiler.transformSync(branches(callee))).toBe(output(callee));
  }
  expect(transpiler.scan(branches("import")).imports).toEqual([
    { kind: "dynamic-import", path: "b" },
    { kind: "dynamic-import", path: "e" },
    { kind: "dynamic-import", path: "g" },
  ]);
});

it.concurrent("doesn't crash on a deeply nested import() or require() of a long conditional chain", async () => {
  const script = `
    const transpiler = new Bun.Transpiler({ loader: "js", deadCodeElimination: true });
    const chain = "(" + Buffer.alloc(40000, "a ? 'b' : ").toString() + "'c')";
    for (const callee of ["import", "require", "require.resolve"]) {
      // The depth limit differs between builds, so go deeper until the parser throws.
      for (let depth = 250; ; depth += 250) {
        try {
          transpiler.scan("x = " + "g(".repeat(depth) + callee + chain + ")".repeat(depth));
        } catch (e) {
          if (e?.message !== "Maximum call stack size exceeded") throw e;
          break;
        }
      }
    }
    console.log("ok");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "ok\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

it.concurrent("matches a define key with many parts without crashing", async () => {
  const parts = isDebug ? 12_000 : 500_000;
  const script = `
    const key = "a" + ".b".repeat(${parts});
    // a["b"] matches the same define key as a.b.
    const indexed = "a" + '["b"].b'.repeat(${parts / 2});
    const transpiler = new Bun.Transpiler({ loader: "js", define: { [key]: "1" } });
    process.stdout.write(transpiler.transformSync("x = " + key + "; y = " + indexed));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "x = 1;\ny = 1;\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

// After a stack overflow, the visit pass skips every expression it hasn't visited yet.
it.concurrent("reports only the stack overflow when the visit pass overflows", async () => {
  const script = `
    const chain = "a" + ".b".repeat(${isDebug ? 20_000 : 300_000});
    // A skipped identifier has no symbol. This name's length is larger than the symbol table.
    const name = Buffer.alloc(2000, "L").toString();
    const legacyDecorators = { compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true } };
    const cases = [
      ["[" + chain + ", " + name + " = 1] = y;"],
      ["({ a: " + chain + ", " + name + " = 1 } = y);"],
      ["x = typeof (false ? " + chain + " : " + name + ");"],
      ["class A { a = " + chain + "; m() {} }"],
      ["class A { a = " + chain + "; @dec m(@dec x: number): void {} }", legacyDecorators],
    ];
    const messages = cases.map(([source, tsconfig]) => {
      try {
        new Bun.Transpiler({ loader: "ts", tsconfig }).transformSync(source);
        return "no error";
      } catch (e) {
        return e.message;
      }
    });
    console.log(JSON.stringify(messages));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: JSON.stringify(Array(5).fill("Maximum call stack size exceeded")) + "\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

it("deeply nested TypeScript types error instead of crashing the process", () => {
  const script = `
    const repeat = (fill, count) => Buffer.alloc(fill.length * count, fill).toString();
    const shapes = [
      // TSX generic arrow function whose "extends" constraint is a deeply nested tuple type
      { loader: "tsx", code: n => "<T extends " + repeat("[", n) + "0" + repeat("]", n) + ">(x: T) => x" },
      // same shape nested inside array literals (matches the fuzzer-found input)
      {
        loader: "tsx",
        code: n =>
          repeat("[", 1000) + "<T extends " + repeat("[", n) + "0" + repeat("]", n) + ">(x: T) => x" + repeat("]", 1000),
      },
      // deeply nested tuple type in a type alias
      { loader: "ts", code: n => "type A = " + repeat("[", n) + "0" + repeat("]", n) + ";" },
      // deeply nested destructuring pattern in a function type's arguments
      { loader: "ts", code: n => "type A = (" + repeat("[", n) + "a" + repeat("]", n) + ": any) => void;" },
    ];
    for (const { loader, code } of shapes) {
      for (const n of [4000, 20000, 100000]) {
        const transpiler = new Bun.Transpiler({
          loader,
          target: "bun",
          minifyWhitespace: true,
          deadCodeElimination: true,
        });
        try {
          transpiler.transformSync(code(n));
        } catch (e) {
          if (!/Maximum call stack size exceeded|StackOverflow/.test(String(e?.message))) throw e;
        }
      }
    }
    console.log("type-depth-ok");
  `;
  const { stdout, exitCode, signalCode } = Bun.spawnSync({
    cmd: [bunExe(), "-e", script],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(stdout.toString()).toBe("type-depth-ok\n");
  expect([exitCode, signalCode ?? undefined]).toEqual([0, undefined]);
}, 60_000);

it("deeply nested statement blocks error instead of crashing the process", () => {
  const script = `
    const repeat = (fill, count) => Buffer.alloc(fill.length * count, fill).toString();
    const shapes = [
      n => repeat("{", n) + 'class Test1 { static "prop1" = 0; }' + repeat("}", n),
      n => repeat("{", n) + "let x = 1;" + repeat("}", n),
      n => repeat("if (x) {", n) + "y();" + repeat("}", n),
      n => "if (x) { y(); }" + repeat(" else if (x) { y(); }", n),
    ];
    const check = (transpiler, src) => {
      try {
        transpiler.transformSync(src);
      } catch (e) {
        if (!/Maximum call stack size exceeded|StackOverflow/.test(String(e?.message))) throw e;
      }
    };
    for (const shape of shapes) {
      for (const n of [600, 800, 990]) {
        check(
          new Bun.Transpiler({ loader: "tsx", target: "bun", minifyWhitespace: true, deadCodeElimination: true }),
          shape(n),
        );
        check(new Bun.Transpiler({ loader: "js" }), shape(n));
      }
    }
    console.log("depth-ok");
  `;
  const { stdout, exitCode, signalCode } = Bun.spawnSync({
    cmd: [bunExe(), "-e", script],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(stdout.toString()).toBe("depth-ok\n");
  expect([exitCode, signalCode ?? undefined]).toEqual([0, undefined]);
});

it("running a file with deeply nested unary operators does not crash the process", () => {
  const code = Buffer.alloc(2 * 4000, "- ").toString() + "1";
  const { exitCode, signalCode } = Bun.spawnSync({
    cmd: [bunExe(), "-e", code],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(signalCode ?? undefined).toBeUndefined();
  expect([0, 1]).toContain(exitCode);
});

it("does not duplicate the branch when simplifying an unused ternary with a comma test", () => {
  const transpiler = new Bun.Transpiler({ loader: "js" });
  expect(transpiler.transformSync("(f(), g()) ? 1 : h();").trim()).toBe("f(), g() || h();");
  expect(transpiler.transformSync("(f(), g()) ? h() : 1;").trim()).toBe("f(), g() && h();");
});

describe("arrow function parsing after const declaration (scope mismatch bug)", () => {
  const transpiler = new Bun.Transpiler({ loader: "tsx" });

  it("reproduces the original scope mismatch bug with JSX", () => {
    // This is the exact pattern that caused the scope mismatch panic
    const code = `
const Layout = () => {
  return (
    <html>
    </html>
  )
}

['1', 'p'].forEach(i =>
  app.get(\`/\${i === 'home' ? '' : i}\`, c => c.html(
    <Layout selected={i}>
      Hello {i}
    </Layout>
  ))
)`;

    // Without the fix, this would parse the array as indexing into the arrow function
    // causing a scope mismatch panic when visiting the AST
    const result = transpiler.transformSync(code);

    // The correct parse should have the array literal as a separate statement
    expect(result).toContain("forEach");
    // The bug would incorrectly parse as: })["1", "p"]
    expect(result).not.toContain(')["');
    expect(result).not.toContain('}["');
  });

  it("correctly parses array literal on next line after block body arrow function", () => {
    const code = `const Layout = () => {
  return 1
}
['1', 'p'].forEach(i => console.log(i))`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
    // The bug would cause the array to be parsed as indexing: Layout[...
    expect(result).not.toContain(')["');
  });

  it("correctly parses JSX arrow function followed by array literal", () => {
    const code = `const Layout = () => {
  return (
    <html>
    </html>
  )
}

['1', 'p'].forEach(i => console.log(i))`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
    expect(result).not.toContain("Layout[");
  });

  it("rejects indexing directly into block body arrow function without parens", () => {
    const code = `const Layout = () => {return 1}['x']`;

    // Should throw a parse error - either "Parse error" or the more specific message
    expect(() => transpiler.transformSync(code)).toThrow();
  });

  it("allows indexing into parenthesized arrow function", () => {
    const code = `const x = (() => {return {a: 1}})['a']`;

    const result = transpiler.transformSync(code);
    expect(result).toContain('["a"]');
  });

  it("correctly handles expression body arrow functions", () => {
    const code = `const Layout = () => 1
['1', 'p'].forEach(i => console.log(i))`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
  });

  it("correctly handles arrow function with comma operator", () => {
    const code = `const a = () => {return 1}, b = 2`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("b = 2");
  });

  it("correctly handles multiple arrow functions in const declaration", () => {
    const code = `const a = () => {return 1}, b = () => {return 2}
['1', '2'].forEach(x => console.log(x))`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
    expect(result).not.toContain("b[");
  });

  it("preserves intentional array access with explicit semicolon", () => {
    const code = `const Layout = () => {return 1};
['1', 'p'].forEach(i => console.log(i))`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
    expect(result).not.toContain("Layout[");
  });

  it("handles nested arrow functions correctly", () => {
    const code = `const outer = () => {
  const inner = () => {
    return 1
  }
  return inner
}
['test'].forEach(x => x)`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("forEach");
  });

  it("handles arrow function followed by object literal", () => {
    const code = `const fn = () => {return 1}
({a: 1, b: 2}).a`;

    const result = transpiler.transformSync(code);
    expect(result).toContain("a: 1");
    expect(result).not.toContain("fn(");
  });
});

describe.concurrent("a chain of unused import aliases takes linear time", () => {
  const length = isDebug ? 6_000 : 20_000;
  const alias = (i, step) => `import a${i} = a${i + step}.b;`;

  let seed = 1;
  const shuffled = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = (seed = (seed * 48271) % 2147483647) % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  async function timeOfBuild(line, step, flags) {
    using dir = tempDir("import-aliases", { "entry.ts": Array.from({ length }, (_, i) => line(i, step)).join("\n") });
    await using proc = Bun.spawn({ cmd: [bunExe(), "build", ...flags, "entry.ts"], env: bunEnv, cwd: String(dir) });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect({ keepsAlias: stdout.includes(".b"), exitCode }).toEqual({ keepsAlias: false, exitCode: 0 });
    // Windows counts in ticks of 15.6 ms.
    return Number(proc.resourceUsage().cpuTime.total) + 15_600;
  }

  it.each([
    ["forwards", alias, ["--minify"]],
    ["backwards", (i, step) => alias(length - i, step), ["--no-bundle", "--minify"]],
    [
      "in pairs that change direction",
      (i, step) => alias((length - 1 - i) ^ 1, step) + (i % 2 ? `var s${i};` : ""),
      ["--no-bundle", "--minify-syntax"],
    ],
    ["shuffled", (i, step) => alias(shuffled[i], step), []],
  ])("%s", async (_, line, flags) => {
    const [chain, unrelated] = await Promise.all([1, 1e6].map(step => timeOfBuild(line, step, flags)));
    expect(chain / unrelated).toBeLessThan(5);
  });
});

describe("syntax", () => {
  const print = (code, options) =>
    new Bun.Transpiler({ loader: "js", deadCodeElimination: false, ...options })
      .transformSync(code)
      .replace(/\s+/g, " ")
      .trim();
  const errors = (code, options) => {
    try {
      print(code, options);
    } catch (error) {
      return (error.errors ?? [error]).map(it => it.message);
    }
  };

  it.each(["\\0", "\\7", "\\00", "\\01", "\\08", "\\019", "\\377", "\\400", "\\1234", "\\1é"])(
    "reads the escape %s",
    escape => {
      expect(new Function(print(`return "${escape}"`))()).toBe(new Function(`return "${escape}"`)());
    },
  );

  it.each([
    ["a <!-- b\nc", "a; c;"],
    ["<!--\na\n//-->", "a;"],
    ["a\n--> b\nc", "a; c;"],
    ["a/*\n*/--> b\nc", "a; c;"],
    ["export let a\n--> b\nc", "export let a; c;"],
    ["a --> b", "a-- > b;"],
    ["var a・, b\\uFF65, \\u1C89", "var a・, b･, \u1C89;"],
    ["x = { a・: b.c･ }", 'x = { "a・": b["c･"] };'],
  ])("reads %j", (code, expected) => {
    expect(print(code)).toBe(expected);
  });

  it("does not read <!-- as a comment where it is three operators", () => {
    const message = "Legacy HTML single-line comments are not allowed in ";
    expect(errors("a <!--b\n-->\nexport {}")).toEqual([message + "ECMAScript modules"]);
    expect(errors("a <!--b", { loader: "ts" })).toEqual([message + "TypeScript"]);
    expect(errors("export {}\n--> a\nb <!--c")).toEqual([message + "ECMAScript modules"]);
  });

  it.each(["\\7", "\\00", "\\08a", "\\019a"])("rejects the escape %s in strict code and in templates", escape => {
    const message = "Legacy octal escape sequences cannot be used in ";
    for (const code of [
      `'use strict'; x = '${escape}'`,
      `x = { '${escape}': 1 }; export {}`,
      `'${escape}'; 'use strict'`,
      `function f() { '${escape}'; 'use strict' }`,
      `class A { x = '${escape}' }`,
    ]) {
      expect(errors(code)).toEqual([message + "strict mode"]);
    }
    for (const code of ["`" + escape + "`", "`" + escape + "${x}`", "`${x}" + escape + "`"]) {
      expect(errors(code)).toEqual([message + "template literals"]);
      expect(errors("tag" + code)).toBeUndefined();
    }
  });

  it.each(
    [
      ["function f(a, a) {}"],
      ["x = { f: async function* (a, a) {} };"],
      ["eval++, [arguments] = 0;"],
      ["for (using of x) ;"],
      ["for (using of of) ;"],
      ["for await (using of x) ;"],
      ["for (using of = x;; ) ;"],
      ["for await (async of x) ;", "for await ((async) of x) ;"],
      ["for (async of => x;; ) ;", "for (async (of) => x;; ) ;"],
    ].map(([code, expected = code]) => [code, expected]),
  )("accepts %s", (code, expected) => {
    expect(print(code, { target: "bun" })).toBe(expected);
    expect(print(code, { target: "bun", loader: "ts" })).toBe(expected);
  });

  it.each([
    ["a ? (b as T) : c => (d): T => e", "a ? b : (c) => (d) => e;"],
    ["a ? (b!) : c => d => (e): void => f", "a ? b : (c) => (d) => (e) => f;"],
    ["a ? (<T>b) : c => (d): T => e", "a ? b : (c) => (d) => e;"],
    ["a ? (b) : c => async (): Promise<T> => d", "a ? b : (c) => async () => d;"],
    ["a ? (b) : c => async (...d): T => e", "a ? b : (c) => async (...d) => e;"],
    ["a ? (b) : c => (d?): T => e", "a ? b : (c) => (d) => e;"],
    ["a ? async() : b => b", "a ? async() : (b) => b;"],
    ["a ? b => (c): T => d : e", "a ? (b) => (c) => d : e;"],
  ])("finds the colon of the conditional in %s", (code, expected) => {
    expect(print(code, { loader: "ts" })).toBe(expected);
  });

  it.each([
    ["function f(a, a) { 'use strict' }", '"a" cannot be bound multiple times in the same parameter list'],
    ["function f(a, a) {} export {}", '"a" cannot be bound multiple times in the same parameter list'],
    ["function f(a, a = 1) {}", '"a" cannot be bound multiple times in the same parameter list'],
    ["({ f(a, a) {} })", '"a" cannot be bound multiple times in the same parameter list'],
    ["(a, a) => {}", '"a" cannot be bound multiple times in the same parameter list'],
    ["'use strict'; eval = 0", "Invalid assignment target"],
    ["function f() { arguments++ } export {}", "Invalid assignment target"],
    ["for (async of x);", 'For loop initializers cannot start with "async of"'],
    ["'use strict'; with (x) y", "With statements cannot be used in strict mode"],
    ["class A { f() { with (x) y } }", "With statements cannot be used in strict mode"],
    ["with (x) y; export {}", "With statements cannot be used in strict mode"],
    ["await delete x", "Delete of a bare identifier cannot be used in strict mode"],
    ["'use strict'; protected: 0", '"protected" is a reserved word and cannot be used in strict mode'],
    ["function eval() { 'use strict' }", 'Declarations with the name "eval" cannot be used in strict mode'],
    ["class arguments {}", 'Declarations with the name "arguments" cannot be used in strict mode'],
    ["async function f() { var { await } = x }", 'Cannot use "await" as an identifier here'],
    ["class A { static { var { ...await } = x } }", 'Cannot use "await" as an identifier here'],
    ["function* f() { function yield() {} }", 'Cannot use "yield" as an identifier here'],
    ["async (x = await y) => {}", 'Cannot use an "await" expression here'],
    ["function* f() { (x = yield y) => {} }", 'Cannot use a "yield" expression here'],
    ["([(x)]) => {}", "Unexpected parentheses in binding pattern"],
    ["({ x: (y) }) => {}", "Unexpected parentheses in binding pattern"],
    ["/(a))/", 'Unexpected ")" in regular expression'],
    ["class A { constructor() {} 'constructor'() {} }", "Classes cannot contain more than one constructor"],
    ["x: y: { x: 1 }", 'Duplicate label "x"'],
    ["new a?.b", 'Cannot use an unparenthesized optional chain inside the target of "new"'],
    ["new a.b?.(c)", 'Cannot use an unparenthesized optional chain inside the target of "new"'],
    ["switch (x) { case 0: using y = z }", 'Cannot use a "using" declaration directly inside a switch case'],
    ["for (using x in y);", 'Cannot use a "using" declaration in a for-in loop'],
    ["for (using x;;);", 'The declaration "x" must be initialized'],
    [
      "import { '\\uD800' as x } from 'y'",
      "This import alias is invalid because it contains the unpaired Unicode surrogate U+D800",
    ],
    [
      "export * as '\\uDC00' from 'y'",
      "This export alias is invalid because it contains the unpaired Unicode surrogate U+DC00",
    ],
  ])("rejects %s", (code, message) => {
    expect(errors(code, { target: "bun" })).toEqual([message]);
  });

  it.each([
    "var { async, await } = x; function f() { function yield() {} }",
    "(x = async () => await y, [z = (1)], { [(a)]: b }) => {}",
    "with (import.meta) delete x; module.exports = 1",
    "export default ['\\0', `\\0`, '\\033[1m', `\\33[1m`]",
    "/[)]\\)(a)/",
    "class A { constructor() {} static constructor() {} ['constructor']() {} }",
    "x: 1; x: (() => { x: 1 })",
    "new a()?.b; new a[b?.c]",
    "switch (x) { case 0: { using y = z } }",
    "export * as '\\uD800\\uDC00' from 'y'",
  ])("has no early error for %s", code => {
    expect(errors(code, { target: "bun" })).toBeUndefined();
  });

  it("rejects an assignment to a constant that would not throw", () => {
    expect(errors("namespace N { export const a = f(); const b = f(); a = b = 1 }", { loader: "ts" })).toEqual([
      'Cannot assign to "a" because it is a constant',
    ]);
  });

  it("rejects a definite assignment assertion on a method", () => {
    expect(errors("class A { f!() {} }", { loader: "ts" })[0]).toBe('Expected ";" but found "("');
  });
});

describe("export of a block-scoped function declaration", () => {
  const code = "{\n  function encrypt() {}\n}\nexport { encrypt }";

  function expectNotDeclaredError(loader) {
    const transpiler = new Bun.Transpiler({ loader });
    try {
      transpiler.transformSync(code);
      expect.unreachable();
    } catch (e) {
      const error = e instanceof AggregateError ? e.errors[0] : e;
      expect(error.message).toBe('"encrypt" is not declared in this file');
    }
  }

  it("is a parse error for JavaScript", () => {
    expectNotDeclaredError("js");
  });

  it("is a parse error for JSX", () => {
    expectNotDeclaredError("jsx");
  });

  it("is stripped like a type-only export for TypeScript", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const out = transpiler.transformSync(code);
    expect(out).not.toContain("export { encrypt }");
  });

  it("still allows exporting a top-level function declaration", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const out = transpiler.transformSync("function encrypt() {}\nexport { encrypt }");
    expect(out).toContain("export { encrypt }");
  });

  it("still allows exporting a var declared inside a block", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const out = transpiler.transformSync("{\n  var encrypt = 1;\n}\nexport { encrypt }");
    expect(out).toContain("export { encrypt }");
  });

  it("does not affect block-level function declarations in sloppy mode", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const out = transpiler.transformSync("{\n  function f() {}\n}\nmodule.exports = f;");
    expect(out).toContain("function f() {}");
    expect(out).toContain("module.exports = f");
  });

  it("reports the error when running a module with this pattern", async () => {
    using dir = tempDir("block-scoped-fn-export", {
      "mod.mjs": code + "\n",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "mod.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain('"encrypt" is not declared in this file');
    expect(exitCode).toBe(1);
  });
});

describe("using declarations in switch statements", () => {
  const reparse = out => new Bun.Transpiler({ loader: "js" }).transformSync(out);

  it("lowers by wrapping the entire switch in a single try/finally", () => {
    const input =
      "switch (dom()) {\n case 0:\n using d23 = { [Se]() {} };\n default:\n using d24 = { [ose]() {} };\n }";

    for (const minifyWhitespace of [false, true]) {
      const out = new Bun.Transpiler({ loader: "jsx", target: "node", minifyWhitespace }).transformSync(input);
      expect(() => reparse(out)).not.toThrow();
      expect(out).toMatch(/try\s*\{\s*switch\s*\(dom\(\)\)/);
      expect(out.match(/finally/g)).toHaveLength(1);
    }
  });

  it("lowers `await using` in switch cases the same way", () => {
    const input = `async function f(x) {
      switch (x()) {
        case 0:
          await using a = y();
        default:
          await using b = z();
      }
    }`;
    const out = new Bun.Transpiler({ loader: "js", target: "node" }).transformSync(input);
    expect(() => reparse(out)).not.toThrow();
    expect(out).toMatch(/try\s*\{\s*switch\s*\(x\(\)\)/);
    expect(out.match(/finally/g)).toHaveLength(1);
  });

  it("keeps generated temp refs unique across sibling switches in the same scope", () => {
    const input = `
      switch (a()) { case 0: using x = { [s]() {} }; }
      switch (b()) { case 1: using y = { [t]() {} }; }
    `;
    const out = new Bun.Transpiler({ loader: "js", target: "node", minifyWhitespace: true }).transformSync(input);
    expect(() => reparse(out)).not.toThrow();
    expect(out.match(/finally/g)).toHaveLength(2);
  });

  it("keeps case bindings const when combined with top-level using declarations", () => {
    const input = `
      using top = r();
      switch (a()) {
        case 0:
          using x = { [s]() {} };
        default:
          using y = { [t]() {} };
      }
    `;
    const out = new Bun.Transpiler({ loader: "js", target: "node", minifyWhitespace: true }).transformSync(input);
    expect(() => reparse(out)).not.toThrow();
    expect(out).toMatch(/const x\s*=\s*__using/);
    expect(out).toMatch(/const y\s*=\s*__using/);
    expect(out).not.toMatch(/var [xy]\b/);
  });

  it("disposes at switch exit in reverse order and keeps bindings visible across cases", async () => {
    const source = `
      const order = [];
      function resource(name) {
        return { [Symbol.dispose]() { order.push("dispose " + name); } };
      }
      function run(value) {
        switch (value) {
          case 0:
            using a = resource("a");
            order.push("case 0");
          default:
            using b = resource("b");
            order.push("default sees a: " + (a !== undefined));
        }
        order.push("after switch");
      }
      run(0);
      console.log(JSON.stringify(order));
    `;

    const lowered = new Bun.Transpiler({ loader: "js", target: "node" }).transformSync(source);
    expect(lowered).toContain("__using");

    using dir = tempDir("using-switch-lowering", { "lowered.mjs": lowered });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "lowered.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual(["case 0", "default sees a: true", "dispose b", "dispose a", "after switch"]);
    expect(exitCode).toBe(0);
  });
});

describe("printer", () => {
  const print = (code, options) =>
    new Bun.Transpiler({ loader: "js", deadCodeElimination: false, ...options })
      .transformSync(code)
      .replace(/\s+/g, " ")
      .replace(/ ?; ?$/, "")
      .trim();

  it.each([
    "new (a?.b)",
    "new (a?.[b])",
    "new (a?.())",
    "new (a?.b.c)",
    "new (a()?.b)",
    "new (a.b?.().c)",
    "new (a?.b).c",
    "new (a?.b ? c() : d)",
    "((a?.b) ? c : d?.e).f",
    "function* f() { for (a = yield (b in c);; ) ; }",
    "function* f() { for (a = (yield b in c) + 1;; ) ; }",
    "for (a = () => (b in c);; )",
    "for (a = b ? c in d : (e in f);; )",
    "for (a = (b || (c in d)) + 1;; )",
    "x = () => a in b",
    "x = a ? b : c in d",
    "(let)[0] = 1",
    "for ((let)[0];; )",
    "for ((let)[0] in a)",
    "for ((let).a of b)",
    "x = ++a ** b++ ** c() ** (-d) ** (-1) ** e",
  ])("has the parentheses of %s", code => {
    expect(print(code + ";")).toBe(code);
  });

  it("puts a negated import.meta.main in parentheses before **", () => {
    expect(print("x = (!import.meta.main) ** y", { minify: { syntax: true } })).toBe("x = (!import.meta.main) ** y");
  });

  it.each([
    ["x = a.名前 in b", "x=a.名前 in b", "x=a.\\u{540d}\\u{524d} in b"],
    ["x = é instanceof b", "x=é instanceof b", "x=\\u{e9} instanceof b"],
    ["for (𐊧 of b);", "for(𐊧 of b)", "for(\\u{102a7} of b)"],
    ["class π extends b {}", "class π extends b{}", "class \\u{3c0} extends b{}"],
    ["import π from 'b'", 'import π from"b"', 'import \\u{3c0} from"b"'],
  ])("keeps the space after the name in %s", (code, utf8, ascii) => {
    expect(print(code, { minifyWhitespace: true })).toBe(utf8);
    expect(print(code, { minifyWhitespace: true, target: "bun" })).toBe(ascii);
  });

  it.each([
    ["x = { __proto__ }", "x = { __proto__ }"],
    ["x = { __proto__: __proto__ }", "x = { __proto__: __proto__ }"],
    ["import { __proto__ } from 'a'; x = { __proto__: __proto__ }", "x = { __proto__: __proto__ }"],
    ["function f() { const __proto__ = null; return { __proto__ } }", 'return { ["__proto__"]: null }'],
    ["let { 'é\\n': a } = b", 'let { "é\\n": a } = b'],
  ])("prints the key in %s", (code, expected) => {
    expect(print(code, { inline: true, minify: { syntax: true } })).toContain(expected);
  });

  it.each([
    ['x = { a: 1, "b": b, get "c"() {} }', "x = { a: 1, b, get c() {} }"],
    ['x = class { "a" = 1; static "b"() {} }', "x = class { a = 1; static b() {} }"],
  ])("keeps the quotes in %s unless minifying", (code, minified) => {
    expect(print(code)).toBe(code);
    expect(print(code, { minify: { syntax: true } })).toBe(minified);
  });

  it.each([
    ["x = (() => 1)", "x = (() => 1)", "x = () => 1"],
    ["x = (function() {})", "x = (function() {})", "x = function() {}"],
    ["x = function() { a() }()", "x = (function() { a(); })()", "x = function() { a(); }()"],
  ])("gives V8 the hint to compile %s at once when restructuring", (code, v8, jsc) => {
    const minify = { restructure: true };
    expect(print(code, { minify, target: "browser" })).toBe(v8);
    expect(print(code, { minify, target: "node" })).toBe(v8);
    expect(print(code, { minify, target: "bun" })).toBe(jsc);
    expect(print(code, { target: "node" })).toBe(jsc);
  });

  it.each([
    ["x = [+void 0, void 0]", "x = [NaN, undefined]"],
    ["x = (NaN) => [+void 0, a % +void 0]", "x = (NaN) => [0 / 0, a % (0 / 0)]"],
    ["x = (undefined) => [void 0, (void 0).a]", "x = (undefined) => [void 0, (void 0).a]"],
    ["x = (undefined) => NaN", "x = (undefined) => NaN"],
    ["x = (NaN) => [undefined]", "x = (NaN) => [undefined]"],
    ["with (a) x = [+void 0, void 0]; x = void 0", "with (a) x = [0 / 0, void 0]; x = undefined"],
  ])("only names a constant that nothing can shadow in %s", (code, expected) => {
    expect(print(code, { deadCodeElimination: true })).toBe(expected);
  });

  it.each([
    ['x="</script></ScRiPt </scrip"', 'x="<\\/script><\\/ScRiPt </scrip"'],
    ['x="é\\t</script></SCRIPT"', 'x="é\\t<\\/script><\\/SCRIPT"'],
    ["x=`</script${a}</script`", "x=`<\\/script${a}<\\/script`"],
    ['x={"</script":1}', 'x={"<\\/script":1}'],
    ["/*! </script> */", "/*! <\\/script> */"],
    ["x=a< /script>/", "x=a< /script>/"],
    ["x=a<< /SCRIPT>/", "x=a<< /SCRIPT>/"],
  ])("does not close a script element with %s", (code, browser) => {
    expect(print(code, { minifyWhitespace: true, target: "browser" })).toBe(browser);
    expect(print(code, { minifyWhitespace: true, target: "node" })).toBe(code);
  });

  it("does not minify the top-level names that a direct eval can read", () => {
    const code = 'import imported from "a"; var variable; function outer() { eval(x); }';
    expect(print(code, { minify: { identifiers: true } })).toBe(code);
  });

  it("escapes a character that a regular expression had escaped", () => {
    expect(print("x = /\\é\\\\é/", { target: "bun" })).toBe("x = /\\u00E9\\\\\\u00E9/");
  });
});

describe("minifyWhitespace keeps the space before keyword operators", () => {
  const minifier = new Bun.Transpiler({ loader: "js", minifyWhitespace: true });

  it("between a single-character identifier and 'instanceof'", () => {
    expect(minifier.transformSync("x instanceof y")).toBe("x instanceof y;");
  });

  it("between a single-character identifier and 'in'", () => {
    expect(minifier.transformSync("x in y")).toBe("x in y;");
  });

  it("between a numeric literal and 'in'", () => {
    expect(minifier.transformSync("1 in y")).toBe("1 in y;");
  });
});

it("transform() result is unaffected by detaching the input ArrayBuffer while the task is in flight", async () => {
  // The async transform parses the input on a work-pool thread. The input bytes
  // must be copied before the thread hop so that detaching the ArrayBuffer from
  // the JS thread mid-parse cannot change or free the memory being read.
  const script = `
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const size = 1 << 20;
    const source = "export const original = 12345;";
    const bytes = new Uint8Array(size).fill(0x20);
    new TextEncoder().encodeInto(source, bytes);
    const expected = transpiler.transformSync(new TextDecoder().decode(bytes), "js");

    const promise = transpiler.transform(bytes, "js");
    // Detach the backing store while the worker thread may still be parsing it.
    bytes.buffer.transfer(0);
    // Recycle similarly-sized allocations holding different valid JS so a stale
    // read of the old backing store would produce observably different output.
    const decoys = [];
    for (let i = 0; i < 8; i++) {
      const decoy = new Uint8Array(size).fill(0x20);
      new TextEncoder().encodeInto("export const replaced" + i + " = " + i + ";", decoy);
      decoys.push(decoy);
    }
    const out = await promise;
    if (out === expected && !out.includes("replaced")) {
      console.log("OK");
    } else {
      console.log("MISMATCH " + JSON.stringify(out.slice(0, 200)));
    }
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK");
  expect(exitCode).toBe(0);
});

it("hexadecimal, octal and binary literals are rounded to the nearest double", () => {
  const transpiler = new Bun.Transpiler();
  const wrong = [];
  for (const [text, exact] of [...integersThatNeedRounding(), ["0777777777777777777777", 0o777777777777777777777n]]) {
    const printed = transpiler.transformSync(`x = ${text};`).trim();
    const value = printed === "x = 1 / 0;" ? Infinity : Number(printed.slice("x = ".length, -1));
    if (!Object.is(value, Number(exact))) wrong.push({ text, printed, nearest: Number(exact) });
  }
  expect(wrong).toEqual([]);
  expect(BigInt(0xb3c8bf81fdf2247) - 0xb3c8bf81fdf2247n).toBe(57n);
});

it("transformSync, scan and scanImports parse the original code when loader.toString() detaches it", async () => {
  const script = `
    const transpiler = new Bun.Transpiler({ loader: "js" });
    const size = 1 << 16;
    const keep = [];
    function code() {
      const bytes = new Uint8Array(size).fill(0x20);
      new TextEncoder().encodeInto('import "original"; export const original = 1;//', bytes);
      return bytes;
    }
    function loader(code) {
      return Object.assign(new String("js"), {
        toString() {
          code.buffer.transfer(0);
          for (let i = 0; i < 64; i++) keep.push(new Uint8Array(size).fill(0x20));
          return "js";
        },
      });
    }
    const results = {};
    for (const method of ["transformSync", "scan", "scanImports"]) {
      const input = code();
      results[method] = transpiler[method](input, loader(input));
    }
    console.log(JSON.stringify(results));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ results: stdout && JSON.parse(stdout), stderr }).toEqual({
    results: {
      transformSync: 'import"original";\nexport const original = 1;\n',
      scan: { exports: ["original"], imports: [{ path: "original", kind: "import-statement" }] },
      scanImports: [{ path: "original", kind: "import-statement" }],
    },
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// A numeric literal property name like `1e999` overflows to the number Infinity, which the
// printer emits as "1/0" / "1 / 0". That is not valid syntax in property-name position, so such
// keys must be printed as computed properties instead.
describe("numeric property keys that overflow to Infinity", () => {
  const minifier = new Bun.Transpiler({ loader: "ts", minifyWhitespace: true });
  const plain = new Bun.Transpiler({ loader: "ts" });

  it("are printed as computed properties when minifying whitespace", () => {
    expect(minifier.transformSync("x = { 1e999: 1 };")).toBe("x={[1/0]:1};");
    expect(minifier.transformSync("x = { 1e999() {} };")).toBe("x={[1/0](){}};");
    expect(minifier.transformSync("x = { get 1e999() {} };")).toBe("x={get[1/0](){}};");
    expect(minifier.transformSync("x = { set 1e999(v) {} };")).toBe("x={set[1/0](v){}};");
    expect(minifier.transformSync("x = class { 1e999() {} };")).toBe("x=class{[1/0](){}};");
    expect(minifier.transformSync("x = class { static 1e999() {} };")).toBe("x=class{static[1/0](){}};");
    expect(minifier.transformSync("x = class { 1e999 = 1 };")).toBe("x=class{[1/0]=1};");
    expect(minifier.transformSync("x = class { static 1e999 = 1 };")).toBe("x=class{static[1/0]=1};");
    expect(minifier.transformSync("const { 1e999: y } = x;")).toBe("const{[1/0]:y}=x;");
    expect(minifier.transformSync("({ 1e999: x.y } = z);")).toBe("({[1/0]:x.y}=z);");
  });

  it("are printed as computed properties without minification", () => {
    expect(plain.transformSync("x = { 1e999: 1 };")).toBe("x = { [1 / 0]: 1 };\n");
    expect(plain.transformSync("x = class { 1e999() {} };")).toBe("x = class {\n  [1 / 0]() {}\n};\n");
    expect(plain.transformSync("const { 1e999: y } = x;")).toBe("const { [1 / 0]: y } = x;\n");
  });

  it("handles a method name with hundreds of digits", () => {
    const digits = Buffer.alloc(325, "9").toString();
    expect(minifier.transformSync(`(class { ${digits}() {} });`)).toBe("(class{[1/0](){}});");
  });

  it("still refers to the same property at runtime", () => {
    const out = minifier.transformSync(`
      const obj = { 1e999: "object" };
      const { 1e999: destructured } = { 1e999: "destructured" };
      class C {
        1e999() { return "method"; }
        static 1e999 = "static";
      }
      var result = [obj[Infinity], destructured, new C()[Infinity](), C[Infinity]];
    `);
    expect(new Function(`${out}; return result;`)()).toEqual(["object", "destructured", "method", "static"]);
  });
});

describe("parse error flood", () => {
  it("reports duplicate-binding floods in linear time", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const transpiler = new Bun.Transpiler({
            loader: "js",
            target: "browser",
            minifyWhitespace: true,
            deadCodeElimination: true,
          });
          const check = (label, statement, repeats) => {
            const input = Buffer.alloc(statement.length * repeats, statement).toString();
            let threw;
            try {
              transpiler.transformSync(input);
            } catch (e) {
              threw = e;
            }
            if (threw?.name !== "AggregateError") throw new Error("expected AggregateError, got " + threw);
            if (!threw.errors.some(e => String(e.message).includes("has already been declared"))) {
              throw new Error("expected duplicate-declaration errors");
            }
            console.log("OK " + label);
          };
          const bindings = Buffer.alloc(420, "a,").toString();
          check("template catch flood", "try {} catch ([" + bindings + "a, \`]) {}\\n", 800);
          check("duplicate catch flood", "try {} catch ([" + bindings + "a]) {}\\n", 400);
          console.log("DONE");
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toContain("OK template catch flood");
    expect(stdout).toContain("OK duplicate catch flood");
    expect(stdout).toContain("DONE");
    expect(exitCode).toBe(0);
  }, 90_000);
});

describe("multi-line comment scanning", () => {
  // The lexer's block-comment scanner switches to a SIMD skip
  // (bun_highway::index_of_interesting_character_in_multiline_comment) when at
  // least 512 bytes of input remain, so cover sizes on both sides of that
  // threshold and around vector-width boundaries, plus every byte class the
  // skip has to stop at ('*', '\r', '\n', non-ASCII).
  const transpiler = new Bun.Transpiler({ loader: "js" });
  const xPad = Buffer.alloc(8193, "x").toString();
  const pad600 = xPad.slice(0, 600);

  const expectParseError = (code, message) => {
    try {
      transpiler.transformSync(code);
    } catch (er) {
      let err = er;
      if (er instanceof AggregateError) {
        err = er.errors[0];
      }
      expect(err.message).toBe(message);
      return;
    }
    throw new Error("Expected parse error for code\n\t" + code);
  };

  it("strips block comments of every size around the SIMD threshold", () => {
    const sizes = [];
    for (let size = 480; size <= 576; size++) sizes.push(size);
    sizes.push(1000, 4095, 4096, 4097, 8193);
    for (const size of sizes) {
      const out = transpiler.transformSync(`/*${xPad.slice(0, size)}*/ pass();`);
      expect({ size, out }).toEqual({ size, out: "pass();\n" });
    }
  });

  it("handles a lone '*' at every offset inside a large comment", () => {
    const aPad = Buffer.alloc(80, "a").toString();
    const bPad = Buffer.alloc(700, "b").toString();
    for (let offset = 0; offset < 80; offset++) {
      const body = aPad.slice(0, offset) + "*" + bPad.slice(0, 700 - offset);
      const out = transpiler.transformSync(`/*${body}*/ pass();`);
      expect({ offset, out }).toEqual({ offset, out: "pass();\n" });
    }
  });

  it("handles comments made entirely of '*'", () => {
    const stars = Buffer.alloc(600, "*").toString();
    expect(transpiler.transformSync(`/*${stars}*/ pass();`)).toBe("pass();\n");
    expect(transpiler.transformSync(`/*${stars}/ pass();`)).toBe("pass();\n");
  });

  it("treats newlines inside a large block comment as line terminators (ASI)", () => {
    for (const newline of ["\n", "\r", "\r\n", "\u2028", "\u2029"]) {
      const out = transpiler.transformSync(`function f() { return /*${pad600}${newline}${pad600}*/ 1 }`);
      expect({ newline, out }).toEqual({ newline, out: "function f() {\n  return;\n}\n" });
    }
    // control: no newline anywhere inside the comment, so no ASI
    expect(transpiler.transformSync(`function f() { return /*${pad600}${pad600}*/ 1 }`)).toBe(
      "function f() {\n  return 1;\n}\n",
    );
  });

  it("scans large comments containing non-ASCII text", () => {
    expect(transpiler.transformSync(`/*${"é".repeat(400)}*/ pass();`)).toBe("pass();\n");
    expect(transpiler.transformSync(`/*${"🦊".repeat(200)}*/ pass();`)).toBe("pass();\n");
    expect(transpiler.transformSync(`/* ${pad600} 日本語のコメント ${pad600} */ pass();`)).toBe("pass();\n");
  });

  it("does not corrupt code around a large comment", () => {
    const dashes = Buffer.alloc(700, "-").toString();
    const out = transpiler.transformSync(`const a = "before";/*${dashes}*/const b = "after"; console.log(a, b);`);
    expect(out).toBe('const a = "before";\nconst b = "after";\nconsole.log(a, b);\n');
  });

  it("handles a large comment that ends exactly at EOF", () => {
    expect(transpiler.transformSync(`pass(); /*${pad600}*/`)).toBe("pass();\n");
    expect(transpiler.transformSync(`pass(); /*${pad600}**/`)).toBe("pass();\n");
  });

  it("reports unterminated large block comments", () => {
    const message = 'Expected "*/" to terminate multi-line comment';
    expectParseError(`/*${pad600}`, message);
    expectParseError(`/*${pad600}*`, message);
    expectParseError(`/*${Buffer.alloc(600, "*").toString()}`, message);
    expectParseError(`/*${pad600}🦊`, message);
  });
});

// The printer folds `var a = obj.x, b = obj.y` into `var { x: a, y: b } = obj`.
// A pattern evaluates `obj` once, so a declarator that rebinds `obj` must end
// the group. A `var` that re-declares a parameter or an earlier `var` gets its
// own symbol, linked to the existing one. The check has to compare the linked
// symbols, or `var n = n.next, n = n.next` folds into `{ next: n, next: n } = n`
// and both members read the original `n`.
describe("same-target destructuring with a re-declared target", () => {
  const plain = new Bun.Transpiler({ loader: "js" });
  const minifier = new Bun.Transpiler({ loader: "js", minifyWhitespace: true, minify: { syntax: true } });

  it("keeps a run that rebinds a re-declared parameter", () => {
    expect(plain.transformSync("function f(n) { var n = n.next, n = n.next; return n; }")).toBe(
      "function f(n) {\n  var n = n.next, n = n.next;\n  return n;\n}\n",
    );
    expect(plain.transformSync("function f(o) { var o = o.o, o = o.o, o = o.o; return o; }")).toBe(
      "function f(o) {\n  var o = o.o, o = o.o, o = o.o;\n  return o;\n}\n",
    );
    expect(plain.transformSync("function f() { try {} catch (n) { var n = n.next, n = n.next; } }")).toBe(
      "function f() {\n  try {} catch (n) {\n    var n = n.next, n = n.next;\n  }\n}\n",
    );
  });

  it("keeps a run whose target is re-declared again later in the scope", () => {
    expect(plain.transformSync("function f(n) { var n = n.next, v = n.v; var n; return v; }")).toBe(
      "function f(n) {\n  var n = n.next, v = n.v;\n  var n;\n  return v;\n}\n",
    );
  });

  it("ends the group at a re-declared parameter that rebinds the target", () => {
    expect(plain.transformSync("function f(n) { var a = n.next, n = n.next, b = n.v; return [a, n, b]; }")).toBe(
      "function f(n) {\n  var { next: a, next: n } = n, b = n.v;\n  return [a, n, b];\n}\n",
    );
  });

  it("keeps a run that rebinds an earlier var after the statements merge", () => {
    expect(minifier.transformSync("function f() { var n = L; var n = n.next, n = n.next; return n; }")).toBe(
      "function f(){var n=L,n=n.next,n=n.next;return n}",
    );
    expect(minifier.transformSync("function f() { for (var n = L, n = n.next, n = n.next; ; ) return n; }")).toBe(
      "function f(){for(var n=L,n=n.next,n=n.next;;)return n}",
    );
  });

  it("still folds a run with distinct bindings", () => {
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; return [a, b]; }")).toBe(
      "function f(o) {\n  var { a, b } = o;\n  return [a, b];\n}\n",
    );
    expect(minifier.transformSync("function f() { var o = M; var a = o.a, b = o.b; return [a, b]; }")).toBe(
      "function f(){var o=M,{a,b}=o;return[a,b]}",
    );
  });

  it("walks a linked list with var re-declarations at runtime", async () => {
    using dir = tempDir("same-target-redecl", {
      "walk.js": /* js */ `
        const L = { v: 0, next: { v: 1, next: { v: 2, next: null } } };
        const M = { o: { o: { o: "deep" } } };
        console.log(
          JSON.stringify({
            param: (function (n) { var n = n.next, n = n.next; return n.v; })(L),
            redecl: (function () { var n = L; var n = n.next, n = n.next; return n.v; })(),
            oneStmt: (function () { var n = L, n = n.next, n = n.next; return n.v; })(),
            chain3: (function () { var o = M; var o = o.o, o = o.o, o = o.o; return o; })(),
            arrow: ((n) => { var n = n.next, n = n.next; return n.v; })(L),
            method: ({ m(n) { var n = n.next, n = n.next; return n.v; } }).m(L),
            forHead: (function () { for (var n = L, n = n.next, n = n.next; ; ) return n.v; })(),
            catchParam: (function () { try { throw L; } catch (n) { var n = n.next, n = n.next; return n.v; } })(),
            laterRedecl: (function (n) { var n = n.next, v = n.v; var n; return v; })(L),
            mixed: (function (n) { var a = n.next, n = n.next, b = n.v; return [a.v, n.v, b]; })(L),
            assign: (function () { var n = L; n = n.next, n = n.next; return n.v; })(),
          }),
        );
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "walk.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      param: 2,
      redecl: 2,
      oneStmt: 2,
      chain3: "deep",
      arrow: 2,
      method: 2,
      forHead: 2,
      catchParam: 2,
      laterRedecl: 1,
      mixed: [1, 1, 1],
      assign: 2,
    });
    expect(exitCode).toBe(0);
  });
});

// The pattern reads `obj` once where the declarators read it once each. The
// fold is only valid when both reads are pure reads of the same value: a
// symbol this file declares and never assigns, outside `with` and direct
// eval, or a known pure global like `Math`. An unbound global may be an
// accessor, and a getter on the first property may reassign a captured
// variable before the second read.
describe("same-target destructuring with an unstable target", () => {
  const plain = new Bun.Transpiler({ loader: "js" });
  const minifier = new Bun.Transpiler({ loader: "js", minifyWhitespace: true, minify: { syntax: true } });

  it("keeps the reads of an unbound global", () => {
    expect(plain.transformSync("function f() { var h = CFG.host, p = CFG.port; return [h, p]; }")).toBe(
      "function f() {\n  var h = CFG.host, p = CFG.port;\n  return [h, p];\n}\n",
    );
    expect(minifier.transformSync("function f() { var z = 0, h = CFG.host, p = CFG.port; return [z, h, p]; }")).toBe(
      "function f(){var z=0,h=CFG.host,p=CFG.port;return[z,h,p]}",
    );
  });

  it("keeps the reads of a variable that the file assigns", () => {
    expect(
      plain.transformSync("function f() { var o = M; var g = () => { o = N; }; var a = o.a, b = o.b; return [a, b]; }"),
    ).toBe(
      "function f() {\n  var o = M;\n  var g = () => {\n    o = N;\n  };\n  var a = o.a, b = o.b;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; o = N; return [a, b]; }")).toBe(
      "function f(o) {\n  var a = o.a, b = o.b;\n  o = N;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; o++; return [a, b]; }")).toBe(
      "function f(o) {\n  var a = o.a, b = o.b;\n  o++;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; [o] = N; return [a, b]; }")).toBe(
      "function f(o) {\n  var a = o.a, b = o.b;\n  [o] = N;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; for (o of N); return [a, b]; }")).toBe(
      "function f(o) {\n  var a = o.a, b = o.b;\n  for (o of N)\n    ;\n  return [a, b];\n}\n",
    );
    expect(minifier.transformSync("var o = M; var a = o.a, b = o.b; o = N; console.log(a, b);")).toBe(
      "var o=M,a=o.a,b=o.b;o=N;console.log(a,b);",
    );
  });

  it("keeps the reads when a block var hoists onto the variable", () => {
    // The block `var o` gets its own symbol, linked to the function-level
    // `o`. The assignment inside the block must count for the variable.
    expect(
      plain.transformSync(
        "function f() { var g; { var o; g = () => { o = N; }; } var o = M; var a = o.a, b = o.b; return [a, b]; }",
      ),
    ).toBe(
      "function f() {\n  var g;\n  {\n    var o;\n    g = () => {\n      o = N;\n    };\n  }\n  var o = M;\n  var a = o.a, b = o.b;\n  return [a, b];\n}\n",
    );
  });

  it("keeps the reads inside a with statement", () => {
    expect(plain.transformSync("function f(s) { with (s) { var a = o.a, b = o.b; } return [a, b]; }")).toBe(
      "function f(s) {\n  with (s) {\n    var a = o.a, b = o.b;\n  }\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(s) { var o = M; with (s) { var a = o.a, b = o.b; } return [a, b]; }")).toBe(
      "function f(s) {\n  var o = M;\n  with (s) {\n    var a = o.a, b = o.b;\n  }\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(s) { with (s) { var a = Math.cos, b = Math.sin; } return [a, b]; }")).toBe(
      "function f(s) {\n  with (s) {\n    var a = Math.cos, b = Math.sin;\n  }\n  return [a, b];\n}\n",
    );
  });

  it("keeps the reads when a direct eval can reach the variable", () => {
    expect(
      plain.transformSync("function f() { var o = M; var g = () => eval(s); var a = o.a, b = o.b; return [a, b]; }"),
    ).toBe("function f() {\n  var o = M;\n  var g = () => eval(s);\n  var a = o.a, b = o.b;\n  return [a, b];\n}\n");
    // A direct eval anywhere in the file can reach a top-level variable.
    expect(plain.transformSync("var o = M; var g = () => eval(s); var a = o.a, b = o.b; console.log(a, b);")).toBe(
      "var o = M;\nvar g = () => eval(s);\nvar a = o.a, b = o.b;\nconsole.log(a, b);\n",
    );
    expect(
      minifier.transformSync("var o = M; function g() { return eval(s); } var a = o.a, b = o.b; console.log(a, b);"),
    ).toBe("var o=M;function g(){return eval(s)}var a=o.a,b=o.b;console.log(a,b);");
    expect(plain.transformSync("var o = M; var a = o.a, b = o.b; console.log(a, b, Math.cos, Math.sin);")).toBe(
      "var o = M;\nvar { a, b } = o;\nconsole.log(a, b, Math.cos, Math.sin);\n",
    );
    expect(plain.transformSync("var o = M; var a = Math.cos, b = Math.sin; eval(s); console.log(a, b);")).toBe(
      "var o = M;\nvar { cos: a, sin: b } = Math;\neval(s);\nconsole.log(a, b);\n",
    );
  });

  it("keeps the reads of a parameter when a sloppy function uses arguments", () => {
    expect(
      plain.transformSync(
        "function f(o) { var g = () => { arguments[0] = N; }; var a = o.a, b = o.b; return [a, b]; }",
      ),
    ).toBe(
      "function f(o) {\n  var g = () => {\n    arguments[0] = N;\n  };\n  var a = o.a, b = o.b;\n  return [a, b];\n}\n",
    );
    expect(
      plain.transformSync("function f(o) { var n = arguments.length; var a = o.a, b = o.b; return [a, b, n]; }"),
    ).toBe("function f(o) {\n  var n = arguments.length;\n  var a = o.a, b = o.b;\n  return [a, b, n];\n}\n");
    // Strict mode (a class body) and non-simple parameter lists do not map
    // `arguments` onto the parameters. Nested functions have their own
    // `arguments`.
    expect(
      plain.transformSync(
        "class C { m(o) { var g = () => { arguments[0] = N; }; var a = o.a, b = o.b; return [a, b]; } }",
      ),
    ).toBe(
      "class C {\n  m(o) {\n    var g = () => {\n      arguments[0] = N;\n    };\n    var { a, b } = o;\n    return [a, b];\n  }\n}\n",
    );
    expect(
      plain.transformSync(
        "function f(o = 1) { var g = () => { arguments[0] = N; }; var a = o.a, b = o.b; return [a, b]; }",
      ),
    ).toBe(
      "function f(o = 1) {\n  var g = () => {\n    arguments[0] = N;\n  };\n  var { a, b } = o;\n  return [a, b];\n}\n",
    );
    expect(
      plain.transformSync("function f(o) { function g() { arguments[0] = N; } var a = o.a, b = o.b; return [a, b]; }"),
    ).toBe("function f(o) {\n  function g() {\n    arguments[0] = N;\n  }\n  var { a, b } = o;\n  return [a, b];\n}\n");
  });

  it("still folds a stable target", () => {
    expect(plain.transformSync("function f() { var o = M; var a = o.a, b = o.b; return [a, b]; }")).toBe(
      "function f() {\n  var o = M;\n  var { a, b } = o;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f(o) { var a = o.a, b = o.b; return [a, b]; }")).toBe(
      "function f(o) {\n  var { a, b } = o;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f() { const o = M; var a = o.a, b = o.b; return [a, b]; }")).toBe(
      "function f() {\n  const o = M;\n  var { a, b } = o;\n  return [a, b];\n}\n",
    );
    expect(plain.transformSync("function f() { var a = Math.cos, b = Math.sin; return [a, b]; }")).toBe(
      "function f() {\n  var { cos: a, sin: b } = Math;\n  return [a, b];\n}\n",
    );
    expect(minifier.transformSync("var o = M; var a = o.a, b = o.b; console.log(a, b);")).toBe(
      "var o=M,{a,b}=o;console.log(a,b);",
    );
  });

  it("reads an unstable target once per declarator at runtime", async () => {
    // A `.cjs` file runs in sloppy mode, which `with` and the mapped
    // `arguments` object need.
    using dir = tempDir("same-target-unstable", {
      "unstable.cjs": /* js */ `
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
        function withScope() {
          var has = 0;
          var scope = new Proxy({ o: { a: "a", b: "b" } }, { has(t, k) { if (k === "o") has++; return k in t; } });
          with (scope) { var a = o.a, b = o.b; }
          return [a, b, has];
        }
        var hook;
        function argumentsAlias(o) {
          hook = () => { arguments[0] = { a: "a2", b: "b2" }; };
          var a = o.a, b = o.b;
          return a + b;
        }
        function blockHoisted() {
          var swap;
          { var o; swap = () => { o = { a: "a2", b: "b2" }; }; }
          var o = { get a() { swap(); return "a1"; }, b: "b1" };
          var a = o.a, b = o.b;
          return a + b;
        }
        function directEval() {
          var o = { get a() { run(); return "a1"; }, b: "b1" };
          var run = () => eval("o = { a: 'a2', b: 'b2' }");
          var a = o.a, b = o.b;
          return a + b;
        }
        function stable() {
          var o = { get a() { return "a1"; }, b: "b1" };
          var a = o.a, b = o.b;
          return a + b;
        }
        console.log(
          JSON.stringify({
            globalHead: globalHead(),
            globalMid: globalMid(),
            getterReassigns: getterReassigns(),
            withScope: withScope(),
            argumentsAlias: argumentsAlias({ get a() { hook(); return "a1"; }, b: "b1" }),
            blockHoisted: blockHoisted(),
            directEval: directEval(),
            stable: stable(),
          }),
        );
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "unstable.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      globalHead: ["h", 1, 2],
      globalMid: [0, "h", 1, 2],
      getterReassigns: "a1b2",
      withScope: ["a", "b", 2],
      argumentsAlias: "a1b2",
      blockHoisted: "a1b2",
      directEval: "a1b2",
      stable: "a1b1",
    });
    expect(exitCode).toBe(0);
  });
});
