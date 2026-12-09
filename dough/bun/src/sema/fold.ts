"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, unreachable } from "../../rust/core.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { ToRef } from "../../rust/pointers.ts";
import { Vec, isSameList, mappedList, pinned, searchBy } from "../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillCopy } from "../model/alloc/mimalloc-arena.ts";
import { type Interner, type SemaAtom, length as atomLength } from "./atom.ts";
import type { BoundInInArena } from "./bind/index.ts";
import type { FileInputs } from "./file-analysis.ts";
import { FoldInputs } from "./fold/define-trie.ts";
import { type EvaluateValue, Evaluator, ValueKind, valueFrom } from "./fold/evaluate.ts";
import { run } from "./fold/folder.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type FnId,
  type ImportedName,
  type StmtId,
  type UnOp,
  exprIdCmp,
  fileInBranches,
} from "./hir.ts";
import { type DataValue, DataValueKind } from "./hir-from-data.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "./hir/expr-flags.ts";
import { type ImportSpecifier, ImportSpecifierKind, equalsImportSpecifier } from "./import-sites.ts";
import type { CommonJsEvidence } from "./module-format.ts";
import type { FileInInArena, NodeData } from "./node.ts";
import { BitsOfWord } from "./util.ts";

export function equalsConstant(constant: Constant, constant2: Constant): boolean {
  switch (constant.kind) {
    case ConstantKind.Undefined:
      return constant2.kind === ConstantKind.Undefined;
    case ConstantKind.Null:
      return constant2.kind === ConstantKind.Null;
    case ConstantKind.Boolean:
      return constant2.kind === ConstantKind.Boolean && constant.value === constant2.value;
    case ConstantKind.Number:
      return constant2.kind === ConstantKind.Number && constant.value === constant2.value;
    case ConstantKind.String:
      return constant2.kind === ConstantKind.String && constant.value === constant2.value;
    case ConstantKind.BigInt:
      return constant2.kind === ConstantKind.BigInt && constant.value === constant2.value;
  }
}

export function equalsFoldedValue(foldedValue: FoldedValue, foldedValue2: FoldedValue): boolean {
  switch (foldedValue.kind) {
    case FoldedValueKind.Unknown:
      return foldedValue2.kind === FoldedValueKind.Unknown;
    case FoldedValueKind.Constant:
      return foldedValue2.kind === FoldedValueKind.Constant && equalsConstant(foldedValue.value, foldedValue2.value);
    case FoldedValueKind.ConstantOutsideDeadZone:
      return foldedValue2.kind === FoldedValueKind.ConstantOutsideDeadZone && equalsConstant(foldedValue.value, foldedValue2.value);
  }
}

export function getValueOfConstant(constant: Constant): u32 {
  switch (constant.kind) {
    case ConstantKind.String:
    case ConstantKind.BigInt:
      return constant.value;
    default:
      unreachable();
  }
}

export function getValueOfConstant_2(constant: Constant): number {
  switch (constant.kind) {
    case ConstantKind.Number:
      return constant.value;
    default:
      unreachable();
  }
}

export function getValueOfDecision(decision: Decision): Constant {
  switch (decision.kind) {
    case DecisionKind.Constant:
      return decision.value;
    default:
      unreachable();
  }
}

export function getValueOfFoldedValue(foldedValue: FoldedValue): Constant {
  switch (foldedValue.kind) {
    case FoldedValueKind.Constant:
    case FoldedValueKind.ConstantOutsideDeadZone:
      return foldedValue.value;
    default:
      unreachable();
  }
}

export const enum ConstantKind {
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  BigInt,
}
export type Constant =
  | { readonly kind: ConstantKind.Undefined }
  | { readonly kind: ConstantKind.Null }
  | { readonly kind: ConstantKind.Boolean; readonly value: boolean }
  | { readonly kind: ConstantKind.Number; readonly value: number }
  | { readonly kind: ConstantKind.String; readonly value: SemaAtom }
  | { readonly kind: ConstantKind.BigInt; readonly value: SemaAtom };

