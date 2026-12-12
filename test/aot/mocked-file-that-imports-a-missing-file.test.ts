import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test mocks a file with a factory that asks for the original, and the original imports a file that does not exist.

const heardIn = (text: string) =>
  text
    .split("\n")
    .filter(line => line.startsWith("HEARD"))
    .sort();
const ask = `const ask = async (name, load) => {
  try {
    console.log("HEARD", name, (await load()).read());
  } catch (error) {
    console.log("HEARD", name, error.name);
  }
};
`;
const factories = {
  "vi.importActual()": `async () => ({ ...(await vi.importActual("./broken.ts")), read: () => "mock" })`,
  "importOriginal()": `async importOriginal => ({ ...(await importOriginal()), read: () => "mock" })`,
  "jest.requireActual()": `() => ({ ...jest.requireActual("./broken.ts"), read: () => "mock" })`,
};

for (const [name, factory] of Object.entries(factories)) {
  for (const isolate of [false, true]) {
    test(`${name}${isolate ? " with --isolate, in the second of two files" : ""}`, async () => {
      const importer = (letter: string) =>
        `import { read as below } from "./broken.ts";\nexport const read = () => "${letter} " + below();\n`;
      using dir = tempDir("aot-mocked-broken", {
        "package.json": "{}\n",
        "broken.ts": `export * from "./missing.ts";\nexport function read() { return "original"; }\n`,
        "one.ts": importer("one"),
        "two.ts": importer("two"),
        "a.test.ts": `import { test } from "bun:test";
${ask}await ask("a one", () => import("./one.ts"));
await ask("a two", () => import("./two.ts"));
test("a", () => {});
`,
        "b.test.ts": `import { jest, test, vi } from "bun:test";
${ask}vi.mock("./broken.ts", ${factory});
await Promise.all([ask("b one", () => import("./one.ts")), ask("b two", () => import("./two.ts"))]);
test("b", () => {});
`,
      });
      const args = isolate ? ["--isolate", "./a.test.ts", "./b.test.ts"] : ["./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      const heard = [...(isolate ? ["a one", "a two"] : []), "b one", "b two"];
      expect(heardIn(plain.stdout)).toEqual(heard.map(each => `HEARD ${each} ResolveMessage`));
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}

for (const factory of [
  "async importOriginal => ({ ...(await importOriginal()) })",
  "async () => ({ ...(await vi.importActual(PATH)) })",
]) {
  test(`require() of what imports a mocked file that imports a mocked file: ${factory}`, async () => {
    const mock = (path: string) => `vi.mock("${path}", ${factory.replace("PATH", JSON.stringify(path))});\n`;
    using dir = tempDir("aot-required-mock", {
      "package.json": "{}\n",
      "low.ts": `import "./missing.ts";\nexport const low = "low";\n`,
      "middle.ts": `import { low } from "./low.ts";\nexport const middle = low;\n`,
      "top.ts": `import { middle } from "./middle.ts";\nexport const top = middle;\n`,
      "a.test.ts": `import { test, vi } from "bun:test";
${mock("./middle.ts")}${mock("./low.ts")}test("requires", () => {
  try {
    require("./top.ts");
  } catch (error) {
    console.log("HEARD", error.name);
  }
});
`,
    });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), "test", "./a.test.ts"], String(dir), bunEnv),
      run([bunExe(), "test", "--aot", "./a.test.ts"], String(dir), bunEnv),
    ]);
    expect(heardIn(plain.stdout)).toEqual(["HEARD TypeError"]);
    expect(plain.exitCode).toBe(0);
    expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
    expect(compiled.exitCode).toBe(0);
  });
}
