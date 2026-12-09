"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, subarray, u64 } from "dough";
import { collectFromEach, forEachMut, forEachMut2, mapEach } from "../ir/parallel.ts";
import { type PathAlone, findWhyResolverTakesNameForPath } from "../load/contents/load-names.ts";
import type { EntryPoint } from "../load/sources.ts";
import {
  type ImportBinding,
  ImportBindingKind,
  ModuleRequest,
  OfSyntheticExportId,
  type SyntheticExport,
  type SyntheticExportId,
} from "./bindings.ts";
import type { CommonJsExports } from "./commonjs-exports.ts";
import type { ModuleFailure, ModuleFailureId } from "./failures.ts";
import {
  type FileRow,
  type StarNamesLeftOut,
  find,
  moduleGraphFailure,
  moduleGraphFindSiteAnswer,
  moduleGraphFindStoredSite,
  moduleGraphHasRecord,
  moduleGraphHolders,
  moduleGraphIsLeftOut,
  moduleGraphIsPlaceholder,
  moduleGraphKind,
  moduleGraphRecordFiles,
  moduleGraphRequests,
  moduleGraphRow,
  moduleGraphSyntheticExport,
} from "./graph.ts";
import { type MockedModules, type NamedMember, NamedMemberKind } from "./imports.ts";
import { type OrderParts, type SiteKey, SiteKeyKind } from "./order.ts";
import { Spelling } from "./requests.ts";
import type { TextThatSpellsFile } from "./spelled-files.ts";
import { NamedByCopies, isMarked } from "./test-run-evictions.ts";
import { InnerModuleKind, type WrappedModules } from "./wrapped.ts";
import { StepClock } from "../statistics.ts";
import { TestRunPlan } from "../test-runs/index.ts";
import { type Loader, loaderHash } from "../../ast/loader.ts";
import { RuntimeModule, runtimeModuleHash_23299 } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { partsHashOne, u32Cmp, u32Hash } from "../../common/answers.ts";
import { OfModuleRefAndU32 } from "../../common/manuals.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import { HashMap, Keys } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../../sema/atom.ts";
import { type SymbolId, symbolIdCmp } from "../../sema/bind/index.ts";
import type { MemberStores } from "../../sema/bind/static-referent.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type ExprId, type FnId, type ImportEqualsId, type PatId, type StmtId, fnIdCmp, stmtIdCmp } from "../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag, importSiteKindCmp } from "../../sema/import-sites.ts";
import { type FileId, type Files, OfFileId, type OfSym, type Sym, fileIdCmp, symCmp } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import type { ExternalKind } from "../../sema/resolve/code.ts";

export function equalsModuleRef(moduleRef: ModuleRef, moduleRef2: ModuleRef): boolean {
  switch (moduleRef.kind) {
    case ModuleRefKind.File:
      return moduleRef2.kind === ModuleRefKind.File && moduleRef.value === moduleRef2.value;
    case ModuleRefKind.Inner:
      return moduleRef2.kind === ModuleRefKind.Inner && moduleRef.file === moduleRef2.file && moduleRef.callback === moduleRef2.callback;
    case ModuleRefKind.Facade:
      return moduleRef2.kind === ModuleRefKind.Facade && moduleRef.value === moduleRef2.value;
    case ModuleRefKind.Check:
      return moduleRef2.kind === ModuleRefKind.Check && moduleRef.value === moduleRef2.value;
    case ModuleRefKind.Runtime:
      return moduleRef2.kind === ModuleRefKind.Runtime && moduleRef.value === moduleRef2.value;
    case ModuleRefKind.External:
      return (
        moduleRef2.kind === ModuleRefKind.External &&
        moduleRef.importer === moduleRef2.importer &&
        moduleRef.specifier === moduleRef2.specifier &&
        moduleRef.typeAttribute === moduleRef2.typeAttribute
      );
  }
}

function equalsTargetsBelow(targetsBelow: TargetsBelow, targetsBelow2: TargetsBelow): boolean {
  switch (targetsBelow.kind) {
    case TargetsBelowKind.Nothing:
      return targetsBelow2.kind === TargetsBelowKind.Nothing;
    case TargetsBelowKind.One:
      return targetsBelow2.kind === TargetsBelowKind.One && targetsBelow.value === targetsBelow2.value;
    case TargetsBelowKind.Many:
      return targetsBelow2.kind === TargetsBelowKind.Many;
  }
}

function getValueOfLoadJob(loadJob: LoadJob): u32 {
  switch (loadJob.kind) {
    case LoadJobKind.WakeIn:
      return loadJob.value;
    default:
      unreachable();
  }
}

export function getValueOfModuleRef(moduleRef: ModuleRef): u32 {
  switch (moduleRef.kind) {
    case ModuleRefKind.File:
    case ModuleRefKind.Facade:
    case ModuleRefKind.Check:
      return moduleRef.value;
    default:
      unreachable();
  }
}

export function moduleRefEq(self: ModuleRef, other: ModuleRef): boolean {
  return equalsModuleRef(self, other);
}

