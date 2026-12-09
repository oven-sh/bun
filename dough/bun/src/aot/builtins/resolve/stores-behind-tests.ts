"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { valueOf } from "./resolver.ts";
import { type Resolver, holderOf } from "./written-members.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, canonicalId, member as aotBuiltinTableMember } from "../../../codegen/aot-builtin-table.ts";
import { KNOWN_undefined, type SemaAtom } from "../../../sema/atom.ts";
import { ParentKind, type SymbolId } from "../../../sema/bind/index.ts";
import { BindingTag } from "../../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../../../sema/fold.ts";
import { BinOp, type ExprId, ExprKindTag, type StmtId, StmtKindTag, UnOp, fileInBranches } from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { NodeDataKind } from "../../../sema/node.ts";

const enum NodeKind {
  Expr,
  Stmt,
}
type Node = { readonly kind: NodeKind.Expr; readonly value: ExprId } | { readonly kind: NodeKind.Stmt; readonly value: StmtId };

function findMemberUnder(self: Resolver, holder: ExprId, name: SemaAtom): BuiltinId | null {
  if (self.mayBeGlobalPromise(holder, name)) return BuiltinId.Promise;
  const resolvedValue = valueOf(self, holder);
  if (resolvedValue === null) return null;
  const holder2 = holderOf(resolvedValue.path.id);
  const builtinName = self.input.names.get(name);
  if (builtinName === null) return null;
  const memberLookup = aotBuiltinTableMember(holder2, builtinName);
  if (memberLookup.kind === MemberLookupKind.Found) {
    const member = memberLookup.value;
    return canonicalId(member);
  }
  return null;
}

function findVariableNamed(self: Resolver, name: ExprId): SymbolId | null {
  const { hir, bound } = self.input;
  const kind = hir.exprs[name].kind;
  const binding = bound.binding(name);
  if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
    const variable = binding.value;
    if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: name }) === null) return variable;
  }
  return null;
}

function readsMember(self: Resolver, value: ExprId, member: BuiltinId, filled: SymbolId | null): boolean {
  const hir = self.input.hir;
  let value2: ExprId = fileInSkipTypeAssertions(hir, value);
  for (;;) {
    const kind = hir.exprs[value2].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) break;
    const stored = kind.value;
    value2 = fileInSkipTypeAssertions(hir, stored);
  }
  if (hir.exprs[value2].kind.kind === ExprKindTag.Ident && filled !== null) return findVariableNamed(self, value2) === filled;
  const exact = valueOf(self, value2);
  if (exact !== null) return canonicalId(exact.path.id) === member;
  const key = fileInMemberKey(hir, value2);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const holder = kind.value;
    return findMemberUnder(self, holder, name) === member;
  }
  return member === BuiltinId.Promise && self.mayBeGlobalPromise(object, name);
}

function findVariableFilledWithMember(self: Resolver, test: ExprId, member: BuiltinId): SymbolId | null {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, test)].kind;
  if (kind.kind !== ExprKindTag.Binary) return null;
  const { op, left, right } = kind;
  const rightAlwaysRuns = !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish);
  const operands = rightAlwaysRuns ? right : null;
  const all: Lasting<(u32 | null)[]> = [left, operands];
  let found: u32 | null = null;
  for (const item of all) {
    if (item === null) continue;
    const f = (operand: ExprId): SymbolId | null => {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, operand)].kind;
      if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
      const { target, value } = kind;
      const variableNamed = findVariableNamed(self, target);
      return variableNamed !== null && readsMember(self, value, member, null) ? variableNamed : null;
    };
    const symbolId = f(item);
    if (symbolId !== null) {
      found = symbolId;
      break;
    }
  }
  return found;
}

/** Nothing in `test` may give the variable another value: no other store into it, and nothing that runs code. */
function leavesVariableFilled(self: Resolver, test: ExprId, member: BuiltinId, variable: SymbolId): boolean {
  const hir = self.input.hir;
  const leaves = (part: ExprId): boolean => leavesVariableFilled(self, part, member, variable);
  let test2: ExprId = fileInSkipTypeAssertions(hir, test);
  for (;;) {
    const kind = hir.exprs[test2].kind;
    if (!(
      kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq)
    ))
      break;
    const left = kind.left;
    if (!leaves(kind.right)) return false;
    test2 = fileInSkipTypeAssertions(hir, left);
  }
  const kind = hir.exprs[test2].kind;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return findVariableNamed(self, test2) !== null;
    case ExprKindTag.This:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) return leaves(kind.operand);
      break;
    case ExprKindTag.Assign:
      if (kind.op === 255) {
        const { target, value } = kind;
        const stored = findVariableNamed(self, target);
        if (stored !== null && stored === variable) return readsMember(self, value, member, null);
        if (stored !== null) return leaves(value);
        return false;
      }
      break;
  }
  return false;
}

function isMemberBesideWhatSaysMissing(self: Resolver, value: ExprId, with_: ExprId, member: BuiltinId, filled: SymbolId | null): boolean {
  const { hir, decisions } = self.input;
  const value2 = fileInSkipTypeAssertions(hir, value);
  const decisionsWith = decisions.constant(hir, fileInSkipTypeAssertions(hir, with_));
  const kind = hir.exprs[value2].kind;
  if (
    kind.kind === ExprKindTag.Unary &&
    kind.op === UnOp.Typeof &&
    decisionsWith.kind === FoldedValueKind.Constant &&
    decisionsWith.value.kind === ConstantKind.String
  ) {
    const operand = kind.operand;
    const text = decisionsWith.value.value;
    return text === KNOWN_undefined && readsMember(self, operand, member, filled);
  }
  if (
    decisionsWith.kind === FoldedValueKind.Constant &&
    (decisionsWith.value.kind === ConstantKind.Undefined || decisionsWith.value.kind === ConstantKind.Null)
  )
    return readsMember(self, value2, member, filled);
  return false;
}

