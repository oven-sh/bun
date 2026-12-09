"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToItem, aimed } from "../../../rust/pointers.ts";
import { Vec, madeTimes, mappedList, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { DATABASE_NAMESPACE } from "../module-keys.ts";
import { forEachMut } from "../ir/parallel.ts";
import {
  type NamedModule,
  isFollowedFurtherThanBundler,
  mentionsPlugin,
  modulesNamedIn,
  namesPlugin,
} from "../load/contents/load-names.ts";
import { FOLDER_OF_DATABASE_NAMESPACE } from "../load/plugin-modules.ts";
import { SourceKindTag, type Sources, parsedSource } from "../load/sources.ts";
import { ModuleRequest, NO_STAR_PLACE, SpelledModule } from "./bindings.ts";
import type { ExportTables } from "./exports.ts";
import {
  FailureEffect,
  FailureOrder,
  type ModuleFailureKind,
  ModuleFailureKindTag,
  type NumberedFailures,
  type PendingFailure,
  SitePartKind,
  WrittenPart,
} from "./failures.ts";
import { type StoredSiteAnswer, StoredSiteAnswerKind } from "./graph.ts";
import type { BindInput } from "./index.ts";
import { type Interop, fileInterop } from "./interop.ts";
import { ImportTypeKind, type ModuleSet } from "./module-set.ts";
import type { EvaluationOrder, PlannedSites } from "./order.ts";
import { type ModuleRef, ModuleRefKind, OfModuleRef, equalsModuleRef } from "./plan.ts";
import { type Loader, loaderFromString } from "../../ast/loader.ts";
import { containsChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { RuntimeModule, runtimeModuleFromRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { isEsModule, objectReplacingNamespace } from "../../codegen/aot-builtin-table.ts";
import { ImportPhase, ModuleKind } from "../../codegen/aot-schema.ts";
import { OfFileIdAndFileId, OfModuleRefAndImportPhase, OfModuleRefAndModuleRef } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { Alias } from "../../resolve-builtins/hardcoded-module.ts";
import { KNOWN_type, type SemaAtom, atomIsNone } from "../../sema/atom.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type ExprId, ExprKindTag, type ImportId, type StmtId, StmtKindTag, exprIdSome, fileInImportAttribute } from "../../sema/hir.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import { findNamesReadByTranspiler } from "../../sema/import-sites/written-arms.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import {
  type CodeAnswer,
  CodeAnswerKind,
  type CompiledModule,
  type ComputedTarget,
  ComputedTargetKind,
  ComputedTargetsKind,
  FilesAsCodeView,
  filesAnalysis,
  filesCompiled,
} from "../../sema/program/code-graph.ts";
import { CodeFailure, ExternalKind, ThrownCodeFailure } from "../../sema/resolve/code.ts";

const SITE_FORM_TABLE: Inline<Lasting<SiteForm[]>, 15> = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 3, 4, 1, 1];

const MAX_SCANNED_REQUESTS: usize = 16;

export const enum ScannedSiteKind {
  Module,
  Unresolved,
  AllModules,
  Candidates,
  Erased,
}
export type ScannedSite =
  | { readonly kind: ScannedSiteKind.Module; readonly value: ModuleRef }
  | { readonly kind: ScannedSiteKind.Unresolved }
  | { readonly kind: ScannedSiteKind.AllModules }
  | { readonly kind: ScannedSiteKind.Candidates; readonly value: [u32, u32] }
  | { readonly kind: ScannedSiteKind.Erased };

export class RequestDraft implements Value {
  constructor(
    public target: ModuleRef,
    public phase: ImportPhase,
    public isStarExport: boolean,
    public starPlace: u32,
  ) {}

  become(this: Pinned<RequestDraft>, other: RequestDraft): void {
    this.target = other.target;
    this.phase = other.phase;
    this.isStarExport = other.isStarExport;
    this.starPlace = other.starPlace;
  }

  copy(): RequestDraft {
    return new RequestDraft(this.target, this.phase, this.isStarExport, this.starPlace);
  }
}

export class FileScan implements Value {
  constructor(
    readonly interop: Interop,
    readonly sites: Inline<Pinned<Vec<ScannedSite>>>,
    readonly candidates: Inline<Pinned<Vec<ModuleRef>>>,
    readonly spellings: Inline<Pinned<Vec<Pinned<SpelledModule>>>>,
    readonly externals: Inline<Pinned<Vec<[SemaAtom, ExternalKind]>>>,
    readonly leftToLoader: Inline<Pinned<Vec<[SemaAtom, FileId]>>>,
    readonly requests: Inline<Pinned<Vec<Pinned<RequestDraft>>>>,
    readonly failures: Inline<Pinned<Vec<Pinned<PendingFailure>>>>,
  ) {}
}

export class Scans implements Value {
  constructor(readonly byFile: Inline<Pinned<Vec<Pinned<FileScan> | null>>>) {}

  moved(): Scans {
    return new Scans(this.byFile.moved());
  }

  of(this: Pinned<Scans>, file: FileId): Pinned<FileScan> {
    return this.find(file)!;
  }

  find(this: Pinned<Scans>, file: FileId): Pinned<FileScan> | null {
    return this.byFile.room[file];
  }

  findMut(this: Pinned<Scans>, file: FileId): Pinned<FileScan> | null {
    return this.byFile.room[file];
  }
}

export function scanFiles(input: Pinned<BindInput>): Pinned<Scans> {
  const { files, sources } = input;
  const all = files.codeGraph.compiledFiles;
  const slots = mappedList<u32, [u32, Pinned<FileScan> | null]>(all, item => [item, null]);
  const program = new Program(input.runsTests, !input.runsTests && namesPlugin(new FilesAsCodeView(input.files)));
  forEachMut<[FileId, Pinned<FileScan> | null]>(slots.all(), input.inParallel, given => {
    const next = scanFile(files, sources, program, given.value[0]);
    given.value = [given.value[0], next];
  });
  const byFile = pinned(new Vec<Pinned<FileScan> | null>());
  const x = (): Pinned<FileScan> | null => null;
  byFile.resizeWith(files.modules.length, x);
  const fileScans = slots.all();
  for (const [file, scan] of fileScans) byFile.room[file] = scan;
  return new Scans(byFile.moved());
}

export function requestFoldersOfDatabasesFirst(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<FileId> {
  const files = input.files;
  const namespaceOf2 = (file: FileId): Bytes | null => {
    const source = parsedSource(files, file);
    if (source === null) return null;
    const module = source.pluginModule;
    if (module === null) return null;
    return module.namespace;
  };
  const folders = pinned(new Vec<[u32, boolean]>());
  for (const database of files.codeGraph.compiledFiles) {
    const namespace = namespaceOf2(database);
    if (!(namespace !== null && isSame(namespace, DATABASE_NAMESPACE))) continue;
    const fileScan = scans.find(database);
    const sites: Lasting<ScannedSite[]> = fileScan !== null ? fileScan.sites.all() : [];
    let folder: u32 | null = null;
    for (const site of sites) {
      let fileId: FileId | null = null;
      if (site.kind === ScannedSiteKind.Module && site.value.kind === ModuleRefKind.File) {
        const file = site.value.value;
        const namespace = namespaceOf2(file);
        if (namespace !== null && isSame(namespace, FOLDER_OF_DATABASE_NAMESPACE)) fileId = file;
      }
      if (fileId !== null) {
        folder = fileId;
        break;
      }
    }
    if (folder === null) continue;
    const isImportedByStatement = files.codeGraph.compiledFiles.some(x => {
      const fileScan = scans.find(x);
      const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
      return requests.some(x => equalsModuleRef(x.target, { kind: ModuleRefKind.File, value: database }));
    });
    folders.push([folder, isImportedByStatement]);
  }
  for (const entryPoint of input.sources.getEntryPoints()) {
    const scan = scans.findMut(entryPoint.file);
    if (scan === null) continue;
    const kind = scan.interop.kind;
    if (!(kind === ModuleKind.SourceText || kind === ModuleKind.CommonJs)) continue;
    const all = folders.all();
    const vec = pinned(new Vec<Pinned<RequestDraft>>());
    for (const item of all) {
      if (!item[1]) continue;
      vec.push(
        new RequestDraft(
          /* target */ { kind: ModuleRefKind.File, value: item[0] },
          ImportPhase.Evaluation,
          /* isStarExport */ false,
          NO_STAR_PLACE,
        ),
      );
    }
    scan.requests.splice(0, 0, vec);
  }
  const all = folders.all();
  const vec = pinned(new Vec<u32>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item[0]);
  return vec.moved();
}

function leaveCallsOfTestRunToLoader(input: Pinned<BindInput>, scans: Pinned<Scans>): void {
  const files = input.files;
  if (!mentionsPlugin(new FilesAsCodeView(files))) return;
  const isAskedOfPlugins = (spelling: SemaAtom, module: ModuleRef): boolean => {
    switch (module.kind) {
      case ModuleRefKind.File:
        return true;
      case ModuleRefKind.Runtime:
        if (module.value === RuntimeModule.BunTest) return false;
        return !isReplacedByObject(module) && containsChar(files.atoms.bytes(spelling), ch(":"));
      default:
        return false;
    }
  };
  for (const file of files.codeGraph.compiledFiles) {
    const scan = scans.findMut(file);
    if (scan === null) continue;
    const { sites, spellings, candidates } = scan;
    for (const spelled of spellings.all()) {
      const more = isAskedOfPlugins(spelled.spelling, spelled.module);
      spelled.isLeftToLoader ||= more;
    }
    const importSites = filesAnalysis(files, file).importSites;
    const scannedSites = sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const kind = site.kind;
      let isCall: boolean;
      switch (kind.kind) {
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
          isCall = true;
          break;
        default:
          isCall = false;
      }
      const specifier = site.specifier;
      const scannedSite = scannedSites[i];
      if (isCall && specifier.kind === ImportSpecifierKind.Constant && scannedSite.kind === ScannedSiteKind.Module) {
        const spelling = specifier.value;
        const module = scannedSite.value;
        if (isAskedOfPlugins(spelling, module)) {
          const at = spellings.length;
          spellings.push(new SpelledModule(spelling, module, true));
          candidates.push(module);
          scannedSites[i] = { kind: ScannedSiteKind.Candidates, value: [at, at + 1] } as ScannedSite;
        }
      }
    }
  }
}

export function leaveImportsOfTestFilesToLoader(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  asksLoader: (a: FileId, b: FileId) => boolean,
): void {
  if (!input.runnerStartsEntryPoints) return;
  const givenToSeveralTypes = input.runsInSeveralRealms
    ? findFormsGivenToSeveralTypes(input, scans)
    : pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  leaveCallsOfTestRunToLoader(input, scans);
  const entryPoints = input.files.codeGraph.entryPoints;
  const testFiles = subarray(entryPoints, 0, Math.min(entryPoints.length, input.writtenEntryPointCount));
  const importers = givenToSeveralTypes.all.length === 0 ? testFiles : input.files.codeGraph.compiledFiles;
  const statements = pinned(new Vec<Statement>());
  for (const importer of importers) {
    const scan = scans.find(importer);
    if (scan === null) continue;
    const isTestFile = givenToSeveralTypes.all.length === 0 || testFiles.includes(importer);
    const all = filesAnalysis(input.files, importer).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(all.length, scannedSites.length);
    for (let index = 0; index < count; index++) {
      const site = all[index];
      const answer = scannedSites[index];
      const isStatement = siteForm(site.kind) === SiteForm.Declaration;
      const specifier = site.specifier;
      if (
        isStatement &&
        specifier.kind === ImportSpecifierKind.Constant &&
        answer.kind === ScannedSiteKind.Module &&
        answer.value.kind === ModuleRefKind.File
      ) {
        const specifier2 = specifier.value;
        const target = answer.value.value;
        let holds: boolean = isTestFile && asksLoader(importer, target);
        if (!holds) {
          holds = givenToSeveralTypes.has(target);
        }
        if (holds) {
          const hir = input.files.hir(importer);
          statements.push(new Statement(importer, /* site */ index, specifier2, findTypeAttribute(input.files, hir, site), target));
        }
      }
    }
  }
  if (statements.length === 0) return;
  const importedFiles = (file: u32): Pinned<Vec<u32>> => {
    const fileScan = scans.find(file);
    const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
    const all = pinned(new Vec<u32>());
    for (const request of requests) {
      const target = request.target;
      const x = target.kind === ModuleRefKind.File ? target.value : null;
      if (x === null) continue;
      all.push(x);
    }
    return all;
  };
  const end = input.files.modules.length;
  const edges = pinned(new Vec<Pinned<Vec<u32>>>());
  edges.reserve(end);
  for (let i = 0; i < end; i++) edges.push(importedFiles(i));
  const cycleOf = stronglyConnectedComponents(edges.all())[0];
  statements.retain(it => cycleOf.room[it.importer] !== cycleOf.room[it.target]);
  const firstStatements = pinned(HashMap.default2<[FileId, FileId], ModuleRef, typeof OfFileIdAndFileId>(OfFileIdAndFileId));
  for (const statement of statements.all()) {
    const { importer, site, specifier, typeAttribute, target } = statement;
    const scan = scans.findMut(importer)!;
    const first = firstStatements.entry([importer, target]);
    const isNew = first.kind === EntryKind.Vacant;
    const default_: ModuleRef = { kind: ModuleRefKind.External, importer, specifier, typeAttribute };
    let moduleRef: Aim<ModuleRef>;
    if (first.kind === EntryKind.Occupied) {
      const it = first.value;
      const at = it.at;
      moduleRef = new ToItem<ModuleRef>(it.rows.values, at);
    } else {
      const it = first.value;
      const at = it.rows.add(it.hash, it.key, default_);
      moduleRef = new ToItem<ModuleRef>(it.rows.values, at);
    }
    const left = aimed<ModuleRef>(moduleRef);
    scan.sites.room[site] = { kind: ScannedSiteKind.Module, value: left } as ScannedSite;
    if (!scan.leftToLoader.all().some(other => other[0] === specifier && other[1] === target)) scan.leftToLoader.push([specifier, target]);
    if (!isNew) continue;
    for (const request of scan.requests.all()) {
      if (equalsModuleRef(request.target, { kind: ModuleRefKind.File, value: target })) request.target = left;
    }
    scan.externals.push([specifier, ExternalKind.UncompiledCode]);
  }
}

class Statement implements Value {
  constructor(
    readonly importer: FileId,
    readonly site: usize,
    readonly specifier: SemaAtom,
    readonly typeAttribute: Loader | null,
    readonly target: FileId,
  ) {}
}

export function findFilesThatLoadThemselves(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<boolean> {
  const files = input.files;
  const each = pinned(new Vec<u32>());
  const edges = pinned(vecOf(madeTimes(files.modules.length, (): Pinned<Vec<u32>> => each.clone())));
  for (const file of files.codeGraph.compiledFiles) {
    const importSites = filesAnalysis(files, file).importSites;
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      let loads: boolean;
      switch (kind.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
          loads = true;
          break;
        default:
          loads = false;
      }
      if (loads && answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.File) {
        const target = answer.value.value;
        edges.room[file].push(target);
      }
    }
  }
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
  const liesOnCycle = ([file, loaded]: [usize, Pinned<Vec<u32>>]): boolean => {
    if (components.room[componentOf.room[file]].length > 1) return true;
    const x = file >>> 0;
    return loaded.all().includes(x);
  };
  const all = edges.all();
  const vec = pinned(new Vec<boolean>());
  vec.reserve(all.length);
  for (let i = 0; i < all.length; i++) vec.push(liesOnCycle([i, all[i]]));
  return vec.moved();
}

function findFormsGivenToSeveralTypes(input: Pinned<BindInput>, scans: Pinned<Scans>): Pinned<HashSet<FileId, typeof OfFileId>> {
  const firstTypes = pinned(HashMap.default2<FileId, Loader, typeof OfFileId>(OfFileId));
  const found = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const importer of input.files.codeGraph.compiledFiles) {
    const scan = scans.find(importer);
    if (scan === null) continue;
    const importSites = filesAnalysis(input.files, importer).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.File) {
        const target = answer.value.value;
        const asked = findTypeAttribute(input.files, input.files.hir(importer), site);
        if (asked !== null) {
          if (firstTypes.getOrInsert(target, asked) !== asked && input.sources.kind(target).kind === SourceKindTag.Data)
            found.insert(target);
        }
      }
    }
  }
  return found;
}

