"use on demand";
"use among threads";
import { Buf, charInBytes, chars, concat, stripSuffix, textOf, utf8Of, zeros } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, caught, holdsFor, orNull, unreachable } from "../../../../rust/core.ts";
import { Formatter, eqIgnoreAsciiCase, numberFract, numberIsInfinite } from "../../../../rust/formatting.ts";
import { allFrom, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { Pulled, Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { Relaxed, addressOfElement, catchUp, ch, latin1, letters, rawEquals, subarray } from "dough";
import { PRETTIER, evaluate } from "../../../ahead.ts";
import type { EArray, EObject } from "../../../ast/e.ts";
import { DataKind, type Expr } from "../../../ast/expr.ts";
import { storeRefAsPtr } from "../../../ast/nodes.ts";
import { FormatDouble, jsStringToNumber, parseDecimal } from "../../../bun-core/fmt.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  split,
  withoutUtf8Bom,
} from "../../../bun-core/string/immutable.ts";
import { utf8DecodedLenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSlice_Usize } from "../../../collections/index-sort.ts";
import { u32TryFromTryFrom, u32TryFromWide, vecVecU8Default } from "../../../common/answers.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { ThrownFatal, ThrownInvalidOption, ThrownVecU8 } from "../../../common/records.ts";
import type { SortImports } from "../../../format/js/sort-imports/index.ts";
import { ORGANIZE_IMPORTS, SORT_IMPORTS, Settings } from "../../../format/js/sort-imports/settings.ts";
import { Plugin, SortPackageJson } from "../../../format/json/sort-package-json.ts";
import { FormatOptions } from "../../../format/options.ts";
import { Oxc, type Tailwind } from "../../../format/tailwind.ts";
import { Dots } from "../../../glob/matcher.ts";
import { Pattern as GlobPatternPattern } from "../../../glob/pattern.ts";
import { VITE_CONFIG_NAMES, packageThatDependsOn } from "../configs.ts";
import { type Options, Precedence } from "./cli.ts";
import { File, optionsFor, optionsForOxfmt, rootOptionsForOxfmt } from "./editorconfig.ts";
import { type Language, parserByInterpreter } from "./files.ts";
import { formatBlock, parseJavascript, parseParts } from "./index.ts";
import { Classes, type SetBy, SetByKind, forFile, pluginOption, pluginWarning, withAbsolutePaths } from "./tailwind.ts";
import { type Entry, Kind, type Listing, describe, isFile, kind, list, namedPipesRead, read } from "../fs.ts";
import { type Ignores, OXC_OPTIONS, withRules } from "../gitignore.ts";
import { dropFsListing } from "../members.ts";
import type { Environment } from "../run.ts";
import { Picomatch, fromPicomatch } from "../../glob.ts";
import { IgnoreRules } from "../../ignore.ts";
import { Notation, ThrownJsonSyntaxError, fromParsed, parse, parseAs, withParsed } from "../../json.ts";
import { stringsOf } from "../../linter/config/rc.ts";
import { globError } from "../../linter/config/shape.ts";
import { writeJson } from "../../linter/message.ts";
import {
  basename,
  dirname,
  fromNative,
  isAbsolute,
  isAtOrInside,
  join,
  packageOf,
  relative as lintPathsRelative,
  resolve,
} from "../../paths.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { pop } from "../../../model/alloc/string.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { fromPortableRooted } from "../../../paths/portable.ts";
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
  jsonIntoObject,
} from "../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { convertedSpelling, exists } from "../../../sys/index.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

const HAVE_NO_EFFECT: Bytes = letters(" have no effect because bun fmt does not include those plugins");

const OVERRIDES_MUST_BE: Bytes = letters(
  '"overrides" must be an array of objects, each with "files" set to a pattern or an array of patterns',
);

const IN_IGNOREPATTERNS_IS: Bytes = letters(
  "` in `ignorePatterns`: `..` is not supported, patterns are resolved within the config file's directory",
);

const FAILED_TO_LOAD: Bytes = letters("Failed to load configuration file.\nExpected a `fmt` field in the default export of ");

const FAILED_TO_PARSE: Bytes = letters("Failed to parse configuration.\nFailed to add ignore pattern `");

const HAS_YARN_OR_PNPM_FILES_TABLE: Lasting<Bytes[]> = [
  letters("yarn.lock"),
  letters(".yarnrc.yml"),
  letters("pnpm-lock.yaml"),
  letters("pnpm-workspace.yaml"),
];

const LANGUAGE_PLUGINS_TABLE: Lasting<Bytes[]> = [letters(".pug"), letters(".jade")];

const LANGUAGE_PLUGINS_RB_ETC: Lasting<Bytes[]> = [
  letters(".rb"),
  letters(".rake"),
  letters(".gemspec"),
  letters(".rbs"),
  letters(".haml"),
];

const LANGUAGE_PLUGINS_XML_ETC: Lasting<Bytes[]> = [
  letters(".xml"),
  letters(".svg"),
  letters(".xsd"),
  letters(".xsl"),
  letters(".xslt"),
  letters(".wsdl"),
];

const LANGUAGE_PLUGINS_KT_ETC: Lasting<Bytes[]> = [letters(".kt"), letters(".kts")];

const LANGUAGE_PLUGINS_SH_ETC: Lasting<Bytes[]> = [
  letters(".sh"),
  letters(".bash"),
  letters(".zsh"),
  letters("Dockerfile"),
  letters(".env"),
];

const LANGUAGE_PLUGINS_NGINX_ETC: Lasting<Bytes[]> = [letters(".nginx"), letters(".nginxconf")];

const LANGUAGE_PLUGINS_CLS_ETC: Lasting<Bytes[]> = [letters(".cls"), letters(".trigger"), letters(".apex")];

/** Configuration file names, in priority order: oxfmt's, then Prettier's `CONFIG_FILES`. */
const NAMES: Lasting<Bytes[]> = [
  letters(".oxfmtrc.json"),
  letters(".oxfmtrc.jsonc"),
  letters("oxfmt.config.ts"),
  letters("oxfmt.config.mts"),
  letters("package.json"),
  letters("package.yaml"),
  letters(".prettierrc"),
  letters(".prettierrc.json"),
  letters(".prettierrc.yml"),
  letters(".prettierrc.yaml"),
  letters(".prettierrc.json5"),
  letters(".prettierrc.js"),
  letters("prettier.config.js"),
  letters(".prettierrc.ts"),
  letters("prettier.config.ts"),
  letters(".prettierrc.mjs"),
  letters("prettier.config.mjs"),
  letters(".prettierrc.mts"),
  letters("prettier.config.mts"),
  letters(".prettierrc.cjs"),
  letters("prettier.config.cjs"),
  letters(".prettierrc.cts"),
  letters("prettier.config.cts"),
  letters(".prettierrc.toml"),
];

const LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND: Inline<Lasting<Bytes[]>, 24> = NAMES.slice();

/** The number of leading `NAMES` that are oxfmt's. */
const OXFMT_NAME_COUNT: usize = 4;

/** The tool whose command line this run emulates. */
export const enum Flavor {
  Prettier,
  Oxfmt,
}

/** The formatter's options. */
const OPTIONS: Lasting<Bytes[]> = [
  letters("cursorOffset"),
  letters("parser"),
  letters("jsxBracketSameLine"),
  letters("rangeStart"),
  letters("rangeEnd"),
  letters("insertPragma"),
  letters("requirePragma"),
  letters("checkIgnorePragma"),
  letters("printWidth"),
  letters("tabWidth"),
  letters("useTabs"),
  letters("endOfLine"),
  letters("semi"),
  letters("singleQuote"),
  letters("jsxSingleQuote"),
  letters("quoteProps"),
  letters("trailingComma"),
  letters("bracketSpacing"),
  letters("bracketSameLine"),
  letters("arrowParens"),
  letters("objectWrap"),
  letters("singleAttributePerLine"),
  letters("experimentalOperatorPosition"),
  letters("experimentalTernaries"),
  letters("embeddedLanguageFormatting"),
  letters("proseWrap"),
  letters("htmlWhitespaceSensitivity"),
  letters("vueIndentScriptAndStyle"),
];

/** Returns true for Prettier's own options. Flags can also set Bun's extra features. */
export function isPrettierOption(name: Bytes): boolean {
  return OPTIONS.some(other => isSame(other, name));
}

/** The `OPTIONS` whose value is a string. */
const STRING_OPTIONS: Lasting<Bytes[]> = [
  letters("parser"),
  letters("endOfLine"),
  letters("quoteProps"),
  letters("trailingComma"),
  letters("arrowParens"),
  letters("objectWrap"),
  letters("experimentalOperatorPosition"),
  letters("embeddedLanguageFormatting"),
  letters("proseWrap"),
  letters("htmlWhitespaceSensitivity"),
];

/** The other top-level keys of a Prettier configuration file. */
const OTHER_KEYS: [Bytes, Bytes, Bytes, Bytes] = [letters("$schema"), letters("overrides"), letters("plugins"), letters("filepath")];

/** The name `SortSettings` uses for `sortImports` when a flag or `[fmt]` sets it. */
const BUN_SORT_IMPORTS: Bytes = bytesOf("bun.sortImports");

/** `sortTailwindcss` when a flag or `[fmt]` sets it. */
const BUN_SORT_TAILWINDCSS: Bytes = bytesOf("bun.sortTailwindcss");

/** The largest number that's parsed. It represents `Infinity` and `max_line_length = off`. */
export const UNLIMITED_WIDTH: Bytes = bytesOf("4294967295");

/** A pattern in an override. */
class Pattern implements Value {
  constructor(
    readonly glob: Pinned<GlobPatternPattern>,
    /** As written. */
    readonly text: Bytes,
    readonly hasSlash: boolean,
  ) {}
}

/** An element of `overrides`. */
class Override implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Pattern>>>,
    readonly excluded: Inline<Pinned<Vec<Pattern>>>,
    readonly settings: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** Its `plugins`, if set. */
    public plugins: Plugins | null,
    public isOxfmt: boolean,
  ) {}

  moved(): Override {
    return new Override(this.files.moved(), this.excluded.moved(), this.settings.moved(), this.plugins, this.isOxfmt);
  }

  become(this: Pinned<Override>, other: Override): void {
    this.files.become(other.files);
    this.excluded.become(other.excluded);
    this.settings.become(other.settings);
    this.plugins = other.plugins;
    this.isOxfmt = other.isOxfmt;
  }

  /** Prettier's `pathMatchesGlobs`. `relative` is relative to the configuration file's directory. */
  matches(this: Pinned<Override>, relative: Bytes): boolean {
    if (this.isOxfmt) {
      return this.files.all().some(x => x.glob.matches(relative)) && !this.excluded.all().some(x => x.glob.matches(relative));
    }
    const name = basename(relative);
    // This is micromatch's `basename` option. For `files` patterns without a slash, `excludeFiles` patterns are
    // matched against the file name too, whether or not they have a slash themselves.
    // A pattern that equals the path character for character always matches, whatever it means as a glob.
    // micromatch checks that before it looks at `basename`.
    const all: Lasting<boolean[]> = [false, true];
    let found: boolean = false;
    for (const item of all) {
      const found2 = this.files.all().some(item2 => {
        if (item2.hasSlash !== item) return false;
        return item2.glob.matches(item ? relative : name) || isSame(item2.text, relative);
      });
      if (found2 && !this.excluded.all().some(x => x.glob.matches(item ? relative : name) || isSame(x.text, relative))) {
        found = true;
        break;
      }
    }
    return found;
  }
}

export class Plugins implements Value {
  constructor(
    /** True if one of them isn't built in, so Bun doesn't know its options. */
    readonly hasUnknownPlugins: boolean,
    /** True if one of them is `prettier-plugin-tailwindcss`. */
    readonly sortsClasses: boolean,
    /** True if one of them is `prettier-plugin-svelte`. */
    readonly readsSvelte: boolean,
    /** True if one of them is `prettier-plugin-packagejson`. */
    readonly sortsPackageJson: boolean,
    readonly oxc: Oxc,
    /** The plugins that may change the output for files this formatter handles. */
    readonly missing: Pinned<Vec<Pinned<Buf>>>,
    /** The file name endings that they add to what Prettier formats. */
    readonly endings: Pinned<Vec<Bytes>>,
    /** The ones that are packages, as opposed to paths or objects. */
    readonly packages: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  static default(): Plugins {
    "use inline";
    return new Plugins(
      /* hasUnknownPlugins */ false,
      /* sortsClasses */ false,
      /* readsSvelte */ false,
      /* sortsPackageJson */ false,
      Oxc.Absent,
      /* missing */ new Vec<Pinned<Buf>>(),
      /* endings */ new Vec<Bytes>(),
      /* packages */ new Vec<Pinned<Buf>>(),
    );
  }

  /** `json` is an options object that may have `plugins`. */
  static fromOptions(json: Json): Plugins | null {
    const json2 = jsonGet(json, letters("plugins"));
    if (json2 === null) return null;
    const plugins = jsonAsArray(json2);
    if (plugins === null) return null;
    const hasUnknownPlugins = !plugins.every(x => isBuiltIn(x));
    let sortsClasses: boolean = false;
    for (const plugin of plugins) {
      const name = configNameOf(plugin);
      if (name === null) continue;
      if (isTailwindPlugin(name)) {
        sortsClasses = true;
        break;
      }
    }
    let readsSvelte: boolean = false;
    for (const plugin of plugins) {
      const name = configNameOf(plugin);
      if (name === null) continue;
      if (isSveltePlugin(name)) {
        readsSvelte = true;
        break;
      }
    }
    let sortsPackageJson: boolean = false;
    for (const plugin of plugins) {
      const name = configNameOf(plugin);
      if (name === null) continue;
      if (isPackageJsonPlugin(name)) {
        sortsPackageJson = true;
        break;
      }
    }
    let oxc = Oxc.Absent;
    for (const name of plugins) {
      const nameOf2 = configNameOf(name);
      if (nameOf2 === null) continue;
      const name2 = packageOf(nameOf2);
      const same = isSame(name2, OXC_PLUGIN);
      let oxc3: Oxc;
      if (same) {
        oxc3 = Oxc.After;
      } else if (!same && oxc === Oxc.After && isSame(name2, TAILWIND_PLUGIN)) {
        oxc3 = Oxc.Before;
      } else {
        if (same) unreachable();
        oxc3 = oxc;
      }
      oxc = oxc3;
    }
    const missing = pinned(new Vec<Pinned<Buf>>());
    for (const plugin of plugins) {
      const name = configNameOf(plugin) ?? letters("(an object)");
      if (!isMissingPlugin(name)) continue;
      missing.push(Buf.of(name));
    }
    const packages = pinned(new Vec<Pinned<Buf>>());
    for (const plugin of plugins) {
      const it = jsonAsStr(plugin);
      if (it === null) continue;
      if (!(!startsWithText(it, ".") && !startsWithText(it, "/"))) continue;
      if (startsWithText(it, "file:")) continue;
      packages.push(Buf.of(it));
    }
    const endings = pinned(new Vec<Bytes>());
    for (const part of plugins) {
      const f = (it: Json): Lasting<Bytes[]> | null => {
        const name = jsonAsStr(it);
        if (name === null) return null;
        return pluginEndings(name);
      };
      const bytess = f(part);
      if (bytess === null) continue;
      for (const item of bytess) endings.push(item);
    }
    return new Plugins(hasUnknownPlugins, sortsClasses, readsSvelte, sortsPackageJson, /* oxc */ oxc, missing, endings, packages);
  }
}

export class Config implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    readonly settings: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly overrides: Inline<Pinned<Records<Override>>>,
    /** True if it's oxfmt's, whose default print width is 100. */
    readonly isOxfmt: boolean,
    /** For files where no override has its own list. */
    readonly plugins: Plugins,
    /** oxfmt's `ignorePatterns`. */
    readonly ignores: Pinned<Ignores> | null,
  ) {}

  /**
   * Returns `select(override)` for the last override that matches the file at `path`, considering only overrides for
   * which `select` returns `Some`.
   */
  inLastOverride<T>(this: Pinned<Config>, path: Bytes, select: (a: Pinned<Override>) => T | null): T | null {
    let left = this.overrides.all();
    let relative: Pinned<Buf> | null = null;
    let found: [Pinned<Override>, T] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 0, left2.length - 1);
      const f = (it: Pinned<Override>): [Pinned<Override>, T] | null => {
        const select2 = select(it);
        if (select2 === null) return null;
        return [it, select2];
      };
      const it = f(left2[left2.length - 1]);
      if (it === null) continue;
      const directory = dirname(this.path.bytes());
      const x = it[0];
      if (relative === null) relative = lintPathsRelative(directory, path);
      if (x.matches(relative.bytes())) {
        found = it;
        break;
      }
    }
    return found !== null ? found[1] : null;
  }

  static new(path: Bytes, json: Json, isOxfmt: boolean): Config {
    const json2 = jsonGet(json, letters("overrides"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const overrides: Lasting<Json[]> = jsons !== null ? jsons : [];
    const json3 = jsonGet(json, letters("ignorePatterns"));
    const jsons2 = json3 !== null ? jsonAsArray(json3) : null;
    const all: Lasting<Json[]> = jsons2 !== null ? jsons2 : [];
    const ignored = pinned(new Vec<Bytes>());
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      ignored.push(str);
    }
    const x = pinned(Buf.of(path));
    const jsonSettings = pinned(configSettings(json, isOxfmt));
    const records = pinned(new Records<Override>());
    records.reserve(overrides.length);
    for (const override of overrides) {
      const patterns2 = pinned(patterns(jsonGet(override, letters("files")), isOxfmt));
      const patterns3 = pinned(patterns(jsonGet(override, letters("excludeFiles")), isOxfmt));
      const json = jsonGet(override, letters("options"));
      const bufs: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> | null = json !== null ? configSettings(json, isOxfmt) : null;
      const vec = bufs ?? pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
      const json2 = jsonGet(override, letters("options"));
      records.push(
        new Override(
          /* files */ patterns2.moved(),
          /* excluded */ patterns3.moved(),
          /* settings */ vec.moved(),
          json2 !== null ? Plugins.fromOptions(json2) : null,
          isOxfmt,
        ),
      );
    }
    const plugins = Plugins.fromOptions(json) ?? Plugins.default();
    const directory = dirname(path);
    const bytess = ignored.all();
    const rules = pinned(IgnoreRules.new(OXC_OPTIONS));
    for (const line of bytess) rules.addLine(line);
    return new Config(
      /* path */ x.moved(),
      jsonSettings.moved(),
      /* overrides */ records.moved(),
      isOxfmt,
      plugins,
      /* ignores */ withRules(null, directory, rules, true, false),
    );
  }
}

