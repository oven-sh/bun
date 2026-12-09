"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf } from "../../../rust/core.ts";
import { stripPrefixOfText } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { parseUsize } from "../../../rust/integers.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { isCharBoundary, withoutTrailing } from "../../../rust/texts.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { EMPTY, addressOfElement, bitOf, ch, latin1, letters } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { sortSliceByKey3, sortSliceUnstable_U8sAndU8s } from "../../collections/index-sort.ts";
import { boolCmp } from "../../common/answers.ts";
import { Bundle, readFile, writeFile, writeLine } from "../../format/conformance/index.ts";
import { Counts, Outcome, Problem, expectedMessages, oxlintProblem, problemOf, stringOf } from "./compare.ts";
import { Enabled, isKnown } from "./test-only-rules.ts";
import { Severity } from "../context.ts";
import { parse } from "../json.ts";
import { Dialect, ThrownLanguagesRejection } from "../languages.ts";
import { ThrownFlatConfigError } from "../linter/config/flat.ts";
import { Config, FileConfigKind } from "../linter/config/index.ts";
import type { LintMessage } from "../linter/message.ts";
import type { Registry } from "../linter/registry.ts";
import { ResolvedConfig } from "../linter/resolved.ts";
import { Plugin } from "../rule.ts";
import type { File, RuleEntry } from "../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Keys, mapAfter } from "../../model/alloc/collections/btree/map.ts";
import type { DynAny } from "../../model/core/any.ts";
import {
  type Json,
  JsonKind,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonGet,
  jsonStringify,
} from "../../sema/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { mkdirRecursive, symlink } from "../../sys/index.ts";

export abstract class Host {
  abstract registry(): Pinned<Registry>;
  abstract lint(a: Pinned<Case>): Pinned<Vec<Pinned<LintMessage>>> | null;
  abstract forEach(a: usize, b: usize, c: (a: usize) => void): void;
}

/** The bundle directories that contain the `PLUGINS` directories, by suite name. */
const SUITES: [[string, string], [string, string], [string, string], [string, string], [string, string]] = [
  ["upstream", ""],
  ["oxlint", "oxlint/"],
  ["reviews", "more/reviews/"],
  ["oxlint-tsgolint", "more/oxlint-tsgolint/"],
  ["typescript-parser", "more/typescript-parser/"],
];

const RUN_TABLE_6: Lasting<[string, string][]> = [SUITES[0], SUITES[1], SUITES[2], SUITES[3], SUITES[4]];

/** The context a case's code is linted in. */
export const enum LintContextKind {
  /** On its own. */
  Standalone,
  /** As a file in the project in this directory, for a rule that looks at other files. */
  Project,
  /** As a file in this `tsconfig.json`'s program, with types. */
  Program,
}
export type LintContext =
  | { readonly kind: LintContextKind.Standalone }
  | { readonly kind: LintContextKind.Project; readonly value: Bytes }
  | { readonly kind: LintContextKind.Program; readonly value: Bytes };

/** One lint request. */
export class Case implements Value {
  constructor(
    public code: Bytes,
    /**
     * Absolute unless `lintContext` is `Standalone`. The file doesn't have to exist, and if it does, `code` overrides
     * its text.
     */
    readonly path: Bytes,
    /** Enables exactly one rule. */
    readonly config: Pinned<ResolvedConfig>,
    readonly lintContext: LintContext,
    /** Called with the file before it's linted. Only used when `lintContext` is `Standalone`. */
    readonly prepare: ((a: File) => void) | null,
  ) {}
}

/** The command-line flags after the bundle's path. */
class Flags implements Value {
  constructor(
    /**
     * `--suite=upstream`, `--suite=more`, `--suite=reviews`: only upstream's tests, only the others, or only those in
     * that directory of `more`.
     */
    public suite: Bytes | null,
    /** `--plugin=eslint`: only the rules in this directory. */
    readonly plugin: Bytes | null,
    /** `--rule=no-undef`: only this rule. */
    readonly rule: Bytes | null,
    /** `--report=directory`: writes each rule's failures to `<plugin>/<rule>.txt` there. */
    readonly report: Bytes | null,
    /** `--verbose`: prints the failures in full. */
    readonly verbose: boolean,
    /** `--table`: prints one line per rule instead of one per failing case. */
    readonly table: boolean,
    /** `--types`: also runs the cases that need types. */
    readonly types: boolean,
    /** `--every=n --first=i`: runs every n-th case that doesn't need types, starting at the i-th. */
    readonly every: usize,
    readonly first: usize,
    /** `--every-typed=n`: runs every n-th case that needs types. */
    readonly everyTyped: usize,
    /** `--threads=n` */
    readonly threads: usize,
    /**
     * `--projects=directory`: the absolute path of the directory with the projects that some cases' files belong to.
     * With `--extract`, they're written there first.
     */
    readonly projects: Bytes | null,
    readonly extract: boolean,
    /** `--in-order`: fails a case whose messages match the recorded ones but in a different order. */
    readonly inOrder: boolean,
  ) {}

