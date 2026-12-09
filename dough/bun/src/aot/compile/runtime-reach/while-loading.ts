"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { type Aim, ToItem, aimed, boxed } from "../../../../rust/pointers.ts";
import { Vec, filled, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { ParsedSourceAsAny } from "../../behind.ts";
import type { BuiltinNames } from "../../builtins/names.ts";
import type { RuntimeUses } from "../../builtins/runtime-uses.ts";
import type { Platforms } from "../../builtins/table/entries.ts";
import {
  ApplicationKind,
  KnownRegions,
  Library,
  LibraryTree,
  ReachInput,
  type SiteTarget,
  SiteTargetKind,
  Walk,
} from "../runtime-reach.ts";
import { type RuntimeFileKind, RuntimeFileKindTag, type RuntimeModules } from "../../load/runtime-modules.ts";
import { type SourceKind, SourceKindTag, findRuntimeFunction } from "../../load/sources.ts";
import { type ModuleRef, ModuleRefKind } from "../../modules/plan.ts";
import type { Manifest } from "../../../builtin-sources/index.ts";
import {
  type OfRuntimeFunction,
  type RuntimeFunction,
  type RuntimeModule,
  runtimeModuleFromRegistryId,
} from "../../../codegen/aot-builtin-ids.ts";
import { OfFileIdAndU32AndFileId } from "../../../common/manuals.ts";
import {
  EntryKind,
  type HashMap,
  hashMapHashMapRuntimeFunctionOptionFileIdFxBuildHasherDefault_Default,
} from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Interner } from "../../../sema/atom.ts";
import { type ImportSiteKind, equalsImportSiteKind } from "../../../sema/import-sites.ts";
import { type FileId, fileIdCmp } from "../../../sema/program.ts";
import {
  type CodeFile,
  type CodeResolution,
  CodeResolutionKind,
  ComputedCandidateKind,
  ComputedResolutionKind,
  SiteResolutionKind,
} from "../../../sema/resolve/code.ts";
import type { ParsedFile } from "../../../sema/resolve/code-host.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

class FilesBeingLoadedAsLibrary extends Library {
  constructor(readonly it: Gc<Ref<FilesBeingLoaded>>) {
    super();
  }

  fileCount(): usize {
    return this.it.value.fileCount();
  }

  codeFiles(): Lasting<u32[]> {
    return this.it.value.libraryCodeFiles();
  }

  atoms(): Pinned<Interner> {
    return this.it.value.atoms;
  }

  tree(a: u32): LibraryTree | null {
    return this.it.value.tree(a);
  }

  version(a: u32): u32 {
    return this.it.value.version(a);
  }

  kind(a: u32): SourceKind {
    return this.it.value.kind(a);
  }

  findSiteTarget(a: u32, b: ImportSiteKind): SiteTarget | null {
    return this.it.value.findSiteTarget(a, b);
  }

  findModuleFile(a: RuntimeModule): u32 | null {
    return this.it.value.findModuleFile(a);
  }

  findFunctionFile(a: u32): u32 | null {
    return this.it.value.findFunctionFile(a);
  }

  runtimeModule(a: u32): RuntimeModule | null {
    return this.it.value.runtimeModule(a);
  }

  runtimeFunction(a: u32, b: Bytes): u32 | null {
    return this.it.value.runtimeFunction(a, b);
  }
}

export class ReachWhileLoading implements Value {
  constructor(
    readonly asks: Pinned<RuntimeUses>,
    readonly state: Pinned<GuardedBy<Pinned<State>, never>>,
    readonly functionFiles: Pinned<GuardedBy<Pinned<HashMap<RuntimeFunction, FileId | null, typeof OfRuntimeFunction>>, never>>,
  ) {}

  static new(asks: Pinned<RuntimeUses>): ReachWhileLoading {
    return new ReachWhileLoading(
      asks,
      GuardedBy.new<Pinned<State>, never>(State.default()),
      GuardedBy.default(hashMapHashMapRuntimeFunctionOptionFileIdFxBuildHasherDefault_Default),
    );
  }

