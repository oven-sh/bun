import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload reads a data file through app code. vi.mock() of it in a test file is for what is loaded from then on.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-data-file-of-preload", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const kinds = {
  "json": [`{ "name": "real" }\n`, "api.name"],
  "toml": [`name = "real"\n`, "api.name"],
  "txt": ["real", "api"],
};
const factory = `() => ({ default: Object.assign(Object("mock"), { name: "mock" }) })`;

for (const [kind, [text, read]] of Object.entries(kinds)) {
  for (const place of ["beside the imports", "inside the test"]) {
    test(`vi.mock() of a ${kind} file ${place}`, async () => {
      const app = `import api from "./api.${kind}";\nexport const get = () => String(${read});\n`;
      const mock = `vi.mock("./api.${kind}", ${factory});`;
      const heard = `console.log("HEARD", get(), (await import("./late.ts")).get(), get());`;
      const { plain, compiled } = await both(
        {
          [`api.${kind}`]: text,
          "app.ts": app,
          "late.ts": app,
          "setup.ts": `import { get } from "./app.ts";\nget();\n`,
          "a.test.ts": `import { test, vi } from "bun:test";\nimport { get } from "./app.ts";\n${place === "inside the test" ? "" : mock + "\n"}test("a", async () => { ${place === "inside the test" ? mock : ""} ${heard} });\n`,
        },
        ["--preload", "./setup.ts", "./a.test.ts"],
      );
      expect(heardIn(plain.stdout)).toEqual(["HEARD real mock real"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
