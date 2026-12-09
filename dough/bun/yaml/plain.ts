import { ch } from "dough";
import { isAsciiAlphanumeric } from "../rust/bytes.ts";
import { Context, indentCmp } from "./positions.ts";
import type { Indent } from "./positions.ts";
import { ParseError, StringBuilder, StringRange, YamlStringKind } from "./strings.ts";
import { FirstChar, ScalarResolverCtx } from "./resolver.ts";
import { NodeScalarKind, Token } from "./nodes.ts";
import { Parser, inc, newline, peek, remainStartsWith } from "./documents.ts";
import { ScanOptions } from "./anchors.ts";
import { isAnyOrEofAt, isAtLineStart, isEof, isSWhiteOrBCharOrEofAt, skipSWhite } from "./skip.ts";
import { ThrownParseError } from "./strings.ts";

export function next(p: Parser): u8 {
  const pos = p.pos;
  if (pos < p.input.length) return p.input[pos];
  return 0;
}

function endOfAsciiWord(input: Uint8Array, from: usize): usize {
  let at = from;
  while (at < input.length && isAsciiAlphanumeric(input[at])) at++;
  return at;
}

export function foldLines(p: Parser): usize {
  let total: usize = 0;
  // labeled-switch loop
  let c: u32 = next(p);
  for (;;) {
    switch (c) {
      case ch("\r"):
        if (peek(p, 1) === 0x0a) inc(p, 1);
        c = 0x0a;
        continue;
      case ch("\n"):
        total++;
        newline(p);
        inc(p, 1);
        c = next(p);
        continue;
      case ch(" "): {
        let indent: Indent = 1;
        inc(p, 1);
        while (next(p) === 0x20) {
          inc(p, 1);
          indent++;
        }
        p.lineIndent = indent;
        if (next(p) === 0x09) p.tabAfterIndent = true;
        skipSWhite(p);
        c = next(p);
        continue;
      }
      case ch("\t"):
        // there's no indentation, but we still skip the whitespace
        p.tabAfterIndent = true;
        inc(p, 1);
        skipSWhite(p);
        c = next(p);
        continue;
      default:
        return total;
    }
  }
}

function stringBuilder(p: Parser): StringBuilder {
  const old = p.whitespaceBuf;
  p.whitespaceBuf = [];
  return new StringBuilder(p.input, old, { kind: YamlStringKind.Range, value: new StringRange(0, 0) });
}

