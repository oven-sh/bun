"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, trimAscii } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isSame,
  isText,
  kept,
  lower,
  startsWith,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../../rust/core.ts";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import { parseU32 } from "../../../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { type Aim, type One, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { floatIn, mappedBytes } from "../../../../rust/rare.ts";
import { Records, roomyRecords } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { contains, containsChar, immutableLastIndexOfChar, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Severity } from "../../context.ts";
import { type Plugin as JsPluginRulesPlugin, type RulesRule, SchemaKind } from "../../js-plugin/rules.ts";
import { parse } from "../../json.ts";
import { globalFromConfigValue } from "../../language.ts";
import { ALL, RECOMMENDED, RULES, hasEnvironment, hasRule, schemaOf as configEslint8SchemaOf } from "./eslint8.ts";
import { ConfigError, type Reader, ThrownFlatConfigError, settingsHaveUnknownResolver } from "./flat.ts";
import { IgnoreLines } from "./ignore-lines.ts";
import { ConfigObject } from "./index.ts";
import { RuleSetting, deepMergeInto } from "./merge.ts";
import { find } from "./presets.ts";
import { stringsOf } from "./rc.ts";
import { IS_NOT_A } from "../literals.ts";
import { writeJsString, writeJson } from "../message.ts";
import { type Registry, parseRuleId } from "../registry.ts";
import { findJsRule, severityOf as linterResolvedSeverityOf } from "../resolved.ts";
import { schemaOf as linterSchemaSchemaOf, validateAsEslint8, validateById } from "../schema/index.ts";
import { Style, dirname, isAbsoluteAs, portable, relativeToBase, resolve as lintPathsResolve } from "../../paths.ts";
import { type Plugin as LintRulePlugin, pluginFromPrefix, pluginIsAlwaysAvailable, pluginReplacesPackage } from "../../rule.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import {
  type Json,
  JsonKind,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
  jsonGet,
  jsonIntoArray,
  jsonIsTruthy,
} from "../../../sema/json.ts";

const IS_INSTALLED_BUN: Bytes = letters(
  " is installed. bun lint runs version 8 of its rules, with the default options of the installed version.",
);

const IS_INVALID_SYNTAX: Bytes = letters(
  '" is invalid syntax for a config specifier.\n\n* If your intention is to extend from a configuration exported from the plugin, add the configuration name after a slash: e.g. "',
);

const TO_EXTEND_FROM: Bytes = letters('" to extend from. Please check that the name of the config is correct.\n\nThe config "');
const WAS_NOT_FOUND: Bytes = letters('" was not found when loaded as a Node module from the directory "');

const BECAUSE_THERE_IS: Bytes = letters(
  '". because there is whitespace in the name. Please check your configuration and remove all whitespace from the plugin name.',
);

const IT_S_LIKELY: Bytes = letters("\".)\n\nIt's likely that the plugin isn't installed correctly.\n\nThe plugin \"");
const HAS_NO_EFFECT: Bytes = letters("' has no effect because you have 'noInlineConfig' setting in your config");

const MYCONFIG_IF_THIS: Bytes = letters(
  '/myConfig".\n* If this is the name of a shareable config instead of a plugin, remove the "plugin:" prefix: i.e. "',
);

const SEVERITY_SHOULD_BE: Bytes = letters("\tSeverity should be one of the following: 0 = off, 1 = warn, 2 = error (you passed '");
const ECMAVERSION_MUST_BE: Bytes = letters('ecmaVersion must be a number or "latest". Received value of type ');
const INVALID_OVERRIDE_PATTERN: Bytes = letters("Invalid override pattern (expected relative path not containing '..'): ");

/** The type that a config property must have. */
const enum Expected {
  Boolean,
  String,
  StringOrNull,
  Object,
  Array,
  Strings,
  /** `files` */
  StringsRequired,
  Overrides,
}

/** `baseConfigProperties`, in the order Ajv checks them. */
const PROPERTIES: Lasting<[Bytes, Expected][]> = [
  [letters("$schema"), Expected.String],
  [letters("env"), Expected.Object],
  [letters("extends"), Expected.Strings],
  [letters("globals"), Expected.Object],
  [letters("overrides"), Expected.Overrides],
  [letters("parser"), Expected.StringOrNull],
  [letters("parserOptions"), Expected.Object],
  [letters("plugins"), Expected.Array],
  [letters("processor"), Expected.String],
  [letters("rules"), Expected.Object],
  [letters("settings"), Expected.Object],
  [letters("noInlineConfig"), Expected.Boolean],
  [letters("reportUnusedDisableDirectives"), Expected.Boolean],
  [letters("ecmaFeatures"), Expected.Object],
];

const ESLINTRC_PROPERTIES_AT_HAND: Inline<Lasting<[Bytes, Expected][]>, 14> = PROPERTIES.slice();

/** `IgnorePattern`'s `DotPatterns`. ESLint treats these as `.gitignore` lines. */
const DOT_PATTERNS: [Bytes, Bytes, Bytes] = [letters(".*"), letters("!.eslintrc.*"), letters("!../")];

const IGNORES_TABLE: Lasting<Bytes[]> = [DOT_PATTERNS[0], DOT_PATTERNS[1], DOT_PATTERNS[2]];

/** A config file, or something treated as one: `.eslintignore`, the command line. */
export class LegacyFile implements Value {
  constructor(
    /** Absolute. The names in it are resolved from here. */
    readonly path: Inline<Pinned<Buf>>,
    /** Its name in messages. */
    readonly name: Inline<Pinned<Buf>>,
    /** The absolute path that its patterns are relative to. */
    readonly basePath: Inline<Pinned<Buf>>,
    public json: Json,
  ) {}

  moved(): LegacyFile {
    return new LegacyFile(this.path.moved(), this.name.moved(), this.basePath.moved(), this.json);
  }

  become(this: Pinned<LegacyFile>, other: LegacyFile): void {
    this.path.become(other.path);
    this.name.become(other.name);
    this.basePath.become(other.basePath);
    this.json = other.json;
  }
}

/** The kinds of external things a file can refer to. */
export const enum LegacyKind {
  /** An `extends` entry. The loader returns `{ "path", "config" }`. */
  Config,
  /**
   * An entry of `plugins`, or of `extends` after `plugin:`. The name is the long form: `eslint-plugin-a`. The loader
   * returns `{ "path", "name", "configs", "environments", "processors", "location" }`, where `name` is its value in
   * a flat config's `plugins`, `processors` holds the processors' names, and `location` is its `$jsPlugins` entry. A
   * built-in plugin only has `name`.
   */
  Plugin,
  /**
   * `parser`. The loader returns `{ "name", "path", "location" }`: its `languageOptions.parser` value, its file, and
   * its `$parser` entry. A parser that Bun replaces has no `location`.
   */
  Parser,
}

/** Why something a file refers to can't be used. */
export class LegacyFailure implements Value {
  constructor(
    /**
     * `error.message`. For a config that was found but can't be read, it includes `Cannot read config file: ` and the
     * path.
     */
    readonly message: Pinned<Buf>,
    /** Nothing was found under that name: `MODULE_NOT_FOUND` for the module itself, not for something it requires. */
    readonly isMissing: boolean,
  ) {}
}

/** The options that don't depend on the files. */
export class LegacyOptions implements Value {
  constructor(
    /** A directory that contains all the files. */
    public root: Bytes,
    readonly cwd: Bytes,
    /** False with `--no-ignore`. Otherwise `ignorePatterns` apply. */
    readonly ignore: boolean,
    /** `--ext`: which files in a directory are linted. */
    readonly extensions: Lasting<Pinned<Buf>[]> | null,
    /**
     * `--rulesdir`, in the form of a plugin's `$jsPlugins` entry, for rules without a prefix. ESLint searches them
     * before its own rules. Its `rules` has their names as keys.
     */
    readonly rules: Json | null,
    /** `--resolve-plugins-relative-to`, absolute. Here it's only used in messages. */
    readonly pluginsFrom: Bytes | null,
    /** How many leading files are the directories' config files. A config that one of them extends can have `root` too. */
    readonly cascade: usize,
    /** The plugins listed in bunfig.toml's `plugins`. ESLint 8 has no syntax for a path or for a different prefix. */
    readonly named: Lasting<[Pinned<JsPluginRulesPlugin>, Json][]>,
  ) {}
}

/** `DefaultPatterns` */
export const DEFAULT_PATTERNS: [Bytes] = [letters("/**/node_modules/*")];

/** The name of the element built from the command-line flags. */
const COMMAND_LINE: Bytes = bytesOf("CLIOptions");

export function eslintrcObject(entries: Pinned<Vec<[Bytes, Json]>>): Json {
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.of(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

export function eslintrcText(text: Bytes): Json {
  return { kind: JsonKind.String, value: pinned(Buf.of(text)) };
}

function put(json: Ref<Json>, key: Bytes, value: Json): void {
  if (json.value.kind !== JsonKind.Object) json.value = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } as Json;
  const x = json.value;
  if (x.kind === JsonKind.Object) {
    const entries = x.value;
    const all = entries.all();
    let entry: Aim<[Pinned<Buf>, Json]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].bytes(), key)) {
        entry = oneOf(all, i);
        break;
      }
    }
    if (entry !== null) {
      aim<[Pinned<Buf>, Json]>(entry, [aimed<[Pinned<Buf>, Json]>(entry)[0], value]);
      return;
    }
    entries.push([Buf.of(key), value]);
  }
}

/** Removes `key` from `json` and returns its value. */
function take(json: Ref<Json>, key: Bytes): Json | null {
  const x = json.value;
  if (x.kind !== JsonKind.Object) return null;
  const entries = x.value;
  const all = entries.all();
  const at = positionFrom(0, all.length, i => isSame(all[i][0].bytes(), key));
  if (at === null) return null;
  return entries.remove(at)[1];
}

/** Default rule options in ESLint 8 that have since changed. */
const ESLINT_8_DEFAULTS: Bytes = bytesOf(
  '{\n    "no-constant-condition": [{ "checkLoops": true }],\n    "no-implicit-coercion": [{ "allow": ["- -", "-"] }],\n    "no-inner-declarations": ["functions", { "blockScopedFunctions": "disallow" }],\n    "no-shadow-restricted-names": [{ "reportGlobalThis": false }],\n    "no-unused-vars": [{ "caughtErrors": "none" }],\n    "no-useless-computed-key": [{ "enforceForClassMembers": false }]\n}',
);

export function eslint8Defaults(): Json {
  "use inline";
  return parse(ESLINT_8_DEFAULTS) ?? { kind: JsonKind.Null };
}

/**
 * The same for typescript-eslint's rules, which Bun implements as of version 8, keyed by the installed major version:
 * up to 5, or 6 and 7, which share the same defaults.
 */
const TYPESCRIPT_ESLINT_DEFAULTS: Bytes = bytesOf(
  '{\n    "5": {\n        "no-floating-promises": [{ "checkThenables": true }],\n        "no-shadow": [{ "hoist": "functions" }],\n        "no-unused-vars": [{ "caughtErrors": "none" }],\n        "prefer-nullish-coalescing": [{ "ignoreMixedLogicalExpressions": true, "ignoreTernaryTests": true }],\n        "require-array-sort-compare": [{ "ignoreStringArrays": false }],\n        "restrict-plus-operands": [{\n            "allowAny": false,\n            "allowBoolean": false,\n            "allowNullish": false,\n            "allowNumberAndString": false,\n            "allowRegExp": false,\n            "skipCompoundAssignments": true\n        }],\n        "restrict-template-expressions": [{\n            "allow": [],\n            "allowAny": false,\n            "allowBoolean": false,\n            "allowNullish": false,\n            "allowRegExp": false\n        }],\n        "strict-boolean-expressions": [{ "allowNullableEnum": true }]\n    },\n    "6": {\n        "no-floating-promises": [{ "checkThenables": true }],\n        "no-shadow": [{ "hoist": "functions" }],\n        "no-unused-vars": [{ "caughtErrors": "none" }],\n        "only-throw-error": [{ "allowRethrowing": false }],\n        "prefer-nullish-coalescing": [{ "ignoreConditionalTests": false }],\n        "restrict-template-expressions": [{ "allow": [] }]\n    }\n}',
);

/**
 * Rewrites `setting`, the setting for the rule `id`, for typescript-eslint 8 if it uses an option that only version
 * `major` and earlier accept.
 */
function migrateSettingToV8(major: u32, id: Bytes, setting: Ref<Json>): void {
  const x = setting.value;
  if (x.kind !== JsonKind.Array) return;
  const setting2 = x.value;
  const x2 = 1 < setting2.length ? setting2.room[1] : null;
  if (!(x2 !== null && x2.kind === JsonKind.Object)) return;
  const options = x2.value;
  if (isText(id, "@typescript-eslint/restrict-plus-operands") && major <= 5) {
    const all = options.all();
    for (let i = 0; i < all.length; i++) {
      const key = all[i][0];
      const x = all[i][1];
      if (x.kind === JsonKind.Bool) {
        let checks = x.value;
        if (isText(key.bytes(), "checkCompoundAssignments")) {
          key.become(Buf.ofText("skipCompoundAssignments"));
          checks = !checks;
          all[i] = [all[i][0], { kind: JsonKind.Bool, value: checks }];
        }
      }
    }
    return;
  }
  if (isText(id, "@typescript-eslint/explicit-module-boundary-types") && major <= 5) {
    // The rule ignores this option.
    options.retain(it => {
      return !isText(it[0].bytes(), "shouldTrackReferences") || it[1].kind !== JsonKind.Bool;
    });
    return;
  }
  if (isText(id, "@typescript-eslint/no-empty-object-type")) {
    // The rule only checks whether it's "always".
    const all = options.all();
    for (let i = 0; i < all.length; i++) {
      const key = all[i][0];
      if (isText(key.bytes(), "allowObjectTypes") && jsonEq(all[i][1], eslintrcText(letters("in-type-alias-with-name"))))
        all[i] = [all[i][0], eslintrcText(letters("never"))];
    }
  }
}

/** A setting that turns a rule off but carries `options`. A later setting that's only a severity keeps them. */
export function offWith(options: Json): Json {
  const array = jsonAsArray(options);
  const all: Lasting<Json[]> = array !== null ? array : [];
  const jsons: Lasting<Json[]> = [eslintrcText(letters("off"))];
  const vec = pinned(new Vec<Json>());
  vec.add(jsons);
  for (const item of all) vec.push(jsonClone(item));
  return { kind: JsonKind.Array, value: vec };
}

