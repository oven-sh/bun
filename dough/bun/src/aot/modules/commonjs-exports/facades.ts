"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { forEachMut } from "../../ir/parallel.ts";
import {
  type ExportBinding,
  ExportBindingKind,
  ImportBindingKind,
  ModuleExport,
  type SyntheticExportId,
  syntheticExportIdCmp,
} from "../bindings.ts";
import { type CommonJsExports, type CommonJsImport, type CommonJsInput, TargetKind } from "../commonjs-exports.ts";
import type { ExportTables } from "../exports.ts";
import type { FailureOrder, ModuleFailureId } from "../failures.ts";
import { type FileImports, type PendingBinding, PendingBindingKind } from "../imports.ts";
import type { ModuleSet } from "../module-set.ts";
import { type ModuleRef, ModuleRefKind, Shape, equalsModuleRef } from "../plan.ts";
import type { FileScan, Scans } from "../requests.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { ImportPhase, ModuleKind } from "../../../codegen/aot-schema.ts";
import { fileIdAndU32CmpOrd2 } from "../../../common/answers.ts";
import { OfFileIdAndSyntheticExportId } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_default, type SemaAtom } from "../../../sema/atom.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { jsxImportExportName } from "../../../sema/import-sites/jsx.ts";
import { type FileId, fileIdCmp } from "../../../sema/program.ts";
import { sharedSortUnstableBy, sharedSortUnstableByKey } from "../../../sema/util.ts";

const NO_FACADE: u32 = 0xffffffff;

export class Facade implements Value {
  constructor(
    readonly file: FileId,
    readonly copies: Inline<Pinned<Vec<SyntheticExportId>>>,
    readonly ranks: Inline<Pinned<Vec<u32>>>,
    readonly exports: Inline<Pinned<Vec<Pinned<ModuleExport>>>>,
    public captures: boolean,
  ) {}
}

class AbsentName implements Value {
  constructor(
    readonly imported: CommonJsImport,
    readonly order: FailureOrder,
  ) {}
}

export class UnnumberedCheck implements Value {
  constructor(
    readonly copy_: SyntheticExportId,
    readonly importer: FileId,
    readonly order: FailureOrder,
  ) {}
}

class RequestedName implements Value {
  constructor(
    readonly importer: FileId,
    readonly exporter: FileId,
    readonly owner: ModuleRef,
    readonly name: SemaAtom,
  ) {}
}

class ImportedName implements Value {
  constructor(
    readonly exporter: FileId,
    readonly owner: FileId,
    readonly name: SemaAtom,
    readonly copy_: SyntheticExportId,
  ) {}
}

class SeenNamespace implements Value {
  constructor(
    public file: FileId,
    public names: Pinned<Vec<SemaAtom>> | null,
  ) {}
}

class DecisionInputs implements Value {
  constructor(
    readonly writtenImports: Inline<Pinned<Vec<CommonJsImport>>>,
    readonly namesRead: Inline<Pinned<Vec<RequestedName>>>,
    readonly importedFiles: Inline<Pinned<Vec<FileId>>>,
    readonly absentNames: Inline<Pinned<Vec<AbsentName>>>,
    readonly linkedImporters: Inline<Pinned<Vec<[FileId, Pinned<Vec<FileId>>]>>>,
    readonly droppedNames: Inline<Pinned<Vec<CommonJsImport>>>,
  ) {}

  moved(): DecisionInputs {
    return new DecisionInputs(
      this.writtenImports.moved(),
      this.namesRead.moved(),
      this.importedFiles.moved(),
      this.absentNames.moved(),
      this.linkedImporters.moved(),
      this.droppedNames.moved(),
    );
  }

  become(this: Pinned<DecisionInputs>, other: DecisionInputs): void {
    this.writtenImports.become(other.writtenImports);
    this.namesRead.become(other.namesRead);
    this.importedFiles.become(other.importedFiles);
    this.absentNames.become(other.absentNames);
    this.linkedImporters.become(other.linkedImporters);
    this.droppedNames.become(other.droppedNames);
  }

