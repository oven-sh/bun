"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, madeTimes, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { int, subarray, swap } from "dough";
import { forEachMut } from "../ir/parallel.ts";
import {
  type AccessedModule,
  type AnswerMember,
  CandidatesKind,
  type ExportBinding,
  ExportBindingKind,
  type ExportLookup,
  ExportLookupKind,
  ExportUse,
  type Holder,
  type ImportBinding,
  ImportBindingKind,
  type ModuleExport,
  ModuleRequest,
  NO_STAR_PLACE,
  type RequiredName,
  type SiteAnswer,
  SiteAnswerKind,
  type SpelledModule,
  type SyntheticExport,
  type SyntheticExportId,
} from "./bindings.ts";
import type { ModuleFailure, ModuleFailureId } from "./failures.ts";
import type { NamedMember } from "./imports.ts";
import { INTEROP_ES_MODULE, INTEROP_INNER_MODULE, INTEROP_RUNTIME, Interop } from "./interop.ts";
import { listDataLinkedByNamesAlone } from "./known-members.ts";
import { type SiteKey, siteKeyCmp } from "./order.ts";
import { type Member, type ModuleGraph, type ModuleRef, ModuleRefKind, OfModuleRef, type StoredSite, equalsModuleRef } from "./plan.ts";
import { removeUnreadDataExports } from "./unread-exports.ts";
import { orderUtf16 } from "../../bun-core/string/immutable.ts";
import { type RuntimeModule, runtimeModuleCmp } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { fileIdAndU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import { OfModuleRefAndInt, OfModuleRefAndU32, OfUsize } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Interner, KNOWN_default, type OfU32, type SemaAtom, esModule } from "../../sema/atom.ts";
import { type SymbolId, symbolIdCmp } from "../../sema/bind/index.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type ExprId, type FnId, type PatId, exprIdCmp, fnIdCmp } from "../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag, importSiteKindCmp } from "../../sema/import-sites.ts";
import type { JsxImport } from "../../sema/import-sites/jsx.ts";
import { type FileId, OfFileId, type Sym, fileIdCmp, symCmp } from "../../sema/program.ts";
import { ExternalKind } from "../../sema/resolve/code.ts";
import { sharedSortUnstable, sharedSortUnstable2, sharedSortUnstable6, sharedSortUnstableByKey } from "../../sema/util.ts";

export const enum StoredSiteAnswerKind {
  Module,
  AllModules,
  Candidates,
  Failed,
  Erased,
}
export type StoredSiteAnswer =
  | { readonly kind: StoredSiteAnswerKind.Module; readonly value: ModuleRef }
  | { readonly kind: StoredSiteAnswerKind.AllModules }
  | { readonly kind: StoredSiteAnswerKind.Candidates; readonly value: [u32, u32] }
  | { readonly kind: StoredSiteAnswerKind.Failed; readonly value: ModuleFailureId }
  | { readonly kind: StoredSiteAnswerKind.Erased };

export class StarNamesLeftOut implements Value {
  constructor(
    readonly names: Pinned<HashSet<SemaAtom, typeof OfU32>>,
    readonly files: Pinned<Vec<FileId>>,
  ) {}
}

export class FileRow implements Value {
  readonly holdersByCallAt: Inline<Lasting<(Pinned<Vec<u32>> | null)[]>, 1>;

  get holdersByCall(): Pinned<Vec<u32>> | null {
    return this.holdersByCallAt[0];
  }

  set holdersByCall(x: Pinned<Vec<u32>> | null) {
    this.holdersByCallAt[0] = x;
  }

  constructor(
    readonly file: FileId,
    readonly interop: Interop,
    readonly isLibrary: boolean,
    readonly hasDynamicNames: boolean,
    public hasNoSideEffects: boolean,
    readonly requests: Inline<Pinned<Vec<Pinned<ModuleRequest>>>>,
    readonly sites: Inline<Pinned<Vec<[ImportSiteKind, StoredSiteAnswer]>>>,
    readonly spellings: Inline<Pinned<Vec<Pinned<SpelledModule>>>>,
    readonly imports: Inline<Pinned<Vec<[SymbolId, ImportBinding]>>>,
    readonly members: Inline<Pinned<Vec<[ExprId, ImportBinding]>>>,
    readonly accessed: Inline<Pinned<Vec<[ExprId, AccessedModule]>>>,
    readonly fixedMembers: Inline<Pinned<Vec<[ExprId, [ModuleRef, Member]]>>>,
    readonly namedMembers: Inline<Pinned<Vec<[[ModuleRef, SemaAtom], NamedMember<ImportBinding>]>>>,
    readonly jsx: Inline<Pinned<Vec<[JsxImport, ImportBinding]>>>,
    readonly namespaceValues: Inline<Pinned<Vec<ModuleRef>>>,
    readonly evaluatingSites: Inline<Pinned<Vec<[SiteKey, Pinned<StoredSite>]>>>,
    readonly unreadSites: Inline<Pinned<Vec<[ExprId, boolean]>>>,
    readonly destructuredHolders: Inline<Pinned<Vec<[ExprId, [SymbolId, ModuleRef]]>>>,
    readonly patternsOfImportCalls: Inline<Pinned<Vec<[PatId, ModuleRef]>>>,
    readonly membersOfImportCalls: Inline<Pinned<Vec<ExprId>>>,
    readonly holders: Inline<Pinned<Vec<Pinned<Holder>>>>,
    holdersByCall: Pinned<Vec<u32>> | null,
    readonly answerMembers: Inline<Pinned<Vec<[ExprId, AnswerMember]>>>,
    readonly namesReadOnAnswers: Inline<Pinned<Vec<[SymbolId, SemaAtom]>>>,
    readonly exports: Inline<Pinned<Vec<Pinned<ModuleExport>>>>,
    readonly ambiguousNames: Inline<Pinned<Vec<SemaAtom>>>,
    readonly unreadExports: Inline<Pinned<Vec<SymbolId>>>,
    readonly namesLeftOut: Inline<Pinned<Vec<SemaAtom>>>,
    readonly isLeftToLoader: boolean,
    readonly requiredNames: Inline<Pinned<Vec<Pinned<RequiredName>>>>,
    readonly namesSearchedBehindStars: Inline<Pinned<Vec<[FileId, SemaAtom]>>>,
    readonly handedOn: Inline<Pinned<Vec<[SemaAtom, [ModuleRef, SemaAtom]]>>>,
    readonly namedByStars: Inline<Pinned<Vec<FileId>>>,
    readonly namesFromStars: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesOfUnlistedStars: Inline<Pinned<Vec<[SemaAtom, FileId]>>>,
    readonly reachesMock: boolean,
  ) {
    this.holdersByCallAt = [holdersByCall];
  }
}

