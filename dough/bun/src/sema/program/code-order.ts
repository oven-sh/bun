"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { aimed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Absent } from "../../../rust/system.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import { type OfBuf, OfBytes4, OfU32AndResolutionMode } from "../../common/manuals.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import type { DynAny } from "../../model/core/any.ts";
import { HashMap } from "../../model/hashbrown/map.ts";
import "../../model/rustc-hash.ts";
import "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import type { Interner, SemaAtom } from "../atom.ts";
import type { ResolutionMode } from "../hir.ts";
import {
  type FileId,
  type Found,
  FoundFile,
  type Loaded,
  type Module,
  type ModuleWithTrees,
  type Prefetch,
  SubTask,
  sliceIn,
  sliceIn_U8,
} from "../program.ts";
import { answerOf, constantAnswer, fileSetIn, hostModulesOf, sortedSetIn, uniqueFiles } from "./code-finish.ts";
import { type CodeAnswer, CodeGraph, CompiledModule, FileRole, type HostModuleId } from "./code-graph.ts";
import type { LoadedCode } from "./code-imports.ts";
import type { CodeLoadContext, LoadKey, RootTables } from "./code-load.ts";
import type { ModuleCell } from "./retire.ts";
import { filePath, isJavascriptFile, toPathIn } from "../resolve.ts";
import type { DeclaredSideEffects } from "../resolve/code-host.ts";
import type { TranspileSettings } from "../resolve/code/config.ts";
import { type Session, mapIn } from "../session.ts";
import type { GuardedBy2 } from "../../threading/guarded.ts";

export class CodeEntry implements Value {
  constructor(
    public key: LoadKey,
    public hostModule: HostModuleId | null,
    public role: FileRole,
    public packageDepth: u32,
    readonly targets: Inline<Pinned<Vec<u32>>>,
    readonly predictedTypeFiles: Inline<Pinned<Vec<[Bytes, boolean]>>>,
    readonly jsdocImports: Inline<Pinned<Vec<[SemaAtom, ResolutionMode, FileId]>>>,
    readonly loaded: Inline<Pinned<GuardedBy2<Pinned<Loaded> | null>>>,
    readonly code: Inline<Pinned<GuardedBy2<Pinned<LoadedCode> | null>>>,
    public payload: DynAny | null,
    public settings: Pinned<TranspileSettings> | null,
    public sideEffects: DeclaredSideEffects,
    public file: FileId | null,
  ) {}

  moved(): CodeEntry {
    return new CodeEntry(
      this.key,
      this.hostModule,
      this.role,
      this.packageDepth,
      this.targets.moved(),
      this.predictedTypeFiles.moved(),
      this.jsdocImports.moved(),
      this.loaded.moved(),
      this.code.moved(),
      this.payload,
      this.settings,
      this.sideEffects,
      this.file,
    );
  }

  become(this: Pinned<CodeEntry>, other: CodeEntry): void {
    this.key = other.key;
    this.hostModule = other.hostModule;
    this.role = other.role;
    this.packageDepth = other.packageDepth;
    this.targets.become(other.targets);
    this.predictedTypeFiles.become(other.predictedTypeFiles);
    this.jsdocImports.become(other.jsdocImports);
    this.loaded.become(other.loaded);
    this.code.become(other.code);
    this.payload = other.payload;
    this.settings = other.settings;
    this.sideEffects = other.sideEffects;
    this.file = other.file;
  }

  hasCode(this: Pinned<CodeEntry>): boolean {
    "use inline";
    const role = this.role;
    if (role === FileRole.Checked || role === FileRole.Inferred) return true;
    return false;
  }

  isTypesRoot(this: Pinned<CodeEntry>): boolean {
    "use inline";
    const role = this.role;
    if (role === FileRole.Checked || role === FileRole.TypesOnly) return true;
    return false;
  }
}

export class CodeFiles implements Value {
  constructor(
    readonly session: Pinned<Session>,
    readonly atoms: Pinned<Interner>,
    readonly isCaseSensitive: boolean,
    readonly entries: Inline<Pinned<Records<CodeEntry>>>,
    readonly entryPoints: Inline<Pinned<Vec<u32>>>,
    readonly entryOfFile: Inline<Pinned<Vec<u32 | null>>>,
    readonly isInTypesProgram: Inline<Pinned<Vec<boolean>>>,
    readonly typedFilesWithOtherCode: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly readsCodeOnRequest: boolean,
  ) {}

