"use on demand";
"use among threads";
import { Buf, concat, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isAsciiLetter, isSame, storeWtf8 } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, latin1, letters, subarray } from "dough";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import {
  charAndSize,
  endOfRun,
  isTypeScriptIdentifierPart,
  isWhiteSpaceSingleLine,
  peekUnicodeEscape,
} from "../../../bun-core/string/index.ts";
import { ATOM_NONE, KNOWN_this, type SemaAtom, atomIsNone, empty } from "../../atom.ts";
import {
  BinOp,
  Chain,
  DIAGNOSTIC_NO_LENGTH,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  Jsx,
  NameKind,
  Prop,
  type PropId,
  PropKeyKind,
  PropKind,
  Span,
  UnOp,
  exprIdIsNone,
  exprIdIsSome,
  fileInAddJsx,
} from "../../hir.ts";
import { type NodeData, NodeDataKind } from "../../node.ts";
import { Rejection } from "../index.ts";
import { finishListElements, finishName, finishNode, hasFinishedNameThatEndsAt, propAsNode, unfinishNode } from "./comments.ts";
import type { Parser } from "./expr.ts";
import {
  atom,
  eat,
  expect,
  fail,
  hasFailed,
  identifierName,
  isFollowedBy,
  isTooDeep,
  lookAhead,
  next as parserParserNext,
  noteIdentifier,
  peek,
  recovers,
  reject,
  report,
  takeIds,
} from "./index.ts";
import { emptyJsxAttributeValue as oxcEmptyJsxAttributeValue, hyphenInJsxMemberName } from "./oxc.ts";
import {
  ListKind,
  enterList,
  error,
  errorAtToken,
  expected,
  isAtElement,
  leaveList,
  missingExpression,
  missingIdentifier,
} from "./recover.ts";
import { isAtTypeArgumentsOfHeritageElement, typeArguments } from "./ty.ts";
import { TokenT, tIsIdentifierOrKeyword } from "../token.ts";
import { Dialect } from "../../resolve.ts";

/** Returns `start` to `end` as a diagnostic's range. */
function range(start: u32, end: u32): [u32, u32] {
  "use inline";
  if (start === end) return [start, DIAGNOSTIC_NO_LENGTH];
  return [start, end];
}

/** Returns the text from `start` to `end`, or nothing if the end is before the start. */
function textBetween(src: Bytes, given: [u32, u32]): Bytes {
  "use inline";
  const [start, end] = given;
  return start <= end && end <= src.length ? cut(src, start, end) : NOTHING;
}

/** What `parseUpdateExpression` does at a `<`. */
export function jsxElementOrFragment<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  if (recovers(self) && !isAtJsxElement(self)) {
    // In ECMAScript a JSX element is a primary expression, and this isn't one.
    if (self.isEcmascript) return missingExpression(self, 1109);
    return updateExpressionAtLessThan(self);
  }
  return jsxElements(self, false);
}

/** `nextTokenIsIdentifierOrKeywordOrGreaterThan`, at a `<`. */
function isAtJsxElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  // Usually the name directly follows the `<`.
  const at = self.lx.end;
  const next = at < self.lx.src.length ? self.lx.src[at] : null;
  if (next !== null && (isAsciiLetter(next) || next === ch(">"))) return true;
  const token = peek(self);
  return token === TokenT.GreaterThan || tIsIdentifierOrKeyword(token);
}

/** `parseUpdateExpression`, at a `<` that doesn't start an element. */
function updateExpressionAtLessThan<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  "use cold";
  if (isTooDeep(self)) return EXPR_ID_NONE;
  const start = self.lx.start;
  const operand = self.leftHandSideExpression();
  const token = self.lx.token;
  let op: UnOp;
  if (token === TokenT.PlusPlus && !self.lx.newlineBefore) op = UnOp.PostInc;
  else if (token === TokenT.MinusMinus && !self.lx.newlineBefore) op = UnOp.PostDec;
  else return operand;
  parserParserNext(self);
  return self.finishExpr({ kind: ExprKindTag.Unary, op, operand }, start);
}

/** `parseJsxElementOrSelfClosingElementOrFragment` in an expression context. */
export function jsxElements<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  mustBeUnary: boolean,
): ExprId {
  "use inline";
  const element = jsxElement(self, true, EXPR_ID_NONE)[0];
  if (self.lx.token === TokenT.LessThan && !mustBeUnary) return jsxElementsWithoutParent(self, element);
  return element;
}

