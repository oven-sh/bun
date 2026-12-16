// `{ ...o, a: 1, b: 2 }` defines `a` and `b` after the spread, so their types are those of 1 and 2, whatever `o` brings.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, string> = {
  "unknown-source.mjs": `const unknown = text => JSON.parse(text);
function state(options, input) {
  return { ...options, input, length: input.length, position: 0, line: 0, depth: 0, kind: null, done() { return this.position } };
}
for (const text of ['{}', 'null', '{"indent":2,"input":1}', '{"done":1,"position":"a","extra":[1],"kind":{},"line":null}', '{"0":1,"depth":{"a":1},"__proto__":2}']) {
  const made = state(unknown(text), "abc");
  for (let i = 0; i < 3; i++) made.position += made.length;
  console.log(Object.keys(made).join(), JSON.stringify(made), made.done());
}`,
  "known-source-of-other-types.mjs": `const defaults = { thead: ["a"], toJSON: null, tr: 1, pos: () => 1 };
const maybe = process.argv.length > 90 ? null : defaults;
const tables = { ...defaults, thead: { descendant: ["b"] }, toJSON: () => "json", tr: "text", pos: 2.5, kind: true };
const second = { ...maybe, thead: 1, toJSON: 1, tr: null, pos: [1], kind: undefined };
for (const made of [tables, second]) console.log(Object.keys(made).join(), typeof made.toJSON, made.tr, made.pos, made.kind);`,
  "declared-type-that-is-false.ts": `interface Options { name?: string; size?: number; list?: number[]; flag?: boolean }
const options: Options = JSON.parse('{"list":null,"flag":"yes","size":"1","name":7}');
function make(options: Options, i: number) {
  return { ...options, flag: i > 1, size: i, name: "n" + i, list: [i], index: i };
}
for (let i = 0; i < 4; i++) {
  const made = make(options, i);
  console.log(Object.keys(made).join(), made.flag, made.size, made.name, made.list.length, made.index);
}`,
  "accessors.mjs": `const unknown = JSON.parse('{"late":1,"a":"x","e":null,"b":[1]}');
let calls = 0;
const source = { get a() { calls++; return "a" }, get other() { calls++; return unknown } };
for (const from of [unknown, source]) {
  const made = { ...from, a: 1, b: 2, c: 3, d: 4, e: 5, get late() { return this.a + this.b } };
  console.log(Object.keys(made).join(), made.late, made.a + made.b + made.c + made.d + made.e, calls);
}`,
  "descriptor.mjs": `const hidden = JSON.parse("[{}]")[0];
hidden.get = function () { return this(); };
function first() { return "first was called"; }
Object.defineProperties(first, { limit: { enumerable: true, ...hidden } });
function second() { return "second was called"; }
Object.defineProperty(second, "limit", { enumerable: true, ...hidden });
function third() { return "third was called"; }
Object.defineProperty(third, "limit", { ...hidden, enumerable: true, configurable: true });
class Base {}
Object.defineProperties(Base.prototype, { late: { ...hidden, get() { return "late" }, enumerable: false } });
console.log(first.limit, second.limit, third.limit, new Base().late);`,
};

for (const [name, text] of Object.entries(programs)) {
  test(`names that a literal defines after a spread: ${name}`, async () => {
    using dir = tempDir("aot-names-after-a-spread", { [name]: text });
    const cwd = String(dir);
    const plain = await run([bunExe(), name], cwd, bunEnv);
    expect(plain.exitCode).toBe(0);
    const executable = join(cwd, "program");
    expect(
      (await run([bunExe(), "build", "--compile", "--aot", name, "--outfile", executable], cwd, bunEnv)).exitCode,
    ).toBe(0);
    const compiled = await run([executable], cwd, bunEnv);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  }, 120_000);
}
