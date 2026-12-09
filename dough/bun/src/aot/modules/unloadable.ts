"use on demand";
"use among threads";
import { Ref, isSomeAnd } from "../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim } from "../../../rust/pointers.ts";
import { Pulled, Vec, filled, madeTimes, mappedList, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { subarray, swap } from "dough";
import { isNameOfText } from "../module-keys.ts";
import { SourceKindTag, parsedSource } from "../load/sources.ts";
import { ExportStatement, NO_STAR_PLACE, RequiredName } from "./bindings.ts";
import {
  FailureEffect,
  FailureOrder,
  type ModuleFailureKind,
  ModuleFailureKindTag,
  type PendingFailure,
  SitePartKind,
  WrittenPart,
  equalsSitePart,
  withReasonOfModuleFailureKind,
} from "./failures.ts";
import { type FileImports, type ImportedItem, ImportedItemKind, findSpecifierOfSite } from "./imports.ts";
import type { BindInput } from "./index.ts";
import { type ModuleRef, ModuleRefKind, OfModuleRef, equalsModuleRef } from "./plan.ts";
import { type FileScan, RequestDraft, type ScannedSite, ScannedSiteKind, type Scans, importPhase, isJsxSite } from "./requests.ts";
import { findModulesNamedByMocks } from "./test-run-evictions.ts";
import { ImportPhase, ModuleKind } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_default, atomIsSome } from "../../sema/atom.ts";
import { type Decl, DeclKind } from "../../sema/bind/index.ts";
import { type Binding, BindingTag, equalsBinding } from "../../sema/bind/runtime.ts";
import { type ExportSpecId, importSpecIdFrom } from "../../sema/hir.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag } from "../../sema/import-sites.ts";
import { isLoadFoundLate } from "../../sema/import-sites/call-sites.ts";
import { type FileId, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import { CodeFailure } from "../../sema/resolve/code.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

export class UnloadableModule implements Value {
  constructor(
    readonly file: FileId,
    readonly importer: FileId,
    readonly order: FailureOrder,
    readonly through: FileId | null,
  ) {}
}

function failsLoad(pending: Pinned<PendingFailure>, takesLinkFailures: boolean): boolean {
  const kind = pending.failure.kind;
  let isFoundAtLoad: boolean;
  switch (kind.kind) {
    case ModuleFailureKindTag.Unresolved:
    case ModuleFailureKindTag.NotAProgram:
      isFoundAtLoad = true;
      break;
    case ModuleFailureKindTag.ExportNotFound:
    case ModuleFailureKindTag.ExportAmbiguous:
      isFoundAtLoad = takesLinkFailures;
      break;
    case ModuleFailureKindTag.UnresolvedAtLoad:
    case ModuleFailureKindTag.ExportMayBeAbsent:
      isFoundAtLoad = false;
      break;
  }
  return isFoundAtLoad && !pending.failure.isRefusalOfCompiler() && pending.failure.effect() === FailureEffect.StopsBuild;
}

function findMissingName(kind: ModuleFailureKind): Pinned<RequiredName> | null {
  switch (kind.kind) {
    case ModuleFailureKindTag.ExportNotFound:
      return RequiredName.new(kind.exporter, kind.name);
    case ModuleFailureKindTag.ExportAmbiguous:
      return RequiredName.new(kind.exporter, kind.name);
    case ModuleFailureKindTag.Unresolved:
    case ModuleFailureKindTag.UnresolvedAtLoad:
    case ModuleFailureKindTag.NotAProgram:
    case ModuleFailureKindTag.ExportMayBeAbsent:
      return null;
  }
}

/** The statement that exports the name that is not found, under another name or its own. */
function findFailingExportStatement(
  input: Pinned<BindInput>,
  scan: Pinned<FileScan>,
  pending: Pinned<PendingFailure>,
): ExportStatement | null {
  const { order, failure } = pending;
  const files = input.files;
  if (failure.kind.kind !== ModuleFailureKindTag.ExportNotFound) return null;
  const hir = files.hir(failure.importer);
  const bound = files.bound(failure.importer);
  const failureSite = failure.site;
  const part = order.part;
  let item: ExportSpecId;
  if (failureSite.kind === ImportSiteKindTag.ExportFrom && part.kind === SitePartKind.Name) {
    const export_ = failureSite.value;
    const place = part.value;
    item = (hir.exports[export_].items.start + place) >>> 0;
  } else {
    if (failureSite.kind === ImportSiteKindTag.Import && input.typescriptDropsAbsentExports && !hir.isJs) return null;
    if (failureSite.kind === ImportSiteKindTag.Import) {
      const import_ = failureSite.value;
      const import2 = hir.imports[import_];
      let default_: [Decl, ImportedItem] | null;
      if (atomIsSome(import2.default_)) {
        const start = import2.defaultPos;
        const importedItem: ImportedItem = {
          kind: ImportedItemKind.Name,
          name: KNOWN_default,
          part: { kind: SitePartKind.Name, value: 0 },
          range: [start, (start + (files.atoms.bytes(import2.default_).length >>> 0)) >>> 0],
        };
        default_ = [{ kind: DeclKind.ImportDefault, value: import_ }, importedItem];
      } else {
        default_ = null;
      }
      let namespace: [Decl, ImportedItem] | null;
      if (atomIsSome(import2.namespace)) {
        const importedItem: ImportedItem = { kind: ImportedItemKind.Namespace, value: importPhase(hir, import_) };
        namespace = [{ kind: DeclKind.ImportNamespace, value: import_ }, importedItem];
      } else {
        namespace = null;
      }
      const from = import2.named.start;
      const end = (import2.named.start + import2.named.len) >>> 0;
      const count = end - from;
      const all: Lasting<[Decl, ImportedItem][]> = default_ !== null ? [default_] : [];
      const decls: Lasting<[Decl, ImportedItem][]> = namespace !== null ? [namespace] : [];
      let found: [Decl, ImportedItem] | null = null;
      const vec = pinned(new Vec<[Decl, ImportedItem]>());
      vec.add(all);
      vec.add(decls);
      for (let i = 0; i < count; i++) {
        const position = 1 + i;
        const specifierId = importSpecIdFrom(from + i);
        const specifier = hir.importSpecs[specifierId];
        const importedItem: ImportedItem = {
          kind: ImportedItemKind.Name,
          name: specifier.imported,
          part: { kind: SitePartKind.Name, value: position },
          range: [specifier.start, specifier.end],
        };
        vec.push([{ kind: DeclKind.ImportSpec, value: specifierId }, importedItem]);
      }
      outer: for (const item of vec.all()) {
        const item2 = item[1];
        if (item2.kind === ImportedItemKind.Name && equalsSitePart(item2.part, part)) {
          found = item;
          break;
        }
      }
      if (found === null) return null;
      const declared = found[0];
      const symbol: Binding = { kind: BindingTag.Symbol, value: bound.declaredSymbol(declared) };
      const end2 = hir.exportSpecs.length;
      const vec2 = pinned(new Vec<u32>());
      vec2.reserve(end2);
      for (let item = 0; item < end2; item++) vec2.push(item);
      const left = new Pulled<u32>(vec2.all());
      let found2: u32 | null = null;
      while (!!left.has()) {
        const item = left.take();
        if (!hir.exports[hir.exportSpecs[item].export_].hasModuleSpecifier && equalsBinding(bound.exportedBinding(item), symbol)) {
          found2 = item;
          break;
        }
      }
      if (found2 === null) return null;
      item = found2;
    } else {
      return null;
    }
  }
  const site = order.site;
  const exportName = hir.exportSpecs[item].exported;
  const specifier = findSpecifierOfSite(files, failure.importer, scan, site);
  if (specifier === null) return null;
  return new ExportStatement(exportName, specifier);
}

function kindThrownAtLoad(kind: ModuleFailureKind, buildSaysNothing: boolean, askedBy: ExportStatement | null): ModuleFailureKind {
  switch (kind.kind) {
    case ModuleFailureKindTag.Unresolved:
      return { kind: ModuleFailureKindTag.UnresolvedAtLoad, specifier: kind.specifier, reason: kind.reason };
    case ModuleFailureKindTag.NotAProgram:
      return { kind: ModuleFailureKindTag.NotAProgram, isLoadedAtStart: false, isSilent: kind.isSilent || buildSaysNothing };
    case ModuleFailureKindTag.ExportNotFound:
      return { kind: ModuleFailureKindTag.ExportMayBeAbsent, exporter: kind.exporter, name: kind.name };
    case ModuleFailureKindTag.ExportAmbiguous:
      return { kind: ModuleFailureKindTag.ExportMayBeAbsent, exporter: kind.exporter, name: kind.name };
    case ModuleFailureKindTag.UnresolvedAtLoad:
    case ModuleFailureKindTag.ExportMayBeAbsent:
      return kind;
  }
}

function findLoadFailure(scans: Pinned<Scans>, file: FileId): FailureOrder | null {
  const scan = scans.find(file);
  if (scan === null) return null;
  if (scan.interop.kind !== ModuleKind.SourceText) return null;
  const first = scan.failures.all().find(item => failsLoad(item, false)) ?? null;
  return first !== null ? first.order : null;
}

function isUnloadable(unloadable: Lasting<UnloadableModule[]>, file: FileId): boolean {
  "use inline";
  return !(searchBy(unloadable, x => fileIdCmp(x.file, file)) instanceof ThrownUsize);
}

function isFoundLate(input: Pinned<BindInput>, file: FileId, site: ImportSite): boolean {
  const kind = site.kind;
  if (!(kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.RequireResolve)) return false;
  const call = kind.value;
  const files = input.files;
  const decisions = filesAnalysis(files, file).decisions;
  return isLoadFoundLate(files.hir(file), files.bound(file), decisions, call);
}

function listWrittenEntryPoints(input: Pinned<BindInput>): Vec<FileId> {
  const isText = (file: FileId): boolean => isNameOfText(input.sources.diagnosticPath(file));
  const all = input.sources.getEntryPoints();
  const isWritten = (file: FileId): boolean => !input.sources.isEntryPointFoundByComputedName(file);
  const vec = pinned(new Vec<u32>());
  for (const item of all) {
    if (isText(item.file)) continue;
    if (!isWritten(item.file)) continue;
    vec.push(item.file);
  }
  return vec.moved();
}

function findFilesReachedFrom(input: Pinned<BindInput>, left: Pinned<Vec<FileId>>, next: (a: FileId) => Lasting<FileId[]>): Vec<boolean> {
  const isReached = pinned(vecOf(filled(input.files.modules.length, false)));
  while (left.length > 0) {
    const file = left.pop();
    const old = isReached.room[file];
    isReached.room[file] = true;
    if (!old) left.add(next(file));
  }
  return isReached.moved();
}

function findModulesLoadedAtStart(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<boolean> {
  // What the build found for a `Worker` loads when the worker starts, and a failure there is the worker's `error` event.
  const all = input.files.codeGraph.entryPoints;
  const count = Math.min(all.length, input.writtenEntryPointCount);
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (let i = 0; i < count; i++) set.insert(all[i]);
  const started = pinned(listWrittenEntryPoints(input));
  started.retain(file => set.has(file));
  return findFilesReachedFrom(input, started, file => {
    const fileScan = scans.find(file);
    const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
    const vec: Pinned<Vec<FileId>> = new Vec<u32>();
    for (const request of requests) {
      const target = request.target;
      const fileId = target.kind === ModuleRefKind.File ? target.value : null;
      if (fileId === null) continue;
      vec.push(fileId);
    }
    return vec.all();
  });
}

export function findFilesThatSitesName(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<boolean> {
  const next = (file: FileId): Lasting<FileId[]> => {
    const scan = scans.find(file);
    const answers: Lasting<ScannedSite[]> = scan !== null ? scan.sites.all() : [];
    const written: Lasting<ImportSite[]> = scan !== null ? filesAnalysis(input.files, file).importSites : [];
    const count = Math.min(answers.length, written.length);
    const all: Pinned<Vec<FileId>> = new Vec<u32>();
    for (let i = 0; i < count; i++) {
      const answer = answers[i];
      const site = written[i];
      let fileId: FileId | null = null;
      if (answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.File) {
        const target = answer.value.value;
        if (!isFoundLate(input, file, site)) fileId = target;
      }
      if (fileId === null) continue;
      all.push(fileId);
    }
    return all.all();
  };
  return findFilesReachedFrom(input, listWrittenEntryPoints(input), next);
}

function mayFailWhereLoaded(input: Pinned<BindInput>, isNamedBySites: Lasting<boolean[]>, file: FileId): boolean {
  "use inline";
  return input.sources.kind(file).kind === SourceKindTag.Program && (input.runsTests || !isNamedBySites[file]);
}

function lacksJsxModule(pending: Pinned<PendingFailure>): boolean {
  "use inline";
  return pending.failure.kind.kind === ModuleFailureKindTag.Unresolved && isJsxSite(pending.failure.site);
}

function requiresJsxModuleThatIsMissing(scan: Pinned<FileScan>): boolean {
  return scan.interop.kind === ModuleKind.CommonJs && scan.failures.all().some(x => lacksJsxModule(x));
}

/** Where no site of the program names the file, a name that the compiler refuses fails as a name that leads nowhere. */
function dropTargetsOfRefusedNames(input: Pinned<BindInput>, scans: Pinned<Scans>): void {
  const isRefused = (pending: Pinned<PendingFailure>): boolean => pending.failure.isRefusalOfCompiler();
  const all = input.files.codeGraph.compiledFiles;
  const refusing = pinned(new Vec<u32>());
  for (const item of all) {
    const scan = scans.find(item);
    if (!(scan !== null && scan.failures.all().some(x => isRefused(x)))) continue;
    refusing.push(item);
  }
  if (refusing.length === 0 || input.runsTests) return;
  const isWritten = pinned(findFilesThatSitesName(input, scans));
  for (const file of refusing.all()) {
    if (!!isWritten.room[file]) continue;
    const scan = scans.findMut(file)!;
    for (const pending of scan.failures.all()) {
      if (!isRefused(pending)) continue;
      if (pending.failure.kind.kind === ModuleFailureKindTag.Unresolved)
        pending.failure.kind = withReasonOfModuleFailureKind(pending.failure.kind, CodeFailure.ModuleNotFound);
    }
  }
}

export function letLateCommonjsFilesFailAtLoad(input: Pinned<BindInput>, scans: Pinned<Scans>): void {
  dropTargetsOfRefusedNames(input, scans);
  const files = input.files.codeGraph.compiledFiles;
  const lacking = (file: FileId): boolean => {
    const scan = scans.find(file);
    return scan !== null && requiresJsxModuleThatIsMissing(scan);
  };
  const lacking2 = pinned(new Vec<u32>());
  for (const file of files) {
    if (!lacking(file)) continue;
    lacking2.push(file);
  }
  if (lacking2.length === 0) return;
  const isWritten = pinned(findFilesThatSitesName(input, scans));
  for (const file of lacking2.all()) {
    if (isWritten.room[file] && !input.runsTests) continue;
    const scan = scans.findMut(file)!;
    for (const pending of scan.failures.all()) {
      if (!lacksJsxModule(pending)) continue;
      const kind = pending.failure.kind;
      if (kind.kind === ModuleFailureKindTag.Unresolved) {
        const { specifier, reason } = kind;
        pending.failure.kind = { kind: ModuleFailureKindTag.UnresolvedAtLoad, specifier, reason } as ModuleFailureKind;
      }
    }
  }
}

function letFilesWithFoldErrorsFailAtLoad(input: Pinned<BindInput>, scans: Pinned<Scans>): void {
  const files = input.files.codeGraph.compiledFiles;
  const hasErrors = (file: FileId): boolean => filesAnalysis(input.files, file).errors.length !== 0;
  const refused = pinned(new Vec<u32>());
  for (const file of files) {
    if (!hasErrors(file)) continue;
    refused.push(file);
  }
  if (refused.length === 0) return;
  const isNamedBySites = pinned(findFilesThatSitesName(input, scans));
  for (const file of refused.all()) {
    if (
      scans.of(file).interop.kind !== ModuleKind.SourceText ||
      !mayFailWhereLoaded(input, isNamedBySites.all(), file) ||
      findLoadFailure(scans, file) !== null
    )
      continue;
    const afterEverySite = 0xffffffff;
    const site: ImportSiteKind = { kind: ImportSiteKindTag.ExportFrom, value: 0 };
    const written = WrittenPart.new(afterEverySite, { kind: SitePartKind.Specifier }, site, [0, 0]);
    const kind: ModuleFailureKind = { kind: ModuleFailureKindTag.NotAProgram, isLoadedAtStart: true, isSilent: true };
    const scan = scans.findMut(file)!;
    scan.failures.push(written.fail(file, kind));
  }
}

/** The files that a mock may stand in for. Their importers fail only where the run loads the file itself. */
export const enum NamedByMocksKind {
  Files,
  AnyFile,
}
export type NamedByMocks =
  | { readonly kind: NamedByMocksKind.Files; readonly value: Pinned<HashSet<ModuleRef, typeof OfModuleRef>> }
  | { readonly kind: NamedByMocksKind.AnyFile };

function namedByMocksNames(self: NamedByMocks, file: FileId): boolean {
  if (self.kind === NamedByMocksKind.Files) {
    const named = self.value;
    return named.has({ kind: ModuleRefKind.File, value: file });
  }
  return true;
}

function addTransitiveImporters(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  namedByMocks: NamedByMocks,
  isFound: Lasting<boolean[]>,
  found: Pinned<Vec<UnloadableModule>>,
): void {
  const each = pinned(new Vec<u32>());
  const importers = pinned(vecOf(madeTimes(isFound.length, (): Pinned<Vec<u32>> => each.clone())));
  for (const file of input.files.codeGraph.compiledFiles) {
    const fileScan = scans.find(file);
    const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
    for (const imported of requests) {
      const target = imported.target;
      const fileId = target.kind === ModuleRefKind.File ? target.value : null;
      if (fileId === null) continue;
      importers.room[fileId].push(file);
    }
  }
  let next: usize = 0;
  for (;;) {
    if (next >= found.length) break;
    const module = found.room[next];
    next++;
    const mayBeReplaced =
      input.runsTests && input.sources.kind(module.file).kind === SourceKindTag.Program && namedByMocksNames(namedByMocks, module.file);
    if (mayBeReplaced) continue;
    for (const importer of importers.room[module.file].all()) {
      const old = isFound[importer];
      isFound[importer] = true;
      if (!old) found.push(new UnloadableModule(/* file */ importer, module.importer, module.order, /* through */ module.file));
    }
  }
}

function isRefusedData(input: Pinned<BindInput>, file: FileId): boolean {
  "use inline";
  const source = parsedSource(input.files, file);
  return source !== null && source.parseFailure !== null && source.refusedAt !== null;
}

/** The parser refuses the text, so nothing of the file runs. */
function isRefusedText(input: Pinned<BindInput>, scans: Pinned<Scans>, file: FileId): boolean {
  const fileScan = scans.find(file);
  const isModule = fileScan !== null && fileScan.interop.kind === ModuleKind.SourceText;
  const source = parsedSource(input.files, file);
  return (source !== null && source.parseFailure !== null) || (isModule && filesAnalysis(input.files, file).errors.length !== 0);
}

/** Counts the requests of the file in front of the first that fails. None if every request finds a module. */
function countPrecedingRequests(input: Pinned<BindInput>, scans: Pinned<Scans>, file: FileId): usize | null {
  const scan = scans.find(file);
  if (scan === null) return null;
  if (isRefusedText(input, scans, file)) return 0;
  const all = scan.requests.all();
  let refused: usize | null = null;
  let count = 0;
  for (const item of all) {
    const target = item.target;
    if (target.kind === ModuleRefKind.File && isRefusedText(input, scans, target.value)) {
      refused = count;
      break;
    }
    count++;
  }
  const first = scan.failures.all().find(item => failsLoad(item, false)) ?? null;
  if (first === null) return refused;
  if (first.failure.kind.kind !== ModuleFailureKindTag.Unresolved) return 0;
  const importSites = filesAnalysis(input.files, file).importSites;
  const scannedSites = scan.sites.all();
  const count2 = Math.min(importSites.length, scannedSites.length);
  const count3 = Math.min(count2, first.order.site);
  const targets = pinned(new Vec<ModuleRef>());
  for (let i = 0; i < count3; i++) {
    const site = importSites[i];
    const answer = scannedSites[i];
    const kind = site.kind;
    const moduleRef =
      (kind.kind === ImportSiteKindTag.Import ||
        kind.kind === ImportSiteKindTag.ExportFrom ||
        kind.kind === ImportSiteKindTag.ExportStar) &&
      answer.kind === ScannedSiteKind.Module
        ? answer.value
        : null;
    if (moduleRef === null) continue;
    targets.push(moduleRef);
  }
  const requestDrafts = scan.requests.all();
  const unresolved = positionFrom(0, requestDrafts.length, i => {
    const target = requestDrafts[i].target;
    return !targets.all().some(other => equalsModuleRef(other, target));
  });
  const unresolved2 = unresolved ?? scan.requests.length;
  return refused !== null ? Math.min(refused, unresolved2) : unresolved2;
}

/** `require()` of `root` walks its graph breadth first and runs each CommonJS file on the way. A failing request ends the requests of its own file only. */
function collectCommonjsRunFirst(input: Pinned<BindInput>, scans: Pinned<Scans>, root: FileId): Vec<FileId> {
  const made = pinned(new Vec<u32>());
  const loaded = pinned(vecOf<u32>([root]));
  const all = loaded.all();
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const value of all) set.insert(value);
  let next: usize = 0;
  for (;;) {
    if (next >= loaded.length) break;
    const file = loaded.room[next];
    next++;
    const fileScan = scans.find(file);
    const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
    const count = countPrecedingRequests(input, scans, file);
    const to = count ?? requests.length;
    for (let i = 0; i < to; i++) {
      const request = requests[i];
      const requestTarget = request.target;
      if (requestTarget.kind !== ModuleRefKind.File) continue;
      const target = requestTarget.value;
      if (request.phase !== ImportPhase.Evaluation || !set.insert(target)) continue;
      const fileScan = scans.find(target);
      if (fileScan !== null && fileScan.interop.kind === ModuleKind.CommonJs) made.push(target);
      else if (fileScan !== null && fileScan.interop.kind === ModuleKind.SourceText) loaded.push(target);
    }
  }
  return made.moved();
}

/** Finds the files that `require()` loads and `import()` does not. A failing `import()` runs its CommonJS files in an order that varies. */
function findRequireOnlyFiles(input: Pinned<BindInput>, scans: Pinned<Scans>): (a: FileId) => boolean {
  const required = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  const imported = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  const requiresAnyFile: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const importsAnyFile: Gc<Ref<boolean>> = new Ref<boolean>(false);
  for (const file of input.files.codeGraph.compiledFiles) {
    const scan = scans.of(file);
    const importSites = filesAnalysis(input.files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      let hashSet: [Pinned<HashSet<FileId, typeof OfFileId>>, Aim<boolean>];
      if (kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire) {
        hashSet = [required, new ToRef<boolean>(requiresAnyFile)];
      } else if (kind.kind === ImportSiteKindTag.ImportCall) {
        hashSet = [imported, new ToRef<boolean>(importsAnyFile)];
      } else {
        continue;
      }
      const [loaded, loadsAnyFile] = hashSet;
      const add = (target: ModuleRef): void => {
        if (target.kind === ModuleRefKind.File) {
          const target2 = target.value;
          loaded.insert(target2);
          return;
        }
      };
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const target = answer.value;
          add(target);
          continue;
        }
      }
      if (input.runsTests) continue;
      switch (answer.kind) {
        case ScannedSiteKind.Candidates: {
          const range = answer.value;
          // `bun test` runs no file before the failure where the name is computed.
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) add(item.module);
          continue;
        }
        case ScannedSiteKind.AllModules:
          aim<boolean>(loadsAnyFile, true);
          continue;
      }
    }
  }
  const requiresAnyFile2 = requiresAnyFile.value && !importsAnyFile.value;
  return (file: FileId): boolean => {
    if (imported.has(file)) return false;
    if (requiresAnyFile2) return true;
    return required.has(file);
  };
}

