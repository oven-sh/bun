"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripSuffix } from "../../../../rust/buf.ts";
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
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../../../rust/core.ts";
import { Formatter, shownFloat64 } from "../../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../../rust/highway.ts";
import { saturatingAddU32, saturatingAddU64, saturatingSubU64 } from "../../../../rust/integers.ts";
import { type One, boxed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec, madeTimes, mappedList, only, pinned, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { Relaxed, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import { Data, Kind0, Location, MetadataKind, Msg } from "../../../ast/index.ts";
import { BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT } from "../../../bun-core/env-var.ts";
import { Elapsed, isStdinTty } from "../../../bun-core/output.ts";
import { immutableLastIndexOfChar, indexOf, indexOfAny, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { utf8DecodedLenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceBy } from "../../../collections/index-sort.ts";
import { OfBuf, OfU64AndU64 } from "../../../common/manuals.ts";
import { ThrownFatal, ThrownInvalidOption, ThrownVecU8 } from "../../../common/records.ts";
import { IS_TYPESCRIPT_PATH_TABLE, OF_TEXT_TABLE } from "../../../common/tables.ts";
import { Scratch as FormatCssScratch, format as formatCssFormat } from "../../../format/css/index.ts";
import { cursorInFormattedText } from "../../../format/cursor.ts";
import { Scratch as FormatGraphqlScratch, format as formatGraphqlFormat } from "../../../format/graphql/index.ts";
import { Scratch as FormatHandlebarsScratch, format as formatHandlebarsFormat, hasSameMeaning } from "../../../format/handlebars/index.ts";
import {
  Scratch as FormatHtmlScratch,
  formatWith as formatHtmlFormatWith,
  hasSameContent as formatHtmlHasSameContent,
  syntaxError as formatHtmlSyntaxError,
} from "../../../format/html/index.ts";
import { isProbablyJsx } from "../../../format/html/js.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError, equalsFormatError } from "../../../format/index.ts";
import { Scratch as IrRunScratch } from "../../../format/ir/run.ts";
import { isParsedByBabelFlow, mayHaveCommentTypes, uncommented } from "../../../format/js/print/flow.ts";
import { Scratch as JsSettledScratch, Verdict, settledCheck } from "../../../format/js/settled/index.ts";
import { type SortImports, sortedText } from "../../../format/js/sort-imports/index.ts";
import { Scratch as FormatJsonScratch, format as formatJsonFormat } from "../../../format/json/index.ts";
import { Scratch as FormatMarkdownScratch, formatMdxWith, formatWith as formatMarkdownFormatWith } from "../../../format/markdown/index.ts";
import {
  ArrowParentheses,
  AttributePosition,
  type Code,
  DebugComments,
  EmbeddedLanguageFormatting,
  Expand,
  Flavor as FormatOptionsFlavor,
  FormatOptions,
  Goal as FormatOptionsGoal,
  HtmlWhitespaceSensitivity,
  InHtml,
  IndentStyle,
  LineEnding,
  OperatorPosition,
  type Part as FormatOptionsPart,
  PartError,
  ProseWrap,
  QuoteProperties,
  QuoteStyle,
  Semicolons,
  SvelteOptions,
  ThrownPartError,
  TrailingCommas,
  bracketSpacingDefault,
  flavorIsOxfmt,
  indentWidthDefault,
  lineWidthDefault,
} from "../../../format/options.ts";
import { BeforeParsingKind, beforeParsing } from "../../../format/pragma.ts";
import { formatWithCursor } from "../../../format/range.ts";
import {
  Scratch as FormatSvelteScratch,
  type Unformatted as FormatSvelteUnformatted,
  format as formatSvelteFormat,
  hasSameContent as formatSvelteHasSameContent,
} from "../../../format/svelte/index.ts";
import { type SyntaxError, messageText } from "../../../format/syntax-error.ts";
import type { Tailwind } from "../../../format/tailwind.ts";
import { format as formatTomlFormat, syntaxError as formatTomlSyntaxError } from "../../../format/toml/index.ts";
import { ThrownVerifyDifference } from "../../../format/verify.ts";
import { Program, Scratch as VerifyTreeScratch, compare } from "../../../format/verify/tree.ts";
import { Scratch as FormatYamlScratch, format as formatYamlFormat } from "../../../format/yaml/index.ts";
import { newFile, new_GrowableGrowable, new_InArenaInArena, withText } from "../../ast/index.ts";
import { How as DriverDoctorHow, watching } from "../doctor.ts";
import { LogLevel, type Options, logLevelCmp } from "./cli.ts";
import {
  type Config,
  Configs,
  Flavor as FmtConfigFlavor,
  May,
  type Plugins,
  Resolved,
  type Scope,
  isBuiltInPlugin,
  isInvalidValue,
  isMissingPlugin,
} from "./config.ts";
import { Sorted, doctorReport } from "./doctor.ts";
import {
  type Expanded,
  ExpandedKind,
  type FilesKind,
  FilesKindKind,
  Ignored,
  Language,
  Meanwhile,
  type Target,
  When,
  expand as fmtFilesExpand,
  expandAsOxfmt,
  isGenerated,
  isSvelteForOxfmt,
  isToml,
  kindFromParser,
  kindWithOptions,
  languageForOxfmt,
  languageOf as fmtFilesLanguageOf,
  parserByInterpreter,
} from "./files.ts";
import { Prettier, describe as fmtPrettierDescribe, isInstalled } from "./prettier.ts";
import { onlyWhereSorted } from "./tailwind.ts";
import { LinkKind, describe as driverFsDescribe, linkKindAndSize, readStdin as driverFsReadStdin, writeAtomically } from "../fs.ts";
import { Files, onlyStdinConflictError, read } from "../git.ts";
import { FORMAT } from "../init.ts";
import { type Environment, Outcome, Pool } from "../run.ts";
import { HEAVY } from "../../js-plugin/engine.ts";
import { ThrownUnformatted, UnformattedKind } from "../../js-plugin/prettier.ts";
import { Notation, parseAs } from "../../json.ts";
import {
  type Global,
  InferGlobals,
  LANGUAGE_OPTIONS_LATEST_ECMA_VERSION,
  LanguageOptions,
  type ParseOptions,
  Parser,
  SourceType,
} from "../../language.ts";
import { TypesInJavaScript, isFlowFile, oxfmtRejection, prettierRejection } from "../../linter/syntax/index.ts";
import { basename, dirname, fromNative, relative, resolve, toNative } from "../../paths.ts";
import type { Meta } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineText, position } from "../../source.ts";
import { endsWithIgnoreAsciiCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref, cowDeref2, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { DURATION_ZERO, type Duration } from "../../../model/core/time.ts";
import "../../../model/rustc-hash.ts";
import { useDedicatedPool } from "../../../model/sema-driver.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { ThreadId } from "../../../model/std/thread/id.ts";
import type { Instant } from "../../../model/std/time.ts";
import {
  AtomInternerAsIntern,
  type Intern,
  type InternForAll,
  Interner,
  InternerPerThread,
  InternerPerThreadAsIntern,
} from "../../../sema/atom.ts";
import { BindOptions, type BoundInGrowable, Recycled, bind } from "../../../sema/bind/index.ts";
import { bindForFormatIn, tryBindForFormatIn } from "../../../sema/bind/parents.ts";
import type { Diagnostic } from "../../../sema/hir.ts";
import { JsonKind, jsonEq } from "../../../sema/json.ts";
import { format as messagesFormat, message as semaMessagesMessage } from "../../../sema/messages.ts";
import { Goal as ParserGoal, Part as SemaParserPart } from "../../../sema/parser/index.ts";
import {
  Parts,
  type Summary,
  SummaryKind,
  ThrownSummarizePartError,
  summaryIntoArena,
  withSummaryInPlace,
  withSummaryInPlace_ResultVecU8AndOptionU32FmtFailureFn,
  withSummaryInPlace_UnitFn,
} from "../../../sema/parser/summarize.ts";
import { Dialect } from "../../../sema/resolve.ts";
import { Session } from "../../../sema/session.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { GuardedBy, GuardedBy2 } from "../../../threading/guarded.ts";
import { hash } from "../../../wyhash/index.ts";
import { Bands } from "../bands.ts";

const PARSER_WITHOUT_FILES: Bytes = letters(
  "--parser without files formats standard input, and nothing is piped in\n  Pipe the code in, or name the files to format.",
);

const PLUGIN_HAS_NO: Bytes = letters("--plugin has no effect because bun fmt does not load Prettier plugins");

const INSTALL_PRETTIER_AND: Bytes = letters(
  "\n  Install prettier and every plugin in your config, and bun fmt will use them for these files.",
);

const CANNOT_USE_PARSER: Bytes = letters("Cannot use --parser svelte while Svelte is off (--no-svelte, or svelte = false in bunfig.toml).");

const THE_FORMATTER_FAILED: Bytes = letters("The formatter failed, so this file was not formatted. This is a bug in Bun");

const SYNTAXES_TO_TRY_TABLE: Lasting<Bytes[]> = [letters("stdin.ts"), letters("stdin.tsx")];

const SYNTAXES_TO_TRY_STDIN_TSX_ETC: Lasting<Bytes[]> = [letters("stdin.tsx"), letters("stdin.ts")];

const NESTED_TOO_DEEPLY: Bytes = bytesOf("The code is nested too deeply");

const TOO_LONG: Bytes = bytesOf("The formatted code is too long for a string");

const MAKE_IT_A_WARNING: Bytes = bytesOf("\n  Use --allow-unsupported to make this a warning.");

/** An error or warning about a file's text, with its location. */
export class Problem implements Value {
  constructor(
    readonly message: Pinned<Buf>,
    readonly at: SourcePosition | null,
  ) {}

  /** A problem with the whole file, so it has no location. */
  static new(message: Bytes): Problem {
    return new Problem(Buf.of(message), null);
  }

  /** For JavaScript and TypeScript, where U+2028 also ends a line. `offset` is the parser's offset. */
  static inFile(file: File, message: Bytes, offset: u32): Problem {
    "use cold";
    const at = position(file, offset);
    return new Problem(Buf.of(message), new SourcePosition(at.line, (at.column + 1) >>> 0, Buf.of(lineText(file, at.line))));
  }

  /** For every other language. `offset` is a byte offset in `text`, not counting a byte order mark. */
  static withAt(text: Bytes, message: Bytes, offset: u32): Problem {
    "use cold";
    return PositionFinder.new(text).problem(message, offset);
  }

  /** Prints it like every other Bun error: the line, a caret, the message and the location. */
  print(displayName: Bytes, kind: Kind0, colors: boolean): Buf {
    const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(this.message.clone()) };
    const buffer = pinned(Buf.of(displayName));
    const sourcePosition = this.at;
    const line = sourcePosition !== null ? sourcePosition.line | 0 : -1;
    const sourcePosition2 = this.at;
    const column = sourcePosition2 !== null ? sourcePosition2.column | 0 : -1;
    const sourcePosition3 = this.at;
    let lineText: Bytes | null;
    if (sourcePosition3 !== null) {
      const buffer = pinned(sourcePosition3.lineText.clone());
      lineText = buffer.bytes();
    } else {
      lineText = null;
    }
    const message = new Msg(
      kind,
      new Data(
        text,
        new Location(/* file */ buffer.bytes(), /* namespace */ letters("file"), lineText, /* length */ 0, /* offset */ 0, line, column),
      ),
      { kind: MetadataKind.Build },
      /* notes */ [],
      /* redactSensitiveInformation */ false,
    );
    let printed: string = "";
    let x: true | null;
    if (colors) {
      const ref = new Ref<string>(printed);
      const result = message.writeFormatString(ref, true);
      printed = ref.value;
      x = result;
    } else {
      const ref = new Ref<string>(printed);
      const result = message.writeFormatString(ref, false);
      printed = ref.value;
      x = result;
    }
    printed += "\n\n";
    return Buf.ofText(printed);
  }
}

class SourcePosition implements Value {
  constructor(
    readonly line: u32,
    /** 1-based, in UTF-16 code units, like everywhere else in Bun. */
    readonly column: u32,
    readonly lineText: Pinned<Buf>,
  ) {}
}

/**
 * Converts offsets in a text to lines and columns. Offsets requested in ascending order cost one pass over the text in
 * total. A line's text is attached only to the first problem on it, so the output can't grow beyond the text plus the
 * messages.
 */
class PositionFinder implements Value {
  constructor(
    public text: Bytes,
    public line: u32,
    public lineStart: usize,
    /** Line breaks have been searched for up to this offset. */
    public searched: usize,
    /** The offset the current line has been measured up to, and its length so far in UTF-16 code units. */
    public measured: [usize, u32],
    /** The last line whose text was shown. */
    public lastShownLine: u32,
  ) {}

  become(this: Pinned<PositionFinder>, other: PositionFinder): void {
    this.text = other.text;
    this.line = other.line;
    this.lineStart = other.lineStart;
    this.searched = other.searched;
    this.measured = other.measured;
    this.lastShownLine = other.lastShownLine;
  }

  static new(text: Bytes): PositionFinder {
    "use inline";
    return new PositionFinder(
      withoutUtf8Bom(text),
      /* line */ 1,
      /* lineStart */ 0,
      /* searched */ 0,
      /* measured */ [0, 0],
      /* lastShownLine */ 0,
    );
  }

  /** `offset` is a byte offset in the text, not counting a byte order mark. */
  problem(this: Pinned<PositionFinder>, message: Bytes, offset: u32): Problem {
    const end = Math.min(this.text.length, offset);
    const text = this.text;
    if (end < this.searched) this.become(PositionFinder.new(text));
    for (;;) {
      const found = indexOfAny(cut(text, this.searched, end), letters("\n\r"));
      if (found === null) break;
      this.searched += found + 1;
      // In `\r\n`, the `\n` ends the line.
      if (text[this.searched - 1] === 10 || !(this.searched < text.length && text[this.searched] === 10)) {
        this.line = (this.line + 1) >>> 0;
        this.lineStart = this.searched;
        this.measured = [this.searched, 0];
      }
    }
    this.searched = end;
    const more = utf8DecodedLenUtf16(cut(text, this.measured[0], end));
    this.measured = [end, (this.measured[1] + more) >>> 0];
    const old = this.lastShownLine;
    this.lastShownLine = this.line;
    const x = old === this.line;
    let lineText: Bytes;
    if (x) {
      lineText = OF_TEXT_TABLE;
    } else {
      const rest = cut(text, this.lineStart);
      lineText = cut(rest, 0, indexOfAny(rest, letters("\n\r")) ?? rest.length);
    }
    return new Problem(Buf.of(message), new SourcePosition(this.line, (this.measured[1] + 1) >>> 0, Buf.of(lineText)));
  }
}

/** Why a file wasn't formatted. */
export const enum FailureKind {
  Syntax,
  /** A formatter bug: it couldn't print the file. */
  Bug,
  /** `--debug-check` found that the formatted output doesn't mean the same as the file. */
  Changed,
  /** TOML that can't be parsed, with the error. oxfmt silently skips such a file, so it isn't an error. */
  Unread,
}
export type Failure =
  | { readonly kind: FailureKind.Syntax; readonly value: Problem }
  | { readonly kind: FailureKind.Bug }
  | { readonly kind: FailureKind.Changed; readonly value: string }
  | { readonly kind: FailureKind.Unread; readonly value: Problem };

/** The error for the file `displayName` when Tailwind was asked and some class orders are still unknown. */
function unknownClassOrderError(displayName: Bytes): Buf {
  "use inline";
  return concat(displayName, letters(": sortTailwindcss could not find the order of some classes."));
}

/** Returns `.svelte` for `src/a.svelte`, or the whole file name if it has no extension. */
export function extensionOrName(path: Bytes): Bytes {
  "use inline";
  const name = basename(path);
  const lastIndex = immutableLastIndexOfChar(name, ch("."));
  return lastIndex !== null ? cut(name, lastIndex) : name;
}

/** Prettier's message for an unknown parser. */
function cannotResolveParser(parser: Bytes): Buf {
  "use inline";
  return concat(letters("Couldn't resolve parser \""), parser, letters('".'));
}

/** The error for passing `--parser` together with a directory. */
function cannotForceParserOn(directoryArgument: Bytes, parser: Bytes): Buf {
  let extension: Bytes | null;
  if (isText(parser, "typescript") || isText(parser, "babel-ts") || isText(parser, "oxc-ts")) {
    extension = letters("ts");
  } else if (isText(parser, "markdown") || isText(parser, "remark")) {
    extension = letters("md");
  } else if (isText(parser, "glimmer")) {
    extension = letters("hbs");
  } else if (isText(parser, "json-stringify")) {
    extension = letters("json");
  } else if (isText(parser, "angular") || isText(parser, "lwc")) {
    extension = letters("html");
  } else if (startsWithText(parser, "__")) {
    extension = null;
  } else {
    const kind = kindFromParser(parser);
    if (kind !== null && kind.kind === FilesKindKind.Script) {
      extension = letters("js");
    } else {
      // The other parsers are named after their extension: css, json5, yaml, vue, graphql.
      extension = parser;
    }
  }
  const text = pinned(concat(letters("--parser "), parser, letters(' would read every file in "')));
  text.add(concat(directoryArgument, letters('" as '), parser).bytes());
  if (extension === null) {
    text.addText("\n  Name the files, or use a glob.");
    return text.moved();
  }
  const directory = pinned(fromNative(directoryArgument));
  const directory2 = stripSuffix(directory.bytes(), "/") ?? directory.bytes();
  const base =
    (directory2.length === 1 && directory2[0] === ch(".")) || directory2.length === 0
      ? pinned(new Buf())
      : pinned(concat(directory2, letters("/")));
  text.addText("\n  Name the files, or use a glob: bun fmt --parser ");
  text.add(concat(parser, letters(' "'), base.bytes(), letters("**/*."), extension, letters('"')).bytes());
  return text.moved();
}

/** Reads all of standard input. `Err` is the message to print. */
function readStdin(): Buf {
  let result: Pinned<Buf>;
  try {
    result = driverFsReadStdin();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(concat(letters("Cannot read standard input: "), driverFsDescribe(e.error).bytes()));
  }
  return result.moved();
}

/** Code from standard input. */
class Piped implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    /** Its name in error messages. */
    readonly displayName: Bytes,
    /** The file names to parse it as. The first one that parses wins. */
    readonly paths: Lasting<Bytes[]>,
  ) {}
}

/**
 * `Piped.paths` for code that has no file name. These only tell the parser which syntax to expect. No config ever
 * sees them. Prettier's TypeScript parsers use the extension to decide whether JSX is allowed, and try both without
 * one.
 */
function syntaxesToTry(parser: Bytes, text: Bytes): Lasting<Bytes[]> {
  if ((isText(parser, "typescript") || isText(parser, "oxc-ts")) && !isProbablyJsx(text)) return SYNTAXES_TO_TRY_TABLE;
  if (isText(parser, "typescript") || isText(parser, "oxc-ts") || isText(parser, "babel-ts")) return SYNTAXES_TO_TRY_STDIN_TSX_ETC;
  const kind = kindFromParser(parser);
  if (kind !== null && kind.kind === FilesKindKind.Script) return [letters("stdin.js")];
  return [NOTHING];
}

/**
 * The `isScript` values to parse the file at `path` with, in order, until one parses without errors. Like Prettier's
 * parsers, it tries a module first, then a script.
 */
function scriptModes(path: Bytes): Lasting<boolean[]> {
  "use inline";
  if (endsWithIgnoreAsciiCase(path, letters(".mjs")) || endsWithIgnoreAsciiCase(path, letters(".mts"))) return [false];
  if (endsWithIgnoreAsciiCase(path, letters(".cjs")) || endsWithIgnoreAsciiCase(path, letters(".cts"))) return [true];
  return [false, true];
}

/** How a file is parsed and formatted. */
class How implements Value {
  constructor(
    readonly path: Bytes,
    readonly isScript: boolean,
    /** Parse it as Flow. */
    readonly isFlow: boolean,
    readonly resolved: Pinned<Resolved>,
    readonly verifies: boolean,
    /** Interns the names in a file with syntax errors. They're freed when the run ends. */
    readonly atoms: Intern,
    /** Allocations shared by all files, freed when the run ends. */
    readonly memory: Pinned<Session>,
  ) {}