  finishModule(this: Pinned<CodeFiles>, file: FileId, module: Pinned<Module>): void {
    module.isInTypesProgram = this.isInTypesProgram.room[file];
    this.removeCodeOnlyEdges(module);
    const index = this.entryOf(file);
    if (index === null) {
      module.runsOtherCode = this.typedFilesWithOtherCode.hasBytes(module.path.text);
      module.holdsCodeThatNeverRuns = this.readsCodeOnRequest && module.role !== FileRole.TypesOnly;
      return;
    }
    const entry = this.entries.room[index];
    const made = entry.code.lock();
    let loadedCode: Pinned<LoadedCode> | null;
    try {
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = null;
      loadedCode = old;
    } finally {
      made.drop();
    }
    if (loadedCode === null) return;
    this.compile(entry, loadedCode, module);
  }

  register(
    this: Pinned<CodeFiles>,
    ahead: Prefetch,
    add: (a: Bytes, b: boolean, c: Pinned<Vec<Pinned<ModuleWithTrees> | null>>, d: Pinned<Vec<u32>>, e: Pinned<Found>) => FileId,
    tables: Pinned<RootTables>,
  ): void {
    const end = this.entries.length;
    for (let index = 0; index < end; index++) {
      const key = this.entries.room[index].key;
      const id = key.loader === 0 ? add(key.path, false, tables.modules, tables.depths, tables.found) : this.addWithLoader(key, tables);
      const entry = this.entries.room[index];
      const hasCode = entry.hasCode();
      let file: FileId;
      if (hasCode) {
        const first = tables.found.files.room[id].first;
        tables.found.files.room[first].named = first;
        file = first;
      } else {
        file = id;
      }
      entry.file = file;
      if (entry.isTypesRoot()) {
        const task: SubTask = new SubTask(file, /* increasesDepth */ false, /* isElidedOnDepth */ false, /* package_ */ null);
        tables.queued.push([task, entry.packageDepth]);
        tables.rootTasks.push(file);
        continue;
      }
      const unsynchronizedValue = entry.loaded.unsynchronizedValue;
      const all: Lasting<Pinned<Loaded>[]> = unsynchronizedValue !== null ? [unsynchronizedValue] : [];
      for (const part of all) {
        for (const import2 of part.imports.all()) {
          if (!(import2.shouldAddFile && import2.isImportable && import2.unsupportedExtension === null)) continue;
          const path = import2.path;
          const target = add(path, false, tables.modules, tables.depths, tables.found);
          entry.jsdocImports.push([import2.spec, import2.mode, target]);
          const task: SubTask = new SubTask(
            /* file */ target,
            import2.increasesDepth,
            /* isElidedOnDepth */ import2.increasesDepth &&
              isJavascriptFile(tables.host, path) &&
              contains(path, letters("/node_modules/")),
            tables.found.packageOfTask(target, import2.packageId),
          );
          tables.queued.push([task, entry.packageDepth]);
          tables.rootTasks.push(target);
        }
      }
    }
    this.indexEntries(tables.modules.length);
    this.seedTypeFiles(ahead, tables.found);
  }