/** The files that a load requests beside a file that does not parse. It calls the factories of their mocks and runs none of them. */
function findMockableRequests(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  namedByMocks: NamedByMocks,
  module: UnloadableModule,
): Vec<FileId> {
  if (namedByMocks.kind !== NamedByMocksKind.Files) return new Vec<u32>();
  const named = namedByMocks.value;
  const file = module.through;
  const refused = file !== null && isRefusedText(input, scans, file) ? file : null;
  if (!(refused !== null && input.runsTests && named.all.length !== 0)) return new Vec<u32>();
  const isKept = (file: FileId): boolean => {
    const fileScan = scans.find(file);
    const isModule = fileScan !== null && fileScan.interop.kind === ModuleKind.SourceText;
    return isModule && namedByMocksNames(namedByMocks, file) && !filesAnalysis(input.files, file).hasLiveTopLevelAwait;
  };
  const fileScan = scans.find(module.file);
  const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
  const all = pinned(new Vec<u32>());
  for (const request of requests) {
    const target = request.target;
    const fileId = target.kind === ModuleRefKind.File ? target.value : null;
    if (fileId === null) continue;
    if (!isKept(fileId)) continue;
    all.push(fileId);
  }
  return all.moved();
}

function limitUnloadableRequests(
  scan: Pinned<FileScan>,
  through: FileId | null,
  runFirst: Lasting<FileId[]>,
  mockable: Lasting<FileId[]>,
): void {
  let isFirst: boolean = true;
  const list = scan.requests;
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const f = (request: Pinned<RequestDraft>): boolean => {
      const target = request.target;
      if (target.kind === ModuleRefKind.File) {
        const file = target.value;
        if (mockable.includes(file) && through !== file && request.phase === ImportPhase.Evaluation) {
          request.become(new RequestDraft(request.target, ImportPhase.Defer, /* isStarExport */ false, NO_STAR_PLACE));
          return true;
        }
      }
      const leadsToFailure = through !== null && equalsModuleRef({ kind: ModuleRefKind.File, value: through }, request.target);
      if (!leadsToFailure) return false;
      const old = isFirst;
      isFirst = false;
      return old;
    };
    if (f(list.room[i])) swap(list.room, kept++, i);
  }
  list.length = kept;
  const all = mappedList<FileId, Pinned<RequestDraft>>(
    runFirst,
    item =>
      new RequestDraft(
        /* target */ { kind: ModuleRefKind.File, value: item },
        ImportPhase.Evaluation,
        /* isStarExport */ false,
        NO_STAR_PLACE,
      ),
  );
  scan.requests.splice(0, 0, all);
  scan.candidates.length = 0;
  scan.spellings.length = 0;
  scan.sites.room.fill({ kind: ScannedSiteKind.Erased }, 0, scan.sites.length);
}