  static parse(args: Lasting<Bytes[]>): Flags {
    let suite: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "suite");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        suite = argF;
        break;
      }
    }
    let plugin: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "plugin");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        plugin = argF;
        break;
      }
    }
    let rule: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "rule");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        rule = argF;
        break;
      }
    }
    let report: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "report");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        report = argF;
        break;
      }
    }
    const verbose = args.some(x => {
      const rest = stripPrefix(x, "--");
      return rest !== null && isText(rest, "verbose");
    });
    const table = args.some(x => {
      const rest = stripPrefix(x, "--");
      return rest !== null && isText(rest, "table");
    });
    const types = args.some(x => {
      const rest = stripPrefix(x, "--");
      return rest !== null && isText(rest, "types");
    });
    let bytes4: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "every");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        bytes4 = argF;
        break;
      }
    }
    let x: usize | null;
    if (bytes4 !== null) {
      const f = (it: Bytes): usize | null => {
        if (!isUtf8(it)) return null;
        return parseUsize(latin1(it), 10);
      };
      x = f(bytes4);
    } else {
      x = null;
    }
    const every = Math.max(x ?? 1, 1);
    let bytes6: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "first");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        bytes6 = argF;
        break;
      }
    }
    let x2: usize | null;
    if (bytes6 !== null) {
      const f = (it: Bytes): usize | null => {
        if (!isUtf8(it)) return null;
        return parseUsize(latin1(it), 10);
      };
      x2 = f(bytes6);
    } else {
      x2 = null;
    }
    const x3 = x2 ?? 0;
    let bytes8: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "every-typed");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        bytes8 = argF;
        break;
      }
    }
    let x4: usize | null;
    if (bytes8 !== null) {
      const f = (it: Bytes): usize | null => {
        if (!isUtf8(it)) return null;
        return parseUsize(latin1(it), 10);
      };
      x4 = f(bytes8);
    } else {
      x4 = null;
    }
    const everyTyped = Math.max(x4 ?? 1, 1);
    let bytes10: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "threads");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        bytes10 = argF;
        break;
      }
    }
    let x5: usize | null;
    if (bytes10 !== null) {
      const f = (it: Bytes): usize | null => {
        if (!isUtf8(it)) return null;
        return parseUsize(latin1(it), 10);
      };
      x5 = f(bytes10);
    } else {
      x5 = null;
    }
    const threads = Math.max(x5 ?? 1, 1);
    let projects: Bytes | null = null;
    for (const arg of args) {
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefix(it, "--");
        if (rest === null) return null;
        const prefix = stripPrefix(rest, "projects");
        if (prefix === null) return null;
        return stripPrefix(prefix, "=");
      };
      const argF = f(arg);
      if (argF !== null) {
        projects = argF;
        break;
      }
    }
    return new Flags(
      suite,
      plugin,
      rule,
      report,
      verbose,
      table,
      types,
      every,
      x3,
      everyTyped,
      threads,
      projects,
      /* extract */ args.some(x => {
        const rest = stripPrefix(x, "--");
        return rest !== null && isText(rest, "extract");
      }),
      /* inOrder */ args.some(x => {
        const rest = stripPrefix(x, "--");
        return rest !== null && isText(rest, "in-order");
      }),
    );
  }
}

/** The directories in a suite that contain rule tests. */
const PLUGINS: Lasting<[string, Plugin][]> = [
  ["eslint", Plugin.Eslint],
  ["typescript-eslint", Plugin.TypeScript],
  ["react-hooks", Plugin.ReactHooks],
  ["import", Plugin.Import],
  ["n", Plugin.Node],
  ["oxc", Plugin.Oxc],
  ["node", Plugin.Node],
  ["typescript", Plugin.TypeScript],
  ["unicorn", Plugin.Unicorn],
  ["react", Plugin.React],
  ["react-perf", Plugin.ReactPerf],
  ["jsx-a11y", Plugin.JsxA11y],
  ["nextjs", Plugin.Nextjs],
  ["promise", Plugin.Promise],
  ["jest", Plugin.Jest],
  ["vitest", Plugin.Vitest],
  ["prettier", Plugin.Prettier],
  ["json", Plugin.Json],
  ["markdown", Plugin.Markdown],
];