export function find<K, V>(entries: Lasting<[K, V][]>, key: K, cmp: (self: K, other: K) => int): V | null {
  "use inline";
  const at = searchBy(entries, x => cmp(x[0], key));
  if (!!(at instanceof ThrownUsize)) return null;
  return entries[at][1];
}

export function find2(entries: Lasting<[[FileId, u32], u32][]>, key: [FileId, u32]): u32 | null {
  const result = searchBy(entries, ([pair]) => {
    return u32Cmp(pair[0], key[0]) || u32Cmp(pair[1], key[1]);
  });
  if (!!(result instanceof ThrownUsize)) return null;
  return entries[result][1];
}

export function retainUsedExports(
  exports: Pinned<Vec<Pinned<ModuleExport>>>,
  file: FileId,
  findUse: (a: FileId, b: Pinned<ModuleExport>) => ExportUse,
): void {
  let kept = 0;
  for (let i = 0; i < exports.length; i++) {
    const export_ = exports.room[i];
    const exportUse = findUse(file, export_);
    if (exportUse !== ExportUse.None) swap(exports.room, kept++, i);
  }
  exports.length = kept;
}

function isAmong(files: Lasting<FileId[]>, module: ModuleRef): boolean {
  let file: FileId;
  switch (module.kind) {
    case ModuleRefKind.File:
      file = module.value;
      break;
    case ModuleRefKind.Inner:
      file = module.file;
      break;
    case ModuleRefKind.Facade:
      file = module.value;
      break;
    case ModuleRefKind.Check:
      file = module.value;
      break;
    case ModuleRefKind.Runtime:
    case ModuleRefKind.External:
      return false;
  }
  return files.length !== 0 && !(searchBy(files, x => fileIdCmp(x, file)) instanceof ThrownUsize);
}

function externalKey(key: [FileId, SemaAtom]): [FileId, u32] {
  return [key[0], key[1]];
}

export function spelledIn(row: Pinned<FileRow>, range: [u32, u32]): Lasting<Pinned<SpelledModule>[]> {
  return subarray(row.spellings.room, range[0], range[1]);
}

function addSeenNamespaces(file: Pinned<FileRow>, seen: Pinned<Vec<ModuleRef>>): void {
  seen.add(file.namespaceValues.all());
  const all = file.sites.all();
  for (const [site, answer] of all) {
    if (site.kind === ImportSiteKindTag.ImportCall && answer.kind === StoredSiteAnswerKind.Module) {
      const module = answer.value;
      seen.push(module);
    } else if (site.kind === ImportSiteKindTag.ImportCall && answer.kind === StoredSiteAnswerKind.Candidates) {
      const range = answer.value;
      for (const item of spelledIn(file, range)) seen.push(item.module);
    }
  }
  for (const export_ of file.exports.all()) {
    const binding = export_.binding;
    if (binding.kind === ExportBindingKind.Namespace) seen.push(binding.module);
  }
}

export function moduleGraphKind(self: ModuleGraph, file: FileId): ModuleKind {
  return moduleGraphRow(self, file).interop.kind;
}

export function moduleGraphInterop(self: ModuleGraph, module: ModuleRef): Interop {
  switch (module.kind) {
    case ModuleRefKind.File: {
      const file = module.value;
      return moduleGraphRow(self, file).interop;
    }
    case ModuleRefKind.Inner:
      return INTEROP_INNER_MODULE;
    case ModuleRefKind.Facade: {
      const file = module.value;
      if (self.commonjsExports.hasCapturingFacade(file))
        return new Interop(
          INTEROP_ES_MODULE.kind,
          moduleGraphRow(self, file).interop.exportRule,
          INTEROP_ES_MODULE.requireResult,
          INTEROP_ES_MODULE.loaderReturnsNamespace,
        );
      return INTEROP_ES_MODULE;
    }
    case ModuleRefKind.Check:
      return INTEROP_ES_MODULE;
    case ModuleRefKind.Runtime:
      return INTEROP_RUNTIME;
    case ModuleRefKind.External: {
      const kind = moduleGraphExternalKind(self, module);
      return Interop.ofExternal(kind ?? ExternalKind.UncompiledCode);
    }
  }
}

export function moduleGraphImportersOfUncompiledCode(self: ModuleGraph): Vec<FileId> {
  const all = self.externalKinds.all();
  const importers = pinned(new Vec<u32>());
  for (const item of all) {
    const kind = item[1];
    if (kind !== ExternalKind.UncompiledCode) continue;
    importers.push(item[0][0]);
  }
  sharedSortUnstable<FileId>(importers.all(), u32Cmp);
  importers.dedup((x, y) => x === y);
  return importers.moved();
}

export function moduleGraphExternalKind(self: ModuleGraph, module: ModuleRef): ExternalKind | null {
  if (module.kind !== ModuleRefKind.External) return null;
  let key: [FileId, u32];
  key = externalKey([module.importer, module.specifier]);
  const kinds = self.externalKinds;
  const index = searchBy(kinds.all(), x => {
    const externalKey2 = externalKey(x[0]);
    const x2 = externalKey2[1];
    const keyX = key[1];
    return fileIdCmp(externalKey2[0], key[0]) || orderOf(x2, keyX);
  });
  const result = index instanceof ThrownUsize ? null : index;
  return result !== null ? kinds.room[result][1] : null;
}

export function moduleGraphRequests(self: ModuleGraph, file: FileId): Lasting<Pinned<ModuleRequest>[]> {
  return moduleGraphRow(self, file).requests.all();
}

export function moduleGraphSiteAnswer(self: ModuleGraph, file: FileId, site: ImportSiteKind): SiteAnswer {
  "use inline";
  const answer = moduleGraphFindSiteAnswer(self, file, site);
  return answer!;
}

