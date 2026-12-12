import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload or a test file loads a module that imports a CommonJS one, and a hook of the preload mocks the CommonJS one before each test.
// A test mocks it as well: the module that imported it goes on reading the hook's mock.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const library = `exports.name = "real";\nexports.rest = "rest";\n`;
const kinds = {
  "a file": { specifier: "./library.cjs", files: { "library.cjs": library } },
  "a package": {
    specifier: "library",
    files: {
      "node_modules/library/index.js": library,
      "node_modules/library/package.json": `{ "name": "library", "version": "1.0.0", "main": "index.js" }\n`,
    },
  },
};

for (const [kind, { specifier, files }] of Object.entries(kinds)) {
  for (const [hook, takesOriginal] of [
    ["beforeEach", false],
    ["beforeEach", true],
    ["beforeAll", false],
    ["beforeAll", true],
  ] as const) {
    for (const loadedBy of ["the preload", "a test file"]) {
      test(`${hook}() mocks ${kind} that ${loadedBy} loaded${takesOriginal ? ", and a test through its original" : ""}`, async () => {
        const mock = (name: string) =>
          `vi.doMock("${specifier}", () => ({ name: "${name}", rest: "rest of ${name}" }));`;
        using dir = tempDir("aot-hook-mock", {
          "package.json": "{}\n",
          ...files,
          "app.ts": `import { name, rest } from "${specifier}";\nexport const read = () => name + ", " + rest;\n`,
          "setup.ts": `import { ${hook}, vi } from "bun:test";\n${loadedBy === "the preload" ? `import "./app.ts";\n` : ""}${hook}(() => {\n  ${mock("hook")}\n});\n`,
          "a.test.ts": `import { test } from "bun:test";
import { read } from "./app.ts";
test("reads", () => console.log("HEARD a", read()));
`,
          "b.test.ts": `import { test, vi } from "bun:test";
import { read } from "./app.ts";
test("mocks", () => {
  ${takesOriginal ? `vi.doMock("${specifier}", async () => ({ ...(await vi.importActual("${specifier}")), name: "test" }));` : mock("test")}
  console.log("HEARD b", read());
});
test("reads", () => console.log("HEARD b again", read()));
`,
        });
        const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...args], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
        ]);
        expect(heardIn(plain.stdout)).toEqual(["HEARD a", "HEARD b", "HEARD b again"].map(each => `${each} hook, rest of hook`));
        expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}
