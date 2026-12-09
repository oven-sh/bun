"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiBlank,
  isSame,
  isText,
  lower,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { allFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type Doc, print } from "../css/doc.ts";
import { Scratch as FormatCssScratch, format as formatCssFormat, parserFromName as formatCssParserFromName } from "../css/index.ts";
import { parse as formatFrontMatterParse } from "../front-matter.ts";
import { Scratch as FormatGraphqlScratch, format as formatGraphqlFormat } from "../graphql/index.ts";
import { Scratch as FormatHandlebarsScratch, format as formatHandlebarsFormat } from "../handlebars/index.ts";
import { Scratch as FormatHtmlScratch, format as formatHtmlFormat, parserFromName as formatHtmlParserFromName } from "../html/index.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import { Scratch as FormatJsonScratch, format as formatJsonFormat, parserFromName as jsonParserFromName } from "../json/index.ts";
import { Kind, Str, Tree } from "./ast.ts";
import { type Syntax, SyntaxKind, blankFrontMatter, parse as markdownParseParse, parseContent, parseLines } from "./parse.ts";
import { Preprocessor } from "./preprocess.ts";
import { type Embedded, Printer } from "./printer.ts";
import { normalizeIdentifier, pushLowercase } from "./strings.ts";
import {
  EmbeddedLanguageFormatting,
  Flavor,
  FormatOptions,
  LineEnding,
  ProseWrap,
  flavorIsOxfmt,
  lineEndingAsBytes,
  lineEndingResolve,
} from "../options.ts";
import { Offsets, writeWithLineEnding } from "../range.ts";
import { Stack, checkForTree } from "../stack.ts";
import { Scratch as FormatSvelteScratch, format as formatSvelteFormat } from "../svelte/index.ts";
import { BOM } from "../text.ts";
import { Scratch as FormatYamlScratch, format as formatYamlFormat } from "../yaml/index.ts";
import { fileName } from "../../lint/paths.ts";

const HAS_PRAGMA_TABLE: Lasting<Bytes[]> = [letters("{"), letters("/*")];
const HAS_PRAGMA_TABLE_2: Lasting<Bytes[]> = [letters("*/"), letters("}")];

/** True if Prettier treats the file at `path` as Markdown. */
export function isMarkdownPath(path: Bytes): boolean {
  const name = pinned(mappedBytes(fileName(path), lower));
  return (
    isText(name.bytes(), "contents.lr") ||
    isText(name.bytes(), "readme") ||
    EXTENSIONS.some(x => endsWith(name.bytes(), x)) ||
    endsWithText(name.bytes(), ".workbook")
  );
}

const EXTENSIONS: Lasting<Bytes[]> = [
  letters(".md"),
  letters(".livemd"),
  letters(".markdown"),
  letters(".mdown"),
  letters(".mdwn"),
  letters(".mkd"),
  letters(".mkdn"),
  letters(".mkdown"),
  letters(".ronn"),
  letters(".scd"),
];

export function isMdxPath(path: Bytes): boolean {
  "use inline";
  return path.length >= 4 && eqIgnoreAsciiCase(cut(path, path.length - 4), letters(".mdx"));
}

/** Stand-ins for a code block's language: JSX in MDX, `import` and `export` in MDX. */
export const MDX_JSX: Bytes = bytesOf("\u0000jsx");

export const MDX_ES_SYNTAX: Bytes = bytesOf("\u0000es");

/** Everything that's allocated to format a text. It's reused for the next one. */
export class Scratch implements Value {
  constructor(readonly tree: Inline<Pinned<Tree>>) {}

  static default(): Scratch {
    return new Scratch(Tree.default());
  }
}

/** Fills `tree` with the syntax tree of `text`, a description in a JSDoc comment. Returns the root. */
export function parsePlain(text: Bytes, tree: Pinned<Tree>): u32 | null {
  return parseContent(text, tree, true);
}

/**
 * `normalizeIdentifier(label).toLowerCase()`, with micromark's `normalizeIdentifier`. It's the `identifier` of a node
 * with that label.
 */
export function identifierOf(label: Bytes): Buf {
  const identifier = pinned(new Buf());
  pushLowercase(normalizeIdentifier(label).bytes(), identifier);
  return identifier.moved();
}

/** The syntax extensions to enable on top of CommonMark. */
export class Extensions implements Value {
  constructor(
    /** Tables, strikethrough, footnotes, task lists and autolink literals. */
    readonly gfm: boolean,
    /** Inline `$a$`, and blocks fenced with `$$`. */
    readonly math: boolean,
    /** A line with three of this character is a front matter fence. */
    readonly frontMatter: u8 | null,
  ) {}
}