export function moduleRefHash_40(self: ModuleRef, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ModuleRefKind.File: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ModuleRefKind.Inner: {
      const { file: self0, callback: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case ModuleRefKind.Facade: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ModuleRefKind.Check: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ModuleRefKind.Runtime: {
      const self0 = self.value;
      runtimeModuleHash_23299(self0, state);
      return;
    }
    case ModuleRefKind.External: {
      const { importer: self0, specifier: self1, typeAttribute: self2 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      state.writeIsize(bitOf(self2 !== null));
      if (self2 !== null) loaderHash(self2, state);
      return;
    }
  }
}

export const enum ModuleRefKind {
  File,
  Inner,
  /** The facade of a CommonJS module: the synthetic ES module that wraps it so that `import` can load it. */
  Facade,
  Check,
  Runtime,
  External,
}
export type ModuleRef =
  | { readonly kind: ModuleRefKind.File; readonly value: FileId }
  | { readonly kind: ModuleRefKind.Inner; readonly file: FileId; readonly callback: FnId }
  | { readonly kind: ModuleRefKind.Facade; readonly value: FileId }
  | { readonly kind: ModuleRefKind.Check; readonly value: FileId }
  | { readonly kind: ModuleRefKind.Runtime; readonly value: RuntimeModule }
  | {
      readonly kind: ModuleRefKind.External;
      readonly importer: FileId;
      readonly specifier: SemaAtom;
      readonly typeAttribute: Loader | null;
    };

export class ModuleGraph {
  readonly enumsStoredIntoAt: Inline<Lasting<(Pinned<HashSet<Sym, typeof OfSym>> | null)[]>, 1>;

  get enumsStoredInto(): Pinned<HashSet<Sym, typeof OfSym>> | null {
    return this.enumsStoredIntoAt[0];
  }

  set enumsStoredInto(x: Pinned<HashSet<Sym, typeof OfSym>> | null) {
    this.enumsStoredIntoAt[0] = x;
  }

  constructor(
    readonly rowByFile: Inline<Pinned<Vec<u32 | null>>>,
    readonly rows: Inline<Pinned<Vec<Pinned<FileRow>>>>,
    readonly recordFiles: Inline<Pinned<Vec<FileId>>>,
    readonly leftOutFiles: Inline<Pinned<Vec<FileId>>>,
    readonly placeholderFiles: Inline<Pinned<Vec<FileId>>>,
    readonly leftOutInnerModules: Inline<Pinned<Vec<[FileId, FnId]>>>,
    readonly otherModules: Inline<Pinned<Vec<ModuleRef>>>,
    readonly externalKinds: Inline<Pinned<Vec<[[FileId, SemaAtom], ExternalKind]>>>,
    readonly runsCodeOutOfSight: boolean,
    readonly syntheticExports: Inline<Pinned<Vec<SyntheticExport>>>,
    readonly errors: Inline<Pinned<Vec<Pinned<ModuleFailure>>>>,
    readonly failures: Inline<Pinned<Vec<Pinned<ModuleFailure>>>>,
    readonly loadFailures: Inline<Pinned<Vec<[FileId, ModuleFailureId]>>>,
    readonly filesThatSitesName: Inline<Pinned<Vec<boolean>>>,
    readonly mockedLibraryModules: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly wrapped: WrappedModules,
    readonly commonjsExports: Inline<Pinned<CommonJsExports>>,
    readonly plan: Inline<Pinned<Plan>>,
    readonly memberStores: Inline<Pinned<Vec<Pinned<MemberStores> | null>>>,
    public dataLinkedByNamesAlone: Lasting<FileId[]>,
    readonly formsRequireChecksFirst: Inline<Pinned<Vec<[FileId, FileId]>>>,
    /** The ES modules of the files that are compiled as CommonJS files too. */
    public moduleForms: Lasting<FileId[]>,
    readonly foldersOfDatabases: Inline<Pinned<Vec<FileId>>>,
    readonly starNamesLeftOut: StarNamesLeftOut,
    readonly namesLaidOnObjectPrototype: Inline<Pinned<Vec<Bytes>>>,
    enumsStoredInto: Pinned<HashSet<Sym, typeof OfSym>> | null,
  ) {
    this.enumsStoredIntoAt = [enumsStoredInto];
  }

  shape(module: ModuleRef): Shape {
    switch (module.kind) {
      case ModuleRefKind.File: {
        if (!this.isCodeOfProgram(module)) return Shape.AsToday;
        const file = module.value;
        const fileKind = moduleGraphKind(this, file);
        if (fileKind === ModuleKind.SourceText) return Shape.EsModule;
        if (fileKind === ModuleKind.CommonJs) return this.commonjsExports.shape(module);
        return Shape.AsToday;
      }
      case ModuleRefKind.Inner: {
        if (!this.isCodeOfProgram(module)) return Shape.AsToday;
        const { file, callback } = module;
        const ofCallback = this.wrapped.ofCallback(file, callback);
        if (ofCallback !== null && ofCallback.kind === InnerModuleKind.Esm) return Shape.EsModule;
        if (ofCallback !== null && ofCallback.kind === InnerModuleKind.CommonJs) return this.commonjsExports.shape(module);
        return Shape.AsToday;
      }
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
        return Shape.EsModule;
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return Shape.AsToday;
    }
  }

  isCodeOfProgram(module: ModuleRef): boolean {
    "use inline";
    return this.plan.has(this.plan.order.isCodeOfProgram.all(), module);
  }

  storedSite(file: FileId, call: ExprId): Site | null {
    "use inline";
    const site = moduleGraphFindStoredSite(this, file, { kind: SiteKeyKind.Call, value: call });
    if (site === null) return null;
    return this.finishSite(site);
  }

  /** The module that the function evaluates which the call makes. */
  requestedModule(file: FileId, call: ExprId): Site | null {
    "use inline";
    const site = moduleGraphFindStoredSite(this, file, { kind: SiteKeyKind.Request, value: call });
    if (site === null) return null;
    return this.finishSite(site);
  }

  /** The module around a call that evaluates a module, or that makes a function that does. */
  findReferrer(file: FileId, call: ExprId): ModuleRef | null {
    const keys: SiteKey = { kind: SiteKeyKind.Call, value: call };
    const keys2: SiteKey = { kind: SiteKeyKind.Request, value: call };
    let site: Pinned<StoredSite> | null = null;
    for (const item of [keys, keys2] as const) {
      const storedSite = moduleGraphFindStoredSite(this, file, item);
      if (storedSite !== null) {
        site = storedSite;
        break;
      }
    }
    if (site === null) return null;
    return site.referrer;
  }

  site(file: FileId, call: ExprId): Site | null {
    const site = this.storedSite(file, call);
    if (site !== null) return site;
    const row = file < this.rowByFile.length ? this.rowByFile.room[file] : null;
    if (row === null) return null;
    const sites = this.rows.room[row].sites;
    if (sites.length === 0) return null;
    if (sites.length === 0) return null;
    const first = sites.room[0][0];
    const last = sites.room[sites.length - 1][0];
    const kinds: ImportSiteKind = { kind: ImportSiteKindTag.Require, value: call };
    const kinds2: ImportSiteKind = { kind: ImportSiteKindTag.ImportMetaRequire, value: call };
    const isSite = (given: ImportSiteKind): boolean => {
      const isWithin2 = importSiteKindCmp(first, given) <= 0 && importSiteKindCmp(given, last) <= 0;
      return isWithin2 && !(searchBy(sites.all(), x => importSiteKindCmp(x[0], given)) instanceof ThrownUsize);
    };
    const all: Lasting<ImportSiteKind[]> = [kinds, kinds2];
    return all.some(x => isSite(x)) ? { kind: SiteKind.AsToday } : null;
  }

  importEqualsSite(file: FileId, declaration: ImportEqualsId): Site | null {
    const site = moduleGraphFindStoredSite(this, file, { kind: SiteKeyKind.ImportEquals, value: declaration });
    if (site !== null) return this.finishSite(site);
    const kind: ImportSiteKind = { kind: ImportSiteKindTag.ImportEquals, value: declaration };
    return moduleGraphFindSiteAnswer(this, file, kind) !== null ? { kind: SiteKind.AsToday } : null;
  }

  finishSite(site: Pinned<StoredSite>): Site {
    const showsMark = this.shape(site.target) === Shape.EsModule && this.plan.has(this.plan.isNamespaceSeen.all(), site.target);
    const { target: x, referrer } = site;
    const isChildOfReferrer =
      x.kind === ModuleRefKind.Inner
        ? false
        : referrer.kind === ModuleRefKind.Inner
          ? this.keepsModuleObject({ kind: ModuleRefKind.File, value: referrer.file })
          : this.keepsModuleObject(referrer);
    const target = site.target;
    const holds =
      showsMark ||
      isChildOfReferrer ||
      this.keepsModuleObject(site.target) ||
      (this.plan.isEveryRequireSeen && site.target.kind === ModuleRefKind.File);
    const holds2 = holds || holdsFor(site.target, target => target.kind === ModuleRefKind.File && this.tracksFirstLoad(target.value));
    return { kind: SiteKind.Evaluate, target };
  }

  isSiteReadAsValue(file: FileId, call: ExprId): boolean {
    const isUnreadInEveryShape = find(moduleGraphRow(this, file).unreadSites.all(), call, u32Cmp);
    if (isUnreadInEveryShape === null) return true;
    if (isUnreadInEveryShape) return false;
    const site = moduleGraphFindStoredSite(this, file, { kind: SiteKeyKind.Call, value: call });
    if (site === null) return true;
    if (!this.standsWithoutObject(site.target)) return true;
    const holders = moduleGraphHolders(this, file);
    const result = moduleGraphRow(this, file);
    if (result.holdersByCallAt[0] === null) {
      const turn = beginOnce(addressOfElement(result.holdersByCallAt, 0));
      try {
        if (result.holdersByCallAt[0] === null) {
          result.holdersByCallAt[0] = null;
          const end = holders.length;
          const byCall = pinned(new Vec<u32>());
          byCall.reserve(end);
          for (let item = 0; item < end; item++) byCall.push(item);
          sortByU32(byCall.all(), given => holders[given].call);
          result.holdersByCallAt[0] = byCall;
        }
      } finally {
        endOnce(turn);
      }
    }
    const byCall = result.holdersByCallAt[0]!;
    const first = partitionPoint(byCall.room, 0, byCall.length, given => holders[given].call < call);
    let found: boolean = false;
    for (let i = first; i < byCall.length; i++) {
      const item = holders[byCall.room[i]];
      if (item.call !== call) break;
      if (item.isNeededAsValue) {
        found = true;
        break;
      }
    }
    return found;
  }

  standsWithoutObject(module: ModuleRef): boolean {
    "use inline";
    const shape = this.shape(module);
    if (shape === Shape.EsModule || shape === Shape.Names) return true;
    return false;
  }

  holder(file: FileId, symbol: SymbolId): PlanView | null {
    const holders = moduleGraphHolders(this, file);
    const at = searchBy(holders, x => symbolIdCmp(x.symbol, symbol));
    if (!!(at instanceof ThrownUsize)) return null;
    return !holders[at].isNeededAsValue ? holders[at].view : null;
  }

  /** Sorted. `names.name` with `const names = await import("./module")`, where the name is a variable of the module. */
  membersOfImportCalls(file: FileId): Lasting<ExprId[]> {
    return moduleGraphRow(this, file).membersOfImportCalls.all();
  }

  /** The module of `const { name } = await import("./module")`, where each name is a variable of the module. */
  moduleOfPattern(file: FileId, pattern: PatId): ModuleRef | null {
    return find<PatId, ModuleRef>(moduleGraphRow(this, file).patternsOfImportCalls.all(), pattern, u32Cmp);
  }

  member(file: FileId, access: ExprId): Member | null {
    const row = moduleGraphRow(this, file);
    const moduleRef = find(row.fixedMembers.all(), access, u32Cmp);
    if (moduleRef !== null) {
      const [module, member] = moduleRef;
      if (member.kind === MemberKind.Binding && !this.runsBodyOnce(module)) return null;
      return this.finishFixedMember(module, member);
    }
    const binding = find(row.members.all(), access, u32Cmp);
    if (binding === null) {
      const member = this.commonjsExports.ownMember(file, access);
      if (this.storesWhatVariableHolds(file, access, member)) return { kind: MemberKind.Undefined };
      return member;
    }
    const accessed = find(row.accessed.all(), access, u32Cmp);
    if (accessed === null) return null;
    return this.finishMember(accessed.module, binding, accessed.isImported);
  }

  storesWhatVariableHolds(file: FileId, access: ExprId, member: Member | null): boolean {
    if (!(member !== null && member.kind === MemberKind.Variable)) return false;
    const export_ = member.value;
    const module = this.commonjsExports.moduleOfStoreOfNothing(file, access);
    return module !== null && equalsModuleRef(moduleGraphSyntheticExport(this, export_).module, module) && this.runsBodyOnce(module);
  }

  runsBodyOnce(module: ModuleRef): boolean {
    const beginsOnce =
      module.kind === ModuleRefKind.File
        ? this.cachesEvaluationError(module) && !this.mayBeReevaluated(module.value)
        : module.kind === ModuleRefKind.Inner
          ? true
          : false;
    return beginsOnce && !this.mayBeEvicted(module) && !this.mayBeMocked(module);
  }

  memberNamed(module: ModuleRef, name: SemaAtom): Member | null {
    const namedMember = this.plan.namedMembers.get([module, name]);
    if (namedMember !== null && namedMember.kind === NamedMemberKind.Fixed) {
      const member = namedMember.value;
      return this.finishFixedMember(module, member);
    }
    if (namedMember !== null && namedMember.kind === NamedMemberKind.Binding) {
      const binding = namedMember.value;
      return this.finishMember(module, binding, false);
    }
    const variable = this.variableOf(module, name);
    if (variable === null) return null;
    return this.commonjsExports.requiredMember(module, variable);
  }

  isObjectSeen(module: ModuleRef): boolean {
    switch (this.shape(module)) {
      case Shape.EsModule:
        return this.plan.has(this.plan.isNamespaceSeen.all(), module);
      case Shape.Names:
        return false;
      default:
        return true;
    }
  }

  finishFixedMember(module: ModuleRef, member: Member): Member {
    if (member.kind === MemberKind.Marker && this.isObjectSeen(module)) return { kind: MemberKind.OnObject };
    if (member.kind === MemberKind.Marker) {
      const marker = this.marker(module);
      return marker !== null ? { kind: MemberKind.Marker, value: marker } : { kind: MemberKind.OnObject };
    }
    return member;
  }

  finishMember(accessed: ModuleRef, binding: ImportBinding, isImported: boolean): Member | null {
    const shape = this.shape(accessed);
    let isEsModule: boolean;
    switch (shape) {
      case Shape.EsModule:
        isEsModule = true;
        break;
      case Shape.Names:
      case Shape.Value:
        isEsModule = false;
        break;
      default:
        return null;
    }
    switch (binding.kind) {
      case ImportBindingKind.Variable: {
        const symbol = binding.value;
        if (isEsModule || this.standsWithoutObject(accessed)) return { kind: MemberKind.Binding, value: symbol };
        return { kind: MemberKind.OnObject };
      }
      case ImportBindingKind.Synthetic: {
        if (isEsModule) return null;
        const variable = binding.value;
        return isImported ? this.commonjsExports.importedMember(variable) : this.commonjsExports.requiredMember(accessed, variable);
      }
      default:
        return null;
    }
  }

  variableOf(module: ModuleRef, name: SemaAtom): SyntheticExportId | null {
    return this.plan.variables.get([module, name]);
  }

  erased(file: FileId, statement: StmtId): boolean {
    const erasedStatements = this.plan.erasedStatements;
    return (
      !(searchBy(erasedStatements.all(), x => fileIdCmp(x[0], file) || stmtIdCmp(x[1], statement)) instanceof ThrownUsize) ||
      this.commonjsExports.erased(file, statement) ||
      moduleGraphIsPlaceholder(this, file)
    );
  }

  half(module: ModuleRef): boolean {
    "use inline";
    return this.plan.has(this.plan.order.isHalf.all(), module);
  }

  mayRunBefore(importer: ModuleRef, exporter: ModuleRef): boolean {
    "use inline";
    return this.half(importer) || this.mayRunBeforeOnOneRing(importer, exporter);
  }

  mayRunBeforeOnOneRing(importer: ModuleRef, exporter: ModuleRef): boolean {
    const order = this.plan.order;
    const component = (module: ModuleRef): u32 | null => {
      const numberOf = order.numbers.numberOf(module);
      if (numberOf === null) return null;
      return order.componentOf.room[numberOf];
    };
    return component(importer) === component(exporter) || this.plan.has(order.isRequiredAtAnyTime.all(), importer);
  }

  isLoadedByLoader(module: ModuleRef): boolean {
    "use inline";
    return module.kind === ModuleRefKind.File && this.plan.has(this.plan.order.isLoadedByLoader.all(), module);
  }

  mayBeEvicted(module: ModuleRef): boolean {
    "use inline";
    return module.kind !== ModuleRefKind.Inner && (this.plan.mayEvictEveryModule || isMarked(this.plan.testRun.mayBeEvicted.all(), module));
  }

  isNamedByCopies(module: ModuleRef): boolean {
    return this.plan.namedByCopies.contains(module);
  }

  tracksFirstLoad(file: FileId): boolean {
    return (
      (this.plan.libraryModulesStoredInCache.length !== 0 || this.plan.asksLoaderFunctions) &&
      moduleGraphKind(this, file) === ModuleKind.CommonJs &&
      this.isCodeOfProgram({ kind: ModuleRefKind.File, value: file })
    );
  }

  mayBeReevaluated(file: FileId): boolean {
    const fileKind = moduleGraphKind(this, file);
    return (
      (fileKind === ModuleKind.SourceText || fileKind === ModuleKind.CommonJs) &&
      this.plan.has(this.plan.mayBeReevaluated.all(), { kind: ModuleRefKind.File, value: file })
    );
  }

  mayBeMocked(module: ModuleRef): boolean {
    const plan = this.plan;
    const holds =
      (plan.mayMockEveryModule && !equalsModuleRef(module, { kind: ModuleRefKind.Runtime, value: RuntimeModule.BunTest })) ||
      (module.kind === ModuleRefKind.Runtime
        ? plan.mockedRuntimeModules.all().includes(module.value)
        : plan.has(plan.mayBeMocked.all(), module));
    return holds;
  }

  isNamedByMock(module: ModuleRef): boolean {
    const plan = this.plan;
    if (module.kind === ModuleRefKind.Runtime) {
      const module2 = module.value;
      return plan.runtimeModulesNamedByMocks.all().includes(module2);
    }
    if (module.kind === ModuleRefKind.External)
      return plan.mayMockEveryModule || plan.externalsNamedByMocks.all().some(other => equalsModuleRef(other, module));
    return plan.mayMockEveryModule || plan.has(plan.isNamedByMock.all(), module);
  }

  holdsReplaceableVariable(file: FileId): boolean {
    const replaced = this.plan.replacedVariables;
    const first = partitionPoint(replaced.room, 0, replaced.length, variable => fileIdCmp(variable.file, file) < 0);
    return first < replaced.length && replaced.room[first].file === file;
  }

  isReplaceable(variable: Sym): boolean {
    "use inline";
    const replaced = this.plan.replacedVariables;
    return replaced.length !== 0 && !(searchBy(replaced.all(), x => symCmp(x, variable)) instanceof ThrownUsize);
  }

  cachesEvaluationError(module: ModuleRef): boolean {
    switch (module.kind) {
      case ModuleRefKind.File:
        return this.isCodeOfProgram(module);
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
        return true;
      case ModuleRefKind.Inner: {
        const { file, callback } = module;
        const inner = this.wrapped.ofCallback(file, callback);
        return inner !== null && inner.cachesEvaluationError;
      }
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return false;
    }
  }

  findCommonjsMain(entryPoints: Lasting<EntryPoint[]>): FileId | null {
    "use inline";
    if (entryPoints.length === 1) {
      const entryPoint = entryPoints[0];
      if (moduleGraphKind(this, entryPoint.file) === ModuleKind.CommonJs) return entryPoint.file;
    }
    return null;
  }

  keepsModuleObject(module: ModuleRef): boolean {
    return this.plan.has(this.plan.keepsModuleObject.all(), module);
  }

  reachesModuleObjects(module: ModuleRef): boolean {
    "use inline";
    const plan = this.plan;
    return plan.has(plan.reachesModuleObjects.all(), module);
  }

  ignoresThis(module: ModuleRef, name: SemaAtom): boolean {
    return this.commonjsExports.ignoresThis(module, name);
  }

  isMarkerStored(module: ModuleRef): boolean {
    return this.plan.has(this.plan.isMarkerStored.all(), module);
  }

  marker(module: ModuleRef): boolean | null {
    switch (this.shape(module)) {
      case Shape.EsModule:
        return !this.isMarkerStored(module) || null;
      case Shape.Names:
      case Shape.Value:
        return this.commonjsExports.marker(module);
      default:
        return null;
    }
  }

  facade(module: ModuleRef): ModuleRef | null {
    return this.commonjsExports.facade(module);
  }

  innerModules(file: FileId): Lasting<FnId[]> {
    "use inline";
    if (this.plan.innerCallbacks.length === 0) return [];
    return this.plan.innerCallbacksOf(file);
  }

  requestsOf(module: ModuleRef): Lasting<Pinned<ModuleRequest>[]> {
    const range = this.plan.finalRanges.lookUp(module);
    if (range !== undefined) {
      return subarray(this.plan.finalRequests.room, range[0], range[1]);
    }
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (moduleGraphHasRecord(this, file)) return moduleGraphRequests(this, file);
    }
    if (module.kind === ModuleRefKind.Inner) {
      const { file, callback } = module;
      const innerModules = this.plan.innerModules();
      const position = searchBy(innerModules, x => fileIdCmp(x[0], file) || fnIdCmp(x[1], callback));
      if (!(position instanceof ThrownUsize)) return this.plan.innerRequests.room[position].all();
      return [];
    }
    return [];
  }

  lookAt(module: ModuleRef): void {
    "use inline";
    this.plan.reopen();
    this.commonjsExports.lookAt(module);
  }

  nameSources(module: ModuleRef): Lasting<ModuleRef[]> {
    return this.commonjsExports.withNameSources(module);
  }

  objectSources(module: ModuleRef): Lasting<ModuleRef[]> {
    return this.commonjsExports.withObjectSources(module);
  }

  setKeepsModuleObject(module: ModuleRef): void {
    this.plan.add(plan => plan.keepsModuleObject, module);
    this.lookAt(module);
  }

  setReachesModuleObjects(module: ModuleRef): void {
    this.plan.add(plan => plan.reachesModuleObjects, module);
  }

  setExposesGlobalObject(module: ModuleRef): void {
    this.plan.add(plan => plan.exposesGlobalObject, module);
  }

  setListsNamesOfStatements(): void {
    "use inline";
  }

  setAsksLoaderFunctions(): void {
    this.plan.asksLoaderFunctions = true;
  }

  setClosedWorld(): void {
    "use inline";
  }

  setComputedNamesAskLoaderFunctions(): void {
    "use inline";
  }

  setAnswersForNamesItself(): void {
    this.plan.answersForNamesItself = true;
  }

  findWhyNameIsPathAlone(files: Files, file: FileId, name: ExprId): PathAlone | null {
    "use inline";
    if (this.plan.answersForNamesItself) return null;
    return findWhyResolverTakesNameForPath(filesAnalysis(files, file), files.atoms, name);
  }

  knowsTextsThatSpellFiles(): boolean {
    return this.plan.order.textsThatSpellFiles !== null;
  }

  textsThatSpellFilesIn(file: FileId): Lasting<TextThatSpellsFile[]> {
    const textsThatSpellFiles = this.plan.order.textsThatSpellFiles;
    const texts = textsThatSpellFiles !== null ? textsThatSpellFiles.all() : null;
    const texts2: Lasting<TextThatSpellsFile[]> = texts !== null ? texts : [];
    const start = partitionPoint(texts2, 0, texts2.length, text => fileIdCmp(text.writtenIn, file) < 0);
    const count = partitionPoint(texts2, start, texts2.length, text => text.writtenIn === file);
    return subarray(texts2, start, start + count);
  }

  setIsFoundByName(module: ModuleRef): void {
    this.plan.add(plan => plan.isFoundByName, module);
  }

  setNamespaceIsSeen(module: ModuleRef): void {
    this.plan.add(plan => plan.isNamespaceSeen, module);
  }

  finishPlan(inParallel: (a: usize, b: (a: usize) => void) => void): void {
    if (this.plan.isFinished) return;
    const steps = StepClock.new(Stage.BindModules);
    this.settleHolders();
    steps.end("plan: holders");
    const kinds = pinned(vecOf([ModuleKind.CommonJs, ModuleKind.Data]));
    const error = pinned(mapEach(kinds, inParallel, kind => this.findLinkedFiles(kind)));
    let result: [LinkedFiles, LinkedFiles];
    try {
      if (error.length !== 2) throw new ThrownVecLinkedFiles(error);
      result = [error.room[0], error.room[1]];
    } catch (e) {
      if (!(e instanceof ThrownVecLinkedFiles)) throw e;
      unreachable();
    }
    const [linkedFiles, dataFiles] = result;
    steps.end("plan: linked files");
    const prefixes = pinned(this.collectPrefixes(linkedFiles, inParallel));
    steps.end("plan: prefixes");
    this.plan.finalChecks.become(this.settleChecks(linkedFiles, prefixes.all(), inParallel));
    steps.end("plan: checks");
    const [lhs, lhs2]: [Pinned<Vec<Pinned<ModuleRequest>>>, Pinned<HashMap<ModuleRef, [u32, u32], typeof OfModuleRef>>] =
      this.settleRequests(prefixes, dataFiles, inParallel);
    this.plan.finalRequests.become(lhs);
    this.plan.finalRanges.become(lhs2);
    steps.end("plan: requests");
    this.plan.isEveryRequireSeen =
      this.plan.reachesModuleObjects.all().some(other => other === true) ||
      this.plan.exposesGlobalObject.all().some(other => other === true) ||
      this.plan.mayMockEveryModule ||
      this.plan.mayBeMocked.all().some(other => other === true);
    this.plan.isFinished = true;
  }

  settleHolders(): void {
    const moduleOf = (view: PlanView): ModuleRef => {
      return view.value;
    };
    const all = this.rows.all();
    const needsObject = pinned(new Vec<boolean>());
    for (const part of all) {
      for (const holder of part.holders.all()) needsObject.push(!this.standsWithoutObject(moduleOf(holder.view)));
    }
    const fileRows = this.rows.all();
    const needsObjectAll = needsObject.all();
    let count = 0;
    outer: for (const part of fileRows) {
      for (const holder of part.holders.all()) {
        if (count >= needsObjectAll.length) break outer;
        const i = count++;
        const needsObject = needsObjectAll[i];
        holder.isNeededAsValue ||= needsObject;
      }
    }
  }

  settleChecks(
    linked: LinkedFiles,
    prefixes: Lasting<[FileId, Pinned<Vec<ModuleRef>>][]>,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): Pinned<HashMap<FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, typeof OfFileId>> {
    const hasChecks = (root: FileId): boolean => this.commonjsExports.checkedCopies(root).length !== 0;
    const roots = pinned(new Vec<[u32, Lasting<ModuleRef[]>, Pinned<Vec<[u32, u32]>>]>());
    for (const prefixe of prefixes) {
      const root = prefixe[0];
      if (!hasChecks(root)) continue;
      const [prefixeRoot, prefix] = prefixe;
      roots.push([prefixeRoot, prefix.all(), new Vec<[u32, u32]>()]);
    }
    forEachMut<[FileId, Lasting<ModuleRef[]>, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>]>(roots.all(), inParallel, given => {
      const checks = given.value[2];
      const root = given.value[0];
      const written = this.commonjsExports.checkedCopies(root);
      const isLinked = pinned(vecOf(filled(linked.byImporter.length, false)));
      isLinked.room[root] = true;
      const importers = pinned(vecOf<u32>([root]));
      while (importers.length > 0) {
        const file = importers.pop();
        for (const target of linked.byImporter.room[file].all()) {
          const old = isLinked.room[target];
          isLinked.room[target] = true;
          if (!old) importers.push(target);
        }
      }
      const left = pinned(vecOf(written.slice()));
      left.retain(([, failure]) => {
        return isLinked.room[moduleGraphFailure(this, failure).importer];
      });
      if (!this.isLoadedByLoader({ kind: ModuleRefKind.File, value: root })) {
        const moduleRefs = given.value[1];
        const stored = pinned(HashSet.default2<SyntheticExportId, typeof OfSyntheticExportId>(OfSyntheticExportId));
        for (const module of moduleRefs) {
          if (module.kind === ModuleRefKind.Facade) {
            const facade = module.value;
            stored.extend<Lasting<SyntheticExportId[]>>(this.commonjsExports.copies(facade));
          }
        }
        left.retain(([copy_]) => stored.has(copy_));
      }
      checks.become(left);
    });
    const moduleRefs = roots.all();
    const map = pinned(HashMap.default2<FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, typeof OfFileId>(OfFileId));
    for (const moduleRef of moduleRefs) {
      const checks = moduleRef[2];
      if (checks.length === 0) continue;
      const [k, , v] = moduleRef;
      map.insert(k, v);
    }
    return map;
  }

  checksOf(root: FileId): Lasting<[SyntheticExportId, ModuleFailureId][]> {
    const finish = this.plan.finalChecks.lookUp(root);
    return finish !== undefined ? finish.all() : [];
  }

  findCheckOfCopyThatNothingStores(): [FileId, ModuleRef] | null {
    const iterator: Pinned<
      Keys<FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>>
    > = new Keys<FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>>(
      this.plan.finalChecks.iter<Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>>(),
    );
    const roots = pinned(new Vec<u32>());
    for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) roots.push(next);
    sortPart(roots.room, 0, roots.length, (x, y) => fileIdCmp(x, y));
    roots.retain(given => !this.isLoadedByLoader({ kind: ModuleRefKind.File, value: given }));
    const all = roots.all();
    let found: [u32, ModuleRef] | null = null;
    for (const item of all) {
      const f = (root: FileId): [FileId, ModuleRef] | null => {
        const requestsOf = this.requestsOf({ kind: ModuleRefKind.File, value: root });
        const stored = pinned(HashSet.default2<SyntheticExportId, typeof OfSyntheticExportId>(OfSyntheticExportId));
        for (const module of requestsOf) {
          if (equalsModuleRef(module.target, { kind: ModuleRefKind.Check, value: root })) break;
          const module2 = module.target;
          if (module2.kind === ModuleRefKind.Facade) {
            const facade = module2.value;
            stored.extend<Lasting<SyntheticExportId[]>>(this.commonjsExports.copies(facade));
          }
        }
        const isRead = ([export_, failure]: [SyntheticExportId, ModuleFailureId]): boolean => {
          const written = moduleGraphFailure(this, failure);
          const importer: ModuleRef | null = { kind: ModuleRefKind.File, value: written.importer };
          const owner: ModuleRef | null = moduleGraphSyntheticExport(this, export_).module;
          const moduleRefs: Lasting<(ModuleRef | null)[]> = [importer, written.exporter(), owner];
          const found = moduleRefs.some(item => {
            if (item === null) return false;
            return moduleGraphIsLeftOut(this, item);
          });
          return !found;
        };
        const missing = this.checksOf(root).find(item => !stored.has(item[0]) && isRead(item)) ?? null;
        if (missing === null) return null;
        return [root, moduleGraphSyntheticExport(this, missing[0]).module];
      };
      const fileId = f(item);
      if (fileId !== null) {
        found = fileId;
        break;
      }
    }
    return found;
  }

  findLinkedFile(request: Pinned<ModuleRequest>): FileId | null {
    const requestTarget = request.target;
    if (requestTarget.kind !== ModuleRefKind.File) return null;
    const target = requestTarget.value;
    const isFollowed =
      request.kind === ModuleRequestKind.Import &&
      (this.isCodeOfProgram(request.target) || this.plan.order.makesValuesAtLoad.room[target]) &&
      (!moduleGraphIsLeftOut(this, request.target) || moduleGraphIsPlaceholder(this, target));
    return isFollowed ? target : null;
  }

  findLinkedFiles(kindOfTargets: ModuleKind): LinkedFiles {
    const successors = pinned(new Vec<Pinned<Vec<u32>>>());
    const x = (): Pinned<Vec<u32>> => {
      return new Vec<u32>();
    };
    successors.resizeWith(this.rowByFile.length, x);
    const targets = pinned(new Vec<u32>());
    const imports = pinned(new Vec<[u32, u32]>());
    for (const file of moduleGraphRecordFiles(this)) {
      if (!this.isCodeOfProgram({ kind: ModuleRefKind.File, value: file }) || moduleGraphKind(this, file) !== ModuleKind.SourceText)
        continue;
      for (const target of moduleGraphRequests(this, file)) {
        const target2 = this.findLinkedFile(target);
        if (target2 === null) continue;
        const kind = moduleGraphKind(this, target2);
        if (kind !== ModuleKind.SourceText) {
          if (kind === kindOfTargets) targets.push(target2);
          else continue;
        }
        successors.room[file].push(target2);
        imports.push([target2, file]);
      }
    }
    const isTarget = pinned(vecOf(filled(successors.length, false)));
    for (const target of targets.all()) isTarget.room[target] = true;
    const leadsToTarget = pinned(findFilesThatLeadTo(targets, imports.all(), successors.length));
    for (const imported of successors.all()) imported.retain(given => leadsToTarget.room[given]);
    const onlyEsModules = (imported: Pinned<Vec<FileId>>): Pinned<Vec<FileId>> => {
      const all = imported.all();
      const vec = pinned(new Vec<u32>());
      for (const item of all) {
        if (!!isTarget.room[item]) continue;
        vec.push(item);
      }
      return vec;
    };
    const all = successors.all();
    const esModulesByImporter = pinned(new Vec<Pinned<Vec<u32>>>());
    esModulesByImporter.reserve(all.length);
    for (const item of all) esModulesByImporter.push(onlyEsModules(item));
    const numbers = (imported: Pinned<Vec<FileId>>): Pinned<Vec<u32>> => {
      return mappedList<u32, u32>(imported.all(), item => item);
    };
    const esModulesByImporterAll = esModulesByImporter.all();
    const edges = pinned(new Vec<Pinned<Vec<u32>>>());
    edges.reserve(esModulesByImporterAll.length);
    for (const item of esModulesByImporterAll) edges.push(numbers(item));
    const [ringOf, rings]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
    const ways = pinned(findWays(successors.all(), esModulesByImporter.all(), isTarget.all(), ringOf.all(), rings.all()));
    return new LinkedFiles(/* byImporter */ successors, esModulesByImporter, isTarget, ways);
  }

  findEntriesOfCycles(linked: LinkedFiles): Vec<FileId> {
    const componentOf = this.plan.order.componentOf;
    const sizes = pinned(vecOf<u32>(filled<u32>(componentOf.length, 0)));
    for (const component of componentOf.all()) sizes.room[component] = (sizes.room[component] + 1) >>> 0;
    const isEntered = pinned(vecOf(filled<boolean>(linked.byImporter.length, false)));
    for (const root of this.plan.order.prefixRoots.all()) isEntered.room[root] = true;
    const all = linked.byImporter.all();
    for (let importer = 0; importer < all.length; importer++) {
      const imported = all[importer];
      for (const target of imported.all()) isEntered.room[target] ||= componentOf.room[importer] !== componentOf.room[target];
    }
    const files = moduleGraphRecordFiles(this);
    const vec = pinned(new Vec<u32>());
    for (const file of files) {
      if (!(isEntered.room[file] && sizes.room[componentOf.room[file]] > 1 && linked.byImporter.room[file].length !== 0)) continue;
      vec.push(file);
    }
    return vec.moved();
  }

  facadeDependencies(file: FileId): Vec<FileId> {
    const owners = pinned(new Vec<u32>());
    for (const copy_ of this.commonjsExports.copies(file)) {
      const module = moduleGraphSyntheticExport(this, copy_).module;
      if (module.kind === ModuleRefKind.File) {
        const owner = module.value;
        if (owner !== file && !owners.all().includes(owner) && this.facade({ kind: ModuleRefKind.File, value: owner }) !== null)
          owners.push(owner);
      }
    }
    return owners.moved();
  }

  isEsModuleOfProgram(file: FileId): boolean {
    return this.isCodeOfProgram({ kind: ModuleRefKind.File, value: file }) && moduleGraphKind(this, file) === ModuleKind.SourceText;
  }

  isPrefixRoot(file: FileId): boolean {
    "use inline";
    return !(searchBy(this.plan.order.prefixRoots.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  }

  collectPrefixes(linkedFiles: LinkedFiles, inParallel: (a: usize, b: (a: usize) => void) => void): Vec<[FileId, Pinned<Vec<ModuleRef>>]> {
    const all = moduleGraphRecordFiles(this);
    const roots = pinned(new Vec<u32>());
    for (const item of all) {
      if (!(this.isEsModuleOfProgram(item) && this.isPrefixRoot(item))) continue;
      roots.push(item);
    }
    const isLeftToLoader = (root: FileId): boolean => this.isLoadedByLoader({ kind: ModuleRefKind.File, value: root });
    return this.collectPrefixesOf(roots.all(), linkedFiles, isLeftToLoader, inParallel);
  }

  collectPrefixesOf(
    roots: Lasting<FileId[]>,
    linked: LinkedFiles,
    isWithoutPrefix: (a: FileId) => boolean,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): Vec<[FileId, Pinned<Vec<ModuleRef>>]> {
    const order = this.plan.order;
    const follow = (root: FileId, prefixes: Pinned<Vec<Pinned<Prefix>>>): void => {
      let targets: Pinned<Vec<u32>>;
      let walkedFrom: u32 | null;
      if (isWithoutPrefix(root)) {
        targets = new Vec<u32>();
        walkedFrom = null;
      } else {
        const followChain = linked.followChain(root);
        targets = followChain[0];
        walkedFrom = followChain[1];
      }
      prefixes.push(
        new Prefix(
          root,
          /* isReadByRequire */ !(searchBy(order.requiredPrefixRoots.all(), x => fileIdCmp(x, root)) instanceof ThrownUsize),
          targets.moved(),
          walkedFrom,
        ),
      );
    };
    const prefixes = pinned(collectFromEach(roots, inParallel, follow));
    const all = prefixes.all();
    const walks = pinned(new Vec<[u32, boolean]>());
    for (const item of all) {
      const walk = item.walk();
      if (walk === null) continue;
      walks.push(walk);
    }
    sortPart(walks.room, 0, walks.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return fileIdCmp(x[0], y[0]) || bitOf(x2) - bitOf(x3);
    });
    walks.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    const size = Math.max(divCeil(walks.length, MOST_PARTS), 16);
    const count = Math.trunc((walks.length + size - 1) / size);
    const parts = pinned(new Vec<Lasting<[u32, boolean][]>>());
    parts.reserve(count);
    for (let i = 0; i < count; i++) parts.push(subarray(walks.room, i * size, Math.min(i * size + size, walks.length)));
    const found: Pinned<Vec<Pinned<Vec<Pinned<Vec<FileId>>>>>> = mapEach(parts, inParallel, part => {
      const steps = LoadSteps.default();
      const list = ([start, isReadByRequire]: [FileId, boolean]): Pinned<Vec<FileId>> => {
        return linked.listTargetsBelow(start, isReadByRequire, steps);
      };
      const vec = pinned(new Vec<Pinned<Vec<u32>>>());
      vec.reserve(part.length);
      for (const item of part) vec.push(list(item));
      return vec;
    });
    const foundAll: Lasting<Pinned<Vec<Pinned<Vec<u32>>>>[]> = found.all();
    const vec = pinned(new Vec<Pinned<Vec<u32>>>());
    for (const part of foundAll) {
      for (const item of part.all()) vec.push(item);
    }
    forEachMut2(prefixes.all(), inParallel, prefix => {
      const walk = prefix.walk();
      let x: usize | null;
      if (walk !== null) {
        const result = searchBy(walks.all(), x => {
          const x2 = x[1];
          const walkX = walk[1];
          return fileIdCmp(x[0], walk[0]) || bitOf(x2) - bitOf(walkX);
        });
        x = !(result instanceof ThrownUsize) ? result : null;
      } else {
        x = null;
      }
      const x2 = x;
      if (x2 === null) return;
      const all = prefix.targets.all();
      const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
      for (const value of all) set.insert(value);
      for (const item of vec.room[x2].all()) {
        if (set.has(item)) continue;
        prefix.targets.push(item);
      }
    });
    const toFacades = (prefix: Pinned<Prefix>): [FileId, Pinned<Vec<ModuleRef>>] => {
      const runsInItsTurn = (file: FileId): boolean => !prefix.isReadByRequire && order.isImportedAsEsModule.room[file];
      const all = prefix.targets.all();
      const root = prefix.root;
      const vec = pinned(new Vec<ModuleRef>());
      for (const item of all) {
        if (runsInItsTurn(item)) continue;
        const file: ModuleRef = { kind: ModuleRefKind.File, value: item };
        vec.push(this.facade(file) ?? file);
      }
      return [root, vec];
    };
    const prefixs = prefixes.all();
    const vec2 = pinned(new Vec<[u32, Pinned<Vec<ModuleRef>>]>());
    vec2.reserve(prefixs.length);
    for (const prefix of prefixs) vec2.push(toFacades(prefix));
    return vec2.moved();
  }

  settleRequests(
    prefixes: Pinned<Vec<[FileId, Pinned<Vec<ModuleRef>>]>>,
    dataFiles: LinkedFiles,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): [Pinned<Vec<Pinned<ModuleRequest>>>, Pinned<HashMap<ModuleRef, [u32, u32], typeof OfModuleRef>>] {
    const requests = pinned(new Vec<Pinned<ModuleRequest>>());
    const ranges = pinned(HashMap.default2<ModuleRef, [u32, u32], typeof OfModuleRef>(OfModuleRef));
    const isEsModule = (file: FileId): boolean => this.isEsModuleOfProgram(file);
    const isPrefixRoot = (file: FileId): boolean => this.isPrefixRoot(file);
    const all = prefixes.all();
    let prefixes2 = vecOf(all).all();
    const entries = pinned(this.findEntriesOfCycles(dataFiles));
    const dataPrefixes = pinned(this.collectPrefixesOf(entries.all(), dataFiles, given => false, inParallel));
    const moduleRefs = dataPrefixes.all();
    let dataPrefixes2 = vecOf(moduleRefs).all();
    for (const file of moduleGraphRecordFiles(this)) {
      const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
      if (!isEsModule(file)) continue;
      const start = requests.length;
      if (isPrefixRoot(file)) {
        const left = prefixes2;
        if (left.length > 0) prefixes2 = subarray(left, 1);
        if (left.length === 0) unreachable();
        const prefix = left[0][1];
        for (const item of prefix.all()) requests.push(ModuleRequest.hoistedImport(item));
        if (this.checksOf(file).length !== 0) requests.push(ModuleRequest.hoistedImport({ kind: ModuleRefKind.Check, value: file }));
      }
      const left = dataPrefixes2;
      if (left.length > 0) {
        const entry = left[0][0];
        if (entry === file) {
          dataPrefixes2 = subarray(left, 1);
          const fileIds: [FileId, Pinned<Vec<ModuleRef>>] | null = left[0];
          if (fileIds !== null) {
            const prefix = fileIds[1];
            for (const item of prefix.all()) requests.push(ModuleRequest.hoistedImport(item));
          }
        }
      }
      const written = moduleGraphRequests(this, file);
      const hasFacade = (request: Pinned<ModuleRequest>): boolean =>
        request.kind === ModuleRequestKind.Import && this.facade(request.target) !== null;
      if (requests.length === start && !written.some(x => hasFacade(x))) continue;
      for (const item of written) {
        const written2 = pinned(item.copy());
        const kind = written2.kind;
        const moduleRequest: Pinned<ModuleRequest> =
          kind === ModuleRequestKind.Import
            ? new ModuleRequest(
                this.facade(written2.target) ?? written2.target,
                written2.phase,
                written2.isStarExport,
                written2.isDynamicStarExport,
                written2.kind,
                written2.starPlace,
              )
            : written2.copy();
        requests.push(moduleRequest);
      }
      ranges.insert(module, [start, requests.length]);
    }
    for (const facade of moduleGraphRecordFiles(this)) {
      const file: ModuleRef = { kind: ModuleRefKind.File, value: facade };
      if (this.facade(file) === null) continue;
      const start = requests.length;
      const completesAt = (module: ModuleRef): boolean => !this.half(module);
      requests.push(ModuleRequest.require(file, completesAt(file)));
      for (const owner of this.facadeDependencies(facade).all()) {
        const completes = completesAt({ kind: ModuleRefKind.File, value: owner });
        requests.push(ModuleRequest.require({ kind: ModuleRefKind.Facade, value: owner }, completes));
      }
      ranges.insert({ kind: ModuleRefKind.Facade, value: facade }, [start, requests.length]);
    }
    return [requests, ranges];
  }
}

export const enum Shape {
  EsModule,
  Names,
  Value,
  AsToday,
}

export const enum SiteKind {
  Evaluate,
  AsToday,
}
export type Site = { readonly kind: SiteKind.Evaluate; readonly target: ModuleRef } | { readonly kind: SiteKind.AsToday };

export const enum ViewKind {
  Namespace,
  Exports,
}
export type PlanView =
  { readonly kind: ViewKind.Namespace; readonly value: ModuleRef } | { readonly kind: ViewKind.Exports; readonly value: ModuleRef };

export const enum MemberKind {
  Variable,
  Copy,
  Binding,
  Undefined,
  Marker,
  OnObject,
}
export type Member =
  | { readonly kind: MemberKind.Variable; readonly value: SyntheticExportId }
  | { readonly kind: MemberKind.Copy; readonly value: SyntheticExportId }
  | { readonly kind: MemberKind.Binding; readonly value: Sym }
  | { readonly kind: MemberKind.Undefined }
  | { readonly kind: MemberKind.Marker; readonly value: boolean }
  | { readonly kind: MemberKind.OnObject };

export class StoredSite implements Value {
  unused: u8 = 0;

  constructor(
    readonly referrer: ModuleRef,
    readonly target: ModuleRef,
  ) {}
}

class LinkedFiles implements Value {
  constructor(
    readonly byImporter: Pinned<Vec<Pinned<Vec<FileId>>>>,
    readonly esModulesByImporter: Pinned<Vec<Pinned<Vec<FileId>>>>,
    readonly isTarget: Pinned<Vec<boolean>>,
    readonly ways: Pinned<Vec<Pinned<WayOfFile>>>,
  ) {}

  /** The targets that the chain from `root` leads to in front of the file that has to be walked, and that file. */
  followChain(root: FileId): [Pinned<Vec<FileId>>, FileId | null] {
    const targets = pinned(new Vec<u32>());
    const listed = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
    let file: FileId = this.ways.room[root].firstStop;
    for (;;) {
      const way = this.ways.room[file];
      const targetsBelow = way.targetsBelow;
      switch (targetsBelow.kind) {
        case TargetsBelowKind.Nothing:
          return [targets, null];
        case TargetsBelowKind.One: {
          const target = targetsBelow.value;
          if (listed.insert(target)) targets.push(target);
          return [targets, null];
        }
        case TargetsBelowKind.Many:
          break;
      }
      const next = way.next;
      if (next === null) return [targets, file];
      for (const item of this.byImporter.room[file].all()) {
        if (!this.isTarget.room[item]) continue;
        if (!listed.insert(item)) continue;
        targets.push(item);
      }
      file = this.ways.room[next].firstStop;
    }
  }

  listTargetsBelow(start: FileId, isReadByRequire: boolean, steps: Pinned<LoadSteps>): Vec<FileId> {
    "use inline";
    if (!isReadByRequire || this.ways.room[start].leadsToRing) return this.listTargetsInOrderOfImports(start, steps);
    const targetCount = this.countTargetsBelow(start, steps);
    return this.listTargetsAsRequireMakesThem(start, targetCount, steps);
  }

  countTargetsBelow(start: FileId, steps: Pinned<LoadSteps>): usize {
    steps.begin(this.byImporter.length);
    let count: usize = 0;
    const importers = pinned(vecOf<u32>([start]));
    while (importers.length > 0) {
      const importer = importers.pop();
      for (const imported of this.byImporter.room[importer].all()) {
        const way = this.ways.room[imported];
        if (this.isTarget.room[imported]) {
          const more = bitOf(steps.takeIfUnseen(imported));
          count += more;
        } else {
          const targetsBelow = way.targetsBelow;
          if (targetsBelow.kind === TargetsBelowKind.One) {
            const target = targetsBelow.value;
            const more = bitOf(steps.takeIfUnseen(target));
            count += more;
          } else if (steps.takeIfUnseen(way.branch[0])) {
            importers.push(way.branch[0]);
          }
        }
      }
    }
    return count;
  }

  listTargetsInOrderOfImports(start: FileId, steps: Pinned<LoadSteps>): Vec<FileId> {
    steps.begin(this.byImporter.length);
    const found = pinned(new Vec<u32>());
    steps.takeIfUnseen(start);
    steps.push({ kind: LoadJobKind.LoadRequests }, start);
    for (let item = steps.takeJob(); item !== null; item = steps.takeJob()) {
      const [job, file] = item;
      const reached: Lasting<FileId[]> = job.kind === LoadJobKind.WakeIn ? [file] : this.byImporter.room[file].all();
      for (const file of reached) {
        if (!steps.takeIfUnseen(file)) continue;
        if (this.isTarget.room[file]) {
          found.push(file);
          continue;
        }
        const way = this.ways.room[file];
        const { targetsBelow: x, filesToTarget: files2 } = way;
        let behind: u32;
        let files: u32;
        if (x.kind === TargetsBelowKind.One && files2 !== null) {
          behind = x.value;
          files = files2;
        } else {
          behind = way.branch[0];
          files = way.branch[1];
        }
        if (files === 0) steps.push({ kind: LoadJobKind.LoadRequests }, file);
        else steps.push({ kind: LoadJobKind.WakeIn, value: (files - 1) >>> 0 }, behind);
      }
    }
    return found.moved();
  }

  listTargetsAsRequireMakesThem(root: FileId, targetCount: usize, steps: Pinned<LoadSteps>): Vec<FileId> {
    steps.begin(this.byImporter.length);
    const made = pinned(new Vec<u32>());
    steps.push({ kind: LoadJobKind.LoadRequests }, root);
    steps.setState(root, LoadState.Recorded);
    if (!this.ways.room[root].importsFileTwice) steps.setLoadsOnce(root);
    for (const imported of this.esModulesByImporter.room[root].all()) steps.countRunOfRoot(this.ways.room[imported].endOfRun[0]);
    while (made.length < targetCount) {
      const stepsJob = steps.takeJob();
      if (stepsJob === null) break;
      const [job, file] = stepsJob;
      const state = steps.state(file);
      switch (job.kind) {
        case LoadJobKind.WakeIn:
          steps.setState(file, LoadState.Recorded);
          this.walkStoredModules(root, file, steps, made);
          continue;
        case LoadJobKind.SettleFetch:
          if (state === LoadState.Requested) {
            steps.setState(file, LoadState.Fetched);
            steps.push({ kind: LoadJobKind.MakeRecord }, file);
            continue;
          }
          break;
        case LoadJobKind.MakeRecord:
          if (state === LoadState.Fetched) {
            steps.setState(file, LoadState.Made);
            if (this.isTarget.room[file]) made.push(file);
            steps.push({ kind: LoadJobKind.StoreRecord }, file);
            continue;
          }
          break;
        case LoadJobKind.StoreRecord:
          if (state === LoadState.Made) {
            steps.setState(file, LoadState.Recorded);
            if (!this.isTarget.room[file]) steps.push({ kind: LoadJobKind.LoadRequests }, file);
            continue;
          }
          break;
        case LoadJobKind.LoadRequests:
          if (state === LoadState.Recorded || state === LoadState.Quiet) {
            this.walkStoredModules(root, file, steps, made);
            continue;
          }
          break;
      }
    }
    return made.moved();
  }

  /** Requests `file`, which `importer` is the first to request. */
  request(root: FileId, importer: FileId, file: FileId, steps: Pinned<LoadSteps>): void {
    const way = this.ways.room[file];
    const importerIsCounted = bitOf(this.ways.room[importer].isImported);
    // Nothing but the request of `importer` gets to such a file, so none of the files of its run is hurried on.
    if (!this.isTarget.room[file] && steps.loadsOnce(importer) && way.importsByImported === importerIsCounted) {
      const [end, files] = way.endOfRun;
      const isRunFree = steps.runsOfRoot(end) <= bitOf(importer === root);
      if (files > 0 && isRunFree) {
        steps.setLoadsOnce(end);
        steps.push({ kind: LoadJobKind.WakeIn, value: ((Math.imul(JOBS_OF_LOAD, (files + 1) >>> 0) >>> 0) - 1) >>> 0 }, end);
        return;
      }
      steps.setLoadsOnce(file);
    }
    steps.setState(file, LoadState.Requested);
    steps.push({ kind: LoadJobKind.SettleFetch }, file);
  }

  walkStoredModules(root: FileId, start: FileId, steps: Pinned<LoadSteps>, made: Pinned<Vec<FileId>>): void {
    steps.walk = (steps.walk + 1) >>> 0;
    const walk = steps.walk;
    let isAllRecorded: boolean = true;
    steps.toWalk.push(start);
    while (steps.toWalk.length > 0) {
      const importer = steps.toWalk.pop();
      const ofImporter = steps.ofFiles.room[importer];
      const old = ofImporter.lastWalk;
      ofImporter.lastWalk = walk;
      if (old === walk) continue;
      steps.walked.push(importer);
      if (ofImporter.state === LoadState.Quiet) {
        for (const target of this.esModulesByImporter.room[importer].all()) {
          const ofTarget = steps.ofFiles.room[target];
          if (ofTarget.lastWalk !== walk && ofTarget.state !== LoadState.Settled) steps.toWalk.push(target);
        }
        continue;
      }
      let isQuiet: boolean = true;
      for (const target of this.byImporter.room[importer].all()) {
        const state = steps.state(target);
        switch (state) {
          case LoadState.Unrequested:
            this.request(root, importer, target, steps);
            isQuiet = false;
            break;
          case LoadState.Requested:
            steps.setState(target, LoadState.Fetched);
            steps.push({ kind: LoadJobKind.MakeRecord }, target);
            isQuiet = false;
            break;
          case LoadState.Fetched:
          case LoadState.Made:
            steps.setState(target, LoadState.Recorded);
            if (!this.isTarget.room[target]) {
              steps.push({ kind: LoadJobKind.LoadRequests }, target);
              steps.toWalk.push(target);
            } else if ((state as LoadState) === LoadState.Fetched) {
              made.push(target);
            }
            break;
          case LoadState.Recorded:
          case LoadState.Quiet:
            if (!this.isTarget.room[target]) {
              steps.toWalk.push(target);
              break;
            }
            break;
          default:
            break;
        }
      }
      if (isQuiet) steps.setState(importer, LoadState.Quiet);
      isAllRecorded &&= isQuiet;
    }
    const end = steps.walked.length;
    for (let at = 0; at < end; at++) if (isAllRecorded) steps.setState(steps.walked.room[at], LoadState.Settled);
    steps.walked.length = 0;
  }
}

const enum TargetsBelowKind {
  Nothing,
  One,
  Many,
}
type TargetsBelow =
  | { readonly kind: TargetsBelowKind.Nothing }
  | { readonly kind: TargetsBelowKind.One; readonly value: FileId }
  | { readonly kind: TargetsBelowKind.Many };

function targetsBelowAnd(self: TargetsBelow, other: TargetsBelow): TargetsBelow {
  if (self.kind === TargetsBelowKind.Nothing || other.kind === TargetsBelowKind.Nothing) {
    const it = self.kind === TargetsBelowKind.Nothing ? other : other.kind === TargetsBelowKind.Nothing ? self : unreachable();
    return it;
  }
  if (equalsTargetsBelow(self, other)) return self;
  return { kind: TargetsBelowKind.Many };
}

/** What lies behind a file, so that no root's walk has to pass a chain of files one by one. */
class WayOfFile implements Value {
  constructor(
    public targetsBelow: TargetsBelow,
    /** How many files lie on the shortest way to the one target below, if that is known. */
    public filesToTarget: u32 | null,
    public leadsToRing: boolean,
    public importsFileTwice: boolean,
    public isImported: boolean,
    /** By how many imports of files that are imported themselves. */
    public importsByImported: u32,
    /**
     * The one ES module that the file imports, if the file is on no ring. The file leads to the targets that it imports itself, and then to those
     * that the ES module leads to, in the order in which that one leads to them.
     */
    public next: FileId | null,
    /** The first file behind that chain which leads to other targets, or to the same ones in another order. */
    public firstStop: FileId,
    /** The first file behind it that imports more than one ES module, and how many files lie in front of that. */
    public branch: [FileId, u32],
    /** The last file behind it that only the file in front of it imports, and how many files lie in front of that. */
    public endOfRun: [FileId, u32],
  ) {}

  copy(): WayOfFile {
    return new WayOfFile(
      this.targetsBelow,
      this.filesToTarget,
      this.leadsToRing,
      this.importsFileTwice,
      this.isImported,
      this.importsByImported,
      this.next,
      this.firstStop,
      this.branch,
      this.endOfRun,
    );
  }
}

function findWays(
  byImporter: Lasting<Pinned<Vec<FileId>>[]>,
  esModulesByImporter: Lasting<Pinned<Vec<FileId>>[]>,
  isTarget: Lasting<boolean[]>,
  ringOf: Lasting<u32[]>,
  ringsInOrderOfImports: Lasting<Pinned<Vec<usize>>[]>,
): Vec<Pinned<WayOfFile>> {
  const wayOfUnconnected = (file: u32): Pinned<WayOfFile> =>
    new WayOfFile(
      { kind: TargetsBelowKind.Nothing },
      /* filesToTarget */ null,
      /* leadsToRing */ false,
      /* importsFileTwice */ false,
      /* isImported */ false,
      /* importsByImported */ 0,
      /* next */ null,
      /* firstStop */ file,
      /* branch */ [file, 0],
      /* endOfRun */ [file, 0],
    );
  const end = byImporter.length;
  const ways = pinned(new Vec<Pinned<WayOfFile>>());
  ways.reserve(end);
  for (let i = 0; i < end; i++) ways.push(wayOfUnconnected(i));
  for (const part of esModulesByImporter) {
    for (const imported of part.all()) ways.room[imported].isImported = true;
  }
  for (let importer = 0; importer < byImporter.length; importer++) {
    const imported = byImporter[importer];
    if (ways.room[importer].isImported) {
      for (const file of imported.all()) ways.room[file].importsByImported = (ways.room[file].importsByImported + 1) >>> 0;
    }
  }
  const targetsOf2 = (file: FileId): Lasting<FileId[]> => {
    const all = byImporter[file].all();
    const vec: Pinned<Vec<FileId>> = new Vec<u32>();
    for (const item of all) {
      if (!isTarget[item]) continue;
      vec.push(item);
    }
    return vec.all();
  };
  for (const ring of ringsInOrderOfImports) {
    const isRing = ring.length > 1;
    const imported = (): Lasting<FileId[]> => {
      const all = ring.all();
      const vec: Pinned<Vec<FileId>> = new Vec<u32>();
      for (const part of all) {
        for (const item of byImporter[part].all()) vec.push(item);
      }
      return vec.all();
    };
    const left = imported();
    let sum: TargetsBelow = { kind: TargetsBelowKind.Nothing };
    for (const item of left) {
      sum = targetsBelowAnd(sum, isTarget[item] ? { kind: TargetsBelowKind.One, value: item } : ways.room[item].targetsBelow);
    }
    let leadsToRing = isRing;
    if (!leadsToRing) {
      const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(imported());
      let found: boolean = false;
      for (;;) {
        const left = ref.value;
        if (left.length === 0) break;
        ref.value = subarray(left, 1);
        const item = left[0];
        if (ways.room[item].leadsToRing) {
          found = true;
          break;
        }
      }
      leadsToRing = found;
    }
    for (const file of ring.all()) {
      const distinct = pinned(byImporter[file].clone());
      sortPart(distinct.room, 0, distinct.length, (x, y) => fileIdCmp(x, y));
      distinct.dedup((x, y) => x === y);
      const way = ways.room[file];
      way.targetsBelow = sum;
      way.leadsToRing = leadsToRing;
      way.importsFileTwice = distinct.length !== byImporter[file].length;
    }
    const file = ring.room[0];
    const x = file >>> 0;
    const importsItself = esModulesByImporter[file].all().includes(x);
    if (isRing || importsItself || byImporter[file].length === 0) continue;
    if (sum.kind === TargetsBelowKind.One) {
      const filesBehind = (imported: FileId): u32 | null => {
        if (isTarget[imported]) return 0;
        return ways.room[imported].filesToTarget;
      };
      const left = imported();
      const vec = pinned(new Vec<u32>());
      const found = left.every(item => {
        const behind = filesBehind(item);
        if (behind !== null) vec.push(behind);
        return behind !== null;
      });
      const behind = found ? vec : null;
      let x: u32 | null;
      if (behind !== null) {
        const f = (it: Pinned<Vec<u32>>): u32 | null => {
          const all = it.all();
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            if (top === null || orderOf(item, top) < 0) {
              best = item;
              top = item;
            }
          }
          if (best === null) return null;
          return (best + 1) >>> 0;
        };
        x = f(behind);
      } else {
        x = null;
      }
      ways.room[file].filesToTarget = x;
    }
    const item = esModulesByImporter[file];
    if (item.length !== 1) continue;
    const next = item.room[0];
    const wayOfNext = pinned(ways.room[next].copy());
    if (byImporter[file].length === 1) {
      ways.room[file].branch = [wayOfNext.branch[0], (wayOfNext.branch[1] + 1) >>> 0];
      const isNextOnRing = ringsInOrderOfImports[ringOf[next]].length > 1;
      if (wayOfNext.importsByImported === 1 && !isNextOnRing) {
        const [end, files] = wayOfNext.endOfRun;
        ways.room[file].endOfRun = [end, (files + 1) >>> 0];
      }
    }
    if (!ways.room[file].importsFileTwice) {
      ways.room[file].next = next;
      const stop = wayOfNext.firstStop;
      const own = targetsOf2(file >>> 0);
      let leadsToTheSame = !(own.length > 0);
      if (!leadsToTheSame) {
        leadsToTheSame = ways.room[stop].next !== null;
        if (leadsToTheSame) {
          const left2 = targetsOf2(stop);
          const count = own.length;
          leadsToTheSame = count === left2.length && allFrom(0, count, i => own[i] === left2[i]);
        }
      }
      if (leadsToTheSame) ways.room[file].firstStop = stop;
    }
  }
  return ways.moved();
}

