// Turns other plugins' rule tests into `fixtures/<plugin>/<rule>.json`, in the format README.md describes. Each case
// records what the real plugin reports under real ESLint.
//
//   export ESLINT_DIR=<eslint> TYPESCRIPT_ESLINT_DIR=<typescript-eslint, built> OXC_DIR=<oxc> OXLINT_BIN=<oxlint>
//   export REACT_DIR=<facebook/react> ESLINT_PLUGIN_IMPORT_DIR=<import-js/eslint-plugin-import, installed>
//   export ESLINT_PLUGIN_IMPORT_X_DIR=<un-ts/eslint-plugin-import-x> ESLINT_PLUGIN_N_DIR=<eslint-community/eslint-plugin-n, installed>
//   export ESLINT_PLUGIN_REACT_DIR=<jsx-eslint/eslint-plugin-react, installed>
//   export ESLINT_PLUGIN_JSX_A11Y_DIR=<eslint-plugin-jsx-a11y as published, installed: it has its tests>
//   export NEXT_DIR=<vercel/next.js> ESLINT_PLUGIN_NEXT_DIR=<@next/eslint-plugin-next as published, installed>
//   export ESLINT_CONFIG_NEXT_DIR=<eslint-config-next of the same version, installed next to `next`>   # for `jsx-a11y/*`, `nextjs/*`
//   node extract-plugins.ts [--out <fixtures>] [<plugin>/<rule>..]            # `jsx-a11y/*`, `nextjs/*`: all that are recorded
//   node extract-plugins.ts --cases <cases.json> --out <dir> <plugin>/<rule>     # your own inputs, see `extra-cases.ts`
//
// A rule's cases come from these sources, valid cases first:
// 1. The plugin's own tests. Its `RuleTester` is replaced by one that records the cases.
// 2. For `import`, eslint-plugin-import-x's tests for the same rule.
// 3. oxlint's tests for its port of the rule (`name` has the case's origin). oxlint's expectations aren't used.
//
// Only two parsers are used here, espree and typescript-eslint's. A case that upstream tests with a Babel parser or an
// old typescript-eslint is linted with espree with JSX on, and again as `file.tsx` with typescript-eslint, which is how
// most code these rules see is parsed. A case that neither can parse (Flow) is skipped.
//
// `oxc/*` has no ESLint plugin, so the oxlint binary is the oracle. A message's location is its diagnostic's first
// label, which is also where oxlint looks for a comment that disables the rule.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  compareWithUpstream,
  jsonPart,
  nullIfEmpty,
  onePassOutput,
  requiredEnv,
  toFixtureMessages,
  toFixtureMeta,
  writeJson,
  type FixtureCase,
  type FixtureMeta,
  type LintMessage,
  type RuleModule,
} from "./shared.ts";

type Config = Record<string, any>;

/** A case before it's linted. */
interface Raw {
  valid: boolean;
  name: string | null;
  code: string;
  options?: unknown[];
  filename?: string;
  /** The directory of the project that the case is linted in, if not the project's root. */
  cwd?: string;
  settings?: Config;
  /** `ecmaVersion`, `sourceType`, `globals`, `parserOptions`, and `parser`: "espree" or "typescript". */
  languageOptions?: Config;
  /** Upstream's parser, if it's neither of those. */
  foreignParser?: string;
  /** Upstream's original case, for comparing the result with its assertions. */
  upstream?: Config;
}

const ALL = [
  "react-hooks/rules-of-hooks",
  "react-hooks/exhaustive-deps",
  "oxc/no-accumulating-spread",
  "import/no-mutable-exports",
  "import/no-cycle",
  "import/no-restricted-paths",
  "n/no-unsupported-features/es-builtins",
  "n/no-unsupported-features/es-syntax",
  "n/no-unsupported-features/node-builtins",
  "n/no-process-exit",
  "react/jsx-no-leaked-render",
];

let out = join(import.meta.dirname, "fixtures");
let casesFile: string | undefined;
const wanted: string[] = [];
for (let argv = process.argv.slice(2), i = 0; i < argv.length; i++) {
  if (argv[i] === "--out") out = resolve(argv[++i]);
  else if (argv[i] === "--cases") casesFile = resolve(argv[++i]);
  else wanted.push(argv[i]);
}

