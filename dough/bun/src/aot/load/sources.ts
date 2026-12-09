"use on demand";
"use among threads";
import { Buf, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec } from "../../../rust/vec.ts";
import { catchUp, int, letters, subarray, u64 } from "dough";
import { ParsedSourceAsAny } from "../behind.ts";
import { ResolvedBuiltins, ResolvedKind } from "../builtins/resolve.ts";
import { BUILTIN_FLAGS_IS_GLOBAL_OBJECT } from "../builtins/table/entries.ts";
import type { FileDiagnostic, LoadMessages } from "../diagnostics.ts";
import { isNameOfText } from "../module-keys.ts";
import { FileContents } from "./contents.ts";
import type { NamedModule } from "./contents/load-names.ts";
import { computeDisplayPath } from "./module-paths.ts";
import { type SourceKind as LowerContextSourceKind, SourceKindTag as ContextSourceKindTag } from "../lower/context.ts";
import { FileOfRun } from "../test-runs/index.ts";
import type { Location } from "../../ast/index.ts";
import type { Loader } from "../../ast/loader.ts";
import { type Manifest, VIRTUAL_ROOT } from "../../builtin-sources/index.ts";
import { contains } from "../../bun-core/string/immutable.ts";
import { BuiltinId, type RuntimeFunction, type RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { hasFlag, runtimeFunctions } from "../../codegen/aot-builtin-table.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import { isAbsolute, toNative } from "../../paths/index.ts";
import { KNOWN_Function, KNOWN_eval, type SemaAtom } from "../../sema/atom.ts";
import { type CallId, type Expr, type ExprId, ExprKindTag, PropKeyKind, UnOp, propIdFrom } from "../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { type CodeView, filesHostPayload } from "../../sema/program/code-graph.ts";

export const enum SourceKindTag {
  Program,
  Data,
  RuntimeModule,
  RuntimeFunctions,
  TypesOnly,
}
export type SourceKind =
  | { readonly kind: SourceKindTag.Program }
  | { readonly kind: SourceKindTag.Data }
  | { readonly kind: SourceKindTag.RuntimeModule; readonly value: RuntimeModule }
  | { readonly kind: SourceKindTag.RuntimeFunctions }
  | { readonly kind: SourceKindTag.TypesOnly };

export function sourceKindLoweringKind(self: SourceKind): LowerContextSourceKind | null {
  switch (self.kind) {
    case SourceKindTag.Program:
    case SourceKindTag.Data:
      return { kind: ContextSourceKindTag.Program };
    case SourceKindTag.RuntimeModule:
      return { kind: ContextSourceKindTag.RuntimeModule };
    case SourceKindTag.RuntimeFunctions:
      return { kind: ContextSourceKindTag.RuntimeFunctions };
    case SourceKindTag.TypesOnly:
      return null;
  }
}

export function entryPointKindCmp(self: EntryPointKind, other: EntryPointKind): int {
  return orderOf(self, other);
}

export const enum EntryPointKind {
  Main,
  Additional,
  LoadedByTestRunner,
  HostLoadedModule,
  ImportedModule,
  Library,
}

export class EntryPoint implements Value {
  constructor(
    readonly file: FileId,
    readonly kind: EntryPointKind,
  ) {}
}

export class ModulePaths implements Value {
  constructor(
    readonly publicPath: Bytes,
    readonly displayPath: Bytes,
  ) {}
}

export class PluginModuleName implements Value {
  constructor(
    readonly namespace: Bytes,
    readonly path: Bytes,
  ) {}
}

export class FileWithQuery implements Value {
  constructor(
    readonly file: Bytes,
    readonly query: Bytes,
  ) {}
}

export const JSON_PARSE_ERROR_FOR_BLANK_TEXT: Bytes = bytesOf("JSON Parse error: Unexpected EOF");

export class ParsedSource {
  constructor(
    readonly kind: SourceKind,
    readonly loader: Loader,
    public pluginModule: PluginModuleName | null,
    readonly fileWithQuery: FileWithQuery | null,
    readonly webAssembly: Pinned<Buf> | null,
    public isCThatMayReachEngine: boolean,
    public hasCompiledComponents: boolean,
    public dependsOnMoreThanSource: boolean,
    public parseFailure: Pinned<Buf> | null,
    public refusedAt: [Loader, Location] | null,
    public saidWhereTypeIsWritten: LoadMessages | null,
    public isLanguageAssumed: boolean,
    readonly builtins: Inline<Pinned<ResolvedBuiltins>>,
    readonly libraryModulesNamedInTextLeftToRunTime: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly manualMocks: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly contents: Inline<Pinned<FileContents>>,
    readonly ofRun: Inline<Pinned<FileOfRun>>,
    readonly byteCount: usize,
    readonly diagnostics: Inline<Pinned<Vec<FileDiagnostic>>>,
  ) {}

  static new(kind: SourceKind, loader: Loader): ParsedSource {
    return new ParsedSource(
      kind,
      loader,
      /* pluginModule */ null,
      /* fileWithQuery */ null,
      /* webAssembly */ null,
      /* isCThatMayReachEngine */ false,
      /* hasCompiledComponents */ false,
      /* dependsOnMoreThanSource */ false,
      /* parseFailure */ null,
      /* refusedAt */ null,
      /* saidWhereTypeIsWritten */ null,
      /* isLanguageAssumed */ false,
      ResolvedBuiltins.default().moved(),
      /* libraryModulesNamedInTextLeftToRunTime */ new Vec<RuntimeModule>(),
      /* manualMocks */ new Vec<Pinned<Buf>>(),
      FileContents.default().moved(),
      FileOfRun.default().moved(),
      /* byteCount */ 0,
      /* diagnostics */ new Vec<FileDiagnostic>(),
    );
  }

  namedModules(): Lasting<NamedModule[]> {
    "use inline";
    return this.contents.names.allModules();
  }
}

export function parsedSource(files: Files, file: FileId): ParsedSource | null {
  const payload = filesHostPayload(files, file);
  if (payload === null) return null;
  return payload instanceof ParsedSourceAsAny ? payload.it : null;
}

/** `f.constructor(text)` evaluates too, where a file names an evaluator only to test it. */
export function mayEvaluateText(files: Files): boolean {
  const sources = (): Lasting<[FileId, ParsedSource][]> => {
    const all = files.codeGraph.compiledFiles;
    const vec: Pinned<Vec<[FileId, ParsedSource]>> = new Vec<[u32, ParsedSource]>();
    for (const item of all) {
      const f = (given: FileId): [FileId, ParsedSource] | null => {
        const source = parsedSource(files, given);
        if (source === null) return null;
        return [given, source];
      };
      const fileId = f(item);
      if (fileId === null) continue;
      vec.push(fileId);
    }
    return vec.all();
  };
  const ref: Gc<Ref<Lasting<[u32, ParsedSource][]>>> = new Ref<Lasting<[u32, ParsedSource][]>>(sources());
  let found: boolean = false;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    if (left[0][1].builtins.evaluatorComesOut()) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const ref2: Gc<Ref<Lasting<[u32, ParsedSource][]>>> = new Ref<Lasting<[u32, ParsedSource][]>>(sources());
  let holds: boolean = false;
  for (;;) {
    const left = ref2.value;
    if (left.length === 0) break;
    ref2.value = subarray(left, 1);
    if (left[0][1].builtins.mentionsEvaluator()) {
      holds = true;
      break;
    }
  }
  if (!holds) return false;
  const ref3: Gc<Ref<Lasting<[u32, ParsedSource][]>>> = new Ref<Lasting<[u32, ParsedSource][]>>(sources());
  let holds2: boolean = false;
  for (;;) {
    const left = ref3.value;
    if (left.length === 0) break;
    ref3.value = subarray(left, 1);
    const item = left[0];
    if (item[1].builtins.withMayCallUnnamedEvaluator(files.hir(item[0]))) {
      holds2 = true;
      break;
    }
  }
  return holds2;
}

function isNameOfEvaluator(name: SemaAtom): boolean {
  "use inline";
  if (name === KNOWN_eval || name === KNOWN_Function) return true;
  return false;
}

function writesEvaluator(hir: Pinned<FileInInArena>, source: ParsedSource): boolean {
  const isGlobalObject = (expression: ExprId): boolean => {
    const found = source.builtins.ofExpr(fileInSkipTypeAssertions(hir, expression));
    if (found !== null && found.kind === ResolvedKind.Builtin) {
      const path = found.value;
      if (hasFlag(path.id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return true;
    }
    return false;
  };
  const isKeyOfEvaluator = (key: ExprId): boolean => {
    const key2 = fileInSkipTypeAssertions(hir, key);
    const kind = hir.exprs[key2].kind;
    if (kind.kind === ExprKindTag.String) {
      const name = kind.value;
      if (isNameOfEvaluator(name)) return true;
    }
    return false;
  };
  const hasKeyOfEvaluator = (object: ExprId): boolean => {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let found: boolean = false;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const key = hir.props[property].key;
      if (key.kind === PropKeyKind.Name && isNameOfEvaluator(key.value)) {
        found = true;
        break;
      }
    }
    return found;
  };
  const isWrite = (call: CallId): boolean => {
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let operands = subarray(all, from, to);
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    if (!(left.length > 0 && isGlobalObject(left[0]))) return false;
    const builtinOfExpression = source.builtins.builtinOfExpression(callee);
    if (builtinOfExpression !== null && builtinOfExpression === BuiltinId.ReflectSet) {
      const left = operands;
      if (left.length > 0) operands = subarray(left, 1);
      return left.length > 0 && isKeyOfEvaluator(left[0]);
    }
    if (builtinOfExpression !== null && builtinOfExpression === BuiltinId.ObjectAssign) {
      let found: boolean = false;
      for (;;) {
        const left = operands;
        if (left.length === 0) break;
        operands = subarray(left, 1);
        if (hasKeyOfEvaluator(left[0])) {
          found = true;
          break;
        }
      }
      return found;
    }
    return false;
  };
  return hir.exprs.some(x => {
    const f = (expression: Expr): boolean => {
      const kind = expression.kind;
      let target: ExprId;
      switch (kind.kind) {
        case ExprKindTag.Assign:
          target = kind.target;
          break;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Delete) {
            target = kind.operand;
            break;
          }
          return false;
        case ExprKindTag.Call: {
          const call = kind.value;
          return isWrite(call);
        }
        default:
          return false;
      }
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, target)].kind;
      switch (kind2.kind) {
        case ExprKindTag.Ident: {
          const name = kind2.value;
          return isNameOfEvaluator(name);
        }
        case ExprKindTag.Dot: {
          const obj = kind2.obj;
          return isNameOfEvaluator(kind2.name) && isGlobalObject(obj);
        }
        case ExprKindTag.Index: {
          const obj = kind2.obj;
          return isKeyOfEvaluator(kind2.index) && isGlobalObject(obj);
        }
        default:
          return false;
      }
    };
    return f(x);
  });
}

