"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { int } from "dough";
import { DeclaredSideEffectsKind } from "../../ahead.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import type { Interner, SemaAtom } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import type { FileAnalysis } from "../file-analysis.ts";
import { FileKind } from "../hir.ts";
import type { JsxMode } from "../import-sites/jsx.ts";
import { type DeclaredModuleType, ModuleFormat } from "../module-format.ts";
import type { FileInInArena } from "../node.ts";
import type { FileId, Files } from "../program.ts";
import type { CodeFailure, ExternalKind } from "../resolve/code.ts";
import type { DeclaredSideEffects } from "../resolve/code-host.ts";
import type { JsxSettings, TranspileSettings } from "../resolve/code/config.ts";

export abstract class CodeView {
  abstract atoms(): Pinned<Interner>;
  abstract hir(a: u32): Pinned<FileInInArena>;
  abstract bound(a: u32): Pinned<BoundInInArena>;
  abstract analysis(a: u32): Pinned<FileAnalysis>;
  abstract answers(a: u32): [Lasting<CodeAnswer[]>, Lasting<CodeAnswer[]>] | null;
  abstract fileName(a: u32): Bytes;
  abstract entryPoints(): Lasting<u32[]>;
  abstract compiledFiles(): Lasting<u32[]>;
  abstract isOnlyAskedWhetherMoreIsNamed(): boolean;
  abstract filesThatGuessesAloneBring(): Lasting<u32[]>;
  abstract hostPayload(a: u32): DynAny | null;
}

export class FilesAsCodeView extends CodeView {
  constructor(readonly it: Files) {
    super();
  }

  atoms(): Pinned<Interner> {
    return this.it.atoms;
  }

  hir(a: u32): Pinned<FileInInArena> {
    return filesHir(this.it, a);
  }

  bound(a: u32): Pinned<BoundInInArena> {
    return filesBound(this.it, a);
  }

  analysis(a: u32): Pinned<FileAnalysis> {
    return filesCodeViewAnalysis(this.it, a);
  }

  answers(a: u32): [Lasting<CodeAnswer[]>, Lasting<CodeAnswer[]>] | null {
    return filesAnswers(this.it, a);
  }

  fileName(a: u32): Bytes {
    return filesFileName(this.it, a);
  }

  entryPoints(): Lasting<u32[]> {
    return filesEntryPoints(this.it);
  }

  compiledFiles(): Lasting<u32[]> {
    return filesCompiledFiles(this.it);
  }

  isOnlyAskedWhetherMoreIsNamed(): boolean {
    return isOnlyAskedWhetherMoreIsNamed(this.it);
  }

  filesThatGuessesAloneBring(): Lasting<u32[]> {
    return filesThatGuessesAloneBring(this.it);
  }

  hostPayload(a: u32): DynAny | null {
    return filesCodeViewHostPayload(this.it, a);
  }
}

export function fileRoleFmt(self: FileRole, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case FileRole.Checked:
      x = "Checked";
      break;
    case FileRole.Inferred:
      x = "Inferred";
      break;
    default:
      x = "TypesOnly";
      break;
  }
  f.add(x);
  return true;
}

export const enum FileRole {
  Checked,
  Inferred,
  TypesOnly,
}

export function fileRoleOfTree(hir: Pinned<FileInInArena>): FileRole {
  "use inline";
  switch (hir.kind) {
    case FileKind.Declaration:
      return FileRole.TypesOnly;
    case FileKind.Json:
      return FileRole.Inferred;
    default:
      if (hir.isJs) return FileRole.Inferred;
      return FileRole.Checked;
  }
}

export function hostModuleIdCmp(self: HostModuleId, other: HostModuleId): int {
  return orderOf(self, other);
}

export type HostModuleId = u32;

export function hostLoaderCmp(self: HostLoader, other: HostLoader): int {
  return orderOf(self, other);
}

export function hostLoaderHash(self: HostLoader, state: Pinned<FxHasher>): void {
  state.writeU8(self);
}

export type HostLoader = u8;

