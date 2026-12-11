import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test file mocks a file and one that it imports, both with their own exports and some others.
// The factory of the imported one is called first, and has settled when the other is called.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const said = (word: string) => `console.log("HEARD", "${word}");`;
const outer = {
  "jest.requireActual()": `() => { ${said("barrel")} return { ...jest.requireActual("./barrel.ts"), more: 1 }; }`,
  "vi.importActual()": `async () => { ${said("barrel")} return { ...(await vi.importActual("./barrel.ts")), more: 1 }; }`,
  "importOriginal()": `async importOriginal => { ${said("barrel")} return { ...(await importOriginal()), more: 1 }; }`,
};
const inner = {
  "vi.importActual()": `async () => { ${said("leaf")} return { ...(await vi.importActual("./leaf.ts")), pick: () => "mock" }; }`,
  "importOriginal()": `async importOriginal => { ${said("leaf")} return { ...(await importOriginal()), pick: () => "mock" }; }`,
};

for (const [ofBarrel, barrel] of Object.entries(outer)) {
  for (const [ofLeaf, leaf] of Object.entries(inner)) {
    for (const [where, inPreload, imports] of [
      ["", false, ""],
      [" that a preload mocks", true, ""],
      [" beside a CommonJS file", false, `import "./lighthouse.cjs";\n`],
    ] as const) {
      test(`${ofBarrel} of a file${where} and ${ofLeaf} of one that it imports`, async () => {
        const call = `vi.mock("./barrel.ts", ${barrel});\n`;
        using dir = tempDir("aot-mocked-below", {
          "package.json": "{}\n",
          "leaf.ts": `export const pick = () => "real";\nexport const rest = "rest";\n`,
          "barrel.ts": `export * from "./leaf.ts";\n`,
          "app.ts": `${imports}import { pick, rest } from "./barrel.ts";\nexport const read = () => pick() + " " + rest;\n`,
          "lighthouse.cjs": `exports.light = "on";\n`,
          "setup.ts": `import { jest, vi } from "bun:test";\n${inPreload ? call : ""}`,
          "a.test.ts": `import { jest, test, vi } from "bun:test";
import { read } from "./app.ts";
${inPreload ? "" : call}vi.mock("./leaf.ts", ${leaf});
test("reads", () => console.log("HEARD", read()));
`,
        });
        const args = ["--preload", "./setup.ts", "./a.test.ts"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...args], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
        ]);
        expect(heardIn(plain.stdout)).toEqual(["HEARD leaf", "HEARD barrel", "HEARD mock rest"]);
        expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}
