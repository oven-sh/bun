"use on demand";
"use among threads";
import { NOTHING, cut, endsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { ch } from "dough";
import { isPrivateNameInReach, typeOfExpr } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_undefined, atomIsSome, empty } from "../atom.ts";
import { FnOwnerKind, ParentKind, UNREACHABLE, flowIdIsNone, symbolIdIsNone } from "../bind/index.ts";
import { moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { earlyErrorAt, earlyGrammarErrorAt } from "./aot/early-errors/sink.ts";
import { spanOfParenthesizedExpr, startInsideParentheses, startOf } from "./errors.ts";
import { checkTypeComparableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, isAny } from "./index.ts";
import { isStringIndexSignatureOnly } from "./mapped.ts";
import { isComparable } from "./relate.ts";
import { getPropertyOfType, isReadonlySymbol, propertyNameOfType, typeOfProp } from "./shape.ts";
import { ArgKind, error, errorAt } from "./sink.ts";
import { endOfExpr, endOfMemberName, endOfPropName, errorEndInsideParentheses, skipTriviaFrom, trimTriviaEnd } from "./spans.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  FnKind,
  type TypeNodeId,
  UnOp,
  exprIdIsSome,
  fileInBranches,
  fileInIsInJsdoc,
  fileInJsdocHostAt,
  isParenthesized,
  stmtIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { Kind, NODE_NONE, type Node, NodeDataKind, exprIdToNode, fnIdToNode, nodeIsSome } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  PROP_FLAGS_OPTIONAL,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  type TypeId,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
} from "../types.ts";

const ALWAYS: u8 = 1;
const NEVER: u8 = 2;
const SOMETIMES: u8 = ALWAYS | NEVER;

/** `checkNullishCoalesceOperands` for `e`, which is `left ?? right`. */
export function checkNullishCoalesceOperands(self: Checker, file: FileId, e: ExprId, left: ExprId, right: ExprId): void {
  const hir = checkerHir(self, file);
  // Without `||` or `&&` beside it there's nothing to report.
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  let mayBeOperandOfLogical: boolean;
  if (parentOfExpr.kind === ParentKind.None) {
    mayBeOperandOfLogical = true;
  } else if (parentOfExpr.kind === ParentKind.Expr) {
    const above = parentOfExpr.value;
    const kind = hir.exprs[above].kind;
    mayBeOperandOfLogical = kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.And);
  } else {
    mayBeOperandOfLogical = false;
  }
  const holds =
    mayBeOperandOfLogical ||
    holdsFor(hir.exprs[left].kind, kind => kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.And));
  const mayBeMixed =
    holds || holdsFor(hir.exprs[right].kind, kind => kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.And));
  const grandparent = mayBeMixed ? hir.parent(hir.node<ExprId>(e, exprIdToNode)) : NODE_NONE;
  let mixed: [ExprId, string, string] | null;
  if (!mayBeMixed) {
    mixed = null;
  } else if (hir.withKind(grandparent) === Kind.BinaryExpression) {
    const data = hir.data(grandparent);
    if (data.kind === NodeDataKind.Expr) {
      const outer = data.value;
      const kind = hir.exprs[outer].kind;
      done4: {
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or) {
          const left = kind.left;
          const kind2 = hir.exprs[left].kind;
          let binOp: BinOp | null | undefined;
          if (isParenthesized(hir, left) || hir.withKind(hir.node<ExprId>(left, exprIdToNode)) !== Kind.BinaryExpression) {
            // `null` unless `x` is an unparenthesized `BinaryExpression`. The inner option is its operator, `null` for an
            // assignment.
            binOp = undefined;
          } else if (kind2.kind === ExprKindTag.Binary) {
            binOp = kind2.op;
          } else {
            binOp = null;
          }
          if (binOp !== undefined) {
            mixed = [left, "??", "||"];
            break done4;
          }
        }
        mixed = null;
      }
    } else {
      mixed = null;
    }
  } else {
    const kind = hir.exprs[left].kind;
    const binOp =
      isParenthesized(hir, left) || hir.withKind(hir.node<ExprId>(left, exprIdToNode)) !== Kind.BinaryExpression
        ? undefined
        : kind.kind === ExprKindTag.Binary
          ? kind.op
          : null;
    if (binOp !== undefined) {
      const operator = binOp;
      if (operator !== null && operator === BinOp.Or) mixed = [left, "||", "??"];
      else if (operator !== null && operator === BinOp.And) mixed = [left, "&&", "??"];
      else mixed = null;
    } else {
      const kind = hir.exprs[right].kind;
      const binOp =
        isParenthesized(hir, right) || hir.withKind(hir.node<ExprId>(right, exprIdToNode)) !== Kind.BinaryExpression
          ? undefined
          : kind.kind === ExprKindTag.Binary
            ? kind.op
            : null;
      mixed = binOp !== undefined && binOp === BinOp.And ? [right, "??", "&&"] : null;
    }
  }
  if (mixed !== null) {
    const [mixed2, first, second] = mixed;
    const at = startOf(self, file, mixed2);
    earlyGrammarErrorAt(self, [file, at, endOfExpr(self, file, mixed2)], 5076, [
      { kind: ArgKind.Text, value: first },
      { kind: ArgKind.Text, value: second },
    ]);
  }
  // `checkNullishCoalesceOperandLeft`
  const leftTarget = skipOuterExpressions(self, file, left);
  const nullishness = syntacticNullishness(self, file, leftTarget);
  if (nullishness === ALWAYS) error<ExprId>(self, file, leftTarget, 2871, [], exprIdToNode);
  else if (nullishness === NEVER) error<ExprId>(self, file, leftTarget, 2869, [], exprIdToNode);
}