export const enum Spelling {
  WithoutExtension,
  WithOtherExtension,
  AsDirectory,
}

function withoutExtensionOfFile(path: Bytes): Bytes {
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  const startOfName = lastIndex !== null ? lastIndex + 1 : 0;
  const dot = immutableLastIndexOfChar(path, ch("."));
  if (dot !== null && dot > startOfName) return path.subarray(0, dot);
  return path;
}

export function findSpelling(sources: Pinned<Sources>, importer: FileId, specifier: Bytes, target: FileId): Spelling | null {
  if (!startsWithText(specifier, "./") && !startsWithText(specifier, "../")) return null;
  const written = pinned(pathNamed(sources, importer, specifier));
  const path = sources.publicPath(target);
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  const folder = lastIndex !== null ? path.subarray(0, lastIndex) : null;
  const written2 = written.bytes();
  if (isSame(written2, path)) return null;
  const written3 = written.bytes();
  if (isSame(written3, withoutExtensionOfFile(path))) return Spelling.WithoutExtension;
  const written4 = written.bytes();
  if (folder !== null && isSame(folder, written4)) return Spelling.AsDirectory;
  const written5 = written.bytes();
  if (isSame(withoutExtensionOfFile(written5), withoutExtensionOfFile(path))) return Spelling.WithOtherExtension;
  return null;
}

