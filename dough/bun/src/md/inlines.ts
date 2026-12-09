"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, wrappingAdd, wrappingSub } from "../../rust/core.ts";
import { either } from "../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, partitionPoint, pinned, reversePart } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, copyOver, letters, load16, load32, store16, store32, u64 } from "dough";
import { indexOfCharPos } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import type { StringSet } from "../collections/array-hash-map.ts";
import { type AutolinksAutolink, findPermissiveAutolink, isEmphBoundaryResolved } from "./autolinks.ts";
import {
  decodeUtf8,
  decodeUtf8Backward,
  findEntity,
  helpersIsAsciiPunctuation,
  isAlpha,
  isAlphaNum,
  isBlankOrNewline,
  isUnicodePunctuation,
  isUnicodeWhitespace,
  trimBlankEnd,
} from "./helpers.ts";
import {
  type Autolink,
  type Bracket,
  type BracketMatches,
  LabelLeave,
  parserComputeBracketMatches,
  parserFindAutolink,
  parserFootnoteReferenceEnd,
  parserMatchWikiLink,
  parserProcessLink,
  parserProcessWikiLink,
  parserRenderAutolink,
  parserRenderFootnoteReference,
} from "./links.ts";
import { type BlockHeader, MARK_DELIMITER, MARK_EXTENSION, MARK_HIDES, ParserError, ThrownParserParserError } from "./parser.ts";
import type { RefDef } from "./ref-defs.ts";
import {
  type Align,
  type Container,
  type ContainerEnds,
  type Extensions,
  type Flags,
  Reference,
  type Renderer,
  SpanDetail,
  SpanStart,
  SpanType,
  TextType,
  type VerbatimLine,
} from "./types.ts";
import type { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { isSafeToRecurse } from "../model/core/util.ts";

class ToCloseNumOfEmphDelim extends Ptr<u8> {
  constructor(private readonly it: Pinned<EmphDelim>) {
    super();
  }

  get(): u8 {
    return this.it.closeNum;
  }

  set(x: u8): void {
    this.it.closeNum = x;
  }
}

class ToOpenNumOfEmphDelim extends Ptr<u8> {
  constructor(private readonly it: Pinned<EmphDelim>) {
    super();
  }

  get(): u8 {
    return this.it.openNum;
  }

  set(x: u8): void {
    this.it.openNum = x;
  }
}

function filled18Usize(x: usize): Lasting<usize[]> {
  "use inline";
  return pinned(new Room18Usize(new Array<usize>(18).fill(x))).all;
}

function put6(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store16(to, at + 4, load16(from, 4));
  store32(to, at + 0, load32(from, 0));
}

/** Emphasis delimiter entry for CommonMark emphasis algorithm. */
const MAX_EMPH_MATCHES: usize = 6;

/**
 * Snapshot of an enclosing slice's walk state while one of its link/image/
 * wikilink labels is rendered. `base..end` locate the enclosing slice
 * within the block's inline content; `i`/`textStart`/`delimCursor` are
 * local to that slice. See `processInlineContent`.
 */
export class LabelFrame implements Value {
  constructor(
    public base: usize,
    public end: usize,
    public i: usize,
    public textStart: usize,
    readonly resolved: Inline<Pinned<Records<EmphDelim>>>,
    public delimCursor: usize,
    public leave: LabelLeave,
    /** Where what closes the label is in the block's inline content: `](href)`. */
    public close: [usize, usize],
  ) {}

  moved(): LabelFrame {
    return new LabelFrame(this.base, this.end, this.i, this.textStart, this.resolved.moved(), this.delimCursor, this.leave, this.close);
  }

  become(this: Pinned<LabelFrame>, other: LabelFrame): void {
    this.base = other.base;
    this.end = other.end;
    this.i = other.i;
    this.textStart = other.textStart;
    this.resolved.become(other.resolved);
    this.delimCursor = other.delimCursor;
    this.leave = other.leave;
    this.close = other.close;
  }
}

/** What hides the markers in it: they stand for themselves. */
export class Hidden implements Value {
  constructor(
    readonly beg: usize,
    readonly end: usize,
    readonly kind: HiddenKind,
  ) {}
}

const enum HiddenKindTag {
  /** A code span between two runs of so many backticks. */
  Code,
  /** Backticks that nothing closes. */
  Backticks,
  Html,
  Autolink,
  FootnoteReference,
  /** See `Extensions.span`. */
  Extension,
}
type HiddenKind =
  | { readonly kind: HiddenKindTag.Code; readonly ticks: usize }
  | { readonly kind: HiddenKindTag.Backticks }
  | { readonly kind: HiddenKindTag.Html }
  | { readonly kind: HiddenKindTag.Autolink; readonly isEmail: boolean }
  | { readonly kind: HiddenKindTag.FootnoteReference }
  | { readonly kind: HiddenKindTag.Extension; readonly tag: u32 };

/** Parser context holding all state during parsing. */
export class Parser implements Value {
  constructor(
    readonly text: Bytes,
    readonly size: u32,
    readonly hasCarriageReturn: boolean,
    readonly flags: Pinned<Flags>,
    readonly renderer: Inline<Pinned<Renderer>>,
    public imageNestingLevel: u32,
    public linkNestingLevel: u32,
    readonly codeIndentOffset: u32,
    readonly markCharMap: Inline<Bytes, 256>,
    readonly marks: Inline<Pinned<Vec<u32>>>,
    public marksSeen: u8,
    readonly hidden: Inline<Pinned<Vec<Hidden>>>,
    public inlineSerial: u32,
    readonly containers: Inline<Pinned<Records<Container>>>,
    readonly blocks: Inline<Pinned<Vec<BlockHeader>>>,
    readonly blockLines: Inline<Pinned<Vec<VerbatimLine>>>,
    readonly buffer: Inline<Pinned<Buf>>,
    readonly emphDelims: Inline<Pinned<Records<EmphDelim>>>,
    readonly prevCandidate: Inline<Pinned<Vec<usize>>>,
    readonly bracketPairs: Inline<Pinned<Vec<Bracket>>>,
    readonly labelFrames: Inline<Pinned<Records<LabelFrame>>>,
    readonly htmlScanMemo: Inline<Pinned<HtmlScanMemo>>,
    public notHr: [u32, u32],
    public nContainers: u32,
    readonly directives: Inline<Pinned<Vec<u32>>>,
    readonly quotes: Inline<Pinned<Vec<u32>>>,
    readonly containerEnds: Inline<Pinned<VecDeque<ContainerEnds>>>,
    public currentBlock: BlockHeader | null,
    public currentBlockFirstLine: usize,
    public htmlBlockType: u8,
    public fenceIndent: u32,
    readonly tableAlignments: Inline<Lasting<Align[]>, 128>,
    readonly refDefs: Inline<Pinned<Vec<RefDef>>>,
    readonly refDefLabels: Inline<Pinned<StringSet>>,
    public lastLineHasListLooseningEffect: boolean,
    public lastListItemStartsWithTwoBlankLines: boolean,
    public lastHeaderOpensListItem: boolean,
    public lastLineIsOnlyATaskMark: boolean,
    public maxRefDefOutput: u64,
    readonly stackCheck: StackCheck,
    readonly track: boolean,
    readonly containerSources: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    public lineBeg: u32,
    public isDirectiveEnd: boolean,
    public extensions: Extensions | null,
    readonly inlineLines: Inline<Pinned<Vec<[u32, u32]>>>,
    public inlineLine: usize,
    readonly startsExtensionLeaf: Inline<Lasting<u64[]>, 4>,
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
    readonly footnoteLabels: Inline<Pinned<StringSet>>,
  ) {}

  /**
   * Merge all lines into buffer with \n between them (unmodified),
   * then process inlines on the merged text. Hard/soft breaks are detected
   * during inline processing when \n is encountered.
   */
  processLeafBlock(this: Pinned<Parser>, blockLines: Lasting<VerbatimLine[]>, trimTrailing: boolean): true | ThrownParserParserError {
    if (blockLines.length === 0) return true;
    this.inlineLines.length = 0;
    this.inlineLine = 0;
    // One line is not copied
    if (blockLines.length === 1) {
      const vline = blockLines[0];
      if (vline.beg <= vline.end && vline.end <= this.size) {
        if (this.track) this.inlineLines.push([0, vline.beg]);
        let line = cut(this.text, vline.beg, vline.end);
        if (trimTrailing) line = trimBlankEnd(line);
        return this.processInlineContent(line);
      }
    }
    this.buffer.length = 0;
    for (const vline of blockLines) {
      if (vline.beg > vline.end || vline.end > this.size) continue;
      if (this.buffer.length !== 0) this.buffer.push(10);
      if (this.track) this.inlineLines.push([this.buffer.length >>> 0, vline.beg]);
      this.buffer.add(cut(this.text, vline.beg, vline.end));
    }
    // For headings, trim trailing whitespace
    let mergedLen: usize = this.buffer.length;
    if (trimTrailing) {
      while (mergedLen > 0 && (this.buffer.room[mergedLen - 1] === ch(" ") || this.buffer.room[mergedLen - 1] === 9)) mergedLen--;
    }
    // take() the Vec out so process_inline_content gets a fresh
    // self.buffer to scribble on without aliasing. Verified: nothing
    // reachable from process_inline_content (label frames operate solely
    // on `content` subslices) touches `this.buffer`; its other users
    // (ref-def merging in blocks.rs/ref_defs.rs) run during the block
    // phase, never re-entrantly from here.
    const merged = pinned(this.buffer.taken());
    const ret = this.processInlineContent(cut(merged.room, 0, mergedLen));
    this.buffer.become(merged);
    if (ret instanceof ThrownParserParserError) return ret;
    return true;
  }

  processInlineContent(this: Pinned<Parser>, content: Bytes): true | ThrownParserParserError {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownParserParserError(ParserError.StackOverflow);
    // Failed HTML terminator searches recorded for another slice must not
    // leak into this one (the merged-line buffer is recycled across blocks,
    // so a stale entry could alias a new slice of the same length).
    // Label frames below are subslices of `content`, so the memo stays
    // valid for them via `offsetWithin`.
    this.htmlScanMemo.become(HTML_SCAN_MEMO_EMPTY.copy());
    this.inlineSerial = (this.inlineSerial + 1) >>> 0;
    // Fast path: no character has a special meaning
    this.findMarks(content);
    if (this.marks.length === 0) {
      if (content.length !== 0) {
        this.at(0, content.length);
        const result = this.emitText(TextType.Normal, content);
        if (result instanceof ThrownParserParserError) return result;
      }
      return true;
    }
    // Bracket-pair map for the whole slice: link processing looks up the
    // ']' matching a '[' here instead of rescanning the rest of the slice
    // for every opener. Label frames share this map (with their offset as
    // `base`) instead of rebuilding it per nesting level; a per-level
    // rebuild costs O(label) each and is quadratic on inputs like
    // `"![".repeat(n) + "](u)".repeat(n)`. The backing storage is
    // recycled via self.bracket_pairs.
    const bracketStorage = pinned(this.bracketPairs.taken());
    const brackets = parserComputeBracketMatches(this, content, bracketStorage);
    // A link/image/wikilink label is rendered as inline content of its
    // own: emphasis pairs within the label, and nested constructs inside
    // it are rendered recursively. That recursion is driven iteratively
    // with this frame stack so nesting depth is bounded by the heap, not
    // the native stack. Each frame snapshots the enclosing slice's walk
    // state plus the close action for the label being entered. The
    // backing vec is recycled through `Parser.labelFrames` so blocks
    // with links do not allocate a stack per block in steady state.
    const frames = pinned(this.labelFrames.taken());
    // Walk state for the current (innermost) slice. `base` is the
    // slice's offset within `content`, which `brackets` was built for
    // (`cur` is always `content[base..base + cur.len()]`).
    let cur = content;
    let base: usize = 0;
    // Phase 1: Collect and resolve emphasis delimiters
    const walk = pinned(Walk.default());
    this.collectEmphasisDelimiters(cur, brackets, base, walk, false);
    this.resolveEmphasisDelimiters();
    // Take the resolved delimiters (label frames reuse emph_delims)
    let resolved = pinned(this.emphDelims.taken());
    // Phase 2: Emit content using resolved emphasis info
    let i: usize = 0;
    let textStart: usize = 0;
    let delimCursor: usize = 0;
    for (;;) {
      while (i < cur.length) {
        const content = cur;
        // Fast path: characters without a special meaning, skip them
        const mark = this.nextMark(walk, base + i);
        if (mark >= base + content.length) break;
        i = mark - base;
        const c = content[i];
        // Newline from merged lines — check for hard break
        if (c === 10) {
          let emitEnd: usize = i;
          let isHard: boolean = false;
          if (emitEnd > textStart && content[emitEnd - 1] === ch("\\")) {
            emitEnd--;
            isHard = true;
          } else {
            let sp: usize = emitEnd;
            while (sp > textStart && content[sp - 1] === ch(" ")) sp--;
            if (emitEnd - sp >= 2) {
              // Also strip any trailing tabs/spaces before the space run
              const spaces = sp;
              while (sp > textStart && (content[sp - 1] === ch(" ") || content[sp - 1] === 9)) sp--;
              isHard = sp === spaces || !this.flags.micromark;
              if (isHard) emitEnd = sp;
            }
          }
          if (emitEnd > textStart) {
            this.at(base + textStart, base + emitEnd);
            const result = this.emitText(TextType.Normal, cut(content, textStart, emitEnd));
            if (result instanceof ThrownParserParserError) return result;
          }
          if (isHard) {
            this.at(base + emitEnd, base + i + 1);
            const result = this.emitText(TextType.Br, NOTHING);
            if (result instanceof ThrownParserParserError) return result;
          } else {
            this.at(base + i, base + i + 1);
            const result = this.emitText(TextType.Softbr, NOTHING);
            if (result instanceof ThrownParserParserError) return result;
          }
          i++;
          textStart = i;
          continue;
        }
        // Check for backslash escape
        if (c === ch("\\") && i + 1 < content.length && helpersIsAsciiPunctuation(content[i + 1])) {
          // The text that has not been emitted yet, up to `$end`.
          if (i > textStart) {
            this.at(base + textStart, base + i);
            const result = this.emitText(TextType.Normal, cut(content, textStart, i));
            if (result instanceof ThrownParserParserError) return result;
          }
          this.at(base + i, base + i + 2);
          i++;
          const result = this.emitText(TextType.Normal, cut(content, i, i + 1));
          if (result instanceof ThrownParserParserError) return result;
          i++;
          textStart = i;
          continue;
        }
        // Code spans, HTML tags, autolinks
        const hiddenOver = this.hiddenOver(walk, content, base, i);
        if (hiddenOver !== null) {
          const { beg, end } = hiddenOver;
          const kind = hiddenOver.kind;
          if (beg > textStart) {
            this.at(base + textStart, base + beg);
            const result = this.emitText(TextType.Normal, cut(content, textStart, beg));
            if (result instanceof ThrownParserParserError) return result;
          }
          switch (kind.kind) {
            case HiddenKindTag.Code: {
              const ticks = kind.ticks;
              this.at(base + beg, base + beg + ticks);
              const result = this.enterSpan(SpanType.Code);
              if (result instanceof ThrownParserParserError) return result;
              const whole = cut(content, beg + ticks, end - ticks);
              const codeContent = this.normalizeCodeSpanContent(whole);
              const codeBeg = base + beg + ticks + Math.trunc((whole.length - codeContent.length) / 2);
              this.at(codeBeg, codeBeg + codeContent.length);
              const emitText = this.emitText(TextType.Code, codeContent);
              if (emitText instanceof ThrownParserParserError) return emitText;
              this.at(base + end - ticks, base + end);
              const leaveSpan = this.leaveSpan(SpanType.Code);
              if (leaveSpan instanceof ThrownParserParserError) return leaveSpan;
              break;
            }
            case HiddenKindTag.Backticks: {
              this.at(base + beg, base + end);
              const result = this.emitText(TextType.Normal, cut(content, beg, end));
              if (result instanceof ThrownParserParserError) return result;
              break;
            }
            case HiddenKindTag.Html: {
              this.at(base + beg, base + end);
              const result = this.emitText(TextType.Html, cut(content, beg, end));
              if (result instanceof ThrownParserParserError) return result;
              break;
            }
            case HiddenKindTag.Autolink: {
              const isEmail = kind.isEmail;
              const result = parserRenderAutolink(this, cut(content, beg + 1, end - 1), isEmail, base + beg);
              if (result instanceof ThrownParserParserError) return result;
              break;
            }
            case HiddenKindTag.FootnoteReference: {
              const result = parserRenderFootnoteReference(this, cut(content, beg + 2, end - 1), base + beg);
              if (result instanceof ThrownParserParserError) return result;
              break;
            }
            case HiddenKindTag.Extension: {
              const tag = kind.tag;
              this.at(base + beg, base + end);
              const result = this.renderer.ptr.extensionSpan(tag, cut(content, beg, end));
              if (result instanceof ThrownParserParserError) return result;
              break;
            }
          }
          i = end;
          textStart = i;
          continue;
        }
        // It could only have hidden something.
        if ((this.markCharMap[c] & (~(MARK_HIDES | MARK_EXTENSION) & 255)) === 0) {
          i++;
          continue;
        }
        // Emphasis/strikethrough with * or _ or ~ — use resolved delimiters
        if (c === ch("*") || c === ch("_") || (c === ch("~") && this.flags.strikethrough)) {
          // Find the corresponding resolved delimiter
          while (delimCursor < resolved.length && resolved.room[delimCursor].pos < i) delimCursor++;
          if (delimCursor < resolved.length && resolved.room[delimCursor].pos === i) {
            if (i > textStart) {
              this.at(base + textStart, base + i);
              const result = this.emitText(TextType.Normal, cut(content, textStart, i));
              if (result instanceof ThrownParserParserError) return result;
            }
            const d = resolved.room[delimCursor];
            const runEnd = d.pos + d.count;
            // Where the next marker of the run is.
            let marker: usize = base + i;
            // Emit closing tags first (innermost to outermost)
            if (d.emphChar === ch("~")) {
              if (d.closeCount > 0) {
                this.at(marker, marker + d.closeCount);
                const result = this.leaveSpan(SpanType.Del);
                if (result instanceof ThrownParserParserError) return result;
                marker += d.closeCount;
              }
            } else if (d.more !== 0) {
              const sizes = pinned(allMatchSizes(resolved.all(), d, false));
              const ref = new Ref<usize>(marker);
              const result = this.emitEmphCloseTags(sizes.bytes(), ref);
              marker = ref.value;
              if (result instanceof ThrownParserParserError) return result;
            } else {
              const ref = new Ref<usize>(marker);
              const result = this.emitEmphCloseTags(cut(d.closeSizes, 0, d.closeNum), ref);
              marker = ref.value;
              if (result instanceof ThrownParserParserError) return result;
            }
            // Emit remaining delimiter chars as text
            const textChars = Math.max(d.count - (d.openCount + d.closeCount), 0);
            if (textChars > 0) {
              this.at(marker, marker + textChars);
              const result = this.emitText(TextType.Normal, cut(content, i, i + textChars));
              if (result instanceof ThrownParserParserError) return result;
              marker += textChars;
            }
            // Emit opening tags (outermost to innermost)
            if (d.emphChar === ch("~")) {
              if (d.openCount > 0) {
                this.at(marker, marker + d.openCount);
                const result = this.enterSpan(SpanType.Del);
                if (result instanceof ThrownParserParserError) return result;
              }
            } else if (d.more !== 0) {
              const sizes = pinned(allMatchSizes(resolved.all(), d, true));
              const ref = new Ref<usize>(marker);
              const result = this.emitEmphOpenTags(sizes.bytes(), ref);
              marker = ref.value;
              if (result instanceof ThrownParserParserError) return result;
            } else {
              const ref = new Ref<usize>(marker);
              const result = this.emitEmphOpenTags(cut(d.openSizes, 0, d.openNum), ref);
              marker = ref.value;
              if (result instanceof ThrownParserParserError) return result;
            }
            delimCursor++;
            i = runEnd;
            textStart = i;
            continue;
          }
          // No resolved delimiter found, just advance
          i++;
          continue;
        }
        // HTML entity
        if (c === ch("&")) {
          const endPos = this.findEntity(content, i);
          if (endPos !== null) {
            if (i > textStart) {
              this.at(base + textStart, base + i);
              const result = this.emitText(TextType.Normal, cut(content, textStart, i));
              if (result instanceof ThrownParserParserError) return result;
            }
            this.at(base + i, base + endPos);
            const result = this.emitText(TextType.Entity, cut(content, i, endPos));
            if (result instanceof ThrownParserParserError) return result;
            i = endPos;
            textStart = i;
            continue;
          }
        }
        // Wiki links: [[destination]] or [[destination|label]]
        if (c === ch("[") && this.flags.wikiLinks && i + 1 < content.length && content[i + 1] === ch("[")) {
          if (i > textStart) {
            this.at(base + textStart, base + i);
            const result = this.emitText(TextType.Normal, cut(content, textStart, i));
            if (result instanceof ThrownParserParserError) return result;
          }
          const parse = parserProcessWikiLink(this, content, i, base);
          if (parse instanceof ThrownParserParserError) return parse;
          if (parse !== null) {
            // Enter the label of a just-parsed link/image/wikilink: snapshot the
            // current walk state and restart the walk on the label slice.
            const end = base + cur.length;
            const { linkEnd: x2, linkEnd: x3 } = parse;
            const old = resolved;
            resolved = new Records<EmphDelim>();
            frames.push(
              new LabelFrame(
                /* base */ base,
                end,
                /* i */ x2,
                /* textStart */ x3,
                /* resolved */ old.moved(),
                delimCursor,
                parse.leave,
                /* close */ [base + parse.labelEnd, base + parse.linkEnd],
              ),
            );
            base += parse.labelStart;
            cur = cut(cur, parse.labelStart, parse.labelEnd);
            this.collectEmphasisDelimiters(cur, brackets, base, walk, true);
            this.resolveEmphasisDelimiters();
            resolved = pinned(this.emphDelims.taken());
            i = 0;
            textStart = 0;
            delimCursor = 0;
            continue;
          }
          // No wikilink matched: restore text_start so preceding text
          // isn't double-emitted by the next span branch.
          textStart = i;
        }
        // Links: [text](url) or [text][ref]
        if (c === ch("[")) {
          if (i > textStart) {
            this.at(base + textStart, base + i);
            const emitText = this.emitText(TextType.Normal, cut(content, textStart, i));
            if (emitText instanceof ThrownParserParserError) return emitText;
          }
          const parse = parserProcessLink(this, content, i, false, brackets, base);
          if (parse instanceof ThrownParserParserError) return parse;
          if (parse !== null) {
            const end = base + cur.length;
            const { linkEnd: x2, linkEnd: x3 } = parse;
            const old = resolved;
            resolved = new Records<EmphDelim>();
            frames.push(
              new LabelFrame(
                /* base */ base,
                end,
                /* i */ x2,
                /* textStart */ x3,
                /* resolved */ old.moved(),
                delimCursor,
                parse.leave,
                /* close */ [base + parse.labelEnd, base + parse.linkEnd],
              ),
            );
            base += parse.labelStart;
            cur = cut(cur, parse.labelStart, parse.labelEnd);
            this.collectEmphasisDelimiters(cur, brackets, base, walk, true);
            this.resolveEmphasisDelimiters();
            resolved = pinned(this.emphDelims.taken());
            i = 0;
            textStart = 0;
            delimCursor = 0;
          } else {
            this.at(base + i, base + i + 1);
            const emitText = this.emitText(TextType.Normal, letters("["));
            if (emitText instanceof ThrownParserParserError) return emitText;
            i++;
            textStart = i;
          }
          continue;
        }
        // Images: ![text](url)
        if (c === ch("!") && i + 1 < content.length && content[i + 1] === ch("[")) {
          if (i > textStart) {
            this.at(base + textStart, base + i);
            const emitText = this.emitText(TextType.Normal, cut(content, textStart, i));
            if (emitText instanceof ThrownParserParserError) return emitText;
          }
          const parse = parserProcessLink(this, content, i + 1, true, brackets, base);
          if (parse instanceof ThrownParserParserError) return parse;
          if (parse !== null) {
            const end = base + cur.length;
            const { linkEnd: x2, linkEnd: x3 } = parse;
            const old = resolved;
            resolved = new Records<EmphDelim>();
            frames.push(
              new LabelFrame(
                /* base */ base,
                end,
                /* i */ x2,
                /* textStart */ x3,
                /* resolved */ old.moved(),
                delimCursor,
                parse.leave,
                /* close */ [base + parse.labelEnd, base + parse.linkEnd],
              ),
            );
            base += parse.labelStart;
            cur = cut(cur, parse.labelStart, parse.labelEnd);
            this.collectEmphasisDelimiters(cur, brackets, base, walk, true);
            this.resolveEmphasisDelimiters();
            resolved = pinned(this.emphDelims.taken());
            i = 0;
            textStart = 0;
            delimCursor = 0;
          } else {
            this.at(base + i, base + i + 1);
            const emitText = this.emitText(TextType.Normal, letters("!"));
            if (emitText instanceof ThrownParserParserError) return emitText;
            i++;
            textStart = i;
          }
          continue;
        }
        // Note: Strikethrough (~) is handled above via the resolved delimiter system
        // Permissive autolinks: detect URL, email, and WWW autolinks
        // Suppress inside explicit links to avoid double-wrapping (md4c issue #152)
        if (
          this.linkNestingLevel === 0 &&
          ((c === ch(":") && this.flags.permissiveUrlAutolinks) ||
            (c === ch("@") && this.flags.permissiveEmailAutolinks) ||
            (c === ch(".") && this.flags.permissiveWwwAutolinks))
        ) {
          // First try with strict boundaries, then with relaxed (emphasis-aware)
          let al = findPermissiveAutolink(content, i, false);
          if (al === null) {
            al = findPermissiveAutolink(content, i, true);
            if (al !== null) {
              if (!isEmphBoundaryResolved(content, al, resolved.all())) al = null as AutolinksAutolink | null;
            }
          }
          if (al !== null) {
            if (al.beg > textStart) {
              this.at(base + textStart, base + al.beg);
              const emitText = this.emitText(TextType.Normal, cut(content, textStart, al.beg));
              if (emitText instanceof ThrownParserParserError) return emitText;
            }
            // Determine URL prefix and render through the renderer
            const linkText = cut(content, al.beg, al.end);
            this.at(base + al.beg, base + al.beg);
            const enterSpan = this.renderer.enterSpan(
              SpanType.A,
              new SpanDetail(
                /* href */ linkText,
                /* title */ NOTHING,
                /* autolink */ false,
                /* autolinkEmail */ c === ch("@"),
                /* permissiveAutolink */ true,
                /* autolinkWww */ c === ch("."),
                Reference.None,
              ),
            );
            if (enterSpan instanceof ThrownParserParserError) return enterSpan;
            this.at(base + al.beg, base + al.end);
            const emitText = this.emitText(TextType.Normal, linkText);
            if (emitText instanceof ThrownParserParserError) return emitText;
            this.at(base + al.end, base + al.end);
            const leaveSpan = this.renderer.leaveSpan(SpanType.A);
            if (leaveSpan instanceof ThrownParserParserError) return leaveSpan;
            i = al.end;
            textStart = i;
            continue;
          }
        }
        // Null character
        if (c === 0) {
          if (i > textStart) {
            this.at(base + textStart, base + i);
            const emitText = this.emitText(TextType.Normal, cut(content, textStart, i));
            if (emitText instanceof ThrownParserParserError) return emitText;
          }
          this.at(base + i, base + i + 1);
          const emitText = this.emitText(TextType.NullChar, NOTHING);
          if (emitText instanceof ThrownParserParserError) return emitText;
          i++;
          textStart = i;
          continue;
        }
        i++;
      }
      // Current slice fully walked: flush its trailing text, then
      // either close the finished label and resume its enclosing
      // slice, or, for the outermost slice, finish.
      if (textStart < cur.length) {
        this.at(base + textStart, base + cur.length);
        const emitText = this.emitText(TextType.Normal, cut(cur, textStart));
        if (emitText instanceof ThrownParserParserError) return emitText;
      }
      const frame: Pinned<LabelFrame> | null = frames.length > 0 ? frames.pop() : null;
      if (frame !== null) {
        this.at(frame.close[0], frame.close[1]);
        switch (frame.leave) {
          case LabelLeave.AltText:
            break;
          case LabelLeave.Image: {
            this.imageNestingLevel = (this.imageNestingLevel - 1) >>> 0;
            const leaveSpan = this.renderer.leaveSpan(SpanType.Img);
            if (leaveSpan instanceof ThrownParserParserError) return leaveSpan;
            break;
          }
          case LabelLeave.Link: {
            this.linkNestingLevel = (this.linkNestingLevel - 1) >>> 0;
            const leaveSpan = this.renderer.leaveSpan(SpanType.A);
            if (leaveSpan instanceof ThrownParserParserError) return leaveSpan;
            break;
          }
          default: {
            const leaveSpan = this.renderer.leaveSpan(SpanType.Wikilink);
            if (leaveSpan instanceof ThrownParserParserError) return leaveSpan;
            break;
          }
        }
        cur = cut(content, frame.base, frame.end);
        base = frame.base;
        i = frame.i;
        textStart = frame.textStart;
        // The storage of the label's delimiters is for the next label.
        const old = resolved;
        resolved = frame.resolved.moved();
        this.emphDelims.become(old);
        delimCursor = frame.delimCursor;
      } else {
        break;
      }
    }
    // Hand the frame storage back for reuse by the next block.
    this.labelFrames.become(frames);
    this.emphDelims.become(resolved);
    // Hand the bracket-map storage back for reuse by the next block.
    this.bracketPairs.become(brackets.pairs);
    return true;
  }

  enterSpan(this: Pinned<Parser>, spanType: SpanType): true | ThrownParserParserError {
    if (this.imageNestingLevel > 0) return true;
    return this.renderer.enterSpan(spanType, SpanDetail.default());
  }

  leaveSpan(this: Pinned<Parser>, spanType: SpanType): true | ThrownParserParserError {
    if (this.imageNestingLevel > 0) return true;
    return this.renderer.leaveSpan(spanType);
  }

  emitText(this: Pinned<Parser>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    "use inline";
    return this.renderer.text(textType, content);
  }

  /** Fills `marks` for `content`. */
  findMarks(this: Pinned<Parser>, content: Bytes): void {
    this.marks.length = 0;
    let seen: u8 = 0;
    for (let index = 0; index < content.length; index++) {
      const c = content[index];
      const meaning = this.markCharMap[c];
      if (meaning !== 0) {
        seen |= meaning;
        this.marks.push(index >>> 0);
      }
    }
    this.marksSeen = seen;
  }

  /**
   * Moves `walk` on to `pos` of the block's inline content. Returns where the
   * first marked byte is from there on, `usize::MAX` if there is none.
   */
  nextMark(this: Pinned<Parser>, walk: Pinned<Walk>, pos: usize): usize {
    // Also what `pos` is in the middle of: the scan has taken its start for
    // something else.
    walk.hidden = skipBefore(this.hidden.all(), walk.hidden, it => it.beg < pos);
    walk.mark = skipBefore(this.marks.all(), walk.mark, given => given < pos);
    const at = walk.mark;
    return at < this.marks.length ? this.marks.room[at] : USIZE_MAX;
  }

  /**
   * What hides the marked byte at `pos` of `content`, which starts at `base`
   * of the block's inline content. `walk` is at that byte.
   */
  hiddenOver(this: Pinned<Parser>, walk: Pinned<Walk>, content: Bytes, base: usize, pos: usize): Hidden | null {
    "use inline";
    const at = walk.hidden;
    if (at >= this.hidden.length) return null;
    const hidden = this.hidden.room[at];
    if (hidden.beg > base + pos || hidden.end > base + content.length) return null;
    if (hidden.beg < base) return null;
    return new Hidden(hidden.beg - base, hidden.end - base, hidden.kind);
  }

  /**
   * Tells a consumer that wants to know where `beg..end` of the block's
   * inline content is in the document.
   */
  at(this: Pinned<Parser>, beg: usize, end: usize): void {
    "use inline";
    if (this.track) this.tellInlineSource(beg, end);
  }

  tellInlineSource(this: Pinned<Parser>, beg: usize, end: usize): void {
    "use inline";
    const beg2 = this.inDocument(beg);
    const end2 = end === 0 ? this.inDocument(0) : (this.inDocument(end - 1) + 1) >>> 0;
    this.renderer.ptr.inlineSource(beg2, end2);
  }

  /** Where the byte at `index` of the block's inline content is in the document. */
  inDocument(this: Pinned<Parser>, index: usize): u32 {
    const lines = this.inlineLines;
    const isBefore = (line: [u32, u32]): boolean => line[0] <= index;
    // Most of the time it is behind what was asked about last.
    const at = this.inlineLine;
    const after: usize =
      at < lines.length && isBefore(lines.room[at])
        ? skipBefore(lines.all(), this.inlineLine + 1, isBefore)
        : partitionPoint(lines.room, 0, lines.length, isBefore);
    this.inlineLine = Math.max(after - 1, 0);
    const at2 = this.inlineLine;
    if (at2 < lines.length) {
      const lineBeg = lines.room[at2][0];
      const lineInDocument = lines.room[at2][1];
      return (lineInDocument + (((index >>> 0) - lineBeg) >>> 0)) >>> 0;
    }
    return 0;
  }

  /**
   * What the byte at `pos` of `content` is in that hides the markers in it.
   * It does not start before `from`. Only the scan that fills `hidden` asks.
   */
  hiddenAt(this: Pinned<Parser>, content: Bytes, pos: usize, from: usize, isAfterOpenBracket: boolean): Hidden | null {
    const c = content[pos];
    const meaning = this.markCharMap[c];
    if ((meaning & MARK_HIDES) === 0) return null;
    if ((meaning & MARK_EXTENSION) !== 0) {
      const extensions = this.extensions;
      if (extensions !== null) {
        const span = extensions.span(new SpanStart(content, pos, from, isAfterOpenBracket, this.inlineSerial));
        if (span !== null && from <= span.beg && span.beg <= pos && span.beg < span.end && span.end <= content.length) {
          return new Hidden(span.beg, span.end, { kind: HiddenKindTag.Extension, tag: span.tag });
        }
      }
    }
    let end: usize;
    let kind: HiddenKind;
    matched: {
      switch (c) {
        case ch("`"): {
          const ticks = countBackticks(content, pos);
          const close: usize | null = this.findCodeSpanEnd(content, pos + ticks, ticks);
          if (close !== null) {
            end = close + ticks;
            kind = { kind: HiddenKindTag.Code, ticks };
          } else {
            end = pos + ticks;
            kind = { kind: HiddenKindTag.Backticks };
          }
          break matched;
        }
        case ch("<"):
          if (!this.flags.noHtmlSpans) {
            const end2: usize | null = this.findHtmlTag(content, pos);
            if (end2 !== null) {
              end = end2;
              kind = { kind: HiddenKindTag.Html };
            } else {
              const autolink: Autolink | null = parserFindAutolink(this, content, pos);
              if (autolink === null) return null;
              const isEmail = autolink.isEmail;
              end = autolink.endPos;
              kind = { kind: HiddenKindTag.Autolink, isEmail };
            }
            break matched;
          }
          break;
        case ch("["):
          if (this.flags.footnotes) {
            const referenceEnd: usize | null = parserFootnoteReferenceEnd(this, content, pos);
            if (referenceEnd === null) return null;
            end = referenceEnd;
            kind = { kind: HiddenKindTag.FootnoteReference };
            break matched;
          }
          break;
      }
      return null;
    }
    return new Hidden(pos, end, kind);
  }

  /**
   * Emit emphasis opening tags (outermost to innermost). `marker`: where
   * the first of their markers is. It is moved behind the last.
   */
  emitEmphOpenTags(this: Pinned<Parser>, sizes: Bytes, marker: Ref<usize>): true | ThrownParserParserError {
    // First match = innermost, so emit in reverse (outermost first in HTML)
    for (let i = sizes.length - 1; i >= 0; i--) {
      const size = sizes[i];
      this.at(marker.value, marker.value + size);
      marker.value += size;
      if (size === 2) {
        const result = this.enterSpan(SpanType.Strong);
        if (result instanceof ThrownParserParserError) {
          return result;
        }
      } else {
        const result = this.enterSpan(SpanType.Em);
        if (result instanceof ThrownParserParserError) return result;
      }
    }
    return true;
  }

  /**
   * Emit emphasis closing tags (innermost to outermost).
   * First entry in sizes was matched first (innermost), emit in forward order.
   */
  emitEmphCloseTags(this: Pinned<Parser>, sizes: Bytes, marker: Ref<usize>): true | ThrownParserParserError {
    for (const size of sizes) {
      this.at(marker.value, marker.value + size);
      marker.value += size;
      if (size === 2) {
        const result = this.leaveSpan(SpanType.Strong);
        if (result instanceof ThrownParserParserError) {
          return result;
        }
      } else {
        const result = this.leaveSpan(SpanType.Em);
        if (result instanceof ThrownParserParserError) return result;
      }
    }
    return true;
  }

  /**
   * Find the matching closing backtick run. Returns end position of content (before closing ticks),
   * or null if no matching closer found.
   */
  findCodeSpanEnd(this: Pinned<Parser>, content: Bytes, start: usize, count: usize): usize | null {
    let pos: usize = start;
    for (;;) {
      const backtickPos: usize | null = indexOfCharPos(content, ch("`"), pos);
      if (backtickPos === null) break;
      pos = backtickPos + 1;
      while (pos < content.length && content[pos] === ch("`")) {
        pos++;
      }
      if (pos - backtickPos === count) return backtickPos;
    }
    return null;
  }

  normalizeCodeSpanContent(this: Pinned<Parser>, content: Bytes): Bytes {
    // Strip one leading and trailing space if both exist and content isn't all spaces.
    // Newlines (from merged lines) are treated as spaces here.
    if (content.length >= 2) {
      const firstIsSpace = content[0] === ch(" ") || content[0] === 10;
      const lastIsSpace = content[content.length - 1] === ch(" ") || content[content.length - 1] === 10;
      if (firstIsSpace && lastIsSpace) {
        if (content.some(x => x !== ch(" ") && x !== 10)) return cut(content, 1, content.length - 1);
      }
    }
    return content;
  }

  /**
   * What the delimiter run from `run_start` to `run_end` of `content` has on its
   * two sides. Around a label there are brackets.
   */
  flanking(this: Pinned<Parser>, content: Bytes, runStart: usize, runEnd: usize, isLabel: boolean): Flanking {
    const edge = isLabel ? Neighbor.Punctuation : Neighbor.Whitespace;
    let before: Neighbor;
    if (runStart === 0) {
      before = edge;
    } else {
      const codepoint = decodeUtf8Backward(content, runStart).codepoint;
      before =
        codepoint > 0xffff && this.flags.micromarkToTheLetter
          ? Neighbor.Other
          : isUnicodeWhitespace(codepoint)
            ? Neighbor.Whitespace
            : isUnicodePunctuation(codepoint)
              ? Neighbor.Punctuation
              : Neighbor.Other;
    }
    const x = runEnd < content.length;
    let after: Neighbor;
    if (x) {
      const codepoint = decodeUtf8(content, runEnd).codepoint;
      after =
        codepoint > 0xffff && this.flags.micromarkToTheLetter
          ? Neighbor.Other
          : isUnicodeWhitespace(codepoint)
            ? Neighbor.Whitespace
            : isUnicodePunctuation(codepoint)
              ? Neighbor.Punctuation
              : Neighbor.Other;
    } else {
      after = edge;
    }
    if (runStart < content.length && content[runStart] === ch("*") && this.flags.mdx)
      return new Flanking(
        /* left */ after !== Neighbor.Whitespace,
        /* right */ before !== Neighbor.Whitespace,
        /* before */ Neighbor.Punctuation,
        /* after */ Neighbor.Punctuation,
      );
    return Flanking.of(before, after);
  }

  /**
   * Collect emphasis delimiter runs from content, skipping code spans and
   * HTML tags. `base` is the offset of `content` within the slice
   * `brackets` was built for.
   */
  collectEmphasisDelimiters(
    this: Pinned<Parser>,
    content: Bytes,
    brackets: BracketMatches,
    base: usize,
    walk: Pinned<Walk>,
    isLabel: boolean,
  ): void {
    const walk2 = pinned(walk.copy());
    this.emphDelims.length = 0;
    if ((this.marksSeen & MARK_DELIMITER) === 0) return;
    let i: usize = 0;
    for (;;) {
      const mark = this.nextMark(walk2, base + i);
      if (mark >= base + content.length) return;
      i = mark - base;
      const c = content[i];
      // Skip backslash escapes
      if (c === ch("\\") && i + 1 < content.length && helpersIsAsciiPunctuation(content[i + 1])) {
        i += 2;
        continue;
      }
      // Skip code spans, HTML tags and autolinks
      const hidden = this.hiddenOver(walk2, content, base, i);
      if (hidden !== null) {
        i = hidden.end;
        continue;
      }
      // Skip wiki links — like regular links they resolve before
      // emphasis; the label gets its own collection pass.
      if (c === ch("[") && this.flags.wikiLinks && i + 1 < content.length && content[i + 1] === ch("[")) {
        const m = parserMatchWikiLink(this, content, i);
        if (m !== null) {
          i = m.innerEnd + 2;
          continue;
        }
      }
      // Skip link/image constructs — links take precedence over emphasis (CommonMark §6.3)
      if (c === ch("[") || (c === ch("!") && i + 1 < content.length && content[i + 1] === ch("["))) {
        const isImg = c === ch("!");
        const bracketStart = isImg ? i + 1 : i;
        const x = brackets.link(base + bracketStart, isImg);
        const linkEnd: usize | null = x !== null ? (x[1] >= base ? x[1] - base : null) : null;
        if (linkEnd !== null && linkEnd <= content.length) {
          i = linkEnd;
          continue;
        }
      }
      // Emphasis delimiter
      if (c === ch("*") || c === ch("_")) {
        const runStart = i;
        while (i < content.length && content[i] === c) {
          i++;
        }
        const count = i - runStart;
        let flanking = this.flanking(content, runStart, i, isLabel);
        if (this.flags.micromark) {
          const at = i;
          const at2 = at < content.length ? content[at] : null;
          flanking = flanking.withLeft(either(flanking.left, at2 !== null && (at2 === 42 || at2 === 95 || at2 === 126)));
          const holds =
            runStart > 0 &&
            holdsFor(runStart - 1, at =>
              isSomeAnd(at < content.length ? content[at] : null, at2 => at2 === 42 || at2 === 95 || at2 === 126),
            );
          flanking = flanking.withRight(either(flanking.right, holds));
        }
        this.emphDelims.push(
          new EmphDelim(
            /* pos */ runStart,
            count,
            /* emphChar */ c,
            flanking.canOpen(c),
            flanking.canClose(c),
            /* remaining */ count,
            /* openCount */ 0,
            /* closeCount */ 0,
            /* openSizes */ new Uint8Array(6),
            /* openNum */ 0,
            /* closeSizes */ new Uint8Array(6),
            /* closeNum */ 0,
            /* more */ 0,
            /* active */ true,
          ),
        );
        continue;
      }
      // Strikethrough delimiter (1 or 2 tildes only)
      if (c === ch("~") && this.flags.strikethrough) {
        const runStart = i;
        while (i < content.length && content[i] === ch("~")) {
          i++;
        }
        const count = i - runStart;
        if ((count === 1 && !this.flags.noSingleTilde) || count === 2) {
          const flanking = this.flanking(content, runStart, i, isLabel);
          this.emphDelims.push(
            new EmphDelim(
              /* pos */ runStart,
              count,
              /* emphChar */ ch("~"),
              flanking.canOpen(ch("~")),
              flanking.canClose(ch("~")),
              /* remaining */ count,
              /* openCount */ 0,
              /* closeCount */ 0,
              /* openSizes */ new Uint8Array(6),
              /* openNum */ 0,
              /* closeSizes */ new Uint8Array(6),
              /* closeNum */ 0,
              /* more */ 0,
              /* active */ true,
            ),
          );
        }
        continue;
      }
      i++;
    }
  }

  /**
   * Returns an overflow entry, stored after the real delimiters, with room for one more match of the delimiter at
   * `index`, which is full.
   */
  roomForMoreMatches(this: Pinned<Parser>, index: usize, isOpen: boolean): Pinned<EmphDelim> {
    "use cold";
    const latest = this.emphDelims.room[index].more;
    if (latest !== 0 && this.emphDelims.room[latest].hasRoom(isOpen)) return this.emphDelims.room[latest];
    this.emphDelims.room[index].more = this.emphDelims.length;
    this.emphDelims.push(
      new EmphDelim(
        /* pos */ USIZE_MAX,
        /* count */ 0,
        /* emphChar */ 0,
        /* canOpen */ false,
        /* canClose */ false,
        /* remaining */ 0,
        /* openCount */ 0,
        /* closeCount */ 0,
        /* openSizes */ new Uint8Array(6),
        /* openNum */ 0,
        /* closeSizes */ new Uint8Array(6),
        /* closeNum */ 0,
        /* more */ latest,
        /* active */ false,
      ),
    );
    const last = this.emphDelims.length - 1;
    return this.emphDelims.room[last];
  }

  /** Resolve emphasis delimiters using the CommonMark algorithm. */
  resolveEmphasisDelimiters(this: Pinned<Parser>): void {
    // reshaped for borrowck — index directly into self.emph_delims
    // instead of binding `delims` + `opener` aliases.
    const len = this.emphDelims.length;
    if (len === 0) return;
    const openersBottom = filled18Usize(0);
    const prevCandidate = pinned(this.prevCandidate.taken());
    prevCandidate.length = 0;
    for (let i = 0; i < len; i++) {
      prevCandidate.push(wrappingSub(i, 1));
    }
    // Process potential closers from left to right
    let closerIdx: usize = 0;
    while (closerIdx < len) {
      if (!this.emphDelims.room[closerIdx].canClose || this.emphDelims.room[closerIdx].remaining === 0) {
        closerIdx = wrappingAdd(closerIdx, 1);
        continue;
      }
      // Look backward for a matching opener
      const d = this.emphDelims.room[closerIdx];
      let charIdx: usize;
      switch (d.emphChar) {
        case ch("*"):
          charIdx = 0;
          break;
        case ch("_"):
          charIdx = 1;
          break;
        case ch("~"):
          charIdx = 2;
          break;
        default:
          charIdx = 0;
      }
      const openerBottom = openersBottom[(charIdx * 3 + (d.count % 3)) * 2 + bitOf(d.canOpen)];
      let foundMatch: boolean = false;
      if (closerIdx > openerBottom) {
        let from: usize = closerIdx;
        let oi: usize = prevCandidate.room[closerIdx];
        while (oi !== USIZE_MAX && oi >= openerBottom) {
          if (!this.emphDelims.room[oi].canOpen || this.emphDelims.room[oi].remaining === 0 || !this.emphDelims.room[oi].active) {
            const next = prevCandidate.room[oi];
            prevCandidate.room[from] = next;
            oi = next;
            continue;
          }
          if (this.emphDelims.room[oi].emphChar !== this.emphDelims.room[closerIdx].emphChar) {
            from = oi;
            oi = prevCandidate.room[oi];
            continue;
          }
          // Strikethrough: exact count match required
          if (this.emphDelims.room[oi].emphChar === ch("~") && this.emphDelims.room[oi].count !== this.emphDelims.room[closerIdx].count) {
            from = oi;
            oi = prevCandidate.room[oi];
            continue;
          }
          // Rule of three: if closer can also open OR opener can also close,
          // and the sum is a multiple of 3, and neither is individually a multiple of 3, skip
          if (
            this.emphDelims.room[oi].emphChar !== ch("~") &&
            (this.emphDelims.room[oi].canClose || this.emphDelims.room[closerIdx].canOpen) &&
            (this.emphDelims.room[oi].count + this.emphDelims.room[closerIdx].count) % 3 === 0 &&
            !(this.emphDelims.room[oi].count % 3 === 0) &&
            !(this.emphDelims.room[closerIdx].count % 3 === 0)
          ) {
            from = oi;
            oi = prevCandidate.room[oi];
            continue;
          }
          // Match found! Determine how many chars to use
          // For strikethrough (~) this is the entire run: both runs are 1 or 2 long,
          // equally long, and untouched until they match.
          const size = this.emphDelims.room[oi].remaining >= 2 && this.emphDelims.room[closerIdx].remaining >= 2 ? 2 : 1;
          const opener = this.emphDelims.room[oi];
          opener.remaining -= size;
          opener.openCount += size;
          if (opener.hasRoom(true)) {
            opener.pushMatch(true, size);
          } else {
            this.roomForMoreMatches(oi, true).pushMatch(true, size);
          }
          const closer = this.emphDelims.room[closerIdx];
          closer.remaining -= size;
          closer.closeCount += size;
          if (closer.hasRoom(false)) {
            closer.pushMatch(false, size);
          } else {
            this.roomForMoreMatches(closerIdx, false).pushMatch(false, size);
          }
          // Remove all delimiters between opener and closer (CommonMark §6.4)
          let k: usize = prevCandidate.room[closerIdx];
          while (k !== USIZE_MAX && k > oi) {
            this.emphDelims.room[k].active = false;
            k = prevCandidate.room[k];
          }
          prevCandidate.room[closerIdx] = oi;
          foundMatch = true;
          // If closer still has remaining, re-process it (don't increment closer_idx)
          // Decrement so the while loop's `closer_idx += 1` brings us back
          // to this same index, allowing another matching attempt with the
          // remaining delimiter characters
          if (this.emphDelims.room[closerIdx].remaining > 0 && this.emphDelims.room[closerIdx].canClose)
            closerIdx = wrappingSub(closerIdx, 1);
          break;
        }
      }
      // If no match, avoid rescanning the same failed prefix for this closer class.
      if (!foundMatch) {
        const d = this.emphDelims.room[closerIdx];
        let charIdx: usize;
        switch (d.emphChar) {
          case ch("*"):
            charIdx = 0;
            break;
          case ch("_"):
            charIdx = 1;
            break;
          case ch("~"):
            charIdx = 2;
            break;
          default:
            charIdx = 0;
        }
        openersBottom[(charIdx * 3 + (d.count % 3)) * 2 + bitOf(d.canOpen)] = closerIdx;
        if (!this.emphDelims.room[closerIdx].canOpen) this.emphDelims.room[closerIdx].active = false;
      }
      closerIdx = wrappingAdd(closerIdx, 1);
    }
    this.prevCandidate.become(prevCandidate);
  }

  findEntity(this: Pinned<Parser>, content: Bytes, start: usize): usize | null {
    return findEntity(content, start);
  }

  /**
   * True if a previous scan already proved there is no `kind` terminator at
   * or after `scan_start` of `content` — either recorded for `content`
   * itself or for an enclosing slice that contains it.
   */
  htmlScanKnownUnterminated(this: Pinned<Parser>, content: Bytes, kind: HtmlScanKind, scanStart: usize): boolean {
    const memo = pinned(this.htmlScanMemo.copy());
    const offset = memo.offsetWithin(content);
    if (offset === null) return false;
    return offset + scanStart >= memo.noTerminatorFrom[kind];
  }

  /**
   * Record that the search for `kind`'s terminator starting at `scan_start`
   * reached the end of `content` without a match.
   */
  noteUnterminatedHtmlScan(this: Pinned<Parser>, content: Bytes, kind: HtmlScanKind, scanStart: usize): void {
    let memo: Pinned<HtmlScanMemo> = this.htmlScanMemo.copy();
    if (!memo.appliesTo(content)) {
      // A sub-slice scan stops at the sub-slice's end, so it proves
      // nothing about the rest of the enclosing slice; keep the
      // enclosing entry (it already answers the sub-slice's later
      // queries via offset_within).
      if (memo.offsetWithin(content) !== null) return;
      memo = HTML_SCAN_MEMO_EMPTY.copy();
      memo.sliceAddr = addressOfBytes(content);
      memo.sliceLen = content.length;
    }
    memo.noTerminatorFrom[kind] = Math.min(memo.noTerminatorFrom[kind], scanStart);
    this.htmlScanMemo.become(memo.copy());
  }

  findHtmlTag(this: Pinned<Parser>, content: Bytes, start: usize): usize | null {
    if (start + 1 >= content.length) return null;
    let pos: usize = start + 1;
    const c = content[pos];
    // Closing tag: </tagname whitespace? >
    if (c === ch("/")) {
      pos++;
      if (pos >= content.length || !isAlpha(content[pos])) return null;
      while (pos < content.length && (isAlphaNum(content[pos]) || content[pos] === ch("-"))) {
        pos++;
      }
      while (pos < content.length && isBlankOrNewline(content[pos])) {
        pos++;
      }
      if (pos < content.length && content[pos] === ch(">")) return pos + 1;
      return null;
    }
    // Comment: <!-- ... -->
    // Per CommonMark: text after <!-- must not start with > or ->
    if (
      c === ch("!") &&
      pos + 1 < content.length &&
      content[pos + 1] === ch("-") &&
      pos + 2 < content.length &&
      content[pos + 2] === ch("-")
    ) {
      pos += 3;
      // Minimal comments: <!--> and <!--->
      if (pos < content.length && content[pos] === ch(">")) return pos + 1;
      if (pos + 1 < content.length && content[pos] === ch("-") && content[pos + 1] === ch(">")) return pos + 2;
      if (this.htmlScanKnownUnterminated(content, HtmlScanKind.Comment, pos)) return null;
      const scanStart = pos;
      while (pos + 2 < content.length) {
        if (content[pos] === ch("-") && content[pos + 1] === ch("-") && content[pos + 2] === ch(">")) return pos + 3;
        pos++;
      }
      this.noteUnterminatedHtmlScan(content, HtmlScanKind.Comment, scanStart);
      return null;
    }
    // HTML declaration: <! followed by a letter, ended by >
    if (c === ch("!") && pos + 1 < content.length && isAlpha(content[pos + 1])) {
      pos += 2;
      if (this.htmlScanKnownUnterminated(content, HtmlScanKind.Declaration, pos)) return null;
      const scanStart = pos;
      while (pos < content.length && content[pos] !== ch(">")) {
        pos++;
      }
      if (pos < content.length) return pos + 1;
      this.noteUnterminatedHtmlScan(content, HtmlScanKind.Declaration, scanStart);
      return null;
    }
    // CDATA section: <![CDATA[ ... ]]>
    if (
      c === ch("!") &&
      pos + 7 < content.length &&
      content[pos + 1] === ch("[") &&
      content[pos + 2] === ch("C") &&
      content[pos + 3] === ch("D") &&
      content[pos + 4] === ch("A") &&
      content[pos + 5] === ch("T") &&
      content[pos + 6] === ch("A") &&
      content[pos + 7] === ch("[")
    ) {
      pos += 8;
      if (this.htmlScanKnownUnterminated(content, HtmlScanKind.Cdata, pos)) return null;
      const scanStart = pos;
      while (pos + 2 < content.length) {
        if (content[pos] === ch("]") && content[pos + 1] === ch("]") && content[pos + 2] === ch(">")) return pos + 3;
        pos++;
      }
      this.noteUnterminatedHtmlScan(content, HtmlScanKind.Cdata, scanStart);
      return null;
    }
    // Processing instruction: <? ... ?>
    if (c === ch("?")) {
      pos++;
      if (this.htmlScanKnownUnterminated(content, HtmlScanKind.ProcessingInstruction, pos)) return null;
      const scanStart = pos;
      while (pos + 1 < content.length) {
        if (content[pos] === ch("?") && content[pos + 1] === ch(">")) return pos + 2;
        pos++;
      }
      this.noteUnterminatedHtmlScan(content, HtmlScanKind.ProcessingInstruction, scanStart);
      return null;
    }
    // Opening tag: <tagname ...>
    if (isAlpha(c)) {
      while (pos < content.length && (isAlphaNum(content[pos]) || content[pos] === ch("-"))) {
        pos++;
      }
      // Attributes (whitespace includes newlines for multi-line tags)
      while (pos < content.length) {
        // Skip whitespace (spaces, tabs, newlines)
        let hadWs: boolean = false;
        // Skip whitespace (including newlines)
        while (pos < content.length && isBlankOrNewline(content[pos])) {
          hadWs = true;
          pos++;
        }
        if (pos >= content.length) break;
        if (content[pos] === ch(">")) return pos + 1;
        if (content[pos] === ch("/") && pos + 1 < content.length && content[pos + 1] === ch(">")) return pos + 2;
        if (!hadWs) return null;
        // Attribute name
        if (!isAlpha(content[pos]) && content[pos] !== ch("_") && content[pos] !== ch(":")) return null;
        while (
          pos < content.length &&
          (isAlphaNum(content[pos]) ||
            content[pos] === ch("_") ||
            content[pos] === ch(":") ||
            content[pos] === ch(".") ||
            content[pos] === ch("-"))
        ) {
          pos++;
        }
        // Attribute value (optional)
        // Skip whitespace (save position in case = not found)
        const beforeEqWs = pos;
        while (pos < content.length && isBlankOrNewline(content[pos])) {
          pos++;
        }
        if (pos < content.length && content[pos] === ch("=")) {
          pos++;
          while (pos < content.length && isBlankOrNewline(content[pos])) {
            pos++;
          }
          if (pos >= content.length) return null;
          if (content[pos] === ch('"')) {
            pos++;
            while (pos < content.length && content[pos] !== ch('"')) {
              pos++;
            }
            if (pos >= content.length) return null;
            pos++;
          } else if (content[pos] === ch("'")) {
            pos++;
            while (pos < content.length && content[pos] !== ch("'")) {
              pos++;
            }
            if (pos >= content.length) return null;
            pos++;
          } else {
            // Unquoted value: no whitespace, quotes, =, <, >, or backtick
            const valueStart = pos;
            while (
              pos < content.length &&
              !isBlankOrNewline(content[pos]) &&
              content[pos] !== ch('"') &&
              content[pos] !== ch("'") &&
              content[pos] !== ch("=") &&
              content[pos] !== ch("<") &&
              content[pos] !== ch(">") &&
              content[pos] !== ch("`")
            ) {
              pos++;
            }
            if (pos === valueStart) return null;
          }
        } else {
          // No '=' found, restore position so whitespace is
          // available for the next attribute's had_ws check
          pos = beforeEqWs;
        }
      }
    }
    return null;
  }
}

/**
 * Where a scan of the block's inline content is in `Parser.marks` and in
 * `Parser.hidden`.
 */
export class Walk implements Value {
  constructor(
    public mark: usize,
    public hidden: usize,
  ) {}

  copy(): Walk {
    return new Walk(this.mark, this.hidden);
  }

  static default(): Walk {
    return new Walk(0, 0);
  }
}

/**
 * The index of the first of `sorted[from..]` that is not before a place. Most of
 * the time it is near.
 */
function skipBefore<T_>(sorted: Lasting<T_[]>, from: usize, isBefore: (a: T_) => boolean): usize {
  "use inline";
  let from2: usize = from;
  for (let i = 0; i < 4; i++) {
    if (from2 < sorted.length && isBefore(sorted[from2])) from2++;
    else return from2;
  }
  return from2 + partitionPoint(sorted, from2, sorted.length, isBefore);
}

export class EmphDelim implements Value {
  constructor(
    public pos: usize,
    public count: usize,
    public emphChar: u8,
    public canOpen: boolean,
    public canClose: boolean,
    public remaining: usize,
    public openCount: usize,
    public closeCount: usize,
    readonly openSizes: Inline<Bytes, 6>,
    public openNum: u8,
    readonly closeSizes: Inline<Bytes, 6>,
    public closeNum: u8,
    public more: u32,
    public active: boolean,
  ) {}

  moved(): EmphDelim {
    return new EmphDelim(
      this.pos,
      this.count,
      this.emphChar,
      this.canOpen,
      this.canClose,
      this.remaining,
      this.openCount,
      this.closeCount,
      this.openSizes.slice(),
      this.openNum,
      this.closeSizes.slice(),
      this.closeNum,
      this.more,
      this.active,
    );
  }

  become(this: Pinned<EmphDelim>, other: EmphDelim): void {
    this.pos = other.pos;
    this.count = other.count;
    this.emphChar = other.emphChar;
    this.canOpen = other.canOpen;
    this.canClose = other.canClose;
    this.remaining = other.remaining;
    this.openCount = other.openCount;
    this.closeCount = other.closeCount;
    put6(this.openSizes, 0, other.openSizes);
    this.openNum = other.openNum;
    put6(this.closeSizes, 0, other.closeSizes);
    this.closeNum = other.closeNum;
    this.more = other.more;
    this.active = other.active;
  }

  hasRoom(this: Pinned<EmphDelim>, isOpen: boolean): boolean {
    "use inline";
    const num = isOpen ? this.openNum : this.closeNum;
    return num < MAX_EMPH_MATCHES;
  }

  pushMatch(this: Pinned<EmphDelim>, isOpen: boolean, size: u8): void {
    "use inline";
    const bytes: [Bytes, Aim<u8>] = isOpen
      ? [this.openSizes, new ToOpenNumOfEmphDelim(this)]
      : [this.closeSizes, new ToCloseNumOfEmphDelim(this)];
    const sizes = bytes[0];
    const num: Aim<u8> = bytes[1];
    sizes[aimed<u8>(num)] = size;
    aim<u8>(num, (aimed<u8>(num) + 1) & 255);
  }
}

/** All match sizes of `d` as an opener or as a closer, in order, for a `d` whose matches overflowed into other entries. */
function allMatchSizes(delims: Lasting<EmphDelim[]>, d: Pinned<EmphDelim>, isOpen: boolean): Buf {
  "use cold";
  const parts = pinned(new Vec<Pinned<Buf>>());
  let next: usize = d.more;
  while (next !== 0) {
    const it = delims[next];
    parts.push(isOpen ? Buf.of(cut(it.openSizes, 0, it.openNum)) : Buf.of(cut(it.closeSizes, 0, it.closeNum)));
    next = delims[next].more;
  }
  parts.push(isOpen ? Buf.of(cut(d.openSizes, 0, d.openNum)) : Buf.of(cut(d.closeSizes, 0, d.closeNum)));
  reversePart(parts.room, 0, parts.length);
  const all = pinned(new Buf());
  for (const part of parts.all()) all.add(part.bytes());
  return all.moved();
}

/** Closing-delimiter kinds tracked by `HtmlScanMemo`. */
const enum HtmlScanKind {
  /** `<!--` … `-->` */
  Comment,
  /** `<?` … `?>` */
  ProcessingInstruction,
  /** `<!` + uppercase letter … `>` */
  Declaration,
  /** `<![CDATA` … `]>` */
  Cdata,
}

/**
 * Memo of failed closing-delimiter searches in `findHtmlTag`.
 *
 * A `<!--` / `<?` / `<!DECL` / `<![CDATA[` candidate scans forward for a
 * terminator that may not exist, reaching the end of the inline slice. Once
 * one such scan has failed from some position, any later scan of the same
 * kind starting at or beyond that position must fail too, so it can return
 * immediately instead of rescanning to the end — that rescan is quadratic on
 * inputs with many unterminated openers in one paragraph (found by fuzzing).
 *
 * The memo describes one slice at a time, keyed by address + length. Because
 * `findHtmlTag` is also called on link-label sub-slices of that slice (with
 * their own coordinates), a recorded fact serves any sub-slice query by
 * translating positions with the sub-slice's offset: "no terminator at or
 * after position P of the paragraph" covers every later position of every
 * label inside it. Sub-slice scans never overwrite the enclosing slice's
 * entry (they prove nothing beyond their own extent), and
 * `processInlineContent` starts each block's slice from an empty memo, so
 * recycled merged-line buffers and transient table-cell buffers can never
 * alias a previous slice's entry.
 */
class HtmlScanMemo implements Value {
  constructor(
    public sliceAddr: usize,
    public sliceLen: usize,
    readonly noTerminatorFrom: Inline<Lasting<usize[]>, 4>,
  ) {}

  copy(): HtmlScanMemo {
    return new HtmlScanMemo(this.sliceAddr, this.sliceLen, this.noTerminatorFrom.slice());
  }

  become(this: Pinned<HtmlScanMemo>, other: HtmlScanMemo): void {
    this.sliceAddr = other.sliceAddr;
    this.sliceLen = other.sliceLen;
    copyOver(this.noTerminatorFrom, 0, other.noTerminatorFrom);
  }

  appliesTo(this: Pinned<HtmlScanMemo>, content: Bytes): boolean {
    "use inline";
    return this.sliceAddr === addressOfBytes(content) && this.sliceLen === content.length;
  }

  /**
   * If `content` lies within the memoized slice, returns its offset from
   * that slice's start (0 for the memoized slice itself).
   */
  offsetWithin(this: Pinned<HtmlScanMemo>, content: Bytes): usize | null {
    "use inline";
    const addr = addressOfBytes(content);
    if (this.sliceAddr <= addr && addr + content.length <= this.sliceAddr + this.sliceLen) return addr - this.sliceAddr;
    return null;
  }
}

export const HTML_SCAN_MEMO_EMPTY: Pinned<HtmlScanMemo> = new HtmlScanMemo(0, 0, [USIZE_MAX, USIZE_MAX, USIZE_MAX, USIZE_MAX]);

/** Count consecutive backticks starting at `start`. */
function countBackticks(content: Bytes, start: usize): usize {
  "use inline";
  let pos: usize = start;
  while (pos < content.length && content[pos] === ch("`")) {
    pos++;
  }
  return pos - start;
}

/** What is next to a delimiter run. */
const enum Neighbor {
  Whitespace,
  Punctuation,
  Other,
}

/** Whether a delimiter run is left-flanking, right-flanking. */
class Flanking implements Value {
  constructor(
    readonly left: boolean,
    readonly right: boolean,
    readonly before: Neighbor,
    readonly after: Neighbor,
  ) {}

  withLeft(value: boolean): Flanking {
    "use inline";
    return new Flanking(/* left */ value, this.right, this.before, this.after);
  }

  withRight(value: boolean): Flanking {
    "use inline";
    return new Flanking(this.left, /* right */ value, this.before, this.after);
  }

  static of(before: Neighbor, after: Neighbor): Flanking {
    // Not followed by whitespace, and not followed by punctuation OR preceded by whitespace/punctuation
    // Not preceded by whitespace, and not preceded by punctuation OR followed by whitespace/punctuation
    return new Flanking(
      /* left */ after !== Neighbor.Whitespace && ((after as Neighbor) !== Neighbor.Punctuation || before !== Neighbor.Other),
      /* right */ before !== Neighbor.Whitespace && (before !== Neighbor.Punctuation || after !== Neighbor.Other),
      before,
      after,
    );
  }

  canOpen(emphChar: u8): boolean {
    "use inline";
    // _ requires: left-flanking AND (not right-flanking OR preceded by punctuation)
    return this.left && (emphChar !== ch("_") || !this.right || this.before === Neighbor.Punctuation);
  }

  canClose(emphChar: u8): boolean {
    "use inline";
    // _ requires: right-flanking AND (not left-flanking OR followed by punctuation)
    return this.right && (emphChar !== ch("_") || !this.left || this.after === Neighbor.Punctuation);
  }
}

class Room18Usize implements Value {
  constructor(readonly all: Inline<Lasting<usize[]>, 18>) {}
}