/** The start and end of the front matter's content in `text`, and the end of its closing fence. */
function frontMatterBetween(text: Bytes, marker: u8): [usize, usize, usize] | null {
  const from = 0 as usize;
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  const firstEnd = from + (indexOfCharUsize(rest, 10) ?? rest.length);
  const line = cut(text, 0, firstEnd);
  if (!(
    line.length >= 3 &&
    allFrom(0, 3, i => line[i] === marker) &&
    allFrom(3, line.length, i2 => {
      const byte = line[i2];
      return byte === 32 || byte === 9;
    })
  )) {
    return null;
  }
  let start: usize = firstEnd + 1;
  while (start <= text.length) {
    const rest = start <= text.length ? cut(text, start) : NOTHING;
    const end = start + (indexOfCharUsize(rest, 10) ?? rest.length);
    const line = cut(text, start, end);
    if (
      line.length >= 3 &&
      allFrom(0, 3, i => line[i] === marker) &&
      allFrom(3, line.length, i2 => {
        const byte = line[i2];
        return byte === 32 || byte === 9;
      })
    ) {
      return [firstEnd + 1, Math.max(start - 1, firstEnd + 1), end];
    }
    start = end + 1;
  }
  return null;
}

/** The text in the form that the parser expects: every line break is `\n` and every NUL is U+FFFD. */
class NormalizedText implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    /**
     * The offset in `bytes` of each replacement that changed the length, and how many more bytes the original text has
     * up to the end of that replacement.
     */
    readonly changes: Inline<Pinned<Vec<[u32, i32]>>>,
    /** The offsets in `bytes` of the U+FFFD that replaced a NUL. */
    readonly replaced: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): NormalizedText {
    return new NormalizedText(this.bytes.moved(), this.changes.moved(), this.replaced.moved());
  }

  static default(): NormalizedText {
    "use inline";
    return new NormalizedText(new Buf(), new Vec<[u32, i32]>(), new Vec<u32>());
  }

  pushReplacement(this: Pinned<NormalizedText>, bytes: Bytes, lenInText: usize): void {
    const at = this.bytes.length >>> 0;
    if (bytes.length !== lenInText) {
      const more = this.changes.length > 0 ? this.changes.room[this.changes.length - 1][1] : 0;
      this.changes.push([at, (((more + (lenInText | 0)) | 0) - (bytes.length | 0)) | 0]);
    }
    if (isSame(bytes, NORMALIZED_TEXT_REPLACEMENT)) this.replaced.push(at);
    this.bytes.add(bytes);
  }

  static new(rest: Bytes): NormalizedText {
    const this_ = pinned(NormalizedText.default());
    this_.bytes.reserve(rest.length);
    for (;;) {
      const at = indexOfAny(rest, letters("\r\u0000"));
      if (at === null) break;
      this_.bytes.add(cut(rest, 0, at));
      const len = 1 + bitOf(startsWithText(cut(rest, at), "\r\n"));
      if (rest[at] === 0) this_.pushReplacement(NORMALIZED_TEXT_REPLACEMENT, 1);
      else this_.pushReplacement(letters("\n"), len);
      rest = cut(rest, at + len);
    }
    this_.bytes.add(rest);
    return this_.moved();
  }

  /** Converts an offset in `bytes` to an offset in the original text. */
  offsetInText(this: Pinned<NormalizedText>, offset: u32): u32 {
    const count = partitionPoint(this.changes.room, 0, this.changes.length, it => it[0] < offset);
    if (count === 0) return offset;
    return (offset + this.changes.room[count - 1][1]) >>> 0;
  }

  hasReplaced(this: Pinned<NormalizedText>, start: u32, end: u32): boolean {
    "use inline";
    const first = partitionPoint(this.replaced.room, 0, this.replaced.length, given => given < start);
    return first < this.replaced.length && this.replaced.room[first] < end;
  }
}

const NORMALIZED_TEXT_REPLACEMENT: Bytes = letters("\xef\xbf\xbd");

/**
 * Fills `tree` with the mdast of `text`, which can have any kind of line break, and returns the root. Offsets in the
 * tree are offsets into `text`. In a string that isn't a plain range of `text`, every line break is `\n`, except in
 * the ones that `ast::Tree.restoreLineBreaks` handles.
 */