export function constantToDataValue(self: Constant): DataValue {
  switch (self.kind) {
    case ConstantKind.Undefined:
      return { kind: DataValueKind.Undefined };
    case ConstantKind.Null:
      return { kind: DataValueKind.Null };
    case ConstantKind.Boolean:
      return { kind: DataValueKind.Boolean, value: self.value };
    case ConstantKind.Number:
      return { kind: DataValueKind.Number, value: self.value };
    case ConstantKind.String:
      return { kind: DataValueKind.String, value: self.value };
    case ConstantKind.BigInt:
      return { kind: DataValueKind.BigInt, value: self.value };
  }
}

export const enum FoldedValueKind {
  Unknown,
  Constant,
  ConstantOutsideDeadZone,
}
export type FoldedValue =
  | { readonly kind: FoldedValueKind.Unknown }
  | { readonly kind: FoldedValueKind.Constant; readonly value: Constant }
  | { readonly kind: FoldedValueKind.ConstantOutsideDeadZone; readonly value: Constant };

export class LengthOfNamedText implements Value {
  constructor(
    readonly name: ExprId,
    readonly nameRunsForItsCheck: boolean,
  ) {}
}

export const enum DecisionKind {
  Unknown,
  Constant,
  GlobalPath,
  Data,
  DeferredData,
}
export type Decision =
  | { readonly kind: DecisionKind.Unknown }
  | { readonly kind: DecisionKind.Constant; readonly value: Constant }
  | { readonly kind: DecisionKind.GlobalPath; readonly value: Lasting<SemaAtom[]> }
  | { readonly kind: DecisionKind.Data; readonly value: DataValue }
  | { readonly kind: DecisionKind.DeferredData };

export function decisionOfData(data: DataValue): Decision {
  switch (data.kind) {
    case DataValueKind.Undefined:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.Undefined } };
    case DataValueKind.Null:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.Null } };
    case DataValueKind.Boolean:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.Boolean, value: data.value } };
    case DataValueKind.Number:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.Number, value: data.value } };
    case DataValueKind.String:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.String, value: data.value } };
    case DataValueKind.BigInt:
      return { kind: DecisionKind.Constant, value: { kind: ConstantKind.BigInt, value: data.value } };
    case DataValueKind.Array:
    case DataValueKind.Object:
      return { kind: DecisionKind.Data, value: data };
    case DataValueKind.Temporal:
      return { kind: DecisionKind.Unknown };
  }
}

export function nodeBitsFreeze(set: Pinned<Vec<u64>>): Lasting<u64[]> {
  const all = set.all();
  let sum: usize | null = null;
  for (let part = 0; part < all.length; part++) {
    const word = all[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) sum = part * 64 + next;
  }
  if (sum === null) return [];
  const words = allocSliceFillCopy(Math.trunc(sum / 64) + 1, 0n);
  const setAll = set.all();
  for (let part = 0; part < setAll.length; part++) {
    const word = setAll[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
      const position = part * 64 + next;
      words[Math.trunc(position / 64)] |= wrapU64(1n << u64(position % 64));
    }
  }
  return words;
}

export function nodeBitsOfAscending(positions: Lasting<usize[]>): Lasting<u64[]> {
  if (0 >= positions.length) return [];
  const last = positions[positions.length - 1 - 0];
  const words = allocSliceFillCopy(Math.trunc(last / 64) + 1, 0n);
  for (const position of positions) words[Math.trunc(position / 64)] |= wrapU64(1n << u64(position % 64));
  return words;
}

function nodeBitsHas(self: Lasting<u64[]>, index: usize): boolean {
  "use inline";
  const at = Math.trunc(index / 64);
  const word = at < self.length ? self[at] : null;
  return word !== null && ((word >> u64(index % 64)) & 1n) !== 0n;
}

