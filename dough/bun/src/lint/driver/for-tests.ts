"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref, caught, failsWith, orNull, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsOf } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { readFile } from "../../format/conformance/index.ts";
import { type Case, Host as ConformanceHost, type LintContext, LintContextKind, runFromCommandLine } from "../conformance/index.ts";
import { Severity } from "../context.ts";
import type { BunfigPlugin, BunfigRule } from "./bunfig.ts";
import { Options, type Override, type ToolSpecificFlag, type Wildcard } from "./cli.ts";
import type { Flavor } from "./configs.ts";
import { listAsEslint8 } from "./discover.ts";
import { frameworkOf } from "./embedded.ts";
import { ForRules, ForRulesAsFormats } from "./fmt/for-rules.ts";
import { read } from "./fs.ts";
import { Context, Fixes } from "./lint.ts";
import type { FileResult } from "./results.ts";
import { LANGUAGES } from "./rules.ts";
import { Environment, Pool, Timing } from "./run.ts";
import { REGISTRY_TABLE } from "./tables.ts";
import { InvalidTsconfigs, type NotTypeChecked, Typed, lint } from "./typed.ts";
import type { Formats, Reason } from "../formats.ts";
import { Graph, Store } from "../graph/index.ts";
import { Host as JsPluginHostHost } from "../js-plugin/host.ts";
import { parse } from "../json.ts";
import { LegacyFailure, LegacyFile, LegacyKind, LegacyOptions, ThrownLegacyFailure } from "../linter/config/eslintrc.ts";
import { ThrownFlatConfigError } from "../linter/config/flat.ts";
import { Config, Dotfiles, FileConfigKind } from "../linter/config/index.ts";
import { Linter } from "../linter/index.ts";
import { type LintMessage, type RuleId, RuleIdKind, ruleIdToVec, writeJson } from "../linter/message.ts";
import { NativePluginsKind, Registry } from "../linter/registry.ts";
import { trees } from "../markdown/for-tests.ts";
import {
  Style,
  dirname,
  dirnameAs,
  insideAs,
  join,
  joinNormalized,
  namespaced,
  normalize,
  relativeAs,
  resolveAs,
  toNative,
} from "../paths.ts";
import { AtomInternerAsIntern, type InternForAll, Interner } from "../../sema/atom.ts";
import type { WithoutInclude } from "../../sema/driver/index.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr, jsonClone, jsonGet } from "../../sema/json.ts";
import { Session } from "../../sema/session.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

class TesterAsHost_3 extends ConformanceHost {
  constructor(readonly it: Gc<Ref<Tester>>) {
    super();
  }

  registry(): Pinned<Registry> {
    return this.it.value.registry();
  }

  lint(a: Pinned<Case>): Pinned<Vec<Pinned<LintMessage>>> | null {
    return this.it.value.lint(a);
  }

  forEach(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.value.forEach(a, b, c);
  }
}

class Tester implements Value {
  constructor(
    readonly linter: Linter,
    readonly environment: Pinned<Environment>,
    readonly jsPlugins: Pinned<JsPluginHostHost>,
  ) {}

  registry(): Pinned<Registry> {
    return this.linter.registry;
  }