/** The configuration that applies to the files in a directory. */
export class Scope implements Value {
  constructor(
    readonly config: Pinned<Config> | null,
    /** Farthest first. */
    readonly editorconfigs: Inline<Pinned<Vec<Pinned<File>>>>,
  ) {}

  hasEditorconfig(this: Pinned<Scope>): boolean {
    return this.editorconfigs.length !== 0;
  }
}

/** An element of oxc's `GlobSet`. */
export function oxcGlob(pattern: Bytes): GlobPatternPattern {
  return GlobPatternPattern.ofOxfmt(pattern);
}

/** Parses a pattern from Prettier's `overrides` or command line. */
export function prettierGlob(pattern: Bytes, how: Picomatch): GlobPatternPattern {
  "use inline";
  return GlobPatternPattern.withDots(fromPicomatch(pattern, how).bytes(), Dots.SkipTraversal);
}

function patterns(json: Json | null, isOxfmt: boolean): Vec<Pattern> {
  const all = stringsOf(json).all();
  const all2 = mappedList<Bytes, Pattern>(
    all,
    item => new Pattern(isOxfmt ? oxcGlob(item) : prettierGlob(item, Picomatch.Micromatch), kept(item), containsChar(item, ch("/"))),
  );
  return all2.moved();
}

const TAILWIND_PLUGIN: Bytes = bytesOf("prettier-plugin-tailwindcss");

/** It parses JavaScript and TypeScript with another parser, but the output is the same. */
const OXC_PLUGIN: Bytes = bytesOf("@prettier/plugin-oxc");

/** See `Configs.formatsSvelte`. */
const SVELTE_PLUGIN: Bytes = bytesOf("prettier-plugin-svelte");

/** See `src/format/json/sort_package_json/npm.rs`. */
const PACKAGE_JSON_PLUGIN: Bytes = bytesOf("prettier-plugin-packagejson");

export function isSveltePlugin(name: Bytes): boolean {
  return isSame(packageOf(name), SVELTE_PLUGIN);
}

function isPackageJsonPlugin(name: Bytes): boolean {
  return isSame(packageOf(name), PACKAGE_JSON_PLUGIN);
}

/** The value of the last `svelte` in `settings`: `true`, `false` or a table, which turns it on. */
function svelteIn(settings: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): boolean | null {
  const all = settings.all();
  let svelteSetting: [Pinned<Buf>, Pinned<Buf>] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (isText(item[0].bytes(), "svelte")) {
      svelteSetting = item;
      break;
    }
  }
  return svelteSetting !== null ? !isText(svelteSetting[1].bytes(), "false") : null;
}

/** Returns true for a plugin that's built in. These sort imports, classes or `package.json` keys, or format Svelte. */
export function isBuiltInPlugin(name: Bytes): boolean {
  "use inline";
  const name2 = packageOf(name);
  return (
    endsWithText(name2, "/prettier-plugin-sort-imports") ||
    isText(name2, "prettier-plugin-organize-imports") ||
    isSame(name2, TAILWIND_PLUGIN) ||
    isSame(name2, OXC_PLUGIN) ||
    isSame(name2, SVELTE_PLUGIN) ||
    isSame(name2, PACKAGE_JSON_PLUGIN)
  );
}

/**
 * The plugin name for an element of `plugins`. An element that isn't a string is a module imported by a JavaScript
 * configuration, and it's recognized by its exports.
 */
function configNameOf(plugin: Json): Bytes | null {
  const name = jsonAsStr(plugin);
  if (name === null) {
    const json = jsonGet(plugin, letters("options"));
    if (json !== null && jsonGet(json, letters("tailwindConfig")) !== null) return TAILWIND_PLUGIN;
  }
  if (name === null) {
    const json = jsonGet(plugin, letters("parsers"));
    if (json !== null && jsonGet(json, letters("oxc")) !== null) return OXC_PLUGIN;
  }
  if (name === null) {
    const json = jsonGet(plugin, letters("parsers"));
    if (json !== null && jsonGet(json, letters("svelte")) !== null) return SVELTE_PLUGIN;
  }
  if (name === null) {
    const json = jsonGet(plugin, letters("options"));
    if (json !== null && jsonGet(json, letters("packageSortOrder")) !== null) return PACKAGE_JSON_PLUGIN;
  }
  return name;
}

function isTailwindPlugin(name: Bytes): boolean {
  return isSame(packageOf(name), TAILWIND_PLUGIN);
}

function isBuiltIn(plugin: Json): boolean {
  const name = configNameOf(plugin);
  return name !== null && isBuiltInPlugin(name);
}

/**
 * Plugins that add a language to Prettier and don't affect other languages, each with its file name endings. The rest
 * of a project is formatted the same without them.
 */
const LANGUAGE_PLUGINS: Lasting<[Bytes, Lasting<Bytes[]>][]> = [
  [letters("prettier-plugin-astro"), [letters(".astro")]],
  [letters("@prettier/plugin-pug"), LANGUAGE_PLUGINS_TABLE],
  [letters("@prettier/plugin-php"), [letters(".php")]],
  [letters("@prettier/plugin-ruby"), LANGUAGE_PLUGINS_RB_ETC],
  [letters("@prettier/plugin-xml"), LANGUAGE_PLUGINS_XML_ETC],
  [letters("prettier-plugin-toml"), [letters(".toml")]],
  [letters("prettier-plugin-java"), [letters(".java")]],
  [letters("prettier-plugin-kotlin"), LANGUAGE_PLUGINS_KT_ETC],
  [letters("prettier-plugin-sh"), LANGUAGE_PLUGINS_SH_ETC],
  [letters("prettier-plugin-prisma"), [letters(".prisma")]],
  [letters("prettier-plugin-solidity"), [letters(".sol")]],
  [letters("prettier-plugin-sql"), [letters(".sql")]],
  [letters("prettier-plugin-rust"), [letters(".rs")]],
  [letters("prettier-plugin-nginx"), LANGUAGE_PLUGINS_NGINX_ETC],
  [letters("prettier-plugin-ini"), [letters(".ini")]],
  [letters("prettier-plugin-properties"), [letters(".properties")]],
  [letters("prettier-plugin-gherkin"), [letters(".feature")]],
  [letters("prettier-plugin-apex"), LANGUAGE_PLUGINS_CLS_ETC],
  [letters("prettier-plugin-marko"), [letters(".marko")]],
  [letters("prettier-plugin-ejs"), [letters(".ejs")]],
  [letters("prettier-plugin-elm"), [letters(".elm")]],
];

function pluginEndings(name: Bytes): Lasting<Bytes[]> | null {
  let found: [Bytes, Lasting<Bytes[]>] | null = null;
  for (const item of LANGUAGE_PLUGINS) {
    const all = packageOf(name);
    if (isSame(item[0], all)) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : null;
}

/** True if formatting without the plugin `name` may give different output than with it. */
export function isMissingPlugin(name: Bytes): boolean {
  return !isBuiltInPlugin(name) && pluginEndings(name) === null;
}

/** `value` as Prettier shows it in a warning: `["a", 1]`, `{ a: true }`. */
export function writeAsShown(out: Pinned<Buf>, value: Json): void {
  if (value.kind === JsonKind.Array) {
    const items = value.value;
    out.push(ch("["));
    const all = items.all();
    for (let index = 0; index < all.length; index++) {
      const item = all[index];
      if (index > 0) out.addShort(0x202cn, 2);
      writeAsShown(out, item);
    }
    out.push(ch("]"));
    return;
  }
  if (value.kind === JsonKind.Object) {
    const entries = value.value;
    if (entries.length !== 0) {
      out.addShort(0x207bn, 2);
      const all = entries.all();
      for (let index = 0; index < all.length; index++) {
        const [key, value] = all[index];
        if (index > 0) out.addShort(0x202cn, 2);
        if (key.bytes().every(x => isAsciiAlphanumeric(x) || x === 36 || x === 95) && !(key.length === 0 || isAsciiDigit(key.room[0]))) {
          out.add(key.bytes());
        } else {
          writeJson(out, { kind: JsonKind.String, value: pinned(key.clone()) });
        }
        out.addShort(0x203an, 2);
        writeAsShown(out, value);
      }
      out.addShort(0x7d20n, 2);
      return;
    }
  }
  writeJson(out, value);
}

/**
 * Merges the keys of the object `after` into the object `before`, both given as JSON text. Returns `after` if either
 * isn't an object.
 */
function mergedObjects(before: Bytes, after: Bytes): Buf {
  const json = parse(before);
  const entries = json !== null ? jsonIntoObject(json) : null;
  const afterParse = parse(after);
  const added = afterParse !== null ? jsonIntoObject(afterParse) : null;
  if (!(entries !== null && added !== null)) return Buf.of(after);
  const all = added.all();
  for (const [name, value] of all) {
    entries.retain(it => !isSame(it[0].bytes(), name.bytes()));
    entries.push([name, value]);
  }
  const text = pinned(new Buf());
  writeJson(text, { kind: JsonKind.Object, value: entries });
  return text.moved();
}

/** `experimentalTailwindcss` is the old name. */
function isTailwind(name: Bytes): boolean {
  "use inline";
  if (isText(name, "sortTailwindcss") || isText(name, "experimentalTailwindcss")) return true;
  return false;
}

/** A string, or `true` or `false`, as a setting. */
function textOrBool(value: Json): Pinned<Buf> | null {
  if (value.kind === JsonKind.String) return value.value.clone();
  if (value.kind === JsonKind.Bool) return Buf.of(value.value ? letters("true") : letters("false"));
  return null;
}

function configSettings(json: Json, isOxfmt: boolean): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const settings = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  const bufs = jsonAsObject(json);
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  for (const [name, value] of all) {
    const isOption = OPTIONS.some(other => isSame(other, name.bytes()));
    let text: Pinned<Buf>;
    matched: {
      arm3: {
        arm2: {
          switch (value.kind) {
            case JsonKind.Null:
              if (!isOxfmt && startsWithText(name.bytes(), "tailwind")) break;
              if (isOption && !isOxfmt) {
                // oxfmt treats it as absent.
                text = Buf.ofText("null");
                break matched;
              }
              continue;
            case JsonKind.Bool:
              if (!isOxfmt && startsWithText(name.bytes(), "tailwind")) break;
              text = Buf.of(value.value ? letters("true") : letters("false"));
              break matched;
            case JsonKind.Number: {
              if (!isOxfmt && startsWithText(name.bytes(), "tailwind")) break;
              const number = value.value;
              if (number >= (0xffffffff as number)) {
                // `Infinity` isn't JSON, but a YAML file can have it. Numbers are capped at 32 bits.
                text = Buf.of(UNLIMITED_WIDTH);
                break matched;
              }
              const number2 = value.value;
              text = Buf.of(FormatDouble.dtoa(zeros(124), number2));
              break matched;
            }
            case JsonKind.String: {
              if (!isOxfmt && startsWithText(name.bytes(), "tailwind")) break;
              const text2 = value.value;
              if (isOption && !STRING_OPTIONS.some(other => isSame(other, name.bytes()))) {
                text = concat(letters('"'), text2.bytes(), letters('"'));
                break matched;
              }
              text = value.value.clone();
              break matched;
            }
            case JsonKind.Array:
              if (
                isText(name.bytes(), "plugins") ||
                startsWithText(name.bytes(), "importOrder") ||
                endsWithText(name.bytes(), "ortImports") ||
                (isOxfmt && isTailwind(name.bytes()))
              )
                break arm2;
              if (!isOxfmt) {
                const wanted = name.bytes();
                if (!(
                  isSame(wanted, OTHER_KEYS[0]) ||
                  isSame(wanted, OTHER_KEYS[1]) ||
                  isSame(wanted, OTHER_KEYS[2]) ||
                  isSame(wanted, OTHER_KEYS[3])
                ))
                  break arm3;
              }
              continue;
            case JsonKind.Object: {
              if (
                isText(name.bytes(), "plugins") ||
                startsWithText(name.bytes(), "importOrder") ||
                endsWithText(name.bytes(), "ortImports") ||
                (isOxfmt && isTailwind(name.bytes()))
              )
                break arm2;
              if (isText(name.bytes(), "sortPackageJson") || isText(name.bytes(), "experimentalSortPackageJson")) {
                const name2 = pinned(Buf.ofText("sortPackageJson"));
                const json = jsonGet(value, letters("sortScripts"));
                const sortsScripts = (json !== null ? jsonAsBool(json) : null) === true;
                settings.push([name2.clone(), Buf.ofText("true")]);
                settings.push([Buf.ofText("sortPackageJson.sortScripts"), sortsScripts ? Buf.ofText("true") : Buf.ofText("false")]);
                continue;
              }
              const properties = value.value;
              if (isText(name.bytes(), "jsdoc") || (isOxfmt && isText(name.bytes(), "svelte"))) {
                // Turn it on, and store each of its properties separately.
                settings.push([name.clone(), Buf.ofText("{}")]);
                for (const property of properties.all()) {
                  const property2 = property[0];
                  const value = textOrBool(property[1]);
                  if (value !== null) settings.push([concat(name.bytes(), letters("."), property2.bytes()), value]);
                }
                continue;
              }
              if (isOxfmt) {
                // An oxfmt feature that's configured is also turned on.
                text = Buf.ofText("true");
                break matched;
              }
              if (!isOxfmt) {
                const wanted = name.bytes();
                if (!(
                  isSame(wanted, OTHER_KEYS[0]) ||
                  isSame(wanted, OTHER_KEYS[1]) ||
                  isSame(wanted, OTHER_KEYS[2]) ||
                  isSame(wanted, OTHER_KEYS[3])
                ))
                  break arm3;
              }
              continue;
            }
            default:
              continue;
          }
          // Kept as JSON, even a string, because the class-sorting plugin rejects a value of the wrong type.
          // Import-order options are kept as JSON.
          // Kept so it can be shown in a warning.
          const text2 = pinned(new Buf());
          writeJson(text2, value);
          text = text2;
          break matched;
        }
        const text2 = pinned(new Buf());
        writeJson(text2, value);
        text = text2;
        break matched;
      }
      const text2 = pinned(new Buf());
      writeJson(text2, value);
      text = text2;
    }
    settings.push([name.clone(), text]);
  }
  return settings.moved();
}

