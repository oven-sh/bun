"use on demand";
"use among threads";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, chunkByList, filled, madeTimes, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { int, letters, subarray } from "dough";
import { makesValuesAtLoad as moduleKeysMakesValuesAtLoad } from "../module-keys.ts";
import { forEachMut } from "../ir/parallel.ts";
import { EntryPointKind, SourceKindTag } from "../load/sources.ts";
import { type ExportTables, ResolutionKind } from "./exports.ts";
import type { BindInput } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, equalsModuleRef } from "./plan.ts";
import { type FileScan, type RequestDraft, ScannedSiteKind, type Scans } from "./requests.ts";
import {
  type TextThatSpellsFile,
  findTextsThatSpellFiles,
  isEveryFileFoundByName,
  programLoadsByNameThatNoPatternHolds,
  takeOrListTextsThatSpellFiles,
} from "./spelled-files.ts";
import { type InnerModule, InnerModuleKind, type WrappedModules } from "./wrapped.ts";
import { ImportPhase, ModuleKind, RequireResult } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfModuleRefAndModuleRef } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind, scopeIdIsNone } from "../../sema/bind/index.ts";
import {
  type Binding,
  BindingTag,
  type CodeUnit,
  CodeUnitKind,
  CommonJsVariable,
  equalsBinding,
  equalsCodeUnit,
  hasMappedArguments,
} from "../../sema/bind/runtime.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import type { Decisions } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type FnId,
  type ImportEqualsId,
  OfFnId,
  type PropId,
  type StmtId,
  StmtKindTag,
  VarKind,
  exprIdCmp,
  exprIdFrom,
  exprIdIsSome,
  fnIdCmp,
  importEqualsIdCmp,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { fileInMemberKey, fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag } from "../../sema/import-sites.ts";
import { findModulePrintedAsRequire } from "../../sema/import-sites/call-sites.ts";
import { OwnRequireKind, findOwnRequire, mayCallHaveMadeBaseOfRequire } from "../../sema/import-sites/made-requires.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis, filesIsImportedAsEsModule } from "../../sema/program/code-graph.ts";
import { sharedSortByKey, sharedSortUnstable, sharedSortUnstable2 } from "../../sema/util.ts";

export function sitePositionCmp(self: SitePosition, other: SitePosition): int {
  return orderOf(self, other);
}

export const enum SitePosition {
  InOrder,
  Sometimes,
  Late,
}

