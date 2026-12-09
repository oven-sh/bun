"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, zeros } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { divCeil } from "../../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Records, recordsOf, recordsOver } from "../../../../rust/records.ts";
import { Vec, filled, isSameList, mappedList, pinned, reversePart, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, load64, subarray, swap, u64, wrapU64 } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { contains, containsChar, immutableLastIndexOfChar, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBytes2, OfBytesAndBoolean } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Dots } from "../../../glob/matcher.ts";
import { Candidate, Pattern as GlobPatternPattern } from "../../../glob/pattern.ts";
import { Severity } from "../../context.ts";
import { fromMinimatch } from "../../glob.ts";
import type { Processor } from "../../js-plugin/processor.ts";
import { Configured, FileSettings, type Plugin as JsPluginRulesPlugin, type RulesRule, SchemaKind } from "../../js-plugin/rules.ts";
import { parse } from "../../json.ts";
import { GlobalsFromOptions, type InferGlobals, LanguageOptions } from "../../language.ts";
import { Dialect, type Language, RejectionKind, ThrownLanguagesRejection } from "../../languages.ts";
import type { LintCache } from "./cache.ts";
import {
  DEFAULT_PATTERNS,
  type Element,
  type Eslint8,
  type IgnorePattern,
  Legacy,
  type LegacyFile,
  type LegacyKind,
  type LegacyOptions,
  type LoadedPlugin,
  eslint8Defaults,
  eslintrcObject,
  eslintrcText,
  mergeInto,
  mergeRules as configEslintrcMergeRules,
  namedOf,
  offWith,
  resolve as configEslintrcResolve,
} from "./eslintrc.ts";
import { DEFAULT_CONFIG, Reader, Semantics, addForeignPrefixes, hasUnknownResolver, read, settingsHaveUnknownResolver } from "./flat.ts";
import { Parts, build } from "./for-eslint.ts";
import type { IgnoreLines } from "./ignore-lines.ts";
import { type RuleSetting, deepMergeInto, mergeRules as configMergeMergeRules } from "./merge.ts";
import { key } from "./number-of-rules.ts";
import { LINTED_FILES, PLUGIN_NAMES, Rc, isMissingInOxlint, oxlintCategory } from "./rc.ts";
import { shapeCheck } from "./shape.ts";
import { Tables } from "../globals/index.ts";
import { RuleIdKind, ruleIdToVec, writeJsonIndented } from "../message.ts";
import { type Registry, canonicalOxlintPlugin, formattingRule, parseRuleId, replacementOf } from "../registry.ts";
import {
  ConfiguredJsRule,
  ConfiguredRule,
  FormattingRule,
  LinterOptions,
  ResolvedConfig,
  Skipped,
  findFormattingRule,
  findJsRule,
} from "../resolved.ts";
import { validateJs, withJsDefaults } from "../schema/index.ts";
import {
  absolute,
  dirname,
  isExternal,
  relativeToBase,
  relativeToBaseBeforeName,
  resolve as lintPathsResolve,
  rooted as lintPathsRooted,
} from "../../paths.ts";
import {
  type Frameworks,
  type Meta,
  Plugin as LintRulePlugin,
  pluginFromOxlintPrefix,
  pluginFromPrefix,
  pluginIsAlwaysAvailable,
} from "../../rule.ts";
import type { RuleEntry } from "../../runner.ts";
import { LineBreaks } from "../../source.ts";
import { type Cow, CowKind, cowDeref, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { DynAny } from "../../../model/core/any.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../../model/std/collections/hash/set.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsObject, jsonAsStr, jsonClone, jsonGet } from "../../../sema/json.ts";

const RULES_ENABLED_BY: Bytes = letters(' rules enabled by "categories" are not supported yet and did not run: ');

const RULE_ENABLED_BY: Bytes = letters(' rule enabled by "categories" is not supported yet and did not run: ');

const KEY_RULES_THE: Bytes = letters('Key "rules": The following rules do not support the language "');

/** A pattern in `files` or `ignores`. */
export class Pattern implements Value {
  constructor(
    /** For ESLint, the pattern without its leading `!`s. */
    readonly matcher: Inline<Pinned<GlobPatternPattern>>,
    /** The pattern starts with `!`. */
    public isNegated: boolean,
    /** The pattern starts with an odd number of `!`, which inverts the result. */
    public isInverted: boolean,
    /** The pattern starts with `#`. minimatch treats it as a comment that matches nothing. */
    public isComment: boolean,
    /** Directory paths end with `/`. minimatch lets `a` match `a/`, so ESLint patterns also try the path without the slash. */
    public matchesWithoutSlash: boolean,
    /** `*`, `!..`, `../*`, `../**`: it doesn't make ESLint lint a file that nothing else matches. */
    public isUniversal: boolean,
    /**
     * Everything it matches ends with `.` and one of these, [packed](packed_extension). Empty if that can't be
     * determined.
     */
    readonly extensions: Inline<Pinned<Vec<u64>>>,
    /**
     * It's `** /*.` plus `extensions`, so it gives the same answer for all files in a directory with the same
     * extension.
     */
    public isByExtension: boolean,
    /** It ends with `/**`, so it gives the same answer for all files in a directory. */
    public matchesWholeDirectory: boolean,
    /**
     * For a pattern like `** /*{.,_}{test,spec}.{js,ts}`, which only tests the end of the file name and has more than
     * one brace group: the parts after `** /*`, last one first, each with its alternatives. Otherwise empty.
     */
    readonly ending: Inline<Pinned<Vec<Pinned<Vec<Bytes>>>>>,
  ) {}

  moved(): Pattern {
    return new Pattern(
      this.matcher.moved(),
      this.isNegated,
      this.isInverted,
      this.isComment,
      this.matchesWithoutSlash,
      this.isUniversal,
      this.extensions.moved(),
      this.isByExtension,
      this.matchesWholeDirectory,
      this.ending.moved(),
    );
  }

  become(this: Pinned<Pattern>, other: Pattern): void {
    this.matcher.become(other.matcher);
    this.isNegated = other.isNegated;
    this.isInverted = other.isInverted;
    this.isComment = other.isComment;
    this.matchesWithoutSlash = other.matchesWithoutSlash;
    this.isUniversal = other.isUniversal;
    this.extensions.become(other.extensions);
    this.isByExtension = other.isByExtension;
    this.matchesWholeDirectory = other.matchesWholeDirectory;
    this.ending.become(other.ending);
  }

  static new(rawPattern: Bytes): Pattern {
    // `normalizePattern`
    let normalized: Pinned<Buf>;
    if (rawPattern.length >= 2 && rawPattern[0] === ch(".") && rawPattern[1] === ch("/")) {
      const rest = cut(rawPattern, 2);
      normalized = Buf.of(rest);
    } else if (rawPattern.length >= 3 && rawPattern[0] === ch("!") && rawPattern[1] === ch(".") && rawPattern[2] === ch("/")) {
      const rest = cut(rawPattern, 3);
      normalized = concat(letters("!"), rest);
    } else {
      normalized = Buf.of(rawPattern);
    }
    let count = 0;
    for (const item of normalized.bytes()) {
      if (item !== ch("!")) break;
      count++;
    }
    const isPositivePattern = count === 0 && !startsWithText(normalized.bytes(), "#");
    const extensions = isPositivePattern ? pinned(extensionsOf(normalized.bytes())) : pinned(new Vec<u64>(64));
    const matcher = pinned(
      GlobPatternPattern.withDots(fromMinimatch(cut(normalized.room, count, normalized.length)).bytes(), Dots.SkipTraversal),
    );
    const isNegated = count > 0;
    const isInverted = count % 2 === 1;
    const isComment = startsWithText(normalized.bytes(), "#");
    const isUniversal =
      isText(normalized.bytes(), "*") ||
      startsWithText(normalized.bytes(), "!") ||
      endsWithText(normalized.bytes(), "/*") ||
      endsWithText(normalized.bytes(), "/**");
    const isByExtension =
      extensions.length !== 0 && startsWithText(normalized.bytes(), "**/*.") && immutableLastIndexOfChar(normalized.bytes(), ch(".")) === 4;
    const matchesWholeDirectory = isPositivePattern && endsWithText(normalized.bytes(), "/**");
    const ending = isPositivePattern ? pinned(endingOf(normalized.bytes())) : pinned(new Vec<Pinned<Vec<Bytes>>>());
    return new Pattern(
      matcher.moved(),
      isNegated,
      isInverted,
      isComment,
      /* matchesWithoutSlash */ true,
      isUniversal,
      extensions.moved(),
      isByExtension,
      matchesWholeDirectory,
      ending.moved(),
    );
  }

  /** A `files` or `excludeFiles` pattern from an override in an `.oxlintrc.json`. */
  static ofOxlint(rawPattern: Bytes): Pattern {
    return Pattern.forOverride(GlobPatternPattern.ofOxlint(rawPattern));
  }

  /** A `files` or `excludeFiles` pattern from `[[lint.overrides]]` in bunfig.toml. */
  static ofBunfig(rawPattern: Bytes): Pattern {
    return Pattern.forOverride(GlobPatternPattern.ofBunfig(rawPattern));
  }

  /** A leading `!` inverts the pattern. Unlike in ESLint, it never un-ignores a file. An override never makes a file linted. */
  static forOverride(matcher: Pinned<GlobPatternPattern>): Pattern {
    "use inline";
    return new Pattern(
      matcher.moved(),
      /* isNegated */ false,
      /* isInverted */ false,
      /* isComment */ false,
      /* matchesWithoutSlash */ false,
      /* isUniversal */ true,
      /* extensions */ new Vec<u64>(64),
      /* isByExtension */ false,
      /* matchesWholeDirectory */ false,
      /* ending */ new Vec<Pinned<Vec<Bytes>>>(),
    );
  }

  /**
   * `matcher`'s answer for a file, where `Pattern.ending` can tell. `**` doesn't match through a `.` or `..`
   * segment.
   */
  matchesByEnding(this: Pinned<Pattern>, path: Candidate): boolean | null {
    if (this.ending.length === 0) return null;
    const name = path.getName();
    const pathLen = path.path.length;
    const ends = endsWithAll(name, this.ending.all());
    if (ends && ((name.length === 1 && name[0] === ch(".")) || isText(name, ".."))) return null;
    if (ends) {
      const to = pathLen - name.length;
      if (to > path.path.length) return null;
      const before = cut(path.path, 0, to);
      return !contains(before, letters("./")) || null;
    }
    return false;
  }

  /** With `flipNegate`, a leading `!` doesn't invert the answer. Only ESLint uses that. */
  matches(this: Pinned<Pattern>, path: Candidate, flipNegate: boolean): boolean {
    const directory = path.withoutSlash();
    const hit =
      directory !== null
        ? (this.matchesWithoutSlash && this.matcher.matchesCandidate(directory)) || this.matcher.matchesCandidate(path)
        : (this.matchesByEnding(path) ?? this.matcher.matchesCandidate(path));
    return !this.isComment && hit !== (this.isInverted && !flipNegate);
  }
}

/** `Pattern.ending` for a pattern without a leading `!`. */
function endingOf(pattern: Bytes): Vec<Pinned<Vec<Bytes>>> {
  const parts = pinned(new Vec<Pinned<Vec<Bytes>>>());
  let choices: usize = 0;
  let rest: Bytes = stripPrefix(pattern, "**/*") ?? NOTHING;
  while (rest.length > 0) {
    const first = rest[0];
    let len: usize;
    if (first === ch("{")) {
      const index = indexOfCharUsize(rest, ch("}"));
      len = index !== null ? index + 1 : 0;
    } else {
      let count = 0;
      for (const item of rest) {
        if (!(isAsciiAlphanumeric(item) || item === 46 || item === 95 || item === 45)) break;
        count++;
      }
      len = count;
    }
    const part = cut(rest, 0, len);
    const after = cut(rest, len);
    let texts: Pinned<Vec<Bytes>>;
    if (part.length >= 2 && part[0] === ch("{") && part[part.length - 1] === ch("}")) {
      const texts2 = cut(part, 1, part.length - 1);
      const iterator = split(texts2, letters(","));
      const all = pinned(new Vec<Bytes>(128));
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
      texts = all;
    } else {
      const vec = pinned(new Vec<Bytes>(128));
      vec.push(part);
      texts = vec;
    }
    // Braces around a single text aren't alternatives.
    const all = texts.all();
    if (
      !all.every(x => x.length !== 0 && x.every(x => isAsciiAlphanumeric(x) || x === 46 || x === 95 || x === 45)) ||
      (first === ch("{") && texts.length < 2)
    )
      return new Vec<Pinned<Vec<Bytes>>>();
    choices += bitOf(texts.length > 1);
    parts.push(mappedList<Bytes, Bytes>(texts.all(), item => kept(item)));
    rest = after;
  }
  reversePart(parts.room, 0, parts.length);
  if (choices > 1) return parts.moved();
  return new Vec<Pinned<Vec<Bytes>>>();
}

/** True if `name` ends with one text from each of `parts`, last part first. */
function endsWithAll(name: Bytes, parts: Lasting<Pinned<Vec<Bytes>>[]>): boolean {
  if (parts.length === 0) return true;
  const last = parts[0];
  const before = subarray(parts, 1);
  // They're a few bytes long, and most differ in the last byte.
  const all = last.all();
  let found: boolean = false;
  for (const item of all) {
    if (name.length >= item.length) {
      const count = Math.min(name.length, item.length);
      if (
        allFrom(0, count, i => name[name.length - 1 - i] === item[item.length - 1 - i]) &&
        endsWithAll(cut(name, 0, name.length - item.length), before)
      ) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** An extension of at most 8 bytes, packed into a number. */
function packedExtension(extension: Bytes): u64 | null {
  "use inline";
  const bytes = zeros(8);
  if (extension.length > 8) return null;
  bytes.set(extension);
  return load64(bytes, 0);
}

/**
 * `Pattern.extensions` for a pattern without a leading `!`: what follows its last `.`, which is a word or words in
 * braces.
 */
function extensionsOf(pattern: Bytes): Vec<u64> {
  const dot = immutableLastIndexOfChar(pattern, ch("."));
  let word: Bytes | null;
  if (dot !== null) {
    const from = dot + 1;
    word = from <= pattern.length ? cut(pattern, from) : null;
  } else {
    word = null;
  }
  let words: Pinned<Vec<Bytes>>;
  done: {
    if (word !== null && word.length >= 2 && word[0] === ch("{") && word[word.length - 1] === ch("}")) {
      const words2 = cut(word, 1, word.length - 1);
      if (containsChar(words2, ch(","))) {
        // Braces around a single word aren't alternatives.
        const iterator = split(words2, letters(","));
        const all = pinned(new Vec<Bytes>(128));
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
        words = all;
        break done;
      }
    }
    if (word !== null) {
      const vec = pinned(new Vec<Bytes>(128));
      vec.push(word);
      words = vec;
    } else {
      words = new Vec<Bytes>(128);
    }
  }
  const all = words.all();
  const vec = pinned(new Vec<u64>(64));
  const found = all.every(item => {
    const extension = packedExtension(item);
    if (extension !== null && item.length !== 0 && item.every(x => isAsciiAlphanumeric(x))) vec.push(extension);
    return extension !== null && item.length !== 0 && item.every(x => isAsciiAlphanumeric(x));
  });
  return found ? vec.moved() : new Vec<u64>(64);
}

/** An element of the array. */
export class ConfigObject implements Value {
  constructor(
    /** Absolute. */
    public basePath: Pinned<Buf> | null,
    /** One of these lists has to match, with all of its patterns. */
    public files: Pinned<Vec<Pinned<Records<Pattern>>>> | null,
    public ignores: Pinned<Records<Pattern>> | null,
    /** oxlint's or ESLint 8's `ignorePatterns`, used in place of `ignores`. */
    public ignoreLines: IgnoreLines | null,
    /** It only has `ignores`, so what it ignores is ignored globally. */
    public isGlobalIgnores: boolean,
    /** oxlint's `ignorePatterns`, which don't apply outside the base path. */
    readonly ignoresInsideOnly: boolean,
    public languageOptions: Json,
    public linterOptions: Json,
    /** Set if `settings` is an object. Files for which no other object has settings share this `Arc`. */
    public settings: Json | null,
    readonly rules: Inline<Pinned<Records<RuleSetting>>>,
    /** The prefixes of the built-in plugins. */
    readonly plugins: Inline<Pinned<Vec<Bytes>>>,
    /** The prefixes of the plugins that aren't built in. */
    readonly foreignPlugins: Inline<Pinned<Vec<Bytes>>>,
    /** `$jsPlugins`: each one's index in `Config.jsLocations`. */
    readonly jsPlugins: Inline<Pinned<Vec<u32>>>,
    /**
     * All plugins as `--print-config` prints them: `prefix:name@version`, or only the prefix for a plugin without a
     * name.
     */
    readonly printedPlugins: Inline<Pinned<Vec<Bytes>>>,
    /** The object is invalid. This is ESLint's message, which it reports when the object is merged. */
    public error: Pinned<Buf> | null,
    public language: Bytes | null,
    public processor: Bytes | null,
    /** `$processor` */
    public processorLocation: Pinned<Processor> | null,
    /**
     * `$source`: `{ config, index }`, the config file and this object's index in its export. An object with `settings`
     * has it.
     */
    public source: Json | null,
    /** `$parser` */
    public parserLocation: Json | null,
    /** `$changesLinter`: see `ResolvedConfig.changesLinter`. */
    public changesLinter: boolean,
    /**
     * `$framework`: skip this object unless the project uses this framework. Empty means it always applies.
     * `$packageType` does the same with `Frameworks.TYPE_MODULE`.
     * Only Bun's built-in config sets them. See `Config.getWithFrameworks`.
     */
    public requiredFramework: Frameworks,
    /**
     * For an oxlint override that has `plugins`: those plugins and the files' plugins, as bit sets. The leading
     * settings in its `rules` with `yields` set are the ones that `categories` turns on.
     */
    public overridePluginSets: [u32, u32] | null,
    /** The plugins [with no built-in rules](Plugin::has_no_rules) for which oxlint's `categories` turns rules on. */
    readonly withoutRules: Inline<Pinned<Vec<LintRulePlugin>>>,
  ) {}

  moved(): ConfigObject {
    return new ConfigObject(
      this.basePath,
      this.files,
      this.ignores,
      this.ignoreLines,
      this.isGlobalIgnores,
      this.ignoresInsideOnly,
      this.languageOptions,
      this.linterOptions,
      this.settings,
      this.rules.moved(),
      this.plugins.moved(),
      this.foreignPlugins.moved(),
      this.jsPlugins.moved(),
      this.printedPlugins.moved(),
      this.error,
      this.language,
      this.processor,
      this.processorLocation,
      this.source,
      this.parserLocation,
      this.changesLinter,
      this.requiredFramework,
      this.overridePluginSets,
      this.withoutRules.moved(),
    );
  }

  /** True if only the file's directory determines whether it applies. */
  dependsOnlyOnDirectory(this: Pinned<ConfigObject>): boolean {
    const files = this.files;
    const all: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = files !== null ? [files] : [];
    if (!(this.files !== null && this.ignores === null)) return false;
    let found: boolean = true;
    outer: for (const part of all) {
      for (const part2 of part.all()) {
        for (const item of part2.all()) {
          if (!item.matchesWholeDirectory) {
            found = false;
            break outer;
          }
        }
      }
    }
    return found;
  }

  /**
   * The `BeforeName` of the entries of `directory` (absolute) relative to its own base path, if it has one.
   * `beforeName` is the one for `Config.relative`.
   */
  see(this: Pinned<ConfigObject>, config: Pinned<Config>, directory: Bytes, beforeName: Bytes): Pinned<Buf> | null {
    const basePath = this.basePath;
    if (basePath === null) return null;
    // Computed the same way as in `isIgnoredGloballyAs`.
    if (this.isGlobalIgnores)
      return relativeToBaseBeforeName(basePath.bytes(), lintPathsResolve(config.basePath.bytes(), beforeName).bytes());
    return relativeToBaseBeforeName(basePath.bytes(), directory);
  }

  /** Keeps `settings` only if it's an object. */
  static settingsOf(rawSettings: Json): Json | null {
    return rawSettings.kind === JsonKind.Object ? rawSettings : null;
  }

  static default(): ConfigObject {
    "use inline";
    return new ConfigObject(
      /* basePath */ null,
      /* files */ null,
      /* ignores */ null,
      /* ignoreLines */ null,
      /* isGlobalIgnores */ false,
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
    );
  }
}

/**
 * True if merging `settings` into nothing yields the same value. The merge drops `__proto__`, and a flat config keeps
 * only one entry of a duplicated key.
 */
function mergeIsIdentity(settings: Json, isLegacy: boolean): boolean {
  const bufs = jsonAsObject(settings);
  const entries: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  let found: boolean = true;
  for (let item = 0; item < entries.length; item++) {
    const it = entries[item];
    let isText2: boolean = !isText(it[0].bytes(), "__proto__");
    if (isText2) {
      isText2 = isLegacy;
      if (!isText2) {
        const key = it[0].bytes();
        const count = Math.min(entries.length, item);
        isText2 = !anyFrom(0, count, i => isSame(entries[i][0].bytes(), key));
      }
    }
    if (!isText2) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * ESLint 8's `dotfiles`: files found for a command-line argument with a dot-prefixed segment (`.storybook`, `.*.js`)
 * aren't ignored for having such a name.
 */
export const enum Dotfiles {
  AsConfigured,
  Linted,
}

/** A config's verdict on a file: ESLint's `getConfigWithStatus`. */
export const enum FileConfigKind {
  /** It's outside the config's directory. */
  External,
  Ignored,
  /** No object with `files` matches it. */
  Unconfigured,
  Matched,
}
export type FileConfig =
  | { readonly kind: FileConfigKind.External }
  | { readonly kind: FileConfigKind.Ignored }
  | { readonly kind: FileConfigKind.Unconfigured }
  | { readonly kind: FileConfigKind.Matched; readonly value: Pinned<ResolvedConfig> };

/**
 * An index of which `files` elements, across all objects, can match a file, keyed by the start of its path. Most
 * `overrides` patterns start with a directory name, and most files aren't in any of those directories.
 */
export class Heads implements Value {
  constructor(
    /** The elements that have a pattern starting with these literal path segments, each with its object. */
    readonly byHead: Inline<Pinned<HashMap<Bytes, Pinned<Vec<[u32, u32]>>, typeof OfBytes2>>>,
    /** For each element: true if everything it can match starts with one of the keys that list it. */
    readonly isListed: Inline<Pinned<Vec<boolean>>>,
    /** For each object, the number of its first element, and whether all of its elements are listed. */
    readonly objects: Inline<Pinned<Vec<[u32, boolean]>>>,
    /**
     * For each extension that a pattern ends with, [packed](packed_extension): what can match a file with that
     * extension.
     */
    readonly byExtension: Inline<Pinned<Vec<[u64, ExtensionMatches]>>>,
    /** The same for a file with any other extension, or without one. */
    public withoutExtension: ExtensionMatches,
    /** A bit for each object that is [about directories](ConfigObject::depends_only_on_directory). */
    readonly directoryOnlyObjects: Inline<Pinned<Vec<u64>>>,
    /**
     * The patterns in `files` that look at more of a file's name than its extension. `null` if a file's objects can't
     * be derived from these patterns' results, its extension and its directory, or if there are more than 64.
     */
    public byName: Pinned<Vec<PatternLocation>> | null,
  ) {}

  moved(): Heads {
    return new Heads(
      this.byHead.moved(),
      this.isListed.moved(),
      this.objects.moved(),
      this.byExtension.moved(),
      this.withoutExtension,
      this.directoryOnlyObjects.moved(),
      this.byName,
    );
  }

  static default(): Heads {
    "use inline";
    return new Heads(
      /* byHead */ HashMap.default2(OfBytes2),
      /* isListed */ new Vec<boolean>(),
      /* objects */ new Vec<[u32, boolean]>(),
      /* byExtension */ new Vec<[u64, ExtensionMatches]>(),
      /* withoutExtension */ ExtensionMatches.default(),
      /* directoryOnlyObjects */ new Vec<u64>(64),
      /* byName */ null,
    );
  }

  static new(objects: Lasting<Pinned<ConfigObject>[]>): Heads {
    const heads = pinned(Heads.default());
    for (let index = 0; index < objects.length; index++) {
      const object = objects[index];
      const first = heads.isListed.length;
      const it = object.files;
      const all: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = it !== null ? [it] : [];
      for (const part of all) {
        for (const patterns of part.all()) {
          const element = heads.isListed.length;
          const bytess = headsOf(patterns.all());
          const elementHeads = bytess !== null && object.basePath === null ? bytess : null;
          heads.isListed.push(elementHeads !== null);
          const bytess2: Lasting<Pinned<Vec<Bytes>>[]> = elementHeads !== null ? [elementHeads] : [];
          for (const part of bytess2) {
            for (const head of part.all()) {
              const listed = heads.byHead.getOrInsertWith(kept(head), () => new Vec<[u32, u32]>(64));
              let holds: boolean = false;
              if (listed.length > 0) {
                const item = listed.room[listed.length - 1];
                holds = item[0] === element && item[1] === index >>> 0;
              }
              if (!holds) listed.push([element, index >>> 0]);
            }
          }
        }
      }
      const areAllListed = object.files !== null && allFrom(first, heads.isListed.length, i => heads.isListed.room[i]);
      heads.objects.push([first, areAllListed]);
    }
    const forExtension = (extension: u64 | null): ExtensionMatches => {
      const canMatch = new Listed(vecOf(filled(divCeil(heads.isListed.length, 64), 0n)), vecOf(filled(divCeil(objects.length, 64), 0n)));
      let count = 0;
      for (const part of objects) {
        const files = part.files;
        const all: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = files !== null ? [files] : [];
        for (const part of all) {
          for (const item of part.all()) {
            const i = count++;
            let left = item.all();
            let found: Lasting<u64[]> | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              if (left2[0].extensions.length !== 0) {
                found = left2[0].extensions.all();
                break;
              }
            }
            const needs: Lasting<u64[]> = found !== null ? found : [];
            if (!(needs.length === 0 || (extension !== null && needs.includes(extension)))) continue;
            canMatch.elements.room[Math.trunc(i / 64)] |= wrapU64(1n << u64(i % 64));
          }
        }
      }
      for (let at = 0; at < objects.length; at++) {
        const object = objects[at];
        const it = object.files;
        let holds: boolean;
        if (it !== null) {
          const all = it.all();
          let holds2: boolean = false;
          for (const item of all) {
            let left = item.all();
            let found: Lasting<u64[]> | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              if (left2[0].extensions.length !== 0) {
                found = left2[0].extensions.all();
                break;
              }
            }
            const needs: Lasting<u64[]> = found !== null ? found : [];
            if (needs.length === 0 || (extension !== null && needs.includes(extension))) {
              holds2 = true;
              break;
            }
          }
          holds = holds2;
        } else {
          holds = true;
        }
        if (holds) canMatch.objects.room[Math.trunc(at / 64)] |= wrapU64(1n << u64(at % 64));
      }
      let canBeLinted: boolean = false;
      outer: for (const part of objects) {
        const files = part.files;
        const all: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = files !== null ? [files] : [];
        for (const part of all) {
          for (const item of part.all()) {
            let left: Lasting<Pattern[]> = item.all();
            let found: Lasting<u64[]> | null = null;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              if (left2[0].extensions.length !== 0) {
                found = left2[0].extensions.all();
                break;
              }
            }
            const needs: Lasting<u64[]> = found !== null ? found : [];
            if ((needs.length === 0 || (extension !== null && needs.includes(extension))) && !item.all().every(x => x.isUniversal)) {
              canBeLinted = true;
              break outer;
            }
          }
        }
      }
      return new ExtensionMatches(canMatch, canBeLinted);
    };
    const extensions = pinned(new Vec<u64>());
    for (const part of objects) {
      const files = part.files;
      const patterns: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = files !== null ? [files] : [];
      for (const part of patterns) {
        for (const part2 of part.all()) {
          // All of an element's patterns have to match, so one pattern with known extensions is enough.
          let left = part2.all();
          let found: Lasting<u64[]> | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            if (left2[0].extensions.length !== 0) {
              found = left2[0].extensions.all();
              break;
            }
          }
          const all: Lasting<u64[]> = found !== null ? found : [];
          for (const item of all) extensions.push(item);
        }
      }
    }
    sortPart(extensions.room, 0, extensions.length, (x, y) => orderOf(x, y));
    extensions.dedup((x, y) => x === y);
    const all = extensions.all();
    const list = mappedList<u64, [u64, ExtensionMatches]>(all, item => [item, forExtension(item)]);
    heads.byExtension.become(list);
    heads.withoutExtension = forExtension(null);
    heads.directoryOnlyObjects.become(vecOf(filled(divCeil(objects.length, 64), 0n)));
    for (let i = 0; i < objects.length; i++) {
      if (!objects[i].dependsOnlyOnDirectory()) continue;
      heads.directoryOnlyObjects.room[Math.trunc(i / 64)] |= wrapU64(1n << u64(i % 64));
    }
    const byName = pinned(new Vec<PatternLocation>());
    let follows: boolean = true;
    for (let at = 0; at < objects.length; at++) {
      const object = objects[at];
      follows &&= object.ignores === null || object.isGlobalIgnores;
      const it = object.files;
      const patterns: Lasting<Pinned<Vec<Pinned<Records<Pattern>>>>[]> = it !== null ? [it] : [];
      let count = 0;
      for (const part of patterns) {
        for (const element of part.all()) {
          const i = count++;
          const patterns = element.all();
          for (let i2 = 0; i2 < patterns.length; i2++) {
            const it = patterns[i2];
            if (!(!it.isByExtension && !it.matchesWholeDirectory)) continue;
            // It would have to be matched against a different path.
            follows &&= object.basePath === null;
            byName.push(new PatternLocation(at >>> 0, i >>> 0, i2 >>> 0));
          }
        }
      }
    }
    heads.byName = follows && byName.length <= 64 ? byName : null;
    return heads.moved();
  }

  /** Two files in a directory with the same result have the same objects. */
  nameMatchKey(this: Pinned<Heads>, objects: Lasting<Pinned<ConfigObject>[]>, path: Candidate): [u64 | null, u64] | null {
    const extension = extensionOf(path.path);
    let matchBits: u64 = 0n;
    const byName = this.byName;
    if (byName === null) return null;
    const all = byName.all();
    for (let bit = 0; bit < all.length; bit++) {
      const patternLocation = all[bit];
      const at = patternLocation.object;
      if (at >= objects.length) return null;
      const files = objects[at].files;
      if (files === null) return null;
      const patternLocationAt = patternLocation.element;
      if (patternLocationAt >= files.length) return null;
      const file = files.room[patternLocationAt];
      const at2 = patternLocation.pattern;
      if (at2 >= file.length) return null;
      const pattern = file.room[at2];
      const canMatch = pattern.extensions.length === 0 || (extension !== null && pattern.extensions.all().includes(extension));
      const more = wrapU64(u64(bitOf(canMatch && pattern.matches(path, false))) << u64(bit));
      matchBits |= more;
    }
    return [extension, matchBits];
  }

  /** Returns what can match `path`, judging by its extension. */
  extensionMatches(this: Pinned<Heads>, path: Bytes): ExtensionMatches {
    const extension = extensionOf(path);
    const result = this.byExtension.all().find(item => extension === item[0]) ?? null;
    return result !== null ? result[1] : this.withoutExtension;
  }

  /** Returns what's listed for the prefixes of `path`, or `null` if that can't be determined. */
  of(this: Pinned<Heads>, path: Bytes): Listed | null {
    if (this.byHead.rows.keys.length === 0 || contains(path, letters("//"))) return null;
    const found = new Listed(vecOf(filled(divCeil(this.isListed.length, 64), 0n)), vecOf(filled(divCeil(this.objects.length, 64), 0n)));
    for (let at = 0; at < path.length; at++) {
      const byte = path[at];
      if (byte === ch("/")) {
        const head = cut(path, 0, at);
        const isSame2 = this.byHead.lookUp(head);
        const all: Lasting<Pinned<Vec<[u32, u32]>>[]> = isSame2 !== undefined ? [isSame2] : [];
        for (const part of all) {
          const partAll = part.all();
          for (const [element, object] of partAll) {
            found.elements.room[Math.trunc(element / 64)] |= wrapU64(1n << u64(element % 64));
            found.objects.room[Math.trunc(object / 64)] |= wrapU64(1n << u64(object % 64));
          }
        }
      }
    }
    const isSame2 = this.byHead.lookUp(path);
    const all: Lasting<Pinned<Vec<[u32, u32]>>[]> = isSame2 !== undefined ? [isSame2] : [];
    for (const part of all) {
      const partAll = part.all();
      for (const [element, object] of partAll) {
        found.elements.room[Math.trunc(element / 64)] |= wrapU64(1n << u64(element % 64));
        found.objects.room[Math.trunc(object / 64)] |= wrapU64(1n << u64(object % 64));
      }
    }
    return found;
  }

  /** True if the `files` of `object` can match the path that `found` is for. */
  allowsObject(this: Pinned<Heads>, found: Listed, object: usize): boolean {
    "use inline";
    return !this.objects.room[object][1] || hasBit(found.objects, object);
  }

  /** The same for its `nth` element. */
  allows(this: Pinned<Heads>, found: Listed, object: usize, nth: usize): boolean {
    const element = this.element(object, nth);
    return !this.isListed.room[element] || hasBit(found.elements, element);
  }

  /** The number of the `nth` element in `object`'s `files`. */
  element(this: Pinned<Heads>, object: usize, nth: usize): usize {
    return this.objects.room[object][0] + nth;
  }
}

/** A pattern's location: the object, the element of its `files`, and the pattern in that element. */
class PatternLocation implements Value {
  constructor(
    readonly object: u32,
    readonly element: u32,
    readonly pattern: u32,
  ) {}
}

/**
 * The extension of the file at `path`, [packed](packed_extension). One that contains a `/` is harmless, because no
 * pattern's extension does.
 */
function extensionOf(path: Bytes): u64 | null {
  const dot = immutableLastIndexOfChar(path, ch("."));
  if (dot === null) return null;
  const from = dot + 1;
  if (from > path.length) return null;
  return packedExtension(cut(path, from));
}

function hasBit(bits: Pinned<Vec<u64>>, index: usize): boolean {
  "use inline";
  return (bits.room[Math.trunc(index / 64)] & wrapU64(1n << u64(index % 64))) !== 0n;
}

/** The entries listed for a path: a bit for each element, and one for each object. */
class Listed implements Value {
  constructor(
    readonly elements: Pinned<Vec<u64>>,
    readonly objects: Pinned<Vec<u64>>,
  ) {}

  static default(): Listed {
    "use inline";
    return new Listed(new Vec<u64>(64), new Vec<u64>(64));
  }
}

/** Facts about the files with a given extension. */
class ExtensionMatches implements Value {
  constructor(
    readonly canMatch: Listed,
    /** One of these elements makes ESLint lint what it matches. */
    readonly canBeLinted: boolean,
  ) {}

  static default(): ExtensionMatches {
    return new ExtensionMatches(Listed.default(), false);
  }
}

/** The possible starts of a path that all of `patterns` match. One pattern that determines them is enough. */
function headsOf(patterns: Lasting<Pattern[]>): Pinned<Vec<Bytes>> | null {
  let found: Pinned<Vec<Bytes>> | null = null;
  for (const pattern of patterns) {
    if (!(!pattern.isInverted && !pattern.isComment)) continue;
    const heads = pattern.matcher.getHeads();
    if (heads !== null) {
      found = heads;
      break;
    }
  }
  return found;
}

/** A run's config, shared by all threads. */
export class Config implements Value {
  constructor(
    readonly basePath: Inline<Pinned<Buf>>,
    readonly objects: Inline<Pinned<Vec<Pinned<ConfigObject>>>>,
    /** A rule setting that's only a severity keeps the options of the one it overrides. */
    readonly keepsOptions: boolean,
    /** Any plugin that isn't built in counts as configured. */
    readonly acceptsAllPlugins: boolean,
    /** It's built from ESLint 8's files. */
    readonly isLegacy: boolean,
    /** `LanguageOptions.eslintMajor` */
    public eslintMajor: u8,
    /** `LanguageOptions.withoutModules` */
    readonly withoutModules: boolean,
    /** `LanguageOptions.infersGlobals` */
    public infersGlobals: InferGlobals,
    /**
     * ESLint 8's `--no-ignore`: a file passed by name is linted no matter what ignores it. Files found in a directory
     * aren't.
     */
    readonly lintsAllNamedFiles: boolean,
    /** The index of the object with the patterns that make ESLint 8 ignore dotfiles. */
    readonly dotPatterns: usize | null,
    /** An ESLint rule that typescript-eslint extends means the extension rule, as in oxlint. */
    readonly prefersTypescriptRules: boolean,
    /** `ResolvedConfig.hasEveryRule` */
    readonly hasEveryRule: boolean,
    /** The `options` of an `.oxlintrc.json` and of the files it extends. */
    readonly oxlintrcOptions: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** `Config.oxlintPrintConfig` */
    readonly oxlintPrintConfig: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    readonly notes: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly advice: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly unknownRules: Inline<Pinned<Vec<Bytes>>>,
    readonly jsPlugins: Inline<Pinned<Vec<Pinned<JsPluginRulesPlugin>>>>,
    /** Each one's index in `jsLocations`. */
    readonly jsPluginLocationIndices: Inline<Pinned<Vec<u32>>>,
    /** `$jsPlugins`: each prefix with its plugin's location. */
    readonly jsLocations: Inline<Pinned<Vec<[Bytes, Json]>>>,
    /** Objects for different files register different plugins under the same name. */
    readonly hasTwins: boolean,
    readonly heads: Inline<Pinned<Heads>>,
    readonly cache: LintCache,
  ) {}

  moved(): Config {
    return new Config(
      this.basePath.moved(),
      this.objects.moved(),
      this.keepsOptions,
      this.acceptsAllPlugins,
      this.isLegacy,
      this.eslintMajor,
      this.withoutModules,
      this.infersGlobals,
      this.lintsAllNamedFiles,
      this.dotPatterns,
      this.prefersTypescriptRules,
      this.hasEveryRule,
      this.oxlintrcOptions.moved(),
      this.oxlintPrintConfig.moved(),
      this.notes.moved(),
      this.advice.moved(),
      this.unknownRules.moved(),
      this.jsPlugins.moved(),
      this.jsPluginLocationIndices.moved(),
      this.jsLocations.moved(),
      this.hasTwins,
      this.heads.moved(),
      this.cache,
    );
  }

  /**
   * oxlint's `ConfigStore::number_of_rules` for an `.oxlintrc.json`. Counts the rules that are warnings or errors
   * where no override applies, plus the rules that an override sets to warn or error, whichever files it covers. A
   * rule that an override turns off still counts. Rules that `categories` turn on for a plugin that only an override
   * enables don't count. With `withTypes`, rules that need types count too.
   *
   * A rule that only a category turns on and that Bun doesn't have isn't counted.
   */
  oxlintNumberOfRules(this: Pinned<Config>, registry: Pinned<Registry>, withTypes: boolean): usize {
    const on = pinned(HashSet.default2<[Bytes, boolean], typeof OfBytesAndBoolean>(OfBytesAndBoolean));
    for (const part of this.objects.all()) {
      if ((part.files !== null) !== false) continue;
      for (const rule of part.rules.all()) {
        if (rule.severity === Severity.Off) on.removeBytesAndBoolean(key(rule));
        else on.insert(key(rule));
      }
    }
    for (const part of this.objects.all()) {
      if ((part.files !== null) !== true) continue;
      for (const rule of part.rules.all()) {
        if (!((rule.severity as Severity) !== Severity.Off && !rule.yields)) continue;
        const value = key(rule);
        on.insert(value);
      }
    }
    const iterator: Pinned<Iter<[Bytes, boolean]>> = new Iter<[Bytes, boolean]>(on.all.all(), 0);
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [id, isBuiltIn] = next;
      if (!(withTypes || !(isBuiltIn && isSomeAnd(registry.findPreferring(id, true), preferring => preferring.meta.requiresTypes))))
        continue;
      count++;
    }
    return count;
  }

  /**
   * Builds a config from an evaluated `eslint.config.*`: see the [module](super). `basePath` is the absolute path
   * of the file's directory. An object can have `extends`, as if the file used `defineConfig()`.
   */
  static fromFlatJson(registry: Pinned<Registry>, basePath: Bytes, json: Json): Config {
    "use inline";
    return Config.fromFlat(registry, basePath, json, null, new Vec<[Pinned<JsPluginRulesPlugin>, Json]>(), false);
  }

  /**
   * Like `Config.from_flat_json`, with support for plugins that aren't built in. Next to `plugins`, an object has
   * the key `$jsPlugins`, which maps each plugin's prefix to where it can be loaded from. A plugin is loaded if one
   * of its enabled rules isn't built in. A built-in rule runs in place of the plugin's.
   */
  static fromFlatJsonWithPlugins(
    registry: Pinned<Registry>,
    basePath: Bytes,
    json: Json,
    loadPlugin: (a: Json, b: Bytes) => Pinned<JsPluginRulesPlugin>,
    named: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>,
  ): Config {
    return Config.fromFlat(registry, basePath, json, loadPlugin, named, false);
  }

  /**
   * Builds the config for projects with no ESLint or oxlint config. `json` has the shape of a flat config, but doesn't
   * have to declare plugins. See `ResolvedConfig.hasEveryRule`.
   */
  static withoutConfigFile(
    registry: Pinned<Registry>,
    basePath: Bytes,
    json: Json,
    named: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>,
  ): Config {
    return Config.fromFlat(registry, basePath, json, null, named, true);
  }

  static fromFlat(
    registry: Pinned<Registry>,
    basePath: Bytes,
    json: Json,
    loadPlugin: ((a: Json, b: Bytes) => Pinned<JsPluginRulesPlugin>) | null,
    named: Pinned<Vec<[Pinned<JsPluginRulesPlugin>, Json]>>,
    hasEveryRule: boolean,
  ): Config {
    const reader = pinned(
      new Reader(
        registry,
        absolute(basePath),
        /* prefersTypescriptRules */ false,
        hasEveryRule,
        /* objects */ new Vec<Pinned<ConfigObject>>(),
        /* notes */ new Vec<Pinned<Buf>>(),
        /* advice */ new Vec<Pinned<Buf>>(),
        /* unknownRules */ new Vec<Bytes>(),
        /* jsPlugins */ new Vec<Pinned<JsPluginRulesPlugin>>(),
        /* jsPluginLocationIndices */ new Vec<u32>(),
        /* jsLocations */ new Vec<[Bytes, Json]>(),
        /* defaults */ 0,
        /* foreignPrefixes */ new Vec<Bytes>(),
        /* named */ 0,
        hasUnknownResolver(json),
        /* pluginsHandingBack */ new Vec<Bytes>(),
      ),
    );
    reader.addNamed(named);
    addForeignPrefixes(registry, json, reader.foreignPrefixes);
    const defaults = parse(DEFAULT_CONFIG) ?? { kind: JsonKind.Null };
    const array = jsonAsArray(defaults);
    const all: Lasting<Json[]> = array !== null ? array : [];
    for (const object of all) reader.objectWithExtends(object);
    reader.defaults = reader.objects.length;
    read(reader, json);
    if (loadPlugin !== null) reader.loadJsPlugins(loadPlugin);
    return reader.finish(new Semantics(true, false, false));
  }

  /** Notes for the user about parts of the config that couldn't be applied. */
  getNotes(this: Pinned<Config>): Lasting<Pinned<Buf>[]> {
    return this.notes.all();
  }

  /** Sets `LanguageOptions.eslintMajor` for all files. Call it before requesting any file's config. */
  followEslint(this: Pinned<Config>, major: u8): void {
    this.eslintMajor = major;
  }

  /** The same for `LanguageOptions.infersGlobals`. */
  inferGlobals(this: Pinned<Config>, how: InferGlobals): void {
    this.infersGlobals = how;
  }

  /** Things the user may want to know even though nothing is wrong, one line each. */
  getAdvice(this: Pinned<Config>): Lasting<Pinned<Buf>[]> {
    return this.advice.all();
  }

  /** Returns what oxlint's `--print-config` prints, if the config was built from an `.oxlintrc.json`. */
  getOxlintPrintConfig(this: Pinned<Config>): Json {
    "use inline";
    return {
      kind: JsonKind.Object,
      value: pinned(vecOf(this.oxlintPrintConfig.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
    };
  }

  /** `options[name]` of an `.oxlintrc.json`, or else of a file it extends. */
  oxlintrcOption(this: Pinned<Config>, name: Bytes): Json | null {
    const result = this.oxlintrcOptions.all().find(item => isSame(item[0].bytes(), name)) ?? null;
    if (result === null) return null;
    return result[1];
  }

  /**
   * The plugins in an oxlint config's `jsPlugins` that share a name with a built-in plugin and have an enabled rule
   * that's built in. Rules written with that name run in JavaScript, as in oxlint.
   */
  shadowedBuiltinPlugins(this: Pinned<Config>, registry: Pinned<Registry>): Vec<ShadowedBuiltinPlugin> {
    const found = pinned(new Vec<ShadowedBuiltinPlugin>());
    const seen = pinned(new Vec<Bytes>());
    for (const part of this.objects.all()) {
      for (const rule of part.rules.all()) {
        if (!(this.prefersTypescriptRules && this.jsPlugins.length !== 0)) continue;
        const id = rule.id;
        const isOn = rule.severity !== Severity.Off && rule.builtinPlugin === null;
        if (!isOn || seen.all().some(other => isSame(other, id))) continue;
        const jsRule = findJsRule(this.jsPlugins.all(), id);
        if ((jsRule !== undefined ? jsRule : null) === null) continue;
        seen.push(id);
        const prefix = parseRuleId(id)[0];
        const plugin = pluginFromOxlintPrefix(prefix);
        if (plugin === null) continue;
        const foundShadowedBuiltinPlugins = found.all();
        const at = positionFrom(0, foundShadowedBuiltinPlugins.length, i => isSame(foundShadowedBuiltinPlugins[i].prefix, prefix));
        let at2: usize;
        if (at !== null) {
          at2 = at;
        } else {
          found.push(new ShadowedBuiltinPlugin(prefix, plugin, /* builtIn */ 0, /* others */ 0));
          at2 = found.length - 1;
        }
        if (registry.findPreferring(id, true) !== null) found.room[at2] = found.room[at2].withBuiltIn(found.room[at2].builtIn + 1);
        else found.room[at2] = found.room[at2].withOthers(found.room[at2].others + 1);
      }
    }
    found.retain(it => it.builtIn > 0);
    return found.moved();
  }

  /** The rules that are configured as something other than `"off"` and that Bun doesn't have. They're skipped. */
  getUnknownRules(this: Pinned<Config>): Lasting<Bytes[]> {
    return this.unknownRules.all();
  }

  /**
   * `shouldIgnorePath(this.ignores, ..)`. `relative` is relative to the base path, and ends with a slash if it's a
   * directory.
   */
  isIgnoredGlobally(this: Pinned<Config>, relative: Bytes, dotfiles: Dotfiles): boolean {
    return this.isIgnoredGloballyAs(Candidate.new(relative), null, dotfiles);
  }

  /** The same for a path that's already split. */
  isIgnoredGloballyAs(this: Pinned<Config>, parts: Candidate, entry: Entry | null, dotfiles: Dotfiles): boolean {
    const relative = parts.path;
    let isIgnored: boolean = false;
    // See `Config.relative`.
    const isOutside = startsWithText(relative, "/");
    const dotPatterns = this.dotPatterns;
    const skipped = dotPatterns !== null && dotfiles === Dotfiles.Linted ? dotPatterns : null;
    const all = this.objects.all();
    for (let i = 0; i < all.length; i++) {
      const allObject = all[i];
      if (!allObject.isGlobalIgnores) continue;
      if ((isOutside && allObject.ignoresInsideOnly) || skipped === i) continue;
      const allObjectIgnores = allObject.ignores;
      const ignores: Lasting<Pattern[]> = allObjectIgnores !== null ? allObjectIgnores.all() : [];
      const basePath = allObject.basePath;
      if (basePath === null) {
        const lines = allObject.ignoreLines;
        isIgnored = lines !== null ? lines.isIgnored(relative, isIgnored) : isIgnoredBy(ignores, parts, isIgnored);
        continue;
      }
      const known = entry !== null ? entry.pathRelativeToObject(i) : null;
      const own = known ?? pinned(relativeToBase(basePath.bytes(), lintPathsResolve(this.basePath.bytes(), relative).bytes()));
      if (own.length === 0 || isExternal(own.bytes())) continue;
      if (endsWithText(relative, "/")) own.push(ch("/"));
      const lines = allObject.ignoreLines;
      isIgnored = lines !== null ? lines.isIgnored(own.bytes(), isIgnored) : isIgnoredBy(ignores, Candidate.new(own.bytes()), isIgnored);
    }
    return isIgnored;
  }

  /**
   * The path that patterns match against for `path`, which is absolute: it's relative to the base path. In oxlint
   * nothing is outside a config, so a path outside the base path is matched as an absolute path.
   */
  relative(this: Pinned<Config>, path: Bytes): Buf {
    "use inline";
    const relative = pinned(relativeToBase(this.basePath.bytes(), path));
    if (this.prefersTypescriptRules && isExternal(relative.bytes())) return lintPathsRooted(path);
    return relative.moved();
  }

  /** True if `path`, which is absolute, is outside the base path. ESLint ignores such files. */
  isOutside(this: Pinned<Config>, path: Bytes): boolean {
    return isExternal(this.relative(path).bytes());
  }

  /** `directory` is absolute. */
  see(this: Pinned<Config>, directory: Bytes): Seen {
    const beforeName = relativeToBaseBeforeName(this.basePath.bytes(), directory);
    let beforeName2: Pinned<Buf> | null;
    if (beforeName !== null) {
      const f = (seen: Pinned<Buf>): Pinned<Buf> => {
        if (!(this.prefersTypescriptRules && isExternal(seen.bytes()))) return seen;
        const rooted = pinned(lintPathsRooted(directory));
        if (!endsWithText(rooted.bytes(), "/")) rooted.push(ch("/"));
        return rooted;
      };
      beforeName2 = f(beforeName);
    } else {
      beforeName2 = null;
    }
    const all = this.objects.all();
    const count = all.length;
    const bufs: Lasting<Pinned<Buf>[]> = beforeName2 !== null ? [beforeName2] : [];
    const byObjects = pinned(new Vec<[u32, Pinned<Buf> | null]>());
    for (const part of bufs) {
      for (let i = 0; i < count; i++) {
        const item = all[i];
        if (item.basePath === null) continue;
        byObjects.push([i, item.see(this, directory, part.bytes())]);
      }
    }
    return new Seen(beforeName2, byObjects);
  }

  /** For the entries of `directory`, which is absolute. `seen` is `Config.see` for it. */
  within(this: Pinned<Config>, directory: Bytes, seen: Seen): Within {
    const beforeName = seen.beforeName;
    const candidate = beforeName !== null ? Candidate.new(beforeName.bytes()) : null;
    const seenBeforeName = seen.beforeName;
    const buf: Pinned<Buf> | null = seenBeforeName !== null ? seenBeforeName.clone() : null;
    return new Within(
      /* config */ this,
      seen,
      /* beforeName */ candidate,
      /* nameAt */ directory.length + bitOf(!endsWithText(directory, "/")),
      /* relative */ (buf ?? pinned(new Buf())).moved(),
      /* merged */ null,
      /* directoryVerdicts */ new Vec<[u32, boolean, boolean]>(64),
      /* known */ new Vec<[[u64 | null, u64], Pinned<Vec<u32>> | null]>(),
      /* missingFrameworks */ 0,
    );
  }

  /**
   * `Config.isDirectoryIgnored` for a directory inside the base path whose ancestors are known not to be
   * ignored.
   */
  isDirectoryIgnoredIn(this: Pinned<Config>, directory: Bytes, dotfiles: Dotfiles): boolean {
    const relative = pinned(this.relative(directory));
    if (relative.length === 0) return false;
    if (isExternal(relative.bytes())) return true;
    relative.push(ch("/"));
    return this.isIgnoredGlobally(relative.bytes(), dotfiles);
  }

  /** True if a file inside the base path is ignored. Assumes the containing directory isn't. */
  isFileIgnoredIn(this: Pinned<Config>, file: Bytes, dotfiles: Dotfiles): boolean {
    return this.isIgnoredGlobally(this.relative(file).bytes(), dotfiles);
  }

  /** ESLint's `isDirectoryIgnored`. `directory` is absolute. */
  isDirectoryIgnored(this: Pinned<Config>, directory: Bytes, dotfiles: Dotfiles): boolean {
    const relative = pinned(this.relative(directory));
    if (relative.length === 0) return false;
    if (isExternal(relative.bytes())) return true;
    // A directory is ignored if one of its ancestors is.
    let end: usize = bitOf(startsWithText(relative.bytes(), "/"));
    while (end < relative.length) {
      const more = indexOfCharUsize(cut(relative.room, end, relative.length), ch("/")) ?? relative.length - end;
      end += more;
      if (this.isIgnoredGlobally(concat(cut(relative.room, 0, end), letters("/")).bytes(), dotfiles)) return true;
      end++;
    }
    return false;
  }

  /**
   * Builds a config from an `.oxlintrc.json`. `basePath` is the absolute path of the file's directory.
   *
   * `load(directory, name)` reads a file listed in `extends`, relative to `directory`. It isn't called for the
   * configs that ESLint and typescript-eslint publish: `eslint:recommended`,
   * `plugin:@typescript-eslint/recommended`, `typescript-eslint/strict`, ..
   *
   * The plugins listed in `jsPlugins` are skipped, with a note.
   */
  static fromRcJson(registry: Pinned<Registry>, basePath: Bytes, json: Json, load: (a: Bytes, b: Bytes) => Json | null): Config {
    return Config.fromRc(registry, basePath, json, load, null);
  }

  /** Like `Config.fromRcJson`, but loads the plugins listed in `jsPlugins`. */
  static fromRcJsonWithPlugins(
    registry: Pinned<Registry>,
    basePath: Bytes,
    json: Json,
    load: (a: Bytes, b: Bytes) => Json | null,
    loadPlugin: (a: Bytes, b: Bytes, c: Bytes | null) => Pinned<JsPluginRulesPlugin>,
  ): Config {
    return Config.fromRc(registry, basePath, json, load, loadPlugin);
  }

  /** ESLint's `getConfigWithStatus`. `file` is absolute. */
  get(this: Pinned<Config>, registry: Pinned<Registry>, file: Bytes): FileConfig {
    return this.getWithFrameworks(registry, file, 31);
  }

  static fromRc(
    registry: Pinned<Registry>,
    basePath: Bytes,
    json: Json,
    load: (a: Bytes, b: Bytes) => Json | null,
    loadPlugin: ((a: Bytes, b: Bytes, c: Bytes | null) => Pinned<JsPluginRulesPlugin>) | null,
  ): Config {
    const basePath2 = pinned(absolute(basePath));
    const categories = pinned(vecOf<[Pinned<Buf>, Severity]>([[Buf.ofText("correctness"), Severity.Warn]]));
    const rc = pinned(
      new Rc(
        new Reader(
          registry,
          basePath2.clone(),
          /* prefersTypescriptRules */ true,
          /* hasEveryRule */ false,
          /* objects */ new Vec<Pinned<ConfigObject>>(),
          /* notes */ new Vec<Pinned<Buf>>(),
          /* advice */ new Vec<Pinned<Buf>>(),
          /* unknownRules */ new Vec<Bytes>(),
          /* jsPlugins */ new Vec<Pinned<JsPluginRulesPlugin>>(),
          /* jsPluginLocationIndices */ new Vec<u32>(),
          /* jsLocations */ new Vec<[Bytes, Json]>(),
          /* defaults */ 0,
          /* foreignPrefixes */ new Vec<Bytes>(),
          /* named */ 0,
          /* hasUnknownResolver */ false,
          /* pluginsHandingBack */ new Vec<Bytes>(),
        ),
        load,
        loadPlugin,
        vecOf<[Pinned<Buf>, Severity]>(categories.all().map(x => [pinned(x[0].clone()), x[1]])),
        categories.moved(),
        /* plugins */ new Vec<Pinned<Buf>>(),
        /* overrides */ new Vec<[Pinned<ConfigObject>, Pinned<Vec<Pinned<Buf>>> | null]>(),
        /* options */ new Vec<[Pinned<Buf>, Json]>(),
        /* filePlugins */ new Vec<Pinned<Buf>>(),
        /* overrideRules */ new Vec<[Pinned<Vec<[Pinned<Buf>, Json]>>, Pinned<Vec<Pinned<Buf>>>]>(),
        /* namedPlugins */ null,
      ),
    );
    const files = pinned(vecOf<Pinned<Records<Pattern>>>([recordsOver(recordsOf([Pattern.new(LINTED_FILES)]))]));
    rc.reader.objects.push(
      new ConfigObject(
        /* basePath */ null,
        files,
        /* ignores */ null,
        /* ignoreLines */ null,
        /* isGlobalIgnores */ false,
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
    // oxlint's built-in ignores. `node_modules` isn't one of them, because a `.gitignore` covers it.
    const ignores = pinned(new Records<Pattern>());
    ignores.reserve(5);
    for (const item of [
      letters("**/.git/"),
      letters("**/.jj/"),
      letters("**/*.min.*"),
      letters("**/*-min.*"),
      letters("**/*_min.*"),
    ] as const) {
      ignores.push(Pattern.new(item));
    }
    rc.reader.objects.push(
      new ConfigObject(
        /* basePath */ null,
        /* files */ null,
        ignores,
        /* ignoreLines */ null,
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
    // A placeholder for the categories' rules, which are only known once all files are read.
    const categoriesAt = rc.reader.objects.length;
    rc.reader.objects.push(ConfigObject.default());
    pinned(rc.file(json, basePath2.bytes(), false));
    const next = pinned(rc.categoryRules(rc.categories.all(), it => rc.hasPlugin(it)));
    rc.reader.objects.room[categoriesAt].rules.become(next);
    const nextWithoutRules = pinned(rc.withoutRules(rc.categories.all(), it => rc.hasPlugin(it)));
    rc.reader.objects.room[categoriesAt].withoutRules.become(nextWithoutRules);
    const lacking = pinned(rc.missingCategoryRules());
    if (lacking.length !== 0) {
      const string2 = String(lacking.length);
      const bytes = lacking.length === 1 ? RULE_ENABLED_BY : RULES_ENABLED_BY;
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of lacking.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      rc.reader.note([bytesNear(string2), bytes, buf.bytes()]);
    }
    const oxlintPrintConfig = pinned(rc.printed(json, categoriesAt));
    // A setting for a rule of a plugin that isn't on has no effect.
    const objects = pinned(rc.reader.objects.taken());
    for (const object of objects.all()) {
      object.rules.retain(it => {
        const builtinPlugin = it.builtinPlugin;
        return builtinPlugin === null || rc.hasPlugin(builtinPlugin);
      });
    }
    const room = pinned(rc.takeOverrides());
    objects.add(room.all());
    room.length = 0;
    rc.reader.objects.become(objects);
    const unknownRules = pinned(rc.reader.unknownRules.taken());
    unknownRules.retain(id => {
      const plugin = parseRuleId(id)[0];
      if (
        PLUGIN_NAMES.some(other => isSame(other, plugin)) &&
        !rc.plugins.all().some(x => isSame(cowDeref_U8s(canonicalOxlintPlugin(x.bytes())), plugin))
      )
        return false;
      rc.reader.objects.all();
      const rcConfigObjects = rc.reader.objects.all();
      const vec = pinned(new Vec<Pinned<RuleSetting>>());
      for (const part of rcConfigObjects) {
        if ((part.files !== null) !== false) continue;
        for (const rule of part.rules.all()) {
          if (!isSame(rule.id, id)) continue;
          vec.push(rule);
        }
      }
      const ruleSettings = vec.all();
      if (0 < ruleSettings.length && ruleSettings[ruleSettings.length - 1 - 0].severity !== Severity.Off) return true;
      // A rule from an extended file that the extending file turns off stays off, unless an override turns it on.
      const configObjects2 = rc.reader.objects.all();
      let found: boolean = false;
      outer: for (const part of configObjects2) {
        if ((part.files !== null) !== true) continue;
        for (const rule of part.rules.all()) {
          if (!isSame(rule.id, id)) continue;
          if (rule.severity !== Severity.Off) {
            found = true;
            break outer;
          }
        }
      }
      return found;
    });
    rc.reader.unknownRules.become(unknownRules);
    const byKindOfFile = pinned(rc.rulesByFileKind());
    rc.reader.objects.add(byKindOfFile.all());
    byKindOfFile.length = 0;
    const oxlintrcOptions = pinned(rc.options.taken());
    // `oxc/no-barrel-file` depends on this.
    const withoutModules = !rc.hasPlugin(LintRulePlugin.Import);
    const base = pinned(rc.reader.moved().finish(new Semantics(false, true, false)));
    return new Config(
      base.basePath.moved(),
      base.objects.moved(),
      base.keepsOptions,
      base.acceptsAllPlugins,
      base.isLegacy,
      base.eslintMajor,
      withoutModules,
      base.infersGlobals,
      base.lintsAllNamedFiles,
      base.dotPatterns,
      base.prefersTypescriptRules,
      base.hasEveryRule,
      oxlintrcOptions.moved(),
      oxlintPrintConfig.moved(),
      base.notes.moved(),
      base.advice.moved(),
      base.unknownRules.moved(),
      base.jsPlugins.moved(),
      base.jsPluginLocationIndices.moved(),
      base.jsLocations.moved(),
      base.hasTwins,
      base.heads.moved(),
      base.cache,
    );
  }

  /**
   * Like `Config.get`, but skips config objects whose `ConfigObject.requiredFramework` isn't in `detected`, the
   * frameworks the file's project uses.
   */
  getWithFrameworks(this: Pinned<Config>, registry: Pinned<Registry>, file: Bytes, detected: Frameworks): FileConfig {
    const relative = pinned(this.relative(file));
    if (isExternal(relative.bytes())) return { kind: FileConfigKind.External };
    if (
      !this.lintsAllNamedFiles &&
      (this.isDirectoryIgnored(dirname(file), Dotfiles.AsConfigured) || this.isIgnoredGlobally(relative.bytes(), Dotfiles.AsConfigured))
    ) {
      return { kind: FileConfigKind.Ignored };
    }
    // ESLint 8 lints every file it's given, whatever its name.
    const missing = this.missingFrameworks(detected);
    return this.getIf(registry, file, !this.isLegacy, missing);
  }

  /**
   * The same for a file that's known to be inside the base path and not ignored: the code that walks the directories
   * has already called `Config.isDirectoryIgnored` on the way.
   */
  getUnlessIgnored(this: Pinned<Config>, registry: Pinned<Registry>, file: Bytes): FileConfig {
    return this.getIf(registry, file, true, 0);
  }

  /** With `mustMatch`, a file that no `files` matches has no config. `missing` is `Config.missingFrameworks`. */
  getIf(this: Pinned<Config>, registry: Pinned<Registry>, file: Bytes, mustMatch: boolean, missing: Frameworks): FileConfig {
    const relative = pinned(this.relative(file));
    const matching = this.matching(file, Candidate.new(relative.bytes()), null, mustMatch);
    if (matching !== null) {
      this.removeUnmet(matching, missing);
      return { kind: FileConfigKind.Matched, value: this.resolved(registry, matching.all()) };
    }
    return { kind: FileConfigKind.Unconfigured };
  }

  /** Frameworks that some config object requires and that aren't in `detected`. */
  missingFrameworks(this: Pinned<Config>, detected: Frameworks): Frameworks {
    "use inline";
    const all = this.objects.all();
    let sum: u8 = 0;
    for (const item of all) sum |= item.requiredFramework;
    return sum & (~detected & 255);
  }

  /** Removes the config objects that require one of the `missing` frameworks from `indices`. */
  removeUnmet(this: Pinned<Config>, indices: Pinned<Vec<u32>>, missing: Frameworks): void {
    if (missing === 0) return;
    let kept = 0;
    for (let i = 0; i < indices.length; i++) {
      const at = indices.room[i];
      const object = at < this.objects.length ? this.objects.room[at] : null;
      if (!(object !== null && (object.requiredFramework & missing) !== 0)) swap(indices.room, kept++, i);
    }
    indices.length = kept;
  }

  /** The merged result of the objects at `indices`. */
  resolved(this: Pinned<Config>, registry: Pinned<Registry>, indices: Lasting<u32[]>): Pinned<ResolvedConfig> {
    "use inline";
    return this.cache.withResolved(indices, () => this.merge(registry, indices));
  }

  /** The objects that apply to `file`. `parts` is its `Config.relative`. `null` means it has no config. */
  matching(this: Pinned<Config>, file: Bytes, parts: Candidate, entry: Entry | null, mustMatch: boolean): Pinned<Vec<u32>> | null {
    const matching2 = pinned(new Vec<u32>(64));
    let isMatched: boolean = false;
    const listed = this.heads.of(parts.path);
    const extensionMatches = this.heads.extensionMatches(parts.path);
    if (mustMatch && !extensionMatches.canBeLinted) return null;
    const byExtension = extensionMatches.canMatch;
    const all = this.objects.all();
    for (let index = 0; index < all.length; index++) {
      const object = all[index];
      if (!hasBit(byExtension.objects, index) || (listed !== null && !this.heads.allowsObject(listed, index))) continue;
      // Already computed for another file in the directory.
      const directoryEntry = entry !== null && hasBit(this.heads.directoryOnlyObjects, index) ? entry : null;
      const x = directoryEntry !== null ? directoryEntry.directoryVerdict(index) : null;
      if (x !== null) {
        const [applies, isLinted] = x;
        if (applies) matching2.push(index >>> 0);
        isMatched ||= isLinted;
        continue;
      }
      const basePath = object.basePath;
      let own: Pinned<Buf> | null;
      if (basePath !== null) {
        const known = entry !== null ? entry.pathRelativeToObject(index) : null;
        own = known ?? relativeToBase(basePath.bytes(), file);
      } else {
        own = null;
      }
      if (own !== null && isExternal(own.bytes())) continue;
      const objectIgnores = object.ignores;
      const ignores = objectIgnores !== null ? objectIgnores.all() : null;
      let applies: boolean;
      let isLinted: boolean;
      if (own !== null) {
        const f = (parts: Candidate): [boolean, boolean] => {
          // Returns whether the object applies, and whether that makes ESLint lint the file.
          const files = object.files;
          if (files === null) return [!object.isGlobalIgnores && !(ignores !== null && isIgnoredBy(ignores, parts, false)), false];
          const patterns = files.all();
          let found: boolean = false;
          for (let item = 0; item < patterns.length; item++) {
            const all = patterns[item];
            if (!(
              hasBit(byExtension.elements, this.heads.element(index, item)) &&
              (listed === null || this.heads.allows(listed, index, item))
            ))
              continue;
            if (all.all().every(x => x.isUniversal)) continue;
            if (all.all().every(x => x.matches(parts, false))) {
              found = true;
              break;
            }
          }
          if (found && !(ignores !== null && isIgnoredBy(ignores, parts, false))) return [true, true];
          let holds: boolean = false;
          for (let item = 0; item < patterns.length; item++) {
            const all = patterns[item];
            if (!(
              hasBit(byExtension.elements, this.heads.element(index, item)) &&
              (listed === null || this.heads.allows(listed, index, item))
            ))
              continue;
            if (!all.all().every(x => x.isUniversal)) continue;
            if (all.all().every(x => x.matches(parts, false))) {
              holds = true;
              break;
            }
          }
          return [holds && !(ignores !== null && isIgnoredBy(ignores, parts, false)), false];
        };
        const f2 = f(Candidate.new(own.bytes()));
        applies = f2[0];
        isLinted = f2[1];
      } else {
        const f = (parts: Candidate): [boolean, boolean] => {
          const files = object.files;
          if (files === null) return [!object.isGlobalIgnores && !(ignores !== null && isIgnoredBy(ignores, parts, false)), false];
          const patterns = files.all();
          let found: boolean = false;
          for (let item = 0; item < patterns.length; item++) {
            const all = patterns[item];
            if (!(
              hasBit(byExtension.elements, this.heads.element(index, item)) &&
              (listed === null || this.heads.allows(listed, index, item))
            ))
              continue;
            if (all.all().every(x => x.isUniversal)) continue;
            if (all.all().every(x => x.matches(parts, false))) {
              found = true;
              break;
            }
          }
          if (found && !(ignores !== null && isIgnoredBy(ignores, parts, false))) return [true, true];
          let holds: boolean = false;
          for (let item = 0; item < patterns.length; item++) {
            const all = patterns[item];
            if (!(
              hasBit(byExtension.elements, this.heads.element(index, item)) &&
              (listed === null || this.heads.allows(listed, index, item))
            ))
              continue;
            if (!all.all().every(x => x.isUniversal)) continue;
            if (all.all().every(x => x.matches(parts, false))) {
              holds = true;
              break;
            }
          }
          return [holds && !(ignores !== null && isIgnoredBy(ignores, parts, false)), false];
        };
        const partsF = f(parts);
        applies = partsF[0];
        isLinted = partsF[1];
      }
      if (directoryEntry !== null) directoryEntry.directoryVerdicts.push([index >>> 0, applies, isLinted]);
      if (applies) matching2.push(index >>> 0);
      isMatched ||= isLinted;
    }
    return isMatched || !mustMatch ? matching2 : null;
  }

  /** Returns oxlint's error for the shape of `json`, a whole `.oxlintrc.json`, before its contents are interpreted. */
  static checkShapeForOxlint(json: Json): void {
    shapeCheck(json);
  }

  /** `ConfiguredRule.reportedAs`. `builtinPlugin` is the plugin that the config writes the rule with. */
  reportedAs(this: Pinned<Config>, registry: Pinned<Registry>, entry: RuleEntry, builtinPlugin: LintRulePlugin | null): Pinned<Meta> {
    const meta = entry.meta;
    const isExtension = meta.plugin === LintRulePlugin.TypeScript && meta.extendsBaseRule === meta.name;
    if (!this.prefersTypescriptRules || !isExtension) return meta;
    if (
      oxlintCategory(LintRulePlugin.Eslint, meta.name) === null ||
      (oxlintCategory(LintRulePlugin.TypeScript, meta.name) !== null && builtinPlugin === LintRulePlugin.TypeScript)
    )
      return meta;
    const registryBytesNear = registry.get(LintRulePlugin.Eslint, bytesNear(meta.name));
    return registryBytesNear !== null ? registryBytesNear.meta : meta;
  }

  /** ESLint's `throwRuleNotFoundError` for a plugin that exists. `plugins` are the prefixes of the file's plugins. */
  missingJsRule(this: Pinned<Config>, registry: Pinned<Registry>, id: Bytes, plugins: Lasting<Bytes[]>): Buf {
    const [prefix, name] = parseRuleId(id);
    const message = pinned(
      concat(letters('Key "rules": Key "'), id, letters('": Could not find "'), name, letters('" in plugin "'), prefix, letters('".')),
    );
    const other =
      plugins.find(item => {
        if (item.length === 1 && item[0] === ch("@")) {
          return registry.get(LintRulePlugin.Eslint, name) !== null || formattingRule(name) !== null;
        }
        const jsRule = findJsRule(this.jsPlugins.all(), concat(item, letters("/"), name).bytes());
        if (jsRule !== undefined) return jsRule !== null;
        const prefix = pluginFromPrefix(item);
        return prefix !== null && registry.get(prefix, name) !== null;
      }) ?? null;
    if (other !== null) message.add(concat(letters(' Did you mean "'), other, letters("/"), name, letters('"?')).bytes());
    return message.moved();
  }

  /**
   * ESLint's or oxlint's error for options that the schema of a JavaScript plugin's rule rejects. `lines` come from
   * `schema::validateJs`.
   */
  jsOptionsError(this: Pinned<Config>, rule: Pinned<RulesRule>, options: Lasting<Json[]>, lines: Bytes): Buf {
    "use inline";
    if (this.prefersTypescriptRules) return oxlintJsOptionsError(rule, options, lines);
    return concat(letters('Key "rules": Key "'), rule.id, letters('":\n'), lines);
  }

  /** Configures `rule`, a JavaScript plugin's rule, with `options`. `config` keeps the first error. */
  jsRule(
    this: Pinned<Config>,
    config: Pinned<ResolvedConfig>,
    rule: Pinned<RulesRule>,
    severity: Severity,
    options: Lasting<Json[]>,
  ): ConfiguredJsRule {
    // ESLint 8 has already validated them, and accepts anything for a rule without a schema.
    const validated: Pinned<Vec<Json>> | ThrownVecU8 = this.isLegacy
      ? withJsDefaults(rule, options)
      : caught((): Pinned<Vec<Json>> => validateJs(rule, options), ThrownVecU8);
    if (severity !== Severity.Off && config.error === null && validated instanceof ThrownVecU8) {
      const lines = validated.error;
      config.error = this.jsOptionsError(rule, options, lines.bytes());
    }
    const configured = this.cache.jsRule(rule, options, () => {
      let options2: Pinned<Vec<Json>>;
      try {
        if (validated instanceof ThrownVecU8) throw validated;
        options2 = validated;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        options2 = withJsDefaults(rule, options);
      }
      return Configured.new(rule, options2.all());
    });
    return new ConfiguredJsRule(configured, severity, options, /* position */ config.rules.length);
  }

  /** Merges the objects at `indices`, then does what the constructor of ESLint's `Config` does. */
  merge(this: Pinned<Config>, registry: Pinned<Registry>, indices: Lasting<u32[]>): ResolvedConfig {
    let languageOptions: Json = { kind: JsonKind.Null } as Json;
    let settings: Json | null = null;
    const linter = pinned(new LinterOptions(false, Severity.Off, Severity.Off));
    const rules = pinned(new Records<RuleSetting>());
    const config = pinned(
      new ResolvedConfig(
        LanguageOptions.default(),
        LinterOptions.default(),
        /* rules */ new Records<ConfiguredRule>(),
        /* prepared */ null,
        /* hasNamedRules */ false,
        /* mayHandBack */ false,
        /* packageModule */ null,
        /* hasUnknownResolver */ false,
        /* jsRules */ new Vec<ConfiguredJsRule>(),
        new Vec<FormattingRule>(),
        /* pluginsWithoutRules */ new Vec<LintRulePlugin>(),
        /* jsSettings */ null,
        /* jsSettingsWithoutModuleSyntax */ null,
        /* jsPlugins */ new Vec<Pinned<JsPluginRulesPlugin>>(),
        /* foreignPlugins */ new Vec<Bytes>(),
        /* printedPlugins */ new Vec<Bytes>(),
        /* skipsUnknownRules */ this.acceptsAllPlugins,
        Skipped.None,
        /* missingRules */ new Vec<Bytes>(),
        this.prefersTypescriptRules,
        this.hasEveryRule,
        /* understandsOxlintComments */ this.prefersTypescriptRules,
        /* plugins */ null,
        /* languageName */ null,
        /* otherLanguageOptions */ null,
        /* dialect */ null,
        LineBreaks.EcmaScript,
        /* processor */ null,
        /* processorLocation */ null,
        /* changesLinter */ false,
        /* forEslint */ null,
        /* error */ null,
      ),
    );
    const plugins = pinned(new Vec<Bytes>());
    // The indices of the file's plugins in `jsLocations`, if their names don't determine that.
    const pluginIndices = pinned(new Vec<u32>());
    // In oxlint, `categories` only applies to the plugins that overrides add if one of the overrides lists a
    // different set of plugins than all the plugins that are on for the file.
    let sum: u32 = 0;
    for (const indice of indices) {
      const f = (index: u32): [u32, u32] | null => {
        if (index >= this.objects.length) return null;
        return this.objects.room[index].overridePluginSets;
      };
      const indiceF = f(indice);
      if (indiceF === null) continue;
      sum = (sum | indiceF[0] | indiceF[1]) >>> 0;
    }
    let found: boolean = false;
    for (const indice of indices) {
      const f = (index: u32): [u32, u32] | null => {
        if (index >= this.objects.length) return null;
        return this.objects.room[index].overridePluginSets;
      };
      const indiceF = f(indice);
      if (indiceF === null) continue;
      if (indiceF[0] !== sum) {
        found = true;
        break;
      }
    }
    for (const object of indices) {
      if (object >= this.objects.length) continue;
      const object2 = this.objects.room[object];
      if (object2.error !== null) {
        const error: Pinned<Buf> | null = object2.error;
        config.error = error !== null ? error.clone() : null;
        return config.moved();
      }
      const all = object2.plugins.all();
      const bytess = object2.foreignPlugins.all();
      for (const item of all) plugins.push(item);
      for (const item of bytess) plugins.push(item);
      for (const pluginIndex of object2.jsPlugins.all()) {
        if (!this.hasTwins) continue;
        if (pluginIndex < this.jsLocations.length) {
          const all = pluginIndices.all();
          let holds: boolean = false;
          for (const item of all) {
            if (item !== pluginIndex) {
              const bytes = item < this.jsLocations.length ? this.jsLocations.room[item][0] : null;
              const bytes2 = pluginIndex < this.jsLocations.length ? this.jsLocations.room[pluginIndex][0] : null;
              if (bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2)) {
                holds = true;
                break;
              }
            }
          }
          const bytes = holds ? this.jsLocations.room[pluginIndex][0] : null;
          if (bytes !== null) {
            const prefix = bytes as Bytes;
            config.error = concat(letters('Key "plugins": Cannot redefine plugin "'), prefix, letters('".'));
            return config.moved();
          }
        }
        pluginIndices.push(pluginIndex);
      }
      const mergeInto2 = (this.isLegacy as boolean)
        ? (a: Ref<Json>, b: Json): void => {
            mergeInto(a, b);
          }
        : (a: Ref<Json>, b: Json): void => {
            a.value = deepMergeInto(a.value, b);
          };
      const ref = new Ref<Json>(languageOptions);
      mergeInto2(ref, object2.languageOptions);
      languageOptions = ref.value;
      const objectSettings = object2.settings;
      if (objectSettings !== null) {
        if (settings === null && mergeIsIdentity(objectSettings, this.isLegacy)) {
          settings = objectSettings as Json | null;
        } else {
          if (settings === null) settings = { kind: JsonKind.Null } as Json | null;
          settings = jsonClone(settings!);
          const ref = new Ref<Json>(settings!);
          mergeInto2(ref, objectSettings);
          settings = ref.value;
        }
      }
      linter.mergeJson(object2.linterOptions);
      if (this.isLegacy as boolean) {
        configEslintrcMergeRules(rules, object2.rules.all());
      } else {
        const x = object2.overridePluginSets !== null && !found;
        let skipped: usize;
        if (x) {
          const ruleSettings = object2.rules.all();
          let count = 0;
          for (const ruleSetting of ruleSettings) {
            if (!ruleSetting.yields) break;
            count++;
          }
          skipped = count;
        } else {
          for (const withoutRule of object2.withoutRules.all()) config.skipRulesOf(withoutRule);
          skipped = 0;
        }
        const settings: Lasting<RuleSetting[]> =
          skipped <= object2.rules.length ? subarray(object2.rules.room, skipped, object2.rules.length) : [];
        configMergeMergeRules(rules, settings, this.keepsOptions);
      }
      for (const plugin of object2.foreignPlugins.all()) {
        if (!config.foreignPlugins.all().some(other => isSame(other, plugin))) config.foreignPlugins.push(kept(plugin));
      }
      for (const plugin of object2.printedPlugins.all()) {
        if (!config.printedPlugins.all().some(other => isSame(other, plugin))) config.printedPlugins.push(kept(plugin));
      }
      if (object2.language !== null) {
        const language: Bytes | null = object2.language;
        config.languageName = language !== null ? kept(language) : null;
      }
      if (object2.processor !== null) {
        const processor: Bytes | null = object2.processor;
        config.processor = processor !== null ? kept(processor) : null;
        config.processorLocation = object2.processorLocation;
      }
    }
    let eslint8: Pinned<Eslint8> | ThrownVecU8 | null;
    if (this.isLegacy) {
      try {
        const ref = new Ref<Json>(languageOptions);
        try {
          eslint8 = configEslintrcResolve(ref);
        } finally {
          languageOptions = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        eslint8 = e;
      }
    } else {
      eslint8 = null;
    }
    let eslint: Pinned<Eslint8> | null;
    if (eslint8 !== null && !(eslint8 instanceof ThrownVecU8)) {
      const eslint82 = eslint8 as Pinned<Eslint8>;
      eslint = eslint82;
    } else {
      if (eslint8 !== null && eslint8 instanceof ThrownVecU8) {
        const message = eslint8.error;
        config.error = message;
        return config.moved();
      }
      eslint = null;
    }
    // Other languages validate their own options.
    if (config.isJavascript()) config.validateLanguageOptions(languageOptions);
    else config.otherLanguageOptions = jsonClone(languageOptions);
    const language = this.languageOf(registry, config, plugins.all());
    const lineBreaks = language !== null ? language[0].lineBreaks() : LineBreaks.EcmaScript;
    let dialect: Dialect | null;
    if (language !== null) {
      const [language2, name] = language;
      let result: DynAny | ThrownLanguagesRejection;
      try {
        result = language2.configure(name, languageOptions);
      } catch (e) {
        if (!(e instanceof ThrownLanguagesRejection)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownLanguagesRejection)) {
        const configured = result as DynAny;
        dialect = new Dialect(language2, configured);
      } else if (result instanceof ThrownLanguagesRejection && result.error.kind === RejectionKind.Invalid) {
        const message = result.error.value;
        config.error = concat(letters('Key "languageOptions": '), message.bytes());
        dialect = null;
      } else {
        dialect = null;
      }
    } else {
      dialect = null;
    }
    config.lineBreaks = lineBreaks;
    const envTables = (this.isLegacy as boolean)
      ? Tables.Eslint8
      : !(this.isLegacy as boolean) && (this.prefersTypescriptRules as boolean)
        ? Tables.Oxlint
        : Tables.Today;
    const settings2 = settings ?? { kind: JsonKind.Null };
    // oxlint has no such setting.
    config.hasUnknownResolver = !this.prefersTypescriptRules && settingsHaveUnknownResolver(settings2);
    const make = (): GlobalsFromOptions => GlobalsFromOptions.new(languageOptions, envTables);
    const globals = this.cache.withGlobals(languageOptions, make);
    config.language.become(LanguageOptions.fromJsonWith(languageOptions, settings2, globals));
    // oxlint has no `parser`.
    config.language.rejectsWhatParserRejects = !this.prefersTypescriptRules;
    config.language.isOxlint = this.prefersTypescriptRules as boolean;
    config.language.hasNoForeignConfig = this.hasEveryRule;
    config.language.hasOxcScopes = this.prefersTypescriptRules as boolean;
    config.language.eslint8 = eslint;
    config.language.eslintMajor = this.eslintMajor;
    config.language.withoutModules = this.withoutModules;
    config.language.infersGlobals = this.infersGlobals;
    let decidesBySyntax = this.hasEveryRule;
    if (decidesBySyntax) {
      let result: boolean | ThrownVecU8;
      try {
        result = config.language.resolveSourceType(languageOptions);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownVecU8)) {
        const decidesBySyntax2 = result as boolean;
        decidesBySyntax = decidesBySyntax2;
      } else {
        const message = result.error;
        if (config.error === null) config.error = message;
        decidesBySyntax = false;
      }
    }
    let json: Json | null = null;
    for (let i = indices.length - 1; i >= 0; i--) {
      const f = (index: u32): Json | null => {
        if (index >= this.objects.length) return null;
        return this.objects.room[index].parserLocation;
      };
      const f2 = f(indices[i]);
      if (f2 !== null) {
        json = f2;
        break;
      }
    }
    const parserLocation = json;
    // Excludes the plugins that the file replaces with another plugin of the same name.
    let jsPlugins: Cow<Lasting<Pinned<JsPluginRulesPlugin>[]>, Pinned<Vec<Pinned<JsPluginRulesPlugin>>>>;
    if (!(this.hasTwins as boolean)) {
      jsPlugins = { kind: CowKind.Borrowed, value: this.jsPlugins.all() };
    } else {
      const all = this.jsPlugins.all();
      const all2 = this.jsPluginLocationIndices.all();
      const count = Math.min(all.length, all2.length);
      const vec = pinned(new Vec<Pinned<JsPluginRulesPlugin>>());
      for (let i = 0; i < count; i++) {
        const item = all[i];
        const pluginIndex = all2[i];
        let includes = pluginIndices.all().includes(pluginIndex);
        if (!includes) {
          includes = !pluginIndices.all().some(x => {
            const bytes = x < this.jsLocations.length ? this.jsLocations.room[x][0] : null;
            const bytes2 = pluginIndex < this.jsLocations.length ? this.jsLocations.room[pluginIndex][0] : null;
            return bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2);
          });
        }
        if (!includes) continue;
        vec.push(item);
      }
      jsPlugins = { kind: CowKind.Owned, value: vec };
    }
    let jsLocations: Cow<Lasting<[Bytes, Json][]>, Pinned<Vec<[Bytes, Json]>>>;
    if (!(this.hasTwins as boolean)) {
      jsLocations = { kind: CowKind.Borrowed, value: this.jsLocations.all() };
    } else {
      const all = this.jsLocations.all();
      const count = all.length;
      const vec = pinned(new Vec<[Bytes, Json]>());
      for (let i = 0; i < count; i++) {
        const item = all[i];
        let includes = pluginIndices.all().includes(i);
        if (!includes) {
          includes = !pluginIndices.all().some(x => {
            const bytes = x < this.jsLocations.length ? this.jsLocations.room[x][0] : null;
            const bytes2 = i < this.jsLocations.length ? this.jsLocations.room[i][0] : null;
            return bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2);
          });
        }
        if (!includes) continue;
        vec.push([kept(item[0]), jsonClone(item[1])]);
      }
      jsLocations = { kind: CowKind.Owned, value: vec };
    }
    config.linter.become(linter);
    const json2 = jsonGet(languageOptions, letters("parser"));
    const bytes = json2 !== null ? jsonAsStr(json2) : null;
    config.changesLinter = indices.some(x => x < this.objects.length && this.objects.room[x].changesLinter);
    if (config.mayRouteToEslint() && !config.changesLinter) {
      const languageName = config.languageName;
      const configuration = build(
        new Parts(
          languageName,
          languageOptions,
          config.language.settings,
          linter.copy(),
          rules.all(),
          parserLocation !== null && jsonGet(parserLocation, letters("module")) !== null ? parserLocation : null,
          plugins.all(),
          cowDeref<[Bytes, Json]>(jsLocations),
          cowDeref<Pinned<JsPluginRulesPlugin>>(jsPlugins),
        ),
      );
      config.forEslint = configuration;
    }
    for (const rule of rules.all()) {
      // ESLint's `throwRuleNotFoundError`, where it's certain that ESLint has no such rule.
      if (rule.severity !== Severity.Off && !this.acceptsAllPlugins && !this.hasEveryRule && config.error === null) {
        let problem: Pinned<Buf> | null;
        if (rule.plugin.length === 0) {
          const replacement = replacementOf(rule.id);
          let buf: Pinned<Buf> | null;
          if (replacement !== null) {
            const by = pinned(replaceOwned(bytesNear(replacement), letters(", "), letters(",")));
            buf = concat(letters('Rule "'), rule.id, letters('" was removed and replaced by "'), by.bytes(), letters('".'));
          } else {
            buf = null;
          }
          problem = buf;
        } else {
          const plugin = rule.plugin;
          if (plugins.all().some(other => isSame(other, plugin))) {
            problem = null;
          } else {
            const rulePlugin = pluginFromPrefix(rule.plugin);
            if (rulePlugin !== null && pluginIsAlwaysAvailable(rulePlugin)) {
              problem = null;
            } else {
              const plugin3 = rule.plugin;
              problem = concat(letters('Could not find plugin "'), plugin3, letters('" in configuration.'));
            }
          }
        }
        if (problem !== null) {
          const problem2 = problem as Pinned<Buf>;
          config.error = concat(letters('Key "rules": Key "'), rule.id, letters('": '), problem2.bytes());
        }
      }
      // In ESLint 8 that's a message in every file.
      const eslint82 = config.language.eslint8;
      if (eslint82 !== null && eslint82.lacksRule(rule.id, cowDeref<Pinned<JsPluginRulesPlugin>>(jsPlugins))) {
        if (rule.severity !== Severity.Off) config.missingRules.push(rule.id);
        continue;
      }
      const foreign = config.foreignPlugins;
      if (!this.prefersTypescriptRules) {
        const registryRule = findFormattingRule(registry, rule.id, foreign.all(), cowDeref(jsPlugins));
        if (registryRule !== null) {
          if (rule.severity !== Severity.Off) config.skipped = Skipped.Any as Skipped;
          config.formattingRules.push(
            new FormattingRule(
              registryRule,
              rule.severity,
              rule.options.moved(),
              /* position */ [config.rules.length, config.jsRules.length],
            ),
          );
          continue;
        }
      }
      // A plugin in `jsPlugins` hides a built-in plugin with the same name.
      const js = findJsRule(cowDeref(jsPlugins), rule.id);
      const prefix = parseRuleId(rule.id)[0];
      // Except for a rule written with oxlint's name for the built-in plugin (`node/..`), or one that comes from
      // a category.
      const isNativeForOxlint = this.prefersTypescriptRules && rule.builtinPlugin !== null;
      const isHidden = js !== undefined && this.acceptsAllPlugins && !isNativeForOxlint && !config.prefersNativeRulesOf(registry, prefix);
      const native = isHidden ? null : config.findRule(registry, rule.id);
      // An extra instance of a rule, under a name. If one of the config's plugins has the prefix, the name
      // belongs to that plugin instead.
      const isFree = native === null && js === undefined && !config.foreignPlugins.all().some(x => isSame(x, prefix));
      const base = isFree ? registry.baseOf(rule.id) : null;
      const name = base !== null ? kept(rule.id) : null;
      const entry = native ?? base;
      if (entry === null) {
        if (entry === null && js !== undefined && js !== null) {
          const options = rule.options.all();
          const rule2 = this.jsRule(config, js, rule.severity, options);
          config.jsRules.push(rule2);
          continue;
        }
        if (entry === null && js !== undefined && js === null) {
          if (rule.severity !== Severity.Off && config.error === null) config.error = this.missingJsRule(registry, rule.id, plugins.all());
          continue;
        }
        if (rule.severity !== Severity.Off) config.skip(isText(prefix, "jsdoc"));
        continue;
      }
      const options = rule.options.all();
      const defaults = pinned(rule.defaults.moved());
      // Many configs have the same options for a rule. A config that has an error, or has the rule off, doesn't
      // validate anything.
      const isValidated = options.length !== 0 && config.error === null && rule.severity !== Severity.Off;
      const x = isValidated ? registry.indexOf(entry) : undefined;
      const index = x !== undefined ? x : null;
      if (!this.isLegacy && !(index !== null && this.cache.isValid(index, options))) {
        config.validate(entry, name, rule.severity, options);
        if (index !== null && config.error === null) this.cache.setValid(index, options);
      }
      const rule2 = js !== undefined ? js : null;
      let orElse: ConfiguredJsRule | null;
      if (rule2 !== null && entry.meta.handsBack) {
        const location = cowDeref<[Bytes, Json]>(jsLocations).find(item => isSame(item[0], prefix)) ?? null;
        let module: Bytes | null;
        if (location !== null) {
          const f = (it: [Bytes, Json]): Bytes | null => {
            const json = jsonGet(it[1], letters("module"));
            if (json === null) return null;
            return jsonAsStr(json);
          };
          module = f(location);
        } else {
          module = null;
        }
        if (rule.severity !== Severity.Off && config.packageModule === null) config.packageModule = module !== null ? kept(module) : null;
        orElse = this.jsRule(config, rule2, rule.severity, options);
      } else {
        orElse = null;
      }
      const reportedAs = this.reportedAs(registry, entry, rule.builtinPlugin);
      config.hasNamedRules ||= name !== null;
      config.mayHandBack ||= orElse !== null && rule.severity !== Severity.Off;
      config.rules.push(
        ConfiguredRule.new(entry, rule.severity, options).withDefaults(defaults).reportAs(reportedAs).named(name).or(orElse),
      );
    }
    if (this.prefersTypescriptRules) {
      const configuredRules = config.rules.all();
      config.language.parserTracksNames = !configuredRules.some(x => x.severity !== Severity.Off && x.entry.meta.name === "no-unused-vars");
      const configuredRules2 = config.rules.all();
      const vec = pinned(new Vec<Pinned<Meta>>());
      for (const item of configuredRules2) {
        if (!(item.severity !== Severity.Off && isMissingInOxlint(item.reportedAs))) continue;
        vec.push(item.entry.meta);
      }
      config.language.rulesMissingInOxlint.become(vec);
    }
    // oxlint looks up the severity of a tsgolint report by the rule's bare name, and finds ESLint's rule first if it's on.
    if (this.prefersTypescriptRules) {
      const end = config.rules.length;
      for (let at = 0; at < end; at++) {
        const meta = config.rules.room[at].entry.meta;
        const it = config.rules.room[at];
        if (
          !(it.severity !== Severity.Off && it.entry.meta.plugin === LintRulePlugin.TypeScript) ||
          !meta.requiresTypes ||
          meta.extendsBaseRule !== meta.name
        )
          continue;
        let left = config.rules.all();
        let configuredRule: Pinned<ConfiguredRule> | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const it = left2[0];
          if (!(it.severity !== Severity.Off && it.entry.meta.plugin === LintRulePlugin.Eslint)) continue;
          if (it.entry.meta.name === meta.name) {
            configuredRule = it;
            break;
          }
        }
        if (configuredRule !== null) config.rules.room[at].severity = configuredRule.severity;
      }
    }
    if (this.jsPlugins.length !== 0) {
      // ESLint looks for a rule in the plugins of the objects that apply to the file.
      const plugins2 = cowDeref<Pinned<JsPluginRulesPlugin>>(jsPlugins);
      const vec = pinned(new Vec<Pinned<JsPluginRulesPlugin>>());
      for (const item of plugins2) {
        if (!(this.acceptsAllPlugins || this.hasEveryRule || plugins.all().some(other => isSame(other, item.name)))) continue;
        vec.push(item);
      }
      config.jsPlugins.become(vec);
      const sources = pinned(new Vec<Json>());
      for (const indice of indices) {
        const f = (index: u32): Json | null => {
          if (index >= this.objects.length) return null;
          return this.objects.room[index].source;
        };
        const json = f(indice);
        if (json === null) continue;
        sources.push(json);
      }
      config.jsSettings = FileSettings.fromObjects(config.language, sources.all(), parserLocation);
    }
    // Only set from here on, because a rule that's turned off can be configured without its plugin.
    if (!this.acceptsAllPlugins && !this.hasEveryRule) {
      const implemented = pinned(new Vec<LintRulePlugin>());
      for (const plugin of plugins.all()) {
        if (!!config.foreignPlugins.all().some(x => isSame(x, plugin))) continue;
        const plugin2 = pluginFromPrefix(plugin);
        if (plugin2 === null) continue;
        if (!implemented.all().includes(plugin2)) implemented.push(plugin2);
      }
      config.plugins = implemented;
    }
    config.language.hasRuleThatRequiresTypes = config.hasEnabled(it => it.requiresTypes);
    if (decidesBySyntax) {
      config.language.decideBySyntax();
      const commonjs = config.language.withoutModuleSyntax;
      const commonjs2 = commonjs !== null && config.jsSettings !== null ? commonjs : null;
      // There's no config file, so no object has a `$source`.
      config.jsSettingsWithoutModuleSyntax = commonjs2 !== null ? FileSettings.fromObjects(commonjs2, [], parserLocation) : null;
    }
    // ESLint 10 and later reject a rule that doesn't support the file's language.
    const configuredRules = config.rules.all();
    const unsupported = pinned(new Vec<Pinned<Buf>>());
    for (const configuredRule of configuredRules) {
      if (configuredRule.severity === Severity.Off) continue;
      if (config.supportsLanguage(configuredRule.entry.meta)) continue;
      const buffer = pinned(ruleIdToVec({ kind: RuleIdKind.Known, value: configuredRule.entry.meta }));
      unsupported.push(concat(letters('\n\t- "'), buffer.bytes(), letters('"')));
    }
    // A rule that isn't specific to the language belongs to a package, or expects JavaScript that isn't there.
    const configFound = config.rules.all().every(item => {
      if (item.severity === Severity.Off) return true;
      return item.entry.meta.languages.length !== 0;
    });
    const holds = configFound && unsupported.length === 0 && config.jsRules.all().every(x => x.severity === Severity.Off);
    const isFullyNative = holds && config.skipped === Skipped.None && config.missingRules.length === 0;
    if (unsupported.length !== 0 && config.error === null && this.eslintMajor >= 10) {
      const normalizedLanguageName = config.normalizedLanguageName();
      const buf = pinned(new Buf());
      for (const item of unsupported.all()) buf.add(item.bytes());
      config.error = concat(KEY_RULES_THE, normalizedLanguageName, letters('":'), buf.bytes());
    }
    config.dialect = dialect !== null && isFullyNative ? dialect : null;
    return config.moved();
  }

  /**
   * The built-in language that `config`'s `language` refers to, and its name within the plugin. `plugins` has the
   * prefixes of the plugins that are configured for the file.
   */
  languageOf(
    this: Pinned<Config>,
    registry: Pinned<Registry>,
    config: Pinned<ResolvedConfig>,
    plugins: Lasting<Bytes[]>,
  ): [Language, Bytes] | null {
    const fullName = config.languageName;
    if (fullName === null) return null;
    const slash = immutableLastIndexOfChar(fullName, ch("/"));
    if (slash === null) return null;
    const prefix = cut(fullName, 0, slash);
    const name = cut(fullName, slash + 1);
    const isBuiltIn =
      plugins.some(other => isSame(other, prefix)) &&
      !config.foreignPlugins.all().some(x => isSame(x, prefix)) &&
      !this.isLegacy &&
      !this.prefersTypescriptRules;
    const plugin = pluginFromPrefix(prefix);
    if (plugin === null) return null;
    const language = registry.language(plugin, name);
    if (language === null) return null;
    return isBuiltIn ? [language, name] : null;
  }

  /**
   * Builds a config from the ESLint 8 config files that apply to a directory: outermost first, then what the command
   * line adds. See the [module](self). It moves `LegacyFile.json` out of each file.
   */
  static fromLegacy(
    registry: Pinned<Registry>,
    options: Pinned<LegacyOptions>,
    files: Lasting<LegacyFile[]>,
    load: (a: LegacyKind, b: Bytes, c: Bytes, d: Bytes) => Json,
    loadPlugin: (a: Json, b: Bytes) => Pinned<JsPluginRulesPlugin>,
  ): Config {
    // A `--rulesdir` rule with the same name as an ESLint rule inherits nothing from it.
    const rules = options.rules;
    let replaced: Lasting<[Pinned<Buf>, Json][]> | null;
    if (rules !== null) {
      const f = (it: Json): Lasting<[Pinned<Buf>, Json][]> | null => {
        const json = jsonGet(it, letters("rules"));
        if (json === null) return null;
        return jsonAsObject(json);
      };
      replaced = f(rules);
    } else {
      replaced = null;
    }
    const defaults = eslint8Defaults();
    if (defaults.kind === JsonKind.Object) {
      const entries = defaults.value;
      const replaced2: Lasting<[Pinned<Buf>, Json][]> = replaced !== null ? replaced : [];
      entries.retain(it => !replaced2.some(x => isSame(x[0].bytes(), it[0].bytes())));
    }
    const legacy = pinned(
      new Legacy(
        new Reader(
          registry,
          /* basePath */ absolute(options.root),
          /* prefersTypescriptRules */ false,
          /* hasEveryRule */ false,
          /* objects */ new Vec<Pinned<ConfigObject>>(),
          /* notes */ new Vec<Pinned<Buf>>(),
          /* advice */ new Vec<Pinned<Buf>>(),
          /* unknownRules */ new Vec<Bytes>(),
          /* jsPlugins */ new Vec<Pinned<JsPluginRulesPlugin>>(),
          /* jsPluginLocationIndices */ new Vec<u32>(),
          /* jsLocations */ new Vec<[Bytes, Json]>(),
          /* defaults */ 0,
          /* foreignPrefixes */ new Vec<Bytes>(),
          /* named */ 0,
          /* hasUnknownResolver */ false,
          /* pluginsHandingBack */ new Vec<Bytes>(),
        ),
        load,
        options,
        /* plugins */ new Records<LoadedPlugin>(),
        /* elements */ new Vec<Pinned<Element>>(),
        defaults,
        /* ignored */ new Records<IgnorePattern>(),
        /* typescriptEslint */ null,
      ),
    );
    legacy.reader.addNamed(vecOf(options.named.map(x => [x[0], jsonClone(x[1])])));
    // The files that ESLint lints in a directory. An override adds its patterns.
    const optionsExtensions = options.extensions;
    let extensions: Pinned<Vec<Json>>;
    if (optionsExtensions === null) {
      extensions = vecOf([eslintrcText(letters("**/*.js"))]);
    } else {
      const all = pinned(new Vec<Json>());
      all.reserve(optionsExtensions.length);
      for (const optionsExtension of optionsExtensions) {
        all.push({
          kind: JsonKind.String,
          value: pinned(concat(letters("**/*."), stripPrefix(optionsExtension.bytes(), ".") ?? optionsExtension.bytes())),
        });
      }
      extensions = all;
    }
    const bufs = jsonAsObject(legacy.defaults);
    const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const json = eslintrcObject(vecOf([[letters("language"), eslintrcText(letters("@/js"))]]));
    const object2 = eslintrcObject(vecOf([[letters("files"), { kind: JsonKind.Array, value: extensions }]]));
    const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
    vec.reserve(all.length);
    for (const [id, options] of all) vec.push([id.clone(), offWith(options)]);
    const jsons: Lasting<Json[]> = [json, object2, eslintrcObject(vecOf([[letters("rules"), { kind: JsonKind.Object, value: vec }]]))];
    for (const default_ of jsons) {
      const legacyDefault = pinned(legacy.reader.object(default_));
      legacy.reader.objects.push(legacyDefault);
    }
    legacy.ignorePatterns([DEFAULT_PATTERNS[0]], options.cwd);
    legacy.reader.defaults = legacy.reader.objects.length;
    // `_loadConfigInAncestors`: from the innermost, up to one with `root`.
    const at = Math.min(options.cascade, files.length);
    const cascade = subarray(files, 0, at);
    const others = subarray(files, at);
    const directoryElements = pinned(new Vec<Pinned<Vec<Pinned<Element>>>>());
    for (let i = cascade.length - 1; i >= 0; i--) {
      const file = cascade[i];
      const json = file.json;
      file.json = { kind: JsonKind.Null } as Json;
      legacy.file(file, json);
      const elements = pinned(legacy.elements.taken());
      const elements2 = elements.all();
      let found: boolean | null = null;
      for (let i2 = elements2.length - 1; i2 >= 0; i2--) {
        const root = elements2[i2].root;
        if (root !== null) {
          found = root;
          break;
        }
      }
      const isRoot = found === true;
      directoryElements.push(elements);
      if (isRoot) break;
    }
    const elements = directoryElements.all();
    const vec2 = pinned(new Vec<Pinned<Element>>());
    for (let i = elements.length - 1; i >= 0; i--) {
      for (const item of elements[i].all()) vec2.push(item);
    }
    legacy.elements.become(vec2);
    for (const other of others) {
      const json = other.json;
      other.json = { kind: JsonKind.Null } as Json;
      legacy.file(other, json);
    }
    const legacyElements = pinned(legacy.elements.taken());
    const named = pinned(namedOf(legacyElements.all()));
    legacy.applyTypescriptEslintVersion(named, legacyElements.all());
    legacy.loadJsPlugins(legacyElements.all(), named, loadPlugin);
    legacy.validateElements(legacyElements.all(), named);
    for (const element of legacyElements.all()) legacy.convert(element, named);
    const dotPatterns = legacy.reader.objects.length;
    const ignores = legacy.ignores();
    legacy.reader.objects.add([ignores[0], ignores[1]]);
    legacy.conflicts(legacyElements.all());
    legacy.summary(named);
    const lintsAllNamedFiles = !options.ignore;
    const base = pinned(legacy.reader.moved().finish(new Semantics(true, true, true)));
    return new Config(
      base.basePath.moved(),
      base.objects.moved(),
      base.keepsOptions,
      base.acceptsAllPlugins,
      base.isLegacy,
      base.eslintMajor,
      base.withoutModules,
      base.infersGlobals,
      lintsAllNamedFiles,
      dotPatterns,
      base.prefersTypescriptRules,
      base.hasEveryRule,
      base.oxlintrcOptions.moved(),
      base.oxlintPrintConfig.moved(),
      base.notes.moved(),
      base.advice.moved(),
      base.unknownRules.moved(),
      base.jsPlugins.moved(),
      base.jsPluginLocationIndices.moved(),
      base.jsLocations.moved(),
      base.hasTwins,
      base.heads.moved(),
      base.cache,
    );
  }
}

/**
 * The directory part of the relative paths that a `Config` matches against. It's shared by all entries of one
 * directory.
 */
export class Seen implements Value {
  constructor(
    /** For `Config.relative`. */
    readonly beforeName: Pinned<Buf> | null,
    /** For each object with its own base path, sorted by index. Empty without `beforeName`. */
    readonly byObjects: Pinned<Vec<[u32, Pinned<Buf> | null]>>,
  ) {}
}

/** A `Config` for the entries of one directory. */
class Within implements Value {
  constructor(
    readonly config: Pinned<Config>,
    readonly seen: Seen,
    /** `seen.beforeName` */
    readonly beforeName: Candidate | null,
    /** The offset of the name in an entry's path. */
    readonly nameAt: usize,
    /** `Config.relative` of the last entry that was looked up. */
    readonly relative: Inline<Pinned<Buf>>,
    /** The last merged objects, and the result. */
    public merged: [Pinned<Vec<u32>>, Pinned<ResolvedConfig>] | null,
    readonly directoryVerdicts: Inline<Pinned<Vec<[u32, boolean, boolean]>>>,
    readonly known: Inline<Pinned<Vec<[[u64 | null, u64], Pinned<Vec<u32>> | null]>>>,
    /** `Config.missingFrameworks` for this directory. Set by `Within.withFrameworks`. */
    public missingFrameworks: Frameworks,
  ) {}

  moved(): Within {
    return new Within(
      this.config,
      this.seen,
      this.beforeName,
      this.nameAt,
      this.relative.moved(),
      this.merged,
      this.directoryVerdicts.moved(),
      this.known.moved(),
      this.missingFrameworks,
    );
  }

  /**
   * Sets the frameworks detected for this directory. `Within.get` then skips config objects that require a different
   * one, like `Config.getWithFrameworks`.
   */
  withFrameworks(this: Pinned<Within>, detected: Frameworks): Within {
    this.missingFrameworks = this.config.missingFrameworks(detected);
    return this.moved();
  }

  /**
   * Returns the entry at `path` and the relative path that patterns match against, which ends with a slash for a
   * directory. For `null`, see `BeforeName`.
   */
  see(this: Pinned<Within>, path: Bytes, isDirectory: boolean): [Candidate, Entry] | null {
    if (this.nameAt > path.length) return null;
    const beforeName = this.beforeName;
    if (beforeName === null) return null;
    const name = cut(path, this.nameAt);
    this.relative.truncate(beforeName.path.length);
    this.relative.add(name);
    if (isDirectory) this.relative.push(ch("/"));
    return [
      beforeName.entry(this.relative.bytes()),
      new Entry(name, /* prefixesByObject */ this.seen.byObjects.all(), this.directoryVerdicts, this.known),
    ];
  }

  /** `Config.see` for the directory at `path`, which is an entry of this one. */
  seeChild(this: Pinned<Within>, path: Bytes): Seen {
    const config = this.config;
    const beforeName = this.seen.beforeName;
    if (!(this.nameAt <= path.length && beforeName !== null)) return config.see(path);
    const name = cut(path, this.nameAt);
    const beforeName2 = beforeName.bytes();
    const beforeName3 = pinned(concat(beforeName2, name, letters("/")));
    const all = this.seen.byObjects.all();
    const byObjects = pinned(new Vec<[u32, Pinned<Buf> | null]>());
    byObjects.reserve(all.length);
    for (const [index, known] of all) {
      let known2: Pinned<Buf> | null;
      if (known !== null) {
        const beforeName = known.bytes();
        known2 = concat(beforeName, name, letters("/"));
      } else {
        known2 = null;
      }
      byObjects.push([index, known2 ?? config.objects.room[index].see(config, path, beforeName3.bytes())]);
    }
    const seen = new Seen(beforeName3, byObjects);
    return seen;
  }

  /**
   * `Config.isDirectoryIgnored` for the directory at `path`, which is an entry. Assumes the containing
   * directory isn't ignored.
   */
  isDirectoryIgnored(this: Pinned<Within>, path: Bytes, dotfiles: Dotfiles): boolean {
    const config = this.config;
    const see = this.see(path, true);
    if (see !== null) {
      const parts = see[0];
      if (isExternal(parts.path)) return true;
    }
    if (see !== null) {
      const [parts, entry] = see;
      return config.isIgnoredGloballyAs(parts, entry, dotfiles);
    }
    return config.isDirectoryIgnoredIn(path, dotfiles);
  }

  /**
   * `Config.get` for the file at `path`, which is an entry. Assumes the containing directory isn't ignored.
   * `isSelected` means a pattern among the arguments matches it. ESLint 8 lints such a file whatever its name.
   */
  get(this: Pinned<Within>, registry: Pinned<Registry>, path: Bytes, dotfiles: Dotfiles, isSelected: boolean): FileConfig {
    const config = this.config;
    const mustMatch = !(isSelected && config.isLegacy);
    const missing = this.missingFrameworks;
    const see = this.see(path, false);
    if (see === null) {
      const isFileIgnoredIn = config.isFileIgnoredIn(path, dotfiles);
      if (config.isOutside(path)) return { kind: FileConfigKind.External };
      if (isFileIgnoredIn) return { kind: FileConfigKind.Ignored };
      return config.getIf(registry, path, mustMatch, missing);
    }
    const [parts, entry] = see;
    if (isExternal(parts.path)) return { kind: FileConfigKind.External };
    if (config.isIgnoredGloballyAs(parts, entry, dotfiles)) return { kind: FileConfigKind.Ignored };
    const nameKey = mustMatch ? config.heads.nameMatchKey(config.objects.all(), parts) : null;
    let x: Pinned<Vec<u32>> | null | undefined;
    if (nameKey !== null) {
      const all = entry.known.all();
      let found: [[u64 | null, u64], Pinned<Vec<u32>> | null] | null = null;
      for (const item of all) {
        const pair = item[0];
        if (pair[0] === nameKey[0] && pair[1] === nameKey[1]) {
          found = item;
          break;
        }
      }
      const x2: Pinned<Vec<u32>> | null | undefined = found !== null ? (found[1] !== null ? found[1].clone() : null) : undefined;
      x = x2;
    } else {
      x = undefined;
    }
    let matching: Pinned<Vec<u32>> | null;
    if (x !== undefined) {
      const known = x;
      matching = known;
    } else if (nameKey !== null && x === undefined) {
      const made = config.matching(path, parts, entry, mustMatch);
      entry.known.push([nameKey, made !== null ? made.clone() : null]);
      matching = made;
    } else {
      matching = config.matching(path, parts, entry, mustMatch);
    }
    if (matching === null) return { kind: FileConfigKind.Unconfigured };
    config.removeUnmet(matching, missing);
    // Most files in a directory have the same objects.
    const merged2 = this.merged;
    this.merged = null as [Pinned<Vec<u32>>, Pinned<ResolvedConfig>] | null;
    let merged: [Pinned<Vec<u32>>, Pinned<ResolvedConfig>];
    if (merged2 !== null && isSameList(merged2[0].all(), matching.all(), (x, y) => x === y)) {
      merged = merged2;
    } else {
      const resolved = config.resolved(registry, matching.all());
      merged = [matching, resolved];
    }
    this.merged = merged;
    return { kind: FileConfigKind.Matched, value: this.merged[1] };
  }
}

/** An entry of a `Within`'s directory. */
class Entry implements Value {
  constructor(
    readonly name: Bytes,
    readonly prefixesByObject: Lasting<[u32, Pinned<Buf> | null][]>,
    readonly directoryVerdicts: Pinned<Vec<[u32, boolean, boolean]>>,
    readonly known: Pinned<Vec<[[u64 | null, u64], Pinned<Vec<u32>> | null]>>,
  ) {}

  /** The entry's path relative to the base path of the object at `index`, if that's known. */
  pathRelativeToObject(index: usize): Pinned<Buf> | null {
    const objects = this.prefixesByObject;
    const result = searchBy(objects, x => {
      return orderOf(x[0], index);
    });
    if (!!(result instanceof ThrownUsize)) return null;
    if (result >= objects.length) return null;
    const buf = objects[result][1];
    if (buf === null) return null;
    return concat(buf.bytes(), this.name);
  }

  directoryVerdict(index: usize): [boolean, boolean] | null {
    const verdicts = this.directoryVerdicts;
    const found = verdicts.all().find(item => item[0] === index) ?? null;
    if (found === null) return null;
    return [found[1], found[2]];
  }
}

/** `shouldIgnorePath` for the `ignores` of one object. */
function isIgnoredBy(ignores: Lasting<Pattern[]>, path: Candidate, isIgnored: boolean): boolean {
  "use inline";
  for (const ignore of ignores) {
    if (!isIgnored && !ignore.isNegated) isIgnored = ignore.matches(path, false);
    else if (isIgnored && ignore.isNegated) isIgnored = !ignore.matches(path, true);
  }
  return isIgnored;
}

/** `Config.shadowedBuiltinPlugins` */
class ShadowedBuiltinPlugin implements Value {
  constructor(
    /** The prefix of the JavaScript plugin's rules. */
    readonly prefix: Bytes,
    /** The built-in plugin with the same name. */
    readonly plugin: LintRulePlugin,
    /** How many of its rules that are on somewhere are built in. */
    readonly builtIn: usize,
    /** How many aren't. */
    readonly others: usize,
  ) {}

  withBuiltIn(value: usize): ShadowedBuiltinPlugin {
    "use inline";
    return new ShadowedBuiltinPlugin(this.prefix, this.plugin, /* builtIn */ value, this.others);
  }

  withOthers(value: usize): ShadowedBuiltinPlugin {
    "use inline";
    return new ShadowedBuiltinPlugin(this.prefix, this.plugin, this.builtIn, /* others */ value);
  }
}

/**
 * oxlint's error for options that the schema of a JavaScript plugin's rule rejects. `lines` come from
 * `schema::validateJs`.
 */
export function oxlintJsOptionsError(rule: Pinned<RulesRule>, options: Lasting<Json[]>, lines: Bytes): Buf {
  const schema = rule.getAbout().schema;
  const takesNone =
    schema.kind === SchemaKind.None
      ? true
      : schema.kind === SchemaKind.Json && schema.value.kind === JsonKind.Array
        ? schema.value.value.length === 0
        : false;
  if (takesNone)
    return concat(letters("Failed to setup JS plugin options:\nError: "), letters("Rule '"), rule.id, letters("' does not accept options"));
  const printed = pinned(new Buf());
  const options2: Json = { kind: JsonKind.Array, value: withJsDefaults(rule, options) };
  writeJsonIndented(printed, options2, 0);
  return concat(
    letters("Failed to setup JS plugin options:\nError: "),
    letters("Options validation failed for rule '"),
    rule.id,
    letters("':\nOptions:\n"),
    printed.bytes(),
    letters("\nErrors:\n"),
    trimJsWhitespaceEnd(lines),
  );
}
