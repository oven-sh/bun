import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A module that a preload loads holds the preload's mock of a file. That the program mocks or loads a module above it changes nothing: a compiled run that gives it the file instead names the file.
const tariff = `globalThis.runs = (globalThis.runs ?? 0) + 1;\nconsole.log("TOLD ran tariff.cjs", globalThis.runs);\nexports.fee = "own " + globalThis.runs;\n`;
const invoice = `import { fee } from "./tariff.cjs";\nconsole.log("TOLD ran invoice.mjs", fee);\nexport const total = () => fee;\n`;
const desk = `import { total } from "./invoice.mjs";\nexport { total };\n`;
const fresh = `import { total } from "./invoice.mjs";\nexport const now = () => total();\n`;
const setup = `import { mock } from "bun:test";\nimport { total } from "./desk.mjs";\nconsole.log("TOLD preload", total());\nmock.module("./tariff.cjs", () => ({ fee: "first" }));\n`;
const mocks = {
  "vi.doMock()": ["", `vi.doMock("./tariff.cjs", () => ({ fee: "second" }));`],
  "vi.mock()": [`vi.mock("./tariff.cjs", () => ({ fee: "second" }));\n`, ""],
};
const others = {
  "nothing": ["", ""],
  "a mock.module() that nobody calls": [
    `const later = () => mock.module("./desk.mjs", () => ({ total: () => "never" }));\n`,
    "",
  ],
  "a mock.module() behind the reads": ["", `mock.module("./desk.mjs", () => ({ total: () => "later" }));`],
  "a mock.module() of the importer that nobody calls": [
    `const later = () => mock.module("./invoice.mjs", () => ({ total: () => "never" }));\n`,
    "",
  ],
};
const toldIn = (text: string) => text.split("\n").filter(line => line.startsWith("TOLD"));
const isNamed = (text: string) => /^ {2}tariff\.cjs(\?actual)?[:,] .*\bran$/m.test(text);

async function compare(files: Record<string, string>, flags: string[]) {
  using dir = tempDir("aot-named-below", {
    "package.json": "{}\n",
    "tariff.cjs": tariff,
    "invoice.mjs": invoice,
    "desk.mjs": desk,
    "fresh.mjs": fresh,
    "setup.mjs": setup,
    ...files,
  });
  const args = [...flags, "--preload", "./setup.mjs", "./a.test.mjs"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(toldIn(plain.stdout).length).toBeGreaterThanOrEqual(4);
  expect(compiled.exitCode).toBe(plain.exitCode);
  if (!isNamed(compiled.stderr)) expect(toldIn(compiled.stdout)).toEqual(toldIn(plain.stdout));
}

for (const flags of [[], ["--isolate"]]) {
  for (const [what, [above, behind]] of Object.entries(others)) {
    for (const [call, [hoisted, inside]] of Object.entries(mocks)) {
      test([what, call, ...flags].join(", "), async () => {
        await compare(
          {
            "a.test.mjs": `import { mock, test, vi } from "bun:test";\n${hoisted}${above}test("mocked again", async () => {\n  ${inside}\n  console.log("TOLD fresh", (await import("./fresh.mjs")).now());\n  ${behind}\n});\n`,
          },
          flags,
        );
      });
    }
  }
}