  /** Returns the language, dialect and parse options for the file. */
  languageAndDialect(): [Pinned<LanguageOptions>, Dialect, ParseOptions] {
    const path = this.path;
    const isTypescript = IS_TYPESCRIPT_PATH_TABLE.some(x => endsWithIgnoreAsciiCase(path, x));
    const isOxfmt = flavorIsOxfmt(this.resolved.options.flavor);
    // oxfmt uses oxc's parser, like oxlint.
    const language = pinned(
      new LanguageOptions(
        LANGUAGE_OPTIONS_LATEST_ECMA_VERSION,
        this.isScript ? SourceType.Script : SourceType.Module,
        new Vec<[Bytes, Global]>(),
        /* enabledOwnGlobals */ new Vec<Bytes>(),
        new Vec<[Bytes, Global]>(),
        /* envs */ new Vec<Bytes>(),
        new Vec<[Bytes, Global]>(),
        isTypescript ? Parser.TypeScript : Parser.Espree,
        /* isBabel */ false,
        /* globalReturn */ false,
        /* impliedStrict */ false,
        /* jsx */ false,
        /* parserSourceType */ null,
        /* lib */ null,
        /* jsxPragma */ letters("React"),
        /* jsxFragmentName */ null,
        /* emitDecoratorMetadata */ false,
        /* experimentalDecorators */ false,
        /* wantsTypes */ false,
        /* rejectsWhatParserRejects */ !isOxfmt,
        /* isOxlint */ false,
        /* hasNoForeignConfig */ false,
        /* withoutModuleSyntax */ null,
        /* hasOxcScopes */ false,
        /* rulesMissingInOxlint */ new Vec<Pinned<Meta>>(),
        /* hasRuleThatRequiresTypes */ false,
        /* parserTracksNames */ false,
        /* eslint8 */ null,
        /* eslintMajor */ 10,
        /* withoutModules */ false,
        /* infersGlobals */ InferGlobals.No,
        /* parserOptions */ { kind: JsonKind.Null },
        /* settings */ { kind: JsonKind.Null },
        /* configGlobals */ null,
      ),
    );
    const options = language.parseOptions(path);
    const dialect =
      this.isFlow && isParsedByBabelFlow(this.resolved.options, path)
        ? Dialect.getFlow(this.isScript)
        : this.isFlow
          ? Dialect.flowParser(this.isScript)
          : !(this.isFlow as boolean) && isOxfmt
            ? options.dialect
            : Dialect.getBabel(this.isScript);
    return [language, dialect, options];
  }
}

/** Parses `text` and calls `then` with the tree and the interner that owns its names. */
function withTree<R>(how: How, text: Bytes, then: (a: Summary, b: Intern, c: Pinned<LanguageOptions>) => R): R {
  const [language, dialect, options]: [Pinned<LanguageOptions>, Dialect, ParseOptions] = how.languageAndDialect();
  // These atoms are local to the file and mean nothing in another file.
  return withSummaryInPlace<R>(
    dialect,
    [true, how.memory],
    how.path,
    options.scriptKind,
    text,
    how.atoms.forCurrentThread(),
    options.experimentalDecorators,
    options.everyFileIsAModule,
    true,
    (summary, atoms) => then(summary, atoms, language),
  );
}

/** Parses `text` and calls `then` with the tree and the interner that owns its names. */
function withTree_ResultVecU8AndOptionU32FmtFailureFn(
  how: How,
  text: Bytes,
  then: (a: Summary, b: Intern, c: Pinned<LanguageOptions>) => [Pinned<Buf>, u32 | null],
): [Pinned<Buf>, u32 | null] {
  const [language, dialect, options]: [Pinned<LanguageOptions>, Dialect, ParseOptions] = how.languageAndDialect();
  // These atoms are local to the file and mean nothing in another file.
  return withSummaryInPlace_ResultVecU8AndOptionU32FmtFailureFn(
    dialect,
    [true, how.memory],
    how.path,
    options.scriptKind,
    text,
    how.atoms.forCurrentThread(),
    options.experimentalDecorators,
    options.everyFileIsAModule,
    true,
    (summary, atoms) => then(summary, atoms, language),
  );
}

/** Parses `text` and calls `then` with the tree and the interner that owns its names. */
function withTree_UnitFn(how: How, text: Bytes, then: (a: Summary, b: Intern, c: Pinned<LanguageOptions>) => void): void {
  const [language, dialect, options]: [Pinned<LanguageOptions>, Dialect, ParseOptions] = how.languageAndDialect();
  // These atoms are local to the file and mean nothing in another file.
  withSummaryInPlace_UnitFn(
    dialect,
    [true, how.memory],
    how.path,
    options.scriptKind,
    text,
    how.atoms.forCurrentThread(),
    options.experimentalDecorators,
    options.everyFileIsAModule,
    true,
    (summary, atoms) => {
      then(summary, atoms, language);
    },
  );
}

/** Parses `text` and calls `then` with the file, its tree if `how.verifies`, and its first error. */
function withFile_OptionVecU8Fn(
  how: How,
  text: Bytes,
  then: (a: File, b: Pinned<Program> | null, c: ParseErrors) => Pinned<Buf> | null,
): Pinned<Buf> | null {
  const { path, memory: session } = how;
  return withTree<Pinned<Buf> | null>(how, text, (summary, atoms, language) => {
    // Telling which imports are used needs symbols.
    const sortImports = how.resolved.options.sortImports;
    const needsSymbols = sortImports !== null && sortImports.needsSymbols();
    using recycled = pinned(Recycled.forCurrentThread());
    // Use the tree in place, where the parser built it, if that's enough.
    if (!needsSymbols) {
      if (summary.kind === SummaryKind.InPlace) {
        const hir = summary.value;
        const bound = tryBindForFormatIn(hir, recycled);
        if (bound !== null) {
          const file = withText(new_GrowableGrowable(path, hir, bound, atoms, language, null), text);
          const program: Pinned<Program> | null = how.verifies ? Program.new(hir, text, atoms) : null;
          return then(file, program, new ParseErrors(hir.diagnostics.length > 0 ? hir.diagnostics.room[0] : null, hir.ranOutOfStack));
        }
      }
    }
    const hir = summaryIntoArena(summary, [true, session]);
    hir.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ true,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      /* runtime */ null,
    );
    const program: Pinned<Program> | null = how.verifies ? Program.new_2(hir, text, atoms) : null;
    if (needsSymbols) {
      const bound = bind(hir, bindOptions, atoms);
      const room = new_InArenaInArena(path, hir, bound, atoms, language, null);
      const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
      return then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
    }
    const bound = bindForFormatIn(hir, bindOptions, atoms, recycled);
    const room = newFile(path, hir, bound, atoms, language, null);
    const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    return then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
  });
}

/** Parses `text` and calls `then` with the file, its tree if `how.verifies`, and its first error. */
function withFile_ResultVecU8AndOptionU32FmtFailureFn(
  how: How,
  text: Bytes,
  then: (a: File, b: Pinned<Program> | null, c: ParseErrors) => [Pinned<Buf>, u32 | null],
): [Pinned<Buf>, u32 | null] {
  const { path, memory: session } = how;
  return withTree_ResultVecU8AndOptionU32FmtFailureFn(how, text, (summary, atoms, language) => {
    // Telling which imports are used needs symbols.
    const sortImports = how.resolved.options.sortImports;
    const needsSymbols = sortImports !== null && sortImports.needsSymbols();
    using recycled = pinned(Recycled.forCurrentThread());
    // Use the tree in place, where the parser built it, if that's enough.
    if (!needsSymbols) {
      if (summary.kind === SummaryKind.InPlace) {
        const hir = summary.value;
        const bound = tryBindForFormatIn(hir, recycled);
        if (bound !== null) {
          const file = withText(new_GrowableGrowable(path, hir, bound, atoms, language, null), text);
          const program: Pinned<Program> | null = how.verifies ? Program.new(hir, text, atoms) : null;
          return then(file, program, new ParseErrors(hir.diagnostics.length > 0 ? hir.diagnostics.room[0] : null, hir.ranOutOfStack));
        }
      }
    }
    const hir = summaryIntoArena(summary, [true, session]);
    hir.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ true,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      /* runtime */ null,
    );
    const program: Pinned<Program> | null = how.verifies ? Program.new_2(hir, text, atoms) : null;
    if (needsSymbols) {
      const bound = bind(hir, bindOptions, atoms);
      const room = new_InArenaInArena(path, hir, bound, atoms, language, null);
      const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
      return then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
    }
    const bound = bindForFormatIn(hir, bindOptions, atoms, recycled);
    const room = newFile(path, hir, bound, atoms, language, null);
    const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    return then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
  });
}

/** Parses `text` and calls `then` with the file, its tree if `how.verifies`, and its first error. */
function withFile(how: How, text: Bytes, then: (a: File, b: Pinned<Program> | null, c: ParseErrors) => void): void {
  const { path, memory: session } = how;
  withTree_UnitFn(how, text, (summary, atoms, language) => {
    // Telling which imports are used needs symbols.
    const sortImports = how.resolved.options.sortImports;
    const needsSymbols = sortImports !== null && sortImports.needsSymbols();
    using recycled = pinned(Recycled.forCurrentThread());
    // Use the tree in place, where the parser built it, if that's enough.
    if (!needsSymbols) {
      if (summary.kind === SummaryKind.InPlace) {
        const hir = summary.value;
        const bound = tryBindForFormatIn(hir, recycled);
        if (bound !== null) {
          const file = withText(new_GrowableGrowable(path, hir, bound, atoms, language, null), text);
          const program: Pinned<Program> | null = how.verifies ? Program.new(hir, text, atoms) : null;
          then(file, program, new ParseErrors(hir.diagnostics.length > 0 ? hir.diagnostics.room[0] : null, hir.ranOutOfStack));
          return;
        }
      }
    }
    const hir = summaryIntoArena(summary, [true, session]);
    hir.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ true,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      /* runtime */ null,
    );
    const program: Pinned<Program> | null = how.verifies ? Program.new_2(hir, text, atoms) : null;
    if (needsSymbols) {
      const bound = bind(hir, bindOptions, atoms);
      const room = new_InArenaInArena(path, hir, bound, atoms, language, null);
      const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
      then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
      return;
    }
    const bound = bindForFormatIn(hir, bindOptions, atoms, recycled);
    const room = newFile(path, hir, bound, atoms, language, null);
    const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    then(room, program, new ParseErrors(all.length > 0 ? all[0] : null, hir.ranOutOfStack || bound.ranOutOfStack));
    return;
  });
}

/** The parser's and binder's errors for a file. */
class ParseErrors implements Value {
  constructor(
    readonly firstError: Pinned<Diagnostic> | null,
    /** The stack ran out, so nothing else is known about the file. */
    readonly isNestedTooDeeply: boolean,
  ) {}
}

function syntaxError(file: File, first: Pinned<Diagnostic> | null): Problem {
  const message = pinned(new Buf());
  let diagnostic: [Pinned<Diagnostic>, string] | null;
  if (first !== null) {
    const f = (it: Pinned<Diagnostic>): [Pinned<Diagnostic>, string] | null => {
      const category = semaMessagesMessage(it.code);
      if (category === null) return null;
      return [it, category[1]];
    };
    diagnostic = f(first);
  } else {
    diagnostic = null;
  }
  if (diagnostic !== null) {
    const [diagnostic2, text] = diagnostic;
    messagesFormat(message, text, diagnostic2.args);
  } else {
    message.addText("Unexpected token");
  }
  return Problem.inFile(file, message.bytes(), first !== null ? first.start : 0);
}

/** For code that isn't JavaScript or TypeScript. */
function syntaxErrorAt(text: Bytes, given: SyntaxError): Problem {
  "use cold";
  const { first: message, second: offset } = given;
  return Problem.withAt(text, bytesNear(messageText(message)), offset);
}

const MOST_ROOM_KEPT: usize = 0x400000;

/** Buffers allocated while formatting a file and reused for the next one. */
export class Scratches {
  /** Where the last file was read to */
  roomForText: Bytes = NOTHING;
  private readonly roomsForOutput: Inline<Lasting<Bytes[]>, 3> = [NOTHING, NOTHING, NOTHING];
  private readonly outputs: Inline<Lasting<(Pinned<Buf> | null)[]>, 3> = [null, null, null];
  /** How many of them are in use */
  outputsLent: u32 = 0;

  constructor(
    readonly js: Inline<Pinned<IrRunScratch>>,
    readonly settled: Inline<Pinned<JsSettledScratch>>,
    /** What's already formatted is formatted too. */
    public ignoresSettled: boolean,
    /** What the last result that didn't need the whole file formatted was made from. */
    public verdict: Verdict | null,
    readonly json: Inline<Pinned<FormatJsonScratch>>,
    readonly css: Inline<Pinned<FormatCssScratch>>,
    readonly graphql: Inline<Pinned<FormatGraphqlScratch>>,
    readonly handlebars: Inline<Pinned<FormatHandlebarsScratch>>,
    readonly html: Inline<Pinned<FormatHtmlScratch>>,
    readonly svelte: Inline<Pinned<FormatSvelteScratch>>,
    readonly yaml: Inline<Pinned<FormatYamlScratch>>,
    readonly markdown: Inline<Pinned<FormatMarkdownScratch>>,
    readonly verify: Inline<Pinned<VerifyTreeScratch>>,
    /** Of the last file that was read before the search had ended. */
    public hashOfText: u64,
    /** For code blocks in Markdown. */
    public blocks: Scratches | null,
    /** Warnings about the last formatted file. They don't stop it from being formatted. */
    readonly warnings: Inline<Pinned<Vec<Problem>>>,
  ) {}

  static default(): Scratches {
    return new Scratches(
      /* js */ IrRunScratch.default(),
      JsSettledScratch.default(),
      /* ignoresSettled */ false,
      /* verdict */ null,
      FormatJsonScratch.default(),
      FormatCssScratch.default(),
      FormatGraphqlScratch.default(),
      FormatHandlebarsScratch.default(),
      FormatHtmlScratch.default(),
      FormatSvelteScratch.default(),
      FormatYamlScratch.default(),
      FormatMarkdownScratch.default(),
      /* verify */ VerifyTreeScratch.default(),
      /* hashOfText */ 0n,
      /* blocks */ null,
      /* warnings */ new Vec<Problem>(),
    );
  }

  bufferForOutput(): Pinned<Buf> {
    if (this.outputsLent === 3) return pinned(new Buf());
    const it = pinned(Buf.over(this.roomsForOutput[this.outputsLent], 0));
    this.outputs[this.outputsLent++] = it;
    return it;
  }

  /** Nothing refers any more to what has been printed since `outputsLent` was `mark`. */
  takeOutputsBack(mark: u32): void {
    while (this.outputsLent > mark) {
      const room = this.outputs[--this.outputsLent]!.room;
      this.roomsForOutput[this.outputsLent] = room.length <= MOST_ROOM_KEPT ? room : NOTHING;
      this.outputs[this.outputsLent] = null;
    }
  }

  /** Returns its verdict, and what `bun fmt` prints with and without it. */
  format(path: Bytes, text: Bytes, options: Pinned<FormatOptions>): [Verdict, Pinned<Buf> | null, Pinned<Buf> | null] {
    const base = pinned(options.clone());
    const resolved = pinned(
      new Resolved(
        new FormatOptions(
          base.indentStyle,
          base.indentWidth,
          base.lineEnding,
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
          /* formatJavascript */ formatBlock,
          parseJavascript,
          parseParts,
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
        /* omitsFinalNewline */ false,
        /* hasUnsupportedOption */ false,
        /* formatsRecoverableErrors */ false,
      ),
    );
    const names = pinned(Session.new());
    let namesLives = true;
    try {
      const atoms = Interner.newIn(names);
      this.ignoresSettled = false;
      this.verdict = null as Verdict | null;
      const done = caught(() => format(path, text, resolved, [new AtomInternerAsIntern(atoms), names], this, false), ThrownFmtFailure);
      let buf: [Pinned<Buf>, u32 | null] | null;
      try {
        if (done instanceof ThrownFmtFailure) throw done;
        buf = done;
      } catch (e) {
        if (!(e instanceof ThrownFmtFailure)) throw e;
        buf = null;
      }
      const printed = buf !== null ? buf[0] : null;
      const verdict = this.verdict;
      let formatted: Pinned<Buf> | null;
      if (verdict !== null) {
        this.ignoresSettled = true;
        this.verdict = null;
        const done = caught(() => format(path, text, resolved, [new AtomInternerAsIntern(atoms), names], this, false), ThrownFmtFailure);
        let buf: [Pinned<Buf>, u32 | null] | null;
        try {
          if (done instanceof ThrownFmtFailure) throw done;
          buf = done;
        } catch (e) {
          if (!(e instanceof ThrownFmtFailure)) throw e;
          buf = null;
        }
        formatted = buf !== null ? buf[0] : null;
      } else {
        formatted = printed !== null ? printed.clone() : null;
      }
      const verdict2 = verdict ?? Verdict.Unknown;
      return [verdict2, printed, formatted];
    } finally {
      if (namesLives) names.drop();
    }
  }
}

function withoutFinalNewline(out: Pinned<Buf>): void {
  let end: usize;
  if (
    (out.length >= 2 && out.room[out.length - 2] === 13 && out.room[out.length - 1] === 10) ||
    (out.length >= 1 && (out.room[out.length - 1] === 10 || out.room[out.length - 1] === 13))
  ) {
    const rest =
      out.length >= 2 && out.room[out.length - 2] === 13 && out.room[out.length - 1] === 10
        ? cut(out.room, 0, out.length - 2)
        : out.length >= 1 && (out.room[out.length - 1] === 10 || out.room[out.length - 1] === 13)
          ? cut(out.room, 0, out.length - 1)
          : unreachable();
    end = rest.length;
  } else {
    end = out.length;
  }
  out.truncate(end);
}

/**
 * Formats a code block in Markdown. Appends `code`, formatted as if it were the file at `path`. Returns `false` if it
 * can't be formatted, so the block stays unchanged.
 */
export function formatBlock(path: Bytes, code: Bytes, options: Pinned<FormatOptions>, out: Pinned<Buf>): boolean {
  using names = pinned(Session.new());
  const names2: InternForAll = new AtomInternerAsIntern(Interner.newIn(names));
  const room = Scratches.default();
  return formatBlockIn(path, code, options, out, [names2, names], room);
}

/** Same, with an interner and scratch buffers that the caller reuses across blocks. */
function formatBlockIn(
  path: Bytes,
  code: Bytes,
  options: Pinned<FormatOptions>,
  out: Pinned<Buf>,
  names: [Intern, Pinned<Session>],
  scratch: Scratches,
): boolean {
  const sortImports = options.sortImports;
  const base = pinned(options.clone());
  const resolved = pinned(
    new Resolved(
      new FormatOptions(
        base.indentStyle,
        base.indentWidth,
        base.lineEnding,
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
        sortImports !== null && sortImports.appliesToEmbeddedCode() ? sortImports : null,
        base.jsdoc,
        base.tailwind,
        base.toml,
        base.debugComments,
        base.isReduced,
      ),
      /* omitsFinalNewline */ false,
      /* hasUnsupportedOption */ false,
      /* formatsRecoverableErrors */ false,
    ),
  );
  const mark = scratch.outputsLent;
  const formatted = caught(() => format(path, code, resolved, names, scratch, false), ThrownFmtFailure);
  let result: true | ThrownFmtFailure;
  try {
    if (formatted instanceof ThrownFmtFailure) throw formatted;
    const formatted2 = formatted[0];
    out.add(formatted2.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownFmtFailure)) throw e;
    result = e;
  }
  scratch.takeOutputsBack(mark);
  return !(result instanceof ThrownFmtFailure);
}

/** Parses scripts and expressions in HTML. */
export function parseJavascript(code: Code, then: (a: File) => void): void {
  using names = pinned(Session.new());
  const names2: InternForAll = new AtomInternerAsIntern(Interner.newIn(names));
  parseCode(code, Resolved.default(), [names2, names], then);
}

