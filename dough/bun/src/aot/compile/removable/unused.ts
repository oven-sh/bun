"use on demand";
"use among threads";
import { anyFrom } from "../../../../rust/lists.ts";
import { Vec } from "../../../../rust/vec.ts";
import type { Removable } from "../removable.ts";
import { removableIsNameInitialized } from "./dead-zone.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { ParentKind } from "../../../sema/bind/index.ts";
import { DecisionKind } from "../../../sema/fold.ts";
import { isRemovedWhereNeverRun } from "../../../sema/fold/removed-by-bun-run.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  type JsxId,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  propIdFrom,
  stmtIdIsNone,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { sharedSortUnstable } from "../../../sema/util.ts";

class Simplified implements Value {
  constructor(
    readonly inPart: Inline<Pinned<Vec<ExprId>>>,
    readonly regexpLiterals: Inline<Pinned<Vec<ExprId>>>,
  ) {}

  static default(): Pinned<Simplified> {
    "use inline";
    return new Simplified(new Vec<u32>(), new Vec<u32>());
  }
}

function sortAndDedup(expressions: Pinned<Vec<ExprId>>): Vec<ExprId> {
  sharedSortUnstable<ExprId>(expressions.all(), u32Cmp);
  expressions.dedup((x, y) => x === y);
  return expressions.moved();
}

function removableIsInLoopHead(self: Pinned<Removable>, statement: StmtId): boolean {
  const parentOfStmt = self.bound.parentOfStmt(statement);
  if (parentOfStmt.kind !== ParentKind.Stmt) return false;
  const parent = parentOfStmt.value;
  const kind = self.hir.stmts[parent].kind;
  if (kind.kind === StmtKindTag.For) return kind.init === statement;
  if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.left === statement;
  return false;
}

function removableSimplifyUnusedExpressions(self: Pinned<Removable>): Pinned<Simplified> {
  const hir = self.hir;
  const decisions = self.analysis.decisions;
  const simplified = Simplified.default();
  const end = hir.stmts.length;
  for (let statement = 0; statement < end; statement++) {
    const kind = hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Expr) {
      const expression = kind.value;
      if (!self.neverRuns(statement) && !removableIsInLoopHead(self, statement)) removableSimplifyUnused(self, expression, simplified);
    }
  }
  const end2 = hir.exprs.length;
  for (let expression = 0; expression < end2; expression++) {
    const kind = hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Cond) {
      const { test, branches } = kind;
      if (!decisions.isDeadExpr(expression)) {
        const branches2 = fileInBranches(hir, branches);
        if (decisions.isDeadExpr(branches2.yes) || decisions.isDeadExpr(branches2.no)) removableSimplifyUnused(self, test, simplified);
      }
    }
  }
  return simplified;
}

function removableSkipOperandsThatNeverRun(self: Pinned<Removable>, expression: ExprId): ExprId {
  const hir = self.hir;
  let current: ExprId = fileInSkipTypeAssertions(hir, expression);
  for (;;) {
    const kind = hir.exprs[current].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    const { left, right } = kind;
    if (!self.analysis.decisions.isDeadExpr(right)) break;
    current = fileInSkipTypeAssertions(hir, left);
  }
  return current;
}

function removableFindRegexpLiteral(self: Pinned<Removable>, expression: ExprId): ExprId | null {
  "use inline";
  const value = removableSkipOperandsThatNeverRun(self, expression);
  return self.hir.exprs[value].kind.kind === ExprKindTag.Regex ? value : null;
}

function removableIsWrittenAsObject(self: Pinned<Removable>, expression: ExprId): boolean {
  const id = removableSkipOperandsThatNeverRun(self, expression);
  const kind = self.hir.exprs[id].kind;
  if (
    kind.kind === ExprKindTag.Regex ||
    kind.kind === ExprKindTag.Fn ||
    kind.kind === ExprKindTag.Array ||
    kind.kind === ExprKindTag.Object
  )
    return true;
  return false;
}