/** Finds the modules that import refused data and lead to no other failure. */
function findRefusedDataImporters(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  unloadable: Lasting<UnloadableModule[]>,
): Vec<UnloadableModule> {
  const all = input.files.codeGraph.compiledFiles;
  const found = pinned(new Vec<UnloadableModule>());
  for (const item of all) {
    if (!isRefusedData(input, item)) continue;
    found.push(
      new UnloadableModule(/* file */ item, /* importer */ item, new FailureOrder(0, { kind: SitePartKind.Specifier }), /* through */ null),
    );
  }
  const dataCount = found.length;
  if (input.runsTests || dataCount === 0) return new Vec<UnloadableModule>();
  const isFound = pinned(vecOf(filled(input.files.modules.length, false)));
  const unloadableModules = found.all();
  for (const module of unloadable) isFound.room[module.file] = true;
  for (const module of unloadableModules) isFound.room[module.file] = true;
  const namedByMocks: NamedByMocks = {
    kind: NamedByMocksKind.Files,
    value: HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef),
  };
  addTransitiveImporters(input, scans, namedByMocks, isFound.all(), found);
  found.cut(0, dataCount);
  const isLoadedAtStart = pinned(findModulesLoadedAtStart(input, scans));
  found.retain(module => !isLoadedAtStart.room[module.file]);
  return found.moved();
}

