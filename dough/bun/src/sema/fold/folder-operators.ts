"use on demand";
"use among threads";
import { Vec, pinned, reversePart, roomy } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { KNOWN_RegExp, KNOWN_function, KNOWN_object, KNOWN_symbol, type SemaAtom } from "../atom.ts";
import { BindingTag, CommonJsVariable } from "../bind/runtime.ts";
import { type Constant, ConstantKind, DecisionKind, literalConstant } from "../fold.ts";
import { noteArrayLiteral, noteObjectLiteral } from "./data-literals.ts";
import { type EvaluateValue, ValueKind, valueFrom } from "./evaluate.ts";
import {
  Effects,
  FOLDED_UNKNOWN,
  Folded,
  condition,
  conditionsGet,
  conditionsInsert,
  copyCondition,
  decide,
  effectsCmp,
  folderFolded,
  parentExpr,
} from "./folder.ts";
import { foldCall, foldConstruction, foldImportCall } from "./folder-calls.ts";
import { copyLoaderValue, findTypeOfLoaderValue, foldThis } from "./folder-commonjs.ts";
import { noteReadOfOwnObject, typeOfOwnObject } from "./folder-fields.ts";
import {
  findMainModuleEquality,
  findRuntimeValueKind,
  foldIdent,
  foldImportMeta,
  foldMember,
  foldShortCircuit,
  hasMemberInEveryRun,
} from "./folder-names.ts";
import { RuntimeValueKind } from "./inputs.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { isRemovedIfUnusedByBunRun, removesUnusedValue } from "./removed-by-bun-run.ts";
import { notePathWrittenFromOwnDirectory } from "./string-affixes.ts";
import {
  BinOp,
  type Branches,
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type IdList,
  UnOp,
  atomFrom,
  exprIdFrom,
  fileInBranches,
  fileInCopiedFactoryOf,
  fileInIsEvaluatedFunction,
  fileInTemplateTexts,
} from "../hir.ts";
import { fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../hir/expr-flags.ts";
import { isFreeCommonJs } from "../import-sites/call-sites.ts";
import { positionSetContains, positionSetInsert } from "../util.ts";

const enum LogicalOperator {
  And,
  Or,
  Nullish,
}

export function foldExpr(self: Pinned<Folder>, e: ExprId): Folded {
  const hir = self.hir;
  const kind = hir.exprs[e].kind;
  let obj: ExprId;
  let chain: Chain;
  switch (kind.kind) {
    case ExprKindTag.Unary: {
      const op = kind.op;
      const folded = foldUnary(self, op, kind.operand);
      if (op === UnOp.Typeof && folded.value.kind === ValueKind.Unknown) conditionsInsert(self.conditions, e, true);
      return folded;
    }
    case ExprKindTag.Binary: {
      const { op, left, right } = kind;
      if (self.bound.mayNameOwnPath()) {
        const kind = hir.exprs[right].kind;
        if (op === BinOp.Add && kind.kind === ExprKindTag.String) {
          const end = kind.value;
          notePathWrittenFromOwnDirectory(self, e, end);
        }
      }
      return foldBinary(self, e, op, left, right);
    }
    case ExprKindTag.Cond:
      return foldConditional(self, e, kind.test, fileInBranches(hir, kind.branches));
    case ExprKindTag.Template: {
      const exprs = kind.exprs;
      if (self.bound.mayNameOwnPath()) {
        const range = fileInTemplateTexts(hir, exprs).range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        if (rangeFrom < to) {
          const end = atomFrom(ids[to - 1 - 0]);
          notePathWrittenFromOwnDirectory(self, e, end);
        }
      }
      return foldTemplate(self, e, exprs);
    }
    case ExprKindTag.As:
      return foldCast(self, e, kind.expr);
    case ExprKindTag.Satisfies:
      return foldCast(self, e, kind.expr);
    case ExprKindTag.AsConst: {
      const expr = kind.value;
      return foldCast(self, e, expr);
    }
    case ExprKindTag.NonNull: {
      const expr = kind.value;
      return foldCast(self, e, expr);
    }
    case ExprKindTag.Instantiation:
      return foldCast(self, e, kind.expr);
    case ExprKindTag.Ident: {
      const name = kind.value;
      const folded = foldIdent(self, e, name);
      if (folded.value.kind === ValueKind.Unknown) noteReadOfOwnObject(self, e);
      return folded;
    }
    case ExprKindTag.Dot: {
      const { obj: obj2, chain: chain2 } = kind;
      obj = obj2;
      chain = chain2;
      break;
    }
    case ExprKindTag.Index: {
      const { obj: obj2, chain: chain2 } = kind;
      obj = obj2;
      chain = chain2;
      break;
    }
    case ExprKindTag.ImportMeta:
      return foldImportMeta(self, e);
    case ExprKindTag.This:
      return foldThis(self, e);
    case ExprKindTag.Call: {
      const call = kind.value;
      if (self.bound.mayNameOwnPath()) {
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        if (rangeFrom < to) {
          const last = exprIdFrom(ids[to - 1 - 0]);
          const kind = hir.exprs[last].kind;
          if (kind.kind === ExprKindTag.String) {
            const end = kind.value;
            notePathWrittenFromOwnDirectory(self, e, end);
          }
        }
      }
      return foldCall(self, e, hir.calls[call]);
    }
    case ExprKindTag.ImportCall:
      return foldImportCall(self, kind.args);
    case ExprKindTag.New: {
      const call = kind.value;
      return foldConstruction(self, e, hir.calls[call]);
    }
    case ExprKindTag.Array:
      noteArrayLiteral(self, e, kind.value);
      conditionsInsert(self.conditions, e, true);
      return FOLDED_UNKNOWN;
    case ExprKindTag.Object: {
      const props = kind.value;
      noteObjectLiteral(self, e, props);
      conditionsInsert(self.conditions, e, true);
      return FOLDED_UNKNOWN;
    }
    case ExprKindTag.Regex:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
      conditionsInsert(self.conditions, e, true);
      return FOLDED_UNKNOWN;
    default: {
      const constant = literalConstant(hir, kind);
      return constant !== null ? Folded.constant(constant) : FOLDED_UNKNOWN;
    }
  }
  const shortCircuited = chain === Chain.No ? null : foldShortCircuit(self, e, obj, chain);
  if (shortCircuited !== null) return shortCircuited;
  const folded = foldMember(self, e, chain);
  if (chain === Chain.No && folded.value.kind === ValueKind.Unknown) noteReadOfOwnObject(self, e);
  return folded;
}

export function collectAddends(self: Pinned<Folder>, outermost: ExprId): Vec<ExprId> {
  const addends = pinned(new Vec<u32>());
  let leftmost: ExprId = outermost;
  for (;;) {
    const kind = self.hir.exprs[leftmost].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
    const left = kind.left;
    addends.push(kind.right);
    leftmost = left;
  }
  addends.push(leftmost);
  reversePart(addends.room, 0, addends.length);
  return addends.moved();
}

function foldUnary(self: Pinned<Folder>, op: UnOp, operand: ExprId): Folded {
  if (op === UnOp.Typeof && isFreeCommonJs(self.hir, self.bound, operand, CommonJsVariable.Require)) {
    return Folded.constant({ kind: ConstantKind.String, value: KNOWN_function });
  }
  if (op === UnOp.Typeof) {
    const typeName = findTypeOfLoaderValue(self, operand);
    if (typeName !== null) return Folded.constant({ kind: ConstantKind.String, value: typeName });
  }
  if (op === UnOp.Typeof) {
    const typeName = typeOfOwnObject(self, operand);
    if (typeName !== null) return Folded.constant({ kind: ConstantKind.String, value: typeName });
  }
  if (op === UnOp.Typeof) {
    const kind = findRuntimeValueKind(self, operand);
    if (kind !== null) {
      let atom: SemaAtom;
      switch (kind) {
        case RuntimeValueKind.Function:
          atom = KNOWN_function;
          break;
        case RuntimeValueKind.Object:
          atom = KNOWN_object;
          break;
        default:
          atom = KNOWN_symbol;
          break;
      }
      const typeName: Constant = { kind: ConstantKind.String, value: atom };
      return Folded.new(valueFrom(typeName), folderFolded(self, operand).effects);
    }
  }
  const kind = self.hir.exprs[operand].kind;
  const typeOfLiteral: SemaAtom | null =
    kind.kind === ExprKindTag.Fn && !fileInIsEvaluatedFunction(self.hir, kind.value)
      ? KNOWN_function
      : kind.kind === ExprKindTag.Regex
        ? KNOWN_object
        : null;
  if (op === UnOp.Typeof && typeOfLiteral !== null) {
    const typeName2 = valueFrom({ kind: ConstantKind.String, value: typeOfLiteral });
    return Folded.new(typeName2, Effects.None);
  }
  const effects =
    op === UnOp.Not
      ? self.effectsWhereUnused(
          operand,
          (folder: Pinned<Folder>): boolean => folder.tellsConditionWithoutEffects(operand) || isRemovedIfUnusedByBunRun(folder, operand),
        )
      : op === UnOp.Void
        ? self.effectsWhereUnused(operand, (folder: Pinned<Folder>): boolean => isRemovedIfUnusedByBunRun(folder, operand))
        : folderFolded(self, operand).effects;
  if (op === UnOp.Not) {
    const isTruthy = conditionsGet(self.conditions, operand);
    if (isTruthy !== null) return Folded.new(valueFrom({ kind: ConstantKind.Boolean, value: !isTruthy }), effects);
  }
  return Folded.new(self.evaluator.unary(op, folderFolded(self, operand).value), effects);
}

function foldBinary(self: Pinned<Folder>, e: ExprId, op: BinOp, left: ExprId, right: ExprId): Folded {
  switch (op) {
    case BinOp.Add: {
      const sum = foldAddition(self, e);
      const value = sum.value;
      const text = self.findTextJoinedWithNothing(left, right);
      if (value.kind === ValueKind.Unknown && text !== null) {
        copyCondition(self, e, text);
        self.markFoldedUnderMinifySyntaxAlone(e);
      }
      const operands: [[ExprId, ExprId], [ExprId, ExprId]] = [
        [left, right],
        [right, left],
      ];
      let holds = sum.value.kind === ValueKind.Unknown;
      if (holds) {
        const all: Lasting<[u32, u32][]> = [operands[0], operands[1]];
        holds = all.some(([text, constructor_]) => {
          return self.hir.exprs[text].kind.kind === ExprKindTag.String && self.findTextWrittenForConstructor(constructor_) !== null;
        });
      }
      if (holds) {
        conditionsInsert(self.conditions, e, true);
        self.markFoldedUnderMinifySyntaxAlone(e);
      }
      return sum;
    }
    case BinOp.And:
    case BinOp.Or:
    case BinOp.Nullish: {
      self.noteNullishLogicalResult(e, op, left, right);
      const operator = op === BinOp.And ? LogicalOperator.And : op === BinOp.Or ? LogicalOperator.Or : LogicalOperator.Nullish;
      // A copy of a factory is called.
      return foldLogical(self, e, operator, left, right);
    }
    case BinOp.Comma: {
      if (fileInCopiedFactoryOf(self.hir, e) !== null) return folderFolded(self, right);
      copyCondition(self, e, right);
      const right2 = folderFolded(self, right);
      const effectsOfLeft = self.effectsWhereUnused(left, (folder: Pinned<Folder>): boolean => {
        return right2.value.kind === ValueKind.Known && folder.minifiesSyntax() && removesUnusedValue(folder, left);
      });
      const folderEffects = right2.effects;
      return Folded.new(right2.value, effectsCmp(folderEffects, effectsOfLeft) < 0 ? folderEffects : effectsOfLeft);
    }
    case BinOp.EqEq:
    case BinOp.EqEqEq: {
      const isEqual = findMainModuleEquality(self, e);
      if (isEqual !== null) return decideMainModuleEquality(self, e, isEqual);
      return foldEquality(self, op, left, right, true);
    }
    case BinOp.NotEq:
    case BinOp.NotEqEq: {
      const isEqual = findMainModuleEquality(self, e);
      if (isEqual !== null) return decideMainModuleEquality(self, e, !isEqual);
      return foldEquality(self, op, left, right, false);
    }
    case BinOp.In:
      return foldMembership(self, left, right);
    case BinOp.Pow: {
      const power = foldOperands(self, op, left, right);
      const value = power.value;
      const isTruthy = self.evaluator.isPowerTruthy(folderFolded(self, left).value, folderFolded(self, right).value);
      if (value.kind === ValueKind.Unknown && isTruthy !== null) conditionsInsert(self.conditions, e, isTruthy);
      return power;
    }
    default:
      return foldOperands(self, op, left, right);
  }
}

function decideMainModuleEquality(self: Pinned<Folder>, e: ExprId, answer: boolean): Folded {
  self.markFoldedByBuildAlone(e);
  return decide(self, e, { kind: DecisionKind.Constant, value: { kind: ConstantKind.Boolean, value: answer } });
}

function foldMembership(self: Pinned<Folder>, name: ExprId, object: ExprId): Folded {
  const nameFolded = folderFolded(self, name);
  const value = nameFolded.value;
  const effects = nameFolded.effects;
  if (value.kind === ValueKind.Known) {
    const name = value.value;
    const constant = self.evaluator.toConstant(name);
    if (constant.kind === ConstantKind.String) {
      const name = constant.value;
      if (hasMemberInEveryRun(self, object, name)) {
        const effects2 = effectsCmp(Effects.MemberRead, effects) < 0 ? Effects.MemberRead : effects;
        return Folded.new(valueFrom({ kind: ConstantKind.Boolean, value: true }), effects2);
      }
    }
  }
  return foldOperands(self, BinOp.In, name, object);
}

function foldOperands(self: Pinned<Folder>, op: BinOp, left: ExprId, right: ExprId): Folded {
  const left2 = folderFolded(self, left);
  const right2 = folderFolded(self, right);
  const value = self.evaluator.binary(op, left2.value, right2.value);
  const other = left2.effects;
  const folderEffects = right2.effects;
  return Folded.new(value, effectsCmp(folderEffects, other) < 0 ? folderEffects : other);
}

function foldEquality(self: Pinned<Folder>, op: BinOp, left: ExprId, right: ExprId, answerWhenEqual: boolean): Folded {
  const nullish = isNullish(self, left);
  const rightIsNullish = isNullish(self, right);
  const isOnlyOneNullish =
    (nullish !== null && nullish && rightIsNullish !== null && !rightIsNullish) ||
    (nullish !== null && !nullish && rightIsNullish !== null && rightIsNullish);
  if (!isOnlyOneNullish) return foldOperands(self, op, left, right);
  const other = folderFolded(self, left).effects;
  const folderEffects = folderFolded(self, right).effects;
  const effects = effectsCmp(folderEffects, other) < 0 ? folderEffects : other;
  return Folded.new(valueFrom({ kind: ConstantKind.Boolean, value: !answerWhenEqual }), effects);
}

export function isNullish(self: Pinned<Folder>, e: ExprId): boolean | null {
  const value = folderFolded(self, e).value;
  if (value.kind === ValueKind.Known) {
    const value2 = value.value;
    return self.evaluator.isNullish(value2);
  }
  const x = conditionsGet(self.conditions, e);
  return x !== null && x ? false : null;
}

function foldLogical(self: Pinned<Folder>, e: ExprId, op: LogicalOperator, left: ExprId, right: ExprId): Folded {
  let isDecidedByLeft: boolean | null;
  switch (op) {
    case LogicalOperator.And: {
      const leftCondition = condition(self, left);
      isDecidedByLeft = leftCondition !== null ? !leftCondition : null;
      break;
    }
    case LogicalOperator.Or:
      isDecidedByLeft = condition(self, left);
      break;
    default: {
      const nullish = isNullish(self, left) ?? self.isNullishInBunRun(left);
      isDecidedByLeft = nullish !== null ? !nullish : null;
      break;
    }
  }
  if (isDecidedByLeft !== null && isDecidedByLeft) {
    const isExcludedByBunRun = (folder: Pinned<Folder>): boolean => {
      if (op === LogicalOperator.And || op === LogicalOperator.Or) return folder.isTruthyInBunRun(left) !== null;
      return folder.isNullishInBunRun(left) !== null;
    };
    if (isExcludedByBunRun(self)) positionSetInsert(self.standsAloneInBunRun, left);
    self.excludeOperand(right, isExcludedByBunRun);
    copyCondition(self, e, left);
    return folderFolded(self, left);
  }
  if (isDecidedByLeft !== null && !isDecidedByLeft) {
    self.goesOnToTheRight.push(e);
    const isLeftOutByBunRun =
      op === LogicalOperator.And || op === LogicalOperator.Or
        ? self.isTruthyInBunRun(left) !== null && self.tellsConditionWithoutEffects(left)
        : self.isNullishInBunRun(left) === true && self.isLiteralToBunRun(left);
    if (isLeftOutByBunRun) positionSetInsert(self.standsAloneInBunRun, right);
    copyCondition(self, e, right);
    const effectsOfLeft = self.effectsWhereUnused(left, (folder): boolean => {
      if (op === LogicalOperator.And || op === LogicalOperator.Or) return folder.tellsConditionWithoutEffects(left);
      return false;
    });
    const right2 = folderFolded(self, right);
    const folderEffects = right2.effects;
    return Folded.new(right2.value, effectsCmp(folderEffects, effectsOfLeft) < 0 ? folderEffects : effectsOfLeft);
  }
  let conditionWhereLeftIsResult: boolean | null;
  switch (op) {
    case LogicalOperator.And:
      conditionWhereLeftIsResult = false;
      break;
    case LogicalOperator.Or:
      conditionWhereLeftIsResult = true;
      break;
    default:
      conditionWhereLeftIsResult = null;
      break;
  }
  if (conditionWhereLeftIsResult !== null && condition(self, right) === conditionWhereLeftIsResult)
    conditionsInsert(self.conditions, e, conditionWhereLeftIsResult);
  return FOLDED_UNKNOWN;
}

function isLeftAddend(self: Pinned<Folder>, e: ExprId): boolean {
  const expr = parentExpr(self, e);
  const parent = expr !== null ? self.hir.exprs[expr].kind : null;
  if (parent !== null && parent.kind === ExprKindTag.Binary && parent.op === BinOp.Add && parent.left === e) return true;
  return false;
}

function foldAddition(self: Pinned<Folder>, outermost: ExprId): Folded {
  if (isLeftAddend(self, outermost)) return FOLDED_UNKNOWN;
  const addends = pinned(collectAddends(self, outermost));
  const all = addends.all();
  let firstText: usize | null = null;
  let count = 0;
  for (const item of all) {
    const value = folderFolded(self, item).value;
    if (value.kind === ValueKind.Known && self.evaluator.isString(value.value)) {
      firstText = count;
      break;
    }
    count++;
  }
  const addendsAll = addends.all();
  let best: Effects | null = null;
  let top: Effects | null = null;
  for (let i = 0; i < addendsAll.length; i++) {
    const addend = addendsAll[i];
    const standsBesideText = firstText !== null && (firstText < i || firstText === 1);
    const text = standsBesideText ? self.findTextOfPattern(addend) : undefined;
    const folderEffects = (text !== undefined && text !== null ? Folded.new(text, Effects.None) : folderFolded(self, addend)).effects;
    if (top === null || effectsCmp(folderEffects, top) < 0) {
      best = folderEffects;
      top = folderEffects;
    }
  }
  const isPattern = isPatternOfRegExp(self, outermost);
  let sum: EvaluateValue;
  if (isPattern) {
    const maxBytes = self.evaluator.maxPatternBytes;
    const vec = pinned(new Vec<EvaluateValue>());
    vec.reserve(addendsAll.length);
    for (let i = 0; i < addendsAll.length; i++) {
      const addend = addendsAll[i];
      const standsBesideText = firstText !== null && (firstText < i || firstText === 1);
      const text = standsBesideText ? self.findTextOfPattern(addend) : undefined;
      vec.push((text !== undefined && text !== null ? Folded.new(text, Effects.None) : folderFolded(self, addend)).value);
    }
    sum = self.evaluator.addAllWithin(maxBytes, vec.all());
  } else {
    const vec = pinned(new Vec<EvaluateValue>());
    vec.reserve(addendsAll.length);
    for (let i = 0; i < addendsAll.length; i++) {
      const addend = addendsAll[i];
      const standsBesideText = firstText !== null && (firstText < i || firstText === 1);
      const text = standsBesideText ? self.findTextOfPattern(addend) : undefined;
      vec.push((text !== undefined && text !== null ? Folded.new(text, Effects.None) : folderFolded(self, addend)).value);
    }
    sum = self.evaluator.addAllWithin(self.evaluator.maxStringBytes, vec.all());
  }
  return Folded.new(sum, best ?? Effects.Unknown);
}

function isPatternOfRegExp(self: Pinned<Folder>, text: ExprId): boolean {
  const hir = self.hir;
  let argument: ExprId = text;
  let parent: ExprId | null = parentExpr(self, argument);
  for (;;) {
    if (!(parent !== null && fileInTypeAssertionOperand(hir, parent) === argument)) break;
    argument = parent;
    parent = parentExpr(self, parent);
  }
  const exprKind: ExprKind | null = parent !== null ? hir.exprs[parent].kind : null;
  if (!(exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.New))) return false;
  const call = exprKind.value;
  const call2 = hir.calls[call];
  const callee = fileInSkipTypeAssertions(hir, call2.callee);
  const range = call2.args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (!(rangeFrom < to && exprIdFrom(ids[rangeFrom]) === argument)) return false;
  const kind = hir.exprs[callee].kind;
  if (!(kind.kind === ExprKindTag.Ident && kind.value === KNOWN_RegExp)) return false;
  const staticBinding = self.bound.staticBinding(callee);
  return staticBinding !== null && staticBinding.kind === BindingTag.Free;
}

