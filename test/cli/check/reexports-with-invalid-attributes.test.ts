// `export .. from` with an attribute that isn't a string literal. The check of the declaration doesn't resolve its module, so whether
// that's missing is only reported if a file that's checked no later imports one of the names.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  },
});

const missing = (name: string) => `error TS2307: Cannot find module '${name}' or its corresponding type declarations.`;
const number = "error TS2322: Type '{ type: 1; }' is not assignable to type 'ImportAttributes'.";
const literal = "error TS2858: Import attribute values must be string literal expressions.";

const check = async (files: Record<string, string>, threads: number, errors: string[]) => {
  using dir = tempDir("check-reexports-with-invalid-attributes", { ...files, "tsconfig.json": tsconfig });
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`],
    String(dir),
    { ...bunEnv, NO_COLOR: "1" },
  );
  expect((stdout + stderr).match(/^\S+\(\d+,\d+\): error .*$/gm)).toEqual(errors);
  expect(exitCode).toBe(1);
};

// The errors are those of TypeScript 7.0.2.
const statements: [string, string, string[]][] = [
  ["a name", `export { x } from "./missing" with { type: 1 };`, [`cx.ts(1,31): ${number}`, `cx.ts(1,44): ${literal}`]],
  [
    "a namespace",
    `export * as x from "./missing" with { type: 1 };`,
    [`cx.ts(1,32): ${number}`, `cx.ts(1,45): ${literal}`],
  ],
  ["a name, with parentheses", `export { x } from "./missing" with { type: ("a") };`, [`cx.ts(1,44): ${literal}`]],
];

for (const threads of [1, 8]) {
  test.concurrent.each(statements)(`%s, another name is imported, ${threads} threads`, async (_, statement, errors) => {
    await check(
      {
        "cx.ts": `${statement}\nexport const y = 1;\nimport { b } from "./z";\nb;\n`,
        "z.ts": `import { y } from "./cx";\ny;\nexport const b = 1;\n`,
      },
      threads,
      errors,
    );
  });

  test.concurrent.each(statements)(`%s, imported, ${threads} threads`, async (_, statement, errors) => {
    const position = `cx.ts(1,${statement.indexOf('"') + 1}): `;
    await check(
      {
        "cx.ts": `${statement}\nexport const y = 1;\nimport { b } from "./z";\nb;\n`,
        "z.ts": `import { x } from "./cx";\nx;\nexport const b = 1;\n`,
      },
      threads,
      [position + missing("./missing"), ...errors],
    );
  });

  test.concurrent(`in an ambient module, ${threads} threads`, async () => {
    await check(
      {
        "a.ts": `import { x } from "m";\nx;\nexport {};\n`,
        "k.d.ts": `declare module "m" { export { x } from "other" with { type: 1 }; const y: number; }\n`,
      },
      threads,
      [`k.d.ts(1,40): ${missing("other")}`, `k.d.ts(1,48): ${number}`, `k.d.ts(1,61): ${literal}`],
    );
  });
}