/** The end of `parseJsxElementOrSelfClosingElementOrFragment`, at the `<` after `first`. */
function jsxElementsWithoutParent<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  first: ExprId,
): ExprId {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Unsupported);
    return first;
  }
  const base = self.s.ids.length;
  self.s.ids.push(first);
  while (self.lx.token === TokenT.LessThan) {
    const element = jsxElement(self, true, EXPR_ID_NONE)[0];
    self.s.ids.push(element);
  }
  const end = self.lx.fullStart;
  const top = self.firstOperandPos(first);
  error(self, 2657, range(top, end), []);
  // Each element becomes the left operand of a comma expression, with the rest as the right operand.
  let rest: ExprId = EXPR_ID_NONE;
  while (self.s.ids.length > base) {
    if (self.s.ids.length === 0) break;
    const left = self.s.ids.pop();
    if (exprIdIsNone(rest)) {
      rest = left;
      continue;
    }
    const kind: ExprKind = { kind: ExprKindTag.Binary, op: BinOp.Comma, left, right: rest };
    const pos = self.firstOperandPos(left);
    rest = self.addExpr(kind, pos, end);
  }
  return rest;
}

/**
 * Consumes the `>` that ends a tag. `tag` is the element's name, or `NONE` for a fragment. Returns the end of the
 * tag.
 */
function endOfJsxTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInExpression: boolean,
  tag: ExprId,
): u32 {
  "use inline";
  if (self.lx.token !== TokenT.GreaterThan) return missingEndOfJsxTag(self, isInExpression, tag);
  const end = self.lx.end;
  if (isInExpression) parserParserNext(self);
  else self.lx.nextJsxChild();
  return end;
}

/** `parseExpectedWithDiagnostic(KindGreaterThanToken, ..)`, at another token. */
function missingEndOfJsxTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInExpression: boolean,
  tag: ExprId,
): u32 {
  "use cold";
  if (exprIdIsNone(tag)) errorAtToken(self, 17015, []);
  else expected(self, TokenT.GreaterThan);
  const end = self.lx.fullStart;
  if (!isInExpression) rescanJsxChild(self);
  return end;
}

/**
 * `ReScanJsxToken`, which `parseJsxChildren` calls before each child. The current token was scanned as an
 * expression token.
 */
function rescanJsxChild<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (hasFailed(self)) return;
  const from = self.lx.fullStart;
  const before = self.lx.token;
  // What was scanned as a comment is JSX text.
  const keepLen = partitionPoint(self.lx.comments.room, 0, self.lx.comments.length, it => it.pos < from);
  self.lx.comments.truncate(keepLen);
  self.lx.end = from;
  self.lx.nextJsxChild();
  // The native parser's `parseJsxChildren` reads the scanner's token and leaves `p.token` as it was: a `<<` or a
  // `<=`.
  if (self.lx.token === TokenT.LessThan && before !== TokenT.LessThan && self.options.dialect.equals(Dialect.default())) {
    self.jsxChildWithStaleToken = self.lx.start;
  }
}

/**
 * `parseJsxElementOrSelfClosingElementOrFragment`, at the `<`. `parent` is the name of `openingTag`, if that's an
 * element. The returned flag is true if the closing tag belongs to `parent`.
 */
