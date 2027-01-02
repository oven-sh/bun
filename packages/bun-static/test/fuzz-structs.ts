// Random classes, which a profile sees undisturbed. Then their instances and prototypes are changed, also in the middle of a use.
//
//   bun test/fuzz-structs.ts <first seed> <last seed>

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Each trial has a process of its own, since a few changes end all structs. */
const [CASES, TRIALS] = [60, 6];

function generate(seed: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pick = <T>(...all: T[]) => all[below(all.length)];
  const some = (most: number, make: () => string) => Array.from({ length: below(most + 1) }, make);
  const value = () => pick("1", "2.5", "null", "text()", "[]", "{}", "() => 1", "hook()");
  /** "%" is a field, "&" a method, "@" any key and "~" a value. */
  const fill = (...forms: string[]) =>
    pick(...forms).replace(/[%&@~]/g, c =>
      c === "~" ? value() : pick(...(c === "%" ? "abcde" : c === "&" ? "mn" : "abcdemmngg")),
    );
  const stores = () =>
    some(5, () =>
      fill("this.% = ~;", "this.% = ~;", "this.% = this.% = ~;", "this.% = this.@;", "this.% ??= ~;", "last = this;"),
    ).join(" ");
  const member = () =>
    fill(
      "%;",
      "% = ~;",
      "% = ~;",
      "% = this.@;",
      "&() { return this.%; }",
      "&(v) { return this.% = v, hook(), this.@; }",
      "get g() { return hook(), this.%; }",
      "set %(v) { note(v); }",
    );
  const classOf = (name: string, base: string) => {
    if (!base && !below(4))
      return (
        "function " + name + "() { " + stores() + " } " + name + fill(".prototype.& = function () { return this.%; };")
      );
    const body = [pick("m() { return 1; }", "#p = text(); m() { return this.#p; }", ""), ...some(5, member)];
    if (below(3)) body.push("constructor() { " + (base && "super(); ") + stores() + " }");
    return "class " + name + (base && " extends " + base) + " { " + body.join(" ") + " }";
  };
  const use = () =>
    fill(
      "note(o.@)",
      "note(o.@)",
      "note(o.@, hook(), o.@)",
      "note(o.m(1))",
      "note(o.&?.(~))",
      "o.% = ~",
      "note('@' in o)",
      "note(o instanceof A, o instanceof Error)",
      "note(show({ ...o, %: 1 }))",
      "{ const p = new B(); note(p.@, hook(), p.@, p.&?.()); }",
      "{ const p = { a: 1, b: ~ }; note(p.@, hook(), p.@); }",
      "for (let i = 0; i < 2; i++) note(o.@, hook())",
    );
  const change = () =>
    fill(
      "T.@ = ~",
      "T.& = () => 'new'",
      "delete T.@",
      "delete T[Object.keys(T).pop()]",
      "for (const k of 'pqrstu') T[k] = 1; for (const k of 'utsrqp') delete T[k]; T.% = 7",
      "Object.defineProperty(T, '@', { get() { return 'got'; }, set(v) { note(v); }, configurable: true })",
      "Object.defineProperty(T, '@', { value: ~, writable: false })",
      "Object.defineProperty(T, '@', { enumerable: true })",
      "Object.assign(T, { @: ~, @: ~ })",
      "for (let i = 0; i < 99; i++) T[['@'][0]] = () => i",
      "Reflect.set({}, '@', ~, T)",
      "T.__defineGetter__('@', () => 3)",
      "Object.freeze(T)",
      "Object.preventExtensions(T)",
      "Object.setPrototypeOf(T, null)",
      "T.__proto__ = { @: ~, m: () => 'above' }",
      "Object.setPrototypeOf(T, new Proxy({}, { get: (_, k) => brief(k) }))",
      "new Stamp(T)",
      "A.call(T)",
      "A.prototype = { @: ~ }",
      "o = Object.create(T)",
      "o = { ...T }",
      "o = { __proto__: T, a: 1, b: 2 }",
      "o = Object.assign(Object.create(A.prototype), o)",
      "o = new A()",
      "o = Reflect.construct(A, [], B)",
      "o = Reflect.construct(B, [], A)",
      "o = new Stamp(Object.create(T))",
      "Object.defineProperty(A, Symbol.hasInstance, { value: () => false })",
    ).replaceAll("T", pick("o", "o", "A.prototype", "B.prototype", "B.prototype", "last"));
  const cases = Array.from({ length: CASES }, (_, n) =>
    [
      classOf("A", pick("", "", "", "Root")),
      classOf("B", "A"),
      "function M() { return " +
        pick("new A()", "new B()", "new B()", fill("{ a: ~, b: ~ }", "{ %: ~, %: ~, m() { return this.%; } }")) +
        "; }",
      "const K = M();",
      "cases.push([" + pick(2, 20, 300, 1200) + ", M, K, o => { " + [use(), ...some(6, use)].join("; ") + " }, [",
      ...Array.from({ length: 2 * TRIALS }, () => "  o => { " + change() + "; return o; },"),
      "]]);",
    ]
      .join("\n")
      .replace(/\b[ABMK]\b/g, name => name + n),
  );
  return [
    "let notes = [], pending, last = {};",
    "const cases = [], text = () => 'text'.repeat(2), brief = v => (Object(v) === v ? typeof v : String(v));",
    "const note = (...all) => void notes.push(all.map(brief).join()), hook = () => pending?.();",
    "const show = o => Reflect.ownKeys(o).map(k => k + ':' + Object.values(Object.getOwnPropertyDescriptor(o, k)).map(brief)).join(' ');",
    "const attempt = f => { try { return f(); } catch (e) { note(e.name); } };",
    "class Root { e = 1; n() { return 'root'; } } class Stamp extends class { constructor(o) { return o; } } { a = 1; b = 2; }",
    ...cases,
    "const [only, trial] = process.argv.slice(2);",
    "for (const [count, make, kept, use, changes] of only ? [cases[only]] : cases) {",
    "  for (let i = 0; i < (only ? 80 * (trial % 3) : count); i++) notes = [], attempt(() => use(make()));",
    "  let o = make();",
    "  for (const change of only ? changes.slice(2 * trial, 2 * trial + 2) : []) {",
    "    const fresh = make();",
    "    pending = () => { pending = undefined, attempt(() => o = change(o)); };",
    "    if (trial & 1) attempt(() => trial & 2 ? note(show(make())) : use(o));",
    "    hook();",
    "    for (const x of [o, fresh, kept, attempt(make)]) if (x) attempt(() => use(x)), note(show(x));",
    "    console.log(notes.splice(0).join(' | '));",
    "    if (!attempt(make)) break;",
    "  }",
    "}",
    "export {};",
  ].join("\n");
}