/**
 * `checkSwitchStatement` for one `case test:`: 2678. `expressionType` is the type of the `switch` expression,
 * which is checked once, before the clauses.
 */
export function checkCaseClause(self: Checker, file: FileId, expressionType: TypeId, test: ExprId): void {
  const caseType = typeOfExpr(self, file, test);
  // `isTypeEqualityComparableTo`, then in the reverse direction.
  const isNullable = typeIdIsNull(caseType) || typeIdIsUndefined(caseType);
  if (!isNullable && !isComparable(self, expressionType, caseType)) {
    checkTypeComparableTo(self, caseType, expressionType, spanOfParenthesizedExpr(self, file, test), null);
  }
}

/** `checkAccessorDeclaration`: 2378 for a getter whose end is reachable and that has no `return` statement. */
export function checkGetterReturnsAValue(self: Checker, file: FileId, f: FnId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const func = hir.fns[f];
  const holds = func.kind !== FnKind.Getter || func.body.kind === FnBodyKind.None;
  if (
    holds ||
    bound.fns[f].end === UNREACHABLE ||
    flowIdIsNone(bound.fns[f].end) ||
    hasExplicitReturn(self, file, f) ||
    hir.isAmbient(hir.node<FnId>(f, fnIdToNode))
  )
    return;
  const owner = bound.fns[f].owner;
  let start: u32;
  let end: u32;
  if (owner.kind === FnOwnerKind.Member) {
    const m = owner.value;
    start = hir.members[m].namePos;
    end = endOfMemberName(self, file, m);
  } else if (owner.kind === FnOwnerKind.Expr) {
    const parentOfExpr = bound.parentOfExpr(owner.value);
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      start = hir.props[p].pos;
      end = endOfPropName(self, file, p);
    } else {
      return;
    }
  } else {
    return;
  }
  errorAt(self, [file, start, end], 2378, []);
}

/** `NodeFlagsHasExplicitReturn`: the binder skips a `return` that it knows is unreachable. */
export function hasExplicitReturn(self: Checker, file: FileId, f: FnId): boolean {
  const bound = checkerBound(self, file);
  const range = bound.fns[f].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => bound.flowOfStmt(stmtIdFrom(all[i])) !== UNREACHABLE);
}

