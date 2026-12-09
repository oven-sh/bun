"use on demand";
"use among threads";
import { Buf, hasByte, oneByte, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWith,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { ThrownUsize, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, ctz64, int, latin1, letters, load64, u64, wrapU64 } from "dough";
import { wtf8ByteSequenceLength } from "../../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableIndexOfChar,
  indexOf,
  indexOfAny,
  lastIndexOf,
  lastIndexOfAny,
} from "../../bun-core/string/immutable.ts";
import {
  charAndSize,
  isIdentifierStart as string_IsIdentifierStart,
  isWhiteSpaceSingleLine,
  peekUnicodeEscape,
  scanIdentifierParts,
} from "../../bun-core/string/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { lineStarts } from "../../model/highway.ts";
import { ATOM_NONE, type SemaAtom, atomIsSome, empty } from "../atom.ts";
import { FnOwnerKind, MemberOwnerKind, classOwnerEnd } from "../bind/index.ts";
import { errorStartInsideParentheses } from "./errors-misc.ts";
import { NO_LENGTH } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir } from "./index.ts";
import {
  type CaseId,
  type ClassId,
  type Enum,
  type EnumMember,
  type EnumMemberId,
  type ExportSpecId,
  type ExprId,
  ExprKindTag,
  FLAGS_REPARSED,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportSpecId,
  type MemberId,
  MemberKind,
  ModifierKindTag,
  type Module,
  type ParamId,
  type PatElemId,
  type PatId,
  type PatPropId,
  type PropId,
  type PropKey,
  PropKeyKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type TupleElem,
  type TupleElemId,
  type TypeNodeId,
  type TypeParamId,
  type VarDeclId,
  exprIdIsSome,
  fileInIsInJsdoc,
  fileInModifierList,
  fileInStmtModifiers,
  fnIdIsSome,
  isParenthesized,
  jsxExpressionAround,
  parenthesesAround,
  stmtIdFrom,
  typeNodeIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import { type FileInInArena, NODE_NONE, type Node, NodeDataKind, Part, classIdToNode, nodeIsSome, nodeWith } from "../node.ts";
import type { FileId } from "../program.ts";

/**
 * `IsWhiteSpaceLike` for a non-ASCII character. Returns its length in bytes, or 0 if there's none
 * at `at`.
 */
function whiteSpaceLen(text: Bytes, at: usize): usize {
  const andSize = charAndSize(text, at);
  if (andSize[0] === 8232 || andSize[0] === 8233) {
    const size = andSize[1];
    return size;
  }
  if (andSize[0] >= 128) {
    const [c, size] = andSize;
    if (isWhiteSpaceSingleLine(c)) return size;
  }
  return 0;
}

/**
 * `IsLineBreak`: the length in bytes of the line break at `at`, or 0 if there's none. `\r\n`
 * counts as two line breaks.
 */
export function lineBreakLen(text: Bytes, at: usize): usize {
  if (at < text.length && (text[at] === 10 || text[at] === 13)) return 1;
  if (at < text.length && text[at] === 226) {
    const at2 = at + 1;
    if (at2 < text.length && text[at2] === 128) {
      const at3 = at + 2;
      if (at3 < text.length && (text[at3] === 168 || text[at3] === 169)) return 3;
    }
  }
  return 0;
}

function lineBreakCandidates(word: u64): u64 {
  "use inline";
  const low: u64 = word & wrapU64(~HIGH_BITS);
  const fromLineFeed: u64 = low + 118n * ONES;
  const pastCarriageReturn: u64 = low + 114n * ONES;
  return ((fromLineFeed & wrapU64(~pastCarriageReturn)) | word) & HIGH_BITS;
}

const ONES: u64 = 0x101010101010101n;

const HIGH_BITS: u64 = 0x8080808080808080n; // 128n * LINE_BREAK_CANDIDATES_ONES

function indexOfLineBreakByte(text: Bytes, at: usize): usize | null {
  for (;;) {
    const to = at + 8;
    if (!(at <= to && to <= text.length)) break;
    const bytes = cut(text, at, to);
    if (bytes.length !== 8) break;
    const bytes2 = kept(bytes);
    const word = load64(bytes2, 0);
    let candidates = lineBreakCandidates(word);
    while (candidates !== 0n) {
      const shift = ctz64(candidates) & 0xfffffff8;
      const x = int((word >> u64(shift)) & 255n);
      if (x === 10 || x === 13 || x === 226) return at + Math.trunc(shift / 8);
      candidates &= wrapU64(candidates - 1n);
    }
    at += 8;
  }
  if (at > text.length) return null;
  const rest = cut(text, at);
  const x = positionFrom(0, rest.length, i => {
    const byte = rest[i];
    return byte === 10 || byte === 13 || byte === 226;
  });
  if (x === null) return null;
  return at + x;
}

/** `ComputeECMALineStarts`: the start of each line of `text`. */
export function computeEcmaLineStarts(text: Bytes): Vec<u32> {
  if (
    immutableIndexOfChar(text, 13) === null &&
    (immutableIndexOfChar(text, 226) === null || (!contains(text, letters("\xe2\x80\xa8")) && !contains(text, letters("\xe2\x80\xa9"))))
  )
    return lineStarts(text);
  const starts = pinned(vecOf<u32>([0]));
  const length = text.length;
  const count = Math.trunc(length / 8);
  const rest = cut(text, length - (length % 8));
  for (let index = 0; index < count; index++) {
    const bytes = kept(text.subarray(index * 8, (index + 1) * 8));
    let candidates = lineBreakCandidates(load64(bytes, 0));
    while (candidates !== 0n) {
      pushStartBehindLineBreak(text, index * 8 + Math.trunc(ctz64(candidates) / 8), starts);
      candidates &= wrapU64(candidates - 1n);
    }
  }
  const from = text.length - rest.length;
  const end = text.length;
  for (let at = from; at < end; at++) pushStartBehindLineBreak(text, at, starts);
  return starts.moved();
}

function pushStartBehindLineBreak(text: Bytes, at: usize, starts: Pinned<Vec<u32>>): void {
  "use inline";
  const c = text[at];
  let len: usize;
  switch (c) {
    case 10:
      len = 1;
      break;
    case 13: {
      const at2 = at + 1;
      if (!(at2 < text.length && text[at2] === 10)) {
        len = 1;
        break;
      }
      return;
    }
    case 226:
      if (lineBreakLen(text, at) === 3) {
        // 0xE2 starts U+2028 and U+2029, which end a line too.
        len = 3;
        break;
      }
      return;
    default:
      return;
  }
  starts.push((at + len) >>> 0);
}

/** End of the line that contains `at`, before its line break. */
export function lineEnd(text: Bytes, at: usize): usize {
  "use inline";
  for (;;) {
    const found = indexOfLineBreakByte(text, at);
    if (found === null) break;
    if (lineBreakLen(text, found) !== 0) return found;
    at = found + 1;
  }
  return text.length;
}

/** `SkipTrivia`: skips whitespace and comments starting at `at`. */
export function skipTrivia(text: Bytes, at: usize): usize {
  return skipTriviaEx(text, at, false);
}

/** `SkipTriviaEx`. `stopAfterLineBreak` is `StopAfterLineBreak`. */
export function skipTriviaEx(text: Bytes, at: usize, stopAfterLineBreak: boolean): usize {
  for (;;) {
    const at2 = at;
    if (at2 < text.length && (text[at2] === 10 || text[at2] === 13)) {
      const lineBreak = text[at2];
      let holds = lineBreak === 13;
      if (holds) {
        const at2 = at + 1;
        holds = at2 < text.length && text[at2] === 10;
      }
      at += holds ? 2 : 1;
      if (stopAfterLineBreak) return at;
    } else if (at2 < text.length && (text[at2] === ch(" ") || text[at2] === 9 || text[at2] === 11 || text[at2] === 12)) {
      at++;
    } else if (at2 < text.length && text[at2] === ch("/")) {
      const at3 = at + 1;
      if (at3 < text.length && text[at3] === ch("/")) {
        at = lineEnd(text, at + 2);
      } else if (at3 < text.length && text[at3] === ch("*")) {
        const x = indexOf(cut(text, at + 2), letters("*/"));
        at = x !== null ? at + x + 4 : text.length;
      } else {
        return at;
      }
    } else if (at2 < text.length && text[at2] === ch("#") && at === 0 && startsWithText(text, "#!")) {
      // `isShebangTrivia`, `scanShebangTrivia`
      at = lineEnd(text, 2);
    } else {
      if (at2 < text.length) {
        const b = text[at2];
        if (b >= 128) {
          const len = whiteSpaceLen(text, at);
          if (len === 0) return at;
          at += len;
          continue;
        }
      }
      if (at2 < text.length) return at;
      return Math.min(at, text.length);
    }
  }
}

/** `GetLeadingCommentRanges` */
export function getLeadingCommentRanges(text: Bytes, pos: usize): Vec<[usize, usize]> {
  return iterateCommentRanges(text, pos, false);
}

/** `GetTrailingCommentRanges` */
export function getTrailingCommentRanges(text: Bytes, pos: usize): Vec<[usize, usize]> {
  return iterateCommentRanges(text, pos, true);
}

/**
 * `iterateCommentRanges`: the spans of the comments that follow `pos`. A `//` comment extends to
 * its line break. Comments on `pos`'s line are trailing comments of the preceding token. They're
 * skipped unless `trailing` is set, which also stops the scan at the end of that line.
 */
function iterateCommentRanges(text: Bytes, pos: usize, trailing: boolean): Vec<[usize, usize]> {
  const ranges = pinned(new Vec<[usize, usize]>());
  let collecting = trailing;
  if (pos === 0) {
    collecting = true;
    // `isShebangTrivia`, `scanShebangTrivia`
    if (startsWithText(text, "#!")) pos = lineEnd(text, 2);
  }
  outer: for (;;) {
    const at = pos;
    if (at >= text.length) break;
    const ch_ = text[at];
    switch (ch_) {
      case 13:
      case 10: {
        const holds = ch_ === 13 && holdsFor(pos + 1, at => at < text.length && text[at] === 10);
        pos += holds ? 2 : 1;
        if (trailing) break outer;
        collecting = true;
        continue;
      }
      case 9:
      case 11:
      case 12:
      case ch(" "):
        pos++;
        continue;
      case ch("/"): {
        const at = pos + 1;
        if (at < text.length && (text[at] === 47 || text[at] === 42)) {
          const start = pos;
          let x: usize;
          if (text[pos + 1] === ch("/")) {
            x = lineEnd(text, pos + 2);
          } else {
            const x2 = indexOf(cut(text, pos + 2), letters("*/"));
            x = x2 !== null ? pos + x2 + 4 : text.length;
          }
          pos = x;
          if (collecting) ranges.push([start, pos]);
          continue;
        }
        break;
      }
    }
    const len = whiteSpaceLen(text, pos);
    if (len === 0) break;
    pos += len;
  }
  return ranges.moved();
}

/** Start of the `//` comment that ends `line`. */
function lineCommentStart(line: Bytes): usize | null {
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= line.length) break;
    const c = line[at2];
    matched: {
      switch (c) {
        case ch('"'):
        case ch("'"):
        case ch("`"):
          at++;
          for (;;) {
            if (!(at < line.length)) break;
            const s = line[at];
            at++;
            if (s === ch("\\")) {
              at++;
            } else if (s === c) {
              break;
            }
          }
          break matched;
        case ch("/"): {
          const at2 = at + 1;
          if (at2 < line.length && line[at2] === ch("/")) return at;
          const at3 = at + 1;
          if (at3 < line.length && line[at3] === ch("*")) {
            const x: usize | null = indexOf(cut(line, at + 2), letters("*/"));
            if (x === null) return null;
            at = at + x + 4;
            break matched;
          }
          break;
        }
      }
      at++;
    }
  }
  return null;
}

