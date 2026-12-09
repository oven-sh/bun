"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim } from "../../../rust/pointers.ts";
import { Vec, chunkByList, filled, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { DEFAULT_LOADERS, loaderNamedByPath, parsesTextAsData } from "../module-keys.ts";
import { mapEach } from "../ir/parallel.ts";
import { HostLoaderKindTag, hostLoaderKind } from "../load/loaders.ts";
import { EntryPointKind, SourceKindTag, parsedSource } from "../load/sources.ts";
import { type BindInput, compareModules } from "./index.ts";
import { INTEROP_ES_MODULE, INTEROP_INNER_MODULE, INTEROP_RUNTIME, Interop, fileInterop } from "./interop.ts";
import { type ModuleRef, ModuleRefKind, OfModuleRef, equalsModuleRef } from "./plan.ts";
import { ScannedSiteKind, type Scans } from "./requests.ts";
import type { TextThatSpellsFile } from "./spelled-files.ts";
import { WrappedModules } from "./wrapped.ts";
import { Loader } from "../../ast/loader.ts";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { ModuleKind, RequireResult } from "../../codegen/aot-schema.ts";
import {
  fileIdAndBoolAndBoolAndFileIdCmpOrd2,
  fileIdAndFileIdCmpOrd2,
  fileIdAndU32AndOptionU8CmpOrd2,
  fileIdAndU32CmpOrd2,
  u32Cmp,
} from "../../common/answers.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { type FnId, fnIdCmp } from "../../sema/hir.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { isLinkedByBundler } from "../../sema/import-sites/call-sites.ts";
import { type FileId, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { ExternalKind } from "../../sema/resolve/code.ts";
import {
  sharedSortUnstable,
  sharedSortUnstable2,
  sharedSortUnstable4,
  sharedSortUnstableBy,
  sharedSortUnstableByKey,
  sharedSortUnstable_U8sAndFileId,
} from "../../sema/util.ts";

export const enum ImportTypeKind {
  None,
  Json,
  HostDefined,
}

export class ModuleSet implements Value {
  constructor(
    readonly compiledFiles: Inline<Pinned<Vec<FileId>>>,
    readonly recordFiles: Inline<Pinned<Vec<FileId>>>,
    readonly otherModules: Inline<Pinned<Vec<ModuleRef>>>,
    readonly externalKinds: Inline<Pinned<Vec<[[FileId, SemaAtom], ExternalKind]>>>,
    readonly runsCodeOutOfSight: boolean,
    public textsListedAhead: Pinned<Vec<TextThatSpellsFile>> | null | undefined,
    readonly leftToLoader: Inline<Pinned<Vec<[[FileId, SemaAtom, Loader | null], FileId]>>>,
    public wrapped: WrappedModules,
    readonly innerModules: Inline<Pinned<Vec<[FileId, FnId]>>>,
    readonly mayBeReevaluated: Inline<Pinned<Vec<boolean>>>,
    readonly reloadableCommonjsFiles: Inline<Pinned<Vec<FileId>>>,
    readonly interops: Inline<Pinned<Vec<Interop | null>>>,
    readonly forms: Inline<Pinned<Vec<[FileId, FileId]>>>,
    readonly formsRequireChecksFirst: Inline<Pinned<Vec<[FileId, FileId]>>>,
    readonly foldersOfDatabases: Inline<Pinned<Vec<FileId>>>,
    readonly siblingForms: Inline<Pinned<Vec<[FileId, FileId, ImportTypeKind]>>>,
  ) {}

  moved(): ModuleSet {
    return new ModuleSet(
      this.compiledFiles.moved(),
      this.recordFiles.moved(),
      this.otherModules.moved(),
      this.externalKinds.moved(),
      this.runsCodeOutOfSight,
      this.textsListedAhead,
      this.leftToLoader.moved(),
      this.wrapped,
      this.innerModules.moved(),
      this.mayBeReevaluated.moved(),
      this.reloadableCommonjsFiles.moved(),
      this.interops.moved(),
      this.forms.moved(),
      this.formsRequireChecksFirst.moved(),
      this.foldersOfDatabases.moved(),
      this.siblingForms.moved(),
    );
  }

  static withKindsAlone(input: Pinned<BindInput>, scans: Pinned<Scans>): Pinned<ModuleSet> {
    const compiledFiles = pinned(vecOf(input.files.codeGraph.compiledFiles.slice()));
    sharedSortUnstable<FileId>(compiledFiles.all(), u32Cmp);
    const interops = pinned(vecOf(filled<Interop | null>(input.files.modules.length, null)));
    for (const file of compiledFiles.all()) interops.room[file] = scans.of(file).interop;
    for (const importer of compiledFiles.all()) {
      const scan = scans.of(importer);
      const scannedSites = scan.sites.all();
      const moduleRefs = scan.candidates.all();
      for (const module of scannedSites) {
        const moduleRef = module.kind === ScannedSiteKind.Module ? module.value : null;
        if (moduleRef === null) continue;
        const module2 = moduleRef;
        if (module2.kind === ModuleRefKind.File) {
          const file = module2.value;
          ensureRecord(input, interops.all(), file);
        }
      }
      for (const module of moduleRefs) {
        if (module.kind === ModuleRefKind.File) {
          const file = module.value;
          ensureRecord(input, interops.all(), file);
        }
      }
    }
    for (const entryPoint of input.sources.getEntryPoints()) ensureRecord(input, interops.all(), entryPoint.file);
    return new ModuleSet(
      compiledFiles.moved(),
      /* recordFiles */ new Vec<u32>(),
      /* otherModules */ new Vec<ModuleRef>(),
      /* externalKinds */ new Vec<[[u32, u32], ExternalKind]>(),
      /* runsCodeOutOfSight */ false,
      /* textsListedAhead */ undefined,
      new Vec<[[u32, u32, Loader | null], u32]>(),
      WrappedModules.default(),
      /* innerModules */ new Vec<[u32, u32]>(),
      /* mayBeReevaluated */ new Vec<boolean>(),
      /* reloadableCommonjsFiles */ new Vec<u32>(),
      interops.moved(),
      /* forms */ new Vec<[u32, u32]>(),
      /* formsRequireChecksFirst */ new Vec<[u32, u32]>(),
      /* foldersOfDatabases */ new Vec<u32>(),
      /* siblingForms */ new Vec<[u32, u32, ImportTypeKind]>(),
    );
  }

  interop(this: Pinned<ModuleSet>, module: ModuleRef): Interop {
    switch (module.kind) {
      case ModuleRefKind.File: {
        const file = module.value;
        return this.interops.room[file]!;
      }
      case ModuleRefKind.Inner:
        return INTEROP_INNER_MODULE;
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
        return INTEROP_ES_MODULE;
      case ModuleRefKind.Runtime:
        return INTEROP_RUNTIME;
      case ModuleRefKind.External:
        return Interop.ofExternal(this.externalKind(module.importer, module.specifier));
    }
  }

  findCommonjsFile(this: Pinned<ModuleSet>, module: ModuleRef): FileId | null {
    "use inline";
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (this.interop(module).kind === ModuleKind.CommonJs) return file;
    }
    return null;
  }

  hasSiblingForms(this: Pinned<ModuleSet>): boolean {
    return this.siblingForms.length !== 0;
  }

  looksForFormsFirst(this: Pinned<ModuleSet>, module: ModuleRef): boolean {
    const forms = this.formsRequireChecksFirst;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (!(searchBy(forms.all(), x => fileIdCmp(x[0], file)) instanceof ThrownUsize)) return true;
    }
    return false;
  }

  tableFile(this: Pinned<ModuleSet>, module: ModuleRef): FileId | null {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      if (this.interop(module).hasExportTable()) return file;
    }
    return null;
  }

  findInnerModules(this: Pinned<ModuleSet>, input: Pinned<BindInput>, runAgain2: Lasting<ModuleRef[]>): void {
    for (const module of runAgain2) {
      if (module.kind === ModuleRefKind.File) {
        const file = module.value;
        this.mayBeReevaluated.room[file] = true;
      }
    }
    const keepsHolders = pinned(this.mayBeReevaluated.clone());
    const sources = input.sources;
    for (const entryPoint of sources.getEntryPoints()) keepsHolders.room[entryPoint.file] ||= entryPoint.kind === EntryPointKind.Library;
    this.wrapped = WrappedModules.compute(
      input.files,
      input.knownHelpers,
      name => input.everyObjectHas(name),
      input.replacedBuiltins,
      file => keepsHolders.room[file] || sources.kind(file).kind !== SourceKindTag.Program,
      input.inParallel,
    );
    const callbacksOf = (given: FileId): Lasting<[FileId, FnId][]> => {
      const ofFile = this.wrapped.ofFile(given);
      const vec: Pinned<Vec<[FileId, FnId]>> = new Vec<[u32, u32]>();
      vec.reserve(ofFile.length);
      for (const item of ofFile) vec.push([given, item.callback]);
      return vec.all();
    };
    const all = this.compiledFiles.all();
    const innerModules = pinned(new Vec<[u32, u32]>());
    for (const part of all) {
      for (const item of callbacksOf(part)) innerModules.push(item);
    }
    sharedSortUnstable2<u32, u32>(innerModules.all(), u32Cmp, u32Cmp);
    this.innerModules.become(innerModules);
  }

  withMayBeReevaluated(this: Pinned<ModuleSet>, file: FileId): boolean {
    return this.mayBeReevaluated.room[file];
  }

  getInnerModules(this: Pinned<ModuleSet>): Lasting<[FileId, FnId][]> {
    return this.innerModules.all();
  }

  innerModulePosition(this: Pinned<ModuleSet>, file: FileId, callback: FnId): usize | null {
    const result = searchBy(this.innerModules.all(), x => fileIdCmp(x[0], file) || fnIdCmp(x[1], callback));
    return !(result instanceof ThrownUsize) ? result : null;
  }

  isUncompiledCode(this: Pinned<ModuleSet>, module: ModuleRef): boolean {
    "use inline";
    if (module.kind === ModuleRefKind.External) {
      if (this.externalKind(module.importer, module.specifier) === ExternalKind.UncompiledCode) return true;
      return false;
    }
    return false;
  }

  moduleBehind(this: Pinned<ModuleSet>, module: ModuleRef): ModuleRef {
    if (module.kind !== ModuleRefKind.External) return module;
    const { importer, specifier, typeAttribute } = module;
    const left = this.leftToLoader;
    const key = statementKey([importer, specifier, typeAttribute]);
    const index = searchBy(left.all(), x => {
      const statementKey2 = statementKey(x[0]);
      const x2 = statementKey2[1];
      const keyX = key[1];
      return fileIdCmp(statementKey2[0], key[0]) || orderOf(x2, keyX) || orderOfOptions(statementKey2[2], key[2], (x, y) => orderOf(x, y));
    });
    return !(index instanceof ThrownUsize) ? { kind: ModuleRefKind.File, value: left.room[index][1] } : module;
  }

  externalKind(this: Pinned<ModuleSet>, importer: FileId, specifier: SemaAtom): ExternalKind {
    const kinds = this.externalKinds;
    const key = externalKey([importer, specifier]);
    const index = searchBy(kinds.all(), x => {
      const externalKey2 = externalKey(x[0]);
      const x2 = externalKey2[1];
      const keyX = key[1];
      return fileIdCmp(externalKey2[0], key[0]) || orderOf(x2, keyX);
    });
    return !(index instanceof ThrownUsize) ? kinds.room[index][1] : ExternalKind.UncompiledCode;
  }
}