/** `SkipOuterExpressions` */
export function skipOuterExpressions(self: Checker, file: FileId, e: ExprId): ExprId {
  const hir = checkerHir(self, file);
  for (;;) {
    const kind = hir.exprs[e].kind;
    let exprId: ExprId;
    switch (kind.kind) {
      case ExprKindTag.As:
        exprId = kind.expr;
        break;
      case ExprKindTag.Satisfies:
        exprId = kind.expr;
        break;
      case ExprKindTag.AsConst:
        exprId = kind.value;
        break;
      case ExprKindTag.NonNull:
        exprId = kind.value;
        break;
      case ExprKindTag.Instantiation:
        exprId = kind.expr;
        break;
      default:
        return e;
    }
    e = exprId;
  }
}

function isUndefinedItself(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = checkerHir(self, file).exprs[e].kind;
  return kind.kind === ExprKindTag.Ident && kind.value === KNOWN_undefined && symbolIdIsNone(checkerBound(self, file).symbolOfExpr(e));
}

/** `checkTruthinessOfType` */
export function checkTruthinessOfType(self: Checker, file: FileId, node: ExprId, ty: TypeId): void {
  let code: u32;
  if (ty === TYPE_ID_VOID) {
    code = 1345;
  } else {
    const truthiness = syntacticTruthiness(self, file, node);
    if (truthiness === ALWAYS) code = 2872;
    else if (truthiness === NEVER) code = 2873;
    else return;
  }
  errorAt(self, spanOfParenthesizedExpr(self, file, node), code, []);
}

/**
 * `GetErrorRangeForNode` for an expression as it appears in the source: the start of an error about all of `e`. If
 * `e` is parenthesized, the error points at the parentheses.
 */
export function errorStartOf(self: Checker, file: FileId, e: ExprId): u32 {
  if (isParenthesized(checkerHir(self, file), e)) return startOf(self, file, e);
  return errorStartInsideParentheses(self, file, e);
}

/**
 * Same as `errorStartOf`, for `e` itself, ignoring enclosing parentheses. For a function expression the error
 * points at its name, or else at the name of what it's assigned to. For a class expression it points at the
 * class's own name, and for `x satisfies T` at the keyword.
 */
export function errorStartInsideParentheses(self: Checker, file: FileId, e: ExprId): u32 {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  let specialStart: u32 | null;
  switch (kind.kind) {
    case ExprKindTag.Fn: {
      const f = kind.value;
      if (hir.fns[f].kind === FnKind.Expr && atomIsSome(hir.fns[f].name)) {
        specialStart = hir.fns[f].namePos;
        break;
      }
      const f2 = kind.value;
      if (hir.fns[f2].kind === FnKind.Expr) {
        specialStart = checkerBound(self, file).getAssignedName(hir, e);
        break;
      }
      specialStart = null;
      break;
    }
    case ExprKindTag.Class: {
      const c = kind.value;
      if (atomIsSome(hir.classes[c].name)) {
        specialStart = hir.classes[c].namePos;
        break;
      }
      const c2 = kind.value;
      // Its first token. Its decorators belong to it.
      specialStart = hir.classes[c2].start;
      break;
    }
    case ExprKindTag.Satisfies: {
      const expr = kind.expr;
      // The tag's name, or else the token after the expression.
      specialStart = findOriginatingJsdocSatisfiesTag(self, file, e, kind.ty) ?? skipTriviaFrom(self, file, endOfExpr(self, file, expr));
      break;
    }
    default:
      specialStart = null;
  }
  return specialStart ?? startInsideParentheses(self, file, e);
}

/**
 * `findOriginatingJSDocSatisfiesTag` for `node`, an `x satisfies T` whose `T` is `targetType`. Returns the
 * position of the tag's name.
 */
