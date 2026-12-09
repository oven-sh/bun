"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripSuffix, trimAsciiStart, zeros } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiBlank,
  isAsciiUpper,
  isSame,
  isText,
  kept,
  lower,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, unreachable } from "../../../../rust/core.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Records, recordsOf, recordsOver } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { Relaxed, ch, int, letters, subarray, u64 } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfAny, split } from "../../../bun-core/string/immutable.ts";
import { applyPermutationInPlace2, sortSlice_VecU8 } from "../../../collections/index-sort.ts";
import { OfBuf, OfBytes4 } from "../../../common/manuals.ts";
import { ThrownFatal } from "../../../common/records.ts";
import { SystemErrno } from "../../../errno/linux-errno.ts";
import {
  Parser as FormatCssParser,
  parserForPath as formatCssParserForPath,
  parserFromName as formatCssParserFromName,
} from "../../../format/css/index.ts";
import { isGraphqlPath } from "../../../format/graphql/index.ts";
import { isHandlebarsPath } from "../../../format/handlebars/index.ts";
import {
  type Parser as FormatHtmlParser,
  ParserKind,
  parserForPath as formatHtmlParserForPath,
  parserFromName as formatHtmlParserFromName,
} from "../../../format/html/index.ts";
import {
  Parser as FormatJsonParser,
  parserForPath as formatJsonParserForPath,
  parserFromName as jsonParserFromName,
} from "../../../format/json/index.ts";
import { isMarkdownPath, isMdxPath } from "../../../format/markdown/index.ts";
import { type FormatOptions, flavorIsOxfmt } from "../../../format/options.ts";
import { isYamlPath } from "../../../format/yaml/index.ts";
import type { Pattern } from "../../../glob/pattern.ts";
import { globParent } from "../../../glob/scan.ts";
import type { Options } from "./cli.ts";
import { type Configs, Flavor, type Scope, oxcGlob, prettierGlob } from "./config.ts";
import type { Done, Problem } from "./index.ts";
import {
  Kind,
  LinkKind,
  type Listing,
  describe,
  isFile,
  kind as driverFsKind,
  list,
  lstat,
  namedPipesRead,
  read,
  readStart,
  stat,
} from "../fs.ts";
import {
  GitIgnores,
  type Ignores,
  OXC_OPTIONS,
  excludesAbove,
  isDirectoryIgnoredAnywhere,
  isFileIgnoredAnywhere,
  isIgnored,
  isIgnoredInSearch,
  isRoot,
  rootOfExcludeFile,
  withExcludes,
  withRules,
  withText,
} from "../gitignore.ts";
import { walkAndWork_FilesDirectoryFilesTarget } from "../index.ts";
import { ThrownVecU8AndSysErrorError } from "../records.ts";
import type { Pool } from "../run.ts";
import { Picomatch } from "../../glob.ts";
import { IgnoreRules } from "../../ignore.ts";
import { globError } from "../../linter/config/shape.ts";
import {
  basename,
  dirname,
  fromNative,
  isAbsolute as pathsIsAbsolute,
  isExternal,
  join,
  relative as lintPathsRelative,
  resolve,
} from "../../paths.ts";
import "../../../model/rustc-hash.ts";
import { type HashMap, hashMapHashMapVecU8GitIgnoresFxBuildHasherDefault_Default } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { exists } from "../../../sys/index.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { hash } from "../../../wyhash/index.ts";

const EXPLICITLY_SPECIFIED_FILE: Bytes = letters("Explicitly specified file was ignored due to negative glob patterns");

const IJKLMNOPQ_RS_TUVWXYZ: Bytes = letters(
  "IJKLMNOPQ\u0001\u0002RS\u0003TUVWXYZ[\\]^_`abcde\u0004\n\u000e\u001a$\u001b\u0019\r\u000f\u0010\u0016\u001e\u0007\u0006\f\u0017%&'()*+,-.\t\b\u001f !\u000b\u0015/0123456789:;<=>?@ABCDEFGH\u0011\u0018\u0012\u001d\u0005\u001c/0123456789:;<=>?@ABCDEFGH\u0013\"\u0014#fghijklmnopqrstuvwxyz{|}~\x7f\x80\x81\x82\x83\x84\x85\x86\x87\x88\x89\x8a\x8b\x8c\x8d\x8e\x8f\x90\x91\x92\x93\x94\x95\x96\x97\x98\x99\x9a\x9b\x9c\x9d\x9e\x9f\xa0\xa1\xa2\xa3\xa4\xa5\xa6\xa7\xa8\xa9\xaa\xab\xac\xad\xae\xaf\xb0\xb1\xb2\xb3\xb4\xb5\xb6\xb7\xb8\xb9\xba\xbb\xbc\xbd\xbe\xbf\xc0\xc1\xc2\xc3\xc4\xc5\xc6\xc7\xc8\xc9\xca\xcb\xcc\xcd\xce\xcf\xd0\xd1\xd2\xd3\xd4\xd5\xd6\xd7\xd8\xd9\xda\xdb\xdc\xdd\xde\xdf\xe0\xe1\xe2\xe3\xe4\xe5\xe6",
);

const IS_GENERATED_TABLE: Lasting<Bytes[]> = [letters(".min.js"), letters(".min.mjs"), letters(".min.cjs"), letters(".min.css")];

/**
 * Each byte's weight in `a.localeCompare(b)`: punctuation, then digits, then letters regardless of case, then all
 * others. Always above zero.
 */
const WEIGHTS: Bytes = kept(IJKLMNOPQ_RS_TUVWXYZ);

const WEIGHTS_AT_HAND: Inline<Bytes, 256> = WEIGHTS.slice();

/** A file to format. */
export class Target implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    /** Size in bytes when it was found. */
    public size: u64,
    public scope: Pinned<Scope>,
    /** True if it was found in a directory passed as an argument, so it's silently skipped if it has no parser. */
    public ignoresUnknown: boolean,
    /**
     * True if it was passed as an argument itself, so its parent directories haven't been checked against the ignore
     * rules yet.
     */
    public isNamed: boolean,
    /** `Some` if the file has hard links. The other links can be targets too. */
    public linked: [u64, u64] | null,
    /** The result, if it was formatted [`Meanwhile`]. */
    public done: Gc<Ref<[Done, Pinned<Vec<Problem>>]>> | null,
    /** Of what was read [`Meanwhile`], before the search had ended. */
    public hashOfText: u64 | null,
  ) {}

  moved(): Target {
    return new Target(this.path.moved(), this.size, this.scope, this.ignoresUnknown, this.isNamed, this.linked, this.done, this.hashOfText);
  }

  become(this: Pinned<Target>, other: Target): void {
    this.path.become(other.path);
    this.size = other.size;
    this.scope = other.scope;
    this.ignoresUnknown = other.ignoresUnknown;
    this.isNamed = other.isNamed;
    this.linked = other.linked;
    this.done = other.done;
    this.hashOfText = other.hashOfText;
  }
}

/** When to look at a file that a search has found. */
export const enum When {
  Now,
  AfterSearch,
  Never,
}

/** Formats files before the search for them has ended. */
export class Meanwhile implements Value {
  readonly hasLeftOutFilesAt: Inline<Lasting<boolean[]>, 1>;

  get hasLeftOutFiles(): boolean {
    return this.hasLeftOutFilesAt[0];
  }

  set hasLeftOutFiles(x: boolean) {
    this.hasLeftOutFilesAt[0] = x;
  }

  readonly unchangedAt: Inline<Lasting<usize[]>, 1>;

  get unchanged(): usize {
    return this.unchangedAt[0];
  }

  set unchanged(x: usize) {
    this.unchangedAt[0] = x;
  }

  constructor(
    readonly when: (a: Pinned<Target>) => When,
    /**
     * Called once on each thread. What it returns is called with a file, and with whether the search has succeeded.
     * That returns false if nothing is left to do or to say about the file.
     */
    readonly start: () => (a: Pinned<Target>, b: boolean) => boolean,
    /** True if a file was found that isn't among the results of the search. */
    hasLeftOutFiles: boolean,
    /** The number of files for which that has returned false. */
    unchanged: usize,
  ) {
    this.hasLeftOutFilesAt = [hasLeftOutFiles];
    this.unchangedAt = [unchanged];
  }

