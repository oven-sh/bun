import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyOfEngine, generateAgainst, hasNoPrebuiltEngine, timeLimitOfOneRun } from "./prebuilt-engine.ts";

// The files of the table. WebKit's own build writes them beside what the engine is compiled with, for the programs that it links.
const filesOfTheTable = [
  "AOTBuiltinTableArrays.h",
  "AOTBuiltinTableAttachments.cpp",
  "AOTBuiltinTableBuiltins.cpp",
  "AOTBuiltinTableNames.cpp",
  "AOTBuiltinTableOverloads.cpp",
  "AOTBuiltinTableTypes.cpp",
];
const tableOfOtherNatives = "// Written from other natives.\n";

test.skipIf(hasNoPrebuiltEngine)(
  "the table that the engine's own programs were linked with is not compared",
  async () => {
    const { root, generatedCopy } = copyOfEngine();
    using _ = root;
    for (const name of filesOfTheTable) writeFileSync(join(generatedCopy, name), tableOfOtherNatives);
    const { exitCode, errors, tableOfBuiltins } = await generateAgainst(generatedCopy);
    // A compared file that differs is named on a line of its own. The reports of a run begin with "builtins table:".
    expect({
      errors: errors.split("\n").filter(line => line !== "" && !line.startsWith("builtins table:")),
      exitCode,
    }).toEqual({ errors: [], exitCode: 0 });
    // The run wrote AOTBuiltinTableNames.cpp itself, with another text than the engine's folder has under that name.
    expect(tableOfBuiltins).not.toBeOneOf(["", tableOfOtherNatives]);
  },
  timeLimitOfOneRun,
);