export function collectModules(input: Pinned<BindInput>, scans: Pinned<Scans>): Pinned<ModuleSet> {
  const files = input.files;
  const compiledFiles = pinned(vecOf(files.codeGraph.compiledFiles.slice()));
  sharedSortUnstable<FileId>(compiledFiles.all(), u32Cmp);
  const interops = pinned(vecOf(filled<Interop | null>(files.modules.length, null)));
  for (const file of compiledFiles.all()) interops.room[file] = scans.of(file).interop;
  const requiredFromLoader = input.runsInPlace
    ? pinned(compiledFiles.clone())
    : pinned(findFilesRequiredFromLoader(input, scans, compiledFiles.all()));
  for (const file of requiredFromLoader.all()) {
    const interop = interops.room[file];
    if (interop !== null && standsForString(input, file) && interop.kind === ModuleKind.Data)
      interops.room[file] = interops.room[file]!.withRequireResult(RequireResult.Namespace);
  }
  const holdsDatabase = (file: FileId): boolean => {
    const it = parsedSource(files, file);
    if (it === null) return false;
    const loader = it.loader;
    return loader === Loader.Sqlite || loader === Loader.SqliteEmbedded;
  };
  for (const file of compiledFiles.all()) {
    const interop = interops.room[file];
    if (interop !== null && holdsDatabase(file) && interop.kind === ModuleKind.Data)
      interops.room[file] = interops.room[file]!.withRequireResult(RequireResult.Namespace);
  }
  const namesUncompiledCode = (file: FileId): boolean => {
    return scans
      .of(file)
      .externals.all()
      .some(x => x[1] === ExternalKind.UncompiledCode);
  };
  const runsCodeOutOfSight =
    !input.runsTests && (input.externalPackages.length !== 0 || compiledFiles.all().some(x => namesUncompiledCode(x)));
  const forms = pinned(findForms(input, compiledFiles.all(), interops.all()));
  const siblingForms = pinned(findSiblingForms(input, compiledFiles.all(), interops.all()));
  const formsRequireChecksFirst = pinned(
    answerRequireWithWhatTheLoaderHolds(input, scans, compiledFiles.all(), forms.all(), interops.all(), runsCodeOutOfSight),
  );
  for (const file of compiledFiles.all()) {
    const interop = interops.room[file];
    if (interop !== null && interop.kind === ModuleKind.Data && interop.requireResult !== RequireResult.Namespace) {
      const next = standsForString(input, file);
      interops.room[file] = interops.room[file]!.withLoaderReturnsNamespace(next);
    }
  }
  const otherModules = pinned(new Vec<ModuleRef>());
  const otherModulesSeen = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  const externalKinds = pinned(new Vec<[[u32, u32], ExternalKind]>());
  const leftToLoader = pinned(new Vec<[[u32, u32, Loader | null], u32]>());
  for (const importer of compiledFiles.all()) {
    const scan = scans.of(importer);
    const compiledModule = filesCompiled(files, importer);
    const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
    const scannedSites = scan.sites.all();
    const count = Math.min(scannedSites.length, answers.length);
    for (let i = 0; i < count; i++) {
      const site = scannedSites[i];
      const answer = answers[i];
      if (site.kind === ScannedSiteKind.Module && site.value.kind === ModuleRefKind.External && answer.kind === CodeAnswerKind.File) {
        const { importer, specifier, typeAttribute } = site.value;
        const file = answer.value;
        leftToLoader.push([[importer, specifier, typeAttribute], file]);
      }
    }
    const scannedSites2 = scan.sites.all();
    const moduleRefs = scan.candidates.all();
    for (const module of scannedSites2) {
      const moduleRef: ModuleRef | null = module.kind === ScannedSiteKind.Module ? module.value : null;
      if (moduleRef === null) continue;
      const module2 = moduleRef;
      switch (module2.kind) {
        case ModuleRefKind.File: {
          const file = module2.value;
          ensureRecord(input, interops.all(), file);
          break;
        }
        case ModuleRefKind.Runtime:
        case ModuleRefKind.External:
          if (otherModulesSeen.insert(module2)) otherModules.push(module2);
          break;
        case ModuleRefKind.Inner:
        case ModuleRefKind.Facade:
        case ModuleRefKind.Check:
          unreachable();
      }
    }
    for (const module of moduleRefs) {
      const moduleRef = module;
      switch (moduleRef.kind) {
        case ModuleRefKind.File: {
          const file = moduleRef.value;
          ensureRecord(input, interops.all(), file);
          break;
        }
        case ModuleRefKind.Runtime:
        case ModuleRefKind.External:
          if (otherModulesSeen.insert(module)) otherModules.push(module);
          break;
        case ModuleRefKind.Inner:
        case ModuleRefKind.Facade:
        case ModuleRefKind.Check:
          unreachable();
      }
    }
    for (const external of scan.externals.all()) externalKinds.push([[importer, external[0]], external[1]]);
  }
  for (const entryPoint of input.sources.getEntryPoints()) ensureRecord(input, interops.all(), entryPoint.file);
  const entryPoints = input.sources.getEntryPoints();
  if (entryPoints.length > 0) {
    const entryPoint = entryPoints[0];
    const importer = entryPoint.file;
    for (const package_ of input.externalPackages) {
      const specifier = files.atoms.intern(package_.bytes());
      otherModules.push({ kind: ModuleRefKind.External, importer, specifier, typeAttribute: null });
      externalKinds.push([[importer, specifier], ExternalKind.UncompiledCode]);
    }
  }
  sharedSortUnstableBy<ModuleRef>(otherModules.all(), (given, given2) => compareModules(given, given2, files.atoms));
  otherModules.dedup((x, y) => equalsModuleRef(x, y));
  mergeExternalKinds(externalKinds);
  sharedSortUnstableByKey<[[FileId, SemaAtom, Loader | null], FileId], [FileId, u32, u8 | null]>(
    leftToLoader.all(),
    entry => statementKey(entry[0]),
    fileIdAndU32AndOptionU8CmpOrd2,
  );
  leftToLoader.dedup((x, y) => {
    const loader = x[0];
    const loader2 = y[0];
    return loader[0] === loader2[0] && loader[1] === loader2[1] && loader[2] === loader2[2] && x[1] === y[1];
  });
  const end = interops.length;
  const vec = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    if (interops.room[item] === null) continue;
    vec.push(item);
  }
  return new ModuleSet(
    compiledFiles.moved(),
    /* recordFiles */ vec.moved(),
    otherModules.moved(),
    externalKinds.moved(),
    runsCodeOutOfSight,
    /* textsListedAhead */ undefined,
    leftToLoader.moved(),
    WrappedModules.default(),
    /* innerModules */ new Vec<[u32, u32]>(),
    /* mayBeReevaluated */ vecOf<boolean>(filled<boolean>(interops.length, false)),
    /* reloadableCommonjsFiles */ new Vec<u32>(),
    interops.moved(),
    forms.moved(),
    formsRequireChecksFirst.moved(),
    /* foldersOfDatabases */ new Vec<u32>(),
    siblingForms.moved(),
  );
}

