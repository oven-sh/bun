import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const factories = {
  "a synchronous factory": `() => ({ value: () => "mock" })`,
  "an asynchronous factory": `async () => { await 0; return { value: () => "mock" }; }`,
};

const ends = {
  "vi.doUnmock()": `vi.doUnmock("./mocked.mjs");`,
  "vi.doUnmock() and another import()": `vi.doUnmock("./mocked.mjs");\n  const next = import("./mocked.mjs");`,
  "vi.doUnmock() and vi.resetModules()": `vi.doUnmock("./mocked.mjs");\n  vi.resetModules();`,
};

for (const [factoryName, factory] of Object.entries(factories)) {
  for (const [endName, end] of Object.entries(ends)) {
    test.concurrent(
      `a mock of ${factoryName} ends by ${endName} while import() of it is under way`,
      async () => {
        const tests = Array.from(
          { length: 8 },
          (_, steps) => `import { test, vi } from "bun:test";
vi.mock("./mocked.mjs", ${factory});
vi.mock("./importer.mjs", () => ({ value: () => "mocked importer" }));
import { value } from "./outer.mjs";
test("the import keeps the mock", async () => {
  console.log("|", value(), (await import("./mocked.mjs")).value());
  const pending = import("./mocked.mjs");
  ${"await 0;\n  ".repeat(steps)}${end}
  console.log("|", (await pending).value());
  ${end.includes("next") ? `console.log("|", (await next).value());` : ""}
  console.log("|", (await import("./mocked.mjs")).value());
});
`,
        );
        await Promise.all(
          tests.map(async text => {
            using dir = tempDir("aot-import-in-flight", {
              "package.json": `{ "name": "import-in-flight" }`,
              "mocked.mjs": `console.log("| mocked runs");\nlet text = "original";\nexport const value = () => text;`,
              "importer.mjs": `import { value as mocked } from "./mocked.mjs";\nexport const value = () => mocked();`,
              "outer.mjs": `import { value as inner } from "./importer.mjs";\nexport const value = () => inner();`,
              "importer.test.mjs": text,
            });
            const seenWith = async (...flags: string[]) => {
              const { stdout, exitCode } = await run([bunExe(), "test", ...flags], String(dir), bunEnv);
              return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
            };
            const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
            expect(plain.lines.slice(0, 2)).toEqual(["| mocked importer mock", "| mock"]);
            expect(compiled).toEqual(plain);
          }),
        );
      },
      60_000,
    );
  }
}