function foldConditional(self: Pinned<Folder>, e: ExprId, test: ExprId, branches: Branches): Folded {
  const isTrue = condition(self, test);
  if (isTrue === null) return FOLDED_UNKNOWN;
  const { yes, no } = branches;
  let selected: u32;
  let excluded: u32;
  if (isTrue) {
    selected = yes;
    excluded = no;
  } else {
    selected = no;
    excluded = yes;
  }
  self.excludeOperand(excluded, (folder: Pinned<Folder>): boolean => folder.isTestTruthyInBunRun(test) !== null);
  if (self.isTestTruthyInBunRun(test) !== null && self.leavesOutKnownTest(test)) positionSetInsert(self.standsAloneInBunRun, selected);
  copyCondition(self, e, selected);
  const effectsOfTest = self.effectsWhereUnused(test, (folder: Pinned<Folder>): boolean => folder.leavesOutKnownTest(test));
  const selected2 = folderFolded(self, selected);
  const folderEffects = selected2.effects;
  return Folded.new(selected2.value, effectsCmp(folderEffects, effectsOfTest) < 0 ? folderEffects : effectsOfTest);
}

function foldTemplate(self: Pinned<Folder>, e: ExprId, exprs: IdList<ExprId>): Folded {
  const hir = self.hir;
  const values = pinned(roomy<EvaluateValue>(exprs.len));
  let effects = Effects.None;
  const range = exprs.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const substitution = exprIdFrom(all[i]);
    const substitution2 = folderFolded(self, substitution);
    if (substitution2.value.kind === ValueKind.Unknown) return FOLDED_UNKNOWN;
    values.push(substitution2.value);
    const folderEffects = substitution2.effects;
    effects = effectsCmp(folderEffects, effects) < 0 ? folderEffects : effects;
  }
  const range2 = fileInTemplateTexts(hir, exprs).range();
  const ids = hir.ids;
  const [from2, to2] = range2;
  const texts = pinned(new Vec<u32>());
  texts.reserve(Math.max(to2 - from2, 0));
  for (let i = from2; i < to2; i++) texts.push(atomFrom(ids[i]));
  const isPattern = isPatternOfRegExp(self, e);
  const joined = isPattern
    ? self.evaluator.concatenateWithin(self.evaluator.maxPatternBytes, texts.all(), values.all())
    : self.evaluator.concatenate(texts.all(), values.all());
  return Folded.new(joined, effects);
}

function foldCast(self: Pinned<Folder>, e: ExprId, operand: ExprId): Folded {
  const state = self.pathStates.lookUp(operand);
  if (state !== undefined) {
    self.pathStates.insert(e, state);
  }
  copyCondition(self, e, operand);
  const folded = folderFolded(self, operand);
  const isTypeTest = !self.hir.isJs && self.hir.exprs[e].kind.kind === ExprKindTag.As;
  if (isTypeTest) {
    const other = folded.effects;
    return Folded.new(folded.value, effectsCmp(Effects.TypeTest, other) < 0 ? Effects.TypeTest : other);
  }
  copyLoaderValue(self, e, operand);
  if (positionSetContains(self.dataLiterals, operand)) positionSetInsert(self.dataLiterals, e);
  return folded;
}
