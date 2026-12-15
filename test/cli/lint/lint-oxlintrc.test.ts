// The tests of "bun lint > config > like oxlint, with an .oxlintrc.json". The other tests of "bun lint" are in
// lint.test.ts. These are in a file of their own because a test file has three minutes on CI, and on a slow Windows
// host lint.test.ts took longer with them.
import { afterAll, describe, expect, test } from "bun:test";
import { isASAN, isDebug, tempDir } from "harness";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { endChildren, spawn } from "../children";
import { command, env, lint } from "./lint-helpers";
import { configurations } from "./oracle/plugins/oxlint/compare-options";
import whatOxlintReports from "./oracle/plugins/oxlint/expected.json";
import { directoryOf, filesOf, cases as fixCases, flagSets } from "./oracle/plugins/oxlint/fixes";
import whatOxlintFixes from "./oracle/plugins/oxlint/fixes.expected.json";
import whatOxlintMarks from "./oracle/plugins/oxlint/labels.json";
import { filesOf as filesOfMessages, helpsOf, entries as messages, messagesOf } from "./oracle/plugins/oxlint/messages";
import optionsOfOxlint from "./oracle/plugins/oxlint/options.json";
import parenthesesExpected from "./oracle/plugins/oxlint/parentheses.expected.json";
import parentheses from "./oracle/plugins/oxlint/parentheses.json";
import { labelsOf, projects } from "./oracle/plugins/oxlint/projects";

afterAll(endChildren);

