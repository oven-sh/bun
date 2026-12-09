"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { CodeSettings, hasSameContent as verifyHasSameContent, writeCode } from "../../ahead.ts";
import { crlfAsLf, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { type Parse, newParse } from "../html/js.ts";
import { Writer } from "../html/writer.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError } from "../index.ts";
import { Scratch as IrRunScratch, print, writeWith } from "../ir/run.ts";
import { NO_COMMENTS } from "../js/comments.ts";
import { JsFormatContext } from "../js/context.ts";
import {
  type Code as FormatOptionsCode,
  EmbeddedLanguageFormatting,
  Flavor,
  FormatOptions,
  type Part,
  type ThrownPartError,
  lineEndingAsBytes,
  lineEndingResolve,
} from "../options.ts";
import { Offsets, writeWithLineEnding } from "../range.ts";
import { Stack } from "../stack.ts";
import type { Tree } from "./ast.ts";
import { type Doc, Write, docReplaceIdentifierCodeWithText, write as svelteDocWrite } from "./doc.ts";
import { FromParser, FromParserAsJs } from "./js.ts";
import { parse } from "./parser.ts";
import { expand as sveltePatternExpand } from "./pattern.ts";
import { Printer, printHasPragma } from "./print.ts";
import { ThrownOptionSyntaxErrorSyntaxError } from "./records.ts";
import { sort } from "./tailwind.ts";
import { BeforeNormalizing, Message, SyntaxError, ThrownSyntaxErrorSyntaxError } from "../syntax-error.ts";
import { BOM } from "../text.ts";
import type { File } from "../../lint/runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** Allocations made while formatting one file that can be reused for the next. */
export class Scratch implements Value {
  constructor(
    readonly document: Inline<Pinned<IrRunScratch>>,
    /** See `Scratch.unformatted`. */
    readonly unformatted: Inline<Pinned<Vec<Unformatted>>>,
  ) {}

  static default(): Scratch {
    "use inline";
    return new Scratch(IrRunScratch.default(), new Vec<Unformatted>());
  }

  /** The parts of the most recently formatted component that were left unformatted, in source order. */
  getUnformatted(this: Pinned<Scratch>): Lasting<Unformatted[]> {
    return this.unformatted.all();
  }
}

/** The content of a `<script>` or `<style>` that couldn't be parsed and was left unformatted. */
export class Unformatted implements Value {
  constructor(
    /** The error message. */
    readonly message: Pinned<Buf>,
    /** Byte offset in the component, not counting a byte order mark. */
    readonly at: u32,
  ) {}
}

/** The parsers for the JavaScript in a component. */
export class Parsers implements Value {
  constructor(
    readonly program: Parse,
    readonly parts: (a: Bytes, b: (a: (a: Part, b: (a: File, b: u32) => void) => true | ThrownPartError) => void) => void,
  ) {}

  /** `parseJavascript` is used instead of `options.parseJavascript`. */
  static new(
    parseJavascript: ((a: FormatOptionsCode, b: (a: File) => void) => void) | null,
    options: Pinned<FormatOptions>,
  ): Parsers | null {
    const program = newParse(parseJavascript, options);
    if (program === null) return null;
    const parts: ((a: Bytes, b: (a: (a: Part, b: (a: File, b: u32) => void) => true | ThrownPartError) => void) => void) | null =
      options.parseParts;
    if (parts === null) return null;
    return new Parsers(program, parts);
  }

  /** Parses `text`. Returns `Err(None)` if an expression in it is nested too deeply. */
  treeOf(text: Bytes): Pinned<Tree> | ThrownOptionSyntaxErrorSyntaxError {
    let tree: Pinned<Tree> | ThrownOptionSyntaxErrorSyntaxError = new ThrownOptionSyntaxErrorSyntaxError(null) as
      Pinned<Tree> | ThrownOptionSyntaxErrorSyntaxError;
    this.parts(text, parsePart => {
      const js = pinned(
        new FromParser(
          /* parse */ this.program,
          parsePart,
          /* isTypescript */ false,
          /* isNestedTooDeeply */ false,
          /* typescriptAt */ null,
          /* stoppedAt */ null,
        ),
      );
      const parsed = parse(text, new FromParserAsJs(js));
      let e: ThrownOptionSyntaxErrorSyntaxError;
      let tree2: Pinned<Tree> | ThrownOptionSyntaxErrorSyntaxError;
      tried2: {
        failed2: {
          let e2: ThrownSyntaxErrorSyntaxError;
          if (parsed instanceof ThrownSyntaxErrorSyntaxError) {
            e2 = parsed;
            const error = e2.error;
            // The expected token is missing because the expression was cut off at the `as`: `{a as b}`,
            // `{(a as b)}`.
            const stoppedAt = js.stoppedAt;
            let word: usize | null;
            if (stoppedAt !== null) {
              const f = (it: usize): usize | null => {
                if (!(it <= error.second && error.second <= text.length)) return null;
                const between = cut(text, it, error.second);
                const leadingWhitespace = text.length - it - trimAsciiStart(cut(text, it)).length;
                return trimAscii(between).length === 0 ? it + leadingWhitespace : null;
              };
              word = f(stoppedAt);
            } else {
              word = null;
            }
            const jsTypescriptAt = js.typescriptAt;
            const typescriptAt = jsTypescriptAt !== null && jsTypescriptAt === error.second ? jsTypescriptAt : word;
            e = new ThrownOptionSyntaxErrorSyntaxError(
              js.isNestedTooDeeply
                ? null
                : typescriptAt !== null
                  ? new SyntaxError(Message.TypeScriptInJavaScript, typescriptAt >>> 0)
                  : error,
            );
            break failed2;
          } else {
            tree2 = parsed;
          }
          break tried2;
        }
        tree2 = e;
      }
      tree = tree2;
    });
    const result = tree;
    if (result instanceof ThrownOptionSyntaxErrorSyntaxError) return result;
    return result;
  }
}

/** Appends the formatted text to `out`. `parseJavascript` is used instead of `options.parseJavascript`. */
export function format(
  path: Bytes,
  original: Bytes,
  options: Pinned<FormatOptions>,
  parseJavascript: ((a: FormatOptionsCode, b: (a: File) => void) => void) | null,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  scratch.unformatted.length = 0;
  const parsers = Parsers.new(parseJavascript, options);
  if (parsers === null) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  const withoutBom = stripPrefixBytes(original, BOM) ?? original;
  const first = original.length - withoutBom.length;
  const range = Offsets.new(original, first, options);
  if ((range.start >= range.end && withoutBom.length !== 0) || (options.requirePragma && !printHasPragma(withoutBom))) {
    out.add(original);
    return;
  }
  const normalized = crlfAsLf(withoutBom);
  const text = trimmed(cowDeref_U8s(normalized));
  const treeOf = parsers.treeOf(text);
  let e: ThrownOptionSyntaxErrorSyntaxError;
  if (treeOf instanceof ThrownOptionSyntaxErrorSyntaxError) {
    e = treeOf;
    const error = e.error;
    let formatError: FormatError;
    if (error !== null) {
      // Maps an offset in `text` to an offset in the file.
      const before = (cowDeref_U8s(normalized).length - trimmedStart(cowDeref_U8s(normalized)).length) >>> 0;
      formatError = {
        kind: FormatErrorKind.SyntaxErrorAt,
        value: new SyntaxError(error.first, (before + error.second) >>> 0).beforeNormalizingEndOfLine(withoutBom),
      };
    } else {
      formatError = { kind: FormatErrorKind.NestedTooDeeply };
    }
    throw new ThrownFormatError(formatError);
  }
  // Prettier's `isSourceElement` accepts nothing in a component, as in HTML, so a range leaves the text unchanged.
  // Prettier itself prints the text that the plugin parsed, where `<script ✂prettier:content✂="..">{}</script>`
  // replaces each script.
  if (range.start > first || range.end < original.length) {
    out.add(cut(original, 0, first));
    const lineEnding = lineEndingResolve(options.lineEnding, original);
    writeWithLineEnding(cowDeref_U8s(normalized), lineEndingAsBytes(lineEnding), out);
    return;
  }
  const lineEnding = lineEndingResolve(options.lineEnding, original);
  const filepath = options.filepath;
  const bytes = filepath !== null ? kept(filepath) : null;
  const base = pinned(options.clone());
  const host = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      lineEnding,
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
      bytes ?? kept(path),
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
      Flavor.Prettier,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const svelte = options.svelte;
  const isTypescript = treeOf.usesTypescript;
  const programParser = parsers.program;
  const it = options.tailwind;
  const sorted = it !== null ? sort(treeOf, text, it, [programParser, isTypescript]) : null;
  const text2 = sorted !== null ? sorted.bytes() : text;
  const stack: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(Stack.forTree());
  const expand = (pattern: Bytes): Pinned<Buf> => sveltePatternExpand(parsers.program, pattern, isTypescript, stack.value);
  const printer = pinned(Printer.new(treeOf, text2, [host, svelte], expand, stack.value));
  const document: Gc<Ref<Doc>> = new Ref<Doc>(printer.printRoot());
  if (stack.value.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  // Without `embed`, the only JavaScript the plugin can print is an identifier, and it throws for a script or a
  // style sheet.
  if (
    options.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Off &&
    !docReplaceIdentifierCodeWithText(new ToRef<Doc>(document))
  ) {
    const error = new SyntaxError(Message.NeedsEmbeddedFormatting, 0);
    throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxErrorAt, value: error });
  }
  const stack2 = pinned(Stack.new());
  const unformatted = pinned(new Vec<[Pinned<Buf>, u32]>());
  const stack3: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(stack2);
  const settings = new CodeSettings(
    /* options */ host,
    isTypescript,
    svelte.indentsScriptAndStyle,
    options.flavor,
    stack3.value,
    parsers.program,
    unformatted,
  );
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(host.clone(), mine));
  context.parseJavascript = parseJavascript;
  const root = writeWith(context, text2, scratch.document, f => {
    const writer = pinned(Writer.new(f, 0, true));
    const write = pinned(
      new Write((code, out) => {
        writeCode(code, out, settings);
      }, stack3.value),
    );
    svelteDocWrite(document.value, writer, write);
    writer.finish();
  });
  if (stack3.value.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  // Scripts are written first, wherever they are in the source.
  const unformatted2 = pinned(unformatted.taken());
  sortSliceByKey<[Pinned<Buf>, u32], u32>(unformatted2.all(), it => it[1], u32Cmp);
  const before = (cowDeref_U8s(normalized).length - trimmedStart(cowDeref_U8s(normalized)).length) >>> 0;
  const offsets = pinned(BeforeNormalizing.new(withoutBom));
  for (const item of unformatted2.all()) {
    const message = item[0];
    const at = offsets.originalOffsetOf((before + item[1]) >>> 0);
    scratch.unformatted.push(new Unformatted(message, at));
  }
  if (startsWith(original, BOM)) out.add(BOM);
  print(root, text2, host, scratch.document, out);
}

