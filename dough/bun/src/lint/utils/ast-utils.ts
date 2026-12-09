"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiUpper,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, rawEquals, subarray } from "dough";
import { contains, containsChar, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import {
  containsJsLineBreak,
  findJsLineBreak,
  isJsLineTerminator,
  isJsWhitespace,
  jsLineBreakLen,
  trimJsWhitespace,
  trimJsWhitespaceStart,
} from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8FirstCodepoint } from "../../bun-core/string/immutable/wtf8-text.ts";
import { charAndSize, endOfRun, isIdentifierStart, isTypeScriptIdentifierPart, lastChar } from "../../bun-core/string/index.ts";
import { sortSliceUnstable_U8 } from "../../collections/index-sort.ts";
import { OfU32AndBoolean } from "../../common/manuals.ts";
import { FnBodyKind, type Func, type Key, KeyKindTag, type Member, Modifier, Param, type Prop, TypeParam } from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, type List, slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import {
  type FromFrom as NodeFromFrom,
  astNodeNodeFrom,
  nodeAncestors,
  nodeAsExpr,
  nodeAsStmt,
  nodeFile,
  nodeFromAstStmtStmt,
  nodeFromExprExpr,
  nodeOwnerOrSelf,
  nodeSpan,
  nodeSpannedSpan,
} from "../ast/node.ts";
import { PatKindTag, type PatProp } from "../ast/pat.ts";
import { isImportAttributes } from "../ast/reach.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { TypeKindTag, type TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { global, usesTypescriptParser } from "../linter/globals/index.ts";
import type { File } from "../runner.ts";
import { type Scope, type SemanticSymbol, fileScope, globalNamed, nodeScope } from "../semantic/index.ts";
import { isOnSameLine, lineOf } from "../source.ts";
import { Span } from "../span.ts";
import {
  TokenKind,
  TokensToken,
  commentsBefore,
  skipTrivia,
  skipTriviaBack,
  tokenKindIsComment,
  tokenLen,
  tokensBefore,
  tokensIn,
} from "../tokens/index.ts";
import { AncestorMemo } from "./ancestor-memo.ts";
import { isClosingBraceToken, isClosingParenToken, isOpeningParenToken } from "./eslint-utils/token-predicate.ts";
import {
  estreeParent,
  estreeSpan,
  getNodeByRangeIndex,
  isAssignmentTarget,
  isChainRoot,
  isExpressionStatement,
  isInTypeQuery,
  normalize,
  typeAnnotationSpan,
} from "./estree-compat.ts";
import { isLowerCase, lastCodePoint, numberToString } from "./text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FnKind,
  MemberKind,
  PropKind,
  UnOp,
  VarKind,
} from "../../sema/hir.ts";

const GET_BINARY_OPERATOR_PRECEDENCE_TABLE: Inline<Lasting<i32[]>, 26> = [
  12, 12, 13, 13, 13, 15, 11, 11, 11, 8, 6, 7, 10, 10, 10, 10, 9, 9, 9, 9, 10, 10, 5, 4, 4, 0,
];

function tokenOrTextFrom<T extends FromFrom>(self: T): TokenOrText {
  "use inline";
  if (self instanceof TokensToken) return tokenOrTextFromTokensToken(self);
  if (self instanceof Uint8Array) return tokenOrTextFromBytes(self);
  if (self instanceof Buf) return tokenOrTextFromBuf(self);
  if (typeof self === "string") return tokenOrTextFromString(self);
  unreachable();
}

type FromFrom = TokensToken | Bytes | Buf | string;