export function findUnloadableModules(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<UnloadableModule> {
  letFilesWithFoldErrorsFailAtLoad(input, scans);
  const files = input.files.codeGraph.compiledFiles;
  const found = pinned(new Vec<UnloadableModule>());
  for (const file of files) {
    const f = (given: FileId): UnloadableModule | null => {
      const order = findLoadFailure(scans, given);
      if (order === null) return null;
      return new UnloadableModule(/* file */ given, /* importer */ given, order, /* through */ null);
    };
    const unloadableModule = f(file);
    if (unloadableModule === null) continue;
    found.push(unloadableModule);
  }
  const refusedDataImporters = pinned(findRefusedDataImporters(input, scans, found.all()));
  if (found.length === 0 && refusedDataImporters.length === 0) return found.moved();
  const fileCount = input.files.modules.length;
  const isFound = pinned(vecOf(filled(fileCount, false)));
  for (const module of found.all()) isFound.room[module.file] = true;
  const x = input.runsTests && !input.mocksAnyModule;
  const named: Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null = x
    ? findModulesNamedByMocks(input, scans)
    : !input.runsTests
      ? HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef)
      : null;
  const namedByMocks: NamedByMocks = named !== null ? { kind: NamedByMocksKind.Files, value: named } : { kind: NamedByMocksKind.AnyFile };
  addTransitiveImporters(input, scans, namedByMocks, isFound.all(), found);
  const isNamed = pinned(vecOf(filled(fileCount, false)));
  for (const file of files) {
    for (const site of scans.of(file).sites.all()) {
      if (site.kind === ScannedSiteKind.Module && site.value.kind === ModuleRefKind.File) {
        const target = site.value.value;
        isNamed.room[target] = true;
      }
    }
  }
  const isLoadedAtStart = pinned(findModulesLoadedAtStart(input, scans));
  const isLate = (file: FileId): boolean => !isLoadedAtStart.room[file];
  if (!input.runsTests) found.retain(module => isLate(module.file) && isLate(module.importer));
  const isOnlyRequired = findRequireOnlyFiles(input, scans);
  const unloadableModules = found.all();
  const unloadableModules2 = refusedDataImporters.all();
  const map = pinned(HashMap.default2<FileId, Pinned<Vec<FileId>>, typeof OfFileId>(OfFileId));
  for (const unloadableModule of unloadableModules) {
    if (!isOnlyRequired(unloadableModule.file)) continue;
    const files = pinned(collectCommonjsRunFirst(input, scans, unloadableModule.file));
    const k = unloadableModule.file;
    map.insert_4<Pinned<Vec<FileId>>>(k, files);
  }
  for (const item of unloadableModules2) {
    if (!isOnlyRequired(item.file)) continue;
    const files = pinned(collectCommonjsRunFirst(input, scans, item.file));
    const k = item.file;
    map.insert_4<Pinned<Vec<FileId>>>(k, files);
  }
  const runFirstBy = (file: FileId): Lasting<FileId[]> => {
    const finish = map.lookUp(file);
    return finish !== undefined ? finish.all() : [];
  };
  for (const module of refusedDataImporters.all()) {
    if (found.all().some(x => x.file === module.file)) continue;
    const scan = scans.findMut(module.file);
    if (scan !== null) limitUnloadableRequests(scan, module.through, runFirstBy(module.file), []);
  }
  const mockable = mappedList<UnloadableModule, Pinned<Vec<u32>>>(found.all(), item =>
    findMockableRequests(input, scans, namedByMocks, item),
  );
  const foundUnloadableModules = found.all();
  const all = mockable.all();
  const count = Math.min(foundUnloadableModules.length, all.length);
  for (let i = 0; i < count; i++) {
    const module = foundUnloadableModules[i];
    const mockable = all[i];
    const buildSaysNothing =
      !isNamed.room[module.file] || isSomeAnd(parsedSource(input.files, module.file), parsedSource2 => !parsedSource2.isLanguageAssumed);
    const scan = scans.findMut(module.file);
    const scan2 = scan!;
    limitUnloadableRequests(scan2, module.through, runFirstBy(module.file), mockable.all());
    for (const pending of scan2.failures.all()) {
      if (!failsLoad(pending, false)) continue;
      pending.failure.kind = kindThrownAtLoad(pending.failure.kind, buildSaysNothing, null);
    }
  }
  sharedSortUnstableByKey(found.all(), module => module.file, u32Cmp);
  return found.moved();
}