function findForms(
  input: Pinned<BindInput>,
  compiledFiles: Lasting<FileId[]>,
  interops: Lasting<(Interop | null)[]>,
): Vec<[FileId, FileId]> {
  const isData = (file: FileId): boolean => {
    const interop = interops[file];
    return interop !== null && interop.kind === ModuleKind.Data;
  };
  const pathOf2 = (file: FileId): Bytes => input.sources.publicPath(file);
  const formsByPath = pinned(new Vec<[Bytes, u32]>());
  for (const compiledFile of compiledFiles) {
    if (!isData(compiledFile)) continue;
    const f = (given: FileId): [Bytes, FileId] | null => {
      const path = pathOf2(given);
      const mark = immutableLastIndexOfChar(path, ch("?"));
      if (mark === null) return null;
      return [path.subarray(0, mark), given];
    };
    const compiledFileF = f(compiledFile);
    if (compiledFileF === null) continue;
    formsByPath.push(compiledFileF);
  }
  if (formsByPath.length === 0) return new Vec<[u32, u32]>();
  sharedSortUnstable_U8sAndFileId(formsByPath.all());
  const forms = pinned(new Vec<[u32, u32]>());
  for (const file of compiledFiles) {
    const path = pathOf2(file);
    const first = partitionPoint(formsByPath.room, 0, formsByPath.length, entry => orderOfBytes(entry[0], path) < 0);
    for (let i = first; i < formsByPath.length; i++) {
      const item = formsByPath.room[i];
      if (!isSame(item[0], path)) break;
      forms.push([file, item[1]]);
    }
  }
  return forms.moved();
}