function removableSimplifyUnusedIfNothingIsLeft(self: Pinned<Removable>, expression: ExprId, simplified: Pinned<Simplified>): void {
  "use inline";
  const foundBefore = simplified.regexpLiterals.length;
  if (!removableSimplifyUnused(self, expression, simplified)) simplified.regexpLiterals.truncate(foundBefore);
}

export function removableFindRegexpLiteralsLeftOut(self: Pinned<Removable>): Vec<ExprId> {
  const hir = self.hir;
  const simplified = removableSimplifyUnusedExpressions(self);
  for (const statement of hir.stmts) {
    const kind = statement.kind;
    switch (kind.kind) {
      case StmtKindTag.If: {
        const { test, no } = kind;
        if (removableIsWrittenAsObject(self, test) && (stmtIdIsNone(no) || isRemovedWhereNeverRun(hir, no))) {
          removableSimplifyUnused(self, test, simplified);
          continue;
        }
        break;
      }
      case StmtKindTag.While: {
        const test = kind.test;
        if (exprIdIsSome(test)) {
          const literal = removableFindRegexpLiteral(self, test);
          if (literal !== null) simplified.regexpLiterals.push(literal);
          continue;
        }
        break;
      }
      case StmtKindTag.For: {
        const test = kind.test;
        if (exprIdIsSome(test)) {
          const literal = removableFindRegexpLiteral(self, test);
          if (literal !== null) simplified.regexpLiterals.push(literal);
          continue;
        }
        break;
      }
    }
  }
  for (const expression of hir.exprs) {
    const kind = expression.kind;
    if (kind.kind === ExprKindTag.Unary) {
      const { op, operand } = kind;
      switch (op) {
        case UnOp.Void:
          removableSimplifyUnusedIfNothingIsLeft(self, operand, simplified);
          continue;
        case UnOp.Not:
          if (removableIsWrittenAsObject(self, operand)) {
            removableSimplifyUnusedIfNothingIsLeft(self, operand, simplified);
            continue;
          }
          break;
        case UnOp.Typeof: {
          const literal = removableFindRegexpLiteral(self, operand);
          if (literal !== null) simplified.regexpLiterals.push(literal);
          continue;
        }
      }
    } else if (kind.kind === ExprKindTag.Binary) {
      const { op, left } = kind;
      if (op === BinOp.And) {
        const literal = removableFindRegexpLiteral(self, left);
        if (literal !== null) simplified.regexpLiterals.push(literal);
      } else if (op === BinOp.Comma) {
        const kind = hir.exprs[left].kind;
        const unused = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma ? kind.right : left;
        removableSimplifyUnused(self, unused, simplified);
      }
    }
  }
  return sortAndDedup(simplified.regexpLiterals);
}

function removableSimplifyUnused(self: Pinned<Removable>, expression: ExprId, simplified: Pinned<Simplified>): boolean {
  let isRightRemovable: boolean = true;
  for (;;) {
    const isRemovable = self.decidedExpression(expression);
    if (isRemovable !== null) return isRemovable && isRightRemovable;
    const kind = self.hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Binary) return removableSimplifyUnusedOperand(self, expression, simplified) && isRightRemovable;
    const { op, left, right } = kind;
    switch (op) {
      case BinOp.Comma:
      case BinOp.EqEqEq:
      case BinOp.NotEqEq:
        break;
      case BinOp.EqEq:
      case BinOp.NotEq:
      case BinOp.Lt:
      case BinOp.Gt:
      case BinOp.Le:
      case BinOp.Ge:
        if (!(removableIsPrimitiveWhateverItDoes(self, left) && removableIsPrimitiveWhateverItDoes(self, right))) return false;
        break;
      case BinOp.And:
      case BinOp.Or:
      case BinOp.Nullish:
        if (!removableSimplifyUnused(self, right, simplified)) return false;
        break;
      default:
        return false;
    }
    if ((op as BinOp) !== BinOp.Comma) simplified.inPart.push(expression);
    const binOp = op as BinOp;
    if (!(binOp === BinOp.And || binOp === BinOp.Or || binOp === BinOp.Nullish)) {
      const more = removableSimplifyUnused(self, right, simplified);
      isRightRemovable &&= more;
    }
    expression = left;
  }
}

