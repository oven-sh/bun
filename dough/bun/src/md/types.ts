"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { ch, letters } from "dough";
import { ThrownParserParserError } from "./parser.ts";

export abstract class RendererImpl {
  abstract enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError;
  abstract leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError;
  abstract enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError;
  abstract leaveSpan(a: SpanType): true | ThrownParserParserError;
  abstract text(a: TextType, b: Bytes): true | ThrownParserParserError;
  abstract wantsSource(): boolean;
  abstract lineStarts(a: Lasting<u32[]>): void;
  abstract containerSource(a: u32, b: u32, c: u32): void;
  abstract leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean;
  abstract inlineSource(a: u32, b: u32): void;
  abstract extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError;
  abstract definition(a: Pinned<Definition>): void;
}

/** Block types reported via enter_block / leave_block callbacks. */
export const enum BlockType {
  Doc,
  Quote,
  Ul,
  Ol,
  Li,
  Hr,
  H,
  Code,
  Html,
  P,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
}

/** Span (inline) types reported via enter_span / leave_span callbacks. */
export const enum SpanType {
  Em,
  Strong,
  A,
  Img,
  Code,
  Del,
  Latexmath,
  LatexmathDisplay,
  Wikilink,
  U,
}

/** Text types reported via the text callback. */
export const enum TextType {
  Normal,
  NullChar,
  Br,
  Softbr,
  Entity,
  Code,
  Html,
  Latexmath,
}

/** Table cell alignment. */
export const enum Align {
  Default,
  Left,
  Center,
  Right,
}

/** Renderer interface. The parser calls these methods to produce output. */
export class Renderer implements Value {
  unused: u8 = 0;

  constructor(readonly ptr: RendererImpl) {}

  moved(): Renderer {
    return new Renderer(this.ptr);
  }

  enterBlock(this: Pinned<Renderer>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    "use inline";
    return this.ptr.enterBlock(blockType, data, flags);
  }

  leaveBlock(this: Pinned<Renderer>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    "use inline";
    return this.ptr.leaveBlock(blockType, data);
  }

  enterSpan(this: Pinned<Renderer>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    "use inline";
    return this.ptr.enterSpan(spanType, detail);
  }

  leaveSpan(this: Pinned<Renderer>, spanType: SpanType): true | ThrownParserParserError {
    "use inline";
    return this.ptr.leaveSpan(spanType);
  }

  text(this: Pinned<Renderer>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    "use inline";
    return this.ptr.text(textType, content);
  }
}

/**
 * Whether this consumer wants to know where things are written in the
 * document. Asked once, before parsing. None of the methods below is
 * called, and nothing is recorded for them, unless it does. It is then
 * also told about the paragraphs of tight lists.
 */
export function wantsSource<Self>(self: Self): boolean {
  return false;
}

/**
 * Before `enterBlock` of a leaf block: its lines. A line with
 * `beg > end` has been used up by reference definitions. Returns whether
 * the consumer reads the lines by itself: then there are no events for
 * what is in the block.
 */
export function leafSource<Self>(self: Self, blockType: BlockType, lines: Lasting<VerbatimLine[]>): boolean {
  return false;
}

/** A span of the consumer's own, with the tag that `Extensions.span` gave it. */
export function extensionSpan<Self>(self: Self, tag: u32, content: Bytes): true | ThrownParserParserError {
  return true;
}

/** `[label]: dest "title"`, as written: escapes and entities are not resolved. */
export class Definition implements Value {
  constructor(
    /** Where the `[` is. */
    public beg: u32,
    /** Where its last line ends. */
    readonly end: u32,
    readonly label: Bytes,
    readonly dest: Bytes,
    readonly title: Bytes,
    /** The lines that it is written on. */
    readonly lines: Lasting<VerbatimLine[]>,
  ) {}
}

/**
 * Detail data for span events (links, images, wikilinks).
 * `href`/`title` are valid only for the duration of `enterSpan`;
 * renderers that retain them past that call must copy.
 */
export class SpanDetail implements Value {
  constructor(
    public href: Bytes,
    readonly title: Bytes,
    /** Standard autolink (angle-bracket): use writeUrlEscaped (no entity/escape processing) */
    readonly autolink: boolean,
    /** Standard autolink is an email: prepend "mailto:" to href */
    readonly autolinkEmail: boolean,
    /** Permissive autolink: use HTML-escaping for href (not URL-escaping) */
    readonly permissiveAutolink: boolean,
    /** Permissive www autolink: prepend "http://" to href */
    readonly autolinkWww: boolean,
    readonly reference: Reference,
  ) {}

  static default(): Pinned<SpanDetail> {
    "use inline";
    return new SpanDetail(
      /* href */ NOTHING,
      /* title */ NOTHING,
      /* autolink */ false,
      /* autolinkEmail */ false,
      /* permissiveAutolink */ false,
      /* autolinkWww */ false,
      Reference.None,
    );
  }
}

