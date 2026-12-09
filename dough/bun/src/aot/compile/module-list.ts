"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, wrapU64 } from "dough";
import type { BoundBuild, LoadedBuild } from "../compile.ts";
import {
  DataType,
  type ImportTarget,
  ImportTargetKind,
  ModuleFormat,
  ModuleImport,
  ModuleImportKind,
  ModuleInput,
  ModuleList,
  equalsImportTarget,
} from "../module-list.ts";
import { type ProgramModule, programModuleFile } from "../link/program-keys.ts";
import { computeDisplayPath } from "../load/module-paths.ts";
import { ProjectId } from "../load/project.ts";
import { EntryPointKind, SourceKindTag, type Sources, parsedSource } from "../load/sources.ts";
import { CandidatesKind, SiteAnswerKind } from "../modules/bindings.ts";
import {
  moduleGraphExports,
  moduleGraphFindSiteAnswer,
  moduleGraphFoldersOfDatabases,
  moduleGraphHasRecord,
  moduleGraphKind,
  moduleGraphRequests,
} from "../modules/graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "../modules/plan.ts";
import { Loader } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { zBoxAsZstr, zBoxFromBytes_VecU8_2 } from "../../bun-core/util.ts";
import { ModuleKind, ModuleRequestKind } from "../../codegen/aot-schema.ts";
import { OfBuf } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { Alias } from "../../resolve-builtins/hardcoded-module.ts";
import type { Interner, SemaAtom } from "../../sema/atom.ts";
import { type ImportSite, type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstable10 } from "../../sema/util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { stat } from "../../sys/index.ts";

class ListedModules implements Value {
  unused: u8 = 0;

  constructor(readonly list: ModuleList) {}

  addEmbeddedFiles(this: Pinned<ListedModules>, paths: Lasting<Pinned<Buf>[]>, projectRoot: Bytes): void {
    const inputs = this.list.inputs;
    const all = inputs.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(item.path.clone());
      set.insert(value);
    }
    for (const path of paths) {
      const name = pinned(Buf.of(computeDisplayPath(projectRoot, path.bytes())));
      if (set.has(name)) continue;
      const stat2 = caught(() => stat(zBoxAsZstr(zBoxFromBytes_VecU8_2(path))), ThrownSysErrorError);
      const byteCount = !(stat2 instanceof ThrownSysErrorError) ? wrapU64(stat2.stSize) : 0n;
      inputs.push(
        new ModuleInput(/* path */ name, byteCount, /* format */ null, /* imports */ new Vec<ModuleImport>(), /* codeByteCount */ 0n),
      );
    }
  }
}

class Collector implements Value {
  constructor(
    readonly files: Files,
    readonly sources: Pinned<Sources>,
    readonly graph: ModuleGraph,
    readonly atoms: Pinned<Interner>,
    readonly aliases: boolean,
    readonly inputOfFile: Pinned<Vec<u32 | null>>,
  ) {}

  describe(file: FileId): ModuleInput {
    const compiled = filesCompiled(this.files, file);
    const sites: Lasting<ImportSite[]> = compiled !== null ? compiled.analysis.importSites : [];
    const imports = pinned(new Vec<ModuleImport>());
    for (const site of sites) this.addImports(file, site, imports);
    this.addRequestsPassedOn(file, imports);
    return new ModuleInput(this.path(file), this.sources.byteCount(file), this.format(file), imports, /* codeByteCount */ 0n);
  }

  path(file: FileId): Buf {
    const source = parsedSource(this.files, file);
    const pluginModule = source !== null ? source.pluginModule : null;
    if (pluginModule !== null) return concat(pluginModule.namespace, letters(":"), pluginModule.path);
    return Buf.of(this.sources.modulePaths(file).displayPath);
  }

