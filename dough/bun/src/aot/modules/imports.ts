"use on demand";
"use among threads";
import { caught, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { catchUp, ch, subarray } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { ModuleExportKind } from "../builtins/resolve.ts";
import { findModuleExport } from "../builtins/resolve/imports.ts";
import { Mutability, type Platforms } from "../builtins/table/entries.ts";
import { forEachMut } from "../ir/parallel.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import { findModuleNamed } from "../load/runtime-modules.ts";
import { parsedSource } from "../load/sources.ts";
import {
  type AccessedModule,
  type AnswerMember,
  ExportStatement,
  type Holder,
  type ImportBinding,
  ImportBindingKind,
  RequiredName,
} from "./bindings.ts";
import { type DeferredExports, mirrorsAnObject } from "./deferred-exports.ts";
import type { EvictedModules } from "./evicted.ts";
import { type ExportTables, type Resolution, ResolutionKind, type ResolvedName, equalsResolution } from "./exports.ts";
import {
  type ModuleFailureKind,
  ModuleFailureKindTag,
  type PendingFailure,
  type SitePart,
  SitePartKind,
  ThrownModuleFailureKind,
  WrittenPart,
} from "./failures.ts";
import type { BindInput } from "./index.ts";
import type { ImportTypeKind, ModuleSet } from "./module-set.ts";
import { MockReader, NamesOfMocks } from "./names-of-mocks.ts";
import { FileBinder, StandsForKind } from "./namespace-members.ts";
import type { EvaluationOrder, PlannedSites } from "./order.ts";
import { type Member, type ModuleRef, ModuleRefKind, OfModuleRef, equalsModuleRef } from "./plan.ts";
import { type FileScan, ScannedSiteKind, type Scans, importCallTypeKind, importPhase } from "./requests.ts";
import { KnownMembers, type SyntheticExports } from "./synthetic-exports.ts";
import {
  SpiesOnUnknownObjects,
  fileBinderCollectMockedModules,
  fileBinderNoteLoadsHandedOut,
  fileBinderNoteWhatASpyMayReach,
} from "./test-replacements.ts";
import { findFilesThatSitesName } from "./unloadable.ts";
import { endsWithModuleInText } from "../test-runs/texts.ts";
import { type BuiltinId, RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import {
  ExportLookupKind,
  canonicalId,
  existsOn,
  findExport,
  lookupEntry,
  namespaceOf,
  objectReplacingNamespace,
  specifierOf,
} from "../../codegen/aot-builtin-table.ts";
import { ImportPhase, ModuleKind, SyntheticExportRule } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfModuleRefAndU32, OfModuleRefAndU32AndU32 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter as SetIter } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, OfU32, type SemaAtom, atomIsSome } from "../../sema/atom.ts";
import { type Decl, DeclKind, SYM_FLAGS_VALUE, type SymbolId, symbolIdCmp, symbolIdIsNone } from "../../sema/bind/index.ts";
import { BindingKind, bindingKindCmp } from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { type ExprId, type ImportId, type PatId, importSpecIdFrom } from "../../sema/hir.ts";
import { ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind } from "../../sema/import-sites.ts";
import {
  JSX_IMPORT_ALL,
  type JsxImport,
  jsxImportExportName,
  jsxImportSetContains,
  jsxImportSiteKind,
} from "../../sema/import-sites/jsx.ts";
import { type FileId, type Files, OfFileId, OfSym, Sym, fileIdCmp } from "../../sema/program.ts";
import { FileRole, filesAnalysis, filesRole } from "../../sema/program/code-graph.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../sema/util.ts";

export function getValueOfPendingBinding(pendingBinding: PendingBinding): ImportBinding {
  switch (pendingBinding.kind) {
    case PendingBindingKind.Bound:
      return pendingBinding.value;
    default:
      unreachable();
  }
}

export const enum PendingBindingKind {
  Bound,
  Synthetic,
  CapturedBuiltin,
}
export type PendingBinding =
  | { readonly kind: PendingBindingKind.Bound; readonly value: ImportBinding }
  | { readonly kind: PendingBindingKind.Synthetic; readonly module: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: PendingBindingKind.CapturedBuiltin; readonly module: ModuleRef; readonly name: SemaAtom; readonly member: BuiltinId };

export const enum NamedMemberKind {
  Binding,
  Fixed,
}
export type NamedMember<B> =
  { readonly kind: NamedMemberKind.Binding; readonly value: B } | { readonly kind: NamedMemberKind.Fixed; readonly value: Member };

export class PendingJsxImport implements Value {
  unused: u8 = 0;

  constructor(
    readonly import_: JsxImport,
    readonly binding: PendingBinding,
    readonly exporter: ModuleRef | null,
  ) {}
}

export class FileImports implements Value {
  constructor(
    readonly bindings: Inline<Pinned<Vec<[SymbolId, PendingBinding]>>>,
    readonly members: Inline<Pinned<Vec<[ExprId, PendingBinding]>>>,
    readonly accessed: Inline<Pinned<Vec<[ExprId, AccessedModule]>>>,
    readonly fixedMembers: Inline<Pinned<Vec<[ExprId, [ModuleRef, Member]]>>>,
    readonly namedMembers: Inline<Pinned<Vec<[[ModuleRef, SemaAtom], NamedMember<PendingBinding>]>>>,
    readonly calledMembers: Inline<Pinned<Vec<[ModuleRef, ModuleRef, SemaAtom]>>>,
    readonly calledNamespaceMembers: Inline<Pinned<Vec<[ModuleRef, SemaAtom]>>>,
    readonly jsx: Inline<Pinned<Vec<Pinned<PendingJsxImport>>>>,
    readonly namespaceValues: Inline<Pinned<Vec<ModuleRef>>>,
    readonly importedNamespaces: Inline<Pinned<Vec<ModuleRef>>>,
    readonly exportsValues: Inline<Pinned<Vec<ModuleRef>>>,
    readonly holders: Inline<Pinned<Vec<Pinned<Holder>>>>,
    readonly answerMembers: Inline<Pinned<Vec<[ExprId, AnswerMember]>>>,
    readonly namesReadOnAnswers: Inline<Pinned<Vec<[SymbolId, SemaAtom]>>>,
    readonly copiesCalledThrough: Inline<Pinned<Vec<SymbolId>>>,
    readonly unreadSites: Inline<Pinned<Vec<[ExprId, boolean]>>>,
    readonly destructuredHolders: Inline<Pinned<Vec<[ExprId, [SymbolId, ModuleRef]]>>>,
    readonly patternsOfImportCalls: Inline<Pinned<Vec<[PatId, ModuleRef]>>>,
    readonly membersOfImportCalls: Inline<Pinned<Vec<ExprId>>>,
    readonly requiredNames: Inline<Pinned<Vec<Pinned<RequiredName>>>>,
    readonly namesSearchedBehindStars: Inline<Pinned<Vec<[FileId, SemaAtom]>>>,
    readonly replacedVariables: Inline<Pinned<Vec<Sym>>>,
    readonly replacedNames: Inline<Pinned<Vec<[ModuleRef, SemaAtom]>>>,
    readonly namespacesHandedOut: Inline<Pinned<Vec<ModuleRef>>>,
    readonly namespacesSpiedOnWhole: Inline<Pinned<Vec<ModuleRef>>>,
    readonly spiesOnUnknownObjects: Inline<Pinned<SpiesOnUnknownObjects>>,
    readonly mockedModules: Inline<Pinned<Vec<ModuleRef>>>,
    public mocksAnyModule: boolean,
    readonly libraryModulesAnsweredFor: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly failures: Inline<Pinned<Vec<Pinned<PendingFailure>>>>,
    public failsWhereItIsLinked: boolean,
  ) {}

  moved(): FileImports {
    return new FileImports(
      this.bindings.moved(),
      this.members.moved(),
      this.accessed.moved(),
      this.fixedMembers.moved(),
      this.namedMembers.moved(),
      this.calledMembers.moved(),
      this.calledNamespaceMembers.moved(),
      this.jsx.moved(),
      this.namespaceValues.moved(),
      this.importedNamespaces.moved(),
      this.exportsValues.moved(),
      this.holders.moved(),
      this.answerMembers.moved(),
      this.namesReadOnAnswers.moved(),
      this.copiesCalledThrough.moved(),
      this.unreadSites.moved(),
      this.destructuredHolders.moved(),
      this.patternsOfImportCalls.moved(),
      this.membersOfImportCalls.moved(),
      this.requiredNames.moved(),
      this.namesSearchedBehindStars.moved(),
      this.replacedVariables.moved(),
      this.replacedNames.moved(),
      this.namespacesHandedOut.moved(),
      this.namespacesSpiedOnWhole.moved(),
      this.spiesOnUnknownObjects.moved(),
      this.mockedModules.moved(),
      this.mocksAnyModule,
      this.libraryModulesAnsweredFor.moved(),
      this.failures.moved(),
      this.failsWhereItIsLinked,
    );
  }

  become(this: Pinned<FileImports>, other: FileImports): void {
    this.bindings.become(other.bindings);
    this.members.become(other.members);
    this.accessed.become(other.accessed);
    this.fixedMembers.become(other.fixedMembers);
    this.namedMembers.become(other.namedMembers);
    this.calledMembers.become(other.calledMembers);
    this.calledNamespaceMembers.become(other.calledNamespaceMembers);
    this.jsx.become(other.jsx);
    this.namespaceValues.become(other.namespaceValues);
    this.importedNamespaces.become(other.importedNamespaces);
    this.exportsValues.become(other.exportsValues);
    this.holders.become(other.holders);
    this.answerMembers.become(other.answerMembers);
    this.namesReadOnAnswers.become(other.namesReadOnAnswers);
    this.copiesCalledThrough.become(other.copiesCalledThrough);
    this.unreadSites.become(other.unreadSites);
    this.destructuredHolders.become(other.destructuredHolders);
    this.patternsOfImportCalls.become(other.patternsOfImportCalls);
    this.membersOfImportCalls.become(other.membersOfImportCalls);
    this.requiredNames.become(other.requiredNames);
    this.namesSearchedBehindStars.become(other.namesSearchedBehindStars);
    this.replacedVariables.become(other.replacedVariables);
    this.replacedNames.become(other.replacedNames);
    this.namespacesHandedOut.become(other.namespacesHandedOut);
    this.namespacesSpiedOnWhole.become(other.namespacesSpiedOnWhole);
    this.spiesOnUnknownObjects.become(other.spiesOnUnknownObjects);
    this.mockedModules.become(other.mockedModules);
    this.mocksAnyModule = other.mocksAnyModule;
    this.libraryModulesAnsweredFor.become(other.libraryModulesAnsweredFor);
    this.failures.become(other.failures);
    this.failsWhereItIsLinked = other.failsWhereItIsLinked;
  }