/**
 * Strips leading HTML whitespace. The plugin strips everything that JavaScript counts as whitespace, including a
 * no-break space, which Svelte treats as text.
 */
function trimmedStart(text: Bytes): Bytes {
  return trimAsciiStart(text);
}

/**
 * Also strips the end. Svelte calls `trimEnd()`, so it drops a trailing no-break space. That space would be text if
 * it ended up before a `<style>`.
 */
export function trimmed(text: Bytes): Bytes {
  return trimJsWhitespaceEnd(trimmedStart(text));
}

function prepared(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return crlfAsLf(stripPrefixBytes(text, BOM) ?? text);
}

/**
 * For `--debug-check`. True if `after`, the formatted form of `before`, has the same content as `before`, with
 * nothing lost or added. See `verify.rs`.
 */
export function hasSameContent(
  before: Bytes,
  after: Bytes,
  options: Pinned<FormatOptions>,
  parseJavascript: ((a: FormatOptionsCode, b: (a: File) => void) => void) | null,
): boolean {
  const parsers = Parsers.new(parseJavascript, options);
  if (parsers === null) return false;
  const before2 = prepared(before);
  // `insertPragma` adds this comment at the top.
  const x = options.insertPragma && !printHasPragma(cowDeref_U8s(before2));
  let before3: Pinned<Buf>;
  if (x) {
    before3 = concat(letters("<!-- @format -->\n"), cowDeref_U8s(before2));
  } else {
    const buf: Pinned<Buf> = before2.kind === CowKind.Borrowed ? Buf.of(before2.value) : before2.value;
    before3 = buf;
  }
  const sensitivity = options.htmlWhitespaceSensitivity;
  if (verifyHasSameContent(before3.bytes(), cowDeref_U8s(prepared(after)), parsers, sensitivity)) return true;
  if (options.sortImports === null && options.jsdoc === null && options.tailwind === null) return false;
  // These options change the content: two imports of one module can merge, words in a JSDoc comment can change, and
  // a duplicate class is dropped. So check the output of a run without them instead.
  const base = pinned(options.clone());
  const plain = pinned(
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
      /* insertPragma */ false,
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
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const scratch = pinned(Scratch.default());
  const formatted = pinned(new Buf());
  let result: true | ThrownFormatError;
  try {
    format(NOTHING, before3.bytes(), plain, parseJavascript, scratch, formatted);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownFormatError)) throw e;
    result = e;
  }
  if (result instanceof ThrownFormatError) return false;
  const formattedAfter = formatted.bytes();
  return verifyHasSameContent(before3.bytes(), cowDeref_U8s(prepared(formattedAfter)), parsers, sensitivity);
}

// From src/format/svelte/mod.rs:
// Svelte: a port of `prettier-plugin-svelte` 4.1.1 and of the parser of Svelte 5.57. See "Svelte" in `../CLAUDE.md`.
