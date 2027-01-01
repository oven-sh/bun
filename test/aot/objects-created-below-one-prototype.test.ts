// Objects that Object.create() makes below one prototype, whose getter a loop reads. The run time counts what it is asked and what it makes.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const program = (objects: string) => `"use strict";
const above = Object.defineProperties({}, Object.getOwnPropertyDescriptors({ get size() { return this.held; } }));
const make = held => { const made = Object.create(above); made.held = held; return made; };
const all = ${objects};
function sum(turns) { let total = 0; for (const each of all) for (let turn = 0; turn < each.size; turn++) { each.held = 16; total += turn; } return total; }
let total = 0;
for (let turn = 0; turn < 5000; turn++) total += sum(16);
console.log(total);
`;

async function countsOf(objects: string, printed: string) {
  using dir = tempDir("aot-objects-created-below-one-prototype", { "main.cjs": program(objects) });
  const cwd = String(dir);
  built(
    await spawned([bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", join(cwd, "main")], cwd, bunEnv),
  );
  const counts = join(cwd, "counts");
  const ran = await spawned(["./main"], cwd, { ...bunEnv, BUN_JSC_aotCountsPath: counts });
  expect(ran).toEqual({ stdout: printed + "\n", stderr: "", exitCode: 0, signal: null });
  const lines = readFileSync(counts, "utf8")
    .split("\n")
    .map(line => line.split("\t"));
  const count = (asked: string) => lines.filter(([, name]) => name === asked).reduce((sum, [n]) => sum + Number(n), 0);
  return {
    questionsBeforeLoops: count("operation:operationAOTGetterBeforeLoop"),
    structures: count("counter:CompiledStructuresCreated"),
  };
}

describe("compile/aot/objects-created-below-one-prototype", () => {
  test("are laid out alike, and a site remembers the getter above them", async () => {
    const without = await countsOf("process.argv.length > 9 ? [make(1), make(2)] : []", "0");
    const { questionsBeforeLoops, structures } = await countsOf("[make(1), make(2)]", "1200000");
    // One more where the first object is taken for one below another prototype.
    expect(structures - without.structures).toBe(3);
    // 85,000 where each turn asks anew.
    expect(questionsBeforeLoops).toBeLessThan(2000);
  }, 120_000);
});
