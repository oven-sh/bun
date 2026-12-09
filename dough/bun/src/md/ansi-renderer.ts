"use on demand";
import { luminanceOfBackground, showsPictures } from "../../rust/asking.ts";
import { Buf, rotateBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, orNull, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { indexAtWidth, isSameInAnyCase, widthOfUtf8 } from "../../rust/highway.ts";
import { saturatingAddU32 } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, filled, madeTimes, only, pinned, vecOf } from "../../rust/vec.ts";
import { catchUp, ch, letters } from "dough";
import { bufPrint } from "../bun-alloc/index.ts";
import {
  HighlighterOptions,
  QuickAndDirtyJavaScriptSyntaxHighlighter,
  ThrownParseIntError,
  parseInt,
  parseInt_U8,
} from "../bun-core/fmt.ts";
import { wtf8ByteSequenceLengthWithInvalid } from "../bun-core/index.ts";
import { containsChar, immutableIndexOfChar, indexOf, split } from "../bun-core/string/immutable.ts";
import { ISREG, encode, encodeLen, zStrFromSliceWithNul } from "../bun-core/util.ts";
import {
  ANSI_B_BLUE,
  ANSI_B_BOLD,
  ANSI_B_CYAN,
  ANSI_B_DIM,
  ANSI_B_GREEN,
  ANSI_B_ITALIC,
  ANSI_B_MAGENTA,
  ANSI_B_RESET,
  ANSI_B_STRIKETHROUGH,
  ANSI_B_UNDERLINE,
  ANSI_B_WHITE,
  ANSI_B_YELLOW,
} from "../bun-output-tags/index.ts";
import type { StringHashMap } from "../collections/array-hash-map.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../common/answers.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { decodeEntityToUtf8 } from "./helpers.ts";
import { OutputBuffer, tryExtend, tryPush } from "./output.ts";
import { ParserError, ThrownParserParserError, inputSize } from "./parser.ts";
import { type Options, renderWithRenderer } from "./root.ts";
import {
  Align,
  BLOCK_FENCED_CODE,
  BlockType,
  type Definition,
  Renderer,
  RendererImpl,
  type SpanDetail,
  SpanType,
  TextType,
  type VerbatimLine,
  alignmentFromData,
  extensionSpan,
  isTaskChecked,
  leafSource,
  wantsSource,
} from "./types.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { getenvZ } from "../model/core/util.ts";
import { GenericPath } from "../paths/path.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { getcwd, stat } from "../sys/index.ts";
import { ThrownDecodeError, percentEncodingDecodeAlloc } from "../url/index.ts";

class AnsiRendererAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<AnsiRenderer>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.rendererImplEnterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.rendererImplLeaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.rendererImplEnterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpanType(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.rendererImplText(a, b);
  }

  wantsSource(): boolean {
    return wantsSource<Pinned<AnsiRenderer>>(this.it);
  }

  lineStarts(a: Lasting<u32[]>): void {}

  containerSource(a: u32, b: u32, c: u32): void {}

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return leafSource<Pinned<AnsiRenderer>>(this.it, a, b);
  }

  inlineSource(a: u32, b: u32): void {}

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return extensionSpan(this.it, a, b);
  }

  definition(a: Pinned<Definition>): void {}
}

class ImageUrlCollectorAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<ImageUrlCollector>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.enterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.leaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.enterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpan(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.text(a, b);
  }

  wantsSource(): boolean {
    return wantsSource<Pinned<ImageUrlCollector>>(this.it);
  }

  lineStarts(a: Lasting<u32[]>): void {}

  containerSource(a: u32, b: u32, c: u32): void {}

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return leafSource<Pinned<ImageUrlCollector>>(this.it, a, b);
  }

  inlineSource(a: u32, b: u32): void {}

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return extensionSpan(this.it, a, b);
  }

  definition(a: Pinned<Definition>): void {}
}

export class Theme implements Value {
  constructor(
    /**
     * True when the terminal background is light. Controls color choices
     * so text stays readable.
     */
    public light: boolean,
    /**
     * Terminal column count. Used for word-wrapping paragraphs and sizing
     * horizontal rules. 0 disables wrapping.
     */
    readonly columns: u16,
    /** Emit colors and styles. When false the renderer emits plain text. */
    readonly colors: boolean,
    /**
     * Emit OSC 8 hyperlinks. When false links are shown as "text (url)".
     * Default false to match the documented Bun.markdown.ansi() API.
     */
    readonly hyperlinks: boolean,
    /**
     * Inline images using the Kitty Graphics Protocol when the `src`
     * refers to a local file (absolute or ./relative path, or file://).
     * Falls through to the text alt for remote URLs.
     */
    readonly kittyGraphics: boolean,
    /**
     * Optional lookup table mapping http(s) image URLs to already-
     * downloaded local file paths. Populated by a pre-scan pass (see
     * `collectImageUrls` + the CLI entry point) so `emitImage` can
     * send remote images through Kitty's `t=f` path. When null, http
     * and https URLs fall through to the alt-text fallback.
     */
    readonly remoteImagePaths: Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes3>> | null,
    /**
     * Base directory used to resolve relative image `src` paths. When
     * null, falls back to the process cwd. The CLI entry point sets
     * this to the markdown file's directory so `![](./img.png)` works
     * regardless of where `bun ./some/dir/file.md` is invoked from.
     */
    readonly imageBaseDir: Bytes | null,
  ) {}

  moved(): Theme {
    return new Theme(this.light, this.columns, this.colors, this.hyperlinks, this.kittyGraphics, this.remoteImagePaths, this.imageBaseDir);
  }
}

/**
 * Renderer that only collects image URLs — no output. Used by the CLI
 * pre-scan pass to decide which remote images to download.
 */
export class ImageUrlCollector implements Value {
  constructor(readonly urls: Inline<Pinned<Vec<Bytes>>>) {}

  static default(): ImageUrlCollector {
    return new ImageUrlCollector(new Vec<Bytes>());
  }

  static init(): ImageUrlCollector {
    return ImageUrlCollector.default();
  }

  renderer(this: Pinned<ImageUrlCollector>): Renderer {
    return new Renderer(new ImageUrlCollectorAsRendererImpl(this));
  }

  enterBlock(this: Pinned<ImageUrlCollector>, given: BlockType, given2: u32, given3: u32): true | ThrownParserParserError {
    return true;
  }

  leaveBlock(this: Pinned<ImageUrlCollector>, given: BlockType, given2: u32): true | ThrownParserParserError {
    return true;
  }

  leaveSpan(this: Pinned<ImageUrlCollector>, given: SpanType): true | ThrownParserParserError {
    return true;
  }

  text(this: Pinned<ImageUrlCollector>, given: TextType, given2: Bytes): true | ThrownParserParserError {
    return true;
  }

  enterSpan(this: Pinned<ImageUrlCollector>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    if (spanType !== SpanType.Img) return true;
    if (detail.href.length === 0) return true;
    // detail.href is a slice into the parser's reusable buffer, which
    // is freed when renderWithRenderer returns (p.deinit). Dupe it so
    // callers can safely read collector.urls after rendering finishes.
    const scratch = pinned(new Buf());
    const owned = kept(sanitizeSourceText(detail.href, scratch));
    this.urls.push(owned);
    return true;
  }
}

class AnsiRenderer implements Value {
  constructor(
    readonly out: Inline<Pinned<OutputBuffer>>,
    readonly srcText: Bytes,
    readonly theme: Inline<Pinned<Theme>>,
    /** Stack of active block contexts (li/quote) for indentation. */
    readonly blockStack: Inline<Pinned<Vec<BlockContext>>>,
    /**
     * Number of Quote entries currently in block_stack. Kept in sync with
     * push/pop so per-line indentation doesn't rescan the whole stack.
     */
    public quoteDepth: u32,
    /** Sum of `indent` over the non-Quote entries currently in block_stack. */
    public listIndentCols: u32,
    /** Currently open span styles (bit flags). */
    public spanFlags: u32,
    /** The outermost open link span, if we're inside one. */
    public link: OpenLink | null,
    /**
     * Depth of enclosing image spans — text inside images becomes alt text
     * rather than normal output.
     */
    public imageDepth: u32,
    /** Buffered alt text for the innermost image. */
    readonly imageAlt: Inline<Pinned<Buf>>,
    /** Saved image src URL for when the image span closes (owned). */
    public imageSrc: Bytes | null,
    /** Saved image title (rendered after alt, owned). */
    public imageTitle: Bytes | null,
    /**
     * Active paragraph-level wrapping column usage. Tracks visible chars
     * written on the current line so word wrapping works inside headings
     * and paragraphs.
     */
    public col: u32,
    /**
     * The last space that paragraph flow wrote, if the line can still be
     * broken there.
     */
    public softBreak: SoftBreak | null,
    /** True when we're collecting a code block body (fenced or indented). */
    public inCodeBlock: boolean,
    /** Language extracted from the fenced code block info string. */
    public codeLang: Bytes,
    /** Whether the current code block is fenced (not indented). */
    public codeFenced: boolean,
    /** Buffer of the current code block body, flushed on leaveBlock(.code). */
    readonly codeBuf: Inline<Pinned<Buf>>,
    /** Heading level currently being rendered (0 = none). */
    public headingLevel: u8,
    /** Buffer of the current heading text, flushed on leaveBlock(.h). */
    readonly headingBuf: Inline<Pinned<Buf>>,
    /** Table state: cells of the current row with their alignment + width. */
    readonly tableCells: Inline<Pinned<Vec<TableCell>>>,
    /** Buffered rows for the current table, flushed on leaveBlock(.table). */
    readonly tableRows: Inline<Pinned<Vec<TableRow>>>,
    /** Buffer for the current table cell being rendered. */
    readonly tableCellBuf: Inline<Pinned<Buf>>,
    /** True when inside a table header row. */
    public inThead: boolean,
    /** True when inside a table cell (th/td) to capture output. */
    public inCell: boolean,
    /** Current cell alignment being captured. */
    public cellAlign: Align,
    /** Track whether we just emitted a newline, to collapse extra blanks. */
    public lastWasNewline: boolean,
    /**
     * True after ensureBlankLine emitted its blank-line separator and
     * no content has been written since. Used to dedup back-to-back
     * ensureBlankLine() calls (e.g. enter-quote followed by enter-para).
     */
    public blankEmitted: boolean,
  ) {}

  moved(): AnsiRenderer {
    return new AnsiRenderer(
      this.out.moved(),
      this.srcText,
      this.theme.moved(),
      this.blockStack.moved(),
      this.quoteDepth,
      this.listIndentCols,
      this.spanFlags,
      this.link,
      this.imageDepth,
      this.imageAlt.moved(),
      this.imageSrc,
      this.imageTitle,
      this.col,
      this.softBreak,
      this.inCodeBlock,
      this.codeLang,
      this.codeFenced,
      this.codeBuf.moved(),
      this.headingLevel,
      this.headingBuf.moved(),
      this.tableCells.moved(),
      this.tableRows.moved(),
      this.tableCellBuf.moved(),
      this.inThead,
      this.inCell,
      this.cellAlign,
      this.lastWasNewline,
      this.blankEmitted,
    );
  }

  static init(srcText: Bytes, theme: Pinned<Theme>): AnsiRenderer {
    const r = pinned(
      new AnsiRenderer(
        new OutputBuffer(new Buf(), false),
        srcText,
        theme.moved(),
        /* blockStack */ new Vec<BlockContext>(),
        /* quoteDepth */ 0,
        /* listIndentCols */ 0,
        /* spanFlags */ 0,
        /* link */ null,
        /* imageDepth */ 0,
        /* imageAlt */ new Buf(),
        /* imageSrc */ null,
        /* imageTitle */ null,
        /* col */ 0,
        /* softBreak */ null,
        /* inCodeBlock */ false,
        /* codeLang */ NOTHING,
        /* codeFenced */ false,
        new Buf(),
        /* headingLevel */ 0,
        new Buf(),
        new Vec<TableCell>(),
        new Vec<TableRow>(),
        new Buf(),
        /* inThead */ false,
        /* inCell */ false,
        Align.Default,
        /* lastWasNewline */ true,
        /* blankEmitted */ false,
      ),
    );
    // The output is usually ~1.5x the input; this is only a throughput
    // hint, so on failure fall back to the incremental `tryReserve`s in
    // `write` instead of aborting.
    r.out.list.reserve(srcText.length + Math.trunc(srcText.length / 2));
    return r.moved();
  }

