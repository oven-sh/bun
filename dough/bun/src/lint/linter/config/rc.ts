"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, int, latin1, letters, subarray } from "dough";
import { containsChar, indexOf, isNonEmptyField, split } from "../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy, sortSliceUnstableByKey, sortSlice_VecU8 } from "../../../collections/index-sort.ts";
import { usizeCmp } from "../../../common/answers.ts";
import { OfBuf, OfRulePluginAndBytes, OfStringAndString } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Severity } from "../../context.ts";
import { SuggestionKind } from "../../fix.ts";
import type { Plugin as JsPluginRulesPlugin } from "../../js-plugin/rules.ts";
import { parse } from "../../json.ts";
import { ConfigError, type Reader, ThrownFlatConfigError } from "./flat.ts";
import { IgnoreLines } from "./ignore-lines.ts";
import { ConfigObject, Pattern } from "./index.ts";
import { RuleSetting } from "./merge.ts";
import {
  CATEGORIES,
  NOT_BUILT_IN,
  NOT_DECLARATIONS,
  NOT_TYPESCRIPT,
  ONLY_SUGGESTIONS,
  TYPESCRIPT_ONLY,
  WITHOUT_FIX,
} from "./oxlint-categories.ts";
import { optionsError } from "./oxlint-options.ts";
import { find } from "./presets.ts";
import { overrideWithKeys, shapeCheck } from "./shape.ts";
import { RuleIdKind, ruleIdToVec } from "../message.ts";
import { canonicalOxlintPlugin, isOxlintRuleKey, oxlintRuleKey, oxlintWrittenName, parseRuleId } from "../registry.ts";
import { findJsRule, severityOf } from "../resolved.ts";
import { dirname, portable as lintPathsPortable, resolve } from "../../paths.ts";
import { type Meta, Plugin as LintRulePlugin, pluginFromOxlintPrefix, pluginInOxlint, pluginIsAlwaysAvailable } from "../../rule.ts";
import { hashbrownTableOrder } from "../../semantic/table-of-oxc.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, IntoValues } from "../../../model/std/collections/hash/map.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../../sema/json.ts";

const THEN_REFERENCE_RULES: Bytes = letters('" }]\n\nThen reference rules using your alias:\n\n"rules": {\n  "');

const IN_EXTENDS_OXLINT: Bytes = letters(
  '" in extends. Oxlint does not support ESLint shared configs. If this is a file path, add a file extension (e.g., ".json").',
);

const PLUGIN_INSTEAD_PROVIDE: Bytes = letters('\' plugin instead, provide a custom alias:\n\n"jsPlugins": [{ "name": "');

/** True if `word` is one of the space-separated words in `list`. */
function hasWord(list: string, word: Bytes): boolean {
  let from: usize = 0;
  while (word.length !== 0) {
    const x = from <= list.length ? indexOf(bytesNear(list.slice(from, list.length)), word) : null;
    if (x === null) break;
    const start = from + x;
    const end = from + x + word.length;
    if ((start === 0 || list.charCodeAt(start - 1) === ch(" ")) && (end >= list.length || list.charCodeAt(end) === ch(" "))) return true;
    from = start + 1;
  }
  return false;
}

/** How oxlint's `--print-config` writes the rule that `oxlintRuleKey` writes as `key`. */
function printedKey(key: Bytes): Buf {
  const [prefix, name] = parseRuleId(key);
  let plugin: Bytes;
  if (prefix.length === 1 && prefix[0] === ch("n")) plugin = letters("node");
  else if (isText(prefix, "jsx-a11y")) plugin = letters("jsx_a11y");
  else if (isText(prefix, "react-perf")) plugin = letters("react_perf");
  else return Buf.of(key);
  return concat(plugin, letters("/"), name);
}

/** The category of each oxlint rule, keyed by its oxlint plugin and its name. */
const CATEGORY_OF: Pinned<
  LazyLock<
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>>,
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>> | null,
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>>
  >
> = pinned(
  new LazyLock<
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>>,
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>> | null,
    Pinned<HashMap<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>>
  >(null, () => {
    const all = pinned(HashMap.default2<[LintRulePlugin, Bytes], string, typeof OfRulePluginAndBytes>(OfRulePluginAndBytes));
    for (const [category, lists] of CATEGORIES) {
      for (const [prefix, names] of lists) {
        const plugin = pluginFromOxlintPrefix(bytesNear(prefix));
        if (plugin === null) continue;
        const iterator = split(bytesNear(names), letters(" "));
        for (;;) {
          const next = iterator.iteratorNext();
          if (next === null) break;
          if (!isNonEmptyField(next)) continue;
          all.findOrInsert([plugin, next], category);
        }
      }
    }
    return all;
  }),
);

/**
 * The category that oxlint puts the rule in: `correctness`, `suspicious`, `pedantic`, `perf`, `style`, `restriction`,
 * `nursery`.
 */
export function oxlintCategory(plugin: LintRulePlugin, name: string): string | null {
  const all = CATEGORY_OF.deref();
  const k = pluginInOxlint(plugin);
  return all.get([k, bytesNear(name)]);
}

/**
 * True if oxlint doesn't have the rule, so it could only run it as a JavaScript plugin rule. Such a rule is a port of
 * an ESLint rule.
 */
export function isMissingInOxlint(meta: Pinned<Meta>): boolean {
  return oxlintCategory(meta.plugin, meta.name) === null;
}

/**
 * True if oxlint runs the rule on TypeScript code (`isTypescript`) or on other code. This is the part of its
 * `shouldRun` that depends on the language.
 */
export function oxlintRunsOn(meta: Pinned<Meta>, isTypescript: boolean): boolean {
  const lists = isTypescript ? NOT_TYPESCRIPT : TYPESCRIPT_ONLY;
  // oxlint lists most of the rules that typescript-eslint extends under their ESLint names.
  let found: boolean = false;
  for (const list of lists) {
    const plugin = pluginFromOxlintPrefix(bytesNear(list[0]));
    if (!(
      plugin !== null &&
      (plugin === pluginInOxlint(meta.plugin) || (plugin === LintRulePlugin.Eslint && meta.extendsBaseRule === meta.name))
    ))
      continue;
    if (hasWord(list[1], bytesNear(meta.name))) {
      found = true;
      break;
    }
  }
  return !found;
}

/**
 * Fixes that the generated lists don't describe, or not precisely enough: the plugin, the rule, the report's
 * `messageId` (empty for all of them), and how oxlint 1.87's `--fix` treats the fix. Each was verified by running
 * oxlint.
 */
const PROBED_FIXES: [
  [LintRulePlugin, string, string, SuggestionKind],
  [LintRulePlugin, string, string, SuggestionKind],
  [LintRulePlugin, string, string, SuggestionKind],
  [LintRulePlugin, string, string, SuggestionKind],
] = [
  [LintRulePlugin.Eslint, "no-unneeded-ternary", "", SuggestionKind.DangerousFix],
  [LintRulePlugin.Eslint, "no-extra-boolean-cast", "unexpectedNegation", SuggestionKind.Suggestion],
  [LintRulePlugin.Eslint, "operator-assignment", "unexpected", SuggestionKind.DangerousFix],
  [LintRulePlugin.TypeScript, "non-nullable-type-assertion-style", "", SuggestionKind.Suggestion],
];

/**
 * Rules for which tsgolint 7.0 has neither a fix nor a suggestion, whatever `oxlint --rules` claims. Each was verified
 * by running it.
 */
const PROBED_WITHOUT_FIX: [[LintRulePlugin, string], [LintRulePlugin, string]] = [
  [LintRulePlugin.TypeScript, "strict-boolean-expressions"],
  [LintRulePlugin.TypeScript, "strict-void-return"],
];

/**
 * The ESLint rules whose suggestions oxlint 1.87 only applies with `--fix-dangerously`. Each was verified by running
 * it.
 */
const DANGEROUS_SUGGESTIONS: [string, string, string] = ["eqeqeq", "radix", "require-await"];

/**
 * How an ESLint rule's fix and suggestions are reclassified with an oxlint config, so that `--fix`,
 * `--fix-suggestions` and `--fix-dangerously` change the same things as in oxlint.
 */