export function mayReplaceEvaluators(files: Files, canLoadCodeAtRunTime: boolean): boolean {
  const compiled = (): Lasting<FileId[]> => {
    return files.codeGraph.compiledFiles;
  };
  const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(compiled());
  let found: boolean = false;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    const list = files.hir(left[0]).replacedEvaluations;
    if ((list !== null ? list.all() : []).length !== 0) {
      found = true;
      break;
    }
  }
  if (!found) return false;
  if (canLoadCodeAtRunTime || mayEvaluateText(files)) return true;
  const ref2: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(compiled());
  let holds: boolean = false;
  for (;;) {
    const left = ref2.value;
    if (left.length === 0) break;
    ref2.value = subarray(left, 1);
    const file = left[0];
    const source = parsedSource(files, file);
    if (source !== null && writesEvaluator(files.hir(file), source)) {
      holds = true;
      break;
    }
  }
  return holds;
}

export function parsedSourceIn(files: CodeView, file: FileId): ParsedSource | null {
  "use inline";
  const hostPayload = files.hostPayload(file);
  if (hostPayload === null) return null;
  return hostPayload instanceof ParsedSourceAsAny ? hostPayload.it : null;
}

export function parsedSourceMut(payload: Ref<DynAny | null>): ParsedSource {
  "use inline";
  const payload2 = payload.value!;
  const source = payload2 instanceof ParsedSourceAsAny ? payload2.it : null;
  return source!;
}

