"use on demand";
"use among threads";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, both } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { Vec, filled, madeTimes, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { ModuleObjectOwner, ModuleObjectUseKind, type ResolvedBuiltins } from "../builtins/resolve.ts";
import { forEachMut } from "../ir/parallel.ts";
import { type KnownFunction, KnownReferenceKind } from "../known-helpers/find.ts";
import { Helper, Shape as KnownHelpersPublishedShape, shapeHelper } from "../known-helpers/published.ts";
import { Quiet } from "../known-helpers/quiet.ts";
import { SourceKindTag, parsedSource } from "../load/sources.ts";
import { type ExportUse, type ModuleExport, type SyntheticExportId, syntheticExportIdCmp } from "./bindings.ts";
import { Facades, type UnnumberedCheck, collectSeenNamespaces } from "./commonjs-exports/facades.ts";
import { type InlineStar, InlineStarInput, findInlineStars, readListOfNames } from "./commonjs-exports/inline-star.ts";
import {
  type ExportsSummary,
  StoredNameKind,
  storedNameStatement,
  summarizeFile,
  summarizeInnerModules,
} from "./commonjs-exports/summary.ts";
import { type ExportTables, ResolutionKind } from "./exports.ts";
import type { ModuleFailureId, NumberedFailures } from "./failures.ts";
import { find2, find_SymU32, retainUsedExports } from "./graph.ts";
import { type FileImports, type PendingBinding, PendingBindingKind } from "./imports.ts";
import { type BindInput, findLibraryFiles } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { findOutermostTypeAssertion } from "./namespace-members.ts";
import { FileText, SitePosition, sitePositionCmp } from "./order.ts";
import { type Member, MemberKind, type ModuleRef, ModuleRefKind, OfModuleRef, Shape as ModulesPlanShape, equalsModuleRef } from "./plan.ts";
import { type FileScan, type ScannedSite, ScannedSiteKind, type Scans } from "./requests.ts";
import type { SyntheticExports } from "./synthetic-exports.ts";
import { type InnerModule, InnerModuleKind, type WrappedModules } from "./wrapped.ts";
import { DescribedPartKind, WrittenDescriptor } from "./written-descriptor.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind, SyntheticExportRule } from "../../codegen/aot-schema.ts";
import { fileIdAndExprIdCmpOrd2, fileIdAndFnIdCmpOrd2, fileIdAndStmtIdCmpOrd2, u32AndU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import { OfModuleRefAndU32 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Interner, KNOWN_default, OfU32, type SemaAtom, atomIsSome, esModule } from "../../sema/atom.ts";
import {
  AssignmentTargetKind,
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  ScopeKindTag,
  type SymbolId,
  getValueOfParent,
  scopeIdIsSome,
  symbolIdCmp,
  symbolIdIsSome,
} from "../../sema/bind/index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  type CodeUnit,
  CodeUnitKind,
  CommonJsVariable,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  equalsBinding,
} from "../../sema/bind/runtime.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { type Constant, ConstantKind, type Decisions, FoldedValueKind, equalsConstant } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  EXPORT_ASSIGNMENT,
  EXPR_ID_NONE,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  OfCallId,
  OfExprId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInIdAt,
  importSpecIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdCmp,
  stmtIdFrom,
} from "../../sema/hir.ts";
import { type MemberKey, MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { redeclaresWhatWrapperHandsIn } from "../../sema/import-sites/wrapper-variables.ts";
import { ThisPositions } from "../../sema/module-format/this-of-file.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, Sym, fileIdCmp, symCmp } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import { sharedSortByKey, sharedSortUnstable5, sharedSortUnstableByKey } from "../../sema/util.ts";

function equalsAccessKind(accessKind: AccessKind, accessKind2: AccessKind): boolean {
  switch (accessKind.kind) {
    case AccessKindTag.Read:
      return accessKind2.kind === AccessKindTag.Read;
    case AccessKindTag.Store:
      return accessKind2.kind === AccessKindTag.Store && accessKind.value === accessKind2.value;
    case AccessKindTag.Update:
      return accessKind2.kind === AccessKindTag.Update;
    case AccessKindTag.Choice:
      return accessKind2.kind === AccessKindTag.Choice && accessKind.value === accessKind2.value;
    case AccessKindTag.Call:
      return accessKind2.kind === AccessKindTag.Call;
  }
}

export function equalsTarget(target: Target, target2: Target): boolean {
  switch (target.kind) {
    case TargetKind.Name:
      return target2.kind === TargetKind.Name && equalsModuleRef(target.first, target2.first) && target.second === target2.second;
    case TargetKind.Binding:
      return target2.kind === TargetKind.Binding && target.value.equals(target2.value);
    case TargetKind.Nothing:
      return target2.kind === TargetKind.Nothing;
  }
}

export class CommonJsInput implements Value {
  constructor(
    public bind: Pinned<BindInput>,
    readonly scans: Pinned<Scans>,
    readonly modules: Pinned<ModuleSet>,
    readonly half: (a: ModuleRef) => boolean,
    readonly halfAtLink: (a: ModuleRef) => boolean,
    readonly isPrefixRoot: (a: FileId) => boolean,
  ) {}
}

export const enum AliasTargetKind {
  Member,
  Binding,
}
export type AliasTarget =
  | { readonly kind: AliasTargetKind.Member; readonly module: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: AliasTargetKind.Binding; readonly value: Sym };

export class Getter implements Value {
  constructor(
    readonly target: AliasTarget,
    readonly isSeenUnfilled: boolean,
  ) {}
}

export class NameEntry implements Value {
  constructor(
    public name: SemaAtom,
    readonly getter: Getter | null,
    public createdAt: u32,
    readonly isEnumerable: boolean,
  ) {}

  copy(): NameEntry {
    return new NameEntry(this.name, this.getter, this.createdAt, this.isEnumerable);
  }
}

export function isListedForImporters(isEnumerable: boolean, isAccessor: boolean, listsOnlyEnumerableNames: boolean): boolean {
  return isEnumerable || !(isAccessor || listsOnlyEnumerableNames);
}

export class ModuleEntries implements Value {
  constructor(
    readonly module: ModuleRef,
    readonly hasNames: boolean,
    readonly knowsAllNames: boolean,
    readonly listsOnlyEnumerableNames: boolean,
    readonly runsInPlace: boolean,
    readonly isHalf: boolean,
    readonly isReplacedLate: boolean,
    readonly exportsOrdinaryObject: boolean,
    readonly exportsFunction: boolean,
    readonly marker: boolean | null,
    readonly names: Inline<Pinned<Vec<Pinned<NameEntry>>>>,
  ) {}
}

export class CommonJsImport implements Value {
  constructor(
    readonly importer: FileId,
    readonly exporter: FileId,
    readonly name: SemaAtom,
  ) {}
}

const enum StoredValue {
  Undefined,
  IgnoresThis,
  Unknown,
}

const enum AccessKindTag {
  Read,
  Store,
  Update,
  Choice,
  Call,
}
type AccessKind =
  | { readonly kind: AccessKindTag.Read }
  | { readonly kind: AccessKindTag.Store; readonly value: StoredValue }
  | { readonly kind: AccessKindTag.Update }
  | { readonly kind: AccessKindTag.Choice; readonly value: StoredValue }
  | { readonly kind: AccessKindTag.Call };

class Access implements Value {
  constructor(
    readonly node: ExprId,
    readonly name: SemaAtom,
    readonly kind: AccessKind,
  ) {}
}

class Creation implements Value {
  constructor(
    public name: SemaAtom,
    readonly node: ExprId,
    readonly value: StoredValue,
    readonly valueNode: ExprId,
    public position: SitePosition,
    readonly isEnumerable: boolean,
    readonly isReadOnly: boolean,
    readonly isFixed: boolean,
    readonly start: u32,
    readonly end: u32,
    readonly order: u32,
  ) {}

  copy(): Creation {
    return new Creation(
      this.name,
      this.node,
      this.value,
      this.valueNode,
      this.position,
      this.isEnumerable,
      this.isReadOnly,
      this.isFixed,
      this.start,
      this.end,
      this.order,
    );
  }

  isInOrder(this: Pinned<Creation>): boolean {
    return this.position === SitePosition.InOrder;
  }
}

class Star implements Value {
  constructor(
    readonly module: ModuleRef,
    public call: ExprId,
    readonly required: ExprId,
    readonly statement: StmtId,
    readonly start: u32,
    readonly isInLine: boolean,
    readonly redefinesNames: boolean,
    readonly leavesListedNames: boolean,
    readonly copiesHiddenNames: boolean,
  ) {}

  clone(this: Pinned<Star>): Star {
    return new Star(
      this.module,
      this.call,
      this.required,
      this.statement,
      this.start,
      this.isInLine,
      this.redefinesNames,
      this.leavesListedNames,
      this.copiesHiddenNames,
    );
  }
}

/** `...require("./a")` in the literal that the body stores as its exports. */
export class SpreadOfRequired implements Value {
  constructor(
    readonly module: ModuleRef,
    readonly required: ExprId,
    readonly statement: StmtId,
    readonly start: u32,
    readonly end: u32,
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
  ) {}
}

class Alias implements Value {
  constructor(
    public name: SemaAtom,
    readonly target: AliasTarget,
    readonly node: ExprId,
    readonly value: StoredValue,
    readonly isEnumerable: boolean,
    public isSeenUnfilled: boolean,
    readonly needsMarker: boolean,
    readonly isDefinedInFrontOfLoad: boolean,
    readonly isFixed: boolean,
    readonly returned: ExprId,
    readonly start: u32,
    readonly returnedStart: u32,
  ) {}

  copy(): Alias {
    return new Alias(
      this.name,
      this.target,
      this.node,
      this.value,
      this.isEnumerable,
      this.isSeenUnfilled,
      this.needsMarker,
      this.isDefinedInFrontOfLoad,
      this.isFixed,
      this.returned,
      this.start,
      this.returnedStart,
    );
  }
}

class DefinedGetter implements Value {
  constructor(
    readonly definition: ExprId,
    readonly returned: ExprId,
    readonly isEnumerable: boolean,
    readonly needsMarker: boolean,
    readonly isInFrontOfLoad: boolean,
    readonly isFixed: boolean,
  ) {}
}

/** A getter that the exports have for good before their module runs anything that others may see. */
class FixedGetter implements Value {
  constructor(
    public name: SemaAtom,
    readonly target: AliasTarget,
    /** The variable that holds the exports the getter reads, until then undefined or uninitialized. */
    readonly holder: SymbolId | null,
  ) {}
}

class OwnAccess implements Value {
  constructor(
    readonly node: ExprId,
    readonly name: SemaAtom,
    readonly isStoreOnly: boolean,
    readonly saysMarker: boolean,
    readonly storesNothing: boolean,
  ) {}
}

function rangeOf<T>(sorted: Lasting<T[]>, name: SemaAtom, nameOf2: (a: T) => SemaAtom): Lasting<T[]> {
  const start = partitionPoint(sorted, 0, sorted.length, it => nameOf2(it) < name);
  const count = partitionPoint(sorted, start, sorted.length, it => nameOf2(it) === name);
  return subarray(sorted, start, start + count);
}

export class ModuleText implements Value {
  constructor(
    readonly file: FileId,
    readonly inner: FnId | null,
    public isHalf: boolean,
    public hasNames: boolean,
    readonly ownAccesses: Inline<Pinned<Vec<OwnAccess>>>,
    readonly creations: Inline<Pinned<Vec<Pinned<Creation>>>>,
    readonly aliases: Inline<Pinned<Vec<Pinned<Alias>>>>,
    readonly fixedGetters: Inline<Pinned<Vec<Pinned<FixedGetter>>>>,
    readonly definedValues: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly markerNodes: Inline<Pinned<Vec<ExprId>>>,
    readonly erased: Inline<Pinned<Vec<StmtId>>>,
    readonly stars: Inline<Pinned<Vec<Pinned<Star>>>>,
    readonly spreads: Inline<Pinned<Vec<Pinned<SpreadOfRequired>>>>,
    readonly assignments: Inline<Pinned<Vec<ExprId>>>,
    readonly namesLeftByStars: Inline<Pinned<Vec<SemaAtom>>>,
    readonly holdersInErasedGetters: Inline<Pinned<Vec<ExprId>>>,
    readonly namesRead: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesCalled: Inline<Pinned<Vec<SemaAtom>>>,
    public marker: boolean | null,
    public isMarkerFixed: boolean,
    public isMarkerHiddenFromLoops: boolean,
    public isMarkerLeftToStars: boolean,
    readonly isMarkerIgnoredByImports: boolean,
    readonly runsInPlace: boolean,
    readonly namesHiddenFromLoops: Inline<Pinned<Vec<SemaAtom>>>,
    public needsWrappedBody: boolean,
    public usesModuleObject: boolean,
    public isReplacedLate: boolean,
    public exportsOrdinaryObject: boolean,
    /** The body uses its exports, and ends with a function or a class in place of them. */
    public exportsFunction: boolean,
  ) {}

  moved(): ModuleText {
    return new ModuleText(
      this.file,
      this.inner,
      this.isHalf,
      this.hasNames,
      this.ownAccesses.moved(),
      this.creations.moved(),
      this.aliases.moved(),
      this.fixedGetters.moved(),
      this.definedValues.moved(),
      this.markerNodes.moved(),
      this.erased.moved(),
      this.stars.moved(),
      this.spreads.moved(),
      this.assignments.moved(),
      this.namesLeftByStars.moved(),
      this.holdersInErasedGetters.moved(),
      this.namesRead.moved(),
      this.namesCalled.moved(),
      this.marker,
      this.isMarkerFixed,
      this.isMarkerHiddenFromLoops,
      this.isMarkerLeftToStars,
      this.isMarkerIgnoredByImports,
      this.runsInPlace,
      this.namesHiddenFromLoops.moved(),
      this.needsWrappedBody,
      this.usesModuleObject,
      this.isReplacedLate,
      this.exportsOrdinaryObject,
      this.exportsFunction,
    );
  }

  module(this: Pinned<ModuleText>): ModuleRef {
    "use inline";
    const callback = this.inner;
    if (callback !== null) return { kind: ModuleRefKind.Inner, file: this.file, callback };
    return { kind: ModuleRefKind.File, value: this.file };
  }

  creationsOf(this: Pinned<ModuleText>, name: SemaAtom): Lasting<Pinned<Creation>[]> {
    "use inline";
    return rangeOf(this.creations.all(), name, it => it.name);
  }

  aliasOf(this: Pinned<ModuleText>, name: SemaAtom): Pinned<Alias> | null {
    "use inline";
    const all = rangeOf(this.aliases.all(), name, it => it.name);
    return all.length > 0 ? all[0] : null;
  }

  fixedGetterOf(this: Pinned<ModuleText>, name: SemaAtom): Pinned<FixedGetter> | null {
    "use inline";
    const all = rangeOf(this.fixedGetters.all(), name, it => it.name);
    return all.length > 0 ? all[0] : null;
  }

  alwaysCreates(this: Pinned<ModuleText>, name: SemaAtom): boolean {
    return this.creationsOf(name).some(x => x.isInOrder()) || this.aliasOf(name) !== null;
  }

  listsOnlyEnumerableNames(this: Pinned<ModuleText>): boolean {
    "use inline";
    return this.aliases.length !== 0 && !this.isMarkerIgnoredByImports && this.marker !== false;
  }

  alwaysLists(this: Pinned<ModuleText>, name: SemaAtom): boolean {
    const alias = this.aliasOf(name);
    const creationsOf = this.creationsOf(name);
    let isEnumerable: boolean;
    let isAccessor: boolean;
    if (alias !== null) {
      isEnumerable = alias.isEnumerable;
      isAccessor = true;
    } else if (alias === null && creationsOf.length >= 1) {
      const first = creationsOf[0];
      isEnumerable = first.isEnumerable;
      isAccessor = false;
    } else {
      return false;
    }
    return this.alwaysCreates(name) && isListedForImporters(isEnumerable, isAccessor, this.listsOnlyEnumerableNames());
  }

  isAlwaysFoundByStatements(this: Pinned<ModuleText>, name: SemaAtom): boolean {
    "use inline";
    if (this.runsInPlace) return this.alwaysLists(name);
    return this.alwaysCreates(name);
  }

  mayLookAtThisUnder(this: Pinned<ModuleText>, name: SemaAtom): boolean {
    const isUnknown = (value: StoredValue): boolean => value === StoredValue.Unknown;
    const alias = this.aliasOf(name);
    if (alias !== null) return alias.target.kind !== AliasTargetKind.Binding || isUnknown(alias.value);
    return this.creationsOf(name).some(x => isUnknown(x.value));
  }

  knowsAllNames(this: Pinned<ModuleText>): boolean {
    "use inline";
    const all = this.creations.all();
    return this.hasNames && all.every(x => this.alwaysCreates(x.name));
  }
}

class Text implements Value {
  constructor(
    readonly file: FileId,
    readonly atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly decisions: Pinned<Decisions>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly bind: Pinned<BindInput>,
    readonly places: Inline<Pinned<FileText>>,
    public thisPositions: ThisPositions | null,
    public namesSuper: boolean | null,
  ) {}

  static new(bind: Pinned<BindInput>, wrapped: WrappedModules, file: FileId): Pinned<Text> | null {
    const files = bind.files;
    const analysis = filesAnalysis(files, file);
    const hir = files.hir(file);
    const bound = files.bound(file);
    const source = parsedSource(files, file);
    if (source === null) return null;
    return new Text(
      file,
      files.atoms,
      hir,
      bound,
      analysis,
      analysis.decisions,
      source.builtins,
      bind,
      /* places */ FileText.new(files, wrapped, file).moved(),
      /* thisPositions */ null,
      /* namesSuper */ null,
    );
  }

  parent(this: Pinned<Text>, expression: ExprId): [ExprId, Parent] {
    const outermost = findOutermostTypeAssertion(this.hir, this.bound, expression);
    return [outermost, this.bound.parentOfExpr(outermost)];
  }

  statementOf(this: Pinned<Text>, expression: ExprId): StmtId | null {
    const parent = this.parent(expression)[1];
    if (parent.kind === ParentKind.Stmt) {
      const statement = parent.value;
      if (this.hir.stmts[statement].kind.kind === StmtKindTag.Expr) return statement;
    }
    return null;
  }

  constant(this: Pinned<Text>, expression: ExprId): Constant | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant2 = this.decisions.constant(this.hir, expression2);
    if (constant2.kind === FoldedValueKind.Constant) {
      const constant = constant2.value;
      return constant;
    }
    return null;
  }

  isPlainName(this: Pinned<Text>, name: SemaAtom): boolean {
    "use inline";
    return this.bind.isPlainName(name);
  }

  plainConstantName(this: Pinned<Text>, key: ExprId): SemaAtom | null {
    const constant = this.constant(key);
    if (constant === null) return null;
    if (constant.kind === ConstantKind.String) {
      const name = constant.value;
      if (this.isPlainName(name)) return name;
    }
    return null;
  }

  plainNameOfKey(this: Pinned<Text>, key: MemberKey): SemaAtom | null {
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        return this.isPlainName(name) ? name : null;
      }
      case MemberKeyKind.Computed: {
        const computed = key.value;
        return this.plainConstantName(computed);
      }
      case MemberKeyKind.PrivateName:
        return null;
    }
  }

  isDeleted(this: Pinned<Text>, access: ExprId): boolean {
    const parent = this.parent(access);
    if (parent[1].kind === ParentKind.Expr) {
      const user = getValueOfParent(parent[1]);
      const kind = this.hir.exprs[user].kind;
      if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) return true;
    }
    return false;
  }

  definesProperty(this: Pinned<Text>, callee: ExprId): boolean {
    const callee2 = fileInSkipTypeAssertions(this.hir, callee);
    const builtinOfExpression = this.builtins.builtinOfExpression(callee2);
    if (
      builtinOfExpression !== null &&
      (builtinOfExpression === BuiltinId.ObjectDefineProperty || builtinOfExpression === BuiltinId.ReflectDefineProperty)
    )
      return true;
    return false;
  }

  findAssignment(this: Pinned<Text>, target: ExprId): [ExprId, ExprId] | null {
    const parent = this.parent(target);
    if (parent[1].kind !== ParentKind.Expr) return null;
    const parentTarget = parent[0];
    const user = getValueOfParent(parent[1]);
    const kind = this.hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target: assigned, value } = kind;
      if (assigned === parentTarget && this.bound.getAssignmentTarget(this.hir, user) === null) return [user, value];
    }
    return null;
  }

  findRightSide(this: Pinned<Text>, target: ExprId): ExprId | null {
    const parentOfExpr = this.bound.parentOfExpr(target);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const user = parentOfExpr.value;
    const kind = this.hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const { target: assigned, value } = kind;
      if (assigned === target) return value;
    }
    return null;
  }

  findAccess(this: Pinned<Text>, object: ExprId): Access | null {
    const parent2 = this.parent(object);
    if (parent2[1].kind !== ParentKind.Expr) return null;
    const object2 = parent2[0];
    const node = getValueOfParent(parent2[1]);
    const exprId = fileInMemberKey(this.hir, node);
    if (exprId === null) return null;
    const [accessed, key] = exprId;
    const kind2 = this.hir.exprs[node].kind;
    if (!(kind2.kind === ExprKindTag.Dot || kind2.kind === ExprKindTag.Index)) return null;
    const chain = kind2.chain;
    if (accessed !== object2 || chain !== Chain.No) return null;
    const name = this.plainNameOfKey(key);
    if (name === null) return null;
    const [outermost, parent] = this.parent(node);
    const target = this.bound.getAssignmentTarget(this.hir, outermost);
    if (target !== null) {
      const assignment = this.findAssignment(node);
      let kind: AccessKind;
      if (target.kind === AssignmentTargetKind.Assign && target.value === 255 && assignment !== null) {
        kind = { kind: AccessKindTag.Store, value: this.classifyValue(assignment[1], 0) };
      } else if ((target.kind === AssignmentTargetKind.Assign && target.value === 255) || target.kind === AssignmentTargetKind.ForInOrOf) {
        kind = { kind: AccessKindTag.Store, value: StoredValue.Unknown };
      } else if (
        target.kind === AssignmentTargetKind.Assign &&
        target.value !== 255 &&
        ((target.value as BinOp) === BinOp.And || (target.value as BinOp) === BinOp.Or || (target.value as BinOp) === BinOp.Nullish)
      ) {
        const stored = this.findRightSide(outermost);
        const stored2 = stored !== null ? this.classifyValue(stored, 0) : null;
        kind = { kind: AccessKindTag.Choice, value: stored2 ?? StoredValue.Unknown };
      } else {
        kind = { kind: AccessKindTag.Update };
      }
      return new Access(node, name, kind);
    }
    let kind: AccessKind;
    if (parent.kind === ParentKind.Expr) {
      const user = parent.value;
      const kind2 = this.hir.exprs[user].kind;
      matched: {
        switch (kind2.kind) {
          case ExprKindTag.Call: {
            const call = kind2.value;
            if (this.hir.calls[call].callee === outermost) {
              kind = { kind: AccessKindTag.Call };
              break matched;
            }
            break;
          }
          case ExprKindTag.TaggedTemplate: {
            const call = kind2.value;
            if (this.hir.calls[call].callee === outermost) {
              kind = { kind: AccessKindTag.Call };
              break matched;
            }
            break;
          }
          case ExprKindTag.Unary:
            if (kind2.op === UnOp.Delete) return null;
            break;
        }
        kind = { kind: AccessKindTag.Read };
      }
    } else {
      kind = { kind: AccessKindTag.Read };
    }
    return new Access(node, name, kind);
  }

  onlyReadsOrTests(this: Pinned<Text>, object: ExprId): boolean {
    const hir = this.hir;
    const [object2, parent] = this.parent(object);
    switch (parent.kind) {
      case ParentKind.VarInit: {
        const declaration = parent.value;
        if (hir.pats[hir.varDecls[declaration].pat].kind.kind === PatKindTag.Object) return true;
        return false;
      }
      case ParentKind.Stmt: {
        const user = parent.value;
        const kind = hir.stmts[user].kind;
        switch (kind.kind) {
          case StmtKindTag.Expr:
            return true;
          case StmtKindTag.If:
            return kind.test === object2;
          case StmtKindTag.While:
            return kind.test === object2;
          case StmtKindTag.DoWhile:
            return kind.test === object2;
          case StmtKindTag.For:
            return kind.test === object2;
          default:
            return false;
        }
        break;
      }
      case ParentKind.Expr: {
        const user = parent.value;
        if (exprIdIsSome(user)) {
          const kind = hir.exprs[user].kind;
          switch (kind.kind) {
            case ExprKindTag.Unary: {
              const op = kind.op;
              if (op === UnOp.Not || op === UnOp.Typeof || op === UnOp.Void) return true;
              return false;
            }
            case ExprKindTag.Cond:
              return kind.test === object2;
            case ExprKindTag.Binary: {
              const { op, left } = kind;
              switch (op) {
                case BinOp.EqEq:
                case BinOp.NotEq:
                case BinOp.EqEqEq:
                case BinOp.NotEqEq:
                  return true;
                case BinOp.And:
                  return left === object2;
                default:
                  return false;
              }
              break;
            }
            default:
              return false;
          }
          break;
        }
        return false;
      }
      default:
        return false;
    }
  }

  classifyFunction(this: Pinned<Text>, function_: FnId): StoredValue {
    const hir = this.hir;
    const kind = hir.fns[function_].kind;
    const flags = this.bound.functionFlags(function_);
    const readsThis = (): boolean => {
      const jsxTakesThis = this.analysis.jsxTakesThis();
      this.thisPositions ??= ThisPositions.of(hir, jsxTakesThis);
      const positions = this.thisPositions;
      return positions.evaluatesOwnThis(hir, function_);
    };
    const mayNameSuper = (): boolean => {
      const isSuper = (it: Expr): boolean => {
        if (it.kind.kind === ExprKindTag.Super) return true;
        return false;
      };
      if (kind === FnKind.Decl || kind === FnKind.Expr) return false;
      return (this.namesSuper ??= hir.exprs.some(x => isSuper(x)));
    };
    const ignoresThis =
      kind === FnKind.Arrow ||
      ((flags & FUNCTION_FLAGS_HAS_DIRECT_EVAL) !== FUNCTION_FLAGS_HAS_DIRECT_EVAL && !readsThis() && !mayNameSuper());
    if (ignoresThis) return StoredValue.IgnoresThis;
    return StoredValue.Unknown;
  }

  classifyName(this: Pinned<Text>, name: ExprId, namesFollowed: u32): StoredValue {
    const binding = this.bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return StoredValue.Unknown;
    const symbol = binding.value;
    if (namesFollowed === CLASSIFY_NAME_MAX_NAMES_FOLLOWED || !this.bound.isStableBinding(symbol)) return StoredValue.Unknown;
    const bindingInitializer = this.bound.bindingInitializer(this.hir, symbol);
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Function: {
        const function_ = bindingInitializer.value;
        return this.classifyFunction(function_);
      }
      case BindingInitializerKind.Class:
        return StoredValue.IgnoresThis;
      case BindingInitializerKind.Expression:
        return this.classifyValue(bindingInitializer.value, (namesFollowed + 1) >>> 0);
      default:
        return StoredValue.Unknown;
    }
  }

  classifyValue(this: Pinned<Text>, value: ExprId, namesFollowed: u32): StoredValue {
    const value2 = fileInSkipTypeAssertions(this.hir, value);
    const constant = this.constant(value2);
    if (constant !== null && constant.kind === ConstantKind.Undefined) return StoredValue.Undefined;
    if (constant !== null) return StoredValue.IgnoresThis;
    const kind = this.hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Assign:
        if (kind.op === 255) return this.classifyValue(kind.value, namesFollowed);
        break;
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        return this.classifyFunction(function_);
      }
      case ExprKindTag.Ident:
        return this.classifyName(value2, namesFollowed);
      case ExprKindTag.Class:
      case ExprKindTag.Object:
      case ExprKindTag.Array:
      case ExprKindTag.Regex:
      case ExprKindTag.Template:
        return StoredValue.IgnoresThis;
    }
    return StoredValue.Unknown;
  }

  alwaysEvaluates(this: Pinned<Text>, user: ExprId, operand: ExprId): boolean {
    "use inline";
    const kind = this.hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Yield || kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Jsx) return false;
    return this.places.alwaysEvaluates(user, operand);
  }

  climb(this: Pinned<Text>, expression: ExprId, callback: FnId | null): [SitePosition, boolean] | null {
    const { hir, bound } = this;
    let position = SitePosition.InOrder;
    let hasOwnThis: boolean = false;
    let node: Node = { kind: NodeKind.Expression, value: expression };
    for (;;) {
      if (hasOwnThis && position === SitePosition.Late) return [position, hasOwnThis];
      let node3: Node;
      switch (node.kind) {
        case NodeKind.Expression: {
          const child = node.value;
          const parentOfExpr = bound.parentOfExpr(child);
          matched2: {
            let property: PropId;
            arm: {
              switch (parentOfExpr.kind) {
                case ParentKind.Expr: {
                  const user = parentOfExpr.value;
                  if (exprIdIsSome(user)) {
                    if (!this.alwaysEvaluates(user, child)) {
                      position = sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes;
                    }
                    node3 = { kind: NodeKind.Expression, value: user };
                    break matched2;
                  }
                  break;
                }
                case ParentKind.Prop:
                  property = parentOfExpr.value;
                  break arm;
                case ParentKind.PropKey:
                  property = parentOfExpr.value;
                  break arm;
                case ParentKind.MethodKey:
                  property = parentOfExpr.value;
                  break arm;
                case ParentKind.VarInit: {
                  const declaration = parentOfExpr.value;
                  node3 = { kind: NodeKind.Statement, value: bound.varStmt[declaration] };
                  break matched2;
                }
                case ParentKind.Stmt: {
                  const user = parentOfExpr.value;
                  switch (hir.stmts[user].kind.kind) {
                    case StmtKindTag.Expr:
                    case StmtKindTag.Throw:
                    case StmtKindTag.ExportAssign:
                    case StmtKindTag.If:
                    case StmtKindTag.Switch:
                      break;
                    default:
                      position = sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes;
                  }
                  node3 = { kind: NodeKind.Statement, value: user };
                  break matched2;
                }
                case ParentKind.FnBody: {
                  const function_ = parentOfExpr.value;
                  node3 = { kind: NodeKind.Function, value: function_ };
                  break matched2;
                }
                case ParentKind.ParamDefault: {
                  const parameter = parentOfExpr.value;
                  position = sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes;
                  node3 = { kind: NodeKind.Function, value: bound.paramFn[parameter] };
                  break matched2;
                }
                case ParentKind.MemberInit:
                  return [SitePosition.Late, true];
                case ParentKind.File:
                  return [position, hasOwnThis];
              }
              return hasOwnThis ? [SitePosition.Late, true] : null;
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
              return [position, hasOwnThis];
            case ParentKind.FnBody: {
              const function_ = parentOfStmt.value;
              node3 = { kind: NodeKind.Function, value: function_ };
              break;
            }
            case ParentKind.Stmt: {
              const user = parentOfStmt.value;
              if (hir.stmts[user].kind.kind !== StmtKindTag.Block) {
                position = sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes;
              }
              node3 = { kind: NodeKind.Statement, value: user };
              break;
            }
            default:
              return hasOwnThis ? [SitePosition.Late, true] : null;
          }
          break;
        }
        case NodeKind.Function: {
          const function_ = node.value;
          if (callback === function_) return [position, hasOwnThis];
          const function2 = node.value;
          hasOwnThis ||= hir.fns[function2].kind !== FnKind.Arrow;
          const owner = bound.fns[function2].owner;
          switch (owner.kind) {
            case FnOwnerKind.Expr: {
              const written = owner.value;
              const isCalledWhereWritten = this.places.isCalledWhereWritten(function2);
              let sitePosition: SitePosition;
              if (isCalledWhereWritten) {
                sitePosition = sitePositionCmp(SitePosition.Sometimes, position) < 0 ? position : SitePosition.Sometimes;
              } else {
                sitePosition = SitePosition.Late;
              }
              position = sitePosition;
              node3 = { kind: NodeKind.Expression, value: written };
              break;
            }
            case FnOwnerKind.Stmt: {
              const statement = owner.value;
              position = SitePosition.Late;
              node3 = { kind: NodeKind.Statement, value: statement };
              break;
            }
            case FnOwnerKind.Member:
              return [SitePosition.Late, true];
            case FnOwnerKind.None:
            case FnOwnerKind.Type:
              return hasOwnThis ? [SitePosition.Late, true] : null;
          }
          break;
        }
      }
      node = node3 as Node;
    }
  }

  findFirstReturn(this: Pinned<Text>, callback: FnId | null): u32 {
    const { hir, bound } = this;
    if (callback !== null) {
      const range = bound.fns[callback].returns.range();
      const all = bound.ids;
      const [from, to] = range;
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (let i = from; i < to; i++) {
        const item = stmtIdFrom(all[i]);
        if (this.decisions.isDeadStmt(item)) continue;
        const start = hir.stmts[item].start;
        if (top === null || orderOf(start, top) < 0) {
          best = start;
          top = start;
        }
      }
      return best ?? 0xffffffff;
    }
    const end = hir.stmts.length;
    const isOfFile = (statement: StmtId): boolean => {
      const scope = bound.scopeOfStmt(statement);
      return scopeIdIsSome(scope) && bound.codeUnit(scope).kind === CodeUnitKind.File;
    };
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (let item = 0; item < end; item++) {
      if (!(hir.stmts[item].kind.kind === StmtKindTag.Return && !this.decisions.isDeadStmt(item) && isOfFile(item))) continue;
      const start = hir.stmts[item].start;
      if (top === null || orderOf(start, top) < 0) {
        best = start;
        top = start;
      }
    }
    return best ?? 0xffffffff;
  }

  positionIn(this: Pinned<Text>, body: BodyOfModule, expression: ExprId): SitePosition {
    const climb = this.climb(expression, body.callback);
    if (climb !== null && climb[0] === SitePosition.InOrder && this.hir.exprs[expression].pos >= body.firstReturn)
      return SitePosition.Sometimes;
    if (climb !== null) {
      const position = climb[0];
      return position;
    }
    return SitePosition.Late;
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

const CLASSIFY_NAME_MAX_NAMES_FOLLOWED: u32 = 8;

class BodyOfModule implements Value {
  constructor(
    readonly callback: FnId | null,
    readonly firstReturn: u32,
  ) {}
}

function needsWrappedBody(text: Pinned<Text>): boolean {
  const { bound, decisions } = text;
  const all = bound.runtime.evalScopes();
  const scopes = bound.scopes;
  const unboundNameStores = bound.runtime.unboundNameStores();
  let holds: boolean =
    bound.fileUsesArguments() ||
    redeclaresWhatWrapperHandsIn(text.hir, bound) ||
    all.some(x => !decisions.isDeadExpr(x[0])) ||
    scopes.some(x2 => {
      return x2.kind.kind === ScopeKindTag.With;
    });
  if (!holds) {
    let found: boolean = false;
    for (const [target] of unboundNameStores) {
      const binding = bound.binding(target);
      let holds: boolean;
      if (decisions.isDeadExpr(target)) {
        holds = false;
      } else {
        switch (binding.kind) {
          case BindingTag.CommonJs:
            if (binding.value === CommonJsVariable.Exports) {
              holds = !text.builtins.isStoredWithModuleExports(target);
              break;
            }
            if (
              binding.value === CommonJsVariable.Require ||
              binding.value === CommonJsVariable.Module ||
              binding.value === CommonJsVariable.Filename ||
              binding.value === CommonJsVariable.Dirname
            ) {
              holds = true;
              break;
            }
            unreachable();
          case BindingTag.Symbol:
          case BindingTag.Arguments:
          case BindingTag.Free:
            holds = false;
            break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

function findHolderDeclaredWith(text: Pinned<Text>, value: ExprId): SymbolId | null {
  const { hir, bound } = text;
  const parent = text.parent(value)[1];
  if (parent.kind !== ParentKind.VarInit) return null;
  const declaration = parent.value;
  const pattern = hir.varDecls[declaration].pat;
  const kind = hir.pats[pattern].kind;
  if (kind.kind !== PatKindTag.Ident || (hir.varDecls[declaration].flags & FLAGS_EXPORT) !== 0) return null;
  const holder = bound.staticInitializedSymbol(pattern);
  if (holder === null) return null;
  const isMapped = bound.bindingStability(holder) === BindingStability.MappedArgument;
  return !isMapped && !bound.isVisibleToEval(holder) ? holder : null;
}

function findCallOfHelperWithArgument(text: Pinned<Text>, argument: ExprId): [ExprId, usize] | null {
  const hir = text.hir;
  const parent = text.parent(argument);
  if (parent[1].kind !== ParentKind.Expr) return null;
  const parentArgument = parent[0];
  const user = getValueOfParent(parent[1]);
  const exprId = exprIdSome(user);
  if (exprId === null) return null;
  const kind = hir.exprs[exprId].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const call2 = hir.calls[call];
  if (call2.chain !== Chain.No || call2.args.len === 0 || fileInIdAt(hir, call2.args, 0) !== parentArgument) return null;
  const helpers = text.bind.knownHelpers;
  const known = helpers.certainCallee(text.bind.files, text.file, call2.callee);
  if (known === null) return null;
  const helper2 = shapeHelper(known.shape);
  return helper2 === Helper.ToEsModule || helper2 === Helper.ImportStar || helper2 === Helper.ImportDefault ? [user, call2.args.len] : null;
}

function isReadBySpreadAlone(text: Pinned<Text>, required: ExprId): boolean {
  const textParent = text.parent(required);
  const hir = text.hir;
  const [argument, parent] = textParent;
  if (parent.kind === ParentKind.Prop) {
    const property = parent.value;
    return hir.props[property].kind === PropKind.Spread;
  }
  if (parent.kind === ParentKind.Expr) {
    const user = parent.value;
    if (exprIdIsSome(user)) {
      const kind = hir.exprs[user].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const range = hir.calls[call].args.range();
        const all = hir.ids;
        const [from, to] = range;
        const from2 = from + 1;
        return (
          text.builtins.builtinOfExpression(callee) === BuiltinId.ObjectAssign && anyFrom(from2, to, i => exprIdFrom(all[i]) === argument)
        );
      }
      return false;
    }
  }
  return false;
}

function isReadOnlyByStar(text: Pinned<Text>, required: ExprId): boolean {
  const hir = text.hir;
  const parent = text.parent(required);
  if (parent[1].kind !== ParentKind.Expr) return false;
  const user = getValueOfParent(parent[1]);
  const user2 = exprIdSome(user);
  if (user2 === null) return false;
  const kind = hir.exprs[user2].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const helpers = text.bind.knownHelpers;
  const known = helpers.certainCallee(text.bind.files, text.file, hir.calls[call].callee);
  const isStar =
    known !== null &&
    holdsFor(
      known.shape,
      shape =>
        shape === KnownHelpersPublishedShape.ExportStarBindsNamesTheTargetLacks ||
        shape === KnownHelpersPublishedShape.ExportStarOfKeysIfMissing ||
        shape === KnownHelpersPublishedShape.ReExportCopiesAllButDefault,
    );
  return isStar && text.statementOf(user2) !== null;
}

const enum Held {
  Object,
  Default,
  Namespace,
  Answer,
  AnswerPastMarker,
}

class TakenObjects implements Value {
  constructor(
    readonly required: Inline<Pinned<Vec<ModuleRef>>>,
    readonly imported: Inline<Pinned<Vec<ModuleRef>>>,
    readonly defaults: Inline<Pinned<Vec<ModuleRef>>>,
    readonly called: Inline<Pinned<Vec<[ModuleRef, SemaAtom]>>>,
    public reachesModuleObjects: boolean,
  ) {}

  become(this: Pinned<TakenObjects>, other: TakenObjects): void {
    this.required.become(other.required);
    this.imported.become(other.imported);
    this.defaults.become(other.defaults);
    this.called.become(other.called);
    this.reachesModuleObjects = other.reachesModuleObjects;
  }

  static default(): Pinned<TakenObjects> {
    "use inline";
    return new TakenObjects(
      /* required */ new Vec<ModuleRef>(),
      /* imported */ new Vec<ModuleRef>(),
      /* defaults */ new Vec<ModuleRef>(),
      /* called */ new Vec<[ModuleRef, u32]>(),
      /* reachesModuleObjects */ false,
    );
  }

  take(this: Pinned<TakenObjects>, held: Held, module: ModuleRef): void {
    "use inline";
    switch (held) {
      case Held.Object:
      case Held.Answer:
      case Held.AnswerPastMarker:
        this.required.push(module);
        return;
      case Held.Namespace:
        this.imported.push(module);
        return;
      default:
        this.defaults.push(module);
        return;
    }
  }

  lookAtUse(this: Pinned<TakenObjects>, text: Pinned<Text>, used: ExprId, held: Held, module: ModuleRef): void {
    const shown = heldShownAsDefault(held);
    if (shown !== null && isDefaultTakenByPattern(text, used)) {
      this.take(shown, module);
      return;
    }
    const access = text.findAccess(used);
    if (access === null) {
      if (!text.onlyReadsOrTests(used)) this.take(held, module);
      return;
    }
    const shownAsDefault = heldShownAsDefault(held);
    const kind = access.kind;
    let stored: StoredValue;
    arm: {
      switch (kind.kind) {
        case AccessKindTag.Read:
          if (shownAsDefault !== null && access.name === KNOWN_default) {
            this.lookAtUse(text, access.node, shownAsDefault, module);
            return;
          }
          if (!(shownAsDefault !== null && access.name === KNOWN_default)) return;
          break;
      }
      if (access.name === esModule) {
        this.take(held, module);
        return;
      }
      switch (kind.kind) {
        case AccessKindTag.Call:
          this.called.push([module, access.name]);
          return;
        case AccessKindTag.Choice:
          if (
            (kind.value === StoredValue.Undefined || kind.value === StoredValue.IgnoresThis) &&
            shownAsDefault !== null &&
            access.name === KNOWN_default
          ) {
            this.take(shownAsDefault, module);
            return;
          }
          stored = kind.value;
          break arm;
        case AccessKindTag.Store:
          stored = kind.value;
          break arm;
        case AccessKindTag.Update:
          return;
      }
      unreachable();
    }
    if (stored === StoredValue.Unknown) this.take(held, module);
  }

  lookAtAnswer(
    this: Pinned<TakenObjects>,
    text: Pinned<Text>,
    call: ExprId,
    module: ModuleRef,
    holders: Pinned<Vec<[SymbolId, Held, ModuleRef]>>,
  ): void {
    if (isReadOnlyByStar(text, call) || isReadBySpreadAlone(text, call)) return;
    const callOfHelperWithArgument = findCallOfHelperWithArgument(text, call);
    let answer: u32;
    let held: Held;
    if (callOfHelperWithArgument !== null && callOfHelperWithArgument[1] === 1) {
      const answer2 = callOfHelperWithArgument[0];
      answer = answer2;
      held = Held.Answer;
    } else if (callOfHelperWithArgument !== null) {
      const answer2 = callOfHelperWithArgument[0];
      answer = answer2;
      held = Held.AnswerPastMarker;
    } else {
      answer = call;
      held = Held.Object;
    }
    const holder = findHolderDeclaredWith(text, answer);
    if (holder !== null) {
      holders.push([holder, held, module]);
      return;
    }
    this.lookAtUse(text, answer, held, module);
  }
}

function heldShownAsDefault(self: Held): Held | null {
  "use inline";
  switch (self) {
    case Held.Namespace:
    case Held.Answer:
      return Held.Default;
    case Held.AnswerPastMarker:
      return Held.Object;
    default:
      return null;
  }
}

function isDefaultTakenByPattern(text: Pinned<Text>, value: ExprId): boolean {
  const hir = text.hir;
  const parent = text.parent(value)[1];
  if (parent.kind !== ParentKind.VarInit) return false;
  const declaration = parent.value;
  const kind = hir.pats[hir.varDecls[declaration].pat].kind;
  if (kind.kind !== PatKindTag.Object) return false;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const property = patPropIdFrom(i);
    const property2 = hir.patProps[property];
    if (property2.isRest || holdsFor(property2.key, key => !(key.kind === PropKeyKind.Name && key.value !== KNOWN_default))) {
      found = true;
      break;
    }
  }
  return found;
}

function findTakenObjects(
  text: Pinned<Text>,
  scan: Pinned<FileScan>,
  commonjsFileMayBeMain: boolean,
  findOpenMarker: (a: ModuleRef) => boolean | null,
): Pinned<TakenObjects> {
  const { hir, bound, decisions } = text;
  const taken = TakenObjects.default();
  let left = text.builtins.moduleObjectMentions;
  let reachesModuleObjects: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const mention = left2[0];
    const mention2 = mention.owner;
    const mention3 = mention.objectUse;
    let holds: boolean;
    if (mention2 === ModuleObjectOwner.EntryPoint && !commonjsFileMayBeMain) {
      holds = false;
    } else if (mention3.kind === ModuleObjectUseKind.Tested) {
      holds = false;
    } else if (mention2 === ModuleObjectOwner.EntryPoint) {
      holds = true;
    } else {
      if (
        mention3.kind === ModuleObjectUseKind.Parent ||
        mention3.kind === ModuleObjectUseKind.Children ||
        mention3.kind === ModuleObjectUseKind.Escaped ||
        mention3.kind === ModuleObjectUseKind.HolderEscaped
      ) {
        holds = true;
      } else {
        holds = false;
      }
    }
    if (holds) {
      reachesModuleObjects = true;
      break;
    }
  }
  taken.reachesModuleObjects = reachesModuleObjects;
  taken.reachesModuleObjects ||= text.bind.runsTests && text.builtins.reachesModuleCache;
  const holders = pinned(new Vec<[u32, Held, ModuleRef]>());
  let distinctCandidates: Pinned<Vec<ModuleRef>> | null = null;
  const importSites = text.analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(importSites.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = importSites[i];
    const answer = scannedSites[i];
    let modules: Lasting<ModuleRef[]>;
    switch (answer.kind) {
      case ScannedSiteKind.Module: {
        const module = answer.value;
        modules = [module];
        break;
      }
      case ScannedSiteKind.Candidates:
        if (distinctCandidates === null) {
          const seen = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
          const moduleRefs = scan.candidates.all();
          const vec = pinned(new Vec<ModuleRef>());
          for (const moduleRef of moduleRefs) {
            if (!seen.insert(moduleRef)) continue;
            vec.push(moduleRef);
          }
          distinctCandidates = vec;
        }
        modules = distinctCandidates.all();
        break;
      case ScannedSiteKind.AllModules:
      case ScannedSiteKind.Unresolved:
      case ScannedSiteKind.Erased:
        continue;
    }
    for (const module of modules) {
      const isCommonjs = findOpenMarker(module);
      if (isCommonjs === null) continue;
      const hold = (declaration: Decl, held: Held): void => {
        const holder = bound.declaredSymbol(declaration);
        if (symbolIdIsSome(holder) && !bound.isVisibleToEval(holder)) {
          holders.push([holder, held, module]);
          return;
        }
        taken.take(held, module);
      };
      const kind = site.kind;
      let call: ExprId;
      arm: {
        switch (kind.kind) {
          case ImportSiteKindTag.Require:
            call = kind.value;
            break arm;
          case ImportSiteKindTag.ImportMetaRequire:
            call = kind.value;
            break arm;
          case ImportSiteKindTag.RequireByTestRunner:
            taken.take(Held.Object, module);
            continue;
          case ImportSiteKindTag.ImportEquals: {
            const declaration = kind.value;
            const list = hir.importEquals;
            if (((list !== null ? list.all() : [])[declaration].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT) {
              taken.take(Held.Object, module);
            } else {
              const list = hir.importEquals;
              if (!decisions.isDeadStmt((list !== null ? list.all() : [])[declaration].stmt)) {
                hold({ kind: DeclKind.ImportEquals, value: declaration }, Held.Object);
              }
            }
            continue;
          }
        }
        if (!isCommonjs) continue;
        switch (kind.kind) {
          case ImportSiteKindTag.ImportCall:
          case ImportSiteKindTag.ImportByTestRunner:
            taken.take(Held.Namespace, module);
            continue;
          case ImportSiteKindTag.Import: {
            const import_ = kind.value;
            if (atomIsSome(hir.imports[import_].default_)) hold({ kind: DeclKind.ImportDefault, value: import_ }, Held.Default);
            if (atomIsSome(hir.imports[import_].namespace)) hold({ kind: DeclKind.ImportNamespace, value: import_ }, Held.Namespace);
            const self = hir.imports[import_].named;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const name = importSpecIdFrom(i2);
              if (hir.importSpecs[name].imported === KNOWN_default) hold({ kind: DeclKind.ImportSpec, value: name }, Held.Default);
            }
            continue;
          }
          case ImportSiteKindTag.ExportFrom: {
            const export_ = kind.value;
            const self = hir.exports[export_].items;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            if (anyFrom(from, end, i2 => hir.exportSpecs[exportSpecIdFrom(i2)].local === KNOWN_default)) taken.take(Held.Default, module);
            continue;
          }
          case ImportSiteKindTag.ExportStar: {
            const statement = kind.value;
            const kind2 = hir.stmts[statement].kind;
            if (kind2.kind === StmtKindTag.ExportStar && atomIsSome(kind2.alias)) taken.take(Held.Namespace, module);
            continue;
          }
        }
        continue;
      }
      if (!decisions.isDeadExpr(call)) taken.lookAtAnswer(text, call, module, holders);
    }
  }
  const file = text.places.file;
  const fileModules = file < text.places.wrapped.files.length ? text.places.wrapped.files.room[file] : null;
  const calls: Lasting<[ExprId, u32][]> = fileModules !== null ? fileModules.calls : [];
  for (const call of calls) {
    const f = ([call, index]: [ExprId, u32]): [ExprId, Pinned<InnerModule>] | null => {
      if (fileModules === null) return null;
      return [call, fileModules.modules[index]];
    };
    const exprId = f(call);
    if (exprId === null) continue;
    const f2 = ([call, inner]: [ExprId, Pinned<InnerModule>]): [ExprId, ModuleRef] | null => {
      const commonjsModule = text.places.asCommonjsModule(inner);
      if (commonjsModule === null) return null;
      return [call, commonjsModule];
    };
    const f22 = f2(exprId);
    if (f22 === null) continue;
    const [call2, module] = f22;
    if (findOpenMarker(module) !== null) taken.lookAtAnswer(text, call2, module, holders);
  }
  if (holders.length === 0) return taken;
  sharedSortByKey<[SymbolId, Held, ModuleRef], SymbolId>(holders.all(), holder => holder[0], u32Cmp);
  const heldBy = (binding: Binding): Lasting<[SymbolId, Held, ModuleRef][]> => {
    const name = binding.kind === BindingTag.Symbol ? binding.value : SYMBOL_ID_NONE;
    const first = partitionPoint(holders.room, 0, holders.length, holder => symbolIdCmp(holder[0], name) < 0);
    const vec: Pinned<Vec<[SymbolId, Held, ModuleRef]>> = new Vec<[u32, Held, ModuleRef]>();
    for (let i = first; i < holders.length; i++) {
      const holder = holders.room[i];
      if (holder[0] !== name) break;
      vec.push(holder);
    }
    return vec.all();
  };
  const stars = pinned(findInlineStars(new InlineStarInput(text.file, text.atoms, hir, bound, text.builtins, text.bind.knownHelpers)));
  const end = hir.exprs.length;
  for (let reference = 0; reference < end; reference++) {
    if (!bound.isEvaluatedIdent(reference) || stars.all().some(x => x.holds(hir, reference)) || isReadBySpreadAlone(text, reference))
      continue;
    const left = heldBy(bound.binding(reference));
    for (const [, held, module] of left) {
      if (!decisions.isDeadExpr(reference) && !bound.isInTypeQuery(reference)) taken.lookAtUse(text, reference, held, module);
    }
  }
  const end2 = hir.exportSpecs.length;
  const list = hir.importEquals;
  const end3 = (list !== null ? list.all() : []).length;
  const implicitReferences = bound.runtime.implicitReferences();
  for (let i = 0; i < end2; i++) {
    const binding = bound.exportedBinding(i);
    const left = heldBy(binding);
    for (const [, held, module] of left) taken.take(held, module);
  }
  for (let binding = 0; binding < end3; binding++) {
    const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
    const isEvaluated = searchBy(text.analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
    const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
    if (binding2 === null) continue;
    const left = heldBy(binding2);
    for (const [, held, module] of left) taken.take(held, module);
  }
  for (const binding of implicitReferences) {
    const node = binding.node;
    if (node.kind === NodeDataKind.Expr && text.analysis.decisions.isDeadExpr(node.value)) continue;
    const left = heldBy(binding.binding);
    for (const [, held, module] of left) taken.take(held, module);
  }
  return taken;
}

class Mention implements Value {
  constructor(
    readonly node: ExprId,
    readonly isModuleExports: boolean,
  ) {}
}

export function findLiteralExportedUnderName(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  value: ExprId,
): [ExprId, StmtId] | null {
  const value2 = fileInSkipTypeAssertions(hir, value);
  if (hir.exprs[value2].kind.kind !== ExprKindTag.Ident) return null;
  const binding = bound.binding(value2);
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  if (!bound.isStableBinding(symbol) || bound.isVisibleToEval(symbol)) return null;
  const initializingDeclaration = bound.initializingDeclaration(symbol);
  if (!(initializingDeclaration !== null && initializingDeclaration.kind === DeclKind.Var)) return null;
  const name = initializingDeclaration.value;
  const item = bound.patParent[name];
  if (item.kind !== PatParentKind.Var) return null;
  const declaration = item.value;
  const exprId = exprIdSome(hir.varDecls[declaration].init);
  if (exprId === null) return null;
  const literal = fileInSkipTypeAssertions(hir, exprId);
  if (hir.exprs[literal].kind.kind !== ExprKindTag.Object) return null;
  const declaredAt = bound.varStmt[declaration];
  const kind = hir.stmts[declaredAt].kind;
  if (kind.kind !== StmtKindTag.Var) return null;
  const declarations = kind.value;
  if (declarations.len !== 1) return null;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec: Pinned<Vec<StmtId>> = new Vec<u32>();
  let skips = true;
  for (let i = from; i < to; i++) {
    const item = stmtIdFrom(all[i]);
    if (skips && item !== declaredAt) continue;
    skips = false;
    vec.push(item);
  }
  let statements = vec.all();
  const left = statements;
  if (left.length > 0) statements = subarray(left, 1);
  if (left.length === 0) return null;
  const left2 = statements;
  if (left2.length > 0) statements = subarray(left2, 1);
  if (left2.length === 0) return null;
  const kind2 = hir.stmts[left2[0]].kind;
  if (kind2.kind !== StmtKindTag.Expr) return null;
  const store = kind2.value;
  const kind3 = hir.exprs[fileInSkipTypeAssertions(hir, store)].kind;
  if (!(kind3.kind === ExprKindTag.Assign && kind3.op === 255)) return null;
  const stored = kind3.value;
  if (fileInSkipTypeAssertions(hir, stored) !== value2) return null;
  const end = hir.exprs.length;
  let count = 0;
  for (let item = 0; item < end; item++) {
    if (hir.exprs[item].kind.kind !== ExprKindTag.Ident) continue;
    const binding = bound.binding(item);
    if (!(binding.kind === BindingTag.Symbol && binding.value === symbol)) continue;
    count++;
  }
  return count === 1 ? [literal, declaredAt] : null;
}

/** The literals and the required modules out of which `{ .. }` or `Object.assign({ .. }, require("./a"), ..)` makes a new object. */
export function findPartsOfObject(hir: Pinned<FileInInArena>, builtins: Pinned<ResolvedBuiltins>, value: ExprId): Vec<ExprId> {
  const call = fileInSkipTypeAssertions(hir, value);
  const kind = hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.Object) {
    const vec = pinned(new Vec<u32>(64));
    vec.push(call);
    return vec.moved();
  }
  if (kind.kind === ExprKindTag.Call) {
    const parts = pinned(findArgumentsOfAssign(hir, builtins, call));
    const target = parts.length > 0 ? hir.exprs[parts.room[0]].kind : null;
    if (target !== null && target.kind === ExprKindTag.Object) return parts.moved();
    return new Vec<u32>(64);
  }
  return new Vec<u32>(64);
}

/** What `Object.assign(target, require("./a"), { .. })` is given, all of it literals, names and calls. */
export function findArgumentsOfAssign(hir: Pinned<FileInInArena>, builtins: Pinned<ResolvedBuiltins>, call: ExprId): Vec<ExprId> {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, call)].kind;
  if (kind.kind !== ExprKindTag.Call) return new Vec<u32>(64);
  const call2 = kind.value;
  const call3 = hir.calls[call2];
  const callee = fileInSkipTypeAssertions(hir, call3.callee);
  const range = call3.args.range();
  const all = hir.ids;
  const [from, to] = range;
  const arguments_ = pinned(new Vec<u32>(64));
  arguments_.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) arguments_.push(fileInSkipTypeAssertions(hir, exprIdFrom(all[i])));
  const isPart = (given: ExprId): boolean => {
    const kind = hir.exprs[given].kind;
    if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.Ident) return true;
    return false;
  };
  if (call3.chain === Chain.No && builtins.builtinOfExpression(callee) === BuiltinId.ObjectAssign) {
    const all = arguments_.all();
    if (allFrom(1, all.length, i => isPart(all[i]))) return arguments_.moved();
  }
  return new Vec<u32>(64);
}