/** ESLint's `COMMENTS_IGNORE_PATTERN.test(value)`, for a comment's value. */
export function matchesCommentsIgnorePattern(value: Bytes): boolean {
  const rest = trimJsWhitespaceStart(value);
  if (startsWithText(rest, "eslint") || startsWithText(rest, "jscs")) return true;
  let found: boolean = false;
  for (const item of ["jshint", "jslint", "istanbul", "globals", "global", "exported"] as const) {
    const text = stripPrefix(rest, item);
    if (text === null) continue;
    const cp = wtf8FirstCodepoint(text);
    if (cp !== null && isJsWhitespace(cp)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * ESLint's `STATEMENT_LIST_PARENTS.has(node.type)`, for a statement's parent: a `Program`, a `BlockStatement`, a
 * `StaticBlock` or a `SwitchCase`. A function's body is a `BlockStatement`, and the parent of a statement in it is the
 * `Func`.
 */
export function isStatementListParent(parent: Node): boolean {
  if (parent.kind === NodeKind.File || parent.kind === NodeKind.Func || parent.kind === NodeKind.Case) return true;
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Block || kind.kind === StmtKindTag.Switch) return true;
    return false;
  }
  return false;
}

/**
 * The ECMAScript version that defines the global variable `name`, numbered like `LanguageOptions.ecmaVersion`.
 * ESLint's `conf/globals.js`.
 */
function ecmascriptGlobalSince(name: Bytes): u32 | null {
  if (
    isText(name, "Array") ||
    isText(name, "Boolean") ||
    isText(name, "constructor") ||
    isText(name, "Date") ||
    isText(name, "decodeURI") ||
    isText(name, "decodeURIComponent") ||
    isText(name, "encodeURI") ||
    isText(name, "encodeURIComponent") ||
    isText(name, "Error") ||
    isText(name, "escape") ||
    isText(name, "eval") ||
    isText(name, "EvalError") ||
    isText(name, "Function") ||
    isText(name, "hasOwnProperty") ||
    isText(name, "Infinity") ||
    isText(name, "isFinite") ||
    isText(name, "isNaN") ||
    isText(name, "isPrototypeOf") ||
    isText(name, "Math") ||
    isText(name, "NaN") ||
    isText(name, "Number") ||
    isText(name, "Object") ||
    isText(name, "parseFloat") ||
    isText(name, "parseInt") ||
    isText(name, "propertyIsEnumerable") ||
    isText(name, "RangeError") ||
    isText(name, "ReferenceError") ||
    isText(name, "RegExp") ||
    isText(name, "String") ||
    isText(name, "SyntaxError") ||
    isText(name, "toLocaleString") ||
    isText(name, "toString") ||
    isText(name, "TypeError") ||
    isText(name, "undefined") ||
    isText(name, "unescape") ||
    isText(name, "URIError") ||
    isText(name, "valueOf")
  ) {
    return 3;
  }
  if (isText(name, "JSON")) return 5;
  if (
    isText(name, "ArrayBuffer") ||
    isText(name, "DataView") ||
    isText(name, "Float32Array") ||
    isText(name, "Float64Array") ||
    isText(name, "Int16Array") ||
    isText(name, "Int32Array") ||
    isText(name, "Int8Array") ||
    isText(name, "Intl") ||
    isText(name, "Map") ||
    isText(name, "Promise") ||
    isText(name, "Proxy") ||
    isText(name, "Reflect") ||
    isText(name, "Set") ||
    isText(name, "Symbol") ||
    isText(name, "Uint16Array") ||
    isText(name, "Uint32Array") ||
    isText(name, "Uint8Array") ||
    isText(name, "Uint8ClampedArray") ||
    isText(name, "WeakMap") ||
    isText(name, "WeakSet")
  ) {
    return 2015;
  }
  if (isText(name, "Atomics") || isText(name, "SharedArrayBuffer")) return 2017;
  if (isText(name, "BigInt") || isText(name, "BigInt64Array") || isText(name, "BigUint64Array") || isText(name, "globalThis")) return 2020;
  if (isText(name, "AggregateError") || isText(name, "FinalizationRegistry") || isText(name, "WeakRef")) return 2021;
  if (isText(name, "Float16Array") || isText(name, "Iterator")) return 2025;
  if (
    isText(name, "AsyncDisposableStack") ||
    isText(name, "DisposableStack") ||
    isText(name, "SuppressedError") ||
    isText(name, "Temporal")
  ) {
    return 2026;
  }
  return null;
}

/** ESLint's `name in ECMASCRIPT_GLOBALS`: the latest ECMAScript version defines the global variable `name`. */
export function isEcmascriptGlobal(name: Bytes): boolean {
  return ecmascriptGlobalSince(name) !== null;
}

/**
 * True if `name` is in oxlint's list of built-in globals, which has neither `Temporal` nor what the global object
 * inherits from `Object.prototype`.
 */
export function isBuiltinGlobalOfOxlint(name: Bytes): boolean {
  "use inline";
  return (
    !(
      isText(name, "constructor") ||
      isText(name, "hasOwnProperty") ||
      isText(name, "isPrototypeOf") ||
      isText(name, "propertyIsEnumerable") ||
      isText(name, "Temporal") ||
      isText(name, "toLocaleString") ||
      isText(name, "toString") ||
      isText(name, "valueOf")
    ) && isEcmascriptGlobal(name)
  );
}

/** ESLint's `isTokenOnSameLine`: `left` ends on the line where `right` starts. Each is a token, a comment or a node. */
export function isTokenOnSameLine<U extends { span(): Span }>(file: File, left: U, right: U): boolean {
  const between = left.span().between(right.span());
  if (between.start <= between.end) return isOnOneLine(file, between);
  return lineOf(file, between.start) === lineOf(file, between.end);
}

/** ESLint's `isTokenOnSameLine`: `left` ends on the line where `right` starts. Each is a token, a comment or a node. */
export function isTokenOnSameLine_SpanSpanSpanSpan(file: File, left: Span, right: Span): boolean {
  const between = left.span().between(right.span());
  if (between.start <= between.end) return isOnOneLine(file, between);
  return lineOf(file, between.start) === lineOf(file, between.end);
}

/**
 * True if `span` has no line break. It scans the start of the span, where most spans with a line break have their
 * first one. For the rest of a long span, such as many comments between two tokens, it uses the file's line table,
 * which doesn't take time proportional to the length.
 */
export function isOnOneLine(file: File, span: Span): boolean {
  if (span.len() <= SCANNED_PREFIX_LEN) return !containsJsLineBreak(slice(file, span));
  const middle = (span.start + SCANNED_PREFIX_LEN) >>> 0;
  return !containsJsLineBreak(slice(file, Span.new(span.start, middle))) && isOnSameLine(file, middle, span.end);
}

const SCANNED_PREFIX_LEN: u32 = 0x200;

/** True if a `/` follows a `yield` or an `await` in `text`. Whether that `/` divides depends on the enclosing function. */
function hasSlashAfterYieldOrAwait(text: Bytes): boolean {
  const all: Lasting<Bytes[]> = [letters("yield"), letters("await")];
  let found: boolean = false;
  for (const item of all) {
    let holds: boolean;
    block: {
      let rest = text;
      for (;;) {
        const found = indexOf(rest, item);
        if (found === null) break;
        const from = found + item.length;
        rest = from <= rest.length ? cut(rest, from) : NOTHING;
        const at = skipTrivia(rest, 0);
        if (at < rest.length && rest[at] === ch("/")) {
          holds = true;
          break block;
        }
      }
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Returns `equalTokens` for `left` and `right`, which follow the same tokens, no matter what both start in: code, a
 * regular expression or a template. Up to the first difference they're in the same context. `null` if a comment may
 * have started before that, or if the difference may be whitespace, a comment or an escape in a name.
 */
function equalTokensInAnyContext(left: Bytes, right: Bytes): boolean | null {
  const count = Math.min(left.length, right.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = left[i];
    const b = right[i];
    if (a !== b) break;
    count2++;
  }
  if (count2 > left.length) return null;
  const common = cut(left, 0, count2);
  const a = count2 < left.length ? left[count2] : null;
  const b = count2 < right.length ? right[count2] : null;
  if (a === null && b === null) return true;
  if (
    (a !== null && (a <= 32 || a === 47 || a === 42 || a === 92 || a === 60 || a === 33 || a === 45 || a >= 128)) ||
    (b !== null && (b <= 32 || b === 47 || b === 42 || b === 92 || b === 60 || b === 33 || b === 45 || b >= 128))
  )
    return null;
  const all: Lasting<Bytes[]> = [letters("//"), letters("/*"), letters("--")];
  if (all.some(x => contains(common, x))) return null;
  // `\u0061` and `\u{61}`
  let count3 = 0;
  for (let i = common.length - 1; i >= 0; i--) {
    const it = common[i];
    if (!(isAsciiHexDigit(it) || it === ch("{"))) break;
    count3++;
  }
  const to = count2 - count3;
  if (to > common.length) return null;
  return !endsWithText(cut(common, 0, to), "\\u") ? false : null;
}

/**
 * Returns `equalTokens` for the texts `left` and `right`, if it can tell without tokenizing them. It compares them
 * byte by byte, and whitespace and comments against whitespace and comments. Starting at a `/` that isn't a comment, a
 * template substitution, an escape in a name or a non-ASCII character outside a string, it defers to
 * `equalTokensInAnyContext`. `null` if that isn't enough, for example where only one of the two has
 * whitespace, which may or may not separate two tokens.
 */
function equalTokensOfPlainText(left: Bytes, right: Bytes): boolean | null {
  let l: usize = 0;
  let r: usize = 0;
  // The quote of the string, or of the template before its first substitution, that both are in. It's one token that
  // starts at the same position in both.
  let quote: u8 | null = null;
  for (;;) {
    if (quote !== null) {
      const at = l;
      if (at >= left.length) return null;
      const at2 = r;
      if (at2 >= right.length) return null;
      const a = left[at];
      const b = right[at2];
      if (a !== b) return false;
      if (a === ch("$")) {
        if (quote === ch("`")) {
          const at = l + 1;
          if (at < left.length && left[at] === ch("{")) {
            const f = (l: usize, r: usize): boolean | null => {
              if (!(l <= left.length)) return null;
              if (!(r <= right.length)) return null;
              const equalTokens: boolean | null = equalTokensInAnyContext(cut(left, l), cut(right, r));
              if (equalTokens === null) return null;
              if (equalTokens) return !hasSlashAfterYieldOrAwait(left) || null;
              return false;
            };
            return f(l, r);
          }
        }
      }
      if (a === ch("\\")) {
        const at = l + 1;
        if (!(at < left.length)) return null;
        const at2 = r + 1;
        if (!(at2 < right.length)) return null;
        if (left[at] !== right[at2]) return false;
        l += 1;
        r += 1;
      } else if (a === quote) {
        quote = null;
      }
      l += 1;
      r += 1;
      continue;
    }
    const at = l;
    const byte: u8 | null = at < left.length ? left[at] : null;
    const holds =
      (byte !== null && ((byte >= 9 && byte <= 13) || byte === 32 || byte === 47)) ||
      holdsFor(r, at => isSomeAnd(at < right.length ? right[at] : null, byte => (byte >= 9 && byte <= 13) || byte === 32 || byte === 47));
    if (holds) {
      const after = skipTrivia(left, l >>> 0);
      const after2 = skipTrivia(right, r >>> 0);
      if (after > l !== after2 > r) {
        // A word that ends in one text continues in the other.
        const at = l;
        const byte: u8 | null = at < left.length ? left[at] : null;
        const wordContinues =
          (byte !== null && (isAsciiAlphanumeric(byte) || byte === 95 || byte === 36)) ||
          holdsFor(r, at =>
            isSomeAnd(at < right.length ? right[at] : null, byte => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36),
          );
        const holds =
          wordContinues &&
          l > 0 &&
          holdsFor(l - 1, at =>
            isSomeAnd(at < left.length ? left[at] : null, byte => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36),
          );
        return holds ? false : null;
      }
      l = after;
      r = after2;
    }
    const at2 = l;
    const at3 = r;
    if (!(at2 < left.length) && !(at3 < right.length)) return true;
    if (!(at2 < left.length && at3 < right.length)) {
      return false;
    }
    const leftA = left[at2];
    const rightB = right[at3];
    if (leftA === ch("-")) {
      const at = l;
      const before = cut(left, 0, at);
      const rest = cut(left, at);
      if (startsWithText(rest, "-->") || (startsWithText(rest, "--") && endsWithText(before, "<!"))) return null;
    }
    if (rightB === ch("-")) {
      // `<!--` and `-->` can start a comment.
      const at = r;
      const before = cut(right, 0, at);
      const rest = cut(right, at);
      if (startsWithText(rest, "-->") || (startsWithText(rest, "--") && endsWithText(before, "<!"))) return null;
    }
    if (leftA === 47 || leftA === 92 || leftA >= 128 || rightB === 47 || rightB === 92 || rightB >= 128) {
      if (leftA === rightB) {
        const f = (l: usize, r: usize): boolean | null => {
          if (!(l <= left.length)) return null;
          if (!(r <= right.length)) return null;
          const equalTokens: boolean | null = equalTokensInAnyContext(cut(left, l), cut(right, r));
          if (equalTokens === null) return null;
          if (equalTokens) return !hasSlashAfterYieldOrAwait(left) || null;
          return false;
        };
        return f(l, r);
      }
      return null;
    }
    if (leftA !== rightB) return false;
    if (leftA === 34 || leftA === 39 || leftA === 96) quote = leftA as u8 | null;
    l += 1;
    r += 1;
  }
}

/** ESLint's `equalTokens`: `left` and `right` consist of the same tokens. */
export function equalTokens<U extends { span(): Span }>(file: File, left: U, right: U): boolean {
  "use inline";
  return equalTokensIn(file, left.span(), right.span());
}

/** ESLint's `equalTokens`: `left` and `right` consist of the same tokens. */
export function equalTokens_TyTypeNodeTyTypeNode(file: File, left: TypeNode, right: TypeNode): boolean {
  return equalTokensIn(file, left.span(), right.span());
}

function equalTokensIn(file: File, left: Span, right: Span): boolean {
  // In JSX, whitespace can be text, and what counts as a name depends on the position.
  if (file.hir.jsx.length === 0) {
    const answer = equalTokensOfPlainText(slice(file, left), slice(file, right));
    if (answer !== null) return answer;
  }
  const left2 = pinned(tokensIn(file, left));
  const right2 = pinned(tokensIn(file, right));
  const sizeHint = left2.sizeHint();
  const sizeHint2 = right2.sizeHint();
  if (sizeHint[0] !== sizeHint2[0]) return false;
  const iterator = pinned(left2.copy());
  const iterator2 = pinned(right2.copy());
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    all.push(next);
  }
  const tokens = all.all();
  let found: boolean = true;
  let count = 0;
  for (let l = iterator.next(); l !== null; l = iterator.next()) {
    if (count >= tokens.length) break;
    const i = count++;
    const r = tokens[i];
    if (!(l.raw.kind === r.raw.kind && l.hasSameValue(r))) {
      found = false;
      break;
    }
  }
  return found;
}

/** ESLint's `canContinueExpressionInClassBody`. */
export function canContinueExpressionInClassBody(token: TokensToken): boolean {
  const kind = token.raw.kind;
  if (kind === TokenKind.Punctuator) return token.is("[") || token.is("*");
  if (kind === TokenKind.Identifier || kind === TokenKind.Keyword) return token.is("in") || token.is("instanceof");
  return false;
}

/** `/^(?:0|0[0-7]*[89]\d*|[1-9](?:_?\d)*)$/u` */
function isDecimalIntegerText(raw: Bytes): boolean {
  if (raw.length === 1 && raw[0] === ch("0")) return true;
  if (raw.length >= 1 && raw[0] === ch("0")) {
    const rest = cut(raw, 1);
    return rest.every(x => isAsciiDigit(x)) && indexOfAny(rest, letters("89")) !== null;
  }
  if (raw.length >= 1 && raw[0] >= ch("1") && raw[0] <= ch("9")) {
    const rest = cut(raw, 1);
    let afterSeparator: boolean = false;
    for (const c of rest) {
      switch (c) {
        case ch("_"):
          if (!afterSeparator) {
            afterSeparator = true;
            continue;
          }
          break;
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
          afterSeparator = false;
          continue;
      }
      return false;
    }
    return !afterSeparator;
  }
  return false;
}

/** ESLint's `isDirectiveComment`. */
export function isDirectiveComment(comment: TokensToken): boolean {
  const value = trimJsWhitespace(comment.commentValue());
  const kind = comment.raw.kind;
  if (kind === TokenKind.Line) return startsWithText(value, "eslint-");
  if (kind === TokenKind.Block) {
    const all: Lasting<string[]> = ["eslint-", "eslint ", "globals ", "global ", "exported "];
    return all.some(x => startsWithText(value, x));
  }
  return false;
}

/** The argument of [`can_tokens_be_adjacent`]: a token, or source text to tokenize. */
export const enum TokenOrTextKind {
  Token,
  Text,
}
export type TokenOrText =
  | { readonly kind: TokenOrTextKind.Token; readonly first: TokenKind; readonly second: Bytes }
  | { readonly kind: TokenOrTextKind.Text; readonly value: Bytes };

export function tokenOrTextFromTokensToken(token: TokensToken): TokenOrText {
  "use inline";
  return { kind: TokenOrTextKind.Token, first: token.raw.kind, second: token.text() };
}

export function tokenOrTextFromString(text: string): TokenOrText {
  return { kind: TokenOrTextKind.Text, value: bytesNear(text) };
}

function tokenOrTextFromBytes(text: Bytes): TokenOrText {
  return { kind: TokenOrTextKind.Text, value: text };
}

function tokenOrTextFromBuf(text: Pinned<Buf>): TokenOrText {
  return { kind: TokenOrTextKind.Text, value: text.bytes() };
}

/** The end of the template piece that starts at `at`, after its `` ` `` or `}`, and whether a substitution follows. */
function endOfTemplatePiece(text: Bytes, at: usize): [usize, boolean] | null {
  for (;;) {
    if (at > text.length) return null;
    const index: usize | null = indexOfAny(cut(text, at), letters("`$\\"));
    if (index === null) return null;
    at += index;
    switch (text[at]) {
      case ch("`"):
        return [at + 1, false];
      case ch("$"): {
        const at2 = at + 1;
        if (at2 < text.length && text[at2] === ch("{")) return [at + 2, true];
        at++;
        break;
      }
      default:
        at += 2;
    }
  }
}

function endOfString(text: Bytes, start: usize): usize | null {
  const quote = text[start];
  let at: usize = start + 1;
  for (;;) {
    if (at >= text.length) return null;
    const c = text[at];
    if (c === ch("\\")) {
      const from = at + 1;
      const to = at + 3;
      at += from <= to && to <= text.length && isText(cut(text, from, to), "\r\n") ? 3 : 2;
    } else {
      if (c === 10 || c === 13) return null;
      if (c === quote) return at + 1;
      at++;
    }
  }
}

function endOfRegex(text: Bytes, start: usize): usize | null {
  let at: usize = start + 1;
  let inClass: boolean = false;
  outer: for (;;) {
    if (at > text.length) return null;
    if (jsLineBreakLen(cut(text, at)) !== 0) return null;
    if (at >= text.length) return null;
    const c = text[at];
    switch (c) {
      case ch("\\"):
        at++;
        break;
      case ch("["):
        inClass = true;
        break;
      case ch("]"):
        inClass = false;
        break;
      case ch("/"):
        if (!inClass) break outer;
        break;
    }
    at++;
  }
  return endOfRun(text, at + 1, isTypeScriptIdentifierPart);
}

/** A word after which a `/` starts a regular expression. */
function isKeywordBeforeExpression(word: Bytes): boolean {
  if (
    isText(word, "await") ||
    isText(word, "case") ||
    isText(word, "delete") ||
    isText(word, "do") ||
    isText(word, "else") ||
    isText(word, "in") ||
    isText(word, "instanceof") ||
    isText(word, "new") ||
    isText(word, "of") ||
    isText(word, "return") ||
    isText(word, "throw") ||
    isText(word, "typeof") ||
    isText(word, "void") ||
    isText(word, "yield")
  )
    return true;
  return false;
}

/** The first and last of `text`'s tokens and comments. `None` if there are none, or if `text` can't be tokenized. */
function firstAndLastToken(text: Bytes): [[TokenKind, Bytes], [TokenKind, Bytes]] | null {
  let tokenKind: [TokenKind, Bytes] | null = null;
  let last: [TokenKind, Bytes] | null = null;
  // True if a `/` here starts a regular expression instead of dividing.
  let isRegexAllowed: boolean = true;
  // For each open `{`, whether it's the `${` of a template.
  const braces = pinned(new Vec<boolean>(64));
  let at: usize = 0;
  for (;;) {
    at = endOfRun(text, at, c => isJsWhitespace(c >>> 0));
    if (at >= text.length) break;
    const c = text[at];
    const at3 = at + 1;
    const next = at3 < text.length ? text[at3] : null;
    let kind: TokenKind;
    let end: usize;
    matched: {
      switch (c) {
        case ch("/"):
          if (next === ch("/")) {
            const rest = cut(text, at);
            const jsLineBreak = findJsLineBreak(rest);
            kind = TokenKind.Line;
            end = at + (jsLineBreak !== null ? jsLineBreak[0] : rest.length);
            break matched;
          }
          if (next === ch("*")) {
            const x = at + 4;
            const from = at + 2;
            if (from > text.length) return null;
            const index = indexOf(cut(text, from), letters("*/"));
            if (index === null) return null;
            kind = TokenKind.Block;
            end = x + index;
            break matched;
          }
          if (isRegexAllowed) {
            const textEndOfRegex = endOfRegex(text, at);
            if (textEndOfRegex === null) return null;
            kind = TokenKind.RegularExpression;
            end = textEndOfRegex;
            break matched;
          }
          break;
        case ch('"'):
        case ch("'"): {
          const textEndOfString = endOfString(text, at);
          if (textEndOfString === null) return null;
          kind = TokenKind.String;
          end = textEndOfString;
          break matched;
        }
        case ch("`"): {
          const x: [usize, boolean] | null = endOfTemplatePiece(text, at + 1);
          if (x === null) return null;
          const [end2, opens] = x;
          if (opens) braces.push(true);
          kind = TokenKind.Template;
          end = end2;
          break matched;
        }
        case ch("}"):
          if (braces.length > 0 && braces.room[braces.length - 1] === true) {
            const x: [usize, boolean] | null = endOfTemplatePiece(text, at + 1);
            if (x === null) return null;
            const [end2, opens] = x;
            if (!opens) braces.length > 0 ? braces.pop() : null;
            kind = TokenKind.Template;
            end = end2;
            break matched;
          }
          break;
        case ch("#"):
          if (at === 0 && next === ch("!")) {
            const jsLineBreak: [usize, usize] | null = findJsLineBreak(text);
            kind = TokenKind.Shebang;
            end = jsLineBreak !== null ? jsLineBreak[0] : text.length;
            break matched;
          }
          kind = TokenKind.PrivateIdentifier;
          end = at + 1 + tokenLen(cut(text, at + 1));
          break matched;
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
          kind = TokenKind.Numeric;
          end = at + tokenLen(cut(text, at));
          break matched;
        case ch("."):
          if (next !== null && isAsciiDigit(next)) {
            kind = TokenKind.Numeric;
            end = at + tokenLen(cut(text, at));
            break matched;
          }
          break;
      }
      const end2 = at + Math.max(tokenLen(cut(text, at)), 1);
      const isWord =
        c === ch("\\") || isSomeAnd(wtf8FirstCodepoint(cut(text, at)), wtf8FirstCodepoint2 => isIdentifierStart(wtf8FirstCodepoint2));
      if (isWord && isKeywordBeforeExpression(cut(text, at, end2))) {
        kind = TokenKind.Keyword;
        end = end2;
      } else if (isWord) {
        kind = TokenKind.Identifier;
        end = end2;
      } else {
        if (c === ch("{")) {
          braces.push(false);
        } else if (c === ch("}")) {
          if (braces.length > 0) braces.pop();
        }
        kind = TokenKind.Punctuator;
        end = end2;
      }
    }
    if (!(at <= end && end <= text.length)) return null;
    tokenKind = tokenKind ?? [kind, cut(text, at, end)];
    last = [kind, cut(text, at, end)];
    const text2 = cut(text, at, end);
    let holds: boolean;
    if (kind === TokenKind.Punctuator && (isText(text2, "++") || isText(text2, "--"))) {
      holds = isRegexAllowed;
    } else if (kind === TokenKind.Punctuator) {
      holds = !(
        (text2.length === 1 && text2[0] === ch(")")) ||
        (text2.length === 1 && text2[0] === ch("]")) ||
        (text2.length === 1 && text2[0] === ch("}"))
      );
    } else if (kind === TokenKind.Keyword) {
      holds = true;
    } else {
      holds = tokenKindIsComment(kind) && isRegexAllowed;
    }
    isRegexAllowed = holds;
    at = end;
  }
  if (tokenKind === null) return null;
  if (last === null) return null;
  return [tokenKind, last];
}

/**
 * ESLint's `canTokensBeAdjacent`: true if `left` directly followed by `right` still lexes as these two tokens. Each is
 * a `Token` or text. For text, `left`'s last token or `right`'s first token counts.
 */
export function canTokensBeAdjacent2<U extends FromFrom>(left: TokenOrText, right: U): boolean {
  let left2: [TokenKind, Bytes] | null;
  if (left.kind === TokenOrTextKind.Token) {
    const { first: kind, second: text } = left;
    left2 = [kind, text];
  } else {
    const text = left.value;
    const andLastToken = firstAndLastToken(text);
    left2 = andLastToken !== null ? andLastToken[1] : null;
  }
  const tokenOrText = tokenOrTextFrom(right);
  let right2: [TokenKind, Bytes] | null;
  if (tokenOrText.kind === TokenOrTextKind.Token) {
    const kind = tokenOrText.first;
    const text = tokenOrText.second;
    right2 = [kind, text];
  } else {
    const text = tokenOrText.value;
    const andLastToken = firstAndLastToken(text);
    right2 = andLastToken !== null ? andLastToken[0] : null;
  }
  if (!(left2 !== null && right2 !== null)) return false;
  const [left3, leftText] = left2;
  const [right3, rightText] = right2;
  if (left3 === TokenKind.Shebang) return false;
  if ((left3 as TokenKind) === TokenKind.Punctuator || right3 === TokenKind.Punctuator) {
    if ((left3 as TokenKind) === TokenKind.Punctuator && right3 === TokenKind.Punctuator)
      return !(
        ((isText(leftText, "+") || isText(leftText, "++")) && (isText(rightText, "+") || isText(rightText, "++"))) ||
        ((isText(leftText, "-") || isText(leftText, "--")) && (isText(rightText, "-") || isText(rightText, "--")))
      );
    if ((left3 as TokenKind) === TokenKind.Punctuator && isText(leftText, "/")) {
      return !(right3 === TokenKind.Block || right3 === TokenKind.Line || right3 === TokenKind.RegularExpression);
    }
    return true;
  }
  const tokenKind = left3 as TokenKind;
  let holds: boolean = tokenKind === TokenKind.String || tokenKind === TokenKind.Template || tokenKind === TokenKind.Block;
  if (!holds) {
    switch (right3 as TokenKind) {
      case TokenKind.String:
      case TokenKind.Template:
      case TokenKind.Block:
      case TokenKind.Line:
      case TokenKind.PrivateIdentifier:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return (
    holds || ((left3 as TokenKind) !== TokenKind.Numeric && (right3 as TokenKind) === TokenKind.Numeric && startsWithText(rightText, "."))
  );
}

/**
 * ESLint's `canTokensBeAdjacent`: true if `left` directly followed by `right` still lexes as these two tokens. Each is
 * a `Token` or text. For text, `left`'s last token or `right`'s first token counts.
 */
export function canTokensBeAdjacent<U extends FromFrom, V extends FromFrom>(left: U, right: V): boolean {
  const tokenOrText = tokenOrTextFrom(left);
  let left2: [TokenKind, Bytes] | null;
  if (tokenOrText.kind === TokenOrTextKind.Token) {
    const kind = tokenOrText.first;
    const text = tokenOrText.second;
    left2 = [kind, text];
  } else {
    const text = tokenOrText.value;
    const andLastToken = firstAndLastToken(text);
    left2 = andLastToken !== null ? andLastToken[1] : null;
  }
  const tokenOrText2 = tokenOrTextFrom(right);
  let right2: [TokenKind, Bytes] | null;
  if (tokenOrText2.kind === TokenOrTextKind.Token) {
    const kind = tokenOrText2.first;
    const text = tokenOrText2.second;
    right2 = [kind, text];
  } else {
    const text = tokenOrText2.value;
    const andLastToken = firstAndLastToken(text);
    right2 = andLastToken !== null ? andLastToken[0] : null;
  }
  if (!(left2 !== null && right2 !== null)) return false;
  const [left3, leftText] = left2;
  const [right3, rightText] = right2;
  if (left3 === TokenKind.Shebang) return false;
  if ((left3 as TokenKind) === TokenKind.Punctuator || right3 === TokenKind.Punctuator) {
    if ((left3 as TokenKind) === TokenKind.Punctuator && right3 === TokenKind.Punctuator)
      return !(
        ((isText(leftText, "+") || isText(leftText, "++")) && (isText(rightText, "+") || isText(rightText, "++"))) ||
        ((isText(leftText, "-") || isText(leftText, "--")) && (isText(rightText, "-") || isText(rightText, "--")))
      );
    if ((left3 as TokenKind) === TokenKind.Punctuator && isText(leftText, "/")) {
      return !(right3 === TokenKind.Block || right3 === TokenKind.Line || right3 === TokenKind.RegularExpression);
    }
    return true;
  }
  const tokenKind = left3 as TokenKind;
  let holds: boolean = tokenKind === TokenKind.String || tokenKind === TokenKind.Template || tokenKind === TokenKind.Block;
  if (!holds) {
    switch (right3 as TokenKind) {
      case TokenKind.String:
      case TokenKind.Template:
      case TokenKind.Block:
      case TokenKind.Line:
      case TokenKind.PrivateIdentifier:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return (
    holds || ((left3 as TokenKind) !== TokenKind.Numeric && (right3 as TokenKind) === TokenKind.Numeric && startsWithText(rightText, "."))
  );
}

/**
 * ESLint's `canTokensBeAdjacent`: true if `left` directly followed by `right` still lexes as these two tokens. Each is
 * a `Token` or text. For text, `left`'s last token or `right`'s first token counts.
 */
export function canTokensBeAdjacent3<U extends FromFrom>(left: U, right: TokenOrText): boolean {
  const tokenOrText = tokenOrTextFrom(left);
  let left2: [TokenKind, Bytes] | null;
  if (tokenOrText.kind === TokenOrTextKind.Token) {
    const kind = tokenOrText.first;
    const text = tokenOrText.second;
    left2 = [kind, text];
  } else {
    const text = tokenOrText.value;
    const andLastToken = firstAndLastToken(text);
    left2 = andLastToken !== null ? andLastToken[1] : null;
  }
  let right2: [TokenKind, Bytes] | null;
  if (right.kind === TokenOrTextKind.Token) {
    const { first: kind, second: text } = right;
    right2 = [kind, text];
  } else {
    const text = right.value;
    const andLastToken = firstAndLastToken(text);
    right2 = andLastToken !== null ? andLastToken[0] : null;
  }
  if (!(left2 !== null && right2 !== null)) return false;
  const [left3, leftText] = left2;
  const [right3, rightText] = right2;
  if (left3 === TokenKind.Shebang) return false;
  if ((left3 as TokenKind) === TokenKind.Punctuator || right3 === TokenKind.Punctuator) {
    if ((left3 as TokenKind) === TokenKind.Punctuator && right3 === TokenKind.Punctuator)
      return !(
        ((isText(leftText, "+") || isText(leftText, "++")) && (isText(rightText, "+") || isText(rightText, "++"))) ||
        ((isText(leftText, "-") || isText(leftText, "--")) && (isText(rightText, "-") || isText(rightText, "--")))
      );
    if ((left3 as TokenKind) === TokenKind.Punctuator && isText(leftText, "/")) {
      return !(right3 === TokenKind.Block || right3 === TokenKind.Line || right3 === TokenKind.RegularExpression);
    }
    return true;
  }
  const tokenKind = left3 as TokenKind;
  let holds: boolean = tokenKind === TokenKind.String || tokenKind === TokenKind.Template || tokenKind === TokenKind.Block;
  if (!holds) {
    switch (right3 as TokenKind) {
      case TokenKind.String:
      case TokenKind.Template:
      case TokenKind.Block:
      case TokenKind.Line:
      case TokenKind.PrivateIdentifier:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return (
    holds || ((left3 as TokenKind) !== TokenKind.Numeric && (right3 as TokenKind) === TokenKind.Numeric && startsWithText(rightText, "."))
  );
}

/**
 * True if `func` is an ESTree `FunctionDeclaration`, `FunctionExpression` or `ArrowFunctionExpression`: it has a body
 * and isn't a static block.
 */
export function isFunctionWithBody(func: Func): boolean {
  "use inline";
  return func.hasBody() && func.kind() !== FnKind.StaticBlock;
}

/** True if ESTree calls `member` a `PropertyDefinition`. */
export function isPropertyDefinition(member: Member): boolean {
  return (
    member.kind() === MemberKind.Property &&
    (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0 &&
    member.parent().kind === NodeKind.Class
  );
}

/**
 * Returns `node` as a function if ESLint's `isFunction` is true for it: a `Func`, or the `Expr` or `Stmt` that owns
 * one.
 */
export function asFunction_AstNodeNode(node: Node): Func | null {
  return astUtilsFunctionOf(node);
}

/**
 * Returns `node` as a function if ESLint's `isFunction` is true for it: a `Func`, or the `Expr` or `Stmt` that owns
 * one.
 */
export function asFunction<U extends NodeFromFrom>(node: U): Func | null {
  "use inline";
  return astUtilsFunctionOf(astNodeNodeFrom(node));
}

function astUtilsFunctionOf(node: Node): Func | null {
  let func: Func;
  switch (node.kind) {
    case NodeKind.Func:
      func = node.value;
      break;
    case NodeKind.Expr: {
      const fn = node.value.asFn();
      if (fn === null) return null;
      func = fn;
      break;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const fn = statement.asFn();
      if (fn === null) return null;
      func = fn;
      break;
    }
    default:
      return null;
  }
  return isFunctionWithBody(func) ? func : null;
}

/**
 * ESLint's `isFunction`. An overload, a signature, a function type and a static block aren't functions, because ESTree
 * has other nodes for them.
 */
export function isFunction(node: Node): boolean {
  return asFunction_AstNodeNode(node) !== null;
}

/**
 * ESLint's `isFunction`. An overload, a signature, a function type and a static block aren't functions, because ESTree
 * has other nodes for them.
 */
export function isFunction_ExprExpr(node: Expr): boolean {
  "use inline";
  return asFunction(node) !== null;
}

/** ESLint's `isLoop`. */
export function isLoop(node: Node): boolean {
  if (node.kind === NodeKind.Stmt) {
    const statement = node.value;
    if (statement.isLoop()) return true;
  }
  return false;
}

/** ESLint's `getUpperFunction`: `node` if it's a function, otherwise the innermost function around it. */
export function getUpperFunction(node: Stmt): Func | null {
  const node2 = nodeFromAstStmtStmt(node);
  const iterator = pinned(nodeAncestors(node2));
  let found: Func | null = null;
  outer: {
    for (const item of [node2] as const) {
      const func = asFunction_AstNodeNode(item);
      if (func !== null) {
        found = func;
        break outer;
      }
    }
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const func = asFunction_AstNodeNode(next);
      if (func !== null) {
        found = func;
        break outer;
      }
    }
  }
  return found;
}

/** ESLint's `isBreakableStatement`: a loop or a `switch`. */
export function isBreakableStatement(statement: Stmt): boolean {
  return statement.isLoop() || statement.tag() === StmtTag.Switch;
}

/** `node.type === "Literal"` */
export function isLiteral(e: Expr): boolean {
  "use inline";
  switch (e.tag()) {
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.BigInt:
    case ExprTag.Regex:
      return true;
    default:
      return false;
  }
}

/**
 * `node.type === "MemberExpression"`: an `ExprKind.Dot` or an `ExprKind.Index`, but not the `a.b` in `<a.b />`,
 * which is a `JSXMemberExpression`, or in the type `typeof a.b`, which is a `TSQualifiedName`.
 */
export function isMemberExpression(e: Expr): boolean {
  const tag = e.tag();
  if (tag === ExprTag.Index) return true;
  if (tag === ExprTag.Dot) return !e.isJsxTagName() && !isInTypeQuery(e);
  return false;
}

/** ESLint's `isNullLiteral`. */
export function isNullLiteral(e: Expr): boolean {
  return e.tag() === ExprTag.Null;
}

/** ESLint's `isNullOrUndefined`: `null`, `undefined` or `void something`. */
export function isNullOrUndefined(e: Expr): boolean {
  return e.tag() === ExprTag.Null || e.unaryOp() === UnOp.Void || e.isIdent("undefined");
}

/** ESLint's `isStringLiteral`: a string literal or a template literal. */
export function isStringLiteral(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.String || tag === ExprTag.Template) return true;
  return false;
}

/** ESLint's `isNumericLiteral`: a number or a bigint. */
export function isNumericLiteral(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Number || tag === ExprTag.BigInt) return true;
  return false;
}

/** ESLint's `isStaticTemplateLiteral`: a template literal without substitutions. */
export function isStaticTemplateLiteral(e: Expr): boolean {
  "use inline";
  return e.asTemplate()?.getExprs().isEmpty(Expr) === true;
}

/** ESLint's `isDecimalInteger`: `5`, `1_000`, `089`, but not `5.0`, `0x5`, `05`, `5e0` or `5n`. */
export function isDecimalInteger(e: Expr): boolean {
  "use inline";
  return e.tag() === ExprTag.Number && isDecimalIntegerText(e.text());
}

/** ESLint's `isLogicalExpression`: `&&` or `||`, not `??`. */
export function isLogicalExpression(e: Expr): boolean {
  const binaryOp = e.binaryOp();
  if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or)) return true;
  return false;
}

/** ESLint's `isCoalesceExpression`: `??`. */
export function isCoalesceExpression(e: Expr): boolean {
  "use inline";
  return e.binaryOp() === BinOp.Nullish;
}

/** ESLint's `isMixedLogicalAndCoalesceExpressions`. */
export function isMixedLogicalAndCoalesceExpressions(left: Expr, right: Expr): boolean {
  return (isLogicalExpression(left) && isCoalesceExpression(right)) || (isCoalesceExpression(left) && isLogicalExpression(right));
}

/**
 * ESLint's `isLogicalAssignmentOperator`, for the `op` of an `ExprKind.Assign`: `&&=`, `||=` or
 * `??=`.
 */
export function isLogicalAssignmentOperator(op: BinOp | null): boolean {
  "use inline";
  if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) return true;
  return false;
}

/** ESLint's `isCallee`: `e` is a call's callee, but not a `new` expression's. */
export function isCallee(e: Expr): boolean {
  const expr = nodeAsExpr(e.parent());
  const call = expr !== null ? expr.asCall() : null;
  return call !== null && call.callee().eq2(e);
}

/**
 * `CallExpression > MemberExpression.callee[object.name="process"][property.name="exit"]`, which is what
 * `no-process-exit` reports in ESLint and in eslint-plugin-n.
 */
export function isProcessExitCall(e: Expr): boolean {
  const call = e.asCall();
  if (call === null) return false;
  const callee = call.callee();
  // `[property.name = 'exit']` also matches `process[exit]` and `process.#exit`.
  const kind = callee.kind();
  let obj: Expr;
  if (kind.kind === ExprKindTag.Dot && kind.name.name.isAny(["exit", "#exit"])) obj = kind.obj;
  else if (kind.kind === ExprKindTag.Index && kind.index.isIdent("exit")) obj = kind.obj;
  else return false;
  // In `(process?.exit)()` the callee is a `ChainExpression`.
  return obj.isIdent("process") && !callee.isChainRoot();
}

/** ESLint's `isEmptyFunction`: its body is a block without statements. */
export function isEmptyFunction(func: Func): boolean {
  return isFunctionWithBody(func) && func.bodyStatements()?.isEmpty(Stmt) === true;
}

/**
 * ESLint's `isDirective`: the parser gave the statement a `directive`. espree doesn't in ES3. typescript-estree
 * ignores the version, and also gives one to the strings at the start of a static block.
 */
export function isDirective(statement: Stmt): boolean {
  const file = statement.file;
  if (!usesTypescriptParser(file)) return file.language.ecmaVersion >= 5 && statement.directive() !== null;
  const parent = statement.parent();
  if (parent.kind === NodeKind.Func) {
    const block = parent.value;
    if (block.kind() === FnKind.StaticBlock) {
      const bodyStatements = block.bodyStatements();
      const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
      let found: boolean = false;
      outer: for (const part of all) {
        for (const it of part.each(Stmt)) {
          const e = it.asExpr();
          if (!(e !== null && e.asString() !== null && !e.isParenthesized())) break outer;
          if (it.eq(statement)) {
            found = true;
            break outer;
          }
        }
      }
      return found;
    }
  }
  return statement.directive() !== null;
}

/**
 * ESLint's `isTopLevelExpressionStatement`: an expression statement directly in the file, a namespace or a function's
 * body.
 */
export function isTopLevelExpressionStatement(statement: Stmt): boolean {
  if (!isExpressionStatement(statement)) return false;
  const parent = statement.parent();
  switch (parent.kind) {
    case NodeKind.File:
      return true;
    case NodeKind.Func: {
      const func = parent.value;
      return func.kind() !== FnKind.StaticBlock;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      if (parent2.tag() === StmtTag.Module) return true;
      return false;
    }
    default:
      return false;
  }
}

/** ESLint's `isStartOfExpressionStatement`: `node`'s first token starts an expression statement. */
export function isStartOfExpressionStatement_AstNodeNode(node: Node): boolean {
  const start = nodeSpan(node).start;
  const iterator = pinned(nodeAncestors(node));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (!(ancestor.kind !== NodeKind.File && nodeSpannedSpan(ancestor).start === start)) break;
    if (ancestor.kind === NodeKind.Stmt && isExpressionStatement(ancestor.value)) {
      found = true;
      break;
    }
  }
  return found;
}

/** ESLint's `isStartOfExpressionStatement`: `node`'s first token starts an expression statement. */
export function isStartOfExpressionStatement(node: Expr): boolean {
  const node2 = nodeFromExprExpr(node);
  const start = nodeSpan(node2).start;
  const iterator = pinned(nodeAncestors(node2));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (!(ancestor.kind !== NodeKind.File && nodeSpannedSpan(ancestor).start === start)) break;
    if (ancestor.kind === NodeKind.Stmt && isExpressionStatement(ancestor.value)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * ESLint's `areBracesNecessary`, for a block with one statement: without the braces, the
 * statement would be a declaration where none is allowed, or an `else` after the block would
 * belong to an `if` in it.
 */
export function areBracesNecessary(block: Stmt): boolean {
  return areBracesNecessaryIf(block, () => {
    const text = block.file.hir.text;
    const from = skipTrivia(text, block.span().end);
    const next = from <= text.length ? cut(text, from) : NOTHING;
    return startsWithText(next, "else") && tokenLen(next) === 4;
  });
}

/** `areBracesNecessary`, where `isFollowedByElse` returns whether an `else` follows the block. */
export function areBracesNecessaryIf(block: Stmt, isFollowedByElse: () => boolean): boolean {
  const block2 = block.asBlock();
  const statement = block2 !== null ? block2.first(Stmt) : null;
  if (statement === null) return false;
  const kind = statement.kind();
  let isLexicalDeclaration: boolean;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const declarations = kind.value;
      const varDecl = declarations.first(VarDecl);
      isLexicalDeclaration = varDecl !== null && varDecl.varKind() !== VarKind.Var;
      break;
    }
    case StmtKindTag.Fn:
      isLexicalDeclaration = kind.value.hasBody();
      break;
    case StmtKindTag.Class:
      isLexicalDeclaration = true;
      break;
    default:
      isLexicalDeclaration = false;
  }
  return isLexicalDeclaration || (hasUnsafeIf(statement) && isFollowedByElse());
}

function hasUnsafeIf(statement: Stmt): boolean {
  let at = statement;
  for (;;) {
    const kind = at.kind();
    switch (kind.kind) {
      case StmtKindTag.If:
        if (kind.no === null) return true;
        if (kind.no !== null) {
          at = kind.no;
          continue;
        }
        break;
      case StmtKindTag.For:
        at = kind.body;
        continue;
      case StmtKindTag.ForIn:
        at = kind.body;
        continue;
      case StmtKindTag.ForOf:
        at = kind.body;
        continue;
      case StmtKindTag.Labeled:
        at = kind.body;
        continue;
      case StmtKindTag.With:
        at = kind.body;
        continue;
      case StmtKindTag.While:
        at = kind.body;
        continue;
    }
    return false;
  }
}

/** ESTree's `Literal.bigint`: the source digits without the `n` and the `_`. */
function getBigintText(e: Expr): Cow<Bytes, Pinned<Buf>> {
  const raw = e.text();
  const digits = stripSuffix(raw, "n") ?? raw;
  if (!containsChar(digits, ch("_"))) return { kind: CowKind.Borrowed, value: digits };
  const all = pinned(new Buf());
  for (const digit of digits) {
    if (digit === ch("_")) continue;
    all.push(digit);
  }
  return { kind: CowKind.Owned, value: all };
}

/** ESLint's `getStaticStringValue`: `String(value)` of a literal or a template literal without substitutions. */
export function getStaticStringValue(e: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return { kind: CowKind.Borrowed, value: kind.value.bytes() };
    case ExprKindTag.Number:
      return { kind: CowKind.Owned, value: numberToString(kind.value) };
    case ExprKindTag.True:
      return { kind: CowKind.Borrowed, value: letters("true") };
    case ExprKindTag.False:
      return { kind: CowKind.Borrowed, value: letters("false") };
    case ExprKindTag.Null:
      return { kind: CowKind.Borrowed, value: letters("null") };
    case ExprKindTag.Regex: {
      const regex = kind.value;
      // `String(regex)` prints the flags in the order of `RegExp.prototype.flags`.
      const flags = regex.flags();
      if (allFrom(1, flags.length, i => flags[i - 1] <= flags[i])) return { kind: CowKind.Borrowed, value: e.text() };
      const text = pinned(Buf.of(e.text()));
      const at = text.length - flags.length;
      sortSliceUnstable_U8(cut(text.room, at, text.length));
      return { kind: CowKind.Owned, value: text };
    }
    case ExprKindTag.BigInt:
      // In decimal notation.
      return { kind: CowKind.Borrowed, value: kind.value.bytes() };
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return { kind: CowKind.Borrowed, value: templateStatic.bytes() };
    }
    default:
      return null;
  }
}

/**
 * ESLint's `getStaticPropertyName`, for a `Key`. `null` for a private name and for a computed key that isn't a
 * literal.
 */
export function getStaticKeyName(key: Key): Cow<Bytes, Pinned<Buf>> | null {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.String: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Number: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.ComputedNumber: {
      const name = kind.value;
      return { kind: CowKind.Borrowed, value: name.bytes() };
    }
    case KeyKindTag.Private:
      return null;
    case KeyKindTag.Computed:
      return getStaticStringValue(kind.value);
  }
}

