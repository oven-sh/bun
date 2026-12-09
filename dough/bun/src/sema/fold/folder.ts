"use on demand";
"use among threads";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, filled, isSameList, mappedList, pinned, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { int, u64 } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { OfU32AndBoolean } from "../../common/manuals.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import type { Interner } from "../atom.ts";
import { type BoundInInArena, ParentKind } from "../bind/index.ts";
import { ConstLocalPrefixes } from "../check/aot/const-inlining.ts";
import type { FileInputs } from "../file-analysis.ts";
import {
  type Constant,
  type Decision,
  DecisionKind,
  Decisions,
  type FoldError,
  FoldResult,
  FoldedConstant,
  type FoldedValue,
  FoldedValueKind,
  type MadeByCall,
  decisionOfData,
  literalConstant,
  nodeBitsFreeze,
  nodeBitsOfAscending,
  sliceIn,
} from "../fold.ts";
import { type TreeNode, equalsTreeNode } from "./children.ts";
import { findDeadRoots, markNodesBelow } from "./dead-code.ts";
import type { FoldInputs } from "./define-trie.ts";
import { type EvaluateValue, Evaluator, ValueKind, valueFrom, valueIsFiniteNumber, valueIsNan, valueIsNumber } from "./evaluate.ts";
import { findFeatureImport } from "./feature-flags.ts";
import { isTruthyWithoutEffects } from "./folder-commonjs.ts";
import { EnumMembers, collectConstantsUnderMinifySyntax, foldEnums, isEnumMemberWrittenInPlace } from "./folder-enums.ts";
import { OwnObjects } from "./folder-fields.ts";
import { ImportedNames } from "./folder-imports.ts";
import { mayReadMainOfImportMeta } from "./folder-names.ts";
import { foldExpr } from "./folder-operators.ts";
import { ListHolders } from "./known-sets.ts";
import { type ExcludedOperand, Folder } from "./known-to-bun-run.ts";
import { type ExprId, ExprKindTag, OfExprId, exprIdCmp, exprIdSome } from "../hir.ts";
import { type HostValue, HostValueKind } from "../hir-from-data.ts";
import type { ImportSpecifier } from "../import-sites.ts";
import { mainModuleOperand } from "../module-format/main-module.ts";
import type { FileInInArena } from "../node.ts";
import {
  BitsOfWord,
  newPositionSet,
  positionSetContains,
  positionSetInsert,
  sharedSortUnstable,
  sharedSortUnstableByKey,
} from "../util.ts";

export function effectsCmp(self: Effects, other: Effects): int {
  return orderOf(self, other);
}

export const enum Effects {
  Unknown,
  LeftOutUnderMinifySyntax,
  LeftOutByBunRun,
  TypeTest,
  DeadZoneCheck,
  MemberRead,
  None,
}

export class Folded implements Value {
  constructor(
    readonly value: EvaluateValue,
    readonly effects: Effects,
  ) {}

  static new(value: EvaluateValue, effects: Effects): Folded {
    return new Folded(value, effects);
  }

  static constant(constant: Constant): Folded {
    return Folded.new(valueFrom(constant), Effects.None);
  }
}

export const FOLDED_UNKNOWN: Folded = Folded.new({ kind: ValueKind.Unknown }, Effects.Unknown);

export class MarkedNodes implements Value {
  constructor(
    readonly exprs: Pinned<Vec<u64>>,
    readonly stmts: Pinned<Vec<u64>>,
    readonly functions: Pinned<Vec<u64>>,
  ) {}
}

function newConditions(len: usize): Vec<boolean | null> {
  return vecOf<boolean | null>(filled(len, null));
}

export function conditionsGet(self: Pinned<Vec<boolean | null>>, e: ExprId): boolean | null {
  "use inline";
  if (e >= self.length) return null;
  return self.room[e];
}

export function conditionsInsert(self: Pinned<Vec<boolean | null>>, e: ExprId, isTruthy: boolean): void {
  self.room[e] = isTruthy;
}

