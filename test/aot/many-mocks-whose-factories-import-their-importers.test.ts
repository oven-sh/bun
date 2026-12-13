import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// Every import() of a pending factory asks which of the other pending factories it waits for.
const all = Array.from({ length: 60 }, (_, index) => index);
const files: Record<string, string> = { "package.json": `{ "name": "mocks", "private": true }\n` };
for (const index of all) {
  files[`price${index}.ts`] = `export const price = ${index};\n`;
  files[`page${index}.ts`] = `import { price } from "./price${index}.ts";\nexport const total = price + 1;\n`;
  files[`make${index}.ts`] =
    `export const make = async () => ({ price: (await import("./page${index}.ts")).total });\n`;
}

function testFile(factory: (index: number) => string) {
  return `import { test, vi } from "bun:test";
let calls = 0;
test("a", async () => {
${all.map(index => `  vi.doMock("./price${index}.ts", async () => (++calls, ${factory(index)}));\n`).join("")}  const pages = await Promise.all([${all.map(index => `import("./price${index}.ts")`).join(", ")}]);
  console.log("SAID", pages.map(page => page.price).join(), "calls", calls);
});
`;
}

const programs = {
  "each in the test file": testFile(index => `{ price: (await import("./page${index}.ts")).total }`),
  "each behind a file of its own": testFile(index => `(await import("./make${index}.ts")).make()`),
};

for (const [what, text] of Object.entries(programs)) {
  test(`mocks whose factories import their importers: ${what}`, async () => {
    using dir = tempDir("aot-mocks-of-importers", { ...files, "a.test.ts": text });
    const { stdout, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), bunEnv);
    expect(stdout).toContain(`SAID ${all.map(index => index + 1).join()} calls ${all.length}\n`);
    expect(exitCode).toBe(0);
  });
}

// Three pending factories that import each other's modules: what each one waits for decides who gets an original.
const three: Record<string, string> = {
  "package.json": `{ "name": "mocks", "private": true }\n`,
  "all.ts": `import { v as v0 } from "./m0.ts";\nimport { v as v1 } from "./m1.ts";\nimport { v as v2 } from "./m2.ts";\nexport const all = () => [v0, v1, v2].join();\n`,
  "m0.ts": `import { v as b } from "./m1.ts";\nexport const under = () => b;\nexport const v = "real0";\n`,
  "m1.ts": `import { v as b } from "./m2.ts";\nexport const under = () => b;\nexport const v = "real1";\n`,
  "m2.ts": `export const v = "real2";\n`,
};
for (const index of [0, 1, 2])
  three[`i${index}.ts`] = `import { v } from "./m${index}.ts";\nexport const w = "i(" + v + ")";\n`;

function testOfThree(imported: (index: number) => string, asked: string) {
  return `import { test, vi } from "bun:test";
let open: () => void = () => {};
const gate = new Promise<void>(resolve => { open = resolve; });
test("a", async () => {
${[0, 1, 2].map(index => `  vi.doMock("./m${index}.ts", async () => { await gate; return { v: "f${index} " + ${imported((index + 1) % 3)} }; });\n`).join("")}  const asked = Promise.all([${asked}]);
  await Bun.sleep(20);
  open();
  console.log("SAID", JSON.stringify((await asked).map(module => module.v ?? (module.all ? module.all() : module.w))));
});
`;
}

const chains = {
  "by the other's importer, each imported once": {
    text: testOfThree(
      index => `(await import("./i${index}.ts")).w`,
      `import("./m0.ts"), import("./m1.ts"), import("./m2.ts")`,
    ),
    said: ["f0 i(real1)", "f1 i(real2)", "f2 i(real0)"],
  },
  "by the other's module, with a file that imports all of them": {
    text: testOfThree(
      index => `(await import("./m${index}.ts")).v`,
      `import("./i1.ts"), import("./all.ts"), import("./m0.ts")`,
    ),
    said: ["i(f1 f2 real0)", "f0 f1 f2 real0,f1 f2 real0,f2 real0", "f0 f1 f2 real0"],
  },
};

for (const [what, { text, said }] of Object.entries(chains)) {
  test(`mocks whose factories import each other's modules: ${what}`, async () => {
    using dir = tempDir("aot-mocks-of-each-other", { ...three, "a.test.ts": text });
    const { stdout, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), bunEnv);
    expect(stdout).toContain(`SAID ${JSON.stringify(said)}\n`);
    expect(exitCode).toBe(0);
  });
}
