import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run as runTestaot } from "./engine/testaot";
import { without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const flags = ["build", "--compile", "--aot", "main.mjs", "--outfile=main.exe"];

test.skipIf(!!without("testaot"))("an imported function stays known although its module's object escapes", async () => {
  using dir = tempDir("aot-imported-names", {
    "main.mjs": `import "./reader.mjs";`,
    "reader.mjs": `
      import { createReadStream, readFileSync } from "node:fs";
      console.log(readFileSync(process.argv[2], "utf8"), createReadStream(process.argv[2]));`,
  });
  const wire = join(String(dir), "main.wire");
  expect(await run([bunExe(), ...flags, `--aot-out=${wire}`], String(dir), bunEnv)).toMatchObject({ exitCode: 0 });
  const printed = (await runTestaot("print", wire)).lines.join("\n");
  const [, variable] = /\{name="readFileSync" variable=(g\d+)/.exec(printed)!;
  const { lines } = await runTestaot("link", wire, "variables");
  expect(lines.find(line => line.split(" ")[1] === variable)).toMatch(/proven=builtin\(\w+ReadFileSync\)/);
});
