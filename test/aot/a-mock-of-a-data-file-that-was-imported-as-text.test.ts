import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A data file that was imported as text is mocked as its own type too.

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
  "json": [`{ "name": "real" }\n`, "json"],
  "toml": [`name = "real"\n`, "toml"],
};

for (const [kind, [text, type]] of Object.entries(kinds)) {
  const loaded = `await import("./config.${kind}", { with: { type: "text" } });`;

  for (const mock of ["vi.doMock", "mock.module"]) {
    test(`${mock}() of a ${type} file that was imported as text replaces it`, async () => {
      const { plain, compiled } = await both(
        {
          [`config.${kind}`]: text,
          "a.test.ts": `import { mock, test, vi } from "bun:test";
test("a", async () => {
  ${loaded}
  ${mock}("./config.${kind}", () => ({ default: { name: "mock" }, name: "mock" }));
  console.log("HEARD", (await import("./config.${kind}")).name);
});
`,
        },
        ["./a.test.ts"],
      );
      expect(heardIn(plain.stdout)).toEqual(["HEARD mock"]);
      expect(heardIn(compiled.stdout)).toEqual(["HEARD mock"]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