function jsxElement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInExpression: boolean,
  parent: ExprId,
): [ExprId, boolean] {
  if (isTooDeep(self)) return [EXPR_ID_NONE, false];
  const start = self.lx.start;
  // `nodePos()`: there's nothing between children except text, which is a child itself.
  const fullStart = isInExpression ? self.lx.fullStart : start;
  if (recovers(self) && !isInExpression && self.jsxChildWithStaleToken === start) {
    // `parseExpected(KindLessThanToken)` fails, and `scanJsxIdentifier` finds the `<`, so type arguments start
    // there.
    self.jsxChildWithStaleToken = 0xffffffff;
    errorAtToken(self, 1005, [letters("<")]);
  } else {
    parserParserNext(self);
  }
  let jsx: Jsx = new Jsx(
    /* tag */ EXPR_ID_NONE,
    /* closeTag */ EXPR_ID_NONE,
    /* attrs */ EMPTY_SPAN,
    /* children */ EMPTY_ID_LIST,
    /* typeArgs */ EMPTY_ID_LIST,
    /* openingEnd */ 0,
    /* closePos */ 0xffffffff,
    /* end */ 0,
  );
  let name: [u32, u32] = [0, 0];
  if (self.lx.token !== TokenT.GreaterThan) {
    name = [self.lx.start, name[1]];
    const next = jsxElementName(self);
    jsx = jsx.withTag(next);
    name = [name[0], self.lx.fullStart];
    if (self.hasTypeArgumentsInExpressions && isAtTypeArgumentsOfHeritageElement(self)) {
      const nextTypeArguments = typeArguments(self);
      jsx = jsx.withTypeArgs(nextTypeArguments);
    }
    const nextJsxAttributes = jsxAttributes(self);
    jsx = jsx.withAttrs(nextJsxAttributes);
    if ((self.lx.token as TokenT) !== TokenT.GreaterThan) {
      // The scanner never merges a `>` with what follows it.
      if (!eat(self, TokenT.Slash)) errorAtToken(self, 1005, [letters("/")]);
      const nextEndOfJsxTag = endOfJsxTag(self, isInExpression, jsx.tag);
      jsx = jsx.withEnd(nextEndOfJsxTag);
      jsx = jsx.withOpeningEnd(jsx.end);
      const id = fileInAddJsx(self.f, jsx);
      return [self.addExpr({ kind: ExprKindTag.Jsx, value: id }, start, jsx.end), false];
    }
  }
  jsx = jsx.withOpeningEnd(self.lx.end);
  self.lx.nextJsxChild();
  // `parseJsxChildren`
  const base = self.s.ids.length;
  const lists = enterList(self, ListKind.JsxChildren);
  outer: for (;;) {
    const token = self.lx.token;
    let child: ExprId;
    switch (token) {
      case TokenT.JsxText: {
        const text: ExprKind = { kind: ExprKindTag.JsxText, value: self.lx.atom };
        const child2 = self.addExpr(text, self.lx.start, self.lx.end);
        self.lx.nextJsxChild();
        child = child2;
        break;
      }
      case TokenT.OpenBrace:
        child = jsxExpressionChild(self, start);
        break;
      case TokenT.LessThan: {
        if ((self.isEcmascript || self.options.dialect.oxc) && peek(self) === TokenT.Slash) break outer;
        const [child2, closesThis]: [ExprId, boolean] = jsxElement(self, false, jsx.tag);
        if (closesThis) {
          leaveList(self, lists);
          self.s.ids.push(child2);
          return jsxElementClosedByChild(self, jsx, start, child2, base, isInExpression);
        }
        child = child2;
        break;
      }
      case TokenT.LessThanSlash:
        // For acorn and oxc, `<` and `/` are two tokens.
        break outer;
      default:
        leaveList(self, lists);
        return jsxElementWithoutClosingTag(self, jsx, base, start, fullStart, name, parent);
    }
    self.s.ids.push(child);
  }
  leaveList(self, lists);
  const next = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
  jsx = jsx.withChildren(next);
  // `parseJsxClosingElement`, `parseJsxClosingFragment`
  jsx = jsx.withClosePos(self.lx.start);
  if (self.lx.token === TokenT.LessThan) parserParserNext(self);
  parserParserNext(self);
  if (exprIdIsSome(jsx.tag)) {
    const closing = self.lx.start;
    const nextJsxElementName = jsxElementName(self);
    jsx = jsx.withCloseTag(nextJsxElementName);
    // `tagNamesAreEquivalent`
    const src = self.lx.src;
    const [from, to] = name;
    const range2 = self.lx.fullStart;
    const bytes = from <= to && to <= src.length ? cut(src, from, to) : null;
    const bytes2 = closing <= range2 && range2 <= src.length ? cut(src, closing, range2) : null;
    if (
      !(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2)) &&
      !areTagNamesEquivalent(self, jsx.tag, jsx.closeTag)
    )
      return jsxElementWithMismatchedClosingTag(self, jsx, start, name, parent, isInExpression);
  }
  const nextEndOfJsxTag = endOfJsxTag(self, isInExpression, jsx.tag);
  jsx = jsx.withEnd(nextEndOfJsxTag);
  const id = fileInAddJsx(self.f, jsx);
  return [self.addExpr({ kind: ExprKindTag.Jsx, value: id }, start, jsx.end), false];
}

/**
 * What `parseJsxElementOrSelfClosingElementOrFragment` does when the last child has the element's closing tag: the
 * tag moves to the element, and `child` gets a missing closing tag.
 */
function jsxElementClosedByChild<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  jsx: Jsx,
  start: u32,
  child: ExprId,
  base: usize,
  isInExpression: boolean,
): [ExprId, boolean] {
  "use cold";
  const next = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
  jsx = jsx.withChildren(next);
  jsx = jsx.withEnd(self.lx.fullStart);
  const exprKind = child < self.f.exprs.length ? self.f.exprs.room[child].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) {
    const id = exprKind.value;
    if (id < self.f.jsx.length) {
      const inner = self.f.jsx.room[id];
      jsx = jsx.withCloseTag(inner.closeTag);
      jsx = jsx.withClosePos(inner.closePos);
      jsx = jsx.withEnd(inner.end);
      // `lastChild.Children().End()`
      const end = inner.closePos;
      const missing = self.addExpr({ kind: ExprKindTag.Missing }, end, end);
      if (id < self.f.jsx.length) {
        self.f.jsx.room[id] = self.f.jsx.room[id].withCloseTag(missing);
        self.f.jsx.room[id] = self.f.jsx.room[id].withEnd(end);
      }
      if (child < self.f.exprs.length) self.f.exprs.room[child] = self.f.exprs.room[child].withEnd(end);
    }
  }
  if (!isInExpression) rescanJsxChild(self);
  const id = fileInAddJsx(self.f, jsx);
  return [self.addExpr({ kind: ExprKindTag.Jsx, value: id }, start, jsx.end), false];
}