export const enum CodeAnswerKind {
  File,
  HostModule,
  External,
  Erased,
  Computed,
  NotFound,
}
export type CodeAnswer =
  | { readonly kind: CodeAnswerKind.File; readonly value: FileId }
  | { readonly kind: CodeAnswerKind.HostModule; readonly value: HostModuleId }
  | { readonly kind: CodeAnswerKind.External; readonly specifier: SemaAtom; readonly what: ExternalKind }
  | { readonly kind: CodeAnswerKind.Erased }
  | { readonly kind: CodeAnswerKind.Computed; readonly value: ComputedTargets }
  | { readonly kind: CodeAnswerKind.NotFound; readonly value: CodeFailure };

export const enum ComputedTargetKind {
  File,
  HostModule,
}
export type ComputedTarget =
  | { readonly kind: ComputedTargetKind.File; readonly value: FileId }
  | { readonly kind: ComputedTargetKind.HostModule; readonly value: HostModuleId };

export const enum ComputedTargetsKind {
  Modules,
  All,
}
export type ComputedTargets =
  | {
      readonly kind: ComputedTargetsKind.Modules;
      readonly files: Lasting<FileId[]>;
      readonly hostModules: Lasting<HostModuleId[]>;
      readonly spellings: Lasting<[SemaAtom, ComputedTarget][]>;
    }
  | { readonly kind: ComputedTargetsKind.All };

export class CompiledModule implements Value {
  constructor(
    public analysis: Pinned<FileAnalysis>,
    readonly codeAnswers: Lasting<CodeAnswer[]>,
    readonly impliedAnswers: Lasting<CodeAnswer[]>,
    readonly settings: Pinned<TranspileSettings>,
    readonly jsx: JsxSettings,
    readonly jsxMode: JsxMode,
    readonly declaredModuleType: DeclaredModuleType,
    readonly typeWhereImported: DeclaredModuleType,
    readonly runsInsideRequire: boolean,
    readonly isPackageTypeModule: boolean,
    readonly sideEffects: DeclaredSideEffects,
    readonly hostModule: HostModuleId | null,
    readonly loader: HostLoader,
    readonly isAotSource: boolean,
  ) {}
}

function isOnlyAskedWhetherMoreIsNamed(self: Files): boolean {
  return false;
}

function filesThatGuessesAloneBring(self: Files): Lasting<FileId[]> {
  return [];
}

function filesHir(self: Files, file: FileId): Pinned<FileInInArena> {
  "use inline";
  return self.hir(file);
}

function filesBound(self: Files, file: FileId): Pinned<BoundInInArena> {
  "use inline";
  return self.bound(file);
}

function filesCodeViewAnalysis(self: Files, file: FileId): Pinned<FileAnalysis> {
  return filesAnalysis(self, file);
}

export function filesAnswers(self: Files, file: FileId): [Lasting<CodeAnswer[]>, Lasting<CodeAnswer[]>] | null {
  "use inline";
  const compiledModule = filesCompiled(self, file);
  if (compiledModule === null) return null;
  return [compiledModule.codeAnswers, compiledModule.impliedAnswers];
}

export function filesFileName(self: Files, file: FileId): Bytes {
  return self.module(file).path.pretty;
}

function filesEntryPoints(self: Files): Lasting<FileId[]> {
  return self.codeGraph.entryPoints;
}

function filesCompiledFiles(self: Files): Lasting<FileId[]> {
  return self.codeGraph.compiledFiles;
}

function filesCodeViewHostPayload(self: Files, file: FileId): DynAny | null {
  "use inline";
  return filesHostPayload(self, file);
}

export class NamingLoad implements Value {
  constructor(
    readonly file: FileId,
    readonly writtenIn: FileId,
    readonly requires: boolean,
    readonly isGuess: boolean,
    readonly mayBeLeftOut: boolean,
  ) {}

  equals(namingLoad: NamingLoad): boolean {
    return (
      this.file === namingLoad.file &&
      this.writtenIn === namingLoad.writtenIn &&
      this.requires === namingLoad.requires &&
      this.isGuess === namingLoad.isGuess &&
      this.mayBeLeftOut === namingLoad.mayBeLeftOut
    );
  }
}