export class OxlintChanges implements Value {
  constructor(
    /** oxlint's rule never changes anything, whatever the flags. */
    readonly areDropped: boolean,
    /** The fix becomes a suggestion of this kind. */
    readonly fix: SuggestionKind | null,
    /** The suggestions become this kind. */
    readonly suggestions: SuggestionKind | null,
  ) {}

  static default(): OxlintChanges {
    return new OxlintChanges(false, null, null);
  }
}

/** `meta` is the rule that the report is attributed to. */
export function oxlintChanges(meta: Pinned<Meta>, messageId: string): OxlintChanges {
  if (meta.followsOxlint) return OxlintChanges.default();
  let probed: [LintRulePlugin, string, string, SuggestionKind] | null = null;
  for (const item of [PROBED_FIXES[0], PROBED_FIXES[1], PROBED_FIXES[2], PROBED_FIXES[3]] as const) {
    if (item[0] === meta.plugin && item[1] === meta.name && (item[2] === "" || item[2] === messageId)) {
      probed = item;
      break;
    }
  }
  const isDangerous =
    meta.plugin === LintRulePlugin.Eslint &&
    (meta.name === DANGEROUS_SUGGESTIONS[0] || meta.name === DANGEROUS_SUGGESTIONS[1] || meta.name === DANGEROUS_SUGGESTIONS[2]);
  let x2 = probed === null;
  if (x2) {
    const list = WITHOUT_FIX;
    let holds: boolean = false;
    for (const item of list) {
      if (pluginFromOxlintPrefix(bytesNear(item[0])) !== meta.plugin) continue;
      if (hasWord(item[1], bytesNear(meta.name))) {
        holds = true;
        break;
      }
    }
    x2 = holds;
    if (!x2) {
      const wanted: [LintRulePlugin, string] = [meta.plugin, meta.name];
      const [plugin, plugin2] = PROBED_WITHOUT_FIX;
      x2 = (wanted[0] === plugin[0] && wanted[1] === plugin[1]) || (wanted[0] === plugin2[0] && wanted[1] === plugin2[1]);
    }
  }
  let fix: SuggestionKind | null;
  if (probed !== null) {
    fix = probed[3];
  } else {
    const list = ONLY_SUGGESTIONS;
    let holds: boolean = false;
    for (const item of list) {
      if (pluginFromOxlintPrefix(bytesNear(item[0])) !== meta.plugin) continue;
      if (hasWord(item[1], bytesNear(meta.name))) {
        holds = true;
        break;
      }
    }
    fix = holds ? SuggestionKind.Suggestion : null;
  }
  return new OxlintChanges(x2, fix, isDangerous ? SuggestionKind.DangerousFix : null);
}