  renderer(this: Pinned<AnsiRenderer>): Renderer {
    return new Renderer(new AnsiRendererAsRendererImpl(this));
  }

  enterBlock(this: Pinned<AnsiRenderer>, blockType: BlockType, data: u32, flags: u32): void {
    switch (blockType) {
      case BlockType.Doc:
        return;
      case BlockType.Quote:
        this.ensureBlankLine();
        this.pushBlock(new BlockContext(BlockKind.Quote, /* data */ 0, /* index */ 0, /* indent */ 2));
        return;
      case BlockType.Ul:
        this.ensureNewline();
        this.pushBlock(new BlockContext(BlockKind.Ul, data, /* index */ 0, /* indent */ 2));
        return;
      case BlockType.Ol:
        this.ensureNewline();
        this.pushBlock(new BlockContext(BlockKind.Ol, data, /* index */ 0, /* indent */ 3));
        return;
      case BlockType.Li: {
        this.ensureNewline();
        this.writeIndent();
        let entry: BlockContext = new BlockContext(BlockKind.Li, /* data */ 0, /* index */ 0, /* indent */ 0);
        // find_parent_list returns an index instead of
        // `&mut BlockContext` so we can call self.write_styled()
        // afterwards without an aliasing borrow.
        const parentList = this.findParentList();
        const taskMark = data & 255;
        if (parentList !== null) {
          entry = entry.withIndex(this.blockStack.room[parentList].index);
          this.blockStack.room[parentList] = this.blockStack.room[parentList].withIndex((this.blockStack.room[parentList].index + 1) >>> 0);
        }
        const numBuf = zeros(12);
        let bytes: [Bytes, Bytes];
        if (taskMark !== 0) {
          const checked = isTaskChecked(taskMark);
          const g = this.theme.colors
            ? checked
              ? letters("\xe2\x98\x92 ")
              : letters("\xe2\x98\x90 ")
            : checked
              ? letters("[x] ")
              : letters("[ ] ");
          bytes = [g, checked ? ANSI_B_GREEN : ANSI_B_DIM];
        } else if (parentList !== null && this.blockStack.room[parentList].kind === BlockKind.Ol) {
          const num = (this.blockStack.room[parentList].data + entry.index) >>> 0;
          const written = bufPrint(numBuf, `${num}. `) ?? letters("? ");
          bytes = [written, ANSI_B_CYAN];
        } else {
          bytes = [this.theme.colors ? letters("\xe2\x80\xa2 ") : letters("* "), ANSI_B_CYAN];
        }
        const [glyph, glyphColor] = bytes;
        this.writeStyled(glyphColor, glyph);
        this.writeStyled(ANSI_B_RESET, NOTHING);
        // Wrapped continuation lines need to land under the item's
        // content (past the marker), so record the marker width.
        const width = visibleWidth(glyph);
        entry = entry.withIndent(width);
        this.pushBlock(entry);
        return;
      }
      case BlockType.Hr: {
        this.ensureBlankLine();
        this.writeIndent();
        // columns == 0 is the "disable wrapping" sentinel, not a
        // zero-width rule — fall back to 60 in that case.
        // Subtract the indent that writeIndent() just emitted so
        // a rule inside a blockquote / list item doesn't overflow.
        const indentCols = this.currentIndent();
        const width = this.theme.columns === 0 ? Math.max(60 - indentCols, 0) : Math.max(Math.min(this.theme.columns, 60) - indentCols, 0);
        let i: u32 = 0;
        const dash = this.theme.colors ? letters("\xe2\x94\x80") : letters("-");
        this.writeStyled(ANSI_B_DIM, NOTHING);
        while (i < width) {
          this.writeRaw(dash);
          i = (i + 1) >>> 0;
        }
        this.writeStyled(ANSI_B_RESET, NOTHING);
        this.writeRaw(letters("\n"));
        this.lastWasNewline = true;
        this.col = 0;
        return;
      }
      case BlockType.H:
        // heading content is buffered; on leaveBlock we print with
        // full styling + underline.
        this.ensureBlankLine();
        this.headingLevel = data;
        this.headingBuf.length = 0;
        return;
      case BlockType.Code:
        this.ensureBlankLine();
        this.inCodeBlock = true;
        this.codeFenced = (flags & BLOCK_FENCED_CODE) !== 0;
        this.codeBuf.length = 0;
        if (this.codeFenced) {
          this.codeLang = extractLanguage(this.srcText, data);
          return;
        }
        this.codeLang = NOTHING;
        return;
      case BlockType.Html:
        this.ensureNewline();
        return;
      case BlockType.P: {
        // When a paragraph sits directly inside a list item, the li
        // marker has already emitted the indent + bullet; don't add
        // a blank line or re-indent.
        const top = this.blockStack.length !== 0 ? this.blockStack.room[this.blockStack.length - 1].kind : null;
        if (top === BlockKind.Li && this.col > 0) return;
        // continue on the same line
        this.ensureBlankLine();
        this.writeIndent();
        return;
      }
      case BlockType.Table:
        this.ensureBlankLine();
        this.inThead = false;
        // Free any leftover rows from a previous invocation.
        this.tableRows.length = 0;
        this.tableCells.length = 0;
        return;
      case BlockType.Thead:
        this.inThead = true;
        return;
      case BlockType.Tbody:
        this.inThead = false;
        return;
      case BlockType.Tr:
        this.tableCells.length = 0;
        return;
      default:
        this.inCell = true;
        this.cellAlign = alignmentFromData(data);
        this.tableCellBuf.length = 0;
        return;
    }
  }

  leaveBlock(this: Pinned<AnsiRenderer>, blockType: BlockType, data: u32): void {
    switch (blockType) {
      case BlockType.Doc:
        return;
      case BlockType.Quote:
      case BlockType.Ul:
      case BlockType.Ol:
      case BlockType.Li:
        this.popBlock();
        this.ensureNewline();
        return;
      case BlockType.Hr:
        return;
      case BlockType.H:
        this.flushHeading();
        this.headingLevel = 0;
        return;
      case BlockType.Code:
        this.flushCodeBlock();
        this.inCodeBlock = false;
        this.codeLang = NOTHING;
        return;
      case BlockType.Html:
        this.ensureNewline();
        return;
      case BlockType.P:
        this.writeStyled(ANSI_B_RESET, NOTHING);
        this.ensureNewline();
        this.col = 0;
        return;
      case BlockType.Table:
        this.flushTable();
        this.ensureNewline();
        return;
      case BlockType.Thead:
      case BlockType.Tbody:
        return;
      case BlockType.Tr: {
        // Move the collected cells into a table row; widths will be
        // normalized once the table finishes.
        const cells = this.tableCells.taken().all();
        const ref = new Ref<boolean>(this.out.oom);
        ref.value = tryPush(ref.value, this.tableRows, new TableRow(cells, this.inThead));
        this.out.oom = ref.value;
        this.tableCells.length = 0;
        return;
      }
      default: {
        this.inCell = false;
        const owned = kept(this.tableCellBuf.bytes());
        const ref = new Ref<boolean>(this.out.oom);
        ref.value = tryPush(ref.value, this.tableCells, new TableCell(owned, this.cellAlign));
        this.out.oom = ref.value;
        return;
      }
    }
  }

  enterSpan(this: Pinned<AnsiRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): void {
    switch (spanType) {
      case SpanType.Em:
      case SpanType.Strong:
      case SpanType.U:
      case SpanType.Del: {
        const s = InlineStyle.of(spanType)!;
        this.spanFlags = (this.spanFlags | s.flag) >>> 0;
        this.writeStyled(s.on, NOTHING);
        return;
      }
      case SpanType.Code:
        this.spanFlags = (this.spanFlags | SPAN_CODE) >>> 0;
        // Inline code: faint background + surround padding.
        this.writeStyled(codeSpanOpen(this.theme.light), NOTHING);
        return;
      case SpanType.A: {
        if (this.link !== null) {
          this.link = this.link.withDepth((this.link.depth + 1) >>> 0);
          return;
        }
        // Resolve final href (prefixes for autolinks).
        const href = resolveHref(detail);
        // Clone the bytes so write_raw_no_color(&mut self)
        // doesn't alias `&this.link`.
        const osc8Href = this.theme.colors && this.theme.hyperlinks ? kept(href) : null;
        this.link = new OpenLink(1, href);
        if (osc8Href !== null) {
          // OSC 8 hyperlink start
          this.writeRawNoColor(letters("\u001b]8;;"));
          this.writeRawNoColor(osc8Href);
          this.writeRawNoColor(letters("\u001b\\"));
        }
        this.writeStyled(ANSI_B_BLUE, NOTHING);
        this.writeStyled(ANSI_B_UNDERLINE, NOTHING);
        return;
      }
      case SpanType.Img:
        this.imageDepth = (this.imageDepth + 1) >>> 0;
        if (this.imageDepth === 1) {
          const srcScratch = pinned(new Buf());
          this.imageSrc = kept(sanitizeSourceText(detail.href, srcScratch));
          const titleScratch = pinned(new Buf());
          this.imageTitle = kept(sanitizeSourceText(detail.title, titleScratch));
          this.imageAlt.length = 0;
          return;
        }
        return;
      case SpanType.Wikilink:
        this.writeStyled(ANSI_B_BLUE, letters("[["));
        return;
      case SpanType.Latexmath:
        this.writeStyled(ANSI_B_MAGENTA, letters("$"));
        return;
      default:
        this.writeStyled(ANSI_B_MAGENTA, letters("$$"));
        return;
    }
  }

  leaveSpan(this: Pinned<AnsiRenderer>, spanType: SpanType): void {
    switch (spanType) {
      case SpanType.Em:
      case SpanType.Strong:
      case SpanType.U:
      case SpanType.Del: {
        const s = InlineStyle.of(spanType)!;
        this.spanFlags = (this.spanFlags & ~s.flag) >>> 0;
        this.writeStyled(s.off, NOTHING);
        // An off-code can turn off a heading's own bold/italic —
        // reapply if we're inside a heading buffer.
        if (this.headingLevel > 0) {
          this.reapplyStyles();
          return;
        }
        return;
      }
      case SpanType.Code:
        this.spanFlags = (this.spanFlags & ~SPAN_CODE) >>> 0;
        // Restore default fg+bg without touching bold/italic/etc.
        this.writeStyled(letters("\u001b[39m\u001b[49m"), NOTHING);
        this.reapplyStyles();
        return;
      case SpanType.A: {
        // Taken BEFORE reapplyStyles so it doesn't re-emit
        // blue+underline for text after the link.
        const old = this.link;
        this.link = null as OpenLink | null;
        if (old !== null && old.depth === 1) {
          const href = old.href;
          // Underline off, default fg; reapply outer styles so a
          // link inside **bold** doesn't drop the bold.
          this.writeStyled(letters("\u001b[24m\u001b[39m"), NOTHING);
          this.reapplyStyles();
          if (this.theme.colors && this.theme.hyperlinks) {
            // OSC 8 terminator
            this.writeRawNoColor(letters("\u001b]8;;\u001b\\"));
            return;
          }
          if (href.length !== 0 && this.imageDepth === 0) {
            // Show URL in parens for non-hyperlink terminals.
            // image_depth==0 keeps " (url)" out of image alt
            // text when a link sits inside an image span.
            this.writeStyled(ANSI_B_DIM, letters(" ("));
            this.writeStyled(NOTHING, href);
            this.writeStyled(ANSI_B_DIM, letters(")"));
            this.writeStyled(letters("\u001b[39m\u001b[22m"), NOTHING);
            this.reapplyStyles();
            return;
          }
          return;
        }
        if (old !== null) {
          let link = old;
          link = link.withDepth((link.depth - 1) >>> 0);
          this.link = link;
          return;
        }
        return;
      }
      case SpanType.Img:
        if (this.imageDepth === 1) {
          this.emitImage();
          this.imageSrc = null;
          this.imageTitle = null;
          this.imageAlt.length = 0;
        }
        if (this.imageDepth > 0) {
          this.imageDepth = (this.imageDepth - 1) >>> 0;
          return;
        }
        return;
      default: {
        let bytes: Bytes;
        switch (spanType) {
          case SpanType.Wikilink:
            bytes = letters("]]");
            break;
          case SpanType.Latexmath:
            bytes = letters("$");
            break;
          case SpanType.LatexmathDisplay:
            bytes = letters("$$");
            break;
          default:
            unreachable();
        }
        this.writeNoWrap(bytes);
        this.writeStyled(letters("\u001b[39m"), NOTHING);
        this.reapplyStyles();
        return;
      }
    }
  }