export function parseToMdast(text: Bytes, with_: Extensions, tree: Pinned<Tree>): u32 | null {
  const isChanged = indexOfAny(text, letters("\r\u0000")) !== null;
  const asRead = isChanged ? pinned(NormalizedText.new(text)) : pinned(NormalizedText.default());
  const read = isChanged ? asRead.bytes.bytes() : text;
  const marker = with_.frontMatter;
  const frontMatter = marker !== null ? frontMatterBetween(read, marker) : null;
  const syntax: Syntax = { kind: SyntaxKind.CommonMark, gfm: with_.gfm, math: with_.math };
  const root = parseLines(read, tree, syntax, frontMatter !== null ? frontMatter[2] + 1 : 0);
  if (root === null) return null;
  if (frontMatter !== null) {
    const [start, end, fenceEnd] = frontMatter;
    const node = tree.add(Kind.FrontMatter, 0, fenceEnd >>> 0);
    const treeNode = tree.getMut(node);
    if (treeNode !== null) treeNode.value = Str.source(start >>> 0, end >>> 0);
    tree.prepend(root, node);
  }
  if (isChanged) {
    tree.mapOffsets(
      offset => asRead.offsetInText(offset),
      (start, end, out) => {
        const hasReplaced = asRead.hasReplaced(start, end);
        if (hasReplaced) out.add(cut(read, start, end));
        return hasReplaced;
      },
    );
    tree.restoreLineBreaks(text);
  }
  return root;
}

/** Prettier's `inferParser(options, { language })`: the parser for code in `language`. */
export function inferParser(language: Bytes): Bytes | null {
  if (
    isText(language, "json.stringify") ||
    isText(language, "geojson") ||
    isText(language, "jsonl") ||
    isText(language, "sarif") ||
    isText(language, "topojson") ||
    isText(language, "importmap")
  ) {
    // Language names, then their aliases, then file extensions.
    return letters("json-stringify");
  }
  if (
    isText(language, "json") ||
    isText(language, "4DForm") ||
    isText(language, "4DProject") ||
    isText(language, "avsc") ||
    isText(language, "gltf") ||
    isText(language, "har") ||
    isText(language, "ice") ||
    isText(language, "JSON-tmLanguage") ||
    isText(language, "json.example") ||
    isText(language, "mcmeta") ||
    isText(language, "slnlaunch") ||
    isText(language, "tact") ||
    isText(language, "tfstate") ||
    isText(language, "tfstate.backup") ||
    isText(language, "webapp") ||
    isText(language, "webmanifest") ||
    isText(language, "yy") ||
    isText(language, "yyp")
  ) {
    return letters("json");
  }
  if (
    isText(language, "jsonc") ||
    isText(language, "code-snippets") ||
    isText(language, "code-workspace") ||
    isText(language, "sublime-build") ||
    isText(language, "sublime-color-scheme") ||
    isText(language, "sublime-commands") ||
    isText(language, "sublime-completions") ||
    isText(language, "sublime-keymap") ||
    isText(language, "sublime-macro") ||
    isText(language, "sublime-menu") ||
    isText(language, "sublime-mousemap") ||
    isText(language, "sublime-project") ||
    isText(language, "sublime-settings") ||
    isText(language, "sublime-theme") ||
    isText(language, "sublime-workspace") ||
    isText(language, "sublime_metrics") ||
    isText(language, "sublime_session")
  ) {
    return letters("jsonc");
  }
  if (isText(language, "json5")) return letters("json5");
  if (
    isText(language, "javascript") ||
    isText(language, "jsx") ||
    isText(language, "js") ||
    isText(language, "node") ||
    isText(language, "_js") ||
    isText(language, "bones") ||
    isText(language, "cjs") ||
    isText(language, "es") ||
    isText(language, "es6") ||
    isText(language, "gs") ||
    isText(language, "jake") ||
    isText(language, "jsb") ||
    isText(language, "jscad") ||
    isText(language, "jsfl") ||
    isText(language, "jslib") ||
    isText(language, "jsm") ||
    isText(language, "jspre") ||
    isText(language, "jss") ||
    isText(language, "mjs") ||
    isText(language, "njs") ||
    isText(language, "pac") ||
    isText(language, "sjs") ||
    isText(language, "ssjs") ||
    isText(language, "xsjs") ||
    isText(language, "xsjslib") ||
    isText(language, "start.frag") ||
    isText(language, "end.frag") ||
    isText(language, "wxs")
  ) {
    return letters("babel");
  }
  if (
    isText(language, "typescript") ||
    isText(language, "tsx") ||
    isText(language, "ts") ||
    isText(language, "typescriptreact") ||
    isText(language, "cts") ||
    isText(language, "mts") ||
    isText(language, "angular-ts")
  ) {
    return letters("typescript");
  }
  if (isText(language, "graphql") || isText(language, "gql") || isText(language, "graphqls")) return letters("graphql");
  if (isText(language, "handlebars") || isText(language, "hbs") || isText(language, "htmlbars")) return letters("glimmer");
  if (isText(language, "mdx")) return letters("mdx");
  if (
    isText(language, "html") ||
    isText(language, "hta") ||
    isText(language, "htm") ||
    isText(language, "html.hl") ||
    isText(language, "inc") ||
    isText(language, "xht")
  ) {
    return letters("html");
  }
  if (isText(language, "angular") || isText(language, "xhtml") || isText(language, "component.html")) {
    // `xhtml` is an alias of two languages, and this is the first.
    return letters("angular");
  }
  if (isText(language, "vue")) return letters("vue");
  if (isText(language, "lightning web components") || isText(language, "LWC") || isText(language, "lwc")) return letters("lwc");
  if (isText(language, "mjml") || isText(language, "MJML")) return letters("mjml");
  if (
    isText(language, "markdown") ||
    isText(language, "md") ||
    isText(language, "pandoc") ||
    isText(language, "livemd") ||
    isText(language, "mdown") ||
    isText(language, "mdwn") ||
    isText(language, "mkd") ||
    isText(language, "mkdn") ||
    isText(language, "mkdown") ||
    isText(language, "ronn") ||
    isText(language, "scd") ||
    isText(language, "workbook")
  ) {
    return letters("markdown");
  }
  if (isText(language, "css") || isText(language, "postcss") || isText(language, "wxss") || isText(language, "pcss")) return letters("css");
  if (isText(language, "less") || isText(language, "less-css")) return letters("less");
  if (isText(language, "scss")) return letters("scss");
  if (
    isText(language, "yaml") ||
    isText(language, "yml") ||
    isText(language, "mir") ||
    isText(language, "reek") ||
    isText(language, "rviz") ||
    isText(language, "sublime-syntax") ||
    isText(language, "syntax") ||
    isText(language, "yaml-tmlanguage") ||
    isText(language, "yaml.sed") ||
    isText(language, "yml.mysql")
  ) {
    return letters("yaml");
  }
  return null;
}