/** `option`, filled in with the keys of `default` that it doesn't set. Lists are merged. */
function withDefault(default_: Json, option: Json): Json {
  if (default_.kind === JsonKind.Object && option.kind === JsonKind.Object) {
    const default2 = default_.value;
    const option2 = option.value;
    const merged = pinned(vecOf<[Pinned<Buf>, Json]>(option2.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
    const all = default2.all();
    for (const [key, value] of all) {
      const bufs = merged.all();
      let existing: Aim<[Pinned<Buf>, Json]> | null = null;
      for (let i = 0; i < bufs.length; i++) {
        if (isSame(bufs[i][0].bytes(), key.bytes())) {
          existing = oneOf<[Pinned<Buf>, Json]>(bufs, i);
          break;
        }
      }
      if (existing !== null) {
        const next = withDefault(value, aimed<[Pinned<Buf>, Json]>(existing)[1]);
        aim<[Pinned<Buf>, Json]>(existing, [aimed<[Pinned<Buf>, Json]>(existing)[0], next]);
      } else {
        merged.push([key.clone(), jsonClone(value)]);
      }
    }
    return { kind: JsonKind.Object, value: merged };
  }
  if (default_.kind === JsonKind.Array && option.kind === JsonKind.Array) {
    const default2 = default_.value;
    const option2 = option.value;
    const all = default2.all();
    const jsons = option2.all();
    const vec = pinned(new Vec<Json>());
    for (const json of jsons) vec.push(jsonClone(json));
    for (const item of all) {
      if (!!option2.all().some(other => jsonEq(other, item))) continue;
      vec.push(jsonClone(item));
    }
    return { kind: JsonKind.Array, value: vec };
  }
  return jsonClone(option);
}

/**
 * The options that make today's rule `id` behave like ESLint 8's rule with `options`, which aren't empty. `defaults`
 * is `Legacy.defaults`.
 */
function migrateOptions(defaults: Json, id: Bytes, options: Lasting<Json[]>): Vec<Json> {
  const json = jsonGet(defaults, id);
  const defaults2 = json !== null ? jsonAsArray(json) : null;
  if (defaults2 === null) return vecOf<Json>(options.map(x => jsonClone(x)));
  const end = Math.max(defaults2.length, options.length);
  const all = pinned(new Vec<Json>());
  for (let item = 0; item < end; item++) {
    const default_ = item < defaults2.length ? defaults2[item] : null;
    const f = (at: usize): Json | null => {
      if (at >= options.length) return null;
      const vars = options[at];
      if ((isText(id, "no-unused-vars") || isText(id, "@typescript-eslint/no-unused-vars")) && vars.kind === JsonKind.String)
        return eslintrcObject(vecOf<[Bytes, Json]>([[letters("vars"), jsonClone(vars)]]));
      return jsonClone(vars);
    };
    const option = f(item);
    const json =
      default_ !== null && option !== null ? withDefault(default_, option) : (option ?? (default_ !== null ? jsonClone(default_) : null));
    if (json === null) continue;
    all.push(json);
  }
  return all.moved();
}

/** An environment's `parserOptions.ecmaVersion`. */
function environmentEcmaVersion(name: Bytes): number | null {
  let year: u32;
  if (isText(name, "es6")) {
    year = 2015;
  } else {
    const rest = stripPrefix(name, "es");
    if (rest === null) return null;
    if (!isUtf8(rest)) return null;
    const u322 = parseU32(latin1(rest), 10);
    if (u322 === null) return null;
    year = u322;
  }
  return year >= 2015 && year <= 2024 ? (((year - 2009) >>> 0) as number) : null;
}

/** `naming.normalizePackageName(name, prefix)` */
function normalizePackageName(name: Bytes, prefix: Bytes): Buf {
  const name2 = pinned(replaceOwned(name, letters("\\"), letters("/")));
  const dashed = pinned(concat(prefix, letters("-")));
  if (name2.length >= 1 && name2.room[0] === ch("@")) {
    const scoped = cut(name2.room, 1, name2.length);
    // `@scope` and `@scope/`, `@scope/prefix`, `@scope/name`
    const slash = indexOfCharUsize(scoped, ch("/"));
    let changed: Pinned<Buf> | null;
    if (scoped.length === 0 || startsWithText(scoped, "/")) {
      // No scope.
      changed = null;
    } else if (slash === null) {
      changed = concat(name2.bytes(), letters("/"), prefix);
    } else if (slash !== null && slash + 1 === scoped.length) {
      changed = concat(name2.bytes(), prefix);
    } else {
      if (slash === null) unreachable();
      const scope = cut(name2.room, 0, slash + 2);
      const rest = cut(scoped, slash + 1);
      const first = split(rest, letters("/")).next() ?? NOTHING;
      const isLong = isSame(first, prefix) || startsWith(rest, dashed.bytes());
      changed = !isLong ? concat(scope, dashed.bytes(), rest) : null;
    }
    return (changed ?? name2).moved();
  }
  if (startsWith(name2.bytes(), dashed.bytes())) return name2.moved();
  return concat(dashed.bytes(), name2.bytes());
}

/** `naming.getShorthandName(name, prefix)` */
function shorthandName(name: Bytes, prefix: Bytes): Buf {
  const dashed = pinned(concat(prefix, letters("-")));
  if (name.length >= 1 && name[0] === ch("@")) {
    const scoped = cut(name, 1);
    const slash = indexOfCharUsize(scoped, ch("/"));
    if (slash !== null && slash > 0) {
      const scope = cut(name, 0, slash + 1);
      const rest = cut(scoped, slash + 1);
      if (isSame(rest, prefix)) return Buf.of(scope);
      const short = stripPrefixBytes(rest, dashed.bytes());
      if (short !== null && short.length !== 0) return concat(scope, letters("/"), short);
      return Buf.of(name);
    }
  }
  return Buf.of(stripPrefixBytes(name, dashed.bytes()) ?? name);
}

/** `isFilePath` */
function isFilePath(name: Bytes): boolean {
  return (
    (name.length >= 2 && name[0] === ch(".") && (name[1] === ch("/") || name[1] === ch("\\"))) ||
    (name.length >= 3 && name[0] === ch(".") && name[1] === ch(".") && (name[2] === ch("/") || name[2] === ch("\\"))) ||
    isAbsoluteAs(Style.Windows, name)
  );
}

/** An ESLint error. What `_loadExtends` adds to the message of an error with a `messageTemplate` isn't printed. */
class Thrown implements Value {
  constructor(
    readonly message: Pinned<Buf>,
    readonly hasTemplate: boolean,
  ) {}
}

/** `messages/extend-config-missing.js` */
function configMissing(name: Bytes, importer: Bytes): ConfigError {
  "use inline";
  return ConfigError.new([
    letters("ESLint couldn't find the config \""),
    name,
    TO_EXTEND_FROM,
    name,
    letters('" was referenced from the config file in "'),
    importer,
    letters('".'),
  ]);
}

/** `messages/plugin-invalid.js` */
function pluginInvalid(name: Bytes, importer: Bytes): ConfigError {
  const withoutPrefix = stripPrefix(name, "plugin:") ?? name;
  return ConfigError.new([
    letters('"'),
    name,
    IS_INVALID_SYNTAX,
    name,
    MYCONFIG_IF_THIS,
    withoutPrefix,
    letters('".\n\n"'),
    name,
    letters('" was referenced from the config file in "'),
    importer,
    letters('".'),
  ]);
}

/** `messages/plugin-missing.js` */
function pluginMissing(request: Bytes, from: Bytes, importer: Bytes): Buf {
  "use inline";
  return concat(
    letters("ESLint couldn't find the plugin \""),
    request,
    letters('".\n\n(The package "'),
    request,
    WAS_NOT_FOUND,
    from,
    IT_S_LIKELY,
    request,
    letters('" was referenced from the config file in "'),
    importer,
    letters('".'),
  );
}

/** `messages/whitespace-found.js` */
function whitespaceFound(request: Bytes): Buf {
  "use inline";
  return concat(letters("ESLint couldn't find the plugin \""), request, BECAUSE_THERE_IS);
}

/** `messages/plugin-conflict.js`. Each entry is the plugin's file and the name of the element that has it. */
function pluginConflict(id: Bytes, plugins: [[Bytes, Bytes], [Bytes, Bytes]]): Buf {
  const message = pinned(concat(letters("ESLint couldn't determine the plugin \""), id, letters('" uniquely.\n')));
  for (const [file, importer] of [plugins[0], plugins[1]] as const) {
    message.add(concat(letters("\n- "), file, letters(' (loaded in "'), importer, letters('")')).bytes());
  }
  message.addText('\n\nPlease remove the "plugins" setting from either config or remove either plugin installation.');
  return message.moved();
}

/** `JSON.stringify(value)`. A function has no JSON form. */
function printed(value: Json): Buf {
  "use inline";
  if (jsonGet(value, letters("$unserializable")) !== null) return Buf.ofText("undefined");
  const text = pinned(new Buf());
  writeJson(text, value);
  return text.moved();
}

/** `util.inspect(value)` with `"` instead of `'`, on one line. */
function inspect(value: Json, depth: usize, out: Pinned<Buf>): void {
  switch (value.kind) {
    case JsonKind.String: {
      const value2 = value.value;
      out.add(concat(letters('"'), value2.bytes(), letters('"')).bytes());
      return;
    }
    case JsonKind.Array: {
      if (value.value.length === 0) {
        out.addShort(0x5d5bn, 2);
        return;
      }
      if (depth > 2) {
        out.addShort(0x5d79617272415bn, 7);
        return;
      }
      const all = value.value.all();
      for (let at = 0; at < all.length; at++) {
        const item = all[at];
        out.add(at === 0 ? letters("[ ") : letters(", "));
        inspect(item, depth + 1, out);
      }
      out.addShort(0x5d20n, 2);
      return;
    }
    case JsonKind.Object: {
      const entries = value.value;
      if (entries.length === 0) {
        out.addShort(0x7d7bn, 2);
        return;
      }
      if (depth > 2) {
        out.addShort(0x5d7463656a624f5bn, 8);
        return;
      }
      const entries2 = value.value;
      const all = entries2.all();
      for (let at = 0; at < all.length; at++) {
        const [key, item] = all[at];
        out.add(at === 0 ? letters("{ ") : letters(", "));
        const key2 = key.bytes();
        if (key2.length > 0 && !isAsciiDigit(key2[0]) && key2.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36)) {
          out.add(key.bytes());
        } else {
          out.add(concat(letters('"'), key.bytes(), letters('"')).bytes());
        }
        out.addShort(0x203an, 2);
        inspect(item, depth + 1, out);
      }
      out.addShort(0x7d20n, 2);
      return;
    }
    default:
      writeJsString(out, value);
      return;
  }
}

/** How `formatErrors` prints an error of the `type` keyword. */
function wrongType(field: Bytes, expected: Bytes, value: Json): Buf {
  return concat(
    letters('Property "'),
    field,
    letters('" is the wrong type (expected '),
    expected,
    letters(" but got `"),
    printed(value).bytes(),
    letters("`)"),
  );
}

/** How it prints an error of any other keyword. */
function invalid(field: Bytes, message: Bytes, value: Json): Buf {
  "use inline";
  return concat(letters('"'), field, letters('" '), message, letters(". Value: "), printed(value).bytes());
}

/** `#/definitions/stringOrStrings`, or `stringOrStringsRequired`, which has `minItems`: 1. */
function stringOrStrings(field: Bytes, value: Json, minItems: usize): Vec<Pinned<Buf>> {
  let listError: Pinned<Buf>;
  switch (value.kind) {
    case JsonKind.String:
      return new Vec<Pinned<Buf>>();
    case JsonKind.Array: {
      if (value.value.length < minItems) {
        listError = invalid(field, letters("should NOT have fewer than 1 items"), value);
        break;
      }
      const all = value.value.all();
      let found: [usize, Json] | null = null;
      for (let item = 0; item < all.length; item++) {
        const json = all[item];
        if (jsonAsStr(json) === null) {
          found = [item, json];
          break;
        }
      }
      if (found === null) return new Vec<Pinned<Buf>>();
      const [at, json] = found;
      const field2 = pinned(concat(field, letters("["), bytesNear(String(at)), letters("]")));
      listError = wrongType(field2.bytes(), letters("string"), json);
      break;
    }
    default:
      listError = wrongType(field, letters("array"), value);
  }
  return vecOf<Pinned<Buf>>([
    wrongType(field, letters("string"), value),
    listError,
    invalid(field, letters("should match exactly one schema in oneOf"), value),
  ]);
}

/** The properties that only `#/definitions/objectConfig` has. */
const FILE_PROPERTIES: [[Bytes, Expected], [Bytes, Expected]] = [
  [letters("root"), Expected.Boolean],
  [letters("ignorePatterns"), Expected.Strings],
];

/** The properties that only `#/definitions/overrideConfig` has. */
const OVERRIDE_PROPERTIES: [[Bytes, Expected], [Bytes, Expected]] = [
  [letters("excludedFiles"), Expected.Strings],
  [letters("files"), Expected.StringsRequired],
];

/**
 * Ajv's errors for `json`, which is at `at` in a config, as `formatErrors` prints them. It stops at the first invalid
 * property.
 */
function schemaErrors(json: Json, at: Bytes, own: [[Bytes, Expected], [Bytes, Expected]]): Vec<Pinned<Buf>> {
  const entries = jsonAsObject(json);
  if (!(entries !== null && jsonGet(json, letters("$unserializable")) === null)) {
    return vecOf<Pinned<Buf>>([wrongType(at, letters("object"), json)]);
  }
  let found: [Pinned<Buf>, Json] | null = null;
  for (const entry of entries) {
    const key = entry[0].bytes();
    if (!isText(key, "$globsOfBun")) {
      let holds: boolean = false;
      outer2: {
        for (const item of [own[0], own[1]] as const) {
          if (isSame(item[0], key)) {
            holds = true;
            break outer2;
          }
        }
        for (const item of PROPERTIES) {
          if (isSame(item[0], key)) {
            holds = true;
            break outer2;
          }
        }
      }
      if (!holds) {
        found = entry;
        break;
      }
    }
  }
  if (found !== null) {
    const key = found[0];
    const key2 = key.bytes();
    const buffer = at.length === 0 ? pinned(Buf.of(key2)) : pinned(concat(at, letters("."), key2));
    return vecOf<Pinned<Buf>>([concat(letters('Unexpected top-level property "'), buffer.bytes(), letters('"'))]);
  }
  const all: Lasting<[Bytes, Expected][]> = [own[0], own[1]];
  for (let i = 0; i < 16; i++) {
    const [key, expected]: [Bytes, Expected] = i < 2 ? all[i] : ESLINTRC_PROPERTIES_AT_HAND[i - 2];
    const field = at.length === 0 ? pinned(Buf.of(key)) : pinned(concat(at, letters("."), key));
    const value = jsonGet(json, key);
    if (value === null) {
      if (expected === Expected.StringsRequired)
        return vecOf<Pinned<Buf>>([invalid(at, letters("should have required property 'files'"), json)]);
      continue;
    }
    let problems: Pinned<Vec<Pinned<Buf>>>;
    switch (expected) {
      case Expected.Boolean: {
        const hasType = jsonAsBool(value) !== null;
        problems = hasType ? new Vec<Pinned<Buf>>() : vecOf<Pinned<Buf>>([wrongType(field.bytes(), letters("boolean"), value)]);
        break;
      }
      case Expected.String: {
        const hasType = jsonAsStr(value) !== null;
        problems = hasType ? new Vec<Pinned<Buf>>() : vecOf<Pinned<Buf>>([wrongType(field.bytes(), letters("string"), value)]);
        break;
      }
      case Expected.StringOrNull: {
        const hasType = jsonAsStr(value) !== null || jsonEq(value, { kind: JsonKind.Null });
        problems = hasType ? new Vec<Pinned<Buf>>() : vecOf<Pinned<Buf>>([wrongType(field.bytes(), letters("string/null"), value)]);
        break;
      }
      case Expected.Object: {
        const hasType = jsonAsObject(value) !== null;
        problems = hasType ? new Vec<Pinned<Buf>>() : vecOf<Pinned<Buf>>([wrongType(field.bytes(), letters("object"), value)]);
        break;
      }
      case Expected.Array: {
        const hasType = jsonAsArray(value) !== null;
        problems = hasType ? new Vec<Pinned<Buf>>() : vecOf<Pinned<Buf>>([wrongType(field.bytes(), letters("array"), value)]);
        break;
      }
      case Expected.Strings:
        problems = stringOrStrings(field.bytes(), value, 0);
        break;
      case Expected.StringsRequired:
        problems = stringOrStrings(field.bytes(), value, 1);
        break;
      default: {
        const items = jsonAsArray(value);
        if (items === null) {
          problems = vecOf([wrongType(field.bytes(), letters("array"), value)]);
        } else {
          let bufs: Pinned<Vec<Pinned<Buf>>> | null = null;
          for (let i2 = 0; i2 < items.length; i2++) {
            const at = pinned(concat(field.bytes(), letters("["), bytesNear(String(i2)), letters("]")));
            const errors = pinned(schemaErrors(items[i2], at.bytes(), OVERRIDE_PROPERTIES));
            if (errors.length !== 0) {
              bufs = errors;
              break;
            }
          }
          problems = bufs ?? pinned(new Vec<Pinned<Buf>>());
        }
        break;
      }
    }
    if (problems.length !== 0) return problems.moved();
  }
  return new Vec<Pinned<Buf>>();
}

/** `validateConfigSchema` */
function validateSchema(json: Json, context: Pinned<Context>): void {
  // The flag holds a severity, and ESLint handles it separately.
  let withoutFlag: Json | null;
  if (isSame(context.name.bytes(), COMMAND_LINE)) {
    let json2 = jsonClone(json);
    const ref = new Ref<Json>(json2);
    take(ref, letters("reportUnusedDisableDirectives"));
    json2 = ref.value;
    withoutFlag = json2;
  } else {
    withoutFlag = null;
  }
  const problems = pinned(schemaErrors(withoutFlag ?? json, NOTHING, FILE_PROPERTIES));
  if (problems.length === 0) return;
  const source = context.name.length === 0 ? context.path : context.name;
  const message = pinned(concat(letters("ESLint configuration in "), source.bytes(), letters(" is invalid:\n")));
  for (const problem of problems.all()) message.add(concat(letters("\t- "), problem.bytes(), letters(".\n")).bytes());
  throw new ThrownFlatConfigError(new ConfigError(message));
}

/** `0`, `1`, `2`, `"off"`, `"warn"`, `"error"`. The words are case-insensitive. */
function severityOf(value: Json): Severity | null {
  "use inline";
  if (value.kind === JsonKind.String) {
    const word = value.value;
    return linterResolvedSeverityOf({ kind: JsonKind.String, value: mappedBytes(word.bytes(), lower) });
  }
  return linterResolvedSeverityOf(value);
}

/** The definition ESLint finds under a rule's name. */
const enum DefinitionKind {
  Missing,
  Js,
  /** One of ESLint's own rules, or a built-in plugin's rule. */
  Native,
}
type Definition =
  | { readonly kind: DefinitionKind.Missing }
  | { readonly kind: DefinitionKind.Js; readonly value: Pinned<RulesRule> }
  | { readonly kind: DefinitionKind.Native };

/** `validateRuleOptions` without a source. `Ok` holds the severity, `Err` the message. */
function validateRule(id: Bytes, value: Json, definition: Definition): Severity {
  const jsons: Lasting<Json[]> = value.kind === JsonKind.Array ? value.value.all() : [value];
  const severity = jsons.length > 0 ? severityOf(jsons[0]) : null;
  if (severity === null) {
    const passed = pinned(new Buf());
    if (jsons.length > 0) {
      const first = jsons[0];
      inspect(first, 0, passed);
    } else {
      passed.addText("undefined");
    }
    const lines = concat(SEVERITY_SHOULD_BE, passed.bytes(), letters("').\n")).bytes();
    throw new ThrownVecU8(concat(letters('Configuration for rule "'), id, letters('" is invalid:\n'), lines));
  }
  const options: Lasting<Json[]> = 1 <= jsons.length ? subarray(jsons, 1) : [];
  if (severity === Severity.Off) return severity;
  const ruleId = parseRuleId(id);
  let validated: true | ThrownVecU8;
  if (definition.kind === DefinitionKind.Missing) {
    validated = true;
  } else if (definition.kind === DefinitionKind.Js) {
    const rule = definition.value;
    const schema = rule.getAbout().schema;
    if (schema.kind === SchemaKind.Json) {
      const schema2 = schema.value;
      validated = failureOf(() => validateAsEslint8(schema2, options), ThrownVecU8);
    } else {
      // Without a schema, ESLint 8 doesn't validate anything.
      validated = true;
    }
  } else if (definition.kind === DefinitionKind.Native && ruleId[0].length === 0) {
    const name = ruleId[1];
    const schema = configEslint8SchemaOf(name) ?? linterSchemaSchemaOf(id);
    validated = failureOf(() => validateAsEslint8(schema, options), ThrownVecU8);
  } else {
    if (linterSchemaSchemaOf(id) !== null) validated = failureOf(() => validateById(id, options), ThrownVecU8);
    else validated = true;
  }
  if (!(validated instanceof ThrownVecU8)) return severity;
  const lines = validated.error;
  // ESLint 8's message doesn't include the unexpected property.
  const retainedLines = pinned(new Buf(lines.length));
  const iterator = split(lines.bytes(), letters("\n"));
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    if (!(it.length !== 0 && !startsWithText(it, "\t\t"))) continue;
    retainedLines.add(concat(it, letters("\n")).bytes());
  }
  const retainedLinesLines = retainedLines.bytes();
  throw new ThrownVecU8(concat(letters('Configuration for rule "'), id, letters('" is invalid:\n'), retainedLinesLines));
}