  format(file: FileId): ModuleFormat | null {
    switch (this.sources.loader(file)) {
      case Loader.Js:
      case Loader.Jsx:
      case Loader.Ts:
      case Loader.Tsx: {
        if (!moduleGraphHasRecord(this.graph, file)) return null;
        const kind2 = moduleGraphKind(this.graph, file);
        if (kind2 === ModuleKind.SourceText) return ModuleFormat.Esm;
        if (kind2 === ModuleKind.CommonJs) return ModuleFormat.Cjs;
        return null;
      }
      case Loader.Json:
        return ModuleFormat.Json;
      case Loader.Css:
        return ModuleFormat.Css;
      default:
        return null;
    }
  }

  exportNames(file: FileId): Vec<Pinned<Buf>> {
    if (!moduleGraphHasRecord(this.graph, file)) return new Vec<Pinned<Buf>>();
    const all = moduleGraphExports(this.graph, file);
    const names = pinned(new Vec<Pinned<Buf>>());
    names.reserve(all.length);
    for (const item of all) names.push(Buf.of(this.atoms.bytes(item.name)));
    sharedSortUnstable10(names.all());
    names.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    return names.moved();
  }

  addImports(file: FileId, site: ImportSite, imports: Pinned<Vec<ModuleImport>>): void {
    const kind = importKind(site.kind);
    if (kind === null) return;
    const specifier = site.specifier;
    const written = specifier.kind === ImportSpecifierKind.Constant ? specifier.value : null;
    const siteAnswer = moduleGraphFindSiteAnswer(this.graph, file, site.kind);
    if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module) {
      const module = siteAnswer.value;
      if (written !== null) {
        const importOf = this.importOf(kind, module, written);
        if (importOf !== null) imports.push(importOf);
        return;
      }
      return;
    }
    if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Computed && siteAnswer.value.kind === CandidatesKind.Modules) {
      const spelled = siteAnswer.value.value;
      for (const item of spelled) {
        const importOf = this.importOf(kind, item.module, item.spelling);
        if (importOf === null) continue;
        imports.push(importOf);
      }
      return;
    }
    if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Failed && written !== null) {
      const specifier = this.atoms.bytes(written);
      imports.push(externalImport(kind, Buf.of(specifier), specifier));
    }
  }

  addRequestsPassedOn(file: FileId, imports: Pinned<Vec<ModuleImport>>): void {
    if (!moduleGraphHasRecord(this.graph, file)) return;
    for (const request of moduleGraphRequests(this.graph, file)) {
      const kind = request.kind === ModuleRequestKind.Import ? ModuleImportKind.ImportStatement : ModuleImportKind.RequireCall;
      const import_ = this.importOfFile(kind, request.target, NOTHING);
      if (import_ === null) continue;
      if (!imports.all().some(x => equalsImportTarget(x.target, import_.target))) imports.push(import_);
    }
  }

  builtinPath(specifier: Bytes): Buf {
    const alias = Alias.get(specifier, Target.Bun, this.aliases);
    const bare = stripPrefix(specifier, "node:");
    if (bare !== null && !(alias !== null && alias.nodeOnlyPrefix)) return Buf.of(bare);
    return Buf.of(specifier);
  }

  importOf(kind: ModuleImportKind, module: ModuleRef, written: SemaAtom): ModuleImport | null {
    const original = this.atoms.bytes(written);
    if (module.kind === ModuleRefKind.Runtime) return externalImport(kind, this.builtinPath(original), original);
    if (module.kind === ModuleRefKind.External) {
      const specifier = module.specifier;
      const path = pinned(Buf.of(this.atoms.bytes(specifier)));
      return externalImport(kind, path, original);
    }
    return this.importOfFile(kind, module, original);
  }

  importOfFile(kind: ModuleImportKind, module: ModuleRef, original: Bytes): ModuleImport | null {
    let target: FileId;
    switch (module.kind) {
      case ModuleRefKind.File:
        target = module.value;
        break;
      case ModuleRefKind.Inner:
        target = module.file;
        break;
      case ModuleRefKind.Facade:
        target = module.value;
        break;
      case ModuleRefKind.Check:
        target = module.value;
        break;
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return null;
    }
    const loader = this.sources.loader(target);
    const item = this.inputOfFile.room[target];
    if (item === null) return null;
    const importTarget: ImportTarget = { kind: ImportTargetKind.Input, value: item };
    const x = loader === Loader.Html ? ModuleImportKind.HtmlManifest : kind;
    const x2 = pinned(Buf.of(original));
    let dataType: DataType | null;
    switch (loader) {
      case Loader.Json:
        dataType = DataType.Json;
        break;
      case Loader.Toml:
        dataType = DataType.Toml;
        break;
      case Loader.Text:
        dataType = DataType.Text;
        break;
      default:
        dataType = null;
    }
    return new ModuleImport(importTarget, /* kind */ x, /* original */ x2, dataType);
  }
}

