import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const declarations = (row: string) => `interface Row {
  draftedOn?: Date;
  counts?: Map<string, number>;
  tags?: number[];
  id: number;
}
const more = [1, 2];
const row: Row = ${row};
function give<T, U>(value: T, take: (value: T) => U): U {
  return take(value);
}
`;
const print = `try {
  console.log(use());
} catch (error) {
  console.log((error as Error).name);
}
`;

const uses = {
  "a text cut out of it": "return row.draftedOn!.toISOString().substring(0, 10);",
  "a number calculated from it": "return row.draftedOn!.getTime() + 1;",
  "a callback": "return give(row, value => value.draftedOn!.toISOString().substring(0, 10));",
  "a callback that tests it":
    'return give(row, value => (value.draftedOn ? value.draftedOn.toISOString().substring(0, 10) : "none"));',
  "an optional chain": "return give(row, value => value.draftedOn?.toISOString().substring(0, 10));",
  "a Map's method": 'return give(row, value => (value.counts!.delete("a") ? 1 : 2));',
  "an optional call": "return give(row, value => value.tags!.reverse?.().length);",
  "push of a list": "return give(row, value => value.tags!.push(...more) + 1);",
  "splice of a list": "return give(row, value => value.tags!.splice(0, 1, ...more).length);",
  "concat of a list": "return give(row, value => value.tags!.concat(...[more]).length);",
};
const build = [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "compiled"];

// The row has only an id, so nothing behind the first read of a method runs.
for (const flag of ["--aot-harden=proof-checks", "--aot-check=VerifyEachStage"]) {
  for (const [name, use] of Object.entries(uses)) {
    test(`a method of what is never there, with ${flag}: ${name}`, async () => {
      using dir = tempDir("aot-never-there", {
        "main.ts": `${declarations("{ id: 1 }")}function use() {\n  ${use}\n}\n${print}`,
      });
      const cwd = String(dir);
      const plain = await run([bunExe(), "main.ts"], cwd, bunEnv);
      const built = await run([...build, flag], cwd, bunEnv);
      expect({ exitCode: built.exitCode, said: built.exitCode ? built.stdout + built.stderr : "" }).toEqual({
        exitCode: 0,
        said: "",
      });
      expect((await run([join(cwd, "compiled")], cwd, bunEnv)).stdout).toBe(plain.stdout);
    });
  }
}

// Link's effects of one function at a time are taken to leave out what the method changes.
const there = {
  "(InitializeBuiltin) writes ExternalState": ["{ id: 1, draftedOn: new Date() }", uses["a callback"], "ExternalState"],
  "(CallBuiltin) may write what is seen": ["{ id: 1, tags: [1, 2] }", uses["an optional call"], "WhatIsSeen"],
  "(CallInline) may write what is seen": ["{ id: 1, counts: new Map() }", uses["a Map's method"], "WhatIsSeen"],
};
for (const [problem, [row, use, part]] of Object.entries(there)) {
  test(`a method of what is there has to be counted: ${problem}`, async () => {
    using dir = tempDir("aot-there", { "main.ts": `${declarations(row)}function use() {\n  ${use}\n}\n${print}` });
    let said = "";
    for (let id = 0; id < 4; id++) {
      const understated = `--aot-testing=UnderstateEffects:Summary/f${id}/${part}`;
      const built = await run([...build, "--aot-check=VerifyEachStage", understated], String(dir), bunEnv);
      said += built.stdout + built.stderr;
    }
    expect(said).toContain("EffectsNotCounted");
    expect(said).toContain(problem);
  });
}
