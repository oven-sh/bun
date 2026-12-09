"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, trimAscii, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiDigit, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { parseU64 } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, u64 } from "dough";
import { contains, containsChar, indexOf, indexOfCharUsize, split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import {
  BUILTIN_MODULES,
  Group as SortImportsIanvsGroup,
  type Matcher,
  MatcherKind,
  Options as SortImportsIanvsOptions,
  THIRD_PARTY_MODULES as SORT_IMPORTS_IANVS_THIRD_PARTY_MODULES,
  TYPES as SORT_IMPORTS_IANVS_TYPES,
} from "./ianvs.ts";
import { type How, HowKind, SortImports } from "./index.ts";
import { Options as SortImportsOrganizeOptions, TypeOrder } from "./organize.ts";
import { compile } from "./oxfmt/options.ts";
import {
  ByLength,
  Exclude,
  Group as SortImportsTrivagoGroup,
  Options as SortImportsTrivagoOptions,
  THIRD_PARTY_MODULES as SORT_IMPORTS_TRIVAGO_THIRD_PARTY_MODULES,
  TYPES as SORT_IMPORTS_TRIVAGO_TYPES,
} from "./trivago.ts";
import { Minimatch, MinimatchOptions } from "../../../lint/glob.ts";
import { parse } from "../../../lint/json.ts";
import { Regex } from "../../../lint/regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../../lint/regex/validator.ts";
import { jsonAsStr, jsonIntoArray } from "../../../sema/json.ts";

const IANVS_OPTIONS: [Bytes, Bytes, Bytes] = [
  letters("importOrderTypeScriptVersion"),
  letters("importOrderCaseSensitive"),
  letters("importOrderSafeSideEffects"),
];

const SET_TABLE: Lasting<Bytes[]> = [IANVS_OPTIONS[0], IANVS_OPTIONS[1], IANVS_OPTIONS[2]];

/**
 * The import-related options, by name. Values are raw JSON, except that a string has no quotes.
 *
 * | owner | options |
 * | --- | --- |
 * | both plugins | `plugins`, `importOrder`, `importOrderParserPlugins` |
 * | `@trivago/prettier-plugin-sort-imports` | `importOrderSeparation`, `importOrderSortSpecifiers`, `importOrderGroupNamespaceSpecifiers`, `importOrderCaseInsensitive`, `importOrderSideEffects`, `importOrderSortByLength`, `importOrderImportAttributesKeyword`, `importOrderExclude` |
 * | `@ianvs/prettier-plugin-sort-imports` | `importOrderTypeScriptVersion`, `importOrderCaseSensitive`, `importOrderSafeSideEffects` |
 * | `prettier-plugin-organize-imports` | `organizeImportsSkipDestructiveCodeActions`, `organizeImportsTypeOrder` |
 * | the `compilerOptions` in the file's `tsconfig.json`, which that plugin reads | `tsconfig.jsx`, `tsconfig.jsxFactory`, `tsconfig.jsxFragmentFactory`, `tsconfig.reactNamespace` |
 * | oxfmt | `sortImports`, which used to be `experimentalSortImports` |
 * | Bun | `bun.sortImports`, set by `sortImports` under `[fmt]` in bunfig.toml or by `--sort-imports` |
 */
export class Settings implements Value {
  constructor(readonly entries: Inline<Pinned<Vec<[Bytes, Bytes]>>>) {}

  clone(this: Pinned<Settings>): Settings {
    return new Settings(vecOf(this.entries.all().map(x => [kept(x[0]), kept(x[1])])));
  }

  equals(this: Pinned<Settings>, settings: Pinned<Settings>): boolean {
    return isSameList<[Bytes, Bytes]>(this.entries.all(), settings.entries.all(), (x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
  }

  static default(): Settings {
    return new Settings(new Vec<[Bytes, Bytes]>());
  }

  /** Stores the option `name` if it's import-related. A later value replaces an earlier one. */
  set(this: Pinned<Settings>, name: Bytes, value: Bytes): boolean {
    const isKnown =
      isText(name, "plugins") ||
      isText(name, "importOrder") ||
      isText(name, "importOrderParserPlugins") ||
      isText(name, "sortImports") ||
      isText(name, "experimentalSortImports") ||
      isText(name, "bun.sortImports") ||
      startsWithText(name, "organizeImports") ||
      isText(name, "tsconfig.jsx") ||
      isText(name, "tsconfig.jsxFactory") ||
      isText(name, "tsconfig.jsxFragmentFactory") ||
      isText(name, "tsconfig.reactNamespace") ||
      isSame(name, TRIVAGO_OPTIONS[0]) ||
      isSame(name, TRIVAGO_OPTIONS[1]) ||
      isSame(name, TRIVAGO_OPTIONS[2]) ||
      isSame(name, TRIVAGO_OPTIONS[3]) ||
      isSame(name, TRIVAGO_OPTIONS[4]) ||
      isSame(name, TRIVAGO_OPTIONS[5]) ||
      isSame(name, TRIVAGO_OPTIONS[6]) ||
      isSame(name, TRIVAGO_OPTIONS[7]) ||
      isSame(name, IANVS_OPTIONS[0]) ||
      isSame(name, IANVS_OPTIONS[1]) ||
      isSame(name, IANVS_OPTIONS[2]);
    if (isKnown) {
      this.entries.retain(entry => !isSame(entry[0], name));
      this.entries.push([kept(name), kept(value)]);
    }
    return isKnown;
  }

  /** Also counts `name` as one of the `plugins`, for `--plugin`. */
  addPlugin(this: Pinned<Settings>, name: Bytes): void {
    "use inline";
    const named = pinned(concat(this.get(letters("plugins")) ?? NOTHING, letters(" "), name));
    this.set(letters("plugins"), named.bytes());
  }

  /** True if one of the `plugins` is `name`, or ends with it. */
  listsPlugin(this: Pinned<Settings>, name: Bytes): boolean {
    "use inline";
    return contains(this.get(letters("plugins")) ?? NOTHING, name);
  }

  /** True if `prettier-plugin-organize-imports` is listed. It reads the `tsconfig.json`. */
  organizesImports(this: Pinned<Settings>): boolean {
    return this.listsPlugin(ORGANIZE_IMPORTS);
  }

  get(this: Pinned<Settings>, name: Bytes): Bytes | null {
    const result = this.entries.all().find(item => isSame(item[0], name)) ?? null;
    return result !== null ? result[1] : null;
  }

  boolean(this: Pinned<Settings>, name: Bytes, default_: boolean): boolean {
    const value = this.get(name);
    if (value === null) return default_;
    if (value !== null && isText(value, "true")) return true;
    if (value !== null && isText(value, "false")) return false;
    throw new ThrownVecU8(invalid(name, value));
  }

  /** An array of strings. A single string counts as an array of one. */
  strings(this: Pinned<Settings>, name: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
    const value = this.get(name);
    if (value === null) return null;
    if (!startsWithText(trimAsciiStart(value), "[")) return vecOf<Pinned<Buf>>([Buf.of(value)]);
    const json = parse(value);
    const items = json !== null ? jsonIntoArray(json) : null;
    if (items === null) throw new ThrownVecU8(invalid(name, value));
    const all = items.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    const found = all.every(item => {
      const str = jsonAsStr(item);
      if (str !== null) vec.push(Buf.of(str));
      return str !== null;
    });
    const strings = found ? vec : null;
    if (strings === null) throw new ThrownVecU8(invalid(name, value));
    return strings;
  }

  /**
   * True to behave like `@ianvs/prettier-plugin-sort-imports` where it differs from
   * `@trivago/prettier-plugin-sort-imports`, which it's a fork of. Decided by, in this order: the plugin that's
   * listed, then an option or a special word that only one of them has. Otherwise it falls back to trivago's, the
   * more popular one.
   */
  isIanvs(this: Pinned<Settings>, order: Lasting<Pinned<Buf>[]> | null): boolean {
    const plugins = this.get(letters("plugins")) ?? NOTHING;
    if (
      contains(plugins, letters("@ianvs/prettier-plugin-sort-imports")) ||
      contains(plugins, letters("@trivago/prettier-plugin-sort-imports"))
    )
      return contains(plugins, letters("@ianvs/prettier-plugin-sort-imports"));
    const names = SET_TABLE;
    let holds = this.entries.all().some(([bytes]) => {
      return names.some(other => isSame(other, bytes));
    });
    if (!holds) {
      const names = TRIVAGO_OPTIONS;
      holds = this.entries.all().some(([bytes]) => {
        return names.some(other => isSame(other, bytes));
      });
    }
    if (holds) {
      const names = SET_TABLE;
      return this.entries.all().some(([bytes]) => {
        return names.some(other => isSame(other, bytes));
      });
    }
    const bufs: Lasting<Pinned<Buf>[]> = order !== null ? order : [];
    return bufs.some(x => trimAscii(x.bytes()).length === 0 || contains(x.bytes(), letters("<TYPES>")));
  }

  trivago(this: Pinned<Settings>, order: Pinned<Vec<Pinned<Buf>>> | null): SortImportsTrivagoOptions {
    const order2 = order ?? pinned(new Vec<Pinned<Buf>>());
    if (!order2.all().some(x => isSame(x.bytes(), SORT_IMPORTS_TRIVAGO_THIRD_PARTY_MODULES)))
      order2.insert(0, Buf.of(SORT_IMPORTS_TRIVAGO_THIRD_PARTY_MODULES));
    let groups: Pinned<Vec<SortImportsTrivagoGroup>> | ThrownVecU8;
    try {
      const bufs = order2.all();
      const vec = pinned(new Vec<SortImportsTrivagoGroup>());
      vec.reserve(bufs.length);
      for (let i = 0; i < bufs.length; i++) {
        const text = bufs[i];
        const regex2 = pinned(settingsRegex(stripPrefixBytes(text.bytes(), SORT_IMPORTS_TRIVAGO_TYPES) ?? text.bytes()));
        const bufs2 = order2.all();
        const buffer = pinned(text.clone());
        vec.push(
          new SortImportsTrivagoGroup(
            buffer.bytes(),
            regex2,
            positionFrom(0, bufs2.length, i2 => isSame(bufs2[i2].bytes(), text.bytes())) ?? i,
          ),
        );
      }
      groups = vec;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      groups = e;
    }
    if (groups instanceof ThrownVecU8) throw groups;
    const isCaseInsensitive = this.boolean(letters("importOrderCaseInsensitive"), false);
    const separation = this.boolean(letters("importOrderSeparation"), false);
    const groupNamespaceSpecifiers = this.boolean(letters("importOrderGroupNamespaceSpecifiers"), false);
    const sortSpecifiers = this.boolean(letters("importOrderSortSpecifiers"), false);
    const value = this.get(letters("importOrderSortByLength"));
    let sortByLength: ByLength | null;
    if (value === null || (value !== null && isText(value, "null"))) sortByLength = null;
    else if (value !== null && isText(value, "asc")) sortByLength = ByLength.Ascending;
    else if (value !== null && isText(value, "desc")) sortByLength = ByLength.Descending;
    else throw new ThrownVecU8(invalid(letters("importOrderSortByLength"), value));
    const sideEffects = this.boolean(letters("importOrderSideEffects"), true);
    const value2 = this.get(letters("importOrderImportAttributesKeyword"));
    let attributesKeyword: Bytes;
    if (value2 === null || (value2 !== null && isText(value2, "with"))) attributesKeyword = letters("with");
    else if (value2 !== null && isText(value2, "assert")) attributesKeyword = letters("assert");
    else if (value2 !== null && isText(value2, "with-legacy")) attributesKeyword = letters("with-legacy");
    else throw new ThrownVecU8(invalid(letters("importOrderImportAttributesKeyword"), value2));
    const strings = (this.strings(letters("importOrderExclude")) ?? pinned(new Vec<Pinned<Buf>>())).all();
    const vec = pinned(new Vec<Exclude>());
    vec.reserve(strings.length);
    for (const string2 of strings) {
      vec.push(new Exclude(Minimatch.with(string2.bytes(), MinimatchOptions.default()), containsChar(string2.bytes(), ch("/"))));
    }
    return new SortImportsTrivagoOptions(
      /* order */ groups.moved(),
      isCaseInsensitive,
      separation,
      groupNamespaceSpecifiers,
      sortSpecifiers,
      sortByLength,
      sideEffects,
      attributesKeyword,
      /* exclude */ vec.moved(),
    );
  }

  /** `examineAndNormalizePluginOptions`. Returns `null` if `importOrder` is empty, which turns the plugin off. */
  ianvs(this: Pinned<Settings>, order: Pinned<Vec<Pinned<Buf>>> | null): SortImportsIanvsOptions | null {
    const order2 = order ?? pinned(vecOf([Buf.of(BUILTIN_MODULES), Buf.of(SORT_IMPORTS_IANVS_THIRD_PARTY_MODULES), Buf.ofText("^[.]")]));
    if (order2.length === 0) return null;
    const group = order2.room[0].bytes();
    const at = bitOf(trimAscii(group).length === 0);
    for (const word of [SORT_IMPORTS_IANVS_THIRD_PARTY_MODULES, BUILTIN_MODULES] as const) {
      if (!order2.all().some(x => isSame(x.bytes(), word))) order2.insert(at, Buf.of(word));
    }
    let groups: Pinned<Vec<SortImportsIanvsGroup>> | ThrownVecU8;
    try {
      const bufs = order2.all();
      const vec = pinned(new Vec<SortImportsIanvsGroup>());
      vec.reserve(bufs.length);
      for (let i = 0; i < bufs.length; i++) {
        const text = bufs[i];
        const text2 = text.bytes();
        let matcher: Matcher;
        if (trimAscii(text2).length === 0) {
          matcher = { kind: MatcherKind.Separator };
        } else if (isText(text.bytes(), "<THIRD_PARTY_MODULES>")) {
          matcher = { kind: MatcherKind.ThirdParty };
        } else if (isText(text.bytes(), "<BUILTIN_MODULES>")) {
          matcher = { kind: MatcherKind.Builtin };
        } else if (isText(text.bytes(), "<TYPES>")) {
          matcher = { kind: MatcherKind.Types };
        } else {
          const text2 = text.bytes();
          const at = indexOf(text2, SORT_IMPORTS_IANVS_TYPES);
          if (at !== null) {
            matcher = {
              kind: MatcherKind.Regex,
              regex: settingsRegex(concat(cut(text2, 0, at), cut(text2, at + SORT_IMPORTS_IANVS_TYPES.length)).bytes()),
              isForTypes: true,
            };
          } else {
            matcher = { kind: MatcherKind.Regex, regex: settingsRegex(text2), isForTypes: false };
          }
        }
        const bufs2 = order2.all();
        vec.push(new SortImportsIanvsGroup(matcher, positionFrom(0, bufs2.length, i2 => isSame(bufs2[i2].bytes(), text.bytes())) ?? i));
      }
      groups = vec;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      groups = e;
    }
    const hasTypes = order2.all().some(x => contains(x.bytes(), SORT_IMPORTS_IANVS_TYPES));
    const plugins = this.strings(letters("importOrderParserPlugins"));
    const hasTypescript = plugins === null || plugins.all().some(x => isText(x.bytes(), "typescript"));
    const letters2 = this.get(letters("importOrderTypeScriptVersion"));
    const x = letters2 !== null ? semver(letters2) : null;
    const version = x ?? [[1n, 0n, 0n], false];
    let safeSideEffects: Pinned<Vec<Pinned<Regex>>> | ThrownVecU8;
    try {
      const strings = (this.strings(letters("importOrderSafeSideEffects")) ?? pinned(new Vec<Pinned<Buf>>())).all();
      const vec = pinned(new Vec<Pinned<Regex>>());
      vec.reserve(strings.length);
      for (const string2 of strings) vec.push(settingsRegex(string2.bytes()));
      safeSideEffects = vec;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      safeSideEffects = e;
    }
    if (groups instanceof ThrownVecU8) throw groups;
    let combineTypeAndValueImports = !hasTypes;
    if (combineTypeAndValueImports) {
      let holds = hasTypescript;
      if (holds) {
        const [x, x2, x3]: [u64, u64, u64] = version[0];
        const versionX = version[1];
        holds = (orderOf(x, 4n) || orderOf(x2, 5n) || orderOf(x3, 0n) || bitOf(versionX) - bitOf(true)) < 0;
      }
      combineTypeAndValueImports = !holds;
    }
    const isCaseSensitive = this.boolean(letters("importOrderCaseSensitive"), false);
    if (safeSideEffects instanceof ThrownVecU8) throw safeSideEffects;
    return new SortImportsIanvsOptions(/* order */ groups, combineTypeAndValueImports, isCaseSensitive, safeSideEffects);
  }

  /**
   * Returns `null` if imports are left as they are, and `Err` with a message for the user if the settings are
   * invalid.
   */
  compile(this: Pinned<Settings>): Pinned<SortImports> | null {
    // The last one set wins.
    const all = this.entries.all();
    let found: [Bytes, Bytes] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const it = all[i];
      const x = it[0];
      if (isText(x, "sortImports") || isText(x, "experimentalSortImports") || isText(x, "bun.sortImports")) {
        found = it;
        break;
      }
    }
    if (found !== null) {
      const [name, value] = found;
      const isNative = isSame(name, BUN_OPTION);
      const options = compile(value, isNative);
      return options !== null
        ? new SortImports(isNative ? { kind: HowKind.Native, value: options } : { kind: HowKind.Oxfmt, value: options })
        : null;
    }
    // Prettier doesn't know the options of a plugin that isn't listed.
    if (!this.listsPlugin(SORT_IMPORTS)) {
      if (!this.listsPlugin(ORGANIZE_IMPORTS)) return null;
      const skipsDestructiveCodeActions = this.boolean(letters("organizeImportsSkipDestructiveCodeActions"), false);
      const value = this.get(letters("organizeImportsTypeOrder"));
      let typeOrder: TypeOrder | null;
      if (value === null) typeOrder = null;
      else if (value !== null && isText(value, "last")) typeOrder = TypeOrder.Last;
      else if (value !== null && isText(value, "first")) typeOrder = TypeOrder.First;
      else if (value !== null && isText(value, "inline")) typeOrder = TypeOrder.Inline;
      else throw new ThrownVecU8(invalid(letters("organizeImportsTypeOrder"), value));
      const letters2 = this.get(letters("tsconfig.jsx"));
      const jsxNeedsImport = letters2 !== null && (isText(letters2, "react") || isText(letters2, "react-native"));
      const entity = this.get(letters("tsconfig.jsxFactory"));
      const bytes = entity !== null ? firstName(entity) : null;
      const jsxNamespace = kept(bytes ?? this.get(letters("tsconfig.reactNamespace")) ?? letters("React"));
      const letters3 = this.get(letters("tsconfig.jsxFragmentFactory"));
      const options = new SortImportsOrganizeOptions(
        skipsDestructiveCodeActions,
        typeOrder,
        jsxNeedsImport,
        jsxNamespace,
        /* jsxFragmentFactory */ letters3 !== null ? kept(firstName(letters3)) : null,
      );
      return new SortImports({ kind: HowKind.Organize, value: options });
    }
    const order = this.strings(letters("importOrder"));
    const x = this.isIanvs(order !== null ? order.all() : null);
    let how: How;
    if (x) {
      const options = this.ianvs(order);
      if (options !== null) how = { kind: HowKind.Ianvs, value: options };
      else return null;
    } else {
      how = { kind: HowKind.Trivago, value: this.trivago(order) };
    }
    return new SortImports(how);
  }
}

const TRIVAGO_OPTIONS: Lasting<Bytes[]> = [
  letters("importOrderSeparation"),
  letters("importOrderSortSpecifiers"),
  letters("importOrderGroupNamespaceSpecifiers"),
  letters("importOrderCaseInsensitive"),
  letters("importOrderSideEffects"),
  letters("importOrderSortByLength"),
  letters("importOrderImportAttributesKeyword"),
  letters("importOrderExclude"),
];

/**
 * The suffix shared by the names of `@trivago/prettier-plugin-sort-imports`, `@ianvs/prettier-plugin-sort-imports` and
 * their forks.
 */
export const SORT_IMPORTS: Bytes = bytesOf("/prettier-plugin-sort-imports");

export const ORGANIZE_IMPORTS: Bytes = bytesOf("prettier-plugin-organize-imports");
const BUN_OPTION: Bytes = bytesOf("bun.sortImports");

function invalid(name: Bytes, value: Bytes): Buf {
  "use inline";
  return concat(letters("Invalid "), name, letters(" value: "), value, letters("."));
}

/** `semver.valid(version)`: the three numbers, and true for a release, false for a prerelease. */
function semver(version: Bytes): [[u64, u64, u64], boolean] | null {
  const version2 = trimAscii(version);
  const version3 = stripPrefix(version2, "=") ?? version2;
  const version4 = stripPrefix(version3, "v") ?? version3;
  const parts = splitOnceChar(version4, ch("+"));
  const version5 = parts !== null ? parts[0] : version4;
  const it = splitOnceChar(version5, ch("-"));
  const bytes: [Bytes, Bytes | null] = it !== null ? [it[0], it[1]] : [version5, null];
  const [numbers, prerelease] = bytes;
  if (prerelease !== null && prerelease.length === 0) return null;
  const left = split(numbers, letters("."));
  let found: u64 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u64 | null => {
      const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x)) && (part.length === 1 || part[0] !== ch("0"));
      if (!(isUtf8(part) && isNumber)) return null;
      return parseU64(latin1(part), 10);
    };
    found = f(next);
    break;
  }
  if (found === undefined) return null;
  if (found === null) return null;
  let found2: u64 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u64 | null => {
      const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x)) && (part.length === 1 || part[0] !== ch("0"));
      if (!(isUtf8(part) && isNumber)) return null;
      return parseU64(latin1(part), 10);
    };
    found2 = f(next);
    break;
  }
  if (found2 === undefined) return null;
  if (found2 === null) return null;
  let found3: u64 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u64 | null => {
      const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x)) && (part.length === 1 || part[0] !== ch("0"));
      if (!(isUtf8(part) && isNumber)) return null;
      return parseU64(latin1(part), 10);
    };
    found3 = f(next);
    break;
  }
  if (found3 === undefined) return null;
  if (found3 === null) return null;
  let found4: u64 | null | undefined = undefined;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const f = (part: Bytes): u64 | null => {
      const isNumber = part.length !== 0 && part.every(x => isAsciiDigit(x)) && (part.length === 1 || part[0] !== ch("0"));
      if (!(isUtf8(part) && isNumber)) return null;
      return parseU64(latin1(part), 10);
    };
    found4 = f(next);
    break;
  }
  return found4 === undefined ? [[found, found2, found3], prerelease === null] : null;
}

/** The `a` in `a.b.c`. */
function firstName(entity: Bytes): Bytes {
  "use inline";
  const index = indexOfCharUsize(entity, ch("."));
  return index !== null ? cut(entity, 0, index) : entity;
}

/** `new RegExp(pattern)` */
function settingsRegex(pattern: Bytes): Regex {
  let result: Pinned<Regex>;
  try {
    result = Regex.fromBytes(pattern, NOTHING);
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    throw new ThrownVecU8(Buf.ofText(`Invalid regular expression in importOrder: ${displayed(e.error)}`));
  }
  return result.moved();
}
