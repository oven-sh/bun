// Inputs for checking, rule by rule, what `--fix`, `--fix-suggestions` and `--fix-dangerously` do to a file. With an
// oxlint config they make the same changes as oxlint. `oxlint --rules -f json` only lists the most dangerous kind of
// fix a rule can have, not the kind each report gets, and it's wrong for the type-aware rules, so every case here was
// run through oxlint.

export interface Case {
  /** The rule's name as written in the config's `rules`. */
  rule: string;
  /** The filename. Its extension sets the language. */
  file: string;
  text: string;
  /** Lint with `--type-aware`. */
  typed?: boolean;
  /** The rule's options. */
  options?: object;
  /** Other rules to enable. */
  also?: string[];
  /** Extra `compilerOptions` for the `tsconfig.json`. */
  compilerOptions?: object;
  /**
   * The lines of `text`, from 1, that `bun lint --fix` leaves as they are, because oxlint's fix changes what the program
   * does or can leave a type error. `true`: all of them.
   */
  heldBack?: true | number[];
  /**
   * The lines of `text`, from 1, where oxlint's fix drops a comment. `bun lint --fix` leaves them as they are, and
   * `--fix-suggestions` applies the fix.
   */
  losesComment?: number[];
  /** oxlint 1.87 fixes it, and newer versions only suggest it, like `bun lint`. */
  isSuggestion?: true;
  /** What `bun lint` writes, where the code that oxlint writes is different code or doesn't parse. */
  written?: Record<Flags, string>;
}

export type Flags = "fix" | "suggestions" | "dangerously";

export const flagSets = { fix: ["--fix"], suggestions: ["--fix-suggestions"], dangerously: ["--fix-dangerously"] };

const js = (rule: string, text: string): Case => ({ rule, file: "a.js", text: text + "\n" });
const ts = (rule: string, text: string): Case => ({ rule: `typescript/${rule}`, file: "a.ts", text: text + "\n" });
const typed = (rule: string, text: string): Case => ({ ...ts(rule, text), typed: true });

