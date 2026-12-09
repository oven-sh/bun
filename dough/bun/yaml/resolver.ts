import { ch, u64 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import { Err } from "../rust/core.ts";
import { parseDouble, parseUnsigned } from "../rust/numbers.ts";
import { Context } from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { StringBuilder, yamlStringLen } from "./strings.ts";
import type { YamlString } from "./strings.ts";
import { NodeScalarKind, NodeTagKind, ScalarInit, ScalarStyleKind, Token, TokenScalar } from "./nodes.ts";
import type { NodeScalar, NodeTag } from "./nodes.ts";
import { Parser, inc, peek, remainStartsWith, slice } from "./documents.ts";
import { next } from "./plain.ts";

export const enum FirstChar {
  Positive,
  Negative,
  Dot,
  Other,
}

export class ScalarResolverCtx implements Value {
  constructor(
    readonly strBuilder: StringBuilder,
    public resolved: boolean,
    public scalar: NodeScalar | null,
    readonly tag: NodeTag,
    public resolvedScalarLen: usize,
    readonly start: Pos,
    public line: Line,
    public lineIndent: Indent,
    public multiline: boolean,
  ) {}

  done(this: Own<ScalarResolverCtx>, parser: Parser): Token {
    const { multiline, start, lineIndent, line, resolvedScalarLen, scalar: scalarOpt } = this;
    let scalar: TokenScalar;
    scalar2: {
      const scalarStr: YamlString = this.strBuilder.done(parser);
      if (scalarOpt !== null) {
        if (yamlStringLen(scalarStr) === resolvedScalarLen) {
          scalar = new TokenScalar(scalarOpt, { kind: ScalarStyleKind.Plain, multiline });
          break scalar2;
        }
      }
      scalar = new TokenScalar({ kind: NodeScalarKind.String, value: scalarStr }, { kind: ScalarStyleKind.Plain, multiline });
      break scalar2;
    }
    return Token.scalar(new ScalarInit(start, lineIndent, line, scalar));
  }

  checkAppend(parser: Parser): void {
    if (this.strBuilder.len() === 0) {
      this.lineIndent = parser.lineIndent;
      this.line = parser.line;
      return;
    }
    if (this.line !== parser.line) {
      this.multiline = true;
      return;
    }
  }

  appendSource(parser: Parser, unit: u8, pos: Pos): void {
    this.checkAppend(parser);
    this.strBuilder.appendSource(unit, pos);
  }

  appendSourceWhitespace(unit: u8, pos: Pos): void {
    this.strBuilder.appendSourceWhitespace(unit, pos);
  }

  appendUnknownSourceSlice(parser: Parser, off: Pos, end: Pos): void {
    for (let pos = off; pos < end; pos++) {
      const pos2 = pos;
      const unit = parser.input[pos2];
      if (unit === ch(" ") || unit === ch("\t") || unit === ch("\r") || unit === ch("\n")) {
        this.strBuilder.appendSourceWhitespace(unit, pos2);
      } else {
        this.checkAppend(parser);
        this.strBuilder.appendSource(unit, pos2);
      }
    }
  }

  appendWhitespace(unit: u8): void {
    this.strBuilder.appendWhitespace(unit);
  }

  appendWhitespaceNTimes(unit: u8, n: usize): void {
    if (n === 0) return;
    this.strBuilder.appendWhitespaceNTimes(unit, n);
  }

  resolve(scalar: Own<NodeScalar>, off: Pos, text: string): void {
    const text2 = text;
    this.strBuilder.appendExpectedSourceSlice(off, off + text2.length, bytesOf(text2));
    this.resolved = true;
    const tag = this.tag;
    switch (tag.kind) {
      case NodeTagKind.None:
        this.resolvedScalarLen = this.strBuilder.len();
        this.scalar = scalar;
        break;
      case NodeTagKind.NonSpecific:
        break;
      case NodeTagKind.Bool:
        if (scalar.kind === NodeScalarKind.Boolean) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar;
        }
        break;
      case NodeTagKind.Int:
        if (scalar.kind === NodeScalarKind.Number) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar;
        }
        break;
      case NodeTagKind.Float:
        if (scalar.kind === NodeScalarKind.Number) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar;
        }
        break;
      case NodeTagKind.Null:
        if (scalar.kind === NodeScalarKind.Null) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar;
        }
        break;
      case NodeTagKind.Str:
        break;
      case NodeTagKind.Verbatim:
      case NodeTagKind.Unknown:
        break;
    }
  }

  tryResolveNumber(parser: Parser, firstChar: FirstChar): void {
    const nan = NaN;
    const inf = Infinity;
    if (firstChar === FirstChar.Dot) {
      const wide = next(parser);
      switch (wide) {
        case ch("n"): {
          const nStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "an")) {
            this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, "nan");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("n"), nStart);
          return;
        }
        case ch("N"): {
          const nStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "aN")) {
            this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, "NaN");
            inc(parser, 2);
            return;
          }
          if (remainStartsWith(parser, "AN")) {
            this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, "NAN");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("N"), nStart);
          return;
        }
        case ch("i"): {
          const iStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "nf")) {
            this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, "inf");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("i"), iStart);
          return;
        }
        case ch("I"): {
          const iStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "nf")) {
            this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, "Inf");
            inc(parser, 2);
            return;
          }
          if (remainStartsWith(parser, "NF")) {
            this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, "INF");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("I"), iStart);
          return;
        }
      }
    } else if (firstChar === FirstChar.Negative || firstChar === FirstChar.Positive) {
      if (next(parser) === 0x2e && (peek(parser, 1) === 0x69 || peek(parser, 1) === 0x49)) {
        this.appendSource(parser, ch("."), parser.pos);
        inc(parser, 1);
        const wide = next(parser);
        if (wide === ch("i")) {
          const iStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "nf")) {
            this.resolve({ kind: NodeScalarKind.Number, value: firstChar === FirstChar.Negative ? -inf : inf }, iStart, "inf");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("i"), iStart);
          return;
        }
        if (wide === ch("I")) {
          const iStart = parser.pos;
          inc(parser, 1);
          if (remainStartsWith(parser, "nf")) {
            this.resolve({ kind: NodeScalarKind.Number, value: firstChar === FirstChar.Negative ? -inf : inf }, iStart, "Inf");
            inc(parser, 2);
            return;
          }
          if (remainStartsWith(parser, "NF")) {
            this.resolve({ kind: NodeScalarKind.Number, value: firstChar === FirstChar.Negative ? -inf : inf }, iStart, "INF");
            inc(parser, 2);
            return;
          }
          this.appendSource(parser, ch("I"), iStart);
          return;
        }
        return;
      }
    }
    const start = parser.pos;
    let decimal: boolean = next(parser) === 0x2e;
    let x: boolean = false;
    let o: boolean = false;
    let e: boolean = false;
    let plus: boolean = false;
    let minus: boolean = false;
    let hex: boolean = false;
    // For Negative/Positive the sign was consumed by the caller; the first
    // body char (digit or `.`) is at `pos`. For Other/Dot the caller left
    // `pos` at the first body char too. Either way, advance past it so the
    // loop starts at the second body char with the `decimal`/digit flags
    // already reflecting the first.
    if ((firstChar !== FirstChar.Negative && firstChar !== FirstChar.Positive) || decimal) inc(parser, 1);
    let first: boolean = true;
    // labeled-switch loop
    let c: u32 = next(parser);
    let it: [Pos, boolean];
    end: for (;;) {
      switch (c) {
        case ch(" "):
        case ch("\t"):
        case 0:
        case ch("\n"):
        case ch("\r"):
        case ch(":"):
          if (first && (firstChar === FirstChar.Positive || firstChar === FirstChar.Negative)) {
            it = [parser.pos, false];
            break end;
          }
          it = [parser.pos, true];
          break end;
        case ch(","):
        case ch("]"):
        case ch("}"):
          if (parser.context === Context.FlowIn || parser.context === Context.FlowKey) {
            it = [parser.pos, true];
            break end;
          }
          it = [parser.pos, false];
          break end;
        case ch("0"): {
          const wasFirst = first;
          first = false;
          inc(parser, 1);
          if (wasFirst) {
            const c2 = next(parser);
            if (c2 === ch("b") || c2 === ch("B")) {
              it = [parser.pos, false];
              break end;
            }
            c = c2;
            continue;
          }
          c = next(parser);
          continue;
        }
        default:
          if (c >= ch("1") && c <= ch("9")) {
            first = false;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch("e") || c === ch("E")) {
            first = false;
            if (e) hex = true;
            e = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if ((c >= ch("a") && c <= ch("d")) || c === ch("f") || (c >= ch("A") && c <= ch("D")) || c === ch("F")) {
            hex = true;
            if (first) {
              if (c === 0x62 || c === 0x42) {
                it = [parser.pos, false];
                break end;
              }
            }
            first = false;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch("x")) {
            first = false;
            if (x) {
              it = [parser.pos, false];
              break end;
            }
            x = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch("o")) {
            first = false;
            if (o) {
              it = [parser.pos, false];
              break end;
            }
            o = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch(".")) {
            first = false;
            if (decimal) {
              it = [parser.pos, false];
              break end;
            }
            decimal = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch("+")) {
            first = false;
            if (x) {
              it = [parser.pos, false];
              break end;
            }
            plus = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          if (c === ch("-")) {
            first = false;
            if (minus) {
              it = [parser.pos, false];
              break end;
            }
            minus = true;
            inc(parser, 1);
            c = next(parser);
            continue;
          }
          it = [parser.pos, false];
          break end;
      }
    }
    const [end2, valid] = it;
    this.appendUnknownSourceSlice(parser, start, end2);
    if (!valid) return;
    const lexed = slice(parser, start, end2);
    let scalar: NodeScalar;
    scalar2: {
      if (x || o || hex) {
        let unsigned: u64;
        const unsignedRadix0 = parseUnsignedRadix0(lexed);
        if (!(unsignedRadix0 instanceof Err)) {
          unsigned = unsignedRadix0;
        } else {
          return;
        }
        scalar = { kind: NodeScalarKind.Number, value: Number(unsigned) };
        break scalar2;
      }
      // [10.2.1.4] Core schema float/int regex. The lexer loop above is
      // permissive (accepts `+`/`-`/`e`/`.` at any position) and
      // `wtf::parse_double` prefix-parses, so `1+1` would resolve as 1.
      // Validate the consumed slice matches the schema before parsing.
      if (!isCoreSchemaNumber(lexed, firstChar)) return;
      let float: number;
      const doubleGeneric = parseDoubleGeneric(lexed);
      if (!(doubleGeneric instanceof Err)) {
        float = doubleGeneric;
      } else {
        return;
      }
      scalar = { kind: NodeScalarKind.Number, value: float };
      break scalar2;
    }
    this.resolved = true;
    const tag = this.tag;
    if (tag.kind === NodeTagKind.None || tag.kind === NodeTagKind.Float || tag.kind === NodeTagKind.Int) {
      this.resolvedScalarLen = this.strBuilder.len();
      if (firstChar === FirstChar.Negative) if (scalar.kind === NodeScalarKind.Number) scalar.value = -scalar.value;
      this.scalar = scalar;
    }
  }
}