/**
 * ESLint's `getStaticPropertyName`: the name of the property that a member access (`Expr`) reads, or that a `Prop`, a
 * `Member` or a `PatProp` defines, if it's known without evaluating anything. `null` for a private name.
 */
function getStaticPropertyName_AstNodeNode(node: Node): Cow<Bytes, Pinned<Buf>> | null {
  return staticPropertyNameOf(node);
}

/**
 * ESLint's `getStaticPropertyName`: the name of the property that a member access (`Expr`) reads, or that a `Prop`, a
 * `Member` or a `PatProp` defines, if it's known without evaluating anything. `null` for a private name.
 */
export function getStaticPropertyName<U extends NodeFromFrom>(node: U): Cow<Bytes, Pinned<Buf>> | null {
  return staticPropertyNameOf(astNodeNodeFrom(node));
}

function staticPropertyNameOf(node: Node): Cow<Bytes, Pinned<Buf>> | null {
  switch (node.kind) {
    case NodeKind.Expr: {
      const e = node.value;
      const name = e.memberName();
      if (name !== null) {
        const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: name.bytes() };
        return !startsWithText(cowDeref_U8s(cow), "#") ? cow : null;
      }
      const index = e.index();
      if (index === null) return null;
      return getStaticStringValue(index);
    }
    case NodeKind.Prop: {
      const prop = node.value;
      const key = prop.key();
      if (key === null) return null;
      return getStaticKeyName(key);
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      const key = prop.key();
      if (key === null) return null;
      return getStaticKeyName(key);
    }
    case NodeKind.Member: {
      const member = node.value;
      if (member.kind() === MemberKind.Constructor) return { kind: CowKind.Borrowed, value: letters("constructor") };
      const nodeMember = node.value;
      const key = nodeMember.key();
      if (key === null) return null;
      return getStaticKeyName(key);
    }
    default:
      return null;
  }
}

