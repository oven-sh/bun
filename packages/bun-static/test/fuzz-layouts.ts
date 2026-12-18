// Random literals, classes and accesses, which a profile sees with one kind of object and which then run with all kinds.
//
//   bun test/fuzz-layouts.ts <first seed> <last seed>

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OBJECTS = [
  "({})",
  "({ a: 1, b: text() })",
  "({ b: [2], a: text() })",
  "({ a: 1, b: 2, c: 3, d: 4, e: 5 })",
  'JSON.parse(\'{"a":1,"c":{}}\')',
  "Object.assign({}, { e: 1, d: 2, c: 3, b: 4, a: text() })",
  "Object.freeze({ a: 1, b: text() })",
  "Object.seal({ a: 1, b: text() })",
  "Object.preventExtensions({})",
  "Object.setPrototypeOf({ a: 1, b: text() }, { c: 'above', set d(v) { note(v); } })",
  "Object.setPrototypeOf({}, null)",
  "Object.create({ a: 'above' })",
  "Object.defineProperty({ a: 1, b: text() }, 'a', { writable: false })",
  "Object.defineProperty({ a: 1, b: text() }, 'b', { enumerable: false })",
  "({ get a() { return delete this.b, note('a'); }, b: text() })",
  "({ a: 1, set b(v) { note(v); } })",
  "({ 1: 1, a: text(), 0: 0, [symbol]: 2 })",
  "(o => (delete o.a, o))({ a: 1, b: text() })",
  "(o => (Object.create(o).a, o))({ a: 1, b: text() })",
  "Object.fromEntries(Array.from({ length: 300 }, (_, n) => [n === 255 ? 'a' : 'k' + n, n]))",
  "new Proxy({ a: 1 }, { get: (o, k) => (note(k), o[k]), defineProperty: (o, k, d) => (note(k), Reflect.defineProperty(o, k, d)) })",
  "Object.assign([1], { a: 1, b: text() })",
  "Object.assign(() => {}, { a: 1 })",
  "(() => {})",
  "[1, 2]",
  "new Uint8Array(2)",
  "new Map()",
  "new String('ab')",
  "text()",
  "symbol",
  "BigInt(made)",
  "0",
  "null",
];

