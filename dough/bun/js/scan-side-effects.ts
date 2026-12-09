import { fixedOf } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { truncate } from "../rust/core.ts";
import { shortened } from "../rust/rows.ts";
import { hasStack } from "./base/failure.ts";
import { innerIndex } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { sideEffectsIsPrimitiveWithSideEffects, sideEffectsToBoolean } from "./scan-side-effects-2.ts";
import { LocalKind, SLocal } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl, PropertyKind } from "./ast-g.ts";
import { PropertyFlag } from "./ast.ts";
import { CallUnwrap, EArray, EBinary, EObject, eIdentifierCanBeRemovedIfUnused, eIdentifierMustKeepDueToWithStmt } from "./ast-e.ts";
import { EIf, EString } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag, PrimitiveType } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataIsSafeToString, exprDataKnownPrimitive, exprDataToTypeof } from "./ast-expr-2.ts";
import { exprDataToNumber } from "./ast-expr-3.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { newExprEBinary, newExprENumber, newExprEString } from "./parser-p-3.ts";
import { UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER } from "./tables.ts";

export const enum SideEffects {
  CouldHaveSideEffects,
  NoSideEffects,
}

export class Known implements Value {
  constructor(
    readonly value: boolean,
    readonly sideEffects: SideEffects,
  ) {}
}

export type BinaryExpressionSimplifyVisitor = EBinary;

export function sideEffectsCanChangeStrictToLoose(lhs: ExprData, rhs: ExprData): boolean {
  const left: PrimitiveType = exprDataKnownPrimitive(lhs);
  const right: PrimitiveType = exprDataKnownPrimitive(rhs);
  return left === right && left !== PrimitiveType.Unknown && left !== PrimitiveType.Mixed;
}

export function sideEffectsSimplifyBoolean(p: P, expr: Expr): Expr {
  if (!p.options.features.deadCodeElimination) return expr;
  let result: Expr = expr;
  result = sideEffectsSimplifyBoolean811(p, result);
  return result;
}

function sideEffectsSimplifyBoolean811(p: P, expr: Expr): Expr {
  for (;;) {
    const data = expr.data;
    if (data.kind === ExprTag.EUnary) {
      const e = data.value;
      if (e.op === OpCode.UnNot) {
        // "!!a" => "a"
        const data2 = e.value.data;
        if (data2.kind === ExprTag.EUnary) {
          const inner = data2.value;
          if (inner.op === OpCode.UnNot) {
            expr = inner.value;
            continue;
          }
        }
        e.value = sideEffectsSimplifyBoolean811(p, e.value);
      }
    } else if (data.kind === ExprTag.EBinary) {
      const e2 = data.value;
      if (e2.op === OpCode.BinLogicalAnd) {
        const effects = sideEffectsToBoolean(p, e2.right.data);
        if (effects !== null) {
          if (effects.value && effects.sideEffects === SideEffects.NoSideEffects) {
            // "if (anything && truthyNoSideEffects)" => "if (anything)"
            expr = e2.left;
            continue;
          }
        }
      } else if (e2.op === OpCode.BinLogicalOr) {
        const effects = sideEffectsToBoolean(p, e2.right.data);
        if (effects !== null) {
          if (!effects.value && effects.sideEffects === SideEffects.NoSideEffects) {
            // "if (anything || falsyNoSideEffects)" => "if (anything)"
            expr = e2.left;
            continue;
          }
        }
      }
    }
    return expr;
  }
}

export function sideEffectsToNumber(data: ExprData): number | null {
  "use inline";
  return exprDataToNumber(data);
}

export function sideEffectsTypeof(data: ExprData): Bytes | null {
  "use inline";
  return exprDataToTypeof(data);
}

export function sideEffectsIsPrimitiveToReorder(data: ExprData): boolean {
  if (
    data.kind === ExprTag.ENull ||
    data.kind === ExprTag.EUndefined ||
    data.kind === ExprTag.EString ||
    data.kind === ExprTag.EBoolean ||
    data.kind === ExprTag.EBranchBoolean ||
    data.kind === ExprTag.ENumber ||
    data.kind === ExprTag.EBigInt ||
    data.kind === ExprTag.EInlinedEnum ||
    data.kind === ExprTag.ERequireMain
  )
    return true;
  return false;
}