function findOriginatingJsdocSatisfiesTag(self: Checker, file: FileId, node: ExprId, targetType: TypeNodeId): u32 | null {
  const hir = checkerHir(self, file);
  const target = hir.types[targetType].pos;
  if (!fileInIsInJsdoc(hir, target)) return null;
  let current: Node = hir.parent(hir.node<ExprId>(node, exprIdToNode));
  while (nodeIsSome(current)) {
    const host = fileInJsdocHostAt(hir, hir.start(current));
    if (host === null) {
      current = hir.parent(current);
      continue;
    }
    if (!(target >= host.comments.pos && target < host.comments.end)) {
      const first = host.firstSatisfiesTag;
      return first !== 0xffffffff ? first : null;
    }
    // The tag with that type: the last word before the type, its `{` and a leading `(`, `|` or `&`, which
    // aren't stored.
    const all = cowDeref_U8s(hir.text);
    let before = trimTriviaEnd(target <= all.length ? cut(all, 0, target) : NOTHING);
    for (;;) {
      if (!(
        before.length >= 1 &&
        (before[before.length - 1] === ch("(") ||
          before[before.length - 1] === ch("|") ||
          before[before.length - 1] === ch("&") ||
          before[before.length - 1] === ch("{"))
      ))
        break;
      const rest = cut(before, 0, before.length - 1);
      before = trimTriviaEnd(rest);
    }
    return endsWithText(before, "satisfies") ? (before.length - 9) >>> 0 : null;
  }
  return null;
}

/** `getSyntacticTruthySemantics` */
function syntacticTruthiness(self: Checker, file: FileId, e: ExprId): u8 {
  const hir = checkerHir(self, file);
  const e2 = skipOuterExpressions(self, file, e);
  const kind = hir.exprs[e2].kind;
  switch (kind.kind) {
    case ExprKindTag.Number: {
      const n = kind.value;
      if (hir.numbers[n] === 0 || hir.numbers[n] === 1) return SOMETIMES;
      // Not a fragment.
      return ALWAYS;
    }
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.BigInt:
    case ExprKindTag.Class:
    case ExprKindTag.Object:
    case ExprKindTag.Regex:
      return ALWAYS;
    case ExprKindTag.Jsx: {
      const j = kind.value;
      const list = hir.jsx;
      if (exprIdIsSome((list !== null ? list.all() : [])[j].tag)) return ALWAYS;
      break;
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Void) return NEVER;
      break;
    case ExprKindTag.Null:
      return NEVER;
    case ExprKindTag.String: {
      const text = kind.value;
      if (text === empty) return NEVER;
      return ALWAYS;
    }
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      return syntacticTruthiness(self, file, yes) | syntacticTruthiness(self, file, no);
    }
    case ExprKindTag.Ident:
      if (isUndefinedItself(self, file, e2)) return NEVER;
      break;
  }
  // `while (1)`
  return SOMETIMES;
}

/** `getSyntacticNullishnessSemantics` */
function syntacticNullishness(self: Checker, file: FileId, e: ExprId): u8 {
  const hir = checkerHir(self, file);
  const e2 = skipOuterExpressions(self, file, e);
  const kind = fileInCheckedKind(hir, e2);
  switch (kind.kind) {
    case ExprKindTag.Await:
    case ExprKindTag.Call:
    case ExprKindTag.ImportCall:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.Index:
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
    case ExprKindTag.New:
    case ExprKindTag.Dot:
    case ExprKindTag.Yield:
    case ExprKindTag.This:
    case ExprKindTag.Missing:
      return SOMETIMES;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Or || kind.op === BinOp.And) return SOMETIMES;
      if (kind.op === BinOp.Comma || kind.op === BinOp.Nullish) {
        // The right operand decides.
        return syntacticNullishness(self, file, kind.right);
      }
      break;
    case ExprKindTag.Assign:
      if (kind.op !== 255 && ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.And)) return SOMETIMES;
      if (kind.op === 255 || (kind.op !== 255 && (kind.op as BinOp) === BinOp.Nullish)) return syntacticNullishness(self, file, kind.value);
      break;
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      return syntacticNullishness(self, file, yes) | syntacticNullishness(self, file, no);
    }
    case ExprKindTag.Null:
      return ALWAYS;
    case ExprKindTag.Ident:
      if (isUndefinedItself(self, file, e2)) return ALWAYS;
      return SOMETIMES;
  }
  return NEVER;
}