  lint(case_: Pinned<Case>): Pinned<Vec<Pinned<LintMessage>>> | null {
    // This path has no hook that exposes the file before it's linted.
    if (case_.prepare !== null) return null;
    const lintContext = case_.lintContext;
    let directory: Bytes;
    switch (lintContext.kind) {
      case LintContextKind.Standalone:
        directory = this.environment.cwd.bytes();
        break;
      case LintContextKind.Project:
        directory = lintContext.value;
        break;
      case LintContextKind.Program: {
        const tsconfig = lintContext.value;
        directory = dirname(tsconfig);
        break;
      }
    }
    const lintContext2 = case_.lintContext;
    const tsconfig: Pinned<Buf> | null = lintContext2.kind === LintContextKind.Program ? Buf.of(lintContext2.value) : null;
    const options = pinned(
      new Options(
        /* patterns */ new Vec<Pinned<Buf>>(),
        /* config */ null,
        /* configLookup */ true,
        /* flavor */ null,
        new Vec<ToolSpecificFlag>(),
        /* ext */ null,
        /* global */ new Vec<Pinned<Buf>>(),
        /* globals */ new Vec<[Pinned<Buf>, Json]>(),
        /* parser */ null,
        /* parserOptions */ new Vec<[Pinned<Buf>, Json]>(),
        /* settings */ new Vec<[Pinned<Buf>, Json]>(),
        /* plugin */ new Vec<Pinned<Buf>>(),
        new Vec<BunfigPlugin>(),
        /* rule */ new Vec<[Pinned<Buf>, Json]>(),
        new Records<BunfigRule>(),
        /* bunfig */ Buf.ofText("bunfig.toml"),
        /* hasBunfigSection */ false,
        /* isBunfigFromFlag */ false,
        /* configIsFromBunfig */ false,
        /* suppressionsLocationIsFromFlag */ false,
        /* wildcards */ new Vec<Wildcard>(),
        /* overrides */ new Records<Override>(),
        /* commandLineOptions */ null,
        /* fix */ false,
        /* fixDryRun */ false,
        /* fixType */ null,
        /* ignore */ true,
        /* ignorePattern */ new Vec<Pinned<Buf>>(),
        /* bunfigIgnorePatternCount */ 0,
        /* only */ null,
        /* stdin */ false,
        /* stdinFilename */ null,
        /* quiet */ false,
        /* maxWarnings */ -1n,
        /* outputFile */ null,
        /* format */ null,
        /* color */ null,
        /* inlineConfig */ true,
        /* reportUnusedDisableDirectives */ false,
        /* reportUnusedDisableDirectivesSeverity */ null,
        /* reportUnusedInlineConfigs */ null,
        /* errorOnUnmatchedPattern */ true,
        /* exitOnFatalError */ false,
        /* warnIgnored */ true,
        /* passOnNoPatterns */ false,
        /* printConfig */ null,
        /* doctor */ false,
        /* suppressAll */ false,
        /* suppressRule */ null,
        /* suppressionsLocation */ null,
        /* pruneSuppressions */ false,
        /* passOnUnprunedSuppressions */ false,
        /* envInfo */ false,
        /* version */ false,
        /* help */ false,
        /* ignoredFlags */ new Vec<Bytes>(),
        /* fixSuggestions */ false,
        /* fixDangerously */ false,
        /* fixSafely */ false,
        /* rules */ false,
        /* explain */ null,
        /* plugins */ new Vec<[Bytes, boolean]>(),
        /* typeAware */ null,
        /* inferGlobals */ null,
        /* infersGlobalsByOptions */ false,
        tsconfig,
        /* threads */ 1,
        /* timing */ false,
        /* all */ false,
        /* listFiles */ false,
        /* init */ false,
        /* typeCheck */ false,
        /* cwd */ null,
        /* filters */ new Vec<[Severity, Pinned<Buf>]>(),
        /* denyWarnings */ false,
        /* silent */ false,
        /* ignorePath */ null,
        /* bunfigIgnoreFileName */ null,
        /* pipes */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
        /* disableNestedConfig */ false,
        /* allowUnsupported */ false,
        /* nativePluginRules */ { kind: NativePluginsKind.All },
        /* bunFormatDefaults */ null,
        /* eslintrc */ true,
        /* env */ new Vec<Pinned<Buf>>(),
        /* rulesdir */ new Vec<Pinned<Buf>>(),
        /* resolvePluginsRelativeTo */ null,
      ),
    );
    const environment = pinned(
      new Environment(
        /* cwd */ Buf.of(directory),
        this.environment.stdout,
        this.environment.stderr,
        this.environment.columns,
        this.environment.isAiAgent,
        this.environment.isGithubAction,
        this.environment.libs,
        this.environment.runScript,
        this.environment.runGit,
        this.environment.commandLine,
        this.environment.jsEngine,
        this.environment.version,
        this.environment.memory,
      ),
    );
    using names = pinned(Session.new());
    const store = pinned(Store.new(directory));
    const timing = pinned(Timing.default());
    const pool = Pool.new(1);
    using store2: Pinned<Store> = store;
    const modules = pinned(Graph.new(store));
    modules.listFilesBy((patterns, extensions) => listAsEslint8([this.linter, environment, this.jsPlugins], pool, patterns, extensions));
    const formatter: Formats = new ForRulesAsFormats(boxed(ForRules.new(environment, null)));
    const atoms: InternForAll = new AtomInternerAsIntern(Interner.newIn(names));
    const room = GuardedBy.new<Pinned<Vec<Bytes>>, never>(new Vec<Bytes>());
    const room2 = GuardedBy.new<Pinned<Vec<NotTypeChecked>>, never>(new Vec<NotTypeChecked>());
    const room3 = GuardedBy.new<Pinned<Records<WithoutInclude>>, never>(new Records<WithoutInclude>());
    const room4 = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>>, never>(new Vec<[Pinned<Buf>, Pinned<Vec<RuleId>>]>());
    const room5 = GuardedBy.new<Pinned<Vec<[Reason, usize]>>, never>(new Vec<[Reason, usize]>());
    const room6 = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const room7 = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Flavor]>>, never>(new Vec<[Pinned<Buf>, Flavor]>());
    const room8 = GuardedBy2.new(InvalidTsconfigs.default());
    const context = pinned(
      new Context(
        this.linter,
        options,
        /* cwd */ directory,
        /* only */ null,
        /* oxlintConfig */ null,
        /* checksTypes */ false,
        /* keepsText */ true,
        /* readsFixes */ true,
        /* readsFixTexts */ true,
        /* readsHelp */ true,
        /* helpOnDemand */ false,
        /* readsSuppressions */ true,
        this.jsPlugins,
        /* skippedInComments */ room,
        /* notTypeChecked */ room2,
        /* withoutInclude */ room3,
        /* brokenFixes */ room4,
        /* unread */ room6,
        /* needsEslint */ room7,
        /* handedBack */ room5,
        /* invalidTsconfigs */ room8,
        modules,
        formatter,
        /* inferred */ null,
        timing,
        atoms,
        /* memory */ names,
      ),
    );
    const config = pinned(case_.config.clone());
    switch ((case_.lintContext as LintContext).kind) {
      case LintContextKind.Standalone: {
        const framework = frameworkOf(case_.path);
        const dialect = config.dialect;
        if (dialect !== null) {
          const linted = pinned(context.verifyInLanguage(case_.path, null, case_.code, [config, dialect], Fixes.IfRead));
          return linted.messages.moved();
        }
        if (framework !== null && config.language.isOxlint) {
          const linted = pinned(context.verifyScripts(framework, case_.path, case_.code, config));
          return linted.messages.moved();
        }
        return pinned(context.verify(case_.path, case_.code, config)).messages;
      }
      case LintContextKind.Project: {
        const result = pinned(context.verifyText(Buf.of(case_.path), case_.path, Buf.of(case_.code), config, given => {}));
        if (
          !(
            pinned(
              context.modules.withComplete((count: usize, work: (a: usize) => void): void => {
                for (let item = 0; item < count; item++) work(item);
              }),
            ).length === 0
          )
        ) {
          // Otherwise the text would be read from disk.
          result.text = Buf.of(case_.code);
          if (failsWith(() => context.lintAgain(result), ThrownFatal)) return null;
        }
        return result.messages.moved();
      }
      case LintContextKind.Program: {
        const file = new Typed(case_.path, config, Buf.of(case_.code));
        const room = pinned(lint(context, environment, [file], (given: Bytes): void => {}));
        const fileResult: Pinned<FileResult> | null | undefined = room.length > 0 ? room.pop() : undefined;
        if (fileResult === undefined) return null;
        if (fileResult === null) return null;
        return fileResult.messages;
      }
    }
    unreachable();
  }

  forEach(threads: usize, count: usize, work: (a: usize) => void): void {
    Pool.new(threads).forEach(count, 1, work);
  }
}