function removableSimplifyUnusedOperand(self: Pinned<Removable>, expression: ExprId, simplified: Pinned<Simplified>): boolean {
  const hir = self.hir;
  const decisions = self.analysis.decisions;
  const kind = hir.exprs[expression].kind;
  let call: CallId;
  let expr: ExprId;
  arm2: {
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.This:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Fn:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.JsxText:
        return true;
      case ExprKindTag.Regex:
        simplified.regexpLiterals.push(expression);
        return true;
      case ExprKindTag.Ident:
        return self.identifier(expression);
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        return self.memberRead(expression);
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const all: Lasting<u32[]> = [branches2.yes, branches2.no];
        let sum: boolean = true;
        for (const item of all) sum = removableSimplifyUnused(self, item, simplified) && sum;
        if (!sum) return false;
        simplified.inPart.push(expression);
        return removableSimplifyUnused(self, test, simplified);
      }
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        if (op === UnOp.Void || op === UnOp.Not) return removableSimplifyUnused(self, operand, simplified);
        if (op === UnOp.Typeof) {
          const name = fileInSkipTypeAssertions(hir, operand);
          if (hir.exprs[name].kind.kind === ExprKindTag.Ident) return removableIsNameInitialized(self, name);
          const decision = decisions.decision(name);
          if (decision.kind === DecisionKind.GlobalPath && decision.value.length === 1) return false;
          simplified.inPart.push(expression);
          return removableSimplifyUnused(self, operand, simplified);
        }
        return false;
      }
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.Jsx: {
        const element = kind.value;
        return removableSimplifyUnusedElement(self, expression, element, simplified);
      }
      case ExprKindTag.Array: {
        const items = kind.value;
        const isSpread = (exprId: ExprId): boolean => {
          if (hir.exprs[exprId].kind.kind === ExprKindTag.Spread) return true;
          return false;
        };
        const range = items.range();
        const all = hir.ids;
        const [from, to] = range;
        if (anyFrom(from, to, i => isSpread(exprIdFrom(all[i])))) return false;
        simplified.inPart.push(expression);
        const itemsRange = items.range();
        const ids = hir.ids;
        const [itemsRangeFrom, itemsRangeTo] = itemsRange;
        let sum: boolean = true;
        for (let i = itemsRangeFrom; i < itemsRangeTo; i++) {
          const expression = exprIdFrom(ids[i]);
          sum = removableSimplifyUnused(self, expression, simplified) && sum;
        }
        return sum;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        const isSpread = (property: PropId): boolean => hir.props[property].kind === PropKind.Spread;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        if (anyFrom(from, end, i => isSpread(propIdFrom(i)))) {
          const inPartBefore = simplified.inPart.length;
          const fromStart = properties.start;
          const end2 = (properties.start + properties.len) >>> 0;
          let sum: boolean = true;
          for (let i = fromStart; i < end2; i++) {
            const item = propIdFrom(i);
            if (isSpread(item)) continue;
            const expression = hir.props[item].value;
            sum = removableSimplifyUnused(self, expression, simplified) && sum;
          }
          simplified.inPart.truncate(inPartBefore);
          return false;
        }
        simplified.inPart.push(expression);
        const fromStart = properties.start;
        const end2 = (properties.start + properties.len) >>> 0;
        const isComputed = (property: PropId): boolean => {
          if (hir.props[property].key.kind === PropKeyKind.Computed) return true;
          return false;
        };
        let sum: boolean = true;
        for (let i = fromStart; i < end2; i++) {
          const expression = hir.props[propIdFrom(i)].value;
          sum = removableSimplifyUnused(self, expression, simplified) && sum;
        }
        if (!sum) return false;
        const propertiesFrom = properties.start;
        const end3 = (properties.start + properties.len) >>> 0;
        return !anyFrom(propertiesFrom, end3, i => isComputed(propIdFrom(i)));
      }
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break arm2;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break arm2;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break arm2;
      case ExprKindTag.Instantiation:
        expr = kind.expr;
        break arm2;
      case ExprKindTag.As: {
        const expr = kind.expr;
        const listed = simplified.inPart.length;
        const literals = simplified.regexpLiterals.length;
        const isNothingLeft = removableSimplifyUnused(self, expr, simplified);
        if (simplified.inPart.length === listed) {
          simplified.regexpLiterals.truncate(literals);
          return false;
        }
        simplified.inPart.push(expression);
        return isNothingLeft;
      }
      default:
        return false;
    }
    const call2 = hir.calls[call];
    const isSpread = (argument: ExprId): boolean => {
      if (hir.exprs[argument].kind.kind === ExprKindTag.Spread) return true;
      return false;
    };
    if (!call2.isPure || self.options.ignoresPureAnnotations || self.analysis.importSiteOfCall(expression) !== null) return false;
    const range = call2.args.range();
    const all = hir.ids;
    const [from, to] = range;
    if (anyFrom(from, to, i => isSpread(exprIdFrom(all[i])))) return false;
    simplified.inPart.push(expression);
    const range2 = call2.args.range();
    const ids = hir.ids;
    const [pairFrom, pairTo] = range2;
    let sum: boolean = true;
    for (let i = pairFrom; i < pairTo; i++) {
      const expression = exprIdFrom(ids[i]);
      sum = removableSimplifyUnused(self, expression, simplified) && sum;
    }
    return sum;
  }
  return removableSimplifyUnused(self, expr, simplified);
}