function findAnswerWhereMemberIsThere(self: Resolver, test: ExprId, member: BuiltinId, filled: SymbolId | null): boolean | null {
  const hir = self.input.hir;
  // A row of tests nests to the left, as deep as it is long.
  const row = pinned(new Vec<[BinOp, u32, u32]>(96));
  let first: ExprId = fileInSkipTypeAssertions(hir, test);
  for (;;) {
    const kind = hir.exprs[first].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or))) break;
    const op = kind.op;
    const left = kind.left;
    row.push([op, left, kind.right]);
    first = fileInSkipTypeAssertions(hir, left);
  }
  const answerBehind = (left: ExprId, right: ExprId): boolean | null => {
    const variable = findVariableFilledWithMember(self, left, member) ?? filled;
    const filled2 = variable !== null && leavesVariableFilled(self, left, member, variable) ? variable : null;
    return findAnswerWhereMemberIsThere(self, right, member, filled2);
  };
  let answer: boolean | null = findAnswerOfSingleTest(self, first, member, filled);
  while (row.length > 0) {
    const [op, left, right] = row.pop();
    const behind = answerBehind(left, right);
    const settles = op === BinOp.Or;
    const it = answer;
    answer =
      it !== null && it === settles
        ? settles
        : behind !== null && behind === settles
          ? settles
          : it !== null && behind !== null
            ? !settles
            : null;
  }
  return answer;
}

function findAnswerOfSingleTest(self: Resolver, test: ExprId, member: BuiltinId, filled: SymbolId | null): boolean | null {
  const { hir, decisions } = self.input;
  if (readsMember(self, test, member, filled)) return true;
  const kind = hir.exprs[test].kind;
  switch (kind.kind) {
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not) {
        const answerWhereMemberIsThere = findAnswerWhereMemberIsThere(self, kind.operand, member, filled);
        return answerWhereMemberIsThere !== null ? !answerWhereMemberIsThere : null;
      }
      break;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.EqEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEq || kind.op === BinOp.NotEqEq) {
        const op = kind.op;
        const { left, right } = kind;
        const saysMissing =
          isMemberBesideWhatSaysMissing(self, left, right, member, filled) ||
          isMemberBesideWhatSaysMissing(self, right, left, member, filled);
        return saysMissing ? op === BinOp.NotEq || op === BinOp.NotEqEq : null;
      }
      if (kind.op === BinOp.In) {
        const { left, right } = kind;
        const constant = decisions.constant(hir, fileInSkipTypeAssertions(hir, left));
        if (
          (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
          (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
        ) {
          const name = getValueOfConstant(getValueOfFoldedValue(constant));
          const memberUnder = findMemberUnder(self, right, name);
          if (memberUnder === null) return null;
          return memberUnder === member ? true : null;
        }
        return null;
      }
      break;
  }
  return null;
}

export function isBehindTestThatFindsMemberMissing(self: Resolver, write: ExprId, member: BuiltinId): boolean {
  const { hir, bound } = self.input;
  let node: Node = { kind: NodeKind.Expr, value: write };
  for (;;) {
    const parent = node.kind === NodeKind.Expr ? bound.parentOfExpr(node.value) : bound.parentOfStmt(node.value);
    let passedOverBy: [ExprId, boolean] | null;
    if (parent.kind === ParentKind.Expr && node.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const child = node.value;
      const kind = hir.exprs[parent2].kind;
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          const test = kind.test;
          if (child === fileInBranches(hir, kind.branches).yes) {
            passedOverBy = [test, false];
            break;
          }
          const test2 = kind.test;
          if (child === fileInBranches(hir, kind.branches).no) {
            passedOverBy = [test2, true];
            break;
          }
          passedOverBy = null;
          break;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
            const left = kind.left;
            if (child === kind.right) {
              passedOverBy = [left, true];
              break;
            }
          }
          if (kind.op === BinOp.And) {
            const left = kind.left;
            if (child === kind.right) {
              passedOverBy = [left, false];
              break;
            }
          }
          passedOverBy = null;
          break;
        default:
          passedOverBy = null;
      }
    } else if (parent.kind === ParentKind.Stmt && node.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const child = node.value;
      const kind = hir.stmts[parent2].kind;
      if (kind.kind === StmtKindTag.If && child === kind.yes) passedOverBy = [kind.test, false];
      else if (kind.kind === StmtKindTag.If && child === kind.no) passedOverBy = [kind.test, true];
      else passedOverBy = null;
    } else {
      passedOverBy = null;
    }
    if (passedOverBy !== null) {
      const [test, answer] = passedOverBy;
      if (findAnswerWhereMemberIsThere(self, test, member, null) === answer) return true;
    }
    let node4: Node;
    if (parent.kind === ParentKind.Expr) {
      const parent2 = parent.value;
      node4 = { kind: NodeKind.Expr, value: parent2 };
    } else if (parent.kind === ParentKind.Stmt) {
      const parent2 = parent.value;
      node4 = { kind: NodeKind.Stmt, value: parent2 };
    } else {
      return false;
    }
    node = node4 as Node;
  }
}