  static hasFoundFiles(meanwhile: Pinned<Meanwhile> | null): boolean {
    return meanwhile !== null && meanwhile.hasLeftOutFilesAt[0];
  }
}

/** The expansion of the arguments, in the order Prettier processes them. */
export const enum ExpandedKind {
  File,
  /** An error message for the user. The exit code is 2. */
  Error,
}
export type Expanded =
  { readonly kind: ExpandedKind.File; readonly value: Pinned<Target> } | { readonly kind: ExpandedKind.Error; readonly value: Pinned<Buf> };

/** How well a file's language is supported, judging by its name. */
export const enum Language {
  /** The formatter supports it. See [`Kind`]. */
  Supported,
  /** Prettier formats it, but this formatter doesn't. */
  Other,
  /** Prettier has no parser for it either. */
  Unknown,
}

/** oxfmt's `EXCLUDE_FILENAMES`: files that a tool generated, which are never formatted. */
function isExcludedByOxfmt(path: Bytes): boolean {
  const pathBasename = basename(path);
  if (
    isText(pathBasename, "package-lock.json") ||
    isText(pathBasename, "pnpm-lock.yaml") ||
    isText(pathBasename, "yarn.lock") ||
    isText(pathBasename, "MODULE.bazel.lock") ||
    isText(pathBasename, "bun.lock") ||
    isText(pathBasename, "deno.lock") ||
    isText(pathBasename, "composer.lock") ||
    isText(pathBasename, "Package.resolved") ||
    isText(pathBasename, "Pipfile.lock") ||
    isText(pathBasename, "flake.lock") ||
    isText(pathBasename, "mcmod.info") ||
    isText(pathBasename, "Cargo.lock") ||
    isText(pathBasename, "Gopkg.lock") ||
    isText(pathBasename, "pdm.lock") ||
    isText(pathBasename, "poetry.lock") ||
    isText(pathBasename, "uv.lock")
  )
    return true;
  return false;
}

/** Returns true for minified code and for lock files, which are generated by tools and shouldn't be reformatted. */
export function isGenerated(path: Bytes): boolean {
  "use inline";
  const name = basename(path);
  return (
    isExcludedByOxfmt(path) ||
    isText(name, "npm-shrinkwrap.json") ||
    isText(name, "glide.lock") ||
    isText(name, "pixi.lock") ||
    IS_GENERATED_TABLE.some(x => endsWith(name, x))
  );
}

/** A language the formatter supports. */
export const enum FilesKindKind {
  /** JavaScript or TypeScript. */
  Script,
  Json,
  Css,
  Yaml,
  Markdown,
  Mdx,
  GraphQl,
  Handlebars,
  /** Only with an oxfmt config or in native mode. Prettier doesn't format TOML. */
  Toml,
  /** HTML, Vue, Angular templates, Lightning Web Components, MJML. */
  Html,
  /** See [`Configs::formats_svelte`]. */
  Svelte,
}
export type FilesKind =
  | { readonly kind: FilesKindKind.Script }
  | { readonly kind: FilesKindKind.Json; readonly value: FormatJsonParser }
  | { readonly kind: FilesKindKind.Css; readonly value: FormatCssParser }
  | { readonly kind: FilesKindKind.Yaml }
  | { readonly kind: FilesKindKind.Markdown }
  | { readonly kind: FilesKindKind.Mdx }
  | { readonly kind: FilesKindKind.GraphQl }
  | { readonly kind: FilesKindKind.Handlebars }
  | { readonly kind: FilesKindKind.Toml }
  | { readonly kind: FilesKindKind.Html; readonly value: FormatHtmlParser }
  | { readonly kind: FilesKindKind.Svelte };

/**
 * The language that Prettier's parser of that name handles. `None` if Prettier has no such parser, so it's a
 * plugin's or a mistake.
 */
export function kindFromParser(parser: Bytes): FilesKind | null {
  // From `prettier-plugin-svelte`. `Configs::formats_svelte` decides whether this formatter handles the file.
  const name = jsonParserFromName(parser);
  let kind: FilesKind | null;
  if (name !== null) {
    kind = { kind: FilesKindKind.Json, value: name };
  } else {
    const name = formatCssParserFromName(parser);
    kind = name !== null ? { kind: FilesKindKind.Css, value: name } : null;
  }
  let kind2: FilesKind | null;
  if (kind !== null) {
    kind2 = kind;
  } else {
    const name = formatHtmlParserFromName(parser);
    kind2 = name !== null ? { kind: FilesKindKind.Html, value: name } : null;
  }
  return (
    kind2 ??
    (isText(parser, "yaml")
      ? { kind: FilesKindKind.Yaml }
      : isText(parser, "markdown") || isText(parser, "remark")
        ? { kind: FilesKindKind.Markdown }
        : isText(parser, "mdx")
          ? { kind: FilesKindKind.Mdx }
          : isText(parser, "graphql")
            ? { kind: FilesKindKind.GraphQl }
            : isText(parser, "glimmer")
              ? { kind: FilesKindKind.Handlebars }
              : isText(parser, "svelte")
                ? { kind: FilesKindKind.Svelte }
                : isText(parser, "babel") ||
                    isText(parser, "babel-flow") ||
                    isText(parser, "babel-ts") ||
                    isText(parser, "flow") ||
                    isText(parser, "typescript") ||
                    isText(parser, "acorn") ||
                    isText(parser, "espree") ||
                    isText(parser, "meriyah") ||
                    isText(parser, "oxc") ||
                    isText(parser, "oxc-ts")
                  ? { kind: FilesKindKind.Script }
                  : null)
  );
}

/** The kind of the file at `path`, given its `options`. */
export function kindWithOptions(path: Bytes, options: Pinned<FormatOptions>): FilesKind | null {
  // An oxfmt configuration file can't set `parser`, but oxfmt's tests do.
  if (!flavorIsOxfmt(options.flavor) || options.parser !== null) {
    const kind =
      kindOf(path, options.parser) ?? (options.toml && options.parser === null && isToml(path) ? { kind: FilesKindKind.Toml } : null);
    return (
      kind ?? (options.svelte.isOn && options.parser === null && endsWithText(path, ".svelte") ? { kind: FilesKindKind.Svelte } : null)
    );
  }
  return classifyForOxfmt(path) ?? (options.svelte.isOn && isSvelteForOxfmt(path) ? { kind: FilesKindKind.Svelte } : null);
}

/** The kind of the file at `path`. `parser` is Prettier's option of that name, which decides if it's set. */
function kindOf(path: Bytes, parser: Bytes | null): FilesKind | null {
  if (parser !== null) return kindFromParser(parser);
  // Prettier's `getLanguageByFileName` compares the lowercased name.
  const pathName = basename(path);
  let lowered: Pinned<Buf>;
  let name: Bytes;
  if (pathName.some(x => isAsciiUpper(x))) {
    lowered = mappedBytes(pathName, lower);
    name = lowered.bytes();
  } else {
    name = pathName;
  }
  const lastIndex = immutableLastIndexOfChar(name, ch("."));
  const extension = lastIndex !== null ? cut(name, lastIndex + 1) : NOTHING;
  if (
    isText(extension, "js") ||
    isText(extension, "mjs") ||
    isText(extension, "cjs") ||
    isText(extension, "jsx") ||
    isText(extension, "ts") ||
    isText(extension, "mts") ||
    isText(extension, "cts") ||
    isText(extension, "tsx") ||
    endsWithText(name, ".js.flow") ||
    isText(extension, "wxs") ||
    isOtherJavascriptName(name, extension) ||
    isText(name, "jakefile")
  ) {
    return { kind: FilesKindKind.Script };
  }
  // None of them looks at the directory part.
  const nameParserForPath = formatJsonParserForPath(name);
  let kind: FilesKind | null;
  if (nameParserForPath !== null) {
    kind = { kind: FilesKindKind.Json, value: nameParserForPath };
  } else {
    const parser = formatCssParserForPath(name);
    kind = parser !== null ? { kind: FilesKindKind.Css, value: parser } : null;
  }
  const kind2: FilesKind | null = kind ?? (isYamlPath(name) ? { kind: FilesKindKind.Yaml } : null);
  const kind3: FilesKind | null = kind2 ?? (isMarkdownPath(name) ? { kind: FilesKindKind.Markdown } : null);
  const kind4: FilesKind | null = kind3 ?? (isMdxPath(name) ? { kind: FilesKindKind.Mdx } : null);
  const kind5: FilesKind | null = kind4 ?? (isGraphqlPath(name) ? { kind: FilesKindKind.GraphQl } : null);
  const kind6: FilesKind | null = kind5 ?? (isHandlebarsPath(name) ? { kind: FilesKindKind.Handlebars } : null);
  if (kind6 !== null) {
    return kind6;
  }
  const parserForPath2 = formatHtmlParserForPath(name);
  return parserForPath2 !== null ? { kind: FilesKindKind.Html, value: parserForPath2 } : null;
}