class Replacement implements Value {
  constructor(
    public node: ExprId,
    readonly position: SitePosition,
    readonly literal: ExprId | null,
    readonly declaredAt: StmtId | null,
    readonly value: ExprId | null,
    readonly storesOrdinaryObject: boolean,
  ) {}
}

class Scan implements Value {
  constructor(
    readonly text: Pinned<Text>,
    readonly sites: Lasting<ScannedSite[]>,
    readonly summary: Pinned<ExportsSummary>,
    readonly certainHelper: (a: ExprId) => KnownHelpersPublishedShape | null,
    readonly body: BodyOfModule,
    readonly found: Inline<Pinned<ModuleText>>,
    readonly accesses: Inline<Pinned<Vec<Access>>>,
    readonly mentions: Inline<Pinned<Vec<Mention>>>,
    readonly replacements: Inline<Pinned<Vec<Pinned<Replacement>>>>,
    readonly markingCalls: Inline<Pinned<Vec<ExprId>>>,
    readonly inlineStars: Inline<Pinned<Vec<Pinned<InlineStar>>>>,
    public quietHead: u32 | null,
    public namesByStatement: Pinned<Vec<u32>> | null,
  ) {}

  positionOf(this: Pinned<Scan>, expression: ExprId): SitePosition {
    return this.text.positionIn(this.body, expression);
  }

