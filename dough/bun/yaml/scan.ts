import { ch, latin1 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import { Context, SourceToken, SourceTokenKind } from "./positions.ts";
import type { Indent, Pos } from "./positions.ts";
import { ParseError, StringRange, StringRangeStart } from "./strings.ts";
import { AnchorInit, NodeScalarKind, NodeTagKind, ScalarStyleKind, TagInit, Token, TokenDataKind } from "./nodes.ts";
import type { NodeTag } from "./nodes.ts";
import { Parser, inc, newline, peek, remainStartsWith, tokenInit, unexpectedToken } from "./documents.ts";
import { ScanOptions } from "./anchors.ts";
import { next, scanPlainScalar } from "./plain.ts";
import { scanFoldedScalar, scanLiteralScalar } from "./block.ts";
import { scanDoubleQuotedScalar, scanSingleQuotedScalar } from "./quoted.ts";
import {
  eqAscii,
  isAtLineStart,
  isBCharOrEof,
  isEof,
  isSWhiteOrBCharOrEofAt,
  parserIsNsTagChar,
  skipNsTagChars,
  skipNsUriChars,
  stringRange,
  trySkipChar,
  trySkipNsAnchorChars,
  trySkipNsTagChars,
  trySkipNsWordChars,
} from "./skip.ts";
import { ThrownParseError } from "./strings.ts";

const BYTES_BOOL = bytesOf("bool");
const BYTES_INT = bytesOf("int");
const BYTES_FLOAT = bytesOf("float");
const BYTES_NULL = bytesOf("null");
const BYTES_STR = bytesOf("str");

function scanTagProperty(p: Parser): Token {
  const start = p.pos;
  // already at '!'
  inc(p, 1);
  const wide = next(p);
  switch (wide) {
    case 0:
    case ch(" "):
    case ch("\t"):
    case ch("\n"):
    case ch("\r"):
      // c-non-specific-tag / primary tag handle
      return Token.tag(new TagInit(start, p.lineIndent, p.line, { kind: NodeTagKind.NonSpecific }));
    case ch("<"): {
      // c-verbatim-tag
      inc(p, 1);
      let prefix: StringRange;
      prefix2: {
        if (next(p) === 0x21) {
          inc(p, 1);
          const range = stringRange(p);
          skipNsUriChars(p);
          prefix = range.end(p.pos);
          break prefix2;
        }
        const len = parserIsNsTagChar(p);
        if (len !== null) {
          const range = stringRange(p);
          inc(p, len);
          skipNsUriChars(p);
          prefix = range.end(p.pos);
          break prefix2;
        }
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
      }
      trySkipChar(p, ch(">"));
      return Token.tag(new TagInit(start, p.lineIndent, p.line, { kind: NodeTagKind.Verbatim, value: prefix }));
    }
    case ch("!"): {
      // c-ns-shorthand-tag / secondary tag handle
      inc(p, 1);
      const range = stringRange(p);
      trySkipNsTagChars(p);
      // s-separate
      const wide2 = next(p);
      if (wide2 !== 0 && wide2 !== ch(" ") && wide2 !== ch("\t") && wide2 !== ch("\r") && wide2 !== ch("\n")) {
        if (wide2 === ch(",") || wide2 === ch("[") || wide2 === ch("]") || wide2 === ch("{") || wide2 === ch("}")) {
          if (p.context === Context.BlockOut || p.context === Context.BlockIn) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        } else {
          throw new ThrownParseError(ParseError.UnexpectedCharacter);
        }
      }
      const shorthand = range.end(p.pos);
      const tag: NodeTag = shorthandToTag(p, shorthand);
      return Token.tag(new TagInit(start, p.lineIndent, p.line, tag));
    }
    default: {
      // c-ns-shorthand-tag / named tag handle
      let range: StringRangeStart = stringRange(p);
      const off = range.off;
      trySkipNsWordChars(p);
      let handleOrShorthand: StringRange = range.end(p.pos);
      if (next(p) === 0x21) {
        inc(p, 1);
        if (!p.tagHandles.has(latin1(handleOrShorthand.sliceU8(p.input)))) {
          p.pos = off;
          throw new ThrownParseError(ParseError.UnresolvedTagHandle);
        }
        range = stringRange(p);
        trySkipNsTagChars(p);
        const shorthand = range.end(p.pos);
        return Token.tag(new TagInit(start, p.lineIndent, p.line, { kind: NodeTagKind.Unknown, value: shorthand }));
      }
      // primary
      skipNsTagChars(p);
      handleOrShorthand = new StringRange(off, p.pos);
      const tag: NodeTag = shorthandToTag(p, handleOrShorthand);
      return Token.tag(new TagInit(start, p.lineIndent, p.line, tag));
    }
  }
}

function shorthandToTag(p: Parser, shorthand: StringRange): NodeTag {
  const s = shorthand.sliceU8(p.input);
  if (eqAscii(s, BYTES_BOOL)) return { kind: NodeTagKind.Bool };
  if (eqAscii(s, BYTES_INT)) return { kind: NodeTagKind.Int };
  if (eqAscii(s, BYTES_FLOAT)) return { kind: NodeTagKind.Float };
  if (eqAscii(s, BYTES_NULL)) return { kind: NodeTagKind.Null };
  if (eqAscii(s, BYTES_STR)) return { kind: NodeTagKind.Str };
  return { kind: NodeTagKind.Unknown, value: shorthand };
}

export function scan(p: Parser, opts: ScanOptions): void {
  // ScanCtx state inlined
  let countIndentation: boolean = opts.firstScan || opts.additionalParentIndent !== null;
  // Tracks whether we are still in leading whitespace (after a newline
  // or after an indicator with additional_parent_indent), so a tab at
  // this position can taint `tab_after_indent`. Unlike count_indentation
  // it stays true through the space arm.
  let inIndentPosition: boolean = countIndentation;
  if (inIndentPosition) p.tabAfterIndent = false;
  let additionalParentIndent: Indent | null = opts.additionalParentIndent;
  const previousTokenLine = p.token.line;
  // labeled-switch loop with `inline` whitespace dispatch.
  // We loop on `Enc::wide(self.next())` and break with the resulting token.
  let token: Token;
  next2: for (;;) {
    const c = next(p);
    switch (c) {
      case 0: {
        // [1] c-printable excludes U+0000. `next()` returns NUL as
        // the EOF sentinel, so a literal NUL in the input must be
        // rejected here rather than silently ending the stream.
        if (!isEof(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        const start = p.pos;
        token = Token.eof(tokenInit(p, start));
        break next2;
      }
      case ch("-"): {
        const start = p.pos;
        // [203] c-directives-end is line-starting at column 0.
        // `line_indent == 0` is the line's indent, true everywhere
        // on a column-0 line; is_at_line_start() (pos ==
        // line_start_pos) confirms we are at the actual start.
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "---") && isSWhiteOrBCharOrEofAt(p, 3)) {
          inc(p, 3);
          token = Token.documentStart(tokenInit(p, start));
          break next2;
        }
        const wide = peek(p, 1);
        if (wide === 0 || wide === ch("\n") || wide === ch("\r") || wide === ch(" ") || wide === ch("\t")) {
          inc(p, 1);
          if (p.context !== Context.BlockOut && p.context !== Context.BlockIn) {
            p.token.start = start;
            throw new ThrownParseError(unexpectedToken());
          }
          token = Token.sequenceEntry(tokenInit(p, start));
          break next2;
        }
        if (wide === ch(",") || wide === ch("]") || wide === ch("[") || wide === ch("}") || wide === ch("{")) {
          if (p.context === Context.FlowIn || p.context === Context.FlowKey) {
            inc(p, 1);
            p.token = Token.sequenceEntry(tokenInit(p, start));
            throw new ThrownParseError(unexpectedToken());
          }
        }
        token = scanPlainScalar(p, opts);
        break next2;
      }
      case ch("."): {
        const start = p.pos;
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "...") && isSWhiteOrBCharOrEofAt(p, 3)) {
          inc(p, 3);
          token = Token.documentEnd(tokenInit(p, start));
          break next2;
        }
        token = scanPlainScalar(p, opts);
        break next2;
      }
      case ch("?"): {
        const start = p.pos;
        const wide = peek(p, 1);
        if (wide === 0 || wide === ch(" ") || wide === ch("\t") || wide === ch("\n") || wide === ch("\r")) {
          inc(p, 1);
          token = Token.mappingKey(tokenInit(p, start));
          break next2;
        }
        if (wide === ch(",") || wide === ch("]") || wide === ch("[") || wide === ch("}") || wide === ch("{")) {
          if (p.context !== Context.BlockIn && p.context !== Context.BlockOut) {
            inc(p, 1);
            token = Token.mappingKey(tokenInit(p, start));
            break next2;
          }
        }
        token = scanPlainScalar(p, opts);
        break next2;
      }
      case ch(":"): {
        const start = p.pos;
        const wide = peek(p, 1);
        if (wide === 0 || wide === ch(" ") || wide === ch("\t") || wide === ch("\n") || wide === ch("\r")) {
          inc(p, 1);
          token = Token.mappingValue(tokenInit(p, start));
          break next2;
        }
        if (wide === ch(",") || wide === ch("]") || wide === ch("[") || wide === ch("}") || wide === ch("{")) {
          if (p.context !== Context.BlockIn && p.context !== Context.BlockOut) {
            inc(p, 1);
            token = Token.mappingValue(tokenInit(p, start));
            break next2;
          }
        } else if (p.context !== Context.BlockIn && p.context !== Context.BlockOut && p.context !== Context.FlowIn) {
          inc(p, 1);
          token = Token.mappingValue(tokenInit(p, start));
          break next2;
        }
        token = scanPlainScalar(p, opts);
        break next2;
      }
      case ch(","): {
        const start = p.pos;
        if (p.context === Context.FlowIn || p.context === Context.FlowKey) {
          inc(p, 1);
          token = Token.collectEntry(tokenInit(p, start));
          break next2;
        }
        token = scanPlainScalar(p, opts);
        break next2;
      }
      case ch("["): {
        const start = p.pos;
        inc(p, 1);
        token = Token.sequenceStart(tokenInit(p, start));
        break next2;
      }
      case ch("]"): {
        const start = p.pos;
        inc(p, 1);
        token = Token.sequenceEnd(tokenInit(p, start));
        break next2;
      }
      case ch("{"): {
        const start = p.pos;
        inc(p, 1);
        token = Token.mappingStart(tokenInit(p, start));
        break next2;
      }
      case ch("}"): {
        const start = p.pos;
        inc(p, 1);
        token = Token.mappingEnd(tokenInit(p, start));
        break next2;
      }
      case ch("#"): {
        const start = p.pos;
        if (
          !isAtLineStart(p) &&
          p.input[start - 1] !== ch(" ") &&
          p.input[start - 1] !== ch("\t") &&
          p.input[start - 1] !== ch("\n") &&
          p.input[start - 1] !== ch("\r")
        )
          throw new ThrownParseError(ParseError.UnexpectedCharacter);
        inc(p, 1);
        while (!isBCharOrEof(p)) {
          if (next(p) === 0) throw new ThrownParseError(ParseError.UnexpectedCharacter);
          inc(p, 1);
        }
        noteWritten(p, SourceTokenKind.Comment, start);
        continue;
      }
      case ch("&"): {
        const start = p.pos;
        inc(p, 1);
        const range = stringRange(p);
        trySkipNsAnchorChars(p);
        const anchor = Token.anchor(new AnchorInit(start, p.lineIndent, p.line, range.end(p.pos)));
        const wide = next(p);
        if (wide === 0 || wide === ch(" ") || wide === ch("\t") || wide === ch("\n") || wide === ch("\r")) {
          token = anchor;
          break next2;
        }
        if (wide === ch(",") || wide === ch("]") || wide === ch("[") || wide === ch("}") || wide === ch("{")) {
          if (p.context !== Context.BlockIn && p.context !== Context.BlockOut) {
            token = anchor;
            break next2;
          }
        }
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
      }
      case ch("*"): {
        const start = p.pos;
        inc(p, 1);
        const range = stringRange(p);
        trySkipNsAnchorChars(p);
        const alias = Token.alias(new AnchorInit(start, p.lineIndent, p.line, range.end(p.pos)));
        const wide = next(p);
        if (wide === 0 || wide === ch(" ") || wide === ch("\t") || wide === ch("\n") || wide === ch("\r")) {
          token = alias;
          break next2;
        }
        if (wide === ch(",") || wide === ch("]") || wide === ch("[") || wide === ch("}") || wide === ch("{")) {
          if (p.context !== Context.BlockIn && p.context !== Context.BlockOut) {
            token = alias;
            break next2;
          }
        }
        throw new ThrownParseError(ParseError.UnexpectedCharacter);
      }
      case ch("!"):
        token = scanTagProperty(p);
        break next2;
      case ch("|"): {
        const start = p.pos;
        if (p.context === Context.BlockOut || p.context === Context.BlockIn) {
          const indicatorIndent = p.lineIndent;
          inc(p, 1);
          const tok = scanLiteralScalar(p);
          // Token.indent for a block scalar is the
          // indicator's s-indent, not the auto-detected
          // content indent — keeps belongs_to_parent and
          // other indent comparisons consistent across
          // scalar kinds.
          tok.indent = indicatorIndent;
          token = tok;
          break next2;
        }
        p.token.start = start;
        throw new ThrownParseError(unexpectedToken());
      }
      case ch(">"): {
        const start = p.pos;
        if (p.context === Context.BlockOut || p.context === Context.BlockIn) {
          const indicatorIndent = p.lineIndent;
          inc(p, 1);
          const tok = scanFoldedScalar(p);
          tok.indent = indicatorIndent;
          token = tok;
          break next2;
        }
        p.token.start = start;
        throw new ThrownParseError(unexpectedToken());
      }
      case ch("'"):
        inc(p, 1);
        token = scanSingleQuotedScalar(p);
        break next2;
      case ch('"'):
        inc(p, 1);
        token = scanDoubleQuotedScalar(p);
        break next2;
      case ch("%"): {
        const start = p.pos;
        inc(p, 1);
        token = Token.directive(tokenInit(p, start));
        break next2;
      }
      case ch("@"):
      case ch("`"): {
        const start = p.pos;
        inc(p, 1);
        p.token = Token.reserved(tokenInit(p, start));
        throw new ThrownParseError(unexpectedToken());
      }
      case ch("\r"):
        if (peek(p, 1) === 0x0a) inc(p, 1);
        // fallthrough to '\n'
        countIndentation = true;
        inIndentPosition = true;
        additionalParentIndent = null;
        newline(p);
        inc(p, 1);
        continue;
      case ch("\n"):
        countIndentation = true;
        inIndentPosition = true;
        additionalParentIndent = null;
        newline(p);
        inc(p, 1);
        continue;
      case ch(" "): {
        let total: usize = 1;
        inc(p, 1);
        while (next(p) === 0x20) {
          inc(p, 1);
          total++;
        }
        if (countIndentation) {
          const parentIndent = additionalParentIndent !== null ? additionalParentIndent : 0;
          p.lineIndent = total + parentIndent;
        }
        countIndentation = false;
        continue;
      }
      case ch("\t"):
        if (countIndentation && additionalParentIndent === null && p.context === Context.BlockIn)
          throw new ThrownParseError(ParseError.TabIndentation);
        if (inIndentPosition) {
          // [63] s-indent is spaces only. A tab here is
          // s-separate-in-line — valid before [197]
          // flow-in-block content, but not before a [185]
          // compact construct or a sibling block entry. The
          // parser-side checks distinguish; here we record the
          // taint and drop additional_parent_indent (so the
          // resulting token's indent is what the *spaces*
          // reached, not column-based).
          p.tabAfterIndent = true;
          additionalParentIndent = null;
        }
        countIndentation = false;
        inc(p, 1);
        continue;
      default:
        token = scanPlainScalar(p, opts);
        break next2;
    }
  }
  p.token = token;
  if (p.written !== null) noteWrittenToken(p);
  if (p.context !== Context.BlockOut && p.context !== Context.BlockIn) {
    const blockIndent = p.blockIndent;
    if (blockIndent !== null) {
      if (!opts.outsideContext && p.token.line !== previousTokenLine && p.token.indent <= blockIndent) {
        const data = p.token.data;
        if (data.kind !== TokenDataKind.SequenceEnd && data.kind !== TokenDataKind.MappingEnd)
          throw new ThrownParseError(unexpectedToken());
      }
    }
  }
}

