import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const importerOf = (name: string, imported: string) =>
  `import { value as inner } from "./${imported}.mjs";\nexport const value = () => "${name} " + inner();`;

const importerOfTwo = (name: string, first: string, second: string) =>
  `import { value as a } from "./${first}.mjs";\nimport { value as b } from "./${second}.mjs";\nexport const value = () => "${name} " + a() + " " + b();`;

const load = (file: string) =>
  `try { console.log("|", (await import("./${file}.mjs")).value()); } catch (error) { console.log("|", String(error).split("\\n")[0].replaceAll(import.meta.dir, "")); }`;

for (const name of ["one", "two"]) {
  test.concurrent(
    `the mock has ${name}`,
    async () => {
      using dir = tempDir("aot-module-that-was-taken-out", {
        "package.json": `{ "name": "module-that-was-taken-out" }`,
        "mocked.cjs": `for (const name of ["one"].concat(globalThis.more ? ["four"] : [])) exports[name] = name;`,
        "reader.mjs": `import { one } from "./mocked.cjs";\nexport const value = () => "reader " + one;`,
        "four.mjs": `import { four } from "./mocked.cjs";\nexport const value = () => "four " + four;`,
        "middle.mjs": importerOf("middle", "reader"),
        "top.mjs": importerOf("top", "middle"),
        "beside.mjs": importerOf("beside", "reader"),
        "broken.mjs": importerOfTwo("broken", "middle", "four"),
        "entry.mjs": importerOfTwo("entry", "top", "broken"),
        "last.mjs": importerOfTwo("last", "top", "beside"),
        "a.test.mjs": `import { test } from "bun:test";\nimport { value } from "./entry.mjs";\ntest("entry", () => console.log("|", value()));`,
        "b.test.mjs": `import { test, vi } from "bun:test";
test("loads", async () => {
  ${load("broken")}
  vi.doMock("./mocked.cjs", () => ({ ${name}: "mock" }));
  ${load("four")}
  delete require.cache[require.resolve("./mocked.cjs")];
  ${load("last")}
});`,
      });
      const seenWith = async (...more: string[]) => {
        const { stdout, exitCode } = await run([bunExe(), "test", ...more], String(dir), bunEnv);
        return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
      };
      const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
      expect(plain.lines).toHaveLength(3);
      expect(compiled).toEqual(plain);
    },
    120_000,
  );
}