/** Other names that Prettier and oxfmt treat as JavaScript, which they take from GitHub's linguist. */
function isOtherJavascriptName(name: Bytes, extension: Bytes): boolean {
  return (
    isText(extension, "_js") ||
    isText(extension, "bones") ||
    isText(extension, "es") ||
    isText(extension, "es6") ||
    isText(extension, "gs") ||
    isText(extension, "jake") ||
    isText(extension, "javascript") ||
    isText(extension, "jsb") ||
    isText(extension, "jscad") ||
    isText(extension, "jsfl") ||
    isText(extension, "jslib") ||
    isText(extension, "jsm") ||
    isText(extension, "jspre") ||
    isText(extension, "jss") ||
    isText(extension, "njs") ||
    isText(extension, "pac") ||
    isText(extension, "sjs") ||
    isText(extension, "ssjs") ||
    isText(extension, "xsjs") ||
    isText(extension, "xsjslib") ||
    isText(name, "Jakefile") ||
    isText(name, "start.frag") ||
    isText(name, "end.frag") ||
    endsWithText(name, ".start.frag") ||
    endsWithText(name, ".end.frag")
  );
}

/** Returns true for the file names oxfmt treats as TOML. */
export function isToml(path: Bytes): boolean {
  "use inline";
  const name = basename(path);
  const rest = stripSuffix(name, ".toml");
  return (
    (rest !== null && rest.length !== 0) ||
    isText(name, "Pipfile") ||
    isText(name, "Cargo.toml.orig") ||
    endsWithText(name, ".toml.example")
  );
}

/** oxfmt's `classify_file_kind`. Unlike Prettier, it's case-sensitive. */
function classifyForOxfmt(path: Bytes): FilesKind | null {
  const name = basename(path);
  // `Path::extension`: a name whose only dot is at the start has no extension.
  const dot = immutableLastIndexOfChar(name, ch("."));
  const extension = dot === null || (dot !== null && dot === 0) ? NOTHING : cut(name, dot + 1);
  const isScript =
    isText(extension, "js") ||
    isText(extension, "mjs") ||
    isText(extension, "cjs") ||
    isText(extension, "jsx") ||
    isText(extension, "ts") ||
    isText(extension, "mts") ||
    isText(extension, "cts") ||
    isText(extension, "tsx");
  if (!isScript && isExcludedByOxfmt(path)) return null;
  if (isScript || isOtherJavascriptName(name, extension)) {
    return { kind: FilesKindKind.Script };
  }
  if (isToml(path)) {
    return { kind: FilesKindKind.Toml };
  }
  const byName: FilesKind | null =
    isText(name, "package.json") || isText(name, "composer.json")
      ? { kind: FilesKindKind.Json, value: FormatJsonParser.JsonStringify }
      : isText(name, ".all-contributorsrc") ||
          isText(name, ".arcconfig") ||
          isText(name, ".auto-changelog") ||
          isText(name, ".c8rc") ||
          isText(name, ".htmlhintrc") ||
          isText(name, ".imgbotconfig") ||
          isText(name, ".nycrc") ||
          isText(name, ".tern-config") ||
          isText(name, ".tern-project") ||
          isText(name, ".watchmanconfig") ||
          isText(name, ".babelrc") ||
          isText(name, ".jscsrc") ||
          isText(name, ".jshintrc") ||
          isText(name, ".jslintrc") ||
          isText(name, ".swcrc")
        ? { kind: FilesKindKind.Json, value: FormatJsonParser.Json }
        : isText(name, ".prettierrc") ||
            isText(name, ".stylelintrc") ||
            isText(name, ".lintstagedrc") ||
            isText(name, ".clang-format") ||
            isText(name, ".clang-tidy") ||
            isText(name, ".clangd") ||
            isText(name, ".gemrc") ||
            isText(name, "CITATION.cff") ||
            isText(name, "glide.lock") ||
            isText(name, "pixi.lock")
          ? { kind: FilesKindKind.Yaml }
          : isText(name, "contents.lr") || isText(name, "README")
            ? { kind: FilesKindKind.Markdown }
            : null;
  if (isText(extension, "mdx")) {
    // oxfmt passes MDX to its bundled Prettier.
    return { kind: FilesKindKind.Mdx };
  }
  let kind: FilesKind | null;
  if (byName !== null) {
    kind = byName;
  } else {
    const all: Lasting<[Bytes, FilesKind][]> = [
      [letters(".json.example"), { kind: FilesKindKind.Json, value: FormatJsonParser.Json }],
      [letters(".tfstate.backup"), { kind: FilesKindKind.Json, value: FormatJsonParser.Json }],
      [letters(".component.html"), { kind: FilesKindKind.Html, value: { kind: ParserKind.Angular } }],
    ];
    const result = all.find(item => endsWith(name, item[0])) ?? null;
    kind = result !== null ? result[1] : null;
  }
  if (kind !== null) {
    return kind;
  }
  const f = (): FilesKind | null => {
    if (isText(extension, "importmap")) {
      return { kind: FilesKindKind.Json, value: FormatJsonParser.JsonStringify };
    }
    if (
      isText(extension, "json") ||
      isText(extension, "4DForm") ||
      isText(extension, "4DProject") ||
      isText(extension, "avsc") ||
      isText(extension, "geojson") ||
      isText(extension, "gltf") ||
      isText(extension, "har") ||
      isText(extension, "ice") ||
      isText(extension, "JSON-tmLanguage") ||
      isText(extension, "mcmeta") ||
      isText(extension, "sarif") ||
      isText(extension, "tact") ||
      isText(extension, "tfstate") ||
      isText(extension, "topojson") ||
      isText(extension, "webapp") ||
      isText(extension, "webmanifest") ||
      isText(extension, "yy") ||
      isText(extension, "yyp")
    ) {
      return { kind: FilesKindKind.Json, value: FormatJsonParser.Json };
    }
    if (
      isText(extension, "jsonc") ||
      isText(extension, "code-snippets") ||
      isText(extension, "code-workspace") ||
      isText(extension, "sublime-build") ||
      isText(extension, "sublime-color-scheme") ||
      isText(extension, "sublime-commands") ||
      isText(extension, "sublime-completions") ||
      isText(extension, "sublime-keymap") ||
      isText(extension, "sublime-macro") ||
      isText(extension, "sublime-menu") ||
      isText(extension, "sublime-mousemap") ||
      isText(extension, "sublime-project") ||
      isText(extension, "sublime-settings") ||
      isText(extension, "sublime-theme") ||
      isText(extension, "sublime-workspace") ||
      isText(extension, "sublime_metrics") ||
      isText(extension, "sublime_session")
    ) {
      return { kind: FilesKindKind.Json, value: FormatJsonParser.Jsonc };
    }
    if (isText(extension, "json5")) {
      return { kind: FilesKindKind.Json, value: FormatJsonParser.Json5 };
    }
    if (isText(extension, "graphql") || isText(extension, "gql") || isText(extension, "graphqls")) {
      return { kind: FilesKindKind.GraphQl };
    }
    if (isText(extension, "css") || isText(extension, "wxss") || isText(extension, "pcss") || isText(extension, "postcss")) {
      return { kind: FilesKindKind.Css, value: FormatCssParser.Css };
    }
    if (isText(extension, "scss")) {
      return { kind: FilesKindKind.Css, value: FormatCssParser.Scss };
    }
    if (isText(extension, "less")) {
      return { kind: FilesKindKind.Css, value: FormatCssParser.Less };
    }
    if (
      isText(extension, "yml") ||
      isText(extension, "mir") ||
      isText(extension, "reek") ||
      isText(extension, "rviz") ||
      isText(extension, "sublime-syntax") ||
      isText(extension, "syntax") ||
      isText(extension, "yaml") ||
      isText(extension, "yaml-tmlanguage")
    ) {
      return { kind: FilesKindKind.Yaml };
    }
    if (
      isText(extension, "md") ||
      isText(extension, "livemd") ||
      isText(extension, "markdown") ||
      isText(extension, "mdown") ||
      isText(extension, "mdwn") ||
      isText(extension, "mkd") ||
      isText(extension, "mkdn") ||
      isText(extension, "mkdown") ||
      isText(extension, "ronn") ||
      isText(extension, "scd") ||
      isText(extension, "workbook")
    ) {
      return { kind: FilesKindKind.Markdown };
    }
    if (
      isText(extension, "html") ||
      isText(extension, "hta") ||
      isText(extension, "htm") ||
      isText(extension, "inc") ||
      isText(extension, "xht") ||
      isText(extension, "xhtml")
    ) {
      return { kind: FilesKindKind.Html, value: { kind: ParserKind.Html } };
    }
    if (isText(extension, "vue")) {
      return { kind: FilesKindKind.Html, value: { kind: ParserKind.Vue } };
    }
    if (isText(extension, "mjml")) {
      return { kind: FilesKindKind.Html, value: { kind: ParserKind.Mjml } };
    }
    if (isText(extension, "handlebars") || isText(extension, "hbs")) {
      return { kind: FilesKindKind.Handlebars };
    }
    return null;
  };
  return f();
}

