"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { LoadInput } from "../../ahead.ts";
import { ParsedSourceAsAny } from "../behind.ts";
import type { BuiltinNames } from "../builtins/names.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import type { ReachWhileLoading } from "../compile/runtime-reach/while-loading.ts";
import type { LoadMessages } from "../diagnostics.ts";
import { loaderByName } from "../module-keys.ts";
import { BuiltinUseInput, finishRuntimeFile } from "./builtin-uses.ts";
import { logStepsOfLoad } from "./host.ts";
import { isHostPath } from "./index.ts";
import { RuntimeFileKindTag, type RuntimeModules, RuntimeResolutionKind } from "./runtime-modules.ts";
import { ParsedSource, type SourceKind, SourceKindTag, parsedSourceMut } from "./sources.ts";
import type { Manifest } from "../../builtin-sources/index.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import { type Cow, cowDefault_739 } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Interner } from "../../sema/atom.ts";
import { type Disk, toNative } from "../../sema/driver/host.ts";
import type { Json } from "../../sema/json.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { CompileParseOptions, parseForCompile } from "../../sema/parser/summarize/compile.ts";
import { ModuleDetection, type ParseOptions, type ScriptKind, helpersNow, isSingleThreaded, origin } from "../../sema/resolve.ts";
import { CodeImportKind, type CodeRequest, ExternalKind } from "../../sema/resolve/code.ts";
import {
  type CodeParseRequest,
  type FinishedFile,
  type HostResolution,
  HostResolutionKind,
  ParsedCode,
  type ParsedFile,
} from "../../sema/resolve/code-host.ts";
import type { GuardedBy } from "../../threading/guarded.ts";

export function runtimeHostParsePackageJson(self: Pinned<RuntimeHost>, text: Bytes): Json | null {
  return self.disk.parsePackageJson(text);
}

export class RuntimeHost implements Value {
  constructor(
    readonly disk: Pinned<Disk>,
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly replacedBuiltins: Lasting<u32[]>,
    readonly unlockedBuiltins: Lasting<u32[]>,
    readonly messages: LoadMessages,
    readonly unreadable: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    readonly manifest: Pinned<Manifest>,
    readonly reach: ReachWhileLoading | null,
    readonly readsTypes: boolean,
  ) {}

  cacheExtendedConfig(this: Pinned<RuntimeHost>, path: Bytes, parsed: () => DynAny): void {
    this.disk.cacheExtendedConfig(path, parsed);
  }

  extendedConfig(this: Pinned<RuntimeHost>, path: Bytes): DynAny | null {
    return this.disk.extendedConfig(path);
  }

  helpersNow(this: Pinned<RuntimeHost>): usize | null {
    return helpersNow(this.disk);
  }

  ioPool(this: Pinned<RuntimeHost>): true | null {
    return this.disk.hostIoPool();
  }

  isCaseSensitive(this: Pinned<RuntimeHost>): boolean {
    return this.disk.caseSensitive;
  }

  isSingleThreaded(this: Pinned<RuntimeHost>): boolean {
    return isSingleThreaded(this.disk);
  }

  loaded(this: Pinned<RuntimeHost>): void {
    this.disk.loaded();
  }

  origin(this: Pinned<RuntimeHost>, path: Bytes): usize {
    return origin(this.disk, path);
  }

  parallel(this: Pinned<RuntimeHost>, count: usize, work: (a: usize) => void): void {
    this.disk.parallel(count, work);
  }

  parallelWhile(this: Pinned<RuntimeHost>, count: usize, work: (a: usize) => void, meanwhile: () => void): void {
    this.disk.parallelWhile(count, work, meanwhile);
  }

  parse(this: Pinned<RuntimeHost>, path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.disk.parse(path, text, atoms, options);
  }

  parseRuntimePackageJson(this: Pinned<RuntimeHost>, text: Bytes): Json | null {
    "use inline";
    return this.disk.parseRuntimePackageJson(text);
  }

  parseRuntimeTsconfig(this: Pinned<RuntimeHost>, text: Bytes): Json | null {
    "use inline";
    return this.disk.parseRuntimeTsconfig(text);
  }