  chooseImports(
    input: LoadInput,
    files: Lasting<ParsedFile[]>,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): Vec<[u32, Pinned<Buf>]> {
    if (files.length === 0) return new Vec<[u32, Pinned<Buf>]>();
    const first = files[0];
    const runtimeModules = input.runtimeModules;
    const positions = pinned(vecOf(filled<u32 | null>(runtimeModules.fileCount(), null)));
    const count = files.length;
    for (let i = 0; i < count; i++) {
      const file = files[i];
      const number = runtimeModules.numberOf(file.file.path);
      if (number !== null) positions.room[number] = i as u32 | null;
    }
    const all = positions.all();
    const allCount = all.length;
    const manifest = input.manifest;
    const codeFiles = pinned(new Vec<u32>());
    for (let item = 0; item < allCount; item++) {
      const position = all[item];
      if (position === null) continue;
      codeFiles.push(item);
    }
    const library = new FilesBeingLoaded(runtimeModules, manifest, first.file.atoms, files, positions, codeFiles, this.functionFiles);
    const reachInput = pinned(
      new ReachInput(
        { kind: ApplicationKind.Asks, value: this.asks },
        new FilesBeingLoadedAsLibrary(boxed(library)),
        input.names,
        input.platform,
        /* usedAtStart */ [],
        /* holdsWhatUnseenCodeFinds */ false,
        /* canLoadCodeAtRunTime */ false,
        /* usesOfKeptCode */ null,
      ),
    );
    using state = this.state.lock();
    const { known, told } = state.unsynchronizedValue;
    const walk = Walk.new(reachInput, known);
    walk.notesImports = true;
    walk.run(inParallel);
    const imports = pinned(walk.imports.moved());
    known.forgetFilesLaidAgain(file => library.version(file));
    imports.retain(([importer, imported]) => {
      return told.insert([importer, library.version(importer), imported]);
    });
    sortPart(imports.room, 0, imports.length, (x, y) => fileIdCmp(x[0], y[0]) || fileIdCmp(x[1], y[1]));
    const importsAll = imports.all();
    const vec = pinned(new Vec<[u32, Pinned<Buf>]>());
    for (const item of importsAll) {
      const f = ([importer, imported]: [FileId, FileId]): [u32, Pinned<Buf>] | null => {
        const path = pinned(Buf.of(runtimeModules.pathOf(imported)));
        const position = library.positions.room[importer];
        if (position === null) return null;
        return [position, path];
      };
      const buf = f(item);
      if (buf === null) continue;
      vec.push(buf);
    }
    return vec.moved();
  }
}

class State implements Value {
  constructor(
    readonly known: Inline<Pinned<KnownRegions>>,
    readonly told: Inline<Pinned<HashSet<[FileId, u32, FileId], typeof OfFileIdAndU32AndFileId>>>,
  ) {}

  moved(): State {
    return new State(this.known.moved(), this.told.moved());
  }

  static default(): Pinned<State> {
    "use inline";
    return new State(KnownRegions.default().moved(), HashSet.default2(OfFileIdAndU32AndFileId));
  }
}

export class LoadInput implements Value {
  constructor(
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly manifest: Pinned<Manifest>,
    readonly names: Pinned<BuiltinNames>,
    readonly platform: Platforms,
  ) {}
}

class FilesBeingLoaded implements Value {
  constructor(
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly manifest: Pinned<Manifest>,
    readonly atoms: Pinned<Interner>,
    readonly files: Lasting<ParsedFile[]>,
    readonly positions: Pinned<Vec<u32 | null>>,
    readonly codeFiles: Pinned<Vec<FileId>>,
    readonly functionFiles: Pinned<GuardedBy<Pinned<HashMap<RuntimeFunction, FileId | null, typeof OfRuntimeFunction>>, never>>,
  ) {}

  parsed(file: FileId): ParsedFile | null {
    "use inline";
    const position = this.positions.room[file];
    if (position === null) return null;
    return this.files[position];
  }

  fileAt(path: Bytes): FileId | null {
    return this.runtimeModules.numberOf(path);
  }

  kindOf(file: FileId): RuntimeFileKind | null {
    return this.runtimeModules.fileKind(this.runtimeModules.pathOf(file));
  }

  moduleAt(file: CodeFile): ModuleRef | null {
    "use inline";
    const fileAt = this.fileAt(file.path);
    return fileAt !== null ? { kind: ModuleRefKind.File, value: fileAt } : null;
  }

  moduleOfResolution(resolution: CodeResolution): ModuleRef | null {
    switch (resolution.kind) {
      case CodeResolutionKind.File: {
        const file = resolution.value;
        return this.moduleAt(file);
      }
      case CodeResolutionKind.HostModule: {
        const registryId = runtimeModuleFromRegistryId(resolution.value);
        return registryId !== null ? { kind: ModuleRefKind.Runtime, value: registryId } : null;
      }
      case CodeResolutionKind.External:
      case CodeResolutionKind.Erased:
      case CodeResolutionKind.NotFound:
        return null;
    }
  }