function pathNamed(sources: Pinned<Sources>, file: FileId, specifier: Bytes): Buf {
  const importer = sources.publicPath(file);
  const endOfFolder = immutableLastIndexOfChar(importer, ch("/")) ?? 0;
  const iterator = split(importer.subarray(0, endOfFolder), letters("/"));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
  const iterator2 = split(specifier, letters("/"));
  for (let part = iterator2.iteratorNext(); part !== null; part = iterator2.iteratorNext()) {
    if (!(part.length === 1 && part[0] === ch("."))) {
      if (isText(part, "..")) {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(part);
      }
    }
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(part);
  }
  return buf.moved();
}

class Program implements Value {
  constructor(
    readonly runsTests: boolean,
    readonly asksLoaderWhereBundlerDoes: boolean,
  ) {}
}

function scanFile(files: Files, sources: Pinned<Sources>, program: Program, file: FileId): Pinned<FileScan> {
  const compiled = filesCompiled(files, file);
  const hir = files.hir(file);
  const source = parsedSource(files, file);
  const scanner: Pinned<FileScanner> = new FileScanner(
    file,
    files,
    sources,
    program.runsTests,
    program.asksLoaderWhereBundlerDoes,
    hir,
    compiled!,
    /* namedInChoices */ source !== null ? source.namedModules() : [],
    /* candidates */ new Vec<ModuleRef>(),
    /* spellings */ new Vec<Pinned<SpelledModule>>(),
    /* externals */ new Vec<[u32, ExternalKind]>(),
    /* failures */ new Vec<Pinned<PendingFailure>>(),
  );
  const sites = pinned(scanner.scanSites());
  const filesParsedSource = parsedSource(files, file);
  if (filesParsedSource !== null && filesParsedSource.parseFailure !== null) {
    const site: ImportSiteKind = { kind: ImportSiteKindTag.ExportFrom, value: 0 };
    const kind: ModuleFailureKind = { kind: ModuleFailureKindTag.NotAProgram, isLoadedAtStart: true, isSilent: false };
    const written = WrittenPart.new(0, { kind: SitePartKind.Specifier }, site, [0, 0]);
    scanner.failures.push(written.fail(file, kind));
  }
  for (const namedInChoice of scanner.namedInChoices) scanner.candidates.push({ kind: ModuleRefKind.Runtime, value: namedInChoice.module });
  const interop = fileInterop(files, sources, file);
  const requests =
    interop.kind === ModuleKind.SourceText ? pinned(scanner.collectRequests(sites.all())) : pinned(new Vec<Pinned<RequestDraft>>());
  return new FileScan(
    interop,
    sites.moved(),
    scanner.candidates.moved(),
    scanner.spellings.moved(),
    scanner.externals.moved(),
    /* leftToLoader */ new Vec<[u32, u32]>(),
    requests.moved(),
    scanner.failures.moved(),
  );
}