  static default(): Pinned<FileImports> {
    return new FileImports(
      /* bindings */ new Vec<[u32, PendingBinding]>(),
      /* members */ new Vec<[u32, PendingBinding]>(),
      new Vec<[u32, AccessedModule]>(),
      /* fixedMembers */ new Vec<[u32, [ModuleRef, Member]]>(),
      /* namedMembers */ new Vec<[[ModuleRef, u32], NamedMember<PendingBinding>]>(),
      /* calledMembers */ new Vec<[ModuleRef, ModuleRef, u32]>(),
      /* calledNamespaceMembers */ new Vec<[ModuleRef, u32]>(),
      new Vec<Pinned<PendingJsxImport>>(),
      /* namespaceValues */ new Vec<ModuleRef>(),
      /* importedNamespaces */ new Vec<ModuleRef>(),
      /* exportsValues */ new Vec<ModuleRef>(),
      /* holders */ new Vec<Pinned<Holder>>(),
      new Vec<[u32, AnswerMember]>(),
      /* namesReadOnAnswers */ new Vec<[u32, u32]>(),
      /* copiesCalledThrough */ new Vec<u32>(),
      /* unreadSites */ new Vec<[u32, boolean]>(),
      /* destructuredHolders */ new Vec<[u32, [u32, ModuleRef]]>(),
      /* patternsOfImportCalls */ new Vec<[u32, ModuleRef]>(),
      /* membersOfImportCalls */ new Vec<u32>(),
      /* requiredNames */ new Vec<Pinned<RequiredName>>(),
      /* namesSearchedBehindStars */ new Vec<[u32, u32]>(),
      /* replacedVariables */ new Vec<Sym>(),
      /* replacedNames */ new Vec<[ModuleRef, u32]>(),
      /* namespacesHandedOut */ new Vec<ModuleRef>(),
      /* namespacesSpiedOnWhole */ new Vec<ModuleRef>(),
      SpiesOnUnknownObjects.default().moved(),
      /* mockedModules */ new Vec<ModuleRef>(),
      /* mocksAnyModule */ false,
      /* libraryModulesAnsweredFor */ new Vec<RuntimeModule>(),
      /* failures */ new Vec<Pinned<PendingFailure>>(),
      /* failsWhereItIsLinked */ false,
    );
  }
}

export function bindImports(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  order: EvaluationOrder,
  sites: Pinned<PlannedSites>,
  marker: (a: ModuleRef) => boolean | null,
  isRequiredByStar: (a: FileId, b: ExprId) => boolean,
  isHolderInErasedGetter: (a: FileId, b: ExprId) => boolean,
  evicted: EvictedModules,
): Vec<Pinned<FileImports>> {
  const context = pinned(
    new BindContext(
      input.files,
      input.builtinNames,
      input.knownHelpers,
      input.deferredExports,
      KnownMembers.new(input),
      input.platform,
      /* unlocked */ input.replacedBuiltins,
      scans,
      modules,
      tables,
      order,
      sites,
      marker,
      isRequiredByStar,
      isHolderInErasedGetter,
      input.runsTests,
      input.typescriptDropsAbsentExports,
      evicted,
      findMockedModules(input, scans, modules).moved(),
      input,
      /* filesThatSitesName */ null,
      /* exportedByMockedModules */ null,
      /* mockedFileNames */ null,
      /* defaultsSpiedOn */ null,
      /* namesSpiedOn */ null,
    ),
  );
  const all = modules.compiledFiles.all();
  const slots = mappedList<u32, [u32, Pinned<FileImports> | null]>(all, item => [item, null]);
  forEachMut<[FileId, Pinned<FileImports> | null]>(slots.all(), input.inParallel, given => {
    const next = fileBinderBindFile(newFileBinder(context, given.value[0]));
    given.value = [given.value[0], next];
  });
  const fileImportss = slots.all();
  const vec = pinned(new Vec<Pinned<FileImports>>());
  vec.reserve(fileImportss.length);
  for (const item of fileImportss) vec.push(item[1]!);
  return vec.moved();
}

export function mayNameValue(files: Files, alias: Sym): boolean {
  "use inline";
  return (files.symbolFlags(alias) & SYM_FLAGS_VALUE) !== 0 || files.hasSymbolToCombine(alias);
}

export function findImportedValueSite(
  files: Files,
  file: FileId,
  scan: Pinned<FileScan>,
  import_: ImportId,
  symbol: SymbolId,
): usize | null {
  const analysis = filesAnalysis(files, file);
  const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
  if (site === null) return null;
  const isRead = (): boolean => searchBy(analysis.importsUsedWithoutARead, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize;
  const hasValueMeaning = (): boolean => isRead() || mayNameValue(files, new Sym(file, symbol));
  const unused = analysis.unusedImportSymbols;
  const isElided =
    !(searchBy(unused, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize) ||
    !files.bound(file).hasRuntimeValue(symbol) ||
    scan.sites.room[site].kind === ScannedSiteKind.Erased ||
    (filesRole(files, file) === FileRole.Checked && !hasValueMeaning());
  return !isElided ? site : null;
}

export function finishNamedMembers(
  members: Pinned<Vec<[[ModuleRef, SemaAtom], NamedMember<PendingBinding>]>>,
  synthetic: SyntheticExports,
): Vec<[[ModuleRef, SemaAtom], NamedMember<ImportBinding>]> {
  const finish = (member: NamedMember<PendingBinding>): NamedMember<ImportBinding> => {
    if (member.kind === NamedMemberKind.Binding) {
      const binding = member.value;
      return { kind: NamedMemberKind.Binding, value: finishBinding(binding, synthetic) };
    }
    const member2 = member.value;
    return { kind: NamedMemberKind.Fixed, value: member2 };
  };
  const all = members.all();
  const vec = pinned(new Vec<[[ModuleRef, u32], NamedMember<ImportBinding>]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item[0], finish(item[1])]);
  return vec.moved();
}

function finishBinding(binding: PendingBinding, synthetic: SyntheticExports): ImportBinding {
  switch (binding.kind) {
    case PendingBindingKind.Bound:
      return binding.value;
    case PendingBindingKind.Synthetic:
      return { kind: ImportBindingKind.Synthetic, value: synthetic.idOf(binding.module, binding.name) };
    case PendingBindingKind.CapturedBuiltin: {
      const { module, name, member } = binding;
      const export_ = synthetic.idOf(module, name);
      return { kind: ImportBindingKind.CapturedBuiltin, member, export_ };
    }
  }
}

export function finishBindings<K>(bindings: Pinned<Vec<[K, PendingBinding]>>, synthetic: SyntheticExports): Vec<[K, ImportBinding]> {
  const all = bindings.all();
  const vec = pinned(new Vec<[K, ImportBinding]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item[0], finishBinding(item[1], synthetic)]);
  return vec.moved();
}

const UNUSED: PendingBinding = { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.Unused } };

const UNBOUND: PendingBinding = { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.Unbound } };

export class BindContext implements Value {
  readonly filesThatSitesNameAt: Inline<Lasting<(Pinned<Vec<boolean>> | null)[]>, 1>;

  get filesThatSitesName(): Pinned<Vec<boolean>> | null {
    return this.filesThatSitesNameAt[0];
  }

  set filesThatSitesName(x: Pinned<Vec<boolean>> | null) {
    this.filesThatSitesNameAt[0] = x;
  }

  readonly exportedByMockedModulesAt: Inline<Lasting<(ExportedByMockedModules | null)[]>, 1>;

  get exportedByMockedModules(): ExportedByMockedModules | null {
    return this.exportedByMockedModulesAt[0];
  }

  set exportedByMockedModules(x: ExportedByMockedModules | null) {
    this.exportedByMockedModulesAt[0] = x;
  }

  readonly mockedFileNamesAt: Inline<Lasting<(Pinned<HashSet<SemaAtom, typeof OfU32>> | null)[]>, 1>;

  get mockedFileNames(): Pinned<HashSet<SemaAtom, typeof OfU32>> | null {
    return this.mockedFileNamesAt[0];
  }

  set mockedFileNames(x: Pinned<HashSet<SemaAtom, typeof OfU32>> | null) {
    this.mockedFileNamesAt[0] = x;
  }

  readonly defaultsSpiedOnAt: Inline<Lasting<(Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null)[]>, 1>;

  get defaultsSpiedOn(): Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null {
    return this.defaultsSpiedOnAt[0];
  }

  set defaultsSpiedOn(x: Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null) {
    this.defaultsSpiedOnAt[0] = x;
  }

  readonly namesSpiedOnAt: Inline<Lasting<([boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] | null)[]>, 1>;

  get namesSpiedOn(): [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] | null {
    return this.namesSpiedOnAt[0];
  }

  set namesSpiedOn(x: [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] | null) {
    this.namesSpiedOnAt[0] = x;
  }

  constructor(
    readonly files: Files,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly knownHelpers: Pinned<KnownHelpers>,
    readonly deferredExports: DeferredExports,
    readonly knownMembers: KnownMembers,
    readonly platform: Platforms,
    readonly unlocked: Lasting<u32[]>,
    readonly scans: Pinned<Scans>,
    readonly modules: Pinned<ModuleSet>,
    readonly tables: Pinned<ExportTables>,
    readonly order: EvaluationOrder,
    readonly sites: Pinned<PlannedSites>,
    readonly marker: (a: ModuleRef) => boolean | null,
    readonly isRequiredByStar: (a: FileId, b: ExprId) => boolean,
    readonly isHolderInErasedGetter: (a: FileId, b: ExprId) => boolean,
    readonly runsTests: boolean,
    readonly typescriptDropsAbsentExports: boolean,
    readonly evicted: EvictedModules,
    readonly mocked: Inline<Pinned<MockedModules>>,
    readonly input: Pinned<BindInput>,
    filesThatSitesName: Pinned<Vec<boolean>> | null,
    exportedByMockedModules: ExportedByMockedModules | null,
    mockedFileNames: Pinned<HashSet<SemaAtom, typeof OfU32>> | null,
    defaultsSpiedOn: Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null,
    namesSpiedOn: [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] | null,
  ) {
    this.filesThatSitesNameAt = [filesThatSitesName];
    this.exportedByMockedModulesAt = [exportedByMockedModules];
    this.mockedFileNamesAt = [mockedFileNames];
    this.defaultsSpiedOnAt = [defaultsSpiedOn];
    this.namesSpiedOnAt = [namesSpiedOn];
  }
}