  isStatementInOrder(this: Pinned<Scan>, expression: ExprId): boolean {
    "use inline";
    return this.text.statementOf(expression) !== null && this.positionOf(expression) === SitePosition.InOrder;
  }

  moduleOfCall(this: Pinned<Scan>, call: ExprId): ModuleRef | null {
    const text = this.text;
    const kind = text.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const id = kind.value;
    if (this.body.callback !== null) {
      const inner = text.places.findInnerCommonjsModuleOfCall(call);
      if (inner !== null) return inner;
    }
    const callee = fileInSkipTypeAssertions(text.hir, text.hir.calls[id].callee);
    if (
      text.hir.calls[id].chain !== Chain.No ||
      !text.places.isFree(callee, CommonJsVariable.Require) ||
      text.places.getMayReplaceRequire()
    )
      return null;
    const site = text.analysis.importSiteOfCall(call);
    if (site === null) return null;
    const textKind = text.analysis.importSites[site].kind;
    const site2 = this.sites[site];
    if (textKind.kind === ImportSiteKindTag.Require && site2.kind === ScannedSiteKind.Module) return site2.value;
    return null;
  }

  findRequiredModule(this: Pinned<Scan>, name: ExprId): [ModuleRef, ExprId] | null {
    const text = this.text;
    const binding = text.bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (!text.bound.isStableBinding(symbol)) return null;
    const bindingInitializer = text.bound.bindingInitializer(text.hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const value = bindingInitializer.value;
    const site = fileInSkipTypeAssertions(text.hir, value);
    const moduleOfCall = this.moduleOfCall(site);
    if (moduleOfCall === null) return null;
    return [moduleOfCall, site];
  }

  operandOfImportDefault(this: Pinned<Scan>, value: ExprId): ExprId | null {
    const text = this.text;
    const hir = text.hir;
    const kind = hir.exprs[value].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (call2.chain !== Chain.No || call2.args.len !== 1) return null;
    const helpers = text.bind.knownHelpers;
    const known = helpers.certainCallee(text.bind.files, text.file, call2.callee);
    if (known === null) return null;
    return shapeHelper(known.shape) === Helper.ImportDefault ? fileInSkipTypeAssertions(hir, fileInIdAt(hir, call2.args, 0)) : null;
  }

  findRequiredModulePastHelper(this: Pinned<Scan>, name: ExprId): [ModuleRef, ExprId, boolean] | null {
    const requiredModule = this.findRequiredModule(name);
    if (requiredModule !== null) {
      const [module, site] = requiredModule;
      return [module, site, false];
    }
    const text = this.text;
    const binding = text.bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (!text.bound.isStableBinding(symbol)) return null;
    const bindingInitializer = text.bound.bindingInitializer(text.hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const value = bindingInitializer.value;
    const answer = fileInSkipTypeAssertions(text.hir, value);
    const site = this.operandOfImportDefault(answer);
    if (site === null) return null;
    const moduleOfCall = this.moduleOfCall(site);
    if (moduleOfCall === null) return null;
    return [moduleOfCall, site, true];
  }

  create(this: Pinned<Scan>, name: SemaAtom, node: ExprId, valueNode: ExprId, value: StoredValue): Pinned<Creation> {
    return new Creation(
      name,
      node,
      value,
      valueNode,
      this.positionOf(node),
      /* isEnumerable */ true,
      /* isReadOnly */ false,
      /* isFixed */ false,
      /* start */ this.text.hir.exprs[node].pos,
      this.text.hir.exprs[node].end,
      /* order */ 0,
    );
  }

  addAccess(this: Pinned<Scan>, access: Access): void {
    this.accesses.push(access);
    const { node, name, kind } = access;
    let creation: Pinned<Creation>;
    switch (kind.kind) {
      case AccessKindTag.Store: {
        const value = kind.value;
        const [node2, valueNode]: [ExprId, ExprId] = this.text.findAssignment(node) ?? [node, EXPR_ID_NONE];
        creation = this.create(name, node2, valueNode, value);
        break;
      }
      case AccessKindTag.Update:
        creation = this.create(name, node, EXPR_ID_NONE, StoredValue.IgnoresThis);
        break;
      case AccessKindTag.Choice: {
        const creation2 = this.create(name, node, EXPR_ID_NONE, kind.value);
        const other = creation2.position;
        creation = new Creation(
          creation2.name,
          creation2.node,
          creation2.value,
          creation2.valueNode,
          sitePositionCmp(SitePosition.Sometimes, other) < 0 ? other : SitePosition.Sometimes,
          creation2.isEnumerable,
          creation2.isReadOnly,
          creation2.isFixed,
          creation2.start,
          creation2.end,
          creation2.order,
        );
        break;
      }
      case AccessKindTag.Read:
      case AccessKindTag.Call:
        return;
    }
    this.found.creations.push(creation.copy());
  }

  findReturnedExpression(this: Pinned<Scan>, getter: ExprId): ExprId | null {
    const hir = this.text.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, getter)].kind;
    if (kind.kind !== ExprKindTag.Fn) return null;
    const function_ = kind.value;
    const function2 = hir.fns[function_];
    if (!function2.params.isEmpty() || (function2.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return null;
    const body = function2.body;
    switch (body.kind) {
      case FnBodyKind.Expr:
        return body.value;
      case FnBodyKind.Block: {
        const statements = body.value;
        if (statements.len === 1) {
          const kind = hir.stmts[fileInIdAt(hir, statements, 0)].kind;
          if (kind.kind === StmtKindTag.Return) {
            const returned = kind.value;
            return exprIdSome(returned);
          }
          return null;
        }
        return null;
      }
      case FnBodyKind.None:
        return null;
    }
  }

  findBindingAlias(this: Pinned<Scan>, returned: ExprId): AliasTarget | null {
    const text = this.text;
    const file = this.text.file;
    const binding = text.bound.binding(returned);
    if (binding.kind !== BindingTag.Symbol) return null;
    const id = binding.value;
    const callback = this.body.callback;
    const unit: CodeUnit = callback !== null ? { kind: CodeUnitKind.Function, value: callback } : { kind: CodeUnitKind.File };
    const isDeclaredAtTop = text.bound.symbolScope(id) === text.bound.topScope(text.hir, unit);
    const bindingKind = text.bound.bindingKind(id);
    let hasVariable: boolean;
    switch (bindingKind) {
      case BindingKind.Var:
      case BindingKind.Let:
      case BindingKind.Const:
      case BindingKind.Class:
      case BindingKind.Function:
        hasVariable = true;
        break;
      default:
        hasVariable = false;
    }
    return isDeclaredAtTop && hasVariable && text.bound.hasRuntimeValue(id)
      ? { kind: AliasTargetKind.Binding, value: new Sym(file, id) }
      : null;
  }

  findAliasTarget(
    this: Pinned<Scan>,
    returned: ExprId,
    definition: ExprId,
    isReadBehindBody: boolean,
  ): [AliasTarget, boolean, ExprId | null] | null {
    const text = this.text;
    const hir = text.hir;
    const returned2 = fileInSkipTypeAssertions(hir, returned);
    if (hir.exprs[returned2].kind.kind === ExprKindTag.Ident) {
      const bindingAlias = this.findBindingAlias(returned2);
      return bindingAlias !== null ? [bindingAlias, false, null] : null;
    }
    const exprId = fileInMemberKey(hir, returned2);
    if (exprId === null) return null;
    const [object, key] = exprId;
    const kind = hir.exprs[returned2].kind as ExprKind;
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
    const chain = kind.chain;
    const name = text.plainNameOfKey(key);
    if (name === null) return null;
    const object2 = fileInSkipTypeAssertions(hir, object);
    const operand = this.operandOfImportDefault(object2);
    const object3 = operand ?? object2;
    if (chain !== Chain.No || hir.exprs[object3].kind.kind !== ExprKindTag.Ident) return null;
    const requiredModulePastHelper = this.findRequiredModulePastHelper(object3);
    if (requiredModulePastHelper === null) return null;
    const [module, site, isPastHelper] = requiredModulePastHelper;
    if (operand !== null && isPastHelper) return null;
    const callback = this.body.callback;
    let liesInOwnBody: boolean;
    if (callback === null) {
      liesInOwnBody = true;
    } else {
      const owner = text.bound.fns[callback].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const written = owner.value;
        liesInOwnBody = hir.exprs[written].pos <= hir.exprs[site].pos && hir.exprs[site].end <= hir.exprs[written].end;
      } else {
        liesInOwnBody = false;
      }
    }
    const isLoadedBefore =
      this.positionOf(site) === SitePosition.InOrder &&
      ((isReadBehindBody && liesInOwnBody) || hir.exprs[site].end <= hir.exprs[definition].pos);
    const needsMarker = operand !== null || isPastHelper;
    const handedToHelper = operand !== null ? object3 : null;
    return isLoadedBefore ? [{ kind: AliasTargetKind.Member, module, name }, needsMarker, handedToHelper] : null;
  }

  addAlias(this: Pinned<Scan>, name: SemaAtom, target: AliasTarget, getter: DefinedGetter): void {
    const { definition: node, returned } = getter;
    this.found.aliases.push(
      new Alias(
        name,
        target,
        node,
        target.kind === AliasTargetKind.Binding ? this.text.classifyValue(returned, 0) : StoredValue.Unknown,
        getter.isEnumerable,
        /* isSeenUnfilled */ false,
        getter.needsMarker,
        /* isDefinedInFrontOfLoad */ getter.isInFrontOfLoad,
        getter.isFixed,
        returned,
        /* start */ this.text.hir.exprs[node].pos,
        this.text.hir.exprs[returned].pos,
      ),
    );
  }

  addDefinition(this: Pinned<Scan>, object: ExprId, callNode: ExprId): true | null {
    const text = this.text;
    const hir = text.hir;
    const kind = hir.exprs[callNode].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (
      !text.definesProperty(call2.callee) ||
      call2.args.len !== 3 ||
      fileInIdAt(hir, call2.args, 0) !== object ||
      !this.isStatementInOrder(callNode)
    )
      return null;
    const name = text.plainConstantName(fileInIdAt(hir, call2.args, 1));
    if (name === null) return null;
    const descriptor = fileInIdAt(hir, call2.args, 2);
    const written = WrittenDescriptor.read(hir, text.decisions, descriptor);
    if (written === null) return null;
    const isEnumerable = written.isEnumerable === true;
    const isMethod = (value: ExprId): boolean => {
      const kind = hir.exprs[value].kind;
      if (kind.kind === ExprKindTag.Fn) {
        const function_ = kind.value;
        if (hir.fns[function_].kind === FnKind.Method) return true;
      }
      return false;
    };
    const part = written.part;
    switch (part.kind) {
      case DescribedPartKind.Data:
        if (part.value !== null) {
          const value = part.value;
          const isWritable = part.isWritable;
          if (!isMethod(value)) {
            const creation = this.create(name, callNode, value, text.classifyValue(value, 0));
            this.found.creations.push(
              new Creation(
                creation.name,
                creation.node,
                creation.value,
                creation.valueNode,
                creation.position,
                isEnumerable,
                /* isReadOnly */ isWritable !== true,
                /* isFixed */ isWritable !== true && written.isConfigurable !== true,
                creation.start,
                creation.end,
                creation.order,
              ),
            );
            this.found.definedValues.push([callNode, name]);
            break;
          }
        }
        return null;
      case DescribedPartKind.Accessor:
        if (part.getter !== null && part.setter === null) {
          const returned = this.findReturnedExpression(part.getter);
          if (returned === null) return null;
          const behindLoad = this.findAliasTarget(returned, callNode, false);
          let target: AliasTarget;
          let needsMarker: boolean;
          let handedToHelper: u32 | null;
          if (behindLoad !== null) {
            target = behindLoad[0];
            needsMarker = behindLoad[1];
            handedToHelper = behindLoad[2];
          } else {
            const aliasTarget = this.findAliasTarget(returned, callNode, true);
            if (aliasTarget === null) return null;
            target = aliasTarget[0];
            needsMarker = aliasTarget[1];
            handedToHelper = aliasTarget[2];
          }
          const getter = new DefinedGetter(
            /* definition */ callNode,
            returned,
            isEnumerable,
            needsMarker,
            /* isInFrontOfLoad */ behindLoad === null,
            /* isFixed */ written.isConfigurable !== true,
          );
          this.addAlias(name, target, getter);
          if (handedToHelper !== null) this.found.holdersInErasedGetters.push(handedToHelper);
          const statementOf = text.statementOf(callNode);
          if (statementOf !== null) this.found.erased.push(statementOf);
          break;
        }
        return null;
    }
    return true;
  }

  addNamesOfHelper(this: Pinned<Scan>, writtenAt: StmtId, definition: ExprId, isReadBehindBody: boolean): true | null {
    const text = this.text;
    const aliases = pinned(new Vec<[u32, AliasTarget, u32, boolean, boolean, boolean]>());
    let marksModule: boolean = false;
    const names = this.summary.names;
    if (this.namesByStatement === null) {
      const end = names.length;
      const byStatement = pinned(new Vec<u32>());
      byStatement.reserve(end);
      for (let item = 0; item < end; item++) byStatement.push(item);
      sortByU32(byStatement.all(), given => storedNameStatement(names.room[given]));
      this.namesByStatement = byStatement;
    }
    const byStatement = this.namesByStatement;
    const first = partitionPoint(byStatement.room, 0, byStatement.length, given => storedNameStatement(names.room[given]) < writtenAt);
    for (let i = first; i < byStatement.length; i++) {
      const stored = names.room[byStatement.room[i]];
      if (storedNameStatement(stored) !== writtenAt) break;
      switch (stored.kind) {
        case StoredNameKind.Getter: {
          const { name, getter, isEnumerable } = stored;
          const returned = this.findReturnedExpression(getter);
          if (returned === null) return null;
          const behindLoad = this.findAliasTarget(returned, definition, isReadBehindBody);
          let target: AliasTarget;
          let needsMarker: boolean;
          let handedToHelper: u32 | null;
          if (behindLoad !== null) {
            target = behindLoad[0];
            needsMarker = behindLoad[1];
            handedToHelper = behindLoad[2];
          } else {
            const aliasTarget = this.findAliasTarget(returned, definition, true);
            if (aliasTarget === null) return null;
            target = aliasTarget[0];
            needsMarker = aliasTarget[1];
            handedToHelper = aliasTarget[2];
          }
          if (handedToHelper !== null) return null;
          const isInFrontOfLoad = behindLoad === null;
          aliases.push([name, target, returned, isEnumerable, needsMarker, isInFrontOfLoad]);
          break;
        }
        case StoredNameKind.Value: {
          const { name, value } = stored;
          if (name === esModule && exprIdIsNone(value)) {
            marksModule = true;
            break;
          }
          return null;
        }
        case StoredNameKind.AllOf:
          return null;
      }
    }
    if ((aliases.length === 0 && !marksModule) || !aliases.all().every(x => text.isPlainName(x[0]))) return null;
    const isFixed = this.definesFixedGetters(definition);
    const all = aliases.all();
    for (const [name, target, returned, isEnumerable, needsMarker, isInFrontOfLoad] of all) {
      const getter: DefinedGetter = new DefinedGetter(definition, returned, isEnumerable, needsMarker, isInFrontOfLoad, isFixed);
      this.addAlias(name, target, getter);
    }
    if (marksModule) {
      const creation = this.create(esModule, definition, EXPR_ID_NONE, StoredValue.IgnoresThis);
      const kind = text.hir.exprs[definition].kind;
      const x = kind.kind === ExprKindTag.Call && text.definesProperty(text.hir.calls[kind.value].callee);
      this.found.creations.push(
        new Creation(
          creation.name,
          creation.node,
          creation.value,
          creation.valueNode,
          creation.position,
          /* isEnumerable */ false,
          /* isReadOnly */ true,
          /* isFixed */ !x,
          creation.start,
          creation.end,
          creation.order,
        ),
      );
      this.markingCalls.push(definition);
    }
    this.found.erased.push(writtenAt);
    return true;
  }

  definesFixedGetters(this: Pinned<Scan>, definition: ExprId): boolean {
    const hir = this.text.hir;
    const kind = hir.exprs[definition].kind;
    if (kind.kind !== ExprKindTag.Call) return false;
    const call = kind.value;
    const certainHelper = this.certainHelper(hir.calls[call].callee);
    if (
      certainHelper !== null &&
      (certainHelper === KnownHelpersPublishedShape.ExportDefinesGetters ||
        certainHelper === KnownHelpersPublishedShape.ExportGettersOfLiteral ||
        certainHelper === KnownHelpersPublishedShape.ExportGettersIfMissing ||
        certainHelper === KnownHelpersPublishedShape.ExportMarksModuleAndDefinesGetters)
    )
      return true;
    return false;
  }

  findHolderOfReturned(this: Pinned<Scan>, returned: ExprId): SymbolId | null {
    const text = this.text;
    const key = fileInMemberKey(text.hir, fileInSkipTypeAssertions(text.hir, returned));
    if (key === null) return null;
    const object = key[0];
    const binding = text.bound.binding(fileInSkipTypeAssertions(text.hir, object));
    if (binding.kind !== BindingTag.Symbol) return null;
    const holder = binding.value;
    const callback = this.body.callback;
    if (callback === null) return null;
    const body: CodeUnit = { kind: CodeUnitKind.Function, value: callback };
    const isOwn = text.bound.symbolScope(holder) === text.bound.topScope(text.hir, body);
    const bindingKind = text.bound.bindingKind(holder);
    const isTested = bindingKind === BindingKind.Var || bindingKind === BindingKind.Let || bindingKind === BindingKind.Const;
    return isOwn && isTested && !text.bound.isVisibleToEval(holder) ? holder : null;
  }

  /** The getters of a bundled body that stay what the body defines first: nothing replaces its exports. */
  findFixedGetters(this: Pinned<Scan>): Vec<Pinned<FixedGetter>> {
    const found = this.found;
    const holds = this.body.callback === null || !found.aliases.all().some(x => x.isFixed);
    if (
      holds ||
      this.replacements.length !== 0 ||
      found.usesModuleObject ||
      this.summary.moduleObjectEscapes ||
      this.summary.replacedBy !== null
    )
      return new Vec<Pinned<FixedGetter>>();
    const all = found.aliases.all();
    const vec = pinned(new Vec<Pinned<FixedGetter>>());
    for (const item of all) {
      if (!(
        item.isFixed &&
        !item.needsMarker &&
        rangeOf(found.aliases.all(), item.name, it => it.name).length === 1 &&
        found.creationsOf(item.name).length === 0 &&
        this.runsNothingElseInFrontOf(item.start)
      ))
        continue;
      const f = (alias: Pinned<Alias>): Pinned<FixedGetter> | null => {
        const target = alias.target;
        let holder: SymbolId | null;
        if (target.kind === AliasTargetKind.Binding) {
          holder = null;
        } else {
          const holderOfReturned = this.findHolderOfReturned(alias.returned);
          if (holderOfReturned === null) return null;
          holder = holderOfReturned;
        }
        return new FixedGetter(alias.name, alias.target, holder);
      };
      const fixedGetter = f(item);
      if (fixedGetter === null) continue;
      vec.push(fixedGetter);
    }
    return vec.moved();
  }

  addStar(this: Pinned<Scan>, exports: ExprId, callNode: ExprId): true | null {
    const text = this.text;
    const hir = text.hir;
    const kind = hir.exprs[callNode].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const call2 = hir.calls[call];
    if (this.body.callback !== null || call2.chain !== Chain.No || !this.isStatementInOrder(callNode)) return null;
    const range = call2.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const arguments_ = pinned(new Vec<u32>());
    arguments_.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) arguments_.push(exprIdFrom(all[i]));
    const shape = this.certainHelper(call2.callee);
    if (shape === null) return null;
    let source: ExprId;
    done: {
      if (shape === KnownHelpersPublishedShape.ExportStarBindsNamesTheTargetLacks && arguments_.length === 2) {
        const source2 = arguments_.room[0];
        const target = arguments_.room[1];
        if (target === exports && this.starBindsGetters(call2.callee)) {
          source = source2;
          break done;
        }
      }
      done2: {
        if (shape === KnownHelpersPublishedShape.ExportStarOfKeysIfMissing && arguments_.length === 2) {
          const source2 = arguments_.room[0];
          const target = arguments_.room[1];
          if (target === exports) {
            source = source2;
            break done2;
          }
        }
        done3: {
          if (shape === KnownHelpersPublishedShape.ReExportCopiesAllButDefault && arguments_.length === 3) {
            const copied = arguments_.room[0];
            const source2 = arguments_.room[1];
            const target = arguments_.room[2];
            if (target === exports && this.isCopiedToExports(copied)) {
              source = source2;
              break done3;
            }
          }
          return null;
        }
      }
    }
    const required = fileInSkipTypeAssertions(hir, source);
    const module = this.moduleOfCall(required);
    if (module === null) return null;
    const statement = text.statementOf(callNode);
    if (statement === null) return null;
    this.found.stars.push(
      new Star(
        module,
        callNode,
        required,
        statement,
        /* start */ hir.exprs[callNode].pos,
        /* isInLine */ false,
        /* redefinesNames */ false,
        /* leavesListedNames */ false,
        /* copiesHiddenNames */ (shape as KnownHelpersPublishedShape) === KnownHelpersPublishedShape.ReExportCopiesAllButDefault,
      ),
    );
    return true;
  }