export function run(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): FoldResult {
  const errors = pinned(new Vec<FoldError>());
  const overLimitCount: Gc<Ref<u32>> = new Ref<u32>(0);
  const folder = pinned(
    new Folder(
      hir,
      bound,
      inputs,
      file,
      atoms,
      new Evaluator(
        atoms,
        inputs.maxStringBytes,
        /* maxPatternBytes */ inputs.maxStringBytes,
        new ToRef<u32>(overLimitCount),
        /* scratchStrings */ null,
      ).withMaxPatternBytes(inputs.maxPatternBytes),
      /* featureSymbol */ findFeatureImport(hir, bound, errors),
      /* loaderNames */ null,
      /* thisOfFile */ null,
      /* runOrder */ null,
      /* constantPrefixes */ ConstLocalPrefixes.default(),
      /* unusedValuesAskedOfBuild */ HashMap.default2(OfU32AndBoolean),
      /* writtenInPlace */ HashMap.default2(OfExprId),
      /* processImports */ null,
      /* exportedVariables */ null,
      /* namesOfUndefined */ null,
      /* initializersOfStableBindings */ vecOf<u32 | null | undefined>(filled<u32 | null | undefined>(bound.symbols.len(), undefined)),
      ListHolders.default(),
      OwnObjects.default(),
      ImportedNames.default(),
      EnumMembers.none(),
      /* asksForMainModule */ false,
      /* values */ vecOf<EvaluateValue>(filled<EvaluateValue>(hir.exprs.length, { kind: ValueKind.Unknown })),
      vecOf(filled(hir.exprs.length, Effects.Unknown)),
      /* pathStates */ HashMap.default2(OfExprId),
      /* dataLiterals */ newPositionSet(hir.exprs.length),
      /* decided */ new Vec<[u32, Decision]>(),
      /* specifiers */ new Vec<[u32, ImportSpecifier]>(),
      /* pathsFromOwnDirectory */ new Vec<u32>(),
      /* pathsMadeByCalls */ new Vec<u32>(),
      /* pathsWrittenFromOwnDirectory */ new Vec<[u32, u32]>(),
      new Vec<[u32, MadeByCall]>(),
      /* hasFollowedPathCall */ false,
      new Vec<ExcludedOperand>(),
      /* foldedByBuildAlone */ newPositionSet(hir.exprs.length),
      /* foldedUnderMinifySyntax */ newPositionSet(hir.exprs.length),
      /* conditionsToldUnderMinifySyntax */ newPositionSet(hir.exprs.length),
      /* assumesMinifySyntax */ false,
      /* numbersOfParser */ newPositionSet(hir.exprs.length),
      /* placesAlwaysComputed */ null,
      /* conditionsToldByShape */ newPositionSet(hir.exprs.length),
      /* nullishLogicalResults */ HashMap.default2(OfExprId),
      newConditions(hir.exprs.length),
      /* shortCircuitedLinks */ newPositionSet(hir.exprs.length),
      /* constantReads */ new Vec<[u32, Constant]>(),
      /* constantsOfLets */ new Vec<[u32, Constant]>(),
      /* goesOnToTheRight */ new Vec<u32>(),
      /* standsAloneInBunRun */ newPositionSet(hir.exprs.length),
      /* isMainOfImportMetaWritten */ null,
      /* callErrors */ new Vec<[u32, FoldError]>(),
      /* stringsOverLimit */ new Vec<u32>(),
    ),
  );
  foldExprs(folder);
  return finish(folder, errors);
}

function foldExprs(self: Pinned<Folder>): void {
  foldEnums(self);
  const end = self.hir.exprs.length;
  for (let e = 0; e < end; e++) if (!self.enumMembers.isFoldedAhead(e)) foldAt(self, e);
}

