import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

const env = { ...bunEnv, AGENT: "0", CLAUDECODE: undefined, GITHUB_ACTIONS: undefined, NO_COLOR: "1" };

async function lint(files: Record<string, string>, args: string[]) {
  using dir = tempDir("bun-lint-type-services", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "lint", "-f", "unix", ...args],
    env,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const errors = [...stdout.matchAll(/^.*?:(\d+:\d+): (.*) \[Error\/.*\]$/gm)].map(it => `${it[1]} ${it[2]}`);
  return { errors, stderr, exitCode };
}

const rule = (...names: string[]) => names.flatMap(name => ["--rule", `@typescript-eslint/${name}: error`]);
const oxlintrc = (...names: string[]) =>
  JSON.stringify({
    plugins: ["typescript"],
    rules: Object.fromEntries(names.map(it => [`typescript/${it}`, "error"])),
  });
const options = { types: [], lib: ["es2022"] };

describe("a file that its project has both among its own files and among those of a project it references", () => {
  const needsTheFlag =
    "1:1 This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.";
  const text =
    "export function f(x: string | null) {\n  if (x == null) return 0;\n  return x.length;\n}\n" +
    "export const shown = (value: { a: string | null }) => `${value}`;\n";
  const names = ["no-unnecessary-condition", "restrict-template-expressions"];
  const projects = (strict: { referencing: boolean; referenced: boolean }) => ({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...options, strict: strict.referencing, noEmit: true },
      references: [{ path: "./tsconfig.lib.json" }],
    }),
    "tsconfig.lib.json": JSON.stringify({
      compilerOptions: { ...options, strict: strict.referenced, composite: true, outDir: "out" },
      include: ["lib"],
    }),
    "lib/a.ts": text,
  });
  // The file gets its types from the referenced project, unless the config lists the project to take.
  const inReferenced = (strict: boolean) => projects({ referencing: !strict, referenced: strict });
  const inReferencing = (strict: boolean) => projects({ referencing: strict, referenced: !strict });

  test.concurrent.each([
    [false, [needsTheFlag, '5:58 Invalid type "{ a: string; }" of template literal expression.']],
    [true, ['5:58 Invalid type "{ a: string | null; }" of template literal expression.']],
  ])("--tsconfig: a rule is told strict: %p, with which the types were computed", async (strict, expected) => {
    const flags = [...rule(...names), "--tsconfig", "tsconfig.json", "lib/a.ts"];
    const { errors, exitCode } = await lint(inReferenced(strict), flags);
    expect(errors).toEqual(expected);
    expect(exitCode).toBe(1);
  });

  test.concurrent.each([
    [false, [needsTheFlag, "5:58 Invalid type used in template literal expression."]],
    [true, ["5:58 Invalid type used in template literal expression."]],
  ])("an oxlint config: a rule is told strict: %p, with which the types were computed", async (strict, expected) => {
    const files = { ...inReferenced(strict), ".oxlintrc.json": oxlintrc(...names) };
    const { errors, exitCode } = await lint(files, ["--type-aware", "lib/a.ts"]);
    expect(errors).toEqual(expected);
    expect(exitCode).toBe(1);
  });

  test.concurrent.each([
    [false, [needsTheFlag.replace("1:1", "0:1"), '5:58 Invalid type "{ a: string; }" of template literal expression.']],
    [true, ['5:58 Invalid type "{ a: string | null; }" of template literal expression.']],
  ])(
    "parserOptions.project: a rule is told strict: %p, with which the types were computed",
    async (strict, expected) => {
      const files = {
        ...inReferencing(strict),
        "eslint.config.js": `export default [{
        files: ["**/*.ts"],
        plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { project: ["tsconfig.json"] } },
        rules: { ${names.map(name => `"@typescript-eslint/${name}": "error"`).join(", ")} },
      }];`,
      };
      const { errors, exitCode } = await lint(files, ["lib/a.ts"]);
      expect(errors).toEqual(expected);
      expect(exitCode).toBe(1);
    },
  );
});

