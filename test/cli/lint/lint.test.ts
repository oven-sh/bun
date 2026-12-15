import { dlopen } from "bun:ffi";
import { afterAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isMusl,
  isWindows,
  normalizeBunSnapshot,
  reservePids,
  runCommandMaxRSS,
  tempDir,
  withoutAsanQuarantine,
} from "harness";
import {
  chmodSync,
  chownSync,
  closeSync,
  constants,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join, parse, posix, sep, win32 } from "node:path";
import { endChildren, spawn } from "../children";
import { command, env, lint, type Options } from "./lint-helpers";

afterAll(endChildren);

const config = (rules: Record<string, unknown>) => `export default [{ rules: ${JSON.stringify(rules)} }];\n`;
const basic = config({
  "no-debugger": "error",
  "no-unused-vars": "warn",
  eqeqeq: "error",
  yoda: ["error", "always"],
  "no-var": "warn",
});
const bad = "var a = 1\nif (a == 2) { debugger; }\n";

/** Like `lint`, but runs in an existing directory and doesn't normalize the output. */
async function run(cwd: string, args: string[]) {
  const stdio = { stdin: "ignore", stdout: "pipe", stderr: "pipe" } as const;
  await using proc = spawn({ cmd: [...command, ...args], env, cwd, ...stdio });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, lines: stdout.split("\n").filter(Boolean), stderr, exitCode };
}

// `bun lint --run-path-tests` is compiled into debug and canary builds only.
const hasRunner = isDebug || Bun.spawnSync({ cmd: [bunExe(), "--revision"], env: bunEnv }).stdout.includes("canary");

describe.concurrent("bun lint", () => {
  test("prints problems like ESLint's stylish formatter and exits with 1", async () => {
    const { stdout, stderr, exitCode } = await lint(
      { "eslint.config.js": basic, "a.js": bad, "b.js": "export {};\n" },
      [],
    );
    expect(stdout).toMatchInlineSnapshot(`
      "<dir>/a.js
        1:1   warning  Unexpected var, use let or const instead       no-var
        2:5   error    Expected literal to be on the left side of ==  yoda
        2:7   error    Expected '===' and instead saw '=='            eqeqeq
        2:15  error    Unexpected 'debugger' statement                no-debugger

      ✖ 4 problems (3 errors, 1 warning)
        1 error and 1 warning potentially fixable with the \`--fix\` option."
    `);
    expect(stderr).toMatchInlineSnapshot(`"Linted 3 files"`);
    expect(exitCode).toBe(1);
  });

  test("a pattern can be longer than a path", async () => {
    const names = Array.from({ length: 300 }, (_, index) => `some/dir/file${index}.js`);
    const { stdout, exitCode } = await lint(
      { ".eslintrc.json": `{ "root": true, "rules": { "no-debugger": "error" } }`, "a.js": "debugger;\n" },
      [`{a.js,${names.join()}}`],
    );
    expect(stdout).toContain("no-debugger");
    expect(exitCode).toBe(1);
  });

  test("prints nothing on stdout and exits with 0 if there are no problems", async () => {
    const { raw, stderr, exitCode } = await lint({ "eslint.config.js": basic, "a.js": "export const a = 1;\n" }, []);
    expect(raw).toBe("");
    expect(stderr).toMatchInlineSnapshot(`"✓ No problems in 2 files"`);
    expect(exitCode).toBe(0);
  });

  test("exits 0 with only warnings unless --max-warnings is exceeded", async () => {
    const files = { "eslint.config.js": basic, "a.js": "let unused = 1;\n" };
    const [plain, limited] = await Promise.all([lint(files, []), lint(files, ["--max-warnings", "0"])]);
    expect(plain.stdout).toMatchInlineSnapshot(`
      "<dir>/a.js
        1:5  warning  'unused' is assigned a value but never used  no-unused-vars

      ✖ 1 problem (0 errors, 1 warning)"
    `);
    expect(limited.stdout).toBe(plain.stdout);
    expect(limited.stderr).toContain("Found too many warnings (maximum: 0).");
    expect({ plain: plain.exitCode, limited: limited.exitCode }).toEqual({ plain: 0, limited: 1 });
  });

  test("--color colors the stylish output", async () => {
    const { raw, exitCode } = await lint({ "eslint.config.js": basic, "a.js": "debugger;\n" }, ["--color", "a.js"]);
    expect(raw.slice(raw.indexOf("a.js"))).toBe(
      "a.js\x1b[24m\n  \x1b[2m1:1\x1b[22m  \x1b[31merror\x1b[39m  Unexpected 'debugger' statement  \x1b[2mno-debugger\x1b[22m\n\n" +
        "\x1b[31m\x1b[1m✖ 1 problem (1 error, 0 warnings)\x1b[22m\x1b[39m\n\x1b[0m\n",
    );
    expect(exitCode).toBe(1);
  });

  test("without a config file, `bun test` globals are defined only in files that `bun test` would run", async () => {
    const names =
      "test it describe expect expectTypeOf beforeAll beforeEach afterEach afterAll jest vi xit xtest xdescribe";
    const code = `[${names.split(" ").join(", ")}];\n`;
    const testFiles = ["a.test.js", "src/b_test.mjs", "c.spec.jsx", "d_spec.cjs"];
    const others = ["test.js", "e.tests.js", "atest.js"];
    const files = Object.fromEntries([...testFiles, ...others].map(name => [name, code]));
    const { stdout } = await lint(files, ["-f", "unix"]);
    const undefinedIn = (name: string) =>
      stdout.split("\n").filter(line => line.startsWith(`<dir>/${name}:`) && line.endsWith("[Error/no-undef]")).length;
    expect([testFiles.map(undefinedIn), others.map(undefinedIn)]).toEqual([
      [0, 0, 0, 0],
      [14, 14, 14],
    ]);
  });

  describe("a file's globals come from its project's type declarations", () => {
    const options = (lib: string[], more: object) => JSON.stringify({ compilerOptions: { lib, types: [], ...more } });
    const files = {
      // Not in any project.
      "a/a.js": "console.log(window, process, Bun, nothing);\n",
      "b/jsconfig.json": options(["es2022"], { checkJs: true }),
      "b/a.js": "console.log(window, process, Bun, nothing, Promise, Map);\n",
      "c/tsconfig.json": options(["es2022", "dom"], { checkJs: true }),
      "c/types/g.d.ts":
        "declare global {\n  var MY_GLOBAL: string;\n  const MY_CONST: number;\n  interface OnlyAType {\n    a: 1;\n  }\n}\nexport {};\n",
      "c/a.js":
        "console.log(window, process, MY_GLOBAL, MY_CONST, OnlyAType, nothing);\nMY_CONST = 1;\nMY_GLOBAL = 'a';\n" +
        "/* global process, window: off */\n",
      // This project doesn't include build.js.
      "d/tsconfig.json": options(["es2022"], {}),
      "d/build.js": "console.log(window, process, require, nothing);\n",
      "d/x.ts": "export const a = 1;\n",
    };
    const reports = (stdout: string) =>
      stdout
        .split("\n")
        .flatMap(line => /^<dir>\/(\S+?:\d+:\d+): .*?'(\w+)'.* \[\w+\/(.*)\]$/.exec(line)?.slice(1).join(" ") ?? []);
    const union = ["a/a.js:1:35 nothing no-undef", "d/build.js:1:39 nothing no-undef"];

    test("without a config file, only with --infer-globals", async () => {
      const [inferred, not] = await Promise.all([
        lint(files, ["-f", "unix", "--infer-globals"]),
        lint(files, ["-f", "unix"]),
      ]);
      expect(reports(inferred.stdout).sort()).toEqual(
        [
          ...union,
          "b/a.js:1:1 console no-undef",
          "b/a.js:1:13 window no-undef",
          "b/a.js:1:21 process no-undef",
          "b/a.js:1:35 nothing no-undef",
          "c/a.js:1:13 window no-undef",
          "c/a.js:1:51 OnlyAType no-undef",
          "c/a.js:1:62 nothing no-undef",
          "c/a.js:2:1 MY_CONST no-global-assign",
        ].sort(),
      );
      expect(reports(not.stdout).sort()).toEqual(
        [
          ...union,
          "b/a.js:1:35 nothing no-undef",
          "c/a.js:1:13 window no-undef",
          "c/a.js:1:30 MY_GLOBAL no-undef",
          "c/a.js:1:41 MY_CONST no-undef",
          "c/a.js:1:51 OnlyAType no-undef",
          "c/a.js:1:62 nothing no-undef",
          "c/a.js:2:1 MY_CONST no-undef",
          "c/a.js:3:1 MY_GLOBAL no-undef",
          "c/a.js:4:11 process no-redeclare",
        ].sort(),
      );
    });

    // TypeScript defines these three in JavaScript files without a declaration.
    test("`require`, `module` and `exports` are defined in a JavaScript file that isn't an ES module", async () => {
      const { stdout } = await lint(
        {
          "tsconfig.json": options(["es2022"], { checkJs: true }),
          "a.js": "module.exports = require('x');\nexports.a = __dirname;\n",
          "b.js": "export default require('x');\nmodule;\n",
        },
        ["-f", "unix", "--infer-globals"],
      );
      expect(reports(stdout).sort()).toEqual([
        "a.js:2:13 __dirname no-undef",
        "b.js:1:16 require no-undef",
        "b.js:2:1 module no-undef",
      ]);
    });

    test("with a config file, only with --infer-globals, and the config's own globals still apply", async () => {
      const config = `export default [{
        languageOptions: { globals: { nothing: "readonly", MY_CONST: "off" } },
        rules: { "no-undef": "error", "no-global-assign": "error" },
      }];`;
      const all = { ...files, "eslint.config.mjs": config };
      const [not, inferred] = await Promise.all([
        lint(all, ["-f", "unix", "c"]),
        lint(all, ["-f", "unix", "--infer-globals", "c"]),
      ]);
      expect(reports(not.stdout).sort()).toEqual(
        [
          "c/a.js:1:1 console no-undef",
          "c/a.js:1:13 window no-undef",
          "c/a.js:1:30 MY_GLOBAL no-undef",
          "c/a.js:1:41 MY_CONST no-undef",
          "c/a.js:1:51 OnlyAType no-undef",
          "c/a.js:2:1 MY_CONST no-undef",
          "c/a.js:3:1 MY_GLOBAL no-undef",
        ].sort(),
      );
      expect(reports(inferred.stdout).sort()).toEqual(
        [
          "c/a.js:1:13 window no-undef",
          "c/a.js:1:41 MY_CONST no-undef",
          "c/a.js:1:51 OnlyAType no-undef",
          "c/a.js:2:1 MY_CONST no-undef",
        ].sort(),
      );
    });
  });

  test("--stdin reports input that only the config's parser can read, like it does for a file", async () => {
    const files = {
      "eslint.config.mjs": `export default [{
        languageOptions: { parser: { meta: { name: "@babel/eslint-parser" }, parseForESLint() { throw new Error("called"); } } },
        rules: { "no-var": "error" },
      }];`,
    };
    const [read, unread] = await Promise.all([
      lint(files, ["-f", "unix", "--stdin", "--stdin-filename", "a.mjs"], { stdin: "var a = 1;\nexport { a };\n" }),
      lint(files, ["-f", "unix", "--stdin", "--stdin-filename", "b.mjs"], {
        stdin: "const b = await import.source('./b.wasm');\nexport { b };\n",
        mayFail: true,
      }),
    ]);
    expect(read.stdout).toContain("<dir>/a.mjs:1:1: Unexpected var, use let or const instead. [Error/no-var]");
    expect(unread.stderr).toContain(
      "1 file was not linted because only the parser in your config can read it: b.mjs\n",
    );
    expect([read.exitCode, unread.exitCode]).toEqual([1, 2]);
  });

  // Same as ESLint 10.12 and oxlint 1.87.
  test.each(["eslint.config.mjs", "oxlint.config.ts"])(
    "`process.cwd()` in %s is the directory the command runs in, not the config file's directory",
    async name => {
      const rules = `{ "no-debugger": basename(process.cwd()) === "sub" ? "error" : "off" }`;
      const config = name.startsWith("eslint") ? `[{ rules: ${rules} }]` : `{ rules: ${rules} }`;
      const files = {
        [name]: `import { basename } from "node:path";\nexport default ${config};\n`,
        "sub/a.js": "debugger;\n",
      };
      const [fromSub, fromRoot] = await Promise.all([lint(files, ["a.js"], { cwd: "sub" }), lint(files, ["sub/a.js"])]);
      expect([fromSub.exitCode, fromRoot.exitCode]).toEqual([1, 0]);
    },
  );

  test("without a config file, uses eslint:recommended, plus typescript-eslint/recommended for TypeScript", async () => {
    const { stdout, exitCode } = await lint(
      {
        "a.js": "console.log(Bun.version, process.argv, window);\nlet unused;\nundefinedName();\n",
        "b.ts": "export const a: any = 1;\nundefinedName();\n",
        "c.jsx": "export default () => <div />;\n",
        "node_modules/pkg/index.js": "debugger;\n",
        "dist/bundle.js": "debugger;\n",
        "vendor.min.js": "debugger;\n",
        ".gitignore": "dist\n",
      },
      ["-f", "stylish"],
    );
    expect(stdout).toMatchInlineSnapshot(`
      "<dir>/a.js
        2:5  warning  'unused' is defined but never used  no-unused-vars
        3:1  error    'undefinedName' is not defined      no-undef

      <dir>/b.ts
        1:17  warning  Unexpected any. Specify a different type  @typescript-eslint/no-explicit-any

      ✖ 3 problems (1 error, 2 warnings)"
    `);
    expect(exitCode).toBe(1);
  });

  // This is what a file looks like while it's being typed. TypeScript's parser recovers and leaves these errors to its
  // checker.
  test.each([
    ["eslint.config.js", config({})],
    [".oxlintrc.json", "{}"],
  ])("JavaScript with a missing name is a parsing error, with %s", async (name, text) => {
    const codes = [
      "let x = 1;\nconst",
      "export var",
      "for (const of a);",
      "class extends A {}",
      "class A extends {}",
      "x = {a?: 1}",
      "x = {async a}",
      "class A { async a }",
      "try {} catch (a = 1) {}",
      "let a!",
      "function f(this) {}",
      `declare module "a"`,
      "export as namespace a",
    ];
    const files = Object.fromEntries(codes.map((code, i) => [`a${i}.js`, code + "\n"]));
    const { stdout, exitCode } = await lint({ [name]: text, ...files }, ["-f", "unix", ...Object.keys(files)]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith(" [Error]"))
        .map(line => line.match(/a\d+\.js/)?.[0]),
    ).toEqual(Object.keys(files).sort());
    expect(exitCode).toBe(1);
  });

  // oxc parses these. espree, typescript-estree and tsc don't.
  test("syntax that only oxc parses is linted with .oxlintrc.json, and is a parsing error with eslint.config.js", async () => {
    const files = {
      "a.js": 'import source x from "m";\ndebugger;\n',
      "b.ts": 'import source x from "m";\ndebugger;\n',
      "c.js": 'import.source("m");\ndebugger;\n',
      "d.tsx": "<>\n<\n/>;\ndebugger;\n",
      // A re-export's attributes on the next line, which TypeScript parses as a `with` statement. In JavaScript, espree
      // parses these.
      "e.ts": 'export * from "m"\nwith { type: "json" }\ndebugger;\n',
      "f.ts": 'export * as ns from "m"\nwith { type: "json" }\ndebugger;\n',
      "g.ts": 'export { a } from "m"\nwith { type: "json" }\ndebugger;\n',
      "h.ts": 'export { default as k } from "m"\nwith { type: "json" }\ndebugger;\n',
    };
    const names = Object.keys(files);
    const lines = (stdout: string) => stdout.split("\n").filter(line => /^\S*[a-h]\.\w+:\d/.test(line));
    const rules = { "no-debugger": "error" };
    const oxlintConfig = JSON.stringify({ categories: { correctness: "off" }, rules });
    const eslintConfig = `export default [{ files: ["**/*.{js,ts,tsx}"], rules: ${JSON.stringify(rules)} }];\n`;
    const [oxlint, eslint] = await Promise.all([
      lint({ ".oxlintrc.json": oxlintConfig, ...files }, ["-f", "unix", ...names]),
      lint({ "eslint.config.js": eslintConfig, ...files }, ["-f", "unix", ...names]),
    ]);
    expect(lines(oxlint.stdout).map(line => /no-debugger/.test(line))).toEqual(names.map(() => true));
    expect(lines(eslint.stdout).map(line => /Parsing error: /.test(line))).toEqual(names.map(() => true));
  });

  test("the syntax that's new in TypeScript 7.1 is linted in a TypeScript file with every kind of config", async () => {
    const code = [
      'declare module "*.css" with { type: "css" } {}',
      'declare module "*.txt" with { type: "text" };',
      'declare module "*.bin" with {};',
      'import source wasm from "./a.wasm";\nexport type Wasm = typeof wasm;',
      'export const loading = import.source("./b.wasm");',
      "export class Counter {\n  #count = 1;\n  pair(other: Counter): [typeof this.#count, typeof other.#count] {\n    return [this.#count, other.#count];\n  }\n}",
    ];
    // A declaration file has no statements.
    const extensions = (text: string) => [
      "ts",
      "tsx",
      "mts",
      "cts",
      ...(/^(declare|import) /.test(text) ? ["d.ts"] : []),
    ];
    const names = code.flatMap((text, index) => extensions(text).map(extension => `${index}.${extension}`)).sort();
    // The last line is there to be reported, which shows that the file was parsed.
    const files = Object.fromEntries(
      names.map(name => [name, `${code[parseInt(name)]}\nexport declare const z: 1;\n`]),
    );
    const rules = { "id-length": "error" };
    const parser = `{ meta: { name: "typescript-eslint/parser" } }`;
    const configs: Record<string, string>[] = [
      { "bunfig.toml": '[lint.rules]\n"id-length" = "error"\n' },
      { ".oxlintrc.json": JSON.stringify({ rules }) },
      {
        "eslint.config.js": `export default [{ files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser: ${parser} }, rules: ${JSON.stringify(rules)} }];\n`,
      },
      { ".eslintrc.json": JSON.stringify({ root: true, parser: "@typescript-eslint/parser", rules }) },
    ];
    const results = await Promise.all(configs.map(config => lint({ ...config, ...files }, ["-f", "unix", ...names])));
    for (const { stdout } of results) {
      const lines = stdout.split("\n").filter(line => /^\S*\d\.[a-z.]+:\d/.test(line));
      const found = lines.map(line => [basename(line.split(":")[0]), /id-length/.test(line)]);
      expect(found.sort()).toEqual(names.map(name => [name, true]));
    }
  });

  // Each row is what oxlint 1.87 prints, in the same order. tsc, typescript-estree, espree and Babel reject an escape
  // in a JSX name.
  test("with .oxlintrc.json, a unicode escape in a JSX name isn't decoded", async () => {
    const rows: [extension: string, code: string, found: string[]][] = [
      ["tsx", 'const X = () => null;\nexport const a = <X d\\u0065nsity="comfortable" />;', []],
      ["jsx", "export const a = <d\\u0069v></d\\u0069v>;", []],
      ["jsx", 'export const a = <a:\\u0059 b:\\u0059="1" />;', []],
      ["tsx", 'export const a = <\\u0061-b c-\\u0064="1" />;', []],
      ["tsx", "const X = { Y: () => null };\nexport const a = <X.\\u0059 />;", []],
      // This doesn't refer to the variable `Xe`.
      [
        "tsx",
        "const Xe = () => null;\nexport const a = <X\\u0065 />;",
        [
          "eslint(no-undef): 'X\\u0065' is not defined. @41+7",
          "eslint(no-unused-vars): Variable 'Xe' is declared but never used. Unused variables should start with a '_'. @6+2",
        ],
      ],
      // Rules see the whole name, including the escape.
      [
        "jsx",
        'export const a = <div d\\u{65}nsity="x" />;',
        ["react(no-unknown-property): Unknown property found @22+12"],
      ],
      [
        "jsx",
        "export const a = <d\\u0069v></div>;",
        ["error: Expected corresponding JSX closing tag for 'd\\u0069v'. @29+3"],
      ],
    ];
    const rules = { "no-undef": "error", "no-unused-vars": "warn", "react/no-unknown-property": "error" };
    const files = Object.fromEntries(rows.map(([extension, code], i) => [`a${i}.${extension}`, code + "\n"]));
    const { raw } = await lint(
      { ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, plugins: ["react"], rules }), ...files },
      ["-f", "json"],
    );
    type Diagnostic = { filename: string; code?: string; message: string; labels: { span: Record<string, number> }[] };
    const found: Record<string, string[]> = Object.fromEntries(Object.keys(files).map(name => [name, []]));
    for (const { filename, code, message, labels } of JSON.parse(raw).diagnostics as Diagnostic[]) {
      const { offset, length } = labels[0].span;
      found[filename].push(`${code ?? "error"}: ${message} @${offset}+${length}`);
    }
    expect(found).toEqual(
      Object.fromEntries(rows.map(([extension, , expected], i) => [`a${i}.${extension}`, expected])),
    );
  });

  // tsc reports TS17021, and ESLint 10.12 reports "Unexpected token \\u0059".
  test("an escape in a member of a JSX tag name is a parsing error with eslint.config.js", async () => {
    const config = `export default [{ files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }];\n`;
    const code = "const X = { Y: () => null };\nexport const a = <X.\\u0059 />;\n";
    const { raw, exitCode } = await lint({ "eslint.config.js": config, "a.jsx": code }, ["-f", "unix"]);
    expect(raw).toContain("a.jsx:2:21: Parsing error: Unexpected token \\u0059 [Error]");
    expect(exitCode).toBe(1);
  });

  // oxlint 1.87 lints all of these, and ESLint 10.12 with espree lints the .jsx files. tsc 6 and typescript-estree scan
  // a JavaScript string, with escapes, as soon as anything comes between the `=` and the quote.
  test("a JSX attribute string has no escapes, no matter what's between the `=` and the quote", async () => {
    const attributes = [
      'id = "x\\" density = "comfortable"',
      "id = 'x\\' density = 'comfortable'",
      'id =\n"x\\" density="c"',
      'id\t=\t"x\\" y="1"',
      'id = "a\nb"',
      'id = "\\u{110000}"',
      'id = "\\x"',
      'id = /* c */ "x\\" density = "c"',
      'id =/* c */"x\\" density = "c"',
      'id = // c\n "x\\" density = "c"',
      'id = /* c */ "a\nb"',
    ];
    const code = attributes.map(it => `debugger;\nexport const a = <X ${it} />;\n`);
    const jsx = Object.fromEntries(code.map((it, i) => [`a${i}.jsx`, it]));
    const tsx = Object.fromEntries(code.map((it, i) => [`a${i}.tsx`, it]));
    const rules = { "no-debugger": "error" };
    const oxlintConfig = JSON.stringify({ categories: { correctness: "off" }, rules });
    const eslintConfig = `export default [{ files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, rules: ${JSON.stringify(rules)} }];\n`;
    const [oxlint, eslint] = await Promise.all([
      lint({ ".oxlintrc.json": oxlintConfig, ...jsx, ...tsx }, ["-f", "unix"]),
      lint({ "eslint.config.js": eslintConfig, ...jsx }, ["-f", "unix"]),
    ]);
    const reported = (stdout: string) =>
      stdout
        .split("\n")
        .flatMap(line => line.match(/a\d+\.\w+:\d+:\d+: .*/)?.[0].replace(/: .*no-debugger.*/, " no-debugger") ?? []);
    const expected = (files: object) => Object.keys(files).map(name => `${name}:1:1 no-debugger`);
    expect(reported(oxlint.stdout).sort()).toEqual(expected({ ...jsx, ...tsx }).sort());
    expect(reported(eslint.stdout).sort()).toEqual(expected(jsx).sort());
  });

  // Each row is what oxlint 1.87 prints. tsc, typescript-estree and Babel exit the await and yield context inside a
  // type, so for them `await (k)` in a type calls a function named `await`.
  test("with .oxlintrc.json, an expression in a type inherits the surrounding await and yield context", async () => {
    const rows: [extension: string, code: string, found: string[]][] = [
      ["ts", 'const k = "a"; export let x: { [await (k)]: number };', []],
      [
        "ts",
        'const k = ["a"]; export let x: { [await [k]]: number };',
        ["unicorn(no-unnecessary-await): Unexpected `await` on a non-Promise value @34+5"],
      ],
      [
        "ts",
        "export let x: { [await -1]: number };",
        ["unicorn(no-unnecessary-await): Unexpected `await` on a non-Promise value @17+5"],
      ],
      [
        "ts",
        "export let x: { [await +1]: number };",
        ["unicorn(no-unnecessary-await): Unexpected `await` on a non-Promise value @17+5"],
      ],
      [
        "ts",
        "export let x: { [await `a`]: number };",
        ["unicorn(no-unnecessary-await): Unexpected `await` on a non-Promise value @17+5"],
      ],
      ["ts", 'const k = "a"; export const y = 1 as { [await (k)]: number };', []],
      ["ts", 'const k = "a"; export type T = { [await (k)]: number };', []],
      ["ts", 'const k = "a"; export class C { p: { [await (k)]: number } = null as any; }', []],
      ["ts", 'const k = "a"; export enum E { A = await (k) }', []],
      ["ts", 'const k = "a"; export namespace N { export const x = await (k); }', []],
      ["ts", 'const k = "a"; const enum E { A = await (k) } export {};', []],
      [
        "ts",
        'const k = "a"; export async function f(): Promise<{ [await (k)]: number }> { await k; return null as any; }',
        [],
      ],
      [
        "ts",
        'const k = "a"; export async function f(a: any) { for (;;) { let z: { [await (k)]: number } = a; return z; } }',
        ["eslint(no-await-in-loop): Unexpected `await` inside a loop. @70+5"],
      ],
      ["ts", 'const k = "a"; export function* g() { let x: { [yield (k)]: number } = null as any; yield x; }', []],
      // A parameter's type is part of the parameter.
      [
        "ts",
        'const k = "a"; export async function f(a: { [await (k)]: number }): Promise<void>;\nexport async function f(a: any) { await a; }',
        ["error: await expression not allowed in formal parameter @45+9"],
      ],
      [
        "ts",
        'const k = "a"; export const f = async (a: { [await (k)]: number }) => a;',
        ["error: await expression not allowed in formal parameter @45+9"],
      ],
      [
        "ts",
        'const k = "a"; export function* g(a: { [yield (k)]: number }) { yield a; }',
        ["error: yield expression not allowed in formal parameter @40+9"],
      ],
      [
        "js",
        'const k = "a"; async function f(a = await (k)) {} f(); export {};',
        ["error: await expression not allowed in formal parameter @36+9"],
      ],
      [
        "js",
        'const k = "a"; const f = async (a = await k) => {}; f(); export {};',
        ["error: await expression not allowed in formal parameter @36+7"],
      ],
      // A TypeScript declaration that is itself a statement is outside the await context.
      [
        "ts",
        'const k = "a"; type T = { [await (k)]: number }; export {};',
        ["error: The keyword 'await' is reserved @27+5"],
      ],
      [
        "ts",
        'const k = "a"; interface T { [await (k)]: number } export {};',
        ["error: The keyword 'await' is reserved @30+5"],
      ],
      [
        "ts",
        'const k = "a"; abstract class C { [await (k)]: number = 1 } export {};',
        ["error: The keyword 'await' is reserved @35+5"],
      ],
      [
        "ts",
        'const k = "a"; export async function f() { interface T { [await (k)]: number } return 1 as T; }',
        ["error: The keyword 'await' is reserved @58+5"],
      ],
      [
        "ts",
        'const k = "a"; declare let x: { [await (k)]: number }; export {};',
        ["eslint(no-undef): 'await' is not defined. @33+5"],
      ],
      [
        "ts",
        'const k = "a"; declare class C { [await (k)]: number } export {};',
        ["eslint(no-undef): 'await' is not defined. @34+5"],
      ],
      // Nothing marks these as modules, so `await (k)` is a call.
      ["ts", 'const k = "a"; let x: { [await (k)]: number };', ["eslint(no-undef): 'await' is not defined. @25+5"]],
      ["ts", "const k = 1; await (k);", ["eslint(no-undef): 'await' is not defined. @13+5"]],
      ["js", "const k = 1; await (k);", ["eslint(no-undef): 'await' is not defined. @13+5"]],
      ["ts", "const k = [1]; await [k];", ["eslint(no-undef): 'await' is not defined. @15+5"]],
      // `await k` makes the file a module.
      ["ts", "const k = 1; await (k); await k;", []],
      ["ts", "const k = 1; await k; let x: { [await (k)]: number };", []],
      ["mts", 'const k = "a"; let x: { [await (k)]: number };', []],
    ];
    const rules = { "no-undef": "error", "no-await-in-loop": "error", "unicorn/no-unnecessary-await": "error" };
    const files = Object.fromEntries(rows.map(([extension, code], i) => [`a${i}.${extension}`, code + "\n"]));
    const { raw } = await lint(
      { ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, rules }), ...files },
      ["-f", "json"],
    );
    type Diagnostic = { filename: string; code?: string; message: string; labels: { span: Record<string, number> }[] };
    const found: Record<string, string[]> = Object.fromEntries(Object.keys(files).map(name => [name, []]));
    for (const { filename, code, message, labels } of JSON.parse(raw).diagnostics as Diagnostic[]) {
      const { offset, length } = labels[0].span;
      found[filename].push(`${code ?? "error"}: ${message} @${offset}+${length}`);
    }
    expect(found).toEqual(
      Object.fromEntries(rows.map(([extension, , expected], i) => [`a${i}.${extension}`, expected])),
    );
  });

  // Every row was run on oxlint 1.87.
  test("with .oxlintrc.json, an `await` that's accepted outside every function body makes the file a module", async () => {
    // `found` is how the `await` of `await (z);` on the next line is parsed. In a script it's the name of a function.
    const rows: [extensions: string, code: string, found: "the operator" | "a name"][] = [
      ["ts tsx", "function f(): { [await g()]: 1 } { return null!; }", "the operator"],
      ["ts", "const f = function (): { [await g()]: 1 } { return null!; };", "the operator"],
      ["ts", "function* f(): { [await g()]: 1 } {}", "the operator"],
      ["ts", "function f<T extends { [await g()]: 1 }>(t: T) {}", "the operator"],
      ["ts", "function f<T = { [await g()]: 1 }>() {}", "the operator"],
      ["ts", "function f(this: { [await g()]: 1 }) {}", "the operator"],
      ["ts", "declare function f(): { [await g()]: 1 };", "the operator"],
      ["ts", "class A { m(): { [await g()]: 1 } { return null!; } }", "the operator"],
      ["ts", "class A { get x(): { [await g()]: 1 } { return null!; } }", "the operator"],
      ["ts", "const o = { m(): { [await g()]: 1 } { return null!; } };", "the operator"],
      ["ts", "function f(a = (): { [await g()]: 1 } => null!) {}", "the operator"],
      ["ts", "function f(a = function (): { [await g()]: 1 } { return null!; }) {}", "the operator"],
      ["ts", "class A { x = function (): { [await g()]: 1 } { return null!; }; }", "the operator"],
      ["ts", "class A { static { function f(): { [await g()]: 1 } { return null!; } } }", "the operator"],
      ["ts js", "class A { x = await g(); }", "the operator"],
      ["ts", "enum E { A = await g }", "the operator"],
      ["ts", "type T = { [await g()]: 1 };", "the operator"],
      ["ts", "const f = (): { [await g()]: 1 } => null!;", "the operator"],
      ["ts js", "function f() {}", "a name"],
      ["ts", "function f(): { [await (g)]: 1 } { return null!; }", "a name"],
      ["ts", "async function f(): { [await g()]: Promise<1> } { return null!; }", "a name"],
      ["ts", "const f = async (): { [await g()]: 1 } => null!;", "a name"],
      ["ts", "const f = async <T extends { [await g()]: 1 }>() => {};", "a name"],
      ["ts", "async function o() { const f = (): { [await g()]: 1 } => null!; }", "a name"],
    ];
    const cases = rows.flatMap(([extensions, code, found], i) =>
      extensions.split(" ").map(extension => ({ name: `${i}.${extension}`, code, found })),
    );
    const files = Object.fromEntries(cases.map(({ name, code }) => [name, code + "\nawait (z);\n"]));
    const config = { categories: { correctness: "off" }, rules: { "no-undef": "error" } };
    const { raw } = await lint({ ".oxlintrc.json": JSON.stringify(config), ...files }, ["-f", "json"]);
    const found: Record<string, string> = Object.fromEntries(cases.map(({ name }) => [name, "the operator"]));
    for (const { filename, code, message } of JSON.parse(raw).diagnostics as Diagnostic[]) {
      if (code !== "eslint(no-undef)") found[filename] = message;
      else if (message === "'await' is not defined.") found[filename] = "a name";
    }
    expect(found).toEqual(Object.fromEntries(cases.map(({ name, found }) => [name, found])));
  });

  // Each row is what oxlint 1.87 prints. oxc's parser reports these, so the file isn't linted. tsc leaves them to its
  // checker (TS1308, TS1163), and typescript-estree doesn't report them.
  test("with .oxlintrc.json, `await` outside an async function and `yield` outside a generator are errors", async () => {
    const all = "ts tsx mts cts js jsx mjs cjs";
    const typescript = "ts tsx mts cts";
    // "await@15": the error about `await`, at offset 15. "linted": no error, and the `debugger` on the last line is
    // reported.
    const rows: [extensions: string, code: string, found: string][] = [
      [all, "function f() { await g(); }", "await@15"],
      [all, "function f() { return await g; }", "await@22"],
      [all, "function f() { await 1; }", "await@15"],
      [all, "const f = () => { await g(); };", "await@18"],
      [all, "const f = () => await g();", "await@16"],
      [all, "class A { m() { await g(); } }", "await@16"],
      [all, "class A { get x() { return await g(); } }", "await@27"],
      [all, "class A { constructor() { await g(); } }", "await@26"],
      [all, "const o = { m() { await g(); } };", "await@18"],
      [all, "[1].forEach(x => { await g(x); });", "await@19"],
      [all, "async function a() { function b() { await g(); } }", "await@36"],
      [all, "async function a() { [1].forEach(x => { await g(x); }); }", "await@40"],
      [all, "function* f() { await g(); }", "await@16"],
      [all, "function f() { await using x = g(); }", "await@15"],
      [all, "function f() { for (await using x of y) ; }", "await@20"],
      [all, "function f() { class A { x = await g(); } }", "await@29"],
      [all, "async function f() { class A { x = await g(); } }", "await@35"],
      [all, "function f() { class A { [await g()]() {} } }", "await@26"],
      [all, "function f() { function h(a = await g()) {} }", "await@30"],
      [all, "function f(a = () => await g()) {}", "await@21"],
      // Only one error, because whatever follows the first `await` is parsed as if it were in an async function.
      [all, "function f() { await await g; }", "await@15"],
      [all, "function f() { await x(await y); }", "await@15"],
      // In an async function, or not a keyword.
      [all, "async function f() { await g(); }", "linted"],
      [all, "const f = async () => await g();", "linted"],
      [all, "function f() { return async () => await g(); }", "linted"],
      [all, "function f() { return o.await; }", "linted"],
      // A name in a script, reserved in a module.
      ["ts tsx cts js jsx cjs", "function f() { await (g()); }", "linted"],
      ["mts mjs", "function f() { await (g()); }", "The keyword 'await' is reserved @15+5"],
      ["ts tsx cts js jsx cjs", "function f() { await; }", "linted"],
      ["mts mjs", "function f() { await; }", "The keyword 'await' is reserved @15+5"],
      ["ts tsx cts js jsx cjs", "function f() { return await in x; }", "linted"],
      ["mts mjs", "function f() { return await in x; }", "The keyword 'await' is reserved @22+5"],
      ["ts tsx cts js jsx cjs", "function f() { return await instanceof X; }", "linted"],
      ["mts mjs", "function f() { return await instanceof X; }", "The keyword 'await' is reserved @22+5"],
      ["ts tsx cts js jsx cjs", "function f() { for (await of x) ; }", "linted"],
      ["mts mjs", "function f() { for (await of x) ; }", "The keyword 'await' is reserved @20+5"],
      ["ts tsx cts js jsx cjs", "var await; await = 1;", "linted"],
      // Outside every function, it depends on the file extension.
      ["ts tsx mts js jsx mjs", "await g();", "linted"],
      ["cts cjs", "await g();", "await@0"],
      ["ts tsx js jsx", "class A { x = await g(); }", "linted"],
      ["mts cts mjs cjs", "class A { x = await g(); }", "await@14"],
      ["ts tsx mts js jsx mjs", "class A { [await g()]() {} }", "linted"],
      ["cts cjs", "class A { [await g()]() {} }", "await@11"],
      ["ts tsx js jsx", "function f(a = await g()) {}", "await expression not allowed in formal parameter @15+9"],
      ["mts cts mjs cjs", "function f(a = await g()) {}", "await@15"],
      [
        "ts tsx mts js jsx mjs",
        "const f = (a = await g()) => a;",
        "await expression not allowed in formal parameter @15+9",
      ],
      ["cts cjs", "const f = (a = await g()) => a;", "await@15"],
      // Yield.
      [all, "function f() { yield 1; }", "yield@15"],
      [all, "function f() { yield g(); }", "yield@15"],
      [all, "const f = () => { yield 1; };", "yield@18"],
      [all, "class A { m() { yield 1; } }", "yield@16"],
      [all, "class A { x = yield g; }", "yield@14"],
      [all, "async function f() { yield 1; }", "yield@21"],
      [all, "function* a() { function b() { yield 1; } }", "yield@31"],
      [all, "function* a() { [1].forEach(x => { yield x; }); }", "yield@35"],
      [all, "function a(x = yield g) {}", "yield@15"],
      [all, "yield g;", "yield@0"],
      [all, "function f() { yield yield g; }", "yield@15"],
      [all, "function* f() { yield 1; }", "linted"],
      ["ts tsx cts js jsx cjs", "function f() { yield (g()); }", "linted"],
      ["mts mjs", "function f() { yield (g()); }", "The keyword 'yield' is reserved @15+5"],
      ["ts tsx cts js jsx cjs", "function f() { yield; }", "linted"],
      ["mts mjs", "function f() { yield; }", "The keyword 'yield' is reserved @15+5"],
      ["ts tsx cts js jsx cjs", "function f() { return yield in x; }", "linted"],
      ["mts mjs", "function f() { return yield in x; }", "The keyword 'yield' is reserved @22+5"],
      ["ts tsx cts js jsx cjs", "var yield; yield = 1;", "linted"],
      // TypeScript.
      [typescript, "function f(): void { await g<string>(); }", "await@21"],
      [typescript, "function f() { await g as any; }", "await@15"],
      [typescript, "namespace N { await g(); }", "await@14"],
      [typescript, "namespace N { export const x = await g(); }", "await@31"],
      ["ts tsx mts", "export namespace N { await g(); }", "linted"],
      ["cts", "export namespace N { await g(); }", "await@21"],
      [typescript, "declare namespace N { const x = await g; }", "await@32"],
      [typescript, "namespace N { yield g; }", "yield@14"],
      ["ts tsx", "enum E { A = await g }", "linted"],
      ["mts cts", "enum E { A = await g }", "await@13"],
      ["ts tsx mts", "export enum E { A = await g }", "linted"],
      ["cts", "export enum E { A = await g }", "await@20"],
      [typescript, "function f() { enum E { A = await g } }", "await@28"],
      [typescript, "async function f() { enum E { A = await g } }", "await@34"],
      ["ts tsx", "type T = { [await g]: 1 };", "linted"],
      ["mts cts", "type T = { [await g]: 1 };", "await@12"],
      [typescript, "function f() { type T = { [await g]: 1 }; }", "await@27"],
      ["ts tsx", "function f(): { [await g]: 1 } { return null!; }", "linted"],
      ["mts cts", "function f(): { [await g]: 1 } { return null!; }", "await@17"],
      // A signature in a type doesn't start a new context, so it's still in the static block.
      [
        "ts tsx",
        "class A { static { type F = { (): { [await g()]: 1 } }; } }",
        "Cannot use await in class static initialization block @37+5",
      ],
      ["mts cts", "class A { static { type F = { (): { [await g()]: 1 } }; } }", "await@37"],
      [
        "ts tsx",
        "class A { static { interface I { m<T extends { [await g()]: 1 }>(): void } } }",
        "Cannot use await in class static initialization block @48+5",
      ],
      ["mts cts", "class A { static { interface I { m<T extends { [await g()]: 1 }>(): void } } }", "await@48"],
      // A variable's type is parsed in the block's context, where `await` is the operator.
      [
        typescript,
        "class A { static { let v: { get x(): { [await g()]: 1 } }; } }",
        "Cannot use await in class static initialization block @40+5",
      ],
      // A function does start a new context, with or without a body.
      ["ts tsx", "class A { static { abstract class B { abstract m(): { [await g()]: 1 }; } } }", "linted"],
      ["ts tsx", "class A { static { function f(): { [await g()]: 1 } { return null!; } } }", "linted"],
      [typescript, "function o() { @dec(await g()) class A {} }", "await@20"],
      [typescript, "async function o() { @dec(await g()) class A {} }", "linted"],
      ["ts tsx", "declare const x = await g;", "linted"],
      ["mts cts", "declare const x = await g;", "await@18"],
      [typescript, "function f() { let x: { [yield g]: 1 }; }", "yield@25"],
      // Arrow parameters are parsed in the context surrounding the arrow function.
      [
        all,
        "async function f() { const h = (a = await g()) => a; }",
        "await expression not allowed in formal parameter @36+9",
      ],
      [all, "function f() { const h = (a = await g()) => a; }", "await@30"],
      [all, "const f = async (a = await g()) => a;", "await expression not allowed in formal parameter @21+9"],
      [
        all,
        "function* f() { const h = (a = yield g) => a; }",
        "yield expression not allowed in formal parameter @31+7",
      ],
      // `await` and `using` on separate lines aren't a declaration.
      ["ts tsx cts js jsx cjs", "function f() { await\nusing x = g(); }", "linted"],
      ["mts mjs", "function f() { await\nusing x = g(); }", "The keyword 'await' is reserved @15+5"],
      [
        all,
        "function f() { for await (const x of y) ; }",
        "`for await` loops are only allowed within async functions and at the top levels of modules @19+5",
      ],
      // Static blocks.
      [all, "class A { static { await g(); } }", "Cannot use await in class static initialization block @19+5"],
      [all, "class A { static { await (g()); } }", "Cannot use await in class static initialization block @19+5"],
      [
        all,
        "async function o() { class A { static { await g(); } } }",
        "Cannot use await in class static initialization block @40+5",
      ],
      [
        all,
        "class A { static { class B { [await g()]() {} } } }",
        "Cannot use await in class static initialization block @30+5",
      ],
      [
        all,
        "class A { static { for await (const x of y) ; } }",
        "Cannot use 'for await' in class static initialization block @19+26",
      ],
      [
        all,
        "class A { static { await using x = g(); } }",
        "Cannot use 'await using' in class static initialization block @19+20",
      ],
      [all, "class A { static { const f = () => await g(); } }", "await@35"],
      [all, "class A { static { function f() { await g(); } } }", "await@34"],
      [all, "class A { static { async function f() { await g(); } } }", "linted"],
      [all, "class A { static { yield g; } }", "yield@19"],
    ];
    const cases = rows.flatMap(([extensions, code, found], i) =>
      extensions.split(" ").map(extension => ({ name: `a${i}.${extension}`, code, found })),
    );
    const files = Object.fromEntries(cases.map(({ name, code }) => [name, code + "\ndebugger;\n"]));
    const config = { categories: { correctness: "off" }, rules: { "no-debugger": "error" } };
    const { raw } = await lint({ ".oxlintrc.json": JSON.stringify(config), ...files }, ["-f", "json"]);
    const words: Record<string, string> = {
      "`await` is only allowed within async functions and at the top levels of modules": "await",
      "A 'yield' expression is only allowed in a generator body.": "yield",
    };
    type Diagnostic = { filename: string; code?: string; message: string; labels: { span: Record<string, number> }[] };
    const found: Record<string, string[]> = Object.fromEntries(cases.map(({ name }) => [name, []]));
    for (const { filename, code, message, labels } of JSON.parse(raw).diagnostics as Diagnostic[]) {
      const { offset, length } = labels[0].span;
      if (code === "eslint(no-debugger)") found[filename].push("linted");
      else if (message in words && length === 5) found[filename].push(`${words[message]}@${offset}`);
      else found[filename].push(`${message} @${offset}+${length}`);
    }
    expect(found).toEqual(Object.fromEntries(cases.map(({ name, found }) => [name, [found]])));
  });

  // Each row is what oxlint 1.87 does. oxc can't parse Flow. If it fails on a JavaScript file whose first comment has
  // `@flow`, oxlint prints nothing about the file.
  test("with .oxlintrc.json, a file that doesn't parse is skipped silently if its first comment has @flow", async () => {
    // "silent": nothing is printed. "error": only a syntax error. "linted": the `debugger` on the last line is
    // reported.
    const rows: [extension: string, code: string, outcome: "silent" | "error" | "linted"][] = [
      ["js", "// @flow\ntype A = number;", "silent"],
      ["js", "// @flow\nimport typeof X from 'x';", "silent"],
      ["js", "// @flow\nimport typeof { X } from 'x';", "silent"],
      ["js", "// @flow\nimport typeof * as X from 'x';", "silent"],
      ["js", "// @flow\nimport { typeof X } from 'x';", "silent"],
      ["js", "// @flow\ndeclare export function f(): void;", "silent"],
      ["js", "/**\n * @flow strict\n */\nimport typeof X from 'x';", "silent"],
      ["js", "#!/usr/bin/env node\n// @flow\nimport typeof X from 'x';", "silent"],
      ["js", "'use strict';\n// @flow\nimport typeof X from 'x';", "silent"],
      ["jsx", "// @flow\nimport typeof X from 'x';", "silent"],
      ["mjs", "// @flow\nimport typeof X from 'x';", "silent"],
      ["cjs", "// @flow\nimport typeof X from 'x';", "silent"],
      ["js", "import /* @flow */ typeof X from 'x';", "silent"],
      ["js", "type /* @flow */ A = number;", "silent"],
      ["js", "foo( // @flow\n;", "silent"],
      // Oxc's lexer hasn't reached the comment yet.
      ["js", "import typeof /* @flow */ X from 'x';", "error"],
      ["js", "import typeof X from 'x';\n// @flow", "error"],
      ["js", "type A /* @flow */ = number;", "error"],
      ["js", "type A = number; // @flow", "error"],
      ["js", "type A = number;\n// @flow", "error"],
      ["js", "foo(; // @flow", "error"],
      // Only the first comment is checked, and only in JavaScript.
      ["js", "// first\n// @flow\nimport typeof X from 'x';", "error"],
      ["js", "// @noflow\nimport typeof X from 'x';", "error"],
      ["js", "import typeof X from 'x';", "error"],
      ["ts", "// @flow\nimport typeof X from 'x';", "error"],
      ["js", "// @flow\nfoo();", "linted"],
      // Oxc recovers from these errors and continues to the end of the file, so it reaches the comment.
      ["js", "function f() { await g(); }\n// @flow", "silent"],
      ["js", "function f() { yield 1; }\n// @flow", "silent"],
      ["js", "function f() { await g(); } // @flow\nlet = ;", "silent"],
      ["js", "function f() { await g(); }\nlet = ;\n// @flow", "error"],
      ["js", "function f(a: number) {}\n// @flow", "error"],
      ["js", "// @flow\nfunction f(a: number) {}", "silent"],
    ];
    const files = Object.fromEntries(
      rows.map(([extension, code], i) => [`a${i}.${extension}`, code + "\ndebugger;\n"]),
    );
    const config = { categories: { correctness: "off" }, rules: { "no-debugger": "error" } };
    const { raw } = await lint({ ".oxlintrc.json": JSON.stringify(config), ...files }, ["-f", "json"]);
    const codes: Record<string, (string | undefined)[]> = Object.fromEntries(
      Object.keys(files).map(name => [name, []]),
    );
    for (const { filename, code } of JSON.parse(raw).diagnostics as { filename: string; code?: string }[]) {
      codes[filename].push(code);
    }
    const outcome = (found: (string | undefined)[]) =>
      found.length === 0 ? "silent" : found.every(it => it === undefined) ? "error" : found.join();
    expect(Object.fromEntries(Object.entries(codes).map(([name, found]) => [name, outcome(found)]))).toEqual(
      Object.fromEntries(
        rows.map(([extension, , expected], i) => [
          `a${i}.${extension}`,
          expected === "linted" ? "eslint(no-debugger)" : expected,
        ]),
      ),
    );
  });

  // Each expected output is what oxlint 1.87 prints with --threads 1. In two of the formats it prints the files in no
  // particular order.
  test("with .oxlintrc.json, every format includes a syntax error's code and help, and reports each occurrence", async () => {
    const files = {
      ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, rules: { "no-debugger": "error" } }),
      "f1.ts": "class A { constructor(); }\n",
      "f2.ts": "function f() { await g(); await h(); }\n",
      "f3.ts": "export = a;\nexport const b = 1;\n",
      "f4.ts": "debugger;\n",
      "f5.js": "class A { static { await g(); } }\n",
    };
    const names = Object.keys(files).slice(1);
    const print = async (format: string) => {
      const { raw, stdout, exitCode } = await lint(files, ["--threads", "1", "-f", format, ...names]);
      expect(exitCode).toBe(1);
      // Only stylish prints absolute paths.
      return (format === "stylish" ? stdout : raw)
        .replace(/\x1b\[[0-9;]*m/g, "")
        .replace(/Finished in [\d.]+ms/, "Finished in Nms");
    };
    const [unix, github, junit, json, gitlab, stylish, checkstyle] = await Promise.all(
      ["unix", "github", "junit", "json", "gitlab", "stylish", "checkstyle"].map(print),
    );
    expect(unix.split("\n")).toEqual([
      "f1.ts:1:11: Constructor implementation is missing. [Error/TS(2390)]",
      "f2.ts:1:16: `await` is only allowed within async functions and at the top levels of modules [Error]",
      "f2.ts:1:27: `await` is only allowed within async functions and at the top levels of modules [Error]",
      "f3.ts:1:1: An export assignment cannot be used in a module with other exported elements [Error/TS(2309)]",
      "f4.ts:1:1: `debugger` statement is not allowed [Error/eslint(no-debugger)]",
      "f5.js:1:20: Cannot use await in class static initialization block [Error]",
      "",
      "6 problems",
      "",
    ]);
    expect(github.split("\n")).toEqual([
      "::error file=f1.ts,line=1,endLine=1,col=11,endColumn=22,title=TS(2390)::f1.ts:1:11: Constructor implementation is missing.",
      "::error file=f2.ts,line=1,endLine=1,col=16,endColumn=21,title=oxlint::f2.ts:1:16: `await` is only allowed within async functions and at the top levels of modules",
      "::error file=f2.ts,line=1,endLine=1,col=27,endColumn=32,title=oxlint::f2.ts:1:27: `await` is only allowed within async functions and at the top levels of modules",
      "::error file=f3.ts,line=1,endLine=1,col=1,endColumn=12,title=TS(2309)::f3.ts:1:1: An export assignment cannot be used in a module with other exported elements",
      "::error file=f4.ts,line=1,endLine=1,col=1,endColumn=10,title=eslint(no-debugger)::f4.ts:1:1: `debugger` statement is not allowed",
      "::error file=f5.js,line=1,endLine=1,col=20,endColumn=25,title=oxlint::f5.js:1:20: Cannot use await in class static initialization block",
      "",
      "Found 0 warnings and 6 errors.",
      "Finished in Nms on 5 files with 1 rules using 1 threads.",
      "",
    ]);
    expect(junit.split("\n")).toEqual([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<testsuites name="Oxlint" tests="6" failures="0" errors="6">',
      '    <testsuite name="f1.ts" tests="1" disabled="0" errors="1" failures="0">',
      '        <testcase name="TS(2390)">',
      '            <error message="Constructor implementation is missing.">line 1, column 11, Constructor implementation is missing.</error>',
      "        </testcase>",
      "    </testsuite>",
      '    <testsuite name="f2.ts" tests="2" disabled="0" errors="2" failures="0">',
      '        <testcase name="">',
      '            <error message="`await` is only allowed within async functions and at the top levels of modules">line 1, column 16, `await` is only allowed within async functions and at the top levels of modules</error>',
      "        </testcase>",
      '        <testcase name="">',
      '            <error message="`await` is only allowed within async functions and at the top levels of modules">line 1, column 27, `await` is only allowed within async functions and at the top levels of modules</error>',
      "        </testcase>",
      "    </testsuite>",
      '    <testsuite name="f3.ts" tests="1" disabled="0" errors="1" failures="0">',
      '        <testcase name="TS(2309)">',
      '            <error message="An export assignment cannot be used in a module with other exported elements">line 1, column 1, An export assignment cannot be used in a module with other exported elements</error>',
      "        </testcase>",
      "    </testsuite>",
      '    <testsuite name="f4.ts" tests="1" disabled="0" errors="1" failures="0">',
      '        <testcase name="eslint(no-debugger)">',
      '            <error message="`debugger` statement is not allowed">line 1, column 1, `debugger` statement is not allowed</error>',
      "        </testcase>",
      "    </testsuite>",
      '    <testsuite name="f5.js" tests="1" disabled="0" errors="1" failures="0">',
      '        <testcase name="">',
      '            <error message="Cannot use await in class static initialization block">line 1, column 20, Cannot use await in class static initialization block</error>',
      "        </testcase>",
      "    </testsuite>",
      "</testsuites>",
      "",
    ]);
    type Label = { span: { offset: number; length: number } };
    const diagnostics = (JSON.parse(json).diagnostics as { labels: Label[] }[]).map(it => ({
      ...it,
      labels: it.labels.map(({ span }) => [span.offset, span.length]),
    }));
    expect(diagnostics).toEqual([
      {
        "message": "Constructor implementation is missing.",
        "code": "TS(2390)",
        "severity": "error",
        "filename": "f1.ts",
        "labels": [[10, 11]],
      },
      {
        "message": "`await` is only allowed within async functions and at the top levels of modules",
        "severity": "error",
        "help": "Either remove this `await` or add the `async` keyword to the enclosing function",
        "filename": "f2.ts",
        "labels": [[15, 5]],
      },
      {
        "message": "`await` is only allowed within async functions and at the top levels of modules",
        "severity": "error",
        "help": "Either remove this `await` or add the `async` keyword to the enclosing function",
        "filename": "f2.ts",
        "labels": [[26, 5]],
      },
      {
        "message": "An export assignment cannot be used in a module with other exported elements",
        "code": "TS(2309)",
        "severity": "error",
        "help":
          "If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        "filename": "f3.ts",
        "labels": [[0, 11]],
      },
      {
        "message": "`debugger` statement is not allowed",
        "code": "eslint(no-debugger)",
        "severity": "error",
        "url": "https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-debugger.html",
        "help": "Remove the debugger statement",
        "filename": "f4.ts",
        "labels": [[0, 9]],
      },
      {
        "message": "Cannot use await in class static initialization block",
        "severity": "error",
        "filename": "f5.js",
        "labels": [[19, 5]],
      },
    ]);
    type Issue = Record<"check_name" | "severity" | "fingerprint" | "description", string> & {
      location: { path: string; lines: { begin: number } };
    };
    expect(
      (JSON.parse(gitlab) as Issue[]).map(it => [
        it.location.path,
        it.location.lines.begin,
        it.check_name,
        it.severity,
        it.fingerprint,
        it.description,
      ]),
    ).toEqual([
      ["f1.ts", 1, "TS(2390)", "critical", "106845087d5c5a0f", "Constructor implementation is missing."],
      [
        "f2.ts",
        1,
        "",
        "critical",
        "3f7536233e17e706",
        "`await` is only allowed within async functions and at the top levels of modules",
      ],
      [
        "f2.ts",
        1,
        "",
        "critical",
        "3f7536233e17e706",
        "`await` is only allowed within async functions and at the top levels of modules",
      ],
      [
        "f3.ts",
        1,
        "TS(2309)",
        "critical",
        "29f7a7c91515a896",
        "An export assignment cannot be used in a module with other exported elements",
      ],
      ["f4.ts", 1, "eslint(no-debugger)", "critical", "9651ed4bad05aab3", "`debugger` statement is not allowed"],
      ["f5.js", 1, "", "critical", "f7e9e2da0f31ec9c", "Cannot use await in class static initialization block"],
    ]);
    expect(stylish.trim().split("\n\n").sort()).toEqual([
      "<dir>/f1.ts\n  1:11  error  Constructor implementation is missing.  TS(2390)",
      "<dir>/f2.ts\n  1:16  error  `await` is only allowed within async functions and at the top levels of modules  \n  1:27  error  `await` is only allowed within async functions and at the top levels of modules  ",
      "<dir>/f3.ts\n  1:1  error  An export assignment cannot be used in a module with other exported elements  TS(2309)",
      "<dir>/f4.ts\n  1:1  error  `debugger` statement is not allowed  eslint(no-debugger)",
      "<dir>/f5.js\n  1:20  error  Cannot use await in class static initialization block  ",
      "✖ 6 problems (6 errors, 0 warnings)",
    ]);
    expect(checkstyle.match(/<file .*?<\/file>/g)?.sort()).toEqual([
      '<file name="f1.ts"><error line="1" column="11" severity="error" message="Constructor implementation is missing." source="TS(2390)" /></file>',
      '<file name="f2.ts"><error line="1" column="16" severity="error" message="`await` is only allowed within async functions and at the top levels of modules" source="" /><error line="1" column="27" severity="error" message="`await` is only allowed within async functions and at the top levels of modules" source="" /></file>',
      '<file name="f3.ts"><error line="1" column="1" severity="error" message="An export assignment cannot be used in a module with other exported elements" source="TS(2309)" /></file>',
      '<file name="f4.ts"><error line="1" column="1" severity="error" message="`debugger` statement is not allowed" source="eslint(no-debugger)" /></file>',
      '<file name="f5.js"><error line="1" column="20" severity="error" message="Cannot use await in class static initialization block" source="" /></file>',
    ]);
  });

  // Each row is what oxlint 1.87 does.
  test("with .oxlintrc.json, a file is a script unless its extension or its code makes it a module", async () => {
    const name = "var await = 1; f(await);\n";
    const comments = "var a; <!-- c\n--> d\n";
    const linted = {
      "a.js": name,
      "a.ts": name,
      "a.tsx": name,
      "a.cjs": name,
      "a.cts": name,
      "b.js": comments,
      "b.ts": comments,
      "b.cts": comments,
    };
    const rejected = {
      "c.mjs": name,
      "c.mts": name,
      "d.mjs": comments,
      "d.mts": comments,
      "e.js": `export {};\nf(await);\n`,
      "e.ts": `export {};\nf(await);\n`,
      "f.js": `export {};\n${comments}`,
      // This is a module because of its `await`, which doesn't parse in a script.
      "g.js": `await f();\n${comments}`,
      "g.ts": `await f();\n${comments}`,
      "h.js": "var await = 1; let x = ;\n",
    };
    const settings = JSON.stringify({ categories: { correctness: "off" }, rules: {} });
    const files = { ...linted, ...rejected };
    const { stdout, exitCode } = await lint({ ".oxlintrc.json": settings, ...files }, [
      "-f",
      "unix",
      ...Object.keys(files),
    ]);
    const reported = stdout.split("\n").flatMap(line => line.match(/^([a-h]\.\w+):\d+:\d+: .* \[Error\]$/)?.[1] ?? []);
    expect([...new Set(reported)].sort()).toEqual(Object.keys(rejected).sort());
    expect(exitCode).toBe(1);
  });

  // Each error is what ESLint reports with espree. At the `<` of the first two, the parser used to recurse until it
  // overflowed the stack.
  test("reports the same error at the same position as espree for broken JavaScript", async () => {
    const cases: Record<string, [code: string, error?: string]> = {
      "a0.js": ["{} while (a)< {}", "1:13: Parsing error: Unexpected token <"],
      "a1.js": ["var arr =< [, ,];", "1:10: Parsing error: Unexpected token <"],
      "a2.js": ["foo(#a)", "1:5: Parsing error: Unexpected token #a"],
      "a3.js": ["import.m\\u0065ta;", "1:1: Parsing error: 'import.meta' must not contain escaped characters"],
      "a4.js": [
        "import.d\\u0065fer('a');",
        "1:8: Parsing error: The only valid meta property for import is 'import.meta'",
      ],
      "a5.cjs": [
        'import { a } om "foo"',
        "1:1: Parsing error: 'import' and 'export' may appear only with 'sourceType: module'",
      ],
      // acorn skips a comment before an attribute's string, and the string can contain a line break.
      "a6.jsx": ['<a b=/* c */"x\ny" />;'],
      "a7.js": ["a = => 1;", "1:5: Parsing error: Unexpected token =>"],
      // A parenthesized `||` or `&&` isn't mixed with `??`, no matter how many parentheses follow it.
      "a8.js": ["(a || b) ?? ((c)); (a && b) ?? [((c))]; f((a || b) ?? !((c)));"],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const settings = `export default [
      { files: ["**/*.js", "**/*.cjs", "**/*.jsx"], rules: {} },
      { files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
    ];`;
    const { stdout, exitCode } = await lint({ "eslint.config.js": settings, ...files }, [
      "-f",
      "unix",
      ...Object.keys(files),
    ]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.includes("Parsing error"))
        .map(line => line.replace(/^.*\/(a\d\.\w+):/, "$1:").replace(" [Error]", "")),
    ).toEqual(Object.entries(cases).flatMap(([name, [, error]]) => (error ? [`${name}:${error}`] : [])));
    expect(exitCode).toBe(1);
  });

  // Each position is what ESLint 10.12.0 reports.
  describe("no-useless-assignment matches ESLint", () => {
    const positions = async (lines: string[]) => {
      const files = {
        "eslint.config.js": config({ "no-useless-assignment": "error" }),
        "a.cjs": lines.join("\n") + "\n",
      };
      const { raw } = await lint(files, ["-f", "unix", "a.cjs"]);
      return [...raw.matchAll(/\ba\.cjs:(\d+:\d+):/g)].map(it => it[1]);
    };

    test("a function's `arguments` is treated as a variable", async () => {
      expect(
        await positions([
          `function a() { arguments = arguments + 1; }`,
          `function b() { arguments = 1; }`,
          `function c() { arguments = 1; d(arguments); arguments = 2; }`,
          `function e() { arguments = 1; arguments = 2; d(arguments); }`,
          `function f() { d(arguments); arguments++; }`,
          `function g() { let h = 1; h = 2; d(h); arguments = arguments + 1; }`,
          `function i() { arguments = 1; return () => arguments; }`,
          `function j() { arguments = 1; return function () { return arguments; }; }`,
        ]),
      ).toEqual(["1:16", "3:45", "4:16", "5:30", "6:20", "6:40"]);
    });

    test("a `var` in a `catch` block writes to the catch parameter with the same name", async () => {
      expect(
        await positions([
          `function a() { try { g(); } catch (e) { h(e); var e = 1; } }`,
          `function b() { try { g(); } catch (e) { h(e); e = 1; } }`,
          `function c() { try { g(); } catch (e) { var e = 1; h(e); } }`,
          `function d() { try { g(); } catch (e) { h(e); var e = 1; } h(e); }`,
          `function f() { var e; try { g(); } catch (e) { h(e); var e = 1; } }`,
          `function i() { try { g(); } catch (e) { var e = 1; var e = 2; h(e); } }`,
          `function j() { try { g(); } catch (e) { { h(e); var e = 1; } } }`,
          `function k() { try { g(); } catch (e) { h(e); for (var e = 1; ; ) break; } }`,
          `function l() { try { g(); } catch (e) { h(e); } var e = 1; h(e); e = 2; }`,
          `function m() { try { g(); } catch ({ e }) { h(e); e = 1; } }`,
        ]),
      ).toEqual(["1:51", "2:47", "4:51", "5:58", "6:45", "7:53", "8:56", "9:66", "10:51"]);
    });

    test("two `var`s in a `catch` block, and a function-level variable with the same name as the catch parameter", async () => {
      expect(
        await positions([
          `try {`,
          `\tthrow new Error();`,
          `} catch (e) {`,
          `\tvar e = 1;`,
          `\t{`,
          `\t\tvar e = 2;`,
          `\t}`,
          `\tassert.equal(e, 2);`,
          `}`,
          `assert.equal(e, undefined);`,
        ]),
      ).toEqual(["4:6"]);
      expect(
        await positions([
          `var e = 0; try { throw x.e; } catch (e) { var e = 7; } assertEquals(0, e);`,
          `let c = 1; c = 2; assertEquals(c);`,
        ]),
      ).toEqual(["2:5"]);
    });
  });

  describe("which files are linted", () => {
    const files = {
      "eslint.config.js": config({ "no-debugger": "error" }),
      "a.js": "debugger;\n",
      "src/b.mjs": "debugger;\n",
      "src/c.cjs": "debugger;\n",
      "src/d.ts": "debugger;\n",
      "src/.hidden/e.js": "debugger;\n",
      "src/deep/f.js": "debugger;\n",
      "node_modules/pkg/g.js": "debugger;\n",
      "readme.md": "debugger;\n",
    };
    const listed = async (args: string[], options?: Options) => {
      const { stdout, exitCode } = await lint(files, ["--list-files", ...args], options);
      return { files: stdout.split("\n").filter(Boolean), exitCode };
    };

    test("the working directory by default", async () => {
      expect(await listed([])).toEqual({
        files: [
          "<dir>/a.js",
          "<dir>/eslint.config.js",
          "<dir>/src/.hidden/e.js",
          "<dir>/src/b.mjs",
          "<dir>/src/c.cjs",
          "<dir>/src/deep/f.js",
        ],
        exitCode: 0,
      });
    });

    test("files, directories and patterns passed as arguments", async () => {
      expect(
        await Promise.all([listed(["a.js", "src/deep"]), listed(["src/*.{mjs,cjs}"]), listed(["**/f.js"])]),
      ).toEqual([
        { files: ["<dir>/a.js", "<dir>/src/deep/f.js"], exitCode: 0 },
        { files: ["<dir>/src/b.mjs", "<dir>/src/c.cjs"], exitCode: 0 },
        { files: ["<dir>/src/deep/f.js"], exitCode: 0 },
      ]);
    });

    test("--ext also lints files with that extension", async () => {
      expect(await listed(["--ext", ".ts", "src/d.ts", "src/deep"])).toEqual({
        files: ["<dir>/src/d.ts", "<dir>/src/deep/f.js"],
        exitCode: 0,
      });
    });

    test("--ignore-pattern excludes directories and files", async () => {
      expect(await listed(["--ignore-pattern", "src/deep/", "--ignore-pattern", "**/*.mjs", "src"])).toEqual({
        files: ["<dir>/src/.hidden/e.js", "<dir>/src/c.cjs"],
        exitCode: 0,
      });
    });

    test("only the subdirectory when run from one, with the config in a parent directory", async () => {
      expect(await listed([], { cwd: "src/deep" })).toEqual({ files: ["<dir>/src/deep/f.js"], exitCode: 0 });
    });

    // Same as `bun fmt` and Prettier. ESLint 10.12.0 exits with code 2 for these arguments. oxlint 1.87.0 ignores them.
    describe.each([
      ["no config", {}],
      ["eslint.config.js", { "eslint.config.js": config({ "no-var": "error" }) }],
      [".oxlintrc.json", { ".oxlintrc.json": "{}\n" }],
    ])("an argument that starts with ! excludes files: %s", (name, project) => {
      const code = "var  a = 1;\n";
      const files = {
        ...project,
        "src/f.js": code,
        "src/g.js": code,
        "src/deep/h.js": code,
        "other/o.js": code,
        "top.js": code,
      };
      const listed = async (...args: string[]) => {
        const { stdout, stderr, exitCode } = await lint(files, ["--list-files", ...args], { mayFail: true });
        return { files: stdout.split("\n").filter(Boolean), stderr: stderr.split("\n")[0], exitCode };
      };

      test.each([
        [
          ["src", "!src/f.js"],
          ["<dir>/src/deep/h.js", "<dir>/src/g.js"],
        ],
        [
          ["!src/f.js", "src"],
          ["<dir>/src/deep/h.js", "<dir>/src/g.js"],
        ],
        [["src/*.js", "!src/f.js"], ["<dir>/src/g.js"]],
        [
          ["src", "!src/deep"],
          ["<dir>/src/f.js", "<dir>/src/g.js"],
        ],
        [["src", "!**/h.js", "!./src/g.js"], ["<dir>/src/f.js"]],
        [
          ["src", "top.js", "!nothing.js"],
          ["<dir>/src/deep/h.js", "<dir>/src/f.js", "<dir>/src/g.js", "<dir>/top.js"],
        ],
        // A `!` that isn't at the start of the argument opens an extglob group.
        [["src/!(f).js"], ["<dir>/src/g.js"]],
      ])("%j", async (args, expected) => {
        expect(await listed(...args)).toEqual({ files: expected, stderr: "", exitCode: 0 });
      });

      test.skipIf(name === ".oxlintrc.json")("exits with code 2 when the arguments don't select any file", async () => {
        expect(
          await Promise.all([listed("!top.js"), listed("top.js", "!top.js"), listed("src/*.js", "!src/*")]),
        ).toEqual([
          { files: [], stderr: 'error: No files matching the pattern "!top.js" were found.', exitCode: 2 },
          {
            files: [],
            stderr:
              'error: You are linting "top.js", but all of the files matching the glob pattern "top.js" are ignored.',
            exitCode: 2,
          },
          {
            files: [],
            stderr:
              'error: You are linting "src/*.js", but all of the files matching the glob pattern "src/*.js" are ignored.',
            exitCode: 2,
          },
        ]);
      });

      // Same as oxfmt.
      test.skipIf(name !== ".oxlintrc.json")(
        "with no other argument, lints the rest of the working directory",
        async () => {
          expect(await listed("!top.js")).toEqual({
            files: ["<dir>/other/o.js", "<dir>/src/deep/h.js", "<dir>/src/f.js", "<dir>/src/g.js"],
            stderr: "",
            exitCode: 0,
          });
        },
      );

      test("--fix only writes to the selected files", async () => {
        const reads = ["src/f.js", "src/g.js", "src/deep/h.js", "other/o.js", "top.js"];
        const result = await lint(files, ["--fix", "--rule", "no-var: error", "src", "!src/f.js"], { reads });
        expect(reads.filter(name => result.files[name] !== code)).toEqual(["src/g.js", "src/deep/h.js"]);
      });
    });

    test.skipIf(isWindows)("a named pipe whose name ends in .js is skipped", async () => {
      const { stdout, exitCode } = await lint({ "eslint.config.js": basic, "a.js": bad }, ["-f", "unix", "."], {
        before: dir => expect(Bun.spawnSync(["mkfifo", join(dir, "pipe.js")]).exitCode).toBe(0),
      });
      expect(stdout).toContain("<dir>/a.js:1:1: ");
      expect(stdout).not.toContain("pipe.js");
      expect(exitCode).toBe(1);
    });

    // Opening a pipe like this blocks until a writer opens it.
    test.skipIf(isWindows).each([".gitignore", ".git/info/exclude", ".eslintignore", "package.json"])(
      "doesn't hang when %s is a link to a named pipe without a writer",
      async name => {
        const { raw } = await lint({ "project/a.js": bad, "project/.git/info/a": "" }, ["-f", "json", "."], {
          cwd: "project",
          before: dir => {
            expect(Bun.spawnSync(["mkfifo", join(dir, "pipe")]).exitCode).toBe(0);
            symlinkSync(join(dir, "pipe"), join(dir, "project", name));
          },
        });
        expect(raw).toContain("a.js");
      },
    );

    describe.skipIf(isWindows)("a named pipe passed to a flag", () => {
      const makePipes = (dir: string) =>
        expect(Bun.spawnSync(["mkfifo", join(dir, "pipe"), join(dir, "pipe.json")]).exitCode).toBe(0);

      // Reading the pipe as empty would silently disable the ignore list, so it's an error. `bun lint` doesn't block
      // waiting for a writer either.
      describe.each([
        ["no config", {}],
        ["eslint.config.js", { "eslint.config.js": basic }],
        [".oxlintrc.json", { ".oxlintrc.json": "{}\n" }],
        [".eslintrc.json", { ".eslintrc.json": "{}\n" }],
      ])("without a writer is an error, with %s", (_, config: Record<string, string>) => {
        test.each([
          [["--ignore-path", "pipe"], "pipe"],
          [["--ignore-path=./pipe"], "./pipe"],
          [["--config", "pipe.json"], "pipe.json"],
          [["-c", "pipe.json"], "pipe.json"],
          [["--config=pipe"], "pipe"],
        ])("%j", async (flags, name) => {
          const result = await lint({ ...config, "a.js": bad }, ["--fix", ...flags, "."], {
            before: makePipes,
            reads: ["a.js"],
            mayFail: true,
          });
          expect(result.stderr).toBe(`error: cannot read ${name}: nothing is writing to this pipe`);
          expect(result.raw).toBe("");
          expect(result.files).toEqual({ "a.js": bad });
          expect(result.exitCode).toBe(2);
        });
      });

      test("a pipe set as ignorePath in bunfig.toml is still read as empty", async () => {
        const files = { "bunfig.toml": '[lint]\nignorePath = "pipe"\n', "a.js": bad };
        const { stdout, exitCode } = await lint(files, ["-f", "unix", "."], { before: makePipes });
        expect(stdout).toContain("<dir>/a.js:2:15: ");
        expect(exitCode).toBe(1);
      });

      // `--ignore-path <(true)`
      test("a pipe whose writer closes it without writing is read as an empty file", async () => {
        using dir = tempDir("bun-lint", { "a.js": bad });
        await using proc = spawn({
          cmd: ["sh", "-c", ': | "$0" "$@"', ...command, "-f", "unix", "--ignore-path", "/dev/stdin", "."],
          env,
          cwd: String(dir),
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(stderr).not.toContain("cannot read");
        expect(stdout).toContain("a.js:2:15: ");
        expect(exitCode).toBe(1);
      });

      /** Runs `bun lint` with `args` in a directory containing `files` while writing `text` to the pipe `name`. */
      async function lintWhileWriting(files: Record<string, string>, args: string[], name: string, text: string) {
        using dir = tempDir("bun-lint", files);
        makePipes(String(dir));
        // With a reader open, opening the pipe for writing doesn't block, and written data stays buffered.
        const reader = openSync(join(String(dir), name), constants.O_RDONLY | constants.O_NONBLOCK);
        const writer = openSync(join(String(dir), name), constants.O_WRONLY);
        try {
          const stdio = { stdin: "ignore", stdout: "pipe", stderr: "pipe" } as const;
          await using proc = spawn({ cmd: [...command, ...args], env, cwd: String(dir), ...stdio });
          writeSync(writer, text);
          closeSync(writer);
          const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
          return { stdout, exitCode };
        } finally {
          closeSync(reader);
        }
      }

      // A pipe can only be read once, but the ignore list is needed for every directory that is searched.
      test.each([
        ["no config", {}, 1],
        [".oxlintrc.json", { ".oxlintrc.json": "{}\n" }, 0],
        [".eslintrc.json", { ".eslintrc.json": '{ "rules": { "no-debugger": "error" } }\n' }, 1],
      ])("--ignore-path reads patterns written to the pipe, with %s", async (_, config, exitCode) => {
        const files = { ...config, "src/a.js": bad, "src/b.js": bad, "lib/a.js": bad, "lib/b.js": bad };
        const args = ["-f", "unix", "--ignore-path", "pipe", "src", "lib"];
        const result = await lintWhileWriting(files, args, "pipe", "a.js\n");
        expect(result.stdout.match(/(?:src|lib)\/[ab]\.js:2:15/g)).toEqual(["lib/b.js:2:15", "src/b.js:2:15"]);
        expect(result.exitCode).toBe(exitCode);
      });

      // Detecting whether the config is oxlint's or ESLint's also reads the file, and a pipe can only be read once.
      test.each([
        ["oxlint", '{ "rules": { "no-debugger": "off", "eqeqeq": "error" } }\n'],
        ["ESLint 8", '{ "root": true, "rules": { "eqeqeq": "error" } }\n'],
      ])("--config reads a config written to the pipe, for %s", async (_, text) => {
        const args = ["-f", "unix", "--config", "pipe.json", "a.js"];
        const result = await lintWhileWriting({ "a.js": bad }, args, "pipe.json", text);
        expect(result.stdout.match(/a\.js:\d+:\d+: .+/g)).toEqual([expect.stringContaining("eqeqeq")]);
        expect(result.exitCode).toBe(1);
      });
    });

    // git stores a link to `/dev/zero` as is, so a repository can contain one.
    test.skipIf(isWindows).each([
      ["eslint.config.js", basic],
      [".oxlintrc.json", "{}"],
    ])("a link to a device whose name ends in .js is skipped: %s", async (name, text) => {
      const { raw } = await lint({ [name]: text, "a.js": bad }, ["-f", "json", "."], {
        before: dir => symlinkSync("/dev/null", join(dir, "device.js")),
      });
      expect(raw).toContain("a.js");
      expect(raw).not.toContain("device.js");
    });

    // The file is sparse, so it takes no disk space. Node says "Cannot create a string longer than 0x1fffffe8
    // characters".
    test("a file too large for a JavaScript string isn't read, and the run fails with EFBIG", async () => {
      const { stderr, exitCode } = await lint({ "eslint.config.js": basic, "a.js": "", "b.js": bad }, ["."], {
        before: dir => truncateSync(join(dir, "a.js"), 2 ** 29),
        mayFail: true,
      });
      expect(stderr).toContain("Cannot read <dir>/a.js: EFBIG: ");
      expect(exitCode).toBe(2);
    });

    test("a link to a file is linted, a link to a directory is not followed", async () => {
      const before = (dir: string) => {
        symlinkSync(join("..", "..", "a.js"), join(dir, "src/deep/link.js"), "file");
        symlinkSync("deep", join(dir, "src/linked"), "dir");
      };
      expect(await listed(["src/deep", "src/linked/.."], { before })).toEqual({
        files: [
          "<dir>/src/.hidden/e.js",
          "<dir>/src/b.mjs",
          "<dir>/src/c.cjs",
          "<dir>/src/deep/f.js",
          "<dir>/src/deep/link.js",
        ],
        exitCode: 0,
      });
    });

    // Creating a junction doesn't need a privilege on Windows. On other systems it's an ordinary symlink.
    test("a link to a directory isn't followed on Windows either", async () => {
      const before = (dir: string) => symlinkSync(join(dir, "src", "deep"), join(dir, "src", "linked"), "junction");
      expect(await listed(["src"], { before })).toEqual({
        files: ["<dir>/src/.hidden/e.js", "<dir>/src/b.mjs", "<dir>/src/c.cjs", "<dir>/src/deep/f.js"],
        exitCode: 0,
      });
    });

    // Every snapshot above has `\\` replaced with `/`, so none of them would catch this.
    test("paths are printed with the platform's separator", async () => {
      const inDirectory = async (args: string[]) => {
        let root = "";
        const { raw } = await lint(files, args, { before: dir => void (root = dir) });
        return { raw, root, file: join(root, "src", "deep", "f.js") };
      };
      const [json, unix, stylish, list] = await Promise.all([
        inDirectory(["-f", "json-with-metadata", "src/deep"]),
        inDirectory(["-f", "unix", "src/deep"]),
        inDirectory(["src/deep"]),
        inDirectory(["--list-files", "src/deep"]),
      ]);
      const { results, metadata } = JSON.parse(json.raw);
      expect(results.map((it: { filePath: string }) => it.filePath)).toEqual([json.file]);
      expect(metadata.cwd).toBe(json.root);
      expect(unix.raw).toStartWith(`${unix.file}:1:1: `);
      expect(stylish.raw).toStartWith(`\n${stylish.file}\n`);
      expect(list.raw).toBe(`${list.file}\n`);
    });

    test.skipIf(!hasRunner)("path helpers match node:path, including win32 paths on every platform", async () => {
      // Don't run in a directory whose `package.json` has a `lint` script.
      using dir = tempDir("bun-lint", {});
      const cases = {
        windows: {
          resolve: [
            ["C:/proj", "."],
            ["C:/", "."],
            ["C:/proj", ".."],
            ["C:/proj", "../.."],
            ["C:/proj", "src/../a.js"],
            ["C:/proj", "D:/x"],
            ["C:/proj", "/src/a.js"],
            ["C:/proj", "C:src/a.js"],
            ["C:/proj", "c:src"],
            ["//server/share/proj", "."],
            ["//server/share/proj", "../.."],
            ["//server/share/", "a.js"],
            ["//server/share/proj", "/a.js"],
            ["C:/proj", "//server/share"],
            ["C:/proj", "//server//share/a"],
            ["C:/proj", "//server"],
            ["C:/proj", "//?/C:/a"],
          ],
          relative: [
            ["c:/proj", "C:/proj/a.js"],
            ["C:/Proj/Src", "c:/proj/lib/x.js"],
            ["C:/proj", "C:/proj"],
            ["C:/proj", "C:/project/a.js"],
            ["C:/proj", "D:/x/a.js"],
            ["C:/", "C:/a.js"],
            ["//server/share/a", "//SERVER/share/b/c.js"],
            ["//server/share/", "//server/share/a.js"],
            ["//server/share/a", "//server/other/a"],
            ["//server/share/a", "//other/share/a"],
          ],
          dirname: [["C:/a/b"], ["C:/a"], ["C:/"], ["//server/share/a"], ["//server/share/"]],
          normalize: [["C:/a/../b/./c/"], ["C:/.."], ["//server/share/a/.."], ["C:a/.."]],
          join: [
            ["C:/a", "../b"],
            ["C:/a/", "/b/"],
            ["//server/share", "a"],
            ["C:/", ""],
          ],
          namespaced: [
            ["C:/a/b"],
            ["C:\\a\\b"],
            ["C:/"],
            ["C:/a/../b/./c"],
            ["//server/share/a"],
            ["//server/share/"],
            ["\\\\?\\C:\\a"],
          ],
        },
        posix: {
          resolve: [
            ["/proj", "../a"],
            ["/", "."],
            ["/proj", "C:/x"],
            ["/proj", "//server/share"],
            ["/proj", "/a/./b/.."],
          ],
          relative: [
            ["/Proj", "/proj/a.js"],
            ["/proj", "/proj/a.js"],
            ["/", "/a.js"],
            ["/a/b", "/a/c/d"],
            ["/a", "/a"],
          ],
          dirname: [["/a/b"], ["/a"], ["/"]],
          normalize: [["/a/../b/./c/"], ["a//b/.."], ["./a"], ["../../a/.."], [""]],
          join: [
            ["/a", "../b"],
            ["a", "b/"],
            ["", ""],
            ["pkg", "./x/../y"],
          ],
        },
      };
      for (const [style, path] of [
        ["windows", win32],
        ["posix", posix],
      ] as const) {
        const all = Object.entries(cases[style]).flatMap(([name, list]) => list.map(([a, b = "."]) => [name, a, b]));
        const expected = all.map(([name, a, b]) => {
          if (name === "namespaced") return path.toNamespacedPath(a);
          if (name === "normalize") return path.normalize(a).replaceAll("\\", "/");
          const answer = name === "dirname" ? path.dirname(a) : path[name as "resolve" | "relative" | "join"](a, b);
          return answer.replaceAll("\\", "/");
        });
        const { stdout, exitCode } = await run(String(dir), ["--run-path-tests", style, ...all.flat()]);
        const answers = stdout.split("\n").slice(0, -1);
        expect(all.map((it, i) => [...it, answers[i]])).toEqual(all.map((it, i) => [...it, expected[i]]));
        expect(exitCode).toBe(0);
      }
      // A path on another drive that isn't absolute (`D:a`) is resolved against the process's working directory.
      const script = `console.log(require("node:path").win32.resolve("C:/proj", "D:a").replaceAll("\\\\", "/"))`;
      const fromNode = Bun.spawnSync({ cmd: [bunExe(), "-e", script], cwd: String(dir), env });
      const onOtherDrive = await run(String(dir), ["--run-path-tests", "windows", "resolve", "C:/proj", "D:a"]);
      expect(onOtherDrive.stdout).toBe(fromNode.stdout.toString());
      const inside = ["c:/proj", "C:/PROJ/a.js", "C:/proj", "C:/project/a.js", "C:/", "c:/a.js"].flatMap((it, i) =>
        i % 2 ? [it] : ["inside", it],
      );
      const [onWindows, onPosix] = await Promise.all([
        run(String(dir), ["--run-path-tests", "windows", ...inside]),
        run(String(dir), ["--run-path-tests", "posix", "inside", "/proj", "/PROJ/a.js", "inside", "/", "/a.js"]),
      ]);
      expect(onWindows.lines).toEqual(["inside: a.js", "outside", "inside: a.js"]);
      expect(onPosix.lines).toEqual(["outside", "inside: a.js"]);
    });

    test("an argument that matches nothing fails with 2", async () => {
      const { raw, stderr, exitCode } = await lint(files, ["nothing.js"]);
      expect(raw).toBe("");
      expect(stderr).toMatchInlineSnapshot(`
        "error: No files matching the pattern "nothing.js" were found.
        Please check for typing mistakes in the pattern."
      `);
      expect(exitCode).toBe(2);
    });

    test("--no-error-on-unmatched-pattern exits with 0 if an argument matches nothing", async () => {
      const { exitCode } = await lint(files, ["--no-error-on-unmatched-pattern", "nothing.js", "nothing/**"]);
      expect(exitCode).toBe(0);
    });

    test("a pattern whose matches are all ignored fails with 2", async () => {
      const { stderr, exitCode } = await lint(files, ["node_modules/**/*.js"]);
      expect(stderr).toContain('all of the files matching the glob pattern "node_modules/**/*.js" are ignored');
      expect(exitCode).toBe(2);
    });

    test("warns about a file passed as an argument that isn't linted", async () => {
      const { stdout, exitCode } = await lint(files, ["src/d.ts", "node_modules/pkg/g.js"]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/node_modules/pkg/g.js
          0:0  warning  File ignored by default because it is located under the node_modules directory. Use ignore pattern "!**/node_modules/" to disable file ignore settings or use "--no-warn-ignored" to suppress this warning

        <dir>/src/d.ts
          0:0  warning  File ignored because no matching configuration was supplied

        ✖ 2 problems (0 errors, 2 warnings)"
      `);
      expect(exitCode).toBe(0);
    });

    test("--no-warn-ignored hides the warning about an ignored file", async () => {
      const { raw, exitCode } = await lint(files, ["--no-warn-ignored", "src/d.ts"]);
      expect(raw).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  describe("config", () => {
    test("applies global ignores and `files`, and --no-ignore lints ignored files", async () => {
      const files = {
        "eslint.config.js": `export default [{ ignores: ["dist/"] }, { files: ["**/*.ts"], rules: { "no-debugger": "error" } }];`,
        "a.ts": "debugger;\n",
        "a.js": "debugger;\n",
        "dist/b.ts": "debugger;\n",
      };
      const [plain, all] = await Promise.all([lint(files, ["-f", "unix"]), lint(files, ["-f", "unix", "--no-ignore"])]);
      expect(plain.stdout).toMatchInlineSnapshot(`
        "<dir>/a.ts:1:1: Unexpected 'debugger' statement. [Error/no-debugger]

        1 problem"
      `);
      expect(all.stdout).toMatchInlineSnapshot(`
        "<dir>/a.ts:1:1: Unexpected 'debugger' statement. [Error/no-debugger]
        <dir>/dist/b.ts:1:1: Unexpected 'debugger' statement. [Error/no-debugger]

        2 problems"
      `);
    });

    test("the nearest config file is used", async () => {
      const { stdout } = await lint(
        {
          "eslint.config.js": config({ "no-debugger": "error" }),
          "a.js": "debugger; if (a == b) {}\n",
          "packages/p/eslint.config.mjs": config({ eqeqeq: "warn" }),
          "packages/p/b.js": "debugger; if (a == b) {}\n",
          "packages/p/src/c.js": "debugger; if (a == b) {}\n",
        },
        ["-f", "unix"],
      );
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]
        <dir>/packages/p/b.js:1:17: Expected '===' and instead saw '=='. [Warning/eqeqeq]
        <dir>/packages/p/src/c.js:1:17: Expected '===' and instead saw '=='. [Warning/eqeqeq]

        3 problems"
      `);
    });

    test("-c replaces every other config file", async () => {
      const { stdout } = await lint(
        {
          "eslint.config.js": config({ "no-debugger": "error" }),
          "other.config.js": config({ eqeqeq: "error" }),
          "a.js": "debugger; if (a == b) {}\n",
          "p/eslint.config.js": config({ "no-debugger": "error" }),
          "p/b.js": "debugger; if (a == b) {}\n",
        },
        ["-f", "unix", "-c", "other.config.js"],
      );
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:17: Expected '===' and instead saw '=='. [Error/eqeqeq]
        <dir>/p/b.js:1:17: Expected '===' and instead saw '=='. [Error/eqeqeq]

        2 problems"
      `);
    });

    test("loads a config file written in TypeScript or CommonJS, or one that exports a promise", async () => {
      const results = await Promise.all([
        lint(
          {
            "eslint.config.ts": `const severity: "error" = "error";\nexport default [{ rules: { "no-debugger": severity } }];`,
            "a.js": "debugger;\n",
          },
          ["-f", "unix"],
        ),
        lint(
          { "eslint.config.cjs": `module.exports = [{ rules: { "no-debugger": "error" } }];`, "a.js": "debugger;\n" },
          ["-f", "unix"],
        ),
        lint(
          {
            "eslint.config.mjs": `export default Promise.resolve({ rules: { "no-debugger": "error" } });`,
            "a.js": "debugger;\n",
          },
          ["-f", "unix"],
        ),
      ]);
      for (const { stdout, exitCode } of results) {
        expect(stdout).toBe("<dir>/a.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]\n\n1 problem");
        expect(exitCode).toBe(1);
      }
    });

    test("a config file that throws fails with 2", async () => {
      const { raw, stderr, exitCode } = await lint(
        { "eslint.config.js": `throw new Error("not today");`, "a.js": "" },
        [],
      );
      expect(raw).toBe("");
      expect(stderr).toContain("Cannot load the configuration file");
      expect(stderr).toContain("not today");
      expect(exitCode).toBe(2);
    });

    test("invalid rule options fail with 2", async () => {
      const { raw, stderr, exitCode } = await lint(
        { "eslint.config.js": config({ eqeqeq: ["error", "sometimes"] }), "a.js": "" },
        [],
      );
      expect(raw).toBe("");
      expect(stderr).toContain('Key "rules": Key "eqeqeq"');
      expect(exitCode).toBe(2);
    });

    test(
      "a plugin's rules run, and their fixes are applied",
      async () => {
        const files = {
          "eslint.config.js": `
          const noFoo = {
            meta: { type: "problem", fixable: "code", messages: { foo: "No {{name}}." } },
            create: context => ({
              Identifier(node) {
                if (node.name === "foo") context.report({ node, messageId: "foo", data: node, fix: fixer => fixer.replaceText(node, "bar") });
              },
            }),
          };
          export default [{ files: ["a.js"], plugins: { example: { rules: { "no-foo": noFoo } } }, rules: { "example/no-foo": "error", "no-debugger": "warn" } }];`,
          "a.js": "debugger;\nfoo();\n",
        };
        const [plain, fixed] = await Promise.all([
          lint(files, ["-f", "unix", "a.js"]),
          lint(files, ["--fix", "a.js"], { reads: ["a.js"] }),
        ]);
        expect(plain.stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:1: Unexpected 'debugger' statement. [Warning/no-debugger]
        <dir>/a.js:2:1: No foo. [Error/example/no-foo]

        2 problems"
      `);
        expect(plain.exitCode).toBe(1);
        expect(fixed.files).toEqual({ "a.js": "debugger;\nbar();\n" });
        expect(fixed.exitCode).toBe(0);
        // A debug build takes seconds to start the engine that the rules run in.
      },
      isDebug || isASAN ? 120_000 : 30_000,
    );

    test("--rule and --global apply, and --no-config-lookup ignores the config file", async () => {
      const { stdout } = await lint(
        { "eslint.config.js": config({ "no-debugger": "error" }), "a.js": "debugger; a = b; c = a == 1;\n" },
        [
          "-f",
          "unix",
          "--no-config-lookup",
          "--rule",
          "no-undef: error",
          "--rule",
          "yoda: [warn, always]",
          "--global",
          "a:true,b",
        ],
      );
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:18: 'c' is not defined. [Error/no-undef]
        <dir>/a.js:1:22: Expected literal to be on the left side of ==. [Warning/yoda]

        2 problems"
      `);
    });

    test("--print-config prints a file's resolved config, or `undefined` if no config applies to it", async () => {
      const files = { "eslint.config.js": config({ eqeqeq: ["error", "smart"], "no-debugger": "off" }), "a.js": "" };
      const [known, unknown] = await Promise.all([
        lint(files, ["--print-config", "a.js"]),
        lint(files, ["--print-config", "a.css"]),
      ]);
      expect(JSON.parse(known.raw)).toMatchObject({
        rules: { eqeqeq: [2, "smart"], "no-debugger": [0] },
        language: "@/js",
        languageOptions: { sourceType: "module" },
      });
      expect(unknown.raw).toBe("undefined\n");
    });

    test.each([[["--print-config"]], [["--print-config", "--fix"]]])("%j without a file is an error", async flags => {
      const files = { "eslint.config.js": config({ eqeqeq: "error" }), "a.js": "" };
      const { raw, stderr, exitCode } = await lint(files, flags, { mayFail: true });
      expect({ raw, stderr: stderr.split("\n")[0], exitCode }).toEqual({
        raw: "",
        stderr: "error: Value for 'print-config' of type 'path' required.",
        exitCode: 2,
      });
    });

    test("applies categories, overrides and ignorePatterns from .oxlintrc.json, plus .gitignore and -D", async () => {
      const { stdout, exitCode } = await lint(
        {
          ".oxlintrc.json": `{
            // Comments are allowed.
            "categories": { "correctness": "off" },
            "rules": { "no-debugger": "error", "react/jsx-key": "error" },
            "ignorePatterns": ["generated/"],
            "overrides": [{ "files": ["*.test.ts"], "rules": { "no-debugger": "off", "typescript/no-explicit-any": "warn" } }],
          }`,
          ".gitignore": "ignored.js\n",
          "a.ts": "debugger; if (a == b) {}\n",
          "a.test.ts": "debugger; export const a: any = 1;\n",
          "ignored.js": "debugger;\n",
          "generated/b.js": "debugger;\n",
        },
        ["-f", "unix", "-D", "eqeqeq"],
      );
      expect(stdout).toMatchInlineSnapshot(`
        "a.test.ts:1:27: Unexpected \`any\`. Specify a different type. [Warning/typescript(no-explicit-any)]
        a.ts:1:1: \`debugger\` statement is not allowed [Error/eslint(no-debugger)]
        a.ts:1:17: Expected === and instead saw == [Error/eslint(eqeqeq)]

        3 problems"
      `);
      expect(exitCode).toBe(1);
    });

    // The tests of "like oxlint, with an .oxlintrc.json" are in lint-oxlintrc.test.ts, because a test file has three
    // minutes on CI.

    test("reads .eslintrc.json, with its env and overrides", async () => {
      const { stdout } = await lint(
        {
          ".eslintrc.json": `{ "root": true, "env": { "node": true }, "rules": { "no-undef": "error" }, "overrides": [{ "files": ["*.test.js"], "globals": { "test": "readonly" } }] }`,
          "a.js": "process.exit(test);\n",
          "a.test.js": "process.exit(test);\n",
        },
        ["-f", "unix"],
      );
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:14: 'test' is not defined. [Error/no-undef]

        1 problem"
      `);
    });
  });

  test("no-useless-assignment: a class declaration's name is one variable outside the class and another inside it", async () => {
    // The expected reports are from ESLint 10.12.0.
    const cases: [string, string[]][] = [
      ["(v0 = v0); class v0 extends (function () { return v0; }) { }", ["1:2"]],
      ["const v1 = (() => (v3)); class v3 extends [({ k: [(v3 = v3)] })] { }", ["1:52"]],
      ["class v4 extends v4 { static p = v4; } let [[v5 = (v4 = v4)]] = (0);", ["1:52"]],
      ["function v6() { v7; class v7 extends ([v7] = (0)) { } }", []],
      ["({ v8 } = v8); class v8 extends v8 { }", ["1:4"]],
      ["let [q = v9] = 0; class v9 extends (v9 = 0) { }", []],
      ["let r = v10; class v10 extends (v10 = 0) { }", []],
      ["class a extends (a = 0) { } g(a);", []],
      ["class a { m() { return a; } } a = 0;", []],
      ["class a { m() { return a; } } a = 0; g(a);", []],
      ["class a { static p = (a = 0); } g(a);", []],
      ["class a { m() { a = 0; } } g(a);", []],
    ];
    const files: Record<string, string> = {
      "eslint.config.js": `export default [{ languageOptions: { sourceType: "script" }, rules: { "no-useless-assignment": "error" } }];\n`,
    };
    cases.forEach(([code], i) => (files[`c${i}.cjs`] = code + "\n"));
    const { raw } = await lint(files, ["-f", "json", "*.cjs"]);
    const reported = Object.fromEntries(
      JSON.parse(raw).map((it: any) => [
        it.filePath.replace(/^.*[\\/]/, ""),
        it.messages.map((it: any) => `${it.line}:${it.column}`),
      ]),
    );
    expect(reported).toEqual(Object.fromEntries(cases.map(([, positions], i) => [`c${i}.cjs`, positions])));
  });

  describe("comments", () => {
    const files = {
      "eslint.config.js": config({ "no-debugger": "error" }),
      "a.js":
        "// eslint-disable-next-line no-debugger -- on purpose\ndebugger;\n// eslint-disable-next-line no-debugger\nexport {};\n",
    };

    test("eslint-disable works, and an unused disable comment gets a warning", async () => {
      const { stdout, exitCode } = await lint(files, ["-f", "unix"]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:3:1: Unused eslint-disable directive (no problems were reported from 'no-debugger'). [Warning]

        1 problem"
      `);
      expect(exitCode).toBe(0);
    });

    test("--no-inline-config ignores disable comments", async () => {
      const { stdout, exitCode } = await lint(files, ["-f", "unix", "--no-inline-config"]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:2:1: Unexpected 'debugger' statement. [Error/no-debugger]

        1 problem"
      `);
      expect(exitCode).toBe(1);
    });

    test("--report-unused-disable-directives-severity sets the severity of an unused disable comment", async () => {
      const [off, error] = await Promise.all([
        lint(files, ["--report-unused-disable-directives-severity", "off"]),
        lint(files, ["--report-unused-disable-directives-severity", "error"]),
      ]);
      expect({ off: off.exitCode, error: error.exitCode }).toEqual({ off: 0, error: 1 });
      expect(off.raw).toBe("");
    });

    // The parser for the comment stops when the stack runs out, and how deep that is depends on the build and the OS,
    // so this tries many depths. A value nested a little less deeply than that limit used to overflow the stack.
    test("an `eslint` comment nested about as deep as the stack allows is reported as one error", async () => {
      const files: Record<string, string> = { ".eslintrc.json": '{ "root": true }' };
      for (let depth = 1_000; depth < 30_000; depth = Math.ceil(depth * 1.025)) {
        const arrays = "[".repeat(depth) + "]".repeat(depth);
        const objects = `${'{"a":'.repeat(depth)}1${"}".repeat(depth)}`;
        files[`arrays-${depth}.js`] = `/* eslint no-restricted-syntax: [error, ${arrays}] */\n`;
        files[`objects-${depth}.js`] = `/* eslint "no-restricted-syntax": ["error", ${objects}] */\n`;
      }
      const { raw, exitCode } = await lint(files, ["-f", "json"]);
      expect(exitCode).toBe(1);
      const results: { errorCount: number }[] = JSON.parse(raw);
      expect(results.map(it => it.errorCount)).toEqual(Array(Object.keys(files).length - 1).fill(1));
    });
  });

  // The parser stops when the stack runs out. The code that builds the no-unused-vars suggestion used to walk out
  // through the pattern with one call per level and larger frames, so the stack overflowed a little before that depth.
  test("a pattern nested about as deep as the stack allows is either rejected or reported by no-unused-vars", async () => {
    const config = { root: true, parserOptions: { ecmaVersion: 2018 }, rules: { "no-unused-vars": "error" } };
    const files: Record<string, string> = { ".eslintrc.json": JSON.stringify(config) };
    for (let depth = 1_000; depth < 45_000; depth = Math.ceil(depth * 1.04)) {
      files[`arrays-${depth}.js`] = `let ${"[".repeat(depth)}a${"]".repeat(depth)} = x;\n`;
      files[`objects-${depth}.js`] = `let ${"{a:".repeat(depth)}b${"}".repeat(depth)} = x;\n`;
      files[`rest-${depth}.js`] = `let ${"[...".repeat(depth)}a${"]".repeat(depth)} = x;\n`;
    }
    const { raw, exitCode } = await lint(files, ["-f", "json"]);
    expect(exitCode).toBe(1);
    const results: { messages: { ruleId: string | null }[] }[] = JSON.parse(raw);
    const rules = results.map(it => it.messages.map(it => it.ruleId ?? "refused").join());
    expect(rules).toContain("no-unused-vars");
    expect(rules.filter(it => it !== "refused")).toEqual(
      rules.flatMap(it => (it === "refused" ? [] : "no-unused-vars")),
    );
    expect(rules).toHaveLength(Object.keys(files).length - 1);
  });

  // A fix often contains its node's text, so the size of nested nodes' fixes is quadratic in the depth, which is a
  // gigabyte here. A format that only counts the fixable problems doesn't keep any of that text.
  test("the fixes of 45,000 nested nodes are only counted, not kept in memory", async () => {
    using dir = tempDir("bun-lint-nested-fixes", {
      ".eslintrc.json": JSON.stringify({ root: true, rules: { "no-extra-boolean-cast": "error" } }),
      "a.js": `x = ${"!".repeat(45_000)}a;\n`,
    });
    // Started by a process of its own: on Linux a child's peak RSS starts at its parent's peak, which for this test
    // file is whatever it has run so far.
    const { stdout, exitCode, maxRSS } = await runCommandMaxRSS({
      cmd: [...command, "--threads", "1", "a.js"],
      cwd: String(dir),
      env: withoutAsanQuarantine(env),
    });
    // Where the stack is smaller or the frames are larger, the file is rejected instead.
    if (!stdout.includes("The code is nested too deeply")) {
      expect(stdout).toContain(" errors and 0 warnings potentially fixable with the `--fix` option.");
    }
    expect(exitCode).toBe(1);
    expect(maxRSS).toBeLessThan((isASAN || isDebug ? 800 : 600) * 1024 * 1024);
  });

  // The matcher for `include` patterns used to recurse for each `**`, and to try every number of directories for each
  // of them in turn. That overflowed the stack, and took time exponential in the number of `**`.
  test.each([
    ["200,000 in a row", [`${"**/".repeat(200_000)}*.ts`], "a.ts"],
    ["16 that match nothing, 34 directories", [`${"**/a/".repeat(16)}b.ts`, "**/*.ts"], `${"a/".repeat(34)}a.ts`],
  ])("handles many `**` in a tsconfig.json's `include`: %s", async (_, include, file) => {
    const rules = { "typescript/no-floating-promises": "error" };
    const files = {
      ".oxlintrc.json": JSON.stringify({ plugins: ["typescript"], categories: { correctness: "off" }, rules }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include }),
      [file]: "async function f() {}\nf();\nexport {};\n",
    };
    const { raw, exitCode } = await lint(files, ["--type-aware", "-f", "unix", file]);
    expect(raw).toContain(`${file}:2:1: `);
    expect(exitCode).toBe(1);
  });

  // Every enclosing function used to ask whether each function inside it is context-sensitive, and each time that
  // walked down to the innermost one. That's cubic in the number of functions, and took 25 s.
  test.skipIf(isDebug || isASAN).each([
    ["arrows", "(a: number) => ", ""],
    ["functions", "function (a: number) { return ", " }"],
  ])("handles 2,000 nested %s with --type-aware", async (_, open, close) => {
    const rules = { "typescript/no-floating-promises": "error" };
    const files = {
      ".oxlintrc.json": JSON.stringify({ plugins: ["typescript"], categories: { correctness: "off" }, rules }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] } }),
      "a.ts": `export const g = ${open.repeat(2_000)}0${close.repeat(2_000)};\nasync function f() {}\nf();\n`,
    };
    const { raw, exitCode } = await lint(files, ["--type-aware", "-f", "unix", "a.ts"]);
    expect(raw).toContain("a.ts:3:1: ");
    expect(exitCode).toBe(1);
  });

  // The tsconfig.json reader used to recurse for each extended file, on the main thread.
  test("follows a chain of 5,000 `extends` from a tsconfig.json", async () => {
    const rules = { "typescript/no-floating-promises": "error" };
    const files: Record<string, string> = {
      ".oxlintrc.json": JSON.stringify({ plugins: ["typescript"], categories: { correctness: "off" }, rules }),
      "tsconfig.json": '{ "extends": "./t0.json" }',
      "t5000.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] } }),
      "a.ts": "async function f() {}\nf();\nexport {};\n",
    };
    for (let i = 0; i < 5_000; i++) files[`t${i}.json`] = `{ "extends": "./t${i + 1}.json" }`;
    const { raw, exitCode } = await lint(files, ["--type-aware", "-f", "unix", "a.ts"]);
    expect(raw).toContain("a.ts:2:1: ");
    expect(exitCode).toBe(1);
  });

  // Symlinks give one file several paths, and these rules look at several files. Every run must report the same
  // problems.
  describe("a file with several paths through symlinks", () => {
    const project = (configuration: Record<string, string>) => {
      const dir = tempDir("bun-lint-links", {
        ...configuration,
        "real/skills/a.js": `import { a } from "./b.js";\nimport { c } from "./b.js";\nexport { a, c };\n`,
        "real/skills/b.js": `import { a } from "./a.js";\nexport const b = a, c = 2;\nexport { b as a };\n`,
        "other/keep.txt": "",
      });
      symlinkSync(join(String(dir), "real/skills"), join(String(dir), "other/skills"), "junction");
      // On Windows, not every user is allowed to create a symlink to a file.
      if (!isWindows) symlinkSync("a.js", join(String(dir), "real/skills/c.js"));
      return dir;
    };
    /** Lints twenty times and returns each distinct outcome, as the list of files that have a report. */
    const outcomes = async (cwd: string) => {
      const runs = Array.from({ length: 20 }, async () => {
        await using proc = spawn({
          cmd: [...command, "--threads", "4", "-f", "unix", "."],
          env,
          cwd,
          stdout: "pipe",
          stderr: "pipe",
        });
        const lines = (await proc.stdout.text()).replaceAll("\\", "/").split("\n");
        return lines.flatMap(it => /((?:real|other)\/skills\/\w+\.js):\d+:\d+: /.exec(it)?.[1] ?? []).sort();
      });
      return [...new Set((await Promise.all(runs)).map(it => it.join(" ")))];
    };

    // oxlint 1.87 follows symlinks, and lints a file under each of its paths.
    test("with an .oxlintrc.json, it's reported under each path", async () => {
      using dir = project({
        ".oxlintrc.json": JSON.stringify({
          plugins: ["import"],
          categories: { correctness: "off" },
          rules: { "import/no-duplicates": "error" },
        }),
      });
      const names = isWindows ? ["a.js"] : ["a.js", "c.js"];
      const expected = ["other", "real"].flatMap(it => names.map(name => `${it}/skills/${name}`));
      expect(await outcomes(String(dir))).toEqual([expected.join(" ")]);
    });

    // ESLint 10.12 doesn't enter a symlinked directory. eslint-plugin-import 2.32.0 identifies the linted file by the
    // path it was given, and the files it imports by their real paths. Nothing imports c.js, so it isn't in a cycle.
    test("with an eslint.config.js, a symlink to a file is a separate module", async () => {
      using dir = project({
        "eslint.config.mjs": `export default [{
          plugins: { import: { meta: { name: "eslint-plugin-import" }, rules: {} } },
          rules: { "import/no-cycle": "error" },
        }];`,
      });
      expect(await outcomes(String(dir))).toEqual(["real/skills/a.js real/skills/b.js"]);
    });
  });

  // The defaults, report locations and messages of ESLint's rules follow the major version of the `eslint` package
  // installed for the config file. The expected reports are from ESLint 9.39.5 and ESLint 10.12.0.
  describe("ESLint's rules behave like the installed version of eslint", () => {
    const files = {
      "eslint.config.mjs":
        'export default [{ linterOptions: { reportUnusedDisableDirectives: "error" }, rules: {\n  "max-depth": ["error", 1], "max-statements": ["error", 2], "max-lines-per-function": ["error", 3], "max-nested-callbacks": ["error", 1],\n  "require-yield": "error", "no-useless-constructor": "error", "no-shadow-restricted-names": "error", "new-cap": ["error", { properties: false }],\n  radix: ["error", "as-needed"], "use-isnan": "error", "no-extra-boolean-cast": "error", "prefer-promise-reject-errors": "error",\n  "no-async-promise-executor": "error",\n} }];\n',
      "a.js":
        "function f1(a) { if (a) { if (a) { a; } } }\nfunction f2(a) { if (a) {} else if (a) {} if (a) { if (a) {} } }\nfunction f3(a) { a; a; a; }\nconst f4 = (a) => { a; a; a; };\nfunction f5(a) {\n  a;\n  f4;\n}\nf1(function () { f1(function () { f1(() => {}); }); });\nf1(function () { const g = function () {}; f1(function () { g; }); });\n(function () { f1(() => {}); })();\nfunction* f6() { return 1; }\nclass A { constructor() {} *m() { return 1; } }\nfunction f7(globalThis) { globalThis; }\nfunction f8(constructor) { return [new constructor(), new this.constructor(), f8.UTC(), f8.String()]; }\nparseInt(f1); parseInt(f1, 10); parseInt(f1, 16);\nfunction f9(NaN) { return f1 === NaN; }\nfunction f10(Boolean) { if (Boolean(f1)) {} }\nfunction f11(Promise) { Promise.reject(1); new Promise(async () => {}); }\n// eslint-disable-next-line max-statements\nconst f12 = (a) =>\n  { a; a; a; };\n",
    };
    const nine = [
      "max-statements 1:1-1:44 Function 'f1' has too many statements (3). Maximum allowed is 2.",
      "max-depth 1:27-1:40 Blocks are nested too deeply (2). Maximum allowed is 1.",
      "max-statements 2:1-2:65 Function 'f2' has too many statements (3). Maximum allowed is 2.",
      "max-statements 3:1-3:28 Function 'f3' has too many statements (3). Maximum allowed is 2.",
      "max-statements 4:12-4:31 Arrow function has too many statements (3). Maximum allowed is 2.",
      "max-lines-per-function 5:1-8:2 Function 'f5' has too many lines (4). Maximum allowed is 3.",
      "max-nested-callbacks 9:21-9:50 Too many nested callbacks (2). Maximum allowed is 1.",
      "max-nested-callbacks 9:38-9:46 Too many nested callbacks (3). Maximum allowed is 1.",
      "max-nested-callbacks 11:19-11:27 Too many nested callbacks (2). Maximum allowed is 1.",
      "require-yield 12:1-12:29 This generator function does not have 'yield'.",
      "no-useless-constructor 13:11-13:27 Useless constructor.",
      "require-yield 13:30-13:46 This generator function does not have 'yield'.",
      "new-cap 15:82-15:85 A function with a name starting with an uppercase letter should only be used as a constructor.",
      "radix 16:15-16:31 Redundant radix parameter.",
      "no-shadow-restricted-names 17:13-17:16 Shadowing of global property 'NaN'.",
      "use-isnan 17:27-17:37 Use the isNaN function to compare with NaN.",
      "no-extra-boolean-cast 18:29-18:40 Redundant Boolean call.",
      "prefer-promise-reject-errors 19:25-19:42 Expected the Promise rejection reason to be an Error.",
      "no-async-promise-executor 19:56-19:61 Promise executor functions should not be async.",
    ];
    const ten = [
      "max-statements 1:1-1:12 Function 'f1' has too many statements (3). Maximum allowed is 2.",
      "max-depth 1:27-1:29 Blocks are nested too deeply (2). Maximum allowed is 1.",
      "max-statements 2:1-2:12 Function 'f2' has too many statements (3). Maximum allowed is 2.",
      "max-depth 2:52-2:54 Blocks are nested too deeply (2). Maximum allowed is 1.",
      "max-statements 3:1-3:12 Function 'f3' has too many statements (3). Maximum allowed is 2.",
      "max-statements 4:16-4:18 Arrow function has too many statements (3). Maximum allowed is 2.",
      "max-lines-per-function 5:1-5:12 Function 'f5' has too many lines (4). Maximum allowed is 3.",
      "max-nested-callbacks 9:21-9:30 Too many nested callbacks (2). Maximum allowed is 1.",
      "max-nested-callbacks 9:41-9:43 Too many nested callbacks (3). Maximum allowed is 1.",
      "max-nested-callbacks 10:47-10:56 Too many nested callbacks (2). Maximum allowed is 1.",
      "require-yield 12:1-12:13 This generator function does not have 'yield'.",
      "no-useless-constructor 13:11-13:22 Useless constructor.",
      "require-yield 13:28-13:30 This generator function does not have 'yield'.",
      "no-shadow-restricted-names 14:13-14:23 Shadowing of global property 'globalThis'.",
      "new-cap 15:40-15:51 A constructor name should not start with a lowercase letter.",
      "radix 16:1-16:13 Missing radix parameter.",
      "no-shadow-restricted-names 17:13-17:16 Shadowing of global property 'NaN'.",
      "new-cap 18:29-18:36 A function with a name starting with an uppercase letter should only be used as a constructor.",
    ];
    test.each([
      ["9.39.5", nine],
      // ESLint 8.57.1 reports the same.
      ["8.57.1", nine],
      ["10.12.0", ten],
      [undefined, ten],
    ])("installed eslint: %s", async (version, expected) => {
      const installed = { "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }) };
      const { raw } = await lint({ ...files, ...(version && installed) }, ["-f", "json", "a.js"]);
      const reports = (JSON.parse(raw)[0].messages as any[]).map(
        it => `${it.ruleId} ${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.message}`,
      );
      expect(reports).toEqual(expected);
    });

    // From ESLint 8.57.1, 9.39.5 and 10.12.0. ESLint 8 doesn't have no-useless-assignment.
    test.each([
      [
        "8.57.1",
        [
          "no-eval 1:1-1:5 eval can be harmful.",
          "id-length 2:11-2:18 Identifier name #'abcdef' is too long (> 3).",
          "no-magic-numbers 2:21-2:22 No magic number: 1.",
          "no-magic-numbers 3:31-3:32 No magic number: 2.",
          "no-magic-numbers 4:13-4:14 No magic number: 1.",
          "no-magic-numbers 4:16-4:18 No magic number: -1.",
          "no-implicit-coercion 4:20-4:23 use `Number(1n)` instead.",
          "no-magic-numbers 4:21-4:23 No magic number: 1n.",
          "no-magic-numbers 5:21-5:22 No magic number: 3.",
          "no-loop-func 5:33-5:44 Function declared in a loop contains unsafe references to variable(s) 'i', 'i'.",
          "object-shorthand 6:13-6:41 Expected property shorthand.",
          "object-shorthand 6:43-6:73 Expected property shorthand.",
          "object-shorthand 6:75-6:87 Expected property shorthand.",
          "no-misleading-character-class 7:12-7:18 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:20-7:32 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:34-7:52 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-implicit-coercion 8:11-8:14 use `Boolean(x)` instead.",
          "no-implicit-coercion 8:17-8:19 use `Number(y)` instead.",
        ],
      ],
      [
        "9.39.5",
        [
          "no-eval 1:1-1:5 eval can be harmful.",
          "id-length 2:11-2:18 Identifier name #'abcdef' is too long (> 3).",
          "no-magic-numbers 2:21-2:22 No magic number: 1.",
          "no-useless-assignment 3:20-3:21 This assigned value is not used in subsequent statements.",
          "no-magic-numbers 3:31-3:32 No magic number: 2.",
          "no-magic-numbers 4:12-4:14 No magic number: +1.",
          "no-magic-numbers 4:16-4:18 No magic number: -1.",
          "no-implicit-coercion 4:20-4:23 Unexpected implicit coercion encountered. Use `Number(1n)` instead.",
          "no-magic-numbers 4:20-4:23 No magic number: +1n.",
          "no-magic-numbers 5:21-5:22 No magic number: 3.",
          "no-loop-func 5:33-5:44 Function declared in a loop contains unsafe references to variable(s) 'i'.",
          "object-shorthand 6:75-6:87 Expected property shorthand.",
          "no-misleading-character-class 7:14-7:16 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:23-7:25 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:28-7:30 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:47-7:49 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-implicit-coercion 8:11-8:14 Unexpected implicit coercion encountered. Use `Boolean(x)` instead.",
          "no-implicit-coercion 8:17-8:19 Unexpected implicit coercion encountered. Use `Number(y)` instead.",
        ],
      ],
      [
        "10.12.0",
        [
          "no-eval 1:1-1:5 `eval` can be harmful.",
          "id-length 2:11-2:18 Identifier name '#abcdef' is too long (> 3).",
          "no-magic-numbers 2:21-2:22 No magic number: 1.",
          "no-useless-assignment 3:20-3:21 The value assigned to 'v' is not used in subsequent statements.",
          "no-magic-numbers 3:31-3:32 No magic number: 2.",
          "no-magic-numbers 4:12-4:14 No magic number: +1.",
          "no-magic-numbers 4:16-4:18 No magic number: -1.",
          "no-implicit-coercion 4:20-4:23 Unexpected implicit coercion encountered. Use `Number(1n)` instead.",
          "no-magic-numbers 4:20-4:23 No magic number: +1n.",
          "no-magic-numbers 5:21-5:22 No magic number: 3.",
          "no-loop-func 5:33-5:44 Function declared in a loop contains unsafe references to variable(s) 'i'.",
          "object-shorthand 6:75-6:87 Expected property shorthand.",
          "no-misleading-character-class 7:14-7:16 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:23-7:25 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:28-7:30 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-misleading-character-class 7:47-7:49 Unexpected surrogate pair in character class. Use 'u' flag.",
          "no-implicit-coercion 8:11-8:14 Unexpected implicit coercion encountered. Use `Boolean(x)` instead.",
          "no-implicit-coercion 8:17-8:19 Unexpected implicit coercion encountered. Use `Number(y)` instead.",
        ],
      ],
    ])("messages and locations that have changed, with eslint %s", async (version, expected) => {
      const later = version === "8.57.1" ? "" : `"no-useless-assignment": "error", `;
      const { raw } = await lint(
        {
          "eslint.config.mjs": `export default [{ rules: { ${later}"no-eval": "error", "id-length": ["error", { min: 0, max: 3 }], "no-magic-numbers": "error", "no-loop-func": "error", "object-shorthand": "error", "no-misleading-character-class": "error", "no-implicit-coercion": "error" } }];`,
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
          "a.js": `eval("1");
class A { #abcdef = 1; m() { return this.#abcdef; } }
function f() { let v = 1; v = 2; return v; }
const n = [+1, -1, +1n];
for (var i = 0; i < 3; i++) { g(() => i + i); }
const o = { x: /** @type {number} */ (x), "y": /** @type {number} */ (y), z: /* c */ z };
const r = [/[\u{1F44D}]/, /a[\u{1F44D}]b[\u{1F44D}]/, new RegExp("[\u{1F44D}]")];
const c = !!x + +y;
console.log(A, f, n, o, r, c);
`,
        },
        ["-f", "json", "a.js"],
      );
      const reports = (JSON.parse(raw)[0].messages as any[]).map(
        it => `${it.ruleId} ${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.message}`,
      );
      // Two rules report \`+1n\`, at the same place.
      expect(reports.sort()).toEqual(expected.sort());
    });

    // From ESLint 8.57.1 and 9.39.5.
    test.each([
      [
        "8.57.1",
        [
          "a.js 3:10 no-inner-declarations, 5:8 no-constant-condition, 6:25 no-implicit-coercion, 6:29 no-implicit-coercion",
          "b.js 3:10 no-inner-declarations, 5:8 no-constant-condition, 6:25 no-implicit-coercion, 8:12 no-unused-vars",
          "c.js 1:21 no-unused-vars, 2:11 no-useless-computed-key, 3:10 no-inner-declarations, 6:25 no-implicit-coercion, 6:29 no-implicit-coercion, 7:22 no-unused-vars",
        ],
      ],
      [
        "9.39.5",
        [
          "a.js 1:21 no-unused-vars, 2:11 no-useless-computed-key, 6:12 no-implicit-coercion, 6:18 no-implicit-coercion, 6:25 no-implicit-coercion, 6:29 no-implicit-coercion, 7:22 no-unused-vars",
          "b.js 1:21 no-unused-vars, 2:11 no-useless-computed-key, 6:12 no-implicit-coercion, 6:18 no-implicit-coercion, 6:25 no-implicit-coercion, 7:22 no-unused-vars, 8:12 no-unused-vars",
          "c.js 1:21 no-unused-vars, 2:11 no-useless-computed-key, 6:12 no-implicit-coercion, 6:18 no-implicit-coercion, 6:25 no-implicit-coercion, 6:29 no-implicit-coercion, 7:22 no-unused-vars",
        ],
      ],
    ])("the default options with an eslint.config.mjs and eslint %s", async (version, expected) => {
      const source = `try { f(); } catch (e) {}
class A { ["x"]() {} }
if (a) { function g() {} g(); }
function f(globalThis) { return [globalThis, A]; }
while (true) { f(); }
const n = [- -a, a - 0, +a, !!a];
try { f(n); } catch (unused) {}
function h(x, y) { return y; }
h();
`;
      const { raw } = await lint(
        {
          "eslint.config.mjs": `export default [
  { languageOptions: { globals: { a: "readonly" } }, rules: { "no-unused-vars": "error", "no-useless-computed-key": "error", "no-inner-declarations": "error", "no-shadow-restricted-names": "error", "no-constant-condition": "error", "no-implicit-coercion": "error" } },
  { files: ["b.js"], rules: { "no-unused-vars": ["error", { args: "all" }], "no-implicit-coercion": ["error", { boolean: false }], "no-inner-declarations": ["error", "both"] } },
  { files: ["c.js"], rules: { "no-unused-vars": ["error", { caughtErrors: "all" }], "no-useless-computed-key": ["error", { enforceForClassMembers: true }], "no-constant-condition": ["error", { checkLoops: false }] } },
];`,
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
          "a.js": source,
          "b.js": source,
          "c.js": source,
        },
        ["-f", "json", "a.js", "b.js", "c.js"],
      );
      const found = (JSON.parse(raw) as any[]).map(
        it =>
          `${basename(it.filePath)} ${it.messages.map((it: any) => `${it.line}:${it.column} ${it.ruleId}`).join(", ")}`,
      );
      expect(found).toEqual(expected);
    });

    // ESLint 8.57.1 reports nothing in any of these, and 9.39.5 the `e`.
    describe("ESLint 8's default options apply however a rule is turned on", () => {
      const project = (version: string, rules: string) => ({
        "eslint.config.mjs": `export default [{ rules: ${rules} }];`,
        "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
        "a.js": "try { f(); } catch (e) {}\nfunction f() {}\n",
      });
      const on = `{ "no-unused-vars": "error" }`;
      const routes: [string, (version: string) => Record<string, string>, string[]][] = [
        ["the config file", version => project(version, on), []],
        ["--rule", version => project(version, "{}"), ["--rule", "no-unused-vars: error"]],
        [
          "--rule with options",
          version => project(version, "{}"),
          ["--rule", `no-unused-vars: [error, { args: all }]`],
        ],
        [
          "a comment",
          version => ({
            ...project(version, "{}"),
            "a.js": `/* eslint no-unused-vars: "error" */ ${project(version, "{}")["a.js"]}`,
          }),
          [],
        ],
        [
          "a comment with options",
          version => ({
            ...project(version, "{}"),
            "a.js": `/* eslint no-unused-vars: ["error", { "args": "all" }] */ ${project(version, "{}")["a.js"]}`,
          }),
          [],
        ],
        [
          "bunfig.toml",
          version => ({ ...project(version, "{}"), "bunfig.toml": `[lint.rules]\n"no-unused-vars" = "error"\n` }),
          [],
        ],
      ];
      test("--print-config shows what the config says, and nothing else", async () => {
        const printed = async (rules: object) =>
          JSON.parse((await lint(project("8.57.1", JSON.stringify(rules)), ["--print-config", "a.js"])).raw).rules;
        expect(await printed({ "no-var": "error" })).toEqual({ "no-var": [2] });
        expect(await printed({ "no-unused-vars": "off" })).toEqual({ "no-unused-vars": [0] });
        expect(await printed({ "no-implicit-coercion": ["error", { boolean: false }] })).toEqual({
          "no-implicit-coercion": [2, { boolean: false }],
        });
      });

      test.each(routes)("%s", async (_, files, flags) => {
        const reports = async (version: string) =>
          (JSON.parse((await lint(files(version), ["-f", "json", ...flags, "a.js"])).raw)[0].messages as any[]).map(
            it => it.message,
          );
        expect(await reports("8.57.1")).toEqual([]);
        expect(await reports("9.39.5")).toEqual(["'e' is defined but never used."]);
      });
    });

    // From ESLint 8.57.1 with @typescript-eslint/parser 7.18.0, and 9.39.5 and 10.12.0 with 8.71.1. `Promise` and `Symbol`
    // are only types in the parser's libraries.
    test.each([
      ["8.57.1", ".eslintrc.json", ["globalThis", "document", "Foo"]],
      ["8.57.1", "eslint.config.mjs", ["globalThis", "document", "Foo"]],
      ["9.39.5", "eslint.config.mjs", ["globalThis", "document", "Foo"]],
      ["10.12.0", "eslint.config.mjs", ["Promise", "Symbol", "globalThis", "document", "Foo"]],
    ])(
      "before ESLint 10, a value resolves to a type of TypeScript's libraries: eslint %s, %s",
      async (version, config, names) => {
        const configs: Record<string, string> = {
          ".eslintrc.json": JSON.stringify({
            root: true,
            parser: "@typescript-eslint/parser",
            rules: { "no-undef": "error" },
          }),
          "eslint.config.mjs": `export default [{
            files: ["**/*.ts"],
            languageOptions: { ecmaVersion: 5, sourceType: "script" },
            rules: { "no-undef": "error" },
          }];`,
        };
        const { raw } = await lint(
          {
            [config]: configs[config],
            "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
            "a.ts":
              "var a = [Promise.resolve(1), Symbol(), new Map(), globalThis, document];\ntype B = Promise<Foo>;\n",
          },
          ["-f", "json", "a.ts"],
        );
        const messages = JSON.parse(raw)[0].messages as { message: string }[];
        expect(messages.map(it => it.message)).toEqual(names.map(name => `'${name}' is not defined.`));
      },
    );

    // From ESLint 8.57.1 and 9.39.5.
    test.each([
      ["8.57.1", ["String(x)", "Number(x)", "Number(x)", "Boolean(x)", "String(x)", "s = String(s)"], []],
      ["9.39.5", ["Boolean(x)"], ["String(x)", "Number(x)", "Number(x)", "String(x)", "s = String(s)"]],
    ])("what no-implicit-coercion suggests was a fix in ESLint 8: eslint %s", async (version, fixes, suggestions) => {
      const { raw } = await lint(
        {
          "eslint.config.mjs": `export default [{
            rules: { "no-implicit-coercion": ["error", { disallowTemplateShorthand: true }] },
          }];`,
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
          "a.js": 'export const f = x => ["" + x, +x, x * 1, !!x, `${x}`];\nlet s = "a";\ns += "";\nexport { s };\n',
        },
        ["-f", "json", "a.js"],
      );
      const messages = JSON.parse(raw)[0].messages as any[];
      expect(messages.flatMap(it => (it.fix ? [it.fix.text] : []))).toEqual(fixes);
      expect(messages.flatMap(it => (it.suggestions ?? []).map((it: any) => it.fix.text))).toEqual(suggestions);
    });

    // From typescript-eslint 8.71.1 under ESLint 9.39.5 and 10.12.0, and 7.18.0 under ESLint 8.57.1.
    test.each([
      ["8.57.1", ["1:5 Variable 'a' should be initialized on declaration."]],
      ["9.39.5", ["1:5 Variable 'a' should be initialized on declaration."]],
      ["10.12.0", []],
    ])("@typescript-eslint/init-declarations without options, with eslint %s", async (version, expected) => {
      const { raw } = await lint(
        {
          "eslint.config.mjs": `export default [{
            files: ["**/*.ts"],
            plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
            languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
            rules: { "@typescript-eslint/init-declarations": "error" },
          }];`,
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
          "a.ts": "let a: number;\nlet b = 1;\nexport { a, b };\n",
        },
        ["-f", "json", "a.ts"],
      );
      const reports = (JSON.parse(raw)[0].messages as any[]).map(it => `${it.line}:${it.column} ${it.message}`);
      expect(reports).toEqual(expected);
    });

    // From ESLint 8.57.1 too. In version 9 the location changed with 9.38.
    test.each([
      ["8.57.1", ["1:1-3:2 4", "5:9-5:37 2", "6:3-6:43 3", "7:11-7:23 2", "9:11-9:68 2", "10:14-10:45 3"]],
      ["9.39.5", ["1:1-1:11 11", "5:3-5:9 4", "6:3-6:9 3", "7:11-7:23 3", "9:13-9:15 4", "10:13-10:14 3"]],
    ])("complexity with an eslint.config.mjs and eslint %s", async (version, expected) => {
      const { raw } = await lint(
        {
          "eslint.config.mjs": `export default [{ rules: { complexity: ["error", 0] } }];`,
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
          "a.js": `function a(x, y = 1, { z = 2 } = {}, [w = 3] = []) {
  return x?.y?.z ?? (x ? y : z) ?? w;
}
class B {
  method(x) { return x?.a || x?.b; }
  static { if (a) a(); else if (B) a(1); }
  field = a ? 1 : a?.b;
}
const c = x => { ({ x = 1 } = x); [x = 2] = x; x ||= 1; return x; };
const d = { e(x) { return x && x.y && x.z; } };
console.log(a, B, c, d);
`,
        },
        ["-f", "json", "a.js"],
      );
      const found = (JSON.parse(raw)[0].messages as any[]).map(
        it => `${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${/complexity of (\d+)/.exec(it.message)?.[1]}`,
      );
      expect(found).toEqual(expected);
    });

    // From ESLint 8.57.1 too.
    describe("before ESLint 10, no-shadow allows the name of a function expression anywhere in the variable's declaration", () => {
      const source = `const A = wrap(function A() {});
const B = function B() {};
const { C } = wrap(function C() {});
const D = wrap(class D {});
const E = wrap(() => function E() {});
function f(G = wrap(function G() {})) {}
let H; H = wrap(function H() {});
const I = [function I() {}];
console.log(A, B, C, D, E, f, H, I);
`;
      const flat = { "eslint.config.mjs": `export default [{ rules: { "no-shadow": "error" } }];` };
      const legacy = {
        ".eslintrc.json": JSON.stringify({
          root: true,
          parserOptions: { ecmaVersion: 2022, sourceType: "module" },
          rules: { "no-shadow": "error" },
        }),
      };
      test.each([
        ["8.57.1", legacy, "EGH"],
        ["9.39.5", flat, "EGH"],
        ["10.12.0", flat, "ACDEGHI"],
      ])("eslint %s", async (version, config, expected) => {
        const installed = { "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }) };
        const { raw } = await lint({ "a.js": source, ...config, ...installed }, ["-f", "json", "a.js"]);
        const names = (JSON.parse(raw)[0].messages as any[]).map(
          it => /^'(\w)' is already declared/.exec(it.message)?.[1],
        );
        expect(names.join("")).toBe(expected);
      });
    });

    // ESLint 9 reads an `.eslintrc.*` too, with ESLINT_USE_FLAT_CONFIG=false. Its own rules and their defaults apply then.
    describe("with an .eslintrc, the rules are those of the installed ESLint", () => {
      const files = {
        ".eslintrc.json": JSON.stringify({
          root: true,
          parserOptions: { ecmaVersion: 2022 },
          rules: {
            complexity: ["error", 1],
            "no-magic-numbers": "error",
            "no-misleading-character-class": "error",
            "object-shorthand": "error",
            "no-unused-vars": "error",
            "no-constant-condition": "error",
            "no-unused-private-class-members": "error",
          },
        }),
        "a.js": `foo(+1);
foo(/[👍]/);
foo({ val: /** @type {number} */ (val) });
function f(a) { return a?.b ?? a.c; }
try { f(); } catch (e) {}
while (true) { f(); }
foo(class { #x = 1; });
`,
      };
      // Each with the number of its suggestions.
      const eslint8 = [
        "no-magic-numbers 1:6-1:7 No magic number: 1. (0)",
        "no-misleading-character-class 2:5-2:11 Unexpected surrogate pair in character class. Use 'u' flag. (1)",
        "object-shorthand 3:7-3:39 Expected property shorthand. (0)",
        "complexity 4:1-4:38 Function 'f' has a complexity of 2. Maximum allowed is 1. (0)",
        "no-constant-condition 6:8-6:12 Unexpected constant condition. (0)",
        "no-unused-private-class-members 7:13-7:15 '#x' is defined but never used. (0)",
        "no-magic-numbers 7:18-7:19 No magic number: 1. (0)",
      ];
      const eslint9 = [
        "no-magic-numbers 1:5-1:7 No magic number: +1. (0)",
        "no-misleading-character-class 2:7-2:9 Unexpected surrogate pair in character class. Use 'u' flag. (1)",
        "complexity 4:1-4:11 Function 'f' has a complexity of 3. Maximum allowed is 1. (0)",
        "no-unused-vars 5:21-5:22 'e' is defined but never used. (0)",
        "no-unused-private-class-members 7:13-7:15 '#x' is defined but never used. (0)",
        "no-magic-numbers 7:18-7:19 No magic number: 1. (0)",
      ];
      test.each([
        ["8.57.1", eslint8],
        ["9.39.5", eslint9],
        // ESLint 10 doesn't read the file.
        ["10.12.0", eslint8],
        ["none", eslint8],
      ])("eslint %s", async (version, expected) => {
        const installed = version !== "none" && {
          "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
        };
        const { raw } = await lint({ ...files, ...installed }, ["-f", "json", "a.js"]);
        const reports = (JSON.parse(raw)[0].messages as any[]).map(
          it =>
            `${it.ruleId} ${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.message} (${it.suggestions?.length ?? 0})`,
        );
        expect(reports).toEqual(expected);
      });

      describe("what `eslint:recommended` has, which rules exist and which options they take", () => {
        const code = `foo(class { #x = 1; });
if (foo) { function g() {} g(); }
let a = 1;
a = 2;
foo(a);
`;
        const invalid = (rule: string, value: string) =>
          `Configuration for rule "${rule}" is invalid:\n\tValue ${value} should `;
        test.each([
          ["8.57.1", { extends: "eslint:recommended" }, ["no-inner-declarations 2:12"]],
          ["9.39.5", { extends: "eslint:recommended" }, ["no-unused-private-class-members 1:13"]],
          ["8.57.1", { rules: { "no-useless-assignment": "error" } }, ["no-useless-assignment 1:1"]],
          ["9.39.5", { rules: { "no-useless-assignment": "error" } }, ["no-useless-assignment 3:5"]],
          ["9.39.5", { rules: { "valid-jsdoc": "error" } }, ["valid-jsdoc 1:1"]],
          [
            "8.57.1",
            { rules: { "no-unused-vars": ["error", { reportUsedIgnorePattern: true }] } },
            invalid("no-unused-vars", `{"reportUsedIgnorePattern":true}`),
          ],
          ["9.39.5", { rules: { "no-unused-vars": ["error", { reportUsedIgnorePattern: true }] } }, []],
          // ESLint 10 added this one.
          [
            "9.39.5",
            { rules: { "max-nested-callbacks": ["error", { max: 1, checkConstructorCallCallbacks: true }] } },
            invalid("max-nested-callbacks", `{"max":1,"checkConstructorCallCallbacks":true}`),
          ],
        ])("eslint %s, %j", async (version, config, expected) => {
          const { raw, stderr, exitCode } = await lint(
            {
              ".eslintrc.json": JSON.stringify({
                root: true,
                parserOptions: { ecmaVersion: 2022 },
                globals: { foo: "readonly" },
                ...config,
              }),
              "a.js": code,
              "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }),
            },
            ["-f", "json", "a.js"],
            { mayFail: typeof expected === "string" },
          );
          if (typeof expected === "string") {
            expect(stderr).toContain(expected);
            expect(exitCode).toBe(2);
            return;
          }
          const reports = (JSON.parse(raw)[0].messages as any[]).map(it => `${it.ruleId} ${it.line}:${it.column}`);
          expect(reports).toEqual(expected);
        });
      });

      test("with an eslint.config.js too, a rule that only suggests since ESLint 10 doesn't with ESLint 9", async () => {
        const { raw } = await lint(
          {
            "eslint.config.mjs": `export default [{ rules: { "no-unused-private-class-members": "error", "no-compare-neg-zero": "error" } }];`,
            "a.js": "foo(class { #x = 1; }, a === -0);\n",
            "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version: "9.39.5" }),
          },
          ["-f", "json", "a.js"],
        );
        const messages = JSON.parse(raw)[0].messages as any[];
        expect(messages.map(it => [it.ruleId, it.suggestions])).toEqual([
          ["no-unused-private-class-members", undefined],
          ["no-compare-neg-zero", undefined],
        ]);
      });
    });

    // Since ESLint 10, `eslint-scope` treats a JSX element's name as a reference. Before that, a plugin's rule has to
    // mark the variables that an element uses, like `react/jsx-uses-vars`. Here that rule is `local/uses-vars`, and
    // MARKS=off turns it off.
    describe("JSX element names are references since ESLint 10", () => {
      const files = {
        "eslint.config.mjs":
          '// What eslint-plugin-react\'s jsx-uses-vars does, in short.\nconst usesVars = { create(context) { return {\n  Program(node) { context.sourceCode.markVariableAsUsed("marked", node); },\n  JSXOpeningElement(node) {\n    let name = node.name;\n    while (name.type === "JSXMemberExpression") name = name.object;\n    if (name.type === "JSXIdentifier") context.sourceCode.markVariableAsUsed(name.name, node);\n  },\n}; } };\nexport default [{ files: ["**/*.jsx"], plugins: { local: { rules: { "uses-vars": usesVars } } }, languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },\n  rules: { "local/uses-vars": process.env.MARKS === "off" ? "off" : "error", "no-unused-vars": "error", "no-undef": "error", "no-use-before-define": "error" } }];\n',
        "a.jsx":
          'import { Card, Button, Unused } from "./components.jsx";\nimport * as Icons from "./icons.jsx";\nconst marked = 1;\nconst notMarked = 2;\nexport const C = () => <Card><Button /><Icons.Close /></Card>;\nfunction render() { return <Widget />; }\nconst Widget = () => <span />;\nrender();\n',
      };
      test.each([
        [
          "9.39.5",
          "on",
          [
            "no-unused-vars 1:24-1:30 'Unused' is defined but never used.",
            "no-unused-vars 4:7-4:16 'notMarked' is assigned a value but never used.",
          ],
        ],
        [
          "9.39.5",
          "off",
          [
            "no-unused-vars 1:10-1:14 'Card' is defined but never used.",
            "no-unused-vars 1:16-1:22 'Button' is defined but never used.",
            "no-unused-vars 1:24-1:30 'Unused' is defined but never used.",
            "no-unused-vars 2:13-2:18 'Icons' is defined but never used.",
            "no-unused-vars 3:7-3:13 'marked' is assigned a value but never used.",
            "no-unused-vars 4:7-4:16 'notMarked' is assigned a value but never used.",
            "no-unused-vars 7:7-7:13 'Widget' is assigned a value but never used.",
          ],
        ],
        [
          "10.12.0",
          "on",
          [
            "no-unused-vars 1:24-1:30 'Unused' is defined but never used.",
            "no-unused-vars 4:7-4:16 'notMarked' is assigned a value but never used.",
            "no-use-before-define 6:29-6:35 'Widget' was used before it was defined.",
          ],
        ],
        [
          "10.12.0",
          "off",
          [
            "no-unused-vars 1:24-1:30 'Unused' is defined but never used.",
            "no-unused-vars 3:7-3:13 'marked' is assigned a value but never used.",
            "no-unused-vars 4:7-4:16 'notMarked' is assigned a value but never used.",
            "no-use-before-define 6:29-6:35 'Widget' was used before it was defined.",
          ],
        ],
      ])("eslint %s, the rule that marks them as used is %s", async (version, MARKS, expected) => {
        const installed = { "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version }) };
        const { raw } = await lint({ ...files, ...installed }, ["-f", "json", "a.jsx"], { env: { MARKS } });
        const reports = (JSON.parse(raw)[0].messages as any[]).map(
          it => `${it.ruleId} ${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.message}`,
        );
        expect(reports).toEqual(expected);
      });
    });
  });

  // A parameter's decorators are evaluated in the scope around the function. So a function in a decorator is in that
  // outer scope even though it's written between the parentheses, but the code after it is still in the function's
  // scope.
  describe("code after a function in a parameter's decorator is in the function's scope", () => {
    const code = (decorator: string) =>
      `class S {\n  constructor(${decorator}private d: D, private readonly repo: Repo) {\n    this.repo = repo;\n  }\n}\n`;
    const sources = {
      "arrow.ts": code("@Inject(forwardRef(() => D)) "),
      "function.ts": code("@Inject(function () { return D; }) "),
      "no-function.ts": code("@Inject(D) "),
      "no-decorator.ts": code(""),
    };
    test.each([
      [
        "oxlint",
        ".oxlintrc.json",
        JSON.stringify({
          plugins: ["typescript"],
          categories: { correctness: "off" },
          rules: { "typescript/no-unnecessary-parameter-property-assignment": "error" },
        }),
      ],
      [
        "ESLint",
        "eslint.config.mjs",
        `export default [{
          files: ["**/*.ts"],
          plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
          languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
          rules: { "@typescript-eslint/no-unnecessary-parameter-property-assignment": "error" },
        }];`,
      ],
    ])("with an %s config", async (_, name, configuration) => {
      const { stdout, exitCode } = await lint({ [name]: configuration, ...sources }, [
        "-f",
        "unix",
        ...Object.keys(sources),
      ]);
      const positions = [...stdout.matchAll(/([\w-]+\.ts):(\d+):(\d+): /g)].map(it => `${it[1]}:${it[2]}:${it[3]}`);
      expect(positions.sort()).toEqual([
        "arrow.ts:3:5",
        "function.ts:3:5",
        "no-decorator.ts:3:5",
        "no-function.ts:3:5",
      ]);
      expect(exitCode).toBe(1);
    });
  });

  // An ESLint rule that takes the first reference to a name in a scope gets the one the scope manager creates first.
  // That isn't always the first one in the source: the scope manager visits a type after the value, type arguments
  // after the arguments, type parameters after the parameters, decorators after the member, and the `b` of `[a[b]] = c`
  // before `a`. The two rules here take the first reference. The expected reports are from ESLint 10.12.0 with
  // typescript-eslint 8.71.1 and eslint-plugin-react 7.37.5.
  describe("a scope's references are in the order the scope manager creates them", () => {
    const reported = async (plugin: string, name: string, rule: string, sources: Record<string, string>) => {
      const configuration = `export default [{
        files: ["**/*.ts"],
        plugins: { "${plugin}": { meta: { name: "${name}" } } },
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
        settings: { react: { version: "18.0" } },
        rules: { "${plugin}/${rule}": "error" },
      }];`;
      const files = Object.fromEntries(Object.entries(sources).map(([name, source]) => [`${name}.ts`, source]));
      const { stdout } = await lint({ "eslint.config.mjs": configuration, ...files }, [
        "-f",
        "unix",
        ...Object.keys(files),
      ]);
      return [...stdout.matchAll(/([\w-]+)\.ts:\d+:\d+: /g)].map(it => it[1]).sort();
    };

    // `size` is a type outside the class and a parameter property in it. The last line of the constructor is reported if the
    // first reference to `size` in the constructor is to the parameter.
    test("with types", async () => {
      const box = (parameters: string, body: string, typeParameters = "") =>
        `type size = number;\ndeclare function g<T>(x?: unknown): T;\nexport class Box {\n  constructor${typeParameters}(public size: number${parameters}) {\n    ${body}\n    this.size = size;\n  }\n}\n`;
      const theParameterIsFirst = {
        "nothing-else": box("", ""),
        "variable": box("", "const w: size = size;"),
        "variable-and-call": box("", "const w: size = g<number>(size);"),
        "call-in-variable": box("", "const w: number = g<size>(size);"),
        "call": box("", "g<size>(size);"),
        "optional-call": box("", "g?.<size>(size);"),
        "nested-calls": box("", "g<Array<size>>(g<number>(size));"),
        "new": box("", "new Set<size>([size]);"),
        "tagged-template": box("", "g<size>`${size}`;"),
        "parameter": box(", w: size = size", ""),
        "pattern-parameter": box(", { w = size }: size = size", ""),
        "type-parameters": box(", w = size", "", "<T extends size>"),
        "type-parameters-and-type": box(", w: number = size", "", "<T extends size>"),
        "angle-brackets": box("", "<size>size;"),
        "as": box("", "size as size;"),
        "satisfies-assigned-to": box("", "(size satisfies size) = 0;"),
        "as-and-non-null-assigned-to": box("", "((size as size)!) = 0;"),
        "another-scope": box("", "const f = (w: size = size) => w;"),
      };
      const theTypeIsFirst = {
        "variable-without-value": box("", "let w: size;"),
        "type-parameters-alone": box("", "", "<T extends size>"),
        "as-assigned-to": box("", "(size as size) = 0;"),
        "as-added-to": box("", "(size as size) += 0;"),
        "as-incremented": box("", "(size as size)++;"),
        "member-as-assigned-to": box("", "(this.size as size) = size;"),
        "member-as-incremented": box("", "let n = { m: 0 }; (n.m as size)++; size;"),
        "angle-brackets-assigned-to": box("", "(<size>size) = 0;"),
        "angle-brackets-incremented": box("", "(<size>size)++;"),
      };
      const found = await reported(
        "@typescript-eslint",
        "@typescript-eslint/eslint-plugin",
        "no-unnecessary-parameter-property-assignment",
        { ...theParameterIsFirst, ...theTypeIsFirst },
      );
      expect(found).toEqual(Object.keys(theParameterIsFirst).sort());
    });

    // `useState` is a parameter of the function, and `useMemo` is React's. The call of `useState` is reported if the first reference
    // in its scope to one of the two is to `useMemo`.
    test("with members in patterns, decorators, and a class's `extends` clause", async () => {
      const panel = (body: string) =>
        `import { useMemo, useState } from "react";\nexport function Panel(useState: any, rows: any) {\n  ${body}\n}\n`;
      const call = "const a = useState(0);";
      const useMemoIsFirst = {
        "written-first": panel(`useMemo; ${call}`),
        "array-pattern": panel(`[useState[useMemo]] = rows; ${call}`),
        "object-pattern": panel(`({ a: useState[useMemo] } = rows); ${call}`),
        "nested-patterns": panel(`[{ a: [useState[useMemo]] }] = rows; ${call}`),
        "with-default": panel(`[useState[useMemo] = 1] = rows; ${call}`),
        "rest": panel(`[...useState[useMemo]] = rows; ${call}`),
        "non-null": panel(`[useState[useMemo]!] = rows; ${call}`),
        "last-index": panel(`[rows[useState][useMemo]] = rows; ${call}`),
        "for-of": panel(`for (useState[useMemo] of rows); ${call}`),
        "for-in": panel(`for (useState[useMemo] in rows); ${call}`),
        "decorated-method": panel("class A { @useState(0) [useMemo]() {} }"),
        "decorated-getter": panel("class A { @useState(0) get [useMemo]() { return 1; } }"),
        "decorated-property": panel("class A { @useState(0) [useMemo] = 1; }"),
        "decorated-static-property": panel("class A { @useState(0) static [useMemo] = 1; }"),
        "decorated-accessor": panel("class A { @useState(0) accessor [useMemo] = 1; }"),
        "decorated-parameter": panel("class A { @useState(0) a(@useMemo b: any) {} }"),
        "decorated-class": panel("@useState(0) class A extends useMemo {}"),
      };
      const useStateIsFirst = {
        "written-last": panel(`${call} useMemo;`),
        "assignment": panel(`useState[useMemo] = rows; ${call}`),
        "array": panel(`[useState[useMemo]]; ${call}`),
        "index-before-a-name": panel(`[useState[useMemo].a] = rows; ${call}`),
        "type-of-decorated-property": panel("class A { @useState(0) a: typeof useMemo = 1; }"),
        "type-parameters-of-class": panel("class A<T extends typeof useMemo> extends useState(0) {}"),
      };
      const found = await reported("react", "eslint-plugin-react", "hook-use-state", {
        ...useMemoIsFirst,
        ...useStateIsFirst,
      });
      expect(found).toEqual(Object.keys(useMemoIsFirst).sort());
    });
  });

  // typescript-eslint's scope manager doesn't visit the type of a `catch` parameter or the options of an import type,
  // so it has no scopes, variables or references for them. oxc visits both. In both analyses, `["a"]` in an enum
  // declares `a`.
  describe("syntax that only one of the two scope analyses visits", () => {
    const sources = {
      "catch-type.ts": `type Shape = unknown;\nconst width = 1;\ntry {} catch (e: Shape) { e; }\ntry {} catch (e: typeof width) { e; }\ntry {} catch (e: typeof missing) { e; }\ntry {} catch (e: (width: number) => void) { e; }\nexport {};\n`,
      "import-type.ts": `const kind = "a";\nexport type A = import("./m", { with: { k: kind } });\nexport type B = import("./m", { with: { k: function (left: unknown) { const right = 1; return missing; } } });\nexport type C = import("./m", { with: { k: function (kind: unknown) { return kind; } } });\nexport type D = import("./m", { with: { k: class kind {} } });\n`,
    };
    const rules = (prefix: string) => ({
      [`${prefix}no-unused-vars`]: "error",
      [`${prefix}no-shadow`]: "error",
      "no-undef": "error",
    });
    const reported = async (files: Record<string, string>) => {
      const names = Object.keys(files).filter(it => it.endsWith(".ts"));
      const { stdout } = await lint(files, ["-f", "unix", ...names]);
      const found = [...stdout.matchAll(/([\w-]+\.ts:\d+:\d+): .*?([\w-]+)\)?\]$/gm)];
      return found.map(it => `${it[1]} ${it[2]}`).sort();
    };

    test("matches ESLint 10.12.0 with typescript-eslint 8.71.1", async () => {
      const configuration = `export default [{
        files: ["**/*.ts"],
        plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
        rules: ${JSON.stringify(rules("@typescript-eslint/"))},
      }];`;
      expect(await reported({ "eslint.config.mjs": configuration, ...sources })).toEqual([
        "catch-type.ts:1:6 no-unused-vars",
        "import-type.ts:1:7 no-unused-vars",
      ]);
    });

    test("matches oxlint 1.87", async () => {
      const configuration = JSON.stringify({ categories: { correctness: "off" }, rules: rules("") });
      const enums = {
        "enum-shadows.ts": `const size = 1;\nenum E { ["size"] = 1, other = size as any }\nexport { E };\n`,
        "enum-declares.ts": `enum E { ["size"] = 1, other = size as any }\nenum F { a = 1, other = size as any }\nexport { E, F };\n`,
      };
      expect(await reported({ ".oxlintrc.json": configuration, ...sources, ...enums })).toEqual([
        "catch-type.ts:5:25 no-undef",
        "enum-declares.ts:2:25 no-undef",
        "enum-shadows.ts:1:7 no-unused-vars",
        "enum-shadows.ts:2:11 no-shadow",
        "import-type.ts:3:54 no-unused-vars",
        "import-type.ts:3:77 no-unused-vars",
        "import-type.ts:3:95 no-undef",
        "import-type.ts:4:54 no-shadow",
        "import-type.ts:5:50 no-shadow",
      ]);
    });
  });

  // oxlint analyzes a file twice. Its own rules see oxc's scopes, and a JavaScript plugin's rules see
  // typescript-eslint's. The two differ on `namespace A.B {}`, on a function in a block in sloppy-mode JavaScript, and
  // on what's in the type of a `catch` parameter and in the options of an import type. A rule that's built in here but
  // that oxlint lacks, like `no-catch-shadow`, is one that oxlint could only run from a plugin. The expected reports
  // are from oxlint 1.87, and for `no-catch-shadow` they're what it reports for the plugin's copy of that rule.
  describe("with an oxlint config, which scopes a rule sees doesn't depend on the other rules", () => {
    const sources = {
      "namespace.ts": `let Inner = 0;\nnamespace Outer.Inner { Inner = 1; export const x = Inner; try {} catch (Inner) {} }\nconsole.log(Inner, Outer);\n`,
      "namespace-used.ts": `namespace Shapes.Round { export const sides = 0; }\nexport { Shapes };\n`,
      "block.cjs": `{ function helper() {} }\nhelper();\ntry {} catch (helper) {}\n`,
      "block.js": `{ function helper() {} }\nhelper();\ntry {} catch (helper) {}\n`,
      "switch.cjs": `switch (kind) { case 1: function helper() {} }\nhelper;\nfunction outer() { { function inner() {} } inner(); try {} catch (inner) {} }\nouter();\n`,
      "import-type.ts": `export type A = import("./m", { with: { k: function (left: unknown) { try {} catch (left) {} } } });\n`,
      "catch-type.ts": `type Shape = unknown;\ntry {} catch (e: (v: Shape) => void) { e; }\nexport {};\n`,
      "empty.mjs": `export default { meta: { name: "q" }, rules: {} };\n`,
      "plugin.mjs": `const shadow = { create(context) { return { CatchClause(node) {
  let scope = context.sourceCode.getScope(node);
  if (scope.block === node) scope = scope.upper;
  for (; scope; scope = scope.upper) if (scope.set.has(node.param.name)) return context.report({ node, message: "shadows" });
} }; } };
const scopes = { create(context) { return { Program(node) {
  const declared = it => it.variables.filter(it => it.defs.length).map(it => it.name);
  context.report({ node, message: context.sourceCode.scopeManager.scopes.map(it => it.type + "[" + declared(it) + "]").join(" ") });
} }; } };
export default { meta: { name: "q" }, rules: { shadow, scopes } };\n`,
    };
    const oxlintRules = {
      "no-undef": "error",
      "no-unused-vars": "error",
      "no-shadow": "error",
      "prefer-const": "error",
      "no-use-before-define": "error",
      "no-useless-assignment": "error",
    };
    const reported = async (more: object, rules: object) => {
      const configuration = {
        categories: { correctness: "off" },
        env: { node: true },
        globals: { kind: "readonly" },
        ignorePatterns: ["*.mjs"],
        ...more,
        rules: { ...oxlintRules, ...rules },
      };
      const { stdout } = await lint({ ".oxlintrc.json": JSON.stringify(configuration), ...sources }, ["-f", "unix"]);
      const found = [...stdout.matchAll(/^([\w-]+\.\w+:\d+:\d+): (.*) \[Error\/(\w+)\(([\w-]+)\)\]$/gm)];
      const all = found.map(it => `${it[1]} ${it[4]}` + (it[3] === "q" ? ` ${it[2]}` : "")).sort();
      const isOxlintRule = (it: string) => it.split(" ")[1] in oxlintRules;
      return { fromOxlintRules: all.filter(isOxlintRule), others: all.filter(it => !isOxlintRule(it)) };
    };
    const expected = [
      "block.cjs:3:15 no-shadow",
      "block.cjs:3:15 no-unused-vars",
      "block.js:3:15 no-shadow",
      "block.js:3:15 no-unused-vars",
      "import-type.ts:1:54 no-unused-vars",
      "import-type.ts:1:85 no-shadow",
      "import-type.ts:1:85 no-unused-vars",
      "namespace.ts:1:5 prefer-const",
      "namespace.ts:2:17 no-shadow",
      "namespace.ts:2:74 no-shadow",
      "namespace.ts:2:74 no-unused-vars",
      "switch.cjs:3:67 no-shadow",
      "switch.cjs:3:67 no-unused-vars",
    ];

    test("with only oxlint's rules", async () => {
      expect(await reported({}, {})).toEqual({ fromOxlintRules: expected, others: [] });
    });

    test("with a plugin that has no rules", async () => {
      expect(await reported({ jsPlugins: ["./empty.mjs"] }, {})).toEqual({ fromOxlintRules: expected, others: [] });
    });

    test("with a plugin that reads the scopes", async () => {
      const rules = { "q/shadow": "error", "q/scopes": "error" };
      expect(await reported({ jsPlugins: ["./plugin.mjs"] }, rules)).toEqual({
        fromOxlintRules: expected,
        others: [
          "block.cjs:1:1 scopes global[] function[] block[helper] function[] block[] catch[helper] block[]",
          "block.js:1:1 scopes global[] block[helper] function[] block[] catch[helper] block[]",
          "catch-type.ts:1:1 scopes global[] module[Shape] block[] catch[e] block[]",
          "import-type.ts:1:1 scopes global[] module[A]",
          "namespace-used.ts:1:1 scopes global[] module[] tsModule[sides]",
          "namespace.ts:1:1 scopes global[Inner] tsModule[x] block[] catch[Inner] block[]",
          "namespace.ts:2:67 shadow shadows",
          "switch.cjs:1:1 scopes global[] function[outer] switch[helper] function[] function[] block[inner] function[] block[] catch[inner] block[]",
        ],
      });
    });

    // This is what oxlint 1.87.0 reports.
    test("JSX isn't a use of a `React` that's otherwise only used as a type, so a value may shadow it", async () => {
      const source = (use: string) => `import * as React from "react";
export type Props = React.ComponentProps<"button">;
export const element = <div />;
${use}export async function load() {
  const React = await import("react");
  return React.version;
}
`;
      const { stdout, exitCode } = await lint(
        {
          ".oxlintrc.json": `{ "categories": { "correctness": "off" }, "rules": { "no-shadow": "error" } }`,
          "type.tsx": source(""),
          "value.tsx": source("export const version = React.version;\n"),
        },
        ["-f", "unix"],
      );
      expect(stdout.split("\n").filter(it => it.includes("no-shadow"))).toEqual([
        "value.tsx:6:9: 'React' is already declared in the upper scope. [Error/eslint(no-shadow)]",
      ]);
      expect(exitCode).toBe(1);
    });

    // The mark is set on the variable that the plugin sees, not on oxlint's.
    test("`markVariableAsUsed` in a plugin doesn't silence oxlint's no-unused-vars", async () => {
      const files = {
        ".oxlintrc.json": JSON.stringify({
          categories: { correctness: "off" },
          jsPlugins: ["./marks.mjs"],
          ignorePatterns: ["*.mjs"],
          rules: { "no-unused-vars": "error", "q/marks": "error", "q/marked": "error" },
        }),
        "marks.mjs": `const marks = { create(context) { return { Program(node) {
  for (const name of ["first", "work", "Kind"]) context.sourceCode.markVariableAsUsed(name, node);
} }; } };
const marked = { create(context) { return { "Program:exit"(node) {
  const all = context.sourceCode.scopeManager.scopes.flatMap(it => it.variables).filter(it => it.defs.length);
  context.report({ node, message: all.map(it => it.name + "=" + !!it.eslintUsed).join(" ") });
} }; } };
export default { meta: { name: "q" }, rules: { marks, marked } };\n`,
        "marked.ts": `const first = 1;\nconst second = 2;\nfunction work() {}\ntype Kind = 1;\nexport {};\n`,
      };
      const { stdout } = await lint(files, ["-f", "unix"]);
      const found = [...stdout.matchAll(/^marked\.ts:(\d+:\d+): (.*) \[Error\/(\w+)\(([\w-]+)\)\]$/gm)];
      expect(found.map(it => `${it[1]} ${it[4]}` + (it[3] === "q" ? ` ${it[2]}` : "")).sort()).toEqual([
        "1:1 marked first=true second=false work=true Kind=true",
        "1:7 no-unused-vars",
        "2:7 no-unused-vars",
        "3:10 no-unused-vars",
        "4:6 no-unused-vars",
      ]);
    });

    test("with a built-in rule that oxlint lacks", async () => {
      expect(await reported({}, { "no-catch-shadow": "error" })).toEqual({
        fromOxlintRules: expected,
        others: ["namespace.ts:2:67 no-catch-shadow"],
      });
    });
  });

  // `namespace A.B { .. }` is one node, and its body is the code between the braces. So a rule that looks at a
  // statement's siblings reports the same there as in `namespace B { .. }` and in
  // `namespace A { export namespace B { .. } }`.
  describe("statements in a namespace with a dotted name are linted like those in a plain namespace", () => {
    const bodies = {
      "one-var": ["let a = 1;", "let b = 2;", "var c = 3;", "var d = 4;"],
      "vars-on-top": ["export var x = 1;", "foo();", "export var y = 2;"],
      "overloads": [
        "export function f(a: string): void;",
        "export function f(a: any) {}",
        "export function g(a: any) {}",
      ],
      "void": [
        "export function f(): void;",
        "export function f(a?: string): void | string { return a; }",
        "function g(a?: string): void | string { return a; }",
      ],
    };
    const forms = [
      ["namespace B {", "}"],
      ["namespace A.B {", "}"],
      ["namespace A.B.C {", "}"],
      ["namespace A { export namespace B {", "} }"],
    ];
    const rules = (prefix: string) => ({
      "one-var": ["error", "consecutive"],
      "vars-on-top": "error",
      [`${prefix}/explicit-module-boundary-types`]: ["error", { allowOverloadFunctions: true }],
      [`${prefix}/no-invalid-void-type`]: "error",
    });
    test.each([
      [
        // This is what oxlint 1.87 reports for each of the four forms.
        "oxlint",
        ".oxlintrc.json",
        JSON.stringify({ plugins: ["typescript"], categories: { correctness: "off" }, rules: rules("typescript") }),
        {
          "one-var": ["3:1 one-var", "4:1 vars-on-top", "5:1 one-var", "5:1 vars-on-top"],
          "vars-on-top": [],
          "overloads": [
            "3:19 explicit-module-boundary-types",
            "4:17 explicit-module-boundary-types",
            "4:19 explicit-module-boundary-types",
          ],
          "void": ["4:25 no-invalid-void-type"],
        },
      ],
      [
        "ESLint",
        "eslint.config.mjs",
        `export default [{
          files: ["**/*.ts"],
          plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
          languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
          rules: ${JSON.stringify(rules("@typescript-eslint"))},
        }];`,
        {
          "one-var": ["3:1 one-var", "4:1 vars-on-top", "5:1 one-var", "5:1 vars-on-top"],
          "vars-on-top": ["4:1 vars-on-top"],
          "overloads": ["4:19 explicit-module-boundary-types", "4:8 explicit-module-boundary-types"],
          "void": ["4:25 no-invalid-void-type"],
        },
      ],
    ])("with an %s config", async (_, name, configuration, expectedByBody) => {
      const sources: Record<string, string> = {};
      for (const [body, lines] of Object.entries(bodies))
        forms.forEach(
          ([head, tail], form) => (sources[`${body}.${form}.ts`] = [head, ...lines, tail].join("\n") + "\n"),
        );
      const { stdout } = await lint({ [name]: configuration, ...sources }, ["-f", "unix", ...Object.keys(sources)]);
      const found = Object.fromEntries(Object.keys(sources).map((it): [string, string[]] => [it, []]));
      for (const it of stdout.matchAll(/([\w.-]+\.ts):(\d+:\d+): .*[/(]([\w-]+)\)?\]/g))
        found[it[1]].push(`${it[2]} ${it[3]}`);
      for (const it of Object.values(found)) it.sort();
      const expected = Object.keys(sources).map(it => [
        it,
        expectedByBody[it.split(".")[0] as keyof typeof expectedByBody],
      ]);
      expect(found).toEqual(Object.fromEntries(expected));
    });
  });

  // In a script, `<!--` starts a comment, and so does `-->` at the start of a line. The comment's value is the text
  // after it, same as in ESLint 10.12.
  test("disable directives work in a comment that starts with <!-- or -->", async () => {
    const files = {
      "eslint.config.mjs": `export default [{
        files: ["**/*.js"],
        languageOptions: { sourceType: "script" },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules: { "no-debugger": "error", "no-console": "error" },
      }];`,
      "next-line.js": "<!-- eslint-disable-next-line no-debugger\ndebugger;\n",
      "line.js": "debugger; <!-- eslint-disable-line no-debugger\n",
      "close.js": "--> eslint-disable-next-line no-debugger\ndebugger;\n",
      // Only a block comment turns a rule off for the rest of the file.
      "all.js": "<!-- eslint-disable no-debugger\ndebugger;\n",
      "unused.js": "<!-- eslint-disable-next-line no-debugger\nfoo;\n",
      "unused-line.js": "foo; <!-- eslint-disable-line no-console, no-debugger\n",
    };
    const { raw } = await lint(files, ["-f", "json", "."]);
    const reports = (JSON.parse(raw) as any[]).flatMap(({ filePath, messages }) =>
      messages.map(
        (it: any) => `${basename(filePath)}:${it.line}:${it.column} ${it.ruleId} ${JSON.stringify(it.fix?.range)}`,
      ),
    );
    expect(reports.sort()).toEqual([
      "all.js:2:1 no-debugger undefined",
      "unused-line.js:1:6 null [5,53]",
      "unused.js:1:1 null [0,41]",
    ]);
  });

  describe("--fix", () => {
    // The file is fixed, then linted again once all files are known, for the rule that looks at several files. In that
    // second pass, the fix that breaks the file is tried again and rolled back.
    test.each(["stylish", "unix", "json", "pretty"])(
      "a file's earlier fixes are still written if later ones are rolled back: -f %s",
      async format => {
        const breaks = `{
          meta: { fixable: "code", messages: { bad: "bad" } },
          create: context => ({
            'VariableDeclaration[kind="let"]'(node) {
              context.report({ node, messageId: "bad", fix: fixer => fixer.insertTextAfter(node, " ((") });
            },
          }),
        }`;
        const files = {
          "eslint.config.mjs": `export default [{
            plugins: { import: { meta: { name: "eslint-plugin-import" }, rules: {} }, mine: { rules: { breaks: ${breaks} } } },
            rules: { "import/no-cycle": "error", "no-var": "error", "mine/breaks": "error" },
          }];`,
          "a.js": `import { b } from "./b.js";\nvar a = b;\na = 2;\nexport { a };\n`,
          "b.js": `import { a } from "./a.js";\nexport const b = 1;\nexport const c = a;\n`,
        };
        const result = await lint(files, ["--fix", "-f", format, "."], { reads: ["a.js", "b.js"] });
        expect(result.files).toEqual({ "a.js": files["a.js"].replace("var", "let"), "b.js": files["b.js"] });
        expect(result.stderr).toContain(
          "Fixes from mine/breaks were not applied to a.js because they would cause a syntax error",
        );
        expect(result.exitCode).toBe(1);
      },
    );

    // This is what ESLint 10.12 does.
    test("a file whose fixes remove everything is written empty", async () => {
      const removes = `{
        meta: { fixable: "code" },
        create: context => ({
          Program(node) {
            if (node.body.length) context.report({ node, message: "all", fix: fixer => fixer.removeRange([0, context.sourceCode.text.length]) });
          },
        }),
      }`;
      const files = {
        "eslint.config.mjs": `export default [
          { files: ["a.js"], plugins: { mine: { rules: { removes: ${removes} } } }, rules: { "mine/removes": "error" } },
          { files: ["b.js"], rules: { "no-debugger": "error" } },
        ];`,
        "a.js": "export const a = 1;\n",
        "b.js": "debugger;\n",
      };
      const result = await lint(files, ["--fix", "-f", "json", "a.js", "b.js"], { reads: ["a.js", "b.js"] });
      expect(result.files).toEqual({ "a.js": "", "b.js": files["b.js"] });
      const [a, b] = JSON.parse(result.raw);
      expect([a.messages, a.output]).toEqual([[], ""]);
      expect(b.messages.map((it: any) => it.ruleId)).toEqual(["no-debugger"]);
      expect(result.exitCode).toBe(1);
    });

    // ESLint doesn't print a report in that case.
    test.skipIf(process.getuid?.() === 0 || isWindows)(
      "still prints the report if a file can't be written",
      async () => {
        const files = { "eslint.config.js": basic, "a.js": "var a = 1;\nexport { a };\n", "b.js": "debugger;\n" };
        const before = (dir: string) => chmodSync(join(dir, "a.js"), 0o444);
        const result = await lint(files, ["--fix", "-f", "unix", "a.js", "b.js"], { reads: ["a.js"], before });
        expect(result.files["a.js"]).toBe(files["a.js"]);
        expect(result.stdout).toContain("[Error/no-debugger]");
        expect(result.stderr).toMatch(/Cannot write .*a\.js: (EACCES|EPERM)/);
        expect(result.exitCode).toBe(2);
      },
    );

    const files = { "eslint.config.js": basic, "a.js": bad, "b.js": "export const b = 1;\n" };

    test("writes the files and reports what is left", async () => {
      const result = await lint(files, ["--fix"], { reads: ["a.js", "b.js"] });
      expect(result.files).toEqual({
        "a.js": "let a = 1\nif (2 == a) { debugger; }\n",
        "b.js": "export const b = 1;\n",
      });
      expect(result.stdout).toMatchInlineSnapshot(`
        "<dir>/a.js
          2:7   error  Expected '===' and instead saw '=='  eqeqeq
          2:15  error  Unexpected 'debugger' statement      no-debugger

        ✖ 2 problems (2 errors, 0 warnings)"
      `);
      expect(result.exitCode).toBe(1);
    });

    test("runs until nothing is left to fix", async () => {
      const result = await lint(
        {
          "eslint.config.js": config({
            "no-var": "error",
            "prefer-const": "error",
            "object-shorthand": "error",
          }),
          "a.js": "var a = 1\nvar b = { a: a }\nexport { b }\n",
        },
        ["--fix"],
        { reads: ["a.js"] },
      );
      expect(result.files).toEqual({ "a.js": "const a = 1\nconst b = { a }\nexport { b }\n" });
      expect(result.raw).toBe("");
      expect(result.exitCode).toBe(0);
    });

    test("--fix-dry-run doesn't write files, and the json format has the output", async () => {
      const result = await lint(files, ["--fix-dry-run", "-f", "json", "a.js"], { reads: ["a.js"] });
      expect(result.files).toEqual({ "a.js": bad });
      expect(JSON.parse(result.raw)[0].output).toBe("let a = 1\nif (2 == a) { debugger; }\n");
    });

    test.each(["--fix", "--fix-dry-run"])(
      "%s with an .oxlintrc.json: ESLint's json formats include the fixed text",
      async flag => {
        const files = {
          ".oxlintrc.json": `{ "rules": { "no-var": "error" } }`,
          "a.js": "var a = 1;\nexport default a;\n",
        };
        const { raw } = await lint(files, [flag, "-f", "json-with-metadata", "a.js"]);
        expect(JSON.parse(raw).results[0].output).toBe("const a = 1;\nexport default a;\n");
      },
    );

    // This is what oxlint 1.87.0 reports and writes. Its rule isn't a port of ESLint's. It treats a `bigint` (which
    // `Number()` would change), a unary `+` or `-`, and `*`, `/`, `%`, `-`, `**` as numbers already. It doesn't report
    // `a * 1` inside such an operation, and it treats parentheses as a node.
    test("no-implicit-coercion with an .oxlintrc.json: doesn't report what's already a number", async () => {
      const rows: [code: string, written: string, reports: [column: number, length: number][]][] = [
        ["typeof -(-1n)", "typeof -(-1n)", []],
        ["-(-1n)", "-(-1n)", []],
        ["+1n", "+1n", []],
        ["1n*1", "1n*1", []],
        ["1*1n", "1*1n", []],
        ["1n-0", "1n-0", []],
        ["(-y)*1", "(-y)*1", []],
        ["1*-y", "1*-y", []],
        ["+-y", "+-y", []],
        ["- - -y", "- Number(y)", [[7, 4]]],
        ["(+y)-0", "(Number(y))-0", [[6, 2]]],
        ["(a*b)-0", "(a*b)-0", []],
        ["(a%b)*1", "(a%b)*1", []],
        ["a**b-0", "a**b-0", []],
        ["y*1*2", "y*1*2", []],
        ["2*y*1", "2*y*1", []],
        ["y*1/2", "y*1/2", []],
        ["2/y*1", "2/y*1", []],
        ["y*1-0", "y*1-0", []],
        ["(y*1)*2", "(Number(y))*2", [[6, 3]]],
        ["y*1+2", "Number(y)+2", [[5, 3]]],
        ["1*y/2", "Number(y)/2", [[5, 3]]],
        ["1*y*1", "Number(y)*1", [[5, 3]]],
        ["y-(0)", "y-(0)", []],
        ["y*(1)", "Number(y)", [[5, 5]]],
        ["(1)*y", "Number(y)", [[5, 5]]],
        ["y*1.0", "Number(y)", [[5, 5]]],
        ["(a+b)*1", "Number(a+b)", [[5, 7]]],
        ["1*(a&b)", "Number(a&b)", [[5, 7]]],
        ["((a+b))*1", "Number(a+b)", [[5, 9]]],
        ["Number(y)*1", "Number(y)*1", []],
        ["o.Number(y)*1", "Number(o.Number(y))", [[5, 13]]],
        ["+parseInt(y)", "+parseInt(y)", []],
        ["+y", "Number(y)", [[5, 2]]],
        ["+(y)", "Number(y)", [[5, 4]]],
        ["- -y", "Number(y)", [[5, 4]]],
        ["-(-(y))", "Number(y)", [[5, 7]]],
        ["y-0", "Number(y)", [[5, 3]]],
        ["y*1", "Number(y)", [[5, 3]]],
        ["1*y", "Number(y)", [[5, 3]]],
      ];
      const files = {
        ".oxlintrc.json": JSON.stringify({
          categories: { correctness: "off" },
          rules: { "no-implicit-coercion": "error" },
        }),
        "a.mjs": rows.map(([code]) => `x = ${code};\n`).join(""),
      };
      const [reported, fixed] = await Promise.all([
        lint(files, ["-f", "json", "a.mjs"]),
        lint(files, ["--fix", "a.mjs"], { reads: ["a.mjs"] }),
      ]);
      const spans: [number, number][][] = rows.map(() => []);
      for (const { labels } of JSON.parse(reported.raw).diagnostics) {
        const { line, column, length } = labels[0].span;
        spans[line - 1].push([column, length]);
      }
      const written = fixed.files["a.mjs"].split("\n");
      expect(rows.map(([code], at) => [code, written[at].slice("x = ".length, -1), spans[at]])).toEqual(rows);
    });

    // This also matches oxlint 1.87.0. oxlint treats a parameter and a `var` with the same name as one variable, and
    // the function body as the scope of the declaration. In the last three rows it writes code that doesn't parse.
    test("no-var with an .oxlintrc.json: doesn't fix a `var` that a parameter's default value refers to", async () => {
      const rows: [code: string, written: string | null][] = [
        ["function f(a = 1, g = () => a) { var a; return [a, g()]; }", null],
        ["function f(a = 1, g = function () { return a; }) { var a; a = 2; return [a, g()]; }", null],
        ["function f(a, b = a) { var a; return a + b; }", null],
        ["function f({ a }, b = a) { var a; return a + b; }", null],
        ["function f(b = () => a, a) { var a; return b; }", null],
        ["function f(a = 1, g = () => a) { var b = 1, a; return [b, g]; }", null],
        ["const f = (a = 1, g = () => a) => { var a; return g; };", null],
        ["class K { m(a = 1, g = () => a) { var a; return g; } }", null],
        ["function f(a = 1, g = () => a) { { var a; } return g; }", null],
        [
          "function f(a = 1, g = () => a) { var b = 1; return [b, g]; }",
          "function f(a = 1, g = () => a) { const b = 1; return [b, g]; }",
        ],
        [
          "function f(a = 1, g = () => a) { function h() { var a; return a; } return [h, g]; }",
          "function f(a = 1, g = () => a) { function h() { let a; return a; } return [h, g]; }",
        ],
        ["function f(a) { var a; return a; }", "function f(a) { let a; return a; }"],
        ["function f(a = 1) { var a; return a; }", "function f(a = 1) { let a; return a; }"],
        ["function f(a) { var a = 1; return a; }", "function f(a) { const a = 1; return a; }"],
      ];
      const names = rows.map((_, at) => `r${at}.cjs`);
      const files = {
        ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, rules: { "no-var": "error" } }),
        ...Object.fromEntries(rows.map(([code], at) => [names[at], code + "\n"])),
      };
      const fixed = await lint(files, ["--fix"], { reads: names });
      expect(names.map(name => fixed.files[name])).toEqual(rows.map(([code, written]) => (written ?? code) + "\n"));
    });

    // Same as ESLint 9.39.5 with eslint-plugin-react 7.37.5. ESLint sorts only by line and column, so reports at the
    // same position stay in the order their listeners were called, and of two overlapping fixes only the first is
    // applied. A node is entered before its children and left after them, whatever its listener reports. On the same
    // node, a selector that's more specific than a node type runs later. A rule's position in the config only matters
    // after all that.
    test("orders reports and fixes of eslint-plugin-react rules at the same position like ESLint", async () => {
      const rows: [rules: Record<string, unknown>, code: string, reports: string[], written: string][] = [
        [
          {
            "react/jsx-indent": "error",
            "react/jsx-one-expression-per-line": "error",
            "react/jsx-closing-tag-location": "error",
          },
          "<div>\n  bar {foo}\n  bar </div>\n",
          [
            "1:6 react/jsx-indent",
            "2:7 react/jsx-one-expression-per-line",
            "2:12 react/jsx-one-expression-per-line",
            "2:12 react/jsx-indent",
            "3:7 react/jsx-closing-tag-location",
          ],
          "<div>\n    bar \n    {' '}\n    {foo}\n    bar\n    {' '}\n</div>\n",
        ],
        [
          { "react/jsx-curly-brace-presence": "error", "react/jsx-one-expression-per-line": "error" },
          '<a>b{"c"}</a>;\n',
          [
            "1:4 react/jsx-one-expression-per-line",
            "1:5 react/jsx-one-expression-per-line",
            "1:5 react/jsx-curly-brace-presence",
          ],
          "<a>\nb\nc\n</a>;\n",
        ],
        [
          { "react/jsx-no-useless-fragment": "error", "react/jsx-one-expression-per-line": "error" },
          "<a>b<><c /></></a>;\n",
          [
            "1:4 react/jsx-one-expression-per-line",
            "1:5 react/jsx-one-expression-per-line",
            "1:5 react/jsx-no-useless-fragment",
            "1:5 react/jsx-no-useless-fragment",
            "1:7 react/jsx-one-expression-per-line",
          ],
          "<a>\nb\n<c />\n</a>;\n",
        ],
        [
          { "react/jsx-no-useless-fragment": "error", "react/jsx-wrap-multilines": "error" },
          "const a = <>\n  <b />\n</>;\n",
          ["1:11 react/jsx-wrap-multilines", "1:11 react/jsx-no-useless-fragment"],
          "const a = (<b />);\n",
        ],
        [
          { "react/jsx-no-useless-fragment": "error", "react/jsx-wrap-multilines": "error" },
          "function f() {\n  return <>\n    <b />\n  </>\n}\n",
          ["2:10 react/jsx-wrap-multilines", "2:10 react/jsx-no-useless-fragment"],
          "function f() {\n  return (<b />)\n}\n",
        ],
        [
          { "react/jsx-no-useless-fragment": "error", "react/jsx-wrap-multilines": "error" },
          "const f = () => <>\n  <b />\n</>;\n",
          ["1:17 react/jsx-no-useless-fragment", "1:17 react/jsx-wrap-multilines"],
          "const f = () => <b />;\n",
        ],
        [
          { "react/jsx-no-useless-fragment": "error", "react/jsx-wrap-multilines": ["error", { "logical": "parens" }] },
          "a = b && <>\n  <c />\n</>;\n",
          ["1:10 react/jsx-wrap-multilines", "1:10 react/jsx-no-useless-fragment"],
          "a = b && (<c />);\n",
        ],
        [
          { "react/jsx-boolean-value": "error", "react/jsx-sort-props": "error" },
          "<a c b={true} />;\n",
          ["1:6 react/jsx-sort-props", "1:6 react/jsx-boolean-value"],
          "<a b c />;\n",
        ],
        [
          { "react/jsx-boolean-value": "error", "react/jsx-max-props-per-line": "error" },
          "<a b c={true} />;\n",
          ["1:6 react/jsx-max-props-per-line", "1:6 react/jsx-boolean-value"],
          "<a b\nc />;\n",
        ],
        [
          { "react/jsx-boolean-value": "error", "react/jsx-indent-props": "error" },
          "<a\n  b\n c={true}\n/>;\n",
          ["2:3 react/jsx-indent-props", "3:2 react/jsx-indent-props", "3:2 react/jsx-boolean-value"],
          "<a\n    b\n    c\n/>;\n",
        ],
        [
          { "react/no-unknown-property": "error", "react/jsx-props-no-multi-spaces": "error" },
          '<a  class="b" />;\n',
          ["1:5 react/jsx-props-no-multi-spaces", "1:5 react/no-unknown-property"],
          '<a className="b" />;\n',
        ],
        [
          {
            "react/jsx-sort-props": "error",
            "react/jsx-props-no-multi-spaces": "error",
            "react/jsx-no-duplicate-props": "error",
            "react/jsx-max-props-per-line": "error",
            "react/jsx-indent-props": "error",
            "react/jsx-boolean-value": "error",
          },
          "<a\n  c  b={true} b />;\n",
          [
            "2:3 react/jsx-indent-props",
            "2:6 react/jsx-sort-props",
            "2:6 react/jsx-props-no-multi-spaces",
            "2:6 react/jsx-max-props-per-line",
            "2:6 react/jsx-boolean-value",
            "2:15 react/jsx-sort-props",
            "2:15 react/jsx-no-duplicate-props",
          ],
          "<a\n    b\n    b\n    c />;\n",
        ],
        [
          { "react/jsx-boolean-value": "error", "react/jsx-first-prop-new-line": "error" },
          "<a b={true}\n  c />;\n",
          ["1:4 react/jsx-first-prop-new-line", "1:4 react/jsx-boolean-value"],
          "<a\nb\n  c />;\n",
        ],
        [
          { "react/jsx-curly-spacing": "error", "react/jsx-props-no-spreading": "error" },
          "<a { ...b} />;\n",
          ["1:4 react/jsx-curly-spacing", "1:4 react/jsx-props-no-spreading"],
          "<a {...b} />;\n",
        ],
        [
          { "react/jsx-curly-spacing": "error", "react/jsx-curly-brace-presence": "error" },
          '<a b={ "c"} />;\n',
          ["1:6 react/jsx-curly-spacing", "1:6 react/jsx-curly-brace-presence"],
          '<a b="c" />;\n',
        ],
        [
          { "react/jsx-props-no-spreading": "error", "react/jsx-props-no-spread-multi": "error" },
          "<a {...b} {...b} />;\n",
          [
            "1:4 react/jsx-props-no-spreading",
            "1:11 react/jsx-props-no-spread-multi",
            "1:11 react/jsx-props-no-spreading",
          ],
          "<a {...b} {...b} />;\n",
        ],
        [
          { "react/jsx-indent": "error", "react/jsx-child-element-spacing": "error" },
          "<p>\n  b\n <a>c</a>\n</p>;\n",
          ["1:4 react/jsx-indent", "3:2 react/jsx-child-element-spacing", "3:2 react/jsx-indent"],
          "<p>\n    b\n    <a>c</a>\n</p>;\n",
        ],
        [
          { "react/no-deprecated": "error", "react/no-render-return-value": "error" },
          "const a = ReactDOM.render(<b />, c);\n",
          ["1:11 react/no-render-return-value", "1:11 react/no-deprecated"],
          "const a = ReactDOM.render(<b />, c);\n",
        ],
        [
          { "react/no-deprecated": "error", "react/no-find-dom-node": "error" },
          "React.findDOMNode(a);\n",
          ["1:1 react/no-find-dom-node", "1:1 react/no-deprecated"],
          "React.findDOMNode(a);\n",
        ],
        [
          { "react/jsx-curly-brace-presence": ["error", { "children": "always" }], "react/jsx-indent": "error" },
          "<a>\n b\n</a>;\n",
          ["1:4 react/jsx-indent", "1:4 react/jsx-curly-brace-presence"],
          '<a>\n    {"b"}\n</a>;\n',
        ],
        [
          { "react/iframe-missing-sandbox": "error", "react/react-in-jsx-scope": "error" },
          "<iframe />;\n",
          ["1:1 react/react-in-jsx-scope", "1:1 react/iframe-missing-sandbox"],
          "<iframe />;\n",
        ],
        [
          {
            "react/jsx-curly-brace-presence": ["error", { "children": "always" }],
            "react/jsx-indent": "error",
            "react/jsx-one-expression-per-line": "error",
          },
          "<App>\n  &lt;b&gt;\n  &nbsp;<c />&nbsp;\n  &nbsp;\n</App>;\n",
          [
            "1:6 react/jsx-indent",
            "1:6 react/jsx-curly-brace-presence",
            "3:9 react/jsx-one-expression-per-line",
            "3:9 react/jsx-indent",
            "3:14 react/jsx-one-expression-per-line",
          ],
          '<App>\n    &lt;\n    {"b"}\n    &gt;\n    &nbsp;\n    <c />\n&nbsp;\n  &nbsp;\n</App>;\n',
        ],
      ];
      const names = rows.map((_, at) => `r${at}.jsx`);
      const files = {
        "eslint.config.mjs": `export default [
          {
            files: ["**/*.jsx"],
            languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
            plugins: { react: { meta: { name: "eslint-plugin-react" }, rules: {} } },
            settings: { react: { version: "18.3.1" } },
          },
          ...${JSON.stringify(rows.map(([rules], at) => ({ files: [names[at]], rules })))},
        ];`,
        ...Object.fromEntries(rows.map(([, code], at) => [names[at], code])),
      };
      type Result = { filePath: string; messages: { line: number; column: number; ruleId: string }[] };
      const results: Result[] = JSON.parse((await lint(files, ["-f", "json", ...names])).raw);
      const reports = (name: string) => results.find(it => basename(it.filePath) === name)?.messages;
      const positions = names.map(name => reports(name)?.map(it => `${it.line}:${it.column} ${it.ruleId}`));
      expect(positions).toEqual(rows.map(row => row[2]));
      const fixed = await lint(files, ["--fix", ...names], { reads: names });
      expect(names.map(name => fixed.files[name])).toEqual(rows.map(row => row[3]));
    });

    // Same as ESLint 10.12.0 and 9.39.5 with eslint-plugin-react-hooks 7.1.1. Its React Compiler rules have no
    // listeners. They report from `create`, which ESLint calls for every rule in config order before visiting any node.
    test("React Compiler rules report in config order, before other rules at the same position", async () => {
      const code =
        'import React from "react";\nexport function C(props) {\n  const m = React.useMemo(() => [props.a()], [props.a()]);\n  return <p>{m}</p>;\n}\n';
      const rows: [rules: Record<string, unknown>, reports: string[]][] = [
        [
          { "react-hooks/memo-dependencies": "error", "react-hooks/use-memo": "error" },
          ["3:47 react-hooks/memo-dependencies", "3:47 react-hooks/use-memo"],
        ],
        [
          { "react-hooks/use-memo": "error", "react-hooks/memo-dependencies": "error" },
          ["3:47 react-hooks/use-memo", "3:47 react-hooks/memo-dependencies"],
        ],
        [
          {
            "react-hooks/exhaustive-deps": "error",
            "react-hooks/memo-dependencies": "error",
            "react-hooks/use-memo": "error",
          },
          [
            "3:46 react-hooks/exhaustive-deps",
            "3:47 react-hooks/memo-dependencies",
            "3:47 react-hooks/use-memo",
            "3:47 react-hooks/exhaustive-deps",
          ],
        ],
        [
          {
            "react-hooks/use-memo": "error",
            "react-hooks/memo-dependencies": "error",
            "react-hooks/exhaustive-deps": "error",
          },
          [
            "3:46 react-hooks/exhaustive-deps",
            "3:47 react-hooks/use-memo",
            "3:47 react-hooks/memo-dependencies",
            "3:47 react-hooks/exhaustive-deps",
          ],
        ],
        [
          {
            "no-restricted-syntax": ["error", "CallExpression", "MemberExpression"],
            "react-hooks/memo-dependencies": "error",
            "react-hooks/use-memo": "error",
          },
          [
            "3:13 no-restricted-syntax",
            "3:13 no-restricted-syntax",
            "3:34 no-restricted-syntax",
            "3:34 no-restricted-syntax",
            "3:47 react-hooks/memo-dependencies",
            "3:47 react-hooks/use-memo",
            "3:47 no-restricted-syntax",
            "3:47 no-restricted-syntax",
          ],
        ],
        [
          {
            "react-hooks/memo-dependencies": "error",
            "no-restricted-syntax": ["error", "CallExpression", "MemberExpression"],
            "react-hooks/use-memo": "error",
          },
          [
            "3:13 no-restricted-syntax",
            "3:13 no-restricted-syntax",
            "3:34 no-restricted-syntax",
            "3:34 no-restricted-syntax",
            "3:47 react-hooks/memo-dependencies",
            "3:47 react-hooks/use-memo",
            "3:47 no-restricted-syntax",
            "3:47 no-restricted-syntax",
          ],
        ],
      ];
      const names = rows.map((_, at) => `r${at}.jsx`);
      const files = {
        "eslint.config.mjs": `export default [
          {
            files: ["**/*.jsx"],
            languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
            plugins: { "react-hooks": { meta: { name: "eslint-plugin-react-hooks" } } },
          },
          ...${JSON.stringify(rows.map(([rules], at) => ({ files: [names[at]], rules })))},
        ];`,
        ...Object.fromEntries(names.map(name => [name, code])),
      };
      type Result = { filePath: string; messages: { line: number; column: number; ruleId: string }[] };
      const results: Result[] = JSON.parse((await lint(files, ["-f", "json", ...names])).raw);
      const reports = (name: string) => results.find(it => basename(it.filePath) === name)?.messages;
      const positions = names.map(name => reports(name)?.map(it => `${it.line}:${it.column} ${it.ruleId}`));
      expect(positions).toEqual(rows.map(row => row[1]));
    });

    describe("doesn't write fixes that cause a syntax error", () => {
      const warning = (rules: string, file: string) =>
        `warn: Fixes from ${rules} were not applied to ${file} because they would cause a syntax error`;

      // oxlint 1.87 writes `foo(,);`, `await x ^= y;` and "declare module String.raw`a\\b` {}".
      test.each([
        ["a.js", "foo(...[,]);\n", "no-useless-spread"],
        [
          "b.js",
          "async function f(x, y) { await Promise.race([x ^= y,],); }\nf();\n",
          "no-single-promise-in-promise-methods",
        ],
        ["c.ts", "declare module 'a\\\\b' {}\n", "prefer-string-raw"],
        ["d.js", "new Foo(...[a, , b,],)\n", "no-useless-spread"],
        [
          "e.js",
          "async function * foo() {await Promise.race([yield promise])}\n",
          "no-single-promise-in-promise-methods",
        ],
      ])("%s, with an .oxlintrc.json", async (name, text, rule) => {
        const rules = { [`unicorn/${rule}`]: "error" };
        const oxlintrc = JSON.stringify({ plugins: ["unicorn"], categories: { correctness: "off" }, rules });
        const all = { ".oxlintrc.json": oxlintrc, [name]: text };
        const result = await lint(all, ["--fix", "-f", "unix", name], { reads: [name] });
        expect(result.files).toEqual({ [name]: text });
        expect(result.stderr).toContain(warning(`unicorn/${rule}`, name));
        expect(result.stdout).toContain(`unicorn(${rule})`);
        expect(result.exitCode).toBe(1);
      });

      const plugin = `
        const rule = (from, to) => ({
          meta: { fixable: "code" },
          create: context => ({
            Identifier(node) {
              if (node.name === from) context.report({ node, message: from, fix: fixer => fixer.replaceText(node, to) });
            },
          }),
        });
        export default [{
          plugins: { p: { rules: { fine: rule("one", "two"), breaks: rule("two", "(") } } },
          rules: { "p/fine": "error", "p/breaks": "error", "no-var": "error" },
        }];`;

      test("a JavaScript plugin's bad fix discards every fix of that pass", async () => {
        const all = { "eslint.config.mjs": plugin, "a.js": "var a = 1;\nexport { a };\ntwo;\n" };
        const result = await lint(all, ["--fix", "-f", "unix", "a.js"], { reads: ["a.js"] });
        expect(result.files).toEqual({ "a.js": all["a.js"] });
        expect(result.stderr).toContain(warning("no-var, p/breaks", "a.js"));
        expect(result.stdout).toContain("[Error/no-var]");
        expect(result.stdout).toContain("[Error/p/breaks]");
        expect(result.exitCode).toBe(1);
        const dry = await lint(all, ["--fix-dry-run", "-f", "json", "a.js"]);
        expect(JSON.parse(dry.raw)[0].output).toBeUndefined();
        expect(JSON.parse(dry.raw)[0].messages.map((it: { ruleId: string }) => it.ruleId)).toEqual([
          "no-var",
          "p/breaks",
        ]);
      });

      test("a malformed `/* eslint */` comment isn't a syntax error", async () => {
        const all = {
          "eslint.config.mjs": `export default [{ linterOptions: { reportUnusedDisableDirectives: "error" } }];`,
          "a.js": "/* eslint no-var: [ */\nfoo(); // eslint-disable-line no-var\n",
        };
        const result = await lint(all, ["--fix", "a.js"], { reads: ["a.js"] });
        expect(result.files).toEqual({ "a.js": "/* eslint no-var: [ */\nfoo();  \n" });
        expect(result.stderr).not.toContain("syntax error");
      });

      test("keeps the fixes of earlier passes", async () => {
        const all = { "eslint.config.mjs": plugin, "a.js": "var a = one;\nexport { a };\n" };
        const result = await lint(all, ["--fix", "-f", "unix", "a.js"], { reads: ["a.js"] });
        expect(result.files).toEqual({ "a.js": "let a = two;\nexport { a };\n" });
        expect(result.stderr).toContain(warning("p/breaks", "a.js"));
        expect(result.stdout).toContain("[Error/p/breaks]");
        expect(result.exitCode).toBe(1);
        const dry = await lint(all, ["--fix-dry-run", "-f", "json", "a.js"]);
        expect(JSON.parse(dry.raw)[0].output).toBe("let a = two;\nexport { a };\n");
      });

      // TypeScript's parser accepts `var a,` at the end of a line. Only its checker reports the comma.
      test("also rejects a fix whose syntax error the parser accepts, and doesn't count it as fixed", async () => {
        const comma = `{
          meta: { fixable: "code" },
          create: context => ({
            VariableDeclaration(node) {
              const end = node.range[1];
              if (context.sourceCode.text[end - 1] === ";")
                context.report({ node, message: "comma", fix: fixer => fixer.replaceTextRange([end - 1, end], ",") });
            },
          }),
        }`;
        const all = {
          "eslint.config.mjs": `export default [
            { files: ["*.ts"], languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } } },
            { files: ["a.ts"], plugins: { p: { rules: { comma: ${comma} } } }, rules: { "p/comma": "error" } },
            { files: ["b.ts"], rules: { "no-var": "error" } },
          ];`,
          "a.ts": "var a: number;\nexport { a };\n",
          "b.ts": "var b = 1;\nexport { b };\n",
        };
        const result = await lint(all, ["--fix", "-f", "unix", "a.ts", "b.ts"], { reads: ["a.ts", "b.ts"] });
        expect(result.files).toEqual({ "a.ts": all["a.ts"], "b.ts": "let b = 1;\nexport { b };\n" });
        expect(result.stderr).toContain(warning("p/comma", "a.ts"));
        expect(result.stderr).toContain("Fixed 1 problem in 1 file");
        expect(result.stdout).toContain("[Error/p/comma]");
        expect(result.exitCode).toBe(1);
        const dry = await lint(all, ["--fix-dry-run", "-f", "json", "a.ts"]);
        expect(JSON.parse(dry.raw)[0].output).toBeUndefined();
      });

      // In JavaScript the parser rejects these. In TypeScript only the type checker does.
      describe("a fix that redeclares a name in TypeScript", () => {
        /** Returns a config with `no-var` for `b.ts` and `p/adds`, whose fix appends the line `added`, for `a.ts`. */
        const config = (added: string) => `
          const adds = {
            meta: { fixable: "code" },
            create: context => ({
              Program(node) {
                const added = ${JSON.stringify(added)};
                if (!context.sourceCode.text.includes(added))
                  context.report({ node, message: "adds", fix: fixer => fixer.insertTextAfter(node.body.at(-1), "\\n" + added) });
              },
            }),
          };
          export default [
            { files: ["*.ts"], languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } } },
            { files: ["a.ts"], plugins: { p: { rules: { adds } } }, rules: { "p/adds": "error" } },
            { files: ["b.ts"], rules: { "no-var": "error" } },
          ];`;

        test.each([
          [`import { a } from "./a";\nexport const b = a;\n`, `import { a } from "./b";`],
          [`import { a } from "./a";\nexport const b = a;\n`, `const a = 1;`],
          [`import a from "./a";\nexport const b = a;\n`, `class a {}`],
          [`let a = 1;\nexport { a };\n`, `let a = 2;`],
          [`class A {}\nexport { A };\n`, `const A = 1;`],
        ])("%j and %j conflict, so the fix is rejected and isn't counted", async (text, added) => {
          const all = { "eslint.config.mjs": config(added), "a.ts": text, "b.ts": "var b = 1;\nexport { b };\n" };
          const result = await lint(all, ["--fix", "-f", "unix", "a.ts", "b.ts"], { reads: ["a.ts", "b.ts"] });
          expect(result.files).toEqual({ "a.ts": text, "b.ts": "let b = 1;\nexport { b };\n" });
          expect(result.stderr).toContain(warning("p/adds", "a.ts"));
          expect(result.stderr).toContain("Fixed 1 problem in 1 file");
          expect(result.stdout).toContain("[Error/p/adds]");
          expect(result.exitCode).toBe(1);
        });

        test.each([
          [`class A {}\nexport { A };\n`, `interface A {}`],
          [`function f() {}\nexport { f };\n`, `namespace f { export const a = 1; }`],
          [`const A = 1;\nexport { A };\n`, `type A = number;`],
          [`import type { a } from "./a";\nexport type B = a;\n`, `const a = 1;`],
          [`declare function f(a: string): void;\nexport { f };\n`, `declare function f(a: number): void;`],
          [`var a = 1;\nexport { a };\n`, `var a = 2;`],
        ])("%j and %j merge, so the fix is applied", async (text, added) => {
          const all = { "eslint.config.mjs": config(added), "a.ts": text };
          const result = await lint(all, ["--fix", "-f", "unix", "a.ts"], { reads: ["a.ts"] });
          expect(result.files).toEqual({ "a.ts": `${text.trimEnd()}\n${added}\n` });
          expect(result.stderr).not.toContain("syntax error");
          expect(result.exitCode).toBe(0);
        });

        test("a file that already redeclares a name still gets its fixes", async () => {
          const all = {
            "eslint.config.mjs": config("unused"),
            "b.ts": `import { a } from "./a";\nimport { a } from "./b";\nvar b = a;\nexport { b };\n`,
          };
          const result = await lint(all, ["--fix", "-f", "unix", "b.ts"], { reads: ["b.ts"] });
          expect(result.files).toEqual({ "b.ts": all["b.ts"].replace("var", "let") });
          expect(result.stderr).not.toContain("syntax error");
          expect(result.stderr).toContain("Fixed 1 problem in 1 file");
          expect(result.exitCode).toBe(0);
        });
      });
    });

    describe("import/no-namespace picks unused names", () => {
      const config = `export default [{
        files: ["*.ts"],
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
        plugins: { import: { meta: { name: "eslint-plugin-import" }, rules: {} } },
        rules: { "import/no-namespace": "error" },
      }];`;
      const twoDeep = (call: string) => `run(() => {\n  run(() => {\n    ${call};\n  });\n});\n`;

      test.each([
        [
          "two namespaces have a member with the same name, used two functions deep",
          `import * as dns from "./dns";\nimport * as ip from "./ip";\n${twoDeep("log(dns.setup(), ip.setup())")}`,
          `import { setup } from "./dns";\nimport { setup as ip_setup } from "./ip";\n${twoDeep("log(setup(), ip_setup())")}`,
        ],
        [
          "the name is already imported, and the member is used two functions deep",
          `import * as dns from "./dns";\nimport { setup } from "./ip";\n${twoDeep("log(setup() === dns.setup())")}`,
          `import { setup as dns_setup } from "./dns";\nimport { setup } from "./ip";\n${twoDeep("log(setup() === dns_setup())")}`,
        ],
        [
          "both namespaces are fixed in one pass",
          `import * as dns from "./dns";\ndns.setup();\nimport * as ip from "./ip";\nip.setup();\n`,
          `import { setup } from "./dns";\nsetup();\nimport { setup as ip_setup } from "./ip";\nip_setup();\n`,
        ],
        [
          "the name refers to a global elsewhere in the file",
          `import * as dns from "./dns";\n${twoDeep("dns.setup()")}setup();\n`,
          `import { setup as dns_setup } from "./dns";\n${twoDeep("dns_setup()")}setup();\n`,
        ],
        [
          "the name is unused",
          `import * as dns from "./dns";\n${twoDeep("dns.setup()")}`,
          `import { setup } from "./dns";\n${twoDeep("setup()")}`,
        ],
      ])("%s", async (_, text, fixed) => {
        const all = { "eslint.config.mjs": config, "a.ts": text };
        const result = await lint(all, ["--fix", "a.ts"], { reads: ["a.ts"] });
        expect(result.files).toEqual({ "a.ts": fixed });
        expect(result.stderr).not.toContain("syntax error");
        expect(result.exitCode).toBe(0);
      });
    });

    describe("one-var and `declare`", () => {
      const bunfig = (option: string) => `[lint.rules]\n"one-var" = ["error", "${option}"]\n`;

      test.each([
        ["a.d.ts", "declare var a: number;\ndeclare var b: number;\n"],
        ["a.ts", "declare const a: number;\nconst b = 1;\nexport { a, b };\n"],
        ["a.ts", "const a = 1;\ndeclare const b: number;\nexport { a, b };\n"],
      ])("%s: %j is reported but not combined", async (name, text) => {
        const all = { "bunfig.toml": bunfig("always"), [name]: text };
        const result = await lint(all, ["--fix", "-f", "unix", name], { reads: [name] });
        expect(result.files).toEqual({ [name]: text });
        expect(result.stdout).toContain("[Error/one-var]");
        expect(result.stderr).not.toContain("syntax error");
        expect(result.stderr).not.toContain("Fixed");
        expect(result.exitCode).toBe(1);
      });

      test("splitting a declaration repeats `declare` on every statement", async () => {
        const all = {
          "bunfig.toml": bunfig("never"),
          "a.d.ts": "declare var a: number, b: number;\nexport declare const c: 1,\n  d: 2;\n",
        };
        const result = await lint(all, ["--fix", "-f", "unix", "a.d.ts"], { reads: ["a.d.ts"] });
        expect(result.files).toEqual({
          "a.d.ts":
            "declare var a: number; declare var b: number;\nexport declare const c: 1;\n  export declare const d: 2;\n",
        });
        expect(result.stdout).not.toContain("one-var");
      });
    });

    test("--fix-type layout applies only layout fixes", async () => {
      const files = {
        "eslint.config.js": config({ "unicode-bom": ["error", "always"], "no-var": "error" }),
        "a.js": bad,
      };
      const result = await lint(files, ["--fix", "--fix-type", "layout", "a.js"], { reads: ["a.js"] });
      expect(result.files).toEqual({ "a.js": `\uFEFF${bad}` });
    });

    test.skipIf(isWindows)("writes through a symlink instead of replacing it", async () => {
      const result = await lint(files, ["--fix", "link.js"], {
        reads: ["a.js", "link.js"],
        before: dir => symlinkSync("a.js", join(dir, "link.js")),
      });
      expect(result.files["a.js"]).toBe("let a = 1\nif (2 == a) { debugger; }\n");
      expect(result.files["link.js"]).toBe(result.files["a.js"]);
    });

    // ESLint and oxlint write to the file in place (`fs.writeFile`, `fs::write`), so only its contents change.
    describe("writing the fixed file", () => {
      const fixed = "let a = 1\nif (2 == a) { debugger; }\n";
      const isRoot = process.getuid?.() === 0;
      /** Runs `bun lint --fix` in `dir` without deleting it. `before` is a command prefix, like `sh -c ...`. */
      async function fix(dir: string, args: string[], before: string[] = []) {
        await using proc = spawn({
          cmd: [...before, ...command, "--fix", ...args],
          env,
          cwd: dir,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        return { stderr, exitCode };
      }
      const read = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");

      test("keeps the file's hard links", async () => {
        using dir = tempDir("bun-lint", files);
        linkSync(join(String(dir), "a.js"), join(String(dir), "other-name.txt"));
        await fix(String(dir), ["a.js"]);
        expect([read(String(dir), "a.js"), read(String(dir), "other-name.txt")]).toEqual([fixed, fixed]);
        expect(statSync(join(String(dir), "a.js")).nlink).toBe(2);
        expect(readdirSync(String(dir)).sort()).toEqual(["a.js", "b.js", "eslint.config.js", "other-name.txt"]);
      });

      // A new file would get fewer permission bits, unless the umask is 0.
      test.skipIf(isWindows)("keeps the file's mode regardless of the umask", async () => {
        using dir = tempDir("bun-lint", { ...files, "b.js": files["a.js"] });
        chmodSync(join(String(dir), "a.js"), 0o664);
        chmodSync(join(String(dir), "b.js"), 0o777);
        await fix(String(dir), ["a.js", "b.js"], ["sh", "-c", 'umask 077; exec "$0" "$@"']);
        expect([read(String(dir), "a.js"), read(String(dir), "b.js")]).toEqual([fixed, fixed]);
        expect(["a.js", "b.js"].map(name => statSync(join(String(dir), name)).mode & 0o7777)).toEqual([0o664, 0o777]);
      });

      // ESLint and oxlint write to the link's target. But people don't review the symlinks of a project they check out.
      test("refuses to write through a link that points outside the repository", async () => {
        const outside = { "outside/c/d.js": bad };
        const git = "ref: refs/heads/main\n";
        const oxlintrc = JSON.stringify({ categories: { correctness: "off" }, rules: { "no-var": "error" } });
        const link = (dir: string) => symlinkSync(join(dir, "outside", "c"), join(dir, "project", "c"), "junction");
        const options = { cwd: "project", before: link, reads: ["outside/c/d.js"] };
        const [explicit, found, withoutRepository] = await Promise.all([
          lint(
            { ...outside, "project/.git/HEAD": git, "project/eslint.config.js": basic },
            ["--fix", "c/d.js"],
            options,
          ),
          lint({ ...outside, "project/.git/HEAD": git, "project/.oxlintrc.json": oxlintrc }, ["--fix"], options),
          lint({ ...outside, "project/eslint.config.js": basic }, ["--fix", "c/d.js"], options),
        ]);
        expect([explicit.files, found.files, withoutRepository.files]).toEqual([outside, outside, outside]);
        for (const { stdout, stderr } of [explicit, found, withoutRepository]) {
          expect(stdout + stderr).toContain(
            "Cannot write <dir>/project/c/d.js: it is a symlink to a file outside the repository",
          );
        }
        // With an .oxlintrc.json a failure exits with 1, like oxlint.
        expect([explicit.exitCode, found.exitCode, withoutRepository.exitCode]).toEqual([2, 1, 2]);
      });

      test("writes through a link that points inside the repository, and to a path outside the working directory", async () => {
        const files = {
          ".git/HEAD": "ref: refs/heads/main\n",
          "shared/d.js": bad,
          "packages/a/eslint.config.js": basic,
          "eslint.config.js": basic,
        };
        const link = (dir: string) =>
          symlinkSync(join(dir, "shared"), join(dir, "packages", "a", "shared"), "junction");
        const options = { cwd: "packages/a", before: link, reads: ["shared/d.js"] };
        // A Jujutsu repository doesn't need a `.git`.
        const { ".git/HEAD": _, ...rest } = files;
        const [linked, outsideCwd, jujutsu] = await Promise.all([
          lint(files, ["--fix", "shared/d.js"], options),
          lint(files, ["--fix", "../../shared/d.js"], options),
          lint({ ...rest, ".jj/working_copy/type": "local" }, ["--fix", "shared/d.js"], options),
        ]);
        const written = { "shared/d.js": fixed };
        expect([linked.files, outsideCwd.files, jujutsu.files]).toEqual([written, written, written]);
      });

      // For example, in a container that has a user's project mounted.
      test.skipIf(!isRoot)("keeps the file's owner when root runs --fix", async () => {
        using dir = tempDir("bun-lint", files);
        try {
          chownSync(join(String(dir), "a.js"), 12345, 12345);
        } catch {
          // Root in a container that can't chown to these ids.
          return;
        }
        await fix(String(dir), ["a.js"]);
        const { uid, gid } = statSync(join(String(dir), "a.js"));
        expect([read(String(dir), "a.js"), uid, gid]).toEqual([fixed, 12345, 12345]);
      });

      // ESLint doesn't need write access to the directory.
      test.skipIf(isWindows || isRoot)("fixes a file in a read-only directory", async () => {
        using dir = tempDir("bun-lint", { "eslint.config.js": files["eslint.config.js"], "src/a.js": files["a.js"] });
        chmodSync(join(String(dir), "src"), 0o555);
        try {
          const { stderr } = await fix(String(dir), ["src"]);
          expect(stderr).not.toContain("Cannot write");
          expect(read(String(dir), "src/a.js")).toBe(fixed);
        } finally {
          chmodSync(join(String(dir), "src"), 0o755);
        }
      });

      // `fs.writeFile` fails with EACCES, or EPERM on Windows. A version control system that keeps files read-only
      // until they're checked out does that on purpose.
      test.skipIf(isRoot)("fails on a read-only file instead of replacing it", async () => {
        using dir = tempDir("bun-lint", files);
        chmodSync(join(String(dir), "a.js"), 0o444);
        try {
          const { stderr, exitCode } = await fix(String(dir), ["a.js"]);
          expect(read(String(dir), "a.js")).toBe(files["a.js"]);
          expect(stderr).toMatch(/Cannot write .*a\.js: (EACCES|EPERM)/);
          expect(readdirSync(String(dir)).sort()).toEqual(["a.js", "b.js", "eslint.config.js"]);
          expect(exitCode).toBe(2);
        } finally {
          chmodSync(join(String(dir), "a.js"), 0o666);
        }
      });
    });

    // Windows rejects longer paths unless the caller opts in to long paths.
    test("fixes a file whose path is longer than 260 characters", async () => {
      const name = `${Array(14).fill("d".repeat(20)).join("/")}/c.js`;
      const fixed = "let a = 1\nif (2 == a) { debugger; }\n";
      const [explicit, found] = await Promise.all([
        lint({ ...files, [name]: bad }, ["--fix", name], { reads: [name] }),
        lint({ ...files, [name]: bad }, ["--fix", "."], { reads: [name] }),
      ]);
      expect([explicit.stderr, found.stderr].join("\n")).not.toContain("error: ");
      expect([explicit.files, found.files]).toEqual([{ [name]: fixed }, { [name]: fixed }]);
    });

    test("conflicting flags exit with code 2", async () => {
      const results = await Promise.all([
        lint(files, ["--fix", "--fix-dry-run"]),
        lint(files, ["--fix-type", "layout"]),
        lint(files, ["--stdin", "--fix"], { stdin: bad }),
      ]);
      expect(results.map(it => [it.stderr.split("\n")[0], it.exitCode])).toEqual([
        ["error: The --fix option and the --fix-dry-run option cannot be used together.", 2],
        ["error: The --fix-type option requires either --fix or --fix-dry-run.", 2],
        ["error: The --fix option is not available for piped-in code; use --fix-dry-run instead.", 2],
      ]);
    });
  });

  // These are ESLint 10.12's messages. It passes `languageOptions.ecmaVersion` to espree. Each row has the edition that
  // introduced the syntax, the code, and the error under the edition before it.
  test("syntax that is newer than ecmaVersion is a parsing error", async () => {
    const rows: [number, string, string, string?][] = [
      [2015, "const a = 1;", "1:1 The keyword 'const' is reserved"],
      [2015, "let a;", "1:5 Unexpected token a"],
      [2015, "(a) => a;", "1:6 Unexpected token >"],
      [2015, "class A {}", "1:1 The keyword 'class' is reserved"],
      [2015, "`a`;", "1:1 Unexpected character '`'"],
      [2015, "var { a } = b;", "1:5 Unexpected token {"],
      [2015, "var [a] = b;", "1:5 Unexpected token ["],
      [2015, "for (a of b);", "1:8 Unexpected token of"],
      [2015, "function* g() {}", "1:9 Unexpected token *"],
      [2015, "var a = { b };", "1:13 Unexpected token }"],
      [2015, "var a = { b() {} };", "1:12 Unexpected token ("],
      [2015, "var a = { [b]: 1 };", "1:11 Unexpected token ["],
      [2015, "[...a];", "1:2 Unexpected token ."],
      [2015, "f(...a);", "1:3 Unexpected token ."],
      [2015, "function f(a = 1) {}", "1:14 Unexpected token ="],
      [2015, "function f(...a) {}", "1:12 Unexpected token ."],
      [2015, "0b1;", "1:2 Identifier directly after number"],
      [2015, "0o7;", "1:2 Identifier directly after number"],
      [2015, "/a/u;", "1:2 Invalid regular expression flag"],
      [2015, "/a/y;", "1:2 Invalid regular expression flag"],
      [2015, "'\\u{61}';", "1:1 Unexpected token"],
      [2016, "a ** b;", "1:4 Unexpected token *"],
      [2016, "a **= b;", "1:4 Unexpected token *="],
      [2017, "async function f() {}", "1:7 Unexpected token function"],
      [2017, "async () => 1;", "1:10 Unexpected token =>"],
      [2017, "f(a,);", "1:5 Unexpected token )"],
      [2017, "function f(a,) {}", "1:14 Unexpected token )"],
      [2017, "var a = { async b() {} };", "1:17 Unexpected token b"],
      [2018, "var a = { ...b };", "1:11 Unexpected token ..."],
      [2018, "var { ...a } = b;", "1:7 Unexpected token ..."],
      [2018, "async function f() { for await (a of b); }", "1:26 Unexpected token await"],
      [2018, "async function* f() {}", "1:15 Unexpected token *"],
      [2018, "/(?<a>b)/;", "1:2 Invalid regular expression: /(?<a>b)/: Invalid group"],
      [2018, "/(?<=a)b/;", "1:2 Invalid regular expression: /(?<=a)b/: Invalid group"],
      [2018, "/a/s;", "1:2 Invalid regular expression flag"],
      [2018, "/\\p{L}/u;", "1:2 Invalid regular expression: /\\p{L}/: Invalid escape"],
      [2019, "try {} catch {}", "1:14 Unexpected token {"],
      [2019, "'\u2028';", "1:1 Unterminated string constant"],
      [2020, "a?.b;", "1:3 Unexpected token ."],
      [2020, "a?.[b];", "1:3 Unexpected token ."],
      [2020, "a?.();", "1:3 Unexpected token ."],
      [2020, "a ?? b;", "1:4 Unexpected token ?"],
      [2020, "1n;", "1:2 Identifier directly after number"],
      [2020, "import('a');", "1:1 'import' and 'export' may appear only with 'sourceType: module'"],
      [2020, "export * as a from 'a';", "1:10 Unexpected token as", "module"],
      [2020, "import.meta;", "1:7 Unexpected token .", "module"],
      [2021, "a ||= b;", "1:5 Unexpected token ="],
      [2021, "a &&= b;", "1:5 Unexpected token ="],
      [2021, "a ??= b;", "1:5 Unexpected token ="],
      [2021, "1_000;", "1:2 Identifier directly after number"],
      [2022, "class A { b = 1; }", "1:13 Unexpected token ="],
      [2022, "class A { b; }", "1:12 Unexpected token ;"],
      [2022, "class A { #b; }", "1:11 Unexpected character '#'"],
      [2022, "class A { #b() {} }", "1:11 Unexpected character '#'"],
      [2022, "class A { static b = 1; }", "1:20 Unexpected token ="],
      [2022, "class A { static {} }", "1:18 Unexpected token {"],
      [2022, "class A { #b; c() { #b in this; } }", "1:11 Unexpected character '#'"],
      [2022, "await 1;", "1:1 Cannot use keyword 'await' outside an async function", "module"],
      [2022, "/a/d;", "1:2 Invalid regular expression flag"],
      [2022, "export { a as 'b' }; var a;", "1:15 Unexpected token 'b'", "module"],
      [2022, "import { 'a' as b } from 'a';", "1:10 Unexpected token 'a'", "module"],
      [2024, "/[a--b]/v;", "1:2 Invalid regular expression flag"],
      [2025, "import a from 'a' with { type: 'json' };", "1:19 Unexpected token with", "module"],
      [2025, "/(?i:a)/;", "1:2 Invalid regular expression: /(?i:a)/: Invalid group"],
      [2025, "/(?<a>b)|(?<a>c)/;", "1:2 Invalid regular expression: /(?<a>b)|(?<a>c)/: Duplicate capture group name"],
      [2025, "import('a', { with: {} });", "1:11 Unexpected token ,"],
      [2026, "{ using a = b; }", "1:9 Unexpected token a"],
      [2026, "async function f() { await using a = b; }", "1:34 Unexpected token a"],
    ];
    const editions = [5, ...Array.from({ length: 12 }, (_, i) => 2015 + i)];
    const objects = editions.flatMap(ecmaVersion =>
      ["script", "module"]
        .filter(sourceType => ecmaVersion > 5 || sourceType === "script")
        .map(sourceType => ({
          files: [`${ecmaVersion}-${sourceType}/*.js`],
          languageOptions: { ecmaVersion, sourceType },
        })),
    );
    const files: Record<string, string> = { "eslint.config.mjs": `export default ${JSON.stringify(objects)};` };
    const expected: Record<string, string[]> = {};
    rows.forEach(([first, code, message, sourceType = "script"], i) => {
      const before = first === 2015 ? 5 : first - 1;
      files[`${before}-${sourceType}/${i}.js`] = files[`${first}-${sourceType}/${i}.js`] = code;
      expected[`${before}-${sourceType}/${i}.js`] = [message.replace(" ", " Parsing error: ")];
      expected[`${first}-${sourceType}/${i}.js`] = [];
    });
    const { raw, exitCode } = await lint(files, ["-f", "json", "."]);
    const results = JSON.parse(raw) as { filePath: string; messages: any[] }[];
    const entries = results
      .filter(it => it.filePath.endsWith(".js"))
      .map(it => [
        it.filePath.replaceAll("\\", "/").split("/").slice(-2).join("/"),
        it.messages.map(it => `${it.line}:${it.column} ${it.message}`),
      ]);
    expect(Object.fromEntries(entries)).toEqual(expected);
    expect(exitCode).toBe(1);
  });

  // Same as ESLint 10.12 with these `rules` and two more lines of config: a plugin named `no-restricted-syntax` that
  // exposes ESLint's own rule under these names.
  describe("no-restricted-syntax/<name> is a separate instance of the rule", () => {
    const moment = { selector: 'ImportDeclaration[source.value="moment"]', message: "Use date-fns." };
    const environment = {
      selector: 'MemberExpression[object.name="process"][property.name="env"]',
      message: "Read the environment in config.js.",
    };
    const rules = {
      "no-restricted-syntax": ["error", "WithStatement"],
      "no-restricted-syntax/no-moment": ["error", moment],
      "no-restricted-syntax/no-env": ["warn", environment],
    };
    const flat = (more = "", all: object = rules) =>
      `export default [{ linterOptions: { reportUnusedDisableDirectives: "warn" }, rules: ${JSON.stringify(all)} }${more}];\n`;
    const code = 'import moment from "moment";\nconst e = process.env.X;\nexport { moment, e };\n';
    const json = async (files: Record<string, string>, ...flags: string[]) =>
      JSON.parse((await lint(files, ["-f", "json", ...flags, "a.js"])).raw)[0].messages;

    test.each([
      [
        "each instance reports under its own name, with its own severity",
        'import moment from "moment";\nconst e = process.env.X;\nexport { moment, e };\n',
        [
          {
            "ruleId": "no-restricted-syntax/no-moment",
            "severity": 2,
            "message": "Use date-fns.",
            "line": 1,
            "column": 1,
            "endLine": 1,
            "endColumn": 29,
            "messageId": "restrictedSyntax",
          },
          {
            "ruleId": "no-restricted-syntax/no-env",
            "severity": 1,
            "message": "Read the environment in config.js.",
            "line": 2,
            "column": 11,
            "endLine": 2,
            "endColumn": 22,
            "messageId": "restrictedSyntax",
          },
        ],
        1,
      ],
      [
        "a disable comment applies only to the instance it names",
        'import moment from "moment"; // eslint-disable-line no-restricted-syntax/no-moment\nconst e = process.env.X; // eslint-disable-line no-restricted-syntax\nconst f = process.env.Y; // eslint-disable-line no-restricted-syntax/no-env\n// eslint-disable-next-line no-restricted-syntax/no-such\nexport { moment, e, f };\n',
        [
          {
            "ruleId": "no-restricted-syntax/no-env",
            "severity": 1,
            "message": "Read the environment in config.js.",
            "line": 2,
            "column": 11,
            "endLine": 2,
            "endColumn": 22,
            "messageId": "restrictedSyntax",
          },
          {
            "ruleId": null,
            "severity": 1,
            "message": "Unused eslint-disable directive (no problems were reported from 'no-restricted-syntax').",
            "line": 2,
            "column": 26,
          },
          {
            "ruleId": "no-restricted-syntax/no-such",
            "severity": 2,
            "message": "Definition for rule 'no-restricted-syntax/no-such' was not found.",
            "line": 4,
            "column": 1,
            "endLine": 4,
            "endColumn": 57,
          },
        ],
        1,
      ],
      [
        "an `/* eslint */` comment changes the severity of one instance",
        '/* eslint no-restricted-syntax/no-env: "off", no-restricted-syntax/no-moment: "warn" */\nimport moment from "moment";\nconst e = process.env.X;\nexport { moment, e };\n',
        [
          {
            "ruleId": "no-restricted-syntax/no-moment",
            "severity": 1,
            "message": "Use date-fns.",
            "line": 2,
            "column": 1,
            "endLine": 2,
            "endColumn": 29,
            "messageId": "restrictedSyntax",
          },
        ],
        0,
      ],
      [
        "an `/* eslint */` comment replaces the options of one instance",
        '/* eslint no-restricted-syntax/no-env: ["error", "ExportNamedDeclaration"] */\nconst e = process.env.X;\nexport { e };\n',
        [
          {
            "ruleId": "no-restricted-syntax/no-env",
            "severity": 2,
            "message": "Using 'ExportNamedDeclaration' is not allowed.",
            "line": 3,
            "column": 1,
            "endLine": 3,
            "endColumn": 14,
            "messageId": "restrictedSyntax",
          },
        ],
        1,
      ],
    ] as [string, string, object[], number][])("%s", async (_, code, messages, exitCode) => {
      const result = await lint({ "eslint.config.js": flat(), "a.js": code }, ["-f", "json", "a.js"]);
      expect(JSON.parse(result.raw)[0].messages).toMatchObject(messages);
      expect(JSON.parse(result.raw)[0].messages).toHaveLength(messages.length);
      expect(result.exitCode).toBe(exitCode);
    });

    test("the name works in a config object with `files`, --rule, --print-config, rulesMeta and suppressions", async () => {
      const off = `, { files: ["a.js"], rules: { "no-restricted-syntax/no-env": "off" } }`;
      expect((await json({ "eslint.config.js": flat(off), "a.js": code })).map((it: any) => it.ruleId)).toEqual([
        "no-restricted-syntax/no-moment",
      ]);
      const files = { "eslint.config.js": flat(), "a.js": code };
      const changed = await json(files, "--rule", 'no-restricted-syntax/no-env: ["error", "ImportDeclaration"]');
      // Both are at 1:1, so their order isn't checked.
      expect(changed.map((it: any) => `${it.line} ${it.severity} ${it.ruleId} ${it.message}`).sort()).toEqual([
        "1 2 no-restricted-syntax/no-env Using 'ImportDeclaration' is not allowed.",
        "1 2 no-restricted-syntax/no-moment Use date-fns.",
      ]);
      const printed = JSON.parse((await lint(files, ["--print-config", "a.js"])).raw).rules;
      expect(
        Object.fromEntries(Object.entries(printed).filter(it => it[0].startsWith("no-restricted-syntax"))),
      ).toEqual({
        "no-restricted-syntax": [2, "WithStatement"],
        "no-restricted-syntax/no-moment": [
          2,
          { "selector": 'ImportDeclaration[source.value="moment"]', "message": "Use date-fns." },
        ],
        "no-restricted-syntax/no-env": [
          1,
          {
            "selector": 'MemberExpression[object.name="process"][property.name="env"]',
            "message": "Read the environment in config.js.",
          },
        ],
      });
      const { metadata } = JSON.parse((await lint(files, ["-f", "json-with-metadata", "a.js"])).raw);
      expect(Object.keys(metadata.rulesMeta)).toEqual([
        "no-restricted-syntax/no-moment",
        "no-restricted-syntax/no-env",
      ]);
      expect(metadata.rulesMeta["no-restricted-syntax/no-moment"].type).toBe("suggestion");
      const suppressed = await lint(files, ["--suppress-all", "a.js"], { reads: ["eslint-suppressions.json"] });
      expect(JSON.parse(suppressed.files["eslint-suppressions.json"])).toEqual({
        "a.js": { "no-restricted-syntax/no-moment": { "count": 1 } },
      });
    });

    test("rejects options that the schema doesn't allow, and the error has the instance's name", async () => {
      const all = { "no-restricted-syntax/no-env": ["error", { nonsense: 1 }] };
      const { stderr, exitCode } = await lint({ "eslint.config.js": flat("", all), "a.js": code }, ["a.js"]);
      expect(stderr).toContain(
        'Key "rules": Key "no-restricted-syntax/no-env":\n\tValue {"nonsense":1} should be string.\n\tValue {"nonsense":1} should NOT have additional properties.\n\t\tUnexpected property "nonsense". Expected properties: "selector", "message".\n\tValue {"nonsense":1} should match exactly one schema in oneOf.',
      );
      expect(exitCode).toBe(2);
    });

    // The rules' own test suites don't cover this. They enable a rule directly and don't validate its options.
    test.each([
      ["import/no-absolute-path", { amd: true }],
      ["import/max-dependencies", { max: 10 }],
      ["import/newline-after-import", { count: 1 }],
      ["import/no-anonymous-default-export", { allowArray: true }],
      ["import/no-dynamic-require", { esmodule: true }],
      ["import/no-nodejs-modules", { allow: ["fs"] }],
      ["import/no-unassigned-import", { allow: ["**/*.css"] }],
    ] as const)("accepts the options of %s with an .oxlintrc.json", async (rule, options) => {
      const config = { plugins: ["import"], categories: { correctness: "off" }, rules: { [rule]: ["error", options] } };
      const files = { ".oxlintrc.json": JSON.stringify(config), "a.js": "export const a = 1;\n" };
      const { stderr, exitCode } = await lint(files, ["a.js"]);
      expect(stderr).not.toContain("should NOT have");
      expect(exitCode).toBe(0);
    });

    test("a plugin named no-restricted-syntax in the config wins", async () => {
      const plugin = `{ rules: { "no-env": { create: context => ({ Program(node) { context.report({ node, message: "theirs" }); } }) } } }`;
      const theirs = `export default [{ plugins: { "no-restricted-syntax": ${plugin} }, rules: { "no-restricted-syntax/no-env": "error" } }];`;
      const messages = await json({ "eslint.config.js": theirs, "a.js": code });
      expect(messages.map((it: any) => `${it.ruleId} ${it.message}`)).toEqual(["no-restricted-syntax/no-env theirs"]);
    });

    test("with an .oxlintrc.json, the name works in the output, in disable comments and in suppressions", async () => {
      const files = {
        ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, rules }),
        "a.js":
          'import moment from "moment";\nconst e = process.env.X; // oxlint-disable-line no-restricted-syntax/no-env\n' +
          "const f = process.env.Y;\nexport { moment, e, f };\n",
      };
      const { stdout, exitCode } = await lint(files, ["-f", "unix", "a.js"]);
      expect(stdout.split("\n").filter(it => it.startsWith("a.js:"))).toEqual([
        "a.js:1:1: Use date-fns. [Error/no-restricted-syntax(no-moment)]",
        "a.js:3:11: Read the environment in config.js. [Warning/no-restricted-syntax(no-env)]",
      ]);
      expect(exitCode).toBe(1);
      const suppressed = await lint(files, ["--suppress-all", "a.js"], { reads: ["oxlint-suppressions.json"] });
      expect(JSON.parse(suppressed.files["oxlint-suppressions.json"])).toEqual({
        "a.js": { "no-restricted-syntax/no-moment": { count: 1 } },
      });
    });
  });

  describe("bulk suppressions", () => {
    const files = {
      "eslint.config.js": config({ "no-debugger": "error" }),
      "a.js": "debugger;\ndebugger;\n",
      "b.js": "debugger;\n",
    };
    const suppressions = (a: number, b: number) =>
      JSON.stringify({ "a.js": { "no-debugger": { count: a } }, "b.js": { "no-debugger": { count: b } } });

    test("--suppress-all records the existing errors and exits with 0", async () => {
      const result = await lint(files, ["--suppress-all"], { reads: ["eslint-suppressions.json"] });
      expect(JSON.parse(result.files["eslint-suppressions.json"]!)).toEqual(JSON.parse(suppressions(2, 1)));
      expect(result.raw).toBe("");
      expect(result.exitCode).toBe(0);
    });

    test("applies eslint-suppressions.json, and reports every error of a rule that has more than the suppressed count", async () => {
      const result = await lint({ ...files, "eslint-suppressions.json": suppressions(1, 1) }, ["-f", "unix"]);
      expect(result.stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]
        <dir>/a.js:2:1: Unexpected 'debugger' statement. [Error/no-debugger]

        2 problems"
      `);
      expect(result.exitCode).toBe(1);
    });

    // Same as ESLint 10.12.0. `stat` says /proc/self/mem is a regular file, but reading it from the start fails.
    test.skipIf(!isLinux)("an unreadable suppressions file fails the run like one that can't be parsed", async () => {
      const result = await lint(files, ["--suppressions-location", "/proc/self/mem"]);
      expect(result.stderr).toContain("Failed to parse suppressions file at /proc/self/mem");
      expect(result.raw).toBe("");
      expect(result.exitCode).toBe(2);
    });

    test("unused suppressions exit with code 2 until --prune-suppressions removes them", async () => {
      const stale = { ...files, "eslint-suppressions.json": suppressions(2, 3) };
      const [plain, passed, pruned] = await Promise.all([
        lint(stale, []),
        lint(stale, ["--pass-on-unpruned-suppressions"]),
        lint(stale, ["--prune-suppressions"], { reads: ["eslint-suppressions.json"] }),
      ]);
      expect(plain.stderr).toContain("There are suppressions left that do not occur anymore.");
      expect({ plain: plain.exitCode, passed: passed.exitCode, pruned: pruned.exitCode }).toEqual({
        plain: 2,
        passed: 0,
        pruned: 0,
      });
      expect(JSON.parse(pruned.files["eslint-suppressions.json"]!)).toEqual(JSON.parse(suppressions(2, 1)));
    });

    test("--suppress-all keeps other files' entries", async () => {
      const others = {
        "gone.js": { "no-var": { count: 4 } },
        "b.js": { "no-debugger": { count: 7 }, "eqeqeq": { count: 1 } },
      };
      const existing = JSON.stringify({ ...others, "a.js": { "no-debugger": { count: 1 } } });
      const result = await lint({ ...files, "eslint-suppressions.json": existing }, ["--suppress-all", "a.js"], {
        reads: ["eslint-suppressions.json"],
      });
      expect(JSON.parse(result.files["eslint-suppressions.json"]!)).toEqual({
        ...others,
        "a.js": { "no-debugger": { count: 2 } },
      });
      expect(result.exitCode).toBe(0);
    });

    // ESLint 10.12.0 accepts any object and writes it back without the values it doesn't understand.
    test.each<[string[]]>([[["--suppress-all"]], [["--prune-suppressions"]], [[]]])(
      "rejects a JSON file that isn't a suppressions file and doesn't modify it: %j",
      async flags => {
        const text = '{ "name": "mine", "version": "1.0.0", "scripts": { "build": "make" } }\n';
        const result = await lint(
          { ...files, "package.json": text },
          [...flags, "--suppressions-location", "package.json"],
          {
            reads: ["package.json"],
            mayFail: true,
          },
        );
        expect(result.files).toEqual({ "package.json": text });
        expect(result.stderr).toContain("Not a suppressions file: <dir>/package.json");
        expect(result.exitCode).toBe(2);
      },
    );
  });

  // Same rule that --fix follows for source files.
  describe("writing the suppressions file and --output-file", () => {
    const inProject = {
      ".git/HEAD": "ref: refs/heads/main\n",
      "eslint.config.js": config({ "no-debugger": "error" }),
      "a.js": "debugger;\n",
    };
    const tree = Object.fromEntries(Object.entries(inProject).map(([name, text]) => [`project/${name}`, text]));
    // One more error than the file has, so --prune-suppressions has something to write.
    const before = JSON.stringify({ "a.js": { "no-debugger": { count: 2 } } });
    /** Flags that write the file at `name`, and the exit code when the write succeeds. */
    const writers: [string, (name: string) => string[], number][] = [
      ["--suppress-all", name => ["--suppress-all", "--suppressions-location", name], 0],
      ["--prune-suppressions", name => ["--prune-suppressions", "--suppressions-location", name], 0],
      ["--output-file", name => ["-f", "unix", "-o", name], 1],
    ];
    const symlinkError = "it is a symlink to a file outside the repository";
    const link = (from: string, to: string, type?: "junction") => (dir: string) =>
      symlinkSync(join(dir, to), join(dir, from), type);

    describe.each(writers)("%s", (flag, flags, exitCode) => {
      // A missing file has nothing to prune, so this flag never creates the file.
      const prunes = flag === "--prune-suppressions";
      const missingFileError = prunes ? "The suppressions file does not exist" : symlinkError;

      test.skipIf(isWindows)("refuses to write through a symlink that points outside the repository", async () => {
        const options = { cwd: "project", before: link("project/f", "outside/f"), reads: ["outside/f"], mayFail: true };
        const [toFile, toNothing] = await Promise.all([
          lint({ ...tree, "outside/f": before }, flags("f"), options),
          lint({ ...tree, "outside/other": "" }, flags("f"), options),
        ]);
        expect([toFile.files, toNothing.files]).toEqual([{ "outside/f": before }, { "outside/f": null }]);
        expect(toFile.stderr).toContain(symlinkError);
        expect(toNothing.stderr).toContain(missingFileError);
        expect([toFile.exitCode, toNothing.exitCode]).toEqual([2, 2]);
      });

      test("refuses to write in a linked directory that points outside the repository", async () => {
        const reads = ["outside/f", "outside/new/f"];
        const options = { cwd: "project", before: link("project/linked", "outside", "junction"), reads, mayFail: true };
        const [existing, missing, inNewDirectory] = await Promise.all([
          lint({ ...tree, "outside/f": before }, flags("linked/f"), options),
          lint({ ...tree, "outside/other": "" }, flags("linked/f"), options),
          lint({ ...tree, "outside/other": "" }, flags("linked/new/f"), options),
        ]);
        expect([existing.files, missing.files, inNewDirectory.files]).toEqual([
          { "outside/f": before, "outside/new/f": null },
          { "outside/f": null, "outside/new/f": null },
          { "outside/f": null, "outside/new/f": null },
        ]);
        expect(existing.stderr).toContain(symlinkError);
        expect(missing.stderr).toContain(missingFileError);
        expect(inNewDirectory.stderr).toContain(missingFileError);
        expect([existing.exitCode, missing.exitCode, inNewDirectory.exitCode]).toEqual([2, 2, 2]);
      });

      test("writes to a path outside the repository if it doesn't contain a link", async () => {
        const result = await lint({ ...tree, "outside/f": before }, flags("../outside/f"), {
          cwd: "project",
          reads: ["outside/f"],
        });
        expect(result.files["outside/f"]).not.toBe(before);
        expect(result.exitCode).toBe(exitCode);
      });

      test("writes in a linked directory that points inside the repository", async () => {
        const result = await lint({ ...tree, "project/real/f": before }, flags("linked/f"), {
          cwd: "project",
          before: link("project/linked", "project/real", "junction"),
          reads: ["project/real/f"],
        });
        expect(result.files["project/real/f"]).not.toBe(before);
        expect(result.exitCode).toBe(exitCode);
      });

      test.skipIf(isWindows)("writes through a symlink that points inside the repository and keeps it", async () => {
        using dir = tempDir("bun-lint", { ...tree, [prunes ? "project/real/f" : "project/real/other"]: before });
        link("project/f", "project/real/f")(String(dir));
        const result = await run(join(String(dir), "project"), flags("f"));
        expect(readFileSync(join(String(dir), "project/real/f"), "utf8")).not.toBe(before);
        expect(lstatSync(join(String(dir), "project/f")).isSymbolicLink()).toBe(true);
        expect(result.exitCode).toBe(exitCode);
      });
    });

    test.skipIf(isWindows)("refuses the default suppressions file if it links outside the repository", async () => {
      const name = "eslint-suppressions.json";
      const options = {
        cwd: "project",
        before: link(`project/${name}`, "outside/f"),
        reads: ["outside/f"],
        mayFail: true,
      };
      const results = await Promise.all([
        lint({ ...tree, "outside/f": before }, ["--suppress-all"], options),
        lint({ ...tree, "outside/f": before }, ["--prune-suppressions"], options),
        lint({ ...tree, "outside/other": "" }, ["--suppress-all"], options),
        lint({ ...tree, "outside/other": "" }, ["--prune-suppressions"], options),
      ]);
      expect(results.map(it => it.files["outside/f"])).toEqual([before, before, null, null]);
      for (const result of results) {
        expect(result.stderr).toContain(symlinkError);
        expect(result.exitCode).toBe(2);
      }
    });

    describe.skipIf(isWindows)("--output-file is a pipe or a device", () => {
      const withOutside = { ...tree, "outside/other": "" };

      /** Runs `bun lint -f unix -o <name>` in `dir`'s project through `sh`. `"$@"` in `script` is the command. */
      async function throughShell(dir: string, script: string, name: string) {
        await using proc = spawn({
          cmd: ["sh", "-c", script, "sh", ...command, "-f", "unix", "-o", name],
          env,
          cwd: join(dir, "project"),
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr };
      }

      /** Creates a named pipe with a reader open, so opening it for writing doesn't block and writes stay buffered. */
      function pipeAt(path: string) {
        expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
        const reader = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
        return { read: () => readFileSync(reader, "utf8"), [Symbol.dispose]: () => closeSync(reader) };
      }

      /** Returns the report printed without the flag, and the exit code. A report file has no trailing newline. */
      async function withoutFlag(dir: string) {
        const { stdout, exitCode } = await run(join(dir, "project"), ["-f", "unix"]);
        expect(stdout).toContain("[Error/no-debugger]");
        return { report: stdout.trimEnd(), exitCode };
      }

      test.each([
        ["/dev/stdout", '{ "$@" 2> /dev/null; echo "exit code $?"; } | cat'],
        ["/dev/stderr", '{ "$@" 2>&1 > /dev/null; echo "exit code $?"; } | cat'],
      ])("writes the report to %s when it's a pipe", async (name, script) => {
        using dir = tempDir("bun-lint", tree);
        const { report, exitCode } = await withoutFlag(String(dir));
        const { stdout } = await throughShell(String(dir), script, name);
        expect(stdout).toStartWith(report);
        expect(stdout).toEndWith(`exit code ${exitCode}\n`);
      });

      // From these directories, /dev/stdout is a link below the working directory, like a link in a checkout.
      test.skipIf(["/.git", "/.jj", "/dev/.git", "/dev/.jj"].some(it => existsSync(it))).each([
        ["/", "/dev/stdout"],
        ["/dev", "stdout"],
      ])("in %s, outside any repository, writes the report to %s when it's a pipe", async (cwd, name) => {
        using dir = tempDir("bun-lint", tree);
        const script = `cd ${cwd}; { "$@" "$OLDPWD/a.js" 2> /dev/null; echo "exit code $?"; } | cat`;
        const { stdout } = await throughShell(String(dir), script, name);
        expect(stdout).toContain("a.js:1:1: Unexpected 'debugger' statement.");
        expect(stdout).toEndWith("exit code 1\n");
      });

      test("-o /dev/null discards the report", async () => {
        const result = await lint(tree, ["-f", "unix", "-o", "/dev/null"], { cwd: "project" });
        expect(result.raw).toBe("");
        expect(result.exitCode).toBe(1);
      });

      test.each([
        ["in the project", "project/pipe", "pipe"],
        ["in the project, through a link in the project", "project/pipe", "link"],
        ["outside the repository, through a path without links", "outside/pipe", "../outside/pipe"],
      ])("writes the report to a named pipe %s", async (_, at, name) => {
        using dir = tempDir("bun-lint", withOutside);
        const expected = await withoutFlag(String(dir));
        using pipe = pipeAt(join(String(dir), at));
        symlinkSync(join(String(dir), at), join(String(dir), "project/link"));
        const { exitCode } = await run(join(String(dir), "project"), ["-f", "unix", "-o", name]);
        expect({ report: pipe.read(), exitCode }).toEqual(expected);
      });

      test("refuses a link in the project to a named pipe outside the repository", async () => {
        using dir = tempDir("bun-lint", withOutside);
        using pipe = pipeAt(join(String(dir), "outside/pipe"));
        link("project/link", "outside/pipe")(String(dir));
        const { stderr, exitCode } = await run(join(String(dir), "project"), ["-f", "unix", "-o", "link"]);
        expect(stderr).toContain(symlinkError);
        expect({ written: pipe.read(), exitCode }).toEqual({ written: "", exitCode: 2 });
      });

      test.each([
        ["/dev/stdout, which is a pipe", "/dev/stdout", '{ "$@"; echo "exit code $?"; } | cat'],
        ["/dev/stdout, which is a device", "/dev/stdout", '"$@" > /dev/null; echo "exit code $?"'],
        ["/dev/null", "/dev/null", '"$@"; echo "exit code $?"'],
      ])("refuses a link in the project to %s", async (_, to, script) => {
        using dir = tempDir("bun-lint", tree);
        symlinkSync(to, join(String(dir), "project/link"));
        const { stdout, stderr } = await throughShell(String(dir), script, "link");
        expect(stderr).toContain(symlinkError);
        expect(stdout).toBe("exit code 2\n");
      });
    });
  });

  describe("--stdin", () => {
    const files = { "eslint.config.js": basic, "src/eslint.config.js": config({ "no-var": "error" }) };

    test("lints standard input as <text>", async () => {
      const { stdout, stderr, exitCode } = await lint(files, ["--stdin"], { stdin: bad });
      expect(stdout).toMatchInlineSnapshot(`
        "<text>
          1:1   warning  Unexpected var, use let or const instead       no-var
          2:5   error    Expected literal to be on the left side of ==  yoda
          2:7   error    Expected '===' and instead saw '=='            eqeqeq
          2:15  error    Unexpected 'debugger' statement                no-debugger

        ✖ 4 problems (3 errors, 1 warning)
          1 error and 1 warning potentially fixable with the \`--fix\` option."
      `);
      expect(stderr).toBe("");
      expect(exitCode).toBe(1);
    });

    test("--stdin-filename determines which config applies", async () => {
      const { stdout } = await lint(files, ["--stdin", "--stdin-filename", "src/new.js", "-f", "unix"], { stdin: bad });
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/src/new.js:1:1: Unexpected var, use let or const instead. [Error/no-var]

        1 problem"
      `);
    });
  });

  describe("formats", () => {
    const files = { "eslint.config.js": basic, "src/a.js": bad };

    // Padding every row to the widest would take 800 MB. ESLint 10.12 throws "RangeError: Invalid string length".
    test("stylish doesn't pad every row to the widest one if the output would be too long for ESLint to print", async () => {
      const names = [Buffer.alloc(200_000, "a").toString(), ...Array.from({ length: 4_000 }, (_, i) => "b" + i)];
      const { raw, exitCode } = await lint(
        {
          "eslint.config.js": `module.exports = [{ rules: { "no-unused-vars": "error" } }];`,
          "a.js": names.map(name => `var ${name};\n`).join(""),
        },
        ["-f", "stylish", "a.js"],
      );
      expect(raw.length).toBeLessThan(1_000_000);
      expect(raw).toContain("'b3999' is defined but never used  no-unused-vars");
      expect(raw).toContain("4001 problems");
      expect(exitCode).toBe(1);
    });

    test("json prints ESLint's result object for each file", async () => {
      const { raw, exitCode } = await lint(files, ["-f", "json", "--rule", "yoda: off", "--rule", "eqeqeq: off"]);
      const results = JSON.parse(raw);
      expect(
        results.map((it: any) => ({
          ...it,
          filePath: it.filePath.replaceAll("\\", "/").replace(/^.*\/(?=src|eslint)/, ""),
        })),
      ).toEqual([
        {
          filePath: "eslint.config.js",
          messages: [],
          suppressedMessages: [],
          errorCount: 0,
          fatalErrorCount: 0,
          warningCount: 0,
          fixableErrorCount: 0,
          fixableWarningCount: 0,
          usedDeprecatedRules: [],
        },
        {
          filePath: "src/a.js",
          messages: [
            expect.objectContaining({
              ruleId: "no-var",
              severity: 1,
              line: 1,
              column: 1,
              endLine: 1,
              endColumn: 10,
              messageId: "unexpectedVar",
            }),
            {
              ruleId: "no-debugger",
              severity: 2,
              message: "Unexpected 'debugger' statement.",
              line: 2,
              column: 15,
              messageId: "unexpected",
              endLine: 2,
              endColumn: 24,
            },
          ],
          suppressedMessages: [],
          errorCount: 1,
          fatalErrorCount: 0,
          warningCount: 1,
          fixableErrorCount: 0,
          fixableWarningCount: 1,
          source: bad,
          usedDeprecatedRules: [],
        },
      ]);
      expect(exitCode).toBe(1);
    });

    test("pretty prints a code frame for each problem", async () => {
      const { stdout } = await lint(files, ["-f", "pretty"]);
      expect(stdout).toMatchInlineSnapshot(`
        "1 | var a = 1
            ^
        warn: Unexpected var, use let or const instead.  no-var
           at src/a.js:1:1

        1 | var a = 1
        2 | if (a == 2) { debugger; }
                ^
        error: Expected literal to be on the left side of ==.  yoda
            at src/a.js:2:5

        1 | var a = 1
        2 | if (a == 2) { debugger; }
                  ^
        error: Expected '===' and instead saw '=='.  eqeqeq
            at src/a.js:2:7

        1 | var a = 1
        2 | if (a == 2) { debugger; }
                          ^
        error: Unexpected 'debugger' statement.  no-debugger
            at src/a.js:2:15"
      `);
    });

    test("agent is the default when AGENT=1 is set", async () => {
      const [explicit, detected] = await Promise.all([
        lint(files, ["-f", "agent"]),
        lint(files, [], { env: { AGENT: "1" } }),
      ]);
      expect(explicit.stdout).toMatchInlineSnapshot(`
        "<warning file="src/a.js" line="1" column="1" rule="no-var" fixable="true">
        Unexpected var, use let or const instead.
        <source>
        1 | var a = 1
            ^^^^^^^^^
        2 | if (a == 2) { debugger; }
        </source>
        </warning>
        <error file="src/a.js" line="2" column="5" rule="yoda" fixable="true">
        Expected literal to be on the left side of ==.
        <source>
        1 | var a = 1
        2 | if (a == 2) { debugger; }
                ^^^^^^
        </source>
        </error>
        <error file="src/a.js" line="2" column="7" rule="eqeqeq">
        Expected '===' and instead saw '=='.
        <source>
        1 | var a = 1
        2 | if (a == 2) { debugger; }
                  ^^
        </source>
        <suggestion>Use '===' instead of '=='.</suggestion>
        </error>
        <error file="src/a.js" line="2" column="15" rule="no-debugger">
        Unexpected 'debugger' statement.
        <source>
        1 | var a = 1
        2 | if (a == 2) { debugger; }
                          ^^^^^^^^^
        </source>
        </error>"
      `);
      expect(detected.stdout).toBe(explicit.stdout);
    });

    test("github is also printed after the report in GitHub Actions", async () => {
      const [explicit, detected] = await Promise.all([
        lint(files, ["-f", "github", "--quiet"]),
        lint(files, ["--quiet"], { env: { GITHUB_ACTIONS: "true" } }),
      ]);
      expect(explicit.stdout).toMatchInlineSnapshot(`
        "::error file=src/a.js,line=2,col=5,endLine=2,endColumn=11,title=yoda::Expected literal to be on the left side of ==.
        ::error file=src/a.js,line=2,col=7,endLine=2,endColumn=9,title=eqeqeq::Expected '===' and instead saw '=='.
        ::error file=src/a.js,line=2,col=15,endLine=2,endColumn=24,title=no-debugger::Unexpected 'debugger' statement."
      `);
      expect(detected.stdout).toContain("✖ 3 problems (3 errors, 0 warnings)");
      expect(detected.stdout).toEndWith(explicit.stdout);
    });

    test.each(["stylish", "unix", "json"])(
      "GitHub Actions annotations aren't written to --output-file or mixed into unix or json output: %s",
      async format => {
        const inActions = { env: { GITHUB_ACTIONS: "true" }, reads: ["report.txt"] };
        const [explicit, plain, toFile, toStdout] = await Promise.all([
          lint(files, ["-f", "github", "--quiet"]),
          lint(files, ["-f", format, "--quiet", "-o", "report.txt"], { reads: ["report.txt"] }),
          lint(files, ["-f", format, "--quiet", "-o", "report.txt"], inActions),
          lint(files, ["-f", format, "--quiet"], { env: { GITHUB_ACTIONS: "true" } }),
        ]);
        expect(toFile.files["report.txt"].replaceAll(/bun-lint_\w+/g, "")).toBe(
          plain.files["report.txt"].replaceAll(/bun-lint_\w+/g, ""),
        );
        expect(toFile.files["report.txt"]).not.toContain("::error");
        expect(toFile.stdout).toBe(explicit.stdout);
        expect(toStdout.stdout.includes("::error")).toBe(format === "stylish");
      },
    );

    test("checkstyle, junit, gitlab and sarif match oxlint's output", async () => {
      const [checkstyle, junit, gitlab, sarif] = await Promise.all(
        ["checkstyle", "junit", "gitlab", "sarif"].map(format => lint(files, ["-f", format, "--rule", "yoda: off"])),
      );
      expect(checkstyle.raw).toStartWith(
        '<?xml version="1.0" encoding="utf-8"?><checkstyle version="4.3"><file name="src/a.js"><error line="1" column="1" severity="warning" message="Unexpected var, use let or const instead." source="eslint(no-var)" />',
      );
      expect(junit.raw).toContain('<testsuite name="src/a.js" tests="3" disabled="0" errors="2" failures="1">');
      expect(JSON.parse(gitlab.raw).map((it: any) => [it.check_name, it.severity, it.location])).toEqual([
        ["eslint(no-var)", "major", { path: "src/a.js", lines: { begin: 1, end: 1 } }],
        ["eslint(eqeqeq)", "critical", { path: "src/a.js", lines: { begin: 2, end: 2 } }],
        ["eslint(no-debugger)", "critical", { path: "src/a.js", lines: { begin: 2, end: 2 } }],
      ]);
      expect(gitlab.raw).toEndWith("\n]");
      expect(junit.raw).toContain('<testsuites name="bun lint" tests="3" failures="1" errors="2">');
      expect(JSON.parse(sarif.raw).runs[0].tool.driver).toMatchObject({
        name: "bun lint",
        version: expect.not.stringContaining("1.87.0"),
        informationUri: "https://bun.com/docs/lint",
        rules: [{ id: "eslint(no-var)" }, { id: "eslint(eqeqeq)" }, { id: "eslint(no-debugger)" }],
      });
      expect(JSON.parse(sarif.raw).runs[0].results.map((it: any) => [it.ruleId, it.level])).toEqual([
        ["eslint(no-var)", "warning"],
        ["eslint(eqeqeq)", "error"],
        ["eslint(no-debugger)", "error"],
      ]);
      expect([checkstyle, junit, gitlab, sarif].map(it => it.exitCode)).toEqual([1, 1, 1, 1]);
    });

    test("pretty groups identical problems when there are more than 50, unless --all is passed", async () => {
      const many = { "eslint.config.js": basic, "a.js": Buffer.alloc(10 * 60, "debugger;\n").toString() };
      const [grouped, all] = await Promise.all([lint(many, ["-f", "pretty"]), lint(many, ["-f", "pretty", "--all"])]);
      expect(grouped.stdout).toMatchInlineSnapshot(`
        "1 | debugger;
            ^
        error: Unexpected 'debugger' statement.  no-debugger
            at a.js:1:1
            60 times in 1 file
                60  a.js:1

        bun lint --all  show every problem"
      `);
      expect(all.stdout.match(/Unexpected 'debugger' statement/g)).toHaveLength(60);
    });

    test("--output-file writes the report to the file instead of stdout", async () => {
      const result = await lint(files, ["-f", "unix", "-o", "reports/lint.txt", "--quiet"], {
        reads: ["reports/lint.txt"],
      });
      expect(result.raw).toBe("");
      expect(result.files["reports/lint.txt"]).toContain("[Error/no-debugger]");
      expect(result.exitCode).toBe(1);
    });

    // Every write to /dev/full fails with ENOSPC, as on a full disk.
    test
      .skipIf(!isLinux)
      .each([[["-f", "json"]], [["--fix-dry-run", "-f", "json"]], [["--print-config", "a.js"]], [["--rules"]]])(
      "exits with code 2 when writing to standard output fails: %j",
      async args => {
        using dir = tempDir("bun-lint", { "eslint.config.js": basic, "a.js": "export {};\n" });
        await using proc = spawn({
          cmd: ["sh", "-c", 'exec "$0" "$@" > /dev/full', ...command, ...args],
          env,
          cwd: String(dir),
          stdin: "ignore",
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(stderr).toContain("error: Cannot write standard output: ENOSPC: ");
        expect(exitCode).toBe(2);
      },
    );

    test("an unknown format exits with code 2", async () => {
      const { stderr, exitCode } = await lint(files, ["-f", "nothing"]);
      expect(stderr).toContain('Unknown format "nothing"\n');
      expect(exitCode).toBe(2);
    });

    test("a syntax error is a fatal problem, and --exit-on-fatal-error exits with code 2", async () => {
      const broken = { "eslint.config.js": basic, "a.js": "const = 1;\n", "b.js": "debugger;\n" };
      const [plain, strict] = await Promise.all([
        lint(broken, ["-f", "json"]),
        lint(broken, ["--exit-on-fatal-error"]),
      ]);
      const [a, b] = JSON.parse(plain.raw);
      expect(a).toMatchObject({
        fatalErrorCount: 1,
        errorCount: 1,
        messages: [{ ruleId: null, fatal: true, severity: 2, line: 1, column: 7 }],
      });
      expect(b).toMatchObject({ errorCount: 1, messages: [{ ruleId: "no-debugger" }] });
      expect({ plain: plain.exitCode, strict: strict.exitCode }).toEqual({ plain: 1, strict: 2 });
    });
  });

  // These are oxlint 1.87's errors. It lints the files that have no error here.
  test("rejects `using` at the top level of a script like oxc", async () => {
    const message = "'using' declarations are not allowed at the top level of a script";
    const cases: Record<string, [code: string, at?: string]> = {
      "a0.js": ["using a = 1;", "1:1"],
      "a1.ts": ["using a = 1;", "1:1"],
      "a2.jsx": ["let b;\n  using a = 1, c = 2;", "2:3"],
      "a3.js": ["'use strict'; using a = 1;", "1:15"],
      "a4.js": ["using a = 1; async function f() { await b; }", "1:1"],
      "a5.js": ["using a = 1; import('x');", "1:1"],
      "a6.ts": ["using a = 1; import x = require('y');", "1:1"],
      "b0.js": ["using a = 1; export {};"],
      "b1.mjs": ["using a = 1;"],
      "b2.cjs": ["using a = 1;"],
      "b3.cts": ["using a = 1;"],
      "b4.js": ["{ using a = 1; }"],
      "b5.js": ["await using a = 1;"],
      "b6.js": ["using a = 1; await b;"],
      "b7.js": ["using a = 1; function f() { import.meta; }"],
      "b8.ts": ["using a = 1; export = a;"],
      "b9.js": ["for (using a of b) {}"],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" } });
    const { stdout } = await lint({ ".oxlintrc.json": oxlintrc, ...files }, ["-f", "unix"]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith("]"))
        .sort(),
    ).toEqual(Object.entries(cases).flatMap(([name, [, at]]) => (at ? [`${name}:${at}: ${message} [Error]`] : [])));
  });

  // Same as oxlint 1.87.
  test("rejects `export =` in a module with other exports like oxc", async () => {
    const cases: Record<string, [code: string, at?: string]> = {
      "a0.ts": ["export const a = 1;\nexport = a;", "2:1"],
      "a1.ts": ["const a = 1;\nexport = a;\nexport const b = 2;", "2:1"],
      "a2.ts": ["const a = 1; export type T = 1; export = a;", "1:33"],
      "a3.ts": ['const a = 1; export * from "x"; export = a;', "1:33"],
      "a4.ts": ["const a = 1; export default 1; export = a;", "1:32"],
      "a5.ts": ["const a = 1; export { a }; export = a;", "1:28"],
      "a6.ts": ["const a = 1; export interface I {} export = a;", "1:36"],
      "a7.ts": ['const a = 1; export import x = require("y"); export = a;', "1:46"],
      "a8.d.ts": ["declare const a: 1; export const b: 1; export = a;", "1:40"],
      "a9.ts": ["const a = 1; export namespace N {} export = a;", "1:36"],
      "b0.ts": ['const a = 1; export type { T } from "x"; export = a;', "1:42"],
      "b1.cts": ["export const a = 1;\nexport = a;", "2:1"],
      "c0.ts": ["const a = 1; export {}; export = a;"],
      "c1.ts": ["const a = 1; export = a; export = a;"],
      "c2.ts": ["const a = 1; export as namespace N; export = a;"],
      "c3.ts": ["const a = 1; export = a;"],
      "c4.ts": ['import x from "y"; export = x;'],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" } });
    const { stdout } = await lint({ ".oxlintrc.json": oxlintrc, ...files }, ["-f", "unix"]);
    const message = "An export assignment cannot be used in a module with other exported elements";
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith("]"))
        .sort(),
    ).toEqual(
      Object.entries(cases).flatMap(([name, [, at]]) => (at ? [`${name}:${at}: ${message} [Error/TS(2309)]`] : [])),
    );
  });

  // Same as oxlint 1.87.
  test("rejects `import defer` of anything but a namespace like oxc", async () => {
    const [defaultImports, namedImports] = [
      ["Default imports", 18058],
      ["Named imports", 18059],
    ].map(([it, code]) => `1:8: ${it} are not allowed in a deferred import. [Error/TS(${code})]`);
    const cases: Record<string, [code: string, refusal?: string]> = {
      "a0.ts": ['import defer x from "m";', defaultImports],
      "a1.ts": ['import defer { a } from "m";', namedImports],
      "a2.js": ['import defer x from "m";', defaultImports],
      "a3.js": ['import defer { a } from "m";', namedImports],
      "a4.ts": ['import defer x, { a } from "m";', defaultImports],
      "a5.ts": ['import defer x, * as n from "m";', defaultImports],
      "b0.ts": ['import defer * as n from "m";'],
      "b1.js": ['import defer * as n from "m";'],
      "b2.ts": ['import defer from "m";'],
      "b3.ts": ['import defer, { a } from "m";'],
      "b4.ts": ['import type defer from "m";'],
      "b5.js": ['import source x from "m";'],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" } });
    const { stdout } = await lint({ ".oxlintrc.json": oxlintrc, ...files }, ["-f", "unix"]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith("]"))
        .sort(),
    ).toEqual(Object.entries(cases).flatMap(([name, [, error]]) => (error ? [`${name}:${error}`] : [])));
  });

  // Same as oxlint 1.87.
  test("rejects `declare` in an ambient context and `for await` outside async code like oxc", async () => {
    const declared = "A 'declare' modifier cannot be used in an already ambient context. [Error/TS(1038)]";
    const forAwaitError =
      "`for await` loops are only allowed within async functions and at the top levels of modules [Error]";
    const cases: Record<string, [code: string, refusal?: string]> = {
      "a0.ts": ["declare namespace A { declare const b: 1; }", `1:23: ${declared}`],
      "a1.ts": ['declare module "m" { declare function f(): void; }', `1:22: ${declared}`],
      "a2.d.ts": ["declare namespace A { declare const b: 1; }", `1:23: ${declared}`],
      "a3.d.ts": ["namespace A { declare const b: 1; }", `1:15: ${declared}`],
      "a4.ts": ["declare namespace A { namespace B { declare let c; } }", `1:37: ${declared}`],
      "a5.ts": ["declare global { declare var x: 1; }\nexport {};", `1:18: ${declared}`],
      "a6.ts": ["declare namespace A { declare class B {} }", `1:23: ${declared}`],
      "a7.ts": ["declare namespace A { declare interface I {} }", `1:23: ${declared}`],
      "a8.ts": ["declare namespace A { const a: 1; declare const b: 1; }", `1:35: ${declared}`],
      "a9.d.ts": ["export namespace A { declare const b: 1; }", `1:22: ${declared}`],
      "b0.d.ts": ["declare const a: 1;"],
      "b1.ts": ["namespace A { declare const b: 1; }"],
      "b2.ts": ["declare namespace A { export declare const b: 1; }"],
      "b3.ts": ["declare class A { declare x: 1; }"],
      "b4.d.ts": ["export declare const a: 1;"],
      "b5.d.ts": ['declare module "m" { export declare const a: 1; }'],
      "c0.ts": ["for await (const x of y) {}", `1:5: ${forAwaitError}`],
      "c1.js": ["for await (const x of y) {}", `1:5: ${forAwaitError}`],
      "c2.cjs": ["for await (const x of y) {}", `1:5: ${forAwaitError}`],
      "c3.ts": ["function f() { for await (const x of y) {} }", `1:20: ${forAwaitError}`],
      "c4.ts": ["{ for await (const x of y) {} }", `1:7: ${forAwaitError}`],
      "c5.js": ["const f = () => { for await (const x of y) {} };", `1:23: ${forAwaitError}`],
      "d0.ts": ["for await (const x of y) {}\nexport {};"],
      "d1.mjs": ["for await (const x of y) {}"],
      "d2.ts": ["async function f() { for await (const x of y) {} }"],
      "d3.ts": ["for await (const x of y) {}\nawait z;"],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" } });
    const { stdout } = await lint({ ".oxlintrc.json": oxlintrc, ...files }, ["-f", "unix"]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith("]"))
        .sort(),
    ).toEqual(Object.entries(cases).flatMap(([name, [, error]]) => (error ? [`${name}:${error}`] : [])));
  });

  // Same as oxlint 1.87.
  test("rejects `with` in TypeScript and wherever oxc treats the code as strict", async () => {
    const cases: Record<string, [code: string, at?: string]> = {
      "a0.mjs": ["with (a) {}", "1:1"],
      "a1.ts": ["with (a) {}", "1:1"],
      "a2.js": ["with (a) {} export {};", "1:1"],
      "a3.js": ["'use strict'; with (a) {}", "1:15"],
      "a4.js": ["function f() { 'use strict'; with (a) {} }", "1:30"],
      "a5.js": ["class A { m() { with (a) {} } }", "1:17"],
      "a6.cts": ["with (a) {}", "1:1"],
      "a7.js": ["with (a) {} import.meta;", "1:1"],
      "a8.js": ["with (a) {} await b;", "1:1"],
      "a9.ts": ["function f() { with (a) {} }", "1:16"],
      "b0.js": ["with (a) {}"],
      "b1.cjs": ["with (a) {}"],
      "b2.jsx": ["with (a) {}"],
    };
    const files = Object.fromEntries(Object.entries(cases).map(([name, [code]]) => [name, code + "\n"]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" } });
    const { stdout } = await lint({ ".oxlintrc.json": oxlintrc, ...files }, ["-f", "unix"]);
    expect(
      stdout
        .split("\n")
        .filter(line => line.endsWith("]"))
        .sort(),
    ).toEqual(
      Object.entries(cases).flatMap(([name, [, at]]) =>
        at ? [`${name}:${at}: 'with' statements are not allowed [Error]`] : [],
      ),
    );
  });

  // Same as oxlint 1.87 with tsgolint 7.0.2003. tsgolint reads the file itself, and oxlint never saw the comments, so
  // the disable comments are ignored.
  test("type-aware rules still run on a file that oxc rejects for an early error", async () => {
    const files = {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["es2022"], types: [] } }),
      ".oxlintrc.json": JSON.stringify({
        plugins: ["typescript"],
        categories: { correctness: "off" },
        rules: {
          "no-var": "error",
          "typescript/no-floating-promises": "error",
          "typescript/no-unnecessary-type-assertion": "error",
        },
      }),
      "a.ts":
        "declare const p: Promise<number>;\nfunction f(a: number, a: number) { return a as number; }\n" +
        "// oxlint-disable-next-line typescript/no-floating-promises\np;\n// oxlint-disable-next-line no-var\nvar y = 1;\n" +
        "export { f, y };\n",
    };
    const flags = ["--type-aware", "--report-unused-disable-directives", "-f", "unix", "a.ts"];
    const reportsIn = (stdout: string) =>
      stdout
        .split("\n")
        .flatMap(it => /^a\.ts:(\d+:\d+): .* \[Error(\/.*)?\]$/.exec(it)?.slice(1, 3).join(" ").trim() ?? []);
    const { stdout, exitCode } = await lint(files, flags);
    expect(reportsIn(stdout).sort()).toEqual([
      "2:12",
      "2:43 /typescript(no-unnecessary-type-assertion)",
      "4:1 /typescript(no-floating-promises)",
    ]);
    expect(exitCode).toBe(1);
    const fixed = await lint(files, ["--fix", ...flags], { reads: ["a.ts"] });
    expect(fixed.files["a.ts"]).toBe(files["a.ts"].replace("a as number", "a"));
  });

  describe("rules that need types", () => {
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "esnext",
          module: "esnext",
          moduleResolution: "bundler",
          lib: ["esnext"],
          types: [],
        },
      }),
      "eslint.config.js": `export default [{
        files: ["**/*.ts"],
        plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
        languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
        rules: { "@typescript-eslint/no-floating-promises": "error", "@typescript-eslint/no-unnecessary-type-assertion": "error" },
      }];`,
      "a.ts": `import { later, text } from "./b";\nlater();\nexport const a = text as string;\n`,
      "b.ts": `export async function later() {}\nexport const text: string = "";\n`,
    };

    test("a run that fails prints a note if the installed typescript is older than the version bun lint emulates", async () => {
      const notes = async (version: string, more: Record<string, string> = {}, ...flags: string[]) => {
        const installed = { "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version }) };
        const { stderr } = await lint({ ...files, ...installed, ...more }, ["-f", "stylish", ...flags]);
        return stderr.split("\n").filter(it => it.startsWith("note: "));
      };
      expect(await notes("5.8.3")).toEqual([
        "note: typescript 5.8.3 is installed, but bun lint checks types like TypeScript 7.1",
      ]);
      expect(await notes("7.0.2")).toEqual([]);
      expect(await notes("5.8.3", {}, "--quiet")).toEqual([]);
      // The run passes, because there are only warnings.
      const warns = files["eslint.config.js"].replaceAll(`"error"`, `"warn"`);
      expect(await notes("5.8.3", { "eslint.config.js": warns })).toEqual([]);
      // No rule needs types.
      const untyped = files["eslint.config.js"].replace(/rules: \{.*\}/, `rules: { "no-debugger": "error" }`);
      expect(await notes("5.8.3", { "eslint.config.js": untyped, "a.ts": "debugger;\n" })).toEqual([]);
    });

    // Same as ESLint 10.12.0 with @typescript-eslint/parser 8.72.0 and TypeScript 5.9.3.
    test("without parserOptions.lib, the names that TypeScript's libraries define are those of the file's tsconfig.json", async () => {
      const tsconfig = (options: object) =>
        JSON.stringify({ compilerOptions: { strict: true, module: "esnext", types: [], ...options } });
      const text = `export type A = [DOMRect, ClientRect, NotThere];\nexport const b = document;\n`;
      const { stdout, exitCode } = await lint(
        {
          "eslint.config.js": `${files["eslint.config.js"].replace(`rules: { `, `rules: { "no-undef": "error", `).slice(0, -2)},
            { files: ["explicit/*.ts"], languageOptions: { parserOptions: { lib: ["es2020"] } } },
          ];`,
          "dom/tsconfig.json": tsconfig({ lib: ["dom", "esnext"] }),
          "dom/a.ts": text,
          "target/tsconfig.json": tsconfig({ target: "es2022" }),
          "target/a.ts": text,
          "only/tsconfig.json": tsconfig({ lib: ["es2020"] }),
          "only/a.ts": text,
          "explicit/tsconfig.json": tsconfig({ lib: ["dom", "esnext"] }),
          "explicit/a.ts": text,
        },
        ["-f", "unix"],
      );
      const undefinedIn = (directory: string) =>
        [...stdout.matchAll(/(\w+)\/a\.ts:\d+:\d+: '(\w+)' is not defined/g)]
          .filter(it => it[1] === directory)
          .map(it => it[2]);
      expect(undefinedIn("dom")).toEqual(["NotThere", "document"]);
      expect(undefinedIn("target")).toEqual(["NotThere", "document"]);
      expect(undefinedIn("only")).toEqual(["DOMRect", "ClientRect", "NotThere", "document"]);
      expect(undefinedIn("explicit")).toEqual(["DOMRect", "ClientRect", "NotThere", "document"]);
      expect(exitCode).toBe(1);
    });

    // The same with TypeScript 5.9.3 and 6.0.3, whose default targets differ: each implies `dom`. Neither knows es2026.
    test.each(["5.9.3", "6.0.3", undefined])(
      "the libraries of a tsconfig.json without a target, or with one that typescript-eslint doesn't know (typescript: %s)",
      async version => {
        const tsconfig = (options: object) =>
          JSON.stringify({ compilerOptions: { strict: true, module: "esnext", types: [], ...options } });
        const text = `export type A = [DOMRect, ClientRect, NotThere];\nexport const b = [document, new Promise(() => {}), new Map()];\n`;
        const { stdout, exitCode } = await lint(
          {
            "eslint.config.js": files["eslint.config.js"].replace(`rules: { `, `rules: { "no-undef": "error", `),
            ...(version && { "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version }) }),
            "none/tsconfig.json": tsconfig({}),
            "none/a.ts": text,
            "target/tsconfig.json": tsconfig({ target: "es2026" }),
            "target/a.ts": text,
            "lib/tsconfig.json": tsconfig({ lib: ["es2026"] }),
            "lib/a.ts": text,
          },
          ["-f", "unix"],
        );
        const undefinedIn = (directory: string) =>
          [...stdout.matchAll(/(\w+)\/a\.ts:\d+:\d+: '(\w+)' is not defined/g)]
            .filter(it => it[1] === directory)
            .map(it => it[2]);
        expect(undefinedIn("none")).toEqual(["NotThere", "document"]);
        expect(undefinedIn("target")).toEqual(["NotThere", "document"]);
        expect(undefinedIn("lib")).toEqual(["DOMRect", "ClientRect", "NotThere", "document"]);
        expect(exitCode).toBe(1);
      },
    );

    // Same as ESLint 10.12.0 with typescript-eslint 8.71.1.
    test("a rule that only a comment turns on gets types too", async () => {
      const { stdout, exitCode } = await lint(
        {
          ...files,
          "eslint.config.js": files["eslint.config.js"].replace(/rules: \{.*\}/, `rules: { "no-debugger": "error" }`),
          "a.ts": `/* eslint @typescript-eslint/no-floating-promises: "error" */\n${files["a.ts"]}`,
        },
        ["-f", "unix", "a.ts", "b.ts"],
      );
      expect(stdout).toContain("a.ts:3:1: Promises must be awaited");
      expect(exitCode).toBe(1);
    });

    test("without a config file, a script and a module get the same libraries", async () => {
      const { stdout, exitCode } = await lint(
        {
          "bunfig.toml": `[lint.rules]\n"no-undef" = "error"\n"@typescript-eslint/no-floating-promises" = "error"\n`,
          "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, lib: ["dom", "esnext"], types: [] } }),
          "script.ts": "let x: ClientRect | NotThere | undefined;\nconsole.log(x);\n",
          "module.ts": "export let x: ClientRect | NotThere | undefined;\n",
        },
        ["-f", "unix"],
      );
      const found = [...stdout.matchAll(/(\w+\.ts):\d+:\d+: '(\w+)' is not defined/g)].map(it => `${it[1]} ${it[2]}`);
      expect(found.sort()).toEqual(["module.ts NotThere", "script.ts NotThere"]);
      expect(exitCode).toBe(1);
    });

    const names = ["Boolean", "CallableFunction", "Function", "IArguments", "NewableFunction", "Number", "Object"];
    const library = (marker: string) =>
      [
        "interface Array<T> { length: number; [n: number]: T }",
        ...[...names, "RegExp", "String"].map(it => `interface ${it} {}`),
        `declare const marker: ${marker};`,
        "",
      ].join("\n");

    // `Element.textContent` is `string | null` up to TypeScript 5.8 and `string` after that. Removing a `!` that's
    // unnecessary with the built-in library would be an error for the project's own compiler.
    test("uses the lib files of the typescript installed in the project", async () => {
      const config = (lib: string) =>
        JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: [lib], types: [] } });
      const { stdout, exitCode } = await lint(
        {
          "eslint.config.js": files["eslint.config.js"],
          "a/tsconfig.json": config("es5"),
          "a/node_modules/typescript/lib/lib.es5.d.ts": library("string | null"),
          "a/a.ts": "export const a = marker!;\n",
          "b/tsconfig.json": config("es5"),
          "b/node_modules/typescript/lib/lib.es5.d.ts": library("string"),
          "b/b.ts": "export const b = marker!;\n",
          // This typescript has no lib.es2022.d.ts, so the built-in library is used, which has no `marker`.
          "c/tsconfig.json": config("es2022"),
          "c/node_modules/typescript/lib/lib.es5.d.ts": library("string"),
          "c/c.ts": "export const c = marker!;\n",
        },
        ["-f", "unix"],
      );
      expect(
        stdout
          .split("\n")
          .filter(it => it.includes("[Error/"))
          .map(it => it.split(": ")[0]),
      ).toEqual(["<dir>/b/b.ts:1:18"]);
      expect(exitCode).toBe(1);
    });

    // TypeScript 7.1 made es2026 the default `target` and moved lib.esnext.array.d.ts to lib.es2026.array.d.ts.
    test.each([
      ["5.9.3", "lib.d.ts", "lib.esnext.array.d.ts"],
      ["6.0.3", "lib.es2025.full.d.ts", "lib.esnext.array.d.ts"],
      ["7.0.2", "lib.es2025.full.d.ts", "lib.esnext.array.d.ts"],
      ["7.1.0", "lib.es2026.full.d.ts", "lib.es2026.array.d.ts"],
    ])("uses the lib files of the installed typescript %s without `lib`", async (version, byDefault, array) => {
      const config = (options: object) =>
        JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [], ...options } });
      const { stdout, exitCode } = await lint(
        {
          "eslint.config.js": files["eslint.config.js"],
          "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version }),
          [`node_modules/typescript/lib/${byDefault}`]: library("string"),
          "node_modules/typescript/lib/lib.esnext.full.d.ts": `/// <reference lib="esnext.array" />\n${library("string")}`,
          [`node_modules/typescript/lib/${array}`]: "declare const moved: string;\n",
          "a/tsconfig.json": config({}),
          "a/a.ts": "export const a = marker!;\n",
          "b/tsconfig.json": config({ target: "esnext", module: "esnext" }),
          "b/b.ts": "export const b = moved!;\n",
        },
        ["-f", "unix"],
      );
      expect(
        stdout
          .split("\n")
          .filter(it => it.includes("[Error/"))
          .map(it => it.split(": ")[0]),
      ).toEqual(["<dir>/a/a.ts:1:18", "<dir>/b/b.ts:1:18"]);
      expect(exitCode).toBe(1);
    });

    describe("a file's globals are the ones that its program's types declare", () => {
      const tsconfig = (options: object, rest: object = {}) =>
        JSON.stringify({
          compilerOptions: { allowJs: true, checkJs: true, noEmit: true, strict: true, ...options },
          ...rest,
        });
      const tree = {
        "tsconfig.json": tsconfig({ lib: ["es2022"], types: ["a"] }),
        "globals.d.ts": "declare global { var mine: string }\nexport {};\n",
        "node_modules/@types/a/package.json": `{ "name": "@types/a", "version": "1.0.0", "types": "index.d.ts" }`,
        "node_modules/@types/a/index.d.ts":
          "declare var fromTypes: string;\ndeclare function alsoFromTypes(): void;\ninterface OnlyAType {}\n",
        "a.js": "console.log(fromTypes, alsoFromTypes, mine, window, typo, OnlyAType, Bun);\n",
      };
      const config = `export default [{
        rules: { "no-undef": "error" },
        languageOptions: { globals: { window: "readonly", mine: "off" } },
      }];`;
      /** Returns `<file> <name>` for each problem that `rule` reports, in output order. */
      const reported = (stdout: string, rule: string) =>
        stdout
          .split("\n")
          .filter(it => it.endsWith(`/${rule}]`))
          .map(it => `${it.split(":")[0].replace("<dir>/", "")} ${/'([^']+)'/.exec(it)![1]}`);

      test.concurrent.each([
        // The types replace the default environments, and this project has neither the DOM library nor Node's types.
        // `Bun` is still defined.
        ["with --infer-globals", {}, ["--infer-globals"], ["console", "window", "typo", "OnlyAType"]],
        ["without --infer-globals", {}, [], ["fromTypes", "alsoFromTypes", "mine", "typo", "OnlyAType"]],
        // Same as ESLint.
        [
          "with a config file",
          { "eslint.config.js": config },
          [],
          ["console", "fromTypes", "alsoFromTypes", "mine", "typo", "OnlyAType", "Bun"],
        ],
        // The types add to the config's globals, and a global that the config turns off stays off.
        [
          "with a config file and --infer-globals",
          { "eslint.config.js": config },
          ["--infer-globals"],
          ["console", "mine", "typo", "OnlyAType", "Bun"],
        ],
      ])("%s", async (_, more, flags, names) => {
        const { stdout, exitCode } = await lint({ ...tree, ...more }, [...flags, "-f", "unix"]);
        expect(reported(stdout, "no-undef")).toEqual(names.map(it => `a.js ${it}`));
        expect(exitCode).toBe(1);
      });

      test("globals from a library or a package are readonly, and so are the project's own except `var` and `let`", async () => {
        const { stdout, exitCode } = await lint(
          {
            ...tree,
            "globals.d.ts":
              "declare var mine: string;\ndeclare let mineLet: 1;\ndeclare const mineConst: 1;\ndeclare function mineFn(): void;\ndeclare class MineClass {}\n",
            "a.js": "fromTypes = mine = mineLet = mineConst = mineFn = MineClass = Array = 1;\n",
          },
          ["-f", "unix", "--infer-globals"],
        );
        expect(reported(stdout, "no-global-assign")).toEqual(
          ["fromTypes", "mineConst", "mineFn", "MineClass", "Array"].map(it => `a.js ${it}`),
        );
        expect(reported(stdout, "no-undef")).toEqual([]);
        expect(exitCode).toBe(0);
      });

      test("a project in which no file can declare a global still gets the globals of its `lib` and `types`", async () => {
        const { "globals.d.ts": _, ...rest } = tree;
        const text = "export {};\nvoid [Array, fromTypes, typo];\n";
        const { stdout, exitCode } = await lint({ ...rest, "a.js": text }, ["-f", "unix", "--infer-globals"]);
        expect(reported(stdout, "no-undef")).toEqual(["a.js typo"]);
        expect(exitCode).toBe(1);
      });

      // TypeScript doesn't report anything in such a file, so nothing guarantees that the globals it uses are declared.
      test("without checkJs, the project's types add to the default environments instead of replacing them", async () => {
        const { stdout, exitCode } = await lint(
          {
            ...tree,
            "tsconfig.json": tsconfig({ lib: ["es2022"], types: ["a"], checkJs: false }),
            "a.js": "void [fromTypes, mine, process, window, typo];\n",
          },
          ["-f", "unix", "--infer-globals"],
        );
        expect(reported(stdout, "no-undef")).toEqual(["a.js typo"]);
        expect(exitCode).toBe(1);
      });

      // The program is already loaded for the type-aware rules, so reading its globals costs nothing extra.
      test("a file linted with --type-aware gets these globals without --infer-globals", async () => {
        const all = { ...tree, "a.ts": "fromTypes = mine = '';\nexport {};\n" };
        const [typed, untyped] = await Promise.all([
          lint(all, ["-f", "unix", "--type-aware", "a.ts"]),
          lint(all, ["-f", "unix", "a.ts"]),
        ]);
        expect(reported(typed.stdout, "no-global-assign")).toEqual(["a.ts fromTypes"]);
        expect(reported(untyped.stdout, "no-global-assign")).toEqual([]);
      });

      // None of the project's files are read until a name is about to be reported.
      describe("--infer-globals=fast picks environments from the compiler options and checks the types before it reports a name", () => {
        const node = {
          "node_modules/@types/node/package.json": `{ "name": "@types/node", "version": "1.0.0", "types": "index.d.ts" }`,
          "node_modules/@types/node/index.d.ts": "declare var process: object;\n",
        };
        test.concurrent.each([
          [
            "reports the same names as --infer-globals",
            { lib: ["es2022"], types: ["a"] },
            "console.log(fromTypes, alsoFromTypes, mine, window, typo, OnlyAType, Bun);\n",
            ["console", "window", "typo", "OnlyAType"],
          ],
          [
            "`lib` sets the ECMAScript edition",
            { lib: ["es5"], types: [] },
            "void [Array, Promise, Map];\n",
            ["Promise", "Map"],
          ],
          [
            "`lib` can add part of an edition",
            { lib: ["es5", "es2015.promise"], types: [] },
            "void [Array, Promise, Map];\n",
            ["Map"],
          ],
          [
            "`target` without `lib` means its edition plus the browser globals",
            { target: "es2020", types: [] },
            "void [window, BigInt, process, WeakRef];\n",
            ["process", "WeakRef"],
          ],
          ["`types` adds Node globals", { lib: ["es2022"], types: ["node"] }, "void [process, window];\n", ["window"]],
          // The project's globals are unknown then, so the default environments apply.
          [
            "`types` lists a package that isn't installed",
            { lib: ["es2022"], types: ["no"] },
            "void [window, typo];\n",
            ["typo"],
          ],
          [
            "a project without checkJs",
            { lib: ["es2022"], types: ["a"], checkJs: false },
            "void [fromTypes, mine, process, window, typo];\n",
            ["typo"],
          ],
        ])("%s", async (_, options, text, names) => {
          const all = { ...tree, ...node, "tsconfig.json": tsconfig(options), "a.js": text };
          const { stdout, exitCode } = await lint(all, ["-f", "unix", "--infer-globals=fast"]);
          expect(reported(stdout, "no-undef")).toEqual(names.map(it => `a.js ${it}`));
          expect(exitCode).toBe(1);
        });

        // The file search has already seen the tsconfig files under the directories it started from. The others are
        // looked up on disk.
        test("finds the same project whether a file is found in a directory or passed as an argument", async () => {
          const all = {
            "tsconfig.json": tsconfig({ lib: ["es2022"], types: [] }),
            "sub/deep/a.js": "void [document, typo];\n",
            "sub/web/tsconfig.json": tsconfig({ lib: ["es2022", "dom"], types: [] }),
            "sub/web/src/b.js": "void [document, typo];\n",
            ".gitignore": "sub/web/tsconfig.json\n",
          };
          const expected = ["sub/deep/a.js document", "sub/deep/a.js typo", "sub/web/src/b.js typo"];
          for (const paths of [["."], ["sub"], ["sub/deep", "sub/web/src"], ["sub/deep/a.js", "sub/web/src/b.js"]]) {
            const { stdout } = await lint(all, ["-f", "unix", "--infer-globals=fast", ...paths]);
            expect(reported(stdout, "no-undef").sort()).toEqual(expected);
          }
        });

        test("`files`, `include`, `exclude` and `references` decide which project a file belongs to", async () => {
          const text = "void [document, typo];\n";
          const bare = { lib: ["es2022"], types: [] };
          const { stdout, exitCode } = await lint(
            {
              "tsconfig.json": JSON.stringify({
                files: [],
                references: [{ path: "./one" }, { path: "./two/other.json" }],
              }),
              "one/tsconfig.json": tsconfig({ ...bare, composite: true }, { include: ["src"], exclude: ["src/not"] }),
              "one/src/in.js": text,
              "one/src/deep/er/in.js": text,
              "one/src/not/out.js": text,
              "one/out.js": text,
              // The project includes `taken.ts` instead.
              "one/src/taken.js": text,
              "one/src/taken.ts": "export {};\n",
              "two/other.json": tsconfig({ ...bare, composite: true }, { files: ["named.js"] }),
              "two/named.js": text,
              "two/out.js": text,
            },
            ["-f", "unix", "--infer-globals=fast"],
          );
          expect(reported(stdout, "no-undef")).toEqual([
            "one/out.js typo",
            "one/src/deep/er/in.js document",
            "one/src/deep/er/in.js typo",
            "one/src/in.js document",
            "one/src/in.js typo",
            "one/src/not/out.js typo",
            "one/src/taken.js typo",
            "two/named.js document",
            "two/named.js typo",
            "two/out.js typo",
          ]);
          expect(exitCode).toBe(1);
        });
      });

      test.concurrent.each(["--infer-globals", "--infer-globals=fast"])(
        "a project with a NUL in a `references` path still works: %s",
        async flag => {
          const { stdout, exitCode } = await lint(
            {
              "jsconfig.json": JSON.stringify({
                compilerOptions: { checkJs: true, lib: ["es2022"] },
                references: [{ path: "./\0sub" }],
              }),
              "a.js": "void [window, Map];\n",
            },
            ["-f", "unix", flag],
          );
          expect(reported(stdout, "no-undef")).toEqual(["a.js window"]);
          expect(exitCode).toBe(1);
        },
      );

      // A pool thread makes the request while the others wait. With references, the request starts its own threads.
      test.concurrent.each(["--infer-globals", "--infer-globals=fast"])(
        "doesn't hang when every pool thread asks for a project with references: %s",
        async flag => {
          const names = Array.from({ length: 24 }, (_, i) => `r${i}`);
          const long = Array.from({ length: 4000 }, (_, i) => `const x${i} = ${i};\nvoid x${i};\n`).join("");
          const all = {
            "tsconfig.json": tsconfig(
              { lib: ["es2022"], types: [] },
              { include: ["*.js", "*.d.ts"], references: names.map(it => ({ path: `./${it}` })) },
            ),
            "g.d.ts": "declare var mine: number;\n",
            "h.d.ts": "declare var alsoMine: number;\n",
            ...Object.fromEntries(
              names.flatMap(it => [
                [`${it}/tsconfig.json`, tsconfig({ lib: ["es2022"], types: [], composite: true, noEmit: false })],
                [`${it}/a.ts`, "export const a = 1;\n"],
              ]),
            ),
            ...Object.fromEntries(
              [1, 2, 3, 4, 5, 6].map(it => [`a${it}.js`, `export {};\n${long}void [mine, alsoMine, typo];\n`]),
            ),
          };
          const args = ["-f", "unix", flag, "--threads", "4", "a1.js", "a2.js", "a3.js", "a4.js", "a5.js", "a6.js"];
          const runs = await Promise.all([1, 2, 3, 4].map(() => lint(all, args, { env: { GOMAXPROCS: "4" } })));
          for (const { stdout } of runs) {
            expect(reported(stdout, "no-undef").sort()).toEqual([1, 2, 3, 4, 5, 6].map(it => `a${it}.js typo`));
          }
        },
      );

      test("each project has its own globals, and a file that no project includes gets the default environments", async () => {
        const text = "void [document, process, typo];\n";
        const { stdout, exitCode } = await lint(
          {
            "web/tsconfig.json": tsconfig({ lib: ["es2022", "dom"], types: [] }, { include: ["src"] }),
            "web/src/a.js": text,
            // In the project's directory, but not included by it.
            "web/build.js": text,
            "cli/tsconfig.json": tsconfig({ lib: ["es2022"], types: [] }),
            "cli/a.js": text,
            "cli/global.ts": "export {};\ndeclare global {\n  var process: object;\n}\n",
            // A script's top-level declarations are visible in every file of the project.
            "old/jsconfig.json": tsconfig({ lib: ["es5"], types: [] }),
            "old/first.js": "var process = {};\nfunction document() {}\n",
            "old/second.js": text,
            "none/a.js": text,
          },
          ["-f", "unix", "--infer-globals"],
        );
        expect(reported(stdout, "no-undef")).toEqual([
          "cli/a.js document",
          "cli/a.js typo",
          "none/a.js typo",
          "old/second.js typo",
          "web/build.js typo",
          "web/src/a.js process",
          "web/src/a.js typo",
        ]);
        expect(exitCode).toBe(1);
      });
    });

    // `strictNullChecks` shows which project a file was checked in. Without it, no-unnecessary-condition reports the
    // condition, and also reports at 0:1 that it needs `strictNullChecks`. Same as ESLint 10.12 with typescript-eslint
    // 8.71.1 under `--fix` or in an editor.
    describe("parserOptions.project picks each file's project", () => {
      const tsconfig = (strict: boolean, include?: string[]) =>
        JSON.stringify({ compilerOptions: { ...JSON.parse(files["tsconfig.json"]).compilerOptions, strict }, include });
      const text = "declare const o: { b: number } | null;\nexport const x = o ? 1 : 2;\n";
      const tree = {
        "tsconfig.json": tsconfig(true),
        "tsconfig.loose.json": tsconfig(false, ["a.ts", "sub"]),
        "tsconfig.strict.json": tsconfig(true, ["a.ts"]),
        "g/a/tsconfig.json": tsconfig(false, ["../x.ts"]),
        "g/b/tsconfig.json": tsconfig(true, ["../x.ts"]),
        "g/node_modules/c/tsconfig.json": tsconfig(false, ["../../y.ts"]),
        ...Object.fromEntries(["a.ts", "b.ts", "sub/s.ts", "g/x.ts", "g/y.ts"].map(it => [it, text])),
      };
      test.concurrent.each([
        [`{ projectService: true }`, []],
        [`{ project: true }`, []],
        // It overrides the nearest tsconfig.json. Files that it doesn't include are still checked with the nearest one.
        [`{ project: "./tsconfig.loose.json" }`, ["a.ts", "sub/s.ts"]],
        // The first project that includes the file wins.
        [`{ project: ["./tsconfig.loose.json", "./tsconfig.strict.json"] }`, ["a.ts", "sub/s.ts"]],
        [`{ project: ["./tsconfig.strict.json", "./tsconfig.loose.json"] }`, ["sub/s.ts"]],
        [`{ project: ["./g/*/tsconfig.json"] }`, ["g/x.ts"]],
        // An exact path takes priority over a glob's matches, wherever it is in the list.
        [`{ project: ["./g/*/tsconfig.json", "./g/b/tsconfig.json"] }`, []],
        [`{ project: ["./g/**/tsconfig.json"] }`, ["g/x.ts"]],
        [`{ project: ["./g/**/tsconfig.json"], projectFolderIgnoreList: [] }`, ["g/x.ts", "g/y.ts"]],
        [`{ project: ["./*/tsconfig.json"], tsconfigRootDir: "g" }`, ["g/x.ts"]],
        [`{ project: "./tsconfig.loose.json", projectService: true }`, []],
      ])("%s", async (parserOptions, loose) => {
        const config = files["eslint.config.js"]
          .replace("{ projectService: true }", parserOptions)
          .replace(/rules: \{.*\}/, `rules: { "@typescript-eslint/no-unnecessary-condition": "error" }`);
        const { stdout, exitCode } = await lint({ ...tree, "eslint.config.js": config }, ["-f", "unix"]);
        const errorLines = stdout.split("\n").filter(it => it.includes("[Error/"));
        expect(errorLines.map(it => it.split(": ")[0])).toEqual(
          loose.flatMap(it => [`<dir>/${it}:0:1`, `<dir>/${it}:2:18`]),
        );
        expect(exitCode).toBe(loose.length > 0 ? 1 : 0);
      });
    });

    // Every compiler option whose default changed in TypeScript 6.0 in a way that a rule can observe, each in its own
    // project. The expected reports are what ESLint 10.12 with typescript-eslint 8.71.1 prints with TypeScript 5.9.3
    // and with 6.0.3 installed.
    describe("compiler option defaults match the project's installed typescript version", () => {
      const names = ["assignment", "call", "member-access", "return"].map(it => `no-unsafe-${it}`);
      const rules = [...names, "no-unnecessary-condition"].map(it => `"@typescript-eslint/${it}": "error"`).join(", ");
      const config = files["eslint.config.js"].replace(/rules: \{.*\}/, `rules: { ${rules} }`);
      type Probe = { options: object; files: Record<string, string>; with5: string[]; with6: string[] };
      const probes: Record<string, Probe> = {
        // `strict`, which turns on `strictNullChecks`
        "strict": {
          options: {
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022"],
            "module": "esnext",
            "moduleResolution": "bundler",
          },
          files: { "a.ts": "declare const o: { b: number } | null;\nexport const x3 = o ? 1 : 2;\n" },
          with5: ["0:1 no-unnecessary-condition", "2:19 no-unnecessary-condition"],
          with6: [],
        },
        // `useUnknownInCatchVariables` and `noImplicitAny`, which `strict` also turns on
        "catch-variable": {
          options: {
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022"],
            "module": "esnext",
            "moduleResolution": "bundler",
            "strictNullChecks": true,
          },
          files: {
            "a.ts":
              "export function g() { try { return 1; } catch (e) { return e.x; } }\nexport function h(p) { return p.x; }\n",
          },
          with5: [
            "1:53 no-unsafe-return",
            "1:62 no-unsafe-member-access",
            "2:24 no-unsafe-return",
            "2:33 no-unsafe-member-access",
          ],
          with6: ["1:53 no-unsafe-return", "2:24 no-unsafe-return", "2:33 no-unsafe-member-access"],
        },
        // `types`: every installed `@types/*` package, or none
        "types": {
          options: {
            "strict": true,
            "noEmit": true,
            "target": "es2022",
            "lib": ["es2022"],
            "module": "esnext",
            "moduleResolution": "bundler",
          },
          files: {
            "a.ts": "export const x1 = zzz.a;\n",
            "node_modules/@types/zzz/index.d.ts": "declare const zzz: { a: number };\n",
            "node_modules/@types/zzz/package.json":
              '{ "name": "@types/zzz", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: [],
          with6: ["1:14 no-unsafe-assignment", "1:23 no-unsafe-member-access"],
        },
        // `target`, which also picks the default `lib`. ES5 has no `includes`.
        "target": {
          options: { "strict": true, "noEmit": true, "types": [], "module": "esnext", "moduleResolution": "bundler" },
          files: { "a.ts": "export const x1 = [1].includes(1);\n" },
          with5: ["1:14 no-unsafe-assignment", "1:19 no-unsafe-call"],
          with6: [],
        },
        // `module`, which also picks the default `moduleResolution`. `classic` doesn't look in node_modules.
        "module": {
          options: { "strict": true, "noEmit": true, "types": [], "target": "es2022", "lib": ["es2022"] },
          files: {
            "a.ts": 'import { v } from "pkg";\nexport const x1 = v.a;\n',
            "node_modules/pkg/index.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json": '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: [],
        },
        // The default `moduleResolution` with `module: esnext`
        "module-resolution": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022"],
            "module": "esnext",
          },
          files: {
            "a.ts": 'import { v } from "pkg";\nexport const x1 = v.a;\n',
            "node_modules/pkg/index.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json": '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: [],
        },
        // A package's `exports`, which only the newer `moduleResolution` modes read
        "exports-map": {
          options: { "strict": true, "noEmit": true, "types": [], "lib": ["es2022"] },
          files: {
            "a.ts": 'import { v } from "pkg/sub";\nexport const x1 = v.a;\n',
            "node_modules/pkg/lib/s.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json":
              '{ "name": "pkg", "version": "1.0.0", "exports": { "./sub": { "types": "./lib/s.d.ts" } } }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: [],
        },
        // `esModuleInterop`: a default import of `export =`
        "es-module-interop": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022"],
            "module": "commonjs",
            "moduleResolution": "node10",
          },
          files: {
            "a.ts": 'import f from "cjs";\nexport const x1 = f();\n',
            "node_modules/cjs/index.d.ts": "declare function f(): number;\nexport = f;\n",
            "node_modules/cjs/package.json": '{ "name": "cjs", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:19 no-unsafe-call"],
          with6: [],
        },
        // `libReplacement`: `@typescript/lib-dom` in place of lib.dom.d.ts
        "lib-replacement": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022", "dom"],
            "module": "esnext",
            "moduleResolution": "bundler",
          },
          files: {
            "a.ts": "export const x1 = marker.a;\nexport const x2 = document.title;\n",
            "node_modules/@typescript/lib-dom/index.d.ts": "declare const marker: { a: number };\n",
            "node_modules/@typescript/lib-dom/package.json":
              '{ "name": "@typescript/lib-dom", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:28 no-unsafe-member-access"],
          with6: ["1:14 no-unsafe-assignment", "1:26 no-unsafe-member-access"],
        },
        // Options that TypeScript 7.0 removed keep their old meaning as long as an older TypeScript is installed.
        // `baseUrl`: resolves an import that's neither relative nor a package
        "explicit-base-url": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "esnext",
            "moduleResolution": "bundler",
            "baseUrl": "./src",
          },
          files: {
            "a.ts": 'import { v } from "lib/v";\nexport const x1 = v.a;\n',
            "src/lib/v.ts": "export const v = { a: 1 };\n",
          },
          with5: [],
          with6: [],
        },
        // `paths` are relative to `baseUrl`
        "explicit-base-url-paths": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "esnext",
            "moduleResolution": "bundler",
            "baseUrl": "./src",
            "paths": { "@lib/*": ["lib/*"] },
          },
          files: {
            "a.ts": 'import { v } from "@lib/v";\nexport const x1 = v.a;\n',
            "src/lib/v.ts": "export const v = { a: 1 };\n",
          },
          with5: [],
          with6: [],
        },
        // An inherited `baseUrl` is relative to the file that sets it
        "explicit-base-url-extends": {
          options: {},
          files: {
            "a.ts":
              'import { v } from "lib/v";\nimport { w } from "lib/w";\nexport const x1 = v.a;\nexport const x2 = w.a;\n',
            "config/base.json":
              '{ "compilerOptions": { "strict": true, "noEmit": true, "types": [], "lib": ["es2022"], "target": "es2022", "module": "esnext", "moduleResolution": "bundler", "baseUrl": "./src" } }\n',
            "config/src/lib/v.ts": "export const v = { a: 1 };\n",
            "src/lib/w.ts": "export const w = { a: 1 };\n",
            "tsconfig.json": '{"extends": "./config/base.json", "include": ["*.ts"]}',
          },
          with5: ["4:14 no-unsafe-assignment", "4:21 no-unsafe-member-access"],
          with6: ["4:14 no-unsafe-assignment", "4:21 no-unsafe-member-access"],
        },
        // `moduleResolution: node10` ignores `exports`
        "explicit-node10-exports": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "esnext",
            "moduleResolution": "node10",
          },
          files: {
            "a.ts": 'import { v } from "pkg/sub";\nexport const x1 = v.a;\n',
            "node_modules/pkg/lib/s.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json":
              '{ "name": "pkg", "version": "1.0.0", "exports": { "./sub": { "types": "./lib/s.d.ts" } } }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
        },
        // An import with a `resolution-mode` attribute still reads `exports`, with that mode's conditions
        "explicit-node10-resolution-mode": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "esnext",
            "moduleResolution": "node10",
          },
          files: {
            "a.ts":
              'import type { V as I } from "pkg" with { "resolution-mode": "import" };\n' +
              'import type { V as R } from "pkg" with { "resolution-mode": "require" };\n' +
              'import type { V as N } from "pkg";\n' +
              'type T = import("pkg", { with: { "resolution-mode": "import" } }).V;\n' +
              "export const x1 = (v: I) => v.esm;\nexport const x2 = (v: R) => v.cjs;\nexport const x3 = (v: T) => v.esm;\n" +
              "export const x4 = (v: I) => v.cjs;\nexport const x5 = (v: N) => v.esm;\n",
            "node_modules/pkg/c.d.cts": "export interface V {\n  cjs: number;\n}\n",
            "node_modules/pkg/e.d.mts": "export interface V {\n  esm: number;\n}\n",
            "node_modules/pkg/package.json":
              '{ "name": "pkg", "version": "1.0.0", "exports": { ".": { "import": { "types": "./e.d.mts" }, "require": { "types": "./c.d.cts" } } } }\n',
          },
          with5: ["8:29 no-unsafe-return", "9:29 no-unsafe-return", "9:31 no-unsafe-member-access"],
          with6: ["8:29 no-unsafe-return", "9:29 no-unsafe-return", "9:31 no-unsafe-member-access"],
        },
        // `moduleResolution: node` doesn't resolve the package's own name either
        "explicit-node-self-name": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "target": "es2022",
            "lib": ["es2022"],
            "module": "esnext",
            "moduleResolution": "node",
          },
          files: {
            "a.ts": 'import { x } from "p/x";\nexport const x1 = x.a;\n',
            "package.json": '{ "name": "p", "version": "1.0.0", "exports": { "./x": "./src/x.ts" } }\n',
            "src/x.ts": "export const x = { a: 1 };\n",
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
        },
        // `moduleResolution: classic` doesn't look in node_modules
        "explicit-classic": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "esnext",
            "moduleResolution": "classic",
          },
          files: {
            "a.ts": 'import { v } from "pkg";\nexport const x1 = v.a;\n',
            "node_modules/pkg/index.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json": '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
        },
        // `module: amd` implies `moduleResolution: classic`
        "explicit-module-amd": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "amd",
          },
          files: {
            "a.ts": 'import { v } from "pkg";\nexport const x1 = v.a;\n',
            "node_modules/pkg/index.d.ts": "export declare const v: { a: number };\n",
            "node_modules/pkg/package.json": '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
          with6: ["2:14 no-unsafe-assignment", "2:21 no-unsafe-member-access"],
        },
        // `esModuleInterop: false`: no default import of `export =`
        "explicit-interop-false": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "lib": ["es2022"],
            "target": "es2022",
            "module": "commonjs",
            "moduleResolution": "node10",
            "esModuleInterop": false,
            "allowSyntheticDefaultImports": false,
          },
          files: {
            "a.ts": 'import f from "cjs";\nexport const x1 = f();\n',
            "node_modules/cjs/index.d.ts": "declare function f(): number;\nexport = f;\n",
            "node_modules/cjs/package.json": '{ "name": "cjs", "version": "1.0.0", "types": "index.d.ts" }\n',
          },
          with5: ["2:14 no-unsafe-assignment", "2:19 no-unsafe-call"],
          with6: ["2:14 no-unsafe-assignment", "2:19 no-unsafe-call"],
        },
        // `target: es5`, which also picks the ES5 `lib`
        "explicit-target-es5": {
          options: {
            "strict": true,
            "noEmit": true,
            "types": [],
            "target": "es5",
            "module": "esnext",
            "moduleResolution": "bundler",
          },
          files: { "a.ts": "export const x1 = [1].includes(1);\n" },
          with5: ["1:14 no-unsafe-assignment", "1:19 no-unsafe-call"],
          with6: ["1:14 no-unsafe-assignment", "1:19 no-unsafe-call"],
        },
      };
      const projects = Object.entries(probes).flatMap(([name, probe]) => [
        [`${name}/tsconfig.json`, JSON.stringify({ compilerOptions: probe.options, include: ["*.ts"] })],
        ...Object.entries(probe.files).map(([file, text]) => [`${name}/${file}`, text]),
      ]);
      test.each([
        ["5.9.3", "with5"],
        ["6.0.3", "with6"],
      ] as const)(
        "typescript %s",
        async (version, expected) => {
          const installed = { "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version }) };
          const all = { "eslint.config.js": config, ...installed, ...Object.fromEntries(projects) };
          const { stdout } = await lint(all, ["-f", "unix"]);
          const reports = Object.fromEntries(Object.keys(probes).map(name => [name, [] as string[]]));
          for (const line of stdout.split("\n").filter(it => it.includes("[Error/"))) {
            const [path, row, column] = line.split(":");
            reports[path.split("/")[1]].push(`${row}:${column} ${line.slice(line.lastIndexOf("/") + 1, -1)}`);
          }
          expect(reports).toEqual(Object.fromEntries(Object.entries(probes).map(([name, it]) => [name, it[expected]])));
        },
        isDebug || isASAN ? 120_000 : 30_000,
      );
    });

    test("run with the project's types", async () => {
      const { stdout, exitCode } = await lint(files, ["-f", "unix"]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.ts:2:1: Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the \`void\` operator. [Error/@typescript-eslint/no-floating-promises]
        <dir>/a.ts:3:18: This assertion is unnecessary since it does not change the type of the expression. [Error/@typescript-eslint/no-unnecessary-type-assertion]

        2 problems"
      `);
      expect(exitCode).toBe(1);
    });

    test("--fix applies their fixes", async () => {
      const result = await lint(files, ["--fix", "-f", "unix"], { reads: ["a.ts"] });
      expect(result.files).toEqual({
        "a.ts": `import { later, text } from "./b";\nlater();\nexport const a = text;\n`,
      });
      expect(result.stdout).toMatchInlineSnapshot(`
        "<dir>/a.ts:2:1: Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the \`void\` operator. [Error/@typescript-eslint/no-floating-promises]

        1 problem"
      `);
    });

    // Each pass removes one assertion from each file, and both projects read both files.
    test("--fix in two projects that import each other: each pass sees the previous pass's edits to both", async () => {
      const result = await lint(
        {
          "eslint.config.js": files["eslint.config.js"],
          "a/tsconfig.json": files["tsconfig.json"],
          "a/x.ts": `import { text } from "../b/y";\nexport const a = text as string as string as string;\n`,
          "b/tsconfig.json": files["tsconfig.json"],
          "b/y.ts": `import type { a } from "../a/x";\nexport const text: string = "";\nexport const b = text as typeof a as string as typeof a;\n`,
        },
        ["--fix", "-f", "unix"],
        { reads: ["a/x.ts", "b/y.ts"] },
      );
      expect(result).toMatchObject({
        files: {
          "a/x.ts": `import { text } from "../b/y";\nexport const a = text;\n`,
          "b/y.ts": `import type { a } from "../a/x";\nexport const text: string = "";\nexport const b = text;\n`,
        },
        raw: "",
        exitCode: 0,
      });
    });

    test("--no-type-aware skips them", async () => {
      const { raw, exitCode } = await lint(files, ["--no-type-aware"]);
      expect(raw).toBe("");
      expect(exitCode).toBe(0);
    });

    test("type errors aren't reported", async () => {
      const { raw, exitCode } = await lint({ ...files, "a.ts": `export const a: number = "";\n` }, []);
      expect(raw).toBe("");
      expect(exitCode).toBe(0);
    });

    const slow = isDebug || isASAN ? 120_000 : 30_000;

    // True if the file system that holds these tests' temp directories is case-insensitive.
    const foldsCase = (() => {
      using dir = tempDir("bun-lint", { "probe": "" });
      return existsSync(join(String(dir), "PROBE"));
    })();

    // Returns `name:line rule` for every problem. `name` is the lowercased base name, so directory names don't matter.
    async function problems(cwd: string, args: string[], stdin?: string) {
      await using proc = spawn({
        cmd: [...command, "-f", "json", ...args],
        env,
        cwd,
        stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const results: { filePath: string; messages: { ruleId: string; line: number }[] }[] = JSON.parse(stdout || "[]");
      const found = results.flatMap(it =>
        it.messages.map(message => `${basename(it.filePath).toLowerCase()}:${message.line} ${message.ruleId}`),
      );
      return { found: found.sort(), stderr, exitCode };
    }
    const inSrc = {
      "tsconfig.json": files["tsconfig.json"],
      "eslint.config.js": files["eslint.config.js"],
      "src/a.ts": files["a.ts"],
      "src/b.ts": files["b.ts"],
    };
    const both = [
      "a.ts:2 @typescript-eslint/no-floating-promises",
      "a.ts:3 @typescript-eslint/no-unnecessary-type-assertion",
    ];
    // On Windows, a process's working directory keeps the spelling that its parent passed.
    const inUpperCase = (dir: string) => join(dirname(dir), basename(dir).toUpperCase());
    const withLowercaseDrive = (dir: string) => dir[0].toLowerCase() + dir.slice(1);
    // tsconfig.json lists `src/a.ts` as `Src/A.ts`, so that's its name in the program. On a case-sensitive file system
    // each spelling is a separate file, but the type checker folds case anyway, so a lookup of `a.ts` finds `A.TS`.
    const respelled = (text: string) => ({
      ...inSrc,
      "tsconfig.json": JSON.stringify({ ...JSON.parse(files["tsconfig.json"]), files: ["Src/A.ts"] }),
      "src/a.ts": text,
      "src/A.TS": text,
      "Src/A.ts": text,
      "Src/b.ts": files["b.ts"],
    });

    test(
      "run no matter how an argument or the working directory is spelled",
      async () => {
        using dir = tempDir("bun-lint", inSrc);
        const root = String(dir);
        const rows: [cwd: string, args: string[]][] = [
          [root, []],
          [root, ["src"]],
          [root, ["src/a.ts"]],
          [root, [join(root, "src", "a.ts")]],
          [join(root, "src"), ["a.ts"]],
        ];
        if (foldsCase) {
          rows.push(
            [root, ["SRC"]],
            [root, ["SRC/a.ts"]],
            [root, ["src/A.ts"]],
            [root, [join(root, "SRC", "A.ts")]],
            [join(root, "SRC"), ["a.ts"]],
            [inUpperCase(root), []],
          );
        }
        if (isWindows) rows.push([withLowercaseDrive(root), []], [root, ["src\\a.ts"]]);
        const results = [];
        for (const [cwd, args] of rows) {
          const { found, exitCode } = await problems(cwd, args);
          results.push({ cwd, args, found, exitCode });
        }
        expect(results).toEqual(rows.map(([cwd, args]) => ({ cwd, args, found: both, exitCode: 1 })));
      },
      slow,
    );

    // Same as ESLint 10.12.0, which prints "File ignored because no matching configuration was supplied." even on a
    // case-insensitive file system.
    test("`files` patterns are case-sensitive: **/*.ts doesn't match B.TS", async () => {
      using dir = tempDir("bun-lint", { ...inSrc, "src/B.TS": files["a.ts"] });
      expect(await problems(String(dir), [join("src", "B.TS")])).toMatchObject({
        found: ["b.ts:undefined null"],
        exitCode: 0,
      });
    });

    test(
      "run on a file whose path is spelled differently in tsconfig.json",
      async () => {
        using dir = tempDir("bun-lint", respelled(files["a.ts"]));
        expect(await problems(String(dir), ["src/a.ts"])).toMatchObject({ found: both, exitCode: 1 });
      },
      slow,
    );

    // The second pass's text and the stdin text are held in memory under the path as spelled on the command line.
    test(
      "multi-pass --fix and --stdin work no matter how the path is spelled",
      async () => {
        const names = foldsCase ? ["src/a.ts", "SRC/A.ts"] : ["src/a.ts"];
        const results = [];
        for (const name of names) {
          using dir = tempDir("bun-lint", respelled("declare const text: string;\nexport const a = text!!;\n"));
          const fixed = await problems(String(dir), ["--fix", name]);
          const text = readFileSync(join(String(dir), "src/a.ts"), "utf8");
          const piped = await problems(String(dir), ["--stdin", "--stdin-filename", name], files["a.ts"]);
          results.push({
            name,
            left: fixed.found,
            text,
            piped: piped.found,
            exitCodes: [fixed.exitCode, piped.exitCode],
          });
        }
        expect(results).toEqual(
          names.map(name => ({
            name,
            left: [],
            text: "declare const text: string;\nexport const a = text;\n",
            piped: both,
            exitCodes: [0, 1],
          })),
        );
      },
      slow,
    );

    // oxlint checks it in a separate project, whose in-memory config file is in the working directory.
    test(
      "run on a file that no project includes, from any working directory",
      async () => {
        using dir = tempDir("bun-lint", {
          ".oxlintrc.json": JSON.stringify({
            categories: { correctness: "off" },
            rules: { "typescript/no-floating-promises": "error" },
          }),
          "a.ts": "async function later() {}\nlater();\nexport {};\n",
        });
        const root = String(dir);
        const args = ["-c", join(root, ".oxlintrc.json"), "--type-aware", "-f", "unix", join(root, "a.ts")];
        const from = [root, parse(root).root, ...(isWindows ? [inUpperCase(root), withLowercaseDrive(root)] : [])];
        const results = [];
        for (const cwd of from) {
          await using proc = spawn({ cmd: [...command, ...args], env, cwd, stdout: "pipe", stderr: "pipe" });
          const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
          results.push({ cwd, stdout, exitCode });
        }
        const stdout = expect.stringContaining("a.ts:2:1: Promises must be awaited");
        expect(results).toEqual(from.map(cwd => ({ cwd, stdout, exitCode: 1 })));
      },
      slow,
    );

    // `LONG-D~1` is also NTFS's short name for `long-directory-name`, unless short names are disabled for the volume.
    test.each(["LONG-D~1", ...(isWindows ? ["long-directory-name"] : [])])(
      "run in a directory named %s that's reached as LONG-D~1",
      async name => {
        using dir = tempDir(
          "bun-lint",
          Object.fromEntries(Object.entries(inSrc).map(([path, text]) => [`${name}/${path}`, text])),
        );
        const short = join(String(dir), "LONG-D~1");
        if (!existsSync(short)) return;
        expect(await problems(short, [])).toMatchObject({ found: both, exitCode: 1 });
        expect(await problems(String(dir), ["LONG-D~1/src/a.ts"])).toMatchObject({ found: both, exitCode: 1 });
      },
      slow,
    );

    test("multi-pass --fix keeps a file's byte order mark", async () => {
      const result = await lint(
        { ...files, "a.ts": "\uFEFFdeclare const text: string;\nexport const a = text!!;\n" },
        ["--fix"],
        { reads: ["a.ts"] },
      );
      expect(result.files).toEqual({ "a.ts": "\uFEFFdeclare const text: string;\nexport const a = text;\n" });
      expect(result.exitCode).toBe(0);
    });

    test(
      "unicode-bom sees the byte order mark",
      async () => {
        const config = (option: string) =>
          files["eslint.config.js"].replace("rules: {", `rules: { "unicode-bom": ["error", "${option}"],`);
        const text = "export const a = 1;\r\n";
        const rows: [option: string, text: string, found: string[], fixed: string][] = [
          ["never", "\uFEFF" + text, ["a.ts:1 unicode-bom"], text],
          ["never", text, [], text],
          ["always", "\uFEFF" + text, [], "\uFEFF" + text],
          ["always", text, ["a.ts:1 unicode-bom"], "\uFEFF" + text],
        ];
        for (const [option, text, found, fixed] of rows) {
          using dir = tempDir("bun-lint", { ...files, "eslint.config.js": config(option), "a.ts": text });
          expect({ option, text, found: (await problems(String(dir), ["a.ts"])).found }).toEqual({
            option,
            text,
            found,
          });
          await problems(String(dir), ["--fix", "a.ts"]);
          expect({ option, text, fixed: readFileSync(join(String(dir), "a.ts"), "utf8") }).toEqual({
            option,
            text,
            fixed,
          });
        }
      },
      slow,
    );

    // TypeScript strips the mark, so for it the error is at column 14. In oxlint's formats a column counts bytes for
    // every problem, and the mark is three bytes, so it's column 17. (oxlint 1.87.0 places everything that tsgolint
    // reports in such a file three bytes too far left.)
    test("a type error's column counts a leading byte order mark, both from disk and from stdin", async () => {
      const project = {
        "tsconfig.json": files["tsconfig.json"],
        ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" } }),
        "a.ts": `\uFEFFexport const a: number = "";\n`,
      };
      const args = ["--type-aware", "--type-check", "-f", "unix"];
      const read = await lint(project, args);
      const piped = await lint(project, [...args, "--stdin", "--stdin-filename", "a.ts"], { stdin: project["a.ts"] });
      const where = (text: string) => /a\.ts:\d+:\d+: Type 'string'/.exec(text)?.[0];
      expect([where(read.raw), where(piped.raw)]).toEqual(["a.ts:1:17: Type 'string'", "a.ts:1:17: Type 'string'"]);
    });

    const unchecked = { "tsconfig.json": files["tsconfig.json"], "ok.ts": "export const ok = 1;\n" };
    // Too many for the 18 MB of a thread on Windows as well.
    const calls = Buffer.alloc(200_000 * 4, ".f()").toString();

    // The binder runs out of stack. Without types the linter doesn't need it.
    test.concurrent("--type-check fails a file that's nested too deeply for the type checker", async () => {
      const deep = `const o = { f() { return o; } };\nexport const bad: number = "x";\nexport const a = o${calls};\n`;
      const project = { ...unchecked, "deep.ts": deep };
      const flags = ["--type-aware", "-f", "unix", "deep.ts"];
      const [checked, piped, aware] = await Promise.all([
        lint(project, ["--type-check", ...flags]),
        lint(project, ["--type-check", ...flags.slice(0, -1), "--stdin", "--stdin-filename", "deep.ts"], {
          stdin: deep,
        }),
        lint(project, flags),
      ]);
      for (const { raw, exitCode } of [checked, piped]) {
        expect(raw).toContain(
          "deep.ts:1:1: The code is nested too deeply for the type checker. Type errors in this file may be missing.",
        );
        expect(exitCode).toBe(1);
      }
      expect(aware.stderr).toContain("warn: The code is nested too deeply for the type checker in deep.ts\n");
      expect(aware.exitCode).toBe(0);
    });

    test.concurrent("--type-check has the stack for calls nested 4,000 deep", async () => {
      const nested = Buffer.alloc(8_000, "f(").toString() + "1" + Buffer.alloc(4_000, ")").toString();
      const project = {
        ...unchecked,
        "a.ts": `declare function f<T>(x: T): T;\nexport const a = ${nested};\nexport const wrong: string = 1;\n`,
      };
      const { raw, exitCode } = await lint(project, ["--type-aware", "--type-check", "-f", "unix", "a.ts"]);
      // Where the frames are larger, the parser or the type checker runs out of stack.
      if (!isDebug && !isASAN) expect(raw).not.toMatch(/ran out of stack|nested too deeply/);
      expect(raw).toMatch(/a\.ts:(3:14: Type 'number' is not assignable|1:1: .*(ran out of stack|nested too deeply))/);
      expect(exitCode).toBe(1);
    });

    // It takes all the stack that there is, a quarter of a gigabyte, so nothing runs beside it.
    test.serial("--type-check fails a file in which the type checker ran out of stack", async () => {
      const nested = Buffer.alloc(2_000_000, "[]").toString();
      const project = { ...unchecked, "a.ts": `export type A = number${nested};\nexport const wrong: string = 1;\n` };
      const { raw, exitCode } = await lint(project, ["--type-aware", "--type-check", "-f", "unix", "a.ts"]);
      expect(raw).toContain("a.ts:1:1: The type checker ran out of stack. Type errors in this file may be missing.");
      expect(raw).toContain("a.ts:2:14: Type 'number' is not assignable to type 'string'.");
      expect(exitCode).toBe(1);
    });

    test.concurrent("a rule that looks at several files keeps that error", async () => {
      const deep = `import "./b";\nconst o = { f() { return o; } };\nexport const a = o${calls};\n`;
      const project = {
        "tsconfig.json": files["tsconfig.json"],
        ".oxlintrc.json": JSON.stringify({
          categories: { correctness: "off" },
          plugins: ["import"],
          rules: { "import/no-cycle": "warn" },
        }),
        "a.ts": deep,
        "b.ts": `import "./a";\nexport const b = 1;\n`,
      };
      const { raw, exitCode } = await lint(project, ["--type-aware", "--type-check", "-f", "unix"]);
      expect(raw).toContain("a.ts:1:1: The code is nested too deeply for the type checker.");
      expect(raw).toMatch(/a\.ts:1:\d+: .*import\(no-cycle\)/);
      expect(exitCode).toBe(1);
    });

    // `\` is a separator on Windows.
    test.concurrent.skipIf(isWindows)("--type-check checks a file with a backslash in its name", async () => {
      const project = { ...unchecked, "a\\b.ts": `export const x: number = "s";\n` };
      const flags = ["--type-aware", "--type-check", "-f", "unix", "a\\b.ts"];
      // `a/b.ts` is another file.
      const other = { ...project, "a/b.ts": "export const other: string = 5;\n" };
      const results = await Promise.all([lint(project, flags), lint(other, flags)]);
      for (const { raw, exitCode } of results) {
        expect(raw).toContain("a\\b.ts:1:14: Type 'string' is not assignable to type 'number'.");
        expect(raw).not.toContain("is not assignable to type 'string'");
        expect(exitCode).toBe(1);
      }
    });

    test.concurrent.skipIf(isWindows)(
      "--type-check fails a file in a directory with a backslash in its name, and reports no other file's errors for it",
      async () => {
        const project = {
          ...unchecked,
          "w\\x/a.ts": "export const fine = 1;\n",
          "w/x/a.ts": "export const other: string = 5;\n",
        };
        const flags = ["--type-aware", "-f", "unix", "w\\x/a.ts"];
        const [checked, aware] = await Promise.all([lint(project, ["--type-check", ...flags]), lint(project, flags)]);
        expect(checked.raw).toContain(
          "w\\x/a.ts:1:1: The type checker cannot read this file because a directory in its path has a backslash in its name.",
        );
        expect(checked.raw).not.toContain("is not assignable");
        expect(checked.exitCode).toBe(1);
        expect(aware.stderr).toContain("warn: The type checker cannot read a path that has a backslash");
        expect(aware.exitCode).toBe(0);
      },
    );

    test("multi-file rules like import/no-cycle also run on a file that's linted with types", async () => {
      const { raw, exitCode } = await lint(
        {
          "tsconfig.json": files["tsconfig.json"],
          ".oxlintrc.json": JSON.stringify({
            categories: { correctness: "off" },
            plugins: ["import", "typescript"],
            rules: { "import/no-cycle": "error", "typescript/no-floating-promises": "error" },
          }),
          "a.ts": `import { b } from "./b";\nexport async function a() {}\nb();\n`,
          "b.ts": `import { a } from "./a";\nexport function b() {\n  a();\n}\n`,
        },
        ["--type-aware", "-f", "json"],
      );
      const found = JSON.parse(raw).diagnostics.map((it: any) => `${it.filename}:${it.labels[0].span.line} ${it.code}`);
      expect(found.sort()).toEqual([
        "a.ts:1 import(no-cycle)",
        "b.ts:1 import(no-cycle)",
        "b.ts:3 typescript(no-floating-promises)",
      ]);
      expect(exitCode).toBe(1);
    });

    // a.ts is linted with types, b.ts without.
    test(
      "a JavaScript rule gets the file's absolute path, with and without types",
      async () => {
        const { raw, exitCode } = await lint(
          {
            ...files,
            "eslint.config.js": `import { existsSync } from "node:fs";
            import { isAbsolute, relative } from "node:path";
            const path = { create: context => ({ Program: node => context.report({ node, message: [
              isAbsolute(context.filename), existsSync(context.filename), relative(context.cwd, context.filename),
            ].join(" ") }) }) };
            export default [
              {
                files: ["**/*.ts"],
                plugins: { p: { meta: { name: "p" }, rules: { path } } },
                languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } },
                rules: { "p/path": "error" },
              },
              {
                files: ["a.ts"],
                plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
                languageOptions: { parserOptions: { projectService: true } },
                rules: { "@typescript-eslint/no-floating-promises": "error" },
              },
            ];`,
          },
          ["-f", "json", "a.ts", "b.ts"],
        );
        const messages = JSON.parse(raw).flatMap((it: any) => it.messages.map((m: any) => `${m.ruleId}: ${m.message}`));
        expect(messages.filter((it: string) => it.startsWith("p/"))).toEqual([
          "p/path: true true a.ts",
          "p/path: true true b.ts",
        ]);
        expect(exitCode).toBe(1);
      },
      slow,
    );

    // Same as ESLint, whose `readFile` throws. Without types it was already an error.
    test("an unreadable file is an error", async () => {
      const { "a.ts": _, ...others } = files;
      using dir = tempDir("bun-lint", isLinux ? others : files);
      const path = join(String(dir), "a.ts");
      const everyone = "*S-1-1-0";
      // Opening the link succeeds but reading it fails, even for root.
      if (isLinux) symlinkSync("/proc/self/mem", path);
      // Denies reading its data only. Its attributes can still be read, and it can still be deleted.
      else if (isWindows) Bun.spawnSync({ cmd: ["icacls", path, "/deny", `${everyone}:(RD)`] });
      else chmodSync(path, 0);
      try {
        const canRead = (() => {
          try {
            return readFileSync(path).length >= 0;
          } catch {
            return false;
          }
        })();
        // root on macOS can read it anyway.
        if (canRead) return;
        const { stderr, exitCode } = await problems(String(dir), []);
        expect(stderr).toContain("Cannot read ");
        expect(exitCode).toBe(2);
      } finally {
        if (isWindows) Bun.spawnSync({ cmd: ["icacls", path, "/remove:d", everyone] });
      }
    });

    describe("a referenced project is read from its sources", () => {
      const compilerOptions = {
        ...JSON.parse(files["tsconfig.json"]).compilerOptions,
        noEmit: false,
        composite: true,
        rootDir: "src",
        outDir: "dist",
      };
      // Nothing is built, so it has no `dist`.
      const lib = (directory: string) => ({
        [`packages/${directory}/package.json`]: JSON.stringify({
          name: "lib",
          version: "1.0.0",
          types: "dist/index.d.ts",
        }),
        [`packages/${directory}/tsconfig.json`]: JSON.stringify({ compilerOptions, include: ["src"] }),
        [`packages/${directory}/src/index.ts`]: "export async function later() {}\n",
      });
      const app = `import { later } from "lib";\nlater();\n`;
      // `LIB` and `INDEX.TS` are there for the same reason as in `respelled`.
      const workspace = (reference: string) => ({
        "eslint.config.js": files["eslint.config.js"],
        ...lib("lib"),
        ...lib("LIB"),
        "packages/app/tsconfig.json": JSON.stringify({
          compilerOptions,
          files: ["src/index.ts"],
          references: [{ path: reference }],
        }),
        "packages/app/src/index.ts": app,
        "packages/app/src/INDEX.TS": app,
      });
      // The link's real path spells the drive and the directories the way the system does.
      const rows: [reference: string, cwd: (dir: string) => string][] = [
        ["../lib", dir => dir],
        ["../LIB", dir => dir],
      ];
      if (isWindows) rows.push(["../lib", withLowercaseDrive]);
      test.each(rows)(
        "through a link in node_modules, referenced as %s",
        async (reference, cwd) => {
          using dir = tempDir("bun-lint", workspace(reference));
          const modules = join(String(dir), "packages/app/node_modules");
          mkdirSync(modules, { recursive: true });
          symlinkSync(join(String(dir), "packages/lib"), join(modules, "lib"), "junction");
          expect(await problems(cwd(String(dir)), ["packages/app/src/index.ts"])).toMatchObject({
            found: ["index.ts:2 @typescript-eslint/no-floating-promises"],
            exitCode: 1,
          });
        },
        slow,
      );
    });

    const floatingPromiseConfigs: [config: string, files: Record<string, string>, flags: string[]][] = [
      ["no config", {}, ["--type-aware"]],
      ["eslint.config.js", { "eslint.config.js": files["eslint.config.js"] }, []],
      [
        ".oxlintrc.json",
        {
          ".oxlintrc.json": JSON.stringify({
            categories: { correctness: "off" },
            rules: { "typescript/no-floating-promises": "error" },
          }),
        },
        ["--type-aware"],
      ],
    ];
    const floatingPromiseSource = "export async function save() {\n  return 1;\n}\nsave();\n";

    // `tsc -b` rejects these (TS6202). `tsc -p` and editors accept them, and `bun lint` doesn't build anything either.
    describe("tsconfig.json files with circular references", () => {
      const compilerOptions = {
        ...JSON.parse(files["tsconfig.json"]).compilerOptions,
        noEmit: false,
        composite: true,
        rootDir: "src",
        outDir: "dist",
      };
      const project = (name: string, ...references: string[]) => ({
        [`${name}/tsconfig.json`]: JSON.stringify({
          compilerOptions,
          include: ["src"],
          references: references.map(path => ({ path })),
        }),
        [`${name}/src/index.ts`]: floatingPromiseSource,
      });
      const shapes: [shape: string, files: Record<string, string>, expected: string[]][] = [
        [
          "a cycle of two",
          {
            ...project("a", "../b"),
            ...project("b", "../a"),
            "a/src/use.ts": `import { save } from "../../b/src/index";\nsave();\n`,
          },
          ["a/index.ts:4", "a/use.ts:2", "b/index.ts:4"],
        ],
        ["a project that references itself", project("a", "."), ["a/index.ts:4"]],
        [
          "a cycle of three, a project that references it and one that doesn't",
          {
            ...project("a", "../b"),
            ...project("b", "../c"),
            ...project("c", "../a"),
            ...project("d", "../a"),
            ...project("e"),
          },
          ["a/index.ts:4", "b/index.ts:4", "c/index.ts:4", "d/index.ts:4", "e/index.ts:4"],
        ],
      ];
      describe.each(floatingPromiseConfigs)("%s", (_, config, flags) => {
        describe.each(["1", "8"])("--threads %s", threads => {
          test.each(shapes)("%s", async (_, projects, expected) => {
            const args = ["-f", "unix", "--threads", threads, ...flags];
            const { raw, stderr, exitCode } = await lint({ ...config, ...projects }, args);
            const reports = raw.matchAll(/(\w)[\\/]src[\\/](\w+\.ts:\d+):\d+: .*no-floating-promises/g);
            const found = Array.from(reports, it => `${it[1]}/${it[2]}`);
            expect(found.sort()).toEqual(expected);
            expect(stderr).not.toContain("without type information");
            expect(exitCode).toBe(1);
          });
        });
      });
    });

    // Opening the link succeeds but reading it fails, even for root.
    test.skipIf(!isLinux).each(floatingPromiseConfigs.slice(0, 2))(
      "reports an unreadable tsconfig.json and lints its files without types: %s",
      async (_, config, flags) => {
        const { raw, exitCode } = await lint(
          { ...config, "src/index.ts": "debugger;\n" + floatingPromiseSource },
          ["-f", "unix", "--rule", "no-debugger: error", ...flags],
          { before: dir => symlinkSync("/proc/self/mem", join(dir, "tsconfig.json")) },
        );
        expect(raw).toMatch(/tsconfig\.json:\d+:\d+: Invalid tsconfig: Cannot read file /);
        expect(raw).toContain("no-debugger");
        expect(raw).not.toContain("no-floating-promises");
        expect(exitCode).toBe(1);
      },
    );

    // `subst` gives the directory a drive letter, as in test/cli/check/check.test.ts.
    test.skipIf(!isWindows)(
      "run in a project at the root of a drive",
      async () => {
        using dir = tempDir("bun-lint", {
          ...inSrc,
          "no-project/.oxlintrc.json": JSON.stringify({
            categories: { correctness: "off" },
            rules: { "typescript/no-floating-promises": "error" },
          }),
          "no-project/c.js": "async function later() {}\nlater();\n",
        });
        const subst = (...args: string[]) => Bun.spawnSync({ cmd: ["subst", ...args] }).exitCode === 0;
        const drive = [..."ZYXWVUTSRQ"]
          .map(letter => `${letter}:`)
          .find(drive => !existsSync(`${drive}\\`) && subst(drive, String(dir)));
        expect(drive).toBeDefined();
        try {
          expect((await problems(`${drive}\\`, ["src"])).found).toEqual(both);
          expect((await problems(String(dir), [`${drive}\\src\\a.ts`])).found).toEqual(both);
          // The root's tsconfig.json doesn't include it, and the root has no parent directory.
          await using proc = spawn({
            cmd: [...command, "--type-aware", "-f", "unix", "c.js"],
            env,
            cwd: `${drive}\\no-project`,
            stdout: "pipe",
            stderr: "pipe",
          });
          expect(await proc.stdout.text()).toContain("c.js:2:1: Promises must be awaited");
        } finally {
          subst(drive!, "/D");
        }
      },
      slow,
    );

    // The reasons are what typescript-eslint 8.71 prints, and `undefined` means that it reports nothing. In two rows
    // TypeScript 7, and so tsgolint, differs from TypeScript 6, which typescript-eslint runs on. Those rows expect
    // TypeScript 7's result.
    test("no-deprecated parses a comment's tags the way TypeScript does", async () => {
      const comments: [comment: string, reason: string | undefined][] = [
        ["/** @deprecated a\\@b c */", "a\\@b c"],
        ["/** @deprecated mail a@b.c now */", "mail a@b.c now"],
        ["/** @deprecated x @ y */", "x @ y"],
        ["/** @deprecated x @y z */", "x"],
        ["/** @deprecated `x @y` z */", "`x @y` z"],
        // TypeScript 6: "b` c"
        ["/** text `a @deprecated b` c */", undefined],
        ["/** @deprecated (@see y) */", "(@see y)"],
        // TypeScript 6: "a"
        ["/** @deprecated a @*/", "a @"],
        ["/** text@deprecated no */", undefined],
        ["/** text @deprecated yes */", "yes"],
        ["/** @foo bar@deprecated no */", undefined],
        ["/** @foo `bar @deprecated no` */", undefined],
        ["/** @deprecated a {@link b}\n * c */", "a {@link b}c"],
        ["/**\n * - @deprecated dash\n */", "dash"],
        ['/** @deprecated Use `{ "*": ["./*"] }` instead. */', 'Use `{ "*": ["./*"] }` instead.'],
      ];
      const { raw } = await lint(
        {
          ...files,
          "eslint.config.js": files["eslint.config.js"].replace("no-floating-promises", "no-deprecated"),
          "a.ts":
            comments.map(([comment], i) => `${comment}\nexport function f${i}() {}\n`).join("") +
            comments.map((_, i) => `f${i}();\n`).join(""),
        },
        ["-f", "json"],
      );
      const reported: { message: string }[] = JSON.parse(raw)[0].messages;
      expect(reported.map(it => it.message)).toEqual(
        comments.flatMap(([, reason], i) => (reason === undefined ? [] : [`\`f${i}\` is deprecated. ${reason}`])),
      );
    });

    // TypeScript 7 treats `/** @type {T} */ (e)` in JavaScript as `(e as T)`.
    describe("a JSDoc cast", () => {
      const project = {
        "package.json": `{ "type": "module" }`,
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            strict: true,
            allowJs: true,
            checkJs: true,
            noEmit: true,
            target: "es2023",
            module: "nodenext",
            lib: ["es2023"],
            types: [],
          },
        }),
      };
      const oxlintrc = (rules: string[]) =>
        JSON.stringify({
          categories: { correctness: "off" },
          plugins: ["typescript"],
          rules: Object.fromEntries(rules.map(it => [`typescript/${it}`, "error"])),
        });
      /** Returns `line:column rule` for each report. */
      const reported = (stdout: string) =>
        stdout
          .split("\n")
          .flatMap(it => /:(\d+:\d+): .*[/(]([a-z-]+)\)?\]$/.exec(it)?.slice(1).join(" ") ?? [])
          .sort();
      /** Returns the same list, read from the `// column rule, column rule` comments at the ends of `text`'s lines. */
      const marked = (text: string) =>
        text
          .split("\n")
          .flatMap((line, i) => (line.split(" // ")[1]?.split(", ") ?? []).map(it => `${i + 1}:${it}`))
          .sort();
      const rules = [
        "await-thenable",
        "dot-notation",
        "no-base-to-string",
        "no-confusing-void-expression",
        "no-floating-promises",
        "no-for-in-array",
        "no-misused-promises",
        "no-misused-spread",
        "no-unnecessary-condition",
        "no-unsafe-argument",
        "no-unsafe-assignment",
        "no-unsafe-call",
        "no-unsafe-member-access",
        "no-unsafe-return",
        "no-useless-default-assignment",
        "only-throw-error",
        "prefer-nullish-coalescing",
        "prefer-optional-chain",
        "prefer-promise-reject-errors",
        "restrict-plus-operands",
        "restrict-template-expressions",
        "return-await",
        "strict-boolean-expressions",
        "strict-void-return",
        "switch-exhaustiveness-check",
        "use-unknown-in-catch-callback-variable",
      ];

      test("only-throw-error uses the type that a property access is cast to", async () => {
        const { stdout, exitCode } = await lint(
          {
            ...project,
            ".oxlintrc.json": oxlintrc(["only-throw-error"]),
            "main.mjs": `/** @param {{error?: Error}} result */
export function fail(result) {
  throw /** @type {Error} */ (result.error);
}
`,
            "control.mjs": `/** @param {{error?: Error}} result */
export function fail(result) {
  const error = /** @type {Error} */ (result.error);
  throw error;
}
`,
            "control.ts": `export function fail(result: {error?: Error}) {
  throw result.error as Error;
}
`,
          },
          ["--type-aware", "-f", "unix"],
        );
        expect(reported(stdout)).toEqual([]);
        expect(exitCode).toBe(0);
      });

      // This is what oxlint 1.87 with tsgolint reports.
      test.each([
        [
          "an operand has the type that it's cast to",
          `/** @returns {Promise<number>} */
async function later() { return 1; }
function nothing() {}
/** @param {() => void} callback */
function run(callback) { callback(); }
/**
 * @param {any} any
 * @param {string} text
 * @param {string | undefined} maybe
 * @param {number[]} list
 * @param {{ error?: Error, inner?: { name: string } }} result
 * @param {"a" | "b"} choice
 */
export async function f(any, text, maybe, list, result, choice) {
  await /** @type {number} */ (/** @type {unknown} */ (later())); // 31 await-thenable
  await /** @type {Promise<number>} */ (/** @type {unknown} */ (text));
  /** @type {void} */ (/** @type {unknown} */ (later()));
  /** @type {Promise<void>} */ (/** @type {unknown} */ (text)); // 56 no-floating-promises
  if (/** @type {boolean} */ (/** @type {unknown} */ (later()))) nothing();
  if (/** @type {Promise<boolean>} */ (/** @type {unknown} */ (text))) nothing(); // 63 no-misused-promises, 63 no-unnecessary-condition, 63 strict-boolean-expressions
  if (/** @type {string} */ (maybe)) nothing();
  if (/** @type {string | undefined} */ (text)) nothing(); // 42 strict-boolean-expressions
  run(/** @type {() => void} */ (/** @type {unknown} */ (later)));
  run(/** @type {() => Promise<void>} */ (/** @type {unknown} */ (nothing))); // 42 strict-void-return, 66 no-misused-promises
  for (const key in /** @type {{}} */ (list)) run(() => void key);
  for (const key in /** @type {number[]} */ (any)) run(() => void key); // 3 no-for-in-array
  switch (/** @type {string} */ (choice)) { case "a": break; }
  switch (/** @type {"a" | "b"} */ (text)) { case "a": break; } // 36 switch-exhaustiveness-check
  /** @type {{ run(): void }} */ (any).run();
  /** @type {any} */ (result).run(); // 22 no-unsafe-call, 31 no-unsafe-member-access
  /** @type {() => void} */ (any)();
  /** @type {any} */ (nothing)(); // 22 no-unsafe-call
  run(/** @type {() => void} */ (any));
  run(/** @type {any} */ (nothing)); // 26 no-unsafe-argument
  return [
    /** @type {string} */ (maybe) ?? "", // 28 no-unnecessary-condition
    /** @type {string | undefined} */ (text) ?? "",
    /** @type {string} */ (maybe) || "",
    /** @type {string | undefined} */ (text) || "", // 40 strict-boolean-expressions, 46 prefer-nullish-coalescing
    /** @type {{ name: string }} */ (result.inner)?.name, // 37 no-unnecessary-condition
    /** @type {{ name: string } | undefined} */ (result)?.name,
    \`\${/** @type {string} */ (any)} \${/** @type {{}} */ (text)}\`, // 57 no-base-to-string, 57 restrict-template-expressions
    /** @type {number} */ (any) + 1,
    /** @type {{}} */ (text) + "", // 23 no-base-to-string, 23 restrict-plus-operands
    [.../** @type {string[]} */ (/** @type {unknown} */ (text))],
    [.../** @type {string} */ (/** @type {unknown} */ (list))], // 6 no-misused-spread
  ];
}
/** @param {any} any @returns {string} */
export const safe = any => /** @type {string} */ (any);
/** @param {string} text @returns {string} */
export const unsafe = text => /** @type {any} */ (text); // 50 no-unsafe-return
/** @param {{ error?: Error }} result */
export function fail(result) { throw /** @type {Error} */ (result.error); }
/** @param {Error} error */
export function failWithText(error) { throw /** @type {string} */ (/** @type {unknown} */ (error)); } // 67 only-throw-error
export const rejected = () => Promise.reject(/** @type {Error} */ (/** @type {unknown} */ ("text")));
export const rejectedWithText = () => Promise.reject(/** @type {string} */ (/** @type {unknown} */ (new Error("text")))); // 39 prefer-promise-reject-errors
export async function returned() {
  try { return /** @type {number} */ (/** @type {unknown} */ (later())); } catch { return 1; }
}
export async function returnedPromise() {
  try { return /** @type {Promise<number>} */ (/** @type {unknown} */ (1)); } catch { return 1; } // 71 return-await
}
`,
        ],
        [
          "rules don't look through the cast, inward or outward, same as with `as`",
          `/** @returns {Promise<number>} */
async function later() { return 1; }
function nothing() {}
/**
 * @param {string | undefined} a
 * @param {string | undefined} b
 * @param {boolean} flag
 * @param {{ inner?: { name?: string }, "key": number }} object
 */
export async function f(a, b, flag, object) {
  if (/** @type {boolean} */ (/** @type {unknown} */ (a && b))) nothing(); // 55 strict-boolean-expressions
  if (/** @type {boolean} */ (/** @type {unknown} */ (a || b))) nothing(); // 55 strict-boolean-expressions, 57 prefer-nullish-coalescing
  if (/** @type {boolean} */ (/** @type {unknown} */ (later() && later()))) nothing(); // 55 no-misused-promises, 55 no-unnecessary-condition, 55 strict-boolean-expressions
  /** @type {void} */ (/** @type {unknown} */ (flag ? later() : later()));
  /** @type {Promise<void>} */ (/** @type {unknown} */ (void later())); // 56 no-floating-promises
  /** @type {Promise<void>} */ (/** @type {unknown} */ (await later())); // 56 no-floating-promises
  /** @type {Promise<void>} */ (later().then(nothing, nothing)); // 33 no-floating-promises
  /** @type {unknown} */ (nothing()); // 27 no-confusing-void-expression
  if (!(/** @type {{ name?: string }} */ (object).name)) { // 42 strict-boolean-expressions
    /** @type {{ name?: string }} */ (object).name = "text";
  }
  return [
    object.inner && /** @type {{ name?: string }} */ (object.inner).name,
    /** @type {{ name?: string } | undefined} */ (object.inner) && object.inner.name,
    /** @type {{ name?: string } | undefined} */ (object.inner) && /** @type {{ name?: string } | undefined} */ (object.inner).name, // 50 prefer-optional-chain
    flag && /** @type {string | undefined} */ (object.inner && object.inner.name), // 48 prefer-optional-chain
    object[/** @type {"key"} */ ("key")],
    /** @type {number} */ (/** @type {unknown} */ (nothing())), // 52 no-confusing-void-expression
  ];
}
export async function returned(/** @type {boolean} */ flag) {
  try { return /** @type {number} */ (/** @type {unknown} */ (flag ? later() : later())); } catch { return 1; }
}
export async function awaited() { return /** @type {number} */ (await later()); }
export const caught = () => later().catch(/** @type {(error: any) => void} */ (error => error)); // 89 no-unsafe-return
export const made = () => new Promise((_, reject) => /** @type {(reason: string) => void} */ (reject)("text")); // 94 no-confusing-void-expression
export function optional(value = /** @type {string | undefined} */ (undefined)) { return value; }
`,
        ],
      ])("with an oxlint config, %s", async (_, text) => {
        const { stdout, exitCode } = await lint({ ...project, ".oxlintrc.json": oxlintrc(rules), "a.mjs": text }, [
          "--type-aware",
          "-f",
          "unix",
        ]);
        expect(reported(stdout)).toEqual(marked(text));
        expect(exitCode).toBe(1);
      });

      // This is what oxlint 1.87 with tsgolint reports. It doesn't compare the types of the casts.
      test("with an oxlint config, prefer-optional-chain reports a chain that starts with a cast, in TypeScript too", async () => {
        const text = `type Inner = { name: string };
export const f = (object: { inner?: Inner }) => [
  (object.inner as Inner | undefined) && (object.inner as Inner | undefined).name, // 3 prefer-optional-chain
  (object.inner as Inner | undefined) && (object.inner as Inner | null).name, // 3 prefer-optional-chain
  (<Inner | undefined>object.inner) && (<Inner | undefined>object.inner).name, // 3 prefer-optional-chain
  (object.inner satisfies Inner | undefined) && (object.inner satisfies Inner | undefined).name,
  object.inner && (object.inner as Inner).name,
  (object.inner as Inner | undefined) && object.inner.name,
  (object.inner as Inner | undefined) != null && (object.inner as Inner | undefined).name, // 3 prefer-optional-chain
  !(object.inner as Inner | undefined) || !(object.inner as Inner | undefined).name, // 3 prefer-optional-chain
];
`;
        const { stdout, exitCode } = await lint(
          { ...project, ".oxlintrc.json": oxlintrc(["prefer-optional-chain"]), "a.ts": text },
          ["--type-aware", "-f", "unix"],
        );
        expect(reported(stdout)).toEqual(marked(text));
        expect(exitCode).toBe(1);
      });

      test("--fix keeps the cast that an optional chain starts with", async () => {
        const text = (value: string) =>
          `/** @param {{ inner?: { name: string } }} object */\nexport const f = object => ${value};\n`;
        const cast = "/** @type {{ name: string } | undefined} */ (object.inner)";
        const { files } = await lint(
          {
            ...project,
            ".oxlintrc.json": oxlintrc(["prefer-optional-chain"]),
            "a.mjs": text(`${cast} && ${cast}.name`),
          },
          ["--type-aware", "--fix"],
          { reads: ["a.mjs"] },
        );
        expect(files["a.mjs"]).toBe(text(`${cast}?.name`));
      });

      test("without a config, an operand has the type that it's cast to", async () => {
        const text = `async function later() {}
/** @type {void} */ (/** @type {unknown} */ (later()));
/** @type {Promise<void>} */ (/** @type {unknown} */ (1)); // 30 no-floating-promises
`;
        const { stdout, exitCode } = await lint({ ...project, "a.mjs": text }, [
          "--type-aware",
          "--rule",
          "@typescript-eslint/no-floating-promises: error",
          "-f",
          "unix",
        ]);
        expect(reported(stdout)).toEqual(marked(text));
        expect(exitCode).toBe(1);
      });

      // This is what typescript-eslint 8.71 reports. Its tree has no parentheses, and TypeScript 6 keeps the cast on
      // the parentheses, so the cast only applies where a rule walks from one TypeScript node to the next
      // (`tsNode.initializer`, `tsNode.expression`).
      test("with an ESLint config, an operand keeps its own type", async () => {
        const text = `/** @typedef {() => Promise<void>} Later */
/** @typedef {() => void} Now */
/** @returns {Promise<number>} */
async function later() { return 1; } // 1 require-await
/** @param {Now} callback */
function run(callback) { callback(); }
/**
 * @param {Later} slow
 * @param {Now} fast
 * @param {{ error?: Error, callback: Now }} result
 */
export function f(slow, fast, result) {
  /** @type {void} */ (/** @type {unknown} */ (later())); // 23 no-floating-promises
  /** @type {Now} */
  const a = /** @type {Later} */ (/** @type {unknown} */ (fast));
  /** @type {Now} */
  const b = /** @type {Now} */ (/** @type {unknown} */ (slow));
  /** @type {{ callback: Now }} */
  const c = { callback: /** @type {Later} */ (/** @type {unknown} */ (fast)) }; // 71 no-misused-promises
  /** @type {{ callback: Now }} */
  const d = { callback: /** @type {Now} */ (/** @type {unknown} */ (slow)) };
  const e = { .../** @type {Promise<number>} */ (/** @type {unknown} */ ({})) }; // 74 no-misused-promises
  const g = { .../** @type {{}} */ (later()) };
  run(/** @type {Later} */ (/** @type {unknown} */ (fast)));
  run(/** @type {Now} */ (/** @type {unknown} */ (slow))); // 51 no-misused-promises, 51 strict-void-return
  /** @type {(callback: Later) => void} */ (/** @type {unknown} */ (run))(slow);
  /** @type {(callback: Now) => void} */ (/** @type {unknown} */ (fast))(slow); // 74 no-misused-promises, 74 strict-void-return
  result.callback = /** @type {Later} */ (/** @type {unknown} */ (fast)); // 67 no-misused-promises
  result.callback = /** @type {Now} */ (/** @type {unknown} */ (slow));
  if (a === b) throw /** @type {Error} */ (result.error); // 44 only-throw-error
  return [c, d, e, g];
}
/** @param {Now} fast @returns {Now} */
export function h(fast) { return /** @type {Later} */ (/** @type {unknown} */ (fast)); } // 80 no-misused-promises
/** @param {Later} slow @returns {Now} */
export function i(slow) { return /** @type {Now} */ (/** @type {unknown} */ (slow)); }
export async function j() { return /** @type {Promise<number>} */ (/** @type {unknown} */ (1)); }
export async function k() { return /** @type {number} */ (/** @type {unknown} */ (later())); } // 8 require-await
`;
        const config = `export default [{
          files: ["**/*.mjs"],
          plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" } } },
          languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } },
          rules: {
            "@typescript-eslint/no-floating-promises": "error",
            "@typescript-eslint/no-misused-promises": "error",
            "@typescript-eslint/only-throw-error": "error",
            "@typescript-eslint/require-await": "error",
            "@typescript-eslint/strict-void-return": "error",
          },
        }];`;
        const { stdout, exitCode } = await lint({ ...project, "eslint.config.js": config, "a.mjs": text }, [
          "-f",
          "unix",
        ]);
        expect(reported(stdout)).toEqual(marked(text));
        expect(exitCode).toBe(1);
      });
    });
  });

  describe("the command line", () => {
    test("an unknown flag exits with 2 and suggests a similar one", async () => {
      const { raw, stderr, exitCode } = await lint({ "a.js": "" }, ["--fixx"]);
      expect(raw).toBe("");
      expect(stderr).toContain("Invalid option '--fixx' - perhaps you meant '--fix'?");
      expect(exitCode).toBe(2);
    });

    test("a flag that's missing its value exits with 2", async () => {
      const { stderr, exitCode } = await lint({ "a.js": "" }, ["--format"]);
      expect(stderr).toContain("Value for 'format'");
      expect(exitCode).toBe(2);
    });

    test("arguments after -- are paths", async () => {
      const { stdout } = await lint({ "eslint.config.js": basic, "--fix.js": "debugger;\n" }, [
        "-f",
        "unix",
        "--",
        "--fix.js",
      ]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/--fix.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]

        1 problem"
      `);
    });

    test("--cwd lints that directory", async () => {
      const { stdout } = await lint({ "p/eslint.config.js": basic, "p/a.js": "debugger;\n", "b.js": "debugger;\n" }, [
        "--cwd",
        "p",
        "-f",
        "unix",
      ]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/p/a.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]

        1 problem"
      `);
    });

    test("rules about a specific name are skipped in files that don't mention it", async () => {
      const files = {
        "eslint.config.js": config({ "no-eval": "error" }),
        "a.js": "a();\n",
        "b.ts": "b<T>();\n",
        "c.tsx": "<c />;\n",
      };
      const { stderr, exitCode } = await lint(files, ["--timing"]);
      expect(stderr).toContain("linted without the name filter: 0 files");
      expect(exitCode).toBe(0);
    });

    // Same as ESLint 10.12.
    test("a name that's concatenated from pieces is still found, though no file contains it", async () => {
      const files = {
        "eslint.config.js": config({ "prefer-regex-literals": "error" }),
        "a.js": `new globalThis["Reg" + "Exp"]("a");\n`,
        "b.js": `const { ["Reg" + "Exp"]: R } = globalThis;\nnew R("a");\n`,
        "c.js": `new globalThis[["Reg", "Exp"].join("")]("a");\n`,
        "d.js": `new globalThis.globalThis["Reg" + "Exp"]("a");\n`,
        "e.js": `new window["Reg" + "Exp"]("a");\n`,
      };
      const { stdout } = await lint(files, ["-f", "unix"]);
      expect(stdout).toMatchInlineSnapshot(`
        "<dir>/a.js:1:1: Use a regular expression literal instead of the 'RegExp' constructor. [Error/prefer-regex-literals]
        <dir>/b.js:2:1: Use a regular expression literal instead of the 'RegExp' constructor. [Error/prefer-regex-literals]
        <dir>/c.js:1:1: Use a regular expression literal instead of the 'RegExp' constructor. [Error/prefer-regex-literals]

        3 problems"
      `);
    });

    test("--help lists the flags", async () => {
      const { stdout, exitCode } = await lint({}, ["--help"]);
      expect(stdout).toContain("bun lint");
      expect(stdout).toContain("--max-warnings");
      expect(exitCode).toBe(0);
    });
  });
});

// Matches oxlint 1.87.0.
describe.concurrent("rule behavior that matches oxlint", () => {
  type Diagnostic = { message: string; filename: string; labels: { span: { line: number; column: number } }[] };
  async function reports(files: Record<string, string>, names: string[]) {
    const { diagnostics }: { diagnostics: Diagnostic[] } = JSON.parse(
      (await lint(files, ["-f", "json", ...names])).raw,
    );
    const position = ({ labels: [{ span }] }: Diagnostic) => `${span.line}:${span.column}`;
    const of = (name: string) => diagnostics.filter(it => basename(it.filename) === name);
    return names.map(name =>
      of(name)
        .map(it => `${position(it)} ${it.message}`)
        .sort(),
    );
  }

  test("follows a chain of forty aliases to a variable's initializer", async () => {
    const chain = (name: string, first: string) =>
      [first, ...Array(40).keys()].map((it, at) => `const ${name}${at} = ${at ? name : ""}${it};\n`).join("");
    const rows: [code: string, reports: string[]][] = [
      [
        `${chain("h", "async function (req, res) {}")}app.get("/", h40);\n`,
        ["1:12 Express endpoint handler for `/` should not be `async`."],
      ],
      [`${chain("a", "`t`")}a40.concat(b);\n`, []],
      [`${chain("c", "[1]")}c40.concat(b);\n`, ["42:1 Prefer the spread operator (`...`) over array.concat()"]],
    ];
    const names = rows.map((_, at) => `r${at}.js`);
    const files = {
      ".oxlintrc.json": JSON.stringify({
        plugins: ["oxc", "unicorn"],
        categories: { correctness: "off" },
        rules: { "oxc/no-async-endpoint-handlers": "error", "unicorn/prefer-spread": "error" },
      }),
      ...Object.fromEntries(rows.map(([code], at) => [names[at], code])),
    };
    expect(await reports(files, names)).toEqual(rows.map(row => row[1]));
  });

  // oxlint keeps what a callback reads in a hash table, where a nested function's parameter and a component variable
  // with the same name are separate entries. It lists the missing dependencies in that table's order, and reports at
  // the first one's position.
  test("react/exhaustive-deps: a dependency that a nested function's parameter shadows", async () => {
    const rows: [code: string, reports: string[]][] = [
      [
        "function C({ x, items }) {\n  useEffect(() => {\n    items.map(x => x.id);\n    use(x.id);\n  }, [items]);\n}\n",
        ["4:9 React Hook useEffect has a missing dependency: 'x.id'"],
      ],
      [
        "function C({ x, items }) {\n  useEffect(() => {\n    items.map(x => use(x));\n    use(x);\n  }, [items]);\n}\n",
        ["4:9 React Hook useEffect has a missing dependency: 'x'"],
      ],
      [
        "function C({ x, items }) {\n  useEffect(() => {\n    use(x);\n    items.map(x => use(x));\n  }, [items]);\n}\n",
        ["3:9 React Hook useEffect has a missing dependency: 'x'"],
      ],
      ["function C({ x, items }) {\n  useEffect(() => {\n    items.map(x => use(x));\n  }, [items]);\n}\n", []],
      [
        "function C({ x, items }) {\n  const f = () => {\n    items.map(x => x.id);\n    return x.id;\n  };\n  useEffect(() => {\n    f();\n  }, []);\n}\n",
        ["7:5 React Hook useEffect has a missing dependency: 'f'"],
      ],
      [
        "function C({ r, items }) {\n  useEffect(() => {\n    items.map(r => use(r));\n    use(r.current);\n  }, [items]);\n}\n",
        ["4:9 React Hook useEffect has a missing dependency: 'r'"],
      ],
      [
        "function C({ r, items }) {\n  useEffect(() => {\n    use(r);\n    items.map(r => use(r.current));\n  }, [items]);\n}\n",
        ["3:9 React Hook useEffect has a missing dependency: 'r'"],
      ],
      [
        "const p = 0;\nfunction C({ horizontal }) {\n  const baseline = g(1);\n  return useMemo(\n    () => ({\n      from: ({ x, y, color }) => ({ color: clean(color), x: horizontal ? baseline : x }),\n      update: ({ x, y, color }) => ({ x, y, color: clean(color), opacity: 1 }),\n    }),\n    [],\n  );\n}\n",
        ["6:61 React Hook useMemo has missing dependencies: 'horizontal', and 'baseline'"],
      ],
      [
        "function C({ a, b, c, d, list }) {\n  useEffect(() => {\n    list.map(a => a + 1);\n    list.map(b => b + 1);\n    list.map(c => c + 1);\n    use(a, b, c, d);\n  }, [list]);\n}\n",
        ["6:9 React Hook useEffect has missing dependencies: 'a', 'd', 'c', and 'b'"],
      ],
    ];
    const names = rows.map((_, at) => `r${at}.jsx`);
    const files = {
      ".oxlintrc.json": JSON.stringify({
        plugins: ["react"],
        categories: { correctness: "off" },
        rules: { "react/exhaustive-deps": "error" },
      }),
      ...Object.fromEntries(rows.map(([code], at) => [names[at], code])),
    };
    expect(await reports(files, names)).toEqual(rows.map(row => row[1]));
  });

  // In oxlint's module record, `export { a }` of an imported name is an indirect export with the `import`'s module,
  // name and position. So whatever the rule reports for exports, it reports a second time at that `import`.
  test("no-restricted-imports: reports an import a second time if its name is re-exported", async () => {
    const rows: [options: unknown, code: string, reports: string[]][] = [
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a, b } from "@made/up/slowPart";\nexport const x = a + b;\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a };\nb;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a };\nexport { b };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport { a as c };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport { a as default };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport { a, a as c };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport default a;\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import d from "@made/up/slowPart";\nexport { d };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import * as ns from "@made/up/slowPart";\nexport { ns };\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a as z } from "@made/up/slowPart";\nexport { z };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import d, { a } from "@made/up/slowPart";\nexport { d, a };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nimport { b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "2:1 '@made/up/slowPart' import is restricted from being used.",
          "2:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'export { a };\nimport { a, b } from "@made/up/slowPart";\nb;\n',
        [
          "2:1 '@made/up/slowPart' import is restricted from being used.",
          "2:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nimport { o } from "other";\nexport { a, o };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nimport { o } from "other";\nexport { o };\na;\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport { a };\nexport { b } from "@made/up/slowPart";\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "3:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport { a };\nexport * from "@made/up/slowPart";\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "3:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import "@made/up/slowPart";\nimport { a } from "@made/up/slowPart";\nexport { a };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "2:1 '@made/up/slowPart' import is restricted from being used.",
          "2:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import { a } from "@made/up/slowPart";\nexport function f(a: number) { return a; }\nexport { a };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart" }] },
        'import a = require("@made/up/slowPart");\nexport { a };\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import { a, b } from "@made/up/slowPart";\nimport type { T, V } from "@made/up/slowPart";\nexport { a };\nexport const x: T | V = b;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import { a, b } from "@made/up/slowPart";\nimport type { T, V } from "@made/up/slowPart";\nexport type { T };\nexport const x: V = a + b;\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import type { T } from "@made/up/slowPart";\nexport { T };\n',
        [],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import { a } from "@made/up/slowPart";\nexport type { a };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import { a, type T } from "@made/up/slowPart";\nexport { T };\na;\n',
        ["1:1 '@made/up/slowPart' import is restricted from being used."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowTypeImports": true, "message": "no" }] },
        'import { a, type T } from "@made/up/slowPart";\nexport { a };\nexport type U = T;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
      [
        {
          "patterns": [
            { "regex": "(^@made/up/|/)slowPart(\\.[cm]?[jt]sx?)?$", "allowTypeImports": true, "message": "no" },
          ],
        },
        'import { a, b } from "@made/up/slowPart";\nimport type { T, V } from "@made/up/slowPart";\nexport { a };\nexport const x: T | V = b;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
        ],
      ],
      [
        {
          "patterns": [
            { "regex": "(^@made/up/|/)slowPart(\\.[cm]?[jt]sx?)?$", "allowTypeImports": true, "message": "no" },
          ],
        },
        'import { a, b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
        ],
      ],
      [
        { "patterns": [{ "group": ["@made/up/*"], "allowTypeImports": true, "message": "no" }] },
        'import { a, b } from "@made/up/slowPart";\nimport type { T, V } from "@made/up/slowPart";\nexport { a };\nexport const x: T | V = b;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
        ],
      ],
      [
        { "patterns": [{ "group": ["@made/up/*"], "allowTypeImports": true, "message": "no" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["a"], "message": "no" }] },
        'import { a } from "@made/up/slowPart";\nexport { a, a as c };\n',
        [
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["a"], "message": "no" }] },
        'import { a as z } from "@made/up/slowPart";\nexport { z };\n',
        [
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["a"], "message": "no" }] },
        'import { b as a, a as b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:18 'a' import from '@made/up/slowPart' is restricted.",
          "1:18 'a' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["a"], "message": "no" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a as b, b as a };\n',
        [
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["a"], "message": "no" }] },
        'import d from "@made/up/slowPart";\nexport { d };\n',
        [],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["c", "z", "d"] }] },
        'import d from "@made/up/slowPart";\nexport { d };\n',
        ["1:8 'd' import from '@made/up/slowPart' is restricted."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["c", "z", "d"] }] },
        'import { a as z } from "@made/up/slowPart";\nexport { z };\n',
        [],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["c", "z", "d"] }] },
        'import { a } from "@made/up/slowPart";\nexport { a as c };\n',
        [],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["b", "default", "T", "x y"] }] },
        'import { default as z } from "@made/up/slowPart";\nexport { z };\n',
        [
          "1:10 'default' import from '@made/up/slowPart' is restricted.",
          "1:10 'default' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["b", "default", "T", "x y"] }] },
        'import { "x y" as z } from "@made/up/slowPart";\nexport { z };\n',
        [
          "1:10 'x y' import from '@made/up/slowPart' is restricted.",
          "1:10 'x y' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "importNames": ["b", "default", "T", "x y"] }] },
        'import d from "@made/up/slowPart";\nexport { d };\n',
        ["1:8 'default' import from '@made/up/slowPart' is restricted."],
      ],
      [
        { "paths": [{ "name": "@made/up/slowPart", "allowImportNames": ["a"] }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:13 'b' import from '@made/up/slowPart' is restricted because only a import(s) is/are allowed.",
          "1:13 'b' import from '@made/up/slowPart' is restricted because only a import(s) is/are allowed.",
        ],
      ],
      [
        { "patterns": [{ "regex": "slowPart", "importNamePattern": "^[ad]" }] },
        'import d from "@made/up/slowPart";\nexport { d };\n',
        [
          "1:8 'd' import from '@made/up/slowPart' is restricted from being used by a pattern.",
          "1:8 'default' import from '@made/up/slowPart' is restricted from being used by a pattern.",
        ],
      ],
      [
        { "patterns": [{ "regex": "slowPart", "importNamePattern": "^[ad]" }] },
        'import { a, b } from "@made/up/slowPart";\nexport { a, b };\n',
        [
          "1:10 'a' import from '@made/up/slowPart' is restricted from being used by a pattern.",
          "1:10 'a' import from '@made/up/slowPart' is restricted from being used by a pattern.",
        ],
      ],
      [
        { "patterns": [{ "group": ["@made/up/*"], "importNames": ["a", "default"], "message": "no" }] },
        'import d, { a } from "@made/up/slowPart";\nexport { d, a };\n',
        [
          "1:13 'a' import from '@made/up/slowPart' is restricted from being used by a pattern.",
          "1:13 'a' import from '@made/up/slowPart' is restricted from being used by a pattern.",
          "1:8 'default' import from '@made/up/slowPart' is restricted from being used by a pattern.",
        ],
      ],
      [
        {
          "paths": [
            { "name": "@made/up/slowPart", "message": "one" },
            { "name": "@made/up/slowPart", "importNames": ["a"], "message": "two" },
          ],
        },
        'import { a, b } from "@made/up/slowPart";\nexport { a };\nb;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
          "1:10 'a' import from '@made/up/slowPart' is restricted.",
        ],
      ],
      [
        {
          "paths": [{ "name": "@made/up/slowPart", "message": "p" }],
          "patterns": [{ "regex": "slowPart", "message": "r" }],
        },
        'import { a, b } from "@made/up/slowPart";\nexport { a };\nb;\n',
        [
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used by a pattern.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
          "1:1 '@made/up/slowPart' import is restricted from being used.",
        ],
      ],
    ];
    const names = rows.map((_, at) => `r${at}.ts`);
    const overrides = rows.map(([options], at) => ({
      files: [names[at]],
      rules: { "no-restricted-imports": ["error", options] },
    }));
    const files = {
      ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, overrides }),
      ...Object.fromEntries(rows.map(([, code], at) => [names[at], code])),
    };
    expect(await reports(files, names)).toEqual(rows.map(row => row[2]));
  });

  // An import with no names is a side-effect import, even `import type {} from "m"`.
  // `caseSensitive` only applies to a `group`.
  test("no-restricted-imports: `import type {}` is a side-effect import, and a regex ignores caseSensitive", async () => {
    const rows: [options: unknown, code: string, reports: string[]][] = [
      [
        { "patterns": [{ "regex": "^@made/up/", "allowTypeImports": true }] },
        'import type {} from "@made/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used by a pattern."],
      ],
      [
        { "patterns": [{ "group": ["@made/up/*"], "allowTypeImports": true }] },
        'import type {} from "@made/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used by a pattern."],
      ],
      [
        { "paths": [{ "name": "@made/up/a", "allowTypeImports": true }] },
        'import type {} from "@made/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used."],
      ],
      [
        { "patterns": [{ "regex": "^@made/up/", "allowTypeImports": true }] },
        'import type {} from "@made/up/a";\nimport "@made/up/a";\nimport type { T } from "@made/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used by a pattern."],
      ],
      [
        { "patterns": [{ "regex": "^@made/up/", "allowTypeImports": true }] },
        'import type { T } from "@made/up/a";\nimport type U from "@made/up/a";\nimport { type V } from "@made/up/a";\nexport type {} from "@made/up/a";\n',
        [],
      ],
      [{ "patterns": [{ "regex": "^@MADE/UP/" }] }, 'import a from "@made/up/a";\n', []],
      [{ "patterns": [{ "regex": "^@MADE/UP/", "caseSensitive": false }] }, 'import a from "@made/up/a";\n', []],
      [
        { "patterns": [{ "regex": "^@made/up/", "caseSensitive": false }] },
        'import a from "@made/up/a";\nimport b from "@MADE/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used by a pattern."],
      ],
      [
        { "patterns": [{ "group": ["@MADE/UP/*"] }] },
        'import a from "@made/up/a";\n',
        ["1:1 '@made/up/a' import is restricted from being used by a pattern."],
      ],
      [{ "patterns": [{ "group": ["@MADE/UP/*"], "caseSensitive": true }] }, 'import a from "@made/up/a";\n', []],
    ];
    const names = rows.map((_, at) => `r${at}.ts`);
    const overrides = rows.map(([options], at) => ({
      files: [names[at]],
      rules: { "no-restricted-imports": ["error", options] },
    }));
    const files = {
      ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, overrides }),
      ...Object.fromEntries(rows.map(([, code], at) => [names[at], code])),
    };
    expect(await reports(files, names)).toEqual(rows.map(row => row[2]));
  });

  // This holds whether or not another variable triggers code path analysis. `z` does that in the rows that have it.
  test("no-useless-assignment: `typeof a` in a type doesn't count as a use of `a`", async () => {
    const rows: [code: string, reports: string[]][] = [
      [
        "export {};\nlet a = 1;\ntype T = typeof a;\na = 2;\nuse(a);\n",
        ["2:5 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet a = 1;\nuse(a);\na = 2;\ntype T = typeof a;\n",
        ["4:1 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet a = 1;\nfunction f() {\n  type T = typeof a;\n}\na = 2;\nuse(a);\n",
        ["2:5 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet a = 1;\nuse(a);\na = 2;\nconst f = (x: typeof a) => x;\nf(0);\n",
        ["4:1 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet a = { b: 1 };\nuse(a);\na = { b: 2 };\ntype T = typeof a.b;\n",
        ["4:1 This assigned value is not used in subsequent statements."],
      ],
      ["export {};\ntype T = typeof a;\nconst a = 1;\n", []],
      [
        "export {};\nlet z = 0;\nz = 1;\nuse(z);\ntype T = typeof a;\nconst a = 1;\n",
        ["2:5 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet z = 0;\nz = 1;\nuse(z);\nconst a = 1;\ntype T = typeof a;\n",
        ["2:5 This assigned value is not used in subsequent statements."],
      ],
      [
        "export {};\nlet a = 1;\na = 2;\ntype T = typeof a;\nuse(a);\n",
        ["2:5 This assigned value is not used in subsequent statements."],
      ],
    ];
    const names = rows.map((_, at) => `r${at}.ts`);
    const files = {
      ".oxlintrc.json": JSON.stringify({
        categories: { correctness: "off" },
        rules: { "no-useless-assignment": "error" },
      }),
      ...Object.fromEntries(rows.map(([code], at) => [names[at], code])),
    };
    expect(await reports(files, names)).toEqual(rows.map(row => row[1]));
  });

  // ESLint 10.12.0, whose parser decodes `&#36;`, reports every row.
  test("no-script-url, no-template-curly-in-string: entities in a JSX attribute are decoded only with an ESLint config", async () => {
    const rows: [code: string, oxlint: string[], eslint: string[]][] = [
      ['<a href="java&#115;cript:void(0)" />;\n', [], ["1:9 no-script-url"]],
      ['<a href="&#106;avascript:void(0)" />;\n', [], ["1:9 no-script-url"]],
      ['<a href="javascript:void(0)" />;\n', ["1:9 Unexpected `javascript:` url"], ["1:9 no-script-url"]],
      ['<a href={"javascript:void(0)"} />;\n', ["1:10 Unexpected `javascript:` url"], ["1:10 no-script-url"]],
      ['<p title="&#36;{x}" />;\n', [], ["1:10 no-template-curly-in-string"]],
      ['<p title="$&#123;x}" />;\n', [], ["1:10 no-template-curly-in-string"]],
      ['<p title="${x&#125;" />;\n', [], ["1:10 no-template-curly-in-string"]],
      [
        '<p title="${x}" />;\n',
        ["1:10 Template placeholders will not interpolate in regular strings"],
        ["1:10 no-template-curly-in-string"],
      ],
      [
        '<p title="${&amp;}" />;\n',
        ["1:10 Template placeholders will not interpolate in regular strings"],
        ["1:10 no-template-curly-in-string"],
      ],
      [
        '<p title={"${x}"} />;\n',
        ["1:11 Template placeholders will not interpolate in regular strings"],
        ["1:11 no-template-curly-in-string"],
      ],
    ];
    const names = rows.map((_, at) => `r${at}.jsx`);
    const rules = { "no-script-url": "error", "no-template-curly-in-string": "error" };
    const code = Object.fromEntries(rows.map(([code], at) => [names[at], code]));
    const oxlintrc = JSON.stringify({ categories: { correctness: "off" }, rules });
    expect(await reports({ ".oxlintrc.json": oxlintrc, ...code }, names)).toEqual(rows.map(row => row[1]));
    const config = `export default [{
      files: ["**/*.jsx"],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: ${JSON.stringify(rules)},
    }];`;
    type Result = { filePath: string; messages: { line: number; column: number; ruleId: string }[] };
    const files = { "eslint.config.mjs": config, ...code };
    const results: Result[] = JSON.parse((await lint(files, ["-f", "json", ...names])).raw);
    const of = (name: string) => results.find(it => basename(it.filePath) === name)?.messages;
    const found = names.map(name => of(name)?.map(it => `${it.line}:${it.column} ${it.ruleId}`));
    expect(found).toEqual(rows.map(row => row[2]));
  });
});

describe.concurrent("regular expressions in a config", () => {
  test("behave like JavaScript's on non-ASCII text", async () => {
    const { stdout, exitCode } = await lint(
      {
        "eslint.config.js": config({
          "id-match": ["error", "^\\p{Ll}[\\p{L}\\p{N}]*$"],
          "no-unused-vars": ["error", { varsIgnorePattern: "^größe" }],
          "no-inline-comments": ["error", { ignorePattern: "^ 💩.é" }],
          "capitalized-comments": ["error", "always", { ignorePattern: "ünï|💩" }],
          "no-restricted-imports": ["error", { patterns: [{ regex: "^@scope/(?!erlaubt/ü)" }] }],
          // A character outside the BMP is one character with the `u` flag, and two without.
          "no-restricted-syntax": ["error", "Identifier[name=/^.𝒳$/u]", "Literal[value=/^..$/]"],
        }),
        "a.js": [
          `import "@scope/erlaubt/ü";`,
          `import "@scope/erlaubt/u";`,
          `0; // 💩xé is ignored`,
          `0; // 💩xe is not ignored`,
          `// ünï starts small`,
          `// élan starts small too`,
          `let größeDesFensters = 1;`,
          `let Größe = 2;`,
          `a𝒳("💩", "ab", "é");`,
          ``,
        ].join("\n"),
      },
      ["a.js"],
    );
    expect(stdout).toMatchInlineSnapshot(`
      "<dir>/a.js
        2:1   error  '@scope/erlaubt/u' import is restricted from being used by a pattern                  no-restricted-imports
        4:4   error  Unexpected comment inline with code                                                   no-inline-comments
        6:1   error  Comments should not begin with a lowercase character                                  capitalized-comments
        8:5   error  Identifier 'Größe' does not match the pattern '^/p{Ll}[/p{L}/p{N}]*$'                 id-match
        8:5   error  'Größe' is assigned a value but never used. Allowed unused vars must match /^größe/u  no-unused-vars
        9:1   error  Using 'Identifier[name=/^.𝒳$/u]' is not allowed                                      no-restricted-syntax
        9:5   error  Using 'Literal[value=/^..$/]' is not allowed                                          no-restricted-syntax
        9:11  error  Using 'Literal[value=/^..$/]' is not allowed                                          no-restricted-syntax

      ✖ 8 problems (8 errors, 0 warnings)
        1 error and 0 warnings potentially fixable with the \`--fix\` option."
    `);
    expect(exitCode).toBe(1);
  });

  test("JavaScriptCore starts only for a pattern from the config, not for a rule's built-in patterns", async () => {
    const files = {
      "a.js": [
        `switch (Math.random()) {`,
        `  case 0:`,
        `    console.log(0);`,
        `  // FALLſ\u2003Through`,
        `  case 1:`,
        `    console.log(1);`,
        `  // fall  through`,
        `  case 2:`,
        `    console.log(2);`,
        `}`,
        `// \u3000ToDo: a`,
        `// todoſ: b`,
        ``,
      ].join("\n"),
      "b.ts": "// @ts-ignore\nexport const a: number = 1;\n",
    };
    // JavaScriptCore, which implements the regular expressions, prints its options when it starts.
    const env = { BUN_JSC_dumpOptions: "1", JSC_dumpOptions: "1" };
    // Without a config file, eslint:recommended is on.
    const inComments = "no-irregular-whitespace: [error, { skipComments: false }]";
    const rules = ["--rule", "no-warning-comments: error", "--rule", inComments];
    const { stdout, stderr, exitCode } = await lint(files, ["-f", "stylish", ...rules], { env });
    expect(stdout).toMatchInlineSnapshot(`
      "<dir>/a.js
         4:11  error  Irregular whitespace not allowed            no-irregular-whitespace
         8:3   error  Expected a 'break' statement before 'case'  no-fallthrough
        11:1   error  Unexpected 'todo' comment: 'ToDo: a'        no-warning-comments
        11:4   error  Irregular whitespace not allowed            no-irregular-whitespace

      <dir>/b.ts
        1:1  warning  Use "@ts-expect-error" instead of "@ts-ignore", as "@ts-ignore" will do nothing if the following line is error-free  @typescript-eslint/ban-ts-comment

      ✖ 5 problems (4 errors, 1 warning)"
    `);
    expect(stderr).not.toContain("JSC options");
    expect(exitCode).toBe(1);

    const pattern = 'no-fallthrough: [error, { commentPattern: "fall +through" }]';
    const own = await lint(files, ["-f", "stylish", "--rule", pattern], { env });
    expect(own.stdout).toMatch(/ 5:3 +error +Expected a 'break' statement before 'case' +no-fallthrough\n/);
    expect(own.stderr).toContain("JSC options");
  });

  test("a compiled pattern is shared by all threads", async () => {
    const files: Record<string, string> = {
      // A quantified group, whose backtracking state is stored with the compiled pattern.
      "eslint.config.js": config({ "id-match": ["error", "^(?:[a-z]+[A-Z]?)+\\d*$"] }),
    };
    for (let file = 0; file < 48; file++) {
      let text = "";
      for (let name = 0; name < 100; name++) {
        text += `export const someName${Buffer.alloc(2 * (name % 7), "Of").toString()}${file}${name} = 0;\n`;
      }
      files[`f${file}.js`] = `${text}export const Wrong_${file} = 0;\n`;
    }
    const { raw, exitCode } = await lint(files, ["--threads=8", "--format=json"]);
    const reported = (JSON.parse(raw) as { messages: { message: string }[] }[]).flatMap(it => it.messages);
    expect(reported.map(it => it.message).sort()).toEqual(
      Array.from(
        { length: 48 },
        (_, file) => `Identifier 'Wrong_${file}' does not match the pattern '^(?:[a-z]+[A-Z]?)+\\d*$'.`,
      ).sort(),
    );
    expect(exitCode).toBe(1);
  });
});

describe.concurrent("a script, file or executable named lint", () => {
  const files = {
    "package.json": JSON.stringify({ scripts: { lint: "echo the script" } }),
    "eslint.config.js": basic,
    "a.js": "debugger;\n",
  };

  test("a lint script in package.json wins over the linter", async () => {
    const { stdout, exitCode } = await lint(files, []);
    expect(stdout).toBe("the script");
    expect(exitCode).toBe(0);
  });

  test("bun lint inside the lint script runs the linter", async () => {
    const { stdout, exitCode } = await lint(
      {
        ...files,
        "package.json": JSON.stringify({ scripts: { lint: `"${bunExe().replaceAll("\\", "/")}" lint -f unix` } }),
      },
      [],
    );
    expect(stdout).toContain("[Error/no-debugger]");
    expect(exitCode).toBe(1);
  });

  // This is what `bun lint` did before the linter existed.
  test.each([
    ["a lint.ts file", { "lint.ts": `console.log("the file");` }, "the file"],
    ["a lint directory with an index file", { "lint/index.js": `console.log("the index");` }, "the index"],
    // On Windows, an install creates different files for it.
    ...(isWindows
      ? []
      : [
          [
            "a lint executable installed by a package",
            { "node_modules/.bin/lint": `#!/bin/sh\necho the executable\n` },
            "the executable",
          ],
        ]),
  ] as [string, Record<string, string>, string][])("%s wins over the linter", async (_, more, printed) => {
    const { "package.json": __, ...rest } = files;
    using dir = tempDir("bun-lint-name", { ...rest, ...more });
    if ("node_modules/.bin/lint" in more) chmodSync(join(String(dir), "node_modules/.bin/lint"), 0o755);
    await using proc = spawn({ cmd: [bunExe(), "lint"], env, cwd: String(dir), stdout: "pipe", stderr: "pipe" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe(printed);
    expect(exitCode).toBe(0);
  });

  // `bun run` adds that directory to PATH.
  test.skipIf(isWindows)(
    "a lint executable next to package.json wins over the linter, even from a subdirectory",
    async () => {
      using dir = tempDir("bun-lint-name", {
        ...files,
        "package.json": "{}",
        "lint": `#!/bin/sh\necho the executable\n`,
        "sub/b.js": "debugger;\n",
      });
      chmodSync(join(String(dir), "lint"), 0o755);
      const cwd = join(String(dir), "sub");
      await using proc = spawn({ cmd: [bunExe(), "lint"], env, cwd, stdout: "pipe", stderr: "pipe" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout.trim()).toBe("the executable");
      expect(exitCode).toBe(0);
    },
  );

  // git stores a symlink to `/dev/zero` unchanged. `bun run` stops at such a file and finds no script in it.
  test.skipIf(isWindows)(
    "a package.json that's a symlink to a device has no script, and the parent directory's package.json isn't used",
    async () => {
      using dir = tempDir("bun-lint-name", {
        ...files,
        "sub/eslint.config.js": files["eslint.config.js"],
        "sub/b.js": "debugger;\n",
      });
      symlinkSync("/dev/null", join(String(dir), "sub/package.json"));
      const cmd = [bunExe(), "lint", "-f", "unix"];
      await using proc = spawn({ cmd, env, cwd: join(String(dir), "sub"), stdout: "pipe", stderr: "pipe" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toContain("b.js:1:1: ");
      expect(exitCode).toBe(1);
    },
  );

  test("bun --cwd lint lint treats the first lint as the directory", async () => {
    const { "package.json": __, ...rest } = files;
    using dir = tempDir("bun-lint-name", {
      "lint/eslint.config.js": rest["eslint.config.js"],
      "lint/a.js": rest["a.js"],
    });
    const cmd = [bunExe(), "--cwd", "lint", "lint", "-f", "unix"];
    await using proc = spawn({ cmd, env, cwd: String(dir), stdout: "pipe", stderr: "pipe" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toContain("[Error/no-debugger]");
    expect(exitCode).toBe(1);
  });

  test("a lint directory without an index file doesn't win over the linter", async () => {
    const { "package.json": __, ...rest } = files;
    const { stdout, exitCode } = await lint({ ...rest, "lint/notes.txt": "x" }, ["-f", "unix", "a.js"]);
    expect(stdout).toContain("[Error/no-debugger]");
    expect(exitCode).toBe(1);
  });

  // On macOS, `which` treats a searchable directory as executable.
  test("a lint directory next to package.json doesn't win over the linter, even from a subdirectory", async () => {
    const all = { ...files, "package.json": "{}", "lint/notes.txt": "x", "sub/b.js": "debugger;\n" };
    const [here, below] = await Promise.all([
      lint(all, ["-f", "unix", "a.js"]),
      lint(all, ["-f", "unix", "b.js"], { cwd: "sub" }),
    ]);
    expect(here.stdout).toContain("[Error/no-debugger]");
    expect(here.exitCode).toBe(1);
    expect(below.stdout).toContain("[Error/no-debugger]");
    expect(below.exitCode).toBe(1);
  });

  test.each(["lint.json", "lint/index.json"])("%s can't be run, so it doesn't win over the linter", async name => {
    const { "package.json": __, ...rest } = files;
    const { stdout, exitCode } = await lint({ ...rest, [name]: "[]" }, ["-f", "unix", "a.js"]);
    expect(stdout).toContain("[Error/no-debugger]");
    expect(exitCode).toBe(1);
  });
});

// Tests what the linter gets from the process that it runs in: the `Environment` in src/lint/driver/run.rs, which
// src/runtime/cli/lint_command.rs fills in. See the matching `bun fmt` tests in test/cli/format/format.test.ts.
describe.concurrent("what bun lint gets from the Bun process", () => {
  const files = {
    "eslint.config.js": basic,
    "a.js": "debugger;\n",
    "sub/eslint.config.js": basic,
    "sub/b.js": "debugger;\n",
  };

  /** Runs `bun ...args` in a directory with `files`. */
  async function bun(files: Record<string, string>, args: string[], variables: Record<string, string> = {}) {
    using dir = tempDir("bun-lint-process", files);
    await using proc = spawn({
      cmd: [bunExe(), ...args],
      env: { ...env, ...variables },
      cwd: String(dir),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { stdout: normalizeBunSnapshot(stdout, String(dir)), exitCode };
  }

  test("accepts Bun's own flags before lint (--cwd, --silent) and in BUN_OPTIONS", async () => {
    const results = await Promise.all([
      bun(files, ["--cwd=sub", "lint", "-f", "unix"]),
      bun(files, ["--silent", "lint", "-f", "unix", "sub"]),
      bun(files, ["lint", "-f", "unix", "sub"], { BUN_OPTIONS: "--silent --no-install" }),
    ]);
    const expected = "<dir>/sub/b.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]\n\n1 problem";
    expect(results).toEqual(results.map(() => ({ stdout: expected, exitCode: 1 })));
  });

  // The process that runs the config file starts in that directory. If it inherited BUN_OPTIONS, it would look for
  // `sub` in `sub`.
  test("--cwd in BUN_OPTIONS works with a JavaScript config file", async () => {
    const result = await bun(files, ["lint", "-f", "unix"], { BUN_OPTIONS: "--cwd=sub" });
    expect(result.stdout).toStartWith("<dir>/sub/b.js:1:1: Unexpected 'debugger' statement.");
    expect(result.exitCode).toBe(1);
  });

  test.each([
    // It would wait forever for a client.
    { BUN_INSPECT: "ws://127.0.0.1:0/x?wait=1" },
    { BUN_INSPECT_PRELOAD: "./nowhere.js" },
    { BUN_OPTIONS: "--preload=./nowhere.js" },
  ])("%j isn't passed to the process that runs the config file", async variables => {
    const result = await bun(files, ["lint", "-f", "unix", "sub"], variables);
    expect(result.stdout).toStartWith("<dir>/sub/b.js:1:1: Unexpected 'debugger' statement.");
    expect(result.exitCode).toBe(1);
  });

  // ESLint prints its report and never exits.
  test.each([
    ["a timer", "setInterval(() => {}, 1000);"],
    ["a server", `import { createServer } from "node:http";\ncreateServer().listen(0);`],
  ])("a config file that leaves %s running doesn't hang the run", async (_, code) => {
    // More than a pipe's buffer holds.
    const config = `${code}\nexport default [{ rules: { "no-debugger": "error" }, settings: { s: "x".repeat(3 << 20) } }];`;
    const all = { "eslint.config.mjs": config, "a.js": "debugger;\n" };
    const result = await bun(all, ["lint", "-f", "unix", "a.js"]);
    expect(result.stdout).toStartWith("<dir>/a.js:1:1: Unexpected 'debugger' statement.");
    expect(result.exitCode).toBe(1);
  });

  test("other environment variables are passed to the process that runs the config file", async () => {
    const config = `export default [{ rules: { [process.env.THE_RULE]: "error" } }];`;
    const all = { "eslint.config.mjs": config, "a.js": "debugger;\n" };
    const result = await bun(all, ["lint", "-f", "unix", "a.js"], { THE_RULE: "no-debugger" });
    expect(result.stdout).toStartWith("<dir>/a.js:1:1: Unexpected 'debugger' statement.");
  });

  test("ignores the project's bunfig.toml settings for other commands", async () => {
    const result = await bun({ ...files, "bunfig.toml": "[install]\nglobalDir = 1\n" }, ["lint", "-f", "unix", "a.js"]);
    expect(result.stdout).toStartWith("<dir>/a.js:1:1: Unexpected 'debugger' statement.");
    expect(result.exitCode).toBe(1);
  });

  test("colors follow Bun's rules: FORCE_COLOR, NO_COLOR, and no colors in a pipe", async () => {
    const line = (text: string) => text.split("\n").find(it => it.includes("no-debugger"));
    const [forced, noColor, piped] = await Promise.all([
      lint(files, ["a.js"], { env: { FORCE_COLOR: "1" } }),
      lint(files, ["a.js"], { env: { NO_COLOR: "1" } }),
      lint(files, ["a.js"]),
    ]);
    expect(line(forced.raw)).toContain("\x1b[");
    expect(line(noColor.raw)).toBe("  1:1  error  Unexpected 'debugger' statement  no-debugger");
    expect(line(piped.raw)).toBe(line(noColor.raw));
  });

  test("prints more output than fits in a pipe, and still exits with 1 if the reader closes the pipe early", async () => {
    const many = { "eslint.config.js": basic, "a.js": "debugger;\n".repeat(20_000) };
    const full = await lint(many, ["-f", "unix", "a.js"]);
    expect(full.raw.split("\n").filter(it => it.endsWith("[Error/no-debugger]")).length).toBe(20_000);
    expect(full.exitCode).toBe(1);

    using dir = tempDir("bun-lint-process", many);
    await using proc = spawn({
      cmd: [...command, "-f", "unix", "a.js"],
      env,
      cwd: String(dir),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const reader = proc.stdout.getReader();
    expect((await reader.read()).done).toBe(false);
    await reader.cancel();
    expect(await proc.exited).toBe(1);
  });

  test.skipIf(!isLinux)("lints a file with a non-UTF-8 name, found by the walk or passed as an argument", async () => {
    using dir = tempDir("bun-lint-process", { "eslint.config.js": basic });
    writeFileSync(
      Buffer.concat([Buffer.from(String(dir) + "/n"), Buffer.from([0xff]), Buffer.from(".js")]),
      "debugger;\n",
    );
    const run = async (argument: string) => {
      await using proc = spawn({
        cmd: ["sh", "-c", `exec "$0" lint -f unix ${argument}`, bunExe()],
        env,
        cwd: String(dir),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.bytes(), proc.exited]);
      return { line: Buffer.from(stdout).toString("latin1").split("\n")[0].slice(String(dir).length), exitCode };
    };
    const expected = { line: "/n\xff.js:1:1: Unexpected 'debugger' statement. [Error/no-debugger]", exitCode: 1 };
    expect(await run(".")).toEqual(expected);
    expect(await run(`"$(printf 'n\\377.js')"`)).toEqual(expected);
  });

  // Sorted the way JavaScript compares strings: U+40000, a lone surrogate, and an invalid byte, which becomes U+FFFD.
  test.skipIf(!isLinux)("reports files whose names aren't valid UTF-8 in a consistent order", async () => {
    const kinds = ["\xF1\x80\x80\x80", "\xED\xB0\x80", "\xF0A"];
    const names = kinds.flatMap(kind =>
      Array.from({ length: 16 }, (_, i) => `${kind}${String.fromCharCode(97 + i)}.js`),
    );
    using dir = tempDir("bun-lint-process", { "eslint.config.js": basic });
    for (const name of names) writeFileSync(Buffer.from(`${dir}/${name}`, "latin1"), "debugger;\n");
    await using proc = spawn({
      // Don't write a core file if it crashes.
      cmd: ["sh", "-c", 'ulimit -c 0; exec "$0" lint -f unix .', bunExe()],
      env,
      cwd: String(dir),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.bytes(), proc.exited]);
    const lines = Buffer.from(stdout).toString("latin1").split("\n");
    const found = lines.filter(it => it.endsWith("[Error/no-debugger]"));
    expect(found.map(it => it.slice(String(dir).length + 1, it.indexOf(":")))).toEqual(names);
    expect(exitCode).toBe(1);
  });

  // `String(number)` and numeric literal parsing use WebKit's implementation.
  test("parses numeric literals and converts numbers to strings like JavaScript", async () => {
    const keys = [
      ["1e21", '"1e+21"'],
      ["1e-7", '"1e-7"'],
      ["0.000001", '"0.000001"'],
      ["123456789012345680000", '"123456789012345680000"'],
      ["5e-324", '"5e-324"'],
      ["1.7976931348623157e308", '"1.7976931348623157e+308"'],
      ["0x1fffffffffffff", '"9007199254740991"'],
      ["9007199254740993", '"9007199254740992"'],
      ["0.1e1", '"1"'],
      [".5", '"0.5"'],
      ["4.35", '"4.35"'],
      ["2.5e-7", '"2.5e-7"'],
    ];
    const code = keys.map(([number, text], i) => `export const k${i} = { ${number}: 1, ${text}: 2 };\n`).join("");
    const { raw, exitCode } = await lint({ "eslint.config.js": config({ "no-dupe-keys": "error" }), "a.js": code }, [
      "-f",
      "unix",
      "a.js",
    ]);
    const lines = raw.split("\n").filter(it => it.endsWith("[Error/no-dupe-keys]"));
    expect(lines.map(it => Number(/:(\d+):\d+: /.exec(it)?.[1]))).toEqual(keys.map((_, i) => i + 1));
    expect(exitCode).toBe(1);
  });

  // `a < b` compares UTF-16 code units, and "\u{10000}" ("𐀀") is "\uD800\uDC00". The natural-compare package converts
  // digits like `+digits`.
  test("sort-keys orders strings like JavaScript", async () => {
    const files = {
      "eslint.config.js": `export default [
  { files: ["units*.js"], rules: { "sort-keys": "error" } },
  { files: ["natural*.js"], rules: { "sort-keys": ["error", "asc", { natural: true }] } },
];\n`,
      "units.js": 'export default { "\\uD7FF": 1, "\\u{10000}": 2, "\\uDFFF": 3, "\\uE000": 4 };\n',
      "units-reversed.js": 'export default { "\\uDFFF": 1, "\\u{10000}": 2 };\n',
      // Both numbers round to the same double.
      "natural.js": "export default { a19007199254740993: 1, a19007199254740992: 2 };\n",
      "natural-reversed.js": "export default { a19007199254740996: 1, a19007199254740992: 2 };\n",
    };
    const { raw, exitCode } = await lint(files, ["-f", "unix", "."]);
    const reported = raw.split("\n").filter(it => it.endsWith("[Error/sort-keys]"));
    expect(reported.map(it => /([\w-]+\.js):\d+:\d+: /.exec(it)?.[1]).sort()).toEqual([
      "natural-reversed.js",
      "units-reversed.js",
    ]);
    expect(exitCode).toBe(1);
  });

  test("sort-type-constituents collates strings like Intl.Collator, including non-ASCII ones", async () => {
    const files = {
      ".eslintrc.json": JSON.stringify({
        root: true,
        parser: "@typescript-eslint/parser",
        plugins: ["@typescript-eslint"],
        rules: { "@typescript-eslint/sort-type-constituents": "error" },
      }),
      "sorted.ts": 'export type T = "a2" | "a10" | "e" | "\u00C9" | "\u00E9" | "f" | "ss" | "\u00DF" | "z";\n',
      "accent.ts": 'export type T = "f" | "\u00E9";\n',
      "expansion.ts": 'export type T = "st" | "\u00DF";\n',
    };
    const { raw, exitCode } = await lint(files, ["-f", "unix", "sorted.ts", "accent.ts", "expansion.ts"]);
    const reported = raw.split("\n").filter(it => it.endsWith("[Error/@typescript-eslint/sort-type-constituents]"));
    expect(reported.map(it => /([\w-]+\.ts):\d+:\d+: /.exec(it)?.[1]).sort()).toEqual(["accent.ts", "expansion.ts"]);
    expect(exitCode).toBe(1);
  });
});

// Platform differences that matter to `bun lint`: path syntax, which names refer to the same file, line endings, links,
// and how files are written. Nothing here goes through `normalizeBunSnapshot`, which turns every `\` into `/` and every
// `\r\n` into `\n`, so the output is compared verbatim.
//
// A test that's only interesting on one platform still runs on the others if it can, to check that nothing else breaks.
describe("bun lint on Windows, macOS and Linux", () => {
  // `bun lint` reads these variables, and its output must not depend on where the tests run.
  const env = {
    ...bunEnv,
    AGENT: "0",
    CLAUDECODE: undefined,
    REPL_ID: undefined,
    GITHUB_ACTIONS: undefined,
    GITHUB_WORKSPACE: undefined,
    NO_COLOR: "1",
    FORCE_COLOR: undefined,
    ESLINT_USE_FLAT_CONFIG: undefined,
  };

  // If a test timed out, its drive letter would stay mapped for every process in the session, so `afterAll` unmaps it.
  const drives = new Set<string>();
  const subst = (...args: string[]) => Bun.spawnSync({ cmd: ["subst", ...args] }).exitCode === 0;
  afterAll(() => {
    endChildren();
    for (const drive of drives) subst(drive, "/D");
  });

  /** Maps `directory` to a drive letter with `subst` while `use` runs. */
  async function withDrive(directory: string, use: (drive: string) => Promise<void>) {
    const drive = [..."PONMLKJIHG"]
      .map(letter => `${letter}:`)
      .find(drive => !existsSync(`${drive}\\`) && subst(drive, directory));
    if (drive === undefined) throw new Error("No drive letter is free.");
    drives.add(drive);
    try {
      await use(drive);
    } finally {
      subst(drive, "/D");
      drives.delete(drive);
    }
  }
  const slow = isDebug || isASAN;

  type Options = { stdin?: string; env?: Record<string, string | undefined>; before?: string[] };

  /** Runs `bun <args>` in `cwd` and returns its output verbatim. */
  async function bun(cwd: string | { toString(): string }, args: string[], options: Options = {}) {
    const proc = spawn({
      cmd: [...(options.before ?? []), bunExe(), ...args],
      env: { ...env, ...options.env },
      cwd: String(cwd),
      stdin: options.stdin === undefined ? "ignore" : Buffer.from(options.stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const lint = (cwd: string | { toString(): string }, args: string[], options?: Options) =>
    bun(cwd, ["lint", "--threads", "2", ...args], options);

  /** Flags for ESLint's behavior without a config file, because running one takes an extra process. */
  const eslint = ["--no-config-lookup", "--rule", "no-debugger: error"];
  /** Returns an .oxlintrc.json, which makes `bun lint` behave like oxlint. */
  const oxlintrc = (more: object = {}) =>
    JSON.stringify({ categories: { correctness: "off" }, rules: { "no-debugger": "error" }, ...more });

  /**
   * Returns the files with reports in ESLint's `json` output, relative to `dir`, with `/`. Another test checks the
   * paths as printed.
   */
  const reported = (stdout: string, dir: { toString(): string }) =>
    (JSON.parse(stdout) as { filePath: string; messages: unknown[] }[])
      .filter(it => it.messages.length > 0)
      .map(it => it.filePath.slice(String(dir).length + 1).replaceAll(sep, "/"))
      .sort();
  /** The same for oxlint's `json` output, whose paths are relative to the working directory. */
  const reportedInOxlintJson = (stdout: string) => {
    // The message shows the output if it isn't JSON.
    expect(() => JSON.parse(stdout), stdout).not.toThrow();
    return [...new Set((JSON.parse(stdout).diagnostics as { filename: string }[]).map(it => it.filename))].sort();
  };

  const swapCase = (text: string) =>
    text.replace(/[a-z]/gi, letter => (letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase()));
  /** Returns every file and directory in `dir`, relative to `dir`, with `/`. */
  const everythingIn = (dir: { toString(): string }) =>
    (readdirSync(String(dir), { recursive: true }) as string[]).map(it => it.replaceAll(sep, "/")).sort();

  /** Sets and reads a file's extended attributes. Undefined if files in the temporary directory can't have them. */
  const attributes = (() => {
    if (!isLinux && !isMacOS) return undefined;
    const c = (text: string) => Buffer.from(`${text}\0`);
    // macOS takes a position within the attribute before the flags.
    const forMacOS = () => {
      const { symbols } = dlopen("libSystem.B.dylib", {
        setxattr: { args: ["ptr", "ptr", "ptr", "u64", "u32", "i32"], returns: "i32" },
        getxattr: { args: ["ptr", "ptr", "ptr", "u64", "u32", "i32"], returns: "i64" },
      });
      return {
        set: (path: string, name: string, value: Buffer) =>
          symbols.setxattr(c(path), c(name), value, value.length, 0, 0),
        get: (path: string, name: string, into: Buffer) => symbols.getxattr(c(path), c(name), into, into.length, 0, 0),
      };
    };
    const forLinux = () => {
      const machine = process.arch === "arm64" ? "aarch64" : "x86_64";
      const { symbols } = dlopen(isMusl ? `libc.musl-${machine}.so.1` : "libc.so.6", {
        setxattr: { args: ["ptr", "ptr", "ptr", "u64", "i32"], returns: "i32" },
        getxattr: { args: ["ptr", "ptr", "ptr", "u64"], returns: "i64" },
      });
      return {
        set: (path: string, name: string, value: Buffer) => symbols.setxattr(c(path), c(name), value, value.length, 0),
        get: (path: string, name: string, into: Buffer) => symbols.getxattr(c(path), c(name), into, into.length),
      };
    };
    const { set, get } = isMacOS ? forMacOS() : forLinux();
    const all = {
      set: (path: string, name: string, value: string) => set(path, name, Buffer.from(value)) === 0,
      get(path: string, name: string) {
        const into = Buffer.alloc(256);
        const length = Number(get(path, name, into));
        return length < 0 ? null : into.toString("utf8", 0, length);
      },
    };
    using dir = tempDir("bun-attributes", { "a": "" });
    return all.set(join(String(dir), "a"), "user.tag", "a") ? all : undefined;
  })();

  const BOM = "\uFEFF";
  const crlf = (text: string) => text.replaceAll("\n", "\r\n");

  describe.concurrent("path syntax", () => {
    // A result's `filePath` comes from `path.resolve(..)`. See `findFiles` in lib/eslint/eslint-helpers.js.
    test("ESLint's formats print absolute paths with the platform's separator", async () => {
      using dir = tempDir("bun-lint-platform", { "src/deep/a.js": "debugger;\n" });
      const path = join(String(dir), "src", "deep", "a.js");
      const [stylish, unix, json, listed] = await Promise.all([
        lint(dir, [...eslint, "-f", "stylish", "src"]),
        lint(dir, [...eslint, "-f", "unix", "src"]),
        lint(dir, [...eslint, "-f", "json", "src"]),
        lint(dir, [...eslint, "--list-files", "src"]),
      ]);
      expect({
        stylish: stylish.stdout.trimStart().split("\n")[0],
        unix: unix.stdout.split("\n")[0],
        json: JSON.parse(json.stdout)[0].filePath,
        listed: listed.stdout,
      }).toEqual({
        stylish: path,
        unix: `${path}:1:1: Unexpected 'debugger' statement. [Error/no-debugger]`,
        json: path,
        listed: `${path}\n`,
      });
    });

    // crates/oxc_diagnostics/src/service.rs: `relative_path.cow_replace('\\', "/")`
    test("oxlint's and Bun's formats print paths relative to the working directory, with `/`", async () => {
      using dir = tempDir("bun-lint-platform", { ".oxlintrc.json": oxlintrc(), "src/deep/a.js": "debugger;\n" });
      const formats = ["json", "unix", "checkstyle", "junit", "gitlab", "sarif", "github", "pretty", "agent"];
      const printed = await Promise.all(formats.map(format => lint(dir, ["-f", format])));
      expect(
        printed.map((it, index) => [formats[index], it.stdout.includes("src/deep/a.js"), /src\\+deep/.test(it.stdout)]),
      ).toEqual(formats.map(format => [format, true, false]));
    });

    test("output lines end with \\n, never \\r\\n", async () => {
      using dir = tempDir("bun-lint-platform", { "a.js": "debugger;\n" });
      const results = await Promise.all([
        lint(dir, [...eslint, "-f", "stylish"]),
        lint(dir, [...eslint, "-f", "unix", "-o", join("reports", "deep", "lint.txt")]),
      ]);
      const written = readFileSync(join(String(dir), "reports", "deep", "lint.txt"), "utf8");
      expect(written).toEndWith("[Error/no-debugger]\n\n1 problem");
      expect(
        [results[0].stdout, results[0].stderr, results[1].stderr, written].filter(it => it.includes("\r")),
      ).toEqual([]);
    });

    test("accepts arguments with the platform's separator", async () => {
      using dir = tempDir("bun-lint-platform", {
        "a.js": "debugger;\n",
        "src/b.js": "debugger;\n",
        "lib/c.js": "debugger;\n",
        "pkg/one/d.js": "debugger;\n",
        "pkg/one/e.mjs": "debugger;\n",
        "deep/dir/f.js": "debugger;\n",
        "other/g.js": "debugger;\n",
      });
      const args = [join("src", "b.js"), `.${sep}lib`, join("pkg", "**", "*.js"), join("deep", "dir") + sep];
      const absolute = [join(String(dir), "src", "b.js"), join(String(dir), "deep") + sep];
      const [relative, fromRoot] = await Promise.all([
        lint(dir, [...eslint, "-f", "json", ...args]),
        lint(dir, [...eslint, "-f", "json", ...absolute]),
      ]);
      expect({ relative: reported(relative.stdout, dir), fromRoot: reported(fromRoot.stdout, dir) }).toEqual({
        relative: ["deep/dir/f.js", "lib/c.js", "pkg/one/d.js", "src/b.js"],
        fromRoot: ["deep/dir/f.js", "src/b.js"],
      });
    });

    test("with an .oxlintrc.json, files outside the working directory are printed with absolute paths", async () => {
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc(),
        "a.js": "debugger;\n",
        "lib/c.js": "debugger;\n",
        "pkg/one/d.js": "debugger;\n",
      });
      const { stdout } = await lint(join(String(dir), "pkg", "one"), [
        "-f",
        "json",
        join("..", "..", "lib"),
        `..${sep}..${sep}a.js`,
      ]);
      // crates/oxc_diagnostics/src/service.rs: `path.strip_prefix(cwd).unwrap_or(path)`. A file outside the working
      // directory keeps its absolute path. (oxlint itself rejects an argument with `..`, but prints this for the same
      // files passed as absolute paths.)
      const absolute = (...names: string[]) => join(String(dir), ...names).replaceAll("\\", "/");
      expect(reportedInOxlintJson(stdout)).toEqual([absolute("a.js"), absolute("lib", "c.js")]);
    });

    test("-c, --ignore-path and --cwd accept paths with the platform's separator", async () => {
      using dir = tempDir("bun-lint-platform", {
        "configs/mine.json": oxlintrc({ overrides: [{ files: ["src/*.js"], rules: { "no-debugger": "off" } }] }),
        // Patterns in a config file passed with -c are relative to its directory.
        "configs/src/off.js": "debugger;\n",
        "configs/ignored": "skipped.js\n",
        "src/a.js": "debugger;\n",
        "src/skipped.js": "debugger;\n",
      });
      const forms = [
        join("configs", "mine.json"),
        join(String(dir), "configs", "mine.json"),
        `.${sep}configs${sep}mine.json`,
      ];
      const results = await Promise.all(
        forms.map(config =>
          lint(dir, ["-c", config, "--ignore-path", join("configs", "ignored"), "-f", "json", "src", "configs"]),
        ),
      );
      expect(results.map(it => reportedInOxlintJson(it.stdout))).toEqual(forms.map(() => ["src/a.js"]));
      const [before, after] = await Promise.all([
        bun(dir, [`--cwd=${join(String(dir), "src")}`, "lint", ...eslint, "-f", "json"]),
        lint(dir, ["--cwd", join("src") + sep, ...eslint, "-f", "json"]),
      ]);
      expect([reported(before.stdout, dir), reported(after.stdout, dir)]).toEqual([
        ["src/a.js", "src/skipped.js"],
        ["src/a.js", "src/skipped.js"],
      ]);
    });

    test("--stdin-filename accepts paths with the platform's separator, and selects the config file", async () => {
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc({ rules: {} }),
        "src/.oxlintrc.json": oxlintrc(),
      });
      const path = join(String(dir), "src", "new.js");
      const asEslint = await Promise.all(
        [join("src", "new.js"), path].map(name =>
          lint(dir, [...eslint, "--stdin", "--stdin-filename", name, "-f", "json"], { stdin: "debugger;\n" }),
        ),
      );
      expect(asEslint.map(it => JSON.parse(it.stdout)[0].filePath)).toEqual([path, path]);
      // The file name determines which config file applies.
      const asOxlint = await Promise.all(
        [join("src", "new.js"), path, "new.js"].map(name =>
          lint(dir, ["--stdin", "--stdin-filename", name, "-f", "json"], { stdin: "debugger;\n" }),
        ),
      );
      expect(asOxlint.map(it => reportedInOxlintJson(it.stdout))).toEqual([["src/new.js"], ["src/new.js"], []]);
    });

    // lib/services/suppressions-service.js, `getRelativeFilePath`: `.split(path.sep).join(path.posix.sep)`. People
    // commit this file, so it can't depend on the platform.
    test("eslint-suppressions.json uses `/` on every platform", async () => {
      using dir = tempDir("bun-lint-platform", { "src/deep/a.js": "debugger;\n", "b.js": "debugger;\n" });
      const written = await lint(dir, [...eslint, "--suppress-all"]);
      expect(JSON.parse(readFileSync(join(String(dir), "eslint-suppressions.json"), "utf8"))).toEqual({
        "b.js": { "no-debugger": { count: 1 } },
        "src/deep/a.js": { "no-debugger": { count: 1 } },
      });
      expect(written.exitCode).toBe(0);
      const applied = await lint(dir, [...eslint, "-f", "json", join("src", "deep", "a.js")]);
      expect(JSON.parse(applied.stdout).map((it: any) => [it.messages.length, it.suppressedMessages.length])).toEqual([
        [0, 1],
      ]);
      expect(applied.exitCode).toBe(0);
    });

    test("-f github prints paths relative to GITHUB_WORKSPACE, which uses the platform's separator", async () => {
      using dir = tempDir("bun-lint-platform", { "packages/a/src/b.js": "debugger;\n" });
      const { stdout } = await lint(join(String(dir), "packages", "a"), [...eslint, "-f", "github"], {
        env: { GITHUB_WORKSPACE: String(dir) },
      });
      expect(stdout).toStartWith("::error file=packages/a/src/b.js,line=1,col=1,");
    });

    // These characters mean something else in a URL, and the config file is imported by its URL.
    test(
      "lints a project in a directory with spaces, `#`, `%41` and non-ASCII letters",
      async () => {
        using dir = tempDir("bun lint #1 %41 é 日本", {
          "eslint.config.mjs": `import plugin from "./my plugins/p#1.mjs";
          export default [{ ignores: ["my plugins/"] }, { plugins: { p: plugin }, rules: { "p/r": "error", "no-debugger": "error" } }];`,
          "my plugins/p#1.mjs": `export default { rules: { r: { create: context => ({ Identifier: node => context.report({ node, message: "found" }) }) } } };`,
          "sources é/ü 100%.js": "debugger; a;\n",
        });
        const { stdout, stderr } = await lint(dir, ["-f", "json", "sources é"]);
        expect(stderr).not.toContain("error");
        expect(JSON.parse(stdout).map((it: any) => [it.filePath, it.messages.map((it: any) => it.ruleId)])).toEqual([
          [join(String(dir), "sources é", "ü 100%.js"), ["no-debugger", "p/r"]],
        ]);
      },
      slow ? 120_000 : undefined,
    );

    test("type-aware rules work when arguments and --tsconfig use the platform's separator", async () => {
      const compilerOptions = { strict: true, noEmit: true, types: [], lib: ["esnext"] };
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc({ rules: { "typescript/no-floating-promises": "error" } }),
        "packages/a/tsconfig.json": JSON.stringify({ compilerOptions, include: ["src"] }),
        "packages/a/src/deep/b.ts": `import { later } from "../c";\nlater();\n`,
        "packages/a/src/c.ts": "export async function later() {}\n",
      });
      const results = await Promise.all([
        lint(dir, ["--type-aware", "-f", "json"]),
        lint(dir, ["--type-aware", "-f", "json", join("packages", "a", "src", "deep", "b.ts")]),
        lint(dir, ["--type-aware", "-f", "json", "--tsconfig", join("packages", "a", "tsconfig.json")]),
        lint(dir, ["--type-aware", "-f", "json", "--tsconfig", join(String(dir), "packages", "a", "tsconfig.json")]),
      ]);
      expect(results.map(it => reportedInOxlintJson(it.stdout))).toEqual(
        results.map(() => ["packages/a/src/deep/b.ts"]),
      );
    });

    // `subst` maps the directory to a drive letter.
    test.skipIf(!isWindows)("lints a project at the root of a drive", async () => {
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc(),
        "a.js": "debugger;\n",
        "sub/b.js": "debugger;\n",
      });
      await withDrive(realpathSync(String(dir)), async drive => {
        const [from, root, directory, file, asEslint] = await Promise.all([
          lint(`${drive}\\`, ["-f", "json"]),
          lint(dir, ["-f", "json", `${drive}\\`]),
          lint(dir, ["-f", "json", `${drive}\\sub`]),
          lint(`${drive}\\sub`, ["-f", "json", `${drive}\\a.js`]),
          lint(`${drive}\\`, [...eslint, "-f", "json"]),
        ]);
        expect({
          from: reportedInOxlintJson(from.stdout),
          root: reportedInOxlintJson(root.stdout).map(it => it.slice(it.indexOf(":") + 1)),
          directory: reportedInOxlintJson(directory.stdout).map(it => it.slice(it.indexOf(":") + 1)),
          file: reportedInOxlintJson(file.stdout),
          asEslint: JSON.parse(asEslint.stdout).map((it: any) => it.filePath),
        }).toEqual({
          from: ["a.js", "sub/b.js"],
          root: ["/a.js", "/sub/b.js"],
          directory: ["/sub/b.js"],
          file: [`${drive}/a.js`],
          asEslint: [`${drive}\\a.js`, `${drive}\\sub\\b.js`],
        });
      });
    });

    // Uses the drive's administrative share, like test/js/node/fs/cp.test.ts. `\\wsl.localhost\..` and a virtual
    // machine's shared folders are paths of the same kind.
    test.skipIf(!isWindows)("lints a project on a network share", async () => {
      using dir = tempDir("bun-lint-platform", { ".oxlintrc.json": oxlintrc(), "src/a.js": "debugger;\n" });
      const real = realpathSync(String(dir));
      const share = `\\\\localhost\\${real[0]}$\\${real.slice(3)}`;
      const [from, byPath, asEslint] = await Promise.all([
        lint(share, ["-f", "json"]),
        lint(dir, ["-f", "json", `${share}\\src`]),
        lint(share, [...eslint, "-f", "json"]),
      ]);
      expect(reportedInOxlintJson(from.stdout)).toEqual(["src/a.js"]);
      expect(reportedInOxlintJson(byPath.stdout).map(it => it.slice(-"/src/a.js".length))).toEqual(["/src/a.js"]);
      expect(JSON.parse(asEslint.stdout).map((it: any) => it.filePath)).toEqual([`${share}\\src\\a.js`]);
    });

    // On Windows `path.relative()` treats `c:\A` and `C:\a` as the same path. Editors pass `c:\..`, shells `C:\..`.
    test.skipIf(!isWindows)(
      "a path whose drive and directories are in a different case is still inside the project",
      async () => {
        using dir = tempDir("bun-lint-platform", {
          "configs/mine.json": oxlintrc(),
          ".gitignore": "ignored.js\n",
          "src/a.js": "debugger;\n",
          "src/ignored.js": "debugger;\n",
        });
        const other = swapCase(String(dir));
        const [file, directory] = await Promise.all([
          lint(dir, ["-c", join("configs", "mine.json"), "-f", "json", join(other, "src", "a.js")]),
          lint(dir, ["-c", join("configs", "mine.json"), "-f", "json", join(other, "src")]),
        ]);
        expect(reportedInOxlintJson(file.stdout)).toEqual(["src/a.js"]);
        expect(reportedInOxlintJson(directory.stdout)).toEqual(["src/a.js"]);
      },
    );

    // `path.resolve("\\proj\\a.js")` is on the working directory's drive.
    test.skipIf(!isWindows)("a rooted path without a drive letter is on the working directory's drive", async () => {
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc(),
        ".gitignore": "ignored.js\n",
        "src/a.js": "debugger;\n",
        "src/ignored.js": "debugger;\n",
      });
      const rooted = realpathSync(String(dir)).slice(2);
      const [asOxlint, asEslint] = await Promise.all([
        lint(dir, ["-f", "json", join(rooted, "src")]),
        lint(dir, [...eslint, "-f", "json", join(rooted, "src", "a.js")]),
      ]);
      expect(reportedInOxlintJson(asOxlint.stdout)).toEqual(["src/a.js"]);
      expect(JSON.parse(asEslint.stdout).map((it: any) => [it.filePath, it.messages.length])).toEqual([
        [join(realpathSync(String(dir)), "src", "a.js"), 1],
      ]);
    });
  });

  describe.concurrent("names that refer to the same file", () => {
    test("a file passed in a different case is linted if the file system finds it, once per spelling", async () => {
      using dir = tempDir("bun-lint-platform", { "src/Button.js": "var a = 1\nexport { a }\n" });
      const foldsCase = existsSync(join(String(dir), "SRC", "bUTTON.JS"));
      const rules = ["--no-config-lookup", "--rule", "no-var: error"];
      const { stdout, exitCode } = await lint(dir, [
        ...rules,
        "--fix",
        "-f",
        "json",
        "--no-error-on-unmatched-pattern",
        join("src", "Button.js"),
        join("SRC", "bUTTON.JS"),
      ]);
      // Same as ESLint, which compares paths as text.
      expect(JSON.parse(stdout).map((it: any) => it.filePath)).toEqual(
        foldsCase
          ? [join(String(dir), "SRC", "bUTTON.JS"), join(String(dir), "src", "Button.js")]
          : [join(String(dir), "src", "Button.js")],
      );
      expect(exitCode).toBe(0);
      expect(everythingIn(dir)).toEqual(["src", "src/Button.js"]);
      expect(readFileSync(join(String(dir), "src", "Button.js"), "utf8")).toBe("let a = 1\nexport { a }\n");
    });

    // lib/config/config-loader.js uses `findUp`, which asks the file system for a file with that name. (oxlint lists
    // the directory and compares the names, in `find_unique_config_by_readdir`.)
    test(
      "an eslint.config.js with different capitalization is used if the file system finds it",
      async () => {
        using dir = tempDir("bun-lint-platform", {
          "eslint.config.cjs": `module.exports = [{ rules: {} }];`,
          "a.js": "debugger;\n",
          "packages/p/ESLint.Config.cjs": `module.exports = [{ rules: { "no-debugger": "error" } }];`,
          "packages/p/b.js": "debugger;\n",
        });
        const foldsCase = existsSync(join(String(dir), "packages", "p", "eslint.config.cjs"));
        // Found by walking the directory, and passed as an argument.
        const [walked, explicit] = await Promise.all([
          lint(dir, ["-f", "json"]),
          lint(dir, ["-f", "json", join("packages", "p", "b.js")]),
        ]);
        const expected = foldsCase ? ["packages/p/b.js"] : [];
        expect([reported(walked.stdout, dir), reported(explicit.stdout, dir)]).toEqual([expected, expected]);
      },
      slow ? 120_000 : undefined,
    );

    // macOS finds `é` whether it's written as one character or as `e` plus a combining accent.
    test("a file passed in the other Unicode normalization form is linted if the file system finds it", async () => {
      using dir = tempDir("bun-lint-platform", { ["caf\u00e9.js"]: "debugger;\n" });
      const decomposed = "cafe\u0301.js";
      const isFound = existsSync(join(String(dir), decomposed));
      const [explicit, walked] = await Promise.all([
        lint(dir, [...eslint, "-f", "json", "--no-error-on-unmatched-pattern", decomposed]),
        lint(dir, [...eslint, "-f", "json"]),
      ]);
      expect(JSON.parse(explicit.stdout).map((it: any) => it.messages.length)).toEqual(isFound ? [1] : []);
      expect(JSON.parse(walked.stdout).map((it: any) => it.filePath.normalize("NFC"))).toEqual([
        join(String(dir), "caf\u00e9.js"),
      ]);
    });
  });

  describe.concurrent("line endings and byte order marks", () => {
    // The expected results are what ESLint 10.12.0 reports.
    const source = `var a = 1
if (a == 2) {
  debugger
}
// eslint-disable-next-line no-debugger
debugger;
/* eslint-disable
   no-var */
var b = \`x
y\`;



foo(b)
`;
    const rules = [
      "no-debugger: error",
      "no-var: error",
      "eqeqeq: error",
      "curly: [error, multi]",
      "max-lines: [error, { max: 10, skipBlankLines: true }]",
    ].flatMap(rule => ["--rule", rule]);
    const rangesIn = (stdout: string) =>
      JSON.parse(stdout)[0]
        .messages.map((it: any) => `${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.ruleId}`)
        .sort();

    test("lines, columns, disable comments and fixes are right in a file with \\r\\n", async () => {
      using dir = tempDir("bun-lint-platform", { "a.js": crlf(source), "b.js": crlf(source) });
      const [found, fixed] = await Promise.all([
        lint(dir, ["--no-config-lookup", ...rules, "-f", "json", "a.js"]),
        lint(dir, ["--no-config-lookup", ...rules, "--fix", "-f", "json", "b.js"]),
      ]);
      expect(rangesIn(found.stdout)).toEqual(
        ["1:1-1:10 no-var", "2:7-2:9 eqeqeq", "2:13-4:2 curly", "3:3-3:11 no-debugger", "14:1-15:1 max-lines"].sort(),
      );
      expect(JSON.parse(found.stdout)[0].suppressedMessages.length).toBe(2);
      expect(readFileSync(join(String(dir), "b.js"), "utf8")).toBe(
        crlf(source.replace("var a = 1", "let a = 1").replace("{\n  debugger\n}", "\n  debugger\n")),
      );
      expect(fixed.exitCode).toBe(1);
    });

    test("a byte order mark doesn't shift columns, and --fix keeps it unless unicode-bom removes it", async () => {
      using dir = tempDir("bun-lint-platform", { "a.js": `${BOM}debugger\r\nvar a\r\n`, "b.js": `${BOM}debugger\n` });
      const some = ["no-debugger: error", "no-var: error"].flatMap(rule => ["--rule", rule]);
      const { stdout } = await lint(dir, ["--no-config-lookup", ...some, "--fix", "-f", "json", "a.js"]);
      expect(rangesIn(stdout)).toEqual(["1:1-1:9 no-debugger"]);
      expect(readFileSync(join(String(dir), "a.js"), "utf8")).toBe(`${BOM}debugger\r\nlet a\r\n`);
      const removed = await lint(dir, ["--no-config-lookup", "--rule", "unicode-bom: error", "--fix", "b.js"]);
      expect(readFileSync(join(String(dir), "b.js"), "utf8")).toBe("debugger\n");
      expect(removed.exitCode).toBe(0);
    });

    // Matches oxlint 1.87.0. Its columns are byte offsets from the start of the line, and the mark is three bytes.
    test("with an .oxlintrc.json, a byte order mark takes three columns", async () => {
      using dir = tempDir("bun-lint-platform", {
        ".oxlintrc.json": oxlintrc(),
        "a.js": `${BOM}debugger; debugger;\ndebugger;\n`,
      });
      const [unix, json] = await Promise.all([lint(dir, ["-f", "unix"]), lint(dir, ["-f", "json"])]);
      expect(unix.stdout.split("\n").flatMap(line => /^a\.js:\d+:\d+/.exec(line) ?? [])).toEqual([
        "a.js:1:4",
        "a.js:1:14",
        "a.js:2:1",
      ]);
      expect(JSON.parse(json.stdout).diagnostics.map((it: any) => it.labels[0].span)).toEqual([
        { offset: 3, length: 9, line: 1, column: 4 },
        { offset: 13, length: 9, line: 1, column: 14 },
        { offset: 23, length: 9, line: 2, column: 1 },
      ]);
    });

    test("reads config files with \\r\\n or a byte order mark", async () => {
      const legacy = { root: true, rules: { "no-debugger": "error" }, ignorePatterns: ["ignored.js"] };
      const files = { "a.js": "debugger;\n", "ignored.js": "debugger;\n" };
      const configs: Record<string, string>[] = [
        { ".oxlintrc.json": crlf(JSON.stringify(JSON.parse(oxlintrc({ ignorePatterns: ["ignored.js"] })), null, 2)) },
        { ".eslintrc.json": crlf(JSON.stringify(legacy, null, 2)) },
        { ".eslintrc.json": BOM + JSON.stringify(legacy) },
        { ".eslintrc.yml": crlf("root: true\nrules:\n  no-debugger: error\nignorePatterns:\n  - ignored.js\n") },
        { "package.json": crlf(JSON.stringify({ eslintConfig: legacy }, null, 2)) },
      ];
      const results = await Promise.all(
        configs.map(async config => {
          using dir = tempDir("bun-lint-platform", { ...files, ...config });
          const { stdout, exitCode } = await lint(dir, ["-f", "unix", "."]);
          return [
            stdout.split("\n").filter(line => line.includes("debugger")).length,
            stdout.includes("ignored.js"),
            exitCode,
          ];
        }),
      );
      expect(results).toEqual(configs.map(() => [1, false, 1]));
    });
  });

  describe.concurrent("links", () => {
    // A junction needs no privilege on Windows. Other platforms ignore the third argument and create a symlink.
    const link = (target: string, path: string) => symlinkSync(target, path, "junction");

    test("a directory link is followed with an .oxlintrc.json, not with ESLint's flags, and --fix writes each real file once", async () => {
      const files: Record<string, string> = {};
      for (let i = 0; i < 16; i++) files[`real/${i}.js`] = "var a = 1;\nexport { a };\ndebugger;\n";
      using forOxlint = tempDir("bun-lint-platform", {
        ...files,
        ".oxlintrc.json": oxlintrc({ rules: { "no-var": "error", "no-debugger": "error" } }),
      });
      using forEslint = tempDir("bun-lint-platform", files);
      for (const dir of [forOxlint, forEslint]) link(join(String(dir), "real"), join(String(dir), "linked"));
      const [asOxlint, asEslint] = await Promise.all([
        lint(forOxlint, ["--threads", "8", "--fix", "-f", "json"]),
        lint(forEslint, [...eslint, "-f", "json"]),
      ]);
      // Like oxlint, it prints errors on stdout.
      expect(asOxlint.stdout).not.toContain("Cannot write");
      expect(reportedInOxlintJson(asOxlint.stdout).length).toBe(32);
      expect(reported(asEslint.stdout, forEslint).length).toBe(16);
      expect(everythingIn(join(String(forOxlint), "real")).length).toBe(16);
      for (let i = 0; i < 16; i++) {
        expect(readFileSync(join(String(forOxlint), "real", `${i}.js`), "utf8")).not.toStartWith("var ");
      }
    });

    test("skips a dangling link", async () => {
      using dir = tempDir("bun-lint-platform", { ".oxlintrc.json": oxlintrc(), "a.js": "debugger;\n" });
      link(join(String(dir), "nowhere"), join(String(dir), "b.js"));
      link(join(String(dir), "nowhere"), join(String(dir), "c"));
      const { stdout, exitCode } = await lint(dir, ["-f", "json"]);
      expect(reportedInOxlintJson(stdout)).toEqual(["a.js"]);
      expect(exitCode).toBe(1);
    });
  });

  describe.concurrent("how --fix writes files", () => {
    const fixable = "var a = 1\nexport { a }\n";
    const fixed = "let a = 1\nexport { a }\n";
    const noVar = ["--no-config-lookup", "--rule", "no-var: error"];

    test("leaves no temp files", async () => {
      using dir = tempDir("bun-lint-platform", { "a.js": fixable, "src/b.js": fixable, "src/c.js": fixed });
      const before = everythingIn(dir);
      const { exitCode } = await lint(dir, [...noVar, "--fix"]);
      expect(everythingIn(dir)).toEqual(before);
      expect(readFileSync(join(String(dir), "src", "b.js"), "utf8")).toBe(fixed);
      expect(exitCode).toBe(0);
    });

    // Renaming a new file over the old one would lose the old file's tags and ACL. ESLint writes every file in place.
    test.skipIf(attributes === undefined)("a file keeps its extended attributes", async () => {
      using dir = tempDir("bun-lint-platform", { "tagged.js": fixable, "plain.js": fixable });
      const [tagged, plain] = ["tagged.js", "plain.js"].map(name => join(String(dir), name));
      expect(attributes!.set(tagged, "user.tag", "hello")).toBe(true);
      const before = [tagged, plain].map(path => statSync(path).ino);
      const { exitCode } = await lint(dir, [...noVar, "--fix"]);
      expect([tagged, plain].map(path => readFileSync(path, "utf8"))).toEqual([fixed, fixed]);
      expect(attributes!.get(tagged, "user.tag")).toBe("hello");
      expect(statSync(tagged).ino).toBe(before[0]);
      // An attribute that the system sets on every file, like an SELinux label, is no reason to write in place.
      if (isLinux) expect(statSync(plain).ino).not.toBe(before[1]);
      expect(everythingIn(dir)).toEqual(["plain.js", "tagged.js"]);
      expect(exitCode).toBe(0);
    });

    // This is how the C runtime's `fopen` opens a file, and so do Python and many editors. Other processes can read and
    // write the file, but can't rename or delete it. ESLint writes it in place.
    test.skipIf(!isWindows)("fixes a file that another program has open", async () => {
      using dir = tempDir("bun-lint-platform", { "a.js": fixable });
      const { symbols, close } = dlopen("kernel32.dll", {
        CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "u64" },
        CloseHandle: { args: ["u64"], returns: "i32" },
      });
      const [GENERIC_READ, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING] = [0x80000000, 1, 2, 3];
      const name = Buffer.from(`${join(String(dir), "a.js")}\0`, "utf16le");
      const handle = symbols.CreateFileW(
        name,
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        null,
        OPEN_EXISTING,
        0,
        null,
      );
      // `INVALID_HANDLE_VALUE`. Without an open handle the test would pass no matter how the file is written.
      expect(handle).not.toBe(0xffffffffffffffffn);
      try {
        const { stderr, exitCode } = await lint(dir, [...noVar, "--fix", "a.js"]);
        expect(stderr).not.toContain("Cannot write");
        expect(readFileSync(join(String(dir), "a.js"), "utf8")).toBe(fixed);
        expect(everythingIn(dir)).toEqual(["a.js"]);
        expect(exitCode).toBe(0);
      } finally {
        symbols.CloseHandle(handle);
        close();
      }
    });
  });

  describe.concurrent("a JavaScript config file", () => {
    const timeout = slow ? 240_000 : 30_000;
    const rules = `export default [{ rules: { "no-debugger": "error", "no-var": "warn" } }];`;
    test.each([
      ["exports a config", rules, true, 1],
      [
        "prints to stdout and stderr",
        `console.log("out"); console.error("err"); process.emitWarning("old"); ${rules}`,
        true,
        1,
      ],
      ["leaves a timer running", `setInterval(() => {}, 1000); ${rules}`, true, 1],
      // ESLint keeps going too.
      ["sets process.exitCode", `process.exitCode = 5; ${rules}`, true, 1],
      ["exports an unknown config key", `export default [{ nonsense: 1 }];`, true, 2],
      ["exports options that a rule rejects", `export default [{ rules: { "no-debugger": ["error", 1] } }];`, true, 2],
      [
        "enables a rule that isn't built in",
        `export default [{ rules: { "no-var": 2, "not-built-in": 2 } }];`,
        true,
        2,
      ],
      ["exports an empty array", `export default [];`, true, 0],
      ["throws", `console.error("before"); throw new Error("boom");`, false, 2],
      ["exports a rejected promise", `export default Promise.reject(new Error("rejected"));`, false, 2],
      ["calls process.exit(0)", `process.exit(0);`, false, 2],
      ["calls process.exit(3) without printing anything", `process.exit(3);`, false, 2],
    ])(
      "one that %s",
      async (_, config, isLoaded, exitCode) => {
        using dir = tempDir("bun-lint-platform", {
          "node_modules/.keep": "",
          "eslint.config.mjs": config,
          "a.js": "debugger;\nvar a;\n",
        });
        const result = await lint(dir, ["a.js"]);
        // The config file's output is shown only if the file fails to load.
        expect(result.stdout + result.stderr).not.toMatch(/\bout\b|\berr\b|\bold\b/);
        if (!isLoaded) expect(result.stderr).toMatch(/eslint\.config\.mjs:\r?\n./);
        expect(everythingIn(dir)).toEqual(["a.js", "eslint.config.mjs", "node_modules", "node_modules/.keep"]);
        expect(result.exitCode).toBe(exitCode);
      },
      timeout,
    );

    // For example `timeout 10 bun lint`, an editor that kills the process it started, or a canceled CI step.
    test.each([
      ["waits", "await new Promise(() => setInterval(() => {}, 1000));"],
      // On other platforms the parent's exit arrives as an event, and an event loop that never turns doesn't get it.
      ...(isLinux ? [["spins", "for (;;);"]] : []),
    ])(
      "the process running one that %s forever exits when bun lint is killed",
      async (_, forever) => {
        using dir = tempDir("bun-lint-platform", {
          "eslint.config.mjs": `import { writeFileSync } from "node:fs";
            writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid));
            ${forever}
            export default [];`,
          "a.js": "a;\n",
        });
        const deadline = Date.now() + (slow ? 60_000 : 15_000);
        const until = async (condition: () => boolean) => {
          while (!condition() && Date.now() < deadline) await new Promise(resolve => setImmediate(resolve));
          return condition();
        };
        const isRunning = (pid: number) => {
          try {
            // An exited process keeps its pid until it's reaped: state Z (zombie), then briefly X (dead).
            if (isLinux) return !/^\d+ \(.*\) [ZX] /s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        };
        const proc = spawn({ cmd: [bunExe(), "lint"], env, cwd: String(dir), stdout: "ignore", stderr: "ignore" });
        const file = join(String(dir), "pid.txt");
        expect(await until(() => existsSync(file) && readFileSync(file, "utf8") !== "")).toBe(true);
        const pid = Number(readFileSync(file, "utf8"));
        try {
          expect(isRunning(pid)).toBe(true);
          reservePids(pid);
          proc.kill("SIGKILL");
          await proc.exited;
          expect(await until(() => !isRunning(pid))).toBe(true);
          // Windows reports a process as gone while it still holds its working directory, which can't be removed until then.
          const isRemoved = () => {
            try {
              rmSync(String(dir), { recursive: true, force: true });
              return true;
            } catch {
              return false;
            }
          };
          expect(await until(isRemoved)).toBe(true);
        } finally {
          // It may exit at any moment, so don't check first. ESRCH means it's already gone.
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
      },
      timeout,
    );
  });
});

// Some plugins' rules are built in, and run instead of the rules of the package that the config loads.
describe.concurrent("nativePluginRules", () => {
  // A debug build takes seconds to start a JavaScript engine.
  const timeout = isDebug || isASAN ? 120_000 : 10_000;

  /** Returns a package named `name` whose rules report "the package ran" at the top of every file. */
  const standIn = (name: string, rules: string[], report = `context.report({ node, message: "the package ran" })`) => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "99.0.0", main: "index.js" }),
    [`node_modules/${name}/index.js`]: `module.exports = {
      meta: { name: ${JSON.stringify(name)}, version: "99.0.0" },
      rules: Object.fromEntries(${JSON.stringify(rules)}.map(rule => [rule, { create: context => ({ Program(node) { ${report}; } }) }])),
    };\n`,
  });
  const packages = {
    ...standIn("eslint-plugin-react-hooks", ["rules-of-hooks"]),
    ...standIn("eslint-plugin-import", ["order"]),
  };
  const rules = { "react-hooks/rules-of-hooks": "error", "import/order": "error", "no-debugger": "error" };
  const source = {
    "a.js": `import b from "./b.js";\nimport fs from "fs";\nfunction f() {\n  if (b) useState(fs);\n}\ndebugger;\n`,
    "b.js": "export default 1;\n",
  };
  const flat = {
    ...packages,
    ...source,
    "eslint.config.js": `const hooks = require("eslint-plugin-react-hooks");\nconst imports = require("eslint-plugin-import");\nmodule.exports = [{ plugins: { "react-hooks": hooks, import: imports }, rules: ${JSON.stringify(rules)} }];\n`,
  };
  const legacy = {
    ...packages,
    ...source,
    ".eslintrc.json": JSON.stringify({
      root: true,
      parserOptions: { ecmaVersion: 2022, sourceType: "module" },
      plugins: ["react-hooks", "import"],
      rules,
    }),
  };

  /** Returns, for each rule that reports, whether the package's rule or the built-in rule ran. */
  async function whichRan(files: Record<string, string>, args: string[] = []) {
    const { raw, stderr, exitCode } = await lint(files, ["-f", "json", ...args, "a.js"], { mayFail: true });
    if (exitCode !== 1) return { stderr, exitCode };
    const messages: { ruleId: string; message: string }[] = JSON.parse(raw)[0].messages;
    return Object.fromEntries(
      messages.map(it => [it.ruleId, it.message === "the package ran" ? "package" : "built in"]),
    );
  }
  const bunfig = (value: string) => ({ "bunfig.toml": `[lint]\nnativePluginRules = ${value}\n` });
  const all = (hooks: string, imports: string) => ({
    "react-hooks/rules-of-hooks": hooks,
    "import/order": imports,
    // A core rule, which no package has.
    "no-debugger": "built in",
  });

  describe.each([
    ["eslint.config.js", flat],
    [".eslintrc.json", legacy],
  ])("%s", (_, files) => {
    test.each([
      ["unset", {}, [], all("built in", "built in")],
      ["true", bunfig("true"), [], all("built in", "built in")],
      ["false", bunfig("false"), [], all("package", "package")],
      ["[]", bunfig("[]"), [], all("package", "package")],
      [`["import"]`, bunfig(`["import"]`), [], all("package", "built in")],
      [`["react-hooks", "import"]`, bunfig(`["react-hooks", "import"]`), [], all("built in", "built in")],
      ["--no-native-plugin-rules", {}, ["--no-native-plugin-rules"], all("package", "package")],
      ["--native-plugin-rules=false", {}, ["--native-plugin-rules=false"], all("package", "package")],
      ["--native-plugin-rules import", {}, ["--native-plugin-rules", "import"], all("package", "built in")],
      ["--native-plugin-rules=react-hooks", {}, ["--native-plugin-rules=react-hooks"], all("built in", "package")],
      [
        "false, and --native-plugin-rules=true",
        bunfig("false"),
        ["--native-plugin-rules=true"],
        all("built in", "built in"),
      ],
      [
        `["import"], and --native-plugin-rules=react-hooks`,
        bunfig(`["import"]`),
        ["--native-plugin-rules=react-hooks"],
        all("built in", "package"),
      ],
      ["true, and --no-native-plugin-rules", bunfig("true"), ["--no-native-plugin-rules"], all("package", "package")],
    ] as const)(
      "%s",
      async (_, more, args, expected) => {
        expect(await whichRan({ ...files, ...more }, [...args])).toEqual(expected);
      },
      timeout,
    );

    test(
      "a disable comment applies to the package's rule",
      async () => {
        const disabled = { "a.js": `/* eslint-disable react-hooks/rules-of-hooks */\n${source["a.js"]}` };
        expect(await whichRan({ ...files, ...disabled, ...bunfig("false") })).toEqual({
          "import/order": "package",
          "no-debugger": "built in",
        });
      },
      timeout,
    );
  });

  describe.each(["eslint.config.js", ".eslintrc.json"])("eslint-plugin-react with %s", kind => {
    const config = (rules: Record<string, string>) =>
      kind === "eslint.config.js"
        ? {
            "eslint.config.js": `module.exports = [{
              languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
              plugins: { react: require("eslint-plugin-react") },
              rules: ${JSON.stringify(rules)},
            }];`,
          }
        : {
            ".eslintrc.json": JSON.stringify({
              root: true,
              parserOptions: { ecmaVersion: 2022, sourceType: "module", ecmaFeatures: { jsx: true } },
              plugins: ["react"],
              rules,
            }),
          };
    const files = {
      ...standIn("eslint-plugin-react", ["jsx-key"]),
      ...config({ "react/jsx-key": "error", "no-debugger": "error" }),
      "a.js": "export const a = [<b />];\ndebugger;\n",
    };
    const by = (react: string) => ({ "react/jsx-key": react, "no-debugger": "built in" });
    const others = "@typescript-eslint,react-hooks,import,n,prettier";

    test.each([
      ["unset", {}, [], "built in"],
      ["true", bunfig("true"), [], "built in"],
      ["false", bunfig("false"), [], "package"],
      [`["import"]`, bunfig(`["import"]`), [], "package"],
      [`["react"]`, bunfig(`["react"]`), [], "built in"],
      ["--no-native-plugin-rules", {}, ["--no-native-plugin-rules"], "package"],
      ["every other plugin", {}, [`--native-plugin-rules=${others}`], "package"],
      ["every other plugin and react", {}, [`--native-plugin-rules=${others},react`], "built in"],
    ] as const)(
      "%s",
      async (_, more, args, expected) => {
        expect(await whichRan({ ...files, ...more }, [...args])).toEqual(by(expected));
      },
      timeout,
    );

    test.each([[[]], [["--no-native-plugin-rules"]]])(
      "a disable comment applies to whichever rule runs %j",
      async args => {
        const disabled = { "a.js": `/* eslint-disable react/jsx-key */\n${files["a.js"]}` };
        expect(await whichRan({ ...files, ...disabled }, args)).toEqual({ "no-debugger": "built in" });
      },
      timeout,
    );
  });

  // oxlint's `react` plugin has these rules. eslint-plugin-react doesn't.
  test.each(["rules-of-hooks", "only-export-components"])(
    "enabling react/%s is an error, because eslint-plugin-react doesn't have it",
    async rule => {
      const files = {
        ...standIn("eslint-plugin-react", ["jsx-key"]),
        "eslint.config.js": `module.exports = [{ plugins: { react: require("eslint-plugin-react") }, rules: { "react/${rule}": "error" } }];`,
        "a.js": "export {};\n",
      };
      const { stderr, exitCode } = await lint(files, ["a.js"], { mayFail: true });
      expect(stderr).toContain(`Key "rules": Key "react/${rule}": Could not find "${rule}" in plugin "react".`);
      expect(exitCode).toBe(2);
    },
    timeout,
  );

  test(
    "a different plugin that a config registers as `react` runs its own rules",
    async () => {
      const files = {
        ...standIn("eslint-plugin-react-x", ["jsx-key"]),
        "eslint.config.js": `module.exports = [{
          languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
          plugins: { react: require("eslint-plugin-react-x") },
          rules: { "react/jsx-key": "error" },
        }];`,
        "a.js": "export const a = [<b />];\n",
      };
      expect(await whichRan(files)).toEqual({ "react/jsx-key": "package" });
    },
    timeout,
  );

  // Same as ESLint 10.12. None of the plugin's rules are on, so a built-in plugin doesn't need to run anything in
  // JavaScript, but `bun lint` still knows which rules the plugin has.
  test.each([
    ["react/nope", "eslint-plugin-react", false],
    // oxlint's `react` plugin has it.
    ["react/only-export-components", "eslint-plugin-react", false],
    ["import/nope", "eslint-plugin-import", false],
    ["n/nope", "eslint-plugin-n", false],
    ["react-hooks/nope", "eslint-plugin-react-hooks", false],
    ["@typescript-eslint/nope", "@typescript-eslint/eslint-plugin", false],
    // A newer version of the package, or a fork with its own rule.
    ["react/other", "eslint-plugin-react", true],
    ["import/other", "eslint-plugin-import", true],
    // Another package.
    ["import-x/other", "eslint-plugin-import-x", true],
    ["import-x/nope", "eslint-plugin-import-x", false],
    ["import/other", "eslint-plugin-import-x", true],
    ["react/other", "@eslint-react/eslint-plugin", true],
    ["react/jsx-key", "@eslint-react/eslint-plugin", false],
  ] as const)(
    "%s, mentioned only in a comment, with %s",
    async (id, name, exists) => {
      const prefix = id.slice(0, id.lastIndexOf("/"));
      const files = {
        ...standIn(name, ["other"]),
        "eslint.config.js": `module.exports = [{ plugins: { ${JSON.stringify(prefix)}: require("${name}") } }];`,
        "disables.js": `// eslint-disable-next-line ${id}\nmodule.exports = 1;\n`,
        "turns-on.js": `/* eslint ${id}: "error" */\nmodule.exports = 1;\n`,
      };
      const { raw } = await lint(files, ["-f", "json", "disables.js", "turns-on.js"], { mayFail: true });
      const reports = (JSON.parse(raw) as { messages: any[] }[]).map(it =>
        it.messages.map(it => `${it.line}:${it.column} ${it.ruleId} ${it.message}`),
      );
      const missed = [`1:1 ${id} Definition for rule '${id}' was not found.`];
      const unused = [`1:1 null Unused eslint-disable directive (no problems were reported from '${id}').`];
      expect(reports).toEqual(exists ? [unused, [`1:1 ${id} the package ran`]] : [missed, missed]);
    },
    timeout,
  );

  // Same as ESLint 10.12 with eslint-plugin-react 7.37.5, where 98 rules have no `meta.type`.
  test(
    "--fix-type never applies the fix of a rule without meta.type, and its metadata has no type",
    async () => {
      const files = {
        ...standIn("eslint-plugin-react", ["self-closing-comp", "jsx-key"]),
        "eslint.config.js": `module.exports = [{
          languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
          plugins: { react: require("eslint-plugin-react") },
          rules: { "react/self-closing-comp": "error", "react/jsx-key": "error", "no-var": "error" },
        }];`,
        "a.js": "var a = [<b></b>];\nexport { a };\n",
      };
      const json = async (...flags: string[]) =>
        JSON.parse((await lint(files, [...flags, "a.js"], { mayFail: true })).raw);
      const fixed = async (...flags: string[]) => (await json("--fix-dry-run", ...flags, "-f", "json"))[0].output;
      expect(await fixed()).toBe("let a = [<b />];\nexport { a };\n");
      const withoutIt = "let a = [<b></b>];\nexport { a };\n";
      expect(await fixed("--fix-type", "suggestion")).toBe(withoutIt);
      expect(await fixed("--fix-type", "problem,suggestion,layout,directive")).toBe(withoutIt);
      expect(await fixed("--fix-type", "layout")).toBeUndefined();
      const { rulesMeta } = (await json("-f", "json-with-metadata")).metadata;
      expect(rulesMeta["no-var"].type).toBe("suggestion");
      expect(rulesMeta["react/self-closing-comp"]).toEqual({ fixable: "code" });
      expect(rulesMeta["react/jsx-key"]).toEqual({});
    },
    timeout,
  );

  // eslint-plugin-import-lite, which @antfu/eslint-config registers as `import`, has no `meta`. Neither does
  // eslint-plugin-react.
  describe("a plugin without meta.name is identified by the package it was loaded from", () => {
    /** Like `standIn` without `meta`. The first rule accepts two words that eslint-plugin-import's rule rejects. */
    const nameless = (name: string, rules: string[]) => ({
      [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "99.0.0", main: "index.js" }),
      [`node_modules/${name}/index.js`]: `module.exports = {
        rules: Object.fromEntries(${JSON.stringify(rules)}.map((rule, at) => [rule, {
          meta: { schema: at === 0 ? [{ enum: ["top-level", "inline"] }] : [] },
          create: context => ({ Program(node) { context.report({ node, message: "the package ran" }); } }),
        }])),
      };\n`,
    });
    const config = (prefix: string, name: string, rules: object) => ({
      "eslint.config.js": `module.exports = [{
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { ${prefix}: require("${name}") },
        rules: ${JSON.stringify(rules)},
      }];`,
    });
    const code = {
      "a.js": `foo();\nimport b from "./b.js";\nexport const a = [<b />];\n`,
      "b.js": "export default 1;\n",
    };

    test.each([
      ["import", "eslint-plugin-import-lite", "package"],
      ["import", "eslint-plugin-import", "built in"],
    ] as const)(
      "%s loaded from %s",
      async (prefix, name, expectedToRun) => {
        const rules = { "import/consistent-type-specifier-style": ["error", "top-level"], "import/first": "error" };
        const files = {
          ...nameless(name, ["consistent-type-specifier-style", "first"]),
          ...config(prefix, name, rules),
          ...code,
        };
        const answer = await whichRan(files);
        expect(answer).toEqual(
          expectedToRun === "package"
            ? { "import/consistent-type-specifier-style": "package", "import/first": "package" }
            : // eslint-plugin-import's rule rejects "top-level".
              { stderr: expect.stringContaining(`Key "import/consistent-type-specifier-style"`), exitCode: 2 },
        );
      },
      timeout,
    );

    test(
      "react loaded from eslint-plugin-react",
      async () => {
        const files = {
          ...nameless("eslint-plugin-react", ["other", "jsx-key"]),
          ...config("react", "eslint-plugin-react", { "react/jsx-key": "error" }),
          ...code,
        };
        expect(await whichRan(files)).toEqual({ "react/jsx-key": "built in" });
      },
      timeout,
    );

    test(
      "a disable comment for a rule that only eslint-plugin-import has reports that the rule wasn't found",
      async () => {
        const files = {
          ...nameless("eslint-plugin-import-lite", ["consistent-type-specifier-style", "first"]),
          ...config("import", "eslint-plugin-import-lite", {}),
          "a.js": "// eslint-disable-next-line import/no-unresolved\nexport {};\n",
        };
        const { raw } = await lint(files, ["-f", "json", "a.js"], { mayFail: true });
        expect((JSON.parse(raw)[0].messages as any[]).map(it => it.message)).toEqual([
          "Definition for rule 'import/no-unresolved' was not found.",
        ]);
      },
      timeout,
    );

    const first = { "import/first": "error" };
    test(
      "the last node_modules in the path determines the package, as in pnpm's store",
      async () => {
        const inStore = (name: string) => `.pnpm/${name}@1.0.0/node_modules/${name}`;
        const run = (name: string) =>
          whichRan({
            ...nameless(inStore(name), ["other", "first"]),
            ...config("import", `./node_modules/${inStore(name)}`, first),
            ...code,
          });
        expect(await Promise.all([run("eslint-plugin-import-lite"), run("eslint-plugin-import")])).toEqual([
          { "import/first": "package" },
          { "import/first": "built in" },
        ]);
      },
      timeout,
    );

    test(
      "a plugin that another package re-exports is identified by the package that defines it",
      async () => {
        const run = (name: string) =>
          whichRan({
            ...nameless(name, ["other", "first"]),
            "node_modules/shared/package.json": `{ "name": "shared", "main": "index.js" }`,
            "node_modules/shared/index.js": `exports.plugin = require("${name}");\n`,
            ...config("import", "shared", first),
            "eslint.config.js": config("import", "shared", first)["eslint.config.js"].replace(
              `require("shared")`,
              `require("shared").plugin`,
            ),
            ...code,
          });
        expect(await Promise.all([run("eslint-plugin-import-lite"), run("eslint-plugin-import")])).toEqual([
          { "import/first": "package" },
          { "import/first": "built in" },
        ]);
      },
      timeout,
    );

    test(
      "a plugin object defined in the config file is identified by its prefix",
      async () => {
        const files = {
          "eslint.config.js": `module.exports = [{
            plugins: { import: { rules: { first: { create: context => ({ Program(node) { context.report({ node, message: "the package ran" }); } }) } } } },
            rules: ${JSON.stringify(first)},
          }];`,
          "a.js": `foo();\nimport b from "./b.js";\nb;\n`,
          "b.js": code["b.js"],
        };
        expect(await whichRan(files)).toEqual({ "import/first": "built in" });
      },
      timeout,
    );
  });

  // In an .oxlintrc.json, `plugins` lists oxlint's built-in plugins, and `jsPlugins` always run in JavaScript.
  test(
    "has no effect with an .oxlintrc.json",
    async () => {
      const files = {
        ...packages,
        "a.js": `import "./a.js";\n${source["a.js"]}`,
        ".oxlintrc.json": JSON.stringify({
          plugins: ["import", "react"],
          jsPlugins: [{ name: "hooks", specifier: "eslint-plugin-react-hooks" }],
          rules: { "import/no-self-import": "error", "react/rules-of-hooks": "error", "hooks/rules-of-hooks": "error" },
        }),
      };
      const run = async (more: Record<string, string>) =>
        (await lint({ ...files, ...more }, ["-f", "unix", "a.js"])).stdout;
      const [plain, none, some] = await Promise.all([run({}), run(bunfig("false")), run(bunfig(`["import"]`))]);
      expect(plain).toContain("the package ran");
      expect(plain).toContain("import(no-self-import)");
      expect(plain).toContain("react-hooks(rules-of-hooks)");
      expect([none, some]).toEqual([plain, plain]);
    },
    timeout,
  );

  test(
    "prettier/prettier is treated like any other plugin's rule",
    async () => {
      const files = {
        ...standIn("eslint-plugin-prettier", ["prettier"]),
        "eslint.config.js": `const prettier = require("eslint-plugin-prettier");\nmodule.exports = [{ plugins: { prettier }, rules: { "prettier/prettier": "error" } }];\n`,
        "a.js": "a  ;\n",
      };
      const [none, others] = await Promise.all([
        whichRan({ ...files, ...bunfig("false") }),
        whichRan({ ...files, ...bunfig(`["import"]`) }),
      ]);
      expect([none, others]).toEqual([{ "prettier/prettier": "package" }, { "prettier/prettier": "package" }]);
    },
    timeout,
  );

  test(
    "--print-config prints what ESLint prints, plus a note on stderr with the file's rules that run in JavaScript",
    async () => {
      const [builtIn, mixed] = await Promise.all([
        lint(flat, ["--print-config", "a.js"]),
        lint({ ...flat, ...bunfig(`["import"]`) }, ["--print-config", "a.js"]),
      ]);
      expect(builtIn.stderr).toBe("");
      expect(mixed.stderr).toBe(
        "note: these rules run in JavaScript: react-hooks/rules-of-hooks. All other rules are built in.",
      );
      expect(JSON.parse(mixed.raw)).toEqual(JSON.parse(builtIn.raw));
    },
    timeout,
  );

  // Only built-in rules have type information.
  test(
    "a package's rule that needs type information doesn't run, and the run reports it and exits with 2",
    async () => {
      const throwsForTypes = `throw new Error("You have used a rule which requires type information, but don't have parserOptions set to generate type information for this file.")`;
      const files = {
        ...standIn("@typescript-eslint/eslint-plugin", ["no-floating-promises"], throwsForTypes),
        "eslint.config.js": `const ts = require("@typescript-eslint/eslint-plugin");\nmodule.exports = [{ plugins: { "@typescript-eslint": ts }, rules: { "@typescript-eslint/no-floating-promises": "error" } }];\n`,
        "a.js": "a;\n",
      };
      const result = await lint({ ...files, ...bunfig("false") }, ["a.js"], { mayFail: true });
      expect(result.stderr).toContain(
        "1 rule did not run because there is no type information for the files: @typescript-eslint/no-floating-promises\n  Use --native-plugin-rules=@typescript-eslint to run the built-in versions.",
      );
      expect(result.exitCode).toBe(2);
    },
    timeout,
  );

  test("without a config file no package is loaded, and the built-in rules run", async () => {
    const files = { "a.ts": "const a: any = 1;\nexport { a };\n" };
    const [plain, off] = await Promise.all([
      lint(files, ["-f", "unix", "a.ts"]),
      lint({ ...files, ...bunfig("false") }, ["-f", "unix", "a.ts"]),
    ]);
    expect(plain.stdout).toContain("[Warning/@typescript-eslint/no-explicit-any]");
    expect(off.stdout).toBe(plain.stdout);
  });

  // Only this package's configs are loaded unless its rules are needed, as they are here.
  test(
    "`false` runs the @typescript-eslint package's rules with an .eslintrc.json",
    async () => {
      const files = {
        ...standIn("@typescript-eslint/eslint-plugin", ["no-explicit-any"]),
        ".eslintrc.json": JSON.stringify({
          root: true,
          plugins: ["@typescript-eslint"],
          rules: { "@typescript-eslint/no-explicit-any": "error" },
        }),
        "a.js": "a;\n",
      };
      expect(await whichRan({ ...files, ...bunfig("false") })).toEqual({
        "@typescript-eslint/no-explicit-any": "package",
      });
    },
    timeout,
  );

  test(
    "a plugin package that isn't installed is an error only if its own rules have to run",
    async () => {
      const files = { ...legacy, ...standIn("eslint-plugin-import", ["order"]) };
      const without = Object.fromEntries(Object.entries(files).filter(([name]) => !name.includes("react-hooks/")));
      expect(await whichRan(without)).toEqual(all("built in", "built in"));
      const missingPackage = await whichRan({ ...without, ...bunfig("false") });
      expect(missingPackage.exitCode).toBe(2);
      expect(missingPackage.stderr).toContain(`ESLint couldn't find the plugin "eslint-plugin-react-hooks".`);
    },
    timeout,
  );

  test.each([
    [
      `["imprt"]`,
      'Unknown plugin "imprt" in --native-plugin-rules\n  Available plugins: @typescript-eslint, react-hooks, import, n, react, prettier, json, markdown\n',
    ],
    [`["unicorn"]`, 'Unknown plugin "unicorn" in --native-plugin-rules'],
    [`["true"]`, 'Unknown plugin "true" in --native-plugin-rules'],
    [`"import"`, "expected boolean or array but received string"],
    ["[1]", "expected string but received number"],
  ])("nativePluginRules = %s is rejected", async (value, message) => {
    const result = await lint({ ...flat, ...bunfig(value) }, ["a.js"], { mayFail: true });
    expect(result.stderr).toContain(message);
    expect(result.exitCode).toBe(2);
  });
});
// tsc reports these errors from its checker (`checkGrammar*`). oxc reports them from its parser or its semantic pass, and oxlint
// doesn't lint a file that has one. Every row was run on oxlint 1.87 with `-f json`.
describe("TypeScript grammar errors with an .oxlintrc.json", () => {
  type Reported = {
    filename: string;
    code?: string;
    message: string;
    help?: string;
    labels: { label?: string; span: { offset: number; length: number } }[];
  };
  /** Formats an error as `TS(1016) The message. @15+1 "the label", 3+2 help: The help.` */
  const print = ({ code, message, help, labels }: Reported) => {
    const spans = labels.map(({ label, span }) => `${span.offset}+${span.length}${label ? ` "${label}"` : ""}`);
    return `${code ? `${code} ` : ""}${message} @${spans.join(", ")}${help ? ` help: ${help}` : ""}`;
  };
  const run = async (files: Record<string, string>, config: Record<string, string>) => {
    const { raw, exitCode } = await lint({ ...config, ...files }, ["-f", "json"]);
    const errors: Record<string, string[]> = {};
    for (const it of JSON.parse(raw).diagnostics as Reported[]) (errors[it.filename] ??= []).push(print(it));
    return { errors, exitCode };
  };
  const oxlintrc = { ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" } }) };

  const rejected: Record<string, [code: string, ...errors: string[]][]> = {
    "ts": [
      [
        "await <T,>(x) => 1; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @13+0 help: Try inserting a semicolon here",
      ],
      [
        "function f(a?, b, c? = 1) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        "TS(1015) A parameter cannot have a question mark and an initializer. @18+1",
      ],
      [
        "function f(a? = 1, b, c) {}",
        "TS(1015) A parameter cannot have a question mark and an initializer. @11+1",
        "TS(1016) A required parameter cannot follow an optional parameter. @19+1",
        "TS(1016) A required parameter cannot follow an optional parameter. @22+1",
      ],
      [
        "function f(a?, b, ...c?) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        "TS(1047) A rest parameter cannot be optional @22+1 help: Remove this `?`. The default value is an empty array",
      ],
      [
        "function f(a?, b, ...c, d) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        "A rest parameter must be last in a parameter list @18+4",
      ],
      [
        "function f(...a? = []) {}",
        "TS(1047) A rest parameter cannot be optional @15+1 help: Remove this `?`. The default value is an empty array",
        "A rest parameter cannot have an initializer. @14+7",
      ],
      [
        "function f(...a?: any = []) {}",
        "TS(1047) A rest parameter cannot be optional @15+1 help: Remove this `?`. The default value is an empty array",
        'Expected `,` or `)` but found `=` @22+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(a?, b, ...c = []) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        "A rest parameter cannot have an initializer. @21+6",
      ],
      [
        "function f(a?, b = (x?, y) => 1, c) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @24+1",
        "TS(1016) A required parameter cannot follow an optional parameter. @33+1",
      ],
      [
        "function f(private a?, b) {}",
        "TS(1090) 'private' modifier cannot appear on a parameter. @11+7 help: No modifiers are allowed here.",
        "TS(1016) A required parameter cannot follow an optional parameter. @23+1",
      ],
      [
        "class A { constructor(private a?, b, public c? = 1) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @34+1",
        "TS(1015) A parameter cannot have a question mark and an initializer. @44+1",
      ],
      [
        "class A { constructor(a?, private b) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @26+9",
      ],
      [
        "class A { constructor(a?, @d b) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @26+4",
      ],
      [
        "function f(a?, b): asserts b is string {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
      ],
      [
        "function f(a?, /* c */ b /* d */ : number /* e */, c?) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @23+18",
      ],
      [
        "function f(...a /* x */ ? /* y */ : any) {}",
        "TS(1047) A rest parameter cannot be optional @24+1 help: Remove this `?`. The default value is an empty array",
      ],
      [
        "function f(a /* x */ ? /* y */ : any = 1) {}",
        "TS(1015) A parameter cannot have a question mark and an initializer. @11+1",
      ],
      [
        "function f([a, b] ? : any = 1) {}",
        "TS(1015) A parameter cannot have a question mark and an initializer. @11+6",
      ],
      ["function f(...[a, b] = []) {}", "A rest parameter cannot have an initializer. @14+11"],
      ["function f(... /*x*/ a = []) {}", "A rest parameter cannot have an initializer. @21+6"],
      ["function f(...a: any[] /*x*/, b) {}", "A rest parameter must be last in a parameter list @11+11"],
      [
        "function f(...a /*x*/ , /*y*/ ) {}",
        "A rest parameter or binding pattern may not have a trailing comma. @22+1 help: Remove the trailing comma here",
      ],
      ["function f(a?, this) {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @15+4"],
      [
        "function f(a, this: any, b?, c) {}",
        "Identifier expected. 'this' is a reserved word that cannot be used here. @14+4",
      ],
      [
        "type F = (a?, this: any) => void;",
        "Identifier expected. 'this' is a reserved word that cannot be used here. @14+4",
      ],
      [
        "function f(this: any, this: any) {}",
        "Identifier expected. 'this' is a reserved word that cannot be used here. @22+4",
      ],
      [
        "let x = { m(a?, b) {}, set s(a?) {}, get g(a?) { return 1 } };",
        "TS(1016) A required parameter cannot follow an optional parameter. @16+1",
        "TS(1051) A 'set' accessor cannot have an optional parameter. @29+2",
        "A 'get' accessor must not have any formal parameters. @42+4 help: Remove these parameters here",
      ],
      ["declare const a: number = 1;", "TS(1039) Initializers are not allowed in ambient contexts. @26+1"],
      ["declare let a = 1;", "TS(1039) Initializers are not allowed in ambient contexts. @16+1"],
      ["declare var a = 1;", "TS(1039) Initializers are not allowed in ambient contexts. @16+1"],
      [
        "declare class A { readonly y = 1; readonly z: number = 1; readonly w = f(); readonly v = -1; readonly u = [] }",
        "TS(1039) Initializers are not allowed in ambient contexts. @55+1",
      ],
      [
        "declare namespace N { export default 1; }",
        "TS(1319) A default export can only be used in an ECMAScript-style module. @22+17",
      ],
      [
        'declare module "m" { export default function f() {} }',
        "TS(1183) An implementation cannot be declared in ambient contexts. @49+0",
      ],
      [
        'declare module "m" { export default class { m() {} } }',
        "TS(1183) An implementation cannot be declared in ambient contexts. @48+0",
      ],
      ["declare global { var a = 1; a; }", "TS(1039) Initializers are not allowed in ambient contexts. @25+1"],
      ["declare function* g(): any;", "TS(1221) Generators are not allowed in an ambient context. @16+11"],
      ["declare async function* f(): any;", "TS(1221) Generators are not allowed in an ambient context. @22+11"],
      ["function* g(): any;", "TS(1222) An overload signature cannot be declared as a generator. @0+19"],
      [
        "function* g(): any; function* g() {}",
        "TS(1222) An overload signature cannot be declared as a generator. @0+19",
      ],
      ["class A { *g(): any; *g() {} }", "TS(1222) An overload signature cannot be declared as a generator. @10+10"],
      [
        "declare class A { *g(): any; async m(): any; async *n(): any }",
        "TS(1221) Generators are not allowed in an ambient context. @18+10",
        "TS(1221) Generators are not allowed in an ambient context. @51+9",
      ],
      [
        "declare const f = function () { a; let b = 1; function g() {} };",
        "TS(1039) Initializers are not allowed in ambient contexts. @43+1",
        "TS(1183) An implementation cannot be declared in ambient contexts. @59+0",
      ],
      [
        "declare const c = class { m() {} x = 1 };",
        "TS(1183) An implementation cannot be declared in ambient contexts. @30+0",
        "TS(1039) Initializers are not allowed in ambient contexts. @37+1",
      ],
      [
        "declare namespace N { namespace M { a; function f() {} } }",
        "TS(1036) Statements are not allowed in ambient contexts. @36+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @52+0",
      ],
      [
        "namespace N { declare const a = 1; declare function f() {} }",
        "TS(1183) An implementation cannot be declared in ambient contexts. @56+0",
      ],
      [
        'declare namespace N { import a = b.c; export import d = b.c; export { a }; export * from "x"; }',
        "TS(1194) Export declarations are not permitted in a namespace. @75+18",
      ],
      [
        "class A { a!: number = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @11+1",
      ],
      [
        "class A { a! = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @11+1",
      ],
      [
        "class A { a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @11+1",
      ],
      [
        "class A { static a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @18+1",
      ],
      [
        "abstract class A { abstract a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @29+1",
      ],
      [
        "declare class A { a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @19+1",
      ],
      [
        "class A { declare a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @19+1",
      ],
      [
        "class A { accessor a!: number; accessor b?: number; accessor c! = 1; accessor d!; }",
        "TS(1276) An 'accessor' property cannot be declared optional. @41+1 help: Remove this `?`",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @62+1",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @79+1",
      ],
      [
        "declare class A { accessor a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @28+1",
      ],
      [
        "class A { declare accessor a!: number; }",
        "TS(1243) 'accessor' modifier cannot be used with 'declare' modifier. @10+7 help: Allowed modifiers are: private, protected, public, static, abstract, override",
      ],
      [
        "abstract class A { abstract accessor a!: number; abstract accessor b = 1; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @38+1",
      ],
      [
        "let a!: number = 1;",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @5+1",
      ],
      ["let a! = 1;", "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @5+1"],
      ["let a!;", "TS(1264) Declarations with definite assignment assertions must also have type annotations. @5+1"],
      [
        "const a!: number = 1;",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @7+1",
      ],
      [
        "declare let a!: number;",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @13+1",
      ],
      [
        "class A { m(): void; }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { m(): void; n() {} }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { m(): void; m(): void; }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @21+1",
      ],
      [
        "class A { m(): void; x = 1; m() {} }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { [m](): void; [n](): void; }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @24+1",
      ],
      [
        "class A { m(): void; m = 1 }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { m(): void; abstract m(): void }",
        "TS(1244) Abstract methods can only appear within an abstract class. @30+1",
      ],
      [
        "abstract class A { abstract m(): void; m(): void; }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @39+1",
      ],
      ["class A { constructor(); }", "TS(2390) Constructor implementation is missing. @10+11"],
      ["class A { constructor(); m() {} }", "TS(2390) Constructor implementation is missing. @10+11"],
      ["class A { constructor(); constructor(a); }", "TS(2390) Constructor implementation is missing. @25+11"],
      [
        "class A { m(): void; static {} m() {} }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "(class { m(): void; });",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @9+1",
      ],
      [
        "class A { get a(): number; set a(v: number); }",
        "Getters and setters must have an implementation. @14+1",
        "Getters and setters must have an implementation. @31+1",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @31+1",
      ],
      [
        "class A { declare m(): void; }",
        "TS(1031) 'declare' modifier cannot appear on class elements of this kind. @10+7 help: Allowed modifiers are: private, protected, public, static, abstract, override, async",
      ],
      ["class A { get a(): number; get a() { return 1 } }", "Getters and setters must have an implementation. @14+1"],
      [
        "class A { m(); }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { m() }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      [
        "class A { m()\n n() {} }",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @10+1",
      ],
      ["interface I { set a(v): void }", "TS(1095) A 'set' accessor cannot have a return type annotation. @22+6"],
      ["interface I { set a(v?) }", "TS(1051) A 'set' accessor cannot have an optional parameter. @20+2"],
      ["declare class A { set a(v = 1); }", "A 'set' accessor cannot have an initializer. @23+7"],
      ["declare class A { set a(v): void; }", "TS(1095) A 'set' accessor cannot have a return type annotation. @26+6"],
      ["abstract class A { abstract set a(v = 1); }", "A 'set' accessor cannot have an initializer. @33+7"],
      [
        "abstract class A { abstract set a(v): void; }",
        "TS(1095) A 'set' accessor cannot have a return type annotation. @36+6",
      ],
      ["class A { set a(v = 1); }", "A 'set' accessor cannot have an initializer. @15+7"],
      ['declare module "m" { namespace N { a; } }', "TS(1036) Statements are not allowed in ambient contexts. @35+2"],
      ["declare global { namespace N { a; } }", "TS(1036) Statements are not allowed in ambient contexts. @31+2"],
      ["let o = { set a(v): void {} };", "TS(1095) A 'set' accessor cannot have a return type annotation. @18+6"],
      ["let o = { get a<T>() { return 1 } };", "TS(1094) An accessor cannot have type parameters. @15+3"],
      [
        "class A { constructor(): void; constructor() {} }",
        "TS(1093) Type annotation cannot appear on a constructor declaration. @25+4",
      ],
      ["class A { constructor(): A {} }", "TS(1093) Type annotation cannot appear on a constructor declaration. @25+1"],
      [
        "declare class A { constructor(): A; }",
        "TS(1093) Type annotation cannot appear on a constructor declaration. @33+1",
      ],
      [
        "class A { constructor<T>(); constructor() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @21+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "let x: number?;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @7+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "let x: ?number;",
        "TS(17020) '?' at the start of a type is not valid TypeScript syntax. @7+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "let x: number!;",
        "TS(17019) '!' at the end of a type is not valid TypeScript syntax. @7+7 help: Did you mean to write 'number'?",
      ],
      [
        "let x: !number;",
        "TS(17020) '!' at the start of a type is not valid TypeScript syntax. @7+7 help: Did you mean to write 'number'?",
      ],
      [
        "let x: { a: number? };",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @12+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "let x: [a: number?];",
        "TS(5086) A labeled tuple element is declared as optional with a question mark after the name and before the colon, rather than after the type. @11+7",
      ],
      [
        "let x: [number?, string];",
        'TS(1257) A required element cannot follow an optional element. @17+6 "Required element here", 8+7 "Optional element seen here"',
      ],
      [
        "let x: [a?: number, b: string];",
        'TS(1257) A required element cannot follow an optional element. @20+9 "Required element here", 8+10 "Optional element seen here"',
      ],
      [
        "let x: [number?, ...string[], boolean];",
        'TS(1257) A required element cannot follow an optional element. @30+7 "Required element here", 8+7 "Optional element seen here"',
      ],
      ["let x: [...a?: string[]];", "TS(5085) A tuple member cannot be both optional and rest. @8+15"],
      [
        "let x: [a: ...string[]];",
        "TS(5087) A labeled tuple element is declared as rest with a '...' before the name, rather than before the type. @11+11",
      ],
      [
        "let x: [a?: number?];",
        "TS(5086) A labeled tuple element is declared as optional with a question mark after the name and before the colon, rather than after the type. @12+7",
      ],
      [
        "let x: asserts a;",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @7+9",
      ],
      [
        "let x: asserts a is string;",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @7+19",
      ],
      [
        "let x: this is string;",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @7+14",
      ],
      [
        "class A { get g(): this is string { return 1 } }",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @19+14",
      ],
      [
        "let o = { m(a): a is string { return true }, get g(): a is string { return 1 } };",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @54+11",
      ],
      [
        "type F = new (a) => a is string;",
        "TS(1228) A type predicate is only allowed in return type position for functions and methods. @20+11",
      ],
      [
        "let x: infer U;",
        "TS(1338) 'infer' declarations are only permitted in the 'extends' clause of a conditional type. @7+7",
      ],
      [
        "type T = infer U;",
        "TS(1338) 'infer' declarations are only permitted in the 'extends' clause of a conditional type. @9+7",
      ],
      [
        "type T<A> = A extends string ? infer U : never;",
        "TS(1338) 'infer' declarations are only permitted in the 'extends' clause of a conditional type. @31+7",
      ],
      [
        "type T<A> = infer U extends string ? 1 : 2;",
        "TS(1338) 'infer' declarations are only permitted in the 'extends' clause of a conditional type. @12+7",
      ],
      [
        "let x: readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "let x: readonly Array<number>;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "let x: readonly (number[]);",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "let x: readonly readonly number[];",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "let x: readonly string[] | readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @27+8",
      ],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["f<>();", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["new A<>();", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["let x = f<>;", "TS(1099) Type argument list cannot be empty. @9+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface A extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      ["function f<>() {}", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["interface A<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type A<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["let x: <>() => void;", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["let x: typeof a<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a")<>;', "TS(1099) Type argument list cannot be empty. @18+2"],
      ["f<>``;", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["let x: import(a);", "TS(1141) String literal expected. @14+1"],
      ["let x: import(`a`);", "TS(1141) String literal expected. @14+3"],
      ["let x: typeof import(a);", "TS(1141) String literal expected. @21+1"],
      ["let x: { [k: string] };", "TS(1021) An index signature must have a type annotation. @9+11"],
      ["let x: { [k?: string]: number };", "TS(1019) An index signature parameter cannot have a question mark. @11+1"],
      ["let x: { [...k: string[]]: number };", "Unexpected token @10+3"],
      ["let x: { [public k: string]: number };", "Unexpected token @17+1"],
      [
        'let x: { [k: string = "a"]: number };',
        'Expected `,` or `]` but found `=` @20+1 "`,` or `]` expected", 9+1 "Opened here"',
      ],
      [
        "let x: { [k: string, j: string]: number };",
        "TS(1096) An index signature must have exactly one parameter. @9+22",
      ],
      [
        "let x: { [k: string,]: number };",
        "Index signature declarations may not have a trailing comma. @19+1 help: Remove the trailing comma here",
      ],
      ["let x: { []: number };", "Unexpected token @10+1"],
      [
        "let x: { [k: boolean]: number };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+10",
      ],
      [
        'let x: { [k: "a"]: number };',
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+3",
      ],
      [
        "let x: { [k: 1]: number };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+1",
      ],
      ["class A { [k: string]; }", "TS(1021) An index signature must have a type annotation. @10+11"],
      ["interface I { [k: string] }", "TS(1021) An index signature must have a type annotation. @14+11"],
      ["enum E { [a] }", "TS(1164) Computed property names are not allowed in enums. @10+1"],
      ["enum E { [`a${b}`] }", "TS(1164) Computed property names are not allowed in enums. @10+7"],
      ["enum E { [1] }", "TS(2452) An enum member cannot have a numeric name. @10+1"],
      ["enum E { 1 }", "TS(2452) An enum member cannot have a numeric name. @9+1"],
      ["enum E { 1.5 = 2 }", "TS(2452) An enum member cannot have a numeric name. @9+3"],
      ["enum E { 1n }", "TS(2452) An enum member cannot have a numeric name. @9+2"],
      ["enum E { #a }", "Unexpected token @9+2"],
      ["enum E { A = 'x', B }", "Enum member must have initializer. @18+1"],
      ["enum E { A = f(), B }", "Enum member must have initializer. @18+1"],
      ["enum E { A = `x`, B }", "Enum member must have initializer. @18+1"],
      ["enum E { A = x as number, B }", "Enum member must have initializer. @26+1"],
      [
        "enum E { A = 'x', B, C }",
        "Enum member must have initializer. @18+1",
        "Enum member must have initializer. @21+1",
      ],
      ["declare enum E { A = 'x', B }", "Enum member must have initializer. @26+1"],
      ["const enum E { A = 'x', B }", "Enum member must have initializer. @24+1"],
      [
        "enum E { A, A }",
        'Identifier `A` has already been declared @9+1 "`A` has already been declared here", 12+1 "It can not be redeclared here"',
      ],
      ["enum any {}", "TS(2431) Enum name cannot be 'any' @5+3"],
      [
        "class A implements B extends C {}",
        "TS(1173) 'extends' clause must precede 'implements' clause @8+10 \"'implements' clause found here\", 21+7 \"'extends' clause found here\" help: Move the 'extends' clause before the 'implements' clause",
      ],
      [
        "class A implements B implements C {}",
        "TS(1175) 'implements' clause already seen @8+10, 21+10 help: Merge the two 'implements' clauses into one by a ','",
      ],
      ["class A extends B extends C {}", "TS(1172) 'extends' clause already seen @18+7"],
      [
        "class A extends B, C {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      ["class A extends B implements C extends D {}", "TS(1172) 'extends' clause already seen @31+7"],
      ["class A implements {}", "Unexpected token @19+1"],
      [
        "class A extends B implements C implements D implements E {}",
        "TS(1175) 'implements' clause already seen @18+10, 31+10 help: Merge the two 'implements' clauses into one by a ','",
        "TS(1175) 'implements' clause already seen @18+10, 44+10 help: Merge the two 'implements' clauses into one by a ','",
      ],
      ["interface A implements B {}", "TS(1176) Interface declaration cannot have 'implements' clause. @12+10"],
      [
        "interface A extends B implements C {}",
        "TS(1176) Interface declaration cannot have 'implements' clause. @22+10",
      ],
      ["interface A extends B extends C {}", "TS(1172) 'extends' clause already seen @22+7"],
      ["interface A extends {}", "TS(1097) 'extends' list cannot be empty. @12+7"],
      [
        "interface A extends f() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends a?.b {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends a[b] {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends (a) {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends this {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "(class implements B extends C {});",
        "TS(1173) 'extends' clause must precede 'implements' clause @7+10 \"'implements' clause found here\", 20+7 \"'extends' clause found here\" help: Move the 'extends' clause before the 'implements' clause",
      ],
      ["interface string {}", "TS(2427) Interface name cannot be 'string' @10+6"],
      ["type number = 1;", "TS(2457) Type alias name cannot be 'number' @5+6"],
      ["class any {}", "TS(2414) Class name cannot be 'any' @6+3"],
      ["class A<any> {}", "TS(2368) Type parameter name cannot be 'any' @8+3"],
      ["type undefined = 1;", "TS(2457) Type alias name cannot be 'undefined' @5+9"],
      ["interface object {}", "TS(2427) Interface name cannot be 'object' @10+6"],
      ["type T<string> = 1;", "TS(2368) Type parameter name cannot be 'string' @7+6"],
      ["type never = 1;", "TS(2457) Type alias name cannot be 'never' @5+5"],
      ["module 'a' {}", "TS(1035) Only ambient modules can use quoted names. @7+3"],
      ["module 'a';", "TS(1035) Only ambient modules can use quoted names. @7+3"],
      ["namespace N { module 'a' {} }", "TS(1035) Only ambient modules can use quoted names. @21+3"],
      [
        "namespace N { declare module 'a' {} }",
        "TS(2435) Ambient modules cannot be nested in other modules or namespaces. @14+21",
      ],
      [
        "declare namespace N { module 'a' {} }",
        "TS(2435) Ambient modules cannot be nested in other modules or namespaces. @22+13",
      ],
      [
        "declare global { module 'b' {} }",
        "TS(2435) Ambient modules cannot be nested in other modules or namespaces. @17+13",
      ],
      [
        "function f() { declare module 'a' {} }",
        "TS(1234) An ambient module declaration is only allowed at the top level in a file. @15+21",
      ],
      ["function f() { module 'a' {} }", "TS(1035) Only ambient modules can use quoted names. @22+3"],
      [
        "{ declare module 'a' {} }",
        "TS(1234) An ambient module declaration is only allowed at the top level in a file. @2+21",
      ],
      [
        "if (1) { declare module 'a' {} }",
        "TS(1234) An ambient module declaration is only allowed at the top level in a file. @9+21",
      ],
      [
        "global {}",
        "TS(2670) Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context. @0+6",
      ],
      [
        "namespace N { global {} }",
        "TS(2670) Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context. @14+6",
      ],
      [
        "function f() { declare global {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @15+17",
      ],
      [
        "function f() { global {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @15+9",
        "TS(2670) Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context. @15+6",
      ],
      [
        "{ global {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @2+9",
        "TS(2670) Augmentations for the global scope should have 'declare' modifier unless they appear in already ambient context. @2+6",
      ],
      [
        "function f() { namespace N {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @15+14",
      ],
      [
        "{ namespace N {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @2+14",
      ],
      [
        "if (1) { namespace N {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @9+14",
      ],
      [
        "if (1) namespace N {}",
        "Declaration cannot appear in a single-statement context @7+14 help: Wrap this declaration in a block statement",
      ],
      [
        "class A { static { namespace N {} } }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @19+14",
      ],
      [
        "class A { m() { namespace N {} } }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @16+14",
      ],
      [
        "namespace A { { namespace B {} } }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @16+14",
      ],
      [
        "label: namespace N {}",
        "Declaration cannot appear in a single-statement context @7+14 help: Wrap this declaration in a block statement",
      ],
      [
        "function f() { { namespace N {} } }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @17+14",
      ],
      [
        "let f = () => { namespace N {} };",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @16+14",
      ],
      [
        "namespace N { export default 1; }",
        "TS(1319) A default export can only be used in an ECMAScript-style module. @14+17",
      ],
      [
        "namespace N { export default class {} }",
        "TS(1319) A default export can only be used in an ECMAScript-style module. @14+23",
      ],
      [
        "namespace N { export default function f() {} }",
        "TS(1319) A default export can only be used in an ECMAScript-style module. @14+30",
      ],
      ["namespace N { export = a; }", "TS(1063) An export assignment cannot be used in a namespace. @14+11"],
      [
        'namespace N { export { a } from "b"; }',
        "TS(1194) Export declarations are not permitted in a namespace. @14+22",
      ],
      ['namespace N { export * from "b"; }', "TS(1194) Export declarations are not permitted in a namespace. @14+18"],
      [
        'namespace N { export * as c from "b"; }',
        "TS(1194) Export declarations are not permitted in a namespace. @14+23",
      ],
      ["namespace N { export as namespace X; }", "TS(1316) Global module exports may only appear at top level. @14+22"],
      ['namespace N { import "a"; }', "TS(1147) Import declarations in a namespace cannot reference a module. @14+11"],
      [
        'namespace N { import a from "a"; }',
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+18",
      ],
      [
        'namespace N { import * as a from "a"; }',
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+23",
      ],
      [
        'namespace N { import type a from "a"; }',
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+23",
      ],
      [
        'namespace N { import a = require("a"); }',
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+24",
      ],
      [
        'namespace N { export import a = require("a"); }',
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+31",
      ],
      [
        'namespace N { export type { a } from "b"; }',
        "TS(1194) Export declarations are not permitted in a namespace. @14+27",
      ],
      [
        'namespace N { namespace M { export default 1; import a from "a" } }',
        "TS(1319) A default export can only be used in an ECMAScript-style module. @28+17",
        "TS(1147) Import declarations in a namespace cannot reference a module. @46+17",
      ],
      [
        "declare module 'a' { namespace M { export default 1; import a from \"a\" } }",
        "TS(1319) A default export can only be used in an ECMAScript-style module. @35+17",
        "TS(1147) Import declarations in a namespace cannot reference a module. @53+17",
      ],
      ["import type a = b.c;", "TS(1392) An import alias cannot use 'import type' @0+20"],
      [
        'import type a, { b } from "a";',
        "TS(1363) A type-only import can specify a default import or named bindings, but not both. @12+1",
      ],
      [
        'import type a, * as b from "a";',
        "TS(1363) A type-only import can specify a default import or named bindings, but not both. @12+1",
      ],
      [
        'import type { type a } from "a";',
        "TS(2206) The 'type' modifier cannot be used on a named import when 'import type' is used on its import statement. @14+4 help: Remove this 'type' modifier",
      ],
      [
        'export type { type a } from "a";',
        "TS(2207) The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement. @14+4 help: Remove this 'type' modifier",
      ],
      [
        "export type { type a };",
        "TS(2207) The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement. @14+4 help: Remove this 'type' modifier",
      ],
      [
        "let x: [a?: 1, b?: 2, c: 3];",
        'TS(1257) A required element cannot follow an optional element. @22+4 "Required element here", 15+5 "Optional element seen here"',
      ],
      [
        "let x: [a?: 1, b: 2, c: 3];",
        'TS(1257) A required element cannot follow an optional element. @15+4 "Required element here", 8+5 "Optional element seen here"',
        'TS(1257) A required element cannot follow an optional element. @21+4 "Required element here", 8+5 "Optional element seen here"',
      ],
      [
        "let x: [a?: 1, b: 2, c?: 3, d: 4];",
        'TS(1257) A required element cannot follow an optional element. @15+4 "Required element here", 8+5 "Optional element seen here"',
        'TS(1257) A required element cannot follow an optional element. @28+4 "Required element here", 21+5 "Optional element seen here"',
      ],
      [
        "let x: [1?, ...2[], 3?, 4];",
        'TS(1257) A required element cannot follow an optional element. @24+1 "Required element here", 20+2 "Optional element seen here"',
      ],
      [
        "interface I { readonly m(): void }",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @14+8",
      ],
      [
        "interface I { readonly m?(): void }",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @14+8",
      ],
      [
        "interface I { readonly new (): void }",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @14+8",
      ],
      [
        "type T = { readonly m(): void };",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @11+8",
      ],
      ["interface I { get a<T>(): number }", 'Expected `(` but found `<` @19+1 "`(` expected"'],
      ["interface I { set a<T>(v) }", 'Expected `(` but found `<` @19+1 "`(` expected"'],
      ["type T = { get a<T>(): number };", 'Expected `(` but found `<` @16+1 "`(` expected"'],
      [
        "class A { constructor(private a?, b); constructor(a) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @34+1",
      ],
      [
        "class A { constructor(readonly a); constructor(a) {} }",
        "TS(2369) A parameter property is only allowed in a constructor implementation. @22+10",
      ],
      [
        "class A { constructor(override a); constructor(a) {} }",
        "TS(2369) A parameter property is only allowed in a constructor implementation. @22+10",
      ],
      [
        "class A { constructor(private a, public b); constructor(a) {} }",
        "TS(2369) A parameter property is only allowed in a constructor implementation. @22+9",
        "TS(2369) A parameter property is only allowed in a constructor implementation. @33+8",
      ],
      [
        "interface A<in T, out U, const W> {}",
        "TS(1277) 'const' modifier can only appear on a type parameter of a function, method or class @25+7",
      ],
      [
        "type A<in T, const W> = 1;",
        "TS(1277) 'const' modifier can only appear on a type parameter of a function, method or class @13+7",
      ],
      [
        "function f<const T, in U>() {}",
        "TS(1274) 'in' modifier can only appear on a type parameter of a class, interface or type alias. @20+2",
      ],
      [
        "class A { m<const T, out U>() {} }",
        "TS(1274) 'out' modifier can only appear on a type parameter of a class, interface or type alias. @21+3",
      ],
      [
        "type T<A> = A extends infer const U ? 1 : 2;",
        "Identifier expected. 'const' is a reserved word that cannot be used here. @28+5",
      ],
      ["function f<T, const>() {}", "Identifier expected. 'const' is a reserved word that cannot be used here. @14+5"],
      ["function f<public const T>() {}", "TS(1273) 'public' modifier cannot be used on a type parameter. @11+6"],
      ["function f<const public T>() {}", "TS(1273) 'public' modifier cannot be used on a type parameter. @17+6"],
      [
        "function f<const const T>() {}",
        "TS(1030) 'const' modifier already seen. @17+5 help: Remove the duplicate modifier.",
      ],
      [
        "interface A<const in T> {}",
        "TS(1277) 'const' modifier can only appear on a type parameter of a function, method or class @12+10",
      ],
      [
        "let x: number ?;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @7+8 help: Did you mean to write 'number  | null | undefined'?",
      ],
      [
        "let x: ? number;",
        "TS(17020) '?' at the start of a type is not valid TypeScript syntax. @7+8 help: Did you mean to write ' number | null | undefined'?",
      ],
      [
        "let x: /*a*/ number /*b*/ ? /*c*/;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @13+14 help: Did you mean to write 'number /*b*/  | null | undefined'?",
      ],
      [
        "let f = (): number! => 1;",
        "TS(17019) '!' at the end of a type is not valid TypeScript syntax. @12+7 help: Did you mean to write 'number'?",
      ],
      [
        "function f(a: number!) {}",
        "TS(17019) '!' at the end of a type is not valid TypeScript syntax. @14+7 help: Did you mean to write 'number'?",
      ],
      [
        "class A { a: number!; m(): string! {} }",
        "TS(17019) '!' at the end of a type is not valid TypeScript syntax. @13+7 help: Did you mean to write 'number'?",
        "TS(17019) '!' at the end of a type is not valid TypeScript syntax. @27+7 help: Did you mean to write 'string'?",
      ],
      [
        "let x: { [k: string]: number? };",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @22+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "try {} catch (e: any?) {}",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @17+4 help: Did you mean to write 'any | null | undefined'?",
      ],
      [
        "function f(this: number?) {}",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @17+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "let x: (number)?;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @7+9 help: Did you mean to write '(number) | null | undefined'?",
      ],
      [
        "abstract class A { abstract a: number?; }",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @31+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "declare let x: number?;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @15+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "type F = (a: number?) => void;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @13+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      [
        "type F = () => number?;",
        "TS(17019) '?' at the end of a type is not valid TypeScript syntax. @15+7 help: Did you mean to write 'number | null | undefined'?",
      ],
      ["function f<>() {}", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["export function f<>() {}", "TS(1098) Type parameter list cannot be empty. @17+2"],
      ["declare function f<>(): void;", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["(function <>() {});", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["(function f<>() {});", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { m<>() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { static m<>() {} }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["class A { m<>(): void; m() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["abstract class A { abstract m<>(): void }", "TS(1098) Type parameter list cannot be empty. @29+2"],
      ["const o = { m<>() {} };", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class <> {});", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class A<> {});", "TS(1098) Type parameter list cannot be empty. @8+2"],
      ["interface I<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type T<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["interface I { <>(): void }", "TS(1098) Type parameter list cannot be empty. @14+2"],
      ["interface I { new <>(): void }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["interface I { m<>(): void }", "TS(1098) Type parameter list cannot be empty. @15+2"],
      ["type F = <>() => void;", "TS(1098) Type parameter list cannot be empty. @9+2"],
      ["type F = new <>() => void;", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["f<>();", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["new A<>();", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["new A<>;", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["f<>``;", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["let x = f<>;", "TS(1099) Type argument list cannot be empty. @9+2"],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["let x: typeof f<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a").B<>;', "TS(1099) Type argument list cannot be empty. @20+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface I extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      ["function f< >() {}", "TS(1098) Type parameter list cannot be empty. @10+3"],
      ["function f</**/>() {}", "TS(1098) Type parameter list cannot be empty. @10+6"],
      ["let x: A< >;", "TS(1099) Type argument list cannot be empty. @8+3"],
      [
        "if (1) enum E {}",
        "Declaration cannot appear in a single-statement context @7+9 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) interface I {}",
        "Declaration cannot appear in a single-statement context @7+14 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) type T = 1;",
        "Declaration cannot appear in a single-statement context @7+11 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) module N {}",
        "Declaration cannot appear in a single-statement context @7+11 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) declare var a: number;",
        "Declaration cannot appear in a single-statement context @7+22 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) declare function f(): void;",
        "Declaration cannot appear in a single-statement context @7+27 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) declare enum E {}",
        "Declaration cannot appear in a single-statement context @7+17 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) declare namespace N {}",
        "Declaration cannot appear in a single-statement context @7+22 help: Wrap this declaration in a block statement",
      ],
      [
        'if (1) declare module "m" {}',
        "Declaration cannot appear in a single-statement context @7+21 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) declare global {}",
        "Declaration cannot appear in a single-statement context @7+17 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) global {}",
        "Declaration cannot appear in a single-statement context @7+9 help: Wrap this declaration in a block statement",
      ],
      [
        "if (1) {} else enum E {}",
        "Declaration cannot appear in a single-statement context @15+9 help: Wrap this declaration in a block statement",
      ],
      [
        "while (1) enum E {}",
        "Declaration cannot appear in a single-statement context @10+9 help: Wrap this declaration in a block statement",
      ],
      [
        "do enum E {} while (1)",
        "Declaration cannot appear in a single-statement context @3+9 help: Wrap this declaration in a block statement",
      ],
      [
        "for (;;) type T = 1;",
        "Declaration cannot appear in a single-statement context @9+11 help: Wrap this declaration in a block statement",
      ],
      [
        "for (a in b) interface I {}",
        "Declaration cannot appear in a single-statement context @13+14 help: Wrap this declaration in a block statement",
      ],
      [
        "for (a of b) enum E {}",
        "Declaration cannot appear in a single-statement context @13+9 help: Wrap this declaration in a block statement",
      ],
      [
        "with (a) enum E {}",
        "Declaration cannot appear in a single-statement context @9+9 help: Wrap this declaration in a block statement",
      ],
      [
        "label: enum E {}",
        "Declaration cannot appear in a single-statement context @7+9 help: Wrap this declaration in a block statement",
      ],
      [
        "label: type T = 1;",
        "Declaration cannot appear in a single-statement context @7+11 help: Wrap this declaration in a block statement",
      ],
      [
        "label: interface I {}",
        "Declaration cannot appear in a single-statement context @7+14 help: Wrap this declaration in a block statement",
      ],
      ["if (1) async function f() {}", "Async functions can only be declared at the top level or inside a block @7+18"],
      ["function f(@d a) {}", "Decorators are not valid here. @11+2"],
      ["function f(@d() a, @e.f b) {}", "Decorators are not valid here. @11+4", "Decorators are not valid here. @19+4"],
      ["const f = function (@d a) {};", "Decorators are not valid here. @20+2"],
      ["const o = { m(@d a) {} };", "Decorators are not valid here. @14+2"],
      ["interface I { m(@d a): void }", "Decorators are not valid here. @16+2"],
      [
        "class A { @d m(): void; m() {} }",
        "TS(1249) A decorator can only decorate a method implementation, not an overload. @10+2 help: Move this after all the overloads",
      ],
      [
        "class A { @d m(): void; @d m() {} }",
        "TS(1249) A decorator can only decorate a method implementation, not an overload. @10+2 help: Move this after all the overloads",
      ],
      ["class A { @d static {} }", "Decorators are not valid here. @10+2"],
      ["class A { @d [k: string]: any }", "Decorators are not valid here. @10+2"],
      [
        "abstract class A { @d abstract m(): void; @d abstract a: number }",
        "TS(1249) A decorator can only decorate a method implementation, not an overload. @19+2 help: Move this after all the overloads",
      ],
      [
        "declare class A { @d m(): void; @d a: number }",
        "TS(1249) A decorator can only decorate a method implementation, not an overload. @18+2 help: Move this after all the overloads",
      ],
      ["@d function f() {}", "Unexpected token @3+8"],
      ["@d const a = 1;", "Unexpected token @3+5"],
      ["@d enum E {}", "Unexpected token @3+4"],
      ["@d interface I {}", "Unexpected token @3+9"],
      ["@d type T = 1;", "Unexpected token @3+4"],
      ["@d namespace N {}", "Unexpected token @3+9"],
      [
        "@d export @e class A {}",
        "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'. @10+2",
      ],
      [
        "let x: { [k: object]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+9",
      ],
      [
        "let x: { [k: null]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+7",
      ],
      [
        "let x: { [k: undefined]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+12",
      ],
      [
        "let x: { [k: void]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+7",
      ],
      [
        "let x: { [k: never]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+8",
      ],
      [
        "let x: { [k: unknown]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+10",
      ],
      [
        "let x: { [k: bigint]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+9",
      ],
      [
        "let x: { [k: true]: 1 };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+4",
      ],
      [
        "let x: { [k: false]: 1 };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+5",
      ],
      [
        "let x: { [k: -1]: 1 };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+2",
      ],
      [
        "let x: { [k: 1n]: 1 };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+2",
      ],
      [
        "let x: { [k: this]: 1 };",
        "TS(1268) An index signature parameter type must be 'string', 'number', 'symbol', or a template literal type. @10+7",
      ],
      [
        "let x: { [k: `a`]: 1 };",
        "TS(1337) An index signature parameter type cannot be a literal type or generic type. Consider using a mapped object type instead. @13+3",
      ],
      [
        "let [...a,] = b;",
        "A rest parameter or binding pattern may not have a trailing comma. @9+1 help: Remove the trailing comma here",
      ],
      [
        "let {...a,} = b;",
        "A rest parameter or binding pattern may not have a trailing comma. @9+1 help: Remove the trailing comma here",
      ],
      [
        "function f([...a,]) {}",
        "A rest parameter or binding pattern may not have a trailing comma. @16+1 help: Remove the trailing comma here",
      ],
      [
        "[...a,] = b;",
        "A rest parameter or binding pattern may not have a trailing comma. @5+1 help: Remove the trailing comma here",
      ],
      [
        "({...a,} = b);",
        "A rest parameter or binding pattern may not have a trailing comma. @6+1 help: Remove the trailing comma here",
      ],
      [
        "switch (a) { default: default: }",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+8 \"First 'default' clause is here.\", 22+8 \"Another 'default' clause cannot appear here.\"",
      ],
      [
        "switch (a) { default: case 1: default: break; default: }",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+8 \"First 'default' clause is here.\", 30+15 \"Another 'default' clause cannot appear here.\"",
      ],
      [
        "import.foo;",
        "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()` @0+10",
      ],
      ["new.foo;", "The only valid meta property for new is new.target @0+7"],
      ["function f() { new.foo; }", "The only valid meta property for new is new.target @15+7"],
      [
        "let x: { get a() { return 1 } };",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      [
        "interface I { get a() { return 1 } set a(v) {} }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      ["let x: *;", "Unexpected token @7+1"],
      ["let x: A.<B>;", "Unexpected token @9+1"],
      [
        "class A extends B, C, D {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
        "TS(1174) Classes can only extend a single class. @22+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B extends C extends D {}",
        "TS(1172) 'extends' clause already seen @18+7",
        "TS(1172) 'extends' clause already seen @28+7",
      ],
      [
        "interface I extends A extends B extends C {}",
        "TS(1172) 'extends' clause already seen @22+7",
        "TS(1172) 'extends' clause already seen @32+7",
      ],
      ["class A extends B implements {}", "Unexpected token @29+1"],
      [
        "class A<> extends B<> {}",
        "TS(1098) Type parameter list cannot be empty. @7+2",
        "TS(1099) Type argument list cannot be empty. @19+2",
      ],
      ["let x: { [a: string, b: string]: 1 };", "TS(1096) An index signature must have exactly one parameter. @9+22"],
      ["let x: { []: 1 };", "Unexpected token @10+1"],
      ["class A { [a: string, b: string]: 1 }", "TS(1096) An index signature must have exactly one parameter. @10+22"],
      [
        "switch (a) { default: default: } let x: readonly number;",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+8 \"First 'default' clause is here.\", 22+8 \"Another 'default' clause cannot appear here.\"",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @40+8",
      ],
      [
        "switch (a) { default: default: default: }",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+8 \"First 'default' clause is here.\", 22+8 \"Another 'default' clause cannot appear here.\"",
      ],
      [
        "switch (a) { default: a; default: b; case 1: c; default: d; }",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+11 \"First 'default' clause is here.\", 25+11 \"Another 'default' clause cannot appear here.\"",
      ],
      [
        "let [...a,] = b; let x: readonly number;",
        "A rest parameter or binding pattern may not have a trailing comma. @9+1 help: Remove the trailing comma here",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @24+8",
      ],
      ["let x: *; let y: readonly number;", "Unexpected token @7+1"],
      ["let x: A.<B>; let y: readonly number;", "Unexpected token @9+1"],
      [
        "let x: { get a() { return 1 } }; let y: readonly number;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      [
        "import.foo; let y: readonly number;",
        "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()` @0+10",
      ],
      ["class A implements {} let y: readonly number;", "Unexpected token @19+1"],
      ["let x: { []: 1 }; let y: readonly number;", "Unexpected token @10+1"],
      [
        "interface A extends {} let y: readonly number;",
        "TS(1097) 'extends' list cannot be empty. @12+7",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @30+8",
      ],
      ["let x: Array<*>;", "Unexpected token @13+1"],
      [
        "a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a || b ?? c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a && b ?? c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? b && c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? b || c ?? d;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a || b ?? c || d;",
        "Logical expressions and coalesce expressions cannot be mixed @0+16 help: Wrap either expression by parentheses",
      ],
      [
        "x = a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @4+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? (b) || c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+13 help: Wrap either expression by parentheses",
      ],
      ["a?.`x`;", "Tagged template expressions are not permitted in an optional chain @3+3"],
      ["a?.b`x`;", "Tagged template expressions are not permitted in an optional chain @4+3"],
      ["a?.b.c`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["a?.()`x`;", "Tagged template expressions are not permitted in an optional chain @5+3"],
      ["a?.[b]`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["a?.b<T>`x`;", "Tagged template expressions are not permitted in an optional chain @7+3"],
      ["a?.b!`x`;", "Tagged template expressions are not permitted in an optional chain @5+3"],
      ["for (let a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+9"],
      ["for (var a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+9"],
      ["for (const a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+11"],
      ["for (let a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+9"],
      ["for (const a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["for (var [a] = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["for (var {a} = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["'use strict'; for (var a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @19+9"],
      ["export {}; for (var a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @16+9"],
      ["for (let a, b of []) {}", "Only a single declaration is allowed in a `for...of` statement @5+8"],
      [
        "for (let a: number = 1 of []) {}",
        "for-of loop variable declaration may not have an initializer @5+17",
        "TS(2483) The left-hand side of a 'for...of' statement cannot use a type annotation. @9+1 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      ["for (using a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+11"],
      ["a\n=> 1;", "Line terminator not permitted before arrow @2+2 help: Remove the line break before here"],
      ["(a, b)\n=> 1;", "Line terminator not permitted before arrow @7+2 help: Remove the line break before here"],
      ["()\n=> 1;", "Line terminator not permitted before arrow @3+2 help: Remove the line break before here"],
      ["async a\n=> 1;", "Line terminator not permitted before arrow @8+2 help: Remove the line break before here"],
      ["async (a)\n=> 1;", "Line terminator not permitted before arrow @10+2 help: Remove the line break before here"],
      [
        "(a): number\n=> 1;",
        "Line terminator not permitted before arrow @12+2 help: Remove the line break before here",
      ],
      ["<T>(a)\n=> 1;", "Line terminator not permitted before arrow @7+2 help: Remove the line break before here"],
      ["(a) /*\n*/ => 1;", "Line terminator not permitted before arrow @10+2 help: Remove the line break before here"],
      ["throw\n1;", 'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"'],
      [
        "throw /*\n*/ 1;",
        'Illegal newline after throw @0+5 "throw starts here", 12+1 "A newline is not expected here"',
      ],
      ["throw // c\n1;", 'Illegal newline after throw @0+5 "throw starts here", 11+1 "A newline is not expected here"'],
      ["import();", "import() requires a specifier. @0+8"],
      ["import(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @7+3"],
      ['import("a", ...b);', "TS(1325) Argument of dynamic import cannot be a spread element. @12+3"],
      [
        'import("a", "b", "c");',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+16",
      ],
      ['new import("a");', "Cannot use new with dynamic import @4+11 help: Wrap this with parenthesis"],
      ['new import("a")();', "Cannot use new with dynamic import @4+13 help: Wrap this with parenthesis"],
      ["import.defer();", "import() requires a specifier. @0+14"],
      [
        'import.defer("a", "b", "c");',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+22",
      ],
      [
        "class A { static { return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
      ],
      [
        "class A { static { return 1; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
      ],
      [
        "class A { static { if (a) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @26+6",
      ],
      [
        "let [a];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let {a};",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "const [a];",
        "Missing initializer in destructuring declaration @6+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "var [a];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let [a], b;",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let a, [b];",
        "Missing initializer in destructuring declaration @7+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let [a]: number[];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "for (let [a];;) {}",
        "Missing initializer in destructuring declaration @9+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "export let [a];",
        "Missing initializer in destructuring declaration @11+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      ["`\\01`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\1`;", "Bad escape sequence in untagged template literal @1+2"],
      ["`\\08`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\u`;", "Bad escape sequence in untagged template literal @1+2"],
      ["`\\u{110000}`;", "Bad escape sequence in untagged template literal @1+10"],
      ["`\\xg`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\u{}`;", "Bad escape sequence in untagged template literal @1+4"],
      ["`${a}\\01`;", "Bad escape sequence in untagged template literal @5+3"],
      ["`\\01${a}`;", "Bad escape sequence in untagged template literal @1+3"],
      ["type T = `\\01`;", "Bad escape sequence in untagged template literal @10+3"],
      ["type T = `\\u`;", "Bad escape sequence in untagged template literal @10+2"],
      [
        "for (async of []) {}",
        "The left-hand side of a `for...of` statement may not be `async` @5+5 help: Did you mean to use a for await...of statement?",
      ],
      [
        "for await (async of []) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["for (let of []) {}", 'Expected `;` but found `[` @12+1 "`;` expected"'],
      ["for (let.a of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+5"],
      [
        "let zz; let zz; a ?? b || c; let y: readonly number;",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @36+8",
      ],
      [
        "let zz; let zz; a?.b`x`; let y: readonly number;",
        "Tagged template expressions are not permitted in an optional chain @20+3",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @32+8",
      ],
      [
        "let zz; let zz; for (let a = 1 of []) {} let y: readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @48+8",
      ],
      [
        "let zz; let zz; for (let a = 1 of []) {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "for-of loop variable declaration may not have an initializer @21+9",
      ],
      [
        "let zz; let zz; for (let a = 1 in {}) {}",
        "for-in loop variable declaration may not have an initializer @21+9",
      ],
      [
        "let zz; let zz; (a)\n=> 1; let y: readonly number;",
        "Line terminator not permitted before arrow @20+2 help: Remove the line break before here",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @33+8",
      ],
      [
        "let zz; let zz; throw\n1; let y: readonly number;",
        'Illegal newline after throw @16+5 "throw starts here", 22+1 "A newline is not expected here"',
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @32+8",
      ],
      ["let zz; let zz; import(); let y: readonly number;", "import() requires a specifier. @16+8"],
      [
        "let zz; let zz; import(...a); let y: readonly number;",
        "TS(1325) Argument of dynamic import cannot be a spread element. @23+3",
      ],
      [
        'let zz; let zz; import("a", "b", "c"); let y: readonly number;',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @16+16",
      ],
      [
        'let zz; let zz; new import("a"); let y: readonly number;',
        "Cannot use new with dynamic import @20+11 help: Wrap this with parenthesis",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @40+8",
      ],
      [
        "let zz; let zz; class A { static { return; } } let y: readonly number;",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @35+6",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @54+8",
      ],
      [
        "let zz; let zz; let [a]; let y: readonly number;",
        "Missing initializer in destructuring declaration @20+3 help: Add an initializer (e.g. ` = undefined`) here",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @32+8",
      ],
      [
        "let zz; let zz; `\\01`; let y: readonly number;",
        "Bad escape sequence in untagged template literal @17+3",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @30+8",
      ],
      [
        "let zz; let zz; for (async of []) {} let y: readonly number;",
        "The left-hand side of a `for...of` statement may not be `async` @21+5 help: Did you mean to use a for await...of statement?",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @44+8",
      ],
      [
        "let zz; let zz; for (let a: number of []) {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "TS(2483) The left-hand side of a 'for...of' statement cannot use a type annotation. @25+1 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      [
        "let zz; let zz; for (let a, b of []) {} let y: readonly number;",
        "Only a single declaration is allowed in a `for...of` statement @21+8",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @47+8",
      ],
      [
        "let zz; let zz; for (let a = 1 in {}) {} let y: readonly number;",
        "for-in loop variable declaration may not have an initializer @21+9",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @48+8",
      ],
      [
        "let zz; let zz; for (const a = 1 in {}) {} let y: readonly number;",
        "for-in loop variable declaration may not have an initializer @21+11",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @50+8",
      ],
      [
        "let zz; let zz; for (var [a] = 1 in {}) {} let y: readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @50+8",
      ],
      [
        "let zz; let zz; for (var [a] = 1 in {}) {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "for-in loop variable declaration may not have an initializer @21+11",
      ],
      [
        "let zz; let zz; 'use strict'; for (var a = 1 in {}) {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
      ],
      [
        "let zz; let zz; export {}; for (var a = 1 in {}) {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "for-in loop variable declaration may not have an initializer @32+9",
      ],
      [
        "let zz; let zz; function f() { 'use strict'; for (var a = 1 in {}) {} }",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "for-in loop variable declaration may not have an initializer @50+9",
      ],
      [
        "let zz; let zz; class A { m() { for (var a = 1 in {}) {} } }",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "for-in loop variable declaration may not have an initializer @37+9",
      ],
      [
        "for (let a: number of []) {}",
        "TS(2483) The left-hand side of a 'for...of' statement cannot use a type annotation. @9+1 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      [
        "for (let a: number in {}) {}",
        "TS(2404) The left-hand side of a 'for...in' statement cannot use a type annotation. @9+1 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      [
        "for (const [a]: number[] of []) {}",
        "TS(2483) The left-hand side of a 'for...of' statement cannot use a type annotation. @11+3 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      ["for (var a: number of [], b) {}", 'Expected `)` but found `,` @24+1 "`)` expected", 4+1 "Opened here"'],
      ["for (let a: number = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+17"],
      [
        "for (using a: number of []) {}",
        "TS(2483) The left-hand side of a 'for...of' statement cannot use a type annotation. @11+1 help: This iterator's type will be inferred from the iterable. You can safely remove the type annotation.",
      ],
      ["for (var a = 1, b in {}) {}", "Only a single declaration is allowed in a `for...in` statement @5+12"],
      ["for (let a = 1, b of []) {}", "Only a single declaration is allowed in a `for...of` statement @5+12"],
      ["`ab\\01cd`;", "Bad escape sequence in untagged template literal @1+7"],
      [
        "`ab\\01cd${a}ef\\u`;",
        "Bad escape sequence in untagged template literal @1+7",
        "Bad escape sequence in untagged template literal @12+4",
      ],
      [
        "`${a}\\u${b}\\x`;",
        "Bad escape sequence in untagged template literal @5+2",
        "Bad escape sequence in untagged template literal @11+2",
      ],
      [
        "`\\01` + `\\u`;",
        "Bad escape sequence in untagged template literal @1+3",
        "Bad escape sequence in untagged template literal @9+2",
      ],
      [
        "let zz; let zz; `\\u`; `\\x`; let y: readonly number;",
        "Bad escape sequence in untagged template literal @17+2",
        "Bad escape sequence in untagged template literal @23+2",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @35+8",
      ],
      ["type T = `a${B}\\u`;", "Bad escape sequence in untagged template literal @15+2"],
      ["type T = `a\\u${B}`;", "Bad escape sequence in untagged template literal @10+3"],
      ["let x: `\\x`;", "Bad escape sequence in untagged template literal @8+2"],
      ["let o = { [`\\u`]: 1 };", "Bad escape sequence in untagged template literal @12+2"],
      ["class A { [`\\u`]() {} }", "Bad escape sequence in untagged template literal @12+2"],
      ["import(`\\u`);", "Bad escape sequence in untagged template literal @8+2"],
      ["f(`\\8`);", "Bad escape sequence in untagged template literal @3+2"],
      ["f(`\\9`);", "Bad escape sequence in untagged template literal @3+2"],
      ["f(`\\00`);", "Bad escape sequence in untagged template literal @3+3"],
      ["`\\u{`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\u{1`;", "Bad escape sequence in untagged template literal @1+4"],
      ["`\\u12`;", "Bad escape sequence in untagged template literal @1+4"],
      ["`\\x1`;", "Bad escape sequence in untagged template literal @1+3"],
      ["throw;", "Unexpected token @5+1"],
      ["function f() { throw }", "Unexpected token @21+1"],
      ["throw\n/a/;", 'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"'],
      ["throw\n+1;", 'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"'],
      [
        "throw\nclass A {};",
        'Illegal newline after throw @0+5 "throw starts here", 6+5 "A newline is not expected here"',
      ],
      ["for (let().a of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+7"],
      ["for (let.a.b of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+7"],
      [
        "let zz; let zz; for (let.a of []) {} let y: readonly number;",
        "The left-hand side of a `for...of` statement may not start with `let` @21+5",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @44+8",
      ],
      [
        "let zz; let zz; for (let.a of []) {}",
        "The left-hand side of a `for...of` statement may not start with `let` @21+5",
      ],
      [
        "x = async a\n=> 1;",
        "Line terminator not permitted before arrow @12+2 help: Remove the line break before here",
      ],
      ["f(async a\n=> 1);", "Line terminator not permitted before arrow @10+2 help: Remove the line break before here"],
      [
        "let zz; let zz; async a\n=> 1; let y: readonly number;",
        "Line terminator not permitted before arrow @24+2 help: Remove the line break before here",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @37+8",
      ],
      ["a?.b!.c`x`;", "Tagged template expressions are not permitted in an optional chain @7+3"],
      ["a?.b!!`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["a?.b![0]`x`;", "Tagged template expressions are not permitted in an optional chain @8+3"],
      ["a?.b!<T>`x`;", "Tagged template expressions are not permitted in an optional chain @8+3"],
      ["a!?.b`x`;", "Tagged template expressions are not permitted in an optional chain @5+3"],
      ["a?.()!`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["a?.[0]!`x`;", "Tagged template expressions are not permitted in an optional chain @7+3"],
      [
        "class A { static { if (a) return; else return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @26+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @39+6",
      ],
      [
        "class A { static { for (;;) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @28+6",
      ],
      [
        "class A { static { try { return; } catch { return; } finally { return; } } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @25+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @43+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @63+6",
      ],
      [
        "class A { static { switch (a) { case 1: return; } } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @40+6",
      ],
      [
        "class A { static { a: return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @22+6",
      ],
      [
        "class A { static { { return; } } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @21+6",
      ],
      [
        "class A { static { while (a) return; do return; while (a) } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @29+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @40+6",
      ],
      [
        "class A { static { with (a) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @28+6",
      ],
      [
        "class A { static { for (a in b) return; for (a of b) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @32+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @53+6",
      ],
      [
        "class A { static { return; return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @27+6",
      ],
      [
        "class A { static { class B { static { return; } } } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @38+6",
      ],
      [
        "static class A {}",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "static function f() {}",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
      ],
      ["static let a;", "'static' modifier cannot be used here. @0+6 help: Only 'declare' modifier is allowed here."],
      ["type as any = 1;", 'Expected `=` but found `any` @8+3 "`=` expected"'],
      ["namespace as any = 1;", 'Expected `{` but found `any` @13+3 "`{` expected"'],
      ["module as any = 1;", 'Expected `{` but found `any` @10+3 "`{` expected"'],
      ["interface as any = 1;", 'Expected `{` but found `any` @13+3 "`{` expected"'],
      ["export = await;", "Unexpected token @14+1"],
      ["export {}; export = await;", "Unexpected token @25+1"],
      ["export {}; let x: await;", "The keyword 'await' is reserved @18+5"],
      [
        "async function w() { x as T ? await y : z; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
      ],
      [
        "function f() { throw\n}",
        'Illegal newline after throw @15+5 "throw starts here", 21+1 "A newline is not expected here"',
        "Unexpected token @21+1",
      ],
      ['import("a",,);', "Unexpected token @11+1"],
      ['import<T>("a");', 'Expected `from` but found `<` @6+1 "`from` expected"'],
      [
        'let zz; let zz; import<T>("a"); let y: readonly number;',
        'Expected `from` but found `<` @22+1 "`from` expected"',
      ],
      [
        'declare module "m" { export default 1; a; export = a; }',
        "TS(2309) An export assignment cannot be used in a module with other exported elements @42+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export default 1; export = a; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @39+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export default 1; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export const b: number; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export { b }; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export * from \"b\"; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export type T = 1; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export interface I {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export import b = c; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export function f(): void; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export class C {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export namespace N {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export enum E {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export type { T }; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export type * from \"b\"; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export declare const b: number; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export const b: number; } declare module 'b' { export = a; export const b: number; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @80+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export const b: number; } export = c; export const d = 1;",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @59+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare namespace N { export = a; export const b: number; }",
        "TS(1063) An export assignment cannot be used in a namespace. @22+11",
      ],
      [
        "namespace N { export = a; export const b = 1; }",
        "TS(1063) An export assignment cannot be used in a namespace. @14+11",
      ],
      [
        "let zz; let zz; declare module 'a' { export = a; export const b: number; }",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "TS(2309) An export assignment cannot be used in a module with other exported elements @37+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "let zz; let zz; declare module 'a' { export = a; export const b: number; } let y: readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @82+8",
      ],
      [
        "class A { 'constructor'<T>() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      [
        'class A { "constructor"<T>() {} }',
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'(): void {} }",
        "TS(1093) Type annotation cannot appear on a constructor declaration. @27+4",
      ],
      [
        "class A { 'constructor'() {} constructor() {} }",
        'Multiple constructor implementations are not allowed. @10+13 "constructor has already been declared here", 29+11 "it cannot be redeclared here"',
      ],
      [
        "class A { 'constructor'<T>(); }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      ["class A { get 'constructor'() { return 1 } }", "Constructor can't have get/set modifier @14+13"],
      ["class A { async 'constructor'() {} }", "Constructor can't be an async method @16+13"],
      ["class A { *'constructor'() {} }", "Constructor can't be a generator @11+13"],
      ["class A { 'constructor': number; }", "Classes can't have a field named 'constructor' @10+13"],
      [
        "declare class A { 'constructor'<T>(); }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @31+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'(a?, b) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @28+1",
      ],
      [
        "class A { abstract 'constructor'() {} }",
        "TS(1242) 'abstract' modifier can only appear on a class, method, or property declaration. @19+13",
      ],
      ["class A { 'constructor'(); }", "TS(2390) Constructor implementation is missing. @10+13"],
      [
        "class A { m(private a) {} }",
        "TS(1090) 'private' modifier cannot appear on a parameter. @12+7 help: No modifiers are allowed here.",
      ],
      ["class A implements f() {}", 'Expected `{` but found `(` @20+1 "`{` expected"'],
      ["class A implements a?.b {}", 'Expected `{` but found `?.` @20+2 "`{` expected"'],
      ["class A implements B, {} {}", "Unexpected token @22+1"],
      ["class A implements B, {}", "Unexpected token @22+1"],
      ["class A implements B, { }", "Unexpected token @22+1"],
      ["class A implements {} {}", "Unexpected token @19+1"],
      ["class A implements a.b() {}", 'Expected `{` but found `(` @22+1 "`{` expected"'],
      ["class A implements a[b] {}", 'Expected `{` but found `[` @20+1 "`{` expected"'],
      ["class A implements a! {}", 'Expected `{` but found `!` @20+1 "`{` expected"'],
      ["class A implements (a) {}", "Unexpected token @19+1"],
      ["class A implements 1 {}", "Unexpected token @19+1"],
      ['class A implements "a" {}', "Unexpected token @19+3"],
      ["class A implements function() {} {}", 'Expected `{` but found `(` @27+1 "`{` expected"'],
      ["class A implements new B {}", 'Expected `{` but found `Identifier` @23+1 "`{` expected"'],
      ["class A implements B, {} { m() {} }", "Unexpected token @22+1"],
      ["class A implements B C {}", 'Expected `{` but found `Identifier` @21+1 "`{` expected"'],
      ["class A implements B, , C {}", "Unexpected token @22+1"],
      ["class A implements B, {", "Unexpected token @22+1"],
      ["class A implements a.#b {}", "Unexpected token @21+2"],
      ['class A implements import("a") {}', 'Expected `{` but found `(` @25+1 "`{` expected"'],
      ["class A implements typeof a {}", 'Expected `{` but found `Identifier` @26+1 "`{` expected"'],
      ["class A implements B | C {}", 'Expected `{` but found `|` @21+1 "`{` expected"'],
      ["class A implements B[] {}", 'Expected `{` but found `[` @20+1 "`{` expected"'],
      ["class A implements a`b` {}", 'Expected `{` but found `${}` @20+3 "`{` expected"'],
      ["class A implements a<T>() {}", 'Expected `{` but found `(` @23+1 "`{` expected"'],
      ["class A implements a as b {}", 'Expected `{` but found `as` @21+2 "`{` expected"'],
      ["class A implements [] {}", "Unexpected token @19+1"],
      ["class A implements yield {}", "The keyword 'yield' is reserved @19+5"],
      ["class A implements let {}", "The keyword 'let' is reserved @19+3"],
      [
        "class A extends B, {} {}",
        "TS(1174) Classes can only extend a single class. @19+2 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B, {}",
        "TS(1174) Classes can only extend a single class. @19+2 help: Remove the extra base class or use interfaces for multiple inheritance",
        'Expected `{` but found `EOF` @22+0 "`{` expected"',
      ],
      [
        "class A extends B, {} { m() {} }",
        "TS(1174) Classes can only extend a single class. @19+2 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B, f() {}",
        "TS(1174) Classes can only extend a single class. @19+3 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      ["class A extends B, {", 'Expected `}` but found `EOF` @21+0 "`}` expected"'],
      ["class A extends B, , C {}", "Unexpected token @19+1"],
      [
        "class A extends B, {} implements C {}",
        "TS(1174) Classes can only extend a single class. @19+2 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B, 1 {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B, class {} {}",
        "TS(1174) Classes can only extend a single class. @19+8 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "let x = class extends B, {} {};",
        "TS(1174) Classes can only extend a single class. @25+2 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      ["let x = class implements B, {} {};", "Unexpected token @28+1"],
      ["interface A extends B, {} {}", "TS(1009) Trailing comma not allowed. @21+1"],
      ["interface A extends B, {}", "TS(1009) Trailing comma not allowed. @21+1"],
      ["interface A extends B, { }", "TS(1009) Trailing comma not allowed. @21+1"],
      ["interface A extends B, { a: 1 }", "TS(1009) Trailing comma not allowed. @21+1"],
      ["interface A extends B, , C {}", "Unexpected token @23+1"],
      ["interface A extends {} {}", "TS(1097) 'extends' list cannot be empty. @12+7"],
      [
        "interface A extends B, f() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+3",
      ],
      [
        "interface A extends B, 1 {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+1",
      ],
      [
        "interface A extends 1 {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+1",
      ],
      ["interface A extends B<T>, {}", "TS(1009) Trailing comma not allowed. @24+1"],
      [
        "let zz; let zz; interface A extends B, {} let y: readonly number;",
        "TS(1009) Trailing comma not allowed. @37+1",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @49+8",
      ],
      ["let zz; let zz; class A implements B, {} let y: readonly number;", "Unexpected token @38+1"],
      [
        "let zz; let zz; class A extends B, {} let y: readonly number;",
        "TS(1174) Classes can only extend a single class. @35+2 help: Remove the extra base class or use interfaces for multiple inheritance",
        'Expected `{` but found `let` @38+3 "`{` expected"',
      ],
      [
        "let zz; let zz; class A implements f() {} let y: readonly number;",
        'Expected `{` but found `(` @36+1 "`{` expected"',
      ],
      [
        "let zz; let zz; class A { 'constructor'<T>() {} } let y: readonly number;",
        "TS(1092) Type parameters cannot appear on a constructor declaration @39+3 help: Instead, add type parameters to the class itself",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @57+8",
      ],
      [
        "export @d default class {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d default class A {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      ["export @d default function f() {}", 'Expected `{` but found `(` @28+1 "`{` expected"'],
      [
        "export @d @e default class A {}",
        "'default' modifier cannot be used here. @13+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "@d export @e default class A {}",
        "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'. @10+2",
        "'default' modifier cannot be used here. @13+7 help: Allowed modifiers are: declare, abstract",
      ],
      ["export @d function f() {}", 'Expected `{` but found `(` @20+1 "`{` expected"'],
      ["export @d const a = 1;", 'Expected `{` but found `=` @18+1 "`{` expected"'],
      [
        "export @d default abstract class A {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d default interface I {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d() default class A {}",
        "'default' modifier cannot be used here. @12+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d.e default class A {}",
        "'default' modifier cannot be used here. @12+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "let zz; let zz; export @d default class A {} let y: readonly number;",
        "'default' modifier cannot be used here. @26+7 help: Allowed modifiers are: declare, abstract",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @52+8",
      ],
      ["import(...a, b);", "TS(1325) Argument of dynamic import cannot be a spread element. @7+3"],
      [
        'import("a", b, ...c);',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+14",
      ],
      ["import.defer(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @13+3"],
      ["import.source(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @14+3"],
      ["let x: import(...a);", "Unexpected token @14+3"],
      ["let x = import(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @15+3"],
      ["f(import(...a));", "TS(1325) Argument of dynamic import cannot be a spread element. @9+3"],
      [
        "throw\n;",
        'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"',
        "Unexpected token @6+1",
      ],
      [
        "throw\n",
        'Illegal newline after throw @0+5 "throw starts here", 7+0 "A newline is not expected here"',
        "Unexpected token @7+0",
      ],
      [
        "{ throw\n}",
        'Illegal newline after throw @2+5 "throw starts here", 8+1 "A newline is not expected here"',
        "Unexpected token @8+1",
      ],
      [
        "throw\n) ;",
        'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"',
        "Unexpected token @6+1",
      ],
      [
        "throw\n=> 1;",
        'Illegal newline after throw @0+5 "throw starts here", 6+2 "A newline is not expected here"',
        "Unexpected token @6+2",
      ],
      [
        "throw\nif (a) b;",
        'Illegal newline after throw @0+5 "throw starts here", 6+2 "A newline is not expected here"',
        "Unexpected token @6+2",
      ],
      [
        "throw\nlet a;",
        'Illegal newline after throw @0+5 "throw starts here", 6+3 "A newline is not expected here"',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "throw\nvar a;",
        'Illegal newline after throw @0+5 "throw starts here", 6+3 "A newline is not expected here"',
        "Unexpected token @6+3",
      ],
      [
        "throw\nreturn;",
        'Illegal newline after throw @0+5 "throw starts here", 6+6 "A newline is not expected here"',
        "Unexpected token @6+6",
      ],
      [
        "let zz; let zz; throw\n} let y: readonly number;",
        'Illegal newline after throw @16+5 "throw starts here", 22+1 "A newline is not expected here"',
        "Unexpected token @22+1",
      ],
      ["f(a,,b);", "Unexpected token @4+1"],
      ["f(,a);", "Unexpected token @2+1"],
      ["f(,);", "Unexpected token @2+1"],
      ["new F(a,,b);", "Unexpected token @8+1"],
      ["import(,);", "Unexpected token @7+1"],
      ['import(,"a");', "Unexpected token @7+1"],
      ['x = import<T>("a");', "Unexpected token @10+1"],
      ['f(import<T>("a"));', "Unexpected token @8+1"],
      ["import<T>;", 'Expected `from` but found `<` @6+1 "`from` expected"'],
      ['import<T>("a").then();', 'Expected `from` but found `<` @6+1 "`from` expected"'],
      ["x = import<T>;", "Unexpected token @10+1"],
      ["x = import;", "Unexpected token @10+1"],
      ["import;", 'Expected `from` but found `;` @6+1 "`from` expected"'],
      ["for (let of x) {}", 'Expected `;` but found `Identifier` @12+1 "`;` expected"'],
      [
        "for (let?.a of []) {}",
        "The left-hand side of a `for...of` statement may not start with `let` @5+6",
        "Cannot assign to this expression @5+6",
      ],
      [
        "static foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "private foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "readonly foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "accessor foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "static of;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "public static;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["export {}; static as any = 1;", "The keyword 'static' is reserved @11+6"],
      ["'use strict'; static as any = 1;", "The keyword 'static' is reserved @14+6"],
      ["class A { m() { static as any = 1; } }", "The keyword 'static' is reserved @16+6"],
      ["export {}; namespace await {}", "The keyword 'await' is reserved @21+5"],
      ["export {}; export declare namespace await {}", "Cannot use `await` as an identifier in an async context @36+5"],
      ["export {}; export namespace await {}", "Cannot use `await` as an identifier in an async context @28+5"],
      [
        "async function f() { declare namespace await {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @21+26",
      ],
      [
        "async function f() { namespace await {} }",
        "TS(1235) A namespace declaration is only allowed at the top level of a namespace or module. @21+18",
      ],
      ["function* f() { namespace yield {} }", "Cannot use `yield` as an identifier in a generator context @26+5"],
      [
        "declare module 'w' { export = await a; }",
        "`await` is only allowed within async functions and at the top levels of modules @30+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "declare namespace N { export = await; }",
        "TS(1063) An export assignment cannot be used in a namespace. @22+15",
      ],
      ["export {}; let x: A<await>;", "The keyword 'await' is reserved @20+5"],
      ["class W { static { let x: A<await>; } }", "Cannot use await in class static initialization block @28+5"],
      [
        "async function w() { class A extends await {} }",
        "Cannot use `await` as an identifier in an async context @37+5",
      ],
      ["function* w() { class A implements yield {} }", "The keyword 'yield' is reserved @35+5"],
      ["export {}; class A implements await {}", "The keyword 'await' is reserved @30+5"],
      ["({ async get a(){} });", "'async' modifier cannot be used here. @3+5 help: No modifiers are allowed here."],
      ["({ async set a(v){} });", "'async' modifier cannot be used here. @3+5 help: No modifiers are allowed here."],
      ["({ static a: 1 });", "'static' modifier cannot be used here. @3+6 help: No modifiers are allowed here."],
      ["({ private a: 1 });", "'private' modifier cannot be used here. @3+7 help: No modifiers are allowed here."],
      ["({ async a: 1 });", "'async' modifier cannot be used here. @3+5 help: No modifiers are allowed here."],
      [
        "({ public m() {} });",
        "'public' modifier cannot be used here. @3+6 help: Only 'async' modifier is allowed here.",
      ],
      ["({ readonly a });", "'readonly' modifier cannot be used here. @3+8 help: No modifiers are allowed here."],
      [
        "let zz; let zz; ({ async get a(){} });",
        "'async' modifier cannot be used here. @19+5 help: No modifiers are allowed here.",
      ],
      [
        "namespace N { import a from 'a'; }",
        "TS(1147) Import declarations in a namespace cannot reference a module. @14+18",
      ],
      [
        "declare using a: any;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare await using a: any;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare using a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare using\na;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare namespace N { using a: any; }",
        "TS(1545) 'using' declarations are not allowed in ambient contexts. @28+1",
      ],
      ["let x: { [K in 'a']: 1; b: 2 };", 'Expected `}` but found `Identifier` @24+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1\n b: 2 };", 'Expected `}` but found `Identifier` @24+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1; [L in 'b']: 2 };", 'Expected `}` but found `[` @24+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1; m(): void };", 'Expected `}` but found `Identifier` @24+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1; \"b\": 2 };", 'Expected `}` but found `string` @24+3 "`}` expected"'],
      [
        "class A { declare constructor: Function; }",
        "TS(1031) 'declare' modifier cannot appear on a constructor declaration. @10+7",
        'Expected `(` but found `:` @29+1 "`(` expected"',
      ],
      ["class A { constructor: Function; }", 'Expected `(` but found `:` @21+1 "`(` expected"'],
      [
        "class A { declare constructor; }",
        "TS(1031) 'declare' modifier cannot appear on a constructor declaration. @10+7",
        'Expected `(` but found `;` @29+1 "`(` expected"',
      ],
      ["class A { private constructor: Function; }", 'Expected `(` but found `:` @29+1 "`(` expected"'],
      [
        "class A { readonly constructor: Function; }",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @10+8",
        'Expected `(` but found `:` @30+1 "`(` expected"',
      ],
      ["class A { constructor = 1; }", 'Expected `(` but found `=` @22+1 "`(` expected"'],
      [
        "class A { declare constructor() {} }",
        "TS(1031) 'declare' modifier cannot appear on a constructor declaration. @10+7",
      ],
      [
        "declare foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare foo bar;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        'declare "a";',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare using;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare await;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare await using;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare async;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare module 'a' { export = a; export const b: number; let q; let q; } let zz; let zz;",
        'Identifier `q` has already been declared @61+1 "`q` has already been declared here", 68+1 "It can not be redeclared here"',
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        'Identifier `zz` has already been declared @77+2 "`zz` has already been declared here", 85+2 "It can not be redeclared here"',
      ],
      [
        "let zz; let zz; declare module 'a' { let q; let q; export = a; export const b: number; }",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        'Identifier `q` has already been declared @41+1 "`q` has already been declared here", 48+1 "It can not be redeclared here"',
        "TS(2309) An export assignment cannot be used in a module with other exported elements @51+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export const b: number; namespace N { let q; let q; } }",
        'Identifier `q` has already been declared @75+1 "`q` has already been declared here", 82+1 "It can not be redeclared here"',
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { namespace N { export = a; export const b: number; } }",
        "TS(1063) An export assignment cannot be used in a namespace. @35+11",
      ],
      [
        "declare module 'a' { export = a; export default class {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export default function f(): void; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export default interface I {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export abstract class C {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export const enum E {} }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export import b = require(\"b\"); }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export { b } from \"b\"; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "declare module 'a' { export = a; export * as b from \"b\"; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "class A { constructor<T>(); }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @21+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { constructor<T>() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @21+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<T>(); 'constructor'<T>() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
        "TS(1092) Type parameters cannot appear on a constructor declaration @43+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<T>(a?, b) {} }",
        "TS(1016) A required parameter cannot follow an optional parameter. @31+1",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { private 'constructor'<T>() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @31+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<T>(): void {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<>() {} }",
        "TS(1098) Type parameter list cannot be empty. @23+2",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+2 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<T>(private a) {} }",
        "TS(1090) 'private' modifier cannot appear on a parameter. @27+7 help: No modifiers are allowed here.",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      ["class A implements implements {}", "The keyword 'implements' is reserved @19+10"],
      ["class A implements B. {}", "Unexpected token @22+1"],
      ["class A implements B.1 {}", 'Expected `{` but found `float` @20+2 "`{` expected"'],
      ["class A implements B<T><U> {}", 'Expected `{` but found `<` @23+1 "`{` expected"'],
      ["class A implements B<T> C {}", 'Expected `{` but found `Identifier` @24+1 "`{` expected"'],
      [
        "interface A extends null {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends new B {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+5",
      ],
      [
        'interface A extends import("a") {}',
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+11",
      ],
      [
        'interface A extends "a" {}',
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends [] {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends a! {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends a`b` {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends a<T>() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+6",
      ],
      [
        "interface A extends a.#b {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      ["interface A extends B, C, {}", "TS(1009) Trailing comma not allowed. @24+1"],
      ["interface A extends , B {}", "Unexpected token @20+1"],
      [
        "class A extends B, implements C {}",
        "TS(1174) Classes can only extend a single class. @19+10 help: Remove the extra base class or use interfaces for multiple inheritance",
        'Expected `{` but found `Identifier` @30+1 "`{` expected"',
      ],
      ["class A extends , B {}", "Unexpected token @16+1"],
      [
        "class A extends B, C, {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
        "TS(1174) Classes can only extend a single class. @22+2 help: Remove the extra base class or use interfaces for multiple inheritance",
        'Expected `{` but found `EOF` @25+0 "`{` expected"',
      ],
      [
        "class A extends B, {} , C {}",
        "TS(1174) Classes can only extend a single class. @19+2 help: Remove the extra base class or use interfaces for multiple inheritance",
        "TS(1174) Classes can only extend a single class. @24+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      ["class A implements , B {}", "Unexpected token @19+1"],
      ["class A implements B, C, {}", "Unexpected token @25+1"],
      ["class A implements B, implements C {}", 'Expected `{` but found `Identifier` @33+1 "`{` expected"'],
      ["class A implements B, extends C {}", 'Expected `{` but found `Identifier` @30+1 "`{` expected"'],
      ["@d let a;", "Unexpected token @3+3"],
      ["@d export function f() {}", "Decorators are not valid here. @0+2"],
      ["@d export default function f() {}", "Decorators are not valid here. @0+2"],
      ["@d export const a = 1;", "Decorators are not valid here. @0+2"],
      ["@d export default 1;", "Decorators are not valid here. @0+2"],
      ["@d export interface I {}", "Decorators are not valid here. @0+2"],
      ["@d export type T = 1;", "Decorators are not valid here. @0+2"],
      ["@d export enum E {}", "Decorators are not valid here. @0+2"],
      ["@d export namespace N {}", "Decorators are not valid here. @0+2"],
      ["@d export declare function f(): void;", "Decorators are not valid here. @0+2"],
      ["@d @e export function f() {}", "Decorators are not valid here. @0+2", "Decorators are not valid here. @3+2"],
      [
        "@d export function f() {} let y: readonly number;",
        "Decorators are not valid here. @0+2",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @33+8",
      ],
      ["let zz; let zz; @d export function f() {}", "Decorators are not valid here. @16+2"],
      ["@d declare function f(): void;", "Unexpected token @11+8"],
      ['@d import a from "a";', "Unexpected token @3+6"],
      ["@d async function f() {}", "Unexpected token @9+8"],
      [
        "@d static class A {}",
        "'static' modifier cannot be used here. @3+6 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "@d export static class A {}",
        "'static' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d static class A {}",
        "'static' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
      ],
      ["export @d async function f() {}", 'Expected `{` but found `(` @26+1 "`{` expected"'],
      ["export @d default function () {}", 'Expected `{` but found `(` @27+1 "`{` expected"'],
      ["export @d let a;", 'Expected `{` but found `;` @15+1 "`{` expected"'],
      ["export @d type T = 1;", 'Expected `{` but found `=` @17+1 "`{` expected"'],
      ["export default @d function f() {}", "Decorators are not valid here. @15+2"],
      ["();", "Empty parenthesized expression @0+2"],
      ["(  );", "Empty parenthesized expression @0+4"],
      ["a = ();", "Empty parenthesized expression @4+2"],
      ["if () {}", "Unexpected token @4+1"],
      ["while () {}", "Unexpected token @7+1"],
      ["switch () {}", "Unexpected token @8+1"],
      ["do {} while ();", "Unexpected token @13+1"],
      ["with () {}", "Unexpected token @6+1"],
      ["for (;;()) {}", "Empty parenthesized expression @7+2"],
      ["for (() of a) {}", "Empty parenthesized expression @5+2"],
      ["f(());", "Empty parenthesized expression @2+2"],
      ["[()];", "Empty parenthesized expression @1+2"],
      ["new ();", "Empty parenthesized expression @4+2"],
      ["() + 1;", "Empty parenthesized expression @0+2"],
      ["a ? () : b;", 'Expected `=>` but found `;` @10+1 "`=>` expected"'],
      ["`${()}`;", "Empty parenthesized expression @3+2"],
      ["async function f() { await (); }", "Empty parenthesized expression @27+2"],
      ["function* f() { yield (); }", "Empty parenthesized expression @22+2"],
      ["let zz; let zz; (); let y: readonly number;", "Empty parenthesized expression @16+2"],
      [
        "a ?? b || c; ();",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
        "Empty parenthesized expression @13+2",
      ],
      ["(/* c */);", "Empty parenthesized expression @0+9"],
      ["class A { get a?() { return 1; } }", 'Expected `(` but found `?` @15+1 "`(` expected"'],
      ["class A { set a?(v) {} }", 'Expected `(` but found `?` @15+1 "`(` expected"'],
      ["class A { constructor?() {} }", 'Expected `(` but found `?` @21+1 "`(` expected"'],
      ["class A { `constructor`<T>() {} }", "Unexpected token @10+13"],
      [
        "interface A extends B C {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+1",
        'Expected `{` but found `Identifier` @22+1 "`{` expected"',
      ],
      ["interface A extends B, extends C {}", "Unexpected token @23+7"],
      ["export @d default 1;", 'Expected `{` but found `;` @19+1 "`{` expected"'],
      ["`\\", "Unterminated string @0+3"],
      ["`;", "Unterminated string @0+3"],
      ["enum E { `\\u` }", "TS(1164) Computed property names are not allowed in enums. @9+4"],
      [
        "export declare using a: any;",
        "Using declarations cannot be exported directly. @7+15 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      ["let x: { [K in 'a']: 1, b: 2 };", 'Expected `}` but found `,` @22+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1;; };", 'Expected `}` but found `;` @23+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1, };", 'Expected `}` but found `,` @22+1 "`}` expected"'],
      ["let x: { [K in 'a']: 1 b: 2 };", 'Expected `}` but found `Identifier` @23+1 "`}` expected"'],
      ["class A { static constructor: Function; }", "Classes can't have a field named 'constructor' @17+11"],
      [
        "class A { async 'constructor'<T>() {} }",
        "Constructor can't be an async method @16+13",
        "TS(1092) Type parameters cannot appear on a constructor declaration @29+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A { 'constructor'<T>() {} constructor() {} }",
        "TS(1092) Type parameters cannot appear on a constructor declaration @23+3 help: Instead, add type parameters to the class itself",
      ],
      [
        "class A implements implements implements {}",
        "TS(1175) 'implements' clause already seen @8+10, 30+10 help: Merge the two 'implements' clauses into one by a ','",
        "Unexpected token @41+1",
      ],
      ["class A implements B<T>.C {}", 'Expected `{` but found `.` @23+1 "`{` expected"'],
      [
        "interface A extends void {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
        'Expected `{` but found `EOF` @28+0 "`{` expected"',
      ],
      [
        "interface A extends B, void {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+7",
        'Expected `{` but found `EOF` @31+0 "`{` expected"',
      ],
      [
        "interface A extends typeof a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+8",
      ],
      [
        "interface A extends class {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+8",
        'Expected `{` but found `EOF` @29+0 "`{` expected"',
      ],
      [
        "interface A extends B, implements C {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+10",
        'Expected `{` but found `Identifier` @34+1 "`{` expected"',
      ],
      ["interface A implements B, {}", "Unexpected token @26+1"],
      ["export @d const { a } = b;", "Unexpected token @22+1"],
      [
        "export @d export class A {}",
        "'export' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
      ],
      ["x = @d function() {};", "Unexpected token @7+8"],
      [
        "class A { default default a; }",
        "TS(1030) 'default' modifier already seen. @18+7 help: Remove the duplicate modifier.",
      ],
      [
        "class A { default [k: string]: any; }",
        "TS(1071) 'default' modifier cannot appear on an index signature. @10+7 help: Allowed modifiers are: static, readonly",
      ],
      ["class A { default static {} }", "TS(1184) Modifiers cannot appear here. @10+7"],
      ["class A { static constructor; }", "Classes can't have a field named 'constructor' @17+11"],
      ["class A { static constructor = 1; }", "Classes can't have a field named 'constructor' @17+11"],
      ["class A { static readonly constructor: Function; }", "Classes can't have a field named 'constructor' @26+11"],
      ["class A { static 'constructor': Function; }", "Classes can't have a field named 'constructor' @17+13"],
      ["class A { 'constructor': Function; }", "Classes can't have a field named 'constructor' @10+13"],
      ["class A { 'constructor'; }", "Classes can't have a field named 'constructor' @10+13"],
      ["class A { static constructor?: Function; }", "Classes can't have a field named 'constructor' @17+11"],
      [
        "class A { accessor constructor = 1; }",
        "TS(1275) 'accessor' modifier can only appear on a property declaration. @10+8",
        'Expected `(` but found `=` @31+1 "`(` expected"',
      ],
      [
        "export export class A {}",
        "TS(1030) 'export' modifier already seen. @7+6 help: Remove the duplicate modifier.",
      ],
      [
        "export @d export default class A {}",
        "'export' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
        "'default' modifier cannot be used here. @17+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "@d export export class A {}",
        "TS(1030) 'export' modifier already seen. @10+6 help: Remove the duplicate modifier.",
      ],
      [
        "export @d declare export class A {}",
        "TS(1029) 'export' modifier must precede 'declare' modifier. @18+6",
        "'export' modifier cannot be used here. @18+6 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export using a = b;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export declare using a;",
        "Using declarations cannot be exported directly. @7+15 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export declare using a = b;",
        "Using declarations cannot be exported directly. @7+15 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export declare using a: any, b: any;",
        "Using declarations cannot be exported directly. @7+15 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export declare await using a: any;",
        "Using declarations cannot be exported directly. @7+21 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export using a: any = b;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export await using a = b;",
        "Using declarations cannot be exported directly. @7+13 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export using a = b, c = d;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export using a = b; let y: readonly number;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "let y: readonly number; export using a = b;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
        "Using declarations cannot be exported directly. @31+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      ["export using;", "Unexpected token @7+5"],
      [
        "export using a;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "namespace N { export using a = b; }",
        "Using declarations cannot be exported directly. @21+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export declare using a: any; let y: readonly number;",
        "Using declarations cannot be exported directly. @7+15 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "interface A extends B, C D {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+1",
        'Expected `{` but found `Identifier` @25+1 "`{` expected"',
      ],
      [
        "interface A extends B.C D {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
        'Expected `{` but found `Identifier` @24+1 "`{` expected"',
      ],
      [
        "interface A extends B<T> D {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+6",
      ],
      [
        "interface A extends B 1 {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+1",
        'Expected `{` but found `decimal` @22+1 "`{` expected"',
      ],
      [
        "interface A extends B;",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+1",
        'Expected `{` but found `;` @21+1 "`{` expected"',
      ],
      ["interface A extends B", 'Expected `{` but found `EOF` @22+0 "`{` expected"'],
      [
        "interface A extends B = {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+6",
        'Expected `{` but found `EOF` @27+0 "`{` expected"',
      ],
      [
        "interface A extends B, C;",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+1",
        'Expected `{` but found `;` @24+1 "`{` expected"',
      ],
      [
        "interface A extends B.C.D E {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+5",
        'Expected `{` but found `Identifier` @26+1 "`{` expected"',
      ],
      [
        "interface A extends -a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends !a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends +a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends ~a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+2",
      ],
      [
        "interface A extends delete a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+8",
      ],
      [
        "interface A extends ++a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends a++ {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends a + b {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+5",
      ],
      [
        "interface A extends new B() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
      ],
      [
        "interface A extends <T>a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends void a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+6",
      ],
      [
        "interface A extends void a, B {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+6",
      ],
      [
        "interface A extends B, typeof a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @23+8",
      ],
      [
        "interface A extends typeof a, B {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+8",
      ],
      [
        "interface A extends typeof a<T> {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+14",
        'Expected `{` but found `EOF` @35+0 "`{` expected"',
      ],
      [
        "interface A extends function() {} {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+13",
      ],
      [
        "interface A extends class {} {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+8",
      ],
      [
        "interface A extends true {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends import.meta {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+11",
      ],
      ["interface A extends if {}", "Unexpected token @20+2"],
      ["interface A extends in {}", "Unexpected token @20+2"],
      ["interface A extends var {}", "Unexpected token @20+3"],
      ["interface A extends B, if {}", "Unexpected token @23+2"],
      ["interface A extends B, extends {}", "Unexpected token @23+7"],
      ["interface A extends extends B {}", "Unexpected token @20+7"],
      [
        "interface A extends implements B {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+10",
        'Expected `{` but found `Identifier` @31+1 "`{` expected"',
      ],
      ["interface A implements B, C {}", "TS(1176) Interface declaration cannot have 'implements' clause. @12+10"],
      ["interface A implements {}", "Unexpected token @23+1"],
      [
        "interface A implements B extends C {}",
        "TS(1173) 'extends' clause must precede 'implements' clause @12+10 \"'implements' clause found here\", 25+7 \"'extends' clause found here\" help: Move the 'extends' clause before the 'implements' clause",
        "TS(1176) Interface declaration cannot have 'implements' clause. @12+10",
      ],
      ["interface A implements void {}", "TS(1176) Interface declaration cannot have 'implements' clause. @12+10"],
      ["interface A implements f() {}", 'Expected `{` but found `(` @24+1 "`{` expected"'],
      ["interface A implements B C {}", 'Expected `{` but found `Identifier` @25+1 "`{` expected"'],
      ["interface A extends B, C extends D {}", "TS(1172) 'extends' clause already seen @25+7"],
      [
        "let zz; let zz; interface A extends typeof a {} let y: readonly number;",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @55+8",
      ],
      [
        "let zz; let zz; interface A extends B C {} let y: readonly number;",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+1",
        'Expected `{` but found `Identifier` @38+1 "`{` expected"',
      ],
      [
        "interface A extends a?.b c {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
        'Expected `{` but found `Identifier` @25+1 "`{` expected"',
      ],
      [
        "interface A extends a[0] {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+4",
      ],
      [
        "interface A extends a() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends `a` {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends @d class {} {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+11",
      ],
      ["class A { static declare constructor: Function; }", "Classes can't have a field named 'constructor' @25+11"],
      [
        "class A { static constructor!: Function; }",
        "Classes can't have a field named 'constructor' @17+11",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @28+1",
      ],
      [
        "export using {a} = b;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { { }` as a separate statement to export the declaration",
      ],
      ["interface A extends B {", 'Expected `}` but found `EOF` @24+0 "`}` expected", 22+1 "Opened here"'],
      [
        "interface A extends await a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
      ],
      [
        "interface A extends super {}",
        "'super' can only be used with function calls or in property accesses @20+5 help: Replace with `super()` or `super.prop` or `super[prop]`",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+5",
      ],
      ["interface A extends #b {}", 'Expected `in` but found `{` @23+1 "`in` expected"'],
      ["interface A extends / {}", "Unterminated regular expression @20+5"],
      [
        "class A { static 'a'!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @20+1",
      ],
      [
        "class A { static get!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @20+1",
      ],
      [
        "class A { static static!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @23+1",
      ],
      [
        "class A { static readonly a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @27+1",
      ],
      [
        "class A { static declare a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @26+1",
      ],
      [
        "class A { static accessor a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @27+1",
      ],
      [
        "class A { static a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @18+1",
      ],
      [
        "class A { static a! = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @18+1",
      ],
      [
        "class A { static a!: number = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @18+1",
      ],
      [
        "declare class A { static a!: number; }",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @26+1",
      ],
      [
        "abstract class A { static abstract a!: number; }",
        "TS(1243) 'static' modifier cannot be used with 'abstract' modifier. @26+8",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @36+1",
      ],
      ["export using [a] = b;", "Unexpected token @7+5"],
      ["export using\na = b;", "Unexpected token @7+5"],
      ["export using in b;", "Unexpected token @7+5"],
      [
        "export using of = b;",
        "Using declarations cannot be exported directly. @7+8 help: Remove the `export` here and add `export { of }` as a separate statement to export the declaration",
      ],
      [
        "export using await = b;",
        "Using declarations cannot be exported directly. @7+11 help: Remove the `export` here and add `export { await }` as a separate statement to export the declaration",
      ],
      [
        "export using a",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      ['export using "a";', "Unexpected token @7+5"],
      ["export using 1;", "Unexpected token @7+5"],
      ["export using (a);", "Unexpected token @7+5"],
      [
        "export await using {a} = b;",
        "Using declarations cannot be exported directly. @7+13 help: Remove the `export` here and add `export { { }` as a separate statement to export the declaration",
      ],
      [
        "export default interface\nA {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @26+0 help: Try inserting a semicolon here",
      ],
      ["export default interface\nA\n{}", "The keyword 'interface' is reserved @15+9"],
      [
        "interface A extends #b in c {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
      ],
      [
        "interface A extends /a/ {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+3",
      ],
      [
        "interface A extends super.a {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
      ],
      [
        "interface A extends super() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @20+7",
      ],
      ["x = / {}", "Unterminated regular expression @4+5", "Unexpected token @4+5"],
      ["class A extends / {}", "Unterminated regular expression @16+5"],
      ["interface A extends B, / {}", "Unterminated regular expression @23+5"],
      ["interface A extends /a", "Unterminated regular expression @20+3"],
      ["f(/ {}", "Unterminated regular expression @2+5"],
      ["class A implements / {}", "Unexpected token @19+1"],
      ["let x: / {}", "Unexpected token @7+1"],
      [
        "class A { accessor a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @20+1",
      ],
      [
        "class A { accessor a! = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @20+1",
      ],
      [
        "export = a; export const b = 1; export = c;",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @0+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @32+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "interface A extends B, {",
        "TS(1009) Trailing comma not allowed. @21+1",
        'Expected `}` but found `EOF` @25+0 "`}` expected", 23+1 "Opened here"',
      ],
      [
        "for await (let.a of []) {}",
        "The left-hand side of a `for...of` statement may not start with `let` @11+5",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["for (const of a);", 'Expected `;` but found `Identifier` @14+1 "`;` expected"'],
      [
        "declare namespace N { a b; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      ["000000k000;", "Invalid characters after number @6+1"],
      ["0k0;", "Invalid characters after number @1+1"],
      ["class {}", "A class name is required. @0+5"],
      [
        "class {} a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @9+11 help: Wrap either expression by parentheses",
      ],
      [
        "let zz; let zz; class {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "A class name is required. @16+5",
      ],
      ["export class {}", "A class name is required. @7+5"],
      ["{ class {} }", "A class name is required. @2+5"],
      ["abstract class {}", "A class name is required. @0+5"],
      ["declare class {}", "A class name is required. @0+5"],
      ["class {} let a = ;", "Unexpected token @17+1"],
      ["namespace N { export class {} }", "A class name is required. @21+5"],
      ["class implements A {}", "A class name is required. @0+5"],
      ["declare namespace N { a; b; }", "TS(1036) Statements are not allowed in ambient contexts. @22+2"],
      [
        "(static satisfies any) = 1;",
        "TS(1090) 'static' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `any` @18+3 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(public a b);",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @10+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(readonly a b);",
        "TS(1090) 'readonly' modifier cannot appear on a parameter. @1+8 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @12+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(declare a b);",
        "TS(1090) 'declare' modifier cannot appear on a parameter. @1+7 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @11+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(abstract a b);",
        "TS(1090) 'abstract' modifier cannot appear on a parameter. @1+8 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @12+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(override a b);",
        "TS(1090) 'override' modifier cannot appear on a parameter. @1+8 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @12+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(static a, b c);",
        "TS(1090) 'static' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @13+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(static static a b);",
        "TS(1090) 'static' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @15+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      ["(async a b);", 'Expected `,` or `)` but found `Identifier` @7+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["(a, static b c);", 'Expected `,` or `)` but found `Identifier` @11+1 "`,` or `)` expected", 0+1 "Opened here"'],
      [
        "(static a);",
        "TS(1090) 'static' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `=>` but found `;` @10+1 "`=>` expected"',
      ],
      [
        "(static a) = 1;",
        "TS(1090) 'static' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `=>` but found `=` @11+1 "`=>` expected"',
      ],
      [
        "(public a) => 1;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
      ],
      [
        "(public a, b c) => 1;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @13+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(yield a b);",
        "A 'yield' expression is only allowed in a generator body. @1+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `Identifier` @9+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "(yield as any)++;",
        "A 'yield' expression is only allowed in a generator body. @1+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `any` @10+3 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "{ (yield as any)++; }",
        "A 'yield' expression is only allowed in a generator body. @3+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `any` @12+3 "`,` or `)` expected", 2+1 "Opened here"',
      ],
      [
        "f(yield a b);",
        "A 'yield' expression is only allowed in a generator body. @2+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `Identifier` @10+1 "`,` or `)` expected", 1+1 "Opened here"',
      ],
      [
        "[yield a b];",
        "A 'yield' expression is only allowed in a generator body. @1+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `]` but found `Identifier` @9+1 "`,` or `]` expected", 0+1 "Opened here"',
      ],
      [
        "x = yield a b;",
        "A 'yield' expression is only allowed in a generator body. @4+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "function f() { (await a b); }",
        "`await` is only allowed within async functions and at the top levels of modules @16+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        'Expected `,` or `)` but found `Identifier` @24+1 "`,` or `)` expected", 15+1 "Opened here"',
      ],
      ["(await as any)++;", 'Expected `,` or `)` but found `any` @10+3 "`,` or `)` expected", 0+1 "Opened here"'],
      [
        "class A { a?! }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @12+1",
      ],
      [
        "class A { a?!; b c }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @12+1",
        'Expected `;` but found `Identifier` @17+1 "`;` expected"',
      ],
      [
        "class A { a?!: number; b c }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        'Expected `;` but found `Identifier` @25+1 "`;` expected"',
      ],
      [
        "class A { a?!: number; m() { const a; } }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        "Missing initializer in const declaration @35+1 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "class A { a?!(): void }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        'Expected `;` but found `(` @13+1 "`;` expected"',
      ],
      [
        "let a?!: number;",
        "Optional declaration is not allowed here @5+1 help: Remove the `?`",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "class A { a?!: number; }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
      ],
      ["class A { a!?: number; }", 'Expected `;` but found `?` @12+1 "`;` expected"'],
      [
        "class A { a?! = 1; }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @12+1",
      ],
      [
        "class A { static a?!: number; }",
        "A property cannot be both optional and definite. @18+2 help: Remove either the `?` or the `!`",
        "TS(1255) A definite assignment assertion '!' is not permitted in this context. @19+1",
      ],
      [
        "class A { a? !: number; }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
      ],
      [
        "class A { a?\n!: number; }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
      ],
      ["let a?: number;", "Optional declaration is not allowed here @5+1 help: Remove the `?`"],
      ["let a?;", "Optional declaration is not allowed here @5+1 help: Remove the `?`"],
      ["let a? = 1;", "Optional declaration is not allowed here @5+1 help: Remove the `?`"],
      ["const a?: number = 1;", "Optional declaration is not allowed here @7+1 help: Remove the `?`"],
      ["let a, b?: number;", "Optional declaration is not allowed here @8+1 help: Remove the `?`"],
      [
        "let [a]?: number;",
        "Optional declaration is not allowed here @7+1 help: Remove the `?`",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      ["for (let a? of b) {}", "Optional declaration is not allowed here @10+1 help: Remove the `?`"],
      [
        "let a?: number; let y: readonly number;",
        "Optional declaration is not allowed here @5+1 help: Remove the `?`",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @23+8",
      ],
      ["import {", 'Expected `}` but found `EOF` @9+0 "`}` expected"'],
      ["function enum() {}", 'Expected `Identifier` but found `enum` @9+4 "`Identifier` expected"'],
      [
        "(public a, b) => 1;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
      ],
      [
        "(public a b) => 1;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @10+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "function f(public a b) {}",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @20+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(public a, b c) {}",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @23+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "class A { m(public a b) {} }",
        "TS(1090) 'public' modifier cannot appear on a parameter. @12+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @21+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      [
        "function f(a?, b c) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        'Expected `,` or `)` but found `Identifier` @17+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(a?, b, c d) {}",
        "TS(1016) A required parameter cannot follow an optional parameter. @15+1",
        "TS(1016) A required parameter cannot follow an optional parameter. @18+1",
        'Expected `,` or `)` but found `Identifier` @20+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "(public a b",
        "TS(1090) 'public' modifier cannot appear on a parameter. @1+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @10+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "function f(public a) {} x y;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @25+0 help: Try inserting a semicolon here",
      ],
      [
        "function f(public a, b = ) {}",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        "Unexpected token @25+1",
      ],
      [
        "function f(public a) { x y; }",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @24+0 help: Try inserting a semicolon here",
      ],
      [
        "function f(public a, b c) { }",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @23+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(public a, b: ) { }",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        "Unexpected token @24+1",
      ],
      [
        "function f(public a, 1) { }",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        "Unexpected token @21+1",
      ],
      [
        "function f(public a b) { } let y: readonly number;",
        "TS(1090) 'public' modifier cannot appear on a parameter. @11+6 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `Identifier` @20+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "let y: readonly number; function f(a b) { }",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
        'Expected `,` or `)` but found `Identifier` @37+1 "`,` or `)` expected", 34+1 "Opened here"',
      ],
      [
        "function f(y: readonly number, a b) { }",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @14+8",
        'Expected `,` or `)` but found `Identifier` @33+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      ["function* enum() {}", 'Expected `Identifier` but found `enum` @10+4 "`Identifier` expected"'],
      ["function* if() {}", 'Expected `Identifier` but found `if` @10+2 "`Identifier` expected"'],
      [
        "function* () {}",
        "Expected function name @10+1 help: Function name is required in function declaration or named export",
      ],
      ["function* f();", "TS(1222) An overload signature cannot be declared as a generator. @0+14"],
      [
        "function* f(); let y: readonly number;",
        "TS(1222) An overload signature cannot be declared as a generator. @0+14",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @22+8",
      ],
      ["class A { *enum(); }", "TS(1222) An overload signature cannot be declared as a generator. @10+8"],
      ["a?.<;", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      ["class A { a: T() }", 'Expected `;` but found `(` @14+1 "`;` expected"'],
      ["class A { a: T(); }", 'Expected `;` but found `(` @14+1 "`;` expected"'],
      ["class A { a!() {} }", 'Expected `;` but found `(` @12+1 "`;` expected"'],
      [
        "class A { a?!() {} }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        'Expected `;` but found `(` @13+1 "`;` expected"',
      ],
      ["class A { a: T(b) {} }", 'Expected `;` but found `(` @14+1 "`;` expected"'],
      [
        "function* w() { interface A extends yield {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
        'Expected `{` but found `}` @45+1 "`{` expected"',
      ],
      [
        "function* w() { interface A extends yield { a: 1 } }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+14",
        'Expected `{` but found `}` @51+1 "`{` expected"',
      ],
      [
        "function* w() { interface A extends yield {} x; }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
        'Expected `{` but found `Identifier` @45+1 "`{` expected"',
      ],
      [
        "function* w() { interface A extends yield {} {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
      ],
      [
        "function* w() { interface A extends yield {} { a: 1 } }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
      ],
      [
        "function* w() { interface A extends yield, B {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+5",
      ],
      [
        "function* w() { interface A extends yield\n{} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+5",
      ],
      [
        "function* w() { interface A extends B, yield {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @39+8",
        'Expected `{` but found `}` @48+1 "`{` expected"',
      ],
      [
        "function* w() { interface A extends yield<T> {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+11",
        'Expected `{` but found `}` @48+1 "`{` expected"',
      ],
      [
        "function* w() { interface A<T> extends yield {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @39+8",
        'Expected `{` but found `}` @48+1 "`{` expected"',
      ],
      [
        "function* w() { declare interface A extends yield {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @44+8",
        'Expected `{` but found `}` @53+1 "`{` expected"',
      ],
      ["function* w() { interface A extends yield.b {} }", "Unexpected token @41+1"],
      [
        "function* w() { interface A extends yield { a; b } }",
        'Expected `,` or `}` but found `;` @45+1 "`,` or `}` expected", 42+1 "Opened here"',
      ],
      [
        "function* w() { interface A extends (yield) {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+7",
      ],
      [
        "function* w() { interface A extends yield a {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+7",
      ],
      [
        "function* w() { interface A extends yield* a {} }",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @36+8",
      ],
      [
        "function* w() { class A extends yield {} }",
        "Cannot use `yield` as an identifier in a generator context @32+5",
      ],
      ["let \\u12 = 1;", "Invalid Unicode escape sequence @5+3"],
      ["let a,\nfunction f() {}", "Identifier expected. 'function' is a reserved word that cannot be used here. @7+8"],
      ["let a,\nif (x) y;", "Identifier expected. 'if' is a reserved word that cannot be used here. @7+2"],
      ["const a = 1,\nclass B {}", "Identifier expected. 'class' is a reserved word that cannot be used here. @13+5"],
      ["let a, function", "Identifier expected. 'function' is a reserved word that cannot be used here. @7+8"],
      ["let a, if;", "Identifier expected. 'if' is a reserved word that cannot be used here. @7+2"],
      ["let \\u12;", "Invalid Unicode escape sequence @5+3"],
      ["const \\u12 = 1;", "Invalid Unicode escape sequence @7+3"],
      ["let x, \\u12 = 1;", "Invalid Unicode escape sequence @8+3"],
      ["var x, \\u12 = 1;", "Invalid Unicode escape sequence @8+3"],
      ["let \\u12", "Invalid Unicode escape sequence @5+3"],
      [
        "foo \\u12 = 1;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      ["let\n\\u12 = 1;", "Invalid Unicode escape sequence @5+3"],
      ["{ let \\u12 = 1; }", "Invalid Unicode escape sequence @7+3"],
      ["let \\x = 1;", "Invalid Unicode escape sequence @5+1"],
      ["let \\ = 1;", "Invalid Unicode escape sequence @5+1"],
      ["let @ = 1;", "Unexpected token @4+1"],
      ["var @ = 1;", "Unexpected token @4+1"],
      ["let # = 1;", "Invalid Character ` ` @5+1"],
      ["export static as any = 1;", "Unexpected token @14+2"],
      ["namespace W { export static as any = 1; }", "Unexpected token @28+2"],
      ["export static a;", "Unexpected token @14+1"],
      ["export static;", "Unexpected token @7+6"],
      ["export static readonly a;", "Unexpected token @23+1"],
      ["export public static as;", "Unexpected token @21+2"],
      ["export static\nas;", "Unexpected token @14+2"],
      ["export declare as;", "Unexpected token @15+2"],
      ["export abstract as;", "Unexpected token @16+2"],
      ["export async as;", "Unexpected token @13+2"],
      ["export let => 1;", "Unexpected token @11+2"],
      ["namespace W { export let => 1; }", "Unexpected token @25+2"],
      ["var => 1;", "Unexpected token @4+2"],
      ["const => 1;", "Unexpected token @6+2"],
      ["let a, => 1;", "Unexpected token @7+2"],
      ["let g: keyof (a: any) => void;", 'Expected `)` but found `:` @15+1 "`)` expected"'],
      ["let g: keyof (a, b) => void;", 'Expected `)` but found `,` @15+1 "`)` expected"'],
      ["let g: keyof (a = 1) => void;", 'Expected `)` but found `=` @16+1 "`)` expected"'],
      ["let g: keyof (a", 'Expected `)` but found `EOF` @16+0 "`)` expected"'],
      ["let g: (a b);", 'Expected `)` but found `Identifier` @10+1 "`)` expected"'],
      ["let g: 1 | (a: any) => void;", 'Expected `)` but found `:` @13+1 "`)` expected"'],
      ["let g: 1 | () => void;", "Unexpected token @12+1"],
      [
        "let g: 1 | (a) => void;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @14+0 help: Try inserting a semicolon here",
      ],
      [
        "let g: 1 | new () => void;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @14+0 help: Try inserting a semicolon here",
      ],
      ["type G = (a b);", 'Expected `)` but found `Identifier` @12+1 "`)` expected"'],
      ["x as (a b);", 'Expected `)` but found `Identifier` @8+1 "`)` expected"'],
      ["let g: [(a b)];", 'Expected `)` but found `Identifier` @11+1 "`)` expected"'],
      [
        "foo \\u12;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      ["foo\n\\u12;", "Invalid Unicode escape sequence @5+3"],
      [
        "a.b \\u12;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      [
        "f() \\u12;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      [
        "1 \\u12;",
        "Invalid Unicode escape sequence @3+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a[0] \\u12;",
        "Invalid Unicode escape sequence @6+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      [
        '"a" \\u12;',
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      ["typeof \\u12;", "Invalid Unicode escape sequence @8+3"],
      ["return \\u12;", "Invalid Unicode escape sequence @8+3"],
      [
        "foo \\u12 bar;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      [
        "\\u12 bar;",
        "Invalid Unicode escape sequence @1+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      [
        "let \\u12 bar;",
        "Invalid Unicode escape sequence @5+3",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      ["let ! y;", "Unexpected token @4+1"],
      ["let 1;", "Unexpected token @4+1"],
      ['let "a";', "Unexpected token @4+3"],
      ["let @d class A {}", "Unexpected token @4+1"],
      ["let ) ;", "Unexpected token @4+1"],
      ["let ? a : b;", "Unexpected token @4+1"],
      ["let `a`;", "Unexpected token @4+3"],
      ["let => 1;", "Unexpected token @4+2"],
      ["let , a;", "Unexpected token @4+1"],
      ["let #a;", "Unexpected token @4+2"],
      ["let ...a;", "Unexpected token @4+3"],
      ["let\n@d class A {}", "Unexpected token @4+1"],
      ["let\n1;", "Unexpected token @4+1"],
      [
        "await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "await as any;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await ~x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await ++x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await { a: 1 };",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await of;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["function w() { let !x; }", "Unexpected token @19+1"],
      ["{ let !x; }", "Unexpected token @6+1"],
      ["let !x;", "Unexpected token @4+1"],
      ["function w() { let 1; }", "Unexpected token @19+1"],
      ["function w() { let ~x; }", "Unexpected token @19+1"],
      ["() => { let !x; };", "Unexpected token @12+1"],
      ["class A { m() { let !x; } }", "Unexpected token @20+1"],
      [
        "static function () {};",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
      ],
      ["declare function () {};", "TS(1183) An implementation cannot be declared in ambient contexts. @20+0"],
      [
        "export function () {};",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
      ],
      [
        "async function () {};",
        "Expected function name @15+1 help: Function name is required in function declaration or named export",
      ],
      [
        "static function* () {};",
        "Expected function name @17+1 help: Function name is required in function declaration or named export",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
      ],
      [
        "public function () {};",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
        "'public' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
      ],
      [
        "function () {} let y: readonly number;",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @22+8",
      ],
      [
        "function () {} let a = ;",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        "Unexpected token @23+1",
      ],
      [
        "function* () {} let y: readonly number;",
        "Expected function name @10+1 help: Function name is required in function declaration or named export",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @23+8",
      ],
      [
        "let zz; let zz; function () {}",
        "Expected function name @25+1 help: Function name is required in function declaration or named export",
      ],
      [
        "export function () {} let y: readonly number;",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @29+8",
      ],
      [
        "function () {}",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
      ],
      [
        "function (a b) {}",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        'Expected `,` or `)` but found `Identifier` @12+1 "`,` or `)` expected", 9+1 "Opened here"',
      ],
      ["function;", 'Expected `(` but found `;` @8+1 "`(` expected"'],
      ["function {}", 'Expected `(` but found `{` @9+1 "`(` expected"'],
      [
        "static function () {} let y: readonly number;",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @29+8",
      ],
      ["declare function* ();", "TS(1221) Generators are not allowed in an ambient context. @16+5"],
      ["declare function;", 'Expected `(` but found `;` @16+1 "`(` expected"'],
      [
        "declare namespace N { function (); }",
        "Expected function name @31+1 help: Function name is required in function declaration or named export",
      ],
      ["{ x = { await }; } import.meta;", "The keyword 'await' is reserved @8+5"],
      ["({ await = 1 } = {}); import.meta;", "The keyword 'await' is reserved @3+5"],
      ["{ ({ await = 1 } = {}); } import.meta;", "The keyword 'await' is reserved @5+5"],
      ["class A { a = await !x; }", 'Expected `;` but found `Identifier` @21+1 "`;` expected"'],
      [
        "for await (const a of b) {} await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @35+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} a b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["class A { [b c] = 1; }", 'Expected `]` but found `Identifier` @13+1 "`]` expected"'],
      ["x = { [b c]: 1 };", 'Expected `]` but found `Identifier` @9+1 "`]` expected"'],
      [
        "for await (const a of b) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await (x);",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await;",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) { c d }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @28+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "new.target;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; new.target;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "export {}; new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x);",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; await (x); new.target;",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await x; new.target;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await x;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "{ new.target; }",
        "Unexpected new.target expression @2+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "() => new.target;",
        "Unexpected new.target expression @6+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "{ await (x); new.target; } import.meta;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x), new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "f(await (x), new.target); import.meta;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target, await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; a; await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await; new.target; import.meta;", "Unexpected token @5+1"],
      ["x = await; new.target; import.meta;", "Unexpected token @9+1"],
      [
        "let await; new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await: a; new.target; import.meta;", "Unexpected token @5+1"],
      [
        "x = { await }; new.target; import.meta;",
        "Unexpected new.target expression @15+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); class A { m(): void; } import.meta;",
        "TS(2391) Function implementation is missing or not immediately following the declaration. @21+1",
      ],
      ["await (x); enum E { A = 'x', B } import.meta;", "Enum member must have initializer. @29+1"],
      [
        "let y: readonly number; await (x); import.meta;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "type A = typeof await; new.target; import.meta;",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "let a: typeof await; new.target; import.meta;",
        "Unexpected new.target expression @21+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "declare const a: typeof await; new.target; import.meta;",
        "Unexpected new.target expression @31+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["namespace N { await (x); } new.target; import.meta;", "The keyword 'await' is reserved @14+5"],
      ["enum E { A = await (x) } new.target; import.meta;", "The keyword 'await' is reserved @13+5"],
      [
        "await (x); declare function f() {} import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @34+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x); import a = require('a'); new.target;",
        "Unexpected new.target expression @36+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); declare module 'a' {} new.target;",
        "Unexpected new.target expression @33+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { a = new.target; } new.target; let zz; let zz;",
        "Unexpected new.target expression @28+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { static { new.target; } } new.target; let zz; let zz;",
        "Unexpected new.target expression @35+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "let y: readonly number; new.target; let zz; let zz;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f(a?: number, b: number) {} new.target; let zz; let zz;",
        "TS(1016) A required parameter cannot follow an optional parameter. @23+9",
        "Unexpected new.target expression @37+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { m(): void; } new.target; let zz; let zz;",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "enum E { A = 'x', B } new.target; let zz; let zz;",
        "Unexpected new.target expression @22+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "static function f() {} new.target; let zz; let zz;",
        "'static' modifier cannot be used here. @0+6 help: Allowed modifiers are: declare, async",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "abstract class A { abstract m() {} } new.target; let zz; let zz;",
        "TS(1245) Method 'm' cannot have an implementation because it is marked abstract. @28+1",
        "Unexpected new.target expression @37+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "interface A implements B {} new.target; let zz; let zz;",
        "TS(1176) Interface declaration cannot have 'implements' clause. @12+10",
        "Unexpected new.target expression @28+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { constructor(public a?, b) {} } new.target; let zz; let zz;",
        "TS(1016) A required parameter cannot follow an optional parameter. @33+1",
        "Unexpected new.target expression @41+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "declare function f() {} new.target; let zz; let zz;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      [
        "let a?: number; new.target; let zz; let zz;",
        "Optional declaration is not allowed here @5+1 help: Remove the `?`",
        "Unexpected new.target expression @16+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "let a!: number = 1; new.target; let zz; let zz;",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @5+1",
        "Unexpected new.target expression @20+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { declare a = 1; } new.target; let zz; let zz;",
        "TS(1039) Initializers are not allowed in ambient contexts. @22+1",
        "Unexpected new.target expression @27+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A<in T> {} function f<in T>() {} new.target; let zz; let zz;",
        "TS(1274) 'in' modifier can only appear on a type parameter of a class, interface or type alias. @28+2",
        "Unexpected new.target expression @39+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f(this) {} x = (this) => 1; new.target; let zz; let zz;",
        "TS(2730) An arrow function cannot have a `this` parameter. @25+4 help: Arrow function does not bind `this` and inherits `this` from the outer scope",
        "Unexpected new.target expression @37+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "type A = { readonly m(): void }; new.target; let zz; let zz;",
        "TS(1024) 'readonly' modifier can only appear on a property declaration or index signature. @11+8",
        "Unexpected new.target expression @33+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = <T>a; let y: readonly number; new.target; let zz; let zz;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @17+8",
        "Unexpected new.target expression @34+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "declare function f() {} a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      ["declare function f() {}", "TS(1183) An implementation cannot be declared in ambient contexts. @21+0"],
      ["declare function f() {}\na;", "TS(1183) An implementation cannot be declared in ambient contexts. @21+0"],
      ["declare function f() {};", "TS(1183) An implementation cannot be declared in ambient contexts. @21+0"],
      [
        "declare function f() {} declare function g() {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      [
        "declare namespace N { function f() {} a; }",
        "TS(1183) An implementation cannot be declared in ambient contexts. @35+0",
        "TS(1036) Statements are not allowed in ambient contexts. @38+2",
      ],
      [
        "declare namespace N { function f() {} }",
        "TS(1183) An implementation cannot be declared in ambient contexts. @35+0",
      ],
      [
        "declare class A { m() {} n() {} }",
        "TS(1183) An implementation cannot be declared in ambient contexts. @22+0",
        "TS(1183) An implementation cannot be declared in ambient contexts. @29+0",
      ],
      [
        "export declare function f() {} a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @30+0 help: Try inserting a semicolon here",
      ],
      [
        "declare function f(): void {} a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
      ],
      [
        "declare async function f() {} a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
      ],
      [
        "declare function* f() {} a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @24+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x); new.target; import a = require('a');",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; import type a = require('a');",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; declare global {}",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await!; new.target; import.meta;", "Unexpected token @6+1"],
      [
        "await as any; new.target; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await satisfies any; new.target; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @15+0 help: Try inserting a semicolon here",
      ],
      [
        "let a = await as any; new.target; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      [
        "declare namespace N { a; } await (x); import.meta;",
        "TS(1036) Statements are not allowed in ambient contexts. @22+2",
      ],
      [
        "declare namespace N { await (x); } import.meta;",
        "TS(1036) Statements are not allowed in ambient contexts. @22+10",
      ],
      [
        "declare namespace N { await (x); a; } import.meta;",
        "TS(1036) Statements are not allowed in ambient contexts. @22+10",
      ],
      [
        "declare namespace N { a; await (x); } import.meta;",
        "TS(1036) Statements are not allowed in ambient contexts. @22+2",
      ],
      ["await!; import.meta;", "Unexpected token @6+1"],
      [
        "await !x; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["await ![]; import.meta;", "Unexpected token @8+1"],
      [
        "await !!x; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await !{}; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["await !.a; import.meta;", "Unexpected token @7+1"],
      ["await!.a; import.meta;", "Unexpected token @6+1"],
      [
        "f(await !x); import.meta;",
        'Expected `,` or `)` but found `Identifier` @9+1 "`,` or `)` expected", 1+1 "Opened here"',
      ],
      ["f(await!); import.meta;", "Unexpected token @8+1"],
      ["f(await!, a); import.meta;", "Unexpected token @8+1"],
      [
        "await ! as any; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @10+0 help: Try inserting a semicolon here",
      ],
      ["await /k/; import.meta;", "Unexpected token @9+1"],
      ["await /k/.test(a); import.meta;", "Unexpected token @9+1"],
      ["await /=k/; import.meta;", "Unexpected token @10+1"],
      [
        "await <T>(x) => 1; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @12+0 help: Try inserting a semicolon here",
      ],
      [
        "await <T>x y; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @10+0 help: Try inserting a semicolon here",
      ],
      ["f(await /k/); import.meta;", "Unexpected token @11+1"],
      ["await /k/;", "Unexpected token @9+1"],
      [
        "function <T>() {} let y: readonly number;",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @25+8",
      ],
      ["declare function <T>;", 'Expected `(` but found `;` @20+1 "`(` expected"'],
      ["declare function ()\n{}", "TS(1183) An implementation cannot be declared in ambient contexts. @20+0"],
      ["d\\u0065clare function f();", "Keywords cannot contain escape characters @0+12"],
      ["t\\u0079pe A = 1;", "Keywords cannot contain escape characters @0+9"],
      ["int\\u0065rface A {}", "Keywords cannot contain escape characters @0+14"],
      ["n\\u0061mespace A {}", "Keywords cannot contain escape characters @0+14"],
      ["\\u0061bstract class A {}", "Keywords cannot contain escape characters @0+13"],
      ["class A { r\\u0065adonly a; }", "Keywords cannot contain escape characters @10+13"],
      ["class A { p\\u0075blic a; }", "Keywords cannot contain escape characters @10+11"],
      ["let a = b \\u0061s c;", "Keywords cannot contain escape characters @10+7"],
      ["let a: k\\u0065yof b;", "Keywords cannot contain escape characters @7+10"],
      ["f(await); g(await); export {};", "Unexpected token @17+1"],
      ["f(await); g(await); h(await); export {};", "Unexpected token @27+1"],
      ["await (x); await; export {};", "Unexpected token @16+1"],
      ["f(await); a; export {};", "Unexpected token @7+1"],
      ["f(await); new.target; g(await); export {};", "Unexpected token @29+1"],
      [
        "new.target; f(await); g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; f(await); g(await); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Unexpected token @29+1",
      ],
      [
        "new.target, f(await); g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target, f(await); new.target; g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["typeof await; function f() { await(x); } import.meta;", "The keyword 'await' is reserved @29+5"],
      ["await / x, class await {}; import.meta;", "Unterminated regular expression @6+34", "Unexpected token @6+34"],
      ["await / x; import.meta;", "Unterminated regular expression @6+18", "Unexpected token @6+18"],
      ["await / x\nimport.meta;", "Unterminated regular expression @6+4", "Unexpected token @6+17"],
      [
        "await / x / y; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "f(await); let a; let a; g(await (x)); export {};",
        'Identifier `a` has already been declared @14+1 "`a` has already been declared here", 21+1 "It can not be redeclared here"',
      ],
      [
        "f(await); g(await (x)); let a; let a; export {};",
        'Identifier `a` has already been declared @28+1 "`a` has already been declared here", 35+1 "It can not be redeclared here"',
      ],
    ],
    "d.ts": [
      ["const a: number = 1;", "TS(1039) Initializers are not allowed in ambient contexts. @18+1"],
      ["let a = 1;", "TS(1039) Initializers are not allowed in ambient contexts. @8+1"],
      ['export const a = 1, b: string = "x";', "TS(1039) Initializers are not allowed in ambient contexts. @32+3"],
      ["a;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      [";", "TS(1036) Statements are not allowed in ambient contexts. @0+1"],
      ["{}", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["if (1) {}", "TS(1036) Statements are not allowed in ambient contexts. @0+9"],
      ["label: a;", "TS(1036) Statements are not allowed in ambient contexts. @0+9"],
      ["debugger;", "TS(1036) Statements are not allowed in ambient contexts. @0+9"],
      [
        "declare namespace N { const a = 1; let b = 2; function f() {} ; class C { m() {} x = 1 } }",
        "TS(1039) Initializers are not allowed in ambient contexts. @43+1",
        "TS(1183) An implementation cannot be declared in ambient contexts. @59+0",
        "TS(1036) Statements are not allowed in ambient contexts. @62+1",
        "TS(1183) An implementation cannot be declared in ambient contexts. @78+0",
        "TS(1039) Initializers are not allowed in ambient contexts. @85+1",
      ],
      ["namespace N { a; }", "TS(1036) Statements are not allowed in ambient contexts. @14+2"],
      [
        'class A { x = 1; readonly y = 1; readonly z: number = 1; static s = 1; static readonly t = "a"; declare u = 1 }',
        "TS(1039) Initializers are not allowed in ambient contexts. @14+1",
        "TS(1039) Initializers are not allowed in ambient contexts. @54+1",
        "TS(1039) Initializers are not allowed in ambient contexts. @68+1",
        "TS(1039) Initializers are not allowed in ambient contexts. @108+1",
      ],
      ["using a: any;", "TS(1545) 'using' declarations are not allowed in ambient contexts. @6+1"],
      ["for (;;) {}", "TS(1036) Statements are not allowed in ambient contexts. @0+11"],
      ['"use strict"; a;', "TS(1036) Statements are not allowed in ambient contexts. @14+2"],
      ["let a!: number;", "TS(1255) A definite assignment assertion '!' is not permitted in this context. @5+1"],
      [
        "class A { set a(v = 1); set b(v): void; set c(v?) }",
        "A 'set' accessor cannot have an initializer. @15+7",
        "TS(1095) A 'set' accessor cannot have a return type annotation. @32+6",
        "TS(1051) A 'set' accessor cannot have an optional parameter. @46+2",
      ],
      ['declare module "m" { namespace N { a; } }', "TS(1036) Statements are not allowed in ambient contexts. @35+2"],
      ["interface A {};", "TS(1036) Statements are not allowed in ambient contexts. @14+1"],
      ["declare function f(): void;;", "TS(1036) Statements are not allowed in ambient contexts. @27+1"],
      [
        "namespace N { module 'a' {} }",
        "TS(2435) Ambient modules cannot be nested in other modules or namespaces. @14+13",
      ],
      [
        "function f<>() {}",
        "TS(1098) Type parameter list cannot be empty. @10+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @15+0",
      ],
      [
        "export function f<>() {}",
        "TS(1098) Type parameter list cannot be empty. @17+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @22+0",
      ],
      ["declare function f<>(): void;", "TS(1098) Type parameter list cannot be empty. @18+2"],
      [
        "(function <>() {});",
        "TS(1098) Type parameter list cannot be empty. @10+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+19",
      ],
      [
        "(function f<>() {});",
        "TS(1098) Type parameter list cannot be empty. @11+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+20",
      ],
      [
        "class A { m<>() {} }",
        "TS(1098) Type parameter list cannot be empty. @11+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @16+0",
      ],
      [
        "class A { static m<>() {} }",
        "TS(1098) Type parameter list cannot be empty. @18+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @23+0",
      ],
      [
        "class A { m<>(): void; m() {} }",
        "TS(1098) Type parameter list cannot be empty. @11+2",
        "TS(1183) An implementation cannot be declared in ambient contexts. @27+0",
      ],
      ["abstract class A { abstract m<>(): void }", "TS(1098) Type parameter list cannot be empty. @29+2"],
      ["const o = { m<>() {} };", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      [
        "(class <> {});",
        "TS(1098) Type parameter list cannot be empty. @7+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+14",
      ],
      [
        "(class A<> {});",
        "TS(1098) Type parameter list cannot be empty. @8+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+15",
      ],
      ["interface I<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type T<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["interface I { <>(): void }", "TS(1098) Type parameter list cannot be empty. @14+2"],
      ["interface I { new <>(): void }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["interface I { m<>(): void }", "TS(1098) Type parameter list cannot be empty. @15+2"],
      ["type F = <>() => void;", "TS(1098) Type parameter list cannot be empty. @9+2"],
      ["type F = new <>() => void;", "TS(1098) Type parameter list cannot be empty. @13+2"],
      [
        "f<>();",
        "TS(1099) Type argument list cannot be empty. @1+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+6",
      ],
      [
        "new A<>();",
        "TS(1099) Type argument list cannot be empty. @5+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+10",
      ],
      [
        "new A<>;",
        "TS(1099) Type argument list cannot be empty. @5+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+8",
      ],
      [
        "f<>``;",
        "TS(1099) Type argument list cannot be empty. @1+2",
        "TS(1036) Statements are not allowed in ambient contexts. @0+6",
      ],
      [
        "let x = f<>;",
        "TS(1099) Type argument list cannot be empty. @9+2",
        "TS(1039) Initializers are not allowed in ambient contexts. @8+3",
      ],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["let x: typeof f<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a").B<>;', "TS(1099) Type argument list cannot be empty. @20+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface I extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      [
        "function f< >() {}",
        "TS(1098) Type parameter list cannot be empty. @10+3",
        "TS(1183) An implementation cannot be declared in ambient contexts. @16+0",
      ],
      [
        "function f</**/>() {}",
        "TS(1098) Type parameter list cannot be empty. @10+6",
        "TS(1183) An implementation cannot be declared in ambient contexts. @19+0",
      ],
      ["let x: A< >;", "TS(1099) Type argument list cannot be empty. @8+3"],
      [
        "for (var a = 1 in {}) {}",
        "TS(1039) Initializers are not allowed in ambient contexts. @13+1",
        "TS(1036) Statements are not allowed in ambient contexts. @0+24",
      ],
      ["export = await;", "Unexpected token @14+1"],
      [
        "declare module 'a' { export = a; export const b: number; }",
        "TS(2309) An export assignment cannot be used in a module with other exported elements @21+11 help: If you want to use `export =`, remove other `export`s and put all of them to the right hand value of `export =`. If you want to use `export`s, remove `export =` statement.",
      ],
      [
        "'use strict'; await as any = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @22+0 help: Try inserting a semicolon here",
      ],
      [
        "a b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a; b c;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+2",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      [
        "{} b c;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+2",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      [
        "a\nb c;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+1",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      [
        "if (a) b; c d;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+9",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "a; b; c d;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+2",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["a; b;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["a; b; c;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["a; {} if (x) y;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["a; declare let z: 1; b;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      [
        "namespace N { a; b; } c; d;",
        "TS(1036) Statements are not allowed in ambient contexts. @14+2",
        "TS(1036) Statements are not allowed in ambient contexts. @22+2",
      ],
      [
        "a; b; c; d e;",
        "TS(1036) Statements are not allowed in ambient contexts. @0+2",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @10+0 help: Try inserting a semicolon here",
      ],
      ["(await as any) = 1;", 'Expected `,` or `)` but found `any` @10+3 "`,` or `)` expected", 0+1 "Opened here"'],
      [
        "(yield as any)++;",
        "A 'yield' expression is only allowed in a generator body. @1+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `any` @10+3 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      ["f(a b);", 'Expected `,` or `)` but found `Identifier` @4+1 "`,` or `)` expected", 1+1 "Opened here"'],
      ["[a b];", 'Expected `,` or `]` but found `Identifier` @3+1 "`,` or `]` expected", 0+1 "Opened here"'],
      ["a ? b;", 'Expected `:` but found `;` @5+1 "`:` expected", 2+1 "Conditional starts here"'],
      [
        "await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "function ();",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
      ],
      [
        "export function ();",
        "Expected function name @16+1 help: Function name is required in function declaration or named export",
      ],
      [
        "declare const a: 1; let y: readonly number; export {};",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @27+8",
      ],
      ["await (x);", "TS(1036) Statements are not allowed in ambient contexts. @0+10"],
      ["a; import.meta;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["a; export {};", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["a; await (x); import.meta;", "TS(1036) Statements are not allowed in ambient contexts. @0+2"],
      ["await x;", "TS(1036) Statements are not allowed in ambient contexts. @0+8"],
      ["await x; a;", "TS(1036) Statements are not allowed in ambient contexts. @0+8"],
      [
        "let y: readonly number; await (x); export {};",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @7+8",
      ],
      [
        "declare const a: typeof await; let y: readonly number; export {};",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @38+8",
      ],
      ["function f() { new.target; }", "TS(1183) An implementation cannot be declared in ambient contexts. @13+0"],
    ],
    "tsx": [
      ["function f<>() {}", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["export function f<>() {}", "TS(1098) Type parameter list cannot be empty. @17+2"],
      ["declare function f<>(): void;", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["(function <>() {});", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["(function f<>() {});", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { m<>() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { static m<>() {} }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["class A { m<>(): void; m() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["abstract class A { abstract m<>(): void }", "TS(1098) Type parameter list cannot be empty. @29+2"],
      ["const o = { m<>() {} };", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class <> {});", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class A<> {});", "TS(1098) Type parameter list cannot be empty. @8+2"],
      ["interface I<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type T<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["interface I { <>(): void }", "TS(1098) Type parameter list cannot be empty. @14+2"],
      ["interface I { new <>(): void }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["interface I { m<>(): void }", "TS(1098) Type parameter list cannot be empty. @15+2"],
      ["type F = <>() => void;", "TS(1098) Type parameter list cannot be empty. @9+2"],
      ["type F = new <>() => void;", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["f<>();", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["new A<>();", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["new A<>;", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["f<>``;", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["let x = f<>;", "TS(1099) Type argument list cannot be empty. @9+2"],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["let x: typeof f<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a").B<>;', "TS(1099) Type argument list cannot be empty. @20+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface I extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      ["function f< >() {}", "TS(1098) Type parameter list cannot be empty. @10+3"],
      ["function f</**/>() {}", "TS(1098) Type parameter list cannot be empty. @10+6"],
      ["let x: A< >;", "TS(1099) Type argument list cannot be empty. @8+3"],
      ["<T>a;", "Unexpected token @3+3"],
      ["<T>(a) => a;", "Unexpected token. Did you mean `{'>'}` or `&gt;`? @8+0"],
      ["<T>a}b;", "Unexpected token. Did you mean `{'}'}` or `&rbrace;`? @4+0"],
      ["<a.b-c />;", "Identifiers in JSX cannot contain hyphens @3+3 help: Remove the hyphen from the identifier"],
      [
        "<a.b-c />; let y: readonly number;",
        "Identifiers in JSX cannot contain hyphens @3+3 help: Remove the hyphen from the identifier",
      ],
      [
        "let zz; let zz; <a.b-c />;",
        "Identifiers in JSX cannot contain hyphens @19+3 help: Remove the hyphen from the identifier",
      ],
      ["<a-b.c-d />;", "Identifiers in JSX cannot contain hyphens @5+3 help: Remove the hyphen from the identifier"],
      [
        "<a.b-c></a.b-c>;",
        "Identifiers in JSX cannot contain hyphens @3+3 help: Remove the hyphen from the identifier",
      ],
      ["<a.b-c.d-e />;", "Identifiers in JSX cannot contain hyphens @3+3 help: Remove the hyphen from the identifier"],
      ["<a.b- />;", "Identifiers in JSX cannot contain hyphens @3+2 help: Remove the hyphen from the identifier"],
      ["<a:b.c />;", "Unexpected token @4+1"],
      ["<a-b:c.d />;", "Unexpected token @6+1"],
      ["<a b={} />;", "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+2"],
      [
        "<a b={} />; let y: readonly number;",
        "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+2",
        "TS(1354) 'readonly' type modifier is only permitted on array and tuple literal types. @19+8",
      ],
      ["<a b={/* c */} />;", "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+9"],
      [
        "<a b={} c={} />;",
        "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+2",
        "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @10+2",
      ],
      ["let zz; let zz; <a b={} />;", "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @21+2"],
      ["< />;", "Unexpected token @2+1"],
      ["await <a />; import.meta;", "Unexpected token @10+1"],
      [
        "await <T,>(x) => 1; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @13+0 help: Try inserting a semicolon here",
      ],
    ],
    "mts": [
      ["function f<>() {}", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["export function f<>() {}", "TS(1098) Type parameter list cannot be empty. @17+2"],
      ["declare function f<>(): void;", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["(function <>() {});", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["(function f<>() {});", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { m<>() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { static m<>() {} }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["class A { m<>(): void; m() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["abstract class A { abstract m<>(): void }", "TS(1098) Type parameter list cannot be empty. @29+2"],
      ["const o = { m<>() {} };", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class <> {});", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class A<> {});", "TS(1098) Type parameter list cannot be empty. @8+2"],
      ["interface I<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type T<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["interface I { <>(): void }", "TS(1098) Type parameter list cannot be empty. @14+2"],
      ["interface I { new <>(): void }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["interface I { m<>(): void }", "TS(1098) Type parameter list cannot be empty. @15+2"],
      ["type F = <>() => void;", "TS(1098) Type parameter list cannot be empty. @9+2"],
      ["type F = new <>() => void;", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["f<>();", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["new A<>();", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["new A<>;", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["f<>``;", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["let x = f<>;", "TS(1099) Type argument list cannot be empty. @9+2"],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["let x: typeof f<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a").B<>;', "TS(1099) Type argument list cannot be empty. @20+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface I extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      ["function f< >() {}", "TS(1098) Type parameter list cannot be empty. @10+3"],
      ["function f</**/>() {}", "TS(1098) Type parameter list cannot be empty. @10+6"],
      ["let x: A< >;", "TS(1099) Type argument list cannot be empty. @8+3"],
      [
        "<T>x;",
        "TS(7059) This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead. @0+4",
      ],
      [
        "<T>() => 1;",
        "TS(7060) This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint. @1+1",
      ],
      [
        "<const T>() => 1;",
        "TS(7060) This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint. @7+1",
      ],
      [
        "<T>(a: T) => a;",
        "TS(7060) This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint. @1+1",
      ],
      [
        "async <T>() => 1;",
        "TS(7060) This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint. @7+1",
      ],
      [
        'let x = <const>["a"];',
        "TS(7059) This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead. @8+12",
      ],
      ["for (var a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+9"],
      ["export = await;", "Unexpected token @14+1"],
      ["static as any = 1;", "The keyword 'static' is reserved @0+6"],
      ["namespace await {}", "The keyword 'await' is reserved @10+5"],
      ["let x: A<await>;", "The keyword 'await' is reserved @9+5"],
      ["class A implements await {}", "The keyword 'await' is reserved @19+5"],
      [
        "await (x); new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
    ],
    "cts": [
      ["function f<>() {}", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["export function f<>() {}", "TS(1098) Type parameter list cannot be empty. @17+2"],
      ["declare function f<>(): void;", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["(function <>() {});", "TS(1098) Type parameter list cannot be empty. @10+2"],
      ["(function f<>() {});", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { m<>() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["class A { static m<>() {} }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["class A { m<>(): void; m() {} }", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["abstract class A { abstract m<>(): void }", "TS(1098) Type parameter list cannot be empty. @29+2"],
      ["const o = { m<>() {} };", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["class A<> {}", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class <> {});", "TS(1098) Type parameter list cannot be empty. @7+2"],
      ["(class A<> {});", "TS(1098) Type parameter list cannot be empty. @8+2"],
      ["interface I<> {}", "TS(1098) Type parameter list cannot be empty. @11+2"],
      ["type T<> = 1;", "TS(1098) Type parameter list cannot be empty. @6+2"],
      ["interface I { <>(): void }", "TS(1098) Type parameter list cannot be empty. @14+2"],
      ["interface I { new <>(): void }", "TS(1098) Type parameter list cannot be empty. @18+2"],
      ["interface I { m<>(): void }", "TS(1098) Type parameter list cannot be empty. @15+2"],
      ["type F = <>() => void;", "TS(1098) Type parameter list cannot be empty. @9+2"],
      ["type F = new <>() => void;", "TS(1098) Type parameter list cannot be empty. @13+2"],
      ["f<>();", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["new A<>();", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["new A<>;", "TS(1099) Type argument list cannot be empty. @5+2"],
      ["f<>``;", "TS(1099) Type argument list cannot be empty. @1+2"],
      ["let x = f<>;", "TS(1099) Type argument list cannot be empty. @9+2"],
      ["let x: A<>;", "TS(1099) Type argument list cannot be empty. @8+2"],
      ["let x: typeof f<>;", "TS(1099) Type argument list cannot be empty. @15+2"],
      ['let x: import("a").B<>;', "TS(1099) Type argument list cannot be empty. @20+2"],
      ["class A extends B<> {}", "TS(1099) Type argument list cannot be empty. @17+2"],
      ["class A implements B<> {}", "TS(1099) Type argument list cannot be empty. @20+2"],
      ["interface I extends B<> {}", "TS(1099) Type argument list cannot be empty. @21+2"],
      ["function f< >() {}", "TS(1098) Type parameter list cannot be empty. @10+3"],
      ["function f</**/>() {}", "TS(1098) Type parameter list cannot be empty. @10+6"],
      ["let x: A< >;", "TS(1099) Type argument list cannot be empty. @8+3"],
      [
        "<T>x;",
        "TS(7059) This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead. @0+4",
      ],
      [
        "<T>() => 1;",
        "TS(7060) This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma or explicit constraint. @1+1",
      ],
      ["await /k/;", "Unexpected token @9+1"],
      [
        "await !k;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "await k;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await (k); await k;",
        "`await` is only allowed within async functions and at the top levels of modules @11+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        'import a from "a"; await k;',
        "`await` is only allowed within async functions and at the top levels of modules @19+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        'import a = require("a"); await k;',
        "`await` is only allowed within async functions and at the top levels of modules @25+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "export = a; await k;",
        "`await` is only allowed within async functions and at the top levels of modules @12+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ['import a from "a"; let b = ;', "Unexpected token @27+1"],
      [
        "namespace N { await k; }",
        "`await` is only allowed within async functions and at the top levels of modules @14+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await (x); new.target; import.meta;",
        "Unexpected import.meta expression @23+11 help: import.meta is only allowed in module code",
      ],
    ],
    "js": [
      [
        "let [...a,] = b;",
        "A rest parameter or binding pattern may not have a trailing comma. @9+1 help: Remove the trailing comma here",
      ],
      [
        "[...a,] = b;",
        "A rest parameter or binding pattern may not have a trailing comma. @5+1 help: Remove the trailing comma here",
      ],
      [
        "switch (a) { default: default: }",
        "TS(1113) A 'default' clause cannot appear more than once in a 'switch' statement. @13+8 \"First 'default' clause is here.\", 22+8 \"Another 'default' clause cannot appear here.\"",
      ],
      [
        "import.foo;",
        "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()` @0+10",
      ],
      [
        "a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a || b ?? c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a && b ?? c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? b && c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? b || c ?? d;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "a || b ?? c || d;",
        "Logical expressions and coalesce expressions cannot be mixed @0+16 help: Wrap either expression by parentheses",
      ],
      [
        "x = a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @4+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? (b) || c;",
        "Logical expressions and coalesce expressions cannot be mixed @0+13 help: Wrap either expression by parentheses",
      ],
      ["a?.`x`;", "Tagged template expressions are not permitted in an optional chain @3+3"],
      ["a?.b`x`;", "Tagged template expressions are not permitted in an optional chain @4+3"],
      ["a?.b.c`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["a?.()`x`;", "Tagged template expressions are not permitted in an optional chain @5+3"],
      ["a?.[b]`x`;", "Tagged template expressions are not permitted in an optional chain @6+3"],
      ["for (let a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+9"],
      ["for (var a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+9"],
      ["for (const a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+11"],
      ["for (let a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+9"],
      ["for (const a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["for (var [a] = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["for (var {a} = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @5+11"],
      ["'use strict'; for (var a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @19+9"],
      ["export {}; for (var a = 1 in {}) {}", "for-in loop variable declaration may not have an initializer @16+9"],
      ["for (let a, b of []) {}", "Only a single declaration is allowed in a `for...of` statement @5+8"],
      ["for (using a = 1 of []) {}", "for-of loop variable declaration may not have an initializer @5+11"],
      ["a\n=> 1;", "Line terminator not permitted before arrow @2+2 help: Remove the line break before here"],
      ["(a, b)\n=> 1;", "Line terminator not permitted before arrow @7+2 help: Remove the line break before here"],
      ["()\n=> 1;", "Line terminator not permitted before arrow @3+2 help: Remove the line break before here"],
      ["async a\n=> 1;", "Line terminator not permitted before arrow @8+2 help: Remove the line break before here"],
      ["async (a)\n=> 1;", "Line terminator not permitted before arrow @10+2 help: Remove the line break before here"],
      ["(a) /*\n*/ => 1;", "Line terminator not permitted before arrow @10+2 help: Remove the line break before here"],
      ["throw\n1;", 'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"'],
      [
        "throw /*\n*/ 1;",
        'Illegal newline after throw @0+5 "throw starts here", 12+1 "A newline is not expected here"',
      ],
      ["throw // c\n1;", 'Illegal newline after throw @0+5 "throw starts here", 11+1 "A newline is not expected here"'],
      ["import();", "import() requires a specifier. @0+8"],
      ["import(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @7+3"],
      ['import("a", ...b);', "TS(1325) Argument of dynamic import cannot be a spread element. @12+3"],
      [
        'import("a", "b", "c");',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+16",
      ],
      ['new import("a");', "Cannot use new with dynamic import @4+11 help: Wrap this with parenthesis"],
      ['new import("a")();', "Cannot use new with dynamic import @4+13 help: Wrap this with parenthesis"],
      ["import.defer();", "import() requires a specifier. @0+14"],
      [
        'import.defer("a", "b", "c");',
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+22",
      ],
      [
        "class A { static { return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
      ],
      [
        "class A { static { return 1; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
      ],
      [
        "class A { static { if (a) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @26+6",
      ],
      ["`\\01`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\1`;", "Bad escape sequence in untagged template literal @1+2"],
      ["`\\08`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\u`;", "Bad escape sequence in untagged template literal @1+2"],
      ["`\\u{110000}`;", "Bad escape sequence in untagged template literal @1+10"],
      ["`\\xg`;", "Bad escape sequence in untagged template literal @1+3"],
      ["`\\u{}`;", "Bad escape sequence in untagged template literal @1+4"],
      ["`${a}\\01`;", "Bad escape sequence in untagged template literal @5+3"],
      ["`\\01${a}`;", "Bad escape sequence in untagged template literal @1+3"],
      [
        "for (async of []) {}",
        "The left-hand side of a `for...of` statement may not be `async` @5+5 help: Did you mean to use a for await...of statement?",
      ],
      [
        "for await (async of []) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["for (let of []) {}", 'Expected `;` but found `[` @12+1 "`;` expected"'],
      ["for (let.a of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+5"],
      ['x = import<T>("a");', "Unexpected token @10+1"],
      ["for (let.a.b of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+7"],
      ["for (let().a of []) {}", "The left-hand side of a `for...of` statement may not start with `let` @5+7"],
      [
        "let zz; let zz; for (let.a of []) {}",
        "The left-hand side of a `for...of` statement may not start with `let` @21+5",
      ],
      [
        "class A { static { with (a) return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @28+6",
      ],
      [
        "class A { static { return; return; } }",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @19+6",
        "TS(18041) A 'return' statement cannot be used inside a class static block. @27+6",
      ],
      [
        "function f() { throw\n}",
        'Illegal newline after throw @15+5 "throw starts here", 21+1 "A newline is not expected here"',
        "Unexpected token @21+1",
      ],
      ['import("a",,);', "Unexpected token @11+1"],
      [
        "let [a];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let {a};",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "const [a];",
        "Missing initializer in destructuring declaration @6+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "var [a];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let [a], b;",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "let a, [b];",
        "Missing initializer in destructuring declaration @7+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "for (let [a];;) {}",
        "Missing initializer in destructuring declaration @9+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "export let [a];",
        "Missing initializer in destructuring declaration @11+3 help: Add an initializer (e.g. ` = undefined`) here",
      ],
      [
        "export @d default class {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export @d default class A {}",
        "'default' modifier cannot be used here. @10+7 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "@d export @e class A {}",
        "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'. @10+2",
      ],
      ["import(...a, b);", "TS(1325) Argument of dynamic import cannot be a spread element. @7+3"],
      ["import.defer(...a);", "TS(1325) Argument of dynamic import cannot be a spread element. @13+3"],
      [
        "let a: number = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let a: number;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "const a: number = 1;",
        "Missing initializer in const declaration @6+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "var a: string, b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let [a]: number[] = [];",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "let {a}: T = b;",
        "Missing initializer in destructuring declaration @4+3 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "let a!: number;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["function f(a: number) {}", 'Expected `,` or `)` but found `:` @12+1 "`,` or `)` expected", 10+1 "Opened here"'],
      [
        "function f(a?: number) {}",
        'Expected `,` or `)` but found `?` @12+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      ["function f(a?) {}", 'Expected `,` or `)` but found `?` @12+1 "`,` or `)` expected", 10+1 "Opened here"'],
      ["function f(a, b?) {}", 'Expected `,` or `)` but found `?` @15+1 "`,` or `)` expected", 10+1 "Opened here"'],
      ["function f(): void {}", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["function f<T>() {}", 'Expected `(` but found `<` @10+1 "`(` expected"'],
      ["function f<T>(a: T): T { return a; }", 'Expected `(` but found `<` @10+1 "`(` expected"'],
      ["function f(this: T) {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @11+4"],
      ["function f(this) {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @11+4"],
      [
        "function f(...a: number[]) {}",
        'Expected `,` or `)` but found `:` @15+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(a: number = 1) {}",
        'Expected `,` or `)` but found `:` @12+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      ["function f({a}: T) {}", 'Expected `,` or `)` but found `:` @14+1 "`,` or `)` expected", 10+1 "Opened here"'],
      ["function f();", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["function f(); function f() {}", "Expected function body @0+12 help: Add a function body (`{}`)."],
      [
        "function f(private a) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @11+7 help: No modifiers are allowed here.",
      ],
      [
        "function f(readonly a) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @11+8 help: No modifiers are allowed here.",
      ],
      ["(a: number) => a;", 'Expected `,` or `)` but found `:` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["(a?: number) => a;", 'Expected `,` or `)` but found `?` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["(a?) => a;", 'Expected `,` or `)` but found `?` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      [
        "(a): number => a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      ["<T,>(a) => a;", 'Expected `(` but found `<` @0+1 "`(` expected"'],
      [
        "async <T>(a) => a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @12+0 help: Try inserting a semicolon here",
      ],
      ["async (a: number) => a;", 'Expected `,` or `)` but found `:` @8+1 "`,` or `)` expected", 6+1 "Opened here"'],
      [
        "async (a): number => a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "let f = function (a: number) {};",
        'Expected `,` or `)` but found `:` @19+1 "`,` or `)` expected", 17+1 "Opened here"',
      ],
      ["let f = function <T>() {};", 'Expected `(` but found `<` @17+1 "`(` expected"'],
      ["let f = function (): void {};", 'Expected `{` but found `:` @19+1 "`{` expected"'],
      [
        "interface A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "interface A { a: number }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "interface A extends B {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "interface A<T> {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      ["export interface A {}", "Unexpected token @7+9"],
      [
        "interface\nA {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "type A = number;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      [
        "type A<T> = T;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      ["export type A = number;", "Unexpected token @7+4"],
      ["enum A {}", "Unexpected token @0+4"],
      ["enum A { a, b }", "Unexpected token @0+4"],
      ["const enum A {}", "Identifier expected. 'enum' is a reserved word that cannot be used here. @6+4"],
      ["export enum A {}", "Unexpected token @7+4"],
      ["export const enum A {}", "Identifier expected. 'enum' is a reserved word that cannot be used here. @13+4"],
      [
        "declare enum A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["enum;", "Unexpected token @0+4"],
      ["a as b;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+6"],
      ["a as const;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+10"],
      [
        "a as any as b;",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+8",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+13",
      ],
      ["(a as b);", "TS(8016) Type assertion expressions can only be used in TypeScript files. @1+6"],
      ["let x = a as b;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @8+6"],
      ["f(a as b);", "TS(8016) Type assertion expressions can only be used in TypeScript files. @2+6"],
      ["[a as b];", "TS(8016) Type assertion expressions can only be used in TypeScript files. @1+6"],
      ["a satisfies b;", "TS(8037) Type satisfaction expressions can only be used in TypeScript files. @0+13"],
      ["let x = a satisfies b;", "TS(8037) Type satisfaction expressions can only be used in TypeScript files. @8+13"],
      ["f(a satisfies b);", "TS(8037) Type satisfaction expressions can only be used in TypeScript files. @2+13"],
      [
        "a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a!.b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a!();",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a![0];",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "let x = a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      ["f<T>();", "Empty parenthesized expression @4+2"],
      ["new F<T>();", "Empty parenthesized expression @8+2"],
      ["new F<T>;", "Unexpected token @8+1"],
      ["f<T>;", "Unexpected token @4+1"],
      ["a.b<T>();", "Empty parenthesized expression @6+2"],
      ["a?.b<T>();", "Empty parenthesized expression @7+2"],
      ["a?.<T>();", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      [
        "declare let a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare const a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare var a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare function f();",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare function f(): void;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        'declare module "a" {}',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        'declare module "a";',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare module A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare namespace A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare global {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare interface A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare type A = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["export declare let a;", "Unexpected token @7+7"],
      ["export declare const a;", "Unexpected token @7+7"],
      ["export declare function f();", "Unexpected token @7+7"],
      ["export declare class A {}", "Unexpected token @7+7"],
      [
        "abstract class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      ["export abstract class A {}", "Unexpected token @7+8"],
      [
        "class A { abstract m(); }",
        "TS(8009) The 'abstract' modifier can only be used in TypeScript files. @10+8",
        "Expected function body @20+2 help: Add a function body (`{}`).",
      ],
      ["class A { abstract a; }", "TS(8009) The 'abstract' modifier can only be used in TypeScript files. @10+8"],
      [
        "class A { abstract m() {} }",
        "TS(8009) The 'abstract' modifier can only be used in TypeScript files. @10+8",
        "TS(1245) Method 'm' cannot have an implementation because it is marked abstract. @19+1",
      ],
      [
        "namespace A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "namespace A.B {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "module A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        'module "a" {}',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["export namespace A {}", "Unexpected token @7+9"],
      [
        "namespace\nA {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "global {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["class A<T> {}", 'Expected `{` but found `<` @7+1 "`{` expected"'],
      ["class A extends B<T> {}", "TS(8011) Type arguments can only be used in TypeScript files. @17+3"],
      ["class A implements B {}", "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10"],
      [
        "class A extends B implements C {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @18+10",
      ],
      ["let x = class<T> {};", 'Expected `{` but found `<` @13+1 "`{` expected"'],
      ["let x = class A<T> {};", 'Expected `{` but found `<` @15+1 "`{` expected"'],
      ["let x = class implements B {};", "TS(8005) 'implements' clauses can only be used in TypeScript files. @14+10"],
      ["class A { a: number; }", 'Expected `;` but found `:` @11+1 "`;` expected"'],
      ["class A { a: number = 1; }", 'Expected `;` but found `:` @11+1 "`;` expected"'],
      ["class A { a?: number; }", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      ["class A { a!: number; }", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      [
        "class A { a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @11+1",
      ],
      ["class A { private a; }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      ["class A { private a = 1; }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      ["class A { public a; }", "TS(8009) The 'public' modifier can only be used in TypeScript files. @10+6"],
      ["class A { protected a; }", "TS(8009) The 'protected' modifier can only be used in TypeScript files. @10+9"],
      ["class A { readonly a; }", "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @10+8"],
      ["class A { readonly a = 1; }", "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @10+8"],
      ["class A { declare a; }", "TS(8009) The 'declare' modifier can only be used in TypeScript files. @10+7"],
      ["class A { override a; }", "TS(8009) The 'override' modifier can only be used in TypeScript files. @10+8"],
      ["class A { override m() {} }", "TS(8009) The 'override' modifier can only be used in TypeScript files. @10+8"],
      ["class A { private m() {} }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      ["class A { public m() {} }", "TS(8009) The 'public' modifier can only be used in TypeScript files. @10+6"],
      [
        "class A { public static m() {} }",
        "TS(8009) The 'public' modifier can only be used in TypeScript files. @10+6",
      ],
      [
        "class A { static readonly a = 1; }",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @17+8",
      ],
      ["class A { private static a; }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      [
        "class A { private constructor() {} }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
      ],
      ["class A { m(): void {} }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["class A { m<T>() {} }", 'Expected `(` but found `<` @11+1 "`(` expected"'],
      [
        "class A { m(a: number) {} }",
        'Expected `,` or `)` but found `:` @13+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      ["class A { m(a?) {} }", 'Expected `,` or `)` but found `?` @13+1 "`,` or `)` expected", 11+1 "Opened here"'],
      ["class A { m(); }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["class A { m(); m() {} }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      [
        "class A { constructor(private a) {} }",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @22+7 help: No modifiers are allowed here.",
      ],
      [
        "class A { constructor(public a) {} }",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @22+6 help: No modifiers are allowed here.",
      ],
      [
        "class A { constructor(readonly a) {} }",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @22+8 help: No modifiers are allowed here.",
      ],
      ["class A { constructor(); }", "Expected function body @21+2 help: Add a function body (`{}`)."],
      ["class A { [k: string]: number; }", "Unexpected token @12+1"],
      ["class A { static [k: string]: number; }", "Unexpected token @19+1"],
      ["class A { get a(): number { return 1; } }", "Expected function body @15+2 help: Add a function body (`{}`)."],
      [
        "class A { set a(v: number) {} }",
        'Expected `,` or `)` but found `:` @17+1 "`,` or `)` expected", 15+1 "Opened here"',
      ],
      [
        "class A { accessor a: number; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @20+0 help: Try inserting a semicolon here",
      ],
      ["class A { static a: number; }", 'Expected `;` but found `:` @18+1 "`;` expected"'],
      ["class A { #a: number; }", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      ["class A { private #a; }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      [
        "class A { in a; }",
        "TS(8009) The 'in' modifier can only be used in TypeScript files. @10+2",
        "TS(1274) 'in' modifier can only appear on a type parameter of a class, interface or type alias. @10+2",
      ],
      [
        "class A { out a; }",
        "TS(8009) The 'out' modifier can only be used in TypeScript files. @10+3",
        "TS(1274) 'out' modifier can only appear on a type parameter of a class, interface or type alias. @10+3",
      ],
      [
        "class A { const a; }",
        "TS(8009) The 'const' modifier can only be used in TypeScript files. @10+5",
        "TS(1248) A class member cannot have the 'const' keyword. @10+5 help: Did you mean `readonly`?",
      ],
      ["class A { export a; }", "TS(1031) 'export' modifier cannot appear on class elements of this kind. @10+6"],
      ["class A { async a; }", "'async' modifier cannot be used here. @10+5"],
      ['import type A from "a";', 'Expected `from` but found `Identifier` @12+1 "`from` expected"'],
      ['import type { A } from "a";', 'Expected `from` but found `{` @12+1 "`from` expected"'],
      ['import type * as A from "a";', 'Expected `from` but found `*` @12+1 "`from` expected"'],
      [
        'import { type A } from "a";',
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import { type A as B } from "a";',
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      ['import { type as } from "a";', "Unexpected token @17+1"],
      [
        'import { type as as as } from "a";',
        'Expected `,` or `}` but found `as` @20+2 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import a = require("a");',
        "TS(8002) 'import ... =' can only be used in TypeScript files. @0+24 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      [
        "import a = b.c;",
        "TS(8002) 'import ... =' can only be used in TypeScript files. @0+15 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      ['import type a = require("a");', 'Expected `from` but found `Identifier` @12+1 "`from` expected"'],
      [
        'export import a = require("a");',
        "TS(8002) 'import ... =' can only be used in TypeScript files. @7+24 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      [
        "export import a = b.c;",
        "TS(8002) 'import ... =' can only be used in TypeScript files. @7+15 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      ["export type { A };", "Unexpected token @7+4"],
      ['export type { A } from "a";', "Unexpected token @7+4"],
      ['export type * from "a";', "Unexpected token @7+4"],
      ['export type * as A from "a";', "Unexpected token @7+4"],
      [
        "export { type A };",
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'export { type A } from "a";',
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        "export { type A as B };",
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      ["export = a;", "Unexpected token @7+1"],
      ["export as namespace A;", "Unexpected token @7+2"],
      ["let o = { m(): void {} };", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["let o = { m<T>() {} };", 'Expected `(` but found `<` @11+1 "`(` expected"'],
      [
        "let o = { m(a: number) {} };",
        'Expected `,` or `)` but found `:` @13+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      ["let o = { m?() {} };", 'Expected `,` or `}` but found `?` @11+1 "`,` or `}` expected", 8+1 "Opened here"'],
      ["let o = { a?: 1 };", 'Expected `,` or `}` but found `?` @11+1 "`,` or `}` expected", 8+1 "Opened here"'],
      ["let o = { a!: 1 };", 'Expected `,` or `}` but found `!` @11+1 "`,` or `}` expected", 8+1 "Opened here"'],
      ["let o = { get a(): number { return 1; } };", "Expected function body @15+2 help: Add a function body (`{}`)."],
      [
        "let o = { private a: 1 };",
        "'private' modifier cannot be used here. @10+7 help: No modifiers are allowed here.",
      ],
      [
        "let o = { readonly a: 1 };",
        "'readonly' modifier cannot be used here. @10+8 help: No modifiers are allowed here.",
      ],
      ["let o = { async m<T>() {} };", 'Expected `(` but found `<` @17+1 "`(` expected"'],
      ["try {} catch (e: unknown) {}", 'Expected `)` but found `:` @15+1 "`)` expected"'],
      ["try {} catch (e: any) {}", 'Expected `)` but found `:` @15+1 "`)` expected"'],
      ["for (let a: number of []) {}", 'Expected `;` but found `:` @10+1 "`;` expected"'],
      ["for (const a: number in {}) {}", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      ["for (let a: number = 0;;) {}", 'Expected `;` but found `:` @10+1 "`;` expected"'],
      [
        "let x: typeof a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: A.B;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: A<B>;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: { a: 1 };",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: () => void;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: [a, b];",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        'let x: "a";',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: a | b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let x: a[];",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["function f(a): a is string {}", "Expected function body @0+13 help: Add a function body (`{}`)."],
      ["function f(a): asserts a {}", "Expected function body @0+13 help: Add a function body (`{}`)."],
      ["function* f(): T {}", "Expected function body @0+13 help: Add a function body (`{}`)."],
      ["async function f(): Promise<void> {}", "Expected function body @0+18 help: Add a function body (`{}`)."],
      ["async function f<T>() {}", 'Expected `(` but found `<` @16+1 "`(` expected"'],
      ["export default function f(): void {}", "Expected function body @15+12 help: Add a function body (`{}`)."],
      ["export default function <T>() {}", 'Expected `(` but found `<` @24+1 "`(` expected"'],
      ["export default class<T> {}", 'Expected `{` but found `<` @20+1 "`{` expected"'],
      [
        "export function f(a: number) {}",
        'Expected `,` or `)` but found `:` @19+1 "`,` or `)` expected", 17+1 "Opened here"',
      ],
      [
        "export const a: number = 1;",
        "Missing initializer in const declaration @13+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @14+0 help: Try inserting a semicolon here",
      ],
      ["export class A<T> {}", 'Expected `{` but found `<` @14+1 "`{` expected"'],
      ["export class A implements B {}", "TS(8005) 'implements' clauses can only be used in TypeScript files. @15+10"],
      ["@d class A { @d a: number; }", 'Expected `;` but found `:` @17+1 "`;` expected"'],
      ["class A { m(@d a) {} }", "Decorators are not valid here. @12+2"],
      ["class A { constructor(@d a) {} }", "Decorators are not valid here. @22+2"],
      ["function f(@d a) {}", "Decorators are not valid here. @11+2"],
      [
        "accessor a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "unique symbol;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "keyof a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "using a: T = b;",
        "Using declarations must have an initializer. @6+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; let a: number = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; interface A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @25+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; class A { private a; } a ?? b || c;",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @26+7",
        "Logical expressions and coalesce expressions cannot be mixed @39+11 help: Wrap either expression by parentheses",
      ],
      [
        "let zz; let zz; a ?? b || c; class A { private a; }",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @39+7",
      ],
      [
        "let zz; let zz; a ?? b || c; let a: number;",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @34+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; a ?? b || c; abstract class A {}",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @37+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; a ?? b || c; declare let x;",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @36+0 help: Try inserting a semicolon here",
      ],
      [
        "let zz; let zz; a ?? b || c; function f(a?) {}",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        'Expected `,` or `)` but found `?` @41+1 "`,` or `)` expected", 39+1 "Opened here"',
      ],
      [
        "let zz; let zz; a ?? b || c; enum A {}",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Unexpected token @29+4",
      ],
      [
        "let zz; let zz; a ?? b || c; a as b;",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @29+6",
      ],
      [
        "let zz; let zz; a ?? b || c; f<T>();",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Empty parenthesized expression @33+2",
      ],
      [
        "let zz; let zz; a ?? b || c; class A { constructor(private a) {} }",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @51+7 help: No modifiers are allowed here.",
      ],
      [
        "let zz; let zz; a ?? b || c; class A implements B {}",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @37+10",
      ],
      [
        'let zz; let zz; a ?? b || c; import type A from "a";',
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        'Expected `from` but found `Identifier` @41+1 "`from` expected"',
      ],
      [
        "let zz; let zz; a ?? b || c; export = a;",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "Unexpected token @36+1",
      ],
      [
        'let zz; let zz; a ?? b || c; import a = require("a");',
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
        "TS(8002) 'import ... =' can only be used in TypeScript files. @29+24 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      [
        "throw\n;",
        'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"',
        "Unexpected token @6+1",
      ],
      [
        "throw\n",
        'Illegal newline after throw @0+5 "throw starts here", 7+0 "A newline is not expected here"',
        "Unexpected token @7+0",
      ],
      [
        "throw\nvar a;",
        'Illegal newline after throw @0+5 "throw starts here", 6+3 "A newline is not expected here"',
        "Unexpected token @6+3",
      ],
      [
        "throw\nif (a) b;",
        'Illegal newline after throw @0+5 "throw starts here", 6+2 "A newline is not expected here"',
        "Unexpected token @6+2",
      ],
      ['import<T>("a");', 'Expected `from` but found `<` @6+1 "`from` expected"'],
      ["function f(); a ?? b || c;", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["class A { m(); } a ?? b || c;", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["class A { m(); n(); }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["class A { m(): void {} } a ?? b || c;", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["function f(): void {} a ?? b || c;", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["let o = { m(); };", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["let o = { m() };", "Expected function body @11+2 help: Add a function body (`{}`)."],
      [
        "class A { a!; } a ?? b || c;",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @11+1",
        "Logical expressions and coalesce expressions cannot be mixed @16+11 help: Wrap either expression by parentheses",
      ],
      [
        "let zz; let zz; class A { a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @27+1",
      ],
      [
        "class A { a! = 1; }",
        "TS(1263) Declarations with initializers cannot also have definite assignment assertions. @11+1",
      ],
      [
        "class A { static a!; }",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @18+1",
      ],
      ["class A { a?: number; b: string; }", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      ["class A { get a?() { return 1; } }", 'Expected `(` but found `?` @15+1 "`(` expected"'],
      ["class A { constructor?() {} }", 'Expected `(` but found `?` @21+1 "`(` expected"'],
      [
        "class A { accessor a?; }",
        "TS(1276) An 'accessor' property cannot be declared optional. @20+1 help: Remove this `?`",
      ],
      ["f(a!);", 'Expected `,` or `)` but found `!` @3+1 "`,` or `)` expected", 1+1 "Opened here"'],
      ["(a!);", 'Expected `,` or `)` but found `!` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["[a!];", 'Expected `,` or `]` but found `!` @2+1 "`,` or `]` expected", 0+1 "Opened here"'],
      ["let o = { a: b! };", 'Expected `,` or `}` but found `!` @14+1 "`,` or `}` expected", 8+1 "Opened here"'],
      ["if (a!) {}", 'Expected `)` but found `!` @5+1 "`)` expected", 3+1 "Opened here"'],
      [
        "a! + b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "a!\n;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "x = a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["f(a!, b);", 'Expected `,` or `)` but found `!` @3+1 "`,` or `)` expected", 1+1 "Opened here"'],
      [
        "a!!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @1+0 help: Try inserting a semicolon here",
      ],
      [
        "return a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "function f() { return a!; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      [
        "() => a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["a ? b! : c;", 'Expected `:` but found `!` @5+1 "`:` expected", 2+1 "Conditional starts here"'],
      ["for (a! of b) {}", 'Expected `;` but found `!` @6+1 "`;` expected"'],
      [
        "function f(private readonly a) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @11+7 help: No modifiers are allowed here.",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @19+8 help: No modifiers are allowed here.",
      ],
      [
        "class A { constructor(private readonly a, public b) {} }",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @22+7 help: No modifiers are allowed here.",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @30+8 help: No modifiers are allowed here.",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @42+6 help: No modifiers are allowed here.",
      ],
      [
        "class A { constructor(@d private a) {} }",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @25+7 help: No modifiers are allowed here.",
        "Decorators are not valid here. @22+2",
      ],
      [
        "class A { constructor(private @d a) {} }",
        'Expected `,` or `)` but found `@` @30+1 "`,` or `)` expected", 21+1 "Opened here"',
      ],
      [
        "function f(@d @e a, @g b) {}",
        "Decorators are not valid here. @11+2",
        "Decorators are not valid here. @14+2",
        "Decorators are not valid here. @20+2",
      ],
      ["let zz; let zz; function f(@d a) {}", "Decorators are not valid here. @27+2"],
      [
        "let zz; let zz; function f(private a) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @27+7 help: No modifiers are allowed here.",
      ],
      [
        "let zz; let zz; class A { private a; }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @26+7",
      ],
      ["let zz; let zz; a as b;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @16+6"],
      [
        "let zz; let zz; class A implements B {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @24+10",
      ],
      [
        "let zz; let zz; class A extends B<T> {}",
        "TS(8011) Type arguments can only be used in TypeScript files. @33+3",
      ],
      [
        'let zz; let zz; import a = require("a");',
        "TS(8002) 'import ... =' can only be used in TypeScript files. @16+24 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      [
        "function f(private a: number) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @11+7 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `:` @20+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "function f(private a?) {}",
        "TS(8012) Parameter modifiers can only be used in TypeScript files. @11+7 help: No modifiers are allowed here.",
        'Expected `,` or `)` but found `?` @20+1 "`,` or `)` expected", 10+1 "Opened here"',
      ],
      [
        "class A { private readonly a; }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @18+8",
      ],
      [
        "class A { private static readonly a; }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @25+8",
      ],
      [
        "class A { private private a; }",
        "TS(1028) Accessibility modifier already seen. @18+7 help: Remove the duplicate modifier.",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @18+7",
      ],
      [
        "class A { readonly private a; }",
        "TS(1029) 'private' modifier must precede 'readonly' modifier. @19+7",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @10+8",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @19+7",
      ],
      [
        "class A { static private a; }",
        "TS(1029) 'private' modifier must precede 'static' modifier. @17+7",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @17+7",
      ],
      [
        "class A { declare readonly a; }",
        "TS(8009) The 'declare' modifier can only be used in TypeScript files. @10+7",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @18+8",
      ],
      [
        "class A { private a: number; }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
        'Expected `;` but found `:` @19+1 "`;` expected"',
      ],
      [
        "class A { private m(): void {} }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
        "Expected function body @19+2 help: Add a function body (`{}`).",
      ],
      [
        "class A { private get a() { return 1; } }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
      ],
      [
        "class A { private async m() {} }",
        "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7",
      ],
      ["class A { private *m() {} }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      ["class A { private [a]; }", "TS(8009) The 'private' modifier can only be used in TypeScript files. @10+7"],
      ["class A { private static {} }", "TS(1184) Modifiers cannot appear here. @10+7"],
      [
        "class A { abstract a = 1; }",
        "TS(8009) The 'abstract' modifier can only be used in TypeScript files. @10+8",
        "TS(1267) Property 'a' cannot have an initializer because it is marked abstract. @19+1",
      ],
      [
        "abstract class A { abstract m(); }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      ["class A { static async a; }", "'async' modifier cannot be used here. @17+5"],
      [
        "class A { async static a; }",
        "TS(1029) 'static' modifier must precede 'async' modifier. @16+6",
        "'async' modifier cannot be used here. @10+5",
      ],
      ["class A { async static m() {} }", "TS(1029) 'static' modifier must precede 'async' modifier. @16+6"],
      ["class A { accessor static a; }", "TS(1029) 'static' modifier must precede 'accessor' modifier. @19+6"],
      [
        "class A { accessor accessor a; }",
        "TS(1030) 'accessor' modifier already seen. @19+8 help: Remove the duplicate modifier.",
      ],
      [
        "class A { accessor m() {} }",
        "TS(1275) 'accessor' modifier can only appear on a property declaration. @10+8 help: Allowed modifiers are: private, protected, public, static, abstract, override, async",
      ],
      ["class A { async get a() { return 1; } }", "'async' modifier cannot be used here. @10+5"],
      ["class A { async constructor() {} }", "Constructor can't be an async method @16+11"],
      ["class A { export m() {} }", "TS(1031) 'export' modifier cannot appear on class elements of this kind. @10+6"],
      [
        "class A extends B<T> implements C {}",
        "TS(8011) Type arguments can only be used in TypeScript files. @17+3",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @21+10",
      ],
      ["class A extends B<T, U> {}", "TS(8011) Type arguments can only be used in TypeScript files. @17+6"],
      ["class A extends B.C<T> {}", "TS(8011) Type arguments can only be used in TypeScript files. @19+3"],
      ["class A extends f()<T> {}", "TS(8011) Type arguments can only be used in TypeScript files. @19+3"],
      ["class A implements B, C {}", "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10"],
      ["class A implements B<T> {}", "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10"],
      [
        "class A implements {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10",
        "Unexpected token @19+1",
      ],
      [
        "class A implements B implements C {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10",
        "TS(1175) 'implements' clause already seen @8+10, 21+10 help: Merge the two 'implements' clauses into one by a ','",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @21+10",
      ],
      [
        "class A implements B extends C {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10",
        "TS(1173) 'extends' clause must precede 'implements' clause @8+10 \"'implements' clause found here\", 21+7 \"'extends' clause found here\" help: Move the 'extends' clause before the 'implements' clause",
      ],
      [
        "class A extends B, C {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      [
        "class A extends B, C, D {}",
        "TS(1174) Classes can only extend a single class. @19+1 help: Remove the extra base class or use interfaces for multiple inheritance",
        "TS(1174) Classes can only extend a single class. @22+1 help: Remove the extra base class or use interfaces for multiple inheritance",
      ],
      ["class A extends B extends C {}", "TS(1172) 'extends' clause already seen @18+7"],
      ["class A extends {}", 'Expected `{` but found `EOF` @19+0 "`{` expected"'],
      ["let o = { static a: 1 };", "'static' modifier cannot be used here. @10+6 help: No modifiers are allowed here."],
      ["let o = { async a: 1 };", "'async' modifier cannot be used here. @10+5 help: No modifiers are allowed here."],
      [
        "let o = { public m() {} };",
        "'public' modifier cannot be used here. @10+6 help: Only 'async' modifier is allowed here.",
      ],
      [
        "let o = { async get a() { return 1; } };",
        "'async' modifier cannot be used here. @10+5 help: No modifiers are allowed here.",
      ],
      [
        "let o = { static m() {} };",
        "'static' modifier cannot be used here. @10+6 help: Only 'async' modifier is allowed here.",
      ],
      ["let o = { declare a };", "'declare' modifier cannot be used here. @10+7 help: No modifiers are allowed here."],
      [
        "let o = { abstract m() {} };",
        "'abstract' modifier cannot be used here. @10+8 help: Only 'async' modifier is allowed here.",
      ],
      [
        "let o = { async async m() {} };",
        "TS(1030) 'async' modifier already seen. @16+5 help: Remove the duplicate modifier.",
      ],
      ["({ async get a(){} });", "'async' modifier cannot be used here. @3+5 help: No modifiers are allowed here."],
      ["function f(a, ...b, c){}", "A rest parameter must be last in a parameter list @14+4"],
      ["(...a, b) => 1;", "A rest parameter must be last in a parameter list @1+4"],
      ["function f(...a = []){}", "A rest parameter cannot have an initializer. @14+6"],
      [
        "function f(...a,){}",
        "A rest parameter or binding pattern may not have a trailing comma. @15+1 help: Remove the trailing comma here",
      ],
      [
        "(...a,) => 1;",
        "A rest parameter or binding pattern may not have a trailing comma. @5+1 help: Remove the trailing comma here",
      ],
      ["(...a = []) => 1;", "A rest parameter cannot have an initializer. @4+6"],
      ["class A { m(...a, b) {} }", "A rest parameter must be last in a parameter list @12+4"],
      [
        "let o = { m(...a,) {} };",
        "A rest parameter or binding pattern may not have a trailing comma. @16+1 help: Remove the trailing comma here",
      ],
      ["function f(...[a] = []) {}", "A rest parameter cannot have an initializer. @14+8"],
      ["function f(...a, ...b) {}", "A rest parameter must be last in a parameter list @11+4"],
      ["let zz; let zz; function f(...a = []){}", "A rest parameter cannot have an initializer. @30+6"],
      [
        "let zz; let zz; function f(...a,){}",
        "A rest parameter or binding pattern may not have a trailing comma. @31+1 help: Remove the trailing comma here",
      ],
      ["class A { set a(...v) {} }", "A 'set' accessor cannot have rest parameter. @16+4"],
      ["{ import a from 'a'; }", "'import statement' declaration can only be used at the top level of a module @2+6"],
      [
        "function f(){ export {}; }",
        "'export statement' declaration can only be used at the top level of a module @14+6",
      ],
      ["if (1) export {};", "'export statement' declaration can only be used at the top level of a module @7+6"],
      ["{ export const a = 1; }", "'export statement' declaration can only be used at the top level of a module @2+6"],
      ["{ export default 1; }", "'export statement' declaration can only be used at the top level of a module @2+6"],
      ['{ export * from "a"; }', "'export statement' declaration can only be used at the top level of a module @2+6"],
      ['{ import "a"; }', "'import statement' declaration can only be used at the top level of a module @2+6"],
      [
        'if (1) import a from "a";',
        "'import statement' declaration can only be used at the top level of a module @7+6",
      ],
      [
        'function f() { import a from "a"; }',
        "'import statement' declaration can only be used at the top level of a module @15+6",
      ],
      ["() => { export {}; };", "'export statement' declaration can only be used at the top level of a module @8+6"],
      [
        'class A { static { import a from "a"; } }',
        "'import statement' declaration can only be used at the top level of a module @19+6",
      ],
      [
        "let zz; let zz; { import a from 'a'; }",
        "'import statement' declaration can only be used at the top level of a module @18+6",
      ],
      [
        "{ import a from 'a'; } a ?? b || c;",
        "'import statement' declaration can only be used at the top level of a module @2+6",
        "Logical expressions and coalesce expressions cannot be mixed @23+11 help: Wrap either expression by parentheses",
      ],
      ['a: import b from "b";', "'import statement' declaration can only be used at the top level of a module @3+6"],
      ["while (1) export {};", "'export statement' declaration can only be used at the top level of a module @10+6"],
      ["export async class A {}", "Unexpected token @7+5"],
      [
        "export export class A {}",
        "TS(1030) 'export' modifier already seen. @7+6 help: Remove the duplicate modifier.",
      ],
      ["export static class A {}", "Unexpected token @7+6"],
      [
        "export default declare class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @22+0 help: Try inserting a semicolon here",
      ],
      [
        "export default static class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      [
        "export default async class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @20+0 help: Try inserting a semicolon here",
      ],
      [
        "declare export class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["export public class A {}", "Unexpected token @7+6"],
      ["export readonly a;", "Unexpected token @7+8"],
      ["export accessor a;", "Unexpected token @7+8"],
      [
        "public class A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "static function f() {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "static let a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      [
        "readonly let a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "private function f() {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare const enum A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["export declare const enum A {}", "Unexpected token @7+7"],
      ["export default enum A {}", "Unexpected token @15+4"],
      [
        "export default type A = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @19+0 help: Try inserting a semicolon here",
      ],
      [
        "export default namespace A {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @24+0 help: Try inserting a semicolon here",
      ],
      [
        "export default abstract class A { abstract m(); }",
        "TS(8009) The 'abstract' modifier can only be used in TypeScript files. @34+8",
        "Expected function body @44+2 help: Add a function body (`{}`).",
      ],
      ["export default abstract class A<T> {}", 'Expected `{` but found `<` @31+1 "`{` expected"'],
      ["@d function f() {}", "Unexpected token @3+8"],
      ["@d let a;", "Unexpected token @3+3"],
      ["@d export function f() {}", "Decorators are not valid here. @0+2"],
      ["@d export default function f() {}", "Decorators are not valid here. @0+2"],
      ["@d export const a = 1;", "Decorators are not valid here. @0+2"],
      ['@d import a from "a";', "Unexpected token @3+6"],
      ["@d export default 1;", "Decorators are not valid here. @0+2"],
      ["export @d function f() {}", 'Expected `{` but found `(` @20+1 "`{` expected"'],
      ["export @d const a = 1;", 'Expected `{` but found `=` @18+1 "`{` expected"'],
      ["export @d default function f() {}", 'Expected `{` but found `(` @28+1 "`{` expected"'],
      ["class A { @d static {} }", "Decorators are not valid here. @10+2"],
      ["class A { @d [k: string]: number; }", "Decorators are not valid here. @10+2", "Unexpected token @15+1"],
      [
        "class A { get a(v) {} }",
        "A 'get' accessor must not have any formal parameters. @15+3 help: Remove these parameters here",
      ],
      [
        "class A { set a() {} }",
        "TS(1049) A 'set' accessor must have exactly one parameter. @15+2 help: Add a parameter here",
      ],
      ["class A { constructor(...a, b) {} }", "A rest parameter must be last in a parameter list @22+4"],
      ["class A { get a<T>() { return 1; } }", 'Expected `(` but found `<` @15+1 "`(` expected"'],
      [
        "declare foo;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "declare foo bar;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["export default @d function f() {}", "Decorators are not valid here. @15+2"],
      ["@d @e export function f() {}", "Decorators are not valid here. @0+2", "Decorators are not valid here. @3+2"],
      [
        "@d export function f() {} a ?? b || c;",
        "Decorators are not valid here. @0+2",
        "Logical expressions and coalesce expressions cannot be mixed @26+11 help: Wrap either expression by parentheses",
      ],
      ["let zz; let zz; @d export function f() {}", "Decorators are not valid here. @16+2"],
      ["@d async function f() {}", "Unexpected token @9+8"],
      [
        "@d static class A {}",
        "'static' modifier cannot be used here. @3+6 help: Allowed modifiers are: declare, abstract",
      ],
      ["@d export abstract class A {}", "Decorators are not valid here. @0+2", "Unexpected token @10+8"],
      ["@d export declare class A {}", "Decorators are not valid here. @0+2", "Unexpected token @10+7"],
      [
        "export @d static class A {}",
        "'static' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
      ],
      ["export @d let a;", 'Expected `{` but found `;` @15+1 "`{` expected"'],
      ["export @d async function f() {}", 'Expected `{` but found `(` @26+1 "`{` expected"'],
      ["();", "Empty parenthesized expression @0+2"],
      ["a > ();", "Empty parenthesized expression @4+2"],
      ["if () {}", "Unexpected token @4+1"],
      ["function f<>() {}", 'Expected `(` but found `<` @10+1 "`(` expected"'],
      ["class A<> {}", 'Expected `{` but found `<` @7+1 "`{` expected"'],
      ["class A { m<>() {} }", 'Expected `(` but found `<` @11+1 "`(` expected"'],
      ["enum A {} a ?? b || c;", "Unexpected token @0+4"],
      [
        "a ?? b || c; enum;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
        "Unexpected token @13+4",
      ],
      ["export enum;", "Unexpected token @7+4"],
      ["x = enum;", "Unexpected token @4+4"],
      ["enum = 1;", "Unexpected token @0+4"],
      ["let enum;", "Identifier expected. 'enum' is a reserved word that cannot be used here. @4+4"],
      [
        "interface A {} a ?? b || c;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      ["export = a; a ?? b || c;", "Unexpected token @7+1"],
      [
        "type A = 1; a ?? b || c;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      ['import type A from "a"; a ?? b || c;', 'Expected `from` but found `Identifier` @12+1 "`from` expected"'],
      [
        'import { type A } from "a"; a ?? b || c;',
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import { a, type B } from "a";',
        'Expected `,` or `}` but found `Identifier` @17+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import { type "a" as b } from "a";',
        'Expected `,` or `}` but found `string` @14+3 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import { type default as b } from "a";',
        'Expected `,` or `}` but found `default` @14+7 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        'import { type a, b } from "a";',
        'Expected `,` or `}` but found `Identifier` @14+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      [
        "export { a, type B };",
        'Expected `,` or `}` but found `Identifier` @17+1 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      ["export { type as };", "Unexpected token @17+1"],
      ["export { type as as };", "Export 'type' is not defined @9+4"],
      [
        "export { type as as as };",
        'Expected `,` or `}` but found `as` @20+2 "`,` or `}` expected", 7+1 "Opened here"',
      ],
      ['import type from from "a";', "Unexpected token @17+4"],
      ['import type a, { b } from "a";', 'Expected `from` but found `Identifier` @12+1 "`from` expected"'],
      ["export type A<T> = T;", "Unexpected token @7+4"],
      ["export type;", "Unexpected token @7+4"],
      ["export type = 1;", "Unexpected token @7+4"],
      ["function f(this, a) {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @11+4"],
      ["function f(a, this) {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @14+4"],
      [
        "(this) => 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["class A { m(this) {} }", "Identifier expected. 'this' is a reserved word that cannot be used here. @12+4"],
      [
        "let a!;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let a! = 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "var a!: T, b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "let a, b!: T;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "const a!: T = 1;",
        "Missing initializer in const declaration @6+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "namespace A { export const a = 1; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "module A.B {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["export module A {}", "Unexpected token @7+6"],
      ['export module "a" {}', "Unexpected token @7+6"],
      ['export declare module "a" {}', "Unexpected token @7+7"],
      ["export declare global {}", "Unexpected token @7+7"],
      ["export global {}", "Unexpected token @7+6"],
      ["export as namespace A; a ?? b || c;", "Unexpected token @7+2"],
      ["let f = async function <T>() {};", 'Expected `(` but found `<` @23+1 "`(` expected"'],
      ["let f = async function (): T {};", 'Expected `{` but found `:` @25+1 "`{` expected"'],
      ["let f = function* (): T {};", 'Expected `{` but found `:` @20+1 "`{` expected"'],
      ["let o = { async m(): T {} };", "Expected function body @17+2 help: Add a function body (`{}`)."],
      ["let o = { *m(): T {} };", "Expected function body @12+2 help: Add a function body (`{}`)."],
      ["let o = { set a(v): void {} };", "Expected function body @15+3 help: Add a function body (`{}`)."],
      ["class A { constructor(): void {} }", "Expected function body @21+2 help: Add a function body (`{}`)."],
      ["class A { static m(): void {} }", "Expected function body @18+2 help: Add a function body (`{}`)."],
      ["class A { async *m(): T {} }", "Expected function body @18+2 help: Add a function body (`{}`)."],
      ["class A { #m(): T {} }", "Expected function body @12+2 help: Add a function body (`{}`)."],
      ["class A { [a](): T {} }", "Expected function body @13+2 help: Add a function body (`{}`)."],
      ["export async function f(): T {}", "Expected function body @7+18 help: Add a function body (`{}`)."],
      ["export default async function (): T {}", "Expected function body @15+17 help: Add a function body (`{}`)."],
      ["export default function (): T {}", "Expected function body @15+11 help: Add a function body (`{}`)."],
      ["export function f();", "Expected function body @7+12 help: Add a function body (`{}`)."],
      ["export default function f();", "Expected function body @15+12 help: Add a function body (`{}`)."],
      ["export default function ();", "Expected function body @15+11 help: Add a function body (`{}`)."],
      ["async function f();", "Expected function body @0+18 help: Add a function body (`{}`)."],
      ["function* f();", "Expected function body @0+13 help: Add a function body (`{}`)."],
      ["function f(): void;", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["function f()\nfoo();", "Expected function body @0+12 help: Add a function body (`{}`)."],
      ["class A { m()\n n() {} }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["class A { get a(); }", "Expected function body @15+2 help: Add a function body (`{}`)."],
      ["class A { static m(); }", "Expected function body @18+2 help: Add a function body (`{}`)."],
      ["class A { async m(); }", "Expected function body @17+2 help: Add a function body (`{}`)."],
      ["class A { m(): void; }", "Expected function body @11+2 help: Add a function body (`{}`)."],
      ["(a, b: T) => a;", 'Expected `,` or `)` but found `:` @5+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["({a}: T) => a;", 'Expected `,` or `)` but found `:` @4+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["([a]: T) => a;", 'Expected `,` or `)` but found `:` @4+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["(...a: T[]) => a;", 'Expected `,` or `)` but found `:` @5+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["async (a?: T) => a;", 'Expected `,` or `)` but found `?` @8+1 "`,` or `)` expected", 6+1 "Opened here"'],
      ["(): T => a;", "Empty parenthesized expression @0+2"],
      ["(a: T): U => a;", 'Expected `,` or `)` but found `:` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      ["f((a: T) => a);", 'Expected `,` or `)` but found `:` @4+1 "`,` or `)` expected", 2+1 "Opened here"'],
      [
        "x = (a): T => a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["f((a): T => a);", 'Expected `,` or `)` but found `:` @5+1 "`,` or `)` expected", 1+1 "Opened here"'],
      ["[(a): T => a];", 'Expected `,` or `]` but found `:` @4+1 "`,` or `]` expected", 0+1 "Opened here"'],
      ["for (var a: T;;) {}", 'Expected `;` but found `:` @10+1 "`;` expected"'],
      ["for (var a: T, b;;) {}", 'Expected `;` but found `:` @10+1 "`;` expected"'],
      ["for (using a: T of b) {}", 'Expected `;` but found `:` @12+1 "`;` expected"'],
      ["try {} catch ({a}: T) {}", 'Expected `)` but found `:` @17+1 "`)` expected"'],
      [
        "let { a }: T = b, c;",
        "Missing initializer in destructuring declaration @4+5 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "export let a: T;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @12+0 help: Try inserting a semicolon here",
      ],
      [
        "export var a: T = 1, b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @12+0 help: Try inserting a semicolon here",
      ],
      [
        "class A { static accessor a: T; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @27+0 help: Try inserting a semicolon here",
      ],
      ["class A { a: T\n b; }", 'Expected `;` but found `:` @11+1 "`;` expected"'],
      ['class A { "a": T; }', 'Expected `;` but found `:` @13+1 "`;` expected"'],
      ["class A { [a]: T; }", 'Expected `;` but found `:` @13+1 "`;` expected"'],
      ["class A { 1: T; }", 'Expected `;` but found `:` @11+1 "`;` expected"'],
      ["class A { a: T = 1 }", 'Expected `;` but found `:` @11+1 "`;` expected"'],
      [
        "class A { readonly a: T; }",
        "TS(8009) The 'readonly' modifier can only be used in TypeScript files. @10+8",
        'Expected `;` but found `:` @20+1 "`;` expected"',
      ],
      [
        "x = a as b as c;",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @4+6",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @4+11",
      ],
      ["x = (a as b).c;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @5+6"],
      [
        "f(a as b, c as d);",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @2+6",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @10+6",
      ],
      ["a as b + 1;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+6"],
      ["a + b as c;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+10"],
      [
        "a as const as b;",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+10",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+15",
      ],
      [
        "a satisfies b as c;",
        "TS(8037) Type satisfaction expressions can only be used in TypeScript files. @0+13",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+18",
      ],
      ["a as\nb;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+6"],
      [
        "a\nas b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @4+0 help: Try inserting a semicolon here",
      ],
      ["(a as b) = 1;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @1+6"],
      ["for (a as b of c) {}", "TS(8016) Type assertion expressions can only be used in TypeScript files. @5+6"],
      ["let { a = b as c } = d;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @10+6"],
      ["x = <a>b</a> as c;", "TS(8016) Type assertion expressions can only be used in TypeScript files. @4+13"],
      ["<T>(a) => a;", "Unexpected token. Did you mean `{'>'}` or `&gt;`? @8+0"],
      ["<T>a;", "Unexpected token @3+3"],
      ["let x = <T>a;", "Unexpected token @11+3"],
      [
        "let x = a ? (b): c => d : e;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      ["let a = <const>b;", "Unexpected token @15+3"],
      ["`${a!}`;", 'Expected `}` but found `!` @4+1 "`}` expected"'],
      ["(@d a) => 1;", "Unexpected token @4+1"],
      ["class A { static static a; }", 'Expected `;` but found `Identifier` @24+1 "`;` expected"'],
      [
        "class A extends B<> {}",
        "TS(1099) Type argument list cannot be empty. @17+2",
        "TS(8011) Type arguments can only be used in TypeScript files. @17+2",
      ],
      [
        "export default interface A { a: number }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @30+0 help: Try inserting a semicolon here",
      ],
      ["export default interface A<T> {}", 'Expected `{` but found `<` @26+1 "`{` expected"'],
      ["@d;", "Unexpected token @2+1"],
      ["@d a;", "Unexpected token @3+1"],
      ["export @d default 1;", 'Expected `{` but found `;` @19+1 "`{` expected"'],
      ["class A { @d; }", "Unexpected token @12+1"],
      ["<>() => 1;", "Unexpected token. Did you mean `{'>'}` or `&gt;`? @6+0"],
      ['import type "a";', 'Expected `from` but found `string` @12+3 "`from` expected"'],
      ["import type;", 'Expected `from` but found `;` @11+1 "`from` expected"'],
      ["(a = 1, b?: T) => a;", "Unexpected token @10+1"],
      [
        "x = a ? (b): T => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @19+0 help: Try inserting a semicolon here",
      ],
      [
        "await using a: T = b;",
        "Using declarations must have an initializer. @12+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @13+0 help: Try inserting a semicolon here",
      ],
      ["<T>", "Unexpected token @3+1"],
      ["<T>a", "Unexpected token @3+2"],
      ["<T>{a}", "Unexpected token @6+1"],
      ["<T>{a} b", "Unexpected token @6+3"],
      ["<T><U>a", "Unexpected token @6+2"],
      ["<T><U></U>a;", "Unexpected token @10+3"],
      ["<T>a</U>;", 'Expected corresponding JSX closing tag for \'T\'. @6+1 "Expected `</T>`", 1+1 "Opened here"'],
      ["<T>a<", "Unexpected token @6+0"],
      ["<T>a</", "Unexpected token @7+0"],
      ["<T>a</T", 'Expected `>` but found `EOF` @8+0 "`>` expected"'],
      ["x = <T>a; b; c;", "Unexpected token @7+9"],
      ["<T.U>a;", "Unexpected token @5+3"],
      ["<>a;", "Unexpected token @2+3"],
      ['<T a="b">c;', "Unexpected token @9+3"],
      [
        "<T />a;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["f(<T>a);", "Unexpected token @5+4"],
      ["<T>(a) => a;\nb > c;", "Unexpected token. Did you mean `{'>'}` or `&gt;`? @8+0"],
      ["<T>(a) => { return a; };", "Unexpected token. Did you mean `{'>'}` or `&gt;`? @8+0"],
      ["<T>a}b;", "Unexpected token. Did you mean `{'}'}` or `&rbrace;`? @4+0"],
      ["(a, b?) => 1;", "Unexpected token @6+1"],
      ["(a, b? = 1) => 1;", "Unexpected token @7+1"],
      ["(a, b?, c) => 1;", "Unexpected token @6+1"],
      ["({a}?: T) => 1;", "Unexpected token @5+1"],
      ["([a]?) => 1;", "Unexpected token @5+1"],
      ["(a = 1, b?) => 1;", "Unexpected token @10+1"],
      ["async (a, b?) => 1;", "Unexpected token @12+1"],
      ["async (a, b?: T) => 1;", "Unexpected token @12+1"],
      ["async ({a}?: T) => 1;", "Unexpected token @11+1"],
      ["async (a = 1, b: T) => 1;", 'Expected `,` or `)` but found `:` @15+1 "`,` or `)` expected", 6+1 "Opened here"'],
      ["(a?, b?) => 1;", 'Expected `,` or `)` but found `?` @2+1 "`,` or `)` expected", 0+1 "Opened here"'],
      [
        "(a, b): T => 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["(this, a?) => 1;", "Unexpected token @9+1"],
      [
        "(a, this) => 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      ["f((a, b?) => 1);", "Unexpected token @8+1"],
      [
        "x = a ? (b, c): T => d : e;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @22+0 help: Try inserting a semicolon here",
      ],
      [
        "x = a ? (b): T => c : d ? e : f;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @19+0 help: Try inserting a semicolon here",
      ],
      ["f(a ? (b): T => c : d);", 'Expected `,` or `)` but found `:` @18+1 "`,` or `)` expected", 1+1 "Opened here"'],
      ["x = a ? (): T => c : d;", "Empty parenthesized expression @8+2"],
      [
        "x = a ? (b: U): T => c : d;",
        'Expected `,` or `)` but found `:` @10+1 "`,` or `)` expected", 8+1 "Opened here"',
      ],
      [
        "x = a ? async (b): T => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @25+0 help: Try inserting a semicolon here",
      ],
      [
        "class A { default default a; }",
        "TS(1030) 'default' modifier already seen. @18+7 help: Remove the duplicate modifier.",
      ],
      [
        "class A extends B<> implements C {}",
        "TS(1099) Type argument list cannot be empty. @17+2",
        "TS(8011) Type arguments can only be used in TypeScript files. @17+2",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @20+10",
      ],
      [
        "class A extends B< > {}",
        "TS(1099) Type argument list cannot be empty. @17+3",
        "TS(8011) Type arguments can only be used in TypeScript files. @17+3",
      ],
      [
        "class A implements B<> {}",
        "TS(8005) 'implements' clauses can only be used in TypeScript files. @8+10",
        "TS(1099) Type argument list cannot be empty. @20+2",
      ],
      [
        "let x = class extends B<> {};",
        "TS(1099) Type argument list cannot be empty. @23+2",
        "TS(8011) Type arguments can only be used in TypeScript files. @23+2",
      ],
      ["class A { static constructor; }", "Classes can't have a field named 'constructor' @17+11"],
      ["class A { static constructor = 1; }", "Classes can't have a field named 'constructor' @17+11"],
      ["class A { constructor; }", 'Expected `(` but found `;` @21+1 "`(` expected"'],
      [
        "export @d export class A {}",
        "'export' modifier cannot be used here. @10+6 help: Allowed modifiers are: declare, abstract",
      ],
      [
        "export using a = b;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { a }` as a separate statement to export the declaration",
      ],
      [
        "export default interface A { a b }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @30+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A { a?: T }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @31+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A { m(a: T) }",
        'Expected `,` or `)` but found `:` @32+1 "`,` or `)` expected", 30+1 "Opened here"',
      ],
      ["export default interface A { m<T>() }", 'Expected `(` but found `<` @30+1 "`(` expected"'],
      ["export default interface A { [k: string]: T }", "Unexpected token @31+1"],
      [
        "export default interface A { [k]: T }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @32+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A { readonly a: T }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @39+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A { set a(v: T) }",
        'Expected `,` or `)` but found `:` @36+1 "`,` or `)` expected", 34+1 "Opened here"',
      ],
      [
        'export default interface A { "a": T }',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @32+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A { a; b: T }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @33+0 help: Try inserting a semicolon here",
      ],
      [
        "export default interface A extends f() {}",
        "TS(2499) An interface can only extend an identifier/qualified-name with optional type arguments. @35+3",
      ],
      ["export default interface A<T> extends B {}", 'Expected `{` but found `<` @26+1 "`{` expected"'],
      ["export default interface {}", "Unexpected token @25+1"],
      [
        "export default interface A {} a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @30+11 help: Wrap either expression by parentheses",
      ],
      ["<a.b-c />;", "Identifiers in JSX cannot contain hyphens @3+3 help: Remove the hyphen from the identifier"],
      ["<a b={} />;", "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+2"],
      [
        "<a b={} />; a ?? b || c;",
        "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @5+2",
        "Logical expressions and coalesce expressions cannot be mixed @12+11 help: Wrap either expression by parentheses",
      ],
      [
        "for await (const a: T of b) {}",
        'Expected `;` but found `:` @18+1 "`;` expected"',
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["try {} catch (e?) {}", 'Expected `)` but found `?` @15+1 "`)` expected"'],
      ["x = a ? (b): T[] => c : d;", "Unexpected token @15+1"],
      [
        "export default interface A extends B<T> {}",
        "TS(8011) Type arguments can only be used in TypeScript files. @36+3",
      ],
      [
        "export default interface\nA {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @26+0 help: Try inserting a semicolon here",
      ],
      [
        "export using {a} = b;",
        "Using declarations cannot be exported directly. @7+7 help: Remove the `export` here and add `export { { }` as a separate statement to export the declaration",
      ],
      ["x = a ? (b): T[][] => c : d;", "Unexpected token @15+1"],
      [
        "x = a ? (b): T.U => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      ["x = a ? (b): T<U> => c : d;", "Unexpected token @18+2"],
      [
        "x = a ? (b): [T] => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      [
        "x = a ? (b): {} => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @15+0 help: Try inserting a semicolon here",
      ],
      [
        "x = a ? (b): () => T => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @25+0 help: Try inserting a semicolon here",
      ],
      [
        "x = a ? (b): T | U => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @18+0 help: Try inserting a semicolon here",
      ],
      [
        'x = a ? (b): "a" => c : d;',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      ["x = a ? (b): void => c : d;", "Unexpected token @18+2"],
      [
        "x = a ? (b): typeof T => c : d;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      ["export default interface\nA\n{}", "The keyword 'interface' is reserved @15+9"],
      [
        "export default interface\nA extends B {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @26+0 help: Try inserting a semicolon here",
      ],
      ["export default interface\nA;", "The keyword 'interface' is reserved @15+9"],
      [
        "export default interface A extends B<T>, C<U> {}",
        "TS(8011) Type arguments can only be used in TypeScript files. @36+3",
        "TS(8011) Type arguments can only be used in TypeScript files. @42+3",
      ],
      [
        "export default interface A extends B<> {}",
        "TS(1099) Type argument list cannot be empty. @36+2",
        "TS(8011) Type arguments can only be used in TypeScript files. @36+2",
      ],
      [
        "export default interface A extends B.C<T> {}",
        "TS(8011) Type arguments can only be used in TypeScript files. @38+3",
      ],
      ["let x = 1;\nconst", "Unexpected token @17+0"],
      ["export var", "Unexpected token @11+0"],
      ["for (const of a);", 'Expected `;` but found `Identifier` @14+1 "`;` expected"'],
      ["class extends A {}", "A class name is required. @0+5"],
      ["x = {a?: 1}", 'Expected `,` or `}` but found `?` @6+1 "`,` or `}` expected", 4+1 "Opened here"'],
      ["x = {async a}", "'async' modifier cannot be used here. @5+5 help: No modifiers are allowed here."],
      ["class A { async a }", "'async' modifier cannot be used here. @10+5"],
      ["try {} catch (a = 1) {}", 'Expected `)` but found `=` @16+1 "`)` expected"'],
      [
        "let a!",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        'declare module "a"',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      ["export as namespace a", "Unexpected token @7+2"],
      ["for (let of a);", 'Expected `;` but found `Identifier` @12+1 "`;` expected"'],
      ["for (var of a);", 'Expected `;` but found `Identifier` @12+1 "`;` expected"'],
      ["for (const of);", 'Expected `;` but found `)` @13+1 "`;` expected"'],
      ["export default function f<T extends string>(a: {}): T {}", 'Expected `(` but found `<` @25+1 "`(` expected"'],
      ["export default function f<T>(): Promise<T> {}", 'Expected `(` but found `<` @25+1 "`(` expected"'],
      [
        "function g() {\n  function init(config: {}): void {}\n}",
        'Expected `,` or `)` but found `:` @37+1 "`,` or `)` expected", 30+1 "Opened here"',
      ],
      [
        "function V0({v1, v2}: V3<{v1: any, v2: V4}>): V12.V11 {}",
        'Expected `,` or `)` but found `:` @20+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      [
        "function V0({v1}: V2<{v1?: V3}>): V2b.V2a {}",
        'Expected `,` or `)` but found `:` @16+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      ["class A { m<T>(a: T): T {} }", 'Expected `(` but found `<` @11+1 "`(` expected"'],
      [
        "class A { m(a: T): T {} }",
        'Expected `,` or `)` but found `:` @13+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      [
        "let o = { m(a: T): T {} };",
        'Expected `,` or `)` but found `:` @13+1 "`,` or `)` expected", 11+1 "Opened here"',
      ],
      [
        "let f = function (a: T): T {};",
        'Expected `,` or `)` but found `:` @19+1 "`,` or `)` expected", 17+1 "Opened here"',
      ],
      ["let f = function <T>(): T {};", 'Expected `(` but found `<` @17+1 "`(` expected"'],
      ["function f(a?): T {}", 'Expected `,` or `)` but found `?` @12+1 "`,` or `)` expected", 10+1 "Opened here"'],
      ["function f(this: T): U {}", "Identifier expected. 'this' is a reserved word that cannot be used here. @11+4"],
      ["0k0;", "Invalid characters after number @1+1"],
      ["00k0;", "Invalid characters after number @2+1"],
      ["000000k000;", "Invalid characters after number @6+1"],
      ["1k;", "Invalid characters after number @1+1"],
      ["x = 000k0;", "Invalid characters after number @7+1"],
      ["0k", "Invalid characters after number @1+1"],
      ["09k;", "Invalid characters after number @2+1"],
      ["08.5k;", "Invalid characters after number @4+1"],
      ["0.5k;", "Invalid characters after number @3+1"],
      ["1e3k;", "Invalid characters after number @3+1"],
      ["0x1k;", "Invalid characters after number @3+1"],
      ["0b1k;", "Invalid characters after number @3+1"],
      ["0o1k;", "Invalid characters after number @3+1"],
      ["1nk;", "Invalid characters after number @2+1"],
      ["1_0k;", "Invalid characters after number @3+1"],
      ['"use strict"; 000k;', "Invalid characters after number @17+1"],
      [
        "00 k;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @2+0 help: Try inserting a semicolon here",
      ],
      [
        "007.5;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @3+0 help: Try inserting a semicolon here",
      ],
      ["007n;", "Invalid characters after number @3+1"],
      ["007e1;", "Invalid characters after number @3+1"],
      ["007_1;", "Invalid characters after number @3+1"],
      ["class {}", "A class name is required. @0+5"],
      [
        "class {} a ?? b || c;",
        "Logical expressions and coalesce expressions cannot be mixed @9+11 help: Wrap either expression by parentheses",
      ],
      [
        "a ?? b || c; class {}",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      [
        "let zz; let zz; class {}",
        'Identifier `zz` has already been declared @4+2 "`zz` has already been declared here", 12+2 "It can not be redeclared here"',
        "A class name is required. @16+5",
      ],
      ["export class {}", "A class name is required. @7+5"],
      ["export class extends A {}", "A class name is required. @7+5"],
      ["{ class {} }", "A class name is required. @2+5"],
      ["function f() { class {} }", "A class name is required. @15+5"],
      [
        "if (a) class {}",
        "Invalid class declaration @7+6 help: Classes can only be declared at top level or inside a block",
      ],
      ["@d class {}", "A class name is required. @0+5"],
      ["class { m(): void {} }", "Expected function body @9+2 help: Add a function body (`{}`)."],
      ["class {} let a = ;", "Unexpected token @17+1"],
      ["class implements A {}", "TS(8005) 'implements' clauses can only be used in TypeScript files. @6+10"],
      [
        "(yield a b);",
        "A 'yield' expression is only allowed in a generator body. @1+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        'Expected `,` or `)` but found `Identifier` @9+1 "`,` or `)` expected", 0+1 "Opened here"',
      ],
      [
        "let a?;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "class A { a?! }",
        "A property cannot be both optional and definite. @11+2 help: Remove either the `?` or the `!`",
        "TS(1264) Declarations with definite assignment assertions must also have type annotations. @12+1",
      ],
      ["import {", 'Expected `}` but found `EOF` @9+0 "`}` expected"'],
      ["import { a", 'Expected `}` but found `EOF` @11+0 "`}` expected"'],
      ["import { a,", 'Expected `}` but found `EOF` @12+0 "`}` expected"'],
      ["export {", 'Expected `}` but found `EOF` @9+0 "`}` expected"'],
      ["import a, {", 'Expected `}` but found `EOF` @12+0 "`}` expected"'],
      ["import {} from", "Unexpected token @15+0"],
      ["function enum() {}", 'Expected `Identifier` but found `enum` @9+4 "`Identifier` expected"'],
      ["function* enum() {}", 'Expected `Identifier` but found `enum` @10+4 "`Identifier` expected"'],
      ["async function enum() {}", 'Expected `Identifier` but found `enum` @15+4 "`Identifier` expected"'],
      ["x = function enum() {};", 'Expected `(` but found `enum` @13+4 "`(` expected"'],
      ["function if() {}", 'Expected `Identifier` but found `if` @9+2 "`Identifier` expected"'],
      ["export function enum() {}", 'Expected `Identifier` but found `enum` @16+4 "`Identifier` expected"'],
      ["export default function enum() {}", 'Expected `(` but found `enum` @24+4 "`(` expected"'],
      ["import a from b;", "Unexpected token @14+1"],
      ["import a from", "Unexpected token @14+0"],
      ["export * from b;", "Unexpected token @14+1"],
      ["export { a } from b;", "Unexpected token @18+1"],
      ["import { a } from 1;", "Unexpected token @18+1"],
      ["a?.<T>;", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      ["a?.<;", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      ["a?.1;", 'Expected `:` but found `;` @4+1 "`:` expected", 1+1 "Conditional starts here"'],
      ["a?.;", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      ["a?.<T>(); b", "Identifier expected after '?.' @1+2 help: Add an identifier after '?.'"],
      ["let \\u12 = 1;", "Invalid Unicode escape sequence @5+3"],
      ["var \\u12 = 1;", "Invalid Unicode escape sequence @5+3"],
      ["x = \\u12;", "Invalid Unicode escape sequence @5+3"],
      ["let a\\u12 = 1;", "Invalid Unicode escape sequence @6+3"],
      ["let \\u{zz} = 1;", "Invalid Unicode escape sequence @5+2", "Unexpected token @9+1"],
      ["let a,\nfunction f() {}", "Identifier expected. 'function' is a reserved word that cannot be used here. @7+8"],
      ["let @ = 1;", "Unexpected token @4+1"],
      ["let 1;", "Unexpected token @4+1"],
      ["await; import.meta;", "Unexpected token @5+1"],
      ["await.y; import.meta;", "Unexpected token @5+1"],
      ["await = 1; import.meta;", "Unexpected token @6+1"],
      [
        "await / x / g; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      ["{ await(); } import.meta;", "Empty parenthesized expression @7+2"],
      ["{ class A extends await {} } import.meta;", "Cannot use `await` as an identifier in an async context @18+5"],
      ["function w() { await (x); } import.meta;", "The keyword 'await' is reserved @15+5"],
      ["const w = () => await (x); import.meta;", "The keyword 'await' is reserved @16+5"],
      ["var await; import.meta;", "The keyword 'await' is reserved @4+5"],
      ["x = { await }; import.meta;", "The keyword 'await' is reserved @6+5"],
      ["a <!--b\nimport.meta;", "HTML comments are not allowed in modules @2+4"],
      [
        "await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await ~x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await ++x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await { a: 1 };",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await of;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await () => 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await #x in y;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["f(await !x);", 'Expected `,` or `)` but found `!` @8+1 "`,` or `)` expected", 1+1 "Opened here"'],
      [
        "y = await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "{ await !x; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @7+0 help: Try inserting a semicolon here",
      ],
      [
        "if (a) await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @12+0 help: Try inserting a semicolon here",
      ],
      [
        "await !x; export {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await !x; await y;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await !x; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x); await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @16+0 help: Try inserting a semicolon here",
      ],
      [
        "await --x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      [
        "await !x\nexport {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        'await !x; import "a";',
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "function f() {} await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      [
        "async function f() { await !x; } await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @38+0 help: Try inserting a semicolon here",
      ],
      [
        "await ...x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await @d class {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["await <a />;", "Unexpected token @10+1"],
      ["await /x/;", "Unexpected token @9+1"],
      [
        "await async () => 1;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @14+0 help: Try inserting a semicolon here",
      ],
      ["await yield;", "The keyword 'yield' is reserved @6+5"],
      ["class A { static { await !x; } }", "Cannot use await in class static initialization block @19+5"],
      [
        "await of x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await of; export {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      ["x = { await }; export {};", "The keyword 'await' is reserved @6+5"],
      ["export {}; x = { await };", 'Expected `:` but found `}` @23+1 "`:` expected"'],
      ["import.meta; x = { await };", 'Expected `:` but found `}` @25+1 "`:` expected"'],
      ["async function f() { x = { await }; }", 'Expected `:` but found `}` @33+1 "`:` expected"'],
      ["await(); import.meta;", "Empty parenthesized expression @5+2"],
      ["await(); export {};", "Empty parenthesized expression @5+2"],
      ["export {}; await();", "Empty parenthesized expression @16+2"],
      ["{ class A extends await {} } export {};", "Cannot use `await` as an identifier in an async context @18+5"],
      ["export {}; { class A extends await {} }", "Cannot use `await` as an identifier in an async context @29+5"],
      ["import.meta; { class A extends await {} }", "Cannot use `await` as an identifier in an async context @31+5"],
      ["class A extends await {} import.meta;", "Cannot use `await` as an identifier in an async context @16+5"],
      ["new await; import.meta;", "Cannot use `await` as an identifier in an async context @4+5"],
      ["new await; export {};", "Cannot use `await` as an identifier in an async context @4+5"],
      ["export {}; new await;", "Cannot use `await` as an identifier in an async context @15+5"],
      ["a <!--b\nexport {};", "HTML comments are not allowed in modules @2+4"],
      ["import.meta;\na <!--b", "HTML comments are not allowed in modules @15+4"],
      ["export {};\na <!--b", "HTML comments are not allowed in modules @13+4"],
      ["var await; export {};", "The keyword 'await' is reserved @4+5"],
      ["await; export {};", "Unexpected token @5+1"],
      ["await = 1; export {};", "Unexpected token @6+1"],
      ["(await) => 1; import.meta;", "The keyword 'await' is reserved @1+5"],
      ["(await) => 1; export {};", "The keyword 'await' is reserved @1+5"],
      ["({ await } = x); import.meta;", "The keyword 'await' is reserved @3+5"],
      ["let { await } = x; import.meta;", "The keyword 'await' is reserved @6+5"],
      ["class A { a = await !x; }", 'Expected `;` but found `!` @20+1 "`;` expected"'],
      [
        "for await (const a of b) {} await !x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @33+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["function w() { let !x; }", "Unexpected token @19+1"],
      [
        "static function () {};",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @6+0 help: Try inserting a semicolon here",
      ],
      ["for (await of []) {} import.meta;", "Unexpected token @15+1"],
      ["await++; import.meta;", "Unexpected token @7+1"],
      ["for (await of []) {} await y;", "Unexpected token @15+1"],
      ["await++; await y;", "Unexpected token @7+1"],
      ["await++; export {};", "Unexpected token @7+1"],
      ["for (await of []) {} export {};", "Unexpected token @15+1"],
      ["for (await in x) {} import.meta;", "Unexpected token @11+2"],
      ["await.x = 1; import.meta;", "Unexpected token @5+1"],
      ["[await] = x; import.meta;", "Unexpected token @6+1"],
      [
        "new.target; import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class W { static { await (await x); } }",
        "Cannot use await in class static initialization block @26+5",
        "Cannot use await in class static initialization block @19+5",
      ],
      [
        "class W { static { await x; await y; } }",
        "Cannot use await in class static initialization block @19+5",
        "Cannot use await in class static initialization block @28+5",
      ],
      [
        "class W { static { f(await x, await y); } }",
        "Cannot use await in class static initialization block @21+5",
        "Cannot use await in class static initialization block @30+5",
      ],
      [
        "function f() { await (await x); }",
        "`await` is only allowed within async functions and at the top levels of modules @22+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "function f() { await x + await y; }",
        "`await` is only allowed within async functions and at the top levels of modules @15+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "`await` is only allowed within async functions and at the top levels of modules @25+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "function () {} a ?? b || c;",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        "Logical expressions and coalesce expressions cannot be mixed @15+11 help: Wrap either expression by parentheses",
      ],
      [
        "function () {}",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
      ],
      ["{ x = { await }; } import.meta;", "The keyword 'await' is reserved @8+5"],
      ["({ await = 1 } = {}); import.meta;", "The keyword 'await' is reserved @3+5"],
      ["{ ({ await = 1 } = {}); } import.meta;", "The keyword 'await' is reserved @5+5"],
      ["({ await = 1 } = {}); export {};", "The keyword 'await' is reserved @3+5"],
      ["{ x = { await }; } export {};", "The keyword 'await' is reserved @8+5"],
      ["if (a) { x = { await }; } import.meta;", "The keyword 'await' is reserved @15+5"],
      ["x = { await }; await y;", "The keyword 'await' is reserved @6+5"],
      ["x = { a: await }; import.meta;", "Unexpected token @15+1"],
      ["class A { a = await !x; } export {};", 'Expected `;` but found `!` @20+1 "`;` expected"'],
      ["class A { a = await ~x; }", 'Expected `;` but found `~` @20+1 "`;` expected"'],
      ["class A { a = await", 'Expected `}` but found `EOF` @20+0 "`}` expected", 8+1 "Opened here"'],
      ["class A { a = b !x; }", 'Expected `;` but found `!` @16+1 "`;` expected"'],
      ["class A { a = b c; }", 'Expected `;` but found `Identifier` @16+1 "`;` expected"'],
      ["class A { static a = await !x; }", 'Expected `;` but found `!` @27+1 "`;` expected"'],
      ["class A { a = () => await !x; }", 'Expected `;` but found `!` @26+1 "`;` expected"'],
      [
        "for await (const a of b) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await ~x;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @33+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} a b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} let a = ;",
        "Unexpected token @36+1",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await !x; for await (const a of b) {}",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "for await (const a of b) {} await (x);",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await;",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} for await (const c of d) {} a b;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @57+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "`for await` loops are only allowed within async functions and at the top levels of modules @32+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["class A { a = b as c; }", "TS(8016) Type assertion expressions can only be used in TypeScript files. @14+6"],
      [
        "class A { a = b satisfies c; }",
        "TS(8037) Type satisfaction expressions can only be used in TypeScript files. @14+13",
      ],
      ["class A { a = b<c>; }", "Unexpected token @18+1"],
      ["class A { a = b!; }", 'Expected `;` but found `!` @15+1 "`;` expected"'],
      ["class A { a = b!.c; }", 'Expected `;` but found `!` @15+1 "`;` expected"'],
      ["class A { c; a = b !x; }", 'Expected `;` but found `!` @19+1 "`;` expected"'],
      ["class A { c() {} a = b !x; }", 'Expected `;` but found `!` @23+1 "`;` expected"'],
      [
        "class A { a = () => { b !x; }; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @23+0 help: Try inserting a semicolon here",
      ],
      [
        "class A { static { b !x; } }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @20+0 help: Try inserting a semicolon here",
      ],
      ["class A { a = (b !x); }", 'Expected `,` or `)` but found `!` @17+1 "`,` or `)` expected", 14+1 "Opened here"'],
      ["class A { a = [b !x]; }", 'Expected `,` or `]` but found `!` @17+1 "`,` or `]` expected", 14+1 "Opened here"'],
      [
        "class A { a = { c: b !x }; }",
        'Expected `,` or `}` but found `!` @21+1 "`,` or `}` expected", 14+1 "Opened here"',
      ],
      ["x = class { a = b !x; };", 'Expected `;` but found `!` @18+1 "`;` expected"'],
      [
        "class A { a = b ? c !x : d; }",
        'Expected `:` but found `!` @20+1 "`:` expected", 16+1 "Conditional starts here"',
      ],
      ["class A { [b !x] = 1; }", 'Expected `]` but found `!` @13+1 "`]` expected"'],
      ["class A { @b !x a; }", "Unexpected token @13+1"],
      ["x = { [b !x]: 1 };", 'Expected `]` but found `!` @9+1 "`]` expected"'],
      ["class A { [b !x]() {} }", 'Expected `]` but found `!` @13+1 "`]` expected"'],
      ["class A { static [b !x] = 1; }", 'Expected `]` but found `!` @20+1 "`]` expected"'],
      ["class A { get [b !x]() {} }", 'Expected `]` but found `!` @17+1 "`]` expected"'],
      ["x = { get [b !x]() {} };", 'Expected `]` but found `!` @13+1 "`]` expected"'],
      ["x = { [b c]: 1 };", 'Expected `]` but found `Identifier` @9+1 "`]` expected"'],
      ["class A { [b c] = 1; }", 'Expected `]` but found `Identifier` @13+1 "`]` expected"'],
      ["a[b !x];", 'Expected `]` but found `!` @4+1 "`]` expected"'],
      ["a[b c];", 'Expected `]` but found `Identifier` @4+1 "`]` expected"'],
      ["const { [b !x]: c } = d;", 'Expected `]` but found `!` @11+1 "`]` expected"'],
      ["const { [b c]: d } = e;", 'Expected `]` but found `Identifier` @11+1 "`]` expected"'],
      ["@b !x class A {}", "Unexpected token @3+1"],
      ["class A { @b c d; }", 'Expected `;` but found `Identifier` @15+1 "`;` expected"'],
      [
        "for await (const a of b) {} await /x/;",
        "Unexpected token @37+1",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await [x];",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) { await (x); }",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of await (b)) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} function f() { await x; }",
        "`await` is only allowed within async functions and at the top levels of modules @43+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) { c d }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @28+0 help: Try inserting a semicolon here",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b c) {}",
        'Expected `)` but found `Identifier` @24+1 "`)` expected", 10+1 "Opened here"',
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (a in b) {}",
        "await can only be used in conjunction with `for...of` statements @0+18 help: Did you mean to use a for...of statement?",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (;;) {}",
        "await can only be used in conjunction with `for...of` statements @0+14 help: Did you mean to use a for...of statement?",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ["let !x;", "Unexpected token @4+1"],
      ["{ let !x; }", "Unexpected token @6+1"],
      ["function w() { a; let !x; }", "Unexpected token @22+1"],
      ["function w() { let !x; } a b;", "Unexpected token @19+1"],
      ["() => { let !x; };", "Unexpected token @12+1"],
      ["class A { m() { let !x; } }", "Unexpected token @20+1"],
      ["function w() { let ~x; }", "Unexpected token @19+1"],
      ["function w() { let 1; }", "Unexpected token @19+1"],
      [
        "function w() { foo !x; }",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @18+0 help: Try inserting a semicolon here",
      ],
      ["if (a) { let !x; }", "Unexpected token @13+1"],
      [
        "new.target;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; new.target;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "export {}; new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x);",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; await (x); new.target;",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await x; new.target;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await x;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "{ new.target; }",
        "Unexpected new.target expression @2+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "() => new.target;",
        "Unexpected new.target expression @6+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "{ await (x); new.target; } import.meta;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x), new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "f(await (x), new.target); import.meta;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target, await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; a; await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await; new.target; import.meta;", "Unexpected token @5+1"],
      ["x = await; new.target; import.meta;", "Unexpected token @9+1"],
      [
        "let await; new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await: a; new.target; import.meta;", "Unexpected token @5+1"],
      [
        "x = { await }; new.target; import.meta;",
        "Unexpected new.target expression @15+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await (x); function* g() { yield\n* 2; } import.meta;", "Unexpected token @33+1"],
      [
        "await (x); 08; import.meta;",
        "Decimals with leading zeros are not allowed in strict mode @11+2 help: remove the leading zero",
      ],
      [
        "await (x); '\\08'; import.meta;",
        "'0'-prefixed octal literals and octal escape sequences are deprecated @11+5 help: for octal literals use the '0o' prefix instead",
      ],
      ["await (x); with (a) {} import.meta;", "'with' statements are not allowed @11+4"],
      [
        "await (x); let a; let a; import.meta;",
        'Identifier `a` has already been declared @15+1 "`a` has already been declared here", 22+1 "It can not be redeclared here"',
      ],
      [
        "await (x); break; import.meta;",
        "Illegal break statement @11+6 help: A `break` statement can only be used within an enclosing iteration or switch statement.",
      ],
      [
        "await (x); super.a; import.meta;",
        "'super' can only be referenced in members of derived classes or object literal expressions. @11+5",
      ],
      [
        "await (x); class A { constructor() {} constructor() {} } import.meta;",
        'Multiple constructor implementations are not allowed. @21+11 "constructor has already been declared here", 38+11 "it cannot be redeclared here"',
      ],
      [
        "await (x); ({ a = 1 }); import.meta;",
        "Invalid assignment in object literal @14+5 help: Did you mean to use a ':'? An '=' can only follow a property name when the containing object literal is part of a destructuring pattern.",
      ],
      ["await (x); a?.b = 1; import.meta;", "Cannot assign to this expression @11+4"],
      ["await (x); delete a; import.meta;", "Delete of an unqualified identifier in strict mode. @18+1"],
      [
        "await (x); x = { __proto__: 1, __proto__: 2 }; import.meta;",
        'Identifier `__proto__` has already been declared @17+9 "`__proto__` has already been declared here", 31+9 "It can not be redeclared here"',
      ],
      [
        "await (x); function f(a, a) { 'use strict'; } import.meta;",
        'Identifier `a` has already been declared @22+1 "`a` has already been declared here", 25+1 "It can not be redeclared here"',
      ],
      ["await (x); yield = 1; import.meta;", "The keyword 'yield' is reserved @11+5"],
      ["await (x); let let = 1; import.meta;", "The keyword 'let' is reserved @15+3"],
      [
        "await (x); class A extends B { m() { super(); } } import.meta;",
        "TS(2337) Super calls are not permitted outside constructors or in nested functions inside constructors. @37+7",
      ],
      [
        "a ?? b || c; await (x); import.meta;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
      ],
      ["function f() { await (x); } new.target; import.meta;", "The keyword 'await' is reserved @15+5"],
      ["function f() { await; } new.target; import.meta;", "The keyword 'await' is reserved @15+5"],
      ["() => await (x); new.target; import.meta;", "The keyword 'await' is reserved @6+5"],
      [
        "async function f() { await (x); } new.target; import.meta;",
        "Unexpected new.target expression @34+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "async () => await (x); new.target; import.meta;",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["class A { a = await (x); } new.target; import.meta;", "The keyword 'await' is reserved @14+5"],
      ["class A { m() { await (x); } } new.target; import.meta;", "The keyword 'await' is reserved @16+5"],
      [
        "class A extends await {} new.target; import.meta;",
        "Cannot use `await` as an identifier in an async context @16+5",
      ],
      [
        "await y; await (x); new.target;",
        "Unexpected new.target expression @20+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; a b; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @24+0 help: Try inserting a semicolon here",
      ],
      ["await (x); new.target; await; import.meta;", "Unexpected token @28+1"],
      [
        "await (x); new.target; await (y) z; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @32+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x) y; new.target; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "new.target; await (x); new.target; await; import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Unexpected token @40+1",
      ],
      [
        "await (x), new.target; new.target; await (y); import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x), new.target; await (y); import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x), new.target, new.target; await (y); import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; await (y), new.target; import.meta;",
        "Unexpected new.target expression @34+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await (x), function await() {}; import.meta;", "The keyword 'await' is reserved @20+5"],
      ["await (x), function await() {}; await (y); import.meta;", "The keyword 'await' is reserved @20+5"],
      ["await (x), function await() {}; new.target; await (y); import.meta;", "The keyword 'await' is reserved @20+5"],
      ["await (x), class await {}; await (y); import.meta;", "The keyword 'await' is reserved @17+5"],
      [
        "export const a = await (x); new.target;",
        "Unexpected new.target expression @28+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; export const a = await (x);",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "export default await (x); new.target;",
        "Unexpected new.target expression @26+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["typeof await; new.target; import.meta;", "Unexpected token @12+1"],
      [
        "x = { await: 1 }; new.target; import.meta;",
        "Unexpected new.target expression @18+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "a.await; new.target; import.meta;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "({ await } = {}); new.target; import.meta;",
        "Unexpected new.target expression @18+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "({ await = 1 } = {}); new.target; import.meta;",
        "Unexpected new.target expression @22+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await /k/; new.target; import.meta;", "Unexpected token @9+1"],
      ["await in k; new.target; import.meta;", "Unexpected token @6+2"],
      ["await instanceof k; new.target; import.meta;", "Unexpected token @6+10"],
      ["await = 1; new.target; import.meta;", "Unexpected token @6+1"],
      ["await.a; new.target; import.meta;", "Unexpected token @5+1"],
      ["await ? a : b; new.target; import.meta;", "Unexpected token @6+1"],
      ["await, a; new.target; import.meta;", "Unexpected token @5+1"],
      ["await (x); 1_; import.meta;", "Invalid Character `;` @13+0"],
      ["await (x); '\\u{110000}'; import.meta;", "Invalid escape sequence @12+9"],
      ["await (x); 0b12; import.meta;", "Invalid characters after number @14+1"],
      [
        "await (x); export { a as b, c as b }; var a, c;",
        'Duplicated export \'b\' @25+1 "Export has already been declared here", 33+1 "It cannot be redeclared here"',
      ],
      ["await (x); export { zz };", "Export 'zz' is not defined @20+2"],
      [
        "await (x); import { a, a } from 'a';",
        'Identifier `a` has already been declared @20+1 "`a` has already been declared here", 23+1 "It can not be redeclared here"',
      ],
      [
        "await (x); l: l: a; import.meta;",
        'Label `l` has already been declared @11+1 "`l` has already been declared here", 14+1 "It can not be redeclared here"',
      ],
      [
        "await (x); continue; import.meta;",
        "Illegal continue statement: no surrounding iteration statement @11+9 help: A `continue` statement can only be used within an enclosing `for`, `while` or `do while` ",
      ],
      [
        "await (x); class A { #a; #a; } import.meta;",
        'Identifier `#a` has already been declared @21+2 "`#a` has already been declared here", 25+2 "It can not be redeclared here"',
      ],
      ["await (x); a.#b; import.meta;", "Private identifier '#b' is not allowed outside class bodies @13+2"],
      [
        "await (x); function f() { 'use strict'; 08; } import.meta;",
        "Decimals with leading zeros are not allowed in strict mode @40+2 help: remove the leading zero",
      ],
      [
        "await (x); function f(a = 1) { 'use strict'; } import.meta;",
        "Illegal 'use strict' directive in function with non-simple parameter list @31+13 help: Wrap this function with an IIFE with a 'use strict' directive that returns this function",
      ],
      [
        "await (x); function* g(a = yield) {} import.meta;",
        'yield expression not allowed in formal parameter @27+5 "yield expression not allowed in formal parameter"',
      ],
      [
        "await (x); async function g(a = await 1) {} import.meta;",
        'await expression not allowed in formal parameter @32+7 "await expression not allowed in formal parameter"',
      ],
      [
        "await (x); for (let a = 1 of b); import.meta;",
        "for-of loop variable declaration may not have an initializer @16+9",
      ],
      ["await (x); for (let of b); import.meta;", 'Expected `;` but found `Identifier` @23+1 "`;` expected"'],
      [
        "await (x); if (a) function f() {} import.meta;",
        "Invalid function declaration @18+15 help: In strict mode code, functions can only be declared at top level or inside a block",
      ],
      [
        "await (x); if (a) let b; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @21+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x); while (a) function f() {} import.meta;",
        "Invalid function declaration @21+15 help: In strict mode code, functions can only be declared at top level or inside a block",
      ],
      [
        "await (x); try {} catch ([a, a]) {} import.meta;",
        'Identifier `a` has already been declared @26+1 "`a` has already been declared here", 29+1 "It can not be redeclared here"',
      ],
      ["await (x); new a?.b(); import.meta;", "Invalid optional chain from new expression. @16+2"],
      ["await (x); (a, ...b); import.meta;", "Unexpected token @15+3"],
      ["await (x); function f(...a, b) {} import.meta;", "A rest parameter must be last in a parameter list @22+4"],
      [
        "await (x); import('a', 'b', 'c'); import.meta;",
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @11+16",
      ],
      [
        "await (x); import(...a); import.meta;",
        "TS(1325) Argument of dynamic import cannot be a spread element. @18+3",
      ],
      [
        "await (x); x = <a.b-c />; import.meta;",
        "Identifiers in JSX cannot contain hyphens @18+3 help: Remove the hyphen from the identifier",
      ],
      ["await (x); arguments = 1; import.meta;", "Cannot assign to 'arguments' in strict mode @11+9"],
      ["await (x); eval = 1; import.meta;", "Cannot assign to 'eval' in strict mode @11+4"],
      [
        "await (x); class A { a = arguments; } import.meta;",
        "'arguments' is not allowed in class field initializer @25+9 help: Assign the 'arguments' variable to a temporary variable outside",
      ],
      ["await (x); function f() { new.target = 1; } import.meta;", "Cannot assign to this expression @26+10"],
      ["await (x); import.meta = 1;", "Cannot assign to this expression @11+11"],
      [
        "await (x); import.foo; import.meta;",
        "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()` @11+10",
      ],
      ["await (x); new.foo; import.meta;", "The only valid meta property for new is new.target @11+7"],
      ["await (x); x = async function await() {}; import.meta;", "The keyword 'await' is reserved @30+5"],
      [
        "class A { a = new.target; } new.target; let zz; let zz;",
        "Unexpected new.target expression @28+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { static { new.target; } } new.target; let zz; let zz;",
        "Unexpected new.target expression @35+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "a ?? b || c; new.target; let zz; let zz;",
        "Logical expressions and coalesce expressions cannot be mixed @0+11 help: Wrap either expression by parentheses",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f() { await y; } new.target; let zz; let zz;",
        "`await` is only allowed within async functions and at the top levels of modules @15+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "Unexpected new.target expression @26+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["function* g() { yield\n* 2; } new.target; let zz; let zz;", "Unexpected token @22+1"],
      [
        "08; new.target; let zz; let zz;",
        "Unexpected new.target expression @4+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "'\\08'; new.target; let zz; let zz;",
        "Unexpected new.target expression @7+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "with (a) {} new.target; let zz; let zz;",
        "Unexpected new.target expression @12+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "let a; let a; new.target; let zz; let zz;",
        "Unexpected new.target expression @14+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "break; new.target; let zz; let zz;",
        "Unexpected new.target expression @7+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "return; new.target; let zz; let zz;",
        "Unexpected new.target expression @8+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "super.a; new.target; let zz; let zz;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { constructor() {} constructor() {} } new.target; let zz; let zz;",
        "Unexpected new.target expression @46+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "({ a = 1 }); new.target; let zz; let zz;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Invalid assignment in object literal @3+5 help: Did you mean to use a ':'? An '=' can only follow a property name when the containing object literal is part of a destructuring pattern.",
      ],
      [
        "function () {} new.target; let zz; let zz;",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        "Unexpected new.target expression @15+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "/(/; new.target; let zz; let zz;",
        "Invalid regular expression: Unterminated capturing group @1+1 help: Add the missing closing delimiter",
        "Unexpected new.target expression @5+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["a?.b = 1; new.target; let zz; let zz;", "Cannot assign to this expression @0+4"],
      [
        "delete a; new.target; let zz; let zz;",
        "Unexpected new.target expression @10+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = { __proto__: 1, __proto__: 2 }; new.target; let zz; let zz;",
        "Unexpected new.target expression @36+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f(a, a) { 'use strict'; } new.target; let zz; let zz;",
        "Unexpected new.target expression @35+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "yield = 1; new.target; let zz; let zz;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "let let = 1; new.target; let zz; let zz;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A extends B { m() { super(); } } new.target; let zz; let zz;",
        "Unexpected new.target expression @39+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "'\\u{110000}'; new.target; let zz; let zz;",
        "Invalid escape sequence @1+9",
        "Unexpected new.target expression @14+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "`\\u{110000}`; new.target; let zz; let zz;",
        "Bad escape sequence in untagged template literal @1+10",
        "Unexpected new.target expression @14+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["0b12; new.target; let zz; let zz;", "Invalid characters after number @3+1"],
      [
        "a as b; new.target; let zz; let zz;",
        "TS(8016) Type assertion expressions can only be used in TypeScript files. @0+6",
        "Unexpected new.target expression @8+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "const a; new.target; let zz; let zz;",
        "Missing initializer in const declaration @6+1 help: Add an initializer (e.g. ` = undefined`) here",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "l: l: a; new.target; let zz; let zz;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "continue; new.target; let zz; let zz;",
        "Unexpected new.target expression @10+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { get constructor() {} } new.target; let zz; let zz;",
        "Constructor can't have get/set modifier @14+11",
        "Unexpected new.target expression @33+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { static prototype() {} } new.target; let zz; let zz;",
        "Classes may not have a static property named 'prototype' @17+9",
        "Unexpected new.target expression @34+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { #a; #a; } new.target; let zz; let zz;",
        "Unexpected new.target expression @20+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "a.#b; new.target; let zz; let zz;",
        "Unexpected new.target expression @6+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f() { 'use strict'; 08; } new.target; let zz; let zz;",
        "Unexpected new.target expression @35+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f(a = 1) { 'use strict'; } new.target; let zz; let zz;",
        "Unexpected new.target expression @36+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function* g(a = yield) {} new.target; let zz; let zz;",
        "Unexpected new.target expression @26+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "async function g(a = await 1) {} new.target; let zz; let zz;",
        "Unexpected new.target expression @33+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = { get a(b) {} }; new.target; let zz; let zz;",
        "A 'get' accessor must not have any formal parameters. @11+3 help: Remove these parameters here",
        "Unexpected new.target expression @21+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = { set a() {} }; new.target; let zz; let zz;",
        "TS(1049) A 'set' accessor must have exactly one parameter. @11+2 help: Add a parameter here",
        "Unexpected new.target expression @20+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "for (let a = 1 of b); new.target; let zz; let zz;",
        "Unexpected new.target expression @22+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["for (let of b); new.target; let zz; let zz;", 'Expected `;` but found `Identifier` @12+1 "`;` expected"'],
      [
        "for (async of b); new.target; let zz; let zz;",
        "The left-hand side of a `for...of` statement may not be `async` @5+5 help: Did you mean to use a for await...of statement?",
        "Unexpected new.target expression @18+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "if (a) function f() {} new.target; let zz; let zz;",
        "Unexpected new.target expression @23+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "if (a) class A {} new.target; let zz; let zz;",
        "Invalid class declaration @7+8 help: Classes can only be declared at top level or inside a block",
        "Unexpected new.target expression @18+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "if (a) let b; new.target; let zz; let zz;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @10+0 help: Try inserting a semicolon here",
      ],
      [
        "while (a) function f() {} new.target; let zz; let zz;",
        "Unexpected new.target expression @26+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "try {} catch ([a, a]) {} new.target; let zz; let zz;",
        "Unexpected new.target expression @25+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["new a?.b(); new.target; let zz; let zz;", "Invalid optional chain from new expression. @5+2"],
      [
        "a?.`b`; new.target; let zz; let zz;",
        "Tagged template expressions are not permitted in an optional chain @3+3",
        "Unexpected new.target expression @8+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "-a ** b; new.target; let zz; let zz;",
        "A unary expression with the '-' operator cannot be used as the left operand of an exponentiation expression @0+2 help: Wrap the unary expression in parentheses to make the precedence explicit",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "[a, ...b,] = c; new.target; let zz; let zz;",
        "A rest parameter or binding pattern may not have a trailing comma. @8+1 help: Remove the trailing comma here",
        "Unexpected new.target expression @16+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["(a, ...b); new.target; let zz; let zz;", "Unexpected token @4+3"],
      ["function f(...a, b) {} new.target; let zz; let zz;", "A rest parameter must be last in a parameter list @11+4"],
      [
        "function f(...a = 1) {} new.target; let zz; let zz;",
        "A rest parameter cannot have an initializer. @14+5",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "({ ...a, } = b); new.target; let zz; let zz;",
        "A rest parameter or binding pattern may not have a trailing comma. @7+1 help: Remove the trailing comma here",
        "Unexpected new.target expression @17+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import('a', 'b', 'c'); new.target; let zz; let zz;",
        "Dynamic imports can only accept a module specifier and an optional set of attributes as arguments @0+16",
      ],
      [
        "import(...a); new.target; let zz; let zz;",
        "TS(1325) Argument of dynamic import cannot be a spread element. @7+3",
      ],
      [
        "new import('a'); new.target; let zz; let zz;",
        "Cannot use new with dynamic import @4+11 help: Wrap this with parenthesis",
        "Unexpected new.target expression @17+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "throw\na; new.target; let zz; let zz;",
        'Illegal newline after throw @0+5 "throw starts here", 6+1 "A newline is not expected here"',
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "using a = b; new.target; let zz; let zz;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "@a export @b class A {} new.target; let zz; let zz;",
        "Decorators may not appear after 'export' or 'export default' if they also appear before 'export'. @10+2",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = <a b={} />; new.target; let zz; let zz;",
        "TS(17000) JSX attributes must only be assigned a non-empty 'expression'. @9+2",
        "Unexpected new.target expression @16+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "x = <a.b-c />; new.target; let zz; let zz;",
        "Identifiers in JSX cannot contain hyphens @7+3 help: Remove the hyphen from the identifier",
      ],
      [
        "arguments = 1; new.target; let zz; let zz;",
        "Unexpected new.target expression @15+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "eval = 1; new.target; let zz; let zz;",
        "Unexpected new.target expression @10+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "class A { a = arguments; } new.target; let zz; let zz;",
        "Unexpected new.target expression @27+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["function f() { new.target = 1; } new.target; let zz; let zz;", "Cannot assign to this expression @15+10"],
      [
        "import.foo; new.target; let zz; let zz;",
        "The only valid property accesses on import are `import.meta`, `import.source()`, and `import.defer()` @0+10",
      ],
      ["new.foo; new.target; let zz; let zz;", "The only valid meta property for new is new.target @0+7"],
      [
        "x = async function await() {}; new.target; let zz; let zz;",
        "Cannot use `await` as an identifier in an async context @19+5",
        "Unexpected new.target expression @31+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f() { for await (a of b); } new.target; let zz; let zz;",
        "`for await` loops are only allowed within async functions and at the top levels of modules @19+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "Unexpected new.target expression @37+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f() { await using a = b; } new.target; let zz; let zz;",
        "`await` is only allowed within async functions and at the top levels of modules @15+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "Unexpected new.target expression @36+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "function f() { yield 1; } new.target; let zz; let zz;",
        "A 'yield' expression is only allowed in a generator body. @15+5 help: Either remove this `yield` or change the enclosing function to a generator function (`function*`)",
        "Unexpected new.target expression @26+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["await ('\\u{110000}'); import.meta;", "Invalid escape sequence @8+9"],
      ["await ('\\u{110000}'); a; import.meta;", "Invalid escape sequence @8+9"],
      ["await (x); '\\u{110000}'; await (y); import.meta;", "Invalid escape sequence @12+9"],
      ["await (x); '\\xg'; import.meta;", "Invalid escape sequence @12+2"],
      ["await (x); '\\u12'; import.meta;", "Invalid escape sequence @12+4"],
      ["await (x); a\\u12; import.meta;", "Invalid Unicode escape sequence @13+3"],
      [
        "await (x); \\u{61}wait; import.meta;",
        "Keywords cannot contain escape characters @11+10",
        "Unexpected token @21+1",
      ],
      ["await (x); 0x; import.meta;", "Invalid Character `;` @13+0"],
      ["await (x); 1e; import.meta;", "Invalid Character `;` @13+0"],
      ["await (x); 0_1; import.meta;", "Invalid characters after number @12+1"],
      ["await (x); 1_000_; import.meta;", "Invalid Character `;` @17+0"],
      [
        "await (x); 09.5; import.meta;",
        "Decimals with leading zeros are not allowed in strict mode @11+4 help: remove the leading zero",
      ],
      ["await (x); 1n2; import.meta;", "Invalid characters after number @13+1"],
      ["await (x); 01n; import.meta;", "Invalid characters after number @13+1"],
      ["await (x); #; import.meta;", "Invalid Character `;` @12+1"],
      ["await (x); a # b; import.meta;", "Invalid Character ` ` @14+1"],
      [
        "await (x); /a/gg; import.meta;",
        "Flag g is mentioned twice in regular expression literal @15+1 help: Remove the duplicated flag here",
        "Unexpected token @11+5",
      ],
      [
        "await (x); /a/x; import.meta;",
        "Unexpected flag x in regular expression literal @14+1 help: The allowed flags are `gimsuydv`",
        "Unexpected token @11+4",
      ],
      ["await (x); /a; import.meta;", "Unterminated regular expression @11+17", "Unexpected token @11+17"],
      ["await (x); 'a; import.meta;", "Unterminated string @11+17"],
      ["await (x); `a; import.meta;", "Unterminated string @11+17"],
      ["await (x); /* a; import.meta;", "Unterminated multiline comment @11+19"],
      [
        "await (x); v\\u0061r; import.meta;",
        "Keywords cannot contain escape characters @11+8",
        "Unexpected token @19+1",
      ],
      ["await (x); a <!--b\nimport.meta;", "HTML comments are not allowed in modules @13+4"],
      [
        "await (/(/); import.meta;",
        "Invalid regular expression: Unterminated capturing group @8+1 help: Add the missing closing delimiter",
      ],
      [
        "await (/(/); await (y); import.meta;",
        "Invalid regular expression: Unterminated capturing group @8+1 help: Add the missing closing delimiter",
      ],
      [
        "await (x); new.target; export = a;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Unexpected token @30+1",
      ],
      [
        "await (x); new.target; import a = require('a');",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "TS(8002) 'import ... =' can only be used in TypeScript files. @23+24 help: TypeScript transforms 'import ... =' to 'const ... ='",
      ],
      [
        "await using a = b; await (x); new.target;",
        "Unexpected new.target expression @30+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; for await (a of b);",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "`for await` loops are only allowed within async functions and at the top levels of modules @27+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "f(await (x), import.meta), new.target;",
        "Unexpected new.target expression @27+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x) => 1; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "await (x) => 1; new.target; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      [
        "await /k/ 1; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @9+0 help: Try inserting a semicolon here",
      ],
      ["await <a>b</a>; import.meta;", "Unterminated regular expression @11+18", "Unexpected token @11+18"],
      ["yi\\u0065ld; export {};", "The keyword 'yield' is reserved @0+10"],
      ["await < a; import.meta;", "Unexpected token @9+1"],
      ["await (x), class await {}; import.meta;", "Cannot use `await` as an identifier in an async context @17+5"],
      ["await <a />; import.meta;", "Unexpected token @10+1"],
      ["await <a />; new.target; import.meta;", "Unexpected token @10+1"],
      ["await /k/; import.meta;", "Unexpected token @9+1"],
      ["await /k/.test(a); import.meta;", "Unexpected token @9+1"],
      ["await /=k/; import.meta;", "Unexpected token @10+1"],
      ["f(await /k/); import.meta;", "Unexpected token @11+1"],
      ["f(await <a />); import.meta;", "Unexpected token @12+1"],
      ["await <a></a>; import.meta;", "Unexpected token @10+1"],
      ["await <></>; import.meta;", "Unexpected token @7+1"],
      [
        "await <a b='c' />; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
      ],
      ["await <a>{b}</a>; import.meta;", "Unterminated regular expression @13+18", "Unexpected token @13+18"],
      ["await <a>b</a>;", "Unterminated regular expression @11+5", "Unexpected token @11+5"],
      ["x = await /k/; export {};", "Unexpected token @13+1"],
      ["v\\u0061r;", "Keywords cannot contain escape characters @0+8", "Unexpected token @8+1"],
      ["\\;", "Invalid Unicode escape sequence @1+1"],
      [
        "function () {} let a = ;",
        "Expected function name @9+1 help: Function name is required in function declaration or named export",
        "Unexpected token @23+1",
      ],
      ["cl\\u0061ss A {}", "Keywords cannot contain escape characters @0+10"],
      [
        "cl\\u0061ss A {} new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @0+10",
        "Unexpected new.target expression @16+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["x = { g\\u0065t a() {} };", "Keywords cannot contain escape characters @6+8"],
      [
        "x = { g\\u0065t a() {} }; new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @6+8",
        "Unexpected new.target expression @25+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["\\u0061sync function f() {}", "Keywords cannot contain escape characters @0+10"],
      [
        "\\u0061sync function f() {} new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @0+10",
        "Unexpected new.target expression @27+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["v\\u0061r a;", "Keywords cannot contain escape characters @0+8"],
      [
        "v\\u0061r a; new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @0+8",
        "Unexpected new.target expression @12+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["c\\u006fnst a = 1;", "Keywords cannot contain escape characters @0+10"],
      ["\\u0069f (a) b;", "Keywords cannot contain escape characters @0+7"],
      ["x = n\\u0065w A;", "Keywords cannot contain escape characters @4+8"],
      [
        "x = n\\u0065w A; new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @4+8",
        "Unexpected new.target expression @16+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["x = typ\\u0065of a;", "Keywords cannot contain escape characters @4+11"],
      ["x = tru\\u0065;", "Keywords cannot contain escape characters @4+9"],
      ["x = th\\u0069s;", "Keywords cannot contain escape characters @4+9"],
      ["x = n\\u0075ll;", "Keywords cannot contain escape characters @4+9"],
      ["f\\u0075nction f() {}", "Keywords cannot contain escape characters @0+13"],
      ["r\\u0065turn;", "Keywords cannot contain escape characters @0+11"],
      ["class A { st\\u0061tic a; }", "Keywords cannot contain escape characters @10+11"],
      [
        "class A { st\\u0061tic a; } new.target; let zz; let zz;",
        "Keywords cannot contain escape characters @10+11",
        "Unexpected new.target expression @27+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["class A { g\\u0065t a() {} }", "Keywords cannot contain escape characters @10+8"],
      ["for (a \\u006ff b);", "Keywords cannot contain escape characters @7+7"],
      ["for (a \\u0069n b);", "Keywords cannot contain escape characters @7+7"],
      ["\\u{61}wait x;", "Keywords cannot contain escape characters @0+10"],
      ["\\u{61}wait; export {};", "Keywords cannot contain escape characters @0+10", "Unexpected token @10+1"],
      ["\\u{61}wait (x); export {};", "Keywords cannot contain escape characters @0+10"],
      ["\\u{61}wait x; export {};", "Keywords cannot contain escape characters @0+10"],
      ["async function f() { \\u{61}wait x; }", "Keywords cannot contain escape characters @21+10"],
      [
        "async function f() { \\u{61}wait; }",
        "Keywords cannot contain escape characters @21+10",
        "Unexpected token @31+1",
      ],
      ["function* g() { yi\\u0065ld; }", "Keywords cannot contain escape characters @16+10"],
      ["\\u0061sync () => 1;", "Keywords cannot contain escape characters @0+10"],
      ["x = \\u0061sync () => 1;", "Keywords cannot contain escape characters @4+10"],
      ["export {}; \\u{61}wait;", "Keywords cannot contain escape characters @11+10", "Unexpected token @21+1"],
      ["im\\u0070ort 'a';", "Keywords cannot contain escape characters @0+11"],
      ["exp\\u006frt {};", "Keywords cannot contain escape characters @0+11"],
      ["import a fr\\u006fm 'a';", "Keywords cannot contain escape characters @9+9"],
      ["import * \\u0061s a from 'a';", "Keywords cannot contain escape characters @9+7"],
      ["export { a \\u0061s b }; var a;", "Keywords cannot contain escape characters @11+7"],
      ["f(await); g(await); export {};", "Unexpected token @17+1"],
      ["f(await); g(await); h(await); export {};", "Unexpected token @27+1"],
      ["await (x); await; export {};", "Unexpected token @16+1"],
      ["f(await); a; export {};", "Unexpected token @7+1"],
      ["f(await); new.target; g(await); export {};", "Unexpected token @29+1"],
      [
        "new.target; f(await); g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; f(await); g(await); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
        "Unexpected token @29+1",
      ],
      [
        "new.target, f(await); g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target, f(await); new.target; g(await (x)); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      ["typeof await; function f() { await(x); } import.meta;", "The keyword 'await' is reserved @29+5"],
      ["await / x, class await {}; import.meta;", "Unterminated regular expression @6+34", "Unexpected token @6+34"],
      ["await / x; import.meta;", "Unterminated regular expression @6+18", "Unexpected token @6+18"],
      ["await / x\nimport.meta;", "Unterminated regular expression @6+4", "Unexpected token @6+17"],
      [
        "await / x / y; import.meta;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @11+0 help: Try inserting a semicolon here",
      ],
      [
        "f(await); let a; let a; g(await (x)); export {};",
        'Identifier `a` has already been declared @14+1 "`a` has already been declared here", 21+1 "It can not be redeclared here"',
      ],
      [
        "f(await); g(await (x)); let a; let a; export {};",
        'Identifier `a` has already been declared @28+1 "`a` has already been declared here", 35+1 "It can not be redeclared here"',
      ],
    ],
    "cjs": [
      ["await /k/;", "Unexpected token @9+1"],
      [
        "await !k;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await k;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await (k); await k;",
        "`await` is only allowed within async functions and at the top levels of modules @11+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        'await "k";',
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await 1;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await this;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await new K;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await function () {};",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await class {};",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await ~k;",
        "Expected a semicolon or an implicit semicolon after a statement, but found none @5+0 help: Try inserting a semicolon here",
      ],
      [
        "await typeof k;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "function f() { await k; }",
        "`await` is only allowed within async functions and at the top levels of modules @15+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await k; a ?? b || c;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
        "Logical expressions and coalesce expressions cannot be mixed @9+11 help: Wrap either expression by parentheses",
      ],
      [
        'import a from "a"; await k;',
        "Cannot use import statement outside a module @0+6",
        "`await` is only allowed within async functions and at the top levels of modules @19+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      ['import a from "a";', "Cannot use import statement outside a module @0+6"],
      ["export {};", "Cannot use export statement outside a module @0+6"],
      ['import a from "a"; let b = ;', "Cannot use import statement outside a module @0+6", "Unexpected token @27+1"],
      [
        "await await k;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {}",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await using a = b;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "for await (const a of b) {} await (x);",
        "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "new.target; import.meta;",
        "Unexpected import.meta expression @12+11 help: import.meta is only allowed in module code",
      ],
      [
        "import.meta; new.target;",
        "Unexpected import.meta expression @0+11 help: import.meta is only allowed in module code",
      ],
      ["new.target; export {};", "Cannot use export statement outside a module @12+6"],
      ["export {}; new.target;", "Cannot use export statement outside a module @0+6"],
      [
        "await (x); new.target; import.meta;",
        "Unexpected import.meta expression @23+11 help: import.meta is only allowed in module code",
      ],
      ["await (x); new.target; export {};", "Cannot use export statement outside a module @23+6"],
      [
        "new.target; await (x); import.meta;",
        "Unexpected import.meta expression @23+11 help: import.meta is only allowed in module code",
      ],
      ["new.target; await (x); export {};", "Cannot use export statement outside a module @23+6"],
      [
        "await (x); import.meta; new.target;",
        "Unexpected import.meta expression @11+11 help: import.meta is only allowed in module code",
      ],
      ["await (x); export {}; new.target;", "Cannot use export statement outside a module @11+6"],
      [
        "import.meta; await (x); new.target;",
        "Unexpected import.meta expression @0+11 help: import.meta is only allowed in module code",
      ],
      [
        "await (x); new.target; await y;",
        "`await` is only allowed within async functions and at the top levels of modules @23+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "await x; new.target;",
        "`await` is only allowed within async functions and at the top levels of modules @0+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
      [
        "new.target; await x;",
        "`await` is only allowed within async functions and at the top levels of modules @12+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
      ],
    ],
    "jsx": [
      ["< />;", "Unexpected token @2+1"],
      ["<1 />;", "Unexpected token @1+1"],
      ["</>;", "Unexpected token @1+1"],
      ["await <a />; import.meta;", "Unexpected token @10+1"],
    ],
    "mjs": [
      ["x = { await };", 'Expected `:` but found `}` @12+1 "`:` expected"'],
      ["{ class A extends await {} }", "Cannot use `await` as an identifier in an async context @18+5"],
      [
        "new.target;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; new.target;",
        "Unexpected new.target expression @13+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "export {}; new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x);",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; import.meta;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; export {};",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); import.meta;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await (x); export {};",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); import.meta; new.target;",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); export {}; new.target;",
        "Unexpected new.target expression @22+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "import.meta; await (x); new.target;",
        "Unexpected new.target expression @24+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await (x); new.target; await y;",
        "Unexpected new.target expression @11+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "await x; new.target;",
        "Unexpected new.target expression @9+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
      [
        "new.target; await x;",
        "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      ],
    ],
  };

  const accepted: Record<string, string[]> = {
    "ts tsx mts cts": [
      "function f(a: number, b?: string, c?: boolean) {}",
      "function f(a?: number, b = 1, ...c: number[]) {}",
      "function f(a = 1, b: number) {}",
      "function f(this: Window, a?: number) {}",
      "function f(a: number): void; function f(a: number, b?: string): void; function f(a: any, b?: any) {}",
      "export function f(a: number): void; export function f(a: any) {}",
      "export default function f(a: number): void; export default function f(a: any) {}",
      "async function f(a?: number): Promise<void> {}",
      "function* g(a?: number): Generator<number> { yield 1; }",
      "class A { constructor(private a: number, public readonly b?: string, protected c = 1, readonly d?: number, override e?: number) {} }",
      "class A { constructor(a: number); constructor(a: number, b?: string); constructor(a: any, b?: any) {} }",
      "class A { m(a: number): void; m(a: string): void; m(a: any) {} }",
      "class A { static m(a: number): void; static m(a: any) {} }",
      "class A { async m(a: number): Promise<void>; async m(a: any) {} }",
      "class A { private m(a: number): void; private m(a: any) {} }",
      "class A { #m(a: number): void; #m(a: any) {} }",
      "class A { [Symbol.iterator](): Iterator<number>; [Symbol.iterator](): any { return null } }",
      'class A { "m"(a: number): void; "m"(a: any) {} }',
      "class A { m?(): void; a?: number; b!: number; readonly c: number = 1; static d = 1; static readonly e = 2 }",
      "class A { public static readonly a = 1; private static b = 2; protected static override c = 3 }",
      "class A { public async m() {} private static async n() {} protected override async o() {} static async *p() {} }",
      "class A { get a(): number { return 1 } set a(v: number) {} static get b() { return 1 } static set b(v) {} }",
      "class A { public get a() { return 1 } private set a(v) {} protected static get b() { return 1 } override get c() { return 1 } }",
      "class A { m<const T>(a: T) {} }",
      "abstract class A { m(a: number): void; m(a: any) {} abstract n(): void }",
      "abstract class A { constructor(protected a: number) {} }",
      "namespace N { export const a = 1; export function f() {} export class C {} export namespace M { export const b = 2 } const c = 3; f(); if (a) {} }",
      "namespace N { declare const a: number; declare function f(): void; export declare class C {} }",
      "function f(a: unknown): a is string { return true }",
      "function f(a: unknown): asserts a is string {}",
      "function f(a: unknown): asserts a {}",
      "class A { m(a: unknown): a is string { return true } is(): this is B { return true } assert(): asserts this is B {} static s(a: unknown): a is A { return true } }",
      "function f(a: unknown): a is string; function f(a: unknown): boolean { return true }",
      'let x: A<B>; let y = f<A>(); let z = new C<A>(); let w = f<A>; let v: typeof f<A>; let u: import("a").B<C>;',
      "function f<T>() {} class A<T> {} interface I<T> {} type U<T> = T; const g = <T,>() => 1; let h: <T>() => void;",
      "function f<const T extends readonly unknown[]>(a: T) {}",
      "let a!: number; var b!: string; let c!: number, d!: string;",
      "export default function () {}",
      "export default async function () {}",
      "@dec class A { @dec m() {} @dec a = 1; @dec static b = 2; @dec get c() { return 1 } @dec accessor d = 1; constructor(@dec a: number, @dec private b: number) {} n(@dec a: number) {} }",
      "for (const a of b) {} for (const a in b) {} for (let i = 0, j: number = 1; ; ) {}",
      "try {} catch (e: unknown) {} try {} catch (e: any) {}",
      "function f() { type T = 1; interface I {} enum E {} abstract class C {} declare const a: number; declare function g(): void; }",
      "class A { constructor(); constructor(a?: number) {} m() {} }",
      "class A { m(): void; m() {} n(): void; n() {} }",
      "let o = { get a() { return 1 }, set a(v: number) {}, async m() {}, *g() {}, async *h() {}, [k]: 1 };",
      "function f(a: number,) {} f(1,); class A { m(a: number,) {} } type F = (a: number,) => void;",
      "function f([a, b]: number[], { c, d }: any, [e]?: number[]) {}",
      "class A { static async *[Symbol.asyncIterator]() {} }",
      "class A { protected constructor() {} } class B { private constructor(a: number); private constructor(a: any) {} }",
      "class A { static override m() {} override readonly a = 1; static override readonly b = 2; public override c = 3 }",
      "class A { static accessor #a = 1; accessor #b = 2; static #c = 3; readonly #d = 4; static readonly #e = 5; async #m() {} static async #n() {} }",
      "@Injectable() export class A { constructor(@Inject(TOKEN) private readonly a: B, @Optional() public c?: D, @Self() @Host() e?: F) {} }",
      '@Component({ selector: "a" }) class A { @Input() a!: string; @Output() b = new E(); @HostListener("click", ["$event"]) on(@Arg() e: Event) {} }',
      "class A { m(@dec a: number, @dec() b?: string, @dec.c ...d: number[]) {} static n(@dec a: number) {} set s(@dec v: number) {} }",
      "class A { constructor(@dec a: number); constructor(@dec a: any) {} }",
      "abstract class A { abstract m(@dec a: number): void; constructor(@dec protected a: number) {} }",
      "const A = class { constructor(@dec a: number) {} m(@dec b: number) {} };",
      "export default class { constructor(@dec a: number) {} }",
      "class A { m(@dec a: number) { return function (b: number) {} } }",
      'class A { @dec() m() {} @dec static n() {} @dec async o() {} @dec *p() {} @dec get q() { return 1 } @dec set q(v) {} @dec accessor r = 1; @dec #s = 1; @dec ["t"]() {} }',
      "class A { m(): void; @dec m() {} }",
      "const x = a as T; const y = a as const; const z = a satisfies T; function f<T>(a: T) {} class A<T> { m<U>() {} }",
      "interface String2 {} type Number2 = 1; class Any {} enum Unknown {} function f<Never>() {} interface Object {} type Symbol = 1; class Boolean {}",
      "interface type {} type of = 1; class async {} enum get {} function f<as>() {} type readonly = 1; interface declare {} type abstract = 1; type namespace = 1; type module = 1;",
      "switch (a) { case 1: break; default: break } switch (b) { default: switch (c) { default: } }",
      "let [a, ...b] = c; let { d, ...e } = f; function g([h, ...i]: any[], { j, ...k }: any) {} [a, ...b] = c; ({ d, ...e } = f);",
    ],
    "ts tsx mts cts d.ts": [
      "const f = (a?: number, ...b: string[]) => a;",
      "const f = async (a?: number) => a;",
      "const f = function (this: any, a?: number) {};",
      "const f = <T,>(a?: T) => a;",
      "type F = (a?: number, ...b: string[]) => void;",
      "type F = new (a?: number) => object;",
      "type F = abstract new (a?: number) => object;",
      "type F = (this: Window, a?: number) => void;",
      "interface I { m(a?: number, ...b: string[]): void; (a?: number): void; new (a?: number): I; readonly [k: string]: unknown }",
      "interface I { get a(): number; set a(v: number) }",
      "interface I { m?(): void; a?: number; readonly b: string; readonly c?: string }",
      "class A { declare a: number; declare readonly b: string; declare static c: number; public declare d: number; declare public e: number }",
      "class A { accessor a = 1; static accessor b = 2; public accessor c = 3; override accessor d = 4; private static accessor e = 5 }",
      "class A { static { this.a = 1; } static a: number }",
      "class A { [k: string]: unknown; static [k: number]: string; readonly [k: symbol]: number }",
      "class A { static readonly [k: string]: unknown }",
      "class A<in T, out U, in out V, const W> {}",
      "abstract class A { abstract m(): void; abstract a: number; abstract get b(): number; abstract set b(v: number); abstract readonly c: string }",
      "abstract class A { protected abstract m(): void; public abstract a: number; abstract override n(): void; protected abstract override o(): void }",
      "abstract class A { abstract m(a: number): void; abstract m(a: string): void }",
      "abstract class A { abstract accessor a: number; protected abstract readonly b: number }",
      "export abstract class A { abstract m(): void }",
      "export default abstract class A { abstract m(): void }",
      "declare abstract class A { abstract m(): void; n(): void }",
      "export declare abstract class A { abstract m(): void }",
      'declare class A { constructor(a?: number); m(a?: number): void; get a(): number; set a(v: number); static b: number; readonly c = 1; static readonly d = "x"; private e; protected f?: number }',
      "declare class A { m(): void; m(a: number): void; [k: string]: unknown; static s(): void }",
      "declare class A<T> extends B<T> implements C, D { }",
      "declare function f(a?: number, ...b: string[]): void;",
      "declare function f(a: number): void; declare function f(a: string): void;",
      "declare async function f(): Promise<void>;",
      "declare const a: number, b: string;",
      'declare const a = 1, b = "x", c = -1, d = 1n, e = true, g = E.A;',
      "declare let a: number; declare var b: string;",
      'declare enum E { A = 1, B, C = "x" }',
      "declare const enum E { A, B }",
      "export declare const enum E { A = 1 }",
      "declare namespace N { const a: number; let b: string; function f(): void; class C { m(): void } interface I {} type T = 1; enum E { A } namespace M {} export const c: number; export {}; }",
      "declare namespace N.M.O { const a: number }",
      'declare module "m" { const a: number; export = a; }',
      'declare module "m";',
      'declare module "*.css" { const s: string; export default s }',
      "declare global { interface Window { a: number } var b: string; namespace N {} function f(): void } export {};",
      "namespace N { export import a = M.b; import c = M.d; export { a }; export type { T }; export type T = 1 }",
      "namespace A.B.C { export const a = 1 }",
      "export namespace N { export const a = 1 }",
      "export declare namespace N { const a: number }",
      "module N { export const a = 1 }",
      'enum E { A, B = 1, C, D = 1 << 2, E = A | B, F = -1, G = ~1, H = "x".length, I, "J" = 5, K }',
      'enum E { A = "a", B = "b" }',
      'enum E { A = "a", B = 1, C }',
      'enum E { ["A"] = 1, [`B`] = 2 }',
      "const enum E { A = 1, B = A * 2, C }",
      "export enum E { A }",
      "let x: [a: number, b?: string, ...c: boolean[]];",
      "let x: [number, string?, ...boolean[]];",
      "let x: [...number[], string];",
      "let x: [number?, string?];",
      "let x: readonly number[]; let y: readonly [number, string]; let z: readonly (number | string)[]; let w: readonly number[][];",
      "let x: readonly string[] | undefined; let y: Array<readonly string[]>; let z: keyof readonly string[];",
      "let x: unique symbol; declare const y: unique symbol; class A { static readonly z: unique symbol }",
      "type T<A> = A extends infer U ? U : never;",
      "type T<A> = A extends (infer U)[] ? U : A extends Promise<infer V> ? V : never;",
      "type T<A> = A extends (...a: infer P) => infer R ? [P, R] : never;",
      "type T<A> = A extends { a: infer U; b: infer V extends string } ? [U, V] : never;",
      "type T<A> = A extends `${infer H}.${infer R}` ? [H, R] : never;",
      "type T<A> = A extends [infer H, ...infer R] ? R : never;",
      "type T<A> = A extends (B extends infer U ? U : never) ? 1 : 2;",
      "type T<A> = A extends new (...a: infer P) => any ? P : never;",
      "type T<A> = A extends infer U extends string ? U : never;",
      "const f = (a: unknown): a is string => true;",
      "const f = function (a: unknown): a is string { return true };",
      "abstract class A { abstract m(a: unknown): a is string }",
      "const o = { m(a: unknown): a is string { return true } };",
      "interface I { m(a: unknown): a is string; (a: unknown): a is string; n(): this is I; o(a: unknown): asserts a }",
      "type F = (a: unknown) => a is string; type G = (a: unknown) => asserts a; type H = (this: I) => this is I;",
      "declare function f(a: unknown): a is string;",
      "let x: { [k: string]: number; [k: number]: number; [k: symbol]: number; [k: `a${string}`]: number };",
      "let x: { [k: string | number]: number; [k: K]: number };",
      "let x: { readonly [k: string]: number };",
      "let x: { [K in keyof T]?: T[K] }; let y: { readonly [K in keyof T]-?: T[K] }; let z: { -readonly [K in keyof T as `a${K}`]+?: T[K] };",
      "interface I<in T, out U, in out V> {} type A<in T, out U> = (a: T) => U;",
      "class A extends B implements C, D {} class E implements C {} class F extends B {} class G extends f() {} class H extends a.b<c> {}",
      "interface I extends A, B.C, D<E> {}",
      'import type a from "a"; import type { b } from "b"; import type * as c from "c"; import { type d, type e as g } from "d";',
      'export type { a } from "a"; export type * from "b"; export type * as c from "c"; export { type d } from "d";',
      'import a = require("a"); import type b = require("b"); export import c = require("c"); import d = e.f;',
      "export = a;",
      "export as namespace N;",
      "export default interface I {}",
      "export default class {}",
      "export default abstract class {}",
      "@dec export class A {}",
      "export @dec class A {}",
      "@dec export default class A {}",
      "@dec abstract class A {}",
      'let x: typeof import("a"); let y: import("a", { with: { "resolution-mode": "import" } }).B;',
      "type T = A extends B ? C : D; type U = (A extends B ? C : D)[]; type V = keyof (A | B);",
      "let x: abstract new () => void;",
      "let x: (new () => void) | (() => void);",
      'interface I { "a": number; 1: string; [Symbol.iterator](): void; readonly "b": number }',
      "type T = { a: number, b?: string; readonly c: boolean, m(): void; get d(): number; set d(v: number) };",
      "declare class A { constructor(@dec a: number); m(@dec a: number): void }",
      "@dec class A {} @dec() class B {} @dec.a.b class C {} @(dec) class D {}",
      "@dec @dec2 export abstract class A {}",
      "export default @dec class A {}",
      "@dec declare class A {}",
      "const f = <T,>(a: T) => a; const g = <T extends unknown>(a: T) => a; const h = <T, U>(a: T, b: U) => a; const i = async <T,>(a: T) => a;",
      "type keyof2 = 1; interface infer {} type is = 1; type asserts = 1; type unique = 1; type global = 1; type satisfies = 1; type out = 1; type accessor = 1; type override = 1;",
      "let x: { [k: string]: 1; [k: number]: 2; [k: symbol]: 3; [k: any]: 4; [k: K]: 5; [k: A.B]: 6; [k: `a${string}`]: 7; [k: string | number]: 8; [k: (string)]: 9 };",
      "class A { [k: string]: unknown; static [k: number]: unknown; readonly [k: symbol]: unknown; static readonly [k: K]: unknown }",
      'import type a from "a"; import type { b, c as d } from "b"; import type * as e from "e"; import { type f, type g as h, i } from "f"; import j, { type k } from "k";',
      'export type { a, b as c }; export type { d } from "d"; export { type e, type f as g }; export type * from "h"; export type * as i from "i";',
      'import a = require("a"); import type b = require("b"); import c = d.e; export import f = g.h; export import type i = require("i");',
      'let x: import("a"); let y: import("a").B; let z: typeof import("a"); let w: import("a").B<C>; let v: import("a", { with: { "resolution-mode": "require" } }).B;',
      "interface I extends A, B.C, D<E>, F.G<H> {} class J extends f() implements A, B.C, D<E> {}",
      "let x: Array<?>; let y: Map<?, ?>;",
      'enum E { A, "B", ["C"], [`D`], E = 1, F = "x" }',
      "class A extends B {} class C extends B implements D {} class E implements D, F {} class G extends (B) {} class H extends B<I> {}",
      "let x: [a?: 1, b?: 2, ...c: 3[]]; let y: [1, 2?, ...3[]]; let z: [...1[], 2, 3]; let w: [a: 1, b: 2];",
      "type A = { get a(): number; set a(v: number) }; interface B { get a(): number; set a(v: number) }",
    ],
    "ts": [
      'let x = a satisfies B; let y = a as const; let z = a!; let w = <const>["a"];',
      "declare function f(...a,): void;",
      "declare const a = 1;",
      'declare const a = "x", b = -1, c = 1n, d = true, e = `t`, f = E.A, g = null, h = a.b.c, i = -1n, j = +1, k = E["A"], l = (1), m = 1 + 2, n = undefined, o = [], p = {};',
      "declare const [a] = [1];",
      "declare const {a} = x;",
      "declare class A { static {} }",
      "declare class A { static { a; } }",
      "declare function f(a = 1): void;",
      "declare function f(a: number = 1): void;",
      "declare class A { m(a = 1): void; constructor(a = 1); }",
      "declare async function f(): any;",
      "declare const f = () => { a; };",
      "namespace N { a; function f() {} let b = 1; }",
      "declare enum E { A = f() }",
      "declare namespace N { interface I { m(): void } type T = 1; enum E {} abstract class C { abstract m(): void } }",
      'declare let x: typeof import("a");',
      "class A { a!: number; }",
      "class A { 'a'!: number; [b]!: number; #c!: number; 1!: number }",
      "class A { readonly a!: number; }",
      "let a!: number;",
      "var a!: number;",
      "class A { m(): void; m() {} }",
      "class A { m?(): void; }",
      "class A { m(): void; static m() {} }",
      "class A { static m(): void; m() {} }",
      "class A { 'm'(): void; m() {} }",
      "class A { m(): void; 'm'() {} }",
      "class A { [m](): void; [m]() {} }",
      "class A { [m](): void; }",
      "class A { [m](): void; [n]() {} }",
      "class A { [m](): void; n() {} }",
      "class A { ['m'](): void; m() {} }",
      "class A { [`m`](): void; m() {} }",
      "class A { 1(): void; 1() {} }",
      "class A { 1(): void; '1'() {} }",
      "class A { 1.0(): void; 1() {} }",
      "class A { #m(): void; #m() {} }",
      "class A { #m(): void; }",
      "class A { #m(): void; #n() {} }",
      "class A { #m(): void; [n]() {} }",
      "class A { m(): void; get m() { return 1 } }",
      "abstract class A { m(): void; abstract m(): void; }",
      "class A { constructor(); constructor() {} }",
      "class A { constructor(); 'constructor'() {} }",
      "class A { m(): void; ; m() {} }",
      "class A { async m(): Promise<void>; async m() {} }",
      "declare class A { m(): void; }",
      "namespace N { declare class A { m(): void } }",
      "declare namespace N { class A { m(): void; get a(): number } }",
      "function f(): void;",
      "function f(): void; function g() {}",
      "export function f(): void;",
      "namespace N { function f(): void; }",
      "export default function f(): void;",
      "interface I { set a(v = 1) }",
      "type T = { set a(v = 1) }",
      "class A { get a(): number { return 1 } set a(v: number) {} }",
      "class A { static constructor<T>(): void {} }",
      "class A { ['constructor']<T>(): void {} }",
      "let x: Array<number?>;",
      "type T = number?;",
      "type T = ?number;",
      "let x = y as number?;",
      "let x = <number?>y;",
      "let x: [number?];",
      "let x: [a?: number, ...b: string[]];",
      "let x: [...a: string[], b?: number];",
      "let x: [...string[], number?];",
      "let x: [...string[], ...number[]];",
      "let x: [...a: string[], ...b: number[]];",
      "let x: [...string[], number];",
      "let x: [a: number, string];",
      "let x: [number, b: string];",
      "let x: [a?: number, string?];",
      "function f(a): a is string {}",
      "function f(a): asserts a {}",
      "function f(a): a is string | b {}",
      "let f = (a): a is string => true;",
      "let f = function (a): a is string { return true };",
      "type F = (a) => a is string;",
      "type F = (a) => (b) => b is string;",
      "declare function f(a): asserts a is string;",
      "type T<A> = A extends infer U ? U : never;",
      "type T<A> = A extends (infer U)[] ? U : never;",
      "type T<A> = A extends { a: infer U extends string } ? U : never;",
      "type T<A> = A extends (B extends infer U ? U : never) ? 1 : 2;",
      "type T<A> = A extends string ? (A extends infer U ? U : never) : never;",
      "type T<A> = A extends [infer U, ...infer V] ? [U, V] : never;",
      "type T<A> = A extends (...a: infer P) => infer R ? [P, R] : never;",
      "let x: readonly number[];",
      "let x: readonly [number];",
      "let x: readonly number[][];",
      "let x: keyof readonly number[];",
      "let x: unique symbol;",
      "let x: unique number;",
      "const x: unique symbol = Symbol();",
      'let x: import("a").b<c>;',
      'let x: import("a", { with: { "resolution-mode": "import" } });',
      "let x: { [k]: number };",
      "let x: { [k: T]: number };",
      "let x: { [k: string | number]: number };",
      "let x: { [k: `a${string}`]: number };",
      "let x: { [k: symbol]: number };",
      "let x: { [k: number]: number };",
      "let x: { [k: any]: number };",
      "let x: { [k: A.B]: number };",
      "class A { static [k: string]: number; readonly [j: number]: string }",
      "enum E { ['a'] }",
      "enum E { [`a`] }",
      "enum E { 'a', \"b\" = 1 }",
      "enum E { A = 1, B }",
      "enum E { A = x, B }",
      "enum E { A = x.y, B }",
      "enum E { A = 1 + 2, B }",
      "enum E { A = -1, B }",
      "enum E { A = (1), B }",
      "enum E { A = 'x', B = 1, C }",
      'enum E { A = x["y"], B }',
      "enum E { A = 1, }",
      "class A implements B, C {}",
      "interface A extends B, C {}",
      "interface A extends a.b.c<d> {}",
      "class A extends f() {}",
      "class A extends a?.b {}",
      "declare module 'a' {}",
      "declare module 'a';",
      "declare module 'a' { module 'b' {} }",
      "declare global {}",
      "export {}; declare global {}",
      "namespace N { declare global {} }",
      "declare namespace N { global {} }",
      "declare module 'a' { global {} }",
      "namespace A { namespace B {} }",
      "namespace A { export namespace B {} }",
      "namespace A.B.C {}",
      "export namespace A {}",
      "export declare namespace A {}",
      "declare module 'a' { namespace B {} export namespace C {} }",
      "namespace N { export { a }; }",
      "namespace N { import a = b.c; }",
      "namespace N { export import a = b.c; }",
      "namespace N { export type { a }; }",
      'declare module \'a\' { import a from "a"; import b = require("b"); export * from "c"; export as namespace X; }',
      'declare global { import a from "a"; export default 1; export * from "c"; }',
      "export as namespace X;",
      "function f() { export as namespace X; }",
      "function f() { export = a; }",
      'function f() { import a = require("a"); }',
      "function f() { import a = b.c; }",
      "function f() { export default 1; }",
      "function f() { type T = 1; interface I {} enum E {} declare const a: number; declare function g(): void; abstract class C {} }",
      'import type a = require("a");',
      'export import type a = require("a");',
      'import { type a, type default as b } from "a";',
      "interface I { readonly (): void }",
      "class A<in T, out U, in out V, const W> {}",
      "let f = <const T,>() => 1;",
      "type F = <const T>() => void;",
      "interface I { m<const T>(): void; <const T>(): void; new <const T>(): void }",
      "if (1) const enum E {}",
      "if (1) import a = b.c;",
      "if (1) export = a;",
      "if (1) type",
      "T = 1;",
      "if (1) interface",
      "class A { m(@d a) {} constructor(@d a) {} set s(@d a) {} static n(@d a) {} }",
      "class A { m(@d a): void; m(a) {} }",
      "abstract class A { abstract m(@d a): void }",
      "declare class A { m(@d a): void }",
      "(class { m(@d a) {} });",
      "class A { @d constructor() {} }",
      "class A { @d declare a: number }",
      "@d declare class A {}",
      "@d export default class {}",
      "@d export default abstract class {}",
      "@d export abstract class A {}",
      "@d abstract class A {}",
      "export default @d class {}",
      "const a = @d class {};",
      "@d @e class A {}",
      "class A { @d get a() { return 1 } @d set a(v) {} }",
      'let x: { [k: "a" | "b"]: 1 };',
      "let x: { [k: string[]]: 1 };",
      "let x: { [k: {}]: 1 };",
      "let x: { [k: () => void]: 1 };",
      "let x: { [k: keyof T]: 1 };",
      "let x: { [k: typeof a]: 1 };",
      "let x: { [k: T[K]]: 1 };",
      "let x: { [k: `a${b}`]: 1 };",
      "let x: { [k: string & {}]: 1 };",
      "let x: { [k: (string)]: 1 };",
      "let x: { [k: readonly string[]]: 1 };",
      "let x: { [k: unique symbol]: 1 };",
      "let x: { [k: A<B>]: 1 };",
      "let x: { [k: string | boolean]: 1 };",
      "let x: { [k: boolean | string]: 1 };",
      "let x: { [k: [string]]: 1 };",
      "let x: { [k: T extends U ? 1 : 2]: 1 };",
      'let x: { [k: import("a")]: 1 };',
      "let x: { [k: intrinsic]: 1 };",
      "let x: { [k: String]: 1 };",
      'let x: { [k: number | "a"]: 1 };',
      "let x: { [k: symbol | number]: 1 };",
      'import("a", );',
      "import.meta.a;",
      "let x: Array<?>;",
      "type M = { [K in T]: 1; };",
      "type M = { [K in T] };",
      "let x: A<B,>;",
      "f<A,>();",
      "function f<T,>() {}",
      "let x: Array<?>; let y: Map<?, ?>; function f(a: Array<?>): Promise<?> {}",
      "let x: ? | string;",
      "let x: (?);",
      "(a ?? b) || c;",
      "a ?? (b || c);",
      "a ?? b ?? c;",
      "a || b && c;",
      "a ?? b | c;",
      "(a?.b)`x`;",
      "a?.b(`x`);",
      "a.b`x`;",
      "for (var a = 1 in {}) {}",
      "for (var a = 1; ;) {}",
      "(a) =>\n1;",
      "throw 1;",
      'import("a", "b");',
      'import("a", );',
      'import("a", "b", );',
      'new (import("a"));',
      "new import.meta.a;",
      "new (import.meta.a);",
      'import("a").then;',
      'import.defer("a");',
      'import.source("a");',
      "class A { static { function f() { return; } } }",
      "class A { static { () => { return; } } }",
      "class A { static { class B { m() { return; } } } }",
      "return;",
      "function f() { return; }",
      "namespace N { return; }",
      "{ return; }",
      "declare let [a]: number[];",
      "for (let [a] of b) {}",
      "for (let [a] in b) {}",
      "`\\0`;",
      "f`\\01`;",
      "f`\\u`;",
      "a.b`\\xg`;",
      "let x = `\\u{1}`;",
      "String.raw`\\u`;",
      "for (async of => 1;;) {}",
      "for ((async) of []) {}",
      "for (async in {}) {}",
      "for (async.a of []) {}",
      "async function f() { for await (async of []) {} }",
      "for (let in {}) {}",
      "for (let of of []) {}",
      "for (let a: number;;) {}",
      "for (var a = 1 in {}, b) {}",
      "f(`\\0a`);",
      "x = import.meta<T>;",
      "for (let[a] of []) {}",
      "for (let.a in {}) {}",
      "for (let.a;;) {}",
      "for (let in x) {}",
      "for ((let) of []) {}",
      "for ((let).a of []) {}",
      "async\na => 1;",
      "async a =>\n1;",
      "(a?.b)!`x`;",
      "class A { static { class B { [(() => { return; })()]; } } }",
      "class A { static { ({ m() { return; } }); } }",
      "a as any = 1;",
      "static as any = 1;",
      "private as any = 1;",
      "public as any = 1;",
      "protected as any = 1;",
      "readonly as any = 1;",
      "accessor as any = 1;",
      "static satisfies any;",
      "static as any;",
      "private as any;",
      "static in a;",
      "static instanceof a;",
      "private in a;",
      "readonly instanceof a;",
      "static;",
      "static = 1;",
      "static\nfoo;",
      "abstract as any = 1;",
      "declare as any = 1;",
      "async as any = 1;",
      "global as any = 1;",
      "override as any = 1;",
      "export {}; declare namespace await {}",
      "declare namespace await {}",
      "export {}; declare namespace await.b {}",
      "export {}; declare namespace a.await {}",
      "export {}; declare module await {}",
      "export {}; declare namespace yield {}",
      "export {}; declare global { export = await; }",
      "declare module 'w' { export = await; }",
      "declare module 'w' { export = await.b; }",
      "declare module 'w' { export default await; }",
      "declare module 'w' { let a: typeof await; }",
      "declare module 'w' { export = yield; }",
      "declare module 'w' { export = await; } export {};",
      "declare module 'w' { a = await; }",
      "declare module 'w' { await; }",
      "declare global { await; }",
      "export {}; declare global { await; }",
      "async function w() { let x: A<await>; }",
      "async function w() { let x: await; }",
      "async function w() { let x: A<B, await>; }",
      "async function w() { let x: A<await, B>; }",
      "async function w() { let x: A<await.b>; }",
      "async function w() { let x: A<await[]>; }",
      "async function w() { let x: A<await<B>>; }",
      "async function w() { f<await>(); }",
      "async function w() { new F<await>(); }",
      "async function w() { let x = a as await; }",
      "async function w() { let x: [await]; }",
      "async function w() { let x: await | B; }",
      "async function w() { let x: B | await; }",
      "async function w() { let x: (await); }",
      "async function w() { let x: { a: await }; }",
      "async function w() { let x: (a: await) => await; }",
      "async function w() { let x: typeof await; }",
      "async function w() { let x: keyof await; }",
      "async function w() { type T = await; }",
      "async function w() { type T = A<await>; }",
      "async function w(a: A<await>) {}",
      "async function w(): Promise<await> {}",
      "function* w() { let x: A<yield>; }",
      "function* w() { let x: yield; }",
      "function* w() { let x: [yield]; }",
      "function* w() { let x: B | yield; }",
      "function* w() { f<yield>(); }",
      "async function w() { class A implements await {} }",
      "async function w() { class A implements B, await {} }",
      "async function w() { class A implements await.b {} }",
      "async function w() { class A implements await<T> {} }",
      "async function w() { class A extends B implements await {} }",
      "async function w() { interface A extends await {} }",
      "class W { static { class A implements await {} } }",
      "class A implements await {}",
      "namespace W { a as any = 1; }",
      "namespace W { static = 1; }",
      "class W { static { class A implements B {} } }",
      "async function w() { if (a < await b()) {} }",
      "async function w() { if (a < await b > c) {} }",
      "async function w() { a < await (b); }",
      "async function w() { a < await [b]; }",
      "class W { static { interface A<await> {} } }",
      "class W { static { type A<await> = 1; } }",
      "async function* w() { class A implements await {} }",
      "(async () => { class A implements await {} });",
      "class W { static { interface A extends await {} } }",
      "async function* w() { let x: A<yield>; }",
      "async function* w() { let x: A<await>; }",
      "(async () => { let x: A<await>; });",
      "class W { static { type A = { [await in 'a']: 1 }; } }",
      "class W { static { type A<T> = T extends infer await ? 1 : 2; } }",
      "class W { static { enum E { A = await } } }",
      "namespace W { static as any = 1; }",
      "function* w() { static as any = 1; }",
      "function w() { static as any = 1; }",
      "declare module 'w' { static as any = 1; }",
      "export {}; declare global { static as any = 1; }",
      "{ static as any = 1; }",
      "async function* w() { static as any = 1; }",
      "(async () => { static as any = 1; });",
      "async function w() { static as any = 1; }",
      "(() => { static as any = 1; });",
      "declare module 'a' { export = a; export {}; }",
      "declare module 'a' { export = a; export as namespace N; }",
      "declare module 'a' { export = a; export = b; }",
      "declare module 'a' { export = a; }",
      "declare module 'a' { export = a; } export const b = 1;",
      "declare global { export = a; export const b: number; }",
      "export = a; export = b;",
      "class A { ['constructor']<T>() {} }",
      "class A { 'constructor'() {} }",
      "class A { static 'constructor'<T>() {} }",
      "class A { 'constructor'(private a) {} }",
      "class A { 'constructor'?() {} }",
      "class A { 'constructor'(); 'constructor'() {} }",
      "class A implements B<T>, C.D<U> {}",
      "class A implements class {} {}",
      "class A implements this {}",
      "class A implements null {}",
      "class A implements void {}",
      "class A implements a.b.c {}",
      "class A implements async {}",
      "class A implements string {}",
      "class A extends {} {}",
      "interface A extends a.b {}",
      "export @d class A {}",
      "@d export default class A {}",
      "@d export class A {}",
      "export default @d class A {}",
      "export @d abstract class A {}",
      "export @d declare class A {}",
      "{ import a from 'a'; }",
      "function f(){ export {}; }",
      "if (1) export {};",
      "{ export = a; }",
      '{ import a = require("a"); }',
      "{ import a = b.c; }",
      "{ export import a = b.c; }",
      "{ export type T = 1; }",
      "{ export interface I {} }",
      '{ import type a from "a"; }',
      "let x: { [K in 'a']: 1; };",
      "let x: { b: 2; [K in 'a']: 1 };",
      "declare [a];",
      "declare (a);",
      "declare = 1;",
      "declare.a;",
      "declare async function f(): void;",
      "declare module 'a' { export = a; namespace N { export const b: number; } }",
      "declare module 'a' { export = a; import b from \"b\"; }",
      "declare module 'a' { export = a; const b: number; }",
      "declare module 'a' { export = a; export {} from \"b\"; }",
      "class A implements void, B {}",
      "class A implements B, void {}",
      "class A implements typeof {}",
      "class A implements new {}",
      "class A implements delete {}",
      "class A implements in {}",
      "class A implements if {}",
      "class A implements class {}",
      "class A implements function {}",
      "class A implements import {}",
      "class A implements super {}",
      "class A implements this.a {}",
      "class A implements true {}",
      "class A implements extends {}",
      "class A implements B.void {}",
      "class A implements B.class {}",
      "class A implements B\n{}",
      "class A implements B,\nC {}",
      "interface A extends a.b.c<T> {}",
      "@d export {};",
      '@d export * from "a";',
      "@d export = a;",
      "@d export declare class A {}",
      "@d export import a = b.c;",
      "@d export as namespace N;",
      "export @d interface I {}",
      "export @d enum E {}",
      "export @d namespace N {}",
      "export default @d abstract class A {}",
      "x = @d abstract class {};",
      "x = @d declare class {};",
      "new (a)();",
      "() => 1;",
      "class A { default a; }",
      "class A { default m() {} }",
      "class A { default; }",
      "class A { default = 1; }",
      "class A { static default a; }",
      "class A { default static a; }",
      "class A { default constructor() {} }",
      "class A { default get a() { return 1; } }",
      "class A { static constructor() {} }",
      "interface A extends yield {}",
      "interface A extends implements {}",
      "interface A extends B, implements {}",
      "class A { static accessor constructor = 1; }",
      "class A { 'a'!: number; }",
      "class A { [a]!: number; }",
      "class A { 1!: number; }",
      "class A { #a!: number; }",
      "class A { accessor a!: number; }",
      "for (const of of a);",
      "(static as any) = 1;",
      "class A { a = 1() }",
      "let a = 1;",
      "let g: (a: any) => void;",
      "let + 1;",
      "let (a);",
      "let .a;",
      "let = 1;",
      "let;",
      "let * 2;",
      "let / 2;",
      "let < 1;",
      "let in a;",
      "let instanceof a;",
      "await (x); import.meta;",
      "await <T>x;",
      "declare function ();",
      "declare function (): void;",
      "export declare function ();",
      "declare async function ();",
      "await (x); new.target; import.meta;",
      "await (x); new.target; export {};",
      "await (x); import.meta; new.target;",
      "await (x); export {}; new.target;",
      "await (x); new.target; await y;",
      "await (x); { new.target; } import.meta;",
      "await (x); () => new.target; import.meta;",
      "await (x); class A { a = new.target; } import.meta;",
      "await (x); class A { static { new.target; } } import.meta;",
      "class A { a = new.target; }",
      "class A { static { new.target; } }",
      "{ await (x); } new.target; import.meta;",
      "a; await (x); new.target; import.meta;",
      "await (x); a; new.target; import.meta;",
      "await (x); new.target; new.target; import.meta;",
      "await (x); new.target; await (y); new.target; import.meta;",
      "await + 1; new.target; import.meta;",
      "await (x); let y: readonly number; import.meta;",
      "await (x); function f(a?: number, b: number) {} import.meta;",
      "await (x); static function f() {} import.meta;",
      "await (x); abstract class A { abstract m() {} } import.meta;",
      "await (x); import.meta; let y: readonly number;",
      "await (x); interface A implements B {} import.meta;",
      "await (x); class A { constructor(public a?, b) {} } import.meta;",
      "await (x); let a?: number; import.meta;",
      "await (x); let a!: number = 1; import.meta;",
      "await (x); class A { declare a = 1; } import.meta;",
      "await (x); class A<in T> {} function f<in T>() {} import.meta;",
      "await (x); function f(this) {} x = (this) => 1; import.meta;",
      "await (x); type A = { readonly m(): void }; import.meta;",
      "await (x); export = a;",
      "await (x); export import a = b.c; new.target;",
      "await (x); export as namespace a; new.target;",
      "await (x); import type a from 'a'; new.target;",
      "await (x); export type { a }; new.target;",
      "await (x); x = <T>a; let y: readonly number; import.meta;",
      "await (x); declare function f() {}\nimport.meta;",
      "await (x); new.target; export = a;",
      "await (x); new.target; export declare const a: 1;",
      "await <T>(x); new.target; import.meta;",
      "await <T>x; new.target; import.meta;",
      "await (x); declare namespace N { a; } import.meta;",
      "await!;",
      "await !(x); import.meta;",
      "await !(x);",
      "await !-x; import.meta;",
      "await !\nx; import.meta;",
      "await /k/g.test(a); import.meta;",
      "await /=k/g; import.meta;",
      "f(await /k/g); import.meta;",
      "await /k/g;",
      "function <T>() {}",
      "declare function <T>();",
      "export declare function <T>(a: T): T;",
      "export default function <T>() {}",
      "\\u{61}wait;",
      "f(await); g(await (x)); export {};",
      "f(await); await (x); export {};",
      "await; await (x); export {};",
      "f(await); new.target; g(await (x)); export {};",
      "f(await); new.target; new.target; g(await (x)); export {};",
      "f(await), new.target; g(await (x)); export {};",
      "await = 1; await (x); import.meta;",
      "await.a; await (x); import.meta;",
      "await / x; await (y); import.meta;",
      "await < x; await (y); import.meta;",
    ],
    "ts tsx mts": [
      "using a = b; await using c = d; export {};",
      'import.meta.url; function f() { new.target } import("a"); import("a", { with: {} }); import.meta;',
    ],
    "ts tsx cts": [
      "if (a) var b = 1; if (a) function f() {} while (a) b++; for (;;) break; label: for (;;) break label; if (a) { enum E {} interface I {} type T = 1 }",
      "if (a) type; if (a) interface; if (a) declare; if (a) namespace; if (a) module; if (a) abstract; if (a) global; if (a) enum2;",
    ],
    "d.ts": [
      "const a = 1;",
      "export default 1;",
      "export default a;",
      "export = a;",
      'import a from "a"; export { a }; export * from "b";',
      "namespace N { export const a = 1; }",
      "enum E { A = 1, B = f() }",
      "class A { static {} }",
      "function f(a = 1): void;",
      "class A { async m(): any; }",
      "async function f(): any;",
      '"use strict";',
      'declare namespace N { "use strict"; }',
      'declare module "m" { a; }',
      "declare global { a; }",
      "export {}; declare global { interface A {} }",
      "module 'a' {}",
      "global {}",
      "export {}; global {}",
      "export as namespace X;",
      "let [a]: number[];",
      "declare module 'w' { export = await; }",
      "class W { static { let x: A<await>; } }",
      "class W { static { let x: await; } }",
      "class W { static { let x: A<B>; } }",
      "class W { static { a as any = 1; } }",
      "class W { static { class A implements B {} } }",
      "export {}; declare global { a as any = 1; }",
      "declare module 'w' { a as any = 1; }",
      "declare module 'w' { export = a; }",
      "export {}; declare global { export = a; }",
      "class W { static { class A implements await {} } }",
      "export {}; declare global { export = await; }",
      "class W { static { static as any = 1; } }",
      "declare module 'w' { static as any = 1; }",
      "export {}; declare global { static as any = 1; }",
      "await (x); new.target; import.meta;",
      "await (x); import.meta;",
      "await (x); export {};",
      "await (x); a; import.meta;",
      "await (x); let y: readonly number; export {};",
      "declare namespace N { const a = await (x); } let y: readonly number; export {};",
      "declare function ();",
    ],
    "mts": [
      "<T,>() => 1;",
      "<T extends unknown>() => 1;",
      "<T, U>() => 1;",
      "function f<T>() {}",
      "class A { m<T>() {} }",
      "declare namespace await {}",
      "export {}; declare global { a as any = 1; }",
      "declare module 'w' { a as any = 1; }",
      "declare module 'w' { static = 1; }",
      "export {}; declare global { static = 1; }",
      "declare module 'w' { export = a; }",
      "declare module 'w' { a = await; }",
      "export {}; declare global { a = await; }",
      "'use strict'; declare namespace yield {}",
      "declare namespace yield {}",
    ],
    "tsx": [
      "<T,>() => 1;",
      "<T extends unknown>() => 1;",
      "<a-b.c />;",
      "<a-b.c></a-b.c>;",
      "<a-b.c.d />;",
      "<a>{}</a>;",
      "await (x); new.target; import.meta;",
    ],
    "js": [
      "(a ?? b) || c;",
      "a ?? (b || c);",
      "a ?? b ?? c;",
      "a || b && c;",
      "a ?? b | c;",
      "(a?.b)`x`;",
      "a?.b(`x`);",
      "a.b`x`;",
      "for (var a = 1 in {}) {}",
      "for (var a = 1; ;) {}",
      "(a) =>\n1;",
      "throw 1;",
      'import("a", "b");',
      'import("a", );',
      'import("a", "b", );',
      'new (import("a"));',
      "new import.meta.a;",
      "new (import.meta.a);",
      'import("a").then;',
      'import.defer("a");',
      'import.source("a");',
      "class A { static { function f() { return; } } }",
      "class A { static { () => { return; } } }",
      "class A { static { class B { m() { return; } } } }",
      "return;",
      "function f() { return; }",
      "{ return; }",
      "for (let [a] of b) {}",
      "for (let [a] in b) {}",
      "`\\0`;",
      "f`\\01`;",
      "f`\\u`;",
      "a.b`\\xg`;",
      "let x = `\\u{1}`;",
      "String.raw`\\u`;",
      "for (async of => 1;;) {}",
      "for ((async) of []) {}",
      "for (async in {}) {}",
      "for (async.a of []) {}",
      "async function f() { for await (async of []) {} }",
      "for (let in {}) {}",
      "for (let of of []) {}",
      "export @d class A {}",
      "@d export default class A {}",
      "export default @d class A {}",
      "export default interface A {}",
      "interface;",
      "interface = 1;",
      "type\nA = number;",
      "type = 1;",
      "type;",
      "f<T>(a);",
      "f<T>`a`;",
      "f<T, U>(a);",
      "let x = f<T>(a);",
      "declare;",
      "declare\nlet a;",
      "export default abstract class A {}",
      "abstract\nclass A {}",
      "abstract;",
      "namespace;",
      "class A { a?; }",
      "class A { m?() {} }",
      "class A { private; }",
      "class A { private() {} }",
      "class A { readonly() {} }",
      "class A { declare; }",
      "class A { abstract; }",
      "class A { private\na; }",
      'import { type } from "a";',
      'import { type as as } from "a";',
      'import type from "a";',
      'import type, { a } from "a";',
      "class A { a? = 1; }",
      "class A { *m?() {} }",
      "class A { async m?() {} }",
      "class A { static m?() {} }",
      "class A { #a?; }",
      "class A { [a]?; }",
      'class A { "a"?; }',
      "class A { 1?; }",
      "class A { a?\n b; }",
      "class A { override; }",
      "class A { static accessor a; }",
      "class A { static constructor() {} }",
      "let o = { readonly };",
      "let o = { private, b };",
      '{ import("a"); }',
      "{ import.meta; }",
      "export default abstract class {}",
      "export default abstract\nclass A {}",
      "@d declare class A {}",
      "@d abstract class A {}",
      "export @d abstract class A {}",
      "export default interface A extends B {}",
      "@d export {};",
      '@d export * from "a";',
      "class A { @d constructor() {} }",
      "class A { set a(v = 1) {} }",
      "let o = { set a(v = 1) {} };",
      "declare\nfoo;",
      "export @d declare class A {}",
      "x = @d class {};",
      "x = @d abstract class {};",
      "class A { default a; }",
      "class A { default m() {} }",
      "class A { default; }",
      "class A { static default a; }",
      "class A { default static a; }",
      "class A { default\na; }",
      "export default interface A { a }",
      "export default interface A { a; b }",
      "export default interface A { a, b }",
      "export default interface A { a? }",
      "export default interface A { m() }",
      "export default interface A { m(): void }",
      "export default interface A { m?() }",
      "export default interface A { (): void }",
      "export default interface A { () }",
      "export default interface A { new () }",
      "export default interface A { new (): T }",
      "export default interface A { [k] }",
      "export default interface A { readonly a }",
      "export default interface A { get a() }",
      "export default interface A { get a(): T }",
      "export default interface A { set a(v) }",
      "export default interface A extends B, C {}",
      "export default interface A extends B.C {}",
      "export default interface A\n{}",
      "<a-b.c />;",
      "007;",
      "export default class {}",
      "await (x); import.meta;",
      "await (async () => {})(); import.meta.url;",
      "import.meta; await (x);",
      "await (x); function f() { import.meta; }",
      "await [x]; import.meta;",
      "await + x; import.meta;",
      "await `x`; import.meta;",
      "y = await (x); import.meta;",
      "f(await (x)); import.meta;",
      "{ await (x); } import.meta;",
      "export {}; await !x;",
      "await y; await !x;",
      "import.meta; await !x;",
      "await\n!x;",
      'import "a"; await !x;',
      "async function f() { await !x; }",
      "await -x;",
      "await +x;",
      "await `x`;",
      "await [x];",
      "await new X;",
      "await typeof x;",
      "await void x;",
      "await delete x.y;",
      "await function () {};",
      "await class {};",
      "await this;",
      "await null;",
      "await in x;",
      "await instanceof x;",
      "await as;",
      "await using a = b; await !x;",
      "x = { await };",
      "await();",
      "{ class A extends await {} }",
      "x = { await: 1 }; import.meta;",
      "x = { await() {} }; import.meta;",
      "await++;",
      "for (await of []) {}",
      "({ await = 1 } = {});",
      "{ x = { await }; }",
      "class A { a = await x; }",
      "class A { a = await; }",
      "for await (const a of b) {} await x;",
      "for await (const a of b) { await x; }",
      "for await (const a of await b) {}",
      "await (x); new.target; import.meta;",
      "await (x); new.target; export {};",
      "await (x); import.meta; new.target;",
      "await (x); export {}; new.target;",
      "await (x); new.target; await y;",
      "await (x); { new.target; } import.meta;",
      "await (x); () => new.target; import.meta;",
      "await (x); class A { a = new.target; } import.meta;",
      "await (x); class A { static { new.target; } } import.meta;",
      "class A { a = new.target; }",
      "class A { static { new.target; } }",
      "{ await (x); } new.target; import.meta;",
      "a; await (x); new.target; import.meta;",
      "await (x); a; new.target; import.meta;",
      "await (x); new.target; new.target; import.meta;",
      "await (x); new.target; await (y); new.target; import.meta;",
      "await + 1; new.target; import.meta;",
      "await (x); a ?? b || c; import.meta;",
      "await (x); function f() { await y; } import.meta;",
      "await (x); for await (const a of b) {} import.meta;",
      "await (x); return; import.meta;",
      "await (x); function () {} import.meta;",
      "await (x); /(/; import.meta;",
      "await (x); import.meta; a ?? b || c;",
      "class A { [await (x)] = 1; } new.target; import.meta;",
      "await (x); import.meta; await (y), new.target;",
      "await (x); export {}; await (y), new.target;",
      "await (x); await y; await (z), new.target;",
      "await (x); await y; new.target;",
      "await (x); new.target; export const a = await (y);",
      "await `k`; new.target; import.meta;",
      "await [k]; new.target; import.meta;",
      "await - k; new.target; import.meta;",
      "await\nk; new.target; import.meta;",
      "await (x); `\\u{110000}`; import.meta;",
      "await (x); a as b; import.meta;",
      "await (x); const a; import.meta;",
      "await (x); class A { get constructor() {} } import.meta;",
      "await (x); class A { static prototype() {} } import.meta;",
      "await (x); x = { get a(b) {} }; import.meta;",
      "await (x); x = { set a() {} }; import.meta;",
      "await (x); for (async of b); import.meta;",
      "await (x); if (a) class A {} import.meta;",
      "await (x); a?.`b`; import.meta;",
      "await (x); -a ** b; import.meta;",
      "await (x); [a, ...b,] = c; import.meta;",
      "await (x); function f(...a = 1) {} import.meta;",
      "await (x); ({ ...a, } = b); import.meta;",
      "await (x); new import('a'); import.meta;",
      "await (x); throw\na; import.meta;",
      "await (x); using a = b; import.meta;",
      "await (x); @a export @b class A {} import.meta;",
      "await (x); x = <a b={} />; import.meta;",
      "await (x); function f() { for await (a of b); } import.meta;",
      "await (x); function f() { await using a = b; } import.meta;",
      "await (x); function f() { yield 1; } import.meta;",
      "await (x); /[b-a]/; import.meta;",
      "await (x); x = <a b='\\u{110000}' />; import.meta;",
      "await (x); x`\\u{110000}`; import.meta;",
      "await (x); cl\\u0061ss A {} import.meta;",
      "await (x); x = { g\\u0065t a() {} }; import.meta;",
      "await (x); \\u0061sync function f() {} import.meta;",
      "await (x); new.target; await using a = b;",
      "f(await (x), import.meta); new.target;",
      "f(await (x), await y); new.target;",
      "f(await y, await (x)); new.target;",
      "await /k/g; import.meta;",
      "await /k/g; new.target; import.meta;",
      "await /k/g.test(a); import.meta;",
      "await /=k/g; import.meta;",
      "await <a>b</a>/g; import.meta;",
      "import.meta; await <a />;",
      "await x; await <a />;",
      "await /k/\nimport.meta;",
      "\\u{61}wait;",
      "\\u{61}wait (x);",
      "function f() { \\u{61}wait; }",
      "yi\\u0065ld;",
      "f(await); g(await (x)); export {};",
      "f(await); await (x); export {};",
      "await; await (x); export {};",
      "f(await); new.target; g(await (x)); export {};",
      "f(await); new.target; new.target; g(await (x)); export {};",
      "f(await), new.target; g(await (x)); export {};",
      "await = 1; await (x); import.meta;",
      "await.a; await (x); import.meta;",
      "await / x; await (y); import.meta;",
      "await < x; await (y); import.meta;",
    ],
    "cts": [
      "for (var a = 1 in {}) {}",
      "let await: any;",
      "declare const await: any;",
      "export const await = 1;",
      "class A extends await {}",
      "type A = typeof await;",
    ],
    "cjs": [
      "await (k);",
      "await [k];",
      "await + k;",
      "await - k;",
      "await `k`;",
      "await;",
      "await = 1;",
      "var await = 1; await / 2;",
      "await\nk;",
      "async function f() { await k; }",
      "a <!--b",
      "let await;",
      "new.target;",
      "await (x); new.target;",
      "new.target; await (x);",
    ],
    "jsx": ["< a />;", "await (x); new.target; import.meta;"],
    "mjs": ["await !x;", "a <!--b", "for await (const a of b) {} await !x;"],
  };

  test("prints every error in a file like oxlint, in the same order", async () => {
    const files: Record<string, string> = {};
    const expected: Record<string, string[]> = {};
    for (const [kind, rows] of Object.entries(rejected)) {
      rows.forEach(([code, ...errors], index) => {
        files[`${index}.${kind}`] = code + "\n";
        expected[`${index}.${kind}`] = errors;
      });
    }
    const { errors, exitCode } = await run(files, oxlintrc);
    expect(errors).toEqual(expected);
    expect(exitCode).toBe(1);
  });

  test("accepts code that oxlint accepts", async () => {
    const files: Record<string, string> = {};
    for (const [kinds, snippets] of Object.entries(accepted)) {
      for (const kind of kinds.split(" ")) {
        snippets.forEach((code, index) => (files[`${kinds.replaceAll(/\W/g, "_")}/${index}.${kind}`] = code + "\n"));
      }
    }
    expect(await run(files, oxlintrc)).toEqual({ errors: {}, exitCode: 0 });
  });

  // Errors that oxlint 1.87 prints and `bun lint` doesn't yet. Both reject every one of these files.
  const knownDifferences: [extension: string, code: string, ...errors: string[]][] = [
    // oxc gives up before it reaches the `export`, so it doesn't treat the file as a module.
    [
      "js",
      "for await (const a of b) {} await !x; export {};",
      "Expected a semicolon or an implicit semicolon after a statement, but found none @33+0 help: Try inserting a semicolon here",
      "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
    ],
    [
      "js",
      "for await (const a of b) {} a b; export {};",
      "Expected a semicolon or an implicit semicolon after a statement, but found none @29+0 help: Try inserting a semicolon here",
      "`for await` loops are only allowed within async functions and at the top levels of modules @4+5 help: Either remove this `await` or add the `async` keyword to the enclosing function",
    ],
    // The second `await` is a reference, so oxc reparses the statement once it knows that the file is a module.
    ["js", "x = { await, b: await }; import.meta;", 'Expected `:` but found `,` @11+1 "`:` expected"'],
    // After an identifier `<` is a comparison. oxc reparses the statement, and this time `<` starts a JSX element.
    ["js", "await < a > b; import.meta;", "Unexpected token @11+17"],
    // `-->` at the start of a line.
    [
      "js",
      "await (x);\n--> b\nimport.meta;",
      "HTML comments are not allowed in modules @11+3",
      "HTML comments are not allowed in modules @11+3",
    ],
    ["js", "\n--> b\nimport.meta;", "HTML comments are not allowed in modules @1+3"],
    // `let` written with an escape is an identifier.
    [
      "js",
      "l\\u0065t a;",
      "Expected a semicolon or an implicit semicolon after a statement, but found none @8+0 help: Try inserting a semicolon here",
    ],
    // `new.target` in a declaration file.
    [
      "d.ts",
      "new.target;",
      "Unexpected new.target expression @0+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      "TS(1036) Statements are not allowed in ambient contexts. @0+11",
    ],
    [
      "d.ts",
      "declare const a: 1; new.target;",
      "Unexpected new.target expression @20+10 help: new.target is only allowed in constructors, functions, and class field initializers",
      "TS(1036) Statements are not allowed in ambient contexts. @20+11",
    ],
    // oxc continues after a lexer error, so it prints a second error, or labels the whole word after a number.
    // `bun lint` stops at the lexer's first error and labels one character.
    ["js", "await (x); 1__0; import.meta;", "Invalid Character `_` @13+0", "Invalid characters after number @13+1"],
    ["js", "await (x); 3in []; import.meta;", "Invalid characters after number @12+2"],
    ["js", "1__0; new.target; let zz; let zz;", "Invalid Character `_` @2+0", "Invalid characters after number @2+1"],
    ["js", "3in []; new.target; let zz; let zz;", "Invalid characters after number @1+2"],
    [
      "js",
      "await (x); \\; import.meta;",
      "Invalid Unicode escape sequence @12+1",
      "Expected a semicolon or an implicit semicolon after a statement, but found none @13+0 help: Try inserting a semicolon here",
    ],
    [
      "js",
      "1_; new.target; let zz; let zz;",
      "Invalid Character `;` @2+0",
      "Unexpected new.target expression @4+10 help: new.target is only allowed in constructors, functions, and class field initializers",
    ],
    // In a .tsx file `</` is one token here, but oxc reads it as a `<` followed by a regular expression.
    ["tsx", "await <a>b</a>; import.meta;", "Unterminated regular expression @11+18", "Unexpected token @11+18"],
    // A `<` that no type parameter follows.
    ["ts", "declare function <;", "Unexpected token @18+1"],
  ];
  test.todo.each(knownDifferences)("prints oxlint's errors for a .%s file: %j", async (extension, code, ...errors) => {
    const name = `a.${extension}`;
    expect(await run({ [name]: code + "\n" }, oxlintrc)).toEqual({ errors: { [name]: errors }, exitCode: 1 });
  });

  test("without a config file this code is linted, because typescript-eslint's parser accepts it", async () => {
    const files = {
      "a.ts": "export function f(a?: number, b: number) {}\n",
      "b.ts": "export class A { m(): void; }\n",
      "c.ts": "export enum E { A = 'x', B }\n",
      "d.ts": "export let a: readonly number;\n",
    };
    const { stdout, exitCode } = await lint(files, ["-f", "unix"]);
    expect(stdout.split("\n").filter(line => line.endsWith("]"))).toEqual([
      "<dir>/a.ts:1:19: 'a' is defined but never used. [Warning/@typescript-eslint/no-unused-vars]",
      "<dir>/a.ts:1:31: 'b' is defined but never used. [Warning/@typescript-eslint/no-unused-vars]",
    ]);
    expect(exitCode).toBe(0);
  });
});
