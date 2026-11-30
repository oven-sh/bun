// fuzz/accepted-differences.tsv has patterns for programs whose output depends on a clock, randomness, a PID, a random
// folder name or the whole global object. A finding that matches is counted and not kept. A program that merely uses
// these things and prints something else wrong must still be kept.
//
// It also has patterns for the text of a function or a class: a compiled program returns the source text, and plain
// Bun returns what its transpiler printed (docs/compiler/compatibility.mdx, "Error messages"). The transpiler begins
// the body of a class on a new line. Two lines that first differ there are accepted, and two that differ in front of
// the text are kept.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const table = readFileSync(join(import.meta.dir, "fuzz", "accepted-differences.tsv"), "utf8")
  .split("\n")
  .filter(line => line !== "" && !line.startsWith("#"))
  .map(line => line.split("\t"));
const lines = table.filter(([, , , where]) => where === "both").map(([pattern]) => new RegExp(pattern));
// A line without a fourth column is matched against the two output lines alone.
const linesOfFindings = table
  .filter(([, , , where = "finding"]) => where === "finding")
  .map(([pattern]) => new RegExp(pattern));
const isAcceptedByItsLines = (plain: string, compiled: string) =>
  linesOfFindings.some(line =>
    line.test(`product default different output plain ${JSON.stringify(plain)} compiled ${JSON.stringify(compiled)}`),
  );
const isAccepted = (plain: string, compiled: string, program: string) =>
  lines.some(line =>
    line.test(
      `product default different output plain ${JSON.stringify(plain)} compiled ${JSON.stringify(compiled)}\n${program}`,
    ),
  );

const uses = [
  `const folder = mkdtempSync(join(tmpdir(), "x-"));\nwriteFileSync(join(folder, "a.js"), "");`,
  `const own = process.pid;`,
  `const began = new Date().getTime();`,
  `const size = statSync(path).size;`,
  `const id = crypto.randomUUID();`,
  `(function (root) {\n  root.seen = 1;\n})(globalThis);`,
  `run.call(globalThis, 1);`,
  `const root = globalThis;`,
  `use(process);`,
];

test.each(uses)("a wrong answer is kept in a program that uses %j", use => {
  expect(isAccepted("0 made 2,3,4 5,6,7", "0 made 2,2,2 3,3,3", `${use}\nconsole.log("0 made", made.join());\n`)).toBe(
    false,
  );
  expect(isAccepted("yes", "no", `${use}\nconsole.log(answer);\n`)).toBe(false);
});

test.each([
  ["pid 48211", "pid 48377", `console.log("pid", process.pid);`],
  ["at 1792857600123", "at 1792857600125", `console.log("at", new Date().getTime());`],
  ["in /tmp/x-Ab3dEf", "in /tmp/x-Zk9qLm", `console.log("in", mkdtempSync(join(tmpdir(), "x-")));`],
  ["id 3f2b8c1e-aaaa", "id 9d4e7a60-bbbb", `console.log("id", crypto.randomUUID());`],
  ["descriptor 12", "descriptor 14", `console.log("descriptor", openSync(path, "r"));`],
  ["gone true", "gone false", `console.log("gone", new WeakRef(thing).deref() === undefined);`],
  ["title,version", "version,title", `console.log(Object.keys(process).join());`],
  ["{ a: 1 }", "{ b: 1 }", `console.log(globalThis);`],
  ["a", "b", `for (const key in globalThis) console.log(key);`],
  ["a", "b", `console.log(Object.keys({ ...process }).join());`],
])("%j against %j is accepted", (plain, compiled, program) => {
  expect(isAccepted(plain, compiled, program + "\n")).toBe(true);
});

test.each([
  // one-key-all-operations prints a text with JSON.stringify, so the line break is `\n` inside one line.
  [`0 "class {\\n}",`, `0 "class { }",`],
  [
    `0 2: true function true "class {\\n  static [key] = 1;\\n}" 0 false x400`,
    `0 2: true function true "class { static [key] = 1; }" 0 false x400`,
  ],
  [
    `2 2 throws Type true true x2 | "class {\\n  static [key] = 1;\\n}" true true x18`,
    `2 2 throws Type true true x2 | "class { static [key] = 1; }" true true x18`,
  ],
  [`"class extends Base {\\n}"`, `"class extends Base {}"`],
  // console.log prints the line break itself: the line of plain Bun ends behind the brace.
  ["class {", "class { static made = 1; }"],
  ["keys: class {", "keys: class { }"],
])("the text of a class without a name, %j against %j, is accepted", (plain, compiled) => {
  expect(isAcceptedByItsLines(plain, compiled)).toBe(true);
});

test.each([
  [`1 "class {\\n}"`, `2 "class { }"`],
  [`"class {\\n}"`, `"class {\\n  made = 1;\\n}"`],
  [`"class {\\n}"`, `"function"`],
  ["0 class {", "1 class { made = 1; }"],
])("a wrong answer beside the text of a class without a name, %j against %j, is kept", (plain, compiled) => {
  expect(isAcceptedByItsLines(plain, compiled)).toBe(false);
});
