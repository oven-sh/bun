"use on demand";
"use among threads";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { isAscii } from "../../../rust/highway.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import type { OfU32AndBoolean } from "../../common/manuals.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, type SemaAtom, constructor, empty, hot, resolve } from "../atom.ts";
import { type BoundInInArena, ParentKind, type SymbolId, equalsParent } from "../bind/index.ts";
import { CommonJsVariable } from "../bind/runtime.ts";
import type { ConstLocalPrefixes } from "../check/aot/const-inlining.ts";
import type { FileInputs } from "../file-analysis.ts";
import { type Constant, ConstantKind, type Decision, type FoldError, type MadeByCall } from "../fold.ts";
import type { FoldInputs } from "./define-trie.ts";
import { type EvaluateValue, type Evaluator, ValueKind, valueFrom, valueIsBooleanOrFiniteNumber, valueIsNumber } from "./evaluate.ts";
import { Effects, type Folded, condition, conditionsGet, folderFolded } from "./folder.ts";
import type { LoaderNames } from "./folder-commonjs.ts";
import { type EnumMembers, isEnumMemberWrittenInPlace } from "./folder-enums.ts";
import type { OwnObjects } from "./folder-fields.ts";
import type { ImportedNames } from "./folder-imports.ts";
import { isAssignmentTarget } from "./folder-names.ts";
import { isNullish } from "./folder-operators.ts";
import { type DefineValue, DefineValueKind, type PathState } from "./inputs.ts";
import { type ListHolders, isPrototypeOfPatternsLocked } from "./known-sets.ts";
import { isAlwaysString, isRemovedIfUnusedByBunRun, removesUnusedValue } from "./removed-by-bun-run.ts";
import type { RunOrder } from "./run-order.ts";
import {
  BinOp,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  type OfExprId,
  UnOp,
  atomFrom,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  fileInTemplateTexts,
} from "../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../hir/expr-flags.ts";
import type { ImportSpecifier } from "../import-sites.ts";
import { isFreeCommonJs } from "../import-sites/call-sites.ts";
import type { FileInInArena } from "../node.ts";
import { newPositionSet, positionSetContains, positionSetInsert } from "../util.ts";

function isLogical(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
  return false;
}

function isComputedOnlyAmongConstants(op: BinOp): boolean {
  switch (op) {
    case BinOp.Add:
    case BinOp.Sub:
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Pow:
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.UShr:
    case BinOp.BitAnd:
    case BinOp.BitOr:
    case BinOp.BitXor:
    case BinOp.Lt:
    case BinOp.Le:
    case BinOp.Gt:
    case BinOp.Ge:
      return true;
    default:
      return false;
  }
}

export class ExcludedOperand implements Value {
  constructor(
    readonly operand: ExprId,
    readonly isExcludedByBunRun: boolean,
    readonly isExcludedUnderMinifySyntax: boolean,
  ) {}
}