  text(this: Pinned<AnsiRenderer>, textType: TextType, content: Bytes): void {
    const sanitized = pinned(new Buf());
    const content2 = sanitizeSourceText(content, sanitized);
    switch (textType) {
      case TextType.NullChar:
        this.writeContent(letters("\xef\xbf\xbd"));
        return;
      case TextType.Br:
        this.writeContent(letters("\n"));
        return;
      case TextType.Softbr:
        this.writeContent(letters(" "));
        return;
      case TextType.Html:
        // Render raw HTML dimmed. Close with the targeted dim-off
        // (\x1b[22m) rather than a full reset, then reapply any
        // outer span/link styles.
        this.writeStyled(ANSI_B_DIM, NOTHING);
        this.writeContent(content2);
        this.writeStyled(letters("\u001b[22m"), NOTHING);
        this.reapplyStyles();
        return;
      case TextType.Entity: {
        const buf = zeros(8);
        const decoded = decodeEntityToUtf8(content2, buf) ?? content2;
        const decodedSanitized = pinned(new Buf());
        const decoded2 = sanitizeSourceText(decoded, decodedSanitized);
        this.writeContent(decoded2);
        return;
      }
      case TextType.Code:
        // Inline code spans are atomic — don't let writeWrapped split
        // them at internal spaces. writeStyled with empty prefix routes
        // the content through the active buffer + updates col in one
        // pass, without the paragraph word-wrap logic.
        // LaTeX math spans are atomic like .code — don't let
        // writeWrapped split `$E = mc^2$` at internal spaces.
        this.writeStyled(NOTHING, content2);
        return;
      case TextType.Latexmath:
        this.writeStyled(NOTHING, content2);
        return;
      default:
        this.writeContent(content2);
        return;
    }
  }

