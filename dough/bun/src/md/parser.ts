"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { minU64 } from "../../rust/integers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Relaxed, ch, subarray, u64, wrapU64 } from "dough";
import { HtmlRenderer } from "../ahead.ts";
import { containsChar } from "../bun-core/string/immutable.ts";
import { StringSet } from "../collections/array-hash-map.ts";
import { arrayBitSetInitEmpty, arrayBitSetSet } from "../collections/bit-set.ts";
import { parserProcessDoc } from "./blocks.ts";
import { skipUtf8Bom } from "./helpers.ts";
import { type EmphDelim, HTML_SCAN_MEMO_EMPTY, type Hidden, type LabelFrame, Parser } from "./inlines.ts";
import type { Bracket } from "./links.ts";
import type { RefDef } from "./ref-defs.ts";
import type { RenderOptions } from "./root.ts";
import {
  Align,
  BLOCK_CONTAINER_OPENER,
  BlockType,
  type Container,
  type Extensions,
  type Flags,
  type Renderer,
  type VerbatimLine,
} from "./types.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { init } from "../model/core/util.ts";

/** `[` */
export const MARK_OPENER: u8 = 1 << 0;

/** `]` */
export const MARK_CLOSER: u8 = 1 << 1;

/** `*`, `_`, `~` */
export const MARK_DELIMITER: u8 = 1 << 2;

/** `hiddenAt` can find something at it. */
export const MARK_HIDES: u8 = 1 << 3;

/** One of `Extensions.spanBytes`. */
export const MARK_EXTENSION: u8 = 1 << 4;

const MARK_OTHER: u8 = 1 << 5;

export class BlockHeader implements Value {
  constructor(
    readonly blockType: BlockType,
    readonly flags: u32,
    readonly data: u32,
    readonly nLines: u32,
  ) {}

  withFlags(value: u32): BlockHeader {
    "use inline";
    return new BlockHeader(this.blockType, /* flags */ value, this.data, this.nLines);
  }

  withData(value: u32): BlockHeader {
    "use inline";
    return new BlockHeader(this.blockType, this.flags, /* data */ value, this.nLines);
  }

  withBlockType(value: BlockType): BlockHeader {
    "use inline";
    return new BlockHeader(/* blockType */ value, this.flags, this.data, this.nLines);
  }

  withNLines(value: u32): BlockHeader {
    "use inline";
    return new BlockHeader(this.blockType, this.flags, this.data, /* nLines */ value);
  }
}

export const enum ParserError {
  OutOfMemory,
  JSError,
  StackOverflow,
  /**
   * The input is longer than `MAX_INPUT_LEN`, so the parser's `u32`
   * offset arithmetic cannot address it.
   */
  InputTooLarge,
  /** The document needs more than `MAX_BLOCK_BYTES` of block metadata. */
  TooManyBlocks,
}

/**
 * The longest `OFF`-typed fixed lookahead the parser performs from an
 * in-bounds offset: the `<![CDATA[` probe in `is_html_block_start_condition`
 * checks `off + MAX_LOOKAHEAD <= size`.
 */
export const MAX_LOOKAHEAD: u32 = 9;

/**
 * The largest input `inputSize` accepts. Every offset, mark and span
 * boundary in the parser is an `OFF` (u32), and bounds checks are written as
 * `off + k <= size` for fixed lookaheads `k`, so the input must leave
 * `MAX_LOOKAHEAD` bytes of headroom below `OFF::MAX` for that arithmetic
 * never to wrap.
 */
export const MAX_INPUT_LEN: usize = 0xffffffff - MAX_LOOKAHEAD;

/** The most bytes that ended blocks and their lines may take. It keeps `Container.openerIndex` a `u32`. */
const MAX_BLOCK_BYTES: usize = 0xffffffff;

/**
 * The runtime block-metadata cap checked by [`Parser.append_block_header`]:
 * always `MAX_BLOCK_BYTES` outside of tests, shrinkable only through
 * `setMaxBlockBytesForTesting`.
 */
const BLOCK_BYTES_LIMIT: Lasting<usize[]> = only<usize>(MAX_BLOCK_BYTES);