class Prefix implements Value {
  constructor(
    readonly root: FileId,
    readonly isReadByRequire: boolean,
    readonly targets: Inline<Pinned<Vec<FileId>>>,
    /** The file whose walk finds the other targets. */
    readonly walkedFrom: FileId | null,
  ) {}

  walk(this: Pinned<Prefix>): [FileId, boolean] | null {
    "use inline";
    const walkedFrom = this.walkedFrom;
    if (walkedFrom === null) return null;
    return [walkedFrom, this.isReadByRequire];
  }
}

const enum LoadState {
  Unrequested,
  Requested,
  Fetched,
  Made,
  Recorded,
  Quiet,
  Settled,
}

const enum LoadJobKind {
  SettleFetch,
  MakeRecord,
  StoreRecord,
  LoadRequests,
  WakeIn,
}
type LoadJob =
  | { readonly kind: LoadJobKind.SettleFetch }
  | { readonly kind: LoadJobKind.MakeRecord }
  | { readonly kind: LoadJobKind.StoreRecord }
  | { readonly kind: LoadJobKind.LoadRequests }
  | { readonly kind: LoadJobKind.WakeIn; readonly value: u32 };

class StepsOfFile implements Value {
  constructor(
    public rootOfState: u32,
    public state: LoadState,
    public lastWalk: u32,
    public rootThatLoadsItOnce: u32,
    public rootOfRuns: u32,
    public runsOfRoot: u32,
  ) {}