export function moduleGraphFindSiteAnswer(self: ModuleGraph, file: FileId, site: ImportSiteKind): SiteAnswer | null {
  const row = moduleGraphFindRow(self, file);
  if (row === null) return null;
  const sites = row.sites;
  const index = searchBy(sites.all(), x => importSiteKindCmp(x[0], site));
  if (!!(index instanceof ThrownUsize)) return null;
  const x = sites.room[index][1];
  let siteAnswer: SiteAnswer;
  switch (x.kind) {
    case StoredSiteAnswerKind.Module: {
      const module = x.value;
      siteAnswer = { kind: SiteAnswerKind.Module, value: module };
      break;
    }
    case StoredSiteAnswerKind.AllModules:
      siteAnswer = { kind: SiteAnswerKind.Computed, value: { kind: CandidatesKind.All } };
      break;
    case StoredSiteAnswerKind.Candidates: {
      const range = x.value;
      siteAnswer = { kind: SiteAnswerKind.Computed, value: { kind: CandidatesKind.Modules, value: spelledIn(row, range) } };
      break;
    }
    case StoredSiteAnswerKind.Failed: {
      const failure = x.value;
      siteAnswer = { kind: SiteAnswerKind.Failed, value: failure };
      break;
    }
    case StoredSiteAnswerKind.Erased:
      siteAnswer = { kind: SiteAnswerKind.Erased };
      break;
  }
  return siteAnswer;
}

export function moduleGraphImportBinding(self: ModuleGraph, file: FileId, symbol: SymbolId): ImportBinding {
  const imports = moduleGraphRow(self, file).imports;
  if (!(imports.length > 0 && imports.length > 0)) return { kind: ImportBindingKind.Local };
  const first = imports.room[0];
  const last = imports.room[imports.length - 1];
  if (symbolIdCmp(symbol, first[0]) < 0 || symbolIdCmp(symbol, last[0]) > 0) return { kind: ImportBindingKind.Local };
  const at = (symbol - first[0]) >>> 0;
  if (at < imports.length) {
    const import_ = imports.room[at][0];
    const binding = imports.room[at][1];
    if (import_ === symbol) return binding;
  }
  return find<SymbolId, ImportBinding>(imports.all(), symbol, u32Cmp) ?? { kind: ImportBindingKind.Local };
}

export function moduleGraphMemberBinding(self: ModuleGraph, file: FileId, member: ExprId): ImportBinding | null {
  const row = moduleGraphRow(self, file);
  const members = row.members;
  const index = searchBy(members.all(), x => exprIdCmp(x[0], member));
  if (!!(index instanceof ThrownUsize)) return null;
  const accessed = row.accessed.room[index][1];
  const isNamespace = accessed.isImported || moduleGraphInterop(self, accessed.module).kind !== ModuleKind.CommonJs;
  return isNamespace ? members.room[index][1] : null;
}

export function moduleGraphFindModuleAccessed(self: ModuleGraph, file: FileId, member: ExprId): ModuleRef | null {
  const accessed = moduleGraphRow(self, file).accessed;
  const index = searchBy(accessed.all(), x => exprIdCmp(x[0], member));
  if (!!(index instanceof ThrownUsize)) return null;
  return accessed.room[index][1].module;
}

export function moduleGraphFindStoredSite(self: ModuleGraph, file: FileId, key: SiteKey): Pinned<StoredSite> | null {
  const row = moduleGraphFindRow(self, file);
  if (row === null) return null;
  return find<SiteKey, Pinned<StoredSite>>(row.evaluatingSites.all(), key, siteKeyCmp);
}

export function moduleGraphHolders(self: ModuleGraph, file: FileId): Lasting<Pinned<Holder>[]> {
  return moduleGraphRow(self, file).holders.all();
}