  static default(): Pinned<DecisionInputs> {
    "use inline";
    return new DecisionInputs(
      /* writtenImports */ new Vec<CommonJsImport>(),
      /* namesRead */ new Vec<RequestedName>(),
      /* importedFiles */ new Vec<u32>(),
      new Vec<AbsentName>(),
      /* linkedImporters */ new Vec<[u32, Pinned<Vec<u32>>]>(),
      /* droppedNames */ new Vec<CommonJsImport>(),
    );
  }

  findNamesToCheck(this: Pinned<DecisionInputs>, input: Pinned<CommonJsInput>, tables: Pinned<ExportTables>): void {
    if (tables.absentCommonjsNames.length === 0) return;
    const { scans, modules } = input;
    const fileCount = input.bind.files.modules.length;
    const all = tables.absentCommonjsNames.all();
    const vec = pinned(new Vec<AbsentName>());
    vec.reserve(all.length);
    for (const item of all) vec.push(new AbsentName(item[0], item[1]));
    this.absentNames.become(vec);
    const importers = mappedList<AbsentName, u32>(this.absentNames.all(), item => item.imported.importer);
    const isImporter = pinned(vecOf<boolean>(filled(fileCount, false)));
    for (const importer of importers.all()) isImporter.room[importer] = true;
    const links = pinned(collectImportsBetweenEsModules(scans, modules));
    const leadsToImporter = pinned(findModulesThatLeadTo(importers, links.all(), fileCount));
    links.retain(link => leadsToImporter.room[link[1]]);
    const linksAll = links.all();
    const counts = pinned(vecOf(filled<u32>(fileCount + 1, 0)));
    for (const [file] of linksAll) {
      const at = file + 1;
      counts.room[at] = (counts.room[at] + 1) >>> 0;
    }
    const firstLinks = pinned(sumCounts(counts));
    const modulesAll = modules.compiledFiles.all();
    const vec2 = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
    for (const item of modulesAll) {
      if (!leadsToImporter.room[item]) continue;
      if (!input.isPrefixRoot(item)) continue;
      vec2.push([item, new Vec<u32>()]);
    }
    this.linkedImporters.become(vec2);
    const inParallel = input.bind.inParallel;
    forEachMut<[FileId, Pinned<Vec<FileId>>]>(this.linkedImporters.all(), inParallel, given => {
      const linked = given.value[1];
      linked.become(listImportersInLinkOrder(given.value[0], links.all(), firstLinks.all(), isImporter.all()));
    });
  }
}

export class Facades implements Value {
  constructor(
    readonly inputs: Inline<Pinned<DecisionInputs>>,
    readonly importedNames: Inline<Pinned<Vec<ImportedName>>>,
    readonly placesByOwner: Inline<Pinned<Vec<[FileId, u32]>>>,
    readonly seenNamespaces: Inline<Pinned<Vec<Pinned<SeenNamespace>>>>,
    readonly copiesThatStayEmpty: Inline<Pinned<Vec<SyntheticExportId>>>,
    readonly facadeIndices: Inline<Pinned<Vec<u32>>>,
    readonly facades: Inline<Pinned<Vec<Pinned<Facade>>>>,
    readonly unnumberedChecks: Inline<Pinned<Vec<[FileId, Pinned<Vec<UnnumberedCheck>>]>>>,
    readonly checks: Inline<Pinned<Vec<[FileId, Pinned<Vec<[SyntheticExportId, ModuleFailureId]>>]>>>,
  ) {}

  moved(): Facades {
    return new Facades(
      this.inputs.moved(),
      this.importedNames.moved(),
      this.placesByOwner.moved(),
      this.seenNamespaces.moved(),
      this.copiesThatStayEmpty.moved(),
      this.facadeIndices.moved(),
      this.facades.moved(),
      this.unnumberedChecks.moved(),
      this.checks.moved(),
    );
  }

  become(this: Pinned<Facades>, other: Facades): void {
    this.inputs.become(other.inputs);
    this.importedNames.become(other.importedNames);
    this.placesByOwner.become(other.placesByOwner);
    this.seenNamespaces.become(other.seenNamespaces);
    this.copiesThatStayEmpty.become(other.copiesThatStayEmpty);
    this.facadeIndices.become(other.facadeIndices);
    this.facades.become(other.facades);
    this.unnumberedChecks.become(other.unnumberedChecks);
    this.checks.become(other.checks);
  }