export class FoldedConstant implements Value {
  constructor(
    readonly expr: ExprId,
    readonly constant: Constant,
    readonly checksDeadZone: boolean,
    readonly isKnownToBunRun: boolean,
  ) {}
}

export const enum MadeByCall {
  WholePath,
  Part,
}

export class Decisions implements Value {
  constructor(
    readonly decided: Lasting<[ExprId, Decision][]>,
    readonly isDecided: Lasting<u64[]>,
    readonly constants: Lasting<FoldedConstant[]>,
    readonly isConstant: Lasting<u64[]>,
    readonly foldedWith: Inline<Pinned<FoldInputs>>,
    readonly specifiers: Lasting<[ExprId, ImportSpecifier][]>,
    readonly pathsFromOwnDirectory: Lasting<ExprId[]>,
    readonly pathsWrittenFromOwnDirectory: Lasting<[ExprId, SemaAtom][]>,
    readonly namesMadeByCalls: Lasting<[ExprId, MadeByCall][]>,
    readonly deadExprs: Lasting<u64[]>,
    readonly deadStmts: Lasting<u64[]>,
    readonly deadFunctions: Lasting<u64[]>,
    readonly deadExprsInBunRun: Lasting<u64[]>,
    readonly deadStmtsInBunRun: Lasting<u64[]>,
    readonly deadExprsUnderMinifySyntax: Lasting<u64[]>,
    readonly deadStmtsUnderMinifySyntax: Lasting<u64[]>,
    readonly shortCircuitedLinks: Lasting<u64[]>,
    readonly constantReads: Lasting<[ExprId, Constant][]>,
    readonly constantsOfLets: Lasting<[ExprId, Constant][]>,
    readonly truthyWithoutEffects: Lasting<u64[]>,
    readonly memberReads: Lasting<u64[]>,
    readonly foldedUnderMinifySyntax: Lasting<u64[]>,
    readonly goesOnToTheRight: Lasting<ExprId[]>,
    readonly standsAloneInBunRun: Lasting<u64[]>,
  ) {}

  static default(): Pinned<Decisions> {
    return new Decisions(
      /* decided */ [],
      /* isDecided */ [],
      /* constants */ [],
      /* isConstant */ [],
      /* foldedWith */ FoldInputs.default(),
      /* specifiers */ [],
      /* pathsFromOwnDirectory */ [],
      /* pathsWrittenFromOwnDirectory */ [],
      /* namesMadeByCalls */ [],
      /* deadExprs */ [],
      /* deadStmts */ [],
      /* deadFunctions */ [],
      /* deadExprsInBunRun */ [],
      /* deadStmtsInBunRun */ [],
      /* deadExprsUnderMinifySyntax */ [],
      /* deadStmtsUnderMinifySyntax */ [],
      /* shortCircuitedLinks */ [],
      /* constantReads */ [],
      /* constantsOfLets */ [],
      /* truthyWithoutEffects */ [],
      /* memberReads */ [],
      /* foldedUnderMinifySyntax */ [],
      /* goesOnToTheRight */ [],
      /* standsAloneInBunRun */ [],
    );
  }

  isConstantUnderMinifySyntax(this: Pinned<Decisions>, hir: Pinned<FileInInArena>, expr: ExprId): boolean {
    return this.isConstantInBunRun(hir, expr) || nodeBitsHas(this.foldedUnderMinifySyntax, expr);
  }

  /**
   * The value of a variable whose only store is its initializer, a constant, where the
   * expression reads it after that store.
   */
  constantRead(this: Pinned<Decisions>, expr: ExprId): Constant | null {
    const reads = this.constantReads;
    const found = searchBy(reads, x => exprIdCmp(x[0], expr));
    const result = found instanceof ThrownUsize ? null : found;
    return result !== null ? reads[result][1] : null;
  }