  /**
   * Route a chunk of rendered text to the appropriate sink (code buffer,
   * heading buffer, table cell, image alt, or directly to output).
   */
  writeContent(this: Pinned<AnsiRenderer>, data: Bytes): void {
    if (this.imageDepth > 0) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.imageAlt, data);
      this.out.oom = ref.value;
      return;
    }
    if (this.inCodeBlock) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.codeBuf, data);
      this.out.oom = ref.value;
      return;
    }
    if (this.headingLevel > 0) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.headingBuf, data);
      this.out.oom = ref.value;
      return;
    }
    if (this.inCell) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.tableCellBuf, data);
      this.out.oom = ref.value;
      return;
    }
    // Normal paragraph flow: respect wrapping + indent.
    this.writeWrapped(data);
  }

  /**
   * Emit a chunk to output, wrapping at word boundaries when the column
   * exceeds `theme.columns`.
   */
  writeWrapped(this: Pinned<AnsiRenderer>, data: Bytes): void {
    if (this.theme.columns === 0) {
      // No-wrap path: still emit the indent after each embedded
      // newline so continuation lines inside blockquotes / list
      // items keep their `│ ` / hanging prefix.
      let start: usize = 0;
      let i: usize = 0;
      while (i < data.length) {
        if (data[i] === 10) {
          this.writeRaw(cut(data, start, i + 1));
          this.col = 0;
          this.lastWasNewline = true;
          this.writeIndent();
          start = i + 1;
        }
        i++;
      }
      if (start < data.length) {
        this.writeRaw(cut(data, start));
        this.updateColFromText(cut(data, start));
      }
      return;
    }
    const indent = this.currentIndent();
    const max = this.theme.columns as u32;
    let i: usize = 0;
    while (i < data.length) {
      const c = data[i];
      if (c === 10) {
        this.writeRaw(letters("\n"));
        this.lastWasNewline = true;
        this.col = 0;
        i++;
        // Always re-emit the indent after a newline, even when
        // this is the final byte of `data` — a hard break
        // (`text(.br)`) arrives as a lone "\n" and the next
        // text() call starts at col=0 with no indent pushed.
        this.writeIndent();
        continue;
      }
      if (c === ch(" ") && this.col >= max) {
        this.writeRaw(letters("\n"));
        this.lastWasNewline = true;
        this.col = 0;
        this.writeIndent();
        i++;
        while (i < data.length && data[i] === ch(" ")) i++;
        continue;
      }
      let j: usize = i;
      while (j < data.length && data[j] !== ch(" ") && data[j] !== 10) j++;
      const word = cut(data, i, j);
      const wordWidth = visibleWidth(word);
      const avail = Math.max(max - indent, 0);
      if (avail > 0 && wordWidth > avail) {
        // Word can never fit on a fresh line — hard-break from
        // wherever the cursor is so we don't waste the tail of
        // the current line.
        let rest = word;
        while (rest.length !== 0) {
          const r = Math.max(max - this.col, 0);
          if (r === 0) {
            this.wrapBreak();
            continue;
          }
          let cut2: usize = visibleIndexAt(rest, r);
          if (cut2 === 0) cut2 = Math.min(rest.length, wtf8ByteSequenceLengthWithInvalid(rest[0]));
          this.writeRaw(cut(rest, 0, cut2));
          const width = visibleWidth(cut(rest, 0, cut2));
          this.col = (this.col + width) >>> 0;
          this.lastWasNewline = false;
          rest = cut(rest, cut2);
          if (rest.length !== 0) this.wrapBreak();
        }
      } else {
        if (this.col !== 0 && this.col + wordWidth > max && this.col > indent) this.breakBefore(wordWidth);
        this.writeRaw(word);
        this.col = (this.col + wordWidth) >>> 0;
        this.lastWasNewline = word.length === 0;
      }
      i = j;
      if (i < data.length && data[i] === ch(" ")) {
        // Look ahead to the next word: if the space + next word
        // would overflow, wrap here and drop the space instead of
        // leaving a trailing space at the end of the wrapped line.
        let k: usize = i;
        while (k < data.length && data[k] === ch(" ")) k++;
        let m: usize = k;
        while (m < data.length && data[m] !== ch(" ") && data[m] !== 10) m++;
        const nextWordWidth = visibleWidth(cut(data, k, m));
        const nextAvail = Math.max(max - indent, 0);
        // Only soft-wrap when the next word would fit on a fresh
        // line; if it's wider than that it will hard-break, so
        // emit the space and let the break start mid-line.
        if (this.col !== 0 && this.col + 1 + nextWordWidth > max && this.col > indent && nextWordWidth <= nextAvail) {
          this.writeRaw(letters("\n"));
          this.lastWasNewline = true;
          this.col = 0;
          this.writeIndent();
        } else {
          this.softBreak = new SoftBreak(/* at */ this.out.list.length, (this.col + 1) >>> 0, this.spanFlags, this.link !== null);
          this.writeRaw(letters(" "));
          this.col = (this.col + 1) >>> 0;
        }
        i = k;
      }
    }
  }

  /**
   * Route bytes to the active inline sink. Spans inside a table cell,
   * heading, or image must write to that buffer so structural code
   * (flushTable/flushHeading/emitImage) emits them at the right spot.
   * ANSI escape bytes are dropped inside image alt text since alt text
   * is plain.
   */
  emitInline(this: Pinned<AnsiRenderer>, bytes: Bytes): void {
    if (bytes.length === 0) return;
    if (this.imageDepth > 0) {
      // Image alt is plain text — strip escape sequences.
      let i: usize = 0;
      while (i < bytes.length) {
        if (bytes[i] === 27) {
          i++;
          if (i < bytes.length && bytes[i] === ch("[")) {
            i++;
            while (i < bytes.length && (bytes[i] < 64 || bytes[i] > 126)) i++;
            if (i < bytes.length) i++;
          } else if (i < bytes.length && bytes[i] === ch("]")) {
            i++;
            while (i < bytes.length) {
              if (bytes[i] === 7) {
                i++;
                break;
              }
              if (bytes[i] === 27 && i + 1 < bytes.length && bytes[i + 1] === ch("\\")) {
                i += 2;
                break;
              }
              i++;
            }
          }
          continue;
        }
        const start = i;
        while (i < bytes.length && bytes[i] !== 27) i++;
        const ref = new Ref<boolean>(this.out.oom);
        tryExtend(ref, this.imageAlt, cut(bytes, start, i));
        this.out.oom = ref.value;
      }
      return;
    }
    if (this.inCell) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.tableCellBuf, bytes);
      this.out.oom = ref.value;
      return;
    }
    if (this.headingLevel > 0) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.headingBuf, bytes);
      this.out.oom = ref.value;
      return;
    }
    this.out.write(bytes);
  }

  /**
   * Emit a styled sequence + text, respecting color settings. Routes
   * both the escape prefix and the text through the active buffer so
   * spans inside cells/headings flush correctly.
   */
  writeStyled(this: Pinned<AnsiRenderer>, prefix: Bytes, text_: Bytes): void {
    const inMainFlow = !this.inCell && this.headingLevel === 0 && !this.inCodeBlock && this.imageDepth === 0;
    // Pre-wrap before opening the style: an atomic span (`.code`,
    // `.latexmath`, link href fallback) is emitted in one piece via
    // emitInline, so if it would overflow we must break to a fresh
    // line first — otherwise the terminal hard-wraps mid-span.
    if (inMainFlow && this.theme.columns > 0 && text_.length !== 0) {
      const tw = visibleWidth(text_);
      if (tw > 0) {
        const max = this.theme.columns;
        const indent = this.currentIndent();
        if (this.col > indent && this.col + tw > max) this.breakBefore(tw);
      }
    }
    if (this.theme.colors && prefix.length !== 0) this.emitInline(prefix);
    if (text_.length === 0) return;
    if (!inMainFlow) {
      this.emitInline(text_);
      return;
    }
    const max = this.theme.columns;
    if (max === 0) {
      this.emitInline(text_);
      const width = visibleWidth(text_);
      this.col = (this.col + width) >>> 0;
      this.lastWasNewline = false;
      return;
    }
    let rest = text_;
    while (rest.length !== 0) {
      const room = Math.max(max - this.col, 0);
      if (room === 0) {
        if (this.col <= this.currentIndent()) {
          // Pathological: indent >= columns. Emit as-is to
          // avoid an infinite loop.
          this.emitInline(rest);
          const width = visibleWidth(rest);
          this.col = (this.col + width) >>> 0;
          this.lastWasNewline = false;
          return;
        }
        this.wrapBreak();
        continue;
      }
      const cut2 = visibleIndexAt(rest, room);
      if (cut2 === rest.length) {
        this.emitInline(rest);
        const width = visibleWidth(rest);
        this.col = (this.col + width) >>> 0;
        this.lastWasNewline = false;
        return;
      }
      // cut == 0 happens when the first codepoint is wider than
      // `room` (e.g. one column left, next char is width-2 CJK).
      // Wrap to a fresh line; the next iteration has full room.
      if (cut2 === 0) {
        if (this.col <= this.currentIndent()) {
          // Even a fresh line can't hold one codepoint —
          // emit one codepoint to make progress.
          const adv = visibleIndexAt(rest, 2);
          const one = adv === 0 ? Math.min(rest.length, wtf8ByteSequenceLengthWithInvalid(rest[0])) : adv;
          this.emitInline(cut(rest, 0, one));
          const width = visibleWidth(cut(rest, 0, one));
          this.col = (this.col + width) >>> 0;
          this.lastWasNewline = false;
          rest = cut(rest, one);
          if (rest.length !== 0) this.wrapBreak();
          continue;
        }
        this.wrapBreak();
        continue;
      }
      this.emitInline(cut(rest, 0, cut2));
      const width = visibleWidth(cut(rest, 0, cut2));
      this.col = (this.col + width) >>> 0;
      this.lastWasNewline = false;
      rest = cut(rest, cut2);
      this.wrapBreak();
    }
  }

  /**
   * Soft-wrap before a word of `width` columns that does not fit on the
   * line. A word can arrive in pieces (`code` followed by `.`, `(`
   * followed by a link), so the break goes to the last space of the
   * line, and what was written after it moves down with the word.
   */
  breakBefore(this: Pinned<AnsiRenderer>, width: usize): void {
    const room = Math.max(this.theme.columns - this.currentIndent(), 0);
    const old = this.softBreak;
    this.softBreak = null;
    let found: [SoftBreak, usize, u32] | null;
    if (old !== null) {
      const f = (it: SoftBreak): [SoftBreak, usize, u32] | null => {
        if (it.at > this.out.list.length) return null;
        const since = cut(this.out.list.room, it.at, this.out.list.length);
        if (this.col < it.col) return null;
        const movedCols = this.col - it.col;
        const fits = movedCols === 0 || movedCols + width <= room;
        return since.length > 0 && since[0] === ch(" ") && !containsChar(since, 10) && fits ? [it, since.length - 1, movedCols] : null;
      };
      found = f(old);
    } else {
      found = null;
    }
    if (found === null) {
      this.wrapBreak();
      return;
    }
    const [space, movedBytes, movedCols] = found;
    this.out.list.remove(space.at);
    // Write the break at the end, using the styles that were open at the
    // space, then rotate it in front of the moved text.
    const spanFlags = this.spanFlags;
    this.spanFlags = space.spanFlags;
    const link = this.link;
    this.link = null as OpenLink | null;
    this.link = space.inLink ? new OpenLink(1, NOTHING) : null;
    this.wrapBreak();
    this.spanFlags = spanFlags;
    this.link = link;
    const from = space.at;
    rotateBytes(this.out.list.room, from, this.out.list.length, movedBytes);
    this.col = (this.col + movedCols) >>> 0;
    this.lastWasNewline = movedCols === 0;
  }

  /**
   * Soft-wrap inside a styled span: clear bg/fg so the line tail and
   * indent stay clean, newline, re-emit indent, then reapply the
   * active span styles so the continuation keeps its color.
   */
  wrapBreak(this: Pinned<AnsiRenderer>): void {
    const hasStyle = this.spanFlags !== 0 || this.link !== null;
    if (this.theme.colors && hasStyle) this.out.write(letters("\u001b[39m\u001b[49m"));
    this.out.writeByte(10);
    this.lastWasNewline = true;
    this.col = 0;
    this.writeIndent();
    if (hasStyle) this.reapplyStyles();
  }

  /**
   * Emit raw text (typically a single char or newline). Routes through
   * the active inline buffer and keeps last_was_newline current. Does
   * not track column width — callers that need it use writeStyled.
   */
  writeRaw(this: Pinned<AnsiRenderer>, data: Bytes): void {
    "use inline";
    if (data.length === 0) return;
    this.emitInline(data);
    this.lastWasNewline = data[data.length - 1] === 10;
  }

  /**
   * Emit a short text chunk through the active buffer and update col
   * WITHOUT the pre-wrap guard that writeStyled uses. This is the
   * right path for closing delimiters (`]]`, `$`, `$$`) that must
   * stay attached to whatever they close — otherwise a wrap can push
   * the closer onto a new line and orphan it.
   */
  writeNoWrap(this: Pinned<AnsiRenderer>, text_: Bytes): void {
    if (text_.length === 0) return;
    this.emitInline(text_);
    if (!this.inCell && this.headingLevel === 0 && !this.inCodeBlock && this.imageDepth === 0) {
      const width = visibleWidth(text_);
      this.col = (this.col + width) >>> 0;
      this.lastWasNewline = false;
    }
  }

  /**
   * Emit raw bytes that must not appear in `imageAlt`. Goes through
   * the active buffer for cells/headings, but never into image alt.
   */
  writeRawNoColor(this: Pinned<AnsiRenderer>, data: Bytes): void {
    if (!this.theme.colors) return;
    if (data.length === 0) return;
    if (this.imageDepth > 0) return;
    if (this.inCell) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.tableCellBuf, data);
      this.out.oom = ref.value;
      return;
    }
    if (this.headingLevel > 0) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.headingBuf, data);
      this.out.oom = ref.value;
      return;
    }
    this.out.write(data);
  }

  /**
   * Re-emit the currently active inline styles from span_flags, the
   * link-styling state, and — when buffering a heading — the heading's
   * bold + color wrapper. Used after a nested span closes so the outer
   * style doesn't get wiped, and after writeIndent emits its own reset.
   */
  reapplyStyles(this: Pinned<AnsiRenderer>): void {
    if (!this.theme.colors) return;
    // If we're inside a heading's buffered content, the outer bold +
    // color wrapper must also be reapplied.
    if (this.headingLevel > 0) {
      this.emitInline(ANSI_B_BOLD);
      this.emitInline(headingColor(this.headingLevel));
    }
    if ((this.spanFlags & SPAN_STRONG) !== 0) this.emitInline(ANSI_B_BOLD);
    if ((this.spanFlags & SPAN_EM) !== 0) this.emitInline(ANSI_B_ITALIC);
    if ((this.spanFlags & SPAN_U) !== 0) this.emitInline(ANSI_B_UNDERLINE);
    if ((this.spanFlags & SPAN_DEL) !== 0) this.emitInline(ANSI_B_STRIKETHROUGH);
    if ((this.spanFlags & SPAN_CODE) !== 0) this.emitInline(codeSpanOpen(this.theme.light));
    if (this.link !== null) {
      this.emitInline(ANSI_B_BLUE);
      this.emitInline(ANSI_B_UNDERLINE);
    }
  }

  /**
   * Track a block push so indentation stays O(1) per line instead of
   * rescanning the whole block_stack.
   */
  pushBlock(this: Pinned<AnsiRenderer>, entry: BlockContext): void {
    "use inline";
    if (entry.kind === BlockKind.Quote) this.quoteDepth = saturatingAddU32(this.quoteDepth, 1);
    else this.listIndentCols = saturatingAddU32(this.listIndentCols, entry.indent);
    this.blockStack.push(entry);
  }

  popBlock(this: Pinned<AnsiRenderer>): void {
    if (this.blockStack.length === 0) return;
    const entry = this.blockStack.pop();
    if (entry.kind === BlockKind.Quote) {
      this.quoteDepth = Math.max(this.quoteDepth - 1, 0);
      return;
    }
    this.listIndentCols = Math.max(this.listIndentCols - entry.indent, 0);
  }

  /**
   * Quote bars and indent spaces to draw for the current block stack,
   * capped at MAX_INDENT_COLS visible columns total. writeIndent and
   * currentIndent must agree on these numbers so the wrap math matches
   * what was actually emitted.
   */
  indentCounts(this: Pinned<AnsiRenderer>): [u32, u32] {
    "use inline";
    const quoteBars = Math.min(this.quoteDepth, 0 + Math.trunc(MAX_INDENT_COLS / 2));
    const otherIndent = Math.min(this.listIndentCols, MAX_INDENT_COLS - quoteBars * 2);
    return [quoteBars, otherIndent];
  }

  writeIndent(this: Pinned<AnsiRenderer>): void {
    // writeIndent is called at the start of every content line, so
    // this is the right place to clear the "blank line just emitted"
    // flag ensureBlankLine uses for dedup.
    this.blankEmitted = false;
    const [quoteBars, otherIndent]: [u32, u32] = this.indentCounts();
    const bar = this.theme.colors ? letters("\xe2\x94\x82 ") : letters("| ");
    if (this.theme.colors && quoteBars > 0) this.out.write(letters("\u001b[38;5;242m"));
    let i: u32 = 0;
    while (i < quoteBars) {
      this.out.write(bar);
      this.col = (this.col + 2) >>> 0;
      i = (i + 1) >>> 0;
    }
    if (this.theme.colors && quoteBars > 0) {
      // Clear only the indent's fg color; keep any active inline
      // styles intact by re-applying them after the targeted off.
      this.out.write(letters("\u001b[39m"));
      this.reapplyStyles();
    }
    let j: u32 = 0;
    while (j < otherIndent) {
      this.out.write(letters(" "));
      this.col = (this.col + 1) >>> 0;
      j = (j + 1) >>> 0;
    }
  }

  currentIndent(this: Pinned<AnsiRenderer>): u32 {
    const [quoteBars, otherIndent]: [u32, u32] = this.indentCounts();
    return ((Math.imul(quoteBars, 2) >>> 0) + otherIndent) >>> 0;
  }

  updateColFromText(this: Pinned<AnsiRenderer>, data: Bytes): void {
    // Advance col by visible width per-segment (between newlines) so
    // multi-byte UTF-8 content stays consistent with every other
    // col-update site (they all use visibleWidth()).
    let start: usize = 0;
    let i: usize = 0;
    while (i < data.length) {
      if (data[i] === 10) {
        this.col = 0;
        this.lastWasNewline = true;
        start = i + 1;
      }
      i++;
    }
    if (start < data.length) {
      const width = visibleWidth(cut(data, start));
      this.col = (this.col + width) >>> 0;
      this.lastWasNewline = false;
    }
  }

  /**
   * Emit just the blockquote `│` bars (no list indent) for the
   * current block_stack. Used by ensureBlankLine so the inter-block
   * gap inside a blockquote keeps its visual border.
   */
  writeQuoteBars(this: Pinned<AnsiRenderer>): void {
    const quoteBars = this.indentCounts()[0];
    if (quoteBars === 0) return;
    const bar = this.theme.colors ? letters("\xe2\x94\x82") : letters("|");
    if (this.theme.colors) this.out.write(letters("\u001b[38;5;242m"));
    let i: u32 = 0;
    while (i < quoteBars) {
      this.out.write(bar);
      this.col = (this.col + 1) >>> 0;
      i = (i + 1) >>> 0;
    }
    if (this.theme.colors) this.out.write(letters("\u001b[39m"));
  }

  ensureNewline(this: Pinned<AnsiRenderer>): void {
    "use inline";
    if (!this.lastWasNewline) {
      this.out.writeByte(10);
      this.col = 0;
      this.lastWasNewline = true;
    }
  }

  ensureBlankLine(this: Pinned<AnsiRenderer>): void {
    this.ensureNewline();
    // Already on a fresh blank line? Don't stack another.
    if (this.blankEmitted) return;
    // Add an extra blank line only if we already produced output.
    if (this.out.list.length !== 0) {
      // Check if last two chars are newlines
      const items = this.out.list;
      if (items.length >= 2 && items.room[items.length - 1] === 10 && items.room[items.length - 2] !== 10) {
        this.writeQuoteBars();
        this.out.writeByte(10);
        this.col = 0;
        this.blankEmitted = true;
        return;
      }
      if (items.length === 1 && items.room[0] === 10) return;
      if (items.length >= 1 && items.room[items.length - 1] !== 10) {
        // single newline — don't add another
        this.writeQuoteBars();
        this.out.writeByte(10);
        this.col = 0;
        this.blankEmitted = true;
      }
    }
  }

  /**
   * Find the nearest enclosing ul/ol in the block stack (walking
   * from innermost outward, skipping the current li at the top).
   */
  findParentList(this: Pinned<AnsiRenderer>): usize | null {
    const len = this.blockStack.length;
    if (len === 0) return null;
    let i: usize = len;
    while (i > 0) {
      i--;
      const entry = this.blockStack.room[i];
      if (entry.kind === BlockKind.Ul || (entry.kind as BlockKind) === BlockKind.Ol) return i;
    }
    return null;
  }

  flushHeading(this: Pinned<AnsiRenderer>): void {
    const level = this.headingLevel;
    // Temporarily zero heading_level so writeIndent()'s reapplyStyles()
    // routes emitInline() to self.out instead of heading_buf. Otherwise
    // inside a blockquote the bold+color writes reach heading_buf and
    // may realloc its backing array, dangling the `content` slice below.
    this.headingLevel = 0;
    // Take ownership of heading_buf so write_indent(&mut self)
    // doesn't alias `content`.
    const content = pinned(this.headingBuf.taken());
    this.writeIndent();
    if (this.theme.colors) {
      // bold
      this.out.write(letters("\u001b[1m"));
      this.out.write(headingColor(level));
    }
    this.out.write(content.bytes());
    if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    this.out.writeByte(10);
    this.lastWasNewline = true;
    this.col = 0;
    // Add underline for h1/h2. Indent matches the heading text so
    // headings inside blockquotes / list items stay aligned.
    if (level === 1 || level === 2) {
      this.writeIndent();
      const textW = Math.max(visibleWidth(content.bytes()), 3);
      // Subtract the indent that writeIndent() just emitted so
      // an underlined heading inside a blockquote / list item
      // doesn't overflow the terminal width.
      const indentCols = this.currentIndent();
      const width = this.theme.columns === 0 ? textW : Math.min(textW, Math.max(this.theme.columns - indentCols, 0));
      if (this.theme.colors) this.out.write(ANSI_B_DIM);
      const ch_ = this.theme.colors
        ? level === 1
          ? letters("\xe2\x95\x90")
          : letters("\xe2\x94\x80")
        : level === 1
          ? letters("=")
          : letters("-");
      let i: usize = 0;
      while (i < width) {
        this.out.write(ch_);
        i++;
      }
      if (this.theme.colors) this.out.write(letters("\u001b[0m"));
      this.out.writeByte(10);
      this.lastWasNewline = true;
      this.col = 0;
    }
    // Restore heading_buf (cleared) and heading_level (caller resets).
    this.headingBuf.become(content);
    this.headingLevel = level;
  }

  flushCodeBlock(this: Pinned<AnsiRenderer>): void {
    // Take ownership of code_buf so self.write_indent() etc.
    // don't alias it.
    const src = pinned(this.codeBuf.taken());
    // Strip exactly one trailing newline (parser adds one).
    const body = src.length !== 0 && src.room[src.length - 1] === 10 ? cut(src.room, 0, src.length - 1) : src.bytes();
    const topBorder = this.theme.colors ? letters("\xe2\x94\x8c\xe2\x94\x80 ") : letters("+- ");
    const topBare = this.theme.colors ? letters("\xe2\x94\x8c\xe2\x94\x80") : letters("+-");
    const side = this.theme.colors ? letters("\xe2\x94\x82 ") : letters("| ");
    const bottom = this.theme.colors ? letters("\xe2\x94\x94\xe2\x94\x80") : letters("+-");
    // Language badge
    if (this.theme.colors) this.out.write(ANSI_B_DIM);
    this.writeIndent();
    const badgeScratch = pinned(new Buf());
    const badge = this.codeLang.length !== 0 ? sanitizeSourceText(this.codeLang, badgeScratch) : NOTHING;
    if (badge.length !== 0) {
      this.out.write(topBorder);
      if (this.theme.colors) this.out.write(letters("\u001b[0m"));
      if (this.theme.colors) this.out.write(letters("\u001b[2m\u001b[3m"));
      this.out.write(badge);
      if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    } else {
      if (this.theme.colors) this.out.write(ANSI_B_DIM);
      this.out.write(topBare);
      if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    }
    this.out.writeByte(10);
    this.lastWasNewline = true;
    // Highlight body for JS/TS/JSX/TSX; otherwise print as-is.
    const isJs = isJsLang(this.codeLang);
    let lineStart: usize = 0;
    let i: usize = 0;
    while (i <= body.length) {
      if (i === body.length || body[i] === 10) {
        const line = cut(body, lineStart, i);
        this.writeIndent();
        if (this.theme.colors) this.out.write(ANSI_B_DIM);
        this.out.write(side);
        if (this.theme.colors) this.out.write(letters("\u001b[0m"));
        if (isJs && this.theme.colors) this.writeHighlightedJs(line);
        else this.out.write(line);
        this.out.writeByte(10);
        this.lastWasNewline = true;
        lineStart = i + 1;
      }
      i++;
    }
    // Closing border
    this.writeIndent();
    if (this.theme.colors) this.out.write(ANSI_B_DIM);
    this.out.write(bottom);
    if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    this.out.writeByte(10);
    this.col = 0;
    this.lastWasNewline = true;
    this.codeBuf.become(src);
  }

  writeHighlightedJs(this: Pinned<AnsiRenderer>, line: Bytes): void {
    const highlighter = new QuickAndDirtyJavaScriptSyntaxHighlighter(line, new HighlighterOptions(true, false, false));
    const aw = pinned(new Buf());
    aw.addText(displayed(highlighter));
    this.out.write(aw.bytes());
  }

  flushTable(this: Pinned<AnsiRenderer>): void {
    if (this.tableRows.length === 0) return;
    // Compute max column widths across all rows.
    let colCount: usize = 0;
    for (const row of this.tableRows.all()) colCount = Math.max(colCount, row.cells.length);
    if (colCount === 0) return;
    const widths = pinned(vecOf(filled<usize>(colCount, 3)));
    const aligns = pinned(vecOf<Align>(filled<Align>(colCount, Align.Default)));
    // Track alignment per column (first seen wins, headers precede body).
    for (const row of this.tableRows.all()) {
      const cells = row.cells;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        widths.room[i] = Math.max(widths.room[i], visibleWidth(cell.content));
        if (aligns.room[i] === Align.Default) aligns.room[i] = cell.alignment;
      }
    }
    // Clamp column widths so the rendered table fits the terminal.
    // Each column contributes ` content │` = width+3; plus one
    // leading `│` and the current indent.
    if (this.theme.columns > 0) {
      const indent = this.currentIndent();
      let total: usize = indent + 1;
      for (const w of widths.all()) total += w + 3;
      const budget = this.theme.columns;
      while (total > budget) {
        let widest: usize = 0;
        const all = widths.all();
        for (let i = 0; i < all.length; i++) {
          const w = all[i];
          if (w > widths.room[widest]) widest = i;
        }
        if (widths.room[widest] <= 3) break;
        widths.room[widest]--;
        total--;
      }
    }
    const chars = pinned(this.boxChars());
    this.writeIndent();
    if (this.theme.colors) this.out.write(ANSI_B_DIM);
    this.out.write(chars.tl);
    const all = widths.all();
    for (let i = 0; i < all.length; i++) {
      const w = all[i];
      let j: usize = 0;
      while (j < w + 2) {
        this.out.write(chars.h);
        j++;
      }
      this.out.write(i === widths.length - 1 ? chars.tr : chars.t);
    }
    if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    this.out.writeByte(10);
    this.lastWasNewline = true;
    let hasSeparatedHeader: boolean = false;
    // Take ownership of table_rows so self.write_row_cells(&mut self)
    // doesn't alias it.
    const rows = pinned(this.tableRows.taken());
    for (const row of rows.all()) {
      this.writeRowCells(row, widths.all(), aligns.all());
      if (row.isHeader && !hasSeparatedHeader) {
        this.writeTableSeparator(widths.all());
        hasSeparatedHeader = true;
      }
    }
    this.writeIndent();
    if (this.theme.colors) this.out.write(ANSI_B_DIM);
    this.out.write(chars.bl);
    const widthsAll = widths.all();
    for (let i = 0; i < widthsAll.length; i++) {
      const w = widthsAll[i];
      let j: usize = 0;
      while (j < w + 2) {
        this.out.write(chars.h);
        j++;
      }
      this.out.write(i === widths.length - 1 ? chars.br : chars.b);
    }
    if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    this.out.writeByte(10);
    this.lastWasNewline = true;
    // rows dropped here; table_rows already cleared via mem::take.
    this.col = 0;
  }

  writeRowCells(this: Pinned<AnsiRenderer>, row: TableRow, widths: Lasting<usize[]>, aligns: Lasting<Align[]>): void {
    const chars = pinned(this.boxChars());
    const each = pinned(new Vec<Bytes>());
    const segments = pinned(vecOf(madeTimes(widths.length, (): Pinned<Vec<Bytes>> => each.clone())));
    const each2 = pinned(new Records<CellAnsiState>());
    const stateAt = pinned(
      vecOf(
        madeTimes(widths.length, (): Pinned<Records<CellAnsiState>> => recordsOver(recordsMade(each2.length, i => each2.room[i].copy()))),
      ),
    );
    // Split each cell into visible-width-bounded segments so a wide
    // cell wraps WITHIN its column instead of letting the terminal
    // hard-wrap the whole row and shred the borders.
    // Per-cell ANSI state snapshotted at the START of each segment.
    // `state_at[col][line]` is the SGR/OSC 8 state that was active
    // when rendering reached the beginning of that segment. Needed
    // so a cell that wraps mid-span can re-open the style on the
    // continuation line.
    let lines: usize = 1;
    for (let i = 0; i < widths.length; i++) {
      const w = widths[i];
      const content = i < row.cells.length ? row.cells[i].content : NOTHING;
      let rest = content;
      const state = pinned(CellAnsiState.default());
      while (rest.length !== 0) {
        let cut2: usize = visibleIndexAt(rest, w);
        if (cut2 < rest.length) {
          // Prefer breaking at the last word boundary inside the
          // cut so words stay intact when there's room. Must use
          // an escape-aware scanner — a raw lastIndexOfChar(' ')
          // would find spaces inside an OSC 8 URL (valid via the
          // `[text](<url with space>)` angle-bracket syntax) and
          // truncate mid-sequence, leaving a never-terminated
          // hyperlink opener that corrupts the rest of the row.
          const sp = lastWordBreakOutsideEscapes(cut(rest, 0, cut2));
          if (sp !== null) {
            if (sp > 0) cut2 = sp;
          }
        }
        if (cut2 === 0) cut2 = Math.min(rest.length, wtf8ByteSequenceLengthWithInvalid(rest[0]));
        stateAt.room[i].push(state.copy());
        segments.room[i].push(cut(rest, 0, cut2));
        state.scan(cut(rest, 0, cut2));
        rest = cut(rest, cut2);
        // Skip spaces that led to the wrap so they don't start
        // the continuation line; scan them too in case a padded
        // ANSI sequence hides inside.
        let skippedStart: usize = 0;
        while (skippedStart < rest.length && rest[skippedStart] === ch(" ")) skippedStart++;
        if (skippedStart > 0) {
          state.scan(cut(rest, 0, skippedStart));
          rest = cut(rest, skippedStart);
        }
      }
      lines = Math.max(lines, segments.room[i].length);
    }
    let line: usize = 0;
    while (line < lines) {
      this.writeIndent();
      if (this.theme.colors) this.out.write(ANSI_B_DIM);
      this.out.write(chars.v);
      if (this.theme.colors) this.out.write(letters("\u001b[0m"));
      for (let i = 0; i < widths.length; i++) {
        const w = widths[i];
        const seg = line < segments.room[i].length ? segments.room[i].room[line] : NOTHING;
        const opens = line < stateAt.room[i].length ? pinned(stateAt.room[i].room[line].copy()) : pinned(CellAnsiState.default());
        this.out.writeByte(ch(" "));
        if (row.isHeader && this.theme.colors) this.out.write(letters("\u001b[1m"));
        // Re-emit any SGR + OSC 8 that was active at the start
        // of this segment (no-op on the first line because the
        // opens are already embedded in `seg`).
        if (this.theme.colors && line > 0) opens.emitOpens(this.out);
        const cw = visibleWidth(seg);
        const cellAlign = i < row.cells.length ? row.cells[i].alignment : Align.Default;
        const alignment = cellAlign !== Align.Default ? cellAlign : aligns[i];
        const pad = Math.max(w - cw, 0);
        let left: usize;
        let right: usize;
        if (alignment === Align.Right) {
          left = pad;
          right = 0;
        } else if (alignment === Align.Center) {
          left = Math.trunc(pad / 2);
          right = pad - Math.trunc(pad / 2);
        } else {
          left = 0;
          right = pad;
        }
        this.writePadding(left);
        this.out.write(seg);
        // Close everything still open at the end of this segment
        // — `\x1b[0m` for SGR and `\x1b]8;;\x1b\\` for OSC 8 so
        // the padding, trailing space, and border are not part
        // of an active hyperlink.
        if (this.theme.colors) {
          const endState = pinned(opens.copy());
          endState.scan(seg);
          endState.emitCloses(this.out);
          if (row.isHeader) this.out.write(letters("\u001b[0m"));
        }
        this.writePadding(right);
        this.out.writeByte(ch(" "));
        if (this.theme.colors) this.out.write(ANSI_B_DIM);
        this.out.write(chars.v);
        if (this.theme.colors) this.out.write(letters("\u001b[0m"));
      }
      this.out.writeByte(10);
      line++;
    }
    this.lastWasNewline = true;
  }

  writeTableSeparator(this: Pinned<AnsiRenderer>, widths: Lasting<usize[]>): void {
    const chars = pinned(this.boxChars());
    this.writeIndent();
    if (this.theme.colors) this.out.write(ANSI_B_DIM);
    this.out.write(chars.ml);
    for (let i = 0; i < widths.length; i++) {
      const w = widths[i];
      let j: usize = 0;
      while (j < w + 2) {
        this.out.write(chars.h);
        j++;
      }
      this.out.write(i === widths.length - 1 ? chars.mr : chars.x);
    }
    if (this.theme.colors) this.out.write(letters("\u001b[0m"));
    this.out.writeByte(10);
    this.lastWasNewline = true;
  }

  boxChars(this: Pinned<AnsiRenderer>): BoxChars {
    if (this.theme.colors)
      return new BoxChars(
        /* h */ letters("\xe2\x94\x80"),
        /* v */ letters("\xe2\x94\x82"),
        /* tl */ letters("\xe2\x94\x8c"),
        /* tr */ letters("\xe2\x94\x90"),
        /* bl */ letters("\xe2\x94\x94"),
        /* br */ letters("\xe2\x94\x98"),
        letters("\xe2\x94\xac"),
        /* b */ letters("\xe2\x94\xb4"),
        /* ml */ letters("\xe2\x94\x9c"),
        /* mr */ letters("\xe2\x94\xa4"),
        /* x */ letters("\xe2\x94\xbc"),
      );
    return new BoxChars(
      /* h */ letters("-"),
      /* v */ letters("|"),
      /* tl */ letters("+"),
      /* tr */ letters("+"),
      /* bl */ letters("+"),
      /* br */ letters("+"),
      letters("+"),
      /* b */ letters("+"),
      /* ml */ letters("+"),
      /* mr */ letters("+"),
      /* x */ letters("+"),
    );
  }

  writePadding(this: Pinned<AnsiRenderer>, n: usize): void {
    "use inline";
    let i: usize = 0;
    while (i < n) {
      this.out.writeByte(ch(" "));
      i++;
    }
  }

  emitImage(this: Pinned<AnsiRenderer>): void {
    // Snapshot alt + link fields now — emitImage drops out of the
    // image context before writing, so image_alt / image_depth checks
    // in emitInline would otherwise still divert output.
    // Take ownership of the buffered fields so &mut self methods
    // below don't alias.
    const alt = pinned(this.imageAlt.taken());
    const src = this.imageSrc;
    this.imageSrc = null as Bytes | null;
    const title = this.imageTitle;
    this.imageTitle = null as Bytes | null;
    // Drop image context so writeStyled/writeRaw flow through the
    // normal inline path (paragraph, cell, etc.).
    const savedDepth = this.imageDepth;
    this.imageDepth = 0;
    const hasSrc = src !== null && src.length !== 0;
    // Kitty Graphics Protocol path: for local files, emit an APC
    // sequence that tells the terminal to read the file directly
    // and display it inline. Only attempts this when:
    //   1. colors + kitty_graphics are enabled (needs ESC support)
    //   2. src is a file: URI or a non-URL path
    //   3. the file exists on disk
    // If the image is actually displayed, we're done — the image
    // itself is the content, no caption/alt text needed.
    // Skip Kitty inside table cells / headings: the APC payload
    // would be counted as visible width by flushTable/flushHeading,
    // blowing up the column / underline size. Images in cells
    // always fall back to alt-text rendering.
    const kittyAllowed = !this.inCell && this.headingLevel === 0;
    if (kittyAllowed && this.theme.colors && this.theme.kittyGraphics && hasSrc) {
      if (src === null) unreachable();
      // data:image/png;base64,... → transmit payload directly via
      // t=d so no temp file needs to live on disk. Other data:
      // formats (jpeg/gif/webp) don't map to a Kitty format code
      // for direct transmission, so fall through to alt text.
      const payload = extractPngDataUrlBase64(src);
      if (payload !== null) {
        this.emitKittyImageDirect(payload);
        this.imageDepth = savedDepth;
        this.imageAlt.become(alt);
        this.imageSrc = src;
        this.imageTitle = title;
        return;
      }
      // http(s) URL that the CLI pre-scan pass already downloaded
      // to a temp file → send via Kitty's t=f against that path.
      const map = this.theme.remoteImagePaths;
      if (map !== null) {
        if (startsWithText(src, "http://") || startsWithText(src, "https://")) {
          const localPath = map.inner.get(src);
          if (localPath !== null) {
            this.emitKittyImageFile(localPath);
            this.imageDepth = savedDepth;
            this.imageAlt.become(alt);
            this.imageSrc = src;
            this.imageTitle = title;
            return;
          }
        }
      }
      const absPath = resolveLocalImagePath(src, this.theme.imageBaseDir);
      if (absPath !== null) {
        this.emitKittyImageFile(absPath);
        this.imageDepth = savedDepth;
        this.imageAlt.become(alt);
        this.imageSrc = src;
        this.imageTitle = title;
        return;
      }
    }
    // Fallback: image can't be rendered inline. Show the alt text
    // (or title, or "(image)") wrapped in the OSC 8 hyperlink so
    // the src URL stays clickable. A magenta camera marker makes it
    // obvious this is a missing/unrendered image. (U+1F4F7 instead
    // of U+1F5BC "FRAME WITH PICTURE" because 1F5BC is classified
    // Narrow in EastAsianWidth.txt — visibleWidth would undercount
    // it as 1 column and wrapping would fire one column too late.)
    // Skip the OSC 8 wrapper when src is a `data:` URI — those
    // payloads are megabytes of base64 and would exceed typical
    // terminal OSC parameter limits (64KB–1MB), causing rendering
    // artifacts, hangs, or garbage output.
    // Also skip when we're inside an enclosing link span
    // (`[![alt](img)](url)`) — emitting our own OSC 8 would overwrite
    // the outer link destination for subsequent text on that line.
    let linkOk: boolean = this.theme.colors && this.theme.hyperlinks && hasSrc && this.link === null;
    if (linkOk) {
      if (src === null) unreachable();
      linkOk = !startsWithText(src, "data:");
    }
    if (linkOk) {
      this.writeRawNoColor(letters("\u001b]8;;"));
      if (src === null) unreachable();
      this.writeRawNoColor(src);
      this.writeRawNoColor(letters("\u001b\\"));
    }
    const imgMarker = this.theme.colors ? letters("\xf0\x9f\x93\xb7 ") : letters("[img] ");
    this.writeStyled(ANSI_B_MAGENTA, imgMarker);
    // Route alt/title through writeContent so word-wrap applies and
    // any hard breaks (`\n` captured from .br events) get a proper
    // writeIndent() afterwards — otherwise long alts overflow and
    // continuation lines inside blockquotes lose the `│ ` prefix.
    if (alt.length !== 0) {
      this.writeContent(alt.bytes());
    } else if (title !== null) {
      if (title.length !== 0) this.writeContent(title);
      else this.writeContent(letters("(image)"));
    } else {
      this.writeContent(letters("(image)"));
    }
    this.writeStyled(ANSI_B_RESET, NOTHING);
    this.reapplyStyles();
    if (linkOk) this.writeRawNoColor(letters("\u001b]8;;\u001b\\"));
    this.imageDepth = savedDepth;
    this.imageAlt.become(alt);
    this.imageSrc = src;
    this.imageTitle = title;
  }

  /**
   * Emit a Kitty Graphics Protocol transmit-and-display sequence for
   * the absolute file `path`. Uses `t=f` (transmission medium = regular
   * file by path) so the terminal reads the file directly. Terminals
   * that don't understand the APC sequence silently drop it.
   */
  emitKittyImageFile(this: Pinned<AnsiRenderer>, path: Bytes): void {
    // Base64-encode the file path (Kitty expects the payload to be b64).
    const encodedLen = encodeLen(path);
    const encoded = pinned(Buf.filled(encodedLen, 0));
    encode(encoded.bytes(), path);
    this.writeRawNoColor(letters("\u001b_Ga=T,t=f,f=100,q=2;"));
    this.writeRawNoColor(encoded.bytes());
    this.writeRawNoColor(letters("\u001b\\"));
    this.writeRaw(letters("\n"));
    this.col = 0;
    this.lastWasNewline = true;
    // Re-emit the active block indent so text that follows the image
    // inside a blockquote / list item keeps its `│ ` / hanging prefix.
    this.writeIndent();
  }

  /**
   * Emit a Kitty Graphics Protocol transmit-and-display sequence with
   * the PNG bytes encoded directly in the APC payload via `t=d`. The
   * `base64Payload` is already the base64 body of a `data:image/png`
   * URL, so we forward it as-is — no temp file, no re-encoding.
   */
  emitKittyImageDirect(this: Pinned<AnsiRenderer>, base64Payload: Bytes): void {
    this.writeRawNoColor(letters("\u001b_Ga=T,t=d,f=100,q=2;"));
    this.writeRawNoColor(base64Payload);
    this.writeRawNoColor(letters("\u001b\\"));
    this.writeRaw(letters("\n"));
    this.col = 0;
    this.lastWasNewline = true;
    this.writeIndent();
  }

  rendererImplEnterBlock(this: Pinned<AnsiRenderer>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    "use inline";
    this.enterBlock(blockType, data, flags);
    return true;
  }

  rendererImplLeaveBlock(this: Pinned<AnsiRenderer>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    "use inline";
    this.leaveBlock(blockType, data);
    return true;
  }

  rendererImplEnterSpan(this: Pinned<AnsiRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    "use inline";
    this.enterSpan(spanType, detail);
    return true;
  }

  leaveSpanType(this: Pinned<AnsiRenderer>, spanType: SpanType): true | ThrownParserParserError {
    "use inline";
    this.leaveSpan(spanType);
    return true;
  }

  rendererImplText(this: Pinned<AnsiRenderer>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    "use inline";
    this.text(textType, content);
    return true;
  }
}

