import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A load calls the factories of the mocks that it comes to, whatever other mocks are pending, and a factory that requests its own module gets the original.
const modules = {
  "package.json": `{ "name": "mocks", "private": true }\n`,
  "price.ts": `export const value = "price";\n`,
  "name.ts": `export const value = "name";\n`,
  "counted.ts": `export const value = "counted";\n`,
  "shop.ts": `import { value as price } from "./price.ts";\nimport { value as counted } from "./counted.ts";\nexport const all = () => [price, counted].join();\n`,
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

async function runBoth(body: string) {
  using dir = tempDir("aot-mocks-of-load", {
    ...modules,
    "a.test.ts": `import { test, vi } from "bun:test";\nconst say = (what: string, value: unknown) => console.log("SAID", what, value);\ntest("a", async () => {\n${body}});\n`,
  });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test"], String(dir), bunEnv),
    run([bunExe(), "test", "--aot"], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const pending = `  vi.doMock("./price.ts", () => ({ value: "mocked price" }));\n  vi.doMock("./name.ts", () => ({ value: "mocked name" }));\n  vi.doMock("./counted.ts", () => ({ value: "mocked counted" }));\n`;
const programs = {
  "a file that imports two of them is imported":
    pending + `  say("shop", (await import("./shop.ts")).all());\n  say("name", require("./name.ts").value);\n`,
  "a file that imports two of them is required":
    pending + `  say("shop", require("./shop.ts").all());\n  say("name", require("./name.ts").value);\n`,
  "they are required one by one, then a file that imports them is required":
    pending +
    `  say("counted", require("./counted.ts").value);\n  say("price", require("./price.ts").value);\n  say("shop", require("./shop.ts").all());\n`,
  "a factory requires another one": `  vi.doMock("./price.ts", () => ({ value: "price of " + require("./counted.ts").value }));\n  vi.doMock("./counted.ts", () => ({ value: "mocked counted" }));\n  say("shop", require("./shop.ts").all());\n`,
  "a factory imports its own original": `  vi.doMock("./price.ts", async () => ({ value: "new " + (await vi.importActual<any>("./price.ts")).value }));\n  vi.doMock("./counted.ts", () => ({ value: "mocked counted" }));\n  say("price", (await import("./price.ts")).value);\n  say("shop", (await import("./shop.ts")).all());\n`,
};

for (const [what, body] of Object.entries(programs)) {
  test(`mocks that wait for a request: ${what}`, async () => {
    const { plain, compiled } = await runBoth(body);
    expect(saidIn(plain.stdout).length).toBeGreaterThan(0);
    expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}

const ownMock = {
  "package.json": `{ "name": "mocks" }\n`,
  "shop.js": `import { price } from "./price.js";\nimport { tax } from "./tax.js";\nexport default "real";\nexport const below = () => [price, tax];\n`,
  "price.js": `const m = 0;\nexport const price = "price";\nexport const up = () => m;\n`,
  "tax.js": `import shop from "./shop.js";\nexport const tax = "tax";\nexport const up = () => shop;\n`,
  "page.js": `import shop from "./shop.js";\nawait Bun.sleep(1);\nexport const read = () => shop;\n`,
  "menu.js": `import { read as more } from "./page.js";\nexport const read = () => more();\n`,
  "list.js": `import shop from "./shop.js";\nexport const read = () => shop;\n`,
  "a.test.js": `import { mock, test, vi } from "bun:test";
const ran = what => console.log("SAID", what);
test("a", async () => {
  ran((await import("./page.js")).read());
  mock.module("./tax.js", async () => { await null; return { tax: "mocked tax", up: () => 0 }; });
  vi.doMock("./tax.js", async original => ({ ...(await original()), tax: "new tax" }));
  const laid = mock.module("./shop.js", async () => {
    await null;
    vi.doMock("./tax.js", async original => ({ ...(await original()), tax: "new tax" }));
    delete require.cache[require.resolve("./page.js")];
    mock.module("./shop.js", () => ({ default: "second" }));
    ran((await import("./menu.js")).read());
    return { default: "mocked" };
  });
  vi.doMock("./price.js", () => ({ price: "P", up: () => 0 }));
  await laid;
  await Bun.sleep(3);
  ran((await import("./page.js")).read());
  ran((await import("./list.js")).read());
}, 5000);
`,
};

test("a factory whose import reaches its own mocked module, and the mock that replaces it", async () => {
  using dir = tempDir("aot-own-mock", ownMock);
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", "./a.test.js"], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", "./a.test.js"], String(dir), bunEnv),
  ]);
  expect(saidIn(plain.stdout).length).toBe(4);
  expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
  expect(compiled.exitCode).toBe(plain.exitCode);
  expect(compiled.stderr).toContain("may have run more often");
});