/** The bundle directories that are written to disk. */
const PROJECTS: Lasting<Bytes[]> = [
  letters("import-project/"),
  letters("oxlint-import-project/"),
  letters("n-project/"),
  letters("prettier-project/"),
  letters("typescript-eslint-project/"),
  letters("node_modules/"),
];

/**
 * A placeholder in fixtures for the project's directory, which is under `--projects`. It appears in file names,
 * options, settings, messages and code.
 */
const PROJECT: Bytes = bytesOf("/__project__");

/** The `PROJECTS` directory that the cases for `plugin`'s rules belong to. */
function projectOf(plugin: Plugin, isOxlintSuite: boolean): Bytes {
  "use inline";
  if (isOxlintSuite) return letters("oxlint-import-project");
  if (plugin === Plugin.Node) return letters("n-project");
  if (plugin === Plugin.Prettier) return letters("prettier-project");
  return letters("import-project");
}

/** `a/b.symlink` in the bundle is the symbolic link `a/b`, and its contents are the link's target. */
const LINK: Bytes = bytesOf(".symlink");

function makeParent(path: Bytes): void {
  const end = immutableLastIndexOfChar(path, ch("/"));
  if (end !== null && end > 0) failureOf(() => mkdirRecursive(cut(path, 0, end)), ThrownSysErrorError);
}