class SoftBreak implements Value {
  constructor(
    /** Index of the space in `out`. */
    readonly at: usize,
    /** `col` after the space. */
    readonly col: u32,
    /** The styles that were open at the space. */
    readonly spanFlags: u32,
    readonly inLink: boolean,
  ) {}
}

class OpenLink implements Value {
  constructor(
    /** Enclosing link spans including this one (brackets can nest in markdown parsers). */
    readonly depth: u32,
    /** The href to emit in OSC 8. */
    readonly href: Bytes,
  ) {}

  withDepth(value: u32): OpenLink {
    "use inline";
    return new OpenLink(value, this.href);
  }
}

class BlockContext implements Value {
  constructor(
    readonly kind: BlockKind,
    /** ordered-list start number or ul marker char */
    readonly data: u32,
    /** 0-based index of the current child (for numbered lists) */
    readonly index: u32,
    /** Indent (in characters) added by this block. */
    readonly indent: u32,
  ) {}

  withIndex(value: u32): BlockContext {
    "use inline";
    return new BlockContext(this.kind, this.data, /* index */ value, this.indent);
  }

  withIndent(value: u32): BlockContext {
    "use inline";
    return new BlockContext(this.kind, this.data, this.index, /* indent */ value);
  }
}

const enum BlockKind {
  Quote,
  Ul,
  Ol,
  Li,
}