/**
 * Prettier's options in `json`, except `plugins`, in the form command-line flags are stored in. `null` if one of its
 * keys isn't a known option.
 */
export function asFlags(json: Json): Pinned<Vec<[Bytes, Pinned<Buf>]>> | null {
  const all = configSettings(json, false).all();
  const vec = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  let found: boolean = true;
  for (const item of all) {
    if (!!isText(item[0].bytes(), "plugins")) continue;
    const f = ([name, value]: [Pinned<Buf>, Pinned<Buf>]): [Bytes, Pinned<Buf>] | null => {
      let bytes: Bytes | null = null;
      for (const item of OPTIONS) {
        if (isSame(item, name.bytes())) {
          bytes = item;
          break;
        }
      }
      if (bytes === null) return null;
      return [bytes, value];
    };
    const f2 = f(item);
    if (f2 !== null) vec.push(f2);
    if (f2 === null) {
      found = false;
      break;
    }
  }
  return found ? vec : null;
}

/**
 * Prettier's error message for a `printWidth` or `tabWidth` that isn't an integer. `isFlag` means it's from the
 * command line, where `value` is text that Prettier converts to a number.
 */
function notAnInteger(name: Bytes, value: Bytes, isFlag: boolean): Pinned<Buf> | null {
  let flag: Bytes;
  if (isText(name, "printWidth")) flag = letters("--print-width");
  else if (isText(name, "tabWidth")) flag = letters("--tab-width");
  else return null;
  const number = jsStringToNumber(value);
  // `tabWidth: -1` is an integer, and Prettier counts `Infinity` as one too.
  if (numberIsInfinite(+number) || numberFract(+number) === 0) return null;
  const buffer = zeros(124);
  let name2: Bytes;
  let received: Bytes;
  if (isFlag && !rawEquals(number, number)) {
    name2 = flag;
    received = letters("null");
  } else if (isFlag) {
    name2 = flag;
    received = FormatDouble.dtoa(buffer, number);
  } else {
    name2 = name;
    received = value;
  }
  return concat(letters("Invalid "), name2, letters(" value. Expected an integer, but received "), received, letters("."));
}

/**
 * Parses `prettier-plugin-packagejson`'s `packageSortOrder` from its value in `Settings`. Returns Prettier's error
 * message if it isn't an array of strings.
 */
function packageSortOrder(value: Bytes): Vec<Pinned<Buf>> {
  const parse2 = parse(value);
  const json = parse2 !== null && jsonAsStr(parse2) === null ? parse2 : null;
  const json2 = json ?? { kind: JsonKind.String, value: pinned(Buf.of(value)) };
  const array = jsonAsArray(json2);
  const bytess = array !== null ? mappedList<Json, Bytes | null>(array, item => jsonAsStr(item)).all() : null;
  let names2: Pinned<Vec<Pinned<Buf>>> | null;
  if (bytess !== null) {
    const all = pinned(new Vec<Pinned<Buf>>());
    let found: boolean = true;
    for (const name of bytess) {
      const f = (it: Bytes | null): Pinned<Buf> | null => {
        if (it === null) return null;
        return Buf.of(it);
      };
      const buf = f(name);
      if (buf !== null) all.push(buf);
      if (buf === null) {
        found = false;
        break;
      }
    }
    names2 = found ? all : null;
  } else {
    names2 = null;
  }
  if (names2 === null) {
    const errorMessage = pinned(Buf.ofText("Invalid packageSortOrder value. Expected an array of a string, but received "));
    writeAsShown(errorMessage, json2);
    errorMessage.push(ch("."));
    throw new ThrownVecU8(errorMessage);
  }
  return names2.moved();
}

/** True if `error` is one that makes Prettier end the run with exit code 1. */
export function isInvalidValue(error: Bytes): boolean {
  "use inline";
  return startsWithText(error, "Invalid ") && contains(error, letters(" value. Expected "));
}

/** oxfmt's limits. */
function checkPrintWidth(value: Bytes): void {
  const decimal = parseDecimal<u32>(value, u32TryFromTryFrom, u32TryFromWide);
  if (decimal !== null && decimal >= 1 && decimal <= 0x140) return;
  throw new ThrownFatal(Buf.ofText("Invalid printWidth: The line width should be between 1 and 320"));
}

function checkTabWidth(value: Bytes): void {
  const decimal = parseDecimal<u32>(value, u32TryFromTryFrom, u32TryFromWide);
  if (decimal !== null && decimal <= 24) return;
  throw new ThrownFatal(Buf.ofText("Invalid tabWidth: The indent width should be between 0 and 24"));
}

/** The part of oxfmt's `validate` that's implemented here. `get` returns an option's value. */
function checkWidths(get: (a: Bytes) => Bytes | null): void {
  "use inline";
  const letters2 = get(letters("printWidth"));
  if (letters2 !== null) checkPrintWidth(letters2);
  const letters3 = get(letters("tabWidth"));
  if (letters3 !== null) checkTabWidth(letters3);
}

/** The last `useTabs` in `settings`. */
function useTabsIn(settings: Lasting<[Bytes, Bytes][]>): boolean | null {
  let settings2 = settings;
  let found: [Bytes, Bytes] | null = null;
  for (;;) {
    const left = settings2;
    if (left.length === 0) break;
    settings2 = subarray(left, 0, left.length - 1);
    const item = left[left.length - 1];
    if (isText(item[0], "useTabs")) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  return isText(found[1], "true");
}

/**
 * The offset of the first duplicate key in a map in `value`. Only scalar keys are compared, by value, so `a` equals
 * `"a"`. With `asTexts`, `1` equals `"1"` too.
 */
function repeatedKey(value: Expr, asTexts: boolean): i32 | null {
  if (!isSafeToRecurse(init())) return null;
  const data = value.data;
  if (data.kind === DataKind.EArray) {
    const all = storeRefAsPtr<EArray>(data.value)!.slice();
    let found: i32 | null = null;
    for (const item of all) {
      const key = repeatedKey(item, asTexts);
      if (key !== null) {
        found = key;
        break;
      }
    }
    return found;
  }
  if (data.kind === DataKind.EObject) {
    const it = data.value;
    const seen = pinned(new Vec<Json>());
    for (const property of storeRefAsPtr<EObject>(it)!.properties.all()) {
      const { key, value } = property;
      if (!(key !== null && value !== null)) continue;
      const data = key.data;
      const isScalar = !(data.kind === DataKind.EArray || data.kind === DataKind.EObject);
      const parsed = fromParsed(key);
      if (parsed !== null && isScalar) {
        let scalar = parsed;
        if (asTexts && jsonAsStr(scalar) === null) {
          const text = pinned(new Buf());
          writeJson(text, scalar);
          scalar = { kind: JsonKind.String, value: text } as Json;
        }
        const other = scalar;
        if (seen.all().some(other2 => jsonEq(other2, other))) return key.loc;
        seen.push(scalar);
      }
      const at = repeatedKey(value, asTexts);
      if (at !== null) return at;
    }
    return null;
  }
  return null;
}

/** The first duplicate map key in a text. */
class RepeatedKey implements Value {
  constructor(
    /** Without a byte order mark. */
    readonly text: Bytes,
    /** The part of `text` before the key. */
    readonly before: Bytes,
  ) {}
}

function beforeRepeatedKey(text: Bytes, asTexts: boolean): RepeatedKey | null {
  // The parser here expands `<<`, which merges another map's keys into this one.
  if (contains(text, letters("<<"))) return null;
  const find = (it: Expr): i32 | null => repeatedKey(it, asTexts);
  let at: i32 | null | undefined;
  try {
    at = withParsed<i32 | null>(Notation.Yaml, text, find);
  } catch (e) {
    if (!(e instanceof ThrownJsonSyntaxError)) throw e;
    at = undefined;
  }
  if (at === undefined) return null;
  if (at === null) return null;
  const text2 = withoutUtf8Bom(text);
  if (at < 0) return null;
  if (at > text2.length) return null;
  const before = cut(text2, 0, at);
  // A quoted key's offset points past the opening quote.
  const before2 = stripSuffix(before, '"') ?? before;
  const before3 = stripSuffix(before2, "'") ?? before2;
  return new RepeatedKey(text2, before3);
}

/**
 * The error that js-yaml, ESLint 8's YAML parser, throws for a duplicate map key in `text`: its `YAMLException`
 * message, including `makeSnippet`'s output.
 */
export function duplicatedMappingKey(text: Bytes): Pinned<Buf> | null {
  const repeatedKey = beforeRepeatedKey(text, true);
  if (repeatedKey === null) return null;
  const repeatedKeyText = repeatedKey.text;
  const before = repeatedKey.before;
  let count = 0;
  for (let next: usize = 0; next < before.length;) {
    next = next + charInBytes(before, next)[1];
    count++;
  }
  const buffer = pinned(vecOf(chars(latin1(repeatedKeyText))));
  if (!(buffer.length > 0 && (buffer.room[buffer.length - 1] === 10 || buffer.room[buffer.length - 1] === 13))) buffer.push(10);
  // The start and end of each line.
  const lines = pinned(new Vec<[usize, usize]>());
  let start: usize = 0;
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= buffer.length) break;
    const c = buffer.room[at2];
    const at3 = at + 1;
    const len = c === 13 && at3 < buffer.length && buffer.room[at3] === 10 ? 2 : c === 10 || c === 13 || c === 0 ? 1 : 0;
    if (len > 0) {
      lines.push([start, at]);
      start = at + len;
    }
    at += Math.max(len, 1);
  }
  const all = lines.all();
  const found = positionFrom(0, all.length, i => count <= all[i][1]);
  if (found === null) return null;
  const numberWidth = String(Math.min(found + 2, lines.length)).length;
  const half = Math.trunc((79 - (1 + numberWidth + 3)) / 2) - 1;
  const column = count - lines.room[found][0];
  const line = (at: usize): [string, usize] => {
    // `getLine`: the text, and where that column is in it.
    const linesLine = lines.room[at];
    let start: usize = linesLine[0];
    let end: usize = linesLine[1];
    const position = start + column;
    let head: string = "";
    let tail: string = "";
    if (position > start + half) {
      head = " ... ";
      start = position - half + head.length;
    }
    if (end > position + half) {
      tail = " ...";
      end = position + half - tail.length;
    }
    const all: Lasting<u32[]> = start <= end && end <= buffer.length ? subarray(buffer.room, start, end) : [];
    const visible = textOf(mappedList<u32, u32>(all, item => (item === 9 ? 8594 : item)).all());
    const how = Formatter.with(671088672, numberWidth, null);
    const text = ` ${how.number(String(at + 1))} | ${head}${visible}${tail}\n`;
    return [text, Math.max(position + head.length - start, 0)];
  };
  let out: string = `duplicated mapping key (${found + 1}:${column + 1})\n\n`;
  const from = Math.max(found - 3, 0);
  for (let at = from; at < found; at++) out += line(at)[0];
  const [text2, caret]: [string, usize] = line(found);
  out += text2;
  const count2 = 1 + numberWidth + 3 + caret;
  const vec = pinned(new Vec<u32>());
  vec.reserve(count2);
  for (let i = 0; i < count2; i++) vec.push(ch("-"));
  out += textOf(vec.all());
  out += "^\n";
  const from2 = found + 1;
  const end = lines.length;
  const count3 = Math.min(Math.max(end - from2, 0), 2);
  for (let i = 0; i < count3; i++) {
    const at = from2 + i;
    out += line(at)[0];
  }
  const ref = new Ref<string>(out);
  pop(ref);
  out = ref.value;
  return Buf.ofText(out);
}

/**
 * The error that the `yaml` package, Prettier's YAML parser, reports for a duplicate map key in `text`, formatted by
 * its `prettifyError`.
 */
