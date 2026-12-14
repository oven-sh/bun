import { expect, test } from "bun:test";
import { copyOfEngine, generateAgainst, hasNoPrebuiltEngine, timeLimitOfOneRun } from "./prebuilt-engine.ts";

test.skipIf(hasNoPrebuiltEngine)(
  "an engine compiled with this tree's table is accepted",
  async () => {
    const { root, generatedCopy } = copyOfEngine();
    using _ = root;
    const { exitCode, errors, tableOfBuiltins } = await generateAgainst(generatedCopy);
    expect({
      // The reports of a run begin with "builtins table:". A refusal, or any other error, is another line.
      errors: errors.split("\n").filter(line => line !== "" && !line.startsWith("builtins table:")),
      // The generator compares the engine first. It writes the table only when it accepted the engine.
      isTableWritten: tableOfBuiltins !== "",
      exitCode,
    }).toEqual({ errors: [], isTableWritten: true, exitCode: 0 });
  },
  timeLimitOfOneRun,
);