/**
 * oxfmt's `route`: the parser for a code block in `language`, and for JavaScript and TypeScript a file name that
 * identifies the dialect. The names are Shiki's. A block with any other name is left as is.
 */
export function oxfmtParserFor(language: Bytes): [Bytes, Bytes] | null {
  if (isText(language, "graphql") || isText(language, "gql")) return [letters("graphql"), NOTHING];
  if (isText(language, "css") || isText(language, "postcss")) return [letters("css"), NOTHING];
  if (isText(language, "scss")) return [letters("scss"), NOTHING];
  if (isText(language, "less")) return [letters("less"), NOTHING];
  if (isText(language, "yaml") || isText(language, "yml")) return [letters("yaml"), NOTHING];
  if (isText(language, "json")) return [letters("json"), NOTHING];
  if (isText(language, "jsonc")) return [letters("jsonc"), NOTHING];
  if (isText(language, "json5")) return [letters("json5"), NOTHING];
  if (isText(language, "html")) return [letters("html"), NOTHING];
  if (isText(language, "angular") || isText(language, "angular-html")) return [letters("angular"), NOTHING];
  if (isText(language, "vue")) return [letters("vue"), NOTHING];
  if (isText(language, "handlebars") || isText(language, "hbs")) return [letters("glimmer"), NOTHING];
  if (isText(language, "mdx")) return [letters("mdx"), NOTHING];
  if (isText(language, "markdown") || isText(language, "md")) return [letters("markdown"), NOTHING];
  if (isText(language, "javascript") || isText(language, "js")) return [letters("babel"), letters("dummy.js")];
  if (isText(language, "jsx")) return [letters("babel"), letters("dummy.jsx")];
  if (isText(language, "mjs")) return [letters("babel"), letters("dummy.mjs")];
  if (isText(language, "cjs")) return [letters("babel"), letters("dummy.cjs")];
  if (isText(language, "typescript") || isText(language, "angular-ts") || isText(language, "ts")) {
    return [letters("typescript"), letters("dummy.ts")];
  }
  if (isText(language, "tsx")) return [letters("typescript"), letters("dummy.tsx")];
  if (isText(language, "mts")) return [letters("typescript"), letters("dummy.mts")];
  if (isText(language, "cts")) return [letters("typescript"), letters("dummy.cts")];
  return null;
}

