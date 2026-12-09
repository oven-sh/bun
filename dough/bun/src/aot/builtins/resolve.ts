"use on demand";
"use among threads";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, u64, wrapU64 } from "dough";
import { resolverRun as run } from "../../ahead.ts";
import type { BuiltinNames } from "./names.ts";
import type { KeyOfModuleCache } from "./resolve/module-cache.ts";
import type { FileFacts } from "./resolve/resolver.ts";
import { RuntimeUses } from "./runtime-uses.ts";
import {
  BUILTIN_FLAGS_EVALUATES_TEXT,
  BUILTIN_FLAGS_RUNS_UNSEEN_CODE,
  type BuiltinFlags,
  Mutability,
  type Platforms,
  mutabilityCmp,
} from "./table/entries.ts";
import { type Intrinsic, IntrinsicKind } from "./table/syntax.ts";
import { BuiltinId, RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, isLegalBuiltinConstant, lookupEntry, rootOf } from "../../codegen/aot-builtin-table.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { type Interner, type SemaAtom, constructor } from "../../sema/atom.ts";
import { type BoundInInArena, type SymbolId, symbolIdCmp } from "../../sema/bind/index.ts";
import { BindingTag, CommonJsVariable } from "../../sema/bind/runtime.ts";
import { type Constant, ConstantKind, type Decisions } from "../../sema/fold.ts";
import { Chain, type ExprId, ExprKindTag, Keyword, TypeNodeKindTag, exprIdCmp } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, importSiteKindCmp } from "../../sema/import-sites.ts";
import type { ModuleFormat } from "../../sema/module-format.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";

export function equalsModuleObjectUse(moduleObjectUse: ModuleObjectUse, moduleObjectUse2: ModuleObjectUse): boolean {
  switch (moduleObjectUse.kind) {
    case ModuleObjectUseKind.Field:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Field && moduleObjectUse.value === moduleObjectUse2.value;
    case ModuleObjectUseKind.Tested:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Tested;
    case ModuleObjectUseKind.ParentTested:
      return moduleObjectUse2.kind === ModuleObjectUseKind.ParentTested;
    case ModuleObjectUseKind.Parent:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Parent;
    case ModuleObjectUseKind.Children:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Children;
    case ModuleObjectUseKind.Object:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Object;
    case ModuleObjectUseKind.Escaped:
      return moduleObjectUse2.kind === ModuleObjectUseKind.Escaped;
    case ModuleObjectUseKind.HolderEscaped:
      return moduleObjectUse2.kind === ModuleObjectUseKind.HolderEscaped;
  }
}

export const enum SourceDialect {
  Program,
  Runtime,
}

export class BuiltinPath implements Value {
  constructor(
    readonly id: BuiltinId,
    readonly mutability: Mutability,
  ) {}

  withMutability(value: Mutability): BuiltinPath {
    "use inline";
    return new BuiltinPath(this.id, value);
  }

  lockedBuiltin(): BuiltinId | null {
    "use inline";
    const isLocked = this.mutability === Mutability.AlwaysLocked;
    return isLocked && isLegalBuiltinConstant(this.id) ? this.id : null;
  }
}

export const enum ResolvedKind {
  Builtin,
  DynamicGlobal,
  Intrinsic,
}
export type Resolved =
  | { readonly kind: ResolvedKind.Builtin; readonly value: BuiltinPath }
  | { readonly kind: ResolvedKind.DynamicGlobal; readonly value: BuiltinPath }
  | { readonly kind: ResolvedKind.Intrinsic; readonly value: Intrinsic };

export const enum EvaluatedTextForm {
  FunctionBody,
  Script,
}

export class EvaluatedText implements Value {
  constructor(
    readonly call: ExprId,
    readonly texts: Pinned<Vec<SemaAtom>>,
  ) {}
}

export const enum ModuleExportKind {
  Unknown,
  Absent,
  HeldByNamespace,
  PropertyOfNamespace,
  Found,
}
export type ModuleExport =
  | { readonly kind: ModuleExportKind.Unknown }
  | { readonly kind: ModuleExportKind.Absent }
  | { readonly kind: ModuleExportKind.HeldByNamespace }
  | { readonly kind: ModuleExportKind.PropertyOfNamespace; readonly value: BuiltinId }
  | { readonly kind: ModuleExportKind.Found; readonly value: BuiltinId };