/**
 * Returns the end of the token before `pos` by scanning back over whitespace and comments. A
 * missing node is positioned there (`createMissingNode`).
 */
export function skipTriviaBack(text: Bytes, pos: usize): usize {
  let at: usize = Math.min(pos, text.length);
  for (;;) {
    const before = at;
    while (at > 0) {
      const b = text[at - 1];
      if (b === 10 || b === 13) {
        at--;
        const lastIndex = lastIndexOfAny(cut(text, 0, at), letters("\n\r"));
        const line = lastIndex !== null ? lastIndex + 1 : 0;
        const comment = lineCommentStart(cut(text, line, at));
        if (comment !== null) {
          at = line + comment;
        }
      } else if (b === 32 || b === 9 || b === 11 || b === 12) {
        at--;
      } else {
        if (b < 128) break;
        if (at >= 2 && whiteSpaceLen(text, at - 2) === 2) {
          at -= 2;
        } else if (at >= 3 && whiteSpaceLen(text, at - 3) === 3) {
          at -= 3;
        } else {
          break;
        }
      }
    }
    const x = cut(text, 0, at);
    if (x.length >= 2 && x[x.length - 2] === ch("*") && x[x.length - 1] === ch("/")) {
      const open = lastIndexOf(cut(text, 0, at - 2), letters("/*"));
      if (open !== null) at = open;
    }
    if (at === before) {
      // `isShebangTrivia`: the first line of a file.
      const isInShebang =
        text.length >= 2 && text[0] === ch("#") && text[1] === ch("!") && indexOfAny(cut(text, 0, at), letters("\n\r")) === null;
      if (isInShebang) return 0;
      return at;
    }
  }
}

/** `text` up to the end of its last token. */
export function trimTriviaEnd(text: Bytes): Bytes {
  return cut(text, 0, skipTriviaBack(text, text.length));
}

/**
 * Start of the token `token_text` that immediately precedes `at`, ignoring trivia. `None` if a
 * different token precedes it.
 */
export function startOfTokenBefore(text: Bytes, at: u32, tokenText: Bytes): u32 | null {
  "use inline";
  const before = trimTriviaEnd(cut(text, 0, Math.min(at, text.length)));
  return endsWith(before, tokenText) ? (before.length - tokenText.length) >>> 0 : null;
}

/** The name or keyword that starts at `at`, possibly empty. */
export function spansWordAt(text: Bytes, at: usize): Bytes {
  "use inline";
  const to = identEnd(text, at);
  return at <= to && to <= text.length ? cut(text, at, to) : NOTHING;
}

/** True if `word` occurs at `at` as a whole word. */
export function isWordAt(text: Bytes, at: usize, word: Bytes): boolean {
  return isSame(spansWordAt(text, at), word);
}

/**
 * Start of the word that ends at `end`. A non-ASCII character is part of it if `ident_end` accepts
 * it.
 */
export function wordStart(text: Bytes, end: usize): usize {
  const end2 = Math.min(end, text.length);
  let start: usize = end2;
  while (start > 0 && isIdentifierPart(text[start - 1])) {
    start--;
  }
  while (identEnd(text, start) < end2) {
    const blank = identEnd(text, start);
    start = Math.min(blank + wtf8ByteSequenceLength(text[blank]), end2);
  }
  return start;
}

/** `scanIdentifierParts` */
function identEnd(text: Bytes, at: usize): usize {
  return scanIdentifierParts(text, Math.min(at, text.length));
}

/**
 * `scanIdentifier`: like `ident_end`, but `at` is the start of a name, so the first character must
 * satisfy `IsIdentifierStart`.
 */
export function identifierEnd(text: Bytes, at: usize): usize {
  let first: i32 | null;
  if (at < text.length && text[at] === ch("\\")) {
    const unicodeEscape = peekUnicodeEscape(text, at);
    first = unicodeEscape !== null ? unicodeEscape[0] : null;
  } else if (at < text.length && text[at] >= 128) {
    first = charAndSize(text, at)[0];
  } else {
    first = null;
  }
  if (first !== null) {
    if (!string_IsIdentifierStart(first >>> 0)) return at;
  }
  return identEnd(text, at);
}

/**
 * `GetErrorRangeForNode`: `SkipTrivia(text, errorNode.Pos())` for the error node whose tokens are
 * `start..end`. A single word is assumed to be an identifier. A caller that reports at a different
 * one-word node (a keyword, a type reference, a parameter) has to skip the trivia itself.
 */
export function startOfErrorRange(hir: Pinned<FileInInArena>, start: u32, end: u32): u32 {
  const list = hir.jsdocAsterisks;
  if ((list !== null ? list.all() : []).length === 0) return start;
  const text = cowDeref_U8s(hir.text);
  const isNumber = start < text.length && isAsciiDigit(text[start]);
  if (!isNumber && identifierEnd(text, start) === end) return start;
  return hir.skipTriviaOfNodeAt(start);
}

/** `ident_end` for a name that may be private. */
export function wordEnd(text: Bytes, at: usize): usize {
  "use inline";
  if (at < text.length && text[at] === ch("#")) return identEnd(text, at + 1);
  return identEnd(text, at);
}

/** `tokenValue` of the identifier `text`, with its escapes decoded. */
export function unescapedIdentifier(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(text, ch("\\"))) {
    return { kind: CowKind.Borrowed, value: text };
  }
  const value = pinned(new Buf(text.length));
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const escape = byte === ch("\\") ? peekUnicodeEscape(text, at) : null;
    let x: [u32, usize] | null;
    if (escape !== null) {
      const f = ([ch_, len]: [i32, usize]): [u32, usize] | null => {
        const fromU322 = fromU32(ch_ >>> 0);
        if (fromU322 === null) return null;
        return [fromU322, len];
      };
      x = f(escape);
    } else {
      x = null;
    }
    if (x !== null) {
      const [ch_, len] = x;
      const room = zeros(4);
      const length = storeWtf8(room, ch_);
      value.addText(latin1(room.subarray(0, length)));
      at += len;
    } else {
      value.push(byte);
      at++;
    }
  }
  return { kind: CowKind.Owned, value };
}

/** `scanString`, at the quote. */
function stringEnd(text: Bytes, at: usize): usize {
  const quote = at < text.length ? text[at] : null;
  let end: usize = at + 1;
  for (;;) {
    const at = end;
    if (at >= text.length) return text.length;
    const c = at < text.length ? text[at] : null;
    if (c === quote) return end + 1;
    if (at < text.length && text[at] === ch("\\")) {
      // Unterminated.
      const at2 = end + 1;
      const holds = at2 < text.length && text[at2] === 13 && holdsFor(end + 2, at => at < text.length && text[at] === 10);
      end += holds ? 3 : 2;
    } else {
      if (at < text.length && (text[at] === 10 || text[at] === 13)) return end;
      end++;
    }
  }
}

/** `scanString(jsxAttributeString)`: no escapes are recognized, and it may span line breaks. */
function jsxStringEnd(text: Bytes, at: usize): usize {
  const quote = at < text.length ? text[at] : null;
  const from = at + 1;
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  const position = positionFrom(0, rest.length, i => quote === rest[i]);
  return position !== null ? at + position + 2 : text.length;
}

/**
 * `scanTemplateAndSetTokenValue`, starting inside a template's text. Returns the end of the text,
 * past the `` ` `` or `${`, and true if it ended with `${`.
 */
export function templateText(text: Bytes, at: usize): [usize, boolean] {
  for (;;) {
    if (at >= text.length) return [text.length, false];
    if (at < text.length && text[at] === ch("`")) return [at + 1, false];
    if (at < text.length && text[at] === ch("$")) {
      const at3 = at + 1;
      if (at3 < text.length && text[at3] === ch("{")) return [at + 2, true];
    }
    if (at < text.length && text[at] === ch("\\")) at += 2;
    else at++;
  }
}