/** ESLint's `isSpecificId`. */
export function isSpecificId(e: Expr, name: string): boolean {
  return e.isIdent(name);
}

/** ESLint's `isSpecificId` with a `RegExp`. */
function isSpecificIdWith(e: Expr, name: (a: Bytes) => boolean): boolean {
  const ident = e.asIdent();
  return ident !== null && name(ident.bytes());
}

/** The object of a member access. */
export function memberObject(e: Expr): Expr | null {
  return e.object();
}

/**
 * ESLint's `isSpecificMemberAccess`: `e` is `objectName.propertyName`,
 * `objectName["propertyName"]` or the same with `?.`. `null` allows anything.
 */
export function isSpecificMemberAccess(e: Expr, objectName: string | null, propertyName: string | null): boolean {
  const object = memberObject(e);
  if (object === null) return false;
  let holds: boolean = objectName === null || object.isIdent(objectName);
  if (holds) {
    if (propertyName !== null) {
      const property = e.memberName();
      holds =
        property !== null
          ? property.name.is(propertyName)
          : isSomeAnd(getStaticPropertyName(e), staticPropertyName => isText(cowDeref_U8s(staticPropertyName), propertyName));
    } else {
      holds = true;
    }
  }
  return holds;
}

/** True if `e` is a member access whose property is one of `names`, on any object. */
export function isMemberAccessOfAny(e: Expr, names: Lasting<string[]>): boolean {
  const name = e.memberName();
  if (name !== null) return name.name.isAny(names);
  const it = getStaticPropertyName(e);
  return it !== null && names.some(x => isText(cowDeref_U8s(it), x));
}

/** ESLint's `equalLiteralValue`, for two literals. */
function equalLiteralValue(left: Expr, right: Expr): boolean {
  const kind = left.kind();
  const rightKind = right.kind();
  switch (kind.kind) {
    case ExprKindTag.Regex:
      if (rightKind.kind === ExprKindTag.Regex) {
        const l = kind.value;
        const r = rightKind.value;
        return isSame(l.pattern(), r.pattern()) && isSame(l.flags(), r.flags());
      }
      break;
    case ExprKindTag.BigInt:
      if (rightKind.kind === ExprKindTag.BigInt) {
        const self = getBigintText(left);
        const other = getBigintText(right);
        return isSame(cowDeref_U8s(self), cowDeref_U8s(other));
      }
      break;
    case ExprKindTag.String:
      if (rightKind.kind === ExprKindTag.String) return kind.value.eq2(rightKind.value);
      break;
    case ExprKindTag.Number:
      if (rightKind.kind === ExprKindTag.Number) {
        const l = kind.value;
        const r = rightKind.value;
        return l === r;
      }
      break;
    case ExprKindTag.True:
      if (rightKind.kind === ExprKindTag.True) return true;
      break;
    case ExprKindTag.False:
      if (rightKind.kind === ExprKindTag.False) return true;
      break;
    case ExprKindTag.Null:
      if (rightKind.kind === ExprKindTag.Null) return true;
      break;
  }
  return false;
}

/**
 * ESLint's `isSameReference`: `a` and `b` are the same variable or the same chain of member accesses, like `a.b.c` and
 * `a["b"]?.c`. With `disableStaticComputedKey`, `a.b` and `a["b"]` aren't the same.
 */