/** Formats `code`, the content of a code block in `language`, for lines of `width` columns. */
function formatEmbedded(
  language: Bytes,
  code: Bytes,
  width: usize,
  options: Pinned<FormatOptions>,
  isInTemplate: boolean,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
): Pinned<Buf> | null {
  // Nothing to format: empty front matter.
  if (language.length === 0) return new Buf();
  const isMdxJsx = isSame(language, MDX_JSX);
  let oxfmtFileName = NOTHING;
  let parser2: Bytes;
  if (isMdxJsx || isSame(language, MDX_ES_SYNTAX)) {
    parser2 = letters("babel");
  } else if (isText(language, "svelte") && options.svelte.isOn) {
    // A plugin's language, which oxfmt supports too.
    parser2 = letters("svelte");
  } else if (flavorIsOxfmt(options.flavor)) {
    const oxfmtParser = oxfmtParserFor(language);
    if (oxfmtParser === null) return null;
    const [lhs, oxfmtParserLhs] = oxfmtParser;
    oxfmtFileName = oxfmtParserLhs;
    parser2 = lhs;
  } else if (isText(language, "angular-html")) {
    parser2 = letters("angular");
  } else {
    const parser = inferParser(language);
    if (parser === null) return null;
    parser2 = parser;
  }
  let inFragment: Pinned<Buf>;
  let code2: Bytes;
  if (isMdxJsx) {
    inFragment = concat(letters("<$>"), code, letters("</$>"));
    code2 = inFragment.bytes();
  } else {
    code2 = code;
  }
  // Prettier's parsers treat it as whitespace.
  const code3 = stripPrefixBytes(code2, BOM) ?? code2;
  // These parsers reject empty input as a syntax error. Only an empty whole file never reaches them.
  if (
    (isText(parser2, "json") || isText(parser2, "json5") || isText(parser2, "json-stringify") || isText(parser2, "graphql")) &&
    trimJsWhitespaceStart(code3).length === 0
  )
    return null;
  const base = pinned(options.clone());
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      LineEnding.Lf,
      Math.min(Math.max(width, 1), 0xffffffff) >>> 0,
      base.quoteStyle,
      base.jsxQuoteStyle,
      base.quoteProperties,
      base.trailingCommas,
      base.semicolons,
      base.arrowParentheses,
      base.bracketSpacing,
      base.bracketSameLine,
      base.attributePosition,
      base.expand,
      base.experimentalOperatorPosition,
      base.experimentalTernaries,
      base.embeddedLanguageFormatting,
      base.proseWrap,
      base.htmlWhitespaceSensitivity,
      base.vueIndentScriptAndStyle,
      base.svelte,
      /* filepath */ null,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      /* insertPragma */ false,
      /* requirePragma */ false,
      /* checkIgnorePragma */ false,
      /* isInMarkdown */ true,
      isMdxJsx,
      isSame(language, MDX_ES_SYNTAX),
      base.embeddedHtml,
      base.htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const out = pinned(new Buf());
  const parser = jsonParserFromName(parser2);
  let isDone: boolean;
  if (parser !== null) {
    isDone = !(
      failureOf(() => formatJsonFormat(code3, parser, options2, pinned(FormatJsonScratch.default()), out), ThrownFormatError) instanceof
      ThrownFormatError
    );
  } else {
    const parser = formatCssParserFromName(parser2);
    if (parser !== null) {
      isDone = !(
        failureOf(() => formatCssFormat(code3, parser, options2, pinned(FormatCssScratch.default()), out), ThrownFormatError) instanceof
        ThrownFormatError
      );
    } else {
      const parser = formatHtmlParserFromName(parser2);
      if (parser !== null) {
        isDone =
          options2.embeddedHtml &&
          !(
            failureOf(
              () => formatHtmlFormat(NOTHING, code3, parser, options2, pinned(FormatHtmlScratch.default()), out),
              ThrownFormatError,
            ) instanceof ThrownFormatError
          );
      } else if (isText(parser2, "graphql")) {
        isDone = !(
          failureOf(() => formatGraphqlFormat(code3, options2, pinned(FormatGraphqlScratch.default()), out), ThrownFormatError) instanceof
          ThrownFormatError
        );
      } else if (isText(parser2, "glimmer")) {
        isDone = !(
          failureOf(
            () => formatHandlebarsFormat(code3, options2, pinned(FormatHandlebarsScratch.default()), out),
            ThrownFormatError,
          ) instanceof ThrownFormatError
        );
      } else if (isText(parser2, "yaml")) {
        isDone = !(
          failureOf(() => formatYamlFormat(code3, options2, pinned(FormatYamlScratch.default()), out), ThrownFormatError) instanceof
          ThrownFormatError
        );
      } else if (isText(parser2, "svelte")) {
        const scratch = pinned(FormatSvelteScratch.default());
        isDone = !(
          failureOf(() => formatSvelteFormat(NOTHING, code3, options2, null, scratch, out), ThrownFormatError) instanceof ThrownFormatError
        );
      } else if (isText(parser2, "markdown") || isText(parser2, "mdx")) {
        const mode = new Mode(isInTemplate, isText(parser2, "mdx"));
        const scratch = pinned(Scratch.default());
        isDone = !(
          failureOf(() => formatIn(code3, options2, scratch, out, mode, formatBlock), ThrownFormatError) instanceof ThrownFormatError
        );
      } else {
        const path =
          oxfmtFileName.length !== 0
            ? oxfmtFileName
            : isText(parser2, "babel")
              ? letters("dummy.jsx")
              : isText(language, "tsx")
                ? letters("dummy.tsx")
                : letters("dummy.ts");
        const format = options2.formatJavascript;
        if (formatBlock !== null) isDone = formatBlock(path, code3, options2, out);
        else if (formatBlock === null && format !== null) isDone = format(path, code3, options2, out);
        else isDone = false;
      }
    }
  }
  return isDone ? out : null;
}