  isCopiedToExports(this: Pinned<Scan>, object: ExprId): boolean {
    const { hir, bound } = this.text;
    const bindingOf = (name: ExprId): Binding => bound.binding(fileInSkipTypeAssertions(hir, name));
    if (this.replacements.length !== 1) return false;
    const replacement = this.replacements.room[0];
    const kind = hir.exprs[replacement.node].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
    const value = kind.value;
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind2.kind !== ExprKindTag.Call) return false;
    const copy_ = kind2.value;
    const copy = hir.calls[copy_];
    const shape = this.certainHelper(copy.callee);
    const holds =
      shape === KnownHelpersPublishedShape.ToCommonJsCopiesOntoNewMarkedObject &&
      copy.chain === Chain.No &&
      copy.args.len === 1 &&
      bindingOf(object).kind === BindingTag.Symbol;
    return holds && equalsBinding(bindingOf(fileInIdAt(hir, copy.args, 0)), bindingOf(object));
  }

  addInlineStar(this: Pinned<Scan>, star: Pinned<InlineStar>): boolean {
    const text = this.text;
    const hir = text.hir;
    if (this.found.stars.all().some(x => x.call === star.call)) return true;
    const requiredModule = this.findRequiredModule(star.holderName);
    if (requiredModule === null) return false;
    const [module, site] = requiredModule;
    if (
      this.body.callback !== null ||
      !this.isStatementInOrder(star.call) ||
      this.positionOf(site) !== SitePosition.InOrder ||
      hir.exprs[site].end > star.start
    )
      return false;
    const list = star.list;
    if (list !== null) {
      const names = readListOfNames(hir, text.bound, this.inlineStars.all(), list);
      if (names === null) return false;
      this.found.namesLeftByStars.add(names.all());
    }
    const end = hir.exprs.length;
    for (let item = 0; item < end; item++) {
      const kind = hir.exprs[item].kind;
      if (!(
        kind.kind === ExprKindTag.Ident &&
        star.holds(hir, item) &&
        equalsBinding(text.bound.binding(item), { kind: BindingTag.Symbol, value: star.holder })
      ))
        continue;
      this.found.holdersInErasedGetters.push(item);
    }
    this.found.erased.push(star.statement);
    this.found.stars.push(
      new Star(
        module,
        star.call,
        /* required */ EXPR_ID_NONE,
        star.statement,
        star.start,
        /* isInLine */ true,
        star.redefinesNames,
        star.list !== null,
        /* copiesHiddenNames */ false,
      ),
    );
    return true;
  }

  starBindsGetters(this: Pinned<Scan>, callee: ExprId): boolean {
    const text = this.text;
    const helpers = this.text.bind.knownHelpers;
    const bindsGetters = (shape: KnownHelpersPublishedShape): boolean => {
      if (
        shape === KnownHelpersPublishedShape.CreateBindingDefinesGetter ||
        shape === KnownHelpersPublishedShape.CreateBindingReusesDescriptor
      )
        return true;
      return false;
    };
    const known = helpers.certainCallee(text.bind.files, text.file, callee);
    if (known === null) return false;
    const all = known.references;
    let found: boolean = true;
    for (const knownReference of all) {
      let holds: boolean;
      switch (knownReference.kind) {
        case KnownReferenceKind.Helper: {
          const symbol = knownReference.symbol;
          const values = helpers.binding(text.file, symbol);
          if (values !== null) {
            let valuesHolds = values.functions.length !== 0;
            if (valuesHolds) {
              valuesHolds = values.functions.all().every(x => {
                const known = helpers.function(text.file, x.definition);
                return known !== null && bindsGetters(known.shape);
              });
            }
            holds = valuesHolds;
          } else {
            holds = false;
          }
          break;
        }
        case KnownReferenceKind.Global:
          holds = true;
          break;
        case KnownReferenceKind.Loaded:
        case KnownReferenceKind.Holder:
          holds = false;
          break;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  addDefinitionsOfHelper(this: Pinned<Scan>, callNode: ExprId): true | null {
    const text = this.text;
    const writtenAt = text.statementOf(callNode);
    if (writtenAt === null) return null;
    if (text.hir.exprs[callNode].kind.kind !== ExprKindTag.Call || this.positionOf(callNode) !== SitePosition.InOrder) return null;
    return this.addNamesOfHelper(writtenAt, callNode, false);
  }

  findStatementAroundLiteral(this: Pinned<Scan>, getter: ExprId): StmtId | null {
    const text = this.text;
    const parentOfExpr = text.bound.parentOfExpr(getter);
    if (parentOfExpr.kind !== ParentKind.Prop) return null;
    const property = parentOfExpr.value;
    const parent = text.parent(text.bound.propOwner[property])[1];
    if (parent.kind === ParentKind.Expr) {
      const call = parent.value;
      if (exprIdIsSome(call)) return text.statementOf(call);
    }
    return null;
  }

  addCopy(this: Pinned<Scan>, replacement: Pinned<Replacement>): boolean {
    const writtenAt = this.text.statementOf(replacement.node);
    if (writtenAt === null) return false;
    const isReadBehindBody = !this.found.isHalf && this.accesses.length === 0;
    const added = this.addNamesOfHelper(writtenAt, replacement.node, isReadBehindBody);
    if (added === null) return false;
    const all = this.summary.names.all();
    const filledAt = pinned(new Vec<u32>());
    for (const item of all) {
      const exprId = item.kind === StoredNameKind.Getter && item.statement === writtenAt ? item.getter : null;
      if (exprId === null) continue;
      const statementAroundLiteral = this.findStatementAroundLiteral(exprId);
      if (statementAroundLiteral === null) continue;
      filledAt.push(statementAroundLiteral);
    }
    this.found.erased.add(filledAt.all());
    return true;
  }

  isAskedAsSomeObject(this: Pinned<Scan>, mention: ExprId, user: ExprId): boolean {
    const text = this.text;
    const kind = text.hir.exprs[user].kind;
    switch (kind.kind) {
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And) return kind.left === mention;
        if (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) {
          const left = kind.left;
          const right = kind.right;
          const constant = text.constant(left === mention ? right : left);
          if (constant !== null && (constant.kind === ConstantKind.Undefined || constant.kind === ConstantKind.Null)) return true;
          return false;
        }
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) return true;
        if (kind.op === UnOp.Typeof) return text.constant(user) !== null;
        break;
      case ExprKindTag.Cond:
        return kind.test === mention;
    }
    return false;
  }

  addReplacement(this: Pinned<Scan>, node: ExprId, value: ExprId | null, isStatement: boolean): void {
    const hir = this.text.hir;
    const value2 = value !== null ? fileInSkipTypeAssertions(hir, value) : null;
    const named = value2 !== null && isStatement ? value2 : null;
    const named2 = named !== null ? findLiteralExportedUnderName(hir, this.text.bound, named) : null;
    const position = this.positionOf(node);
    let literal: ExprId | null;
    if (named2 !== null) {
      const literal2 = named2[0];
      literal = literal2;
    } else {
      if (value2 !== null) {
        const parts = (): Pinned<Vec<ExprId>> => findPartsOfObject(hir, this.text.builtins, value2);
        literal = isStatement && parts().length !== 0 ? value2 : null;
      } else {
        literal = null;
      }
    }
    this.replacements.push(
      new Replacement(
        node,
        position,
        literal,
        /* declaredAt */ named2 !== null ? named2[1] : null,
        value2,
        /* storesOrdinaryObject */ value2 !== null && this.makesOrdinaryObject(value2, 0),
      ),
    );
  }

  makesOrdinaryObject(this: Pinned<Scan>, value: ExprId, namesFollowed: u32): boolean {
    const { hir, bound } = this.text;
    const value2 = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
      case ExprKindTag.Object:
      case ExprKindTag.Array:
        return true;
      case ExprKindTag.Assign:
        if (kind.op === 255) return this.makesOrdinaryObject(kind.value, namesFollowed);
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        const copiesNames =
          hir.calls[call].chain === Chain.No &&
          this.certainHelper(hir.calls[call].callee) === KnownHelpersPublishedShape.ToCommonJsCopiesOntoNewMarkedObject;
        return copiesNames || pinned(findPartsOfObject(hir, this.text.builtins, value2)).length !== 0;
      }
      case ExprKindTag.Ident:
        if (namesFollowed < MAKES_ORDINARY_OBJECT_MAX_NAMES_FOLLOWED) {
          const binding = bound.binding(value2);
          if (binding.kind !== BindingTag.Symbol) return false;
          const symbol = binding.value;
          if (!bound.isStableBinding(symbol)) return false;
          const bindingInitializer = bound.bindingInitializer(hir, symbol);
          const holds =
            bindingInitializer.kind === BindingInitializerKind.Function || bindingInitializer.kind === BindingInitializerKind.Class
              ? true
              : bindingInitializer.kind === BindingInitializerKind.Expression
                ? this.makesOrdinaryObject(bindingInitializer.value, (namesFollowed + 1) >>> 0)
                : false;
          return holds;
        }
        break;
    }
    return false;
  }

  makesFunction(this: Pinned<Scan>, value: ExprId, namesFollowed: u32): boolean {
    const { hir, bound } = this.text;
    const value2 = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn:
      case ExprKindTag.Class:
        return true;
      case ExprKindTag.Assign:
        if (kind.op === 255) return this.makesFunction(kind.value, namesFollowed);
        break;
      case ExprKindTag.Ident:
        if (namesFollowed < MAKES_FUNCTION_MAX_NAMES_FOLLOWED) {
          const binding = bound.binding(value2);
          if (binding.kind !== BindingTag.Symbol) return false;
          const symbol = binding.value;
          if (!bound.isStableBinding(symbol)) return false;
          const bindingInitializer = bound.bindingInitializer(hir, symbol);
          const holds =
            bindingInitializer.kind === BindingInitializerKind.Function || bindingInitializer.kind === BindingInitializerKind.Class
              ? true
              : bindingInitializer.kind === BindingInitializerKind.Expression
                ? this.makesFunction(bindingInitializer.value, (namesFollowed + 1) >>> 0)
                : false;
          return holds;
        }
        break;
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        if (namesFollowed < MAKES_FUNCTION_MAX_NAMES_FOLLOWED) {
          // `module.exports = exports.default`
          const read = this.accesses.all().find(item => item.node === value2 && item.kind.kind === AccessKindTag.Read) ?? null;
          const creations: Lasting<Pinned<Creation>[]> = read !== null ? this.found.creationsOf(read.name) : [];
          let left: Lasting<Pinned<Creation>[]> = creations;
          let creation: Pinned<Creation> | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            const item = left2[0];
            if (item.start >= hir.exprs[value2].pos) continue;
            creation = item;
            break;
          }
          let creation3: Pinned<Creation> | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            const item = left2[0];
            if (item.start >= hir.exprs[value2].pos) continue;
            creation3 = item;
            break;
          }
          if (creation !== null && creation3 === null)
            return (
              creation.isInOrder() &&
              creation.end <= hir.exprs[value2].pos &&
              exprIdIsSome(creation.valueNode) &&
              this.makesFunction(creation.valueNode, (namesFollowed + 1) >>> 0)
            );
          return false;
        }
        break;
    }
    return false;
  }

  lookAtObject(this: Pinned<Scan>, object: ExprId, isModuleExports: boolean): void {
    const text = this.text;
    const around = this.inlineStars.all().find(item => item.holds(text.hir, object)) ?? null;
    if (around !== null) {
      const more = !isModuleExports && this.addInlineStar(around);
      this.found.hasNames &&= more;
      return;
    }
    const mention = new Mention(object, isModuleExports);
    const access = text.findAccess(object);
    if (access !== null) {
      this.mentions.push(mention);
      this.addAccess(access);
      return;
    }
    const [outermost, parent] = text.parent(object);
    if (text.bound.getAssignmentTarget(text.hir, outermost) !== null) {
      if (!isModuleExports) {
        this.found.hasNames = false;
        return;
      }
      const assignment = text.findAssignment(object);
      if (assignment !== null) {
        const [assignment2, value] = assignment;
        const isStatement = text.statementOf(assignment2) !== null;
        this.addReplacement(assignment2, value, isStatement);
        return;
      }
      this.addReplacement(object, null, false);
      return;
    }
    this.mentions.push(mention);
    let holds: boolean;
    if (parent.kind === ParentKind.Expr) {
      const user = parent.value;
      holds =
        this.isAskedAsSomeObject(outermost, user) ||
        this.addDefinition(outermost, user) !== null ||
        this.addStar(outermost, user) !== null ||
        this.addAssignment(outermost, user) ||
        this.addDefinitionsOfHelper(user) !== null;
    } else if (parent.kind === ParentKind.Stmt) {
      const user = parent.value;
      if (text.hir.stmts[user].kind.kind === StmtKindTag.If) holds = true;
      else holds = false;
    } else {
      holds = false;
    }
    this.found.hasNames &&= holds;
  }

  isComparedOrTested(this: Pinned<Scan>, expression: ExprId): boolean {
    const parent = this.text.parent(expression);
    if (parent[1].kind !== ParentKind.Expr) return false;
    const user = getValueOfParent(parent[1]);
    const kind = this.text.hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Binary) {
      const op = kind.op;
      if (op === BinOp.EqEqEq || op === BinOp.NotEqEq || op === BinOp.EqEq || op === BinOp.NotEq) return true;
      return false;
    }
    if (kind.kind === ExprKindTag.Unary) {
      const op = kind.op;
      if (op === UnOp.Typeof || op === UnOp.Not) return true;
      return false;
    }
    return false;
  }

  lookAtModuleName(this: Pinned<Scan>, name: ExprId): void {
    const text = this.text;
    const parent = text.parent(name);
    if (parent[1].kind === ParentKind.Expr) {
      const outermost = parent[0];
      const user = getValueOfParent(parent[1]);
      const key = fileInMemberKey(text.hir, user);
      if (key !== null && key[0] === outermost && !text.isDeleted(user)) {
        const builtinOfExpression = text.builtins.builtinOfExpression(user);
        if (builtinOfExpression !== null && builtinOfExpression === BuiltinId.ModuleObjectExports) {
          this.lookAtObject(user, true);
          return;
        }
        if (builtinOfExpression !== null) return;
      }
    }
    if (!this.isComparedOrTested(name)) {
      this.found.usesModuleObject = true;
      this.found.hasNames = false;
    }
  }

  addLiteral(this: Pinned<Scan>, literal: ExprId, storedAt: ExprId): boolean {
    "use inline";
    const parts = pinned(findPartsOfObject(this.text.hir, this.text.builtins, literal));
    return this.addParts(parts.all(), storedAt);
  }

  /** `Object.assign(exports, require("./a"), { own })` */
  addAssignment(this: Pinned<Scan>, exports: ExprId, call: ExprId): boolean {
    const text = this.text;
    const hir = this.text.hir;
    const arguments_ = pinned(findArgumentsOfAssign(hir, text.builtins, call));
    const isFollowed =
      arguments_.length > 1 &&
      arguments_.room[0] === fileInSkipTypeAssertions(hir, exports) &&
      this.body.callback === null &&
      !this.found.isHalf &&
      this.isStatementInOrder(call) &&
      this.addParts(subarray(arguments_.room, 1, arguments_.length), call);
    if (isFollowed) this.found.assignments.push(call);
    return isFollowed;
  }

  addParts(this: Pinned<Scan>, parts: Lasting<ExprId[]>, storedAt: ExprId): boolean {
    const text = this.text;
    const hir = text.hir;
    const storedBy = text.statementOf(storedAt);
    const creations = pinned(new Vec<Pinned<Creation>>());
    const spreads = pinned(new Vec<Pinned<SpreadOfRequired>>());
    for (const required of parts) {
      if (hir.exprs[required].kind.kind === ExprKindTag.Object) continue;
      const module = this.moduleSpread(required);
      const module2 = module !== null && this.body.callback === null ? module : null;
      if (!(module2 !== null && storedBy !== null)) return false;
      spreads.push(
        new SpreadOfRequired(
          module2,
          required,
          /* statement */ storedBy,
          /* start */ hir.exprs[required].pos,
          hir.exprs[required].end,
          /* names */ new Vec<u32>(),
        ),
      );
    }
    for (const part of parts) {
      const kind = hir.exprs[part].kind;
      const span = kind.kind === ExprKindTag.Object ? kind.value : null;
      if (span === null) continue;
      const from = span.start;
      const end = (span.start + span.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = hir.props[propIdFrom(i)];
        if (property.kind === PropKind.Spread && this.body.callback === null) {
          const required = fileInSkipTypeAssertions(hir, property.value);
          const module = this.moduleSpread(required);
          if (!(module !== null && storedBy !== null)) return false;
          spreads.push(
            new SpreadOfRequired(module, required, /* statement */ storedBy, property.start, property.end, /* names */ new Vec<u32>()),
          );
          continue;
        }
        const key = property.key;
        if (key.kind !== PropKeyKind.Name) return false;
        const name = key.value;
        const kind = property.kind;
        const isPlain2 = kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method;
        const value = text.classifyValue(property.value, 0);
        const needsLiteral = property.kind === PropKind.Method && value === StoredValue.Unknown;
        if (!isPlain2 || needsLiteral || !text.isPlainName(name)) return false;
        creations.push(
          new Creation(
            name,
            /* node */ property.value,
            value,
            property.value,
            SitePosition.InOrder,
            /* isEnumerable */ true,
            /* isReadOnly */ false,
            /* isFixed */ false,
            property.start,
            property.end,
            /* order */ 0,
          ),
        );
      }
    }
    for (const creation of creations.all()) this.found.creations.push(creation.copy());
    for (const spread of spreads.all()) {
      const it = spread.required;
      if (hir.exprs[it].kind.kind !== ExprKindTag.Ident) continue;
      this.found.holdersInErasedGetters.push(spread.required);
    }
    this.found.spreads.add(spreads.all());
    return true;
  }

  /** The module that is required at `operand`, or that the constant there holds. */
  moduleSpread(this: Pinned<Scan>, operand: ExprId): ModuleRef | null {
    const hir = this.text.hir;
    if (hir.exprs[operand].kind.kind !== ExprKindTag.Ident) return this.moduleOfCall(operand);
    const requiredModule = this.findRequiredModule(operand);
    if (requiredModule === null) return null;
    const [module, site] = requiredModule;
    const isLoadedBefore = this.positionOf(site) === SitePosition.InOrder && hir.exprs[site].end <= hir.exprs[operand].pos;
    return isLoadedBefore ? module : null;
  }

  applyReplacement(this: Pinned<Scan>): boolean {
    const text = this.text;
    if (this.replacements.length !== 1) return false;
    const replacement = this.replacements.room[0];
    const end = text.hir.exprs[replacement.node].end;
    const namesNewValue = (mention: Mention): boolean => mention.isModuleExports && text.hir.exprs[mention.node].pos >= end;
    const all = this.found.creations.all();
    const holds = replacement.position === SitePosition.InOrder && this.mentions.all().every(x => namesNewValue(x));
    const isSeenAlone = holds && all.every(x => x.position !== SitePosition.Late) && !this.found.isHalf;
    return (
      isSeenAlone &&
      (replacement.literal !== null
        ? holdsFor(this.addLiteral(replacement.literal, replacement.node), isAdded => isAdded)
        : this.addCopy(replacement))
    );
  }

  findStoresThatFill(this: Pinned<Scan>): void {
    const { text, body, accesses } = this;
    for (const creation of this.found.creations.all()) {
      if (creation.position !== SitePosition.Sometimes) continue;
      const parent = text.parent(creation.node);
      if (parent[1].kind !== ParentKind.Expr) continue;
      const store = parent[0];
      const choice = getValueOfParent(parent[1]);
      const kind = text.hir.exprs[choice].kind;
      if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) continue;
      const { left, right } = kind;
      const left2 = fileInSkipTypeAssertions(text.hir, left);
      const range = rangeOf(accesses.all(), creation.name, it => it.name);
      if (
        right === store &&
        range.some(x => x.node === left2 && x.kind.kind === AccessKindTag.Read) &&
        text.positionIn(body, choice) === SitePosition.InOrder
      )
        creation.position = SitePosition.InOrder;
    }
  }

  findFirstLoudStatement(this: Pinned<Scan>, isQuietToo: (a: Quiet, b: StmtId) => boolean): u32 {
    const { text, found } = this;
    const callOf2 = (node: ExprId): CallId | null => {
      const kind = text.hir.exprs[node].kind;
      if (kind.kind === ExprKindTag.Call) return kind.value;
      return null;
    };
    const all = found.aliases.all();
    const foundAll = found.definedValues.all();
    const all2 = this.markingCalls.all();
    const set = pinned(HashSet.default2<CallId, typeof OfCallId>(OfCallId));
    for (const item of all) {
      const value = callOf2(item.node);
      if (value === null) continue;
      set.insert(value);
    }
    for (const item of foundAll) {
      const value = callOf2(item[0]);
      if (value === null) continue;
      set.insert(value);
    }
    for (const value of all2) {
      const value2 = callOf2(value);
      if (value2 === null) continue;
      set.insert(value2);
    }
    const isDefinition = (call: CallId): boolean => set.has(call);
    const quiet = new Quiet(
      text.atoms,
      text.hir,
      text.bound,
      text.decisions,
      text.builtins,
      /* allowsReadsOfOpenGlobals */ false,
      /* runsNothing */ isDefinition,
    );
    const callback = this.body.callback;
    const fnBody = callback !== null ? text.hir.fns[callback].body : null;
    let statements: IdList<StmtId>;
    if (fnBody === null) {
      statements = text.hir.body;
    } else {
      if (fnBody !== null && fnBody.kind === FnBodyKind.Block && !this.summary.namesExportsOfFile) statements = fnBody.value;
      else return 0;
    }
    const range = statements.range();
    const ids = text.hir.ids;
    const [from, to] = range;
    let loud: u32 | null = null;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(ids[i]);
      if (!quiet.isQuietStatement(statement) && !isQuietToo(quiet, statement)) {
        loud = statement;
        break;
      }
    }
    return loud !== null ? text.hir.stmts[loud].start : 0xffffffff;
  }

  runsNothingElseInFrontOf(this: Pinned<Scan>, position: u32): boolean {
    "use inline";
    const find = (): u32 => this.findFirstLoudStatement((given, given2) => false);
    this.quietHead ??= find();
    return position <= this.quietHead;
  }

  findFirstLoudStatementButOwnStores(this: Pinned<Scan>): u32 {
    const hir = this.text.hir;
    const all = this.found.creations.all();
    const map = pinned(HashMap.default2<ExprId, ExprId, typeof OfExprId>(OfExprId));
    for (const item of all) {
      if (!item.isInOrder()) continue;
      map.insert(item.node, item.valueNode);
    }
    return this.findFirstLoudStatement((quiet, statement) => {
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.Expr) return false;
      let value: ExprId = kind.value;
      for (;;) {
        const exprId = fileInSkipTypeAssertions(hir, value);
        const stored = map.lookUp(exprId);
        if (stored === undefined) break;
        if (exprIdIsNone(stored)) return false;
        if (quiet.isQuietExpression(stored)) return true;
        value = stored;
      }
      return false;
    });
  }

  runsNothingElse(this: Pinned<Scan>): boolean {
    "use inline";
    return this.replacements.length === 0 && this.findFirstLoudStatementButOwnStores() === 0xffffffff;
  }

  findStoresOfNothing(this: Pinned<Scan>): Pinned<HashSet<ExprId, typeof OfExprId>> {
    const { text, found } = this;
    const storesUndefined = (access: Access): boolean =>
      equalsAccessKind(access.kind, { kind: AccessKindTag.Store, value: StoredValue.Undefined });
    const all = this.accesses.all();
    const vec = pinned(new Vec<Access>());
    for (const item of all) {
      if (!storesUndefined(item)) continue;
      vec.push(item);
    }
    const candidates = vec.all();
    if (!found.hasNames || this.replacements.length !== 0 || candidates.length === 0) return HashSet.default2(OfExprId);
    const quietHead = this.findFirstLoudStatementButOwnStores();
    const isFirstAtHead = (access: Access): boolean => {
      const creationsOf = found.creationsOf(access.name);
      const first = creationsOf.length > 0 ? creationsOf[0] : null;
      const assignment = text.findAssignment(access.node);
      return first !== null && assignment !== null && first.node === assignment[0] && first.isInOrder() && first.end <= quietHead;
    };
    const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    for (const value of candidates) {
      if (!isFirstAtHead(value)) continue;
      set.insert(value.node);
    }
    return set;
  }

  isFilledFirst(this: Pinned<Scan>, symbol: SymbolId): boolean {
    const hir = this.text.hir;
    const bindingInitializer = this.text.bound.bindingInitializer(hir, symbol);
    let filledAt: u32;
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Function:
        return true;
      case BindingInitializerKind.Expression: {
        const value = bindingInitializer.value;
        filledAt = hir.exprs[value].end;
        break;
      }
      case BindingInitializerKind.PatternProperty: {
        const source = bindingInitializer.source;
        filledAt = hir.exprs[source].end;
        break;
      }
      default:
        return false;
    }
    return this.runsNothingElseInFrontOf(filledAt);
  }

  checkDefinitions(this: Pinned<Scan>): void {
    const { text, body, found } = this;
    const isReadBefore = (alias: Pinned<Alias>): boolean => {
      let left = rangeOf(this.accesses.all(), alias.name, it => it.name);
      let holds: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const it = left2[0];
        if (it.kind.kind === AccessKindTag.Store) continue;
        if (text.hir.exprs[it.node].pos < alias.start || text.positionIn(body, it.node) === SitePosition.Late) {
          holds = true;
          break;
        }
      }
      return holds;
    };
    const isRefused = (alias: Pinned<Alias>): boolean => {
      const isClearedBefore = (creation: Pinned<Creation>): boolean =>
        creation.value === StoredValue.Undefined && creation.isInOrder() && !creation.isReadOnly && creation.end <= alias.start;
      const holds =
        rangeOf(found.aliases.all(), alias.name, it => it.name).length !== 1 ||
        !found.creationsOf(alias.name).every(x => isClearedBefore(x));
      return holds || isReadBefore(alias);
    };
    const isStoredAgain = (creation: Pinned<Creation>): boolean => {
      const all = found.creationsOf(creation.name);
      return creation.isReadOnly && all.some(x => x.node !== creation.node);
    };
    const all = found.aliases.all();
    let best: Pinned<Alias> | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      const key = item.start;
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    const aliass = found.aliases.all();
    if (
      aliass.some(x => isRefused(x)) ||
      found.creations.all().some(x => isStoredAgain(x)) ||
      (found.isHalf && best !== null && !this.runsNothingElseInFrontOf(best.start))
    ) {
      this.found.hasNames = false;
      return;
    }
    const isSeenUnfilled = (alias: Pinned<Alias>): boolean => {
      const target = alias.target;
      if (target.kind === AliasTargetKind.Binding) {
        const symbol = target.value;
        return found.isHalf && !this.isFilledFirst(symbol.id);
      }
      return false;
    };
    const foundAliass = found.aliases.all();
    const seenUnfilled = pinned(new Vec<boolean>());
    seenUnfilled.reserve(foundAliass.length);
    for (const item of foundAliass) seenUnfilled.push(isSeenUnfilled(item));
    const { creations, aliases } = this.found;
    creations.retain(creation => rangeOf(aliases.all(), creation.name, it => it.name).length === 0);
    const aliasesAliass = aliases.all();
    const seenUnfilledAll = seenUnfilled.all();
    const count = Math.min(aliasesAliass.length, seenUnfilledAll.length);
    for (let i = 0; i < count; i++) {
      const alias = aliasesAliass[i];
      const isSeenUnfilled = seenUnfilledAll[i];
      alias.isSeenUnfilled = isSeenUnfilled;
    }
  }

  findMarker(this: Pinned<Scan>): void {
    const { text, body, found } = this;
    const creations = pinned(vecOf(found.creationsOf(esModule).map(x => pinned(x.copy()))));
    const isTrue = (value: ExprId): boolean => {
      const exprId = exprIdSome(value);
      const constant = exprId !== null ? text.constant(exprId) : null;
      return constant !== null && equalsConstant(constant, { kind: ConstantKind.Boolean, value: true });
    };
    const isMarkedByCall = (creation: Pinned<Creation>): boolean => {
      const node = creation.node;
      return this.markingCalls.all().includes(node);
    };
    const isReadBefore = (creation: Pinned<Creation>): boolean => {
      let left = rangeOf(this.accesses.all(), esModule, it => it.name);
      let holds: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const it = left2[0];
        if (it.kind.kind === AccessKindTag.Store) continue;
        if (text.hir.exprs[it.node].pos < creation.start || text.positionIn(body, it.node) === SitePosition.Late) {
          holds = true;
          break;
        }
      }
      return holds;
    };
    let written: boolean | null;
    if (found.aliasOf(esModule) !== null) {
      written = null;
    } else if (creations.length === 0) {
      written = false;
    } else if (creations.length === 1) {
      const creation = creations.room[0];
      written =
        (creation.isInOrder() &&
          (isTrue(creation.valueNode) || isMarkedByCall(creation)) &&
          text.statementOf(creation.node) !== null &&
          !isReadBefore(creation) &&
          (!found.isHalf || this.runsNothingElseInFrontOf(creation.start))) ||
        null;
    } else {
      written = null;
    }
    const marker = written !== null && written === this.summary.marker ? written : null;
    const isLeftToStars = written === false && this.summary.marker === null && !(found.stars.length === 0 && found.spreads.length === 0);
    const isDefinedWithoutStore =
      creations.all().some(x => isMarkedByCall(x)) || (written === false && this.summary.marker !== false && !isLeftToStars);
    if (isDefinedWithoutStore && marker !== true) {
      this.found.hasNames = false;
      return;
    }
    const found2 = this.found;
    found2.marker = marker;
    found2.isMarkerLeftToStars = isLeftToStars;
    if (marker !== null && marker && creations.length === 1) {
      const creation = creations.room[0];
      found2.isMarkerFixed = creation.isFixed;
      found2.isMarkerHiddenFromLoops = !creation.isEnumerable;
      found2.markerNodes.push(creation.node);
      const statementOf = text.statementOf(creation.node);
      if (statementOf !== null) found2.erased.push(statementOf);
      found2.creations.retain(it => it.name !== esModule);
      found2.definedValues.retain(it => it[1] !== esModule);
    }
  }

  collectOwnAccesses(this: Pinned<Scan>, storesOfNothing: Pinned<HashSet<ExprId, typeof OfExprId>>): void {
    const found = this.found;
    const all = this.accesses.all();
    const foundAll = found.definedValues.all();
    const all2 = found.markerNodes.all();
    const vec = pinned(new Vec<OwnAccess>());
    for (const item of all) {
      const { node: x, name: x2 } = item;
      const isStoreOnly = item.kind.kind === AccessKindTag.Store;
      vec.push(
        new OwnAccess(/* node */ x, /* name */ x2, isStoreOnly, /* saysMarker */ false, /* storesNothing */ storesOfNothing.has(item.node)),
      );
    }
    for (const item of foundAll) {
      vec.push(
        new OwnAccess(/* node */ item[0], /* name */ item[1], /* isStoreOnly */ true, /* saysMarker */ false, /* storesNothing */ false),
      );
    }
    for (const item of all2) {
      const name = esModule;
      vec.push(new OwnAccess(/* node */ item, name, /* isStoreOnly */ true, /* saysMarker */ true, /* storesNothing */ false));
    }
    found.ownAccesses.become(vec);
    sharedSortUnstableByKey(found.ownAccesses.all(), access => access.node, u32Cmp);
    const accesss = this.accesses.all();
    const vec2 = pinned(new Vec<u32>());
    for (const item of accesss) {
      if (item.kind.kind === AccessKindTag.Store) continue;
      vec2.push(item.name);
    }
    found.namesRead.become(vec2);
    found.namesRead.add(this.summary.namesReadByOwnText.all());
    const accesss2 = this.accesses.all();
    const vec3 = pinned(new Vec<u32>());
    for (const item of accesss2) {
      if (item.kind.kind !== AccessKindTag.Call) continue;
      vec3.push(item.name);
    }
    found.namesCalled.become(vec3);
  }

  finish(this: Pinned<Scan>): Pinned<ModuleText> {
    if (this.replacements.length !== 0) this.found.hasNames = this.found.hasNames && this.applyReplacement();
    sharedSortByKey(this.found.creations.all(), (it: Pinned<Creation>): [u32, u32] => [it.name, it.start], u32AndU32CmpOrd2);
    sharedSortByKey(this.found.aliases.all(), (it: Pinned<Alias>): [u32, u32] => [it.name, it.start], u32AndU32CmpOrd2);
    sharedSortByKey(this.accesses.all(), it => it.name, u32Cmp);
    this.found.fixedGetters.become(this.findFixedGetters());
    const found = this.found;
    const knows = (name: SemaAtom): boolean => found.creationsOf(name).length !== 0 || found.aliasOf(name) !== null;
    const all = this.summary.names.all();
    let holds: boolean = true;
    for (const item of all) {
      let holds2: boolean;
      if (item.kind === StoredNameKind.Value || item.kind === StoredNameKind.Getter) {
        holds2 = knows(item.name);
      } else {
        const statement = item.statement;
        holds2 = found.stars.all().some(x => x.statement === statement) || found.spreads.all().some(x => x.statement === statement);
      }
      if (!holds2) {
        holds = false;
        break;
      }
    }
    this.found.hasNames &&= holds;
    const aliass = this.found.aliases.all();
    const isAskedBehindBody = !this.found.isHalf && this.accesses.length === 0;
    this.found.hasNames &&= isAskedBehindBody || !aliass.some(x => x.isDefinedInFrontOfLoad);
    this.findStoresThatFill();
    const replacements = this.replacements.all();
    this.found.isReplacedLate = this.found.usesModuleObject || replacements.some(x => x.position === SitePosition.Late);
    const replacements2 = this.replacements.all();
    this.found.exportsOrdinaryObject =
      !this.found.usesModuleObject && !this.found.needsWrappedBody && replacements2.every(x => x.storesOrdinaryObject);
    let exportsFunction: boolean = !this.found.usesModuleObject && !this.found.needsWrappedBody;
    if (exportsFunction) {
      if (this.replacements.length === 1) {
        const only = this.replacements.room[0];
        const start = this.text.hir.exprs[only.node].pos;
        const mentions = this.mentions.all();
        exportsFunction =
          only.position === SitePosition.InOrder &&
          mentions.some(x => this.text.hir.exprs[x.node].pos < start) &&
          only.value !== null &&
          this.makesFunction(only.value, 0);
      } else {
        exportsFunction = false;
      }
    }
    this.found.exportsFunction = exportsFunction;
    this.found.isHalf = this.found.isHalf && !this.runsNothingElse();
    const storesOfNothing = this.findStoresOfNothing();
    if (this.found.hasNames) this.checkDefinitions();
    if (this.found.hasNames) this.findMarker();
    if (this.found.hasNames) this.collectOwnAccesses(storesOfNothing);
    const found2 = pinned(this.found.moved());
    sortPart(found2.erased.room, 0, found2.erased.length, (x, y) => stmtIdCmp(x, y));
    found2.erased.dedup((x, y) => x === y);
    const creations = found2.creations.all();
    const aliass2 = found2.aliases.all();
    const vec = pinned(new Vec<u32>());
    for (const creation of creations) {
      if (creation.isEnumerable) continue;
      vec.push(creation.name);
    }
    for (const item of aliass2) {
      if (item.isEnumerable) continue;
      vec.push(item.name);
    }
    found2.namesHiddenFromLoops.become(vec);
    sortPart(found2.namesHiddenFromLoops.room, 0, found2.namesHiddenFromLoops.length, (x, y) => orderOf(x, y));
    found2.namesHiddenFromLoops.dedup((x, y) => x === y);
    if (!found2.hasNames) {
      found2.creations.become(new Vec<Pinned<Creation>>());
      found2.aliases.become(new Vec<Pinned<Alias>>());
      found2.erased.become(new Vec<u32>());
      found2.definedValues.become(new Vec<[u32, u32]>());
      found2.marker = null;
    }
    return found2;
  }
}

