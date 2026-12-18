import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const importerOf = (name: string, imported: string) =>
  `import { value as inner } from "./${imported}.mjs";\nexport const value = () => "${name} " + inner();`;

const load = (file: string) =>
  `try { console.log("|", (await import("./${file}.mjs")).value()); } catch (error) { console.log("|", String(error).split("\\n")[0]); }`;

for (const flags of [[], ["--isolate"], ["--rerun-each=2"]]) {
  test.concurrent(
    `the mock lacks the name ${flags.join(" ")}`,
    async () => {
      using dir = tempDir("aot-module-that-ran", {
        "package.json": `{ "name": "module-that-ran" }`,
        "mocked.cjs": `for (const name of ["one"].concat(globalThis.more ? ["four"] : [])) exports[name] = name;`,
        "reader.mjs": `import { one } from "./mocked.cjs";\nexport const value = () => "reader " + one;`,
        "middle.mjs": importerOf("middle", "reader"),
        "top.mjs": importerOf("top", "middle"),
        "four.mjs": `import { four } from "./mocked.cjs";\nexport const value = () => "four " + four;`,
        "both.mjs": `import { value as middle } from "./middle.mjs";\nimport { value as four } from "./four.mjs";\nexport const value = () => "both " + middle() + four();`,
        "a.test.mjs": `import { test } from "bun:test";\nimport { value } from "./top.mjs";\ntest("top", () => console.log("|", value()));`,
        "b.test.mjs": `import { test, vi } from "bun:test";
test("loads", async () => {
  ${load("both")}
  vi.doMock("./mocked.cjs", () => ({ two: "mock" }));
  ${load("both")}
  delete require.cache[require.resolve("./mocked.cjs")];
  ${load("top")}
});`,
      });
      const seenWith = async (...more: string[]) => {
        const { stdout, exitCode } = await run([bunExe(), "test", ...more, ...flags], String(dir), bunEnv);
        return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
      };
      const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
      expect(plain.exitCode).toBe(0);
      if (flags[0] !== "--rerun-each=2") return void expect(compiled).toEqual(plain);
      // A known difference: the first pass deletes the mocked file from require.cache, and a compiled run lets go of the original with the entry. So the second pass runs the file
      // and its importers again, and what it loads itself stays under its mock: the imports end as they did before the mock. `bun test` gives the original back, and the mock
      // evicts its importers.
      const lacksFour = `| SyntaxError: Export named 'four' not found in module 'mocked.cjs'.`;
      const lacksOne = `| Error: No "one" export is defined on the mock of "./mocked.cjs". Did you forget to return it from the vi.doMock() factory?`;
      const before = ["| top middle reader one", "| top middle reader one", lacksFour, lacksOne, lacksOne, lacksFour];
      // The folder can have another spelling on another system.
      const withoutFolder = ({ lines, exitCode }: typeof plain) => ({
        lines: lines.map(line => line.replace(/'[^']*mocked\.cjs'/, "'mocked.cjs'")),
        exitCode,
      });
      expect(withoutFolder(plain)).toEqual({ lines: [...before, lacksOne, lacksOne], exitCode: 0 });
      expect(withoutFolder(compiled)).toEqual({ lines: [...before, lacksFour, before[0]], exitCode: 0 });
    },
    120_000,
  );
}