  /** The value of a `let` whose only store is its initializer, a constant: a read finds it or throws in the dead zone. */
  constantOfLet(this: Pinned<Decisions>, expr: ExprId): Constant | null {
    const reads = this.constantsOfLets;
    const found = searchBy(reads, x => exprIdCmp(x[0], expr));
    const result = found instanceof ThrownUsize ? null : found;
    return result !== null ? reads[result][1] : null;
  }

  decision(this: Pinned<Decisions>, expr: ExprId): Decision {
    if (!nodeBitsHas(this.isDecided, expr)) return { kind: DecisionKind.Unknown };
    const index = searchBy(this.decided, x => exprIdCmp(x[0], expr));
    if (!(index instanceof ThrownUsize)) return this.decided[index][1];
    return { kind: DecisionKind.Unknown };
  }

  findFoldedConstant(this: Pinned<Decisions>, expr: ExprId): FoldedConstant | null {
    "use inline";
    if (!nodeBitsHas(this.isConstant, expr)) return null;
    return this.findListedConstant(expr);
  }

  findListedConstant(this: Pinned<Decisions>, expr: ExprId): FoldedConstant | null {
    "use noinline";
    const constants = this.constants;
    const found = searchBy(constants, x => exprIdCmp(x.expr, expr));
    const result = found instanceof ThrownUsize ? null : found;
    return result !== null ? constants[result] : null;
  }

  constant(this: Pinned<Decisions>, hir: Pinned<FileInInArena>, expr: ExprId): FoldedValue {
    if (expr >= hir.exprs.length) return { kind: FoldedValueKind.Unknown };
    const node = hir.exprs[expr];
    const constant = literalConstant(hir, node.kind);
    if (constant !== null) return { kind: FoldedValueKind.Constant, value: constant };
    const entry = this.findFoldedConstant(expr);
    if (entry !== null && entry.checksDeadZone) return { kind: FoldedValueKind.ConstantOutsideDeadZone, value: entry.constant };
    if (entry !== null) return { kind: FoldedValueKind.Constant, value: entry.constant };
    return { kind: FoldedValueKind.Unknown };
  }

  lengthOfNamedText(this: Pinned<Decisions>, hir: Pinned<FileInInArena>, read: ExprId): LengthOfNamedText | null {
    if (read >= hir.exprs.length) return null;
    const kind = hir.exprs[read].kind;
    if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return null;
    const key = fileInMemberKey(hir, read);
    if (key === null) return null;
    if (!(key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === atomLength)) return null;
    const name = key[0];
    if (hir.exprs[name].kind.kind !== ExprKindTag.Ident) return null;
    const constant = this.constant(hir, name);
    if (!(
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ))
      return null;
    const constant2 = this.constant(hir, read);
    let length: Constant;
    let nameRunsForItsCheck: boolean;
    if (constant2.kind === FoldedValueKind.Constant && constant2.value.kind === ConstantKind.Number) {
      const length2 = constant2.value;
      length = length2;
      nameRunsForItsCheck = false;
    } else if (constant2.kind === FoldedValueKind.ConstantOutsideDeadZone && constant2.value.kind === ConstantKind.Number) {
      const length2 = constant2.value;
      length = length2;
      nameRunsForItsCheck = true;
    } else {
      return null;
    }
    return new LengthOfNamedText(name, nameRunsForItsCheck);
  }

  foldsTextThat(this: Pinned<Decisions>, isSought: (a: SemaAtom) => boolean): boolean {
    const found = this.constants.some(item => {
      const constant = item.constant;
      return constant.kind === ConstantKind.String && isSought(constant.value);
    });
    return found;
  }

  isConstantInBunRun(this: Pinned<Decisions>, hir: Pinned<FileInInArena>, expr: ExprId): boolean {
    if (expr >= hir.exprs.length) return false;
    const node = hir.exprs[expr];
    if (literalConstant(hir, node.kind) !== null) return true;
    const found = this.findFoldedConstant(expr);
    return found !== null && found.isKnownToBunRun;
  }