export function isSameReference(a: Expr, b: Expr, disableStaticComputedKey: boolean): boolean {
  let left = a;
  let right = b;
  for (;;) {
    const kind = left.kind();
    const rightKind = right.kind();
    let leftObject: Expr;
    let rightObject: Expr;
    matched: {
      let l: Expr;
      let r: Expr;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Super:
            if (rightKind.kind === ExprKindTag.Super) return true;
            break;
          case ExprKindTag.This:
            if (rightKind.kind === ExprKindTag.This) return true;
            break;
          case ExprKindTag.Ident:
            if (rightKind.kind === ExprKindTag.Ident) return kind.value.eq2(rightKind.value);
            break;
          case ExprKindTag.PrivateIdentifier:
            if (rightKind.kind === ExprKindTag.PrivateIdentifier) return kind.value.eq2(rightKind.value);
            break;
          case ExprKindTag.Dot:
            if (rightKind.kind === ExprKindTag.Dot) {
              const { obj: l, name: a } = kind;
              const { obj: r, name: b } = rightKind;
              if (!a.name.eq2(b.name)) return false;
              leftObject = l;
              rightObject = r;
              break matched;
            }
            if (rightKind.kind === ExprKindTag.Index) {
              const l2 = kind.obj;
              const rightKindR = rightKind.obj;
              l = l2;
              r = rightKindR;
              break arm;
            }
            break;
          case ExprKindTag.Index:
            if (rightKind.kind === ExprKindTag.Dot || rightKind.kind === ExprKindTag.Index) {
              const l2 = kind.obj;
              const rightKindR = rightKind.obj;
              l = l2;
              r = rightKindR;
              break arm;
            }
            break;
        }
        return isLiteral(left) && isLiteral(right) && equalLiteralValue(left, right);
      }
      const name = disableStaticComputedKey ? null : getStaticPropertyName(left);
      const leftKind = left.kind();
      const kind2 = right.kind();
      if (name !== null) {
        const cow = getStaticPropertyName(right);
        if (!(cow !== null && isSame(cowDeref_U8s(cow), cowDeref_U8s(name)))) return false;
      } else if (name === null && leftKind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Index) {
        if (!isSameReference(leftKind.index, kind2.index, disableStaticComputedKey)) return false;
      } else {
        return false;
      }
      leftObject = l;
      rightObject = r;
    }
    left = leftObject;
    right = rightObject;
  }
}

/** ESLint's `getBooleanValue`, for a literal: whether it's truthy. */
function getBooleanValue(e: Expr): boolean | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Null:
    case ExprKindTag.False:
      return false;
    case ExprKindTag.True:
    case ExprKindTag.Regex:
      return true;
    case ExprKindTag.String:
      return kind.value.bytes().length !== 0;
    case ExprKindTag.Number: {
      const value = kind.value;
      return value !== 0 && rawEquals(value, value);
    }
    case ExprKindTag.BigInt: {
      const digits = getBigintText(e);
      const all = cowDeref_U8s(digits);
      const digits2 =
        2 <= all.length &&
        2 === 2 &&
        all[0] === ch("0") &&
        (all[1] === ch("x") || all[1] === ch("X") || all[1] === ch("o") || all[1] === ch("O") || all[1] === ch("b") || all[1] === ch("B"))
          ? cut(cowDeref_U8s(digits), 2)
          : cowDeref_U8s(digits);
      return digits2.some(x => x !== ch("0"));
    }
    default:
      return null;
  }
}

/**
 * ESLint's `hasOctalOrNonOctalDecimalEscapeSequence`, for the raw text of a string: it has `\1` to
 * `\9`, or `\0` before a digit.
 */
export function hasOctalOrNonOctalDecimalEscapeSequence(raw: Bytes): boolean {
  let at: usize = 0;
  while (at <= raw.length) {
    const rest = cut(raw, at);
    const index = indexOfCharUsize(rest, ch("\\"));
    if (index === null) break;
    at += index + 1;
    if (at < raw.length && raw[at] >= ch("1") && raw[at] <= ch("9")) return true;
    if (at < raw.length && raw[at] === ch("0")) {
      const at3 = at + 1;
      if (at3 < raw.length && isAsciiDigit(raw[at3])) return true;
    }
    at++;
  }
  return false;
}

/** ESLint's `startsWithUpperCase`. */
function startsWithUpperCase(name: Bytes): boolean {
  if (name.length === 0) return false;
  if (name.length > 0) {
    const first = name[0];
    if (isAsciiCode(first)) return isAsciiUpper(first);
  }
  const size = charAndSize(name, 0)[1];
  return !isLowerCase(cut(name, 0, size));
}

/**
 * ESLint's `getPrecedence({ type: "BinaryExpression", operator })`, or with `"LogicalExpression"` or
 * `"SequenceExpression"`: the precedence of an `ExprKind.Binary` with the operator `op`.
 */
export function getBinaryOperatorPrecedence(op: BinOp): i32 {
  return GET_BINARY_OPERATOR_PRECEDENCE_TABLE[op];
}

/**
 * ESLint's `getPrecedence`. The root of an optional chain is a `ChainExpression`, 18. TypeScript's expressions, which
 * ESLint doesn't know, are -1.
 */
export function getPrecedence(e: Expr): i32 {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary:
      return getBinaryOperatorPrecedence(kind.op);
    case ExprKindTag.Assign:
      if (kind.op === 255 && isAssignmentTarget(e)) return 20;
      return 1;
    case ExprKindTag.Yield:
      return 1;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) return 1;
      break;
    }
    case ExprKindTag.Cond:
      return 3;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return 17;
      return 16;
    case ExprKindTag.Await:
      return 16;
    case ExprKindTag.Call:
    case ExprKindTag.ImportCall:
      return 18;
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      if (isChainRoot(e)) return 18;
      break;
    case ExprKindTag.NonNull:
      if (isChainRoot(e)) return 18;
      return -1;
    case ExprKindTag.New:
      return 19;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.Satisfies:
    case ExprKindTag.Instantiation:
      return -1;
  }
  return 20;
}

/** The `(` directly before `span` and the `)` directly after it, if both exist. */
function parenthesesAround(text: Bytes, span: Span): Span | null {
  const triviaBack = skipTriviaBack(text, span.start);
  if (triviaBack < 1) return null;
  const before = triviaBack - 1;
  const after = skipTrivia(text, span.end);
  return before < text.length && text[before] === ch("(") && after < text.length && text[after] === ch(")")
    ? Span.new(before, (after + 1) >>> 0)
    : null;
}

/**
 * ESLint's `isParenthesised`: the token before `node` is a `(` and the token after it a `)`.
 *
 * This is also true for the `a` in `f(a)`, `if (a)` and `new (a)`, whose parentheses aren't around the expression but
 * part of the parent's syntax. `Expr.isParenthesized` excludes those, like `eslint-utils`' `isParenthesized`.
 */
export function isParenthesised_AstNodeNode(node: Node): boolean {
  "use inline";
  return parenthesesAround(nodeFile(node).hir.text, nodeSpan(node)) !== null;
}

/**
 * ESLint's `isParenthesised`: the token before `node` is a `(` and the token after it a `)`.
 *
 * This is also true for the `a` in `f(a)`, `if (a)` and `new (a)`, whose parentheses aren't around the expression but
 * part of the parent's syntax. `Expr.isParenthesized` excludes those, like `eslint-utils`' `isParenthesized`.
 */
export function isParenthesised(node: Expr): boolean {
  "use inline";
  const node2 = nodeFromExprExpr(node);
  return parenthesesAround(nodeFile(node2).hir.text, nodeSpan(node2)) !== null;
}

/**
 * ESLint's `getParenthesisedText`: `node`'s text with every pair of parentheses directly around it, in the sense of
 * `isParenthesised`.
 */
export function getParenthesisedText(node: Expr): Bytes {
  const node2 = nodeFromExprExpr(node);
  const file = nodeFile(node2);
  const span = nodeSpan(node2);
  let span2 = span;
  for (;;) {
    const outer = parenthesesAround(file.hir.text, span2);
    if (outer === null) break;
    span2 = outer;
  }
  return slice(file, span2);
}

/** True if something other than the file's code defines the global variable `name` as a value: `File.global`. */
export function isConfiguredGlobal(file: File, name: Bytes): boolean {
  "use inline";
  return global(file, name)?.accepts(false) === true;
}

/**
 * ESLint's `sourceCode.isGlobalReference`: `e` is an identifier that refers to a global variable that the file doesn't
 * declare, but that the configuration, a `/* global * /` comment or a TypeScript library does.
 *
 * It uses ESLint's scopes, not `Expr.symbol`. `namespace Promise {}` hides the global although it has no value, an
 * export of another block of a merged namespace doesn't, and `interface Object {}` in a script is a definition of the
 * global variable itself.
 */
export function isGlobalReference(e: Expr): boolean {
  const name = e.asIdent();
  if (name === null) return false;
  const file = e.file;
  return (
    globalNamed(file, name) !== null &&
    isSomeAnd(e.reference(), reference => reference.global() !== null) &&
    fileScope(file).getName(name) === null
  );
}

/**
 * ESLint's `isReferenceToGlobalVariable(sourceCode.getScope(node), e)`, for a `node` that is or contains `e`, with no
 * function or class between them. It's `isGlobalReference`, except that upstream searches that scope's references,
 * which don't include `e` if it's in the discriminant of a `switch`, the object of a `with`, or a decorator of a class
 * or a parameter.
 */
export function isReferenceToGlobalVariable(e: Expr): boolean {
  if (!isGlobalReference(e)) return false;
  const reference = e.reference();
  return reference !== null && reference.scope().eq2(nodeScope({ kind: NodeKind.Expr, value: e }));
}

/**
 * ESLint's `getVariableByName`. A global variable that the file doesn't declare isn't a [`Symbol`]: see
 * `isConfiguredGlobal`.
 */
export function getVariableByName(scope: Scope, name: string): SemanticSymbol | null {
  return scope.resolve(name);
}

/** ESLint's `isReflectApply`, for a callee. */
function isReflectApply(e: Expr): boolean {
  return isSpecificMemberAccess(e, "Reflect", "apply");
}

/** ESLint's `isArrayFromMethod`, for a callee: `Array.from`, `Int8Array.from`, .. */
export function isArrayFromMethod(e: Expr): boolean {
  "use inline";
  if (!isSpecificMemberAccess(e, null, "from")) return false;
  const it = memberObject(e);
  return it !== null && isSpecificIdWith(it, name => endsWithText(name, "Array"));
}

/** ESLint's `isArrayFromAsyncMethod`, for a callee. */
export function isArrayFromAsyncMethod(e: Expr): boolean {
  return isSpecificMemberAccess(e, "Array", "fromAsync");
}

/** ESLint's `isMethodWhichHasThisArg`, for a callee: an array method whose second argument is the callback's `this`. */
function isMethodWhichHasThisArg(e: Expr): boolean {
  "use inline";
  return isMemberAccessOfAny(e, ["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "some"]);
}

/**
 * ESLint's `isArgumentOfGlobalMethodCall`: `e` is the argument at `index` of a call of
 * `objectName.methodName`, where `objectName` is the global variable.
 */
function isArgumentOfGlobalMethodCall(e: Expr, objectName: string, methodName: string, index: usize): boolean {
  const expr = nodeAsExpr(e.parent());
  const exprKind = expr !== null ? expr.kind() : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Call)) return false;
  const call = exprKind.value;
  const args = call.args().get(index, Expr);
  if (!(args !== null && args.eq2(e) && isSpecificMemberAccess(call.callee(), objectName, methodName))) return false;
  const memberObject2 = memberObject(call.callee());
  return memberObject2 !== null && isGlobalReference(memberObject2);
}

/**
 * ESLint's `isPropertyDescriptor`: `e` is passed as a property descriptor to `Object.defineProperty`,
 * `Reflect.defineProperty`, `Object.create` or `Object.defineProperties`.
 */
export function isPropertyDescriptor(e: Expr): boolean {
  if (isArgumentOfGlobalMethodCall(e, "Object", "defineProperty", 2) || isArgumentOfGlobalMethodCall(e, "Reflect", "defineProperty", 2))
    return true;
  const parent = e.parent();
  if (parent.kind !== NodeKind.Prop) return false;
  const prop = parent.value;
  const propParent = prop.parent();
  if (propParent.kind !== NodeKind.Expr) return false;
  const object = propParent.value;
  const holds = prop.value()?.eq2(e) === true && prop.kind() !== PropKind.Spread && object.tag() === ExprTag.Object;
  return (
    holds &&
    !isAssignmentTarget(object) &&
    (isArgumentOfGlobalMethodCall(object, "Object", "create", 1) || isArgumentOfGlobalMethodCall(object, "Object", "defineProperties", 1))
  );
}

/**
 * ESLint's `isImportAttributeKey`, for the property that has the key: a key in the `with { type: "json" }` of an
 * import or an export, or in the options of `import()`.
 */
export function isImportAttributeKey(prop: Prop): boolean {
  let prop2 = prop;
  for (;;) {
    const key = prop2.key();
    if (key === null || key.isComputed()) return false;
    const parent = prop2.parent();
    if (parent.kind !== NodeKind.Expr) return false;
    const object = parent.value;
    if (object.tag() !== ExprTag.Object) return false;
    const objectParent = object.parent();
    if (objectParent.kind === NodeKind.Expr) {
      const parent = objectParent.value;
      const args = parent.asImportCall();
      if (args !== null) {
        if (args.get(1, Expr)?.eq2(object) === true) return true;
      }
      return false;
    }
    if (objectParent.kind === NodeKind.Prop && objectParent.value.value()?.eq2(object) === true) prop2 = objectParent.value;
    else return isImportAttributes(object.file, object.id);
  }
}

/**
 * ESLint's `isLogicalIdentity`: `e` decides the result of `e operator anything`. `operator` is
 * `BinOp.Or` or `BinOp.And`.
 */
function isLogicalIdentity(e: Expr, operator: BinOp): boolean {
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Void) return operator === BinOp.And;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            const op = kind.op;
            const { left, right } = kind;
            if (op !== operator || isLogicalIdentity(right, operator)) return op === operator;
            expr = left;
            break matched;
          }
          break;
        case ExprKindTag.Assign:
          if (kind.op !== 255 && ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.And)) {
            const op = kind.op as BinOp;
            const value = kind.value;
            if (op === operator) {
              expr = value;
              break matched;
            }
          }
          if (kind.op !== 255 && ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.And)) return false;
          break;
      }
      if (isLiteral(e)) {
        if (operator === BinOp.Or) return getBooleanValue(e) === true;
        if (operator === BinOp.And) return getBooleanValue(e) === false;
        return false;
      }
      return false;
    }
    e = expr;
  }
}

