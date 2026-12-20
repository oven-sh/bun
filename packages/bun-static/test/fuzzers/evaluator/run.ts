// Compares code from strings with plain Bun: bun test/fuzzers/evaluator/run.ts <first seed> <count>
// If Node.js is on the path, what it does like the executable is not reported.
//
// FLAGS: the options for building host.js. EXE: an executable that has been built from it. MESSAGES=1 compares those of errors too.

import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { edited, reductions } from "../parts/syntax";
import { casesOf, type Case } from "./texts";

const [first, count] = process.argv.slice(2).map(Number);
const directory = mkdtempSync(join(tmpdir(), "bun-static-evaluator-"));
const [host, exe] = [join(import.meta.dir, "host.js"), process.env.EXE ?? join(directory, "host")];
const flags = (process.env.FLAGS ?? "--check --without inference").split(" ");
if (!process.env.EXE) await Bun.$`${process.execPath} ${import.meta.dir}/../../../cli.ts ${host} -o ${exe} ${flags}`;
const [BUN, NODE] = [[process.execPath, "--no-install", host], Bun.which("node") && ["node", host]];

let files = 0;
async function linesOf(command: string[], cases: Case[]) {
  const file = join(directory, `${files++}.json`);
  await Bun.write(file, JSON.stringify(cases));
  const output = Bun.file(`${file}.out`);
  await Bun.spawn([...command, file], { stdout: output, stderr: "ignore", timeout: 5000 + 100 * cases.length }).exited;
  const lines = (await Bun.file(output.name!).text()).split("\n").slice(0, -1);
  for (const path of [file, output.name!]) rmSync(path);
  return lines;
}
/** The text of a tool, or how deep the stack is, may differ. */
const isComparable = (line?: string) =>
  line !== undefined && !/RangeError|noteAll|note\(|native code|iterator\(/.test(line);
async function differences(cases: Case[]) {
  const [actual, expected] = await Promise.all([linesOf([exe], cases), linesOf(BUN, cases)]);
  const found = cases
    .map((c, n) => ({ c, actual: actual[n], expected: expected[n] }))
    .slice(0, actual.length + 1)
    .filter(({ actual, expected }) => actual !== expected && (actual ? isComparable(expected) : expected));
  const others =
    NODE && found.length
      ? await linesOf(
          NODE,
          found.map(({ c }) => c),
        )
      : [];
  return found.filter(({ actual, expected }, n) => !actual || actual !== others[n] || /SyntaxError/.test(expected));
}
/** Leaves out a piece of its syntax or, if it is invalid, of its words. */
function smallerTexts(text: string) {
  const [before, after] = ["function run() {", "\n}"];
  try {
    return reductions(before + text + after)
      .filter(([start]) => start >= before.length)
      .map(edit => edited(before + text + after, [edit]).slice(before.length, -after.length));
  } catch {
    const words = text.split(" ");
    return [8, 3, 1].flatMap(size => words.map((_, n) => words.toSpliced(n, size).join(" ")));
  }
}
const endsLoops = (text: string) =>
  (text.match(/\bwhile\b|for \([^;]*=/g) ?? []).length <= text.split("goesOn()").length - 1;
async function report(seed: number, c: Case) {
  let [smallest] = await differences([c]);
  if (!smallest) return console.log(`seed ${seed} differs, but not in a single case`);
  for (let next = smallest; next;) {
    const [how, text] = (smallest = next).c;
    const texts = smallerTexts(text).filter(t => t.length < text.length && (endsLoops(t) || !endsLoops(text)));
    next = undefined!;
    // One of them may have spoiled the next.
    for (const { c } of await differences(texts.sort((a, b) => a.length - b.length).map(t => [how, t])))
      next ??= (await differences([c]))[0];
  }
  console.log(`${smallest.c.join(": ")}\n  expected ${smallest.expected}\n  actual   ${smallest.actual}`);
  process.exitCode = 1;
}

const seeds = Array.from({ length: count }, (_, n) => first + n).values();
await Promise.all(
  Array.from({ length: availableParallelism() >> 1 }, async () => {
    for (const seed of seeds) for (const { c } of await differences(casesOf(seed, 500))) await report(seed, c);
  }),
);
rmSync(directory, { recursive: true });
console.log(`${500 * count} cases`);
