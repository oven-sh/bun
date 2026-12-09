"use on demand";
"use among threads";
import { isSame } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Expr, ExprKindTag, type Template } from "../ast/expr.ts";
import type { Iter } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { getInnerExpression, staticPropertyNameOrRegex } from "./ast-util.ts";
import { BinOp, ExprTag, UnOp } from "../../sema/hir.ts";

/** True if the two expressions have kinds that can compare equal. */
function haveComparableKinds(left: Expr, right: Expr): boolean {
  "use inline";
  const tag = left.tag();
  const x = tag === ExprTag.Index ? ExprTag.Dot : tag === ExprTag.Template ? ExprTag.String : tag;
  const rightTag = right.tag();
  return x === (rightTag === ExprTag.Index ? ExprTag.Dot : rightTag === ExprTag.Template ? ExprTag.String : rightTag);
}

/** Compares two expressions to see if they are the same. */
export function isSameExpression(left: Expr, right: Expr): boolean {
  if (!haveComparableKinds(left, right)) return false;
  const pending = pinned(new Vec<[Expr, Expr]>(192));
  pending.push([left, right]);
  return areAllSame(pending);
}

/** `isSameExpression(left.getInnerExpression(), right.getInnerExpression(), ctx)` */
export function isSameInnerExpression(left: Expr, right: Expr): boolean {
  return isSameExpression(getInnerExpression(left), getInnerExpression(right));
}

/** `left` and `right` must each be a `Dot` or an `Index`, whether or not oxlint wraps it in a `ChainExpression`. */
export function isSameMemberExpression(left: Expr, right: Expr): boolean {
  "use inline";
  const pending = pinned(new Vec<[Expr, Expr]>(192));
  return compareMemberExpressions(left, right, pending) && areAllSame(pending);
}

/** Iterative, because `a + a + ..` and `a.b.b ..` can be arbitrarily long. */
function areAllSame(pending: Pinned<Vec<[Expr, Expr]>>): boolean {
  while (pending.length > 0) {
    const [left, right] = pending.pop();
    if (!compareExpressions(left, right, pending)) return false;
  }
  return true;
}

function pushInner(pending: Pinned<Vec<[Expr, Expr]>>, left: Expr, right: Expr): void {
  pending.push([getInnerExpression(left), getInnerExpression(right)]);
}

function isMemberExpression(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) return true;
  return false;
}