/**
 * Prettier's `getLanguageByInterpreter`: picks the parser from the first line, like `#!/usr/bin/env node`, for a file
 * whose name has no `.` and isn't otherwise recognized.
 */
export function parserByInterpreter(path: Bytes): Bytes | null {
  if (containsChar(basename(path), ch(".")) || kindOf(path, null) !== null) return null;
  const start = zeros(256);
  const pathStart = readStart(path, start);
  const line = split(pathStart, letters("\n")).next();
  if (line === null) return null;
  const inBin = stripPrefix(line, "#!/usr/local/bin/") ?? stripPrefix(line, "#!/usr/bin/") ?? stripPrefix(line, "#!/bin/");
  if (inBin === null) return null;
  const text = stripPrefix(inBin, "env");
  let bytes: Bytes | null;
  if (text !== null) {
    let startsWithText2 = !startsWithText(line, "#!/usr/local/");
    if (startsWithText2) {
      let count = 0;
      for (const item of text) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      startsWithText2 = count === 0;
    }
    bytes = startsWithText2 ? text : null;
  } else {
    bytes = null;
  }
  const afterEnv = bytes !== null && trimAsciiStart(bytes).length !== 0 ? trimAsciiStart(bytes) : null;
  const rest = afterEnv ?? inBin;
  let count = 0;
  for (const item of rest) {
    if (isAsciiBlank(item)) break;
    count++;
  }
  const x = cut(rest, 0, count);
  if (
    isText(x, "bun") ||
    isText(x, "chakra") ||
    isText(x, "d8") ||
    isText(x, "deno") ||
    isText(x, "gjs") ||
    isText(x, "js") ||
    isText(x, "node") ||
    isText(x, "nodejs") ||
    isText(x, "qjs") ||
    isText(x, "rhino") ||
    isText(x, "v8") ||
    isText(x, "v8-shell") ||
    isText(x, "zx")
  )
    return letters("babel");
  if (isText(x, "ts-node") || isText(x, "tsx")) return letters("typescript");
  return null;
}

export function languageOf(path: Bytes): Language {
  if (kindOf(path, null) !== null) return Language.Supported;
  const pathBasename = basename(path);
  if (
    isText(pathBasename, ".prettierrc") ||
    isText(pathBasename, ".lintstagedrc") ||
    isText(pathBasename, ".stylelintrc") ||
    isText(pathBasename, ".clang-format")
  )
    return Language.Other;
  return Language.Unknown;
}

/** True if oxfmt treats the file at `path` as a Svelte component. */
export function isSvelteForOxfmt(path: Bytes): boolean {
  "use inline";
  const rest = stripSuffix(basename(path), ".svelte");
  return rest !== null && rest.length !== 0;
}

/** [`language_of`] for oxfmt, which also supports TOML and, if `formats_svelte`, Svelte. */
export function languageForOxfmt(path: Bytes, formatsSvelte: boolean): Language {
  const classify = classifyForOxfmt(path);
  if (classify !== null) return Language.Supported;
  if (classify === null && formatsSvelte && isSvelteForOxfmt(path)) return Language.Supported;
  return Language.Unknown;
}

/**
 * A key whose byte order matches how `a.localeCompare(b)` sorts the paths: the weights, then the inverted bytes, so
 * that `a` sorts before `A` if nothing else differs.
 */
function collationKey(path: Bytes): Buf {
  const key = pinned(new Buf(path.length * 2 + 1));
  for (const item of path) {
    key.push(WEIGHTS_AT_HAND[item]);
  }
  key.push(0);
  for (const item of path) {
    key.push(~item & 255);
  }
  return key.moved();
}

/** `pattern` is an argument without its `!`. */
export function exclusionsPush(self: Pinned<Records<Pattern>>, pattern: Bytes): void {
  "use inline";
  const pattern2 = stripPrefix(pattern, "./") ?? pattern;
  self.push(prettierGlob(pattern2, Picomatch.FastGlob));
}

/** `path` is a file or a directory. Patterns are relative to `cwd`. */
export function exclusionsMatches(self: Pinned<Records<Pattern>>, cwd: Bytes, path: Bytes): boolean {
  if (self.length === 0) return false;
  const relative = pinned(lintPathsRelative(cwd, path));
  return self.all().some(x => x.matches(relative.bytes()));
}

/** Decides which files are skipped. */
export class Ignored implements Value {
  readonly skippedAMatchAt: Inline<Lasting<boolean[]>, 1>;

  get skippedAMatch(): boolean {
    return this.skippedAMatchAt[0];
  }

  set skippedAMatch(x: boolean) {
    this.skippedAMatchAt[0] = x;
  }

  constructor(
    /** `.git`, `node_modules`, .. */
    readonly directories: Inline<Pinned<Vec<Bytes>>>,
    readonly exclusions: Inline<Pinned<Records<Pattern>>>,
    /** `.gitignore`, `.prettierignore`: a file is ignored if any of them ignores it. */
    readonly files: Inline<Pinned<Vec<Pinned<Ignores> | null>>>,
    /**
     * `Some` if every `.gitignore` applies, as in Git. Then none of them is in `files`. Caches the ones already read,
     * keyed by directory.
     */
    public gitIgnores: Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, GitIgnores, typeof OfBuf>>, never>> | null,
    readonly cwd: Inline<Pinned<Buf>>,
    /** Set when a search skips a matching file, or a directory it would enter, because of an ignore file. */
    skippedAMatch: boolean,
  ) {
    this.skippedAMatchAt = [skippedAMatch];
  }