/** `scanNumber`, and what `Scan` does for `0x`, `0b` and `0o`. */
function numberEnd(text: Bytes, start: usize): usize {
  let at: usize = start;
  const at2 = at;
  if ((at2 < text.length ? text[at2] : 0) === ch("0")) {
    const at3 = at + 1;
    const x = (at3 < text.length ? text[at3] : 0) | 32;
    if (x === 120 || x === 98 || x === 111) {
      const at2 = at + 1;
      const radix = (at2 < text.length ? text[at2] : 0) | 32;
      at += 2;
      for (;;) {
        const at2 = at;
        const b = at2 < text.length ? text[at2] : 0;
        let holds: boolean;
        if (radix === ch("x")) {
          holds = isAsciiHexDigit(b);
        } else if (radix === ch("b")) {
          if (b === 48 || b === 49) holds = true;
          else holds = false;
        } else {
          switch (b) {
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
              holds = true;
              break;
            default:
              holds = false;
          }
        }
        if (!holds) {
          if ((at < text.length ? text[at] : 0) !== ch("_")) break;
        }
        at++;
      }
      if ((at < text.length ? text[at] : 0) === ch("n")) return at + 1;
      return at;
    }
  }
  const fragment = (i: usize): usize => {
    // `scanNumberFragment`
    for (;;) {
      if (!isAsciiDigit(i < text.length ? text[i] : 0)) {
        if ((i < text.length ? text[i] : 0) !== ch("_")) break;
      }
      i++;
    }
    return i;
  };
  let hasLeadingZero: boolean = false;
  if ((at < text.length ? text[at] : 0) === ch("0")) {
    at++;
    const at2 = at;
    if ((at2 < text.length ? text[at2] : 0) === ch("_")) {
      at = fragment(start);
    } else {
      const digits = at;
      let isOctal: boolean = true;
      for (;;) {
        if (!isAsciiDigit(at < text.length ? text[at] : 0)) break;
        // An `n` after a fraction or an exponent is an error, but it's consumed anyway.
        isOctal &&= (at < text.length ? text[at] : 0) <= ch("7");
        at++;
      }
      if (at > digits) {
        if (isOctal) return at;
        hasLeadingZero = true;
      }
    }
  } else {
    at = fragment(at);
  }
  const fixedPartEnd = at;
  if ((at < text.length ? text[at] : 0) === ch(".")) at = fragment(at + 1);
  const c = at < text.length ? text[at] : 0;
  if (c === 101 || c === 69) {
    at++;
    const c2 = at < text.length ? text[at] : 0;
    if (c2 === 43 || c2 === 45) at++;
    at = fragment(at);
  }
  if (hasLeadingZero) return at;
  if ((at < text.length ? text[at] : 0) === ch("n") && (fixedPartEnd === at || identEnd(text, at) === at + 1)) at++;
  return at;
}

/** `ReScanSlashToken`, at the `/`. */
function regexEnd(text: Bytes, start: usize): usize {
  const body = start + 1;
  let at: usize = body;
  let inEscape: boolean = false;
  let inClass: boolean = false;
  for (;;) {
    if (at >= text.length || (at < text.length && (text[at] === 10 || text[at] === 13))) break;
    if (at < text.length && inEscape) {
      inEscape = false;
    } else {
      if (at < text.length && text[at] === ch("/") && !inClass) return identEnd(text, at + 1);
      if (at < text.length && text[at] === ch("[")) inClass = true;
      else if (at < text.length && text[at] === ch("\\")) inEscape = true;
      else if (at < text.length && text[at] === ch("]")) inClass = false;
    }
    at++;
  }
  // Unterminated: it ends at the nearest unmatched closing bracket.
  const bodyEnd = Math.min(at, text.length);
  let classDepth: u32 = 0;
  let groupDepth: u32 = 0;
  let inQuantifier: boolean = false;
  at = body;
  inEscape = false;
  while (at < bodyEnd) {
    const c = text[at];
    if (inEscape) {
      inEscape = false;
    } else if (c === ch("\\")) {
      inEscape = true;
    } else if (c === ch("[")) {
      classDepth = (classDepth + 1) >>> 0;
    } else if (c === ch("]") && classDepth !== 0) {
      classDepth = (classDepth - 1) >>> 0;
    } else if (classDepth === 0) {
      if (c === ch("{")) {
        inQuantifier = true;
      } else if (c === ch("}") && inQuantifier) {
        inQuantifier = false;
      } else if (!inQuantifier) {
        if (c === ch("(")) groupDepth = (groupDepth + 1) >>> 0;
        else if (c === ch(")") && groupDepth !== 0) groupDepth = (groupDepth - 1) >>> 0;
        else if (c === 41 || c === 93 || c === 125) break;
      }
    }
    at++;
  }
  while (at > body) {
    const c = text[at - 1];
    let holds: boolean;
    switch (c) {
      case 32:
      case 9:
      case 11:
      case 12:
      case 59:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) at--;
    else if (at >= body + 2 && whiteSpaceLen(text, at - 2) === 2) at -= 2;
    else if (at >= body + 3 && whiteSpaceLen(text, at - 3) === 3) at -= 3;
    else break;
  }
  return at;
}

/** `ScanJsxIdentifier` */
export function jsxIdentifierEnd(text: Bytes, at: usize): usize {
  "use inline";
  for (;;) {
    const end = identEnd(text, at);
    if (!(end < text.length && text[end] === ch("-"))) return end;
    at = end + 1;
  }
}

/** `jsxIdentifierEnd`, plus the `:name` of `parseJsxAttributeName` and `parseJsxTagName`. */
function jsxNameEnd(text: Bytes, at: usize): usize {
  const end = jsxIdentifierEnd(text, at);
  const colon = skipTrivia(text, end);
  if (colon < text.length && text[colon] === ch(":")) {
    const name = skipTrivia(text, colon + 1);
    const nameEnd = jsxIdentifierEnd(text, name);
    // The name after the `:` may be missing.
    if (nameEnd > name) return nameEnd;
    return colon + 1;
  }
  return end;
}

/** `parseJsxElementName`: `a`, `a-b`, `a:b`, `a.b.c` */
function jsxTagNameEnd(text: Bytes, at: usize): usize {
  let end: usize = jsxNameEnd(text, at);
  // "`a:b.c` is invalid syntax, don't even look for the `.` if we parse `a:b`"
  if (end === at || containsChar(cut(text, at, end), ch(":"))) return end;
  for (;;) {
    const dot = skipTrivia(text, end);
    if (!(dot < text.length && text[dot] === ch("."))) return end;
    const name = skipTrivia(text, dot + 1);
    const nameEnd = identEnd(text, name);
    if (nameEnd > name) end = nameEnd;
    else return end;
  }
}

/** The multi-character operators, longest first. `>` is always scanned by itself. */
const LONG_OPERATORS: Lasting<Bytes[]> = [
  letters("..."),
  letters("==="),
  letters("!=="),
  letters("**="),
  letters("<<="),
  letters("&&="),
  letters("||="),
  letters("??="),
  letters("=>"),
  letters("=="),
  letters("!="),
  letters("<="),
  letters("++"),
  letters("--"),
  letters("+="),
  letters("-="),
  letters("*="),
  letters("/="),
  letters("%="),
  letters("&="),
  letters("|="),
  letters("^="),
  letters("&&"),
  letters("||"),
  letters("??"),
  letters("**"),
  letters("<<"),
  letters("?."),
];

/**
 * `Scan`: the end of the token that starts at `at`. A template ends at its first `${`, and a `/`
 * is never a regular expression.
 */
export function tokenEnd(text: Bytes, at: usize, isJsx: boolean): usize {
  if (at >= text.length) return Math.min(at, text.length);
  const first = text[at];
  switch (first) {
    case ch('"'):
    case ch("'"):
      return stringEnd(text, at);
    case ch("`"):
      return templateText(text, at + 1)[0];
    case ch("0"):
    case ch("1"):
    case ch("2"):
    case ch("3"):
    case ch("4"):
    case ch("5"):
    case ch("6"):
    case ch("7"):
    case ch("8"):
    case ch("9"):
      return numberEnd(text, at);
    case ch("."): {
      const at2 = at + 1;
      if (at2 < text.length && isAsciiDigit(text[at2])) return numberEnd(text, at);
      break;
    }
    case ch("#"):
      return identEnd(text, at + 1);
    case ch("<"):
      if (isJsx) {
        const at2 = at + 1;
        if (at2 < text.length && text[at2] === ch("/")) {
          const at3 = at + 2;
          if (!(at3 < text.length && text[at3] === ch("*"))) return at + 2;
        }
      }
      break;
    case ch("?"): {
      const at2 = at + 1;
      if (at2 < text.length && text[at2] === ch(".")) {
        const at3 = at + 2;
        if (at3 < text.length && isAsciiDigit(text[at3])) return at + 1;
      }
      break;
    }
  }
  let operator: Bytes | null = null;
  for (const item of LONG_OPERATORS) {
    if (item[0] === first && startsWith(cut(text, at), item)) {
      operator = item;
      break;
    }
  }
  if (operator !== null) return at + operator.length;
  const end = identifierEnd(text, at);
  if (end > at) return end;
  return Math.min(at + wtf8ByteSequenceLength(first), text.length);
}

/**
 * True if an expression can start after `word`, so a `/` there starts a regular expression and a `<` starts a JSX
 * element.
 */
function isKeywordBeforeExpression(word: Bytes): boolean {
  if (
    isText(word, "return") ||
    isText(word, "typeof") ||
    isText(word, "instanceof") ||
    isText(word, "in") ||
    isText(word, "of") ||
    isText(word, "new") ||
    isText(word, "delete") ||
    isText(word, "void") ||
    isText(word, "throw") ||
    isText(word, "case") ||
    isText(word, "default") ||
    isText(word, "do") ||
    isText(word, "else") ||
    isText(word, "yield") ||
    isText(word, "await")
  )
    return true;
  return false;
}