/**
 * `parseJsxChild` at a token that's neither a child nor `</`, plus everything that comes after the children. The
 * element starts at `start`, its node at `fullStart`, and its name is at `name`.
 */
function jsxElementWithoutClosingTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  jsx: Jsx,
  base: usize,
  start: u32,
  fullStart: u32,
  name: [u32, u32],
  parent: ExprId,
): [ExprId, boolean] {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    self.s.ids.truncate(base);
    return [EXPR_ID_NONE, false];
  }
  const tagText = textBetween(self.lx.src, name);
  if (self.lx.token === TokenT.Eof) {
    if (exprIdIsSome(jsx.tag)) error(self, 17008, range(Math.min(name[0], name[1]), name[1]), [tagText]);
    else error(self, 17014, range(fullStart, jsx.openingEnd), []);
  }
  const next = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
  jsx = jsx.withChildren(next);
  // `parseJsxClosingElement`, `parseJsxClosingFragment`: the name and the `>` are missing at the same position,
  // where a second error isn't reported.
  const at = self.lx.start;
  errorAtToken(self, 1005, [letters("</")]);
  // `ScanJsxToken`: `TokenFullStart()` is the start of the token, which isn't consumed.
  self.lx.fullStart = at;
  jsx = jsx.withClosePos(at);
  jsx = jsx.withEnd(at);
  let closesParent: boolean = false;
  if (exprIdIsSome(jsx.tag)) {
    const next = self.addExpr({ kind: ExprKindTag.Missing }, at, at);
    jsx = jsx.withCloseTag(next);
    closesParent =
      exprIdIsSome(parent) && !areTagNamesEquivalent(self, jsx.tag, jsx.closeTag) && areTagNamesEquivalent(self, jsx.closeTag, parent);
    if (closesParent) error(self, 17008, range((start + 1) >>> 0, name[1]), [tagText]);
  }
  const id = fileInAddJsx(self.f, jsx);
  return [self.addExpr({ kind: ExprKindTag.Jsx, value: id }, start, at), closesParent];
}

/**
 * The end of `parseJsxClosingElement`, and what follows it, after a name that differs from the opening tag's name,
 * which is at `name`.
 */
function jsxElementWithMismatchedClosingTag<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  jsx: Jsx,
  start: u32,
  name: [u32, u32],
  parent: ExprId,
  isInExpression: boolean,
): [ExprId, boolean] {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Reported);
    return [EXPR_ID_NONE, false];
  }
  const endOfName = self.lx.fullStart;
  if (self.lx.token === TokenT.GreaterThan) parserParserNext(self);
  else expected(self, TokenT.GreaterThan);
  jsx = jsx.withEnd(self.lx.fullStart);
  const tagText = textBetween(self.lx.src, name);
  const closesParent = exprIdIsSome(parent) && areTagNamesEquivalent(self, jsx.closeTag, parent);
  // `TagName().Loc` starts where the `<` or the `</` ends.
  if (closesParent) error(self, 17008, range((start + 1) >>> 0, name[1]), [tagText]);
  else error(self, 17002, range((jsx.closePos + 2) >>> 0, endOfName), [tagText]);
  if (!closesParent && !isInExpression) rescanJsxChild(self);
  const id = fileInAddJsx(self.f, jsx);
  return [self.addExpr({ kind: ExprKindTag.Jsx, value: id }, start, jsx.end), closesParent];
}

/** `tagNamesAreEquivalent`, for names whose source text differs. */
function areTagNamesEquivalent<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  a: ExprId,
  b: ExprId,
): boolean {
  "use cold";
  for (;;) {
    if (!(a < self.f.exprs.length && b < self.f.exprs.length)) return false;
    const expr = self.f.exprs.room[a];
    const expr2 = self.f.exprs.room[b];
    const kind = expr.kind;
    const kind2 = expr2.kind;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        if (kind2.kind === ExprKindTag.Dot) {
          const { obj: left, name } = kind;
          const right = kind2.obj;
          if (name === kind2.name) {
            a = left;
            b = right;
            continue;
          }
        }
        break;
      case ExprKindTag.Ident:
        if (kind2.kind === ExprKindTag.Ident) {
          const name = kind.value;
          return name === kind2.value;
        }
        break;
      case ExprKindTag.String:
        if (kind2.kind === ExprKindTag.String) {
          const name = kind.value;
          return name === kind2.value;
        }
        break;
      case ExprKindTag.This:
        if (kind2.kind === ExprKindTag.This) return true;
        break;
      case ExprKindTag.Missing:
        if (kind2.kind === ExprKindTag.Missing) return true;
        break;
    }
    return false;
  }
}

