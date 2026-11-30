// fuzz/accepted-differences.tsv has patterns for programs whose output depends on a clock, randomness, a PID, a random
// folder name or the whole global object. A finding that matches is counted and not kept. A program that merely uses
// these things and prints something else wrong must still be kept.
//
// It also has patterns for the text of a class without a name: a compiled program returns the source text, and plain
// Bun returns what its transpiler printed (docs/compiler/compatibility.mdx, "Error messages"), which begins the body
// and each member on a new line. Two lines that differ in nothing else are accepted. A wrong answer in front of the
// text, in it or behind it is kept, and so is a run that ends with another exit code.
//
// The fuzzer's own functions read the table and describe each pair of runs.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { described, readKnown } from "./fuzz/fuzzer";
import { compare, type Run } from "./fuzz/runners";

const known = readKnown([join(import.meta.dir, "fuzz", "accepted-differences.tsv")]);
const product = { name: "product" };
const ran = (stdout: string, exitCode = 0, stderr = ""): Run => ({
  stdout,
  stderr,
  exitCode,
  signal: null,
  timedOut: false,
});
/** The two runs as the fuzzer describes them to a pattern: by the first line in which they differ, and by how they end. */
function descriptionOf(plain: Run, compiled: Run) {
  const verdict = compare(product, { text: "", extension: "js" }, plain, { build: ran(""), run: compiled });
  if (verdict.kind !== "different output")
    throw new Error(`the two runs are a finding of another kind: ${verdict.kind}`);
  return described(product, "default", verdict);
}
const isAccepted = (plain: string, compiled: string, program: string) => {
  const description = descriptionOf(ran(plain + "\n"), ran(compiled + "\n"));
  return known.some(entry => entry.where === "both" && entry.pattern.test(`${description}\n${program}`));
};
const usedAsAKey = "a class's source text, used as a key";
const insideOneLine = "the source text of a class without a name inside one line";
/** The patterns of the kind "finding" that accept the two runs, each named by the first words of its reason. */
function acceptedBy(plain: Run, compiled: Run) {
  const description = descriptionOf(plain, compiled);
  return known
    .filter(entry => entry.where === "finding" && entry.pattern.test(description))
    .map(entry => [usedAsAKey, insideOneLine].find(words => entry.why.startsWith(words)) ?? entry.why);
}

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

// one-key-all-operations prints a text with JSON.stringify, so each line break of plain Bun is `\n` inside one line.
const farIntoALine = Buffer.alloc(150, "x").toString();
test.each([
  [
    "of the first finding",
    `0 2: true function true "class {\\n  static [key] = 1;\\n}" 0 false x400`,
    `0 2: true function true "class { static [key] = 1; }" 0 false x400`,
  ],
  [
    "of the second finding",
    `2 2 throws Type true true x2 | "class {\\n  static [key] = 1;\\n}" true true x18`,
    `2 2 throws Type true true x2 | "class { static [key] = 1; }" true true x18`,
  ],
  ["without members", `0 "class {\\n}",`, `0 "class { }",`],
  ["without a blank in the source, below another class", `"class extends Base {\\n}"`, `"class extends Base {}"`],
  ["with three blanks in the source", `"class {\\n}"`, `"class {   }"`],
  ["with a method", `"class {\\n  method() {\\n    return 1;\\n  }\\n}"`, `"class { method() { return 1; } }"`],
  ["with a quote in a member", `"class {\\n  static name = \\"a\\";\\n}"`, `"class { static name = \\"a\\"; }"`],
  ["beside another such text", `"class {\\n}" "class {\\n}"`, `"class { }" "class { }"`],
  ["beside a text with a line break that both runs print", `"class {\\n}" "a\\nb"`, `"class { }" "a\\nb"`],
  [
    "far into a line",
    `${farIntoALine} "class {\\n  static [key] = 1;\\n}" behind`,
    `${farIntoALine} "class { static [key] = 1; }" behind`,
  ],
])("the text of a class without a name %s is accepted inside one line", (_, plain, compiled) => {
  expect(acceptedBy(ran(plain + "\n"), ran(compiled + "\n"))).toEqual([insideOneLine]);
});

test.each([
  ["a wrong answer in front of the text", `1 "class {\\n}"`, `2 "class { }"`],
  ["a wrong answer behind the text", `0 "class {\\n}" 5`, `0 "class { }" 6`],
  ["a type left in the first member", `"class {\\n  static [key] = 1;\\n}"`, `"class { static [key]: number = 1; }"`],
  ["a member lost", `"class {\\n  static [key] = 1;\\n}"`, `"class { }"`],
  ["another second member", `"class {\\n  a = 1;\\n  b = 2;\\n}"`, `"class { a = 1; b = 3; }"`],
  ["another third line", `"class {\\n  method() {\\n    return 1;\\n  }\\n}"`, `"class { method() { return 2; } }"`],
  [
    "a wrong answer behind a fourth line",
    `"class {\\n  method() {\\n    return 1;\\n  }\\n}" 5`,
    `"class { method() { return 1; } }" 6`,
  ],
  ["a text cut short", `"class {\\n  a = 1;\\n}"`, `"class { a = 1;"`],
  ["another text behind the brace", `"class {\\n}"`, `"class {\\n  made = 1;\\n}"`],
  ["no text of a class", `"class {\\n}"`, `"function"`],
  [
    "a line break lost in another text, behind a class that both runs print alike",
    `"class { }" "a\\nb"`,
    `"class { }" "a b"`,
  ],
  // The pattern takes a line break out of four places. A longer text is a finding, which is the safe side.
  [
    "a text of five lines",
    `"class {\\n  a = 1;\\n  b = 2;\\n  c = 3;\\n  d = 4;\\n}"`,
    `"class { a = 1; b = 2; c = 3; d = 4; }"`,
  ],
])("%s is kept where the text of a class without a name stands inside one line", (_, plain, compiled) => {
  expect(acceptedBy(ran(plain + "\n"), ran(compiled + "\n"))).toEqual([]);
});

// console.log prints the line break itself: the line of plain Bun ends behind the brace, and shows nothing of the members.
test.each([
  ["keys: class {\n}", "keys: class { }"],
  ["class {\n}", "class {}"],
])("%j against %j is accepted as the text of a class that is used as a key", (plain, compiled) => {
  expect(acceptedBy(ran(plain + "\n"), ran(compiled + "\n"))).toEqual([usedAsAKey]);
});

test.each([
  ["a wrong answer in front of the text", "0 class {\n}", "1 class { }"],
  ["members that the line of plain Bun does not show", "class {\n  made = 1;\n}", "class { made = 1; }"],
])("%s is kept where the text of a class is used as a key", (_, plain, compiled) => {
  expect(acceptedBy(ran(plain + "\n"), ran(compiled + "\n"))).toEqual([]);
});

test.each([
  [insideOneLine, `0 "class {\\n}",\n`, `0 "class { }",\n`],
  [usedAsAKey, "keys: class {\n}\n", "keys: class { }\n"],
])("an executable that ends with another exit code is kept: %s", (words, plain, compiled) => {
  expect(acceptedBy(ran(plain), ran(compiled))).toEqual([words]);
  expect(acceptedBy(ran(plain), ran(compiled, 1, "TypeError: undefined is not a function\n"))).toEqual([]);
});