  fileCount(): usize {
    return this.positions.length;
  }

  libraryCodeFiles(): Lasting<FileId[]> {
    return this.codeFiles.all();
  }

  tree(file: FileId): LibraryTree | null {
    const parsed = this.parsed(file);
    if (parsed === null) return null;
    const payload = parsed.payload;
    return new LibraryTree(
      parsed.file.hir,
      parsed.file.bound,
      parsed.file.analysis,
      payload !== null ? (payload instanceof ParsedSourceAsAny ? payload.it : null) : null,
    );
  }

  version(file: FileId): u32 {
    "use inline";
    const parsed = this.parsed(file);
    return parsed !== null ? parsed.version : 0;
  }

  kind(file: FileId): SourceKind {
    const kindOf = this.kindOf(file);
    if (kindOf !== null && kindOf.kind === RuntimeFileKindTag.Module) {
      const module = kindOf.value;
      return { kind: SourceKindTag.RuntimeModule, value: module };
    }
    if (kindOf !== null && kindOf.kind === RuntimeFileKindTag.Functions) return { kind: SourceKindTag.RuntimeFunctions };
    return { kind: SourceKindTag.TypesOnly };
  }

  findSiteTarget(file: FileId, site: ImportSiteKind): SiteTarget | null {
    const parsed2 = this.parsed(file);
    if (parsed2 === null) return null;
    const parsed = parsed2.file;
    const all = parsed.analysis.importSites;
    const index = positionFrom(0, all.length, i => equalsImportSiteKind(all[i].kind, site));
    if (index === null) return null;
    const resolution = parsed.resolutions[index];
    let siteTarget: SiteTarget;
    switch (resolution.kind) {
      case SiteResolutionKind.Constant: {
        const resolution2 = resolution.value;
        const module = this.moduleOfResolution(resolution2);
        if (module !== null) siteTarget = { kind: SiteTargetKind.Module, value: module };
        else siteTarget = { kind: SiteTargetKind.Nothing };
        break;
      }
      case SiteResolutionKind.Computed:
        if (resolution.value.kind === ComputedResolutionKind.All) {
          siteTarget = { kind: SiteTargetKind.AnyModule };
          break;
        }
        if (resolution.value.kind === ComputedResolutionKind.Candidates) {
          const candidates = resolution.value.candidates;
          const vec = pinned(new Vec<ModuleRef>());
          for (const candidate of candidates) {
            let moduleRef: ModuleRef | null;
            if (candidate.kind === ComputedCandidateKind.File) {
              const file = candidate.value;
              moduleRef = this.moduleAt(file);
            } else {
              const registryId = runtimeModuleFromRegistryId(candidate.value);
              moduleRef = registryId !== null ? { kind: ModuleRefKind.Runtime, value: registryId } : null;
            }
            if (moduleRef === null) continue;
            vec.push(moduleRef);
          }
          siteTarget = { kind: SiteTargetKind.OneOf, value: vec };
          break;
        }
        unreachable();
    }
    return siteTarget;
  }

  findModuleFile(module: RuntimeModule): FileId | null {
    "use inline";
    const modulePath = this.runtimeModules.modulePath(module);
    if (modulePath === null) return null;
    return this.fileAt(modulePath);
  }

  findFunctionFile(function_: RuntimeFunction): FileId | null {
    using known = this.functionFiles.lock();
    const entry = known.unsynchronizedValue.entry(function_);
    let fileId: Aim<FileId | null>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      fileId = new ToItem<u32 | null>(it.rows.values, at);
    } else {
      const it = entry.value;
      const f = (): FileId | null => {
        const functionFilePath = this.runtimeModules.functionFilePath(function_);
        if (functionFilePath === null) return null;
        return this.fileAt(functionFilePath.bytes());
      };
      const at = it.rows.add(it.hash, it.key, f());
      fileId = new ToItem<u32 | null>(it.rows.values, at);
    }
    return aimed<u32 | null>(fileId);
  }

  runtimeModule(file: FileId): RuntimeModule | null {
    const kindOf = this.kindOf(file);
    if (kindOf === null) return null;
    if (kindOf.kind === RuntimeFileKindTag.Module) return kindOf.value;
    return null;
  }

  runtimeFunction(file: FileId, exportName: Bytes): RuntimeFunction | null {
    const path = this.runtimeModules.pathOf(file);
    return findRuntimeFunction(this.manifest, path, exportName);
  }
}