/** `scanJsxIdentifier` */
function scanJsxIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use inline";
  const holds =
    tIsIdentifierOrKeyword(self.lx.token) &&
    (self.lx.hasEscape || (recovers(self) && self.lx.end < self.lx.src.length && self.lx.src[self.lx.end] === ch("-")));
  if (holds) unusualJsxIdentifier(self);
  self.lx.scanJsxIdentifier();
}

/**
 * `ScanJsxIdentifier` for a name that `Lexer.scanJsxIdentifier` doesn't handle, plus the error of
 * `parseIdentifierNameErrorOnUnicodeEscapeSequence`.
 */
function unusualJsxIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  // For oxc the name is the source text as is: `<X\u0065 />` doesn't refer to `Xe`. It rejects an escape in a
  // keyword.
  const isEscapedKeyword = self.lx.hasEscape && self.lx.token !== TokenT.Identifier;
  const keepsSourceText = self.options.dialect.oxc && !isEscapedKeyword;
  if (!recovers(self) && !(keepsSourceText && self.lx.hasEscape)) {
    report(self);
    return;
  }
  const { src, end: from } = self.lx;
  const rest = from <= src.length ? cut(src, from) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36 || item === 45)) break;
    count++;
  }
  if (
    !self.lx.hasEscape &&
    self.lx.token !== TokenT.PrivateIdentifier &&
    !(count < rest.length && (rest[count] === 92 || rest[count] >= 128))
  )
    return;
  let text: Pinned<Buf> = Buf.of(self.lx.textOf(self.lx.atom));
  let end: usize = from;
  // Once oxc's lexer is past a `-`, an escape ends the name.
  let isPastDash: boolean = false;
  for (;;) {
    let c: i32;
    let len: usize;
    if (end < src.length && src[end] === ch("-")) {
      isPastDash = true;
      c = 45;
      len = 1;
    } else {
      if (end < src.length && src[end] === ch("\\") && keepsSourceText && isPastDash) break;
      if (end < src.length && src[end] === ch("\\")) {
        const escaped = peekUnicodeEscape(src, end);
        if (escaped !== null && isTypeScriptIdentifierPart(escaped[0])) {
          self.lx.hasEscape = true;
          c = escaped[0];
          len = escaped[1];
        } else {
          break;
        }
      } else if (end < src.length) {
        const decoded = charAndSize(src, end);
        if (isTypeScriptIdentifierPart(decoded[0])) {
          c = decoded[0];
          len = decoded[1];
        } else {
          break;
        }
      } else {
        break;
      }
    }
    const c2 = c >= 0 ? fromU32(c) : null;
    if (c2 === null) break;
    const room = zeros(4);
    const length = storeWtf8(room, c2);
    text.addText(latin1(room.subarray(0, length)));
    end += len;
  }
  if (keepsSourceText) {
    const fromStart = self.lx.start;
    text = Buf.of(fromStart <= end && end <= src.length ? cut(src, fromStart, end) : NOTHING);
  }
  if (end > from || keepsSourceText) {
    self.lx.atom = atom(self, text.bytes());
    self.lx.end = end >>> 0;
  }
  self.lx.token = TokenT.Identifier;
  if (self.lx.hasEscape && !keepsSourceText) errorAtToken(self, 17021, []);
}

/**
 * `parseIdentifierNameErrorOnUnicodeEscapeSequence`, at a token that `scanJsxIdentifier` didn't turn into an
 * identifier.
 */
function jsxIdentifierAtNonIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): SemaAtom {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return ATOM_NONE;
  }
  if (self.lx.token !== TokenT.PrivateIdentifier) return missingIdentifier(self, 0, 0)[0];
  // `ScanJsxIdentifier` turns it into an identifier whose text includes the `#`.
  unusualJsxIdentifier(self);
  const name = self.lx.atom;
  parserParserNext(self);
  return name;
}

/**
 * `parseJsxTagName`, `parseJsxAttributeName`. Returns the name's text, which may include a namespace, its start,
 * and true if it's anything but a plain identifier.
 */