class NamespacesInSight implements Value {
  constructor(
    readonly modules: Inline<Pinned<HashSet<ModuleRef, typeof OfModuleRef>>>,
    public isEveryModule: boolean,
  ) {}
}

function findNamespacesInSight(context: Pinned<BindContext>): Pinned<NamespacesInSight> {
  const { files, modules } = context;
  const found = pinned(new NamespacesInSight(HashSet.default2(OfModuleRef), context.input.handsOnAnyModule));
  for (const file of modules.compiledFiles.all()) {
    const hir = files.hir(file);
    const analysis = filesAnalysis(files, file);
    const scan = context.scans.of(file);
    const importSites = analysis.importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      let answersWithExports: boolean;
      switch (kind.kind) {
        case ImportSiteKindTag.Import: {
          const import_ = kind.value;
          if (atomIsSome(hir.imports[import_].namespace)) {
            answersWithExports = false;
            break;
          }
          continue;
        }
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.ImportByTestRunner:
          answersWithExports = false;
          break;
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.RequireByTestRunner:
          answersWithExports = true;
          break;
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
        case ImportSiteKindTag.MockModule:
          continue;
      }
      const answersWithExports2 = answersWithExports;
      const add = (module: ModuleRef): void => {
        const modulesModule = modules.moduleBehind(module);
        if (!answersWithExports2 || modules.interop(modulesModule).kind !== ModuleKind.CommonJs) {
          found.modules.insert(modulesModule);
          return;
        }
      };
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const module = answer.value;
          add(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const spelled = answer.value;
          const named = findModulesOfAlternatives(analysis, scan, site.specifier, spelled);
          if (named !== null) {
            for (const item of named.all()) add(item);
          } else {
            found.isEveryModule = true;
          }
          break;
        }
        case ScannedSiteKind.AllModules:
          found.isEveryModule = true;
          break;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
    const names = context.tables.names(file);
    for (const [, resolved] of names) {
      const resolution = resolved.resolution;
      if (resolution.kind === ResolutionKind.Namespace) {
        const module = resolution.module;
        found.modules.insert(modules.moduleBehind(module));
      }
    }
  }
  return found;
}

function findNamesOfSpies(context: Pinned<BindContext>): [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] {
  const run = context.input.run;
  const all = run.namesSpied.all();
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of all) set.insert(value);
  let isAnyName = run.spiesUnderAnyName;
  for (const file of context.modules.compiledFiles.all()) {
    const source = parsedSource(context.files, file);
    if (source === null) {
      isAnyName = true;
      continue;
    }
    isAnyName ||= source.builtins.handsSpyOn;
    for (const spy of source.builtins.spyCalls) {
      const holds = spy.name === null && holdsFor(spy.call, call => !source.ofRun.spiesRead.all().includes(call));
      isAnyName ||= holds;
      set.extend2(spy.name);
    }
  }
  return [isAnyName, set];
}

export function findNamesSpiedOn(context: Pinned<BindContext>): [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] {
  if (!context.runsTests) return [false, HashSet.default2(OfU32)];
  const [isAnyName, names]: [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] = findNamesOfSpies(context);
  for (const item of context.input.run.exportsSpiedInText.all()) names.insert(item[1]);
  return [isAnyName, names];
}

function findDefaultsSpiedOn(context: Pinned<BindContext>): Pinned<HashSet<ModuleRef, typeof OfModuleRef>> {
  const found = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  if (!context.runsTests) return found;
  const { files, modules, tables } = context;
  const run = context.input.run;
  const [isAnyName, names]: [boolean, Pinned<HashSet<SemaAtom, typeof OfU32>>] = findNamesOfSpies(context);
  const add = (resolution: Resolution): void => {
    if (resolution.kind === ResolutionKind.Synthetic) {
      const module = resolution.module;
      if (resolution.name === KNOWN_default) {
        found.insert(module);
        return;
      }
    }
  };
  if (run.exportsSpiedInText.length !== 0) {
    for (const file of modules.compiledFiles.all()) {
      const path = files.module(file).path.pretty;
      for (const name of run.exportsSpiedInText.all()) {
        if (!endsWithModuleInText(path, files.atoms.bytes(name[0]))) continue;
        const name2 = name[1];
        add(tables.resolveIn(modules, { kind: ModuleRefKind.File, value: file }, name2).resolution);
      }
    }
  }
  if (!isAnyName && names.all.length === 0) return found;
  const inSight = findNamespacesInSight(context);
  for (const file of modules.compiledFiles.all()) {
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    if (!inSight.isEveryModule) {
      if (!inSight.modules.has(module)) continue;
    }
    let holds = isAnyName;
    if (!holds) {
      holds = names.has(KNOWN_default);
    }
    if (holds) add(tables.resolveIn(modules, module, KNOWN_default).resolution);
    const tablesNames = tables.names(file);
    for (const [name, resolved] of tablesNames) {
      let holds = isAnyName;
      if (!holds) {
        holds = names.has(name);
      }
      if (holds) add(resolved.resolution);
    }
  }
  return found;
}

export class MockedModules implements Value {
  constructor(
    readonly modules: Inline<Pinned<HashSet<ModuleRef, typeof OfModuleRef>>>,
    readonly namesWithoutCode: Inline<Pinned<Vec<SemaAtom>>>,
    readonly outOfSight: Inline<Pinned<Vec<ModuleRef>>>,
    public isEveryModule: boolean,
    readonly filesWithoutCode: Inline<Pinned<HashSet<FileId, typeof OfFileId>>>,
    readonly names: Inline<Pinned<HashMap<FileId, Pinned<Vec<SemaAtom>>, typeof OfFileId>>>,
    readonly spiedNames: Inline<Pinned<HashSet<SemaAtom, typeof OfU32>>>,
  ) {}

  moved(): MockedModules {
    return new MockedModules(
      this.modules.moved(),
      this.namesWithoutCode.moved(),
      this.outOfSight.moved(),
      this.isEveryModule,
      this.filesWithoutCode.moved(),
      this.names.moved(),
      this.spiedNames.moved(),
    );
  }

  contains(this: Pinned<MockedModules>, module: ModuleRef): boolean {
    let hasNoCode: boolean = false;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (this.filesWithoutCode.has(file)) hasNoCode = true;
    }
    if (this.isEveryModule && !hasNoCode) return true;
    return this.modules.has(module);
  }

  isEmpty(this: Pinned<MockedModules>): boolean {
    return !this.isEveryModule && this.modules.all.length === 0;
  }

  iter(this: Pinned<MockedModules>): Pinned<SetIter<ModuleRef>> {
    return new SetIter<ModuleRef>(this.modules.all.all(), 0);
  }

  insertWithForms(this: Pinned<MockedModules>, modules: Pinned<ModuleSet>, module: ModuleRef): void {
    this.modules.insert(module);
    let forms: Lasting<[FileId, FileId][]>;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      const start = partitionPoint(modules.forms.room, 0, modules.forms.length, entry => fileIdCmp(entry[0], file) < 0);
      const count = partitionPoint(modules.forms.room, start, modules.forms.length, entry => entry[0] === file);
      forms = subarray(modules.forms.room, start, start + count);
    } else {
      forms = [];
    }
    for (const form of forms) {
      const value: ModuleRef = { kind: ModuleRefKind.File, value: form[1] };
      this.modules.insert(value);
    }
  }
}

export function findModulesThatProgramMayAnswerFor(
  files: Files,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  file: FileId,
): Vec<ModuleRef> {
  const analysis = filesAnalysis(files, file);
  const scan = scans.of(file);
  const isCommonjs = modules.interop({ kind: ModuleRefKind.File, value: file }).kind === ModuleKind.CommonJs;
  const found = pinned(new Vec<ModuleRef>());
  const all = analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const answer = scannedSites[i];
    const kind = site.kind;
    let asks: boolean;
    switch (kind.kind) {
      case ImportSiteKindTag.Require:
      case ImportSiteKindTag.RequireByTestRunner:
      case ImportSiteKindTag.ImportMetaRequire:
      case ImportSiteKindTag.ImportEquals:
        asks = true;
        break;
      case ImportSiteKindTag.JsxRuntime:
      case ImportSiteKindTag.JsxPackage:
        asks = isCommonjs;
        break;
      default:
        asks = false;
    }
    if (asks) {
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const module = answer.value;
          found.push(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const spelled = answer.value;
          const spelled2 = subarray(scan.spellings.room, spelled[0], spelled[1]);
          for (const item of spelled2) found.push(item.module);
          break;
        }
        case ScannedSiteKind.AllModules:
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  found.retain(given => {
    if (given.kind === ModuleRefKind.File || given.kind === ModuleRefKind.Facade) return true;
    if (given.kind === ModuleRefKind.Runtime) {
      const module = given.value;
      return !(module === RuntimeModule.Bun || module === RuntimeModule.BunTest);
    }
    return false;
  });
  return found.moved();
}

export function findMockedModules(input: Pinned<BindInput>, scans: Pinned<Scans>, modules: Pinned<ModuleSet>): Pinned<MockedModules> {
  const outOfSight = mappedList<RuntimeModule, ModuleRef>(input.mockedLibraryModules, item => ({
    kind: ModuleRefKind.Runtime,
    value: item,
  }));
  const moduleRefs = outOfSight.all();
  const set = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  for (const value of moduleRefs) set.insert(value);
  const isEveryModule = input.mocksAnyModule;
  const mocked = pinned(
    new MockedModules(
      /* modules */ set.moved(),
      /* namesWithoutCode */ new Vec<u32>(),
      outOfSight.moved(),
      isEveryModule,
      /* filesWithoutCode */ HashSet.default2(OfFileId),
      /* names */ HashMap.default2(OfFileId),
      /* spiedNames */ HashSet.default2(OfU32),
    ),
  );
  const names = NamesOfMocks.default();
  for (const file of modules.reloadableCommonjsFiles.all()) {
    mocked.insertWithForms(modules, { kind: ModuleRefKind.File, value: file });
    names.add(input.files, modules, { kind: ModuleRefKind.File, value: file }, null);
  }
  for (const file of modules.compiledFiles.all()) {
    const analysis = filesAnalysis(input.files, file);
    const scan = scans.of(file);
    const reader: MockReader = new MockReader(input.files.hir(file), input.files.bound(file), analysis, scan);
    const importSites = analysis.importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      if (kind.kind !== ImportSiteKindTag.MockModule) continue;
      const call = kind.value;
      if (analysis.decisions.isDeadExpr(call)) continue;
      const hasNoCode =
        answer.kind === ScannedSiteKind.Unresolved ||
        answer.kind === ScannedSiteKind.Erased ||
        (answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.External);
      const specifier = site.specifier;
      if (hasNoCode && specifier.kind === ImportSpecifierKind.Constant) {
        const name = specifier.value;
        const bytes = input.files.atoms.bytes(name);
        if (!(bytes.length >= 1 && (bytes[0] === ch(".") || bytes[0] === ch("/")))) mocked.namesWithoutCode.push(name);
      }
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const module = answer.value;
          mocked.insertWithForms(modules, module);
          const inMock = reader.findNames(call, module);
          names.add(input.files, modules, module, inMock);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const spelled = answer.value;
          const named = findModulesOfAlternatives(analysis, scan, site.specifier, spelled);
          if (named !== null) {
            const inMock = reader.findNames(call, null);
            for (const module of named.all()) {
              mocked.insertWithForms(modules, module);
              names.add(input.files, modules, module, inMock);
            }
          } else {
            mocked.isEveryModule = true;
          }
          break;
        }
        case ScannedSiteKind.AllModules:
          mocked.isEveryModule = true;
          break;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  if (input.run.loaderFunctionsAnswerRequires) {
    for (const file of modules.compiledFiles.all()) {
      const named = pinned(findModulesThatProgramMayAnswerFor(input.files, scans, modules, file));
      for (const module of named.all()) {
        mocked.insertWithForms(modules, module);
        names.add(input.files, modules, module, null);
      }
    }
  }
  if (input.run.modulesReplacedInText.length !== 0) {
    for (const file of modules.compiledFiles.all()) {
      const path = input.files.module(file).path.pretty;
      if (input.run.isReplacedInText(input.files.atoms, path)) {
        mocked.insertWithForms(modules, { kind: ModuleRefKind.File, value: file });
        names.add(input.files, modules, { kind: ModuleRefKind.File, value: file }, null);
      }
    }
  }
  if (mocked.isEveryModule) {
    const all = modules.recordFiles.all();
    const set2 = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
    for (const value of all) {
      if (filesRole(input.files, value) !== FileRole.TypesOnly) continue;
      set2.insert(value);
    }
    mocked.filesWithoutCode.become(set2);
  }
  const mockedIsEveryModule = mocked.isEveryModule;
  const ofSpies = findSpiedNames(input, modules);
  if (!mockedIsEveryModule && ofSpies !== null) {
    mocked.names.become(names.finish());
    mocked.spiedNames.become(ofSpies);
  }
  return mocked;
}

/** `null` if a spy may have any name. */
function findSpiedNames(input: Pinned<BindInput>, modules: Pinned<ModuleSet>): Pinned<HashSet<SemaAtom, typeof OfU32>> | null {
  const run = input.run;
  if (run.spiesUnderAnyName) return null;
  const all = run.namesSpied.all();
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of all) set.insert(value);
  for (const item of run.exportsSpiedInText.all()) set.insert(item[1]);
  for (const file of modules.compiledFiles.all()) {
    const source = parsedSource(input.files, file);
    if (source === null) continue;
    if (source.builtins.handsSpyOn) return null;
    for (const spy of source.builtins.spyCalls) {
      const name = spy.name;
      if (name !== null) {
        set.insert(name);
      } else {
        if (name === null) {
          const call = spy.call;
          if (source.ofRun.spiesRead.all().includes(call)) continue;
        }
        return null;
      }
    }
  }
  return set;
}