function parseCode(code: Code, resolved: Pinned<Resolved>, given: [Intern, Pinned<Session>], then: (a: File) => void): void {
  const [atoms, memory] = given;
  const how = new How(code.path, code.isScript, /* isFlow */ false, resolved, /* verifies */ false, atoms, memory);
  withFile(how, code.text, (file, given, given2) => {
    then(file);
  });
}

/** Parses the expressions in a Svelte component. */
export function parseParts(
  text: Bytes,
  then: (a: (a: FormatOptionsPart, b: (a: File, b: u32) => void) => true | ThrownPartError) => void,
): void {
  const names = pinned(Session.new());
  let namesLives = true;
  try {
    const atoms = Interner.newIn(names);
    const plain = pinned(Resolved.default());
    const javascript: [Pinned<LanguageOptions>, Dialect, ParseOptions] = new How(
      /* path */ letters("dummy.js"),
      /* isScript */ false,
      /* isFlow */ false,
      /* resolved */ plain,
      /* verifies */ false,
      new AtomInternerAsIntern(atoms),
      /* memory */ names,
    ).languageAndDialect();
    const typescript: [Pinned<LanguageOptions>, Dialect, ParseOptions] = new How(
      /* path */ letters("dummy.ts"),
      /* isScript */ false,
      /* isFlow */ false,
      /* resolved */ plain,
      /* verifies */ false,
      new AtomInternerAsIntern(atoms),
      /* memory */ names,
    ).languageAndDialect();
    const parts = pinned(Parts.of(text));
    let partsLives = true;
    try {
      then((part, then2) => {
        const bytes: [Bytes, [Pinned<LanguageOptions>, Dialect, ParseOptions]] = part.isTypescript
          ? [letters("dummy.ts"), typescript]
          : [letters("dummy.js"), javascript];
        const path = bytes[0];
        const language = bytes[1][0];
        const dialect = bytes[1][1];
        const goal = part.goal;
        let goal2: ParserGoal;
        switch (goal) {
          case FormatOptionsGoal.Expression:
            goal2 = ParserGoal.Expression;
            break;
          case FormatOptionsGoal.Declaration:
            goal2 = ParserGoal.Declaration;
            break;
          default:
            goal2 = ParserGoal.Type;
            break;
        }
        const part2 = new SemaParserPart(goal2, part.from, part.until);
        const isJavascript = language.parser !== Parser.TypeScript;
        let isBound: boolean | ThrownSummarizePartError;
        const partsResult = parts.parse(dialect, isJavascript, part2, (summary, atoms, code, end) => {
          using recycled = pinned(Recycled.forCurrentThread());
          if (summary.kind !== SummaryKind.InPlace) return false;
          const hir = summary.value;
          const bound: BoundInGrowable | null = tryBindForFormatIn(hir, recycled);
          if (bound === null) return false;
          then2(withText(new_GrowableGrowable(path, hir, bound, atoms, language, null), code), end);
          // The stack ran out there.
          return true;
        });
        isBound = partsResult;
        if (!(isBound instanceof ThrownSummarizePartError) && isBound) return true;
        if (!(isBound instanceof ThrownSummarizePartError) && !isBound) return new ThrownPartError(new PartError(part2.from, true));
        if (!(isBound instanceof ThrownSummarizePartError)) unreachable();
        const error = isBound.error;
        return new ThrownPartError(new PartError(error.at, error.isTooDeep));
      });
      return;
    } finally {
      if (partsLives) parts.drop();
    }
  } finally {
    if (namesLives) names.drop();
  }
}

/**
 * True if both texts parse to the same value. Also true if `before` can't be read as a value, so there's nothing to
 * compare: TOML with a duplicate key, YAML with an alias to a node that contains it.
 */
function isSameValue(notation: Notation, before: Bytes, after: Bytes): boolean {
  const result = caught(() => parseAs(notation, before), ThrownVecU8);
  if (!(result instanceof ThrownVecU8)) {
    const result2 = caught(() => parseAs(notation, after), ThrownVecU8);
    return !(result2 instanceof ThrownVecU8) && jsonEq(result2, result);
  }
  return true;
}

/** Formats the file at `path`. With `verifies`, the output is parsed and compared with `text`. */
export function format(
  path: Bytes,
  text: Bytes,
  resolved: Pinned<Resolved>,
  given: [Intern, Pinned<Session>],
  scratch: Scratches,
  verifies: boolean,
): [Pinned<Buf>, u32 | null] {
  const [atoms, memory] = given;
  const options = resolved.options;
  scratch.warnings.length = 0;
  // Windows PowerShell's `>` writes UTF-16. Some parsers would read it as UTF-8 with a NUL next to every letter.
  if ((text.length >= 2 && text[0] === 255 && text[1] === 254) || (text.length >= 2 && text[0] === 254 && text[1] === 255)) {
    throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(letters("This file is UTF-16. bun fmt only reads UTF-8")) });
  }
  // `name` decides the kind of file. `path` decides whether it's TypeScript.
  const filepath = options.filepath;
  const name: Bytes = filepath !== null && filepath.length !== 0 ? filepath : path;
  const finish = (done: true | ThrownFormatError, out: Pinned<Buf>, what: string): [Pinned<Buf>, u32 | null] => {
    if (!(done instanceof ThrownFormatError)) {
      if (resolved.omitsFinalNewline) withoutFinalNewline(out);
      const cursor = cursorInFormattedText(text, options, out.bytes());
      return [out, cursor];
    }
    if (done instanceof ThrownFormatError && done.error.kind === FormatErrorKind.SyntaxError) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(bytesNear(`This is not valid ${what}`)) });
    }
    if (done instanceof ThrownFormatError && done.error.kind === FormatErrorKind.SyntaxErrorAt) {
      const error = done.error.value;
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: syntaxErrorAt(text, error) });
    }
    if (done instanceof ThrownFormatError && done.error.kind === FormatErrorKind.NestedTooDeeply) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(NESTED_TOO_DEEPLY) });
    }
    if (done instanceof ThrownFormatError && done.error.kind === FormatErrorKind.TooLong) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(TOO_LONG) });
    }
    throw new ThrownFmtFailure({ kind: FailureKind.Bug });
  };
  const kind = kindWithOptions(name, options);
  const out = kind !== null && kind.kind !== FilesKindKind.Script ? scratch.bufferForOutput() : pinned(new Buf());
  const parser = options.parser;
  if (kind === null && parser !== null) {
    throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(cannotResolveParser(parser).bytes()) });
  }
  if (!((kind !== null && kind.kind === FilesKindKind.Script) || kind === null)) {
    if (kind !== null && kind.kind === FilesKindKind.Json) {
      const parser = kind.value;
      const done = failureOf(() => formatJsonFormat(text, parser, options, scratch.json, out), ThrownFormatError);
      return finish(done, out, "JSON");
    }
    if (kind !== null && kind.kind === FilesKindKind.Css) {
      const parser = kind.value;
      const done = failureOf(() => formatCssFormat(text, parser, options, scratch.css, out), ThrownFormatError);
      return finish(done, out, "CSS");
    }
    if (kind !== null && kind.kind === FilesKindKind.Yaml) {
      const done = failureOf(() => formatYamlFormat(text, options, scratch.yaml, out), ThrownFormatError);
      if (
        verifies &&
        !(done instanceof ThrownFormatError) &&
        !isSame(out.bytes(), text) &&
        !isSameValue(Notation.Yaml, text, out.bytes())
      ) {
        throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting would change its contents" });
      }
      return finish(done, out, "YAML");
    }
    if (kind !== null && (kind.kind === FilesKindKind.Markdown || kind.kind === FilesKindKind.Mdx)) {
      const old = scratch.blocks;
      scratch.blocks = null as Scratches | null;
      const blocks = old ?? Scratches.default();
      const formatBlock = (path: Bytes, code: Bytes, options: Pinned<FormatOptions>, out: Pinned<Buf>): boolean =>
        formatBlockIn(path, code, options, out, [atoms, memory], blocks);
      const formatBlock2: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null = formatBlock;
      const markdown = scratch.markdown;
      let done: true | ThrownFormatError;
      let what: string;
      if ((kind as FilesKind).kind === FilesKindKind.Mdx) {
        const done2 = failureOf(() => formatMdxWith(text, options, markdown, out, formatBlock2), ThrownFormatError);
        done = done2;
        what = "MDX";
      } else {
        const done2 = failureOf(() => formatMarkdownFormatWith(text, options, markdown, out, formatBlock2), ThrownFormatError);
        done = done2;
        what = "Markdown";
      }
      scratch.blocks = blocks;
      return finish(done, out, what);
    }
    if (kind !== null && kind.kind === FilesKindKind.GraphQl) {
      const done = failureOf(() => formatGraphqlFormat(text, options, scratch.graphql, out), ThrownFormatError);
      return finish(done, out, "GraphQL");
    }
    if (kind !== null && kind.kind === FilesKindKind.Toml) {
      const done = failureOf(() => formatTomlFormat(text, options, out), ThrownFormatError);
      const thrownFormatError = new ThrownFormatError({ kind: FormatErrorKind.SyntaxError }) as true | ThrownFormatError;
      if (
        done instanceof ThrownFormatError
          ? thrownFormatError instanceof ThrownFormatError && equalsFormatError(done.error, thrownFormatError.error)
          : !(thrownFormatError instanceof ThrownFormatError)
      ) {
        const error: [Pinned<Buf>, u32] | null = formatTomlSyntaxError(text);
        if (error !== null) {
          const [message, offset] = error;
          const error2 = Problem.withAt(text, message.bytes(), offset);
          throw new ThrownFmtFailure(
            flavorIsOxfmt(options.flavor) ? { kind: FailureKind.Unread, value: error2 } : { kind: FailureKind.Syntax, value: error2 },
          );
        }
      }
      if (
        verifies &&
        !(done instanceof ThrownFormatError) &&
        !isSame(out.bytes(), text) &&
        !isSameValue(Notation.Toml, text, out.bytes())
      ) {
        throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting would change its contents" });
      }
      return finish(done, out, "TOML");
    }
    if (kind !== null && kind.kind === FilesKindKind.Svelte) {
      const plain = pinned(Resolved.default());
      const parse = (code: Code, then: (a: File) => void): void => {
        parseCode(code, plain, [atoms, memory], then);
      };
      const parse2: ((a: Code, b: (a: File) => void) => void) | null = parse;
      const done = failureOf(() => formatSvelteFormat(name, text, options, parse2, scratch.svelte, out), ThrownFormatError);
      if (
        verifies &&
        !(done instanceof ThrownFormatError) &&
        !isSame(out.bytes(), text) &&
        !formatSvelteHasSameContent(text, out.bytes(), options, parse2)
      ) {
        throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting would change its contents" });
      }
      const positions = pinned(PositionFinder.new(text));
      const list = mappedList<FormatSvelteUnformatted, Problem>(scratch.svelte.getUnformatted(), item =>
        positions.problem(item.message.bytes(), item.at),
      );
      scratch.warnings.become(list);
      return finish(done, out, "Svelte");
    }
    if (kind !== null && kind.kind === FilesKindKind.Handlebars) {
      const done = failureOf(() => formatHandlebarsFormat(text, options, scratch.handlebars, out), ThrownFormatError);
      if (verifies && !(done instanceof ThrownFormatError) && !isSame(out.bytes(), text)) {
        const result = caught(() => hasSameMeaning(text, out.bytes(), options), ThrownFormatError);
        if (!(!(result instanceof ThrownFormatError) && result)) {
          if (!(result instanceof ThrownFormatError) && !result) {
            throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting would change its meaning" });
          }
          if (!(result instanceof ThrownFormatError)) unreachable();
          const error: FormatError = result.error;
          return finish(new ThrownFormatError(error), out, "Handlebars");
        }
      }
      return finish(done, out, "Handlebars");
    }
    if (!(kind !== null && kind.kind === FilesKindKind.Html)) unreachable();
    const parser = kind.value;
    const plain = pinned(Resolved.default());
    const parse = (code: Code, then: (a: File) => void): void => {
      parseCode(code, plain, [atoms, memory], then);
    };
    const done = caught(() => formatHtmlFormatWith(name, text, parser, options, parse, scratch.html, out), ThrownFormatError);
    if (
      verifies &&
      !(done instanceof ThrownFormatError) &&
      !isSame(out.bytes(), text) &&
      !formatHtmlHasSameContent(text, out.bytes(), parser, options)
    ) {
      throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting like Prettier would change its contents" });
    }
    if (done instanceof ThrownFormatError && done.error.kind === FormatErrorKind.SyntaxError) {
      const error: [Pinned<Buf>, u32] | null = formatHtmlSyntaxError(text, parser);
      if (error !== null) {
        const [message, offset] = error;
        throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.withAt(text, message.bytes(), offset) });
      }
    }
    const cursor: u32 | null = !(done instanceof ThrownFormatError) ? done : null;
    let result: true | ThrownFormatError;
    try {
      if (done instanceof ThrownFormatError) throw done;
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFormatError)) throw e;
      result = e;
    }
    return [finish(result, out, "HTML")[0], cursor];
  }
  const parsing = beforeParsing(text, options);
  if (parsing.kind === BeforeParsingKind.LeaveUnchanged) return [Buf.of(text), options.cursorOffset];
  const parsingText = parsing.value;
  // `babel` hands a Flow file to `babel-flow`, which reads the contents of `/*:: */` and `/*: */` as code.
  // oxfmt doesn't parse Flow.
  const optionsParser = options.parser;
  const isFlow =
    (optionsParser !== null && (isText(optionsParser, "flow") || isText(optionsParser, "babel-flow"))) ||
    (((optionsParser !== null && isText(optionsParser, "babel")) || optionsParser === null) &&
      !flavorIsOxfmt(options.flavor) &&
      (isFlowFile(cowDeref_U8s(parsingText), name) || (options.parser === null && endsWithIgnoreAsciiCase(name, letters(".js.flow")))));
  const hasCommentTypes = isFlow && isParsedByBabelFlow(options, path) && mayHaveCommentTypes(cowDeref_U8s(parsingText));
  let text2: Cow<Bytes, Pinned<Buf>>;
  if (hasCommentTypes) {
    const how = new How(path, /* isScript */ false, isFlow, resolved, /* verifies */ false, atoms, memory);
    const file = withFile_OptionVecU8Fn(how, cowDeref_U8s(parsingText), (file, given, given2) => uncommented(file));
    text2 = file !== null ? { kind: CowKind.Owned, value: file } : parsingText;
  } else {
    text2 = parsingText;
  }
  if (!isFlow && !resolved.omitsFinalNewline && !scratch.ignoresSettled && BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT.get() !== true) {
    const all = scriptModes(name);
    const how = new How(path, /* isScript */ all.length > 0 && all[0] === true, isFlow, resolved, verifies, atoms, memory);
    const out = formatUnsettled(how, cowDeref_U8s(text2), scratch);
    if (out !== null) return [out, null];
  }
  let firstFailure: Failure | null = null;
  for (const isScript of scriptModes(name)) {
    const how: How = new How(path, isScript, isFlow, resolved, verifies, atoms, memory);
    let done: [Pinned<Buf>, u32 | null] | ThrownFmtFailure;
    try {
      done = formatAs(how, cowDeref_U8s(text2), scratch);
    } catch (e) {
      if (!(e instanceof ThrownFmtFailure)) throw e;
      done = e;
    }
    if (done instanceof ThrownFmtFailure && done.error.kind === FailureKind.Syntax) {
      const failure: Failure = done.error;
      if (firstFailure === null) firstFailure = failure;
    } else {
      if (done instanceof ThrownFmtFailure) throw done;
      return done;
    }
  }
  throw new ThrownFmtFailure(firstFailure ?? { kind: FailureKind.Bug });
}

/**
 * Formats only the statements of `text` that aren't known to be formatted. Returns `null` if the whole file has to be
 * formatted.
 */
function formatUnsettled(how: How, text: Bytes, scratch: Scratches): Pinned<Buf> | null {
  const options = how.resolved.options;
  const verdict = settledCheck(how.path, text, options, scratch.settled);
  let out: Pinned<Buf> | null;
  switch (verdict) {
    case Verdict.Formatted:
      out = Buf.over(text, text.length);
      break;
    case Verdict.Unknown:
      out = null;
      break;
    default: {
      const base = pinned(options.clone());
      const resolved = pinned(
        new Resolved(
          new FormatOptions(
            base.indentStyle,
            base.indentWidth,
            base.lineEnding,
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
            /* isReduced */ true,
          ),
          how.resolved.omitsFinalNewline,
          how.resolved.hasUnsupportedOption,
          how.resolved.formatsRecoverableErrors,
        ),
      );
      const how2 = new How(how.path, how.isScript, how.isFlow, resolved, how.verifies, how.atoms, how.memory);
      const mark = scratch.outputsLent;
      const settled = pinned(scratch.settled.moved());
      scratch.settled.become(JsSettledScratch.default());
      const result: [Pinned<Buf>, u32 | null] | null = orNull(() => formatAs(how2, settled.getReduced(), scratch), ThrownFmtFailure);
      const out2 = result !== null ? settled.restore(text, result[0].bytes(), scratch.js, scratch.bufferForOutput()) : null;
      scratch.settled.become(settled);
      if (out2 === null) scratch.takeOutputsBack(mark);
      out = out2;
      break;
    }
  }
  if (out === null) return null;
  scratch.verdict = verdict as Verdict | null;
  return out;
}

function print(given: [File, Pinned<Program> | null], parseErrors: ParseErrors, how: How, scratch: Scratches): [Pinned<Buf>, u32 | null] {
  const [file, program] = given;
  if (parseErrors.isNestedTooDeeply) throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(NESTED_TOO_DEEPLY) });
  const options = how.resolved.options;
  const parser = options.parser;
  const acceptsTypes =
    parser !== null &&
    (isText(parser, "flow") || isText(parser, "babel-flow") || isText(parser, "typescript") || isText(parser, "babel-ts"));
  // `babel` rejects TypeScript syntax. The parsers that accept it have to be selected by name.
  const types = acceptsTypes ? TypesInJavaScript.Tolerated : TypesInJavaScript.Rejected;
  const oxfmt = flavorIsOxfmt(options.flavor);
  const rejection =
    oxfmt && how.resolved.formatsRecoverableErrors && !file.hasParseErrors
      ? null
      : oxfmt
        ? oxfmtRejection(file)
        : prettierRejection(file, types);
  if (rejection !== null) {
    throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.inFile(file, rejection.message.bytes(), rejection.at) });
  }
  const out = scratch.bufferForOutput();
  const parse = (part: Bytes, then: (a: File) => void): void => {
    withFile(how, part, (file, given, given2) => {
      then(file);
    });
  };
  const result = caught((): u32 | null => formatWithCursor(file, options, scratch.js, out, parse), ThrownFormatError);
  if (result instanceof ThrownFormatError) {
    if (result instanceof ThrownFormatError && result.error.kind === FormatErrorKind.SyntaxError) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: syntaxError(file, parseErrors.firstError) });
    }
    if (result instanceof ThrownFormatError && result.error.kind === FormatErrorKind.SyntaxErrorAt) {
      const error = result.error.value;
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: syntaxErrorAt(file.hir.text, error) });
    }
    if (result instanceof ThrownFormatError && result.error.kind === FormatErrorKind.NestedTooDeeply) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(NESTED_TOO_DEEPLY) });
    }
    if (result instanceof ThrownFormatError && result.error.kind === FormatErrorKind.TooLong) {
      throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(TOO_LONG) });
    }
    throw new ThrownFmtFailure({ kind: FailureKind.Bug });
  }
  const cursor: u32 | null = result;
  if (how.resolved.omitsFinalNewline) withoutFinalNewline(out);
  if (program !== null && !isSame(out.bytes(), file.hir.text)) {
    const isSame2 = withTree(how, out.bytes(), (after: Summary, atoms: Intern, given: Pinned<LanguageOptions>): boolean => {
      // The parser recovers from errors, so the tree can be the same even then: `a\n=> b`.
      let hasParseErrors: boolean;
      let after2: Pinned<Program>;
      if (after.kind === SummaryKind.InPlace) {
        const hir = after.value;
        hasParseErrors = hir.hasErrors || hir.hasParseDiagnostics;
        after2 = Program.new(hir, out.bytes(), atoms);
      } else {
        const hir = after.value;
        hasParseErrors = hir.hasErrors || hir.hasParseDiagnostics;
        after2 = Program.new_2(hir, out.bytes(), atoms);
      }
      const after32 = after2;
      if (hasParseErrors) return false;
      const result = failureOf(() => compare(file, program, after32, options, scratch.verify), ThrownVerifyDifference);
      return !(result instanceof ThrownVerifyDifference);
    });
    if (!isSame2) throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "formatting would change what the code does" });
  }
  return [out, cursor];
}