  static default(): Pinned<Facades> {
    return new Facades(
      DecisionInputs.default().moved(),
      /* importedNames */ new Vec<ImportedName>(),
      /* placesByOwner */ new Vec<[u32, u32]>(),
      new Vec<Pinned<SeenNamespace>>(),
      /* copiesThatStayEmpty */ new Vec<u32>(),
      /* facadeIndices */ new Vec<u32>(),
      new Vec<Pinned<Facade>>(),
      new Vec<[u32, Pinned<Vec<UnnumberedCheck>>]>(),
      /* checks */ new Vec<[u32, Pinned<Vec<[u32, u32]>>]>(),
    );
  }

  static new(input: Pinned<CommonJsInput>, tables: Pinned<ExportTables>, imports: Lasting<Pinned<FileImports>[]>): Pinned<Facades> {
    const files = input.bind.files;
    const { scans, modules } = input;
    const all = collectSeenNamespaces(modules, tables, imports).all();
    const writtenImports = pinned(tables.commonjsImports.clone());
    const namesRead = pinned(collectNamesRead(input, tables, imports));
    const importedFiles = pinned(collectImportedFiles(scans, modules));
    const droppedNames = pinned(tables.droppedCommonjsNames.clone());
    const inputs = pinned(
      new DecisionInputs(
        writtenImports.moved(),
        namesRead.moved(),
        importedFiles.moved(),
        new Vec<AbsentName>(),
        /* linkedImporters */ new Vec<[u32, Pinned<Vec<u32>>]>(),
        droppedNames.moved(),
      ),
    );
    inputs.findNamesToCheck(input, tables);
    const vec = pinned(new Vec<Pinned<SeenNamespace>>());
    vec.reserve(all.length);
    for (const item of all) {
      const names = tables.commonjs.namesOf({ kind: ModuleRefKind.File, value: item });
      if (names !== null) {
        const bytes = (name: SemaAtom): Bytes => files.atoms.bytes(name);
        sharedSortUnstableBy<SemaAtom>(names.all(), (given, given2) => orderUtf16(bytes(given), bytes(given2)));
      }
      vec.push(new SeenNamespace(item, names));
    }
    return new Facades(
      inputs.moved(),
      /* importedNames */ new Vec<ImportedName>(),
      /* placesByOwner */ new Vec<[u32, u32]>(),
      /* seenNamespaces */ vec.moved(),
      /* copiesThatStayEmpty */ new Vec<u32>(),
      /* facadeIndices */ vecOf<u32>(filled<u32>(files.modules.length, NO_FACADE)),
      new Vec<Pinned<Facade>>(),
      new Vec<[u32, Pinned<Vec<UnnumberedCheck>>]>(),
      /* checks */ new Vec<[u32, Pinned<Vec<[u32, u32]>>]>(),
    );
  }

  find(this: Pinned<Facades>, file: FileId): Pinned<Facade> | null {
    "use inline";
    if (file >= this.facadeIndices.length) return null;
    const place = this.facadeIndices.room[file];
    return place < this.facades.length ? this.facades.room[place] : null;
  }

  ensureFacade(this: Pinned<Facades>, file: FileId): Pinned<Facade> {
    if (this.facadeIndices.room[file] === NO_FACADE) {
      this.facadeIndices.room[file] = this.facades.length;
      this.facades.push(
        new Facade(
          file,
          /* copies */ new Vec<u32>(),
          /* ranks */ new Vec<u32>(),
          /* exports */ new Vec<Pinned<ModuleExport>>(),
          /* captures */ false,
        ),
      );
    }
    return this.facades.room[this.facadeIndices.room[file]];
  }