function repeatedKeyInYaml(text: Bytes): Pinned<Buf> | null {
  const repeatedKey = beforeRepeatedKey(text, false);
  if (repeatedKey === null) return null;
  const repeatedKeyText = repeatedKey.text;
  const before = repeatedKey.before;
  const lastIndex = immutableLastIndexOfChar(before, 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const index = indexOfCharUsize(cut(repeatedKeyText, lineStart), 10);
  const lineEnd = index !== null ? lineStart + index : repeatedKeyText.length;
  const number = immutableCountChar(before, 10) + 1;
  let column: usize = utf8DecodedLenUtf16(cut(before, lineStart));
  let out: string = `Map keys must be unique at line ${number}, column ${column + 1}:\n\n`;
  const rawLine = cut(repeatedKeyText, lineStart, lineEnd);
  const text2 = stripSuffix(rawLine, "\r") ?? rawLine;
  let line: Pinned<Vec<u32>> = vecOf(chars(latin1(text2)));
  if (column >= 60 && line.length > 80) {
    const cut2 = Math.min(column - 39, line.length - 79);
    const vec = pinned(new Vec<u32>());
    for (const item of [8230] as const) vec.push(item);
    for (let i = cut2; i < line.length; i++) vec.push(line.room[i]);
    line = vec;
    column -= cut2 - 1;
  }
  if (line.length > 80) {
    line.truncate(79);
    line.push(8230);
  }
  // Also show the previous line if there are only spaces before the key.
  if (lineStart > 0) {
    const all = line.all();
    const count = Math.min(all.length, column);
    if (allFrom(0, count, i => all[i] === ch(" "))) {
      const x = immutableLastIndexOfChar(cut(repeatedKeyText, 0, lineStart - 1), 10);
      const start = x !== null ? x + 1 : 0;
      const above = pinned(vecOf(chars(latin1(cut(repeatedKeyText, start, lineStart)))));
      if (above.length > 80) {
        above.truncate(79);
        above.pushAll(8230, 10);
      }
      const list = pinned(vecOf(above.all().slice()));
      out += textOf(list.all());
    }
  }
  const list = pinned(vecOf(line.all().slice()));
  out += textOf(list.all());
  out += utf8Of(10);
  const vec = pinned(new Vec<u32>());
  vec.reserve(column);
  for (let i = 0; i < column; i++) vec.push(ch(" "));
  out += textOf(vec.all());
  out += utf8Of(ch("^"));
  return Buf.ofText(out);
}

/**
 * True if a file passed with `--config` is named like an oxfmt config: `.oxfmtrc.json`, `oxfmt.config.ts`,
 * `config/oxfmtrc.json`.
 */
function isOxfmtConfigName(name: Bytes): boolean {
  return contains(name, letters("oxfmt"));
}

/** Display name of the Prettier config `NAMES[at]` in `directory`, or `null` if it isn't one. Never runs the file. */
function prettierConfigName(directory: Bytes, at: usize): Pinned<Buf> | null {
  if (at >= 24) return null;
  const name = LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[at];
  if (!startsWithText(name, "package.")) return Buf.of(name);
  const result: Pinned<Buf> | null = orNull(() => read(join(directory, name).bytes()), ThrownSysErrorError);
  if (result === null) return null;
  const package_: Json | null = parse(result.bytes());
  if (package_ === null) return null;
  const json: Json | null = jsonGet(package_, letters("prettier"));
  if (json === null) return null;
  const hasConfig = !(json.kind === JsonKind.Null || (json.kind === JsonKind.Bool && !json.value));
  return hasConfig ? concat(letters("prettier in "), name) : null;
}

/**
 * Returns `Some(true)` if the nearest config file, walking up from `directory`, is an oxfmt config, and `null` if
 * there's no config file. Only file names and the contents of `package.json` are checked. Nothing is loaded, so a
 * config that is a program doesn't run.
 */
function isNearestConfigOxfmt(directory: Bytes): boolean | null {
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: boolean | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const f = (directory: Bytes): boolean | null => {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, 24]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let at = from; at < end; at++) {
        if (
          isFile(join(directory, LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[at]).bytes()) &&
          (at < OXFMT_NAME_COUNT || prettierConfigName(directory, at) !== null)
        ) {
          found = at;
          break;
        }
      }
      if (found === null) return null;
      return found < OXFMT_NAME_COUNT;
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
 * The formatters among a project's dependencies. They decide which tool a project without a configuration file
 * follows.
 */
class Formatters implements Value {
  constructor(
    readonly oxfmt: boolean,
    /** It bundles oxfmt as `vp fmt`, which reads its options from the `fmt` field of `vite.config.ts`. */
    readonly vitePlus: boolean,
    readonly prettier: boolean,
  ) {}

  static default(): Formatters {
    return new Formatters(false, false, false);
  }

  /**
   * Returns the formatters listed in the nearest `package.json`, walking up from `directory`, that lists at least
   * one.
   */
  static dependedOn(directory: Bytes): Formatters {
    const found = packageThatDependsOn(directory, [letters("oxfmt"), letters("vite-plus"), letters("prettier")]);
    const [oxfmt, vitePlus, prettier]: [boolean, boolean, boolean] = found !== null ? found[1] : [false, false, false];
    return new Formatters(oxfmt, vitePlus, prettier);
  }
}

/** How to format a file. */
export class Resolved implements Value {
  constructor(
    readonly options: Inline<Pinned<FormatOptions>>,
    /** oxfmt's `insertFinalNewline: false`. */
    public omitsFinalNewline: boolean,
    /** True if the file's options include one of `Configs.unsupportedOptions`. */
    public hasUnsupportedOption: boolean,
    /**
     * Format files with errors that oxc's parser recovers from, as oxc's formatter tests do. oxfmt itself rejects
     * them.
     */
    readonly formatsRecoverableErrors: boolean,
  ) {}

  moved(): Resolved {
    return new Resolved(this.options.moved(), this.omitsFinalNewline, this.hasUnsupportedOption, this.formatsRecoverableErrors);
  }

  static default(): Resolved {
    return new Resolved(
      FormatOptions.default(),
      /* omitsFinalNewline */ false,
      /* hasUnsupportedOption */ false,
      /* formatsRecoverableErrors */ false,
    );
  }
}

/** Adds the JSX settings from the `tsconfig.json` at `path`, after those of the files it extends. */
function readTsconfig(path: Bytes, settings: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): void {
  // Each extends the next.
  const f = (path: Pinned<Buf>): Pinned<Open> | null => {
    const buf: Pinned<Buf> | null = orNull(() => read(path.bytes()), ThrownSysErrorError);
    if (buf === null) return null;
    const json: Json | null = parse(buf.bytes());
    if (json === null) return null;
    return new Open(path.moved(), json, 0);
  };
  const open = f(pinned(Buf.of(path)));
  const all: Lasting<Pinned<Open>[]> = open !== null ? [open] : [];
  const chain = pinned(new Records<Open>());
  chain.reserve(all.length);
  for (const item of all) chain.push(item);
  for (;;) {
    const last = chain.length - 1;
    if (chain.length === 0) break;
    const chainLast = chain.room[last];
    const one = jsonGet(chainLast.json, letters("extends"));
    const extended: Lasting<Json[]> =
      one !== null && one.kind === JsonKind.String ? [one] : one !== null && one.kind === JsonKind.Array ? one.value.all() : [];
    const at = chainLast.extended;
    if (at >= extended.length) {
      const bytess: Lasting<Bytes[]> = [letters("jsx"), letters("jsxFactory"), letters("jsxFragmentFactory"), letters("reactNamespace")];
      for (const name of [letters("jsx"), letters("jsxFactory"), letters("jsxFragmentFactory"), letters("reactNamespace")] as const) {
        const json = jsonGet(chainLast.json, letters("compilerOptions"));
        const json2 = json !== null ? jsonGet(json, name) : null;
        const value: Bytes | null = json2 !== null ? jsonAsStr(json2) : null;
        if (value !== null) {
          const name2 = pinned(concat(letters("tsconfig."), name));
          settings.retain(it => !isSame(it[0].bytes(), name2.bytes()));
          settings.push([name2, Buf.of(value)]);
        }
      }
      chain.length > 0 ? pinned(chain.pop()) : null;
      continue;
    }
    const name = extended[at];
    chainLast.extended++;
    const name2 = jsonAsStr(name);
    if (name2 === null) continue;
    const name3 = cowDeref_U8s(convertedSpelling(name2, fromPortableRooted));
    const directory = dirname(chainLast.path.bytes());
    const x = startsWithText(name3, ".") || isAbsolute(name3);
    let found: Pinned<Buf> | null;
    if (x) {
      const base = pinned(resolve(directory, name3));
      const bufs: Lasting<Pinned<Buf>[]> = [
        base.clone(),
        concat(base.bytes(), letters(".json")),
        join(base.bytes(), letters("tsconfig.json")),
      ];
      found = bufs.find(item => isFile(item.bytes())) ?? null;
    } else {
      // A package.
      let next: Bytes | null = directory;
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let buf: Pinned<Buf> | null = null;
      outer2: for (let part = next2(); part !== null; part = next2()) {
        const base = pinned(join(join(part, letters("node_modules")).bytes(), name3));
        const bufs: Lasting<Pinned<Buf>[]> = [
          base.clone(),
          concat(base.bytes(), letters(".json")),
          join(base.bytes(), letters("tsconfig.json")),
        ];
        for (const buf2 of bufs) {
          if (isFile(buf2.bytes())) {
            buf = buf2;
            break outer2;
          }
        }
      }
      found = buf;
    }
    // Skip a file that's already in the chain, to avoid a cycle.
    if (found !== null) {
      const found2 = found;
      const chainFound: Pinned<Buf> | null = chain.all().every(x => !isSame(x.path.bytes(), found2.bytes())) ? found : null;
      if (chainFound !== null) {
        const f2 = (path: Pinned<Buf>): Pinned<Open> | null => {
          const buf: Pinned<Buf> | null = orNull(() => read(path.bytes()), ThrownSysErrorError);
          if (buf === null) return null;
          const json: Json | null = parse(buf.bytes());
          if (json === null) return null;
          return new Open(path.moved(), json, 0);
        };
        const open = f2(chainFound);
        if (open !== null) chain.push(open);
      }
    }
  }
}

class Open implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    public json: Json,
    /** The number of extended files processed so far. */
    public extended: usize,
  ) {}

  moved(): Open {
    return new Open(this.path.moved(), this.json, this.extended);
  }

  become(this: Pinned<Open>, other: Open): void {
    this.path.become(other.path);
    this.json = other.json;
    this.extended = other.extended;
  }
}

/** The directory entries that matter for its `Scope`. */
class Listed implements Value {
  constructor(
    /** The configuration files, as indices into `NAMES`. */
    readonly candidates: Inline<Pinned<Vec<usize>>>,
    public hasEditorconfig: boolean,
    public isProjectRoot: boolean,
  ) {}

  static default(): Listed {
    return new Listed(new Vec<usize>(), false, false);
  }
}

/** What finding the options for a file may do. Each includes those before. */
export const enum May {
  Nothing,
  /** Not during the search for files, when a configuration file may yet write them. */
  ReadFiles,
  Warn,
}

export class Configs implements Value {
  readonly scriptsRunAt: Inline<Lasting<usize[]>, 1>;

  get scriptsRun(): usize {
    return this.scriptsRunAt[0];
  }

  set scriptsRun(x: usize) {
    this.scriptsRunAt[0] = x;
  }

  readonly lacksFileAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get lacksFile(): boolean | null {
    return this.lacksFileAt[0];
  }

  set lacksFile(x: boolean | null) {
    this.lacksFileAt[0] = x;
  }

  readonly noteAt: Inline<Lasting<(Pinned<Buf> | null)[]>, 1>;

  get note(): Pinned<Buf> | null {
    return this.noteAt[0];
  }

  set note(x: Pinned<Buf> | null) {
    this.noteAt[0] = x;
  }

  readonly hasYarnOrPnpmFilesAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get hasYarnOrPnpmFiles(): boolean | null {
    return this.hasYarnOrPnpmFilesAt[0];
  }

  set hasYarnOrPnpmFiles(x: boolean | null) {
    this.hasYarnOrPnpmFilesAt[0] = x;
  }

  readonly firstSortImportsAt: Inline<Lasting<([Pinned<Settings>, Pinned<SortImports> | null] | null)[]>, 1>;

  get firstSortImports(): [Pinned<Settings>, Pinned<SortImports> | null] | null {
    return this.firstSortImportsAt[0];
  }

  set firstSortImports(x: [Pinned<Settings>, Pinned<SortImports> | null] | null) {
    this.firstSortImportsAt[0] = x;
  }

  constructor(
    readonly options: Cow<Pinned<Options>, Pinned<Options>>,
    readonly environment: Pinned<Environment>,
    readonly byDirectory: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Pinned<Scope> | ThrownFatal, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Pinned<Scope> | ThrownFatal, typeof OfBuf>
        >
      >
    >,
    /** `[[fmt.overrides]]`. Globs are relative to `bunfigBaseDirectory`. */
    readonly overrides: Inline<Pinned<Records<Override>>>,
    /** `Options.bunfigBaseDirectory` */
    readonly bunfigBaseDirectory: Inline<Pinned<Buf>>,
    /** The number of configuration files that were run. */
    scriptsRun: usize,
    /** `--config` */
    public named: Pinned<Config> | ThrownFatal | null,
    /** `Configs.name` */
    readonly arguments_: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** `Configs.lacksFile` */
    lacksFile: boolean | null,
    /** `Configs.note` */
    note: Pinned<Buf> | null,
    /** True if the caller has already made sure that a file's configuration files apply. */
    readonly appliesEverywhere: boolean,
    public flavor: Flavor,
    /** Keyed by directory. See `Configs.tsconfigOf`. */
    readonly tsconfigs: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, typeof OfBuf>
        >
      >
    >,
    /** `PackageJsonPlugin::hasYarnOrPnpmFiles` */
    hasYarnOrPnpmFiles: boolean | null,
    /**
     * Compiled import-sorting settings, keyed by the options they came from, so they're compiled once instead of per
     * file.
     */
    readonly sortImports: Inline<
      Pinned<GuardedBy<Pinned<Vec<[Pinned<Settings>, Pinned<SortImports> | null]>>, Vec<[Pinned<Settings>, Pinned<SortImports> | null]>>>
    >,
    /** The first of `sort_imports`, which is that of most files. */
    firstSortImports: [Pinned<Settings>, Pinned<SortImports> | null] | null,
    /** With oxfmt, the only `.editorconfig` that applies: the one nearest to the working directory. */
    public oxfmtEditorconfig: Pinned<File> | null,
    /** Warnings for the user. */
    readonly warnings: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** Options that are set and change the original tool's output, but have no effect here. */
    readonly unsupportedOptions: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** For `sortTailwindcss`. */
    readonly classes: Pinned<Classes>,
  ) {
    this.scriptsRunAt = [scriptsRun];
    this.lacksFileAt = [lacksFile];
    this.noteAt = [note];
    this.hasYarnOrPnpmFilesAt = [hasYarnOrPnpmFiles];
    this.firstSortImportsAt = [firstSortImports];
  }

  moved(): Configs {
    return new Configs(
      this.options,
      this.environment,
      this.byDirectory.moved(),
      this.overrides.moved(),
      this.bunfigBaseDirectory.moved(),
      this.scriptsRun,
      this.named,
      this.arguments_.moved(),
      this.lacksFile,
      this.note,
      this.appliesEverywhere,
      this.flavor,
      this.tsconfigs.moved(),
      this.hasYarnOrPnpmFiles,
      this.sortImports.moved(),
      this.firstSortImports,
      this.oxfmtEditorconfig,
      this.warnings.moved(),
      this.unsupportedOptions.moved(),
      this.classes,
    );
  }

  static new(options: Pinned<Options>, environment: Pinned<Environment>): Configs {
    "use inline";
    return Configs.with({ kind: CowKind.Borrowed, value: options }, environment, false);
  }

  /** The path of the bunfig whose `[fmt]` was read, relative to the working directory. */
  bunfig(this: Pinned<Configs>): Bytes | null {
    return cowDeref2<Pinned<Options>>(this.options).hasBunfigSection ? cowDeref2<Pinned<Options>>(this.options).bunfig.bytes() : null;
  }

  /**
   * Like `Configs.new`, for a lint rule, taking ownership of the options. The linter decides whose configuration
   * applies.
   */
  static owning(options: Pinned<Options>, environment: Pinned<Environment>): Configs {
    "use inline";
    return Configs.with({ kind: CowKind.Owned, value: options }, environment, true);
  }