/** True if a comment with `@` and one of `pragmas` is at the start of `text`, after the front matter. */
function hasPragma(text: Bytes, pragmas: [Bytes, Bytes]): boolean {
  const frontMatter = formatFrontMatterParse(text);
  const content = cut(text, frontMatter !== null ? frontMatter.end : 0);
  const content2 = trimJsWhitespaceStart(content);
  const all: Lasting<Bytes[]> = [letters("<!--")];
  const open = all;
  const bytess: Lasting<Bytes[]> = [letters("-->")];
  const close = bytess;
  let holds: boolean;
  block: {
    // `<!-- @format -->`, `{/* @format */}`
    let rest = content2;
    for (const part of open) {
      const after = stripPrefixBytes(rest, part);
      if (after === null) {
        holds = false;
        break block;
      }
      rest = trimJsWhitespaceStart(after);
    }
    const f = (text: Bytes): usize | null => {
      const name = stripPrefix(text, "@");
      if (name === null) return null;
      let found: Bytes | null = null;
      for (const item of [pragmas[0], pragmas[1]] as const) {
        if (startsWith(name, item)) {
          found = item;
          break;
        }
      }
      return found !== null ? found.length + 1 : null;
    };
    const len = f(rest);
    if (len === null) {
      holds = false;
      break block;
    }
    rest = cut(rest, len);
    let found: boolean = true;
    for (const item of close) {
      const after = stripPrefixBytes(trimJsWhitespaceStart(rest), item);
      if (after !== null) {
        rest = after;
      } else {
        found = false;
        break;
      }
    }
    holds = found;
  }
  let holds2 = holds;
  if (!holds2) {
    const open = HAS_PRAGMA_TABLE;
    const close = HAS_PRAGMA_TABLE_2;
    block2: {
      let rest = content2;
      for (const part of open) {
        const after = stripPrefixBytes(rest, part);
        if (after === null) {
          holds2 = false;
          break block2;
        }
        rest = trimJsWhitespaceStart(after);
      }
      const f = (text: Bytes): usize | null => {
        const name = stripPrefix(text, "@");
        if (name === null) return null;
        let found: Bytes | null = null;
        for (const item of [pragmas[0], pragmas[1]] as const) {
          if (startsWith(name, item)) {
            found = item;
            break;
          }
        }
        return found !== null ? found.length + 1 : null;
      };
      const len = f(rest);
      if (len === null) {
        holds2 = false;
        break block2;
      }
      rest = cut(rest, len);
      let found: boolean = true;
      for (const item of close) {
        const after = stripPrefixBytes(trimJsWhitespaceStart(rest), item);
        if (after !== null) {
          rest = after;
        } else {
          found = false;
          break;
        }
      }
      holds2 = found;
    }
  }
  if (holds2) return true;
  // A comment with a line that's only the pragma, and that ends on a later line.
  if (!startsWithText(content2, "<!--")) return false;
  const iterator = split(content2, letters("\n"));
  const vec = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    vec.push(next);
  }
  let lines = vec.all();
  let found: boolean = false;
  for (;;) {
    const left = lines;
    if (left.length === 0) break;
    lines = subarray(left, 1);
    const leftLine = left[0];
    const line = trimJsWhitespaceStart(leftLine);
    const f = (text: Bytes): usize | null => {
      const name = stripPrefix(text, "@");
      if (name === null) return null;
      let bytes: Bytes | null = null;
      for (const item of [pragmas[0], pragmas[1]] as const) {
        if (startsWith(name, item)) {
          bytes = item;
          break;
        }
      }
      return bytes !== null ? bytes.length + 1 : null;
    };
    const lineF = f(line);
    if (lineF !== null) {
      const text = cut(line, lineF);
      if (text.every(x => isAsciiBlank(x))) {
        found = true;
        break;
      }
    }
  }
  if (!found) return false;
  let holds3: boolean = false;
  for (;;) {
    const left = lines;
    if (left.length === 0) break;
    lines = subarray(left, 1);
    const line = left[0];
    if (contains(line, letters("-->"))) {
      holds3 = true;
      break;
    }
  }
  return holds3;
}