  copy(): StepsOfFile {
    return new StepsOfFile(this.rootOfState, this.state, this.lastWalk, this.rootThatLoadsItOnce, this.rootOfRuns, this.runsOfRoot);
  }
}

class LoadSteps implements Value {
  constructor(
    public rootNumber: u32,
    public walk: u32,
    readonly ofFiles: Inline<Pinned<Vec<Pinned<StepsOfFile>>>>,
    readonly jobs: Inline<Pinned<Vec<[LoadJob, FileId]>>>,
    public nextJob: usize,
    public jobsAwake: usize,
    readonly toWalk: Inline<Pinned<Vec<FileId>>>,
    readonly walked: Inline<Pinned<Vec<FileId>>>,
  ) {}

  static default(): Pinned<LoadSteps> {
    "use inline";
    return new LoadSteps(
      /* rootNumber */ 0,
      /* walk */ 0,
      /* ofFiles */ new Vec<Pinned<StepsOfFile>>(),
      /* jobs */ new Vec<[LoadJob, u32]>(),
      /* nextJob */ 0,
      /* jobsAwake */ 0,
      /* toWalk */ new Vec<u32>(),
      /* walked */ new Vec<u32>(),
    );
  }

  begin(this: Pinned<LoadSteps>, fileCount: usize): void {
    this.rootNumber = (this.rootNumber + 1) >>> 0;
    const untouched = pinned(
      new StepsOfFile(
        /* rootOfState */ 0,
        LoadState.Unrequested,
        /* lastWalk */ 0,
        /* rootThatLoadsItOnce */ 0,
        /* rootOfRuns */ 0,
        /* runsOfRoot */ 0,
      ),
    );
    const each = pinned(untouched.copy());
    this.ofFiles.resizeWith(fileCount, () => each.copy());
    this.jobs.length = 0;
    this.nextJob = 0;
    this.jobsAwake = 0;
  }