  static with(options: Cow<Pinned<Options>, Pinned<Options>>, environment: Pinned<Environment>, appliesEverywhere: boolean): Configs {
    const isLikeOxfmt = cowDeref2<Pinned<Options>>(options).isLikeOxfmt;
    const readsEditorconfig = cowDeref2<Pinned<Options>>(options).editorconfig;
    const config = cowDeref2<Pinned<Options>>(options).config;
    const named: Pinned<Buf> | null = config !== null ? config.clone() : null;
    // Patterns in bunfig.toml are Bun's globs. `isOxfmt` below makes `excludeFiles` match against the path, like
    // `files`.
    const all = cowDeref2<Pinned<Options>>(options).overrides.all();
    const overrides = pinned(new Records<Override>());
    overrides.reserve(all.length);
    for (const item of all) {
      const bufs = item.files.all();
      const vec = pinned(new Vec<Pattern>());
      vec.reserve(bufs.length);
      for (const buf of bufs) {
        vec.push(new Pattern(GlobPatternPattern.ofBunfig(buf.bytes()), kept(buf.bytes()), containsChar(buf.bytes(), ch("/"))));
      }
      const bufs2 = item.excluded.all();
      const vec2 = pinned(new Vec<Pattern>());
      vec2.reserve(bufs2.length);
      for (const item of bufs2) {
        vec2.push(new Pattern(GlobPatternPattern.ofBunfig(item.bytes()), kept(item.bytes()), containsChar(item.bytes(), ch("/"))));
      }
      const bytess = item.format.all();
      const vec3 = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
      vec3.reserve(bytess.length);
      for (const item of bytess) vec3.push([Buf.of(item[0]), item[1].clone()]);
      overrides.push(
        new Override(
          /* files */ vec.moved(),
          /* excluded */ vec2.moved(),
          /* settings */ vec3.moved(),
          /* plugins */ null,
          /* isOxfmt */ true,
        ),
      );
    }
    const bunfigBaseDirectory = pinned(cowDeref2<Pinned<Options>>(options).bunfigBaseDirectory(environment.cwd.bytes()));
    const byDirectory = GuardedBy.new<
      Pinned<HashMap<Pinned<Buf>, Pinned<Scope> | ThrownFatal, typeof OfBuf>>,
      HashMap<Pinned<Buf>, Pinned<Scope> | ThrownFatal, typeof OfBuf>
    >(HashMap.default2(OfBuf));
    const arguments_ = GuardedBy.default_2<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(vecVecU8Default);
    const tsconfigs = GuardedBy.new<
      Pinned<HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, typeof OfBuf>>,
      HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, typeof OfBuf>
    >(HashMap.default2(OfBuf));
    const sortImports = GuardedBy.new<
      Pinned<Vec<[Pinned<Settings>, Pinned<SortImports> | null]>>,
      Vec<[Pinned<Settings>, Pinned<SortImports> | null]>
    >(new Vec<[Pinned<Settings>, Pinned<SortImports> | null]>());
    const warnings = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const unsupportedOptions = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const configs = pinned(
      new Configs(
        options,
        environment,
        byDirectory.moved(),
        overrides.moved(),
        bunfigBaseDirectory.moved(),
        /* scriptsRun */ 0,
        /* named */ null,
        arguments_.moved(),
        /* lacksFile */ null,
        /* note */ null,
        appliesEverywhere,
        Flavor.Prettier,
        tsconfigs.moved(),
        /* hasYarnOrPnpmFiles */ null,
        sortImports.moved(),
        /* firstSortImports */ null,
        /* oxfmtEditorconfig */ null,
        warnings.moved(),
        unsupportedOptions.moved(),
        Classes.default(),
      ),
    );
    let formatters = Formatters.default();
    // With `--config`, the project's config files aren't loaded.
    let projectIsOxfmt: boolean | null | ThrownFatal;
    if (named !== null) {
      projectIsOxfmt = isLikeOxfmt !== null ? isLikeOxfmt : isNearestConfigOxfmt(environment.cwd.bytes());
    } else {
      try {
        const scope = configs.forDirectory(environment.cwd.bytes());
        const config = scope.config;
        projectIsOxfmt = config !== null ? config.isOxfmt : null;
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        projectIsOxfmt = e;
      }
    }
    let holds: boolean;
    if (!(projectIsOxfmt instanceof ThrownFatal) && projectIsOxfmt !== null) {
      holds = projectIsOxfmt;
    } else if (!(projectIsOxfmt instanceof ThrownFatal) && projectIsOxfmt === null) {
      if (isLikeOxfmt !== null) {
        holds = isLikeOxfmt;
      } else {
        formatters = Formatters.dependedOn(environment.cwd.bytes());
        const hasOxfmt = formatters.oxfmt || formatters.vitePlus;
        const hasPrettier = formatters.prettier;
        // Depending on both suggests a migration to oxfmt, so oxfmt wins.
        if (hasOxfmt && hasPrettier) {
          makeOnce(configs.noteAt, 0, () =>
            pinned(
              Buf.ofText(
                "No config file found, and package.json depends on both oxfmt and prettier\n  Formatting like oxfmt. Add a config file to change that.",
              ),
            ),
          );
        }
        holds = hasOxfmt;
      }
    } else {
      // The config failed to load, so go by its file name.
      holds = isNearestConfigOxfmt(environment.cwd.bytes()) ?? false;
    }
    let isOxfmt = holds;
    if (named !== null) {
      const path = pinned(resolve(environment.cwd.bytes(), fromNative(named.bytes()).bytes()));
      // If the name doesn't say which tool it's for, assume the tool the project uses.
      const name = basename(path.bytes());
      isOxfmt = isOxfmtConfigName(name) || (isOxfmt && !contains(name, letters("prettier")) && !isText(name, "package.json"));
      let result: Pinned<Config> | null | ThrownFatal;
      try {
        result = configs.load(path.bytes(), isOxfmt);
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        result = e;
      }
      let config: Pinned<Config> | ThrownFatal;
      if (!(result instanceof ThrownFatal) && result !== null) {
        const config2 = result;
        config = config2;
      } else if (
        !(result instanceof ThrownFatal) &&
        result === null &&
        (isSame(name, VITE_CONFIG_NAMES[0]) ||
          isSame(name, VITE_CONFIG_NAMES[1]) ||
          isSame(name, VITE_CONFIG_NAMES[2]) ||
          isSame(name, VITE_CONFIG_NAMES[3]) ||
          isSame(name, VITE_CONFIG_NAMES[4]) ||
          isSame(name, VITE_CONFIG_NAMES[5]))
      ) {
        config = new ThrownFatal(concat(FAILED_TO_LOAD, path.bytes()));
      } else if (!(result instanceof ThrownFatal) && result === null) {
        config = Config.new(path.bytes(), { kind: JsonKind.Null }, isOxfmt);
      } else {
        if (!(result instanceof ThrownFatal)) unreachable();
        const error = result.error;
        config = new ThrownFatal(error);
      }
      configs.named = config;
    } else if (isOxfmt && formatters.vitePlus) {
      // One config for the whole project: the nearest one, walking up from the working directory, that has `fmt`.
      let next: Bytes | null = environment.cwd.bytes();
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      let found: Pinned<Config> | ThrownFatal | null = null;
      for (let directory = next2(); directory !== null; directory = next2()) {
        let buf: Pinned<Buf> | null = null;
        for (const item of VITE_CONFIG_NAMES) {
          const directoryJoin = pinned(join(directory, item));
          if (isFile(directoryJoin.bytes())) {
            buf = directoryJoin;
            break;
          }
        }
        const result = buf;
        if (result === null) continue;
        const result2 = caught(() => configs.load(result.bytes(), true), ThrownFatal);
        if (result2 !== null) {
          found = result2;
          break;
        }
      }
      configs.named = found;
    }
    if (isOxfmt) {
      configs.flavor = Flavor.Oxfmt;
      // Everything cached so far was looked up the way Prettier does it.
      configs.byDirectory.getMut().clear();
      if (readsEditorconfig) {
        let next: Bytes | null = environment.cwd.bytes();
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let found: Pinned<File> | null = null;
        for (let directory = next2(); directory !== null; directory = next2()) {
          const asOxfmt = File.readAsOxfmt(directory);
          if (asOxfmt !== null) {
            found = asOxfmt;
            break;
          }
        }
        configs.oxfmtEditorconfig = found;
      }
    }
    return configs.moved();
  }

  /** Validates the configuration the run starts with. oxfmt stops if it's invalid. */
  check(this: Pinned<Configs>): void {
    const error = this.named;
    if (error !== null && error instanceof ThrownFatal) throw new ThrownFatal(error.error.clone());
    if (this.flavor === Flavor.Oxfmt) {
      // `build_and_validate`: the configuration, plus the first `[*]` section of the `.editorconfig` for options
      // it doesn't set.
      const scope = this.forDirectory(this.environment.cwd.bytes());
      const configOf = this.configOf(scope);
      const all: Lasting<Pinned<Config>[]> = configOf !== null ? [configOf] : [];
      const settings = pinned(new Vec<[Bytes, Bytes]>());
      for (const part of all) {
        for (const setting of part.settings.all()) settings.push([setting[0].bytes(), setting[1].bytes()]);
      }
      const useTabs = useTabsIn(settings.all());
      const bytess: Pinned<Vec<[Bytes, Pinned<Buf>]>> | null =
        scope.editorconfigs.length > 0 ? rootOptionsForOxfmt(scope.editorconfigs.room[0], useTabs) : null;
      const editorconfigOptions = bytess ?? pinned(new Vec<[Bytes, Pinned<Buf>]>());
      const editorconfigOptionsBytess = editorconfigOptions.all();
      const settingsBytess = settings.all();
      const vec = pinned(new Vec<[Bytes, Bytes]>());
      for (const item of editorconfigOptionsBytess) vec.push([item[0], item[1].bytes()]);
      vec.add(settingsBytess);
      checkWidths(name => {
        const bytess = vec.all();
        let found: [Bytes, Bytes] | null = null;
        for (let i = bytess.length - 1; i >= 0; i--) {
          const item = bytess[i];
          if (isSame(item[0], name)) {
            found = item;
            break;
          }
        }
        return found !== null ? found[1] : null;
      });
    }
  }