function formatAs(how: How, text: Bytes, scratch: Scratches): [Pinned<Buf>, u32 | null] {
  return withFile_ResultVecU8AndOptionU32FmtFailureFn(how, text, (file, program, parseErrors) => {
    if (parseErrors.isNestedTooDeeply) throw new ThrownFmtFailure({ kind: FailureKind.Syntax, value: Problem.new(NESTED_TOO_DEEPLY) });
    // If sorting moves imports, the file is parsed again.
    const howToSort: Pinned<SortImports> | null = how.resolved.options.sortImports ?? null;
    const sorted: Pinned<Buf> | null = howToSort !== null ? sortedText(file, howToSort) : null;
    if (sorted !== null) {
      return withFile_ResultVecU8AndOptionU32FmtFailureFn(how, sorted.bytes(), (after, program, parseErrors) => {
        if (how.verifies && !(howToSort !== null && howToSort.keepsImports(file, after))) {
          throw new ThrownFmtFailure({ kind: FailureKind.Changed, value: "sorting imports would change what the code does" });
        }
        return print([after, program], parseErrors, how, scratch);
      });
    }
    return print([file, program], parseErrors, how, scratch);
  });
}

/** Why `bun fmt` didn't format a file. */
export const enum FormatFailure {
  /** It has a syntax error or is nested too deeply. */
  Syntax,
  /** A formatter bug that the formatter detected itself. */
  Bug,
}

/**
 * Formats the file at `path` with `options` the way `bun fmt` does. Returns the text and the cursor's new offset. For
 * the formatter's tests.
 */