  static intoCodeGraph(codeFiles: Pinned<CodeFiles> | null, modules: Lasting<ModuleCell[]>, session: Pinned<Session>): CodeGraph {
    if (codeFiles === null) return CodeGraph.EMPTY().moved();
    const entries = pinned(codeFiles.entries.moved());
    const entryPoints = mappedList<u32, u32>(codeFiles.entryPoints.all(), item => entries.room[item].file!);
    const codeEntrys = entries.all();
    const compiledFiles = pinned(new Vec<u32>());
    for (const codeEntry of codeEntrys) {
      const file = codeEntry.file;
      if (file === null) continue;
      if (modules[file].module.module.compiled === null) continue;
      compiledFiles.push(file);
    }
    const hostModules = pinned(new Vec<u32>());
    for (const compiled of compiledFiles.all()) {
      const modulesCompiled = modules[compiled].module.module.compiled;
      if (modulesCompiled === null) continue;
      const codeAnswers = modulesCompiled.codeAnswers;
      const impliedAnswers = modulesCompiled.impliedAnswers;
      for (const part of codeAnswers) {
        for (const item of hostModulesOf(part)) hostModules.push(item);
      }
      for (const part of impliedAnswers) {
        for (const item of hostModulesOf(part)) hostModules.push(item);
      }
    }
    const end = modules.length;
    const payloads = pinned(new Vec<DynAny | null>());
    payloads.reserve(end);
    for (let i = 0; i < end; i++) payloads.push(null);
    for (const entry of entries.all()) {
      const { file, payload } = entry;
      if (file !== null && payload !== null) payloads.room[file] = payload as DynAny | null;
    }
    return new CodeGraph(
      /* isCompileBuild */ true,
      sliceIn(entryPoints.all()),
      sliceIn(compiledFiles.all()),
      /* isCompiled */ fileSetIn(modules.length, compiledFiles.all()),
      sortedSetIn(hostModules),
      payloads.all(),
    );
  }

  removeCodeOnlyEdges(this: Pinned<CodeFiles>, module: Pinned<Module>): void {
    if (!module.edges.every(x => this.isInTypesProgram.room[x])) {
      const edges = module.edges;
      const typeEdges = pinned(new Vec<u32>());
      for (const edge of edges) {
        if (!this.isInTypesProgram.room[edge]) continue;
        typeEdges.push(edge);
      }
      module.edges = sliceIn<FileId>(typeEdges.all());
    }
    module.imports.retainFileId((given, target) => this.isInTypesProgram.room[aimed<u32>(target)]);
  }

