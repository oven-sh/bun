// A tsconfig.json without "include" takes in every file under its folder. A build holds nothing but the names in the import and export
// statements of a module that nothing has asked for yet, so it asks for no attribute of one.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const data = `import data from "./data.json" with { type: "json" };\nexport const value = data.value;\n`;

const listed: [string, string][] = [
  ["import", data],
  [
    "import type",
    `import type { Name } from "./other" with { "resolution-mode": "import" };\nexport const name: Name = "a";\n`,
  ],
  ["export", `export { other } from "./other" with { type: "text" };\n`],
  ["export with an attribute that is no string", `export { other } from "./missing" with { type: 1 };\n`],
  ["an import type", `export type A = import("./other", { with: { "resolution-mode": "import" } }).Name;\n`],
  ["import()", `export const load = () => import("./data.json", { with: { type: "json" } });\n`],
];

async function expectToBuild(main: string, files: Record<string, string>, printed: string) {
  using folder = tempDir("aot-a-listed-file-imports-with-attributes", {
    "tsconfig.json": "{}",
    "data.json": `{ "value": 1 }`,
    "other.ts": `export type Name = string;\nexport const other = 2;\n`,
    ...files,
  });
  const executable = join(String(folder), "main" + (isWindows ? ".exe" : ""));
  const command = [bunExe(), "build", "--compile", "--aot", main, "--outfile", executable];
  built(await spawned(command, String(folder), bunEnv));
  const { stdout, exitCode } = await spawned([executable], String(folder), bunEnv);
  expect({ stdout, exitCode }).toEqual({ stdout: printed, exitCode: 0 });
}

for (const main of ["main.ts", "main.cjs"]) {
  test.each(listed)(`%s in a file that ${main} doesn't load`, async (_, text) => {
    await expectToBuild(main, { [main]: `console.log("main");\n`, "listed.ts": text }, "main\n");
  });
}

test("the file is read for its types", async () => {
  const main = `import type { Value } from "./listed";\nconst value: Value = 3;\nconsole.log(value);\n`;
  await expectToBuild("main.ts", { "main.ts": main, "listed.ts": data + "export type Value = number;\n" }, "3\n");
});

test("the file is loaded", async () => {
  const main = `import { value } from "./listed";\nconsole.log(value);\n`;
  await expectToBuild("main.ts", { "main.ts": main, "listed.ts": data }, "1\n");
});