function jsxName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32, boolean] {
  "use noinline";
  const name = jsxNameWithoutComments(self);
  // The two names of `a:b` are finished separately, so that a comment next to the `:` is between two names
  // instead of inside one.
  if (!hasFinishedNameThatEndsAt(self, self.lx.fullStart)) finishName(self, name[1], self.lx.fullStart);
  return name;
}

function jsxNameWithoutComments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [SemaAtom, u32, boolean] {
  "use inline";
  const end = self.lx.end;
  scanJsxIdentifier(self);
  if (self.lx.token !== TokenT.Identifier) return jsxNameAtNonIdentifier(self);
  const { atom: name, start } = self.lx;
  // If so, it's a JavaScript name, which has neither a `-` nor a `:`.
  const isAsScanned = self.lx.end === end;
  parserParserNext(self);
  if (isAsScanned && (self.lx.token as TokenT) !== TokenT.Colon) return [name, start, false];
  return restOfJsxName(self, name, start);
}

/** `jsxName`, at a token that isn't an identifier. A missing name is empty and doesn't count as an identifier. */
function jsxNameAtNonIdentifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [SemaAtom, u32, boolean] {
  "use cold";
  const start = self.lx.start;
  const name = jsxIdentifierAtNonIdentifier(self);
  if (atomIsNone(name)) return [name, start, false];
  const [name2, start2, isSpecial]: [SemaAtom, u32, boolean] = restOfJsxName(self, name, start);
  return [name2, start2, isSpecial || name2 === empty];
}

/** `jsxName`, after the first identifier, which is `name` and starts at `start`. */
function restOfJsxName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: SemaAtom,
  start: u32,
): [SemaAtom, u32, boolean] {
  "use inline";
  if (self.lx.token === TokenT.Colon) {
    finishName(self, start, self.lx.fullStart);
    parserParserNext(self);
    scanJsxIdentifier(self);
    if ((self.lx.token as TokenT) !== TokenT.Identifier) return jsxNameWithoutLocalName(self, name, start);
    name = jsxNamespacedName(self, name, self.lx.atom);
    const localStart = self.lx.start;
    parserParserNext(self);
    finishName(self, localStart, self.lx.fullStart);
  }
  const isPlain2 = indexOfAny(self.lx.textOf(name), letters("-:")) === null;
  return [name, start, !isPlain2];
}

/** Returns the text of a `JsxNamespacedName`, without any whitespace around the colon. */
function jsxNamespacedName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  namespace: SemaAtom,
  local: SemaAtom,
): SemaAtom {
  const text = pinned(concat(self.lx.textOf(namespace), letters(":"), self.lx.textOf(local)));
  return atom(self, text.bytes());
}

/** `restOfJsxName`, where no identifier follows the colon after `namespace`. */
function jsxNameWithoutLocalName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  namespace: SemaAtom,
  start: u32,
): [SemaAtom, u32, boolean] {
  "use cold";
  const local = jsxIdentifierAtNonIdentifier(self);
  if (atomIsNone(local)) return [local, start, false];
  return [jsxNamespacedName(self, namespace, local), start, true];
}

/** `parseJsxElementName` */
function jsxElementName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const [name, start, isSpecial]: [SemaAtom, u32, boolean] = jsxName(self);
  let exprId: ExprId;
  if (isSpecial && name === empty) {
    // `createMissingIdentifier`
    exprId = self.addExpr({ kind: ExprKindTag.Missing }, start, self.lx.fullStart);
  } else if (isSpecial && self.lx.token === TokenT.Dot && self.options.dialect.oxc && !containsChar(self.lx.textOf(name), ch(":"))) {
    // oxc accepts `a-b.c`.
    exprId = self.finishExpr({ kind: ExprKindTag.Ident, value: name }, start);
  } else {
    if (isSpecial) return self.finishExpr({ kind: ExprKindTag.String, value: name }, start);
    if (!isSpecial && name === KNOWN_this) exprId = self.finishExpr({ kind: ExprKindTag.This }, start);
    else exprId = self.finishExpr({ kind: ExprKindTag.Ident, value: name }, start);
  }
  let expression: ExprId = exprId;
  if (self.lx.token === TokenT.Dot) noteIdentifier(self, name, start);
  while (eat(self, TokenT.Dot)) {
    let name: u32;
    let namePos: u32;
    if (recovers(self)) {
      const memberName = jsxMemberName(self);
      name = memberName[0];
      namePos = memberName[1];
    } else {
      if (self.lx.hasEscape && !self.options.dialect.oxc) report(self);
      const identifierName2 = identifierName(self);
      name = identifierName2[0];
      namePos = identifierName2[1];
    }
    expression = self.finishDot([expression, Chain.No], [name, namePos], start);
  }
  return expression;
}