export function findModulesOfAlternatives(
  analysis: Pinned<FileAnalysis>,
  scan: Pinned<FileScan>,
  specifier: ImportSpecifier,
  spelled: [u32, u32],
): Pinned<Vec<ModuleRef>> | null {
  if (specifier.kind !== ImportSpecifierKind.OneOf) return null;
  const spelled2 = subarray(scan.spellings.room, spelled[0], spelled[1]);
  const all = analysis.alternativesOf(specifier);
  const vec = pinned(new Vec<ModuleRef>());
  let found: boolean = true;
  for (const item of all) {
    let moduleRef: ModuleRef | null;
    if (item.kind === ImportSpecifierKind.Constant) {
      const text = item.value;
      const found = spelled2.find(item => item.spelling === text) ?? null;
      moduleRef = found !== null ? found.module : null;
    } else {
      moduleRef = null;
    }
    if (moduleRef !== null) vec.push(moduleRef);
    if (moduleRef === null) {
      found = false;
      break;
    }
  }
  return found ? vec : null;
}

export const enum ImportedItemKind {
  Namespace,
  Name,
}
export type ImportedItem =
  | { readonly kind: ImportedItemKind.Namespace; readonly value: ImportPhase }
  | { readonly kind: ImportedItemKind.Name; readonly name: SemaAtom; readonly part: SitePart; readonly range: [u32, u32] };

function newFileBinder(context: Pinned<BindContext>, file: FileId): Pinned<FileBinder> {
  const hir = context.files.hir(file);
  return new FileBinder(
    context,
    file,
    hir,
    context.files.bound(file),
    filesAnalysis(context.files, file),
    context.scans.of(file),
    new FileImports(
      /* bindings */ roomy<[u32, PendingBinding]>(hir.imports.length + hir.importSpecs.length),
      /* members */ new Vec<[u32, PendingBinding]>(),
      new Vec<[u32, AccessedModule]>(),
      /* fixedMembers */ new Vec<[u32, [ModuleRef, Member]]>(),
      /* namedMembers */ new Vec<[[ModuleRef, u32], NamedMember<PendingBinding>]>(),
      /* calledMembers */ new Vec<[ModuleRef, ModuleRef, u32]>(),
      /* calledNamespaceMembers */ new Vec<[ModuleRef, u32]>(),
      new Vec<Pinned<PendingJsxImport>>(),
      /* namespaceValues */ new Vec<ModuleRef>(),
      /* importedNamespaces */ new Vec<ModuleRef>(),
      /* exportsValues */ new Vec<ModuleRef>(),
      /* holders */ new Vec<Pinned<Holder>>(),
      new Vec<[u32, AnswerMember]>(),
      /* namesReadOnAnswers */ new Vec<[u32, u32]>(),
      /* copiesCalledThrough */ new Vec<u32>(),
      /* unreadSites */ new Vec<[u32, boolean]>(),
      /* destructuredHolders */ new Vec<[u32, [u32, ModuleRef]]>(),
      /* patternsOfImportCalls */ new Vec<[u32, ModuleRef]>(),
      /* membersOfImportCalls */ new Vec<u32>(),
      /* requiredNames */ new Vec<Pinned<RequiredName>>(),
      /* namesSearchedBehindStars */ new Vec<[u32, u32]>(),
      /* replacedVariables */ new Vec<Sym>(),
      /* replacedNames */ new Vec<[ModuleRef, u32]>(),
      /* namespacesHandedOut */ new Vec<ModuleRef>(),
      /* namespacesSpiedOnWhole */ new Vec<ModuleRef>(),
      SpiesOnUnknownObjects.default().moved(),
      /* mockedModules */ new Vec<ModuleRef>(),
      /* mocksAnyModule */ false,
      /* libraryModulesAnsweredFor */ new Vec<RuntimeModule>(),
      /* failures */ new Vec<Pinned<PendingFailure>>(),
      /* failsWhereItIsLinked */ false,
    ),
    /* requiredNameSet */ HashSet.default2(OfModuleRefAndU32),
    /* statementsListed */ HashSet.default2(OfModuleRefAndU32AndU32),
    /* namespaceValueSet */ HashSet.default2(OfModuleRef),
    /* exportsValueSet */ HashSet.default2(OfModuleRef),
  );
}

function fileBinderBindFile(self: Pinned<FileBinder>): Pinned<FileImports> {
  fileBinderAddRequiredExportNames(self);
  const end = self.hir.imports.length;
  for (let id = 0; id < end; id++) {
    const import_ = self.hir.imports[id];
    let default_: [Decl, ImportedItem] | null;
    if (atomIsSome(import_.default_)) {
      const start = import_.defaultPos;
      const importedItem: ImportedItem = {
        kind: ImportedItemKind.Name,
        name: KNOWN_default,
        part: { kind: SitePartKind.Name, value: 0 },
        range: [start, (start + (self.context.files.atoms.bytes(import_.default_).length >>> 0)) >>> 0],
      };
      default_ = [{ kind: DeclKind.ImportDefault, value: id }, importedItem];
    } else {
      default_ = null;
    }
    let namespace: [Decl, ImportedItem] | null;
    if (atomIsSome(import_.namespace)) {
      const importedItem: ImportedItem = { kind: ImportedItemKind.Namespace, value: importPhase(self.hir, id) };
      namespace = [{ kind: DeclKind.ImportNamespace, value: id }, importedItem];
    } else {
      namespace = null;
    }
    const from = import_.named.start;
    const end2 = (import_.named.start + import_.named.len) >>> 0;
    const count = end2 - from;
    const all: Lasting<[Decl, ImportedItem][]> = default_ !== null ? [default_] : [];
    const decls: Lasting<[Decl, ImportedItem][]> = namespace !== null ? [namespace] : [];
    for (const [declaration, item] of all) fileBinderBindSymbol(self, declaration, id, item);
    for (const [declaration, item] of decls) fileBinderBindSymbol(self, declaration, id, item);
    for (let i = 0; i < count; i++) {
      const position = 1 + i;
      const specifierId = importSpecIdFrom(from + i);
      const specifier = self.hir.importSpecs[specifierId];
      const item2: ImportedItem = {
        kind: ImportedItemKind.Name,
        name: specifier.imported,
        part: { kind: SitePartKind.Name, value: position },
        range: [specifier.start, specifier.end],
      };
      const declaration: Decl = { kind: DeclKind.ImportSpec, value: specifierId };
      fileBinderBindSymbol(self, declaration, id, item2);
    }
  }
  fileBinderBindJsxImports(self);
  self.bindNamespaceMembers();
  fileBinderLookAtSiblingFormsOfImportCalls(self);
  fileBinderNoteWhatASpyMayReach(self);
  if (self.context.runsTests) fileBinderNoteLoadsHandedOut(self);
  fileBinderCollectMockedModules(self);
  fileBinderAddNamesThatStarsBringFromMockedModules(self);
  const bindings = self.imports.bindings;
  sharedSortByKey<[SymbolId, PendingBinding], SymbolId>(
    bindings.all(),
    given => {
      const symbol = given[0];
      return symbol;
    },
    u32Cmp,
  );
  bindings.dedup((x, y) => x[0] === y[0]);
  const members = self.imports.members;
  sharedSortUnstableByKey<[ExprId, PendingBinding], ExprId>(
    members.all(),
    given => {
      const member = given[0];
      return member;
    },
    u32Cmp,
  );
  const imports = self.imports;
  imports.members.all();
  return imports;
}