class FileScanner implements Value {
  constructor(
    readonly file: FileId,
    readonly files: Files,
    readonly sources: Pinned<Sources>,
    readonly runsTests: boolean,
    readonly asksLoaderWhereBundlerDoes: boolean,
    readonly hir: Pinned<FileInInArena>,
    readonly compiled: Pinned<CompiledModule>,
    readonly namedInChoices: Lasting<NamedModule[]>,
    readonly candidates: Inline<Pinned<Vec<ModuleRef>>>,
    readonly spellings: Inline<Pinned<Vec<Pinned<SpelledModule>>>>,
    readonly externals: Inline<Pinned<Vec<[SemaAtom, ExternalKind]>>>,
    readonly failures: Inline<Pinned<Vec<Pinned<PendingFailure>>>>,
  ) {}

  scanSites(this: Pinned<FileScanner>): Vec<ScannedSite> {
    const sites = this.compiled.analysis.importSites;
    const answers = this.compiled.codeAnswers;
    const count = Math.min(sites.length, answers.length);
    const all = pinned(new Vec<ScannedSite>());
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      const site = sites[i];
      const answer = answers[i];
      all.push(this.scanSite(i, site, answer));
    }
    return all.moved();
  }

  scanSite(this: Pinned<FileScanner>, index: u32, site: ImportSite, answer: CodeAnswer): ScannedSite {
    const findsNothing = site.kind.kind === ImportSiteKindTag.ImportCall && answer.kind === CodeAnswerKind.NotFound;
    const isFollowedFurther = isFollowedFurtherThanBundler(new FilesAsCodeView(this.files), this.file, site);
    const asksLoader = this.asksLoaderWhereBundlerDoes && (findsNothing || isFollowedFurther);
    if (asksLoader) {
      const scanned = this.leaveSiteToLoader(site, answer);
      if (scanned !== null) {
        const specifier = site.specifier;
        if (!isFollowedFurther && specifier.kind === ImportSpecifierKind.Constant && answer.kind === CodeAnswerKind.NotFound) {
          const specifier2 = specifier.value;
          const reason = answer.value;
          this.sayNameIsNotFound(index, site, specifier2, reason);
        }
        return scanned;
      }
    }
    const scanned = this.leaveLibraryNameToLoader(site, answer);
    if (scanned !== null) return scanned;
    const specifier = site.specifier;
    if (specifier.kind === ImportSpecifierKind.Constant) {
      const specifier2 = specifier.value;
      const scanned = this.scanConstantSite(index, site, specifier2, answer);
      return this.withTypeAttribute(site, scanned);
    }
    return this.scanComputedSite(site, answer, asksLoader);
  }

  leaveSiteToLoader(this: Pinned<FileScanner>, site: ImportSite, answer: CodeAnswer): ScannedSite | null {
    const at = this.spellings.length;
    let target: FileId;
    switch (answer.kind) {
      case CodeAnswerKind.File:
        target = answer.value;
        break;
      case CodeAnswerKind.NotFound:
        return { kind: ScannedSiteKind.Candidates, value: [at, at] };
      case CodeAnswerKind.HostModule:
      case CodeAnswerKind.External:
      case CodeAnswerKind.Erased:
      case CodeAnswerKind.Computed:
        return null;
    }
    const kind = this.sources.kind(target);
    const isFoundByLoader =
      kind.kind === SourceKindTag.Program ? this.files.codeGraph.entryPoints.includes(target) : kind.kind === SourceKindTag.Data;
    if (!isFoundByLoader) return null;
    this.candidates.push({ kind: ModuleRefKind.File, value: target });
    const specifier = site.specifier;
    if (specifier.kind === ImportSpecifierKind.Constant) {
      const spelling = specifier.value;
      this.spellings.push(new SpelledModule(spelling, { kind: ModuleRefKind.File, value: target }, true));
    }
    return { kind: ScannedSiteKind.Candidates, value: [at, this.spellings.length] };
  }

  withTypeAttribute(this: Pinned<FileScanner>, site: ImportSite, scanned: ScannedSite): ScannedSite {
    if (!(scanned.kind === ScannedSiteKind.Module && scanned.value.kind === ModuleRefKind.External)) return scanned;
    const { importer, specifier } = scanned.value;
    return {
      kind: ScannedSiteKind.Module,
      value: { kind: ModuleRefKind.External, importer, specifier, typeAttribute: findTypeAttribute(this.files, this.hir, site) },
    };
  }

  isLibraryNameAskedOfPlugins(this: Pinned<FileScanner>, site: ImportSite, spelled: Pinned<SpelledModule>): boolean {
    const kind = site.kind;
    const loads =
      kind.kind === ImportSiteKindTag.ImportCall ||
      kind.kind === ImportSiteKindTag.Require ||
      kind.kind === ImportSiteKindTag.ImportMetaRequire;
    const name = this.files.atoms.bytes(spelled.spelling);
    const holds = this.asksLoaderWhereBundlerDoes && loads && spelled.module.kind === ModuleRefKind.Runtime;
    return (
      holds &&
      (isFollowedFurtherThanBundler(new FilesAsCodeView(this.files), this.file, site)
        ? containsChar(name, ch(":"))
        : startsWithText(name, "bun:"))
    );
  }

  leaveLibraryNameToLoader(this: Pinned<FileScanner>, site: ImportSite, answer: CodeAnswer): ScannedSite | null {
    const specifier = site.specifier;
    if (!(answer.kind === CodeAnswerKind.HostModule && specifier.kind === ImportSpecifierKind.Constant)) return null;
    const id = answer.value;
    const spelling = specifier.value;
    const registryId = runtimeModuleFromRegistryId(id);
    if (registryId === null) return null;
    const spelled = pinned(new SpelledModule(spelling, { kind: ModuleRefKind.Runtime, value: registryId }, true));
    if (!this.isLibraryNameAskedOfPlugins(site, spelled)) return null;
    const at = this.spellings.length;
    this.candidates.push(spelled.module);
    this.spellings.push(spelled.copy());
    return { kind: ScannedSiteKind.Candidates, value: [at, at + 1] };
  }

  isFileThatLoaderFinds(this: Pinned<FileScanner>, spelled: Pinned<SpelledModule>): boolean {
    const isHeld = (target: FileId): boolean => {
      const kind = this.sources.kind(target);
      if (kind.kind === SourceKindTag.Program || kind.kind === SourceKindTag.Data) return true;
      return false;
    };
    const module = spelled.module;
    if (module.kind === ModuleRefKind.File) {
      const target = module.value;
      if (isHeld(target)) return true;
    }
    return false;
  }

  scanComputedSite(this: Pinned<FileScanner>, site: ImportSite, answer: CodeAnswer, asksLoader: boolean): ScannedSite {
    if (answer.kind !== CodeAnswerKind.Computed) return { kind: ScannedSiteKind.AllModules };
    const targets = answer.value;
    if (targets.kind === ComputedTargetsKind.Modules) {
      const files = targets.files;
      const hostModules = targets.hostModules;
      const spellings = targets.spellings;
      for (const file of files) this.candidates.push({ kind: ModuleRefKind.File, value: file });
      for (const hostModule of hostModules) {
        const registryId = runtimeModuleFromRegistryId(hostModule);
        if (registryId === null) continue;
        this.candidates.push({ kind: ModuleRefKind.Runtime, value: registryId });
      }
      const start = this.spellings.length;
      const all = pinned(new Vec<u32>());
      for (const spelling of spellings) {
        const spelled = findSpelledModule(spelling);
        if (spelled === null) continue;
        if (!this.isNameForTranspilerAlone(spelled.spelling)) continue;
        all.push(spelled.spelling);
      }
      const unread = pinned(this.findNamesForTranspilerAloneThatItDoesNotRead(site, all));
      const spelled = pinned(new Vec<Pinned<SpelledModule>>());
      for (const spelling of spellings) {
        const spelled2 = findSpelledModule(spelling);
        if (spelled2 === null) continue;
        const spelling2 = spelled2.spelling;
        if (!!unread.all().includes(spelling2)) continue;
        spelled.push(
          new SpelledModule(
            spelled2.spelling,
            spelled2.module,
            (asksLoader && this.isFileThatLoaderFinds(spelled2)) || this.isLibraryNameAskedOfPlugins(site, spelled2),
          ),
        );
      }
      for (const item of spelled.all()) this.spellings.push(item.copy());
      this.addSpellingsNamedIn(site, start);
      return { kind: ScannedSiteKind.Candidates, value: [start, this.spellings.length] };
    }
    const start = this.spellings.length;
    this.addSpellingsNamedIn(site, start);
    const end = this.spellings.length;
    if (end === start) return { kind: ScannedSiteKind.AllModules };
    return { kind: ScannedSiteKind.Candidates, value: [start, end] };
  }

  isNameForTranspilerAlone(this: Pinned<FileScanner>, name: SemaAtom): boolean {
    "use inline";
    return Alias.bunPrefixedBuiltin(this.files.atoms.bytes(name)) !== null;
  }

  findNamesForTranspilerAloneThatItDoesNotRead(
    this: Pinned<FileScanner>,
    site: ImportSite,
    prefixed: Pinned<Vec<SemaAtom>>,
  ): Vec<SemaAtom> {
    if (prefixed.length !== 0) {
      const bound = this.files.bound(this.file);
      const decisions = this.compiled.analysis.decisions;
      const read = pinned(findNamesReadByTranspiler(this.hir, bound, decisions, site));
      prefixed.retain(name => !read.all().includes(name));
    }
    return prefixed.moved();
  }

  addSpellingsNamedIn(this: Pinned<FileScanner>, site: ImportSite, start: u32): void {
    const named = modulesNamedIn(this.namedInChoices, site.specifierNode);
    const all = pinned(new Vec<u32>());
    for (const item of named) {
      if (!this.isNameForTranspilerAlone(item.name)) continue;
      all.push(item.name);
    }
    const unread = pinned(this.findNamesForTranspilerAloneThatItDoesNotRead(site, all));
    for (const named2 of named) {
      const name = named2.name;
      if (unread.all().includes(name)) continue;
      if (!anyFrom(start, this.spellings.length, i => this.spellings.room[i].spelling === named2.name)) {
        const spelled = pinned(new SpelledModule(named2.name, { kind: ModuleRefKind.Runtime, value: named2.module }, false));
        this.spellings.push(new SpelledModule(spelled.spelling, spelled.module, this.isLibraryNameAskedOfPlugins(site, spelled)));
      }
    }
  }

  scanConstantSite(this: Pinned<FileScanner>, index: u32, site: ImportSite, specifier: SemaAtom, answer: CodeAnswer): ScannedSite {
    const result = this.answerOf(answer);
    const form = siteForm(site.kind);
    let reason: CodeFailure;
    matched: {
      switch (form) {
        case SiteForm.Load:
          if (!(result instanceof ThrownCodeFailure) && result.kind === ScannedSiteKind.Erased) {
            reason = CodeFailure.ModuleNotFound;
            break matched;
          }
          if (!(result instanceof ThrownCodeFailure)) {
            const answer = result as ScannedSite;
            return answer;
          }
          if (result instanceof ThrownCodeFailure && (this.runsTests || this.namesFileMissingAtBuild(index))) break;
          if (result instanceof ThrownCodeFailure) {
            reason = result.error;
            break matched;
          }
          unreachable();
        case SiteForm.Declaration:
          if (!(result instanceof ThrownCodeFailure) && result.kind === ScannedSiteKind.Erased && isJsxSite(site.kind)) {
            reason = CodeFailure.ModuleNotFound;
            break matched;
          }
          if (!(result instanceof ThrownCodeFailure)) return result;
          if (result instanceof ThrownCodeFailure && (this.runsTests || this.namesFileMissingAtBuild(index))) break;
          if (result instanceof ThrownCodeFailure) {
            reason = result.error;
            break matched;
          }
          unreachable();
        case SiteForm.Resolve:
          if ((!(result instanceof ThrownCodeFailure) && result.kind === ScannedSiteKind.Erased) || result instanceof ThrownCodeFailure) {
            return { kind: ScannedSiteKind.AllModules };
          }
          if (!(result instanceof ThrownCodeFailure)) {
            const answer = result as ScannedSite;
            return answer;
          }
          unreachable();
        case SiteForm.GetBuiltinModule:
          if (result instanceof ThrownCodeFailure) return { kind: ScannedSiteKind.Erased };
          if (
            !(result instanceof ThrownCodeFailure) &&
            result.kind === ScannedSiteKind.Module &&
            result.value.kind === ModuleRefKind.Runtime
          ) {
            const module = result.value.value;
            if (isEsModule(module)) return { kind: ScannedSiteKind.Erased };
          }
          if (!(result instanceof ThrownCodeFailure)) return result;
          unreachable();
        default:
          if (result instanceof ThrownCodeFailure) return { kind: ScannedSiteKind.Erased };
          if (!(result instanceof ThrownCodeFailure)) return result;
          unreachable();
      }
      this.externals.push([specifier, ExternalKind.UncompiledCode]);
      return { kind: ScannedSiteKind.Module, value: { kind: ModuleRefKind.External, importer: this.file, specifier, typeAttribute: null } };
    }
    this.sayNameIsNotFound(index, site, specifier, reason);
    return { kind: ScannedSiteKind.Unresolved };
  }

  sayNameIsNotFound(this: Pinned<FileScanner>, index: u32, site: ImportSite, specifier: SemaAtom, reason: CodeFailure): void {
    const [start, end]: [u32, u32] = byteRangeOfNode(this.hir, diagnosticNode(this.hir, site));
    const written = WrittenPart.new(index, { kind: SitePartKind.Specifier }, site.kind, [start, end]);
    const kind: ModuleFailureKind = { kind: ModuleFailureKindTag.Unresolved, specifier, reason };
    this.failures.push(written.fail(this.file, kind));
  }

  namesFileMissingAtBuild(this: Pinned<FileScanner>, index: u32): boolean {
    const source = parsedSource(this.files, this.file);
    if (source === null) return false;
    const names = source.contents.names;
    const isListed = (sites: Lasting<u32[]>): boolean => !(searchBy(sites, x => orderOf(x, index)) instanceof ThrownUsize);
    return isListed(names.filesMissingAtBuildAt.all()) || isListed(names.dataMissingAtBuildAt.all());
  }

  answerOf(this: Pinned<FileScanner>, answer: CodeAnswer): ScannedSite | ThrownCodeFailure {
    let module: ModuleRef;
    switch (answer.kind) {
      case CodeAnswerKind.File: {
        const file = answer.value;
        module = { kind: ModuleRefKind.File, value: file };
        break;
      }
      case CodeAnswerKind.HostModule: {
        const module2 = runtimeModuleFromRegistryId(answer.value);
        if (module2 !== null) module = { kind: ModuleRefKind.Runtime, value: module2 };
        else return new ThrownCodeFailure(CodeFailure.BuiltinModuleNotFound);
        break;
      }
      case CodeAnswerKind.External: {
        const { specifier, what: kind } = answer;
        this.externals.push([specifier, kind]);
        module = { kind: ModuleRefKind.External, importer: this.file, specifier, typeAttribute: null };
        break;
      }
      case CodeAnswerKind.Erased:
        return { kind: ScannedSiteKind.Erased };
      case CodeAnswerKind.Computed:
        return { kind: ScannedSiteKind.AllModules };
      case CodeAnswerKind.NotFound: {
        const reason = answer.value;
        return new ThrownCodeFailure(reason);
      }
    }
    return { kind: ScannedSiteKind.Module, value: module };
  }

  collectRequests(this: Pinned<FileScanner>, sites: Lasting<ScannedSite[]>): Vec<Pinned<RequestDraft>> {
    const requests = RequestList.default();
    const all = this.compiled.analysis.importSites;
    const count = Math.min(all.length, sites.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const answer = sites[i];
      if (answer.kind !== ScannedSiteKind.Module) continue;
      const target = answer.value;
      const kind = site.kind;
      let phase: ImportPhase;
      let isStarExport: boolean;
      switch (kind.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.ExportFrom:
          phase = ImportPhase.Evaluation;
          isStarExport = false;
          break;
        case ImportSiteKindTag.Import: {
          if (isReplacedByObject(target)) continue;
          const import_ = kind.value;
          phase = importPhase(this.hir, import_);
          isStarExport = false;
          break;
        }
        case ImportSiteKindTag.ExportStar: {
          const statement = kind.value;
          phase = ImportPhase.Evaluation;
          isStarExport = isStarExportEntry(this.hir, statement);
          break;
        }
        default:
          continue;
      }
      const phase2 =
        target.kind === ModuleRefKind.File ? phaseOfRequest(fileInterop(this.files, this.sources, target.value).kind, phase) : phase;
      requests.add(new RequestDraft(target, phase2, isStarExport, NO_STAR_PLACE));
    }
    return requests.drafts.moved();
  }
}