  /**
   * Calls `inParallel`. If that leaves several new warnings, whose order is then by chance, `inOrder` makes them
   * again.
   */
  withWarningsInOrder(
    this: Pinned<Configs>,
    inParallel: () => Pinned<Vec<Language | null>>,
    inOrder: () => Pinned<Vec<Language | null>>,
  ): Vec<Language | null> {
    const made = this.warnings.lock();
    let x: usize;
    try {
      x = made.unsynchronizedValue.length;
    } finally {
      made.drop();
    }
    const made2 = this.unsupportedOptions.lock();
    let x2: usize;
    try {
      x2 = made2.unsynchronizedValue.length;
    } finally {
      made2.drop();
    }
    const result = inParallel();
    const all: Lasting<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>[]> = [this.warnings, this.unsupportedOptions];
    const all2: Lasting<usize[]> = [x, x2];
    let found: boolean = true;
    for (let i = 0; i < 2; i++) {
      const made = all[i].lock();
      let holds: boolean;
      try {
        holds = made.unsynchronizedValue.length <= all2[i] + 1;
      } finally {
        made.drop();
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (found) return result.moved();
    const guardedBys: Lasting<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>[]> = [this.warnings, this.unsupportedOptions];
    const all3: Lasting<usize[]> = [x, x2];
    for (let i = 0; i < 2; i++) {
      const it = guardedBys[i];
      const before = all3[i];
      using made = it.lock();
      made.unsynchronizedValue.truncate(before);
    }
    return inOrder().moved();
  }

  warn(this: Pinned<Configs>, parts: Lasting<Bytes[]>): void {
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

  /** Prettier's `loadConfig`. `null` if the file has no configuration, like most `package.json` files. */
  load(this: Pinned<Configs>, path: Bytes, isOxfmt: boolean): Pinned<Config> | null {
    "use inline";
    return this.loadInTurn(path, isOxfmt, () => true);
  }

  loadInTurn(this: Pinned<Configs>, path: Bytes, isOxfmt: boolean, awaitTurn: () => boolean): Pinned<Config> | null {
    const name = basename(path);
    if (!isText(name, "package.json") && !awaitTurn()) return null;
    let json: Json;
    if (isText(name, "package.json")) {
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      // Most don't even contain the word.
      if (!contains(text.bytes(), letters('"prettier"'))) return null;
      const parse2 = parse(text.bytes());
      const config = parse2 !== null ? jsonGet(parse2, letters("prettier")) : null;
      if (config === null || (config !== null && (config.kind === JsonKind.Null || (config.kind === JsonKind.Bool && !config.value))))
        return null;
      if (config !== null && !awaitTurn()) return null;
      if (config === null) unreachable();
      json = jsonClone(config);
    } else if (isText(name, "package.yaml")) {
      // As in Prettier, one that can't be parsed counts as having no configuration.
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      let result3: Json | ThrownVecU8;
      try {
        result3 = parseAs(Notation.Yaml, text.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        result3 = e;
      }
      const json2 = !(result3 instanceof ThrownVecU8) && repeatedKeyInYaml(text.bytes()) === null ? result3 : null;
      const config = json2 !== null ? jsonGet(json2, letters("prettier")) : null;
      if (config === null || (config !== null && (config.kind === JsonKind.Null || (config.kind === JsonKind.Bool && !config.value))))
        return null;
      json = jsonClone(config);
    } else if (endsWithText(name, ".json") || endsWithText(name, ".jsonc")) {
      // `.prettierrc`, or a `--config` file without an extension, like `/dev/null`. It's YAML, which is a
      // superset of JSON.
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      const parse2 = parse(text.bytes());
      if (parse2 === null) throw new ThrownFatal(concat(letters('JSON Error in "'), path, letters('"')));
      json = parse2;
    } else if (!anyFrom(1, name.length, i => name[i] === ch("."))) {
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      const why = repeatedKeyInYaml(text.bytes());
      if (why !== null) {
        const why2 = why.bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why2));
      }
      const json2 = parse(text.bytes());
      if (json2 !== null && json2.kind === JsonKind.Object) {
        json = json2;
      } else {
        let json2: Json;
        try {
          json2 = parseAs(Notation.Yaml, text.bytes());
        } catch (e) {
          if (!(e instanceof ThrownVecU8)) throw e;
          const why = e.error.bytes();
          throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why));
        }
        json = json2;
      }
    } else if (endsWithText(name, ".yaml") || endsWithText(name, ".yml")) {
      let text: Pinned<Buf>;
      try {
        text = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
      }
      const why = repeatedKeyInYaml(text.bytes());
      if (why !== null) {
        const why2 = why.bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why2));
      }
      let json2: Json;
      try {
        json2 = parseAs(Notation.Yaml, text.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error.bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why));
      }
      json = json2;
    } else if (endsWithText(name, ".json5")) {
      let result: Json;
      try {
        let buf: Pinned<Buf>;
        try {
          buf = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
        }
        result = parseAs(Notation.Json5, buf.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error.bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why));
      }
      json = result;
    } else if (endsWithText(name, ".toml")) {
      let result: Json;
      try {
        let buf: Pinned<Buf>;
        try {
          buf = namedPipesRead(cowDeref2<Pinned<Options>>(this.options).pipes, path);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownFatal(concat(letters("Cannot read the configuration file "), path, letters(": "), describe(e.error).bytes()));
        }
        result = parseAs(Notation.Toml, buf.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error.bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why));
      }
      json = result;
    } else {
      let was: usize = this.scriptsRunAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.scriptsRunAt, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      json = evaluate(this.environment, PRETTIER, path);
    }
    const json2 = json;
    let json3: Json;
    if (json2.kind === JsonKind.String) {
      // The name of a package or file that contains the configuration.
      let was: usize = this.scriptsRunAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(this.scriptsRunAt, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      json3 = evaluate(this.environment, PRETTIER, path);
    } else {
      if (json2.kind === JsonKind.Bool || json2.kind === JsonKind.Number) {
        const kind = json.kind === JsonKind.Bool ? letters("boolean") : letters("number");
        const why = concat(
          letters("Config is only allowed to be an object, but received "),
          kind,
          letters(' in "'),
          path,
          letters('"'),
        ).bytes();
        throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), why));
      }
      json3 = json2;
    }
    if (json3.kind === JsonKind.Null) return null;
    const json4 = jsonGet(json3, letters("plugins"));
    if (json4 !== null && jsonAsArray(json4) === null)
      throw new ThrownFatal(
        concat(letters("Cannot load the configuration file "), path, letters(":\n"), letters('"plugins" must be an array')),
      );
    const it = jsonGet(json3, letters("overrides"));
    if (it !== null) {
      const array = jsonAsArray(it);
      let holds: boolean;
      if (array !== null) {
        let found: boolean = true;
        for (const item of array) {
          const files = jsonGet(item, letters("files"));
          let holds: boolean;
          if (files !== null && files.kind === JsonKind.String) {
            holds = true;
          } else if (files !== null) {
            const it = jsonAsArray(files);
            holds =
              it !== null &&
              it.every(x => {
                return x.kind === JsonKind.String;
              });
          } else {
            holds = false;
          }
          if (!holds) {
            found = false;
            break;
          }
        }
        holds = found;
      } else {
        holds = false;
      }
      if (!holds) throw new ThrownFatal(concat(letters("Cannot load the configuration file "), path, letters(":\n"), OVERRIDES_MUST_BE));
    }
    if (isOxfmt) {
      const json = jsonGet(json3, letters("overrides"));
      const jsons = json !== null ? jsonAsArray(json) : null;
      const all: Lasting<Json[]> = jsons !== null ? jsons : [];
      let patternError: Pinned<Buf> | null = null;
      outer: for (const part of all) {
        const jsons: Lasting<(Json | null)[]> = [jsonGet(part, letters("files")), jsonGet(part, letters("excludeFiles"))];
        for (const part of jsons) {
          for (const item of stringsOf(part).all()) {
            const error = globError(item);
            if (error !== null) {
              patternError = error;
              break outer;
            }
          }
        }
      }
      if (patternError !== null) throw new ThrownFatal(concat(letters("Failed to parse configuration.\n"), patternError.bytes()));
    }
    const json5 = jsonGet(json3, letters("ignorePatterns"));
    const jsons = json5 !== null ? jsonAsArray(json5) : null;
    const ignored: Lasting<Json[]> = jsons !== null ? jsons : [];
    if (isOxfmt) {
      let pattern: Bytes | null = null;
      for (const item of ignored) {
        const it = jsonAsStr(item);
        if (it === null) continue;
        const iterator = split(it, letters("/"));
        let holds: boolean = false;
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          if (isText(next, "..")) {
            holds = true;
            break;
          }
        }
        if (holds) {
          pattern = it;
          break;
        }
      }
      if (pattern !== null)
        throw new ThrownFatal(concat(letters("Failed to parse configuration.\nInvalid pattern `"), pattern, IN_IGNOREPATTERNS_IS));
    }
    if (isOxfmt) {
      const rules = pinned(IgnoreRules.new(OXC_OPTIONS));
      for (const line of ignored) {
        const line2: Bytes | null = jsonAsStr(line);
        if (line2 === null) continue;
        rules.addLine(line2);
      }
      const all: Lasting<Bytes[]> = rules.getRejected();
      if (all.length > 0) {
        const line: Bytes = kept(all[0]);
        throw new ThrownFatal(concat(FAILED_TO_PARSE, line, letters("` from `ignorePatterns`")));
      }
    }
    const config = pinned(Config.new(path, json3, isOxfmt));
    const all = config.overrides.all();
    const missing = pinned(new Vec<Bytes>());
    const pluginss: Lasting<Plugins[]> = [config.plugins];
    for (const part of pluginss) {
      for (const name of part.missing.all()) if (!missing.all().some(other => isSame(other, name.bytes()))) missing.push(name.bytes());
    }
    for (const item of all) {
      const plugins = item.plugins;
      if (plugins === null) continue;
      for (const name of plugins.missing.all()) if (!missing.all().some(other => isSame(other, name.bytes()))) missing.push(name.bytes());
    }
    // Without the flag, the affected files are skipped, which is reported at the end.
    if (missing.length !== 0 && cowDeref2<Pinned<Options>>(this.options).allowUnsupported) {
      const end = missing.length === 1 ? letters(" has no effect because bun fmt does not include that plugin") : HAVE_NO_EFFECT;
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of missing.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item);
      }
      this.warn([buf.bytes(), letters(" in "), path, end]);
    }
    return config;
  }

  /**
   * The scope for `directory`, whose parent's scope is `above`. `entries` has each entry's name and whether it's a
   * directory.
   */
  scope(
    this: Pinned<Configs>,
    directory: Bytes,
    entries: Lasting<[Bytes, boolean][]>,
    above: Pinned<Scope> | null,
    awaitTurn: () => boolean,
  ): Pinned<Scope> {
    const count = this.flavor === Flavor.Oxfmt ? OXFMT_NAME_COUNT : 24;
    // Prettier asks the file system for each name, so on a case-insensitive one `.PrettierRC` is found as
    // `.prettierrc`.
    const listed = pinned(Listed.default());
    for (const entry of entries) {
      const all = entry[0];
      if (!(all.length > 0 && (all[0] === 46 || all[0] === 112 || all[0] === 111 || all[0] === 80 || all[0] === 79))) continue;
      const [name, isDirectory] = entry;
      // In a worktree `.git` is a file.
      if (
        isText(name, ".git") ||
        (eqIgnoreAsciiCase(name, letters(".git")) && exists(join(directory, letters(".git")).bytes())) ||
        (isDirectory &&
          (isText(name, ".hg") || (eqIgnoreAsciiCase(name, letters(".hg")) && exists(join(directory, letters(".hg")).bytes()))))
      ) {
        listed.isProjectRoot = true;
      } else if (
        !isDirectory &&
        (isText(name, ".editorconfig") ||
          (eqIgnoreAsciiCase(name, letters(".editorconfig")) && exists(join(directory, letters(".editorconfig")).bytes())))
      ) {
        listed.hasEditorconfig = true;
      } else if (!isDirectory) {
        const x = positionFrom(0, 24, i => {
          const wanted = LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[i];
          return isSame(name, wanted) || (eqIgnoreAsciiCase(name, wanted) && exists(join(directory, wanted).bytes()));
        });
        if (x !== null && x < count) listed.candidates.push(x);
      }
    }
    return this.scopeOf(directory, listed, above, awaitTurn);
  }

  /** The scope for `directory`, given its relevant entries in `listed` and its parent's scope `above`. */
  scopeOf(
    this: Pinned<Configs>,
    directory: Bytes,
    listed: Pinned<Listed>,
    above: Pinned<Scope> | null,
    awaitTurn: () => boolean,
  ): Pinned<Scope> {
    const { candidates, hasEditorconfig, isProjectRoot } = listed;
    let config: Pinned<Config> | null = above !== null ? above.config : null;
    if (this.named === null && cowDeref2<Pinned<Options>>(this.options).configLookup && this.appliesIn(directory)) {
      // Try them in order, because a `package.json` doesn't have to contain a configuration.
      sortSlice_Usize(candidates.all());
      candidates.dedup((x, y) => x === y);
      if (candidates.length >= 2) {
        const first = candidates.room[0];
        const second = candidates.room[1];
        if (second < OXFMT_NAME_COUNT)
          throw new ThrownFatal(
            concat(
              letters("Both '"),
              LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[first],
              letters("' and '"),
              LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[second],
              letters("' found in "),
              directory,
              letters("."),
            ),
          );
      }
      const candidates2 = new Pulled<usize>(vecOf<usize>(candidates.all()).all());
      while (!!candidates2.has()) {
        const at = candidates2.take();
        const path = pinned(join(directory, LINT_DRIVER_FMT_CONFIG_NAMES_AT_HAND[at]));
        const found = this.loadInTurn(path.bytes(), at < OXFMT_NAME_COUNT, awaitTurn);
        if (found !== null) {
          if (at < OXFMT_NAME_COUNT) {
            let other: Pinned<Buf> | null = null;
            while (!!candidates2.has()) {
              const configName = prettierConfigName(directory, candidates2.take());
              if (configName !== null) {
                other = configName;
                break;
              }
            }
            if (other !== null) this.noteIgnored(found.path.bytes(), other.bytes());
          }
          config = found as Pinned<Config> | null;
          break;
        }
      }
    }
    if (this.flavor === Flavor.Oxfmt) {
      const oxfmtEditorconfig = this.oxfmtEditorconfig;
      const all: Lasting<Pinned<File>[]> = oxfmtEditorconfig !== null ? [oxfmtEditorconfig] : [];
      const editorconfigs = pinned(new Vec<Pinned<File>>());
      editorconfigs.reserve(all.length);
      for (const item of all) editorconfigs.push(item);
      return new Scope(config, editorconfigs.moved());
    }
    const own = hasEditorconfig && cowDeref2<Pinned<Options>>(this.options).editorconfig ? File.read(directory) : null;
    const startsOver = isProjectRoot || (own !== null && own.isRoot);
    const editorconfigs = !startsOver && above !== null ? pinned(above.editorconfigs.clone()) : pinned(new Vec<Pinned<File>>());
    if (own !== null) editorconfigs.push(own);
    return new Scope(config, editorconfigs.moved());
  }

  /** Records that the oxfmt config at `used` won over the Prettier config `ignored` in the same directory. */
  noteIgnored(this: Pinned<Configs>, used: Bytes, ignored: Bytes): void {
    makeOnce(this.noteAt, 0, () => {
      const used2 = pinned(lintPathsRelative(this.environment.cwd.bytes(), used));
      return pinned(concat(letters("Using "), used2.bytes(), letters(". "), ignored, letters(" is ignored. Use --config to pick it.")));
    });
  }

  /** One-time note for the user about which of two config files was picked. */
  getNote(this: Pinned<Configs>): Bytes | null {
    // package.json's dependencies are also checked when `--config` is passed, but the note doesn't apply then.
    const isLookedFor = this.named === null && cowDeref2<Pinned<Options>>(this.options).configLookup;
    const buf = this.noteAt[0];
    return buf !== null && isLookedFor ? buf.bytes() : null;
  }

  /** True if neither the working directory nor any of its parents has a configuration file. */
  getLacksFile(this: Pinned<Configs>): boolean {
    const hasNone = (): boolean => {
      const own = caught(() => this.forDirectory(this.environment.cwd.bytes()), ThrownFatal);
      return !(own instanceof ThrownFatal) && own.config === null;
    };
    makeOnce(this.lacksFileAt, 0, () => hasNone());
    catchUp();
    return this.lacksFileAt[0]!;
  }

  /**
   * True if the run isn't imitating another tool: no Prettier or oxfmt config applies to the working directory, and
   * no flag asks for one.
   */
  isNative(this: Pinned<Configs>): boolean {
    return (
      this.flavor === Flavor.Prettier &&
      cowDeref2<Pinned<Options>>(this.options).isLikeOxfmt === null &&
      this.named === null &&
      (!cowDeref2<Pinned<Options>>(this.options).configLookup || this.getLacksFile())
    );
  }

  /** Records that `directory`, or a file in it, was passed as an argument. */
  withName(this: Pinned<Configs>, directory: Bytes): void {
    const arguments_ = this.arguments_.lock();
    try {
      if (!arguments_.unsynchronizedValue.all().some(x => isSame(x.bytes(), directory))) {
        arguments_.unsynchronizedValue.push(Buf.of(directory));
        return;
      }
      return;
    } finally {
      arguments_.drop();
    }
  }

  /**
   * True if a configuration file in `directory` applies. It can be a program. So in a run whose working directory
   * has none, only files in the working directory's parents or at or below it apply, and likewise for paths passed
   * as [arguments](Configs::name), but not files that a pattern merely happens to reach.
   */
  appliesIn(this: Pinned<Configs>, directory: Bytes): boolean {
    let kept: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null = null;
    try {
      let holds: boolean =
        this.appliesEverywhere ||
        holdsFor(this.environment.cwd.bytes(), it => isAtOrInside(it, directory) || isAtOrInside(directory, it)) ||
        !this.getLacksFile();
      if (!holds) {
        const made = this.arguments_.lock();
        kept = made;
        holds = made.unsynchronizedValue.all().some(x => {
          const outer = x.bytes();
          return isAtOrInside(outer, directory) || isAtOrInside(directory, outer);
        });
      }
      return holds;
    } finally {
      if (kept !== null) kept.drop();
    }
  }

  /** The scope for the files in `directory`. */
  forDirectory(this: Pinned<Configs>, directory: Bytes): Pinned<Scope> {
    const directory2: Bytes = cowDeref2<Pinned<Options>>(this.options).disableNestedConfig ? this.environment.cwd.bytes() : directory;
    const missing = pinned(new Vec<Bytes>());
    let above: Pinned<Scope> | ThrownFatal | null = null;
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
          above = known instanceof ThrownFatal ? new ThrownFatal(known.error.clone()) : known;
          break;
        }
        missing.push(ancestor);
      } finally {
        made.drop();
      }
    }
    const all = missing.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const directory = all[i];
      const listing = list(directory);
      let entries: Pinned<Records<Entry>>;
      if (listing !== null) {
        const f = (it: Pinned<Listing>): Pinned<Records<Entry>> => {
          try {
            return it.entries;
          } finally {
            dropFsListing(it);
          }
        };
        entries = f(listing);
      } else {
        entries = new Records<Entry>();
      }
      const entrys = entries.all();
      let found: Pinned<Scope> | ThrownFatal;
      if (above !== null && !(above instanceof ThrownFatal)) {
        // A broken configuration file doesn't matter if there's a nearer one.
        try {
          const vec = pinned(new Vec<[Bytes, boolean]>());
          vec.reserve(entrys.length);
          for (const entry of entrys) vec.push([entry.name.bytes(), entry.isDirectory]);
          found = this.scope(directory, vec.all(), above, () => true);
        } catch (e) {
          if (!(e instanceof ThrownFatal)) throw e;
          found = e;
        }
      } else if (above === null) {
        try {
          const vec = pinned(new Vec<[Bytes, boolean]>());
          vec.reserve(entrys.length);
          for (const entry of entrys) vec.push([entry.name.bytes(), entry.isDirectory]);
          found = this.scope(directory, vec.all(), null, () => true);
        } catch (e) {
          if (!(e instanceof ThrownFatal)) throw e;
          found = e;
        }
      } else {
        if (!(above !== null && above instanceof ThrownFatal)) unreachable();
        const error = above.error;
        try {
          const vec = pinned(new Vec<[Bytes, boolean]>());
          vec.reserve(entrys.length);
          for (const entry of entrys) vec.push([entry.name.bytes(), entry.isDirectory]);
          const scope = this.scope(directory, vec.all(), null, () => true);
          if (scope.config !== null) found = scope;
          else throw new ThrownFatal(error.clone());
        } catch (e) {
          if (!(e instanceof ThrownFatal)) throw e;
          found = e;
        }
      }
      {
        using made = this.byDirectory.lock();
        made.unsynchronizedValue.insert_8<Scope>(
          Buf.of(directory),
          found instanceof ThrownFatal ? new ThrownFatal(found.error.clone()) : found,
        );
      }
      above = found;
    }
    if (above !== null) {
      const result = above;
      if (result instanceof ThrownFatal) throw result;
      return result;
    }
    throw new ThrownFatal(Buf.ofText("The path of a directory is empty."));
  }

  /**
   * `Configs.forDirectory` for a directory whose parent's scope is `above`. `entries` has each entry's name and
   * whether it's a directory.
   */
  forListedDirectory(
    this: Pinned<Configs>,
    directory: Bytes,
    entries: Lasting<[Bytes, boolean][]>,
    above: Pinned<Scope>,
    awaitTurn: () => boolean,
  ): Pinned<Scope> {
    if (cowDeref2<Pinned<Options>>(this.options).disableNestedConfig) return above;
    const found = caught(() => this.scope(directory, entries, above, awaitTurn), ThrownFatal);
    {
      using made = this.byDirectory.lock();
      made.unsynchronizedValue.insert_8<Scope>(
        Buf.of(directory),
        found instanceof ThrownFatal ? new ThrownFatal(found.error.clone()) : found,
      );
    }
    if (found instanceof ThrownFatal) throw found;
    return found;
  }

  /** The `ignorePatterns` of `scope`'s configuration file. */
  configIgnores(this: Pinned<Configs>, scope: Pinned<Scope>): Pinned<Ignores> | null {
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    return config !== null ? config.ignores : null;
  }

  /** The configuration file that applies in `scope`. */
  configOf(this: Pinned<Configs>, scope: Pinned<Scope>): Pinned<Config> | null {
    const named = this.named;
    if (!cowDeref2<Pinned<Options>>(this.options).configLookup) return null;
    if (named !== null) {
      try {
        const pinned = named;
        if (pinned instanceof ThrownFatal) throw pinned;
        return pinned;
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        throw new ThrownFatal(e.error.clone());
      }
    }
    return scope.config;
  }

  /**
   * The options that `scope`'s `.editorconfig` files set for the file at `path`. `useTabs` is the value from its
   * configuration file.
   */
  editorconfigOptions(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null, useTabs: boolean | null): Vec<[Bytes, Pinned<Buf>]> {
    const configLookup = cowDeref2<Pinned<Options>>(this.options).configLookup;
    const flavor = this.flavor;
    if (!configLookup || (configLookup && flavor === Flavor.Prettier && path === null)) return new Vec<[Bytes, Pinned<Buf>]>();
    if (configLookup && flavor === Flavor.Prettier && path !== null) {
      const all = scope.editorconfigs.all();
      const vec = pinned(new Vec<Pinned<File>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item);
      return optionsFor(vec.all(), path);
    }
    let bytess: Pinned<Vec<[Bytes, Pinned<Buf>]>> | null;
    if (scope.editorconfigs.length > 0) {
      const file = scope.editorconfigs.room[0];
      bytess = path !== null ? optionsForOxfmt(file, path, useTabs) : rootOptionsForOxfmt(file, useTabs);
    } else {
      bytess = null;
    }
    return (bytess ?? pinned(new Vec<[Bytes, Pinned<Buf>]>())).moved();
  }

  /**
   * True if some file configures the file at `path`, which is what `--config-precedence=prefer-file` checks: there's
   * a configuration file, or an `.editorconfig` section matches it.
   */
  hasConfigFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    const result = caught(() => this.configOf(scope), ThrownFatal);
    return (!(result instanceof ThrownFatal) && result !== null) || pinned(this.editorconfigOptions(scope, path, null)).length !== 0;
  }

  /**
   * True if files in `scope` are formatted the way oxfmt does: either the run emulates oxfmt, or their configuration
   * file is oxfmt's, in a subdirectory of where the run started.
   */
  isOxfmtFor(this: Pinned<Configs>, scope: Pinned<Scope>): boolean {
    if (this.flavor === Flavor.Oxfmt) return true;
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    return config !== null && config.isOxfmt;
  }

  /**
   * The plugins the configuration lists for the file at `path` in `scope`. The last list that applies replaces the
   * others. A `path` of `null` means text without a file name, which no override matches.
   */
  pluginsFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): Plugins | null {
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    if (config === null) return null;
    const overrideList = path !== null ? config.inLastOverride(path, it => it.plugins) : null;
    return overrideList ?? config.plugins;
  }

  /** `Plugins.missing` for the file at `path` in `scope`. */
  missingPlugins(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): Lasting<Pinned<Buf>[]> {
    "use inline";
    const pluginsFor = this.pluginsFor(scope, path);
    return pluginsFor !== null ? pluginsFor.missing.all() : [];
  }

  /** True if the config or `--plugin` lists a plugin that isn't built in, for the file at `path` in `scope`. */
  listsUnknownPlugins(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    const pluginsFor = this.pluginsFor(scope, path);
    return (
      (pluginsFor !== null && pluginsFor.hasUnknownPlugins) ||
      !cowDeref2<Pinned<Options>>(this.options)
        .plugins.all()
        .every(x => isBuiltInPlugin(x.bytes()))
    );
  }

  /** True if the config or `--plugin` lists `prettier-plugin-tailwindcss` for the file at `path` in `scope`. */
  listsTailwindPlugin(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    const pluginsFor = this.pluginsFor(scope, path);
    return (
      (pluginsFor !== null && pluginsFor.sortsClasses) ||
      cowDeref2<Pinned<Options>>(this.options)
        .plugins.all()
        .some(x => isTailwindPlugin(x.bytes()))
    );
  }

  /** The `Oxc` value for the file at `path` in `scope`, whose `parser` option is `parser`. */
  oxcFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null, parser: Bytes | null): Oxc {
    const pluginsFor = this.pluginsFor(scope, path);
    const configOxc = pluginsFor !== null ? pluginsFor.oxc : Oxc.Absent;
    // Code in MDX is always parsed with Babel.
    if (parser !== null && !startsWithText(parser, "oxc")) return Oxc.Absent;
    if (path !== null && endsWithText(path, ".mdx")) return Oxc.Absent;
    if (configOxc === Oxc.Absent) {
      const all = cowDeref2<Pinned<Options>>(this.options).plugins.all();
      let oxc = Oxc.Absent;
      for (const item of all) {
        const name = packageOf(item.bytes());
        const same = isSame(name, OXC_PLUGIN);
        let oxc3: Oxc;
        if (same) {
          oxc3 = Oxc.After;
        } else if (!same && oxc === Oxc.After && isSame(name, TAILWIND_PLUGIN)) {
          oxc3 = Oxc.Before;
        } else {
          if (same) unreachable();
          oxc3 = oxc;
        }
        oxc = oxc3;
      }
      return oxc;
    }
    return configOxc;
  }

  /** True if Prettier formats the file at `path` in `scope` with a plugin that adds a language. */
  isFormattedByPlugin(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes): boolean {
    const all = cowDeref2<Pinned<Options>>(this.options).plugins.all();
    const pluginsFor = this.pluginsFor(scope, path);
    const pluginss: Lasting<Plugins[]> = pluginsFor !== null ? [pluginsFor] : [];
    let found: boolean = false;
    outer: {
      for (const part of pluginss) {
        for (const ending of part.endings.all()) {
          if (endsWith(path, ending)) {
            found = true;
            break outer;
          }
        }
      }
      for (const part of all) {
        const endings = pluginEndings(part.bytes());
        if (endings === null) continue;
        for (const ending of endings) {
          if (endsWith(path, ending)) {
            found = true;
            break outer;
          }
        }
      }
    }
    return found;
  }

  /** The path of the configuration file that applies in `scope`. */
  configFilePath(this: Pinned<Configs>, scope: Pinned<Scope>): Bytes | null {
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    return config !== null ? config.path.bytes() : null;
  }

  /**
   * True if `--no-svelte` or `svelte = false` in `[fmt]` keeps a component in `directory`, whose scope is `scope`,
   * from being formatted: it's set, and `--config-precedence` lets it win. An override can still turn it on for some
   * files.
   */
  turnsSvelteOff(this: Pinned<Configs>, scope: Pinned<Scope>, directory: Bytes): boolean {
    return this.svelteFromFlags(null) === false && !this.formatsSvelte(scope, join(directory, letters("a.svelte")).bytes());
  }

  /** True if a flag or `[fmt]` turns Svelte off for the file at `path`. */
  turnsSvelteOffFor(this: Pinned<Configs>, path: Bytes): boolean {
    return this.svelteFromFlags(path) === false;
  }

  /**
   * True if a `[fmt]` override has `svelte = false`, and nothing takes precedence over it in `directory`, whose
   * scope is `scope`.
   */
  turnsSvelteOffForSome(this: Pinned<Configs>, scope: Pinned<Scope>, directory: Bytes): boolean {
    const path = pinned(join(directory, letters("a.svelte")));
    return this.overrides.all().some(x => svelteIn(x.settings) === false) && !this.formatsSvelteWith(scope, path.bytes(), false);
  }

  /** True if `--parser svelte`, or the same in `[fmt]`, is set. */
  requestsSvelteParser(this: Pinned<Configs>): boolean {
    return cowDeref2<Pinned<Options>>(this.options)
      .format.all()
      .some(x => isText(x[0], "parser") && isText(x[1].bytes(), "svelte"));
  }

  /**
   * Returns true if Bun formats the Svelte in the file at `path` in `scope`. That's a component, or the Svelte
   * blocks in a Markdown file. `path` is `null` for text without a file name.
   *
   * `--svelte`, `--no-svelte` and `svelte` in `[fmt]` decide. So does the config: oxfmt's with `svelte`, Prettier's
   * by listing the plugin, whichever version of it is installed. If both are set, `--config-precedence` picks one,
   * as for every option. If neither is set, Svelte is formatted if no config applies.
   */
  formatsSvelte(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    return this.formatsSvelteWith(scope, path, this.svelteFromFlags(path));
  }

  /** `Configs.formatsSvelte`, given `flagsValue` as the value from the flags and `[fmt]`. */
  formatsSvelteWith(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null, flagsValue: boolean | null): boolean {
    const configPrecedence = cowDeref2<Pinned<Options>>(this.options).configPrecedence;
    let decided: boolean | null;
    switch (configPrecedence) {
      case Precedence.CliOverride:
        decided = flagsValue ?? (this.isOxfmtFor(scope) ? this.svelteFromOxfmt(scope, path) : this.listsSveltePlugin(scope, path) || null);
        break;
      case Precedence.FileOverride: {
        const x = this.isOxfmtFor(scope) ? this.svelteFromOxfmt(scope, path) : this.listsSveltePlugin(scope, path) || null;
        decided = x ?? flagsValue;
        break;
      }
      default:
        if (this.hasConfigFor(scope, path)) {
          decided = this.isOxfmtFor(scope) ? this.svelteFromOxfmt(scope, path) : this.listsSveltePlugin(scope, path) || null;
          break;
        }
        decided = flagsValue;
        break;
    }
    return decided ?? this.isNativeIn(scope);
  }

  /**
   * The value that `--svelte`, `--no-svelte` or `svelte` in `[fmt]` sets for the file at `path`. The last override
   * that matches the file and has the key takes precedence over the section.
   */
  svelteFromFlags(this: Pinned<Configs>, path: Bytes | null): boolean | null {
    let relative: Pinned<Buf> | null = null;
    let left = this.overrides.all();
    let found: [Pinned<Override>, boolean] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 0, left2.length - 1);
      const f = (it: Pinned<Override>): [Pinned<Override>, boolean] | null => {
        const svelte = svelteIn(it.settings);
        if (svelte === null) return null;
        return [it, svelte];
      };
      const it2 = f(left2[left2.length - 1]);
      if (it2 === null) continue;
      const it = it2[0];
      const start = this.bunfigBaseDirectory;
      if (path !== null) {
        if (relative === null) relative = lintPathsRelative(start.bytes(), path);
        if (it.matches(relative.bytes())) {
          found = it2;
          break;
        }
      }
    }
    const inOverride = found !== null ? found[1] : null;
    if (inOverride !== null) return inOverride;
    const bytess = cowDeref2<Pinned<Options>>(this.options).format.all();
    let bytes: [Bytes, Pinned<Buf>] | null = null;
    for (let i = bytess.length - 1; i >= 0; i--) {
      const item = bytess[i];
      if (isText(item[0], "svelte")) {
        bytes = item;
        break;
      }
    }
    return bytes !== null ? !isText(bytes[1].bytes(), "false") : null;
  }

  /** True if the config or `--plugin` lists `prettier-plugin-svelte` for the file at `path` in `scope`. */
  listsSveltePlugin(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    const pluginsFor = this.pluginsFor(scope, path);
    return (
      (pluginsFor !== null && pluginsFor.readsSvelte) ||
      cowDeref2<Pinned<Options>>(this.options)
        .plugins.all()
        .some(x => isSveltePlugin(x.bytes()))
    );
  }

  /** True if the config or `--plugin` lists `prettier-plugin-packagejson` for the file at `path` in `scope`. */
  listsPackageJsonPlugin(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean {
    const pluginsFor = this.pluginsFor(scope, path);
    return (
      (pluginsFor !== null && pluginsFor.sortsPackageJson) ||
      cowDeref2<Pinned<Options>>(this.options)
        .plugins.all()
        .some(x => isPackageJsonPlugin(x.bytes()))
    );
  }

  /** `hasYarnOrPnpmFiles` of `sort-package-json` */
  getHasYarnOrPnpmFiles(this: Pinned<Configs>): boolean {
    makeOnce(
      this.hasYarnOrPnpmFilesAt,
      0,
      () =>
        HAS_YARN_OR_PNPM_FILES_TABLE.some(x => kind(join(this.environment.cwd.bytes(), x).bytes()) !== null) ||
        kind(join(this.environment.cwd.bytes(), letters(".yarn")).bytes()) === Kind.Directory,
    );
    catchUp();
    return this.hasYarnOrPnpmFilesAt[0]!;
  }

  /**
   * The value that `svelte` in oxfmt's configuration sets for the file at `path` in `scope`. An override can turn it
   * on or off. Text without a file name isn't formatted.
   */
  svelteFromOxfmt(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): boolean | null {
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    if (!(config !== null && config.isOxfmt)) return null;
    if (path === null) return false;
    return config.inLastOverride(path, it => svelteIn(it.settings)) ?? svelteIn(config.settings);
  }

  /**
   * Returns true if Bun's own choices apply in `scope`: the run is in native mode and the directory has no Prettier
   * config. That's where TOML and Svelte get formatted and generated files get skipped.
   */
  isNativeIn(this: Pinned<Configs>, scope: Pinned<Scope>): boolean {
    if (!this.isNative()) return false;
    const result = caught(() => this.configOf(scope), ThrownFatal);
    return !(result instanceof ThrownFatal) && result === null;
  }

  /** The `parser` option for the file at `path` in `scope`, if it's set. */
  parserFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes): Bytes | null {
    if (this.maySetParser(scope)) {
      const result: Pinned<Resolved> | null = orNull(() => this.optionsFor(scope, path), ThrownFatal);
      if (result === null) return null;
      return result.options.parser;
    }
    return null;
  }

  maySetParser(this: Pinned<Configs>, scope: Pinned<Scope>): boolean {
    let some = cowDeref2<Pinned<Options>>(this.options)
      .format.all()
      .some(x => isText(x[0], "parser"));
    if (!some) {
      some = this.overrides.all().some(x => {
        return x.settings.all().some(x => isText(x[0].bytes(), "parser"));
      });
    }
    if (some) return true;
    let result: Pinned<Config> | null | undefined;
    try {
      result = this.configOf(scope);
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = undefined;
    }
    const config = result !== undefined ? result : null;
    if (config !== null) {
      let some = config.settings.all().some(x => isText(x[0].bytes(), "parser"));
      if (!some) {
        some = config.overrides.all().some(x => {
          return x.settings.all().some(x => isText(x[0].bytes(), "parser"));
        });
      }
      return some;
    }
    return false;
  }

  /** Prettier's `getOptionsForFile`: how to format the file at `path` in `scope`. */
  optionsFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes): Resolved {
    return this.optionsOf(scope, path, May.Warn);
  }

  /** Like `Configs.optionsFor`. `null` if that fails, or does what it may not. */
  soundOptionsFor(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes, may: May): Pinned<Resolved> | null {
    "use inline";
    return orNull(() => this.optionsOf(scope, path, may), ThrownFatal);
  }

  /**
   * Same for text without a file name, like `prettier --parser x < file`. `scope` is the working directory's.
   * Overrides and `.editorconfig` sections match on a name, so they don't apply.
   */
  optionsWithoutName(this: Pinned<Configs>, scope: Pinned<Scope>): Resolved {
    return this.optionsOf(scope, null, May.Warn);
  }

  optionsOf(this: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null, may: May): Resolved {
    const directory = path !== null ? dirname(path) : this.environment.cwd.bytes();
    const config = this.configOf(scope);
    const isOxfmt = this.isOxfmtFor(scope);
    const fromConfig = pinned(new Vec<[Bytes, Bytes]>());
    if (config !== null) {
      for (const setting of config.settings.all()) fromConfig.push([setting[0].bytes(), setting[1].bytes()]);
      const relative: Pinned<Buf> | null = path !== null ? lintPathsRelative(dirname(config.path.bytes()), path) : null;
      for (const override of config.overrides.all()) {
        if (!(relative !== null && override.matches(relative.bytes()))) continue;
        for (const setting of override.settings.all()) fromConfig.push([setting[0].bytes(), setting[1].bytes()]);
      }
      // oxfmt has no such option.
      if (config.isOxfmt) fromConfig.retain(it => !isText(it[0], "parser"));
    }
    const fromFiles = pinned(new Vec<[Bytes, Bytes]>());
    const useTabs = useTabsIn(fromConfig.all());
    // oxfmt doesn't support `max_line_length = off`, and Prettier doesn't support `insert_final_newline`.
    const fromEditorconfig = pinned(this.editorconfigOptions(scope, path, useTabs));
    for (const item of fromEditorconfig.all()) {
      if (
        !(isOxfmt ? !(isText(item[0], "printWidth") && isSame(item[1].bytes(), UNLIMITED_WIDTH)) : !isText(item[0], "insertFinalNewline"))
      )
        continue;
      fromFiles.push([item[0], item[1].bytes()]);
    }
    if (isOxfmt && !fromFiles.all().some(x => isText(x[0], "printWidth"))) fromFiles.push([letters("printWidth"), letters("100")]);
    fromFiles.add(fromConfig.all());
    const bytess = cowDeref2<Pinned<Options>>(this.options).format.all();
    const fromFlags = pinned(new Vec<[Bytes, Bytes]>());
    fromFlags.reserve(bytess.length);
    for (const item of bytess) fromFlags.push([item[0], item[1].bytes()]);
    if (path !== null && this.overrides.length !== 0) {
      const relative = pinned(lintPathsRelative(this.bunfigBaseDirectory.bytes(), path));
      for (const override of this.overrides.all()) {
        if (!override.matches(relative.bytes())) continue;
        for (const setting of override.settings.all()) fromFlags.push([setting[0].bytes(), setting[1].bytes()]);
      }
    }
    // Bun's `sortImports` does more than oxfmt's, so it gets its own name.
    const fromFlagsBytess = fromFlags.all();
    for (let i = 0; i < fromFlagsBytess.length; i++) {
      if (!isText(fromFlagsBytess[i][0], "sortImports")) continue;
      fromFlagsBytess[i] = [BUN_SORT_IMPORTS, fromFlagsBytess[i][1]];
    }
    // Its paths are relative to a different directory than a configuration file's.
    const bytess2 = fromFlags.all();
    for (let i = 0; i < bytess2.length; i++) {
      if (!isText(bytess2[i][0], "sortTailwindcss")) continue;
      bytess2[i] = [BUN_SORT_TAILWINDCSS, bytess2[i][1]];
    }
    const bytess3 = fromFlags.all();
    const configPrecedence = cowDeref2<Pinned<Options>>(this.options).configPrecedence;
    let bytess4: Pinned<Vec<[Bytes, Bytes]>>;
    switch (configPrecedence) {
      case Precedence.CliOverride: {
        const bytess = fromFiles.all();
        const vec = pinned(new Vec<[Bytes, Bytes]>());
        vec.add(bytess);
        vec.add(bytess3);
        bytess4 = vec;
        break;
      }
      case Precedence.FileOverride: {
        const bytess = fromFiles.all();
        const vec = pinned(new Vec<[Bytes, Bytes]>());
        vec.add(bytess3);
        vec.add(bytess);
        bytess4 = vec;
        break;
      }
      default:
        if (this.hasConfigFor(scope, path)) {
          bytess4 = fromFiles;
          break;
        }
        bytess4 = vecOf(bytess3.slice());
        break;
    }
    const all = bytess4;
    // Prettier validates the flags first, even one that a file overrides.
    const bytess5 = cowDeref2<Pinned<Options>>(this.options).format.all();
    if (!isOxfmt) {
      let found: Pinned<Buf> | null = null;
      for (const item of bytess5) {
        const buf = notAnInteger(item[0], item[1].bytes(), true);
        if (buf !== null) {
          found = buf;
          break;
        }
      }
      const widthError = found;
      if (widthError !== null) throw new ThrownFatal(widthError);
    }
    if (isOxfmt) {
      checkWidths(name => {
        const bytess = all.all();
        let found: [Bytes, Bytes] | null = null;
        for (let i = bytess.length - 1; i >= 0; i--) {
          const item = bytess[i];
          if (isSame(item[0], name)) {
            found = item;
            break;
          }
        }
        return found !== null ? found[1] : null;
      });
    }
    const resolved = pinned(Resolved.default());
    const sort = pinned(Settings.default());
    resolved.options.set(letters("filepath"), path ?? NOTHING);
    resolved.options.formatJavascript = formatBlock;
    resolved.options.parseJavascript = parseJavascript;
    resolved.options.parseParts = parseParts;
    resolved.options.embeddedHtml = true;
    resolved.options.toml = this.isNativeIn(scope);
    const next = this.formatsSvelte(scope, path);
    resolved.options.svelte = resolved.options.svelte.withIsOn(next);
    if (isOxfmt) {
      resolved.options.set(letters("flavor"), letters("oxfmt"));
      // oxfmt sorts `package.json` keys unless told not to.
      resolved.options.set(letters("sortPackageJson"), letters("true"));
    }
    let sortImports: Pinned<Buf> | null = null as Pinned<Buf> | null;
    let sortTailwindcss: Pinned<Buf> | null = null as Pinned<Buf> | null;
    let setsPackageJsonSorting: boolean = false;
    // True if the last value read came from a flag or `[fmt]`.
    let isTailwindcssFromBun: boolean = false;
    // Prettier knows the options of the plugins it loaded.
    const knowsAllOptions = !isOxfmt && !this.listsUnknownPlugins(scope, path);
    const listsSveltePlugin = this.listsSveltePlugin(scope, path);
    // Prettier validates a plugin's options for every file.
    let packageJson: Pinned<Plugin> | null = !isOxfmt && this.listsPackageJsonPlugin(scope, path) ? Plugin.default() : null;
    const unknown_ = pinned(new Vec<[Bytes, Bytes]>());
    // The `sortTailwindcss` value built from the plugin's options.
    const pluginEntries: Pinned<Vec<[Pinned<Buf>, Json]>> | null =
      !isOxfmt && this.listsTailwindPlugin(scope, path) ? new Vec<[Pinned<Buf>, Json]>() : null;
    const allBytess = all.all();
    for (const [name, value] of allBytess) {
      if (pluginEntries !== null) {
        const entry = pluginOption(name, value);
        if (entry !== null) {
          let buf: [Pinned<Buf>, Json];
          try {
            const result = entry;
            if (result instanceof ThrownVecU8) throw result;
            buf = result;
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            throw new ThrownFatal(e.error);
          }
          const entry2 = buf;
          pluginEntries.retain(it => !isSame(it[0].bytes(), entry2[0].bytes()));
          pluginEntries.push(entry2);
          continue;
        }
      }
      if (isText(name, "bun.sortImports")) {
        sort.set(name, value);
      } else if (isOxfmt && endsWithText(name, "ortImports")) {
        // An oxfmt override only changes the keys it sets. `experimentalSortImports` is the old name.
        let merged: Pinned<Buf>;
        if (sortImports !== null) {
          const before = sortImports.bytes();
          merged = mergedObjects(before, value);
        } else {
          merged = Buf.of(value);
        }
        sort.set(letters("sortImports"), merged.bytes());
        sortImports = merged;
      } else if (!sort.set(name, value)) {
        if (isText(name, "insertFinalNewline")) {
          // oxfmt-only options are also valid under a Prettier config when a flag or `[fmt]` sets them.
          const name2 = isText(name, "sortTailwindcss") ? BUN_SORT_TAILWINDCSS : name;
          if (isOxfmt || fromFlags.all().some(x => isSame(x[0], name2))) {
            resolved.omitsFinalNewline = isText(value, "false");
            continue;
          }
        }
        done5: {
          if (isText(name, "sortPackageJson") || isText(name, "sortPackageJson.sortScripts")) {
            const name2 = isText(name, "sortTailwindcss") ? BUN_SORT_TAILWINDCSS : name;
            if (isOxfmt || fromFlags.all().some(x => isSame(x[0], name2))) {
              resolved.options.set(name, value);
              setsPackageJsonSorting = true;
              break done5;
            }
          }
          if (isText(name, "packageSortOrder") && packageJson !== null) {
            let bufs: Pinned<Vec<Pinned<Buf>>>;
            try {
              bufs = packageSortOrder(value);
            } catch (e) {
              if (!(e instanceof ThrownVecU8)) throw e;
              throw new ThrownFatal(e.error);
            }
            packageJson = new Plugin(bufs.moved(), false);
          } else if (isText(name, "experimentalSortPackageJson") && isOxfmt) {
            resolved.options.set(letters("sortPackageJson"), value);
          } else if (
            (isText(name, "svelteSortOrder") ||
              isText(name, "svelteAllowShorthand") ||
              isText(name, "svelteIndentScriptAndStyle") ||
              isText(name, "svelte.sortOrder") ||
              isText(name, "svelte.allowShorthand") ||
              isText(name, "svelte.indentScriptAndStyle")) &&
            resolved.options.svelte.isOn
          ) {
            if (resolved.options.set(name, value) instanceof ThrownInvalidOption) {
              throw new ThrownFatal(concat(letters("Invalid "), name, letters(" value: "), value, letters(".")));
            }
          } else if (!(
            (isText(name, "svelteSortOrder") ||
              isText(name, "svelteAllowShorthand") ||
              isText(name, "svelteIndentScriptAndStyle") ||
              isText(name, "svelte5CompilerPath")) &&
            listsSveltePlugin
          )) {
            let holds: boolean = isText(name, "svelte") || startsWithText(name, "svelte.");
            if (holds) {
              const name2 = isText(name, "sortTailwindcss") ? BUN_SORT_TAILWINDCSS : name;
              holds = isOxfmt || fromFlags.all().some(x => isSame(x[0], name2));
            }
            if (!holds) {
              if (isText(name, "jsdoc") || startsWithText(name, "jsdoc.")) {
                // The plugin's remaining option, and all of its options where Svelte is off, are accepted and ignored.
                // `Configs.formatsSvelte` already handled it.
                if (resolved.options.set(name, value) instanceof ThrownInvalidOption) {
                  throw new ThrownFatal(concat(letters("Invalid "), name, letters(" value: "), value, letters(".")));
                }
              } else {
                let same = isSame(name, BUN_SORT_TAILWINDCSS);
                if (!same) {
                  let tailwind = isTailwind(name);
                  if (tailwind) {
                    const name2 = isText(name, "sortTailwindcss") ? BUN_SORT_TAILWINDCSS : name;
                    tailwind = isOxfmt || fromFlags.all().some(x => isSame(x[0], name2));
                  }
                  same = tailwind;
                }
                if (same) {
                  // An override only changes the keys it sets.
                  const wasFromBun: boolean = isTailwindcssFromBun;
                  isTailwindcssFromBun = isSame(name, BUN_SORT_TAILWINDCSS);
                  const before = sortTailwindcss;
                  if (before !== null && wasFromBun !== isTailwindcssFromBun) {
                    const setBy: SetBy =
                      config !== null && config.isOxfmt && !wasFromBun
                        ? { kind: SetByKind.Oxfmt, value: dirname(config.path.bytes()) }
                        : { kind: SetByKind.Bun, value: this.bunfigBaseDirectory.bytes() };
                    sortTailwindcss = mergedObjects(withAbsolutePaths(before.bytes(), setBy).bytes(), value);
                  } else if (before !== null) {
                    sortTailwindcss = mergedObjects(before.bytes(), value);
                  } else {
                    sortTailwindcss = Buf.of(value);
                  }
                } else if (isTailwind(name) && !isText(value, "false")) {
                  if (may < May.Warn) throw new ThrownFatal(new Buf());
                  resolved.hasUnsupportedOption = true;
                  const unsupported = this.unsupportedOptions.lock();
                  try {
                    if (!unsupported.unsynchronizedValue.all().some(x => isSame(x.bytes(), name)))
                      unsupported.unsynchronizedValue.push(Buf.of(name));
                  } finally {
                    unsupported.drop();
                  }
                } else {
                  if (OPTIONS.some(other => isSame(other, name)) && resolved.options.set(name, value) instanceof ThrownInvalidOption) {
                    const widthError = notAnInteger(name, value, false);
                    throw new ThrownFatal(
                      widthError !== null && !isOxfmt
                        ? widthError
                        : concat(letters("Invalid "), name, letters(" value: "), value, letters(".")),
                    );
                  }
                  if (
                    knowsAllOptions &&
                    !OPTIONS.some(other => isSame(other, name)) &&
                    !(
                      isSame(name, OTHER_KEYS[0]) ||
                      isSame(name, OTHER_KEYS[1]) ||
                      isSame(name, OTHER_KEYS[2]) ||
                      isSame(name, OTHER_KEYS[3])
                    )
                  )
                    unknown_.push([name, value]);
                }
              }
            }
          }
        }
      }
    }
    // `svelte = false` skips the files with any config, even one that sets the `parser` the plugin's README
    // recommends.
    const parser = resolved.options.parser;
    if (parser !== null && isText(parser, "svelte") && !resolved.options.svelte.isOn && this.svelteFromFlags(path) === false)
      resolved.options.parser = null as Bytes | null;
    if (!isOxfmt && resolved.options.parser === null) {
      const parser = path !== null ? parserByInterpreter(path) : null;
      if (parser !== null) resolved.options.set(letters("parser"), parser);
    }
    for (const name of cowDeref2<Pinned<Options>>(this.options).plugins.all()) sort.addPlugin(name.bytes());
    const sortBytess = sort.entries.all();
    const bytess6 = unknown_.all();
    for (const item of sortBytess) {
      const name = item[0];
      if (
        !!(startsWithText(name, "importOrder")
          ? sort.listsPlugin(SORT_IMPORTS)
          : startsWithText(name, "organizeImports")
            ? sort.listsPlugin(ORGANIZE_IMPORTS)
            : true)
      )
        continue;
      const [name2, text] = item;
      if (may < May.Warn) throw new ThrownFatal(new Buf());
      const isJson = startsWithText(name2, "tailwind");
      const it = parse(text);
      const json = it !== null ? (isJson || it.kind !== JsonKind.String ? it : null) : null;
      const displayValue = pinned(new Buf());
      writeAsShown(displayValue, json !== null ? json : { kind: JsonKind.String, value: pinned(Buf.of(text)) });
      this.warn([letters("Ignored unknown option { "), name2, letters(": "), displayValue.bytes(), letters(" }.")]);
    }
    for (const [name, value] of bytess6) {
      if (may < May.Warn) throw new ThrownFatal(new Buf());
      // Strings have no quotes here, so a value is treated as JSON if it parses as something other than a string.
      const isJson = startsWithText(name, "tailwind");
      const it = parse(value);
      const json = it !== null ? (isJson || it.kind !== JsonKind.String ? it : null) : null;
      const displayValue = pinned(new Buf());
      writeAsShown(displayValue, json !== null ? json : { kind: JsonKind.String, value: pinned(Buf.of(value)) });
      this.warn([letters("Ignored unknown option { "), name, letters(": "), displayValue.bytes(), letters(" }.")]);
    }
    if (sort.organizesImports()) {
      if (may < May.ReadFiles) throw new ThrownFatal(new Buf());
      const tsconfigOf = this.tsconfigOf(directory).all();
      for (const [name, value] of tsconfigOf) sort.set(name.bytes(), value.bytes());
    }
    resolved.options.sortImports = this.withSortImports(sort);
    // A flag or `[fmt]` overrides the plugin.
    if (packageJson !== null && !setsPackageJsonSorting && path !== null && isText(basename(path), "package.json")) {
      if (may < May.ReadFiles) throw new ThrownFatal(new Buf());
      packageJson.hasYarnOrPnpmFiles = this.getHasYarnOrPnpmFiles();
      resolved.options.sortPackageJson = new SortPackageJson(false, packageJson);
    }
    // A flag or `[fmt]` overrides the plugin.
    let value: Pinned<Buf>;
    let setBy: SetBy;
    if (sortTailwindcss !== null) {
      value = sortTailwindcss;
      setBy =
        config !== null && config.isOxfmt && !isTailwindcssFromBun
          ? { kind: SetByKind.Oxfmt, value: dirname(config.path.bytes()) }
          : { kind: SetByKind.Bun, value: this.bunfigBaseDirectory.bytes() };
    } else if (sortTailwindcss === null && pluginEntries !== null) {
      const warning = pluginWarning(pluginEntries.all());
      if (warning !== null) {
        if (may < May.Warn) throw new ThrownFatal(new Buf());
        this.warn([warning.bytes()]);
      }
      const out = pinned(new Buf());
      writeJson(out, { kind: JsonKind.Object, value: pluginEntries });
      // The config found by lookup, not the file passed with `--config`.
      const config = scope.config;
      const found = config !== null ? dirname(config.path.bytes()) : null;
      value = out;
      setBy = { kind: SetByKind.Plugin, value: found ?? this.environment.cwd.bytes() };
    } else {
      value = Buf.ofText("false");
      setBy = { kind: SetByKind.Bun, value: this.bunfigBaseDirectory.bytes() };
    }
    if (!isText(value.bytes(), "false")) {
      const tailwind = forFile(this.classes, value.bytes(), [setBy, directory]);
      if (tailwind !== null) {
        const parser = resolved.options.parser;
        tailwind.oxc = this.oxcFor(scope, path, parser !== null ? parser : null);
        resolved.options.tailwind = tailwind as Pinned<Tailwind> | null;
      }
    }
    return resolved.moved();
  }

  /** The JSX settings from the `tsconfig.json` nearest to `directory`, as import-sorting settings. */
  tsconfigOf(this: Pinned<Configs>, directory: Bytes): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> {
    const made = this.tsconfigs.lock();
    try {
      const known = made.unsynchronizedValue.lookUpBytes(directory);
      if (known !== undefined) {
        return known;
      }
    } finally {
      made.drop();
    }
    let next: Bytes | null = directory;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let nearest: Pinned<Buf> | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      const join2 = pinned(join(item, letters("tsconfig.json")));
      if (isFile(join2.bytes())) {
        nearest = join2;
        break;
      }
    }
    const settings = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    if (nearest !== null) readTsconfig(nearest.bytes(), settings);
    using made2 = this.tsconfigs.lock();
    made2.unsynchronizedValue.insert(Buf.of(directory), settings);
    return settings;
  }

  withSortImports(this: Pinned<Configs>, settings: Pinned<Settings>): Pinned<SortImports> | null {
    const isSet = this.firstSortImportsAt[0] !== null;
    catchUp();
    if (isSet) {
      const first = this.firstSortImportsAt[0]![0];
      const compiled = this.firstSortImportsAt[0]![1];
      if (first.equals(settings)) return compiled;
    }
    using known = this.sortImports.lock();
    const all = known.unsynchronizedValue.all();
    let found: [Pinned<Settings>, Pinned<SortImports> | null] | null = null;
    for (const item of all) {
      if (item[0].equals(settings)) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const compiled = found[1];
      return compiled;
    }
    let compiled: Pinned<SortImports> | null;
    try {
      compiled = settings.compile();
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownFatal(e.error);
    }
    if (this.firstSortImportsAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.firstSortImportsAt, 0));
      try {
        if (this.firstSortImportsAt[0] === null) {
          this.firstSortImportsAt[0] = null;
          this.firstSortImportsAt[0] = [pinned(settings.clone()), compiled];
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    known.unsynchronizedValue.push([settings, compiled]);
    return compiled;
  }
}