function fileBinderLookAtSiblingFormsOfImportCalls(self: Pinned<FileBinder>): void {
  const { context, hir, analysis, scan } = self;
  if (!context.modules.hasSiblingForms()) return;
  const all = analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const answer = scannedSites[i];
    const siteKind = site.kind;
    if (siteKind.kind !== ImportSiteKindTag.ImportCall) continue;
    const call = siteKind.value;
    let targets: Pinned<Vec<ModuleRef>>;
    switch (answer.kind) {
      case ScannedSiteKind.Module: {
        const module = answer.value;
        targets = vecOf([module]);
        break;
      }
      case ScannedSiteKind.Candidates: {
        const range = answer.value;
        const spelled = subarray(scan.spellings.room, range[0], range[1]);
        const vec = pinned(new Vec<ModuleRef>());
        vec.reserve(spelled.length);
        for (const item of spelled) vec.push(item.module);
        targets = vec;
        break;
      }
      case ScannedSiteKind.AllModules:
      case ScannedSiteKind.Unresolved:
      case ScannedSiteKind.Erased:
        continue;
    }
    const kind = importCallTypeKind(context.files, hir, site, call);
    for (const target of targets.all()) {
      let siblings: Lasting<[FileId, FileId, ImportTypeKind][]>;
      if (target.kind === ModuleRefKind.File) {
        const file = target.value;
        const start = partitionPoint(
          context.modules.siblingForms.room,
          0,
          context.modules.siblingForms.length,
          entry => fileIdCmp(entry[0], file) < 0,
        );
        const count = partitionPoint(
          context.modules.siblingForms.room,
          start,
          context.modules.siblingForms.length,
          entry => entry[0] === file,
        );
        siblings = subarray(context.modules.siblingForms.room, start, start + count);
      } else {
        siblings = [];
      }
      for (const sibling of siblings) {
        if (!(kind === null || kind === sibling[2])) continue;
        const sibling2: ModuleRef = { kind: ModuleRefKind.File, value: sibling[1] };
        self.lookAt({ kind: StandsForKind.ImportedNamespace, value: sibling2 });
      }
    }
  }
}

function fileBinderBindSymbol(self: Pinned<FileBinder>, declaration: Decl, import_: ImportId, importedItem: ImportedItem): void {
  const symbol = self.bound.declaredSymbol(declaration);
  if (symbolIdIsNone(symbol)) return;
  if (bindingKindCmp(self.bound.bindingKind(symbol), BindingKind.Import) > 0) return;
  const site = findImportedValueSite(self.context.files, self.file, self.scan, import_, symbol);
  const binding = site !== null ? fileBinderBindItem(self, site, importedItem, symbol) : UNUSED;
  self.imports.bindings.push([symbol, binding]);
}

function fileBinderBindItem(self: Pinned<FileBinder>, site: usize, importedItem: ImportedItem, symbol: SymbolId): PendingBinding {
  const scan = self.scan;
  const scanSite = scan.sites.room[site];
  if (scanSite.kind === ScannedSiteKind.Module && importedItem.kind === ImportedItemKind.Name) {
    const exporter = scanSite.value;
    const binding = fileBinderBindCopiedMember(self, exporter, importedItem.name, symbol);
    if (binding !== null) return { kind: PendingBindingKind.Bound, value: binding };
  }
  const x = scan.sites.room[site];
  switch (x.kind) {
    case ScannedSiteKind.Module:
      if (importedItem.kind === ImportedItemKind.Namespace) {
        const module = x.value;
        const phase = importedItem.value;
        if (phase === ImportPhase.Evaluation) {
          self.imports.importedNamespaces.push(module);
        } else if (self.context.modules.interop(module).kind === ModuleKind.CommonJs) {
          self.lookAt({ kind: StandsForKind.ImportedNamespace, value: module });
        }
        return { kind: PendingBindingKind.Bound, value: importedNamespaceBinding(module, phase) };
      }
      if (importedItem.kind === ImportedItemKind.Name) {
        const exporter = x.value;
        if (importedItem.name === KNOWN_default && fileBinderIsDefaultWholeExports(self, exporter)) {
          return { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.Exports, module: exporter } };
        }
      }
      if (importedItem.kind === ImportedItemKind.Name) {
        const exporter = x.value;
        const name = importedItem.name;
        const { part, range } = importedItem;
        const kind = self.analysis.importSites[site].kind;
        const written = WrittenPart.new(site, part, kind, range);
        return fileBinderBindName(self, exporter, name, written);
      }
      unreachable();
    case ScannedSiteKind.Unresolved:
      return UNBOUND;
    case ScannedSiteKind.AllModules:
    case ScannedSiteKind.Candidates:
    case ScannedSiteKind.Erased:
      return UNUSED;
  }
}

function fileBinderBindCopiedMember(self: Pinned<FileBinder>, exporter: ModuleRef, name: SemaAtom, symbol: SymbolId): ImportBinding | null {
  if (exporter.kind !== ModuleRefKind.Runtime) return null;
  const module = exporter.value;
  if (objectReplacingNamespace(module) === null) return null;
  const names = self.context.builtinNames;
  const moduleExport = findModuleExport(names, module, name, self.context.platform);
  switch (moduleExport.kind) {
    case ModuleExportKind.Found: {
      const member = moduleExport.value;
      const isCopied =
        name !== KNOWN_default && (isPropertyThatAStoreReplaces(member, self.context.unlocked) || fileBinderIsExported(self, symbol));
      return isCopied ? { kind: ImportBindingKind.BuiltinMember } : { kind: ImportBindingKind.Builtin, value: member };
    }
    case ModuleExportKind.PropertyOfNamespace:
      return { kind: ImportBindingKind.BuiltinMember };
    case ModuleExportKind.Absent:
    case ModuleExportKind.Unknown:
    case ModuleExportKind.HeldByNamespace:
      return null;
  }
}

function fileBinderIsDefaultWholeExports(self: Pinned<FileBinder>, exporter: ModuleRef): boolean {
  const context = self.context;
  const interop = context.modules.interop(exporter);
  const names = context.tables.commonjs;
  const isHalfAtLink = names.isHalf(exporter) && context.order.halfAtLink(exporter);
  makeOnce(context.defaultsSpiedOnAt, 0, () => findDefaultsSpiedOn(context));
  const spiedOn = context.defaultsSpiedOnAt[0]!;
  let holds: boolean = interop.kind === ModuleKind.CommonJs && !context.mocked.contains(exporter) && !context.evicted.contains(exporter);
  if (holds) {
    holds = !spiedOn.has(exporter);
  }
  if (!(holds && context.order.isCodeOfProgram(exporter))) return false;
  const marker = context.marker(exporter);
  return (
    (marker !== null && !marker) ||
    (interop.exportRule === SyntheticExportRule.CommonJsIgnoringAnnotation && !isHalfAtLink && !names.isReplacedLate(exporter))
  );
}

export function fileBinderIsExported(self: Pinned<FileBinder>, symbol: SymbolId): boolean {
  const variable: Resolution = { kind: ResolutionKind.Variable, value: new Sym(self.file, symbol) };
  return self.context.tables.names(self.file).some(([, resolved]) => {
    return equalsResolution(resolved.resolution, variable);
  });
}

export function fileBinderResolveName(
  self: Pinned<FileBinder>,
  exporter: ModuleRef,
  name: SemaAtom,
): [PendingBinding, Pinned<RequiredName> | null] {
  const context = self.context;
  const resolved = context.tables.resolveIn(context.modules, exporter, name);
  return fileBinderBindResolvedName(self, exporter, name, resolved);
}

/** Whether the name is required only because mocks may bring it, and none of them has it. */
export function fileBinderIsAbsentFromMocks(self: Pinned<FileBinder>, module: ModuleRef, name: SemaAtom): boolean {
  const context = self.context;
  const find = (): Pinned<HashSet<SemaAtom, typeof OfU32>> => findMockedFileNames(context);
  const resolved = context.tables.resolveIn(context.modules, module, name);
  if (!resolved.isComparedOnlyWithMocks) return false;
  if (context.mocked.spiedNames.has(name)) return false;
  makeOnce(context.mockedFileNamesAt, 0, () => find());
  return !context.mockedFileNamesAt[0]!.has(name);
}

export function fileBinderIsHiddenFromNamespace(self: Pinned<FileBinder>, module: ModuleRef, name: SemaAtom): boolean {
  const context = self.context;
  return context.tables.isHiddenFromNamespace(context.modules, module, name);
}

export function fileBinderHasNameOnceRun(self: Pinned<FileBinder>, exporter: ModuleRef, name: SemaAtom): boolean {
  return self.context.tables.commonjs.hasNameOnceRun(exporter, name);
}

export function fileBinderExportsOrdinaryObject(self: Pinned<FileBinder>, exporter: ModuleRef): boolean {
  return self.context.tables.commonjs.exportsOrdinaryObject(exporter);
}

export function fileBinderIsMemberOfRuntimeModule(self: Pinned<FileBinder>, module: RuntimeModule, name: SemaAtom): boolean {
  const context = self.context;
  const contextName = context.builtinNames.get(name);
  if (contextName === null) return false;
  const object = canonicalId(namespaceOf(module));
  const exportLookup = findExport(object, contextName);
  if (exportLookup.kind === ExportLookupKind.Found) {
    const member = exportLookup.value;
    return member !== object && !lookupEntry(member).isAddedAtFirstRead && existsOn(member, context.platform);
  }
  return false;
}

export function fileBinderResolveRequiredName(
  self: Pinned<FileBinder>,
  exporter: ModuleRef,
  name: SemaAtom,
): [PendingBinding, Pinned<RequiredName> | null] {
  "use inline";
  const context = self.context;
  const resolved = context.tables.resolveRequired(context.modules, exporter, name);
  return fileBinderBindResolvedName(self, exporter, name, resolved);
}

function fileBinderIsHandedOnByMockedFile(self: Pinned<FileBinder>, handedOn: ModuleRef): boolean {
  const context = self.context;
  const find = (): ExportedByMockedModules => findWhatMockedModulesExport(context);
  makeOnce(context.exportedByMockedModulesAt, 0, () => find());
  catchUp();
  const exported = context.exportedByMockedModulesAt[0]!;
  return exported.namespaces.has(handedOn);
}