/** `parseRightSideOfDot(true, false, false)` */
function jsxMemberName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  "use cold";
  const token = self.lx.token;
  const belongsToNextStatement =
    tIsIdentifierOrKeyword(token) &&
    self.lx.newlineBefore &&
    lookAhead(self, p => {
      parserParserNext(p);
      return tIsIdentifierOrKeyword(p.lx.token) && !p.lx.newlineBefore;
    });
  if (token === TokenT.PrivateIdentifier && !belongsToNextStatement) parserParserNext(self);
  if (token === TokenT.PrivateIdentifier || belongsToNextStatement) {
    const at = self.lx.fullStart;
    error(self, 1003, [at, DIAGNOSTIC_NO_LENGTH], []);
    return [empty, at];
  }
  if (!tIsIdentifierOrKeyword(token)) {
    const at = self.lx.fullStart;
    return [missingIdentifier(self, 0, 0)[0], at];
  }
  if (self.lx.hasEscape && !self.options.dialect.oxc) errorAtToken(self, 17021, []);
  if (isFollowedBy(self, letters("-")) && self.options.dialect.oxc) {
    scanJsxIdentifier(self);
    const { start: at, end: at2 } = self.lx;
    hyphenInJsxMemberName(self.f.diagnostics, [at, at2]);
  }
  const { atom: name, start: name2 } = self.lx;
  parserParserNext(self);
  return [name, name2];
}

/** `parseJsxAttributes` */
function jsxAttributes<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<PropId> {
  const base = self.s.props.length;
  const lists = enterList(self, ListKind.JsxAttributes);
  for (;;) {
    if (self.lx.token === TokenT.OpenBrace) {
      // `parseJsxSpreadAttribute`
      const start = self.lx.start;
      parserParserNext(self);
      expect(self, TokenT.DotDotDot);
      const value = jsxExpression(self);
      expect(self, TokenT.CloseBrace);
      const pos = self.firstOperandPos(value);
      self.s.props.push(
        new Prop(
          PropKind.Spread,
          { kind: PropKeyKind.None },
          NameKind.Jsx,
          value,
          pos,
          start,
          /* end */ self.lx.fullStart,
          /* postfixToken */ 0,
        ),
      );
      continue;
    }
    if (!tIsIdentifierOrKeyword(self.lx.token) || (self.lx.token as TokenT) === TokenT.PrivateIdentifier) {
      const holds = !recovers(self) || holdsFor(self.lx.token as TokenT, token => token === TokenT.GreaterThan || token === TokenT.Slash);
      if (holds || !isAtElement(self, ListKind.JsxAttributes)) break;
      if ((self.lx.token as TokenT) === TokenT.OpenBrace) continue;
    }
    // `parseJsxAttribute`
    const [name, pos]: [SemaAtom, u32, boolean] = jsxName(self);
    let expression: ExprId = EXPR_ID_NONE;
    let braces: u32 | null = null;
    if ((self.lx.token as TokenT) === TokenT.Equals) {
      // `parseJsxAttributeValue`
      self.lx.scanJsxAttributeValue();
      switch (self.lx.token as TokenT) {
        case TokenT.String: {
          const decoded = self.lx.jsxAttributeText();
          const text: ExprKind = { kind: ExprKindTag.String, value: self.lx.atom };
          expression = self.addExpr(text, self.lx.start, self.lx.end);
          if (decoded !== self.lx.atom) self.f.jsxAttributeTexts.push([expression, decoded]);
          parserParserNext(self);
          break;
        }
        case TokenT.OpenBrace: {
          const open = self.lx.start;
          braces = open;
          parserParserNext(self);
          expression = (self.lx.token as TokenT) === TokenT.CloseBrace ? emptyJsxAttributeValue(self, open) : jsxExpression(self);
          expect(self, TokenT.CloseBrace);
          break;
        }
        case TokenT.LessThan: {
          if (recovers(self)) {
            expression = jsxElementsAfterEquals(self);
            break;
          }
          const lhs = jsxElement(self, true, EXPR_ID_NONE)[0];
          expression = lhs;
          break;
        }
        default:
          missingJsxAttributeValue(self);
      }
    }
    const end = self.lx.fullStart;
    if (braces !== null) {
      finishJsxExpressionContainer(self, expression, braces, end);
      self.f.jsxExpressions.push([expression, braces, end]);
    }
    self.s.props.push(
      new Prop(
        PropKind.Init,
        { kind: PropKeyKind.Name, value: name },
        NameKind.Jsx,
        /* value */ expression,
        pos,
        /* start */ pos,
        end,
        /* postfixToken */ 0,
      ),
    );
  }
  leaveList(self, lists);
  const start = self.f.props.length;
  const items: Lasting<Prop[]> = base <= self.s.props.length ? subarray(self.s.props.room, base, self.s.props.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.props.length < self.f.props.capacity()) {
          self.f.props.push(only);
          if (self.s.props.length > 0) self.s.props.pop();
          break done2;
        }
      }
      self.f.props.add(items);
      self.s.props.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.props.length ? propAsNode(self.f.props.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.props.length ? propAsNode(file.props.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

/**
 * `ScanJsxAttributeValue` skips the whitespace after the `=` and leaves anything but a string to `Scan`, so
 * `TokenFullStart()` is after that whitespace.
 */
function skipWhitespaceAfterEquals<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const isWhitespace = (c: i32): boolean => isWhiteSpaceSingleLine(c) || c === 10 || c === 13 || c === 8232 || c === 8233;
  const from = self.lx.fullStart;
  self.lx.fullStart = endOfRun(self.lx.src, from, isWhitespace) >>> 0;
}

/** `parseJsxAttributeValue`, at the `<` of an element. */
function jsxElementsAfterEquals<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  "use cold";
  skipWhitespaceAfterEquals(self);
  return jsxElements(self, false);
}