  findSeenNamespace(this: Pinned<Facades>, file: FileId): usize | ThrownUsize {
    "use inline";
    const seen = this.seenNamespaces;
    const result = searchBy(seen.all(), x => fileIdCmp(x.file, file));
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  addCopy(this: Pinned<Facades>, exporter: FileId, owner: FileId, copy_: SyntheticExportId, rank: u32): void {
    const facade = this.ensureFacade(exporter);
    if (!facade.copies.all().includes(copy_)) {
      const place = partitionPoint(facade.ranks.room, 0, facade.ranks.length, given => given < rank);
      facade.copies.insert(place, copy_);
      facade.ranks.insert(place, rank);
    }
    this.ensureFacade(owner);
  }

  listImportedNames(
    this: Pinned<Facades>,
    exports: Pinned<CommonJsExports>,
    written: Pinned<Vec<CommonJsImport>>,
    read: Pinned<Vec<RequestedName>>,
  ): void {
    const all = written.all();
    const requestedNames = read.all();
    const requested = pinned(new Vec<[RequestedName, u32]>());
    let count = 0;
    for (const item of all) {
      const f = (imported: CommonJsImport): RequestedName | null => {
        const { importer, exporter } = imported;
        const ownerOf = exports.ownerOf({ kind: ModuleRefKind.File, value: exporter }, imported.name);
        if (ownerOf === null) return null;
        const [owner, name] = ownerOf;
        return new RequestedName(importer, exporter, owner, name);
      };
      const requestedName = f(item);
      if (requestedName === null) continue;
      const i = count++;
      requested.push([requestedName, i]);
    }
    for (const requestedName of requestedNames) {
      const i = count++;
      requested.push([requestedName, i]);
    }
    sharedSortUnstableByKey(
      requested.all(),
      ([givenRequested, site]: [RequestedName, u32]): [FileId, u32] => {
        return [givenRequested.importer, site];
      },
      fileIdAndU32CmpOrd2,
    );
    const listed = pinned(HashSet.default2<[FileId, SyntheticExportId], typeof OfFileIdAndSyntheticExportId>(OfFileIdAndSyntheticExportId));
    const requestedNames2 = requested.all();
    const vec = pinned(new Vec<ImportedName>());
    for (const item of requestedNames2) {
      const f = ([requested]: [RequestedName, u32]): ImportedName | null => {
        const { exporter, name, owner: x } = requested;
        if (x.kind !== ModuleRefKind.File) return null;
        const owner = x.value;
        const k = requested.owner;
        const copy_ = exports.ids.lookUp([k, name]);
        if (copy_ === undefined) return null;
        return listed.insert([exporter, copy_]) ? new ImportedName(exporter, owner, name, copy_) : null;
      };
      const importedName = f(item);
      if (importedName === null) continue;
      vec.push(importedName);
    }
    this.importedNames.become(vec);
    const importedNames = this.importedNames.all();
    const importedNamesCount = importedNames.length;
    const vec2 = pinned(new Vec<[u32, u32]>());
    vec2.reserve(importedNamesCount);
    for (let i = 0; i < importedNamesCount; i++) vec2.push([importedNames[i].owner, i]);
    this.placesByOwner.become(vec2);
    sortPart(this.placesByOwner.room, 0, this.placesByOwner.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
    });
  }

  addImportedName(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, place: u32): void {
    const importedName = this.importedNames.room[place];
    const { exporter, owner, name, copy_ } = importedName;
    const module: ModuleRef = { kind: ModuleRefKind.File, value: owner };
    if (exports.isImportBoundToVariable(module, name)) return;
    this.addCopy(exporter, owner, copy_, place);
    if (isKnownOnlyAtRunTime(exports, module, name)) this.ensureFacade(owner).captures = true;
  }

  exportOf(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, file: FileId, name: SemaAtom, rank: u32): Pinned<ModuleExport> | null {
    const importedTarget = exports.importedTarget({ kind: ModuleRefKind.File, value: file }, name);
    let binding: ExportBinding;
    switch (importedTarget.kind) {
      case TargetKind.Binding: {
        const symbol = importedTarget.value;
        binding = { kind: ExportBindingKind.Variable, value: symbol };
        break;
      }
      case TargetKind.Nothing:
        return null;
      case TargetKind.Name: {
        const owner = importedTarget.first;
        const ownerName = importedTarget.second;
        const copy_ = exports.ids.lookUp([owner, ownerName]);
        if (copy_ === undefined) return null;
        if (owner.kind === ModuleRefKind.File) {
          const ownerFile = owner.value;
          if (!exports.isImportBoundToVariable(owner, ownerName)) this.addCopy(file, ownerFile, copy_, rank);
        }
        binding = { kind: ExportBindingKind.Synthetic, value: copy_ };
        break;
      }
    }
    return new ModuleExport(name, binding, /* isFromStarExport */ false, /* canBeAmbiguous */ false);
  }