export function findTypeAttribute(files: Files, hir: Pinned<FileInInArena>, site: ImportSite): Loader | null {
  const kind = site.kind;
  const isStatement =
    kind.kind === ImportSiteKindTag.Import || kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar;
  const attributes = exprIdSome(site.attributes);
  if (!(isStatement && attributes !== null)) return null;
  const written = fileInImportAttribute(hir, attributes, KNOWN_type);
  const written2 = written !== null ? files.atoms.bytes(written) : null;
  return written2 !== null ? loaderFromString(written2) : null;
}

export function isReplacedByObject(target: ModuleRef): boolean {
  if (target.kind === ModuleRefKind.Runtime) {
    const module = target.value;
    return objectReplacingNamespace(module) !== null;
  }
  return false;
}

function findSpelledModule(given: [SemaAtom, ComputedTarget]): Pinned<SpelledModule> | null {
  const [spelling, target] = given;
  let module: ModuleRef;
  if (target.kind === ComputedTargetKind.File) {
    const file = target.value;
    module = { kind: ModuleRefKind.File, value: file };
  } else {
    const registryId = runtimeModuleFromRegistryId(target.value);
    if (registryId === null) return null;
    module = { kind: ModuleRefKind.Runtime, value: registryId };
  }
  return new SpelledModule(spelling, module, false);
}