/** True if the plugin that ESLint calls `id` is built in, fully or partly, and the built-in rules replace it. */
export function isBuiltInPlugin(registry: Pinned<Registry>, id: Bytes): boolean {
  "use inline";
  return registry.replacesPlugin(id) && pluginReplacesPackage(id, null);
}

/**
 * True if ESLint 8 has no definition for the rule named `id`. `hasPlugin` tells whether the elements have a plugin
 * with that id. `jsPlugins` are the ones whose contents are known.
 */
function lacksRule(id: Bytes, hasPlugin: (a: Bytes) => boolean, jsPlugins: Lasting<Pinned<JsPluginRulesPlugin>[]>): boolean {
  const [prefix, name] = parseRuleId(id);
  const isItsOwn = prefix.length === 0 && hasRule(name);
  const found = findJsRule(jsPlugins, id);
  if (found !== undefined) return found === null && !isItsOwn;
  if (found === undefined && prefix.length === 0) return !isItsOwn;
  const rulePlugin = pluginFromPrefix(prefix);
  return !(rulePlugin !== null && pluginIsAlwaysAvailable(rulePlugin)) && !hasPlugin(prefix);
}

function definitionOf(id: Bytes, hasPlugin: (a: Bytes) => boolean, jsPlugins: Lasting<Pinned<JsPluginRulesPlugin>[]>): Definition {
  const jsRule = findJsRule(jsPlugins, id);
  const rule = jsRule !== undefined ? jsRule : null;
  if (rule !== null) return { kind: DefinitionKind.Js, value: rule };
  if (rule === null && lacksRule(id, hasPlugin, jsPlugins)) return { kind: DefinitionKind.Missing };
  return { kind: DefinitionKind.Native };
}

/**
 * A pattern in `overrides[].files`: `new Minimatch(pattern, { dot: true, matchBase: true })`, which matches a pattern
 * without a slash against the file's base name. Each leading `!` negates it.
 */
function overridePattern(pattern: Bytes): Json {
  let count = 0;
  for (const item of pattern) {
    if (item !== ch("!")) break;
    count++;
  }
  const negation = count % 2 === 1 ? letters("!") : NOTHING;
  const rest = cut(pattern, count);
  return {
    kind: JsonKind.String,
    value: containsChar(rest, ch("/")) ? pinned(concat(negation, rest)) : pinned(concat(negation, letters("**/"), rest)),
  };
}

/** An override's `files` and `excludedFiles`. */
class Criterion implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Json>>>,
    readonly excluded: Inline<Pinned<Vec<Json>>>,
    /** `endsWithWildcard` */
    public endsWithWildcard: boolean,
    /** No pattern has a slash, so it doesn't matter what they're relative to. */
    public matchesBaseNameOnly: boolean,
    /** The override comes from bunfig.toml, so its patterns are Bun's globs, as written. */
    public isFromBunfig: boolean,
  ) {}

  clone(this: Pinned<Criterion>): Criterion {
    return new Criterion(
      vecOf(this.files.all().map(x => jsonClone(x))),
      vecOf(this.excluded.all().map(x => jsonClone(x))),
      this.endsWithWildcard,
      this.matchesBaseNameOnly,
      this.isFromBunfig,
    );
  }
}

/** `ConfigArrayFactoryLoadingContext` */
class Context implements Value {
  constructor(
    /** `filePath`: the file being read. Empty for built-in configs. */
    readonly path: Inline<Pinned<Buf>>,
    readonly name: Inline<Pinned<Buf>>,
    /** The `LegacyFile.path` of the file in the cascade, also while reading what it extends. */
    readonly entry: Bytes,
    /** `matchBasePath`: the `LegacyFile.basePath` of the same file. */
    readonly basePath: Bytes,
    /** `pluginBasePath` */
    readonly pluginsFrom: Bytes,
    /** `type` is `"implicit-processor"`. */
    readonly isImplicitProcessor: boolean,
    /** The criteria of the enclosing overrides. All of them have to match. */
    readonly criteria: Inline<Pinned<Vec<Pinned<Criterion>>>>,
  ) {}

  clone(this: Pinned<Context>): Context {
    return new Context(
      this.path.clone(),
      this.name.clone(),
      this.entry,
      this.basePath,
      this.pluginsFrom,
      this.isImplicitProcessor,
      vecOf(this.criteria.all().map(x => pinned(x.clone()))),
    );
  }
}

/** A cached `LoadLegacy` request for a plugin. */
export class LoadedPlugin implements Value {
  constructor(
    readonly request: Inline<Pinned<Buf>>,
    /** `Context.pluginsFrom` */
    readonly from: Inline<Pinned<Buf>>,
    /** `Context.entry`. It's part of the key because an answer has the configs that this file extends. */
    readonly entry: Inline<Pinned<Buf>>,
    public answer: Json | ThrownLegacyFailure,
  ) {}

  moved(): LoadedPlugin {
    return new LoadedPlugin(this.request.moved(), this.from.moved(), this.entry.moved(), this.answer);
  }

  become(this: Pinned<LoadedPlugin>, other: LoadedPlugin): void {
    this.request.become(other.request);
    this.from.become(other.from);
    this.entry.become(other.entry);
    this.answer = other.answer;
  }
}

/** `IgnorePattern` in `@eslint/eslintrc`: `.gitignore` lines in `basePath`, which is absolute. */
export class IgnorePattern implements Value {
  constructor(
    readonly lines: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly basePath: Inline<Pinned<Buf>>,
  ) {}

  moved(): IgnorePattern {
    return new IgnorePattern(this.lines.moved(), this.basePath.moved());
  }

  become(this: Pinned<IgnorePattern>, other: IgnorePattern): void {
    this.lines.become(other.lines);
    this.basePath.become(other.basePath);
  }

  /** `getPatternsRelativeTo` */
  addLinesRelativeTo(this: Pinned<IgnorePattern>, basePath: Bytes, out: Pinned<Vec<Pinned<Buf>>>): void {
    if (isSame(basePath, this.basePath.bytes())) {
      for (const line of this.lines.all()) out.push(line.clone());
      return;
    }
    const prefix = pinned(relativeToBase(basePath, this.basePath.bytes()));
    for (const line of this.lines.all()) {
      const body2 = stripPrefix(line.bytes(), "!");
      let head: Bytes;
      let body: Bytes;
      if (body2 !== null) {
        head = letters("!");
        body = body2;
      } else {
        head = NOTHING;
        body = line.bytes();
      }
      const everywhere = startsWithText(body, "/") || startsWithText(body, "../") ? NOTHING : letters("/**/");
      out.push(concat(head, letters("/"), prefix.bytes(), everywhere, body));
    }
  }
}

/** `getCommonAncestorPath` */
function commonAncestor(patterns: Lasting<IgnorePattern[]>): Bytes {
  let left = patterns;
  let found: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    found = left2[0].basePath.bytes();
    break;
  }
  let bytes: Bytes = found ?? NOTHING;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const b = left2[0].basePath.bytes();
    const a = bytes;
    bytes = a.length < b.length ? a : b;
    let lastSeparator: usize = 0;
    const count = Math.min(a.length, b.length);
    for (let at = 0; at < count; at++) {
      const inA = a[at];
      const inB = b[at];
      if (inA !== inB) {
        bytes = cut(a, 0, lastSeparator);
        break;
      }
      if (inA === ch("/")) lastSeparator = at;
    }
  }
  if (bytes.length === 0) return letters("/");
  return bytes;
}

/** `DependentPlugin` */
class PluginUse implements Value {
  constructor(
    /** The short name, which is the prefix of its rules. */
    readonly id: Inline<Pinned<Buf>>,
    /** `importerName` */
    readonly importer: Inline<Pinned<Buf>>,
    /** An index into `Legacy.plugins`. `Err` holds what ESLint throws for a file that the element applies to. */
    public plugin: usize | ThrownEslintrcThrown,
  ) {}

  moved(): PluginUse {
    return new PluginUse(this.id.moved(), this.importer.moved(), this.plugin);
  }

  become(this: Pinned<PluginUse>, other: PluginUse): void {
    this.id.become(other.id);
    this.importer.become(other.importer);
    this.plugin = other.plugin;
  }
}

