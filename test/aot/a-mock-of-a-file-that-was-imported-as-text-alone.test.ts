import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

async function linesOf(project: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("aot-a-mock-of-a-file-imported-as-text", project);
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return {
    lines: stdout.split("\n").filter(line => line.startsWith("SAID")),
    exitCode,
    stderr: exitCode === 0 ? "" : stderr,
  };
}

const asks: [what: string, text: string][] = [
  ["import()", `(await import("./part.mjs")).kind`],
  ["require()", `require("./part.mjs").kind`],
];
const mocks: [what: string, outside: string, inside: string][] = [
  ["vi.doMock()", "", `vi.doMock("./part.mjs", () => ({ kind: "mocked" }));`],
  ["vi.mock()", `vi.mock("./part.mjs", () => ({ kind: "mocked" }));`, ""],
  ["mock.module()", "", `mock.module("./part.mjs", () => ({ kind: "mocked" }));`],
];

for (const [ask, answer] of asks) {
  for (const [mock, outside, inside] of mocks) {
    test.concurrent(`${mock}, then ${ask}`, async () => {
      const project = {
        "package.json": `{ "name": "made-up", "private": true }\n`,
        "part.mjs": `export const kind = "real";\n`,
        "a_test.mjs": `import { mock, test, vi } from "bun:test";
import text from "./part.mjs" with { type: "text" };
${outside}
test("one", async () => {
  ${inside}
  console.log("SAID", text.length > 0, ${answer});
});
`,
      };
      const plain = await linesOf(project);
      expect(plain).toEqual({ lines: ["SAID true mocked"], exitCode: 0, stderr: "" });
      expect(await linesOf(project, "--aot")).toEqual(plain);
    });
  }
}