  /** `is_native` is [`Configs::is_native`]. */
  static new(options: Pinned<Options>, cwd: Bytes, flavor: Flavor, isNative: boolean): Ignored {
    const directories = pinned(vecOf([letters(".git"), letters(".sl"), letters(".svn"), letters(".hg"), letters(".jj")]));
    if (!options.withNodeModules) directories.push(letters("node_modules"));
    // Prettier only reads the working directory's `.gitignore`, so a project with a Prettier config gets only that
    // one.
    const followsGit = isNative && options.ignorePath === null;
    // oxfmt reads every `.gitignore` along the way, as Git does.
    const default_: Lasting<Pinned<Buf>[]> =
      flavor === Flavor.Prettier && !followsGit
        ? [Buf.ofText(".gitignore"), Buf.ofText(".prettierignore")]
        : [Buf.ofText(".prettierignore")];
    const isOxfmt = flavor === Flavor.Oxfmt;
    const x = isOxfmt || options.ignorePath !== null;
    let ignores: Pinned<Ignores> | null;
    if (x) {
      ignores = null;
    } else {
      try {
        ignores = excludesAbove(cwd);
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndSysErrorError)) throw e;
        const error = e.error;
        const file = error[0].bytes();
        const file2 = pinned(lintPathsRelative(cwd, file));
        throw new ThrownFatal(concat(letters("Unable to read '"), file2.bytes(), letters("': "), describe(error[1]).bytes()));
      }
    }
    let excludes = ignores;
    if (followsGit) {
      // `GitIgnores` reads both files. It skips a file it can't read, but that's an error here.
      excludes = null;
      const file = pinned(join(cwd, letters(".gitignore")));
      const result = caught((): Pinned<Buf> => read(file.bytes()), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const error = result.error;
        if (error.getErrno() !== SystemErrno.ENOENT) {
          const file2 = file.bytes();
          const file3 = pinned(lintPathsRelative(cwd, file2));
          throw new ThrownFatal(concat(letters("Unable to read '"), file3.bytes(), letters("': "), describe(error).bytes()));
        }
      }
    }
    const files = pinned(new Vec<Pinned<Ignores> | null>());
    const ignorePath = options.ignorePath;
    const all: Lasting<Pinned<Buf>[]> = ignorePath !== null ? ignorePath.all() : default_;
    for (const file of all) {
      const file2 = pinned(resolve(cwd, fromNative(file.bytes()).bytes()));
      if (isOxfmt && options.ignorePath !== null && !isFile(file2.bytes()))
        throw new ThrownFatal(concat(file2.bytes(), letters(": File not found")));
      const excludes2 = excludes;
      excludes = null;
      const text = caught((): Pinned<Buf> => namedPipesRead(options.pipes, file2.bytes()), ThrownSysErrorError);
      if (!(text instanceof ThrownSysErrorError)) {
        const root = rootOfExcludeFile(file2.bytes(), cwd);
        const ignores =
          root !== null
            ? withExcludes(null, root.bytes(), text.bytes(), isOxfmt)
            : withText(excludes2, dirname(file2.bytes()), text.bytes(), isOxfmt);
        if (ignores !== null) {
          files.push(ignores);
        }
      } else {
        if (text instanceof ThrownSysErrorError && text.error.getErrno() === SystemErrno.ENOENT) {
          if (excludes2 !== null) files.push(excludes2);
        } else {
          if (!(text instanceof ThrownSysErrorError)) unreachable();
          const error = text.error;
          const file = file2.bytes();
          // Prettier doesn't read `info/exclude`. It's chained to `.gitignore`, the first of `default`, which Git checks
          // before it.
          const file3 = pinned(lintPathsRelative(cwd, file));
          throw new ThrownFatal(concat(letters("Unable to read '"), file3.bytes(), letters("': "), describe(error).bytes()));
        }
      }
    }
    const ignorePattern = options.ignorePattern;
    const at = Math.min(options.bunfigIgnorePatternCount, ignorePattern.length);
    const bunfigLines = subarray(ignorePattern.room, 0, at);
    const flagLines = subarray(ignorePattern.room, at, ignorePattern.length);
    const buffer = pinned(options.bunfigBaseDirectory(cwd));
    const bytess: Lasting<[Bytes, Lasting<Pinned<Buf>[]>][]> = [
      [buffer.bytes(), bunfigLines],
      [cwd, flagLines],
    ];
    for (const [start, lines] of bytess) {
      if (lines.length !== 0) {
        const lines2 = pinned(new Buf());
        let isFirst = true;
        for (const line of lines) {
          if (!isFirst) lines2.push(ch("\n"));
          isFirst = false;
          lines2.add(line.bytes());
        }
        const text = withText(null, start, lines2.bytes(), isOxfmt);
        if (text !== null) files.push(text);
      }
    }
    return new Ignored(
      directories.moved(),
      /* exclusions */ new Records<Pattern>(),
      files.moved(),
      followsGit
        ? GuardedBy.default<Pinned<HashMap<Pinned<Buf>, GitIgnores, typeof OfBuf>>, never>(
            hashMapHashMapVecU8GitIgnoresFxBuildHasherDefault_Default,
          )
        : null,
      Buf.of(cwd),
      /* skippedAMatch */ false,
    );
  }

  /** `DirectoryIgnorer.shouldIgnore` */
  isInIgnoredDirectory(this: Pinned<Ignored>, path: Bytes): boolean {
    const iterator = split(lintPathsRelative(this.cwd.bytes(), path).bytes(), letters("/"));
    let found: boolean = false;
    for (;;) {
      const next = iterator.iteratorNext();
      if (next === null) break;
      if (this.directories.all().some(other => isSame(other, next))) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** Prettier appends the line `node_modules` to every ignore file, unless it's run with `--with-node-modules`. */
  isInNodeModules(this: Pinned<Ignored>, path: Bytes): boolean {
    if (!this.directories.all().some(other => isSame(other, NAME))) return false;
    const iterator = split(lintPathsRelative(this.cwd.bytes(), path).bytes(), letters("/"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isSame(next, NAME)) {
        found = true;
        break;
      }
    }
    return found;
  }

  isNegated(this: Pinned<Ignored>, path: Bytes): boolean {
    return exclusionsMatches(this.exclusions, this.cwd.bytes(), path);
  }

  /** True for entries that `fast-glob` never visits. */
  isNeverVisited(this: Pinned<Ignored>, path: Bytes, name: Bytes, isDirectory: boolean): boolean {
    "use inline";
    return (isDirectory && this.directories.all().some(other => isSame(other, name))) || this.isNegated(path);
  }

  /** True if an ignore file matches an entry reached by walking its parent directories, none of which is ignored. */
  ignoresEntry(this: Pinned<Ignored>, path: Bytes, isDirectory: boolean): boolean {
    "use inline";
    return this.files.all().some(x => isIgnoredInSearch(x, path, isDirectory));
  }

  /** Returns Git's ignore files that apply in `directory`, or `None` if they aren't read. */
  gitIgnoresIn(this: Pinned<Ignored>, directory: Bytes): GitIgnores | null {
    const known = this.gitIgnores;
    if (known === null) return null;
    const made = known.lock();
    try {
      const madeIsSame = made.unsynchronizedValue.lookUpBytes(directory);
      if (madeIsSame !== undefined) {
        return madeIsSame;
      }
    } finally {
      made.drop();
    }
    const read = GitIgnores.aboveAndInForFmt(directory, this.cwd.bytes());
    using knownMade = known.lock();
    knownMade.unsynchronizedValue.insert(Buf.of(directory), read);
    return read;
  }

  /**
   * True if an ignore file matches the directory at `path` or one of its parents, which means everything in it is
   * ignored.
   */
  ignoresDirectory(this: Pinned<Ignored>, path: Bytes): boolean {
    return (
      this.files.all().some(x => isDirectoryIgnoredAnywhere(x, path)) || this.gitIgnoresIn(path)?.isDirectoryIgnoredAnywhere(path) === true
    );
  }

  /** Prettier's `isIgnored`, for any file. */
  ignoresFile(this: Pinned<Ignored>, path: Bytes, config: Pinned<Ignores> | null): boolean {
    const all = this.files.all();
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (isFileIgnoredAnywhere(item, path)) {
          found = true;
          break outer;
        }
      }
      for (const item of [config] as const) {
        if (isFileIgnoredAnywhere(item, path)) {
          found = true;
          break outer;
        }
      }
    }
    return found || this.gitIgnoresIn(dirname(path))?.isFileIgnoredAnywhere(path) === true;
  }
}

const NAME: Bytes = bytesOf("node_modules");

export class Directory implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    /** Its parent directory's scope or, for the directory being searched, its own. */
    public above: Pinned<Scope>,
    public isFirst: boolean,
    /** Git's ignore files in its parent directories and, for the directory being searched, also its own. */
    public git: GitIgnores,
    /**
     * True if the `ignorePatterns` of the configuration above it match it. It's still listed, because a configuration
     * file in it starts over.
     */
    public isIgnoredByConfiguration: boolean,
  ) {}

  moved(): Directory {
    return new Directory(this.path.moved(), this.above, this.isFirst, this.git, this.isIgnoredByConfiguration);
  }

  become(this: Pinned<Directory>, other: Directory): void {
    this.path.become(other.path);
    this.above = other.above;
    this.isFirst = other.isFirst;
    this.git = other.git;
    this.isIgnoredByConfiguration = other.isIgnoredByConfiguration;
  }
}

