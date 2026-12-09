"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, startsWithText } from "../../../rust/bytes.ts";
import { isAlphanumericChar } from "../../../rust/texts.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, split, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespace, trimUnicodeWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { lines, trimEndWith, trimStartWith } from "../../model/bstr/ext-slice.ts";
import { decode } from "../../model/bstr/utf8.ts";
import { Flavor, type JsdocTag, Outline, type Range } from "../../sema/check/jsdoc.ts";

/**
 * The file's `/** * /` comments, as oxc_jsdoc reads them. This call is free, because they're parsed lazily on the
 * first lookup.
 */
export function jsdoc(self: File): File {
  return self;
}

/** Empty if `span` is out of bounds. */
export function slice(text: Bytes, span: Span): Bytes {
  const [from, to]: [usize, usize] = span.range();
  return from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
}

function spanOf(range: Range): Span {
  return Span.new(range.start, range.end);
}

/** The comment whose `/**` is at `start`. */
export function jsDocsAt(self: File, start: u32): JSDoc | null {
  self.lazy.jsdoc ??= Outline.read(self.hir.text, self.hir.comments, Flavor.Oxc, () => false);
  const outline = self.lazy.jsdoc;
  const index = outline.indexAt(start);
  if (index === null) return null;
  if (index >= outline.comments.length) return null;
  const comment = outline.comments.room[index];
  return new JSDoc(self.hir.text, outline.tagsOf(index), Span.new(comment.start, comment.end));
}

export class JSDoc implements Value {
  constructor(
    readonly text: Bytes,
    readonly tags: Lasting<JsdocTag[]>,
    readonly commentSpan: Span,
  ) {}

  /** `JSDoc.span`: everything between the `/**` and `* /`. */
  span(): Span {
    return this.commentSpan.shrink(3, 2);
  }

  /** `/*** /`, `/***** /`, which oxc doesn't treat as JSDoc comments. */
  isAllAsterisks(): boolean {
    "use inline";
    return slice(this.text, this.span()).every(x => x === ch("*"));
  }

  /** `JSDoc.comment`: everything before the first tag. */
  comment(): JSDocCommentPart {
    const span = this.span();
    const end = this.tags.length > 0 ? this.tags[0].at : span.end;
    return JSDocCommentPart.new(this.text, span.start, end);
  }
}

export class JSDocTag implements Value {
  constructor(
    readonly kind: JSDocTagKindPart,
    public text: Bytes,
    readonly row: JsdocTag,
  ) {}

  /** `@kind comment` */
  comment(this: Pinned<JSDocTag>): JSDocCommentPart {
    "use inline";
    return JSDocCommentPart.new(this.text, this.row.nameEnd, this.row.end);
  }

  /** `@kind {type}` */
  type(this: Pinned<JSDocTag>): JSDocTagTypePart | null {
    const ty = this.row.ty;
    const span = spanOf(ty);
    const raw = slice(this.text, span);
    return ty.isSome() ? new JSDocTagTypePart(raw) : null;
  }

  /** `@kind {type} comment` */
  typeComment(this: Pinned<JSDocTag>): [JSDocTagTypePart | null, JSDocCommentPart] {
    const row = this.row;
    const start = row.ty.isNone() ? row.nameEnd : row.ty.end;
    const comment = JSDocCommentPart.new(this.text, start, row.end);
    return [this.type(), comment];
  }

  /** `@kind {type} name comment` */
  typeNameComment(this: Pinned<JSDocTag>): [JSDocTagTypePart | null, JSDocTagTypeNamePart | null, JSDocCommentPart] {
    const row = this.row;
    const span = spanOf(row.name);
    const raw = slice(this.text, span);
    const name = row.name.isSome() ? new JSDocTagTypeNamePart(startsWithText(raw, "[") && endsWithText(raw, "]"), raw) : null;
    const comment = JSDocCommentPart.new(this.text, row.text, row.end);
    return [this.type(), name, comment];
  }

  /** `@kind{type}`. Not in oxc_jsdoc. The formatter needs it. */
  hasNoSpaceBeforeType(this: Pinned<JSDocTag>): boolean {
    "use inline";
    const at = this.row.nameEnd;
    return at < this.text.length && this.text[at] === ch("{");
  }
}

/** `@kind` */
export class JSDocTagKindPart implements Value {
  constructor(readonly raw: Bytes) {}

  /** Without the `@`. */
  parsed(): Bytes {
    "use inline";
    return 1 <= this.raw.length ? cut(this.raw, 1) : NOTHING;
  }
}