export const cases: Case[] = [
  // oxlint's rule has no fix of any kind.
  js("no-lonely-if", "if (a) {} else { if (b) {} }"),
  js("no-extra-bind", "a = function () {}.bind(b);"),
  js("no-useless-return", "function a() { return; }"),
  js("logical-assignment-operators", "a = a || b;"),
  ts("method-signature-style", "interface A { b(): void }"),
  ts("no-empty-interface", "interface A extends B {}"),
  // oxlint's rule only has suggestions.
  ts("no-inferrable-types", "let a: number = 1;"),
  js("no-debugger", "debugger;"),
  js("no-console", "console.log(1);"),
  typed("non-nullable-type-assertion-style", "declare const a: string | null; export const b = a as string;"),
  // oxlint's fix is dangerous.
  js("no-unneeded-ternary", "a = b ? true : false;"),
  js("no-unneeded-ternary", "a = b ? b : c;"),
  js("require-await", "async function a() { b(); }"),
  js("radix", "parseInt(a);"),
  js("no-eq-null", "a == null;"),
  ts("no-extraneous-class", "class A {}"),
  // The kind of fix depends on the report.
  js("no-extra-boolean-cast", "if (!!a) {}"),
  js("no-extra-boolean-cast", "if (Boolean(a)) {}"),
  js("eqeqeq", "a == 'b'; typeof a == 'c'; a == b;"),
  js("operator-assignment", "a = a + b;"),
  ts("consistent-type-definitions", "type A = { b: 1 };"),
  js("no-unused-vars", "import a from 'a'; const b = 1; export {};"),
  js("no-compare-neg-zero", "a === -0;"),
  ts("explicit-member-accessibility", "class A { b = 1 }"),
  ts("prefer-as-const", "let a: 'b' = 'b'; let c = 'd' as 'd';"),
  // oxlint's rule has a safe fix.
  js("no-div-regex", "a = /=b/;"),
  js("no-var", "var a = 1; a;"),
  js("no-var", "var a = 1; a = 2;"),
  js("prefer-const", "let a = 1; a;"),
  js("curly", "if (a) b();"),
  js("no-useless-escape", "a = '\\d';"),
  { ...js("valid-typeof", "typeof a == undefined;"), isSuggestion: true },
  js("no-implicit-coercion", "a = !!b; a = +b;"),
  js("func-names", "a = function () {};"),
  { ...js("sort-keys", "a = { c: 1, b: 2 };"), heldBack: true },
  js("no-negated-condition", "if (!a) { b(); } else { c(); }"),
  // tsgolint fixes these, although `oxlint --rules` says they have no fix.
  typed("dot-notation", `declare const a: { b: 1 }; a["b"];`),
  typed("prefer-readonly", "export class A { private b = 1; c() { return this.b; } }"),
  typed("prefer-string-starts-ends-with", `declare const a: string; a[0] === "b";`),
  typed("no-unnecessary-boolean-literal-compare", "declare const a: boolean; if (a === true) {}"),
  typed("prefer-regexp-exec", `"a".match(/b/);`),
  typed("consistent-type-exports", "type A = 1; export { A };"),
  typed("no-unnecessary-qualifier", "namespace A { export type B = 1; const c: A.B = 1; }"),
  typed("prefer-includes", `declare const a: string[]; a.indexOf("b") !== -1;`),
  // The exact text that oxlint's fix produces.
  js("no-else-return", "export function f(a) {\n  if (a) {\n    return 1;\n  } else {\n    return 2;\n  }\n}"),
  js("no-else-return", "export function g(a) {\n  if (a) return 1; else return 2;\n}"),
  js("no-else-return", "export function h(a) {\n  if (a) return 1\n  else return 2\n}"),
  js("no-else-return", "export function i(a) {\n  if (a) { return 1 } else { b() } c();\n}"),
  js(
    "no-else-return",
    "export function j(a) {\n  if (a) {\n    return 1;\n  } else if (b) {\n    return 2;\n  } else {\n    return 3;\n  }\n}",
  ),
  js(
    "no-else-return",
    "export function k(a) {\n  if (a) {\n    return 1;\n  } else {\n    if (b) {\n      return 2;\n    } else {\n      return 3;\n    }\n  }\n}",
  ),
  js(
    "no-else-return",
    "export function l(a) {\n  if (a) { return 1; } else { x(); }\n  if (a) { return 1; } else { y(); }\n}",
  ),
  js("no-else-return", "export function m(a) {\n  let n = 1;\n  if (a) { return n; } else { let n = 2; return n; }\n}"),
  js(
    "no-else-return",
    "export function o(a) {\n  if (a) { return 1; } else { let p = 2; return p; }\n  function q() { return p; }\n}",
  ),
  {
    ...js("no-else-return", "export function r(a) {\n  if (a) { return 1; } /* s */ else /* t */ { return 2; }\n}"),
    losesComment: [2],
  },
  js("no-else-return", "export function w(a) {\n  if (a) return 1\n  else (b)\n}"),
  js("no-else-return", "export function x(a) {\n  if (a) { return 1; } else { b }\n  [c]\n}"),
  js("no-var", "var a = 1; a;"),
  js("no-var", "var [a, ...b] = c; b = 1; a;"),
  js("no-var", "var { a, ...b } = c; b = 1; a;"),
  js("no-var", "var { a, b = 1 } = c; a; b;"),
  js("no-var", "var a = 1, b; a; b;"),
  js("no-var", "if (x) { var a = 1; } a;"),
  js("no-var", "if (x) { var a = 1; a; }"),
  js("no-var", "for (var i = 0; i < 1; i++) {}"),
  js("no-var", "for (var i = 0; i < 1; ) {}"),
  js("no-var", "for (var i of x) { i; }"),
  js("no-var", "export var a = 1;\na;"),
  js("no-var", "export var a = 1;"),
  { ...js("no-var", "a; var a = 1;"), heldBack: true },
  {
    ...js("no-var", "var a = 1; var a = 2;"),
    // oxlint 1.87 writes `const a` twice. oxlint 1.89 leaves it too.
    written: {
      fix: "var a = 1; var a = 2;\n",
      suggestions: "var a = 1; var a = 2;\n",
      dangerously: "var a = 1; var a = 2;\n",
    },
  },
  js("no-var", "switch (x) { case 1: var a = 1; a; break; case 2: a; }"),
  js("no-var", "switch (x) { case 1: var a = 1; a; }"),
  js("no-var", "var a = 1, /* c */ b = 2 // d\n;a; b;"),
  js("no-var", "var a = a;"),
  js("no-var", "var a = function () { a = 1; };"),
  js("no-var", "var a = 1; a++;"),
  { rule: "no-var", file: "a.ts", text: "declare var a: number;\nexport {};\n" },
  { rule: "no-var", file: "a.ts", text: "namespace N { var a = 1; a; }\n" },
  { rule: "no-var", file: "a.ts", text: "namespace N { export var a = 1; }\nN.a;\n" },
  { rule: "no-var", file: "a.ts", text: "var a: number = 1; type B = typeof a;\n" },
  { rule: "no-var", file: "a.ts", text: "class C { static { var a = 1; a; } }\n" },
  // ESLint only suggests these changes. oxlint applies them as fixes.
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a"); }'),
  js("preserve-caught-error", "try {} catch (e) { throw new Error(); }"),
  js("preserve-caught-error", "try {} catch (e) { throw new Error; }"),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", {}); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { b: 1 }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { b: 1, }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { cause: f }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { cause }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error(("a")); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a",); }'),
  js("preserve-caught-error", "try {} catch (e) { throw new TypeError(`a${b}`); }"),
  js("preserve-caught-error", "try {} catch (e) { throw new AggregateError(); }"),
  js("preserve-caught-error", "try {} catch (e) { throw new AggregateError([]); }"),
  js("preserve-caught-error", 'try {} catch (e) { throw new AggregateError([], "a"); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new AggregateError([], "a", {}); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw Error("a"); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", o); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new RangeError("a"); }'),
  js("preserve-caught-error", 'try {} catch ({ e }) { throw new Error("a"); }'),
  js("preserve-caught-error", 'try {} catch (e) { if (a) { throw new Error("a"); } else { throw new Error("b"); } }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", ({})); }'),
  ts("no-import-type-side-effects", 'import {} from "a";'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { cause: f, cause: g }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { "cause": e }); }'),
  js("preserve-caught-error", 'try {} catch (e) { const g = () => { throw new Error("a"); }; }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", 1, 2); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw (new Error("a")); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { cause: f, ...c }); }'),
  js("preserve-caught-error", 'try {} catch (e) { throw new Error("a", { b, ...c }); }'),
  js(
    "preserve-caught-error",
    'try {} catch (e) { class A { static { throw new Error("a"); } b = () => { throw new Error("b"); }; c() { throw new Error("c"); } } }',
  ),
  // The text and range of oxlint's fix, where the original rule's fix differs or doesn't exist.
  js(
    "arrow-body-style",
    "a = () => { return b; };\nc = () => {\n  return { d: 1 };\n};\nfor (e = () => { return f in g; };;) {}",
  ),
  js("arrow-body-style", "a = () => { return () => { return b; }; };"),
  js("no-negated-condition", "if (!a) { b(); } else { c(); }\nd = e !== f ? g : h;"),
  js("yoda", "a = ['b' === c,d]; if (1<e) {}"),
  js("eqeqeq", "typeof a=='b'; c /* d */ == 'e';"),
  js("prefer-object-has-own", "if (!Object.prototype.hasOwnProperty.call(a, b)) {} c = {}.hasOwnProperty.call(d, e);"),
  { ...js("no-new-wrappers", "a = new String('b'); c = new Number(d); e = new Boolean;"), isSuggestion: true },
  js("prefer-exponentiation-operator", "a = Math.pow(b, c); d = Math.pow(e + f, -g) * 2; h = -Math.pow(i, j);"),
  js("no-empty", "try { a(); } catch {}\nif (b) {}\ntry { c(); } catch (e) { f(); } finally {}\nswitch (d) {}"),
  {
    ...js("no-implicit-coercion", "a = '' + b; c += ''; d = +(e, f); g = typeof+h; i = ~j.indexOf(k);"),
    // `'' + b` and `String(b)` can differ for an object. oxlint writes `Number(e, f)` and `typeofNumber(h)`.
    written: {
      fix: "a = '' + b; c += ''; d = Number((e, f)); g = typeof Number(h); i = ~j.indexOf(k);\n",
      suggestions: "a = String(b); c += ''; d = +(e, f); g = typeof+h; i = ~j.indexOf(k);\n",
      dangerously: "a = String(b); c += ''; d = Number((e, f)); g = typeof Number(h); i = ~j.indexOf(k);\n",
    },
  },
  js(
    "no-console",
    "if (a) console.log(1); b = () => console.log(2); c = d ? console.log(3) : 4; console.log(5)\ne(console.log);",
  ),
  js(
    "prefer-arrow-callback",
    "a(function () { b(function () {}); }); c(function () { return this; }.bind(this)); d(e || async function f(g) {});",
  ),
  { ...js("use-isnan", "a === NaN; b != Number.NaN; c < NaN; d.indexOf(NaN);"), isSuggestion: true },
  {
    ...js("no-useless-rename", "import { a as a } from 'b'; const { c /* d */: c, e: e = 1 } = f; export { c as c };"),
    written: {
      fix: "import { a } from 'b'; const { c /* d */: c, e = 1 } = f; export { c };\n",
      suggestions: "import { a as a } from 'b'; const { c, e: e = 1 } = f; export { c as c };\n",
      dangerously: "import { a } from 'b'; const { c, e = 1 } = f; export { c };\n",
    },
  },
  { rule: "no-useless-rename", file: "a.ts", text: "import { type a as a } from 'b'; export { type a as a };\n" },
  js("no-compare-neg-zero", "a < -0; -0 == b; c !== -0;"),
  {
    ...js("no-unused-labels", "A: /* b */ for (;;) {}\nC: D: e();"),
    losesComment: [1],
  },
  { ...js("no-unsafe-negation", "!a in b; !(c) instanceof  d;"), isSuggestion: true },
  js("no-iterator", "a.__iterator__ = b; c['__iterator__'];"),
  js("no-empty-static-block", "class A { static {} }"),
  js("no-debugger", "if (a) debugger; else debugger\nfor (;;) debugger;"),
  js(
    "for-direction",
    "for (let i = 0; i < 1; i--) {} for (let j = 0; j < 1; j -= 1) {} for (let k = 1; k > 0; ++k) {}",
  ),
  js("no-useless-escape", "a = /[\\*\\?]/; b = '\\d\\e';"),
  {
    ...js("prefer-destructuring", "const a = (b || c).a; const d = e['d']; const f /* g */ = (h.i).f;"),
    written: {
      fix: "const {a} = (b || c); const {d} = e; const f /* g */ = (h.i).f;\n",
      suggestions: "const a = (b || c).a; const d = e['d']; const {f} = h.i;\n",
      dangerously: "const {a} = (b || c); const {d} = e; const {f} = h.i;\n",
    },
  },
  js(
    "no-unneeded-ternary",
    "a = (b !== c) ? true : false; d = e & f ? true : false; g = h == i ? false : true; j = k[l] ? false : true;",
  ),
  js("sort-vars", "var b, a; var d = e(), c, g = 1, f; var i, /* j */ h;"),
  js("one-var", "const a = 1; const b = 2; export const c = 3;"),
  { rule: "one-var", file: "a.ts", text: "declare const a: number; const b = 2; const c = 3;\n" },
  js("prefer-template", "a = `${b}` + c; d = e +\n  (f ? 'g' : 'h') + 'i';\n'j' + k"),
  ts("no-explicit-any", "let a: any; type B = keyof any; function c(...d: any) {}"),
  {
    ...ts("ban-ts-comment", "// @ts-ignore\nlet a: number = 'b';\n/* @ts-ignore: @ts-ignore */\nlet c: number = 'd';"),
    isSuggestion: true,
  },
  ts("consistent-type-assertions", "a = <B>c; d(<E>f); g = <H>i ? 1 : 2; j = <K>(l, m); n = () => <O>{};"),
  ts(
    "prefer-function-type",
    "interface A { (): void }\nexport interface B<C> { (d: C): void; }\ntype E = { (): void };",
  ),
  ts("no-empty-object-type", "interface A<B> extends C<B> {}\ninterface A<B> { d: B }\ninterface E extends F {}"),
  {
    ...ts(
      "consistent-indexed-object-style",
      "type A = {\n  /** b */\n  [C in D]: E;\n};\ninterface F { [g: string]: H /* i */ }",
    ),
    written: {
      fix: "type A = {\n  /** b */\n  [C in D]: E;\n};\ninterface F { [g: string]: H /* i */ }\n",
      suggestions: "type A = Record<D, E>;\ntype F = Record<string, H>;\n",
      dangerously: "type A = Record<D, E>;\ntype F = Record<string, H>;\n",
    },
  },
  // oxlint has a fix where ESLint and typescript-eslint have none.
  {
    ...js(
      "sort-keys",
      "a = { c: 1, b: { e: 1, d: 2 }, a: 3 };\nf = {\n  /** h */\n  h: 1, // i\n  g: 2,\n};\nj = { ...k, m: 1, l: 2, ...n };\no = { q: 1, /* r */ p: 2 };",
    ),
    heldBack: true,
  },
  js(
    "func-names",
    "var a = function () {}; b.c = function* () {}; d = { e: function () { e; }, 'f': async function () {}, g: h(function () {}) }; (function () {})();",
  ),
  js("no-plusplus", "a++; --b.c; d['e']++; f[g]--; for (;; h++) {}"),
  js("no-void", "a = void 0; void b(); c(void (d));"),
  js("no-eq-null", "a == null; null != (b); c /* d */ == /* e */ null;"),
  js("no-throw-literal", "function a() { throw 'b'; } function c() { throw (`d`); } function e() { throw 1; }"),
  js("no-unexpected-multiline", "a\n(b || c).d();\ne\n[f].g();\nh\n`i`;"),
  ts("no-extraneous-class", "export class A {}\nclass B {}\n@c class D {}\ne = class {};"),
  ts(
    "no-unnecessary-parameter-property-assignment",
    "class A { constructor(public b: number, private c: string) { this.b = b; d(this.c = c); } }",
  ),
  // The exact bytes that tsgolint's fixes produce. Its nodes start at the end of the previous token, so an insertion
  // goes there and a removal stops there.
  {
    ...typed(
      "no-unnecessary-boolean-literal-compare",
      "declare const b: boolean, n: boolean | null, x: unknown, f: (a?: boolean) => boolean, o: { p?: boolean }; let r;\nif (b === true) {}\nif (b !== true) {}\nif (b === false) {}\nif (b !== false) {}\nif (true === b) {}\nif (false !== b) {}\nif (true !== b) {}\nif (false === (x instanceof Error)) {}\nr = b === true;\nr = b === false;\nr = !(b === true);\nr = !(b !== true);\nr = !(b === false);\nr = !((b === false));\nr = (x instanceof Error) === false;\nr = x instanceof Error === false;\nr = f() === false;\nif (n === true) {}\nif (n !== true) {}\nif (n === false) {}\nif (n !== false) {}\nr = n === true;\nr = n !== true;\nr = n === false;\nr = n !== false;\nr = !(n === true);\nr = !(n !== true);\nr = !(n === false);\nr = (n ?? b) === true;\nr = (n ?? b) === false;\nr = n === true && b;\nr = n === true ? 1 : 2;\nwhile (n === true) {}\nr = b /* c */ === /* d */ true;\nr = true /* c */ === /* d */ b;\nr = b\n  === true;\nr = true ===\n  b;\nr = !!(n === true);\nfor (; n === true; ) {}\ndo {} while (n === true);\nr = [n === true];\nr = f(n === true);\nexport {};",
    ),
    losesComment: [35, 36],
  },
  {
    ...typed(
      "no-unnecessary-boolean-literal-compare",
      "declare const b: boolean, n: boolean | null, x: unknown, f: (a?: boolean) => boolean, o: { p?: boolean }; let r;\nif (n === true) {}\nif (n !== true) {}\nif (n === false) {}\nif (n !== false) {}\nr = n === true;\nr = n !== true;\nr = n === false;\nr = n !== false;\nr = !(n === true);\nr = !(n !== true);\nr = !(n === false);\nr = (n ?? b) === true;\nr = (n ?? b) === false;\nr = n === true && b;\nr = n === true ? 1 : 2;\nwhile (n === true) {}\nr = !!(n === true);\nfor (; n === true; ) {}\ndo {} while (n === true);\nr = [n === true];\nr = f(n === true);\nr = true === n;\nr = false === n;\nr = false !== n;\nr = o.p === true;\nr = o.p === false;\nr = (b ? n : null) === true;\nr = (b ? n : null) === false;\nr = !(b ? n : null) === false;\nif (!(n === false)) {}\nif ((n === true)) {}\nr = n === true || b;\nif (n === true || b) {}\nr = !(n !== false);\nr = n! === true;\nr = (n as boolean | null) === false;\nr = (n as boolean | null) === true;\nexport {};",
    ),
    options: { allowComparingNullableBooleansToTrue: false, allowComparingNullableBooleansToFalse: false },
    heldBack: [36],
  },
  typed(
    "no-meaningless-void-operator",
    "let r;\nvoid (() => {})();\nfunction g() {}\nvoid g();\nvoid  g2();\nfunction g2() {}\nvoid/* c */g3();\nfunction g3() {}\nvoid\ng4();\nfunction g4() {}\nfunction g5(): never { throw 1; }\nvoid g5();\nr = void g6();\nfunction g6() {}\nvoid void g7();\nfunction g7() {}\nvoid (g8());\nfunction g8() {}\ndeclare const u: undefined;\nvoid u;\nexport {};",
  ),
  // Cases that tsgolint doesn't fix or only has a suggestion for, and where it inserts `async`.
  {
    ...typed(
      "promise-function-async",
      'const a = function (p: Promise<void>) { return p; };\nfunction b(p: Promise<void>) { return p; }\nexport function c(p: Promise<void>) { return p; }\nexport default function d(p: Promise<void>) { return p; }\nconst e = (p: Promise<void>) => p;\nconst f = { g(p: Promise<void>) { return p; }, h: function (p: Promise<void>) { return p; }, i: (p: Promise<void>) => p, ["j"](p: Promise<void>) { return p; } };\nclass K { l(p: Promise<void>) { return p; } public m(p: Promise<void>) { return p; } static n(p: Promise<void>) { return p; } public static o(p: Promise<void>) { return p; } ["q"](p: Promise<void>) { return p; } r = (p: Promise<void>) => p; }\nfunction s(p: boolean) { return p ? Promise.resolve(5) : 5; }\nexport function t(p: boolean) { return p ? Promise.resolve(5) : 5; }\nconst u = (p: boolean) => (p ? Promise.resolve(5) : 5);\nfunction v(p: boolean): Promise<number> | number { return p ? Promise.resolve(5) : 5; }\nfunction w(p: boolean): Promise<number> | Promise<string> { return p ? Promise.resolve(5) : Promise.resolve(""); }\nx(function (p: Promise<void>) { return p; });\ndeclare function x(a: unknown): void;\n  function y(p: Promise<void>) { return p; }\n/* z */ function z(p: Promise<void>) { return p; }\ndeclare const dec: any;\nclass A1 { @dec b1(p: Promise<void>) { return p; } }\nclass A2 { /* c */ b2(p: Promise<void>) { return p; } }\nabstract class A3 { protected b3(p: Promise<void>) { return p; } override toString(): any { return Promise.resolve(); } }\nexport {};',
    ),
    heldBack: [12],
  },
  typed(
    "prefer-readonly",
    'class A { private a: number; }\nclass B { #b: number; }\nclass C { private c = 1; }\nclass D { private d: number; constructor() { this.d = 1; } }\nclass E { private [Symbol.iterator] = 7; }\nclass F { private [1] = 7; }\nclass G { private ["g"] = 7; }\nclass H { private "h" = 7; }\nclass I { private 1 = 7; }\nclass J { private static j: number; }\nclass K { private static k = 1; }\nclass L { constructor(private l: number) {} }\nclass M { private m?: number; }\nclass N { private declare n: number; }\nclass O { private o!: number; }\nclass P { private p: number | undefined; q() { return this.p; } }\nexport {};',
  ),
  typed(
    "prefer-string-starts-ends-with",
    "declare const s: string;\ns.match(/^bar/) !== undefined;\ns.match(/^bar/) === undefined;\ns.match(/^bar/) != undefined;\ns.match(/^bar/) == undefined;\ns.match(/^bar/) !== null;\ns.match(/^bar/) === null;\ns.match(/^bar/) != null;\ns.match(/^bar/) == null;\nconst m = undefined;\ns.match(/^bar/) === m;\nconst n = null;\ns.match(/^bar/) === n;\nconst o = null;\ns.match(/^bar/) != o;\ns.match(/bar$/) !== void 0;\nnull !== s.match(/^bar/);\nundefined !== s.match(/^bar/);\nexport {};",
  ),
  typed(
    "no-unnecessary-type-assertion",
    'enum E { A, B }\nenum S { A = "a" }\ndeclare const e: E, n: number, s: S, k: "A" | "B", eu: E | undefined, nu: number | undefined;\nexport const a1 = e as number;\nexport const a2 = n as E;\nexport const a3 = E[k] as number;\nexport const a4 = (1 as number) as E;\nexport const a5 = eu as number | undefined;\nexport const a6 = nu as E | undefined;\nexport const a7 = <number>e;\nexport const a8 = <E>n;\nexport const a9 = E[n as E];\nexport const b1 = s as string;\nexport const b2: number = e as number;\nexport const b3: E = n as E;\ndeclare function f(x: number): void; declare function g(x: E): void;\nf(e as number);\ng(n as E);\nexport const b4 = E.A as number;\nexport const b5 = E.A as E;\nexport const b6 = e as E;\nexport const b7 = [e as number];\nexport const b8 = { c: e as number };\nexport function b9(): number { return e as number; }',
  ),
  {
    ...typed(
      "no-unnecessary-type-assertion",
      'type V = string | undefined;\nexport function n1(value: V, c: boolean) { value = c ? (value as string) : ""; return value.length; }\nexport function n2(value: V) { value = (console.log(), value as string); return value.length; }\nexport function n3(value: V) { [value] = [value as string]; return value.length; }\nexport function n4(value: V) { ({ value } = { value: value as string }); return value.length; }\nexport function n5(value: V) { ({ value } = { ...{ value: value as string } }); return value.length; }\nexport function n7(value: V, other: string) { value = other && (value as string); return value.length; }\nexport function n8(value: V, other: V) { value = other ?? (value as string); return value.length; }\nexport function n9(value: V, other: string) { value = (value as string) || other; return value.length; }\nexport function m1(value: V) { value = value as string; return value.length; }\nexport function m2(value: V, o: { v: V }) { o.v = value as string; }\nexport function m3(value: V) { const x: V = value as string; return x; }\nexport function m4(value: V, f: (a?: string) => void) { f(value as string); }\nexport function m5(value: V) { let y: V; y = [value as string][0]; return y; }\nexport function m6(value: V) { let y: { v?: string }; y = { v: value as string }; return y; }\nexport function m7(value: V, c: boolean) { value = c ? (value as V) : ""; return value; }\nexport function m8(value: V) { let y: V; y = (value as string) ?? ""; return y; }\nexport function m9(value: V) { let y: V; [y] = [value as V]; return y; }\nexport function p1<T extends { a: number }>(o: T) { (o as { a: number }).a = 1; }\nexport function p2<T extends { a: { b: number } }>(o: T) { (o as { a: { b: number } }).a.b++; }\nexport function p3<T extends { a: number }>(o: T) { return (o as { a: number }).a; }\nexport function p4<T extends { a: number }>(o: T) { return (o as T).a; }',
    ),
    heldBack: [9, 12, 17],
  },
  // no-unused-vars: oxlint has its own fixer, and a `fix` option that sets the kind of fix for imports and variables.
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "import a from 'm1';\nimport b, { c, d } from 'm2';\nimport e, * as f from 'm3';\nimport { g, h /* i */, j } from 'm4';\nimport k = require('m5');\nimport { l, m } from 'm6';\nc; e; h;\n",
  },
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "let a = 1;\nvar b = 1, c = 2, d = 3;\nlet e = 1; e = 2;\nconst { f, g } = c, [h, i, ...j] = c;\nconst [k, ...[l]] = c;\nfor (const n of c) {}\ntry {} catch (o) {}\nfunction p(q: number, _q: number): q is 1 { return _q; }\nconst r = () => {};\nconst s = c(); (b, s, d);\nb; d; g; i; k; p;\n",
  },
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "import a from 'm1';\nimport b, { c, d } from 'm2';\nimport e, * as f from 'm3';\nimport { g, h /* i */, j } from 'm4';\nimport k = require('m5');\nimport { l, m } from 'm6';\nc; e; h;\nlet n = 1;\n",
    options: { fix: { imports: "safe-fix", variables: "off" } },
    written: {
      fix:
        "import { c } from 'm2';\nimport e from 'm3';\nimport { h /* i */, j } from 'm4';\nimport k = require('m5');\nc; e; h;\nlet n = 1;\n",
      suggestions:
        "import a from 'm1';\nimport b, { c, d } from 'm2';\nimport e, * as f from 'm3';\nimport { g, h } from 'm4';\nimport k = require('m5');\nimport { l, m } from 'm6';\nc; e; h;\nlet n = 1;\n",
      dangerously:
        "import { c } from 'm2';\nimport e from 'm3';\nimport { h } from 'm4';\nimport k = require('m5');\nc; e; h;\nlet n = 1;\n",
    },
  },
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "import a from 'm1';\nimport b, { c, d } from 'm2';\nimport e, * as f from 'm3';\nimport { g, h /* i */, j } from 'm4';\nimport k = require('m5');\nimport { l, m } from 'm6';\nc; e; h;\nlet n = 1; let o = 1; o = 2;\n",
    options: { fix: { imports: "fix", variables: "fix" }, varsIgnorePattern: "^_" },
  },
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "import a from 'm1';\nimport b, { c, d } from 'm2';\nimport e, * as f from 'm3';\nimport { g, h /* i */, j } from 'm4';\nimport k = require('m5');\nimport { l, m } from 'm6';\nc; e; h;\ntry {} catch (n) {}\n",
    options: { fix: { imports: "off" } },
  },
  {
    rule: "no-unused-vars",
    file: "a.ts",
    text: "import _a, { b } from 'm';\nconst _c = 1; _a; _c;\ntry {} catch (_d) { _d; }\n",
    options: { reportUsedIgnorePattern: true, varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
  },
  // Chains and the expressions after them: which ones tsgolint fixes, only has a suggestion for, or doesn't touch.
  // Cases where tsgolint's output is broken code are excluded.
  typed(
    "prefer-optional-chain",
    'declare const foo: { bar: { baz: { buzz: number } | undefined } | undefined } | undefined;\ndeclare const nul: { bar: { baz: number } | null } | null;\ndeclare const both: { bar: { baz: number } | null | undefined } | null | undefined;\nfoo === undefined || foo.bar === undefined || foo.bar.baz === undefined || foo.bar.baz.buzz === undefined;\nfoo === undefined || foo.bar === undefined;\nfoo === undefined || !foo.bar;\nfoo === undefined || foo.bar === 1;\nfoo !== undefined && foo.bar !== undefined;\nfoo !== undefined && foo.bar !== undefined && foo.bar.baz;\nfoo !== undefined && foo.bar;\nnul === null || nul.bar === null;\nnul === null || nul.bar === null || nul.bar.baz === 1;\nnul !== null && nul.bar !== null;\nnul !== null && nul.bar;\nboth == null || both.bar == null;\nboth == null || both.bar == null || both.bar.baz === 1;\nboth != null && both.bar != null;\nboth != null && both.bar;\n!foo || !foo.bar;\n!foo || !foo.bar || !foo.bar.baz;\nfoo && foo.bar;\nfoo && foo.bar && foo.bar.baz;\ntypeof foo === "undefined" || foo.bar === undefined;\nfoo == undefined || foo.bar == undefined;\nexport {};',
  ),
  typed(
    "prefer-optional-chain",
    "declare const foo: { bar: { baz: number | undefined } | undefined } | undefined;\ndeclare const both: { bar: { baz: number } | null | undefined } | null | undefined;\ndeclare const c: { d: number };\nfoo && foo.bar && foo.bar.baz === 1;\nfoo && foo.bar && foo.bar.baz !== 1;\nfoo && foo.bar && foo.bar.baz == null;\nfoo && foo.bar && foo.bar.baz != null;\nfoo && foo.bar && foo.bar.baz === undefined;\nfoo && foo.bar && foo.bar.baz !== undefined;\nfoo && foo.bar && foo.bar.baz > 1;\nboth != null && both.bar != null && both.bar.baz === 1;\nboth != null && both.bar != null && both.bar.baz !== 1;\nboth != null && both.bar != null && both.bar.baz > 1;\nboth == null || both.bar == null || both.bar.baz === 1;\nboth == null || both.bar == null || both.bar.baz !== 1;\nboth == null || both.bar == null || both.bar.baz > 1;\nboth == null || both.bar == null || both.bar.baz == null;\nboth == null || both.bar == null || both.bar.baz === undefined;\nboth == null || both.bar == null || c.d === 1;\nboth == null || both.bar == null || c.d === 1 || both.bar.baz === 1;\n!foo || !foo.bar || foo.bar.baz === 1;\n!foo || !foo.bar || foo.bar.baz !== 1;\n!foo || !foo.bar || foo.bar.baz > 1;\n!both || !both.bar || both.bar.baz === c.d;\n!both || !both.bar || both.bar.baz !== c.d;\nboth == null || both.bar == null || both.bar.baz === 1 || both.bar.baz === 2;\nexport {};",
  ),
  typed(
    "prefer-optional-chain",
    'declare const foo: { bar: { baz: number | undefined | null } | undefined } | undefined;\ndeclare const both: { bar: { baz: number | null } | null | undefined } | null | undefined;\nfoo && foo.bar && !foo.bar.baz;\nfoo && foo.bar && foo.bar.baz === null;\nfoo && foo.bar && foo.bar.baz !== null;\nfoo && foo.bar && typeof foo.bar.baz === "undefined";\nfoo && foo.bar && typeof foo.bar.baz !== "undefined";\n!foo || !foo.bar || foo.bar.baz;\n!foo || !foo.bar || foo.bar.baz != null;\n!foo || !foo.bar || foo.bar.baz !== undefined;\n!foo || !foo.bar || foo.bar.baz !== null;\n!foo || !foo.bar || foo.bar.baz === null;\n!foo || !foo.bar || foo.bar.baz == null;\n!foo || !foo.bar || foo.bar.baz === undefined;\nboth == null || both.bar == null || both.bar.baz != null;\nboth == null || both.bar == null || both.bar.baz;\nboth == null || both.bar == null || !both.bar.baz;\nboth != null && both.bar != null && both.bar.baz == null;\nboth != null && both.bar != null && !both.bar.baz;\nboth != null && both.bar != null && both.bar.baz;\nboth != null && both.bar != null && both.bar.baz != null;\nfoo && foo.bar && !foo.bar.baz && foo.bar.baz === 1;\nfoo && foo.bar && foo.bar.baz === null && 1;\nexport {};',
  ),
  typed(
    "prefer-optional-chain",
    'declare const a: { b: { c: number } | null } | undefined;\ndeclare const foo: { bar: { baz: number | undefined | null } | undefined } | undefined;\ndeclare const both: { bar: { baz: number | null } | null | undefined } | null | undefined;\na && a.b !== null;\na && a.b !== null && a.b.c;\n!a || a.b === null;\n!a || a.b === null || !a.b.c;\n!foo || !foo.bar || typeof foo.bar.baz !== "undefined";\nboth != null && both.bar != null && typeof both.bar.baz === "undefined";\nboth != null && both.bar != null && typeof both.bar.baz !== "undefined";\nboth == null || both.bar == null || typeof both.bar.baz !== "undefined";\nfoo && typeof foo.bar === "undefined";\nfoo && typeof foo.bar !== "undefined";\n!foo || typeof foo.bar !== "undefined";\nfoo && foo.bar !== null;\n!foo || foo.bar === null;\nfoo && foo.bar === null;\n!foo || foo.bar !== null;\nfoo && foo.bar && "undefined" === typeof foo.bar.baz;\nfoo && foo.bar && null !== foo.bar.baz;\nfoo && foo.bar && undefined === foo.bar.baz;\nexport {};',
  ),
  // A call's type when it has no contextual type, and `as any` on a property that only some members of a union declare.
  typed(
    "no-unnecessary-type-assertion",
    'type El = HTMLElement; type In = HTMLInputElement;\ntype Fn<T> = (c: El, id: string) => T;\ntype Cond<T> = T extends string ? number : string;\ntype Via<T> = Parameters<Fn<T>>;\ntype Box<T> = { v: T };\ndeclare function f1<T extends El = El>(...a: Parameters<Fn<T>>): T;\ndeclare function f2<T extends El = El>(a: Cond<T>): T;\ndeclare function f3<T extends El = El>(a: T extends In ? number : string): T;\ndeclare function f4<T extends El = El>(...a: Via<T>): T;\ndeclare function f5<T extends El = El>(a: T["id"]): T;\ndeclare function f6<T extends El = El>(a: keyof T): T;\ndeclare function f7<T extends El = El>(a: Partial<T>): T;\ndeclare function f8<T extends El = El>(a: Box<T>): T;\ndeclare function f9<T extends El = El>(a: (x: T) => void): T;\ndeclare function g1<T extends El = El>(a: string, b?: T): T;\ndeclare function g2<T extends El = El>(a: string, ...b: T[]): T;\ndeclare function g3<T extends El = El>(a: ReturnType<Fn<T>>): T;\ndeclare function g4<T extends El = El>(a: NonNullable<T>): T;\ndeclare function g5<T extends El = El>(a: Exclude<T, null>): T;\ndeclare function g6<T extends El = El>(a: Awaited<T>): T;\ndeclare function g7<T extends El = El>(a: Readonly<T>): T;\ndeclare function g8<T extends El = El>(a: Pick<T, "id">): T;\ndeclare const el: El, inp: In;\nexport const a1 = f1(el, "a") as In;\nexport const a2 = f2("a") as In;\nexport const a3 = f3("a") as In;\nexport const a4 = f4(el, "a") as In;\nexport const a5 = f5("a") as In;\nexport const a6 = f6("id") as In;\nexport const a7 = f7({}) as In;\nexport const a8 = f8({ v: inp }) as In;\nexport const a9 = f9(() => {}) as In;\nexport const b1 = g1("a") as In;\nexport const b2 = g2("a") as In;\nexport const b3 = g3(inp) as In;\nexport const b4 = g4(inp) as In;\nexport const b5 = g5(inp) as In;\nexport const b6 = g6(inp) as In;\nexport const b8 = g8({ id: "a" }) as In;\nexport const c1 = g1("a", inp) as In;\nexport const c2 = g2("a", inp) as In;',
  ),
  typed(
    "no-unnecessary-type-assertion",
    'import type { ClientBase } from "pg";\ninterface Config { dir: string }\ninterface WithUrl { databaseUrl: string }\ninterface WithClient { dbClient: ClientBase }\ninterface Known { dbClient: { query(): void } }\ninterface WithAny { dbClient: any }\ndeclare function r1(o: Config & (WithClient | WithUrl)): void;\ndeclare function r2(o: Config & WithClient): void;\ndeclare function r3(o: (Config & WithClient) | (Config & WithUrl)): void;\ndeclare function r4(o: Config & (Known | WithUrl)): void;\ndeclare function r5(o: Config & (WithAny | WithUrl)): void;\ndeclare function r6(o: Config & (WithAny | WithUrl)): void;\ndeclare const u: unknown, n: number;\nr1({ dbClient: u as ClientBase, dir: "a" });\nr2({ dbClient: u as ClientBase, dir: "a" });\nr3({ dbClient: u as ClientBase, dir: "a" });\nr4({ dbClient: u as { query(): void }, dir: "a" });\nr5({ dbClient: u as any, dir: "a" });\nr6({ dbClient: n as any, dir: "a" });\nr1({ dbClient: n as number, dir: "a" });\nr1({ dbClient: n as unknown as ClientBase, dir: "a" });\nr5({ dbClient: n as unknown as any, dir: "a" });\nr5({ dbClient: n as unknown as string, dir: "a" });',
  ),
  // tsgolint's exact output: a node starts at the end of the previous token, parentheses are nodes, and a computed name
  // is resolved from its type.
  typed(
    "no-array-delete",
    'namespace N0 {\ndeclare const a: number[]; delete a[0];\n}\nnamespace N1 {\ndeclare const a: number[]; delete a[0, 1];\n}\nnamespace N2 {\ndeclare const a: number[]; delete a.length;\n}\nnamespace N3 {\ndeclare const a: number[]; delete (a)[0];\n}\nnamespace N4 {\ndeclare const a: number[]; delete a [ 0 ] ;\n}\nnamespace N5 {\ndeclare const a: number[]; delete a["x"];\n}\nnamespace N6 {\ndeclare const a: number[]; delete/* b */a[0];\n}\nnamespace N7 {\ndeclare const a: number[][]; delete a[0][1];\n}\nnamespace N8 {\ndeclare const a: number[]; delete a![0];\n}\nnamespace N9 {\ndeclare const a: number[]; delete (a as number[])[0];\n}\nnamespace N10 {\ndeclare const a: number[]; void delete a[0];\n}',
  ),
  typed(
    "no-misused-spread",
    "namespace N0 {\ndeclare const m: Map<string, number>; const o = { ...m };\n}\nnamespace N1 {\ndeclare const m: Map<string, number>; const o = { ...m, };\n}\nnamespace N2 {\ndeclare const m: Map<string, number>; const o = {...m};\n}\nnamespace N3 {\ndeclare const m: Map<string, number>; const o = { a: 1, ...m };\n}\nnamespace N4 {\ndeclare const m: Map<string, number>; const o = { .../* c */m /* d */ };\n}\nnamespace N5 {\ndeclare const m: Map<string, number>; const o = ({ ...m });\n}\nnamespace N6 {\ndeclare const m: Map<string, number>; f({ ...m }); declare function f(x: object): void;\n}\nnamespace N7 {\ndeclare const m: Map<string, number>; const o = { ...m as Map<string, number> };\n}\nnamespace N8 {\ndeclare const m: Map<string, number>; const o = { ...(m) , };\n}\nnamespace N9 {\ndeclare const p: Promise<{a: 1}>; async function f() { return { ...p }; }\n}\nnamespace N10 {\ndeclare const p: Promise<{a: 1}>, q: boolean; async function f() { return { ...(q ? p : p) }; }\n}\nnamespace N11 {\ndeclare const p: Promise<{a: 1}>, q: boolean; async function f() { return { ...q ? p : p }; }\n}",
  ),
  typed(
    "no-confusing-void-expression",
    "namespace N0 {\nconst a = () => console.log(1);\n}\nnamespace N1 {\nconst a = () => (console.log(1));\n}\nnamespace N2 {\nconst a = () => ((console.log(1)));\n}\nnamespace N3 {\nconst a = () => /* c */ console.log(1);\n}\nnamespace N4 {\nconst a = () => console.log(1) /* d */;\n}\nnamespace N5 {\nconst a = () =>\n  console.log(1);\n}\nnamespace N6 {\nconst a = (): number => console.log(1) as any;\n}\nnamespace N7 {\nf(() => console.log(1)); declare function f(x: () => void): void;\n}\nnamespace N8 {\nfunction f() { return console.log(1); }\n}\nnamespace N9 {\nfunction f() { return console.log(1) }\n}\nnamespace N10 {\nfunction f() { return (console.log(1)); }\n}\nnamespace N11 {\nfunction f() { return /* c */ console.log(1); }\n}\nnamespace N12 {\nfunction f(c: boolean) { if (c) return console.log(1); f(c); }\n}\nnamespace N13 {\nfunction f(c: boolean) { if (c) { return console.log(1); } f(c); }\n}\nnamespace N14 {\nfunction f(c: boolean) { if (c) { return console.log(1) } f(c); }\n}\nnamespace N15 {\nfunction f(c: boolean) { if (c) return console.log(1)\nf(c); }\n}\nnamespace N16 {\nfunction f() { g()\nreturn [1].forEach(console.log) }\ndeclare function g(): void;\n}\nnamespace N17 {\nfunction f() { g()\nreturn (console.log(1)) }\ndeclare function g(): void;\n}\nnamespace N18 {\nfunction f(c: boolean) { g()\nif (c) { return [1].forEach(console.log) } g() }\ndeclare function g(): void;\n}\nnamespace N19 {\nfunction f() { return `a`.length ? console.log(1) : console.log(2); }\n}\nnamespace N20 {\nconst x = console.log(1);\n}\nnamespace N21 {\nfunction f(): number { return console.log(1) as any; }\n}\nnamespace N22 {\nfunction f(c: boolean) { label: return console.log(1); }\n}\nnamespace N23 {\nfunction f(c: boolean) { switch (c) { case true: return console.log(1); } }\n}\nnamespace N24 {\nfunction f(c: boolean) { try { return console.log(1); } finally {} }\n}",
  ),
  typed(
    "no-unnecessary-type-conversion",
    "namespace N0 {\nconst arr = ['asdf']; arr[0] += '';\n}\nnamespace N1 {\nconst obj = { prop: 'asdf' }; obj.prop += '';\n}\nnamespace N2 {\nlet s = 'asdf'; s += '';\n}\nnamespace N3 {\nlet s = 'asdf'; (s) += '';\n}\nnamespace N4 {\n'asdf'.toString(console.log('extra'));\n}\nnamespace N5 {\nString('asdf', console.log('extra'));\n}\nnamespace N6 {\nString('asdf');\n}\nnamespace N7 {\n'asdf'.toString();\n}\nnamespace N8 {\nNumber(1, 2);\n}\nnamespace N9 {\nBoolean(true, 1);\n}\nnamespace N10 {\nBigInt(1n, 2);\n}\nnamespace N11 {\nfunction f<T extends string>(x: T) { return x + ''; }\n}\nnamespace N12 {\nfunction f<T extends string>(x: T) { return '' + x; }\n}\nnamespace N13 {\nfunction f<T extends string>(x: T) { x += ''; return x; }\n}\nnamespace N14 {\nfunction f<T extends number>(x: T) { return +x; }\n}\nnamespace N15 {\nfunction f<T extends boolean>(x: T) { return !!x; }\n}\nnamespace N16 {\nfunction f<T extends 3 | 4>(x: T) { return ~~x; }\n}\nnamespace N17 {\nfunction f<T extends string>(x: T) { return String(x); }\n}\nnamespace N18 {\nfunction f<T extends string>(x: T) { return x.toString(); }\n}\nnamespace N19 {\nfunction f<T extends string | number>(x: T) { return String(x); }\n}\nnamespace N20 {\nfunction f<T>(x: T) { return String(x); }\n}\nnamespace N21 {\nfunction f<T extends number>(x: T) { return Number(x); }\n}\nnamespace N22 {\nfunction f<T extends bigint>(x: T) { return BigInt(x); }\n}\nnamespace N23 {\nfunction f(x: string & { a: 1 }) { return String(x); }\n}",
  ),
  {
    ...typed(
      "dot-notation",
      "namespace N0 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\nobj['priv'] = 1;\n}\nnamespace N1 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\nobj['priv'];\n}\nnamespace N2 {\nclass E { private _b = 0; private set priv(v: number) { this._b = v; } public get priv(): number { return this._b; } }\ndeclare const obj: E;\nobj['priv'];\n}\nnamespace N3 {\nclass E { private _b = 0; private set priv(v: number) { this._b = v; } public get priv(): number { return this._b; } }\ndeclare const obj: E;\nobj['priv'] = 1;\n}\nnamespace N4 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\nobj['priv'] += 1;\n}\nnamespace N5 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\nobj['priv']++;\n}\nnamespace N6 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\n[obj['priv']] = [1];\n}\nnamespace N7 {\nclass E { private _b = 0; public get priv(): number { return this._b; } private set priv(v: number) { this._b = v; } }\ndeclare const obj: E;\ndelete obj['priv'];\n}\nnamespace N8 {\nclass E { private p = 0; }\ndeclare const obj: E;\nobj['p'] = 1; obj['p'];\n}\nnamespace N9 {\nclass E { public p = 0; }\ndeclare const obj: E;\nobj['p'] = 1; obj['p'];\n}",
    ),
    options: { "allowPrivateClassPropertyAccess": true },
  },
  typed(
    "use-unknown-in-catch-callback-variable",
    "namespace N0 {\nlet method = 'catch'; Promise.resolve()[method]((error: Error) => {});\n}\nnamespace N1 {\nconst method = 'catch'; Promise.resolve()[method]((error: Error) => {});\n}\nnamespace N2 {\nPromise.resolve()['catch']((error: Error) => {});\n}\nnamespace N3 {\nPromise.resolve()[`catch`]((error: Error) => {});\n}\nnamespace N4 {\nPromise.resolve().catch((error: Error) => {});\n}\nnamespace N5 {\nlet method = 'then'; Promise.resolve()[method](() => {}, (error: Error) => {});\n}\nnamespace N6 {\ndeclare const method: 'catch'; Promise.resolve()[method]((error: Error) => {});\n}\nnamespace N7 {\ndeclare const method: 'catch' | 'then'; Promise.resolve()[method]((error: Error) => {});\n}",
  ),
  typed(
    "prefer-readonly",
    "namespace N0 {\nclass A { private a: number; }\n}\nnamespace N1 {\nclass A { #a: number; }\n}\nnamespace N2 {\nclass A { private a = 1; }\n}\nnamespace N3 {\nclass A { private a: number; constructor() { this.a = 1; } }\n}\nnamespace N4 {\nclass A { private a?: number; }\n}\nnamespace N5 {\nclass A { private a!: number; }\n}\nnamespace N6 {\nclass A { private static a: number; }\n}\nnamespace N7 {\nclass A { private prop = 7; foo() { this['prop'] = 10; } }\n}\nnamespace N8 {\nclass A { private 'prop' = 7; foo() { this.prop = 10; } }\n}\nnamespace N9 {\nclass A { private 'prop' = 7; foo() { this['prop'] = 10; } }\n}\nnamespace N10 {\nclass A { private prop = 7; foo() { this[`prop`] = 10; } }\n}\nnamespace N11 {\nclass A { private prop = 7; foo() { this['prop']++; } }\n}\nnamespace N12 {\nclass A { private prop = 7; foo() { const k = 'prop'; this[k] = 10; } }\n}",
  ),
  {
    ...typed(
      "prefer-readonly",
      "namespace N0 {\nclass A { private a: number; }\n}\nnamespace N1 {\nclass A { #a: number; }\n}\nnamespace N2 {\nclass A { private a = 1; }\n}\nnamespace N3 {\nclass A { private a: number; constructor() { this.a = 1; } }\n}\nnamespace N4 {\nclass A { private a?: number; }\n}\nnamespace N5 {\nclass A { private a!: number; }\n}\nnamespace N6 {\nclass A { private static a: number; }\n}\nnamespace N7 {\nclass A { private prop = 7; foo() { this['prop'] = 10; } }\n}\nnamespace N8 {\nclass A { private 'prop' = 7; foo() { this.prop = 10; } }\n}\nnamespace N9 {\nclass A { private 'prop' = 7; foo() { this['prop'] = 10; } }\n}\nnamespace N10 {\nclass A { private prop = 7; foo() { this[`prop`] = 10; } }\n}\nnamespace N11 {\nclass A { private prop = 7; foo() { this['prop']++; } }\n}\nnamespace N12 {\nclass A { private prop = 7; foo() { const k = 'prop'; this[k] = 10; } }\n}",
    ),
    options: { "onlyInlineLambdas": true },
  },
  {
    ...typed(
      "prefer-readonly",
      "namespace N0 {\nclass A { constructor(private a: number) {} }\n}\nnamespace N1 {\nclass A { constructor(private a = () => 1) {} }\n}\nnamespace N2 {\nclass A { private a = () => 1; }\n}\nnamespace N3 {\nclass A { private a = (() => 1); }\n}\nnamespace N4 {\nclass A { private a = function () {}; }\n}",
    ),
    options: { "onlyInlineLambdas": true },
  },
  typed(
    "prefer-reduce-type-parameter",
    "namespace N0 {\nlet m = 'reduce'; [1, 2][m]((a: number[], s: number) => a.concat(s), [] as number[]);\n}\nnamespace N1 {\nconst m = 'reduce'; [1, 2][m]((a: number[], s: number) => a.concat(s), [] as number[]);\n}\nnamespace N2 {\ndeclare const m: 'reduce'; [1, 2][m]((a: number[], s: number) => a.concat(s), [] as number[]);\n}",
  ),
  typed(
    "prefer-nullish-coalescing",
    "namespace N0 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || b;\n}\nnamespace N1 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || b || c;\n}\nnamespace N2 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || b && c;\n}\nnamespace N3 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a && b || c;\n}\nnamespace N4 {\ndeclare let a: string | null, b: string | null, c: string, d: string; (a && b) || c;\n}\nnamespace N5 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || (b && c);\n}\nnamespace N6 {\ndeclare let a: string | null, b: string | null, c: string, d: string; (a || b) && c;\n}\nnamespace N7 {\ndeclare let a: string | null, b: string | null, c: string, d: string; c && (a || b);\n}\nnamespace N8 {\ndeclare let a: string | null, b: string | null, c: string, d: string; c && a || b;\n}\nnamespace N9 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || b ? c : d;\n}\nnamespace N10 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a /* x */ || /* y */ b;\n}\nnamespace N11 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a ||= b;\n}\nnamespace N12 {\ndeclare let a: string | null, b: string | null, c: string, d: string; (a || b) || c;\n}\nnamespace N13 {\ndeclare let a: string | null, b: string | null, c: string, d: string; a || (b || c);\n}\nnamespace N15 {\ndeclare let a: string | null, b: boolean, c: boolean, d: string; const x = b || c || a;\n}\nnamespace N16 {\ndeclare let a: string | null, b: string | null, c: string, d: string; f(a || b || c || d); declare function f(x: string): void;\n}",
  ),
  typed(
    "no-unnecessary-template-expression",
    "namespace N0 {\nconst a = `x ${' '}\r\ny`;\n}\nnamespace N1 {\nconst a = `x ${' '}\ny`;\n}\nnamespace N2 {\nconst a = `x ${' '}\ry`;\n}\nnamespace N3 {\nconst a = `x ${'  '}\ny`;\n}\nnamespace N4 {\nconst a = `x ${' '} y`;\n}",
  ),
  {
    ...typed("dot-notation", "declare const foo: { bar: 1 };\nfoo[/* c */ 'bar'];\nfoo['bar' /* c */];"),
    losesComment: [2, 3],
  },
  {
    ...typed("dot-notation", "declare const foo: { while: 1 };\nfoo./* c */ while;"),
    options: { allowKeywords: false },
  },
  {
    ...typed(
      "prefer-includes",
      "function f(a?: string, b = '') {\n  a?.indexOf(b) === -1;\n  a?.indexOf(b) !== -1;\n}",
    ),
    heldBack: [2, 3],
  },
  // tsgolint turns `a && a.b.c()` into `a?.b?.c()`, and doesn't touch an expression that starts with a chain.
  typed(
    "prefer-optional-chain",
    'declare const a: { b: { c: { d: number; e(): { f: number } }; g(): { h: number }; [k: string]: any } } | null;\ndeclare const p: any, u: unknown, k: string, rel: string;\ndeclare const attr: { value: string | null } | null;\na && a.b.c;\na && a.b.c.d;\na && a.b.g();\na && a.b.c.e();\na && a.b.c.e().f;\na && a.b.g().h;\na && a.b[k];\na && a.b[k].c;\na && a["b"].c;\na && a.b;\na && a.b && a.b.c.d;\na && a.b.c && a.b.c.d;\na != null && a.b.c.d;\n!a || !a.b.c;\n!a || !a.b.c.d;\n!a || a.b.c.d === 1;\na && a.b.c.d === 1;\na && a.b!.c;\na && a.b.c!.d;\na && (a.b).c;\na && (a.b.c).d;\nif (p && p.id) { k; }\nif (p && p.id.x) { k; }\np && p.id && p.id.x;\np && p.id();\nif (attr?.value && (attr.value.toLowerCase() === rel)) { k; }\nif (attr?.value && attr.value.toLowerCase() === rel) { k; }\nif (attr && (attr.value)) { k; }\nif ((attr) && attr.value) { k; }\nif (attr && attr.value && (attr.value.length)) { k; }\nexport {};',
  ),
  typed(
    "prefer-optional-chain",
    "declare const attr: { value: string | null; n: { m: string } | null } | null, rel: string, k: string;\ndeclare const parsed: any, maybe: { id?: string } | undefined, j: ReturnType<typeof JSON.parse>;\nattr?.value && attr.value.length;\nattr?.value && attr.value.toLowerCase();\nattr?.value && attr.value.length === 1;\nattr?.value && attr.value.toLowerCase() === rel;\nattr?.value && attr?.value.toLowerCase() === rel;\nattr && attr.value && attr.value.toLowerCase() === rel;\nattr && attr.value && attr.value.length === 1;\nattr?.n && attr.n.m;\nattr?.n && attr.n.m === rel;\nattr?.n && attr?.n.m;\nattr?.n != null && attr.n.m;\nattr && attr.value === rel;\nattr && attr.value.length === 1;\nattr && attr.n && attr.n.m === rel;\nif (parsed && parsed.id) { k; }\nif (j && j.id) { k; }\nif (maybe && maybe.id) { k; }\nfunction f(x: unknown) { const q = x as any; if (q && q.id) { k; } }\ntry { k; } catch (e: any) { if (e && e.id) { k; } }\nlet late; late = JSON.parse(k); if (late && late.id) { k; }\nlet typed: any; try { typed = JSON.parse(k); } catch {} if (typed && typed.id) { k; }\nexport {};",
  ),
  typed(
    "prefer-optional-chain",
    'declare const attr: { n: { m: string; o: { p: string } | null } | null | undefined; f?(): { g: string } | null } | null;\nattr?.n !== null && attr.n.m;\nattr?.n !== undefined && attr.n.m;\nattr?.n !== null && attr?.n !== undefined && attr.n.m;\nattr?.n !== null && attr.n !== undefined && attr.n.m;\nattr?.n !== undefined && attr?.n !== null && attr.n.m;\nattr?.n != null && attr.n.m;\nattr?.n != null && attr.n.o != null && attr.n.o.p;\nattr?.n && attr.n.o && attr.n.o.p;\nattr && attr.n?.o && attr.n.o.p;\nattr && attr.n && attr.n?.o;\n!attr?.n || !attr.n.m;\nattr?.n == null || attr.n.m;\nattr?.n == null || !attr.n.m;\nattr?.n == null || attr.n.o == null;\nattr?.n === null || attr.n.o === null;\nattr?.n === undefined || attr.n.o === undefined;\nattr?.f && attr.f();\nattr?.f?.() && attr.f().g;\nattr?.["n"] && attr["n"].m;\n(attr?.n) && attr.n.m;\nattr?.n! && attr.n.m;\nexport {};',
  ),
  typed(
    "no-unnecessary-condition",
    'type Q = { b: { c: { d: number; e?: number }; f(): { g: { h: number } }; i?: { j: number } }; k: () => { l: number } };\ndeclare const q: Q | undefined, nn: Q;\nq?.b.c?.d;\nq?.b.c.d?.toFixed();\nq?.b?.c;\nq?.b?.c?.d;\nq?.b.i?.j;\nq?.b.c.e?.toFixed();\nq?.b.f?.();\nq?.b.f()?.g;\nq?.b.f().g?.h;\nq?.k()?.l;\nq?.k().l?.toFixed();\nq?.k?.();\nnn.b.c?.d;\nnn?.b.c?.d;\nnn.b?.c.d?.toFixed();\n(q?.b.c)?.d;\nq?.b["c"]?.d;\nq?.["b"].c?.d;\nq!.b.c?.d;\nexport {};',
  ),
  typed(
    "no-unnecessary-condition",
    "type L = { s?: { d: boolean; e?: { f: number } }; t: { d: boolean }; u: { d: boolean } | null };\ndeclare function ok(v: unknown): asserts v;\ndeclare let l: L | undefined, m: L, un: { s?: { d: boolean } } | { s: { d: boolean } } | undefined;\nexport function a1() { ok(l?.s); return l?.s?.d; }\nexport function a2() { if (l?.s) { return l?.s?.d; } return 0; }\nexport function a3() { if (l?.s) { return l.s?.d; } return 0; }\nexport function a4() { return l?.t?.d; }\nexport function a5() { return l?.u?.d; }\nexport function a6() { if (l?.u) { return l?.u?.d; } return 0; }\nexport function a7() { if (m.s) { return m.s?.d; } return 0; }\nexport function a8() { if (m.s) { return m?.s?.d; } return 0; }\nexport function a9() { if (l?.s?.e) { return l?.s?.e?.f; } return 0; }\nexport function b1() { return un?.s?.d; }\nexport function b2() { if (un?.s) { return un?.s?.d; } return 0; }\nexport function b3() { const s = l?.s; if (s) { return s?.d; } return 0; }\nexport function b4() { if (l?.s) { return l?.s?.d ?? 1; } return 0; }\nexport function b5() { if (l?.s) { if (l?.s) { return 1; } } return 0; }",
  ),
  // Where tsgolint parenthesizes an expression it moves out of a template, and which of two suggestions that start at
  // the same position wins.
  {
    ...typed(
      "no-unnecessary-template-expression",
      "namespace N0 {\ndeclare const s: string; const a = `${s}`;\n}\nnamespace N1 {\ndeclare const s: string; f(`${s}`); declare function f(x: string): void;\n}\nnamespace N2 {\ndeclare const s: string; const a = [`${s}`];\n}\nnamespace N3 {\ndeclare const s: string; const a = [`${s}`, 1];\n}\nnamespace N4 {\ndeclare const s: string; const a = `${s.trim()}`;\n}\nnamespace N5 {\ndeclare const s: string; f(`${s.trim()}`); declare function f(x: string): void;\n}\nnamespace N6 {\ndeclare const s: string; const a = { b: `${s}` };\n}\nnamespace N7 {\ndeclare const s: string; const a = `${s}`.length;\n}\nnamespace N8 {\ndeclare const s: string; const a = `${s + s}`;\n}\nnamespace N9 {\ndeclare const s: string; const a = `${'a'}`;\n}\nnamespace N10 {\ndeclare const s: string; function g() { return `${s}`; }\n}\nnamespace N11 {\ndeclare const s: string; const a = s + `${s}`;\n}\nnamespace N12 {\ndeclare const s: any; const a = [\n  `${s as string}`,\n];\n}\nnamespace N13 {\ntype T = string; declare const type: T; const a = [\n                  `${type}`,\n];\n}\nnamespace N14 {\ndeclare const s: string; const a = `${s.trim()}`.length;\n}\nnamespace N15 {\ndeclare const s: string; const a = s + `${s + s}`;\n}\nnamespace N16 {\ndeclare const s: string; const a = `${s + s}` + s;\n}\nnamespace N17 {\ndeclare const o: { s: string }; f(`${o.s}`); declare function f(x: string): void;\n}\nnamespace N18 {\ndeclare const o: { s: string }; new F(`${o.s}`); declare class F { constructor(x: string); }\n}\nnamespace N19 {\ndeclare const s: string; new F(`${s}`); declare class F { constructor(x: string); }\n}\nnamespace N20 {\ndeclare const s: string; const a = s ? `${s}` : s;\n}\nnamespace N21 {\ndeclare const s: string; const a = s ? `${s + s}` : s;\n}\nnamespace N22 {\ndeclare const s: string; const a = s ? `${s ? s : s}` : s;\n}\nnamespace N23 {\ndeclare const s: string; const a = (`${s}`);\n}\nnamespace N24 {\ndeclare const s: string; const a = (`${s + s}`);\n}\nnamespace N25 {\ndeclare const s: string; const a = `${s}` as string;\n}\nnamespace N26 {\ndeclare const s: any; const a = `${s as string}` as string;\n}\nnamespace N27 {\ndeclare const s: string; const a = typeof `${s}`;\n}\nnamespace N28 {\ndeclare const s: string; const a = typeof `${typeof s}`;\n}\nnamespace N29 {\ndeclare const s: string; const a = [...`${s}`];\n}\nnamespace N30 {\ndeclare const s: string; const a = `${s}`!;\n}\nnamespace N31 {\ndeclare const s: string; let a; a = `${s}`;\n}\nnamespace N32 {\ndeclare const s: string; let a; a = `${a = s}`;\n}\nnamespace N33 {\ndeclare const s: string; const a = `a${`${s}`}`;\n}\nnamespace N34 {\ndeclare const s: string; const a = { [`${s}`]: 1 };\n}\nnamespace N35 {\ndeclare const s: string; const a = () => `${s}`;\n}\nnamespace N36 {\ndeclare const s: string; const a = s || `${s || s}`;\n}\nnamespace N37 {\ndeclare const s: string; const a = s && `${s || s}`;\n}\nnamespace N38 {\ndeclare const s: string; const a = o[`${s}`]; declare const o: Record<string, 1>;\n}\nnamespace N39 {\ndeclare const s: string; const a = o[`${s.trim()}`]; declare const o: Record<string, 1>;\n}\nnamespace N40 {\ndeclare let s: string; const a = () => `${s = s}`;\n}\nnamespace N41 {\ndeclare let s: string; const a = () => `${s ? s : s}`;\n}\nnamespace N42 {\ndeclare let s: string; const a = () => `${s + s}`;\n}\nnamespace N43 {\ndeclare let s: string; const a = () => `${(s, s)}`;\n}\nnamespace N44 {\ndeclare let s: string; const a = `${(s)}`;\n}\nnamespace N45 {\ndeclare let s: string; const a = [`${(s)}`];\n}\nnamespace N46 {\ndeclare let s: string; const a = s || `${s ?? s}`;\n}\nnamespace N47 {\ndeclare let s: string; const a = `${s ?? s}` || s;\n}\nnamespace N48 {\ndeclare let s: string; const a = s && `${s ?? s}`;\n}\nnamespace N49 {\ndeclare let s: string; const a = s ?? `${s ?? s}`;\n}\nnamespace N50 {\ndeclare let s: string; const a = s ?? `${s + s}`;\n}\nnamespace N51 {\ndeclare let s: string; const a = s ?? `${s ? s : s}`;\n}\nnamespace N52 {\ndeclare let s: string; f`${`${s}`}`; declare function f(...x: unknown[]): void;\n}\nnamespace N53 {\ndeclare let s: string; `${s}`.trim();\n}\nnamespace N54 {\ndeclare let o: { s: string }; `${o.s}`.trim();\n}\nnamespace N55 {\ndeclare let o: { s: string }; const a = `${o.s}`.length;\n}\nnamespace N56 {\ndeclare let o: { s: string }; const a = p[`${o.s}`]; declare const p: Record<string, 1>;\n}\nnamespace N57 {\ndeclare let o: { s: string }; const a = [`${o.s}`];\n}\nnamespace N58 {\ndeclare let s: string; async function g() { await `${s}`; }\n}\nnamespace N59 {\ndeclare let s: string; function* g() { yield `${s}`; }\n}\nnamespace N60 {\ndeclare let s: string; function* g() { yield `${s + s}`; }\n}\nnamespace N61 {\ndeclare let s: string; const a = { ...{ b: `${s}` } };\n}\nnamespace N62 {\ndeclare let s: string; const a = new (`${s}` as any)();\n}\nnamespace N63 {\ndeclare let s: string; if (`${s}`) {}\n}\nnamespace N64 {\ndeclare let s: string; `${s}`;\n}\nnamespace N65 {\ndeclare let s: string; const a = (s, `${s}`);\n}\nnamespace N66 {\ndeclare let s: string; const a = (`${s}`, s);\n}",
    ),
    heldBack: [39, 84, 144, 147, 150],
  },
  typed(
    "prefer-nullish-coalescing",
    "namespace N0 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\n(a && b) || c || d;\n}\nnamespace N1 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\na || c || d;\n}\nnamespace N2 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\na && b || c || d;\n}\nnamespace N3 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\n(a || b) || c;\n}\nnamespace N4 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\na || (b && c) || d;\n}\nnamespace N5 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\na || b && c;\n}\nnamespace N6 {\ndeclare let a: string | null | undefined; declare let b: string | null | undefined; declare let c: string | null | undefined; declare let d: string | null | undefined;\na || b || c && d;\n}",
  ),
  // For the last `return`, tsgolint removes only the keyword, so another rule's fix can change the rest.
  {
    ...typed(
      "no-confusing-void-expression",
      "namespace N0 {\ndeclare function f(): Promise<void>; const g = async () => { return await f(); };\n}\nnamespace N1 {\ndeclare function f(): Promise<void>; const g = async (x: boolean) => { if (x) { return await f(); } f(); };\n}\nnamespace N2 {\ndeclare function f(): Promise<void>; const g = async (x: boolean) => { if (x) return await f(); f(); };\n}\nnamespace N3 {\ndeclare function f(): Promise<void>; const g = async () => await f();\n}\nnamespace N4 {\ndeclare function f(): Promise<void>; const g = async () => { return await (f()); };\n}\nnamespace N5 {\ndeclare function f(): Promise<void>; const g = async () => { return (await f()); };\n}\nnamespace N6 {\ndeclare function f(): Promise<void>; const g = async () => { return await f() };\n}",
    ),
    also: ["typescript/return-await"],
  },
  // With `noPropertyAccessFromIndexSignature`, bracket access to an undeclared property is allowed.
  {
    ...typed(
      "dot-notation",
      'namespace N0 {\ndeclare function make<K extends string>(k: Record<K, 1>): Record<K, { c: string }>; const KEYS = make({ a: 1, b: 1 }); KEYS["a"];\n}\nnamespace N1 {\ndeclare const KEYS: Record<"a" | "b", 1>; KEYS["a"];\n}\nnamespace N2 {\ndeclare const KEYS: { [K in "a" | "b"]: 1 }; KEYS["a"];\n}\nnamespace N3 {\ndeclare const KEYS: Record<string, 1>; KEYS["a"];\n}\nnamespace N4 {\ndeclare const KEYS: { a: 1 }; KEYS["a"];\n}\nnamespace N5 {\ndeclare const KEYS: Partial<{ a: 1 }>; KEYS["a"];\n}\nnamespace N6 {\ndeclare const KEYS: Pick<{ a: 1; b: 2 }, "a">; KEYS["a"];\n}\nnamespace N7 {\ndeclare const KEYS: { a: 1 } & { b: 2 }; KEYS["a"];\n}\nnamespace N8 {\ndeclare const KEYS: { a: 1 } | { a: 2 }; KEYS["a"];\n}\nnamespace N9 {\ndeclare const KEYS: Readonly<{ a: 1 }>; KEYS["a"];\n}',
    ),
    compilerOptions: { noPropertyAccessFromIndexSignature: true },
  },
  // The `?.` after `a?.[0]`: two reports start at the same position, and only their suggestions' output distinguishes
  // them.
  typed(
    "no-unnecessary-condition",
    "type T = { x: number; y?: { z: number } };\ndeclare const arr: T[], maybe: T[] | undefined, o: { l: T[]; m?: T[] }, tup: [T, T], nested: T[][], rec: Record<string, T[]>, k: string;\narr?.[0]?.x;\narr[0]?.x;\nmaybe?.[0]?.x;\nmaybe?.[0].x;\no.l?.[0]?.x;\no.m?.[0]?.x;\no.l[0]?.y?.z;\no.l?.[0]?.y?.z;\ntup?.[0]?.x;\ntup[0]?.x;\nnested?.[0]?.[0]?.x;\nnested[0]?.[0]?.x;\nnested[0][0]?.x;\nrec[k]?.[0]?.x;\nrec?.[k]?.[0]?.x;\n(arr as T[])?.[0]?.x;\narr?.[0]?.x ?? 1;\narr?.at(0)?.x;\nif (arr?.[0]) { k; }\nif (arr?.[0]?.x) { k; }\nexport {};",
  ),
  // The asserted type is also the contextual type of calls nested in the arguments, so the assertion isn't removed.
  typed(
    "no-unnecessary-type-assertion",
    'declare const root: HTMLElement, els: NodeListOf<Element>, hs: NodeListOf<HTMLElement>;\ndeclare function id<T>(a: T): T;\ndeclare function wrap<T>(a: T): { v: T };\ndeclare function get<T extends Element = Element>(s: string): T;\ndeclare function list<T extends Element = Element>(s: string): T[];\nexport const a1 = Array.from(root.querySelectorAll(".a")) as HTMLElement[];\nexport const a2 = Array.from(els) as Element[];\nexport const a3 = Array.from(hs) as HTMLElement[];\nexport const a4 = id(get("a")) as HTMLElement;\nexport const a5 = wrap(get("a")) as { v: HTMLElement };\nexport const a6 = id(id(get("a"))) as HTMLElement;\nexport const a7 = [...root.querySelectorAll(".a")] as HTMLElement[];\nexport const a8 = Array.from(root.querySelectorAll<HTMLElement>(".a")) as HTMLElement[];\nexport const a9 = list("a").map(x => x) as HTMLElement[];\nexport const b1 = id(list("a")) as HTMLElement[];\nexport const b2 = id([get("a")]) as HTMLElement[];\nexport const b3 = id({ v: get("a") }) as { v: HTMLElement };\nexport const b4 = id(root.querySelector(".a")) as HTMLElement | null;\nexport const b5 = Array.from(root.querySelectorAll(".a"), x => x) as HTMLElement[];\nexport const b6 = Promise.resolve(get("a")) as Promise<HTMLElement>;\nexport const b8 = Array.from(root.children) as HTMLElement[];\nexport const b9 = id(new Set(list("a"))) as Set<HTMLElement>;',
  ),
  // tsgolint keeps the parentheses in `(a) as B` and the `<B>` in `<B>a`.
  typed(
    "non-nullable-type-assertion-style",
    'declare const c: HTMLElement, m: Map<string, HTMLElement>, s: { get<T>(k: string): T | undefined; one(k: string): HTMLElement | null };\nexport const a1 = c.querySelector(".a") as HTMLElement;\nexport const a2 = c.querySelector(".a") as Element;\nexport const a3 = c.querySelector("div") as HTMLDivElement;\nexport const a4 = m.get("a") as HTMLElement;\nexport const a5 = s.get("a") as HTMLElement;\nexport const a6 = s.get<HTMLElement>("a") as HTMLElement;\nexport const a7 = s.one("a") as HTMLElement;\nexport let a8: HTMLElement; a8 = c.querySelector(".a") as HTMLElement;\nexport function a9() { return c.querySelector(".a") as HTMLElement; }\nexport const b1 = <HTMLElement>c.querySelector(".a");\nexport const b2 = (c.querySelector(".a")) as HTMLElement;',
  ),
  // tsgolint doesn't remove an assertion inside a method of an object literal that's passed to a generic call.
  typed(
    "no-unnecessary-type-assertion",
    "type S = { a: number };\ndeclare const st: { readonly value: { readonly a: number } };\ndeclare function define<T>(o: { setup(): T }): T;\ndeclare function plain(o: { setup(): unknown }): void;\nlet e1!: () => S;\nlet e2!: () => S;\nlet e3!: () => S;\nlet e4!: () => S;\nexport const h1 = define({\n  setup() {\n    e1 = () => st.value as S;\n    return () => null;\n  },\n});\nplain({\n  setup() {\n    e2 = () => st.value as S;\n    return () => null;\n  },\n});\nexport const h3 = define({\n  setup: () => {\n    e3 = () => st.value as S;\n    return () => null;\n  },\n});\nexport const h4 = define({\n  setup() {\n    e4 = function () {\n      return st.value as S;\n    };\n    const x: S = st.value as S;\n    return () => x;\n  },\n});\nexport { e1, e2, e3, e4 };",
  ),
  // oxlint checks every parameter, but not a parenthesized constructor name (`new (Set)()`).
  ts(
    "consistent-generic-constructors",
    'declare class Tree<A, B> { a: A; b: B }\ndeclare function make<T>(c: T): void;\ndeclare function gen<T>(): T;\nmake(Tree<number, void>);\nexport const i1 = Tree<number, void>;\nexport const i2 = gen<void>;\nexport const i3 = gen<void>();\nexport const i4 = new Tree<number, void>();\nexport type I5 = Tree<number, void>;\nexport const i6: Tree<number, void> | undefined = undefined;\nexport function c1(file: string, seen: Set<string> = new Set()) { file; seen; }\nexport const c2: Set<string> = new Set(["a"]);\nexport const c3: Set<string> = new Set();\nexport const c4 = new Set<string>();\nexport class C5 { a: Set<string> = new Set(); constructor(public b: Map<string, number> = new Map()) {} }\nexport const c6 = (seen: Set<string> = new Set()) => seen;\nexport function c7({ s }: { s: Set<string> } = { s: new Set() }) { s; }\nexport const c8: Set<string> = new Set<string>();\nexport let c9: Array<string> = new Array();\nexport const d1: Set<string> = new (Set)();\nexport const d2: globalThis.Set<string> = new globalThis.Set();',
  ),
  // A trailing comparison of the chain's last operand either joins the chain or keeps the whole chain from being
  // reported. Nothing chains onto a call like `f()`.
  {
    ...typed(
      "prefer-optional-chain",
      'type P = { text?: string; n?: number; o?: { v?: string } | null };\ndeclare const a: P | undefined, g: () => boolean, sel: () => { type: string } | undefined, rq: { data?: { rank: number } | null };\nexport const o1 = a === undefined || a.text === undefined || a.text === "";\nexport const o2 = a === undefined || a.text === undefined || a.text !== "";\nexport const o3 = a === undefined || a.text === undefined || a.text == "";\nexport const o4 = a === undefined || a.text === undefined || a.text != "";\nexport const o5 = !a || !a.text || a.text === "";\nexport const o6 = !a || !a.text || a.text !== "";\nexport const o7 = a == null || a.text == null || a.text === "";\nexport const o8 = a == null || a.text == null || a.text !== "x";\nexport const p1 = a === undefined || a.text === undefined || a.text === "" || a.n === 1;\nexport const p2 = a === undefined || a.text === undefined || a.text.length === 0;\nexport const p3 = a === undefined || a.text === undefined || a.text === g.name;\nexport const p4 = a === undefined || a.n === undefined || a.n === 0;\nexport const p5 = a === undefined || a.n === undefined || a.n > 0;\nexport const n1 = a !== undefined && a.text !== undefined && a.text !== "";\nexport const n2 = a !== undefined && a.text !== undefined && a.text === "";\nexport const n3 = a && a.text && a.text !== "";\nexport const n4 = a && a.text && a.text === "x";\nexport const n5 = a != null && a.text != null && a.text !== "";\nexport const n6 = a != null && a.text != null && a.text === "x";\nexport const n7 = a !== undefined && a.n !== undefined && a.n > 0;\nexport const c1 = sel() !== undefined && sel().type === "allTime";\nexport const c2 = rq.data !== undefined && rq.data !== null && sel() !== undefined && sel().type === "allTime";\nexport const c3 = sel() && sel().type === "allTime";\nexport const c4 = sel() !== undefined && sel().type;\nexport const c5 = rq.data !== undefined && rq.data !== null && rq.data.rank === 1;\nexport const c6 = sel() != null && sel().type === "allTime";',
    ),
    heldBack: [19],
  },
  {
    ...typed(
      "prefer-optional-chain",
      'type P = { text?: string; n?: number };\ndeclare const b: P, a: P | undefined;\nexport const s1 = b.text !== undefined && b.text === "";\nexport const s2 = b.text && b.text === "x";\nexport const s3 = b.text === undefined || b.text !== "";\nexport const s4 = b.text != null && b.text === "x";\nexport const s5 = a && a === b;\nexport const s6 = a !== undefined && a === b;\nexport const s7 = !b.text || b.text !== "x";\nexport const s8 = a && a.text && a.text === "x" && a.n;\nexport const s9 = a && a.text && a.text === "x" && a.n === 1;\nexport const t1 = a && a.text && "x" === a.text;\nexport const t3 = a && a.text !== undefined && a.text !== null && a.text === "x";\nexport const t4 = a && a.text && a.text === "x" || b;\n// oxlint-disable-next-line typescript/prefer-optional-chain\nexport const t5 = a && a.text && a.text === "x";',
    ),
    heldBack: [10, 11, 12, 13],
  },
  // `ShapeID` isn't `any`: `Omit` on a union doesn't resolve the types of the properties it drops, so the reference
  // isn't circular.
  typed(
    "no-unnecessary-type-assertion",
    'interface A { id: string; shape?: "c" }\ninterface B { id: string; shape?: ShapeID }\ntype N = A | B;\ndeclare const k: Omit<N, "shape">, l: Pick<N, "id">;\nconst shapes = { k, l } satisfies Record<string, { id: string }>;\nexport type ShapeID = keyof typeof shapes;\nexport function isValidShape(shape: string): shape is ShapeID { return shape in shapes; }\ndeclare function alias(s: string): string;\nexport function f1(v: { type?: ShapeID | "x" }): ShapeID {\n  const resolved = typeof v.type === "string" ? alias(v.type) : v.type;\n  switch (resolved) {\n    case undefined:\n      return "k";\n    default:\n      return resolved as ShapeID;\n  }\n}\nexport function f2(v: { type?: ShapeID | "x" }) { return alias(v.type as string | undefined ?? ""); }\nexport function f3(s: string) { if (!isValidShape(s)) { return `No such shape: ${s}.`; } return s; }\nexport type U = ShapeID | 1;\nexport const f4 = "k" as ShapeID;\nexport type V = any | 1;\n// oxlint-disable-next-line typescript/no-redundant-type-constituents\nexport type W = any | 1;\nexport const f5 = f4 as ShapeID;',
  ),
  // `a && a.b?.c` isn't fixed.
  {
    ...typed(
      "prefer-optional-chain",
      'declare const c: { editor?: { indentSize?: number | "tabSize"; o?: { p?: string } } }, el: { hover?: { content?: string }; item?: number } | undefined, e: { index?: number };\nexport const t1 = c.editor && typeof c.editor.indentSize !== "undefined" && c.editor.indentSize !== "tabSize";\nexport const t2 = c.editor && typeof c.editor.indentSize !== "undefined" && c.editor.indentSize === "tabSize";\nexport const t3 = c.editor && c.editor.indentSize !== undefined && c.editor.indentSize !== "tabSize";\nexport const t4 = c.editor && typeof c.editor.indentSize !== "undefined";\nexport const t5 = c.editor && typeof c.editor.indentSize !== "undefined" && e.index;\nexport const t6 = c.editor && typeof c.editor.o !== "undefined" && c.editor.o.p !== "x";\nexport const u1 = el && el.hover?.content && typeof e.index === "number";\nexport const u2 = el && el.hover?.content;\nexport const u3 = el && el.hover?.content && e.index;\nexport const u4 = el && el.hover && typeof e.index === "number";\nexport const u5 = el && el.hover?.content && typeof el.item === "number";\nexport const u6 = el && el.item && typeof e.index === "number";\nexport const u7 = el && el.hover?.content && e.index === 1;\nexport const v1 = el && el?.hover;\nexport const v2 = el && el?.item === 1;\nexport const v3 = el && el?.item !== undefined;\nexport const v4 = c.editor && c.editor?.o?.p;\nexport const v5 = c.editor && c.editor.o?.p === "x";\nexport const v6 = el && el.hover?.content !== undefined;\nexport const v7 = el != null && el.hover?.content;\nexport const v8 = el && el.hover && el.hover.content?.length;\nexport const v9 = !el || !el.hover?.content;\nexport const w1 = el && el.hover!?.content;\nexport const w2 = el && el["hover"]?.content;\nexport const w3 = el && el.hover?.content?.length;\n// oxlint-disable-next-line typescript/prefer-optional-chain\nexport const w4 = el && el?.hover;',
    ),
    heldBack: [3, 5, 6, 17],
  },
  // The first letter after `<!--` and `-->`, which start comments in a script.
  js("capitalized-comments", "<!-- lower\na;\n--> lower\na;\n<!--lower\na;\n<!-- \u00e9cole"),
  // The fix replaces every `@ts-ignore` in the comment, after any number of `/`. A `<!--` becomes `//`.
  {
    ...ts(
      "prefer-ts-expect-error",
      "// @ts-ignore @ts-ignore\na;\n//// @ts-ignore\na;\n/* / * @ts-ignore @ts-ignore */\na;\n<!-- @ts-ignore\na;",
    ),
    heldBack: true,
  },
  // After `a !== null && a.b !== null`: an operand that doesn't continue the chain, one that tests `a.b` again, and a
  // comparison of `a.b.c`.
  typed(
    "prefer-optional-chain",
    'type Deep = { c: string | null; n: number };\ntype Row = { path: string | null; deep: Deep | null; f(): Deep | null };\ndeclare const row: Row | null, other: Row | null, flag: boolean;\ndeclare function check(path: string): boolean;\nexport const a1 = row !== null && row.path !== null && check(row.path);\nexport const a2 = row !== null && row.path !== null && flag;\nexport const a3 = row !== null && row.deep !== null && row.deep.c !== null && flag;\nexport const a4 = row && row.path !== null && flag;\nexport const a5 = row !== null && row.path !== null && other !== null && other.path;\nexport const b1 = row !== null && row.path !== null && row.path;\nexport const b2 = row !== null && row.path !== null && row.path.length;\nexport const b3 = row !== null && row.deep !== null && row.deep && flag;\nexport const b4 = row !== null && row.path !== null && row.path != null;\nexport const b5 = row !== null && row.f() !== null && row.f();\nexport const c1 = row !== null && row.path !== null && row.path === "x";\nexport const c2 = row !== null && row.deep !== null && row.deep.n === 1 && flag;\nexport const c3 = row !== null && row.deep !== null && row.deep.c === null;\nexport const c4 = row !== null && row.deep !== null && row.deep.n !== 1;\n// oxlint-disable-next-line typescript/prefer-optional-chain\nexport const d1 = row !== null && row.path !== null && row.path;',
  ),
];