/**
 * [10.2.1.4] Core schema int/float pattern. The slice may already have had a
 * leading `.` or `+`/`-` consumed by the caller before `start` was captured;
 * `first_char` carries that.
 *   `[-+]? ( \. [0-9]+ | [0-9]+ ( \. [0-9]* )? ) ( [eE] [-+]? [0-9]+ )?`
 */
function isCoreSchemaNumber(s: Uint8Array, firstChar: FirstChar): boolean {
  let i: usize = 0;
  const len = s.length;
  const at = (j: usize): u32 => s[j];
  const isDigit = (c: u32): boolean => c >= 0x30 && c <= 0x39;
  // Mantissa: \. [0-9]+  |  [0-9]+ ( \. [0-9]* )?
  let sawLeadingDot = firstChar === FirstChar.Dot;
  if (!sawLeadingDot) {
    let holds = false;
    if (i < len && at(i) === 0x2e) {
      i++;
      holds = true;
    }
    sawLeadingDot = holds;
  }
  if (sawLeadingDot) {
    if (i >= len || !isDigit(at(i))) return false;
    while (i < len && isDigit(at(i))) i++;
  } else {
    if (i >= len || !isDigit(at(i))) return false;
    while (i < len && isDigit(at(i))) i++;
    if (i < len && at(i) === 0x2e) {
      i++;
      while (i < len && isDigit(at(i))) i++;
    }
  }
  // Optional exponent: [eE] [-+]? [0-9]+
  if (i < len) {
    const c = at(i);
    if (c === ch("e") || c === ch("E")) {
      i++;
      if (i < len) {
        const c2 = at(i);
        if (c2 === ch("+") || c2 === ch("-")) i++;
      }
      if (i >= len || !isDigit(at(i))) return false;
      while (i < len && isDigit(at(i))) i++;
    }
  }
  return i === len;
}

/**
 * Port of `bun.jsc.wtf.parseDouble(slice)` over an encoding-generic slice.
 * `bun_core::wtf::parse_double` takes `&[u8]`; for `Utf8`/`Latin1` we narrow
 * via `Enc::key_bytes` (identity). For `Utf16` the lexer guarantees the
 * slice is ASCII-only, so it is narrowed via
 * [`bun_core::strings::narrow_ascii_u16`].
 */
function parseDoubleGeneric(s: Uint8Array): number | Err<undefined> {
  const it = parseDouble(s);
  return it !== null ? it : new Err<undefined>(undefined);
}

/**
 * Parses a `u64` from an encoding-generic slice with radix
 * auto-detection: `0x`/`0X` (hex), `0o`/`0O` (oct), `0b`/`0B`
 * (bin), else decimal; `_` is a digit separator. Utf8/Latin1 narrow via
 * `Enc::key_bytes`; Utf16 narrows via [`bun_core::strings::narrow_ascii_u16`].
 */
function parseUnsignedRadix0(s: Uint8Array): u64 | Err<undefined> {
  const it = parseUnsigned(s, 0);
  return it !== null ? it : new Err<undefined>(undefined);
}