/** Appends the formatted `text` to `out`. */
export function format(text: Bytes, options: Pinned<FormatOptions>, scratch: Pinned<Scratch>, out: Pinned<Buf>): void {
  formatWith(text, options, scratch, out, null);
}

/** The same. `formatBlock` replaces `FormatOptions.formatJavascript`. */
export function formatWith(
  text: Bytes,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
): void {
  formatIn(text, options, scratch, out, Mode.default(), formatBlock);
}

/** The same for MDX. */
export function formatMdxWith(
  text: Bytes,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
): void {
  "use inline";
  const mode = new Mode(false, true);
  formatIn(text, options, scratch, out, mode, formatBlock);
}

export class Mode implements Value {
  constructor(
    /** The document is for a JavaScript template. */
    readonly isInTemplate: boolean,
    readonly isMdx: boolean,
  ) {}

  static default(): Mode {
    return new Mode(false, false);
  }
}

function formatIn(
  text: Bytes,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  mode: Mode,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
): void {
  const first = startsWith(text, BOM) ? BOM.length : 0;
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  let text2 = cut(text, first);
  const base = pinned(options.clone());
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      lineEndingResolve(options.lineEnding, text2),
      base.lineWidth,
      base.quoteStyle,
      base.jsxQuoteStyle,
      base.quoteProperties,
      base.trailingCommas,
      base.semicolons,
      base.arrowParentheses,
      base.bracketSpacing,
      base.bracketSameLine,
      base.attributePosition,
      base.expand,
      base.experimentalOperatorPosition,
      base.experimentalTernaries,
      base.embeddedLanguageFormatting,
      base.proseWrap,
      base.htmlWhitespaceSensitivity,
      base.vueIndentScriptAndStyle,
      base.svelte,
      base.filepath,
      base.parser,
      base.rangeStart,
      base.rangeEnd,
      base.cursorOffset,
      base.insertPragma,
      base.requirePragma,
      base.checkIgnorePragma,
      base.isInMarkdown,
      base.isMdxJsx,
      base.isMdxEsSyntax,
      base.embeddedHtml,
      base.htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  // oxfmt hands MDX to its bundled Prettier and nothing comes back to it: the code inside is also formatted by
  // Prettier, and oxfmt-only features don't apply.
  if (mode.isMdx && flavorIsOxfmt(options2.flavor)) {
    options2.flavor = Flavor.Prettier;
    options2.sortImports = null;
    options2.jsdoc = null;
    options2.tailwind = null;
  }
  const isWhole = start <= first && end >= text.length;
  const normalized = pinned(new Buf());
  if (containsChar(text2, 13)) {
    writeWithLineEnding(text2, letters("\n"), normalized);
    text2 = normalized.bytes();
  }
  if (
    (start >= end && text2.length !== 0) ||
    (options2.requirePragma && !hasPragma(text2, [letters("format"), letters("prettier")])) ||
    (options2.checkIgnorePragma && hasPragma(text2, [letters("noformat"), letters("noprettier")]))
  ) {
    out.add(text);
    return;
  }
  out.add(cut(text, 0, first));
  // Nothing in Markdown can be formatted on its own.
  if (!isWhole) {
    writeWithLineEnding(text2, lineEndingAsBytes(options2.lineEnding), out);
    return;
  }
  const withPragma = pinned(new Buf());
  if (options2.insertPragma && !options2.requirePragma && !hasPragma(text2, [letters("format"), letters("prettier")])) {
    const frontMatter = formatFrontMatterParse(text2);
    const frontMatterEnd = frontMatter !== null ? frontMatter.end : 0;
    if (frontMatterEnd > 0) {
      withPragma.add(cut(text2, 0, frontMatterEnd));
      withPragma.addShort(0xa0an, 2);
    }
    withPragma.addText("<!-- @format -->\n\n");
    withPragma.add(cut(text2, frontMatterEnd));
    text2 = withPragma.bytes();
  }
  // Prettier's `coreFormat` trims what JavaScript counts as whitespace, so it turns a lone no-break space into an
  // empty file. Here only ASCII whitespace counts, and the no-break space stays.
  if (trimAsciiStart(text2).length === 0) return;
  const tree = scratch.tree;
  const result = withDocument_ResultUnitFormatErrorFn(text2, options2, tree, mode, formatBlock, document => {
    print(document, options2, text2, out);
  });
  if (result instanceof ThrownFormatError) throw result;
}

