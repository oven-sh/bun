import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A helper that a test file imports mocks what the test file imports too.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-helper-mocks", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const call = (file: string, how: string) => `${how}("./${file}", () => ({ rate: () => "mock" }));`;
const commonJS = (file: string, how: string) =>
  `const { mock, vi, jest } = require("bun:test");\n${call(file, how)}\nexports.ready = true;\n`;
const esModule = (file: string, how: string) =>
  `import { mock, vi, jest } from "bun:test";\n${call(file, how)}\nexport const ready = true;\n`;
const cases = {
  "a CommonJS helper, an ES module": ["helper.cjs", commonJS, "api.ts", `export const rate = () => "real";\n`, "real"],
  "a CommonJS helper, a CommonJS file": ["helper.cjs", commonJS, "api.cjs", `exports.rate = () => "real";\n`, "real"],
  "an ES module, a module with a top-level await": [
    "helper.ts",
    esModule,
    "api.ts",
    `await 0;\nexport const rate = () => "real";\n`,
    "mock",
  ],
} as const;

for (const [name, [helper, text, file, body, first]] of Object.entries(cases)) {
  for (const how of helper === "helper.ts" ? ["mock.module", "jest.mock"] : ["mock.module", "jest.mock", "vi.doMock"]) {
    test(`${name}, ${how}()`, async () => {
      const { plain, compiled } = await both(
        {
          [helper]: text(file, how),
          [file]: body,
          "b.test.ts": `import { test } from "bun:test";\nimport { rate } from "./${file}";\ntest("b", () => console.log("HEARD", rate()));\n`,
          "a.test.ts": `import { test } from "bun:test";\nimport { ready } from "./${helper}";\nimport { rate } from "./${file}";\ntest("a", async () => { console.log("HEARD", ready, rate(), (await import("./${file}")).rate()); });\n`,
        },
        ["./a.test.ts", "./b.test.ts"],
      );
      // Which of two CommonJS files `bun test` runs first hangs on the order in which their fetches end.
      if (file !== "api.cjs") expect(heardIn(plain.stdout)).toEqual([`HEARD true ${first} mock`, "HEARD real"]);
      expect(heardIn(compiled.stdout)).toEqual([`HEARD true ${first} mock`, "HEARD real"]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}

// The helper mocks a file that it doesn't load, in two test files. The first doesn't import that file.
const mocks = (body: string) => ({
  "helper.cjs": `const { mock } = require("bun:test");\ntry { mock.module("./api.ts", () => ({ rate: () => "mock" })); console.log("HEARD mocked"); } catch (e) { console.log("HEARD", e.message); }\nexports.ready = true;\n`,
  "api.ts": `console.log("HEARD api runs");\n${body}`,
  "both.test.ts": `import { test } from "bun:test";\nimport { ready } from "./helper.cjs";\nimport { rate } from "./api.ts";\ntest("both", () => console.log("HEARD both", ready, rate()));\n`,
  "helper.test.ts": `import { test } from "bun:test";\nimport { ready } from "./helper.cjs";\ntest("helper", () => console.log("HEARD helper", ready));\n`,
});

test("a file that only a later test file imports doesn't run for the first", async () => {
  const { plain, compiled } = await both(mocks(`export const rate = () => "real";\n`), [
    "./helper.test.ts",
    "./both.test.ts",
  ]);
  expect(heardIn(plain.stdout).slice(0, 2)).toEqual(["HEARD mocked", "HEARD helper true"]);
  expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
  expect(compiled.exitCode).toBe(plain.exitCode);
});

test("what a file throws doesn't come out of the call that mocks it", async () => {
  const { plain, compiled } = await both(
    mocks(`throw new Error("thrown by api");\nexport const rate = () => "real";\n`),
    ["./both.test.ts"],
  );
  expect(heardIn(plain.stdout)).toEqual(["HEARD mocked", "HEARD api runs"]);
  expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
  expect(compiled.exitCode).toBe(plain.exitCode);
});

// The helper mocks a file that another import of the test file imports. The load hasn't requested that file by then.
const imported = {
  "an import": [`import { rate } from "./api.FILE";\nexport const get = () => rate();\n`, ["after"]],
  "an import a file deeper": [`export { get } from "./deeper.ts";\n`, ["after"]],
  "a require()": [`const api = require("./api.FILE");\nexport const get = () => api.rate();\n`, ["after", "before"]],
} as const;

for (const [file, body] of [
  ["cjs", `console.log("HEARD api runs");\nexports.rate = () => "real";\n`],
  ["ts", `console.log("HEARD api runs");\nexport const rate = () => "real";\n`],
] as const) {
  for (const [name, [text, orders]] of Object.entries(imported)) {
    // Which of the two fetches ends first isn't settled where the one before the helper imports the file.
    for (const order of orders) {
      test(`${name} of api.${file}, ${order} the helper`, async () => {
        const imports = [`import { ready } from "./helper.cjs";`, `import { get } from "./app.ts";`];
        if (order === "before") imports.reverse();
        const { plain, compiled } = await both(
          {
            [`api.${file}`]: body,
            "app.ts": text.replace("FILE", file),
            "deeper.ts": `import { rate } from "./api.${file}";\nexport const get = () => rate();\n`,
            "helper.cjs": `const { mock } = require("bun:test");\nmock.module("./api.${file}", () => ({ rate: () => "mock" }));\nconsole.log("HEARD mocked");\nexports.ready = true;\n`,
            "a.test.ts": `import { test } from "bun:test";\n${imports.join("\n")}\ntest("a", () => console.log("HEARD", ready, get()));\n`,
          },
          ["./a.test.ts"],
        );
        const expected = ["HEARD mocked", "HEARD true mock"];
        // `bun test` runs a CommonJS file that is imported once it is fetched, here sometimes before the helper has mocked it.
        // The compiled program's order is fixed.
        if (file !== "cjs" || name === "a require()") expect(heardIn(plain.stdout)).toEqual(expected);
        expect(heardIn(compiled.stdout)).toEqual(expected);
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}

test("a CommonJS file that the test file imports before the helper", async () => {
  const { plain, compiled } = await both(
    {
      "api.cjs": `console.log("HEARD api runs");\nexports.rate = () => "real";\n`,
      "app.ts": `import { rate } from "./api.cjs";\nexport const get = () => rate();\n`,
      "helper.cjs": `const { mock } = require("bun:test");\nmock.module("./api.cjs", () => ({ rate: () => "mock" }));\nconsole.log("HEARD mocked");\nexports.ready = true;\n`,
      "a.test.ts": `import { test } from "bun:test";\nimport { rate } from "./api.cjs";\nimport { ready } from "./helper.cjs";\nimport { get } from "./app.ts";\ntest("a", () => console.log("HEARD", ready, rate(), get()));\n`,
    },
    ["./a.test.ts"],
  );
  const expected = ["HEARD api runs", "HEARD mocked", "HEARD true mock mock"];
  expect(heardIn(plain.stdout)).toEqual(expected);
  expect(heardIn(compiled.stdout)).toEqual(expected);
  expect(compiled.exitCode).toBe(0);
});
