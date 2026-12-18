import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

describe("scope mismatch panic regression test", () => {
  test("should not panic with scope mismatch when arrow function is followed by array literal", async () => {
    // This test reproduces the exact panic that was fixed
    // The bug caused: "panic(main thread): Scope mismatch while visiting"

    using dir = tempDir("scope-mismatch", {
      "index.tsx": `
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
)`,
    });

    // With the bug, this would panic with "Scope mismatch while visiting"
    // With the fix, it should fail with a normal ReferenceError for 'app'
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.tsx"],
      env: { ...bunEnv, NODE_PATH: join(import.meta.dir, "..", "..", "node_modules") },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // The key assertion: should NOT panic with scope mismatch
    expect(stderr).not.toContain("panic");
    expect(stderr).not.toContain("Scope mismatch");

    // Should fail with a normal error instead (ReferenceError for undefined 'app')
    expect(stderr).toContain("ReferenceError");
    expect(stderr).toContain("app is not defined");
    expect(exitCode).not.toBe(0);
  });

  test("should not panic with simpler arrow function followed by array", async () => {
    using dir = tempDir("scope-mismatch-simple", {
      "test.js": `
const fn = () => {
  return 1
}
['a', 'b'].forEach(x => console.log(x))`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // Should not panic
    expect(stderr).not.toContain("panic");
    expect(stderr).not.toContain("Scope mismatch");

    // Should successfully execute
    expect(stdout).toBe("a\nb\n");
    expect(exitCode).toBe(0);
  });

  test("correctly rejects direct indexing into block body arrow function", async () => {
    using dir = tempDir("scope-mismatch-reject", {
      "test.js": `const fn = () => {return 1}['x']`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test.js"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // Should fail with a parse error, not a panic
    expect(stderr).not.toContain("panic");
    expect(stderr).not.toContain("Scope mismatch");
    expect(stderr).toContain("error"); // Parse error or similar
    expect(exitCode).not.toBe(0);
  });
});

describe("TypeScript 'declare' statements discard scopes of dropped statements", () => {
  // Each of these parses a statement after "declare" that records scopes during the
  // parse pass and is then dropped. The recorded scopes used to be left behind, so
  // visiting the following class statement hit "Scope mismatch while visiting".
  const cases: [name: string, source: string, expected: string[]][] = [
    [
      "declare const with an arrow function initializer followed by a class",
      "declare const x = () => {};\nclass Foo {}\n",
      ["class Foo"],
    ],
    [
      "declare global containing nested blocks followed by a class",
      "declare global { if (1) { let x = 1 } }\nclass Foo {}\n",
      ["class Foo"],
    ],
    [
      "export declare with an initializer inside a namespace",
      "namespace ns { export declare const x = () => {}; export function y() { return x } }\nclass Foo {}\n",
      ["function y", "class Foo"],
    ],
  ];

  test.concurrent.each(cases)("%s", async (_name, source, expected) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.stdout.write(new Bun.Transpiler({ loader: "tsx" }).transformSync(${JSON.stringify(source)}))`,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    for (const substring of expected) {
      expect(stdout).toContain(substring);
    }
    expect(exitCode).toBe(0);
  });
});

describe("reports a syntax error for a misplaced decorator", () => {
  const cases: [source: string, messages: string[]][] = [
    ["class A { @dec(() => 0) static {} }", ["Decorators are not valid here"]],
    ["class A { @dec static {} }", ["Decorators are not valid here"]],
    ["@dec(() => 0) declare global { declare const c: any }", ['Expected "class" but found "global"']],
    ["@dec(0) declare global { declare const c: any }", ['Expected "class" but found "global"']],
    ["declare module 'm' { @dec(() => 0) global { declare const c: any } }", ['Expected "class" but found "global"']],
  ];

  test.concurrent.each(cases)("%s", async (source, messages) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `try {
          new Bun.Transpiler({ loader: "ts" }).transformSync(${JSON.stringify(source)});
        } catch (e) {
          console.log(JSON.stringify((e.errors ?? [e]).map(e => e.message)));
        }`,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe(JSON.stringify(messages) + "\n");
    expect(exitCode).toBe(0);
  });
});

describe("macro tagged templates visit their interpolations", () => {
  // When a tagged template's tag resolves to a macro import, the macro dispatch
  // replaces the whole expression (dead code, macros disabled, or the macro call
  // failing) without visiting the template parts. Scopes recorded during the parse
  // pass for arrows/functions inside the interpolations were then never consumed by
  // the visit pass, panicking with "Scope mismatch while visiting" on the next scope.
  const macroFile = `export function mac(...args: any[]) { return "from-macro"; }`;

  test.concurrent("tagged template macro with arrow interpolation reports the macro error", async () => {
    using dir = tempDir("macro-template-scope", {
      "macro.ts": macroFile,
      "index.ts": `
import { mac } from './macro.ts' with { type: 'macro' };
const r = mac\`a\${() => { let q = 1; }}b\`;
function g() { { let y = 1; } }
g();`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // Must fail with the intended transpiler error, not a scope mismatch panic.
    expect(stderr).not.toContain("Scope mismatch");
    expect(stderr).toContain("template literal macro invocations are not supported");
    expect(exitCode).not.toBe(0);
  });

  test.concurrent("tagged template macro with arrow interpolation in dead code is erased", async () => {
    using dir = tempDir("macro-template-scope-dead", {
      "macro.ts": macroFile,
      "index.ts": `
import { mac } from './macro.ts' with { type: 'macro' };
false && mac\`a\${() => { let q = 1; }}b\`;
function g() { { let y = 2; console.log("ran", y); } }
g();`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).not.toContain("Scope mismatch");
    expect(stdout).toBe("ran 2\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("member-expression macro tag with function interpolation reports the macro error", async () => {
    using dir = tempDir("macro-template-scope-ns", {
      "macro.ts": macroFile,
      "index.ts": `
import * as macros from './macro.ts' with { type: 'macro' };
macros.mac\`x\${function inner() { let z = 3; }}y\`;
class C { m() { { let w = 4; } } }
new C().m();`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).not.toContain("Scope mismatch");
    expect(stderr).toContain("template literal macro invocations are not supported");
    expect(exitCode).not.toBe(0);
  });
});

describe("dropped TypeScript class members discard scopes", () => {
  // Decorators and computed keys are parsed before the parser knows whether the class
  // member they belong to will be kept. When the member is then dropped (an overload
  // signature, abstract/declare method, or index signature), they are dropped too.
  // Scopes recorded while parsing them (e.g. arrow functions) used to be left behind,
  // so visiting a later scope of a different kind hit "Scope mismatch while visiting".
  const cases: [name: string, source: string, expected: string[]][] = [
    [
      "arrow decorator on a method overload signature plus an arrow parameter decorator",
      "class C {\r@((td) => { })oo(): oo;\n h(@(() => {})ny) {}}",
      ["class C"],
    ],
    [
      "arrow decorator on a method overload signature followed by a nested block",
      "class C { @((td) => { })oo(): oo; h() { { let x; } } }",
      ["class C"],
    ],
    [
      "arrow decorator on an abstract method",
      "abstract class C { @((td) => { })abstract oo(): void; h() { { let x; } } }",
      ["class C"],
    ],
    [
      "arrow decorator on a declare method",
      "class C { @((td) => { })declare oo(): void;\n h() { { let x; } } }",
      ["class C"],
    ],
    [
      "arrow decorator on an index signature",
      "class C { @((td) => { })[key: string]: any;\n h() { { let x; } } }",
      ["class C"],
    ],
    [
      "arrow decorator on a method overload signature followed by a function after the class",
      "class C { @((td) => { })oo(): oo; }\nfunction f() { { let x; } }",
      ["class C", "function f"],
    ],
    [
      "arrow function in the computed key of a method overload signature",
      "class C { [((x) => x)('foo')](): void; h() { { let x; } } }",
      ["class C"],
    ],
  ];

  test.concurrent.each(cases)("%s", async (_name, source, expected) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.stdout.write(new Bun.Transpiler({ loader: "tsx" }).transformSync(${JSON.stringify(source)}))`,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    for (const substring of expected) {
      expect(stdout).toContain(substring);
    }
    expect(exitCode).toBe(0);
  });
});

describe("names bind in the scope that declares them", () => {
  const depth = 200;
  const cases: [name: string, source: string, expected: string][] = [
    [
      "after function overloads",
      `function f(a: string): string; function f(a: number): number; function f(a: any) { { let b = a; return b; } }
       function g(b: number) { return (a: number) => a + b; }
       out(f(1), g(2)(3));`,
      "1,5",
    ],
    [
      "after method overloads and abstract members",
      `abstract class A { abstract m(a: number): number; n(a: string): string; n(a: any) { return ((b: any) => a + b)("!"); } }
       class B extends A { m(b: number) { { const a = b * 2; return a; } } }
       out(new B().m(2), new B().n("x"));`,
      "4,x!",
    ],
    [
      "after declare statements and namespaces without values",
      `declare class C { m(a: number): void; } namespace T { export type U = number; } declare function h(a: number): void;
       namespace N { export const a = ((b: number) => b + 1)(1); }
       function f(a: number) { return N.a + a; }
       out(f(10));`,
      "12",
    ],
    [
      "after parentheses that are not arrow functions",
      `const a = 1, b = ((a: number) => a + 1)(a), c = (function (b: number) { return b + 1; }, (a: number) => a + 2);
       const d = a ? (b) : (c: any) => c, e = a ? (b: number): number => b + 3 : c;
       out(b, c(a), d, e(a));`,
      "2,3,2,4",
    ],
    [
      "between enums",
      `function f(a: number) { return a + E.B + F.D; }
       enum E { A = ((a: number) => a)(1), B = A + 1 }
       function g(A: number) { return A + 1; }
       enum F { C = ((B: number) => B)(10), D = C + 1 }
       function h(D: number) { { const C = D; return C; } }
       enum E { G = 100 }
       out(f(1), g(1), h(7), E.G, E[2], F[11]);`,
      "14,2,7,100,B,D",
    ],
    [
      "between enums in a function and in a namespace",
      `function f(a: number) { const g = (b: number) => b + E.A; enum E { A = ((a: number) => a)(5) } const h = (A: number) => A + a; enum F { B = 2 } return g(1) + h(1) + F.B; }
       namespace N { export function g(a: number) { return a + E.A; } enum E { A = 3 } export function h(A: number) { return A; } }
       out(f(1), N.g(1), N.h(9));`,
      "10,4,9",
    ],
    [
      "in deeply nested for loops",
      `let n = 0; ${"for (let a = 0; a < 1; a++) { n++;".repeat(depth)} ${"}".repeat(depth)} out(n);`,
      String(depth),
    ],
  ];

  test.concurrent.each(cases)("%s", async (_name, source, expected) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const source = ${JSON.stringify(source)};
         const run = code => new Function("out", code)((...values) => console.log(values.join()));
         const files = { "/entry.ts": 'import "./other.ts";' + source, "/other.ts": "var a, b, E, F; globalThis.keep = [a, b, E, F];" };
         for (const identifiers of [false, true]) {
           for (const treeShaking of [false, true]) {
             const options = { treeShaking, minify: { identifiers } };
             run(new Bun.Transpiler({ loader: "ts", ...options }).transformSync(source));
             const { outputs } = await Bun.build({ entrypoints: ["/entry.ts"], files, format: "iife", ...options });
             run(await outputs[0].text());
           }
         }`,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe((expected + "\n").repeat(8));
    expect(exitCode).toBe(0);
  });

  test("enums and functions of a file that is one part are named independently", async () => {
    const { outputs } = await Bun.build({
      entrypoints: ["/entry.ts"],
      files: {
        "/entry.ts": `import "./other.ts";
          function f(E2: number) { return E2 + E.A; }
          enum E { A = ((F2: number) => F2 + g(1))(1) }
          function g(F2: number) { return F2 + F.B; }
          enum F { B = ((E2: number) => E2 + E.A)(1) }`,
        "/other.ts": "var E, F; globalThis.keep = [E, F];",
      },
      treeShaking: false,
    });
    const code = await outputs[0].text();
    expect(code.slice(code.indexOf("function f"))).toMatchInlineSnapshot(`
      "function f(E22) {
        return E22 + E2.A;
      }
      var E2;
      ((E) => {
        E[E["A"] = ((F2) => F2 + g(1))(1)] = "A";
      })(E2 ||= {});
      function g(F22) {
        return F22 + F2.B;
      }
      var F2;
      ((F) => {
        F[F["B"] = ((E22) => E22 + E2.A)(1)] = "B";
      })(F2 ||= {});
      "
    `);
  });
});