class TableCell implements Value {
  constructor(
    readonly content: Bytes,
    readonly alignment: Align,
  ) {}
}

class TableRow implements Value {
  constructor(
    readonly cells: Lasting<TableCell[]>,
    readonly isHeader: boolean,
  ) {}
}

const SPAN_EM: u32 = 1 << 0;
const SPAN_STRONG: u32 = 1 << 1;
const SPAN_DEL: u32 = 1 << 2;
const SPAN_U: u32 = 1 << 3;
const SPAN_CODE: u32 = 1 << 4;

/**
 * Upper bound on the visible indentation (blockquote bars + list indent)
 * emitted at the start of each rendered line. Nesting deeper than this is
 * unreadable on any terminal, and without a cap every line's prefix grows
 * with the nesting depth — a document of pathologically nested lists or
 * quotes (e.g. `- - - - …` repeated thousands of times) would otherwise
 * produce output quadratic in the input size.
 */
const MAX_INDENT_COLS: u32 = 128;

class InlineStyle implements Value {
  constructor(
    readonly flag: u32,
    readonly on: Bytes,
    readonly off: Bytes,
  ) {}

  static of(spanType: SpanType): InlineStyle | null {
    switch (spanType) {
      case SpanType.Em:
        return new InlineStyle(SPAN_EM, ANSI_B_ITALIC, letters("\u001b[23m"));
      case SpanType.Strong:
        return new InlineStyle(SPAN_STRONG, ANSI_B_BOLD, letters("\u001b[22m"));
      case SpanType.U:
        return new InlineStyle(SPAN_U, ANSI_B_UNDERLINE, letters("\u001b[24m"));
      case SpanType.Del:
        return new InlineStyle(SPAN_DEL, ANSI_B_STRIKETHROUGH, letters("\u001b[29m"));
      default:
        return null;
    }
  }
}