/**
 * `bun:internal-for-testing` (`setMaxMarkdownBlockBytesForTesting`): shrink
 * the block-metadata cap so the `TooManyBlocks` path is reachable without
 * allocating 4 GiB of headers. The cap can only be lowered, never raised
 * past `MAX_BLOCK_BYTES`. Returns the previous value so callers can
 * restore it.
 */
export function setMaxBlockBytesForTesting(limit: usize): usize {
  "use inline";
  return Relaxed.exchange(BLOCK_BYTES_LIMIT, 0, Math.min(limit, MAX_BLOCK_BYTES));
}

/**
 * Callers that size anything from the input length must reject oversized
 * inputs with this before allocating.
 */
export function inputSize(text: Bytes): u32 | ThrownParserParserError {
  "use inline";
  if (text.length > MAX_INPUT_LEN) return new ThrownParserParserError(ParserError.InputTooLarge);
  return text.length >>> 0;
}

export function parserCurrentBlockLines(self: Pinned<Parser>): Lasting<VerbatimLine[]> {
  "use inline";
  return subarray(self.blockLines.room, self.currentBlockFirstLine, self.blockLines.length);
}

/** The only way a header is added, after its lines, so that the cap counts both. */
export function parserAppendBlockHeader(self: Pinned<Parser>, header: BlockHeader): true | ThrownParserParserError {
  const needed = self.blocks.length * 16 + self.blockLines.length * 12;
  if (needed + 16 > BLOCK_BYTES_LIMIT[0]) return new ThrownParserParserError(ParserError.TooManyBlocks);
  self.lastHeaderOpensListItem = header.blockType === BlockType.Li && (header.flags & BLOCK_CONTAINER_OPENER) !== 0;
  self.blocks.push(header);
  return true;
}

/**
 * Charge one resolved reference link/image against the reference-definition
 * output budget (`maxRefDefOutput`). On exhaustion the budget is zeroed, so
 * this and every later reference degrade to literal text (md4c, mity/md4c#238).
 */
export function parserChargeRefDefOutput(self: Pinned<Parser>, destLen: usize, titleLen: usize): boolean {
  "use inline";
  const n: u64 = u64(destLen) + u64(titleLen);
  if (n < self.maxRefDefOutput) {
    self.maxRefDefOutput = wrapU64(self.maxRefDefOutput - n);
    return true;
  }
  self.maxRefDefOutput = 0n;
  return false;
}

function parserInit(text: Bytes, flags: Pinned<Flags>, rend: Pinned<Renderer>): Pinned<Parser> | ThrownParserParserError {
  const size = inputSize(text);
  if (size instanceof ThrownParserParserError) return size;
  const track = rend.ptr.wantsSource();
  const p = pinned(
    new Parser(
      text,
      size,
      /* hasCarriageReturn */ containsChar(text, 13),
      flags,
      rend.moved(),
      /* imageNestingLevel */ 0,
      /* linkNestingLevel */ 0,
      /* codeIndentOffset */ flags.noIndentedCodeBlocks ? 0xffffffff : 4,
      /* markCharMap */ new Uint8Array(256),
      /* marks */ new Vec<u32>(),
      /* marksSeen */ 0,
      new Vec<Hidden>(),
      /* inlineSerial */ 0,
      /* containers */ new Records<Container>(),
      /* blocks */ new Vec<BlockHeader>(),
      /* blockLines */ new Vec<VerbatimLine>(),
      new Buf(),
      new Records<EmphDelim>(),
      /* prevCandidate */ new Vec<usize>(),
      new Vec<Bracket>(),
      new Records<LabelFrame>(),
      HTML_SCAN_MEMO_EMPTY.copy(),
      /* notHr */ [0, 0],
      /* nContainers */ 0,
      /* directives */ new Vec<u32>(),
      /* quotes */ new Vec<u32>(),
      /* containerEnds */ VecDeque.default(),
      /* currentBlock */ null,
      /* currentBlockFirstLine */ 0,
      /* htmlBlockType */ 0,
      /* fenceIndent */ 0,
      new Array<Align>(128).fill(Align.Default),
      new Vec<RefDef>(),
      /* refDefLabels */ StringSet.new(),
      /* lastLineHasListLooseningEffect */ false,
      /* lastListItemStartsWithTwoBlankLines */ false,
      /* lastHeaderOpensListItem */ false,
      /* lastLineIsOnlyATaskMark */ false,
      /* maxRefDefOutput */ 16n * minU64(u64(size), 0x10000n),
      init(),
      track,
      /* containerSources */ new Vec<[u32, u32, u32]>(),
      /* lineBeg */ 0,
      /* isDirectiveEnd */ false,
      /* extensions */ null,
      /* inlineLines */ new Vec<[u32, u32]>(),
      /* inlineLine */ 0,
      /* startsExtensionLeaf */ arrayBitSetInitEmpty().slice(),
      /* lineStarts */ new Vec<u32>(),
      /* footnoteLabels */ StringSet.new(),
    ),
  );
  parserBuildMarkCharMap(p);
  return p;
}