  push(this: Pinned<LoadSteps>, job: LoadJob, file: FileId): void {
    "use inline";
    if (job.kind !== LoadJobKind.WakeIn) this.jobsAwake++;
    this.jobs.push([job, file]);
  }

  /** The next job, or the next file that wakes. */
  takeJob(this: Pinned<LoadSteps>): [LoadJob, FileId] | null {
    if (this.jobsAwake === 0) this.sleepUntilOneWakes();
    for (;;) {
      const at = this.nextJob;
      if (at >= this.jobs.length) return null;
      const [job, file] = this.jobs.room[at];
      this.nextJob++;
      if (job.kind === LoadJobKind.WakeIn && job.value === 0) return [job, file];
      if (job.kind === LoadJobKind.WakeIn) {
        const rounds = job.value;
        this.jobs.push([{ kind: LoadJobKind.WakeIn, value: (rounds - 1) >>> 0 }, file]);
      } else {
        this.jobsAwake--;
        return [job, file];
      }
    }
  }

  sleepUntilOneWakes(this: Pinned<LoadSteps>): void {
    let rounds: u32 = 0xffffffff;
    const from = this.nextJob;
    for (let i = from; i < this.jobs.length; i++) {
      const job = this.jobs.room[i][0];
      if (job.kind === LoadJobKind.WakeIn) {
        const left = job.value;
        rounds = Math.min(rounds, left);
      }
    }
    const fromNextJob = this.nextJob;
    for (let i = fromNextJob; i < this.jobs.length; i++) {
      const job = this.jobs.room[i];
      if (this.jobs.room[i][0].kind === LoadJobKind.WakeIn) {
        this.jobs.room[i] = [
          { kind: LoadJobKind.WakeIn, value: (getValueOfLoadJob(this.jobs.room[i][0]) - rounds) >>> 0 },
          this.jobs.room[i][1],
        ];
      }
    }
  }