/** `IsIdentifierPart` for a byte: `is_identifier_start` plus the digits. */
export function isIdentifierPart(c: u8): boolean {
  "use inline";
  return isAsciiDigit(c) || isIdentifierStart(c);
}

function isIdentifierStart(c: u8): boolean {
  "use inline";
  return isAsciiLetter(c) || c === 95 || c === 36 || c === 92 || c >= 128;
}

/**
 * Maximum nesting depth of JSX elements that are parsed while skipping. In a file without JSX the
 * depth is 0.
 */
const MAX_JSX_DEPTH: u32 = 64;

/** The position past the type arguments whose `<` is at `open`, if they are type arguments. */
function typeArgumentsEnd(text: Bytes, open: usize, jsxDepth: u32): usize | null {
  let at: usize = open;
  let depth: u32 = 0;
  for (;;) {
    at = skipTrivia(text, at);
    const at2 = at;
    if (at2 >= text.length) return null;
    const c = text[at2];
    matched: {
      switch (c) {
        case ch("<"):
          depth = (depth + 1) >>> 0;
          at++;
          break matched;
        case ch(">"):
          if (depth < 1) return null;
          depth -= 1;
          at++;
          if (depth === 0) return at;
          break matched;
        case ch("="): {
          const at2 = at + 1;
          if (at2 < text.length && text[at2] === ch(">")) {
            at += 2;
            break matched;
          }
          break;
        }
        case ch("("):
          at = closeFrom(text, at + 1, ch(")"), jsxDepth);
          break matched;
        case ch("["):
          at = closeFrom(text, at + 1, ch("]"), jsxDepth);
          break matched;
        case ch("{"):
          at = closeFrom(text, at + 1, ch("}"), jsxDepth);
          break matched;
        case ch(")"):
        case ch("]"):
        case ch("}"):
        case ch(";"):
        case ch("`"):
          return null;
        case ch('"'):
        case ch("'"):
          at = stringEnd(text, at);
          break matched;
      }
      at++;
    }
  }
}

/**
 * The position past the JSX element or fragment whose `<` is at `open`. `null` if it isn't one or
 * is incomplete. The `<` is then an operator, or opens the type parameters of an arrow function or
 * a function type.
 */
function jsxElementEnd(text: Bytes, open: usize, jsxDepth: u32): usize | null {
  if (jsxDepth < 1) return null;
  const innerDepth = jsxDepth - 1;
  let at: usize = skipTrivia(text, open + 1);
  const at2 = at;
  if (at2 < text.length && text[at2] === ch(">")) {
    at++;
  } else {
    const name = at;
    at = jsxTagNameEnd(text, name);
    if (at === name || !isIdentifierStart(text[name])) return null;
    // `isArrowFunctionInJsx`
    const next = skipTrivia(text, at);
    const nextWord = cut(text, next, identEnd(text, next));
    if ((next < text.length && (text[next] === 44 || text[next] === 61)) || (isText(cut(text, name, at), "const") && nextWord.length !== 0))
      return null;
    const holds =
      isText(nextWord, "extends") &&
      holdsFor(
        skipTrivia(text, next + nextWord.length),
        at => !(at < text.length && (text[at] === 61 || text[at] === 62 || text[at] === 47)),
      );
    if (holds) return null;
    if (next < text.length && text[next] === ch("<")) {
      const argumentsEnd = typeArgumentsEnd(text, next, innerDepth);
      if (argumentsEnd === null) return null;
      at = argumentsEnd;
    }
    // The attributes.
    outer: for (;;) {
      at = skipTrivia(text, at);
      const at2 = at;
      if (at2 >= text.length) return null;
      const c = text[at2];
      switch (c) {
        case ch("/"): {
          const close = skipTrivia(text, at + 1);
          return close < text.length && text[close] === ch(">") ? close + 1 : null;
        }
        case ch(">"):
          at++;
          break outer;
        case ch("{"):
          at = closeFrom(text, at + 1, ch("}"), innerDepth);
          continue;
      }
      if (isIdentifierStart(c)) {
        const nameEnd = jsxNameEnd(text, at);
        if (nameEnd === at) return null;
        at = nameEnd;
        const equals = skipTrivia(text, at);
        if (equals < text.length && text[equals] === ch("=")) {
          const value = skipTrivia(text, equals + 1);
          if (value >= text.length) return null;
          switch (text[value]) {
            case ch('"'):
            case ch("'"):
              at = jsxStringEnd(text, value);
              break;
            case ch("{"):
              at = closeFrom(text, value + 1, ch("}"), innerDepth);
              break;
            case ch("<"): {
              const elementEnd = jsxElementEnd(text, value, innerDepth);
              if (elementEnd === null) return null;
              at = elementEnd;
              break;
            }
            default:
              return null;
          }
        }
        continue;
      }
      return null;
    }
  }
  // The children, up to the closing tag.
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) return null;
    switch (text[at2]) {
      case ch("{"):
        at = closeFrom(text, at + 1, ch("}"), innerDepth);
        break;
      case ch("<"): {
        const next = skipTrivia(text, at + 1);
        if (next < text.length && text[next] === ch("/")) {
          const name = skipTrivia(text, next + 1);
          const close = skipTrivia(text, jsxTagNameEnd(text, name));
          return close < text.length && text[close] === ch(">") ? close + 1 : null;
        }
        const elementEnd = jsxElementEnd(text, at, innerDepth);
        if (elementEnd === null) return null;
        at = elementEnd;
        break;
      }
      case ch("}"):
      case ch(">"):
        // Neither can occur in JSX text.
        return null;
      default:
        at++;
    }
  }
}

/**
 * Scans from `start`, which is directly inside brackets, and returns the position after the
 * matching `closer`. The content is skipped token by token: brackets are matched, and strings,
 * templates, comments, regular expressions and JSX text are skipped as a whole. Returns the end of
 * the text if the brackets are never closed.
 */
function closeFrom(text: Bytes, start: usize, closer: u8, jsxDepth: u32): usize {
  return tryCloseFrom(text, start, closer, jsxDepth) ?? text.length;
}

/**
 * The position past the bracket that matches the one at `open`, ignoring JSX. `null` if there's no
 * bracket at `open` or it's never closed.
 */
export function endOfBrackets(text: Bytes, open: usize): usize | null {
  if (open >= text.length) return null;
  const c = text[open];
  let closer: u8;
  switch (c) {
    case ch("("):
      closer = ch(")");
      break;
    case ch("["):
      closer = ch("]");
      break;
    case ch("{"):
      closer = ch("}");
      break;
    default:
      return null;
  }
  return tryCloseFrom(text, open + 1, closer, 0);
}

/** `closeFrom`, but returns `null` if the brackets are never closed. */
function tryCloseFrom(text: Bytes, start: usize, closer: u8, jsxDepth: u32): usize | null {
  const next = skipTrivia(text, start);
  if (next < text.length && text[next] === closer) return next + 1;
  const open = pinned(Buf.of(oneByte(closer)));
  // The open brackets, outermost first. A `` ` `` represents the `${` of a template.
  let at: usize = start;
  let x: u8 | null;
  if (start >= 1) {
    const at = start - 1;
    x = at < text.length ? text[at] : null;
  } else {
    x = null;
  }
  let expressionCanStart: boolean = x === null || holdsFor(x, b => isAsciiBlank(b) || hasByte("([{},;:=!&|?+-*%<>~^", b));
  for (;;) {
    at = skipTrivia(text, at);
    const at2 = at;
    if (at2 >= text.length) return null;
    const c = text[at2];
    matched: {
      arm: {
        switch (c) {
          case ch("("):
          case ch("["):
          case ch("{"):
            open.push(c === ch("(") ? ch(")") : c === ch("[") ? ch("]") : ch("}"));
            at++;
            expressionCanStart = true;
            break matched;
          case ch("}"):
            if (open.length > 0 && open.room[open.length - 1] === ch("`")) {
              const [end, isSubstitution]: [usize, boolean] = templateText(text, at + 1);
              if (!isSubstitution) open.length > 0 ? open.pop() : null;
              at = end;
              expressionCanStart = isSubstitution;
              break matched;
            }
            break arm;
          case ch(")"):
          case ch("]"):
            break arm;
          case ch('"'):
          case ch("'"):
            at = stringEnd(text, at);
            expressionCanStart = false;
            break matched;
          case ch("`"): {
            const [end, isSubstitution]: [usize, boolean] = templateText(text, at + 1);
            if (isSubstitution) open.push(ch("`"));
            at = end;
            expressionCanStart = isSubstitution;
            break matched;
          }
          case ch("/"):
            if (expressionCanStart) {
              at = regexEnd(text, at);
              expressionCanStart = false;
              break matched;
            }
            break;
          case ch("<"): {
            const element: usize | null = expressionCanStart ? jsxElementEnd(text, at, jsxDepth) : null;
            if (element !== null) {
              at = element;
              expressionCanStart = false;
            } else {
              const at2 = at + 1;
              if (
                at2 < text.length &&
                text[at2] === ch("/") &&
                holdsFor(at + 2, at2 => !(at2 < text.length && (text[at2] === 42 || text[at2] === 47)))
              ) {
                // The start of a closing tag.
                at += 2;
                expressionCanStart = false;
              } else {
                at++;
                expressionCanStart = true;
              }
            }
            break matched;
          }
          case ch("+"):
          case ch("-"): {
            const at2 = at + 1;
            if (at2 < text.length && text[at2] === c) {
              // `++` and `--` can come before or after an operand, so `expression_can_start` doesn't
              // change.
              at += 2;
              break matched;
            }
            break;
          }
          case ch("0"):
          case ch("1"):
          case ch("2"):
          case ch("3"):
          case ch("4"):
          case ch("5"):
          case ch("6"):
          case ch("7"):
          case ch("8"):
          case ch("9"):
            at = numberEnd(text, at);
            expressionCanStart = false;
            break matched;
          case ch("."): {
            const at2 = at + 1;
            if (at2 < text.length && isAsciiDigit(text[at2])) {
              at = numberEnd(text, at);
              expressionCanStart = false;
              break matched;
            }
            break;
          }
        }
        if (isIdentifierStart(c) || c === ch("#")) {
          const end = Math.min(Math.max(wordEnd(text, at), at + 1), text.length);
          expressionCanStart = isKeywordBeforeExpression(cut(text, at, end));
          at = end;
          break matched;
        }
        at++;
        expressionCanStart = true;
        break matched;
      }
      at++;
      // An unmatched closer is skipped. One that closes an outer bracket also closes the
      // brackets open inside it.
      const depth: usize | null = lastPositionFrom(0, open.length, i => open.room[i] === c);
      if (depth !== null) {
        open.truncate(depth);
        if (open.length === 0) return at;
      }
      expressionCanStart = c === ch("}");
    }
  }
}

