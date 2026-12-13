import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

for (const builtin of ["node:path", "node:os"]) {
  for (const mocks of ["vi.mock", "vi.doMock"]) {
    for (const flags of [[], ["--isolate"]]) {
      test.concurrent(
        `${builtin} by ${mocks} ${flags.join(" ")}`,
        async () => {
          const mock = `${mocks}("${builtin}", () => ({ basename: () => "mock", EOL: "mock", default: {} }));`;
          const use = builtin === "node:path" ? `m.basename("/x/b")` : `m.EOL`;
          using dir = tempDir("aot-mocked-built-in-under-a-require", {
            "package.json": `{ "name": "mocked-built-in-under-a-require" }`,
            "required.mjs": `import { compiled } from "./compiled.mjs";\nexport const value = compiled();`,
            "compiled.mjs": `import { fromSource } from "./from-source.mjs?query";\nimport * as m from "${builtin}";\nexport const compiled = () => fromSource() + " and " + ${use};`,
            "from-source.mjs": `import * as m from "${builtin}";\nexport const fromSource = () => "source " + ${use};`,
            "required.test.mjs": `import { test, vi } from "bun:test";
${mocks === "vi.mock" ? mock : ""}
test("both get the mock", () => {
  ${mocks === "vi.mock" ? "" : mock}
  console.log("|", require("./required.mjs").value);
});
`,
          });
          const seenWith = async (...more: string[]) => {
            const { stdout, exitCode } = await run([bunExe(), "test", ...more, ...flags], String(dir), bunEnv);
            return { lines: stdout.split("\n").filter(line => line.startsWith("|")), exitCode };
          };
          const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
          expect(plain.lines).toEqual(["| source mock and mock"]);
          expect(compiled).toEqual(plain);
        },
        120_000,
      );
    }
  }
}