/**
 * `isConstantIn`'s cache for the links of long chains of binary operators, for a rule that checks each link of a
 * chain: `a && b`, `a && b && c`, ..
 */
export class Constants implements Value {
  constructor(
    /** Keyed by the expression and `inBooleanPosition`. */
    readonly known: Inline<Pinned<HashMap<[ExprId, boolean], Constant, typeof OfU32AndBoolean>>>,
  ) {}

  moved(): Constants {
    return new Constants(this.known.moved());
  }

  static default(): Constants {
    return new Constants(HashMap.default2(OfU32AndBoolean));
  }
}

class Constant implements Value {
  constructor(
    readonly isConstant: boolean,
    /** `isLogicalIdentity` for `&&` and for `||`. */
    readonly isIdentityOfAnd: boolean,
    readonly isIdentityOfOr: boolean,
  ) {}
}

/**
 * ESLint's `isConstant`: `e`'s value, or with `inBooleanPosition` its truthiness, is the same each time it's
 * evaluated.
 */
export function isConstant(e: Expr, inBooleanPosition: boolean): boolean {
  "use inline";
  return !isVariable(e) && mayBeConstant(e, inBooleanPosition);
}

function mayBeConstant(e: Expr, inBooleanPosition: boolean): boolean {
  if (e.tag() === ExprTag.Binary) return isConstantIn(e, inBooleanPosition, pinned(Constants.default()));
  return isConstantUnlessBinary(e, inBooleanPosition);
}

/**
 * Fast path: true if `isConstant` is obviously false for `e` in any position, judging only by its kind. Never true
 * for a `Binary`. Most expressions that get checked are like this. It must not return true where
 * `isConstantUnlessBinary` would.
 */
function isVariableOperand(e: Expr): boolean {
  while (e.unaryOp() === UnOp.Not) {
    const operand = e.operand();
    if (operand === null) break;
    e = operand;
  }
  switch (e.tag()) {
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.This:
      return true;
    case ExprTag.Ident:
      return !e.isIdent("undefined");
    case ExprTag.Call:
      return e.callee()?.isIdent("Boolean") !== true;
    default:
      return false;
  }
}

/** The same, but it also looks at the operands of an arithmetic, comparison or bitwise operator. */
function isVariableResult(e: Expr): boolean {
  const binary = e.asBinary();
  if (binary === null) return isVariableOperand(e);
  if (binary !== null && (binary[0] === BinOp.And || binary[0] === BinOp.Or || binary[0] === BinOp.Nullish || binary[0] === BinOp.Comma))
    return false;
  const [, left, right] = binary;
  return isVariableOperand(left) || isVariableOperand(right);
}

/** The same, but it also looks at both operands of a logical operator, all the way down the left operands. */
function isVariable(e: Expr): boolean {
  for (let item = e.asBinary(); item !== null; item = e.asBinary()) {
    const [op, left, right] = item;
    matched: {
      switch (op) {
        case BinOp.Comma:
          return false;
        case BinOp.And:
        case BinOp.Or:
        case BinOp.Nullish:
          if (!isVariableResult(right)) return false;
          break matched;
      }
      if (isVariableOperand(right)) return true;
    }
    e = left;
  }
  return isVariableOperand(e);
}

/** The same for a caller that checks each link of a chain, so it doesn't walk down the whole chain. */
function isVariableLink(e: Expr): boolean {
  const binary = e.asBinary();
  if (binary !== null && (binary[0] === BinOp.And || binary[0] === BinOp.Or || binary[0] === BinOp.Nullish)) {
    const [, left, right] = binary;
    return isVariableResult(left) && isVariableResult(right);
  }
  return isVariableResult(e);
}

/** `isConstant` with a cache, so that a binary operator's left operand is only evaluated once across all calls. */
export function isConstantIn(e: Expr, inBooleanPosition: boolean, constants: Pinned<Constants>): boolean {
  "use inline";
  return !isVariableLink(e) && isConstantChain(e, inBooleanPosition, constants);
}

function isConstantChain(e: Expr, inBooleanPosition: boolean, constants: Pinned<Constants>): boolean {
  // `a + b + c` is `(a + b) + c`, which is as deep as it's long. So this walks down the left operands and back up
  // instead of recursing.
  const chain = pinned(new Vec<[Expr, boolean]>(128));
  let at = e;
  let inBoolean = inBooleanPosition;
  let constant: Constant;
  for (;;) {
    const binary = at.asBinary();
    if (binary !== null) {
      const [op, left] = binary;
      if (op !== BinOp.Comma) {
        const k = at.id;
        const k2 = inBoolean;
        const known = constants.known.lookUp([k, k2]);
        if (known !== undefined) {
          constant = known;
          break;
        }
        chain.push([at, inBoolean]);
        const binOp = op as BinOp;
        inBoolean &&= binOp === BinOp.And || binOp === BinOp.Or || binOp === BinOp.Nullish;
        at = left;
        continue;
      }
    }
    // Only a parent with the same operator reads this.
    const above = chain.length > 0 ? chain.room[chain.length - 1][0].binaryOp() : null;
    constant = new Constant(
      isConstantUnlessBinary(at, inBoolean),
      above === BinOp.And && isLogicalIdentity(at, BinOp.And),
      above === BinOp.Or && isLogicalIdentity(at, BinOp.Or),
    );
    break;
  }
  let found = constant;
  const isLong = chain.length >= LONG;
  const all = chain.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const [link, inBoolean] = all[i];
    const binary = link.asBinary();
    if (binary === null) continue;
    const [op, , right] = binary;
    const left = found;
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) {
      const isLeftIdentity = op === BinOp.And ? left.isIdentityOfAnd : op === BinOp.Or && left.isIdentityOfOr;
      const isRightConstant = isConstant(right, inBoolean);
      found = new Constant(
        (left.isConstant && (isRightConstant || isLeftIdentity)) || (inBoolean && isRightConstant && isLogicalIdentity(right, op)),
        op === BinOp.And && (left.isIdentityOfAnd || isLogicalIdentity(right, BinOp.And)),
        op === BinOp.Or && (left.isIdentityOfOr || isLogicalIdentity(right, BinOp.Or)),
      );
    } else {
      found = new Constant(left.isConstant && op !== BinOp.In && isConstant(right, false), false, false);
    }
    if (isLong) constants.known.insert([link.id, inBoolean], found);
  }
  return found.isConstant;
}

/** The links of a shorter chain aren't worth caching. */
const LONG: usize = 16;

function isConstantUnlessBinary(e: Expr, inBooleanPosition: boolean): boolean {
  // Loops instead of recursing where the answer is the same as for one operand, because `a = a = ..` and `!!..a` can
  // be nested tens of thousands deep.
  for (;;) {
    const kind = e.kind();
    let lhs: Expr;
    let lhs2: boolean;
    switch (kind.kind) {
      case ExprKindTag.Missing:
        // A hole in an array.
        return true;
      case ExprKindTag.Object:
        if (isAssignmentTarget(e)) return false;
        return true;
      case ExprKindTag.Array: {
        if (isAssignmentTarget(e)) return false;
        const elements = kind.value;
        return inBooleanPosition || elements.every(Expr, element => !!isConstant(element, false));
      }
      case ExprKindTag.Assign: {
        if (kind.op === 255 && isAssignmentTarget(e)) return false;
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const value = kind.value;
        if (op === null) {
          lhs = value;
          lhs2 = inBooleanPosition;
        } else {
          if (op !== null && (op === BinOp.Or || op === BinOp.And) && inBooleanPosition) return isLogicalIdentity(value, op);
          return false;
        }
        break;
      }
      case ExprKindTag.Spread:
        if (isAssignmentTarget(e)) return false;
        lhs = kind.value;
        lhs2 = inBooleanPosition;
        break;
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
        return true;
      case ExprKindTag.Template: {
        const template = kind.value;
        let holds = inBooleanPosition;
        if (holds) {
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
          const from = ref.value[0];
          const end = ref.value[1];
          holds = anyFrom(from, end, i => {
            const cooked = template.cooked(i);
            return cooked !== null && cooked.bytes().length !== 0;
          });
        }
        return holds || template.getExprs().every(Expr, getExpr => !!isConstant(getExpr, false));
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        const operand = kind.operand;
        matched2: {
          switch (op) {
            case UnOp.Void:
              return true;
            case UnOp.Typeof:
              if (inBooleanPosition) return true;
              break;
            case UnOp.Not:
              lhs = operand;
              lhs2 = true;
              break matched2;
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
              return false;
          }
          lhs = operand;
          lhs2 = false;
        }
        break;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          lhs = kind.right;
          lhs2 = inBooleanPosition;
          break;
        }
        return isConstant(e, inBooleanPosition);
      case ExprKindTag.New:
        return inBooleanPosition;
      case ExprKindTag.Call: {
        const call = kind.value;
        let holds: boolean = call.chain() === Chain.No && call.callee().isIdent("Boolean");
        if (holds) {
          const args = call.args().first(Expr);
          holds = args === null || isConstant(args, true);
        }
        return holds && isReferenceToGlobalVariable(call.callee());
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        return name.is("undefined") && isReferenceToGlobalVariable(e);
      }
      default:
        return isLiteral(e);
    }
    e = lhs;
    inBooleanPosition = lhs2;
  }
}

/** ESLint's `couldBeError`: `e`'s value can be an `Error` object, as far as the syntax tells. */
export function couldBeError(e: Expr): boolean {
  // The expressions whose value `e` can have. A stack instead of recursion, because `a ? a ? .. : b : b` can be
  // nested tens of thousands deep.
  const open = pinned(new Vec<Expr>(96));
  open.push(e);
  while (open.length > 0) {
    const e = open.pop();
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Assign: {
        if (kind.op === 255 && isAssignmentTarget(e)) break;
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const { target, value } = kind;
        if (op === null || (op !== null && op === BinOp.And)) open.push(value);
        else if (op !== null && (op === BinOp.Or || op === BinOp.Nullish)) open.pushAll(value, target);
        break;
      }
      case ExprKindTag.NonNull:
        if (isChainRoot(e)) return true;
        break;
      case ExprKindTag.Ident:
      case ExprKindTag.Call:
      case ExprKindTag.New:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.Yield:
      case ExprKindTag.Await:
        return true;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        if (op === BinOp.Comma || op === BinOp.And) open.push(right);
        else if (op === BinOp.Or || op === BinOp.Nullish) open.pushAll(left, right);
        break;
      }
      case ExprKindTag.Cond: {
        const yes = kind.yes;
        open.pushAll(kind.no, yes);
        break;
      }
    }
  }
  return false;
}

/** ESLint's `isES5Constructor`: the function's name starts with a capital letter. */
export function isEs5Constructor(func: Func): boolean {
  "use inline";
  const name = func.getName();
  return name !== null && startsWithUpperCase(name.bytes());
}

/** A function's `parent` in ESLint. */
const enum FunctionParentKind {
  /** `MethodDefinition` */
  Method,
  /** `PropertyDefinition` whose value is the function. */
  Field,
  /** `Property` of an object literal. */
  Prop,
  /** `Property` of an object pattern whose computed key contains the function. */
  PatProp,
  /** The function is itself a `TSMethodSignature`. */
  Signature,
  /** `TSMethodSignature` or `TSPropertySignature` whose computed key contains the function. */
  SignatureKey,
  Other,
}
type FunctionParent =
  | { readonly kind: FunctionParentKind.Method; readonly value: Member }
  | { readonly kind: FunctionParentKind.Field; readonly value: Member }
  | { readonly kind: FunctionParentKind.Prop; readonly value: Prop }
  | { readonly kind: FunctionParentKind.PatProp; readonly value: PatProp }
  | { readonly kind: FunctionParentKind.Signature; readonly value: Member }
  | { readonly kind: FunctionParentKind.SignatureKey; readonly value: Member }
  | { readonly kind: FunctionParentKind.Other };

function functionParentOf(func: Func): FunctionParent {
  // A function type's parent is a `TSTypeAnnotation` or another type.
  if (func.owner().kind === NodeKind.Type) return { kind: FunctionParentKind.Other };
  const parent = estreeParent({ kind: NodeKind.Func, value: func });
  switch (parent.kind) {
    case NodeKind.Member: {
      const member = parent.value;
      if ((member.flags() & FLAGS_ABSTRACT) !== 0) {
        // The parent of a decorator's expression is the `Decorator`.
        return { kind: FunctionParentKind.Other };
      }
      const parentMember = parent.value;
      const found = parentMember.modifiers().some(Modifier, modifier => {
        const decorator = modifier.decorator();
        if (decorator === null) return false;
        return decorator.asFn()?.eq(func) === true;
      });
      if (found) return { kind: FunctionParentKind.Other };
      const member2 = parent.value;
      if (member2.isSignature() && member2.func()?.eq(func) !== true) return { kind: FunctionParentKind.SignatureKey, value: member2 };
      const member3 = parent.value;
      const inClass = member3.parent().kind === NodeKind.Class;
      switch (member3.kind()) {
        case MemberKind.Method:
        case MemberKind.Getter:
        case MemberKind.Setter:
        case MemberKind.Constructor:
          if (inClass) return { kind: FunctionParentKind.Method, value: member3 };
          return { kind: FunctionParentKind.Signature, value: member3 };
        case MemberKind.Property:
          if (inClass && (member3.flags() & FLAGS_ACCESSOR) === 0) return { kind: FunctionParentKind.Field, value: member3 };
          break;
      }
      return { kind: FunctionParentKind.Other };
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (!prop.isJsxAttribute() && prop.kind() !== PropKind.Spread) return { kind: FunctionParentKind.Prop, value: prop };
      break;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      const expr = prop.default();
      const func2 = expr !== null ? expr.asFn() : null;
      if (!(func2 !== null && func2.eq(func))) {
        // The default value is in an `AssignmentPattern`.
        return { kind: FunctionParentKind.PatProp, value: prop };
      }
      break;
    }
  }
  return { kind: FunctionParentKind.Other };
}