/** True if `left` and `right` are the same, provided the pairs it adds to `pending` are too. */
function compareExpressions(left: Expr, right: Expr, pending: Pinned<Vec<[Expr, Expr]>>): boolean {
  if (!haveComparableKinds(left, right)) return false;
  if (isMemberExpression(left) && isMemberExpression(right)) return compareMemberExpressions(left, right, pending);
  // A `ChainExpression` can only equal a member expression.
  if (left.isChainRoot() || right.isChainRoot()) return false;
  const kind = left.kind();
  const rightKind = right.kind();
  let string_: Name;
  let template: Template;
  arm: {
    switch (kind.kind) {
      case ExprKindTag.Super:
        if (rightKind.kind === ExprKindTag.Super) return true;
        break;
      case ExprKindTag.This:
        if (rightKind.kind === ExprKindTag.This) return true;
        break;
      case ExprKindTag.Null:
        if (rightKind.kind === ExprKindTag.Null) return true;
        break;
      case ExprKindTag.True:
        if (rightKind.kind === ExprKindTag.True) return true;
        break;
      case ExprKindTag.False:
        if (rightKind.kind === ExprKindTag.False) return true;
        break;
      case ExprKindTag.Ident:
        if (rightKind.kind === ExprKindTag.Ident) {
          const left = kind.value;
          const right = rightKind.value;
          return left.eq2(right);
        }
        break;
      case ExprKindTag.String:
        if (rightKind.kind === ExprKindTag.String) {
          const left = kind.value;
          const right = rightKind.value;
          return left.eq2(right);
        }
        if (rightKind.kind === ExprKindTag.Template) {
          const string2 = kind.value;
          const rightKindTemplate = rightKind.value;
          string_ = string2;
          template = rightKindTemplate;
          break arm;
        }
        break;
      case ExprKindTag.Template:
        if (rightKind.kind === ExprKindTag.String) {
          const template2 = kind.value;
          string_ = rightKind.value;
          template = template2;
          break arm;
        }
        if (rightKind.kind === ExprKindTag.Template) {
          const left = kind.value;
          const right = rightKind.value;
          const count = left.quasiCount();
          let quasiCount = count !== right.quasiCount();
          if (!quasiCount) {
            const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, count]);
            const from = ref.value[0];
            const end = ref.value[1];
            quasiCount = anyFrom(from, end, i => {
              return !isSame(left.raw(i), right.raw(i));
            });
          }
          if (quasiCount) return false;
          // oxlint doesn't strip parentheses here, so a parenthesized substitution never matches.
          const iterator: Pinned<Iter<Expr>> = left.getExprs().iter();
          const rightIterator: Pinned<Iter<Expr>> = right.getExprs().intoIter();
          let found: boolean = false;
          outer: {
            for (let next: Expr | null = iterator.next(Expr); next !== null; next = iterator.next(Expr)) {
              if (next.isParenthesized()) {
                found = true;
                break outer;
              }
            }
            for (let next: Expr | null = rightIterator.next(Expr); next !== null; next = rightIterator.next(Expr)) {
              if (next.isParenthesized()) {
                found = true;
                break outer;
              }
            }
          }
          if (found) return false;
          const exprs: Pinned<Iter<Expr>> = left.getExprs().iter();
          const collect = right.getExprs().collect(Expr).all();
          let count2 = 0;
          for (let next: Expr | null = exprs.next(Expr); next !== null; next = exprs.next(Expr)) {
            if (count2 >= collect.length) break;
            const i = count2++;
            pending.push([next, collect[i]]);
          }
          return true;
        }
        break;
      case ExprKindTag.Number:
        if (rightKind.kind === ExprKindTag.Number) return isSame(left.text(), right.text());
        break;
      case ExprKindTag.Regex:
        if (rightKind.kind === ExprKindTag.Regex) {
          const left = kind.value;
          const right = rightKind.value;
          // The order of the flags doesn't matter.
          if (!isSame(left.pattern(), right.pattern())) return false;
          const flags = left.flags();
          let sum: u32 = 0;
          for (const flag of flags) sum = (sum | (1 << (flag & 31))) >>> 0;
          const rightFlags = right.flags();
          let sum2: u32 = 0;
          for (const rightFlag of rightFlags) sum2 = (sum2 | (1 << (rightFlag & 31))) >>> 0;
          return sum === sum2;
        }
        break;
      case ExprKindTag.Binary:
        if (rightKind.kind === ExprKindTag.Binary) {
          const { op: leftOp, left: leftLeft, right: leftRight } = kind;
          const { op: rightOp, left: rightLeft, right: rightRight } = rightKind;
          if (leftOp !== rightOp || leftOp === BinOp.Comma) return false;
          pushInner(pending, leftLeft, rightLeft);
          pushInner(pending, leftRight, rightRight);
          return true;
        }
        break;
      case ExprKindTag.Unary:
        if (rightKind.kind === ExprKindTag.Unary) {
          const { op: leftOp, operand: left } = kind;
          const { op: rightOp, operand: right } = rightKind;
          if (leftOp !== rightOp) return false;
          if (leftOp === UnOp.PreInc || leftOp === UnOp.PreDec || leftOp === UnOp.PostInc || leftOp === UnOp.PostDec) return false;
          pushInner(pending, left, right);
          return true;
        }
        break;
    }
    return false;
  }
  return template.asStatic()?.eq2(string_) === true;
}

function compareMemberExpressions(left: Expr, right: Expr, pending: Pinned<Vec<[Expr, Expr]>>): boolean {
  const leftObject = left.object();
  const rightObject = right.object();
  if (!(leftObject !== null && rightObject !== null)) return false;
  const name = staticPropertyNameOrRegex(left);
  const propertyNameOrRegex = staticPropertyNameOrRegex(right);
  if (!(name === null || propertyNameOrRegex === null ? name === null && propertyNameOrRegex === null : isSame(name, propertyNameOrRegex)))
    return false;
  if (name === null && left.isPrivateMember() && right.isPrivateMember()) {
    // oxlint doesn't strip parentheses from the objects, so a parenthesized object never matches.
    const memberName = left.memberName();
    const name2 = memberName !== null ? memberName.name : null;
    const rightMemberName = right.memberName();
    const name3 = rightMemberName !== null ? rightMemberName.name : null;
    if (
      !(name2 === null || name3 === null ? name2 === null && name3 === null : name2.eq2(name3)) ||
      leftObject.isParenthesized() ||
      rightObject.isParenthesized()
    )
      return false;
    pending.push([leftObject, rightObject]);
    return true;
  }
  if (left.isPrivateMember() || right.isPrivateMember()) return false;
  const leftIndex = left.index();
  const rightIndex = right.index();
  if (leftIndex !== null && rightIndex !== null) {
    // `a[/b/]` equals `a["/b/"]`, which the name comparison above has already established.
    if (
      name === null ||
      (leftIndex.tag() === ExprTag.Regex && !leftIndex.isParenthesized()) ===
        (rightIndex.tag() === ExprTag.Regex && !rightIndex.isParenthesized())
    )
      pushInner(pending, leftIndex, rightIndex);
  }
  pushInner(pending, leftObject, rightObject);
  return true;
}
