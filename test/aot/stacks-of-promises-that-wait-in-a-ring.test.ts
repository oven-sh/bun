import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
import { stat } from "node:fs/promises";
const count = error => error.stack.split("\\n").length;
let text = "none";
const end = error => { text = count(error) < 12 ? "short" : "long"; };
const pause = ms => new Promise(done => setTimeout(done, ms));
let wholeAll, wholeSettled, wholeAny, wholeRace, wholeTwo, wholeNested, wholeFinally;
async function inner(isNative) {
  await 0;
  await 0;
  if (!isNative) return end(new Error("here"));
  try { await stat("/none/here/at/all"); } catch (error) { end(error); }
}
async function waitAll() { await 0; await wholeAll; }
async function ownAll(n) { await Promise.all([inner(n), waitAll()]); }
async function waitSettled() { await 0; await wholeSettled; }
async function ownSettled(n) { await Promise.allSettled([inner(n), waitSettled()]); }
async function waitAny() { await 0; await wholeAny; }
async function ownAny(n) { await Promise.any([inner(n), waitAny()]); }
async function waitRace() { await 0; await wholeRace; }
async function ownRace(n) { await Promise.race([inner(n), waitRace()]); }
async function between() { await 0; await wholeTwo; }
async function waitTwo() { await 0; await between(); }
async function ownTwo(n) { await Promise.all([inner(n), waitTwo()]); }
async function waitNested() { await 0; await wholeNested; }
async function ownNestedIn(n) { await Promise.all([inner(n), waitNested()]); }
async function ownNested(n) { await Promise.all([ownNestedIn(n), pause(1)]); }
async function waitFinally() { await 0; await wholeFinally; }
async function ownFinally(n) { await Promise.race([inner(n).finally(() => {}), waitFinally()]); }
const rings = { all: n => (wholeAll = ownAll(n)), allSettled: n => (wholeSettled = ownSettled(n)), any: n => (wholeAny = ownAny(n)), race: n => (wholeRace = ownRace(n)), two: n => (wholeTwo = ownTwo(n)), nested: n => (wholeNested = ownNested(n)), finally: n => (wholeFinally = ownFinally(n)) };
Error.stackTraceLimit = 400;
for (const name of Object.keys(rings))
  for (const isNative of [false, true]) {
    text = "none";
    rings[name](isNative);
    for (let turn = 0; turn < 400 && text === "none"; turn++) await pause(5);
    console.log(name, isNative, text);
  }
process.exit(0);
`;

test("an async stack lists each function of a ring of promises once", async () => {
  using dir = tempDir("aot-stacks-of-promises-that-wait-in-a-ring", { "main.mjs": program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const command = [bunExe(), "build", "--compile", "--aot", "--format=esm", "main.mjs", "--outfile", "program"];
  expect(await run(command, directory, env)).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "main.mjs"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  const short = ["all", "allSettled", "any", "race", "two", "nested", "finally"].flatMap(name => [
    `${name} false short`,
    `${name} true short`,
  ]);
  expect(plain).toMatchObject({ stdout: short.join("\n") + "\n", exitCode: 0 });
  expect(compiled).toMatchObject({ stdout: short.join("\n") + "\n", exitCode: 0 });
}, 120_000);