export function findRuntimeFunction(manifest: Pinned<Manifest>, path: Bytes, exportName: Bytes): RuntimeFunction | null {
  "use inline";
  return manifest.builtinFunctionId(path, exportName) ?? findCompilerFunction(path, exportName);
}

function findCompilerFunction(path: Bytes, exportName: Bytes): RuntimeFunction | null {
  const archiveName = stripPrefixBytes(path, VIRTUAL_ROOT);
  if (archiveName === null) return null;
  const file = stripSuffix(archiveName, ".ts");
  if (file === null) return null;
  const found = runtimeFunctions().find(item => isText(file, item.file) && isText(exportName, item.exportName)) ?? null;
  if (found === null) return null;
  return found.function_;
}

export class SourceEntry implements Value {
  readonly displayPathAt: Inline<Lasting<(Bytes | null)[]>, 1>;

  get displayPath(): Bytes | null {
    return this.displayPathAt[0];
  }

  set displayPath(x: Bytes | null) {
    this.displayPathAt[0] = x;
  }

  constructor(
    readonly kind: SourceKind,
    readonly loader: Loader,
    readonly byteCount: u64,
    readonly isSecondForm: boolean,
    public publicPath: Bytes,
    displayPath: Bytes | null,
    readonly diagnosticPath: Bytes,
  ) {
    this.displayPathAt = [displayPath];
  }
}