export class Folder implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly inputs: Pinned<FoldInputs>,
    readonly file: Pinned<FileInputs>,
    readonly atoms: Pinned<Interner>,
    readonly evaluator: Inline<Pinned<Evaluator>>,
    readonly featureSymbol: SymbolId,
    public loaderNames: LoaderNames | null,
    public thisOfFile: Pinned<Vec<u64>> | null,
    public runOrder: Pinned<RunOrder> | null,
    readonly constantPrefixes: Inline<Pinned<ConstLocalPrefixes>>,
    readonly unusedValuesAskedOfBuild: Inline<Pinned<HashMap<[ExprId, boolean], boolean, typeof OfU32AndBoolean>>>,
    readonly writtenInPlace: Inline<Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>>,
    public processImports: Pinned<Vec<SymbolId>> | null,
    public exportedVariables: Pinned<Vec<SymbolId>> | null,
    public namesOfUndefined: Pinned<Vec<SymbolId>> | null,
    readonly initializersOfStableBindings: Inline<Pinned<Vec<ExprId | null | undefined>>>,
    readonly listHolders: Inline<Pinned<ListHolders>>,
    readonly ownObjects: Inline<Pinned<OwnObjects>>,
    readonly importedNames: Inline<Pinned<ImportedNames>>,
    readonly enumMembers: Inline<Pinned<EnumMembers>>,
    public asksForMainModule: boolean,
    readonly values: Inline<Pinned<Vec<EvaluateValue>>>,
    readonly effects: Inline<Pinned<Vec<Effects>>>,
    readonly pathStates: Inline<Pinned<HashMap<ExprId, PathState, typeof OfExprId>>>,
    readonly dataLiterals: Inline<Pinned<Vec<u64>>>,
    readonly decided: Inline<Pinned<Vec<[ExprId, Decision]>>>,
    readonly specifiers: Inline<Pinned<Vec<[ExprId, ImportSpecifier]>>>,
    readonly pathsFromOwnDirectory: Inline<Pinned<Vec<ExprId>>>,
    readonly pathsMadeByCalls: Inline<Pinned<Vec<ExprId>>>,
    readonly pathsWrittenFromOwnDirectory: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly namesMadeByCalls: Inline<Pinned<Vec<[ExprId, MadeByCall]>>>,
    public hasFollowedPathCall: boolean,
    readonly excludedOperands: Inline<Pinned<Vec<ExcludedOperand>>>,
    readonly foldedByBuildAlone: Inline<Pinned<Vec<u64>>>,
    readonly foldedUnderMinifySyntax: Inline<Pinned<Vec<u64>>>,
    readonly conditionsToldUnderMinifySyntax: Inline<Pinned<Vec<u64>>>,
    public assumesMinifySyntax: boolean,
    readonly numbersOfParser: Inline<Pinned<Vec<u64>>>,
    public placesAlwaysComputed: Pinned<Vec<u64>> | null,
    readonly conditionsToldByShape: Inline<Pinned<Vec<u64>>>,
    readonly nullishLogicalResults: Inline<Pinned<HashMap<ExprId, boolean, typeof OfExprId>>>,
    readonly conditions: Inline<Pinned<Vec<boolean | null>>>,
    readonly shortCircuitedLinks: Inline<Pinned<Vec<u64>>>,
    readonly constantReads: Inline<Pinned<Vec<[ExprId, Constant]>>>,
    readonly constantsOfLets: Inline<Pinned<Vec<[ExprId, Constant]>>>,
    readonly goesOnToTheRight: Inline<Pinned<Vec<ExprId>>>,
    readonly standsAloneInBunRun: Inline<Pinned<Vec<u64>>>,
    public isMainOfImportMetaWritten: boolean | null,
    readonly callErrors: Inline<Pinned<Vec<[ExprId, FoldError]>>>,
    readonly stringsOverLimit: Inline<Pinned<Vec<ExprId>>>,
  ) {}

  markFoldedByBuildAlone(this: Pinned<Folder>, e: ExprId): void {
    positionSetInsert(this.foldedByBuildAlone, e);
  }

  isFoldedByBunRun(this: Pinned<Folder>, e: ExprId): boolean {
    "use inline";
    return (
      !positionSetContains(this.foldedByBuildAlone, e) || (this.assumesMinifySyntax && positionSetContains(this.foldedUnderMinifySyntax, e))
    );
  }

  minifiesSyntax(this: Pinned<Folder>): boolean {
    return this.inputs.minifiesSyntax || this.assumesMinifySyntax;
  }

  holdsUnderMinifySyntax<T>(this: Pinned<Folder>, ask: (a: Pinned<Folder>) => T): T {
    "use inline";
    const assumedBefore = this.assumesMinifySyntax;
    this.assumesMinifySyntax = true;
    const ask2 = ask(this);
    this.assumesMinifySyntax = assumedBefore;
    return ask2;
  }

  holdsUnderMinifySyntaxVec<U>(this: Pinned<Folder>, ask: (a: Pinned<Folder>) => Pinned<Vec<U>>): Vec<U> {
    "use inline";
    const assumedBefore = this.assumesMinifySyntax;
    this.assumesMinifySyntax = true;
    const ask2 = ask(this);
    this.assumesMinifySyntax = assumedBefore;
    return ask2.moved();
  }

  holdsUnderMinifySyntax_3(this: Pinned<Folder>, ask: (a: Pinned<Folder>) => void): void {
    "use inline";
    const assumedBefore = this.assumesMinifySyntax;
    this.assumesMinifySyntax = true;
    ask(this);
    this.assumesMinifySyntax = assumedBefore;
  }

  markFoldedUnderMinifySyntaxIf(this: Pinned<Folder>, e: ExprId, isFolded: (a: Pinned<Folder>) => boolean): void {
    if (!this.inputs.minifiesSyntax && this.holdsUnderMinifySyntax(isFolded)) positionSetInsert(this.foldedUnderMinifySyntax, e);
  }

  markFoldedUnderMinifySyntaxAlone(this: Pinned<Folder>, e: ExprId): void {
    if (!this.inputs.minifiesSyntax) {
      this.markFoldedByBuildAlone(e);
      positionSetInsert(this.foldedUnderMinifySyntax, e);
    }
  }

  noteFoldUnderMinifySyntax(this: Pinned<Folder>, e: ExprId, value: EvaluateValue): void {
    const kind = this.hir.exprs[e].kind;
    const isAddition = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add;
    const isAskedAbout = isAddition || value.kind === ValueKind.Known || conditionsGet(this.conditions, e) !== null;
    if (this.inputs.minifiesSyntax || !isAskedAbout) return;
    if (this.holdsUnderMinifySyntax(folder => !folder.hasOperandFoldedByBuildAlone(e))) {
      positionSetInsert(this.foldedUnderMinifySyntax, e);
      return;
    }
    if (this.holdsUnderMinifySyntax(folder => folder.tellsConditionByShape(e))) positionSetInsert(this.conditionsToldUnderMinifySyntax, e);
  }

  isConditionToldByShape(this: Pinned<Folder>, e: ExprId): boolean {
    return (
      positionSetContains(this.conditionsToldByShape, e) ||
      (this.assumesMinifySyntax && positionSetContains(this.conditionsToldUnderMinifySyntax, e))
    );
  }

  computesWithConstants(this: Pinned<Folder>, e: ExprId): boolean {
    "use inline";
    return this.minifiesSyntax() || positionSetContains(this.findPlacesAlwaysComputed(), e);
  }

  findPlacesAlwaysComputed(this: Pinned<Folder>): Pinned<Vec<u64>> {
    if (this.placesAlwaysComputed === null) {
      const len = this.hir.exprs.length;
      const places = pinned(newPositionSet(len));
      for (let index = len - 1; index >= 0; index--) {
        const e = index >>> 0;
        const parentOfExpr = this.bound.parentOfExpr(e);
        let isComputed: boolean;
        if (parentOfExpr.kind === ParentKind.EnumInit) {
          isComputed = true;
        } else if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
          const parent = parentOfExpr.value;
          isComputed = positionSetContains(places, parent) || this.isOperandOfLoader(parent, e);
        } else {
          isComputed = false;
        }
        if (isComputed) positionSetInsert(places, index);
      }
      this.addPlacesBehindImports(places);
      this.placesAlwaysComputed = places;
    }
    return this.placesAlwaysComputed;
  }

  addPlacesBehindImports(this: Pinned<Folder>, places: Pinned<Vec<u64>>): void {
    const { hir, bound } = this;
    let switchedOnBy: usize | null = null;
    const all = hir.exprs;
    for (let index = 0; index < all.length; index++) {
      const expr = all[index];
      const import_ = switchedOnBy;
      if (import_ === null) {
        if (expr.kind.kind === ExprKindTag.ImportCall && bound.parentOfExpr(index >>> 0).kind !== ParentKind.None)
          switchedOnBy = index as usize | null;
        continue;
      }
      positionSetInsert(places, index);
      const kind = expr.kind;
      const holdsImportInArguments = kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee < import_;
      const holdsImport = expr.pos <= hir.exprs[import_].pos;
      if (holdsImportInArguments || (holdsImport && bound.parentOfExpr(index >>> 0).kind === ParentKind.EnumInit)) switchedOnBy = null;
    }
  }

  isOperandOfLoader(this: Pinned<Folder>, call: ExprId, operand: ExprId): boolean {
    const { hir, bound } = this;
    const kind = hir.exprs[call].kind;
    if (kind.kind === ExprKindTag.ImportCall) return true;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].callee !== operand) {
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const key = fileInMemberKey(hir, callee);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          return name === resolve && isFreeCommonJs(hir, bound, fileInSkipTypeAssertions(hir, object), CommonJsVariable.Require);
        }
        return isFreeCommonJs(hir, bound, callee, CommonJsVariable.Require);
      }
    }
    return false;
  }

  canBeConstValue(this: Pinned<Folder>, init: ExprId): boolean {
    const folded = folderFolded(this, init);
    const x = folded.value;
    if (x.kind !== ValueKind.Known) return false;
    const value = x.value;
    if (this.hasUnknownEffects(folded)) return false;
    const constant = this.evaluator.toConstant(value);
    switch (constant.kind) {
      case ConstantKind.Undefined:
      case ConstantKind.Null:
      case ConstantKind.Boolean:
      case ConstantKind.Number:
        return true;
      case ConstantKind.BigInt:
        return false;
      case ConstantKind.String: {
        const text = constant.value;
        return this.isKeptInOnePiece(init, text);
      }
    }
  }

  isKeptInOnePiece(this: Pinned<Folder>, expression: ExprId, text: SemaAtom): boolean {
    const hir = this.hir;
    let e: ExprId = expression;
    for (;;) {
      e = fileInSkipTypeAssertions(hir, e);
      const kind = hir.exprs[e].kind;
      let written: ExprId | null;
      switch (kind.kind) {
        case ExprKindTag.String:
        case ExprKindTag.Ident:
        case ExprKindTag.Unary:
          return true;
        case ExprKindTag.Template:
          return kind.exprs.isEmpty() || isAscii(this.atoms.bytes(text));
        case ExprKindTag.Dot:
        case ExprKindTag.Index: {
          const written2 = this.writtenInPlace.lookUp(e);
          if (written2 !== undefined) {
            written = written2;
          } else {
            return true;
          }
          break;
        }
        case ExprKindTag.Cond: {
          const test = kind.test;
          const branches2 = fileInBranches(hir, kind.branches);
          const isTruthy = condition(this, test);
          written = isTruthy !== null ? (isTruthy ? branches2.yes : branches2.no) : null;
          break;
        }
        case ExprKindTag.Binary: {
          const { op, left, right } = kind;
          let takesRight: boolean | null;
          switch (op) {
            case BinOp.Comma:
              takesRight = true;
              break;
            case BinOp.And:
              takesRight = condition(this, left);
              break;
            case BinOp.Or: {
              const leftCondition = condition(this, left);
              takesRight = leftCondition !== null ? !leftCondition : null;
              break;
            }
            case BinOp.Nullish:
              takesRight = isNullish(this, left);
              break;
            default:
              takesRight = null;
          }
          written = takesRight !== null ? (takesRight ? right : left) : null;
          break;
        }
        default:
          written = null;
      }
      if (written !== null) e = written;
      else return false;
    }
  }

  isHotOfImportMeta(this: Pinned<Folder>, e: ExprId): boolean {
    const hir = this.hir;
    const key = fileInMemberKey(hir, e);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === hot) {
      const object = key[0];
      if (hir.exprs[fileInSkipTypeAssertions(hir, object)].kind.kind === ExprKindTag.ImportMeta) return true;
    }
    return false;
  }

  findTextOfPattern(this: Pinned<Folder>, e: ExprId): EvaluateValue | null {
    const isWrittenByTranspiler = this.inputs.hasNamesForBrackets;
    const text = this.findTextWrittenForConstructor(e);
    if (text !== null) {
      const text2 = valueFrom({ kind: ConstantKind.String, value: this.atoms.intern(text) });
      return isWrittenByTranspiler ? text2 : null;
    }
    const kind = this.hir.exprs[fileInSkipTypeAssertions(this.hir, e)].kind;
    if (kind.kind !== ExprKindTag.Regex) return null;
    const { pattern, flags } = kind;
    const pattern2 = this.atoms.bytes(pattern);
    const flags2 = this.atoms.bytes(flags);
    const isSameInEveryRun =
      allFrom(1, flags2.length, i => flags2[i - 1] <= flags2[i]) && isPrototypeOfPatternsLocked(this.inputs, this.atoms);
    if (!isWrittenByTranspiler && !isSameInEveryRun) return null;
    const text2 = this.atoms.intern(concat(letters("/"), pattern2, letters("/"), flags2).bytes());
    return valueFrom({ kind: ConstantKind.String, value: text2 });
  }

  findTextJoinedWithNothing(this: Pinned<Folder>, left: ExprId, right: ExprId): ExprId | null {
    const operands: [[ExprId, ExprId], [ExprId, ExprId]] = [
      [left, right],
      [right, left],
    ];
    const all: Lasting<[u32, u32][]> = [operands[0], operands[1]];
    let found: [u32, u32] | null = null;
    for (const item of all) {
      const e = item[1];
      const kind = this.hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.String && kind.value === empty) {
        const e = item[0];
        const holds =
          isAlwaysString(this, e) ||
          holdsFor(
            this.hir.exprs[e].kind,
            kind =>
              kind.kind === ExprKindTag.Binary &&
              kind.op === BinOp.Add &&
              (isAlwaysString(this, kind.left) || isAlwaysString(this, kind.right)),
          );
        if (holds) {
          found = item;
          break;
        }
      }
    }
    return found !== null ? found[0] : null;
  }

  findTextWrittenForConstructor(this: Pinned<Folder>, e: ExprId): Bytes | null {
    const hir = this.hir;
    const e2 = fileInSkipTypeAssertions(hir, e);
    const kind = hir.exprs[e2].kind;
    const key = fileInMemberKey(hir, e2);
    if (!(
      kind.kind === ExprKindTag.Dot &&
      key !== null &&
      key[1].kind === MemberKeyKind.Name &&
      getValueOfMemberKey(key[1]) === constructor
    ))
      return null;
    const object = key[0];
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    if (kind2.kind === ExprKindTag.String) return letters("function String() { [native code] }");
    if (kind2.kind === ExprKindTag.Regex) return letters("function RegExp() { [native code] }");
    return null;
  }

  isTextInPieces(this: Pinned<Folder>, e: ExprId): boolean {
    const value = folderFolded(this, e).value;
    if (value.kind === ValueKind.Known) {
      const value2 = value.value;
      const constant = this.evaluator.toConstant(value2);
      if (constant.kind === ConstantKind.String) {
        const text = constant.value;
        return !this.isKeptInOnePiece(e, text);
      }
      return false;
    }
    return false;
  }

  isInConstantPrefix(this: Pinned<Folder>, init: ExprId): boolean {
    const parentOfExpr = this.bound.parentOfExpr(init);
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    const statement = this.bound.varStmt[declaration];
    return this.constantPrefixes.contains(this.hir, this.bound, statement);
  }

  isInEnumBeside(this: Pinned<Folder>, ident: ExprId, init: ExprId): boolean {
    const { hir, bound } = this;
    const parentOfExpr = bound.parentOfExpr(init);
    if (parentOfExpr.kind !== ParentKind.VarInit) return false;
    const declaration = parentOfExpr.value;
    const list = hir.enums;
    if ((list !== null ? list.all() : []).length === 0) return false;
    let e: ExprId = ident;
    let member: EnumMemberId;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
        e = parentOfExpr.value;
      } else {
        if (parentOfExpr.kind === ParentKind.EnumInit) {
          member = parentOfExpr.value;
          break;
        }
        return false;
      }
    }
    const enumMemberOwner = bound.enumMemberOwner;
    const id = (enumMemberOwner !== null ? enumMemberOwner.all() : [])[member];
    const enums = hir.enums;
    const enumeration = (enums !== null ? enums.all() : [])[id].stmt;
    const constant = bound.varStmt[declaration];
    return equalsParent(bound.parentOfStmt(enumeration), bound.parentOfStmt(constant));
  }

  isTruthyInBunRun(this: Pinned<Folder>, e: ExprId): boolean | null {
    const condition2 = condition(this, e);
    return condition2 !== null && (this.isFoldedByBunRun(e) || this.isConditionToldByShape(e)) ? condition2 : null;
  }

  isTestTruthyInBunRun(this: Pinned<Folder>, test: ExprId): boolean | null {
    const hir = this.hir;
    let e: ExprId = test;
    let isNegated: boolean = false;
    for (;;) {
      e = fileInSkipTypeAssertions(hir, e);
      const isTruthy = this.isTruthyInBunRun(e);
      if (isTruthy !== null) return isTruthy !== isNegated;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) {
        const operand = kind.operand;
        isNegated = !isNegated;
        e = operand;
      } else {
        if (
          kind.kind === ExprKindTag.Binary &&
          (kind.op === BinOp.And || kind.op === BinOp.Or) &&
          this.isTruthyInBunRun(kind.right) === (kind.op === BinOp.And) &&
          this.tellsConditionWithoutEffects(kind.right)
        ) {
          e = kind.left;
        } else {
          return null;
        }
      }
    }
  }

  tellsConditionByShape(this: Pinned<Folder>, e: ExprId): boolean {
    const kind = this.hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        if (op === UnOp.Typeof || op === UnOp.Void) return true;
        if (op === UnOp.Not) return this.isTruthyInBunRun(operand) !== null;
        return false;
      }
      case ExprKindTag.Binary: {
        const { op, left, right } = kind;
        switch (op) {
          case BinOp.Comma:
            return this.isTruthyInBunRun(right) !== null;
          case BinOp.And:
            return [this.isTruthyInBunRun(left), this.isTruthyInBunRun(right)].some(other => other === false);
          case BinOp.Or:
            return [this.isTruthyInBunRun(left), this.isTruthyInBunRun(right)].some(other => other === true);
          case BinOp.Nullish:
            return this.isNullishInBunRun(left) === true && this.isLiteralToBunRun(left) && this.isTruthyInBunRun(right) !== null;
          case BinOp.Lt:
          case BinOp.Le:
          case BinOp.Gt:
          case BinOp.Ge: {
            const all: Lasting<u32[]> = [left, right];
            return all.every(x => this.isLiteralToBunRun(x) && valueIsBooleanOrFiniteNumber(folderFolded(this, x).value));
          }
          default:
            return false;
        }
        break;
      }
      case ExprKindTag.Cond: {
        const { test, branches } = kind;
        const branches2 = fileInBranches(this.hir, branches);
        const isTestTruthyInBunRun = this.isTestTruthyInBunRun(test);
        if (isTestTruthyInBunRun !== null && isTestTruthyInBunRun) return this.isTruthyInBunRun(branches2.yes) !== null;
        if (isTestTruthyInBunRun !== null && !isTestTruthyInBunRun) return this.isTruthyInBunRun(branches2.no) !== null;
        return false;
      }
      case ExprKindTag.As:
        return this.isTruthyInBunRun(kind.expr) !== null;
      case ExprKindTag.Satisfies:
        return this.isTruthyInBunRun(kind.expr) !== null;
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        return this.isTruthyInBunRun(expr) !== null;
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        return this.isTruthyInBunRun(expr) !== null;
      }
      case ExprKindTag.Instantiation:
        return this.isTruthyInBunRun(kind.expr) !== null;
      default:
        return false;
    }
  }

  isNullishInBunRun(this: Pinned<Folder>, e: ExprId): boolean | null {
    const hir = this.hir;
    let e2: ExprId = e;
    for (;;) {
      e2 = fileInSkipTypeAssertions(hir, e2);
      const kind = hir.exprs[e2].kind;
      if (kind.kind === ExprKindTag.Binary && isLogical(kind.op)) {
        return this.nullishLogicalResults.get(e2);
      }
      const value = folderFolded(this, e2).value;
      if (value.kind === ValueKind.Known) {
        const value2 = value.value;
        if (this.isFoldedByBunRun(e2)) return this.evaluator.isNullish(value2);
      }
      const userDefinedValue = this.findUserDefinedValue(e2);
      if (userDefinedValue !== null && userDefinedValue.kind === DefineValueKind.Data) return false;
      switch (kind.kind) {
        case ExprKindTag.Regex:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Object:
        case ExprKindTag.Array:
        case ExprKindTag.BigInt:
          return false;
        case ExprKindTag.New:
          return this.isTruthyInBunRun(e2) !== null ? false : null;
        case ExprKindTag.Unary:
          return kind.op === UnOp.Void;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            e2 = kind.right;
            continue;
          }
          return false;
        case ExprKindTag.Assign:
          if (kind.op !== 255) {
            const op = kind.op as BinOp;
            return !isLogical(op) ? false : null;
          }
          break;
      }
      return null;
    }
  }

  noteNullishLogicalResult(this: Pinned<Folder>, e: ExprId, op: BinOp, left: ExprId, right: ExprId): void {
    let isLeftResult: boolean | null;
    if (op === BinOp.And) {
      const isTruthyInBunRun = this.isTruthyInBunRun(left);
      isLeftResult = isTruthyInBunRun !== null ? !isTruthyInBunRun : null;
    } else if (op === BinOp.Or) {
      isLeftResult = this.isTruthyInBunRun(left);
    } else {
      const isNullishInBunRun = this.isNullishInBunRun(left);
      isLeftResult = isNullishInBunRun !== null ? !isNullishInBunRun : null;
    }
    let result: ExprId;
    if (isLeftResult !== null && isLeftResult) result = left;
    else if (isLeftResult !== null && !isLeftResult && this.isLiteralToBunRun(left)) result = right;
    else return;
    const isNullish = this.isNullishInBunRun(result);
    if (isNullish !== null) this.nullishLogicalResults.insert(e, isNullish);
  }

  isLiteralToBunRun(this: Pinned<Folder>, e: ExprId): boolean {
    const folded = folderFolded(this, e);
    return folded.value.kind === ValueKind.Known && !this.hasUnknownEffects(folded) && this.isFoldedByBunRun(e);
  }

  hasUnknownEffects(this: Pinned<Folder>, folded: Folded): boolean {
    "use inline";
    const effects = folded.effects;
    if (effects === Effects.Unknown) return true;
    if (effects === Effects.LeftOutUnderMinifySyntax) return !this.minifiesSyntax();
    return false;
  }

  tellsConditionWithoutEffects(this: Pinned<Folder>, e: ExprId): boolean {
    const hir = this.hir;
    let e2: ExprId = fileInSkipTypeAssertions(hir, e);
    for (;;) {
      if (this.isLiteralToBunRun(e2)) return true;
      const kind = hir.exprs[e2].kind;
      switch (kind.kind) {
        case ExprKindTag.Fn:
        case ExprKindTag.Regex:
          return true;
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
          return this.isConditionToldByShape(e2);
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) {
            e2 = fileInSkipTypeAssertions(hir, kind.operand);
            continue;
          }
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Lt || kind.op === BinOp.Le || kind.op === BinOp.Gt || kind.op === BinOp.Ge)
            return this.isConditionToldByShape(e2);
          break;
      }
      return false;
    }
  }

  leavesOutKnownTest(this: Pinned<Folder>, test: ExprId): boolean {
    "use inline";
    return this.tellsConditionWithoutEffects(test) || removesUnusedValue(this, test);
  }

  effectsWhereUnused(this: Pinned<Folder>, operand: ExprId, isLeftOut: (a: Pinned<Folder>) => boolean): Effects {
    const effects = folderFolded(this, operand).effects;
    if ((effects === Effects.Unknown || effects === Effects.LeftOutUnderMinifySyntax) && isLeftOut(this)) return Effects.LeftOutByBunRun;
    if (effects === Effects.Unknown && this.holdsUnderMinifySyntax(isLeftOut)) return Effects.LeftOutUnderMinifySyntax;
    return effects;
  }

  excludeOperand(this: Pinned<Folder>, operand: ExprId, isExcludedByBunRun: (a: Pinned<Folder>) => boolean): void {
    const isExcludedUnderMinifySyntax = this.holdsUnderMinifySyntax(isExcludedByBunRun);
    const isExcluded = isExcludedByBunRun(this);
    this.excludedOperands.push(new ExcludedOperand(operand, isExcluded, isExcludedUnderMinifySyntax));
  }

  hasOperandFoldedByBuildAlone(this: Pinned<Folder>, e: ExprId): boolean {
    "use inline";
    switch (this.hir.exprs[e].kind.kind) {
      case ExprKindTag.Unary:
      case ExprKindTag.Binary:
      case ExprKindTag.Cond:
      case ExprKindTag.Template:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
      case ExprKindTag.BigInt:
        return this.hasOperandFoldedByBuildAloneSlow(e);
      default:
        return false;
    }
  }

  hasOperandFoldedByBuildAloneSlow(this: Pinned<Folder>, e: ExprId): boolean {
    "use noinline";
    const hir = this.hir;
    const kind = hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        const isTypeOfRequire = op === UnOp.Typeof && isFreeCommonJs(hir, this.bound, operand, CommonJsVariable.Require);
        switch (op) {
          case UnOp.Void:
            return !isRemovedIfUnusedByBunRun(this, operand);
          case UnOp.Not:
            return (
              this.isTruthyInBunRun(operand) === null ||
              !(this.tellsConditionWithoutEffects(operand) || isRemovedIfUnusedByBunRun(this, operand))
            );
          case UnOp.BitNot:
            if (!this.computesWithConstants(e)) return true;
            if (this.isTextInPieces(operand)) return true;
            break;
          case UnOp.Typeof:
            if (isEnumMemberWrittenInPlace(this, operand)) return true;
            if (this.isWrittenWithRadix(operand)) return false;
            break;
          case UnOp.Plus:
          case UnOp.Minus:
            if (this.isTextInPieces(operand)) return true;
            break;
        }
        return !isTypeOfRequire && !this.isFoldedByBunRun(operand);
      }
      case ExprKindTag.Binary: {
        const { op, left, right } = kind;
        switch (op) {
          case BinOp.Comma:
            return (
              !this.minifiesSyntax() ||
              !this.isFoldedByBunRun(right) ||
              (condition(this, right) !== null && !removesUnusedValue(this, left))
            );
        }
        if (this.leavesLiteralsAlone(e, op, left, right)) return true;
        switch (op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq: {
            const all: Lasting<u32[]> = [left, right];
            if (all.some(x => this.isWrittenWithRadix(x))) return !this.comparesBigintWrittenWithRadix(left, right);
            const all2: Lasting<u32[]> = [left, right];
            if (
              all2.some(x => {
                return folderFolded(this, x).value.kind === ValueKind.Unknown;
              })
            ) {
              return true;
            }
            break;
          }
          case BinOp.And:
          case BinOp.Or:
            if (this.isTruthyInBunRun(left) === (op === BinOp.And) && !this.tellsConditionWithoutEffects(left)) return true;
            break;
        }
        if (this.isFoldedByBunRun(left) && this.isFoldedByBunRun(right)) return false;
        switch (op) {
          case BinOp.And:
          case BinOp.Or:
            if (this.tellsConditionWithoutEffects(left)) {
              const selectsRight = this.isTruthyInBunRun(left) === (op === BinOp.And);
              return !this.isFoldedByBunRun(selectsRight ? right : left);
            }
            if (this.isTruthyInBunRun(left) === null) return true;
            return !this.isFoldedByBunRun(left);
          case BinOp.Nullish:
            return !this.isFoldedByBunRun(left) || isNullish(this, left) !== false;
        }
        return true;
      }
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        return (
          this.isTestTruthyInBunRun(test) === null ||
          !this.leavesOutKnownTest(test) ||
          (condition(this, test) !== false && !this.isFoldedByBunRun(branches2.yes)) ||
          (condition(this, test) !== true && !this.isFoldedByBunRun(branches2.no))
        );
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const range = exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        return (
          anyFrom(from, to, i => !this.isFoldedByBunRun(exprIdFrom(all[i]))) ||
          (!exprs.isEmpty() && !(this.computesWithConstants(e) && this.joinsTemplate(e)))
        );
      }
      case ExprKindTag.As:
        return !this.isFoldedByBunRun(kind.expr);
      case ExprKindTag.Satisfies:
        return !this.isFoldedByBunRun(kind.expr);
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        return !this.isFoldedByBunRun(expr);
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        return !this.isFoldedByBunRun(expr);
      }
      case ExprKindTag.Instantiation:
        return !this.isFoldedByBunRun(kind.expr);
      case ExprKindTag.BigInt:
        return this.isWrittenWithRadix(e);
      default:
        return false;
    }
  }

  joinsTemplate(this: Pinned<Folder>, template: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[template].kind;
    if (kind.kind !== ExprKindTag.Template) return false;
    const exprs = kind.exprs;
    const range = fileInTemplateTexts(hir, exprs).range();
    const all = hir.ids;
    const [from, to] = range;
    let holds = allFrom(from, to, i => {
      const result = atomFrom(all[i]);
      return isAscii(this.atoms.bytes(result));
    });
    if (holds) {
      const range = exprs.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      let found: boolean = true;
      for (let i = rangeFrom; i < to; i++) {
        const substitution = exprIdFrom(ids[i]);
        const value = folderFolded(this, substitution).value;
        if (!(value.kind === ValueKind.Known && this.evaluator.isAscii(value.value))) {
          found = false;
          break;
        }
      }
      holds = found;
    }
    return holds;
  }

  findWrittenBigint(this: Pinned<Folder>, e: ExprId): Bytes | null {
    const hir = this.hir;
    const e2 = fileInSkipTypeAssertions(hir, e);
    if (hir.exprs[e2].kind.kind !== ExprKindTag.BigInt) return null;
    const all = cowDeref_U8s(hir.text);
    const from = hir.exprs[e2].pos;
    if (from > all.length) return null;
    const written = cut(all, from);
    const end = indexOfCharUsize(written, ch("n"));
    if (end === null) return null;
    return cut(written, 0, end);
  }

  isWrittenWithRadix(this: Pinned<Folder>, e: ExprId): boolean {
    "use inline";
    const writtenBigint = this.findWrittenBigint(e);
    if (writtenBigint !== null && writtenBigint.length >= 2 && writtenBigint[0] === ch("0")) return true;
    return false;
  }

  comparesBigintWrittenWithRadix(this: Pinned<Folder>, left: ExprId, right: ExprId): boolean {
    const written = this.findWrittenBigint(left);
    const written2 = this.findWrittenBigint(right);
    let isSameText: boolean;
    if (written !== null && written2 !== null) {
      const all = pinned(new Vec<u8>());
      for (const item of written) {
        if (item === ch("_")) continue;
        all.push(item);
      }
      const vec = pinned(new Vec<u8>());
      for (const item of written2) {
        if (item === ch("_")) continue;
        vec.push(item);
      }
      isSameText = isSameList(all.all(), vec.all(), (x, y) => x === y);
    } else {
      isSameText = false;
    }
    return this.isNullishInBunRun(left) === true || this.isNullishInBunRun(right) === true || isSameText;
  }

  convertsAnOperandToANumber(this: Pinned<Folder>, e: ExprId): boolean {
    const kind = this.hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Binary) return false;
    const { op, left, right } = kind;
    let isArithmetic: boolean;
    switch (op) {
      case BinOp.Add:
      case BinOp.Sub:
      case BinOp.Mul:
      case BinOp.Div:
      case BinOp.Rem:
      case BinOp.Pow:
        isArithmetic = true;
        break;
      default:
        isArithmetic = false;
    }
    return isArithmetic && !(valueIsNumber(folderFolded(this, left).value) && valueIsNumber(folderFolded(this, right).value));
  }

  isComputedByParser(this: Pinned<Folder>, e: ExprId): boolean {
    const kind = this.hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Plus || kind.op === UnOp.Minus || kind.op === UnOp.BitNot) {
          const operand = kind.operand;
          return positionSetContains(this.numbersOfParser, operand);
        }
        break;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        const value = folderFolded(this, left).value;
        const value2 = folderFolded(this, right).value;
        if (!(value.kind === ValueKind.Known && value2.kind === ValueKind.Known)) return false;
        const leftValue = value.value;
        const rightValue = value2.value;
        return (
          positionSetContains(this.numbersOfParser, left) &&
          positionSetContains(this.numbersOfParser, right) &&
          isComputedOnlyAmongConstants(op) &&
          this.evaluator.isComputedByBunRun(op, leftValue, rightValue)
        );
      }
      case ExprKindTag.As: {
        const expr = kind.expr;
        return positionSetContains(this.numbersOfParser, expr);
      }
      case ExprKindTag.Satisfies: {
        const expr = kind.expr;
        return positionSetContains(this.numbersOfParser, expr);
      }
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        return positionSetContains(this.numbersOfParser, expr);
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        return positionSetContains(this.numbersOfParser, expr);
      }
      case ExprKindTag.Instantiation: {
        const expr = kind.expr;
        return positionSetContains(this.numbersOfParser, expr);
      }
    }
    return false;
  }

  leavesLiteralsAlone(this: Pinned<Folder>, e: ExprId, op: BinOp, left: ExprId, right: ExprId): boolean {
    const textOfPattern = op === BinOp.Add ? this.findTextOfPattern(left) : null;
    const folded2 = textOfPattern ?? folderFolded(this, left).value;
    const textOfPattern2 = op === BinOp.Add ? this.findTextOfPattern(right) : null;
    const folded3 = textOfPattern2 ?? folderFolded(this, right).value;
    if (folded2.kind === ValueKind.Known && folded3.kind === ValueKind.Known) {
      const leftValue = folded2.value;
      const rightValue = folded3.value;
      return (
        !this.evaluator.isComputedByBunRun(op, leftValue, rightValue) ||
        (isComputedOnlyAmongConstants(op) && !this.computesWithConstants(e)) ||
        this.comparesWithMemberOfOtherKind(op, left, right)
      );
    }
    return false;
  }

  comparesWithMemberOfOtherKind(this: Pinned<Folder>, op: BinOp, left: ExprId, right: ExprId): boolean {
    const isComparison = op === BinOp.EqEq || op === BinOp.NotEq || op === BinOp.EqEqEq || op === BinOp.NotEqEq;
    if (!(
      isComparison &&
      isEnumMemberWrittenInPlace(this, right) &&
      !(valueIsNumber(folderFolded(this, left).value) && valueIsNumber(folderFolded(this, right).value))
    ))
      return false;
    const value = folderFolded(this, left).value;
    let holds: boolean = value.kind === ValueKind.Known && this.evaluator.isString(value.value);
    if (holds) {
      const value = folderFolded(this, right).value;
      holds = value.kind === ValueKind.Known && this.evaluator.isString(value.value);
    }
    return !holds;
  }

  findUserDefinedValue(this: Pinned<Folder>, e: ExprId): DefineValue | null {
    const state2 = this.pathStates.lookUp(e);
    if (state2 === undefined) return null;
    const value = this.inputs.withValueOf(state2);
    if (value === null) return null;
    const isReplaced = this.inputs.isUserDefined(state2) && !isAssignmentTarget(this, e);
    return isReplaced ? value : null;
  }
}
