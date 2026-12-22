// Tests for rules that throw instead of reporting, for example because a file listed in their options is missing. A
// JavaScript plugin's rule really throws. A native rule calls `cx.throw()`, which has to look the same.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { dirname } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

async function lint(files: Record<string, string>, args: string[]) {
  using dir = tempDir("bun-lint-rule-throws", files);
  await using proc = spawn({
    cmd: [bunExe(), "lint", ...args],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const tidy = (text: string) => text.replaceAll("\\", "/").replaceAll(String(dir).replaceAll("\\", "/"), "<dir>");
  return { stdout, stderr: tidy(stderr), exitCode, tidy };
}

const plugin = `
  const missing = () => { throw new Error("allowance file 'allow.json' is missing"); };
  class AllowanceError extends Error { name = "AllowanceError"; }
  export default {
    meta: { name: "mini" },
    rules: {
      "in-create": { create: missing },
      "in-listener": { create: () => ({ Identifier: missing }) },
      "reports-first": {
        create: context => ({
          Program: node => context.report({ node, message: "reported before the throw" }),
          Identifier: missing,
        }),
      },
      "range-error": { create: () => ({ Identifier() { throw new RangeError("Invalid count value: -1"); } }) },
      "own-class": { create: () => ({ Identifier() { throw new AllowanceError("no file"); } }) },
      "two-lines": { create: () => ({ Identifier() { throw new Error("line one\\nline two"); } }) },
      "not-an-error": { create: () => ({ Identifier() { throw "just a string"; } }) },
      ...Object.fromEntries(
        Object.entries({
          error: () => new Error("real error"),
          "type-error": () => new TypeError("real type error"),
          "empty-message": () => new Error(""),
          string: () => "just a string",
          number: () => 5,
          symbol: () => Symbol("s"),
          undefined: () => undefined,
          null: () => null,
        }).map(([name, value]) => ["create-throws-" + name, { create() { throw value(); } }]),
      ),
      fine: { create: context => ({ DebuggerStatement: node => context.report({ node, message: "fine saw a debugger" }) }) },
    },
  };
`;
const files = {
  "plugin.mjs": plugin,
  "a.js": "let a = 1;\ndebugger;\nexport default a;\n",
  "no-identifier.js": "debugger;\n",
  "disabled.js": "/* eslint-disable */\nlet a = 1;\ndebugger;\nexport default a;\n",
};
const names = ["a.js", "no-identifier.js", "disabled.js"];

type Diagnostic = { message: string; code?: string; severity: string; filename: string; labels: unknown[] };

/**
 * Returns every diagnostic as `file severity code: message`, sorted. Drops the stack frames, which depend on the
 * engine.
 */
function diagnostics({ stdout, tidy }: Awaited<ReturnType<typeof lint>>) {
  return (JSON.parse(stdout).diagnostics as Diagnostic[])
    .map(it => `${it.filename} ${it.severity} ${it.code ?? "no code"}: ${tidy(it.message.replace(/\n {4}at .*/g, ""))}`)
    .sort();
}

const failed = (file: string, error: string) =>
  `${file} error no code: Error running JS plugin.\nFile path: <dir>/${file}\n${error}`;
const missing = "Error: allowance file 'allow.json' is missing";

describe.concurrent("with an oxlint config", () => {
  const oxlintrc = (rules: Record<string, unknown>, more = {}) => ({
    ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" }, rules, ...more }),
  });
  const withPlugin = (rules: Record<string, unknown>) =>
    oxlintrc({ "no-debugger": "warn", "mini/fine": "warn", ...rules }, { jsPlugins: ["./plugin.mjs"] });
  const debuggers = (...names: string[]) =>
    names.map(it => `${it} warning eslint(no-debugger): \`debugger\` statement is not allowed`);

  // All of this is what oxlint 1.87 prints.
  describe("a JavaScript rule that throws", () => {
    test.each(["warn", "error"])("in create() is an error in every file when it's set to %s", async severity => {
      const result = await lint({ ...files, ...withPlugin({ "mini/in-create": severity }) }, ["-f", "json", ...names]);
      expect(diagnostics(result)).toEqual(
        [
          ...["a.js", "disabled.js", "no-identifier.js"].map(it => failed(it, missing)),
          ...debuggers("a.js", "no-identifier.js"),
        ].sort(),
      );
      expect(result.exitCode).toBe(1);
    });

    test.each(["warn", "error"])(
      "in a listener is an error where the listener runs when it's set to %s",
      async severity => {
        const result = await lint({ ...files, ...withPlugin({ "mini/in-listener": severity }) }, [
          "-f",
          "json",
          ...names,
        ]);
        expect(diagnostics(result)).toEqual(
          [
            ...["a.js", "disabled.js"].map(it => failed(it, missing)),
            ...debuggers("a.js", "no-identifier.js"),
            "no-identifier.js warning mini(fine): fine saw a debugger",
          ].sort(),
        );
        expect(result.exitCode).toBe(1);
      },
    );

    test.each([
      ["mini/reports-first", missing],
      ["mini/range-error", "RangeError: Invalid count value: -1"],
      ["mini/own-class", "AllowanceError: no file"],
      ["mini/two-lines", "Error: line one\nline two"],
      ["mini/not-an-error", "Unknown error"],
    ])("%s: prints the thrown value like oxlint", async (rule, error) => {
      const result = await lint({ ...files, ...withPlugin({ [rule]: "warn" }) }, ["-f", "json", "a.js"]);
      expect(diagnostics(result)).toEqual([failed("a.js", error), ...debuggers("a.js")]);
      expect(result.exitCode).toBe(1);
    });

    test.each([
      [["--quiet"], false],
      [["--max-warnings", "0"], true],
      [["--deny-warnings"], true],
      [["--fix"], true],
    ])("is still an error with %j", async (flags, hasWarnings) => {
      const config = withPlugin({ "mini/in-create": "warn" });
      const result = await lint({ ...files, ...config }, ["-f", "json", ...flags, "a.js"]);
      const found = diagnostics(result).map(it => it.replace(" error eslint", " warning eslint"));
      expect(found).toEqual([failed("a.js", missing), ...(hasWarnings ? debuggers("a.js") : [])]);
      expect(result.exitCode).toBe(1);
    });
  });

  // import/no-cycle makes `bun lint` process these files a second time, once it has seen all of them.
  const cycle = (other: string) =>
    `import { it as other } from "./${other}";\nexport const it = (\n  <b c={other}>\n    <e />\n  </b>\n);\n`;
  const cycles = (...names: string[]) => names.map(it => `${it} warning import(no-cycle): Dependency cycle detected`);

  test("a JavaScript rule's error is still printed when a cross-file rule is on too", async () => {
    const config = oxlintrc(
      { "import/no-cycle": "warn", "mini/in-listener": "warn" },
      { plugins: ["import"], jsPlugins: ["./plugin.mjs"] },
    );
    const project = { "plugin.mjs": plugin, "a.jsx": cycle("b.jsx"), "b.jsx": cycle("a.jsx"), ...config };
    const result = await lint(project, ["-f", "json", "a.jsx", "b.jsx"]);
    expect(diagnostics(result)).toEqual(
      [...["a.jsx", "b.jsx"].map(it => failed(it, missing)), ...cycles("a.jsx", "b.jsx")].sort(),
    );
    expect(result.exitCode).toBe(1);
  });

  // eslint-plugin-react's rule calls `" ".repeat(-1)` for every element here, and V8 throws this for it. oxlint doesn't have the
  // rule itself, so it can only run it as a JavaScript plugin's rule, like `mini/range-error` above.
  describe("a native rule that throws", () => {
    const element = 'const a = (\n  <b\n    c="d"\n  >\n    <e />\n  </b>\n);\ndebugger;\n';
    const project = (severity: string) => ({
      ...oxlintrc({ "no-debugger": "warn", "react/jsx-indent": [severity, -1] }, { plugins: ["react"] }),
      "a.jsx": element,
      "disabled.jsx": `/* eslint-disable */\n${element}`,
      "no-element.js": "debugger;\n",
    });
    const rangeError = "RangeError: Invalid count value: -1";

    test.each(["warn", "error"])("prints the same error once per file when it's set to %s", async severity => {
      const result = await lint(project(severity), ["-f", "json", "a.jsx", "disabled.jsx", "no-element.js"]);
      expect(diagnostics(result)).toEqual(
        [...["a.jsx", "disabled.jsx"].map(it => failed(it, rangeError)), ...debuggers("a.jsx", "no-element.js")].sort(),
      );
      expect(result.exitCode).toBe(1);
    });

    test.each([
      [["--quiet"], false],
      [["--max-warnings", "0"], true],
      [["--fix"], true],
    ])("is still an error with %j", async (flags, hasWarnings) => {
      const result = await lint(project("warn"), ["-f", "json", ...flags, "a.jsx"]);
      expect(diagnostics(result)).toEqual([failed("a.jsx", rangeError), ...(hasWarnings ? debuggers("a.jsx") : [])]);
      expect(result.exitCode).toBe(1);
    });

    test("is still an error when a cross-file rule is on too", async () => {
      const config = oxlintrc(
        { "import/no-cycle": "warn", "react/jsx-indent": ["warn", -1] },
        { plugins: ["import", "react"] },
      );
      const result = await lint({ "a.jsx": cycle("b.jsx"), "b.jsx": cycle("a.jsx"), ...config }, ["-f", "json"]);
      expect(diagnostics(result)).toEqual(
        [...["a.jsx", "b.jsx"].map(it => failed(it, rangeError)), ...cycles("a.jsx", "b.jsx")].sort(),
      );
      expect(result.exitCode).toBe(1);
    });

    test("prints the same as a JavaScript rule that throws, in every format", async () => {
      const formats = ["default", "stylish", "unix", "github", "checkstyle", "junit", "gitlab", "json"];
      const files = { "plugin.mjs": plugin, "a.jsx": element };
      const native = oxlintrc({ "react/jsx-indent": ["warn", -1] }, { plugins: ["react"] });
      const script = oxlintrc({ "mini/range-error": "warn" }, { jsPlugins: ["./plugin.mjs"] });
      for (const format of formats) {
        const [a, b] = await Promise.all(
          [native, script].map(config => lint({ ...files, ...config }, ["-f", format, "a.jsx"])),
        );
        // The fingerprint is a hash of the message, which contains the temporary directory's path.
        const timeless = (text: string) =>
          text.replace(/[\d.]+(?=m?s\b)|"start_time": [\d.]+|"fingerprint": "\w+"/g, "");
        expect({ format, stdout: timeless(a.tidy(a.stdout)), exitCode: a.exitCode }).toEqual({
          format,
          stdout: timeless(b.tidy(b.stdout)),
          exitCode: 1,
        });
      }
    });
  });

  // When a JavaScript plugin's rule throws, oxlint drops that file's reports from every JavaScript plugin's rules, and
  // keeps the reports from its own rules.
  describe("the other rules' reports in the file", () => {
    const alpha = `
      const boom = where => { throw new Error("boom " + where); };
      const at = (name, where) => ({ create: () => ({ Identifier(node) { if (node.name === name) boom(where); } }) });
      const says = (type, message) => ({ create: context => ({ [type]: node => context.report({ node, message }) }) });
      export default {
        meta: { name: "alpha" },
        rules: {
          vars: says("VariableDeclaration", "alpha saw a declaration"),
          start: says("Program", "alpha saw the start"),
          "throws-in-create": { create: () => boom("in create") },
          "throws-early": at("early", "early"),
          "throws-late": at("late", "late"),
          "throws-at-exit": { create: () => ({ "Program:exit": () => boom("at exit") }) },
          "throws-in-before": { createOnce: () => ({ before: () => boom("in before"), Identifier() {} }) },
          "throws-in-after": { createOnce: () => ({ after: () => boom("in after"), Identifier() {} }) },
          "reports-then-throws": {
            create: context => ({
              Program: node => context.report({ node, message: "alpha reported, then threw" }),
              "Program:exit": () => boom("after reporting"),
            }),
          },
        },
      };
    `;
    const beta = `
      const says = (type, message) => ({ create: context => ({ [type]: node => context.report({ node, message }) }) });
      export default {
        meta: { name: "beta" },
        rules: {
          calls: says("CallExpression", "beta saw a call"),
          end: says("Program:exit", "beta saw the end"),
          fixes: {
            meta: { fixable: "code" },
            create: context => ({
              Literal(node) {
                if (node.value === 1) context.report({ node, message: "beta wants 2", fix: it => it.replaceText(node, "2") });
              },
            }),
          },
        },
      };
    `;
    const plugins = { "alpha.mjs": alpha, "beta.mjs": beta };
    const code =
      "debugger;\nvar first = early == 1;\nuse(first);\ndebugger;\nvar second = late == 1;\nuse(second);\ndebugger;\n";
    const on = {
      "alpha/vars": "warn",
      "alpha/start": "warn",
      "beta/calls": "warn",
      "beta/end": "warn",
      "no-debugger": "warn",
      "no-var": "warn",
      eqeqeq: "warn",
    };
    const config = (rules: Record<string, unknown>, more = {}) =>
      oxlintrc({ ...on, ...rules }, { jsPlugins: ["./alpha.mjs", "./beta.mjs"], ...more });

    type Labeled = {
      filename: string;
      code?: string;
      message: string;
      labels: { span: { offset: number; length: number } }[];
    };
    /** Every diagnostic in the order it's printed, as `file code offset+length`, or `file Error: message` for a rule that threw. */
    const inOrder = ({ stdout }: { stdout: string }) =>
      (JSON.parse(stdout).diagnostics as Labeled[]).map(it => {
        if (it.message.startsWith("Error running JS plugin.")) return `${it.filename} ${it.message.split("\n")[2]}`;
        const [{ span }] = it.labels;
        return `${it.filename} ${it.code ?? it.message.split(" (")[0]} ${span.offset}+${span.length}`;
      });
    const inFile = (file: string, found: string[]) => found.map(it => `${file} ${it}`);
    const builtIn = [
      "eslint(no-debugger) 0+9",
      "eslint(no-var) 10+3",
      "eslint(eqeqeq) 28+2",
      "eslint(no-debugger) 46+9",
      "eslint(no-var) 56+3",
      "eslint(eqeqeq) 74+2",
      "eslint(no-debugger) 93+9",
    ];
    const fromPlugins = [
      "alpha(start) 0+103",
      "alpha(vars) 10+23",
      "beta(calls) 34+10",
      "alpha(vars) 56+23",
      "beta(calls) 80+11",
      "beta(end) 0+103",
    ];

    // All of this is what oxlint 1.87 prints, in its order.
    test("are all printed when nothing throws", async () => {
      const result = await lint({ ...plugins, ...config({}), "a.js": code }, ["-f", "json", "a.js"]);
      expect(inOrder(result)).toEqual(inFile("a.js", [...builtIn, ...fromPlugins]));
      expect(result.exitCode).toBe(0);
    });

    test.each([
      ["throws-in-create", "in create"],
      ["throws-early", "early"],
      ["throws-late", "late"],
      ["throws-at-exit", "at exit"],
      ["throws-in-before", "in before"],
      ["throws-in-after", "in after"],
      ["reports-then-throws", "after reporting"],
    ])("alpha/%s: keeps the built-in rules' reports and drops both plugins' reports", async (rule, where) => {
      const files = { ...plugins, ...config({ [`alpha/${rule}`]: "warn" }), "a.js": code };
      const result = await lint(files, ["-f", "json", "a.js"]);
      expect(inOrder(result)).toEqual(inFile("a.js", [...builtIn, `Error: boom ${where}`]));
      expect(result.exitCode).toBe(1);
    });

    test("only the first thrown error is printed", async () => {
      const files = {
        ...plugins,
        ...config({ "alpha/throws-late": "warn", "alpha/throws-early": "warn" }),
        "a.js": code,
      };
      const result = await lint(files, ["-f", "json", "a.js"]);
      expect(inOrder(result)).toEqual(inFile("a.js", [...builtIn, "Error: boom early"]));
      expect(result.exitCode).toBe(1);
    });

    test("are all kept in another file", async () => {
      const files = { "a.js": code, "b.js": code.replace("late", "soon") };
      const result = await lint({ ...plugins, ...config({ "alpha/throws-late": "warn" }), ...files }, [
        "-f",
        "json",
        "--threads",
        "1",
        "a.js",
        "b.js",
      ]);
      expect(inOrder(result)).toEqual([
        ...inFile("a.js", [...builtIn, "Error: boom late"]),
        ...inFile("b.js", [...builtIn, ...fromPlugins]),
      ]);
      expect(result.exitCode).toBe(1);
    });

    test("a comment that disables a plugin's rule is then reported as unused", async () => {
      const disabled = `/* oxlint-disable alpha/vars, no-debugger */\n${code}`;
      const flags = ["-f", "json", "--report-unused-disable-directives", "a.js"];
      const kept = ["eslint(no-var) 55+3", "eslint(eqeqeq) 73+2", "eslint(no-var) 101+3", "eslint(eqeqeq) 119+2"];
      const [fine, thrown, all] = await Promise.all([
        lint({ ...plugins, ...config({}), "a.js": disabled }, flags),
        lint({ ...plugins, ...config({ "alpha/throws-late": "warn" }), "a.js": disabled }, flags),
        lint(
          { ...plugins, ...config({ "alpha/throws-late": "warn" }), "a.js": `/* oxlint-disable */\n${code}` },
          flags,
        ),
      ]);
      expect(inOrder(fine)).toEqual(
        inFile("a.js", [...kept, "alpha(start) 45+103", "beta(calls) 79+10", "beta(calls) 125+11", "beta(end) 45+103"]),
      );
      expect(inOrder(thrown)).toEqual(
        inFile("a.js", [...kept, "Error: boom late", "Unused oxlint-disable directive 18+10"]),
      );
      expect(inOrder(all)).toEqual(["a.js Error: boom late"]);
      expect([fine.exitCode, thrown.exitCode, all.exitCode]).toEqual([0, 1, 1]);
    });

    test("are handled the same when a cross-file rule is on", async () => {
      const importing = (other: string) =>
        `import { it as other } from "./${other}";\nexport const it = other;\n${code}`;
      const files = { "a.js": importing("b.js"), "b.js": importing("a.js").replace("late", "soon") };
      const rules = { "import/no-cycle": "warn", "alpha/throws-late": "warn" };
      const result = await lint({ ...plugins, ...config(rules, { plugins: ["import"] }), ...files }, [
        "-f",
        "json",
        "--threads",
        "1",
        "a.js",
        "b.js",
      ]);
      const own = [
        "import(no-cycle) 28+8",
        "eslint(no-debugger) 63+9",
        "eslint(no-var) 73+3",
        "eslint(eqeqeq) 91+2",
        "eslint(no-debugger) 109+9",
        "eslint(no-var) 119+3",
        "eslint(eqeqeq) 137+2",
        "eslint(no-debugger) 156+9",
      ];
      expect(inOrder(result)).toEqual([
        ...inFile("a.js", [...own, "Error: boom late"]),
        ...inFile("b.js", [
          ...own,
          "alpha(start) 0+166",
          "alpha(vars) 45+17",
          "alpha(vars) 73+23",
          "beta(calls) 97+10",
          "alpha(vars) 119+23",
          "beta(calls) 143+11",
          "beta(end) 0+166",
        ]),
      ]);
      expect(result.exitCode).toBe(1);
    });

    test.each(["throws-in-create", "throws-late", "throws-at-exit"])(
      "--fix still applies the built-in rules' fixes: alpha/%s",
      async rule => {
        using dir = tempDir("bun-lint-rule-throws", {
          ...plugins,
          ...config({ "beta/fixes": "warn", [`alpha/${rule}`]: "warn" }),
          "a.js": code,
        });
        await using proc = spawn({
          cmd: [bunExe(), "lint", "-f", "json", "--fix", "a.js"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        const found = inOrder({ stdout }).map(it => it.replace(/boom .*/, "boom"));
        const remaining = builtIn.filter(it => !it.includes("no-var"));
        expect(found.sort()).toEqual(inFile("a.js", [...remaining, "Error: boom"]).sort());
        expect(await Bun.file(`${dir}/a.js`).text()).toBe(code.replaceAll("var ", "const "));
        expect(exitCode).toBe(1);
      },
    );

    // oxlint doesn't have react/jsx-indent, react/jsx-indent-props or import/no-extraneous-dependencies. It could only
    // run them as a JavaScript plugin's rules, so `bun lint` treats them like those. The lists are what oxlint 1.87
    // prints for this file with the rules that it does have.
    describe("native rules that oxlint doesn't have count as rules of a JavaScript plugin", () => {
      const element =
        'import x from "listed";\ndebugger;\nvar first = use(x);\nconst a = (\n  <b\n    c="d"\n  >\n    <e />\n  </b>\n);\ndebugger;\nvar second = use(a, first);\n';
      const project = (rules: Record<string, unknown>) => ({
        ...plugins,
        ...oxlintrc(
          {
            "alpha/vars": "warn",
            "beta/calls": "warn",
            "beta/end": "warn",
            "no-debugger": "warn",
            "no-var": "warn",
            "import/no-extraneous-dependencies": "warn",
            "react/jsx-indent-props": ["warn", 8],
            ...rules,
          },
          { plugins: ["react", "import"], jsPlugins: ["./alpha.mjs", "./beta.mjs"] },
        ),
        "package.json": `{"name":"root"}`,
        "node_modules/listed/package.json": `{"name":"listed","main":"index.js"}`,
        "node_modules/listed/index.js": "module.exports = 1;\n",
        "a.jsx": element,
      });
      const own = [
        "eslint(no-debugger) 24+9",
        "eslint(no-var) 34+3",
        "eslint(no-debugger) 105+9",
        "eslint(no-var) 115+3",
      ];

      test("they report when nothing throws", async () => {
        const result = await lint(project({}), ["-f", "json", "a.jsx"]);
        expect(inOrder(result).sort()).toEqual(
          inFile("a.jsx", [
            ...own,
            "import(no-extraneous-dependencies) 0+23",
            "react(jsx-indent-props) 75+5",
            "alpha(vars) 34+19",
            "beta(calls) 46+6",
            "alpha(vars) 54+50",
            "alpha(vars) 115+27",
            "beta(calls) 128+13",
            "beta(end) 0+143",
          ]).sort(),
        );
        expect(result.exitCode).toBe(0);
      });

      test.each([
        ["one of them throws", { "react/jsx-indent": ["warn", -1] }, "RangeError: Invalid count value: -1"],
        ["a JavaScript rule throws", { "alpha/throws-at-exit": "warn" }, "Error: boom at exit"],
        ["both throw", { "alpha/throws-at-exit": "warn", "react/jsx-indent": ["warn", -1] }, "Error: boom at exit"],
      ])("%s: only the reports from oxlint's own rules are kept", async (_, rules, error) => {
        const result = await lint(project(rules), ["-f", "json", "a.jsx"]);
        expect(inOrder(result)).toEqual(inFile("a.jsx", [...own, error]));
        expect(result.exitCode).toBe(1);
      });
    });
  });
});

describe.concurrent("with an ESLint config", () => {
  const config = (rule: string, severity: string) => ({
    "eslint.config.mjs": `
      import mini from "./plugin.mjs";
      export default [{ plugins: { mini }, rules: { "no-debugger": "warn", "mini/${rule}": "${severity}" } }];
    `,
  });

  // All of this is what ESLint 10.12 prints after "Oops! Something went wrong!" and before the stack.
  test.each(["warn", "error"])("a JavaScript rule set to %s that throws in a listener ends the run", async severity => {
    const { stdout, stderr, exitCode } = await lint({ ...files, ...config("in-listener", severity) }, names);
    expect(stderr).toContain(
      `rror: allowance file 'allow.json' is missing\nOccurred while linting <dir>/a.js:1\nRule: "mini/in-listener"\n`,
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  const loading = (name: string) => `Error while loading rule 'mini/create-throws-${name}': `;
  test.each([
    ["error", loading("error") + "real error"],
    ["type-error", loading("type-error") + "real type error"],
    ["empty-message", loading("empty-message")],
    // ESLint rewrites the `message` of the value it caught, and these don't have one.
    ["string", "Cannot create property 'message' on string 'just a string'"],
    ["number", "Cannot create property 'message' on number '5'"],
    ["symbol", "Cannot create property 'message' on symbol 'Symbol(s)'"],
    ["undefined", "Cannot read properties of undefined (reading 'message')"],
    ["null", "Cannot read properties of null (reading 'message')"],
  ])("a JavaScript rule that throws in create() ends the run: %s", async (name, message) => {
    const { stdout, stderr, exitCode } = await lint({ ...files, ...config(`create-throws-${name}`, "warn") }, names);
    expect(stderr).toContain(`rror: ${message}\nOccurred while linting <dir>/a.js\n`);
    expect(stderr).not.toContain("Rule:");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });
});

describe.concurrent("a pattern in a rule's options", () => {
  const ts = "@typescript-eslint/";
  const eslintConfig = (rule: string, options: unknown[]) => {
    const rules = { [rule]: ["error", ...options] };
    const parserOptions = { sourceType: "module", ecmaVersion: 2022 };
    return rule.includes("/")
      ? { ".eslintrc.json": JSON.stringify({ root: true, parserOptions, plugins: [dirname(rule)], rules }) }
      : { "eslint.config.mjs": `export default [{ rules: ${JSON.stringify(rules)} }];` };
  };
  const oxlintConfig = (rule: string, options: unknown[]) => {
    const rules = { [rule]: ["error", ...options] };
    const plugins = ["typescript", "react", "node", "unicorn", "jest"];
    return { ".oxlintrc.json": JSON.stringify({ plugins, categories: { correctness: "off" }, rules }) };
  };

  // ESLint 10.12 exits with 2 as well.
  test.each<[rule: string, options: unknown[], regex: string]>([
    ["capitalized-comments", ["always", { block: { ignorePattern: "(" } }], "/^\\s*(?:()/u"],
    [
      "capitalized-comments",
      ["always", { block: { ignorePattern: "[" }, line: { ignorePattern: "(" } }],
      "/^\\s*(?:()/u",
    ],
    ["default-case", [{ commentPattern: "(" }], "/(/u"],
    ["dot-notation", [{ allowPattern: "(" }], "/(/u"],
    ["id-length", [{ exceptionPatterns: ["a", "("] }], "/(/u"],
    ["id-match", ["("], "/(/u"],
    ["new-cap", [{ capIsNewExceptionPattern: "(" }], "/(/u"],
    ["new-cap", [{ newIsCapExceptionPattern: "(" }], "/(/u"],
    ["no-fallthrough", [{ commentPattern: "(" }], "/(/u"],
    ["no-inline-comments", [{ ignorePattern: "(" }], "/(/u"],
    ["no-restricted-imports", [{ patterns: [{ regex: "(" }] }], "/(/iu"],
    ["no-unused-vars", [{ argsIgnorePattern: "(" }], "/(/u"],
    ["no-unused-vars", [{ caughtErrorsIgnorePattern: "(" }], "/(/u"],
    ["no-unused-vars", [{ destructuredArrayIgnorePattern: "(" }], "/(/u"],
    ["object-shorthand", ["always", { methodsIgnorePattern: "(" }], "/(/u"],
    [ts + "ban-ts-comment", [{ "ts-ignore": { descriptionFormat: "(" } }], "/(/"],
    [ts + "dot-notation", [{ allowPattern: "(" }], "/(/u"],
    [ts + "naming-convention", [{ selector: "default", format: null, filter: "(" }], "/(/u"],
    [ts + "naming-convention", [{ selector: "default", format: null, filter: { regex: "(", match: true } }], "/(/u"],
    [ts + "naming-convention", [{ selector: "default", format: null, custom: { regex: "(", match: true } }], "/(/u"],
    [ts + "no-empty-object-type", [{ allowWithName: "(" }], "/(/u"],
    [ts + "no-require-imports", [{ allow: ["("] }], "/(/u"],
    [ts + "no-restricted-imports", [{ patterns: [{ regex: "(", caseSensitive: true }] }], "/(/u"],
    [ts + "no-unused-vars", [{ varsIgnorePattern: "(" }], "/(/u"],
    [ts + "no-var-requires", [{ allow: ["("] }], "/(/u"],
    [ts + "switch-exhaustiveness-check", [{ defaultCaseCommentPattern: "(" }], "/(/u"],
    ["import/no-absolute-path", [{ ignore: ["("] }], "/(/"],
    ["import/no-cycle", [{ ignore: ["("] }], "/(/"],
    ["import/no-relative-packages", [{ ignore: ["("] }], "/(/"],
    ["import/no-relative-parent-imports", [{ ignore: ["("] }], "/(/"],
    ["import/no-unresolved", [{ ignore: ["("] }], "/(/"],
    ["react-hooks/exhaustive-deps", [{ additionalHooks: "(" }], "/(/"],
  ])("ends the run if it's invalid: %s %j", async (rule, options, regex) => {
    const { stdout, stderr, exitCode, tidy } = await lint({ ...eslintConfig(rule, options), "a.js": "a;\n" }, ["a.js"]);
    expect(stderr).toEndWith(
      tidy(`error: SyntaxError: Error while loading rule '${rule}': Invalid regular expression: ${regex}: `) +
        "Unterminated group\nOccurred while linting <dir>/a.js\n",
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  // ESLint compiles these when it needs them.
  test.each<[rule: string, options: unknown[], needs: string, doesNotNeed: string]>([
    ["camelcase", [{ allow: ["a_b", "^("] }], "let b_c;", "let a_b;"],
    ["handle-callback-err", ["^("], "function f(err) {}", "function f() {}"],
    ["no-param-reassign", [{ props: true, ignorePropertyModificationsForRegex: ["^("] }], "a => a.b++;", "a => a.b;"],
    ["no-restricted-exports", [{ restrictedNamedExportsPattern: "^(" }], "export const a = 1;", "export default 1;"],
    [
      "no-restricted-exports",
      [{ restrictedNamedExportsPattern: "^(" }],
      'export { a } from "a";',
      'export * from "a";',
    ],
    [
      "no-restricted-imports",
      [{ patterns: [{ group: ["a"], importNamePattern: "^(" }] }],
      'import "a";',
      'import "b";',
    ],
    [
      "no-restricted-imports",
      [{ patterns: [{ regex: "^a$", importNames: ["b"], importNamePattern: "^(" }] }],
      'import { c } from "a";',
      'import { c } from "b";',
    ],
    [
      "no-restricted-imports",
      [{ patterns: [{ group: ["a"], allowImportNamePattern: "^(" }] }],
      'export * from "a";',
      'export * from "b";',
    ],
    [
      ts + "no-restricted-imports",
      [{ patterns: [{ group: ["a"], importNamePattern: "^(", allowTypeImports: true }] }],
      'import { b } from "a";',
      'import type { b } from "a";',
    ],
  ])("ends the run once it's needed: %s %j", async (rule, options, needs, doesNotNeed) => {
    const files = { ...eslintConfig(rule, options), "a.js": needs + "\n", "b.js": doesNotNeed + "\n" };
    const parser = rule.startsWith(ts) ? ["--parser", ts + "parser"] : [];
    const [thrown, fine] = await Promise.all([lint(files, ["a.js"]), lint(files, [...parser, "-f", "unix", "b.js"])]);
    expect(thrown.stderr).toBe(
      "error: SyntaxError: Invalid regular expression: /^(/u: Unterminated group\n" +
        `Occurred while linting <dir>/a.js:1\nRule: "${rule}"\n`,
    );
    expect([thrown.exitCode, fine.stdout, fine.exitCode]).toEqual([2, "", 0]);
  });

  test.each<[rule: string, options: unknown[]]>([
    ["id-match", ["\\p{Script=Hrkt}"]],
    ["camelcase", [{ allow: ["\\p{Script=Hrkt}"] }]],
  ])("is invalid if only the engine rejects it: %s", async (rule, options) => {
    const files = { ...eslintConfig(rule, options), "a.js": "let a_b;\n" };
    const { stderr, exitCode, tidy } = await lint(files, ["a.js"]);
    expect(stderr).toContain(tidy("Invalid regular expression: /\\p{Script=Hrkt}/u: Invalid property name\n"));
    expect(exitCode).toBe(2);
  });

  test("can't close a group that it hasn't opened", async () => {
    const { stderr, exitCode } = await lint({ ...eslintConfig("id-match", ["(?i)a)|(b"]), "a.js": "a;\n" }, ["a.js"]);
    expect(stderr).toContain("Invalid regular expression: /(?i)a)|(b/u: Invalid group\n");
    expect(exitCode).toBe(2);
  });

  // ESLint 10.12 reports the same.
  test.each<[rule: string, options: unknown[], reported: string, fine: string]>([
    ["no-inline-comments", [{ ignorePattern: "^\\p{WSpace}+b" }], "a; // a", "a; // b"],
    ["id-match", ["^\\P{WSpace}$"], "let ab;", "let a;"],
    ["import/no-absolute-path", [{ ignore: ["^/b[^\uD800]"] }], 'import "/a/a";', 'import "/b/a";'],
    [
      ts + "naming-convention",
      [{ selector: "variable", format: ["UPPER_CASE"], filter: "^a[^\uD800]" }],
      "let ab;",
      "let ba;",
    ],
  ])("is valid if V8 takes it: %s %j", async (rule, options, reported, fine) => {
    const files = { ...eslintConfig(rule, options), "a.js": reported + "\n", "b.js": fine + "\n" };
    const { stdout, exitCode } = await lint(files, ["-f", "unix", "a.js", "b.js"]);
    expect(stdout.match(/\w\.js(?=:\d)/g)).toEqual(["a.js"]);
    expect(exitCode).toBe(1);
  });

  test("ends the run in a comment", async () => {
    const files = { "eslint.config.mjs": "export default [{}];", "a.js": '/* eslint id-match: ["error", "("] */\n' };
    const { stdout, stderr, exitCode } = await lint(files, ["a.js"]);
    expect(stderr).toBe(
      "error: SyntaxError: Error while loading rule 'id-match': Invalid regular expression: /(/u: Unterminated group\n" +
        "Occurred while linting <dir>/a.js\n",
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  test.each([
    ['{ rules: { "id-match": ["off", "("] } }', []],
    ['{ rules: { "id-match": ["warn", "("] } }', ["--quiet"]],
    ['{}, { files: ["b.js"], rules: { "id-match": ["error", "("] } }', []],
  ])("doesn't matter if the rule doesn't run: %s %j", async (config, flags) => {
    const files = { "eslint.config.mjs": `export default [${config}];`, "a.js": "a;\n" };
    const { stdout, exitCode } = await lint(files, [...flags, "-f", "unix", "a.js"]);
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  });

  test.each([
    ["id-match", `"("`, "/(/u"],
    ["promise/param-names", `{ resolvePattern = "(" }`, "/(/"],
  ])("is an error in bunfig.toml: %s %s", async (rule, options, regex) => {
    const bunfig = `[lint.rules]\n"${rule}" = ["warn", ${options}]\n`;
    const { stdout, stderr, exitCode } = await lint({ "bunfig.toml": bunfig, "a.js": "export {};\n" }, ["a.js"]);
    expect(stderr).toContain(
      `error: Invalid options for ${rule}\n  Invalid regular expression: ${regex}: Unterminated group\n` +
        `    at bunfig.toml:2:${rule.length + 15}\n`,
    );
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
  });

  // oxlint 1.87 reports the same. ESLint rejects these patterns.
  describe.each([
    ["oxlint", oxlintConfig],
    ["ESLint", eslintConfig],
  ])("can have a leading (?i) and needless escapes with a config for %s", (_, config) => {
    test.each<[rule: string, options: unknown[], reported: string, fine: string]>([
      ["no-restricted-imports", [{ patterns: [{ regex: "^@a/b\\-" }] }], 'import "@a/b-c";', 'import "@a/bc";'],
      ["no-restricted-imports", [{ patterns: [{ regex: "(?i)^@A/" }] }], 'import "@a/b";', 'import "@b/a";'],
      [
        "no-restricted-imports",
        [{ patterns: [{ group: ["a"], importNamePattern: "^\\_" }] }],
        'import { _b } from "a";',
        'import { b } from "a";',
      ],
      ["no-restricted-exports", [{ restrictedNamedExportsPattern: "\\_$" }], "export let a_;", "export let a;"],
      ["no-unused-vars", [{ varsIgnorePattern: "^\\p{Lu}\\_" }], "let a_;", "let A_;"],
      ["no-unused-vars", [{ varsIgnorePattern: "^a\\\\\\_|^b" }], "let a_;", "let b;"],
      ["id-length", [{ exceptionPatterns: ["(?i)^A$|^B$"] }], "let c;", "let b;"],
      ["id-match", ["^[a-z\\_]+$"], "let A = 1;", "let a_b = 1;"],
      ["capitalized-comments", ["always", { ignorePattern: "(?i)WEB\\-" }], "// webpack", "// web-pack"],
      [
        ts + "ban-ts-comment",
        [{ "ts-ignore": { descriptionFormat: "(?i)^: \\p{L}+ B$" } }],
        "// @ts-ignore: 1 b",
        "// @ts-ignore: a b",
      ],
      [ts + "no-require-imports", [{ allow: ["(?i)^B\\-"] }], 'require("a-a");', 'require("b-a");'],
      [
        "react-hooks/exhaustive-deps",
        [{ additionalHooks: "(?i)^USEA$" }],
        "function A(a) { useA(() => a, []); }",
        "function A(a) { useB(() => a, []); }",
      ],
      [
        "no-param-reassign",
        [{ props: true, ignorePropertyModificationsForRegex: ["^\\_"] }],
        "a => a.b++;",
        "_ => _.b++;",
      ],
    ])("%s %j", async (rule, options, reported, fine) => {
      const [a, b] = rule.startsWith(ts) ? ["a.ts", "b.ts"] : ["a.js", "b.js"];
      const files = { ...config(rule, options), [a]: reported + "\n", [b]: fine + "\n" };
      const { stdout, exitCode } = await lint(files, ["-f", "unix", a, b]);
      expect(stdout.match(/\w\.[jt]s(?=:\d)/g)).toEqual([a]);
      expect(exitCode).toBe(1);
    });
  });

  // oxlint 1.87 reports the same.
  test.each<[rule: string, options: unknown[], reported: string, fine: string]>([
    ["node/handle-callback-err", ["^\\p{Ll}\\_"], "function f(a_) {}", "function f(A_) {}"],
    [
      "unicorn/catch-error-name",
      [{ ignore: ["^\\p{Ll}\\_"] }],
      "try {} catch (A_) { A_; }",
      "try {} catch (a_) { a_; }",
    ],
    ["jest/valid-title", [{ mustMatch: "(?i)^A" }], 'it("b", () => {});', 'it("a", () => {});'],
  ])("means the same in the rules of oxlint's plugins: %s %j", async (rule, options, reported, fine) => {
    const files = { ...oxlintConfig(rule, options), "a.test.js": reported + "\n", "b.test.js": fine + "\n" };
    const { stdout, exitCode } = await lint(files, ["-f", "unix", "a.test.js", "b.test.js"]);
    expect(stdout.match(/\w\.test\.js(?=:\d)/g)).toEqual(["a.test.js"]);
    expect(exitCode).toBe(1);
  });

  test("is printed as it's written", async () => {
    const files = { ...eslintConfig("no-unused-vars", [{ varsIgnorePattern: "(?i)^\\_" }]), "a.js": "let a;\n" };
    const { stdout, exitCode } = await lint(files, ["-f", "unix", "a.js"]);
    expect(stdout).toContain("Allowed unused vars must match /(?i)^\\_/u.");
    expect(exitCode).toBe(1);
  });

  // oxlint 1.87 goes on without an invalid one here, or doesn't have the rule. JavaScript would read the valid ones as
  // something else.
  test.each<[rule: string, options: unknown[], code: string]>([
    ["no-restricted-imports", [{ patterns: [{ regex: "(" }] }], 'import "a";'],
    [
      "no-restricted-imports",
      [{ patterns: [{ group: ["a"], importNames: ["b"], importNamePattern: "(" }] }],
      'import { c } from "a";',
    ],
    ["typescript/dot-notation", [{ allowPattern: "(" }], "a;"],
    ["typescript/naming-convention", [{ selector: "default", format: null, filter: "(" }], "a;"],
    ["typescript/switch-exhaustiveness-check", [{ defaultCaseCommentPattern: "(" }], "a;"],
    ["id-match", ["^\\pL+$"], "let a = 1;"],
    ["id-match", ["^[[:alpha:]]+$"], "let a = 1;"],
    ["id-match", ["\\<a\\>"], "let a = 1;"],
    ["no-restricted-exports", [{ restrictedNamedExportsPattern: "^\\pN" }], "export let pN;"],
    ["typescript/ban-ts-comment", [{ "ts-ignore": { descriptionFormat: "(?i)\\A: a b" } }], "// @ts-ignore: a b"],
  ])("never ends the run with an oxlint config: %s %j", async (rule, options, code) => {
    const result = await lint({ ...oxlintConfig(rule, options), "a.ts": code + "\n" }, ["-f", "json", "a.ts"]);
    expect(diagnostics(result)).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});

test.concurrent("without a config, a native rule that throws ends the run", async () => {
  const element = 'const a = (\n  <b\n    c="d"\n  >\n    <e />\n  </b>\n);\n';
  const { stdout, stderr, exitCode } = await lint({ "a.jsx": element }, ["--rule", 'react/jsx-indent: ["warn", -1]']);
  expect(stderr).toBe(
    `error: RangeError: Invalid count value: -1\nOccurred while linting <dir>/a.jsx:2\nRule: "react/jsx-indent"\n`,
  );
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 2 });
});