/**
 * The HIR of a file and its text. Every function returns `node.End()` of the node it is named
 * after, unless stated otherwise.
 */
export class Spans implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly text: Bytes,
  ) {}

  static of(hir: Pinned<FileInInArena>): Spans {
    "use inline";
    return new Spans(hir, cowDeref_U8s(hir.text));
  }

  /** The byte at `at`, or 0 past the end. */
  byte(at: usize): u8 {
    return at < this.text.length ? this.text[at] : 0;
  }

  skipTrivia(at: usize): usize {
    return skipTrivia(this.text, at);
  }

  /** Returns the position past `token` if it's the next token after `at`, otherwise `at`. */
  eat(at: usize, token: Bytes): usize {
    const start = this.skipTrivia(at);
    if (start <= this.text.length) {
      const rest = cut(this.text, start);
      if (startsWith(rest, token)) return start + token.length;
    }
    return at;
  }

  /** `LanguageVariantJSX` */
  isJsx(): boolean {
    "use inline";
    const kind = this.hir.kind;
    return kind === FileKind.Tsx || kind === FileKind.Json || this.hir.isJs;
  }

  /**
   * `close_from`: `at` is directly inside brackets, and the result is the position after the
   * matching `closer`.
   */
  close(at: usize, closer: u8): usize {
    const jsxDepth = this.isJsx() ? MAX_JSX_DEPTH : 0;
    return closeFrom(this.text, at, closer, jsxDepth);
  }

  /** The position past the bracketed group opened at `open`. */
  bracket(open: usize): usize {
    switch (this.byte(open)) {
      case ch("("):
        return this.close(open + 1, ch(")"));
      case ch("["):
        return this.close(open + 1, ch("]"));
      case ch("{"):
        return this.close(open + 1, ch("}"));
      default:
        return this.token(open);
    }
  }

  /** `GetRangeOfTokenAtPosition` */
  token(at: usize): usize {
    return tokenEnd(this.text, at, this.isJsx());
  }

  /** `Loc.End()` of a diagnostic stored with `start` and `end` (`hir::Diagnostic::end`). */
  diagnosticEnd(start: u32, end: u32): u32 {
    // In a JSDoc comment the line break is a token.
    // `getErrorSpanForNode` (parser.go): a missing JSON value ends before it starts.
    // `jsErrorAtRange`: so does a missing node, which starts after the trivia it precedes.
    // No end was given.
    if (end === 0xffffffff) return start;
    if (end !== 0 && (end >= start || this.hir.kind === FileKind.Json)) return end;
    if (end !== 0 && this.hir.isJs && this.skipTrivia(end) === start) return end;
    const byte = this.byte(start);
    if ((byte === 10 || byte === 13) && !fileInIsInJsdoc(this.hir, start)) return start;
    return Math.max(this.token(start) >>> 0, start);
  }

  /**
   * The name that starts at `at`: an identifier, a private name, a string, a number, `[computed]`, or a binding
   * pattern. Anything else is treated as a single token.
   */
  withName(at: usize): usize {
    const byte = this.byte(at);
    if (byte === ch("[") || byte === ch("{")) return this.bracket(at);
    return this.token(at);
  }

  typePos(node: TypeNodeId): usize {
    "use inline";
    return node < this.hir.types.length ? this.hir.types[node].pos : 0;
  }

  /** `e` in the source, including enclosing parentheses. */
  expr(e: ExprId): usize {
    const all = parenthesesAround(this.hir, e);
    if (all.length > 0) {
      const outermost = all[all.length - 1];
      return outermost[2];
    }
    return this.exprInside(e);
  }

  /** `e` itself, excluding enclosing parentheses. */
  exprInside(e: ExprId): usize {
    "use inline";
    return e < this.hir.exprs.length ? this.hir.exprs[e].end : 0;
  }

  /** An object literal property. */
  prop(p: PropId): usize {
    "use inline";
    return p < this.hir.props.length ? this.hir.props[p].end : 0;
  }

  /** An object literal property's name. */
  propName(p: PropId): usize {
    "use inline";
    if (p >= this.hir.props.length) return 0;
    const prop = this.hir.props[p];
    return this.key(prop.key, prop.pos);
  }

  /** The name `key`, located at `pos`. */
  key(key: PropKey, pos: usize): usize {
    if (key.kind === PropKeyKind.Computed) {
      const end = this.expr(key.value);
      // `parseComputedPropertyName`
      let next: usize = this.skipTrivia(end);
      const list = this.hir.jsdocAsterisks;
      const all: Lasting<u32[]> = list !== null ? list.all() : [];
      const key2 = next >>> 0;
      if (!(searchBy(all, x => orderOf(x, key2)) instanceof ThrownUsize)) next = this.skipTrivia(next + 1);
      // Errors in a JSDoc comment aren't parse diagnostics.
      if (this.byte(next) !== ch("]") && (this.hir.hasParseDiagnostics || fileInIsInJsdoc(this.hir, pos >>> 0))) return end;
      // `createMissingIdentifier`. `""` and `[""]` have the same key.
      return this.close(end, ch("]"));
    }
    if (key.kind === PropKeyKind.Name && key.value === empty) {
      const byte = this.byte(pos);
      if (!(byte === 34 || byte === 39 || byte === 91)) return pos;
    }
    return this.withName(pos);
  }

  /**
   * `node` in the source, including the enclosing parentheses that open at `floor` or later.
   * `floor` is the start of the type whose first part is `node`. Parentheses before `floor`
   * enclose that outer type. Pass 0 for a type that isn't part of another.
   */
  tyIn(node: TypeNodeId, floor: usize): usize {
    let end: usize = this.ty(node);
    const pos = this.typePos(node);
    let at: usize = pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(this.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = this.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    for (let i = next(); i !== null; i = next()) {
      end = this.eat(end, letters(")"));
    }
    return end;
  }

  /** `node` itself, excluding enclosing parentheses. */
  ty(node: TypeNodeId): usize {
    "use inline";
    return node < this.hir.types.length ? this.hir.types[node].end : 0;
  }

  /** The position past the type arguments `args`, which follow `at`, or `at` if there are none. */
  typeArgs(args: IdList<TypeNodeId>, at: usize): usize {
    const range = args.range();
    const ids = this.hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom < to) {
      const last = typeNodeIdFrom(ids[to - 1 - 0]);
      return this.closeAngle(this.tyIn(last, at));
    }
    // `f<>`
    const open = this.eat(at, letters("<"));
    const close = this.eat(open, letters(">"));
    if (open !== at && close !== open) return close;
    return at;
  }

  /** The position past the `>` of a list whose last element ends at `at`. */
  closeAngle(at: usize): usize {
    "use inline";
    return this.eat(this.eat(at, letters(",")), letters(">"));
  }

  tupleElem(elem: TupleElemId): usize {
    "use inline";
    const list = this.hir.tupleElems;
    const all: Lasting<TupleElem[]> = list !== null ? list.all() : [];
    return elem < all.length ? all[elem].end : 0;
  }

  typeParam(tp: TypeParamId): usize {
    "use inline";
    return tp < this.hir.typeParams.length ? this.hir.typeParams[tp].end : 0;
  }

  pat(pat: PatId): usize {
    "use inline";
    return pat < this.hir.pats.length ? this.hir.pats[pat].end : 0;
  }

  patProp(p: PatPropId): usize {
    "use inline";
    return p < this.hir.patProps.length ? this.hir.patProps[p].end : 0;
  }

  patElem(p: PatElemId): usize {
    "use inline";
    return p < this.hir.patElems.length ? this.hir.patElems[p].end : 0;
  }

  varDecl(decl: VarDeclId): usize {
    "use inline";
    return decl < this.hir.varDecls.length ? this.hir.varDecls[decl].loc.end : 0;
  }

  /**
   * End of the JSDoc tag that starts at `at`: the start of the next tag, or the position before
   * the `* /` if it's the last tag.
   * `parseTagComments`: an `@` in braces or inside a word doesn't start a tag.
   */
  jsdocTag(at: usize): usize {
    const comments = this.hir.jsdocComments;
    const all: Lasting<[u32, u32][]> = comments !== null ? comments.all() : [];
    const point = partitionPoint(all, 0, all.length, comment => comment[0] <= at);
    if (point < 1) return at;
    const all2: Lasting<[u32, u32][]> = comments !== null ? comments.all() : [];
    const at2 = point - 1;
    const x: [u32, u32] | null = at2 < all2.length ? all2[at2] : null;
    if (x === null) return at;
    const commentEnd = x[1];
    const last = Math.min(Math.max(commentEnd - 2, 0), this.text.length);
    let depth: usize = 0;
    const from = at + 1;
    for (let next = from; next < last; next++) {
      const c = this.text[next];
      switch (c) {
        case ch("{"):
          depth++;
          continue;
        case ch("}"):
          depth = Math.max(depth - 1, 0);
          continue;
        case ch("@"):
          if (depth === 0 && !isAsciiAlphanumeric(this.text[next - 1])) return next;
          break;
      }
    }
    return Math.max(last, at);
  }

  param(param: ParamId): usize {
    "use inline";
    return param < this.hir.params.length ? this.hir.params[param].loc.end : 0;
  }

  /**
   * `getErrorRangeForArrowFunction`: for an arrow function whose block spans several lines the
   * range is the first line.
   */
  arrowErrorEnd(e: ExprId, f: FnId): usize {
    const end = this.exprInside(e);
    if (f < this.hir.fns.length) {
      const func = this.hir.fns[f];
      if (func.body.kind === FnBodyKind.Block) return Math.min(lineEnd(this.text, this.eat(func.anchor, letters("=>"))), end);
    }
    return end;
  }
}