export const enum SiteForm {
  Declaration,
  Load,
  Resolve,
  GetBuiltinModule,
  Mock,
}

export function siteForm(site: ImportSiteKind): SiteForm {
  return SITE_FORM_TABLE[site.kind];
}

export function isJsxSite(site: ImportSiteKind): boolean {
  "use inline";
  if (site.kind === ImportSiteKindTag.JsxRuntime || site.kind === ImportSiteKindTag.JsxPackage) return true;
  return false;
}

function diagnosticNode(hir: Pinned<FileInInArena>, site: ImportSite): NodeData {
  const specifier = exprIdSome(site.specifierNode);
  if (specifier !== null) return { kind: NodeDataKind.Expr, value: specifier };
  const kind = site.kind;
  switch (kind.kind) {
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
      return { kind: NodeDataKind.None };
    case ImportSiteKindTag.Import: {
      const import_ = kind.value;
      return { kind: NodeDataKind.Stmt, value: hir.imports[import_].stmt };
    }
    case ImportSiteKindTag.ExportFrom: {
      const export_ = kind.value;
      return { kind: NodeDataKind.Stmt, value: hir.exports[export_].stmt };
    }
    case ImportSiteKindTag.ExportStar: {
      const statement = kind.value;
      return { kind: NodeDataKind.Stmt, value: statement };
    }
    case ImportSiteKindTag.ImportEquals: {
      const import_ = kind.value;
      const list = hir.importEquals;
      return { kind: NodeDataKind.Stmt, value: (list !== null ? list.all() : [])[import_].stmt };
    }
    case ImportSiteKindTag.ImportCall: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.Require: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.RequireResolve: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.ImportMetaRequire: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.ImportMetaResolve: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.GetBuiltinModule: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.MockModule: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.ImportByTestRunner: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
    case ImportSiteKindTag.RequireByTestRunner: {
      const call = kind.value;
      return { kind: NodeDataKind.Expr, value: call };
    }
  }
}