/** `DependentParser` */
class ParserUse implements Value {
  constructor(
    /** Its `languageOptions.parser` value. */
    readonly name: Json,
    /** `$parser`, unless Bun replaces the parser. */
    readonly location: Json | null,
    /** The error ESLint throws for a file that uses this parser. */
    readonly error: Pinned<Buf> | null,
  ) {}
}

/** `ConfigArrayElement` */
export class Element implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    readonly basePath: Bytes,
    readonly criteria: Inline<Pinned<Vec<Pinned<Criterion>>>>,
    /** `type` is `"config"`. */
    readonly isConfig: boolean,
    readonly root: boolean | null,
    readonly env: Json | null,
    readonly globals: Json | null,
    readonly ignorePatterns: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly noInlineConfig: boolean | null,
    readonly parser: ParserUse | null,
    readonly parserOptions: Json | null,
    readonly plugins: Pinned<Records<PluginUse>> | null,
    readonly processor: Pinned<Buf> | null,
    readonly reportUnusedDisableDirectives: Json | null,
    public rules: Json | null,
    public settings: Json | null,
  ) {}
}

/** A plugin that the elements use. */
class NamedPlugin implements Value {
  constructor(
    readonly id: Bytes,
    /** An index into `Legacy.plugins`. */
    readonly at: usize,
  ) {}
}

function namedHas(self: Pinned<Vec<NamedPlugin>>, id: Bytes): boolean {
  "use inline";
  return self.all().some(x => isSame(x.id, id));
}

export function namedOf(elements: Lasting<Pinned<Element>[]>): Vec<NamedPlugin> {
  const named = pinned(new Vec<NamedPlugin>());
  for (const part of elements) {
    const plugins = part.plugins;
    if (plugins === null) continue;
    for (const plugin of plugins.all()) {
      const at = plugin.plugin;
      if (!(at instanceof ThrownEslintrcThrown) && !namedHas(named, plugin.id.bytes())) {
        const id = kept(plugin.id.bytes());
        named.push(new NamedPlugin(id, at));
      }
    }
  }
  return named.moved();
}

export class Legacy implements Value {
  constructor(
    readonly reader: Inline<Pinned<Reader>>,
    readonly load: (a: LegacyKind, b: Bytes, c: Bytes, d: Bytes) => Json,
    readonly options: Pinned<LegacyOptions>,
    readonly plugins: Inline<Pinned<Records<LoadedPlugin>>>,
    readonly elements: Inline<Pinned<Vec<Pinned<Element>>>>,
    /**
     * `ESLINT_8_DEFAULTS`, plus the part of `TYPESCRIPT_ESLINT_DEFAULTS` for the installed version. The keys
     * are rule ids.
     */
    public defaults: Json,
    /** The elements' `ignorePatterns`, in order. */
    readonly ignored: Inline<Pinned<Records<IgnorePattern>>>,
    /** The installed major version of typescript-eslint, if it's older than 8. */
    public typescriptEslint: u32 | null,
  ) {}

  /** `_normalizeConfigData` */
  configData(this: Pinned<Legacy>, json: Ref<Json>, context: Pinned<Context>): void {
    "use inline";
    validateSchema(json.value, context);
    this.objectData(json, context);
  }

  /** `_normalizeObjectConfigData`. It moves what it keeps out of `json`. */
  objectData(this: Pinned<Legacy>, json: Ref<Json>, context: Pinned<Context>): void {
    const patterns = pinned(stringsOf(jsonGet(json.value, letters("files"))));
    patterns.retain(it => it.length !== 0);
    const patterns2 = pinned(stringsOf(jsonGet(json.value, letters("excludedFiles"))));
    patterns2.retain(it => it.length !== 0);
    if (patterns.length === 0) {
      this.body(json, context);
      return;
    }
    const isFromBunfig = jsonGet(json.value, letters("$globsOfBun")) !== null;
    const all = patterns.all();
    const bytess = patterns2.all();
    for (const pattern of all) {
      if (isFromBunfig) continue;
      if (isAbsoluteAs(Style.Windows, pattern) || contains(pattern, letters("..")))
        throw new ThrownFlatConfigError(ConfigError.new([INVALID_OVERRIDE_PATTERN, pattern]));
    }
    for (const pattern of bytess) {
      if (isFromBunfig) continue;
      if (isAbsoluteAs(Style.Windows, pattern) || contains(pattern, letters("..")))
        throw new ThrownFlatConfigError(ConfigError.new([INVALID_OVERRIDE_PATTERN, pattern]));
    }
    const patternsBytess = patterns.all();
    const bytess2 = patterns2.all();
    const context2 = pinned(context.clone());
    const endsWithWildcard = patterns.all().some(x => endsWithText(x, "*"));
    let matchesBaseNameOnly: boolean = true;
    outer: {
      for (const item of patternsBytess) {
        if (!!containsChar(item, ch("/"))) {
          matchesBaseNameOnly = false;
          break outer;
        }
      }
      for (const item of bytess2) {
        if (!!containsChar(item, ch("/"))) {
          matchesBaseNameOnly = false;
          break outer;
        }
      }
    }
    const all2 = mappedList<Bytes, Json>(patterns.all(), item =>
      isFromBunfig ? { kind: JsonKind.String, value: pinned(Buf.of(item)) } : overridePattern(item),
    );
    const all3 = mappedList<Bytes, Json>(patterns2.all(), item =>
      isFromBunfig ? { kind: JsonKind.String, value: pinned(Buf.of(item)) } : overridePattern(item),
    );
    context2.criteria.push(
      new Criterion(/* files */ all2.moved(), /* excluded */ all3.moved(), endsWithWildcard, matchesBaseNameOnly, isFromBunfig),
    );
    this.body(json, context2);
  }

  /** The `LoadLegacy` answer for the plugin at `at`. */
  answer(this: Pinned<Legacy>, at: usize): Json | null {
    "use inline";
    if (at >= this.plugins.length) return null;
    const result = this.plugins.room[at].answer;
    return !(result instanceof ThrownLegacyFailure) ? result : null;
  }

