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

describe.each([
  ["a property that does not exist", "declare const o: {};\nexport const root = o.dir;\n", "any"],
  ["a spread of what is not iterable", "declare const o: {};\nexport const root = [...o][0];\n", "any"],
  [
    "a missing name in the type arguments of an import type",
    'export interface Box<T> { v: T }\ndeclare const box: import("./b").Box<{ a: Missing }>;\nexport const root = box.v.a;\n',
    "Missing",
  ],
])("a callback that reads an import whose initializer has %s", (_, imported, type) => {
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...options, strict: true, module: "preserve", noEmit: true },
    }),
    "b.ts": imported,
    "a.ts":
      'import { root } from "./b";\ndeclare const names: string[];\ndeclare function use(texts: Map<string, string>): void;\n' +
      "use(new Map(names.map(it => [it, root])));\n",
  };

  test.concurrent.each([[["a.ts"]], [["b.ts", "a.ts"]], [["--type-check", "a.ts"]]])(
    "returns a tuple: %j",
    async names => {
      const flags = [...rule("no-unsafe-argument", "no-unsafe-return"), "--threads=1", "--tsconfig", "tsconfig.json"];
      const { errors, exitCode } = await lint(files, [...flags, ...names]);
      expect(errors).toEqual([
        `4:5 Unsafe argument of type \`Map<string, ${type}>\` assigned to a parameter of type \`Map<string, string>\`.`,
      ]);
      expect(exitCode).toBe(1);
    },
  );
});

test.concurrent(
  "a type that is inferred from a file with an error later in an import cycle is printed in full",
  async () => {
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...options, strict: true, module: "preserve", noEmit: true },
      }),
      "a.ts":
        'import { root } from "./b";\ndeclare const names: string[];\n' +
        "export const f = { m() { return new Map(names.map(it => [it, root])); } };\n",
      "b.ts": 'import "./c";\ndeclare const o: {};\nexport const root = o.dir;\n',
      "c.ts": 'import { f } from "./a";\nexport const shown = `${f}`;\n',
    };
    const args = [...rule("restrict-template-expressions"), "--threads=1", "--tsconfig", "tsconfig.json"];
    const { errors, exitCode } = await lint(files, [...args, "a.ts", "b.ts", "c.ts"]);
    expect(errors).toEqual(['2:25 Invalid type "{ m(): Map<string, any>; }" of template literal expression.']);
    expect(exitCode).toBe(1);
  },
);

// It prints `Map<unknown, unknown>`.
test.todo("a type that is inferred from a file with an error later in an import cycle, with --type-check");

// While `((p) => p)(t)` is resolved, the check of the loop comes to the call again and checks nothing of it. `t` and the
// first `p` are `boolean`. typescript-eslint 8 reports only the `p` that the second function returns for the loop's `d`.
test.concurrent.each([[[]], [["--type-check"]]])(
  "a function that is called where it is written in a loop has its types, with %p",
  async more => {
    const files = {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...options, strict: true, noEmit: true } }),
      "a.ts": `declare function gen<T>(x: T): T;
declare function over(x: string): number;
declare function over(x: number): string;
declare function over(x: unknown): boolean;
export function f() { let d = null; for (const x of [1, 2]) { const t = over(d); d = ((p) => p)(t); d = gen(((p) => p)(d)); } return d; }
`,
    };
    const flags = [...more, ...rule("no-unsafe-assignment", "no-unsafe-return"), "--tsconfig", "tsconfig.json", "a.ts"];
    const { errors, exitCode } = await lint(files, flags);
    expect(errors).toEqual(["5:127 Unsafe return of a value of type `any`."]);
    expect(exitCode).toBe(1);
  },
);