export class Sources implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Pinned<SourceEntry>>>>,
    readonly projectRoot: Bytes,
    readonly rootOfExecutable: Bytes | null,
    readonly levelsAboveRoot: usize,
    readonly entryPoints: Inline<Pinned<Vec<EntryPoint>>>,
    readonly runtimeModuleFiles: Inline<Pinned<Vec<[RuntimeModule, FileId]>>>,
    readonly entryPointsFoundByComputedNames: Inline<Pinned<Vec<FileId>>>,
    /** `--obfuscate`: the program sees the paths that its files have in the executable, and no path of the machine that built it. */
    readonly hidesSourcePaths: boolean,
    readonly holdsSourcePaths: Lasting<boolean[]>,
  ) {}

  moved(): Sources {
    return new Sources(
      this.entries.moved(),
      this.projectRoot,
      this.rootOfExecutable,
      this.levelsAboveRoot,
      this.entryPoints.moved(),
      this.runtimeModuleFiles.moved(),
      this.entryPointsFoundByComputedNames.moved(),
      this.hidesSourcePaths,
      this.holdsSourcePaths,
    );
  }

  kind(this: Pinned<Sources>, file: FileId): SourceKind {
    return this.entries.room[file].kind;
  }

  isData(this: Pinned<Sources>, file: FileId): boolean {
    return this.kind(file).kind === SourceKindTag.Data;
  }

  loader(this: Pinned<Sources>, file: FileId): Loader {
    return this.entries.room[file].loader;
  }

  byteCount(this: Pinned<Sources>, file: FileId): u64 {
    return this.entries.room[file].byteCount;
  }

  modulePaths(this: Pinned<Sources>, file: FileId): ModulePaths {
    const entry = this.entries.room[file];
    const compute = (): Bytes => computeDisplayPath(this.projectRoot, entry.diagnosticPath);
    makeOnce(entry.displayPathAt, 0, () => compute());
    catchUp();
    return new ModulePaths(entry.publicPath, entry.displayPathAt[0]!);
  }

  publicPath(this: Pinned<Sources>, file: FileId): Bytes {
    return this.entries.room[file].publicPath;
  }

  /** In an executable this is relative to the folder of the build and never an absolute path of the build machine. */
  pathInStackTraces(this: Pinned<Sources>, file: FileId): Cow<Bytes, Pinned<Buf>> {
    const modulePaths = this.modulePaths(file);
    const publicPath = modulePaths.publicPath;
    const displayPath = modulePaths.displayPath;
    const pathOnDisk = this.diagnosticPath(file);
    const rootOfExecutable = this.getRootOfExecutable();
    if (rootOfExecutable === null && isAbsolute(pathOnDisk)) {
      const native = toNative(pathOnDisk);
      const buf: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
      return { kind: CowKind.Owned, value: buf };
    }
    if (rootOfExecutable !== null && isAbsolute(displayPath)) {
      // Windows: on another drive.
      return { kind: CowKind.Borrowed, value: publicPath };
    }
    return { kind: CowKind.Borrowed, value: displayPath };
  }

  getRootOfExecutable(this: Pinned<Sources>): Bytes | null {
    return this.rootOfExecutable;
  }

  diagnosticPath(this: Pinned<Sources>, file: FileId): Bytes {
    return this.entries.room[file].diagnosticPath;
  }

  isInCoverageReport(this: Pinned<Sources>, file: FileId): boolean {
    const path = this.diagnosticPath(file);
    return (
      this.kind(file).kind === SourceKindTag.Program &&
      !contains(path, letters("/node_modules/")) &&
      !contains(path, letters("\\node_modules\\"))
    );
  }

  findSourcePath(this: Pinned<Sources>, file: FileId): Pinned<Buf> | null {
    const entry = this.entries.room[file];
    if (this.hidesSourcePaths || isNameOfText(entry.diagnosticPath)) return null;
    const native = toNative(entry.diagnosticPath);
    const path: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
    return !isSame(path.bytes(), entry.publicPath) ? path : null;
  }

  hasSourcePath(this: Pinned<Sources>, file: FileId): boolean {
    return this.findSourcePath(file) !== null;
  }

  sourcePath(this: Pinned<Sources>, file: FileId): Pinned<Buf> | null {
    "use inline";
    const path = this.findSourcePath(file);
    if (path === null) return null;
    this.holdsSourcePaths[0] = true;
    return path;
  }

  noteSourcePathsAtRunTime(this: Pinned<Sources>): void {
    "use inline";
    const to = this.holdsSourcePaths;
    const given = !this.hidesSourcePaths;
    to[0] = given;
  }

  getHoldsSourcePaths(this: Pinned<Sources>): boolean {
    return this.holdsSourcePaths[0];
  }

  getEntryPoints(this: Pinned<Sources>): Lasting<EntryPoint[]> {
    return this.entryPoints.all();
  }

  isEntryPointFoundByComputedName(this: Pinned<Sources>, file: FileId): boolean {
    return this.entryPointsFoundByComputedNames.all().includes(file);
  }

  getRuntimeModuleFiles(this: Pinned<Sources>): Lasting<[RuntimeModule, FileId][]> {
    return this.runtimeModuleFiles.all();
  }
}