  /** `_loadPlugin`. `name` is the name as written. */
  plugin(this: Pinned<Legacy>, name: Bytes, context: Pinned<Context>): PluginUse {
    const request = pinned(normalizePackageName(name, letters("eslint-plugin")));
    const id = pinned(shorthandName(request.bytes(), letters("eslint-plugin")));
    const importer = pinned(context.name.clone());
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, name.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (anyFrom(from, end, i => jsWhitespaceLen(cut(name, i)) > 0)) {
      const thrown = new Thrown(whitespaceFound(request.bytes()), true);
      return new PluginUse(id.moved(), importer.moved(), new ThrownEslintrcThrown(thrown));
    }
    const { pluginsFrom: from2, entry } = context;
    const all = this.plugins.all();
    const at = positionFrom(0, all.length, i => {
      const it = all[i];
      return isSame(it.request.bytes(), request.bytes()) && isSame(it.from.bytes(), from2) && isSame(it.entry.bytes(), entry);
    });
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      const answer = caught(() => this.load(LegacyKind.Plugin, request.bytes(), context.path.bytes(), entry), ThrownLegacyFailure);
      this.plugins.push(new LoadedPlugin(request.clone(), Buf.of(from2), Buf.of(entry), answer));
      at2 = this.plugins.length - 1;
    }
    const failure = at2 < this.plugins.length ? this.plugins.room[at2].answer : null;
    let plugin: usize | ThrownEslintrcThrown;
    if (failure !== null && failure instanceof ThrownLegacyFailure && failure.error.isMissing) {
      plugin = new ThrownEslintrcThrown(new Thrown(pluginMissing(request.bytes(), from2, importer.bytes()), true));
    } else if (failure !== null && failure instanceof ThrownLegacyFailure) {
      const failure2 = failure.error;
      plugin = new ThrownEslintrcThrown(
        new Thrown(
          concat(
            letters("Failed to load plugin '"),
            name,
            letters("' declared in '"),
            importer.bytes(),
            letters("': "),
            failure2.message.bytes(),
          ),
          false,
        ),
      );
    } else {
      plugin = at2;
    }
    return new PluginUse(id.moved(), importer.moved(), plugin);
  }

  /** `_loadPlugins` */
  withPlugins(this: Pinned<Legacy>, names: Lasting<Json[]>, context: Pinned<Context>): Records<PluginUse> {
    const plugins = pinned(roomyRecords<PluginUse>(names.length));
    for (const name of names) {
      const name2 = jsonAsStr(name);
      if (name2 === null)
        throw new ThrownFlatConfigError(
          ConfigError.new([letters('The "path" argument must be of type string. Received '), printed(name).bytes()]),
        );
      if (isFilePath(name2)) throw new ThrownFlatConfigError(ConfigError.new([letters("Plugins array cannot includes file paths.")]));
      const plugin = pinned(this.plugin(name2, context));
      const existing = plugins.all().find(item => isSame(item.id.bytes(), plugin.id.bytes())) ?? null;
      if (existing !== null) existing.become(plugin);
      else plugins.push(plugin);
    }
    return plugins.moved();
  }

  /** `_loadParser` */
  parser(this: Pinned<Legacy>, name: Bytes, context: Pinned<Context>): ParserUse {
    const loaded = caught(() => this.load(LegacyKind.Parser, name, context.path.bytes(), context.entry), ThrownLegacyFailure);
    if (!(loaded instanceof ThrownLegacyFailure)) {
      const json = jsonGet(loaded, letters("name"));
      const json2 = json !== null ? jsonClone(json) : null;
      const text2 = json2 ?? eslintrcText(name);
      const json3 = jsonGet(loaded, letters("location"));
      return new ParserUse(text2, json3 !== null ? jsonClone(json3) : null, null);
    }
    const failure = loaded.error;
    return new ParserUse(
      eslintrcText(name),
      null,
      concat(
        letters("Failed to load parser '"),
        name,
        letters("' declared in '"),
        context.name.bytes(),
        letters("': "),
        failure.message.bytes(),
      ),
    );
  }

  /** Converts a built-in typescript-eslint config, which is written for `eslint.config.js`, to the eslintrc format. */
  preset(this: Pinned<Legacy>, objects: Pinned<Vec<Json>>, context: Pinned<Context>): void {
    for (const flat of objects.all()) {
      const config = pinned(new Vec<[Bytes, Json]>());
      const json = jsonGet(flat, letters("plugins"));
      const plugins = json !== null ? jsonAsObject(json) : null;
      if (plugins !== null) {
        const vec = pinned(new Vec<Json>());
        vec.reserve(plugins.length);
        for (const plugin of plugins) vec.push(eslintrcText(plugin[0].bytes()));
        config.push([letters("plugins"), { kind: JsonKind.Array, value: vec }]);
      }
      const languageOptions = jsonGet(flat, letters("languageOptions"));
      if ((languageOptions !== null ? jsonGet(languageOptions, letters("parser")) : null) !== null)
        config.push([letters("parser"), eslintrcText(letters("@typescript-eslint/parser"))]);
      const json2 = languageOptions !== null ? jsonGet(languageOptions, letters("parserOptions")) : null;
      const json3 = json2 !== null ? jsonClone(json2) : null;
      let parserOptions: Json = json3 ?? { kind: JsonKind.Null };
      const sourceType = languageOptions !== null ? jsonGet(languageOptions, letters("sourceType")) : null;
      if (sourceType !== null) {
        const ref = new Ref<Json>(parserOptions);
        put(ref, letters("sourceType"), jsonClone(sourceType));
        parserOptions = ref.value;
      }
      if (!jsonEq(parserOptions, { kind: JsonKind.Null })) config.push([letters("parserOptions"), parserOptions]);
      const rules = jsonGet(flat, letters("rules"));
      if (rules !== null) config.push([letters("rules"), jsonClone(rules)]);
      const files = jsonGet(flat, letters("files"));
      let json4: Json;
      if (files !== null) {
        config.push([letters("files"), jsonClone(files)]);
        json4 = eslintrcObject(vecOf([[letters("overrides"), { kind: JsonKind.Array, value: vecOf<Json>([eslintrcObject(config)]) }]]));
      } else {
        json4 = eslintrcObject(config);
      }
      let config2 = json4;
      const ref = new Ref<Json>(config2);
      try {
        this.objectData(ref, context);
      } finally {
        config2 = ref.value;
      }
    }
  }

  /** `_loadExtends` */
  extends(this: Pinned<Legacy>, name: Bytes, context: Pinned<Context>): void {
    if (!isSafeToRecurse(init()))
      throw new ThrownFlatConfigError(ConfigError.new([context.name.bytes(), letters(':\n\tToo many levels of "extends".')]));
    if (startsWithText(name, "eslint:")) {
      let flag: u8;
      if (isText(name, "eslint:recommended")) flag = RECOMMENDED;
      else if (isText(name, "eslint:all")) flag = ALL;
      else throw new ThrownFlatConfigError(configMissing(name, context.name.bytes()));
      const all = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (const item of RULES) {
        if ((item[1] & flag) === 0) continue;
        all.push([Buf.ofText(item[0]), eslintrcText(letters("error"))]);
      }
      let config = eslintrcObject(vecOf([[letters("rules"), { kind: JsonKind.Object, value: all }]]));
      const base = pinned(context.clone());
      const ref = new Ref<Json>(config);
      try {
        this.objectData(
          ref,
          new Context(
            /* path */ new Buf(),
            concat(context.name.bytes(), letters(" \xc2\xbb "), name),
            base.entry,
            base.basePath,
            base.pluginsFrom,
            base.isImplicitProcessor,
            base.criteria.moved(),
          ),
        );
      } finally {
        config = ref.value;
      }
      return;
    }
    if (startsWithText(name, "plugin:")) {
      const slash = immutableLastIndexOfChar(name, ch("/"));
      if (slash === null) throw new ThrownFlatConfigError(pluginInvalid(name, context.path.bytes()));
      const pluginName = cut(name, 7, slash);
      const configName = cut(name, slash + 1);
      if (isFilePath(pluginName)) {
        const from = context.path.length === 0 ? context.name : context.path;
        throw new ThrownFlatConfigError(
          ConfigError.new([letters("'extends' cannot use a file path for plugins."), letters("\nReferenced from: "), from.bytes()]),
        );
      }
      const used = pinned(this.plugin(pluginName, context));
      const at = used.plugin;
      if (at instanceof ThrownEslintrcThrown) {
        if (at instanceof ThrownEslintrcThrown) {
          const thrown = at.error;
          if (thrown.hasTemplate) throw new ThrownFlatConfigError(ConfigError.new([thrown.message.bytes()]));
        }
        if (!(at instanceof ThrownEslintrcThrown)) unreachable();
        const thrown = at.error;
        const message = thrown.message.bytes();
        const from = context.path.length === 0 ? context.name : context.path;
        throw new ThrownFlatConfigError(ConfigError.new([message, letters("\nReferenced from: "), from.bytes()]));
      }
      const what = pinned(concat(letters("plugin:"), used.id.bytes(), letters("/"), configName));
      const answer = this.answer(at);
      let file: Bytes | null;
      if (answer !== null) {
        const f = (it: Json): Bytes | null => {
          const json = jsonGet(it, letters("path"));
          if (json === null) return null;
          return jsonAsStr(json);
        };
        file = f(answer);
      } else {
        file = null;
      }
      const isBuiltIn = file === null;
      const what2 = what.bytes();
      const base = pinned(context.clone());
      const inner = pinned(
        new Context(
          file !== null ? Buf.of(file) : context.path.clone(),
          concat(context.name.bytes(), letters(" \xc2\xbb "), what2),
          base.entry,
          base.basePath,
          base.pluginsFrom,
          base.isImplicitProcessor,
          base.criteria.moved(),
        ),
      );
      if (answer !== null) {
        const f = (it: Json): Json | null => {
          const json = jsonGet(it, letters("configs"));
          if (json === null) return null;
          return jsonGet(json, configName);
        };
        const json = f(answer);
        if (json !== null) {
          let config2 = jsonClone(json);
          try {
            validateSchema(config2, inner);
          } catch (e) {
            if (!(e instanceof ThrownFlatConfigError)) throw e;
            const message = e.error.message.bytes();
            const from = context.path.length === 0 ? context.name : context.path;
            throw new ThrownFlatConfigError(ConfigError.new([message, letters("\nReferenced from: "), from.bytes()]));
          }
          const ref = new Ref<Json>(config2);
          try {
            this.objectData(ref, inner);
          } finally {
            config2 = ref.value;
          }
          return;
        }
      }
      const objects = find(what.bytes());
      if (objects !== null && isBuiltIn) {
        this.preset(objects, inner);
        return;
      }
      throw new ThrownFlatConfigError(configMissing(name, context.path.bytes()));
    }
    // The request has to be spelled the way `extend` in evaluate-eslintrc.js stores it. Keep the two in sync.
    const request = isFilePath(name)
      ? pinned(portable(context.path.bytes(), name))
      : startsWithText(name, ".")
        ? pinned(concat(letters("./"), name))
        : pinned(normalizePackageName(name, letters("eslint-config")));
    const loaded2 = caught(() => this.load(LegacyKind.Config, request.bytes(), context.path.bytes(), context.entry), ThrownLegacyFailure);
    let json: Json;
    try {
      if (loaded2 instanceof ThrownLegacyFailure) throw loaded2;
      json = loaded2;
    } catch (e) {
      if (!(e instanceof ThrownLegacyFailure)) throw e;
      const failure = e.error;
      let error: ConfigError;
      if (failure.isMissing) {
        error = configMissing(name, context.path.bytes());
      } else {
        const message = failure.message.bytes();
        const from = context.path.length === 0 ? context.name : context.path;
        error = ConfigError.new([message, letters("\nReferenced from: "), from.bytes()]);
      }
      throw new ThrownFlatConfigError(error);
    }
    let loaded = json;
    const json2 = jsonGet(loaded, letters("path"));
    const file = json2 !== null ? jsonAsStr(json2) : null;
    const what = request.bytes();
    const base = pinned(context.clone());
    const inner = pinned(
      new Context(
        file !== null ? Buf.of(file) : context.path.clone(),
        concat(context.name.bytes(), letters(" \xc2\xbb "), what),
        base.entry,
        base.basePath,
        base.pluginsFrom,
        base.isImplicitProcessor,
        base.criteria.moved(),
      ),
    );
    const ref = new Ref<Json>(loaded);
    const result = take(ref, letters("config"));
    loaded = ref.value;
    let config: Json = result !== null ? result : { kind: JsonKind.Null };
    try {
      validateSchema(config, inner);
    } catch (e) {
      if (!(e instanceof ThrownFlatConfigError)) throw e;
      const message = e.error.message.bytes();
      const from = context.path.length === 0 ? context.name : context.path;
      throw new ThrownFlatConfigError(ConfigError.new([message, letters("\nReferenced from: "), from.bytes()]));
    }
    const ref2 = new Ref<Json>(config);
    try {
      this.objectData(ref2, inner);
    } finally {
      config = ref2.value;
    }
  }

  /**
   * `_takeFileExtensionProcessors`: a processor named like a file extension applies to the files with that
   * extension.
   */
  fileExtensionProcessors(this: Pinned<Legacy>, plugins: Lasting<PluginUse[]>, context: Pinned<Context>): void {
    for (const plugin of plugins) {
      const result = plugin.plugin;
      const answer = !(result instanceof ThrownEslintrcThrown) ? this.answer(result) : null;
      let names: Lasting<Json[]> | null;
      if (answer !== null) {
        const f = (it: Json): Lasting<Json[]> | null => {
          const json = jsonGet(it, letters("processors"));
          if (json === null) return null;
          return jsonAsArray(json);
        };
        names = f(answer);
      } else {
        names = null;
      }
      const all: Lasting<Json[]> = names !== null ? names : [];
      const extensions = pinned(new Vec<Pinned<Buf>>());
      for (const item of all) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        if (!startsWithText(str, ".")) continue;
        extensions.push(Buf.of(str));
      }
      for (const extension of extensions.all()) {
        const processor = pinned(concat(plugin.id.bytes(), letters("/"), extension.bytes()));
        const name = pinned(concat(context.name.bytes(), letters('#processors["'), processor.bytes(), letters('"]')));
        let config = eslintrcObject(
          vecOf([
            [
              letters("files"),
              { kind: JsonKind.Array, value: pinned(vecOf([eslintrcText(concat(letters("*"), extension.bytes()).bytes())])) },
            ],
            [letters("processor"), { kind: JsonKind.String, value: processor }],
          ]),
        );
        const base = pinned(context.clone());
        const ref = new Ref<Json>(config);
        try {
          this.objectData(
            ref,
            new Context(
              base.path.moved(),
              name.moved(),
              base.entry,
              base.basePath,
              base.pluginsFrom,
              /* isImplicitProcessor */ true,
              base.criteria.moved(),
            ),
          );
        } finally {
          config = ref.value;
        }
      }
    }
  }

  /** `_normalizeObjectConfigDataBody` */
  body(this: Pinned<Legacy>, json: Ref<Json>, context: Pinned<Context>): void {
    for (const name of stringsOf(jsonGet(json.value, letters("extends"))).all()) if (name.length !== 0) this.extends(name, context);
    const json2 = jsonGet(json.value, letters("parser"));
    const parser = json2 !== null ? jsonAsStr(json2) : null;
    const parser2 = parser !== null && parser.length !== 0 ? parser : null;
    const parser3 = parser2 !== null ? this.parser(parser2, context) : null;
    const json3 = jsonGet(json.value, letters("plugins"));
    const names = json3 !== null ? jsonAsArray(json3) : null;
    const plugins: Pinned<Records<PluginUse>> | null = names !== null ? this.withPlugins(names, context) : null;
    this.fileExtensionProcessors(plugins !== null ? plugins.all() : [], context);
    const patterns = pinned(stringsOf(jsonGet(json.value, letters("ignorePatterns"))));
    const ignorePatterns = mappedList<Bytes, Pinned<Buf>>(patterns.all(), item => Buf.of(item));
    // A `root` in a config that an override extends doesn't end the cascade.
    const json4 = jsonGet(json.value, letters("root"));
    const root = json4 !== null ? jsonAsBool(json4) : null;
    const root2 = root !== null && context.criteria.length === 0 ? root : null;
    const json5 = jsonGet(json.value, letters("noInlineConfig"));
    const noInlineConfig = json5 !== null ? jsonAsBool(json5) : null;
    const json6 = jsonGet(json.value, letters("processor"));
    const bytes = json6 !== null ? jsonAsStr(json6) : null;
    const processor: Pinned<Buf> | null = bytes !== null ? Buf.of(bytes) : null;
    this.elements.push(
      new Element(
        context.name.clone(),
        context.basePath,
        vecOf(context.criteria.all().map(x => pinned(x.clone()))),
        /* isConfig */ !context.isImplicitProcessor,
        root2,
        /* env */ take(json, letters("env")),
        /* globals */ take(json, letters("globals")),
        ignorePatterns.moved(),
        noInlineConfig,
        parser3,
        /* parserOptions */ take(json, letters("parserOptions")),
        plugins,
        processor,
        /* reportUnusedDisableDirectives */ take(json, letters("reportUnusedDisableDirectives")),
        /* rules */ take(json, letters("rules")),
        /* settings */ take(json, letters("settings")),
      ),
    );
    const json7 = take(json, letters("overrides"));
    const overrides = json7 !== null ? jsonIntoArray(json7) : null;
    if (overrides === null) return;
    const jsons = overrides.all();
    for (let index = 0; index < jsons.length; index++) {
      const index2 = String(index);
      const name = pinned(concat(context.name.bytes(), letters("#overrides["), bytesNear(index2), letters("]")));
      const base = pinned(context.clone());
      const ref = new Ref<Json>(jsons[index]);
      try {
        this.objectData(
          ref,
          new Context(
            base.path.moved(),
            name.moved(),
            base.entry,
            base.basePath,
            base.pluginsFrom,
            base.isImplicitProcessor,
            base.criteria.moved(),
          ),
        );
      } finally {
        jsons[index] = ref.value;
      }
    }
  }

  /** Adds the elements of `file`. `json` is its `LegacyFile.json`. */
  file(this: Pinned<Legacy>, file: Pinned<LegacyFile>, json: Json): void {
    const given = this.options.pluginsFrom;
    const ref = new Ref<Json>(json);
    try {
      this.configData(
        ref,
        new Context(
          file.path.clone(),
          file.name.clone(),
          /* entry */ file.path.bytes(),
          file.basePath.bytes(),
          /* pluginsFrom */ given !== null ? given : dirname(file.path.bytes()),
          /* isImplicitProcessor */ false,
          /* criteria */ new Vec<Pinned<Criterion>>(),
        ),
      );
    } finally {
      json = ref.value;
    }
  }

  /**
   * Looks up `name`, which starts with a plugin's id, in the plugins' `kind` (`environments` or `processors`).
   * Returns the plugin's index, the plugin's own name for the member, and the member.
   */
  member(this: Pinned<Legacy>, named: Pinned<Vec<NamedPlugin>>, kind: Bytes, name: Bytes): [usize, Bytes, Json] | null {
    const all = named.all();
    let found: [usize, Bytes, Json] | null = null;
    for (const item of all) {
      const f = (given: NamedPlugin): [usize, Bytes, Json] | null => {
        const { id, at } = given;
        const rest = stripPrefixBytes(name, id);
        if (rest === null) return null;
        const own = stripPrefix(rest, "/");
        if (own === null) return null;
        const json = this.answer(at);
        if (json === null) return null;
        const members = jsonGet(json, kind);
        if (members === null) return null;
        let json2: Json;
        if (members.kind === JsonKind.Array) {
          const names = members.value;
          const json =
            names.all().find(item => {
              const str = jsonAsStr(item);
              return str !== null && isSame(str, own);
            }) ?? null;
          if (json === null) return null;
          json2 = json;
        } else {
          const json = jsonGet(members, own);
          if (json === null) return null;
          json2 = json;
        }
        return [at, own, json2];
      };
      const f2 = f(item);
      if (f2 !== null) {
        found = f2;
        break;
      }
    }
    return found;
  }

  /** Registers the JavaScript plugins with the reader, as far as a file or a comment could need one of their rules. */
  loadJsPlugins(
    this: Pinned<Legacy>,
    elements: Lasting<Pinned<Element>[]>,
    named: Pinned<Vec<NamedPlugin>>,
    load: (a: Json, b: Bytes) => Pinned<JsPluginRulesPlugin>,
  ): void {
    const location = this.options.rules;
    if (location !== null) this.reader.jsLocations.push([NOTHING, jsonClone(location)]);
    let left = elements;
    let hasUnknownResolver: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const settings = left2[0].settings;
      if (settings === null) continue;
      if (settingsHaveUnknownResolver(settings)) {
        hasUnknownResolver = true;
        break;
      }
    }
    this.reader.hasUnknownResolver = hasUnknownResolver;
    const registry = this.reader.registry;
    for (const item of named.all()) {
      const { id, at } = item;
      const f = (key: Bytes): Bytes | null => {
        const json = this.answer(at);
        if (json === null) return null;
        const json2 = jsonGet(json, key);
        if (json2 === null) return null;
        return jsonAsStr(json2);
      };
      const name = f(letters("name"));
      if (name !== null && isBuiltInPlugin(registry, id)) {
        // The answer has the version of typescript-eslint, which isn't loaded.
        const f2 = (key: Bytes): Bytes | null => {
          const json = this.answer(at);
          if (json === null) return null;
          const json2 = jsonGet(json, key);
          if (json2 === null) return null;
          return jsonAsStr(json2);
        };
        const version = f2(letters("version"));
        const name2 = version !== null ? pinned(concat(name, letters("@"), version)) : pinned(Buf.of(name));
        this.reader.adviseAboutVersion(id, name2.bytes());
      }
      const json = this.answer(at);
      const location = json !== null ? jsonGet(json, letters("location")) : null;
      if (location === null) continue;
      const location2 = jsonClone(location);
      this.reader.rejectDuplicatePlugin(id, location2, null);
      this.reader.jsLocations.push([kept(id), location2]);
      // A plugin that isn't built in provides all of its rules itself, and a comment can turn any of them on.
      if (!isBuiltInPlugin(registry, id)) {
        const buffer = pinned(concat(id, letters("/")));
        this.reader.unknownRules.push(buffer.bytes());
      }
    }
    for (const part of elements) {
      const f = (it: Pinned<Element>): Lasting<[Pinned<Buf>, Json][]> | null => {
        const json = it.rules;
        if (json === null) return null;
        return jsonAsObject(json);
      };
      const bufs = f(part);
      if (bufs === null) continue;
      for (const [id, value] of bufs) {
        const severity =
          value.kind === JsonKind.Array ? (value.value.length > 0 ? severityOf(value.value.room[0]) : null) : severityOf(value);
        const isOn = severity !== null && severity !== Severity.Off;
        // Also load it for a built-in rule that can hand a file back to it.
        if (isOn && this.reader.formattingRule(id.bytes()) === null) {
          const nativeRule = this.reader.nativeRule(id.bytes());
          if (nativeRule === null || nativeRule.meta.handsBack) this.reader.unknownRules.push(kept(id.bytes()));
        }
      }
    }
    this.reader.loadJsPlugins(load);
    // Which rules can't run is determined later, when the rules are read.
    this.reader.unknownRules.length = 0;
  }

  validateElements(this: Pinned<Legacy>, elements: Lasting<Pinned<Element>[]>, named: Pinned<Vec<NamedPlugin>>): void {
    for (const element of elements) {
      const name = element.name.bytes();
      const json = element.env;
      const bufs = json !== null ? jsonAsObject(json) : null;
      const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
      for (const [id] of all) {
        if (this.member(named, letters("environments"), id.bytes()) === null && !hasEnvironment(id.bytes()))
          throw new ThrownFlatConfigError(
            ConfigError.new([name, letters(':\n\tEnvironment key "'), id.bytes(), letters('" is unknown\n')]),
          );
      }
      const globals = element.globals;
      const bufs2 = globals !== null ? jsonAsObject(globals) : null;
      const bufs3: Lasting<[Pinned<Buf>, Json][]> = bufs2 !== null ? bufs2 : [];
      for (const [id, value] of bufs3) {
        if (globalFromConfigValue(value) === null) {
          const valueText = pinned(new Buf());
          writeJsString(valueText, value);
          throw new ThrownFlatConfigError(
            ConfigError.new([
              letters("ESLint configuration of global '"),
              id.bytes(),
              letters("' in "),
              name,
              letters(" is invalid:\n'"),
              valueText.bytes(),
              IS_NOT_A,
            ]),
          );
        }
      }
      const processor = element.processor;
      if (processor !== null && processor.length !== 0) {
        const processor2 = processor.bytes();
        if (this.member(named, letters("processors"), processor2) === null)
          throw new ThrownFlatConfigError(
            ConfigError.new([
              letters("ESLint configuration of processor in '"),
              name,
              letters("' is invalid: '"),
              processor2,
              letters("' was not found."),
            ]),
          );
      }
      const rules = element.rules;
      const bufs4 = rules !== null ? jsonAsObject(rules) : null;
      const bufs5: Lasting<[Pinned<Buf>, Json][]> = bufs4 !== null ? bufs4 : [];
      for (const [id, value] of bufs5) {
        const hasPlugin = (id: Bytes): boolean => namedHas(named, id);
        const formattingRule = this.reader.formattingRule(id.bytes());
        const definition: Definition =
          formattingRule !== null ? { kind: DefinitionKind.Missing } : definitionOf(id.bytes(), hasPlugin, this.reader.jsPlugins.all());
        let result: Severity;
        try {
          result = validateRule(id.bytes(), value, definition);
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          throw new ThrownFlatConfigError(ConfigError.new([name, letters(":\n\t"), e.error.bytes()]));
        }
      }
    }
  }

  /**
   * Reads `flat`, a flat config object without `files`, and restricts it to the files that match all of `criteria`.
   * That doesn't make ESLint lint those files.
   */
  object(this: Pinned<Legacy>, flat: Json, criteria: Lasting<Pinned<Criterion>[]>, basePath: Bytes): ConfigObject {
    if (criteria.length !== 0) {
      let alternatives: Pinned<Vec<Pinned<Vec<Json>>>> = vecOf([new Vec<Json>()]);
      // One pattern of each criterion has to match. In a flat config, each alternative is a list of patterns that
      // all have to match.
      for (const criterion of criteria) {
        const all = alternatives.all();
        const vec = pinned(new Vec<Pinned<Vec<Json>>>());
        for (const part of all) {
          for (const file of criterion.files.all()) {
            const all = pinned(vecOf(part.all().map(x => jsonClone(x))));
            all.push(jsonClone(file));
            vec.push(all);
          }
        }
        alternatives = vec;
      }
      const all = alternatives.all();
      const vec = pinned(new Vec<Json>());
      vec.reserve(all.length);
      for (const item of all) vec.push({ kind: JsonKind.Array, value: item });
      const ref = new Ref<Json>(flat);
      put(ref, letters("files"), { kind: JsonKind.Array, value: vec });
      flat = ref.value;
      const ignores = pinned(new Vec<Json>());
      for (const part of criteria) {
        for (const item of vecOf(part.excluded.all().map(x => jsonClone(x))).all()) ignores.push(item);
      }
      if (ignores.length !== 0) {
        const ref = new Ref<Json>(flat);
        put(ref, letters("ignores"), { kind: JsonKind.Array, value: ignores });
        flat = ref.value;
      }
      // ESLint also matches the base name of a file outside the base path.
      if (!criteria.every(x => x.matchesBaseNameOnly)) {
        const ref = new Ref<Json>(flat);
        put(ref, letters("basePath"), eslintrcText(basePath));
        flat = ref.value;
      }
      if (criteria.some(x => x.isFromBunfig)) {
        const ref = new Ref<Json>(flat);
        put(ref, letters("$globsOfBun"), { kind: JsonKind.Bool, value: true });
        flat = ref.value;
      }
    }
    const read = pinned(this.reader.object(flat));
    const files = read.files;
    const count = bitOf(files !== null);
    for (let i = 0; i < count; i++) {
      for (const part of files!.all()) {
        for (const item of part.all()) item.isUniversal = true;
      }
    }
    return read.moved();
  }

  /** `.gitignore` lines in `basePath`. */
  ignorePatterns(this: Pinned<Legacy>, lines: Lasting<Bytes[]>, basePath: Bytes): void {
    if (lines.length !== 0) {
      const all = mappedList<Bytes, Pinned<Buf>>(lines, item => Buf.of(item));
      this.ignored.push(new IgnorePattern(all.moved(), lintPathsResolve(this.reader.basePath.bytes(), basePath)));
    }
  }

  /**
   * `IgnorePattern.createIgnore`: `DotPatterns`, which `Dotfiles.Linted` skips, and then all the other lines. Two
   * consecutive lists behave like one combined list, because the last matching line decides.
   */
  ignores(this: Pinned<Legacy>): [Pinned<ConfigObject>, Pinned<ConfigObject>] {
    const basePath = commonAncestor(this.ignored.all());
    const lines = pinned(new Vec<Pinned<Buf>>());
    for (const item of this.ignored.all()) item.addLinesRelativeTo(basePath, lines);
    const bufs = lines.all();
    const lines2 = pinned(new Vec<Bytes>());
    lines2.reserve(bufs.length);
    for (const buf of bufs) lines2.push(buf.bytes());
    const lines3 = IGNORES_TABLE;
    const basePath2 = pinned(Buf.of(basePath));
    const ignoreLines = IgnoreLines.ofEslint8(lines3);
    const configObject = pinned(
      new ConfigObject(
        basePath2,
        /* files */ null,
        /* ignores */ null,
        ignoreLines,
        /* isGlobalIgnores */ true,
        /* ignoresInsideOnly */ false,
        /* languageOptions */ { kind: JsonKind.Null },
        /* linterOptions */ { kind: JsonKind.Null },
        /* settings */ null,
        new Records<RuleSetting>(),
        /* plugins */ new Vec<Bytes>(),
        /* foreignPlugins */ new Vec<Bytes>(),
        /* jsPlugins */ new Vec<u32>(),
        /* printedPlugins */ new Vec<Bytes>(),
        /* error */ null,
        /* language */ null,
        /* processor */ null,
        /* processorLocation */ null,
        /* source */ null,
        /* parserLocation */ null,
        /* changesLinter */ false,
        /* requiredFramework */ 0,
        /* overridePluginSets */ null,
        /* withoutRules */ new Vec<LintRulePlugin>(),
      ),
    );
    const lines4 = lines2.all();
    const basePath3 = pinned(Buf.of(basePath));
    const ignoreLines2 = IgnoreLines.ofEslint8(lines4);
    const configObject2 = pinned(
      new ConfigObject(
        basePath3,
        /* files */ null,
        /* ignores */ null,
        ignoreLines2,
        /* isGlobalIgnores */ true,
        /* ignoresInsideOnly */ false,
        /* languageOptions */ { kind: JsonKind.Null },
        /* linterOptions */ { kind: JsonKind.Null },
        /* settings */ null,
        new Records<RuleSetting>(),
        /* plugins */ new Vec<Bytes>(),
        /* foreignPlugins */ new Vec<Bytes>(),
        /* jsPlugins */ new Vec<u32>(),
        /* printedPlugins */ new Vec<Bytes>(),
        /* error */ null,
        /* language */ null,
        /* processor */ null,
        /* processorLocation */ null,
        /* source */ null,
        /* parserLocation */ null,
        /* changesLinter */ false,
        /* requiredFramework */ 0,
        /* overridePluginSets */ null,
        /* withoutRules */ new Vec<LintRulePlugin>(),
      ),
    );
    return [configObject, configObject2];
  }

  /** An element's `rules`. */
  settings(this: Pinned<Legacy>, rules: Json, named: Pinned<Vec<NamedPlugin>>): Records<RuleSetting> {
    const settings = pinned(new Records<RuleSetting>());
    const bufs = jsonAsObject(rules);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [id, value] of all) {
      const jsons: Lasting<Json[]> = value.kind === JsonKind.Array ? value.value.all() : [value];
      const severity = jsons.length > 0 ? severityOf(jsons[0]) : null;
      if (severity === null) continue;
      const options2: Lasting<Json[]> = 1 <= jsons.length ? subarray(jsons, 1) : [];
      const options = options2.length === 0 ? pinned(new Vec<Json>()) : pinned(migrateOptions(this.defaults, id.bytes(), options2));
      const severity2: Json = { kind: JsonKind.Number, value: severity as number };
      const optionsJsons = options.all();
      const vec = pinned(new Vec<Json>());
      for (const item of [severity2] as const) vec.push(item);
      vec.add(optionsJsons);
      const value2: Json = { kind: JsonKind.Array, value: vec };
      // It keeps its name as written, because the error message about it shows that name.
      if (lacksRule(id.bytes(), id => namedHas(named, id), this.reader.jsPlugins.all())) {
        const ruleSetting = RuleSetting.new(id.bytes(), value2);
        if (ruleSetting !== null) settings.push(ruleSetting);
        continue;
      }
      const one: Json = { kind: JsonKind.Object, value: vecOf<[Pinned<Buf>, Json]>([[id.clone(), value2]]) };
      settings.add(this.reader.rules(one).all());
    }
    return settings.moved();
  }

  /** Adds the objects that represent `element`. */
  convert(this: Pinned<Legacy>, element: Pinned<Element>, named: Pinned<Vec<NamedPlugin>>): void {
    if (this.options.ignore) {
      const all = element.ignorePatterns.all();
      const patterns = pinned(new Vec<Bytes>());
      patterns.reserve(all.length);
      for (const item of all) patterns.push(item.bytes());
      this.ignorePatterns(patterns.all(), element.basePath);
    }
    const flat = pinned(new Vec<[Bytes, Json]>());
    const languageOptions = pinned(new Vec<[Bytes, Json]>());
    // The data for `resolve`.
    const own = pinned(new Vec<[Bytes, Json]>());
    const parser = element.parser;
    if (parser !== null) {
      languageOptions.push([letters("parser"), jsonClone(parser.name)]);
      const error = parser.error;
      own.push([letters("parserError"), error !== null ? eslintrcText(error.bytes()) : { kind: JsonKind.Null }]);
      // Set it even if there's none, so an earlier element's `$parser` no longer applies.
      const json = parser.location;
      const json2 = json !== null ? jsonClone(json) : null;
      flat.push([letters("$parser"), json2 ?? { kind: JsonKind.Null }]);
    }
    let error: Pinned<Buf> | null = null;
    const uses = element.plugins;
    if (uses !== null) {
      // `loadJsPlugins` has already recorded their locations.
      const plugins = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (const use of uses.all()) {
        const at = use.plugin;
        let answer: Json | null;
        if (!(at instanceof ThrownEslintrcThrown)) {
          answer = this.answer(at);
        } else {
          const thrown = at.error;
          if (error === null) error = thrown.message.clone();
          answer = null;
        }
        const json = answer !== null ? jsonGet(answer, letters("name")) : null;
        const name = json !== null ? jsonClone(json) : null;
        plugins.push([use.id.clone(), name ?? { kind: JsonKind.Null }]);
      }
      flat.push([letters("plugins"), { kind: JsonKind.Object, value: plugins }]);
    }
    const all: Lasting<[Bytes, Json | null][]> = [
      [letters("$env"), element.env],
      [letters("globals"), element.globals],
      [letters("parserOptions"), element.parserOptions],
    ];
    for (const [key, value] of all) {
      const json = value !== null ? jsonClone(value) : null;
      if (json !== null) languageOptions.push([key, json]);
    }
    const linterOptions = pinned(new Vec<[Bytes, Json]>());
    const value = element.noInlineConfig;
    if (value !== null) {
      linterOptions.push([letters("noInlineConfig"), { kind: JsonKind.Bool, value }]);
      own.push([letters("nameOfNoInlineConfig"), eslintrcText(element.name.bytes())]);
    }
    // ESLint warns about them.
    const elementValue = element.reportUnusedDisableDirectives;
    if (elementValue !== null) {
      const isOn = jsonAsBool(elementValue);
      const severity: Json = isOn !== null ? { kind: JsonKind.Number, value: bitOf(isOn) } : jsonClone(elementValue);
      linterOptions.push([letters("reportUnusedDisableDirectives"), severity]);
    }
    if (own.length !== 0) languageOptions.push([OWN, eslintrcObject(own)]);
    if (languageOptions.length !== 0) flat.push([letters("languageOptions"), eslintrcObject(languageOptions)]);
    if (linterOptions.length !== 0) flat.push([letters("linterOptions"), eslintrcObject(linterOptions)]);
    const processor = element.processor;
    if (processor !== null) {
      const processor2 = processor.bytes();
      const member = this.member(named, letters("processors"), processor2);
      if (member !== null) {
        const [at, name] = member;
        const prefix = cut(processor2, 0, processor2.length - name.length - 1);
        const json = this.answer(at);
        const json2 = json !== null ? jsonGet(json, letters("path")) : null;
        const file = json2 !== null ? jsonClone(json2) : null;
        const module = eslintrcObject(
          vecOf([
            [letters("module"), file ?? { kind: JsonKind.Null }],
            [letters("export"), { kind: JsonKind.Array, value: new Vec<Json>() }],
          ]),
        );
        flat.push([letters("processor"), eslintrcText(processor2)]);
        flat.push([
          letters("$processor"),
          eslintrcObject(
            vecOf([
              [letters("plugin"), module],
              [letters("prefix"), eslintrcText(prefix)],
              [letters("name"), eslintrcText(name)],
            ]),
          ),
        ]);
      }
    }
    const rules = element.rules;
    const settings = rules !== null ? pinned(this.settings(rules, named)) : pinned(new Records<RuleSetting>());
    // An empty override still adds its patterns to the files that are linted in a directory.
    const isEmptyElement = flat.length === 0 && settings.length === 0 && element.settings === null;
    if (isEmptyElement && element.criteria.length === 0) return;
    // `isAdditionalTargetPath`, which isn't used with `--ext`.
    const addsTargets = element.isConfig && this.options.extensions === null && !element.criteria.all().some(x => x.endsWithWildcard);
    const read = pinned(this.object(eslintrcObject(flat), element.criteria.all(), element.basePath));
    const files = read.files;
    const count = bitOf(files !== null);
    for (let i = 0; i < count; i++) {
      for (const part of files!.all()) {
        for (const item of part.all()) {
          if (!addsTargets) continue;
          item.isUniversal = false;
        }
      }
    }
    read.rules.become(settings);
    const old = element.settings;
    element.settings = null;
    read.settings = old !== null ? ConfigObject.settingsOf(old) : null;
    if (error !== null) read.error = error;
    this.reader.objects.push(read);
  }

  /**
   * `PluginConflictError`: adds an object for the files covered by two elements that load a plugin with the same
   * name from two different files.
   */
  conflicts(this: Pinned<Legacy>, elements: Lasting<Pinned<Element>[]>): void {
    for (let i = elements.length - 1; i >= 0; i--) {
      const later = elements[i];
      const plugins = later.plugins;
      const all: Lasting<Pinned<Records<PluginUse>>[]> = plugins !== null ? [plugins] : [];
      for (const part of all) {
        for (const item of part.all()) {
          const f = (legacy: Pinned<Legacy>, used: Pinned<PluginUse>): Pinned<Buf> | null => {
            const result = used.plugin;
            if (!!(result instanceof ThrownEslintrcThrown)) return null;
            const answer = legacy.answer(result);
            if (answer === null) return null;
            const json = jsonGet(answer, letters("path"));
            if (json === null) return null;
            const str = jsonAsStr(json);
            if (str === null) return null;
            return Buf.of(str);
          };
          const file = f(this, item);
          if (file === null) continue;
          const count = Math.min(elements.length, i);
          for (let i2 = count - 1; i2 >= 0; i2--) {
            const earlier = elements[i2];
            const plugins = earlier.plugins;
            const pluginUses: Lasting<Pinned<Records<PluginUse>>[]> = plugins !== null ? [plugins] : [];
            let other: Pinned<PluginUse> | null = null;
            outer4: for (const part of pluginUses) {
              for (const item2 of part.all()) {
                if (isSame(item2.id.bytes(), item.id.bytes())) {
                  other = item2;
                  break outer4;
                }
              }
            }
            if (other === null) continue;
            const f2 = (legacy: Pinned<Legacy>, used: Pinned<PluginUse>): Pinned<Buf> | null => {
              const plugin = used.plugin;
              if (!!(plugin instanceof ThrownEslintrcThrown)) return null;
              const answer = legacy.answer(plugin);
              if (answer === null) return null;
              const json = jsonGet(answer, letters("path"));
              if (json === null) return null;
              const str = jsonAsStr(json);
              if (str === null) return null;
              return Buf.of(str);
            };
            const otherFile = f2(this, other);
            if (!(otherFile !== null && !isSame(otherFile.bytes(), file.bytes()))) continue;
            // One object can't express the files that both apply to.
            const both = later.criteria.length !== 0 && earlier.criteria.length !== 0;
            if (both && !isSame(later.basePath, earlier.basePath)) continue;
            const basePath = later.criteria.length === 0 ? earlier.basePath : later.basePath;
            const criteria = pinned(new Vec<Pinned<Criterion>>());
            for (const item of earlier.criteria.all()) criteria.push(item.clone());
            for (const item of later.criteria.all()) criteria.push(item.clone());
            const read = pinned(this.object({ kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() }, criteria.all(), basePath));
            read.error = pluginConflict(item.id.bytes(), [
              [file.bytes(), item.importer.bytes()],
              [otherFile.bytes(), other.importer.bytes()],
            ]);
            this.reader.objects.push(read);
          }
        }
      }
    }
  }

  /**
   * Adds the default options of the installed typescript-eslint version, as an object like the one for
   * `ESLINT_8_DEFAULTS`, before all elements. Also rewrites the `elements`' settings for its rules for version
   * 8.
   */
  applyTypescriptEslintVersion(this: Pinned<Legacy>, named: Pinned<Vec<NamedPlugin>>, elements: Lasting<Pinned<Element>[]>): void {
    const result = named.all().find(item => isText(item.id, "@typescript-eslint")) ?? null;
    if (result === null) return;
    const f = (it: NamedPlugin): Bytes | null => {
      const json = this.answer(it.at);
      if (json === null) return null;
      const json2 = jsonGet(json, letters("version"));
      if (json2 === null) return null;
      return jsonAsStr(json2);
    };
    const version2 = f(result);
    if (version2 === null) return;
    const version = pinned(Buf.of(version2));
    let count = 0;
    for (const item of version.bytes()) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const bytes = count <= version.length ? cut(version.room, 0, count) : NOTHING;
    const major = isUtf8(bytes) ? latin1(bytes) : null;
    const major2 = major !== null ? parseU32(major, 10) : null;
    if (!(major2 !== null && major2 < 8)) return;
    const versionDefaults = jsonGet(
      parse(TYPESCRIPT_ESLINT_DEFAULTS) ?? { kind: JsonKind.Null },
      major2 <= 5 ? letters("5") : letters("6"),
    );
    const settings = pinned(new Vec<[Pinned<Buf>, Json]>());
    const bufs = versionDefaults !== null ? jsonAsObject(versionDefaults) : null;
    const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [name, options] of bufs2) {
      const id = pinned(concat(letters("@typescript-eslint/"), name.bytes()));
      const ref = new Ref<Json>(this.defaults);
      put(ref, id.bytes(), jsonClone(options));
      this.defaults = ref.value;
      settings.push([id, offWith(options)]);
    }
    const read = pinned(this.reader.object(eslintrcObject(vecOf([[letters("rules"), { kind: JsonKind.Object, value: settings }]]))));
    this.reader.objects.push(read);
    this.reader.defaults = this.reader.objects.length;
    this.typescriptEslint = major2;
    for (const rules of elements) {
      if (rules.rules === null) continue;
      const rules2 = rules.rules;
      if (rules2.kind !== JsonKind.Object) continue;
      const rules3 = rules2.value;
      const bufs = rules3.all();
      for (let i = 0; i < bufs.length; i++) {
        const id = bufs[i][0];
        const ref = new Ref<Json>(bufs[i][1]);
        migrateSettingToV8(major2, id.bytes(), ref);
        bufs[i] = [bufs[i][0], ref.value];
      }
    }
    this.reader.note([letters("typescript-eslint "), version.bytes(), IS_INSTALLED_BUN]);
  }

  /** Adds an object for all files with what `resolve` needs to know about the whole list. */
  summary(this: Pinned<Legacy>, named: Pinned<Vec<NamedPlugin>>): void {
    const environments = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of named.all()) {
      const id = item.id;
      const answer = this.answer(item.at);
      let pluginEnvironments: Lasting<[Pinned<Buf>, Json][]> | null;
      if (answer !== null) {
        const f = (it: Json): Lasting<[Pinned<Buf>, Json][]> | null => {
          const json = jsonGet(it, letters("environments"));
          if (json === null) return null;
          return jsonAsObject(json);
        };
        pluginEnvironments = f(answer);
      } else {
        pluginEnvironments = null;
      }
      const bufs: Lasting<[Pinned<Buf>, Json][]> = pluginEnvironments !== null ? pluginEnvironments : [];
      for (const [name, environment] of bufs) environments.push([concat(id, letters("/"), name.bytes()), jsonClone(environment)]);
    }
    const list = mappedList<NamedPlugin, Json>(named.all(), item => eslintrcText(item.id));
    const json = jsonClone(this.defaults);
    const typescriptEslint = this.typescriptEslint;
    const own = eslintrcObject(
      vecOf([
        [letters("plugins"), { kind: JsonKind.Array, value: list }],
        [letters("environments"), { kind: JsonKind.Object, value: environments }],
        [letters("defaults"), json],
        [
          letters("typescriptEslint"),
          typescriptEslint !== null ? { kind: JsonKind.Number, value: typescriptEslint } : { kind: JsonKind.Null },
        ],
      ]),
    );
    const summary = eslintrcObject(vecOf([[letters("languageOptions"), eslintrcObject(vecOf<[Bytes, Json]>([[OWN, own]]))]]));
    const read = pinned(this.reader.object(summary));
    this.reader.objects.push(read);
  }
}