test.concurrent("the inner part of a dotted namespace is a namespace whatever its name begins with", async () => {
  const handle = "{ interface Handle { id: number } }";
  const { errors, exitCode } = await lint(
    {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...options, strict: true, module: "esnext", moduleResolution: "bundler", noEmit: true },
      }),
      "eslint.config.js": `export default [{
        files: ["**/*.ts"],
        plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
        rules: { "@typescript-eslint/restrict-template-expressions": ["error", { allow: [{ from: "package", package: "pkg", name: "Handle" }] }] },
      }];`,
      "pkg.d.ts":
        `declare module "pkg" {\n  namespace api.units ${handle}\n  namespace api.modules ${handle}\n` +
        `  namespace api.moduleGraph.inner ${handle}\n  namespace modules ${handle}\n` +
        "  export function unit(): api.units.Handle;\n  export function dotted(): api.modules.Handle;\n" +
        "  export function deeper(): api.moduleGraph.inner.Handle;\n  export function plain(): modules.Handle;\n}\n",
      "a.ts":
        'import { deeper, dotted, plain, unit } from "pkg";\n' +
        "export const all = [`${unit()}`, `${dotted()}`, `${deeper()}`, `${plain()}`];\n",
    },
    ["a.ts"],
  );
  expect(errors).toEqual([]);
  expect(exitCode).toBe(0);
});

describe("`export *` from a package that the file also requires, and that has other types for `require`", () => {
  const names = Array.from({ length: 12 }, (_, i) => `dual-${i + 1}`);
  const files = {
    ...Object.fromEntries(
      names.flatMap((name, i) => [
        [
          `node_modules/${name}/package.json`,
          JSON.stringify({
            name,
            version: "1.0.0",
            exports: { ".": { import: { types: "./esm.d.mts" }, require: { types: "./cjs.d.cts" } } },
          }),
        ],
        [`node_modules/${name}/esm.d.mts`, `export interface OnlyAType${i} { a: 1 }\n`],
        [`node_modules/${name}/cjs.d.cts`, "export declare const value: number;\n"],
      ]),
    ),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...options, strict: true, module: "nodenext", noEmit: true },
      include: ["*.mts"],
    }),
    "a.mts":
      names.map(name => `export * from "${name}";\n`).join("") +
      names.map((name, i) => `import required${i} = require("${name}");\n`).join("") +
      `export const values = [${names.map((_, i) => `required${i}.value`).join(", ")}];\n`,
  };
  const places = (errors: string[]) => errors.map(it => it.split(" ")[0]);

  test.concurrent("is judged by what `export *` resolves to", async () => {
    const configured = { ...files, ".oxlintrc.json": oxlintrc("consistent-type-exports") };
    const { errors, exitCode } = await lint(configured, ["--type-aware", "a.mts"]);
    expect(places(errors)).toEqual(names.map((_, i) => `${i + 1}:1`));
    expect(exitCode).toBe(1);
  });

  test.concurrent("is judged alike for every name of a package", async () => {
    const { errors } = await lint(files, [...rule("consistent-type-exports"), "a.mts"]);
    expect([0, names.length]).toContain(errors.length);
  });
});