  specifier(this: Pinned<Decisions>, argument: ExprId): ImportSpecifier {
    const index = searchBy(this.specifiers, x => exprIdCmp(x[0], argument));
    if (!(index instanceof ThrownUsize)) return this.specifiers[index][1];
    return { kind: ImportSpecifierKind.Unknown };
  }

  isPathFromOwnDirectory(this: Pinned<Decisions>, argument: ExprId): boolean {
    "use inline";
    return !(searchBy(this.pathsFromOwnDirectory, x => exprIdCmp(x, argument)) instanceof ThrownUsize);
  }

  findWhatCallMade(this: Pinned<Decisions>, argument: ExprId): MadeByCall | null {
    const made = this.namesMadeByCalls;
    const index = searchBy(made, x => exprIdCmp(x[0], argument));
    if (!!(index instanceof ThrownUsize)) return null;
    return made[index][1];
  }

  isDeadExpr(this: Pinned<Decisions>, expr: ExprId): boolean {
    "use inline";
    return nodeBitsHas(this.deadExprs, expr);
  }

  isDeadStmt(this: Pinned<Decisions>, stmt: StmtId): boolean {
    "use inline";
    return nodeBitsHas(this.deadStmts, stmt);
  }

  findOperandAloneInBunRun(this: Pinned<Decisions>, hir: Pinned<FileInInArena>, operator: ExprId): ExprId | null {
    const kind = hir.exprs[operator].kind;
    let operands: [ExprId, ExprId];
    if (kind.kind === ExprKindTag.Binary) {
      operands = [kind.left, kind.right];
    } else if (kind.kind === ExprKindTag.Cond) {
      const branches2 = fileInBranches(hir, kind.branches);
      operands = [branches2.yes, branches2.no];
    } else {
      return null;
    }
    let found: u32 | null = null;
    for (const item of [operands[0], operands[1]] as const) {
      if (nodeBitsHas(this.standsAloneInBunRun, item)) {
        found = item;
        break;
      }
    }
    return found;
  }

  hasSameCodeAndSpecifiers(this: Pinned<Decisions>, other: Pinned<Decisions>): boolean {
    return (
      isSameList(this.deadExprs, other.deadExprs, (x, y) => x === y) &&
      isSameList(this.deadStmts, other.deadStmts, (x, y) => x === y) &&
      isSameList(this.deadExprsInBunRun, other.deadExprsInBunRun, (x, y) => x === y) &&
      isSameList(this.deadStmtsInBunRun, other.deadStmtsInBunRun, (x, y) => x === y) &&
      isSameList(this.deadExprsUnderMinifySyntax, other.deadExprsUnderMinifySyntax, (x, y) => x === y) &&
      isSameList(this.deadStmtsUnderMinifySyntax, other.deadStmtsUnderMinifySyntax, (x, y) => x === y) &&
      isSameList(this.standsAloneInBunRun, other.standsAloneInBunRun, (x, y) => x === y) &&
      isSameList(this.specifiers, other.specifiers, (x, y) => x[0] === y[0] && equalsImportSpecifier(x[1], y[1]))
    );
  }

  asFoldedByBunRun(this: Pinned<Decisions>): Pinned<Decisions> {
    return new Decisions(
      this.decided,
      this.isDecided,
      this.constants,
      this.isConstant,
      this.foldedWith.copy(),
      this.specifiers,
      this.pathsFromOwnDirectory,
      this.pathsWrittenFromOwnDirectory,
      this.namesMadeByCalls,
      this.deadExprsInBunRun,
      this.deadStmtsInBunRun,
      this.deadFunctions,
      this.deadExprsInBunRun,
      this.deadStmtsInBunRun,
      this.deadExprsUnderMinifySyntax,
      this.deadStmtsUnderMinifySyntax,
      this.shortCircuitedLinks,
      this.constantReads,
      this.constantsOfLets,
      this.truthyWithoutEffects,
      this.memberReads,
      this.foldedUnderMinifySyntax,
      this.goesOnToTheRight,
      this.standsAloneInBunRun,
    );
  }

