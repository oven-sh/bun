"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Func, KeyKindTag, type Member, Modifier, Param, TypeParam } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { type Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import { Span } from "../../span.ts";
import { type TokensToken, skipTrivia, skipTriviaBack, tokensIn } from "../../tokens/index.ts";
import { firstOpeningParenNearby } from "../ast-utils.ts";
import { estreeSpan } from "../estree-compat.ts";
import { FLAGS_ABSTRACT, FLAGS_ACCESSOR, MemberKind, PropKind } from "../../../sema/hir.ts";

/**
 * The start of the first token after the last decorator in `modifiers`, or `start` if there's no
 * decorator.
 */
function startAfterDecorators(modifiers: List<Modifier>, text: Bytes, start: u32): u32 {
  const iterator = pinned(modifiers.iter());
  let last: Modifier | null = null;
  for (let next = iterator.nextBack(Modifier); next !== null; next = iterator.nextBack(Modifier)) {
    if (next.decorator() !== null) {
      last = next;
      break;
    }
  }
  if (last !== null) return skipTrivia(text, last.span().end);
  return start;
}

/** A `MethodDefinition` or a `PropertyDefinition`: not abstract, not an `accessor` property. */
function isMethodOrPropertyDefinition(member: Member): boolean {
  const flags = member.flags();
  let holds: boolean = (flags & FLAGS_ABSTRACT) === 0 && member.parent().kind === NodeKind.Class;
  if (holds) {
    switch (member.kind()) {
      case MemberKind.Property:
        holds = (flags & FLAGS_ACCESSOR) === 0;
        break;
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
      case MemberKind.Constructor:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

/** True if `e` is `member`'s initializer or computed key, not a decorator. */
function isValueOrKey(member: Member, e: Expr): boolean {
  if (member.init()?.eq2(e) === true) return true;
  const key = member.key();
  const keyKind = key !== null ? key.kind : null;
  return keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(e);
}

/**
 * Upstream's `getOpeningParenOfParams`: the offset of the parameters' `(`, or of the parameter
 * itself for an arrow function with one parameter and no parentheses.
 */
function openingParenOfParams(func: Func): u32 {
  const file = func.file;
  const text = file.hir.text;
  if (func.isArrow() && func.params().getLen(Param) === 1) {
    const param = func.params().first(Param);
    if (param !== null) {
      const start = estreeSpan({ kind: NodeKind.Param, value: param }).start;
      const before = skipTriviaBack(text, start);
      if (before >= 1) {
        const paren = before - 1;
        if (paren < text.length && text[paren] === ch("(")) return paren;
      }
      return start;
    }
  }
  if (func.typeParams().isEmpty(TypeParam)) {
    const paren = func.openParen();
    if (paren !== null) return paren;
  }
  // Upstream uses the first `(` after the name, which can be one in the type parameters.
  const name = func.getName();
  const from = name !== null ? name.span().end : estreeSpan({ kind: NodeKind.Func, value: func }).start;
  const paren = firstOpeningParenNearby(func, from);
  if (paren !== null) return paren;
  const iterator = pinned(tokensIn(file, Span.new(from, func.span().end)));
  let found: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isPunctuator("(")) {
      found = next;
      break;
    }
  }
  return found !== null ? found.raw.start : from;
}

/**
 * typescript-eslint's `getFunctionHeadLoc`, which is ESLint's except that it skips a class
 * member's decorators. The span to report a function at:
 *
 * - the `=>` of an arrow function,
 * - a method, an accessor, or a function or arrow function that's the value of a class property or
 *   an object literal's property: from the start of the member or the property to the `(`,
 * - any other function: from its start to the `(`.
 */
export function getFunctionHeadLoc(func: Func): Span {
  const text = func.file.hir.text;
  const owner = func.owner();
  let memberOrPropertyStart: u32 | null;
  if (owner.kind === NodeKind.Member && isMethodOrPropertyDefinition(owner.value)) {
    const member = owner.value;
    memberOrPropertyStart = startAfterDecorators(member.modifiers(), text, member.span().start);
  } else if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    switch (parent.kind) {
      case NodeKind.Member: {
        const member = parent.value;
        if (isMethodOrPropertyDefinition(member) && isValueOrKey(member, e)) {
          memberOrPropertyStart = startAfterDecorators(member.modifiers(), text, member.span().start);
          break;
        }
        memberOrPropertyStart = null;
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute()) {
          memberOrPropertyStart = prop.span().start;
          break;
        }
        memberOrPropertyStart = null;
        break;
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        if (prop.default()?.eq2(e) !== true) {
          // A computed key. A default value is in an `AssignmentPattern`.
          memberOrPropertyStart = prop.span().start;
          break;
        }
        memberOrPropertyStart = null;
        break;
      }
      default:
        memberOrPropertyStart = null;
    }
  } else {
    memberOrPropertyStart = null;
  }
  const arrow = func.arrowSpan();
  if (memberOrPropertyStart !== null) return Span.new(memberOrPropertyStart, openingParenOfParams(func));
  if (memberOrPropertyStart === null && arrow !== null) return arrow;
  return Span.new(estreeSpan({ kind: NodeKind.Func, value: func }).start, openingParenOfParams(func));
}

/**
 * typescript-eslint's `getMemberHeadLoc`: a class member from its first modifier, without its
 * decorators, to the end of its name.
 */
export function getMemberHeadLoc(member: Member): Span {
  const file = member.file;
  const text = file.hir.text;
  const start = startAfterDecorators(member.modifiers(), text, member.span().start);
  const key = member.key();
  const keyword = member.constructorKeyword();
  const end = key !== null ? key.span(file).end : key === null && keyword !== null ? keyword.span().end : member.span().end;
  return Span.new(start, end);
}

/**
 * typescript-eslint's `getParameterPropertyHeadLoc`: a parameter property from its first
 * modifier, without its decorators, to the end of its name, which is `nodeName`.
 */
export function getParameterPropertyHeadLoc(param: Param, nodeName: Bytes): Span {
  const text = param.file.hir.text;
  const start = startAfterDecorators(param.modifiers(), text, param.span().start);
  return Span.new(start, (param.pat().span().start + (nodeName.length >>> 0)) >>> 0);
}

/**
 * typescript-eslint's `getForStatementHeadLoc`: a `for`, a `for`-`in` or a `for`-`of` statement
 * from its start to the `)` before its body.
 */
export function getForStatementHeadLoc(statement: Stmt): Span {
  const whole = statement.span();
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
    const body = kind.body;
    const text = statement.file.hir.text;
    return Span.new(whole.start, skipTriviaBack(text, body.span().start));
  }
  return whole;
}