/** How a link or an image says where it goes. */
export const enum Reference {
  /** `[text](href)`, or an autolink. */
  None,
  /** `[text][label]` */
  Full,
  /** `[label][]` */
  Collapsed,
  /** `[label]` */
  Shortcut,
  /** `[^label]`, with `Options.footnotes`. `href` is the label. */
  Footnote,
}

/** Line types during block analysis. */
export const enum LineType {
  Blank,
  Hr,
  Atxheader,
  Setextunderline,
  Indentedcode,
  Fencedcode,
  Html,
  Text,
  Table,
  Tableunderline,
}

/** A line analysis result. */
export class Line implements Value {
  constructor(
    readonly type: LineType,
    readonly beg: u32,
    readonly end: u32,
    readonly indent: u32,
    readonly data: u32,
    readonly enforceNewBlock: boolean,
  ) {}

  withEnforceNewBlock(value: boolean): Line {
    "use inline";
    return new Line(this.type, this.beg, this.end, this.indent, this.data, /* enforceNewBlock */ value);
  }

  withIndent(value: u32): Line {
    "use inline";
    return new Line(this.type, this.beg, this.end, /* indent */ value, this.data, this.enforceNewBlock);
  }

  withBeg(value: u32): Line {
    "use inline";
    return new Line(this.type, /* beg */ value, this.end, this.indent, this.data, this.enforceNewBlock);
  }

  withType(value: LineType): Line {
    "use inline";
    return new Line(/* type */ value, this.beg, this.end, this.indent, this.data, this.enforceNewBlock);
  }

  withData(value: u32): Line {
    "use inline";
    return new Line(this.type, this.beg, this.end, this.indent, /* data */ value, this.enforceNewBlock);
  }

  withEnd(value: u32): Line {
    "use inline";
    return new Line(this.type, this.beg, /* end */ value, this.indent, this.data, this.enforceNewBlock);
  }

  static default(): Line {
    return new Line(LineType.Blank, /* beg */ 0, /* end */ 0, /* indent */ 0, /* data */ 0, /* enforceNewBlock */ false);
  }
}

/** A verbatim line (stores beg/end offsets plus indent for indented code). */
export class VerbatimLine implements Value {
  constructor(
    readonly beg: u32,
    readonly end: u32,
    /** The columns of white space before `beg` that belong to the block. */
    readonly indent: u32,
  ) {}

  withBeg(value: u32): VerbatimLine {
    "use inline";
    return new VerbatimLine(value, this.end, this.indent);
  }

  withEnd(value: u32): VerbatimLine {
    "use inline";
    return new VerbatimLine(this.beg, value, this.indent);
  }
}

/** Container types: blockquote or list item. */
export class Container implements Value {
  constructor(
    public ch_: u8,
    public isLoose: boolean,
    public isTask: boolean,
    public taskMarkOff: u32,
    public start: u32,
    public markIndent: u32,
    public contentsIndent: u32,
    /** Index in `Parser.blocks` of a list's opener. */
    public openerIndex: u32,
    /** Where the marker of the container (of the current item of a list) is. */
    public markBeg: u32,
    public markEnd: u32,
  ) {}

  moved(): Container {
    return new Container(
      this.ch_,
      this.isLoose,
      this.isTask,
      this.taskMarkOff,
      this.start,
      this.markIndent,
      this.contentsIndent,
      this.openerIndex,
      this.markBeg,
      this.markEnd,
    );
  }

  become(this: Pinned<Container>, other: Container): void {
    this.ch_ = other.ch_;
    this.isLoose = other.isLoose;
    this.isTask = other.isTask;
    this.taskMarkOff = other.taskMarkOff;
    this.start = other.start;
    this.markIndent = other.markIndent;
    this.contentsIndent = other.contentsIndent;
    this.openerIndex = other.openerIndex;
    this.markBeg = other.markBeg;
    this.markEnd = other.markEnd;
  }

  copy(): Container {
    return new Container(
      this.ch_,
      this.isLoose,
      this.isTask,
      this.taskMarkOff,
      this.start,
      this.markIndent,
      this.contentsIndent,
      this.openerIndex,
      this.markBeg,
      this.markEnd,
    );
  }

  static default(): Container {
    "use inline";
    return new Container(
      /* ch_ */ 0,
      /* isLoose */ false,
      /* isTask */ false,
      /* taskMarkOff */ 0,
      /* start */ 0,
      /* markIndent */ 0,
      /* contentsIndent */ 0,
      /* openerIndex */ 0,
      /* markBeg */ 0,
      /* markEnd */ 0,
    );
  }
}

/** The first `count` of the open containers end at `end`, as far as a later one of these does not say otherwise. */
export class ContainerEnds implements Value {
  constructor(
    readonly count: u32,
    readonly end: u32,
  ) {}
}