export function checkerSpans(self: Checker, file: FileId): Spans {
  return Spans.of(checkerHir(self, file));
}

/** `node.End()` of the expression `e` including enclosing parentheses. Pairs with `start_of`. */
export function endOfExpr(self: Checker, file: FileId, e: ExprId): u32 {
  "use inline";
  return checkerSpans(self, file).expr(e) >>> 0;
}

/**
 * `node.End()` of `e` itself, before any `)` that encloses the whole of it. Pairs with
 * `start_inside_parentheses`.
 */
export function endInsideParentheses(self: Checker, file: FileId, e: ExprId): u32 {
  "use inline";
  return checkerSpans(self, file).exprInside(e) >>> 0;
}

/**
 * The end of `GetErrorRangeForNode` of `e` including enclosing parentheses. Pairs with
 * `error_start_of`.
 */
export function errorEndOf(self: Checker, file: FileId, e: ExprId): u32 {
  if (isParenthesized(checkerHir(self, file), e)) return endOfExpr(self, file, e);
  return errorEndInsideParentheses(self, file, e);
}

/**
 * The same for `e` itself, excluding enclosing parentheses. Pairs with
 * `error_start_inside_parentheses`.
 */
export function errorEndInsideParentheses(self: Checker, file: FileId, e: ExprId): u32 {
  const hir = checkerHir(self, file);
  const spans = checkerSpans(self, file);
  if (e >= hir.exprs.length) return 0;
  const expr = hir.exprs[e];
  const kind = expr.kind;
  let reportsAtSingleToken: boolean;
  if (kind.kind === ExprKindTag.Fn) {
    const f = kind.value;
    if (f < hir.fns.length && hir.fns[f].kind === FnKind.Arrow) return spans.arrowErrorEnd(e, f) >>> 0;
    const kind2 = f < hir.fns.length ? hir.fns[f].kind : null;
    reportsAtSingleToken = kind2 === FnKind.Expr;
  } else if (kind.kind === ExprKindTag.Class || kind.kind === ExprKindTag.Satisfies || kind.kind === ExprKindTag.Yield) {
    reportsAtSingleToken = true;
  } else {
    reportsAtSingleToken = false;
  }
  // A name, the keyword, or the first token where there is no name.
  if (reportsAtSingleToken) return spans.withName(errorStartInsideParentheses(self, file, e)) >>> 0;
  return spans.exprInside(e) >>> 0;
}

/** `node.End()` of the property `p` of an object literal, or of the JSX attribute `p`. */
export function endOfProp(self: Checker, file: FileId, p: PropId): u32 {
  "use inline";
  return checkerSpans(self, file).prop(p) >>> 0;
}

/** `node.End()` of the name of the property `p` of an object literal, `[computed]` included, or of the JSX attribute `p`. */
export function endOfPropName(self: Checker, file: FileId, p: PropId): u32 {
  if (isJsxAttr(self, file, p)) return endOfJsxAttrName(self, file, p);
  return checkerSpans(self, file).propName(p) >>> 0;
}

function isJsxAttr(self: Checker, file: FileId, p: PropId): boolean {
  const all = checkerBound(self, file).propOwner;
  if (p >= all.length) return false;
  const exprs = checkerHir(self, file).exprs;
  const at = all[p];
  const expr = at < exprs.length ? exprs[at] : null;
  if (expr === null) return false;
  return expr.kind.kind === ExprKindTag.Jsx;
}

/** `node.End()` of JSX attribute `p`'s name. */
export function endOfJsxAttrName(self: Checker, file: FileId, p: PropId): u32 {
  const hir = checkerHir(self, file);
  if (p < hir.props.length) {
    const prop = hir.props[p];
    return jsxNameEnd(cowDeref_U8s(hir.text), prop.pos) >>> 0;
  }
  return 0;
}

/**
 * `node.End()` of the type node `node`. Parentheses around a type aren't stored, and the ones
 * around all of `node` aren't counted. Pairs with `hir[node].pos`.
 */
export function endOfTypeNode(self: Checker, file: FileId, node: TypeNodeId): u32 {
  "use inline";
  return checkerSpans(self, file).ty(node) >>> 0;
}

/**
 * `node.End()` of the node for `node` that starts at `start`. Includes the parentheses around `node` that open at
 * `start` or later.
 */
export function endOfTypeNodeFrom(self: Checker, file: FileId, node: TypeNodeId, start: u32): u32 {
  "use inline";
  return checkerSpans(self, file).tyIn(node, start) >>> 0;
}

/**
 * End of the last type in `args`, parentheses included, which is the end of the list before
 * its `>`. 0 for an empty list.
 */
export function endOfTypeArgs(self: Checker, file: FileId, args: IdList<TypeNodeId>): u32 {
  const all = checkerHir(self, file).ids;
  const range = args.range();
  const ids = checkerHir(self, file).ids;
  const [rangeFrom, to] = range;
  if (rangeFrom < to) {
    const last = typeNodeIdFrom(ids[to - 1 - 0]);
    return checkerSpans(self, file).tyIn(last, 0) >>> 0;
  }
  return 0;
}

/** `node.End()` of an element of a tuple type. */
export function endOfTupleElem(self: Checker, file: FileId, elem: TupleElemId): u32 {
  "use inline";
  return checkerSpans(self, file).tupleElem(elem) >>> 0;
}

/** `node.End()` of a type parameter. */
export function endOfTypeParam(self: Checker, file: FileId, tp: TypeParamId): u32 {
  "use inline";
  return checkerSpans(self, file).typeParam(tp) >>> 0;
}

/** `node.End()` of the binding name or pattern `pat`. */
export function endOfPat(self: Checker, file: FileId, pat: PatId): u32 {
  "use inline";
  return checkerSpans(self, file).pat(pat) >>> 0;
}

/** `node.End()` of the binding element `p` of an object pattern. */
export function endOfPatProp(self: Checker, file: FileId, p: PatPropId): u32 {
  "use inline";
  return checkerSpans(self, file).patProp(p) >>> 0;
}

/** `node.End()` of the binding element `p` of an array pattern. */
export function endOfPatElem(self: Checker, file: FileId, p: PatElemId): u32 {
  "use inline";
  return checkerSpans(self, file).patElem(p) >>> 0;
}

function rangeOfPat(self: Checker, file: FileId, pat: PatId): [u32, u32] {
  const all = checkerHir(self, file).pats;
  const start = pat < all.length ? all[pat].pos : 0;
  return [start, endOfPat(self, file, pat)];
}

/** `GetErrorRangeForNode` of the binding element `p` of an object pattern: the name or pattern it binds. */
export function errorRangeOfPatProp(self: Checker, file: FileId, p: PatPropId): [u32, u32] {
  const all = checkerHir(self, file).patProps;
  if (p < all.length) {
    const prop = all[p];
    return rangeOfPat(self, file, prop.value);
  }
  return [0, 0];
}

/** `GetErrorRangeForNode` of the binding element `p` of an array pattern: the name or pattern it binds. */
function errorRangeOfPatElem(self: Checker, file: FileId, p: PatElemId): [u32, u32] {
  const all = checkerHir(self, file).patElems;
  if (p < all.length) {
    const elem = all[p];
    return rangeOfPat(self, file, elem.pat);
  }
  return [0, 0];
}

/**
 * `node.End()` of the statement `s`, including its `;`. The declaration list in the head of a
 * `for` is a statement here and has no `;`.
 */
export function endOfStmt(self: Checker, file: FileId, s: StmtId): u32 {
  const all = checkerHir(self, file).stmts;
  return s < all.length ? all[s].loc.end : 0;
}

/**
 * `GetErrorRangeForNode` of the statement `s`: a declaration's name or, if it has none, its first token; the
 * keyword of a `return`; all of any other statement.
 */
function errorRangeOfStmt(self: Checker, file: FileId, s: StmtId): [u32, u32] {
  const hir = checkerHir(self, file);
  const spans = checkerSpans(self, file);
  if (s >= hir.stmts.length) return [0, 0];
  const kind = hir.stmts[s].kind;
  const start = hir.stmts[s].start;
  const loc = hir.stmts[s].loc;
  let name: [SemaAtom, u32] | null;
  switch (kind.kind) {
    case StmtKindTag.Fn: {
      const f = kind.value;
      if (f < hir.fns.length && (hir.fns[f].flags & FLAGS_REPARSED) !== 0) return [start, loc.end];
      const f2 = kind.value;
      if (f2 < hir.fns.length) {
        const f3 = hir.fns[f2];
        name = [f3.name, f3.namePos];
      } else {
        name = null;
      }
      break;
    }
    case StmtKindTag.Class: {
      const c = kind.value;
      if (c < hir.classes.length) {
        const c2 = hir.classes[c];
        name = [c2.name, c2.namePos];
      } else {
        name = null;
      }
      break;
    }
    case StmtKindTag.Interface: {
      const i = kind.value;
      if (i < hir.interfaces.length) {
        const i2 = hir.interfaces[i];
        name = [i2.name, i2.namePos];
      } else {
        name = null;
      }
      break;
    }
    case StmtKindTag.TypeAlias: {
      const a = kind.value;
      if (a < hir.aliases.length) {
        const a2 = hir.aliases[a];
        name = [a2.name, a2.namePos];
      } else {
        name = null;
      }
      break;
    }
    case StmtKindTag.Enum: {
      const e = kind.value;
      const list = hir.enums;
      const all: Lasting<Enum[]> = list !== null ? list.all() : [];
      if (e < all.length) {
        const allE = all[e];
        name = [allE.name, allE.namePos];
      } else {
        name = null;
      }
      break;
    }
    case StmtKindTag.Module: {
      const m = kind.value;
      const list = hir.modules;
      const all: Lasting<Module[]> = list !== null ? list.all() : [];
      name = m < all.length ? [empty, all[m].namePos] : null;
      break;
    }
    case StmtKindTag.Return:
      name = [ATOM_NONE, start];
      break;
    default:
      // "if it's reparsed, the node itself": an `@overload` tag.
      return [start, loc.end];
  }
  let at: u32;
  done: {
    if (name !== null) {
      const [name2, namePos] = name;
      if (atomIsSome(name2)) {
        at = namePos;
        break done;
      }
    }
    at = start;
  }
  return [at, spans.token(at) >>> 0];
}