function findSiblingForms(
  input: Pinned<BindInput>,
  compiledFiles: Lasting<FileId[]>,
  interops: Lasting<(Interop | null)[]>,
): Vec<[FileId, FileId, ImportTypeKind]> {
  const files = input.files;
  const isData = (file: FileId): boolean => {
    const interop = interops[file];
    return interop !== null && interop.kind === ModuleKind.Data;
  };
  const kindOf2 = (file: FileId): ImportTypeKind => {
    const compiledModule = filesCompiled(files, file);
    const hostLoaderKind2 = compiledModule !== null ? hostLoaderKind(compiledModule.loader) : undefined;
    if (
      hostLoaderKind2 !== undefined &&
      hostLoaderKind2 !== null &&
      hostLoaderKind2.kind === HostLoaderKindTag.Loader &&
      hostLoaderKind2.value === Loader.Json
    )
      return ImportTypeKind.Json;
    if (hostLoaderKind2 !== undefined && hostLoaderKind2 !== null && hostLoaderKind2.kind === HostLoaderKindTag.Loader)
      return ImportTypeKind.HostDefined;
    return ImportTypeKind.None;
  };
  const pathOf2 = (file: FileId): Bytes => files.module(file).path.text;
  const typedPaths = pinned(new Vec<Bytes>());
  for (const compiledFile of compiledFiles) {
    if (!isData(compiledFile)) continue;
    if (kindOf2(compiledFile) === ImportTypeKind.None) continue;
    typedPaths.push(pathOf2(compiledFile));
  }
  if (typedPaths.length === 0) return new Vec<[u32, u32, ImportTypeKind]>();
  sharedSortUnstable4(typedPaths.all());
  const forms = pinned(new Vec<[Bytes, u32]>());
  for (const compiledFile of compiledFiles) {
    const key = pathOf2(compiledFile);
    if (!!(searchBy(typedPaths.all(), x => orderOfBytes(x, key)) instanceof ThrownUsize)) continue;
    forms.push([pathOf2(compiledFile), compiledFile]);
  }
  sharedSortUnstable_U8sAndFileId(forms.all());
  const siblings = pinned(new Vec<[u32, u32, ImportTypeKind]>());
  for (const samePath of chunkByList(forms.all(), (form, next) => isSame(form[0], next[0]))) {
    for (const [, form] of samePath) {
      for (const [, other] of samePath) {
        if (!isData(other)) continue;
        if (other === form) continue;
        siblings.push([form, other, kindOf2(other)]);
      }
    }
  }
  sharedSortUnstableByKey<[FileId, FileId, ImportTypeKind], [FileId, FileId]>(
    siblings.all(),
    entry => [entry[0], entry[1]],
    fileIdAndFileIdCmpOrd2,
  );
  return siblings.moved();
}