/** Returns a case's directory. Each case has its own config file. */
/** What `bun lint --fix` makes of a case that oxlint turns into `fixed`. */
export function withoutHeldBack({ text, heldBack = [], losesComment = [] }: Case, fixed: string): string {
  if (heldBack === true) return text;
  const [lines, left] = [text.split("\n"), [...heldBack, ...losesComment]];
  const kept = fixed.split("\n").map((line, index) => (left.includes(index + 1) ? lines[index] : line));
  return kept.join("\n");
}

/** What `bun lint` writes with `flags`. `byOxlint` is the case's entry in fixes.expected.json. */
export function writtenWith(flags: Flags, it: Case, byOxlint: Record<Flags, string>): string {
  if (it.written) return it.written[flags];
  if (it.isSuggestion) return { ...byOxlint, fix: it.text, suggestions: byOxlint.fix }[flags];
  if (flags === "fix") return withoutHeldBack(it, byOxlint.fix);
  if (flags === "dangerously" || !it.losesComment) return byOxlint[flags];
  const fixed = byOxlint.fix.split("\n");
  const suggested = (line: string, index: number) => (it.losesComment!.includes(index + 1) ? fixed[index] : line);
  return byOxlint.suggestions.split("\n").map(suggested).join("\n");
}

export const directoryOf = (index: number) => `${index}-${cases[index].rule.replace(/^.*\//, "")}`;

export const filesOf = ({
  rule,
  file,
  text,
  typed,
  options,
  also = [],
  compilerOptions,
}: Case): Record<string, string> => ({
  ".oxlintrc.json": JSON.stringify({
    plugins: ["typescript"],
    categories: { correctness: "off" },
    rules: { [rule]: options ? ["error", options] : "error", ...Object.fromEntries(also.map(it => [it, "error"])) },
  }),
  [file]: text,
  ...(typed && {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "esnext", module: "esnext", lib: ["esnext", "dom"], ...compilerOptions },
    }),
  }),
});