export function foldAt(self: Pinned<Folder>, e: ExprId): void {
  const kind = self.hir.exprs[e].kind;
  const more =
    kind.kind === ExprKindTag.ImportMeta
      ? mayReadMainOfImportMeta(self, e)
      : kind.kind === ExprKindTag.Binary && mainModuleOperand(self.hir, self.bound, e) !== null;
  self.asksForMainModule ||= more;
  if (self.bound.parentOfExpr(e).kind === ParentKind.None) return;
  const hostValues = self.file.hostValues;
  const hostValue = searchBy(hostValues, x => exprIdCmp(x[0], e));
  const overLimitBefore = self.evaluator.getOverLimitCount();
  const folded = !(hostValue instanceof ThrownUsize) ? decideHostValue(self, e, hostValues[hostValue][1]) : foldExpr(self, e);
  if (self.evaluator.getOverLimitCount() !== overLimitBefore) self.stringsOverLimit.push(e);
  const hasOperandFoldedByBuildAlone = self.hasOperandFoldedByBuildAlone(e);
  if (!hasOperandFoldedByBuildAlone && folded.value.kind === ValueKind.Unknown) return;
  const isNan = valueIsNan(folded.value);
  const isLeftToRunTime = isNan && self.convertsAnOperandToANumber(e);
  const isFoldedByBuildAlone = hasOperandFoldedByBuildAlone || isLeftToRunTime;
  if (isFoldedByBuildAlone) {
    const isMarkedByItsOwnRule = positionSetContains(self.foldedByBuildAlone, e);
    positionSetInsert(self.foldedByBuildAlone, e);
    if (self.tellsConditionByShape(e)) positionSetInsert(self.conditionsToldByShape, e);
    if (!isMarkedByItsOwnRule && !isLeftToRunTime) self.noteFoldUnderMinifySyntax(e, folded.value);
  }
  const isPrintedAsNumber = valueIsFiniteNumber(folded.value) && !positionSetContains(self.foldedByBuildAlone, e);
  const isNumberOfParser = isPrintedAsNumber || (valueIsNumber(folded.value) && self.isComputedByParser(e));
  if (isNumberOfParser) positionSetInsert(self.numbersOfParser, e);
  if (isNan && isFoldedByBuildAlone && !isNumberOfParser) {
    conditionsInsert(self.conditions, e, false);
    self.effects.room[e] = folded.effects;
    return;
  }
  if (folded.value.kind === ValueKind.Known) {
    self.values.room[e] = folded.value;
    self.effects.room[e] = folded.effects;
  }
}

function decideHostValue(self: Pinned<Folder>, e: ExprId, value: HostValue): Folded {
  "use inline";
  if (value.kind === HostValueKind.Data) {
    const data = value.value;
    return decide(self, e, decisionOfData(data));
  }
  return decide(self, e, { kind: DecisionKind.DeferredData });
}

export function decide(self: Pinned<Folder>, e: ExprId, decision: Decision): Folded {
  self.decided.push([e, decision]);
  switch (decision.kind) {
    case DecisionKind.Constant: {
      const constant = decision.value;
      return Folded.constant(constant);
    }
    case DecisionKind.Data:
      positionSetInsert(self.dataLiterals, e);
      return FOLDED_UNKNOWN;
    case DecisionKind.Unknown:
    case DecisionKind.GlobalPath:
    case DecisionKind.DeferredData:
      return FOLDED_UNKNOWN;
  }
}

export function folderFolded(self: Pinned<Folder>, e: ExprId): Folded {
  "use inline";
  if (e < self.values.length && e < self.effects.length) {
    const value = self.values.room[e];
    const effects = self.effects.room[e];
    return Folded.new(value, effects);
  }
  return FOLDED_UNKNOWN;
}

export function condition(self: Pinned<Folder>, e: ExprId): boolean | null {
  const value = folderFolded(self, e).value;
  if (value.kind === ValueKind.Known) {
    const value2 = value.value;
    return self.evaluator.toBoolean(value2);
  }
  return conditionsGet(self.conditions, e);
}