export function formatForTests(path: Bytes, text: Bytes, options: Pinned<FormatOptions>): [Pinned<Buf>, u32 | null] | ThrownFormatFailure {
  let e: ThrownFormatFailure;
  let formatted: [Pinned<Buf>, u32 | null] | ThrownFormatFailure;
  tried: {
    failed: {
      try {
        const base = pinned(options.clone());
        const resolved = pinned(
          new Resolved(
            new FormatOptions(
              base.indentStyle,
              base.indentWidth,
              base.lineEnding,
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
              /* formatJavascript */ formatBlock,
              parseJavascript,
              parseParts,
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
            /* omitsFinalNewline */ false,
            /* hasUnsupportedOption */ false,
            /* formatsRecoverableErrors */ true,
          ),
        );
        using names = pinned(Session.new());
        const scratch = new Scratches(
          /* js */ IrRunScratch.default(),
          JsSettledScratch.default(),
          /* ignoresSettled */ true,
          /* verdict */ null,
          FormatJsonScratch.default(),
          FormatCssScratch.default(),
          FormatGraphqlScratch.default(),
          FormatHandlebarsScratch.default(),
          FormatHtmlScratch.default(),
          FormatSvelteScratch.default(),
          FormatYamlScratch.default(),
          FormatMarkdownScratch.default(),
          /* verify */ VerifyTreeScratch.default(),
          /* hashOfText */ 0n,
          /* blocks */ null,
          /* warnings */ new Vec<Problem>(),
        );
        const atoms = Interner.newIn(names);
        formatted = format(path, text, resolved, [new AtomInternerAsIntern(atoms), names], scratch, false);
      } catch (e2) {
        if (!(e2 instanceof ThrownFmtFailure)) throw e2;
        const failure = e2.error;
        e = new ThrownFormatFailure(
          failure.kind === FailureKind.Syntax || failure.kind === FailureKind.Unread ? FormatFailure.Syntax : FormatFailure.Bug,
        );
        break failed;
      }
      break tried;
    }
    formatted = e;
  }
  // `settled` has the printers' rules a second time.
  const settled = pinned(JsSettledScratch.default());
  const output = !(formatted instanceof ThrownFormatFailure) ? formatted[0].bytes() : text;
  const width = options.lineWidth;
  const widths = Math.max(width - 9, 0);
  const widths2 = saturatingAddU32(width, 9);
  const widths3 = Math.trunc(width / 2);
  let holds = settledCheck(path, text, options, settled) === Verdict.Unknown;
  if (!holds) {
    let buf: [Pinned<Buf>, u32 | null] | null;
    try {
      const base = pinned(options.clone());
      const resolved = pinned(
        new Resolved(
          new FormatOptions(
            base.indentStyle,
            base.indentWidth,
            base.lineEnding,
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
            /* formatJavascript */ formatBlock,
            parseJavascript,
            parseParts,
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
          /* omitsFinalNewline */ false,
          /* hasUnsupportedOption */ false,
          /* formatsRecoverableErrors */ true,
        ),
      );
      using names = pinned(Session.new());
      const scratch = new Scratches(
        /* js */ IrRunScratch.default(),
        JsSettledScratch.default(),
        /* ignoresSettled */ false,
        /* verdict */ null,
        FormatJsonScratch.default(),
        FormatCssScratch.default(),
        FormatGraphqlScratch.default(),
        FormatHandlebarsScratch.default(),
        FormatHtmlScratch.default(),
        FormatSvelteScratch.default(),
        FormatYamlScratch.default(),
        FormatMarkdownScratch.default(),
        /* verify */ VerifyTreeScratch.default(),
        /* hashOfText */ 0n,
        /* blocks */ null,
        /* warnings */ new Vec<Problem>(),
      );
      const atoms = Interner.newIn(names);
      buf = format(path, text, resolved, [new AtomInternerAsIntern(atoms), names], scratch, false);
    } catch (e) {
      if (!(e instanceof ThrownFmtFailure)) throw e;
      buf = null;
    }
    let buf2: [Pinned<Buf>, u32 | null] | null;
    try {
      const base = pinned(options.clone());
      const resolved = pinned(
        new Resolved(
          new FormatOptions(
            base.indentStyle,
            base.indentWidth,
            base.lineEnding,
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
            /* formatJavascript */ formatBlock,
            parseJavascript,
            parseParts,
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
          /* omitsFinalNewline */ false,
          /* hasUnsupportedOption */ false,
          /* formatsRecoverableErrors */ true,
        ),
      );
      using names = pinned(Session.new());
      const scratch = new Scratches(
        /* js */ IrRunScratch.default(),
        JsSettledScratch.default(),
        /* ignoresSettled */ true,
        /* verdict */ null,
        FormatJsonScratch.default(),
        FormatCssScratch.default(),
        FormatGraphqlScratch.default(),
        FormatHandlebarsScratch.default(),
        FormatHtmlScratch.default(),
        FormatSvelteScratch.default(),
        FormatYamlScratch.default(),
        FormatMarkdownScratch.default(),
        /* verify */ VerifyTreeScratch.default(),
        /* hashOfText */ 0n,
        /* blocks */ null,
        /* warnings */ new Vec<Problem>(),
      );
      const atoms = Interner.newIn(names);
      buf2 = format(path, text, resolved, [new AtomInternerAsIntern(atoms), names], scratch, false);
    } catch (e) {
      if (!(e instanceof ThrownFmtFailure)) throw e;
      buf2 = null;
    }
    let holds2: boolean = false;
    if (buf !== null && buf2 !== null) {
      const buffer = buf[0];
      const buffer2 = buf2[0];
      holds2 = isSame(buffer.bytes(), buffer2.bytes()) && buf[1] === buf2[1];
    }
    holds = (buf === null && buf2 === null) || holds2;
  }
  let doesAgree = holds;
  if (doesAgree) {
    const all: Lasting<u32[]> = [width, widths, widths2, widths3];
    let found: boolean = true;
    for (const item of all) {
      const options2 = pinned(options.clone());
      const width = `${item}`;
      if (!(options2.set(letters("printWidth"), bytesNear(width)) instanceof ThrownInvalidOption)) {
        if (settledCheck(path, output, options2, settled) !== Verdict.Unknown) {
          let buf: [Pinned<Buf>, u32 | null] | null;
          try {
            const base = pinned(options2.clone());
            const resolved = pinned(
              new Resolved(
                new FormatOptions(
                  base.indentStyle,
                  base.indentWidth,
                  base.lineEnding,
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
                  /* formatJavascript */ formatBlock,
                  parseJavascript,
                  parseParts,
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
                /* omitsFinalNewline */ false,
                /* hasUnsupportedOption */ false,
                /* formatsRecoverableErrors */ true,
              ),
            );
            using names = pinned(Session.new());
            const scratch: Scratches = new Scratches(
              /* js */ IrRunScratch.default(),
              JsSettledScratch.default(),
              /* ignoresSettled */ false,
              /* verdict */ null,
              FormatJsonScratch.default(),
              FormatCssScratch.default(),
              FormatGraphqlScratch.default(),
              FormatHandlebarsScratch.default(),
              FormatHtmlScratch.default(),
              FormatSvelteScratch.default(),
              FormatYamlScratch.default(),
              FormatMarkdownScratch.default(),
              /* verify */ VerifyTreeScratch.default(),
              /* hashOfText */ 0n,
              /* blocks */ null,
              /* warnings */ new Vec<Problem>(),
            );
            const atoms = Interner.newIn(names);
            buf = format(path, output, resolved, [new AtomInternerAsIntern(atoms), names], scratch, false);
          } catch (e) {
            if (!(e instanceof ThrownFmtFailure)) throw e;
            buf = null;
          }
          let buf2: [Pinned<Buf>, u32 | null] | null;
          try {
            const base = pinned(options2.clone());
            const resolved = pinned(
              new Resolved(
                new FormatOptions(
                  base.indentStyle,
                  base.indentWidth,
                  base.lineEnding,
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
                  /* formatJavascript */ formatBlock,
                  parseJavascript,
                  parseParts,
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
                /* omitsFinalNewline */ false,
                /* hasUnsupportedOption */ false,
                /* formatsRecoverableErrors */ true,
              ),
            );
            using names = pinned(Session.new());
            const scratch: Scratches = new Scratches(
              /* js */ IrRunScratch.default(),
              JsSettledScratch.default(),
              /* ignoresSettled */ true,
              /* verdict */ null,
              FormatJsonScratch.default(),
              FormatCssScratch.default(),
              FormatGraphqlScratch.default(),
              FormatHandlebarsScratch.default(),
              FormatHtmlScratch.default(),
              FormatSvelteScratch.default(),
              FormatYamlScratch.default(),
              FormatMarkdownScratch.default(),
              /* verify */ VerifyTreeScratch.default(),
              /* hashOfText */ 0n,
              /* blocks */ null,
              /* warnings */ new Vec<Problem>(),
            );
            const atoms = Interner.newIn(names);
            buf2 = format(path, output, resolved, [new AtomInternerAsIntern(atoms), names], scratch, false);
          } catch (e) {
            if (!(e instanceof ThrownFmtFailure)) throw e;
            buf2 = null;
          }
          let holds: boolean = false;
          if (buf !== null && buf2 !== null) {
            const buffer = buf[0];
            const buffer2 = buf2[0];
            holds = isSame(buffer.bytes(), buffer2.bytes()) && buf[1] === buf2[1];
          }
          if (!((buf === null && buf2 === null) || holds)) {
            found = false;
            break;
          }
        }
      }
    }
    doesAgree = found;
  }
  if (doesAgree) {
    if (formatted instanceof ThrownFormatFailure) return formatted;
    return formatted;
  }
  return new ThrownFormatFailure(FormatFailure.Bug);
}

/**
 * Returns one line per comment in the file at `path`, with the node that owns it. With `onlyUnprinted`, lists only
 * the comments that no printer printed. `null` if the file has a syntax error.
 */
export function debugComments(path: Bytes, text: Bytes, onlyUnprinted: boolean, isOxfmt: boolean): Pinned<Buf> | null {
  const options = pinned(
    new FormatOptions(
      IndentStyle.Space,
      indentWidthDefault(),
      LineEnding.Lf,
      lineWidthDefault(),
      QuoteStyle.Double,
      QuoteStyle.Double,
      QuoteProperties.AsNeeded,
      TrailingCommas.All,
      Semicolons.Always,
      ArrowParentheses.Always,
      bracketSpacingDefault(),
      /* bracketSameLine */ false,
      AttributePosition.Auto,
      Expand.Auto,
      OperatorPosition.End,
      /* experimentalTernaries */ false,
      EmbeddedLanguageFormatting.Auto,
      ProseWrap.Preserve,
      HtmlWhitespaceSensitivity.Css,
      /* vueIndentScriptAndStyle */ false,
      SvelteOptions.default(),
      /* filepath */ null,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      /* insertPragma */ false,
      /* requirePragma */ false,
      /* checkIgnorePragma */ false,
      /* isInMarkdown */ false,
      /* isMdxJsx */ false,
      /* isMdxEsSyntax */ false,
      /* embeddedHtml */ false,
      /* htmlTemplateDepth */ 0,
      /* isInHtmlFile */ false,
      /* formatJavascript */ null,
      /* parseJavascript */ null,
      /* parseParts */ null,
      InHtml.default(),
      isOxfmt ? FormatOptionsFlavor.Oxfmt : FormatOptionsFlavor.Prettier,
      /* sortPackageJson */ null,
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      /* toml */ false,
      onlyUnprinted ? DebugComments.Unprinted : DebugComments.Owners,
      /* isReduced */ false,
    ),
  );
  const format = formatForTests(path, text, options);
  const result = format instanceof ThrownFormatFailure ? null : format;
  if (result === null) return null;
  return result[0];
}

/**
 * Runs the `--debug-check` comparison on the Svelte component `before` and its formatted text `after`. True if both
 * have the same content. Lets tests feed the check bad output, which the formatter itself never produces.
 */
export function isSameSvelteForTests(before: Bytes, after: Bytes): boolean {
  const options = pinned(
    new FormatOptions(
      IndentStyle.Space,
      indentWidthDefault(),
      LineEnding.Lf,
      lineWidthDefault(),
      QuoteStyle.Double,
      QuoteStyle.Double,
      QuoteProperties.AsNeeded,
      TrailingCommas.All,
      Semicolons.Always,
      ArrowParentheses.Always,
      bracketSpacingDefault(),
      /* bracketSameLine */ false,
      AttributePosition.Auto,
      Expand.Auto,
      OperatorPosition.End,
      /* experimentalTernaries */ false,
      EmbeddedLanguageFormatting.Auto,
      ProseWrap.Preserve,
      HtmlWhitespaceSensitivity.Css,
      /* vueIndentScriptAndStyle */ false,
      SvelteOptions.default(),
      /* filepath */ null,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      /* insertPragma */ false,
      /* requirePragma */ false,
      /* checkIgnorePragma */ false,
      /* isInMarkdown */ false,
      /* isMdxJsx */ false,
      /* isMdxEsSyntax */ false,
      /* embeddedHtml */ false,
      /* htmlTemplateDepth */ 0,
      /* isInHtmlFile */ false,
      /* formatJavascript */ null,
      parseJavascript,
      parseParts,
      InHtml.default(),
      FormatOptionsFlavor.Prettier,
      /* sortPackageJson */ null,
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      /* toml */ false,
      DebugComments.Off,
      /* isReduced */ false,
    ),
  );
  return formatSvelteHasSameContent(before, after, options, null);
}

/** The error message for the file at `path`, whose language is unknown. */
function hasNoParser(configs: Pinned<Configs>, path: Pinned<Buf>): Buf {
  const isOff = configs.requestsSvelteParser() && configs.turnsSvelteOffFor(path.bytes());
  const reason = isOff
    ? letters('Cannot use --parser svelte, because Svelte is off for "')
    : letters('No parser could be inferred for file "');
  const buffer = pinned(toNative(path));
  return concat(reason, buffer.bytes(), letters('".'));
}

/** The result for one file. */
export const enum DoneKind {
  Unchanged,
  /** It isn't formatted, or wasn't until this run wrote it. Holds how long that took. */
  Different,
  /** The same, with what is written once the search for files has succeeded. */
  Unwritten,
  /** Skipped: neither formatted nor written. See `git::Files.isPartlyStaged`. */
  PartlyStaged,
  /** It has Tailwind CSS classes whose order isn't known yet. */
  Deferred,
  /** A message to print. The exit code is 2. */
  Failed,
  /** Also exits with 2. */
  NotFormatted,
}
export type Done =
  | { readonly kind: DoneKind.Unchanged }
  | { readonly kind: DoneKind.Different; readonly value: Duration }
  | { readonly kind: DoneKind.Unwritten; readonly value: Unwritten }
  | { readonly kind: DoneKind.PartlyStaged }
  | { readonly kind: DoneKind.Deferred }
  | { readonly kind: DoneKind.Failed; readonly value: Pinned<Buf> }
  | { readonly kind: DoneKind.NotFormatted; readonly value: Failure };

class Unwritten implements Value {
  constructor(
    readonly formatted: Pinned<Buf>,
    readonly took: Duration,
  ) {}
}

/** The size of all `Done.Unwritten`. Further files are formatted again. */
const MAX_UNWRITTEN_BYTES: usize = 64 << 20;

class BorrowedScratches implements Value {
  constructor(
    public scratch: Scratches | null,
    public used: Pinned<GuardedBy<Pinned<Vec<[ThreadId, u8]>>, never>>,
  ) {}

  dropSelf(this: Pinned<BorrowedScratches>): void {}
}

class Run implements Value {
  constructor(
    readonly options: Pinned<Options>,
    readonly environment: Pinned<Environment>,
    readonly out: Inline<Pinned<Outcome>>,
    readonly began: Instant,
    /** `--doctor` */
    readonly modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null,
    /** `Configs.isNative`, once that's known. If true, messages use Bun's own wording. */
    public isNative: boolean,
    /** Some matched files were skipped, so the summary can't claim anything about all files. */
    public hasSkippedFiles: boolean,
  ) {}

  /** Prettier's `logger.log` */
  log(this: Pinned<Run>, text: Bytes): void {
    "use inline";
    if (logLevelCmp(this.options.logLevel, LogLevel.Log) >= 0) {
      this.out.stdout.add(text);
      this.out.stdout.push(10);
    }
  }

  /** Prints `src/a.js (1ms)`, which is how `oxfmt --check` lists a file. */
  logWithTime(this: Pinned<Run>, displayName: Bytes, took: Duration): void {
    if (logLevelCmp(this.options.logLevel, LogLevel.Log) >= 0) {
      let x: true | null;
      if (this.colors()) {
        const out = this.out.stdout;
        out.addShort(0x6d33335b1bn, 5);
        addAsUtf8(out, displayName);
        out.addShort(0x28206d305b1bn, 6);
        out.addText(new Wide(took / 0xf4240n, 0n).text());
        out.addShort(0xa29736dn, 4);
        x = true;
      } else {
        const out = this.out.stdout;
        addAsUtf8(out, displayName);
        out.addShort(0x2820n, 2);
        out.addText(new Wide(took / 0xf4240n, 0n).text());
        out.addShort(0xa29736dn, 4);
        x = true;
      }
    }
  }

  /** Prints oxfmt's end-of-run summary. The counts are unformatted files, formatted files, and files that failed. */
  printOxfmtSummary(this: Pinned<Run>, given: [usize, usize, usize], threads: usize): void {
    const [different, unchanged, failed] = given;
    const total = different + unchanged + failed;
    const printsErrors = logLevelCmp(this.options.logLevel, LogLevel.Error) >= 0;
    if (failed > 0) {
      if (printsErrors) this.out.stderr.addText("Error occurred when checking code style in the above files.\n");
      return;
    }
    if (total === 0) {
      // The reason there are no files has already been printed.
      if (this.out.exitCode !== 0) return;
      if (printsErrors) this.out.stderr.addText("No files found matching the given patterns.\n");
    } else {
      if (this.options.listDifferent) return;
      if (this.options.check_ && different === 0) {
        if (!this.hasSkippedFiles) this.log(letters("All matched files use the correct format."));
      } else if (this.options.check_) {
        this.log(NOTHING);
        const text = `Format issues found in above ${different} files. Run without \`--check\` to fix.`;
        this.log(bytesNear(text));
      }
    }
    const took = new Wide(saturatingSubU64(nanoseconds(true), this.began) / 0xf4240n, 0n);
    const text = `Finished in ${took.text()}ms on ${total} files using ${threads} threads.`;
    this.log(bytesNear(text));
  }

  /**
   * Prints the `--check` summary. The counts are files that need formatting, files that are already formatted, and
   * files that couldn't be checked.
   */
  printCheckSummary(this: Pinned<Run>, given: [usize, usize, usize]): void {
    const [different, unchanged, failed] = given;
    const colors = this.colors();
    const level = this.options.logLevel;
    const out = this.out.stderr;
    if (different > 0 && logLevelCmp(level, LogLevel.Warn) >= 0) {
      let needs: string;
      let them: string;
      if (different === 1) {
        needs = "needs";
        them = "it";
      } else {
        needs = "need";
        them = "them";
      }
      let x: true | null;
      if (colors) {
        out.addShort(0x6d315b1bn, 4);
        out.addDigits(different);
        out.push(32);
        out.addText(different === 1 ? "file" : "files");
        out.push(32);
        out.addText(needs);
        out.addText(" formatting.\u001b[0m\u001b[2m Run \u001b[0m\u001b[36mbun fmt\u001b[0m\u001b[2m to fix ");
        out.addText(them);
        out.addShort(0xa6d305b1b2en, 6);
        x = true;
      } else {
        out.addDigits(different);
        out.push(32);
        out.addText(different === 1 ? "file" : "files");
        out.push(32);
        out.addText(needs);
        out.addText(" formatting. Run bun fmt to fix ");
        out.addText(them);
        out.addShort(0xa2en, 2);
        x = true;
      }
    }
    if (failed > 0 && logLevelCmp(level, LogLevel.Error) >= 0) {
      out.addText("Could not check ");
      out.addDigits(failed);
      out.push(32);
      out.addText(failed === 1 ? "file" : "files");
      out.addShort(0xa2en, 2);
    }
    // If not every file is formatted, the reason has already been printed.
    const isAll = different + failed === 0 && this.out.exitCode === 0 && !this.hasSkippedFiles;
    if (!isAll || logLevelCmp(level, LogLevel.Log) < 0) return;
    if (unchanged === 0) return;
    if (unchanged === 1) {
      out.addText("1 file is formatted.\n");
      return;
    }
    out.addShort(0x206c6c41n, 4);
    out.addDigits(unchanged);
    out.addText(" files are formatted.\n");
  }

  /** Warnings look the same with every kind of config. */
  warn(this: Pinned<Run>, text: Bytes): void {
    if (logLevelCmp(this.options.logLevel, LogLevel.Warn) >= 0) {
      let x: true | null;
      if (this.colors()) {
        const out = this.out.stderr;
        out.addText("\u001b[33mwarn\u001b[0m\u001b[2m:\u001b[0m ");
        addAsUtf8(out, text);
        out.push(10);
        x = true;
      } else {
        const out = this.out.stderr;
        out.addShort(0x203a6e726177n, 6);
        addAsUtf8(out, text);
        out.push(10);
        x = true;
      }
    }
  }

  /**
   * Prints one line of Prettier's `--check` output: an unformatted file, or how many there are. It's the run's
   * result rather than a warning, so it keeps the format that scripts parse.
   */
  listAsPrettier(this: Pinned<Run>, line: Bytes): void {
    if (logLevelCmp(this.options.logLevel, LogLevel.Warn) >= 0) {
      let x: true | null;
      if (this.colors()) {
        const out = this.out.stderr;
        out.addText("[\u001b[33mwarn\u001b[0m] ");
        addAsUtf8(out, line);
        out.push(10);
        x = true;
      } else {
        const out = this.out.stderr;
        out.addShort(0x205d6e7261775bn, 7);
        addAsUtf8(out, line);
        out.push(10);
        x = true;
      }
    }
  }

  /** Errors look the same with every kind of config. */
  error(this: Pinned<Run>, text: Bytes): void {
    if (logLevelCmp(this.options.logLevel, LogLevel.Error) >= 0) {
      let x: true | null;
      if (this.colors()) {
        const out = this.out.stderr;
        out.addText("\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m ");
        addAsUtf8(out, text);
        out.push(10);
        x = true;
      } else {
        const out = this.out.stderr;
        out.addShort(0x203a726f727265n, 7);
        addAsUtf8(out, text);
        out.push(10);
        x = true;
      }
    }
    this.out.exitCode = 2;
  }

  colors(this: Pinned<Run>): boolean {
    return this.options.color ?? this.environment.stderr.colors;
  }

  fail(this: Pinned<Run>, text: Bytes): Outcome {
    "use inline";
    this.error(text);
    return this.out.moved();
  }

  /** Fails because the config or an ignore file can't be used. */
  failToStart(this: Pinned<Run>, flavor: FmtConfigFlavor, text: Bytes): Outcome {
    const out = pinned(this.fail(text));
    if (flavor === FmtConfigFlavor.Oxfmt || isInvalidValue(text)) out.exitCode = 1;
    return out.moved();
  }

  /** Prints warnings about the file `displayName`, which was formatted anyway. */
  reportWarnings(this: Pinned<Run>, displayName: Bytes, warnings: Lasting<Problem[]>): void {
    if (logLevelCmp(this.options.logLevel, LogLevel.Warn) >= 0) {
      for (const problem of warnings) {
        const printed = pinned(problem.print(displayName, Kind0.Warn, this.colors()));
        this.out.stderr.add(printed.bytes());
      }
    }
  }

  /**
   * Prints why the file `displayName` wasn't formatted. It doesn't copy Prettier's or oxfmt's layout, since their
   * messages differ from ours anyway.
   */
  report(this: Pinned<Run>, displayName: Bytes, failure: Failure): void {
    let problem: Problem;
    let kind: Kind0;
    let level: LogLevel;
    switch (failure.kind) {
      case FailureKind.Unread:
        problem = failure.value;
        kind = Kind0.Warn;
        level = LogLevel.Warn;
        break;
      case FailureKind.Syntax:
        problem = failure.value;
        kind = Kind0.Err;
        level = LogLevel.Error;
        break;
      case FailureKind.Bug:
        problem = Problem.new(THE_FORMATTER_FAILED);
        kind = Kind0.Err;
        level = LogLevel.Error;
        break;
      case FailureKind.Changed: {
        const what = failure.value;
        const text = pinned(concat(letters("Not formatted, because "), bytesNear(what)));
        problem = Problem.new(text.bytes());
        kind = Kind0.Err;
        level = LogLevel.Error;
        break;
      }
    }
    if (logLevelCmp(this.options.logLevel, level) >= 0) {
      const printed = pinned(problem.print(displayName, kind, this.colors()));
      this.out.stderr.add(printed.bytes());
    }
    if (kind === Kind0.Err) this.out.exitCode = 2;
  }

  /**
   * Returns what Prettier's `--debug-check` prints instead of the formatted standard input. `path` is from
   * `--stdin-filepath`.
   */
  static nameOfStdin(path: Bytes | null): Buf {
    "use inline";
    return path !== null ? toNative(Buf.of(path)) : Buf.ofText("(stdin)\n");
  }

  /** Prettier's `formatStdin` */
  formatStdin(this: Pinned<Run>, configs: Pinned<Configs>, ignored: Pinned<Ignored>, name: Bytes): Outcome {
    const text = caught((): Pinned<Buf> => readStdin(), ThrownVecU8);
    if (text instanceof ThrownVecU8) return this.fail(text.error.bytes());
    const path = pinned(resolve(this.environment.cwd.bytes(), fromNative(name).bytes()));
    const isReadOnly = this.options.check_ || this.options.listDifferent;
    // Prettier's `listDifferent` prints the `error.message` of what `check` throws and does nothing else.
    const exitsZeroOnError = configs.flavor === FmtConfigFlavor.Prettier && isReadOnly;
    // An ignored file's config isn't even read.
    const isInsidePackage = configs.flavor === FmtConfigFlavor.Prettier && ignored.isInNodeModules(path.bytes());
    if (isInsidePackage || ignored.ignoresFile(path.bytes(), null)) {
      this.out.stdout.become(text);
      return this.out.moved();
    }
    configs.withName(dirname(path.bytes()));
    const scope = caught((): Pinned<Scope> => configs.forDirectory(dirname(path.bytes())), ThrownFatal);
    if (scope instanceof ThrownFatal) {
      const error = scope.error;
      return this.failToStart(configs.flavor, error.bytes());
    }
    const language = languageOf(configs, scope, path.bytes());
    const isIgnored = ignored.ignoresFile(path.bytes(), configs.configIgnores(scope));
    const isPluginLanguage = configs.isFormattedByPlugin(scope, path.bytes());
    const notInstalled =
      language === Language.Other && isPluginLanguage ? pinned(this.notInstalled(configs, scope, path.bytes())) : pinned(new Vec<Bytes>());
    if (language === Language.Other && !isIgnored && isPluginLanguage && notInstalled.length === 0) {
      const config = configs.configFilePath(scope);
      return this.formatStdinWithPrettier([path.bytes(), config], [name, text.bytes()]);
    }
    const options = caught((): Pinned<Resolved> => configs.optionsFor(scope, path.bytes()), ThrownFatal);
    if (options instanceof ThrownFatal) {
      const error = options.error;
      return this.failToStart(configs.flavor, error.bytes());
    }
    // oxfmt echoes a Svelte component that it isn't set up to format.
    const isSkippedByOxfmt = language === Language.Unknown && configs.isOxfmtFor(scope) && isSvelteForOxfmt(path.bytes());
    if (isIgnored || isSkippedByOxfmt) {
      this.out.stdout.become(text);
      return this.out.moved();
    }
    // Same as for a file. A caller that gets the text back with exit code 0 would assume it's formatted.
    const allows = this.options.allowUnsupported;
    if (language === Language.Other) {
      this.reportUnsupported([[extensionOrName(path.bytes()), 1]], notInstalled.all());
      if (allows && !isReadOnly) this.out.stdout.become(text);
      return this.out.moved();
    }
    const missingPlugins = configs.missingPlugins(scope, path.bytes());
    if (language === Language.Supported && !allows && missingPlugins.length !== 0) {
      const names = pinned(new Vec<Bytes>());
      names.reserve(missingPlugins.length);
      for (const missingPlugin of missingPlugins) names.push(missingPlugin.bytes());
      this.reportSkippedForPlugins(1, names.all());
      return this.out.moved();
    }
    if (kindWithOptions(path.bytes(), options.options) === null) {
      // `handleError` stays silent with `--ignore-unknown`. `listDifferent` runs before it and prints the error.
      if (configs.flavor === FmtConfigFlavor.Prettier && this.options.ignoreUnknown && !isReadOnly) return this.out.moved();
      const out = pinned(this.failToStart(configs.flavor, hasNoParser(configs, path).bytes()));
      if (exitsZeroOnError) out.exitCode = 0;
      return out.moved();
    }
    const kind = kindWithOptions(path.bytes(), options.options);
    onlyWhereSorted(options.options, kind);
    const piped = new Piped(text, name, [path.bytes()]);
    return this.printStdin(configs, piped, options);
  }

  /**
   * `prettier --parser x < file`: Prettier's `formatStdin` without `--stdin-filepath`. Nothing that's keyed on a
   * file name applies: ignore files, overrides, `.editorconfig`.
   */
  formatUnnamedStdin(this: Pinned<Run>, configs: Pinned<Configs>): Outcome {
    // Prettier prints its usage. `isatty` is also true for `NUL` on Windows.
    if (isStdinTty()) return this.fail(PARSER_WITHOUT_FILES);
    const text = caught((): Pinned<Buf> => readStdin(), ThrownVecU8);
    if (text instanceof ThrownVecU8) return this.fail(text.error.bytes());
    const isReadOnly = this.options.check_ || this.options.listDifferent;
    const exitsZeroOnError = configs.flavor === FmtConfigFlavor.Prettier && isReadOnly;
    const scope2 = caught(() => configs.forDirectory(this.environment.cwd.bytes()), ThrownFatal);
    let found: [Pinned<Resolved>, Pinned<Scope>] | ThrownFatal;
    try {
      if (scope2 instanceof ThrownFatal) throw scope2;
      found = [configs.optionsWithoutName(scope2), scope2];
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      found = e;
    }
    if (found instanceof ThrownFatal) {
      const error = found.error;
      return this.failToStart(configs.flavor, error.bytes());
    }
    const [options, scope] = found;
    // `--config-precedence` can make a config file without `parser` win over the flag.
    const optionsParser = options.options.parser;
    const parser = optionsParser !== null ? kept(optionsParser) : null;
    if (parser === null) {
      if (configs.flavor === FmtConfigFlavor.Prettier && this.options.ignoreUnknown && !isReadOnly) return this.out.moved();
      this.error(letters("No parser and no file path given, couldn't infer a parser."));
      if (exitsZeroOnError) this.out.exitCode = 0;
      return this.out.moved();
    }
    const kind = kindFromParser(parser);
    if (!(kind !== null && (kind.kind !== FilesKindKind.Svelte || options.options.svelte.isOn))) {
      // Without the plugin, Prettier has no `svelte` parser either.
      if (isText(parser, "svelte") || !configs.listsUnknownPlugins(scope, null)) {
        this.error(cannotResolveParser(parser).bytes());
        this.out.exitCode = (this.isNative as boolean) ? 2 : !(this.isNative as boolean) && exitsZeroOnError ? 0 : 1;
        return this.out.moved();
      }
      // The parser can only come from a plugin.
      const notInstalled = pinned(this.notInstalled(configs, scope, null));
      if (notInstalled.length === 0) {
        const config = configs.configFilePath(scope);
        return this.formatStdinWithPrettier([null, config], [letters("stdin"), text.bytes()]);
      }
      this.reportUnsupported([[parser, 1]], notInstalled.all());
      if (this.options.allowUnsupported && !isReadOnly) this.out.stdout.become(text);
      return this.out.moved();
    }
    const missingPlugins = configs.missingPlugins(scope, null);
    if (!this.options.allowUnsupported && missingPlugins.length !== 0) {
      const names = pinned(new Vec<Bytes>());
      names.reserve(missingPlugins.length);
      for (const missingPlugin of missingPlugins) names.push(missingPlugin.bytes());
      this.reportSkippedForPlugins(1, names.all());
      return this.out.moved();
    }
    onlyWhereSorted(options.options, kind);
    const paths = syntaxesToTry(parser, text.bytes());
    const piped = new Piped(text, letters("stdin"), paths);
    return this.printStdin(configs, piped, options);
  }

  /** Returns the missing packages among those needed to hand the file at `path` to the project's own Prettier. */
  notInstalled(this: Pinned<Run>, configs: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes | null): Vec<Bytes> {
    const missing = pinned(new Vec<Bytes>());
    const pluginsFor = configs.pluginsFor(scope, path);
    const pluginss: Lasting<Plugins[]> = pluginsFor !== null ? [pluginsFor] : [];
    const bufs = cowDeref2<Pinned<Options>>(configs.options).plugins.all();
    for (const package_ of [letters("prettier")] as const) {
      if (!isInstalled(this.environment.cwd.bytes(), package_) && !missing.all().some(other => isSame(other, package_)))
        missing.push(package_);
    }
    for (const part of pluginss) {
      for (const package_ of part.packages.all()) {
        const package2 = package_.bytes();
        if (!isInstalled(this.environment.cwd.bytes(), package2) && !missing.all().some(other => isSame(other, package2)))
          missing.push(package2);
      }
    }
    for (const package_ of bufs) {
      const package2 = package_.bytes();
      if (!isInstalled(this.environment.cwd.bytes(), package2) && !missing.all().some(other => isSame(other, package2)))
        missing.push(package2);
    }
    return missing.moved();
  }

  /** Formats standard input in a plugin's language. See `prettier.rs`. `displayName` is its name in error messages. */
  formatStdinWithPrettier(this: Pinned<Run>, given: [Bytes | null, Bytes | null], given2: [Bytes, Bytes]): Outcome {
    const [path, config] = given;
    const [displayName, text] = given2;
    const isReadOnly = this.options.check_ || this.options.listDifferent;
    const size = u64(text.length);
    const bridge = Prettier.new(this.environment, this.options, [1, size], 1);
    const formatted = caught((): Pinned<Buf> => bridge.format(path, config, text), ThrownUnformatted);
    if (formatted instanceof ThrownUnformatted && formatted.error.kind === UnformattedKind.Message && isReadOnly) {
      const message = formatted.error.value;
      // Prettier's `listDifferent` prints the `error.message` of what `check` throws and does nothing else.
      this.error(message.bytes());
      this.out.exitCode = 0;
    } else {
      done2: {
        if (formatted instanceof ThrownUnformatted && formatted.error.kind === UnformattedKind.Thrown) {
          const why = formatted.error.value;
          if (startsWithText(why.bytes(), "ConfigError: ")) {
            // For a `ConfigError`, such as a parser that no plugin provides, Prettier's `handleError` prints only
            // `error.message`.
            const message = cut(why.room, 13, why.length);
            const end = indexOf(message, letters("\n    at ")) ?? message.length;
            this.error(cut(message, 0, end));
            this.out.exitCode = 1;
            break done2;
          }
        }
        if (formatted instanceof ThrownUnformatted) {
          const why = formatted.error;
          this.error(concat(displayName, letters(": "), fmtPrettierDescribe(why).bytes()).bytes());
        } else {
          if (isReadOnly) {
            if (!isSame(formatted.bytes(), text) && !this.options.write) {
              this.log(letters("(stdin)"));
              this.out.exitCode = 1;
            }
          } else if (this.options.debugCheck) {
            this.out.stdout.become(Run.nameOfStdin(path));
          } else {
            this.out.stdout.become(formatted);
          }
        }
      }
    }
    return this.out.moved();
  }

  /** Formats standard input, then prints the result or the `--check` verdict. */
  printStdin(this: Pinned<Run>, configs: Pinned<Configs>, piped: Piped, options: Pinned<Resolved>): Outcome {
    const { text, displayName: name } = piped;
    const paths = piped.paths;
    const isReadOnly = this.options.check_ || this.options.listDifferent;
    const exitsZeroOnError = configs.flavor === FmtConfigFlavor.Prettier && isReadOnly;
    {
      using made = configs.warnings.lock();
      for (const warning of made.unsynchronizedValue.taken().all()) this.warn(warning.bytes());
    }
    const names = pinned(Session.new());
    let namesLives = true;
    try {
      // Prettier's `listDifferent` runs first and returns, so `--debug-check` never happens.
      const verifies = this.options.debugCheck && !isReadOnly;
      const scratch = Scratches.default();
      let result: [Pinned<Buf>, u32 | null] | ThrownFmtFailure;
      try {
        const f = (options: Pinned<Resolved>): [Pinned<Buf>, u32 | null] => {
          let firstFailure: Failure | null = null;
          for (const path of paths) {
            const result = caught(
              () => format(path, text.bytes(), options, [new AtomInternerAsIntern(Interner.newIn(names)), names], scratch, verifies),
              ThrownFmtFailure,
            );
            if (result instanceof ThrownFmtFailure && result.error.kind === FailureKind.Syntax) {
              const failure: Failure = result.error;
              if (firstFailure === null) firstFailure = failure;
            } else {
              if (result instanceof ThrownFmtFailure) throw result;
              return result;
            }
          }
          throw new ThrownFmtFailure(firstFailure ?? { kind: FailureKind.Bug });
        };
        result = f(options);
      } catch (e) {
        if (!(e instanceof ThrownFmtFailure)) throw e;
        result = e;
      }
      let formatted = result;
      const tailwind = options.options.tailwind;
      if (tailwind !== null && tailwind.getHasMissed()) {
        const result = failureOf(() => configs.classes.ask(this.environment), ThrownVecU8);
        if (!(result instanceof ThrownVecU8)) {
          tailwind.hasMissedAt[0] = false;
        } else {
          if (result instanceof ThrownVecU8 && this.options.allowUnsupported) {
            // Same as for a file.
            this.warn(result.error.bytes());
            options.options.tailwind = null as Pinned<Tailwind> | null;
          } else {
            if (!(result instanceof ThrownVecU8)) unreachable();
            return this.fail(result.error.bytes());
          }
        }
        try {
          const f = (options: Pinned<Resolved>): [Pinned<Buf>, u32 | null] => {
            let firstFailure: Failure | null = null;
            for (const path of paths) {
              const result = caught(
                () => format(path, text.bytes(), options, [new AtomInternerAsIntern(Interner.newIn(names)), names], scratch, verifies),
                ThrownFmtFailure,
              );
              if (result instanceof ThrownFmtFailure && result.error.kind === FailureKind.Syntax) {
                const failure: Failure = result.error;
                if (firstFailure === null) firstFailure = failure;
              } else {
                if (result instanceof ThrownFmtFailure) throw result;
                return result;
              }
            }
            throw new ThrownFmtFailure(firstFailure ?? { kind: FailureKind.Bug });
          };
          formatted = f(options);
        } catch (e) {
          if (!(e instanceof ThrownFmtFailure)) throw e;
          formatted = e;
        }
        const optionsTailwind = options.options.tailwind;
        if (optionsTailwind !== null && optionsTailwind.getHasMissed()) return this.fail(unknownClassOrderError(name).bytes());
      }
      if (!(formatted instanceof ThrownFmtFailure)) this.reportWarnings(name, scratch.warnings.all());
      const failure = formatted;
      if (failure instanceof ThrownFmtFailure && failure.error.kind === FailureKind.Unread) {
        const failure2: Failure = failure.error;
        this.report(name, failure2);
        if (!isReadOnly) this.out.stdout.become(text);
      } else {
        done2: {
          if (failure instanceof ThrownFmtFailure && failure.error.kind === FailureKind.Syntax) {
            const failure2: Failure = failure.error;
            if (exitsZeroOnError) {
              this.report(name, failure2);
              this.out.exitCode = 0;
              break done2;
            }
          }
          if (failure instanceof ThrownFmtFailure) {
            const failure2 = failure.error;
            this.report(name, failure2);
          } else {
            const formatted = failure[0];
            if (isReadOnly) {
              // Prettier's `listDifferent` reports nothing with `--write`, and the text isn't printed either.
              if (!isSame(formatted.bytes(), text.bytes()) && !this.options.write) {
                this.log(letters("(stdin)"));
                this.out.exitCode = 1;
              }
            } else if (verifies) {
              const hasFileName = !this.options.formatsUnnamedStdin();
              const path = paths.length > 0 && hasFileName ? paths[0] : null;
              this.out.stdout.become(Run.nameOfStdin(path));
            } else {
              const [formatted, cursor] = failure;
              this.out.stdout.become(formatted);
              // Like Prettier, print the cursor's new offset.
              if (cursor !== null) {
                const out = this.out.stderr;
                out.addDigits(cursor);
                out.push(10);
              }
            }
          }
        }
      }
      return this.out.moved();
    } finally {
      if (namesLives) names.drop();
    }
  }

  /** Prettier's `formatFiles` */
  formatFiles(this: Pinned<Run>, configs: Pinned<Configs>, ignored: Pinned<Ignored>): Outcome {
    const options = this.options;
    const cwd = this.environment.cwd;
    // Files are written unless a flag disables that.
    const reportsUnformattedOnly = (options.check_ || options.listDifferent) && !options.write;
    const isReadOnly = reportsUnformattedOnly || options.debugCheck;
    const isOxfmt = configs.flavor === FmtConfigFlavor.Oxfmt;
    const optionsOnly = options.only;
    const only2: Pinned<Files> | ThrownFatal | null =
      optionsOnly !== null ? caught((): Pinned<Files> => Files.read(optionsOnly, this.environment, false), ThrownFatal) : null;
    let result: Pinned<Files> | null | ThrownFatal;
    try {
      if (only2 !== null) {
        if (only2 instanceof ThrownFatal) throw only2;
        result = only2;
      } else {
        result = null;
      }
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      result = e;
    }
    if (result instanceof ThrownFatal) {
      const error = result.error;
      return this.fail(error.bytes());
    }
    const only3 = result as Pinned<Files> | null;
    const only22 = only3;
    if ((options.check_ as boolean) && !this.isNative) {
      this.log(letters("Checking formatting..."));
      if (isOxfmt) this.log(NOTHING);
    }
    // Has to come before the first parallel region. The pool's threads have enough stack to walk a tree as deep as a parser
    // allows.
    useDedicatedPool("Bun Format");
    const pool = Pool.new(options.threads);
    const dot = pinned(Buf.ofText("."));
    const patterns: Lasting<Pinned<Buf>[]> = options.patterns.length === 0 ? [dot] : options.patterns.all();
    const scratches = GuardedBy.new<Pinned<Vec<[ThreadId, u8]>>, never>(new Vec<[u32, u8]>());
    const end = Math.max(pool.threads, 1);
    const names2 = pinned(new Vec<Pinned<Session>>());
    names2.reserve(end);
    for (let i = 0; i < end; i++) names2.push(Session.new());
    const names = names2;
    try {
      const atoms = pinned(InternerPerThread.newIn(names2.all()));
      const memory = pinned(Session.new());
      let memoryLives = true;
      try {
        // Tailwind can't be asked and `--allow-unsupported` permits that, so classes stay unsorted.
        const skipsClassSorting = only<boolean>(false);
        const writtenFiles = GuardedBy.default<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>(() =>
          HashSet.default<Pinned<Buf>, typeof OfBuf>(OfBuf),
        );
        // A file with several hard links is overwritten in place. A thread reading it through another link at the same
        // time could see partial text and write that back. So each link is locked from its read to its write. The lock
        // is picked by inode modulo 32, so unrelated files occasionally wait for each other.
        const linkLocks = madeTimes<Pinned<GuardedBy2<true>>>(32, () => GuardedBy2.default_3());
        const unwrittenBytes = only<usize>(0);
        // Leaves the warnings in `scratch`. `null` if it's to be called again with `mayWrite`.
        const formatTarget = (target: Pinned<Target>, options: Pinned<Resolved>, scratch: Scratches, mayWrite: boolean): Done | null => {
          const targetLinked = target.linked;
          const linked = targetLinked !== null && !isReadOnly ? targetLinked : null;
          const linkLock = linked !== null ? linkLocks[int(linked[1] & 31n)].lock() : null;
          try {
            const began = nanoseconds(true);
            if (skipsClassSorting[0]) options.options.tailwind = null as Pinned<Tailwind> | null;
            const kind = kindWithOptions(target.path.bytes(), options.options);
            onlyWhereSorted(options.options, kind);
            const result = caught((): Pinned<Buf> => read(only22, target.path.bytes(), scratch.roomForText), ThrownSysErrorError);
            if (result instanceof ThrownSysErrorError) {
              if (result instanceof ThrownSysErrorError && !mayWrite) return null;
              if (!(result instanceof ThrownSysErrorError)) unreachable();
              const why = driverFsDescribe(result.error).bytes();
              const displayName = pinned(relative(cwd.bytes(), target.path.bytes()));
              return {
                kind: DoneKind.Failed,
                value: pinned(concat(letters('Unable to read file "'), displayName.bytes(), letters('":\n'), why)),
              };
            }
            const text = result as Pinned<Buf>;
            if (text.room.length > scratch.roomForText.length && text.room.length <= MOST_ROOM_KEPT) scratch.roomForText = text.room;
            scratch.takeOutputsBack(0);
            if (!mayWrite) scratch.hashOfText = hash(text.bytes());
            const result2 = caught(
              () =>
                format(
                  target.path.bytes(),
                  text.bytes(),
                  options,
                  [new InternerPerThreadAsIntern(atoms), memory],
                  scratch,
                  this.options.debugCheck,
                ),
              ThrownFmtFailure,
            );
            if (result2 instanceof ThrownFmtFailure) {
              const failure = result2.error;
              scratch.warnings.length = 0;
              return { kind: DoneKind.NotFormatted, value: failure };
            }
            const formatted = result2[0];
            const formatted2 = formatted;
            const tailwind = options.options.tailwind;
            if (tailwind !== null && tailwind.getHasMissed()) {
              scratch.warnings.length = 0;
              return { kind: DoneKind.Deferred };
            }
            if (isSame(formatted2.bytes(), text.bytes())) return { kind: DoneKind.Unchanged };
            if (!isReadOnly) {
              if (only22 !== null && only22.isPartlyStaged(target.path.bytes())) return { kind: DoneKind.PartlyStaged };
              if (mayWrite) {
                const formatted = formatted2.bytes();
                const before = DURATION_ZERO as u64;
                const result = failureOf(() => writeAtomically(writtenFiles, cwd.bytes(), target.path.bytes(), formatted), ThrownVecU8);
                if (!(result instanceof ThrownVecU8)) {
                  return { kind: DoneKind.Different, value: saturatingAddU64(before, saturatingSubU64(nanoseconds(true), began)) };
                }
                const why = result.error;
                const name = pinned(relative(cwd.bytes(), target.path.bytes()));
                return {
                  kind: DoneKind.Failed,
                  value: pinned(concat(letters('Unable to write file "'), name.bytes(), letters('":\n'), why.bytes())),
                };
              }
              const size = formatted2.length;
              let was: usize = unwrittenBytes[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(unwrittenBytes, 0, was, was + size);
                isDone = old === was;
                was = old;
              }
              const kept = was;
              if (kept + size > MAX_UNWRITTEN_BYTES) {
                let was: usize = unwrittenBytes[0];
                let isDone = false;
                while (!isDone) {
                  const old = Relaxed.compareExchange(unwrittenBytes, 0, was, was - size);
                  isDone = old === was;
                  was = old;
                }
                scratch.warnings.length = 0;
                return null;
              }
              return {
                kind: DoneKind.Unwritten,
                value: new Unwritten(pinned(formatted2.clone()), saturatingSubU64(nanoseconds(true), began)),
              };
            }
            // Without a Prettier or oxfmt config, minified code and lock files are only formatted when they're named.
            return { kind: DoneKind.Different, value: saturatingSubU64(nanoseconds(true), began) };
          } finally {
            if (linkLock !== null) linkLock.drop();
          }
        };
        const sizeMeanwhile = only<u64>(0n);
        const meanwhile = pinned(
          new Meanwhile(
            target => {
              if (isGenerated(target.path.bytes()) && configs.isNativeIn(target.scope)) return When.Never;
              const scope = target.scope;
              const path = target.path.bytes();
              const maySetParser = configs.maySetParser(scope);
              let language: Language;
              if (maySetParser) {
                const soundOptionsFor = configs.soundOptionsFor(scope, path, May.Nothing);
                language = soundOptionsFor !== null ? languageWith(soundOptionsFor.options.parser, configs, scope, path) : Language.Other;
              } else {
                language = languageWith(null, configs, scope, path);
              }
              switch (language) {
                case Language.Supported:
                  if (
                    target.linked !== null ||
                    (!(options.allowUnsupported as boolean) && configs.missingPlugins(target.scope, target.path.bytes()).length !== 0)
                  )
                    return When.AfterSearch;
                  return When.Now;
                case Language.Unknown:
                  if (target.ignoresUnknown || options.ignoreUnknown) return When.Never;
                  return When.AfterSearch;
                default:
                  return When.AfterSearch;
              }
            },
            /* start */ (): ((a: Pinned<Target>, b: boolean) => boolean) => {
              const borrowed = pinned(new BorrowedScratches(Scratches.default(), scratches));
              let borrowedLives = true;
              let target: (a: Pinned<Target>, b: boolean) => boolean;
              try {
                borrowedLives = false;
                target = (target2: Pinned<Target>, hasSearchSucceeded: boolean): boolean => {
                  const may = hasSearchSucceeded ? May.ReadFiles : May.Nothing;
                  const options = configs.soundOptionsFor(target2.scope, target2.path.bytes(), may);
                  const scratch = borrowed.scratch;
                  if (!(options !== null && scratch !== null)) return true;
                  const old = Relaxed.add(sizeMeanwhile, 0, target2.size);
                  const done = formatTarget(target2, options, scratch, hasSearchSucceeded);
                  if (done !== null && !hasSearchSucceeded) target2.hashOfText = scratch.hashOfText;
                  if (done !== null && done.kind === DoneKind.Unchanged && scratch.warnings.length === 0) return false;
                  const warnings = pinned(scratch.warnings.taken());
                  target2.done = done !== null ? boxed<[Done, Pinned<Vec<Problem>>]>([done, warnings]) : null;
                  return true;
                };
              } finally {
                if (borrowedLives) borrowed.dropSelf();
              }
              return target;
            },
            /* hasLeftOutFiles */ false,
            /* unchanged */ 0,
          ),
        );
        const needsAllFiles = only22 !== null || this.modules !== null || options.listFiles || options.debugCheck;
        const started = nanoseconds(true);
        const flavor = configs.flavor as FmtConfigFlavor;
        const expand =
          flavor === FmtConfigFlavor.Prettier
            ? (
                a: Pinned<Configs>,
                b: Pool,
                c: Pinned<Ignored>,
                d: Lasting<Pinned<Buf>[]>,
                e: boolean,
                f: Pinned<Meanwhile> | null,
              ): Pinned<Vec<Expanded>> => {
                return fmtFilesExpand(a, b, c, d, e, f);
              }
            : (
                a: Pinned<Configs>,
                b: Pool,
                c: Pinned<Ignored>,
                d: Lasting<Pinned<Buf>[]>,
                e: boolean,
                f: Pinned<Meanwhile> | null,
              ): Pinned<Vec<Expanded>> => {
                return expandAsOxfmt(a, b, c, d, e, f);
              };
        const result = caught(
          () => expand(configs, pool, ignored, patterns, options.errorOnUnmatchedPattern, !needsAllFiles ? meanwhile : null),
          ThrownFatal,
        );
        if (result instanceof ThrownFatal) {
          const error = result.error;
          return this.failToStart(configs.flavor, error.bytes());
        }
        const expanded2 = result as Pinned<Vec<Expanded>>;
        const expanded = expanded2;
        const expanded3 = expanded;
        if (only22 !== null) {
          const only2 = only22 as Pinned<Files>;
          expanded3.retain(it => {
            if (it.kind === ExpandedKind.File) {
              const target = it.value;
              return only2.has(target.path.bytes());
            }
            return true;
          });
          if (expanded3.length === 0) {
            if (logLevelCmp(options.logLevel, LogLevel.Log) >= 0) {
              const out = this.out.stderr;
              out.addText(only2.noFilesMessage("format"));
              out.push(10);
            }
            return this.out.moved();
          }
        }
        const finding = saturatingSubU64(nanoseconds(true), started);
        // Extensions of files in unsupported languages, with how many files have each.
        const others = pinned(new Vec<[Bytes, usize]>());
        // How many files are skipped because of plugins that `bun fmt` doesn't include, and those plugins' names.
        let leftForPlugins: [usize, Pinned<Vec<Bytes>>] = [0, pinned(new Vec<Bytes>())];
        // Keyed by the file's index in `expanded`.
        const warnings = GuardedBy.new<Pinned<Vec<[usize, Pinned<Vec<Problem>>]>>, never>(new Vec<[usize, Pinned<Vec<Problem>>]>());
        const expandeds = expanded3.all();
        const done = pinned(new Vec<Done | null>());
        done.reserve(expandeds.length);
        for (let i = 0; i < expandeds.length; i++) {
          const f = (given: [usize, One<Expanded>]): Done | null => {
            const index = given[0];
            const x = given[1][0] as Expanded;
            if (x.kind !== ExpandedKind.File) return null;
            const target = x.value;
            const old = target.done;
            target.done = null;
            if (old === null) return null;
            const [done, all] = old.value;
            if (all.length !== 0) warnings.getMut().push([index, all]);
            return done;
          };
          done.push(f([i, oneOf<Expanded>(expandeds, i)]));
        }
        const work = pinned(new Vec<[usize, Pinned<Target>]>());
        // Files handed to the project's own Prettier, and the packages that must be installed before more files can be.
        const handedOver = pinned(new Vec<[usize, Pinned<Target>]>());
        const notInstalled = pinned(new Vec<Bytes>());
        const packages = pinned(new Vec<[Bytes, boolean]>());
        const classify = (it: Expanded): Language | null => {
          if (it.kind !== ExpandedKind.File) return null;
          const target = it.value;
          const language = languageOf(configs, target.scope, target.path.bytes());
          return (
            (target.isNamed as boolean)
              ? !ignored.ignoresFile(target.path.bytes(), configs.configIgnores(target.scope))
              : !(isGenerated(target.path.bytes()) && configs.isNativeIn(target.scope))
          )
            ? language
            : null;
        };
        const classified = pinned(
          configs.withWarningsInOrder(
            () => pool.map<Language | null, Expanded, Expanded, never>(expanded3.all(), classify),
            () => {
              return mappedList<Expanded, Language | null>(expanded3.all(), item => classify(item));
            },
          ),
        );
        const expandeds2 = expanded3.all();
        const languages = classified.all();
        const count = Math.min(expandeds2.length, languages.length);
        for (let index = 0; index < count; index++) {
          const it = expandeds2[index];
          const language = languages[index];
          if (!(it.kind === ExpandedKind.File && language !== null)) continue;
          const target = it.value;
          const missingPlugins: Lasting<Pinned<Buf>[]> = (options.allowUnsupported as boolean)
            ? []
            : configs.missingPlugins(target.scope, target.path.bytes());
          switch (language as Language) {
            case Language.Supported:
              if (missingPlugins.length !== 0) {
                leftForPlugins = [leftForPlugins[0] + 1, leftForPlugins[1]];
                for (const name of missingPlugins) {
                  if (!leftForPlugins[1].all().some(other => isSame(other, name.bytes()))) leftForPlugins[1].push(name.bytes());
                }
                break;
              }
              work.push([index, target]);
              break;
            case Language.Other: {
              if (configs.isFormattedByPlugin(target.scope, target.path.bytes())) {
                const bytess: Lasting<Bytes[]> = [letters("prettier")];
                const pluginsFor = configs.pluginsFor(target.scope, target.path.bytes());
                const pluginss: Lasting<Plugins[]> = pluginsFor !== null ? [pluginsFor] : [];
                const bufs = cowDeref2<Pinned<Options>>(configs.options).plugins.all();
                let found: boolean = true;
                const vec = pinned(new Vec<Bytes>());
                for (const item of [letters("prettier")] as const) vec.push(item);
                for (const part of pluginss) {
                  for (const package2 of part.packages.all()) vec.push(package2.bytes());
                }
                for (const buf of bufs) vec.push(buf.bytes());
                outer2: for (const item of vec.all()) {
                  const known = packages.all().find(item2 => isSame(item2[0], item)) ?? null;
                  let holds: boolean;
                  if (known !== null) {
                    holds = known[1];
                  } else {
                    packages.push([item, isInstalled(cwd.bytes(), item)]);
                    holds = packages.length > 0 && packages.room[packages.length - 1][1];
                  }
                  if (!holds) {
                    found = false;
                    break;
                  }
                }
                if (found) {
                  handedOver.push([index, target]);
                  break;
                }
              }
              if (configs.isFormattedByPlugin(target.scope, target.path.bytes())) {
                const bytess: Lasting<Bytes[]> = [letters("prettier")];
                const pluginsFor = configs.pluginsFor(target.scope, target.path.bytes());
                const pluginss: Lasting<Plugins[]> = pluginsFor !== null ? [pluginsFor] : [];
                const bufs = cowDeref2<Pinned<Options>>(configs.options).plugins.all();
                const vec = pinned(new Vec<Bytes>());
                for (const item of [letters("prettier")] as const) vec.push(item);
                for (const part of pluginss) {
                  for (const package2 of part.packages.all()) vec.push(package2.bytes());
                }
                for (const buf of bufs) vec.push(buf.bytes());
                for (const package_ of vec.all()) {
                  const known = packages.all().find(item => isSame(item[0], package_)) ?? null;
                  let holds: boolean;
                  if (known !== null) {
                    holds = known[1];
                  } else {
                    packages.push([package_, isInstalled(cwd.bytes(), package_)]);
                    holds = packages.length > 0 && packages.room[packages.length - 1][1];
                  }
                  if (!holds && !notInstalled.all().some(other => isSame(other, package_))) notInstalled.push(package_);
                }
              }
              const kind = extensionOrName(target.path.bytes());
              const bytess = others.all();
              let entry: One<[Bytes, usize]> | null = null;
              for (let i = 0; i < bytess.length; i++) {
                if (isSame(bytess[i][0], kind)) {
                  entry = oneOf<[Bytes, usize]>(bytess, i);
                  break;
                }
              }
              if (entry !== null) entry[0] = [entry[0][0], entry[0][1] + 1];
              else others.push([kind, 1]);
              break;
            }
            default: {
              if ((target.ignoresUnknown as boolean) || options.ignoreUnknown) break;
              const path = pinned(target.path.clone());
              const next: Done = { kind: DoneKind.Failed, value: hasNoParser(configs, path) };
              done.room[index] = next;
              break;
            }
          }
        }
        const modules = this.modules;
        if (modules !== null) {
          const sorted = pinned(
            new Sorted(
              /* found */ expanded3.all(),
              /* formatted */ work.all(),
              handedOver.all(),
              others.all(),
              leftForPlugins[0],
              notInstalled.all(),
            ),
          );
          const how = new DriverDoctorHow(options.asJson, options.color ?? this.environment.stdout.colors);
          const result = caught((): Pinned<Buf> => doctorReport([configs, cwd.bytes()], pool, sorted, modules, how), ThrownFatal);
          if (!(result instanceof ThrownFatal)) {
            const report = result as Pinned<Buf>;
            this.out.stdout.become(report);
            return this.out.moved();
          }
          const error = result.error;
          return this.failToStart(configs.flavor, error.bytes());
        }
        if (options.listFiles) {
          const targets = work.all();
          const handedOverTargets = handedOver.all();
          for (const [, target] of targets) {
            this.out.stdout.add(relative(cwd.bytes(), target.path.bytes()).bytes());
            this.out.stdout.push(10);
          }
          for (const [, target] of handedOverTargets) {
            this.out.stdout.add(relative(cwd.bytes(), target.path.bytes()).bytes());
            this.out.stdout.push(10);
          }
          return this.out.moved();
        }
        // Largest first, so no thread starts a big file when the others are nearly done.
        sortSliceBy<[usize, Pinned<Target>]>(work.all(), (a, b) => {
          return orderOf(b[1].size, a[1].size);
        });
        const started2 = nanoseconds(true);
        let bridge: Prettier | null;
        if (handedOver.length !== 0) {
          const targets = handedOver.all();
          let sum: u64 = 0n;
          for (const target of targets) sum = sum + target[1].size;
          const size = handedOver.length;
          bridge = Prettier.new(this.environment, options, [size, sum], pool.threads);
        } else {
          bridge = null;
        }
        const results = GuardedBy.new<Pinned<Vec<Done | null>>, never>(done);
        const end = work.length;
        const left = pinned(new Vec<usize>());
        for (let item = 0; item < end; item++) {
          const made = results.lock();
          let holds: boolean;
          try {
            const x = made.unsynchronizedValue.room[work.room[item][0]];
            if (x === null || (x !== null && x.kind === DoneKind.Unwritten)) holds = true;
            else holds = false;
          } finally {
            made.drop();
          }
          if (!holds) continue;
          left.push(item);
        }
        const targets = work.all();
        let sum: u64 = 0n;
        for (const target of targets) sum = sum + target[1].size;
        const leftCount = left.length;
        const at = (at2: usize): usize => left.room[at2];
        const workers = Math.min(pool.threadsFor(sum), leftCount);
        const bands = new Bands(leftCount, workers, file => work.room[at(file)][1].size);
        pool.forEachWorker(workers, worker => {
          const scratch = Scratches.default();
          for (;;) {
            const next2 = bands.take(worker);
            if (next2 === null) return;
            const at2 = at(next2);
            {
              const [index, target] = work.room[at2];
              const made = results.lock();
              let done2: Done | null;
              try {
                const old = made.unsynchronizedValue.room[index];
                made.unsynchronizedValue.room[index] = null;
                done2 = old;
              } finally {
                made.drop();
              }
              const before = done2;
              if (before !== null && before.kind === DoneKind.Unwritten) {
                const it = before.value;
                const result = caught((): Pinned<Buf> => read(only22, target.path.bytes()), ThrownSysErrorError);
                if (!(result instanceof ThrownSysErrorError) && target.hashOfText === hash(result.bytes())) {
                  const formatted = it.formatted.bytes();
                  const began = nanoseconds(true);
                  const before = it.took;
                  const result2 = failureOf(() => writeAtomically(writtenFiles, cwd.bytes(), target.path.bytes(), formatted), ThrownVecU8);
                  let done: Done;
                  if (!(result2 instanceof ThrownVecU8)) {
                    done = { kind: DoneKind.Different, value: saturatingAddU64(before, saturatingSubU64(nanoseconds(true), began)) };
                  } else {
                    const why = result2.error;
                    const name = pinned(relative(cwd.bytes(), target.path.bytes()));
                    done = {
                      kind: DoneKind.Failed,
                      value: pinned(concat(letters('Unable to write file "'), name.bytes(), letters('":\n'), why.bytes())),
                    };
                  }
                  const done2: Done = done;
                  using made = results.lock();
                  made.unsynchronizedValue.room[index] = done2 as Done | null;
                  continue;
                }
                using made = warnings.lock();
                made.unsynchronizedValue.retain((it): boolean => it[0] !== index);
              }
              const result = caught((): Pinned<Resolved> => configs.optionsFor(target.scope, target.path.bytes()), ThrownFatal);
              let done: Done | null;
              if (!(result instanceof ThrownFatal)) {
                const options = result as Pinned<Resolved>;
                done = formatTarget(target, options, scratch, true);
              } else {
                done = { kind: DoneKind.Failed, value: result.error };
              }
              if (scratch.warnings.length !== 0) {
                const scratchWarnings = pinned(scratch.warnings.taken());
                using made = warnings.lock();
                made.unsynchronizedValue.push([index, scratchWarnings]);
              }
              using resultsMade = results.lock();
              resultsMade.unsynchronizedValue.room[index] = done as Done | null;
            }
          }
        });
        const workEnd = work.length;
        const deferred = pinned(new Vec<usize>());
        for (let item = 0; item < workEnd; item++) {
          const made = results.lock();
          let holds: boolean;
          try {
            const x = made.unsynchronizedValue.room[work.room[item][0]];
            if (x !== null && x.kind === DoneKind.Deferred) holds = true;
            else holds = false;
          } finally {
            made.drop();
          }
          if (!holds) continue;
          deferred.push(item);
        }
        let classesAreUnknown: Pinned<Buf> | null = null;
        if (deferred.length !== 0) {
          let buf: Pinned<Buf> | null;
          try {
            configs.classes.ask(this.environment);
            buf = null;
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            buf = e.error;
          }
          classesAreUnknown = buf as Pinned<Buf> | null;
          // This second pass runs even if `ask` failed. A Tailwind that can't be asked fails only its own files, and
          // the other Tailwinds' answers are stored.
          const count = deferred.length;
          const at = (at2: usize): usize => deferred.room[at2];
          const next = only<usize>(0);
          pool.forEachWorker(Math.min(pool.threadsFor(sum), count), given => {
            const scratch = Scratches.default();
            for (;;) {
              let next2: usize = next[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(next, 0, next2, next2 + 1);
                isDone = old === next2;
                next2 = old;
              }
              if (next2 >= count) return;
              const at2 = at(next2);
              {
                const [index, target] = work.room[at2];
                const made = results.lock();
                let done: Done | null;
                try {
                  const old = made.unsynchronizedValue.room[index];
                  made.unsynchronizedValue.room[index] = null;
                  done = old;
                } finally {
                  made.drop();
                }
                const before = done;
                if (before !== null && before.kind === DoneKind.Unwritten) {
                  const it = before.value;
                  const result = caught((): Pinned<Buf> => read(only22, target.path.bytes()), ThrownSysErrorError);
                  if (!(result instanceof ThrownSysErrorError) && target.hashOfText === hash(result.bytes())) {
                    const formatted = it.formatted.bytes();
                    const began = nanoseconds(true);
                    const before = it.took;
                    const result2 = failureOf(
                      () => writeAtomically(writtenFiles, cwd.bytes(), target.path.bytes(), formatted),
                      ThrownVecU8,
                    );
                    let done: Done;
                    if (!(result2 instanceof ThrownVecU8)) {
                      done = { kind: DoneKind.Different, value: saturatingAddU64(before, saturatingSubU64(nanoseconds(true), began)) };
                    } else {
                      const why = result2.error;
                      const name = pinned(relative(cwd.bytes(), target.path.bytes()));
                      done = {
                        kind: DoneKind.Failed,
                        value: pinned(concat(letters('Unable to write file "'), name.bytes(), letters('":\n'), why.bytes())),
                      };
                    }
                    const done2: Done = done;
                    using made = results.lock();
                    made.unsynchronizedValue.room[index] = done2 as Done | null;
                    continue;
                  }
                  using made = warnings.lock();
                  made.unsynchronizedValue.retain((it): boolean => it[0] !== index);
                }
                const result = caught((): Pinned<Resolved> => configs.optionsFor(target.scope, target.path.bytes()), ThrownFatal);
                let done2: Done | null;
                if (!(result instanceof ThrownFatal)) {
                  const options = result as Pinned<Resolved>;
                  done2 = formatTarget(target, options, scratch, true);
                } else {
                  done2 = { kind: DoneKind.Failed, value: result.error };
                }
                if (scratch.warnings.length !== 0) {
                  const scratchWarnings = pinned(scratch.warnings.taken());
                  using made = warnings.lock();
                  made.unsynchronizedValue.push([index, scratchWarnings]);
                }
                using resultsMade = results.lock();
                resultsMade.unsynchronizedValue.room[index] = done2 as Done | null;
              }
            }
          });
          if (classesAreUnknown !== null) {
            const all = deferred.all();
            const stillDeferred = pinned(new Vec<usize>());
            for (const item of all) {
              const made = results.lock();
              let holds: boolean;
              try {
                const x = made.unsynchronizedValue.room[work.room[item][0]];
                if (x !== null && x.kind === DoneKind.Deferred) holds = true;
                else holds = false;
              } finally {
                made.drop();
              }
              if (!holds) continue;
              stillDeferred.push(item);
            }
            const count = stillDeferred.length;
            const detail =
              (options.allowUnsupported as boolean) && count === 1
                ? "\nClasses were not sorted in 1 file."
                : (options.allowUnsupported as boolean)
                  ? `\nClasses were not sorted in ${count} files.`
                  : !(options.allowUnsupported as boolean) && count === 1
                    ? "\n1 file with classes was not formatted."
                    : `\n${count} files with classes were not formatted.`;
            classesAreUnknown.addText(detail);
            if (options.allowUnsupported as boolean) {
              skipsClassSorting[0] = true;
              const count = stillDeferred.length;
              const at = (at2: usize): usize => stillDeferred.room[at2];
              const next = only<usize>(0);
              pool.forEachWorker(Math.min(pool.threadsFor(sum), count), given => {
                const scratch = Scratches.default();
                for (;;) {
                  let next2: usize = next[0];
                  let isDone = false;
                  while (!isDone) {
                    const old = Relaxed.compareExchange(next, 0, next2, next2 + 1);
                    isDone = old === next2;
                    next2 = old;
                  }
                  if (next2 >= count) return;
                  const at2 = at(next2);
                  {
                    const [index, target] = work.room[at2];
                    const made = results.lock();
                    let done: Done | null;
                    try {
                      const old = made.unsynchronizedValue.room[index];
                      made.unsynchronizedValue.room[index] = null;
                      done = old;
                    } finally {
                      made.drop();
                    }
                    const before = done;
                    if (before !== null && before.kind === DoneKind.Unwritten) {
                      const it = before.value;
                      const result = caught((): Pinned<Buf> => read(only22, target.path.bytes()), ThrownSysErrorError);
                      if (!(result instanceof ThrownSysErrorError) && target.hashOfText === hash(result.bytes())) {
                        const formatted = it.formatted.bytes();
                        const began = nanoseconds(true);
                        const before = it.took;
                        const result2 = failureOf(
                          () => writeAtomically(writtenFiles, cwd.bytes(), target.path.bytes(), formatted),
                          ThrownVecU8,
                        );
                        let done: Done;
                        if (!(result2 instanceof ThrownVecU8)) {
                          done = { kind: DoneKind.Different, value: saturatingAddU64(before, saturatingSubU64(nanoseconds(true), began)) };
                        } else {
                          const why = result2.error;
                          const name = pinned(relative(cwd.bytes(), target.path.bytes()));
                          done = {
                            kind: DoneKind.Failed,
                            value: pinned(concat(letters('Unable to write file "'), name.bytes(), letters('":\n'), why.bytes())),
                          };
                        }
                        const done2: Done = done;
                        using made = results.lock();
                        made.unsynchronizedValue.room[index] = done2 as Done | null;
                        continue;
                      }
                      // It has been saved in the meantime.
                      using made = warnings.lock();
                      made.unsynchronizedValue.retain((it): boolean => it[0] !== index);
                    }
                    const result = caught((): Pinned<Resolved> => configs.optionsFor(target.scope, target.path.bytes()), ThrownFatal);
                    let done2: Done | null;
                    if (!(result instanceof ThrownFatal)) {
                      const options = result as Pinned<Resolved>;
                      done2 = formatTarget(target, options, scratch, true);
                    } else {
                      done2 = { kind: DoneKind.Failed, value: result.error };
                    }
                    if (scratch.warnings.length !== 0) {
                      const scratchWarnings = pinned(scratch.warnings.taken());
                      using made = warnings.lock();
                      made.unsynchronizedValue.push([index, scratchWarnings]);
                    }
                    using resultsMade = results.lock();
                    resultsMade.unsynchronizedValue.room[index] = done2;
                  }
                }
              });
            }
          }
        }
        if (bridge !== null) {
          const bridge2 = bridge as Prettier;
          const isHeavy = (at: usize): boolean => handedOver.room[at][1].size >= u64(HEAVY);
          bridge2.forEach(handedOver.length, isHeavy, at => {
            const [index, target] = handedOver.room[at];
            const targetLinked = target.linked;
            const linked = targetLinked !== null && !isReadOnly ? targetLinked : null;
            const linkLock = linked !== null ? linkLocks[int(linked[1] & 31n)].lock() : null;
            try {
              const began = nanoseconds(true);
              const displayName = pinned(relative(cwd.bytes(), target.path.bytes()));
              const config = configs.configFilePath(target.scope);
              const writes = !isReadOnly && !(only22 !== null && only22.isPartlyStaged(target.path.bytes()));
              const result = caught(
                () => bridge2.formatFile([target.path.bytes(), displayName.bytes()], config, writes, only22),
                ThrownVecU8,
              );
              let done: Done;
              if (!(result instanceof ThrownVecU8) && result && !isReadOnly && !writes) {
                done = { kind: DoneKind.PartlyStaged };
              } else if (!(result instanceof ThrownVecU8) && result) {
                done = { kind: DoneKind.Different, value: saturatingSubU64(nanoseconds(true), began) };
              } else if (!(result instanceof ThrownVecU8) && !result) {
                done = { kind: DoneKind.Unchanged };
              } else {
                if (!(result instanceof ThrownVecU8)) unreachable();
                done = { kind: DoneKind.Failed, value: result.error };
              }
              const done2: Done = done;
              using made = results.lock();
              made.unsynchronizedValue.room[index] = done2 as Done | null;
              return;
            } finally {
              if (linkLock !== null) linkLock.drop();
            }
          });
        }
        const formatting = saturatingSubU64(nanoseconds(true), started2);
        const made = scratches.lock();
        let threadIds: Pinned<Vec<[ThreadId, u8]>>;
        try {
          threadIds = pinned(made.unsynchronizedValue.taken());
        } finally {
          made.drop();
        }
        pool.freeBeforeExit(wrapU64(sum + sizeMeanwhile[0]), threadIds);
        let different: usize = 0;
        let failed: usize = 0;
        let unchanged: usize = meanwhile.unchangedAt[0];
        const writtenPaths = pinned(new Vec<Pinned<Buf>>());
        const partlyStaged = pinned(new Vec<Pinned<Buf>>());
        const warnings2 = pinned(warnings.getMut().taken());
        sortSliceBy<[usize, Pinned<Vec<Problem>>]>(warnings2.all(), (a, b) => {
          return orderOf(a[0], b[0]);
        });
        const problems = warnings2.all();
        let warnings3 = vecOf<[usize, Pinned<Vec<Problem>>]>(problems).all();
        const results2 = pinned(results.getMut().taken());
        const expandeds3 = expanded3.all();
        const dones = results2.all();
        const count2 = Math.min(expandeds3.length, dones.length);
        const map = pinned(HashMap.default2<[u64, u64], Duration, typeof OfU64AndU64>(OfU64AndU64));
        for (let i = 0; i < count2; i++) {
          const f = ([it, done]: [Expanded, Done | null]): [[u64, u64], Duration] | null => {
            if (done !== null && done.kind === DoneKind.Different) {
              const took = done.value;
              const expanded = it as Expanded;
              let x: [u64, u64] | null;
              if (expanded.kind === ExpandedKind.File && !isReadOnly) {
                // It's a race which hard link gets formatted first and does the write, so report every link to a rewritten file
                // as changed.
                x = expanded.value.linked;
              } else {
                x = null;
              }
              if (x === null) return null;
              return [x, took];
            }
            return null;
          };
          const duration = f([expandeds3[i], dones[i]]);
          if (duration === null) continue;
          const [k, v] = duration;
          map.insert(k, v);
        }
        if (map.rows.keys.length !== 0) {
          const expandeds = expanded3.all();
          const dones = results2.all();
          const count = Math.min(expandeds.length, dones.length);
          for (let i = 0; i < count; i++) {
            const it = expandeds[i];
            const done = dones[i];
            if (done !== null && done.kind === DoneKind.Unchanged) {
              const expanded = it as Expanded;
              const x = expanded.kind === ExpandedKind.File && !isReadOnly ? expanded.value.linked : null;
              if (x !== null) {
                const duration = map.get(x);
                if (duration !== null) {
                  const took = duration as u64;
                  dones[i] = { kind: DoneKind.Different, value: took } as Done | null;
                }
              }
            }
          }
        }
        const expandeds4 = expanded3.all();
        const dones2 = results2.all();
        const count3 = Math.min(expandeds4.length, dones2.length);
        for (let index = 0; index < count3; index++) {
          const it = expandeds4[index];
          const done = dones2[index];
          const expanded = it as Expanded;
          if (expanded.kind === ExpandedKind.Error) {
            const error = expanded.value;
            this.error(error.bytes());
            continue;
          }
          const target = expanded.value;
          let isMentioned: boolean = !(done === null || (done !== null && done.kind === DoneKind.Unchanged)) || options.debugCheck;
          if (!isMentioned) isMentioned = warnings3.length > 0 && warnings3[0][0] === index;
          const displayName = isMentioned ? pinned(relative(cwd.bytes(), target.path.bytes())) : pinned(new Buf());
          const left = warnings3;
          let problems: [usize, Pinned<Vec<Problem>>] | null;
          if (left.length > 0 && left[0][0] === index) {
            warnings3 = subarray(left, 1);
            problems = left[0];
          } else {
            problems = null;
          }
          if (problems !== null) {
            const all = problems[1];
            this.reportWarnings(displayName.bytes(), all.all());
          }
          if (!(done === null || (done !== null && done.kind === DoneKind.Unwritten))) {
            if (done !== null && done.kind === DoneKind.Unchanged) {
              unchanged++;
              if (options.debugCheck) this.log(displayName.bytes());
            } else if (done !== null && done.kind === DoneKind.NotFormatted && done.value.kind === FailureKind.Unread) {
              const failure = done.value;
              unchanged++;
              this.report(displayName.bytes(), failure);
            } else if (done !== null && done.kind === DoneKind.NotFormatted) {
              const failure = done.value;
              failed++;
              this.report(displayName.bytes(), failure);
            } else {
              if (done !== null && done.kind === DoneKind.Failed) {
                const error = done.value;
                if (isInvalidValue(error.bytes())) {
                  // Prettier stops at this error.
                  this.error(error.bytes());
                  this.out.exitCode = 1;
                  return this.out.moved();
                }
              }
              if (done !== null && done.kind === DoneKind.Failed) {
                const error = done.value;
                failed++;
                this.error(error.bytes());
              } else if (done !== null && done.kind === DoneKind.Deferred) {
                failed++;
                const text = pinned(unknownClassOrderError(displayName.bytes()));
                this.error(concat(text.bytes(), letters(" It was not formatted.")).bytes());
              } else if (done !== null && done.kind === DoneKind.PartlyStaged) {
                failed++;
                partlyStaged.push(target.path.clone());
              } else {
                if (!(done !== null && done.kind === DoneKind.Different)) unreachable();
                const took = done.value;
                different++;
                if (!isReadOnly && only22 !== null) writtenPaths.push(target.path.clone());
                if (isOxfmt && (options.check_ as boolean)) {
                  this.logWithTime(displayName.bytes(), took);
                } else if (!(isOxfmt && !options.check_ && !options.listDifferent)) {
                  if (!isOxfmt && options.check_ && !this.isNative) {
                    // oxfmt doesn't list the files it writes.
                    this.listAsPrettier(displayName.bytes());
                  } else if (!isOxfmt && options.check_ && logLevelCmp(options.logLevel, LogLevel.Warn) >= 0) {
                    // The file list is `--check`'s result, so it goes to stdout.
                    this.out.stdout.add(displayName.bytes());
                    this.out.stdout.push(10);
                  } else if (!(!isOxfmt && !options.check_ && options.debugCheck && !options.listDifferent)) {
                    // `--debug-check` lists every passing file below.
                    this.log(displayName.bytes());
                  }
                }
                if (options.debugCheck) this.log(displayName.bytes());
              }
            }
          }
        }
        if (only22 !== null) {
          if (partlyStaged.length !== 0) this.error(only22.partlyStagedError(partlyStaged.all(), "formatted").bytes());
          const result = failureOf(() => only22.stage(writtenPaths.all()), ThrownFatal);
          if (result instanceof ThrownFatal) this.error(result.error.bytes());
        }
        {
          using made = configs.warnings.lock();
          for (const warning of made.unsynchronizedValue.taken().all()) this.warn(warning.bytes());
        }
        // The reason is printed at the end.
        this.hasSkippedFiles = leftForPlugins[0] > 0 || others.length !== 0 || (classesAreUnknown !== null && !options.allowUnsupported);
        // oxfmt has no `--debug-check`, so that flag behaves as it does without a config.
        if (isOxfmt && (options.check_ || !options.debugCheck)) {
          this.printOxfmtSummary([different, unchanged, failed], pool.threads);
        } else if (this.isNative) {
          if (options.check_ && isReadOnly) this.printCheckSummary([different, unchanged, failed]);
        } else if (options.check_) {
          if (failed > 0) {
            this.log(bytesNear(`Error occurred when checking code style in ${failed === 1 ? "the above file" : `${failed} files`}.`));
          } else if (different === 0) {
            if (!this.hasSkippedFiles) this.log(letters("All matched files use Prettier code style!"));
          } else if (isReadOnly) {
            this.listAsPrettier(
              bytesNear(`Code style issues found in ${different === 1 ? "the above file" : `${different} files`}. Run bun fmt to fix.`),
            );
          } else {
            this.listAsPrettier(bytesNear(`Code style issues fixed in ${different === 1 ? "the above file" : `${different} files`}.`));
          }
        }
        if (reportsUnformattedOnly && different > 0 && this.out.exitCode === 0) this.out.exitCode = 1;
        const sumsUp = this.isNative ? !isReadOnly : !isOxfmt && !options.check_ && !options.listDifferent && !isReadOnly;
        if (logLevelCmp(options.logLevel, LogLevel.Log) >= 0 && sumsUp) {
          const colors = this.colors();
          const took = new Elapsed(colors, (Number(saturatingSubU64(nanoseconds(true), this.began)) / 1000000000) * 1000);
          let x: true | null;
          if (colors) {
            const formatter = new Formatter();
            took.fmt(formatter);
            const out = this.out.stderr;
            out.addText("Formatted ");
            out.addDigits(different);
            out.push(32);
            out.addText(different === 1 ? "file" : "files");
            out.addShort(0x202c6d325b1bn, 6);
            out.addDigits(unchanged);
            out.addText(" unchanged ");
            out.addText(formatter.text);
            out.addShort(0xa6d305b1bn, 5);
            x = true;
          } else {
            const formatter = new Formatter();
            took.fmt(formatter);
            const out = this.out.stderr;
            out.addText("Formatted ");
            out.addDigits(different);
            out.push(32);
            out.addText(different === 1 ? "file" : "files");
            out.addShort(0x202cn, 2);
            out.addDigits(unchanged);
            out.addText(" unchanged ");
            out.addText(formatter.text);
            out.push(10);
            x = true;
          }
        }
        if (logLevelCmp(options.logLevel, LogLevel.Log) >= 0 && handedOver.length !== 0) {
          const noun = handedOver.length === 1 ? "file" : "files";
          const out = this.out.stderr;
          out.addText("Used your installed Prettier for ");
          out.addDigits(handedOver.length);
          out.push(32);
          out.addText(noun);
          out.addText(" in a language that needs a plugin\n");
        }
        if (options.timing) {
          const how = Formatter.with(1879048224, null, 1);
          const how2 = Formatter.with(1879048224, null, 1);
          const how3 = Formatter.with(1879048224, null, 1);
          const out = this.out.stderr;
          out.addShort(0x203a6c6c61772020n, 8);
          out.addText(how.number(shownFloat64((Number(finding) / 1000000000) * 1000, how.precision)));
          out.addText("ms finding files and configs, ");
          out.addText(how2.number(shownFloat64((Number(formatting) / 1000000000) * 1000, how2.precision)));
          out.addText("ms formatting, ");
          out.addText(
            how3.number(shownFloat64((Number(saturatingSubU64(nanoseconds(true), this.began)) / 1000000000) * 1000, how3.precision)),
          );
          out.addText("ms total, ");
          out.addDigits(pool.threads);
          out.addText(" threads\n");
        }
        const configsMade = configs.unsupportedOptions.lock();
        let bufs: Pinned<Vec<Pinned<Buf>>>;
        try {
          bufs = pinned(configsMade.unsynchronizedValue.taken());
        } finally {
          configsMade.drop();
        }
        if (bufs.length !== 0) {
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const unsupportedOption of bufs.all()) {
            if (!isFirst) buf.addShort(0x202cn, 2);
            isFirst = false;
            buf.add(unsupportedOption.bytes());
          }
          const text = pinned(
            concat(
              buf.bytes(),
              bufs.length === 1 ? letters(" is not supported yet and has no effect") : letters(" are not supported yet and have no effect"),
            ),
          );
          if (options.allowUnsupported) this.warn(text.bytes());
          else this.error(concat(text.bytes(), MAKE_IT_A_WARNING).bytes());
        }
        if (classesAreUnknown !== null && options.allowUnsupported) this.warn(classesAreUnknown.bytes());
        else if (classesAreUnknown !== null) this.error(classesAreUnknown.bytes());
        const x = leftForPlugins;
        if (x[0] >= 1) {
          const [count, names] = x;
          this.reportSkippedForPlugins(count, names.all());
        }
        // The emulated tool would have formatted or checked these files, so this is an error and is printed last.
        if (others.length !== 0) this.reportUnsupported(others.all(), notInstalled.all());
        return this.out.moved();
      } finally {
        if (memoryLives) memory.drop();
      }
    } finally {
      for (const name of names.all()) name.drop();
    }
  }

  /**
   * Reports that `count` files were skipped because the config uses the plugins `names`, which `bun fmt` doesn't
   * include.
   */
  reportSkippedForPlugins(this: Pinned<Run>, count: usize, names: Lasting<Bytes[]>): void {
    let noun: string;
    let it: string;
    if (count === 1) {
      noun = "file was";
      it = "it";
    } else {
      noun = "files were";
      it = "them";
    }
    const text = `${count} ${noun} not formatted because the Prettier config uses plugins that bun fmt does not include: `;
    const end = `\n  Use --allow-unsupported to format ${it} without the plugins.`;
    const all = pinned(new Buf());
    let isFirst = true;
    for (const name of names) {
      if (!isFirst) all.addShort(0x202cn, 2);
      isFirst = false;
      all.add(name);
    }
    this.error(concat(bytesNear(text), all.bytes(), bytesNear(end)).bytes());
  }

  /** Warns about the packages that must be installed before more files can go to the project's own Prettier. */
  warnNotInstalled(this: Pinned<Run>, notInstalled: Lasting<Bytes[]>): void {
    if (notInstalled.length !== 0) {
      const plugins = pinned(new Buf());
      let isFirst = true;
      for (const item of notInstalled) {
        if (!isFirst) plugins.addShort(0x202cn, 2);
        isFirst = false;
        plugins.add(item);
      }
      this.warn(concat(letters("Not installed: "), plugins.bytes(), INSTALL_PRETTIER_AND).bytes());
    }
  }

  /**
   * Reports files in unsupported languages. `others` holds their extensions with a file count each. `notInstalled`
   * lists the packages that must be installed before the project's own Prettier can format them.
   */
  reportUnsupported(this: Pinned<Run>, others: Lasting<[Bytes, usize][]>, notInstalled: Lasting<Bytes[]>): void {
    sortSliceBy<[Bytes, usize]>(others, (a, b) => {
      const order = orderOf(b[1], a[1]);
      return order !== 0 ? order : orderOfBytes(a[0], b[0]);
    });
    let sum: usize = 0;
    for (const other of others) sum += other[1];
    let noun: string;
    let its: string;
    if (sum === 1) {
      noun = "file was";
      its = "its";
    } else {
      noun = "files were";
      its = "their";
    }
    const extensionCounts = pinned(new Vec<Pinned<Buf>>());
    extensionCounts.reserve(others.length);
    for (const other of others) {
      extensionCounts.push(Buf.ofText(`${other[1]} ${asUtf8(other[0])}`));
    }
    const text = `${sum} ${noun} not formatted because bun fmt does not support ${its} language yet: `;
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const extensionCount of extensionCounts.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(extensionCount.bytes());
    }
    const text2 = pinned(concat(bytesNear(text), buf.bytes()));
    this.warnNotInstalled(notInstalled);
    if (this.options.allowUnsupported) {
      this.warn(text2.bytes());
      return;
    }
    this.error(concat(text2.bytes(), MAKE_IT_A_WARNING).bytes());
  }

  init(this: Pinned<Run>, configs: Pinned<Configs>): Outcome {
    const scope = caught(() => configs.forDirectory(this.environment.cwd.bytes()), ThrownFatal);
    let config: Pinned<Config> | null | ThrownFatal;
    try {
      if (scope instanceof ThrownFatal) throw scope;
      const result = caught(() => configs.configOf(scope), ThrownFatal);
      config = result;
    } catch (e) {
      if (!(e instanceof ThrownFatal)) throw e;
      config = e;
    }
    if (!(config instanceof ThrownFatal)) {
      const other = config;
      const other2 = other !== null ? other.path.bytes() : null;
      return FORMAT.add(other2, this.options.bunfigAbove(), this.environment);
    }
    const error = config.error;
    return this.failToStart(configs.flavor, error.bytes());
  }

  execute(this: Pinned<Run>): Outcome {
    const { options, environment } = this;
    if (options.version) {
      this.out.stdout.become(concat(environment.version, letters("\n")));
      return this.out.moved();
    }
    const configs = pinned(Configs.new(options, environment));
    this.isNative = configs.isNative();
    const name = options.plugins.all().find(item => isMissingPlugin(item.bytes())) ?? null;
    if (name !== null && !options.allowUnsupported)
      return this.fail(
        concat(
          letters("bun fmt does not include the plugin "),
          name.bytes(),
          letters("\n  Use --allow-unsupported to format without it."),
        ).bytes(),
      );
    if (!options.plugins.all().every(x => isBuiltInPlugin(x.bytes()))) this.warn(PLUGIN_HAS_NO);
    if (configs.requestsSvelteParser()) {
      const result = caught(() => configs.forDirectory(environment.cwd.bytes()), ThrownFatal);
      if (!(result instanceof ThrownFatal) && configs.turnsSvelteOff(result, environment.cwd.bytes())) return this.fail(CANNOT_USE_PARSER);
    }
    if (options.config !== null && !options.configLookup) {
      const out = pinned(this.fail(letters("Cannot use --no-config and --config together.")));
      out.exitCode = 1;
      return out.moved();
    }
    const only = options.only;
    if (only !== null && options.stdinFilepath !== null) return this.fail(onlyStdinConflictError(only, "--stdin-filepath").bytes());
    const isUnnamed = options.formatsUnnamedStdin();
    const optionsOnly = options.only;
    if (optionsOnly !== null && isUnnamed) return this.fail(onlyStdinConflictError(optionsOnly, "--parser without files").bytes());
    // Prettier and oxfmt both report this before they look at files, patterns or config.
    const isOxfmt = configs.flavor === FmtConfigFlavor.Oxfmt;
    const conflict = options.modeConflictError(isOxfmt);
    if (conflict !== null) {
      const out = pinned(this.fail(conflict.bytes()));
      out.exitCode = 1;
      return out.moved();
    }
    if (options.init) return this.init(configs);
    const file = options.findConfigPath;
    if (file !== null) {
      const path = pinned(resolve(environment.cwd.bytes(), fromNative(file.bytes()).bytes()));
      configs.withName(dirname(path.bytes()));
      const scope = caught(() => configs.forDirectory(dirname(path.bytes())), ThrownFatal);
      if (scope instanceof ThrownFatal) return this.fail(scope.error.bytes());
      const config = scope.config;
      if (config !== null) {
        const displayName = pinned(relative(environment.cwd.bytes(), config.path.bytes()));
        this.log(displayName.bytes());
        return this.out.moved();
      }
      const out = pinned(this.fail(concat(letters('Can not find configure file for "'), file.bytes(), letters('".')).bytes()));
      out.exitCode = 1;
      return out.moved();
    }
    const result = failureOf(() => configs.check(), ThrownFatal);
    if (result instanceof ThrownFatal) {
      const error = result.error;
      return this.failToStart(configs.flavor, error.bytes());
    }
    const bytess = options.format.all();
    let fromFlag: [Bytes, Pinned<Buf>] | null = null;
    for (let i = bytess.length - 1; i >= 0; i--) {
      const item = bytess[i];
      if (isText(item[0], "parser")) {
        fromFlag = item;
        break;
      }
    }
    const bytes2 = fromFlag !== null && kindFromParser(fromFlag[1].bytes()) === null ? fromFlag : null;
    if (bytes2 !== null && !isUnnamed) {
      const parser = bytes2[1];
      return this.fail(cannotResolveParser(parser.bytes()).bytes());
    }
    if ((this.isNative || isOxfmt) && !options.doctor && !options.listFiles && fromFlag !== null) {
      const parser = fromFlag[1];
      const buf =
        options.patterns.all().find(item => {
          // Prettier parses everything in the directory with that parser: lock files, dotfiles, LICENSE. We only do that
          // with a Prettier config. oxfmt has no `--parser`.
          const path = pinned(resolve(environment.cwd.bytes(), fromNative(item.bytes()).bytes()));
          const kindAndSize = linkKindAndSize(path.bytes());
          return kindAndSize !== null && kindAndSize[0] === LinkKind.Directory;
        }) ?? null;
      if (buf !== null) return this.fail(cannotForceParserOn(buf.bytes(), parser.bytes()).bytes());
    }
    // `--doctor` already lists it with its own notes.
    const printsNote = logLevelCmp(options.logLevel, LogLevel.Warn) >= 0 && !options.doctor;
    const colors = this.colors();
    let out: Pinned<Outcome>;
    if (isUnnamed) {
      out = this.formatUnnamedStdin(configs);
    } else {
      const cwd = environment.cwd;
      const isNative = this.isNative;
      const ignored = caught((): Pinned<Ignored> => Ignored.new(options, cwd.bytes(), configs.flavor, isNative), ThrownFatal);
      if (ignored instanceof ThrownFatal) {
        const error = ignored.error;
        return this.failToStart(configs.flavor, error.bytes());
      }
      const name = options.stdinFilepath;
      if (name !== null) out = this.formatStdin(configs, ignored, name.bytes());
      else out = this.formatFiles(configs, ignored);
    }
    const note = configs.getNote();
    if (note !== null && printsNote) {
      let x: true | null;
      if (colors) {
        const out2 = out.stderr;
        out2.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
        addAsUtf8(out2, note);
        out2.push(10);
        x = true;
      } else {
        const out2 = out.stderr;
        out2.addShort(0x203a65746f6en, 6);
        addAsUtf8(out2, note);
        out2.push(10);
        x = true;
      }
    }
    return out.moved();
  }
}

/** Classifies the file at `path`, in `scope`, the way the tool this run emulates would. */
export function languageOf(configs: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes): Language {
  return languageWith(configs.parserFor(scope, path), configs, scope, path);
}

function languageWith(parser: Bytes | null, configs: Pinned<Configs>, scope: Pinned<Scope>, path: Bytes): Language {
  // The `parser` option decides. A parser that Prettier doesn't have belongs to a plugin.
  if (parser !== null && isText(parser, "svelte") && !configs.formatsSvelte(scope, path)) return Language.Other;
  if (parser !== null && kindFromParser(parser) === null) return Language.Other;
  if (parser !== null) return Language.Supported;
  if (parser === null && configs.isOxfmtFor(scope)) return languageForOxfmt(path, configs.formatsSvelte(scope, path));
  const language = fmtFilesLanguageOf(path);
  switch (language) {
    case Language.Unknown:
      if (endsWithText(path, ".svelte") && configs.formatsSvelte(scope, path)) return Language.Supported;
      if (configs.isFormattedByPlugin(scope, path)) return Language.Other;
      if (isToml(path) && configs.isNativeIn(scope)) return Language.Supported;
      if (parserByInterpreter(path) !== null) return Language.Supported;
      break;
  }
  return language;
}

/** Runs `bun fmt`. The caller handles `options.help` and `options.cwd`. */
export function run(options: Pinned<Options>, environment: Pinned<Environment>): Outcome {
  "use inline";
  if (options.doctor) return watching(environment, (environment, modules) => runIn(options, environment, modules));
  return runIn(options, environment, null);
}

function runIn(
  options: Pinned<Options>,
  environment: Pinned<Environment>,
  modules: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> | null,
): Outcome {
  let options2: Pinned<Options> = options.clone();
  let result: true | ThrownVecU8;
  try {
    options2.loadPipes(environment.cwd.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    result = e;
  }
  let loaded: true | ThrownVecU8 = result;
  const reparsedForOxfmt = options2.reparsedForOxfmt();
  const asOxfmt =
    reparsedForOxfmt !== null && pinned(Configs.new(options2, environment)).flavor === FmtConfigFlavor.Oxfmt ? reparsedForOxfmt : null;
  if (asOxfmt !== null) {
    options2 = asOxfmt;
    let result: true | ThrownVecU8;
    try {
      if (loaded instanceof ThrownVecU8) throw loaded;
      options2.loadPipes(environment.cwd.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      result = e;
    }
    loaded = result;
  }
  const run = pinned(
    new Run(
      options2,
      environment,
      Outcome.default(),
      /* began */ nanoseconds(true),
      modules,
      /* isNative */ false,
      /* hasSkippedFiles */ false,
    ),
  );
  if (!(loaded instanceof ThrownVecU8)) return run.execute();
  const why2 = loaded.error;
  return run.fail(why2.bytes());
}

export class ThrownFmtFailure {
  constructor(readonly error: Failure) {}
}

export class ThrownFormatFailure implements Value {
  constructor(readonly error: FormatFailure) {}
}