/** `checkDeleteExpression` */
export function checkDeleteExpression(self: Checker, file: FileId, e: ExprId, operand: ExprId): void {
  const hir = checkerHir(self, file);
  // `createMissingNode`: a missing operand starts at the end of the previous token.
  const kind = hir.exprs[operand].kind;
  const start =
    kind.kind === ExprKindTag.Missing && !isParenthesized(checkerHir(self, file), operand)
      ? (hir.exprs[e].pos + 6) >>> 0
      : errorStartInsideParentheses(self, file, operand);
  // A missing node is empty.
  const kind2 = hir.exprs[operand].kind;
  const end =
    kind2.kind === ExprKindTag.Missing && !isParenthesized(checkerHir(self, file), operand)
      ? start
      : errorEndInsideParentheses(self, file, operand);
  const exprKind = fileInCheckedKind(hir, operand);
  let obj: u32;
  let name: u32 | null;
  if (exprKind.kind === ExprKindTag.Dot) {
    const { obj: obj2, name: name2 } = exprKind;
    obj = obj2;
    name = name2;
  } else if (exprKind.kind === ExprKindTag.Index) {
    const exprKindObj = exprKind.obj;
    // `getPropertyNameFromIndex`: the single property name that the index expression's type represents.
    const key = typeOfExpr(self, file, exprKind.index);
    obj = exprKindObj;
    name = propertyNameOfType(self, key);
  } else {
    // A missing operand is an identifier with empty text, which isn't an access expression either.
    errorAt(self, [file, start, end], 2703, []);
    return;
  }
  if (name === null) return;
  const isPrivate = atoms(self).isPrivateName(name) && fileInCheckedKind(hir, operand).kind === ExprKindTag.Dot;
  if (isPrivate) earlyErrorAt(self, [file, start, end], 18011, []);
  const object = typeOfExpr(self, file, obj);
  if (isAny(self, object)) return;
  // `checkNonNullType(getOptionalExpressionType(..))`
  const operandCheckedKind = fileInCheckedKind(hir, operand);
  const object2 =
    operandCheckedKind.kind === ExprKindTag.Dot && operandCheckedKind.chain === Chain.Start
      ? self.nonNullable(object)
      : operandCheckedKind.kind === ExprKindTag.Index && operandCheckedKind.chain === Chain.Start
        ? self.nonNullable(object)
        : self.nonNullType(object);
  // `getIndexedAccessTypeOrUndefined`: the index expression then represents any string, and no property is looked
  // up.
  if (fileInCheckedKind(hir, operand).kind === ExprKindTag.Index && isStringIndexSignatureOnly(self, object2)) return;
  // `links.resolvedSymbol`
  if (isPrivate && !isPrivateNameInReach(self, file, operand, object2, name)) return;
  const propertyOfType = getPropertyOfType(self, object2, name);
  if (propertyOfType === null) return;
  const [prop, mapper] = propertyOfType;
  if (isReadonlySymbol(self, prop)) {
    errorAt(self, [file, start, end], 2704, []);
    return;
  }
  // `checkDeleteExpressionMustBeOptional`
  const ty = typeOfProp(self, prop, mapper);
  if (!reportsNullChecks(self, file) || isAny(self, ty) || ty === TYPE_ID_UNKNOWN || typeIdIsNever(ty)) return;
  const isOptional = moduleOptions(self, file).exactOptionalPropertyTypes
    ? (prop.flags & PROP_FLAGS_OPTIONAL) !== 0
    : self.isPossiblyUndefined(ty);
  if (!isOptional) errorAt(self, [file, start, end], 2790, []);
}
