import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const env = { ...bunEnv, AGENT: "0", CLAUDECODE: undefined, GITHUB_ACTIONS: undefined, NO_COLOR: "1" };

/** `reads` names the files to read after the command has run. */
async function lint(files: Record<string, string>, args: string[], reads: string[] = []) {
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
  const texts = await Promise.all(reads.map(name => Bun.file(join(String(dir), name)).text()));
  return { errors, stderr, exitCode, files: Object.fromEntries(reads.map((name, index) => [name, texts[index]])) };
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

// With an oxlint config: same as oxlint 1.96.0 with tsgolint 7.1.2000, which asks the type checker whether each
// property is readonly. With an ESLint config: same as typescript-eslint 8.76.0, for which a `readonly` in any
// constituent of an intersection counts, so that it reports every assertion here.
test.concurrent(
  "an assertion that makes a readonly property writable is necessary, except to typescript-eslint",
  async () => {
    const writable = "(A | B) & { v: { t: string } }";
    const lines = [
      `interface A { readonly kind: "a"; readonly v: { readonly t: string } }`,
      `interface B { readonly kind: "b"; readonly v: { readonly t: string } }`,
      `type Mutable<T> = { -readonly [K in keyof T]: T[K] };`,
      `declare const u: A | B, ay: A & { y: 2 };`,
      `export const c1 = u as ${writable};`,
      `c1.v = { t: "" };`,
      `export const c2 = <${writable}>u;`,
      `export const c3 = u as unknown as ${writable};`,
      `export const c4 = u as (A | B) & { readonly v: { readonly t: string } };`,
      // tsgolint 7.0.2003 reports these two. For the type checker of TypeScript 7.0, `v` is readonly here.
      `export const c5 = u as (A | B) & Mutable<A | B>;`,
      `export const c6 = ay as A & { y: 2 } & Mutable<A>;`,
    ];
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...options, strict: true, module: "esnext", noEmit: true },
      }),
      "a.ts": lines.join("\n") + "\n",
    };
    const name = "no-unnecessary-type-assertion";
    const withOxlintrc = { ...files, ".oxlintrc.json": oxlintrc(name) };
    const withESLintConfig = {
      ...files,
      "eslint.config.js": `export default [{
      files: ["**/*.ts"],
      plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
      languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
      rules: { "@typescript-eslint/${name}": "error" },
    }];`,
    };
    const withoutConfig = [...rule(name), "--tsconfig", "tsconfig.json"];
    const [oxlint, oxlintFixed, none, noneFixed, eslint] = await Promise.all([
      lint(withOxlintrc, ["--type-aware", "a.ts"]),
      lint(withOxlintrc, ["--type-aware", "--fix", "a.ts"], ["a.ts"]),
      lint(files, [...withoutConfig, "a.ts"]),
      lint(files, [...withoutConfig, "--fix", "a.ts"], ["a.ts"]),
      lint(withESLintConfig, ["a.ts"]),
    ]);
    const unnecessary = "This assertion is unnecessary since it does not change the type of the expression.";
    // Only `c4` changes nothing. Whether `--fix` removes it is another matter.
    const c4 = lines.findIndex(it => it.includes("c4"));
    const others = (text: string) => text.split("\n").toSpliced(c4, 1);
    expect({
      oxlint: oxlint.errors,
      oxlintFixed: others(oxlintFixed.files["a.ts"]),
      none: none.errors,
      noneFixed: others(noneFixed.files["a.ts"]),
    }).toEqual({
      oxlint: [`9:19 ${unnecessary}`],
      oxlintFixed: others(files["a.ts"]),
      none: [`9:19 ${unnecessary}`],
      noneFixed: others(files["a.ts"]),
    });
    expect(eslint.errors).toEqual(["5:19", "7:19", "8:19", "9:19", "10:19", "11:19"].map(at => `${at} ${unnecessary}`));
    expect([oxlint.exitCode, none.exitCode, eslint.exitCode]).toEqual([1, 1, 1]);
  },
);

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
