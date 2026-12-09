"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../rust/core.ts";
import { fromU32, saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch } from "dough";
import { charAndSize } from "../../bun-core/string/index.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { Span } from "../span.ts";

/**
 * ESLint's `CodeUnit`. One UTF-16 code unit of a string literal's or template token's value, and
 * the part of the source text that produces it.
 *
 * `start` and `end` are offsets **in bytes** from the start of the literal or token, including its
 * delimiter. Upstream's are in UTF-16 code units.
 *
 * The two halves of a surrogate pair that come from one source character or from one `\u{..}` have
 * the same range: that character's or escape sequence's.
 */
export class CharInfo implements Value {
  constructor(
    readonly codeUnit: u16,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

class Reader implements Value {
  constructor(
    readonly source: Bytes,
    public at: usize,
    readonly units: Inline<Pinned<Vec<CharInfo>>>,
  ) {}

  /** Starts at the character after the opening delimiter. */
  static new(source: Bytes): Reader {
    "use inline";
    return new Reader(source, 1, roomy<CharInfo>(Math.max(source.length - 2, 0)));
  }

  /** Adds the code units of `c`, whose source runs from `start` to the current position. */
  push(this: Pinned<Reader>, start: usize, c: u32): void {
    const start2 = start >>> 0;
    const end = this.at >>> 0;
    if (c >= 0x10000) {
      const c2 = c - 0x10000;
      const codeUnit = 55296 + (c2 >>> 10);
      this.units.push(new CharInfo(codeUnit & 0xffff, start2, end));
      const codeUnit2 = 56320 + (c2 & 0x3ff);
      this.units.push(new CharInfo(codeUnit2 & 0xffff, start2, end));
      return;
    }
    this.units.push(new CharInfo(c & 0xffff, start2, end));
  }

  /** Reads at most `max` digits in base `radix`. */
  digits(this: Pinned<Reader>, radix: u32, max: usize): u32 {
    let value: u32 = 0;
    for (let i = 0; i < max; i++) {
      const at = this.at;
      const digit = at < this.source.length ? toDigit(this.source[at], radix) : null;
      if (digit === null) break;
      value = saturatingAddU32(saturatingMulU32(value, radix), digit);
      this.at++;
    }
    return value;
  }

  /** Reads the `{41}` of `\u{41}`. */
  bracedCodePoint(this: Pinned<Reader>): u32 | null {
    const start = this.at;
    if (start < this.source.length && this.source[start] === ch("{")) {
      this.at++;
      const c = this.digits(16, USIZE_MAX);
      if (this.at > start + 1 && this.at < this.source.length && this.source[this.at] === ch("}") && c <= 0x10ffff) {
        this.at++;
        return c;
      }
    }
    this.at = start;
    return null;
  }

  /** Reads an escape sequence or a line continuation. The current position is the backslash. */
  escape(this: Pinned<Reader>): void {
    const start = this.at;
    const [c, size]: [i32, usize] = charAndSize(this.source, start + 1);
    this.at = start + 1 + size;
    const first = fromU32(c >>> 0);
    if (first === null) return;
    let c2: u32;
    if (first !== null && first === ch("b")) {
      c2 = 8;
    } else if (first !== null && first === ch("f")) {
      c2 = 12;
    } else if (first !== null && first === ch("n")) {
      c2 = 10;
    } else if (first !== null && first === ch("r")) {
      c2 = 13;
    } else if (first !== null && first === ch("t")) {
      c2 = 9;
    } else if (first !== null && first === ch("v")) {
      c2 = 11;
    } else if (first !== null && first === ch("x")) {
      c2 = this.digits(16, 2);
    } else if (first !== null && first === ch("u")) {
      const c = this.bracedCodePoint();
      if (c !== null) c2 = c;
      else c2 = this.digits(16, 4);
    } else {
      if (first !== null && first === 13) {
        const at = this.at;
        if (at < this.source.length && this.source[at] === 10) this.at++;
        // The text ends with the backslash.
        return;
      }
      if (first !== null && (first === 10 || first === 8232 || first === 8233)) return;
      if (first !== null && first >= ch("0") && first <= ch("7")) {
        this.at--;
        c2 = this.digits(8, first <= ch("3") ? 3 : 2);
      } else {
        c2 = first;
      }
    }
    this.push(start, c2);
  }

  /** Reads an unescaped character. */
  character(this: Pinned<Reader>): void {
    "use inline";
    const start = this.at;
    const [c, size]: [i32, usize] = charAndSize(this.source, start);
    this.at += size;
    this.push(start, c >>> 0);
  }
}

/**
 * ESLint's `parseStringLiteral`. `source` is the literal including its quotes. The result has one
 * element for each UTF-16 code unit of the literal's value. For a pattern passed to `RegExp`,
 * `regex::Node.utf16Start` and `utf16End` are indices into it.
 */
export function parseStringLiteral(source: Bytes): Vec<CharInfo> {
  const reader = pinned(Reader.new(source));
  const quote = source.length > 0 ? source[0] : null;
  for (;;) {
    const at = reader.at;
    if (at >= source.length) break;
    const c = source[at];
    if (quote === c) break;
    if (c === ch("\\")) reader.escape();
    else reader.character();
  }
  return reader.units.moved();
}

/**
 * ESLint's `parseTemplateToken`. `source` is a template token including its delimiters `` ` ``,
 * `${` and `}`, or a template literal without substitutions. The result has one element for each
 * UTF-16 code unit of the cooked value.
 */
export function parseTemplateToken(source: Bytes): Vec<CharInfo> {
  const reader = pinned(Reader.new(source));
  for (;;) {
    const start = reader.at;
    const bytes = start <= source.length ? cut(source, start) : NOTHING;
    if (
      bytes.length === 0 ||
      (bytes.length >= 1 && bytes[0] === ch("`")) ||
      (bytes.length >= 2 && bytes[0] === ch("$") && bytes[1] === ch("{"))
    )
      break;
    if (bytes.length >= 1 && bytes[0] === ch("\\")) {
      reader.escape();
    } else if (bytes.length >= 1 && bytes[0] === 13) {
      const rest: Bytes = cut(bytes, 1);
      reader.at += rest.length > 0 && rest[0] === 10 ? 2 : 1;
      reader.push(start, 10);
    } else {
      reader.character();
    }
  }
  return reader.units.moved();
}

/**
 * Maps parts of the value of a string literal, or of a template without substitutions, to their
 * source spans. It's for a pattern passed to `RegExp`.
 */
export class LiteralSourceMap implements Value {
  constructor(
    /** The literal's start offset. */
    readonly start: u32,
    readonly units: Pinned<Vec<CharInfo>>,
  ) {}

  /** `None` for any other expression. */
  static new(literal: Expr): LiteralSourceMap | null {
    const kind = literal.kind();
    let units: Pinned<Vec<CharInfo>>;
    if (kind.kind === ExprKindTag.String) {
      units = parseStringLiteral(literal.text());
    } else if (kind.kind === ExprKindTag.Template && kind.value.getExprs().isEmpty(Expr)) {
      units = parseTemplateToken(literal.text());
    } else {
      return null;
    }
    return new LiteralSourceMap(literal.span().start, units);
  }

  /**
   * The source span of the value's UTF-16 code units from `start` to `end`, which come from
   * `regex::Node::utf16_start` and `utf16_end`. `None` if the range is empty.
   */
  span(start: u32, end: u32): Span | null {
    if (start >= this.units.length) return null;
    const first = this.units.room[start];
    if (end < 1) return null;
    const at = end - 1;
    if (at >= this.units.length) return null;
    const last = this.units.room[at];
    return start < end ? Span.new((this.start + first.start) >>> 0, (this.start + last.end) >>> 0) : null;
  }
}