function fileBinderBindResolvedName(
  self: Pinned<FileBinder>,
  exporter: ModuleRef,
  name: SemaAtom,
  resolved: Pinned<ResolvedName>,
): [PendingBinding, Pinned<RequiredName> | null] {
  const context = self.context;
  const notFound: ModuleFailureKind = { kind: ModuleFailureKindTag.ExportNotFound, exporter, name };
  const resolution = resolved.resolution;
  let binding: PendingBinding;
  switch (resolution.kind) {
    case ResolutionKind.Variable: {
      const symbol = resolution.value;
      const object = fileBinderFindObjectImportedAs(self, symbol);
      binding = {
        kind: PendingBindingKind.Bound,
        value: object !== null ? { kind: ImportBindingKind.Builtin, value: object } : { kind: ImportBindingKind.Variable, value: symbol },
      };
      break;
    }
    case ResolutionKind.Namespace: {
      const module = resolution.module;
      if (!equalsModuleRef(exporter, module) && exporter.kind === ModuleRefKind.File && fileBinderIsHandedOnByMockedFile(self, module)) {
        binding = { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.NamespaceRead, module: exporter, name } };
        break;
      }
      binding = {
        kind: PendingBindingKind.Bound,
        value: { kind: ImportBindingKind.Namespace, module: resolution.module, phase: resolution.phase },
      };
      break;
    }
    case ResolutionKind.RuntimeMember: {
      const { module, name } = resolution;
      const { builtinNames: names, platform } = context;
      const import_ = context.mocked.contains({ kind: ModuleRefKind.Runtime, value: module })
        ? ImportsImport.OfMocked
        : equalsModuleRef(exporter, { kind: ModuleRefKind.Runtime, value: module })
          ? ImportsImport.Direct
          : ImportsImport.ThroughAnotherModule;
      const runtimeMember = bindRuntimeMember(names, module, name, platform, import_, context.unlocked);
      if (runtimeMember === null) throw new ThrownModuleFailureKind(notFound);
      binding = runtimeMember;
      break;
    }
    case ResolutionKind.Synthetic:
      binding = { kind: PendingBindingKind.Synthetic, module: resolution.module, name: resolution.name };
      break;
    case ResolutionKind.LiveName:
      binding = {
        kind: PendingBindingKind.Bound,
        value: { kind: ImportBindingKind.NamespaceRead, module: resolution.module, name: resolution.name },
      };
      break;
    case ResolutionKind.DynamicStar: {
      const { module, name } = resolution;
      const module2: ModuleRef = { kind: ModuleRefKind.File, value: module };
      binding = { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.NamespaceRead, module: module2, name } };
      break;
    }
    case ResolutionKind.Unloadable:
      binding = UNBOUND;
      break;
    case ResolutionKind.NotFound:
      throw new ThrownModuleFailureKind(notFound);
    case ResolutionKind.Ambiguous:
      throw new ThrownModuleFailureKind({ kind: ModuleFailureKindTag.ExportAmbiguous, exporter, name });
  }
  const isOwnName = (module: FileId): boolean => {
    return context.tables.ownNames(module).some(x => x[0] === name);
  };
  const deferred = fileBinderFindDeferredExport(self, resolved.resolution);
  let requiredName: Pinned<RequiredName> | null;
  if (deferred !== null && isFilledByLoader(binding)) {
    requiredName = deferred;
  } else {
    const resolvedName = resolved.requiredName;
    if (resolvedName !== null) {
      const requiredName2 =
        exporter.kind === ModuleRefKind.File && (!isOwnName(exporter.value) || context.mocked.contains(exporter))
          ? RequiredName.new(exporter, name)
          : resolvedName;
      requiredName = requiredName2;
    } else {
      requiredName = null;
    }
  }
  return [binding, requiredName];
}

function fileBinderFindObjectImportedAs(self: Pinned<FileBinder>, variable: Sym): BuiltinId | null {
  const context = self.context;
  const bound = context.files.bound(variable.file);
  if (bound.bindingKind(variable.id) !== BindingKind.Import) return null;
  const hir = context.files.hir(variable.file);
  const all = bound.symbol(variable.id).decls;
  let import_: u32 | null = null;
  for (const item of all) {
    let importId: ImportId | null;
    if (item.kind === DeclKind.ImportDefault || item.kind === DeclKind.ImportNamespace) {
      importId = item.value;
    } else if (item.kind === DeclKind.ImportSpec && hir.importSpecs[item.value].imported === KNOWN_default) {
      const specifier = item.value;
      importId = hir.importSpecs[specifier].import_;
    } else {
      importId = null;
    }
    if (importId !== null) {
      import_ = importId;
      break;
    }
  }
  if (import_ === null) return null;
  const analysis = filesAnalysis(context.files, variable.file);
  const site = analysis.importSiteIndex({ kind: ImportSiteKindTag.Import, value: import_ });
  if (site === null) return null;
  const x = context.scans.of(variable.file).sites.room[site];
  if (x.kind === ScannedSiteKind.Module && x.value.kind === ModuleRefKind.Runtime) {
    const module = x.value.value;
    return objectReplacingNamespace(module);
  }
  return null;
}

function fileBinderFindDeferredExport(self: Pinned<FileBinder>, resolution: Resolution): Pinned<RequiredName> | null {
  if (resolution.kind !== ResolutionKind.RuntimeMember) return null;
  const { module, name } = resolution;
  const context = self.context;
  const nameBytes = context.files.atoms.bytes(name);
  const isDeferred = context.deferredExports.contains(module, nameBytes);
  return isDeferred ? RequiredName.new({ kind: ModuleRefKind.Runtime, value: module }, name) : null;
}

function fileBinderFindUnlistedName(self: Pinned<FileBinder>, module: ModuleRef, name: SemaAtom): Pinned<RequiredName> | null {
  const context = self.context;
  if (context.modules.interop(module).exportRule !== SyntheticExportRule.RuntimeModule) return null;
  const isListed = context.knownMembers.has(context.modules, module, name);
  if (!isListed || context.mocked.contains(module)) {
    const base = RequiredName.new(module, name);
    return new RequiredName(
      base.module,
      base.name,
      base.askedBy,
      /* isFoundUnlessMocked */ isListed,
      base.dropsExportIfAbsent,
      base.isRequestedByStarExport,
    );
  }
  return null;
}

function fileBinderFindNameThatAMockOfAFileMayLeaveOut(
  self: Pinned<FileBinder>,
  exporter: ModuleRef,
  name: SemaAtom,
  owner: ModuleRef,
): Pinned<RequiredName> | null {
  const context = self.context;
  const isFile = (module: ModuleRef): boolean => context.modules.interop(module).kind === ModuleKind.CommonJs;
  const isMockedFile = (module: ModuleRef): boolean => isFile(module) && context.mocked.contains(module);
  if (name === KNOWN_default || !(isMockedFile(owner) || isMockedFile(exporter))) return null;
  const isOwnNameOf = (file: FileId): boolean => {
    return context.tables.ownNames(file).some(x => x[0] === name);
  };
  if (exporter.kind === ModuleRefKind.File) {
    const file = exporter.value;
    if (!isFile(exporter) && isOwnNameOf(file)) return null;
  }
  if (!isFile(exporter)) return RequiredName.new(exporter, name);
  const base = RequiredName.new(exporter, name);
  return new RequiredName(
    base.module,
    base.name,
    base.askedBy,
    /* isFoundUnlessMocked */ true,
    base.dropsExportIfAbsent,
    base.isRequestedByStarExport,
  );
}

function fileBinderFindNameThatAMockOfAnEsModuleMayLeaveOut(
  self: Pinned<FileBinder>,
  exporter: ModuleRef,
  name: SemaAtom,
): Pinned<RequiredName> | null {
  const context = self.context;
  if (context.mocked.isEmpty()) return null;
  const file = context.modules.tableFile(exporter);
  if (file === null) return null;
  const searched = pinned(context.tables.filesSearchedFor(file, name));
  const isSearchedInMock = searched.all().some(x => context.mocked.contains({ kind: ModuleRefKind.File, value: x }));
  const resolved = context.tables.resolveIn(context.modules, exporter, name);
  const isCompared = resolved.canBeAmbiguous();
  let holds: boolean = isCompared || isSearchedInMock;
  if (holds) {
    holds = !self.requiredNameSet.has([exporter, name]);
  }
  if (holds) {
    const names = self.imports.namesSearchedBehindStars;
    if (isCompared) {
      const behind = pinned(context.tables.namesBehind(context.scans, file, name));
      names.add(subarray(behind.room, 1, behind.length));
    } else {
      for (let i = 1; i < searched.length; i++) names.push([searched.room[i], name]);
    }
  }
  if (isSearchedInMock) {
    const base = RequiredName.new(exporter, name);
    return new RequiredName(
      base.module,
      base.name,
      base.askedBy,
      /* isFoundUnlessMocked */ true,
      base.dropsExportIfAbsent,
      base.isRequestedByStarExport,
    );
  }
  return null;
}

function fileBinderFindNameThatAnExportStatementAsksFor(self: Pinned<FileBinder>, position: usize): [ModuleRef, SemaAtom] | null {
  const indirectName = self.context.tables.findIndirectName(self.file, position);
  if (indirectName === null) return null;
  const [site, name] = indirectName;
  const site2 = self.scan.sites.room[site];
  if (site2.kind === ScannedSiteKind.Module) {
    const exporter = site2.value;
    return [exporter, name];
  }
  return null;
}

function fileBinderFindExportedNameThatAMockOfAnEsModuleMayLeaveOut(
  self: Pinned<FileBinder>,
  position: usize,
): Pinned<RequiredName> | null {
  const nameThatAnExportStatementAsksFor = fileBinderFindNameThatAnExportStatementAsksFor(self, position);
  if (nameThatAnExportStatementAsksFor === null) return null;
  const [exporter, name] = nameThatAnExportStatementAsksFor;
  const leftOut = fileBinderFindNameThatAMockOfAnEsModuleMayLeaveOut(self, exporter, name);
  const resolved = self.context.tables.ownNames(self.file)[position][1];
  if (leftOut !== null) return leftOut;
  const isListed = self.context.modules.tableFile(exporter) !== null && fileBinderIsExportedByMockedModule(self, resolved);
  if (isListed) {
    const base = RequiredName.new(exporter, name);
    return new RequiredName(
      base.module,
      base.name,
      base.askedBy,
      /* isFoundUnlessMocked */ true,
      base.dropsExportIfAbsent,
      base.isRequestedByStarExport,
    );
  }
  return null;
}