  asFoldedUnderMinifySyntax(this: Pinned<Decisions>): Pinned<Decisions> {
    return new Decisions(
      this.decided,
      this.isDecided,
      this.constants,
      this.isConstant,
      this.foldedWith.copy(),
      this.specifiers,
      this.pathsFromOwnDirectory,
      this.pathsWrittenFromOwnDirectory,
      this.namesMadeByCalls,
      this.deadExprsUnderMinifySyntax,
      this.deadStmtsUnderMinifySyntax,
      this.deadFunctions,
      this.deadExprsInBunRun,
      this.deadStmtsInBunRun,
      this.deadExprsUnderMinifySyntax,
      this.deadStmtsUnderMinifySyntax,
      this.shortCircuitedLinks,
      this.constantReads,
      this.constantsOfLets,
      this.truthyWithoutEffects,
      this.memberReads,
      this.foldedUnderMinifySyntax,
      this.goesOnToTheRight,
      this.standsAloneInBunRun,
    );
  }

  isDeadFunction(this: Pinned<Decisions>, function_: FnId): boolean {
    "use inline";
    return nodeBitsHas(this.deadFunctions, function_);
  }

  isShortCircuitedLink(this: Pinned<Decisions>, expr: ExprId): boolean {
    "use inline";
    return nodeBitsHas(this.shortCircuitedLinks, expr);
  }

  isTruthyWithoutEffects(this: Pinned<Decisions>, expr: ExprId): boolean {
    "use inline";
    return nodeBitsHas(this.truthyWithoutEffects, expr);
  }

  readsMember(this: Pinned<Decisions>, expr: ExprId): boolean {
    "use inline";
    return nodeBitsHas(this.memberReads, expr);
  }
}

export const enum FoldErrorKindTag {
  FeatureArgumentCount,
  FeatureArgumentNotString,
  FeatureFlagNotAscii,
  FeatureOutsideCondition,
  FeatureImportedTwice,
  UnknownBundleExport,
  ImportStatementInCommonJs,
  MacroInExportStar,
  MacroInExportFrom,
}
export type FoldErrorKind =
  | { readonly kind: FoldErrorKindTag.FeatureArgumentCount }
  | { readonly kind: FoldErrorKindTag.FeatureArgumentNotString }
  | { readonly kind: FoldErrorKindTag.FeatureFlagNotAscii }
  | { readonly kind: FoldErrorKindTag.FeatureOutsideCondition }
  | { readonly kind: FoldErrorKindTag.FeatureImportedTwice }
  | { readonly kind: FoldErrorKindTag.UnknownBundleExport; readonly value: SemaAtom }
  | { readonly kind: FoldErrorKindTag.ImportStatementInCommonJs; readonly value: CommonJsEvidence }
  | { readonly kind: FoldErrorKindTag.MacroInExportStar }
  | { readonly kind: FoldErrorKindTag.MacroInExportFrom };

export class FoldError implements Value {
  constructor(
    readonly kind: FoldErrorKind,
    readonly node: NodeData,
  ) {}
}

export class FoldResult implements Value {
  constructor(
    readonly decisions: Pinned<Decisions>,
    readonly errors: Lasting<FoldError[]>,
    readonly asksForMainModule: boolean,
    readonly importedNames: Lasting<ImportedName[]>,
  ) {}
}

export function foldFile(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): FoldResult {
  return run(hir, bound, inputs, file, atoms);
}