export function moduleObjectOwnerHash(self: ModuleObjectOwner, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum ModuleObjectOwner {
  OwnFile,
  EntryPoint,
  Related,
}

function moduleFieldHash(self: ModuleField, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum ModuleField {
  Id,
  Filename,
  Path,
  Loaded,
}

export function moduleObjectUseHash(self: ModuleObjectUse, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === ModuleObjectUseKind.Field) {
    const self0 = self.value;
    moduleFieldHash(self0, state);
  }
}

export const enum ModuleObjectUseKind {
  Field,
  Tested,
  ParentTested,
  Parent,
  Children,
  Object,
  Escaped,
  HolderEscaped,
}
export type ModuleObjectUse =
  | { readonly kind: ModuleObjectUseKind.Field; readonly value: ModuleField }
  | { readonly kind: ModuleObjectUseKind.Tested }
  | { readonly kind: ModuleObjectUseKind.ParentTested }
  | { readonly kind: ModuleObjectUseKind.Parent }
  | { readonly kind: ModuleObjectUseKind.Children }
  | { readonly kind: ModuleObjectUseKind.Object }
  | { readonly kind: ModuleObjectUseKind.Escaped }
  | { readonly kind: ModuleObjectUseKind.HolderEscaped };

export class ModuleObjectMention implements Value {
  constructor(
    readonly expr: ExprId,
    readonly owner: ModuleObjectOwner,
    readonly objectUse: ModuleObjectUse,
  ) {}
}

export class SpyCall implements Value {
  constructor(
    readonly call: ExprId,
    readonly object: ExprId,
    readonly name: SemaAtom | null,
  ) {}
}

export class ImportTargets implements Value {
  constructor(readonly targets: Pinned<Vec<[ImportSiteKind, RuntimeModule | null]>>) {}

  static new(targets: Lasting<[ImportSiteKind, RuntimeModule | null][]>): ImportTargets {
    "use inline";
    return new ImportTargets(vecOf(targets.slice()));
  }

  moduleAt(site: ImportSiteKind): RuntimeModule | null {
    if (this.targets.length === 0 || importSiteKindCmp(this.targets.room[this.targets.length - 1][0], site) < 0) return null;
    const at = searchBy(this.targets.all(), x => importSiteKindCmp(x[0], site));
    const result = at instanceof ThrownUsize ? null : at;
    return result !== null ? this.targets.room[result][1] : null;
  }

  hasSite(site: ImportSiteKind): boolean {
    "use inline";
    return !(searchBy(this.targets.all(), x => importSiteKindCmp(x[0], site)) instanceof ThrownUsize);
  }
}

export const LOADED_BELOW_VITEST: Bytes = bytesOf("%loaded-below-vitest");
export const LOADED_BY_WORKER: Bytes = bytesOf("%loaded-by-worker");
export const GLOBALS_LEFT_ALONE: Bytes = bytesOf("%globals-left-alone");
export const BUN_OF_TEST_FILE: Bytes = bytesOf("%bun");

function keywordAccepts(keyword: Keyword, constant: Constant): boolean {
  switch (keyword) {
    case Keyword.Any:
    case Keyword.Unknown:
      return true;
  }
  if (constant.kind === ConstantKind.Undefined || constant.kind === ConstantKind.Null) return true;
  switch (keyword) {
    case Keyword.String:
      if (constant.kind === ConstantKind.String) return true;
      return false;
    case Keyword.Number:
      if (constant.kind === ConstantKind.Number) return true;
      return false;
    case Keyword.Boolean:
      if (constant.kind === ConstantKind.Boolean) return true;
      return false;
    case Keyword.BigInt:
      if (constant.kind === ConstantKind.BigInt) return true;
      return false;
    default:
      return false;
  }
}

export function passesEveryAssertion(hir: Pinned<FileInInArena>, expression: ExprId, constant: Constant | null): boolean {
  let current: ExprId = expression;
  for (;;) {
    const operand = fileInTypeAssertionOperand(hir, current);
    if (operand === null) break;
    const kind = hir.exprs[current].kind;
    if (kind.kind === ExprKindTag.As) {
      const ty = kind.ty;
      const kind2 = hir.types[ty].kind;
      if (kind2.kind !== TypeNodeKindTag.Keyword) return false;
      const keyword = kind2.value;
      if (constant !== null && !keywordAccepts(keyword, constant)) return false;
    }
    current = operand;
  }
  return true;
}

export class ResolveInput implements Value {
  constructor(
    public hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly atoms: Pinned<Interner>,
    readonly moduleFormat: ModuleFormat,
    readonly targets: ImportTargets,
    readonly names: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly dialect: SourceDialect,
    readonly replaced: Lasting<u32[]>,
    readonly runsTests: boolean,
    readonly holdsLanguage: boolean,
    readonly isTextAsked: boolean,
  ) {}
}

export class CommonJsBuiltins implements Value {
  constructor(
    public module: BuiltinPath | null,
    public exports: BuiltinPath | null,
    public require: BuiltinPath | null,
    public filename: BuiltinPath | null,
    public dirname: BuiltinPath | null,
  ) {}

  moved(): CommonJsBuiltins {
    return new CommonJsBuiltins(this.module, this.exports, this.require, this.filename, this.dirname);
  }

  static default(): Pinned<CommonJsBuiltins> {
    return new CommonJsBuiltins(/* module */ null, /* exports */ null, /* require */ null, /* filename */ null, /* dirname */ null);
  }

  get(this: Pinned<CommonJsBuiltins>, variable: CommonJsVariable): BuiltinPath | null {
    "use inline";
    switch (variable) {
      case CommonJsVariable.Module:
        return this.module;
      case CommonJsVariable.Exports:
        return this.exports;
      case CommonJsVariable.Require:
        return this.require;
      case CommonJsVariable.Filename:
        return this.filename;
      default:
        return this.dirname;
    }
  }

  set(this: Pinned<CommonJsBuiltins>, variable: CommonJsVariable, path: BuiltinPath | null): void {
    switch (variable) {
      case CommonJsVariable.Module:
        this.module = path;
        return;
      case CommonJsVariable.Exports:
        this.exports = path;
        return;
      case CommonJsVariable.Require:
        this.require = path;
        return;
      case CommonJsVariable.Filename:
        this.filename = path;
        return;
      default:
        this.dirname = path;
        return;
    }
  }
}

export class WhereMoreIsHandedOn implements Value {
  constructor(
    readonly uses: Pinned<RuntimeUses>,
    readonly loadsUnknownModules: boolean,
    readonly handsOnLoaderOfPaths: boolean,
  ) {}
}

export class ExposedReceivers implements Value {
  constructor(
    readonly held: WhereMoreIsHandedOn,
    readonly replacedMembers: Lasting<BuiltinId[]>,
    readonly openedHolders: Lasting<BuiltinId[]>,
    readonly storesLoaderFunctions: boolean,
  ) {}
}

export class WhereTestsLayNamesAbove implements Value {
  constructor(
    public namesAskedFor: Lasting<[BuiltinId, SemaAtom][]>,
    readonly held: WhereMoreIsHandedOn,
    readonly replacedMembers: Lasting<BuiltinId[]>,
    readonly openedHolders: Lasting<BuiltinId[]>,
    readonly storesLoaderFunctions: boolean,
  ) {}
}

export class ResolvedBuiltins implements Value {
  readonly unlockedAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get unlocked(): Lasting<u32[]> | null {
    return this.unlockedAt[0];
  }

  set unlocked(x: Lasting<u32[]> | null) {
    this.unlockedAt[0] = x;
  }

  readonly hooksOfInstanceofMayExistAt: Inline<Lasting<(true | null)[]>, 1>;

  get hooksOfInstanceofMayExist(): true | null {
    return this.hooksOfInstanceofMayExistAt[0];
  }

  set hooksOfInstanceofMayExist(x: true | null) {
    this.hooksOfInstanceofMayExistAt[0] = x;
  }

  readonly testsLayNamesAboveAt: Inline<Lasting<(true | null)[]>, 1>;

  get testsLayNamesAbove(): true | null {
    return this.testsLayNamesAboveAt[0];
  }

  set testsLayNamesAbove(x: true | null) {
    this.testsLayNamesAboveAt[0] = x;
  }

  readonly areReceiversExposedAt: Inline<Lasting<(true | null)[]>, 1>;

  get areReceiversExposed(): true | null {
    return this.areReceiversExposedAt[0];
  }

  set areReceiversExposed(x: true | null) {
    this.areReceiversExposedAt[0] = x;
  }

  constructor(
    public exprs: Lasting<[ExprId, Resolved][]>,
    public exprBits: Lasting<u64[]>,
    public exprsWithSideEffects: Lasting<ExprId[]>,
    public symbols: Lasting<[SymbolId, BuiltinPath][]>,
    public namesInPatterns: Lasting<[SymbolId, BuiltinPath][]>,
    public evaluatedTexts: Lasting<EvaluatedText[]>,
    public moduleObjectMentions: Lasting<ModuleObjectMention[]>,
    public mayStorePathOfMainModule: boolean,
    public exposesGlobalObject: boolean,
    public storesWithModuleExports: Lasting<ExprId[]>,
    public replacedMembers: Lasting<BuiltinId[]>,
    public openedHolders: Lasting<BuiltinId[]>,
    /** Not found in a test run. */
    public replacesPromise: boolean,
    public namesAdded: Lasting<[BuiltinId, SemaAtom][]>,
    public spyCalls: Lasting<SpyCall[]>,
    public handsSpyOn: boolean,
    public handsMockOn: boolean,
    public resetsModules: boolean,
    public storesLoaderFunctions: boolean,
    public processReachesCodeOnItsPrototypes: boolean,
    public inspectsPrototypeChainOfProcess: boolean,
    public methodThatHandsOutGlobalObjectMayComeOut: boolean,
    public tablesOfLoadersWritten: Lasting<ExprId[]>,
    unlocked: Lasting<u32[]> | null,
    public mentioned: Lasting<BuiltinId[]>,
    public sourceEvaluatorEscapes: boolean,
    public mayCallUnnamedEvaluator: boolean,
    public exposed: Lasting<BuiltinId[]>,
    readonly uses: Inline<Pinned<RuntimeUses>>,
    public loadsUnknownModules: boolean,
    public handsOnLoaderOfPaths: boolean,
    public whereHooksOfInstanceofExist: Gc<Ref<WhereMoreIsHandedOn>> | null,
    hooksOfInstanceofMayExist: true | null,
    public whereTestsLayNamesAbove: Pinned<WhereTestsLayNamesAbove> | null,
    testsLayNamesAbove: true | null,
    public importedReplacements: Lasting<[BuiltinId, ExprId][]>,
    public exposedReceivers: Gc<Ref<ExposedReceivers>> | null,
    areReceiversExposed: true | null,
    public canComeByHookOfInstanceof: boolean,
    public keysTakenOutOfModuleCache: Lasting<KeyOfModuleCache[]>,
    public entriesDeletedFromModuleCache: Lasting<ExprId[]>,
    public entriesStoredInModuleCache: Lasting<ExprId[]>,
    public placesThatHandModuleCacheOn: Lasting<ExprId[]>,
    public passedModuleCaches: Lasting<ExprId[]>,
    public keysOfEntriesHandedOn: Lasting<KeyOfModuleCache[]>,
    public losesSightOfModuleCache: boolean,
    public handsModuleCacheOn: boolean,
    public namesPlugin: boolean,
    public reachesModuleCache: boolean,
  ) {
    this.unlockedAt = [unlocked];
    this.hooksOfInstanceofMayExistAt = [hooksOfInstanceofMayExist];
    this.testsLayNamesAboveAt = [testsLayNamesAbove];
    this.areReceiversExposedAt = [areReceiversExposed];
  }

  moved(): ResolvedBuiltins {
    return new ResolvedBuiltins(
      this.exprs,
      this.exprBits,
      this.exprsWithSideEffects,
      this.symbols,
      this.namesInPatterns,
      this.evaluatedTexts,
      this.moduleObjectMentions,
      this.mayStorePathOfMainModule,
      this.exposesGlobalObject,
      this.storesWithModuleExports,
      this.replacedMembers,
      this.openedHolders,
      this.replacesPromise,
      this.namesAdded,
      this.spyCalls,
      this.handsSpyOn,
      this.handsMockOn,
      this.resetsModules,
      this.storesLoaderFunctions,
      this.processReachesCodeOnItsPrototypes,
      this.inspectsPrototypeChainOfProcess,
      this.methodThatHandsOutGlobalObjectMayComeOut,
      this.tablesOfLoadersWritten,
      this.unlocked,
      this.mentioned,
      this.sourceEvaluatorEscapes,
      this.mayCallUnnamedEvaluator,
      this.exposed,
      this.uses.moved(),
      this.loadsUnknownModules,
      this.handsOnLoaderOfPaths,
      this.whereHooksOfInstanceofExist,
      this.hooksOfInstanceofMayExist,
      this.whereTestsLayNamesAbove,
      this.testsLayNamesAbove,
      this.importedReplacements,
      this.exposedReceivers,
      this.areReceiversExposed,
      this.canComeByHookOfInstanceof,
      this.keysTakenOutOfModuleCache,
      this.entriesDeletedFromModuleCache,
      this.entriesStoredInModuleCache,
      this.placesThatHandModuleCacheOn,
      this.passedModuleCaches,
      this.keysOfEntriesHandedOn,
      this.losesSightOfModuleCache,
      this.handsModuleCacheOn,
      this.namesPlugin,
      this.reachesModuleCache,
    );
  }

  become(this: Pinned<ResolvedBuiltins>, other: ResolvedBuiltins): void {
    this.exprs = other.exprs;
    this.exprBits = other.exprBits;
    this.exprsWithSideEffects = other.exprsWithSideEffects;
    this.symbols = other.symbols;
    this.namesInPatterns = other.namesInPatterns;
    this.evaluatedTexts = other.evaluatedTexts;
    this.moduleObjectMentions = other.moduleObjectMentions;
    this.mayStorePathOfMainModule = other.mayStorePathOfMainModule;
    this.exposesGlobalObject = other.exposesGlobalObject;
    this.storesWithModuleExports = other.storesWithModuleExports;
    this.replacedMembers = other.replacedMembers;
    this.openedHolders = other.openedHolders;
    this.replacesPromise = other.replacesPromise;
    this.namesAdded = other.namesAdded;
    this.spyCalls = other.spyCalls;
    this.handsSpyOn = other.handsSpyOn;
    this.handsMockOn = other.handsMockOn;
    this.resetsModules = other.resetsModules;
    this.storesLoaderFunctions = other.storesLoaderFunctions;
    this.processReachesCodeOnItsPrototypes = other.processReachesCodeOnItsPrototypes;
    this.inspectsPrototypeChainOfProcess = other.inspectsPrototypeChainOfProcess;
    this.methodThatHandsOutGlobalObjectMayComeOut = other.methodThatHandsOutGlobalObjectMayComeOut;
    this.tablesOfLoadersWritten = other.tablesOfLoadersWritten;
    this.unlocked = other.unlocked;
    this.mentioned = other.mentioned;
    this.sourceEvaluatorEscapes = other.sourceEvaluatorEscapes;
    this.mayCallUnnamedEvaluator = other.mayCallUnnamedEvaluator;
    this.exposed = other.exposed;
    this.uses.become(other.uses);
    this.loadsUnknownModules = other.loadsUnknownModules;
    this.handsOnLoaderOfPaths = other.handsOnLoaderOfPaths;
    this.whereHooksOfInstanceofExist = other.whereHooksOfInstanceofExist;
    this.hooksOfInstanceofMayExist = other.hooksOfInstanceofMayExist;
    this.whereTestsLayNamesAbove = other.whereTestsLayNamesAbove;
    this.testsLayNamesAbove = other.testsLayNamesAbove;
    this.importedReplacements = other.importedReplacements;
    this.exposedReceivers = other.exposedReceivers;
    this.areReceiversExposed = other.areReceiversExposed;
    this.canComeByHookOfInstanceof = other.canComeByHookOfInstanceof;
    this.keysTakenOutOfModuleCache = other.keysTakenOutOfModuleCache;
    this.entriesDeletedFromModuleCache = other.entriesDeletedFromModuleCache;
    this.entriesStoredInModuleCache = other.entriesStoredInModuleCache;
    this.placesThatHandModuleCacheOn = other.placesThatHandModuleCacheOn;
    this.passedModuleCaches = other.passedModuleCaches;
    this.keysOfEntriesHandedOn = other.keysOfEntriesHandedOn;
    this.losesSightOfModuleCache = other.losesSightOfModuleCache;
    this.handsModuleCacheOn = other.handsModuleCacheOn;
    this.namesPlugin = other.namesPlugin;
    this.reachesModuleCache = other.reachesModuleCache;
  }

  static default(): Pinned<ResolvedBuiltins> {
    "use inline";
    return new ResolvedBuiltins(
      /* exprs */ [],
      /* exprBits */ [],
      /* exprsWithSideEffects */ [],
      /* symbols */ [],
      /* namesInPatterns */ [],
      /* evaluatedTexts */ [],
      /* moduleObjectMentions */ [],
      /* mayStorePathOfMainModule */ false,
      /* exposesGlobalObject */ false,
      /* storesWithModuleExports */ [],
      /* replacedMembers */ [],
      /* openedHolders */ [],
      /* replacesPromise */ false,
      /* namesAdded */ [],
      /* spyCalls */ [],
      /* handsSpyOn */ false,
      /* handsMockOn */ false,
      /* resetsModules */ false,
      /* storesLoaderFunctions */ false,
      /* processReachesCodeOnItsPrototypes */ false,
      /* inspectsPrototypeChainOfProcess */ false,
      /* methodThatHandsOutGlobalObjectMayComeOut */ false,
      /* tablesOfLoadersWritten */ [],
      /* unlocked */ null,
      /* mentioned */ [],
      /* sourceEvaluatorEscapes */ false,
      /* mayCallUnnamedEvaluator */ false,
      /* exposed */ [],
      RuntimeUses.default().moved(),
      /* loadsUnknownModules */ false,
      /* handsOnLoaderOfPaths */ false,
      /* whereHooksOfInstanceofExist */ null,
      /* hooksOfInstanceofMayExist */ null,
      /* whereTestsLayNamesAbove */ null,
      /* testsLayNamesAbove */ null,
      /* importedReplacements */ [],
      /* exposedReceivers */ null,
      /* areReceiversExposed */ null,
      /* canComeByHookOfInstanceof */ false,
      /* keysTakenOutOfModuleCache */ [],
      /* entriesDeletedFromModuleCache */ [],
      /* entriesStoredInModuleCache */ [],
      /* placesThatHandModuleCacheOn */ [],
      /* passedModuleCaches */ [],
      /* keysOfEntriesHandedOn */ [],
      /* losesSightOfModuleCache */ false,
      /* handsModuleCacheOn */ false,
      /* namesPlugin */ false,
      /* reachesModuleCache */ false,
    );
  }

  unlock(this: Pinned<ResolvedBuiltins>, members: Lasting<u32[]>): void {
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.unlockedAt, 0));
    try {
      if (this.unlockedAt[0] === null) {
        this.unlockedAt[0] = members;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    const isFirstList = !((isSet || new ThrownArcU32s(members)) instanceof ThrownArcU32s);
    if (!isFirstList) unreachable();
  }

  applyUnlockedList(this: Pinned<ResolvedBuiltins>, path: BuiltinPath): BuiltinPath {
    const isSet = this.unlockedAt[0] !== null;
    catchUp();
    if (isSet) {
      const members = this.unlockedAt[0]!;
      const key = path.id;
      if (!(searchBy(members, x => orderOf(x, key)) instanceof ThrownUsize)) {
        const other = path.mutability;
        path = path.withMutability(mutabilityCmp(Mutability.ConstantUnlessWritten, other) < 0 ? Mutability.ConstantUnlessWritten : other);
      }
    }
    return path;
  }

  forEachLockedBuiltin(this: Pinned<ResolvedBuiltins>, take: (a: BuiltinId) => void): void {
    const all = this.exprs;
    const symbols = this.symbols;
    const namesInPatterns = this.namesInPatterns;
    for (const [, x] of all) {
      const path2 = x.kind === ResolvedKind.Builtin || x.kind === ResolvedKind.DynamicGlobal ? x.value : null;
      if (path2 === null) continue;
      const builtin = this.applyUnlockedList(path2).lockedBuiltin();
      if (builtin !== null) take(builtin);
    }
    for (const [, path2] of symbols) {
      const builtin = this.applyUnlockedList(path2).lockedBuiltin();
      if (builtin !== null) take(builtin);
    }
    for (const [, path2] of namesInPatterns) {
      const builtin = this.applyUnlockedList(path2).lockedBuiltin();
      if (builtin !== null) take(builtin);
    }
  }

  isUnlocked(this: Pinned<ResolvedBuiltins>, place: BuiltinId): boolean {
    const isSet = this.unlockedAt[0] !== null;
    catchUp();
    if (!isSet) return false;
    const members = this.unlockedAt[0]!;
    const isListed = (id: BuiltinId): boolean => !(searchBy(members, x => orderOf(x, id)) instanceof ThrownUsize);
    return isListed(canonicalId(place)) || isListed(place);
  }

  ofExpr(this: Pinned<ResolvedBuiltins>, expr: ExprId): Resolved | null {
    "use inline";
    const at = Math.trunc(expr / 64);
    if (at >= this.exprBits.length) return null;
    const word = this.exprBits[at];
    if ((word & wrapU64(1n << u64(expr % 64))) === 0n) return null;
    return this.findListedExpr(expr);
  }

  findListedExpr(this: Pinned<ResolvedBuiltins>, expr: ExprId): Resolved | null {
    "use noinline";
    const at = searchBy(this.exprs, x => exprIdCmp(x[0], expr));
    const result = at instanceof ThrownUsize ? null : at;
    if (result !== null) {
      const x = this.exprs[result][1];
      let resolved: Resolved;
      switch (x.kind) {
        case ResolvedKind.Builtin: {
          const path = x.value;
          resolved = { kind: ResolvedKind.Builtin, value: this.applyUnlockedList(path) };
          break;
        }
        case ResolvedKind.DynamicGlobal: {
          const path = x.value;
          resolved = { kind: ResolvedKind.DynamicGlobal, value: this.applyUnlockedList(path) };
          break;
        }
        case ResolvedKind.Intrinsic: {
          const intrinsic = x.value;
          resolved = { kind: ResolvedKind.Intrinsic, value: intrinsic };
          break;
        }
      }
      return resolved;
    }
    return null;
  }

  ofPureExpr(this: Pinned<ResolvedBuiltins>, expr: ExprId): Resolved | null {
    const resolved = this.ofExpr(expr);
    if (resolved === null) return null;
    const hasSideEffects = !(searchBy(this.exprsWithSideEffects, x => exprIdCmp(x, expr)) instanceof ThrownUsize);
    return !hasSideEffects ? resolved : null;
  }

  globalPath(
    this: Pinned<ResolvedBuiltins>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    expr: ExprId,
  ): Pinned<Vec<BuiltinPath>> | null {
    const steps = pinned(new Vec<BuiltinPath>(64));
    let current: ExprId = fileInSkipTypeAssertions(hir, expr);
    for (;;) {
      const ofPureExpr = this.ofPureExpr(current);
      if (!(ofPureExpr !== null && ofPureExpr.kind === ResolvedKind.Builtin)) return null;
      const path = ofPureExpr.value;
      steps.push(path);
      const kind = hir.exprs[current].kind;
      if ((kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) || (kind.kind === ExprKindTag.Index && kind.chain === Chain.No)) {
        const key = fileInMemberKey(hir, current);
        if (key === null) return null;
        if (key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          current = fileInSkipTypeAssertions(hir, object);
        } else {
          return null;
        }
      } else {
        if (kind.kind === ExprKindTag.Ident) {
          const isFreeName =
            bound.isEvaluatedIdent(current) &&
            bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: current }) === null &&
            bound.binding(current).kind === BindingTag.Free;
          return isFreeName ? steps : null;
        }
        return null;
      }
    }
  }

  builtinOfExpression(this: Pinned<ResolvedBuiltins>, expr: ExprId): BuiltinId | null {
    const ofExpr = this.ofExpr(expr);
    if (ofExpr === null) return null;
    switch (ofExpr.kind) {
      case ResolvedKind.Builtin:
        return ofExpr.value.id;
      case ResolvedKind.Intrinsic:
        if (ofExpr.value.kind === IntrinsicKind.Builtin) return ofExpr.value.value;
        return null;
      case ResolvedKind.DynamicGlobal:
        return null;
    }
  }

  ofSymbol(this: Pinned<ResolvedBuiltins>, symbol: SymbolId): BuiltinPath | null {
    const at = searchBy(this.symbols, x => symbolIdCmp(x[0], symbol));
    const result = at instanceof ThrownUsize ? null : at;
    return result !== null ? this.applyUnlockedList(this.symbols[result][1]) : null;
  }

  isStoredWithModuleExports(this: Pinned<ResolvedBuiltins>, target: ExprId): boolean {
    return this.storesWithModuleExports.includes(target);
  }

  mentionsEvaluator(this: Pinned<ResolvedBuiltins>): boolean {
    return this.mentionsAnyOf(BUILTIN_FLAGS_EVALUATES_TEXT | BUILTIN_FLAGS_RUNS_UNSEEN_CODE);
  }

  /** `f instanceof Function`, `Function.prototype.call` and `typeof eval` evaluate nothing. */
  evaluatorComesOut(this: Pinned<ResolvedBuiltins>): boolean {
    return this.sourceEvaluatorEscapes || this.mentionsAnyOf(BUILTIN_FLAGS_RUNS_UNSEEN_CODE);
  }

  withMayCallUnnamedEvaluator(this: Pinned<ResolvedBuiltins>, hir: Pinned<FileInInArena>): boolean {
    let mayCallUnnamedEvaluator2 = this.mayCallUnnamedEvaluator;
    if (!mayCallUnnamedEvaluator2) {
      mayCallUnnamedEvaluator2 = hir.exprs.some(x => {
        const kind = x.kind;
        return kind.kind === ExprKindTag.String && kind.value === constructor;
      });
    }
    return mayCallUnnamedEvaluator2;
  }

  mentionsAnyOf(this: Pinned<ResolvedBuiltins>, evaluators: BuiltinFlags): boolean {
    const loadsByName = canonicalId(BuiltinId.ModuleRequire);
    const loadsByName2 = canonicalId(BuiltinId.ImportMetaRequire);
    const loadsByName3 = canonicalId(BuiltinId.ProcessGetBuiltinModule);
    const all = this.mentioned;
    let found: boolean = false;
    for (const item of all) {
      const isOfVm = lookupEntry(rootOf(item)).module === RuntimeModule.NodeVm;
      if (isOfVm || (lookupEntry(item).flags & evaluators) !== 0) {
        const canonicalId2 = canonicalId(item);
        if (!(canonicalId2 === loadsByName || canonicalId2 === loadsByName2 || canonicalId2 === loadsByName3)) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  findWhatHoldsWhereMoreIsHandedOn(this: Pinned<ResolvedBuiltins>): WhereMoreIsHandedOn | null {
    const isSet = this.areReceiversExposedAt[0] !== null;
    catchUp();
    if (isSet) {
      const exposedReceivers = this.exposedReceivers;
      return exposedReceivers !== null ? exposedReceivers.value.held : null;
    }
    const isSet2 = this.testsLayNamesAboveAt[0] !== null;
    catchUp();
    if (isSet2) {
      const whereTestsLayNamesAbove = this.whereTestsLayNamesAbove;
      return whereTestsLayNamesAbove !== null ? whereTestsLayNamesAbove.held : null;
    }
    const isSet3 = this.hooksOfInstanceofMayExistAt[0] !== null;
    catchUp();
    if (!isSet3) return null;
    const whereHooksOfInstanceofExist = this.whereHooksOfInstanceofExist;
    return whereHooksOfInstanceofExist !== null ? whereHooksOfInstanceofExist.value : null;
  }

  handsBuiltinsToHooksOfInstanceof(this: Pinned<ResolvedBuiltins>): boolean {
    return this.whereHooksOfInstanceofExist !== null;
  }

  noteThatHooksOfInstanceofMayExist(this: Pinned<ResolvedBuiltins>): void {
    makeOnce(this.hooksOfInstanceofMayExistAt, 0, () => true);
    catchUp();
  }

  namesAskedForThatAreNotListed(this: Pinned<ResolvedBuiltins>): Lasting<[BuiltinId, SemaAtom][]> {
    "use inline";
    const found = this.whereTestsLayNamesAbove;
    if (found !== null) return found.namesAskedFor;
    return [];
  }

  /** Called where one of `importedReplacements` reads `this`. Returns what is replaced, opened and stored then. */
  exposeReceivers(this: Pinned<ResolvedBuiltins>): [Lasting<BuiltinId[]>, Lasting<BuiltinId[]>, boolean] {
    makeOnce(this.areReceiversExposedAt, 0, () => true);
    catchUp();
    const exposed = this.exposedReceivers;
    if (exposed !== null) return [exposed.value.replacedMembers, exposed.value.openedHolders, exposed.value.storesLoaderFunctions];
    return [[], [], false];
  }

  noteThatTestsLayNamesAbove(this: Pinned<ResolvedBuiltins>): [Lasting<BuiltinId[]>, Lasting<BuiltinId[]>, boolean] {
    makeOnce(this.testsLayNamesAboveAt, 0, () => true);
    catchUp();
    const found = this.whereTestsLayNamesAbove;
    if (found !== null) return [found.replacedMembers, found.openedHolders, found.storesLoaderFunctions];
    return [[], [], false];
  }

  getUses(this: Pinned<ResolvedBuiltins>): Pinned<RuntimeUses> {
    "use inline";
    const held = this.findWhatHoldsWhereMoreIsHandedOn();
    if (held !== null) return held.uses;
    return this.uses;
  }

  getLoadsUnknownModules(this: Pinned<ResolvedBuiltins>): boolean {
    "use inline";
    const held = this.findWhatHoldsWhereMoreIsHandedOn();
    if (held !== null) return held.loadsUnknownModules;
    return this.loadsUnknownModules;
  }

  getHandsOnLoaderOfPaths(this: Pinned<ResolvedBuiltins>): boolean {
    "use inline";
    const held = this.findWhatHoldsWhereMoreIsHandedOn();
    if (held !== null) return held.handsOnLoaderOfPaths;
    return this.handsOnLoaderOfPaths;
  }

  passesModuleCache(this: Pinned<ResolvedBuiltins>, place: ExprId): boolean {
    return this.passedModuleCaches.includes(place);
  }
}

export function resolveFile(input: Pinned<ResolveInput>): Pinned<ResolvedBuiltins> {
  return run(input, null, null);
}

export function resolveWithin(
  input: Pinned<ResolveInput>,
  ranges: Lasting<[u32, u32][]>,
  facts: Pinned<FileFacts>,
): Pinned<ResolvedBuiltins> {
  return run(input, ranges, facts);
}

class ThrownArcU32s {
  constructor(readonly error: Lasting<u32[]>) {}
}