/** The `languageOptions` key under which the objects store data that's only for `resolve`. */
const OWN: Bytes = bytesOf("$eslint8");

function mergeValues(earlier: Ref<Json>, later: Json): void {
  const earlier2 = earlier.value;
  if (earlier2.kind === JsonKind.Object && later.kind === JsonKind.Object) {
    const before = earlier2.value;
    const after = later.value;
    const merged = pinned(roomy<[Pinned<Buf>, Json]>(before.length + after.length));
    for (const item of after.all()) {
      if (!!isText(item[0].bytes(), "__proto__")) continue;
      const [key, later2] = item;
      const bufs = before.all();
      const found = positionFrom(0, bufs.length, i => isSame(bufs[i][0].bytes(), key.bytes()));
      const entry = found !== null ? before.remove(found) : null;
      let buf: [Pinned<Buf>, Json];
      if (entry !== null) {
        let entry2 = entry;
        const ref = new Ref<Json>(entry2[1]);
        mergeValues(ref, later2);
        entry2 = [entry2[0], ref.value];
        buf = entry2;
      } else {
        buf = [key.clone(), jsonClone(later2)];
      }
      merged.push(buf);
    }
    merged.add(before.all());
    before.length = 0;
    before.become(merged);
    return;
  }
  if (earlier2.kind === JsonKind.Array && later.kind === JsonKind.Array) {
    const before = earlier2.value;
    const after = later.value;
    const all = after.all();
    for (let at = 0; at < all.length; at++) {
      const later2 = all[at];
      if (at < before.length) {
        const ref = new Ref<Json>(before.room[at]);
        mergeValues(ref, later2);
        before.room[at] = ref.value;
      } else {
        before.push(jsonClone(later2));
      }
    }
    return;
  }
  if (earlier2.kind === JsonKind.Array && later.kind === JsonKind.Object) {
    const before = earlier2.value;
    // ESLint iterates an array's keys like an object's.
    const all = before.taken().all();
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec.reserve(all.length);
    for (let i = 0; i < all.length; i++) vec.push([Buf.ofText(String(i)), all[i]]);
    earlier.value = { kind: JsonKind.Object, value: vec } as Json;
    mergeValues(earlier, later);
    return;
  }
  earlier.value = jsonClone(later);
}