export function moduleGraphLeaveOutFiles(
  self: ModuleGraph,
  files: Lasting<FileId[]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): void {
  for (const row of self.rows.all()) row.hasNoSideEffects = false;
  if (files.length === 0) {
    self.finishPlan(inParallel);
    return;
  }
  self.plan.reopen();
  self.placeholderFiles.become(moduleGraphFindPlaceholderFiles(self, files));
  moduleGraphPassRequestsThrough(self, files);
  self.leftOutFiles.become(vecOf(files.slice()));
  const syntheticExports = self.syntheticExports;
  const isLeftOut = (module: ModuleRef): boolean => isAmong(files, module);
  const leadsToLeftOutFile = (binding: ExportBinding): boolean => {
    switch (binding.kind) {
      case ExportBindingKind.Variable: {
        const symbol = binding.value;
        return isLeftOut({ kind: ModuleRefKind.File, value: symbol.file });
      }
      case ExportBindingKind.Synthetic: {
        const id = binding.value;
        return isLeftOut(syntheticExports.room[id].module);
      }
      case ExportBindingKind.Namespace:
        return isLeftOut(binding.module);
      case ExportBindingKind.Indirect:
        return isLeftOut(binding.module);
    }
    unreachable();
  };
  for (const row of self.rows.all()) {
    row.exports.retain(export_ => !leadsToLeftOutFile(export_.binding));
    row.requiredNames.retain(name => !isLeftOut(name.module));
  }
  for (const file of self.placeholderFiles.all()) {
    const index = self.rowByFile.room[file]!;
    const row = self.rows.room[index];
    row.exports.length = 0;
    row.requiredNames.length = 0;
  }
  const placeholderFiles = self.placeholderFiles;
  self.recordFiles.retain(
    file =>
      searchBy(files, x => fileIdCmp(x, file)) instanceof ThrownUsize ||
      !(searchBy(placeholderFiles.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize),
  );
  self.otherModules.retain(module => {
    if (module.kind === ModuleRefKind.External) {
      const importer = module.importer;
      return searchBy(files, x => fileIdCmp(x, importer)) instanceof ThrownUsize;
    }
    return true;
  });
  self.finishPlan(inParallel);
}

export function moduleGraphLimitRequests(self: ModuleGraph, keeps: (a: ModuleRef, b: Pinned<ModuleRequest>) => boolean): void {
  self.plan.reopen();
  for (const row of self.rows.all()) {
    const module: ModuleRef = { kind: ModuleRefKind.File, value: row.file };
    row.requests.retain(request => keeps(module, request));
    const requests = row.requests;
    row.requiredNames.retain(name => {
      return name.module.kind !== ModuleRefKind.External || requests.all().some(x => equalsModuleRef(x.target, name.module));
    });
  }
  const plan = self.plan;
  const innerModules = plan.innerModules();
  const innerModules2 = pinned(new Vec<ModuleRef>());
  innerModules2.reserve(innerModules.length);
  for (const innerModule of innerModules) innerModules2.push({ kind: ModuleRefKind.Inner, file: innerModule[0], callback: innerModule[1] });
  const moduleRefs = innerModules2.all();
  const moduleRequests = plan.innerRequests.all();
  const count = Math.min(moduleRefs.length, moduleRequests.length);
  for (let i = 0; i < count; i++) {
    const module = moduleRefs[i];
    const requests = moduleRequests[i];
    requests.retain(request => keeps(module, request));
  }
}

export function moduleGraphAddImports(self: ModuleGraph, imports: Lasting<[FileId, ModuleRef][]>): void {
  self.plan.reopen();
  for (const [importer, target] of imports) {
    const index = self.rowByFile.room[importer]!;
    const requests = self.rows.room[index].requests;
    const isAsked = (request: Pinned<ModuleRequest>): boolean =>
      equalsModuleRef(request.target, target) && request.kind === ModuleRequestKind.Import;
    if (!requests.all().some(x => isAsked(x))) requests.push(ModuleRequest.import(target));
  }
}

export function moduleGraphLeaveOutInnerModules(self: ModuleGraph, modules: Lasting<ModuleRef[]>): void {
  const leftOut = pinned(new Vec<[u32, u32]>());
  for (const module of modules) {
    const fileId: [FileId, FnId] | null = module.kind === ModuleRefKind.Inner ? [module.file, module.callback] : null;
    if (fileId === null) continue;
    leftOut.push(fileId);
  }
  sharedSortUnstable2<u32, u32>(leftOut.all(), u32Cmp, u32Cmp);
  moduleGraphLimitRequests(self, (given, request) => {
    const target = request.target;
    if (target.kind === ModuleRefKind.Inner) {
      const { file, callback } = target;
      return searchBy(leftOut.all(), x => fileIdCmp(x[0], file) || fnIdCmp(x[1], callback)) instanceof ThrownUsize;
    }
    return true;
  });
  self.leftOutInnerModules.become(leftOut);
}

function moduleGraphFindPlaceholderFiles(self: ModuleGraph, leftOutFiles: Lasting<FileId[]>): Vec<FileId> {
  const rowOf = (file: FileId): u32 | null => (file < self.rowByFile.length ? self.rowByFile.room[file] : null);
  const each = pinned(new Vec<u32>());
  const imported = pinned(vecOf(madeTimes(self.rows.length, (): Pinned<Vec<u32>> => each.clone())));
  const all = self.rows.all();
  const innerModules = self.plan.innerModules();
  const moduleRequests = self.plan.innerRequests.all();
  const count = Math.min(innerModules.length, moduleRequests.length);
  for (const item of all) {
    const { file: importer, requests } = item;
    const importer2 = rowOf(importer);
    if (importer2 === null) continue;
    const moduleRequests = requests.all();
    const list = imported.room[importer2];
    for (const moduleRequest of moduleRequests) {
      if (moduleRequest.kind !== ModuleRequestKind.Import) continue;
      const target = moduleRequest.target;
      const x = target.kind === ModuleRefKind.File ? rowOf(target.value) : null;
      if (x === null) continue;
      list.push(x);
    }
  }
  for (let i = 0; i < count; i++) {
    const importer = innerModules[i][0];
    const requests = moduleRequests[i];
    const importer2 = rowOf(importer);
    if (importer2 === null) continue;
    const moduleRequests2 = requests.all();
    const list = imported.room[importer2];
    for (const item of moduleRequests2) {
      if (item.kind !== ModuleRequestKind.Import) continue;
      const target = item.target;
      const x = target.kind === ModuleRefKind.File ? rowOf(target.value) : null;
      if (x === null) continue;
      list.push(x);
    }
  }
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(imported.all());
  const hasFileThatRuns = pinned(vecOf(filled(components.length, false)));
  const fileRows = self.rows.all();
  const componentOfAll = componentOf.all();
  const count2 = Math.min(fileRows.length, componentOfAll.length);
  for (let i = 0; i < count2; i++) {
    const row = fileRows[i];
    const component = componentOfAll[i];
    hasFileThatRuns.room[component] ||= searchBy(leftOutFiles, x => fileIdCmp(x, row.file)) instanceof ThrownUsize;
  }
  const isOnCycleWithFileThatRuns = (given: FileId): boolean => {
    const row = rowOf(given);
    return row !== null && hasFileThatRuns.room[componentOf.room[row]];
  };
  const vec = pinned(new Vec<u32>());
  for (const leftOutFile of leftOutFiles) {
    if (!isOnCycleWithFileThatRuns(leftOutFile)) continue;
    vec.push(leftOutFile);
  }
  return vec.moved();
}

export function moduleGraphIsPlaceholder(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return self.placeholderFiles.length !== 0 && !(searchBy(self.placeholderFiles.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
}

/** For each file that passes its requests on to its importers, the requests that its imports lead to, each once, in the order of a depth-first search. */
function moduleGraphFindForwardedRequests(
  self: ModuleGraph,
  leftOutFiles: Lasting<FileId[]>,
): Pinned<HashMap<FileId, Pinned<Vec<Pinned<ModuleRequest>>>, typeof OfFileId>> {
  const isLeftOut = (file: FileId): boolean => !(searchBy(leftOutFiles, x => fileIdCmp(x, file)) instanceof ThrownUsize);
  const hasRow = (file: FileId): boolean => file < self.rowByFile.length && self.rowByFile.room[file] !== null;
  const files = pinned(new Vec<u32>());
  for (const leftOutFile of leftOutFiles) {
    if (!(hasRow(leftOutFile) && !moduleGraphIsPlaceholder(self, leftOutFile))) continue;
    files.push(leftOutFile);
  }
  const all = files.all();
  const count = all.length;
  const map = pinned(HashMap.default2<FileId, u32, typeof OfFileId>(OfFileId));
  for (let i = 0; i < count; i++) {
    const k = all[i];
    map.insert(k, i);
  }
  const nodeOf = (request: Pinned<ModuleRequest>): u32 | null => {
    const target = request.target;
    if (target.kind === ModuleRefKind.File) {
      const target2 = target.value;
      return map.get(target2);
    }
    return null;
  };
  const imports = (file: FileId): Lasting<Pinned<ModuleRequest>[]> => {
    const moduleRequests = moduleGraphRequests(self, file);
    const vec = pinned(new Vec<Pinned<ModuleRequest>>());
    for (const moduleRequest of moduleRequests) {
      if (moduleRequest.kind !== ModuleRequestKind.Import) continue;
      vec.push(moduleRequest);
    }
    return vec.all();
  };
  const filesAll = files.all();
  const edges = pinned(new Vec<Pinned<Vec<u32>>>());
  edges.reserve(filesAll.length);
  for (const item of filesAll) {
    const left = imports(item);
    const edges2 = pinned(new Vec<u32>());
    for (const item of left) {
      const node = nodeOf(item);
      if (node === null) continue;
      edges2.push(node);
    }
    sharedSortUnstable6<u32>(edges2.all());
    edges2.dedup((x, y) => x === y);
    edges.push(edges2);
  }
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
  const each = pinned(new Vec<Pinned<ModuleRequest>>());
  const passedOn = pinned(
    vecOf(madeTimes(files.length, (): Pinned<Vec<Pinned<ModuleRequest>>> => vecOf(each.all().map(x => pinned(x.copy()))))),
  );
  const pending = pinned(new Vec<Pinned<ModuleRequest>>());
  // A component comes after those that it imports, so only a file of the same component has no list yet.
  for (const component of components.all()) {
    for (const node of component.all()) {
      const found = pinned(new Vec<Pinned<ModuleRequest>>());
      const met = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
      const seen = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
      seen.insert(node);
      const left = imports(files.room[node]);
      for (let i = left.length - 1; i >= 0; i--) pending.push(left[i]);
      while (pending.length > 0) {
        const request = pending.pop();
        const next = nodeOf(request);
        if (next !== null && componentOf.room[next] === componentOf.room[node]) {
          if (seen.insert(next)) {
            const left = imports(files.room[next]);
            for (let i = left.length - 1; i >= 0; i--) pending.push(left[i]);
          }
        } else if (next !== null) {
          for (const item of passedOn.room[next].all()) {
            if (!met.insert(item.target)) continue;
            found.push(item.copy());
          }
        } else {
          const target = request.target;
          if (target.kind === ModuleRefKind.External && isLeftOut(target.importer)) continue;
          if (met.insert(request.target))
            found.push(
              new ModuleRequest(
                request.target,
                request.phase,
                /* isStarExport */ false,
                /* isDynamicStarExport */ false,
                request.kind,
                NO_STAR_PLACE,
              ),
            );
        }
      }
      passedOn.room[node] = found;
    }
  }
  const all2 = files.all();
  const moduleRequests = passedOn.all();
  const count2 = Math.min(all2.length, moduleRequests.length);
  const map2 = pinned(HashMap.default2<FileId, Pinned<Vec<Pinned<ModuleRequest>>>, typeof OfFileId>(OfFileId));
  for (let i = 0; i < count2; i++) {
    const k = all2[i];
    const v = moduleRequests[i];
    map2.insert(k, v);
  }
  return map2;
}

function moduleGraphPassRequestsThrough(self: ModuleGraph, leftOutFiles: Lasting<FileId[]>): void {
  const isLeftOut = (file: FileId): boolean => !(searchBy(leftOutFiles, x => fileIdCmp(x, file)) instanceof ThrownUsize);
  const passedOnBy = moduleGraphFindForwardedRequests(self, leftOutFiles);
  const keyOf2 = (request: Pinned<ModuleRequest>): [ModuleRef, int] => {
    const kind = request.kind;
    return [request.target, kind];
  };
  const lists = pinned(roomy<Pinned<Vec<Pinned<ModuleRequest>>>>(self.rows.length + self.plan.innerRequests.length));
  const all = self.rows.all();
  const moduleRequests = self.plan.innerRequests.all();
  const count = all.length;
  const count2 = count + moduleRequests.length;
  for (let i = 0; i < count2; i++) {
    const written = i < count ? all[i].requests : moduleRequests[i - count];
    const passedOn = pinned(roomy<Pinned<ModuleRequest>>(written.length));
    // The places of the requests, kept from the first file on that is left out.
    let places: Pinned<HashMap<[ModuleRef, int], usize, typeof OfModuleRefAndInt>> | null = null;
    for (const request of written.all()) {
      const request2 = pinned(request.copy());
      const target = request2.target;
      switch (target.kind) {
        case ModuleRefKind.File: {
          const target2 = target.value;
          if (isLeftOut(target2) && request2.kind === ModuleRequestKind.Require) continue;
          break;
        }
        case ModuleRefKind.Inner: {
          const target2 = target.file;
          if (isLeftOut(target2) && request2.kind === ModuleRequestKind.Require) continue;
          break;
        }
        case ModuleRefKind.External:
          if (isLeftOut(target.importer)) continue;
          break;
      }
      const target2 = request2.target;
      if (target2.kind === ModuleRefKind.File) {
        const target = target2.value;
        const more = passedOnBy.get(target);
        if (more !== null) {
          if (places === null) {
            const places2 = pinned(HashMap.default2<[ModuleRef, int], usize, typeof OfModuleRefAndInt>(OfModuleRefAndInt));
            const moduleRequests = passedOn.all();
            for (let place = 0; place < moduleRequests.length; place++) {
              const request = moduleRequests[place];
              places2.findOrInsert(keyOf2(request), place);
            }
            places = places2;
          }
          for (const request of more.all()) {
            const request2 = pinned(request.copy());
            places.findOrInsertWith(keyOf2(request2), () => {
              passedOn.push(request2.copy());

              return passedOn.length - 1;
            });
          }
          continue;
        }
      }
      const places2 = places;
      if (places2 === null) {
        passedOn.push(request2.copy());
        continue;
      }
      const k = keyOf2(request2);
      const x = places2.lookUp(k);
      if (x !== undefined) {
        const place = x;
        const earlier = passedOn.room[place];
        earlier.isStarExport ||= request2.isStarExport;
        earlier.starPlace = Math.min(earlier.starPlace, request2.starPlace);
        earlier.isDynamicStarExport ||= request2.isDynamicStarExport;
      } else {
        places2.insert(keyOf2(request2), passedOn.length);
        passedOn.push(request2.copy());
      }
    }
    lists.push(passedOn);
  }
  let lists2 = vecOf(lists.all()).all();
  for (const row of self.rows.all()) {
    const left = lists2;
    if (left.length === 0) break;
    lists2 = subarray(left, 1);
    const requests = left[0];
    row.requests.become(requests);
  }
  self.plan.innerRequests.become(vecOf(lists2.slice()));
}

export function moduleGraphIsLeftOut(self: ModuleGraph, module: ModuleRef): boolean {
  let isInnerLeftOut: boolean;
  if (module.kind === ModuleRefKind.Inner) {
    const { file, callback } = module;
    const leftOut = self.leftOutInnerModules;
    isInnerLeftOut = !(searchBy(leftOut.all(), x => fileIdCmp(x[0], file) || fnIdCmp(x[1], callback)) instanceof ThrownUsize);
  } else {
    isInnerLeftOut = false;
  }
  return isInnerLeftOut || isAmong(self.leftOutFiles.all(), module);
}

export function moduleGraphLimitExports(
  self: ModuleGraph,
  inParallel: (a: usize, b: (a: usize) => void) => void,
  findUse: (a: FileId, b: Pinned<ModuleExport>) => ExportUse,
): void {
  const count = Math.trunc((self.rows.length + ROWS_IN_A_TASK - 1) / ROWS_IN_A_TASK);
  const tasks = pinned(new Vec<Lasting<Pinned<FileRow>[]>>());
  tasks.reserve(count);
  for (let i = 0; i < count; i++) {
    tasks.push(subarray(self.rows.room, i * ROWS_IN_A_TASK, Math.min(i * ROWS_IN_A_TASK + ROWS_IN_A_TASK, self.rows.length)));
  }
  forEachMut<Lasting<Pinned<FileRow>[]>>(tasks.all(), inParallel, rows => {
    for (const row of rows.value) retainUsedExports(row.exports, row.file, findUse);
  });
  self.commonjsExports.retainUsedFacadeExports(findUse);
}

const ROWS_IN_A_TASK: usize = 128;

export function moduleGraphImportBindings(self: ModuleGraph, file: FileId): Lasting<[SymbolId, ImportBinding][]> {
  return moduleGraphRow(self, file).imports.all();
}

export function moduleGraphJsxBindings(self: ModuleGraph, file: FileId): Lasting<[JsxImport, ImportBinding][]> {
  return moduleGraphRow(self, file).jsx.all();
}

export function moduleGraphExports(self: ModuleGraph, file: FileId): Lasting<Pinned<ModuleExport>[]> {
  return moduleGraphRow(self, file).exports.all();
}

export function moduleGraphAmbiguousNames(self: ModuleGraph, file: FileId): Lasting<SemaAtom[]> {
  return moduleGraphRow(self, file).ambiguousNames.all();
}

export function moduleGraphFindExport(self: ModuleGraph, module: ModuleRef, name: SemaAtom, atoms: Pinned<Interner>): ExportLookup {
  if (module.kind !== ModuleRefKind.File) return { kind: ExportLookupKind.Unknown };
  const file = module.value;
  const row = moduleGraphRow(self, file);
  if (!row.interop.hasExportTable()) return { kind: ExportLookupKind.Unknown };
  const exports = row.exports;
  const nameBytes = atoms.bytes(name);
  const position = searchBy(exports.all(), export_ => orderUtf16(atoms.bytes(export_.name), nameBytes));
  if (position instanceof ThrownUsize) moduleGraphAssertListsExportIfItHasIt(self, row.file, name);
  let e: ThrownUsize;
  let result: Pinned<ModuleExport> | ThrownUsize;
  if (position instanceof ThrownUsize) {
    e = position;
    result = e;
  } else {
    result = exports.room[position].copy();
  }
  if (!(result instanceof ThrownUsize)) {
    const export_ = pinned(result.copy());
    if (export_.canBeAmbiguous) return { kind: ExportLookupKind.Unknown };
  }
  if (!(result instanceof ThrownUsize)) {
    const export_ = pinned(result.copy());
    return { kind: ExportLookupKind.Found, value: export_.binding };
  }
  if (result instanceof ThrownUsize && name === esModule) return { kind: ExportLookupKind.Unknown };
  if (result instanceof ThrownUsize && row.hasDynamicNames && name !== KNOWN_default) return { kind: ExportLookupKind.Unknown };
  return { kind: ExportLookupKind.Absent };
}

export function moduleGraphTakesExportFromStar(self: ModuleGraph, file: FileId, name: SemaAtom, atoms: Pinned<Interner>): boolean {
  const exports = moduleGraphRow(self, file).exports;
  const nameBytes = atoms.bytes(name);
  const position = searchBy(exports.all(), export_ => orderUtf16(atoms.bytes(export_.name), nameBytes));
  return !(position instanceof ThrownUsize) && exports.room[position].isFromStarExport;
}

export function moduleGraphListsExport(self: ModuleGraph, module: ModuleRef, name: SemaAtom, atoms: Pinned<Interner>): boolean {
  if (module.kind !== ModuleRefKind.File) return false;
  const file = module.value;
  const row = moduleGraphRow(self, file);
  const nameBytes = atoms.bytes(name);
  const compare = (export_: Pinned<ModuleExport>): int => orderUtf16(atoms.bytes(export_.name), nameBytes);
  const isListed = row.interop.hasExportTable() && !(searchBy(row.exports.all(), compare) instanceof ThrownUsize);
  if (!isListed) moduleGraphAssertListsExportIfItHasIt(self, file, name);
  return isListed;
}

export function moduleGraphLeavesOutStarNames(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return !(searchBy(self.starNamesLeftOut.files.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
}

function moduleGraphAssertListsExportIfItHasIt(self: ModuleGraph, file: FileId, name: SemaAtom): void {
  if (!(!self.starNamesLeftOut.names.has(name) || !moduleGraphLeavesOutStarNames(self, file))) unreachable();
}

export function moduleGraphRequiredNames(self: ModuleGraph, file: FileId): Lasting<Pinned<RequiredName>[]> {
  return moduleGraphRow(self, file).requiredNames.all();
}

export function moduleGraphNamespaceValues(self: ModuleGraph, file: FileId): Lasting<ModuleRef[]> {
  return moduleGraphRow(self, file).namespaceValues.all();
}

export function moduleGraphNamesSearchedBehindStars(self: ModuleGraph, file: FileId): Lasting<[FileId, SemaAtom][]> {
  return moduleGraphRow(self, file).namesSearchedBehindStars.all();
}

export function moduleGraphHoldsMockInVariable(self: ModuleGraph, file: FileId): boolean {
  const fileKind = moduleGraphKind(self, file);
  const isFileOfProgram =
    fileKind === ModuleKind.SourceText
      ? self.isCodeOfProgram({ kind: ModuleRefKind.File, value: file })
      : fileKind === ModuleKind.CommonJs || fileKind === ModuleKind.Data;
  return isFileOfProgram && !moduleGraphIsLibrary(self, file) && self.isNamedByMock({ kind: ModuleRefKind.File, value: file });
}

export function moduleGraphFilesNamedByStars(self: ModuleGraph, file: FileId): Lasting<FileId[]> {
  return moduleGraphRow(self, file).namedByStars.all();
}

export function moduleGraphIsBroughtByStar(self: ModuleGraph, file: FileId, name: SemaAtom): boolean {
  const names = moduleGraphRow(self, file).namesFromStars;
  return !(searchBy(names.all(), x => orderOf(x, name)) instanceof ThrownUsize);
}

export function moduleGraphUnlistedStarsThatBring(self: ModuleGraph, file: FileId, name: SemaAtom): Lasting<[SemaAtom, FileId][]> {
  const names = moduleGraphRow(self, file).namesOfUnlistedStars;
  const start = partitionPoint(names.room, 0, names.length, it => it[0] < name);
  const end = partitionPoint(names.room, 0, names.length, it => it[0] <= name);
  return subarray(names.room, start, end);
}

export function moduleGraphFindWhatHandsOnNames(self: ModuleGraph, file: FileId, name: SemaAtom): [ModuleRef, SemaAtom] | null {
  const handedOn = moduleGraphRow(self, file).handedOn;
  const at = searchBy(handedOn.all(), x => {
    return orderOf(x[0], name);
  });
  const result = at instanceof ThrownUsize ? null : at;
  if (result === null) return null;
  return handedOn.room[result][1];
}

export function moduleGraphMockedLibraryModules(self: ModuleGraph): Lasting<RuntimeModule[]> {
  return self.mockedLibraryModules.all();
}

export function moduleGraphIsLaidOnObjectPrototype(self: ModuleGraph, name: Bytes): boolean {
  "use inline";
  const laid = self.namesLaidOnObjectPrototype;
  return !(searchBy(laid.all(), laid => orderOfBytes(laid, name)) instanceof ThrownUsize);
}

export function moduleGraphFoldersOfDatabases(self: ModuleGraph): Lasting<FileId[]> {
  return self.foldersOfDatabases.all();
}

export function moduleGraphFormsRequireChecksFirst(self: ModuleGraph, module: ModuleRef): Lasting<[FileId, FileId][]> {
  if (module.kind !== ModuleRefKind.File) return [];
  const file = module.value;
  const forms = self.formsRequireChecksFirst;
  const start = partitionPoint(forms.room, 0, forms.length, entry => fileIdCmp(entry[0], file) < 0);
  const count = partitionPoint(forms.room, start, forms.length, entry => entry[0] === file);
  return subarray(forms.room, start, start + count);
}

export function moduleGraphIsModuleForm(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return !(searchBy(self.moduleForms, x => fileIdCmp(x, file)) instanceof ThrownUsize);
}

export function moduleGraphIsEveryExportAskedFor(self: ModuleGraph, module: ModuleRef): boolean {
  const isLeftToLoader = (file: FileId): boolean => {
    const row = moduleGraphFindRow(self, file);
    return row !== null && row.isLeftToLoader;
  };
  return self.mayBeEvicted(module) || self.isNamedByCopies(module) || (module.kind === ModuleRefKind.File && isLeftToLoader(module.value));
}

export function moduleGraphSyntheticExport(self: ModuleGraph, id: SyntheticExportId): SyntheticExport {
  return self.syntheticExports.room[id];
}

export function moduleGraphSyntheticExports(self: ModuleGraph): Lasting<SyntheticExport[]> {
  return self.syntheticExports.all();
}

export function moduleGraphErrors(self: ModuleGraph): Lasting<Pinned<ModuleFailure>[]> {
  return self.errors.all();
}

export function moduleGraphFailure(self: ModuleGraph, id: ModuleFailureId): Pinned<ModuleFailure> {
  return self.failures.room[id];
}

export function moduleGraphFailures(self: ModuleGraph): Lasting<Pinned<ModuleFailure>[]> {
  return self.failures.all();
}

export function moduleGraphLoadFailure(self: ModuleGraph, file: FileId): ModuleFailureId | null {
  "use inline";
  return find<FileId, ModuleFailureId>(self.loadFailures.all(), file, u32Cmp);
}

export function moduleGraphIsFoundByComputedNamesAlone(self: ModuleGraph, file: FileId): boolean {
  const row = moduleGraphFindRow(self, file);
  if (row === null) return false;
  const isFileOfProgram = row.interop.kind === ModuleKind.Data || self.isCodeOfProgram({ kind: ModuleRefKind.File, value: file });
  const isNamed = file < self.filesThatSitesName.length ? self.filesThatSitesName.room[file] : null;
  return isFileOfProgram && isNamed !== null && !isNamed;
}

export function moduleGraphFindFilesNamedByLoadSites(self: ModuleGraph): Vec<FileId> {
  const named = pinned(new Vec<ModuleRef>());
  for (const row of self.rows.all()) {
    const importSiteKinds = row.sites.all();
    for (const [site, answer] of importSiteKinds) {
      if (!(site.kind === ImportSiteKindTag.RequireResolve || site.kind === ImportSiteKindTag.ImportMetaResolve)) {
        switch (answer.kind) {
          case StoredSiteAnswerKind.Module: {
            const module = answer.value;
            named.push(module);
            break;
          }
          case StoredSiteAnswerKind.Candidates: {
            const range = answer.value;
            for (const item of spelledIn(row, range)) named.push(item.module);
            break;
          }
          case StoredSiteAnswerKind.AllModules:
          case StoredSiteAnswerKind.Failed:
          case StoredSiteAnswerKind.Erased:
            break;
        }
      }
    }
  }
  const moduleRefs = named.all();
  const files = pinned(new Vec<u32>());
  for (const moduleRef of moduleRefs) {
    const fileId = moduleRef.kind === ModuleRefKind.File ? moduleRef.value : null;
    if (fileId === null) continue;
    files.push(fileId);
  }
  sortPart(files.room, 0, files.length, (x, y) => fileIdCmp(x, y));
  files.dedup((x, y) => x === y);
  return files.moved();
}

export function moduleGraphRecordFiles(self: ModuleGraph): Lasting<FileId[]> {
  return self.recordFiles.all();
}

export function moduleGraphHasRecord(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  const x = file < self.rowByFile.length ? self.rowByFile.room[file] : undefined;
  if (x !== undefined && x !== null) return true;
  return false;
}

function moduleGraphIsLibrary(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return moduleGraphRow(self, file).isLibrary;
}

export function moduleGraphHasNoSideEffects(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return moduleGraphRow(self, file).hasNoSideEffects;
}

export function moduleGraphHasDynamicNames(self: ModuleGraph, file: FileId): boolean {
  "use inline";
  return moduleGraphRow(self, file).hasDynamicNames;
}

export function moduleGraphFinish(self: ModuleGraph): ModuleGraph {
  removeUnreadDataExports(self.rows.all());
  self.dataLinkedByNamesAlone = listDataLinkedByNamesAlone(self.rows.all(), self.formsRequireChecksFirst.all());
  const namedMembers = pinned(new Vec<[[ModuleRef, u32], NamedMember<ImportBinding>]>());
  const seenNamespaces = pinned(new Vec<ModuleRef>());
  const all = self.rows.all();
  for (let index = 0; index < all.length; index++) {
    const row = all[index];
    namedMembers.add(row.namedMembers.all());
    row.namedMembers.length = 0;
    addSeenNamespaces(row, seenNamespaces);
    sharedSortUnstableByKey(
      row.sites.all(),
      given => {
        const kind = given[0];
        return kind;
      },
      importSiteKindCmp,
    );
    self.rowByFile.room[row.file] = index as u32 | null;
    row.accessed.all();
  }
  const fileRows = self.rows.all();
  const vec = pinned(new Vec<u32>());
  vec.reserve(fileRows.length);
  for (const fileRow of fileRows) vec.push(fileRow.file);
  self.recordFiles.become(vec);
  const moduleRefs = namedMembers.all();
  const map = pinned(HashMap.default2<[ModuleRef, SemaAtom], NamedMember<ImportBinding>, typeof OfModuleRefAndU32>(OfModuleRefAndU32));
  for (const [k, v] of moduleRefs) map.insert(k, v);
  self.plan.namedMembers.become(map);
  const syntheticExports = self.syntheticExports.all();
  const count = syntheticExports.length;
  const map2 = pinned(HashMap.default2<[ModuleRef, SemaAtom], SyntheticExportId, typeof OfModuleRefAndU32>(OfModuleRefAndU32));
  for (let i = 0; i < count; i++) {
    const export_ = syntheticExports[i];
    const k = export_.module;
    map2.insert([k, export_.name], i);
  }
  self.plan.variables.become(map2);
  for (const module of seenNamespaces.all()) self.setNamespaceIsSeen(module);
  const externalKinds = self.externalKinds;
  sharedSortUnstableByKey<[[FileId, SemaAtom], ExternalKind], [FileId, u32]>(
    externalKinds.all(),
    entry => externalKey(entry[0]),
    fileIdAndU32CmpOrd2,
  );
  sortPart(self.mockedLibraryModules.room, 0, self.mockedLibraryModules.length, (x, y) => runtimeModuleCmp(x, y));
  self.mockedLibraryModules.dedup((x, y) => x === y);
  self.moduleForms = moduleGraphListModuleForms(self);
  self.settleHolders();
  return self;
}

function moduleGraphListModuleForms(self: ModuleGraph): Lasting<FileId[]> {
  const isKind = (file: FileId, kind: ModuleKind): boolean => {
    const row = moduleGraphFindRow(self, file);
    return row !== null && row.interop.kind === kind;
  };
  const all = self.formsRequireChecksFirst.all();
  const forms = pinned(new Vec<u32>());
  for (const item of all) {
    if (!(isKind(item[0], ModuleKind.CommonJs) && isKind(item[1], ModuleKind.SourceText))) continue;
    forms.push(item[1]);
  }
  sortPart(forms.room, 0, forms.length, (x, y) => fileIdCmp(x, y));
  forms.dedup((x, y) => x === y);
  return forms.all();
}

export function moduleGraphFindRow(self: ModuleGraph, file: FileId): Pinned<FileRow> | null {
  "use inline";
  const index = file < self.rowByFile.length ? self.rowByFile.room[file] : null;
  if (index === null) return null;
  return self.rows.room[index];
}

export function moduleGraphRow(self: ModuleGraph, file: FileId): Pinned<FileRow> {
  "use inline";
  return moduleGraphFindRow(self, file)!;
}

export function find_SymU32(entries: Lasting<[Sym, u32][]>, key: Sym): u32 | null {
  const at = searchBy(entries, x => symCmp(x[0], key));
  if (!!(at instanceof ThrownUsize)) return null;
  return entries[at][1];
}