function run(...cmd: string[]) {
  const { stdout, stderr, exitCode } = Bun.spawnSync(cmd);
  return exitCode === 0 ? stdout.toString() : "failed: " + cmd.join(" ") + "\n" + stderr;
}
for (let seed = +process.argv[2]; seed <= +process.argv[3]; seed++) {
  const directory = mkdtempSync(join(tmpdir(), "structs-"));
  const [main, out, profile] = ["main.js", "main", "profile"].map(name => join(directory, name));
  const flags = [...(seed & 1 ? ["--sealed"] : []), ...(seed & 2 ? ["--check"] : [])];
  writeFileSync(main, generate(seed));
  for (const flag of ["--record", "--profile"]) {
    const text =
      run(process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", out, flag, profile, ...flags) + run(out);
    if (text.includes("failed: ")) throw new Error(text);
  }
  const wrong: string[] = [];
  for (let n = 0; n < CASES * TRIALS; n++) {
    const args = [Math.floor(n / TRIALS), n % TRIALS].map(String);
    const [expected, actual] = [run(process.execPath, main, ...args), run(out, ...args)];
    if (expected !== actual) wrong.push([main + " " + args.join(" "), expected, actual].join("\n"));
  }
  console.log("seed", seed, "has", wrong.length, "wrong trials of", CASES * TRIALS);
  if (wrong.length) (console.log(wrong[0]), (process.exitCode = 1));
  else rmSync(directory, { recursive: true });
}