  loadsOnce(this: Pinned<LoadSteps>, file: FileId): boolean {
    return this.ofFiles.room[file].rootThatLoadsItOnce === this.rootNumber;
  }

  setLoadsOnce(this: Pinned<LoadSteps>, file: FileId): void {
    this.ofFiles.room[file].rootThatLoadsItOnce = this.rootNumber;
  }

  countRunOfRoot(this: Pinned<LoadSteps>, end: FileId): void {
    "use inline";
    const ofFile = this.ofFiles.room[end];
    const old = ofFile.rootOfRuns;
    ofFile.rootOfRuns = this.rootNumber;
    if (old !== this.rootNumber) ofFile.runsOfRoot = 0;
    ofFile.runsOfRoot = (ofFile.runsOfRoot + 1) >>> 0;
  }

  runsOfRoot(this: Pinned<LoadSteps>, end: FileId): u32 {
    "use inline";
    const ofFile = this.ofFiles.room[end];
    if (ofFile.rootOfRuns === this.rootNumber) return ofFile.runsOfRoot;
    return 0;
  }

  state(this: Pinned<LoadSteps>, file: FileId): LoadState {
    "use inline";
    const ofFile = this.ofFiles.room[file];
    if (ofFile.rootOfState === this.rootNumber) return ofFile.state;
    return LoadState.Unrequested;
  }