/**
 * Lists a token from `start` to the cursor, in the place of one that starts there too: that has been scanned again.
 * The comment behind the header of a block scalar has been listed before the scalar.
 */
export function noteWritten(p: Parser, kind: SourceTokenKind, start: Pos): void {
  const start2 = start >>> 0;
  const end = p.pos >>> 0;
  const token = new SourceToken(kind, start2, end);
  const tokens = p.written;
  if (tokens !== null) {
    let count: usize = 0;
    for (let i = tokens.length - 1; i >= 0; i--) {
      const it = tokens[i];
      if (it.start < start2) break;
      count++;
    }
    const at = tokens.length - count;
    if (at < tokens.length && tokens[at].start === start2) {
      tokens[at] = token;
      return;
    }
    tokens.splice(at, 0, token);
    return;
  }
}

/** Lists the token that has been scanned, and takes from it what it means. */
function noteWrittenToken(p: Parser): void {
  let start: Pos = p.token.start;
  let kind: SourceTokenKind;
  const data = p.token.data;
  switch (data.kind) {
    case TokenDataKind.Eof:
    case TokenDataKind.Reserved:
      return;
    case TokenDataKind.SequenceEntry:
      kind = SourceTokenKind.SequenceEntry;
      break;
    case TokenDataKind.MappingKey:
      kind = SourceTokenKind.MappingKey;
      break;
    case TokenDataKind.MappingValue:
      kind = SourceTokenKind.MappingValue;
      break;
    case TokenDataKind.CollectEntry:
      kind = SourceTokenKind.CollectEntry;
      break;
    case TokenDataKind.SequenceStart:
      kind = SourceTokenKind.SequenceStart;
      break;
    case TokenDataKind.SequenceEnd:
      kind = SourceTokenKind.SequenceEnd;
      break;
    case TokenDataKind.MappingStart:
      kind = SourceTokenKind.MappingStart;
      break;
    case TokenDataKind.MappingEnd:
      kind = SourceTokenKind.MappingEnd;
      break;
    case TokenDataKind.Anchor:
      kind = SourceTokenKind.Anchor;
      break;
    case TokenDataKind.Alias:
      kind = SourceTokenKind.Alias;
      break;
    case TokenDataKind.Tag:
      data.value = { kind: NodeTagKind.None };
      kind = SourceTokenKind.Tag;
      break;
    case TokenDataKind.Directive:
      kind = SourceTokenKind.Directive;
      break;
    case TokenDataKind.DocumentStart:
      kind = SourceTokenKind.DocumentStart;
      break;
    case TokenDataKind.DocumentEnd:
      kind = SourceTokenKind.DocumentEnd;
      break;
    case TokenDataKind.Scalar: {
      const scalar = data.value;
      scalar.data = { kind: NodeScalarKind.Boolean, value: true };
      const style = scalar.style;
      if (style.kind !== ScalarStyleKind.Plain) start = start - 1;
      kind = SourceTokenKind.Scalar;
      break;
    }
  }
  noteWritten(p, kind, start);
}