function fileBinderIsExportedByMockedModule(self: Pinned<FileBinder>, resolved: Pinned<ResolvedName>): boolean {
  const context = self.context;
  if (context.mocked.isEmpty()) return false;
  const find = (): ExportedByMockedModules => findWhatMockedModulesExport(context);
  makeOnce(context.exportedByMockedModulesAt, 0, () => find());
  catchUp();
  const exported = context.exportedByMockedModulesAt[0]!;
  const resolution = resolved.resolution;
  let module: ModuleRef;
  let name: SemaAtom;
  switch (resolution.kind) {
    case ResolutionKind.Variable: {
      const variable = resolution.value;
      if (variable.file === self.file) return false;
      return exported.variables.has(variable);
    }
    case ResolutionKind.Namespace: {
      const module = resolution.module;
      return exported.namespaces.has(module);
    }
    case ResolutionKind.Synthetic: {
      const { module: module2, name: name2 } = resolution;
      module = module2;
      name = name2;
      break;
    }
    case ResolutionKind.LiveName: {
      const { module: module2, name: name2 } = resolution;
      module = module2;
      name = name2;
      break;
    }
    default:
      return false;
  }
  const module2 = module;
  const name2 = name;
  return exported.namesFoundInRun.has([module2, name2]);
}

function fileBinderBindName(self: Pinned<FileBinder>, exporter: ModuleRef, name: SemaAtom, written: WrittenPart): PendingBinding {
  const result = caught(() => fileBinderResolveName(self, exporter, name), ThrownModuleFailureKind);
  if (!(result instanceof ThrownModuleFailureKind)) {
    const [binding, requiredName] = result;
    const unlistedName =
      binding.kind === PendingBindingKind.Synthetic ? fileBinderFindUnlistedName(self, binding.module, binding.name) : null;
    const nameOfFile =
      binding.kind === PendingBindingKind.Synthetic
        ? fileBinderFindNameThatAMockOfAFileMayLeaveOut(self, exporter, name, binding.module)
        : null;
    const nameOfEsModule = fileBinderFindNameThatAMockOfAnEsModuleMayLeaveOut(self, exporter, name);
    for (const requiredName2 of [requiredName, unlistedName, nameOfFile, nameOfEsModule] as const) {
      if (requiredName2 === null) continue;
      fileBinderAddRequiredName(self, requiredName2);
    }
    return binding;
  }
  if (
    result instanceof ThrownModuleFailureKind &&
    result.error.kind === ModuleFailureKindTag.ExportNotFound &&
    fileBinderDropsAbsentExports(self) &&
    name !== KNOWN_default &&
    self.context.tables.exportsImportedName(self.file, written.order.site, name)
  )
    return UNBOUND;
  if (
    result instanceof ThrownModuleFailureKind &&
    (result.error.kind === ModuleFailureKindTag.ExportNotFound || result.error.kind === ModuleFailureKindTag.ExportAmbiguous)
  ) {
    const exporter = result.error.exporter;
    const name = result.error.name;
    if (fileBinderIsFoundByComputedNamesAlone(self) && !fileBinderIsListedByExporter(self, exporter, name)) {
      fileBinderAddRequiredName(self, RequiredName.new(exporter, name));
      return UNBOUND;
    }
  }
  if (
    result instanceof ThrownModuleFailureKind &&
    (result.error.kind === ModuleFailureKindTag.ExportAmbiguous || result.error.kind === ModuleFailureKindTag.ExportNotFound)
  ) {
    const exporter = result.error.exporter;
    const name = result.error.name;
    const kind: ModuleFailureKind = result.error;
    const [barrel, listed] = self.context.tables.findWhereNamesLead(exporter, name);
    if (fileBinderFindNameThatAMockOfAnEsModuleMayLeaveOut(self, barrel, listed) !== null) {
      fileBinderAddRequiredName(self, RequiredName.new(exporter, name));
      return { kind: PendingBindingKind.Bound, value: { kind: ImportBindingKind.NamespaceRead, module: exporter, name } };
    }
    self.imports.failures.push(written.fail(self.file, kind));
    return UNBOUND;
  }
  if (!(result instanceof ThrownModuleFailureKind)) unreachable();
  const kind: ModuleFailureKind = result.error;
  self.imports.failures.push(written.fail(self.file, kind));
  return UNBOUND;
}

function fileBinderIsFoundByComputedNamesAlone(self: Pinned<FileBinder>): boolean {
  const context = self.context;
  const find = (): Pinned<Vec<boolean>> => findFilesThatSitesName(context.input, context.scans);
  if (!(!context.runsTests && filesRole(context.files, self.file) !== FileRole.Checked)) return false;
  makeOnce(context.filesThatSitesNameAt, 0, () => find());
  return !context.filesThatSitesNameAt[0]!.room[self.file];
}

function fileBinderIsListedByExporter(self: Pinned<FileBinder>, exporter: ModuleRef, name: SemaAtom): boolean {
  const context = self.context;
  const resolved = context.tables.resolveIn(context.modules, exporter, name);
  const resolution = resolved.resolution;
  if (
    resolution.kind === ResolutionKind.RuntimeMember &&
    !equalsModuleRef(exporter, { kind: ModuleRefKind.Runtime, value: resolution.module })
  )
    return true;
  return false;
}

function fileBinderDropsAbsentExports(self: Pinned<FileBinder>): boolean {
  return self.context.typescriptDropsAbsentExports && !self.hir.isJs;
}

function fileBinderAddRequiredName(self: Pinned<FileBinder>, requiredName: Pinned<RequiredName>): void {
  const isFirst = self.requiredNameSet.insert([requiredName.module, requiredName.name]);
  const { module, name } = requiredName;
  const it = requiredName.askedBy;
  const isNewStatement = it !== null && self.statementsListed.insert([module, name, it.exportName]);
  if (isFirst || isNewStatement) self.imports.requiredNames.push(requiredName);
}

function fileBinderBindJsxImports(fileBinder: Pinned<FileBinder>): void {
  const { analysis, scan } = fileBinder;
  const self = analysis.jsxImports;
  const all: Lasting<JsxImport[]> = [JSX_IMPORT_ALL[0], JSX_IMPORT_ALL[1], JSX_IMPORT_ALL[2], JSX_IMPORT_ALL[3], JSX_IMPORT_ALL[4]];
  for (const import_ of all) {
    if (!jsxImportSetContains(self, import_)) continue;
    const siteKind = jsxImportSiteKind(import_);
    const site = analysis.importSiteIndex(siteKind);
    const site2 = site!;
    const scanSite = scan.sites.room[site2];
    let exporter: ModuleRef | null;
    let binding: PendingBinding;
    if (scanSite.kind === ScannedSiteKind.Module) {
      const scanSiteExporter = scanSite.value;
      const name = fileBinder.context.files.atoms.intern(jsxImportExportName(import_));
      const part: SitePart = { kind: SitePartKind.Name, value: import_ };
      const written = WrittenPart.new(site2, part, siteKind, [0, 0]);
      exporter = scanSiteExporter;
      binding = fileBinderBindName(fileBinder, scanSiteExporter, name, written);
    } else {
      exporter = null;
      binding = UNBOUND;
    }
    if (exporter !== null) fileBinder.lookAtRequiredJsxModule(exporter);
    fileBinder.imports.jsx.push(new PendingJsxImport(import_, binding, exporter));
  }
}

function fileBinderFindExportStatement(self: Pinned<FileBinder>, position: usize, exportName: SemaAtom): ExportStatement | null {
  const site = self.context.tables.findIndirectSite(self.file, position);
  if (site === null) return null;
  const specifier = findSpecifierOfSite(self.context.files, self.file, self.scan, site);
  if (specifier === null) return null;
  return new ExportStatement(exportName, specifier);
}

function fileBinderFindStarStatement(self: Pinned<FileBinder>, named: FileId, exportName: SemaAtom): ExportStatement | null {
  const all = self.analysis.importSites;
  const scannedSites = self.scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  let found: ExportStatement | null = null;
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const scanned = scannedSites[i];
    const { kind: x, specifier: x2 } = site;
    const exportStatement =
      x.kind === ImportSiteKindTag.ExportStar &&
      scanned.kind === ScannedSiteKind.Module &&
      scanned.value.kind === ModuleRefKind.File &&
      x2.kind === ImportSpecifierKind.Constant &&
      scanned.value.value === named
        ? new ExportStatement(exportName, x2.value)
        : null;
    if (exportStatement !== null) {
      found = exportStatement;
      break;
    }
  }
  return found;
}

function fileBinderAddRequiredExportNames(self: Pinned<FileBinder>): void {
  const all = self.context.tables.ownNames(self.file);
  for (let position = 0; position < all.length; position++) {
    const [exportName, resolved] = all[position];
    const resolution = resolved.resolution;
    let nameOfFile: Pinned<RequiredName> | null;
    if (resolution.kind === ResolutionKind.Synthetic) {
      const { module: owner, name } = resolution;
      const [exporter, name2] = fileBinderFindNameThatAnExportStatementAsksFor(self, position) ?? [owner, name];
      nameOfFile = fileBinderFindNameThatAMockOfAFileMayLeaveOut(self, exporter, name2, owner);
    } else {
      nameOfFile = null;
    }
    const tables = self.context.tables;
    const isFoundByMocksAlone = tables.findNameThatMockMaySettle(self.file, exportName) !== null;
    const exportedNameThatAMockOfAnEsModuleMayLeaveOut = fileBinderFindExportedNameThatAMockOfAnEsModuleMayLeaveOut(self, position);
    const nameOfEsModule: Pinned<RequiredName> | null =
      exportedNameThatAMockOfAnEsModuleMayLeaveOut !== null
        ? new RequiredName(
            exportedNameThatAMockOfAnEsModuleMayLeaveOut.module,
            exportedNameThatAMockOfAnEsModuleMayLeaveOut.name,
            exportedNameThatAMockOfAnEsModuleMayLeaveOut.askedBy,
            /* isFoundUnlessMocked */ !isFoundByMocksAlone,
            exportedNameThatAMockOfAnEsModuleMayLeaveOut.dropsExportIfAbsent,
            exportedNameThatAMockOfAnEsModuleMayLeaveOut.isRequestedByStarExport,
          )
        : null;
    const nameThatNoLinkFinds = fileBinderFindNameThatNoLinkFinds(self, position, resolved);
    if (tables.findStatementAheadOfStars(self.file, exportName) !== null) {
      const searched = pinned(tables.filesSearchedFor(self.file, exportName));
      for (let i = 1; i < searched.length; i++) self.imports.namesSearchedBehindStars.push([searched.room[i], exportName]);
    }
    const resolvedResolution = resolved.resolution;
    let askedFor: [ModuleRef, SemaAtom] | null;
    if (resolvedResolution.kind === ResolutionKind.DynamicStar) {
      const nameThatAnExportStatementAsksFor = fileBinderFindNameThatAnExportStatementAsksFor(self, position);
      askedFor =
        nameThatAnExportStatementAsksFor !== null && tables.isBarrelWhereNothingIsMocked(nameThatAnExportStatementAsksFor[0])
          ? nameThatAnExportStatementAsksFor
          : null;
    } else {
      askedFor = null;
    }
    const required = resolved.requiredName;
    let requiredName: Pinned<RequiredName> | null;
    if (required !== null && askedFor !== null) {
      const [module, name] = askedFor;
      requiredName = new RequiredName(
        module,
        name,
        required.askedBy,
        required.isFoundUnlessMocked,
        required.dropsExportIfAbsent,
        required.isRequestedByStarExport,
      );
    } else {
      requiredName = required ?? nameOfFile;
    }
    for (const requiredName2 of [requiredName, nameOfEsModule, nameThatNoLinkFinds] as const) {
      if (requiredName2 === null) continue;
      fileBinderAddNameRequiredByExport(self, position, exportName, requiredName2);
    }
  }
  const names = self.context.tables.names(self.file);
  for (let position = 0; position < names.length; position++) {
    const [exportName, resolved] = names[position];
    const resolvedResolution = resolved.resolution;
    const unlistedName =
      resolvedResolution.kind === ResolutionKind.RuntimeMember
        ? fileBinderFindUnlistedName(self, { kind: ModuleRefKind.Runtime, value: resolvedResolution.module }, resolvedResolution.name)
        : resolvedResolution.kind === ResolutionKind.Synthetic
          ? fileBinderFindUnlistedName(self, resolvedResolution.module, resolvedResolution.name)
          : null;
    const resolution = resolved.resolution;
    const deferred =
      resolution.kind === ResolutionKind.RuntimeMember && mirrorsAnObject(resolution.module)
        ? null
        : fileBinderFindDeferredExport(self, resolution);
    for (const requiredName of [deferred, unlistedName] as const) {
      if (requiredName === null) continue;
      fileBinderAddNameRequiredByExport(self, position, exportName, requiredName);
    }
  }
}

