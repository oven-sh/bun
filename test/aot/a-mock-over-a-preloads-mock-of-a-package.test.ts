import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a package with a factory that takes the original. A test file's own mock replaces it for what is imported next.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-mock", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const packages = {
  "an ES module": { type: "module", code: `export const word = () => "lib";\n` },
  "a CommonJS module": { type: "commonjs", code: `exports.word = () => "lib";\n` },
};

for (const [kind, { type, code }] of Object.entries(packages)) {
  for (const first of ["nothing", "the package", "its importer"]) {
    for (const mock of ["vi.doMock", "vi.mock"]) {
      test(`${mock}() over the preload's mock of a package that is ${kind}, after a test file that loaded ${first}`, async () => {
        const load = {
          "nothing": "",
          "the package": `await import("lib");`,
          "its importer": `await import("./user.ts");`,
        }[first];
        const { plain, compiled } = await both(
          {
            "setup.ts": `import { vi } from "bun:test";
vi.mock("lib", async importOriginal => ({ ...(await importOriginal()), word: () => "preload" }));
`,
            "node_modules/lib/package.json": `{ "name": "lib", "version": "1.0.0", "type": "${type}", "main": "index.js" }\n`,
            "node_modules/lib/index.js": code,
            "user.ts": `export { word } from "lib";\n`,
            "a.test.ts": `import { test } from "bun:test";
  test("a", async () => { ${load} });
`,
            "b.test.ts": `import { test, vi } from "bun:test";
  test("b", async () => {
    console.log("HEARD", (await import("./user.ts")).word());
    ${mock}("lib", () => ({ word: () => "test" }));
    console.log("HEARD", (await import("./user.ts")).word());
  });
`,
          },
          ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"],
        );
        const expected = heardIn(plain.stdout);
        expect(expected).toEqual(["HEARD preload", "HEARD test"]);
        expect(heardIn(compiled.stdout)).toEqual(expected);
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}