export function sideEffectsSimplifyUnusedExpr(p: P, expr: Expr): Expr | null {
  if (!p.options.features.deadCodeElimination) {
    // The parser made every directive an `S::Directive`, so this string is not one. It
    // prints as a template literal: as a string at the head of a body it would be one.
    // The mark goes on a copy, because an inlined constant shares its node.
    const data = expr.data;
    if (data.kind === ExprTag.EString && !data.value.preferTemplate && !p.options.keepDirectives) {
      const string = data.value;
      const copy = string.copy();
      copy.preferTemplate = true;
      return newExprEString(p, copy, expr.loc);
    }
    return expr;
  }
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, expr.loc);
    return expr;
  }
  // `Expr`/`ExprData`/`StoreRef<_>` are all `Copy`. We match on
  // `expr.data` *by value* so `expr` itself is never borrowed across a
  // recursive `simplify_unused_expr(p, ..)` call. Mutations to boxed
  // payloads write through `StoreRef::DerefMut` into the arena, so they
  // persist even though the `StoreRef` binding is a local copy.
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.ENull:
    case ExprTag.EUndefined:
    case ExprTag.EMissing:
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENumber:
    case ExprTag.EBigInt:
    case ExprTag.EString:
    case ExprTag.EThis:
    case ExprTag.ERegExp:
    case ExprTag.EFunction:
    case ExprTag.EArrow:
    case ExprTag.EImportMeta:
    case ExprTag.EInlinedEnum:
      return null;
    case ExprTag.EDot: {
      const dot = data.value;
      if (dot.canBeRemovedIfUnused) return null;
      break;
    }
    case ExprTag.EIdentifier: {
      const ident = data.value;
      if (eIdentifierMustKeepDueToWithStmt(ident)) return expr;
      if (eIdentifierCanBeRemovedIfUnused(ident) || p.symbols[innerIndex(ident)].kind !== SymbolKind.Unbound) return null;
      break;
    }
    case ExprTag.EIf: {
      let ternary: EIf = data.value;
      const yes = ternary.yes;
      const it = sideEffectsSimplifyUnusedExpr(p, yes);
      ternary.yes = it !== null ? it : yes.toEmpty();
      const no = ternary.no;
      const it2 = sideEffectsSimplifyUnusedExpr(p, no);
      ternary.no = it2 !== null ? it2 : no.toEmpty();
      // "foo() ? 1 : 2" => "foo()"
      if (ternary.yes.isEmpty() && ternary.no.isEmpty()) return sideEffectsSimplifyUnusedExpr(p, ternary.test);
      // "foo() ? 1 : bar()" => "foo() || bar()"
      if (ternary.yes.isEmpty()) return Expr.joinWithLeftAssociativeOp(OpCode.BinLogicalOr, ternary.test, ternary.no);
      // "foo() ? bar() : 2" => "foo() && bar()"
      if (ternary.no.isEmpty()) return Expr.joinWithLeftAssociativeOp(OpCode.BinLogicalAnd, ternary.test, ternary.yes);
      break;
    }
    case ExprTag.EUnary: {
      const un = data.value;
      if (un.op === OpCode.UnVoid || un.op === OpCode.UnNot) return sideEffectsSimplifyUnusedExpr(p, un.value);
      if (un.op === OpCode.UnTypeof) {
        // "typeof x" must not be transformed into if "x" since doing so could
        // cause an exception to be thrown. Instead we can just remove it since
        // "typeof x" is special-cased in the standard to never throw.
        const data2 = un.value.data;
        if (data2.kind === ExprTag.EIdentifier && (un.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0) return null;
        return sideEffectsSimplifyUnusedExpr(p, un.value);
      }
      break;
    }
    case ExprTag.ECall: {
      const call = data.value;
      if (call.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        if (call.args.length > 0) {
          const joined = sideEffectsJoinAllSimplified(p, call.args);
          if (joined !== null)
            if (call.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe) if (exprDataIsSafeToString(joined.data)) return null;
          return joined;
        }
        return null;
      }
      break;
    }
    case ExprTag.ENew: {
      const call = data.value;
      if (call.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        if (call.args.length > 0) {
          const joined = sideEffectsJoinAllSimplified(p, call.args);
          if (joined !== null)
            if (call.canBeUnwrappedIfUnused === CallUnwrap.IfUnusedAndToStringSafe) if (exprDataIsSafeToString(joined.data)) return null;
          return joined;
        }
        return null;
      }
      break;
    }
    case ExprTag.EBinary: {
      let bin: EBinary = data.value;
      switch (bin.op) {
        case OpCode.BinStrictEq:
        case OpCode.BinStrictNe:
        case OpCode.BinComma:
          return sideEffectsSimplifyUnusedBinaryCommaExpr(p, expr);
        case OpCode.BinLooseEq:
        case OpCode.BinLooseNe:
        case OpCode.BinLt:
        case OpCode.BinGt:
        case OpCode.BinLe:
        case OpCode.BinGe:
          if (
            sideEffectsIsPrimitiveWithSideEffects(p, bin.left.loc, bin.left.data) &&
            sideEffectsIsPrimitiveWithSideEffects(p, bin.right.loc, bin.right.data)
          ) {
            const { left, right } = bin;
            const leftSimplified = sideEffectsSimplifyUnusedExpr(p, left);
            const rightSimplified = sideEffectsSimplifyUnusedExpr(p, right);
            // If both sides would be removed entirely, we can return null to remove the whole expression
            if (leftSimplified === null && rightSimplified === null) return null;
            // Otherwise, preserve at least the structure
            return (leftSimplified !== null ? leftSimplified : left.toEmpty()).joinWithComma(
              rightSimplified !== null ? rightSimplified : right.toEmpty(),
            );
          }
          if (bin.op === OpCode.BinLooseEq || bin.op === OpCode.BinLooseNe) {
            const data2 = bin.left.data;
            if (data2.kind === ExprTag.ENumber) {
              bin.left = bin.left.withData({ kind: ExprTag.ENumber, value: 0 });
            } else {
              const data3 = bin.right.data;
              if (data3.kind === ExprTag.ENumber) bin.right = bin.right.withData({ kind: ExprTag.ENumber, value: 0 });
            }
          }
          break;
        case OpCode.BinLogicalAnd:
        case OpCode.BinLogicalOr:
        case OpCode.BinNullishCoalescing: {
          const right = bin.right;
          const it = sideEffectsSimplifyUnusedExpr(p, right);
          bin.right = it !== null ? it : right.toEmpty();
          if (bin.right.isEmpty()) return sideEffectsSimplifyUnusedExpr(p, bin.left);
          break;
        }
      }
      break;
    }
    case ExprTag.EObject: {
      let eObject: EObject = data.value;
      // Objects with "..." spread expressions can't be unwrapped because the
      // "..." triggers code evaluation via getters. In that case, just trim
      // the other items instead and leave the object expression there.
      const len = eObject.properties.length;
      let hasSpread: boolean = false;
      for (let i = 0; i < len; i++) {
        if (eObject.properties[i].kind === PropertyKind.Spread) {
          hasSpread = true;
          break;
        }
      }
      if (hasSpread) {
        // Spread properties must always be evaluated
        let end: usize = 0;
        for (let j = 0; j < len; j++) {
          const kind: PropertyKind = eObject.properties[j].kind;
          if (kind !== PropertyKind.Spread) {
            const prevValue = eObject.properties[j].value!;
            const isComputed = (eObject.properties[j].flags & (1 << PropertyFlag.IsComputed)) !== 0;
            const value = sideEffectsSimplifyUnusedExpr(p, prevValue);
            if (value !== null) {
              eObject.properties[j].value = value;
            } else {
              if (!isComputed) continue;
              const zero = newExprENumber(p, 0, prevValue.loc);
              eObject.properties[j].value = zero;
            }
          }
          eObject.properties[end] = eObject.properties[j];
          end++;
        }
        eObject.properties = shortened(eObject.properties, end);
        return expr;
      }
      let result: Expr = new Expr(expr.loc, { kind: ExprTag.EMissing });
      // Otherwise, the object can be completely removed. We only need to keep any
      // object properties with side effects. Apply this simplification recursively.
      for (let i = 0; i < len; i++) {
        const flags = eObject.properties[i].flags;
        const key = eObject.properties[i].key;
        const value = eObject.properties[i].value;
        if ((flags & (1 << PropertyFlag.IsComputed)) !== 0) {
          // Make sure "ToString" is still evaluated on the key
          const keyExpr = key!;
          const right = newExprEString(p, EString.initial(), keyExpr.loc);
          const bin = newExprEBinary(p, new EBinary(keyExpr, right, OpCode.BinAdd), keyExpr.loc);
          result = result.joinWithComma(bin);
        }
        const v = value!;
        const it = sideEffectsSimplifyUnusedExpr(p, v);
        result = result.joinWithComma(it !== null ? it : v.toEmpty());
      }
      if (result.isMissing()) return null;
      return result;
    }
    case ExprTag.EArray: {
      let arr: EArray = data.value;
      const len = arr.items.length;
      // Arrays with "..." spread expressions can't be unwrapped because the
      // "..." triggers code evaluation via iterators. In that case, just trim
      // the missing items instead and leave the array expression there.
      let hasSpread: boolean = false;
      for (let i = 0; i < len; i++) {
        const data2 = arr.items[i].data;
        if (data2.kind === ExprTag.ESpread) {
          hasSpread = true;
          break;
        }
      }
      if (hasSpread) {
        const items = arr.items;
        let end: usize = 0;
        for (let j = 0; j < len; j++) {
          const data2 = items[j].data;
          if (data2.kind !== ExprTag.EMissing) {
            items[end] = items[j];
            end++;
          }
        }
        arr.items = shortened(arr.items, end);
        return expr;
      }
      // Otherwise, the array can be completely removed. We only need to keep any
      // array items with side effects. Apply this simplification recursively.
      return sideEffectsJoinAllSimplified(p, arr.items);
    }
  }
  return expr;
}