describe.concurrent("bun lint", () => {
  describe("config", () => {
    describe("like oxlint, with an .oxlintrc.json", () => {
      // This is what oxlint 1.87.0 does with each row. `bun lint` parses the file with TypeScript's parser, which
      // accepts them all.
      const quiet = JSON.stringify({ categories: { correctness: "off" }, rules: {} });
      test.each([
        ["a.ts", "const a: string;"],
        ["a.ts", "export const"],
        ["a.ts", "export const a = /(/;"],
        ["a.ts", "export {};\nlet = 1;"],
        ["a.ts", "export class <T> {}"],
        ["a.ts", "export {};\nfunction f() { await (1); }"],
        ["a.ts", "for (const a, b of c);"],
        ["a.ts", "using a;"],
        ["a.js", "const a"],
        ["a.js", "const { a }"],
        ["a.js", "break;"],
        ["a.js", "a: continue a;"],
        ["a.js", "export {};\nstatic = 1;"],
        ["a.js", "[a()] = b;"],
        ["a.js", "a = /a/gg;"],
      ])("code that OXC rejects is a parsing error: %s: %j", async (name, code) => {
        const { stdout, exitCode } = await lint({ ".oxlintrc.json": quiet, [name]: code + "\n" }, ["-f", "unix"]);
        expect(stdout).toMatch(/^a\.[jt]s:\d+:\d+: (?!Parsing error).* \[Error\]$/m);
        expect(exitCode).toBe(1);
      });

      // The message, and the offset and length of the first label, are what oxlint 1.87 prints.
      test("a parsing error's label has the same offset and length as oxlint's", async () => {
        const onlyInAsync = "only allowed within async functions and at the top levels of modules";
        const rows: [extension: string, code: string, message: string, offset: number, length: number][] = [
          ["cjs", 'import a from "a";', "Cannot use import statement outside a module", 0, 6],
          ["cjs", "export const a = 1;", "Cannot use export statement outside a module", 0, 6],
          ["cjs", "x = import.meta.url;", "Unexpected import.meta expression", 4, 11],
          ["cts", "x = import.meta.url;", "Unexpected import.meta expression", 4, 11],
          ["cjs", "await 1;", `\`await\` is ${onlyInAsync}`, 0, 5],
          ["cts", "await 1;", `\`await\` is ${onlyInAsync}`, 0, 5],
          ["cjs", "for await (const a of b) {}", `\`for await\` loops are ${onlyInAsync}`, 4, 5],
          ["js", "function f() { for await (const a of b) {} }", `\`for await\` loops are ${onlyInAsync}`, 19, 5],
          ["ts", "export {}; function yield() {}", "The keyword 'yield' is reserved", 20, 5],
          ["ts", "export {}; class let {}", "The keyword 'let' is reserved", 17, 3],
          ["ts", "export {}; static: for(;;){}", "The keyword 'static' is reserved", 11, 6],
          ["ts", "export {}; let x = yield;", "The keyword 'yield' is reserved", 19, 5],
          ["js", 'function f(a, a) { "use strict"; }', "Identifier `a` has already been declared", 11, 1],
          ["ts", "export function f(a: number, a: number) {}", "Identifier `a` has already been declared", 18, 1],
          ["mjs", "with (a) {}", "'with' statements are not allowed", 0, 4],
          ["js", 'function f() { "use strict"; with (a) {} }', "'with' statements are not allowed", 29, 4],
          ["ts", "const a: number;", "Missing initializer in const declaration", 6, 1],
          ["ts", "export {}; { using a; }", "Using declarations must have an initializer.", 19, 1],
          [
            "ts",
            "declare namespace N { declare const a: number; }",
            "A 'declare' modifier cannot be used in an already ambient context.",
            22,
            7,
          ],
          ["js", 'import defer a from "b";', "Default imports are not allowed in a deferred import.", 7, 5],
          ["js", 'import defer { a } from "b";', "Named imports are not allowed in a deferred import.", 7, 5],
          ["js", "using a = b;", "'using' declarations are not allowed at the top level of a script", 0, 12],
          [
            "ts",
            "export const a = 1; export = a;",
            "An export assignment cannot be used in a module with other exported elements",
            20,
            11,
          ],
        ];
        const files = Object.fromEntries(rows.map(([extension, code], i) => [`a${i}.${extension}`, code + "\n"]));
        const { raw } = await lint({ ".oxlintrc.json": quiet, ...files }, ["-f", "json"]);
        type Diagnostic = { filename: string; message: string; labels: { span: { offset: number; length: number } }[] };
        const found = (JSON.parse(raw).diagnostics as Diagnostic[]).map(({ filename, message, labels: [first] }) => [
          filename,
          message,
          first.span.offset,
          first.span.length,
        ]);
        const byName = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]));
        expect(found.sort(byName)).toEqual(
          rows.map(([extension, , ...rest], i) => [`a${i}.${extension}`, ...rest]).sort(byName),
        );
      });

      type ErrorRow = [extension: string, code: string, errors: string];
      type OxlintDiagnostic = {
        filename: string;
        message: string;
        severity: string;
        help?: string;
        labels: { label?: string; span: { offset: number; length: number } }[];
      };
      /**
       * Lints each row as its own file and returns the rows with the errors that were printed. A file's errors are
       * listed in order, each as its message (or the message's short form in `words`) plus the offset and length of
       * each label.
       */
      const withErrorsFound = async (
        rows: ErrorRow[],
        words: Record<string, string> | ((message: string) => string),
        config = quiet,
      ) => {
        const files = Object.fromEntries(rows.map(([extension, code], i) => [`a${i}.${extension}`, code + "\n"]));
        const { raw } = await lint({ ".oxlintrc.json": config, ...files }, ["-f", "json"]);
        const all = JSON.parse(raw).diagnostics as OxlintDiagnostic[];
        const diagnostics = all.filter(it => it.severity === "error");
        const short = typeof words === "function" ? words : (message: string) => words[message] ?? message;
        const print = ({ message, labels }: OxlintDiagnostic) =>
          `${short(message)} ${labels.map(({ span }) => `${span.offset}+${span.length}`).join(",")}`;
        const found = rows.map(([extension, code], i): ErrorRow => {
          const fileDiagnostics = diagnostics.filter(it => it.filename === `a${i}.${extension}`);
          return [extension, code, fileDiagnostics.map(print).join(", ")];
        });
        return { found, diagnostics };
      };

      // Each row is what oxlint 1.87 prints. "" means that it lints the file. tsc and typescript-estree reject
      // `<T>a = 1`, `a as T = 1` and `++<T>a`, because to them a type assertion isn't a left-hand-side expression.
      test("assignment targets are checked like oxc's parser checks them", async () => {
        const words: Record<string, string> = {
          "Cannot assign to this expression": "cannot",
          "Invalid rest element target in destructuring assignment": "rest",
          "A rest parameter or binding pattern may not have a trailing comma.": "comma",
          "Spread must be last element": "last",
          "Only '=' operator can be used for specifying default value.": "operator",
          "Invalid left-hand side in assignment": "pattern",
          "The left-hand side of an assignment expression must be a variable or a property access.": "instantiation",
        };
        const helps: Record<string, string> = {
          rest: "Expected an identifier or member expression, like `...rest` or `...obj.prop`.",
          comma: "Remove the trailing comma here",
          operator: "Replace this operator with `=`.",
        };
        const rows: ErrorRow[] = [
          ["js", "a = 1;", ""],
          ["ts", "a.b = 1;", ""],
          ["js", "a[0] = 1;", ""],
          ["ts", "(a) = 1;", ""],
          ["js", "((a)) = 1;", ""],
          ["ts", "(a.b) = 1;", ""],
          ["ts", "this.a = 1;", ""],
          ["js", "this = 1;", "cannot 0+4"],
          ["js", "[a] = b;", ""],
          ["ts", "[a, b] = c;", ""],
          ["js", "[a = 1] = b;", ""],
          ["ts", "[a.b] = c;", ""],
          ["js", "[(a)] = b;", ""],
          ["ts", "[(a.b)] = c;", ""],
          ["js", "[[a]] = b;", ""],
          ["ts", "[{a}] = b;", ""],
          ["js", "[...a] = b;", ""],
          ["ts", "[...a.b] = c;", ""],
          ["js", "[...[a]] = b;", ""],
          ["ts", "[...{a}] = b;", ""],
          ["js", "[...a, b] = c;", "last 1+4"],
          ["ts", "[...a,] = b;", "comma 5+1"],
          ["js", "[...a = 1] = b;", "rest 4+5, cannot 4+5"],
          ["ts", "[...a()] = b;", "rest 4+3, cannot 4+3"],
          ["js", "[...(a)] = b;", ""],
          ["ts", "[...1] = b;", "rest 4+1, cannot 4+1"],
          ["js", "[a, ...b, ] = c;", "comma 8+1"],
          ["ts", "[, a] = b;", ""],
          ["js", "[a,,] = b;", ""],
          ["ts", "[a,] = b;", ""],
          ["js", "([a]) = b;", "cannot 0+5"],
          ["ts", "(([a])) = b;", "cannot 1+5"],
          ["js", "({a}) = b;", "cannot 0+5"],
          ["ts", "(({a})) = b;", "cannot 1+5"],
          ["js", "[([a])] = b;", "cannot 1+5"],
          ["ts", "[({a})] = b;", "cannot 1+5"],
          ["js", "({ a: ([b]) } = c);", "cannot 6+5"],
          ["ts", "({ a: ({b}) } = c);", "cannot 6+5"],
          ["js", "({a} = b);", ""],
          ["ts", "({a, b} = c);", ""],
          ["js", "({a: b} = c);", ""],
          ["ts", "({a: b.c} = d);", ""],
          ["js", "({a: (b)} = c);", ""],
          ["ts", "({a = 1} = b);", ""],
          ["js", "({a: b = 1} = c);", ""],
          ["ts", "({...a} = b);", ""],
          ["js", "({...a.b} = c);", ""],
          ["ts", "({...(a)} = b);", ""],
          ["js", "({...a, b} = c);", "last 2+4"],
          ["ts", "({...a,} = b);", "comma 6+1"],
          ["js", "({...a = 1} = b);", "rest 5+5, cannot 5+5"],
          ["ts", "({...a()} = b);", "rest 5+3, cannot 5+3"],
          ["js", "({...{a}} = b);", "rest 5+3"],
          ["ts", "({...[a]} = b);", "rest 5+3"],
          ["js", "({a() {}} = b);", "cannot 3+5"],
          ["ts", "({get a() {}} = b);", "cannot 7+5"],
          ["js", "({set a(v) {}} = b);", "cannot 7+6"],
          ["ts", "({async a() {}} = b);", "cannot 9+5"],
          ["js", "({'a': b} = c);", ""],
          ["ts", "({[a]: b} = c);", ""],
          ["js", "({1: b} = c);", ""],
          ["js", "({a: 1} = b);", "cannot 5+1"],
          ["ts", "({a: b()} = c);", "cannot 5+3"],
          ["js", "({a: b += 1} = c);", "operator 5+6"],
          ["ts", "[a += 1] = b;", "operator 1+6"],
          ["js", "[a *= 1] = b;", "operator 1+6"],
          ["ts", "({a: b ??= 1} = c);", "operator 5+7"],
          ["js", "({a: b?.c} = d);", "cannot 5+4"],
          ["ts", "[a?.b] = c;", "cannot 1+4"],
          ["js", "a?.b = 1;", "cannot 0+4"],
          ["ts", "a?.b.c = 1;", "cannot 0+6"],
          ["js", "a?.[0] = 1;", "cannot 0+6"],
          ["ts", "a?.() = 1;", "cannot 0+5"],
          ["js", "(a?.b) = 1;", "cannot 1+4"],
          ["ts", "(a?.b).c = 1;", ""],
          ["js", "a?.b++;", "cannot 0+4"],
          ["ts", "++a?.b;", "cannot 2+4"],
          ["js", "a?.b += 1;", "cannot 0+4"],
          ["ts", "1 = 2;", "cannot 0+1"],
          ["js", "'a' = 1;", "cannot 0+3"],
          ["ts", "`a` = 1;", "cannot 0+3"],
          ["js", "null = 1;", "cannot 0+4"],
          ["ts", "true = 1;", "cannot 0+4"],
          ["js", "a() = 1;", "cannot 0+3"],
          ["ts", "new a = 1;", "cannot 0+5"],
          ["js", "new a() = 1;", "cannot 0+7"],
          ["ts", "a`b` = 1;", "cannot 0+4"],
          ["js", "(a, b) = 1;", "cannot 1+4"],
          ["ts", "(a = 1) = 2;", "cannot 1+5"],
          ["js", "(a ? b : c) = 1;", "cannot 1+9"],
          ["ts", "(a + b) = 1;", "cannot 1+5"],
          ["js", "(-a) = 1;", "cannot 1+2"],
          ["ts", "(() => 1) = 1;", "cannot 1+7"],
          ["js", "(function(){}) = 1;", "cannot 1+12"],
          ["ts", "(class {}) = 1;", "cannot 1+8"],
          ["js", "/a/ = 1;", "cannot 0+3"],
          ["ts", "import.meta = 1;", "cannot 0+11"],
          ["ts", "import('a') = 1;", "cannot 0+11"],
          ["js", "a + b = 1;", "cannot 0+5"],
          ["ts", "-a = 1;", "cannot 0+2"],
          ["js", "!a = 1;", "cannot 0+2"],
          ["ts", "typeof a = 1;", "cannot 0+8"],
          ["js", "void a = 1;", "cannot 0+6"],
          ["ts", "delete a = 1;", "cannot 0+8"],
          ["js", "a * b = 1;", "cannot 0+5"],
          ["ts", "a && b = 1;", "cannot 0+6"],
          ["js", "a ?? b = 1;", "cannot 0+6"],
          ["ts", "a in b = 1;", "cannot 0+6"],
          ["js", "a instanceof b = 1;", "cannot 0+14"],
          ["ts", "a < b = 1;", "cannot 0+5"],
          ["js", "a++ = 1;", "cannot 0+3"],
          ["ts", "++a = 1;", "cannot 0+3"],
          ["js", "a ** b = 1;", "cannot 0+6"],
          ["ts", "[a] += 1;", "pattern 0+3"],
          ["js", "({a} += 1);", "pattern 1+3"],
          ["ts", "[a] ||= 1;", "pattern 0+3"],
          ["js", "([a]) += 1;", "cannot 0+5"],
          ["ts", "a() += 1;", "cannot 0+3"],
          ["js", "1 += 1;", "cannot 0+1"],
          ["ts", "(a) += 1;", ""],
          ["js", "(a.b) ||= 1;", ""],
          ["ts", "a++;", ""],
          ["js", "a.b++;", ""],
          ["ts", "(a)++;", ""],
          ["js", "((a))++;", ""],
          ["ts", "(a.b)--;", ""],
          ["js", "a()++;", "cannot 0+3"],
          ["ts", "1++;", "cannot 0+1"],
          ["js", "[a]++;", "cannot 0+3"],
          ["ts", "({a})++;", "cannot 0+5"],
          ["js", "([a])++;", "cannot 0+5"],
          ["ts", "this++;", "cannot 0+4"],
          ["ts", "(a++)++;", "cannot 1+3"],
          ["js", "++a;", ""],
          ["ts", "++a.b;", ""],
          ["js", "++(a);", ""],
          ["ts", "++a();", "cannot 2+3"],
          ["js", "++1;", "cannot 2+1"],
          ["ts", "++[a];", "cannot 2+3"],
          ["js", "++{a};", "cannot 2+3"],
          ["ts", "++-a;", "cannot 2+2"],
          ["js", "++ ++a;", "cannot 0+6"],
          ["ts", "++a++;", "cannot 2+3"],
          ["js", "--(a, b);", "cannot 3+4"],
          ["ts", "++this;", "cannot 2+4"],
          ["js", "++new a;", "cannot 2+5"],
          ["ts", "++(a = 1);", "cannot 3+5"],
          ["js", "++typeof a;", "cannot 2+8"],
          ["ts", "++!a;", "cannot 2+2"],
          ["js", "for (a in b);", ""],
          ["ts", "for (a.b in c);", ""],
          ["js", "for ((a) in b);", ""],
          ["ts", "for ([a] in b);", ""],
          ["js", "for ({a} in b);", ""],
          ["ts", "for (a() in b);", "cannot 5+3"],
          ["js", "for (1 in b);", "cannot 5+1"],
          ["ts", "for ([a()] in b);", "cannot 6+3"],
          ["js", "for (([a]) in b);", "cannot 5+5"],
          ["ts", "for (({a}) in b);", "cannot 5+5"],
          ["js", "for (a = 1 in b);", "cannot 5+5"],
          ["ts", "for (a, b in c);", "cannot 5+4"],
          ["js", "for (a?.b in c);", "cannot 5+4"],
          ["ts", "for (a + b in c);", "cannot 5+5"],
          ["js", "for (-a in c);", "cannot 5+2"],
          ["ts", "for (a of b);", ""],
          ["js", "for (a.b of c);", ""],
          ["ts", "for ((a) of b);", ""],
          ["js", "for ([a] of b);", ""],
          ["ts", "for ({a} of b);", ""],
          ["js", "for (a() of b);", "cannot 5+3"],
          ["ts", "for (1 of b);", "cannot 5+1"],
          ["js", "for ([a()] of b);", "cannot 6+3"],
          ["ts", "for (([a]) of b);", "cannot 5+5"],
          ["js", "for (({a}) of b);", "cannot 5+5"],
          ["ts", "for (a = 1 of b);", "cannot 5+5"],
          ["js", "for (a, b of c);", "cannot 5+4"],
          ["ts", "for (a?.b of c);", "cannot 5+4"],
          ["js", "for ([...a, b] of c);", "last 6+4"],
          ["ts", "for ({...a, b} of c);", "last 6+4"],
          ["js", "for ([a = 1] of c);", ""],
          ["ts", "for (this of c);", "cannot 5+4"],
          ["js", "for (a + b of c);", "cannot 5+5"],
          ["ts", "a() = 1; b() = 2;", "cannot 0+3"],
          ["js", "[...a,] = b; c() = 1;", "comma 5+1, cannot 13+3"],
          ["ts", "c() = 1; [...a,] = b;", "cannot 0+3"],
          ["js", "[...a,] = b; [...c,] = d;", "comma 5+1, comma 18+1"],
          ["ts", "({...{a}} = b); ({...[c]} = d);", "rest 5+3, rest 21+3"],
          ["js", "x = (a() = 1);", "cannot 5+3"],
          ["ts", "f(a() = 1);", "cannot 2+3"],
          ["js", "[a() = 1] = b;", "cannot 1+3"],
          ["ts", "({a: b() = 1} = c);", "cannot 5+3"],
          ["js", "[[a()]] = b;", "cannot 2+3"],
          ["ts", "[a, b(), c()] = d;", "cannot 4+3"],
          ["js", "({a: 1, b: 2} = c);", "cannot 5+1"],
          ["ts", "a = b() = 1;", "cannot 4+3"],
          ["js", "a = [b()] = c;", "cannot 5+3"],
          ["ts", "[a = b() = 1] = c;", "cannot 5+3"],
          ["js", "let x = a() = 1;", "cannot 8+3"],
          ["ts", "() => a() = 1;", "cannot 6+3"],
          ["js", "a ? b() = 1 : c;", "cannot 4+3"],
          ["ts", "a ? b : c() = 1;", "cannot 8+3"],
          ["js", "async () => { await a = 1; };", "cannot 14+7"],
          ["js", "function* g() { yield a = 1; }", ""],
          ["ts", "async () => { (await a) = 1; };", "cannot 15+7"],
          ["js", "async () => { ++await a; };", "cannot 16+7"],
          ["ts", "a! = 1;", ""],
          ["ts", "a!! = 1;", ""],
          ["ts", "a.b! = 1;", ""],
          ["ts", "a!.b = 1;", ""],
          ["ts", "(a!) = 1;", ""],
          ["ts", "(a)! = 1;", ""],
          ["ts", "a()! = 1;", "cannot 0+4"],
          ["ts", "a?.b! = 1;", "cannot 0+5"],
          ["ts", "(a?.b)! = 1;", "cannot 0+7"],
          ["ts", "[a]! = 1;", "cannot 0+4"],
          ["ts", "([a]!) = 1;", "cannot 1+4"],
          ["ts", "1! = 1;", "cannot 0+2"],
          ["ts", "a!++;", ""],
          ["ts", "++a!;", ""],
          ["ts", "a()!++;", "cannot 0+4"],
          ["ts", "[a!] = b;", ""],
          ["ts", "({a: b!} = c);", ""],
          ["ts", "[a()!] = b;", "cannot 1+4"],
          ["ts", "[...a!] = b;", ""],
          ["ts", "({...a!} = b);", ""],
          ["ts", "for (a! of b);", ""],
          ["ts", "for (a()! of b);", "cannot 5+4"],
          ["ts", "(a as T) = 1;", ""],
          ["ts", "(a.b as T) = 1;", ""],
          ["ts", "(a() as T) = 1;", "cannot 1+8"],
          ["ts", "([a] as T) = 1;", "cannot 1+8"],
          ["ts", "({a} as T) = 1;", "cannot 1+8"],
          ["ts", "((a) as T) = 1;", ""],
          ["ts", "((a as T) as U) = 1;", ""],
          ["ts", "(a as T as U) = 1;", ""],
          ["ts", "(a! as T) = 1;", ""],
          ["ts", "(1 as T) = 1;", "cannot 1+6"],
          ["ts", "(a?.b as T) = 1;", "cannot 1+9"],
          ["ts", "((a?.b) as T) = 1;", "cannot 1+11"],
          ["ts", "(a as const) = 1;", ""],
          ["ts", "a as T = 1;", ""],
          ["ts", "a.b as T = 1;", ""],
          ["ts", "a() as T = 1;", "cannot 0+8"],
          ["ts", "[a] as T = 1;", "cannot 0+8"],
          ["ts", "a as T as U = 1;", ""],
          ["ts", "a as T += 1;", ""],
          ["ts", "a as const = 1;", ""],
          ["ts", "a + b as T = 1;", "cannot 0+10"],
          ["ts", "-a as T = 1;", "cannot 0+7"],
          ["ts", "a as T ? b : c = 1;", ""],
          ["ts", "(a satisfies T) = 1;", ""],
          ["ts", "(a() satisfies T) = 1;", "cannot 1+15"],
          ["ts", "a satisfies T = 1;", ""],
          ["ts", "a() satisfies T = 1;", "cannot 0+15"],
          ["ts", "[a satisfies T] = b;", ""],
          ["ts", "[a() satisfies T] = b;", "cannot 1+15"],
          ["ts", "(<T>a) = 1;", ""],
          ["ts", "(<T>a.b) = 1;", ""],
          ["ts", "(<T>a()) = 1;", "cannot 1+6"],
          ["ts", "(<T>[a]) = 1;", "cannot 1+6"],
          ["ts", "<T>a = 1;", ""],
          ["ts", "<T>a.b = 1;", ""],
          ["ts", "<T>a() = 1;", "cannot 0+6"],
          ["ts", "<T>[a] = 1;", "cannot 0+6"],
          ["ts", "<T>(a) = 1;", ""],
          ["ts", "<T><U>a = 1;", ""],
          ["ts", "<T>a += 1;", ""],
          ["ts", "<const>a = 1;", ""],
          ["ts", "<T>a! = 1;", ""],
          ["ts", "<T>a as U = 1;", ""],
          ["ts", "<T>-a = 1;", "cannot 0+5"],
          ["ts", "<T>a++;", ""],
          ["ts", "(<T>a)++;", ""],
          ["ts", "++<T>a;", ""],
          ["ts", "++<T>a.b;", ""],
          ["ts", "++<T>a();", "cannot 2+6"],
          ["ts", "--<T><U>a;", ""],
          ["ts", "++(<T>a);", ""],
          ["ts", "++(a as T);", ""],
          ["ts", "(a as T)++;", ""],
          ["ts", "(a() as T)++;", "cannot 1+8"],
          ["ts", "++a as T;", ""],
          ["ts", "[<T>a] = b;", ""],
          ["ts", "[a as T] = b;", ""],
          ["ts", "[a() as T] = b;", "cannot 1+8"],
          ["ts", "[<T>a()] = b;", "cannot 1+6"],
          ["ts", "({a: <T>b} = c);", ""],
          ["ts", "({a: b as T} = c);", ""],
          ["ts", "({a: b() as T} = c);", "cannot 5+8"],
          ["ts", "[...a as T] = b;", ""],
          ["ts", "[...<T>a] = b;", ""],
          ["ts", "({...a as T} = b);", ""],
          ["ts", "({...<T>a} = b);", ""],
          ["ts", "[...a() as T] = b;", "rest 4+8, cannot 4+8"],
          ["ts", "[a as T = 1] = b;", ""],
          ["ts", "[<T>a = 1] = b;", ""],
          ["ts", "({a: b as T = 1} = c);", ""],
          ["ts", "[[a] as T] = b;", "cannot 1+8"],
          ["ts", "[({a}) as T] = b;", "cannot 1+10"],
          ["ts", "for (a as T of b);", ""],
          ["ts", "for (<T>a of b);", ""],
          ["ts", "for (a() as T of b);", "cannot 5+8"],
          ["ts", "for (<T>a() of b);", "cannot 5+6"],
          ["ts", "for (a as T in b);", ""],
          ["ts", "for (<T>a in b);", ""],
          ["ts", "for ((a as T) of b);", ""],
          ["ts", "for ([a as T] of b);", ""],
          ["ts", "for (a satisfies T of b);", ""],
          ["ts", "a<T> = 1;", "instantiation 0+4"],
          ["ts", "(a<T>) = 1;", "instantiation 1+4"],
          ["ts", "++a<T>;", "instantiation 2+4"],
          ["ts", "[a<T>] = b;", "instantiation 1+4"],
          ["ts", "(a<T> as U) = 1;", ""],
          ["ts", "y = <T>a = 1;", ""],
          ["ts", "<T>a = <T>b = 1;", ""],
          ["ts", "f(<T>a = 1);", ""],
          ["ts", "() => <T>a = 1;", ""],
          ["ts", "x ? <T>a = 1 : 0;", ""],
          ["ts", "x ? 0 : <T>a = 1;", ""],
          ["ts", "let z = <T>a = 1;", ""],
          ["ts", "<T>a = 1, <T>b = 2;", ""],
          ["ts", "for (<T>a = 0;;);", ""],
          ["ts", "<T>this.a = 1;", ""],
          ["ts", "<T>a[0] = 1;", ""],
          ["ts", "<T>a?.b = 1;", "cannot 0+7"],
          ["ts", "<T>new a = 1;", "cannot 0+8"],
          ["ts", "<T>a`b` = 1;", "cannot 0+7"],
          ["ts", "<T>(a, b) = 1;", "cannot 0+9"],
          ["ts", "<T>{ a } = b;", "cannot 0+8"],
          ["ts", "<T>1 = 1;", "cannot 0+4"],
          ["ts", "typeof <T>a = 1;", "cannot 0+11"],
          ["ts", "-<T>a = 1;", "cannot 0+5"],
          ["ts", "y = -<T>a = 1;", "cannot 4+5"],
        ];
        const { found, diagnostics } = await withErrorsFound(rows, words);
        expect(found).toEqual(rows);
        for (const { message, help } of diagnostics) expect([message, help]).toEqual([message, helps[words[message]]]);
      });

      // The parser gives up on these in the middle of a module. Like oxlint 1.87, `bun lint` prints one error on line 2
      // and nothing about exports.
      test.each([
        "export const b = 1;\nx y;",
        'import { a } from "b";\nwidget W() {\n  a();\n}',
        "export { nope };\nf() {}",
      ])("a JavaScript module that doesn't parse gets only the parser's error: %j", async code => {
        const { stdout, exitCode } = await lint({ ".oxlintrc.json": "{}", "a.js": code + "\n" }, ["-f", "unix"]);
        expect(stdout.split("\n").filter(line => line.startsWith("a.js:"))).toEqual([
          expect.stringMatching(/^a\.js:2:/),
        ]);
        expect(exitCode).toBe(1);
      });

      // There are two ways to find names that are declared twice. With no-unused-vars on, every file's variables are
      // already collected and can be looked up. Without it, the parser detects files that might have such a name.
      const waysToFindNames: [string, string][] = [
        ["no rule needs scope analysis", quiet],
        [
          "no-unused-vars is on",
          JSON.stringify({ categories: { correctness: "off" }, rules: { "no-unused-vars": "warn" } }),
        ],
      ];

      describe.each(waysToFindNames)("a name declared twice, when %s", (_, config) => {
        const declarations: Record<string, string> = {
          var: "var a;",
          let: "let a;",
          const: "const a = 1;",
          fn: "function a() {}",
          afn: "async function a() {}",
          gfn: "function* a() {}",
          cls: "class a {}",
          using: "using a = null;",
          imp: "import a from 'm';",
          impns: "import * as a from 'm';",
          impspec: "import { a } from 'm';",
          iface: "interface a {}",
          type: "type a = 1;",
          enum: "enum a {}",
          cenum: "const enum a {}",
          ns: "namespace a {}",
          nsv: "namespace a { export let x = 1; }",
          dvar: "declare var a: any;",
          dlet: "declare let a: any;",
          dconst: "declare const a: any;",
          dfn: "declare function a(): void;",
          dcls: "declare class a {}",
          denum: "declare enum a {}",
          dns: "declare namespace a {}",
          dnsv: "declare namespace a { let x: any; }",
          sig: "function a(): void;",
          acls: "abstract class a {}",
          imptype: "import type a from 'm';",
          imptspec: "import { type a } from 'm';",
          impeq: "import a = require('m');",
          impalias: "import a = b.c;",
        };
        const redeclared = /^Identifier `a` has already been declared$/;
        /**
         * Lints `files`. The returned function gives a file's number of redeclaration errors, or "-" if it has any
         * other error.
         */
        const count = async (files: Record<string, string>) => {
          const { raw } = await lint({ ".oxlintrc.json": config, ...files }, ["-f", "json"]);
          const errors = (JSON.parse(raw).diagnostics as OxlintDiagnostic[]).filter(it => it.severity === "error");
          return (name: string) => {
            const fileErrors = errors.filter(it => it.filename === name);
            return fileErrors.every(it => redeclared.test(it.message)) ? String(fileErrors.length) : "-";
          };
        };
        /** Puts "-" in the cells where oxlint has a different error, so that they aren't compared. */
        const like = (expected: string[], found: string[]) =>
          found.map((line, i) => [...line].map((cell, j) => (expected[i][j] === "-" ? "-" : cell)).join(""));

        // One table per position and file extension. Rows are the first declaration and columns the second, both in the
        // order of `names`. A cell is how many "Identifier `a` has already been declared" errors oxlint 1.87 prints, or
        // "-" if it prints a different error.
        test("every pair of declarations, in many scopes, is reported like oxlint", async () => {
          const contexts: Record<string, string> = {
            same: "1 2",
            block: "{ 1 2 }",
            nsbody: "namespace W { 1 2 }",
            mod: "export {}; 1 2",
            inner: "1 { 2 }",
            outer: "{ 1 } 2",
            deepout: "{ { 1 } 2 }",
            fnbody: "function w() { 1 2 }",
            fnouter: "function w() { { 1 } 2 }",
            sblock: "class W { static { 1 2 } }",
            sw: "switch (0) { case 0: 1 case 1: 2 }",
            strictblock: "'use strict'; { 1 2 }",
            strictouter: "'use strict'; { 1 } 2",
            modblock: "export {}; { 1 2 }",
            modouter: "export {}; { 1 } 2",
          };
          const tables: [extension: string, context: string, names: string, cells: string[]][] = [
            [
              "ts",
              "same",
              "var let const fn afn gfn cls using imp impns impspec iface type enum cenum ns nsv dvar dlet dconst dfn dcls denum dns dnsv sig acls imptype imptspec impeq impalias",
              [
                "0111111-00000110101111101110000",
                "1111111-00000110111111101110000",
                "1111111-00000110111111101110000",
                "0110000-00000110001100100000000",
                "0110000-00000110001100100000000",
                "0110000-00000110001100100000000",
                "1110001-00001110011101100010000",
                "--------000----------------00--",
                "0000000011100000000000000001111",
                "0000000011100000000000000001111",
                "0000000011100000000000000001111",
                "0000000-00001110000000100000000",
                "0000001-00011110000001100010000",
                "1111111-00011010011111000110000",
                "1111111-00011100111111101110000",
                "0000000-00000000000000000000000",
                "1110000-00000010011100000000000",
                "0111111-00000110101111101110000",
                "1111111-00000110111111101110000",
                "1111111-00000110111111101110000",
                "0110000-00000110001100100000000",
                "1110001-00001110011101100010000",
                "1111111-00011010011111000110000",
                "0000000-00000000000000000000000",
                "1110000-00000010011100000000000",
                "0110000-00000110001100100000000",
                "1110001-00001110011101100010000",
                "0000000011100000000000000001111",
                "0000000011100000000000000001111",
                "0000000-11100000000000000001111",
                "0000000-11100000000000000001111",
              ],
            ],
            [
              "ts",
              "block",
              "var let const fn afn gfn cls using iface type enum cenum ns nsv dvar dlet dconst dfn dcls denum dns dnsv sig acls",
              [
                "011111110011--011111--11",
                "111111110011--111111--11",
                "111111110011--111111--11",
                "011000010011--011001--00",
                "011000010011--011001--00",
                "011000010011--011001--00",
                "111000110111--111011--01",
                "111111110011--111111--11",
                "000000000111--000001--00",
                "000000101111--000011--01",
                "111111111101--111110--11",
                "111111111110--111111--11",
                "------------------------",
                "------------------------",
                "011111110011--011111--11",
                "111111110011--111111--11",
                "111111110011--111111--11",
                "011000010011--011001--00",
                "111000110111--111011--01",
                "111111111101--111110--11",
                "------------------------",
                "------------------------",
                "011000010011--011001--00",
                "111000110111--111011--01",
              ],
            ],
            [
              "ts",
              "nsbody",
              "var let const fn afn gfn cls using iface type enum cenum ns nsv dvar dlet dconst dfn dcls denum dns dnsv sig acls",
              [
                "011111110011010111110111",
                "111111110011011111110111",
                "111111110011011111110111",
                "011000010011000110010000",
                "011000010011000110010000",
                "011000010011000110010000",
                "111000110111001110110001",
                "111111110011011111110111",
                "000000000111000000010000",
                "000000101111000000110001",
                "111111111101001111100011",
                "111111111110011111110111",
                "000000000000000000000000",
                "111000010001001110000000",
                "011111110011010111110111",
                "111111110011011111110111",
                "111111110011011111110111",
                "011000010011000110010000",
                "111000110111001110110001",
                "111111111101001111100011",
                "000000000000000000000000",
                "111000010001001110000000",
                "011000010011000110010000",
                "111000110111001110110001",
              ],
            ],
            [
              "js",
              "same",
              "var let const fn afn gfn cls using imp impns impspec",
              [
                "0110001-111",
                "1111111-111",
                "1111111-111",
                "0110001-111",
                "0110001-111",
                "0110001-111",
                "1111111-111",
                "--------111",
                "11122211111",
                "11122211111",
                "11122211111",
              ],
            ],
            [
              "js",
              "mod",
              "var let const fn afn gfn cls using imp impns impspec",
              [
                "01111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11122211111",
                "11122211111",
                "11122211111",
              ],
            ],
            [
              "mjs",
              "same",
              "var let const fn afn gfn cls using imp impns impspec",
              [
                "01111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11111111111",
                "11122211111",
                "11122211111",
                "11122211111",
              ],
            ],
            [
              "cjs",
              "same",
              "var let const fn afn gfn cls using",
              ["01100011", "11111111", "11111111", "01100011", "01100011", "01100011", "11111111", "11111111"],
            ],
            [
              "js",
              "block",
              "var let const fn afn gfn cls using",
              ["01111111", "11111111", "11111111", "11101111", "11111111", "11111111", "11111111", "11111111"],
            ],
            [
              "js",
              "inner",
              "var let const fn afn gfn cls using",
              ["00000000", "10000000", "10000000", "10000000", "10000000", "10000000", "10000000", "--------"],
            ],
            [
              "js",
              "outer",
              "var let const fn afn gfn cls using",
              ["0110001-", "0000000-", "0000000-", "0110001-", "0000000-", "0000000-", "0000000-", "0000000-"],
            ],
            [
              "js",
              "deepout",
              "var let const fn afn gfn cls using",
              ["01111111", "00000000", "00000000", "10000000", "00000000", "00000000", "00000000", "00000000"],
            ],
            [
              "js",
              "fnbody",
              "var let const fn afn gfn cls using",
              ["01100011", "11111111", "11111111", "01100011", "01100011", "01100011", "11111111", "11111111"],
            ],
            [
              "js",
              "fnouter",
              "var let const fn afn gfn cls using",
              ["01100011", "00000000", "00000000", "01100011", "00000000", "00000000", "00000000", "00000000"],
            ],
            [
              "js",
              "sblock",
              "var let const fn afn gfn cls using",
              ["01100011", "11111111", "11111111", "11100011", "11100011", "11100011", "11111111", "11111111"],
            ],
            [
              "js",
              "sw",
              "var let const fn afn gfn cls using",
              ["0111111-", "1111111-", "1111111-", "1110111-", "1111111-", "1111111-", "1111111-", "--------"],
            ],
            [
              "js",
              "strictblock",
              "var let const fn afn gfn cls using",
              ["01111111", "11111111", "11111111", "11111111", "11111111", "11111111", "11111111", "11111111"],
            ],
            [
              "js",
              "strictouter",
              "var let const fn afn gfn cls using",
              ["0110001-", "0000000-", "0000000-", "0000000-", "0000000-", "0000000-", "0000000-", "0000000-"],
            ],
            [
              "js",
              "modblock",
              "var let const fn afn gfn cls using",
              ["01111111", "11111111", "11111111", "11111111", "11111111", "11111111", "11111111", "11111111"],
            ],
            [
              "js",
              "modouter",
              "var let const fn afn gfn cls using",
              ["01111111", "00000000", "00000000", "00000000", "00000000", "00000000", "00000000", "00000000"],
            ],
          ];
          const files: Record<string, string> = {};
          const nameOf = (extension: string, context: string, first: string, second: string) =>
            `${context}-${first}-${second}.${extension}`;
          for (const [extension, context, names] of tables) {
            for (const first of names.split(" ")) {
              for (const second of names.split(" ")) {
                files[nameOf(extension, context, first, second)] =
                  contexts[context].replace("1", () => declarations[first]).replace("2", () => declarations[second]) +
                  "\n";
              }
            }
          }
          const counted = await count(files);
          for (const [extension, context, names, cells] of tables) {
            const all = names.split(" ");
            const found = all.map(first =>
              all.map(second => counted(nameOf(extension, context, first, second))).join(""),
            );
            expect([extension, context, ...like(cells, found)]).toEqual([extension, context, ...cells]);
          }
        });

        // Rows are code that already declares `a`, and columns are the declaration inserted into it.
        test("a declaration that collides with a parameter, catch parameter, loop variable or type parameter is reported like oxlint", async () => {
          const contexts: Record<string, string> = {
            param: "function w(a) { 2 }",
            paramblock: "function w(a) { { 2 } }",
            parampat: "function w({ a }) { 2 }",
            paramdef: "function w(a = 1) { 2 }",
            rest: "function w(...a) { 2 }",
            arrowparam: "((a) => { 2 });",
            arrow1: "(a => { 2 });",
            methodparam: "({ w(a) { 2 } });",
            ctorparam: "class W { constructor(a) { 2 } }",
            setter: "class W { set w(a) { 2 } }",
            catch: "try {} catch (a) { 2 }",
            catchblock: "try {} catch (a) { { 2 } }",
            catchpat: "try {} catch ({ a }) { 2 }",
            catchpatblock: "try {} catch ([a]) { { 2 } }",
            forlet: "for (let a;;) { 2 }",
            forletbody: "for (let a of []) 2",
            forvar: "for (var a;;) { 2 }",
            forafter: "for (var a;;) {} 2",
            fnexprname: "(function a() { 2 });",
            clsexprname: "(class a { static { 2 } });",
            modparam: "export {}; function w(a) { 2 }",
            modcatch: "export {}; try {} catch (a) { 2 }",
            tparam: "function w<a>() { 2 }",
            tparamarrow: "(<a,>() => { 2 });",
            tparammethod: "class W { w<a>() { 2 } }",
            tparamcls: "class W<a> { w() { 2 } }",
            pprop: "class W { constructor(public a: any) { 2 } }",
          };
          const tables: [extension: string, contexts: string, names: string, cells: string[]][] = [
            [
              "js",
              "param paramblock parampat paramdef rest arrowparam arrow1 methodparam ctorparam setter catch catchblock catchpat catchpatblock forlet forletbody forvar forafter fnexprname clsexprname modparam modcatch",
              "var let const fn afn gfn cls using",
              [
                "01100011",
                "00000000",
                "01100011",
                "01100011",
                "01100011",
                "01100011",
                "01100011",
                "01100011",
                "01100011",
                "01100011",
                "01111111",
                "00000000",
                "11111111",
                "10000000",
                "10000000",
                "1-------",
                "00000000",
                "0110001-",
                "00000000",
                "00000000",
                "01100011",
                "01111111",
              ],
            ],
            [
              "ts",
              "param paramblock parampat paramdef rest arrowparam arrow1 methodparam ctorparam setter catch catchblock catchpat catchpatblock forlet forletbody forvar forafter fnexprname clsexprname modparam modcatch tparam tparamarrow tparammethod tparamcls pprop",
              "var let const fn afn gfn cls using iface type enum cenum ns nsv dvar dlet dconst dfn dcls denum dns dnsv sig acls",
              [
                "011111110011--011111--11",
                "000000000000--000000--00",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "000000000000--000000--00",
                "111111110011--111111--11",
                "100000000000--100000--00",
                "100000000000--100000--00",
                "1----------1------------",
                "000000000000--000000--00",
                "0111111-0011010111110111",
                "000000000000--000000--00",
                "000000000000--000000--00",
                "011111110011--011111--11",
                "011111110011--011111--11",
                "000000101111--000011--01",
                "000000101111--000011--01",
                "000000101111--000011--01",
                "000000000000--000000--00",
                "011111110011--011111--11",
              ],
            ],
          ];
          const files: Record<string, string> = {};
          for (const [extension, lines, names] of tables) {
            for (const context of lines.split(" ")) {
              for (const name of names.split(" ")) {
                files[`${context}-${name}.${extension}`] =
                  contexts[context].replace("2", () => declarations[name]) + "\n";
              }
            }
          }
          const counted = await count(files);
          for (const [extension, lines, names, cells] of tables) {
            const found = lines.split(" ").map(context =>
              names
                .split(" ")
                .map(name => counted(`${context}-${name}.${extension}`))
                .join(""),
            );
            expect([extension, ...like(cells, found)]).toEqual([extension, ...cells]);
          }
        });

        // Each row is what oxlint 1.87 prints: the name, then the spans of the first declaration and of the
        // redeclaration. "" means that it lints the file.
        test("the error has oxlint's labels", async () => {
          const rows: ErrorRow[] = [
            ["ts", "function f<T>() { type T = 1; }", "T 11+1,23+1"],
            ["ts", "function f<T>() { interface T {} }", "T 11+1,28+1"],
            ["ts", "function f<T>() { class T {} }", "T 11+1,24+1"],
            ["ts", "function f<T>() { enum T {} }", "T 11+1,23+1"],
            ["ts", "function f<T>() { let T; }", ""],
            ["ts", "function f<T>(T) {}", ""],
            ["ts", "function f<T>() { function T() {} }", ""],
            ["ts", "const f = <T,>() => { type T = 1; };", "T 11+1,27+1"],
            ["ts", "class A { m<T>() { type T = 1; } }", "T 12+1,24+1"],
            ["ts", "class A<T> { m() { type T = 1; } }", ""],
            ["ts", "class A<A> {}", ""],
            ["ts", "interface A<A> {}", ""],
            ["ts", "type A<A> = A;", ""],
            ["ts", "(class A<A> {});", "A 7+1,9+1"],
            ["ts", "function f<f>() {}", ""],
            ["ts", "(function f<f>() {});", ""],
            ["ts", "enum E { A, A }", "A 9+1,12+1"],
            ["ts", "enum E { A, 'A' }", "A 9+1,12+3"],
            ["ts", "enum E { 'A', 'A' }", "A 9+3,14+3"],
            ["ts", "enum E { A } enum E { A }", ""],
            ["ts", "const enum E { A, A }", "A 15+1,18+1"],
            ["ts", "declare enum E { A, A }", "A 17+1,20+1"],
            ["ts", "enum E { A, B, A, B }", "A 9+1,15+1, B 12+1,18+1"],
            ["ts", "enum E { E }", ""],
            ["ts", "enum E { ['A'], A }", "A 10+3,16+1"],
            ["ts", "namespace N { var a; let a; }", "a 18+1,25+1"],
            ["ts", "namespace N { { var a; } let a; }", "a 20+1,29+1"],
            ["ts", "namespace N { var a; } let a;", ""],
            ["ts", "let a; namespace N { var a; }", ""],
            ["ts", "namespace N { export let a; export let a; }", "a 25+1,39+1"],
            ["ts", "namespace N {} let N;", ""],
            ["ts", "let N; namespace N {}", ""],
            ["ts", "namespace N { let x; } let N;", "N 10+1,27+1"],
            ["ts", "let N; namespace N { let x; }", "N 4+1,17+1"],
            ["ts", "namespace N { type x = 1; } let N;", ""],
            ["ts", "var N; namespace N { let x; }", "N 4+1,17+1"],
            ["ts", "namespace N { let x; } var N;", "N 10+1,27+1"],
            ["ts", "const enum N {} namespace N { let x; }", "N 11+1,26+1"],
            ["ts", "namespace N { let x; } const enum N {}", "N 10+1,34+1"],
            ["ts", "namespace A.B {} let A;", ""],
            ["ts", "namespace A.B { let x; } let A;", "A 10+1,29+1"],
            ["ts", "namespace A.B {} let B;", ""],
            ["ts", "namespace A.B { let x } namespace A.B { let x }", ""],
            ["ts", "declare module N { let x: any; } let N;", "N 15+1,37+1"],
            ["ts", "declare namespace N { let x: any; } declare let N: any;", "N 18+1,48+1"],
            ["ts", "function N() {} namespace N { let x; }", ""],
            ["ts", "namespace N { let x; } function N() {}", ""],
            ["ts", "class N {} namespace N { let x; }", ""],
            ["ts", "namespace N { let x; } class N {}", ""],
            ["ts", "enum N {} namespace N { let x; }", ""],
            ["ts", "namespace N { let x; } enum N {}", ""],
            ["ts", "import N from 'n'; namespace N { let x; }", ""],
            ["ts", "declare global { let a: any; let a: any; } export {};", "a 21+1,33+1"],
            ["ts", "declare module 'm' { let a: any; let a: any; }", "a 25+1,37+1"],
            ["ts", "declare module 'm' { var a: any; let a: any; }", "a 25+1,37+1"],
            ["ts", "class A {} let A;", "A 6+1,15+1"],
            ["js", "class A {} let A;", "A 6+1,15+1"],
            ["ts", "let A; class A {}", "A 4+1,13+1"],
            ["ts", "class A {} enum A {}", "A 6+1,16+1"],
            ["ts", "class A {} type A = 1;", "A 6+1,16+1"],
            ["ts", "interface A {} enum A {}", "A 10+1,20+1"],
            ["ts", "interface A {} type A = 1;", "A 10+1,20+1"],
            ["ts", "interface A {} class A {} class A {}", "A 10+1,32+1"],
            ["ts", "function A() {} class A {}", ""],
            ["js", "function A() {} class A {}", "A 9+1,22+1"],
            ["ts", "class A {} function A() {} let A;", "A 6+1,31+1"],
            ["js", "class A {} function A() {} let A;", "A 6+1,20+1, A 6+1,31+1"],
            ["ts", "function A() {} enum A {}", "A 9+1,21+1"],
            ["ts", "var A; enum A {}", "A 4+1,12+1"],
            ["ts", "enum A {} var A;", "A 5+1,14+1"],
            ["ts", "var A; class A {}", "A 4+1,13+1"],
            ["js", "var A; class A {}", "A 4+1,13+1"],
            ["ts", "var A; interface A {}", ""],
            ["ts", "var A; type A = 1;", ""],
            ["ts", "let A; interface A {}", ""],
            ["ts", "let A; type A = 1; let A;", "A 4+1,23+1"],
            ["ts", "type A = 1; let A; type A = 2;", "A 5+1,24+1"],
            ["ts", "import a from 'a'; import a = require('b');", "a 7+1,26+1"],
            ["ts", "import a = require('a'); import a from 'b';", "a 7+1,32+1"],
            ["ts", "import type a from 'a'; import a from 'b';", "a 12+1,31+1"],
            ["ts", "import { type a, a } from 'a';", "a 14+1,17+1"],
            ["ts", "import { a } from 'a'; export import a = N.b;", "a 9+1,37+1"],
            ["ts", "import a from 'a'; enum a {}", ""],
            ["ts", "import a from 'a'; class a {} class a {}", "a 7+1,36+1"],
            ["js", "import a from 'a'; class a {} class a {}", "a 7+1,36+1, a 7+1,36+1"],
            ["ts", "import a from 'a'; let a; let a;", "a 7+1,30+1"],
            ["js", "import a from 'a'; let a; let a;", "a 7+1,30+1, a 7+1,30+1"],
            ["ts", "let a; import a from 'a';", ""],
            ["js", "let a; import a from 'a';", "a 4+1,14+1"],
            ["ts", "let a; import a from 'a'; import a from 'b';", "a 4+1,33+1"],
            ["js", "let a; import a from 'a'; import a from 'b';", "a 4+1,33+1, a 4+1,33+1"],
            ["ts", "let a; let a; let a;", "a 4+1,11+1, a 4+1,18+1"],
            ["ts", "let a; var a; let a;", "a 4+1,11+1, a 4+1,18+1"],
            ["ts", "var a; let a; var a;", "a 4+1,11+1, a 4+1,18+1"],
            ["js", "var a; let a; var a;", "a 4+1,11+1, a 4+1,18+1"],
            ["ts", "let a, a, a;", "a 4+1,7+1, a 4+1,10+1"],
            ["ts", "let a; { var a; var a; }", "a 4+1,13+1, a 4+1,20+1"],
            ["ts", "{ let a; { var a; } { var a; } }", "a 6+1,15+1, a 6+1,26+1"],
            ["js", "{ let a; { var a; } { var a; } }", "a 6+1,15+1, a 6+1,26+1"],
            ["ts", "{ var a; } { let a; }", ""],
            ["ts", "{ let a; } { var a; }", ""],
            ["ts", "{ { var a; } let a; }", "a 8+1,17+1"],
            ["js", "{ { var a; } let a; }", "a 8+1,17+1"],
            ["ts", "{ { { var a; } } let a; }", "a 10+1,21+1"],
            ["ts", "{ let a; { { var a; } } }", "a 6+1,17+1"],
            ["ts", "function f() { { var a; } let a; }", "a 21+1,30+1"],
            ["js", "function f() { { var a; } let a; }", "a 21+1,30+1"],
            ["ts", "function f() { let a; { var a; } }", "a 19+1,28+1"],
            ["ts", "{ function g() { var a; } let a; }", ""],
            ["ts", "{ let a; function g() { var a; } }", ""],
            ["js", "{ let a; function g() { var a; } }", ""],
            ["ts", "{ let a; (() => { var a; }); }", ""],
            ["ts", "{ let a; class C { static { var a; } } }", ""],
            ["ts", "{ let a; class C { m() { var a; } } }", ""],
            ["js", "{ let a; class C { m() { var a; } } }", ""],
            ["ts", "for (let a;;) { var a; }", "a 9+1,20+1"],
            ["ts", "for (let a;;) { let a; }", ""],
            ["js", "for (let a;;) { let a; }", ""],
            ["ts", "for (var a;;) { let a; }", ""],
            ["ts", "for (var a;;) {} let a;", "a 9+1,21+1"],
            ["ts", "for (let a of []) { { var a; } }", "a 9+1,26+1"],
            ["js", "for (let a of []) { { var a; } }", "a 9+1,26+1"],
            ["ts", "for (const a in {}) var a;", "a 11+1,24+1"],
            ["ts", "for (let a;;) var a;", "a 9+1,18+1"],
            ["ts", "let a; for (var a;;) {}", "a 4+1,16+1"],
            ["js", "let a; for (var a;;) {}", "a 4+1,16+1"],
            ["ts", "let a; for (var a of []) {}", "a 4+1,16+1"],
            ["ts", "for (let [a, a] of []) {}", "a 10+1,13+1"],
            ["ts", "for (var a of []) { var a; }", ""],
            ["js", "for (var a of []) { var a; }", ""],
            ["ts", "for (let a of []) for (let a of []) {}", ""],
            ["ts", "switch (1) { case 1: var a; case 2: let a; }", "a 25+1,40+1"],
            ["ts", "switch (1) { case 1: let a; case 2: var a; }", "a 25+1,40+1"],
            ["js", "switch (1) { case 1: let a; case 2: var a; }", "a 25+1,40+1"],
            ["ts", "switch (1) { case 1: { var a; } default: let a; }", "a 27+1,45+1"],
            ["ts", "switch (1) { case 1: let a; } let a;", ""],
            ["ts", "let a; switch (1) { case 1: var a; }", "a 4+1,32+1"],
            ["js", "let a; switch (1) { case 1: var a; }", "a 4+1,32+1"],
            ["ts", "switch (1) { case 1: class A {} default: class A {} }", "A 27+1,47+1"],
            ["ts", "switch (1) { case 1: function f() {} default: let f; }", "f 30+1,50+1"],
            ["ts", "try {} catch (e) { { var e; } }", ""],
            ["js", "try {} catch (e) { { var e; } }", ""],
            ["ts", "try {} catch (e) { { let e; } }", ""],
            ["ts", "try {} catch (e) { const e = 1; }", "e 14+1,25+1"],
            ["ts", "try {} catch (e) { class e {} }", "e 14+1,25+1"],
            ["js", "try {} catch (e) { class e {} }", "e 14+1,25+1"],
            ["ts", "try {} catch ({ e }) { let e; }", "e 16+1,27+1"],
            ["ts", "try {} catch ({ e }) { var e; }", "e 16+1,27+1"],
            ["ts", "try {} catch ([e]) { { var e; } }", "e 15+1,27+1"],
            ["js", "try {} catch ([e]) { { var e; } }", "e 15+1,27+1"],
            ["ts", "try {} catch (e) { var e; var e; }", ""],
            ["ts", "try {} catch (e) { var e; let e; }", "e 14+1,30+1"],
            ["ts", "try {} catch (e) {} let e;", ""],
            ["js", "try {} catch (e) {} let e;", ""],
            ["ts", "let e; try {} catch (e) {}", ""],
            ["ts", "let e; try {} catch (e) { var e; }", ""],
            ["ts", "var e; try {} catch (e) { var e; }", ""],
            ["js", "var e; try {} catch (e) { var e; }", ""],
            ["ts", "try {} catch (e) { for (var e;;) {} }", ""],
            ["ts", "try {} catch (e) { for (var e in {}) {} }", ""],
            ["ts", "try {} catch (e) { for (let e of []) {} }", ""],
            ["js", "try {} catch (e) { for (let e of []) {} }", ""],
            ["ts", "try {} catch (e) { function e() {} function e() {} }", "e 14+1,28+1, e 14+1,44+1"],
            ["js", "try {} catch (e) { function e() {} function e() {} }", "e 14+1,28+1"],
            ["mjs", "try {} catch (e) { function e() {} function e() {} }", "e 14+1,28+1, e 28+1,44+1"],
            ["ts", "try {} catch (e) { type e = 1; }", ""],
            ["ts", "try {} catch (e) { enum e {} }", "e 14+1,24+1"],
            ["ts", "try {} catch (e) { interface e {} }", ""],
            ["ts", "try { let a; let a; } catch {}", "a 10+1,17+1"],
            ["js", "try { let a; let a; } catch {}", "a 10+1,17+1"],
            ["ts", "try {} catch { let a; let a; }", "a 19+1,26+1"],
            ["ts", "try {} finally { let a; let a; }", "a 21+1,28+1"],
            ["ts", "try {} catch (e) { try {} catch (e) {} }", ""],
            ["js", "try {} catch (e) { try {} catch (e) {} }", ""],
            ["ts", "try {} catch (e) { try {} catch (e) { var e; } }", ""],
            ["ts", "try {} catch ([e]) { try {} catch (e) { var e; } }", ""],
            ["ts", "function f(a) { { let a; } }", ""],
            ["js", "function f(a) { { let a; } }", ""],
            ["ts", "function f(a) { { var a; } }", ""],
            ["ts", "function f(a) { const a = 1; }", "a 11+1,22+1"],
            ["ts", "function f(a) { class a {} }", "a 11+1,22+1"],
            ["js", "function f(a) { class a {} }", "a 11+1,22+1"],
            ["ts", "function f(a) { enum a {} }", "a 11+1,21+1"],
            ["ts", "function f(a) { type a = 1; }", ""],
            ["ts", "function f(a) { interface a {} }", ""],
            ["ts", "function f([a]) { var a; }", ""],
            ["js", "function f([a]) { var a; }", ""],
            ["ts", "function f(...a) { let a; }", "a 14+1,23+1"],
            ["ts", "function f(a = 1) { let a; }", "a 11+1,24+1"],
            ["ts", "function f(a, b = () => { let a; }) {}", ""],
            ["js", "function f(a, b = () => { let a; }) {}", ""],
            ["ts", "function f(a, b = function (a) {}) {}", ""],
            ["ts", "(a) => { let a; };", "a 1+1,13+1"],
            ["ts", "a => { let a; };", "a 0+1,11+1"],
            ["js", "a => { let a; };", "a 0+1,11+1"],
            ["ts", "async a => { let a; };", "a 6+1,17+1"],
            ["ts", "async (a) => { let a; };", "a 7+1,19+1"],
            ["ts", "(a) => { var a; };", ""],
            ["js", "(a) => { var a; };", ""],
            ["ts", "({ m(a) { let a; } });", "a 5+1,14+1"],
            ["ts", "({ set m(a) { let a; } });", "a 9+1,18+1"],
            ["ts", "class A { m(a) { let a; } }", "a 12+1,21+1"],
            ["js", "class A { m(a) { let a; } }", "a 12+1,21+1"],
            ["ts", "class A { constructor(a) { let a; } }", "a 22+1,31+1"],
            ["ts", "class A { constructor(public a) { let a; } }", "a 29+1,38+1"],
            ["ts", "class A { set m(a) { let a; } }", "a 16+1,25+1"],
            ["js", "class A { set m(a) { let a; } }", "a 16+1,25+1"],
            ["ts", "function f(f) {}", ""],
            ["ts", "function f() { let f; }", ""],
            ["ts", "function f() { var f; }", ""],
            ["js", "function f() { var f; }", ""],
            ["ts", "(function f(f) {});", ""],
            ["ts", "(function f() { let f; let f; });", "f 20+1,27+1"],
            ["ts", "(function f() { function f() {} });", ""],
            ["js", "(function f() { function f() {} });", ""],
            ["ts", "(function f() { class f {} });", ""],
            ["ts", "function f(this: any, a) { let a; }", "a 22+1,31+1"],
            ["ts", "function f(a): void; function f(a) { let a; }", "a 32+1,41+1"],
            ["ts", "declare function f(a, b): void; let a;", ""],
            ["ts", "function f(a) { function a() {} function a() {} }", "a 11+1,25+1, a 11+1,41+1"],
            ["js", "function f(a) { function a() {} function a() {} }", ""],
            ["ts", "function f(a) { var a; function a() {} }", "a 11+1,32+1"],
            ["js", "function f(a) { var a; function a() {} }", ""],
            ["ts", "function f() { var a; function a() {} }", "a 19+1,31+1"],
            ["js", "function f() { var a; function a() {} }", ""],
            ["ts", "function f() { function a() {} var a; }", ""],
            ["ts", "function f() { function a() {} function a() {} }", ""],
            ["js", "function f() { function a() {} function a() {} }", ""],
            ["ts", "function f() { { function a() {} var a; } }", ""],
            ["js", "function f() { { function a() {} var a; } }", "a 26+1,37+1"],
            ["ts", "function f() { { var a; function a() {} } }", "a 21+1,33+1"],
            ["ts", "{ var a; function a() {} }", "a 6+1,18+1"],
            ["js", "{ var a; function a() {} }", "a 6+1,18+1"],
            ["ts", "{ function a() {} } var a;", ""],
            ["ts", "{ function a() {} } let a;", ""],
            ["js", "{ function a() {} } let a;", "a 11+1,24+1"],
            ["mjs", "{ function a() {} } let a;", ""],
            ["ts", "let a; { function a() {} }", ""],
            ["js", "let a; { function a() {} }", ""],
            ["ts", "{ function a() {} } function a() {}", ""],
            ["ts", "var a; { function a() {} }", ""],
            ["ts", "{ { function a() {} } let a; }", ""],
            ["js", "{ { function a() {} } let a; }", ""],
            ["ts", "{ let a; { function a() {} } }", ""],
            ["ts", "if (1) function a() {} let a;", "a 16+1,27+1"],
            ["ts", "let a; if (1) function a() {}", "a 4+1,23+1"],
            ["js", "let a; if (1) function a() {}", ""],
            ["ts", "l: function a() {} let a;", "a 12+1,23+1"],
            ["ts", "class A { static { let a; { var a; } } }", "a 23+1,32+1"],
            ["ts", "class A { static { { var a; } let a; } }", "a 25+1,34+1"],
            ["js", "class A { static { { var a; } let a; } }", "a 25+1,34+1"],
            ["ts", "let a; class A { static { var a; } }", ""],
            ["ts", "class A { static { function a() {} function a() {} } }", ""],
            ["ts", "class A { static { function a() {} var a; } }", ""],
            ["js", "class A { static { function a() {} var a; } }", "a 28+1,39+1"],
            ["ts", "class A { static { var a; function a() {} } }", "a 23+1,35+1"],
            ["js", "class A { static { var a; function a() {} } }", ""],
            ["ts", "class A { static { let A; } }", ""],
            ["ts", "class A { static { class A {} } }", ""],
            ["js", "class A { static { class A {} } }", ""],
            ["ts", "export let a; export let a;", "a 11+1,25+1"],
            ["ts", "export function f() {} export function f() {}", ""],
            ["ts", "export class A {} export class A {}", "A 13+1,31+1"],
            ["ts", "export default function f() {} let f;", "f 24+1,35+1"],
            ["ts", "export default class A {} let A;", "A 21+1,30+1"],
            ["ts", "export default class A {} class A {}", "A 21+1,32+1"],
            ["js", "export default class A {} class A {}", "A 21+1,32+1"],
            ["ts", "export default function f() {} function f() {}", ""],
            ["js", "export default function f() {} function f() {}", "f 24+1,40+1"],
            ["ts", "export const a = 1; var a;", "a 13+1,24+1"],
            ["ts", "export var a; export var a;", ""],
            ["ts", "export enum E {} export enum E {}", ""],
            ["ts", "export type T = 1; export type T = 2;", "T 12+1,31+1"],
            ["ts", "export interface I {} export type I = 1;", "I 17+1,34+1"],
            ["ts", "export namespace N { let x } export let N;", "N 17+1,40+1"],
            ["ts", "export declare let a: any; export declare let a: any;", "a 19+1,46+1"],
            ["ts", "export import a = N.a; let a;", ""],
            ["ts", "using a = b; using a = c; export {};", "a 6+1,19+1"],
            ["ts", "{ using a = b; let a; }", "a 8+1,19+1"],
            ["ts", "{ await using a = b; var a; } export {};", "a 14+1,25+1"],
            ["js", "{ await using a = b; var a; } export {};", "a 14+1,25+1"],
            ["ts", "declare const a: any; declare const a: any;", "a 14+1,36+1"],
            ["ts", "declare var a: any; declare let a: any;", "a 12+1,32+1"],
            ["ts", "declare function f(): void; declare let f: any;", "f 17+1,40+1"],
            ["ts", "declare function f(): void; declare var f: any;", ""],
            ["ts", "declare var f: any; declare function f(): void;", "f 12+1,37+1"],
            ["ts", "declare class A {} declare function A(): void;", ""],
            ["ts", "declare class A {} interface A {} declare namespace A {}", ""],
            ["ts", "abstract class A {} abstract class A {}", "A 15+1,35+1"],
            ["ts", "let \\u0061; let a;", "a 4+6,16+1"],
            ["js", "let \\u0061; let a;", "a 4+6,16+1"],
            ["ts", "let a; let \\u{61};", "a 4+1,11+6"],
            ["ts", "var a; let \\u0061;", "a 4+1,11+6"],
            ["ts", "let undefined; let undefined;", "undefined 4+9,19+9"],
            ["js", "let undefined; let undefined;", "undefined 4+9,19+9"],
            ["ts", "let NaN; var NaN;", "NaN 4+3,13+3"],
            ["ts", "let a; function a(): void;", "a 4+1,16+1"],
            ["ts", "function a(): void; let a;", "a 9+1,24+1"],
            ["ts", "var a; function a() {} export {};", "a 4+1,16+1"],
            ["ts", "function a() {} var a = 1; export {};", ""],
            ["js", "function a() {} var a = 1; export {};", "a 9+1,20+5"],
            ["ts", "{ function a() {} var a = 1; }", ""],
            ["js", "{ function a() {} var a = 1; }", "a 11+1,22+5"],
            ["ts", "{ function a() {} var [a] = []; }", ""],
            ["js", "{ function a() {} var [a] = []; }", "a 11+1,22+8"],
            ["ts", "{ function a() {} { var a; } }", ""],
            ["js", "{ function a() {} { var a; } }", "a 11+1,24+1"],
            ["ts", "{ { function a() {} } var a; }", ""],
            ["js", "{ { function a() {} } var a; }", "a 13+1,26+1"],
            ["mjs", "{ { function a() {} } var a; }", ""],
            ["ts", "function f() { { function a() {} } let a; }", ""],
            ["js", "function f() { { function a() {} } let a; }", "a 26+1,39+1"],
            ["mjs", "function f() { { function a() {} } let a; }", ""],
            ["ts", "function f() { let a; { function a() {} } }", ""],
            ["ts", '"use strict"; { function a() {} } let a;', ""],
            ["js", '"use strict"; { function a() {} } let a;', ""],
            ["ts", '"use strict"; function a() {} function a() {}', ""],
            ["mjs", '"use strict"; function a() {} function a() {}', "a 23+1,39+1"],
            ["ts", 'function f() { "use strict"; { function a() {} function a() {} } }', ""],
            ["js", 'function f() { "use strict"; { function a() {} function a() {} } }', "a 40+1,56+1"],
            ["ts", 'function f() { "use strict"; function a() {} function a() {} }', ""],
            ["js", 'function f() { "use strict"; function a() {} function a() {} }', ""],
            ["ts", "{ function a() {} async function a() {} }", ""],
            ["js", "{ function a() {} async function a() {} }", "a 11+1,33+1"],
            ["ts", "{ async function a() {} function a() {} }", ""],
            ["js", "{ async function a() {} function a() {} }", "a 17+1,33+1"],
            ["ts", "{ function a() {} function a() {} async function a() {} }", ""],
            ["js", "{ function a() {} function a() {} async function a() {} }", "a 27+1,49+1"],
            ["mjs", "{ function a() {} function a() {} async function a() {} }", "a 11+1,27+1, a 27+1,49+1"],
            ["ts", "{ async function a() {} function a() {} function a() {} }", ""],
            ["js", "{ async function a() {} function a() {} function a() {} }", "a 17+1,33+1, a 17+1,49+1"],
            ["mjs", "{ async function a() {} function a() {} function a() {} }", "a 17+1,33+1, a 33+1,49+1"],
            ["ts", "{ function* a() {} function* a() {} }", ""],
            ["js", "{ function* a() {} function* a() {} }", "a 12+1,29+1"],
            ["ts", "{ function a() {} class a {} }", ""],
            ["js", "{ function a() {} class a {} }", "a 11+1,24+1"],
            ["ts", "{ class a {} function a() {} }", ""],
            ["js", "{ class a {} function a() {} }", "a 8+1,22+1"],
            ["ts", "{ function a() {} let a; }", "a 11+1,22+1"],
            ["ts", "{ var a; function a() {} function a() {} }", "a 6+1,18+1, a 6+1,34+1"],
            ["js", "{ var a; function a() {} function a() {} }", "a 6+1,18+1"],
            ["mjs", "{ var a; function a() {} function a() {} }", "a 6+1,18+1, a 18+1,34+1"],
            ["ts", "switch (1) { case 1: function a() {} case 2: var a; }", ""],
            ["js", "switch (1) { case 1: function a() {} case 2: var a; }", "a 30+1,49+1"],
            ["ts", "switch (1) { case 1: async function a() {} case 2: function a() {} }", ""],
            ["js", "switch (1) { case 1: async function a() {} case 2: function a() {} }", "a 36+1,60+1"],
            ["ts", "if (1) function a() {} var a;", ""],
            ["js", "if (1) function a() {} var a;", ""],
            ["ts", "if (1) function a() {} function a() {}", ""],
            ["ts", "if (1) function a() {} else function a() {} let a;", "a 16+1,48+1"],
            ["ts", "if (1) { function a() {} } let a;", ""],
            ["js", "if (1) { function a() {} } let a;", "a 18+1,31+1"],
            ["mjs", "if (1) { function a() {} } let a;", ""],
            ["ts", "while (0) { function a() {} } const a = 1;", ""],
            ["js", "while (0) { function a() {} } const a = 1;", "a 21+1,36+1"],
            ["mjs", "while (0) { function a() {} } const a = 1;", ""],
            ["ts", "for (;;) { function a() {} break; } let a;", ""],
            ["js", "for (;;) { function a() {} break; } let a;", "a 20+1,40+1"],
            ["mjs", "for (;;) { function a() {} break; } let a;", ""],
            ["ts", "try { function a() {} } catch {} let a;", ""],
            ["js", "try { function a() {} } catch {} let a;", "a 15+1,37+1"],
            ["mjs", "try { function a() {} } catch {} let a;", ""],
            ["ts", "try {} catch (a) { function a() {} }", "a 14+1,28+1"],
            ["ts", "try {} catch (a) { { function a() {} } }", ""],
            ["ts", "try {} catch ({ a }) { function a() {} }", "a 16+1,32+1"],
            ["js", "try {} catch ({ a }) { function a() {} }", "a 16+1,32+1"],
            ["ts", "l: { function a() {} } let a;", ""],
            ["js", "l: { function a() {} } let a;", "a 14+1,27+1"],
            ["mjs", "l: { function a() {} } let a;", ""],
            ["ts", 'import a from "a"; { var a; }', ""],
            ["js", 'import a from "a"; { var a; }', "a 7+1,25+1"],
            ["ts", 'import a from "a"; { let a; }', ""],
            ["js", 'import a from "a"; { let a; }', ""],
            ["ts", 'import a from "a"; { function a() {} }', ""],
            ["ts", 'import a from "a"; function f(a) {}', ""],
            ["ts", 'import a from "a"; var a; var a;', ""],
            ["js", 'import a from "a"; var a; var a;', "a 7+1,30+1"],
            ["ts", 'import a from "a"; import b from "b"; let a, b;', ""],
            ["js", 'import a from "a"; import b from "b"; let a, b;', "b 26+1,45+1, a 7+1,42+1"],
            ["ts", 'import { a, b } from "a"; class a {} function b() {}', ""],
            ["js", 'import { a, b } from "a"; class a {} function b() {}', "b 12+1,46+1, b 12+1,46+1, a 9+1,32+1"],
            ["ts", 'import a from "a"; try {} catch (a) {}', ""],
            ["js", 'import a from "a"; try {} catch (a) {}', ""],
            ["ts", 'var a; import a from "a";', ""],
            ["js", 'var a; import a from "a";', "a 4+1,14+1"],
            ["ts", 'function a() {} import a from "a";', ""],
            ["js", 'function a() {} import a from "a";', "a 9+1,23+1"],
            ["ts", 'class a {} import a from "a";', ""],
            ["js", 'class a {} import a from "a";', "a 6+1,18+1"],
            ["ts", 'import * as a from "a"; import * as a from "b";', "a 12+1,36+1"],
            ["ts", 'import a, * as a from "a";', "a 7+1,15+1"],
            ["ts", "let a; let b; let a; let b;", "a 4+1,18+1, b 11+1,25+1"],
            ["js", "let a; let b; let a; let b;", "a 4+1,18+1, b 11+1,25+1"],
            ["ts", "let a; { let a; let a; } let a;", "a 13+1,20+1, a 4+1,29+1"],
            ["ts", "function f() { let a; let a; } function g() { let a; let a; }", "a 19+1,26+1, a 50+1,57+1"],
            ["ts", "let a; function f() { var a; let a; }", "a 26+1,33+1"],
            ["js", "let a; function f() { var a; let a; }", "a 26+1,33+1"],
            ["ts", "const [a, { a: b, b: a }] = [];", "a 7+1,21+1"],
            ["ts", "let a = () => { let a; let a; };", "a 20+1,27+1"],
            ["ts", "let a = function a() { let a; };", ""],
            ["js", "let a = function a() { let a; };", ""],
            ["ts", "class A { m() { let a; var a; } n() { var b; let b; } }", "a 20+1,27+1, b 42+1,49+1"],
            ["ts", "var a, a, a; let a;", "a 4+1,17+1"],
            ["ts", "let a; var a, a;", "a 4+1,11+1, a 4+1,14+1"],
            ["js", "let a; var a, a;", "a 4+1,11+1, a 4+1,14+1"],
            ["ts", "let a; for (var a, a;;) {}", "a 4+1,16+1, a 4+1,19+1"],
            ["ts", "function f(a, b) { let a, b; }", "a 11+1,23+1, b 14+1,26+1"],
            ["ts", "function f(a) { let a; let a; }", "a 11+1,20+1, a 11+1,27+1"],
            ["js", "function f(a) { let a; let a; }", "a 11+1,20+1, a 11+1,27+1"],
            ["ts", "function f({ a, b: [c] }) { const c = 1; var a; let b; }", "c 20+1,34+1"],
            ["ts", "function f(a = () => { let a; }) { var a; }", ""],
            ["ts", "(function (a) { let a; });", "a 11+1,20+1"],
            ["js", "(function (a) { let a; });", "a 11+1,20+1"],
            ["ts", "(function a(a) { let a; });", "a 12+1,21+1"],
            ["ts", "(a, b) => { const b = 1; };", "b 4+1,18+1"],
            ["ts", "function f(arguments) { let arguments; }", "arguments 11+9,28+9"],
            ["js", "function f(arguments) { let arguments; }", "arguments 11+9,28+9"],
            ["ts", "function f() { var arguments; let arguments; }", "arguments 19+9,34+9"],
            ["ts", "class A {} class A {} class A {}", "A 6+1,17+1, A 6+1,28+1"],
            ["ts", "class A {} var A; let A;", "A 6+1,15+1, A 6+1,22+1"],
            ["js", "class A {} var A; let A;", "A 6+1,15+1, A 6+1,22+1"],
            ["ts", "(class A { static { let A; var A; } });", "A 24+1,31+1"],
            ["ts", "class A { static { let a; } static { let a; } }", ""],
            ["ts", "class A { static { var a; } static { let a; } }", ""],
            ["js", "class A { static { var a; } static { let a; } }", ""],
            ["ts", "let a; a: ;", ""],
            ["ts", "label: { let label; }", ""],
            ["js", "label: { let label; }", ""],
          ];
          const short = (message: string) =>
            /^Identifier `(.*)` has already been declared$/.exec(message)?.[1] ?? message;
          const { found, diagnostics } = await withErrorsFound(rows, short, config);
          expect(found).toEqual(rows);
          for (const { labels } of diagnostics) {
            expect(labels.map(it => it.label?.replace(/^`.*` /, ""))).toEqual([
              "has already been declared here",
              "It can not be redeclared here",
            ]);
          }
        });

        // "twice" is "Duplicated export 'a'". "defaults" is TS(2528), "A module cannot have multiple default exports.".
        // "undefined" is "Export 'a' is not defined", followed in parentheses by the name from its help, "Did you mean
        // 'b'?". TypeScript files get none of the three.
        test("a JavaScript module's duplicate exports and undeclared exports are errors too", async () => {
          const rows: ErrorRow[] = [
            ["js", "export const a = 1; export const a = 2;", "twice a 13+1,33+1"],
            ["ts", "export const a = 1; export const a = 2;", "declared a 13+1,33+1"],
            ["js", "export { nope };", "undefined nope 9+4"],
            ["js", "export default 1; export default 2;", "defaults 7+7,25+7"],
            ["ts", "export default 1; export default 2;", ""],
            ["js", "const a = 1; export { a, a };", "twice a 22+1,25+1"],
            ["js", "const a = 1; export { a }; export { a };", "twice a 22+1,36+1"],
            ["ts", "const a = 1; export { a }; export { a };", ""],
            ["js", "const a = 1, b = 2; export { a as c, b as c };", "twice c 34+1,42+1"],
            ["js", "const a = 1; export { a as default }; export default 2;", "defaults 27+7,45+7"],
            ["ts", "const a = 1; export { a as default }; export default 2;", ""],
            ["js", "export { a } from 'a'; export { a } from 'b';", "twice a 9+1,32+1"],
            ["js", "export * as a from 'a'; export const a = 1;", "twice a 12+1,37+1"],
            ["ts", "export * as a from 'a'; export const a = 1;", ""],
            ["js", "export * from 'a'; export * from 'b';", ""],
            ["js", "export function f(){} export function f(){}", "twice f 16+1,38+1"],
            ["ts", "export function f(){} export function f(){}", ""],
            ["js", "export { f }; function f(){}", ""],
            ["js", "export { a }; var a;", ""],
            ["ts", "export { a }; var a;", ""],
            ["js", "export { a }; import a from 'a';", ""],
            ["js", "export { Array };", "undefined Array 9+5"],
            ["ts", "export { Array };", ""],
            ["js", "export { undefined };", "undefined undefined 9+9"],
            ["js", "export { a as b }; let a;", ""],
            ["ts", "export { a as b }; let a;", ""],
            ["js", "export { nope as x };", "undefined nope 9+4"],
            ["js", "export { nope } from 'a';", ""],
            ["ts", "export { nope } from 'a';", ""],
            ["js", "export default function f(){} export { f as default };", "defaults 7+7,44+7"],
            ["js", "const a = 1; export { a as 'x', a as 'x' };", "twice x 27+3,37+3"],
            ["ts", "const a = 1; export { a as 'x', a as 'x' };", ""],
            ["js", "export class A {} export { A };", "twice A 13+1,27+1"],
            ["js", "const a = 1; export { a, a, a };", "twice a 22+1,28+1, twice a 25+1,28+1"],
            ["ts", "const a = 1; export { a, a, a };", ""],
            ["js", "const a = 1; export { a }; export { a }; export { a };", "twice a 22+1,50+1, twice a 36+1,50+1"],
            ["js", "export default 1; export default 2; export default 3;", "defaults 7+7,25+7,43+7"],
            ["ts", "export default 1; export default 2; export default 3;", ""],
            [
              "js",
              "const a = 1, b = 2; export { a as default, b as default };",
              "twice default 34+7,48+7, defaults 34+7,48+7",
            ],
            ["js", "export { default } from 'a'; export default 1;", "defaults 36+7,9+7"],
            ["ts", "export { default } from 'a'; export default 1;", ""],
            [
              "js",
              "export { default } from 'a'; export { default } from 'b';",
              "twice default 9+7,38+7, defaults 9+7,38+7",
            ],
            ["js", "export { a as default } from 'a'; export default 1;", "defaults 41+7,14+7"],
            ["ts", "export { a as default } from 'a'; export default 1;", ""],
            ["js", "export default 1; export { default } from 'a';", "defaults 7+7,27+7"],
            ["js", "import a from 'a'; export { a as default }; export default 1;", "defaults 51+7,33+7"],
            ["ts", "import a from 'a'; export { a as default }; export default 1;", ""],
            ["js", "import * as a from 'a'; export { a as default }; export default 1;", "defaults 38+7,56+7"],
            ["js", "import { a } from 'a'; export default 1; export { a as default };", "defaults 30+7,55+7"],
            ["ts", "import { a } from 'a'; export default 1; export { a as default };", ""],
            ["js", "export * as default from 'a'; export default 1;", "defaults 37+7,12+7"],
            [
              "js",
              "export * as default from 'a'; export * as default from 'b';",
              "twice default 12+7,42+7, defaults 12+7,42+7",
            ],
            ["ts", "export * as default from 'a'; export * as default from 'b';", ""],
            ["js", "export default class A {} export default class B {}", "defaults 7+7,33+7"],
            ["js", "export default function () {} export default function () {}", "defaults 7+7,37+7"],
            ["ts", "export default function () {} export default function () {}", ""],
            ["js", "export default class {} export { x as default }; var x;", "defaults 7+7,38+7"],
            ["js", "export const [a, a] = [];", "twice a 14+1,17+1"],
            ["ts", "export const [a, a] = [];", "declared a 14+1,17+1"],
            ["js", "export const { a, b: a } = {};", "twice a 15+1,21+1"],
            ["ts", "export const { a, b: a } = {};", "declared a 15+1,21+1"],
            ["js", "export const [a] = [], { a } = {};", "twice a 14+1,25+1"],
            ["ts", "export const [a] = [], { a } = {};", "declared a 14+1,25+1"],
            ["js", "export var a; export var a;", "twice a 11+1,25+1"],
            ["js", "export let a; export { a };", "twice a 11+1,23+1"],
            ["ts", "export let a; export { a };", ""],
            ["js", "export let a, b; export { a as b };", "twice b 14+1,31+1"],
            ["js", "export function a() {} export class a {}", "twice a 16+1,36+1"],
            ["ts", "export function a() {} export class a {}", ""],
            ["js", "export const a = 1; export function a() {}", "twice a 13+1,36+1"],
            ["ts", "export const a = 1; export function a() {}", "declared a 13+1,36+1"],
            ["js", "export async function a() {} export { a };", "twice a 22+1,38+1"],
            ["ts", "export async function a() {} export { a };", ""],
            ["js", "export function* a() {} export { a };", "twice a 17+1,33+1"],
            ["js", "export { a }; { var a; }", ""],
            ["ts", "export { a }; { var a; }", ""],
            ["js", "export { a }; { let a; }", "undefined a 9+1"],
            ["js", "export { a }; if (1) { var a; }", ""],
            ["ts", "export { a }; if (1) { var a; }", ""],
            ["js", "export { a }; for (var a;;) {}", ""],
            ["js", "export { a }; for (let a;;) {}", "undefined a 9+1"],
            ["ts", "export { a }; for (let a;;) {}", ""],
            ["js", "export { a }; function f() { var a; }", "undefined a 9+1 (f)"],
            ["js", "export { a }; { function a() {} }", "undefined a 9+1"],
            ["ts", "export { a }; { function a() {} }", ""],
            ["js", "export { a }; try {} catch (a) {}", "undefined a 9+1"],
            ["js", "export { a }; class a {}", ""],
            ["ts", "export { a }; class a {}", ""],
            ["js", "export { a }; import * as a from 'a';", ""],
            ["js", "export { a }; import { b as a } from 'a';", ""],
            ["ts", "export { a }; import { b as a } from 'a';", ""],
            ["js", "export { a }; import { a as b } from 'a';", "undefined a 9+1 (b)"],
            ["js", "export { a }; (function a() {});", "undefined a 9+1"],
            ["ts", "export { a }; (function a() {});", ""],
            ["js", "export { a }; (class a {});", "undefined a 9+1"],
            ["js", "export { a }; a: ;", "undefined a 9+1"],
            ["ts", "export { a }; a: ;", ""],
            ["js", "export { a }; const { a } = {};", ""],
            ["js", "export { a }; var [[a]] = [];", ""],
            ["ts", "export { a }; var [[a]] = [];", ""],
            ["js", "export { a }; switch (1) { case 1: var a; }", ""],
            ["js", "export { a, b }; let a;", "undefined b 12+1 (a)"],
            ["js", "export { a, b };", "undefined a 9+1, undefined b 12+1"],
            ["ts", "export { a, b };", ""],
            ["js", "export { b, a }; export { c };", "undefined b 9+1, undefined a 12+1, undefined c 26+1"],
            ["js", "let abc; export { abd };", "undefined abd 18+3 (abc)"],
            ["ts", "let abc; export { abd };", ""],
            ["js", "let abc; export { ab };", "undefined ab 18+2 (abc)"],
            ["js", "let abc, abd; export { abe };", "undefined abe 23+3 (abc)"],
            ["ts", "let abc, abd; export { abe };", ""],
            ["js", "let abd, abc; export { abe };", "undefined abe 23+3 (abc)"],
            ["js", "let abc; export { xyz };", "undefined xyz 18+3"],
            ["ts", "let abc; export { xyz };", ""],
            ["js", "let abcdef; export { abcd };", "undefined abcd 21+4 (abcdef)"],
            ["js", "let abcdef; export { abc };", "undefined abc 21+3"],
            ["ts", "let abcdef; export { abc };", ""],
            ["js", "function foo() {} export { fooo };", "undefined fooo 27+4 (foo)"],
            ["js", "import foo from 'a'; export { fo };", "undefined fo 30+2 (foo)"],
            ["ts", "import foo from 'a'; export { fo };", ""],
            ["js", "let a; export { b };", "undefined b 16+1 (a)"],
            ["js", "let aa; export { bb };", "undefined bb 17+2 (aa)"],
            ["ts", "let aa; export { bb };", ""],
            ["js", "let aaa; export { abb };", "undefined abb 18+3 (aaa)"],
            ["js", "class Foo {} export { foo };", "undefined foo 22+3 (Foo)"],
            ["ts", "class Foo {} export { foo };", ""],
            ["js", "let \\u0061bc; export { abd };", "undefined abd 23+3 (abc)"],
            ["js", "let é; export { e };", "undefined e 17+1 (é)"],
            ["ts", "let é; export { e };", ""],
            ["js", "export { a as b, nope }; let a; export { a as b };", "twice b 14+1,46+1"],
            ["js", "export { nope }; export default 1; export default 2;", "defaults 24+7,42+7"],
            ["ts", "export { nope }; export default 1; export default 2;", ""],
            ["js", "export { nope }; let a; let a;", "declared a 21+1,28+1, undefined nope 9+4"],
            ["ts", "export { nope }; let a; let a;", "declared a 21+1,28+1"],
            ["js", "let a; let a; export { a, a };", "twice a 23+1,26+1"],
            ["ts", "let a; let a; export { a, a };", "declared a 4+1,11+1"],
            ["js", "export { eval };", "undefined eval 9+4"],
            ["js", "export { arguments };", "undefined arguments 9+9"],
            ["ts", "export { arguments };", ""],
            ["js", "export { a as 'b' }; let a;", ""],
            ["js", "export {};", ""],
            ["ts", "export {};", ""],
            ["js", "export { };", ""],
            ["js", "export * as a from 'a'; export * as a from 'b';", "twice a 12+1,36+1"],
            ["ts", "export * as a from 'a'; export * as a from 'b';", ""],
            ["js", "export * as 'a' from 'a'; export const a = 1;", "twice a 12+3,39+1"],
            ["js", "export { a as b } from 'a'; export { c as b } from 'c';", "twice b 14+1,42+1"],
            ["ts", "export { a as b } from 'a'; export { c as b } from 'c';", ""],
            ["js", "export { a } from 'a'; let a; export { a };", "twice a 9+1,39+1"],
            ["ts", "function f() { export { a }; }", ""],
            ["js", "export { a }; export { a as b }; let a;", ""],
            ["ts", "export { a }; export { a as b }; let a;", ""],
            ["js", "export { x as a, y as b, x as c }; let x, y;", ""],
            ["js", "let a; export { a as default, a as b };", ""],
            ["ts", "let a; export { a as default, a as b };", ""],
            ["js", "export default a; let a;", ""],
            ["js", "export default nope;", ""],
            ["ts", "export default nope;", ""],
            ["js", "export default (nope);", ""],
          ];
          const short = (message: string) =>
            message
              .replace(/^Duplicated export '(.*)'$/, "twice $1")
              .replace(/^A module cannot have multiple default exports\.$/, "defaults")
              .replace(/^Export '(.*)' is not defined$/, "undefined $1")
              .replace(/^Identifier `(.*)` has already been declared$/, "declared $1");
          const { found, diagnostics } = await withErrorsFound(rows, short, config);
          const helps = (text: string) => text.replace(/ \([^)]*\)/g, "");
          expect(found).toEqual(rows.map(([extension, code, errors]): ErrorRow => [extension, code, helps(errors)]));
          const suggested = diagnostics.filter(it => it.help).map(it => `${it.message} ${it.help}`);
          expect(suggested.sort()).toEqual(
            rows
              .flatMap(([, , errors]) => [...errors.matchAll(/undefined (\S+) \S+ \(([^)]*)\)/g)])
              .map(([, name, other]) => `Export '${name}' is not defined Did you mean '${other}'?`)
              .sort(),
          );
        });
      });

      // oxlint 1.87.0 prints "Identifier `a` has already been declared" at the first of the two. The parser sees the
      // names anyway, so it flags the files that may have such a parameter list, and only those files are checked.
      test.each([
        ["a.ts", "export class A {\n  foo(a, a) {}\n}", "a.ts:2:7"],
        ["a.ts", "export {};\nfunction f(b, b) {}", "a.ts:2:12"],
        ["a.js", '"use strict";\n(function (a, b, a) {});', "a.js:2:12"],
        ["a.js", '(function (a, b, a) { "use strict"; });', "a.js:1:12"],
        ["a.js", "(function (a, b, a) {});\nexport {};", "a.js:1:12"],
        ["a.js", "((a, a) => 1);", "a.js:1:3"],
        ["a.js", "function f(a, [a]) {}", "a.js:1:12"],
        ["a.js", "class A { b = function (a, a) {} }", "a.js:1:25"],
        ["a.ts", "type A = (a: number, a: number) => void;", "a.ts:1:11"],
        ["a.ts", "declare function f(a: number, a: number): void;\nexport {};", "a.ts:1:20"],
      ])(
        "code that OXC rejects is a parsing error: two parameters with the same name: %s: %j",
        async (name, code, position) => {
          const { stdout, exitCode } = await lint({ ".oxlintrc.json": quiet, [name]: code + "\n" }, ["-f", "unix"]);
          expect(stdout).toContain(`${position}: Identifier`);
          expect(exitCode).toBe(1);
        },
      );

      test.each([
        // Ambient declarations.
        ["a.ts", "declare const a: string;"],
        ["a.d.ts", "export const a: string;"],
        ["a.ts", "declare function f(package: string): void;\nexport {};"],
        // A file without `import` or `export` is a script, which isn't strict.
        ["a.ts", "type A = (...arguments: any[]) => void;"],
        ["a.ts", "let = 1;"],
        ["a.js", "function f() { await (1); }"],
        ["a.tsx", "if (f) function f() {}"],
        ["a.js", "(function (a, b, a) {});"],
        ["a.cjs", "(function (a, a) {});"],
        ["a.ts", "declare function f(a: number, a: number): void;"],
        ["a.ts", "function f(a: (a: number) => void, b = (a: number) => a) {}\nexport {};"],
        // Syntax that acorn doesn't support, or that typescript-estree throws on.
        ["a.ts", "class A { accessor b = 1 }"],
        ["a.js", "class A { accessor b = 1 }"],
        ["a.js", "@d class A {}"],
        ["a.ts", "let a!: string;"],
        ["a.ts", "for (const a in b);"],
        ["a.js", "for (const a of b);"],
      ])("code that OXC accepts is linted: %s: %j", async (name, code) => {
        const { stdout, exitCode } = await lint({ ".oxlintrc.json": quiet, [name]: code + "\n" }, ["-f", "unix"]);
        expect(stdout).not.toContain("[Error]");
        expect(exitCode).toBe(0);
      });

      test("--fix makes one pass, and reports the remaining problems at their positions before the fix", async () => {
        const result = await lint(
          {
            ".oxlintrc.json": JSON.stringify({
              categories: { correctness: "off" },
              jsPlugins: ["./plugin.js"],
              rules: { "p/r": "error" },
            }),
            "plugin.js": `export default {
              meta: { name: "p" },
              rules: {
                r: {
                  meta: { fixable: "code" },
                  create: context => ({
                    Identifier(node) {
                      const to = { a: "longer", longer: "c" }[node.name];
                      if (to) context.report({ node, message: "m", fix: fixer => fixer.replaceText(node, to) });
                      if (node.name === "stays") context.report({ node, message: "it stays" });
                    },
                  }),
                },
              },
            };`,
            "a.js": "a; stays;\n",
          },
          ["--fix", "-f", "json", "a.js"],
          { reads: ["a.js"] },
        );
        expect(result.files["a.js"]).toBe("longer; stays;\n");
        const { diagnostics } = JSON.parse(result.raw);
        expect(diagnostics.map((it: any) => [it.message, it.labels[0].span])).toEqual([
          ["it stays", { offset: 3, length: 5, line: 1, column: 4 }],
        ]);
        expect(result.exitCode).toBe(1);
      });

      test("--fix applies the fixes of a rule that looks at several files", async () => {
        const result = await lint(
          {
            ".oxlintrc.json": JSON.stringify({
              categories: { correctness: "off" },
              plugins: ["import"],
              rules: { "import/no-duplicates": "error", "no-var": "error" },
            }),
            "a.js": "import {a} from './foo';\nimport {c} from './foo';\nvar x = a + c;\nexport { x };\n",
            "foo.js": "export const a = 1, c = 2;\n",
          },
          ["--fix", "-f", "unix"],
          { reads: ["a.js"] },
        );
        expect(result.files["a.js"]).toStartWith("import {a,c} from './foo';\n");
        expect(result.stdout).not.toContain("no-duplicates");
      });

      test(
        "--fix, --fix-suggestions, --fix-dangerously and --quiet apply the same fixes as oxlint's flags",
        async () => {
          const files = {
            ".oxlintrc.json": JSON.stringify({
              categories: { correctness: "off" },
              jsPlugins: ["./plugin.js"],
              rules: { "p/r": "warn" },
            }),
            "plugin.js": `export default {
            meta: { name: "p" },
            rules: {
              r: {
                meta: { fixable: "code", hasSuggestions: true },
                create: context => ({
                  Identifier(node) {
                    const fix = fixer => fixer.replaceText(node, "done");
                    if (node.name === "fixed") context.report({ node, message: "m", fix });
                    if (node.name === "suggested") context.report({ node, message: "m", suggest: [{ desc: "d", fix }] });
                  },
                }),
              },
            },
          };`,
            "a.js": "fixed; suggested;\n",
          };
          const after = async (...flags: string[]) =>
            (await lint(files, [...flags, "a.js"], { reads: ["a.js"] })).files["a.js"];
          expect(await after("--fix")).toBe("done; suggested;\n");
          expect(await after("--fix", "--quiet")).toBe("done; suggested;\n");
          // oxlint 1.87 applies a JS plugin's fixes under any of the three flags.
          expect(await after("--fix-suggestions")).toBe("done; done;\n");
          expect(await after("--fix", "--fix-suggestions")).toBe("done; done;\n");
          expect(await after("--fix-dangerously")).toBe("done; done;\n");
        },
        isDebug || isASAN ? 120_000 : 30_000,
      );

      // oxlint 1.87 removes it with --fix, but then the function no longer yields to its caller.
      test("only --fix-dangerously removes an await that unicorn/no-unnecessary-await reports", async () => {
        const code = "async function worker() {\n  await null;\n  const retries = await 3;\n  return retries;\n}\n";
        const files = { ".oxlintrc.json": "{}", "a.js": code };
        for (const flags of [["--fix"], ["--fix-suggestions"], ["--fix", "--fix-suggestions"]]) {
          const result = await lint(files, [...flags, "a.js"], { reads: ["a.js"] });
          expect(result.files["a.js"]).toBe(code);
          expect(result.stdout).toContain("no-unnecessary-await");
        }
        const result = await lint(files, ["--fix-dangerously", "a.js"], { reads: ["a.js"] });
        expect(result.files["a.js"]).toBe(
          "async function worker() {\n  null;\n  const retries = 3;\n  return retries;\n}\n",
        );
        expect(result.stdout).not.toContain("no-unnecessary-await");
      });

      // This is what oxlint 1.87 writes.
      describe("an unused disable comment is removed only from a .vue file's scripts, and there by every fix flag", () => {
        const rules = { "no-debugger": "error", "no-console": "error", "no-var": "error", "no-alert": "error" };
        const options = { reportUnusedDisableDirectives: "error" };
        const files = {
          ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, options, rules }),
          "a.js":
            "// oxlint-disable-next-line no-console\nfoo();\n/* oxlint-disable no-alert */\nvar x = 1; x;\n// oxlint-disable-next-line no-console, no-debugger\ndebugger;\n",
          "a.vue":
            "<script>\n// oxlint-disable-next-line no-console\nfoo();\n/* oxlint-disable no-alert */\nvar x = 1; x;\n// oxlint-disable-next-line no-console, no-debugger\ndebugger;\n</script>\n",
        };
        test.each([
          [
            "a.js",
            "--fix",
            "// oxlint-disable-next-line no-console\nfoo();\n/* oxlint-disable no-alert */\nconst x = 1; x;\n// oxlint-disable-next-line no-console, no-debugger\ndebugger;\n",
          ],
          [
            "a.js",
            "--fix-suggestions",
            "// oxlint-disable-next-line no-console\nfoo();\n/* oxlint-disable no-alert */\nvar x = 1; x;\n// oxlint-disable-next-line no-console, no-debugger\ndebugger;\n",
          ],
          [
            "a.js",
            "--fix-dangerously",
            "// oxlint-disable-next-line no-console\nfoo();\n/* oxlint-disable no-alert */\nconst x = 1; x;\n// oxlint-disable-next-line no-console, no-debugger\ndebugger;\n",
          ],
          [
            "a.vue",
            "--fix",
            "<script>\nfoo();\nvar x = 1; x;\n// oxlint-disable-next-line no-debugger\ndebugger;\n</script>\n",
          ],
          [
            "a.vue",
            "--fix-suggestions",
            "<script>\nfoo();\nvar x = 1; x;\n// oxlint-disable-next-line no-debugger\ndebugger;\n</script>\n",
          ],
          [
            "a.vue",
            "--fix-dangerously",
            "<script>\nfoo();\nvar x = 1; x;\n// oxlint-disable-next-line no-debugger\ndebugger;\n</script>\n",
          ],
        ])("%s %s", async (name, flag, expected) => {
          expect((await lint(files, [flag, name], { reads: [name] })).files).toEqual({ [name]: expected });
        });
      });

      // This is what oxlint 1.87 writes, whatever order the config lists the rules in.
      test("of two fixes with the same range, --fix applies the one from the rule that oxlint runs first", async () => {
        const rules = { "unicorn/numeric-separators-style": "error", "unicorn/number-literal-case": "error" };
        const oxlintrc = JSON.stringify({ plugins: ["unicorn"], categories: { correctness: "off" }, rules });
        const files = { ".oxlintrc.json": oxlintrc, "a.js": "a = 0xabcdef12;\n" };
        expect((await lint(files, ["--fix", "a.js"], { reads: ["a.js"] })).files).toEqual({
          "a.js": "a = 0xABCDEF12;\n",
        });
      });

      // This is what oxlint 1.87 writes. One rule replaces the whole declaration and reprints it (`'a';`). The other
      // only replaces the keyword.
      test("of two fixes that start at the same position, --fix applies the shorter one", async () => {
        const rules = {
          "import/consistent-type-specifier-style": "error",
          "typescript/no-import-type-side-effects": "error",
        };
        const oxlintrc = JSON.stringify({
          plugins: ["import", "typescript"],
          categories: { correctness: "off" },
          rules,
        });
        const files = { ".oxlintrc.json": oxlintrc, "a.ts": 'import { type A } from "a"\nexport type B = A;\n' };
        expect((await lint(files, ["--fix", "a.ts"], { reads: ["a.ts"] })).files).toEqual({
          "a.ts": 'import type { A } from "a"\nexport type B = A;\n',
        });
      });

      // oxlint 1.87 with tsgolint 7.0 changes nothing.
      test("no fix flag applies a suggestion that typescript-eslint's rule has and oxlint's doesn't", async () => {
        const rules = { "typescript/strict-boolean-expressions": "error", "typescript/strict-void-return": "error" };
        const text =
          "declare const a: string | null;\nif (a) {}\ndeclare function f(cb: () => void): void;\nf(async () => {});\nexport {};\n";
        const files = {
          ".oxlintrc.json": JSON.stringify({ plugins: ["typescript"], categories: { correctness: "off" }, rules }),
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] } }),
          "a.ts": text,
        };
        for (const flags of [["--fix"], ["--fix-suggestions"], ["--fix", "--fix-suggestions"], ["--fix-dangerously"]]) {
          const result = await lint(files, ["--type-aware", ...flags, "a.ts"], { reads: ["a.ts"] });
          expect(result.files).toEqual({ "a.ts": text });
          expect(result.exitCode).toBe(1);
        }
      });

      // This is what oxlint 1.87 writes.
      test('only --fix-dangerously applies a fix that oxlint marks as dangerous: operator-assignment with "never"', async () => {
        const after = async (mode: string, ...flags: string[]) => {
          const rules = { "operator-assignment": ["error", mode] };
          const oxlintrc = JSON.stringify({ plugins: [], categories: { correctness: "off" }, rules });
          const files = { ".oxlintrc.json": oxlintrc, "a.js": "x += y;\nx = x + y;\n" };
          return (await lint(files, [...flags, "a.js"], { reads: ["a.js"] })).files["a.js"];
        };
        expect(await after("never", "--fix")).toBe("x += y;\nx = x + y;\n");
        expect(await after("never", "--fix", "--fix-suggestions")).toBe("x += y;\nx = x + y;\n");
        expect(await after("never", "--fix-dangerously")).toBe("x = x + y;\nx = x + y;\n");
        expect(await after("always", "--fix")).toBe("x += y;\nx += y;\n");
      });

      const rc = (more: object = {}) =>
        JSON.stringify({
          categories: { correctness: "off" },
          rules: { "no-debugger": "error", eqeqeq: "warn" },
          ...more,
        });
      const files = {
        ".oxlintrc.json": rc(),
        "a.js": "debugger;\nif (é == b) {}\n",
        "src/b.ts": "export const b = 1;\n",
      };

      test("-f json prints oxlint's format: offsets and columns in bytes, rules as plugin(rule)", async () => {
        const { raw, exitCode } = await lint(files, ["-f", "json", "--threads", "2"]);
        const { start_time, ...report } = JSON.parse(raw);
        expect(report).toEqual({
          diagnostics: [
            {
              message: "`debugger` statement is not allowed",
              code: "eslint(no-debugger)",
              severity: "error",
              url: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-debugger.html",
              help: "Remove the debugger statement",
              filename: "a.js",
              labels: [{ span: { offset: 0, length: 9, line: 1, column: 1 } }],
            },
            {
              message: "Expected === and instead saw ==",
              code: "eslint(eqeqeq)",
              severity: "warning",
              url: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/eqeqeq.html",
              help: "Prefer === operator",
              filename: "a.js",
              labels: [{ span: { offset: 17, length: 2, line: 2, column: 8 } }],
            },
          ],
          number_of_files: 2,
          number_of_rules: 2,
          threads_count: 2,
        });
        expect(start_time).toBeNumber();
        expect(exitCode).toBe(1);
      });

      // The help that oxlint prints with a message is only computed when the message is printed with its code, by
      // linting the file's text again.
      describe("a problem's help", () => {
        const rules = { "no-underscore-dangle": "error", "no-var": "error" };
        const help = "note: Remove the dangling '_' or add `_a` to the 'allow' configuration.\n";
        const print = async (text: string, flags: string[], stdin?: string) => {
          const files = { ".oxlintrc.json": rc({ rules }), "a.js": text };
          return await lint(files, ["-f", "default", ...flags], { env: { NO_COLOR: "1" }, reads: ["a.js"], stdin });
        };
        const times = (raw: string) => raw.split(help).length - 1;

        test("is printed however many problems there are", async () => {
          const [few, many, all] = await Promise.all([
            print("{ let _a; }\n".repeat(3), ["a.js"]),
            print("{ let _a; }\n".repeat(60), ["a.js"]),
            print("{ let _a; }\n".repeat(60), ["--all", "a.js"]),
          ]);
          expect([few, many, all].map(it => times(it.raw))).toEqual([3, 1, 60]);
          // The one problem that's printed for the whole group looks like the first one with --all.
          const first = (raw: string) => raw.slice(0, raw.indexOf(help) + help.length);
          expect(first(many.raw)).toBe(first(all.raw));
        });

        test("is computed from the text that was linted, even though --fix has changed the file since", async () => {
          const { raw, files } = await print("var _a;\n", ["--fix", "a.js"]);
          expect(files["a.js"]).toBe("let _a;\n");
          expect(times(raw)).toBe(1);
        });

        test("is printed for text from standard input", async () => {
          const { raw } = await print("", ["--stdin", "--stdin-filename", "b.js"], "let _a;\n");
          expect(times(raw)).toBe(1);
        });
      });

      test("unix, stylish, github and agent print oxlint's formats: paths relative to the working directory, columns in bytes, rules as plugin(rule)", async () => {
        const [json, unix, stylish, github, agent] = await Promise.all(
          ["json", "unix", "stylish", "github", "agent"].map(format =>
            lint(files, ["-f", format, "--threads", "2"], { env: { NO_COLOR: "1" } }),
          ),
        );
        const [first, second] = JSON.parse(json.raw).diagnostics;
        const help = (it: { help?: string }) => (it.help === undefined ? "" : ` help: ${it.help}`);
        expect(unix.raw).toBe(
          `a.js:1:1: ${first.message} [Error/eslint(no-debugger)]\n` +
            `a.js:2:8: ${second.message} [Warning/eslint(eqeqeq)]\n` +
            "\n2 problems\n",
        );
        expect(stylish.stdout).toBe(
          "<dir>/a.js\n" +
            `  1:1  error  ${first.message}  eslint(no-debugger)\n` +
            `  2:8  warning  ${second.message}  eslint(eqeqeq)\n` +
            "\n✖ 2 problems (1 error, 1 warning)",
        );
        expect(github.raw.replace(/in \d+ms|in [\d.]+s/, "in 1ms")).toBe(
          `::error file=a.js,line=1,endLine=1,col=1,endColumn=10,title=eslint(no-debugger)::a.js:1:1: ${first.message}\n` +
            `::warning file=a.js,line=2,endLine=2,col=8,endColumn=10,title=eslint(eqeqeq)::a.js:2:8: ${second.message}\n` +
            "\nFound 1 warning and 1 error.\n" +
            "Finished in 1ms on 2 files with 2 rules using 2 threads.\n",
        );
        expect(agent.raw).toBe(
          `a.js:1:1: error eslint(no-debugger): ${first.message}${help(first)}\n` +
            `a.js:2:8: warning eslint(eqeqeq): ${second.message}${help(second)}\n`,
        );
        expect([unix, stylish, github, agent].map(it => [it.stderr, it.exitCode])).toEqual(
          Array.from({ length: 4 }, () => ["", 1]),
        );
      });

      test("a problem without a location is printed with its message and severity", async () => {
        const stale = { "oxlint-suppressions.json": JSON.stringify({ "a.js": { "no-debugger": { count: 2 } } }) };
        const text = "There are suppressions that do not occur anymore.";
        const print = async (format: string) => (await lint({ ...files, ...stale }, ["--quiet", "-f", format])).raw;
        expect(await print("unix")).toBe(`:0:0: ${text} [Error]\n\n1 problem\n`);
        expect(await print("checkstyle")).toContain(
          `<error line="0" column="0" severity="error" message="${text}" source="" />`,
        );
        expect(await print("junit")).toContain(`<error message="${text}">line 0, column 0, ${text}</error>`);
        // Same as oxlint 1.87: the filename is empty.
        expect(await print("json")).toContain(
          `{"message": "${text}","severity": "error","help": "Run \`oxlint --prune-suppressions\` to remove unused suppressions.","filename": "","labels": []}`,
        );
      });

      // Same as oxlint 1.87. ESLint doesn't count the mark as a column.
      test("a report about the whole file is at offset 0, before a byte order mark, and every other report is after it", async () => {
        const project = {
          ".oxlintrc.json": rc({
            plugins: ["unicorn", "import", "react"],
            rules: {
              "no-debugger": "error",
              "unicode-bom": "error",
              "unicorn/filename-case": "error",
              "import/unambiguous": "error",
              "react/jsx-filename-extension": ["error", { allow: "as-needed" }],
            },
          }),
          "Bad_Name.jsx": "\uFEFFdebugger;\n",
        };
        const { diagnostics } = JSON.parse((await lint(project, ["-f", "json"])).raw);
        expect(
          Object.fromEntries(diagnostics.map((it: any) => [it.code, Object.values(it.labels[0].span).join(" ")])),
        ).toEqual({
          "eslint(no-debugger)": "3 9 1 4",
          "eslint(unicode-bom)": "0 0 1 1",
          "import(unambiguous)": "0 0 1 1",
          "react(jsx-filename-extension)": "0 0 1 1",
          "unicorn(filename-case)": "0 0 1 1",
        });
      });

      test("number_of_rules counts rules that an override turns on but not type-aware rules, and is null with a nested config", async () => {
        const count = async (more: Record<string, string>, ...flags: string[]) =>
          JSON.parse((await lint({ ...files, ...more }, ["-f", "json", ...flags])).raw).number_of_rules;
        const overrides = [
          { files: ["*.ts"], rules: { "no-var": "warn", "no-debugger": "off" } },
          { files: ["*.nothing"], rules: { "no-empty": "error", "no-eval": "off" } },
        ];
        const typed = { rules: { "no-debugger": "error", "typescript/no-floating-promises": "error" } };
        expect({
          overrides: await count({ ".oxlintrc.json": rc({ overrides }) }),
          typed: await count({ ".oxlintrc.json": rc(typed) }),
          nested: await count({ "src/.oxlintrc.json": rc() }),
          notNested: await count({ "src/.oxlintrc.json": rc() }, "--disable-nested-config"),
        }).toEqual({ overrides: 4, typed: 1, nested: null, notNested: 2 });
      });

      test("prints everything to stdout and nothing to stderr", async () => {
        const warns = { ".oxlintrc.json": rc(), "a.js": "if (a == b) {}\n" };
        const stale = { "oxlint-suppressions.json": JSON.stringify({ "a.js": { "no-debugger": { count: 2 } } }) };
        const runs = {
          plain: lint(files, []),
          silent: lint(files, ["--silent"]),
          limited: lint(files, ["--max-warnings", "0"]),
          clean: lint(files, ["src"]),
          quiet: lint(warns, ["--quiet"]),
          denied: lint(warns, ["--quiet", "--deny-warnings"]),
          none: lint(files, ["nothing.js"]),
          tolerated: lint(files, ["--no-error-on-unmatched-pattern", "nothing.js"]),
          badConfig: lint({ ...files, ".oxlintrc.json": "{" }, []),
          unpruned: lint({ ...files, ...stale }, ["--quiet"]),
          unprunedForGitlab: lint({ ...files, ...stale }, ["--quiet", "-f", "gitlab"]),
        };
        const results = Object.fromEntries(
          await Promise.all(Object.entries(runs).map(async ([name, run]) => [name, await run] as const)),
        );
        expect(Object.values(results).map(it => it.stderr)).toEqual(Object.values(results).map(() => ""));
        expect(results.plain.stdout).toEndWith("\n\nLinted 2 files");
        expect(results.silent.stdout).toBe("Linted 2 files");
        expect(results.limited.stdout).toEndWith("\n\nerror: Found too many warnings (maximum: 0).\nLinted 2 files");
        expect(results.clean.stdout).toBe("✓ No problems in 1 file");
        expect(results.quiet.stdout).toBe("Linted 1 file");
        expect(results.denied.stdout).toBe("Linted 1 file");
        expect(results.none.stdout).toBe("error: No files found to lint. Please check your paths and ignore patterns.");
        expect(results.tolerated.stdout).toBe("✓ No problems in 0 files");
        expect(results.badConfig.stdout).toStartWith("error: ");
        expect(results.unpruned.stdout).toBe(
          "error: There are suppressions that do not occur anymore.\n\n" +
            "note: Run `oxlint --prune-suppressions` to remove unused suppressions.\n\nLinted 2 files",
        );
        // oxlint prints neither the message nor the severity of a problem without a location. The fingerprint is Rust's
        // `DefaultHasher` of the lines, the path, the message and the severity.
        expect(JSON.parse(results.unprunedForGitlab.raw)).toEqual([
          {
            description: "There are suppressions that do not occur anymore.",
            check_name: "",
            fingerprint: "a19b313047657a87",
            severity: "critical",
            location: { path: "", lines: { begin: 0, end: 0 } },
          },
        ]);
        expect(Object.fromEntries(Object.entries(results).map(([name, it]) => [name, it.exitCode]))).toEqual({
          plain: 1,
          silent: 1,
          limited: 1,
          clean: 0,
          quiet: 0,
          denied: 1,
          none: 1,
          tolerated: 0,
          badConfig: 1,
          unpruned: 1,
          unprunedForGitlab: 1,
        });
      });

      test("without --format, the variables that tell oxlint an agent is running it select the `agent` format, ahead of GITHUB_ACTIONS", async () => {
        const run = (env: Record<string, string | undefined>) => lint(files, [], { env: { AGENT: undefined, ...env } });
        const [agent, detected, both, off, github] = await Promise.all([
          lint(files, ["-f", "agent"]),
          run({ AI_AGENT: "something" }),
          run({ CURSOR_AGENT: "0", GITHUB_ACTIONS: "true" }),
          run({ AI_AGENT: "something", AGENT: "0", GITHUB_ACTIONS: "true" }),
          lint(files, ["-f", "github"]),
        ]);
        const first = (it: { raw: string }) => it.raw.split("\n")[0];
        expect([detected.raw, both.raw]).toEqual([agent.raw, agent.raw]);
        expect(first(off)).toBe(first(github));
      });

      test("oxlint-suppressions.json uses oxlint's rule names", async () => {
        const project = {
          ".oxlintrc.json": JSON.stringify({
            categories: { correctness: "off" },
            plugins: ["typescript", "node", "nextjs"],
            rules: {
              "no-console": "error",
              "typescript/no-explicit-any": "error",
              "node/no-new-require": "error",
              "nextjs/no-img-element": "error",
            },
          }),
          "a.tsx": 'console.log(1 as any);\nnew require("x");\n<img src="a" />;\n',
        };
        // This is what oxlint 1.87 writes with --suppress-all.
        const names = ["next/no-img-element", "no-console", "node/no-new-require", "typescript/no-explicit-any"];
        const written = Object.fromEntries(names.map(name => [name, { count: 1 }]));
        const suppressed = await lint(
          { ...project, "oxlint-suppressions.json": JSON.stringify({ "a.tsx": written }) },
          ["-f", "json"],
        );
        expect(JSON.parse(suppressed.raw).diagnostics).toEqual([]);
        expect(suppressed.exitCode).toBe(0);
        using dir = tempDir("bun-lint-suppressions", project);
        await using proc = spawn({
          cmd: [...command, "--suppress-all", "-f", "json"],
          env,
          cwd: String(dir),
          stdout: "ignore",
          stderr: "ignore",
        });
        expect(await proc.exited).toBe(0);
        expect(await Bun.file(join(String(dir), "oxlint-suppressions.json")).json()).toEqual({ "a.tsx": written });
      });

      test("with --silent, or with no file to lint, each format prints what oxlint's prints", async () => {
        const formats = ["unix", "checkstyle", "junit", "gitlab", "sarif", "json"];
        const [silent, none] = await Promise.all(
          [["--silent"], ["nothing.js"]].map(flags =>
            Promise.all(formats.map(format => lint(files, ["-f", format, ...flags]))),
          ),
        );
        const line = "No files found to lint. Please check your paths and ignore patterns.\n";
        const [unix, checkstyle, junit, gitlab, sarif, json] = silent.map(it => it.raw);
        expect(unix).toBe("");
        expect(checkstyle).toBe('<?xml version="1.0" encoding="utf-8"?><checkstyle version="4.3"></checkstyle>\n');
        expect(junit).toBe(
          '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="Oxlint" tests="0" failures="0" errors="0">\n\n</testsuites>\n',
        );
        expect(gitlab).toBe("[]");
        expect(JSON.parse(sarif).runs[0].results).toEqual([]);
        expect(JSON.parse(json).diagnostics).toEqual([]);
        expect(none.slice(0, 5).map(it => it.raw)).toEqual(Array.from({ length: 5 }, () => line));
        expect(none[5].raw).toStartWith(line + '{ "diagnostics": [],\n');
        expect([...silent, ...none].map(it => [it.stderr, it.exitCode])).toEqual(
          Array.from({ length: 12 }, () => ["", 1]),
        );
      });

      test("--rules -f json lists every rule once, with oxlint's fields", async () => {
        const { raw, exitCode } = await lint(files, ["--rules", "-f", "json"]);
        const rules = JSON.parse(raw);
        const find = (scope: string, value: string) =>
          rules.find((it: any) => it.scope === scope && it.value === value);
        expect(find("eslint", "no-debugger")).toMatchObject({
          scope: "eslint",
          value: "no-debugger",
          category: "correctness",
          type_aware: false,
          fix: "none",
          default: true,
          docs_url: "https://bun.com/docs/lint/rules/eslint/no-debugger",
        });
        expect(find("typescript", "no-floating-promises").type_aware).toBe(true);
        // Each rule is listed once. The React Compiler also has a `react-hooks/purity` rule, which has suggestions.
        // oxlint's has none.
        expect(new Set(rules.map((it: any) => `${it.scope}/${it.value}`)).size).toBe(rules.length);
        expect(rules.filter((it: any) => it.value === "purity").map((it: any) => [it.scope, it.fix])).toEqual([
          ["react", "none"],
        ]);
        // The deprecated formatting rules aren't built in.
        expect([find("eslint", "semi"), find("react", "jsx-space-before-closing")]).toEqual([undefined, undefined]);
        expect(exitCode).toBe(0);
      });

      test("checkstyle, junit, gitlab and sarif print oxlint's formats", async () => {
        const [checkstyle, junit, gitlab, sarif] = await Promise.all(
          ["checkstyle", "junit", "gitlab", "sarif"].map(format => lint(files, ["-f", format, "a.js"])),
        );
        expect(checkstyle.stdout).toMatchInlineSnapshot(
          `"<?xml version="1.0" encoding="utf-8"?><checkstyle version="4.3"><file name="a.js"><error line="1" column="1" severity="error" message="\`debugger\` statement is not allowed" source="eslint(no-debugger)" /><error line="2" column="8" severity="warning" message="Expected === and instead saw ==" source="eslint(eqeqeq)" /></file></checkstyle>"`,
        );
        expect(junit.stdout).toMatchInlineSnapshot(`
          "<?xml version="1.0" encoding="UTF-8"?>
          <testsuites name="Oxlint" tests="2" failures="1" errors="1">
              <testsuite name="a.js" tests="2" disabled="0" errors="1" failures="1">
                  <testcase name="eslint(no-debugger)">
                      <error message="\`debugger\` statement is not allowed">line 1, column 1, \`debugger\` statement is not allowed</error>
                  </testcase>
                  <testcase name="eslint(eqeqeq)">
                      <failure message="Expected === and instead saw ==">line 2, column 8, Expected === and instead saw ==</failure>
                  </testcase>
              </testsuite>
          </testsuites>"
        `);
        expect(gitlab.raw.endsWith("]")).toBe(true);
        expect(JSON.parse(gitlab.raw).map(({ fingerprint, ...it }: any) => it)).toEqual([
          {
            description: "`debugger` statement is not allowed",
            check_name: "eslint(no-debugger)",
            severity: "critical",
            location: { path: "a.js", lines: { begin: 1, end: 1 } },
          },
          {
            description: "Expected === and instead saw ==",
            check_name: "eslint(eqeqeq)",
            severity: "major",
            location: { path: "a.js", lines: { begin: 2, end: 2 } },
          },
        ]);
        expect(sarif.raw.endsWith("}")).toBe(true);
        const run = JSON.parse(sarif.raw).runs[0];
        expect(run.tool.driver).toEqual({
          name: "oxlint",
          version: "1.87.0",
          semanticVersion: "1.87.0",
          informationUri: "https://oxc.rs/docs/guide/usage/linter.html",
          rules: [
            {
              id: "eslint(no-debugger)",
              name: "no-debugger",
              helpUri: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-debugger.html",
              properties: { category: "correctness", plugin: "eslint", fix: "fixable_suggestion" },
            },
            {
              id: "eslint(eqeqeq)",
              name: "eqeqeq",
              helpUri: "https://oxc.rs/docs/guide/usage/linter/rules/eslint/eqeqeq.html",
              properties: { category: "pedantic", plugin: "eslint", fix: "conditional_dangerous_fix" },
            },
          ],
        });
        expect(run.artifacts).toEqual([{ location: { uri: "a.js" } }]);
        expect(run.columnKind).toBe("unicodeCodePoints");
        expect(
          run.results.map((it: any) => [it.ruleId, it.ruleIndex, it.level, it.locations[0].physicalLocation.region]),
        ).toEqual([
          ["eslint(no-debugger)", 0, "error", { startLine: 1, startColumn: 1, endLine: 1, endColumn: 10 }],
          ["eslint(eqeqeq)", 1, "warning", { startLine: 2, startColumn: 8, endLine: 2, endColumn: 10 }],
        ]);
      });

      test("an argument that matches nothing isn't an error, but finding no file at all exits with 1", async () => {
        const [some, none, tolerated] = await Promise.all([
          lint(files, ["-f", "unix", "nothing.js", "src/b.ts"]),
          lint(files, ["nothing.js"]),
          lint(files, ["--no-error-on-unmatched-pattern", "nothing.js"]),
        ]);
        expect({ some: some.exitCode, none: none.exitCode, tolerated: tolerated.exitCode }).toEqual({
          some: 0,
          none: 1,
          tolerated: 0,
        });
        expect(none.stdout).toContain("No files found to lint. Please check your paths and ignore patterns.");
      });

      test("the config's `options` can set denyWarnings and maxWarnings", async () => {
        const warns = { "a.js": "if (a == b) {}\n" };
        const [plain, denied, limited] = await Promise.all([
          lint({ ...warns, ".oxlintrc.json": rc() }, []),
          lint({ ...warns, ".oxlintrc.json": rc({ options: { denyWarnings: true } }) }, []),
          lint({ ...warns, ".oxlintrc.json": rc({ options: { maxWarnings: 0 } }) }, []),
        ]);
        expect({ plain: plain.exitCode, denied: denied.exitCode, limited: limited.exitCode }).toEqual({
          plain: 0,
          denied: 1,
          limited: 1,
        });
      });

      test("a file passed as an argument is skipped if the --ignore-path file lists it", async () => {
        const { stdout, exitCode } = await lint({ ...files, "my.ignore": "a.js\n" }, [
          "-f",
          "unix",
          "--ignore-path",
          "my.ignore",
          "a.js",
          "src/b.ts",
        ]);
        expect(stdout).toBe("");
        expect(exitCode).toBe(0);
      });

      test("-c: the config's patterns are relative to the config file's directory", async () => {
        const { stdout } = await lint(
          {
            "configs/x.json": rc({ overrides: [{ files: ["src/*.js"], rules: { "no-debugger": "off" } }] }),
            "configs/src/a.js": "debugger;\n",
            "src/a.js": "debugger;\n",
          },
          ["-c", "configs/x.json", "-f", "unix"],
        );
        expect(stdout).toMatchInlineSnapshot(`
          "src/a.js:1:1: \`debugger\` statement is not allowed [Error/eslint(no-debugger)]

          1 problem"
        `);
      });

      test("no-unused-private-class-members reports #names, not `private` members", async () => {
        const unused = "  private a = 1;\n  private b() {}\n  constructor(private c: number) {}\n";
        const [explicit, byDefault] = await Promise.all([
          lint(
            {
              ".oxlintrc.json": rc({ rules: { "no-unused-private-class-members": "error" } }),
              "a.ts": `export class A {\n${unused}  #d = 2;\n}\n`,
            },
            ["-f", "unix"],
          ),
          lint({ ".oxlintrc.json": "{}", "a.ts": `export class A {\n${unused}}\n` }, ["-f", "unix"]),
        ]);
        expect(explicit.stdout).toMatchInlineSnapshot(`
          "a.ts:5:3: 'd' is defined but never used. [Error/eslint(no-unused-private-class-members)]

          1 problem"
        `);
        expect(explicit.exitCode).toBe(1);
        expect(byDefault.stdout).toBe("");
        expect(byDefault.exitCode).toBe(0);
      });

      // The next two tests expect what oxlint 1.87.0 prints for the same files and arguments.
      const reportsIn = (raw: string) =>
        JSON.parse(raw)
          .diagnostics.map((it: any) => `${it.filename}:${it.labels[0].span.line} ${it.code} ${it.severity}`)
          .sort();
      const unused = { "a.ts": "const u = 1;\nexport {};\n" };
      const any = { "a.ts": "export let a: any;\n" };

      test("all names of a rule are the same rule, and its last entry wins", async () => {
        const hooks = { "a.jsx": "function C(a) {\n  if (a) useState();\n}\n" };
        const spread = { "a.js": "x.reduce((acc, it) => [...acc, it], []);\n" };
        // The directory, its .oxlintrc.json, and its files.
        const rows: [string, object, Record<string, string>][] = [
          [
            "off-then-typescript",
            { plugins: ["react"], rules: { "no-unused-vars": "off", "typescript/no-unused-vars": "warn" } },
            unused,
          ],
          [
            "typescript-then-off",
            { plugins: ["react"], rules: { "typescript/no-unused-vars": "warn", "no-unused-vars": "off" } },
            unused,
          ],
          [
            "warn-then-error",
            {
              plugins: ["react"],
              rules: { "eslint/no-unused-vars": "warn", "@typescript-eslint/no-unused-vars": "error" },
            },
            unused,
          ],
          ["no-plugins", { plugins: [], rules: { "@typescript-eslint/no-unused-vars": "warn" } }, unused],
          ["underscore", { rules: { "typescript_eslint/no-unused-vars": "warn" } }, unused],
          [
            "overrides",
            {
              plugins: ["react"],
              rules: { "no-unused-vars": "off" },
              overrides: [{ files: ["*.ts"], rules: { "typescript/no-unused-vars": "warn" } }],
            },
            unused,
          ],
          [
            "extends",
            { plugins: ["react"], extends: ["./base.json"] },
            { ...unused, "base.json": JSON.stringify({ rules: { "typescript/no-unused-vars": "warn" } }) },
          ],
          ["bare-then-off", { rules: { "no-explicit-any": "warn", "typescript/no-explicit-any": "off" } }, any],
          [
            "off-then-bare",
            { rules: { "@typescript-eslint/no-explicit-any": "off", "no-explicit-any": "error" } },
            any,
          ],
          ["bare-without-its-plugin", { plugins: ["react"], rules: { "no-explicit-any": "error" } }, any],
          // This means `import/no-namespace`, and that plugin isn't on.
          ["bare-of-the-first-plugin", { rules: { "no-namespace": "error" } }, { "a.ts": "namespace N {}\n" }],
          ["bare-hooks", { plugins: ["react"], rules: { "rules-of-hooks": "warn" } }, hooks],
          [
            "hooks-then-off",
            { plugins: ["react"], rules: { "react-hooks/rules-of-hooks": "warn", "react/rules-of-hooks": "off" } },
            hooks,
          ],
          [
            "package-name",
            { plugins: ["react"], rules: { "eslint-plugin-react-hooks/rules-of-hooks": "warn" } },
            hooks,
          ],
          [
            "deepscan",
            { rules: { "oxc/no-accumulating-spread": "off", "deepscan/no-accumulating-spread": "warn" } },
            spread,
          ],
          [
            "bare-cycle",
            { plugins: ["import"], rules: { "no-cycle": "warn" } },
            { "a.js": 'import "./b";\n', "b.js": 'import "./a";\n' },
          ],
          // oxlint has one rule in `eslint`, which doesn't need types, and another in `typescript`.
          [
            "two-rules",
            { rules: { "require-await": "warn", "typescript/require-await": "off" } },
            { "a.ts": "export async function f() {\n  x;\n}\n" },
          ],
        ];
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        for (const [directory, config, texts] of rows) {
          files[`${directory}/.oxlintrc.json`] = rc({ rules: {}, ...config });
          for (const [name, text] of Object.entries(texts)) files[`${directory}/${name}`] = text;
        }
        const { raw, exitCode } = await lint(files, ["-f", "json"]);
        expect(reportsIn(raw)).toEqual([
          "bare-cycle/a.js:1 import(no-cycle) warning",
          "bare-cycle/b.js:1 import(no-cycle) warning",
          "bare-hooks/a.jsx:2 react-hooks(rules-of-hooks) warning",
          "deepscan/a.js:1 oxc(no-accumulating-spread) warning",
          "extends/a.ts:1 eslint(no-unused-vars) warning",
          "no-plugins/a.ts:1 eslint(no-unused-vars) warning",
          "off-then-bare/a.ts:1 typescript(no-explicit-any) error",
          "off-then-typescript/a.ts:1 eslint(no-unused-vars) warning",
          "overrides/a.ts:1 eslint(no-unused-vars) warning",
          "package-name/a.jsx:2 react-hooks(rules-of-hooks) warning",
          "two-rules/a.ts:1 eslint(require-await) warning",
          "underscore/a.ts:1 eslint(no-unused-vars) warning",
          "warn-then-error/a.ts:1 eslint(no-unused-vars) error",
        ]);
        expect(exitCode).toBe(1);
      });

      test("-A, -W and -D override `rules`, by category too, and only match a rule under the plugin that oxlint has it in", async () => {
        const debug = { "a.js": "debugger;\n" };
        // The arguments, `rules`, the files, and the expected reports.
        const rows: [string[], object, Record<string, string>, string[]][] = [
          [["-D", "correctness"], { "no-debugger": "off" }, debug, ["a.js:1 eslint(no-debugger) error"]],
          [["-W", "correctness"], { "no-debugger": "error" }, debug, ["a.js:1 eslint(no-debugger) warning"]],
          [["-A", "correctness"], { "no-debugger": "error" }, debug, []],
          [["-D", "all"], { "no-debugger": "off" }, debug, ["a.js:1 eslint(no-debugger) error"]],
          [["-D", "no-debugger", "-A", "correctness"], {}, debug, []],
          [
            ["-A", "typescript/no-unused-vars"],
            { "no-unused-vars": "warn" },
            unused,
            ["a.ts:1 eslint(no-unused-vars) warning"],
          ],
          [
            ["-D", "@typescript-eslint/no-unused-vars"],
            { "no-unused-vars": "warn" },
            unused,
            ["a.ts:1 eslint(no-unused-vars) warning"],
          ],
          [["-A", "no-unused-vars"], { "typescript/no-unused-vars": "warn" }, unused, []],
          // The rule keeps its options.
          [
            ["-D", "eslint/no-unused-vars"],
            { "typescript/no-unused-vars": ["warn", { varsIgnorePattern: "^u" }] },
            unused,
            [],
          ],
          [
            ["-D", "no-explicit-any"],
            { "typescript/no-explicit-any": "warn" },
            any,
            ["a.ts:1 typescript(no-explicit-any) error"],
          ],
        ];
        const results = await Promise.all(
          rows.map(([args, rules, texts]) =>
            lint({ ".oxlintrc.json": rc({ rules }), ...texts }, [...args, "-f", "json"]),
          ),
        );
        expect(results.map(it => reportsIn(it.raw))).toEqual(rows.map(it => it[3]));
        expect(results.map(it => it.exitCode)).toEqual(
          rows.map(it => (it[3].some(it => it.endsWith("error")) ? 1 : 0)),
        );
      });

      // Recorded from oxlint 1.87.0.
      test("-A, -W and -D also change rules that come from `extends`, but never JS plugin rules", async () => {
        const rule = `{ create: context => ({ DebuggerStatement: node => context.report({ node, message: "no" }) }) }`;
        const files = {
          ".oxlintrc.json": rc({
            extends: ["./shared/base.json"],
            jsPlugins: ["./plugin.js"],
            rules: { "no-console": "warn", "no-var": "error", "local/own": "error" },
          }),
          "shared/base.json": JSON.stringify({
            extends: ["./deep.json"],
            rules: { "no-debugger": "warn", "no-alert": "error", "no-console": "error", "local/inherited": "warn" },
          }),
          "shared/deep.json": JSON.stringify({ rules: { eqeqeq: ["warn", "smart"], "no-alert": "off" } }),
          "plugin.js": `const rule = ${rule};\nexport default { meta: { name: "local" }, rules: { own: rule, inherited: rule } };\n`,
          "a.js": "var a = 1;\ndebugger;\nalert(a);\nconsole.log(a);\nif (a == null) a = 2;\nif (a == 1) a = 2;\n",
        };
        const local = ["a.js:2 local(inherited) warning", "a.js:2 local(own) error"];
        const [noVar, noDebugger] = ["a.js:1 eslint(no-var) error", "a.js:2 eslint(no-debugger) warning"];
        const [noAlert, noConsole] = ["a.js:3 eslint(no-alert) error", "a.js:4 eslint(no-console) warning"];
        const eqeqeq = "a.js:6 eslint(eqeqeq) warning";
        const unchanged = [noVar, noDebugger, ...local, noAlert, noConsole, eqeqeq];
        const rows: [string[], string[]][] = [
          [[], unchanged],
          [["-A", "all"], local],
          [
            ["-A", "all", "-D", "no-debugger"],
            ["a.js:2 eslint(no-debugger) error", ...local],
          ],
          [
            ["-A", "correctness"],
            [noVar, ...local, noAlert, noConsole, eqeqeq],
          ],
          [
            ["-D", "correctness"],
            [noVar, "a.js:2 eslint(no-debugger) error", ...local, noAlert, noConsole, eqeqeq],
          ],
          [
            ["-W", "restriction"],
            [
              "a.js:1 eslint(no-implicit-globals) warning",
              "a.js:1 eslint(no-var) warning",
              noDebugger,
              ...local,
              "a.js:3 eslint(no-alert) warning",
              noConsole,
              "a.js:5 eslint(no-eq-null) warning",
              eqeqeq,
            ],
          ],
          // The rule keeps "smart", so line 5 still isn't reported.
          [
            ["-D", "pedantic"],
            [noVar, noDebugger, ...local, noAlert, noConsole, "a.js:6 eslint(eqeqeq) error"],
          ],
          [
            ["-D", "eqeqeq"],
            [noVar, noDebugger, ...local, noAlert, noConsole, "a.js:6 eslint(eqeqeq) error"],
          ],
          // -A drops the rule with its options, so "smart" is gone when -D or -W turns it back on.
          [
            ["-A", "eqeqeq", "-D", "eqeqeq"],
            [
              noVar,
              noDebugger,
              ...local,
              noAlert,
              noConsole,
              "a.js:5 eslint(eqeqeq) error",
              "a.js:6 eslint(eqeqeq) error",
            ],
          ],
          [
            ["-A", "all", "-W", "pedantic"],
            [...local, "a.js:5 eslint(eqeqeq) warning", "a.js:6 eslint(eqeqeq) warning"],
          ],
          [["-A", "local/own", "-A", "local/inherited"], unchanged],
          [["-W", "local/own", "-D", "local/inherited"], unchanged],
        ];
        const results = await Promise.all(rows.map(([args]) => lint(files, [...args, "-f", "json", "a.js"])));
        expect(results.map(it => reportsIn(it.raw))).toEqual(rows.map(it => it[1]));
        expect(results.map(it => it.exitCode)).toEqual(rows.map(() => 1));
      });

      // Recorded from oxlint 1.87.0 with tsgolint. typescript-eslint skips `finally`, which waits for the Promise.
      test("no-misused-promises reports an async function passed to finally()", async () => {
        const texts = {
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
          "a.ts": `declare const p: Promise<number>;
declare function f(): Promise<void>;
void p.finally(async () => {});
void p.finally(f);
void p
  .then(() => 1)
  // oxlint-disable-next-line typescript/no-misused-promises
  .finally(async () => {});
void p.finally(() => {});
`,
        };
        const rule = { "no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }] };
        const oxlint = {
          categories: { correctness: "off" },
          rules: { "typescript/no-misused-promises": rule["no-misused-promises"] },
        };
        const flags = ["--type-aware", "--report-unused-disable-directives", "-f", "json", "a.ts"];
        const [forOxlint, withBunfig] = await Promise.all([
          lint({ ...texts, ".oxlintrc.json": JSON.stringify(oxlint) }, flags),
          lint({ ...texts, "bunfig.toml": `[lint.rules]\n"typescript/no-misused-promises" = "error"\n` }, flags),
        ]);
        expect(reportsIn(forOxlint.raw)).toEqual([
          "a.ts:3 typescript(no-misused-promises) error",
          "a.ts:4 typescript(no-misused-promises) error",
        ]);
        const found = JSON.parse(withBunfig.raw)[0].messages as { line: number; message: string }[];
        expect(found.map(it => `${it.line} ${it.message}`)).toEqual([
          "7 Unused oxlint-disable directive (no problems were reported from 'typescript/no-misused-promises').",
        ]);
      });

      // Recorded from oxlint 1.87.0 with tsgolint.
      test("no-misused-promises matches tsgolint on returned functions: a return type in parentheses, and a callback's contextual return type", async () => {
        const texts = {
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
          "a.ts": `declare function f(): Promise<void>;
declare function on(callback: () => () => void): void;
declare function maybe(callback?: () => () => void): void;
export function a(): () => void { return f; }
export function b(): (() => void) { return f; }
on(() => { return f; });
maybe(() => { return f; });
`,
        };
        const oxlint = { categories: { correctness: "off" }, rules: { "typescript/no-misused-promises": "error" } };
        const flags = ["--type-aware", "-f", "json", "a.ts"];
        const [forOxlint, withBunfig] = await Promise.all([
          lint({ ...texts, ".oxlintrc.json": JSON.stringify(oxlint) }, flags),
          lint({ ...texts, "bunfig.toml": `[lint.rules]\n"typescript/no-misused-promises" = "error"\n` }, flags),
        ]);
        type Label = { label?: string; span: { line: number; column: number; length: number } };
        const found = (JSON.parse(forOxlint.raw).diagnostics as { labels: Label[] }[]).map(it =>
          it.labels.map(({ label, span }) => `${span.line}:${span.column}+${span.length} ${label ?? ""}`.trimEnd()),
        );
        const value = "This callback has type \`() => Promise<void>\`.";
        const context = "This context accepts a \`void\`-returning callback through type \`() => void\`.";
        expect(found).toEqual([
          [`4:42+1 ${value}`, `4:22+10 ${context}`, "4:42+1"],
          [`6:19+1 ${value}`, `2:37+10 ${context}`, "6:19+1"],
          [`7:22+1 ${value}`, "7:22+1"],
        ]);
        const lines = (JSON.parse(withBunfig.raw)[0].messages as { line: number }[]).map(it => it.line);
        expect(lines).toEqual([4, 5, 6, 7]);
      });

      // TypeScript 7.1 rejects it. typescript-eslint's parser and oxlint accept it.
      test("`a ** b as T ** c` is linted the same with and without types", async () => {
        const texts = {
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
          "bunfig.toml": `[lint.rules]\n"typescript/no-unnecessary-type-assertion" = "error"\n"no-var" = "error"\n`,
          "a.ts": "declare let a: number, b: number;\nexport var x = a ** b as number ** 2;\n",
        };
        const rules = async (flags: string[]) => {
          const { raw } = await lint(texts, [...flags, "-f", "json", "a.ts"]);
          return (JSON.parse(raw)[0].messages as any[]).map(it => `${it.ruleId} ${it.line}:${it.column}`);
        };
        expect(await rules(["--no-type-aware"])).toEqual(["no-var 2:8"]);
        expect(await rules(["--type-aware"])).toEqual([
          "no-var 2:8",
          "@typescript-eslint/no-unnecessary-type-assertion 2:16",
        ]);
      });

      // Recorded from oxlint 1.87.0 with tsgolint.
      test("a type-aware rule reports with the severity of the ESLint rule of the same name, if that one is on", async () => {
        const texts = {
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
          "a.ts": 'setTimeout("alert(1)", 1);\nexport async function f() {\n  return 1;\n}\n',
        };
        const rows: [object, string[]][] = [
          [
            { categories: { correctness: "error", suspicious: "warn" } },
            ["a.ts:1 typescript(no-implied-eval) warning"],
          ],
          [{ categories: { correctness: "warn", suspicious: "error" } }, ["a.ts:1 typescript(no-implied-eval) error"]],
          [{ categories: { correctness: "error", suspicious: "off" } }, ["a.ts:1 typescript(no-implied-eval) error"]],
          [
            { rules: { "eslint/no-implied-eval": "off", "typescript/no-implied-eval": "warn" } },
            ["a.ts:1 typescript(no-implied-eval) warning"],
          ],
          [
            { rules: { "eslint/require-await": "warn", "typescript/require-await": "error" } },
            ["a.ts:2 typescript(require-await) warning"],
          ],
          [
            { rules: { "typescript/require-await": "warn", "eslint/require-await": "error" } },
            ["a.ts:2 typescript(require-await) error"],
          ],
        ];
        const results = await Promise.all(
          rows.map(([config]) =>
            lint({ ".oxlintrc.json": rc({ rules: {}, ...config }), ...texts }, ["--type-aware", "-f", "json", "a.ts"]),
          ),
        );
        expect(results.map(it => reportsIn(it.raw))).toEqual(rows.map(it => it[1]));
      });

      describe("a type-aware rule and an untyped rule that look for the same problem", () => {
        const tsconfig = JSON.stringify({
          compilerOptions: { strict: true, target: "esnext", lib: ["esnext", "dom"] },
        });
        const config = (rules: Record<string, string>, more: object = {}) =>
          rc({ plugins: ["unicorn", "typescript"], env: { browser: true }, rules, ...more });
        const on = (rules: string[]) => config(Object.fromEntries(rules.map(it => [it, "error"])));
        /** Lints each row in its own directory, and returns each row's reports, in row order. */
        const lintRows = async (rows: [config: string, text: string][], args: string[]) => {
          const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
          rows.forEach(([config, text], index) => {
            files[`${index}/.oxlintrc.json`] = config;
            files[`${index}/tsconfig.json`] = tsconfig;
            files[`${index}/a.ts`] = text;
          });
          const all = reportsIn((await lint(files, ["-f", "json", ...args])).raw);
          return rows.map((_, index) =>
            all.filter(it => it.startsWith(`${index}/`)).map(it => it.slice(`${index}/`.length)),
          );
        };
        // The untyped rule, the type-aware rule, and code with one problem per line.
        const pairs: [untyped: string, typed: string, lines: string[]][] = [
          [
            "require-await",
            "typescript/require-await",
            [
              "declare const p: Promise<number>;",
              "export async function a() { return 1; }",
              "export const b = async () => 1;",
              "export const c = { async m() { return 1; } };",
              "export class D { async m() { return 1; } }",
              "export async function e() { return p; }",
              "export async function f() { await p; }",
              "export async function* g() { yield 1; }",
            ],
          ],
          [
            "no-implied-eval",
            "typescript/no-implied-eval",
            [
              'setTimeout("alert(1)", 1);',
              'window.setTimeout("alert(1)", 1);',
              'self.setTimeout("alert(1)", 1);',
              'window[`setTimeout`]("alert(1)", 1);',
              '(window?.setTimeout)("alert(1)", 1);',
              "declare const s: string;",
              "setTimeout(s, 1);",
              "setTimeout(() => {}, 1);",
              "export {};",
            ],
          ],
          [
            "no-throw-literal",
            "typescript/only-throw-error",
            [
              "declare const e: Error;",
              "declare const x: any;",
              'export function a() { throw "a"; }',
              "export function b() { throw 1; }",
              'export function c() { throw "a" as any; }',
              "export function d() { throw class extends Error {}; }",
              'export function f() { throw x && "a"; }',
              "export function g(s: string) { throw s; }",
              "export function h() { throw e; }",
            ],
          ],
          [
            "prefer-promise-reject-errors",
            "typescript/prefer-promise-reject-errors",
            [
              "declare const s: string;",
              "void Promise.reject(5);",
              'void Promise[("reject")](5);',
              "void new Promise((_, reject) => reject(5));",
              "void new Promise((...a) => a[1](5));",
              "void Promise.reject(s);",
              'void Promise.reject(new Error("a"));',
            ],
          ],
          [
            "prefer-destructuring",
            "typescript/prefer-destructuring",
            [
              "declare const o: { a: number; b: number[] };",
              "export const a = o.a;",
              "export const b: number[] = o.b;",
              "export const { b: c } = o;",
            ],
          ],
          [
            "unicorn/prefer-string-starts-ends-with",
            "typescript/prefer-string-starts-ends-with",
            [
              "declare const s: string;",
              "export const a = /^abc/.test(s);",
              "export const b = /abc$/.test(s);",
              "export const c = /^abc/g.test(s);",
              "export const d = /^123/i.test(s);",
              "export const e = /^abc/.test!(s);",
              "export const f = /^{{/.test(s);",
              'export const g = s.slice(0, 3) === "abc";',
              "export const h = /^a|b/.test(s);",
            ],
          ],
          [
            "unicorn/prefer-includes",
            "typescript/prefer-includes",
            [
              "declare const a: string[];",
              "declare const x: any;",
              "declare const o: { indexOf(a: string): number };",
              'export const b = a.indexOf("b") !== -1;',
              'export const c = a.indexOf!("b") !== -1;',
              'export const d = (a.indexOf)("b") !== -1;',
              'export const e = a["indexOf"]("b") !== -1;',
              'export const f = a.indexOf("b") !== (-1);',
              'export const g = x.indexOf("b") !== -1;',
              'export const h = o.indexOf("b") !== -1;',
              'export const i = a.indexOf("b") <= -1;',
              'export const j = a.includes("b");',
            ],
          ],
          [
            "unicorn/prefer-array-find",
            "typescript/prefer-find",
            [
              "declare const a: string[];",
              "declare const aa: string[][];",
              "declare const x: any;",
              "export const b = a.filter(Boolean)[0];",
              "export const c = a.filter(Boolean).at(0);",
              "export const d = a.filter(Boolean)![0];",
              "export const e = (a.filter(Boolean) as string[])[0];",
              "export const f = a.filter?.(Boolean)[0];",
              "export const g = a.filter(Boolean)?.at(0);",
              "export const h = a.filter(Boolean).at!(0);",
              "export const i = a.filter(Boolean).shift();",
              "export const [j] = a.filter(Boolean);",
              "export const k = x.filter(Boolean)[0];",
              // Two calls that start at the same position. Both rules report only the first.
              "export const l = aa.filter(Boolean)[0]",
              "  .filter(Boolean).pop();",
              "export const m = a.find(Boolean);",
            ],
          ],
        ];
        const text = (lines: string[]) => lines.join("\n") + "\n";
        const lineOf = (report: string) => report.slice(0, report.indexOf(" "));

        test("with both on, a problem that either rule finds is reported once", async () => {
          const rowsOf = (rules: (pair: (typeof pairs)[number]) => string[]) =>
            pairs.map((pair): [string, string] => [on(rules(pair)), text(pair[2])]);
          const [untyped, typed, both] = await Promise.all([
            lintRows(
              rowsOf(it => [it[0]]),
              ["--type-aware"],
            ),
            lintRows(
              rowsOf(it => [it[1]]),
              ["--type-aware"],
            ),
            lintRows(
              rowsOf(it => [it[0], it[1]]),
              ["--type-aware"],
            ),
          ]);
          for (const [index, [name]] of pairs.entries()) {
            const withTypes = new Set(typed[index].map(lineOf));
            const rest = untyped[index].filter(it => !withTypes.has(lineOf(it)));
            expect([name, both[index]]).toEqual([name, [...typed[index], ...rest].sort()]);
            // Every pair has code that both rules report, and all but one pair has code that only the untyped rule
            // reports.
            const hasBoth = untyped[index].length > rest.length;
            const hasRest = rest.length > 0 || name === "prefer-destructuring";
            expect([name, hasBoth, hasRest]).toEqual([name, true, true]);
          }
          expect(Object.fromEntries(pairs.map(([name], index) => [name, both[index]]))).toMatchInlineSnapshot(`
            {
              "no-implied-eval": [
                "a.ts:1 typescript(no-implied-eval) error",
                "a.ts:2 typescript(no-implied-eval) error",
                "a.ts:3 eslint(no-implied-eval) error",
                "a.ts:4 eslint(no-implied-eval) error",
                "a.ts:5 eslint(no-implied-eval) error",
                "a.ts:7 typescript(no-implied-eval) error",
              ],
              "no-throw-literal": [
                "a.ts:3 typescript(only-throw-error) error",
                "a.ts:4 typescript(only-throw-error) error",
                "a.ts:5 eslint(no-throw-literal) error",
                "a.ts:6 eslint(no-throw-literal) error",
                "a.ts:7 eslint(no-throw-literal) error",
                "a.ts:8 typescript(only-throw-error) error",
              ],
              "prefer-destructuring": [
                "a.ts:2 eslint(prefer-destructuring) error",
              ],
              "prefer-promise-reject-errors": [
                "a.ts:2 typescript(prefer-promise-reject-errors) error",
                "a.ts:3 eslint(prefer-promise-reject-errors) error",
                "a.ts:4 typescript(prefer-promise-reject-errors) error",
                "a.ts:5 eslint(prefer-promise-reject-errors) error",
                "a.ts:6 typescript(prefer-promise-reject-errors) error",
              ],
              "require-await": [
                "a.ts:2 typescript(require-await) error",
                "a.ts:3 typescript(require-await) error",
                "a.ts:4 typescript(require-await) error",
                "a.ts:5 typescript(require-await) error",
                "a.ts:6 eslint(require-await) error",
                "a.ts:8 typescript(require-await) error",
              ],
              "unicorn/prefer-array-find": [
                "a.ts:10 unicorn(prefer-array-find) error",
                "a.ts:11 unicorn(prefer-array-find) error",
                "a.ts:12 unicorn(prefer-array-find) error",
                "a.ts:13 unicorn(prefer-array-find) error",
                "a.ts:14 typescript(prefer-find) error",
                "a.ts:15 unicorn(prefer-array-find) error",
                "a.ts:4 typescript(prefer-find) error",
                "a.ts:5 typescript(prefer-find) error",
                "a.ts:6 unicorn(prefer-array-find) error",
                "a.ts:7 unicorn(prefer-array-find) error",
                "a.ts:8 unicorn(prefer-array-find) error",
                "a.ts:9 typescript(prefer-find) error",
              ],
              "unicorn/prefer-includes": [
                "a.ts:10 unicorn(prefer-includes) error",
                "a.ts:11 typescript(prefer-includes) error",
                "a.ts:4 typescript(prefer-includes) error",
                "a.ts:5 unicorn(prefer-includes) error",
                "a.ts:6 unicorn(prefer-includes) error",
                "a.ts:7 unicorn(prefer-includes) error",
                "a.ts:8 unicorn(prefer-includes) error",
                "a.ts:9 unicorn(prefer-includes) error",
              ],
              "unicorn/prefer-string-starts-ends-with": [
                "a.ts:2 typescript(prefer-string-starts-ends-with) error",
                "a.ts:3 typescript(prefer-string-starts-ends-with) error",
                "a.ts:4 unicorn(prefer-string-starts-ends-with) error",
                "a.ts:5 unicorn(prefer-string-starts-ends-with) error",
                "a.ts:6 unicorn(prefer-string-starts-ends-with) error",
                "a.ts:7 unicorn(prefer-string-starts-ends-with) error",
                "a.ts:8 typescript(prefer-string-starts-ends-with) error",
              ],
            }
          `);
        });

        const await_ = ["require-await", "typescript/require-await"];
        const throw_ = ["no-throw-literal", "typescript/only-throw-error"];
        const f = "export async function f() {\n  return 1;\n}\n";

        test("without types for the file, the untyped rule reports", async () => {
          const rows = pairs
            .slice(0, 4)
            .map(([untyped, typed, lines]): [string, string] => [on([untyped, typed]), text(lines)]);
          const untypedOnly = pairs
            .slice(0, 4)
            .map(([untyped, , lines]): [string, string] => [on([untyped]), text(lines)]);
          expect(await lintRows(rows, [])).toEqual(await lintRows(untypedOnly, []));
        });

        test("both report if the untyped rule has the higher severity", async () => {
          const starts = (untyped: string, typed: string) =>
            config({
              "unicorn/prefer-string-starts-ends-with": untyped,
              "typescript/prefer-string-starts-ends-with": typed,
            });
          const code =
            'declare const s: string;\nexport const a = /^a/.test(s);\nexport const b = s.slice(0, 1) === "a";\n';
          const rows: [string, string][] = [
            [starts("error", "warn"), code],
            [starts("warn", "error"), code],
            [starts("warn", "warn"), code],
          ];
          expect(await lintRows(rows, ["--type-aware"])).toMatchInlineSnapshot(`
            [
              [
                "a.ts:2 typescript(prefer-string-starts-ends-with) warning",
                "a.ts:2 unicorn(prefer-string-starts-ends-with) error",
                "a.ts:3 typescript(prefer-string-starts-ends-with) warning",
              ],
              [
                "a.ts:2 typescript(prefer-string-starts-ends-with) error",
                "a.ts:3 typescript(prefer-string-starts-ends-with) error",
              ],
              [
                "a.ts:2 typescript(prefer-string-starts-ends-with) warning",
                "a.ts:3 typescript(prefer-string-starts-ends-with) warning",
              ],
            ]
          `);
        });

        test("disable comments work as if both rules had reported", async () => {
          const find = ["unicorn/prefer-array-find", "typescript/prefer-find"];
          const first = "declare const a: string[];\n";
          const rows: [string, string][] = [
            // A name matches the rule whichever plugin prefix it's written with.
            [on(await_), `// oxlint-disable-next-line require-await\n${f}`],
            [on(await_), `// oxlint-disable-next-line typescript/require-await\n${f}`],
            [on(await_), `// oxlint-disable-next-line require-await, typescript/require-await\n${f}`],
            // Nothing to disable.
            [on(await_), "// oxlint-disable-next-line require-await\nexport function f() {\n  return 1;\n}\n"],
            [on(throw_), "// oxlint-disable-next-line\nexport const a = 1;\n"],
            // The two rules have different names. A comment for one doesn't hide the other's report, and isn't reported
            // as unused.
            [on(throw_), '// oxlint-disable-next-line no-throw-literal\nthrow "a";\n'],
            [on(throw_), '// oxlint-disable-next-line typescript/only-throw-error\nthrow "a";\n'],
            [on(throw_), '// oxlint-disable-next-line no-throw-literal, typescript/only-throw-error\nthrow "a";\n'],
            [on(throw_), '// oxlint-disable-next-line\nthrow "a";\n'],
            [
              on(find),
              `${first}// oxlint-disable-next-line typescript/prefer-find\nexport const b = a.filter(Boolean)[0];\n`,
            ],
            [
              on(find),
              `${first}// oxlint-disable-next-line unicorn/prefer-array-find\nexport const b = a.filter(Boolean)[0];\n`,
            ],
            // The two rules report on different lines.
            [
              on(await_),
              "export const g = async (\n  a: number,\n  // oxlint-disable-next-line require-await\n) => a;\n",
            ],
          ];
          const reported = await lintRows(rows, ["--type-aware", "--report-unused-disable-directives"]);
          expect(Object.fromEntries(rows.map(([, code], index) => [code, reported[index]]))).toMatchInlineSnapshot(`
            {
              "// oxlint-disable-next-line\\nexport const a = 1;\\n": [
                "a.ts:1 undefined warning",
              ],
              "// oxlint-disable-next-line\\nthrow \\"a\\";\\n": [],
              "// oxlint-disable-next-line no-throw-literal\\nthrow \\"a\\";\\n": [
                "a.ts:2 typescript(only-throw-error) error",
              ],
              "// oxlint-disable-next-line no-throw-literal, typescript/only-throw-error\\nthrow \\"a\\";\\n": [],
              "// oxlint-disable-next-line require-await\\nexport async function f() {\\n  return 1;\\n}\\n": [],
              "// oxlint-disable-next-line require-await\\nexport function f() {\\n  return 1;\\n}\\n": [
                "a.ts:1 undefined warning",
              ],
              "// oxlint-disable-next-line require-await, typescript/require-await\\nexport async function f() {\\n  return 1;\\n}\\n": [],
              "// oxlint-disable-next-line typescript/only-throw-error\\nthrow \\"a\\";\\n": [
                "a.ts:2 eslint(no-throw-literal) error",
              ],
              "// oxlint-disable-next-line typescript/require-await\\nexport async function f() {\\n  return 1;\\n}\\n": [],
              "declare const a: string[];\\n// oxlint-disable-next-line typescript/prefer-find\\nexport const b = a.filter(Boolean)[0];\\n": [
                "a.ts:3 unicorn(prefer-array-find) error",
              ],
              "declare const a: string[];\\n// oxlint-disable-next-line unicorn/prefer-array-find\\nexport const b = a.filter(Boolean)[0];\\n": [
                "a.ts:3 typescript(prefer-find) error",
              ],
              "export const g = async (\\n  a: number,\\n  // oxlint-disable-next-line require-await\\n) => a;\\n": [
                "a.ts:1 eslint(require-await) error",
              ],
            }
          `);
        });

        test("a problem is still reported once in a file that's linted again for a rule that looks at several files", async () => {
          const files = {
            ".oxlintrc.json": config(
              { "no-throw-literal": "error", "typescript/only-throw-error": "error", "import/named": "error" },
              { plugins: ["unicorn", "typescript", "import"] },
            ),
            "tsconfig.json": tsconfig,
            "a.ts": 'import { b } from "./b";\n// oxlint-disable-next-line no-throw-literal\nthrow `${b}`;\n',
            "b.ts": 'export const b = 1;\nthrow "b";\n',
          };
          const { raw } = await lint(files, ["-f", "json", "--type-aware", "--report-unused-disable-directives"]);
          expect(reportsIn(raw)).toMatchInlineSnapshot(`
            [
              "a.ts:3 typescript(only-throw-error) error",
              "b.ts:2 typescript(only-throw-error) error",
            ]
          `);
        });

        test("a hidden report's fix or suggestion is still applied", async () => {
          const includes = ["unicorn/prefer-includes", "typescript/prefer-includes"];
          const destructuring = ["prefer-destructuring", "typescript/prefer-destructuring"];
          const rows: [rules: string[], flag: string, code: string][] = [
            [throw_, "--fix-suggestions", 'throw "a";\n'],
            [includes, "--fix-suggestions", 'declare const a: string[];\nexport const b = a.indexOf("b") !== -1;\n'],
            [destructuring, "--fix", 'declare const o: { a: number };\nexport const a = o["a"];\n'],
            // The comment disables the report that has the suggestion.
            [throw_, "--fix-suggestions", '// oxlint-disable-next-line no-throw-literal\nthrow "a";\n'],
          ];
          const fixed = await Promise.all(
            rows.map(async ([rules, flag, code]) => {
              const project = { ".oxlintrc.json": on(rules), "tsconfig.json": tsconfig, "a.ts": code };
              return (await lint(project, ["--type-aware", flag, "a.ts"], { reads: ["a.ts"] })).files["a.ts"];
            }),
          );
          expect(fixed).toMatchInlineSnapshot(`
            [
              
            "throw new Error("a");
            "
            ,
              
            "declare const a: string[];
            export const b = a.includes("b");
            "
            ,
              
            "declare const o: { a: number };
            export const {a} = o;
            "
            ,
              
            "// oxlint-disable-next-line no-throw-literal
            throw "a";
            "
            ,
            ]
          `);
        });

        test("a report hidden by a suppressions file doesn't hide the other rule's report", async () => {
          const project = { ".oxlintrc.json": on(throw_), "tsconfig.json": tsconfig, "a.ts": 'throw "a";\n' };
          const suppress = (rule: string) => lint(project, ["--type-aware", "-f", "json", "--suppress-rule", rule]);
          const [typed, untyped] = await Promise.all([
            suppress("typescript/only-throw-error"),
            suppress("no-throw-literal"),
          ]);
          expect([reportsIn(typed.raw), reportsIn(untyped.raw)]).toMatchInlineSnapshot(`
            [
              [
                "a.ts:1 eslint(no-throw-literal) error",
              ],
              [
                "a.ts:1 typescript(only-throw-error) error",
              ],
            ]
          `);
        });

        // Without a config in the working directory the formats are ESLint's, and ESLint's JSON includes the
        // suggestions.
        test("the file's config applies, not the working directory's", async () => {
          const project = {
            "throw/.oxlintrc.json": on(throw_),
            "throw/tsconfig.json": tsconfig,
            "throw/a.ts": 'throw "a";\n',
            // Both rules make the same suggestion.
            "await/.oxlintrc.json": on(await_),
            "await/tsconfig.json": tsconfig,
            "await/a.ts": f,
          };
          const results: { messages: { ruleId: string; suggestions?: { desc: string }[] }[] }[] = JSON.parse(
            (await lint(project, ["--type-aware", "-f", "json"])).raw,
          );
          const reported = results.flatMap(it =>
            it.messages.map(it => [it.ruleId, it.suggestions?.map(it => it.desc)]),
          );
          expect(reported).toMatchInlineSnapshot(`
            [
              [
                "@typescript-eslint/require-await",
                [
                  "Remove 'async'.",
                ],
              ],
              [
                "@typescript-eslint/only-throw-error",
                [
                  "Expected an error object to be thrown",
                ],
              ],
            ]
          `);
        });

        test("dot-notation and consistent-return have no untyped version", async () => {
          const code =
            'declare const o: { a: number };\nexport const a = o["a"];\nexport function f(x: boolean) {\n  if (x) return 1;\n  return;\n}\n';
          const names = ["dot-notation", "consistent-return"];
          const rows: [string, string][] = [
            [on(names), code],
            [on([...names, ...names.map(it => `typescript/${it}`)]), code],
          ];
          const [withTypes, without] = await Promise.all([lintRows(rows, ["--type-aware"]), lintRows(rows, [])]);
          expect({ withTypes, without }).toMatchInlineSnapshot(`
            {
              "withTypes": [
                [
                  "a.ts:2 typescript(dot-notation) error",
                  "a.ts:5 typescript(consistent-return) error",
                ],
                [
                  "a.ts:2 typescript(dot-notation) error",
                  "a.ts:5 typescript(consistent-return) error",
                ],
              ],
              "without": [
                [],
                [],
              ],
            }
          `);
        });
      });

      // Recorded from oxlint 1.87.0.
      test("--fix-suggestions without --fix applies JS plugin fixes but not built-in rule fixes", async () => {
        const report = (more: string) => `node => context.report({ node, message: "no", ${more} })`;
        const project = {
          ".oxlintrc.json": rc({
            jsPlugins: ["./plugin.js"],
            rules: { "local/fixes": "error", "local/suggests": "error", "local/both": "error", "no-var": "error" },
          }),
          "plugin.js": `export default { meta: { name: "local" }, rules: {
            fixes: { meta: { fixable: "code" }, create: context => ({
              DebuggerStatement: ${report("fix: fixer => fixer.remove(node)")} }) },
            suggests: { meta: { hasSuggestions: true }, create: context => ({
              EmptyStatement: ${report('suggest: [{ desc: "remove", fix: fixer => fixer.remove(node) }]')} }) },
            both: { meta: { fixable: "code", hasSuggestions: true }, create: context => ({
              ThrowStatement: ${report('fix: fixer => fixer.replaceText(node, "fixed();"), suggest: [{ desc: "other", fix: fixer => fixer.replaceText(node, "suggested();") }]')} }) },
          } };`,
          "a.js": "var a = 1;\ndebugger;\n;\nthrow a;\n",
        };
        const { stdout, files, exitCode } = await lint(project, ["--fix-suggestions", "-f", "unix", "a.js"], {
          reads: ["a.js"],
        });
        expect(stdout.split("\n").filter(it => it.includes("["))).toEqual([
          "a.js:1:1: Unexpected var, use let or const instead. [Error/eslint(no-var)]",
        ]);
        expect(files["a.js"]).toBe("var a = 1;\n\n\nfixed();\n");
        expect(exitCode).toBe(1);
      });

      // Recorded from oxlint 1.87.0.
      test('"off" in `globals` does not hide a variable that an `env` defines', async () => {
        const rules = { "no-undef": "error" };
        const text = { "a.js": "alert(1);\nArray(2);\nmine(3);\n" };
        const [alert, mine] = ["a.js:1 eslint(no-undef) error", "a.js:3 eslint(no-undef) error"];
        const rows: [object, string[]][] = [
          [{ env: { browser: true }, globals: { alert: "off" } }, [mine]],
          [{ globals: { alert: "off", Array: "off", mine: "off" } }, [alert, mine]],
          [{ globals: { alert: "readonly", mine: "readonly" } }, []],
          [
            {
              env: { browser: true },
              globals: { alert: "readonly" },
              overrides: [
                { files: ["*.js"], globals: { alert: "off", mine: "readonly" } },
                { files: ["a.js"], globals: { mine: "off" } },
              ],
            },
            [mine],
          ],
        ];
        const results = await Promise.all(
          rows.map(([config]) => lint({ ".oxlintrc.json": rc({ rules, ...config }), ...text }, ["-f", "json", "a.js"])),
        );
        expect(results.map(it => reportsIn(it.raw))).toEqual(rows.map(it => it[1]));
      });

      // Recorded from oxlint 1.87.0. The two fixes overlap, so the second report remains after --fix.
      test("use-isnan reports both sides of NaN == NaN", async () => {
        const files = {
          ".oxlintrc.json": rc({ rules: { "use-isnan": "error" } }),
          "a.js": "if (NaN == NaN) {\n}\nif (NaN !== (NaN)) {\n}\nx = a == NaN;\n",
        };
        const { stdout, exitCode } = await lint(files, ["-f", "unix", "a.js"]);
        expect(
          stdout
            .split("\n")
            .filter(it => it.includes("use-isnan"))
            .map(it => it.split(": ")[0]),
        ).toEqual(["a.js:1:5", "a.js:1:12", "a.js:3:5", "a.js:3:13", "a.js:5:10"]);
        expect(exitCode).toBe(1);
      });

      test("rules that ESLint deprecated and oxlint has in `node` run only if that plugin is on", async () => {
        const texts: Record<string, string> = {
          "callback-return": "function f(err, callback) {\n  if (err) {\n    callback(err);\n  }\n  callback();\n}\n",
          "global-require": 'function f() {\n  require("a");\n}\n',
          "handle-callback-err": "function f(err) {}\n",
          "no-mixed-requires": 'var a = require("a"),\n  b = 1;\n',
          "no-new-require": 'new require("a");\n',
          "no-path-concat": '__dirname + "/a";\n',
          "no-process-env": "process.env.A;\n",
          "no-sync": "fs.readFileSync();\n",
        };
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        for (const [directory, prefix, plugins] of [
          ["bare-on", "", ["node"]],
          ["bare-off", "", []],
          ["node-on", "node/", ["node"]],
          ["node-off", "node/", []],
        ] as const) {
          const rules = Object.fromEntries(Object.keys(texts).map(it => [prefix + it, "warn"]));
          files[`${directory}/.oxlintrc.json`] = rc({ plugins, rules });
          for (const [name, text] of Object.entries(texts)) files[`${directory}/${name}.js`] = text;
        }
        const { raw, exitCode } = await lint(files, ["-f", "json"]);
        // oxlint 1.87.0 calls them node(no-sync) and so on.
        const found = reportsIn(raw).map((it: string) => it.replace(/ \w+\((.*)\) /, " $1 "));
        const lines = { "callback-return": 3, "global-require": 2 };
        expect(found).toEqual(
          ["bare-on", "node-on"].flatMap(directory =>
            Object.keys(texts).map(it => `${directory}/${it}.js:${lines[it as keyof typeof lines] ?? 1} ${it} warning`),
          ),
        );
        expect(exitCode).toBe(0);
      });

      // The next tests lint the projects in oracle/plugins/oxlint. expected.json is what oxlint 1.87.0 with tsgolint
      // 7.0.2003 reports for them.
      const found = (raw: string, names: string[]) => {
        const byProject = Object.fromEntries(names.map((it): [string, Set<string>] => [it, new Set()]));
        for (const it of JSON.parse(raw).diagnostics) {
          // A syntax error has no code.
          if (!it.code) continue;
          const name = names.find(name => it.filename.startsWith(name + "/"))!;
          const { line, column } = it.labels[0].span;
          byProject[name].add(`${it.filename.slice(name.length + 1)}:${line}:${column} ${it.code}`);
        }
        return Object.fromEntries(names.map(it => [it, [...byProject[it]].sort()]));
      };
      // Like `found`, but with the length of each span, and with duplicates, because two reports can start at the same
      // position.
      const foundExactly = (raw: string, names: string[]) => {
        const byProject = Object.fromEntries(names.map((it): [string, string[]] => [it, []]));
        for (const it of JSON.parse(raw).diagnostics) {
          // A syntax error has no code.
          if (!it.code) continue;
          const name = names.find(name => it.filename.startsWith(name + "/"))!;
          const { line, column, length } = it.labels[0].span;
          byProject[name].push(`${it.filename.slice(name.length + 1)}:${line}:${column}+${length} ${it.code}`);
        }
        return Object.fromEntries(names.map(it => [it, byProject[it].sort()]));
      };
      const expected = (names: string[]) =>
        Object.fromEntries(names.map(it => [it, whatOxlintReports[it as keyof typeof whatOxlintReports]]));
      // Returns all the labels of each report, with their text, unless the report only has one label without text.
      // labels.json has only the projects with such a report.
      const marked = (raw: string, names: string[]) => {
        const byProject = Object.fromEntries(names.map((it): [string, string[]] => [it, []]));
        for (const it of JSON.parse(raw).diagnostics) {
          const name = names.find(name => it.filename.startsWith(name + "/"))!;
          const labels = it.code && labelsOf(it);
          if (labels) byProject[name].push(`${it.filename.slice(name.length + 1)} ${it.code} ${labels}`);
        }
        return Object.fromEntries(names.map(it => [it, byProject[it].sort()]));
      };
      const expectedMarks = (names: string[]) =>
        Object.fromEntries(names.map(it => [it, (whatOxlintMarks as Record<string, string[]>)[it] ?? []]));

      // The tests that lint hundreds of directories are serial. If they ran concurrently, the other tests wouldn't get
      // enough CPU time and would time out.

      test.serial(
        "the rules report the same problems as oxlint's, at the same positions",
        async () => {
          const some = projects.filter(it => !it.typed && it.name !== "no-cycle/many-files");
          const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
          for (const { name, config, files: texts } of some) {
            files[`${name}/.oxlintrc.json`] = JSON.stringify(config);
            for (const [path, text] of Object.entries(texts)) files[`${name}/${path}`] = text;
          }
          const names = some.map(it => it.name);
          const link = (dir: string) => {
            for (const { name, links } of some) {
              for (const [path, target] of Object.entries(links ?? {})) {
                mkdirSync(dirname(join(dir, name, path)), { recursive: true });
                symlinkSync(join(dir, name, target), join(dir, name, path), "junction");
              }
            }
          };
          const { raw } = await lint(files, ["-f", "json"], { before: link });
          expect(foundExactly(raw, names)).toEqual(expected(names));
          expect(marked(raw, names)).toEqual(expectedMarks(names));
        },
        isDebug || isASAN ? 120_000 : 30_000,
      );

      // Each project is its own program. They're split into twelve runs because one program takes seconds in a debug
      // build.
      test.serial.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])(
        "type-aware rules report the same problems as tsgolint's: part %d",
        async part => {
          const some = projects.filter(it => it.typed).filter((_, index) => index % 12 === part);
          const compilerOptions = { strict: true, target: "esnext", module: "esnext", lib: ["esnext", "dom"] };
          const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
          for (const { name, config, files: texts } of some) {
            files[`${name}/.oxlintrc.json`] = JSON.stringify(config);
            files[`${name}/tsconfig.json`] = JSON.stringify({ compilerOptions });
            for (const [path, text] of Object.entries(texts)) files[`${name}/${path}`] = text;
          }
          const names = some.map(it => it.name);
          const { raw } = await lint(files, ["-f", "json", "--type-aware"]);
          expect(foundExactly(raw, names)).toEqual(expected(names));
          expect(marked(raw, names)).toEqual(expectedMarks(names));
        },
        isDebug || isASAN ? 120_000 : 30_000,
      );

      // From tsgolint 7.0.2003. It walks the comments too, where TypeScript parses the type of some tags.
      test("no-unnecessary-type-parameters counts a type parameter in the type of a JSDoc tag", async () => {
        const counted = [
          "@returns {T}",
          "@return {T}",
          "@param {T} a",
          "@arg {T} a",
          "@argument {T} a",
          "@type {T}",
          "@this {T}",
          "@throws {T}",
          "@exception {T}",
          "@satisfies {T}",
          "@typedef {T} X",
          "@template {T} U",
          "@implements {T}",
          "@augments {T}",
          "@extends {T}",
          "@returns {T[]}",
          "@returns {Array<T>}",
          "@returns {Map<string, T>}",
          "@returns {{ a: T }}",
          "@returns {(x: T) => void}",
          "@returns {?T}",
          "@returns {T=}",
          "@param {...T} a",
          "@returns {T | string}",
          "@returns {keyof T}",
          "@returns { T }",
          "@returns {A extends B ? T : never}",
          "@returns {A extends B ? never : T}",
          "@returns {{ a?: T }}",
          "@returns {T?}",
        ];
        const ignored = [
          "@enum {T}",
          "@property {T} a",
          "@template T",
          "@see {T}",
          "{@link T}",
          "@unknown {T}",
          "@yields {T}",
          "@deprecated {T}",
          "@returns {T.x}",
          "@returns {x.T}",
          "@returns {typeof T}",
          "@returns {{ T: string }}",
          "@returns {{ T?: string }}",
          "@returns {{ T(): void }}",
          "@returns {(T: string) => void}",
          "@returns {'T'}",
          "@returns {TT}",
          "@returns {string} T",
          "@returns T",
          "text {T}",
        ];
        const members = (tags: string[]) => tags.map(tag => `  /** ${tag} */ m<T = string>(a?: string): T;`);
        const places = [
          `export interface A {`,
          `  /** @returns {T} */ /** second */ a<T = string>(): T;`,
          `  /** first */ /** @returns {T} */ b<T = string>(): T;`,
          `  /** @returns {T} */ <T = string>(): T;`,
          `}`,
          `/** @returns {T} */ export function c<T = string>(): T { return undefined as T; }`,
          `/** @returns {T} */ export default function <T = string>(): T { return undefined as T; }`,
          `export const d = /** @returns {T} */ function <T = string>(): T { return undefined as T; };`,
          `export const e = /** @returns {T} */ <T = string>(): T => undefined as T;`,
          `export const f = {\n/** @returns {T} */ m<T = string>(): T { return undefined as T; } };`,
          `export class G {\n/** @returns {T} */ static m<T = string>(): T { return undefined as T; } }`,
          // These comments belong to something else.
          `export const f2 = { /** @returns {T} */ m<T = string>(): T { return undefined as T; } };`,
          `export class G2 { /** @returns {T} */ static m<T = string>(): T { return undefined as T; } }`,
          `/* @returns {T} */ export function h<T = string>(): T { return undefined as T; }`,
          `/** @returns {T} */ export const i = function <T = string>(): T { return undefined as T; };`,
          `/** @returns {T} */ export type J = <T = string>() => T;`,
          `export type K = /** @returns {T} */ <T = string>() => T;`,
          `export const l = { /** @returns {T} */ p: <T = string>(): T => undefined as T };`,
          `export class M { /** @returns {T} */ p = <T = string>(): T => undefined as T; }`,
          // The only use that's not in the body, so that's where the report is.
          `/** @type {T} */ export class N<T = string> { a?: T; }`,
        ];
        const { raw } = await lint(
          {
            ".oxlintrc.json": rc({ rules: { "typescript/no-unnecessary-type-parameters": "error" } }),
            "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, target: "esnext", module: "esnext" } }),
            "counted.ts": `export interface A {\n${members(counted).join("\n")}\n}\n`,
            "ignored.ts": `export interface A {\n${members(ignored).join("\n")}\n}\n`,
            "places.ts": places.join("\n") + "\n",
          },
          ["-f", "unix", "--type-aware"],
        );
        const at = (file: string) =>
          [...raw.matchAll(/^(\w+\.ts):(\d+):(\d+): /gm)].filter(it => it[1] === file).map(it => `${it[2]}:${it[3]}`);
        expect(at("counted.ts")).toEqual([]);
        expect(at("ignored.ts").map(it => Number(it.split(":")[0]))).toEqual(ignored.map((_, index) => index + 2));
        expect(at("places.ts")).toEqual([
          "14:58",
          "15:63",
          "16:53",
          "17:63",
          "18:55",
          "19:55",
          "20:59",
          "21:58",
          "22:12",
        ]);
      });

      // parentheses.json has code in parentheses that aren't needed, for the type-aware rules that used to treat it
      // differently from the same code without them. parentheses.expected.json is what `bun lint` reports for it.
      test("type-aware rules see through redundant parentheses", async () => {
        const compilerOptions = { strict: true, target: "esnext", module: "esnext", lib: ["esnext", "dom"] };
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        for (const { name, config, files: texts } of parentheses) {
          files[`${name}/.oxlintrc.json`] = JSON.stringify(config);
          files[`${name}/tsconfig.json`] = JSON.stringify({ compilerOptions });
          for (const [path, text] of Object.entries(texts)) files[`${name}/${path}`] = text;
        }
        const { raw } = await lint(files, ["-f", "json", "--type-aware"]);
        expect(foundExactly(raw, Object.keys(parenthesesExpected))).toEqual(parenthesesExpected);
      });

      // messages.json has the messages of oxlint 1.87.0 with tsgolint 7.0.2003.
      test("rules that oxlint shares with ESLint and typescript-eslint print oxlint's messages", async () => {
        const { raw } = await lint(filesOfMessages(messages), ["-f", "json", "--type-aware"]);
        const printed = messagesOf(raw, messages).map((it, index) => `${messages[index].rule} ${it.join(" | ")}`);
        // If the code gets several reports, the entry is about the last one.
        const before = (index: number) => messagesOf(raw, messages)[index].slice(0, messages[index].index ?? 0);
        expect(printed).toEqual(
          messages.map((it, index) => `${it.rule} ${[...before(index), it.message].join(" | ")}`),
        );
        // Every help that's printed is oxlint's, and none is missing.
        const helps = helpsOf(raw, messages).map((it, index) => ({ ...messages[index], printed: it }));
        const wrong = helps.filter(it => it.printed !== undefined && it.printed !== it.help);
        expect(wrong.map(it => [it.rule, it.id])).toEqual([]);
        expect(helps.filter(it => it.printed === undefined && it.help !== undefined).length).toBeLessThanOrEqual(0);
      });

      // The table has hashes of the messages, not their text, so a reworded message would lose its help.
      test("every entry of oxlint's help table belongs to a message that a rule has", () => {
        const root = join(import.meta.dir, "../../../src/lint");
        const unescaped = (text: string) =>
          text.replace(/\\\n\s*/g, "").replace(/\\(.)/g, (_, it) => ({ n: "\n", t: "\t" })[it as "n"] ?? it);
        const byId = new Map<string, Set<string>>();
        for (const file of new Bun.Glob("**/*.rs").scanSync(root)) {
          const text = readFileSync(join(root, file), "utf8");
          for (const [, id, plain, , raw] of text.matchAll(
            /(?:Message::new|\bm)\(\s*"([\w-]*)",\s*(?:"((?:[^"\\]|\\.)*)"|r(#*)"(.*?)"\3)/gs,
          )) {
            if (!byId.has(id)) byId.set(id, new Set());
            byId.get(id)!.add(raw ?? unescaped(plain));
          }
        }
        // An empty line after a message means that its text ends in a line break.
        const ofOxlint = readFileSync(join(root, "oxlint_messages.txt"), "utf8");
        for (const [, id, text, empty] of ofOxlint.matchAll(/^([\w-]+) (.*)\n(\n?)/gm)) {
          if (!byId.has(id)) byId.set(id, new Set());
          byId.get(id)!.add(text + empty);
        }
        const key = (rule: string, id: string, text: string) => {
          const low = (hash: number | bigint) => Number(BigInt.asUintN(32, BigInt(hash)));
          const message = low(Bun.hash.wyhash(text, BigInt(Bun.hash.wyhash(id, 0n))));
          return (low(Bun.hash.wyhash(rule, 0n)) ^ ((message << 16) | (message >>> 16))) >>> 0;
        };
        const table = readFileSync(join(root, "oxlint_help.rs"), "utf8");
        const entries = [...table.matchAll(/^ {4}\(0x([0-9A-F]{8}), .*\), \/\/ (\S+) ?([\w-]*)$/gm)];
        expect(entries.length).toBeGreaterThan(700);
        const lost = entries.filter(
          ([, hash, rule, id]) => ![...(byId.get(id) ?? [])].some(text => key(rule, id, text) === parseInt(hash, 16)),
        );
        expect(lost.map(it => it[0].trim())).toEqual([]);
      });

      test("the help table refers to lines of oxlint_help.txt", () => {
        const root = join(import.meta.dir, "../../../src/lint");
        const lines = readFileSync(join(root, "oxlint_help.txt"), "utf8").split("\n");
        const table = readFileSync(join(root, "oxlint_help.rs"), "utf8");
        const entries = [
          ...table.matchAll(
            /^ {4}\(0x[0-9A-F]{8}, (One|Three|fix_description)\((?:\w+, \w+, )?(\d+)\), (\d)\), \/\//gm,
          ),
        ];
        expect(entries.length).toBe(table.match(/^ {4}\(0x/gm)!.length);
        const wrong = entries.filter(([, kind, line, withValues]) => {
          // Line numbers start at 1. A fix's note is optional, and 0 means there's none.
          const at = Number(line) - 1;
          if (kind === "fix_description" && at < 0) return withValues !== "0";
          // The parts are the help, the label and the note.
          const texts = kind === "Three" ? lines.slice(at, at + 3) : kind === "One" ? [lines[at]] : ["", "", lines[at]];
          const bits = texts.reduce((bits, text, part) => bits | (Number(text?.includes("{{")) << part), 0);
          return !texts.some(Boolean) || bits !== Number(withValues);
        });
        expect(wrong.map(it => it[0])).toEqual([]);
      });

      // This is what oxlint 1.87.0 with tsgolint 7.0.2003 reports.
      test("JavaScript is linted with types even without allowJs, and is `any` to TypeScript that imports it", async () => {
        const { raw } = await lint(
          {
            ".oxlintrc.json": rc({
              rules: { "typescript/no-floating-promises": "error", "typescript/no-unsafe-call": "error" },
            }),
            "tsconfig.json": JSON.stringify({
              compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler" },
              include: ["src"],
            }),
            "src/lib.js": `export async function later() {}\nlater();\n`,
            "src/use.ts": `import { later } from "./lib.js";\nlater();\n`,
            "scripts/out.mjs": `import { later } from "../src/lib.js";\nlater();\n`,
            "scripts/out.cjs": `const { later } = require("../src/lib.js");\nlater();\n`,
          },
          ["-f", "json", "--type-aware"],
        );
        expect(found(raw, ["scripts", "src"])).toEqual({
          scripts: [
            "out.cjs:1:19 typescript(no-unsafe-call)",
            "out.cjs:2:1 typescript(no-floating-promises)",
            "out.mjs:2:1 typescript(no-floating-promises)",
          ],
          src: ["lib.js:2:1 typescript(no-floating-promises)", "use.ts:2:1 typescript(no-unsafe-call)"],
        });
      });

      // This is what oxlint 1.87.0 with tsgolint 7.0.2003 does. There's no program for such a tsconfig.json, so no
      // type-aware rule runs on its files, and nothing is fixed based on types that don't resolve. Each TypeScript
      // error becomes one oxlint error.
      test("a tsconfig.json that TypeScript rejects is an error, and its files are linted without types", async () => {
        const options = `"strict":true,"lib":["esnext"]`;
        const code = "declare const s: string;\nexport const g = s as string;\ndebugger;\n";
        const { raw, exitCode, files } = await lint(
          {
            ".oxlintrc.json": rc({
              rules: { "typescript/no-unnecessary-type-assertion": "error", "no-debugger": "error" },
            }),
            "good/tsconfig.json": `{"compilerOptions":{${options}}}`,
            "good/a.ts": code,
            "removed/tsconfig.json": `{"compilerOptions":{${options},"baseUrl":".","target":"es5","types":["node","bun"]}}`,
            "removed/a.ts": code,
            "base.json": `{"compilerOptions":{${options},"moduleResolution":"node"}}`,
            "inherited/tsconfig.json": `{"extends":"../base.json"}`,
            "inherited/a.ts": code,
            "unknown/tsconfig.json": `{"compilerOptions":{${options},"nope":true}}`,
            "unknown/a.ts": code,
            "unfinished/tsconfig.json": `{"compilerOptions":{${options}}`,
            "unfinished/a.ts": "export {};\n",
            "in-no-project.ts": code,
          },
          ["-f", "json", "--type-aware", "--fix"],
          { reads: ["good/a.ts", "removed/a.ts", "in-no-project.ts"] },
        );
        const removed = "has been removed. Please remove it from your configuration.";
        const see = "\nSee https://github.com/oxc-project/tsgolint/issues/351 for more information.";
        const found = JSON.parse(raw).diagnostics.map((it: any) => {
          const { line, column, length } = it.labels[0]?.span ?? {};
          return [it.filename, line, column, length, it.severity, it.code, it.message, it.help ?? ""].join(" ");
        });
        const invalid = "error typescript(tsconfig-error) Invalid tsconfig";
        expect(found.filter((it: string) => it.includes("tsconfig")).sort()).toEqual([
          `inherited/tsconfig.json    ${invalid} Option 'moduleResolution=node10' ${removed}${see}`,
          `removed/tsconfig.json    ${invalid} Cannot find type definition file for 'bun'.`,
          `removed/tsconfig.json    ${invalid} Cannot find type definition file for 'node'.`,
          `removed/tsconfig.json 1 52 9 ${invalid} Option 'baseUrl' ${removed}${see}`,
          `removed/tsconfig.json 1 75 5 ${invalid} Option 'target=ES5' ${removed}${see}`,
          `unfinished/tsconfig.json 1 52 0 ${invalid} '}' expected.`,
          `unknown/tsconfig.json 1 52 6 ${invalid} Unknown compiler option 'nope'.`,
        ]);
        // Rules that don't need types run everywhere.
        expect(found.filter((it: string) => it.includes("no-debugger")).length).toBe(5);
        const fixed = code.replace(" as string", "");
        expect(files).toEqual({ "good/a.ts": fixed, "removed/a.ts": code, "in-no-project.ts": fixed });
        expect(exitCode).toBe(1);
      });

      // This is oxlint 1.87.0's order with --fix and without types.
      test.each([[["--fix"]], [["--fix", "--type-aware"]]])(
        "the problems that remain after %j are printed in the order the rules ran",
        async flags => {
          const names = ["eqeqeq", "no-empty", "no-unused-vars", "no-var", "no-debugger", "prefer-const"];
          const { stdout, exitCode, files } = await lint(
            {
              ".oxlintrc.json": rc({ rules: Object.fromEntries(names.map(it => [it, "error"])) }),
              "tsconfig.json": `{"compilerOptions":{"strict":true}}`,
              "a.ts":
                "export function f(a: number, b: number) {\n  if (a == b) {\n  }\n  var left = 1;\n  let kept = 2;\n" +
                "  debugger;\n  return a != b;\n}\n",
            },
            ["-f", "unix", ...flags],
            { reads: ["a.ts"] },
          );
          const found = [...stdout.matchAll(/^a\.ts:(\d+:\d+): .*\((.*)\)\]$/gm)].map(it => `${it[1]} ${it[2]}`);
          expect(found).toEqual([
            "4:7 no-unused-vars",
            "5:7 no-unused-vars",
            "2:9 eqeqeq",
            "2:15 no-empty",
            "6:3 no-debugger",
            "7:12 eqeqeq",
          ]);
          expect(files["a.ts"]).toContain("  const left = 1;\n  const kept = 2;\n");
          expect(exitCode).toBe(1);
        },
      );

      // This is what oxlint 1.87.0 with tsgolint 7.0.2003 does. If the two .mjs files were added to the project as root
      // files, each would be an error in the program (6504), and the tsconfig.json would be rejected because of them.
      test("--tsconfig doesn't add files to a project: a file that no project includes stays outside every project", async () => {
        const code = "async function f() { return 1; }\nf();\n";
        const { stdout, exitCode } = await lint(
          {
            ".oxlintrc.json": rc({ rules: { "typescript/no-floating-promises": "error" } }),
            "tsconfig.json": JSON.stringify({
              include: ["src"],
              compilerOptions: { strict: true, lib: ["es2022"], types: [] },
            }),
            "src/a.ts": code,
            "src/b.mjs": code,
            "other/c.ts": code,
            "other/d.mjs": code,
          },
          ["-f", "unix", "--type-aware", "--tsconfig", "./tsconfig.json", "src", "other"],
        );
        const errorLines = stdout.split("\n").filter(it => it.includes("[Error/"));
        expect(errorLines.map(it => it.replace(/: .* \[/, " [")).sort()).toEqual(
          ["other/c.ts", "other/d.mjs", "src/a.ts", "src/b.mjs"].map(
            it => `${it}:2:1 [Error/typescript(no-floating-promises)]`,
          ),
        );
        expect(exitCode).toBe(1);
      });

      // This is what oxlint 1.87.0 with tsgolint 7.0.2003 does. tsgolint finds each file's project itself, and never
      // sees the flag.
      describe("--tsconfig doesn't choose the project that a file is checked in", () => {
        const compilerOptions = {
          strict: true,
          target: "es2023",
          module: "esnext",
          moduleResolution: "bundler",
          noEmit: true,
          types: [],
        };
        const on = (...rules: string[]) =>
          rc({ plugins: ["typescript"], rules: Object.fromEntries(rules.map(it => [`typescript/${it}`, "error"])) });
        const above = (more: object = {}) =>
          JSON.stringify({ compilerOptions: { ...compilerOptions, ...more }, include: ["src/**/*"] });
        const nearer = (compilerOptions: object, include: string[]) =>
          JSON.stringify({ extends: "../tsconfig.json", compilerOptions, include });

        // Each row ends with what's reported if the file is checked with `tsconfig.json`. With `src/tsconfig.json`
        // nothing is reported.
        test.each<[string, Record<string, string>, string[]]>([
          [
            "jsx, for a type imported from a .tsx file",
            {
              ".oxlintrc.json": on("no-redundant-type-constituents"),
              "package.json": `{"type":"module"}`,
              "tsconfig.json": above({
                module: "nodenext",
                moduleResolution: undefined,
                allowImportingTsExtensions: true,
                rootDir: ".",
              }),
              "src/tsconfig.json": nearer({ jsx: "preserve" }, ["*.ts", "*.tsx"]),
              "src/view.ts": `export type { Item } from "./view.tsx";\n`,
              "src/view.tsx": `export interface Item { label: string }\ndeclare global { interface WidgetMap { control: Item } }\n`,
              "src/consumer.ts":
                `import type { Item } from "./view.ts";\nexport type MaybeItem = Item | null;\n` +
                `type Properties<T> = {[K in keyof T]: T[K]};\n` +
                `export type Control = Properties<WidgetMap["control"]> & {optional?: boolean};\n`,
            },
            [
              "consumer.ts:2:25 typescript(no-redundant-type-constituents)",
              "consumer.ts:4:23 typescript(no-redundant-type-constituents)",
            ],
          ],
          [
            "allowJs, for a function imported from a .mjs file",
            {
              ".oxlintrc.json": on("no-unsafe-call", "no-unsafe-assignment"),
              "tsconfig.json": above(),
              "src/tsconfig.json": nearer({ allowJs: true }, ["*.ts", "*.mjs"]),
              "src/lib.mjs": `export function make() { return "text"; }\n`,
              "src/use.ts": `import { make } from "./lib.mjs";\nexport const value = make();\n`,
            },
            ["use.ts:2:22 typescript(no-unsafe-assignment)", "use.ts:2:22 typescript(no-unsafe-call)"],
          ],
          [
            "jsx and jsxImportSource, for a type inferred from an element's children",
            {
              ".oxlintrc.json": on("restrict-template-expressions"),
              "tsconfig.json": above(),
              "src/tsconfig.json": nearer({ jsx: "react-jsx", jsxImportSource: "mini" }, ["*.tsx"]),
              "node_modules/mini/package.json": `{"name":"mini","version":"1.0.0","exports":{"./jsx-runtime":{"types":"./jsx-runtime.d.ts"}}}`,
              "node_modules/mini/jsx-runtime.d.ts":
                `export declare namespace JSX {\n  type Element = string;\n  interface ElementChildrenAttribute { children: {} }\n` +
                `  interface IntrinsicElements {}\n}\nexport declare function jsx(type: unknown, props: unknown): string;\n`,
              "src/view.tsx":
                `declare function Memo<T>(props: { children: () => T; then: (value: T) => string }): string;\n` +
                'export const view = <Memo then={value => `${value}`}>{() => "text"}</Memo>;\n',
            },
            ["view.tsx:2:45 typescript(restrict-template-expressions)"],
          ],
          [
            "paths, to a declaration file instead of its source",
            {
              ".oxlintrc.json": on("unbound-method"),
              "tsconfig.json": above({ paths: { lib: ["./lib/source.ts"] } }),
              "src/tsconfig.json": nearer({ paths: { lib: ["../lib/emitted.d.ts"] } }, ["*.ts"]),
              "lib/source.ts": `export function make() { return { release() {} } as const; }\n`,
              "lib/emitted.d.ts": `export declare function make(): { readonly release: () => void };\n`,
              "src/use.ts": `import { make } from "lib";\nexport const release = make().release;\n`,
            },
            ["use.ts:2:31 typescript(unbound-method)"],
          ],
        ])("the nearest tsconfig.json is used when it sets %s", async (_, files, withParentTsconfig) => {
          const { "src/tsconfig.json": _nearer, ...withoutTheNearer } = files;
          const run = async (files: Record<string, string>, ...flags: string[]) =>
            found((await lint(files, ["-f", "json", "--type-aware", ...flags, "src"])).raw, ["src"]).src;
          expect(
            await Promise.all([
              run(files),
              run(files, "--tsconfig=tsconfig.json"),
              run(files, "--tsconfig=src/tsconfig.json"),
              run(withoutTheNearer),
            ]),
          ).toEqual([[], [], [], withParentTsconfig]);
        });

        // Each project includes its own declaration of `which`, so the type of `which` shows which project a file was
        // checked in.
        const project = (marker: string, include: string[], more: object = {}) =>
          JSON.stringify({ compilerOptions: { strict: true, types: [], ...more }, include: [marker, ...include] });
        const solution = (path: string) => JSON.stringify({ files: [], references: [{ path }] });
        const names = ["top", "everything", "nearer", "leavesOut", "referenced", "ofFlag"];
        const directories = ["src/included", "src/left-out", "src/none", "src/solution", "outside"];
        const marked = {
          ...Object.fromEntries(names.map(it => [`markers/${it}.d.ts`, `declare const which: { ${it}: 1 };\n`])),
          ...Object.fromEntries(directories.map(it => [`${it}/a.ts`, "export const text = `${which}`;\n"])),
          "tsconfig.json": project("markers/top.d.ts", ["src/**/*"]),
          "everything.json": project("markers/everything.d.ts", ["src/**/*", "outside/**/*"]),
          "src/included/tsconfig.json": project("../../markers/nearer.d.ts", ["*.ts"]),
          "src/left-out/tsconfig.json": project("../../markers/leavesOut.d.ts", ["other.ts"]),
          "src/left-out/other.ts": "export {};\n",
          "src/solution/tsconfig.json": solution("./app.json"),
          "src/solution/app.json": project("../../markers/referenced.d.ts", ["*.ts"], {
            composite: true,
            outDir: "out",
          }),
          "references.json": solution("./src/none/lib.json"),
          "src/none/lib.json": project("../../markers/ofFlag.d.ts", ["*.ts"], { composite: true, outDir: "out" }),
        };

        test("the project is the nearest tsconfig.json that includes the file, or one that it references, whatever --tsconfig points to", async () => {
          const files = { ".oxlintrc.json": on("restrict-template-expressions"), ...marked };
          const flags = [
            [],
            ["--tsconfig", "tsconfig.json"],
            ["--tsconfig", "everything.json"],
            ["--tsconfig", "references.json"],
            ["--tsconfig", "src/included/tsconfig.json"],
            ["--tsconfig", "src/left-out/tsconfig.json"],
            ["--tsconfig", "src/solution/tsconfig.json"],
            ["-p", "everything.json"],
          ];
          const runs = await Promise.all(
            flags.map(it => lint(files, ["-f", "json", "--type-aware", ...it, ...directories])),
          );
          const types = (raw: string) =>
            Object.fromEntries(
              (JSON.parse(raw).diagnostics as { filename: string; labels: { label: string }[] }[])
                .map((it): [string, string] => [it.filename, it.labels[0].label])
                .sort(),
            );
          // outside/a.ts isn't in any project, so `which` isn't declared there.
          const expected = {
            "src/included/a.ts": "Type: { nearer: 1; }",
            "src/left-out/a.ts": "Type: { top: 1; }",
            "src/none/a.ts": "Type: { top: 1; }",
            "src/solution/a.ts": "Type: { referenced: 1; }",
          };
          expect(runs.map(it => types(it.raw))).toEqual(flags.map(() => expected));
        });

        test("without an oxlint config, every file is checked in the --tsconfig project, even a file that it doesn't include", async () => {
          const types = async (...flags: string[]) => {
            const rule = ["--rule", "@typescript-eslint/restrict-template-expressions: error"];
            const { stdout } = await lint(marked, ["-f", "unix", ...rule, ...flags, ...directories]);
            return [...stdout.matchAll(/^<dir>\/(.*):1:24: Invalid type "\{ (\w+): 1; \}"/gm)].map(
              it => `${it[1]} ${it[2]}`,
            );
          };
          const all = (name: string) => directories.map(it => `${it}/a.ts ${name}`).sort();
          expect(
            await Promise.all([
              types(),
              types("--tsconfig", "everything.json"),
              types("--tsconfig", "src/included/tsconfig.json"),
            ]),
          ).toEqual([
            [
              "outside/a.ts top",
              "src/included/a.ts nearer",
              "src/left-out/a.ts leavesOut",
              "src/none/a.ts top",
              "src/solution/a.ts referenced",
            ],
            all("everything"),
            all("nearer"),
          ]);
        });

        // This is what oxlint 1.87.0 uses the flag for instead.
        test("every file's imports are resolved with the --tsconfig file, or with the first project it references that includes the file", async () => {
          const aliases = (to: string, more: object) =>
            JSON.stringify({ compilerOptions: { paths: { "@lib/*": [`${to}/*`] } }, ...more });
          const code = `import * as lib from "@lib/x";\nexport const all = [lib.one, lib.two, lib.three];\n`;
          const files = {
            ".oxlintrc.json": rc({ plugins: ["import"], rules: { "import/namespace": "error" } }),
            "one/x.ts": "export const one = 1;\n",
            "two/x.ts": "export const two = 2;\n",
            "three/x.ts": "export const three = 3;\n",
            "tsconfig.json": JSON.stringify({ include: ["src/**/*"] }),
            "aliases.json": aliases("./one", {
              include: ["src/**/*"],
              references: [{ path: "./src/sub/referenced.json" }],
            }),
            "src/a.ts": code,
            "src/own/tsconfig.json": aliases("../../two", {}),
            "src/own/b.ts": code,
            "src/sub/referenced.json": aliases("../../three", { include: ["*.ts"] }),
            "src/sub/c.ts": code,
            "src/sub/deep/d.ts": code,
            "outside/e.ts": code,
            // A package's own imports aren't resolved with it.
            "node_modules/dep/package.json": `{"name":"dep","version":"1.0.0","main":"index.js","type":"module"}`,
            "node_modules/dep/index.js": `export * from "@lib/x";\nexport const own = 1;\n`,
            "src/f.js": `import * as dep from "dep";\nexport const all = [dep.own, dep.one];\n`,
          };
          const missing = async (...flags: string[]) => {
            const { raw } = await lint(files, ["-f", "json", ...flags, "src", "outside"]);
            const byFile: Record<string, string[]> = {};
            for (const it of JSON.parse(raw).diagnostics as { filename: string; message: string }[])
              (byFile[it.filename] ??= []).push(it.message.slice(1, it.message.indexOf('"', 1)));
            return Object.fromEntries(Object.entries(byFile).map(([name, names]) => [name, names.sort().join(" ")]));
          };
          expect(
            await Promise.all([
              missing(),
              missing("--tsconfig", "tsconfig.json"),
              missing("--tsconfig", "aliases.json"),
              missing("--tsconfig", join("src", "own", "tsconfig.json")),
            ]),
          ).toEqual([
            { "src/f.js": "one", "src/own/b.ts": "one three" },
            { "src/f.js": "one" },
            {
              "outside/e.ts": "three two",
              "src/a.ts": "three two",
              "src/f.js": "one",
              "src/own/b.ts": "three two",
              "src/sub/c.ts": "one two",
              "src/sub/deep/d.ts": "three two",
            },
            {
              "outside/e.ts": "one three",
              "src/a.ts": "one three",
              "src/f.js": "one",
              "src/own/b.ts": "one three",
              "src/sub/c.ts": "one three",
              "src/sub/deep/d.ts": "one three",
            },
          ]);
        });
      });

      describe("a file that the nearest tsconfig.json doesn't include", () => {
        const compilerOptions = { strict: true, lib: ["es2022"], types: [] };
        // A promise declared in a project is only a promise in that project's program, so the lines reported in
        // `config.ts` show which program it was checked in. `src/b.ts` is always reported.
        const files = {
          ".oxlintrc.json": rc({ rules: { "typescript/no-floating-promises": "error" } }),
          // Without `include` it includes everything.
          "tsconfig.json": JSON.stringify({ compilerOptions, exclude: ["dist"] }),
          "other/top.d.ts": "declare const ofTheTop: Promise<void>;\n",
          "packages/tsconfig.json": JSON.stringify({ compilerOptions, include: ["between"] }),
          "packages/between/between.d.ts": "declare const ofTheOneBetween: Promise<void>;\n",
          "packages/a/tsconfig.json": JSON.stringify({ compilerOptions, include: ["src"] }),
          "packages/a/all.json": JSON.stringify({ extends: "./tsconfig.json", include: ["**/*"] }),
          "packages/a/src.json": JSON.stringify({ extends: "./tsconfig.json", include: ["src"] }),
          "packages/a/src/a.d.ts": "declare const ofThePackage: Promise<void>;\n",
          "packages/a/src/b.ts": "ofThePackage;\nexport {};\n",
          "packages/a/config.ts": "ofTheTop;\nofTheOneBetween;\nofThePackage;\nexport {};\n",
        };
        const between = JSON.stringify({ compilerOptions, include: ["between", "a/config.ts"] });

        // This is what oxlint 1.87.0 with tsgolint 7.0.2003 does.
        test.each([
          ["is checked in the nearest parent project that includes it", {}, [], [1, 2, 3]],
          ["isn't checked in a project above that one", { "packages/tsconfig.json": between }, [], [2]],
          [
            "isn't checked in the --tsconfig project, even though it includes the file",
            {},
            ["--tsconfig", "all.json"],
            [1, 2, 3],
          ],
          [
            "is still checked in a project if the --tsconfig project doesn't include it",
            {},
            ["--tsconfig", "src.json"],
            [1, 2, 3],
          ],
        ])("%s", async (_, others, flags, lines) => {
          const args = ["-f", "unix", "--type-aware", ...flags, "."];
          const { stdout, stderr, exitCode } = await lint({ ...files, ...others }, args, { cwd: "packages/a" });
          const errorLines = stdout.split("\n").filter(it => it.includes("[Error/"));
          expect({ errors: errorLines.map(it => it.replace(/: .* \[/, " [")), stderr, exitCode }).toEqual({
            errors: [...lines.map(line => `config.ts:${line}:1`), "src/b.ts:1:1"].map(
              it => `${it} [Error/typescript(no-floating-promises)]`,
            ),
            stderr: "",
            exitCode: 1,
          });
        });

        const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`other/${i}.ts`, "export {};\n"]));
        const withInclude = JSON.stringify({ compilerOptions, include: ["**/*"] });
        const warning = `warn: Loaded 1,005 files in <time> to lint config.ts
  ../../tsconfig.json has no "include", so it covers every file under it.
  To speed this up, add "include" to it.`;
        test.each([
          ["warns that a thousand files were loaded to lint it", {}, [], "packages/a", warning],
          ["doesn't warn if that tsconfig.json has an include", { "tsconfig.json": withInclude }, [], "packages/a", ""],
          ["also warns with --tsconfig", {}, ["--tsconfig", "all.json"], "packages/a", warning],
          ["doesn't warn with --silent", {}, ["--silent"], "packages/a", ""],
          ["doesn't warn if all the loaded files are linted", {}, [], ".", ""],
          ["also warns if the file is passed as an argument", {}, ["config.ts", "src/b.ts"], "packages/a", warning],
        ])("%s", async (_, others, flags, cwd, expected) => {
          const paths = flags.some(it => it.endsWith(".ts")) ? [] : ["."];
          const args = ["-f", "unix", "--type-aware", ...flags, ...paths];
          const { stderr, exitCode } = await lint({ ...files, ...many, ...others }, args, { cwd });
          expect({ stderr: stderr.replace(/ in [\d.]+m?s /, " in <time> "), exitCode }).toEqual({
            stderr: expected,
            exitCode: 1,
          });
        });

        // Without an oxlint config, --tsconfig sets the project of every file, so passing it helps.
        const forEslint = `export default [{
          files: ["**/*.ts"],
          plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
          languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
          rules: { "@typescript-eslint/no-floating-promises": "error" },
        }];`;
        describe.each([
          ["no config", {}],
          ["an ESLint config", { "eslint.config.js": forEslint }],
        ])("with %s, the warning", (_, configured) => {
          const loaded = `warn: Loaded 1,001 files in <time> to lint sub/a.ts
  tsconfig.json has no "include", so it covers every file under it.
  To speed this up, add "include" to it`;
          test.each([
            ["suggests --tsconfig", [], `${loaded} or pass --tsconfig.`],
            ["isn't printed with --tsconfig", ["--tsconfig", "sub.json"], ""],
            [
              "doesn't suggest --tsconfig if that file has no include either",
              ["--tsconfig", "tsconfig.json"],
              `${loaded}.`,
            ],
          ])("%s", async (_, flags, expected) => {
            const { stderr, exitCode } = await lint(
              {
                ...configured,
                ...many,
                "tsconfig.json": JSON.stringify({ compilerOptions }),
                "sub.json": JSON.stringify({ compilerOptions, include: ["sub"] }),
                "sub/a.ts": "debugger;\nexport {};\n",
              },
              ["--type-aware", "--rule", "no-debugger: error", ...flags, "sub"],
            );
            const warning = /^warn: .*(\n  .*)*/m.exec(stderr)?.[0] ?? "";
            expect({ warning: warning.replace(/ in [\d.]+m?s /, " in <time> "), exitCode }).toEqual({
              warning: expected,
              exitCode: 1,
            });
          });
        });

        // The warning needs at least a thousand loaded files, and at least a hundred per linted file.
        test.each([
          [1000, 1, [], true],
          [999, 1, [], false],
          [1000, 10, [], true],
          [1000, 11, [], false],
          // The second pass only lints the one file that was fixed, and that file is counted once. There's no second
          // pass with an oxlint config.
          [1000, 10, ["--fix"], true],
          [1000, 11, ["--fix"], false],
        ])("%d files loaded, %d of them linted, flags %j: warns %p", async (all, linted, flags, warns) => {
          const names = Array.from({ length: all }, (_, i) => (i < linted ? `sub/${i}.ts` : `other/${i}.ts`));
          const { stderr, exitCode } = await lint(
            {
              "tsconfig.json": JSON.stringify({ compilerOptions }),
              ...Object.fromEntries(names.map(name => [name, "export {};\n"])),
              "sub/0.ts": "debugger;\nvar b = 1;\nexport { b };\n",
            },
            ["--type-aware", "--rule", "no-var: error", "--rule", "no-debugger: error", ...flags, "sub"],
          );
          const warnings = stderr.split("\n").filter(it => it.startsWith("warn: "));
          const what = linted === 1 ? "sub/0.ts" : `${linted} files (sub/0.ts, ..)`;
          const expected = `warn: Loaded ${all.toLocaleString("en-US")} files in <time> to lint ${what}`;
          expect({
            warnings: warnings.map(it => it.replace(/ in [\d.]+m?s /, " in <time> ")),
            exitCode,
          }).toEqual({ warnings: warns ? [expected] : [], exitCode: 1 });
        });
      });

      // A file is parsed once for all the projects in a run that parse it the same way. Each of these pairs of projects
      // parses it differently.
      describe("a file in two projects is checked with each project's own options", () => {
        const project = (more: object, include: string[]) =>
          JSON.stringify({
            compilerOptions: {
              strict: true,
              noEmit: true,
              module: "esnext",
              moduleResolution: "bundler",
              target: "es2022",
              types: [],
              lib: ["es2022"],
              ...more,
            },
            include,
          });

        // The shared file has no `import` or `export`. One project treats it as a script, so `use.ts` sees its
        // variable, and the other treats it as a module.
        test.each([
          ["moduleDetection", { moduleDetection: "force" }, { moduleDetection: "legacy" }, "p.ts", "1"],
          ["jsx", { jsx: "react-jsx" }, { jsx: "preserve" }, "p.tsx", "<a />"],
          ["the type in its package.json", { module: "nodenext", moduleResolution: "nodenext" }, {}, "p.ts", "1"],
        ])("it's a script or a module depending on %s", async (_, asModule, asScript, name, value) => {
          const run = async (a: object, b: object) => {
            const { raw } = await lint(
              {
                ".oxlintrc.json": rc({ rules: { "typescript/no-floating-promises": "error" } }),
                "a/tsconfig.json": project(a, ["*.ts", `../shared/${name}`]),
                "a/use.ts": "shared;\nexport {};\n",
                "b/tsconfig.json": project(b, ["*.ts", `../shared/${name}`]),
                "b/use.ts": "shared;\nexport {};\n",
                "shared/package.json": `{ "type": "module" }`,
                [`shared/${name}`]: `const shared = Promise.resolve(${value});\n`,
              },
              ["-f", "json", "--type-aware"],
            );
            return found(raw, ["a", "b", "shared"]);
          };
          const reported = ["use.ts:1:1 typescript(no-floating-promises)"];
          expect(await Promise.all([run(asModule, asScript), run(asScript, asModule)])).toEqual([
            { a: [], b: reported, shared: [] },
            { a: reported, b: [], shared: [] },
          ]);
        });

        // A program treats two copies of the same version of a package as one file, and a private name belongs to one
        // class. Both projects have both copies.
        test("two copies of a package are one file in both projects", async () => {
          const pkg = {
            "package.json": `{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }`,
            "index.d.ts": `export declare class C {\n  #secret;\n  later(): Promise<void>;\n}\n`,
          };
          const use = `import { make } from "dep";\nimport { C } from "pkg";\nexport const c: C = make();\nc.later();\n`;
          const { raw } = await lint(
            {
              ".oxlintrc.json": rc({ rules: { "typescript/no-floating-promises": "error" } }),
              ...Object.fromEntries(Object.entries(pkg).map(([name, text]) => [`node_modules/pkg/${name}`, text])),
              ...Object.fromEntries(
                Object.entries(pkg).map(([name, text]) => [`node_modules/dep/node_modules/pkg/${name}`, text]),
              ),
              "node_modules/dep/package.json": `{ "name": "dep", "version": "1.0.0", "types": "index.d.ts" }`,
              "node_modules/dep/index.d.ts": `import { C } from "pkg";\nexport declare function make(): C;\n`,
              "a/tsconfig.json": project({}, ["*.ts"]),
              "a/use.ts": use,
              "b/tsconfig.json": project({}, ["*.ts"]),
              "b/use.ts": use,
            },
            ["-f", "json", "--type-aware", "--type-check"],
          );
          const reported = ["use.ts:4:1 typescript(no-floating-promises)"];
          expect(found(raw, ["a", "b"])).toEqual({ a: reported, b: reported });
        });

        // Each project imports the other's `own.ts`, which has the same text as its own, before or after the other
        // project reads it.
        test.each([
          [
            "experimentalDecorators",
            {},
            { experimentalDecorators: true },
            "declare const dec: any;\nexport class C {\n  constructor(@dec x: number) {}\n}\n",
            { a: ["own.ts:3:15 typescript(TS1206)"], b: [] },
          ],
          [
            "useDefineForClassFields",
            { useDefineForClassFields: true },
            { useDefineForClassFields: false },
            "const y = 1;\nexport class C {\n  x = y;\n  constructor(y: string) {}\n}\n",
            { a: [], b: ["own.ts:3:7 typescript(TS2301)"] },
          ],
          [
            "a target before ES2020",
            {},
            { target: "es2019" },
            "declare const o: { x?: number } | undefined;\nexport function f(a = o?.x, b = () => a) {\n  var o = 1;\n  return [a, b, o];\n}\n",
            {
              a: [],
              b: ["own.ts:2:23 typescript(TS2373)", "own.ts:2:23 typescript(TS2454)", "own.ts:2:26 typescript(TS2339)"],
            },
          ],
          [
            "a target before ES2017",
            {},
            { target: "es2016", lib: ["es2017"] },
            "declare const o: { x: number };\nexport function f({ ...r } = o) {\n  var o = 1;\n  return [r, o];\n}\n",
            {
              a: [],
              b: ["own.ts:2:24 typescript(TS2700)", "own.ts:2:30 typescript(TS2373)", "own.ts:2:30 typescript(TS2454)"],
            },
          ],
        ])("only one of the projects has %s", async (_, a, b, text, errors) => {
          const { raw } = await lint(
            {
              ".oxlintrc.json": rc({ rules: {} }),
              "a/tsconfig.json": project(a, ["*.ts"]),
              "a/own.ts": text,
              "a/use.ts": `import "../b/own";\n`,
              "b/tsconfig.json": project(b, ["*.ts"]),
              "b/own.ts": text,
              "b/use.ts": `import "../a/own";\n`,
            },
            ["-f", "json", "--type-aware", "--type-check"],
          );
          expect(found(raw, ["a", "b"])).toEqual(errors);
        });
      });

      // A run's projects are loaded and checked in parallel.
      test("with many projects, every thread count reports the same, and each file is checked in its own project", async () => {
        const compilerOptions = { strict: true, lib: ["es2022"], types: [] };
        const project = JSON.stringify({ compilerOptions, include: ["src"] });
        const files: Record<string, string> = {
          ".oxlintrc.json": rc({ rules: { "typescript/no-floating-promises": "error" } }),
          "broken/tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, lib: ["es1"] } }),
          "broken/a.ts": "Promise.resolve();\n",
          // These two aren't in any project, so they form one program.
          "outside/global.ts": "const ofNoProject = Promise.resolve();\n",
          "outside/a.ts": "ofNoProject;\nof0;\n",
          // It has most of the files, so it gets several threads.
          "large/tsconfig.json": project,
          "large/src/own.d.ts": "declare const ofLarge: Promise<void>;\n",
        };
        const expected = ["broken/tsconfig.json:1:42 tsconfig-error", "outside/a.ts:1:1 no-floating-promises"];
        for (let i = 0; i < 40; i++) {
          files[`large/src/${i}.ts`] = "ofLarge;\nof0;\nexport {};\n";
          expected.push(`large/src/${i}.ts:1:1 no-floating-promises`);
        }
        // A promise that a project declares is only a promise in that project's program.
        for (let i = 0; i < 12; i++) {
          files[`small/${i}/tsconfig.json`] = project;
          files[`small/${i}/src/own.d.ts`] = `declare const of${i}: Promise<void>;\n`;
          files[`small/${i}/src/a.ts`] = `of${i};\nof${(i + 1) % 12};\nofLarge;\nofNoProject;\nexport {};\n`;
          expected.push(`small/${i}/src/a.ts:1:1 no-floating-promises`);
        }
        const runs = await Promise.all(
          [1, 2, 3, 8, 32].map(threads => lint(files, ["-f", "unix", "--type-aware", "--threads", `${threads}`])),
        );
        const reports = [...runs[0].stdout.matchAll(/^(\S+:\d+:\d+): .*\((.*)\)\]$/gm)].map(it => `${it[1]} ${it[2]}`);
        expect(reports.sort()).toEqual(expected.sort());
        expect(runs.map(it => [it.stdout, it.stderr, it.exitCode])).toEqual(runs.map(() => [runs[0].stdout, "", 1]));
      });

      // TypeScript's parser reports `assert`, but oxc accepts it. The expected output is from oxlint 1.87.0 with
      // tsgolint 7.0.2003.
      const cycle = 'import { y } from "./b.js";\nString(y);\n';
      const twice = "let r = 1;\nlet r = 2;\n";
      test.each([
        ["nothing else in it", "", ["b.js:1:10 named", "b.js:2:8 default", "b.js:4:38 namespace"]],
        [
          "an import cycle",
          cycle,
          ["a.js:1:19 no-cycle", "b.js:1:10 named", "b.js:1:25 no-cycle", "b.js:2:8 default", "b.js:4:38 namespace"],
        ],
        // oxc rejects the file, so oxlint doesn't know what it imports or exports.
        ["a name declared twice", twice, ["a.js:1:5"]],
        ["a name declared twice and an import cycle", cycle + twice, ["a.js:3:5"]],
      ])(
        "with --type-aware, imports from a file with `assert {}` are checked the same at every thread count: %s",
        async (_, before, expected) => {
          const compilerOptions = { strict: true, noEmit: true, lib: ["es2015"], types: [], allowJs: true };
          const rules = ["import/named", "import/default", "import/namespace", "import/no-cycle"];
          const files = {
            ".oxlintrc.json": rc({
              plugins: ["import", "typescript"],
              rules: Object.fromEntries([...rules, "typescript/no-floating-promises"].map(it => [it, "error"])),
            }),
            "tsconfig.json": JSON.stringify({
              compilerOptions: { ...compilerOptions, resolveJsonModule: true, moduleResolution: "bundler" },
            }),
            "d.json": "{}\n",
            "a.js": `${before}import json from "./d.json" assert { type: "json" };\nexport const x = json;\n`,
            "b.js":
              'import { missing } from "./a.js";\nimport none from "./a.js";\nimport * as all from "./a.js";\n' +
              "export const y = [missing, none, all.nope];\n",
          };
          const runs = await Promise.all(
            [1, 2, 2, 8, 8].map(threads => lint(files, ["-f", "unix", "--type-aware", "--threads", `${threads}`])),
          );
          const reportsIn = (stdout: string) =>
            [...stdout.matchAll(/^(\S+:\d+:\d+): .*?(?:\((.*)\))?\]$/gm)]
              .map(it => it.slice(1).join(" ").trim())
              .sort();
          expect(runs.map(it => reportsIn(it.stdout))).toEqual(runs.map(() => expected));
          expect(runs.map(it => [it.stdout, it.stderr, it.exitCode])).toEqual(runs.map(() => [runs[0].stdout, "", 1]));
        },
      );

      const fixKinds = (Object.keys(flagSets) as (keyof typeof flagSets)[]).flatMap(flags =>
        [false, true].map((typed): [keyof typeof flagSets, boolean] => [flags, typed]),
      );
      test.serial.each(fixKinds)(
        "the `%s` flags make the same changes as oxlint (type-aware rules: %p)",
        async (flags, typed) => {
          // fixes.expected.json has the files as fixed by oxlint 1.87.0 with tsgolint 7.0.2003.
          const some = fixCases
            .map((it, index) => ({ it, directory: directoryOf(index) }))
            .filter(({ it }) => !!it.typed === typed);
          expect(some.length).toBeGreaterThan(5);
          const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
          for (const { it, directory } of some) {
            for (const [path, text] of Object.entries(filesOf(it))) files[`${directory}/${path}`] = text;
          }
          const reads = some.map(({ it, directory }) => `${directory}/${it.file}`);
          const result = await lint(files, [...flagSets[flags], ...(typed ? ["--type-aware"] : [])], { reads });
          expect(result.files).toEqual(
            Object.fromEntries(
              some.map(({ it, directory }) => [
                `${directory}/${it.file}`,
                whatOxlintFixes[directory as keyof typeof whatOxlintFixes][flags],
              ]),
            ),
          );
        },
        isDebug || isASAN ? 120_000 : 30_000,
      );

      // tsgolint's fix writes code that doesn't parse or that behaves differently. `bun lint` reports the same problem,
      // and either doesn't fix it or writes code that behaves the same.
      test("doesn't copy tsgolint's fixes that change what the code does", async () => {
        const shapes: [rule: string, file: string, text: string, fixed?: string, options?: object][] = [
          // `exec` returns one match where `match` returned all of them.
          ["prefer-regexp-exec", "a.ts", "declare const s: string;\nexport const a = s.match(new RegExp(/x/g));\n"],
          [
            "prefer-regexp-exec",
            "a.ts",
            "declare const s: string;\nexport const a = s.match(new RegExp(/x/g, undefined));\n",
          ],
          // `p` is `/b+/` at that point, but tsgolint writes `s.includes('abc')`.
          [
            "prefer-includes",
            "a.ts",
            "declare const s: string;\nlet p = /abc/;\np = /b+/;\nexport const a = p.test(s);\n",
          ],
          [
            "prefer-string-starts-ends-with",
            "a.ts",
            "declare const s: string;\nlet p = /^a/;\np = /b/;\nexport const a = p.test(s);\n",
          ],
          // `<Icons["default"] />` doesn't parse.
          [
            "dot-notation",
            "a.tsx",
            "declare const Icons: { default: () => null };\nexport const a = <Icons.default />;\n",
            undefined,
            { allowKeywords: false },
          ],
          // An `await` in a parameter doesn't parse.
          [
            "no-misused-spread",
            "a.ts",
            "declare const p: Promise<{ a: 1 }>;\nexport async function f(o = { ...p }) {\n  return o;\n}\n",
          ],
        ];
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        shapes.forEach(([rule, file, text, , options], index) => {
          const it = {
            rule: `typescript/${rule}`,
            file,
            text,
            typed: true,
            options,
            compilerOptions: { jsx: "preserve" },
          };
          for (const [path, text] of Object.entries(filesOf(it))) files[`${index}/${path}`] = text;
        });
        const { raw } = await lint(files, ["-f", "json", "--type-aware"]);
        const reported = shapes.map((_, index) =>
          JSON.parse(raw)
            .diagnostics.filter((it: { filename: string }) => it.filename.startsWith(`${index}/`))
            .map((it: { code: string }) => it.code),
        );
        expect(reported).toEqual(shapes.map(([rule]) => [`typescript(${rule})`]));
        const reads = shapes.map(([, file], index) => `${index}/${file}`);
        const result = await lint(files, ["--fix-dangerously", "--type-aware"], { reads });
        expect(result.files).toEqual(
          Object.fromEntries(shapes.map(([, file, text, fixed], index) => [`${index}/${file}`, fixed ?? text])),
        );
      });

      test("redundant parentheses don't change what a type-aware rule reports", async () => {
        const pairs: [rule: string, plain: string, parenthesized: string, reports: number][] = [
          [
            "require-array-sort-compare",
            "declare const a: number[];\na.sort();\n",
            "declare const a: number[];\n(a.sort)();\n",
            1,
          ],
          [
            "dot-notation",
            'declare const a: { b: number };\nexport const c = a["b"];\n',
            'declare const a: { b: number };\nexport const c = a[("b")];\n',
            1,
          ],
          [
            "use-unknown-in-catch-callback-variable",
            "declare const p: Promise<number>;\nvoid p.catch((e) => e);\n",
            "declare const p: Promise<number>;\nvoid (p.catch)((e) => e);\n",
            1,
          ],
          [
            "prefer-reduce-type-parameter",
            "declare const a: number[];\nexport const r = a.reduce((x, y) => x.concat(y), [] as number[]);\n",
            "declare const a: number[];\nexport const r = a.reduce((x, y) => x.concat(y), ([] as number[]));\n",
            1,
          ],
          ["no-implied-eval", 'setTimeout("alert(1)", 1);\n', '(setTimeout)("alert(1)", 1);\n', 1],
          [
            "no-duplicate-type-constituents",
            "export function f(a?: string | undefined) {\n  return a;\n}\n",
            "export function f(a?: (string | undefined)) {\n  return a;\n}\n",
            1,
          ],
          [
            "prefer-regexp-exec",
            "declare const s: string;\nexport const m = s.match(/x/);\n",
            "declare const s: string;\nexport const m = (s.match)(/x/);\n",
            1,
          ],
          [
            "prefer-regexp-exec",
            'declare const s: string;\nconst r = RegExp("a");\nexport const m = s.match(r);\n',
            'declare const s: string;\nconst r = (RegExp)("a");\nexport const m = s.match(r);\n',
            1,
          ],
          [
            "await-thenable",
            "export async function f() {\n  await Promise.all([1, 2]);\n}\n",
            "export async function f() {\n  await Promise.all(([1, 2]));\n}\n",
            2,
          ],
        ];
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        pairs.forEach(([rule, plain, parenthesized], index) => {
          for (const [name, text] of [
            ["plain", plain],
            ["parenthesized", parenthesized],
          ]) {
            const it = { rule: `typescript/${rule}`, file: "a.ts", text, typed: true };
            for (const [path, text] of Object.entries(filesOf(it))) files[`${index}-${name}/${path}`] = text;
          }
        });
        const { raw } = await lint(files, ["-f", "json", "--type-aware"]);
        const reported = (directory: string) =>
          JSON.parse(raw)
            .diagnostics.filter((it: { filename: string }) => it.filename.startsWith(`${directory}/`))
            .map((it: { code: string }) => it.code);
        const expected = pairs.map(([rule, , , reports]) =>
          Array.from({ length: reports }, () => `typescript(${rule})`),
        );
        expect(pairs.map((_, index) => reported(`${index}-plain`))).toEqual(expected);
        expect(pairs.map((_, index) => reported(`${index}-parenthesized`))).toEqual(expected);
      });

      test("unbound-method doesn't report RegExp.escape and the other newer built-ins that are bound", async () => {
        const it = {
          rule: "typescript/unbound-method",
          file: "a.ts",
          text: "export const all = [RegExp.escape, Atomics.pause, Math.f16round, Intl.DurationFormat];\n",
          typed: true,
          compilerOptions: { lib: ["esnext"] },
        };
        const { raw } = await lint(filesOf(it), ["-f", "json", "--type-aware"]);
        expect(JSON.parse(raw).diagnostics.map((it: { code: string }) => it.code)).toEqual([]);
      });

      test("problems that remain after --fix are reported once, at their original positions", async () => {
        const tsconfig = JSON.stringify({ compilerOptions: { strict: true, target: "esnext", module: "esnext" } });
        const { files, raw } = await lint(
          {
            ".oxlintrc.json": JSON.stringify({
              plugins: ["typescript"],
              categories: { correctness: "off" },
              rules: { "no-var": "error", "no-debugger": "error", "typescript/await-thenable": "error" },
            }),
            "tsconfig.json": tsconfig,
            // Both `var`s become `const`, so the written text declares `a` twice, which isn't reported.
            "a.ts": "var a = 1; debugger;\nvar a = 2;\nexport async function f() {\n  await a;\n}\n",
          },
          ["--fix", "--type-aware", "-f", "json"],
          { reads: ["a.ts"] },
        );
        expect(files).toEqual({
          "a.ts": "const a = 1; debugger;\nconst a = 2;\nexport async function f() {\n  await a;\n}\n",
        });
        const reports = JSON.parse(raw).diagnostics.map(
          (it: any) => `${it.filename}:${it.labels[0].span.line}:${it.labels[0].span.column} ${it.code}`,
        );
        expect(reports.sort()).toEqual(["a.ts:1:12 eslint(no-debugger)", "a.ts:4:9 typescript(await-thenable)"]);
      });

      test("accepts the rule options that oxlint accepts", async () => {
        // A rejected config ends the run. options.json has the options that oxlint 1.87.0 accepts. Each config here has
        // options for many rules.
        const configs = configurations(optionsOfOxlint);
        expect(configs.length).toBeGreaterThan(100);
        const files: Record<string, string> = { ".oxlintrc.json": rc({ rules: {} }) };
        configs.forEach((config, index) => {
          files[`${index}/.oxlintrc.json`] = JSON.stringify(config);
          files[`${index}/a.ts`] = "export {};\n";
        });
        const { raw } = await lint(files, ["-f", "json"]);
        // If a config is rejected, the output is the error instead of JSON, so the failure shows it.
        expect(raw.startsWith("{") ? JSON.parse(raw).number_of_files : raw).toBe(configs.length);
      });
    });
  });
});