const MAKES_ORDINARY_OBJECT_MAX_NAMES_FOLLOWED: u32 = 8;

const MAKES_FUNCTION_MAX_NAMES_FOLLOWED: u32 = 8;

function beginScan(
  text: Pinned<Text>,
  sites: Lasting<ScannedSite[]>,
  summary: Pinned<ExportsSummary>,
  certainHelper: (a: ExprId) => KnownHelpersPublishedShape | null,
  callback: FnId | null,
  isHalf: boolean,
): Pinned<Scan> {
  return new Scan(
    text,
    sites,
    summary,
    certainHelper,
    new BodyOfModule(callback, text.findFirstReturn(callback)),
    /* found */ new ModuleText(
      text.file,
      /* inner */ callback,
      isHalf,
      /* hasNames */ !summary.objectEscapes && !summary.moduleObjectEscapes && summary.replacedBy === null,
      new Vec<OwnAccess>(),
      /* creations */ new Vec<Pinned<Creation>>(),
      /* aliases */ new Vec<Pinned<Alias>>(),
      new Vec<Pinned<FixedGetter>>(),
      /* definedValues */ new Vec<[u32, u32]>(),
      /* markerNodes */ new Vec<u32>(),
      /* erased */ new Vec<u32>(),
      new Vec<Pinned<Star>>(),
      /* spreads */ new Vec<Pinned<SpreadOfRequired>>(),
      /* assignments */ new Vec<u32>(),
      /* namesLeftByStars */ new Vec<u32>(),
      /* holdersInErasedGetters */ new Vec<u32>(),
      /* namesRead */ new Vec<u32>(),
      /* namesCalled */ new Vec<u32>(),
      /* marker */ null,
      /* isMarkerFixed */ false,
      /* isMarkerHiddenFromLoops */ false,
      /* isMarkerLeftToStars */ false,
      /* isMarkerIgnoredByImports */ false,
      /* runsInPlace */ false,
      /* namesHiddenFromLoops */ new Vec<u32>(),
      /* needsWrappedBody */ false,
      /* usesModuleObject */ summary.moduleObjectEscapes,
      /* isReplacedLate */ false,
      /* exportsOrdinaryObject */ false,
      /* exportsFunction */ false,
    ),
    /* accesses */ new Vec<Access>(),
    /* mentions */ new Vec<Mention>(),
    /* replacements */ new Vec<Pinned<Replacement>>(),
    /* markingCalls */ new Vec<u32>(),
    callback !== null
      ? new Vec<Pinned<InlineStar>>()
      : findInlineStars(new InlineStarInput(text.file, text.atoms, text.hir, text.bound, text.builtins, text.bind.knownHelpers)),
    /* quietHead */ null,
    /* namesByStatement */ null,
  );
}