/**
 * Inline equivalent of `Expr::join_all_with_comma_callback(slice, p, simplify_unused_expr, _)`.
 * Hand-rolled because that helper takes `fn(&C, _)` and we need `&mut P` for the
 * recursive `simplify_unused_expr` call.
 */
function sideEffectsJoinAllSimplified(p: P, items: Fixed<Expr>): Expr | null {
  const len = items.length;
  if (len === 0) return null;
  let result: Expr = new Expr(items[0].loc, { kind: ExprTag.EMissing });
  for (let i = 0; i < len; i++) {
    // Copy the Expr out of the arena slice before recursing so the borrow
    // of `items` is released across the `&mut P` call.
    const item = items[i];
    const simplified = sideEffectsSimplifyUnusedExpr(p, item) ?? new Expr(item.loc, { kind: ExprTag.EMissing });
    result = result.joinWithComma(simplified);
  }
  if (result.isMissing()) return null;
  return result;
}

/**  */
function sideEffectsSimplifyUnusedBinaryCommaExpr(p: P, expr: Expr): Expr | null {
  const data = expr.data;
  if (data.kind !== ExprTag.EBinary) return expr;
  const rootBin = data.value;
  // This function recurses through `simplify_unused_expr`, so each frame
  // only touches elements above its watermark and truncates back on exit.
  const stackBottom = p.binaryExpressionSimplifyStack.length;
  p.binaryExpressionSimplifyStack.push(rootBin);
  // Build stack up of expressions
  let left: Expr = rootBin.left;
  for (;;) {
    const data2 = left.data;
    if (data2.kind !== ExprTag.EBinary) break;
    const leftBin = data2.value;
    if (leftBin.op === OpCode.BinStrictEq || leftBin.op === OpCode.BinStrictNe || leftBin.op === OpCode.BinComma) {
      p.binaryExpressionSimplifyStack.push(leftBin);
      left = leftBin.left;
    } else {
      break;
    }
  }
  // Ride the stack downwards
  let i: usize = p.binaryExpressionSimplifyStack.length;
  let result: Expr = sideEffectsSimplifyUnusedExpr(p, left) ?? EXPR_EMPTY;
  while (i > stackBottom) {
    i--;
    const top = p.binaryExpressionSimplifyStack[i];
    const right = top.right;
    const visitedRight = sideEffectsSimplifyUnusedExpr(p, right) ?? EXPR_EMPTY;
    result = result.joinWithComma(visitedRight);
  }
  truncate(p.binaryExpressionSimplifyStack, stackBottom);
  if (result.isMissing()) return null;
  return result;
}

