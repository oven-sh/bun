import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const importerOf = (name: string, imported: string) =>
  `import { value as inner } from "./${imported}.mjs";\nconsole.log("| ${name} runs");\nexport const value = () => "${name} " + inner();`;

const modules = {
  "package.json": `{ "name": "factory-is-pending" }`,
  "mocked.mjs": `import { basename } from "node:path";\nconsole.log("| mocked runs");\nexport const value = () => "original " + basename("/x/b");`,
  "importer.mjs": importerOf("importer", "mocked"),
  "top.mjs": `import "./beside.mjs";\n` + importerOf("top", "importer"),
  "beside.mjs": `console.log("| beside runs");\nexport const value = () => "beside";`,
  "other.mjs": importerOf("other", "mocked"),
  "above.mjs": importerOf("above", "top"),
  "required.cjs": `console.log("| required runs");\nexports.value = () => "required " + require("./importer.mjs").value();`,
};

const refused = "require() async module";
const ask = (target: string) =>
  `try { console.log("|", require("./${target}").value()); } catch (error) { console.log("|", String(error).replaceAll(import.meta.dir, "")); }`;
const waits = {
  "a microtask": `await 0;`,
  "a timer": `await new Promise(resolve => setTimeout(resolve, 5));`,
};
const start = `import { test, vi } from "bun:test";\n`;
const ending = `test("the importer gets the mock", async () => console.log("|", (await import("./top.mjs")).value()));\n`;

async function compare(testFile: string, flags: string[]) {
  using dir = tempDir("aot-factory-is-pending", { ...modules, "top.test.mjs": start + testFile + ending });
  const seenWith = async (...more: string[]) => {
    const { stdout, exitCode } = await run([bunExe(), "test", ...more, ...flags], String(dir), bunEnv);
    return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
  };
  const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
  expect(plain.lines.at(-1)).toBe("| top importer mock");
  expect({ ...compiled, lines: compiled.lines.toSorted() }).toEqual({ ...plain, lines: plain.lines.toSorted() });
  return plain.lines;
}

for (const flags of [[], ["--isolate"]]) {
  for (const target of ["importer.mjs", "top.mjs", "required.cjs", "other.mjs", "above.mjs", "beside.mjs"]) {
    const isInTheLoad = ["importer.mjs", "top.mjs", "required.cjs"].includes(target);
    for (const [name, wait] of Object.entries(waits)) {
      test.concurrent(
        `the factory requires ${target} behind ${name} ${flags.join(" ")}`,
        async () => {
          const factory = `vi.mock("./mocked.mjs", async () => { ${wait} ${ask(target)} return { value: () => "mock" }; });\n`;
          const lines = await compare(factory + `import { value } from "./top.mjs";\n`, flags);
          expect(lines.some(line => line.includes(refused))).toBe(isInTheLoad);
        },
        120_000,
      );
    }
    test.concurrent(
      `a test requires ${target} while its import() waits ${flags.join(" ")}`,
      async () => {
        const factory = `const called = Promise.withResolvers(), required = Promise.withResolvers();
vi.mock("./mocked.mjs", async () => { called.resolve(); await required.promise; return { value: () => "mock" }; });\n`;
        const body = `const imported = import("./top.mjs"); await called.promise; ${waits["a timer"]} ${ask(target)} required.resolve(); console.log("|", (await imported).value());`;
        const lines = await compare(factory + `test("requires", async () => { ${body} });\n`, flags);
        expect(lines.some(line => line.includes(refused))).toBe(isInTheLoad);
      },
      120_000,
    );
  }
}