/** `parseJsxAttributeValue`, at a token that can't start a value. */
function missingJsxAttributeValue<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  errorAtToken(self, 1145, []);
  skipWhitespaceAfterEquals(self);
}

/**
 * `parseJsxExpression` for `name={}`, which the checker reports. The missing expression is positioned at the
 * opening brace.
 */
function emptyJsxAttributeValue<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, open: u32): ExprId {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Reported);
    return EXPR_ID_NONE;
  }
  if (self.options.dialect.oxc) {
    const braces = self.lx.end;
    oxcEmptyJsxAttributeValue(self.f.diagnostics, [open, braces]);
  }
  return self.addExpr({ kind: ExprKindTag.Missing }, open, open);
}

/** Call at the `}` of `{expression}`, which starts at `open` and ends at `end`. */
function finishJsxExpressionContainer<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
  open: u32,
  end: u32,
): void {
  "use inline";
  if (self.comments2 && open <= self.lx.maxRelevantNodeStart) finishJsxExpressionContainerNearComment(self, expression, open, end);
}

function finishJsxExpressionContainerNearComment<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
  open: u32,
  end: u32,
): void {
  "use cold";
  const node: NodeData = { kind: NodeDataKind.Expr, value: expression };
  const exprKind = expression < self.f.exprs.length ? self.f.exprs.room[expression].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Missing) {
    // `{/* comment */}`: ESTree's `JSXEmptyExpression` spans everything between the braces. Here it's a
    // zero-width missing expression, so a comment wouldn't be inside it.
    finishNode(self, node, (open + 1) >>> 0, Math.max(end - 1, 0));
    return;
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.Spread) {
    // `{...a /* comment */}`: ESTree's `JSXSpreadChild` includes the braces.
    unfinishNode(self, node);
    finishNode(self, node, open, end);
  }
}

/** Parses the expression between braces. `parseJsxExpression` stays in the element's context. */
function jsxExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  if (self.isEcmascript) return self.expressionAllowingIn();
  return self.expression();
}

/** `parseJsxExpression` among the children of the element that starts at `element`. */
function jsxExpressionChild<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, element: u32): ExprId {
  const open = self.lx.start;
  parserParserNext(self);
  let expression: ExprId;
  if (self.lx.token === TokenT.CloseBrace) {
    // The missing expression is positioned at the opening brace.
    expression = self.addExpr({ kind: ExprKindTag.Missing }, open, open);
  } else if (eat(self, TokenT.DotDotDot)) {
    const operand = jsxExpression(self);
    expression = self.finishExpr({ kind: ExprKindTag.Spread, value: operand }, element);
  } else {
    expression = jsxExpression(self);
  }
  if (self.lx.token !== TokenT.CloseBrace) {
    unclosedJsxExpressionChild(self, expression, open);
    return expression;
  }
  finishJsxExpressionContainer(self, expression, open, self.lx.end);
  self.f.jsxExpressions.push([expression, open, self.lx.end]);
  self.lx.nextJsxChild();
  return expression;
}

/**
 * `parseExpectedWithoutAdvancing(KindCloseBraceToken)` after `expression` and the `{` at
 * `open`, at another token.
 */
function unclosedJsxExpressionChild<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
  open: u32,
): void {
  "use cold";
  expected(self, TokenT.CloseBrace);
  if (recovers(self)) {
    const end = self.lx.fullStart;
    self.f.jsxExpressions.push([expression, open, end]);
    rescanJsxChild(self);
  }
}