function writeLink(path: Bytes, target: Bytes): void {
  makeParent(path);
  failureOf(() => symlink(zBoxAsZstr(zBoxFromBytes(target)), zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
}

/** The configuration the plugin's `RuleTester` lints a case with: only that rule, as an error. */
function configOf(registry: Pinned<Registry>, entry: RuleEntry, case_: Json): ResolvedConfig {
  const json = jsonGet(case_, letters("languageOptions"));
  const json2 = json !== null ? jsonClone(json) : null;
  const languageOptions = json2 ?? { kind: JsonKind.Null };
  // If the case is in one of the plugin's languages, `languageOptions` are that language's options.
  const language = stringOf(case_, letters("language"));
  let dialect: Dialect | null;
  if (language !== null) {
    const f = (languageId: Bytes): Dialect | null => {
      const lastIndex = immutableLastIndexOfChar(languageId, ch("/"));
      if (lastIndex === null) return null;
      const name = cut(languageId, lastIndex + 1);
      const language = registry.language(entry.meta.plugin, name);
      if (language === null) return null;
      const configured: DynAny | null = orNull(() => language.configure(name, languageOptions), ThrownLanguagesRejection);
      if (configured === null) return null;
      return new Dialect(language, configured);
    };
    dialect = f(language);
  } else {
    dialect = null;
  }
  const ofText = pinned(Buf.ofText("languageOptions"));
  const json3: Json = language !== null ? { kind: JsonKind.Null } : languageOptions;
  const text = pinned(Buf.ofText("settings"));
  const json4 = jsonGet(case_, letters("settings"));
  const json5 = json4 !== null ? jsonClone(json4) : null;
  const config: Json = {
    kind: JsonKind.Object,
    value: pinned(
      vecOf([
        [ofText, json3],
        [text, json5 ?? { kind: JsonKind.Null }],
      ]),
    ),
  };
  const config2 = pinned(ResolvedConfig.fromJson(registry, config, pinned(new Vec<Bytes>())));
  // The rule isn't enabled by name. In a configuration, the name means the npm package's rule as long as the plugin
  // isn't fully implemented here.
  const json6 = jsonGet(case_, letters("options"));
  const options = json6 !== null ? jsonAsArray(json6) : null;
  // Only the first error is kept, and `null` in the recorded language options causes one. Clear it so that a
  // rejection of the rule's options shows up.
  config2.error = null;
  config2.languageName = language !== null ? kept(language) : null;
  config2.dialect = dialect;
  config2.configure(entry, Severity.Error, options !== null ? options : []);
  // typescript-eslint's `RuleTester` sets it, ESLint's doesn't.
  const plugin = entry.meta.plugin;
  config2.linter.reportUnusedDisableDirectives = plugin === Plugin.TypeScript ? Severity.Warn : Severity.Off;
  return config2.moved();
}

/**
 * The configuration oxlint's `Tester` lints a case with: an `.oxlintrc.json` with only that rule, plus whatever the
 * case has in `oxlintrc`. `directory` is the rule's directory in the bundle, which is oxlint's name for the plugin.
 */
function oxlintConfigOf(
  registry: Pinned<Registry>,
  directory: string,
  entry: RuleEntry,
  case_: Json,
  path: Bytes,
): Pinned<ResolvedConfig> | null {
  const rule = pinned(vecOf<Json>([{ kind: JsonKind.String, value: Buf.ofText("error") }]));
  const json = jsonGet(case_, letters("options"));
  const jsons = json !== null ? jsonAsArray(json) : null;
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  for (const item of all) rule.push(jsonClone(item));
  const plugins = pinned(vecOf<Json>([{ kind: JsonKind.String, value: Buf.ofText(directory) }]));
  const json2 = jsonGet(case_, letters("plugins"));
  const jsons2 = json2 !== null ? jsonAsArray(json2) : null;
  const jsons3: Lasting<Json[]> = jsons2 !== null ? jsons2 : [];
  for (const item of jsons3) plugins.push(jsonClone(item));
  const json3 = jsonGet(case_, letters("oxlintrc"));
  const bufs = json3 !== null ? jsonAsObject(json3) : null;
  const file: Pinned<Vec<[Pinned<Buf>, Json]>> = vecOf<[Pinned<Buf>, Json]>(
    (bufs !== null ? bufs : []).map(x => [pinned(x[0].clone()), jsonClone(x[1])]),
  );
  file.retain(([all]) => {
    return !(isText(all.bytes(), "plugins") || isText(all.bytes(), "categories") || isText(all.bytes(), "rules"));
  });
  const settings: Json | null = jsonGet(case_, letters("settings"));
  if (settings !== null && jsonAsObject(settings) !== null && !file.all().some(x => isText(x[0].bytes(), "settings")))
    file.push([Buf.ofText("settings"), jsonClone(settings)]);
  file.push([Buf.ofText("plugins"), { kind: JsonKind.Array, value: plugins }]);
  file.push([
    Buf.ofText("categories"),
    {
      kind: JsonKind.Object,
      value: pinned(vecOf([[Buf.ofText("correctness"), { kind: JsonKind.String, value: Buf.ofText("off") }]])),
    },
  ]);
  file.push([
    Buf.ofText("rules"),
    {
      kind: JsonKind.Object,
      value: vecOf<[Pinned<Buf>, Json]>([[Buf.ofText(`${directory}/${entry.meta.name}`), { kind: JsonKind.Array, value: rule }]]),
    },
  ]);
  const config = caught(
    (): Pinned<Config> =>
      Config.fromRcJson(registry, letters("/"), { kind: JsonKind.Object, value: file }, (given: Bytes, given2: Bytes): Json | null => null),
    ThrownFlatConfigError,
  );
  const absolute = pinned(concat(letters("/"), stripPrefix(path, "/") ?? path));
  let config2: Pinned<Config> | null;
  try {
    if (config instanceof ThrownFlatConfigError) throw config;
    config2 = config;
  } catch (e) {
    if (!(e instanceof ThrownFlatConfigError)) throw e;
    config2 = null;
  }
  if (config2 === null) return null;
  const fileConfig = config2.get(registry, absolute.bytes());
  if (fileConfig.kind === FileConfigKind.Matched) return fileConfig.value.clone();
  return null;
}

/** How a case is run. */
const enum Kind {
  /** It depends on code in upstream's tests that isn't reproduced here. */
  Skipped,
  Plain,
  WithTestOnlyRules,
  InProject,
  Typed,
}

function kindOf(entry: RuleEntry, case_: Json, isOxlintSuite: boolean): Kind {
  const json = jsonGet(case_, letters("typeAware"));
  const isTypeAware = (json !== null ? jsonAsBool(json) : null) === true;
  // `@typescript-eslint/parser` without its services.
  // Some rules read the `package.json` files in the file's parent directories.
  const skip = stringOf(case_, letters("skip"));
  if (skip !== null && isKnown(skip)) return Kind.WithTestOnlyRules;
  if ((skip === null || (skip !== null && isText(skip, "parser: custom"))) && isTypeAware) return Kind.Typed;
  if (
    (skip === null || (skip !== null && isText(skip, "parser: custom"))) &&
    (entry.meta.needsModules ||
      entry.meta.plugin === Plugin.Prettier ||
      ((entry.meta.plugin as Plugin) === Plugin.Node && !entry.meta.followsOxlint) ||
      ((entry.meta.plugin as Plugin) === Plugin.Import && !isOxlintSuite))
  )
    return Kind.InProject;
  if (skip === null || (skip !== null && isText(skip, "parser: custom"))) return Kind.Plain;
  return Kind.Skipped;
}

/** Values JSON can't represent (`Infinity`, `undefined`, a function) are recorded as `null`. */
function hasNull(options: Json | null): boolean {
  const all: Lasting<Json[]> = options !== null ? [options] : [];
  const left = pinned(vecOf(all));
  while (left.length > 0) {
    const it = left.pop();
    switch (it.kind) {
      case JsonKind.Null:
        return true;
      case JsonKind.Array:
        left.add(it.value.all());
        break;
      case JsonKind.Object: {
        const entries = it.value;
        for (const entry of entries.all()) left.push(entry[1]);
        break;
      }
    }
  }
  return false;
}

/** Runs `case` and returns the problem with its output, if any. `Err` if it can't be run here. */
function runCase(
  host: Host,
  flags: Pinned<Flags>,
  fixture: Fixture,
  case_: Json,
  kind: Kind,
  counts: Pinned<Counts>,
): Problem | null | undefined {
  const entry = fixture.entry;
  const code = stringOf(case_, letters("code")) ?? NOTHING;
  const filename = stringOf(case_, letters("filename")) ?? letters("file.js");
  const directory = fixture.oxlintPluginDirectory();
  let config: Pinned<ResolvedConfig>;
  if (directory !== null) {
    const oxlintConfig = oxlintConfigOf(host.registry(), directory, entry, case_, filename);
    if (oxlintConfig === null) return undefined;
    config = oxlintConfig;
  } else {
    config = configOf(host.registry(), entry, case_);
  }
  // A real configuration with these options would abort the run.
  const error = config.error;
  if (error !== null && !hasNull(jsonGet(case_, letters("options")))) {
    return new Problem("the options are refused", `  ${asUtf8(error.bytes())}`);
  }
  let messages: Pinned<Vec<Pinned<LintMessage>>>;
  switch (kind) {
    case Kind.Skipped:
      return undefined;
    case Kind.Plain: {
      if (fixture.oxlintPluginDirectory() !== null) {
        // Some oxlint rules depend on the file's parent directories.
        const absolute = pinned(concat(letters("/"), stripPrefix(filename, "/") ?? filename));
        const path = absolute.bytes();
        const result = host.lint(new Case(code, path, config, { kind: LintContextKind.Standalone }, /* prepare */ null));
        if (result === null) return undefined;
        messages = result;
        break;
      }
      const result = host.lint(new Case(code, /* path */ filename, config, { kind: LintContextKind.Standalone }, /* prepare */ null));
      if (result === null) return undefined;
      messages = result;
      break;
    }
    case Kind.WithTestOnlyRules: {
      const rules = pinned(Enabled.inCode(code));
      const prepare: ((a: File) => void) | null = (file: File): void => {
        rules.prepare(file);
      };
      const hostMessages = host.lint(new Case(code, /* path */ filename, config, { kind: LintContextKind.Standalone }, prepare));
      if (hostMessages === null) return undefined;
      messages = rules.finish(hostMessages);
      break;
    }
    case Kind.InProject: {
      const directory = projectOf(entry.meta.plugin, fixture.oxlintPluginDirectory() !== null);
      // A fixture that isn't in the bundle yet still has the file names as recorded.
      const json = jsonGet(fixture.json, letters("root"));
      const root = json !== null ? jsonAsStr(json) : null;
      let project: Pinned<Buf>;
      if (root !== null) {
        project = Buf.of(root);
      } else {
        const projects = flags.projects;
        if (projects === null) return undefined;
        project = concat(projects, letters("/"), directory);
      }
      const path =
        filename.length > 0 && (filename[0] === ch("<") || filename[0] === ch("/"))
          ? pinned(Buf.of(filename))
          : pinned(concat(project.bytes(), letters("/"), filename));
      const path2 = path.bytes();
      const result = host.lint(
        new Case(code, path2, config, { kind: LintContextKind.Project, value: project.bytes() }, /* prepare */ null),
      );
      if (result === null) return undefined;
      messages = result;
      break;
    }
    default: {
      const tsconfig = stringOf(case_, letters("tsconfig")) ?? letters("tsconfig.json");
      const projects = flags.projects;
      if (projects === null) return undefined;
      const tsconfig2 = pinned(concat(projects, letters("/typescript-eslint-project/"), tsconfig));
      const f = (directory: Bytes): Pinned<Buf> | null => {
        if (filename.length > 0 && (filename[0] === ch("<") || filename[0] === ch("/"))) return Buf.of(filename);
        const projects = flags.projects;
        if (projects === null) return null;
        return concat(projects, letters("/"), directory, letters("/"), filename);
      };
      const path2 = f(letters("typescript-eslint-project"));
      if (path2 === null) return undefined;
      const path = path2.bytes();
      const lint = host.lint(new Case(code, path, config, { kind: LintContextKind.Program, value: tsconfig2.bytes() }, /* prepare */ null));
      return problemOf(lint !== null ? Outcome.new(entry, code, lint.all()) : null, case_, counts);
    }
  }
  if (fixture.oxlintPluginDirectory() !== null) return oxlintProblem(entry, code, messages.all(), case_, counts);
  return problemOf(Outcome.new(entry, code, messages.all()), case_, counts);
}

class Tally implements Value {
  constructor(
    readonly passed: usize,
    readonly failed: usize,
    readonly skipped: usize,
  ) {}

  withSkipped(value: usize): Tally {
    "use inline";
    return new Tally(this.passed, this.failed, value);
  }

  withPassed(value: usize): Tally {
    "use inline";
    return new Tally(value, this.failed, this.skipped);
  }

  withFailed(value: usize): Tally {
    "use inline";
    return new Tally(this.passed, value, this.skipped);
  }

  static default(): Tally {
    return new Tally(0, 0, 0);
  }
}

/** Writes a failure's full description. */
function describe(index: usize, case_: Json, problem: Problem, into: Ref<string>): void {
  const options = pinned(new Buf());
  jsonStringify(jsonGet(case_, letters("options")) ?? { kind: JsonKind.Null }, options);
  into.value =
    into.value +
    `\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80\xe2\x94\x80 case ${index} (${pinned(expectedMessages(case_)).length === 0 ? "valid" : "invalid"}) ${asUtf8(stringOf(case_, letters("filename")) ?? NOTHING)} ${asUtf8(stringOf(case_, letters("tsconfig")) ?? NOTHING)}\noptions: ${asUtf8(options.bytes())}\ncode:\n${asUtf8(stringOf(case_, letters("code")) ?? NOTHING)}\n${problem.summary}\n${problem.details}\n\n`;
}

/** A rule's tests. */
class Fixture implements Value {
  constructor(
    /** `<plugin>/<rule>`, prefixed with the suite's directory. */
    readonly id: string,
    readonly entry: RuleEntry,
    readonly json: Json,
    readonly tally: Tally,
  ) {}

  withTally(value: Tally): Fixture {
    "use inline";
    return new Fixture(this.id, this.entry, this.json, /* tally */ value);
  }

  cases(): Lasting<Json[]> {
    return casesOf(this.json);
  }

  /** The plugin's directory, if the fixture is compared against oxlint. */
  oxlintPluginDirectory(): string | null {
    const rest = stripPrefixOfText(this.id, "oxlint/");
    if (rest === null) return null;
    const y = this.entry.meta.name.length + 1;
    if (rest.length < y) return null;
    const to = rest.length - y;
    return 0 <= to && isCharBoundary(rest, 0) && isCharBoundary(rest, to) ? rest.slice(0, to) : null;
  }
}

function casesOf(fixture: Json): Lasting<Json[]> {
  const json = jsonGet(fixture, letters("cases"));
  const jsons = json !== null ? jsonAsArray(json) : null;
  return jsons !== null ? jsons : [];
}

/** A case selected to run. */
class Chosen implements Value {
  constructor(
    readonly fixture: usize,
    readonly index: usize,
    readonly kind: Kind,
  ) {}
}

/** The name of the rule whose tests are at `path` in the bundle, if it belongs to the plugin in `directory`. */
function ruleAt(path: Bytes, directory: Bytes): Bytes | null {
  "use inline";
  const rest = stripPrefixBytes(path, directory);
  if (rest === null) return null;
  const prefix = stripPrefix(rest, "/");
  if (prefix === null) return null;
  return stripSuffix(prefix, ".json");
}

/** Runs the tests in `bundle` and prints the failing cases, one per line, then the totals. */
function run(bundle: Pinned<Bundle>, flags: Pinned<Flags>, host: Host): void {
  const projects = flags.projects;
  if (flags.extract && projects !== null) {
    const iterator: Pinned<Keys<Bytes, Bytes>> = new Keys<Bytes, Bytes>(bundle.files.iter());
    for (;;) {
      const x = iterator.inner.range.from[0];
      const iteratorX = iterator.inner.range.to[0];
      const x2 = iterator.inner.range.from[1];
      const x3 = iterator.inner.range.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.inner.range.from;
      iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
      const bytes: [Bytes, Bytes] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
      if (bytes === null) break;
      const path = bytes[0];
      if (!PROJECTS.some(x => startsWith(path, x))) continue;
      const to = pinned(concat(projects, letters("/"), path));
      const contents = bundle.read(path) ?? NOTHING;
      const link = stripSuffixBytes(to.bytes(), LINK);
      if (link !== null) writeLink(link, contents);
      else writeFile(to.bytes(), contents);
    }
  }
  const fixtures = pinned(new Vec<Fixture>());
  let missing: i32 = 0;
  for (const part of RUN_TABLE_6) {
    const [name, prefix] = part;
    const suite = flags.suite;
    if (!(suite !== null && isText(suite, "more") ? prefix.startsWith("more/") : suite !== null ? isText(suite, name) : true)) continue;
    for (const item of PLUGINS) {
      const prefix = part[1];
      const [directory, plugin] = item;
      const flagsPlugin = flags.plugin;
      if (flagsPlugin !== null && !isText(flagsPlugin, directory)) continue;
      const directory2 = `${prefix}${directory}`;
      const iterator: Pinned<Keys<Bytes, Bytes>> = new Keys<Bytes, Bytes>(bundle.files.iter());
      const rules = pinned(new Vec<[Bytes, Bytes]>());
      for (;;) {
        const x = iterator.inner.range.from[0];
        const iteratorX = iterator.inner.range.to[0];
        const x2 = iterator.inner.range.from[1];
        const x3 = iterator.inner.range.to[1];
        if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
        const [part, at] = iterator.inner.range.from;
        iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
        const bytes: [Bytes, Bytes] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
        if (bytes === null) break;
        const f = (path: Bytes): [Bytes, Bytes] | null => {
          const rule = ruleAt(path, bytesNear(directory2));
          if (rule === null) return null;
          return [rule, path];
        };
        const f2 = f(bytes[0]);
        if (f2 === null) continue;
        rules.push(f2);
      }
      sortSliceUnstable_U8sAndU8s(rules.all());
      const bytess = rules.all();
      for (const [name, path] of bytess) {
        const rule = flags.rule;
        if (rule !== null && !isSame(rule, name)) continue;
        const id = `${directory2}/${asUtf8(name)}`;
        // oxlint calls `react-hooks/exhaustive-deps` `react/exhaustive-deps`.
        const isOxlintSuite = directory2.startsWith("oxlint/");
        const registry = host.registry();
        const entry = registry.getPreferring(plugin, name, isOxlintSuite);
        if (entry === null) {
          missing = (missing + 1) | 0;
          continue;
        }
        const text = bundle.read(path);
        let text2: Cow<Bytes, Pinned<Buf>> | null;
        if (text !== null) {
          const projects = flags.projects;
          if (projects !== null && contains(text, PROJECT)) {
            const project = pinned(concat(projects, letters("/"), projectOf(plugin, isOxlintSuite)));
            text2 = { kind: CowKind.Owned, value: replaceOwned(text, PROJECT, project.bytes()) };
          } else {
            text2 = { kind: CowKind.Borrowed, value: text };
          }
        } else {
          text2 = null;
        }
        const json = text2 !== null ? parse(cowDeref_U8s(text2)) : null;
        if (json !== null) {
          fixtures.push(new Fixture(id, entry, json, Tally.default()));
        } else {
          writeLine(`${id}: the fixture cannot be read`);
        }
      }
    }
  }
  // The number of cases counted so far for `--every`, without and with types.
  const untyped: Gc<Ref<usize>> = new Ref<usize>(0);
  const typed: Gc<Ref<usize>> = new Ref<usize>(0);
  const chosen = pinned(new Vec<Chosen>());
  const all = fixtures.all();
  for (let fixture = 0; fixture < all.length; fixture++) {
    const isOxlintSuite = all[fixture].oxlintPluginDirectory() !== null;
    const item = all[fixture];
    const cases = casesOf(all[fixture].json);
    for (let index = 0; index < cases.length; index++) {
      const case_ = cases[index];
      const kind = kindOf(all[fixture].entry, case_, isOxlintSuite);
      if (kind === Kind.Skipped || ((kind as Kind) === Kind.Typed && !flags.types)) {
        all[fixture] = all[fixture].withTally(all[fixture].tally.withSkipped(all[fixture].tally.skipped + 1));
        continue;
      }
      const x: [Aim<usize>, usize] =
        (kind as Kind) === Kind.Typed ? [new ToRef<usize>(typed), flags.everyTyped] : [new ToRef<usize>(untyped), flags.every];
      const [counter, every] = x;
      if (aimed<usize>(counter) % every === flags.first % every) chosen.push(new Chosen(fixture, index, kind));
      aim<usize>(counter, aimed<usize>(counter) + 1);
    }
  }
  // Cases with types take a hundred times as long, so they start first.
  const end = chosen.length;
  const order = pinned(new Vec<usize>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  sortSliceByKey3(order.all(), (given: usize): boolean => chosen.room[given].kind !== Kind.Typed, boolCmp);
  const results = mappedList<Chosen, Problem | null | undefined | Empty>(chosen.all(), item => EMPTY);
  const counts = pinned(
    new Counts(/* missingHelp */ 0, /* reorderedCases */ 0, /* failsOnOrder */ flags.inOrder, /* casesWithHeldBackFix */ 0),
  );
  host.forEach(flags.threads, chosen.length, at => {
    const orderAt = order.room[at];
    const it = chosen.room[orderAt];
    const fixture = fixtures.room[chosen.room[orderAt].fixture];
    const given = runCase(host, flags, fixture, fixture.cases()[it.index], it.kind, counts);
    let isSet = false;
    const turn = beginOnce(addressOfElement(results.room, orderAt));
    try {
      if (results.room[orderAt] === EMPTY) {
        results.room[orderAt] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  });
  const fixtures2 = fixtures.all();
  const failures = mappedList<Fixture, Pinned<Vec<[usize, Problem]>>>(fixtures2, item => new Vec<[usize, Problem]>());
  const chosens = chosen.all();
  const problems = results.all();
  const count = Math.min(chosens.length, problems.length);
  for (let i = 0; i < count; i++) {
    const it = chosens[i];
    const result: Lasting<(Problem | null | undefined | Empty)[]> = only(problems[i]);
    const at = it.fixture;
    const problem = result[0];
    if (problem !== EMPTY && problem !== undefined && problem === null) {
      fixtures.room[at] = fixtures.room[at].withTally(fixtures.room[at].tally.withPassed(fixtures.room[at].tally.passed + 1));
    } else if (problem !== EMPTY && problem !== undefined && problem !== null) {
      fixtures.room[at] = fixtures.room[at].withTally(fixtures.room[at].tally.withFailed(fixtures.room[at].tally.failed + 1));
      failures.room[it.fixture].push([it.index, problem as Problem]);
    } else {
      fixtures.room[at] = fixtures.room[at].withTally(fixtures.room[at].tally.withSkipped(fixtures.room[at].tally.skipped + 1));
    }
  }
  const total = Tally.default();
  let total2: Tally = total;
  let perfect: usize = 0;
  const fixtures3 = fixtures.all();
  const failuresProblems = failures.all();
  const count2 = Math.min(fixtures3.length, failuresProblems.length);
  for (let i = 0; i < count2; i++) {
    const fixture = fixtures3[i];
    const failures = failuresProblems[i];
    const { id, tally } = fixture;
    perfect += bitOf(tally.failed === 0);
    let fullDescriptions: string = "";
    const problems = failures.all();
    for (const [index, problem] of problems) {
      if (!flags.table) {
        writeLine(`FAIL ${id}#${index} ${problem.summary}`);
      }
      if (flags.verbose || flags.report !== null) {
        const ref = new Ref<string>(fullDescriptions);
        describe(index, fixture.cases()[index], problem, ref);
        fullDescriptions = ref.value;
      }
    }
    if (flags.table) {
      const verdict = tally.failed === 0 ? "ok  " : "FAIL";
      writeLine(`${verdict} ${id}: ${tally.passed} passed, ${tally.failed} failed, ${tally.skipped} skipped`);
    }
    if (flags.verbose && fullDescriptions !== "") writeLine(withoutTrailing(fullDescriptions, utf8Of(10)));
    const report = flags.report;
    if (report !== null) writeFile(concat(report, letters("/"), bytesNear(id), letters(".txt")).bytes(), bytesNear(fullDescriptions));
    total2 = total2.withPassed(total2.passed + tally.passed);
    total2 = total2.withFailed(total2.failed + tally.failed);
    total2 = total2.withSkipped(total2.skipped + tally.skipped);
  }
  if (fixtures.all().some(x => x.oxlintPluginDirectory() !== null)) {
    writeLine(`\n${counts.missingHelpAt[0]} messages lack the help that oxlint has`);
  }
  writeLine(`\n${counts.reorderedCasesAt[0]} cases have their messages in another order`);
  writeLine(`\n${counts.casesWithHeldBackFixAt[0]} cases have a fix that --fix holds back`);
  writeLine(
    `\n${fixtures.length} rules, ${perfect} without failures, ${missing} not implemented\n${total2.passed} cases passed, ${total2.failed} failed, ${total2.skipped} skipped`,
  );
}

/**
 * `--run-eslint-tests <bundle> ..`, where `args` is everything after the flag. Returns false if the tests couldn't be
 * run. The caller compares the printed output.
 */
export function runFromCommandLine(args: Lasting<Bytes[]>, host: Host): boolean {
  const bytes = args.length > 0 ? readFile(args[0]) : null;
  if (bytes === null) {
    writeLine("cannot read the bundle");
    return false;
  }
  const bundle = Bundle.parse(bytes.bytes());
  if (bundle === null) {
    writeLine("the bundle is malformed");
    return false;
  }
  run(bundle, Flags.parse(args), host);
  return true;
}

// From src/lint/conformance/lib.rs:
// `oxlint/` has the tests for rules ported from oxlint, with what the oxlint executable reports. oxlint doesn't print
// its fixes, so those cases compare the code after `--fix`, then with `--fix-suggestions` added, then with
// `--fix-dangerously` added.