export function scanPlainScalar(p: Parser, opts: ScanOptions): Token {
  const ctx = new ScalarResolverCtx(stringBuilder(p), false, null, opts.tag, 0, p.pos, p.line, p.lineIndent, false);
  // labeled-switch loop
  let c: u32 = next(p);
  for (;;) {
    switch (c) {
      case 0:
        if (!isEof(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        return ctx.done(p);
      case ch("-"):
        // [203] c-directives-end is line-starting at column 0.
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "---") && isAnyOrEofAt(p, " \t\n\r", 3)) return ctx.done(p);
        if (!ctx.resolved && ctx.strBuilder.len() === 0) {
          ctx.appendSource(p, ch("-"), p.pos);
          inc(p, 1);
          ctx.tryResolveNumber(p, FirstChar.Negative);
          c = next(p);
          continue;
        }
        ctx.appendSource(p, ch("-"), p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      case ch("."):
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "...") && isAnyOrEofAt(p, " \t\n\r", 3)) return ctx.done(p);
        if (!ctx.resolved && ctx.strBuilder.len() === 0) {
          const wide = peek(p, 1);
          if (wide === ch("n") || wide === ch("N") || wide === ch("i") || wide === ch("I")) {
            ctx.appendSource(p, ch("."), p.pos);
            inc(p, 1);
            ctx.tryResolveNumber(p, FirstChar.Dot);
            c = next(p);
            continue;
          }
          ctx.tryResolveNumber(p, FirstChar.Other);
          c = next(p);
          continue;
        }
        ctx.appendSource(p, ch("."), p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      case ch(":"):
        if (isSWhiteOrBCharOrEofAt(p, 1)) return ctx.done(p);
        if (p.context !== Context.BlockOut && p.context !== Context.BlockIn) {
          const wide = peek(p, 1);
          if (wide === ch(",") || wide === ch("[") || wide === ch("]") || wide === ch("{") || wide === ch("}")) return ctx.done(p);
        }
        ctx.appendSource(p, ch(":"), p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      case ch("#"):
        if (
          isAtLineStart(p) ||
          p.input[p.pos - 1] === ch(" ") ||
          p.input[p.pos - 1] === ch("\t") ||
          p.input[p.pos - 1] === ch("\r") ||
          p.input[p.pos - 1] === ch("\n")
        )
          return ctx.done(p);
        ctx.appendSource(p, ch("#"), p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      case ch(","):
      case ch("["):
      case ch("]"):
      case ch("{"):
      case ch("}"): {
        if (p.context !== Context.BlockIn && p.context !== Context.BlockOut) return ctx.done(p);
        const c2 = next(p);
        ctx.appendSource(p, c2, p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      }
      case ch(" "):
      case ch("\t"): {
        const c2 = next(p);
        ctx.appendSourceWhitespace(c2, p.pos);
        inc(p, 1);
        c = next(p);
        continue;
      }
      case ch("\r"):
        if (peek(p, 1) === 0x0a) inc(p, 1);
        c = 0x0a;
        continue;
      case ch("\n"): {
        newline(p);
        inc(p, 1);
        const lines = foldLines(p);
        const blockIndent = p.blockIndent;
        if (blockIndent !== null) {
          const cmp = indentCmp(p.lineIndent, blockIndent);
          if (cmp !== 1) {
            // end here. this is the start of a new value.
            return ctx.done(p);
          }
        }
        // clear the leading whitespace before the newline.
        ctx.strBuilder.clearWhitespace();
        if (lines === 0 && !isEof(p)) ctx.appendWhitespace(ch(" "));
        ctx.appendWhitespaceNTimes(ch("\n"), lines);
        c = next(p);
        continue;
      }
      default: {
        const c2 = next(p);
        if (ctx.resolved || ctx.strBuilder.len() !== 0) {
          const start = p.pos;
          ctx.appendSource(p, c2, start);
          p.pos = endOfAsciiWord(p.input, start + 1);
          ctx.strBuilder.appendMoreSource(start + 1, p.pos);
          c = next(p);
          continue;
        }
        switch (c) {
          case ch("n"): {
            const nStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "ull")) {
              ctx.resolve({ kind: NodeScalarKind.Null }, nStart, "null");
              inc(p, 3);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, nStart);
            c = next(p);
            continue;
          }
          case ch("N"): {
            const nStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "ull")) {
              ctx.resolve({ kind: NodeScalarKind.Null }, nStart, "Null");
              inc(p, 3);
              c = next(p);
              continue;
            }
            if (remainStartsWith(p, "ULL")) {
              ctx.resolve({ kind: NodeScalarKind.Null }, nStart, "NULL");
              inc(p, 3);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, nStart);
            c = next(p);
            continue;
          }
          case ch("~"): {
            const start = p.pos;
            inc(p, 1);
            ctx.resolve({ kind: NodeScalarKind.Null }, start, "~");
            c = next(p);
            continue;
          }
          case ch("t"): {
            const tStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "rue")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, "true");
              inc(p, 3);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, tStart);
            c = next(p);
            continue;
          }
          case ch("T"): {
            const tStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "rue")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, "True");
              inc(p, 3);
              c = next(p);
              continue;
            }
            if (remainStartsWith(p, "RUE")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, "TRUE");
              inc(p, 3);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, tStart);
            c = next(p);
            continue;
          }
          case ch("f"): {
            const fStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "alse")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, "false");
              inc(p, 4);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, fStart);
            c = next(p);
            continue;
          }
          case ch("F"): {
            const fStart = p.pos;
            inc(p, 1);
            if (remainStartsWith(p, "alse")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, "False");
              inc(p, 4);
              c = next(p);
              continue;
            }
            if (remainStartsWith(p, "ALSE")) {
              ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, "FALSE");
              inc(p, 4);
              c = next(p);
              continue;
            }
            ctx.appendSource(p, c2, fStart);
            c = next(p);
            continue;
          }
          case ch("-"):
            ctx.appendSource(p, ch("-"), p.pos);
            inc(p, 1);
            ctx.tryResolveNumber(p, FirstChar.Negative);
            c = next(p);
            continue;
          case ch("+"):
            ctx.appendSource(p, ch("+"), p.pos);
            inc(p, 1);
            ctx.tryResolveNumber(p, FirstChar.Positive);
            c = next(p);
            continue;
          default: {
            if (c >= ch("0") && c <= ch("9")) {
              ctx.tryResolveNumber(p, FirstChar.Other);
              c = next(p);
              continue;
            }
            if (c === ch(".")) {
              const wide = peek(p, 1);
              if (wide === ch("n") || wide === ch("N") || wide === ch("i") || wide === ch("I")) {
                ctx.appendSource(p, ch("."), p.pos);
                inc(p, 1);
                ctx.tryResolveNumber(p, FirstChar.Dot);
                c = next(p);
                continue;
              }
              ctx.tryResolveNumber(p, FirstChar.Other);
              c = next(p);
              continue;
            }
            const start = p.pos;
            inc(p, 1);
            ctx.appendSource(p, c2, start);
            c = next(p);
            continue;
          }
        }
      }
    }
  }
}