export function parserCh(self: Pinned<Parser>, off: u32): u8 {
  "use inline";
  if (off >= self.size) return 0;
  return self.text[off];
}

function parserBuildMarkCharMap(self: Pinned<Parser>): void {
  const { flags, markCharMap: map } = self;
  // newlines always need handling (hard/soft breaks)
  const all: Lasting<u8[]> = [ch("\\"), ch("&"), ch("!"), 0, 10];
  for (const c of all) map[c] = MARK_OTHER;
  map[42] = MARK_DELIMITER;
  map[95] = MARK_DELIMITER;
  map[96] = MARK_HIDES;
  map[91] = MARK_OPENER;
  map[93] = MARK_CLOSER;
  if (flags.footnotes) map[91] |= MARK_HIDES;
  if (!flags.noHtmlSpans) map[60] = MARK_HIDES;
  if (flags.strikethrough) map[126] = MARK_DELIMITER;
  if (flags.latexMath) map[36] = MARK_OTHER;
  if (flags.permissiveEmailAutolinks || flags.permissiveUrlAutolinks) map[58] = MARK_OTHER;
  if (flags.permissiveEmailAutolinks) map[64] = MARK_OTHER;
  if (flags.permissiveWwwAutolinks) map[46] = MARK_OTHER;
  if (flags.collapseWhitespace) {
    const all = " \t\r";
    for (let i = 0; i < 3; i++) {
      const c = all.charCodeAt(i);
      map[c] = MARK_OTHER;
    }
  }
}

function parserSetExtensions(self: Pinned<Parser>, extensions: Extensions): void {
  for (const c of extensions.spanBytes) self.markCharMap[c] |= MARK_HIDES | MARK_EXTENSION;
  for (const c of extensions.leafBytes) arrayBitSetSet(self.startsExtensionLeaf, c, 4);
  self.extensions = extensions;
}

export function renderToHtml(text: Bytes, flags: Pinned<Flags>, renderOpts: RenderOptions): Bytes | ThrownParserParserError {
  // Skip UTF-8 BOM
  const input = skipUtf8Bom(text);
  const htmlRenderer = pinned(HtmlRenderer.init(input, renderOpts));
  const parser = parserInit(input, flags, htmlRenderer.renderer());
  if (parser instanceof ThrownParserParserError) return parser;
  const doc = parserProcessDoc(parser);
  if (doc instanceof ThrownParserParserError) return doc;
  return htmlRenderer.toOwnedSlice();
}

/**
 * Parse and render using a custom renderer. The caller provides its own
 * Renderer implementation (e.g. for JS callback-based rendering).
 * `renderOptions` carries render-only flags (tag_filter, heading_ids,
 * autolink_headings) so they are not silently dropped by the API.
 */
export function renderWithRenderer(
  text: Bytes,
  flags: Pinned<Flags>,
  renderOptions: RenderOptions,
  rend: Pinned<Renderer>,
  extensions: Extensions | null,
): true | ThrownParserParserError {
  // Available for renderer implementations; parse layer does not use these.
  // Who wants to know where things are is told places in `text`.
  const input = rend.ptr.wantsSource() ? text : skipUtf8Bom(text);
  const p = parserInit(input, flags, rend);
  if (p instanceof ThrownParserParserError) return p;
  if (extensions !== null) parserSetExtensions(p, extensions);
  return parserProcessDoc(p);
}

export class ThrownParserParserError implements Value {
  constructor(readonly error: ParserError) {}
}