function generate(seed: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pick = <T>(...all: T[]) => all[below(all.length)];
  const any = (...all: (() => string)[]) => pick(...all)();
  const some = (most: number, make: () => string) => Array.from({ length: below(most + 1) }, make);
  const key = () => (below(8) ? pick(..."aabbcde") : pick("length", "name", "valueOf", "k7"));
  const name = () => (below(14) ? key() : pick("0", "[symbol]", "[note('b')]", "'c'"));
  const test = () => pick("x", "v", "!v", "v++", "x?.a", "y?.c", "''");
  const value = () =>
    pick("1", "v", "v++", "text()", "[]", "note(v)", "() => v", "x?." + key(), "y?." + key(), "(x = y, 2)", "fail(x)");
  const operand = (depth: number): string =>
    depth > 2
      ? pick("x", "y")
      : any(
          () => pick("x", "y", "undefined"),
          () => pick("x", "y"),
          () => literal(depth + 1),
          () => "(" + test() + pick(" && ", " && ", " || ") + operand(depth + 1) + ")",
          () => "(" + test() + " ? " + operand(depth + 1) + " : " + operand(depth + 1) + ")",
        );
  const member = (depth: number) =>
    below(2)
      ? name() + ": " + value()
      : below(3)
        ? "..." + operand(depth)
        : pick("get # () { return note(v); }", "get # () { return v; }", "set # (w) { note(w); }", "# () {}").replace(
            "#",
            name(),
          );
  // Bun puts a key that has two getters or two setters in the place of the last.
  const once = (all: string[]) => [
    ...new Map(all.map((text, n) => [/^[gs]et \S+/.exec(text)?.[0].replaceAll("'", "") ?? n, text])).values(),
  ];
  const literal = (depth = 0): string => "{ " + once(some(5, () => member(depth))).join(", ") + " }";
  const field = () =>
    name() +
    pick(
      "",
      " = 1",
      " = []",
      " = " + value(),
      " = " + value(),
      " = this.a",
      " = note(show(this))",
      " = (Object.preventExtensions(this), 1)",
    ) +
    ";";
  const fields = () => [...some(3, field), pick("", "", "#p = text();", "#q() {}"), ...some(3, field)].join(" ");
  const target = () => pick("x", "y", "o");
  const statement = () =>
    any(
      () => "o = " + literal(),
      () => "o = " + literal(),
      () =>
        "o = new (class " + pick("", "extends Given", "extends Seen", "extends Array") + " { " + fields() + " })(y)",
      () => "note(" + target() + "." + key() + ")",
      () => "note(" + target() + "." + key() + ")",
      () => "note('" + key() + "' in " + target() + ")",
      () => target() + "[['" + key() + "'][+!objects]] = " + value(),
      () => "note({ __proto__: x, m() { return super." + key() + "; } }.m())",
      () => target() + "." + key() + pick(" = ", " = ", " ??= ") + value(),
      () => pick("delete o." + key(), "({ " + key() + ": y, ...o } = o)", "x = o", "note(Object.keys(o).join())"),
    );
  const cases = Array.from({ length: 150 }, () => {
    const body = [statement(), ...some(4, statement)].map(s => "try { " + s + "; } catch (e) { note(e.name); }");
    return (
      "[" +
      [pick(1, 5, 30, 300, 1200), below(6), pick(1, 1, 6, 12)] +
      ", (x, y, v) => { let o = {}; " +
      body.join(" ") +
      " return o; }],"
    );
  });
  return [
    "let notes = [], made = 0;",
    "const symbol = Symbol(), text = () => 'text' + made++, brief = v => (Object(v) === v ? typeof v : String(v));",
    "const note = v => (notes.push(brief(v)), v), fail = v => { if (typeof v !== 'object') throw new RangeError(); };",
    "const show = o => Object(o) !== o ? brief(o) : Reflect.ownKeys(o).slice(-24).map(k => brief(k) + ':' + Object.values(Object.getOwnPropertyDescriptor(o, k)).map(brief)).join(' ');",
    "let seen; class Seen { e = 1; constructor() { seen = this; } } class Given { constructor(o) { return o; } }",
    "const objects = [" + OBJECTS.map(o => "() => " + o).join(",\n") + "];",
    "const cases = [",
    ...cases,
    "];",
    "for (const [n, [count, first, kinds, f]] of cases.entries()) {",
    "  for (let i = 0; i < count; i++) f(objects[kinds > 6 ? i % kinds : (first + (i % kinds)) % 6](), objects[first](), 1);",
    "  if (process.argv[2]) for (let i = 0; i < 2 * objects.length; i++) {",
    "    notes = [], made = seen = 0;",
    "    const x = objects[i >> 1](), y = objects[(i * 7 + n) % objects.length](), o = f(x, y, i & 1);",
    "    console.log(n + ' ' + i + ' ' + [o, x, y, seen].map(o => (typeof o === 'function' ? brief(o.a) : show(o))).join(' | ') + ' | ' + notes);",
    "  }",
    "}",
    "export {};",
  ].join("\n");
}

function run(...cmd: string[]) {
  const { stdout, stderr, exitCode } = Bun.spawnSync(cmd);
  if (exitCode !== 0) throw new Error(cmd.join(" ") + "\n" + stderr);
  return stdout.toString().split("\n");
}
for (let seed = +process.argv[2]; seed <= +process.argv[3]; seed++) {
  const directory = mkdtempSync(join(tmpdir(), "layouts-"));
  const [main, out, profile] = ["main.js", "main", "profile"].map(name => join(directory, name));
  const flags = [...(seed & 1 ? ["--sealed"] : []), ...(seed & 2 ? ["--check"] : [])];
  writeFileSync(main, generate(seed));
  for (const flag of ["--record", "--profile"]) {
    run(process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", out, flag, profile, ...flags);
    run(out);
  }
  const [expected, actual] = [run(process.execPath, main, "all"), run(out, "all")];
  const wrong = [...expected.keys()].filter(n => expected[n] !== actual[n]);
  console.log("seed", seed, "has", wrong.length, "wrong lines of", expected.length);
  if (wrong.length) (console.log([main, expected[wrong[0]], actual[wrong[0]]].join("\n")), (process.exitCode = 1));
  else rmSync(directory, { recursive: true });
}