export function applyUnary(atoms: Pinned<Interner>, op: UnOp, operand: Constant): Constant | null {
  const overLimitCount: Gc<Ref<u32>> = new Ref<u32>(0);
  const evaluator = pinned(
    new Evaluator(
      atoms,
      /* maxStringBytes */ USIZE_MAX,
      /* maxPatternBytes */ USIZE_MAX,
      new ToRef<u32>(overLimitCount),
      /* scratchStrings */ null,
    ),
  );
  const unary = evaluator.unary(op, valueFrom(operand));
  if (unary.kind === ValueKind.Known) return evaluator.toConstant(unary.value);
  return null;
}

export function isComputedByTranspiler(atoms: Pinned<Interner>, op: BinOp, operands: [Constant, Constant]): boolean {
  const overLimitCount: Gc<Ref<u32>> = new Ref<u32>(0);
  const evaluator = pinned(
    new Evaluator(
      atoms,
      /* maxStringBytes */ USIZE_MAX,
      /* maxPatternBytes */ USIZE_MAX,
      new ToRef<u32>(overLimitCount),
      /* scratchStrings */ null,
    ),
  );
  const value = valueFrom(operands[0]);
  const value2 = valueFrom(operands[1]);
  if (value.kind === ValueKind.Known && value2.kind === ValueKind.Known) {
    const left = value.value;
    const right = value2.value;
    return evaluator.isComputedByBunRun(op, left, right);
  }
  return false;
}

export function applyBinary(atoms: Pinned<Interner>, op: BinOp, operands: [Constant, Constant], maxStringBytes: usize): Constant | null {
  if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) return null;
  const overLimitCount: Gc<Ref<u32>> = new Ref<u32>(0);
  const evaluator = pinned(
    new Evaluator(atoms, maxStringBytes, /* maxPatternBytes */ maxStringBytes, new ToRef<u32>(overLimitCount), /* scratchStrings */ null),
  );
  const left = valueFrom(operands[0]);
  const right = valueFrom(operands[1]);
  const binary = evaluator.binary(op, left, right);
  if (binary.kind === ValueKind.Known) return evaluator.toConstant(binary.value);
  return null;
}

export function applyTemplate(
  atoms: Pinned<Interner>,
  texts: Lasting<SemaAtom[]>,
  substitutions: Lasting<Constant[]>,
  maxStringBytes: usize,
): Constant | null {
  const overLimitCount: Gc<Ref<u32>> = new Ref<u32>(0);
  const evaluator = pinned(
    new Evaluator(atoms, maxStringBytes, /* maxPatternBytes */ maxStringBytes, new ToRef<u32>(overLimitCount), /* scratchStrings */ null),
  );
  const substitutions2 = mappedList<Constant, EvaluateValue>(substitutions, item => valueFrom(item));
  const concatenate = evaluator.concatenate(texts, substitutions2.all());
  if (concatenate.kind === ValueKind.Known) return evaluator.toConstant(concatenate.value);
  return null;
}

export function sliceIn<T>(list: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  if (list.length === 0) return [];
  return allocSliceCopy<T>(list);
}

export function sliceIn_U8(list: Bytes): Bytes {
  "use inline";
  if (list.length === 0) return OF_TEXT_TABLE;
  return allocSliceCopy2(list);
}

export function literalConstant(hir: Pinned<FileInInArena>, kind: ExprKind): Constant | null {
  switch (kind.kind) {
    case ExprKindTag.Null:
      return { kind: ConstantKind.Null };
    case ExprKindTag.True:
      return { kind: ConstantKind.Boolean, value: true };
    case ExprKindTag.False:
      return { kind: ConstantKind.Boolean, value: false };
    case ExprKindTag.Number: {
      const index = kind.value;
      return { kind: ConstantKind.Number, value: hir.numbers[index] };
    }
    case ExprKindTag.String: {
      const text = kind.value;
      return { kind: ConstantKind.String, value: text };
    }
    case ExprKindTag.BigInt: {
      const digits = kind.value;
      return { kind: ConstantKind.BigInt, value: digits };
    }
    default:
      return null;
  }
}

export class ThrownFoldError implements Value {
  constructor(readonly error: FoldError) {}
}