function scanTextsOfInnerModules(
  text: Pinned<Text>,
  sites: Lasting<ScannedSite[]>,
  innerModules: Lasting<Pinned<InnerModule>[]>,
  summaries: Lasting<Pinned<ExportsSummary>[]>,
  certainHelper: (a: ExprId) => KnownHelpersPublishedShape | null,
  half: (a: ModuleRef) => boolean,
): Vec<Pinned<ModuleText>> {
  const parameters = pinned(roomy<[u32, u32]>(2 * innerModules.length));
  const scans = pinned(roomy<Pinned<Scan>>(innerModules.length));
  const count = Math.min(innerModules.length, summaries.length);
  for (let i = 0; i < count; i++) {
    const inner = innerModules[i];
    const summary = summaries[i];
    const named = inner.exportsParameter;
    const innerNamed = inner.moduleParameter;
    for (const item of [named, innerNamed] as const) {
      if (item === null) continue;
      parameters.push([item, i]);
    }
    const isHalf = half({ kind: ModuleRefKind.Inner, file: text.file, callback: inner.callback });
    const callback: FnId | null = inner.callback;
    scans.push(beginScan(text, sites, summary, certainHelper, callback, isHalf));
  }
  sharedSortUnstable5<u32>(parameters.all(), u32Cmp);
  const end = text.hir.exprs.length;
  for (let name = 0; name < end; name++) {
    if (!text.bound.isEvaluatedIdent(name) || text.decisions.isDeadExpr(name)) continue;
    const binding = text.bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const at = searchBy(parameters.all(), x => symbolIdCmp(x[0], symbol));
    if (!!(at instanceof ThrownUsize)) continue;
    const index = parameters.room[at][1];
    if (innerModules[index].exportsParameter === symbol) {
      scans.room[index].lookAtObject(name, false);
      continue;
    }
    const parent = text.parent(name);
    if (parent[1].kind === ParentKind.Expr) {
      const member = getValueOfParent(parent[1]);
      if (exprIdIsSome(member)) {
        scans.room[index].lookAtObject(member, true);
        continue;
      }
    }
    scans.room[index].found.hasNames = false;
  }
  const all = scans.all();
  const vec = pinned(new Vec<Pinned<ModuleText>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item.finish());
  return vec.moved();
}

function scanOwnText(
  text: Pinned<Text>,
  sites: Lasting<ScannedSite[]>,
  summary: Pinned<ExportsSummary>,
  certainHelper: (a: ExprId) => KnownHelpersPublishedShape | null,
  isHalf: boolean,
  isEntryPoint: boolean,
  mayBeReevaluated: boolean,
): Pinned<ModuleText> {
  const { hir, bound, decisions } = text;
  const wrappedBody = needsWrappedBody(text);
  const scan = beginScan(text, sites, summary, certainHelper, null, isHalf);
  scan.found.hasNames &&= !wrappedBody && !isEntryPoint && !mayBeReevaluated;
  scan.found.needsWrappedBody = wrappedBody;
  const all = bound.identBindings();
  for (const [name, binding] of all) {
    if (decisions.isDeadExpr(name)) continue;
    switch (binding.kind) {
      case BindingTag.CommonJs:
        switch (binding.value) {
          case CommonJsVariable.Exports:
            scan.lookAtObject(name, false);
            continue;
          case CommonJsVariable.Module:
            scan.lookAtModuleName(name);
            continue;
          default:
            continue;
        }
        unreachable();
      case BindingTag.Symbol:
      case BindingTag.Arguments:
      case BindingTag.Free:
        break;
    }
  }
  if (scan.found.hasNames && !text.analysis.hasEsmSyntax) {
    const end = hir.exprs.length;
    for (let expression = 0; expression < end; expression++) {
      if (hir.exprs[expression].kind.kind !== ExprKindTag.This || decisions.isDeadExpr(expression)) continue;
      const climb = text.climb(expression, null);
      if (climb !== null && !climb[1]) scan.lookAtObject(expression, false);
      else if (!(climb !== null && climb[1])) scan.found.hasNames = false;
    }
  }
  const list = hir.importEquals;
  const end = (list !== null ? list.all() : []).length;
  const implicitReferences = bound.runtime.implicitReferences();
  for (let binding = 0; binding < end; binding++) {
    const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
    const isEvaluated = searchBy(text.analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
    const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
    if (binding2 === null) continue;
    if (binding2.kind === BindingTag.CommonJs && binding2.value === CommonJsVariable.Exports) {
      scan.found.hasNames = false;
    } else if (binding2.kind === BindingTag.CommonJs && binding2.value === CommonJsVariable.Module) {
      scan.found.usesModuleObject = true;
      scan.found.hasNames = false;
    }
  }
  for (const binding of implicitReferences) {
    const node = binding.node;
    if (node.kind === NodeDataKind.Expr && text.analysis.decisions.isDeadExpr(node.value)) continue;
    const binding2 = binding.binding;
    if (binding2.kind === BindingTag.CommonJs && binding2.value === CommonJsVariable.Exports) {
      scan.found.hasNames = false;
    } else if (binding2.kind === BindingTag.CommonJs && binding2.value === CommonJsVariable.Module) {
      scan.found.usesModuleObject = true;
      scan.found.hasNames = false;
    }
  }
  if (!hir.isJs) {
    const range = hir.body.range();
    const ids = hir.ids;
    const [from, to] = range;
    const count = (hir.rareSyntax & EXPORT_ASSIGNMENT) === 0 ? 0 : hir.stmts.length;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(ids[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.ExportAssign) {
        const value = kind.value;
        scan.addReplacement(value, value, true);
      }
    }
    for (let statement = 0; statement < count; statement++) {
      if (hir.stmts[statement].kind.kind !== StmtKindTag.ExportAssign) continue;
      const parentOfStmt = bound.parentOfStmt(statement);
      if (!(parentOfStmt.kind === ParentKind.Module && bound.makesNamespaceObject(hir, parentOfStmt.value))) continue;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.ExportAssign) {
        const value = kind.value;
        scan.addReplacement(value, value, true);
      }
    }
  }
  return scan.finish();
}

class ModuleIndex implements Value {
  constructor(
    readonly files: Pinned<Vec<u32>>,
    readonly innerModules: Pinned<Vec<[[FileId, FnId], u32]>>,
  ) {}

  find(module: ModuleRef): usize | null {
    "use inline";
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (file >= this.files.length) return null;
      const number = this.files.room[file];
      return number !== 0xffffffff ? number : null;
    }
    if (module.kind === ModuleRefKind.Inner) {
      const { file, callback } = module;
      return find2(this.innerModules.all(), [file, callback]);
    }
    return null;
  }
}

export class CommonJsTexts implements Value {
  constructor(
    readonly modules: Inline<Pinned<Vec<Pinned<ModuleText>>>>,
    readonly index: ModuleIndex,
    readonly storedMarkers: Inline<Pinned<Vec<ModuleRef>>>,
  ) {}

  holdAliasesToMarkers(this: Pinned<CommonJsTexts>): void {
    const end = this.modules.length;
    for (let number = 0; number < end; number++) {
      let left = this.modules.room[number].aliases.all();
      let found: boolean = true;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const alias = left2[0];
        if (!alias.needsMarker) continue;
        const target = alias.target;
        let holds: boolean;
        if (target.kind === AliasTargetKind.Member) {
          const module = target.module;
          const x = this.index.find(module);
          const it =
            x !== null &&
            holdsFor(
              this.modules.room[x],
              source => source.hasNames && !source.isHalf && !source.isReplacedLate && source.marker === true && source.isMarkerFixed,
            );
          holds = it;
        } else {
          holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found) continue;
      const text = this.modules.room[number];
      text.hasNames = false;
      text.creations.become(new Vec<Pinned<Creation>>());
      text.aliases.become(new Vec<Pinned<Alias>>());
      text.erased.become(new Vec<u32>());
      text.definedValues.become(new Vec<[u32, u32]>());
      text.marker = null;
    }
  }

  expandStars(this: Pinned<CommonJsTexts>): void {
    const takesNoNames = (text: Pinned<ModuleText>): boolean => text.stars.length === 0 && text.spreads.length === 0;
    if (this.modules.all().every(x => takesNoNames(x))) return;
    const edgesOf2 = (text: Pinned<ModuleText>): Pinned<Vec<u32>> => {
      const stars = text.stars.all();
      const spreadOfRequireds = text.spreads.all();
      const vec = pinned(new Vec<u32>());
      for (const star of stars) {
        const item = this.index.find(star.module);
        if (item === null) continue;
        vec.push(item >>> 0);
      }
      for (const spreadOfRequired of spreadOfRequireds) {
        const item = this.index.find(spreadOfRequired.module);
        if (item === null) continue;
        vec.push(item >>> 0);
      }
      return vec;
    };
    const moduleTexts = this.modules.all();
    const edges = pinned(new Vec<Pinned<Vec<u32>>>());
    edges.reserve(moduleTexts.length);
    for (const moduleText of moduleTexts) edges.push(edgesOf2(moduleText));
    const components = stronglyConnectedComponents(edges.all())[1];
    for (const members of components.all()) {
      let isCycle: boolean;
      if (members.length === 1) {
        const member = members.room[0];
        const it = member >>> 0;
        isCycle = edges.room[member].all().includes(it);
      } else {
        isCycle = true;
      }
      for (const member of members.all()) {
        if (takesNoNames(this.modules.room[member])) continue;
        const names = isCycle ? null : this.findNamesOfStars(member);
        let names2: [Pinned<Vec<Pinned<Alias>>>, Pinned<Vec<Pinned<Vec<[SemaAtom, StoredValue]>>>>] | null;
        if (names !== null) {
          const f = (
            names: Pinned<Vec<Pinned<Alias>>>,
          ): [Pinned<Vec<Pinned<Alias>>>, Pinned<Vec<Pinned<Vec<[SemaAtom, StoredValue]>>>>] | null => {
            const namesOfSpreads = this.findNamesOfSpreads(member);
            if (namesOfSpreads === null) return null;
            return [names, namesOfSpreads];
          };
          names2 = f(names);
        } else {
          names2 = null;
        }
        const text = this.modules.room[member];
        if (names2 !== null) {
          const [names, namesOfSpreads] = names2;
          for (const name of names.all()) text.aliases.push(name.copy());
          sharedSortByKey(text.aliases.all(), (it: Pinned<Alias>): [u32, u32] => [it.name, it.start], u32AndU32CmpOrd2);
          const spreadOfRequireds = text.spreads.all();
          const storedValues = namesOfSpreads.all();
          const count = Math.min(spreadOfRequireds.length, storedValues.length);
          for (let i = 0; i < count; i++) {
            const spread = spreadOfRequireds[i];
            const names = storedValues[i];
            const namesStoredValues = names.all();
            const namesStoredValuesCount = namesStoredValues.length;
            for (let i2 = 0; i2 < namesStoredValuesCount; i2++) {
              const [name, value] = namesStoredValues[i2];
              text.creations.push(
                new Creation(
                  name,
                  /* node */ spread.required,
                  value,
                  /* valueNode */ EXPR_ID_NONE,
                  SitePosition.InOrder,
                  /* isEnumerable */ true,
                  /* isReadOnly */ false,
                  /* isFixed */ false,
                  spread.start,
                  spread.end,
                  /* order */ i2,
                ),
              );
            }
            const storedValues2 = names.all();
            const vec = pinned(new Vec<u32>());
            vec.reserve(storedValues2.length);
            for (const item of storedValues2) vec.push(item[0]);
            spread.names.become(vec);
          }
          sharedSortByKey(text.creations.all(), (it: Pinned<Creation>): [u32, u32] => [it.name, it.start], u32AndU32CmpOrd2);
          if (text.isMarkerLeftToStars && text.stars.length === 0) text.marker = false as boolean | null;
        } else {
          text.spreads.become(new Vec<Pinned<SpreadOfRequired>>());
          text.hasNames = false;
          text.creations.become(new Vec<Pinned<Creation>>());
          text.aliases.become(new Vec<Pinned<Alias>>());
          text.erased.become(new Vec<u32>());
          text.definedValues.become(new Vec<[u32, u32]>());
          text.marker = null;
        }
      }
    }
  }

  valueStoredUnder(this: Pinned<CommonJsTexts>, module: ModuleRef, name: SemaAtom): StoredValue {
    const end = this.modules.length + 1;
    for (let i = 0; i < end; i++) {
      const x = this.index.find(module);
      const text = x !== null ? this.modules.room[x] : null;
      if (!(text !== null && text.hasNames)) return StoredValue.Unknown;
      const alias = text.aliasOf(name);
      if (alias !== null && alias.target.kind === AliasTargetKind.Binding) return alias.value;
      if (alias !== null && alias.target.kind === AliasTargetKind.Member) {
        const { module: source, name: there } = alias.target;
        module = source;
        name = there;
      } else {
        if (text.creationsOf(name).some(x => x.value === StoredValue.Unknown)) return StoredValue.Unknown;
        return StoredValue.IgnoresThis;
      }
    }
    return StoredValue.Unknown;
  }

  findNamesOfSpreads(this: Pinned<CommonJsTexts>, number: usize): Pinned<Vec<Pinned<Vec<[SemaAtom, StoredValue]>>>> | null {
    const text = this.modules.room[number];
    const namesOf = (spread: Pinned<SpreadOfRequired>): Pinned<Vec<[SemaAtom, StoredValue]>> | null => {
      const x = this.index.find(spread.module);
      if (x === null) return null;
      const source = this.modules.room[x];
      const isMarked = source.marker;
      const bringsNoMarker = isMarked !== null && (!isMarked || source.isMarkerHiddenFromLoops);
      if (!source.hasNames || source.isHalf || source.isReplacedLate || !source.knowsAllNames() || !bringsNoMarker) return null;
      const hidden = source.namesHiddenFromLoops;
      const names = pinned(new Vec<[u32, StoredValue]>());
      for (const entry of createEntries(source).names.all()) {
        const entry2 = pinned(entry.copy());
        const isHidden = !(searchBy(hidden.all(), x => orderOf(x, entry2.name)) instanceof ThrownUsize);
        const creationsOf = source.creationsOf(entry2.name);
        const holds =
          entry2.name === esModule ||
          entry2.createdAt === 0xffffffff ||
          isHidden === entry2.isEnumerable ||
          (isHidden && creationsOf.some(x => x.isEnumerable)) ||
          (entry2.getter !== null && entry2.getter.isSeenUnfilled);
        if (holds) return null;
        if (!entry2.isEnumerable) continue;
        // A definition of a property that is there already keeps what it does not name.
        if (text.creationsOf(entry2.name).some(x => x.isReadOnly || !x.isEnumerable) || text.aliasOf(entry2.name) !== null) return null;
        names.push([entry2.name, this.valueStoredUnder(spread.module, entry2.name)]);
      }
      return names;
    };
    const all = text.spreads.all();
    const vec = pinned(new Vec<Pinned<Vec<[u32, StoredValue]>>>());
    const found = all.every(item => {
      const names = namesOf(item);
      if (names !== null) vec.push(names);
      return names !== null;
    });
    return found ? vec : null;
  }

  findNamesOfStars(this: Pinned<CommonJsTexts>, number: usize): Pinned<Vec<Pinned<Alias>>> | null {
    const text = this.modules.room[number];
    const knowsMarker = text.marker !== null || text.isMarkerLeftToStars;
    if (!text.hasNames || text.isHalf || !knowsMarker) return null;
    const stars = pinned(vecOf(text.stars.all().map(x => pinned(x.clone()))));
    sharedSortByKey(stars.all(), star => star.start, u32Cmp);
    const someStarRedefinesNames = stars.all().some(x => x.redefinesNames);
    const found = pinned(new Vec<Pinned<Alias>>());
    const taken = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    const ownAccesss = text.ownAccesses.all();
    const all = text.namesRead.all();
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const value of all) set.insert(value);
    for (const value of ownAccesss) {
      if (value.isStoreOnly) continue;
      set.insert(value.name);
    }
    for (const star of stars.all()) {
      const x = this.index.find(star.module);
      if (x === null) return null;
      const source = this.modules.room[x];
      if (!source.hasNames || source.isHalf || source.isReplacedLate || !source.knowsAllNames()) return null;
      const isMarked = source.marker;
      const bringsNoMarker = isMarked !== null && (!isMarked || source.isMarkerHiddenFromLoops);
      const isFollowedUnmarked = bringsNoMarker && !star.copiesHiddenNames && !star.redefinesNames;
      if (text.marker !== true && !isFollowedUnmarked) return null;
      const names = createEntries(source).names;
      const nameEntrys = names.all();
      const count = nameEntrys.length;
      for (let i = 0; i < count; i++) {
        const entry = pinned(nameEntrys[i].copy());
        const name = entry.name;
        if (star.leavesListedNames && text.namesLeftByStars.all().includes(name)) continue;
        const isMarkerOrDefault = name === KNOWN_default || name === esModule;
        if (star.copiesHiddenNames && !entry.isEnumerable && !isMarkerOrDefault) return null;
        const hidden = source.namesHiddenFromLoops;
        const isHidden = !(searchBy(hidden.all(), x => orderOf(x, name)) instanceof ThrownUsize);
        const creations = source.creationsOf(name);
        if (isHidden === entry.isEnumerable || (isHidden && creations.some(x => x.isEnumerable))) return null;
        const isAsked = entry.isEnumerable && !isMarkerOrDefault;
        const isLaid = isAsked && taken.insert(name);
        if (isAsked && !isLaid && someStarRedefinesNames) return null;
        if (!isLaid) continue;
        if (entry.createdAt === 0xffffffff || source.creationsOf(name).some(x => x.isReadOnly)) return null;
        if (set.has(name)) return null;
        const own = text.creationsOf(name);
        const getter = text.aliasOf(name);
        if (star.redefinesNames && (own.length !== 0 || getter !== null)) return null;
        if (own.length !== 0 || getter !== null) {
          const isThere = own.some(x => x.isInOrder() && x.end <= star.start) || (getter !== null && getter.start < star.start);
          const isLate = own.some(x => !x.isInOrder()) || (getter !== null && getter.start > star.start);
          if (isThere && !isLate) continue;
          return null;
        }
        found.push(
          new Alias(
            name,
            { kind: AliasTargetKind.Member, module: star.module, name },
            /* node */ star.call,
            StoredValue.Unknown,
            /* isEnumerable */ true,
            /* isSeenUnfilled */ false,
            /* needsMarker */ false,
            /* isDefinedInFrontOfLoad */ false,
            /* isFixed */ false,
            /* returned */ EXPR_ID_NONE,
            star.start,
            /* returnedStart */ i,
          ),
        );
      }
    }
    return found;
  }

  isHolderInErasedGetter(this: Pinned<CommonJsTexts>, file: FileId, holder: ExprId): boolean {
    const number = this.index.find({ kind: ModuleRefKind.File, value: file });
    const text = number !== null ? this.modules.room[number] : null;
    return text !== null && text.hasNames && text.holdersInErasedGetters.all().includes(holder);
  }

  isRequiredByStar(this: Pinned<CommonJsTexts>, file: FileId, required: ExprId): boolean {
    const number = this.index.find({ kind: ModuleRefKind.File, value: file });
    const text = number !== null ? this.modules.room[number] : null;
    return (
      text !== null &&
      text.hasNames &&
      (text.stars.all().some(x => !x.isInLine && x.required === required) || text.spreads.all().some(x => x.required === required))
    );
  }

  forgetMarkersThatMayChange(this: Pinned<CommonJsTexts>, modules: Pinned<ModuleSet>, taken: Pinned<TakenObjects>): void {
    const textOf2 = (module: ModuleRef): Pinned<ModuleText> | null => {
      const x = this.index.find(module);
      if (x === null) return null;
      return this.modules.room[x];
    };
    const lacksMarker = (module: ModuleRef): boolean => {
      const text = textOf2(module);
      return text !== null && text.marker !== true;
    };
    const all = this.modules.all();
    const moduleRefs = taken.called.all();
    const takenModuleRefs = taken.required.all();
    const moduleRefs2 = taken.imported.all();
    const moduleRefs3 = taken.defaults.all();
    const changed = pinned(new Vec<ModuleRef>());
    changed.add(takenModuleRefs);
    changed.add(moduleRefs2);
    for (const item of moduleRefs3) {
      if (!lacksMarker(item)) continue;
      changed.push(item);
    }
    for (const moduleRef of moduleRefs) {
      const [module, name] = moduleRef;
      if (textOf2(module)?.mayLookAtThisUnder(name) !== true) continue;
      changed.push(moduleRef[0]);
    }
    for (const part of all) {
      for (const item of part.namesCalled.all()) {
        const module = part.module();
        if (textOf2(module)?.mayLookAtThisUnder(item) !== true) continue;
        changed.push(module);
      }
    }
    // What was stored into a module may be spread into another.
    const spreadInto = pinned(HashMap.default2<ModuleRef, Pinned<Vec<ModuleRef>>, typeof OfModuleRef>(OfModuleRef));
    for (const text of this.modules.all()) {
      for (const spread of text.spreads.all()) {
        const moduleRefs = spreadInto.getOrInsertWith(spread.module, () => new Vec<ModuleRef>());
        moduleRefs.push(text.module());
      }
    }
    if (spreadInto.rows.keys.length !== 0) {
      const moduleRefs = changed.all();
      const set = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
      for (const value of moduleRefs) set.insert(value);
      let next: usize = 0;
      for (;;) {
        if (next >= changed.length) break;
        const source = changed.room[next];
        next++;
        const spreadIntoEqualsModuleRef = spreadInto.lookUp(source);
        const moduleRefs: Lasting<Pinned<Vec<ModuleRef>>[]> = spreadIntoEqualsModuleRef !== undefined ? [spreadIntoEqualsModuleRef] : [];
        for (const part of moduleRefs) {
          for (const item of part.all()) {
            if (!set.insert(item)) continue;
            changed.push(item);
          }
        }
      }
    }
    const isListed = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
    for (const module of changed.all()) {
      const moduleRefs: Lasting<ModuleRef[]> = [module, modules.moduleBehind(module)];
      for (const module of moduleRefs) {
        const number = this.index.find(module);
        if (number !== null) {
          const text = this.modules.room[number];
          if (text.marker === null || text.isMarkerFixed) continue;
          text.marker = null as boolean | null;
        }
        if (isListed.insert(module)) this.storedMarkers.push(module);
      }
    }
    if (taken.reachesModuleObjects) {
      for (const text of this.modules.all()) {
        if (text.isMarkerFixed) continue;
        text.marker = null;
      }
    }
  }

  marker(this: Pinned<CommonJsTexts>, module: ModuleRef): boolean | null {
    const x = this.index.find(module);
    if (x === null) return null;
    return this.modules.room[x].marker;
  }

  markersStoredFromOutside(this: Pinned<CommonJsTexts>): Vec<ModuleRef> {
    return this.storedMarkers.clone();
  }

  entries(this: Pinned<CommonJsTexts>): Vec<Pinned<ModuleEntries>> {
    const all = this.modules.all();
    const vec = pinned(new Vec<Pinned<ModuleEntries>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(createEntries(item));
    return vec.moved();
  }

  mayEndWithout(this: Pinned<CommonJsTexts>, module: ModuleRef, name: SemaAtom): boolean {
    const x = this.index.find(module);
    const text = x !== null ? this.modules.room[x] : null;
    return text !== null && (text.isHalf || !text.hasNames || !text.isAlwaysFoundByStatements(name));
  }
}