/** Calls `then` with the document for `text`, in which every line break is `\n`. */
export function withDocument(
  text: Bytes,
  options: Pinned<FormatOptions>,
  tree: Pinned<Tree>,
  mode: Mode,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
  then: (a: Doc) => boolean,
): boolean {
  const blanked = blankFrontMatter(text);
  const text2 = blanked !== null ? blanked.bytes() : text;
  const syntax: Syntax = mode.isMdx
    ? { kind: SyntaxKind.Mdx }
    : flavorIsOxfmt(options.flavor)
      ? { kind: SyntaxKind.WithDirectives }
      : { kind: SyntaxKind.Markdown };
  const root: u32 | null = markdownParseParse(text2, text, syntax, tree);
  if (root === null) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const preprocessor = pinned(
    new Preprocessor(
      text2,
      /* original */ text,
      /* wrapsLines */ options.proseWrap === ProseWrap.Always,
      mode.isMdx,
      /* isForOxfmt */ flavorIsOxfmt(options.flavor),
      tree,
      /* tabWidth */ options.indentWidth,
      /* stackCheck */ checkForTree(),
      /* isNestedTooDeeply */ false,
    ),
  );
  preprocessor.run(root);
  if (preprocessor.isNestedTooDeeply) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const formatsEmbedded = options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto;
  const embed = (embedded: Embedded): Pinned<Buf> | null => {
    if (formatsEmbedded) {
      const width = embedded.width;
      const isInTemplate = mode.isInTemplate;
      return formatEmbedded(embedded.language, embedded.code, width, options, isInTemplate, formatBlock);
    }
    return null;
  };
  const printer = pinned(
    new Printer(
      text2,
      /* original */ text,
      tree,
      options,
      embed,
      mode.isInTemplate,
      mode.isMdx,
      /* indentation */ 0,
      /* isInLabel */ false,
      /* firstOfRun */ new Vec<u32>(),
      Stack.forTree(),
      /* failure */ null,
    ),
  );
  const document = printer.print(root);
  const failure = printer.failure;
  if (printer.stack.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  if (failure !== null) throw new ThrownFormatError(failure);
  return then(document);
}

/** Calls `then` with the document for `text`, in which every line break is `\n`. */
function withDocument_ResultUnitFormatErrorFn(
  text: Bytes,
  options: Pinned<FormatOptions>,
  tree: Pinned<Tree>,
  mode: Mode,
  formatBlock: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
  then: (a: Doc) => void,
): true | ThrownFormatError {
  const blanked = blankFrontMatter(text);
  const text2 = blanked !== null ? blanked.bytes() : text;
  const syntax: Syntax = mode.isMdx
    ? { kind: SyntaxKind.Mdx }
    : flavorIsOxfmt(options.flavor)
      ? { kind: SyntaxKind.WithDirectives }
      : { kind: SyntaxKind.Markdown };
  const root: u32 | null = markdownParseParse(text2, text, syntax, tree);
  if (root === null) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const preprocessor = pinned(
    new Preprocessor(
      text2,
      /* original */ text,
      /* wrapsLines */ options.proseWrap === ProseWrap.Always,
      mode.isMdx,
      /* isForOxfmt */ flavorIsOxfmt(options.flavor),
      tree,
      /* tabWidth */ options.indentWidth,
      /* stackCheck */ checkForTree(),
      /* isNestedTooDeeply */ false,
    ),
  );
  preprocessor.run(root);
  if (preprocessor.isNestedTooDeeply) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  const formatsEmbedded = options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto;
  const embed = (embedded: Embedded): Pinned<Buf> | null => {
    if (formatsEmbedded) {
      const width = embedded.width;
      const isInTemplate = mode.isInTemplate;
      return formatEmbedded(embedded.language, embedded.code, width, options, isInTemplate, formatBlock);
    }
    return null;
  };
  const printer = pinned(
    new Printer(
      text2,
      /* original */ text,
      tree,
      options,
      embed,
      mode.isInTemplate,
      mode.isMdx,
      /* indentation */ 0,
      /* isInLabel */ false,
      /* firstOfRun */ new Vec<u32>(),
      Stack.forTree(),
      /* failure */ null,
    ),
  );
  const document = printer.print(root);
  const failure = printer.failure;
  if (printer.stack.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  if (failure !== null) throw new ThrownFormatError(failure);
  return failureOf(() => then(document), ThrownFormatError);
}