function forTestsRegistry(): Registry {
  return Registry.new(REGISTRY_TABLE).withLanguages(LANGUAGES);
}

function forTestsObject(entries: Pinned<Vec<[Bytes, Json]>>): Json {
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.of(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

/**
 * Takes `{ basePath, flavor, config, extended, files, directories }`. Returns the config's verdict for each file
 * (`external`, `ignored`, `unconfigured`, or the rules that are on) and whether each directory is ignored.
 */
function configurationCase(registry: Pinned<Registry>, case_: Json): Json {
  const json2 = jsonGet(case_, letters("basePath"));
  const bytes = json2 !== null ? jsonAsStr(json2) : null;
  const basePath = bytes ?? letters("/");
  const null_: Json = { kind: JsonKind.Null };
  const json = jsonGet(case_, letters("config")) ?? null_;
  // Keyed by path.
  const load = (directory: Bytes, name: Bytes): Json | null => {
    const f = (path: Bytes): Json | null => {
      const json = jsonGet(case_, letters("extended"));
      if (json === null) return null;
      const json2 = jsonGet(json, path);
      return json2 !== null ? jsonClone(json2) : null;
    };
    return f(resolveAs(Style.Windows, directory, name).bytes());
  };
  const json3 = jsonGet(case_, letters("flavor"));
  const bytes2 = json3 !== null ? jsonAsStr(json3) : null;
  let config: Pinned<Config> | ThrownFlatConfigError;
  if (bytes2 !== null && isText(bytes2, "oxlint")) {
    config = caught((): Pinned<Config> => Config.fromRcJson(registry, basePath, json, load), ThrownFlatConfigError);
  } else if (bytes2 !== null && isText(bytes2, "eslintrc")) {
    let result: Pinned<Config> | ThrownFlatConfigError;
    try {
      result = Config.fromLegacy(
        registry,
        new LegacyOptions(
          /* root */ letters("/"),
          /* cwd */ basePath,
          /* ignore */ true,
          /* extensions */ null,
          /* rules */ null,
          /* pluginsFrom */ null,
          /* cascade */ 1,
          /* named */ [],
        ),
        recordsOf<LegacyFile>([
          new LegacyFile(
            join(basePath, letters(".eslintrc.json")),
            /* name */ Buf.ofText(".eslintrc.json"),
            Buf.of(basePath),
            jsonClone(json),
          ),
        ]),
        (kind, request, from, given) => {
          const path = pinned(resolveAs(Style.Windows, dirnameAs(Style.Windows, from), request));
          const f = (path: Bytes): Json | null => {
            const json = jsonGet(case_, letters("extended"));
            if (json === null) return null;
            const json2 = jsonGet(json, path);
            return json2 !== null ? jsonClone(json2) : null;
          };
          const config = f(path.bytes());
          if (kind === LegacyKind.Config && config !== null) {
            return forTestsObject(
              vecOf<[Bytes, Json]>([
                [letters("path"), { kind: JsonKind.String, value: path }],
                [letters("config"), config],
              ]),
            );
          }
          throw new ThrownLegacyFailure(new LegacyFailure(concat(letters("There is no "), path.bytes()), true));
        },
        (given, given2) => {
          throw new ThrownVecU8(new Buf());
        },
      );
    } catch (e) {
      if (!(e instanceof ThrownFlatConfigError)) throw e;
      result = e;
    }
    config = result;
  } else {
    config = caught((): Pinned<Config> => Config.fromFlatJson(registry, basePath, json), ThrownFlatConfigError);
  }
  if (config instanceof ThrownFlatConfigError) {
    const error = config.error;
    return forTestsObject(vecOf<[Bytes, Json]>([[letters("error"), { kind: JsonKind.String, value: error.message }]]));
  }
  const config2 = config;
  const json4 = jsonGet(case_, letters("files"));
  const jsons: Lasting<Json[]> | null = json4 !== null ? jsonAsArray(json4) : null;
  const all: Lasting<Json[]> = jsons !== null ? jsons : [];
  const json5 = jsonGet(case_, letters("directories"));
  const jsons2: Lasting<Json[]> | null = json5 !== null ? jsonAsArray(json5) : null;
  const jsons3: Lasting<Json[]> = jsons2 !== null ? jsons2 : [];
  const vec = pinned(new Vec<Json>());
  for (const item of all) {
    const file = jsonAsStr(item);
    if (file === null) continue;
    const fileConfig = config2.get(registry, file);
    let json: Json;
    switch (fileConfig.kind) {
      case FileConfigKind.External:
        json = { kind: JsonKind.String, value: Buf.ofText("external") };
        break;
      case FileConfigKind.Ignored:
        json = { kind: JsonKind.String, value: Buf.ofText("ignored") };
        break;
      case FileConfigKind.Unconfigured:
        json = { kind: JsonKind.String, value: Buf.ofText("unconfigured") };
        break;
      case FileConfigKind.Matched: {
        const resolved = fileConfig.value;
        const configuredRules = resolved.rules.all();
        const vec = pinned(new Vec<Json>());
        for (const configuredRule of configuredRules) {
          if (configuredRule.severity === Severity.Off) continue;
          vec.push({ kind: JsonKind.String, value: ruleIdToVec({ kind: RuleIdKind.Known, value: configuredRule.entry.meta }) });
        }
        json = { kind: JsonKind.Array, value: vec };
        break;
      }
    }
    vec.push(json);
  }
  const json6: Json = { kind: JsonKind.Array, value: vec };
  const vec2 = pinned(new Vec<Json>());
  for (const item of jsons3) {
    const file = jsonAsStr(item);
    if (file === null) continue;
    vec2.push({ kind: JsonKind.Bool, value: config2.isDirectoryIgnored(file, Dotfiles.AsConfigured) });
  }
  return forTestsObject(
    vecOf<[Bytes, Json]>([
      [letters("files"), json6],
      [letters("directories"), { kind: JsonKind.Array, value: vec2 }],
    ]),
  );
}

/** Reads a list of `configurationCase` inputs from `file`. Returns the list of results. */
function configurationCases(file: Bytes): Pinned<Buf> | null {
  const result: Pinned<Buf> | null = orNull(() => read(file), ThrownSysErrorError);
  if (result === null) return null;
  const cases = parse(result.bytes());
  if (cases === null) return null;
  const registry = pinned(forTestsRegistry());
  const array = jsonAsArray(cases);
  if (array === null) return null;
  const out = pinned(new Buf());
  writeJson(out, { kind: JsonKind.Array, value: mappedList<Json, Json>(array, item => configurationCase(registry, item)) });
  out.push(10);
  return out;
}

/**
 * `bun lint --run-path-tests <posix | windows> (<function> <a> <b>)..`, or `configurations <file>`. `args` is
 * everything after the flag. Returns one line per function result. This way Windows paths are tested on every system.
 * `null` for an unknown function.
 */
export function runPathTests(args: Lasting<Bytes[]>): Pinned<Buf> | null {
  let style: Style;
  let rest: Lasting<Bytes[]>;
  if (args.length >= 1 && isText(args[0], "posix")) {
    const rest2 = subarray(args, 1);
    style = Style.Posix;
    rest = rest2;
  } else if (args.length >= 1 && isText(args[0], "windows")) {
    const rest2 = subarray(args, 1);
    style = Style.Windows;
    rest = rest2;
  } else {
    if (args.length === 2 && isText(args[0], "configurations")) {
      const file = args[1];
      return configurationCases(file);
    }
    return null;
  }
  let rest2 = rest;
  const out = pinned(new Buf());
  while (rest2.length >= 3) {
    const function_ = rest2[0];
    const a = rest2[1];
    const b = rest2[2];
    const after = subarray(rest2, 3);
    rest2 = after;
    let buf: Pinned<Buf>;
    if (isText(function_, "resolve")) {
      buf = resolveAs(style, a, b);
    } else if (isText(function_, "relative")) {
      buf = relativeAs(style, a, b);
    } else if (isText(function_, "inside")) {
      const rest = insideAs(style, a, b);
      if (rest !== null) buf = concat(letters("inside: "), rest);
      else buf = Buf.ofText("outside");
    } else if (isText(function_, "dirname")) {
      buf = Buf.of(dirnameAs(style, a));
    } else if (isText(function_, "namespaced")) {
      buf = namespaced(a);
    } else if (isText(function_, "normalize")) {
      buf = normalize(a);
    } else if (isText(function_, "join")) {
      buf = joinNormalized(a, b);
    } else {
      return null;
    }
    out.add(buf.bytes());
    out.push(10);
  }
  return out;
}

/**
 * `bun lint --print-markdown-trees <cases>`. `args` is everything after the flag. Returns the tree that `bun lint`
 * parses each case into.
 */
export function printMarkdownTrees(args: Lasting<Bytes[]>): Pinned<Buf> | null {
  if (args.length !== 1) return null;
  const cases = args[0];
  const cases2 = readFile(cases);
  if (cases2 === null) return null;
  return trees(cases2.bytes());
}

/**
 * `bun lint --run-eslint-tests <bundle> ..`. `args` is everything after the flag. Prints the failing cases and the
 * totals. Returns whether the tests could be run.
 */
export function runEslintTests(args: Lasting<Bytes[]>, environment: Pinned<Environment>): boolean {
  return runFromCommandLine(
    args,
    new TesterAsHost_3(
      boxed<Tester>(
        new Tester(
          Linter.new(forTestsRegistry()),
          environment,
          JsPluginHostHost.withEngine(environment.jsEngine, toNative(environment.cwd.clone()).bytes()),
        ),
      ),
    ),
  );
}