  addSeenNamespace(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, place: usize): void {
    const file = this.seenNamespaces.room[place].file;
    const module: ModuleRef = { kind: ModuleRefKind.File, value: file };
    const isSaidByText = exports.shape(module) === Shape.Names && exports.marker(module) !== null;
    const names = this.seenNamespaces.room[place].names;
    this.seenNamespaces.room[place].names = null;
    const firstRank = this.importedNames.length;
    let table: Pinned<Vec<Pinned<ModuleExport>>> | null;
    if (names !== null && isSaidByText) {
      const table2 = pinned(roomy<Pinned<ModuleExport>>(names.length));
      const all = names.all();
      const count = all.length;
      for (let i = 0; i < count; i++) {
        const rank = firstRank + i;
        const name = all[i];
        const exportOf = this.exportOf(exports, file, name, rank);
        if (exportOf !== null) table2.push(exportOf);
      }
      table = table2;
    } else {
      table = null;
    }
    this.seenNamespaces.room[place].names = names;
    const facade = this.ensureFacade(file);
    if (table !== null) {
      facade.exports.become(table);
      return;
    }
    facade.captures = true;
    facade.exports.length = 0;
  }

  addImportedFile(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, file: FileId): void {
    const text = exports.textOf({ kind: ModuleRefKind.File, value: file });
    if (text === null || !text.hasNames || exports.hasGetterForUnknownName(text)) this.ensureFacade(file).captures = true;
  }

  decideChecks(
    this: Pinned<Facades>,
    exports: Pinned<CommonJsExports>,
    absentNames: Lasting<AbsentName[]>,
    linkedImporters: Pinned<Vec<[FileId, Pinned<Vec<FileId>>]>>,
    droppedNames: Pinned<Vec<CommonJsImport>>,
  ): void {
    const copyOf2 = (imported: CommonJsImport): SyntheticExportId | null => {
      const owner = exports.ownerOf({ kind: ModuleRefKind.File, value: imported.exporter }, imported.name);
      if (owner === null) return null;
      return exports.ids.get(owner);
    };
    const all = linkedImporters.all();
    for (const [root, importers] of all) {
      const checks = pinned(new Vec<UnnumberedCheck>());
      for (const importer of importers.all()) {
        const first = partitionPoint(absentNames, 0, absentNames.length, it => fileIdCmp(it.imported.importer, importer) < 0);
        for (let i = first; i < absentNames.length; i++) {
          const absent = absentNames[i];
          if (absent.imported.importer !== importer) break;
          const copy_ = copyOf2(absent.imported);
          if (copy_ !== null) checks.push(new UnnumberedCheck(copy_, importer, absent.order));
        }
      }
      if (checks.length !== 0) this.unnumberedChecks.push([root, checks]);
    }
    const commonJsImports = droppedNames.all();
    const vec = pinned(new Vec<u32>());
    for (const commonJsImport of commonJsImports) {
      const syntheticExportId = copyOf2(commonJsImport);
      if (syntheticExportId === null) continue;
      vec.push(syntheticExportId);
    }
    this.copiesThatStayEmpty.become(vec);
    sortPart(this.copiesThatStayEmpty.room, 0, this.copiesThatStayEmpty.length, (x, y) => syntheticExportIdCmp(x, y));
    this.copiesThatStayEmpty.dedup((x, y) => x === y);
  }

  decide(this: Pinned<Facades>, exports: Pinned<CommonJsExports>): void {
    const inputs = pinned(this.inputs.moved());
    this.inputs.become(DecisionInputs.default());
    this.listImportedNames(exports, inputs.writtenImports.moved(), inputs.namesRead.moved());
    const end = this.importedNames.length;
    for (let place = 0; place < end; place++) this.addImportedName(exports, place);
    const end2 = this.seenNamespaces.length;
    for (let place = 0; place < end2; place++) this.addSeenNamespace(exports, place);
    for (const file of inputs.importedFiles.all()) this.addImportedFile(exports, file);
    this.decideChecks(exports, inputs.absentNames.all(), inputs.linkedImporters.moved(), inputs.droppedNames.moved());
  }

  seeNamespace(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, file: FileId): void {
    const result = this.findSeenNamespace(file);
    if (result instanceof ThrownUsize) {
      const place = result.error;
      const namespace = pinned(new SeenNamespace(file, null));
      this.seenNamespaces.insert(place, namespace);
      this.addSeenNamespace(exports, place);
    }
  }

