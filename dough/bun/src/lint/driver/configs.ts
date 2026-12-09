"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { caught, holdsFor, isSomeAnd, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, orderOfOptions } from "../../../rust/formatting.ts";
import { i64OfFloat } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, aim, aimed, defined, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Pulled, Vec, mappedList, only, pinned, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, i64, letters, subarray } from "dough";
import { ESLINT, evaluateWith } from "../../ahead.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  split,
} from "../../bun-core/string/immutable.ts";
import { sortSliceUnstable_VecU8AndVecU8 } from "../../collections/index-sort.ts";
import { vecVecU8AndVecU8Default, vecVecU8Default } from "../../common/answers.ts";
import { OfBuf, OfBufAndBytes } from "../../common/manuals.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { Severity } from "../context.ts";
import type { BunfigRule } from "./bunfig.ts";
import { type Options, Override, Tool, type Wildcard, merge } from "./cli.ts";
import { type Framework, frameworkOf } from "./embedded.ts";
import {
  Modules,
  NAMES as DRIVER_ESLINTRC_NAMES,
  cascade as driverEslintrcCascade,
  hasEslintrcFile,
  ignoreFile,
  isEslintrcFile,
  load as driverEslintrcLoad,
  named as driverEslintrcNamed,
  personal,
  usesFlatConfig,
} from "./eslintrc.ts";
import { plugin as formatOxlintPlugin } from "./format/oxlint.ts";
import { describe, isFile, namedPipesRead, read } from "./fs.ts";
import {
  Files,
  GitIgnores,
  type Ignores,
  OXC_OPTIONS,
  ignoresArgument,
  isIgnored,
  isRoot,
  rootOfExcludeFile,
  withRules,
  withText,
} from "./gitignore.ts";
import { Mistake, ThrownMistake, Types, WILDCARDS, categories, checkRules, expandWildcards, firstWildcard, splitPairs } from "./native.ts";
import { printConfigObject } from "./print-config.ts";
import { load as driverRulesdirLoad } from "./rulesdir.ts";
import type { Environment } from "./run.ts";
import { NEW_TABLE } from "./tables.ts";
import { IgnoreRules } from "../ignore.ts";
import { Configuration } from "../js-plugin/eslint.ts";
import type { Host } from "../js-plugin/host.ts";
import { Route } from "../js-plugin/processor.ts";
import type { Plugin as JsPluginRulesPlugin } from "../js-plugin/rules.ts";
import { parse, parseLikeOxlint } from "../json.ts";
import { InferGlobals } from "../language.ts";
import { LegacyFile, type LegacyKind, LegacyOptions } from "../linter/config/eslintrc.ts";
import { ThrownFlatConfigError } from "../linter/config/flat.ts";
import { Config, type FileConfig } from "../linter/config/index.ts";
import { isOxlintPlugin } from "../linter/config/rc.ts";
import { jsonForOxlint } from "../linter/config/serde-json.ts";
import { FORMATTING } from "../linter/deprecated-data.ts";
import type { Linter } from "../linter/index.ts";
import { writeJson } from "../linter/message.ts";
import {
  type Registry,
  canonicalOxlintPlugin,
  oxlintCategoryOfKey,
  oxlintFilterKeys,
  oxlintRuleKey,
  oxlintWrittenName,
  parseRuleId,
} from "../linter/registry.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import { IS_LOADED_TWICE } from "../literals.ts";
import { basename, dirname, fromNative, isAbsolute, isAtOrInside, join, portable, relative, resolve, toNative } from "../paths.ts";
import {
  FRAMEWORKS_PACKAGES,
  FRAMEWORKS_TEST_RUNNERS,
  FRAMEWORKS_TYPE_MODULE,
  type Frameworks,
  PLUGIN_ALL,
  minorOf,
  pluginFollows,
  pluginFromOxlintPrefix,
  pluginHasNoRules,
  pluginIsAlwaysAvailable,
  pluginIsNativeUnderEslint,
  pluginSpellings,
} from "../rule.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExtractIf } from "../../model/alloc/vec/extract-if.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import {
  type Entry,
  EntryKind,
  HashMap,
  Keys,
  type VacantEntry,
  hashMapHashMapVecU8BoolFxBuildHasherDefault_Default,
  hashMapHashMapVecU8FrameworksFxBuildHasherDefault_Default,
} from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  type Json,
  JsonKind,
  getValueOfJson_2,
  getValueOfJson_4,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
  jsonGet,
  jsonIntoObject,
} from "../../sema/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const DEPENDS_ON_BOTH: Bytes = letters(" depends on both eslint and oxlint\n  Using oxlint's defaults. Add a config file to change that.");

const IS_INSTALLED_BUT: Bytes = letters(
  ' is installed, but its entry point cannot be found\n  Check "main" and "exports" in its package.json',
);

const IS_NOT_INSTALLED: Bytes = letters(" is not installed\n  Without Prettier, turn on bun/format instead of prettier/prettier");

const CAN_T_BE: Bytes = letters('" can\'t be the name of a plugin\n  Give it another: { name = "..", specifier = "');

const IS_BUILT_IN: Bytes = letters(
  '" is built in\n  Its rules work without it, so remove it from plugins\n  To run the package as well, give it another name: { name = "',
);

const NEEDS_ANOTHER_NAME_OXLINT_KEEPS: Bytes = letters(
  '" needs another name\n  oxlint keeps that one for its own rules, which bun lint doesn\'t have: { name = "',
);

const NEEDS_ANOTHER_NAME_THAT_ONE: Bytes = letters('" needs another name\n  That one is a built-in plugin\'s: { name = "');

const LOOKS_LIKE_OXLINT_CONFIG_TABLE: Lasting<Bytes[]> = [letters("categories"), letters("jsPlugins"), letters("options")];

function dropExtractIfVecU8AndJsonFn(
  extractIfs: Pinned<ExtractIf<[Pinned<Buf>, Json], Lasting<[Pinned<Buf>, Json][]>, Aim<[Pinned<Buf>, Json]>>>,
): void {
  for (;;) {
    const left = extractIfs.rest;
    if (left.length === 0) break;
    extractIfs.rest = subarray(left, 1);
    const item = left[0];
    extractIfs.kept.push(item);
  }
}

/**
 * The parsed `package.json` of the package that `specifier` names, found in `node_modules` from `directory` up. `null`
 * if `specifier` is a path.
 */
export function installedPackage(directory: Bytes, specifier: Bytes): Json | null {
  if (startsWithText(specifier, ".") || isAbsolute(specifier)) return null;
  const names = startsWithText(specifier, "@") ? 2 : 1;
  const iterator = split(specifier, letters("/"));
  const package_ = pinned(new Vec<Bytes>());
  let count = 0;
  while (count < names) {
    const next = iterator.iteratorNext();
    if (next === null) break;
    count++;
    package_.push(next);
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of package_.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(item);
  }
  const file = pinned(concat(letters("node_modules/"), buf.bytes(), letters("/package.json")));
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let json: Pinned<Buf> | null = null;
  for (;;) {
    const directory = next2();
    if (directory === null) break;
    const result: Pinned<Buf> | null = orNull(() => read(join(directory, file.bytes()).bytes()), ThrownSysErrorError);
    if (result !== null) {
      json = result;
      break;
    }
  }
  if (json === null) return null;
  return parse(json.bytes());
}

/**
 * Returns the nearest `package.json`, walking up from `directory`, that lists one of `tools` in `dependencies` or
 * `devDependencies`. The result is its path and one flag per tool. A `package.json` that lists none of them is
 * skipped, because a monorepo lists its tools in the root `package.json`.
 */
export function packageThatDependsOn(directory: Bytes, tools: [Bytes, Bytes, Bytes]): [Pinned<Buf>, [boolean, boolean, boolean]] | null {
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: [Pinned<Buf>, [boolean, boolean, boolean]] | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const f = (directory: Bytes): [Pinned<Buf>, [boolean, boolean, boolean]] | null => {
      const path = pinned(join(directory, letters("package.json")));
      const buf: Pinned<Buf> | null = orNull(() => read(path.bytes()), ThrownSysErrorError);
      if (buf === null) return null;
      const json: Json | null = parse(buf.bytes());
      if (json === null) return null;
      const name = tools[0];
      const x = NEW_TABLE.some(x2 => {
        const json2 = jsonGet(json, x2);
        return json2 !== null && jsonGet(json2, name) !== null;
      });
      const toolsName = tools[1];
      const x2 = NEW_TABLE.some(x => {
        const json2 = jsonGet(json, x);
        return json2 !== null && jsonGet(json2, toolsName) !== null;
      });
      const name2 = tools[2];
      const x3 = NEW_TABLE.some(x => {
        const json2: Json | null = jsonGet(json, x);
        return json2 !== null && jsonGet(json2, name2) !== null;
      });
      return true === x || true === x2 || true === x3 ? [path, [x, x2, x3]] : null;
    };
    const buf = f(item);
    if (buf !== null) {
      found = buf;
      break;
    }
  }
  return found;
}

/** The installed version of the package that `specifier` names. */
function installedVersion(directory: Bytes, specifier: Bytes): Pinned<Buf> | null {
  const package_ = installedPackage(directory, specifier);
  if (package_ === null) return null;
  const json = jsonGet(package_, letters("version"));
  if (json === null) return null;
  const str = jsonAsStr(json);
  if (str === null) return null;
  return Buf.of(str);
}

/** Which tool's conventions apply: what's ignored by default, what a pattern means. */
export const enum Flavor {
  /** `eslint.config.*` */
  Eslint,
  /** `.oxlintrc.json` */
  Oxlint,
  /** `.eslintrc.*` */
  EslintRc,
  /** No configuration file was found. */
  BuiltIn,
}

const enum Syntax {
  /** JavaScript or TypeScript that has to be executed. */
  Program,
  Json,
}

/** Configuration file names, in priority order. */
const NAMES: Lasting<[Bytes, Flavor, Syntax][]> = [
  [letters("eslint.config.js"), Flavor.Eslint, Syntax.Program],
  [letters("eslint.config.mjs"), Flavor.Eslint, Syntax.Program],
  [letters("eslint.config.cjs"), Flavor.Eslint, Syntax.Program],
  [letters("eslint.config.ts"), Flavor.Eslint, Syntax.Program],
  [letters("eslint.config.mts"), Flavor.Eslint, Syntax.Program],
  [letters("eslint.config.cts"), Flavor.Eslint, Syntax.Program],
  [letters(".oxlintrc.json"), Flavor.Oxlint, Syntax.Json],
  [letters(".oxlintrc.jsonc"), Flavor.Oxlint, Syntax.Json],
  [letters("oxlint.config.ts"), Flavor.Oxlint, Syntax.Program],
  [letters("oxlint.config.mts"), Flavor.Oxlint, Syntax.Program],
];

/**
 * The config used when there's no config file: which files are linted, and with which rules. For `$severityByKind` see
 * `Reader.setSeverityByKind`, for `$framework` and `$packageType` see `Config.getWithFrameworks`, for
 * `$withoutWarnings` see `Reader.withoutWarnings`, for `$sourceTypeBySyntax` and `$packageIsModule` see
 * `LanguageOptions.resolveSourceType`. The words `UNUSED_ON_PURPOSE` and `TEST_GLOBALS` are replaced with the
 * constants of that name, and the `basePath` `"PROJECT"` with the project's directory, so that a project in
 * `~/test/app` isn't all tests.
 *
 * The first `rules` only sets options. With `$defaultOptions` they're the rules' default options in a project with no
 * config file: a later setting that's just a severity keeps them, and one with options is merged over them key by key,
 * as ESLint does with a rule's own `meta.defaultOptions`. That goes for the presets below, bunfig.toml, `--rule` and
 * `/* eslint * /` comments.
 *
 * `react/jsx-uses-react` reports nothing. In a file with JSX it keeps `no-unused-vars` quiet about `React`, or about
 * the `h` of a `@jsx h` comment. It's an error so that `--quiet` doesn't skip it.
 */
const BUILT_IN: Bytes = bytesOf(
  '[\n    { "ignores": ["**/.git/", "**/*.min.js"] },\n    { "files": ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"] },\n    {\n        "$defaultOptions": true,\n        "rules": {\n            "no-constant-binary-expression": ["off", { "allowLiteralToggle": true }],\n            "no-empty-pattern": ["off", { "allowObjectPatternsAsParameters": true }],\n            "no-fallthrough": ["off", { "commentPattern": "(?i:falls?[\\\\s-]?through|no\\\\s?break)" }],\n            "no-irregular-whitespace": ["off", {\n                "skipComments": true, "skipTemplates": true, "skipJSXText": true, "skipRegExps": true\n            }],\n            "no-loss-of-precision": ["off", { "ignoreDecimals": true }],\n            "no-unused-expressions": ["off", { "allowShortCircuit": true, "allowTernary": true }],\n            "no-unused-vars": ["off", UNUSED_ON_PURPOSE],\n            "react/jsx-key": ["off", { "checkArraysOutsideJSX": false }],\n            "@typescript-eslint/no-loss-of-precision": ["off", { "ignoreDecimals": true }],\n            "@typescript-eslint/no-unused-expressions": ["off", { "allowShortCircuit": true, "allowTernary": true }],\n            "@typescript-eslint/no-misused-promises": ["off", { "checksVoidReturn": {\n                "arguments": true, "attributes": false, "inheritedMethods": true,\n                "properties": true, "returns": true, "variables": true\n            } }],\n            "@typescript-eslint/no-namespace": ["off", { "allowDeclarations": true }],\n            "@typescript-eslint/no-unused-vars": ["off", UNUSED_ON_PURPOSE]\n        }\n    },\n    {\n        "extends": ["eslint:recommended"],\n        "$severityByKind": true,\n        "languageOptions": {\n            "$env": { "browser": true, "node": true, "serviceworker": true },\n            "globals": {\n                "Bun": "readonly", "HTMLRewriter": "readonly", "ShadowRealm": "readonly",\n                "BuildMessage": "readonly", "ResolveMessage": "readonly",\n                "BuildError": "readonly", "ResolveError": "readonly"\n            },\n            "parserOptions": { "ecmaFeatures": { "jsx": true } }\n        },\n        "settings": {\n            "import/core-modules": ["bun", "bun:ffi", "bun:jsc", "bun:sqlite", "bun:test"],\n            "import/extensions": [".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"],\n            "import/external-module-folders": ["node_modules", "node_modules/@types"],\n            "import/parsers": { "@typescript-eslint/parser": [".ts", ".mts", ".cts", ".tsx"] },\n            "import/resolver": { "typescript": true }\n        },\n        "rules": { "no-unused-vars": "warn" }\n    },\n    {\n        "files": [\n            "**/*{.,_,-}{test,spec,e2e,cy}.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",\n            "**/*[sS]etup*{[tT]est,[jJ]est,[vV]itest}*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",\n            "**/*{[tT]est,[jJ]est,[vV]itest}*[sS]etup*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"\n        ],\n        "languageOptions": TEST_GLOBALS\n    },\n    {\n        "basePath": "PROJECT",\n        "files": ["**/{__tests__,__mocks__,test,tests,spec,e2e,cypress}/**"],\n        "languageOptions": TEST_GLOBALS\n    },\n    {\n        "files": ["**/*.{ts,mts,cts,tsx}"],\n        "extends": ["typescript-eslint/TYPESCRIPT"],\n        "$severityByKind": true,\n        "rules": {\n            "@typescript-eslint/no-require-imports": "off",\n            "@typescript-eslint/no-unused-vars": "warn"\n        }\n    },\n    { "files": ["**/*.cts"], "languageOptions": { "sourceType": "commonjs" } },\n    {\n        "files": ["**/*.{js,jsx,ts,tsx}"],\n        "ignores": ["**/*.d.ts"],\n        "languageOptions": { "$sourceTypeBySyntax": true }\n    },\n    { "$packageType": "module", "languageOptions": { "$packageIsModule": true } },\n    {\n        "rules": {\n            "bun:test/no-disabled-tests": "warn",\n            "bun:test/no-export": "warn",\n            "bun:test/no-focused-tests": "error",\n            "bun:test/valid-describe-callback": "error",\n            "bun:test/valid-expect": "error",\n            "bun:test/valid-expect-in-promise": "error"\n        }\n    },\n    { "rules": { "react/jsx-uses-react": "error" } },\n    {\n        "$framework": "react",\n        "rules": {\n            "react-hooks/rules-of-hooks": "error",\n            "react-hooks/exhaustive-deps": "warn",\n            "react/jsx-key": "error"\n        }\n    },\n    {\n        "files": ["**/*.d.{ts,mts,cts}", "**/*.d.*.ts"],\n        "$withoutWarnings": true,\n        "linterOptions": { "reportUnusedDisableDirectives": "off" }\n    }\n]',
);

/** Options for both `no-unused-vars` rules in `BUILT_IN`. A name that starts with `_` is unused on purpose. */
const UNUSED_ON_PURPOSE: Bytes = bytesOf(
  '{\n    "argsIgnorePattern": "^_", "varsIgnorePattern": "^_", "caughtErrorsIgnorePattern": "^_",\n    "destructuredArrayIgnorePattern": "^_", "ignoreRestSiblings": true\n}',
);

const TEST_GLOBALS: Bytes = bytesOf(
  '{\n    "$env": { "jest": true, "mocha": true },\n    "globals": {\n        "expectTypeOf": "readonly", "vi": "readonly", "fdescribe": "readonly",\n        "cy": "readonly", "Cypress": "readonly", "assert": "readonly", "chai": "readonly"\n    }\n}',
);

/** Parses `BUILT_IN`. `withTypes` also turns on the rules that need types. */
function builtInJson(withTypes: boolean, project: Bytes): Json {
  const preset = withTypes ? letters("recommended-type-checked") : letters("recommended");
  const text = pinned(replaceOwned(BUILT_IN, letters("TYPESCRIPT"), preset));
  const text2 = pinned(replaceOwned(text.bytes(), letters("UNUSED_ON_PURPOSE"), UNUSED_ON_PURPOSE));
  const text3 = pinned(replaceOwned(text2.bytes(), letters("TEST_GLOBALS"), TEST_GLOBALS));
  const json = parse(text3.bytes()) ?? { kind: JsonKind.Null };
  // Set here and not in the text, because a path can contain any character.
  if (json.kind === JsonKind.Array) {
    const objects = json.value;
    const all = objects.all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (item.kind === JsonKind.Object) {
        const entries = item.value;
        const bufs = entries.all();
        let basePath: Aim<[Pinned<Buf>, Json]> | null = null;
        for (let i2 = 0; i2 < bufs.length; i2++) {
          if (isText(bufs[i2][0].bytes(), "basePath")) {
            basePath = oneOf(bufs, i2);
            break;
          }
        }
        if (basePath !== null) {
          aim<[Pinned<Buf>, Json]>(basePath, [
            aimed<[Pinned<Buf>, Json]>(basePath)[0],
            { kind: JsonKind.String, value: pinned(Buf.of(project)) },
          ]);
        }
      }
    }
  }
  return json;
}

/** `BUILT_IN` on its own: the rules that are on when nothing is configured. */
export function defaults(registry: Pinned<Registry>): Pinned<Config> | null {
  return orNull(
    () =>
      Config.withoutConfigFile(registry, letters("/"), builtInJson(false, letters("/")), new Vec<[Pinned<JsPluginRulesPlugin>, Json]>()),
    ThrownFlatConfigError,
  );
}

/** In a Vite+ project, the files whose `lint` and `fmt` fields are the oxlint and oxfmt configs, in priority order. */
export const VITE_CONFIG_NAMES: Lasting<Bytes[]> = [
  letters("vite.config.ts"),
  letters("vite.config.mts"),
  letters("vite.config.cts"),
  letters("vite.config.js"),
  letters("vite.config.mjs"),
  letters("vite.config.cjs"),
];

/**
 * The error for a `VITE_CONFIG_NAMES` file passed with `--config` that has no `lint` field. A file found by lookup
 * is skipped instead.
 */
const HAS_NO_LINT_FIELD: Bytes = bytesOf("Expected a `lint` field in the default export of ");

function hasNoLintField(found: Pinned<Loaded> | ThrownFatal): boolean {
  "use inline";
  if (found instanceof ThrownFatal) {
    const why = found.error;
    if (startsWith(why.bytes(), HAS_NO_LINT_FIELD)) return true;
  }
  return false;
}

/**
 * True if a run in `cwd` emulates oxlint, as far as can be told without reading a configuration: by `--flavor`, or
 * else by which tool's file is nearest.
 */
export function emulatesOxlint(flavor: Tool | null, cwd: Bytes): boolean {
  let next: Bytes | null = cwd;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  if (flavor !== null) return flavor === Tool.Oxlint;
  // If both are in the same directory, oxlint's wins.
  let found: boolean | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const f = (directory: Bytes): boolean | null => {
      const all = pinned(new Vec<[Bytes, Flavor, Syntax]>());
      for (const item of NAMES) {
        if (!isFile(join(directory, item[0]).bytes())) continue;
        all.push(item);
      }
      let present = all.all();
      if (present.length === 0) return null;
      let holds: boolean = false;
      for (;;) {
        const left = present;
        if (left.length === 0) break;
        present = subarray(left, 1);
        if (left[0][1] === Flavor.Oxlint) {
          holds = true;
          break;
        }
      }
      return holds;
    };
    const f2 = f(item);
    if (f2 !== null) {
      found = f2;
      break;
    }
  }
  return found ?? false;
}

/** The ESLint configuration file that applies in `cwd`: the nearest one, unless an oxlint config is as near or nearer. */
function eslintConfigFile(cwd: Bytes): Pinned<Buf> | null {
  let next: Bytes | null = cwd;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: Pinned<Buf> | null | undefined = undefined;
  for (let item = next2(); item !== null; item = next2()) {
    const f = (directory: Bytes): Pinned<Buf> | null | undefined => {
      let holds: boolean = false;
      for (const item of NAMES) {
        if (item[1] !== Flavor.Oxlint) continue;
        if (isFile(join(directory, item[0]).bytes())) {
          holds = true;
          break;
        }
      }
      if (holds) return null;
      let bytes: Bytes | null = null;
      outer2: {
        for (const item of NAMES) {
          if (item[1] !== Flavor.Eslint) continue;
          const name = item[0];
          if (isFile(join(directory, name).bytes())) {
            bytes = name;
            break outer2;
          }
        }
        for (const item of DRIVER_ESLINTRC_NAMES) {
          if (isFile(join(directory, item).bytes())) {
            bytes = item;
            break outer2;
          }
        }
      }
      if (bytes === null) return undefined;
      const isConfig = !isText(bytes, "package.json") || hasEslintrcFile(directory);
      return isConfig ? join(directory, bytes) : undefined;
    };
    const buf = f(item);
    if (buf !== undefined) {
      found = buf;
      break;
    }
  }
  if (found === undefined) return null;
  return found;
}

/** True if the file at `path`, passed with `--config`, has fields that only an oxlint config has. */
function looksLikeOxlintConfig(path: Bytes, pipes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): boolean {
  const result: Pinned<Buf> | null = orNull(() => namedPipesRead(pipes, path), ThrownSysErrorError);
  const json: Json | null = result !== null ? parse(result.bytes()) : null;
  if (json === null) return false;
  const json2 = jsonGet(json, letters("$schema"));
  const schema: Bytes | null = json2 !== null ? jsonAsStr(json2) : null;
  return LOOKS_LIKE_OXLINT_CONFIG_TABLE.some(x => jsonGet(json, x) !== null) || (schema !== null && contains(schema, letters("oxlint")));
}

/** Result of `readFrameworks` for one package.json. */
export class PackageFrameworks implements Value {
  constructor(
    /**
     * The `Frameworks` listed in `dependencies`, `devDependencies` or `peerDependencies`. `null` if the file has
     * none of the three fields (a nested `{ "type": "module" }`, for example), so the caller should use the next
     * package.json up. An empty `"dependencies": {}` is `Some`.
     */
    readonly listed: Frameworks | null,
    /**
     * `Frameworks.TYPE_MODULE` or empty. The nearest package.json always decides this, as in Node and Bun's
     * resolver.
     */
    readonly moduleType: Frameworks,
  ) {}
}