export const BLOCK_CONTAINER_CLOSER: u32 = 1;
export const BLOCK_CONTAINER_OPENER: u32 = 2;
export const BLOCK_LOOSE_LIST: u32 = 4;
export const BLOCK_SETEXT_HEADER: u32 = 8;
export const BLOCK_FENCED_CODE: u32 = 16;
export const BLOCK_REF_DEF_ONLY: u32 = 32;

/** Fenced code with its closing fence, HTML with what ends it. */
export const BLOCK_CLOSED: u32 = 64;

/** HTML that only a certain text ends (`-->`, `</script>` ..), not an empty line. */
export const BLOCK_HTML_UNTIL_TEXT: u32 = 128;

/** Reported as `Html`: a leaf block of the consumer's own. See `Extensions`. */
export const BLOCK_EXTENSION: u32 = 0x100;

/** Reported as `Quote`: the definition of a footnote, `[^label]:`. */
export const BLOCK_FOOTNOTE: u32 = 0x200;

/** Reported as `Quote`: what is between `:::name` and `:::`. */
export const BLOCK_DIRECTIVE: u32 = 0x400;

/** Parser flags controlling which extensions are enabled. */
export class Flags implements Value {
  constructor(
    public collapseWhitespace: boolean,
    readonly permissiveAtxHeaders: boolean,
    readonly permissiveUrlAutolinks: boolean,
    readonly permissiveWwwAutolinks: boolean,
    readonly permissiveEmailAutolinks: boolean,
    readonly noIndentedCodeBlocks: boolean,
    readonly noHtmlBlocks: boolean,
    readonly noHtmlSpans: boolean,
    readonly tables: boolean,
    readonly strikethrough: boolean,
    readonly tasklists: boolean,
    readonly latexMath: boolean,
    readonly wikiLinks: boolean,
    readonly footnotes: boolean,
    readonly mathBlocks: boolean,
    readonly directives: boolean,
    readonly noSingleTilde: boolean,
    readonly micromark: boolean,
    readonly micromarkToTheLetter: boolean,
    readonly mdx: boolean,
  ) {}
}

/** Syntax of the consumer's own. */
export class Extensions implements Value {
  constructor(
    /** The bytes that a leaf block of its own can start with. */
    readonly leafBytes: Bytes,
    /**
     * Where the leaf block ends that starts at `LeafStart.off`, if one does.
     * Nothing but blanks may follow on that line. It is reported as `Html`
     * with `BLOCK_EXTENSION`, in one piece.
     */
    readonly leaf: (a: LeafStart) => u32 | null,
    /**
     * The bytes by which a span of its own is told in the text of a
     * paragraph, a heading or a cell.
     */
    readonly spanBytes: Bytes,
    /**
     * The span that the byte at `SpanStart.pos` is in, if it is in one.
     * Nothing in it is looked at. It comes before everything else that could
     * start there, but for a backslash.
     */
    readonly span: (a: SpanStart) => ExtensionSpan | null,
  ) {}
}

export class SpanStart implements Value {
  constructor(
    readonly content: Bytes,
    readonly pos: usize,
    /** What is before this place is taken: the span does not start before it. */
    readonly from: usize,
    /** There is a `` before it that no `` has followed yet. */
    readonly isAfterOpenBracket: boolean,
    /** Another number for every text. `content` can be a part of the text. */
    readonly serial: u32,
  ) {}
}

/** `SpanStart::from <= beg <= SpanStart::pos`. It can end before `pos`: `www` in `www. a`, which the `.` tells. */
export class ExtensionSpan implements Value {
  constructor(
    readonly beg: usize,
    readonly end: usize,
    /** What `RendererImpl.extensionSpan` is told. */
    readonly tag: u32,
  ) {}
}

export class LeafStart implements Value {
  constructor(
    readonly text: Bytes,
    readonly off: u32,
    /** The columns of white space before it. */
    readonly indent: u32,
    readonly isInContainer: boolean,
    /** The line before is one of a paragraph. */
    readonly interruptsParagraph: boolean,
    /**
     * Whether the line that starts at an offset would end a paragraph by
     * starting a container.
     */
    readonly startsContainer: (a: u32) => boolean,
  ) {}
}

export const TABLE_MAXCOLCOUNT: u32 = 128;

/** Extract table cell alignment from block data. */
export function alignmentFromData(data: u32): Align {
  "use inline";
  switch (data & 3) {
    case 0:
      return Align.Default;
    case 1:
      return Align.Left;
    case 2:
      return Align.Center;
    default:
      return Align.Right;
  }
}

/** Get string name for alignment, or null for default. */
export function alignmentName(alignment: Align): Bytes | null {
  "use inline";
  switch (alignment) {
    case Align.Left:
      return letters("left");
    case Align.Center:
      return letters("center");
    case Align.Right:
      return letters("right");
    default:
      return null;
  }
}

/** Check if a task mark indicates a checked box. */
export function isTaskChecked(taskMark: u8): boolean {
  "use inline";
  return taskMark !== 0 && taskMark !== ch(" ");
}