  decideBehind(this: Pinned<Facades>, exports: Pinned<CommonJsExports>, module: ModuleRef): void {
    if (module.kind !== ModuleRefKind.File) return;
    const file = module.value;
    const first = partitionPoint(this.placesByOwner.room, 0, this.placesByOwner.length, entry => fileIdCmp(entry[0], file) < 0);
    const count = partitionPoint(this.placesByOwner.room, first, this.placesByOwner.length, entry => entry[0] === file);
    const end = first + count;
    for (let at = first; at < end; at++) this.addImportedName(exports, this.placesByOwner.room[at][1]);
    const place = this.findSeenNamespace(file);
    if (!(place instanceof ThrownUsize)) this.addSeenNamespace(exports, place);
  }
}

export function collectSeenNamespaces(
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  imports: Lasting<Pinned<FileImports>[]>,
): Vec<FileId> {
  const seen = pinned(tables.commonjsNamespaceLoads.clone());
  for (const fileImports of imports) {
    const all = fileImports.bindings.all();
    const values = fileImports.namespaceValues;
    for (const [, binding] of all) {
      const fileId =
        binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Namespace
          ? modules.findCommonjsFile(binding.value.module)
          : null;
      if (fileId === null) continue;
      const moduleRef: ModuleRef = { kind: ModuleRefKind.File, value: fileId };
      if (!values.all().some(other => equalsModuleRef(other, moduleRef))) continue;
      seen.push(fileId);
    }
    for (const mockedModule of fileImports.mockedModules.all()) {
      const commonjsFile = modules.findCommonjsFile(mockedModule);
      if (commonjsFile === null) continue;
      seen.push(commonjsFile);
    }
  }
  sortPart(seen.room, 0, seen.length, (x, y) => fileIdCmp(x, y));
  seen.dedup((x, y) => x === y);
  return seen.moved();
}

function findEsModule(scans: Pinned<Scans>, file: FileId): Pinned<FileScan> | null {
  "use inline";
  const scan = scans.find(file);
  if (scan === null) return null;
  return scan.interop.kind === ModuleKind.SourceText ? scan : null;
}

function collectImportedFiles(scans: Pinned<Scans>, modules: Pinned<ModuleSet>): Vec<FileId> {
  const imported = pinned(new Vec<u32>());
  for (const importer of modules.compiledFiles.all()) {
    const scan = findEsModule(scans, importer);
    if (scan === null) continue;
    for (const request of scan.requests.all()) {
      if (request.phase !== ImportPhase.Evaluation) continue;
      const commonjsFile = modules.findCommonjsFile(request.target);
      if (commonjsFile === null) continue;
      imported.push(commonjsFile);
    }
  }
  sortPart(imported.room, 0, imported.length, (x, y) => fileIdCmp(x, y));
  imported.dedup((x, y) => x === y);
  return imported.moved();
}

function collectNamesRead(
  input: Pinned<CommonJsInput>,
  tables: Pinned<ExportTables>,
  imports: Lasting<Pinned<FileImports>[]>,
): Vec<RequestedName> {
  const files = input.bind.files;
  const modules = input.modules;
  const names = pinned(new Vec<RequestedName>());
  const all = modules.compiledFiles.all();
  const count = Math.min(all.length, imports.length);
  for (let i = 0; i < count; i++) {
    const importer = all[i];
    const fileImports = imports[i];
    const add = (binding: PendingBinding, named: ModuleRef, writtenName: SemaAtom): void => {
      if (binding.kind === PendingBindingKind.Synthetic) {
        const { module, name } = binding;
        const exporter = tables.findCommonjsExporter(modules, named, writtenName);
        if (exporter !== null) {
          names.push(new RequestedName(importer, exporter, /* owner */ module, name));
          return;
        }
      }
    };
    const hir = files.hir(importer);
    const pendingBindings = fileImports.members.all();
    const accessedModules = fileImports.accessed.all();
    const count2 = Math.min(pendingBindings.length, accessedModules.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const pendingBinding = pendingBindings[i2];
      const accessedModule = accessedModules[i2];
      const [member, binding] = pendingBinding;
      const accessed = accessedModule[1];
      if (accessed.isImported) {
        const key = fileInMemberKey(hir, member);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const name = getValueOfMemberKey(key[1]);
          add(binding, accessed.module, name);
        }
      }
    }
    for (const jsx of fileImports.jsx.all()) {
      const exporter = jsx.exporter;
      if (exporter !== null) {
        const name = files.atoms.intern(jsxImportExportName(jsx.import_));
        add(jsx.binding, exporter, name);
      }
    }
  }
  return names.moved();
}