function sideEffectsFindIdentifiers(binding: Binding, decls: Decl[]): void {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BIdentifier:
      decls.push(new Decl(binding, null));
      return;
    case BindingTag.BArray: {
      const array = data.value;
      for (const item of array.items) sideEffectsFindIdentifiers(item.binding, decls);
      return;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      for (const item of obj.properties) sideEffectsFindIdentifiers(item.value, decls);
      return;
    }
    default:
      return;
  }
}

function sideEffectsShouldKeepStmtsInDeadControlFlow(stmts: Fixed<Stmt>): boolean {
  for (const child of stmts) if (sideEffectsShouldKeepStmtInDeadControlFlow(child)) return true;
  return false;
}

/**
 * If this is in a dead branch, then we want to trim as much dead code as we
 * can. Everything can be trimmed except for hoisted declarations ("var" and
 * "function"), which affect the parent scope. For example:
 *
 *   function foo() {
 *     if (false) { var x; }
 *     x = 1;
 *   }
 *
 * We can't trim the entire branch as dead or calling foo() will incorrectly
 * assign to a global variable instead.
 *
 * Caller is expected to first check `p.options.dead_code_elimination` so we only check it once.
 */
export function sideEffectsShouldKeepStmtInDeadControlFlow(stmt: Stmt): boolean {
  const data = stmt.data;
  switch (data.kind) {
    case StmtTag.SEmpty:
    case StmtTag.SExpr:
    case StmtTag.SThrow:
    case StmtTag.SReturn:
    case StmtTag.SBreak:
    case StmtTag.SContinue:
    case StmtTag.SClass:
    case StmtTag.SDebugger:
      return false;
    case StmtTag.SLocal: {
      let local: SLocal = data.value;
      if (local.kind !== LocalKind.KVar) {
        // Omit these statements entirely
        return false;
      }
      // common case: single var foo = blah, don't need to allocate
      if (local.decls.length === 1) {
        const data2 = local.decls[0].binding.data;
        if (data2.kind === BindingTag.BIdentifier) {
          const prevBinding = local.decls[0].binding;
          local.decls[0].become(new Decl(prevBinding, null));
          return true;
        }
      }
      const decls: Decl[] = [];
      for (let i = 0; i < local.decls.length; i++) {
        const binding = local.decls[i].binding;
        sideEffectsFindIdentifiers(binding, decls);
      }
      // Drop the statement entirely when the destructuring pattern binds no
      // identifiers — e.g. `if (0) var []`. An empty `var;` is invalid syntax,
      // and the printer asserts it never sees an empty decl list.
      if (decls.length === 0) return false;
      local.decls = fixedOf(decls);
      return true;
    }
    case StmtTag.SBlock: {
      const block = data.value;
      return sideEffectsShouldKeepStmtsInDeadControlFlow(block.stmts);
    }
    case StmtTag.STry: {
      const tryStmt = data.value;
      if (sideEffectsShouldKeepStmtsInDeadControlFlow(tryStmt.body)) return true;
      const catchStmt = tryStmt.catch_;
      if (catchStmt !== null) if (sideEffectsShouldKeepStmtsInDeadControlFlow(catchStmt.body)) return true;
      const finallyStmt = tryStmt.finally_;
      if (finallyStmt !== null) if (sideEffectsShouldKeepStmtsInDeadControlFlow(finallyStmt.stmts)) return true;
      return false;
    }
    case StmtTag.SIf: {
      const if_ = data.value;
      if (sideEffectsShouldKeepStmtInDeadControlFlow(if_.yes)) return true;
      const no = if_.no;
      if (no !== null) return sideEffectsShouldKeepStmtInDeadControlFlow(no);
      return false;
    }
    case StmtTag.SWhile: {
      const while_ = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(while_.body);
    }
    case StmtTag.SDoWhile: {
      const doWhile = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(doWhile.body);
    }
    case StmtTag.SFor: {
      const for_ = data.value;
      const init = for_.init;
      if (init !== null) if (sideEffectsShouldKeepStmtInDeadControlFlow(init)) return true;
      return sideEffectsShouldKeepStmtInDeadControlFlow(for_.body);
    }
    case StmtTag.SForIn: {
      const for_ = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(for_.init) || sideEffectsShouldKeepStmtInDeadControlFlow(for_.body);
    }
    case StmtTag.SForOf: {
      const for_ = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(for_.init) || sideEffectsShouldKeepStmtInDeadControlFlow(for_.body);
    }
    case StmtTag.SLabel: {
      const label = data.value;
      return sideEffectsShouldKeepStmtInDeadControlFlow(label.stmt);
    }
    default:
      return true;
  }
}
