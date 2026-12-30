import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  bunRoot,
  copyOfEngine,
  generateAgainst,
  hasNoPrebuiltEngine,
  schemas,
  timeLimitOfOneRun,
} from "./prebuilt-engine.ts";

test.skipIf(hasNoPrebuiltEngine)(
  "a native method that a schema gains needs no other engine",
  async () => {
    const { root, generatedCopy } = copyOfEngine();
    using _ = root;
    const schema = schemas.find(path => path.endsWith("sourcemap.bind.ts"))!;
    const text = readFileSync(schema, "utf8");
    const member = "    findEntry: {";
    const method = "aMethodNobodyHasYet";
    expect(text).toContain(member);
    using changed = tempDir("schema-with-one-more-method", {
      "sourcemap.bind.ts": text
        // It lands in a string literal, where a backslash begins an escape.
        .replace(
          "../../codegen/bindgen-lib.ts",
          join(bunRoot, "src", "codegen", "bindgen-lib.ts").replaceAll("\\", "/"),
        )
        .replace(member, `    ${method}: { ...find, args: { lineOffset: b.any } },\n${member}`),
    });
    const sources = schemas.map(path => (path === schema ? join(String(changed), "sourcemap.bind.ts") : path));
    const { exitCode, errors, tableOfBuiltins } = await generateAgainst(generatedCopy, sources);
    // The reports of a run begin with "builtins table:". A refusal, or any other error, is another line.
    expect({
      errors: errors.split("\n").filter(line => line !== "" && !line.startsWith("builtins table:")),
      exitCode,
    }).toEqual({ errors: [], exitCode: 0 });
    // The table has one row for each name.
    const rows = tableOfBuiltins.split("\n").map(line => line.trim());
    expect(rows.filter(row => row.includes(method))).toEqual([`"${method}\\0"`]);
  },
  timeLimitOfOneRun,
);
