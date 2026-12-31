import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A data file that was imported as text is mocked. An import() that had begun gets the file.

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
  "json": `{ "name": "real" }\n`,
  "toml": `name = "real"\n`,
  "txt": `real\n`,
};
const begun = {
  "import()": (file: string) => ({ before: `const asked = import("${file}");`, after: "await asked" }),
  "require() and import()": (file: string) => ({
    before: `require("${file}"); const asked = import("${file}");`,
    after: "await asked",
  }),
  "require()": (file: string) => ({ before: `require("${file}");`, after: `await import("${file}")` }),
  "nothing": (file: string) => ({ before: "", after: `await import("${file}")` }),
};

for (const [kind, text] of Object.entries(kinds)) {
  for (const [how, load] of Object.entries(begun)) {
    const gets = how.endsWith("import()") ? "the file" : "the mock";
    test(`${gets} is what is imported of a ${kind} file that ${how} had asked for`, async () => {
      const file = `./config.${kind}`;
      const { before, after } = load(file);
      const { plain, compiled } = await both(
        {
          [`config.${kind}`]: text,
          "a.test.ts": `import { mock, test } from "bun:test";
test("a", async () => {
  const type: string = (globalThis as any).never ?? "text";
  await import("${file}", { with: { type } });
  ${before}
  mock.module("${file}", () => ({ default: "mock", name: "mock" }));
  const imported: any = ${after};
  console.log("HEARD", String(imported.name ?? imported.default).trim());
});
`,
        },
        ["./a.test.ts"],
      );
      const expected = [gets === "the file" ? "HEARD real" : "HEARD mock"];
      expect(heardIn(plain.stdout)).toEqual(expected);
      expect(heardIn(compiled.stdout)).toEqual(expected);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