const eslintDir = realpathSync(requiredEnv("ESLINT_DIR"));
const requireFromEslint = createRequire(join(eslintDir, "package.json"));
const { Linter, SourceCodeFixer } = requireFromEslint("./lib/linter");
const { interpolate } = requireFromEslint("./lib/linter/interpolate");
const { FlatConfigArray } = requireFromEslint("./lib/config/flat-config-array");
const espree = requireFromEslint("espree");
const typescriptParser = requireFromEslint("@typescript-eslint/parser");
const scratch = mkdtempSync(join(tmpdir(), "extract-plugins-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Loading upstream's tests
// ---------------------------------------------------------------------------

interface Run {
  title: string;
  rule: RuleModule;
  config: Config;
  valid: (string | Config)[];
  invalid: Config[];
}

const runs: Run[] = [];

class RecordingRuleTester {
  config: Config;
  constructor(config: Config = {}) {
    this.config = config;
  }
  static setDefaultConfig() {}
  static describe: unknown;
  static it: unknown;
  static itOnly: unknown;
  run(title: string, rule: RuleModule, tests: { valid: (string | Config)[]; invalid: Config[] }) {
    runs.push({ title, rule, config: this.config, valid: tests.valid ?? [], invalid: tests.invalid ?? [] });
  }
}

/** Loads the CommonJS module `file`. A `require` of a name in `stubs` returns the stub. */
function requireWithStubs(
  file: string,
  stubs: Record<string, unknown>,
  globals: Record<string, unknown> = {},
): unknown {
  const module = Module as any;
  const [load, resolveFilename] = [module._load, module._resolveFilename];
  module._resolveFilename = function (request: string, ...rest: unknown[]) {
    return request in stubs ? `stub:${request}` : resolveFilename.call(this, request, ...rest);
  };
  module._load = function (request: string, ...rest: unknown[]) {
    const name = request.replace(/^stub:/, "");
    return name in stubs ? stubs[name] : load.call(this, request, ...rest);
  };
  const run = (_: string, body: () => void) => body();
  Object.assign(globalThis, {
    describe: run,
    context: run,
    it: () => {},
    before: () => {},
    after: () => {},
    ...globals,
  });
  try {
    return createRequire(file)(file);
  } finally {
    module._load = load;
    module._resolveFilename = resolveFilename;
  }
}

/** Bundles a module (possibly TypeScript) into one CommonJS file. Pass `directory` if it has to resolve packages. */
function bundleFile(entry: string, name: string, directory = scratch, external = ["eslint"]): string {
  const file = join(directory, `${name}.cjs`);
  const packages = directory === scratch ? external.map(it => `--external=${it}`) : ["--packages=external"];
  execFileSync("bun", ["build", entry, "--target=node", "--format=cjs", `--outfile=${file}`, ...packages], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  return file;
}

function bundle(entry: string, name: string, directory?: string): any {
  const file = bundleFile(entry, name, directory);
  return createRequire(file)(file);
}

// ---------------------------------------------------------------------------
// react-hooks
// ---------------------------------------------------------------------------

function reactHooks(rule: string): { rule: RuleModule; cases: Raw[] } {
  const root = join(realpathSync(requiredEnv("REACT_DIR")), "packages/eslint-plugin-react-hooks");
  const [source, test] =
    rule === "rules-of-hooks" ? ["RulesOfHooks", "ESLintRulesOfHooks"] : ["ExhaustiveDeps", "ESLintRuleExhaustiveDeps"];
  const module: RuleModule = bundle(join(root, `src/rules/${source}.ts`), source).default;
  if (casesFile) return { rule: module, cases: [] };
  const parser = (name: string) => ({ foreignParser: name });
  runs.length = 0;
  requireWithStubs(
    join(root, `__tests__/${test}-test.js`),
    {
      "eslint-v7": { RuleTester: RecordingRuleTester },
      "eslint-v9": { RuleTester: RecordingRuleTester },
      "eslint-plugin-react-hooks": { default: { rules: { [rule]: module } } },
      "babel-eslint": parser("babel"),
      "@babel/eslint-parser": parser("babel"),
      "hermes-eslint": parser("hermes"),
      "@typescript-eslint/parser-v2": parser("typescript"),
      "@typescript-eslint/parser-v3": parser("typescript"),
      "@typescript-eslint/parser-v4": parser("typescript"),
      "@typescript-eslint/parser-v5": parser("typescript"),
    },
    { __EXPERIMENTAL__: true },
  );
  // The parsers each case is tested with. The runs share their case objects, so the object is the key.
  const parsers = new Map<Config, { valid: boolean; parsers: Set<string> }>();
  for (const run of runs) {
    const name: string | undefined = run.config.languageOptions?.parser?.foreignParser;
    // The runs with ESLint 7 have the same cases.
    if (!name) continue;
    for (const valid of [true, false]) {
      for (const item of valid ? run.valid : run.invalid) {
        if (typeof item === "string") throw new Error("a case that is a string");
        if (!parsers.has(item)) parsers.set(item, { valid, parsers: new Set() });
        parsers.get(item)!.parsers.add(name);
      }
    }
  }
  const cases: Raw[] = [];
  for (const [item, { valid, parsers: names }] of parsers) {
    const base = { valid, code: item.code, options: item.options, settings: item.settings, upstream: item };
    if (names.has("babel")) {
      cases.push({ ...base, name: item.name ?? null });
      cases.push({ ...base, name: "with the parser of typescript-eslint", languageOptions: { parser: "typescript" } });
    } else if (names.has("typescript")) {
      cases.push({ ...base, name: item.name ?? null, languageOptions: { parser: "typescript" } });
    } else {
      cases.push({ ...base, name: item.name ?? null, foreignParser: "hermes-eslint" });
    }
  }
  return { rule: module, cases };
}

// ---------------------------------------------------------------------------
// import
// ---------------------------------------------------------------------------

/** The settings from the plugin's `flatConfigs.typescript`. Without them it doesn't read TypeScript files. */
const IMPORT_TYPESCRIPT_SETTINGS = {
  "import/extensions": [".ts", ".cts", ".mts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"],
  "import/external-module-folders": ["node_modules", "node_modules/@types"],
  "import/parsers": { "@typescript-eslint/parser": [".ts", ".cts", ".mts", ".tsx"] },
  "import/resolver": { node: { extensions: [".ts", ".cts", ".mts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"] } },
};

/** Copies the files that the `import/*` cases are linted as, and the files they import. */
function copyImportProject(): string {
  const project = join(out, "import-project");
  if (casesFile) return join(import.meta.dirname, "fixtures/import-project");
  const files = join(realpathSync(requiredEnv("ESLINT_PLUGIN_IMPORT_DIR")), "tests/files");
  rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  for (const name of ["cycles", "restricted-paths", "bar.js", "package.json"])
    cpSync(join(files, name), join(project, name), { recursive: true });
  const oxlintCycles = join(realpathSync(requiredEnv("OXC_DIR")), "crates/oxc_linter/fixtures/import/cycles");
  for (const name of ["typescript", "issue_21252"])
    cpSync(join(oxlintCycles, name), join(project, "cycles", name), { recursive: true });
  return project;
}

/** Makes the paths in `options` relative to `files`, a case's working directory. Upstream's start at its root. */
function inProject(options: unknown[] | undefined, files: string): unknown[] | undefined {
  const text = JSON.stringify(options)?.replaceAll(JSON.stringify(files + "/").slice(1, -1), "");
  return text === undefined
    ? undefined
    : JSON.parse(text.replaceAll('"./tests/files/', '"./').replaceAll('"tests/files/', '"'));
}

function importPlugin(rule: string): { rule: RuleModule; cases: Raw[]; cwd: string } {
  const root = realpathSync(requiredEnv("ESLINT_PLUGIN_IMPORT_DIR"));
  const built = join(root, "node_modules/.extract-plugins");
  mkdirSync(built, { recursive: true });
  const module: RuleModule = bundle(join(root, `src/rules/${rule}.js`), rule, built);
  const cwd = copyImportProject();
  if (casesFile) return { rule: module, cases: [], cwd };
  const parser = (name: string) => ({ foreignParser: name });
  runs.length = 0;
  const before = process.cwd();
  process.chdir(root);
  try {
    requireWithStubs(bundleFile(join(root, `tests/src/rules/${rule}.js`), `${rule}.test`, built), {
      // These versions make `tests/src/utils.js` pick a Babel parser every time.
      "eslint/package.json": { version: "9.99.0" },
      eslint: { RuleTester: RecordingRuleTester },
      "typescript/package.json": { version: "5.9.0" },
      "@typescript-eslint/parser/package.json": { version: "8.71.1" },
      [`rules/${rule}`]: module,
      espree: parser("espree"),
      "babel-eslint": parser("babel"),
      "@babel/eslint-parser": parser("babel"),
      "@typescript-eslint/parser": parser("typescript"),
    });
  } finally {
    process.chdir(before);
  }
  const files = join(root, "tests/files");
  const cases: Raw[] = [];
  for (const run of runs) {
    for (const valid of [true, false]) {
      for (const item of valid ? run.valid : run.invalid) {
        if (typeof item === "string") throw new Error("a case that is a string");
        const { parser: used, ...languageOptions } = { ...run.config.languageOptions, ...item.languageOptions };
        const name: string = used?.foreignParser ?? "espree";
        // Drop Babel's options, and the version, which only espree reads.
        if (name === "babel") (delete languageOptions.parserOptions, delete languageOptions.ecmaVersion);
        cases.push({
          valid,
          name: item.name ?? null,
          code: item.code,
          options: inProject(item.options, files),
          filename: isAbsolute(item.filename) ? relative(files, item.filename) : item.filename,
          settings: item.settings,
          languageOptions: { ...languageOptions, parser: name === "typescript" ? "typescript" : "espree" },
          foreignParser: name === "babel" ? "babel-eslint" : undefined,
          upstream: item,
        });
      }
    }
  }
  return { rule: module, cases, cwd };
}

/** oxlint's cases for `import/<rule>`. A case's filename is the next `change_rule_path(..)` after its line. */
function oxlintImportCases(rule: string): Raw[] {
  const path = `import/${rule.replaceAll("-", "_")}.rs`;
  const file = join(realpathSync(requiredEnv("OXC_DIR")), "crates/oxc_linter/src/rules", path);
  if (!existsSync(file)) return [];
  const source = readFileSync(file, "utf8");
  const paths = [...source.matchAll(/\.change_rule_path\("([^"]+)"\)/g)].map(it => ({
    line: source.slice(0, it.index).split("\n").length,
    path: it[1],
  }));
  // `ignoreTypes: false` only exists in oxlint, so there's no oracle for it.
  const judged = oxlintCases(path).filter(it => (it.options?.[0] as Config | undefined)?.ignoreTypes !== false);
  return judged.map(it => {
    const line = Number(/:(\d+) /.exec(it.name!)![1]);
    return {
      ...it,
      filename: paths.find(it => it.line > line)?.path ?? "foo.js",
      settings: rule === "no-cycle" ? IMPORT_TYPESCRIPT_SETTINGS : undefined,
    };
  });
}

// ---------------------------------------------------------------------------
// n
// ---------------------------------------------------------------------------

/** Copies the directories whose `package.json` sets the supported Node.js versions. */
function copyNodeProject(root: string): string {
  const project = join(out, "n-project");
  if (casesFile) return join(import.meta.dirname, "fixtures/n-project");
  rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  for (const name of ["no-unsupported-features--ecma", "no-unsupported-features"]) {
    cpSync(join(root, "tests/fixtures", name), join(project, name), { recursive: true });
  }
  return project;
}

function nodePlugin(rule: string): { rule: RuleModule; cases: Raw[]; cwd: string } {
  const root = realpathSync(requiredEnv("ESLINT_PLUGIN_N_DIR"));
  const cwd = copyNodeProject(root);
  // The bundle goes next to the test, which finds its fixtures relative to its own path.
  const directory = join(root, "tests/lib/rules", dirname(rule));
  const name = rule.slice(rule.indexOf("/") + 1);
  runs.length = 0;
  const globals = createRequire(join(root, "package.json"))("globals");
  /** Mirrors `RuleTester` in `tests/test-helpers.js`. */
  class NodeRuleTester extends RecordingRuleTester {
    constructor(config: Config = { languageOptions: {} }) {
      const { env, ...languageOptions } = config.languageOptions;
      if (env?.node === false) languageOptions.globals ??= {};
      const defaults = { ecmaVersion: 6, sourceType: "commonjs", globals: { ...globals.es2015, ...globals.node } };
      super({ ...config, languageOptions: { ...defaults, ...languageOptions } });
    }
    run(title: string, rule: RuleModule, tests: { valid: (string | Config)[]; invalid: Config[] }) {
      const isRun = (item: string | Config) => typeof item === "string" || !item.skip;
      super.run(title, rule, { valid: tests.valid.filter(isRun), invalid: tests.invalid.filter(isRun) });
    }
  }
  requireWithStubs(bundleFile(join(directory, `${name}.js`), `.extract-${name}`, directory), {
    "#test-helpers": { RuleTester: NodeRuleTester },
    // For a test that imports the helpers by file path.
    eslint: { RuleTester: RecordingRuleTester },
    "eslint/package.json": { version: requireFromEslint("./package.json").version },
    "eslint/use-at-your-own-risk": {},
    "@typescript-eslint/parser": { foreignParser: "typescript" },
  });
  const module = runs[0].rule;
  if (casesFile) return { rule: module, cases: [], cwd };
  const fixtures = join(root, "tests/fixtures");
  const cases: Raw[] = [];
  for (const run of runs) {
    for (const valid of [true, false]) {
      for (const given of valid ? run.valid : run.invalid) {
        const item = typeof given === "string" ? { code: given } : given;
        const { parser, ...languageOptions } = { ...run.config.languageOptions, ...item.languageOptions };
        cases.push({
          valid,
          name: item.name ?? null,
          code: item.code,
          options: item.options,
          filename: item.filename && isAbsolute(item.filename) ? relative(fixtures, item.filename) : item.filename,
          settings: item.settings,
          languageOptions: { ...languageOptions, parser: parser ? "typescript" : "espree" },
          upstream: item,
        });
      }
    }
  }
  return { rule: module, cases, cwd };
}

// ---------------------------------------------------------------------------
// react
// ---------------------------------------------------------------------------

/** Mirrors `minEcmaVersion` in `tests/helpers/parsers.js`. */
const REACT_FEATURES: Record<string, number> = {
  "class fields": 2022,
  "optional chaining": 2020,
  "nullish coalescing": 2020,
};

function reactPlugin(rule: string): { rule: RuleModule; cases: Raw[] } {
  const root = realpathSync(requiredEnv("ESLINT_PLUGIN_REACT_DIR"));
  const module: RuleModule = createRequire(join(root, "package.json"))(`./lib/rules/${rule}`);
  if (casesFile) return { rule: module, cases: [] };
  runs.length = 0;
  requireWithStubs(join(root, `tests/lib/rules/${rule}.js`), {
    "../../helpers/ruleTester": RecordingRuleTester,
    // `all` makes one case per parser that supports the case's `features`. The loop below does that instead.
    "../../helpers/parsers": { all: (tests: unknown[]) => tests },
    "eslint/package.json": { version: requireFromEslint("./package.json").version },
  });
  const cases: Raw[] = [];
  for (const run of runs) {
    for (const valid of [true, false]) {
      for (const given of valid ? run.valid : run.invalid) {
        const item = typeof given === "string" ? { code: given } : given;
        if (item.parser) throw new Error("a case with a parser of its own");
        const features: string[] = [item.features ?? []].flat();
        const { ecmaVersion, sourceType, ...parserOptions } = { ...run.config.parserOptions, ...item.parserOptions };
        const versions = [ecmaVersion, ...features.map(it => REACT_FEATURES[it])].filter(it => it !== undefined);
        const base = {
          valid,
          code: item.code,
          options: item.options,
          settings: item.settings,
          upstream: item,
          foreignParser: features.some(it => /^(flow|bind operator|do expressions)$/.test(it))
            ? "babel-eslint"
            : undefined,
        };
        const languageOptions = {
          ecmaVersion: versions.length > 0 ? Math.max(...versions) : undefined,
          sourceType,
          parserOptions,
        };
        if (!features.some(it => /^(no-default|decorators|ts|types)$/.test(it))) {
          cases.push({ ...base, name: item.name ?? null, languageOptions: { ...languageOptions, parser: "espree" } });
        }
        if (!features.some(it => /^(no-ts|no-ts-new|jsx namespace)$/.test(it))) {
          const name = "with the parser of typescript-eslint";
          cases.push({ ...base, name, languageOptions: { ...languageOptions, parser: "typescript" } });
        }
      }
    }
  }
  return { rule: module, cases };
}

// ---------------------------------------------------------------------------
// jsx-a11y
// ---------------------------------------------------------------------------

/** The rules that `eslint-config-next` turns on. The others are oxlint's, and the package runs them. */
const JSX_A11Y = [
  "alt-text",
  "aria-props",
  "aria-proptypes",
  "aria-unsupported-elements",
  "role-has-required-aria-props",
  "role-supports-aria-props",
];

/** `defaultLanguageOptions` in `__tests__/__util__/parserOptionsMapper.js` */
const JSX_A11Y_PARSER_OPTIONS = { ecmaFeatures: { experimentalObjectRestSpread: true, jsx: true } };

function jsxA11yPlugin(rule: string): { rule: RuleModule; cases: Raw[] } {
  const root = realpathSync(requiredEnv("ESLINT_PLUGIN_JSX_A11Y_DIR"));
  const requireFromPlugin = createRequire(join(root, "package.json"));
  const module: RuleModule = requireFromPlugin(`./lib/rules/${rule}`);
  if (casesFile) return { rule: module, cases: [] };
  // The tests import `src`, which the package doesn't have. `lib` is what it was compiled to.
  const tests = join(root, "__tests__/src/rules");
  // `all` is a package here, so that it isn't bundled and can be replaced.
  const source = readFileSync(join(tests, `${rule}-test.js`), "utf8")
    .replaceAll("'../../../src/", "'../../../lib/")
    .replace("'../../__util__/helpers/parsers'", "'jsx-a11y-tests/parsers'");
  const test = join(tests, `.extract-${rule}.js`);
  writeFileSync(test, source);
  runs.length = 0;
  /**
   * Upstream's `all` makes a case per parser, but `parserOptionsMapper` then drops the parser, so each is parsed by
   * espree. Here such a case is marked, and parsed by espree and by typescript-eslint. A case that doesn't go through
   * `all` is one of the thousands that a test generates from the tables of aria-query: only espree parses it.
   */
  const all = (tests: (string | Config)[]) =>
    tests.map(given => {
      const item = typeof given === "string" ? { code: given } : given;
      return { ...item, languageOptions: { ...item.languageOptions, allParsers: true } };
    });
  try {
    requireWithStubs(bundleFile(test, `.extract-${rule}`, tests), {
      eslint: { RuleTester: RecordingRuleTester },
      "eslint/package.json": { version: requireFromEslint("./package.json").version },
      "jsx-a11y-tests/parsers": { all },
      // Its cases are those of the `RuleTester`, checked one by one.
      tape: () => {},
    });
  } finally {
    rmSync(test);
    rmSync(join(tests, `.extract-${rule}.cjs`), { force: true });
  }
  const cases: Raw[] = [];
  for (const run of runs) {
    for (const valid of [true, false]) {
      for (const given of valid ? run.valid : run.invalid) {
        const item = typeof given === "string" ? { code: given } : given;
        const { ecmaVersion, sourceType, parserOptions, allParsers, ...others } = item.languageOptions ?? {};
        if (Object.keys(others).length > 0) throw new Error(`language options: ${Object.keys(others)}`);
        const base = {
          valid,
          code: item.code,
          options: item.options,
          settings: nullIfEmpty(item.settings) ?? undefined,
          upstream: item,
        };
        const languageOptions = {
          ecmaVersion,
          sourceType,
          parserOptions: { ...JSX_A11Y_PARSER_OPTIONS, ...parserOptions },
        };
        cases.push({ ...base, name: item.name ?? null, languageOptions: { ...languageOptions, parser: "espree" } });
        if (!allParsers) continue;
        const name = "with the parser of typescript-eslint";
        cases.push({ ...base, name, languageOptions: { ...languageOptions, parser: "typescript" } });
      }
    }
  }
  return { rule: module, cases };
}

// ---------------------------------------------------------------------------
// @next/next
// ---------------------------------------------------------------------------

/** The rules that `eslint-config-next` turns on: all of the plugin's. */
const NEXT = [
  "google-font-display",
  "google-font-preconnect",
  "inline-script-id",
  "next-script-for-ga",
  "no-assign-module-variable",
  "no-async-client-component",
  "no-before-interactive-script-outside-document",
  "no-css-tags",
  "no-document-import-in-page",
  "no-duplicate-head",
  "no-head-element",
  "no-head-import-in-document",
  "no-html-link-for-pages",
  "no-img-element",
  "no-location-assign-relative-destination",
  "no-page-custom-font",
  "no-script-component-in-head",
  "no-styled-jsx-in-document",
  "no-sync-scripts",
  "no-title-in-document-head",
  "no-typos",
  "no-unwanted-polyfillio",
];

/** The projects that the cases of `no-html-link-for-pages` are linted in. */
const NEXT_PROJECTS = ["with-app-dir", "with-custom-pages-dir", "with-nested-pages-dir", "without-pages-dir"];

/** Copies the directories that `no-html-link-for-pages` finds pages in. The other rules only read a file's path. */
function copyNextProject(tests: string): string {
  const project = join(out, "nextjs-project");
  if (casesFile) return join(import.meta.dirname, "fixtures/nextjs-project");
  for (const name of NEXT_PROJECTS) {
    rmSync(join(project, name), { recursive: true, force: true });
    cpSync(join(tests, name), join(project, name), { recursive: true });
  }
  return realpathSync(project);
}

/** Everything a test calls on what `expect()` and `jest.spyOn()` return. Nothing is asserted here. */
const ANYTHING: any = new Proxy(() => ANYTHING, { get: () => ANYTHING });

function nextPlugin(rule: string): { rule: RuleModule; cases: Raw[]; cwd: string } {
  const tests = join(realpathSync(requiredEnv("NEXT_DIR")), "test/unit/eslint-plugin-next");
  const package_ = realpathSync(requiredEnv("ESLINT_PLUGIN_NEXT_DIR"));
  const plugin = createRequire(join(package_, "package.json"))("./");
  const module: RuleModule = plugin.rules[rule];
  const cwd = copyNextProject(tests);
  if (casesFile) return { rule: module, cases: [], cwd };
  const cases: Raw[] = [];
  /** `no-html-link-for-pages` is tested with a `Linter` for each project, and the old kind of config. */
  class RecordingLinter {
    cwd: string;
    constructor(options: { cwd: string }) {
      this.cwd = relative(tests, options.cwd);
    }
    defineRules() {}
    verify(code: string, config: Config, options: { filename: string }) {
      const { ecmaVersion, sourceType, ...parserOptions } = config.parserOptions;
      cases.push({
        valid: true,
        name: null,
        code,
        options: config.rules[rule].slice(1),
        filename: options.filename,
        cwd: this.cwd,
        settings: config.settings,
        languageOptions: { ecmaVersion, sourceType, parserOptions },
      });
      // The tests look at the first message.
      return [{}];
    }
  }
  const each = (run: (name: string, body: Function) => void) =>
    Object.assign(run, {
      each: (rows: unknown[][]) => (name: string, body: Function) => rows.forEach(row => run(name, () => body(...row))),
    });
  const run = each((_, body) => body());
  runs.length = 0;
  const external = ["eslint", "@next/eslint-plugin-next", "assert"];
  requireWithStubs(
    bundleFile(join(tests, `${rule}.test.ts`), `${rule}.test`, scratch, external),
    {
      eslint: { RuleTester: RecordingRuleTester, Linter: RecordingLinter },
      "@next/eslint-plugin-next": plugin,
      assert: ANYTHING,
    },
    { describe: run, it: run, expect: ANYTHING, jest: ANYTHING, __dirname: tests },
  );
  const inProject = (value: unknown) =>
    value === undefined
      ? undefined
      : JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(tests).slice(1, -1), cwd));
  for (const it of cases)
    ((it.options = inProject(it.options) as unknown[]), (it.settings = inProject(it.settings) as Config));
  for (const run of runs) {
    for (const valid of [true, false]) {
      for (const given of valid ? run.valid : run.invalid) {
        const item = typeof given === "string" ? { code: given } : given;
        const merged = { ...run.config.languageOptions, ...item.languageOptions };
        const { ecmaVersion, sourceType, globals, parserOptions } = merged;
        const base = {
          valid,
          code: item.code,
          options: item.options,
          filename: item.filename,
          settings: item.settings,
          upstream: item,
        };
        const languageOptions = { ecmaVersion, sourceType, globals, parserOptions };
        // A case with a name is parsed by what its extension says.
        if (item.filename) {
          cases.push({ ...base, name: item.name ?? null, languageOptions });
          continue;
        }
        cases.push({ ...base, name: item.name ?? null, languageOptions: { ...languageOptions, parser: "espree" } });
        const name = "with the parser of typescript-eslint";
        cases.push({ ...base, name, languageOptions: { ...languageOptions, parser: "typescript" } });
      }
    }
  }
  return { rule: module, cases, cwd };
}