function removableSimplifyUnusedElement(
  self: Pinned<Removable>,
  expression: ExprId,
  element: JsxId,
  simplified: Pinned<Simplified>,
): boolean {
  const hir = self.hir;
  const list = hir.jsx;
  const node = (list !== null ? list.all() : [])[element];
  const hasSpread = (attribute: PropId): boolean => hir.props[attribute].kind === PropKind.Spread;
  if (self.options.ignoresPureAnnotations || self.options.jsxHasSideEffects) return false;
  const from = node.attrs.start;
  const end = (node.attrs.start + node.attrs.len) >>> 0;
  if (anyFrom(from, end, i => hasSpread(propIdFrom(i)))) return false;
  simplified.inPart.push(expression);
  const fromStart = node.attrs.start;
  const end2 = (node.attrs.start + node.attrs.len) >>> 0;
  const all: Lasting<u32[]> = [node.tag];
  const range = node.children.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  let sum: boolean = true;
  for (const item of all) sum = removableSimplifyUnused(self, item, simplified) && sum;
  for (let i = fromStart; i < end2; i++) {
    const expression = hir.props[propIdFrom(i)].value;
    sum = removableSimplifyUnused(self, expression, simplified) && sum;
  }
  for (let i = rangeFrom; i < to; i++) {
    const expression = exprIdFrom(ids[i]);
    sum = removableSimplifyUnused(self, expression, simplified) && sum;
  }
  return sum;
}

function removableIsPrimitiveWhateverItDoes(self: Pinned<Removable>, expression: ExprId): boolean {
  const hir = self.hir;
  for (;;) {
    expression = fileInSkipTypeAssertions(hir, expression);
    if (self.literal(expression) !== null) return true;
    const kind = hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Binary) return removableIsPrimitiveOperand(self, expression);
    const { op, left, right } = kind;
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) {
      if (!removableIsPrimitiveWhateverItDoes(self, right)) return false;
      expression = left;
    } else if (op === BinOp.Comma) {
      expression = right;
    } else {
      return true;
    }
  }
}

function removableIsPrimitiveOperand(self: Pinned<Removable>, expression: ExprId): boolean {
  const hir = self.hir;
  const kind = hir.exprs[expression].kind;
  switch (kind.kind) {
    case ExprKindTag.Unary:
      return true;
    case ExprKindTag.Assign: {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      if (op === null) return false;
      if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish))
        return removableIsPrimitiveWhateverItDoes(self, target) && removableIsPrimitiveWhateverItDoes(self, value);
      return true;
    }
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      return removableIsPrimitiveWhateverItDoes(self, branches2.yes) && removableIsPrimitiveWhateverItDoes(self, branches2.no);
    }
    default:
      return false;
  }
}