function standsForString(input: Pinned<BindInput>, file: FileId): boolean {
  const it = parsedSource(input.files, file);
  if (it === null) return false;
  const loader = it.loader;
  return loader === Loader.Text || loader === Loader.Md;
}

function answerRequireWithWhatTheLoaderHolds(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  compiledFiles: Lasting<FileId[]>,
  forms: Lasting<[FileId, FileId][]>,
  interops: Lasting<(Interop | null)[]>,
  runsCodeOutOfSight: boolean,
): Vec<[FileId, FileId]> {
  const isAnyImported: Gc<Ref<boolean>> = new Ref<boolean>(input.filesAreNamedOutOfSight || runsCodeOutOfSight);
  const isAnyRequired: Gc<Ref<boolean>> = new Ref<boolean>(isAnyImported.value || input.handsOnAnyModule);
  const isImported = pinned(vecOf(filled(interops.length, false)));
  const isRequired = pinned(vecOf(filled(interops.length, false)));
  for (const importer of compiledFiles) {
    const scan = scans.of(importer);
    const all = scan.leftToLoader.all();
    for (const [, file] of all) isImported.room[file] = true;
    const importSites = filesAnalysis(input.files, importer).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const scanned = scannedSites[i];
      const kind = site.kind;
      let x: [Pinned<Vec<boolean>>, Aim<boolean>];
      switch (kind.kind) {
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.ImportByTestRunner:
          x = [isImported, new ToRef<boolean>(isAnyImported)];
          break;
        case ImportSiteKindTag.ImportEquals:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.RequireByTestRunner:
          x = [isRequired, new ToRef<boolean>(isAnyRequired)];
          break;
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
        case ImportSiteKindTag.MockModule:
          continue;
      }
      const [isNamed, isAnyNamed] = x;
      const name = (module: ModuleRef): void => {
        if (module.kind === ModuleRefKind.File) {
          const file = module.value;
          isNamed.room[file] = true;
          return;
        }
      };
      switch (scanned.kind) {
        case ScannedSiteKind.Module: {
          const module = scanned.value;
          name(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const range = scanned.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) name(item.module);
          break;
        }
        case ScannedSiteKind.AllModules:
          aim<boolean>(isAnyNamed, true);
          break;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  // require() of a text file as text answers with the file that an import has loaded without a type.
  const isRequiredAsText = pinned(isRequired.clone());
  for (const [file, form] of forms) {
    const more = isRequired.room[form] && standsForString(input, file) && standsForString(input, form);
    isRequiredAsText.room[file] ||= more;
  }
  for (const file of compiledFiles) {
    const isNamedBothWays = (isAnyImported.value || isImported.room[file]) && (isAnyRequired.value || isRequiredAsText.room[file]);
    const isText = standsForString(input, file);
    const isValue =
      isText ||
      isSomeAnd(
        parsedSource(input.files, file),
        it => parsesTextAsData(it.loader) || it.loader === Loader.Css || (input.runsInPlace && (it.loader as Loader) === Loader.Wasm),
      );
    const interop = interops[file];
    if (
      interop !== null &&
      isNamedBothWays &&
      isValue &&
      interop.kind === ModuleKind.Data &&
      interop.requireResult === RequireResult.DefaultExport
    ) {
      const x = isText && isImported.room[file];
      interops[file] = interops[file]!.withRequireResult(x ? RequireResult.Namespace : RequireResult.NamespaceIfImported);
    }
  }
  const checkedFirst = pinned(new Vec<[u32, u32]>());
  const codeCheckedFirst = pinned(new Vec<[u32, u32]>());
  let keepsEntries: boolean | null = null;
  for (const [file, form] of forms) {
    const interop = interops[file];
    if (!(interop !== null && interop.kind === ModuleKind.Data)) {
      if (interops[file] === null) continue;
      // Once the code at the path has been required, require() of a typed form answers with its exports.
      if (isAnyRequired.value || isRequired.room[form]) codeCheckedFirst.push([form, file]);
      const isImportedAfterRequire = (isAnyRequired.value || isRequired.room[form]) && (isAnyImported.value || isImported.room[file]);
      if (isAnyRequired.value || isRequired.room[file] || isImportedAfterRequire) {
        if (keepsEntries === null) keepsEntries = !runsCodeOutOfSight && keepsEntriesOfModuleCache(input, compiledFiles);
        if (keepsEntries) checkedFirst.push([file, form]);
      }
      continue;
    }
    const isReadByRequire = interop.requireResult !== RequireResult.Namespace || standsForString(input, file);
    if (!isReadByRequire || !(isAnyRequired.value || isRequired.room[file])) continue;
    const isFirstForm = checkedFirst.length === 0 || checkedFirst.room[checkedFirst.length - 1][0] !== file;
    if (isFirstForm && interop.requireResult === RequireResult.NamespaceIfImported) checkedFirst.push([file, file]);
    checkedFirst.push([file, form]);
  }
  checkedFirst.add(findPathsThatAnswerInPlaceOfCode(input, compiledFiles, interops).all());
  const all = checkedFirst.all();
  for (const [file, form] of all) {
    const interop = interops[form];
    if (interop !== null) interops[form] = interops[form]!.withRequireResult(RequireResult.NamespaceIfImported);
    // While a text form is loaded and has not run, require() returns the namespace of the file without a type.
    const interopsInterop = interops[file];
    if (
      interopsInterop !== null &&
      standsForString(input, form) &&
      !standsForString(input, file) &&
      interopsInterop.kind === ModuleKind.Data &&
      interopsInterop.requireResult === RequireResult.DefaultExport
    )
      interops[file] = interops[file]!.withRequireResult(RequireResult.NamespaceIfImported);
  }
  checkedFirst.add(codeCheckedFirst.all());
  checkedFirst.add(findModuleForms(input, compiledFiles, interops).all());
  const isReadAsJson = (form: FileId): boolean => {
    const source = parsedSource(input.files, form);
    return source !== null && source.loader === Loader.Json;
  };
  sharedSortUnstableByKey<[FileId, FileId], [FileId, boolean, boolean, FileId]>(
    checkedFirst.all(),
    given => {
      const [file, form] = given;
      return [file, form !== file, isReadAsJson(form), form];
    },
    fileIdAndBoolAndBoolAndFileIdCmpOrd2,
  );
  return checkedFirst.moved();
}

function keepsEntriesOfModuleCache(input: Pinned<BindInput>, compiledFiles: Lasting<FileId[]>): boolean {
  if (input.runsTests || input.filesAreNamedOutOfSight) return false;
  return compiledFiles.every(x => {
    const f = (given: FileId): boolean => {
      if (input.sources.kind(given).kind !== SourceKindTag.Program) return true;
      const source = parsedSource(input.files, given);
      if (source === null) return false;
      const builtins = source.builtins;
      return (
        !builtins.reachesModuleCache &&
        !builtins.losesSightOfModuleCache &&
        !builtins.resetsModules &&
        builtins.keysTakenOutOfModuleCache.length === 0 &&
        builtins.placesThatHandModuleCacheOn.length === 0 &&
        !builtins.evaluatorComesOut()
      );
    };
    return f(x);
  });
}

/**
 * The CommonJS files that are ES modules too where an import loads them, each with that module. In a test run also the ES modules that an import loads
 * under a type of code: while nothing has loaded such a file without a type, a require() is answered with that module.
 */
function findModuleForms(
  input: Pinned<BindInput>,
  compiledFiles: Lasting<FileId[]>,
  interops: Lasting<(Interop | null)[]>,
): Vec<[FileId, FileId]> {
  const pathOf2 = (file: FileId): Bytes => input.sources.publicPath(file);
  const isKind = (file: FileId, kind: ModuleKind): boolean => {
    const interop = interops[file];
    return interop !== null && interop.kind === kind;
  };
  const hasType = (file: FileId): boolean => {
    const compiledModule = filesCompiled(input.files, file);
    const loader = compiledModule !== null ? compiledModule.loader : null;
    const hostLoaderKind2 = loader !== null ? hostLoaderKind(loader) : null;
    if (hostLoaderKind2 !== null && hostLoaderKind2.kind === HostLoaderKindTag.Loader) return true;
    return false;
  };
  const forms = pinned(new Vec<[Bytes, u32]>());
  for (const compiledFile of compiledFiles) {
    if (!(isKind(compiledFile, ModuleKind.SourceText) && hasType(compiledFile))) continue;
    const f = (form: FileId): [Bytes, FileId] | null => {
      const path = pathOf2(form);
      const mark = immutableLastIndexOfChar(path, ch("?"));
      if (mark === null) return null;
      return [path.subarray(0, mark), form];
    };
    const compiledFileF = f(compiledFile);
    if (compiledFileF === null) continue;
    forms.push(compiledFileF);
  }
  if (forms.length === 0) return new Vec<[u32, u32]>();
  const map = pinned(HashMap.default2<Bytes, FileId, typeof OfBytes4>(OfBytes4));
  for (const compiledFile of compiledFiles) {
    if (!(isKind(compiledFile, ModuleKind.CommonJs) || (input.runsTests && isKind(compiledFile, ModuleKind.SourceText)))) continue;
    const k = pathOf2(compiledFile);
    map.insert(k, compiledFile);
  }
  const bytess = forms.all();
  const vec = pinned(new Vec<[u32, u32]>());
  for (const item of bytess) {
    const f = ([path, form]: [Bytes, FileId]): [FileId, FileId] | null => {
      const mapIsSame = map.lookUp(path);
      if (mapIsSame === undefined) return null;
      return [mapIsSame, form];
    };
    const fileId = f(item);
    if (fileId === null) continue;
    vec.push(fileId);
  }
  return vec.moved();
}

function findPathsThatAnswerInPlaceOfCode(
  input: Pinned<BindInput>,
  compiledFiles: Lasting<FileId[]>,
  interops: Lasting<(Interop | null)[]>,
): Vec<[FileId, FileId]> {
  if (!input.runsInPlace) return new Vec<[u32, u32]>();
  const pathOf2 = (file: FileId): Bytes => input.sources.publicPath(file);
  const paths = pinned(new Vec<[Bytes, u32]>());
  for (const file of compiledFiles) {
    const source = parsedSource(input.files, file);
    const isPath = source !== null && source.loader === Loader.File && loaderNamedByPath(DEFAULT_LOADERS, pathOf2(file)) === null;
    const interop = interops[file];
    if (interop !== null && isPath && interop.kind === ModuleKind.Data) {
      interops[file] = interops[file]!.withRequireResult(RequireResult.NamespaceIfImported);
      paths.push([pathOf2(file), file]);
    }
  }
  sharedSortUnstable_U8sAndFileId(paths.all());
  const isCode = (file: FileId): boolean => {
    const interop = interops[file];
    return interop !== null && interop.kind !== ModuleKind.Data;
  };
  const all = pinned(new Vec<[u32, u32]>());
  for (const compiledFile of compiledFiles) {
    if (!isCode(compiledFile)) continue;
    const f = (given: FileId): [FileId, FileId] | null => {
      const path = pathOf2(given);
      const mark = immutableLastIndexOfChar(path, ch("?"));
      if (mark === null) return null;
      const at = searchBy(paths.all(), entry => orderOfBytes(entry[0], path.subarray(0, mark)));
      const result = at instanceof ThrownUsize ? null : at;
      if (result === null) return null;
      return [given, paths.room[result][1]];
    };
    const fileId = f(compiledFile);
    if (fileId === null) continue;
    all.push(fileId);
  }
  return all.moved();
}

function findFilesRequiredFromLoader(input: Pinned<BindInput>, scans: Pinned<Scans>, compiledFiles: Lasting<FileId[]>): Vec<FileId> {
  const found = pinned(
    mapEach(pinned(vecOf(compiledFiles.slice())), input.inParallel, (importer: FileId): Pinned<Vec<FileId>> =>
      findFilesThatFileRequiresFromLoader(input, scans, importer),
    ),
  );
  const all = found.all();
  const vec = pinned(new Vec<u32>());
  for (const part of all) {
    for (const item of part.all()) vec.push(item);
  }
  return vec.moved();
}

function findFilesThatFileRequiresFromLoader(input: Pinned<BindInput>, scans: Pinned<Scans>, importer: FileId): Vec<FileId> {
  const found = pinned(new Vec<u32>());
  const scan = scans.of(importer);
  const hir = input.files.hir(importer);
  const bound = input.files.bound(importer);
  const all = filesAnalysis(input.files, importer).importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const scanned = scannedSites[i];
    const kind = site.kind;
    const requires =
      kind.kind === ImportSiteKindTag.Require ||
      kind.kind === ImportSiteKindTag.ImportMetaRequire ||
      kind.kind === ImportSiteKindTag.ImportEquals;
    const add = (module: ModuleRef): void => {
      if (module.kind === ModuleRefKind.File) {
        const file = module.value;
        found.push(file);
        return;
      }
    };
    if (requires) {
      switch (scanned.kind) {
        case ScannedSiteKind.Module: {
          const module = scanned.value;
          if (!isLinkedByBundler(hir, bound, site.kind) || isNamedWithQuery(input, module)) add(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const range = scanned.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) add(item.module);
          break;
        }
        case ScannedSiteKind.AllModules:
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  return found.moved();
}

function isNamedWithQuery(input: Pinned<BindInput>, module: ModuleRef): boolean {
  "use inline";
  if (module.kind !== ModuleRefKind.File) return false;
  const file = module.value;
  const source = parsedSource(input.files, file);
  return source !== null && source.fileWithQuery !== null;
}

function ensureRecord(input: Pinned<BindInput>, interops: Lasting<(Interop | null)[]>, file: FileId): void {
  "use inline";
  if (interops[file] !== null) return;
  const next = fileInterop(input.files, input.sources, file);
  interops[file] = next;
}

function externalKey(key: [FileId, SemaAtom]): [FileId, u32] {
  return [key[0], key[1]];
}

function statementKey(key: [FileId, SemaAtom, Loader | null]): [FileId, u32, u8 | null] {
  "use inline";
  const loader = key[2];
  return [key[0], key[1], loader];
}

function joinExternalKinds(a: ExternalKind, b: ExternalKind): ExternalKind {
  "use inline";
  if (a === ExternalKind.HostValue && b === ExternalKind.HostValue) return ExternalKind.HostValue;
  return ExternalKind.UncompiledCode;
}

function mergeExternalKinds(kinds: Pinned<Vec<[[FileId, SemaAtom], ExternalKind]>>): void {
  sharedSortUnstableByKey<[[FileId, SemaAtom], ExternalKind], [FileId, u32]>(
    kinds.all(),
    entry => externalKey(entry[0]),
    fileIdAndU32CmpOrd2,
  );
  kinds.dedupAt((i, k) => {
    const pair = kinds.room[i][0];
    const kindsPair = kinds.room[k][0];
    const isSameModule = pair[0] === kindsPair[0] && pair[1] === kindsPair[1];
    if (isSameModule) kinds.room[k] = [kinds.room[k][0], joinExternalKinds(kinds.room[k][1], kinds.room[i][1])];
    return isSameModule;
  });
}