/** The files in `base` for which `matches` returns true, given their path relative to the working directory. */
function search(
  configs: Pinned<Configs>,
  pool: Pool,
  ignored: Pinned<Ignored>,
  base: Bytes,
  matches: (a: Bytes) => boolean,
  enters: (a: Bytes) => boolean,
  keeps: (a: Bytes, b: Pinned<Scope>) => boolean,
  git: GitIgnores | null,
  given: [boolean, Pinned<Meanwhile> | null],
): Records<Target> {
  const [ignoresUnknown, meanwhile] = given;
  const found = GuardedBy.new<Pinned<Records<Target>>, never>(new Records<Target>());
  const readsGitignore = git !== null;
  const git2 = git ?? GitIgnores.default();
  const above = configs.forDirectory(base);
  const path = pinned(Buf.of(base));
  const isIgnoredByConfiguration = isDirectoryIgnoredAnywhere(configs.configIgnores(above), base);
  const first = pinned(new Directory(path.moved(), above, /* isFirst */ true, git2, isIgnoredByConfiguration));
  const scriptsRun = configs.scriptsRunAt[0];
  const unchanged = GuardedBy.new<Pinned<Records<Target>>, never>(new Records<Target>());
  const startWorker = (): ((a: Pinned<Target>, b: boolean) => void) => {
    const format: [Pinned<Meanwhile>, (a: Pinned<Target>, b: boolean) => boolean] | null =
      meanwhile !== null ? [meanwhile, meanwhile.start()] : null;
    return (target: Pinned<Target>, hasSucceeded: boolean): void => {
      if (format !== null) {
        const format2 = format[1];
        if (!format2(target, hasSucceeded)) {
          format![0].hasLeftOutFilesAt[0] = true;
          let was: usize = format![0].unchangedAt[0];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(format![0].unchangedAt, 0, was, was + 1);
            isDone = old === was;
            was = old;
          }
          if (!hasSucceeded) {
            using made = unchanged.lock();
            made.unsynchronizedValue.push(target);
          }
          return;
        }
      }
      using made = found.lock();
      made.unsynchronizedValue.push(target);
    };
  };
  const visit = (
    directory: Pinned<Directory>,
    awaitTurn: () => boolean,
  ): [Pinned<Records<Directory>>, Pinned<Vec<[Pinned<Target>, u64]>>] => {
    const listing = list(directory.path.bytes());
    if (listing === null) return [new Records<Directory>(), new Vec<[Pinned<Target>, u64]>()];
    using listing2: Pinned<Listing> = listing;
    const entries = pinned(listing.entries.taken());
    let scope: Pinned<Scope>;
    if (directory.isFirst as boolean) {
      scope = directory.above;
    } else {
      const all = entries.all();
      const vec = pinned(new Vec<[Bytes, boolean]>());
      vec.reserve(all.length);
      for (const item of all) {
        vec.push([item.name.bytes(), item.isDirectory]);
      }
      scope = configs.forListedDirectory(directory.path.bytes(), vec.all(), directory.above, awaitTurn);
    }
    const ignorePatterns = configs.configIgnores(scope);
    let startsOver = !directory.isFirst;
    if (startsOver) {
      const configIgnores: Pinned<Ignores> | null | undefined = configs.configIgnores(directory.above) ?? undefined;
      const ignores: Pinned<Ignores> | null | undefined = ignorePatterns ?? undefined;
      startsOver = !(configIgnores === undefined || ignores === undefined
        ? configIgnores === undefined && ignores === undefined
        : configIgnores === ignores);
    }
    const isIgnoredByConfiguration = directory.isIgnoredByConfiguration && !startsOver;
    let git = directory.git;
    if (readsGitignore && !directory.isFirst) {
      git = git.andIn(directory.path.bytes(), name => {
        return entries.all().some(x => isSame(x.name.bytes(), name));
      });
    }
    const files = pinned(new Records<Target>());
    const directories = pinned(new Records<Directory>());
    const now = pinned(new Vec<[Pinned<Target>, u64]>());
    // Links are neither followed nor formatted.
    for (const entry of entries.all()) {
      if (entry.isLink) continue;
      const path = pinned(join(directory.path.bytes(), entry.name.bytes()));
      if (ignored.isNeverVisited(path.bytes(), entry.name.bytes(), entry.isDirectory)) continue;
      const relative = pinned(lintPathsRelative(ignored.cwd.bytes(), path.bytes()));
      if (ignored.ignoresEntry(path.bytes(), entry.isDirectory) || git.isIgnored(path.bytes(), entry.isDirectory)) {
        if ((entry.isDirectory as boolean) ? enters(relative.bytes()) : matches(relative.bytes())) ignored.skippedAMatchAt[0] = true;
        continue;
      }
      const isIgnoredByConfiguration2 = isIgnoredByConfiguration || isIgnored(ignorePatterns, path.bytes(), entry.isDirectory);
      if (entry.isDirectory as boolean) {
        if (enters(relative.bytes())) {
          directories.push(new Directory(path.moved(), /* above */ scope, /* isFirst */ false, git, isIgnoredByConfiguration2));
        }
      } else if (!isIgnoredByConfiguration2 && matches(relative.bytes()) && keeps(path.bytes(), scope)) {
        const sizeAndIdentityOf = listing.sizeAndIdentityOf(entry.name.bytes());
        if (sizeAndIdentityOf !== null) {
          const [size, linked] = sizeAndIdentityOf;
          const target = pinned(
            new Target(path.moved(), size, scope, ignoresUnknown, /* isNamed */ false, linked, /* done */ null, /* hashOfText */ null),
          );
          const meanwhile2: [Pinned<Meanwhile>, When] | null = meanwhile !== null ? [meanwhile, meanwhile.when(target)] : null;
          if (meanwhile2 !== null && meanwhile2[1] === When.Now) {
            now.push([target, size]);
          } else if (meanwhile2 !== null && meanwhile2[1] === When.Never) {
            meanwhile2[0].hasLeftOutFilesAt[0] = true;
          } else {
            files.push(target);
          }
        }
      }
    }
    if (files.length !== 0) {
      using made = found.lock();
      made.unsynchronizedValue.add(files.all());
      files.length = 0;
    }
    return [directories, now];
  };
  const left = pinned(walkAndWork_FilesDirectoryFilesTarget(pool, first, visit, startWorker));
  const result = found.getMut();
  left.add(result.all());
  result.length = 0;
  // A configuration file can write files, and what counts is what they have once all have run.
  if (meanwhile !== null && configs.scriptsRunAt[0] !== scriptsRun) {
    const hasChanged = (it: Pinned<Target>): boolean => {
      const hash2 = it.hashOfText;
      if (hash2 === null) return false;
      const result = caught((): Pinned<Buf> => read(it.path.bytes()), ThrownSysErrorError);
      return !(!(result instanceof ThrownSysErrorError) && hash(result.bytes()) === hash2);
    };
    const changed = pinned(pool.map<boolean, Target, Pinned<Target>, never>(left.all(), hasChanged));
    const all = left.all();
    const changedAll = changed.all();
    const count = Math.min(all.length, changedAll.length);
    for (let i = 0; i < count; i++) {
      const target = all[i];
      if (!changedAll[i]) continue;
      target.done = null;
    }
    const poolChanged = pinned(pool.map<boolean, Target, Pinned<Target>, never>(unchanged.getMut().all(), hasChanged));
    const drainFrom = unchanged.getMut().drainFrom(0);
    const poolChangedAll = poolChanged.all();
    const count2 = Math.min(drainFrom.length, poolChangedAll.length);
    for (let i = 0; i < count2; i++) {
      const target = pinned(drainFrom[i].moved());
      if (!poolChangedAll[i]) continue;
      let was: usize = meanwhile.unchangedAt[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(meanwhile.unchangedAt, 0, was, was - 1);
        isDone = old === was;
        was = old;
      }
      left.push(target);
    }
  }
  return left.moved();
}

const enum EntryKind {
  File,
  Directory,
  Pattern,
}
type Entry =
  | { readonly kind: EntryKind.File; readonly first: Pinned<Buf>; readonly second: u64; readonly third: [u64, u64] | null }
  | { readonly kind: EntryKind.Directory; readonly value: Pinned<Buf> }
  | { readonly kind: EntryKind.Pattern };