/**
 * Position of the first token after the modifiers of the statement `s`: for a variable
 * statement, its `VariableDeclarationList`.
 */
export function startAfterModifiers(self: Checker, file: FileId, s: StmtId): u32 {
  const hir = checkerHir(self, file);
  const all = fileInModifierList(hir, fileInStmtModifiers(hir, s));
  if (all.length === 0) return hir.stmts[s].start;
  const last = all[all.length - 1];
  const kind = last.kind;
  const end = kind.kind === ModifierKindTag.Decorator ? endOfExpr(self, file, kind.value) : endOfTokenAt(self, file, last.pos);
  return skipTriviaFrom(self, file, end);
}

/** `GetErrorRangeForNode` of a `case` or `default` clause: up to its `:`. */
function errorRangeOfCase(self: Checker, file: FileId, case_: CaseId): [u32, u32] {
  const hir = checkerHir(self, file);
  if (case_ >= hir.cases.length) return [0, 0];
  const case2 = hir.cases[case_];
  const range = case2.body.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom < to) {
    const first = stmtIdFrom(ids[rangeFrom]);
    return [case2.pos, hir.stmts[first].loc.pos];
  }
  return [case2.pos, case2.end];
}

/** `GetErrorRangeForNode` of one declaration of a variable statement: its name or pattern. */
function errorRangeOfVarDecl(self: Checker, file: FileId, decl: VarDeclId): [u32, u32] {
  const all = checkerHir(self, file).varDecls;
  if (decl < all.length) {
    const allDecl = all[decl];
    return rangeOfPat(self, file, allDecl.pat);
  }
  return [0, 0];
}

/** `node.End()` of a `VariableDeclarationList`: the statement without its `;`. 0 if nothing is declared. */
export function endOfVarDeclList(self: Checker, file: FileId, decls: Span<VarDeclId>): u32 {
  const fromStart = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  if (fromStart < end) {
    const last = varDeclIdFrom(end - 1 - 0);
    return checkerSpans(self, file).varDecl(last) >>> 0;
  }
  return 0;
}

/** `node.End()` of whatever `func` is: a function, a method, an accessor, a signature with its `;`, a function type. */
export function endOfFn(self: Checker, file: FileId, func: FnId): u32 {
  const hir = checkerHir(self, file);
  const all = checkerBound(self, file).fns;
  const fnOwner = func < all.length ? all[func].owner : null;
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr) {
    const e = fnOwner.value;
    return hir.exprs[e].end;
  }
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Stmt) {
    const s = fnOwner.value;
    return hir.stmts[s].loc.end;
  }
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) {
    const m = fnOwner.value;
    return hir.members[m].loc.end;
  }
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Type) {
    const node = fnOwner.value;
    return hir.types[node].end;
  }
  return 0;
}

/** `GetErrorRangeForNode` of whatever `f` is. */
export function errorRangeOfFn(self: Checker, file: FileId, f: FnId): [u32, u32] {
  const spans = checkerSpans(self, file);
  const all = checkerHir(self, file).fns;
  if (f >= all.length) return [0, 0];
  const func = all[f];
  const fns = checkerBound(self, file).fns;
  const fnOwner = f < fns.length ? fns[f].owner : null;
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) {
    return errorRangeOfMember(self, file, fnOwner.value);
  }
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Stmt) {
    return errorRangeOfStmt(self, file, fnOwner.value);
  }
  if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr) {
    const e = fnOwner.value;
    const kind = func.kind;
    if (kind === FnKind.Expr || kind === FnKind.Arrow)
      return [errorStartInsideParentheses(self, file, e), errorEndInsideParentheses(self, file, e)];
  }
  const kind = func.kind;
  if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) return [func.namePos, spans.withName(func.namePos) >>> 0];
  return [func.start, endOfFn(self, file, f)];
}

/** `GetErrorRangeForNode` of a class: its name, or its first token if it has none. */
export function errorRangeOfClass(self: Checker, file: FileId, class_: ClassId): [u32, u32] {
  return getErrorRangeForNode(self, file, checkerHir(self, file).node<ClassId>(class_, classIdToNode));
}

/** `node.End()` of a class. */
export function endOfClass(self: Checker, file: FileId, class_: ClassId): u32 {
  return classOwnerEnd(checkerBound(self, file).classOwner[class_], checkerHir(self, file));
}

/**
 * `node.End()` of `Base<Args>` in the `extends` clause of a class (`ExpressionWithTypeArguments`). 0 if there's
 * none.
 */
function endOfClassExtends(self: Checker, file: FileId, class_: ClassId): u32 {
  const spans = checkerSpans(self, file);
  const all = checkerHir(self, file).classes;
  if (class_ < all.length) {
    const allClass = all[class_];
    if (exprIdIsSome(allClass.extends_)) return spans.typeArgs(allClass.extendsArgs, spans.expr(allClass.extends_)) >>> 0;
  }
  return 0;
}

/** `node.End()` of the JSDoc tag that starts at `pos`, and of the nodes synthesized from it. */
export function endOfJsdocTag(self: Checker, file: FileId, pos: u32): u32 {
  "use inline";
  return checkerSpans(self, file).jsdocTag(pos) >>> 0;
}

/** `node.End()` of a parameter. */
export function endOfParam(self: Checker, file: FileId, param: ParamId): u32 {
  "use inline";
  return checkerSpans(self, file).param(param) >>> 0;
}

/** `node.End()` of the name of a member, `[computed]` included. */
export function endOfMemberName(self: Checker, file: FileId, member: MemberId): u32 {
  const all = checkerHir(self, file).members;
  if (member < all.length) {
    const allMember = all[member];
    return checkerSpans(self, file).key(allMember.key, allMember.namePos) >>> 0;
  }
  return 0;
}

/**
 * `GetErrorRangeForNode` of a member: the name of a property, an accessor or a method of a class; a constructor
 * from its first token to the first `constructor` or string literal; all of a signature.
 */
export function errorRangeOfMember(self: Checker, file: FileId, m: MemberId): [u32, u32] {
  const hir = checkerHir(self, file);
  const spans = checkerSpans(self, file);
  if (m >= hir.members.length) return [0, 0];
  const member = hir.members[m];
  const all = checkerBound(self, file).memberOwner;
  const memberOwner = m < all.length ? all[m] : null;
  const isInClass = memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class;
  const kind = member.kind;
  matched: {
    switch (kind) {
      case MemberKind.Property:
      case MemberKind.Getter:
      case MemberKind.Setter:
        break matched;
      case MemberKind.Method:
        if (isInClass && (member.flags & FLAGS_REPARSED) === 0) break matched;
        break;
      case MemberKind.Constructor:
        if ((member.flags & FLAGS_REPARSED) === 0) {
          let at: usize = member.start;
          for (;;) {
            const end = spans.token(at);
            const holds = end <= at || holdsFor(spans.byte(at), byte => byte === 34 || byte === 39);
            if (holds || isText(cowDeref_U8s(unescapedIdentifier(cut(spans.text, at, end))), "constructor"))
              return [member.start, end >>> 0];
            at = spans.skipTrivia(end);
          }
          break matched;
        }
        break;
    }
    return [member.start, member.loc.end];
  }
  return [member.namePos, spans.key(member.key, member.namePos) >>> 0];
}

/** `GetErrorRangeForNode` of an enum member: its name. */
export function errorRangeOfEnumMember(self: Checker, file: FileId, m: EnumMemberId): [u32, u32] {
  const list = checkerHir(self, file).enumMembers;
  const all: Lasting<EnumMember[]> = list !== null ? list.all() : [];
  if (m < all.length) {
    const member = all[m];
    return [member.pos, endOfNameAt(self, file, member.pos)];
  }
  return [0, 0];
}

/** `node.End()` of `a` or `a as b` in an import. */
export function endOfImportSpec(self: Checker, file: FileId, spec: ImportSpecId): u32 {
  const all = checkerHir(self, file).importSpecs;
  if (spec < all.length) {
    const allSpec = all[spec];
    return allSpec.end;
  }
  return 0;
}

/** `node.End()` of `a` or `a as b` in an export. */
export function endOfExportSpec(self: Checker, file: FileId, spec: ExportSpecId): u32 {
  const all = checkerHir(self, file).exportSpecs;
  if (spec < all.length) {
    const allSpec = all[spec];
    return allSpec.end;
  }
  return 0;
}

/**
 * End of the name that starts at `pos`: an identifier, a private name, a string, a number,
 * `[computed]`, a binding pattern.
 */
export function endOfNameAt(self: Checker, file: FileId, pos: u32): u32 {
  "use inline";
  return checkerSpans(self, file).withName(pos) >>> 0;
}

/**
 * `node.End()` of the identifier `name` at `pos`. One that `ScanJSDocToken` returned can
 * contain `-`, which ends the token that `Scan` finds there. A missing identifier is empty.
 */