const COLORFGBG_LIGHT_Z: Bytes = zStrFromSliceWithNul(letters("COLORFGBG\u0000"));

/**
 * ANSI state active at a given byte offset inside a cell's buffer.
 * Tracked so a cell that wraps mid-span can re-emit the same opens
 * on the continuation segment AND close any open OSC 8 link before
 * the border character — `\x1b[0m` doesn't terminate OSC 8.
 */
class CellAnsiState implements Value {
  constructor(
    public flags: u8,
    public fg: Bytes | null,
    public bg: Bytes | null,
    public link: Bytes | null,
  ) {}

  moved(): CellAnsiState {
    return new CellAnsiState(this.flags, this.fg, this.bg, this.link);
  }

  become(this: Pinned<CellAnsiState>, other: CellAnsiState): void {
    this.flags = other.flags;
    this.fg = other.fg;
    this.bg = other.bg;
    this.link = other.link;
  }

  copy(): CellAnsiState {
    return new CellAnsiState(this.flags, this.fg, this.bg, this.link);
  }

  static default(): CellAnsiState {
    return new CellAnsiState(/* flags */ 0, /* fg */ null, /* bg */ null, /* link */ null);
  }

  hasAny(this: Pinned<CellAnsiState>): boolean {
    "use inline";
    return this.flags !== 0 || this.fg !== null || this.bg !== null || this.link !== null;
  }

  emitOpens(this: Pinned<CellAnsiState>, out: Pinned<OutputBuffer>): void {
    if ((this.flags & CELL_BOLD) !== 0) out.write(letters("\u001b[1m"));
    if ((this.flags & CELL_DIM) !== 0) out.write(letters("\u001b[2m"));
    if ((this.flags & CELL_ITALIC) !== 0) out.write(letters("\u001b[3m"));
    if ((this.flags & CELL_UNDERLINE) !== 0) out.write(letters("\u001b[4m"));
    if ((this.flags & CELL_STRIKE) !== 0) out.write(letters("\u001b[9m"));
    const f = this.fg;
    if (f !== null) out.write(f);
    const b = this.bg;
    if (b !== null) out.write(b);
    const l = this.link;
    if (l !== null) out.write(l);
  }

  emitCloses(this: Pinned<CellAnsiState>, out: Pinned<OutputBuffer>): void {
    if (this.hasAny()) out.write(letters("\u001b[0m"));
    if (this.link !== null) out.write(letters("\u001b]8;;\u001b\\"));
  }

  /**
   * Walk `bytes` forward, updating `self` to reflect any SGR and
   * OSC 8 toggles encountered. Unrecognized escapes are skipped.
   */
  scan(this: Pinned<CellAnsiState>, bytes: Bytes): void {
    let i: usize = 0;
    while (i < bytes.length) {
      if (bytes[i] !== 27) {
        i++;
        continue;
      }
      if (i + 1 >= bytes.length) return;
      if (bytes[i + 1] === ch("[")) {
        // CSI ... m (SGR). Scan until final byte.
        // ECMA-48 final bytes are 0x40–0x7E; the parameter
        // separator ';' is 0x3B and is already excluded by
        // the range check.
        let j: usize = i + 2;
        while (j < bytes.length) {
          const c = bytes[j];
          if (c >= 64 && c <= 126) break;
          j++;
        }
        if (j >= bytes.length) return;
        if (bytes[j] === ch("m")) {
          const seq = cut(bytes, i, j + 1);
          const params = cut(bytes, i + 2, j);
          this.applySgr(seq, params);
        }
        i = j + 1;
        continue;
      }
      if (bytes[i + 1] === ch("]")) {
        // OSC. Scan until ST (\x1b\\) or BEL (\x07).
        let j: usize = i + 2;
        while (j < bytes.length) {
          if (bytes[j] === 7) {
            j++;
            break;
          }
          if (bytes[j] === 27 && j + 1 < bytes.length && bytes[j + 1] === ch("\\")) {
            j += 2;
            break;
          }
          j++;
        }
        const seq = cut(bytes, i, j);
        if (seq.length >= 5 && startsWithText(seq, "\u001b]8;")) {
          // "\x1b]8;<params>;<URL>\x1b\\" — a close has an
          // empty URL component.
          // after "\x1b]8;"
          const body = cut(seq, 4);
          // Strip terminator off the end for URL extraction.
          const bodyEnd: usize =
            body.length >= 2 && body[body.length - 2] === 27 && body[body.length - 1] === ch("\\")
              ? body.length - 2
              : body.length >= 1 && body[body.length - 1] === 7
                ? body.length - 1
                : body.length;
          const bodyStripped = cut(body, 0, bodyEnd);
          const semi = immutableIndexOfChar(bodyStripped, ch(";"));
          if (semi !== null) {
            const url = cut(bodyStripped, semi + 1);
            if (url.length === 0) this.link = null as Bytes | null;
            else this.link = seq;
          }
        }
        i = j;
        continue;
      }
      i++;
    }
  }

