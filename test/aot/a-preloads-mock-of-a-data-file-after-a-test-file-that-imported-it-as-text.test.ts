import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a data file. A test file imports it as text and mocks it too. The next test file imports it as its own type.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-mock", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const kinds = {
  json: `{ "name": "real" }\n`,
  toml: `name = "real"\n`,
};
const imports = {
  "an import statement": (file: string) => [`import { name } from "${file}";\n`, `name`],
  "import()": (file: string) => ["", `(await import("${file}")).name`],
};

for (const [kind, text] of Object.entries(kinds)) {
  const file = `./config.${kind}`;
  for (const mock of ["vi.doMock", "mock.module"]) {
    for (const [by, read] of Object.entries(imports)) {
      test(`${by} gets a preload's mock of a ${kind} file after ${mock}() in an earlier test file`, async () => {
        const [statement, value] = read(file);
        const { plain, compiled } = await both(
          {
            [`config.${kind}`]: text,
            "setup.ts": `import { vi } from "bun:test";
vi.mock("${file}", () => ({ default: { name: "preload" }, name: "preload" }));
`,
            "a.test.ts": `import { mock, test, vi } from "bun:test";
test("a", async () => {
  await import("${file}", { with: { type: "text" } });
  ${mock}("${file}", () => ({ default: { name: "a" }, name: "a" }));
});
`,
            "b.test.ts": `import { test } from "bun:test";
${statement}test("b", async () => {
  console.log("HEARD", ${value});
});
`,
          },
          ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"],
        );
        expect(heardIn(plain.stdout)).toEqual(["HEARD preload"]);
        expect(heardIn(compiled.stdout)).toEqual(["HEARD preload"]);
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}