function functionParentNode(self: FunctionParent): Node | null {
  switch (self.kind) {
    case FunctionParentKind.Method: {
      const member = self.value;
      return { kind: NodeKind.Member, value: member };
    }
    case FunctionParentKind.Field: {
      const member = self.value;
      return { kind: NodeKind.Member, value: member };
    }
    case FunctionParentKind.Signature: {
      const member = self.value;
      return { kind: NodeKind.Member, value: member };
    }
    case FunctionParentKind.SignatureKey: {
      const member = self.value;
      return { kind: NodeKind.Member, value: member };
    }
    case FunctionParentKind.Prop: {
      const prop = self.value;
      return { kind: NodeKind.Prop, value: prop };
    }
    case FunctionParentKind.PatProp: {
      const prop = self.value;
      return { kind: NodeKind.PatProp, value: prop };
    }
    case FunctionParentKind.Other:
      return null;
  }
}

/** A class member's `#name`. */
function functionParentPrivateName(self: FunctionParent): Name | null {
  if (self.kind === FunctionParentKind.Method || self.kind === FunctionParentKind.Field) {
    const member = self.value;
    const key = member.key();
    if (key === null) return null;
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Private) return kind.value;
    return null;
  }
  return null;
}

/**
 * ESLint's `getFunctionNameWithKind`: `"function 'foo'"`, `"arrow function"`,
 * `"static async method 'foo'"`, `"private getter #foo"`, `"constructor"`.
 */
export function getFunctionNameWithKind(func: Func): Buf {
  const parent = functionParentOf(func);
  const privateName = functionParentPrivateName(parent);
  const tokens = pinned(new Vec<Bytes>(96));
  if (parent.kind === FunctionParentKind.Method || parent.kind === FunctionParentKind.Field) {
    const member = parent.value;
    if (member.isStatic()) tokens.push(letters("static"));
    if (privateName !== null) tokens.push(letters("private"));
  }
  if (func.isAsync()) tokens.push(letters("async"));
  if (func.isGenerator()) tokens.push(letters("generator"));
  matched: {
    let member: Member;
    switch (parent.kind) {
      case FunctionParentKind.Method:
        member = parent.value;
        break;
      case FunctionParentKind.Signature:
        member = parent.value;
        break;
      case FunctionParentKind.Prop: {
        const prop = parent.value;
        const kind = prop.kind();
        tokens.push(kind === PropKind.Getter ? letters("getter") : kind === PropKind.Setter ? letters("setter") : letters("method"));
        break matched;
      }
      case FunctionParentKind.PatProp:
      case FunctionParentKind.Field:
        tokens.push(letters("method"));
        break matched;
      case FunctionParentKind.SignatureKey:
      case FunctionParentKind.Other:
        if (func.isArrow()) tokens.push(letters("arrow"));
        tokens.push(letters("function"));
        break matched;
    }
    const kind = member.kind();
    if (member.isConstructor()) return Buf.ofText("constructor");
    tokens.push(kind === MemberKind.Getter ? letters("getter") : kind === MemberKind.Setter ? letters("setter") : letters("method"));
  }
  const out = pinned(new Buf());
  let isFirst = true;
  for (const token of tokens.all()) {
    if (!isFirst) out.push(ch(" "));
    isFirst = false;
    out.add(token);
  }
  const parentNode = functionParentNode(parent);
  const name2 = parentNode !== null ? getStaticPropertyName_AstNodeNode(parentNode) : null;
  if (privateName !== null) {
    out.push(ch(" "));
    out.add(privateName.bytes());
    return out.moved();
  }
  let name: Cow<Bytes, Pinned<Buf>> | null;
  if (privateName === null && name2 !== null) {
    name = name2;
  } else {
    if (privateName === null && name2 === null && parent.kind === FunctionParentKind.Signature) {
      name = { kind: CowKind.Borrowed, value: letters("null") };
    } else {
      const funcName = func.getName();
      name = funcName !== null ? { kind: CowKind.Borrowed, value: funcName.bytes() } : null;
    }
  }
  if (name !== null) {
    out.addShort(0x2720n, 2);
    out.add(cowDeref_U8s(name));
    out.push(ch("'"));
  }
  return out.moved();
}

/**
 * ESLint's `getOpeningParenOfParams`: the `(` of the parameters, or the parameter's first token for an arrow function
 * with one parameter and no parentheses.
 *
 * Like upstream, it returns the first `(` after the name, which is the wrong one if the type parameters contain one.
 */
export function getOpeningParenOfParams(func: Func): Span | null {
  const file = func.file;
  const text = func.file.hir.text;
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  const vec = pinned(new Vec<Param>());
  vec.add(all);
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
  let params = vec.all();
  if (func.isArrow()) {
    const left = params;
    if (left.length > 0) params = subarray(left, 1);
    const only = left.length > 0 ? left[0] : null;
    const left2 = params;
    if (left2.length > 0) params = subarray(left2, 1);
    if (only !== null && left2.length === 0) {
      const start = only.span().start;
      const before = skipTriviaBack(text, start);
      let x: [u32, u8 | null] | null;
      if (before >= 1) {
        const at = before - 1;
        x = [at, at < text.length ? text[at] : null];
      } else {
        x = null;
      }
      if (x !== null && x[1] !== null && x[1] === ch("(")) return Span.new(x[0], before);
      if (start > text.length) return null;
      return Span.new(start, (start + (tokenLen(cut(text, start)) >>> 0)) >>> 0);
    }
  }
  if (func.typeParams().isEmpty(TypeParam)) {
    const at = func.openParen();
    if (at !== null) return Span.new(at, (at + 1) >>> 0);
  }
  const whole = estreeSpan({ kind: NodeKind.Func, value: func });
  const name = func.getName();
  const from = name !== null ? name.span().end : whole.start;
  const at = firstOpeningParenNearby(func, from);
  if (at !== null) return Span.new(at, (at + 1) >>> 0);
  const iterator2 = pinned(tokensIn(file, Span.new(from, whole.end)));
  let found: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isOpeningParenToken(next)) {
      found = next;
      break;
    }
  }
  return found !== null ? found.span() : null;
}

/**
 * The offset of `func`'s first `(` at or after `from`, if it can be found without the file's tokens. `from` is the end
 * of the function's name, or the function's start if it has none.
 */
export function firstOpeningParenNearby(func: Func, from: u32): u32 | null {
  const text = func.file.hir.text;
  const paren = func.openParen();
  let at: u32;
  if (paren !== null) {
    // There's no other `(` before it, not even in a comment.
    if (!(from <= paren && paren <= text.length)) return null;
    const before = cut(text, from, paren);
    const x = !containsChar(before, ch("(")) ? paren : null;
    if (x === null) return null;
    at = x;
  } else if (paren === null && func.isArrow() && func.typeParams().isEmpty(TypeParam)) {
    // Only `async` can come before an arrow function's `(`.
    let isAsync = func.isAsync();
    if (isAsync) {
      if (from > text.length) return null;
      isAsync = startsWithText(cut(text, from), "async");
    }
    if (isAsync) at = skipTrivia(text, (from + ("async".length >>> 0)) >>> 0);
    else at = from;
  } else {
    return null;
  }
  return at < text.length && text[at] === ch("(") ? at : null;
}

/**
 * ESLint's `getFunctionHeadLoc`: the span to report for a function, so that the whole function isn't underlined. It's
 * the `=>` of an arrow function. Otherwise it runs from the start of the function, or of the method or property whose
 * value it is, to the `(` of the parameters.
 */
export function getFunctionHeadLoc(func: Func): Span {
  const parent = functionParentNode(functionParentOf(func));
  if (parent !== null) {
    const start = nodeSpan(parent).start;
    const openingParenOfParams = getOpeningParenOfParams(func);
    return Span.new(start, openingParenOfParams !== null ? openingParenOfParams.start : start);
  }
  const arrow = func.arrowSpan();
  const kind = func.kind();
  const ty = func.returnType();
  if (arrow !== null) return arrow;
  if (arrow === null && kind === FnKind.FunctionType && ty !== null) {
    const start = typeAnnotationSpan(ty).start;
    return Span.new(start, (start + 2) >>> 0);
  }
  const start = estreeSpan({ kind: NodeKind.Func, value: func }).start;
  const openingParenOfParams = getOpeningParenOfParams(func);
  return Span.new(start, openingParenOfParams !== null ? openingParenOfParams.start : start);
}

/** `/^[\s*]*@this/mu.test(value)` */
function hasThisTag(value: Bytes): boolean {
  let from: usize = 0;
  while (from <= value.length) {
    const rest = cut(value, from);
    const index = indexOf(rest, letters("@this"));
    if (index === null) break;
    const at = from + index;
    let before = cut(value, 0, at);
    for (;;) {
      const c = lastCodePoint(before);
      if (c === null) return true;
      if (isJsLineTerminator(c)) return true;
      if (!isJsWhitespace(c) && c !== 42) break;
      before = cut(before, 0, lastChar(before)[1]);
    }
    from = at + 1;
  }
  return false;
}

function findJsdocComment(file: File, start: u32): TokensToken | null {
  const before = tokensBefore(file, Span.empty(start)).withComments().next();
  if (before === null) return null;
  return before.raw.kind === TokenKind.Block &&
    startsWithText(before.commentValue(), "*") &&
    Math.max(lineOf(file, start) - lineOf(file, before.raw.end), 0) <= 1
    ? before
    : null;
}

/** The braces of the `JSXExpressionContainer` that's `node`'s parent in ESLint. */
function jsxContainerOf(node: Node): Span | null {
  const expr = nodeAsExpr(nodeOwnerOrSelf(node));
  if (expr === null) return null;
  return expr.jsxContainerSpan();
}

/**
 * ESLint's `getJSDocComment`, for a function or a class: the `/** .. * /` comment that documents it. `documentedAt` is
 * a `ThisBindingMemo`'s field.
 */
function getJsdocComment(node: Node, documentedAt: Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>): TokensToken | null {
  const node2 = normalize(node);
  const file = nodeFile(node2);
  switch (node2.kind) {
    case NodeKind.Class: {
      const class_ = node2.value;
      const owner = class_.owner();
      if (owner.kind === NodeKind.Expr) {
        return findJsdocComment(file, nodeSpan(estreeParent(estreeParent(nodeFromExprExpr(owner.value)))).start);
      }
      return findJsdocComment(file, nodeSpan(owner).start);
    }
    case NodeKind.Func: {
      const func = node2.value;
      if (func.kind() === FnKind.Decl) {
        const token = func.hasBody() ? findJsdocComment(file, nodeSpan(func.owner()).start) : undefined;
        if (token === undefined) return null;
        return token;
      }
      const func2 = node2.value;
      if (isFunctionWithBody(func2)) {
        const expr = nodeAsExpr(estreeParent(node2));
        const exprKind = expr !== null ? expr.kind() : null;
        const isArgument = exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.New);
        const decideAtAncestor = (child: Node, parent: Node): u32 | null | undefined => {
          const braces = jsxContainerOf(child);
          if (braces !== null) {
            if (commentsBefore(file, braces).next() !== null) return braces.start;
          }
          switch (parent.kind) {
            case NodeKind.File:
              return null;
            case NodeKind.Func: {
              const outer = parent.value;
              if (outer.kind() === FnKind.Decl) return null;
              const parentOuter = parent.value;
              if (parentOuter.kind() !== FnKind.StaticBlock) return estreeSpan(parent).start;
              break;
            }
            case NodeKind.Member: {
              const member = parent.value;
              const kind = member.kind();
              if (!(kind === MemberKind.Property || kind === MemberKind.StaticBlock)) return member.span().start;
              break;
            }
            case NodeKind.Prop: {
              const prop = parent.value;
              if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute()) return nodeSpan(parent).start;
              break;
            }
            case NodeKind.PatProp:
              // A `SpreadElement` or a `JSXAttribute` isn't a `Property`.
              return nodeSpan(parent).start;
          }
          if (commentsBefore<Node>(file, parent).next() !== null) return nodeSpan(parent).start;
          return undefined;
        };
        let start: u32 | null;
        if (isArgument) {
          start = null;
        } else {
          const x = documentedAt.findWith_2(node2, estreeParent, decideAtAncestor);
          start = x !== undefined ? x : null;
        }
        return findJsdocComment(file, start ?? estreeSpan(node2).start);
      }
      break;
    }
  }
  return null;
}

/** ESLint's `getJSDocComment`, for a function. Pass the same `documentedAt` for all of a file's functions. */
export function getJsdocCommentOfFunction(
  func: Func,
  documentedAt: Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>,
): TokensToken | null {
  "use inline";
  return getJsdocComment({ kind: NodeKind.Func, value: func }, documentedAt);
}