/**
 * `mergeWithoutOverwrite(later, earlier)`, with the result in `earlier`: lists are merged item by item, and the keys
 * of `later` come first. The order of `env` decides which environment sets the ECMAScript version.
 */
export function mergeInto(earlier: Ref<Json>, later: Json): void {
  if (later.kind !== JsonKind.Object) return;
  if (earlier.value.kind !== JsonKind.Object) earlier.value = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } as Json;
  mergeValues(earlier, later);
}

/**
 * `mergeRuleConfigs(later, earlier)`, with the result in `earlier`. A setting that's only a severity keeps the
 * previous setting's options. The rules of `later` come first, which is the order they run in.
 */
export function mergeRules(earlier: Pinned<Records<RuleSetting>>, later: Lasting<RuleSetting[]>): void {
  const merged = pinned(roomyRecords<RuleSetting>(earlier.length + later.length));
  for (const item of later) {
    const all = earlier.all();
    const found = positionFrom(0, all.length, i => isSame(all[i].id, item.id));
    const before: Pinned<RuleSetting> | null = found !== null ? earlier.remove(found) : null;
    let new_: Pinned<RuleSetting>;
    if (before !== null && item.hasOnlySeverity) {
      before.severity = item.severity;
      new_ = before;
    } else {
      new_ = item.clone();
    }
    const ruleSettings = merged.all();
    let ruleSetting: Pinned<RuleSetting> | null = null;
    for (const ruleSetting2 of ruleSettings) {
      if (isSame(ruleSetting2.id, new_.id)) {
        ruleSetting = ruleSetting2;
        break;
      }
    }
    if (ruleSetting !== null) ruleSetting.become(new_);
    else merged.push(new_);
  }
  merged.add(earlier.all());
  earlier.length = 0;
  earlier.become(merged);
}

/** Extra data the linter needs for a file under an ESLint 8 config, beyond what a flat config expresses. */
export class Eslint8 implements Value {
  constructor(
    /** `configNameOfNoInlineConfig` */
    readonly nameOfNoInlineConfig: Inline<Pinned<Buf>>,
    /** The plugin ids of all elements. ESLint looks for a rule in all of them, whichever files they apply to. */
    readonly plugins: Inline<Pinned<Vec<Bytes>>>,
    /** `env` in ESLint's key order, and whether each is on. */
    readonly env: Inline<Pinned<Vec<[Bytes, boolean]>>>,
    /** `pluginEnvironments` */
    readonly environments: Json,
    /** `Legacy.defaults` */
    readonly defaults: Json,
    /** `Legacy.typescriptEslint` */
    readonly typescriptEslint: u32 | null,
    /** `parserOptions` as written in the files. */
    readonly parserOptions: Json,
    readonly isEspree: boolean,
    /** `Eslint8.edition` without comments. */
    public edition: u32 | ThrownVecU8,
  ) {}

  moved(): Eslint8 {
    return new Eslint8(
      this.nameOfNoInlineConfig.moved(),
      this.plugins.moved(),
      this.env.moved(),
      this.environments,
      this.defaults,
      this.typescriptEslint,
      this.parserOptions,
      this.isEspree,
      this.edition,
    );
  }

  /** `getEnv(name).parserOptions` */
  environmentParserOptions(this: Pinned<Eslint8>, environment: Bytes): Json | null {
    const pluginEnvironment = jsonGet(this.environments, environment);
    if (pluginEnvironment !== null) {
      const json = jsonGet(pluginEnvironment, letters("parserOptions"));
      return json !== null ? jsonClone(json) : null;
    }
    const version = environmentEcmaVersion(environment);
    if (version !== null) return eslintrcObject(vecOf([[letters("ecmaVersion"), { kind: JsonKind.Number, value: version }]]));
    if (isText(environment, "node") || isText(environment, "commonjs")) {
      const features = eslintrcObject(vecOf([[letters("globalReturn"), { kind: JsonKind.Bool, value: true }]]));
      return eslintrcObject(vecOf([[letters("ecmaFeatures"), features]]));
    }
    return null;
  }

  /** The enabled environments for a file whose `/* eslint-env * /` comments list `inFile`, in ESLint's order. */
  enabled(this: Pinned<Eslint8>, inFile: Lasting<Bytes[]>): Vec<Bytes> {
    const all = this.env.all();
    const vec = pinned(new Vec<[Bytes, boolean]>());
    vec.reserve(all.length);
    for (const item of all) vec.push([item[0], item[1]]);
    for (const name of inFile) {
      const bytess = vec.all();
      let existing: One<[Bytes, boolean]> | null = null;
      for (let i = 0; i < bytess.length; i++) {
        if (isSame(bytess[i][0], name)) {
          existing = oneOf(bytess, i);
          break;
        }
      }
      if (existing !== null) existing[0] = [existing[0][0], true];
      else vec.push([name, true]);
    }
    const bytess = vec.all();
    const vec2 = pinned(new Vec<Bytes>());
    for (const item of bytess) {
      if (!item[1]) continue;
      vec2.push(item[0]);
    }
    return vec2.moved();
  }