  applySgr(this: Pinned<CellAnsiState>, seq: Bytes, params: Bytes): void {
    // Empty param ("\x1b[m") is equivalent to "\x1b[0m".
    if (params.length === 0) {
      this.flags = 0;
      this.fg = null as Bytes | null;
      this.bg = null as Bytes | null;
      return;
    }
    // Stateful parse: 38/48 consume 2 extra params for `5;N` or
    // 4 extra for `2;R;G;B`. Snapshot the whole seq for fg/bg
    // since we don't need to recompute it — just replay it.
    const iter = split(params, letters(";"));
    for (;;) {
      const p = iter.next();
      if (p === null) break;
      const n: u32 | null = orNull(() => parseInt<u32>(p, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
      if (n === null) continue;
      switch (n) {
        case 0:
          this.flags = 0;
          this.fg = null as Bytes | null;
          this.bg = null as Bytes | null;
          break;
        case 1:
          this.flags |= CELL_BOLD;
          break;
        case 2:
          this.flags |= CELL_DIM;
          break;
        case 3:
          this.flags |= CELL_ITALIC;
          break;
        case 4:
          this.flags |= CELL_UNDERLINE;
          break;
        case 9:
          this.flags |= CELL_STRIKE;
          break;
        case 22:
          // ECMA-48 §8.3.117: SGR 22 = "normal intensity" —
          // clears BOTH bold (SGR 1) and faint/dim (SGR 2).
          this.flags &= ~(CELL_BOLD | CELL_DIM) & 255;
          break;
        case 23:
          this.flags &= ~CELL_ITALIC & 255;
          break;
        case 24:
          this.flags &= ~CELL_UNDERLINE & 255;
          break;
        case 29:
          this.flags &= ~CELL_STRIKE & 255;
          break;
        case 30:
        case 31:
        case 32:
        case 33:
        case 34:
        case 35:
        case 36:
        case 37:
        case 90:
        case 91:
        case 92:
        case 93:
        case 94:
        case 95:
        case 96:
        case 97:
          this.fg = seq;
          break;
        case 38:
          this.fg = seq;
          // Consume remaining params since they're part of
          // the 38 encoding — don't misinterpret them as
          // standalone SGRs.
          while (iter.next() !== null) {}
          return;
        case 39:
          this.fg = null;
          break;
        case 40:
        case 41:
        case 42:
        case 43:
        case 44:
        case 45:
        case 46:
        case 47:
        case 100:
        case 101:
        case 102:
        case 103:
        case 104:
        case 105:
        case 106:
        case 107:
          this.bg = seq;
          break;
        case 48:
          this.bg = seq;
          while (iter.next() !== null) {}
          return;
        case 49:
          this.bg = null;
          break;
      }
    }
  }
}

const CELL_BOLD: u8 = 1 << 0;
const CELL_ITALIC: u8 = 1 << 1;
const CELL_UNDERLINE: u8 = 1 << 2;
const CELL_STRIKE: u8 = 1 << 3;
const CELL_DIM: u8 = 1 << 4;

/**
 * Find the last space byte in `bytes` that lies OUTSIDE any ANSI
 * escape sequence (CSI or OSC). The table wrapper uses this to pick
 * a word-break point without splitting an OSC 8 opener mid-URL —
 * `[text](<url with space>)` is valid CommonMark and produces an
 * OSC 8 href that literally contains a space byte, so a naive
 * byte scan would break the sequence in half and leave the
 * terminal stuck in persistent hyperlink mode.
 */
function lastWordBreakOutsideEscapes(bytes: Bytes): usize | null {
  let last: usize | null = null;
  let i: usize = 0;
  while (i < bytes.length) {
    const c = bytes[i];
    if (c === 27 && i + 1 < bytes.length) {
      const next = bytes[i + 1];
      if (next === ch("[")) {
        // CSI — skip to a final byte in 0x40–0x7E.
        i += 2;
        while (i < bytes.length) {
          if (bytes[i] >= 64 && bytes[i] <= 126) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (next === ch("]")) {
        // OSC — skip to ST (ESC \) or BEL.
        i += 2;
        while (i < bytes.length) {
          if (bytes[i] === 7) {
            i++;
            break;
          }
          if (bytes[i] === 27 && i + 1 < bytes.length && bytes[i + 1] === ch("\\")) {
            i += 2;
            break;
          }
          i++;
        }
        continue;
      }
      // Other ESC-<byte> two-byte sequences: skip the pair.
      i += 2;
      continue;
    }
    if (c === ch(" ")) last = i;
    i++;
  }
  return last;
}

class BoxChars implements Value {
  constructor(
    public h: Bytes,
    readonly v: Bytes,
    readonly tl: Bytes,
    readonly tr: Bytes,
    readonly bl: Bytes,
    readonly br: Bytes,
    readonly t: Bytes,
    readonly b: Bytes,
    readonly ml: Bytes,
    readonly mr: Bytes,
    readonly x: Bytes,
  ) {}
}

/** ANSI color for a given heading level. */
function headingColor(level: u8): Bytes {
  "use inline";
  switch (level) {
    case 1:
      return ANSI_B_MAGENTA;
    case 2:
      return ANSI_B_CYAN;
    case 3:
      return ANSI_B_YELLOW;
    case 4:
      return ANSI_B_GREEN;
    case 5:
      return ANSI_B_BLUE;
    default:
      return ANSI_B_WHITE;
  }
}

function codeSpanOpen(light: boolean): Bytes {
  "use inline";
  // Distinct inline-code look: soft background tint + yellow text.
  if (light) return letters("\u001b[48;5;254m\u001b[38;5;124m");
  return letters("\u001b[48;5;236m\u001b[38;5;215m");
}

/**
 * Visible printable width of a UTF-8 byte slice, excluding ANSI escape
 * sequences. Correctly handles multi-width graphemes (CJK, emoji).
 */
function visibleWidth(s: Bytes): usize {
  return widthOfUtf8(s);
}

/**
 * Byte index of the longest prefix of `s` whose visible width is <=
 * `maxCols`. ANSI escapes are zero-width and always included.
 */
function visibleIndexAt(s: Bytes, maxCols: usize): usize {
  return indexAtWidth(s, maxCols);
}

function sanitizeSourceText(bytes: Bytes, scratch: Pinned<Buf>): Bytes {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, bytes.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  if (!anyFrom(from, end, i => needsStrip(bytes, i))) return bytes;
  let i: usize = 0;
  while (i < bytes.length) {
    if (bytes[i] === 27) {
      i++;
      if (i < bytes.length && bytes[i] === ch("[")) {
        i++;
        while (i < bytes.length && (bytes[i] < 64 || bytes[i] > 126)) i++;
        if (i < bytes.length) i++;
      } else if (i < bytes.length && bytes[i] === ch("]")) {
        i++;
        while (i < bytes.length) {
          if (bytes[i] === 7) {
            i++;
            break;
          }
          if (bytes[i] === 27 && i + 1 < bytes.length && bytes[i + 1] === ch("\\")) {
            i += 2;
            break;
          }
          i++;
        }
      } else if (i < bytes.length) {
        i++;
      }
      continue;
    }
    if (isUtf8C1(bytes, i)) {
      i += 2;
      continue;
    }
    if (isDisallowed(bytes[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < bytes.length && !needsStrip(bytes, i)) i++;
    scratch.add(cut(bytes, start, i));
  }
  return scratch.bytes();
}

function isDisallowed(c: u8): boolean {
  "use inline";
  return (c < 32 && c !== 10 && c !== 9) || c === 127;
}

function isUtf8C1(bytes: Bytes, i: usize): boolean {
  "use inline";
  if (!(bytes[i] === 194 && i + 1 < bytes.length)) return false;
  const c = bytes[i + 1];
  return c >= 128 && c <= 159;
}

function needsStrip(bytes: Bytes, i: usize): boolean {
  return isDisallowed(bytes[i]) || isUtf8C1(bytes, i);
}

function isJsLang(lang: Bytes): boolean {
  "use inline";
  for (const n of NAMES) if (isSameInAnyCase(lang, n, true)) return true;
  return false;
}

const NAMES: Lasting<Bytes[]> = [
  letters("js"),
  letters("javascript"),
  letters("jsx"),
  letters("mjs"),
  letters("cjs"),
  letters("ts"),
  letters("typescript"),
  letters("tsx"),
  letters("mts"),
  letters("cts"),
];

function extractLanguage(srcText: Bytes, infoBeg: u32): Bytes {
  let langEnd: u32 = infoBeg;
  while (langEnd < srcText.length) {
    const c = srcText[langEnd];
    if (c === ch(" ") || c === 9 || c === 10 || c === 13) break;
    langEnd = (langEnd + 1) >>> 0;
  }
  if (langEnd > infoBeg) return cut(srcText, infoBeg, langEnd);
  return NOTHING;
}

/**
 * Build the final href string with autolink prefixes (mailto:, http://).
 * Caller owns the returned memory.
 */
function resolveHref(detail: Pinned<SpanDetail>): Bytes {
  const buf = pinned(new Buf());
  if (detail.autolinkEmail) buf.addShort(0x3a6f746c69616dn, 7);
  if (detail.autolinkWww) buf.addShort(0x2f2f3a70747468n, 7);
  const scratch = pinned(new Buf());
  buf.add(sanitizeSourceText(detail.href, scratch));
  return buf.bytes();
}

/**
 * Detect whether the terminal background is light from the environment alone (`COLORFGBG`, set by rxvt, xterm,
 * Konsole, iTerm2 in some modes); dark otherwise. Never touches the tty, so it is safe from any context.
 */
export function detectLightBackground(): boolean {
  return colorfgbgLight() ?? false;
}

/**
 * Like `detectLightBackground`, but when the environment says nothing and we own the tty, asks the terminal
 * (OSC 11). Reads a reply from stdin, so only for commands that are the interactive foreground, never from a
 * JS-visible API. The answer is cached.
 */
export function detectLightBackgroundProbing(): boolean {
  makeOnce(CACHED, 0, () => {
    const light = colorfgbgLight();
    return light ?? (luminanceOfBackground() ?? 0) > 0.5;
  });
  catchUp();
  return CACHED[0]!;
}

const CACHED: Lasting<(boolean | null)[]> = only<boolean | null>(null);

function colorfgbgLight(): boolean | null {
  const value = getenvZ(COLORFGBG_LIGHT_Z);
  if (value !== null) {
    // Format: "fg;bg" or "fg;default;bg" — only 7 (white) and 15
    // (bright white) are light terminal backgrounds. Bright colors
    // 9-14 are high-intensity foreground codes, not light backgrounds.
    let last = NOTHING;
    const iterator = split(value, letters(";"));
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) last = part;
    if (last.length !== 0) {
      let bg: u8 | null;
      try {
        bg = parseInt_U8(last, 10);
      } catch (e) {
        if (!(e instanceof ThrownParseIntError)) throw e;
        bg = null;
      }
      if (bg === null) return null;
      return bg === 7 || bg === 15;
    }
  }
  return null;
}

/**
 * Detect whether the current terminal likely supports the Kitty
 * Graphics Protocol. Checked heuristics:
 *   - `KITTY_WINDOW_ID` set (native Kitty)
 *   - `TERM` contains "kitty"
 *   - `TERM_PROGRAM=WezTerm` or `ghostty` (compatible terminals)
 *   - `TERM_PROGRAM=ghostty`
 */
export function detectKittyGraphics(): boolean {
  // TERM=dumb is the standard opt-out for any ESC handling — bail
  // before any env match or probe runs.
  const term = getenvZ(zStrFromSliceWithNul(letters("TERM\u0000")));
  if (term !== null) {
    if (isSameInAnyCase(term, letters("dumb"), true)) return false;
  }
  // Fast path: env vars set by known-compatible terminals.
  if (getenvZ(zStrFromSliceWithNul(letters("KITTY_WINDOW_ID\u0000"))) !== null) return true;
  if (getenvZ(zStrFromSliceWithNul(letters("GHOSTTY_RESOURCES_DIR\u0000"))) !== null) return true;
  const term2 = getenvZ(zStrFromSliceWithNul(letters("TERM\u0000")));
  if (term2 !== null) {
    if (indexOf(term2, letters("kitty")) !== null) return true;
    if (indexOf(term2, letters("ghostty")) !== null) return true;
  }
  const tp = getenvZ(zStrFromSliceWithNul(letters("TERM_PROGRAM\u0000")));
  if (tp !== null) {
    if (isSameInAnyCase(tp, letters("wezterm"), true)) return true;
    if (isSameInAnyCase(tp, letters("ghostty"), true)) return true;
  }
  // Runtime probe: send a Kitty query to the terminal and wait for a
  // response. Compatible terminals reply within a few ms; others stay
  // silent because they ignore the APC sequence entirely.
  return showsPictures();
}

/**
 * Resolve an image `src` from markdown to an absolute file path on
 * disk if it refers to a local file, otherwise return null. Handles
 * `file://` URIs and relative paths. Relative paths resolve against
 * `baseDir` when non-null (typically the markdown file's directory),
 * falling back to the process cwd. The returned slice is owned by the
 * caller.
 */
function resolveLocalImagePath(src: Bytes, baseDir: Bytes | null): Bytes | null {
  // Reject remote schemes. A renderer-level prefetch pass can feed
  // http(s) URLs into the renderer via a lookup table as local paths.
  // data: URIs are handled separately in emitImage via direct Kitty
  // transmission (t=d) to avoid creating temp files.
  if (startsWithText(src, "http://") || startsWithText(src, "https://") || startsWithText(src, "data:")) return null;
  // Strip file:// prefix + optional `localhost` authority, then
  // percent-decode. RFC 8089 allows `file://localhost/path`
  // (equivalent to `file:///path`) and real-world file URLs
  // contain %XX escapes for spaces and other reserved chars.
  let path = src;
  if (startsWithText(src, "file://")) {
    path = cut(src, 7);
    // Drop `localhost` authority — RFC 8089 treats it as identity.
    if (startsWithText(path, "localhost/")) path = cut(path, 9);
    else if (isText(path, "localhost")) return null;
  }
  // Percent-decode the path so file:///foo/bar%20baz works.
  const path2 = fromPortable(path);
  const result: Bytes | null = orNull(() => percentEncodingDecodeAlloc(cowDeref_U8s(path2)), ThrownDecodeError);
  if (result === null) return null;
  const decoded = result;
  // Resolve against the markdown file's directory, or cwd when the caller gave no source path.
  const cwdBuf = pinned(pathBufferPoolGet());
  try {
    let base: Bytes;
    if (baseDir !== null) {
      base = baseDir;
    } else {
      const result = caught(() => getcwd(cwdBuf.buf), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const len = result as usize;
        base = cut(cwdBuf.buf, 0, len);
      } else {
        return null;
      }
    }
    const abs = pinned(GenericPath.resolve([base, decoded]));
    abs.copyTrailingSepFrom(decoded);
    const absZ = abs.asSlice();
    // Stat instead of plain exists() so a directory like `./assets/` gets
    // rejected. bun.sys.exists wraps access(path, F_OK) which returns true
    // for any entry, including directories — and emitKittyImageFile sets
    // q=2 so the terminal silently drops directory paths without falling
    // through to alt text.
    const result = caught(() => stat(absZ), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const s = pinned(result.copy());
      if (!ISREG(s.stMode)) return null;
    } else {
      return null;
    }
    return kept(absZ);
  } finally {
    cwdBuf.drop();
  }
}

/**
 * Extract the base64 body of a `data:image/png;base64,...` URI. Returns
 * a slice into `src` (no allocation) that's the direct payload Kitty
 * can consume via `t=d,f=100`. Non-PNG data URIs return null because
 * Kitty's format codes (`f=100` PNG, `f=24` RGB, `f=32` RGBA) don't
 * cover JPEG/GIF/WebP binary input.
 */
function extractPngDataUrlBase64(src: Bytes): Bytes | null {
  if (!startsWithText(src, "data:")) return null;
  const comma = immutableIndexOfChar(src, ch(","));
  if (comma === null) return null;
  const header = cut(src, 0, comma);
  const payload = cut(src, comma + 1);
  if (!endsWithText(header, ";base64")) return null;
  // Only PNG is losslessly transmittable via t=d,f=100.
  if (indexOf(header, letters("image/png")) === null) return null;
  return payload;
}

/** Render markdown text to ANSI. Caller owns the returned bytes. */
export function renderToAnsi(text: Bytes, options: Pinned<Options>, theme: Pinned<Theme>): Bytes | null | ThrownParserParserError {
  // `AnsiRenderer.init` reserves output space proportional to the input, so
  // an input the parser cannot address has to be rejected before it is
  // allocated for, not only when `Parser.init` sees it.
  const result = inputSize(text);
  if (result instanceof ThrownParserParserError) return result;
  const renderer = pinned(AnsiRenderer.init(text, theme));
  const render = renderWithRenderer(text, options, renderer.renderer());
  if (!!(render instanceof ThrownParserParserError)) {
    if (render instanceof ThrownParserParserError && render.error === ParserError.JSError) return null;
    if (!(render instanceof ThrownParserParserError)) unreachable();
    return new ThrownParserParserError(render.error);
  }
  if (renderer.out.oom) return new ThrownParserParserError(ParserError.OutOfMemory);
  return renderer.out.list.taken().bytes();
}