/** True if oxlint has a rule named `name` in any plugin. */
export function isOxlintRule(name: Bytes): boolean {
  let found: boolean = false;
  outer: for (const part of CATEGORIES) {
    for (const item of part[1]) {
      if (hasWord(item[1], name)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** True if a plugin with no built-in rules has a rule named `name`. */
export function isRuleNotBuiltIn(name: Bytes): boolean {
  return NOT_BUILT_IN.some(x => hasWord(x[2], name));
}

/**
 * The values that oxlint 1.80 accepts in `plugins`, after stripping `eslint-plugin-` or `oxlint-plugin-`. Each was
 * verified by running it.
 */
export const PLUGIN_NAMES: Lasting<Bytes[]> = [
  letters("eslint"),
  letters("react"),
  letters("react-hooks"),
  letters("react_hooks"),
  letters("unicorn"),
  letters("typescript"),
  letters("typescript-eslint"),
  letters("@typescript-eslint"),
  letters("oxc"),
  letters("deepscan"),
  letters("import"),
  letters("import-x"),
  letters("jsdoc"),
  letters("jest"),
  letters("vitest"),
  letters("jsx-a11y"),
  letters("jsx_a11y"),
  letters("nextjs"),
  letters("react-perf"),
  letters("react_perf"),
  letters("promise"),
  letters("node"),
  letters("vue"),
];

/**
 * True if oxlint reserves `name` for one of its own plugins. It treats `n` as a package, because its own plugin is
 * `node`.
 */
export function isOxlintPlugin(name: Bytes): boolean {
  return PLUGIN_NAMES.some(other => isSame(other, name));
}

/** The files that are linted by default. For the last three extensions, only the scripts in them. */
export const LINTED_FILES: Bytes = bytesOf("**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue,svelte,astro}");

/** A string, or the strings of an array. */
export function stringsOf(json: Json | null): Vec<Bytes> {
  if (json !== null && json.kind === JsonKind.String) {
    const one = json.value;
    return vecOf<Bytes>([one.bytes()]);
  }
  if (json !== null && json.kind === JsonKind.Array) {
    const all = json.value.all();
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      vec.push(str);
    }
    return vec.moved();
  }
  return new Vec<Bytes>();
}

/** `"allow"` and `"deny"` are oxlint's names for `"off"` and `"error"`. */
function withEslintSeverities(rules: Json): Json {
  const bufs = jsonAsObject(rules);
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const [id, value] of all) {
    let value2: Json;
    if (value.kind === JsonKind.Array && value.value.length !== 0) {
      const items = pinned(vecOf(value.value.all().map(x => jsonClone(x))));
      const json = items.room[0];
      const str = jsonAsStr(json);
      const next: Json =
        str !== null && isText(str, "allow")
          ? { kind: JsonKind.Number, value: 0 }
          : str !== null && isText(str, "deny")
            ? { kind: JsonKind.Number, value: 2 }
            : jsonClone(json);
      items.room[0] = next;
      value2 = { kind: JsonKind.Array, value: items };
    } else {
      const str = jsonAsStr(value);
      value2 =
        str !== null && isText(str, "allow")
          ? { kind: JsonKind.Number, value: 0 }
          : str !== null && isText(str, "deny")
            ? { kind: JsonKind.Number, value: 2 }
            : jsonClone(value);
    }
    vec.push([id.clone(), value2]);
  }
  return { kind: JsonKind.Object, value: vec };
}

/**
 * True if oxlint has a rule `name` in `plugin`, which is a name returned by `canonicalOxlintPlugin`. `key` is the
 * rule as `oxlintRuleKey` writes it.
 */
function isInOxlint(plugin: Bytes, name: Bytes, key: Bytes): boolean {
  "use inline";
  return isOxlintRuleKey(key) || NOT_BUILT_IN.some(x => isText(plugin, x[0]) && hasWord(x[2], name));
}

export class Rc implements Value {
  constructor(
    readonly reader: Inline<Pinned<Reader>>,
    /** Reads a file listed in `extends`, relative to the directory in the first argument. */
    readonly load: (a: Bytes, b: Bytes) => Json | null,
    /** `null` means JavaScript plugins are skipped. */
    public loadPlugin: ((a: Bytes, b: Bytes, c: Bytes | null) => Pinned<JsPluginRulesPlugin>) | null,
    /** `categories`. Later entries override earlier ones. */
    readonly categories: Inline<Pinned<Vec<[Pinned<Buf>, Severity]>>>,
    /** The same without the effect of `-A`, `-W` and `-D`: `$categoriesOfTheFile`, where a file has it. */
    readonly fileCategories: Inline<Pinned<Vec<[Pinned<Buf>, Severity]>>>,
    /** The `plugins` of all files and overrides. A file without `plugins` counts as typescript, unicorn and oxc. */
    readonly plugins: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** In oxlint, all files' overrides come after all files' rules. Each is stored with its `plugins`. */
    readonly overrides: Inline<Pinned<Vec<[Pinned<ConfigObject>, Pinned<Vec<Pinned<Buf>>> | null]>>>,
    /** `Config.oxlintrcOption` */
    readonly options: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** The `plugins` of all files, without those of overrides. */
    readonly filePlugins: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Each override's `rules` as written, and its `plugins`. */
    readonly overrideRules: Inline<Pinned<Vec<[Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Vec<Pinned<Buf>>>]>>>,
    /** The `plugins` of the files that have the key. */
    public namedPlugins: Pinned<Vec<Pinned<Buf>>> | null,
  ) {}

  /** Builds `languageOptions` from `env`, `globals`, `parser` and `parserOptions`. */
  languageOptions(this: Pinned<Rc>, json: Json): Json {
    const entries = pinned(new Vec<[Pinned<Buf>, Json]>());
    const all: Lasting<[Bytes, Bytes][]> = [
      [letters("env"), letters("$env")],
      [letters("globals"), letters("globals")],
      [letters("parser"), letters("parser")],
      [letters("parserOptions"), letters("parserOptions")],
    ];
    for (const [from, to] of all) {
      // In an `.eslintrc` these two are parser options.
      const value = jsonGet(json, from);
      if (value !== null && !jsonEq(value, { kind: JsonKind.Null })) entries.push([Buf.of(to), jsonClone(value)]);
    }
    for (const key of [letters("ecmaVersion"), letters("sourceType")] as const) {
      const json2 = jsonGet(json, letters("parserOptions"));
      const value = json2 !== null ? jsonGet(json2, key) : null;
      if (value !== null) entries.push([Buf.of(key), jsonClone(value)]);
    }
    if (entries.length === 0) return { kind: JsonKind.Null };
    return { kind: JsonKind.Object, value: entries };
  }

  /**
   * Rejects the options in `rules` (as written) that an oxlint rule doesn't accept. oxlint reports all the errors
   * together, sorted by text, even for a rule that's off.
   *
   * `plugins` are the plugins that are on here. oxlint doesn't check the options of another plugin's rule, going by
   * the name as written: with `"plugins": []` it skips `@typescript-eslint/no-unused-vars` but checks
   * `no-unused-vars`.
   */
  rejectInvalidOptions(this: Pinned<Rc>, rules: Lasting<[Bytes, Json][]>, plugins: Lasting<Pinned<Buf>[]>): void {
    const jsPlugins = this.reader.jsPlugins;
    const refusals = pinned(new Vec<Pinned<Buf>>());
    for (const [id, setting] of rules) {
      if (findJsRule(jsPlugins.all(), id) !== undefined) continue;
      const key = pinned(oxlintRuleKey(id));
      const [writtenPrefix, name] = parseRuleId(id);
      const keyPrefix = parseRuleId(key.bytes())[0];
      const plugin: Cow<Bytes, Pinned<Buf>> = writtenPrefix.length === 0 && keyPrefix.length === 0
        ? { kind: CowKind.Borrowed, value: letters("eslint") }
        : writtenPrefix.length === 0
          ? { kind: CowKind.Borrowed, value: keyPrefix }
          : canonicalOxlintPlugin(writtenPrefix);
      const isOn =
        isText(cowDeref_U8s(plugin), "eslint") ||
        plugins.some(x => isSame(cowDeref_U8s(canonicalOxlintPlugin(x.bytes())), cowDeref_U8s(plugin)));
      const array = jsonAsArray(setting);
      const options = array !== null ? (1 <= array.length ? subarray(array, 1) : null) : null;
      if (isOn && isInOxlint(cowDeref_U8s(plugin), name, key.bytes())) {
        const why = optionsError(key.bytes(), options !== null ? options : []);
        if (why !== null) {
          const name = parseRuleId(key.bytes())[1];
          const plugin2 = cowDeref_U8s(plugin);
          refusals.push(
            isText(plugin2, "eslint")
              ? concat(letters("Invalid configuration for rule `"), name, letters("`:\n"), why.bytes())
              : isText(plugin2, "jsx-a11y")
                ? concat(letters("Invalid configuration for rule `"), letters("jsx_a11y/"), name, letters("`:\n"), why.bytes())
                : isText(plugin2, "react-perf")
                  ? concat(letters("Invalid configuration for rule `"), letters("react_perf/"), name, letters("`:\n"), why.bytes())
                  : concat(letters("Invalid configuration for rule `"), plugin2, letters("/"), name, letters("`:\n"), why.bytes()),
          );
        }
      }
    }
    if (refusals.length === 0) return;
    sortSlice_VecU8(refusals.all());
    refusals.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const message = pinned(new Buf());
    let isFirst = true;
    for (const refusal of refusals.all()) {
      if (!isFirst) message.addShort(0xa0an, 2);
      isFirst = false;
      message.add(refusal.bytes());
    }
    throw new ThrownFlatConfigError(new ConfigError(message));
  }

  rules(this: Pinned<Rc>, json: Json): Records<RuleSetting> {
    const rules = jsonGet(json, letters("rules"));
    if (rules === null) return new Records<RuleSetting>();
    const rules2 = withEslintSeverities(rules);
    // All of a rule's names refer to one rule, so the file's last entry for it wins.
    if (rules2.kind === JsonKind.Object) {
      const entries = rules2.value;
      const all = entries.all();
      for (let i = 0; i < all.length; i++) {
        const id = all[i][0];
        if (findJsRule(this.reader.jsPlugins.all(), id.bytes()) === undefined) id.become(oxlintRuleKey(id.bytes()));
      }
    }
    return this.reader.rules(rules2);
  }

  /**
   * `no-shadow` and `@typescript-eslint/no-shadow` are two entries in `merged`'s table but one rule when they're
   * applied, in the order of `rules`. The later one wins.
   */
  applyLaterAliases(this: Pinned<Rc>, rules: Lasting<WrittenRule[]>): void {
    const last = pinned(HashMap.default2<Pinned<Buf>, [usize, usize], typeof OfBuf>(OfBuf));
    for (let at = 0; at < rules.length; at++) {
      const it = rules[at];
      const x = last.findOrInsert(oxlintRuleKey(it.id.bytes()), [0, 0]);
      last.rows.values.room[x] = [at, last.rows.values.room[x][1] + 1 + bitOf(it.replacedDuplicate)];
    }
    const iterator: Pinned<IntoValues<Pinned<Buf>, [usize, usize]>> = new IntoValues<Pinned<Buf>, [usize, usize]>(last.intoIter());
    const all = pinned(new Vec<[usize, usize]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next[1] <= 1) continue;
      all.push(next);
    }
    sortSliceUnstableByKey<[usize, usize], usize>(all.all(), it => it[0], usizeCmp);
    const all2 = all.all();
    const later = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const [at] of all2) {
      if (at >= rules.length) continue;
      const it = rules[at];
      later.push([it.id.clone(), jsonClone(it.setting)]);
    }
    if (later.length !== 0) {
      const json: Json = {
        kind: JsonKind.Object,
        value: vecOf<[Pinned<Buf>, Json]>([[Buf.ofText("rules"), { kind: JsonKind.Object, value: later }]]),
      };
      const rules = pinned(this.rules(json));
      this.reader.objects.push(
        new ConfigObject(
          /* basePath */ null,
          /* files */ null,
          /* ignores */ null,
          /* ignoreLines */ null,
          /* isGlobalIgnores */ false,
          /* ignoresInsideOnly */ false,
          /* languageOptions */ { kind: JsonKind.Null },
          /* linterOptions */ { kind: JsonKind.Null },
          /* settings */ null,
          rules.moved(),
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
    }
  }

  /** Loads the plugins listed in the `jsPlugins` of `json`, which is a file in `directory` or one of its overrides. */
  loadJsPlugins(this: Pinned<Rc>, json: Json, directory: Bytes): void {
    const json2 = jsonGet(json, letters("jsPlugins"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const all: Lasting<Json[]> = jsons !== null ? jsons : [];
    for (const plugin of all) {
      const str = jsonAsStr(plugin);
      let bytes: Bytes | null;
      if (str !== null) {
        bytes = str;
      } else {
        const json = jsonGet(plugin, letters("specifier"));
        bytes = json !== null ? jsonAsStr(json) : null;
      }
      const specifier = bytes ?? letters("?");
      const load = this.loadPlugin;
      if (load === null) {
        this.reader.note([letters('"jsPlugins" is not supported here, so the rules of "'), specifier, letters('" were skipped')]);
        continue;
      }
      const json = jsonGet(plugin, letters("name"));
      const alias = json !== null ? jsonAsStr(json) : null;
      let loaded: Pinned<JsPluginRulesPlugin>;
      try {
        loaded = load(directory, specifier, alias);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        throw new ThrownFlatConfigError(
          ConfigError.new([letters("Failed to load JS plugin: "), specifier, letters("\n  "), e.error.bytes()]),
        );
      }
      const name = loaded.name;
      if (PLUGIN_NAMES.some(other => isSame(other, name)))
        throw new ThrownFlatConfigError(
          ConfigError.new([
            letters("Plugin name '"),
            name,
            letters("' is reserved, and cannot be used for JS plugins.\n\nThe '"),
            name,
            letters("' plugin is built in. To use an external '"),
            name,
            PLUGIN_INSTEAD_PROVIDE,
            name,
            letters('-js", "specifier": "eslint-plugin-'),
            name,
            THEN_REFERENCE_RULES,
            name,
            letters('-js/rule-name": "error"\n}'),
          ]),
        );
      const jsPlugins = this.reader.jsPlugins;
      if (!jsPlugins.all().some(x => isSame(x.name, loaded.name))) jsPlugins.push(loaded);
    }
  }

  /**
   * Adds the objects for the file `json`, which is in `directory`. `isExtended` means another file extends it.
   * Returns its rules merged with those of the files it extends, as oxlint stores them.
   */
  file(this: Pinned<Rc>, json: Json, directory: Bytes, isExtended: boolean): Records<WrittenRule> {
    if (jsonAsObject(json) === null) throw new ThrownFlatConfigError(ConfigError.new([letters("Unexpected non-object config.")]));
    if (!isSafeToRecurse(init())) throw new ThrownFlatConfigError(ConfigError.new([letters('Too many levels of "extends".')]));
    if (isExtended) shapeCheck(json);
    // A plugin that an override lists is available everywhere.
    this.loadJsPlugins(json, directory);
    const json2 = jsonGet(json, letters("overrides"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const all: Lasting<Json[]> = jsons !== null ? jsons : [];
    for (const item of all) this.loadJsPlugins(item, directory);
    const one = jsonGet(json, letters("extends"));
    const extends_: Lasting<Json[]> = one !== null && one.kind === JsonKind.Array ? one.value.all() : one !== null ? [one] : [];
    const extendedRules = pinned(new Vec<Pinned<Records<WrittenRule>>>());
    for (const extended of extends_) {
      // An object that an `oxlint.config.ts` imported.
      if (jsonAsObject(extended) !== null) {
        extendedRules.push(this.file(extended, directory, true));
        continue;
      }
      const name = jsonAsStr(extended);
      if (name === null) continue;
      if (startsWithText(name, "eslint:"))
        throw new ThrownFlatConfigError(ConfigError.new([letters('Unsupported named config "'), name, IN_EXTENDS_OXLINT]));
      const objects = find(name);
      if (objects !== null) {
        for (const object of objects.all()) {
          const object2 = pinned(this.reader.object(object));
          this.reader.objects.push(object2);
        }
        continue;
      }
      const portable = pinned(lintPathsPortable(directory, name));
      const extended2 = this.load(directory, portable.bytes());
      if (extended2 === null)
        throw new ThrownFlatConfigError(ConfigError.new([letters('Failed to load config "'), name, letters('" to extend from.')]));
      const file = pinned(resolve(directory, portable.bytes()));
      const read = caught((): Pinned<Records<WrittenRule>> => this.file(extended2, dirname(file.bytes()), true), ThrownFlatConfigError);
      let writtenRules2: Pinned<Records<WrittenRule>>;
      try {
        if (read instanceof ThrownFlatConfigError) throw read;
        writtenRules2 = read;
      } catch (e) {
        if (!(e instanceof ThrownFlatConfigError)) throw e;
        throw new ThrownFlatConfigError(
          ConfigError.new([letters("invalid config file "), directory, letters("/"), name, letters(": "), e.error.message.bytes()]),
        );
      }
      extendedRules.push(writtenRules2);
    }
    const categories = jsonGet(json, letters("categories"));
    const ownCategories = jsonGet(json, letters("$categoriesOfTheFile")) ?? categories;
    const jsons2: Lasting<[Json | null, Pinned<Vec<[Pinned<Buf>, Severity]>>][]> = [
      [categories, this.categories],
      [ownCategories, this.fileCategories],
    ];
    for (const [categoryJson, all] of jsons2) {
      const bufs = categoryJson !== null ? jsonAsObject(categoryJson) : null;
      const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
      for (const [category, severity] of bufs2) {
        const str = jsonAsStr(severity);
        const severity2 =
          str !== null && isText(str, "allow") ? Severity.Off : str !== null && isText(str, "deny") ? Severity.Error : severityOf(severity);
        if (severity2 === null)
          throw new ThrownFlatConfigError(
            ConfigError.new([letters('Key "categories": Key "'), category.bytes(), letters('": Expected severity.')]),
          );
        all.retain(it => !isSame(it[0].bytes(), category.bytes()));
        all.push([category.clone(), severity2]);
      }
    }
    const named = this.pluginNames(json);
    if (named !== null) {
      if (this.namedPlugins === null) this.namedPlugins = new Vec<Pinned<Buf>>();
      const list = this.namedPlugins;
      for (const item of named.all()) list.push(item.clone());
    }
    const plugins = named ?? pinned(vecOf([Buf.ofText("typescript"), Buf.ofText("unicorn"), Buf.ofText("oxc")]));
    for (const plugin of plugins.all()) this.filePlugins.push(plugin.clone());
    for (const plugin of plugins.all()) this.plugins.push(plugin.clone());
    // All patterns are relative to the extending file.
    const isRootFile = !isExtended;
    const ignorePatterns = pinned(stringsOf(jsonGet(json, letters("ignorePatterns"))));
    if (ignorePatterns.length !== 0 && isRootFile) {
      const ignoreLines = IgnoreLines.ofOxlint(ignorePatterns.all());
      this.reader.objects.push(
        new ConfigObject(
          /* basePath */ null,
          /* files */ null,
          /* ignores */ null,
          ignoreLines,
          /* isGlobalIgnores */ true,
          /* ignoresInsideOnly */ true,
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
    }
    const json3 = jsonGet(json, letters("options"));
    const bufs = json3 !== null ? jsonAsObject(json3) : null;
    const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    for (const [name, value] of bufs2) {
      this.options.retain(it => !isSame(it[0].bytes(), name.bytes()));
      this.options.push([name.clone(), jsonClone(value)]);
    }
    const linterOptions = pinned(new Vec<[Pinned<Buf>, Json]>());
    const bytess: Lasting<Bytes[]> = [letters("noInlineConfig"), letters("reportUnusedDisableDirectives")];
    for (const key of bytess) {
      const json2 = jsonGet(json, key);
      let value: Json | null;
      if (json2 !== null) {
        value = json2;
      } else {
        const json2 = jsonGet(json, letters("options"));
        value = json2 !== null ? jsonGet(json2, key) : null;
      }
      if (value !== null) {
        const str = jsonAsStr(value);
        const value2: Json = str !== null && isText(str, "deny") ? { kind: JsonKind.Number, value: 2 } : jsonClone(value);
        linterOptions.push([Buf.of(key), value2]);
      }
    }
    const rules = pinned(this.rules(json));
    const base = pinned(
      new ConfigObject(
        /* basePath */ null,
        /* files */ null,
        /* ignores */ null,
        /* ignoreLines */ null,
        /* isGlobalIgnores */ false,
        /* ignoresInsideOnly */ false,
        /* languageOptions */ { kind: JsonKind.Null },
        /* linterOptions */ { kind: JsonKind.Null },
        /* settings */ null,
        rules.moved(),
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
    if (isRootFile) {
      base.languageOptions = this.languageOptions(json);
      // oxlint's default, which an `env` replaces and an override adds to. An extended file's `env` doesn't
      // count.
      const json2 = jsonGet(json, letters("env"));
      if (json2 === null || jsonEq(json2, { kind: JsonKind.Null })) {
        const builtin: Json = {
          kind: JsonKind.Object,
          value: pinned(vecOf([[Buf.ofText("builtin"), { kind: JsonKind.Bool, value: true }]])),
        };
        if ((base.languageOptions as Json).kind !== JsonKind.Object) {
          base.languageOptions = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() } as Json;
        }
        const languageOptions = base.languageOptions as Json;
        if (languageOptions.kind === JsonKind.Object) languageOptions.value.push([Buf.ofText("$env"), builtin]);
      }
      const json3 = jsonGet(json, letters("settings"));
      const json4 = json3 !== null ? jsonClone(json3) : null;
      base.settings = json4 !== null ? ConfigObject.settingsOf(json4) : null;
      base.linterOptions = { kind: JsonKind.Object, value: linterOptions } as Json;
    }
    this.reader.objects.push(base);
    // oxlint merges from last to first.
    const isMerged = extendedRules.length !== 0;
    const extendedRulesWrittenRules = extendedRules.all();
    let own: Pinned<Records<WrittenRule>> = writtenRules(json);
    for (let i = extendedRulesWrittenRules.length - 1; i >= 0; i--) own = merged(own, extendedRulesWrittenRules[i]);
    // All files' plugins are on, or oxlint's defaults if no file lists any.
    const namedPlugins = this.namedPlugins;
    const bufs3: Pinned<Vec<Pinned<Buf>>> | null = namedPlugins !== null ? vecOf(namedPlugins.all().map(x => pinned(x.clone()))) : null;
    const on = bufs3 ?? plugins;
    if (!isExtended) {
      const ownWrittenRules = own.all();
      const ruleEntries = pinned(new Vec<[Bytes, Json]>());
      ruleEntries.reserve(ownWrittenRules.length);
      for (const ownWrittenRule of ownWrittenRules) ruleEntries.push([ownWrittenRule.id.bytes(), ownWrittenRule.setting]);
      this.rejectInvalidOptions(ruleEntries.all(), on.all());
    }
    if (isMerged && !isExtended) this.applyLaterAliases(own.all());
    const json4 = jsonGet(json, letters("overrides"));
    const jsons3 = json4 !== null ? jsonAsArray(json4) : null;
    const jsons4: Lasting<Json[]> = jsons3 !== null ? jsons3 : [];
    for (const item of jsons4) {
      const json = cowDeref2<Json>(overrideWithKeys(item));
      const files = pinned(stringsOf(jsonGet(json, letters("files"))));
      const excluded = pinned(stringsOf(jsonGet(json, letters("excludeFiles"))));
      const plugins = this.pluginNames(json);
      const bufs: Lasting<Pinned<Buf>[]> = plugins !== null ? plugins.all() : [];
      for (const buf of bufs) this.plugins.push(buf.clone());
      const json2 = jsonGet(json, letters("rules"));
      const bufs2 = json2 !== null ? jsonAsObject(json2) : null;
      const x = pinned(vecOf<[Pinned<Buf>, Json]>((bufs2 !== null ? bufs2 : []).map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
      const bufs3: Pinned<Vec<Pinned<Buf>>> | null = plugins !== null ? vecOf(plugins.all().map(x => pinned(x.clone()))) : null;
      this.overrideRules.push([x, bufs3 ?? pinned(new Vec<Pinned<Buf>>())]);
      // Overrides from bunfig.toml are marked with `$globsOfBun`. `$basePath` is bunfig.toml's directory.
      const json3 = jsonGet(json, letters("$basePath"));
      const basePath = json3 !== null ? jsonAsStr(json3) : null;
      const pattern =
        jsonGet(json, letters("$globsOfBun")) !== null
          ? (a: Bytes): Pinned<Pattern> => {
              return Pattern.ofBunfig(a);
            }
          : (a: Bytes): Pinned<Pattern> => {
              return Pattern.ofOxlint(a);
            };
      const buf: Pinned<Buf> | null = basePath !== null ? Buf.of(basePath) : null;
      const list = mappedList<Bytes, Pinned<Records<Pattern>>>(files.all(), item => recordsOver(recordsOf([pattern(item)])));
      let ignores: Pinned<Records<Pattern>> | null;
      if (excluded.length !== 0) {
        const bytess = excluded.all();
        const records = pinned(new Records<Pattern>());
        records.reserve(bytess.length);
        for (const item of bytess) records.push(pattern(item));
        ignores = records;
      } else {
        ignores = null;
      }
      const languageOptions = this.languageOptions(json);
      const json4 = jsonGet(json, letters("settings"));
      const json5 = json4 !== null ? jsonClone(json4) : null;
      const settings = json5 !== null ? ConfigObject.settingsOf(json5) : null;
      const rules = pinned(this.rules(json));
      const object = pinned(
        new ConfigObject(
          /* basePath */ buf,
          /* files */ list,
          ignores,
          /* ignoreLines */ null,
          /* isGlobalIgnores */ false,
          /* ignoresInsideOnly */ false,
          languageOptions,
          /* linterOptions */ { kind: JsonKind.Null },
          settings,
          rules.moved(),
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
      this.overrides.push([object, plugins]);
    }
    // One override at a time, starting with those of the extended files.
    if (!isExtended) {
      const bufs = this.overrideRules.all();
      for (const [overrideEntries, plugins] of bufs) {
        const overrideEntriesBufs = overrideEntries.all();
        const ruleEntries = pinned(new Vec<[Bytes, Json]>());
        ruleEntries.reserve(overrideEntriesBufs.length);
        for (const overrideEntriesBuf of overrideEntriesBufs) ruleEntries.push([overrideEntriesBuf[0].bytes(), overrideEntriesBuf[1]]);
        const vec = pinned(new Vec<Pinned<Buf>>());
        for (const item of on.all()) vec.push(item.clone());
        for (const plugin of plugins.all()) vec.push(plugin.clone());
        this.rejectInvalidOptions(ruleEntries.all(), vec.all());
      }
    }
    return own.moved();
  }

  /** The `plugins` of `json`. oxlint rejects a name it doesn't know. */
  pluginNames(this: Pinned<Rc>, json: Json): Pinned<Vec<Pinned<Buf>>> | null {
    const json2 = jsonGet(json, letters("plugins"));
    const plugins = json2 !== null ? jsonAsArray(json2) : null;
    if (plugins === null) return null;
    const names = pinned(roomy<Pinned<Buf>>(plugins.length));
    for (const pluginEntry of plugins) {
      const pluginEntry2 = jsonAsStr(pluginEntry);
      if (pluginEntry2 === null) continue;
      const name = stripPrefix(pluginEntry2, "eslint-plugin-") ?? stripPrefix(pluginEntry2, "oxlint-plugin-") ?? pluginEntry2;
      if (!PLUGIN_NAMES.some(other => isSame(other, name)))
        throw new ThrownFlatConfigError(
          ConfigError.new([
            letters("Failed to parse config with error Error(\"Unknown plugin: '"),
            pluginEntry2,
            letters("'.\", line: 0, column: 0)"),
          ]),
        );
      names.push(Buf.of(name));
    }
    return names;
  }

  /** True if `plugin`'s rules run wherever no override changes that. */
  hasPlugin(this: Pinned<Rc>, plugin: LintRulePlugin): boolean {
    "use inline";
    return pluginIsAlwaysAvailable(plugin) || isAmong(plugin, this.filePlugins.all());
  }

  /**
   * Adds a setting for each built-in rule in `lists`, which holds oxlint's plugin names, each with its rule names.
   * `of` filters the plugins.
   */
  addSettings(
    this: Pinned<Rc>,
    lists: Lasting<[string, string][]>,
    severity: Severity,
    of: (a: LintRulePlugin) => boolean,
    settings: Pinned<Records<RuleSetting>>,
  ): void {
    for (const [plugin, names] of lists) {
      const plugin2 = pluginFromOxlintPrefix(bytesNear(plugin));
      if (!(plugin2 !== null && of(plugin2))) continue;
      const iterator = split(bytesNear(names), letters(" "));
      for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
        if (name.length === 0) continue;
        const entry = this.reader.registry.getPreferring(plugin2, name, true);
        if (entry === null) continue;
        const buffer = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: entry.meta }));
        settings.push(
          new RuleSetting(
            /* id */ buffer.bytes(),
            /* plugin */ NOTHING,
            plugin2,
            severity,
            /* options */ new Vec<Json>(),
            /* hasOnlySeverity */ true,
            /* yields */ false,
            /* defaults */ new Vec<Json>(),
          ),
        );
      }
    }
  }

  /** The rules that `categories` turns on, which everything else overrides. `of` filters the plugins. */
  categoryRules(
    this: Pinned<Rc>,
    categories: Lasting<[Pinned<Buf>, Severity][]>,
    of: (a: LintRulePlugin) => boolean,
  ): Records<RuleSetting> {
    const settings = pinned(new Records<RuleSetting>());
    for (const [category, severity] of categories) {
      let found: [string, Lasting<[string, string][]>] | null = null;
      for (const item of CATEGORIES) {
        if (isText(category.bytes(), item[0])) {
          found = item;
          break;
        }
      }
      if (found !== null) {
        const lists = found[1];
        this.addSettings(lists, severity, of, settings);
      }
    }
    return settings.moved();
  }

  /**
   * The plugins [with no built-in rules](Plugin::has_no_rules) for which `categories` turns rules on. `of` filters
   * the plugins.
   */
  withoutRules(this: Pinned<Rc>, categories: Lasting<[Pinned<Buf>, Severity][]>, of: (a: LintRulePlugin) => boolean): Vec<LintRulePlugin> {
    const all = pinned(new Vec<LintRulePlugin>());
    for (const item of NOT_BUILT_IN) {
      const found = categories.some(item2 => {
        if (item2[1] === Severity.Off) return false;
        return hasWord(item[1], item2[0].bytes());
      });
      if (!found) continue;
      const oxlintPrefix = pluginFromOxlintPrefix(bytesNear(item[0]));
      if (oxlintPrefix === null) continue;
      if (!of(oxlintPrefix)) continue;
      all.push(oxlintPrefix);
    }
    return all.moved();
  }

  /**
   * The overrides, as oxlint 1.87 applies them. An override's `plugins` only apply to that override. Its `rules` can
   * list those plugins' rules, which the `rules` of the files and of other overrides can't. Where it applies,
   * `categories` turns on its plugins' rules, unless an earlier override already has. The command line's category
   * flags don't count for that, but see `ConfigObject.overridePluginSets`.
   */
  takeOverrides(this: Pinned<Rc>): Vec<Pinned<ConfigObject>> {
    const overrides = pinned(this.overrides.taken());
    const filePluginBits = pluginBits(this.filePlugins.all());
    const all = overrides.all();
    const vec = pinned(new Vec<Pinned<ConfigObject>>());
    vec.reserve(all.length);
    for (const [object, plugins] of all) {
      const overridePluginSets: [u32, u32] | null = plugins !== null ? [pluginBits(plugins.all()), filePluginBits] : null;
      object.overridePluginSets = overridePluginSets;
      const plugins2 = plugins ?? pinned(new Vec<Pinned<Buf>>());
      const isOwn = (it: LintRulePlugin): boolean => !this.hasPlugin(it) && isAmong(it, plugins2.all());
      object.rules.retain(it => {
        const builtinPlugin = it.builtinPlugin;
        return builtinPlugin === null || this.hasPlugin(builtinPlugin) || isOwn(builtinPlugin);
      });
      if (plugins2.length !== 0) {
        const rules = pinned(this.categoryRules(this.fileCategories.all(), isOwn));
        for (const rule of rules.all()) rule.yields = true;
        rules.add(object.rules.all());
        object.rules.length = 0;
        object.rules.become(rules);
        object.withoutRules.become(this.withoutRules(this.fileCategories.all(), isOwn));
      }
      vec.push(object);
    }
    return vec.moved();
  }

  /**
   * The rules that `categories` turns on for the enabled plugins, that aren't built in, and that no file mentions.
   * They're written as `oxlintRuleKey` writes them.
   */
  missingCategoryRules(this: Pinned<Rc>): Vec<Pinned<Buf>> {
    const lacking = pinned(new Vec<Pinned<Buf>>());
    for (const category of this.categories.all()) {
      if (category[1] === Severity.Off) continue;
      const category2 = category[0];
      for (const part of CATEGORIES) {
        if (!isText(category2.bytes(), part[0])) continue;
        const all = part[1];
        for (const [plugin, names] of all) {
          if (plugin !== "eslint" && !this.plugins.all().some(x => isText(cowDeref_U8s(canonicalOxlintPlugin(x.bytes())), plugin)))
            continue;
          const iterator = split(bytesNear(names), letters(" "));
          for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
            if (name.length === 0) continue;
            const oxlintPrefix = pluginFromOxlintPrefix(bytesNear(plugin));
            if (!!(oxlintPrefix !== null && this.reader.registry.getPreferring(oxlintPrefix, name, true) !== null)) continue;
            const ruleKey = pinned(oxlintRuleKey(concat(bytesNear(plugin), letters("/"), name).bytes()));
            const key = ruleKey.bytes();
            const configObjects = this.reader.objects.all();
            const configObjects2 = this.overrides.all();
            let found: boolean = false;
            outer4: {
              for (const part of configObjects) {
                for (const rule of part.rules.all()) {
                  if (isSame(rule.id, key)) {
                    found = true;
                    break outer4;
                  }
                }
              }
              for (const item of configObjects2) {
                for (const rule of item[0].rules.all()) {
                  if (isSame(rule.id, key)) {
                    found = true;
                    break outer4;
                  }
                }
              }
            }
            if (found) continue;
            lacking.push(ruleKey);
          }
        }
      }
    }
    return lacking.moved();
  }

  /**
   * Returns what oxlint's `--print-config` prints for the file `json`: its contents, plus the plugins of the files
   * it extends and the rules that are on where no override applies. `categoriesAt` is the index of the object with
   * the categories' rules.
   */
  printed(this: Pinned<Rc>, json: Json, categoriesAt: usize): Vec<[Pinned<Buf>, Json]> {
    const rules = pinned(new Vec<[Pinned<Buf>, Pinned<RuleSetting>]>());
    const ruleIndexByKey = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const all = this.reader.objects.all();
    for (let at = 0; at < all.length; at++) {
      const object = all[at];
      for (const rule of object.rules.all()) {
        if (!(
          (at !== categoriesAt || rule.severity !== Severity.Off) &&
          (rule.builtinPlugin === null || this.hasPlugin(rule.builtinPlugin))
        ))
          continue;
        if (!(rule.builtinPlugin !== null || findJsRule(this.reader.jsPlugins.all(), rule.id) === undefined)) continue;
        const key = pinned(oxlintRuleKey(rule.id));
        const ruleIndex = ruleIndexByKey.lookUp(key);
        if (ruleIndex !== undefined) {
          rules.room[ruleIndex] = [rules.room[ruleIndex][0], rule];
        } else {
          ruleIndexByKey.insert(key.clone(), rules.length);
          rules.push([printedKey(key.bytes()), rule]);
        }
      }
    }
    // ESLint's rules come first.
    mergeSortSliceBy<[Pinned<Buf>, Pinned<RuleSetting>]>(rules.all(), (a, b) => {
      const ruleId = parseRuleId(a[0].bytes());
      const ruleId2 = parseRuleId(b[0].bytes());
      return orderOfBytes(ruleId[0], ruleId2[0]) || orderOfBytes(ruleId[1], ruleId2[1]);
    });
    const bufs = rules.all();
    const json2 = jsonGet(json, letters("categories"));
    const fileCategoryJson = json2 !== null ? jsonAsObject(json2) : null;
    const settings = parse(PRINTED_SETTINGS) ?? { kind: JsonKind.Null };
    if (settings.kind === JsonKind.Object) {
      const known = settings.value;
      const bufs = known.all();
      for (let i = 0; i < bufs.length; i++) {
        const plugin = bufs[i][0];
        const json2 = jsonGet(json, letters("settings"));
        const own = json2 !== null ? jsonGet(json2, plugin.bytes()) : null;
        const x = bufs[i][1];
        if (!(x.kind === JsonKind.Object && own !== null)) continue;
        const defaults = x.value;
        const defaultsBufs = defaults.all();
        for (let i2 = 0; i2 < defaultsBufs.length; i2++) {
          const key = defaultsBufs[i2][0];
          const own2 = jsonGet(own, key.bytes());
          if (own2 !== null) {
            const next = jsonClone(own2);
            defaultsBufs[i2] = [defaultsBufs[i2][0], next];
          }
        }
      }
    }
    const json3 = jsonGet(json, letters("overrides"));
    const overrides = json3 !== null ? jsonAsArray(json3) : null;
    const jsons: Lasting<Json[]> = overrides !== null ? overrides : [];
    const overrides2 = pinned(new Vec<Json>());
    overrides2.reserve(jsons.length);
    for (const json of jsons) {
      const patterns = printedPatterns(json, letters("files"));
      const jsonPrintedPatterns = printedPatterns(json, letters("excludeFiles"));
      const json2 = jsonGet(json, letters("env"));
      const it = json2 !== null ? jsonClone(json2) : null;
      const json3 = it ?? { kind: JsonKind.Null };
      const globals = printedGlobals(json) ?? { kind: JsonKind.Null };
      const json4 = jsonGet(json, letters("plugins"));
      const it2 = json4 !== null ? jsonClone(json4) : null;
      const json5 = it2 ?? { kind: JsonKind.Null };
      const json6 = jsonGet(json, letters("jsPlugins"));
      const entries: Lasting<[Bytes, Json | null][]> = [
        [letters("files"), patterns],
        [letters("excludeFiles"), jsonPrintedPatterns],
        [letters("env"), json3],
        [letters("globals"), globals],
        [letters("plugins"), json5],
        [letters("jsPlugins"), json6 !== null ? jsonClone(json6) : null],
        [letters("rules"), printedRules(json)],
      ];
      const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (const entry of entries) {
        const f = ([key, it]: [Bytes, Json | null]): [Pinned<Buf>, Json] | null => {
          if (it === null) return null;
          return [Buf.of(key), it];
        };
        const buf = f(entry);
        if (buf === null) continue;
        vec.push(buf);
      }
      overrides2.push({ kind: JsonKind.Object, value: vec });
    }
    const builtin: Json = {
      kind: JsonKind.Object,
      value: pinned(vecOf([[Buf.ofText("builtin"), { kind: JsonKind.Bool, value: true }]])),
    };
    const hasOverrides = overrides2.length !== 0;
    const json4 = jsonGet(json, letters("ignorePatterns"));
    const ignored = json4 !== null ? jsonClone(json4) : null;
    const json5 = jsonGet(json, letters("$schema"));
    const json6 = json5 !== null ? jsonClone(json5) : null;
    const vec = pinned(new Vec<Json>());
    for (const item of PRINTED_PLUGINS) {
      if (!this.filePlugins.all().some(x => isSame(cowDeref_U8s(canonicalOxlintPlugin(x.bytes())), item))) continue;
      vec.push({ kind: JsonKind.String, value: pinned(Buf.of(item)) });
    }
    const json7: Json = { kind: JsonKind.Array, value: vec };
    const json8 = jsonGet(json, letters("jsPlugins"));
    const json9 = json8 !== null ? jsonClone(json8) : null;
    const vec2 = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const item of PRINTED_CATEGORIES) {
      const f = (name: Bytes): [Pinned<Buf>, Json] | null => {
        if (fileCategoryJson === null) return null;
        let found: [Pinned<Buf>, Json] | null = null;
        for (const item of fileCategoryJson) {
          if (isSame(item[0].bytes(), name)) {
            found = item;
            break;
          }
        }
        if (found === null) return null;
        const buf = this.categories.all().find(item => isSame(item[0].bytes(), name)) ?? null;
        if (buf === null) return null;
        const severity = buf[1];
        return [Buf.of(name), printedSetting(severity, [])];
      };
      const buf = f(item);
      if (buf === null) continue;
      vec2.push(buf);
    }
    const json10: Json = { kind: JsonKind.Object, value: vec2 };
    const vec3 = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec3.reserve(bufs.length);
    for (const buf of bufs) {
      const it = buf[1];
      vec3.push([buf[0], printedSetting(it.severity, it.options.all())]);
    }
    const json11: Json = { kind: JsonKind.Object, value: vec3 };
    const json12 = jsonGet(json, letters("env"));
    const json13 = json12 !== null ? jsonClone(json12) : null;
    const json14 = json13 ?? builtin;
    const vec4 = printedGlobals(json) ?? { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
    const json15: Json | null = hasOverrides ? { kind: JsonKind.Array, value: overrides2 } : null;
    const json16 = jsonGet(json, letters("options"));
    const json17 = json16 !== null ? jsonClone(json16) : null;
    const vec5 = ignored ?? { kind: JsonKind.Array, value: new Vec<Json>() };
    const json18 = jsonGet(json, letters("extends"));
    const entries: Lasting<[Bytes, Json | null][]> = [
      [letters("$schema"), json6],
      [letters("plugins"), json7],
      [letters("jsPlugins"), json9],
      [letters("categories"), json10],
      [letters("rules"), json11],
      [letters("settings"), settings],
      [letters("env"), json14],
      [letters("globals"), vec4],
      [letters("overrides"), json15],
      [letters("options"), json17],
      [letters("ignorePatterns"), vec5],
      [letters("extends"), json18 !== null ? jsonClone(json18) : null],
    ];
    const vec6 = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const entry of entries) {
      const f = ([key, it]: [Bytes, Json | null]): [Pinned<Buf>, Json] | null => {
        if (it === null) return null;
        return [Buf.of(key), it];
      };
      const buf = f(entry);
      if (buf === null) continue;
      vec6.push(buf);
    }
    return vec6.moved();
  }

  /**
   * The part of oxlint rules' `shouldRun` that depends on the kind of file, as objects that turn rules off
   * regardless of the rest of the config.
   */
  rulesByFileKind(this: Pinned<Rc>): Vec<Pinned<ConfigObject>> {
    const kinds: [[Bytes, Lasting<[string, string][]>], [Bytes, Lasting<[string, string][]>], [Bytes, Lasting<[string, string][]>]] = [
      [letters("**/*.{js,mjs,cjs,jsx}"), TYPESCRIPT_ONLY],
      [letters("**/*.{ts,mts,cts,tsx}"), NOT_TYPESCRIPT],
      [letters("**/*.d.{ts,mts,cts}"), NOT_DECLARATIONS],
    ];
    const all: Lasting<[Bytes, Lasting<[string, string][]>][]> = [kinds[0], kinds[1], kinds[2]];
    const vec = pinned(new Vec<Pinned<ConfigObject>>());
    vec.reserve(3);
    for (const [files, lists] of all) {
      const rules = pinned(new Records<RuleSetting>());
      const isOn = (it: LintRulePlugin): boolean => pluginIsAlwaysAvailable(it) || isAmong(it, this.plugins.all());
      this.addSettings(lists, Severity.Off, isOn, rules);
      const files2 = pinned(vecOf<Pinned<Records<Pattern>>>([recordsOver<Pattern>(recordsOf<Pattern>([Pattern.new(files)]))]));
      vec.push(
        new ConfigObject(
          /* basePath */ null,
          files2,
          /* ignores */ null,
          /* ignoreLines */ null,
          /* isGlobalIgnores */ false,
          /* ignoresInsideOnly */ false,
          /* languageOptions */ { kind: JsonKind.Null },
          /* linterOptions */ { kind: JsonKind.Null },
          /* settings */ null,
          rules.moved(),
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
    }
    return vec.moved();
  }
}

/** A rule as a file writes it. */
class WrittenRule implements Value {
  constructor(
    /** oxlint's `parse_rule_key` */
    readonly plugin: Inline<Pinned<Buf>>,
    readonly name: Inline<Pinned<Buf>>,
    readonly id: Inline<Pinned<Buf>>,
    public setting: Json,
    /** `merged` dropped another entry with the same name in favor of this one. */
    public replacedDuplicate: boolean,
  ) {}

  moved(): WrittenRule {
    return new WrittenRule(this.plugin.moved(), this.name.moved(), this.id.moved(), this.setting, this.replacedDuplicate);
  }

  become(this: Pinned<WrittenRule>, other: WrittenRule): void {
    this.plugin.become(other.plugin);
    this.name.become(other.name);
    this.id.become(other.id);
    this.setting = other.setting;
    this.replacedDuplicate = other.replacedDuplicate;
  }
}

/** The `rules` of `json`. */
function writtenRules(json: Json): Records<WrittenRule> {
  const json2 = jsonGet(json, letters("rules"));
  const rules = json2 !== null ? jsonAsObject(json2) : null;
  const all: Lasting<[Pinned<Buf>, Json][]> = rules !== null ? rules : [];
  const records = pinned(new Records<WrittenRule>());
  records.reserve(all.length);
  for (const [id, setting] of all) {
    const [plugin, name] = oxlintWrittenName(id.bytes());
    records.push(new WrittenRule(plugin.moved(), Buf.of(name), id.clone(), jsonClone(setting), /* replacedDuplicate */ false));
  }
  return records.moved();
}

/**
 * oxlint's `Oxlintrc::merge` for rules. The rules of `extended` that `own` doesn't list are added, and the result is
 * in the order of oxlint's hash table, as it is on x86-64.
 */
function merged(own: Pinned<Records<WrittenRule>>, extended: Pinned<Records<WrittenRule>>): Records<WrittenRule> {
  const all = own.all();
  const writtenRules = extended.all();
  const vec = pinned(new Vec<Pinned<WrittenRule> | null>());
  for (const item of all) vec.push(item);
  for (const writtenRule of writtenRules) vec.push(writtenRule);
  // The first entry for each name, in insertion order, and the names' hashes.
  const firsts = pinned(new Vec<[usize, boolean]>());
  const hashes = pinned(new Vec<u32>());
  const firstIndexByName = pinned(HashMap.default2<[string, string], usize, typeof OfStringAndString>(OfStringAndString));
  const vecWrittenRules = vec.all();
  let count = 0;
  for (const at of vecWrittenRules) {
    if (at === null) continue;
    const i = count++;
    const name = text(at.plugin.bytes());
    const name2 = text(at.name.bytes());
    const firstIndex = firstIndexByName.lookUp([name, name2]);
    let one: One<[usize, boolean]> | null;
    if (firstIndex !== undefined) {
      one = firstIndex < firsts.length ? oneOf(firsts.room, firstIndex) : null;
    } else {
      one = null;
    }
    if (one !== null) {
      const first = one;
      first[0] = [first[0][0], true];
    } else {
      firstIndexByName.insert([name, name2], firsts.length);
      const state = fxBuildHasherBuildHasher();
      state.write(bytesNear(name));
      state.writeU8(255);
      state.write(bytesNear(name2));
      state.writeU8(255);
      hashes.push(int(state.finish() & 0xffffffffn));
      firsts.push([i, at.replacedDuplicate]);
    }
  }
  const order = pinned(hashbrownTableOrder(hashes.all(), 0));
  const orderAll = order.all();
  const order2 = pinned(new Vec<[usize, boolean]>());
  for (const item of orderAll) {
    if (item >= firsts.length) continue;
    order2.push(firsts.room[item]);
  }
  const all2 = order2.all();
  const records = pinned(new Records<WrittenRule>());
  for (const item of all2) {
    const f = ([at, replacedDuplicate]: [usize, boolean]): Pinned<WrittenRule> | null => {
      if (at >= vec.length) return null;
      const it = vec.room[at];
      vec.room[at] = null;
      if (it === null) return null;
      return new WrittenRule(it.plugin.moved(), it.name.moved(), it.id.moved(), it.setting, replacedDuplicate);
    };
    const writtenRule = f(item);
    if (writtenRule === null) continue;
    records.push(writtenRule);
  }
  return records.moved();
}

function text(it: Bytes): string {
  "use inline";
  return isUtf8(it) ? latin1(it) : "";
}

/** True if `plugin` is one of `names`, which are written as in an oxlint config file. */
function isAmong(plugin: LintRulePlugin, names: Lasting<Pinned<Buf>[]>): boolean {
  return names.some(x => pluginFromOxlintPrefix(cowDeref_U8s(canonicalOxlintPlugin(x.bytes()))) === pluginInOxlint(plugin));
}

/** `names`, which are written as in an oxlint config file, as a bit set. `eslint` isn't a plugin. */
function pluginBits(names: Lasting<Pinned<Buf>[]>): u32 {
  let sum: u32 = 0;
  for (const name of names) {
    const rulePlugin = pluginFromOxlintPrefix(cowDeref_U8s(canonicalOxlintPlugin(name.bytes())));
    if (rulePlugin === null) continue;
    if (rulePlugin === LintRulePlugin.Eslint) continue;
    sum = (sum | (1 << pluginInOxlint(rulePlugin))) >>> 0;
  }
  return sum;
}

/** oxlint's plugins, in the order it prints them. */
const PRINTED_PLUGINS: Lasting<Bytes[]> = [
  letters("react"),
  letters("unicorn"),
  letters("typescript"),
  letters("oxc"),
  letters("import"),
  letters("jsdoc"),
  letters("jest"),
  letters("vitest"),
  letters("jsx-a11y"),
  letters("nextjs"),
  letters("react-perf"),
  letters("promise"),
  letters("node"),
  letters("vue"),
];

/** oxlint's categories, in the order it prints them. */
const PRINTED_CATEGORIES: Lasting<Bytes[]> = [
  letters("correctness"),
  letters("suspicious"),
  letters("pedantic"),
  letters("perf"),
  letters("style"),
  letters("restriction"),
  letters("nursery"),
];

/** `settings` as oxlint prints them when there's no config file. */
const PRINTED_SETTINGS: Bytes = bytesOf(
  '{\n  "jsx-a11y": { "polymorphicPropName": null, "components": {}, "attributes": {} },\n  "next": { "rootDir": [] },\n  "react": { "formComponents": [], "linkComponents": [], "version": null, "componentWrapperFunctions": [] },\n  "jsdoc": {\n    "ignorePrivate": false,\n    "ignoreInternal": false,\n    "ignoreReplacesDocs": true,\n    "overrideReplacesDocs": true,\n    "augmentsExtendsReplacesDocs": false,\n    "implementsReplacesDocs": false,\n    "exemptDestructuredRootsFromChecks": false,\n    "tagNamePreference": {}\n  },\n  "vitest": { "typecheck": false },\n  "jest": { "version": null }\n}',
);

/** `"deny"`, or `["deny", [..]]`. */
function printedSetting(severity: Severity, options: Lasting<Json[]>): Json {
  let severity2: Bytes;
  switch (severity) {
    case Severity.Off:
      severity2 = letters("allow");
      break;
    case Severity.Warn:
      severity2 = letters("warn");
      break;
    default:
      severity2 = letters("deny");
      break;
  }
  const severity3: Json = { kind: JsonKind.String, value: pinned(Buf.of(severity2)) };
  if (options.length === 0) return severity3;
  return {
    kind: JsonKind.Array,
    value: pinned(vecOf([severity3, { kind: JsonKind.Array, value: pinned(vecOf(options.map(x => jsonClone(x)))) }])),
  };
}

/** The `rules` of `json` as oxlint prints them in an override, which is as written. */
function printedRules(json: Json): Json {
  const json2 = jsonGet(json, letters("rules"));
  const rules = json2 !== null ? jsonAsObject(json2) : null;
  const all: Lasting<[Pinned<Buf>, Json][]> = rules !== null ? rules : [];
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of all) {
    const f = ([id, value]: [Pinned<Buf>, Json]): [Pinned<Buf>, Json] | null => {
      const setting = RuleSetting.new(id.bytes(), value);
      if (setting === null) return null;
      return [id.clone(), printedSetting(setting.severity, setting.options.all())];
    };
    const buf = f(item);
    if (buf === null) continue;
    vec.push(buf);
  }
  return { kind: JsonKind.Object, value: vec };
}

/** The `globals` of `json`, with each value normalized to the one name oxlint prints. */
function printedGlobals(json: Json): Json | null {
  const json2 = jsonGet(json, letters("globals"));
  if (json2 === null) return null;
  const bufs = jsonAsObject(json2);
  if (bufs === null) return null;
  const all = pinned(new Vec<[Pinned<Buf>, Json]>());
  all.reserve(bufs.length);
  for (const [name, value] of bufs) {
    let value2: Bytes;
    matched: {
      switch (value.kind) {
        case JsonKind.Bool:
          if (value.value) {
            value2 = letters("writable");
            break matched;
          }
          break;
        case JsonKind.String: {
          const it = value.value;
          if (isText(it.bytes(), "writable") || isText(it.bytes(), "writeable")) {
            value2 = letters("writable");
            break matched;
          }
          if (isText(value.value.bytes(), "off")) {
            value2 = letters("off");
            break matched;
          }
          break;
        }
      }
      value2 = letters("readonly");
    }
    all.push([name.clone(), { kind: JsonKind.String, value: pinned(Buf.of(value2)) }]);
  }
  return { kind: JsonKind.Object, value: all };
}

/** An override's patterns at `key`, as `GlobSet` stores them. */
function printedPatterns(json: Json, key: Bytes): Json | null {
  const json2 = jsonGet(json, key);
  if (json2 === null) return null;
  const all = stringsOf(json2).all();
  const vec = pinned(new Vec<Json>());
  vec.reserve(all.length);
  for (const item of all) {
    const rest = stripPrefix(item, "./");
    vec.push({
      kind: JsonKind.String,
      value:
        rest !== null
          ? pinned(Buf.of(rest))
          : rest === null && containsChar(item, ch("/"))
            ? pinned(Buf.of(item))
            : pinned(concat(letters("**/"), item)),
    });
  }
  return { kind: JsonKind.Array, value: vec };
}
