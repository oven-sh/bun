import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function expectSame(files: Record<string, string>, heard: string[]) {
  using dir = tempDir("aot-do-mock-over-a-hook", { "package.json": "{}\n", ...files });
  const runs = await Promise.all(
    [[], ["--aot"], ["--aot", "--isolate"]].map(args =>
      run([bunExe(), "test", ...args, "--preload", "./preload.ts", "./a.test.ts"], String(dir), bunEnv),
    ),
  );
  expect(runs.map(({ stdout }) => heardIn(stdout))).toEqual([heard, heard, heard]);
  expect(runs.map(({ exitCode }) => exitCode)).toEqual([0, 0, 0]);
}

const leaves: Record<string, string> = {
  "leaf.cjs": `exports.leaf = () => "real";\n`,
  "leaf.mjs": `export const leaf = () => "real";\n`,
};
const importers: Record<string, (leaf: string) => string> = {
  "import *": leaf => `import * as all from "./${leaf}";\nexport const read = () => all.leaf();\n`,
  "import {}": leaf => `import { leaf } from "./${leaf}";\nexport const read = () => leaf();\n`,
};
const hook = (leaf: string, factory: string) =>
  `import { beforeAll, jest } from "bun:test";\nbeforeAll(() => {\n  jest.doMock("./${leaf}"${factory});\n});\n`;
const testFile = (leaf: string, before = "") => `import { test, vi } from "bun:test";
${before}import { read } from "./lib";
test("mocks", () => {
  console.log("HEARD", read());
  vi.doMock("./${leaf}", () => ({ leaf: () => "second" }));
});
test("reads", async () => {
  console.log("HEARD", read());
  console.log("HEARD", (await import("./${leaf}")).leaf());
  console.log("HEARD", read());
});
`;

// As in Vitest, vi.doMock() is for what is imported after it.
for (const leaf of Object.keys(leaves)) {
  for (const [form, lib] of Object.entries(importers)) {
    const files = { [leaf]: leaves[leaf], "lib.ts": lib(leaf) };

    test(`${form} of ${leaf} keeps the mock of a preload's hook`, () =>
      expectSame(
        { ...files, "preload.ts": hook(leaf, `, () => ({ leaf: () => "first" })`), "a.test.ts": testFile(leaf) },
        ["HEARD first", "HEARD first", "HEARD second", "HEARD first"],
      ));

    test(`${form} of ${leaf} keeps the automock of a preload's hook`, () =>
      expectSame({ ...files, "preload.ts": hook(leaf, ""), "a.test.ts": testFile(leaf) }, [
        "HEARD undefined",
        "HEARD undefined",
        "HEARD second",
        "HEARD undefined",
      ]));

    if (leaf === "leaf.cjs") continue;
    test(`${form} of ${leaf} keeps the test file's own mock under an automock of a preload's hook`, () =>
      expectSame(
        {
          ...files,
          "preload.ts": hook(leaf, ""),
          "a.test.ts": testFile(leaf, `vi.mock("./${leaf}", () => ({ leaf: () => "own" }));\n`),
        },
        ["HEARD own", "HEARD own", "HEARD second", "HEARD own"],
      ));
  }
}