function fileBinderAddNamesThatStarsBringFromMockedModules(self: Pinned<FileBinder>): void {
  const tables = self.context.tables;
  const ownCount = tables.ownNames(self.file).length;
  const all = tables.names(self.file);
  for (let i = ownCount; i < all.length; i++) {
    const [exportName, resolved] = all[i];
    if (!fileBinderIsExportedByMockedModule(self, resolved)) continue;
    const table = tables.findTable({ kind: ModuleRefKind.File, value: self.file });
    const targets: Lasting<u32[]> = table !== null ? tables.starTables.room[table].all() : [];
    const vec = pinned(new Vec<u32>());
    for (const target of targets) {
      const fileId = tables.files.room[target];
      if (!tables.index.has([fileId, exportName])) {
        continue;
      }
      vec.push(fileId);
    }
    for (const named of vec.all()) {
      const askedBy = fileBinderFindStarStatement(self, named, exportName);
      if (askedBy === null) continue;
      const base = RequiredName.new({ kind: ModuleRefKind.File, value: named }, exportName);
      fileBinderAddRequiredName(
        self,
        new RequiredName(
          base.module,
          base.name,
          askedBy,
          /* isFoundUnlessMocked */ true,
          base.dropsExportIfAbsent,
          /* isRequestedByStarExport */ true,
        ),
      );
    }
  }
}

function fileBinderFindNameThatNoLinkFinds(
  self: Pinned<FileBinder>,
  position: usize,
  resolved: Pinned<ResolvedName>,
): Pinned<RequiredName> | null {
  const resolution = resolved.resolution;
  if (
    !(resolution.kind === ResolutionKind.NotFound || resolution.kind === ResolutionKind.Ambiguous) ||
    !fileBinderIsFoundByComputedNamesAlone(self)
  )
    return null;
  const nameThatAnExportStatementAsksFor = fileBinderFindNameThatAnExportStatementAsksFor(self, position);
  if (nameThatAnExportStatementAsksFor === null) return null;
  const [exporter, name] = nameThatAnExportStatementAsksFor;
  self.imports.failsWhereItIsLinked = true;
  return RequiredName.new(exporter, name);
}

function fileBinderAddNameRequiredByExport(
  self: Pinned<FileBinder>,
  position: usize,
  exportName: SemaAtom,
  requiredName: Pinned<RequiredName>,
): void {
  const askedBy = fileBinderFindExportStatement(self, position, exportName);
  fileBinderAddRequiredName(
    self,
    new RequiredName(
      requiredName.module,
      requiredName.name,
      askedBy,
      requiredName.isFoundUnlessMocked,
      /* dropsExportIfAbsent */ askedBy !== null && requiredName.name !== KNOWN_default && fileBinderDropsAbsentExports(self),
      requiredName.isRequestedByStarExport,
    ),
  );
}

class ExportedByMockedModules implements Value {
  constructor(
    readonly variables: Pinned<HashSet<Sym, typeof OfSym>>,
    readonly namespaces: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
    readonly namesFoundInRun: Pinned<HashSet<[ModuleRef, SemaAtom], typeof OfModuleRefAndU32>>,
  ) {}

  static default(): ExportedByMockedModules {
    "use inline";
    return new ExportedByMockedModules(HashSet.default2(OfSym), HashSet.default2(OfModuleRef), HashSet.default2(OfModuleRefAndU32));
  }
}

function findWhatMockedModulesExport(context: Pinned<BindContext>): ExportedByMockedModules {
  const exported = ExportedByMockedModules.default();
  for (const file of context.modules.compiledFiles.all()) {
    if (!context.mocked.contains({ kind: ModuleRefKind.File, value: file })) continue;
    const names = context.tables.names(file);
    for (const [, resolved] of names) {
      const resolution = resolved.resolution;
      let module: ModuleRef;
      let name: SemaAtom;
      switch (resolution.kind) {
        case ResolutionKind.Variable: {
          const variable = resolution.value;
          exported.variables.insert(variable);
          continue;
        }
        case ResolutionKind.Namespace: {
          const module = resolution.module;
          exported.namespaces.insert(module);
          continue;
        }
        case ResolutionKind.Synthetic: {
          const { module: module2, name: name2 } = resolution;
          module = module2;
          name = name2;
          break;
        }
        case ResolutionKind.LiveName: {
          const { module: module2, name: name2 } = resolution;
          module = module2;
          name = name2;
          break;
        }
        default:
          continue;
      }
      exported.namesFoundInRun.insert([module, name]);
    }
  }
  return exported;
}

/** The names that the files with known mocks have, and those that their mocks have. */
function findMockedFileNames(context: Pinned<BindContext>): Pinned<HashSet<SemaAtom, typeof OfU32>> {
  const found = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  const iterator = pinned(context.mocked.names.iter<Pinned<Vec<SemaAtom>>, Pinned<Vec<SemaAtom>>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [file, names] = next;
    const symbol = context.files.fileSymbol(file);
    for (const item of context.files.exportsOfModule(symbol)) found.insert(item[0]);
    for (const value of names.all()) found.insert(value);
  }
  return found;
}

/** The specifier by which messages name the module of a statement. */
export function findSpecifierOfSite(files: Files, file: FileId, scan: Pinned<FileScan>, site: usize): SemaAtom | null {
  const atoms = files.atoms;
  const scanSite = scan.sites.room[site];
  const moduleOfBun =
    scanSite.kind === ScannedSiteKind.Module && scanSite.value.kind === ModuleRefKind.Runtime
      ? scanSite.value.value
      : scanSite.kind === ScannedSiteKind.Module && scanSite.value.kind === ModuleRefKind.External
        ? findModuleNamed(atoms.bytes(scanSite.value.specifier))
        : null;
  const specifier = filesAnalysis(files, file).importSites[site].specifier;
  if (moduleOfBun !== null) return atoms.intern(specifierOf(moduleOfBun));
  if (moduleOfBun === null && specifier.kind === ImportSpecifierKind.Constant) return specifier.value;
  return null;
}

function isFilledByLoader(binding: PendingBinding): boolean {
  "use inline";
  if (binding.kind === PendingBindingKind.Synthetic || binding.kind === PendingBindingKind.CapturedBuiltin) return true;
  return false;
}

function importedNamespaceBinding(module: ModuleRef, phase: ImportPhase): ImportBinding {
  const replacement = module.kind === ModuleRefKind.Runtime ? objectReplacingNamespace(module.value) : null;
  if (replacement !== null) return { kind: ImportBindingKind.Builtin, value: replacement };
  return { kind: ImportBindingKind.Namespace, module, phase };
}

function isPropertyThatAStoreReplaces(member: BuiltinId, unlocked: Lasting<u32[]>): boolean {
  const entry = lookupEntry(member);
  const isLocked = entry.mutability === Mutability.AlwaysLocked && searchBy(unlocked, x => orderOf(x, member)) instanceof ThrownUsize;
  return entry.module === null && entry.holder !== null && !isLocked;
}

const enum ImportsImport {
  Direct,
  ThroughAnotherModule,
  OfMocked,
}

function bindRuntimeMember(
  names: Pinned<BuiltinNames>,
  module: RuntimeModule,
  name: SemaAtom,
  platform: Platforms,
  import_: ImportsImport,
  unlocked: Lasting<u32[]>,
): PendingBinding | null {
  const moduleExport = findModuleExport(names, module, name, platform);
  let binding: ImportBinding;
  matched: {
    switch (moduleExport.kind) {
      case ModuleExportKind.Absent:
        return null;
    }
    if (import_ === ImportsImport.OfMocked) {
      const module2: ModuleRef = { kind: ModuleRefKind.Runtime, value: module };
      return { kind: PendingBindingKind.Synthetic, module: module2, name };
    }
    switch (moduleExport.kind) {
      case ModuleExportKind.Found: {
        const member = moduleExport.value;
        if (isPropertyThatAStoreReplaces(member, unlocked)) {
          const module2: ModuleRef = { kind: ModuleRefKind.Runtime, value: module };
          return { kind: PendingBindingKind.CapturedBuiltin, module: module2, name, member };
        }
        const moduleExportMember = moduleExport.value;
        binding = { kind: ImportBindingKind.Builtin, value: moduleExportMember };
        break matched;
      }
      case ModuleExportKind.PropertyOfNamespace:
        if ((import_ as ImportsImport) === ImportsImport.Direct) {
          binding = { kind: ImportBindingKind.BuiltinMember };
          break matched;
        }
        break;
      case ModuleExportKind.Unknown:
      case ModuleExportKind.HeldByNamespace:
        break;
    }
    const module2: ModuleRef = { kind: ModuleRefKind.Runtime, value: module };
    return { kind: PendingBindingKind.Synthetic, module: module2, name };
  }
  return { kind: PendingBindingKind.Bound, value: binding };
}
