// Tests for messages that `bun lint` and `bun fmt` word themselves, each in the situation that triggers it. Messages
// that belong to a feature are tested with that feature. This file has the rest.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
};

async function bun(files: Record<string, string | Buffer>, args: string[], stdin?: string) {
  using dir = tempDir("bun-lint-messages", files);
  await using proc = spawn({
    cmd: [bunExe(), ...args],
    env,
    cwd: String(dir),
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const normalize = (text: string) => normalizeBunSnapshot(text, String(dir));
  return { stdout: normalize(stdout), stderr: normalize(stderr), exitCode };
}

// The warnings in `stderr`, each with the indented lines that belong to it.
const warnings = (stderr: string) => stderr.match(/^warn: .*(\n  .*)*/gm) ?? [];

describe.concurrent("bun lint", () => {
  test("warns that it skipped the rules that need types", async () => {
    const rules = (...names: string[]) => `[lint.rules]\n${names.map(it => `"${it}" = "error"\n`).join("")}`;
    const files = { "a.ts": "export const a: number = 1;\n" };
    const [one, two] = await Promise.all([
      bun({ ...files, "bunfig.toml": rules("@typescript-eslint/await-thenable") }, ["lint", "--no-type-aware"]),
      bun(
        {
          ...files,
          "bunfig.toml": rules("@typescript-eslint/await-thenable", "@typescript-eslint/no-floating-promises"),
        },
        ["lint", "--no-type-aware"],
      ),
    ]);
    expect(one.stderr).toStartWith(
      "warn: Skipped 1 rule that needs type information\n  Remove typeAware = false or --no-type-aware to run it.\n",
    );
    expect(two.stderr).toStartWith(
      "warn: Skipped 2 rules that need type information\n  Remove typeAware = false or --no-type-aware to run them.\n",
    );
    expect([one.exitCode, two.exitCode]).toEqual([0, 0]);
    // Same with a config file that doesn't turn type information on.
    const config = `const plugin = { meta: { name: "@typescript-eslint/eslint-plugin" }, rules: {} };
export default [{ plugins: { "@typescript-eslint": plugin }, rules: { "@typescript-eslint/await-thenable": "error" } }];\n`;
    const { stderr } = await bun({ "a.js": "export const a = 1;\n", "eslint.config.mjs": config }, ["lint", "a.js"]);
    expect(stderr).toStartWith("warn: Skipped 1 rule that needs type information\n  Use --type-aware to run it.\n");
  });

  test("warns about the rules that were on and did not run, not about the config's", async () => {
    const config = `const plugin = { meta: { name: "@typescript-eslint/eslint-plugin" }, rules: {} };
export default [{ plugins: { "@typescript-eslint": plugin }, rules: { "@typescript-eslint/await-thenable": "warn" } }];\n`;
    const files = { "a.js": "export const a = 1;\n", "eslint.config.mjs": config };
    const comment = `/* eslint @typescript-eslint/no-floating-promises: "error" */\n${files["a.js"]}`;
    const [text, quiet, inComment] = await Promise.all([
      bun(files, ["lint", "--stdin", "--stdin-filename", "a.js"], files["a.js"]),
      // `--quiet` turns off a rule that warns.
      bun(files, ["lint", "--quiet", "a.js"]),
      bun({ ...files, "a.js": comment }, ["lint", "a.js"]),
    ]);
    expect([text, quiet, inComment].map(it => warnings(it.stderr))).toEqual([
      ["warn: Skipped 1 rule that needs type information\n  Use --type-aware to run it."],
      [],
      ["warn: Skipped 2 rules that need type information\n  Use --type-aware to run them."],
    ]);
  });

  describe("warns that it skipped the rules that need types in a file that has no types although they are on", () => {
    const typed = (parser: string) =>
      `plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" }, rules: {} } },
      languageOptions: { parser: { meta: { name: "${parser}" } }, parserOptions: { projectService: true } },
      rules: { "@typescript-eslint/no-floating-promises": "error" }`;
    const config = (files: string, parser = "typescript-eslint/parser", more = "") =>
      `export default [{ files: ["${files}"], ${typed(parser)}, ${more} }];\n`;
    const tsconfig = `{ "compilerOptions": { "strict": true, "target": "es2022", "types": [] } }`;
    const floating = "Promise.resolve(1);\n";
    const none = (files: string) =>
      `warn: There is no type information for ${files}\n  1 rule that needs it did not run there.`;

    test("text from standard input without a file name", async () => {
      const files = { "tsconfig.json": tsconfig, "eslint.config.mjs": config("**/*.js") };
      const [on, off] = await Promise.all([
        bun(files, ["lint", "--stdin"], floating),
        bun(files, ["lint", "--no-type-aware", "--stdin"], floating),
      ]);
      const skipped = "warn: Skipped 1 rule that needs type information\n  Use --stdin-filename to run it.";
      expect([on, off].map(it => warnings(it.stderr))).toEqual([[skipped], [skipped]]);
      expect([on.exitCode, off.exitCode]).toEqual([0, 0]);
    });

    test("a JavaScript file that no TypeScript project has", async () => {
      const files = {
        "tsconfig.json": tsconfig,
        "eslint.config.mjs": config("**/*.{js,ts}"),
        "a.ts": floating,
        "b.js": floating,
        "c.js": floating,
      };
      const [all, text] = await Promise.all([
        bun(files, ["lint", "."]),
        bun(files, ["lint", "--stdin", "--stdin-filename", "b.js"], floating),
      ]);
      // The TypeScript file has types, so the rule reports it.
      expect(all.stdout).toContain("a.ts\n  1:1  error");
      expect(all.stdout).not.toContain(".js");
      expect(warnings(all.stderr)).toEqual([none("b.js, c.js")]);
      expect(warnings(text.stderr)).toEqual([none("b.js")]);
      expect([all.exitCode, text.exitCode]).toEqual([1, 0]);
    });

    // Only a file on disk with such a parser is type checked.
    test("text from standard input for a parser that is not built in", async () => {
      const files = {
        "tsconfig.json": tsconfig,
        "eslint.config.mjs": config("**/*.ts", "my-parser"),
        "a.ts": floating,
      };
      const stdin = ["--stdin", "--stdin-filename", "a.ts"];
      const [file, text, off, textOff] = await Promise.all([
        bun(files, ["lint", "a.ts"]),
        bun(files, ["lint", ...stdin], floating),
        bun(files, ["lint", "--no-type-aware", "a.ts"]),
        bun(files, ["lint", "--no-type-aware", ...stdin], floating),
      ]);
      expect(file.stdout).toContain("a.ts\n  1:1  error");
      const skipped =
        "warn: Skipped 1 rule that needs type information\n  Remove typeAware = false or --no-type-aware to run it.";
      expect([file, text, off, textOff].map(it => warnings(it.stderr))).toEqual([
        [],
        [none("a.ts")],
        [skipped],
        [skipped],
      ]);
      expect([file.exitCode, text.exitCode, off.exitCode, textOff.exitCode]).toEqual([1, 0, 0, 0]);
    });
  });

  // ESLint lints a block that has no name as the file itself, so there typescript-eslint has types for it.
  describe("warns that it skipped the rules that need types on the code that a processor returns", () => {
    const skipped = (count: string, rules: string) =>
      `warn: Skipped ${count} type information in files that have a processor: ${rules}\n  The code that a processor returns is linted without types.`;
    const floating = "@typescript-eslint/no-floating-promises";
    const one = skipped("1 rule that needs", floating);
    const processor = (preprocess: string) => `{ preprocess: ${preprocess}, postprocess: lists => lists.flat() }`;
    const typed = `plugins: { "@typescript-eslint": { meta: { name: "@typescript-eslint/eslint-plugin" }, rules: {} } },
      languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } }, parserOptions: { projectService: true } }`;
    const config = (rules: string, more = `processor: ${processor("text => [text]")}`) =>
      `export default [{ files: ["**/*.ts"], ${typed}, rules: { ${rules} }, ${more} }];\n`;
    const on = (rule: string, severity = "error") => `"${rule}": "${severity}"`;
    const files = {
      "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "types": [] } }`,
      "a.ts": "Promise.resolve(1);\n",
    };

    test("for a block that is the whole file", async () => {
      const all = { ...files, "eslint.config.mjs": config(on(floating)) };
      const await_ = "@typescript-eslint/await-thenable";
      const two = { ...files, "b.ts": files["a.ts"], "eslint.config.mjs": config(`${on(floating)}, ${on(await_)}`) };
      const [file, text, fixed, off, both, withoutProcessor] = await Promise.all([
        bun(all, ["lint", "a.ts"]),
        bun(all, ["lint", "--stdin", "--stdin-filename", "a.ts"], files["a.ts"]),
        bun(all, ["lint", "--fix-dry-run", "a.ts"]),
        // Turning types on wouldn't run the rule, so the warning doesn't say to.
        bun(all, ["lint", "--no-type-aware", "a.ts"]),
        bun(two, ["lint", "."]),
        bun({ ...files, "eslint.config.mjs": config(on(floating), "") }, ["lint", "a.ts"]),
      ]);
      expect([file, text, fixed, off].map(it => warnings(it.stderr))).toEqual([[one], [one], [one], [one]]);
      // Two rules in two files.
      expect(warnings(both.stderr)).toEqual([skipped("2 rules that need", `${await_}, ${floating}`)]);
      expect([file, text, fixed, off, both].map(it => it.exitCode)).toEqual([0, 0, 0, 0, 0]);
      // With types, the rule reports the file.
      expect(withoutProcessor.stdout).toContain("a.ts\n  1:1  error");
      expect(warnings(withoutProcessor.stderr)).toEqual([]);
      expect(withoutProcessor.exitCode).toBe(1);
    });

    test("for a block with a name and a config of its own", async () => {
      const blocks = `{ files: ["**/*.md"], processor: ${processor(`text => [{ text, filename: "0.ts" }]`)} }`;
      const ofBlocks = `export default [{ files: ["**/*.ts"], ${typed}, rules: { ${on(floating)} } }, ${blocks}];\n`;
      const { stderr, exitCode } = await bun(
        { "tsconfig.json": files["tsconfig.json"], "a.md": files["a.ts"], "eslint.config.mjs": ofBlocks },
        ["lint", "a.md"],
      );
      expect(warnings(stderr)).toEqual([one]);
      expect(exitCode).toBe(0);
    });

    test("for a rule that a comment in the block turns on", async () => {
      const comment = `/* eslint ${floating}: "error" */\n${files["a.ts"]}`;
      const { stderr, exitCode } = await bun({ ...files, "a.ts": comment, "eslint.config.mjs": config(on("no-var")) }, [
        "lint",
        "a.ts",
      ]);
      expect(warnings(stderr)).toEqual([one]);
      expect(exitCode).toBe(0);
    });

    test("and not for a rule that needs no types, or that --quiet turns off", async () => {
      const [untyped, quiet] = await Promise.all([
        bun({ ...files, "eslint.config.mjs": config(on("no-var")) }, ["lint", "a.ts"]),
        bun({ ...files, "eslint.config.mjs": config(on(floating, "warn")) }, ["lint", "--quiet", "a.ts"]),
      ]);
      expect([untyped, quiet].map(it => warnings(it.stderr))).toEqual([[], []]);
      expect([untyped.exitCode, quiet.exitCode]).toEqual([0, 0]);
    });
  });

  test("fails if the config file calls process.exit", async () => {
    const { stderr, exitCode } = await bun({ "eslint.config.mjs": "process.exit(1);\n", "a.js": "a;\n" }, ["lint"]);
    expect(stderr).toBe(
      "error: Cannot load the configuration file <dir>/eslint.config.mjs:\nIt exited before it exported a config.",
    );
    expect(exitCode).toBe(2);
  });

  test("fails on an .eslintrc.json with invalid JSON", async () => {
    const { stderr, exitCode } = await bun({ ".eslintrc.json": "{ nope\n", "a.js": "a;\n" }, ["lint"]);
    expect(stderr).toEndWith("Cannot read config file: <dir>/.eslintrc.json\nError: Invalid JSON.");
    expect(exitCode).toBe(2);
  });

  test("rejects a non-JSON option for a rule that runs in JavaScript", async () => {
    const files = {
      "mine.js": `export default { meta: { name: "mine" }, rules: { x: { meta: { schema: false }, create: () => ({}) } } };\n`,
      "oxlint.config.ts": `export default { jsPlugins: ["./mine.js"], rules: { "mine/x": ["error", { a: new Map() }] } };\n`,
      "a.js": "export {};\n",
    };
    const { stdout, exitCode } = await bun(files, ["lint"]);
    expect(stdout).toEndWith(
      `Key "rules": Key "mine/x": Options for a rule that runs in JavaScript must be JSON, not Map.`,
    );
    expect(exitCode).toBe(1);
  });

  test("warns about an older installed typescript-eslint with an .eslintrc", async () => {
    const files = {
      "node_modules/@typescript-eslint/eslint-plugin/package.json": JSON.stringify({
        name: "@typescript-eslint/eslint-plugin",
        version: "7.18.0",
        main: "index.js",
      }),
      "node_modules/@typescript-eslint/eslint-plugin/index.js": `module.exports = { rules: { "no-explicit-any": { create: () => ({}) } }, configs: {} };\n`,
      ".eslintrc.json": JSON.stringify({
        root: true,
        plugins: ["@typescript-eslint"],
        rules: { "@typescript-eslint/no-explicit-any": "error" },
      }),
      "a.js": "var a = 1;\n",
    };
    const { stderr, exitCode } = await bun(files, ["lint", "a.js"]);
    expect(stderr).toContain(
      "warn: typescript-eslint 7.18.0 is installed. bun lint runs version 8 of its rules, with the default options of the installed version.\n",
    );
    expect(exitCode).toBe(0);
  });

  test("rejects a recognized but unsupported flag, and --env-info prints the ESLint version", async () => {
    const [flag, info] = await Promise.all([
      bun({ "a.js": "a;\n" }, ["lint", "--mcp"]),
      bun({}, ["lint", "--env-info"]),
    ]);
    expect(flag.stderr).toBe("error: bun lint does not support --mcp");
    expect(flag.exitCode).toBe(2);
    expect(info.stdout).toMatch(/^ESLint version: [\d.]+ \(the version bun lint is compatible with\)$/m);
    expect(info.exitCode).toBe(0);
  });
});

describe.concurrent("bun fmt", () => {
  test("fails on a UTF-16 file", async () => {
    const { stderr, exitCode } = await bun({ "a.js": Buffer.from("﻿a;\n", "utf16le") }, ["fmt", "a.js"]);
    expect(stderr).toStartWith("error: This file is UTF-16. bun fmt only reads UTF-8\n    at a.js\n\n");
    expect(exitCode).toBe(2);
  });

  test("warns about --plugin with --allow-unsupported, and rejects a recognized but unsupported flag", async () => {
    const [plugin, flag] = await Promise.all([
      bun({ "a.js": "a;\n" }, ["fmt", "--plugin=prettier-plugin-x", "--allow-unsupported", "--check", "a.js"]),
      bun({ "a.js": "a;\n" }, ["fmt", "--migrate=prettier"]),
    ]);
    expect(plugin.stderr).toContain("warn: --plugin has no effect because bun fmt does not load Prettier plugins");
    expect(plugin.exitCode).toBe(0);
    expect(flag.stderr).toStartWith("error: bun fmt does not support --migrate\n");
    expect(flag.exitCode).toBe(2);
  });

  test("rejects unsupported oxfmt options in a .prettierrc unless --allow-unsupported is passed", async () => {
    const hint = "\n  Use --allow-unsupported to make this a warning.";
    const [one, two, allowed] = await Promise.all([
      bun({ ".prettierrc": `{ "sortTailwindcss": true }\n`, "a.js": "a;\n" }, ["fmt", "a.js"]),
      bun({ ".prettierrc": `{ "sortTailwindcss": true, "experimentalTailwindcss": true }\n`, "a.js": "a;\n" }, [
        "fmt",
        "a.js",
      ]),
      bun({ ".prettierrc": `{ "sortTailwindcss": true }\n`, "a.js": "a;\n" }, ["fmt", "--allow-unsupported", "a.js"]),
    ]);
    expect(one.stderr).toEndWith(`error: sortTailwindcss is not supported yet and has no effect${hint}`);
    expect(two.stderr).toEndWith(
      `error: sortTailwindcss, experimentalTailwindcss are not supported yet and have no effect${hint}`,
    );
    expect(allowed.stderr).toEndWith("warn: sortTailwindcss is not supported yet and has no effect");
    expect([one.exitCode, two.exitCode, allowed.exitCode]).toEqual([2, 2, 0]);
  });

  test.each([
    [`{ "order": 1 }`, '`order` must be "asc" or "desc"'],
    [`{ "groups": 1 }`, "`groups` must be an array"],
    [`{ "ignoreCase": 1 }`, "`ignoreCase` must be a boolean"],
    [`{ "customGroups": 1 }`, "`customGroups` must be an array"],
    [`{ "internalPattern": 1 }`, "`internalPattern` must be an array of strings"],
    ["1", "it must be a boolean or an object"],
  ])("rejects an invalid sortImports: %s", async (sortImports, message) => {
    const files = { ".oxfmtrc.json": `{ "sortImports": ${sortImports} }\n`, "a.js": "a;\n" };
    const { stderr, exitCode } = await bun(files, ["fmt", "a.js"]);
    expect(stderr).toContain(`error: Invalid \`sortImports\` configuration: ${message}\n`);
    expect(exitCode).toBe(2);
  });
});
