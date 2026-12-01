import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A file that runs from source and has required a compiled file stays loaded when the compiled file has been released, and a later require() of it by another file has failed.
const head = `import { mock, test, vi } from "bun:test";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const at = name => import.meta.dir + "/" + name;
const neverCalled = () => [import("./total.mjs"), import("./price.mjs")];
const lay = name => writeFileSync(at(name), 'console.log("SAID ran ' + name + '");\\nconst { total } = require("./total.mjs");\\nexports.say = () => total();\\n');
const ask = name => { try { console.log("SAID", name, require(at(name)).say()); } catch (error) { console.log("SAID", name, error.message); } };
const loaded = name => console.log("SAID loaded", name, at(name) in require.cache);
`;
const files = {
  "package.json": `{ "type": "module" }\n`,
  "price.mjs": `export const price = () => 1;\n`,
  "total.mjs": `import { price } from "./price.mjs";\nif (globalThis.fails) throw new Error("no total");\nexport const total = () => "total " + price();\n`,
};
const first = `  lay("one.cjs");\n  lay("two.cjs");\n  ask("one.cjs");\n  delete require.cache[at("total.mjs")];\n`;
const second = (mocks: string) =>
  `  globalThis.fails = true;\n  ask("two.cjs");\n  globalThis.fails = false;\n  ${mocks}\n  loaded("one.cjs");\n  ask("one.cjs");\n  ask("two.cjs");\n`;
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

async function runBoth(more: Record<string, string>) {
  using dir = tempDir("aot-requirer", { ...files, ...more });
  const args = Object.keys(more).map(file => "./" + file);
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const price = `"./price.mjs", () => ({ price: () => 2 })`;
const ends = {
  "mock.module() of what it imports": `mock.module(${price});`,
  "doMock() of what it imports": `vi.doMock(${price});`,
  "doMock() of it": `vi.doMock("./total.mjs", () => ({ total: () => "mocked" }));`,
  "a mock that ends": `vi.doMock(${price}); await import("./total.mjs").catch(() => {}); vi.doUnmock("./price.mjs");`,
};

for (const [what, mocks] of Object.entries(ends)) {
  test(`${what}, in the next test file`, async () => {
    const { plain, compiled } = await runBoth({
      "a.test.mjs": `${head}test("a", () => {\n${first}});\n`,
      "b.test.mjs": `${head}test("b", async () => {\n${second(mocks)}});\n`,
    });
    expect(saidIn(plain.stdout)).toContain("SAID loaded one.cjs true");
    expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}

for (const what of ["doMock() of it", "a mock that ends"] as const) {
  test(`${what}, in the same test file`, async () => {
    const { plain, compiled } = await runBoth({
      "a.test.mjs": `${head}test("a", async () => {\n${first}${second(ends[what])}});\n`,
    });
    expect(saidIn(plain.stdout)).toContain("SAID loaded one.cjs true");
    expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}