  compile(this: Pinned<CodeFiles>, entry: Pinned<CodeEntry>, code: Pinned<LoadedCode>, module: Pinned<Module>): void {
    const targetFiles = mappedList<u32, u32 | null>(entry.targets.all(), item => this.entries.room[item].file);
    const leftVal = targetFiles.length;
    const rightVal = code.targets.length;
    if (leftVal !== rightVal) {
      const kind = new Absent();
      unreachable();
    }
    const { session, atoms } = this;
    const analyzed = pinned(code.analyzed.moved());
    const resolutions = pinned(code.resolutions.moved());
    const implied = pinned(code.implied.moved());
    const typesAnswers = pinned(code.typesAnswers.moved());
    const settings = entry.settings!;
    const withPragmas = analyzed.jsx;
    const jsx = withPragmas !== null ? withPragmas : settings.jsx;
    const sites = analyzed.analysis.importSites;
    let targets = targetFiles.all();
    const siteResolutions = resolutions.all();
    const count = Math.min(sites.length, siteResolutions.length);
    const codeAnswers = pinned(new Vec<CodeAnswer>());
    codeAnswers.reserve(count);
    for (let i = 0; i < count; i++) {
      const site = sites[i];
      const resolution = siteResolutions[i];
      const lent = new Ref<Lasting<(u32 | null)[]>>(targets);
      const result = answerOf(atoms, site.specifier, resolution, lent);
      targets = lent.value;
      codeAnswers.push(result);
    }
    const codeResolutions = implied.all();
    const impliedAnswers = pinned(new Vec<CodeAnswer>());
    impliedAnswers.reserve(codeResolutions.length);
    for (const codeResolution of codeResolutions) {
      const lent = new Ref<Lasting<(u32 | null)[]>>(targets);
      const result = constantAnswer(atoms, null, codeResolution, lent);
      targets = lent.value;
      impliedAnswers.push(result);
    }
    module.codeEdges = sliceIn<FileId>(uniqueFiles(targetFiles.all()).all());
    const compiled = alloc<Pinned<CompiledModule>>(
      new CompiledModule(
        analyzed.analysis,
        sliceIn<CodeAnswer>(codeAnswers.all()),
        sliceIn<CodeAnswer>(impliedAnswers.all()),
        settings,
        jsx,
        analyzed.jsxMode,
        analyzed.declaredModuleType,
        analyzed.typeWhereImported,
        analyzed.runsInsideRequire,
        analyzed.isPackageTypeModule,
        entry.sideEffects,
        entry.hostModule,
        entry.key.loader,
        analyzed.isAotSource,
      ),
    );
    module.compiled = compiled;
    if (typesAnswers.length === 0) return;
    const capacity = typesAnswers.length + module.imports.len();
    const imports = pinned(
      HashMap.withCapacityAndHasherIn<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>(capacity, OfU32AndResolutionMode),
    );
    const iterator = pinned(module.imports.iter());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [k, v] = next;
      imports.insert(k, v);
    }
    const resolutionModes = typesAnswers.all();
    for (const [specifier, mode, target] of resolutionModes) {
      const file = targetFiles.room[target];
      if (file !== null) imports.insert([specifier, mode], file);
    }
    module.imports.become(imports);
  }

  takeLoaded(this: Pinned<CodeFiles>, file: FileId): Pinned<Loaded> | null {
    const index = this.entryOf(file);
    if (index === null) return null;
    const old = this.entries.room[index].loaded.unsynchronizedValue;
    this.entries.room[index].loaded.unsynchronizedValue = null;
    return old;
  }

  takeLoadedIntoTypesProgram(this: Pinned<CodeFiles>, build: Pinned<CodeLoadContext>, file: FileId): Pinned<Loaded> | null {
    const loaded2 = this.takeLoaded(file);
    if (loaded2 === null) return null;
    const index = this.entryOf(file);
    if (index === null) return null;
    const entry = this.entries.room[index];
    if (entry.isTypesRoot()) return loaded2;
    const entryCode = entry.code.unsynchronizedValue;
    entry.code.unsynchronizedValue = null as Pinned<LoadedCode> | null;
    if (entryCode === null) return loaded2;
    const [loaded, code]: [Pinned<Loaded>, Pinned<LoadedCode>] = build.answerTypesQuestionInTypesProgram(entry.key, loaded2, entryCode);
    entry.code.unsynchronizedValue = code;
    return loaded;
  }

  static hasLoaded(codeFiles: Pinned<CodeFiles> | null, file: FileId): boolean {
    if (codeFiles === null) return false;
    const entry = codeFiles.entryOf(file);
    if (entry === null) return false;
    using made = codeFiles.entries.room[entry].loaded.lock();
    return made.unsynchronizedValue !== null;
  }

  installRemainingFiles(
    this: Pinned<CodeFiles>,
    modules: Pinned<Vec<Pinned<ModuleWithTrees> | null>>,
    depths: Lasting<u32[]>,
    found: Pinned<Found>,
    seen: Lasting<boolean[]>,
  ): void {
    for (const entry of this.entries.all()) {
      const file = entry.file;
      if (file === null) continue;
      const loaded = entry.loaded.unsynchronizedValue;
      entry.loaded.unsynchronizedValue = null;
      if (loaded !== null) {
        loaded.module.module.path.become(found.files.room[file].path);
        loaded.module.module.imports.become(
          mapIn<[SemaAtom, ResolutionMode], FileId, typeof OfU32AndResolutionMode>(OfU32AndResolutionMode),
        );
        const resolutionModes = entry.jsdocImports.all();
        for (const [k, k2, v] of resolutionModes) loaded.module.module.imports.insert([k, k2], v);
        const entryResolutionModes = entry.jsdocImports.all();
        const edges = pinned(new Vec<u32>());
        edges.reserve(entryResolutionModes.length);
        for (const entryResolutionMode of entryResolutionModes) edges.push(entryResolutionMode[2]);
        loaded.module.module.edges = sliceIn(edges.all());
        modules.room[file] = loaded.module;
      }
      if (entry.hasCode()) seen[file] = true;
      const at = found.files.room[file].first;
      depths[at] = Math.min(depths[at], entry.packageDepth);
    }
    const foundFiles = found.files.all();
    const vec = pinned(new Vec<boolean>());
    vec.reserve(foundFiles.length);
    for (const foundFile of foundFiles) vec.push(found.files.room[foundFile.first].isLoaded);
    this.isInTypesProgram.become(vec);
  }

  renumber(this: Pinned<CodeFiles>, renumbered: Lasting<(FileId | null)[]>): void {
    for (const entry of this.entries.all()) {
      const file = entry.file;
      entry.file = file !== null ? renumbered[file] : null;
    }
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of renumbered) {
      if (item === null) continue;
      const item2 = item + 1;
      if (top === null || orderOf(item2, top) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const fileCount = best ?? 0;
    const isInTypesProgram = pinned(vecOf(filled(fileCount, false)));
    const all = this.isInTypesProgram.all();
    const count = Math.min(renumbered.length, all.length);
    for (let i = 0; i < count; i++) {
      const new_ = renumbered[i];
      const wasInTypesProgram = all[i];
      if (new_ !== null) isInTypesProgram.room[new_] ||= wasInTypesProgram;
    }
    this.isInTypesProgram.become(isInTypesProgram);
    this.indexEntries(fileCount);
  }

  entryOf(this: Pinned<CodeFiles>, file: FileId): usize | null {
    "use inline";
    const index = file < this.entryOfFile.length ? this.entryOfFile.room[file] : null;
    if (index === null) return null;
    return index;
  }

  addWithLoader(this: Pinned<CodeFiles>, key: LoadKey, tables: Pinned<RootTables>): FileId {
    const path = sliceIn_U8(key.path);
    const id = tables.modules.length;
    tables.modules.push(null);
    tables.depths.push(0xffffffff);
    tables.found.files.push(
      new FoundFile(
        filePath(path, this.isCaseSensitive),
        /* isLib */ false,
        /* package_ */ null,
        id,
        /* isRead */ true,
        /* parse */ null,
        /* isLoaded */ false,
        /* named */ id,
      ),
    );
    return id;
  }

  indexEntries(this: Pinned<CodeFiles>, fileCount: usize): void {
    const entryOfFile = pinned(vecOf(filled<u32 | null>(fileCount, null)));
    const all = this.entries.all();
    for (let index = 0; index < all.length; index++) {
      const entry = all[index];
      const file = entry.file;
      if (file !== null && entryOfFile.room[file] === null) entryOfFile.room[file] = index >>> 0;
    }
    this.entryOfFile.become(entryOfFile);
  }

  seedTypeFiles(this: Pinned<CodeFiles>, ahead: Prefetch, found: Pinned<Found>): void {
    const all = this.entries.all();
    // Where case counts, a path that is spelled otherwise is another file's, so the list of what is loaded tells.
    const registeredPaths = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    if (!this.isCaseSensitive) {
      for (const item of all) {
        const f = (entry: Pinned<CodeEntry>): [FileId, Bytes] | null => {
          const file = entry.file;
          if (file === null) return null;
          const isCode = entry.hasCode() && entry.key.loader === 0;
          return isCode ? [file, entry.key.path] : null;
        };
        const fileId = f(item);
        if (fileId === null) continue;
        registeredPaths.insert(found.files.room[fileId[0]].path.text);
      }
    }
    const isCodePath = (path: Bytes): boolean => {
      if (this.isCaseSensitive) return false;
      using buffer = pinned(pathBufferPoolGet());
      const text = toPathIn(path, false, buffer.buf);
      const all = cowDeref_U8s(text);
      return registeredPaths.has(all);
    };
    const mostPaths = this.entries.length;
    {
      using state = ahead.state.lock();
      state.unsynchronizedValue.seen.reserve(mostPaths);
      const seenBefore = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      for (const item of all) {
        const f = (entry: Pinned<CodeEntry>): [FileId, Bytes] | null => {
          const file = entry.file;
          if (file === null) return null;
          const isCode = entry.hasCode() && entry.key.loader === 0;
          return isCode ? [file, entry.key.path] : null;
        };
        const fileId = f(item);
        if (fileId === null) continue;
        const path = fileId[1];
        const next = state.unsynchronizedValue.seen.rows.keys.length >>> 0;
        if (state.unsynchronizedValue.seen.getOrInsert(path, next) !== next) seenBefore.insert(path);
      }
      state.unsynchronizedValue.toRead.retain(file => !seenBefore.has(file.path) && !isCodePath(file.path));
    }
    for (const entry of this.entries.all()) {
      if (!entry.hasCode()) ahead.addSeed(entry.key.path, false);
      const bytess = entry.predictedTypeFiles.all();
      for (const [path, isLib] of bytess) if (!isCodePath(path)) ahead.addSeed(path, isLib);
    }
  }
}
