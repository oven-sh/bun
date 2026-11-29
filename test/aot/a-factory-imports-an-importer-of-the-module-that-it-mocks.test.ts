import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const modules: Record<string, Record<string, string>> = {
  "a built-in module by name": {
    "mocked.mjs": `import { basename } from "node:path";\nconsole.log("| mocked runs");\nexport const value = () => "original " + basename("/x/b");`,
  },
  "a built-in module as a namespace": {
    "mocked.mjs": `import * as path from "node:path";\nconsole.log("| mocked runs");\nexport const value = () => "original " + path.basename("/x/b");`,
  },
  "a built-in module below a barrel": {
    "mocked.mjs": `export * from "./below.mjs";\nexport { basename } from "node:path";\nconsole.log("| mocked runs");`,
    "below.mjs": `import { basename } from "node:path";\nexport const value = () => "below " + basename("/x/b");`,
  },
  "a module that imports a CommonJS file and a built-in module": {
    "mocked.mjs": `import { below } from "./below.mjs";\nconsole.log("| mocked runs");\nexport const value = () => "original " + below();`,
    "below.mjs": `import { basename } from "node:path";\nimport { name } from "./name.cjs";\nconsole.log("| below runs");\nexport const below = () => basename("/x/b") + name();`,
    "name.cjs": `console.log("| name runs");\nexports.name = () => "name";`,
  },
  "a CommonJS file by name": {
    "mocked.mjs": `import { name } from "./name.cjs";\nconsole.log("| mocked runs");\nexport const value = () => "original " + name();`,
    "name.cjs": `console.log("| name runs");\nexports.name = () => "name";`,
  },
  "a module that is mocked too": {
    "mocked.mjs": `import { below } from "./below.mjs";\nconsole.log("| mocked runs");\nexport const value = () => "original " + below();`,
    "below.mjs": `console.log("| below runs");\nexport const below = () => "below";`,
    "before.mjs": `vi.mock("./below.mjs", () => {\n  console.log("| factory of below");\n  return { below: () => "mock of below" };\n});`,
  },
};

const testFile = (before: string) => `import { test, vi } from "bun:test";
${before}
vi.mock("./mocked.mjs", async () => {
  console.log("| factory");
  try {
    console.log("|", (await import("./importer.mjs")).value());
  } catch (error) {
    console.log("|", String(error));
  }
  return { value: () => "mock" };
});
import { value } from "./importer.mjs";
test("the importer gets the mock", () => console.log("|", value()));
`;

for (const [name, files] of Object.entries(modules)) {
  for (const flags of [[], ["--isolate"], ["--rerun-each=2"]]) {
    test.concurrent(
      `the original that the factory gets imports ${name} ${flags.join(" ")}`,
      async () => {
        const { "before.mjs": before = "", ...rest } = files;
        using dir = tempDir("aot-factory-imports-an-importer", {
          "package.json": `{ "name": "factory-imports-an-importer" }`,
          "importer.mjs": `import { value as inner } from "./mocked.mjs";\nexport const value = () => "importer " + inner();`,
          "importer.test.mjs": testFile(before),
          ...rest,
        });
        const seenWith = async (...more: string[]) => {
          const { stdout, exitCode } = await run([bunExe(), "test", ...more, ...flags], String(dir), bunEnv);
          return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
        };
        const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
        expect(plain.lines.some(line => line.startsWith("| importer "))).toBe(true);
        expect(plain.lines.at(-1)).toBe("| importer mock");
        expect(compiled).toEqual(plain);
      },
      120_000,
    );
  }
}