  parseTopLevel(
    this: Pinned<RuntimeHost>,
    path: Bytes,
    text: Bytes,
    atoms: Pinned<Interner>,
    options: ParseOptions,
  ): Pinned<FileInInArena> | null {
    return this.disk.parseTopLevel(path, text, atoms, options);
  }

  runRegionsInline(this: Pinned<RuntimeHost>, work: () => void): void {
    this.disk.runRegionsInline(work);
  }

  scriptsOfPage(this: Pinned<RuntimeHost>, page: Bytes): Vec<Pinned<Buf>> {
    return this.disk.scriptsOfPageBytes(page);
  }

  sharedPaths(
    this: Pinned<RuntimeHost>,
    paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  ): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.disk.sharedPaths(paths);
  }

  threads(this: Pinned<RuntimeHost>): usize {
    return this.disk.threads;
  }

  withHelpers(this: Pinned<RuntimeHost>, helpers: usize, count: usize, work: (a: usize) => void): void {
    this.disk.withHelpers(helpers, count, work);
  }

  realpath(this: Pinned<RuntimeHost>, path: Bytes): Buf {
    if (isHostPath(path)) return Buf.of(path);
    return this.disk.realpath(path);
  }

  listDir(this: Pinned<RuntimeHost>, path: Bytes): Vec<Pinned<Buf>> {
    "use inline";
    const [names, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = this.entries(path);
    names.add(directories.all());
    return names.moved();
  }

  recordUnreadable(this: Pinned<RuntimeHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    {
      using made = this.unreadable.lock();
      made.unsynchronizedValue.push(Buf.of(path));
    }
    return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  resolveModule(this: Pinned<RuntimeHost>, specifier: Bytes, importer: Bytes): HostResolution {
    const runtimeModules = this.runtimeModules;
    const module = runtimeModules.resolveModule(specifier, importer);
    if (module !== null && module.kind === RuntimeResolutionKind.Module) return runtimeModules.moduleResolution(module.value);
    if (module !== null && module.kind === RuntimeResolutionKind.HostValue) {
      return { kind: HostResolutionKind.External, specifier: pinned(Buf.of(specifier)), what: ExternalKind.HostValue };
    }
    return { kind: HostResolutionKind.Unclaimed };
  }

  sourceKind(this: Pinned<RuntimeHost>, path: Bytes): SourceKind {
    const fileKind = this.runtimeModules.fileKind(path);
    if (fileKind !== null && fileKind.kind === RuntimeFileKindTag.Module) {
      const module = fileKind.value;
      return { kind: SourceKindTag.RuntimeModule, value: module };
    }
    if (fileKind !== null && fileKind.kind === RuntimeFileKindTag.Functions) return { kind: SourceKindTag.RuntimeFunctions };
    if (fileKind !== null && fileKind.kind === RuntimeFileKindTag.Declarations) return { kind: SourceKindTag.TypesOnly };
    const path2 = toNative(path);
    const message = `${asUtf8(path2)} was loaded as code`;
    this.messages.reportInternalError(Buf.ofText(message));
    return { kind: SourceKindTag.TypesOnly };
  }

  takeUnreadable(this: Pinned<RuntimeHost>): Vec<Pinned<Buf>> {
    using made = this.unreadable.lock();
    return made.unsynchronizedValue.taken().moved();
  }

  logStepsOfLoad(this: Pinned<RuntimeHost>): ((a: string) => void) | null {
    return logStepsOfLoad("library: ");
  }

  read(this: Pinned<RuntimeHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    "use inline";
    if (isHostPath(path)) return this.runtimeModules.read(path);
    return this.disk.read(path);
  }

  readSource(this: Pinned<RuntimeHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    if (!isHostPath(path)) return this.disk.readSource(path);
    return this.runtimeModules.read(path) ?? this.recordUnreadable(path);
  }

  isSeenInPart(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    "use inline";
    return isHostPath(path) && this.runtimeModules.isSeenInPart(path);
  }

  readPartSeenByEveryFile(this: Pinned<RuntimeHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    "use inline";
    return this.runtimeModules.readPartSeenByEveryFile(path) ?? this.recordUnreadable(path);
  }

  isSeenByEveryFile(this: Pinned<RuntimeHost>, path: Bytes, position: u32): boolean {
    return this.runtimeModules.isSeenByEveryFile(path, position);
  }

  isFile(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    "use inline";
    if (isHostPath(path)) return this.runtimeModules.fileKind(path) !== null;
    return this.disk.isFile(path);
  }

  isDir(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    "use inline";
    if (isHostPath(path)) return this.runtimeModules.isDirectory(path);
    return this.disk.isDir(path);
  }

  entries(this: Pinned<RuntimeHost>, path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    if (isHostPath(path)) return this.runtimeModules.entries(path) ?? [new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>()];
    return this.disk.entries(path);
  }

  scriptKind(this: Pinned<RuntimeHost>, path: Bytes): ScriptKind | null {
    return null;
  }

  extraFileExtensions(this: Pinned<RuntimeHost>): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return [];
  }

  resolveCode(this: Pinned<RuntimeHost>, request: CodeRequest): HostResolution {
    "use inline";
    if (request.kind === CodeImportKind.EntryPoint) return { kind: HostResolutionKind.Unclaimed };
    return this.resolveModule(request.specifier, request.importer);
  }

  resolveRuntimeModule(this: Pinned<RuntimeHost>, specifier: Bytes): HostResolution {
    return this.resolveModule(specifier, NOTHING);
  }

  hoistsTopLevelVariables(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    "use inline";
    const kind = this.runtimeModules.fileKind(path);
    if (kind !== null && kind.kind === RuntimeFileKindTag.Module) return true;
    return false;
  }

  isLibraryFile(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    "use inline";
    const fileKind = this.runtimeModules.fileKind(path);
    if (fileKind !== null && fileKind.kind === RuntimeFileKindTag.Functions) return true;
    return false;
  }

  isSeenOnlyByName(this: Pinned<RuntimeHost>, path: Bytes): boolean {
    return !this.readsTypes || this.runtimeModules.isSeenOnlyByName(path);
  }

  parseCode(this: Pinned<RuntimeHost>, request: Pinned<CodeParseRequest>, text: Bytes, atoms: Pinned<Interner>): Pinned<ParsedCode> {
    const path = request.path;
    const compileOptions = pinned(
      new CompileParseOptions(
        path,
        /* scriptKind */ null,
        request.options.experimentalDecorators,
        /* everyFileIsAModule */ request.options.moduleDetection === ModuleDetection.Force,
        request.readsJsdoc,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
      ),
    );
    const source = ParsedSource.new(this.sourceKind(path), loaderByName(path));
    return new ParsedCode(parseForCompile(compileOptions, text, atoms), [], new ParsedSourceAsAny(source));
  }

  finishFile(this: Pinned<RuntimeHost>, request: Pinned<FinishedFile>, payload: Ref<DynAny | null>): Vec<HostResolution> {
    const input = new BuiltinUseInput(
      this.builtinNames,
      this.platform,
      this.replacedBuiltins,
      /* runsTests */ false,
      /* holdsLanguage */ this.reach === null,
      /* isTextAsked */ this.reach !== null,
    );
    const source = parsedSourceMut(payload);
    const answers = pinned(finishRuntimeFile(input, this.runtimeModules, request, source));
    if (this.unlockedBuiltins.length !== 0) source.builtins.unlock(this.unlockedBuiltins);
    return answers.moved();
  }

  followsImportsOnRequest(this: Pinned<RuntimeHost>): boolean {
    return this.reach !== null;
  }

  chooseImportsToFollow(this: Pinned<RuntimeHost>, files: Lasting<ParsedFile[]>): Vec<[u32, Pinned<Buf>]> {
    const reach = this.reach;
    if (reach === null) return new Vec<[u32, Pinned<Buf>]>();
    const input = new LoadInput(this.runtimeModules, this.manifest, this.builtinNames, this.platform);
    const inParallel = (count: usize, work: (a: usize) => void): void => {
      this.parallel(count, work);
    };
    return reach.chooseImports(input, files, inParallel);
  }
}