/** ESLint's `hasJSDocThisTag`: the function's JSDoc comment, or a comment directly before the function, has `@this`. */
function hasJsdocThisTag(func: Func, documentedAt: Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>): boolean {
  const jsdocComment = getJsdocComment({ kind: NodeKind.Func, value: func }, documentedAt);
  if (jsdocComment !== null && hasThisTag(jsdocComment.commentValue())) return true;
  const iterator = pinned(commentsBefore(func.file, estreeSpan({ kind: NodeKind.Func, value: func })));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (hasThisTag(next.commentValue())) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Caches for the walks up from a function in `is_default_this_binding`. Functions that are operands in the same
 * chain of operators, or are returned in the same chain of `else if`, all walk up that chain.
 */
export class ThisBindingMemo implements Value {
  constructor(
    /** The offset before which a function expression's JSDoc comment is searched, if that's the start of an ancestor. */
    readonly documentedAt: Inline<Pinned<AncestorMemo<u32 | null, u32 | null | undefined>>>,
    /** The outermost `||`, `&&`, `??` or `?:` that an expression is an operand of, or the expression itself. */
    readonly outermostOperand: Inline<Pinned<AncestorMemo<Expr>>>,
    /** `getUpperFunction` */
    readonly upperFunction: Inline<Pinned<AncestorMemo<Func>>>,
  ) {}

  moved(): ThisBindingMemo {
    return new ThisBindingMemo(this.documentedAt.moved(), this.outermostOperand.moved(), this.upperFunction.moved());
  }

  static default(): ThisBindingMemo {
    "use inline";
    return new ThisBindingMemo(AncestorMemo.default(), AncestorMemo.default(), AncestorMemo.default());
  }
}

/** `is_default_this_binding` for a rule that checks many of a file's functions, with one `memo` for all of them. */
export function isDefaultThisBindingWith(func: Func, capIsConstructor: boolean, memo: Pinned<ThisBindingMemo>): boolean {
  if (func.kind() === FnKind.StaticBlock || func.thisParam() !== null) return false;
  const found = func.params().some(Param, param => {
    const ident = param.pat().asIdent();
    return ident !== null && ident.is("this");
  });
  if (found) return false;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) {
    if (owner.kind === NodeKind.Member) return false;
    return !((capIsConstructor && isEs5Constructor(func)) || hasJsdocThisTag(func, memo.documentedAt));
  }
  let expr: Expr;
  // The value of a `MethodDefinition`.
  expr = owner.value;
  let current = expr;
  const parent = current.parent();
  if (parent.kind === NodeKind.Member) {
    const member = parent.value;
    const init = member.init();
    if (init !== null && init.id === current.id && (member.flags() & FLAGS_ACCESSOR) === 0) return false;
  }
  if ((capIsConstructor && isEs5Constructor(func)) || hasJsdocThisTag(func, memo.documentedAt)) return false;
  const outermostOperand = (child: Node, parent: Node): Expr | null => {
    const expr = nodeAsExpr(parent);
    const exprKind = expr !== null ? expr.kind() : null;
    if (
      exprKind !== null &&
      ((exprKind.kind === ExprKindTag.Binary && (exprKind.op === BinOp.And || exprKind.op === BinOp.Or || exprKind.op === BinOp.Nullish)) ||
        exprKind.kind === ExprKindTag.Cond)
    )
      return null;
    return nodeAsExpr(child);
  };
  for (;;) {
    current = memo.outermostOperand.find({ kind: NodeKind.Expr, value: current }, outermostOperand) ?? current;
    const parent = current.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        let obj: Expr;
        switch (kind.kind) {
          case ExprKindTag.Assign: {
            const target = kind.target;
            if (!!isMemberExpression(target)) return false;
            const name = target.asIdent();
            return !(capIsConstructor && func.getName() === null && name !== null && startsWithUpperCase(name.bytes()));
          }
          case ExprKindTag.Dot:
            obj = kind.obj;
            break;
          case ExprKindTag.Index:
            obj = kind.obj;
            break;
          case ExprKindTag.Call: {
            const call = kind.value;
            const callee = call.callee();
            const args = call.args();
            // The number of arguments, the function's index and the index of its `this`.
            let count: usize;
            let callback: usize;
            let thisArg: usize;
            if (isReflectApply(callee)) {
              count = 3;
              callback = 0;
              thisArg = 1;
            } else if (isArrayFromMethod(callee) || isArrayFromAsyncMethod(callee)) {
              count = 3;
              callback = 1;
              thisArg = 2;
            } else if (isMethodWhichHasThisArg(callee)) {
              count = 2;
              callback = 0;
              thisArg = 1;
            } else {
              return true;
            }
            if (args.getLen(Expr) !== count || args.get(callback, Expr)?.eq2(current) !== true) return true;
            const expr = args.get(thisArg, Expr);
            return expr === null || isNullOrUndefined(expr);
          }
          default:
            return true;
        }
        if (!obj.eq2(current) || !isMemberAccessOfAny(parent2, ["bind", "call", "apply"])) return true;
        const expr = nodeAsExpr(parent2.parent());
        const exprKind = expr !== null ? expr.kind() : null;
        if (exprKind !== null && exprKind.kind === ExprKindTag.Call) {
          const call = exprKind.value;
          if (call.callee().eq2(parent2)) {
            const args = call.args().first(Expr);
            return args === null || isNullOrUndefined(args);
          }
        }
        return true;
        continue;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Return) {
          const upperFunction = memo.upperFunction.find({ kind: NodeKind.Stmt, value: statement }, (given, parent) =>
            asFunction_AstNodeNode(parent),
          );
          const call = upperFunction !== null ? callOf(upperFunction) : null;
          if (call !== null) current = call;
          else return true;
          continue;
        }
        break;
      }
      case NodeKind.Func: {
        const arrow = parent.value;
        const body = arrow.body();
        const isBody = body.kind === FnBodyKind.Expr && body.value.eq2(current);
        const call = callOf(arrow);
        if (call !== null && isBody) current = call;
        else return true;
        continue;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        // A `SpreadElement` or a `JSXAttribute` isn't a `Property`.
        return prop.isJsxAttribute() || prop.kind() === PropKind.Spread || prop.value()?.eq2(current) !== true;
      }
      case NodeKind.Member: {
        const member = parent.value;
        const init = member.init();
        return !(init !== null && init.id === current.id && (member.flags() & FLAGS_ACCESSOR) === 0);
      }
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        let eq2 = declaration.init()?.eq2(current) === true;
        if (eq2) {
          const name = declaration.pat().asIdent();
          eq2 = capIsConstructor && func.getName() === null && name !== null && startsWithUpperCase(name.bytes());
        }
        return !eq2;
      }
      case NodeKind.Param: {
        const param = parent.value;
        // An `AssignmentPattern`.
        const name = param.pat().asIdent();
        return !(capIsConstructor && func.getName() === null && name !== null && startsWithUpperCase(name.bytes()));
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        if (prop.default()?.eq2(current) !== true) return true;
        const name = prop.value().asIdent();
        return !(capIsConstructor && func.getName() === null && name !== null && startsWithUpperCase(name.bytes()));
      }
      case NodeKind.PatElem: {
        const element = parent.value;
        const pat = element.pat();
        let name: Name | null;
        if (pat !== null) {
          const kind = pat.kind();
          const name2 = kind.kind === PatKindTag.Ident ? kind.value : null;
          name = name2;
        } else {
          name = null;
        }
        return !(capIsConstructor && func.getName() === null && name !== null && startsWithUpperCase(name.bytes()));
      }
    }
    return true;
  }
}

/** The call whose callee is the function `inner`: `(function() { return current; })()`. */
function callOf(inner: Func): Expr | null {
  const owner = inner.owner();
  if (owner.kind === NodeKind.Expr) {
    const callee = owner.value;
    if (isCallee(callee)) return nodeAsExpr(callee.parent());
  }
  return null;
}

/** True if `node` is in the type of a type annotation, an `as` or `satisfies` expression or a type alias. */
function isInType(node: Node): boolean {
  let child = node;
  const iterator = pinned(nodeAncestors(node));
  for (let parent = iterator.next(); parent !== null; parent = iterator.next()) {
    let holds = child.kind === NodeKind.Type;
    if (holds) {
      switch (parent.kind) {
        case NodeKind.VarDecl:
        case NodeKind.Param:
        case NodeKind.Member:
        case NodeKind.Func:
          holds = true;
          break;
        case NodeKind.Expr: {
          const tag = parent.value.tag();
          if (tag === ExprTag.As || tag === ExprTag.Satisfies) holds = true;
          else holds = false;
          break;
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          if (statement.tag() === StmtTag.TypeAlias) holds = true;
          else holds = false;
          break;
        }
        case NodeKind.Type:
          if (parent.value.kind().kind === TypeKindTag.Predicate) holds = true;
          else holds = false;
          break;
        default:
          holds = false;
      }
    }
    if (holds) return true;
    child = parent;
  }
  return false;
}

/**
 * ESLint's `needsPrecedingSemicolon`: true if a `;` is needed before `node`, which starts an expression statement,
 * once it's replaced with something that starts with `(`, `[`, `` ` ``, `/`, `+` or `-` and could continue the
 * preceding code.
 */
export function needsPrecedingSemicolon_AstNodeNode(node: Node): boolean {
  const file = nodeFile(node);
  const previous = tokensBefore(file, node).next();
  return previous !== null && needsSemicolonAfter(file, previous, false);
}

/**
 * ESLint's `needsPrecedingSemicolon`: true if a `;` is needed before `node`, which starts an expression statement,
 * once it's replaced with something that starts with `(`, `[`, `` ` ``, `/`, `+` or `-` and could continue the
 * preceding code.
 */
export function needsPrecedingSemicolon<U extends NodeFromFrom>(node: U): boolean {
  const node2 = astNodeNodeFrom(node);
  const file = nodeFile(node2);
  const previous = tokensBefore(file, node2).next();
  return previous !== null && needsSemicolonAfter(file, previous, false);
}

/**
 * True if `next` would continue the statement that ends at `previous` once only whitespace and comments separate them,
 * like `a()` and `[b].map(c)`. `next` starts a statement on a later line than `previous`.
 */
export function continuesStatement(file: File, previous: TokensToken, next: TokensToken): boolean {
  const all = next.text();
  let isOperator: boolean;
  if (all.length > 0 && (all[0] === ch("(") || all[0] === ch("[") || all[0] === ch("`"))) {
    isOperator = false;
  } else if (all.length > 0 && (all[0] === ch("/") || all[0] === ch("+") || all[0] === ch("-") || all[0] === ch("<"))) {
    isOperator = true;
  } else {
    return false;
  }
  return !next.is("++") && !next.is("--") && needsSemicolonAfter(file, previous, isOperator);
}

/**
 * [`needs_preceding_semicolon`] for the token after `previous`. ESLint has no `is_before_operator`. A `(` on the next
 * line doesn't continue `a++` or `a as T`, but a `+`, `-`, `/` or `<` does.
 */
function needsSemicolonAfter(file: File, previous: TokensToken, isBeforeOperator: boolean): boolean {
  const kind = previous.raw.kind;
  if (kind === TokenKind.Punctuator) {
    const text = previous.text();
    if (
      (text.length === 1 && text[0] === ch(":")) ||
      (text.length === 1 && text[0] === ch(";")) ||
      (text.length === 1 && text[0] === ch("{")) ||
      isText(text, "=>")
    )
      return false;
    if (isText(text, "++") || isText(text, "--")) return isBeforeOperator;
  }
  const at = getNodeByRangeIndex(file, previous.raw.start);
  // The key of a class field without a value.
  if (at.kind === NodeKind.Member) {
    const member = at.value;
    if (member.kind() === MemberKind.Property && (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0) {
      if (member.parent().kind === NodeKind.Class) {
        if (member.key()?.span(file).contains(previous.span()) === true) return false;
      }
    }
  }
  let isTypeSyntax: boolean;
  switch (at.kind) {
    case NodeKind.Type:
    case NodeKind.TypeParam:
    case NodeKind.TupleElem:
      isTypeSyntax = isInType(at);
      break;
    case NodeKind.Func: {
      const func = at.value;
      isTypeSyntax = func.kind() === FnKind.Decl && !func.hasBody();
      break;
    }
    case NodeKind.Expr: {
      const tag = at.value.tag();
      if (tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies) {
        isTypeSyntax = true;
      } else {
        isTypeSyntax = false;
      }
      break;
    }
    case NodeKind.Stmt: {
      const statement = at.value;
      const tag = statement.tag();
      if (tag === StmtTag.ImportEquals || tag === StmtTag.TypeAlias) {
        isTypeSyntax = true;
      } else {
        isTypeSyntax = false;
      }
      break;
    }
    default:
      isTypeSyntax = false;
  }
  if (isTypeSyntax || isInType(at)) return isBeforeOperator;
  if (isClosingParenToken(previous)) {
    const stmt = nodeAsStmt(at);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    return !(
      stmtKind !== null &&
      (stmtKind.kind === StmtKindTag.DoWhile ||
        stmtKind.kind === StmtKindTag.ForIn ||
        stmtKind.kind === StmtKindTag.ForOf ||
        stmtKind.kind === StmtKindTag.For ||
        stmtKind.kind === StmtKindTag.If ||
        stmtKind.kind === StmtKindTag.While ||
        stmtKind.kind === StmtKindTag.With)
    );
  }
  if (isClosingBraceToken(previous)) {
    switch (at.kind) {
      case NodeKind.Func: {
        const func = at.value;
        const kind = func.kind();
        if (kind === FnKind.Expr) return true;
        if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter) {
          if (func.owner().kind === NodeKind.Expr) return true;
          return false;
        }
        return false;
      }
      case NodeKind.Class: {
        const class_ = at.value;
        if (class_.owner().kind === NodeKind.Expr) return true;
        return false;
      }
      case NodeKind.Expr: {
        const e = at.value;
        return e.tag() === ExprTag.Object && !isAssignmentTarget(e);
      }
      default:
        return false;
    }
  }
  const tokenKind = kind;
  if (tokenKind === TokenKind.Identifier || tokenKind === TokenKind.Keyword) {
    switch (at.kind) {
      case NodeKind.Pat: {
        const pat = at.value;
        const parent = pat.parent();
        return !(parent.kind === NodeKind.VarDecl && parent.value.init() === null);
      }
      case NodeKind.Stmt: {
        const statement = at.value;
        const kind = statement.kind();
        const text = previous.text();
        let holds: boolean;
        matched2: {
          switch (kind.kind) {
            case StmtKindTag.Break:
            case StmtKindTag.Continue:
              holds = true;
              break matched2;
            case StmtKindTag.Debugger:
              if (isText(text, "debugger")) {
                holds = true;
                break matched2;
              }
              break;
            case StmtKindTag.DoWhile:
              if (isText(text, "do")) {
                holds = true;
                break matched2;
              }
              break;
            case StmtKindTag.If:
              if (isText(text, "else")) {
                holds = true;
                break matched2;
              }
              break;
            case StmtKindTag.Return:
              if (isText(text, "return")) {
                holds = true;
                break matched2;
              }
              break;
          }
          holds = false;
        }
        return !holds;
      }
      case NodeKind.Expr:
        return !(at.value.tag() === ExprTag.Yield && previous.is("yield"));
      default:
        return true;
    }
  }
  if (kind === TokenKind.String) {
    const stmt = nodeAsStmt(at);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    return !(
      stmtKind !== null &&
      (stmtKind.kind === StmtKindTag.Import || stmtKind.kind === StmtKindTag.ExportNamed || stmtKind.kind === StmtKindTag.ExportStar)
    );
  }
  return true;
}