export function scanCommonjsModules(input: Pinned<CommonJsInput>): Pinned<CommonJsTexts> {
  const { bind, scans, modules } = input;
  const { files, sources } = bind;
  const isLibrary = pinned(findLibraryFiles(bind));
  const isEntryPoint = pinned(vecOf(filled(files.modules.length, false)));
  for (const entryPoint of sources.getEntryPoints()) isEntryPoint.room[entryPoint.file] = true;
  const isCommonjs = (file: FileId): boolean => modules.interop({ kind: ModuleRefKind.File, value: file }).kind === ModuleKind.CommonJs;
  const all = modules.compiledFiles.all();
  const commonjsFileMayBeMain =
    sources.getEntryPoints().some(x => isCommonjs(x.file)) ||
    all.some(x2 => {
      const source = parsedSource(files, x2);
      return source !== null && source.builtins.mayStorePathOfMainModule;
    });
  const modulesAll = modules.compiledFiles.all();
  const scanned = mappedList<u32, [u32, Pinned<Vec<Pinned<ModuleText>>>]>(modulesAll, item => [item, new Vec<Pinned<ModuleText>>()]);
  forEachMut<[FileId, Pinned<Vec<Pinned<ModuleText>>>]>(scanned.all(), bind.inParallel, given => {
    const found = given.value[1];
    const file = given.value[0];
    const text = Text.new(bind, modules.wrapped, file);
    if (text === null) return;
    const scan = scans.of(file);
    const certainHelper = (callee: ExprId): KnownHelpersPublishedShape | null => {
      const known: Pinned<KnownFunction> | null =
        bind.knownHelpers.certainCallee(files, file, callee) ?? modules.wrapped.helperOfMember(files, file, callee);
      if (known === null) return null;
      return known.shape;
    };
    const ofFile = modules.wrapped.ofFile(file);
    const innerModules = pinned(new Vec<Pinned<InnerModule>>());
    for (const item of ofFile) {
      if (item.kind !== InnerModuleKind.CommonJs) continue;
      innerModules.push(item);
    }
    let innerTexts: Pinned<Vec<Pinned<ModuleText>>> = new Vec<Pinned<ModuleText>>();
    if (innerModules.length !== 0) {
      const summaries = pinned(summarizeInnerModules(input, file, innerModules.all()));
      innerTexts = scanTextsOfInnerModules(text, scan.sites.all(), innerModules.all(), summaries.all(), certainHelper, input.half);
    }
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    const interop = modules.interop(module);
    if (interop.kind !== ModuleKind.CommonJs || sources.kind(file).kind !== SourceKindTag.Program || isLibrary.room[file]) {
      found.become(innerTexts);
      return;
    }
    const summary = summarizeFile(input, file);
    const isHalf = input.half(module);
    const ownText = scanOwnText(
      text,
      scan.sites.all(),
      summary,
      certainHelper,
      isHalf,
      isEntryPoint.room[file],
      modules.withMayBeReevaluated(file),
    );
    found.push(
      new ModuleText(
        ownText.file,
        ownText.inner,
        ownText.isHalf,
        ownText.hasNames,
        ownText.ownAccesses.moved(),
        ownText.creations.moved(),
        ownText.aliases.moved(),
        ownText.fixedGetters.moved(),
        ownText.definedValues.moved(),
        ownText.markerNodes.moved(),
        ownText.erased.moved(),
        ownText.stars.moved(),
        ownText.spreads.moved(),
        ownText.assignments.moved(),
        ownText.namesLeftByStars.moved(),
        ownText.holdersInErasedGetters.moved(),
        ownText.namesRead.moved(),
        ownText.namesCalled.moved(),
        ownText.marker,
        ownText.isMarkerFixed,
        ownText.isMarkerHiddenFromLoops,
        ownText.isMarkerLeftToStars,
        /* isMarkerIgnoredByImports */ interop.exportRule === SyntheticExportRule.CommonJsIgnoringAnnotation,
        bind.runsInPlace,
        ownText.namesHiddenFromLoops.moved(),
        ownText.needsWrappedBody,
        ownText.usesModuleObject,
        ownText.isReplacedLate,
        ownText.exportsOrdinaryObject,
        ownText.exportsFunction,
      ),
    );
    found.add(innerTexts.all());
    innerTexts.length = 0;
  });
  const texts = pinned(
    new CommonJsTexts(
      new Vec<Pinned<ModuleText>>(),
      new ModuleIndex(vecOf(filled(files.modules.length, 0xffffffff)), new Vec<[[u32, u32], u32]>()),
      new Vec<ModuleRef>(),
    ),
  );
  for (const item of scanned.all()) {
    const file = item[0];
    for (const found of item[1].all()) {
      const number = texts.modules.length;
      const callback = found.inner;
      if (callback !== null) texts.index.innerModules.push([[file, callback], number]);
      else texts.index.files.room[file] = number;
      texts.modules.push(found);
    }
  }
  const innerModules = texts.index.innerModules;
  sharedSortUnstableByKey<[[FileId, FnId], u32], [FileId, FnId]>(innerModules.all(), entry => entry[0], fileIdAndFnIdCmpOrd2);
  texts.holdAliasesToMarkers();
  texts.expandStars();
  const findOpenMarkerOf = (module: ModuleRef): boolean | null => {
    const kind = modules.interop(module).kind;
    if (kind === ModuleKind.CommonJs) {
      const x = texts.index.find(module);
      if (x === null) return null;
      const text = texts.modules.room[x];
      return text.marker !== null && !text.isMarkerFixed ? true : null;
    }
    if (kind === ModuleKind.SourceText) return false;
    return null;
  };
  const findOpenMarker = (module: ModuleRef): boolean | null => {
    return findOpenMarkerOf(module) ?? findOpenMarkerOf(modules.moduleBehind(module));
  };
  const all2 = modules.compiledFiles.all();
  const takenInFiles = pinned(new Vec<[u32, Pinned<TakenObjects>]>());
  for (const item of all2) {
    if (!(sources.kind(item).kind === SourceKindTag.Program && !isLibrary.room[item])) continue;
    takenInFiles.push([item, TakenObjects.default()]);
  }
  forEachMut<[FileId, Pinned<TakenObjects>]>(takenInFiles.all(), bind.inParallel, given => {
    const taken = given.value[1];
    const text = Text.new(bind, modules.wrapped, given.value[0]);
    if (text !== null) {
      const scan = scans.of(given.value[0]);
      taken.become(findTakenObjects(text, scan, commonjsFileMayBeMain, findOpenMarker));
      return;
    }
  });
  const allTaken = TakenObjects.default();
  const takenObjectss = takenInFiles.all();
  for (const [, taken] of takenObjectss) {
    allTaken.required.add(taken.required.all());
    taken.required.length = 0;
    allTaken.imported.add(taken.imported.all());
    taken.imported.length = 0;
    allTaken.defaults.add(taken.defaults.all());
    taken.defaults.length = 0;
    allTaken.called.add(taken.called.all());
    taken.called.length = 0;
    allTaken.reachesModuleObjects ||= taken.reachesModuleObjects;
  }
  texts.forgetMarkersThatMayChange(modules, allTaken);
  return texts;
}

function createEntries(text: Pinned<ModuleText>): Pinned<ModuleEntries> {
  const names = pinned(new Vec<[[u32, u32], Pinned<NameEntry>]>());
  for (const creation of text.creations.all()) {
    const createdAt = creation.isInOrder() ? creation.end : 0xffffffff;
    const last = names.length - 1;
    if (names.length > 0 && names.room[last][1].name === creation.name) {
      const entry = names.room[last][1];
      entry.createdAt = Math.min(entry.createdAt, createdAt);
    } else {
      names.push([
        [creation.start, (creation.start + creation.order) >>> 0],
        new NameEntry(creation.name, /* getter */ null, createdAt, creation.isEnumerable),
      ]);
    }
  }
  for (const aliase of text.aliases.all()) {
    const entry = pinned(
      new NameEntry(aliase.name, new Getter(aliase.target, aliase.isSeenUnfilled), /* createdAt */ aliase.start, aliase.isEnumerable),
    );
    names.push([[aliase.start, aliase.returnedStart], entry.copy()]);
  }
  sharedSortByKey<[[u32, u32], Pinned<NameEntry>], [u32, u32]>(names.all(), it => it[0], u32AndU32CmpOrd2);
  const module = text.module();
  const hasNames = text.hasNames;
  const knowsAllNames = text.knowsAllNames();
  const listsOnlyEnumerableNames = text.listsOnlyEnumerableNames();
  const { runsInPlace: x, isHalf: x2, isReplacedLate: x3, exportsOrdinaryObject: x4, exportsFunction: x5 } = text;
  const marker = !text.isMarkerIgnoredByImports && text.marker;
  const nameEntrys = names.all();
  const vec = pinned(new Vec<Pinned<NameEntry>>());
  vec.reserve(nameEntrys.length);
  for (const nameEntry of nameEntrys) vec.push(nameEntry[1].copy());
  return new ModuleEntries(
    module,
    hasNames,
    knowsAllNames,
    listsOnlyEnumerableNames,
    /* runsInPlace */ x,
    /* isHalf */ x2,
    /* isReplacedLate */ x3,
    /* exportsOrdinaryObject */ x4,
    /* exportsFunction */ x5,
    marker,
    /* names */ vec.moved(),
  );
}

export const enum TargetKind {
  Name,
  Binding,
  Nothing,
}
export type Target =
  | { readonly kind: TargetKind.Name; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: TargetKind.Binding; readonly value: Sym }
  | { readonly kind: TargetKind.Nothing };

export const enum ForwardedNameKind {
  Export,
  Binding,
}
export type ForwardedName =
  | { readonly kind: ForwardedNameKind.Export; readonly first: ModuleRef; readonly second: SemaAtom }
  | { readonly kind: ForwardedNameKind.Binding; readonly value: Sym };