// https://github.com/oven-sh/bun/issues/50523
describe("a rule asks about an import with a type error that no check of the run reports", () => {
  // `read` returns what `apply` infers from a callback, and every statement of demo.ts has a rule ask for it. Only
  // demo.ts is linted, so nobody reports the errors of lib.ts, and the first answer is stored for the other
  // statements. A statement then takes the queries that it takes when lib.ts has no error.
  const keys = Array.from({ length: 20 }, (_, i) => `k${i}: { a: 1 }`).join(", ");
  const apply = `const data = { ${keys} };\ndeclare function apply<T>(fn: (c: typeof data) => T): T;\n`;
  const read = (body: string) => `${apply}export function read() {\n  return apply(c => ${body});\n}\n`;
  const idOf = (argument: string) => `type R = import("./m").Id<${argument}>;\n`;
  const noError = read("c.k0.a");
  const es2022 = { lib: ["es2022"] };
  const withoutIterables = { target: "es2015", lib: ["es5"] };
  const called = { ruleName: "no-deprecated", declared: "", statement: "read();\n", flags: [] as string[] };
  const passed = {
    ruleName: "no-misused-promises",
    declared: "declare function take(f: () => void): void;\n",
    statement: "take(read);\n",
    flags: ["--type-check"],
  };

  async function queriesForEachStatement(
    lib: string,
    { ruleName, declared, statement, flags }: typeof called,
    compilerOptions: object,
  ) {
    const [few, many] = await Promise.all(
      [20, 60].map(async statements => {
        using dir = tempDir("bun-lint-late-error", {
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, types: [], ...compilerOptions } }),
          "m.ts": "export type Id<T> = T;\n",
          "lib.ts": lib,
          "demo.ts": 'import { read } from "./lib";\n' + declared + statement.repeat(statements),
        });
        await using proc = Bun.spawn({
          cmd: [bunExe(), "lint", "--timing", "--threads=1", ...rule(ruleName), ...flags, "demo.ts"],
          env,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        const summary = /^.*No problems in 1 file/m.exec(stderr)?.[0];
        return { stdout, summary, queries: Number(/ (\d+) type checker queries/.exec(stderr)?.[1]), exitCode };
      }),
    );
    expect(few).toEqual({ stdout: "", summary: "✓ No problems in 1 file", queries: expect.any(Number), exitCode: 0 });
    expect(many).toEqual({ ...few, queries: expect.any(Number) });
    return (many.queries - few.queries) / 40;
  }

  test.concurrent.each([
    ["a property that doesn't exist", read("c.k0.missing"), noError, called, es2022],
    [
      "a property that doesn't exist, under `@ts-expect-error`",
      read("\n    // @ts-expect-error\n    c.k0.missing"),
      noError,
      called,
      es2022,
    ],
    ["a spread of what isn't iterable", read("[...c.k0]"), noError, called, es2022],
    [
      "a name that doesn't exist in the type arguments of `import()`",
      idOf("{ x: Missing }") + read("(c as unknown as R).x"),
      "type R = { x: number };\n" + read("(c as unknown as R).x"),
      called,
      es2022,
    ],
    [
      "a generator without the global type `Generator`",
      read("(function* () { yield c.k0; })()"),
      read("c.k0"),
      called,
      withoutIterables,
    ],
    ["a property that doesn't exist, with `--type-check`", read("c.k0.missing"), noError, passed, es2022],
  ])("%s", async (_, withError, withoutError, asked, compilerOptions) => {
    const [wrong, right] = await Promise.all(
      [withError, withoutError].map(lib => queriesForEachStatement(lib, asked, compilerOptions)),
    );
    expect(right).toBeGreaterThan(0);
    expect(wrong).toBe(right);
  });

  // With `--type-check` and lib.ts among the linted files, the check of lib.ts reports the error, whichever file
  // comes first and whichever task gets there first.
  test.concurrent.each(
    [
      ["lib.ts", "demo.ts"],
      ["demo.ts", "lib.ts"],
      ["demo.ts", "reads.ts", "lib.ts"],
    ].flatMap(linted => [1, 2, 8].map(threads => [linted, threads] as const)),
  )("the check of the import reports the error once: %j at %d threads", async (linted, threads) => {
    const { errors, exitCode } = await lint(
      {
        "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, types: [], ...es2022 } }),
        "lib.ts": read("c.k0.missing"),
        "demo.ts": 'import { read } from "./lib";\n' + passed.declared + passed.statement.repeat(20),
        "reads.ts": 'import { read } from "./lib";\nexport const value = read();\n',
      },
      [...rule(passed.ruleName), "--type-check", `--threads=${threads}`, ...linted],
    );
    expect(errors).toEqual(["4:26 Property 'missing' does not exist on type '{ a: number; }'."]);
    expect(exitCode).toBe(1);
  });
});