export function copyCondition(self: Pinned<Folder>, e: ExprId, source: ExprId): void {
  "use inline";
  const isTruthy = conditionsGet(self.conditions, source);
  if (isTruthy !== null) conditionsInsert(self.conditions, e, isTruthy);
}

export function foldedValue(self: Pinned<Folder>, e: ExprId): FoldedValue {
  const folded = folderFolded(self, e);
  const x = folded.value;
  switch (folded.effects) {
    case Effects.None:
      if (x.kind === ValueKind.Known) {
        const value = x.value;
        return { kind: FoldedValueKind.Constant, value: self.evaluator.toConstant(value) };
      }
      break;
    case Effects.TypeTest:
    case Effects.DeadZoneCheck:
    case Effects.MemberRead:
      if (x.kind === ValueKind.Known) {
        const value = x.value;
        return { kind: FoldedValueKind.ConstantOutsideDeadZone, value: self.evaluator.toConstant(value) };
      }
      break;
    case Effects.Unknown:
    case Effects.LeftOutUnderMinifySyntax:
    case Effects.LeftOutByBunRun:
      if (x.kind === ValueKind.Known) return { kind: FoldedValueKind.Unknown };
      break;
  }
  if (x.kind === ValueKind.Unknown) return { kind: FoldedValueKind.Unknown };
  unreachable();
}

export function parentExpr(self: Pinned<Folder>, e: ExprId): ExprId | null {
  const parentOfExpr = self.bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    return exprIdSome(parent);
  }
  return null;
}

function collectConstants(self: Pinned<Folder>, dead: MarkedNodes): Vec<FoldedConstant> {
  const constants = pinned(new Vec<FoldedConstant>());
  const all = self.values.all();
  for (let index = 0; index < all.length; index++) {
    if (all[index].kind === ValueKind.Unknown || positionSetContains(dead.exprs, index)) continue;
    if (literalConstant(self.hir, self.hir.exprs[index].kind) !== null) continue;
    const expr = index >>> 0;
    const exprFoldedValue = foldedValue(self, expr);
    let constant: Constant;
    let checksDeadZone: boolean;
    switch (exprFoldedValue.kind) {
      case FoldedValueKind.Unknown:
        continue;
      case FoldedValueKind.Constant: {
        const exprFoldedValueConstant = exprFoldedValue.value;
        constant = exprFoldedValueConstant;
        checksDeadZone = false;
        break;
      }
      case FoldedValueKind.ConstantOutsideDeadZone: {
        const exprFoldedValueConstant = exprFoldedValue.value;
        constant = exprFoldedValueConstant;
        checksDeadZone = true;
        break;
      }
    }
    constants.push(new FoldedConstant(expr, constant, checksDeadZone, /* isKnownToBunRun */ self.isFoldedByBunRun(expr)));
  }
  return constants.moved();
}

function collectReads(reads: Lasting<[ExprId, Constant][]>): Vec<[ExprId, Constant]> {
  "use inline";
  const reads2 = pinned(vecCopied(reads));
  sharedSortUnstableByKey<[ExprId, Constant], ExprId>(reads2.all(), read => read[0], u32Cmp);
  reads2.dedup((x, y) => x[0] === y[0]);
  return reads2.moved();
}

function collectStringsAndNumbersBehindWhatIsLeftOut(self: Pinned<Folder>, dead: MarkedNodes, least: Effects): Vec<u64> {
  const positionSet = pinned(newPositionSet(self.hir.exprs.length));
  const all = self.effects.all();
  for (let index = 0; index < all.length; index++) {
    const effects = all[index];
    if (effectsCmp(effects, least) < 0 || effectsCmp(effects, Effects.LeftOutByBunRun) > 0 || positionSetContains(dead.exprs, index))
      continue;
    if (isEnumMemberWrittenInPlace(self, index >>> 0)) continue;
    const value = self.values.room[index];
    const isStringOrNumber =
      value.kind === ValueKind.Known && (valueIsNumber(self.values.room[index]) || self.evaluator.isString(value.value));
    if (isStringOrNumber && self.isFoldedByBunRun(index >>> 0)) positionSetInsert(positionSet, index);
  }
  return positionSet.moved();
}

