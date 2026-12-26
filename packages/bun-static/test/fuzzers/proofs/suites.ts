// Holds the proofs against existing tests: [TEST262=directory] bun test/fuzzers/proofs/suites.ts <corpus | test262> <first batch> <batches> [jobs]
//
// A batch is one sealed program that runs the test which CASE names. It is built with BUN_STATIC_DOUBT, and again to use the proofs.
// Both must do the same, so it does not matter whether a test passes, or breaks the seal.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { firstDifference, run, scratch } from "../parts/batch";

const [suite, first, count, jobs = "4"] = process.argv.slice(2);
const isCorpus = suite === "corpus";
const root = isCorpus ? join(import.meta.dir, "../../../../../test/aot/parallel") : join(process.env.TEST262!, "test");
const SIZE = Number(process.env.SIZE ?? (isCorpus ? 25 : 200));
const textOf = (name: string) => readFileSync(join(root, name), "utf8");
const UNFIT = isCorpus
  ? /\beval\(|Worker|import\.meta|require\.main/
  : /\beval\b|\$262|negative:|flags:.*(module|raw)|\bimport\b|Temporal|Atomics|ShadowRealm|decorators|tail-call|regExpUtils|await-ident|(class|var|let|function) await\b|\(await\)/;
const patterns = isCorpus
  ? ["*/*.{ts,mjs,js,cjs}", "*/*/main.{ts,mts,cts,js,mjs,cjs}"]
  : ["{built-ins,language}/**/*.js"];
const all = (process.env.FILES?.split(" ") ?? patterns.flatMap(pattern => [...new Bun.Glob(pattern).scanSync(root)]))
  .filter(name => !name.includes("_FIXTURE") && !UNFIT.test(textOf(name)))
  .sort((a, b) => Bun.hash.crc32(a) - Bun.hash.crc32(b));

// The harness would make most values escape.
const ASSERTS = `function Test262Error(message) { this.message = message; }
Test262Error.thrower = () => { throw new Test262Error(); };
const say = text => void require("fs").writeSync(1, text + "\\n"), $DONE = error => say(error ? "failed" : "done");`;
const OWN_ASSERTS = `function assert(x) { say(typeof x + !!x); }
assert.sameValue = assert.notSameValue = (a, b) => say(typeof a + (a === b) + (typeof a === "number" ? 1 / a : ""));
assert.throws = (type, f) => { try { f(), say("returned"); } catch { say("threw"); } };
assert.compareArray = (a, b) => { for (let n = 0; n < b.length; n++) assert.sameValue(a[n], b[n]); };`;
function programOf(names: string[]) {
  if (isCorpus)
    return names
      .map((name, n) => `if (process.env.CASE === "${n}") await import(${JSON.stringify(join(root, name))});\n`)
      .join("");
  const cases = names.map((name, n) => {
    const text = textOf(name);
    const includes = /includes: \[(.*)\]/.exec(text)?.[1].split(/, */) ?? [];
    const helpers = includes.map(name =>
      name === "propertyHelper.js" ? "function verifyProperty() {}" : textOf(`../harness/${name.trim()}`),
    );
    const code = `if (process.env.CASE === "${n}") (function () { ${/noStrict/.test(text) ? "" : '"use strict";'}\n${[OWN_ASSERTS, ...helpers, text].join("\n")}\n})();\n`;
    try {
      return (
        new Function(code),
        new Bun.Transpiler({ loader: "js", inline: true, minify: { syntax: true } } as any).transformSync(code),
        code
      );
    } catch {}
  });
  return `${ASSERTS}\ntry {\n${cases.join("")}} catch { say("uncaught"); }\n`;
}

let [tests, findings] = [0, 0];
const report = (name: string, text: string) => void (findings++, console.log(`## ${name}: ${text.trim()}`));
async function test(names: string[]): Promise<unknown> {
  using directory = scratch();
  const [source, doubted, proven, profile] = [isCorpus ? "main.mjs" : "main.cjs", "a", "b", "profile"].map(
    directory.file,
  );
  writeFileSync(source, programOf(names));
  const build = (exe: string, flags: string[], env = {}) =>
    run(
      [process.execPath, join(import.meta.dir, "../../../cli.ts"), source, "-o", exe, "--sealed", ...flags],
      env,
      600,
    );
  const start = (exe: string, n: number) => run([exe], { CASE: `${n}` }, 20);
  const flags = process.env.FLAGS?.split(" ") ?? [];
  if (isCorpus && !(await build(proven, ["--record", profile])).code) {
    for (const n of names.keys()) await start(proven, n);
    flags.push("--profile", profile);
  }
  for (const exe of [doubted, proven]) {
    const { code, errors } = await (exe === doubted
      ? build(exe, [...flags, "--without", "futures"], { BUN_STATIC_DOUBT: "1" })
      : build(exe, Bun.hash.crc32(names[0]) & 1 ? [...flags, "--check"] : flags));
    if (!code) continue;
    if (errors.includes("error: the solver")) return report(`the batch of ${names[0]}`, errors.slice(0, 500));
    const rest = names.filter(name => !errors.includes(name.replace(/main\.\w+$/, "")));
    if (rest.length === names.length && names.length > SIZE / 4)
      return (await test(rest.splice(rest.length >> 1)), test(rest));
    return rest.length < names.length ? test(rest) : report(`the batch of ${names[0]}`, errors.slice(0, 500));
  }
  for (const [n, name] of names.entries()) {
    const [a, b] = [await start(doubted, n), await start(proven, n)];
    const refuted = /^refuted.*/m.exec(a.errors);
    tests++;
    if (refuted) report(name, refuted[0]);
    else if ((a.out !== b.out || a.code !== b.code) && a.code !== 137 && (await start(doubted, n)).out === a.out)
      report(
        name,
        `exit ${a.code} and ${b.code}: ${JSON.stringify(firstDifference(a.out, b.out) + b.errors.slice(0, 200))}`,
      );
  }
}
const batches = Array.from({ length: +count }, (_, n) => all.slice((+first + n) * SIZE).slice(0, SIZE)).values();
async function work() {
  for (const names of batches) if (names.length) await test(names);
}
await Promise.all(Array.from({ length: +jobs }, work));
console.log(`${findings} findings in ${tests} of ${all.length} tests`);
process.exitCode = +!!findings;