export class CommonJsExports implements Value {
  constructor(
    readonly modules: Inline<Pinned<Vec<Pinned<ModuleText>>>>,
    readonly index: ModuleIndex,
    readonly accessesOfInnerModules: Inline<Pinned<Vec<[[FileId, ExprId], u32]>>>,
    readonly statementsOfInnerModules: Inline<Pinned<Vec<[[FileId, StmtId], u32]>>>,
    readonly hasObject: Inline<Pinned<Vec<boolean>>>,
    readonly dependents: Inline<Pinned<Vec<Pinned<Vec<ModuleRef>>>>>,
    readonly nameSources: Inline<Pinned<Vec<Pinned<Vec<ModuleRef>>>>>,
    /** The sources whose objects the code of a module reads. A getter that returns a member reads that name alone. */
    readonly objectSources: Inline<Pinned<Vec<Pinned<Vec<ModuleRef>>>>>,
    readonly ids: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], SyntheticExportId, typeof OfModuleRefAndU32>>>,
    readonly namesById: Inline<Pinned<Vec<[ModuleRef, SemaAtom] | null>>>,
    readonly targets: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], Target, typeof OfModuleRefAndU32>>>,
    readonly copiedNames: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], boolean, typeof OfModuleRefAndU32>>>,
    readonly storedByOtherFiles: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], boolean, typeof OfModuleRefAndU32>>>,
    readonly exportedBindings: Inline<Pinned<Vec<Sym>>>,
    /** The fixed getters that members read off an object, with the getters behind them. */
    readonly readGetters: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], Pinned<FixedGetter>, typeof OfModuleRefAndU32>>>,
    readonly holdersInGetters: Inline<Pinned<Vec<[Sym, u32]>>>,
    readonly facades: Inline<Pinned<Facades>>,
  ) {}

  moved(): CommonJsExports {
    return new CommonJsExports(
      this.modules.moved(),
      this.index,
      this.accessesOfInnerModules.moved(),
      this.statementsOfInnerModules.moved(),
      this.hasObject.moved(),
      this.dependents.moved(),
      this.nameSources.moved(),
      this.objectSources.moved(),
      this.ids.moved(),
      this.namesById.moved(),
      this.targets.moved(),
      this.copiedNames.moved(),
      this.storedByOtherFiles.moved(),
      this.exportedBindings.moved(),
      this.readGetters.moved(),
      this.holdersInGetters.moved(),
      this.facades.moved(),
    );
  }

  facade(this: Pinned<CommonJsExports>, module: ModuleRef): ModuleRef | null {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (this.facades.find(file) !== null) return { kind: ModuleRefKind.Facade, value: file };
    }
    return null;
  }

  copies(this: Pinned<CommonJsExports>, facade: FileId): Lasting<SyntheticExportId[]> {
    const facade2 = this.facades.find(facade);
    return facade2 !== null ? facade2.copies.all() : [];
  }

  retainUsedFacadeExports(this: Pinned<CommonJsExports>, findUse: (a: FileId, b: Pinned<ModuleExport>) => ExportUse): void {
    "use inline";
    for (const facade of this.facades.facades.all()) retainUsedExports(facade.exports, facade.file, findUse);
  }

  hasCapturingFacade(this: Pinned<CommonJsExports>, facade: FileId): boolean {
    const facade2 = this.facades.find(facade);
    return facade2 !== null && facade2.captures;
  }

  numberChecks(this: Pinned<CommonJsExports>, failures: NumberedFailures): void {
    const number = (check_: UnnumberedCheck): [SyntheticExportId, ModuleFailureId] => [
      check_.copy_,
      failures.idOf(check_.importer, check_.order),
    ];
    const all = this.facades.unnumberedChecks.taken().all();
    const vec = pinned(new Vec<[u32, Pinned<Vec<[u32, u32]>>]>());
    vec.reserve(all.length);
    for (const item of all) {
      const x = item[0];
      const unnumberedChecks = item[1].all();
      vec.push([x, mappedList<UnnumberedCheck, [u32, u32]>(unnumberedChecks, item => number(item))]);
    }
    this.facades.checks.become(vec);
  }

  checkedCopies(this: Pinned<CommonJsExports>, check_: FileId): Lasting<[SyntheticExportId, ModuleFailureId][]> {
    const checks = this.facades.checks;
    const found = searchBy(checks.all(), x => fileIdCmp(x[0], check_));
    return !(found instanceof ThrownUsize) ? checks.room[found][1].all() : [];
  }

  mayStayEmpty(this: Pinned<CommonJsExports>, copy_: SyntheticExportId): boolean {
    "use inline";
    const copies = this.facades.copiesThatStayEmpty;
    return !(searchBy(copies.all(), x => syntheticExportIdCmp(x, copy_)) instanceof ThrownUsize);
  }

  static finish(
    input: Pinned<CommonJsInput>,
    texts: Pinned<CommonJsTexts>,
    tables: Pinned<ExportTables>,
    imports: Lasting<Pinned<FileImports>[]>,
    synthetic: SyntheticExports,
  ): Pinned<CommonJsExports> {
    const { modules, index, storedMarkers } = texts;
    const each = pinned(new Vec<ModuleRef>());
    const each2 = pinned(new Vec<ModuleRef>());
    const each3 = pinned(new Vec<ModuleRef>());
    const exports = pinned(
      new CommonJsExports(
        /* modules */ new Vec<Pinned<ModuleText>>(),
        index,
        /* accessesOfInnerModules */ new Vec<[[u32, u32], u32]>(),
        /* statementsOfInnerModules */ new Vec<[[u32, u32], u32]>(),
        /* hasObject */ vecOf<boolean>(filled<boolean>(modules.length, false)),
        /* dependents */ vecOf<Pinned<Vec<ModuleRef>>>(madeTimes(modules.length, (): Pinned<Vec<ModuleRef>> => each.clone())),
        /* nameSources */ vecOf<Pinned<Vec<ModuleRef>>>(madeTimes(modules.length, (): Pinned<Vec<ModuleRef>> => each2.clone())),
        /* objectSources */ vecOf<Pinned<Vec<ModuleRef>>>(madeTimes(modules.length, (): Pinned<Vec<ModuleRef>> => each3.clone())),
        /* ids */ HashMap.default2(OfModuleRefAndU32),
        /* namesById */ new Vec<[ModuleRef, u32] | null>(),
        /* targets */ HashMap.default2(OfModuleRefAndU32),
        /* copiedNames */ HashMap.default2(OfModuleRefAndU32),
        /* storedByOtherFiles */ HashMap.default2(OfModuleRefAndU32),
        /* exportedBindings */ new Vec<Sym>(),
        /* readGetters */ HashMap.default2(OfModuleRefAndU32),
        /* holdersInGetters */ new Vec<[Sym, u32]>(),
        Facades.default().moved(),
      ),
    );
    const all = synthetic.list.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const export_ = all[i];
      const key = export_.module;
      const key2 = export_.name;
      const isOwn = exports.numberOf(export_.module) !== null;
      exports.namesById.push(isOwn ? [key, key2] : null);
      if (isOwn) exports.ids.insert([key, key2], i);
    }
    const moduleTexts = modules.all();
    for (let number = 0; number < moduleTexts.length; number++) {
      const text = moduleTexts[number];
      if (!exports.bindNamesOfModule(input.modules, tables, number, text)) storedMarkers.push(text.module());
      if (text.inner !== null) {
        const number2 = number >>> 0;
        const file = text.file;
        for (const ownAccesse of text.ownAccesses.all()) exports.accessesOfInnerModules.push([[file, ownAccesse.node], number2]);
        for (const item of text.erased.all()) exports.statementsOfInnerModules.push([[file, item], number2]);
      }
    }
    const accesses = exports.accessesOfInnerModules;
    sharedSortUnstableByKey(accesses.all(), entry => entry[0], fileIdAndExprIdCmpOrd2);
    const statements = exports.statementsOfInnerModules;
    sharedSortUnstableByKey(statements.all(), entry => entry[0], fileIdAndStmtIdCmpOrd2);
    exports.modules.become(modules);
    sortPart(exports.exportedBindings.room, 0, exports.exportedBindings.length, (x, y) => symCmp(x, y));
    exports.exportedBindings.dedup((x, y) => x.equals(y));
    for (const module of storedMarkers.all()) exports.lookAt(module);
    exports.addStoresOfOtherFiles(input, imports);
    exports.lookAtModulesWhoseGettersReadCopies();
    exports.lookAtModulesThatCallThroughTheirObject();
    exports.lookAtModulesWhoseObjectImportersSee(input, tables, imports);
    const facades = Facades.new(input, tables, imports);
    facades.decide(exports);
    exports.facades.become(facades);
    exports.collectReadGetters(imports);
    return exports;
  }

  collectReadGetters(this: Pinned<CommonJsExports>, imports: Lasting<Pinned<FileImports>[]>): void {
    if (this.modules.all().every(x => x.fixedGetters.length === 0)) return;
    const findGetter = (exports: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): [usize, Pinned<FixedGetter>] | null => {
      const exportsNumber = exports.numberOf(module);
      if (exportsNumber === null) return null;
      const getter = exports.modules.room[exportsNumber].fixedGetterOf(name);
      if (getter === null) return null;
      return [exportsNumber, getter];
    };
    const pending = pinned(new Vec<[ModuleRef, u32]>());
    for (const part of imports) {
      for (const item of part.accessed.all()) {
        const accessed = item[1];
        if (accessed.isImported) continue;
        const accessed2 = item[1];
        const module = accessed2.module;
        const name = accessed2.name;
        if (findGetter(this, module, name) === null) continue;
        pending.push([module, name]);
      }
    }
    while (pending.length > 0) {
      const [module, name] = pending.pop();
      const fixedGetter = findGetter(this, module, name);
      if (fixedGetter === null) continue;
      const [number, getter] = fixedGetter;
      if (this.readGetters.insert([module, name], getter) !== null) continue;
      const text = this.modules.room[number];
      const target = getter.target;
      switch (target.kind) {
        case AliasTargetKind.Binding: {
          const symbol = target.value;
          if (!text.hasNames) {
            this.exportedBindings.push(symbol);
            break;
          }
          break;
        }
        case AliasTargetKind.Member:
          pending.push([target.module, target.name]);
          break;
      }
      const file = text.file;
      const id = getter.holder;
      const holder: [Sym, u32] | null = id !== null ? [new Sym(file, id), number >>> 0] : null;
      if (holder !== null) this.holdersInGetters.push(holder);
    }
    sortPart(this.exportedBindings.room, 0, this.exportedBindings.length, (x, y) => symCmp(x, y));
    this.exportedBindings.dedup((x, y) => x.equals(y));
    sharedSortUnstable5(this.holdersInGetters.all(), symCmp);
    this.holdersInGetters.dedup((x, y) => x[0].equals(y[0]) && x[1] === y[1]);
  }

  addNameSource(this: Pinned<CommonJsExports>, number: usize, taker: ModuleRef, source: ModuleRef): void {
    if (this.nameSources.room[number].all().some(other => equalsModuleRef(other, source))) return;
    this.nameSources.room[number].push(source);
    const source2 = this.numberOf(source);
    if (source2 !== null) this.dependents.room[source2].push(taker);
  }

  bindNamesOfModule(
    this: Pinned<CommonJsExports>,
    modules: Pinned<ModuleSet>,
    tables: Pinned<ExportTables>,
    number: usize,
    text: Pinned<ModuleText>,
  ): boolean {
    const module = text.module();
    let isBound: boolean = true;
    for (const star of text.stars.all()) {
      if (text.hasNames) {
        this.addNameSource(number, module, star.module);
        this.objectSources.room[number].push(star.module);
      }
    }
    for (const spread of text.spreads.all()) {
      if (text.hasNames) {
        this.addNameSource(number, module, spread.module);
        this.objectSources.room[number].push(spread.module);
      }
    }
    for (const alias of text.aliases.all()) {
      const aliasTarget = alias.target;
      if (aliasTarget.kind === AliasTargetKind.Member) {
        const source = aliasTarget.module;
        this.addNameSource(number, module, source);
        if (alias.needsMarker) this.objectSources.room[number].push(source);
      }
      const resolved = tables.resolveRequired(modules, module, alias.name);
      const resolution = resolved.resolution;
      let target: Target;
      if (resolution.kind === ResolutionKind.Synthetic) {
        target = { kind: TargetKind.Name, first: resolution.module, second: resolution.name };
      } else if (resolution.kind === ResolutionKind.Variable) {
        const symbol = resolution.value;
        target = { kind: TargetKind.Binding, value: symbol };
      } else {
        target = { kind: TargetKind.Nothing };
      }
      if (equalsTarget(target, { kind: TargetKind.Name, first: module, second: alias.name })) {
        isBound = false;
        continue;
      }
      this.targets.insert([module, alias.name], target);
      if (target.kind === TargetKind.Name) {
        const owner = target.first;
        this.addNameSource(number, module, owner);
      }
      if (tables.commonjs.isCopied(module, alias.name)) {
        const isCopyOfName = tables.commonjs.isCopyOfName(module, alias.name);
        this.copiedNames.insert([module, alias.name], isCopyOfName);
      }
      if (target.kind === TargetKind.Binding) {
        const symbol = target.value;
        this.exportedBindings.push(symbol);
      }
    }
    return isBound;
  }

  addStoresOfOtherFiles(this: Pinned<CommonJsExports>, input: Pinned<CommonJsInput>, imports: Lasting<Pinned<FileImports>[]>): void {
    const files = input.bind.files;
    const lookedAt = pinned(new Vec<ModuleRef>());
    const all = input.modules.compiledFiles.all();
    const count = Math.min(all.length, imports.length);
    for (let i = 0; i < count; i++) {
      const file = all[i];
      const fileImports = imports[i];
      const hir = files.hir(file);
      const bound = files.bound(file);
      let text: Pinned<Text> | null | undefined = undefined;
      const pendingBindings = fileImports.members.all();
      const accessedModules = fileImports.accessed.all();
      const count2 = Math.min(pendingBindings.length, accessedModules.length);
      for (let i2 = 0; i2 < count2; i2++) {
        const pendingBinding = pendingBindings[i2];
        const accessedModule = accessedModules[i2];
        const [member, binding] = pendingBinding;
        const accessed = accessedModule[1];
        if (binding.kind !== PendingBindingKind.Synthetic) continue;
        const { module, name } = binding;
        const ownText = this.textOf(module);
        if (ownText === null) continue;
        const outermost = findOutermostTypeAssertion(hir, bound, member);
        if (bound.getAssignmentTarget(hir, outermost) === null) continue;
        if (!equalsModuleRef(accessed.module, module)) lookedAt.push(accessed.module);
        if (ownText.creationsOf(name).some(x => x.isReadOnly)) lookedAt.push(module);
        if (text === undefined) text = Text.new(input.bind, input.modules.wrapped, file);
        const textDefined = defined(text);
        let stored2: StoredValue | null;
        if (textDefined !== null) {
          const f = (text: Pinned<Text>): StoredValue | null => {
            const assignment = text.findAssignment(member);
            if (assignment === null) return null;
            return text.classifyValue(assignment[1], 0);
          };
          stored2 = f(textDefined);
        } else {
          stored2 = null;
        }
        const ignoresThis = stored2 !== null && stored2 !== StoredValue.Unknown;
        const x = this.storedByOtherFiles.findOrInsert([module, name], true);
        this.storedByOtherFiles.rows.values.room[x] = both(this.storedByOtherFiles.rows.values.room[x], ignoresThis);
      }
    }
    for (const module of lookedAt.all()) this.lookAt(module);
  }

  isReadOffAnotherKindOfModule(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): boolean {
    const end = this.modules.length + 1;
    for (let i = 0; i < end; i++) {
      const textOf = this.textOf(module);
      const alias = textOf !== null ? textOf.aliasOf(name) : null;
      const aliasTarget = alias !== null ? alias.target : null;
      if (!(aliasTarget !== null && aliasTarget.kind === AliasTargetKind.Member)) return false;
      const source = aliasTarget.module;
      const nameThere = aliasTarget.name;
      if (this.numberOf(source) === null) return true;
      module = source;
      name = nameThere;
    }
    return true;
  }

  hasGetterForUnknownName(this: Pinned<CommonJsExports>, text: Pinned<ModuleText>): boolean {
    let left = text.aliases.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!item.isEnumerable) continue;
      if (this.readsUnknownName(item.target)) {
        found = true;
        break;
      }
    }
    return found;
  }

  readsUnknownName(this: Pinned<CommonJsExports>, target: AliasTarget): boolean {
    const end = this.modules.length + 1;
    for (let i = 0; i < end; i++) {
      if (target.kind !== AliasTargetKind.Member) return false;
      const { module, name } = target;
      const text = this.textOf(module);
      if (text === null) return false;
      if (!text.hasNames) return true;
      const alias = text.aliasOf(name);
      if (alias === null) return false;
      target = alias.target;
    }
    return true;
  }

  lookAtModulesWhoseGettersReadCopies(this: Pinned<CommonJsExports>): void {
    const readsCopy = (given: [[ModuleRef, SemaAtom], Target]): boolean => {
      const module = given[0][0];
      const name = given[0][1];
      const target = given[1];
      if (target.kind === TargetKind.Name) {
        const { first: owner, second: ownerName } = target;
        return !this.isImportBoundToVariable(owner, ownerName) && this.isReadOffAnotherKindOfModule(module, name);
      }
      return false;
    };
    const iterator = pinned(this.targets.iter<Target, Target>());
    const modules = pinned(new Vec<ModuleRef>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!readsCopy(next)) continue;
      modules.push(next[0][0]);
    }
    for (const module of modules.all()) this.lookAt(module);
  }

  lookAtModulesThatCallThroughTheirObject(this: Pinned<CommonJsExports>): void {
    const handsObjectOver = (text: Pinned<ModuleText>): boolean => {
      const all = text.namesCalled.all();
      return text.hasNames && all.some(x => !this.ignoresThis(text.module(), x));
    };
    const all = this.modules.all();
    const modules = pinned(new Vec<ModuleRef>());
    for (const item of all) {
      if (!handsObjectOver(item)) continue;
      modules.push(item.module());
    }
    for (const module of modules.all()) this.lookAt(module);
  }

  hasDefaultOfItsOwn(this: Pinned<CommonJsExports>, module: ModuleRef): boolean {
    const text = this.textOf(module);
    return this.markerForImports(module) === true && text !== null && text.alwaysLists(KNOWN_default);
  }

  lookAtModulesWhoseObjectImportersSee(
    this: Pinned<CommonJsExports>,
    input: Pinned<CommonJsInput>,
    tables: Pinned<ExportTables>,
    imports: Lasting<Pinned<FileImports>[]>,
  ): void {
    const isHalfWhen = (module: ModuleRef, linked: ModuleRef): boolean => {
      const textOf = this.textOf(module);
      return textOf !== null && textOf.isHalf && input.halfAtLink(linked);
    };
    const isHalf = (module: ModuleRef): boolean => isHalfWhen(module, module);
    const modules = pinned(new Vec<ModuleRef>());
    const askedForDefault = pinned(new Vec<ModuleRef>());
    const addImportedName = (binding: PendingBinding, named: ModuleRef | null): void => {
      if (binding.kind !== PendingBindingKind.Synthetic) return;
      const module = binding.module;
      if (binding.name === KNOWN_default) {
        askedForDefault.push(module);
        if (named !== null) askedForDefault.push(named);
      }
      if (named !== null && (isHalf(module) || isHalfWhen(module, named))) {
        modules.push(module);
        return;
      }
    };
    for (const fileImports of imports) {
      const all = fileImports.bindings.all();
      for (const [, binding] of all) addImportedName(binding, null);
      const pendingBindings = fileImports.members.all();
      const accessedModules = fileImports.accessed.all();
      const count = Math.min(pendingBindings.length, accessedModules.length);
      for (let i = 0; i < count; i++) {
        const pendingBinding = pendingBindings[i];
        const accessedModule = accessedModules[i];
        const binding = pendingBinding[1];
        const accessed = accessedModule[1];
        if (accessed.isImported) addImportedName(binding, accessed.module);
      }
      for (const jsx of fileImports.jsx.all()) if (jsx.exporter !== null) addImportedName(jsx.binding, jsx.exporter);
    }
    for (const file of input.modules.recordFiles.all()) {
      const names = tables.names(file);
      for (const [, resolved] of names) {
        const resolution = resolved.resolution;
        if (resolution.kind === ResolutionKind.Synthetic) {
          const module = resolution.module;
          if (resolution.name === KNOWN_default) askedForDefault.push(module);
        }
      }
    }
    const seen = pinned(collectSeenNamespaces(input.modules, tables, imports));
    const all = seen.all();
    for (const item of all) askedForDefault.push({ kind: ModuleRefKind.File, value: item });
    const showsObject = (module: ModuleRef): boolean => !this.hasDefaultOfItsOwn(module) || isHalf(module);
    for (const item of askedForDefault.all()) {
      if (!showsObject(item)) continue;
      modules.push(item);
    }
    const saysAllNames = (module: ModuleRef): boolean => {
      return this.textOf(module)?.knowsAllNames() === true;
    };
    for (const item of all) {
      const moduleRef: ModuleRef = { kind: ModuleRefKind.File, value: item };
      if (saysAllNames(moduleRef)) continue;
      modules.push(moduleRef);
    }
    const commonJsImports = tables.absentCommonjsNames.all();
    const tablesCommonJsImports = tables.droppedCommonjsNames.all();
    for (const [imported] of commonJsImports) {
      const exporter: ModuleRef = { kind: ModuleRefKind.File, value: imported.exporter };
      const owner = this.ownerOf(exporter, imported.name);
      modules.push(owner !== null ? owner[0] : exporter);
    }
    for (const imported of tablesCommonJsImports) {
      const exporter: ModuleRef = { kind: ModuleRefKind.File, value: imported.exporter };
      const owner = this.ownerOf(exporter, imported.name);
      modules.push(owner !== null ? owner[0] : exporter);
    }
    for (const module of modules.all()) this.lookAt(module);
  }

  numberOf(this: Pinned<CommonJsExports>, module: ModuleRef): usize | null {
    return this.index.find(module);
  }

  textOf(this: Pinned<CommonJsExports>, module: ModuleRef): Pinned<ModuleText> | null {
    "use inline";
    const numberOf = this.numberOf(module);
    if (numberOf === null) return null;
    return this.modules.room[numberOf];
  }

  lookAt(this: Pinned<CommonJsExports>, module: ModuleRef): void {
    const pending = pinned(vecOf([module]));
    const fallen = pinned(new Vec<ModuleRef>());
    while (pending.length > 0) {
      const module = pending.pop();
      const number = this.numberOf(module);
      if (number === null) continue;
      const old = this.hasObject.room[number];
      this.hasObject.room[number] = true;
      if (old) continue;
      fallen.push(module);
      pending.add(this.dependents.room[number].all());
      pending.add(this.objectSources.room[number].all());
    }
    if (fallen.length === 0) return;
    const facades = pinned(this.facades.moved());
    this.facades.become(Facades.default());
    for (const module of fallen.all()) facades.decideBehind(this, module);
    this.facades.become(facades);
  }

  callThroughNamespace(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): void {
    const isStoredByName = this.hasNames(module) && (name !== KNOWN_default || this.hasDefaultOfItsOwn(module));
    if (!isStoredByName || !this.ignoresThis(module, name)) this.seeNamespace(module);
  }

  seeNamespace(this: Pinned<CommonJsExports>, module: ModuleRef): void {
    if (module.kind !== ModuleRefKind.File) return;
    const file = module.value;
    if (this.numberOf(module) === null) return;
    this.lookAt(module);
    const facades = pinned(this.facades.moved());
    this.facades.become(Facades.default());
    facades.seeNamespace(this, file);
    this.facades.become(facades);
  }

  shape(this: Pinned<CommonJsExports>, module: ModuleRef): ModulesPlanShape {
    const number = this.numberOf(module);
    if (number === null) return ModulesPlanShape.AsToday;
    if (number !== null && this.keepsNames(number)) return ModulesPlanShape.Names;
    return ModulesPlanShape.Value;
  }

  hasNames(this: Pinned<CommonJsExports>, module: ModuleRef): boolean {
    "use inline";
    const numberOf = this.numberOf(module);
    return numberOf !== null && this.keepsNames(numberOf);
  }

  keepsNames(this: Pinned<CommonJsExports>, number: usize): boolean {
    "use inline";
    return this.modules.room[number].hasNames && !this.hasObject.room[number];
  }

  withNameSources(this: Pinned<CommonJsExports>, module: ModuleRef): Lasting<ModuleRef[]> {
    "use inline";
    const numberOf = this.numberOf(module);
    return numberOf !== null ? this.nameSources.room[numberOf].all() : [];
  }

  withObjectSources(this: Pinned<CommonJsExports>, module: ModuleRef): Lasting<ModuleRef[]> {
    "use inline";
    const numberOf = this.numberOf(module);
    return numberOf !== null ? this.objectSources.room[numberOf].all() : [];
  }

  importedTarget(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): Target {
    const target = this.targets.lookUp([module, name]);
    if (target !== undefined) {
      if (!this.copiedNames.has([module, name])) {
        return target;
      }
    }
    return { kind: TargetKind.Name, first: module, second: name };
  }

  ownerOf(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): [ModuleRef, SemaAtom] | null {
    if (this.textOf(module) === null) return null;
    const importedTarget = this.importedTarget(module, name);
    if (importedTarget.kind === TargetKind.Name) {
      const owner = importedTarget.first;
      const ownerName = importedTarget.second;
      return [owner, ownerName];
    }
    return null;
  }

  /** What `name` is where another module exports it, or where it is a variable of the module's own. */
  findForwardedName(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): ForwardedName | null {
    const value = this.targets.lookUp([module, name]);
    if (value === undefined) return null;
    switch (value.kind) {
      case TargetKind.Name: {
        const { first: owner, second: ownerName } = value;
        if (!(equalsModuleRef(owner, module) && ownerName === name)) {
          return { kind: ForwardedNameKind.Export, first: owner, second: ownerName };
        }
        return null;
      }
      case TargetKind.Binding: {
        const symbol = value.value;
        return { kind: ForwardedNameKind.Binding, value: symbol };
      }
      case TargetKind.Nothing:
        return null;
    }
  }

  memberNamed(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): Member | null {
    const number2 = this.numberOf(module);
    if (number2 === null) return null;
    if (!this.keepsNames(number2)) return { kind: MemberKind.OnObject };
    if (name === esModule) {
      const marker = this.modules.room[number2].marker;
      if (marker !== null && !marker) {
        if (!this.storedByOtherFiles.has([module, name])) {
          return { kind: MemberKind.Marker, value: false };
        }
      }
      if (marker !== null && marker) return { kind: MemberKind.Marker, value: true };
    }
    const x = this.targets.find([module, name]);
    const target = x !== null ? this.targets.rows.values.room[x] : null;
    const target2 = target ?? { kind: TargetKind.Name, first: module, second: name };
    switch (target2.kind) {
      case TargetKind.Name: {
        const owner = target2.first;
        const ownerName = target2.second;
        const x = this.ids.find([owner, ownerName]);
        if (x === null) return null;
        return { kind: MemberKind.Variable, value: this.ids.rows.values.room[x] };
      }
      case TargetKind.Binding: {
        const symbol = target2.value;
        return { kind: MemberKind.Binding, value: symbol };
      }
      case TargetKind.Nothing:
        return { kind: MemberKind.Undefined };
    }
  }

  ownMember(this: Pinned<CommonJsExports>, file: FileId, access: ExprId): Member | null {
    "use inline";
    const number2 = this.findModuleOfAccess(file, access);
    if (number2 === null) return null;
    return this.ownMemberIn(number2, access);
  }

  ownMemberIn(this: Pinned<CommonJsExports>, number: usize, access: ExprId): Member | null {
    const entry = this.findOwnAccessIn(number, access);
    if (entry === null) return null;
    const text = this.modules.room[number];
    if (!this.keepsNames(number)) return { kind: MemberKind.OnObject };
    if (entry.saysMarker) return { kind: MemberKind.Marker, value: true };
    if (entry.isStoreOnly && text.aliasOf(entry.name) !== null) return { kind: MemberKind.Undefined };
    return this.memberNamed(text.module(), entry.name) ?? { kind: MemberKind.Undefined };
  }

  findModuleOfAccess(this: Pinned<CommonJsExports>, file: FileId, access: ExprId): usize | null {
    "use inline";
    const ofInnerModules = this.accessesOfInnerModules;
    const innerModule = ofInnerModules.length === 0 ? null : find2(ofInnerModules.all(), [file, access]);
    if (innerModule !== null) return innerModule;
    return this.numberOf({ kind: ModuleRefKind.File, value: file });
  }

  findOwnAccessIn(this: Pinned<CommonJsExports>, number: usize, access: ExprId): OwnAccess | null {
    const accesses = this.modules.room[number].ownAccesses;
    const at = searchBy(accesses.all(), x => exprIdCmp(x.node, access));
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    return accesses.room[result];
  }

  findOwnAccess(this: Pinned<CommonJsExports>, file: FileId, access: ExprId): [usize, OwnAccess] | null {
    const number2 = this.findModuleOfAccess(file, access);
    if (number2 === null) return null;
    const ownAccessIn = this.findOwnAccessIn(number2, access);
    if (ownAccessIn === null) return null;
    return [number2, ownAccessIn];
  }

  moduleOfStoreOfNothing(this: Pinned<CommonJsExports>, file: FileId, access: ExprId): ModuleRef | null {
    const ownAccess = this.findOwnAccess(file, access);
    if (ownAccess === null) return null;
    const [number, entry] = ownAccess;
    const storesNothing = entry.storesNothing && this.keepsNames(number);
    return storesNothing ? this.modules.room[number].module() : null;
  }

  nameOfVariable(this: Pinned<CommonJsExports>, variable: SyntheticExportId): [ModuleRef, SemaAtom] | null {
    "use inline";
    return variable < this.namesById.length ? this.namesById.room[variable] : null;
  }

  requiredMember(this: Pinned<CommonJsExports>, accessed: ModuleRef, variable: SyntheticExportId): Member {
    const nameOfVariable = this.nameOfVariable(variable);
    if (nameOfVariable !== null) {
      const [owner, name] = nameOfVariable;
      if (this.hasNames(accessed)) return this.memberBehindGetter(owner, name) ?? { kind: MemberKind.Variable, value: variable };
    }
    return { kind: MemberKind.OnObject };
  }

  memberBehindGetter(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): Member | null {
    const x = this.targets.has([module, name]);
    if (x) return this.memberNamed(module, name);
    return null;
  }

  /** The variable that the getter of `name` returns, also where the exports object of `module` is used as a whole. */
  variableBehindGetter(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): SyntheticExportId | null {
    const value = this.targets.lookUp([module, name]);
    if (value === undefined) return null;
    if (value.kind === TargetKind.Name) {
      const { first: owner, second: ownerName } = value;
      return this.ids.get([owner, ownerName]);
    }
    return null;
  }

  /** The modules that the literal which `module` exports spreads, where they bring it `name`. */
  sourcesOfSpreadName(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): Vec<ModuleRef> {
    const numberOf = this.numberOf(module);
    const number = numberOf !== null && this.keepsNames(numberOf) ? numberOf : null;
    const spreads = number !== null ? this.modules.room[number].spreads.all() : null;
    const all: Lasting<Pinned<SpreadOfRequired>[]> = spreads !== null ? spreads : [];
    const vec = pinned(new Vec<ModuleRef>());
    for (const item of all) {
      if (!item.names.all().includes(name)) continue;
      vec.push(item.module);
    }
    return vec.moved();
  }

  importedMember(this: Pinned<CommonJsExports>, variable: SyntheticExportId): Member {
    const nameOfVariable = this.nameOfVariable(variable);
    if (nameOfVariable !== null) {
      const [owner, name] = nameOfVariable;
      if (this.isImportBoundToVariable(owner, name)) {
        return this.memberBehindGetter(owner, name) ?? { kind: MemberKind.Variable, value: variable };
      }
    }
    return { kind: MemberKind.Copy, value: variable };
  }

  isImportBoundToVariable(this: Pinned<CommonJsExports>, owner: ModuleRef, name: SemaAtom): boolean {
    "use inline";
    return (name !== KNOWN_default || this.markerForImports(owner) === true) && this.settled(owner, name);
  }

  erased(this: Pinned<CommonJsExports>, file: FileId, statement: StmtId): boolean {
    "use inline";
    if (this.statementsOfInnerModules.length !== 0) {
      const number = find2(this.statementsOfInnerModules.all(), [file, statement]);
      if (number !== null) return this.keepsNames(number);
    }
    const numberOf = this.numberOf({ kind: ModuleRefKind.File, value: file });
    return numberOf !== null && this.isErasedIn(numberOf, statement);
  }

  isErasedIn(this: Pinned<CommonJsExports>, number: usize, statement: StmtId): boolean {
    return (
      this.keepsNames(number) && !(searchBy(this.modules.room[number].erased.all(), x => stmtIdCmp(x, statement)) instanceof ThrownUsize)
    );
  }

  isExportedBinding(this: Pinned<CommonJsExports>, file: FileId, symbol: SymbolId): boolean {
    const binding = new Sym(file, symbol);
    if (!(searchBy(this.exportedBindings.all(), x => symCmp(x, binding)) instanceof ThrownUsize)) return true;
    const x: u32 | null = find_SymU32(this.holdersInGetters.all(), binding);
    return x !== null && !this.keepsNames(x);
  }

  settled(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): boolean {
    const text = this.textOf(module);
    if (text === null) return false;
    const x = this.copiedNames.find([module, name]);
    if (x !== null && this.copiedNames.rows.values.room[x] === true) {
      const target = this.targets.get([module, name]);
      if (target !== null && target.kind === TargetKind.Name) {
        const { first: owner, second: ownerName } = target;
        return this.hasNames(module) && this.settled(owner, ownerName);
      }
    }
    const creations = text.creationsOf(name);
    let holds: boolean = this.hasNames(module) && !text.isHalf;
    if (holds) {
      holds = !this.targets.has([module, name]);
    }
    let holds2 = holds;
    if (holds2) {
      holds2 = !this.storedByOtherFiles.has([module, name]);
    }
    return holds2 && creations.some(x => x.isInOrder()) && creations.every(x => x.position !== SitePosition.Late);
  }

  ignoresThis(this: Pinned<CommonJsExports>, module: ModuleRef, name: SemaAtom): boolean {
    let module2 = module;
    let name2: SemaAtom = name;
    const end = this.modules.length + 1;
    for (let i = 0; i < end; i++) {
      const text = this.textOf(module2);
      if (text === null) return false;
      if (!text.hasNames) return false;
      const k = module2;
      const k3 = name2;
      const x = this.storedByOtherFiles.find([k, k3]);
      if (x !== null && this.storedByOtherFiles.rows.values.room[x] === false) return false;
      const alias = text.aliasOf(name2);
      if (alias !== null) {
        if (alias.target.kind === AliasTargetKind.Binding) return alias.value !== StoredValue.Unknown;
      }
      const k2 = module2;
      const k4 = name2;
      const target = this.targets.get([k2, k4]);
      if (target !== null && target.kind === TargetKind.Name) {
        const { first: owner, second: ownerName } = target;
        module2 = owner;
        name2 = ownerName;
      } else {
        if (target !== null && target.kind === TargetKind.Binding) return false;
        if (target !== null && target.kind === TargetKind.Nothing) return true;
        if (target === null && alias !== null) return false;
        const all = text.creationsOf(name2);
        let left = text.spreads.all();
        if (!all.every(x => x.value !== StoredValue.Unknown)) return false;
        let found: boolean = true;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          if (!item.names.all().includes(name2)) continue;
          if (!this.ignoresThis(item.module, name2)) {
            found = false;
            break;
          }
        }
        return found;
      }
    }
    return false;
  }

  marker(this: Pinned<CommonJsExports>, module: ModuleRef): boolean | null {
    const key = esModule;
    const textOf = this.textOf(module);
    if (textOf === null) return null;
    const marker = textOf.marker;
    let x: boolean | null;
    if (marker !== null) {
      x = !this.storedByOtherFiles.has([module, key]) ? marker : null;
    } else {
      x = null;
    }
    return x;
  }

  markerForImports(this: Pinned<CommonJsExports>, module: ModuleRef): boolean | null {
    const textOf = this.textOf(module);
    if (textOf === null) return null;
    if (textOf.isMarkerIgnoredByImports) return false;
    return this.marker(module);
  }

  needsWrappedBody(this: Pinned<CommonJsExports>, module: ModuleRef): boolean {
    "use inline";
    const textOf = this.textOf(module);
    return textOf !== null && textOf.needsWrappedBody;
  }
}