export function letUnlinkableModulesFailAtLoad(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  isNamedBySites: Lasting<boolean[]>,
  pending: Lasting<[FileId, Pinned<Vec<Pinned<PendingFailure>>>][]>,
  imports: Lasting<Pinned<FileImports>[]>,
  namedByMocks: NamedByMocks,
  unloadable: Pinned<Vec<UnloadableModule>>,
): void {
  const found = pinned(new Vec<UnloadableModule>());
  const count = Math.min(pending.length, imports.length);
  for (let i = 0; i < count; i++) {
    const failures = pending[i][1];
    const imports2 = imports[i];
    const file = pending[i][0];
    if (failures.length === 0 || isUnloadable(unloadable.all(), file) || !mayFailWhereLoaded(input, isNamedBySites, file)) continue;
    switch (scans.of(file).interop.kind) {
      case ModuleKind.SourceText:
        break;
      case ModuleKind.CommonJs:
        failures.retain(it => findMissingName(it.failure.kind) === null);
        continue;
      default:
        continue;
    }
    const first = failures.all().find(item => failsLoad(item, true)) ?? null;
    if (first === null) continue;
    const askedBy = findFailingExportStatement(input, scans.of(file), first);
    const missing = findMissingName(first.failure.kind);
    if (missing !== null)
      imports2.requiredNames.push(
        new RequiredName(
          missing.module,
          missing.name,
          askedBy,
          missing.isFoundUnlessMocked,
          missing.dropsExportIfAbsent,
          missing.isRequestedByStarExport,
        ),
      );
    first.failure.kind = kindThrownAtLoad(first.failure.kind, true, askedBy);
    found.push(new UnloadableModule(file, /* importer */ file, first.order, /* through */ null));
  }
  if (found.length === 0) return;
  const isFound = pinned(vecOf(filled(input.files.modules.length, false)));
  const all = unloadable.all();
  const unloadableModules = found.all();
  for (const module of all) isFound.room[module.file] = true;
  for (const module of unloadableModules) isFound.room[module.file] = true;
  addTransitiveImporters(input, scans, namedByMocks, isFound.all(), found);
  unloadable.add(found.all());
  found.length = 0;
  sharedSortUnstableByKey(unloadable.all(), module => module.file, u32Cmp);
}

export function dropErrorsOfUnloadableModules(
  pending: Lasting<[FileId, Pinned<Vec<Pinned<PendingFailure>>>][]>,
  unloadable: Lasting<UnloadableModule[]>,
): void {
  for (let i = 0; i < pending.length; i++) {
    const failures = pending[i][1];
    if (isUnloadable(unloadable, pending[i][0])) failures.retain(pending => pending.failure.effect() !== FailureEffect.StopsBuild);
  }
}