  setState(this: Pinned<LoadSteps>, file: FileId, state: LoadState): void {
    "use inline";
    const ofFile = this.ofFiles.room[file];
    ofFile.rootOfState = this.rootNumber;
    ofFile.state = state;
  }

  takeIfUnseen(this: Pinned<LoadSteps>, file: FileId): boolean {
    const isUnseen = this.state(file) === LoadState.Unrequested;
    this.setState(file, LoadState.Requested);
    return isUnseen;
  }
}

const JOBS_OF_LOAD: u32 = 4;

function findFilesThatLeadTo(targets: Pinned<Vec<FileId>>, imports: Lasting<[FileId, FileId][]>, fileCount: usize): Vec<boolean> {
  const leadsThere = pinned(vecOf(filled(fileCount, false)));
  if (targets.length === 0) return leadsThere.moved();
  const bounds = pinned(vecOf<u32>(filled<u32>(fileCount + 1, 0)));
  for (const [imported] of imports) bounds.room[imported] = (bounds.room[imported] + 1) >>> 0;
  let end: u32 = 0;
  const all = bounds.all();
  for (let i = 0; i < all.length; i++) {
    end = (end + all[i]) >>> 0;
    all[i] = end;
  }
  const importers = pinned(vecOf<u32>(filled<u32>(imports.length, 0)));
  for (const [imported, importer] of imports) {
    bounds.room[imported] = (bounds.room[imported] - 1) >>> 0;
    importers.room[bounds.room[imported]] = importer;
  }
  while (targets.length > 0) {
    const file = targets.pop();
    const old = leadsThere.room[file];
    leadsThere.room[file] = true;
    if (old) continue;
    const first = bounds.room[file];
    const end = bounds.room[file + 1];
    targets.add(subarray(importers.room, first, end));
  }
  return leadsThere.moved();
}