export class EntryPointsFound implements Value {
  constructor(
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly dropped: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly namedBy: Inline<Pinned<Vec<[Pinned<Buf>, NamingLoad | null]>>>,
    readonly isMoreNamed: boolean,
  ) {}

  static default(): EntryPointsFound {
    "use inline";
    return new EntryPointsFound(
      /* paths */ new Vec<Pinned<Buf>>(),
      /* dropped */ new Vec<Pinned<Buf>>(),
      /* namedBy */ new Vec<[Pinned<Buf>, NamingLoad | null]>(),
      /* isMoreNamed */ false,
    );
  }
}

export class CodeGraph implements Value {
  constructor(
    public isCompileBuild: boolean,
    readonly entryPoints: Lasting<FileId[]>,
    readonly compiledFiles: Lasting<FileId[]>,
    readonly isCompiled: Lasting<boolean[]>,
    readonly hostModules: Lasting<HostModuleId[]>,
    readonly hostPayloads: Lasting<(DynAny | null)[]>,
  ) {}

  moved(): CodeGraph {
    return new CodeGraph(this.isCompileBuild, this.entryPoints, this.compiledFiles, this.isCompiled, this.hostModules, this.hostPayloads);
  }

  static EMPTY(): Pinned<CodeGraph> {
    return new CodeGraph(
      /* isCompileBuild */ false,
      /* entryPoints */ [],
      /* compiledFiles */ [],
      /* isCompiled */ [],
      /* hostModules */ [],
      /* hostPayloads */ [],
    );
  }
}

export function filesReachedFrom(self: Files, roots: Pinned<Vec<FileId>>): Vec<boolean> {
  const isReached = pinned(vecOf(filled(self.modules.length, false)));
  for (const root of roots.all()) isReached.room[root] = true;
  while (roots.length > 0) {
    const file = roots.pop();
    const module = self.module(file);
    const edges = module.edges;
    const codeEdges = module.codeEdges;
    for (const target of edges) {
      const old = isReached.room[target];
      isReached.room[target] = true;
      if (!old) roots.push(target);
    }
    for (const target of codeEdges) {
      const old = isReached.room[target];
      isReached.room[target] = true;
      if (!old) roots.push(target);
    }
  }
  return isReached.moved();
}

export function filesRole(self: Files, file: FileId): FileRole {
  return self.module(file).role;
}

export function filesCompiled(self: Files, file: FileId): Pinned<CompiledModule> | null {
  return self.module(file).compiled;
}

export function filesAnalysis(self: Files, file: FileId): Pinned<FileAnalysis> {
  return filesCompiled(self, file)!.analysis;
}

export function filesIsImportedAsEsModule(self: Files, file: FileId): boolean {
  const compiledModule = filesCompiled(self, file);
  const holds =
    compiledModule !== null &&
    compiledModule.analysis.moduleFormat === ModuleFormat.CommonJs &&
    compiledModule.hostModule === null &&
    !compiledModule.runsInsideRequire &&
    compiledModule.analysis.moduleFormats.get(compiledModule.typeWhereImported) === ModuleFormat.Esm;
  return holds;
}

export function filesIsPackageTypeModule(self: Files, file: FileId): boolean {
  "use inline";
  const compiledModule = filesCompiled(self, file);
  return compiledModule !== null && compiledModule.isPackageTypeModule;
}

export function filesDeclaredSideEffects(self: Files, file: FileId): DeclaredSideEffects {
  "use inline";
  const compiled = filesCompiled(self, file);
  if (compiled !== null) return compiled.sideEffects;
  return { kind: DeclaredSideEffectsKind.Unspecified };
}

export function filesIsCompiled(self: Files, file: FileId): boolean {
  "use inline";
  const isCompiled = self.codeGraph.isCompiled;
  return file < isCompiled.length && isCompiled[file];
}

export function filesHostPayload(self: Files, file: FileId): DynAny | null {
  "use inline";
  const payloads = self.codeGraph.hostPayloads;
  if (file >= payloads.length) return null;
  return payloads[file];
}
