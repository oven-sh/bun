"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../rust/bytes.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { parsed } from "../ahead.ts";
import { LintJsonTreeTreeAsAny, MdastAsAny } from "./behind.ts";
import type { Tree } from "./json/parse.ts";
import type { Mdast } from "./markdown/document.ts";
import type { Plugin } from "./rule.ts";
import type { File } from "./runner.ts";
import type { LineBreaks } from "./source.ts";
import { Span } from "./span.ts";
import type { DynAny } from "../model/core/any.ts";
import type { Json } from "../sema/json.ts";

export abstract class Language {
  abstract plugin(): Plugin;
  abstract names(): Lasting<string[]>;
  abstract lineBreaks(): LineBreaks;
  abstract configure(a: Bytes, b: Json): DynAny;
  abstract parse(a: Bytes, b: DynAny): Parsed;
}

/** Why a language rejected its `languageOptions`. */
export const enum RejectionKind {
  /** The message of the error that `validateLanguageOptions` throws. It ends the run. */
  Invalid,
  /** The options need something that only the package supports, so these files are handed to `eslint`. */
  NeedsPackage,
}
export type Rejection =
  { readonly kind: RejectionKind.Invalid; readonly value: Pinned<Buf> } | { readonly kind: RejectionKind.NeedsPackage };

export class Parsed implements Value {
  constructor(
    /** Returned by `File.tree`. It stores offsets into the text, not slices of it. */
    readonly tree: DynAny,
    /** In source order. Comments that don't start with `eslint` are ignored. */
    readonly comments: Pinned<Vec<Comment>>,
    /** The comments whose text isn't one piece of the source. */
    readonly joined: Pinned<Records<JoinedComment>>,
  ) {}
}

export class Comment implements Value {
  constructor(
    /** Includes the delimiters. */
    readonly span: Span,
    /** Excludes the delimiters. */
    readonly value: Span,
  ) {}
}

/**
 * The text of a comment that isn't contiguous in the source. In Markdown, every further line of a comment in a block
 * quote starts with `> `, which isn't part of the comment.
 */
export class JoinedComment implements Value {
  constructor(
    /** `Comment.value` */
    public value: Span,
    /** The parts of `value` that don't belong to the comment, in source order. */
    readonly gaps: Inline<Pinned<Vec<Span>>>,
    /** `value` without `gaps`. */
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): JoinedComment {
    return new JoinedComment(this.value, this.gaps.moved(), this.text.moved());
  }

  become(this: Pinned<JoinedComment>, other: JoinedComment): void {
    this.value = other.value;
    this.gaps.become(other.gaps);
    this.text.become(other.text);
  }

  /** `text` is the file's text. */
  static new(text: Bytes, value: Span, gaps: Pinned<Vec<Span>>): JoinedComment {
    const joined = pinned(new Buf(value.len()));
    let from: u32 = value.start;
    for (const gap of gaps.all()) {
      const [from2, to]: [usize, usize] = Span.before(from, gap).range();
      joined.add(from2 <= to && to <= text.length ? cut(text, from2, to) : NOTHING);
      from = gap.end;
    }
    const [from2, to]: [usize, usize] = Span.new(from, value.end).range();
    joined.add(from2 <= to && to <= text.length ? cut(text, from2, to) : NOTHING);
    return new JoinedComment(value, gaps.moved(), joined.moved());
  }

  getGaps(this: Pinned<JoinedComment>): Lasting<Span[]> {
    return this.gaps.all();
  }

  getText(this: Pinned<JoinedComment>): Bytes {
    return this.text.bytes();
  }

  /** Converts `offset`, a source offset that isn't in a gap, to an index into `JoinedComment.text`. */
  indexOf(this: Pinned<JoinedComment>, offset: u32): usize {
    const all = this.gaps.all();
    let sum: u32 = 0;
    for (const item of all) {
      if (item.end > offset) break;
      sum += item.len();
    }
    return Math.max(offset - ((this.value.start + sum) >>> 0), 0);
  }

  /**
   * Maps `part`, a range of `JoinedComment.text`, back to the source. An endpoint that falls on a gap maps to the
   * gap's end.
   */
  spanOf(this: Pinned<JoinedComment>, part: [usize, usize]): Span {
    const index = part[0];
    const start = (this.value.start + (index >>> 0)) >>> 0;
    const all = this.gaps.all();
    let sum: u32 = start;
    for (const item of all) sum = item.start <= sum ? (sum + item.len()) >>> 0 : sum;
    const partIndex = part[1];
    const start2 = (this.value.start + (partIndex >>> 0)) >>> 0;
    const spans = this.gaps.all();
    let offset: u32 = start2;
    for (const span of spans) offset = span.start <= offset ? (offset + span.len()) >>> 0 : offset;
    return Span.new(sum, offset);
  }
}

export class SyntaxError implements Value {
  constructor(
    /** Doesn't include the `Parsing error: ` prefix. */
    readonly message: Pinned<Buf>,
    /** 1-based, counted the way the package's parser counts lines: see `LineBreaks.position`. */
    readonly line: u32,
    /** 1-based. */
    readonly column: u32,
  ) {}
}

/** A file's language, with its parsed options. */
export class Dialect implements Value {
  constructor(
    readonly language: Language,
    readonly configured: DynAny,
  ) {}
}

/** The tree that `Language.parse` returned, or `null` if the file's language doesn't use `T` as its tree type. */
export function tree(self: File): Pinned<Tree> | null {
  const parsed2 = parsed(self);
  if (parsed2 === null) return null;
  const any_ = parsed2.tree;
  return any_ instanceof LintJsonTreeTreeAsAny ? any_.it : null;
}

/** The tree that `Language.parse` returned, or `null` if the file's language doesn't use `T` as its tree type. */
export function tree_Mdast(self: File): Pinned<Mdast> | null {
  const parsed2 = parsed(self);
  if (parsed2 === null) return null;
  const any_ = parsed2.tree;
  return any_ instanceof MdastAsAny ? any_.it : null;
}

export class ThrownLanguagesRejection {
  constructor(readonly error: Rejection) {}
}

export class ThrownLanguagesSyntaxError {
  constructor(readonly error: SyntaxError) {}
}