export class Plan implements Value {
  constructor(
    readonly order: Inline<Pinned<OrderParts>>,
    readonly innerCallbacks: Inline<Pinned<Vec<FnId>>>,
    readonly keepsModuleObject: Inline<Pinned<Vec<boolean>>>,
    readonly reachesModuleObjects: Inline<Pinned<Vec<boolean>>>,
    readonly exposesGlobalObject: Inline<Pinned<Vec<boolean>>>,
    readonly isFoundByName: Inline<Pinned<Vec<boolean>>>,
    public isEveryRequireSeen: boolean,
    readonly isNamespaceSeen: Inline<Pinned<Vec<boolean>>>,
    readonly isMarkerStored: Inline<Pinned<Vec<boolean>>>,
    readonly isImportedAsNamespace: Inline<Pinned<Vec<boolean>>>,
    readonly externalsImportedAsNamespace: Inline<Pinned<Vec<ModuleRef>>>,
    readonly externalsNamedByMocks: Inline<Pinned<Vec<ModuleRef>>>,
    readonly mayBeMocked: Inline<Pinned<Vec<boolean>>>,
    readonly isNamedByMock: Inline<Pinned<Vec<boolean>>>,
    /** The files whose mocks all have known names, with the names. */
    readonly namesOfMocks: Inline<Pinned<HashMap<FileId, Pinned<Vec<SemaAtom>>, typeof OfFileId>>>,
    readonly spiedNames: Inline<Pinned<HashSet<SemaAtom, typeof OfU32>>>,
    readonly runtimeModulesNamedByMocks: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly namesWithoutCodeThatMocksGive: Inline<Pinned<Vec<SemaAtom>>>,
    readonly mockedRuntimeModules: Inline<Pinned<Vec<RuntimeModule>>>,
    public mayMockEveryModule: boolean,
    readonly exposedRuntimeModules: Inline<Pinned<Vec<RuntimeModule>>>,
    public runsTests: boolean,
    readonly isImportedWithoutExtension: Inline<Pinned<Vec<boolean>>>,
    readonly isImportedWithOtherExtension: Inline<Pinned<Vec<boolean>>>,
    readonly isImportedAsDirectory: Inline<Pinned<Vec<boolean>>>,
    public mayEvictEveryModule: boolean,
    public namedByCopies: NamedByCopies,
    readonly libraryModulesStoredInCache: Inline<Pinned<Vec<RuntimeModule>>>,
    public asksLoaderFunctions: boolean,
    public answersForNamesItself: boolean,
    readonly mayBeReevaluated: Inline<Pinned<Vec<boolean>>>,
    readonly hasEsModuleThatRunsAgain: Inline<Pinned<Vec<boolean>>>,
    readonly replacedVariables: Inline<Pinned<Vec<Sym>>>,
    readonly erasedStatements: Inline<Pinned<Vec<[FileId, StmtId]>>>,
    readonly namedMembers: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], NamedMember<ImportBinding>, typeof OfModuleRefAndU32>>>,
    readonly variables: Inline<Pinned<HashMap<[ModuleRef, SemaAtom], SyntheticExportId, typeof OfModuleRefAndU32>>>,
    readonly innerRequests: Inline<Pinned<Vec<Pinned<Vec<Pinned<ModuleRequest>>>>>>,
    readonly finalRequests: Inline<Pinned<Vec<Pinned<ModuleRequest>>>>,
    readonly finalRanges: Inline<Pinned<HashMap<ModuleRef, [u32, u32], typeof OfModuleRef>>>,
    readonly finalChecks: Inline<Pinned<HashMap<FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>, typeof OfFileId>>>,
    public isFinished: boolean,
    readonly testRun: Inline<Pinned<TestRunPlan>>,
  ) {}

  moved(): Plan {
    return new Plan(
      this.order.moved(),
      this.innerCallbacks.moved(),
      this.keepsModuleObject.moved(),
      this.reachesModuleObjects.moved(),
      this.exposesGlobalObject.moved(),
      this.isFoundByName.moved(),
      this.isEveryRequireSeen,
      this.isNamespaceSeen.moved(),
      this.isMarkerStored.moved(),
      this.isImportedAsNamespace.moved(),
      this.externalsImportedAsNamespace.moved(),
      this.externalsNamedByMocks.moved(),
      this.mayBeMocked.moved(),
      this.isNamedByMock.moved(),
      this.namesOfMocks.moved(),
      this.spiedNames.moved(),
      this.runtimeModulesNamedByMocks.moved(),
      this.namesWithoutCodeThatMocksGive.moved(),
      this.mockedRuntimeModules.moved(),
      this.mayMockEveryModule,
      this.exposedRuntimeModules.moved(),
      this.runsTests,
      this.isImportedWithoutExtension.moved(),
      this.isImportedWithOtherExtension.moved(),
      this.isImportedAsDirectory.moved(),
      this.mayEvictEveryModule,
      this.namedByCopies,
      this.libraryModulesStoredInCache.moved(),
      this.asksLoaderFunctions,
      this.answersForNamesItself,
      this.mayBeReevaluated.moved(),
      this.hasEsModuleThatRunsAgain.moved(),
      this.replacedVariables.moved(),
      this.erasedStatements.moved(),
      this.namedMembers.moved(),
      this.variables.moved(),
      this.innerRequests.moved(),
      this.finalRequests.moved(),
      this.finalRanges.moved(),
      this.finalChecks.moved(),
      this.isFinished,
      this.testRun.moved(),
    );
  }

  static new(order: Pinned<OrderParts>, erasedStatements: Pinned<Vec<[FileId, StmtId]>>): Pinned<Plan> {
    sortPart(erasedStatements.room, 0, erasedStatements.length, (x, y) => fileIdCmp(x[0], y[0]) || stmtIdCmp(x[1], y[1]));
    const all = order.numbers.getInnerModules();
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    const keepsModuleObject = pinned(vecOf(filled(order.numbers.len(), false)));
    const reachesModuleObjects = pinned(vecOf(filled(order.numbers.len(), false)));
    const exposesGlobalObject = pinned(vecOf(filled(order.numbers.len(), false)));
    const isFoundByName = pinned(vecOf(filled(order.numbers.len(), false)));
    const isNamespaceSeen = pinned(vecOf(filled(order.numbers.len(), false)));
    const isMarkerStored = pinned(vecOf(filled(order.numbers.len(), false)));
    const isImportedAsNamespace = pinned(vecOf(filled(order.numbers.len(), false)));
    const mayBeMocked = pinned(vecOf(filled(order.numbers.len(), false)));
    const isNamedByMock = pinned(vecOf(filled(order.numbers.len(), false)));
    const isImportedWithoutExtension = pinned(vecOf(filled(order.numbers.len(), false)));
    const isImportedWithOtherExtension = pinned(vecOf(filled(order.numbers.len(), false)));
    const isImportedAsDirectory = pinned(vecOf(filled(order.numbers.len(), false)));
    const namedByCopies = NamedByCopies.default();
    const mayBeReevaluated = pinned(vecOf(filled(order.numbers.len(), false)));
    const hasEsModuleThatRunsAgain = pinned(vecOf(filled(order.numbers.len(), false)));
    const testRun = TestRunPlan.default();
    return new Plan(
      order.moved(),
      /* innerCallbacks */ vec.moved(),
      keepsModuleObject.moved(),
      reachesModuleObjects.moved(),
      exposesGlobalObject.moved(),
      isFoundByName.moved(),
      /* isEveryRequireSeen */ false,
      isNamespaceSeen.moved(),
      isMarkerStored.moved(),
      isImportedAsNamespace.moved(),
      /* externalsImportedAsNamespace */ new Vec<ModuleRef>(),
      /* externalsNamedByMocks */ new Vec<ModuleRef>(),
      mayBeMocked.moved(),
      isNamedByMock.moved(),
      /* namesOfMocks */ HashMap.default2(OfFileId),
      /* spiedNames */ HashSet.default2(OfU32),
      new Vec<RuntimeModule>(),
      /* namesWithoutCodeThatMocksGive */ new Vec<u32>(),
      new Vec<RuntimeModule>(),
      /* mayMockEveryModule */ false,
      new Vec<RuntimeModule>(),
      /* runsTests */ false,
      isImportedWithoutExtension.moved(),
      isImportedWithOtherExtension.moved(),
      isImportedAsDirectory.moved(),
      /* mayEvictEveryModule */ false,
      namedByCopies,
      /* libraryModulesStoredInCache */ new Vec<RuntimeModule>(),
      /* asksLoaderFunctions */ false,
      /* answersForNamesItself */ false,
      mayBeReevaluated.moved(),
      hasEsModuleThatRunsAgain.moved(),
      /* replacedVariables */ new Vec<Sym>(),
      erasedStatements.moved(),
      /* namedMembers */ HashMap.default2(OfModuleRefAndU32),
      /* variables */ HashMap.default2(OfModuleRefAndU32),
      /* innerRequests */ new Vec<Pinned<Vec<Pinned<ModuleRequest>>>>(),
      /* finalRequests */ new Vec<Pinned<ModuleRequest>>(),
      /* finalRanges */ HashMap.default2(OfModuleRef),
      /* finalChecks */ HashMap.default2(OfFileId),
      /* isFinished */ false,
      testRun.moved(),
    );
  }

  reopen(this: Pinned<Plan>): void {
    this.isFinished = false;
  }

  has(this: Pinned<Plan>, set: Lasting<boolean[]>, module: ModuleRef): boolean {
    "use inline";
    const number = this.order.numbers.numberOf(module);
    return number !== null && set[number];
  }

  add(this: Pinned<Plan>, set: (a: Pinned<Plan>) => Pinned<Vec<boolean>>, module: ModuleRef): void {
    "use inline";
    const number = this.order.numbers.numberOf(module);
    if (number !== null) set(this).room[number] = true;
  }

  setMarkerIsStored(this: Pinned<Plan>, module: ModuleRef): void {
    "use inline";
    this.add(plan => plan.isMarkerStored, module);
  }

  setIsImportedAsNamespace(this: Pinned<Plan>, module: ModuleRef): void {
    this.add(plan => plan.isImportedAsNamespace, module);
    if (module.kind === ModuleRefKind.External) this.externalsImportedAsNamespace.push(module);
  }

  setMayBeMocked(this: Pinned<Plan>, module: ModuleRef): void {
    if (module.kind === ModuleRefKind.Runtime) {
      const module2 = module.value;
      this.mockedRuntimeModules.push(module2);
      return;
    }
    this.add(plan => plan.mayBeMocked, module);
  }

  setIsNamedByMock(this: Pinned<Plan>, module: ModuleRef): void {
    if (module.kind === ModuleRefKind.Runtime) {
      const module2 = module.value;
      if (!this.runtimeModulesNamedByMocks.all().includes(module2)) {
        this.runtimeModulesNamedByMocks.push(module2);
        return;
      }
      return;
    }
    if (module.kind === ModuleRefKind.External) {
      this.externalsNamedByMocks.push(module);
      return;
    }
    this.add(plan => plan.isNamedByMock, module);
  }

  setAbsentModules(this: Pinned<Plan>, modules: Pinned<Vec<ModuleRef>>): void {
    "use inline";
  }

  setTestFilesThatAskLoader(this: Pinned<Plan>, files: Pinned<Vec<FileId>>): void {
    "use inline";
  }

  setNamesOfMocks(this: Pinned<Plan>, mocked: Pinned<MockedModules>): void {
    "use inline";
    this.namesOfMocks.become(mocked.names.clone_2());
    this.spiedNames.become(mocked.spiedNames.clone());
  }

  exposeRuntimeModule(this: Pinned<Plan>, module: RuntimeModule): void {
    "use inline";
    if (!this.exposedRuntimeModules.all().includes(module)) this.exposedRuntimeModules.push(module);
  }

  exposeAllRuntimeModules(this: Pinned<Plan>): void {
    "use inline";
  }

  setRunsTests(this: Pinned<Plan>): void {
    this.runsTests = true;
  }

  setIsImportedByAlias(this: Pinned<Plan>, module: ModuleRef, spelling: Spelling): void {
    switch (spelling) {
      case Spelling.WithoutExtension:
        this.add(plan => plan.isImportedWithoutExtension, module);
        return;
      case Spelling.WithOtherExtension:
        this.add(plan => plan.isImportedWithOtherExtension, module);
        return;
      default:
        this.add(plan => plan.isImportedAsDirectory, module);
        return;
    }
  }

  setMayBeReevaluated(this: Pinned<Plan>, module: ModuleRef, isEsModule: boolean): void {
    this.add(plan => plan.mayBeReevaluated, module);
    if (isEsModule) {
      const number = this.order.numbers.numberOf(module);
      if (number !== null) {
        const component = this.order.componentOf.room[number];
        this.hasEsModuleThatRunsAgain.room[component] = true;
      }
    }
  }

  setEveryModuleMayBeEvicted(this: Pinned<Plan>): void {
    this.mayEvictEveryModule = true;
  }

  setReachesEntriesOfCache(this: Pinned<Plan>, reaches: boolean): void {
    "use inline";
  }

  setLibraryModulesStoredInCache(this: Pinned<Plan>, modules: Lasting<RuntimeModule[]>): void {
    "use inline";
    this.libraryModulesStoredInCache.become(vecOf(modules.slice()));
  }

  setEveryModuleMayBeMocked(this: Pinned<Plan>): void {
    this.mayMockEveryModule = true;
  }

  setOriginalsBesideMocksMayRun(this: Pinned<Plan>, runsAsOriginal: Pinned<Vec<boolean>>): void {
    "use inline";
  }

  setFilesWithLateStars(this: Pinned<Plan>, files: Pinned<Vec<FileId>>): void {
    "use inline";
  }

  setNamesWithoutCodeThatMocksGive(this: Pinned<Plan>, names: Pinned<Vec<SemaAtom>>): void {
    "use inline";
    for (const name of names.all()) {
      if (!this.namesWithoutCodeThatMocksGive.all().includes(name)) this.namesWithoutCodeThatMocksGive.push(name);
    }
  }

  setReplacedVariables(this: Pinned<Plan>, variables: Pinned<Vec<Sym>>): void {
    sortPart(variables.room, 0, variables.length, (x, y) => symCmp(x, y));
    variables.dedup((x, y) => x.equals(y));
    this.replacedVariables.become(variables);
  }

  setMakersOfImportedRequires(this: Pinned<Plan>, makers: Pinned<Vec<FileId>>): void {
    "use inline";
    sortPart(makers.room, 0, makers.length, (x, y) => fileIdCmp(x, y));
    makers.dedup((x, y) => x === y);
  }

  innerModules(this: Pinned<Plan>): Lasting<[FileId, FnId][]> {
    return this.order.numbers.getInnerModules();
  }

  innerModulesOf(this: Pinned<Plan>, file: FileId): [usize, usize] {
    const innerModules = this.order.numbers.getInnerModules();
    const start = partitionPoint(innerModules, 0, innerModules.length, inner => fileIdCmp(inner[0], file) < 0);
    const end = partitionPoint(innerModules, 0, innerModules.length, inner => fileIdCmp(inner[0], file) <= 0);
    return [start, end];
  }

  innerCallbacksOf(this: Pinned<Plan>, file: FileId): Lasting<FnId[]> {
    "use inline";
    const innerModulesOf = this.innerModulesOf(file);
    return subarray(this.innerCallbacks.room, innerModulesOf[0], innerModulesOf[1]);
  }
}

const MOST_PARTS: usize = 64;

class ThrownVecLinkedFiles {
  constructor(readonly error: Pinned<Vec<LinkedFiles>>) {}
}

export class OfModuleRef {
  static hashOne(self: ModuleRef): u64 {
    "use inline";
    return partsHashOne<ModuleRef>(self, moduleRefHash_40);
  }

  static eq(self: ModuleRef, other: ModuleRef): boolean {
    "use inline";
    return moduleRefEq(self, other);
  }
}