export function collectModuleList(
  loaded: Pinned<LoadedBuild>,
  bound: BoundBuild,
  modules: Lasting<ProgramModule[]>,
  runsTests: boolean,
): Pinned<ListedModules> {
  const application = loaded.project(ProjectId.Application);
  const files = application.loaded.files;
  const sources = application.sources;
  const foldersOfDatabases = moduleGraphFoldersOfDatabases(bound.projects.application.graph);
  const listedFile = (module: ProgramModule): FileId | null => {
    const programFile = programModuleFile(module);
    if (programFile === null) return null;
    if (programFile.project === ProjectId.Application) {
      const file = programFile.file;
      const kind = sources.kind(file);
      if ((kind.kind === SourceKindTag.Program || kind.kind === SourceKindTag.Data) && !foldersOfDatabases.includes(file)) return file;
    }
    return null;
  };
  const inputOfFile = pinned(vecOf(filled<u32 | null>(files.modules.length, null)));
  const listedFiles = pinned(new Vec<u32>());
  for (const file of modules) {
    const fileId = listedFile(file);
    if (fileId === null) continue;
    if (inputOfFile.room[fileId] === null) {
      inputOfFile.room[fileId] = listedFiles.length;
      listedFiles.push(fileId);
    }
  }
  const inputOfModule = pinned(new Vec<u32 | null>());
  inputOfModule.reserve(modules.length);
  for (const module of modules) {
    const f = (module: ProgramModule): u32 | null => {
      const fileId = listedFile(module);
      if (fileId === null) return null;
      return inputOfFile.room[fileId];
    };
    inputOfModule.push(f(module));
  }
  const collector = new Collector(files, sources, bound.projects.application.graph, loaded.atoms, /* aliases */ runsTests, inputOfFile);
  const result = sources.getEntryPoints().find(item => item.kind === EntryPointKind.Main) ?? null;
  const main = result !== null ? result.file : null;
  const inputs = mappedList<u32, ModuleInput>(listedFiles.all(), item => collector.describe(item));
  const list = new ModuleList(
    inputs,
    /* entryPoint */ main !== null ? collector.inputOfFile.room[main] : null,
    /* exports */ main !== null ? collector.exportNames(main) : new Vec<Pinned<Buf>>(),
    /* inlinedStrings */ new Vec<Pinned<Buf>>(),
  );
  return new ListedModules(list);
}

function externalImport(kind: ModuleImportKind, path: Pinned<Buf>, original: Bytes): ModuleImport {
  "use inline";
  return new ModuleImport({ kind: ImportTargetKind.External, value: path }, kind, Buf.of(original), /* dataType */ null);
}

function importKind(site: ImportSiteKind): ModuleImportKind | null {
  let moduleImportKind: ModuleImportKind;
  switch (site.kind) {
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
      moduleImportKind = ModuleImportKind.ImportStatement;
      break;
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.ImportMetaRequire:
    case ImportSiteKindTag.RequireByTestRunner:
      moduleImportKind = ModuleImportKind.RequireCall;
      break;
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.ImportByTestRunner:
      moduleImportKind = ModuleImportKind.DynamicImport;
      break;
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
      moduleImportKind = ModuleImportKind.RequireResolve;
      break;
    case ImportSiteKindTag.GetBuiltinModule:
    case ImportSiteKindTag.MockModule:
      return null;
  }
  return moduleImportKind;
}