function collectImportsBetweenEsModules(scans: Pinned<Scans>, modules: Pinned<ModuleSet>): Vec<[FileId, FileId]> {
  const imports = pinned(new Vec<[u32, u32]>());
  for (const importer of modules.compiledFiles.all()) {
    const scan = findEsModule(scans, importer);
    if (scan === null) continue;
    for (const request of scan.requests.all()) {
      const target = request.target;
      const fileId = target.kind === ModuleRefKind.File && findEsModule(scans, target.value) !== null ? target.value : null;
      if (fileId === null) continue;
      imports.push([importer, fileId]);
    }
  }
  return imports.moved();
}

function findModulesThatLeadTo(targets: Pinned<Vec<FileId>>, imports: Lasting<[FileId, FileId][]>, fileCount: usize): Vec<boolean> {
  const counts = pinned(vecOf(filled<u32>(fileCount + 1, 0)));
  for (const [, file] of imports) {
    const at = file + 1;
    counts.room[at] = (counts.room[at] + 1) >>> 0;
  }
  const ends = pinned(sumCounts(counts));
  const importers = pinned(vecOf(filled<u32>(imports.length, 0)));
  for (const [importer, imported] of imports) {
    importers.room[ends.room[imported]] = importer;
    ends.room[imported] = (ends.room[imported] + 1) >>> 0;
  }
  const leadsThere = pinned(vecOf(filled(fileCount, false)));
  while (targets.length > 0) {
    const file = targets.pop();
    const old = leadsThere.room[file];
    leadsThere.room[file] = true;
    if (old) continue;
    const first = file === 0 ? 0 : ends.room[file - 1];
    targets.add(subarray(importers.room, first, ends.room[file]));
  }
  return leadsThere.moved();
}

function sumCounts(counts: Pinned<Vec<u32>>): Vec<u32> {
  "use inline";
  const end = counts.length;
  for (let file = 1; file < end; file++) counts.room[file] = (counts.room[file] + counts.room[file - 1]) >>> 0;
  return counts.moved();
}

function listImportersInLinkOrder(
  root: FileId,
  imports: Lasting<[FileId, FileId][]>,
  firstImports: Lasting<u32[]>,
  isImporter: Lasting<boolean[]>,
): Vec<FileId> {
  const firstImportOf = (file: FileId): usize => firstImports[file];
  const order = pinned(new Vec<u32>());
  const isVisited = pinned(vecOf(filled(isImporter.length, false)));
  isVisited.room[root] = true;
  const path = pinned(new Vec<[u32, usize]>());
  const next = firstImportOf(root);
  let file: FileId = root;
  let next2: usize = next;
  for (;;) {
    if (next2 < imports.length) {
      const importer = imports[next2][0];
      const imported = imports[next2][1];
      if (importer === file) {
        next2++;
        const old = isVisited.room[imported];
        isVisited.room[imported] = true;
        if (!old) {
          path.push([file, next2]);
          const next = firstImportOf(imported);
          file = imported;
          next2 = next;
        }
        continue;
      }
    }
    if (isImporter[file]) order.push(file);
    if (path.length === 0) break;
    const [lhs, outerLhs] = path.pop();
    file = lhs;
    next2 = outerLhs;
  }
  return order.moved();
}

function isKnownOnlyAtRunTime(exports: Pinned<CommonJsExports>, owner: ModuleRef, name: SemaAtom): boolean {
  const text = exports.textOf(owner);
  if (text === null) return false;
  if (!!exports.hasNames(owner)) return false;
  const holds =
    !text.hasNames ||
    text.isHalf ||
    (name === KNOWN_default
      ? exports.markerForImports(owner) !== false && !exports.hasDefaultOfItsOwn(owner)
      : !text.isAlwaysFoundByStatements(name));
  return holds;
}