export function importPhase(hir: Pinned<FileInInArena>, import_: ImportId): ImportPhase {
  "use inline";
  if (hir.imports[import_].isDeferred) return ImportPhase.Defer;
  return ImportPhase.Evaluation;
}

export function importCallTypeKind(files: Files, hir: Pinned<FileInInArena>, site: ImportSite, call: ExprId): ImportTypeKind | null {
  const kind = hir.exprs[call].kind;
  const hasOptions = kind.kind !== ExprKindTag.ImportCall || kind.args.len > 1;
  if (!hasOptions) return ImportTypeKind.None;
  const attributes = exprIdSome(site.attributes);
  if (attributes === null) return null;
  const written = fileInImportAttribute(hir, attributes, KNOWN_type);
  if (written === null) return null;
  return isText(files.atoms.bytes(written), "json") ? ImportTypeKind.Json : ImportTypeKind.HostDefined;
}

function phaseOfRequest(target: ModuleKind, written: ImportPhase): ImportPhase {
  "use inline";
  if (target === ModuleKind.CommonJs) return ImportPhase.Evaluation;
  return written;
}

function isStarExportEntry(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  "use inline";
  const kind = hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.ExportStar && atomIsNone(kind.alias)) return true;
  return false;
}

class RequestList implements Value {
  constructor(
    readonly drafts: Inline<Pinned<Vec<Pinned<RequestDraft>>>>,
    readonly positions: Inline<Pinned<HashMap<[ModuleRef, ImportPhase], u32, typeof OfModuleRefAndImportPhase>>>,
    public stars: u32,
  ) {}

  static default(): Pinned<RequestList> {
    "use inline";
    return new RequestList(new Vec<Pinned<RequestDraft>>(), HashMap.default2(OfModuleRefAndImportPhase), 0);
  }

  add(this: Pinned<RequestList>, draft: Pinned<RequestDraft>): void {
    const position2 = this.find(draft.target, draft.phase);
    let position: usize;
    if (position2 !== null) {
      position = position2;
    } else {
      this.push(new RequestDraft(draft.target, draft.phase, /* isStarExport */ false, draft.starPlace));
      position = this.drafts.length - 1;
    }
    const listed = this.drafts.room[position];
    if (draft.isStarExport && !listed.isStarExport) {
      listed.isStarExport = true;
      listed.starPlace = this.stars;
      this.stars = (this.stars + 1) >>> 0;
    }
  }

  find(this: Pinned<RequestList>, target: ModuleRef, phase: ImportPhase): usize | null {
    if (this.drafts.length > MAX_SCANNED_REQUESTS) {
      const position = this.positions.get([target, phase]);
      return position;
    }
    const all = this.drafts.all();
    return positionFrom(0, all.length, i => {
      const draft = all[i];
      return equalsModuleRef(draft.target, target) && draft.phase === phase;
    });
  }

  push(this: Pinned<RequestList>, draft: Pinned<RequestDraft>): void {
    this.drafts.push(draft.copy());
    if (this.drafts.length > MAX_SCANNED_REQUESTS) {
      const first = this.positions.rows.keys.length;
      const from = first >>> 0;
      const count = this.drafts.length - first;
      for (let i = 0; i < count; i++) {
        const position = from + i;
        const draft = this.drafts.room[first + i];
        const k = draft.target;
        const draftK = draft.phase;
        this.positions.insert([k, draftK], position);
      }
    }
  }
}

export class FinishedRequests implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Pinned<Vec<Pinned<ModuleRequest>>>>>>,
    readonly innerModules: Inline<Pinned<Vec<[ModuleRef, Pinned<Vec<Pinned<ModuleRequest>>>]>>>,
    readonly filesWithLateStars: Inline<Pinned<Vec<FileId>>>,
  ) {}
}

function findModulesWithNamesOfMocks(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  mockedModules: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
): Pinned<HashSet<ModuleRef, typeof OfModuleRef>> {
  const found = pinned(mockedModules.clone());
  if (found.all.length === 0) return found;
  const filesWithStarOver = pinned(HashMap.default2<ModuleRef, Pinned<Vec<FileId>>, typeof OfModuleRef>(OfModuleRef));
  for (const file of modules.recordFiles.all()) {
    const fileScan = scans.find(file);
    const requests: Lasting<Pinned<RequestDraft>[]> = fileScan !== null ? fileScan.requests.all() : [];
    for (const draft of requests) {
      if (!draft.isStarExport) continue;
      const fileIds = filesWithStarOver.getOrInsertWith(draft.target, () => new Vec<u32>());
      fileIds.push(file);
    }
  }
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(found.all.all(), 0);
  const pending = pinned(new Vec<ModuleRef>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) pending.push(next);
  while (pending.length > 0) {
    const module = pending.pop();
    const equalsModuleRef2 = filesWithStarOver.lookUp(module);
    const fileIds: Lasting<FileId[]> = equalsModuleRef2 !== undefined ? equalsModuleRef2.all() : [];
    for (const file of fileIds) {
      if (found.insert({ kind: ModuleRefKind.File, value: file })) pending.push({ kind: ModuleRefKind.File, value: file });
    }
  }
  return found;
}