export function siteKeyCmp(self: SiteKey, other: SiteKey): int {
  if (self.kind === SiteKeyKind.Call && other.kind === SiteKeyKind.Call) {
    const self0 = self.value;
    const arg10 = other.value;
    return exprIdCmp(self0, arg10);
  }
  if (self.kind === SiteKeyKind.ImportEquals && other.kind === SiteKeyKind.ImportEquals) {
    const self0 = self.value;
    const arg10 = other.value;
    return importEqualsIdCmp(self0, arg10);
  }
  if (self.kind === SiteKeyKind.Request && other.kind === SiteKeyKind.Request) {
    const self0 = self.value;
    const arg10 = other.value;
    return exprIdCmp(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export const enum SiteKeyKind {
  Call,
  ImportEquals,
  /** The call makes a function that evaluates the module. */
  Request,
}
export type SiteKey =
  | { readonly kind: SiteKeyKind.Call; readonly value: ExprId }
  | { readonly kind: SiteKeyKind.ImportEquals; readonly value: ImportEqualsId }
  | { readonly kind: SiteKeyKind.Request; readonly value: ExprId };

export class PlannedSite implements Value {
  constructor(
    readonly key: SiteKey,
    readonly referrer: ModuleRef,
    readonly target: ModuleRef,
    readonly position: SitePosition,
    public isProven: boolean,
    public evaluates: boolean,
    readonly start: u32,
  ) {}

  copy(): PlannedSite {
    return new PlannedSite(this.key, this.referrer, this.target, this.position, this.isProven, this.evaluates, this.start);
  }
}

class FileSites implements Value {
  constructor(
    readonly sites: Inline<Pinned<Vec<Pinned<PlannedSite>>>>,
    readonly otherLoads: Inline<Pinned<Vec<[ModuleRef, ModuleRef]>>>,
    readonly requiredCandidates: Inline<Pinned<Vec<[ModuleRef, ModuleRef]>>>,
    public requiresByUnknownNameInBody: boolean,
  ) {}

  become(this: Pinned<FileSites>, other: FileSites): void {
    this.sites.become(other.sites);
    this.otherLoads.become(other.otherLoads);
    this.requiredCandidates.become(other.requiredCandidates);
    this.requiresByUnknownNameInBody = other.requiresByUnknownNameInBody;
  }

  static default(): Pinned<FileSites> {
    "use inline";
    return new FileSites(
      /* sites */ new Vec<Pinned<PlannedSite>>(),
      /* otherLoads */ new Vec<[ModuleRef, ModuleRef]>(),
      /* requiredCandidates */ new Vec<[ModuleRef, ModuleRef]>(),
      /* requiresByUnknownNameInBody */ false,
    );
  }
}

class ModuleNumbers implements Value {
  constructor(
    readonly fileCount: usize,
    readonly innerModules: Pinned<Vec<[FileId, FnId]>>,
  ) {}

  static new(fileCount: usize, innerModules: Pinned<Vec<[FileId, FnId]>>): ModuleNumbers {
    "use inline";
    sharedSortUnstable2<u32, u32>(innerModules.all(), u32Cmp, u32Cmp);
    return new ModuleNumbers(fileCount, innerModules);
  }

  len(): usize {
    return this.fileCount + this.innerModules.length;
  }

  getInnerModules(): Lasting<[FileId, FnId][]> {
    return this.innerModules.all();
  }

  numberOf(module: ModuleRef): usize | null {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      return file < this.fileCount ? file : null;
    }
    if (module.kind === ModuleRefKind.Inner) {
      const { file, callback } = module;
      const position = searchBy(this.innerModules.all(), x => fileIdCmp(x[0], file) || fnIdCmp(x[1], callback));
      if (!!(position instanceof ThrownUsize)) return null;
      return this.fileCount + position;
    }
    return null;
  }
}

export class PlannedSites implements Value {
  constructor(
    readonly byFile: Inline<Pinned<Vec<Pinned<Vec<Pinned<PlannedSite>>>>>>,
    readonly candidatesByFile: Inline<Pinned<Vec<Pinned<Vec<[ModuleRef, ModuleRef]>>>>>,
  ) {}

  of(this: Pinned<PlannedSites>, file: FileId): Lasting<Pinned<PlannedSite>[]> {
    return this.byFile.room[file].all();
  }

  candidatesOf(this: Pinned<PlannedSites>, file: FileId): Lasting<[ModuleRef, ModuleRef][]> {
    return this.candidatesByFile.room[file].all();
  }

  settle(this: Pinned<PlannedSites>, files: Files, modules: Pinned<ModuleSet>, tables: Pinned<ExportTables>): void {
    const name = files.atoms.lookup(letters("module.exports"));
    const lacksName = (module: ModuleRef, name: SemaAtom): boolean => {
      const resolution = tables.resolveIn(modules, module, name).resolution;
      if (resolution.kind === ResolutionKind.NotFound || resolution.kind === ResolutionKind.Ambiguous) return true;
      return false;
    };
    const answersAsTheBuildSays = (target: ModuleRef): boolean => {
      const interop = modules.interop(target);
      const kind = interop.kind;
      if (kind === ModuleKind.SourceText)
        return (
          interop.requireResult === RequireResult.Namespace &&
          !modules.looksForFormsFirst(target) &&
          !tables.hasDynamicNames(target) &&
          (name === null || lacksName(target, name))
        );
      if (kind === ModuleKind.CommonJs) return !modules.looksForFormsFirst(target);
      return false;
    };
    for (const part of this.byFile.all()) {
      for (const site of part.all()) {
        const more = answersAsTheBuildSays(site.target);
        site.evaluates &&= more;
      }
    }
    for (const candidates of this.candidatesByFile.all()) {
      candidates.retain(([, target]) => {
        return answersAsTheBuildSays(target);
      });
    }
  }
}

export class EvaluationOrder implements Value {
  constructor(
    readonly parts: Pinned<OrderParts>,
    readonly isOnCycle: Pinned<Vec<boolean>>,
    readonly isHalfAtLink: Pinned<Vec<boolean>>,
    readonly needsLoader: Pinned<Vec<boolean>>,
    readonly defersCyclesToLoader: boolean,
  ) {}

  has(set: Lasting<boolean[]>, module: ModuleRef): boolean {
    "use inline";
    const number = this.parts.numbers.numberOf(module);
    return number !== null && set[number];
  }

  half(module: ModuleRef): boolean {
    return this.has(this.parts.isHalf.all(), module);
  }

  halfAtLink(module: ModuleRef): boolean {
    return this.has(this.isHalfAtLink.all(), module);
  }

  isPrefixRoot(file: FileId): boolean {
    "use inline";
    return !(searchBy(this.parts.prefixRoots.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  }

  isCodeOfProgram(module: ModuleRef): boolean {
    return this.has(this.parts.isCodeOfProgram.all(), module);
  }

  canEvaluate(modules: Pinned<ModuleSet>, referrer: ModuleRef, target: ModuleRef): boolean {
    const isSeenWhole = modules.interop(target).kind === ModuleKind.SourceText ? !this.has(this.isOnCycle.all(), target) : true;
    return (
      this.isCodeOfProgram(referrer) &&
      this.isCodeOfProgram(target) &&
      !this.has(this.needsLoader.all(), target) &&
      !this.has(this.parts.isImportableDuringEvaluation.all(), target) &&
      isSeenWhole
    );
  }
}

export class OrderParts implements Value {
  constructor(
    readonly numbers: ModuleNumbers,
    readonly isCodeOfProgram: Inline<Pinned<Vec<boolean>>>,
    readonly isHalf: Inline<Pinned<Vec<boolean>>>,
    readonly componentOf: Inline<Pinned<Vec<u32>>>,
    readonly isRequiredAtAnyTime: Inline<Pinned<Vec<boolean>>>,
    readonly isLoadedByLoader: Inline<Pinned<Vec<boolean>>>,
    readonly isImportableDuringEvaluation: Inline<Pinned<Vec<boolean>>>,
    readonly makesValuesAtLoad: Inline<Pinned<Vec<boolean>>>,
    readonly isImportedAsEsModule: Inline<Pinned<Vec<boolean>>>,
    readonly prefixRoots: Inline<Pinned<Vec<FileId>>>,
    readonly requiredPrefixRoots: Inline<Pinned<Vec<FileId>>>,
    readonly textsThatSpellFiles: Pinned<Vec<TextThatSpellsFile>> | null,
  ) {}

  moved(): OrderParts {
    return new OrderParts(
      this.numbers,
      this.isCodeOfProgram.moved(),
      this.isHalf.moved(),
      this.componentOf.moved(),
      this.isRequiredAtAnyTime.moved(),
      this.isLoadedByLoader.moved(),
      this.isImportableDuringEvaluation.moved(),
      this.makesValuesAtLoad.moved(),
      this.isImportedAsEsModule.moved(),
      this.prefixRoots.moved(),
      this.requiredPrefixRoots.moved(),
      this.textsThatSpellFiles,
    );
  }
}

export class FileText implements Value {
  constructor(
    readonly files: Files,
    readonly wrapped: WrappedModules,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly innerModules: Lasting<Pinned<InnerModule>[]>,
    readonly hasTopLevelAwait: boolean,
    public firstTurns: Pinned<Vec<[CodeUnit, u32]>> | null,
    public mayReplaceRequire: boolean | null,
    readonly calledOnlyWhereWritten: Inline<Pinned<HashMap<FnId, boolean, typeof OfFnId>>>,
  ) {}

  moved(): FileText {
    return new FileText(
      this.files,
      this.wrapped,
      this.file,
      this.hir,
      this.bound,
      this.decisions,
      this.innerModules,
      this.hasTopLevelAwait,
      this.firstTurns,
      this.mayReplaceRequire,
      this.calledOnlyWhereWritten.moved(),
    );
  }

  static new(files: Files, wrapped: WrappedModules, file: FileId): Pinned<FileText> {
    const analysis = filesAnalysis(files, file);
    return new FileText(
      files,
      wrapped,
      file,
      files.hir(file),
      files.bound(file),
      analysis.decisions,
      /* innerModules */ wrapped.ofFile(file),
      /* hasTopLevelAwait */ analysis.hasLiveTopLevelAwait,
      /* firstTurns */ null,
      /* mayReplaceRequire */ null,
      /* calledOnlyWhereWritten */ HashMap.default2(OfFnId),
    );
  }

  isBody(this: Pinned<FileText>, unit: CodeUnit): boolean {
    switch (unit.kind) {
      case CodeUnitKind.File:
        return true;
      case CodeUnitKind.Function: {
        const function_ = unit.value;
        return this.isCallbackOfInnerModule(function_);
      }
      case CodeUnitKind.FieldInitializer:
        return false;
    }
  }

  isCallbackOfInnerModule(this: Pinned<FileText>, function_: FnId): boolean {
    "use inline";
    return this.innerModules.length !== 0 && this.wrapped.ofCallback(this.file, function_) !== null;
  }

  findFirstTurns(this: Pinned<FileText>): Vec<[CodeUnit, u32]> {
    const { hir, bound } = this;
    const firstTurns = pinned(new Vec<[CodeUnit, u32]>());
    const end = hir.stmts.length;
    for (let statement = 0; statement < end; statement++) {
      const kind = hir.stmts[statement].kind;
      let isTurn: boolean;
      if (kind.kind === StmtKindTag.Return) {
        isTurn = true;
      } else if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        isTurn = anyFrom(from, end, i => {
          const declaration = varDeclIdFrom(i);
          const kind = hir.varDecls[declaration].kind;
          return kind === VarKind.Using || kind === VarKind.AwaitUsing;
        });
      } else {
        isTurn = false;
      }
      if (!isTurn || this.decisions.isDeadStmt(statement)) continue;
      const scope = bound.scopeOfStmt(statement);
      if (scopeIdIsNone(scope)) continue;
      const unit = bound.codeUnit(scope);
      if (!this.isBody(unit)) continue;
      const start = hir.stmts[statement].start;
      const all = firstTurns.all();
      let entry: One<[CodeUnit, u32]> | null = null;
      for (let i = 0; i < all.length; i++) {
        if (equalsCodeUnit(all[i][0], unit)) {
          entry = oneOf(all, i);
          break;
        }
      }
      if (entry !== null) entry[0] = [entry[0][0], Math.min(entry[0][1], start)];
      else firstTurns.push([unit, start]);
    }
    return firstTurns.moved();
  }

  enclosingModule(this: Pinned<FileText>, expression: ExprId): ModuleRef {
    if (this.innerModules.length === 0) return { kind: ModuleRefKind.File, value: this.file };
    const inner = this.wrapped.enclosing(this.files, this.file, expression);
    if (inner !== null) return { kind: ModuleRefKind.Inner, file: this.file, callback: inner.callback };
    return { kind: ModuleRefKind.File, value: this.file };
  }

  asCommonjsModule(this: Pinned<FileText>, inner: Pinned<InnerModule>): ModuleRef | null {
    "use inline";
    return inner.kind === InnerModuleKind.CommonJs ? { kind: ModuleRefKind.Inner, file: this.file, callback: inner.callback } : null;
  }

  findInnerCommonjsModuleOfCall(this: Pinned<FileText>, call: ExprId): ModuleRef | null {
    const ofCall = this.wrapped.ofCall(this.files, this.file, call);
    if (ofCall === null) return null;
    return this.asCommonjsModule(ofCall);
  }

  alwaysEvaluates(this: Pinned<FileText>, parent: ExprId, operand: ExprId): boolean {
    const hir = this.hir;
    const isChoice = (op: BinOp): boolean => {
      if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
      return false;
    };
    const kind = hir.exprs[parent].kind;
    let call: CallId;
    switch (kind.kind) {
      case ExprKindTag.Cond:
        return operand === kind.test;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const left = kind.left;
        return !isChoice(op) || operand === left;
      }
      case ExprKindTag.Assign:
        if (kind.op !== 255) {
          const op = kind.op as BinOp;
          const value = kind.value;
          return !isChoice(op) || operand !== value;
        }
        if (kind.op === 255) return operand !== kind.value || this.bound.getAssignmentTarget(hir, parent) === null;
        return true;
      case ExprKindTag.Index: {
        const obj = kind.obj;
        return kind.chain === Chain.No || operand === obj;
      }
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break;
      default:
        return true;
    }
    return hir.calls[call].chain === Chain.No || hir.calls[call].callee === operand;
  }

  statementAlwaysEvaluates(this: Pinned<FileText>, statement: StmtId, expression: ExprId): boolean {
    const kind = this.hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Expr:
      case StmtKindTag.Return:
      case StmtKindTag.Throw:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.Directive:
        return true;
      case StmtKindTag.If:
        return kind.test === expression;
      case StmtKindTag.Switch:
        return kind.expr === expression;
      case StmtKindTag.ForIn:
        return kind.expr === expression;
      case StmtKindTag.ForOf: {
        const expr = kind.expr;
        const isAwait = kind.isAwait;
        return expr === expression && !isAwait;
      }
      default:
        return false;
    }
  }

  isCalledWhereWritten(this: Pinned<FileText>, function_: FnId): boolean {
    const { hir, calledOnlyWhereWritten: known } = this;
    if ((hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return false;
    return known.getOrInsertWith(function_, () => this.bound.isCalledOnlyWhereWritten(hir, function_));
  }

  findBody(this: Pinned<FileText>, start: Node, goesPastTry: boolean): [CodeUnit, SitePosition] | null {
    const { hir, bound } = this;
    let position = SitePosition.InOrder;
    let node = start;
    for (;;) {
      let node3: Node;
      switch (node.kind) {
        case NodeKind.Expression: {
          const child = node.value;
          const parentOfExpr = bound.parentOfExpr(child);
          matched2: {
            let property: PropId;
            switch (parentOfExpr.kind) {
              case ParentKind.Expr: {
                const parent = parentOfExpr.value;
                if (exprIdIsSome(parent)) {
                  if (!this.alwaysEvaluates(parent, child)) position = SitePosition.Sometimes as SitePosition;
                  node3 = { kind: NodeKind.Expression, value: parent };
                  break matched2;
                }
                return null;
              }
              case ParentKind.Prop:
                property = parentOfExpr.value;
                break;
              case ParentKind.PropKey:
                property = parentOfExpr.value;
                break;
              case ParentKind.MethodKey:
                property = parentOfExpr.value;
                break;
              case ParentKind.VarInit: {
                const declaration = parentOfExpr.value;
                node3 = { kind: NodeKind.Statement, value: bound.varStmt[declaration] };
                break matched2;
              }
              case ParentKind.Stmt: {
                const statement = parentOfExpr.value;
                if (!this.statementAlwaysEvaluates(statement, child)) position = SitePosition.Sometimes as SitePosition;
                node3 = { kind: NodeKind.Statement, value: statement };
                break matched2;
              }
              case ParentKind.FnBody: {
                const function_ = parentOfExpr.value;
                node3 = { kind: NodeKind.Function, value: function_ };
                break matched2;
              }
              case ParentKind.ParamDefault: {
                const parameter = parentOfExpr.value;
                position = SitePosition.Sometimes;
                node3 = { kind: NodeKind.Function, value: bound.paramFn[parameter] };
                break matched2;
              }
              case ParentKind.File:
                return [{ kind: CodeUnitKind.File }, position];
              default:
                return null;
            }
            node3 = { kind: NodeKind.Expression, value: bound.propOwner[property] };
          }
          break;
        }
        case NodeKind.Statement: {
          const child = node.value;
          const parentOfStmt = bound.parentOfStmt(child);
          switch (parentOfStmt.kind) {
            case ParentKind.File:
              return [{ kind: CodeUnitKind.File }, position];
            case ParentKind.FnBody: {
              const function_ = parentOfStmt.value;
              node3 = { kind: NodeKind.Function, value: function_ };
              break;
            }
            case ParentKind.Stmt: {
              const parent = parentOfStmt.value;
              const kind = hir.stmts[parent].kind;
              if (kind.kind !== StmtKindTag.Block) {
                if (kind.kind === StmtKindTag.Try && !goesPastTry) return null;
                position = SitePosition.Sometimes;
              }
              node3 = { kind: NodeKind.Statement, value: parent };
              break;
            }
            default:
              return null;
          }
          break;
        }
        case NodeKind.Function: {
          const function_ = node.value;
          if (this.isCallbackOfInnerModule(function_)) return [{ kind: CodeUnitKind.Function, value: function_ }, position];
          const function2 = node.value;
          const owner = bound.fns[function2].owner;
          if (owner.kind !== FnOwnerKind.Expr) return null;
          const written = owner.value;
          if (!this.isCalledWhereWritten(function2)) return null;
          position = SitePosition.Sometimes;
          node3 = { kind: NodeKind.Expression, value: written };
          break;
        }
      }
      node = node3;
    }
  }

  locate(this: Pinned<FileText>, node: Node, start: u32): [ModuleRef, SitePosition] {
    const body = this.findBody(node, false);
    if (body === null) {
      const fallback: ModuleRef =
        node.kind === NodeKind.Expression ? this.enclosingModule(node.value) : { kind: ModuleRefKind.File, value: this.file };
      return [fallback, SitePosition.Late];
    }
    const [unit, position] = body;
    const module: ModuleRef =
      unit.kind === CodeUnitKind.Function
        ? { kind: ModuleRefKind.Inner, file: this.file, callback: unit.value }
        : { kind: ModuleRefKind.File, value: this.file };
    this.firstTurns ??= this.findFirstTurns();
    const firstTurns = this.firstTurns;
    const firstTurn = firstTurns.all().find(item => equalsCodeUnit(item[0], unit)) ?? null;
    const mayBeSkipped = (firstTurn !== null && firstTurn[1] < start) || (unit.kind === CodeUnitKind.File && this.hasTopLevelAwait);
    if (mayBeSkipped) return [module, sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes];
    return [module, position];
  }

  getMayReplaceRequire(this: Pinned<FileText>): boolean {
    if (this.mayReplaceRequire === null) {
      const { hir, bound, decisions } = this;
      const binding: Binding = { kind: BindingTag.CommonJs, value: CommonJsVariable.Require };
      const all = bound.runtime.unboundNameStores();
      const evalScopes = bound.runtime.evalScopes();
      const identBindings = bound.identBindings();
      this.mayReplaceRequire =
        all.some(([target]) => {
          return equalsBinding(bound.binding(target), binding) && !decisions.isDeadExpr(target);
        }) ||
        evalScopes.some(x => !decisions.isDeadExpr(x[0])) ||
        (hasMappedArguments(hir, { kind: CodeUnitKind.File }) &&
          identBindings.some(
            x => equalsBinding(x[1], { kind: BindingTag.Arguments, value: { kind: CodeUnitKind.File } }) && !decisions.isDeadExpr(x[0]),
          ));
    }
    return this.mayReplaceRequire;
  }

  isFree(this: Pinned<FileText>, expression: ExprId, variable: CommonJsVariable): boolean {
    const scopeObject = this.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expression });
    const kind = this.hir.exprs[expression].kind;
    return (
      kind.kind === ExprKindTag.Ident &&
      equalsBinding(this.bound.binding(expression), { kind: BindingTag.CommonJs, value: variable }) &&
      scopeObject === null
    );
  }

  isProvenCall(this: Pinned<FileText>, site: ImportSiteKind, call: ExprId, kind: ModuleKind, runsTests: boolean): boolean {
    const { hir, bound } = this;
    const kind2 = hir.exprs[call].kind;
    if (kind2.kind !== ExprKindTag.Call) return false;
    const id = kind2.value;
    const range = hir.calls[id].args.range();
    const all = hir.ids;
    const [from, to] = range;
    if (
      hir.calls[id].chain !== Chain.No ||
      anyFrom(from, to, i => {
        const argument = exprIdFrom(all[i]);
        return hir.exprs[argument].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return false;
    }
    const callee = fileInSkipTypeAssertions(hir, hir.calls[id].callee);
    switch (site.kind) {
      case ImportSiteKindTag.ImportMetaRequire:
        return kind === ModuleKind.SourceText && !bound.importMetaMayBeModified() && (!runsTests || fileInMemberKey(hir, callee) !== null);
      case ImportSiteKindTag.Require:
        if (this.isFree(callee, CommonJsVariable.Require) || findModulePrintedAsRequire(hir, bound, callee) !== null)
          return !this.getMayReplaceRequire();
        if (fileInMemberKey(hir, callee) !== null) return false;
        return (
          !runsTests &&
          isSomeAnd(findOwnRequire(hir, bound, null, callee), ownRequire => ownRequire.kind === OwnRequireKind.Made) &&
          !mayCallHaveMadeBaseOfRequire(hir, bound, callee)
        );
      default:
        return false;
    }
  }
}

const enum NodeKind {
  Expression,
  Statement,
  Function,
}
type Node =
  | { readonly kind: NodeKind.Expression; readonly value: ExprId }
  | { readonly kind: NodeKind.Statement; readonly value: StmtId }
  | { readonly kind: NodeKind.Function; readonly value: FnId };

function planFileSites(
  files: Files,
  scan: Pinned<FileScan>,
  modules: Pinned<ModuleSet>,
  file: FileId,
  runsTests: boolean,
): Pinned<FileSites> {
  const planned = FileSites.default();
  const sites = filesAnalysis(files, file).importSites;
  const isRequiredForJsx = (site: ImportSiteKind): boolean => {
    const isJsxSite = site.kind === ImportSiteKindTag.JsxRuntime || site.kind === ImportSiteKindTag.JsxPackage;
    return isJsxSite && scan.interop.kind === ModuleKind.CommonJs;
  };
  const loadsModules = (site: ImportSite): boolean => {
    return loadingCall(site.kind) !== null || site.kind.kind === ImportSiteKindTag.ImportEquals || isRequiredForJsx(site.kind);
  };
  if (!sites.some(x => loadsModules(x)) && modules.wrapped.ofFile(file).length === 0) return planned;
  const text = FileText.new(files, modules.wrapped, file);
  const hir = text.hir;
  const all = scan.sites.all();
  const count = Math.min(sites.length, all.length);
  for (let i = 0; i < count; i++) {
    const site = sites[i];
    const answer = all[i];
    let target: ModuleRef;
    switch (answer.kind) {
      case ScannedSiteKind.Module:
        target = answer.value;
        break;
      case ScannedSiteKind.Candidates: {
        const range = answer.value;
        const call = loadingCall(site.kind);
        if (call !== null) {
          const referrer = text.enclosingModule(call);
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          if (site.kind.kind !== ImportSiteKindTag.ImportCall) {
            for (const item of spelled) planned.requiredCandidates.push([referrer, item.module]);
          }
          for (const item of spelled) planned.otherLoads.push([referrer, item.module]);
        }
        continue;
      }
      case ScannedSiteKind.AllModules: {
        const kind = site.kind;
        if (kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire) {
          const call = kind.value;
          const more = text.findBody({ kind: NodeKind.Expression, value: call }, true) !== null;
          planned.requiresByUnknownNameInBody ||= more;
        }
        continue;
      }
      case ScannedSiteKind.Unresolved:
      case ScannedSiteKind.Erased:
        continue;
    }
    const kind = site.kind;
    let key: SiteKey;
    let node: Node;
    let start: u32;
    let isProven: boolean;
    matched: {
      let call: ExprId;
      arm: {
        switch (kind.kind) {
          case ImportSiteKindTag.Require:
            call = kind.value;
            break arm;
          case ImportSiteKindTag.ImportMetaRequire:
            call = kind.value;
            break arm;
          case ImportSiteKindTag.ImportEquals: {
            const declaration = kind.value;
            const list = hir.importEquals;
            const key2: SiteKey = { kind: SiteKeyKind.ImportEquals, value: declaration };
            const statement = (list !== null ? list.all() : [])[declaration].stmt;
            key = key2;
            node = { kind: NodeKind.Statement, value: statement };
            start = hir.stmts[statement].start;
            isProven = true;
            break matched;
          }
          case ImportSiteKindTag.ImportCall: {
            const call = kind.value;
            planned.otherLoads.push([text.enclosingModule(call), target]);
            continue;
          }
        }
        if (isRequiredForJsx(kind)) {
          const load: ModuleRef = { kind: ModuleRefKind.File, value: file };
          planned.requiredCandidates.push([load, target]);
          planned.otherLoads.push([load, target]);
          continue;
        }
        continue;
      }
      key = { kind: SiteKeyKind.Call, value: call };
      node = { kind: NodeKind.Expression, value: call };
      start = hir.exprs[call].pos;
      isProven = text.isProvenCall(site.kind, call, scan.interop.kind, runsTests);
    }
    const [referrer, position] = text.locate(node, start);
    planned.sites.push(
      new PlannedSite(
        key,
        referrer,
        target,
        isProven ? position : sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes,
        isProven,
        /* evaluates */ true,
        start,
      ),
    );
  }
  const found = file < modules.wrapped.files.length ? modules.wrapped.files.room[file] : null;
  const calls: Lasting<[ExprId, u32][]> = found !== null ? found.calls : [];
  for (const call of calls) {
    const f = ([call, index]: [ExprId, u32]): [ExprId, Pinned<InnerModule>] | null => {
      if (found === null) return null;
      return [call, found.modules[index]];
    };
    const exprId = f(call);
    if (exprId === null) continue;
    const [call2, inner] = exprId;
    const [referrer, position] = text.locate({ kind: NodeKind.Expression, value: call2 }, hir.exprs[call2].pos);
    planned.sites.push(
      new PlannedSite(
        { kind: SiteKeyKind.Call, value: call2 },
        referrer,
        /* target */ { kind: ModuleRefKind.Inner, file, callback: inner.callback },
        position,
        /* isProven */ true,
        /* evaluates */ true,
        /* start */ hir.exprs[call2].pos,
      ),
    );
  }
  const fileModules = file < modules.wrapped.files.length ? modules.wrapped.files.room[file] : null;
  const requests: Lasting<[ExprId, u32][]> = fileModules !== null ? fileModules.requests : [];
  for (const request of requests) {
    const f = ([call, index]: [ExprId, u32]): [ExprId, Pinned<InnerModule>] | null => {
      if (fileModules === null) return null;
      return [call, fileModules.modules[index]];
    };
    const exprId = f(request);
    if (exprId === null) continue;
    const [call, inner] = exprId;
    planned.sites.push(
      new PlannedSite(
        { kind: SiteKeyKind.Request, value: call },
        /* referrer */ text.enclosingModule(call),
        /* target */ { kind: ModuleRefKind.Inner, file, callback: inner.callback },
        SitePosition.Late,
        /* isProven */ true,
        /* evaluates */ true,
        /* start */ hir.exprs[call].pos,
      ),
    );
  }
  sharedSortByKey(planned.sites.all(), site => site.start, u32Cmp);
  return planned;
}

function loadingCall(site: ImportSiteKind): ExprId | null {
  "use inline";
  if (
    site.kind === ImportSiteKindTag.ImportCall ||
    site.kind === ImportSiteKindTag.Require ||
    site.kind === ImportSiteKindTag.ImportMetaRequire
  ) {
    return site.value;
  }
  return null;
}

function collectEdges(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  numbers: ModuleNumbers,
  planned: Lasting<[FileId, Pinned<FileSites>][]>,
): [Pinned<Vec<Pinned<Vec<u32>>>>, Pinned<Vec<Pinned<Vec<u32>>>>] {
  const each = pinned(new Vec<u32>());
  const all = pinned(vecOf(madeTimes(numbers.len(), (): Pinned<Vec<u32>> => each.clone())));
  const each2 = pinned(new Vec<u32>());
  const importers = pinned(vecOf(madeTimes(numbers.len(), (): Pinned<Vec<u32>> => each2.clone())));
  const add = (referrer: ModuleRef, target: ModuleRef): void => {
    const numbersReferrer = numbers.numberOf(referrer);
    const numbersTarget = numbers.numberOf(target);
    if (!(numbersReferrer !== null && numbersTarget !== null)) return;
    const x = numbersTarget >>> 0;
    if (!all.room[numbersReferrer].all().includes(x)) {
      all.room[numbersReferrer].push(numbersTarget >>> 0);
      return;
    }
  };
  for (const file of modules.compiledFiles.all()) {
    for (const request of scans.of(file).requests.all()) {
      add({ kind: ModuleRefKind.File, value: file }, request.target);
      const target = numbers.numberOf(request.target);
      if (target !== null) importers.room[target].push(file);
    }
  }
  for (const [, fileSites] of planned) {
    for (const site of fileSites.sites.all()) add(site.referrer, site.target);
    const moduleRefs = fileSites.otherLoads.all();
    for (const [referrer, target] of moduleRefs) add(referrer, target);
  }
  return [all, importers];
}

function findModulesOnCycles(edges: Lasting<Pinned<Vec<u32>>[]>): [Pinned<Vec<boolean>>, Pinned<Vec<u32>>] {
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges);
  const isOnCycle = ([module, targets]: [usize, Pinned<Vec<u32>>]): boolean => {
    if (components.room[componentOf.room[module]].length > 1) return true;
    const x = module >>> 0;
    return targets.all().includes(x);
  };
  const isOnCycle2 = pinned(new Vec<boolean>());
  isOnCycle2.reserve(edges.length);
  for (let i = 0; i < edges.length; i++) isOnCycle2.push(isOnCycle([i, edges[i]]));
  return [isOnCycle2, componentOf];
}

function findReached(edges: Lasting<Pinned<Vec<u32>>[]>, pending: Pinned<Vec<u32>>): Vec<boolean> {
  const isReached = pinned(vecOf(filled(edges.length, false)));
  while (pending.length > 0) {
    const module = pending.pop();
    const old = isReached.room[module];
    isReached.room[module] = true;
    if (!old) pending.add(edges[module].all());
  }
  return isReached.moved();
}

class FilesStartedByTestRunner implements Value {
  constructor(
    readonly startedBehindFirst: Pinned<Vec<u32>>,
    readonly reachedBySeveral: Pinned<Vec<u32>>,
  ) {}

  static find(
    edges: Lasting<Pinned<Vec<u32>>[]>,
    candidates: Lasting<[u32, u32][]>,
    started: Lasting<u32[]>,
    startedBehindFirst: Pinned<Vec<u32>>,
  ): FilesStartedByTestRunner {
    const follow = (module: u32, pending: Pinned<Vec<u32>>): void => {
      pending.add(edges[module].all());
      const first = partitionPoint(candidates, 0, candidates.length, load => load[0] < module);
      for (let i = first; i < candidates.length; i++) {
        const candidate = candidates[i];
        if (candidate[0] !== module) break;
        pending.push(candidate[1]);
      }
    };
    const firstToReach = pinned(vecOf<u32>(filled<u32>(edges.length, NOBODY)));
    const isReachedBySeveral = pinned(vecOf(filled(edges.length, false)));
    const reachedBySeveral = pinned(new Vec<u32>());
    const pending = pinned(new Vec<u32>());
    const reachedAgain = pinned(new Vec<u32>());
    for (let number = 0; number < started.length; number++) {
      const file = started[number];
      pending.push(file);
      while (pending.length > 0) {
        const module = pending.pop();
        if (firstToReach.room[module] === NOBODY) {
          firstToReach.room[module] = number >>> 0;
          follow(module, pending);
        } else if (firstToReach.room[module] !== number >>> 0) {
          reachedAgain.push(module);
        }
      }
      while (reachedAgain.length > 0) {
        const module = reachedAgain.pop();
        const old = isReachedBySeveral.room[module];
        isReachedBySeveral.room[module] = true;
        if (!old) {
          reachedBySeveral.push(module);
          follow(module, reachedAgain);
        }
      }
    }
    return new FilesStartedByTestRunner(startedBehindFirst, reachedBySeveral);
  }

  findReached(edges: Lasting<Pinned<Vec<u32>>[]>, pending: Pinned<Vec<u32>>): Vec<boolean> {
    pending.retain(module => searchBy(this.startedBehindFirst.all(), x => orderOf(x, module)) instanceof ThrownUsize);
    pending.add(this.reachedBySeveral.all());
    const isReached = pinned(findReached(edges, pending));
    for (const file of this.startedBehindFirst.all()) isReached.room[file] = true;
    return isReached.moved();
  }
}

const NOBODY: u32 = 0xffffffff;

function findProgramCode(input: Pinned<BindInput>, scans: Pinned<Scans>, modules: Pinned<ModuleSet>, numbers: ModuleNumbers): Vec<boolean> {
  const isCode = pinned(vecOf(filled(numbers.len(), false)));
  for (const file of modules.compiledFiles.all()) {
    const holds =
      input.sources.kind(file).kind === SourceKindTag.Program &&
      holdsFor(scans.of(file).interop.kind, kind => kind === ModuleKind.SourceText || kind === ModuleKind.CommonJs);
    isCode.room[file] = holds;
  }
  for (const entryPoint of input.sources.getEntryPoints()) {
    if (entryPoint.kind === EntryPointKind.Library) isCode.room[entryPoint.file] = false;
  }
  const innerModules = numbers.getInnerModules();
  for (const [file, callback] of innerModules) {
    const number = numbers.numberOf({ kind: ModuleRefKind.Inner, file, callback });
    isCode.room[number!] = isCode.room[file];
  }
  return isCode.moved();
}

class LoadsSeenByProgram implements Value {
  constructor(
    readonly isLoadedByLoader: Pinned<Vec<boolean>>,
    readonly isRequiredDuringLoad: Pinned<Vec<boolean>>,
    readonly mayFailInRequire: Pinned<Vec<boolean>>,
    readonly isImportableDuringEvaluation: Pinned<Vec<boolean>>,
  ) {}
}

function findLoadsSeenByProgram(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  numbers: ModuleNumbers,
  edges: Lasting<Pinned<Vec<u32>>[]>,
  isCodeOfProgram: Lasting<boolean[]>,
  planned: Lasting<[FileId, Pinned<FileSites>][]>,
  foundByMadeNames: Lasting<[FileId, FileId][]>,
): LoadsSeenByProgram {
  const count = isCodeOfProgram.length;
  const seen = new LoadsSeenByProgram(
    /* isLoadedByLoader */ vecOf<boolean>(filled<boolean>(count, false)),
    /* isRequiredDuringLoad */ vecOf<boolean>(filled<boolean>(count, false)),
    /* mayFailInRequire */ vecOf<boolean>(filled<boolean>(count, false)),
    /* isImportableDuringEvaluation */ vecOf<boolean>(filled<boolean>(count, false)),
  );
  const kindOf2 = (module: ModuleRef): [FileId, ModuleKind] | null => {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (isCodeOfProgram[file]) return [file, scans.of(file).interop.kind];
    }
    return null;
  };
  const all = modules.compiledFiles.all();
  const imports = pinned(new Vec<[u32, u32]>());
  for (const part of all) {
    const kind = kindOf2({ kind: ModuleRefKind.File, value: part });
    if (kind === null) continue;
    if (kind[1] !== ModuleKind.SourceText) continue;
    const importer = kind[0];
    for (const request of scans.of(importer).requests.all()) {
      const f = (request: Pinned<RequestDraft>): [FileId, [FileId, ModuleKind]] | null => {
        const kind = kindOf2(request.target);
        if (kind === null) return null;
        return [importer, kind];
      };
      const fileId = f(request);
      if (fileId === null) continue;
      const known = fileId[1];
      if (known[1] !== ModuleKind.CommonJs) continue;
      imports.push([fileId[0], fileId[1][0]]);
    }
  }
  for (const [file, fileSites] of planned) {
    const moduleRefs = fileSites.otherLoads.all();
    if (
      scans.of(file).interop.kind === ModuleKind.CommonJs &&
      moduleRefs.some(x => equalsModuleRef(x[1], { kind: ModuleRefKind.File, value: file }))
    )
      seen.isImportableDuringEvaluation.room[file] = true;
  }
  if (imports.length === 0) return seen;
  let cows: Cow<Lasting<Pinned<Vec<u32>>[]>, Pinned<Vec<Pinned<Vec<u32>>>>> = { kind: CowKind.Borrowed, value: edges };
  for (const [asker, found] of foundByMadeNames) {
    if (cows.kind === CowKind.Borrowed) {
      const it = cows.value;
      cows = { kind: CowKind.Owned, value: pinned(vecOf(it.map(x => pinned(x.clone())))) } as Cow<
        Lasting<Pinned<Vec<u32>>[]>,
        Pinned<Vec<Pinned<Vec<u32>>>>
      >;
    }
    if (cows.kind === CowKind.Borrowed) unreachable();
    cows.value.room[asker].push(found);
  }
  const edges3 = cowDeref<Pinned<Vec<u32>>>(cows);
  const importsAll = imports.all();
  const imported = pinned(new Vec<u32>());
  imported.reserve(importsAll.length);
  for (const [, file] of importsAll) imported.push(file);
  const runsDuringLoad = pinned(findReached(edges3, imported));
  const caught = pinned(new Vec<u32>());
  for (const [, fileSites] of planned) {
    const plannedSites = fileSites.sites.all();
    const moduleRefs = fileSites.requiredCandidates.all();
    for (const plannedSite of plannedSites) {
      if (plannedSite.position !== SitePosition.Late) continue;
      const f = (target: ModuleRef): u32 | null => {
        const kind = kindOf2(target);
        if (kind === null) return null;
        return kind[0];
      };
      const f2 = f(plannedSite.target);
      if (f2 === null) continue;
      caught.push(f2);
    }
    for (const moduleRef of moduleRefs) {
      const f = (target: ModuleRef): u32 | null => {
        const kind = kindOf2(target);
        if (kind === null) return null;
        return kind[0];
      };
      const f2 = f(moduleRef[1]);
      if (f2 === null) continue;
      caught.push(f2);
    }
  }
  const runsIfCaught = pinned(findReached(edges3, caught));
  for (const [, file] of imports.all()) seen.mayFailInRequire.room[file] = runsIfCaught.room[file];
  let componentOf: Pinned<Vec<u32>> | null = null;
  const componentsThatLeadBack = pinned(new Vec<u32>());
  const componentsImportedBack = pinned(new Vec<u32>());
  const filesImportedBack = pinned(new Vec<u32>());
  for (const item of planned) {
    const [file, fileSites] = item;
    if (scans.of(file).interop.kind === ModuleKind.CommonJs) {
      let required: Pinned<HashSet<[ModuleRef, ModuleRef], typeof OfModuleRefAndModuleRef>> | null = null;
      for (const load of fileSites.otherLoads.all()) {
        const [referrer, target] = load;
        const fileId = kindOf2(target);
        if (fileId === null) continue;
        const [fileIdTarget, kind] = fileId;
        if (kind !== ModuleKind.SourceText && (kind as ModuleKind) !== ModuleKind.CommonJs) continue;
        const numbersReferrer = numbers.numberOf(referrer);
        if (numbersReferrer === null) continue;
        if (!runsDuringLoad.room[numbersReferrer]) continue;
        if (componentOf === null) componentOf = stronglyConnectedComponents(edges3)[0];
        if (componentOf.room[numbersReferrer] !== componentOf.room[fileIdTarget]) continue;
        if (kind === ModuleKind.SourceText) {
          componentsImportedBack.push(componentOf.room[numbersReferrer]);
          continue;
        }
        if (required === null) {
          const moduleRefs = fileSites.requiredCandidates.all();
          const set = pinned(HashSet.default2<[ModuleRef, ModuleRef], typeof OfModuleRefAndModuleRef>(OfModuleRefAndModuleRef));
          for (const value of moduleRefs) set.insert(value);
          required = set;
        }
        const required2 = required;
        if (!required2.has(load)) {
          filesImportedBack.push(fileIdTarget);
        }
      }
    }
    const first = partitionPoint(
      foundByMadeNames,
      0,
      foundByMadeNames.length,
      (found: [FileId, FileId]): boolean => fileIdCmp(found[0], file) < 0,
    );
    const plannedSites = fileSites.sites.all();
    const moduleRefs = fileSites.requiredCandidates.all();
    const vec = pinned(new Vec<[ModuleRef, ModuleRef]>());
    for (const plannedSite of plannedSites) vec.push([plannedSite.referrer, plannedSite.target]);
    vec.add(moduleRefs);
    for (let i = first; i < foundByMadeNames.length; i++) {
      const found = foundByMadeNames[i];
      if (found[0] !== file) break;
      vec.push([
        { kind: ModuleRefKind.File, value: found[0] },
        { kind: ModuleRefKind.File, value: found[1] },
      ]);
    }
    const vecModuleRefs = vec.all();
    for (const [referrer, target] of vecModuleRefs) {
      const kind = kindOf2(target);
      if (!(kind !== null && kind[1] === ModuleKind.SourceText)) continue;
      const target2 = kind[0];
      const numbersReferrer = numbers.numberOf(referrer);
      if (numbersReferrer === null) continue;
      if (!runsDuringLoad.room[numbersReferrer]) continue;
      seen.isRequiredDuringLoad.room[target2] = true;
      if (scans.of(file).interop.kind !== ModuleKind.CommonJs) continue;
      if (componentOf === null) componentOf = stronglyConnectedComponents(edges3)[0];
      if (componentOf.room[numbersReferrer] === componentOf.room[target2]) componentsThatLeadBack.push(componentOf.room[numbersReferrer]);
    }
  }
  const componentOf2 = componentOf;
  if (componentOf2 === null) return seen;
  for (const [importer, file] of imports.all()) {
    const item = componentOf2.room[file];
    const more = componentsImportedBack.all().includes(item) && componentOf2.room[importer] === componentOf2.room[file];
    seen.isImportableDuringEvaluation.room[file] ||= more;
  }
  for (const file of filesImportedBack.all()) seen.isImportableDuringEvaluation.room[file] = true;
  if (componentsThatLeadBack.length === 0) return seen;
  const leadsBack = (module: usize): boolean => {
    const item = componentOf2.room[module];
    return componentsThatLeadBack.all().includes(item);
  };
  const each = pinned(new Vec<u32>());
  const askers = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
  const asks = (referrer: ModuleRef, target: ModuleRef): void => {
    const numbersReferrer = numbers.numberOf(referrer);
    const numbersTarget = numbers.numberOf(target);
    if (numbersReferrer !== null && numbersTarget !== null) {
      askers.room[numbersTarget].push(numbersReferrer >>> 0);
      return;
    }
  };
  for (const file of modules.compiledFiles.all()) {
    for (const request of scans.of(file).requests.all()) asks({ kind: ModuleRefKind.File, value: file }, request.target);
  }
  for (const item of planned) {
    const file = item[0];
    const fileSites = item[1] as Pinned<FileSites>;
    const first = partitionPoint(
      foundByMadeNames,
      0,
      foundByMadeNames.length,
      (found: [FileId, FileId]): boolean => fileIdCmp(found[0], file) < 0,
    );
    const plannedSites = fileSites.sites.all();
    const moduleRefs = fileSites.requiredCandidates.all();
    for (const plannedSite of plannedSites) asks(plannedSite.referrer, plannedSite.target);
    for (const [referrer, target] of moduleRefs) asks(referrer, target);
    until: {
      for (let i = first; i < foundByMadeNames.length; i++) {
        const found = foundByMadeNames[i];
        if (found[0] !== file) break until;
        const referrer: ModuleRef = { kind: ModuleRefKind.File, value: found[0] };
        const target: ModuleRef = { kind: ModuleRefKind.File, value: found[1] };
        asks(referrer, target);
      }
    }
  }
  const pending = pinned(new Vec<u32>());
  for (let item = 0; item < count; item++) {
    if (!leadsBack(item)) continue;
    pending.push(item >>> 0);
  }
  const comesToCycle = pinned(findReached(askers.all(), pending));
  for (const item of all) {
    const kind = kindOf2({ kind: ModuleRefKind.File, value: item });
    if (kind === null) continue;
    const file = kind[0];
    seen.isLoadedByLoader.room[file] = comesToCycle.room[file];
  }
  for (const import2 of imports.all()) {
    const importer = import2[0];
    const file = import2[1] as u32;
    const more = leadsBack(file) && componentOf2.room[importer] === componentOf2.room[file];
    seen.isImportableDuringEvaluation.room[file] ||= more;
  }
  return seen;
}

/** The files whose loads come to statements that ask for a data file under several types. */
function findMultipleTypeImporters(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
): Pinned<Vec<boolean>> | null {
  const typed = pinned(HashMap.default2<FileId, Pinned<Vec<[u8, u32]>>, typeof OfFileId>(OfFileId));
  for (const item of modules.leftToLoader.all()) {
    const importer = item[0][0];
    const asked = item[0][2];
    const file = item[1];
    if (asked !== null) {
      const x = typed.getOrInsertWith(file, () => new Vec<[u8, u32]>());
      x.push([asked, importer]);
    }
  }
  typed.retain_2((given: FileId, statements: Pinned<Vec<[u8, u32]>>): boolean => {
    return statements.all().some(x => x[0] !== statements.room[0][0]);
  });
  if (typed.rows.keys.length === 0) return null;
  const count = input.files.modules.length;
  const each = pinned(new Vec<u32>());
  const loaders = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
  for (const loader of modules.compiledFiles.all()) {
    const scan = scans.of(loader);
    const scannedSites = scan.sites.all();
    const requestDrafts = scan.requests.all();
    const moduleRefs = scan.candidates.all();
    for (const requestDraft of requestDrafts) {
      const loaded = requestDraft.target;
      const moduleBehind = modules.moduleBehind(loaded);
      if (!(moduleBehind.kind === ModuleRefKind.File || moduleBehind.kind === ModuleRefKind.Facade)) continue;
      const moduleBehindLoaded = moduleBehind.value;
      loaders.room[moduleBehindLoaded].push(loader);
    }
    for (const loaded of scannedSites) {
      const moduleRef = loaded.kind === ScannedSiteKind.Module ? loaded.value : null;
      if (moduleRef === null) continue;
      const moduleBehind = modules.moduleBehind(moduleRef);
      if (!(moduleBehind.kind === ModuleRefKind.File || moduleBehind.kind === ModuleRefKind.Facade)) continue;
      const moduleBehindLoaded = moduleBehind.value;
      loaders.room[moduleBehindLoaded].push(loader);
    }
    for (const loaded of moduleRefs) {
      const moduleBehind = modules.moduleBehind(loaded);
      if (!(moduleBehind.kind === ModuleRefKind.File || moduleBehind.kind === ModuleRefKind.Facade)) continue;
      const moduleBehindLoaded = moduleBehind.value;
      loaders.room[moduleBehindLoaded].push(loader);
    }
  }
  const reachesSeveral = pinned(vecOf(filled(count, false)));
  const all = typed.rows.values.all();
  const iterator: Pinned<ValuesMut<FileId, Pinned<Vec<[u8, u32]>>, Pinned<Vec<[u8, u32]>>>> = new ValuesMut<
    FileId,
    Pinned<Vec<[u8, u32]>>,
    Pinned<Vec<[u8, u32]>>
  >(all);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const statements = left[0];
    sortPart(statements.room, 0, statements.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    const reachesOne = pinned(vecOf(filled(count, false)));
    for (const ofType of chunkByList(statements.all(), (a: [u8, u32], b: [u8, u32]): boolean => a[0] === b[0])) {
      const pending = pinned(new Vec<u32>());
      pending.reserve(ofType.length);
      for (const item of ofType) pending.push(item[1]);
      const comes = pinned(findReached(loaders.all(), pending));
      const all = comes.all();
      for (let i = 0; i < all.length; i++) {
        if (!all[i]) continue;
        const old = reachesOne.room[i];
        reachesOne.room[i] = true;
        reachesSeveral.room[i] ||= old;
      }
    }
  }
  return reachesSeveral;
}

function findPrefixRoots(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  isCodeOfProgram: Lasting<boolean[]>,
  planned: Lasting<[FileId, Pinned<FileSites>][]>,
): Vec<FileId> {
  const all = input.sources.getEntryPoints();
  const loaders = modules.leftToLoader.all();
  const roots = pinned(new Vec<u32>());
  const vec = pinned(new Vec<ModuleRef>());
  for (const item of all) vec.push({ kind: ModuleRefKind.File, value: item.file });
  for (const [, fileSites] of planned) {
    const plannedSites = fileSites.sites.all();
    const moduleRefs = fileSites.otherLoads.all();
    for (const plannedSite of plannedSites) vec.push(plannedSite.target);
    for (const moduleRef of moduleRefs) vec.push(moduleRef[1]);
  }
  for (const loader of loaders) vec.push({ kind: ModuleRefKind.File, value: loader[1] });
  for (const item of vec.all()) {
    const fileId = item.kind === ModuleRefKind.File && isCodeOfProgram[item.value] ? item.value : null;
    if (fileId === null) continue;
    if (scans.of(fileId).interop.kind !== ModuleKind.SourceText) continue;
    roots.push(fileId);
  }
  sharedSortUnstable<FileId>(roots.all(), u32Cmp);
  roots.dedup((x, y) => x === y);
  return roots.moved();
}

export function computeOrder(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
): [EvaluationOrder, Pinned<PlannedSites>] {
  const files = input.files;
  const fileCount = files.modules.length;
  const numbers = ModuleNumbers.new(fileCount, vecOf<[u32, u32]>(modules.getInnerModules().slice()));
  const all = modules.compiledFiles.all();
  const planned = mappedList<u32, [u32, Pinned<FileSites>]>(all, item => [item, FileSites.default()]);
  forEachMut<[FileId, Pinned<FileSites>]>(planned.all(), input.inParallel, (given: Ref<[FileId, Pinned<FileSites>]>): void => {
    const fileSites = given.value[1];
    fileSites.become(planFileSites(files, scans.of(given.value[0]), modules, given.value[0], input.runsTests));
  });
  const [edges, importers]: [Pinned<Vec<Pinned<Vec<u32>>>>, Pinned<Vec<Pinned<Vec<u32>>>>] = collectEdges(
    scans,
    modules,
    numbers,
    planned.all(),
  );
  const isCodeOfProgram = pinned(findProgramCode(input, scans, modules, numbers));
  const needsLoaderItself = (given: FileId): boolean => {
    const scan = scans.of(given);
    const requestDrafts = scan.requests.all();
    return (
      (scan.interop.kind === ModuleKind.SourceText && filesAnalysis(files, given).hasLiveTopLevelAwait) ||
      requestDrafts.some(x => x.phase === ImportPhase.Defer || modules.isUncompiledCode(x.target))
    );
  };
  const modulesAll = modules.compiledFiles.all();
  const pending = pinned(new Vec<u32>());
  for (const item of modulesAll) {
    if (!needsLoaderItself(item)) continue;
    pending.push(item);
  }
  const needsLoader = pinned(findReached(importers.all(), pending));
  const fileSitess = planned.all();
  const plannedFileSitess = planned.all();
  const fileSitess2 = planned.all();
  const entryPoints = input.sources.getEntryPoints();
  const textsThatSpellFiles = findTextsThatSpellFiles(input, modules);
  const textThatSpellsFiles: Lasting<Pinned<Vec<TextThatSpellsFile>>[]> = textsThatSpellFiles !== null ? [textsThatSpellFiles] : [];
  const isEveryFileFound = isEveryFileFoundByName(input, modules);
  const all2 = modules.compiledFiles.all();
  const isEsModule = (given: FileId): boolean => isCodeOfProgram.room[given] && scans.of(given).interop.kind === ModuleKind.SourceText;
  const esModulesFoundByName = pinned(new Vec<u32>());
  for (const entryPoint of entryPoints) {
    const kind = entryPoint.kind;
    if (!!(kind === EntryPointKind.Main || kind === EntryPointKind.Library)) continue;
    if (!isEsModule(entryPoint.file)) continue;
    esModulesFoundByName.push(entryPoint.file);
  }
  for (const part of textThatSpellsFiles) {
    for (const item of part.all()) {
      if (!isEsModule(item.spelled)) continue;
      esModulesFoundByName.push(item.spelled);
    }
  }
  for (const item of all2) {
    if (!isEveryFileFound) continue;
    if (!isCodeOfProgram.room[item]) continue;
    if (!isEsModule(item)) continue;
    esModulesFoundByName.push(item);
  }
  const numberOf2 = (target: ModuleRef): u32 | null => {
    const numberOf = numbers.numberOf(target);
    if (numberOf === null) return null;
    return numberOf >>> 0;
  };
  const runnerStartsEachOnce = input.runnerStartsEntryPoints && !input.entryPointsRunAgain;
  const filesEntryPoints = files.codeGraph.entryPoints;
  const foundByLoad = pinned(new Vec<u32>());
  foundByLoad.reserve(Math.max(filesEntryPoints.length - input.writtenEntryPointCount, 0));
  for (let i = input.writtenEntryPointCount; i < filesEntryPoints.length; i++) foundByLoad.push(filesEntryPoints[i]);
  sortPart(foundByLoad.room, 0, foundByLoad.length, (x, y) => orderOf(x, y));
  const isStarted = (kind: EntryPointKind, file: FileId): boolean => {
    switch (kind) {
      case EntryPointKind.Main:
        return true;
      case EntryPointKind.Additional:
        return runnerStartsEachOnce && searchBy(foundByLoad.all(), x => orderOf(x, file)) instanceof ThrownUsize;
      default:
        return false;
    }
  };
  const isSpelled = (file: FileId): boolean => {
    const textThatSpellsFiles: Lasting<Pinned<Vec<TextThatSpellsFile>>[]> = textsThatSpellFiles !== null ? [textsThatSpellFiles] : [];
    let found: boolean = false;
    outer: for (const part of textThatSpellsFiles) {
      for (const item of part.all()) {
        if (item.spelled === file) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  };
  const inputEntryPoints = input.sources.getEntryPoints();
  const startedBehindFirst = pinned(new Vec<u32>());
  for (const inputEntryPoint of inputEntryPoints) {
    if (!isStarted(inputEntryPoint.kind, inputEntryPoint.file)) continue;
    if (!(inputEntryPoint.kind === EntryPointKind.Additional && !isEveryFileFound && !isSpelled(inputEntryPoint.file))) continue;
    startedBehindFirst.push(inputEntryPoint.file);
  }
  sortPart(startedBehindFirst.room, 0, startedBehindFirst.length, (x, y) => orderOf(x, y));
  const started = pinned(new Vec<u32>());
  for (const inputEntryPoint of inputEntryPoints) {
    if (!isStarted(inputEntryPoint.kind, inputEntryPoint.file)) continue;
    started.push(inputEntryPoint.file);
  }
  const fileSitess3 = planned.all();
  const candidates = pinned(new Vec<[u32, u32]>());
  for (const part of fileSitess3) {
    for (const requiredCandidate of part[1].requiredCandidates.all()) {
      const f = ([referrer, target]: [ModuleRef, ModuleRef]): [u32, u32] | null => {
        const numberOf22 = numberOf2(referrer);
        if (numberOf22 === null) return null;
        const numberOf23 = numberOf2(target);
        if (numberOf23 === null) return null;
        return [numberOf22, numberOf23];
      };
      const requiredCandidateF = f(requiredCandidate);
      if (requiredCandidateF === null) continue;
      candidates.push(requiredCandidateF);
    }
  }
  sortPart(candidates.room, 0, candidates.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const startedByRunner = FilesStartedByTestRunner.find(edges.all(), candidates.all(), started.all(), startedBehindFirst);
  const vec = pinned(new Vec<u32>());
  const vec2 = pinned(new Vec<ModuleRef>());
  for (const [, fileSites] of fileSitess) {
    for (const site of fileSites.sites.all()) {
      if (site.position !== SitePosition.Late) continue;
      vec2.push(site.target);
    }
  }
  for (const part of fileSitess2) {
    for (const requiredCandidate of part[1].requiredCandidates.all()) vec2.push(requiredCandidate[1]);
  }
  for (const entryPoint of entryPoints) {
    const kind = entryPoint.kind;
    if (!!(kind === EntryPointKind.Main || kind === EntryPointKind.Library)) continue;
    vec2.push({ kind: ModuleRefKind.File, value: entryPoint.file });
  }
  for (const part of textThatSpellsFiles) {
    for (const item of part.all()) vec2.push({ kind: ModuleRefKind.File, value: item.spelled });
  }
  for (const item of all2) {
    if (!isEveryFileFound) continue;
    if (!isCodeOfProgram.room[item]) continue;
    vec2.push({ kind: ModuleRefKind.File, value: item });
  }
  for (const item of vec2.all()) {
    const numberOf22 = numberOf2(item);
    if (numberOf22 === null) continue;
    vec.push(numberOf22);
  }
  const isRequiredAtAnyTime = pinned(startedByRunner.findReached(edges.all(), vec));
  const linkedLate = pinned(new Vec<u32>());
  for (const part of plannedFileSitess) {
    for (const otherLoad of part[1].otherLoads.all()) {
      const numberOf22 = numberOf2(otherLoad[1]);
      if (numberOf22 === null) continue;
      linkedLate.push(numberOf22);
    }
  }
  for (const entryPoint of entryPoints) {
    const kind = entryPoint.kind;
    if (!!(kind === EntryPointKind.Main || kind === EntryPointKind.Library)) continue;
    const numberOf22 = numberOf2({ kind: ModuleRefKind.File, value: entryPoint.file });
    if (numberOf22 === null) continue;
    linkedLate.push(numberOf22);
  }
  for (const part of textThatSpellsFiles) {
    for (const item of part.all()) {
      const numberOf22 = numberOf2({ kind: ModuleRefKind.File, value: item.spelled });
      if (numberOf22 === null) continue;
      linkedLate.push(numberOf22);
    }
  }
  for (const item of all2) {
    if (!isEveryFileFound) continue;
    if (!isCodeOfProgram.room[item]) continue;
    const numberOf22 = numberOf2({ kind: ModuleRefKind.File, value: item });
    if (numberOf22 === null) continue;
    linkedLate.push(numberOf22);
  }
  const linkedLateAll = linkedLate.all();
  const vec3 = pinned(new Vec<u32>());
  vec3.add(linkedLateAll);
  for (const [, fileSites] of fileSitess) {
    for (const site of fileSites.sites.all()) {
      if (site.position !== SitePosition.Late) continue;
      const numberOf22 = numberOf2(site.target);
      if (numberOf22 === null) continue;
      vec3.push(numberOf22);
    }
  }
  const isExposed = pinned(startedByRunner.findReached(edges.all(), vec3));
  const [isOnCycle, componentOf]: [Pinned<Vec<boolean>>, Pinned<Vec<u32>>] = findModulesOnCycles(edges.all());
  const isOnCycleAll = isOnCycle.all();
  const isExposedAll = isExposed.all();
  const count = Math.min(isOnCycleAll.length, isExposedAll.length);
  const isHalf = pinned(new Vec<boolean>());
  isHalf.reserve(count);
  for (let i = 0; i < count; i++) isHalf.push(isOnCycleAll[i] || isExposedAll[i]);
  const waits = needsLoader.all().some(other => other === true);
  const importersAll = importers.all();
  const isHalfAll = isHalf.all();
  const count2 = Math.min(importersAll.length, isHalfAll.length);
  const isHalfAtLink = pinned(new Vec<boolean>());
  isHalfAtLink.reserve(count2);
  for (let i = 0; i < count2; i++) {
    const importers = importersAll[i];
    const half = isHalfAll[i];
    isHalfAtLink.push(half && (waits || importers.all().some(x => isHalf.room[x])));
  }
  for (const target of linkedLate.all()) isHalfAtLink.room[target] = true;
  const findsMainByName = modules.runsCodeOutOfSight || (textsThatSpellFiles !== null && programLoadsByNameThatNoPatternHolds(input));
  for (const entry of input.sources.getEntryPoints()) {
    if (!(entry.kind === EntryPointKind.Main && findsMainByName)) continue;
    isHalf.room[entry.file] = true;
  }
  const prefixRoots = pinned(findPrefixRoots(input, scans, modules, isCodeOfProgram.all(), planned.all()));
  const textsBesideEveryFile = isEveryFileFound ? takeOrListTextsThatSpellFiles(input, modules) : null;
  const texts = textsThatSpellFiles !== null ? textsThatSpellFiles.all() : null;
  const texts2 = texts !== null ? texts : textsBesideEveryFile !== null ? textsBesideEveryFile.all() : null;
  const fileSitess4 = planned.all();
  const textThatSpellsFiles2: Lasting<TextThatSpellsFile[]> = texts2 !== null ? texts2 : [];
  const found = mappedList<TextThatSpellsFile, [u32, u32]>(textThatSpellsFiles2, item => [item.writtenIn, item.spelled]);
  for (const file of fileSitess4) {
    if (!file[1].requiresByUnknownNameInBody) continue;
    const file2 = file[0];
    for (const item of esModulesFoundByName.all()) found.push([file2, item]);
  }
  sortPart(found.room, 0, found.length, (x, y) => fileIdCmp(x[0], y[0]) || fileIdCmp(x[1], y[1]));
  found.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const loads = findLoadsSeenByProgram(scans, modules, numbers, edges.all(), isCodeOfProgram.all(), planned.all(), found.all());
  const defersCyclesToLoader = loads.isLoadedByLoader.all().some(other => other === true);
  const comes = findMultipleTypeImporters(input, scans, modules);
  if (comes !== null) {
    const all = loads.isLoadedByLoader.all();
    const comesAll = comes.all();
    const isCodeOfProgramAll = isCodeOfProgram.all();
    const count = Math.min(comesAll.length, isCodeOfProgramAll.length);
    const count2 = Math.min(all.length, count);
    for (let i = 0; i < count2; i++) {
      const comes = comesAll[i];
      const isCode = isCodeOfProgramAll[i];
      all[i] ||= comes && isCode;
    }
  }
  const makesValuesAtLoad2 = pinned(vecOf(filled(fileCount, false)));
  const isImportedAsEsModule = pinned(vecOf(filled(fileCount, false)));
  for (const file of modules.compiledFiles.all()) {
    makesValuesAtLoad2.room[file] =
      scans.of(file).interop.kind === ModuleKind.Data && moduleKeysMakesValuesAtLoad(input.sources.loader(file));
    const next = filesIsImportedAsEsModule(files, file);
    isImportedAsEsModule.room[file] = next;
  }
  const fileSitess5 = planned.all();
  const isFoundByLoad = pinned(vecOf(filled(fileCount, false)));
  const entryPoints2 = files.codeGraph.entryPoints;
  for (let i = input.writtenEntryPointCount; i < entryPoints2.length; i++) {
    const file = entryPoints2[i];
    isFoundByLoad.room[file] = true;
  }
  const entryPoints3 = input.sources.getEntryPoints();
  const isRequired = pinned(vecOf(filled(fileCount, false)));
  for (const [, fileSites] of fileSitess5) {
    const plannedSites = fileSites.sites.all();
    const moduleRefs = fileSites.requiredCandidates.all();
    for (const plannedSite of plannedSites) {
      const target = plannedSite.target;
      if (target.kind === ModuleRefKind.File) {
        const target2 = target.value;
        isRequired.room[target2] = true;
      }
    }
    for (const [, target] of moduleRefs) {
      const moduleRef = target as ModuleRef;
      if (moduleRef.kind === ModuleRefKind.File) {
        const target = moduleRef.value;
        isRequired.room[target] = true;
      }
    }
  }
  for (const target of entryPoints3) {
    const kind = target.kind;
    if (!!(kind === EntryPointKind.Main || kind === EntryPointKind.Library)) continue;
    if (!(!input.runnerStartsEntryPoints || isFoundByLoad.room[target.file])) continue;
    const target2: ModuleRef = { kind: ModuleRefKind.File, value: target.file };
    if (target2.kind === ModuleRefKind.File) {
      const target = target2.value;
      isRequired.room[target] = true;
    }
  }
  const prefixRootsAll = prefixRoots.all();
  const requiredPrefixRoots = pinned(new Vec<u32>());
  for (const item of prefixRootsAll) {
    if (!isRequired.room[item]) continue;
    requiredPrefixRoots.push(item);
  }
  const parts = pinned(
    new OrderParts(
      numbers,
      isCodeOfProgram.moved(),
      isHalf.moved(),
      componentOf.moved(),
      isRequiredAtAnyTime.moved(),
      loads.isLoadedByLoader.moved(),
      loads.isImportableDuringEvaluation.moved(),
      makesValuesAtLoad2.moved(),
      isImportedAsEsModule.moved(),
      prefixRoots.moved(),
      requiredPrefixRoots.moved(),
      textsThatSpellFiles,
    ),
  );
  const order = new EvaluationOrder(parts, isOnCycle, isHalfAtLink, needsLoader, defersCyclesToLoader);
  const each = pinned(new Vec<Pinned<PlannedSite>>());
  const madeTimes2 = pinned(
    vecOf(madeTimes(fileCount, (): Pinned<Vec<Pinned<PlannedSite>>> => vecOf(each.all().map(x => pinned(x.copy()))))),
  );
  const each2 = pinned(new Vec<[ModuleRef, ModuleRef]>());
  const sites = pinned(
    new PlannedSites(madeTimes2.moved(), vecOf(madeTimes(fileCount, (): Pinned<Vec<[ModuleRef, ModuleRef]>> => each2.clone()))),
  );
  const fileSitess6 = planned.all();
  for (const [file, fileSites] of fileSitess6) {
    for (const site of fileSites.sites.all()) site.evaluates = order.canEvaluate(modules, site.referrer, site.target);
    sites.byFile.room[file] = fileSites.sites;
    const candidates = fileSites.requiredCandidates;
    candidates.retain(([referrer, target]: [ModuleRef, ModuleRef]): boolean => {
      return order.canEvaluate(modules, referrer, target);
    });
    sites.candidatesByFile.room[file] = candidates;
  }
  return [order, sites];
}