  /** `resolveParserOptions` */
  resolveParserOptions(this: Pinned<Eslint8>, inFile: Lasting<Bytes[]>): Json {
    let options: Json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } as Json;
    for (const environment of this.enabled(inFile).all()) {
      const environmentOptions = this.environmentParserOptions(environment);
      if (environmentOptions !== null) {
        const ref = new Ref<Json>(options);
        ref.value = deepMergeInto(ref.value, environmentOptions);
        options = ref.value;
      }
    }
    const ref = new Ref<Json>(options);
    ref.value = deepMergeInto(ref.value, this.parserOptions);
    options = ref.value;
    const json = jsonGet(options, letters("sourceType"));
    const bytes = json !== null ? jsonAsStr(json) : null;
    if (bytes !== null && isText(bytes, "module")) {
      const json = jsonGet(options, letters("ecmaFeatures"));
      const json2 = json !== null ? jsonClone(json) : null;
      let features: Json = json2 ?? { kind: JsonKind.Null };
      const ref = new Ref<Json>(features);
      put(ref, letters("globalReturn"), { kind: JsonKind.Bool, value: false });
      features = ref.value;
      const ref2 = new Ref<Json>(options);
      put(ref2, letters("ecmaFeatures"), features);
      options = ref2.value;
    }
    // `normalizeEcmaVersion`, which compares a string as the number it converts to.
    const json2 = jsonGet(options, letters("ecmaVersion"));
    let number: number | null;
    if (json2 !== null && json2.kind === JsonKind.String && isText(json2.value.bytes(), "latest") && this.isEspree) {
      number = 15;
    } else if (json2 !== null && json2.kind === JsonKind.Number) {
      number = json2.value;
    } else if (json2 !== null && json2.kind === JsonKind.String) {
      const version = json2.value;
      const bytes = trimAscii(version.bytes());
      const x = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
      number = x !== null && x >= 2015 ? x : null;
    } else {
      number = null;
    }
    if (number !== null) {
      const edition: number = number >= 2015 ? number - 2009 : number;
      const ref = new Ref<Json>(options);
      put(ref, letters("ecmaVersion"), { kind: JsonKind.Number, value: edition });
      options = ref.value;
    }
    return options;
  }

  /**
   * The `ecmaVersion` that acorn uses for a file whose `/* eslint-env * /` comments list `inFile`: 3, or 5 to 15.
   * `Err` holds what espree throws about `parserOptions` before it parses anything.
   */
  withEdition(this: Pinned<Eslint8>, inFile: Lasting<Bytes[]>): u32 {
    if (inFile.length === 0) {
      const result = this.edition instanceof ThrownVecU8 ? new ThrownVecU8(this.edition.error.clone()) : this.edition;
      if (result instanceof ThrownVecU8) throw result;
      return result;
    }
    return editionOf(this.resolveParserOptions(inFile));
  }

  /** True if the installed typescript-eslint is older than 8, so the built-in rules emulate that version. */
  hasTypescriptEslintBefore8(this: Pinned<Eslint8>): boolean {
    return this.typescriptEslint !== null;
  }

  /**
   * True if ESLint has no definition for the rule named `id`. `jsPlugins` are the config's plugins whose contents
   * are known.
   */
  lacksRule(this: Pinned<Eslint8>, id: Bytes, jsPlugins: Lasting<Pinned<JsPluginRulesPlugin>[]>): boolean {
    "use inline";
    const hasPlugin = (id: Bytes): boolean => {
      return this.plugins.all().some(x => isSame(x, id));
    };
    return lacksRule(id, hasPlugin, jsPlugins);
  }

  /** ESLint's message about a comment that starts with `label` when `noInlineConfig` is on. */
  noInlineConfigMessage(this: Pinned<Eslint8>, label: Bytes, isBlock: boolean): Buf {
    let open: Bytes;
    let close: Bytes;
    if (isBlock) {
      open = letters("/*");
      close = letters("*/");
    } else {
      open = letters("//");
      close = NOTHING;
    }
    let name: Pinned<Buf>;
    if (this.nameOfNoInlineConfig.length === 0) {
      name = new Buf();
    } else {
      const name2 = this.nameOfNoInlineConfig.bytes();
      name = concat(letters(" ("), name2, letters(")"));
    }
    return concat(letters("'"), open, label, close, HAS_NO_EFFECT, name.bytes(), letters("."));
  }

  /**
   * Returns the setting that `/* eslint id: value * /` gives the rule: the severity and all its options, regardless
   * of the config files. `js` is the rule, if it belongs to a JavaScript plugin. `Err` holds ESLint's message.
   */
  inlineSetting(this: Pinned<Eslint8>, id: Bytes, value: Json, js: Pinned<RulesRule> | null): Vec<Json> {
    let json = jsonClone(value);
    const major = this.typescriptEslint;
    if (major !== null) {
      const ref = new Ref<Json>(json);
      migrateSettingToV8(major, id, ref);
      json = ref.value;
    }
    const severity = validateRule(id, json, js !== null ? { kind: DefinitionKind.Js, value: js } : { kind: DefinitionKind.Native });
    const defaults: Json = js !== null ? { kind: JsonKind.Null } : this.defaults;
    const array = jsonAsArray(json);
    const jsons = array !== null ? (1 <= array.length ? subarray(array, 1) : null) : null;
    const options2: Lasting<Json[]> = jsons !== null ? jsons : [];
    let options: Pinned<Vec<Json>>;
    if (options2.length === 0) {
      const json = jsonGet(defaults, id);
      const jsons = json !== null ? jsonAsArray(json) : null;
      options = jsons !== null ? vecOf<Json>(jsons.map(x => jsonClone(x))) : new Vec<Json>();
    } else {
      options = migrateOptions(defaults, id, options2);
    }
    const severity2: Json = { kind: JsonKind.Number, value: severity as number };
    const optionsJsons = options.all();
    const vec = pinned(new Vec<Json>());
    for (const item of [severity2] as const) vec.push(item);
    vec.add(optionsJsons);
    return vec.moved();
  }
}

/** `typeof value` */
function eslintrcTypeOf(value: Json): Bytes {
  "use inline";
  switch (value.kind) {
    case JsonKind.Bool:
      return letters("boolean");
    case JsonKind.Number:
      return letters("number");
    case JsonKind.String:
      return letters("string");
    case JsonKind.Null:
    case JsonKind.Array:
    case JsonKind.Object:
      return letters("object");
  }
}

/** espree 9's `normalizeOptions`: the `ecmaVersion` passed to acorn, which is 3 or 5 to 15. `Err` holds what it throws. */
function editionOf(options: Json): u32 {
  const other = jsonGet(options, letters("ecmaVersion"));
  let version: number;
  if (other === null) {
    version = 5;
  } else if (other !== null && other.kind === JsonKind.Number) {
    version = other.value;
  } else {
    if (other !== null && other.kind === JsonKind.String && isText(other.value.bytes(), "latest")) {
      version = 15;
    } else {
      if (other === null) unreachable();
      throw new ThrownVecU8(concat(ECMAVERSION_MUST_BE, eslintrcTypeOf(other), letters(" instead.")));
    }
  }
  const version2: number = version >= 2015 ? version - 2009 : version;
  let version3: u32 | null = null;
  for (let item = 3; item < 16; item++) {
    if (item !== 4 && item === version2) {
      version3 = item;
      break;
    }
  }
  if (version3 === null) throw new ThrownVecU8(Buf.ofText("Invalid ecmaVersion."));
  const json = jsonGet(options, letters("sourceType"));
  const sourceType = json !== null ? jsonAsStr(json) : undefined;
  if (!(
    sourceType === undefined ||
    (sourceType !== undefined &&
      sourceType !== null &&
      (isText(sourceType, "script") || isText(sourceType, "module") || isText(sourceType, "commonjs")))
  ))
    throw new ThrownVecU8(Buf.ofText("Invalid sourceType."));
  const allowsReserved = jsonGet(options, letters("allowReserved"));
  if (version3 !== 3 && allowsReserved !== null && jsonIsTruthy(allowsReserved))
    throw new ThrownVecU8(Buf.ofText("`allowReserved` is only supported when ecmaVersion is 3"));
  if (allowsReserved !== null && jsonAsBool(allowsReserved) === null)
    throw new ThrownVecU8(Buf.ofText("`allowReserved`, when present, must be `true` or `false`"));
  if (sourceType !== undefined && sourceType !== null && isText(sourceType, "module") && version3 < 6) {
    throw new ThrownVecU8(
      Buf.ofText(
        "sourceType 'module' is not supported when ecmaVersion < 2015. Consider adding `{ ecmaVersion: 2015 }` to the parser options.",
      ),
    );
  }
  return version3;
}

/**
 * Does what `_verifyWithoutProcessors` in ESLint's `Linter` does with a file's merged config before it parses. An
 * environment sets the ECMAScript version and defines variables, and the config's own settings override that. `Err`
 * means the file's parser couldn't be loaded.
 */
export function resolve(languageOptions: Ref<Json>): Eslint8 {
  const own = take(languageOptions, OWN) ?? { kind: JsonKind.Null };
  const json = jsonGet(own, letters("parserError"));
  const error = json !== null ? jsonAsStr(json) : null;
  if (error !== null) throw new ThrownVecU8(Buf.of(error));
  const json2 = jsonGet(languageOptions.value, letters("$env"));
  const env = json2 !== null ? jsonAsObject(json2) : null;
  const json3 = jsonGet(own, letters("plugins"));
  const ids = json3 !== null ? jsonAsArray(json3) : null;
  const json4 = jsonGet(own, letters("nameOfNoInlineConfig"));
  const name = json4 !== null ? jsonAsStr(json4) : null;
  const json5 = jsonGet(languageOptions.value, letters("parser"));
  const parser = json5 !== null ? jsonAsStr(json5) : null;
  const x = pinned(Buf.of(name ?? NOTHING));
  const all: Lasting<Json[]> = ids !== null ? ids : [];
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) {
    const f = (it: Json): Bytes | null => {
      const str = jsonAsStr(it);
      if (str === null) return null;
      return kept(str);
    };
    const f2 = f(item);
    if (f2 === null) continue;
    vec.push(f2);
  }
  const bufs: Lasting<[Pinned<Buf>, Json][]> = env !== null ? env : [];
  const vec2 = pinned(new Vec<[Bytes, boolean]>());
  vec2.reserve(bufs.length);
  for (const [name, value] of bufs) vec2.push([kept(name.bytes()), jsonIsTruthy(value)]);
  const json6 = jsonGet(own, letters("environments"));
  const json7 = json6 !== null ? jsonClone(json6) : null;
  const environments = json7 ?? { kind: JsonKind.Null };
  const json8 = jsonGet(own, letters("defaults"));
  const json9 = json8 !== null ? jsonClone(json8) : null;
  const defaults = json9 ?? { kind: JsonKind.Null };
  const json10 = jsonGet(own, letters("typescriptEslint"));
  const typescriptEslint = json10 !== null && json10.kind === JsonKind.Number ? u32OfFloat(json10.value) : null;
  const json11 = jsonGet(languageOptions.value, letters("parserOptions"));
  const json12 = json11 !== null ? jsonClone(json11) : null;
  const eslint = pinned(
    new Eslint8(
      /* nameOfNoInlineConfig */ x.moved(),
      /* plugins */ vec.moved(),
      /* env */ vec2.moved(),
      environments,
      defaults,
      typescriptEslint,
      /* parserOptions */ json12 ?? { kind: JsonKind.Null },
      /* isEspree */ parser === null || isText(parser, "espree"),
      /* edition */ 5,
    ),
  );
  const options = eslint.resolveParserOptions([]);
  eslint.edition = caught((): u32 => editionOf(options), ThrownVecU8);
  // `resolveGlobals`. The built-in environments' variables are added where `$env` is read.
  let globals: Json = { kind: JsonKind.Null } as Json;
  for (const environment of eslint.enabled([]).all()) {
    const pluginEnvironment = jsonGet(eslint.environments, environment);
    if (pluginEnvironment !== null) {
      const variables = jsonGet(pluginEnvironment, letters("globals"));
      if (variables !== null) {
        const ref = new Ref<Json>(globals);
        ref.value = deepMergeInto(ref.value, variables);
        globals = ref.value;
      }
    }
  }
  const configGlobals = jsonGet(languageOptions.value, letters("globals"));
  if (configGlobals !== null) {
    const ref = new Ref<Json>(globals);
    ref.value = deepMergeInto(ref.value, configGlobals);
    globals = ref.value;
  }
  if (!jsonEq(globals, { kind: JsonKind.Null })) put(languageOptions, letters("globals"), globals);
  // Here `builtin` means ES5's globals, which are always defined. In the `globals` package it means the latest
  // edition's.
  const bytess = eslint.env.all();
  const vec3 = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of bytess) {
    const name = item[0];
    if (!(!isText(name, "builtin") && jsonGet(eslint.environments, name) === null)) continue;
    const [name2, isOn] = item;
    vec3.push([Buf.of(name2), { kind: JsonKind.Bool, value: isOn }]);
  }
  put(languageOptions, letters("$env"), { kind: JsonKind.Object, value: vec3 });
  // `createLanguageOptions`
  const json13 = jsonGet(options, letters("ecmaVersion"));
  let year: number;
  if (json13 === null) {
    year = 5;
  } else {
    done2: {
      if (json13 !== null && json13.kind === JsonKind.Number) {
        const version = json13.value;
        if (version === 3 || version === 5 || version >= 2015) {
          year = version;
          break done2;
        }
      }
      if (json13 !== null && json13.kind === JsonKind.Number) {
        const version = json13.value;
        year = version + 2009;
      } else {
        year = 2024;
      }
    }
  }
  put(languageOptions, letters("ecmaVersion"), { kind: JsonKind.Number, value: year });
  // A `sourceType` that espree rejects isn't a reason to reject the config.
  const json14 = jsonGet(options, letters("sourceType"));
  const sourceType = json14 !== null ? jsonAsStr(json14) : null;
  const sourceType2 = sourceType !== null && (isText(sourceType, "module") || isText(sourceType, "commonjs")) ? sourceType : null;
  put(languageOptions, letters("sourceType"), eslintrcText(sourceType2 ?? letters("script")));
  put(languageOptions, letters("parserOptions"), options);
  return eslint.moved();
}

class ThrownEslintrcThrown {
  constructor(readonly error: Thrown) {}
}

export class ThrownLegacyFailure {
  constructor(readonly error: LegacyFailure) {}
}