function collectTruthyWithoutEffects(self: Pinned<Folder>): Vec<u64> {
  const positionSet = pinned(newPositionSet(self.hir.exprs.length));
  const all = self.conditions.all();
  const count = all.length;
  for (let e = 0; e < count; e++) {
    const condition = all[e];
    if (condition === null) continue;
    if (isTruthyWithoutEffects(self, e)) positionSetInsert(positionSet, e);
  }
  return positionSet.moved();
}

function collectMemberReads(self: Pinned<Folder>): Vec<u64> {
  const positionSet = pinned(newPositionSet(self.hir.exprs.length));
  const all = self.effects.all();
  for (let index = 0; index < all.length; index++) {
    const effects = all[index];
    if (effects === Effects.MemberRead) positionSetInsert(positionSet, index);
  }
  return positionSet.moved();
}

function finish(self: Pinned<Folder>, errors: Pinned<Vec<FoldError>>): FoldResult {
  sharedSortUnstableByKey<[ExprId, Decision], ExprId>(self.decided.all(), entry => entry[0], u32Cmp);
  sharedSortUnstable<ExprId>(self.stringsOverLimit.all(), u32Cmp);
  sharedSortUnstableByKey<[ExprId, ImportSpecifier], ExprId>(self.specifiers.all(), entry => entry[0], u32Cmp);
  sharedSortUnstable<ExprId>(self.pathsFromOwnDirectory.all(), u32Cmp);
  sharedSortUnstable<ExprId>(self.pathsMadeByCalls.all(), u32Cmp);
  sharedSortUnstableByKey<[ExprId, MadeByCall], ExprId>(self.namesMadeByCalls.all(), entry => entry[0], u32Cmp);
  const deadRoots = pinned(findDeadRoots(self));
  const { all, inBunRun } = deadRoots;
  const all2 = self.foldedUnderMinifySyntax.all();
  const all3 = self.foldedUnderMinifySyntax.all();
  let found: usize | null = null;
  outer: for (let part = 0; part < all3.length; part++) {
    const word = all3[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
      found = part * 64 + next;
      break outer;
    }
  }
  let foldsMoreUnderMinifySyntax = found !== null;
  if (!foldsMoreUnderMinifySyntax) {
    const all: Lasting<u64[]> = self.conditionsToldUnderMinifySyntax.all();
    const all2 = self.conditionsToldUnderMinifySyntax.all();
    let found: usize | null = null;
    outer: for (let part = 0; part < all2.length; part++) {
      const word = all2[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        found = part * 64 + next;
        break outer;
      }
    }
    foldsMoreUnderMinifySyntax = found !== null;
  }
  const treeNodes: Pinned<Vec<TreeNode>> | null = foldsMoreUnderMinifySyntax
    ? self.holdsUnderMinifySyntaxVec(folder => pinned(findDeadRoots(folder)).inBunRun)
    : null;
  const roots: Pinned<Vec<TreeNode>> | null =
    treeNodes !== null && !isSameList(treeNodes.all(), inBunRun.all(), (x, y) => equalsTreeNode(x, y)) ? treeNodes : null;
  let deadUnderMinifySyntax: [Lasting<u64[]>, Lasting<u64[]>] | null;
  if (roots !== null) {
    const dead = markNodesBelow(self.hir, roots);
    const exprs = nodeBitsFreeze(dead.exprs);
    deadUnderMinifySyntax = [exprs, nodeBitsFreeze(dead.stmts)];
  } else {
    deadUnderMinifySyntax = null;
  }
  const dead2 = !isSameList(inBunRun.all(), all.all(), (x, y) => equalsTreeNode(x, y)) ? markNodesBelow(self.hir, inBunRun) : null;
  let deadInBunRun: [Lasting<u64[]>, Lasting<u64[]>] | null;
  if (dead2 !== null) {
    const exprs = nodeBitsFreeze(dead2.exprs);
    deadInBunRun = [exprs, nodeBitsFreeze(dead2.stmts)];
  } else {
    deadInBunRun = null;
  }
  const dead = markNodesBelow(self.hir, all);
  const deadExprs = nodeBitsFreeze(dead.exprs);
  const deadStmts = nodeBitsFreeze(dead.stmts);
  const [deadExprsInBunRun, deadStmtsInBunRun] = deadInBunRun ?? [deadExprs, deadStmts];
  const [deadExprsUnderMinifySyntax, deadStmtsUnderMinifySyntax] = deadUnderMinifySyntax ?? [deadExprsInBunRun, deadStmtsInBunRun];
  const constants = pinned(collectConstants(self, dead));
  const decided = sliceIn(self.decided.all());
  const decisions2 = self.decided.all();
  const vec = pinned(new Vec<usize>());
  vec.reserve(decisions2.length);
  for (const item of decisions2) vec.push(item[0]);
  const isDecided = nodeBitsOfAscending(vec.all());
  const foldedConstants = sliceIn(constants.all());
  const isConstant = nodeBitsOfAscending(mappedList<FoldedConstant, usize>(constants.all(), item => item.expr).all());
  nodeBitsFreeze(collectStringsAndNumbersBehindWhatIsLeftOut(self, dead, Effects.LeftOutByBunRun));
  nodeBitsFreeze(
    self.holdsUnderMinifySyntaxVec(folder => collectStringsAndNumbersBehindWhatIsLeftOut(folder, dead, Effects.LeftOutUnderMinifySyntax)),
  );
  const specifiers = sliceIn(self.specifiers.all());
  const pathsFromOwnDirectory = sliceIn(self.pathsFromOwnDirectory.all());
  const pathsWrittenFromOwnDirectory = sliceIn(self.pathsWrittenFromOwnDirectory.all());
  const namesMadeByCalls = sliceIn(self.namesMadeByCalls.all());
  nodeBitsFreeze(self.dataLiterals);
  const deadFunctions = nodeBitsFreeze(dead.functions);
  const shortCircuitedLinks = nodeBitsFreeze(self.shortCircuitedLinks);
  const constantReads = sliceIn(collectReads(self.constantReads.all()).all());
  const constantsOfLets = sliceIn(collectReads(self.constantsOfLets.all()).all());
  const truthyWithoutEffects = nodeBitsFreeze(collectTruthyWithoutEffects(self));
  const memberReads = nodeBitsFreeze(collectMemberReads(self));
  const foldedUnderMinifySyntax = nodeBitsFreeze(collectConstantsUnderMinifySyntax(self));
  const goesOnToTheRight = sliceIn(self.goesOnToTheRight.all());
  const standsAloneInBunRun = nodeBitsFreeze(self.standsAloneInBunRun);
  const foldedWith = pinned(self.inputs.copy());
  const decisions = pinned(
    new Decisions(
      decided,
      isDecided,
      foldedConstants,
      isConstant,
      foldedWith.moved(),
      specifiers,
      pathsFromOwnDirectory,
      pathsWrittenFromOwnDirectory,
      namesMadeByCalls,
      deadExprs,
      deadStmts,
      deadFunctions,
      deadExprsInBunRun,
      deadStmtsInBunRun,
      deadExprsUnderMinifySyntax,
      deadStmtsUnderMinifySyntax,
      shortCircuitedLinks,
      constantReads,
      constantsOfLets,
      truthyWithoutEffects,
      memberReads,
      foldedUnderMinifySyntax,
      goesOnToTheRight,
      standsAloneInBunRun,
    ),
  );
  for (const callError of self.callErrors.all()) {
    if (decisions.isDeadExpr(callError[0])) continue;
    errors.push(callError[1]);
  }
  return new FoldResult(decisions, sliceIn(errors.all()), self.asksForMainModule, sliceIn(self.importedNames.askedFor.all()));
}