/** `{type}` */
export class JSDocTagTypePart implements Value {
  constructor(readonly raw: Bytes) {}

  /** Without the braces and the whitespace just inside them. */
  parsed(): Bytes {
    const end = Math.max(this.raw.length - 1, 0);
    return trimUnicodeWhitespace(1 <= end && end <= this.raw.length ? cut(this.raw, 1, end) : NOTHING);
  }
}

/** `name`, `[name]`, `[name = default]` */
export class JSDocTagTypeNamePart implements Value {
  constructor(
    /** True if it's in brackets. */
    readonly optional: boolean,
    readonly raw: Bytes,
  ) {}

  /** Just the name. */
  parsed(): Bytes {
    if (!this.optional) return this.raw;
    const inner = trimStartWith(this.raw, c => c === ch("["));
    const inner2 = trimUnicodeWhitespace(trimEndWith(inner, c => c === ch("]")));
    const parts = splitOnceChar(inner2, ch("="));
    return parts !== null ? trimUnicodeWhitespace(parts[0]) : inner2;
  }
}

/** Strips a comment line's leading `*`. `*word*` at the start of a line is emphasis, so that `*` stays. */
function withoutStar(trimmed: Bytes): Bytes | null {
  const rest = stripPrefix(trimmed, "*");
  if (rest === null) return null;
  const first = decode(rest)[0];
  const isEmphasis = first !== null && (isAlphanumericChar(first) || first === ch("_"));
  return !isEmphasis ? rest : null;
}

/** A description's source text, including the `*` at the start of each line. */
export class JSDocCommentPart implements Value {
  constructor(readonly raw: Bytes) {}

  static new(text: Bytes, start: u32, end: u32): JSDocCommentPart {
    "use inline";
    const span = Span.new(start, end);
    const raw = slice(text, span);
    return new JSDocCommentPart(raw);
  }

  /** Strips the `*` at the start of each line, the whitespace around each line, and empty lines. */
  parsed(): Buf {
    const isMultiline = containsChar(this.raw, 10);
    const iterator = split(this.raw, letters("\n"));
    const out = pinned(new Buf());
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const trimmed = trimUnicodeWhitespace(line);
      const rest = withoutStar(trimmed);
      const it = rest !== null && isMultiline ? trimUnicodeWhitespaceStart(rest) : trimmed;
      if (it.length === 0) continue;
      const i = count++;
      if (i > 0) out.push(ch("\n"));
      out.add(it);
    }
    return out.moved();
  }

  /**
   * Strips the `*` at the start of each line, but keeps empty lines, indentation after `* `, and two trailing spaces
   * on a line.
   */
  parsedPreservingWhitespace(): Buf {
    if (!containsChar(this.raw, 10)) return Buf.of(trimUnicodeWhitespace(this.raw));
    const result = pinned(new Buf(this.raw.length));
    const iterator = pinned(lines(this.raw));
    let count = 0;
    for (let line = iterator.next(); line !== null; line = iterator.next()) {
      const i = count++;
      if (i > 0) result.push(10);
      const trimmed = trimUnicodeWhitespace(line);
      const rest = withoutStar(trimmed);
      const content = rest !== null ? (stripPrefix(rest, " ") ?? rest) : trimmed;
      result.add(content);
      // Two spaces at the end of a line are a line break in Markdown.
      if (endsWithText(line, "  ") && content.length !== 0) result.addShort(0x2020n, 2);
    }
    return result.moved();
  }

  /** `parsed().isEmpty()`, without the allocation. */
  isEmpty(): boolean {
    const isMultiline = containsChar(this.raw, 10);
    const iterator = split(this.raw, letters("\n"));
    const isMultiline2 = containsChar(this.raw, 10);
    const iterator2 = split(this.raw, letters("\n"));
    let found: Bytes | null = null;
    for (let line = iterator2.iteratorNext(); line !== null; line = iterator2.iteratorNext()) {
      const trimmed = trimUnicodeWhitespace(line);
      const rest = withoutStar(trimmed);
      const bytes = rest !== null && isMultiline2 ? trimUnicodeWhitespaceStart(rest) : trimmed;
      if (bytes.length === 0) continue;
      found = bytes;
      break;
    }
    return found === null;
  }
}

// From src/lint/ast/jsdoc.rs:
// The names, fields and shapes match the oxc_jsdoc crate, which oxlint and oxfmt use to read comments, so code ported
// from them stays a straight port. How each part's text is processed follows `oxc_jsdoc`, which is MIT licensed.
// `bun_sema::check::jsdoc` locates the parts, once per file.
