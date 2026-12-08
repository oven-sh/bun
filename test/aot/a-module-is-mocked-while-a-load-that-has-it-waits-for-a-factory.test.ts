import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const kinds: Record<
  string,
  { file: string; text: string; statement: string; read: string; mock: string; use: string }
> = {
  "a CommonJS file by name": {
    file: "inner.cjs",
    text: `console.log("| inner runs");\nexports.inner = () => "original";`,
    statement: `import { inner } from "./inner.cjs";`,
    read: "inner()",
    mock: `() => ({ inner: () => "later mock", default: {} })`,
    use: ".inner()",
  },
  "a CommonJS file by default": {
    file: "inner.cjs",
    text: `console.log("| inner runs");\nmodule.exports = { inner: () => "original" };`,
    statement: `import exported from "./inner.cjs";`,
    read: "exported.inner()",
    mock: `() => ({ default: { inner: () => "later mock" } })`,
    use: ".default.inner()",
  },
  "a JSON file": {
    file: "inner.json",
    text: `{ "inner": "original" }`,
    statement: `import exported from "./inner.json";`,
    read: "exported.inner",
    mock: `() => ({ default: { inner: "later mock" } })`,
    use: ".default.inner",
  },
};

const importMocked = `import { value as mocked } from "./mocked.mjs";`;
const importers: Record<string, (kind: (typeof kinds)[string]) => Record<string, string>> = {
  "behind the module that is mocked": kind => ({
    "importer.mjs": `${importMocked}\n${kind.statement}\nconsole.log("| importer runs");\nexport const value = () => mocked() + " " + ${kind.read};`,
  }),
  "in front of the module that is mocked": kind => ({
    "importer.mjs": `${kind.statement}\n${importMocked}\nconsole.log("| importer runs");\nexport const value = () => mocked() + " " + ${kind.read};`,
  }),
  "below another module": kind => ({
    "importer.mjs": `${importMocked}\nimport { below } from "./below.mjs";\nconsole.log("| importer runs");\nexport const value = () => mocked() + " " + below();`,
    "below.mjs": `${kind.statement}\nconsole.log("| below runs");\nexport const below = () => "below " + ${kind.read};`,
  }),
};

const factories: Record<string, (call: string) => string> = {
  "at once": call => `() => {\n  console.log("| factory");\n  ${call}\n  return { value: () => "mock" };\n}`,
  "before it awaits": call =>
    `async () => {\n  console.log("| factory");\n  ${call}\n  await 0;\n  return { value: () => "mock" };\n}`,
  "after a timer": call =>
    `async () => {\n  console.log("| factory");\n  await new Promise(resolve => setTimeout(resolve, 5));\n  ${call}\n  return { value: () => "mock" };\n}`,
  "and imports the importer": call =>
    `async () => {\n  console.log("| factory");\n  ${call}\n  console.log("|", (await import("./importer.mjs")).value());\n  return { value: () => "mock" };\n}`,
};

const loads: Record<string, { statement: string; get: string }> = {
  "an import statement": { statement: `import { value } from "./outer.mjs";`, get: "value" },
  "import()": { statement: "", get: `(await import("./outer.mjs")).value` },
};

for (const [name, kind] of Object.entries(kinds)) {
  for (const [place, files] of Object.entries(importers)) {
    test.concurrent(
      `a factory calls vi.doMock() with ${name} that is imported ${place}`,
      async () => {
        const tests = Object.values(loads).flatMap(load =>
          Object.values(factories).map(
            factory => `import { test, vi } from "bun:test";
vi.mock("./mocked.mjs", ${factory(`vi.doMock("./${kind.file}", ${kind.mock});`)});
${load.statement}
test("the load keeps what it has", async () => console.log("|", ${load.get}()));
test("a later load gets the later mock", async () => {
  console.log("|", (await import("./importer.mjs")).value());
  console.log("|", (await import("./${kind.file}"))${kind.use});
});
`,
          ),
        );
        for (const flags of [[], ["--isolate"]]) {
          await Promise.all(
            tests.map(async text => {
              using dir = tempDir("aot-mock-in-a-factory", {
                "package.json": `{ "name": "mock-in-a-factory" }`,
                "mocked.mjs": `console.log("| mocked runs");\nexport const value = () => "not mocked";`,
                "outer.mjs": `import { value as inner } from "./importer.mjs";\nconsole.log("| outer runs");\nexport const value = () => "outer " + inner();`,
                [kind.file]: kind.text,
                "importer.test.mjs": text,
                ...files(kind),
              });
              const seenWith = async (...more: string[]) => {
                const { stdout, exitCode } = await run([bunExe(), "test", ...more, ...flags], String(dir), bunEnv);
                return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
              };
              const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
              expect(plain.lines).toContainEqual(expect.stringMatching(/^\| outer mock .*original$/));
              expect(plain.lines.at(-1)).toBe("| later mock");
              expect(compiled).toEqual(plain);
            }),
          );
        }
      },
      120_000,
    );
  }
}