export function endOfIdentifierAt(self: Checker, file: FileId, name: SemaAtom, pos: u32): u32 {
  if (name === empty) return pos;
  const all = cowDeref_U8s(checkerHir(self, file).text);
  const restOfText = pos <= all.length ? cut(all, pos) : NOTHING;
  const name2 = atoms(self).bytes(name);
  if (name2.length !== 0 && startsWith(restOfText, name2)) return (pos + (name2.length >>> 0)) >>> 0;
  return endOfTokenAt(self, file, pos);
}

/**
 * `GetRangeOfTokenAtPosition`: the end of the token that starts at `pos`, operators of any
 * length included. Returns `pos` if there's no text, since the default library's text isn't
 * retained.
 */
export function endOfTokenAt(self: Checker, file: FileId, pos: u32): u32 {
  "use inline";
  return Math.max(checkerSpans(self, file).token(pos) >>> 0, pos);
}

/** End of the bracketed group opened at `open`: after the matching `)`, `]`, `}`. */
export function endOfBracketAt(self: Checker, file: FileId, open: u32): u32 {
  "use inline";
  return checkerSpans(self, file).bracket(open) >>> 0;
}

/** `SkipTrivia`: skips whitespace and comments starting at `pos`. */
export function skipTriviaFrom(self: Checker, file: FileId, pos: u32): u32 {
  "use inline";
  return checkerSpans(self, file).skipTrivia(pos) >>> 0;
}

/**
 * Returns the end of the token before `pos` by scanning back over whitespace and comments.
 * This is the position of a missing node, and `node.Pos()` of the node that starts at `pos`.
 */
export function endOfTokenBefore(self: Checker, file: FileId, pos: u32): u32 {
  return skipTriviaBack(cowDeref_U8s(checkerHir(self, file).text), pos) >>> 0;
}

/** `node.End()` */
export function endOfNode(self: Checker, file: FileId, node: Node): u32 {
  const hir = checkerHir(self, file);
  const data = hir.data(node);
  arm: {
    switch (data.kind) {
      case NodeDataKind.None:
        return 0;
      case NodeDataKind.File:
        return hir.sourceLen;
      case NodeDataKind.Part:
        switch (data.first) {
          case Part.Name: {
            const row = data.second;
            if (hir.data(row).kind === NodeDataKind.Prop) {
              const data = hir.data(row);
              if (data.kind === NodeDataKind.Prop) {
                return endOfPropName(self, file, data.value);
              }
              return 0;
            }
            break arm;
          }
          case Part.PropertyName:
          case Part.BindingsName:
          case Part.Label:
          case Part.ConstType:
            break arm;
          case Part.Base: {
            const row = data.second;
            const class_ = hir.classOf(row);
            const list = hir.classes[class_].extendsArgs;
            const [from2, to]: [usize, usize] = hir.classes[class_].extendsArgs.range();
            if (from2 < to) return endOfClassExtends(self, file, class_);
            return endOfExpr(self, file, hir.classes[class_].extends_);
          }
          case Part.Qualified: {
            const row = data.second;
            return endOfNode(self, file, row);
          }
          case Part.Opening: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Expr) {
              const e = data2.value;
              const kind = hir.exprs[e].kind;
              if (kind.kind === ExprKindTag.Jsx) {
                const j = kind.value;
                const list = hir.jsx;
                return (list !== null ? list.all() : [])[j].openingEnd;
              }
              return 0;
            }
            return 0;
          }
          case Part.Namespace:
          case Part.LocalName:
            return jsxIdentifierEnd(cowDeref_U8s(hir.text), hir.start(node)) >>> 0;
          case Part.ImportClause: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Stmt) {
              const s = data2.value;
              const kind = hir.stmts[s].kind;
              if (kind.kind === StmtKindTag.Import) {
                const i = kind.value;
                return hir.imports[i].clauseEnd;
              }
              return 0;
            }
            return 0;
          }
          case Part.NamedBindings: {
            const row = data.second;
            return endOfNode(self, file, nodeWith(row, Part.ImportClause));
          }
          case Part.JsxExpression: {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Expr) {
              const expressionAround = jsxExpressionAround(hir, data2.value);
              return expressionAround !== null ? expressionAround[1] : 0;
            }
            return 0;
          }
          case Part.Body:
          case Part.Literal: {
            const row = data.second;
            return endOfNode(self, file, row);
          }
          case Part.Extends:
          case Part.Implements:
          case Part.DeclarationList:
          case Part.CatchClause: {
            let last: Node = NODE_NONE;
            hir.forEachChild(node, child => {
              last = child;
              return false;
            });
            return endOfNode(self, file, last);
          }
          case Part.NameLiteral:
          case Part.Operand:
          case Part.Keyword:
          case Part.Specifier:
            if (hir.start(node) !== 0) return endOfTokenAt(self, file, hir.start(node));
            break;
          case Part.ExportClause: {
            const row = data.second;
            return endOfNode(self, file, nodeWith(row, Part.BindingsName));
          }
        }
        // The HIR doesn't store it.
        return 0;
      case NodeDataKind.Paren: {
        const p = data.value;
        return hir.parens[p][2];
      }
      case NodeDataKind.Expr:
        return endInsideParentheses(self, file, data.value);
      case NodeDataKind.Stmt:
        return endOfStmt(self, file, data.value);
      case NodeDataKind.Type:
        return endOfTypeNode(self, file, data.value);
      case NodeDataKind.Pat:
        return endOfPat(self, file, data.value);
      case NodeDataKind.PatProp:
        return endOfPatProp(self, file, data.value);
      case NodeDataKind.PatElem:
        return endOfPatElem(self, file, data.value);
      case NodeDataKind.Param:
        return endOfParam(self, file, data.value);
      case NodeDataKind.TypeParam:
        return endOfTypeParam(self, file, data.value);
      case NodeDataKind.Member: {
        const m = data.value;
        return hir.members[m].loc.end;
      }
      case NodeDataKind.Prop:
        return endOfProp(self, file, data.value);
      case NodeDataKind.VarDecl: {
        const d = data.value;
        return hir.varDecls[d].loc.end;
      }
      case NodeDataKind.Case: {
        const c = data.value;
        const list = hir.cases[c].body;
        const range = hir.cases[c].body.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        if (rangeFrom < to) {
          const last = stmtIdFrom(ids[to - 1 - 0]);
          return endOfStmt(self, file, last);
        }
        return errorRangeOfCase(self, file, c)[1];
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        const list = hir.enumMembers;
        return (list !== null ? list.all() : [])[m].loc.end;
      }
      case NodeDataKind.ImportSpec:
        return endOfImportSpec(self, file, data.value);
      case NodeDataKind.ExportSpec:
        return endOfExportSpec(self, file, data.value);
      case NodeDataKind.TupleElem:
        return endOfTupleElem(self, file, data.value);
      case NodeDataKind.Modifier: {
        const m = data.value;
        const kind = hir.modifiers[m].kind;
        if (kind.kind === ModifierKindTag.Decorator) {
          return endOfExpr(self, file, kind.value);
        }
        return endOfTokenAt(self, file, hir.modifiers[m].pos);
      }
      case NodeDataKind.Name: {
        const n = data.value;
        return endOfIdentifierAt(self, file, hir.names[n].text, hir.names[n].pos());
      }
    }
    unreachable();
  }
  return endOfNameAt(self, file, hir.start(node));
}

/** `GetErrorRangeForNode` */
export function getErrorRangeForNode(self: Checker, file: FileId, node: Node): [u32, u32] {
  const hir = checkerHir(self, file);
  const data = hir.data(node);
  arm: {
    switch (data.kind) {
      case NodeDataKind.File: {
        // A file's range is its first token.
        const start = skipTriviaFrom(self, file, 0);
        if (start === cowDeref_U8s(hir.text).length) return [0, NO_LENGTH];
        return [start, endOfTokenAt(self, file, start)];
      }
      case NodeDataKind.Expr: {
        const e = data.value;
        if (hir.isMissing(node)) {
          // `NodeIsMissing(errorNode)`: the range is empty, and the trivia that follows isn't
          // skipped.
          const pos = Math.min(hir.exprs[e].end, hir.exprs[e].pos);
          return [pos, pos];
        }
        const e2 = data.value;
        return [errorStartInsideParentheses(self, file, e2), errorEndInsideParentheses(self, file, e2)];
      }
      case NodeDataKind.Param: {
        const p = data.value;
        if (hir.params[p].loc.pos === hir.params[p].loc.end) return [hir.params[p].loc.pos, hir.params[p].loc.pos];
        break arm;
      }
      case NodeDataKind.Stmt:
        return errorRangeOfStmt(self, file, data.value);
      case NodeDataKind.Member:
        return errorRangeOfMember(self, file, data.value);
      case NodeDataKind.Prop:
        if (fnIdIsSome(hir.functionOf(node))) return errorRangeOfFn(self, file, hir.functionOf(node));
        break;
      case NodeDataKind.PatProp:
        return errorRangeOfPatProp(self, file, data.value);
      case NodeDataKind.PatElem:
        return errorRangeOfPatElem(self, file, data.value);
      case NodeDataKind.VarDecl:
        return errorRangeOfVarDecl(self, file, data.value);
      case NodeDataKind.Case:
        return errorRangeOfCase(self, file, data.value);
      case NodeDataKind.EnumMember:
        return errorRangeOfEnumMember(self, file, data.value);
      case NodeDataKind.Part:
        if (data.first === Part.NamedBindings && nodeIsSome(hir.withName(node)))
          return getErrorRangeForNode(self, file, hir.withName(node));
        break;
      case NodeDataKind.Type:
      case NodeDataKind.TypeParam:
      case NodeDataKind.TupleElem:
      case NodeDataKind.Modifier:
        break arm;
    }
    return [hir.start(node), endOfNode(self, file, node)];
  }
  return [hir.skipTriviaOfNodeAt(hir.start(node)), endOfNode(self, file, node)];
}