// ---------------------------------------------------------------------------
// oxlint's tests
// ---------------------------------------------------------------------------

function oxlintCases(path: string): Raw[] {
  const root = join(realpathSync(requiredEnv("OXC_DIR")), "crates/oxc_linter/src/rules");
  if (!existsSync(join(root, path))) return [];
  // extract-oxc.ts uses TypeScript syntax that Node.js can't strip, so run it with Bun.
  const program = `
    import { casesOfFile } from ${JSON.stringify(join(import.meta.dirname, "extract-oxc.ts"))};
    const stats = { parsed: 0, unparsed: 0, upstream: 0, duplicates: 0, kept: 0 };
    const cases = casesOfFile(await Bun.file(process.argv[1]).text(), process.argv[2], {}, stats, false);
    console.log(JSON.stringify({ cases, stats }));`;
  const printed = execFileSync("bun", ["-e", program, join(root, path), path], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const { cases, stats }: { cases: Config[]; stats: { unparsed: number } } = JSON.parse(printed);
  if (stats.unparsed > 0) console.error(`${path}: ${stats.unparsed} cases cannot be read`);
  return cases.map(it => ({ ...it, code: it.code, name: it.name ?? null, valid: / pass$/.test(it.name ?? "") }));
}

// ---------------------------------------------------------------------------
// Linting
// ---------------------------------------------------------------------------

// With the root as `cwd`, the config applies to a file in any directory.
const linter = new Linter({ configType: "flat", cwd: "/" });

interface Attempt {
  parser: "espree" | "typescript";
  filename: string;
  jsx: boolean;
}

function attempts(raw: Raw): Attempt[] {
  const parser = raw.languageOptions?.parser;
  const jsx = raw.languageOptions?.parserOptions?.ecmaFeatures?.jsx;
  if (raw.filename) {
    const isTypeScript = parser ? parser === "typescript" : /\.[cm]?tsx?$/.test(raw.filename);
    return [{ parser: isTypeScript ? "typescript" : "espree", filename: raw.filename, jsx: jsx ?? !isTypeScript }];
  }
  const typescript: Attempt[] = [
    { parser: "typescript", filename: "file.tsx", jsx: true },
    { parser: "typescript", filename: "file.ts", jsx: false },
  ];
  if (parser === "typescript") return typescript;
  const first: Attempt = { parser: "espree", filename: jsx === false ? "file.js" : "file.jsx", jsx: jsx ?? true };
  return parser === "espree" ? [first] : [first, ...typescript];
}

/** eslint-plugin-import resolves the names in `import/parsers` from its own directory, so pass an absolute path. */
function settingsToLintWith(settings: Config): Config {
  const parsers = settings["import/parsers"];
  if (!parsers?.["@typescript-eslint/parser"]) return settings;
  const { "@typescript-eslint/parser": extensions, ...others } = parsers;
  return {
    ...settings,
    "import/parsers": { ...others, [requireFromEslint.resolve("@typescript-eslint/parser")]: extensions },
  };
}

/** `ignoreTypes` is an oxlint-only option. `true` is what eslint-plugin-import always does, so drop it. */
function optionsToLintWith(id: string, options: unknown[]): unknown[] {
  if (id !== "import/no-cycle" || (options[0] as Config | undefined)?.ignoreTypes !== true) return options;
  const { ignoreTypes: _, ...others } = options[0] as Config;
  return [others];
}

/**
 * `project` is the directory that a case's file is in. With `readsCwd`, it's also what a rule gets as `context.cwd`,
 * or the case's own directory in it is.
 */
function record(id: string, rule: RuleModule, raw: Raw, project?: string, readsCwd = false): FixtureCase {
  // The prefix of `@next/next/no-img-element` is `@next/next`.
  const slash = id.startsWith("@") ? id.indexOf("/", id.indexOf("/") + 1) : id.indexOf("/");
  const [prefix, name] = [id.slice(0, slash), id.slice(slash + 1)];
  const cwd = project && raw.cwd ? join(project, raw.cwd) : project;
  const options = raw.options ?? [];
  const given = raw.languageOptions ?? {};
  let last: { attempt: Attempt; messages: LintMessage[]; parserOptions: Config } | undefined;
  for (const attempt of attempts(raw)) {
    const parserOptions = {
      ...given.parserOptions,
      ecmaFeatures: { ...given.parserOptions?.ecmaFeatures, jsx: attempt.jsx },
    };
    const config = {
      files: ["**"],
      plugins: { [prefix]: { rules: { [name]: rule } } },
      languageOptions: {
        parser: attempt.parser === "espree" ? espree : typescriptParser,
        ecmaVersion: given.ecmaVersion ?? "latest",
        sourceType: given.sourceType ?? "module",
        globals: given.globals ?? {},
        parserOptions,
      },
      settings: settingsToLintWith(raw.settings ?? {}),
      linterOptions: { reportUnusedDisableDirectives: "off" },
      rules: { [id]: ["error", ...optionsToLintWith(id, options)] },
    };
    const filename = cwd && !attempt.filename.startsWith("<") ? resolve(cwd, attempt.filename) : attempt.filename;
    // import/no-restricted-paths defaults `basePath` to `process.cwd()`.
    const before = process.cwd();
    if (cwd) process.chdir(cwd);
    let messages: LintMessage[];
    try {
      if (readsCwd) {
        // As the `RuleTester` does it, the config also applies to a file outside of the working directory.
        const configs = new FlatConfigArray([config], { basePath: "/" });
        configs.normalizeSync();
        messages = new Linter({ configType: "flat", cwd }).verify(raw.code, configs, { filename });
      } else {
        messages = linter.verify(raw.code, [config], { filename });
      }
    } finally {
      process.chdir(before);
    }
    last = { attempt, messages, parserOptions };
    if (!messages.some(it => it.fatal)) break;
  }
  const { attempt, messages, parserOptions } = last!;
  const fatal = messages.find(it => it.fatal);
  let skip: string | null = null;
  if (fatal) skip = raw.foreignParser ? `parser: ${raw.foreignParser}` : `fatal: ${fatal.message}`;
  const resolver = raw.settings?.["import/resolver"];
  const isNode =
    resolver === undefined ||
    resolver === "node" ||
    (typeof resolver === "object" && Object.keys(resolver).join() === "node");
  const isTypeScript =
    typeof resolver === "object" && Object.keys(resolver).join() === "eslint-import-resolver-typescript";
  if (!isNode && !(isTypeScript && id === "import/no-restricted-paths"))
    skip ??= `resolver: ${JSON.stringify(resolver)}`;
  const dropped: string[] = [];
  const jsonOptions = jsonPart(options, dropped, "options") as unknown[];
  const settings = jsonPart(raw.settings ?? {}, dropped, "settings") as Config;
  if (dropped.length > 0) skip ??= `not JSON-serializable: ${dropped.join(", ")}`;
  return {
    valid: raw.valid,
    name: raw.name,
    code: raw.code,
    filename: attempt.filename,
    ...(raw.cwd ? { cwd: raw.cwd } : {}),
    options: jsonOptions,
    languageOptions: {
      parser: attempt.parser,
      ecmaVersion: given.ecmaVersion ?? "latest",
      sourceType: given.sourceType ?? "module",
      globals: nullIfEmpty(given.globals),
      parserOptions: nullIfEmpty(jsonPart(parserOptions) as Config),
    },
    settings: nullIfEmpty(settings),
    typeAware: false,
    tsconfig: null,
    skip,
    messages: toFixtureMessages(raw.code, messages, id, SourceCodeFixer),
    output: onePassOutput(raw.code, messages, SourceCodeFixer),
  };
}

// ---------------------------------------------------------------------------
// oxc: the oxlint binary is the oracle
// ---------------------------------------------------------------------------

/** Message ids by rule. oxlint has none, so each id is matched by the diagnostic text in the rule's source. */
const OXC_MESSAGES: Record<string, Record<string, string>> = {
  "no-accumulating-spread": {
    reduceSpread: "Do not spread accumulators in Array.prototype.reduce()",
    loopSpread: "Do not spread accumulators in loops",
  },
};

function recordWithOxlint(rule: string, raws: Raw[]): FixtureCase[] {
  const bin = requiredEnv("OXLINT_BIN");
  const directory = join(scratch, "oxlint");
  mkdirSync(directory, { recursive: true });
  const config = join(directory, "oxlintrc.json");
  const ids = Object.entries(OXC_MESSAGES[rule]);
  return raws.map((raw, index) => {
    const filename = raw.filename ?? "file.tsx";
    const file = join(directory, `${index}-${filename}`);
    writeFileSync(file, raw.code);
    writeFileSync(
      config,
      JSON.stringify({
        plugins: ["oxc"],
        categories: { correctness: "off" },
        rules: { [`oxc/${rule}`]: ["error", ...(raw.options ?? [])] },
      }),
    );
    let text: string;
    try {
      text = execFileSync(bin, ["-c", config, "-f", "json", file], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (error: any) {
      text = error.stdout;
    }
    const bytes = Buffer.from(raw.code);
    const position = (offset: number) => {
      const before = bytes.subarray(0, offset).toString("utf8");
      const lines = before.split(/\r\n|[\r\n\u2028\u2029]/);
      return { line: lines.length, column: lines.at(-1)!.length + 1 };
    };
    const diagnostics: any[] = JSON.parse(text).diagnostics;
    const fatal = diagnostics.find(it => !it.code?.startsWith("oxc("));
    const messages = diagnostics
      .filter(it => it.code?.startsWith("oxc("))
      .map(it => {
        const labels = it.labels.map((label: any) => {
          const [start, end] = [position(label.span.offset), position(label.span.offset + label.span.length)];
          return {
            line: start.line,
            column: start.column,
            endLine: end.line,
            endColumn: end.column,
            label: label.label ?? null,
          };
        });
        const id = ids.find(([, message]) => message === it.message)?.[0];
        if (!id) throw new Error(`no id for: ${it.message}`);
        // The JSON output doesn't mark the primary label. oxlint prints the diagnostic at the first one.
        const { label: _, ...at } = labels[0];
        return {
          messageId: id,
          message: it.message,
          ...at,
          fix: null,
          suggestions: [],
          oxlint: { labels, help: it.help ?? null },
        };
      })
      .sort((a, b) => a.line - b.line || a.column - b.column);
    return {
      valid: raw.valid,
      name: raw.name,
      code: raw.code,
      filename,
      options: raw.options ?? [],
      languageOptions: {
        parser: /\.[cm]?tsx?$/.test(filename) ? "typescript" : "espree",
        ecmaVersion: "latest",
        sourceType: "module",
        globals: null,
        parserOptions: /x$/.test(filename) ? { ecmaFeatures: { jsx: true } } : null,
      },
      settings: null,
      typeAware: false,
      tsconfig: null,
      skip: fatal ? `fatal: ${fatal.message}` : null,
      messages,
      output: null,
    } satisfies FixtureCase;
  });
}

// ---------------------------------------------------------------------------

function ownCases(): Raw[] {
  const given: (string | Config)[] | { cases: Config[] } = JSON.parse(readFileSync(casesFile!, "utf8"));
  return (Array.isArray(given) ? given : given.cases).map(it => {
    const item = typeof it === "string" ? { code: it } : it;
    const { code, options, filename, settings, languageOptions, name } = item;
    return {
      valid: true,
      name: name ?? null,
      code,
      options,
      filename,
      settings: settings ?? undefined,
      languageOptions: languageOptions ?? undefined,
    };
  });
}

/** The prefix of a plugin's rules in an ESLint config, where it isn't the name of the plugin's directory here. */
const PREFIXES: Record<string, string> = { nextjs: "@next/next" };

function unique(cases: Raw[]): Raw[] {
  const seen = new Set<string>();
  return cases.filter(it => {
    const at = [it.filename, it.cwd];
    const key = JSON.stringify([it.code, it.options ?? [], at, it.settings ?? {}, it.languageOptions ?? {}]);
    return !seen.has(key) && seen.add(key);
  });
}

/**
 * Throws unless `rules` are the rules with `prefix` that `eslint-config-next/core-web-vitals` turns on. Those are the
 * ones `bun lint` has ports of: with one more, a project with that config would run the plugin in JavaScript again.
 */
function checkPreset(prefix: string, rules: string[]) {
  const preset: Config[] = createRequire(join(realpathSync(requiredEnv("ESLINT_CONFIG_NEXT_DIR")), "package.json"))(
    "eslint-config-next/core-web-vitals",
  );
  const on = preset.flatMap(it => Object.keys(it.rules ?? {}).filter(id => id.startsWith(`${prefix}/`)));
  const [has, expected] = [[...new Set(on)].sort(), rules.map(name => `${prefix}/${name}`).sort()];
  if (has.join() !== expected.join())
    throw new Error(`eslint-config-next turns on ${has}, the list here is ${expected}`);
}

/** `jsx-a11y/*` and `nextjs/*` are the rules of those plugins that are recorded. */
const expanded = wanted.flatMap(it => {
  if (it === "jsx-a11y/*") return (checkPreset("jsx-a11y", JSX_A11Y), JSX_A11Y.map(name => `jsx-a11y/${name}`));
  if (it === "nextjs/*") return (checkPreset("@next/next", NEXT), NEXT.map(name => `nextjs/${name}`));
  return [it];
});
let projectOfNext = "";

for (const id of expanded.length > 0 ? expanded : ALL) {
  const slash = id.indexOf("/");
  const [plugin, name] = [id.slice(0, slash), id.slice(slash + 1)];
  let meta: FixtureMeta;
  let cases: FixtureCase[];
  const disagreements: string[] = [];
  if (plugin === "oxc") {
    const raws = casesFile ? ownCases() : oxlintCases(`oxc/${name.replaceAll("-", "_")}.rs`);
    cases = recordWithOxlint(name, unique(raws));
    meta = { ...toFixtureMeta({ create() {} }), type: "suggestion", messages: OXC_MESSAGES[name], schema: [] };
  } else {
    let loaded: { rule: RuleModule; cases: Raw[]; cwd?: string; readsCwd?: boolean };
    if (plugin === "react-hooks") {
      loaded = reactHooks(name);
      if (!casesFile) loaded.cases.push(...oxlintCases(`react/${name.replaceAll("-", "_")}.rs`));
    } else if (plugin === "import") {
      loaded = importPlugin(name);
      if (!casesFile) loaded.cases.push(...oxlintImportCases(name));
    } else if (plugin === "n") {
      loaded = nodePlugin(name);
    } else if (plugin === "react") {
      loaded = reactPlugin(name);
    } else if (plugin === "jsx-a11y") {
      loaded = jsxA11yPlugin(name);
      if (!casesFile) loaded.cases.push(...oxlintCases(`jsx_a11y/${name.replaceAll("-", "_")}.rs`));
    } else if (plugin === "nextjs") {
      loaded = { ...nextPlugin(name), readsCwd: true };
      projectOfNext = JSON.stringify(loaded.cwd).slice(1, -1);
      // oxlint's cases for `no-html-link-for-pages` have no project with pages, so the plugin's rule does nothing.
      if (!casesFile && name !== "no-html-link-for-pages")
        loaded.cases.push(...oxlintCases(`nextjs/${name.replaceAll("-", "_")}.rs`));
    } else {
      throw new Error(`unknown: ${id}`);
    }
    const raws = unique(casesFile ? ownCases() : loaded.cases);
    raws.sort((a, b) => Number(b.valid) - Number(a.valid));
    const eslintId = PREFIXES[plugin] ? `${PREFIXES[plugin]}/${name}` : id;
    // oxlint's rule takes options that the plugin's schema refuses. ESLint throws for those.
    const isRecordable = (raw: Raw) => {
      if (raw.upstream || casesFile || (plugin !== "jsx-a11y" && plugin !== "nextjs")) return true;
      try {
        record(eslintId, loaded.rule, raw, loaded.cwd, loaded.readsCwd);
        return true;
      } catch {
        return false;
      }
    };
    cases = raws.filter(isRecordable).map((raw, index) => {
      const made = record(eslintId, loaded.rule, raw, loaded.cwd, loaded.readsCwd);
      if (raw.upstream && !made.skip) {
        const problems = compareWithUpstream(raw.upstream as any, raw.valid, made, loaded.rule, interpolate);
        // The files it imports are Flow.
        if (problems.length > 0 && raw.foreignParser) made.skip = `parser: ${raw.foreignParser}`;
        else if (problems.length > 0) disagreements.push(`#${index}: ${problems.join("; ")}`);
      }
      // For oxlint's cases, ESLint decides which are valid.
      if (!raw.upstream) made.valid = made.messages.length === 0;
      return made;
    });
    if (!casesFile) cases.sort((a, b) => Number(b.valid) - Number(a.valid));
    meta = toFixtureMeta(loaded.rule);
  }
  const file = join(out, plugin, `${name}.json`);
  mkdirSync(dirname(file), { recursive: true });
  // The runner puts the directory of the project where this is.
  if (plugin === "nextjs") cases = JSON.parse(JSON.stringify(cases).replaceAll(projectOfNext, "/__project__"));
  writeJson(file, { plugin, rule: name, meta, cases });
  const skipped = cases.filter(it => it.skip).length;
  console.log(
    `${id}: ${cases.length} cases, ${skipped} skipped, ${disagreements.length} disagree with what upstream asserts`,
  );
  for (const line of disagreements) console.log(`  ${line}`);
}