/** Prettier's `expandPatterns`. `patterns` is the list of arguments. */
export function expand(
  configs: Pinned<Configs>,
  pool: Pool,
  ignored: Pinned<Ignored>,
  patterns: Lasting<Pinned<Buf>[]>,
  errorOnUnmatchedPattern: boolean,
  meanwhile: Pinned<Meanwhile> | null,
): Vec<Expanded> {
  const cwd = pinned(ignored.cwd.clone());
  const expanded = pinned(new Vec<Expanded>());
  // Each entry keeps the argument as written, which is how Prettier echoes it.
  const entries = pinned(new Vec<[Entry, Pinned<Buf>, Bytes]>());
  for (const rawArgument of patterns) {
    const pattern = pinned(fromNative(rawArgument.bytes()));
    const path = pinned(resolve(cwd.bytes(), pattern.bytes()));
    if (ignored.isInIgnoredDirectory(path.bytes())) continue;
    const linkKind = lstat(path.bytes());
    if (linkKind !== null && linkKind[0] === LinkKind.Link) {
      if (errorOnUnmatchedPattern) {
        expanded.push({
          kind: ExpandedKind.Error,
          value: pinned(concat(letters('Explicitly specified pattern "'), rawArgument.bytes(), letters('" is a symbolic link.'))),
        });
      }
    } else if (linkKind !== null && linkKind[0] === LinkKind.File) {
      const [, size, linked] = linkKind;
      configs.withName(dirname(path.bytes()));
      entries.push([{ kind: EntryKind.File, first: path, second: size, third: linked }, pattern, rawArgument.bytes()]);
    } else if (linkKind !== null && linkKind[0] === LinkKind.Directory) {
      configs.withName(path.bytes());
      entries.push([{ kind: EntryKind.Directory, value: path }, pattern, rawArgument.bytes()]);
    } else {
      const excludedPattern = stripPrefix(pattern.bytes(), "!");
      if (excludedPattern !== null) {
        exclusionsPush(ignored.exclusions, excludedPattern);
      } else {
        entries.push([{ kind: EntryKind.Pattern }, pattern, rawArgument.bytes()]);
      }
    }
  }
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  let isAnythingIgnored: boolean = false;
  const isOnlyEntry = entries.length === 1;
  const meanwhile2 = meanwhile !== null && isOnlyEntry ? meanwhile : null;
  const all = entries.all();
  for (const [entry, input, rawArgument] of all) {
    // The prefix of the paths that `fast-glob` returns, which they're sorted by.
    let patternBase: [Pinned<Buf>, Pinned<Buf>] = [pinned(new Buf()), pinned(cwd.clone())];
    let found: Pinned<Records<Target>>;
    let emptyMessage: Bytes;
    switch (entry.kind) {
      case EntryKind.File: {
        const { first: path, second: size, third: linked } = entry;
        // An ignored file's configuration isn't even read.
        if (ignored.ignoresFile(path.bytes(), null)) {
          isAnythingIgnored = true;
          continue;
        }
        if (ignored.isNegated(path.bytes())) {
          found = new Records<Target>();
        } else {
          const scope = configs.forDirectory(dirname(path.bytes()));
          found = recordsOver<Target>(
            recordsOf<Target>([
              new Target(
                path.moved(),
                size,
                scope,
                /* ignoresUnknown */ false,
                /* isNamed */ true,
                linked,
                /* done */ null,
                /* hashOfText */ null,
              ),
            ]),
          );
        }
        emptyMessage = EXPLICITLY_SPECIFIED_FILE;
        break;
      }
      case EntryKind.Directory: {
        const path = entry.value;
        // Prettier finds the files and then skips each one, so this isn't an error.
        if (ignored.ignoresDirectory(path.bytes())) {
          isAnythingIgnored = true;
          continue;
        }
        const git = ignored.gitIgnoresIn(path.bytes());
        const matches = (given: Bytes): boolean => true;
        const any_ = (given: Bytes, given2: Pinned<Scope>): boolean => true;
        const configsSearch = pinned(search(configs, pool, ignored, path.bytes(), matches, matches, any_, git, [true, meanwhile2]));
        patternBase = [lintPathsRelative(cwd.bytes(), path.bytes()), path];
        found = configsSearch;
        emptyMessage = letters("No supported files were found in the directory");
        break;
      }
      case EntryKind.Pattern: {
        // `fast-glob`'s `removeLeadingDotSegment`
        const pattern = stripPrefix(input.bytes(), "./") ?? input.bytes();
        const glob = pinned(prettierGlob(pattern, Picomatch.FastGlob));
        const parent = pinned(globParent(pattern));
        const base = pinned(resolve(cwd.bytes(), parent.bytes()));
        if (!isText(parent.bytes(), ".")) patternBase = [parent, base.clone()];
        // `fast-glob` matches paths spelled with the pattern's own base: an absolute pattern's results are
        // absolute, and what `../**` finds in the working directory starts with `../` plus that directory's
        // name.
        const isAbsolute = pathsIsAbsolute(pattern) || isExternal(patternBase[0].bytes());
        const kind2 = driverFsKind(base.bytes());
        if (kind2 !== null && kind2 === Kind.Directory && ignored.ignoresDirectory(base.bytes())) {
          isAnythingIgnored = true;
          continue;
        }
        const found2 =
          kind2 !== null && kind2 === Kind.Directory
            ? pinned(
                search(
                  configs,
                  pool,
                  ignored,
                  base.bytes(),
                  relative => {
                    if (isAbsolute) {
                      const fromBase = pinned(lintPathsRelative(base.bytes(), resolve(cwd.bytes(), relative).bytes()));
                      return glob.matches(join(patternBase[0].bytes(), fromBase.bytes()).bytes());
                    }
                    return glob.matches(relative);
                  },
                  (relative: Bytes): boolean => {
                    if (isAbsolute) {
                      const fromBase = pinned(lintPathsRelative(base.bytes(), resolve(cwd.bytes(), relative).bytes()));
                      return glob.mayMatchInside(join(patternBase[0].bytes(), fromBase.bytes()).bytes());
                    }
                    return glob.mayMatchInside(relative);
                  },
                  (given: Bytes, given2: Pinned<Scope>): boolean => true,
                  ignored.gitIgnoresIn(base.bytes()),
                  [false, meanwhile2],
                ),
              )
            : pinned(new Records<Target>());
        found = found2;
        emptyMessage = letters("No files matching the pattern were found");
        break;
      }
    }
    const skippedAMatch = Relaxed.exchange(ignored.skippedAMatchAt, 0, false);
    if (found.length === 0 && !Meanwhile.hasFoundFiles(meanwhile2)) {
      // Prettier finds the files and then skips each one, so this isn't an error.
      if (skippedAMatch) {
        isAnythingIgnored = true;
      } else if (errorOnUnmatchedPattern) {
        expanded.push({ kind: ExpandedKind.Error, value: pinned(concat(emptyMessage, letters(': "'), rawArgument, letters('".'))) });
      }
      continue;
    }
    const keys = pinned(
      pool.map<Pinned<Buf>, Target, Pinned<Target>, Vec<Pinned<Buf>>>(found.all(), (target: Pinned<Target>): Pinned<Buf> => {
        const all = patternBase[0];
        let buf: Pinned<Buf>;
        if (all.length === 0) {
          buf = lintPathsRelative(patternBase[1].bytes(), target.path.bytes());
        } else {
          const basePrefix = all.bytes();
          buf = join(basePrefix, lintPathsRelative(patternBase[1].bytes(), target.path.bytes()).bytes());
        }
        return collationKey(buf.bytes());
      }),
    );
    const order = pinned(pool.sorted(keys.length, (a: usize, b: usize): int => orderOfBytes(keys.room[a].bytes(), keys.room[b].bytes())));
    applyPermutationInPlace2<Pinned<Target>>(found.all(), order.all());
    for (const item of found.all()) {
      if (isOnlyEntry || seen.insert(item.path.clone())) {
        expanded.push({ kind: ExpandedKind.File, value: item });
      }
    }
  }
  if (expanded.length === 0 && !isAnythingIgnored && errorOnUnmatchedPattern && !Meanwhile.hasFoundFiles(meanwhile2)) {
    const patterns2 = pinned(new Buf());
    let isFirst = true;
    for (const pattern of patterns) {
      if (!isFirst) patterns2.push(ch(" "));
      isFirst = false;
      patterns2.add(pattern.bytes());
    }
    expanded.push({ kind: ExpandedKind.Error, value: pinned(concat(letters("No matching files. Patterns: "), patterns2.bytes())) });
  }
  return expanded.moved();
}