/** Reads `directory/package.json`. Returns `null` if it doesn't exist or isn't a JSON object. */
export function readFrameworks(directory: Bytes): PackageFrameworks | null {
  const package_: Pinned<Buf> | null = orNull(() => read(join(directory, letters("package.json")).bytes()), ThrownSysErrorError);
  if (package_ === null) return null;
  const package_2: Json | null = parse(package_.bytes());
  if (!(package_2 !== null && jsonAsObject(package_2) !== null)) return null;
  const fields = pinned(new Vec<Json>());
  for (const item of [letters("dependencies"), letters("devDependencies"), letters("peerDependencies")] as const) {
    const json = jsonGet(package_2, item);
    if (json === null) continue;
    fields.push(json);
  }
  let listed: Frameworks | null;
  if (fields.length !== 0) {
    let frameworks: Frameworks = 0;
    for (const item of [FRAMEWORKS_PACKAGES[0], FRAMEWORKS_PACKAGES[1], FRAMEWORKS_PACKAGES[2], FRAMEWORKS_PACKAGES[3]] as const) {
      const name = item[0];
      if (!fields.all().some(x => jsonGet(x, bytesNear(name)) !== null)) continue;
      const item2 = item[1];
      frameworks |= item2;
    }
    listed = frameworks;
  } else {
    listed = null;
  }
  const json = jsonGet(package_2, letters("type"));
  const bytes: Bytes | null = json !== null ? jsonAsStr(json) : null;
  return new PackageFrameworks(listed, bytes !== null && isText(bytes, "module") ? FRAMEWORKS_TYPE_MODULE : 0);
}

/**
 * Combines a directory's `own` `readFrameworks` result with its `parent` directory's frameworks. The closest
 * package.json wins, except that a package without a test runner inherits the one from above.
 *
 * `isRepositoryRoot`: `gitignore::isRoot` of the directory. A test runner isn't inherited from outside the
 * repository, such as from a package.json in the home directory. Nothing else stops there: a submodule without a
 * package.json is still part of the React project around it.
 */
export function inheritFrameworks(parent: Frameworks, own: PackageFrameworks | null, isRepositoryRoot: boolean): Frameworks {
  const moduleType = own !== null ? own.moduleType : parent & FRAMEWORKS_TYPE_MODULE;
  const parent2 = isRepositoryRoot ? parent & (~FRAMEWORKS_TEST_RUNNERS & 255) : parent;
  // With both runners' plugins on, each problem would be reported twice.
  const own2 = own !== null ? own.listed : null;
  const frameworks =
    own2 !== null && (own2 & FRAMEWORKS_TEST_RUNNERS) !== 0 ? own2 : own2 !== null ? own2 | (parent2 & FRAMEWORKS_TEST_RUNNERS) : parent2;
  return (frameworks & (~FRAMEWORKS_TYPE_MODULE & 255)) | moduleType;
}

export class Loaded implements Value {
  constructor(
    readonly config: Inline<Pinned<Config>>,
    readonly flavor: Flavor,
    /** The file it was loaded from. ESLint 8 merges several files, so there it's the closest one. */
    readonly file: Pinned<Buf> | null,
    /**
     * `options.typeAware` in an `.oxlintrc.json`: whether the type-aware rules run, for all files. `null` means each
     * file's configuration decides.
     */
    readonly wantsTypes: boolean | null,
    /** `options.denyWarnings` */
    readonly deniesWarnings: boolean,
    /** `options.maxWarnings` */
    readonly maxWarnings: i64 | null,
    /** False for `options.respectEslintDisableDirectives: false`. */
    readonly respectsEslintComments: boolean,
    /** `options.typeCheck` */
    readonly checksTypes: boolean,
    /** With an `eslint.config.js`, if the `eslint` package is installed: the input for ESLint's own `Linter`. */
    readonly forEslint: ForEslint | null,
  ) {}

  /** The `Framework` of the file at `path`, if its embedded scripts are what gets linted, as oxlint does. */
  framework(this: Pinned<Loaded>, path: Bytes): Framework | null {
    "use inline";
    const framework2 = frameworkOf(path);
    return framework2 !== null && this.flavor === Flavor.Oxlint ? framework2 : null;
  }

  /** How the file at `path`, whose configuration is `config`, is linted. oxlint has no processors. */
  routes(this: Pinned<Loaded>, config: Pinned<ResolvedConfig>, path: Bytes): Route {
    const route = config.route(path);
    if (route === Route.Processor) {
      const flavor = this.flavor;
      if (!(flavor === Flavor.Eslint || flavor === Flavor.EslintRc)) return Route.Unsupported;
    }
    if (route === Route.Eslint && this.forEslint === null) return Route.Unsupported;
    return route;
  }
}

/** The input for ESLint's own `Linter` that's the same for all files under one configuration file. */
class ForEslint implements Value {
  constructor(
    /** JSON: see `Host.lintWithEslint`. */
    readonly run: Pinned<Buf>,
    /** For a file whose configuration has values that JSON can't represent. */
    readonly whole: Pinned<Configuration>,
  ) {}
}

export class Loader implements Value {
  readonly isLegacyAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get isLegacy(): boolean | null {
    return this.isLegacyAt[0];
  }

  set isLegacy(x: boolean | null) {
    this.isLegacyAt[0] = x;
  }

  readonly rulesdirAt: Inline<Lasting<(Json | ThrownFatal | null)[]>, 1>;

  get rulesdir(): Json | ThrownFatal | null {
    return this.rulesdirAt[0];
  }

  set rulesdir(x: Json | ThrownFatal | null) {
    this.rulesdirAt[0] = x;
  }

  readonly toolAt: Inline<Lasting<(Flavor | null | undefined)[]>, 1>;

  get tool(): Flavor | null | undefined {
    return this.toolAt[0];
  }

  set tool(x: Flavor | null | undefined) {
    this.toolAt[0] = x;
  }

  readonly ignoredEslintConfigAt: Inline<Lasting<([Pinned<Buf>, Pinned<Buf>] | null)[]>, 1>;

  get ignoredEslintConfig(): [Pinned<Buf>, Pinned<Buf>] | null {
    return this.ignoredEslintConfigAt[0];
  }

  set ignoredEslintConfig(x: [Pinned<Buf>, Pinned<Buf>] | null) {
    this.ignoredEslintConfigAt[0] = x;
  }

  readonly hasEslintConfigFileAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get hasEslintConfigFile(): boolean | null {
    return this.hasEslintConfigFileAt[0];
  }

  set hasEslintConfigFile(x: boolean | null) {
    this.hasEslintConfigFileAt[0] = x;
  }

  readonly lacksFileAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get lacksFile(): boolean | null {
    return this.lacksFileAt[0];
  }

  set lacksFile(x: boolean | null) {
    this.lacksFileAt[0] = x;
  }

  readonly refusedAt: Inline<Lasting<(Pinned<Buf> | null)[]>, 1>;

  get refused(): Pinned<Buf> | null {
    return this.refusedAt[0];
  }

  set refused(x: Pinned<Buf> | null) {
    this.refusedAt[0] = x;
  }

  readonly mistakeAt: Inline<Lasting<(Pinned<Buf> | null)[]>, 1>;

  get mistake(): Pinned<Buf> | null {
    return this.mistakeAt[0];
  }

  set mistake(x: Pinned<Buf> | null) {
    this.mistakeAt[0] = x;
  }

  readonly wantsTypesAt: Inline<Lasting<(boolean | null | undefined)[]>, 1>;

  get wantsTypes(): boolean | null | undefined {
    return this.wantsTypesAt[0];
  }

  set wantsTypes(x: boolean | null | undefined) {
    this.wantsTypesAt[0] = x;
  }

  readonly isVitePlusAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get isVitePlus(): boolean | null {
    return this.isVitePlusAt[0];
  }

  set isVitePlus(x: boolean | null) {
    this.isVitePlusAt[0] = x;
  }

  constructor(
    readonly linter: Linter,
    readonly options: Pinned<Options>,
    readonly environment: Pinned<Environment>,
    /** Loads JavaScript plugins. */
    readonly jsPlugins: Pinned<Host>,
    /** The configuration for the files in each directory. */
    readonly byDirectory: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Pinned<Loaded> | ThrownFatal, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Pinned<Loaded> | ThrownFatal, typeof OfBuf>
        >
      >
    >,
    /**
     * Keyed by the config file's path, which is empty for no file. Each file is read once, by the first thread that
     * needs it.
     */
    readonly byFile: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, typeof OfBuf>
        >
      >
    >,
    /** Warnings for the user, in the order they came up. */
    readonly warnings: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /**
     * Things a configuration asks for that aren't supported, one line each: rules that don't exist here, files in a
     * language that isn't parsed here. Silently doing less than the tool being replaced and finding no problems is
     * worse than failing.
     */
    readonly unsupported: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** Suggestions for the user, one line each. They aren't problems. */
    readonly advice: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** `eslintrc::usesFlatConfig` */
    readonly flatConfig: boolean | null,
    /** `Loader.isEslint8CommandLine` */
    isLegacy: boolean | null,
    /** `rulesdir::load`, run once for all directories. */
    rulesdir: Json | ThrownFatal | null,
    /** `Loader.tool` */
    tool: Flavor | null | undefined,
    /** `Loader.ignoredEslintConfig` */
    ignoredEslintConfig: [Pinned<Buf>, Pinned<Buf>] | null,
    /** `Loader.ignoredEslintConfigsBelow` */
    readonly ignoredEslintConfigsBelow: Inline<Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, Vec<[Pinned<Buf>, Pinned<Buf>]>>>>,
    /** Cache for `Loader.hasOxlintConfig`, keyed by directory. */
    readonly hasOxlintConfig: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, boolean, typeof OfBuf>>, HashMap<Pinned<Buf>, boolean, typeof OfBuf>>>
    >,
    /** True if the working directory or one of its parents has an `eslint.config.*`, and ESLint is the run's tool. */
    hasEslintConfigFile: boolean | null,
    /** `Loader.lacksFile` */
    lacksFile: boolean | null,
    /** `Loader.name` */
    readonly named: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** `Loader.refused` */
    refused: Pinned<Buf> | null,
    /** `Loader.mistake` */
    mistake: Pinned<Buf> | null,
    /**
     * The [built-in plugins](Loader::built_in_plugins) whose package is also installed, each with its `$jsPlugins`
     * entry. The package provides the rules that aren't implemented here, and the ones that hand a file over to it.
     */
    readonly builtInPluginPackages: Inline<Pinned<GuardedBy<Pinned<Vec<[Pinned<Buf>, Json]>>, Vec<[Pinned<Buf>, Json]>>>>,
    /** `options.typeAware` from the working directory's configuration, if it's an oxlint config. */
    wantsTypes: boolean | null | undefined,
    /**
     * True for a Vite+ project without a linter config file, so the `VITE_CONFIG_NAMES` files are the ones that
     * apply.
     */
    isVitePlus: boolean | null,
    /**
     * The directories the file search started from, and the `tsconfig.json` and `jsconfig.json` files in the
     * directories it listed, so `Inferred` doesn't have to hit the file system for them.
     */
    readonly searchedFrom: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    readonly tsconfigs: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** Cache for `Loader.detectFrameworks`, keyed by directory. */
    readonly frameworks: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, Frameworks, typeof OfBuf, Buf>>, HashMap<Pinned<Buf>, Frameworks, typeof OfBuf, Buf>>>
    >,
  ) {
    this.isLegacyAt = [isLegacy];
    this.rulesdirAt = [rulesdir];
    this.toolAt = [tool];
    this.ignoredEslintConfigAt = [ignoredEslintConfig];
    this.hasEslintConfigFileAt = [hasEslintConfigFile];
    this.lacksFileAt = [lacksFile];
    this.refusedAt = [refused];
    this.mistakeAt = [mistake];
    this.wantsTypesAt = [wantsTypes];
    this.isVitePlusAt = [isVitePlus];
  }

  moved(): Loader {
    return new Loader(
      this.linter,
      this.options,
      this.environment,
      this.jsPlugins,
      this.byDirectory.moved(),
      this.byFile.moved(),
      this.warnings.moved(),
      this.unsupported.moved(),
      this.advice.moved(),
      this.flatConfig,
      this.isLegacy,
      this.rulesdir,
      this.tool,
      this.ignoredEslintConfig,
      this.ignoredEslintConfigsBelow.moved(),
      this.hasOxlintConfig.moved(),
      this.hasEslintConfigFile,
      this.lacksFile,
      this.named.moved(),
      this.refused,
      this.mistake,
      this.builtInPluginPackages.moved(),
      this.wantsTypes,
      this.isVitePlus,
      this.searchedFrom.moved(),
      this.tsconfigs.moved(),
      this.frameworks.moved(),
    );
  }