export function finishRequests(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  order: EvaluationOrder,
  sites: Pinned<PlannedSites>,
  mockedModules: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
): Pinned<FinishedRequests> {
  const modulesWithNamesOfMock = findModulesWithNamesOfMocks(scans, modules, mockedModules);
  const finishFile = (given: FileId): Pinned<Vec<Pinned<ModuleRequest>>> => {
    const isAnyMockNamed = modulesWithNamesOfMock.all.length !== 0;
    const hasNamesOfMock = modulesWithNamesOfMock.has({ kind: ModuleRefKind.File, value: given });
    const reachesAnotherMock = (): boolean => {
      const fileScan = scans.find(given);
      const all: Lasting<Pinned<FileScan>[]> = fileScan !== null ? [fileScan] : [];
      const vec = pinned(new Vec<Pinned<RequestDraft>>());
      for (const part of all) {
        for (const request of part.requests.all()) vec.push(request);
      }
      let left = vec.all();
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!item.isStarExport) continue;
        if (modulesWithNamesOfMock.has(item.target)) {
          found = true;
          break;
        }
      }
      return found;
    };
    let tablesFollowsEveryStar = tables.followsEveryStar(given);
    if (!tablesFollowsEveryStar) {
      tablesFollowsEveryStar = hasNamesOfMock;
      if (tablesFollowsEveryStar) {
        tablesFollowsEveryStar = !mockedModules.has({ kind: ModuleRefKind.File, value: given }) || reachesAnotherMock();
      }
    }
    const followsEveryStar = tablesFollowsEveryStar;
    const finishRequest = (draft: Pinned<RequestDraft>): Pinned<ModuleRequest> => {
      const base = ModuleRequest.import(draft.target);
      return new ModuleRequest(
        base.target,
        draft.phase,
        draft.isStarExport,
        /* isDynamicStarExport */ draft.isStarExport && (followsEveryStar || tables.hasDynamicNames(draft.target)),
        base.kind,
        isAnyMockNamed ? draft.starPlace : NO_STAR_PLACE,
      );
    };
    const scan = scans.find(given);
    if (scan !== null) {
      const all = scan.requests.all();
      const vec = pinned(new Vec<Pinned<ModuleRequest>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(finishRequest(item));
      return vec;
    }
    return new Vec<Pinned<ModuleRequest>>();
  };
  const all = modules.getInnerModules();
  const list = mappedList<u32, Pinned<Vec<Pinned<ModuleRequest>>>>(modules.recordFiles.all(), item => finishFile(item));
  const vec = pinned(new Vec<[ModuleRef, Pinned<Vec<Pinned<ModuleRequest>>>]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([{ kind: ModuleRefKind.Inner, file: item[0], callback: item[1] }, new Vec<Pinned<ModuleRequest>>()]);
  const finished = pinned(new FinishedRequests(list.moved(), vec.moved(), new Vec<u32>()));
  if (modulesWithNamesOfMock.all.length !== 0) {
    const hasLateStar = (requests: Lasting<Pinned<ModuleRequest>[]>): boolean => {
      const vec = pinned(new Vec<u32>());
      for (const request of requests) {
        if (request.starPlace === NO_STAR_PLACE) continue;
        vec.push(request.starPlace);
      }
      const all = vec.all();
      return !allFrom(1, all.length, i => {
        return orderOf(all[i - 1], all[i]) <= 0;
      });
    };
    const all = modules.recordFiles.all();
    const moduleRequests = finished.files.all();
    const count = Math.min(all.length, moduleRequests.length);
    const vec = pinned(new Vec<u32>());
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const requests = moduleRequests[i];
      if (!hasLateStar(requests.all())) continue;
      vec.push(item);
    }
    finished.filesWithLateStars.become(vec);
    sortPart(finished.filesWithLateStars.room, 0, finished.filesWithLateStars.length, (x, y) => fileIdCmp(x, y));
  }
  const seen = pinned(HashSet.default2<[ModuleRef, ModuleRef], typeof OfModuleRefAndModuleRef>(OfModuleRefAndModuleRef));
  const moduleRequests = finished.files.all();
  const modulesAll = modules.recordFiles.all();
  const count = Math.min(moduleRequests.length, modulesAll.length);
  for (let i = 0; i < count; i++) {
    const requests = moduleRequests[i];
    const file = modulesAll[i];
    seen.places.clear();
    seen.all.length = 0;
    const plannedSites = sites.of(file);
    const candidatesOf = sites.candidatesOf(file);
    for (const plannedSite of plannedSites) {
      if (!plannedSite.evaluates) continue;
      const { referrer, target } = plannedSite;
      if (!seen.insert([referrer, target])) continue;
      const completes = !order.half(target);
      const request = ModuleRequest.require(target, completes);
      if (referrer.kind === ModuleRefKind.Inner) {
        const position = modules.innerModulePosition(referrer.file, referrer.callback);
        const position2 = position!;
        finished.innerModules.room[position2][1].push(request.copy());
      } else {
        requests.push(request.copy());
      }
    }
    for (const [referrer, target] of candidatesOf) {
      if (!seen.insert([referrer, target])) continue;
      const completes = !order.half(target);
      const request = ModuleRequest.require(target, completes);
      if (referrer.kind === ModuleRefKind.Inner) {
        const position = modules.innerModulePosition(referrer.file, referrer.callback);
        const position2 = position!;
        finished.innerModules.room[position2][1].push(request.copy());
      } else {
        requests.push(request.copy());
      }
    }
  }
  return finished;
}

export function finishSiteAnswers(
  files: Files,
  scans: Pinned<Scans>,
  file: FileId,
  failures: NumberedFailures,
): Vec<[ImportSiteKind, StoredSiteAnswer]> {
  const scan = scans.of(file);
  const sites = filesAnalysis(files, file).importSites;
  const all = scan.sites.all();
  const count = Math.min(sites.length, all.length);
  const finishSite = (given: [[ImportSite, ScannedSite], u32]): [ImportSiteKind, StoredSiteAnswer] => {
    const site = given[0][0];
    const answer = given[0][1];
    const index = given[1];
    let storedAnswer: StoredSiteAnswer;
    switch (answer.kind) {
      case ScannedSiteKind.Module: {
        const module = answer.value;
        storedAnswer = { kind: StoredSiteAnswerKind.Module, value: module };
        break;
      }
      case ScannedSiteKind.Unresolved:
        storedAnswer = finishUnresolvedSite(scan, file, index, failures);
        break;
      case ScannedSiteKind.AllModules:
        storedAnswer = { kind: StoredSiteAnswerKind.AllModules };
        break;
      case ScannedSiteKind.Candidates: {
        const range = answer.value;
        storedAnswer = { kind: StoredSiteAnswerKind.Candidates, value: range };
        break;
      }
      case ScannedSiteKind.Erased:
        storedAnswer = { kind: StoredSiteAnswerKind.Erased };
        break;
    }
    return [site.kind, storedAnswer];
  };
  const vec = pinned(new Vec<[ImportSiteKind, StoredSiteAnswer]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push(finishSite([[sites[i], all[i]], i]));
  return vec.moved();
}

function finishUnresolvedSite(scan: Pinned<FileScan>, file: FileId, index: u32, failures: NumberedFailures): StoredSiteAnswer {
  const order = new FailureOrder(index, { kind: SitePartKind.Specifier });
  const list = scan.failures;
  const position = searchBy(list.all(), x => x.order.cmp2(order));
  if (position instanceof ThrownUsize) unreachable();
  const pending = list.room[position];
  if (pending.failure.effect() === FailureEffect.ThrowsAtSite) {
    return { kind: StoredSiteAnswerKind.Failed, value: failures.idOf(file, order) };
  }
  return { kind: StoredSiteAnswerKind.Erased };
}