/** oxfmt's `ScopedWalker`. `patterns` is the list of arguments. */
export function expandAsOxfmt(
  configs: Pinned<Configs>,
  pool: Pool,
  ignored: Pinned<Ignored>,
  patterns: Lasting<Pinned<Buf>[]>,
  errorOnUnmatchedPattern: boolean,
  meanwhile: Pinned<Meanwhile> | null,
): Vec<Expanded> {
  const cwd = pinned(ignored.cwd.clone());
  const targets = pinned(new Vec<Pinned<Buf>>());
  const globs = pinned(new Records<Pattern>());
  const excluded = pinned(new Vec<Pinned<Buf>>());
  for (const pattern of patterns) {
    const pattern2 = pinned(fromNative(pattern.bytes()));
    const rest = stripPrefix(pattern2.bytes(), "!");
    if (rest !== null) {
      excluded.push(Buf.of(rest));
      continue;
    }
    let normalized = pattern2.bytes();
    const rest2 = stripPrefix(normalized, "./");
    if (rest2 !== null) {
      normalized = rest2;
      for (;;) {
        const rest = stripPrefix(normalized, "/");
        if (rest === null) break;
        normalized = rest;
      }
    }
    const path = pinned(resolve(cwd.bytes(), normalized));
    // Something that exists isn't a pattern, whatever it looks like.
    if (indexOfAny(normalized, letters("*?[{")) !== null && !exists(path.bytes())) {
      const patternError = globError(normalized);
      if (patternError !== null) throw new ThrownFatal(patternError);
      globs.push(oxcGlob(normalized));
    } else {
      targets.push(path);
    }
  }
  // These use `.gitignore` syntax, unlike Prettier's.
  const all = excluded.all();
  const rules = pinned(IgnoreRules.new(OXC_OPTIONS));
  for (const item of all) {
    const line = item.bytes();
    rules.addLine(line);
  }
  const ignores = withRules(null, cwd.bytes(), rules, true, false);
  if (ignores !== null) ignored.files.push(ignores);
  if (globs.length !== 0 || targets.length === 0) targets.push(cwd);
  sortSlice_VecU8(targets.all());
  targets.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const bufs = targets.all();
  const targets2 = pinned(new Vec<[Pinned<Buf>, Kind, u64, [u64, u64] | null]>());
  for (const buf of bufs) {
    const kind = stat(buf.bytes());
    if (kind === null) continue;
    const [kind2, item, item2] = kind;
    if (
      !!ignored.files.all().some(x => {
        const path = buf.bytes();
        return kind2 === Kind.Directory ? isDirectoryIgnoredAnywhere(x, path) : isFileIgnoredAnywhere(x, path);
      })
    ) {
      continue;
    }
    targets2.push([buf, kind2, item, item2]);
  }
  const areAllInRepositories = pinned(
    new LazyLock<boolean, boolean | null, boolean>(null, () => {
      const bufs = targets2.all();
      const bufs2 = targets2.all();
      let count = 0;
      for (const item of bufs2) {
        if (item[1] !== Kind.Directory) continue;
        count++;
      }
      if (count === 1) return true;
      const vec = pinned(new Vec<Bytes>());
      for (const buf of bufs) {
        if (buf[1] !== Kind.Directory) continue;
        vec.push(buf[0].bytes());
      }
      let searched = vec.all();
      const known = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      let found: boolean = true;
      for (;;) {
        const left = searched;
        if (left.length === 0) break;
        searched = subarray(left, 1);
        const it = left[0];
        let next: Bytes | null = it;
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let root: Bytes | null = null as Bytes | null;
        for (;;) {
          const it = next2();
          if (it === null) break;
          if (known.has(it) || isRoot(it)) {
            root = it;
            break;
          }
        }
        const shortest = root !== null ? root.length : USIZE_MAX;
        let nextBytes: Bytes | null = it;
        const next3 = (): Bytes | null => {
          const current = nextBytes;
          if (current === null) return null;
          const parent = dirname(current);
          nextBytes = parent.length < current.length ? parent : null;
          return current;
        };
        for (let value = next3(); value !== null; value = next3()) {
          if (value.length < shortest) break;
          known.insert(value);
        }
        if (!(root !== null || GitIgnores.aboveAndIn(it, true, true).isDirectoryIgnoredAnywhere(it))) {
          found = false;
          break;
        }
      }
      if (!found) return false;
      const none = pinned(new Vec<Bytes>());
      const bytess = none.all();
      let holds: boolean = true;
      for (const item of bytess) {
        let next: Bytes | null = item;
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let root: Bytes | null = null as Bytes | null;
        for (;;) {
          const it = next2();
          if (it === null) break;
          if (known.has(it) || isRoot(it)) {
            root = it;
            break;
          }
        }
        const shortest = root !== null ? root.length : USIZE_MAX;
        let nextBytes: Bytes | null = item;
        const next3 = (): Bytes | null => {
          const current = nextBytes;
          if (current === null) return null;
          const parent = dirname(current);
          nextBytes = parent.length < current.length ? parent : null;
          return current;
        };
        for (let value = next3(); value !== null; value = next3()) {
          if (value.length < shortest) break;
          known.insert(value);
        }
        if (root === null) {
          holds = false;
          break;
        }
      }
      return holds;
    }),
  );
  for (const [path, kind] of targets2.all()) {
    configs.withName(kind === Kind.Directory ? path.bytes() : dirname(path.bytes()));
  }
  // A file without a parser is silently skipped and isn't counted.
  const hasParser = (path: Bytes, scope: Pinned<Scope>): boolean =>
    languageForOxfmt(path, configs.formatsSvelte(scope, path)) !== Language.Unknown;
  const found = pinned(new Records<Target>());
  const meanwhile2 = meanwhile !== null && targets2.length === 1 ? meanwhile : null;
  for (const [path, kind, size, linked] of targets2.all()) {
    if ((kind as Kind) === Kind.Directory) {
      const matches = (relative: Bytes): boolean => {
        return globs.length === 0 || globs.all().some(x => x.matches(relative));
      };
      const git = GitIgnores.forSearch(path.bytes(), true, (): boolean => areAllInRepositories.deref_2());
      if (git === null) continue;
      const result = pinned(
        search(configs, pool, ignored, path.bytes(), matches, (given: Bytes): boolean => true, hasParser, git, [false, meanwhile2]),
      );
      found.add(result.all());
      result.length = 0;
      continue;
    }
    const scope = configs.forDirectory(dirname(path.bytes()));
    const chain = configs.configIgnores(scope);
    const path2 = path.bytes();
    const kind2 = kind as Kind;
    if (
      !(kind2 === Kind.Directory ? isDirectoryIgnoredAnywhere(chain, path2) : isFileIgnoredAnywhere(chain, path2)) &&
      hasParser(path.bytes(), scope)
    )
      found.push(
        new Target(
          path.clone(),
          size,
          scope,
          /* ignoresUnknown */ true,
          /* isNamed */ false,
          linked,
          /* done */ null,
          /* hashOfText */ null,
        ),
      );
  }
  pool.sortByPath(found.all(), (it: Pinned<Target>): Bytes => it.path.bytes());
  found.dedupAt((i, k) => isSame(found.room[i].path.bytes(), found.room[k].path.bytes()));
  if (found.length === 0 && errorOnUnmatchedPattern && !Meanwhile.hasFoundFiles(meanwhile2)) {
    return vecOf<Expanded>([
      {
        kind: ExpandedKind.Error,
        value: Buf.ofText("Expected at least one target file. All matched files may have been excluded by ignore rules."),
      },
    ]);
  }
  const foundTargets = found.all();
  const vec = pinned(new Vec<Expanded>());
  vec.reserve(foundTargets.length);
  for (const foundTarget of foundTargets) {
    vec.push({ kind: ExpandedKind.File, value: foundTarget });
  }
  return vec.moved();
}