  static new(linter: Linter, options: Pinned<Options>, environment: Pinned<Environment>, jsPlugins: Pinned<Host>): Loader {
    return new Loader(
      linter,
      options,
      environment,
      jsPlugins,
      /* byDirectory */ GuardedBy.new<
        Pinned<HashMap<Pinned<Buf>, Pinned<Loaded> | ThrownFatal, typeof OfBuf>>,
        HashMap<Pinned<Buf>, Pinned<Loaded> | ThrownFatal, typeof OfBuf>
      >(HashMap.default2(OfBuf)).moved(),
      /* byFile */ GuardedBy.new<
        Pinned<HashMap<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, typeof OfBuf>>,
        HashMap<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, typeof OfBuf>
      >(HashMap.default2(OfBuf)).moved(),
      /* warnings */ GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>()).moved(),
      /* unsupported */ GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>()).moved(),
      /* advice */ GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>()).moved(),
      usesFlatConfig(),
      /* isLegacy */ null,
      /* rulesdir */ null,
      /* tool */ undefined,
      /* ignoredEslintConfig */ null,
      /* ignoredEslintConfigsBelow */ GuardedBy.default_2<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, Vec<[Pinned<Buf>, Pinned<Buf>]>>(
        vecVecU8AndVecU8Default,
      ).moved(),
      /* hasOxlintConfig */ GuardedBy.default<
        Pinned<HashMap<Pinned<Buf>, boolean, typeof OfBuf>>,
        HashMap<Pinned<Buf>, boolean, typeof OfBuf>
      >(hashMapHashMapVecU8BoolFxBuildHasherDefault_Default).moved(),
      /* hasEslintConfigFile */ null,
      /* lacksFile */ null,
      /* named */ GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default).moved(),
      /* refused */ null,
      /* mistake */ null,
      /* builtInPluginPackages */ GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Json]>>, Vec<[Pinned<Buf>, Json]>>(
        new Vec<[Pinned<Buf>, Json]>(),
      ).moved(),
      /* wantsTypes */ undefined,
      /* isVitePlus */ null,
      /* searchedFrom */ GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default).moved(),
      /* tsconfigs */ GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default).moved(),
      GuardedBy.default<Pinned<HashMap<Pinned<Buf>, Frameworks, typeof OfBuf, Buf>>, HashMap<Pinned<Buf>, Frameworks, typeof OfBuf, Buf>>(
        hashMapHashMapVecU8FrameworksFxBuildHasherDefault_Default,
      ).moved(),
    );
  }

  /** True if anything reads `searchedFrom` and `tsconfigs`, which only `InferGlobals.ByOptions` does. */
  collectsTsconfigs(this: Pinned<Loader>): boolean {
    return this.options.inferGlobals === null && this.options.infersGlobalsByOptions;
  }

  /** A loader that reads ESLint 8's configuration files, whatever else exists. */
  static forEslint8(linter: Linter, options: Pinned<Options>, environment: Pinned<Environment>, jsPlugins: Pinned<Host>): Loader {
    const loader = pinned(Loader.new(linter, options, environment, jsPlugins));
    let isSet = false;
    const turn = beginOnce(addressOfElement(loader.isLegacyAt, 0));
    try {
      if (loader.isLegacyAt[0] === null) {
        loader.isLegacyAt[0] = true;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    return loader.moved();
  }

  warn(this: Pinned<Loader>, parts: Lasting<Bytes[]>): void {
    const warning = pinned(new Buf());
    for (const part of parts) warning.add(part);
    const warnings = this.warnings.lock();
    try {
      if (!warnings.unsynchronizedValue.all().some(other => isSame(other.bytes(), warning.bytes()))) {
        warnings.unsynchronizedValue.push(warning);
        return;
      }
      return;
    } finally {
      warnings.drop();
    }
  }

  /** Adds to `Loader.advice`. */
  advise(this: Pinned<Loader>, line: Pinned<Buf>): void {
    const advice = this.advice.lock();
    try {
      if (!advice.unsynchronizedValue.all().some(other => isSame(other.bytes(), line.bytes()))) {
        advice.unsynchronizedValue.push(line);
        return;
      }
      return;
    } finally {
      advice.drop();
    }
  }

  /**
   * Adds a line of `Config.advice`. "<package> <version> is installed, but .. match <ours>" has the version from
   * the plugin's `meta.version`, which can be stale: eslint-plugin-react-hooks 7.1.1 says 7.0.0. The version in its
   * package.json is used instead.
   */
  adviseIfTrue(this: Pinned<Loader>, line: Bytes, directory: Bytes): void {
    const iterator = split(line, letters(" "));
    const words = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) words.push(next);
    if (words.length >= 4 && isText(words.room[words.length - 2], "match")) {
      const package_ = words.room[0];
      const claimed = words.room[1];
      const ours = words.room[words.length - 1];
      const installed = installedVersion(directory, package_);
      if (installed !== null && !isSame(installed.bytes(), claimed)) {
        if (
          orderOfOptions(minorOf(installed.bytes()), minorOf(ours), (x, y) => {
            const x2 = x[0];
            const x3 = y[0];
            const x4 = x[1];
            const x5 = y[1];
            return orderOf(x2, x3) || orderOf(x4, x5);
          }) < 0
        ) {
          this.advise(concat(package_, letters(" "), installed.bytes(), cut(line, package_.length + 1 + claimed.length)));
        }
        return;
      }
    }
    this.advise(Buf.of(line));
  }

  /**
   * Adds advice if the project's `typescript` is older than the version whose behavior the type checker follows. It
   * reads one file.
   */
  adviseAboutTypescript(this: Pinned<Loader>): void {
    const installed = installedVersion(this.cwd(), letters("typescript"));
    if (installed !== null) {
      const minor = minorOf(installed.bytes());
      const buf = minor !== null && (orderOf(minor[0], 7) || orderOf(minor[1], 0)) < 0 ? installed : null;
      if (buf !== null) {
        const all = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [
          letters("typescript "),
          buf.bytes(),
          letters(" is installed, but bun lint checks types like TypeScript 7"),
        ];
        for (const item of bytess) all.add(item);
        this.advise(all);
      }
    }
  }

  /**
   * Adds advice about rules that ran in JavaScript even though they're built in. `sources` has, for each plugin in
   * `jsPlugins`, its prefix, the directory of the file that lists it, and its specifier.
   */
  adviseAboutJsPlugins(this: Pinned<Loader>, config: Pinned<Config>, sources: Lasting<[Bytes, Pinned<Buf>, Pinned<Buf>][]>): void {
    for (const item of config.shadowedBuiltinPlugins(this.linter.registry).all()) {
      const { prefix, plugin, builtIn, others } = item;
      const result = sources.find(item => isSame(item[0], prefix)) ?? null;
      if (result === null) continue;
      const [, directory, specifier] = result;
      const installed = installedVersion(directory.bytes(), specifier.bytes());
      const ours = pluginFollows(plugin);
      let rules: Bytes;
      let them: Bytes;
      if (builtIn === 1) {
        rules = letters(" rule");
        them = letters("it");
      } else {
        rules = letters(" rules");
        them = letters("them");
      }
      const native = formatOxlintPlugin(prefix);
      const line = pinned(
        concat(
          bytesNear(String(builtIn)),
          letters(' "'),
          prefix,
          letters('"'),
          rules,
          letters(" ran in JavaScript from "),
          specifier.bytes(),
        ),
      );
      if (installed !== null) line.add(concat(letters(" "), installed.bytes()).bytes());
      line.add(concat(letters(", but bun lint has "), them, letters(" built in")).bytes());
      if (ours !== null) line.add(concat(letters(" (version "), bytesNear(ours), letters(")")).bytes());
      line.add(concat(letters("\n  To use the built-in"), rules, letters(", ")).bytes());
      const forTheOthers = others === 1 ? " for the other rule." : ` for the other ${others} rules.`;
      const theOthers = others === 1 ? letters("the other rule") : letters("the other rules");
      // `plugins` doesn't accept the name of a plugin that's always on.
      const alwaysAvailable = pluginIsAlwaysAvailable(plugin);
      line.add(
        (others === 0 && alwaysAvailable
          ? pinned(concat(letters("remove "), specifier.bytes(), letters(' from "jsPlugins".')))
          : others === 0 && !alwaysAvailable
            ? pinned(
                concat(letters("remove "), specifier.bytes(), letters(' from "jsPlugins" and add "'), native, letters('" to "plugins".')),
              )
            : alwaysAvailable
              ? pinned(
                  concat(
                    letters('give the plugin another name: "jsPlugins": [{ "name": "'),
                    prefix,
                    letters('-js", "specifier": "'),
                    specifier.bytes(),
                    letters('" }]. Then rename '),
                    theOthers,
                    letters(' to "'),
                    prefix,
                    letters('-js/..".'),
                  ),
                )
              : pinned(
                  concat(
                    letters("rename "),
                    them,
                    letters(' to "'),
                    native,
                    letters('/.." and add "'),
                    native,
                    letters('" to "plugins". Keep '),
                    specifier.bytes(),
                    bytesNear(forTheOthers),
                  ),
                )
        ).bytes(),
      );
      const x = installed !== null ? minorOf(installed.bytes()) : null;
      const y = ours !== null ? minorOf(bytesNear(ours)) : null;
      if (!(x === null || y === null ? x === null && y === null : x[0] === y[0] && x[1] === y[1])) line.addText(" Reports may differ.");
      this.advise(line);
    }
  }

  /** Adds to `Loader.unsupported`. */
  addUnsupported(this: Pinned<Loader>, parts: Lasting<Bytes[]>): void {
    const line = pinned(new Buf());
    for (const part of parts) line.add(part);
    const unsupported = this.unsupported.lock();
    try {
      if (!unsupported.unsynchronizedValue.all().some(other => isSame(other.bytes(), line.bytes()))) {
        unsupported.unsynchronizedValue.push(line);
        return;
      }
      return;
    } finally {
      unsupported.drop();
    }
  }

  cwd(this: Pinned<Loader>): Bytes {
    return this.environment.cwd.bytes();
  }

  /** True if every file uses the same configuration, wherever it is. */
  hasOneConfiguration(this: Pinned<Loader>): boolean {
    return this.options.config !== null || !this.options.configLookup;
  }

  /**
   * True if a configuration file other than the working directory's has been read. In that case oxlint doesn't print
   * the number of rules.
   */
  hasNestedConfigurations(this: Pinned<Loader>): boolean {
    // The empty key is the built-in configuration, which `lacksFile` loads only to compare with.
    using byFile = this.byFile.lock();
    const iterator: Pinned<
      Keys<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>
    > = new Keys<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>(
      byFile.unsynchronizedValue.iter<Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>(),
    );
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.length === 0) continue;
      count++;
    }
    return count > 1;
  }

  /** `Options.bunfigBaseDirectory` */
  bunfigBaseDirectory(this: Pinned<Loader>): Buf {
    return this.options.bunfigBaseDirectory(this.cwd());
  }

  /**
   * The directory that patterns are relative to in the file passed with `--config` or set as `config` in
   * bunfig.toml.
   */
  namedConfigBaseDirectory(this: Pinned<Loader>): Buf {
    "use inline";
    if (this.options.configIsFromBunfig) return this.bunfigBaseDirectory();
    return Buf.of(this.cwd());
  }

  /** bunfig.toml's `ignorePatterns` and the `--ignore-pattern` values, each with the directory they're relative to. */
  ignorePatterns(this: Pinned<Loader>): [[Pinned<Buf>, Lasting<Pinned<Buf>[]>], [Pinned<Buf>, Lasting<Pinned<Buf>[]>]] {
    const all = this.options.ignorePattern;
    const at = Math.min(this.options.bunfigIgnorePatternCount, all.length);
    const bunfigPatterns = subarray(all.room, 0, at);
    const flagPatterns = subarray(all.room, at, all.length);
    return [
      [this.bunfigBaseDirectory(), bunfigPatterns],
      [Buf.of(this.cwd()), flagPatterns],
    ];
  }

  /**
   * Writes `[[lint.overrides]]` as config objects in the given `shape`. The command line's rules and globals go
   * last, as one more override that matches every file. `basePath` is what the config resolves patterns against,
   * unless an override says otherwise.
   */
  overrides(this: Pinned<Loader>, shape: Shape, basePath: Bytes): Vec<Json> {
    const start = pinned(this.bunfigBaseDirectory());
    const fromArgs = this.options.commandLineOptions;
    let last: Pinned<Override> | null;
    if (fromArgs !== null) {
      const ofText = pinned(vecOf<Pinned<Buf>>([Buf.ofText("**/*")]));
      const rules = pinned(rulesOf(fromArgs, this.cwd()));
      const x = pinned(vecOf(fromArgs.wildcards.all().map(x => x.clone())));
      const json = globalsOf(fromArgs);
      const bufs = json !== null ? jsonIntoObject(json) : null;
      last = new Override(
        /* files */ ofText.moved(),
        /* excluded */ new Vec<Pinned<Buf>>(),
        rules.moved(),
        /* ruleLocations */ new Records<BunfigRule>(),
        /* wildcards */ x.moved(),
        /* globals */ (bufs ?? pinned(new Vec<[Pinned<Buf>, Json]>())).moved(),
        /* settings */ new Vec<[Pinned<Buf>, Json]>(),
      );
    } else {
      last = null;
    }
    let last2: Pinned<Override> | null;
    if (last !== null) last2 = !(last.rules.length === 0 && last.globals.length === 0 && last.wildcards.length === 0) ? last : null;
    else last2 = null;
    const all = this.options.overrides.all();
    const overrides2: Lasting<Pinned<Override>[]> = last2 !== null ? [last2] : [];
    const overrideObjects = pinned(new Vec<Json>());
    const count = all.length;
    const count2 = count + overrides2.length;
    for (let i = 0; i < count2; i++) {
      const it = i < count ? all[i] : overrides2[i - count];
      const entries = pinned(vecOf<[Bytes, Json]>([[letters("files"), stringsOf(it.files.all())]]));
      if (it.excluded.length !== 0) {
        let key: Bytes;
        switch (shape) {
          case Shape.Flat:
          case Shape.Native:
            key = letters("ignores");
            break;
          case Shape.Oxlint:
            key = letters("excludeFiles");
            break;
          default:
            key = letters("excludedFiles");
            break;
        }
        entries.push([key, stringsOf(it.excluded.all())]);
      }
      // Tells each config reader to parse the patterns as Bun's globs instead of its own tool's.
      entries.push([letters("$globsOfBun"), { kind: JsonKind.Bool, value: true }]);
      // See `legacy_config`.
      if (!isSame(basePath, start.bytes())) {
        switch (shape) {
          case Shape.Flat:
          case Shape.Native: {
            const it = start.bytes();
            entries.push([letters("basePath"), { kind: JsonKind.String, value: pinned(Buf.of(it)) }]);
            break;
          }
          case Shape.Oxlint: {
            const it = start.bytes();
            entries.push([letters("$basePath"), { kind: JsonKind.String, value: pinned(Buf.of(it)) }]);
            break;
          }
          default:
            break;
        }
      }
      if (it.rules.length !== 0) {
        const isOxlint = shape === Shape.Oxlint;
        const rules = pinned(this.options.rebaseRulePaths(it.rules.all(), it.ruleLocations.all(), isOxlint, this.cwd()));
        entries.push([letters("rules"), { kind: JsonKind.Object, value: rules }]);
      }
      // The last one matches every file, even outside bunfig.toml's directory. The built-in config's base path is
      // `/`.
      if (shape === Shape.Native && it.wildcards.length !== 0) entries.push([WILDCARDS, wildcardsOf(it.wildcards.all())]);
      const x = it.globals.length === 0;
      const globals: Json = {
        kind: JsonKind.Object,
        value: pinned(vecOf(it.globals.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
      };
      if (!x) {
        if (!x && (shape === Shape.Flat || shape === Shape.Native)) {
          entries.push([letters("languageOptions"), printConfigObject(vecOf<[Bytes, Json]>([[letters("globals"), globals]]))]);
        } else {
          if (x) unreachable();
          entries.push([letters("globals"), globals]);
        }
      }
      if (it.settings.length !== 0) {
        entries.push([
          letters("settings"),
          {
            kind: JsonKind.Object,
            value: pinned(vecOf(it.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
          },
        ]);
      }
      overrideObjects.push(printConfigObject(entries));
    }
    if ((shape as Shape) === Shape.Native && last2 !== null) {
      const last = overrideObjects.length - 1;
      const x = overrideObjects.length > 0 ? overrideObjects.room[last] : null;
      if (x !== null && x.kind === JsonKind.Object) {
        const entries = x.value;
        entries.retain(it => !isText(it[0].bytes(), "basePath"));
      }
    }
    return overrideObjects.moved();
  }

  /**
   * ESLint's `overrideConfig`, as `translateOptions` builds it from the command line. `shape` is `Shape.Flat` or
   * `Shape.Native`.
   */
  overrideConfig(this: Pinned<Loader>, basePath: Bytes, shape: Shape): Vec<Json> {
    const options = this.options;
    const languageOptions = pinned(new Vec<[Bytes, Json]>());
    const globals = globalsOf(options);
    if (globals !== null) languageOptions.push([letters("globals"), globals]);
    if (options.parserOptions.length !== 0) {
      languageOptions.push([
        letters("parserOptions"),
        {
          kind: JsonKind.Object,
          value: pinned(vecOf(options.parserOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
        },
      ]);
    }
    const parser = options.parser;
    if (parser !== null) languageOptions.push([letters("parser"), { kind: JsonKind.String, value: pinned(parser.clone()) }]);
    const first = pinned(new Vec<[Bytes, Json]>());
    if (languageOptions.length !== 0) first.push([letters("languageOptions"), printConfigObject(languageOptions)]);
    first.push([letters("rules"), { kind: JsonKind.Object, value: rulesOf(options, this.cwd()) }]);
    if (shape === Shape.Native && options.wildcards.length !== 0) first.push([WILDCARDS, wildcardsOf(options.wildcards.all())]);
    if (options.settings.length !== 0) {
      first.push([
        letters("settings"),
        {
          kind: JsonKind.Object,
          value: pinned(vecOf(options.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
        },
      ]);
    }
    const linterOptions = pinned(new Vec<[Bytes, Json]>());
    if (options.reportUnusedDisableDirectives) {
      linterOptions.push([letters("reportUnusedDisableDirectives"), severityName(Severity.Error)]);
    } else {
      const severity = options.reportUnusedDisableDirectivesSeverity;
      if (severity !== null) linterOptions.push([letters("reportUnusedDisableDirectives"), severityName(severity)]);
    }
    const severity = options.reportUnusedInlineConfigs;
    if (severity !== null) linterOptions.push([letters("reportUnusedInlineConfigs"), severityName(severity)]);
    if (linterOptions.length !== 0) first.push([letters("linterOptions"), printConfigObject(linterOptions)]);
    if (options.plugin.length !== 0) {
      // The rest are handled by `namedPlugins`. The value is the package name, which is how the built-in rules
      // recognize their plugin.
      const options2 = this.options;
      const all = options2.plugin.all();
      const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (let item = 0; item < all.length; item++) {
        const allName = all[item];
        if (item < options2.bunfigPlugins.length && options2.bunfigPlugins.room[item].alias !== null) continue;
        const name = pluginShorthand(allName.bytes()).bytes();
        if (!this.isBuiltIn(Flavor.Eslint, name)) continue;
        const long = pluginLonghand(allName.bytes()) ?? pinned(allName.clone());
        vec.push([pluginShorthand(allName.bytes()), { kind: JsonKind.String, value: long }]);
      }
      first.push([letters("plugins"), { kind: JsonKind.Object, value: vec }]);
      const made = this.builtInPluginPackages.lock();
      let packages: Pinned<Vec<[Pinned<Buf>, Json]>>;
      try {
        packages = vecOf(made.unsynchronizedValue.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]));
      } finally {
        made.drop();
      }
      if (packages.length !== 0) first.push([letters("$jsPlugins"), { kind: JsonKind.Object, value: packages }]);
    }
    const all = pinned(vecOf([printConfigObject(first)]));
    all.add(this.overrides(shape, basePath).all());
    const extensions = options.ext;
    if (extensions !== null) {
      const bufs = extensions.all();
      const vec = pinned(new Vec<Json>());
      vec.reserve(bufs.length);
      for (const buf of bufs) {
        const dot = startsWithText(buf.bytes(), ".") ? NOTHING : letters(".");
        vec.push({ kind: JsonKind.String, value: pinned(concat(letters("**/*"), dot, buf.bytes())) });
      }
      all.push(printConfigObject(vecOf([[letters("files"), { kind: JsonKind.Array, value: vec }]])));
    }
    return all.moved();
  }

  /**
   * The objects that ESLint's `calculateConfigArray` appends to a configuration file's exports. For `shape`, see
   * `Loader.overrideConfig`.
   */
  added(this: Pinned<Loader>, basePath: Bytes, shape: Shape): Vec<Json> {
    const added = pinned(new Vec<Json>());
    // Without a config file, bunfig.toml's patterns are `.gitignore` lines, as they are with every config file but an
    // `eslint.config.*`.
    const bunfigKey = shape === Shape.Native ? letters("$gitignoreLines") : letters("ignores");
    const parts = this.ignorePatterns();
    const all: Lasting<[Pinned<Buf>, Lasting<Pinned<Buf>[]>][]> = [parts[0], parts[1]];
    const bytess: Lasting<Bytes[]> = [bunfigKey, letters("ignores")];
    for (let i = 0; i < 2; i++) {
      const [start, patterns] = all[i];
      const key = bytess[i];
      if (patterns.length !== 0) {
        added.push(
          printConfigObject(
            vecOf([
              [letters("basePath"), { kind: JsonKind.String, value: start }],
              [key, stringsOf(patterns)],
            ]),
          ),
        );
      }
    }
    added.add(this.overrideConfig(basePath, shape).all());
    return added.moved();
  }

  /**
   * `file` is the configuration file, if any, with its parsed config. Returns `null` if the `eslint` package isn't
   * installed.
   */
  forEslint(
    this: Pinned<Loader>,
    file: [Bytes, Pinned<Config>] | null,
    basePath: Bytes,
    named: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  ): ForEslint | null {
    // Not every project has it in a parent of the configuration file. It's always next to the parser and plugins,
    // since it's their peer dependency.
    const all: Lasting<[Bytes, Pinned<Config>][]> = file !== null ? [file] : [];
    const file2 = file !== null ? file[0] : null;
    const bytess: Lasting<Bytes[]> = [file2 !== null ? dirname(file2) : this.cwd()];
    let from2: Bytes | null = null;
    const vec = pinned(new Vec<Bytes>());
    for (const item of bytess) vec.push(item);
    for (const part of all) {
      const configObjects = part[1].objects.all();
      const bytess = part[1].jsLocations.all();
      for (const configObject of configObjects) {
        const parserLocation = configObject.parserLocation;
        if (parserLocation === null) continue;
        const f = (it: Json): Bytes | null => {
          const json = jsonGet(it, letters("module"));
          if (json === null) return null;
          return jsonAsStr(json);
        };
        const path = f(parserLocation);
        if (path === null) continue;
        vec.push(dirname(path));
      }
      for (const item of bytess) {
        const f = (it: Json): Bytes | null => {
          const json = jsonGet(it, letters("module"));
          if (json === null) return null;
          return jsonAsStr(json);
        };
        const path = f(item[1]);
        if (path === null) continue;
        vec.push(dirname(path));
      }
    }
    outer: for (const item of vec.all()) {
      const room = pinned(
        new Successors<Bytes>(item, it => {
          const result = dirname(it);
          return result.length < it.length ? result : null;
        }),
      );
      let holds: boolean = false;
      for (let next = room.iteratorNext(); next !== null; next = room.iteratorNext()) {
        if (isFile(join(next, letters("node_modules/eslint/package.json")).bytes())) {
          holds = true;
          break;
        }
      }
      if (holds) {
        from2 = item;
        break;
      }
    }
    if (from2 === null) return null;
    const options = this.options;
    const onlyErrors = options.quiet && options.maxWarnings === -1n;
    const namedPluginsObject = Loader.namedPluginsObject(named);
    const jsons: Lasting<Json[]> = namedPluginsObject !== null ? [namedPluginsObject] : [];
    const added = pinned(vecOf(jsons));
    added.add(this.added(basePath, Shape.Flat).all());
    const run = pinned(new Buf());
    const json: Json = { kind: JsonKind.String, value: toNative(Buf.of(from2)) };
    const json2: Json = { kind: JsonKind.String, value: toNative(Buf.of(basePath)) };
    const json3: Json = { kind: JsonKind.Bool, value: options.inlineConfig };
    const json4: Json = { kind: JsonKind.Bool, value: onlyErrors };
    const vec2 = pinned(new Vec<Json>());
    vec2.reserve(FORMATTING.length);
    for (const item of FORMATTING) vec2.push({ kind: JsonKind.String, value: Buf.ofText(item[0]) });
    writeJson(
      run,
      printConfigObject(
        vecOf([
          [letters("from"), json],
          [letters("basePath"), json2],
          [letters("allowInlineConfig"), json3],
          [letters("onlyErrors"), json4],
          [letters("aboutLayout"), { kind: JsonKind.Array, value: vec2 }],
          [letters("file"), file2 !== null ? { kind: JsonKind.String, value: toNative(Buf.of(file2)) } : { kind: JsonKind.Null }],
          [letters("ignores"), { kind: JsonKind.Bool, value: options.ignore }],
          [letters("added"), { kind: JsonKind.Array, value: added }],
        ]),
      ),
    );
    return new ForEslint(run, Configuration.whole());
  }

  /** Calls `native::splitPairs` with this run's settings. */
  splitPairs(this: Pinned<Loader>, objects: Pinned<Vec<Json>>): Vec<Json> {
    const typeAware = this.options.typeAware;
    const types =
      typeAware !== null && typeAware
        ? Types.On
        : typeAware !== null && !typeAware
          ? Types.Off
          : typeAware === null && this.options.typeCheck
            ? Types.On
            : Types.WhenNeeded;
    return splitPairs(this.linter.registry, objects, types);
  }

  /**
   * ESLint's `calculateConfigArray`. `fileConfig` is what the config file exports. `isEslintConfig` is false if
   * that's Bun's built-in config instead. `named` comes from `Loader.namedPlugins`.
   */
  flat(
    this: Pinned<Loader>,
    basePath: Bytes,
    fileConfig: Json,
    isEslintConfig: boolean,
    named: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>,
  ): Config {
    const all = pinned(vecOf<Json>([fileConfig]));
    // `builtIn` has already added these.
    if (isEslintConfig) {
      const namedPluginsObject = Loader.namedPluginsObject(named.all());
      if (namedPluginsObject !== null) all.push(namedPluginsObject);
      all.add(this.added(basePath, Shape.Flat).all());
    }
    let json: Json = { kind: JsonKind.Array, value: all } as Json;
    if (!this.options.ignore) json = withoutGlobalIgnores(json);
    const loadPlugin = (location: Json, prefix: Bytes): Pinned<JsPluginRulesPlugin> => this.jsPlugins.loadLocated(location, prefix);
    const registry = this.linter.registry;
    let config: Pinned<Config>;
    try {
      config = isEslintConfig
        ? Config.fromFlatJsonWithPlugins(registry, basePath, json, loadPlugin, named)
        : Config.withoutConfigFile(registry, basePath, json, named);
    } catch (e) {
      if (!(e instanceof ThrownFlatConfigError)) throw e;
      throw new ThrownFatal(e.error.message);
    }
    const installed = installedVersion(basePath, letters("eslint"));
    if (installed !== null) {
      const minor = minorOf(installed.bytes());
      if (minor !== null && minor[0] < 10) config.followEslint(9);
    }
    config.inferGlobals(this.infersGlobalsBesides());
    return config.moved();
  }

  /**
   * The [`LanguageOptions.infersGlobals`](bun_lint::language::LanguageOptions) value to use with a configuration
   * file.
   */
  infersGlobalsBesides(this: Pinned<Loader>): InferGlobals {
    "use inline";
    const inferGlobals = this.options.inferGlobals;
    if (inferGlobals !== null && inferGlobals) return InferGlobals.Besides;
    return InferGlobals.No;
  }

  /** Builds the config from an `.oxlintrc.json` plus what the command line adds. */
  rc(this: Pinned<Loader>, path: Bytes, json: Json): Config {
    const options = this.options;
    const load = (directory: Bytes, name: Bytes): Json | null => {
      // It counts as a path if it looks like one, meaning it has an extension. oxlint doesn't resolve package
      // names.
      const hasExtension = orderOfOptions(immutableLastIndexOfChar(basename(name), ch(".")), 0, (x, y) => orderOf(x, y)) > 0;
      if (!startsWithText(name, ".") && !isAbsolute(name) && !hasExtension) return null;
      const buf: Pinned<Buf> | null = orNull(() => read(resolve(directory, name).bytes()), ThrownSysErrorError);
      if (buf === null) return null;
      return parseLikeOxlint(buf.bytes());
    };
    const inherited = pinned(new Vec<[Pinned<Buf>, Json]>());
    if (options.filters.length !== 0) extendedRules(json, dirname(path), load, inherited);
    if (json.kind === JsonKind.Object) {
      const entries = json.value;
      const last = pinned(
        vecOf<[Bytes, Json]>([
          [letters("files"), { kind: JsonKind.Array, value: vecOf<Json>([{ kind: JsonKind.String, value: Buf.ofText("**/*") }]) }],
        ]),
      );
      if (options.rule.length !== 0) {
        const locations = options.bunfigRules;
        const rules = pinned(options.rebaseRulePaths(options.rule.all(), locations.all(), true, this.cwd()));
        last.push([letters("rules"), { kind: JsonKind.Object, value: rules }]);
      }
      const globals = globalsOf(options);
      if (globals !== null) last.push([letters("globals"), globals]);
      if (options.parserOptions.length !== 0) {
        last.push([
          letters("parserOptions"),
          {
            kind: JsonKind.Object,
            value: vecOf<[Pinned<Buf>, Json]>(options.parserOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
          },
        ]);
      }
      if (options.settings.length !== 0) {
        last.push([
          letters("settings"),
          {
            kind: JsonKind.Object,
            value: vecOf<[Pinned<Buf>, Json]>(options.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
          },
        ]);
      }
      if (last.length > 1) {
        const add = pinned(vecOf<Json>([printConfigObject(last)]));
        const all = entries.all();
        let found: Aim<[Pinned<Buf>, Json]> | null = null;
        for (let i = 0; i < all.length; i++) {
          if (isText(all[i][0].bytes(), "overrides")) {
            found = oneOf<[Pinned<Buf>, Json]>(all, i);
            break;
          }
        }
        if (found !== null && aimed<[Pinned<Buf>, Json]>(found)[1].kind === JsonKind.Array) {
          getValueOfJson_4(aimed<[Pinned<Buf>, Json]>(found)[1]).add(add.all());
        } else if (found !== null) {
          const first = aimed<[Pinned<Buf>, Json]>(found)[1];
          aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], { kind: JsonKind.Null }]);
          const addJsons = add.all();
          const vec = pinned(new Vec<Json>());
          for (const item of [first] as const) vec.push(item);
          vec.add(addJsons);
          aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], { kind: JsonKind.Array, value: vec }]);
        } else {
          entries.push([Buf.ofText("overrides"), { kind: JsonKind.Array, value: add }]);
        }
      }
      if (options.overrides.length !== 0) {
        const add = pinned(this.overrides(Shape.Oxlint, dirname(path)));
        const all = entries.all();
        let found: Aim<[Pinned<Buf>, Json]> | null = null;
        for (let i = 0; i < all.length; i++) {
          if (isText(all[i][0].bytes(), "overrides")) {
            found = oneOf<[Pinned<Buf>, Json]>(all, i);
            break;
          }
        }
        if (found !== null && aimed<[Pinned<Buf>, Json]>(found)[1].kind === JsonKind.Array) {
          getValueOfJson_4(aimed<[Pinned<Buf>, Json]>(found)[1]).add(add.all());
        } else if (found !== null) {
          const first = aimed<[Pinned<Buf>, Json]>(found)[1];
          aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], { kind: JsonKind.Null }]);
          const addJsons = add.all();
          const vec = pinned(new Vec<Json>());
          for (const item of [first] as const) vec.push(item);
          vec.add(addJsons);
          aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], { kind: JsonKind.Array, value: vec }]);
        } else {
          entries.push([Buf.ofText("overrides"), { kind: JsonKind.Array, value: add }]);
        }
      }
      applyFilters(entries, options.filters.all(), inherited.all());
      const options2 = this.options;
      const all = options2.plugin.all();
      // Flags take precedence.
      const bytess = options.plugins.all();
      const switches = pinned(new Vec<[Pinned<Buf>, boolean]>());
      for (let item = 0; item < all.length; item++) {
        const allItem = all[item];
        if (item < options2.bunfigPlugins.length && options2.bunfigPlugins.room[item].alias !== null) continue;
        const name = pluginShorthand(allItem.bytes()).bytes();
        if (!this.isBuiltIn(Flavor.Oxlint, name)) continue;
        switches.push([pluginShorthand(allItem.bytes()), true]);
      }
      for (const item of bytess) switches.push([Buf.of(item[0]), item[1]]);
      if (switches.length !== 0) {
        const result = entries.all().find(item => isText(item[0].bytes(), "plugins")) ?? null;
        let plugins: Pinned<Vec<Json>>;
        if (result !== null && result[1].kind === JsonKind.Array) {
          const plugins2 = getValueOfJson_4(result[1]);
          plugins = vecOf<Json>(plugins2.all().map(x => jsonClone(x)));
        } else {
          const vec = pinned(new Vec<Json>());
          vec.reserve(3);
          for (const item of [letters("unicorn"), letters("typescript"), letters("oxc")] as const) {
            vec.push({ kind: JsonKind.String, value: pinned(Buf.of(item)) });
          }
          plugins = vec;
        }
        const plugins2 = plugins;
        const bufs = switches.all();
        for (const [name, isOn] of bufs) {
          plugins2.retain(it => {
            const str = jsonAsStr(it);
            const cow = str !== null ? canonicalOxlintPlugin(str) : null;
            let holds: boolean = false;
            if (cow !== null) {
              const other = canonicalOxlintPlugin(name.bytes());
              holds = isSame(cowDeref_U8s(cow), cowDeref_U8s(other));
            }
            return !holds;
          });
          if (isOn) plugins2.push({ kind: JsonKind.String, value: pinned(name.clone()) });
        }
        entries.retain(it => !isText(it[0].bytes(), "plugins"));
        entries.push([Buf.ofText("plugins"), { kind: JsonKind.Array, value: plugins2 }]);
      }
      const result = entries.all().find(item => isText(item[0].bytes(), "options")) ?? null;
      const json2: Json | null = result !== null ? jsonGet(result[1], letters("reportUnusedDisableDirectives")) : null;
      let fileSeverity: Severity | null;
      if (json2 !== null) {
        const f = (it: Json): Severity | null => {
          const str = jsonAsStr(it);
          if (str === null) return null;
          if (isText(str, "allow") || isText(str, "off")) return Severity.Off;
          if (isText(str, "warn")) return Severity.Warn;
          if (isText(str, "deny") || isText(str, "error")) return Severity.Error;
          return null;
        };
        fileSeverity = f(json2);
      } else {
        fileSeverity = null;
      }
      // oxlint warns.
      const unused = options.reportUnusedDisableDirectives
        ? Severity.Warn
        : (options.reportUnusedDisableDirectivesSeverity ?? fileSeverity);
      if (unused !== null) {
        entries.retain(it => !isText(it[0].bytes(), "reportUnusedDisableDirectives"));
        entries.push([Buf.ofText("reportUnusedDisableDirectives"), severityName(unused)]);
      }
    }
    const named = pinned(this.namedPlugins(Flavor.Oxlint));
    const x = named.length === 0;
    if (json.kind === JsonKind.Object && !x) {
      const entries = json.value;
      const all = named.all();
      const bufs = entries.all();
      let found: Aim<[Pinned<Buf>, Json]> | null = null;
      for (let i = 0; i < bufs.length; i++) {
        if (isText(bufs[i][0].bytes(), "jsPlugins")) {
          found = oneOf<[Pinned<Buf>, Json]>(bufs, i);
          break;
        }
      }
      if (found !== null && aimed<[Pinned<Buf>, Json]>(found)[1].kind === JsonKind.Array) {
        const items = getValueOfJson_4(aimed<[Pinned<Buf>, Json]>(found)[1]);
        for (const [plugin, location] of all) {
          const json: Json = { kind: JsonKind.String, value: pinned(Buf.of(plugin.name)) };
          const json2 = jsonGet(location, letters("module"));
          const json3: Json | null = json2 !== null ? jsonClone(json2) : null;
          items.push(
            printConfigObject(
              vecOf<[Bytes, Json]>([
                [letters("name"), json],
                [letters("specifier"), json3 ?? { kind: JsonKind.Null }],
              ]),
            ),
          );
        }
      } else {
        const ofText = pinned(Buf.ofText("jsPlugins"));
        const vec = pinned(new Vec<Json>());
        vec.reserve(all.length);
        for (const [plugin, location] of all) {
          const json: Json = { kind: JsonKind.String, value: pinned(Buf.of(plugin.name)) };
          const json2 = jsonGet(location, letters("module"));
          const json3: Json | null = json2 !== null ? jsonClone(json2) : null;
          vec.push(
            printConfigObject(
              vecOf<[Bytes, Json]>([
                [letters("name"), json],
                [letters("specifier"), json3 ?? { kind: JsonKind.Null }],
              ]),
            ),
          );
        }
        entries.push([ofText, { kind: JsonKind.Array, value: vec }]);
      }
    }
    const sources = pinned(new Vec<[Bytes, Pinned<Buf>, Pinned<Buf>]>());
    const loadPlugin = (directory: Bytes, specifier: Bytes, alias: Bytes | null): Pinned<JsPluginRulesPlugin> => {
      const all = named.all();
      let known: [Pinned<JsPluginRulesPlugin>, Json] | null = null;
      for (const item of all) {
        if (alias !== null && isSame(alias, item[0].name)) {
          const json = jsonGet(item[1], letters("module"));
          const bytes: Bytes | null = json !== null ? jsonAsStr(json) : null;
          if (bytes !== null && isSame(bytes, specifier)) {
            known = item;
            break;
          }
        }
      }
      if (known !== null) return known[0];
      const loaded = this.jsPlugins.load(directory, specifier, alias);
      const plugins = named.all();
      let holds: boolean = false;
      for (const plugin of plugins) {
        if (isSame(plugin[0].name, loaded.name)) {
          const json = plugin[0].location;
          if (!(json === null || loaded.location === null ? json === null && loaded.location === null : jsonEq(json, loaded.location))) {
            holds = true;
            break;
          }
        }
      }
      if (holds) throw new ThrownVecU8(concat(letters('The plugin "'), loaded.name, IS_LOADED_TWICE));
      sources.push([kept(loaded.name), Buf.of(directory), Buf.of(specifier)]);
      return loaded;
    };
    // Patterns are relative to the file's directory.
    let config: Pinned<Config>;
    try {
      config = Config.fromRcJsonWithPlugins(this.linter.registry, dirname(path), json, load, loadPlugin);
    } catch (e) {
      if (!(e instanceof ThrownFlatConfigError)) throw e;
      throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), e.error.message.bytes()));
    }
    this.adviseAboutJsPlugins(config, sources.all());
    config.inferGlobals(this.infersGlobalsBesides());
    return config.moved();
  }

  /**
   * Loads the plugins listed in bunfig.toml's `plugins` and in `--plugin`. They're added to whatever configuration
   * is used.
   */
  namedPlugins(this: Pinned<Loader>, flavor: Flavor): Vec<[Pinned<JsPluginRulesPlugin>, Json]> {
    let checked: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>> | ThrownMistake;
    try {
      const plugins = pinned(this.loadNamedPlugins(flavor));
      // Problems with their rules in bunfig.toml are reported against bunfig.toml. ESLint 8 is more lenient than
      // the others: it accepts any options for a rule without a schema, and it reports a rule that doesn't exist
      // as a lint message.
      if (flavor === Flavor.Eslint || flavor === Flavor.Oxlint) {
        const isEslint = (flavor as Flavor) === Flavor.Eslint;
        checkRules(this.linter, this.options, plugins.all(), isEslint);
      }
      checked = plugins;
    } catch (e) {
      if (!(e instanceof ThrownMistake)) throw e;
      checked = e;
    }
    let plugins: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>;
    try {
      if (checked instanceof ThrownMistake) throw checked;
      plugins = checked;
    } catch (e) {
      if (!(e instanceof ThrownMistake)) throw e;
      throw new ThrownFatal(this.fatal(e.error));
    }
    return plugins.moved();
  }

  loadNamedPlugins(this: Pinned<Loader>, flavor: Flavor): Vec<[Pinned<JsPluginRulesPlugin>, Json]> {
    const options = this.options;
    const plugins = pinned(new Vec<[Pinned<JsPluginRulesPlugin>, Json]>());
    const all = options.plugin.all();
    for (let at = 0; at < all.length; at++) {
      const specifier = all[at];
      const bunfigEntry = at < options.bunfigPlugins.length ? options.bunfigPlugins.room[at] : null;
      // ESLint 8 has its own `--plugin`, which takes names.
      if (flavor === Flavor.EslintRc && bunfigEntry === null && !isPluginPath(specifier.bytes())) continue;
      const isPath = isPluginPath(specifier.bytes());
      // As with ESLint, `perfectionist` means eslint-plugin-perfectionist.
      const longhand = pluginLonghand(specifier.bytes());
      const long = longhand !== null && !isPath ? longhand : null;
      const package_ = long !== null ? long.bytes() : specifier.bytes();
      const alias = bunfigEntry !== null ? (bunfigEntry.alias !== null ? bunfigEntry.alias.bytes() : null) : null;
      const short = pinned(pluginShorthand(specifier.bytes()));
      if (specifier.length === 0 || short.length === 0) {
        const message = pinned(Buf.ofText("A plugin needs a specifier\n  A path, or the name of a package"));
        throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
      }
      // A path in bunfig.toml is relative to that file.
      const bunfigPath = pinned(resolve(this.cwd(), this.options.bunfig.bytes()));
      const bunfigDirectory = dirname(bunfigPath.bytes());
      const directory = bunfigEntry !== null ? bunfigDirectory : this.cwd();
      // Checked by name before anything is resolved, because `plugins = ["react"]` is how oxlint turns it on.
      if (!isPath && this.isBuiltIn(flavor, alias ?? short.bytes())) {
        let found: boolean = false;
        for (const item of PLUGIN_ALL) {
          if (!pluginSpellings(item).some(x => isText(short.bytes(), x))) continue;
          if (!pluginHasNoRules(item)) {
            found = true;
            break;
          }
        }
        const flavor2 = flavor;
        if (alias !== null) {
          let why: Bytes;
          if (flavor === Flavor.BuiltIn) {
            why = IS_BUILT_IN;
          } else {
            done4: {
              if (flavor === Flavor.Oxlint) {
                let holds: boolean = true;
                for (const item of PLUGIN_ALL) {
                  if (!pluginSpellings(item).some(x => isText(alias, x))) continue;
                  if (!pluginHasNoRules(item)) {
                    holds = false;
                    break;
                  }
                }
                if (holds) {
                  why = NEEDS_ANOTHER_NAME_OXLINT_KEEPS;
                  break done4;
                }
              }
              why = NEEDS_ANOTHER_NAME_THAT_ONE;
            }
          }
          const message = pinned(new Buf());
          const bytess: Lasting<Bytes[]> = [
            letters('The plugin "'),
            alias,
            why,
            alias,
            letters('-js", specifier = "'),
            package_,
            letters('" }'),
          ];
          for (const item of [
            letters('The plugin "'),
            alias,
            why,
            alias,
            letters('-js", specifier = "'),
            package_,
            letters('" }'),
          ] as const) {
            message.add(item);
          }
          throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
        }
        if (flavor2 === Flavor.BuiltIn && alias === null) continue;
        if (flavor2 === Flavor.Oxlint && alias === null && !found) {
          const name = short.bytes();
          let why: Bytes;
          if (flavor === Flavor.BuiltIn) {
            why = IS_BUILT_IN;
          } else {
            done4: {
              if (flavor === Flavor.Oxlint) {
                let holds: boolean = true;
                for (const item of PLUGIN_ALL) {
                  if (!pluginSpellings(item).some(x => isText(name, x))) continue;
                  if (!pluginHasNoRules(item)) {
                    holds = false;
                    break;
                  }
                }
                if (holds) {
                  why = NEEDS_ANOTHER_NAME_OXLINT_KEEPS;
                  break done4;
                }
              }
              why = NEEDS_ANOTHER_NAME_THAT_ONE;
            }
          }
          const message = pinned(new Buf());
          const bytess: Lasting<Bytes[]> = [
            letters('The plugin "'),
            name,
            why,
            name,
            letters('-js", specifier = "'),
            package_,
            letters('" }'),
          ];
          for (const item of [
            letters('The plugin "'),
            name,
            why,
            name,
            letters('-js", specifier = "'),
            package_,
            letters('" }'),
          ] as const) {
            message.add(item);
          }
          throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
        }
        if (flavor2 === Flavor.Eslint && alias === null) {
          // It turns the plugin on, as `plugins` in the file would. See `built_in_plugins`.
          // It's loaded lazily, when one of its rules is needed.
          const file = caught((): Pinned<Buf> => this.jsPlugins.resolve(directory, package_), ThrownVecU8);
          if (!(file instanceof ThrownVecU8)) {
            const packages = this.builtInPluginPackages.lock();
            try {
              if (!packages.unsynchronizedValue.all().some(x => isSame(x[0].bytes(), short.bytes()))) {
                const location = printConfigObject(
                  vecOf([
                    [letters("module"), { kind: JsonKind.String, value: file }],
                    [letters("export"), stringsOf([Buf.ofText("default")])],
                  ]),
                );
                packages.unsynchronizedValue.push([short, location]);
              }
            } finally {
              packages.drop();
            }
          } else {
            if (file instanceof ThrownVecU8) {
              const why = file.error;
              const why2 = why.bytes();
              if (
                contains(why2, concat(letters("Cannot find module '"), package_, letters("'")).bytes()) &&
                isText(short.bytes(), "prettier")
              ) {
                // The rule hands many files over to the package.
                const message = pinned(
                  concat(letters('Cannot load the plugin "'), specifier.bytes(), letters('"\n  '), package_, IS_NOT_INSTALLED),
                );
                throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
              }
            }
            done4: {
              if (file instanceof ThrownVecU8) {
                const why = file.error;
                const why2 = why.bytes();
                if (contains(why2, concat(letters("Cannot find module '"), package_, letters("'")).bytes())) break done4;
              }
              if (!(file instanceof ThrownVecU8)) unreachable();
              const why = file.error;
              const why2 = stripPrefix(why.bytes(), "ResolveMessage: ") ?? why.bytes();
              const why3 = stripSuffix(why2, " imported from .") ?? why2;
              const message = pinned(concat(letters('Cannot load the plugin "'), specifier.bytes(), letters('"\n  '), why3));
              throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
            }
          }
          // All its rules are available anyway. A configuration file in a subdirectory may need it.
          // Its rules are available with every configuration, unless one of the project's packages
          // shadows them.
          continue;
        }
        continue;
      }
      const file: Pinned<Buf> | null = isPath ? resolve(directory, specifier.bytes()) : null;
      // ESLint names a plugin after the flag's value.
      let holds: boolean = flavor === Flavor.Eslint && bunfigEntry === null && !isPath;
      if (holds) {
        const name = short.bytes();
        // `a/b/rule` would be the rule `b/rule` of `a`.
        const slashes = immutableCountChar(name, ch("/"));
        holds = name.length !== 0 && slashes <= bitOf(startsWithText(name, "@")) && !containsChar(name, ch(":"));
      }
      const nameFromFlag = holds ? short.bytes() : null;
      // Try the long name first, because `vue` isn't eslint-plugin-vue. A package that exists but fails to load
      // isn't skipped.
      let loaded: Pinned<JsPluginRulesPlugin> | ThrownVecU8;
      let foundAs: Bytes;
      if (file !== null) {
        try {
          const name = file.bytes();
          loaded = this.jsPlugins.load(directory, name, alias ?? nameFromFlag);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          loaded = e;
        }
        foundAs = file.bytes();
      } else if (file === null && long === null) {
        try {
          const name = specifier.bytes();
          loaded = this.jsPlugins.load(directory, name, alias ?? nameFromFlag);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          loaded = e;
        }
        foundAs = specifier.bytes();
      } else {
        if (!(file === null && long !== null)) unreachable();
        let loaded2: Pinned<JsPluginRulesPlugin> | ThrownVecU8;
        try {
          const name = long.bytes();
          loaded2 = this.jsPlugins.load(directory, name, alias ?? nameFromFlag);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          loaded2 = e;
        }
        done3: {
          if (loaded2 instanceof ThrownVecU8) {
            const why = loaded2.error;
            const why2 = why.bytes();
            const name = long.bytes();
            if (contains(why2, concat(letters("Cannot find module '"), name, letters("'")).bytes())) {
              let loaded2: Pinned<JsPluginRulesPlugin> | ThrownVecU8;
              try {
                const name = specifier.bytes();
                loaded2 = this.jsPlugins.load(directory, name, alias ?? nameFromFlag);
              } catch (e) {
                if (!(e instanceof ThrownVecU8)) throw e;
                loaded2 = e;
              }
              if (loaded2 instanceof ThrownVecU8) {
                const why = loaded2.error;
                const why2 = why.bytes();
                const name = specifier.bytes();
                if (contains(why2, concat(letters("Cannot find module '"), name, letters("'")).bytes())) {
                  let found: boolean = false;
                  for (const item of PLUGIN_ALL) {
                    if (!pluginSpellings(item).some(x => isText(short.bytes(), x))) continue;
                    if (pluginIsAlwaysAvailable(item)) {
                      found = true;
                      break;
                    }
                  }
                  if (found) continue;
                }
              }
              if (loaded2 instanceof ThrownVecU8) {
                const why = loaded2.error;
                const why2 = why.bytes();
                const name = specifier.bytes();
                if (contains(why2, concat(letters("Cannot find module '"), name, letters("'")).bytes())) {
                  const longPackage = long.bytes();
                  // The plugin itself is missing, not a package it depends on.
                  // The package is installed, but the entry point in its package.json doesn't exist.
                  const file = pinned(concat(letters("node_modules/"), longPackage, letters("/package.json")));
                  let next: Bytes | null = directory;
                  const next2 = (): Bytes | null => {
                    const current = next;
                    if (current === null) return null;
                    const parent = dirname(current);
                    next = parent.length < current.length ? parent : null;
                    return current;
                  };
                  let found: boolean = false;
                  for (let item = next2(); item !== null; item = next2()) {
                    if (isFile(join(item, file.bytes()).bytes())) {
                      found = true;
                      break;
                    }
                  }
                  if (found) {
                    const longPackage = long.bytes();
                    const message = pinned(new Buf());
                    const bytess: Lasting<Bytes[]> = [
                      letters('Cannot load the plugin "'),
                      specifier.bytes(),
                      letters('"\n  '),
                      longPackage,
                      IS_INSTALLED_BUT,
                    ];
                    for (const item of bytess) message.add(item);
                    throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
                  }
                }
              }
              if (loaded2 instanceof ThrownVecU8) {
                const why = loaded2.error;
                const why2 = why.bytes();
                const name = specifier.bytes();
                if (contains(why2, concat(letters("Cannot find module '"), name, letters("'")).bytes())) {
                  const parts: Lasting<Bytes[]> = [
                    letters('Cannot load the plugin "'),
                    specifier.bytes(),
                    letters('"\n  Neither '),
                    long.bytes(),
                    letters(" nor "),
                    specifier.bytes(),
                    letters(" is installed"),
                  ];
                  const message = pinned(new Buf());
                  for (const part of parts) message.add(part);
                  throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
                }
              }
              if (!(loaded2 instanceof ThrownVecU8)) {
                if (loaded2.hasNoPluginProperties) {
                  const parts: Lasting<Bytes[]> = [
                    letters('Cannot load the plugin "'),
                    specifier.bytes(),
                    letters('"\n  '),
                    long.bytes(),
                    letters(" is not installed, and the package "),
                    specifier.bytes(),
                    letters(" is not an ESLint plugin"),
                  ];
                  const message = pinned(new Buf());
                  for (const part of parts) message.add(part);
                  throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
                }
              }
              loaded = loaded2;
              foundAs = specifier.bytes();
              break done3;
            }
          }
          loaded = loaded2;
          foundAs = long.bytes();
        }
      }
      let plugin: Pinned<JsPluginRulesPlugin>;
      try {
        if (loaded instanceof ThrownVecU8) throw loaded;
        plugin = loaded;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error;
        let holds = !isPath;
        if (holds) {
          const why2 = why.bytes();
          holds = contains(why2, concat(letters("Cannot find module '"), foundAs, letters("'")).bytes());
        }
        let x4 = holds;
        if (x4) {
          const file = pinned(concat(letters("node_modules/"), foundAs, letters("/package.json")));
          let next: Bytes | null = directory;
          const next2 = (): Bytes | null => {
            const current = next;
            if (current === null) return null;
            const parent = dirname(current);
            next = parent.length < current.length ? parent : null;
            return current;
          };
          let found: boolean = false;
          for (let item = next2(); item !== null; item = next2()) {
            if (isFile(join(item, file.bytes()).bytes())) {
              found = true;
              break;
            }
          }
          x4 = found;
        }
        let error: Mistake;
        if (x4) {
          const message = pinned(new Buf());
          const bytess: Lasting<Bytes[]> = [
            letters('Cannot load the plugin "'),
            specifier.bytes(),
            letters('"\n  '),
            foundAs,
            IS_INSTALLED_BUT,
          ];
          for (const item of bytess) message.add(item);
          error = Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null);
        } else {
          const why2 = stripPrefix(why.bytes(), "ResolveMessage: ") ?? why.bytes();
          const why3 = stripSuffix(why2, " imported from .") ?? why2;
          const message = pinned(concat(letters('Cannot load the plugin "'), specifier.bytes(), letters('"\n  '), why3));
          error = Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null);
        }
        throw new ThrownMistake(error);
      }
      const name = plugin.name;
      const slashes = immutableCountChar(name, ch("/"));
      if (!(name.length !== 0 && slashes <= bitOf(startsWithText(name, "@")) && !containsChar(name, ch(":")))) {
        const message = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [letters('"'), name, CAN_T_BE, specifier.bytes(), letters('" }')];
        for (const item of bytess) message.add(item);
        throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
      }
      if (this.isBuiltIn(flavor, name)) {
        let why: Bytes;
        if (flavor === Flavor.BuiltIn) {
          why = IS_BUILT_IN;
        } else {
          done3: {
            if (flavor === Flavor.Oxlint) {
              let found: boolean = true;
              for (const item of PLUGIN_ALL) {
                if (!pluginSpellings(item).some(x => isText(name, x))) continue;
                if (!pluginHasNoRules(item)) {
                  found = false;
                  break;
                }
              }
              if (found) {
                why = NEEDS_ANOTHER_NAME_OXLINT_KEEPS;
                break done3;
              }
            }
            why = NEEDS_ANOTHER_NAME_THAT_ONE;
          }
        }
        const message = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [
          letters('The plugin "'),
          name,
          why,
          name,
          letters('-js", specifier = "'),
          package_,
          letters('" }'),
        ];
        for (const item of [letters('The plugin "'), name, why, name, letters('-js", specifier = "'), package_, letters('" }')] as const) {
          message.add(item);
        }
        throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
      }
      // Same shape as for a plugin imported by a configuration file.
      const json = plugin.location;
      const json2 = json !== null ? jsonClone(json) : null;
      const location =
        json2 !== null
          ? json2
          : printConfigObject(
              vecOf([
                [letters("module"), { kind: JsonKind.String, value: pinned(Buf.of(foundAs)) }],
                [letters("export"), { kind: JsonKind.Array, value: new Vec<Json>() }],
              ]),
            );
      const plugins2 = plugins.all();
      let other: [Pinned<JsPluginRulesPlugin>, Json] | null = null;
      for (const item of plugins2) {
        if (isSame(item[0].name, plugin.name)) {
          other = item;
          break;
        }
      }
      if (other === null) {
        plugins.push([plugin, location]);
      } else if (!(other !== null && jsonEq(other[1], location))) {
        // Listed twice, once by `--plugin`.
        const message = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [
          letters('Two plugins are called "'),
          plugin.name,
          letters('"\n  Give this one another name: { name = "'),
          plugin.name,
          letters('-2", specifier = "'),
          specifier.bytes(),
          letters('" }'),
        ];
        for (const item of bytess) message.add(item);
        throw new ThrownMistake(Mistake.new(message, bunfigEntry !== null ? bunfigEntry.at : null));
      }
    }
    return plugins.moved();
  }

  /**
   * True if, with a `flavor` configuration, the built-in rules implement the plugin called `name`, so no package is
   * loaded.
   */
  isBuiltIn(this: Pinned<Loader>, flavor: Flavor, name: Bytes): boolean {
    switch (flavor) {
      case Flavor.Eslint:
      case Flavor.EslintRc:
        // With ESLint the other plugins are ordinary packages. So are these under `--no-native-plugin-rules`.
        return pluginIsNativeUnderEslint(name) && this.linter.registry.replacesPlugin(name);
      case Flavor.Oxlint:
        // oxlint reserves the names jsdoc and vue, though those rules aren't implemented here.
        return isOxlintPlugin(name);
      default: {
        let found: boolean = false;
        for (const item of PLUGIN_ALL) {
          if (!pluginSpellings(item).some(x => isText(name, x))) continue;
          if (!pluginHasNoRules(item)) {
            found = true;
            break;
          }
        }
        return found;
      }
    }
  }

  /**
   * The config object that declares `named`, for an ESLint configuration, where a rule's plugin has to be declared
   * in some object.
   */
  static namedPluginsObject(named: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>): Json | null {
    if (named.length !== 0) {
      const toJson = (it: [Pinned<JsPluginRulesPlugin>, Json]): Json => {
        const id = it[0].id;
        return id !== null ? { kind: JsonKind.String, value: pinned(Buf.of(id)) } : { kind: JsonKind.Null };
      };
      const all = pinned(new Vec<[Pinned<Buf>, Json]>());
      all.reserve(named.length);
      for (const item of named) all.push([Buf.of(item[0].name), toJson(item)]);
      const json: Json = { kind: JsonKind.Object, value: all };
      const toJson2 = (it: [Pinned<JsPluginRulesPlugin>, Json]): Json => jsonClone(it[1]);
      const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
      vec.reserve(named.length);
      for (const item of named) vec.push([Buf.of(item[0].name), toJson2(item)]);
      return printConfigObject(
        vecOf([
          [letters("plugins"), json],
          [letters("$jsPlugins"), { kind: JsonKind.Object, value: vec }],
        ]),
      );
    }
    return null;
  }

  /** Saves `mistake` in its printed form, with the bunfig.toml line it's about. */
  fatal(this: Pinned<Loader>, mistake: Mistake): Buf {
    const colors = this.environment.stderr.colors;
    const printed = pinned(mistake.print(this.cwd(), this.options.bunfig.bytes(), colors));
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.mistakeAt, 0));
    try {
      if (this.mistakeAt[0] === null) {
        this.mistakeAt[0] = printed;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    return mistake.message.moved();
  }

  builtIn(this: Pinned<Loader>): Pinned<Loaded> {
    // oxlint's behavior without a config file.
    if (this.usesOxlintDefaults()) {
      this.checkFlags(Flavor.Oxlint, null);
      const path = pinned(join(this.cwd(), letters(".oxlintrc.json")));
      return new Loaded(
        /* config */ this.rc(path.bytes(), { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() }),
        Flavor.Oxlint,
        /* file */ null,
        /* wantsTypes */ false,
        /* deniesWarnings */ false,
        /* maxWarnings */ null,
        /* respectsEslintComments */ true,
        /* checksTypes */ false,
        /* forEslint */ null,
      );
    }
    this.checkFlags(Flavor.BuiltIn, null);
    const plugins = pinned(this.namedPlugins(Flavor.BuiltIn));
    try {
      checkRules(this.linter, this.options, plugins.all(), null);
    } catch (e) {
      if (!(e instanceof ThrownMistake)) throw e;
      throw new ThrownFatal(this.fatal(e.error));
    }
    // The repository first, so that a file gets the same answer from every directory in it, even from a `test`
    // folder that has its own package.json.
    let next: Bytes | null = this.cwd();
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let found: Bytes | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      if (isRoot(item)) {
        found = item;
        break;
      }
    }
    let bytes: Bytes | null;
    if (found !== null) {
      bytes = found;
    } else {
      let next: Bytes | null = this.cwd();
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let bytes2: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        if (isFile(join(item, letters("package.json")).bytes())) {
          bytes2 = item;
          break;
        }
      }
      bytes = bytes2;
    }
    const project = bytes ?? this.cwd();
    const objects = pinned(vecOf([builtInJson(this.options.typeAware === true, project)]));
    // The base path is `/`, which contains every file on any drive.
    const userObjects = pinned(categories(this.linter.registry, this.options));
    userObjects.add(this.added(letters("/"), Shape.Native).all());
    const userObjects2 = pinned(this.splitPairs(userObjects));
    objects.add(expandWildcards(this.linter.registry, plugins.all(), userObjects2).all());
    const config = pinned(this.flat(letters("/"), { kind: JsonKind.Array, value: objects }, false, plugins));
    // On by default when the run has types anyway, since then it costs nothing extra.
    const inferGlobals = this.options.inferGlobals;
    config.inferGlobals(
      inferGlobals !== null && inferGlobals
        ? InferGlobals.Instead
        : inferGlobals === null && this.options.typeAware === true
          ? InferGlobals.Instead
          : inferGlobals === null && this.options.infersGlobalsByOptions
            ? InferGlobals.ByOptions
            : InferGlobals.No,
    );
    // Without `--type-aware`, the only rules on that need types are the ones the user turned on.
    return new Loaded(
      config.moved(),
      Flavor.BuiltIn,
      /* file */ null,
      /* wantsTypes */ true,
      /* deniesWarnings */ false,
      /* maxWarnings */ null,
      /* respectsEslintComments */ true,
      /* checksTypes */ false,
      /* forEslint */ null,
    );
  }

  /** Reads the configuration file at `path`. `basePath` is what a flat configuration's patterns are relative to. */
  read(this: Pinned<Loader>, path: Bytes, basePath: Bytes): Pinned<Loaded> {
    const name = basename(path);
    const isVitePlus =
      isSame(name, VITE_CONFIG_NAMES[0]) ||
      isSame(name, VITE_CONFIG_NAMES[1]) ||
      isSame(name, VITE_CONFIG_NAMES[2]) ||
      isSame(name, VITE_CONFIG_NAMES[3]) ||
      isSame(name, VITE_CONFIG_NAMES[4]) ||
      isSame(name, VITE_CONFIG_NAMES[5]);
    let found: [Bytes, Flavor, Syntax] | null = null;
    for (const item of NAMES) {
      if (isSame(item[0], name)) {
        found = item;
        break;
      }
    }
    const known: [Flavor, Syntax] | null = found !== null ? [found[1], found[2]] : isVitePlus ? [Flavor.Oxlint, Syntax.Program] : null;
    const isJson = endsWithText(name, ".json") || endsWithText(name, ".jsonc");
    const syntax = known !== null ? known[1] : isJson ? Syntax.Json : Syntax.Program;
    let json: Json;
    if (syntax === Syntax.Program) {
      const builtIn = pinned(this.linter.registry.rulesThatReplacePackages());
      json = evaluateWith(this.environment, ESLINT, path, builtIn.bytes());
    } else {
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(this.options.pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      let json2: Json | null;
      if (known !== null && known[0] === Flavor.Oxlint) {
        let buf: Pinned<Buf>;
        try {
          buf = jsonForOxlint(path, text.bytes());
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), e.error.bytes()));
        }
        json2 = parse(buf.bytes());
      } else if (known !== null) {
        json2 = parse(text.bytes());
      } else {
        // A file with any other name is oxlint's if it's an object.
        const other = parse(text.bytes());
        if (other !== null && jsonAsObject(other) === null) {
          json2 = other;
        } else {
          let buf: Pinned<Buf>;
          try {
            buf = jsonForOxlint(path, text.bytes());
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), e.error.bytes()));
          }
          json2 = parse(buf.bytes());
        }
      }
      if (json2 === null) throw new ThrownFatal(concat(letters("The configuration file "), path, letters(" is not valid JSON.")));
      json = json2;
    }
    if (isVitePlus && jsonEq(json, { kind: JsonKind.Null })) throw new ThrownFatal(concat(HAS_NO_LINT_FIELD, path));
    // A file with any other name is classified by its content.
    const json2 = json;
    const flavor = known !== null ? known[0] : json2.kind === JsonKind.Object && syntax === Syntax.Json ? Flavor.Oxlint : Flavor.Eslint;
    this.checkFlags(flavor, path);
    if (flavor === Flavor.Oxlint) {
      if (syntax === Syntax.Program) {
        try {
          checkProgramExtends(json);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          const why = e.error.bytes();
          throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), why));
        }
      } else if (jsonAsObject(json) === null) {
        const all = pinned(new Buf());
        const bytess: Lasting<Bytes[]> = [letters("Failed to parse oxlint config "), path, letters(".\nExpected a JSON object.")];
        for (const item of [letters("Failed to parse oxlint config "), path, letters(".\nExpected a JSON object.")] as const) all.add(item);
        const why = all.bytes();
        throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), why));
      }
      try {
        Config.checkShapeForOxlint(json);
      } catch (e) {
        if (!(e instanceof ThrownFlatConfigError)) throw e;
        const why = e.error.message.bytes();
        throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), why));
      }
      const isNested =
        this.options.config === null &&
        isSomeAnd(stripPrefixBytes(dirname(path), this.cwd()), stripPrefixBytes2 => startsWithText(stripPrefixBytes2, "/"));
      const json2 = jsonGet(json, letters("options"));
      const options: Lasting<[Pinned<Buf>, Json][]> | null = json2 !== null ? jsonAsObject(json2) : null;
      const buf: [Pinned<Buf>, Json] | null = options !== null ? (options.length > 0 ? options[0] : null) : null;
      if (buf !== null && isNested) {
        const name = buf[0];
        const why = concat(letters("The `options."), name.bytes(), letters("` option is only supported in the root config.")).bytes();
        throw new ThrownFatal(concat(letters("Cannot use the configuration file "), path, letters(":\n"), why));
      }
    }
    // `rc` loads them.
    const named =
      flavor === Flavor.Oxlint ? pinned(new Vec<[Pinned<JsPluginRulesPlugin>, Json]>()) : pinned(this.namedPlugins(Flavor.Eslint));
    let config: Pinned<Config>;
    if (flavor === Flavor.Eslint || flavor === Flavor.BuiltIn || flavor === Flavor.EslintRc) {
      // ESLint throws.
      if (jsonEq(json, { kind: JsonKind.Null }))
        throw new ThrownFatal(concat(letters("The configuration file "), path, letters(" exports nothing.")));
      const isEmpty: boolean =
        json.kind === JsonKind.Array ? json.value.length === 0 : json.kind === JsonKind.Object ? json.value.length === 0 : false;
      if (isEmpty) this.warn([letters("The configuration file "), path, letters(" is empty. Export [{}] if that is what you want.")]);
      try {
        config = this.flat(
          basePath,
          isEmpty ? { kind: JsonKind.Array, value: new Vec<Json>() } : json,
          true,
          vecOf(named.all().map(x => [x[0], jsonClone(x[1])])),
        );
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        throw new ThrownFatal(this.prefixWithSource(path, e.error.bytes()));
      }
    } else {
      config = this.rc(path, json);
    }
    for (const note of config.getNotes()) this.warn([note.bytes()]);
    for (const line of config.getAdvice()) this.adviseIfTrue(line.bytes(), dirname(path));
    this.warnAboutUnknownRules(config, relative(this.cwd(), path).bytes());
    let wantsTypes: boolean | null;
    switch (flavor) {
      case Flavor.Eslint:
      case Flavor.EslintRc:
        wantsTypes = null;
        break;
      case Flavor.Oxlint: {
        const json = config.oxlintrcOption(letters("typeAware"));
        wantsTypes = (json !== null ? jsonAsBool(json) : null) === true;
        break;
      }
      default:
        wantsTypes = false;
        break;
    }
    const oxlintrcOption = config.oxlintrcOption(letters("denyWarnings"));
    const deniesWarnings = (oxlintrcOption !== null ? jsonAsBool(oxlintrcOption) : null) === true;
    const configOxlintrcOption = config.oxlintrcOption(letters("maxWarnings"));
    const maxWarnings: i64 | null =
      configOxlintrcOption !== null && configOxlintrcOption.kind === JsonKind.Number ? i64OfFloat(configOxlintrcOption.value) : null;
    const oxlintrcOption2 = config.oxlintrcOption(letters("respectEslintDisableDirectives"));
    const respectsEslintComments = (oxlintrcOption2 !== null ? jsonAsBool(oxlintrcOption2) : null) !== false;
    const oxlintrcOption3 = config.oxlintrcOption(letters("typeCheck"));
    const checksTypes = (oxlintrcOption3 !== null ? jsonAsBool(oxlintrcOption3) : null) === true;
    const forEslint: ForEslint | null = flavor === Flavor.Eslint ? this.forEslint([path, config], basePath, named.all()) : null;
    return new Loaded(
      config.moved(),
      flavor,
      /* file */ Buf.of(path),
      wantsTypes,
      deniesWarnings,
      maxWarnings,
      respectsEslintComments,
      checksTypes,
      forEslint,
    );
  }

  /**
   * Warns once per plugin, listing every rule of it that `config` sets and Bun doesn't have. `file` is the config
   * file.
   */
  warnAboutUnknownRules(this: Pinned<Loader>, config: Pinned<Config>, file: Bytes): void {
    const byPlugin = pinned(new Vec<[Bytes, Pinned<Vec<Bytes>>]>());
    for (const id of config.getUnknownRules()) {
      const plugin = parseRuleId(id)[0];
      const bytess = byPlugin.all();
      let entry: One<[Bytes, Pinned<Vec<Bytes>>]> | null = null;
      for (let i = 0; i < bytess.length; i++) {
        if (isSame(bytess[i][0], plugin)) {
          entry = oneOf(bytess, i);
          break;
        }
      }
      if (entry !== null) entry[0][1].push(id);
      else byPlugin.push([plugin, vecOf([id])]);
    }
    const bytess = byPlugin.all();
    for (const [plugin, rules] of bytess) {
      const count = pinned(Buf.ofText(`${rules.length}`));
      let noun: Bytes;
      let is: Bytes;
      let it: Bytes;
      if (rules.length === 1) {
        noun = letters(" rule in ");
        is = letters(" is");
        it = letters("it");
      } else {
        noun = letters(" rules in ");
        is = letters(" are");
        it = letters("them");
      }
      const rulePlugin = pluginFromOxlintPrefix(plugin);
      const x = rulePlugin !== null && pluginHasNoRules(rulePlugin);
      const hint = x
        ? pinned(
            concat(letters('\n  bun lint has no "'), plugin, letters('" rules. Turn '), it, letters(" off or remove "), it, letters(".")),
          )
        : pinned(new Buf());
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const rule of rules.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(rule);
      }
      this.addUnsupported([count.bytes(), noun, file, is, letters(" not supported: "), buf.bytes(), hint.bytes()]);
    }
  }

  /**
   * The configuration from the file at `path`. An empty `path` means the built-in configuration or, under
   * `--no-config-lookup`, an empty one.
   */
  load(this: Pinned<Loader>, path: Bytes, basePath: Bytes): Pinned<Loaded> {
    const made = this.byFile.lock();
    let slot: Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>;
    try {
      const entry: Entry<
        Pinned<Buf>,
        Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>,
        VacantEntry<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>
      > = made.unsynchronizedValue.entry(Buf.of(path));
      let ones: One<Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        ones = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const hash = it.hash;
        const value: Lasting<(Pinned<Loaded> | ThrownFatal | null)[]> = only(null);
        it.rows.keys.push(it.key);
        it.rows.values.push(value);
        const at = it.rows.places.add(hash);
        ones = oneOf(it.rows.values.room, at);
      }
      slot = ones[0];
    } finally {
      made.drop();
    }
    if (slot[0] === null) {
      const turn = beginOnce(addressOfElement(slot, 0));
      try {
        if (slot[0] === null) {
          slot[0] = null;
          let result: Pinned<Loaded> | ThrownFatal;
          try {
            if (path.length === 0 && !this.options.configLookup) {
              this.checkFlags(Flavor.Eslint, null);
              const named = pinned(this.namedPlugins(Flavor.Eslint));
              result = new Loaded(
                /* config */ this.flat(
                  basePath,
                  { kind: JsonKind.Array, value: new Vec<Json>() },
                  true,
                  vecOf(named.all().map(x => [x[0], jsonClone(x[1])])),
                ),
                Flavor.Eslint,
                /* file */ null,
                /* wantsTypes */ null,
                /* deniesWarnings */ false,
                /* maxWarnings */ null,
                /* respectsEslintComments */ true,
                /* checksTypes */ false,
                this.forEslint(null, basePath, named.all()),
              );
            } else if (path.length === 0) {
              result = this.builtIn();
            } else {
              result = this.read(path, basePath);
            }
          } catch (e) {
            if (!(e instanceof ThrownFatal)) throw e;
            result = e;
          }
          slot[0] = result;
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const x = slot[0]!;
    const result = x instanceof ThrownFatal ? new ThrownFatal(x.error.clone()) : x;
    if (result instanceof ThrownFatal) throw result;
    return result;
  }

  /**
   * The tool whose config files apply: `--flavor`, or else the tool whose config applies to the working directory.
   * `null` if no config applies there.
   */
  getTool(this: Pinned<Loader>): Flavor | null {
    if (this.toolAt[0] === undefined) {
      const turn = beginOnce(addressOfElement(this.toolAt, 0));
      try {
        if (this.toolAt[0] === undefined) {
          this.toolAt[0] = undefined as Flavor | null | undefined;
          const f = (): Flavor | null => {
            const options = this.options;
            const it = options.flavor;
            const wanted: Flavor | null = it !== null ? (it === Tool.Eslint ? Flavor.Eslint : Flavor.Oxlint) : null;
            const readsFlat = this.flatConfig !== false;
            let next: Bytes | null = this.cwd();
            const next2 = (): Bytes | null => {
              const current = next;
              if (current === null) return null;
              const parent = dirname(current);
              next = parent.length < current.length ? parent : null;
              return current;
            };
            let found: [Bytes, Bytes, Flavor] | null = null;
            for (let item = next2(); item !== null; item = next2()) {
              const f = (directory: Bytes): [Bytes, Bytes, Flavor] | null => {
                const all = pinned(new Vec<[Bytes, Flavor, Syntax]>());
                for (const item of NAMES) {
                  if (!(readsFlat || item[1] !== Flavor.Eslint)) continue;
                  all.push(item);
                }
                let left = all.all();
                let bytes: [Bytes, Flavor, Syntax] | null = null;
                for (;;) {
                  const left2 = left;
                  if (left2.length === 0) break;
                  left = subarray(left2, 1);
                  const it = left2[0];
                  if (!(wanted === null || wanted === it[1])) continue;
                  if (isFile(join(directory, it[0]).bytes())) {
                    bytes = it;
                    break;
                  }
                }
                if (bytes === null) return null;
                return [directory, bytes[0], bytes[1]];
              };
              const f2 = f(item);
              if (f2 !== null) {
                found = f2;
                break;
              }
            }
            const config = options.config;
            const configFlagIsOxlint: boolean =
              config !== null &&
              holdsFor(pinned(resolve(this.cwd(), fromNative(config.bytes()).bytes())), path =>
                looksLikeOxlintConfig(path.bytes(), options.pipes),
              );
            if (wanted === null && options.config === null) {
              const nearestOxlintConfig = this.nearestOxlintConfig(this.cwd());
              if (nearestOxlintConfig !== null) {
                const [oxlintConfig, eslintConfig] = nearestOxlintConfig;
                if (eslintConfig !== null) {
                  const given: [Pinned<Buf>, Pinned<Buf>] = [eslintConfig, oxlintConfig];
                  let isSet = false;
                  const turn = beginOnce(addressOfElement(this.ignoredEslintConfigAt, 0));
                  try {
                    if (this.ignoredEslintConfigAt[0] === null) {
                      this.ignoredEslintConfigAt[0] = given;
                      isSet = true;
                    }
                  } finally {
                    endOnce(turn);
                  }
                }
                return Flavor.Oxlint;
              }
            }
            if (found !== null) {
              const flavor = found[2];
              return flavor;
            }
            const canBeLegacy = wanted === Flavor.Eslint || (wanted === null && !configFlagIsOxlint);
            if (canBeLegacy) {
              let next: Bytes | null = this.cwd();
              const next2 = (): Bytes | null => {
                const current = next;
                if (current === null) return null;
                const parent = dirname(current);
                next = parent.length < current.length ? parent : null;
                return current;
              };
              let holds: boolean = false;
              for (let item = next2(); item !== null; item = next2()) {
                if (hasEslintrcFile(item)) {
                  holds = true;
                  break;
                }
              }
              if (holds) return Flavor.EslintRc;
            }
            const decided: Flavor | null = wanted ?? (configFlagIsOxlint ? Flavor.Oxlint : null);
            const fromPackageJson = this.toolFromPackageJson(decided !== null);
            return decided ?? fromPackageJson;
          };
          this.toolAt[0] = f();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(this.toolAt[0]);
  }

  /**
   * Returns the nearest oxlint config, walking up from `directory`, and the ESLint config that also applies there
   * and is ignored, if any. Both paths are relative to the working directory.
   */
  nearestOxlintConfig(this: Pinned<Loader>, directory: Bytes): [Pinned<Buf>, Pinned<Buf> | null] | null {
    const self = this;
    const readsFlat = self.flatConfig !== false;
    const isSet = self.isVitePlusAt[0] !== null;
    catchUp();
    const isVitePlus = isSet && self.isVitePlusAt[0]! === true;
    const names: Pulled<Bytes> = new Pulled<Bytes>(
      [],
      (function* (): Generator<Bytes> {
        for (const item of NAMES) {
          if (item[1] !== Flavor.Oxlint) continue;
          yield item[0];
        }
        for (const item of NAMES) {
          continue;
          if (!readsFlat) continue;
          yield item[0];
        }
        for (const item of VITE_CONFIG_NAMES) {
          if (!isVitePlus) continue;
          yield item;
        }
      })(),
    );
    const names2 = pinned(new Vec<Bytes>());
    while (!!names.has()) names2.push(names.take());
    let next: Bytes | null = directory as Bytes | null;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let oxlintConfig: Pinned<Buf> | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      const f = (directory: Bytes): Pinned<Buf> | null => {
        let left = names2.all();
        let buf: Pinned<Buf> | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const directoryJoin = pinned(join(directory, left2[0]));
          if (isFile(directoryJoin.bytes())) {
            buf = directoryJoin;
            break;
          }
        }
        if (buf === null) return null;
        return relative(self.cwd(), buf.bytes());
      };
      const buf = f(item);
      if (buf !== null) {
        oxlintConfig = buf;
        break;
      }
    }
    if (oxlintConfig === null) return null;
    const readsFlat2 = self.flatConfig !== false;
    const names3: Pulled<Bytes> = new Pulled<Bytes>(
      [],
      (function* (): Generator<Bytes> {
        for (const item of NAMES) {
          continue;
          yield item[0];
        }
        for (const item of NAMES) {
          if (item[1] !== Flavor.Eslint) continue;
          if (!readsFlat2) continue;
          yield item[0];
        }
        for (const item of VITE_CONFIG_NAMES) {
          continue;
          yield item;
        }
      })(),
    );
    const names4 = pinned(new Vec<Bytes>());
    while (!!names3.has()) names4.push(names3.take());
    let nextBytes: Bytes | null = directory;
    const next3 = (): Bytes | null => {
      const current = nextBytes;
      if (current === null) return null;
      const parent = dirname(current);
      nextBytes = parent.length < current.length ? parent : null;
      return current;
    };
    let buf: Pinned<Buf> | null = null;
    for (let item = next3(); item !== null; item = next3()) {
      const f = (directory: Bytes): Pinned<Buf> | null => {
        let left = names4.all();
        let buf: Pinned<Buf> | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const directoryJoin = pinned(join(directory, left2[0]));
          if (isFile(directoryJoin.bytes())) {
            buf = directoryJoin;
            break;
          }
        }
        if (buf === null) return null;
        return relative(self.cwd(), buf.bytes());
      };
      const f2 = f(item);
      if (f2 !== null) {
        buf = f2;
        break;
      }
    }
    const buf2 = buf;
    let eslintConfig: Pinned<Buf> | null;
    if (buf2 !== null) {
      eslintConfig = buf2;
    } else {
      const names: Pulled<Bytes> = new Pulled<Bytes>(
        [],
        (function* (): Generator<Bytes> {
          for (const item of DRIVER_ESLINTRC_NAMES) {
            if (isText(item, "package.json")) continue;
            yield item;
          }
        })(),
      );
      const names2 = pinned(new Vec<Bytes>());
      while (!!names.has()) names2.push(names.take());
      let next: Bytes | null = directory;
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let buf: Pinned<Buf> | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        const f = (directory: Bytes): Pinned<Buf> | null => {
          let left = names2.all();
          let buf: Pinned<Buf> | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            const directoryJoin = pinned(join(directory, left2[0]));
            if (isFile(directoryJoin.bytes())) {
              buf = directoryJoin;
              break;
            }
          }
          if (buf === null) return null;
          return relative(self.cwd(), buf.bytes());
        };
        const f2 = f(item);
        if (f2 !== null) {
          buf = f2;
          break;
        }
      }
      eslintConfig = buf;
    }
    return [oxlintConfig, eslintConfig];
  }

  /** True if `directory` or one of its ancestors has an oxlint config. Only called when `Loader.tool` is `null`. */
  withHasOxlintConfig(this: Pinned<Loader>, directory: Bytes): boolean {
    const made = this.hasOxlintConfig.lock();
    try {
      const known = made.unsynchronizedValue.lookUpBytes(directory);
      if (known !== undefined) {
        return known;
      }
    } finally {
      made.drop();
    }
    const readsFlat = this.flatConfig !== false;
    const isSet = this.isVitePlusAt[0] !== null;
    catchUp();
    const isVitePlus = isSet && this.isVitePlusAt[0]! === true;
    let found: boolean = false;
    outer: {
      for (const item of NAMES) {
        if (item[1] !== Flavor.Oxlint) continue;
        if (isFile(join(directory, item[0]).bytes())) {
          found = true;
          break outer;
        }
      }
      for (const item of NAMES) {
        continue;
        if (!readsFlat) continue;
        if (isFile(join(directory, item[0]).bytes())) {
          found = true;
          break outer;
        }
      }
      for (const item of VITE_CONFIG_NAMES) {
        if (!isVitePlus) continue;
        if (isFile(join(directory, item).bytes())) {
          found = true;
          break outer;
        }
      }
    }
    if (found) {
      const nearestOxlintConfig = this.nearestOxlintConfig(directory);
      if (nearestOxlintConfig !== null && nearestOxlintConfig[1] !== null) {
        const oxlintConfig = nearestOxlintConfig[0];
        const eslintConfig = nearestOxlintConfig[1];
        this.ignoreEslintConfigBelow(eslintConfig, oxlintConfig);
      }
    }
    const result = dirname(directory);
    const parent = result.length < directory.length ? result : null;
    const hasConfig = found || (parent !== null && this.withHasOxlintConfig(parent));
    using made2 = this.hasOxlintConfig.lock();
    made2.unsynchronizedValue.insert(Buf.of(directory), hasConfig);
    return hasConfig;
  }

  /**
   * Returns the tool whose config files apply to files in `directory`. That's `Loader.tool`, or else the tool
   * that config files would pick in a run started in `directory`. `null` means there's no oxlint config, so ESLint
   * and ESLint 8 configs apply.
   */
  toolIn(this: Pinned<Loader>, directory: Bytes): Flavor | null {
    "use inline";
    return this.getTool() ?? (this.withHasOxlintConfig(directory) ? Flavor.Oxlint : null);
  }

  ignoreEslintConfigBelow(this: Pinned<Loader>, eslintConfig: Pinned<Buf>, oxlintConfig: Pinned<Buf>): void {
    const all = this.ignoredEslintConfigsBelow.lock();
    try {
      if (!all.unsynchronizedValue.all().some(x => isSame(x[0].bytes(), eslintConfig.bytes()))) {
        all.unsynchronizedValue.push([eslintConfig, oxlintConfig]);
        return;
      }
      return;
    } finally {
      all.drop();
    }
  }

  /** True if files without a config file get oxlint's defaults instead of Bun's. */
  usesOxlintDefaults(this: Pinned<Loader>): boolean {
    return this.getTool() === Flavor.Oxlint;
  }

  /**
   * Rejects a flag of another tool that can't work with a `flavor` config. `file` is the config file, if there is
   * one.
   */
  checkFlags(this: Pinned<Loader>, flavor: Flavor, file: Bytes | null): void {
    const firstUnsupportedFlag = this.options.firstUnsupportedFlag(flavor);
    if (firstUnsupportedFlag === null) return;
    const [flag, toolName] = firstUnsupportedFlag;
    const rejection = pinned(
      concat(flag.bytes(), letters(" is an "), toolName, letters(" flag and has no effect here\n  "), this.describe(flavor, file).bytes()),
    );
    makeOnce(this.refusedAt, 0, () => rejection);
    throw new ThrownFatal(this.refusedAt[0]!.clone());
  }

  /** A sentence that says which config a run uses: "This run uses .oxlintrc.json, an oxlint config." */
  describe(this: Pinned<Loader>, flavor: Flavor, file: Bytes | null): Buf {
    let tool: Bytes;
    switch (flavor) {
      case Flavor.Oxlint:
        tool = letters("oxlint");
        break;
      case Flavor.EslintRc:
        tool = letters("ESLint 8");
        break;
      default:
        tool = letters("ESLint");
        break;
    }
    let uses: Pinned<Buf>;
    if (file !== null) {
      const buffer = pinned(relative(this.cwd(), file));
      uses = concat(buffer.bytes(), letters(", an "), tool, letters(" config."));
    } else if (file === null && flavor === Flavor.BuiltIn) {
      uses = Buf.ofText("Bun's defaults.");
    } else {
      uses = concat(tool, letters("'s defaults."));
    }
    return concat(letters("This run uses "), uses.bytes());
  }

  /**
   * Rejects `plugin/*` wildcards if `cwdConfig`, the working directory's config, isn't Bun's own. Only native mode
   * expands them, so they would do nothing. A config file in a nested directory isn't a reason to fail: the
   * wildcards still apply to the rest of the project.
   */
  checkWildcards(this: Pinned<Loader>, cwdConfig: Pinned<Loaded>): void {
    const wildcard = firstWildcard(this.options);
    if (wildcard === null) return;
    if (cwdConfig.flavor === Flavor.BuiltIn) return;
    const file = cwdConfig.file;
    const message = pinned(
      concat(
        letters('"'),
        wildcard.id.bytes(),
        letters("\" only works with Bun's own lint config\n  "),
        this.describe(cwdConfig.flavor, file !== null ? file.bytes() : null).bytes(),
      ),
    );
    throw new ThrownFatal(this.fatal(Mistake.new(message, wildcard.keyAt)));
  }

  /**
   * Prefixes `why`, ESLint's message about an invalid config, with a line that says where the mistake is. That's
   * `file` (the config file), bunfig.toml or `--rule`.
   */
  prefixWithSource(this: Pinned<Loader>, file: Bytes | null, why: Bytes): Buf {
    // ESLint 9's wording first, then ESLint 8's.
    const all = this.options.rule.all();
    const rule = positionFrom(0, all.length, i => {
      const id = all[i][0].bytes();
      return (
        contains(why, concat(letters('Key "rules": Key "'), id, letters('"')).bytes()) ||
        (startsWithText(why, "CLIOptions") && contains(why, concat(letters('Configuration for rule "'), id, letters('"')).bytes()))
      );
    });
    const overrides = this.options.overrides.all();
    const locations = this.options.bunfigRules;
    let source: Pinned<Buf>;
    if (rule !== null && rule < locations.length && locations.room[rule].setting !== null) {
      source = this.options.bunfig.clone();
    } else {
      done2: {
        if (rule === null) {
          let found: boolean = false;
          outer: for (const override of overrides) {
            for (const rule of override.rules.all()) {
              const id = rule[0].bytes();
              if (
                contains(why, concat(letters('Key "rules": Key "'), id, letters('"')).bytes()) ||
                (startsWithText(why, "CLIOptions") && contains(why, concat(letters('Configuration for rule "'), id, letters('"')).bytes()))
              ) {
                found = true;
                break outer;
              }
            }
          }
          if (found) {
            source = this.options.bunfig.clone();
            break done2;
          }
        }
        if (rule !== null) source = Buf.ofText("--rule");
        else if (rule === null && file !== null) source = relative(this.cwd(), file);
        else return Buf.of(why);
      }
    }
    return concat(letters("Invalid config in "), source.bytes(), letters("\n"), why);
  }

  /**
   * The formatted error for an invalid rule setting in bunfig.toml or `--rule`. Only set when there's no config
   * file.
   */
  getMistake(this: Pinned<Loader>): Bytes | null {
    "use inline";
    const buf = this.mistakeAt[0];
    return buf !== null ? buf.bytes() : null;
  }

  /** The error `Loader.checkFlags` failed with, if any. Neither tool has an exit code for it. */
  getRefused(this: Pinned<Loader>): Bytes | null {
    "use inline";
    const buf = this.refusedAt[0];
    return buf !== null ? buf.bytes() : null;
  }

  /**
   * `Loader.checkFlags` for the file `name` in `directory`. It's one of `Loader.names` and would apply if the
   * command line weren't an ESLint 8 one.
   */
  checkEslint8Flags(this: Pinned<Loader>, directory: Bytes, name: Bytes): void {
    if (this.options.config !== null) return;
    let found: [Bytes, Flavor, Syntax] | null = null;
    for (const item of NAMES) {
      if (isSame(item[0], name)) {
        found = item;
        break;
      }
    }
    const flavor = found !== null ? found[1] : Flavor.Oxlint;
    this.checkFlags(flavor, join(directory, name).bytes());
  }

  /**
   * The tool to use when there's no configuration file: oxlint, if the nearest `package.json` that depends on either
   * tool depends on oxlint. ESLint doesn't run without a configuration file. `isDecided` means the command line
   * already picked the tool.
   */
  toolFromPackageJson(this: Pinned<Loader>, isDecided: boolean): Flavor | null {
    const toolsInPackageJson = this.toolsInPackageJson();
    if (toolsInPackageJson === null) return null;
    const [path, hasOxlint, hasEslint] = toolsInPackageJson;
    if (hasOxlint && hasEslint && !isDecided)
      this.warn([letters("No config file found, and "), relative(this.cwd(), path.bytes()).bytes(), DEPENDS_ON_BOTH]);
    return hasOxlint ? Flavor.Oxlint : null;
  }

  /**
   * The nearest `package.json` that depends on either tool, whether it depends on oxlint (which also comes with
   * Vite+), and whether it depends on ESLint.
   */
  toolsInPackageJson(this: Pinned<Loader>): [Pinned<Buf>, boolean, boolean] | null {
    const packageThatDepends = packageThatDependsOn(this.cwd(), [letters("oxlint"), letters("vite-plus"), letters("eslint")]);
    if (packageThatDepends === null) return null;
    const path = packageThatDepends[0];
    const hasOxlint = packageThatDepends[1][0];
    const hasVitePlus = packageThatDepends[1][1];
    const hasEslint = packageThatDepends[1][2];
    if (hasVitePlus) {
      let isSet = false;
      const turn = beginOnce(addressOfElement(this.isVitePlusAt, 0));
      try {
        if (this.isVitePlusAt[0] === null) {
          this.isVitePlusAt[0] = true;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    return [path, hasOxlint || hasVitePlus, hasEslint];
  }

  /**
   * The ESLint config that is ignored and the oxlint config that is used, relative to the working directory. Set
   * when both apply there and neither `--config` nor `--flavor` picked one.
   */
  getIgnoredEslintConfig(this: Pinned<Loader>): [Pinned<Buf>, Pinned<Buf>] | null {
    "use inline";
    this.getTool();
    const isSet = this.ignoredEslintConfigAt[0] !== null;
    catchUp();
    return isSet ? this.ignoredEslintConfigAt[0]! : null;
  }

  /**
   * Returns the pairs described at `Loader.ignoredEslintConfig` for subdirectories, sorted. Only filled when no
   * config applies to the working directory, and only for directories the run has visited.
   */
  getIgnoredEslintConfigsBelow(this: Pinned<Loader>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
    const made = this.ignoredEslintConfigsBelow.lock();
    let all: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>;
    try {
      all = vecOf(made.unsynchronizedValue.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())]));
    } finally {
      made.drop();
    }
    sortSliceUnstable_VecU8AndVecU8(all.all());
    return all.moved();
  }

  /**
   * The ESLint 9 or oxlint configuration file that lookup finds for the files in `directory`, as its directory and
   * its name.
   */
  found(this: Pinned<Loader>, directory: Bytes): [Bytes, Bytes] | null {
    let next: Bytes | null = directory;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let found: [Bytes, Bytes] | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      const f = (directory: Bytes): [Bytes, Bytes] | null => {
        const tool = this.getTool();
        const readsFlat = this.flatConfig !== false;
        let isVitePlus = tool === Flavor.Oxlint;
        if (isVitePlus) {
          const isSet = this.isVitePlusAt[0] !== null;
          catchUp();
          isVitePlus = isSet && this.isVitePlusAt[0]! === true;
        }
        const isSelected = tool === null || tool === Flavor.Eslint;
        const isSelected2 = tool === null || tool === Flavor.Oxlint;
        let bytes: Bytes | null = null;
        outer2: {
          for (const item of NAMES) {
            if (!(isSelected2 && item[1] === Flavor.Oxlint)) continue;
            const name = item[0];
            if (isFile(join(directory, name).bytes())) {
              bytes = name;
              break outer2;
            }
          }
          for (const item of NAMES) {
            if (!(isSelected && item[1] === Flavor.Eslint)) continue;
            if (!readsFlat) continue;
            const name = item[0];
            if (isFile(join(directory, name).bytes())) {
              bytes = name;
              break outer2;
            }
          }
          for (const item of VITE_CONFIG_NAMES) {
            if (!isVitePlus) continue;
            if (isFile(join(directory, item).bytes())) {
              bytes = item;
              break outer2;
            }
          }
        }
        if (bytes === null) return null;
        return [directory, bytes];
      };
      const f2 = f(item);
      if (f2 !== null) {
        found = f2;
        break;
      }
    }
    return found;
  }

  /**
   * True if the command line is an ESLint 8 one: either it has an ESLint 8-only flag and no other tool's file
   * applies, or `--config` points to an ESLint 8 file.
   */
  isEslint8CommandLine(this: Pinned<Loader>): boolean {
    makeOnce(this.isLegacyAt, 0, () => {
      const options = this.options;
      const hasFlag = !options.eslintrc || options.env.length !== 0 || options.rulesdir.length !== 0;
      const path = options.config;
      if (path === null) {
        const emulatesOxlint = options.flavor === Tool.Oxlint;
        return hasFlag && !emulatesOxlint && this.found(this.cwd()) === null;
      }
      if (hasFlag) return true;
      // A file that could be either tool's is treated as oxlint's, whatever the working directory has.
      const path2 = pinned(resolve(this.cwd(), fromNative(path.bytes()).bytes()));
      return isEslintrcFile(path2.bytes(), options.pipes);
    });
    catchUp();
    return this.isLegacyAt[0]!;
  }

  /** ESLint 8's `cliConfig`. */
  legacyCommandLine(this: Pinned<Loader>): Json {
    const options = this.options;
    const entries = pinned(new Vec<[Bytes, Json]>());
    if (options.env.length !== 0) {
      const all = options.env.all();
      const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item.clone(), { kind: JsonKind.Bool, value: true }]);
      entries.push([letters("env"), { kind: JsonKind.Object, value: vec }]);
    }
    const globals = globalsOf(options);
    if (globals !== null) entries.push([letters("globals"), globals]);
    if (options.ignorePattern.length !== 0) entries.push([letters("ignorePatterns"), stringsOf(options.ignorePattern.all())]);
    const parser = options.parser;
    if (parser !== null) entries.push([letters("parser"), { kind: JsonKind.String, value: pinned(parser.clone()) }]);
    if (options.parserOptions.length !== 0) {
      const parserOptions: Json = {
        kind: JsonKind.Object,
        value: pinned(vecOf(options.parserOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
      };
      entries.push([letters("parserOptions"), parserOptions]);
    }
    // bunfig.toml's other plugins are handled by `namedPlugins`.
    const count = options.bunfigPlugins.length;
    const options2 = this.options;
    const all = options2.plugin.all();
    const names = pinned(new Vec<Pinned<Buf>>());
    for (let item = 0; item < all.length; item++) {
      const allItem = all[item];
      if (item < options2.bunfigPlugins.length && options2.bunfigPlugins.room[item].alias !== null) continue;
      const name = pluginShorthand(allItem.bytes()).bytes();
      if (!this.isBuiltIn(Flavor.EslintRc, name)) continue;
      if (!subarray(options.plugin.room, 0, count).some(other => isSame(other.bytes(), allItem.bytes()))) continue;
      names.push(allItem.clone());
    }
    for (let i = count; i < options.plugin.length; i++) {
      const item = options.plugin.room[i];
      if (!!isPluginPath(item.bytes())) continue;
      names.push(item.clone());
    }
    if (names.length !== 0) entries.push([letters("plugins"), stringsOf(names.all())]);
    if (options.settings.length !== 0) {
      entries.push([
        letters("settings"),
        {
          kind: JsonKind.Object,
          value: pinned(vecOf(options.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
        },
      ]);
    }
    const rules = pinned(rulesOf(options, this.cwd()));
    if (rules.length !== 0) entries.push([letters("rules"), { kind: JsonKind.Object, value: rules }]);
    if (options.overrides.length !== 0) {
      // ESLint 8 also lints files that only an override matches, unless a pattern of it ends with `*`
      // (`isAdditionalTargetPath`). Wrapping them in an override for `*` keeps them from adding files.
      const overrides: Json = { kind: JsonKind.Array, value: this.overrides(Shape.Legacy, this.cwd()) };
      const forAll = pinned(vecOf<[Bytes, Json]>([[letters("files"), stringsOf([Buf.ofText("*")])]]));
      const vec = pinned(new Vec<[Bytes, Json]>());
      vec.add(forAll.all());
      vec.add(vecOf<[Bytes, Json]>([[letters("overrides"), overrides]]).all());
      const forAll2 = printConfigObject(vec);
      entries.push([letters("overrides"), { kind: JsonKind.Array, value: vecOf<Json>([forAll2]) }]);
    }
    const unused = (options.reportUnusedDisableDirectives as boolean) ? Severity.Error : options.reportUnusedDisableDirectivesSeverity;
    if (unused !== null) entries.push([letters("reportUnusedDisableDirectives"), severityName(unused)]);
    return printConfigObject(entries);
  }

  /**
   * The ESLint 8 configuration for the files in `directory`, which has an ESLint 8 file. `null` means there's no
   * such file.
   */
  legacy(this: Pinned<Loader>, directory: Bytes | null): Pinned<Loaded> {
    const key = pinned(concat(directory ?? NOTHING, letters("\u0000")));
    const made = this.byFile.lock();
    let slot: Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>;
    try {
      const entry: Entry<
        Pinned<Buf>,
        Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>,
        VacantEntry<Pinned<Buf>, Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>
      > = made.unsynchronizedValue.entry(key);
      let ones: One<Lasting<(Pinned<Loaded> | ThrownFatal | null)[]>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        ones = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const hash = it.hash;
        const value: Lasting<(Pinned<Loaded> | ThrownFatal | null)[]> = only(null);
        it.rows.keys.push(it.key);
        it.rows.values.push(value);
        const at = it.rows.places.add(hash);
        ones = oneOf(it.rows.values.room, at);
      }
      slot = ones[0];
    } finally {
      made.drop();
    }
    if (slot[0] === null) {
      const turn = beginOnce(addressOfElement(slot, 0));
      try {
        if (slot[0] === null) {
          slot[0] = null;
          const result = caught(() => this.readLegacy(directory), ThrownFatal);
          slot[0] = result;
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const x = slot[0]!;
    const result = x instanceof ThrownFatal ? new ThrownFatal(x.error.clone()) : x;
    if (result instanceof ThrownFatal) throw result;
    return result;
  }

  readLegacy(this: Pinned<Loader>, directory: Bytes | null): Pinned<Loaded> {
    const cwd = this.cwd();
    const options = this.options;
    const path = options.config;
    const file: Pinned<Buf> | null =
      path !== null ? resolve(cwd, fromNative(path.bytes()).bytes()) : directory !== null ? eslintConfigFile(directory) : null;
    this.checkFlags(Flavor.EslintRc, file !== null ? file.bytes() : null);
    let rules: Json | ThrownFatal | null;
    if (options.rulesdir.length !== 0) {
      makeOnce(this.rulesdirAt, 0, (): Json | ThrownFatal | null => {
        return caught((): Json => driverRulesdirLoad(this.environment, options.rulesdir.all()), ThrownFatal);
      });
      catchUp();
      rules = this.rulesdirAt[0]!;
    } else {
      rules = null;
    }
    let rules2: Json | null;
    if (rules !== null) {
      try {
        const json = rules;
        if (json instanceof ThrownFatal) throw json;
        rules2 = json;
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        throw new ThrownFatal(e.error.clone());
      }
    } else {
      rules2 = null;
    }
    const pluginsRelativeTo = options.resolvePluginsRelativeTo;
    const pluginsFrom: Pinned<Buf> | null = pluginsRelativeTo !== null ? resolve(cwd, fromNative(pluginsRelativeTo.bytes()).bytes()) : null;
    const commandLine = pinned(join(cwd, letters("__placeholder__.js")));
    const modules = pinned(
      new Modules(
        this.environment,
        this.linter.registry,
        pluginsFrom !== null ? pluginsFrom.clone() : null,
        [commandLine.clone(), this.legacyCommandLine()],
        /* printed */ new Vec<[Pinned<Buf>, Json]>(),
        options.pipes,
      ),
    );
    const files = directory !== null ? pinned(driverEslintrcCascade(directory, cwd, modules)) : pinned(new Records<LegacyFile>());
    const cascade = files.length;
    // `createCLIConfigArray`
    const optionsPath = options.config;
    if (optionsPath !== null) {
      const start = pinned(this.namedConfigBaseDirectory());
      files.push(driverEslintrcNamed(resolve(cwd, fromNative(optionsPath.bytes()).bytes()).bytes(), start.bytes(), modules));
    }
    if (options.ignore) {
      const ignorePath = options.ignorePath;
      const path: Pinned<Buf> | null = ignorePath !== null ? resolve(cwd, fromNative(ignorePath.bytes()).bytes()) : null;
      const start = pinned(this.ignoreFileBaseDirectory(path !== null ? path.bytes() : null));
      const legacyFile = ignoreFile(path !== null ? path.bytes() : null, start.bytes(), options.pipes);
      if (legacyFile !== null) files.push(legacyFile);
    }
    // Only if no other file was found.
    if (files.length === 0 && options.eslintrc) {
      const legacyFile = personal(cwd, modules);
      if (legacyFile !== null) files.push(legacyFile);
    }
    const commandLineOptions = jsonClone(modules.commandLine[1]);
    // If bunfig.toml is in another directory, its patterns are relative to that directory. They come last, as they
    // do in the single object.
    const ignorePatterns = this.ignorePatterns();
    const start = ignorePatterns[0][0];
    const ignored = ignorePatterns[0][1];
    const ignoredByFlags = ignorePatterns[1][1];
    let bunfigLegacyFile: Pinned<LegacyFile> | null;
    if (!isSame(start.bytes(), cwd)) {
      const entries = pinned(new Vec<[Pinned<Buf>, Json]>());
      if (commandLineOptions.kind === JsonKind.Object) {
        const all = commandLineOptions.value;
        all.retain((it: [Pinned<Buf>, Json]): boolean => !isText(it[0].bytes(), "ignorePatterns"));
        if (ignoredByFlags.length !== 0) all.push([Buf.ofText("ignorePatterns"), stringsOf(ignoredByFlags)]);
        if (ignored.length !== 0) entries.push([Buf.ofText("ignorePatterns"), stringsOf(ignored)]);
        const bufs = all.taken().all();
        const list = pinned(vecOf(bufs));
        const iterator: Pinned<ExtractIf<[Pinned<Buf>, Json], Lasting<[Pinned<Buf>, Json][]>, Aim<[Pinned<Buf>, Json]>>> = new ExtractIf<
          [Pinned<Buf>, Json],
          Lasting<[Pinned<Buf>, Json][]>,
          Aim<[Pinned<Buf>, Json]>
        >(all, list.all(), (it: Aim<[Pinned<Buf>, Json]>): boolean => isText(aimed<[Pinned<Buf>, Json]>(it)[0].bytes(), "overrides"));
        try {
          for (;;) {
            const next = iterator.next<[Pinned<Buf>, Json]>();
            if (next === null) break;
            entries.push(next);
          }
        } finally {
          dropExtractIfVecU8AndJsonFn(iterator);
        }
      }
      bunfigLegacyFile = new LegacyFile(
        join(start.bytes(), letters("__placeholder__.js")),
        /* name */ Buf.ofText("CLIOptions"),
        /* basePath */ start.clone(),
        { kind: JsonKind.Object, value: entries },
      );
    } else {
      bunfigLegacyFile = null;
    }
    files.push(
      new LegacyFile(
        /* path */ commandLine.moved(),
        /* name */ Buf.ofText("CLIOptions"),
        /* basePath */ Buf.of(cwd),
        /* json */ commandLineOptions,
      ),
    );
    if (bunfigLegacyFile !== null) files.push(bunfigLegacyFile);
    const load = (kind: LegacyKind, request: Bytes, from: Bytes, entry: Bytes): Json => {
      const short = pinned(pluginShorthand(request));
      return driverEslintrcLoad(kind, request, short.bytes(), from, entry, modules);
    };
    const loadPlugin = (location: Json, prefix: Bytes): Pinned<JsPluginRulesPlugin> => this.jsPlugins.loadLocated(location, prefix);
    const named = pinned(this.namedPlugins(Flavor.EslintRc));
    let config: Pinned<Config>;
    try {
      const ext = options.ext;
      config = Config.fromLegacy(
        this.linter.registry,
        new LegacyOptions(
          /* root */ letters("/"),
          cwd,
          options.ignore,
          ext !== null ? ext.all() : null,
          rules2,
          pluginsFrom !== null ? pluginsFrom.bytes() : null,
          cascade,
          named.all(),
        ),
        files.all(),
        load,
        loadPlugin,
      );
    } catch (e) {
      if (!(e instanceof ThrownFlatConfigError)) throw e;
      throw new ThrownFatal(this.prefixWithSource(file !== null ? file.bytes() : null, e.error.message.bytes()));
    }
    for (const note of config.getNotes()) this.warn([note.bytes()]);
    for (const line of config.getAdvice()) this.advise(line.clone());
    this.warnAboutUnknownRules(config, letters("your .eslintrc config"));
    config.inferGlobals(this.infersGlobalsBesides());
    return new Loaded(
      config.moved(),
      Flavor.EslintRc,
      file,
      /* wantsTypes */ null,
      /* deniesWarnings */ false,
      /* maxWarnings */ null,
      /* respectsEslintComments */ true,
      /* checksTypes */ false,
      /* forEslint */ null,
    );
  }

  /** Loads the file `name` in `directory`. oxlint rejects a directory that has two of its config files. */
  loadSoleConfig(this: Pinned<Loader>, directory: Bytes, name: Bytes): Pinned<Loaded> {
    let found: boolean = false;
    for (const item of NAMES) {
      if (item[1] !== Flavor.Oxlint) continue;
      if (isSame(item[0], name)) {
        found = true;
        break;
      }
    }
    if (found) {
      let other: [Bytes, Flavor, Syntax] | null = null;
      for (const item of NAMES) {
        if (item[1] !== Flavor.Oxlint) continue;
        if (!isSame(item[0], name) && isFile(join(directory, item[0]).bytes())) {
          other = item;
          break;
        }
      }
      if (other !== null)
        throw new ThrownFatal(
          concat(
            letters("Both '"),
            name,
            letters("' and '"),
            other[0],
            letters("' found in "),
            directory,
            letters(".\nDelete one of the configuration files."),
          ),
        );
    }
    return this.load(join(directory, name).bytes(), directory);
  }

  /** The configuration for files that have no configuration file. */
  withoutConfigFile(this: Pinned<Loader>): Pinned<Loaded> {
    "use inline";
    if (this.isEslint8CommandLine()) return this.legacy(null);
    return this.load(NOTHING, this.cwd());
  }

  /**
   * True if neither the working directory nor any of its parents has a configuration file, so each subdirectory is
   * looked up on its own.
   */
  getLacksFile(this: Pinned<Loader>): boolean {
    if (this.lacksFileAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lacksFileAt, 0));
      try {
        if (this.lacksFileAt[0] === null) {
          this.lacksFileAt[0] = null;
          const own = caught(() => this.forDirectory(this.cwd()), ThrownFatal);
          const none = caught(() => this.withoutConfigFile(), ThrownFatal);
          const holds = !(own instanceof ThrownFatal) && !(none instanceof ThrownFatal) && own === none;
          this.lacksFileAt[0] = holds;
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return this.lacksFileAt[0]!;
  }

  /** Records that `directory`, or a file in it, was passed as an argument. */
  withName(this: Pinned<Loader>, directory: Bytes): void {
    const named = this.named.lock();
    try {
      if (!named.unsynchronizedValue.all().some(x => isSame(x.bytes(), directory))) {
        named.unsynchronizedValue.push(Buf.of(directory));
        return;
      }
      return;
    } finally {
      named.drop();
    }
  }

  /**
   * True if configuration files apply to the files in `directory`. A configuration file is a program, or refers to
   * programs. So in a run whose working directory has none, only those at or below the working directory apply, plus
   * those for paths passed as [arguments](Loader::name), but not those that a pattern merely happens to reach.
   */
  appliesIn(this: Pinned<Loader>, directory: Bytes): boolean {
    if (isAtOrInside(this.cwd(), directory) || !this.getLacksFile()) return true;
    using made = this.named.lock();
    return made.unsynchronizedValue.all().some(x => isAtOrInside(x.bytes(), directory));
  }

  /** The configuration for the files in `directory`. It's ESLint's `loadConfigArrayForFile`. */
  forDirectory(this: Pinned<Loader>, directory: Bytes): Pinned<Loaded> {
    if (!this.appliesIn(directory)) return this.withoutConfigFile();
    if (this.isEslint8CommandLine()) {
      const found2 = this.found(directory);
      if (found2 !== null) {
        const [directory, name] = found2;
        this.checkEslint8Flags(directory, name);
      }
      let next: Bytes | null = directory;
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      const all = pinned(new Vec<Bytes>());
      for (let item = next2(); item !== null; item = next2()) all.push(item);
      let left = all.all();
      let found: Bytes | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const directory = left2[0];
        if (!this.options.eslintrc) continue;
        if (hasEslintrcFile(directory)) {
          found = directory;
          break;
        }
      }
      return this.legacy(found);
    }
    if (this.hasOneConfiguration()) {
      const path = this.options.config;
      if (path !== null)
        return this.load(resolve(this.cwd(), fromNative(path.bytes()).bytes()).bytes(), this.namedConfigBaseDirectory().bytes());
      return this.load(NOTHING, this.cwd());
    }
    // oxlint's `--disable-nested-config`: the working directory's config applies to everything.
    const directory2 = this.options.disableNestedConfig ? this.cwd() : directory;
    const uncached = pinned(new Vec<Bytes>());
    let found: Pinned<Loaded> | ThrownFatal | null = null;
    // The number of leading `uncached` entries that use the config of the nearest directory with an ESLint 8 file.
    let legacy: usize | null = null;
    const tool = this.toolIn(directory2);
    const readsLegacy = tool !== Flavor.Oxlint;
    let next: Bytes | null = directory2;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    for (;;) {
      const ancestor = next2();
      if (ancestor === null) break;
      const made = this.byDirectory.lock();
      try {
        const known = made.unsynchronizedValue.lookUpBytes(ancestor);
        if (known !== undefined) {
          found = known instanceof ThrownFatal ? new ThrownFatal(known.error.clone()) : known;
          break;
        }
      } finally {
        made.drop();
      }
      uncached.push(ancestor);
      const readsFlat = this.flatConfig !== false;
      let isVitePlus = tool === Flavor.Oxlint;
      if (isVitePlus) {
        const isSet = this.isVitePlusAt[0] !== null;
        catchUp();
        isVitePlus = isSet && this.isVitePlusAt[0]! === true;
      }
      const isSelected = tool === null || tool === Flavor.Eslint;
      const isSelected2 = tool === null || (tool as Flavor) === Flavor.Oxlint;
      let bytes: Bytes | null = null;
      outer2: {
        for (const item of NAMES) {
          if (!(isSelected2 && item[1] === Flavor.Oxlint)) continue;
          const name = item[0];
          if (isFile(join(ancestor, name).bytes())) {
            bytes = name;
            break outer2;
          }
        }
        for (const item of NAMES) {
          if (!(isSelected && item[1] === Flavor.Eslint)) continue;
          if (!readsFlat) continue;
          const name = item[0];
          if (isFile(join(ancestor, name).bytes())) {
            bytes = name;
            break outer2;
          }
        }
        for (const item of VITE_CONFIG_NAMES) {
          if (!isVitePlus) continue;
          if (isFile(join(ancestor, item).bytes())) {
            bytes = item;
            break outer2;
          }
        }
      }
      const name = bytes;
      let loaded: Pinned<Loaded> | ThrownFatal | null;
      if (name !== null) {
        const result = caught(() => this.loadSoleConfig(ancestor, name), ThrownFatal);
        loaded = result;
      } else {
        loaded = null;
      }
      if (loaded !== null && !hasNoLintField(loaded)) {
        found = loaded;
        break;
      }
      if (legacy === null && readsLegacy && hasEslintrcFile(ancestor)) legacy = uncached.length;
    }
    if (legacy !== null) {
      const it = found;
      const count = !(
        it !== null &&
        !(it instanceof ThrownFatal) &&
        holdsFor(it.flavor, flavor => flavor === Flavor.Eslint || flavor === Flavor.Oxlint)
      )
        ? legacy
        : null;
      if (count !== null) {
        uncached.truncate(count);
        const last = uncached.length > 0 ? uncached.room[uncached.length - 1] : null;
        const flatConfig = this.flatConfig;
        let loaded: Pinned<Loaded> | ThrownFatal;
        if (flatConfig !== null && flatConfig) {
          loaded = new ThrownFatal(
            concat(
              letters("ESLINT_USE_FLAT_CONFIG is true, but "),
              last ?? NOTHING,
              letters(" has an .eslintrc config and no eslint.config.js"),
            ),
          );
        } else {
          const found = caught(() => this.legacy(last), ThrownFatal);
          loaded = found;
        }
        found = loaded as Pinned<Loaded> | ThrownFatal | null;
      }
    }
    let found2: Pinned<Loaded> | ThrownFatal;
    try {
      if (found !== null) {
        const pinned2 = found;
        if (pinned2 instanceof ThrownFatal) throw pinned2;
        found2 = pinned2;
      } else {
        found2 = this.load(NOTHING, this.cwd());
      }
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      found2 = e;
    }
    using byDirectory = this.byDirectory.lock();
    for (const directory of uncached.all()) {
      byDirectory.unsynchronizedValue.insert_8(
        Buf.of(directory),
        found2 instanceof ThrownFatal ? new ThrownFatal(found2.error.clone()) : found2,
      );
    }
    if (found2 instanceof ThrownFatal) throw found2;
    return found2;
  }

  /** `Loader.forDirectory` for a directory whose entries are `names` and whose parent uses `inherited`. */
  forListedDirectory(
    this: Pinned<Loader>,
    directory: Bytes,
    names: Lasting<Bytes[]>,
    inherited: Pinned<Loaded>,
    awaitTurn: () => boolean,
  ): Pinned<Loaded> {
    const hasSingleConfig = this.hasOneConfiguration() && !this.isEslint8CommandLine();
    if (hasSingleConfig || this.options.disableNestedConfig || !this.appliesIn(directory)) return inherited;
    // Config files apply from here down, including the ones in parent directories.
    if (!this.appliesIn(dirname(directory))) {
      if (awaitTurn()) return this.forDirectory(directory);
      return inherited;
    }
    let best: usize | null = null;
    let hasLegacy: boolean = false;
    for (const name of names) {
      if (!(
        (7 <= name.length && eqIgnoreAsciiCase(cut(name, 0, 7), letters("eslint."))) ||
        startsWithText(name, ".") ||
        startsWithText(name, "oxlint.") ||
        startsWithText(name, "vite.") ||
        isText(name, "package.json")
      ))
        continue;
      hasLegacy ||= DRIVER_ESLINTRC_NAMES.some(x => eqIgnoreAsciiCase(x, name));
      const tool = this.getTool();
      const readsFlat = this.flatConfig !== false;
      let isVitePlus = tool === Flavor.Oxlint;
      if (isVitePlus) {
        const isSet = this.isVitePlusAt[0] !== null;
        catchUp();
        isVitePlus = isSet && this.isVitePlusAt[0]! === true;
      }
      const isSelected = tool === null || tool === Flavor.Eslint;
      const isSelected2 = tool === null || (tool as Flavor) === Flavor.Oxlint;
      let found: usize | null = null;
      let count = 0;
      outer2: {
        for (const item of NAMES) {
          if (!(isSelected2 && item[1] === Flavor.Oxlint)) continue;
          if (isSame(item[0], name)) {
            found = count;
            break outer2;
          }
          count++;
        }
        for (const item of NAMES) {
          if (!(isSelected && (item[1] as Flavor) === Flavor.Eslint)) continue;
          if (!readsFlat) continue;
          if (isSame(item[0], name)) {
            found = count;
            break outer2;
          }
          count++;
        }
        for (const item of VITE_CONFIG_NAMES) {
          if (!isVitePlus) continue;
          if (isSame(item, name)) {
            found = count;
            break outer2;
          }
          count++;
        }
      }
      const result = found;
      let position: usize | null;
      if (result !== null) {
        position = result;
      } else {
        const tool = this.getTool();
        const readsFlat = this.flatConfig !== false;
        let isVitePlus2 = tool === Flavor.Oxlint;
        if (isVitePlus2) {
          const isSet = this.isVitePlusAt[0] !== null;
          catchUp();
          isVitePlus2 = isSet && this.isVitePlusAt[0]! === true;
        }
        const isSelected = tool === null || tool === Flavor.Eslint;
        const isSelected2 = tool === null || (tool as Flavor) === Flavor.Oxlint;
        let found: usize | null = null;
        let count = 0;
        outer2: {
          for (const item of NAMES) {
            if (!(isSelected2 && (item[1] as Flavor) === Flavor.Oxlint)) continue;
            const it = item[0];
            if (startsWithText(it, "eslint.") && eqIgnoreAsciiCase(it, name) && isFile(join(directory, it).bytes())) {
              found = count;
              break outer2;
            }
            count++;
          }
          for (const item of NAMES) {
            if (!(isSelected && (item[1] as Flavor) === Flavor.Eslint)) continue;
            if (!readsFlat) continue;
            const it = item[0];
            if (startsWithText(it, "eslint.") && eqIgnoreAsciiCase(it, name) && isFile(join(directory, it).bytes())) {
              found = count;
              break outer2;
            }
            count++;
          }
          for (const item of VITE_CONFIG_NAMES) {
            if (!isVitePlus2) continue;
            if (startsWithText(item, "eslint.") && eqIgnoreAsciiCase(item, name) && isFile(join(directory, item).bytes())) {
              found = count;
              break outer2;
            }
            count++;
          }
        }
        position = found;
      }
      const best2: usize | null = best;
      if (best2 !== null && position !== null) {
        const position2 = position as usize;
        best = Math.min(position2, best2);
      } else {
        best = best2 ?? position;
      }
    }
    let bytes: Bytes | null;
    if (best !== null) {
      const tool = this.getTool();
      const readsFlat = this.flatConfig !== false;
      let isVitePlus = tool === Flavor.Oxlint;
      if (isVitePlus) {
        const isSet = this.isVitePlusAt[0] !== null;
        catchUp();
        isVitePlus = isSet && this.isVitePlusAt[0]! === true;
      }
      const isSelected = tool === null || (tool as Flavor) === Flavor.Eslint;
      const isSelected2 = tool === null || (tool as Flavor) === Flavor.Oxlint;
      const tool2 = this.getTool();
      const readsFlat2 = this.flatConfig !== false;
      let isVitePlus2 = tool2 === Flavor.Oxlint;
      if (isVitePlus2) {
        const isSet = this.isVitePlusAt[0] !== null;
        catchUp();
        isVitePlus2 = isSet && this.isVitePlusAt[0]! === true;
      }
      const isSelected3 = tool2 === null || (tool2 as Flavor) === Flavor.Eslint;
      const isSelected4 = tool2 === null || (tool2 as Flavor) === Flavor.Oxlint;
      let found: Bytes | null = null;
      let count = 0;
      outer: {
        for (const item of NAMES) {
          if (!(isSelected4 && (item[1] as Flavor) === Flavor.Oxlint)) continue;
          if (!(count++ >= best)) continue;
          found = item[0];
          break outer;
        }
        for (const item of NAMES) {
          if (!(isSelected3 && (item[1] as Flavor) === Flavor.Eslint)) continue;
          if (!readsFlat2) continue;
          if (!(count++ >= best)) continue;
          found = item[0];
          break outer;
        }
        for (const item of VITE_CONFIG_NAMES) {
          if (!isVitePlus2) continue;
          if (!(count++ >= best)) continue;
          found = item;
          break outer;
        }
      }
      bytes = found;
    } else {
      bytes = null;
    }
    if (bytes !== null && !awaitTurn()) return inherited;
    let picked: [Bytes | null, boolean];
    done: {
      if (bytes !== null) {
        const name = bytes as Bytes;
        if (this.getTool() === null && this.toolIn(directory) === Flavor.Oxlint) {
          const readsFlat = this.flatConfig !== false;
          const isSet = this.isVitePlusAt[0] !== null;
          catchUp();
          const isVitePlus = isSet && this.isVitePlusAt[0]! === true;
          let found: boolean = false;
          outer: {
            for (const item of NAMES) {
              if ((item[1] as Flavor) !== Flavor.Oxlint) continue;
              if (isSame(item[0], name)) {
                found = true;
                break outer;
              }
            }
            for (const item of NAMES) {
              continue;
              if (!readsFlat) continue;
              if (isSame(item[0], name)) {
                found = true;
                break outer;
              }
            }
            for (const item of VITE_CONFIG_NAMES) {
              if (!isVitePlus) continue;
              if (isSame(item, name)) {
                found = true;
                break outer;
              }
            }
          }
          if (!found) {
            // The directory is below an oxlint config, which wins.
            const oxlintConfig = inherited.file;
            if (oxlintConfig !== null) {
              const path = join(directory, name).bytes();
              const relative2 = pinned(relative(this.cwd(), path));
              const it = oxlintConfig.bytes();
              this.ignoreEslintConfigBelow(relative2, relative(this.cwd(), it));
            }
            picked = [null, false];
            break done;
          }
        }
      }
      picked = [bytes, hasLegacy];
    }
    if (picked[0] !== null) {
      const name = picked[0]!;
      if (this.isEslint8CommandLine()) this.checkEslint8Flags(directory, name);
    }
    if (!this.options.eslintrc) return inherited;
    if (picked[0] !== null) {
      const name = picked[0]!;
      if (!this.isEslint8CommandLine()) {
        const loaded = caught(() => this.loadSoleConfig(directory, name), ThrownFatal);
        if (hasNoLintField(loaded)) return inherited;
        if (loaded instanceof ThrownFatal) throw loaded;
        return loaded;
      }
    }
    if (picked[1]) {
      const flavor = inherited.flavor;
      if (
        (flavor === Flavor.EslintRc || flavor === Flavor.BuiltIn) &&
        this.flatConfig !== true &&
        hasEslintrcFile(directory) &&
        awaitTurn()
      )
        return this.legacy(directory);
    }
    return inherited;
  }

  /** True if the run emulates oxlint, for when the working directory's configuration can't be read. */
  emulatesOxlint(this: Pinned<Loader>): boolean {
    const path = this.options.config;
    if (path !== null && isFile(resolve(this.cwd(), fromNative(path.bytes()).bytes()).bytes()))
      return (endsWithText(path.bytes(), ".json") || endsWithText(path.bytes(), ".jsonc")) && !this.isEslint8CommandLine();
    return this.usesOxlintDefaults();
  }

  /**
   * True if a directory called `name`, which `loaded` ignores, can still contain a configuration file that applies.
   * Git's and Jujutsu's directories never contain project files.
   */
  looksForConfigurationsIn(this: Pinned<Loader>, loaded: Pinned<Loaded>, name: Bytes): boolean {
    "use inline";
    return (
      loaded.flavor === Flavor.Oxlint &&
      !this.hasOneConfiguration() &&
      !this.options.disableNestedConfig &&
      !(isText(name, ".git") || isText(name, ".jj"))
    );
  }

  /**
   * True if `loaded` is the fallback for a directory without a configuration file, in a run that uses an
   * `eslint.config.*`. ESLint has no configuration for a file there, which ends the run. For a directory there, it
   * uses an empty configuration whose base path is the working directory, so anything outside that is ignored.
   */
  lacksEslintConfigFile(this: Pinned<Loader>, loaded: Pinned<Loaded>): boolean {
    const hasEslintFile = (): boolean => {
      if (this.getTool() !== Flavor.Eslint) return false;
      let next: Bytes | null = this.cwd();
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let found: boolean = false;
      for (let it = next2(); it !== null; it = next2()) {
        const tool = this.getTool();
        const readsFlat = this.flatConfig !== false;
        let isVitePlus = tool === Flavor.Oxlint;
        if (isVitePlus) {
          const isSet = this.isVitePlusAt[0] !== null;
          catchUp();
          isVitePlus = isSet && this.isVitePlusAt[0]! === true;
        }
        const isSelected = tool === null || tool === Flavor.Eslint;
        const isSelected2 = tool === null || tool === Flavor.Oxlint;
        let holds: boolean = false;
        outer2: {
          for (const item of NAMES) {
            if (!(isSelected2 && item[1] === Flavor.Oxlint)) continue;
            if (isFile(join(it, item[0]).bytes())) {
              holds = true;
              break outer2;
            }
          }
          for (const item of NAMES) {
            if (!(isSelected && item[1] === Flavor.Eslint)) continue;
            if (!readsFlat) continue;
            if (isFile(join(it, item[0]).bytes())) {
              holds = true;
              break outer2;
            }
          }
          for (const item of VITE_CONFIG_NAMES) {
            if (!isVitePlus) continue;
            if (isFile(join(it, item).bytes())) {
              holds = true;
              break outer2;
            }
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
      return found;
    };
    if (loaded.flavor !== Flavor.BuiltIn) return false;
    makeOnce(this.hasEslintConfigFileAt, 0, () => hasEslintFile());
    catchUp();
    return this.hasEslintConfigFileAt[0]!;
  }

  /**
   * Detects the frameworks used by files in `directory`, from its package.json and the ones above it.
   * Only Bun's built-in config needs this, so the result is empty with an ESLint or oxlint config.
   */
  detectFrameworks(this: Pinned<Loader>, loaded: Pinned<Loaded>, directory: Bytes): Frameworks {
    if (loaded.flavor !== Flavor.BuiltIn) return 0;
    const made = this.frameworks.lock();
    try {
      const cached = made.unsynchronizedValue.lookUpBytes(directory);
      if (cached !== undefined) {
        return cached;
      }
    } finally {
      made.drop();
    }
    const result = dirname(directory);
    const parent = result.length < directory.length ? result : null;
    const parent2 = parent !== null ? this.detectFrameworks(loaded, parent) : 0;
    const isRepositoryRoot = isRoot(directory);
    const detected = inheritFrameworks(parent2, readFrameworks(directory), isRepositoryRoot);
    using made2 = this.frameworks.lock();
    made2.unsynchronizedValue.insert(Buf.of(directory), detected);
    return detected;
  }

  /**
   * Resolves the config for one file. Use this instead of `loaded.config.get()`, which doesn't know which frameworks
   * the project uses.
   */
  configOf(this: Pinned<Loader>, loaded: Pinned<Loaded>, path: Bytes): FileConfig {
    "use inline";
    const detected = this.detectFrameworks(loaded, dirname(path));
    return loaded.config.getWithFrameworks(this.linter.registry, path, detected);
  }

  /** True if the type-aware rules run on a file whose configuration is `config`, which comes from `loaded`. */
  withWantsTypes(this: Pinned<Loader>, loaded: Pinned<Loaded>, config: Pinned<ResolvedConfig>): boolean {
    // With no config file and no flag, the rules decide. A rule that only uses types when they're available isn't a
    // reason to type check.
    if (loaded.flavor === Flavor.BuiltIn && this.options.typeAware === null)
      return this.options.typeCheck || config.language.hasRuleThatRequiresTypes;
    // oxlint only reads `options` from the working directory's configuration.
    const rootWantsTypes = (): boolean | null => {
      const root: Pinned<Loaded> | null = orNull(() => this.forDirectory(this.cwd()), ThrownFatal);
      if (root === null) return null;
      const wantsTypes2 = root.wantsTypes;
      return wantsTypes2 !== null && root.flavor === Flavor.Oxlint && loaded.flavor === Flavor.Oxlint ? wantsTypes2 : null;
    };
    const typeAware = this.options.typeAware;
    let x: boolean | null;
    if (typeAware !== null) {
      x = typeAware;
    } else {
      if (this.wantsTypesAt[0] === undefined) {
        const turn = beginOnce(addressOfElement(this.wantsTypesAt, 0));
        try {
          if (this.wantsTypesAt[0] === undefined) {
            this.wantsTypesAt[0] = undefined as boolean | null | undefined;
            this.wantsTypesAt[0] = rootWantsTypes();
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      x = defined(this.wantsTypesAt[0]);
    }
    return x ?? loaded.wantsTypes ?? config.language.wantsTypes;
  }

  /** True if `.gitignore` applies to files that use `loaded`. */
  readsIgnoreFiles(this: Pinned<Loader>, loaded: Pinned<Loaded>): boolean {
    "use inline";
    return loaded.flavor === Flavor.Oxlint || ((loaded.flavor as Flavor) === Flavor.BuiltIn && this.options.ignore);
  }

  /** The directory that patterns are relative to in the file given by `--ignore-path` or bunfig.toml's `ignorePath`. */
  ignorePathBaseDirectory(this: Pinned<Loader>): Buf {
    "use inline";
    if (this.options.bunfigIgnoreFileName !== null) return this.bunfigBaseDirectory();
    return Buf.of(this.cwd());
  }

  /**
   * Same, given that file's path as `file`. A repository's `info/exclude` patterns are relative to the directory Git
   * uses for them.
   */
  ignoreFileBaseDirectory(this: Pinned<Loader>, file: Bytes | null): Buf {
    const buf = file !== null ? rootOfExcludeFile(file, this.cwd()) : null;
    return buf !== null ? buf.moved() : this.ignorePathBaseDirectory();
  }

  /**
   * The name of the ignore files that apply in every directory in addition to `.gitignore`. oxlint treats the value
   * of `--ignore-path` as such a name.
   */
  ignoreFileName(this: Pinned<Loader>, loaded: Pinned<Loaded>): Bytes | null {
    const name = this.options.ignorePath;
    if (!this.options.ignore) return null;
    if (name === null) return letters(".eslintignore");
    if (name === null) unreachable();
    return loaded.flavor === Flavor.Oxlint ? (this.options.bunfigIgnoreFileName ?? name).bytes() : null;
  }

  /**
   * True if a file passed as an argument is still skipped, as oxlint does: a pattern in `.eslintignore` or the
   * `--ignore-path` file matches it, or an `--ignore-pattern` does. `.gitignore` isn't consulted. `path` is the
   * file's path.
   */
  ignoresNamedFile(this: Pinned<Loader>, argument: Bytes, path: Bytes, loaded: Pinned<Loaded>): boolean {
    if (loaded.flavor !== Flavor.Oxlint) return false;
    const file = this.ignoreFileName(loaded);
    let isInFile: boolean;
    if (file !== null) {
      const start = pinned(this.ignorePathBaseDirectory());
      const file2 = pinned(fromNative(file));
      const resolved = pinned(resolve(start.bytes(), file2.bytes()));
      const text = caught((): Pinned<Buf> => namedPipesRead(this.options.pipes, resolved.bytes()), ThrownSysErrorError);
      if (!!(text instanceof ThrownSysErrorError)) {
        isInFile = false;
      } else {
        const root = rootOfExcludeFile(resolved.bytes(), this.cwd());
        if (root !== null) {
          isInFile = ignoresArgument(text.bytes(), resolved.bytes(), relative(root.bytes(), path).bytes());
        } else {
          // oxlint matches the argument as spelled. In a run from below bunfig.toml, it's respelled relative to
          // bunfig.toml's directory.
          if (isSame(start.bytes(), this.cwd())) isInFile = ignoresArgument(text.bytes(), file2.bytes(), argument);
          else isInFile = ignoresArgument(text.bytes(), file2.bytes(), relative(start.bytes(), path).bytes());
        }
      }
    } else {
      isInFile = false;
    }
    return isInFile || this.isIgnoredByFlags(path, loaded);
  }

  /** Same for the file name given for standard input, for which the ignore files aren't consulted. */
  isIgnoredByFlags(this: Pinned<Loader>, path: Bytes, loaded: Pinned<Loaded>): boolean {
    "use inline";
    return loaded.flavor === Flavor.Oxlint && this.options.ignore && isIgnored(this.flagIgnorePatterns(), path, false);
  }

  /** For oxlint, `--ignore-pattern` applies to the whole run, whichever configuration file is nearest. */
  flagIgnorePatterns(this: Pinned<Loader>): Pinned<Ignores> | null {
    let chain: Pinned<Ignores> | null = null;
    const parts = this.ignorePatterns();
    for (const [start, patterns] of [parts[0], parts[1]] as const) {
      const rules = pinned(IgnoreRules.new(OXC_OPTIONS));
      for (const pattern of patterns) {
        const line = pattern.bytes();
        rules.addLine(line);
      }
      chain = withRules(chain, start.bytes(), rules, true, false);
    }
    return chain;
  }

  /**
   * The ignore files that apply in `directory`, where a search starts. `null` if oxlint doesn't search it because
   * Git's ignore files exclude it. `areAllInRepositories` is the run's `gitignore::areAllInRepositories`.
   */
  ignoreFilesAt(this: Pinned<Loader>, directory: Bytes, loaded: Pinned<Loaded>, areAllInRepositories: () => boolean): Files | null {
    if (!this.readsIgnoreFiles(loaded)) return Files.default();
    const isForOxc = loaded.flavor === Flavor.Oxlint;
    const gitIgnores2 = GitIgnores.forSearch(directory, isForOxc, areAllInRepositories);
    let gitIgnores: GitIgnores;
    if (gitIgnores2 !== null) {
      gitIgnores = gitIgnores2;
    } else {
      if (gitIgnores2 === null && isForOxc) return null;
      gitIgnores = GitIgnores.aboveAndIn(directory, true, isForOxc);
    }
    const path = this.ignoreFileName(loaded);
    const name: Pinned<Buf> | null = path !== null ? fromNative(path) : null;
    const pipes = this.options.pipes;
    let files: Files = Files.aboveAndIn(directory, name !== null ? name.bytes() : null, gitIgnores, pipes);
    if (!this.options.ignore) return files;
    if (loaded.flavor === Flavor.Oxlint) {
      // For oxlint, `--ignore-pattern` applies to the whole run, whichever configuration file is nearest.
      const parts = this.ignorePatterns();
      const all: Lasting<[Pinned<Buf>, Lasting<Pinned<Buf>[]>][]> = [parts[0], parts[1]];
      for (const [start, patterns] of all) {
        const chain = files.named;
        const rules = pinned(IgnoreRules.new(OXC_OPTIONS));
        for (const pattern of patterns) {
          const line = pattern.bytes();
          rules.addLine(line);
        }
        const next = withRules(chain, start.bytes(), rules, true, false);
        files = files.withNamed(next);
      }
    } else {
      const path = this.options.ignorePath;
      if (path !== null) {
        const path2 = pinned(resolve(this.cwd(), fromNative(path.bytes()).bytes()));
        const start = pinned(this.ignoreFileBaseDirectory(path2.bytes()));
        const text = caught((): Pinned<Buf> => namedPipesRead(pipes, path2.bytes()), ThrownSysErrorError);
        if (!(text instanceof ThrownSysErrorError)) {
          const next = withText(files.named, start.bytes(), text.bytes(), true);
          files = files.withNamed(next);
        }
      }
    }
    return files;
  }
}

function stringsOf(items: Lasting<Pinned<Buf>[]>): Json {
  const all = pinned(new Vec<Json>());
  all.reserve(items.length);
  for (const item of items) all.push({ kind: JsonKind.String, value: pinned(item.clone()) });
  return { kind: JsonKind.Array, value: all };
}

export function severityName(severity: Severity): Json {
  let buf: Pinned<Buf>;
  switch (severity) {
    case Severity.Off:
      buf = Buf.ofText("off");
      break;
    case Severity.Warn:
      buf = Buf.ofText("warn");
      break;
    default:
      buf = Buf.ofText("error");
      break;
  }
  return { kind: JsonKind.String, value: buf };
}

/** `normalizePackageName(name, "eslint-plugin")`, or `null` if that's the same name. */
export function pluginLonghand(name: Bytes): Pinned<Buf> | null {
  if (name.length >= 1 && name[0] === ch("@")) {
    const scoped = cut(name, 1);
    const slash = indexOfCharUsize(scoped, ch("/"));
    if (slash === null) return concat(name, letters("/eslint-plugin"));
    if (slash !== null && startsWithText(cut(scoped, slash + 1), "eslint-plugin")) return null;
    if (slash === null) unreachable();
    return concat(cut(name, 0, slash + 1 + 1), letters("eslint-plugin-"), cut(scoped, slash + 1));
  }
  if (startsWithText(name, "eslint-plugin-")) return null;
  return concat(letters("eslint-plugin-"), name);
}

/** True if an entry of `plugins` in bunfig.toml, or a `--plugin` value, is a path rather than a package name. */
function isPluginPath(specifier: Bytes): boolean {
  return startsWithText(specifier, ".") || isAbsolute(specifier);
}

/** `getShorthandName(name, "eslint-plugin")` */
export function pluginShorthand(name: Bytes): Buf {
  if (name.length >= 1 && name[0] === ch("@")) {
    const scoped = cut(name, 1);
    const slash = indexOfCharUsize(scoped, ch("/"));
    if (slash !== null) {
      const scope = cut(name, 0, slash + 1);
      const rest = cut(scoped, slash + 1);
      const prefix = stripPrefix(rest, "eslint-plugin");
      if (prefix !== null && prefix.length === 0) return Buf.of(scope);
      if (prefix !== null && prefix.length >= 1 && prefix[0] === ch("-")) {
        const rest = cut(prefix, 1);
        return concat(scope, letters("/"), rest);
      }
      return Buf.of(name);
    }
  }
  return Buf.of(stripPrefix(name, "eslint-plugin-") ?? name);
}

/** Globals from `[lint.globals]` and `--global a,b:true`. The flag wins. */
function globalsOf(options: Pinned<Options>): Json | null {
  const globals = pinned(vecOf<[Pinned<Buf>, Json]>(options.globals.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
  for (const name of options.global.all()) {
    const name2 = stripSuffix(name.bytes(), ":true");
    let name3: Bytes;
    let value: Bytes;
    if (name2 !== null) {
      name3 = name2;
      value = letters("writable");
    } else {
      name3 = name.bytes();
      value = letters("readonly");
    }
    const name22 = name3;
    globals.retain(it => !isSame(it[0].bytes(), name22));
    globals.push([Buf.of(name22), { kind: JsonKind.String, value: pinned(Buf.of(value)) }]);
  }
  return globals.length !== 0 ? { kind: JsonKind.Object, value: globals } : null;
}

/**
 * Rule settings from oxlint's `-A`, `-W` and `-D` (when they name a rule), then from ESLint's `--rule`. The oxlint
 * flags only set a severity, so the rule keeps whatever options it has.
 */
function rulesOf(options: Pinned<Options>, cwd: Bytes): Vec<[Pinned<Buf>, Json]> {
  const all = options.filters.all();
  const rules = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of all) {
    if (!!isCategory(item[1].bytes())) continue;
    const [severity, rule] = item;
    merge(rules, vecOf([[rule.clone(), severityName(severity)]]));
  }
  merge(rules, options.rebaseRulePaths(options.rule.all(), options.bunfigRules.all(), false, cwd));
  return rules.moved();
}

/** `wildcards` as the value of `native::WILDCARDS`. */
function wildcardsOf(wildcards: Lasting<Wildcard[]>): Json {
  return {
    kind: JsonKind.Array,
    value: mappedList<Wildcard, Json>(wildcards, item => ({ kind: JsonKind.String, value: pinned(item.id.clone()) })),
  };
}

/** The config format to write an override in. */
const enum Shape {
  /** An object in an `eslint.config.js`. */
  Flat,
  /** The same, in Bun's built-in config. It can have `native::WILDCARDS`. */
  Native,
  /** An entry of `overrides` in an `.oxlintrc.json`. */
  Oxlint,
  /** The same in an `.eslintrc.json`. */
  Legacy,
}

/** oxlint's `validateConfigExtends`: a config exported by a program can only extend objects it imported, not files. */
function checkProgramExtends(config: Json): void {
  const extends_ = jsonGet(config, letters("extends"));
  if (extends_ === null) return;
  const items = jsonAsArray(extends_);
  if (items === null) {
    const error = pinned(new Buf());
    for (const item of [letters("`extends` must be an array of config objects"), NO_PATHS] as const) error.add(item);
    throw new ThrownVecU8(error);
  }
  for (let index = 0; index < items.length; index++) {
    const json = items[index];
    if (jsonAsObject(json) === null) {
      const index2 = String(index);
      throw new ThrownVecU8(concat(letters("`extends["), bytesNear(index2), letters("]` must be a config object"), NO_PATHS));
    }
    if (isSafeToRecurse(init())) checkProgramExtends(json);
  }
}

const NO_PATHS: Bytes = bytesOf(" (strings/paths are not supported).");

/** `preprocessConfig` under `--no-ignore`: an object that only has `ignores` loses them. */
function withoutGlobalIgnores(json: Json): Json {
  if (json.kind === JsonKind.Array) {
    const items = json.value;
    if (isSafeToRecurse(init())) {
      const all = items.drainFrom(0);
      const vec = pinned(new Vec<Json>());
      vec.reserve(all.length);
      for (const item of all) vec.push(withoutGlobalIgnores(item));
      return { kind: JsonKind.Array, value: vec };
    }
  }
  if (json.kind === JsonKind.Object) {
    const entries = json.value;
    let holds = entries.all().some(x => {
      const key = x[0].bytes();
      return isText(key, "ignores") || isText(key, "$ignorePatterns") || isText(key, "$gitignoreLines");
    });
    if (holds) {
      const bufs = entries.all();
      let count = 0;
      for (const buf of bufs) {
        const key = buf[0].bytes();
        if (!!(isText(key, "name") || isText(key, "basePath"))) continue;
        count++;
      }
      holds = count === 1;
    }
    if (holds) {
      entries.retain(it => {
        const key = it[0].bytes();
        return !(isText(key, "ignores") || isText(key, "$ignorePatterns") || isText(key, "$gitignoreLines"));
      });
    }
    return json;
  }
  return json;
}

/** oxlint's rule categories, except `nursery`. */
export const CATEGORIES: Lasting<Bytes[]> = [
  letters("correctness"),
  letters("suspicious"),
  letters("pedantic"),
  letters("perf"),
  letters("style"),
  letters("restriction"),
];

/** True if oxlint's `-A`, `-W` and `-D` treat `name` as something other than a rule. */
export function isCategory(name: Bytes): boolean {
  return (
    isSame(name, CATEGORIES[0]) ||
    isSame(name, CATEGORIES[1]) ||
    isSame(name, CATEGORIES[2]) ||
    isSame(name, CATEGORIES[3]) ||
    isSame(name, CATEGORIES[4]) ||
    isSame(name, CATEGORIES[5]) ||
    isText(name, "all") ||
    isText(name, "nursery")
  );
}

/**
 * Collects the `rules` of every file that `json` extends. oxlint keeps the first setting it finds for a rule, and it
 * looks at the last entry of `extends` first, so that's the order here.
 */
function extendedRules(
  json: Json,
  directory: Bytes,
  load: (a: Bytes, b: Bytes) => Json | null,
  into: Pinned<Vec<[Pinned<Buf>, Json]>>,
): void {
  if (!isSafeToRecurse(init())) return;
  const one = jsonGet(json, letters("extends"));
  const extends_: Lasting<Json[]> = one !== null && one.kind === JsonKind.Array ? one.value.all() : one !== null ? [one] : [];
  for (let i = extends_.length - 1; i >= 0; i--) {
    const extended = extends_[i];
    const name = jsonAsStr(extended);
    let file: Cow<Json, Json>;
    let directory2: Pinned<Buf>;
    if (name === null) {
      // An `oxlint.config.ts` extends objects it has imported.
      file = { kind: CowKind.Borrowed, value: extended };
      directory2 = Buf.of(directory);
    } else {
      const name2 = pinned(portable(directory, name));
      const file2 = load(directory, name2.bytes());
      if (file2 === null) continue;
      const path = pinned(resolve(directory, name2.bytes()));
      file = { kind: CowKind.Owned, value: file2 };
      directory2 = Buf.of(dirname(path.bytes()));
    }
    const json = jsonGet(cowDeref2(file), letters("rules"));
    const rules = json !== null ? jsonAsObject(json) : null;
    const all: Lasting<[Pinned<Buf>, Json][]> = rules !== null ? rules : [];
    for (const item of all) into.push([item[0].clone(), jsonClone(item[1])]);
    extendedRules(cowDeref2(file), directory2.bytes(), load, into);
  }
}

/** True if `id` in an `.oxlintrc.json` refers to a JavaScript plugin's rule. `-A`, `-W` and `-D` never change those. */
function isFromJsPlugin(id: Bytes): boolean {
  const prefix = parseRuleId(id)[0];
  return prefix.length !== 0 && pluginFromOxlintPrefix(cowDeref_U8s(canonicalOxlintPlugin(prefix))) === null;
}

/**
 * Applies oxlint's `-A`, `-W` and `-D` in order. They apply after the `rules` of the file and of the files it extends
 * (`inherited`, from `extendedRules`), and before its `overrides`. A category covers all of its rules, including
 * those listed in `rules`.
 */
function applyFilters(
  entries: Pinned<Vec<[Pinned<Buf>, Json]>>,
  filters: Lasting<[Severity, Pinned<Buf>][]>,
  inherited: Lasting<[Pinned<Buf>, Json][]>,
): void {
  const entriesFileCategories = entries.all().find(item => isText(item[0].bytes(), "categories")) ?? null;
  const fileCategories: Json =
    entriesFileCategories !== null ? jsonClone(entriesFileCategories[1]) : { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  if (filters.length !== 0) entries.push([Buf.ofText("$categoriesOfTheFile"), fileCategories]);
  // oxlint merges the files first, so a flag changes an inherited rule like one of the file's own, and the options
  // stay. It merges by the names as they're written, so each alias of a rule is copied. An alias that stayed behind
  // would keep its severity, and could be the one that wins.
  const own = applyFiltersSection(entries, letters("rules"));
  if (own !== null && inherited.length !== 0) {
    const bufs = own.all();
    const set = pinned(HashSet.default2<[Pinned<Buf>, Bytes], typeof OfBufAndBytes>(OfBufAndBytes));
    for (const buf of bufs) {
      const value = oxlintWrittenName(buf[0].bytes());
      set.insert(value);
    }
    const missing = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of inherited) {
      if (!set.insert(oxlintWrittenName(item[0].bytes()))) continue;
      missing.push([item[0].clone(), jsonClone(item[1])]);
    }
    own.add(missing.all());
  }
  for (const [severity, name] of filters) {
    if (isText(name.bytes(), "all")) {
      if (severity === Severity.Off) {
        const own = applyFiltersSection(entries, letters("rules"));
        if (own !== null) {
          // Dropping an inherited rule here would bring back what the extended file says about it.
          own.retain(it => {
            let holds = isFromJsPlugin(it[0].bytes());
            if (!holds) {
              const rules = inherited;
              const key = oxlintRuleKey(it[0].bytes()).bytes();
              holds = rules.some(x => {
                const buffer = pinned(oxlintRuleKey(x[0].bytes()));
                return isSame(buffer.bytes(), key);
              });
            }
            return holds;
          });
          put(own, NOTHING, Severity.Off, it => !isFromJsPlugin(it));
        }
      }
      for (const item of CATEGORIES) putCategory(entries, item, severity);
    } else {
      const wanted = name.bytes();
      if (
        isSame(wanted, CATEGORIES[0]) ||
        isSame(wanted, CATEGORIES[1]) ||
        isSame(wanted, CATEGORIES[2]) ||
        isSame(wanted, CATEGORIES[3]) ||
        isSame(wanted, CATEGORIES[4]) ||
        isSame(wanted, CATEGORIES[5]) ||
        isText(name.bytes(), "nursery")
      ) {
        putCategory(entries, name.bytes(), severity);
      } else if (!isFromJsPlugin(name.bytes())) {
        for (const key of oxlintFilterKeys(name.bytes()).all()) {
          put(applyFiltersSection(entries, letters("rules")), key.bytes(), severity, it => {
            const buffer = pinned(oxlintRuleKey(it));
            return isSame(buffer.bytes(), key.bytes());
          });
        }
      }
    }
  }
}

/** The file's `name` object, created if it's missing. */
function applyFiltersSection(entries: Pinned<Vec<[Pinned<Buf>, Json]>>, name: Bytes): Pinned<Vec<[Pinned<Buf>, Json]>> | null {
  if (!entries.all().some(item => isSame(item[0].bytes(), name) && item[1].kind === JsonKind.Object)) {
    entries.retain(it => !isSame(it[0].bytes(), name));
    entries.push([Buf.of(name), { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() }]);
  }
  const bufs = entries.all();
  let buf: Aim<[Pinned<Buf>, Json]> | null = null;
  for (let i = 0; i < bufs.length; i++) {
    if (isSame(bufs[i][0].bytes(), name)) {
      buf = oneOf<[Pinned<Buf>, Json]>(bufs, i);
      break;
    }
  }
  if (buf !== null && aimed<[Pinned<Buf>, Json]>(buf)[1].kind === JsonKind.Object) {
    const section = getValueOfJson_2(aimed<[Pinned<Buf>, Json]>(buf)[1]);
    return section;
  }
  return null;
}

/**
 * Sets the severity of the entries that `isTarget` matches, and adds an entry for `key` if there are none.
 * Options are kept unless the rule is turned off. oxlint drops the rule in that case, so `-A eqeqeq -D eqeqeq`
 * ends up with the default options.
 */
function put(section: Pinned<Vec<[Pinned<Buf>, Json]>> | null, key: Bytes, severity: Severity, isTarget: (a: Bytes) => boolean): void {
  if (section === null) return;
  let isFound: boolean = false;
  const all = section.all();
  for (let i = 0; i < all.length; i++) {
    if (!isTarget(all[i][0].bytes())) continue;
    isFound = true;
    const value = all[i][1];
    if (value.kind === JsonKind.Array && value.value.length !== 0 && severity !== Severity.Off) {
      value.value.room[0] = severityName(severity);
    } else {
      all[i] = [all[i][0], severityName(severity)];
    }
  }
  if (!isFound && key.length !== 0) section.push([Buf.of(key), severityName(severity)]);
}

function putCategory(entries: Pinned<Vec<[Pinned<Buf>, Json]>>, category: Bytes, severity: Severity): void {
  put(applyFiltersSection(entries, letters("categories")), category, severity, it => isSame(it, category));
  put(applyFiltersSection(entries, letters("rules")), NOTHING, severity, it => {
    const oxlintCategory = oxlintCategoryOfKey(oxlintRuleKey(it).bytes());
    return oxlintCategory !== null && isText(category, oxlintCategory);
  });
}
