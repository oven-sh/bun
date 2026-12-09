"use on demand";
"use among threads";
import { Buf, orderOfBytes, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiAlphanumeric, isSame, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, partitionPoint, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, int, letters, subarray, u64 } from "dough";
import type { ResolvedBuiltins } from "../../builtins/resolve.ts";
import { KeyOfModuleCacheKind } from "../../builtins/resolve/module-cache.ts";
import { isPlugin } from "../../builtins/table/by-name.ts";
import { mapEach } from "../../ir/parallel.ts";
import { isRelativePath } from "./entry-points.ts";
import type { ScanInput } from "./scan.ts";
import { type ContentsScan, ToExportedNamesOfContentsScan, ToWrittenNamesOfContentsScan, isUrlWithCode } from "./worker-entries.ts";
import { isInNodeModules } from "../index.ts";
import { LoaderAliasKind, resolveExportedLoaderAlias, resolveLoaderAlias } from "../loader-aliases.ts";
import { RuntimeResolutionKind } from "../runtime-modules.ts";
import { parsedSource as sourcesParsedSource, parsedSourceIn } from "../sources.ts";
import { Target } from "../../../ast/target.ts";
import { containsChar, split } from "../../../bun-core/string/immutable.ts";
import { BuiltinId, RuntimeModule, runtimeModuleFromRegistryId, runtimeModuleRegistryId } from "../../../codegen/aot-builtin-ids.ts";
import { moduleBySpecifier } from "../../../codegen/aot-builtin-table.ts";
import { u32Cmp, u32Hash } from "../../../common/answers.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { Alias, BUN_ALIASES } from "../../../resolve-builtins/hardcoded-module.ts";
import { type Interner, KNOWN_default, OfU32, type SemaAtom, exports } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  ParentKind,
  type SymbolId,
  symbolIdSome,
} from "../../../sema/bind/index.ts";
import {
  type BindingInitializer,
  BindingInitializerKind,
  BindingTag,
  CommonJsVariable,
  equalsBinding,
} from "../../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../../sema/file-analysis.ts";
import { ConstantKind, FoldedValueKind, MadeByCall, getValueOfConstant, getValueOfFoldedValue } from "../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  type FnId,
  FnKind,
  type ImportId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  StmtKindTag,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  memberIdFrom,
  propIdFrom,
  propKeyName,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimeFunctionKind } from "../../../sema/hir/runtime-syntax.ts";
import {
  type ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  importSiteKindCall,
} from "../../../sema/import-sites.ts";
import { endsInCallThatReadsFrameOfCaller, isNameReadByTranspiler, isNameWrittenOut } from "../../../sema/import-sites/call-sites.ts";
import { givesFirstArgumentToOwnRequire } from "../../../sema/import-sites/made-requires.ts";
import { ExportedNames, findNamesExportedFor, findParameterNamed, findValuesOfParameter } from "../../../sema/import-sites/parameters.ts";
import { findWrittenArms } from "../../../sema/import-sites/written-arms.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import type { FileId, Files } from "../../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, type CodeView, filesAnalysis, filesCompiled } from "../../../sema/program/code-graph.ts";
import {
  CodeFailure,
  type CodeResolution,
  CodeResolutionKind,
  ComputedResolutionKind,
  ExternalKind,
  type SiteResolution,
  SiteResolutionKind,
  equalsSiteResolution,
} from "../../../sema/resolve/code.ts";
import type { FinishedFile } from "../../../sema/resolve/code-host.ts";
import {
  sharedSortUnstable,
  sharedSortUnstable10,
  sharedSortUnstable6,
  sharedSortUnstableBy,
  sharedSortUnstableByKey,
} from "../../../sema/util.ts";

export class NamedModule implements Value {
  constructor(
    readonly argument: ExprId,
    readonly name: SemaAtom,
    readonly module: RuntimeModule,
  ) {}

  equals(namedModule: NamedModule): boolean {
    return this.argument === namedModule.argument && this.name === namedModule.name && this.module === namedModule.module;
  }
}

class LoadUnderParameter implements Value {
  constructor(
    readonly property: SemaAtom,
    readonly place: u32,
    readonly requires: boolean,
  ) {}

  equals(loadUnderParameter: LoadUnderParameter): boolean {
    return (
      this.property === loadUnderParameter.property &&
      this.place === loadUnderParameter.place &&
      this.requires === loadUnderParameter.requires
    );
  }

  eq(other: LoadUnderParameter): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.property, state);
    state.writeU32(this.place);
    state.writeU8(bitOf(this.requires));
  }
}

class TextPassedToProperty implements Value {
  constructor(
    readonly property: SemaAtom,
    readonly place: u32,
    readonly text: SemaAtom,
    readonly loadedAt: u32 | null,
  ) {}
}

export class NamedLoads implements Value {
  readonly throughImportedLoadersAt: Inline<Lasting<(LoadsThroughImportedLoaders | null)[]>, 1>;

  get throughImportedLoaders(): LoadsThroughImportedLoaders | null {
    return this.throughImportedLoadersAt[0];
  }

  set throughImportedLoaders(x: LoadsThroughImportedLoaders | null) {
    this.throughImportedLoadersAt[0] = x;
  }

  constructor(
    readonly modules: Inline<Pinned<Vec<NamedModule>>>,
    readonly passedToImports: Inline<Pinned<Vec<[SymbolId, NamedModule]>>>,
    readonly importsGivenUnknownNames: Inline<Pinned<Vec<SymbolId>>>,
    throughImportedLoaders: LoadsThroughImportedLoaders | null,
    readonly passedForParameters: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly writtenAsValues: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly writtenAsKeys: Inline<Pinned<Vec<RuntimeModule>>>,
    public loadsByUnknownName: boolean,
    public loadsByPathAlone: boolean,
    public loadsByUnknownPath: boolean,
    public mayGoToLoaderOfHost: boolean,
    readonly unknownNamesAt: Inline<Pinned<Vec<u32>>>,
    readonly soughtFromUnknownFolders: Inline<Pinned<Vec<[SemaAtom, boolean]>>>,
    readonly writtenArmsOfUnknownNames: Inline<Pinned<Vec<[SemaAtom, boolean]>>>,
    readonly followedNames: Inline<Pinned<Vec<[SemaAtom, boolean]>>>,
    readonly guessedArms: Inline<Pinned<Vec<SemaAtom>>>,
    readonly armsOfMakersCalledFirst: Inline<Pinned<Vec<SemaAtom>>>,
    readonly filesMissingAtBuildAt: Inline<Pinned<Vec<u32>>>,
    readonly dataMissingAtBuildAt: Inline<Pinned<Vec<u32>>>,
    readonly underParameters: Inline<Pinned<Vec<LoadUnderParameter>>>,
    readonly textsPassedToProperties: Inline<Pinned<Vec<TextPassedToProperty>>>,
    public wholeExportsAt: u32 | null,
  ) {
    this.throughImportedLoadersAt = [throughImportedLoaders];
  }

  moved(): NamedLoads {
    return new NamedLoads(
      this.modules.moved(),
      this.passedToImports.moved(),
      this.importsGivenUnknownNames.moved(),
      this.throughImportedLoaders,
      this.passedForParameters.moved(),
      this.writtenAsValues.moved(),
      this.writtenAsKeys.moved(),
      this.loadsByUnknownName,
      this.loadsByPathAlone,
      this.loadsByUnknownPath,
      this.mayGoToLoaderOfHost,
      this.unknownNamesAt.moved(),
      this.soughtFromUnknownFolders.moved(),
      this.writtenArmsOfUnknownNames.moved(),
      this.followedNames.moved(),
      this.guessedArms.moved(),
      this.armsOfMakersCalledFirst.moved(),
      this.filesMissingAtBuildAt.moved(),
      this.dataMissingAtBuildAt.moved(),
      this.underParameters.moved(),
      this.textsPassedToProperties.moved(),
      this.wholeExportsAt,
    );
  }

  become(this: Pinned<NamedLoads>, other: NamedLoads): void {
    this.modules.become(other.modules);
    this.passedToImports.become(other.passedToImports);
    this.importsGivenUnknownNames.become(other.importsGivenUnknownNames);
    this.throughImportedLoaders = other.throughImportedLoaders;
    this.passedForParameters.become(other.passedForParameters);
    this.writtenAsValues.become(other.writtenAsValues);
    this.writtenAsKeys.become(other.writtenAsKeys);
    this.loadsByUnknownName = other.loadsByUnknownName;
    this.loadsByPathAlone = other.loadsByPathAlone;
    this.loadsByUnknownPath = other.loadsByUnknownPath;
    this.mayGoToLoaderOfHost = other.mayGoToLoaderOfHost;
    this.unknownNamesAt.become(other.unknownNamesAt);
    this.soughtFromUnknownFolders.become(other.soughtFromUnknownFolders);
    this.writtenArmsOfUnknownNames.become(other.writtenArmsOfUnknownNames);
    this.followedNames.become(other.followedNames);
    this.guessedArms.become(other.guessedArms);
    this.armsOfMakersCalledFirst.become(other.armsOfMakersCalledFirst);
    this.filesMissingAtBuildAt.become(other.filesMissingAtBuildAt);
    this.dataMissingAtBuildAt.become(other.dataMissingAtBuildAt);
    this.underParameters.become(other.underParameters);
    this.textsPassedToProperties.become(other.textsPassedToProperties);
    this.wholeExportsAt = other.wholeExportsAt;
  }

  static default(): Pinned<NamedLoads> {
    return new NamedLoads(
      /* modules */ new Vec<NamedModule>(),
      /* passedToImports */ new Vec<[u32, NamedModule]>(),
      /* importsGivenUnknownNames */ new Vec<u32>(),
      /* throughImportedLoaders */ null,
      /* passedForParameters */ new Vec<RuntimeModule>(),
      /* writtenAsValues */ new Vec<RuntimeModule>(),
      /* writtenAsKeys */ new Vec<RuntimeModule>(),
      /* loadsByUnknownName */ false,
      /* loadsByPathAlone */ false,
      /* loadsByUnknownPath */ false,
      /* mayGoToLoaderOfHost */ false,
      /* unknownNamesAt */ new Vec<u32>(),
      /* soughtFromUnknownFolders */ new Vec<[u32, boolean]>(),
      /* writtenArmsOfUnknownNames */ new Vec<[u32, boolean]>(),
      /* followedNames */ new Vec<[u32, boolean]>(),
      /* guessedArms */ new Vec<u32>(),
      /* armsOfMakersCalledFirst */ new Vec<u32>(),
      /* filesMissingAtBuildAt */ new Vec<u32>(),
      /* dataMissingAtBuildAt */ new Vec<u32>(),
      /* underParameters */ new Vec<LoadUnderParameter>(),
      /* textsPassedToProperties */ new Vec<TextPassedToProperty>(),
      /* wholeExportsAt */ null,
    );
  }

  allModules(this: Pinned<NamedLoads>): Lasting<NamedModule[]> {
    "use inline";
    const isSet = this.throughImportedLoadersAt[0] !== null;
    catchUp();
    if (isSet) return this.throughImportedLoadersAt[0]!.modules.all();
    return this.modules.all();
  }
}

class LoadsThroughImportedLoaders implements Value {
  constructor(
    readonly modules: Pinned<Vec<NamedModule>>,
    readonly givesUnknownName: boolean,
  ) {}
}

export function namesPlugin(files: CodeView): boolean {
  return files.compiledFiles().some(x => {
    const parsedSource = parsedSourceIn(files, x);
    return parsedSource !== null && parsedSource.builtins.namesPlugin;
  });
}

export function mentionsPlugin(files: CodeView): boolean {
  const found = files.compiledFiles().some(item => {
    const source = parsedSourceIn(files, item);
    return source !== null && source.builtins.mentioned.some(x => isPlugin(x));
  });
  return found;
}

export const enum PathAlone {
  ByItsStart,
  ByTestOfWholePath,
}

const NAMES_OF_TEST_RUNNERS: [Bytes, Bytes] = [letters("@jest/globals"), letters("vitest")];

function mayLibraryModuleBeginWith(start: Bytes): boolean {
  let found: boolean = false;
  outer: {
    for (const part of BUN_ALIASES) {
      for (const item of part) {
        if (startsWith(item[0], start)) {
          found = true;
          break outer;
        }
      }
    }
    for (const item of [NAMES_OF_TEST_RUNNERS[0], NAMES_OF_TEST_RUNNERS[1]] as const) {
      if (startsWith(item, start)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

export function findWhyResolverTakesNameForPath(analysis: Pinned<FileAnalysis>, atoms: Pinned<Interner>, name: ExprId): PathAlone | null {
  const decisions = analysis.decisions;
  const madeByCall = decisions.findWhatCallMade(name);
  const specifier = decisions.specifier(name);
  if (madeByCall !== null && madeByCall === MadeByCall.WholePath) return PathAlone.ByTestOfWholePath;
  if (madeByCall !== null && madeByCall === MadeByCall.Part) return null;
  if (madeByCall === null && decisions.isPathFromOwnDirectory(name)) return PathAlone.ByItsStart;
  if (madeByCall === null && specifier.kind === ImportSpecifierKind.Pattern) {
    const start = atoms.bytes(specifier.prefix);
    const mayBeName = start.length === 0 || startsWithText(start, "#") || mayLibraryModuleBeginWith(start);
    return !mayBeName ? PathAlone.ByItsStart : null;
  }
  return null;
}

function answersForNamesItself(builtins: Pinned<ResolvedBuiltins>): boolean {
  return builtins.namesPlugin || builtins.storesLoaderFunctions;
}

export function doesSomeFileAnswerForNames(files: Files): boolean {
  "use inline";
  return files.codeGraph.compiledFiles.some(x => {
    const source = sourcesParsedSource(files, x);
    return source === null || answersForNamesItself(source.builtins);
  });
}

export function isFollowedFurtherThanBundler(files: CodeView, file: FileId, site: ImportSite): boolean {
  const kind = site.kind;
  const loads =
    kind.kind === ImportSiteKindTag.ImportCall ||
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire;
  if (!loads) return false;
  const hir = files.hir(file);
  const bound = files.bound(file);
  const decisions = files.analysis(file).decisions;
  return !isNameWrittenOut(hir, site.specifierNode) || !isNameReadByTranspiler(hir, bound, decisions, site.kind);
}

export function findFilesFollowedFurtherThanBundler(files: CodeView): Vec<Pinned<Buf>> {
  const found = pinned(new Vec<Pinned<Buf>>());
  if (!namesPlugin(files)) return found.moved();
  for (const file of files.compiledFiles()) {
    const filesAnswers = files.answers(file);
    if (filesAnswers === null) continue;
    const answers = filesAnswers[0];
    const importSites = files.analysis(file).importSites;
    const count = Math.min(importSites.length, answers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = answers[i];
      if (!isFollowedFurtherThanBundler(files, file, site)) continue;
      if (answer.kind === CodeAnswerKind.File) {
        const target = answer.value;
        found.push(Buf.of(files.fileName(target)));
      }
    }
  }
  sharedSortUnstable10(found.all());
  found.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return found.moved();
}

export function modulesNamedIn(named: Lasting<NamedModule[]>, argument: ExprId): Lasting<NamedModule[]> {
  const first = partitionPoint(named, 0, named.length, it => exprIdCmp(it.argument, argument) < 0);
  const count = partitionPoint(named, first, named.length, it => it.argument === argument);
  return subarray(named, first, first + count);
}

function sortModules(modules: Pinned<Vec<RuntimeModule>>): void {
  "use inline";
  sharedSortUnstableByKey<RuntimeModule, u32>(modules.all(), module => runtimeModuleRegistryId(module), u32Cmp);
  modules.dedup((x, y) => x === y);
}

function sortNamedModules(named: Pinned<Vec<NamedModule>>, atoms: Pinned<Interner>): void {
  const key = (it: NamedModule): [ExprId, u32] => [it.argument, runtimeModuleRegistryId(it.module)];
  sharedSortUnstableBy(named.all(), (left, right) => {
    const byName = (): int => orderOfBytes(atoms.bytes(left.name), atoms.bytes(right.name));
    const leftKey = key(left);
    const rightKey = key(right);
    const x = leftKey[1];
    const rightKeyX = rightKey[1];
    const order = exprIdCmp(leftKey[0], rightKey[0]) || orderOf(x, rightKeyX);
    return order !== 0 ? order : byName();
  });
  named.dedup((x, y) => x.equals(y));
}

class UnknownNames implements Value {
  constructor(
    readonly modules: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly written: Inline<Pinned<Vec<RuntimeModule>>>,
    public loadsByUnknownName: boolean,
    public loadsByPathAlone: boolean,
    public isAnsweredOtherwise: boolean,
  ) {}

  static default(): Pinned<UnknownNames> {
    "use inline";
    return new UnknownNames(
      /* modules */ new Vec<RuntimeModule>(),
      /* written */ new Vec<RuntimeModule>(),
      /* loadsByUnknownName */ false,
      /* loadsByPathAlone */ false,
      /* isAnsweredOtherwise */ false,
    );
  }

  addFile(this: Pinned<UnknownNames>, application: Files, file: FileId): void {
    const source = sourcesParsedSource(application, file);
    this.loadsByUnknownName =
      this.loadsByUnknownName ||
      source === null ||
      source.contents.names.loadsByUnknownName ||
      source.builtins.getLoadsUnknownModules() ||
      resolveLoadsThroughImportedLoaders(application, file);
    if (source === null) return;
    const names = source.contents.names;
    this.loadsByPathAlone ||= names.loadsByPathAlone;
    this.isAnsweredOtherwise ||= answersForNamesItself(source.builtins);
    this.modules.add(source.libraryModulesNamedInTextLeftToRunTime.all());
    this.modules.add(names.passedForParameters.all());
    this.written.add(names.writtenAsValues.all());
    this.written.add(names.writtenAsKeys.all());
  }
}

export function findLibraryModulesThatUnknownNamesMayStandFor(
  application: Files,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): Vec<RuntimeModule> {
  const count = Math.trunc((application.codeGraph.compiledFiles.length + FILES_IN_CHUNK - 1) / FILES_IN_CHUNK);
  const chunks = pinned(new Vec<Lasting<u32[]>>());
  chunks.reserve(count);
  for (let i = 0; i < count; i++) {
    chunks.push(
      subarray(
        application.codeGraph.compiledFiles,
        i * FILES_IN_CHUNK,
        Math.min(i * FILES_IN_CHUNK + FILES_IN_CHUNK, application.codeGraph.compiledFiles.length),
      ),
    );
  }
  const namesOfChunks = pinned(
    mapEach(chunks, inParallel, chunk => {
      const names = UnknownNames.default();
      for (const file of chunk) names.addFile(application, file);
      return names;
    }),
  );
  const modules = pinned(new Vec<RuntimeModule>());
  const written = pinned(new Vec<RuntimeModule>());
  let loadsByUnknownName: boolean = false;
  let loadsByPathAlone: boolean = false;
  let isAnsweredOtherwise: boolean = false;
  for (const names of namesOfChunks.all()) {
    modules.add(names.modules.all());
    names.modules.length = 0;
    written.add(names.written.all());
    names.written.length = 0;
    loadsByUnknownName ||= names.loadsByUnknownName;
    loadsByPathAlone ||= names.loadsByPathAlone;
    isAnsweredOtherwise ||= names.isAnsweredOtherwise;
  }
  if (loadsByUnknownName || (loadsByPathAlone && isAnsweredOtherwise)) {
    modules.add(written.all());
    written.length = 0;
  }
  sortModules(modules);
  return modules.moved();
}

const FILES_IN_CHUNK: usize = 0x100;

export function findEntryThatRequireLooksFor(name: Bytes): [Bytes, RuntimeModule] | null {
  const alias = Alias.get(name, Target.Bun, false);
  if (alias === null) return null;
  const path = alias.path;
  const key = startsWithText(path, "node:") ? name : path;
  const module = moduleBySpecifier(path);
  if (module === null) return null;
  return !startsWithText(key, "node:") && module !== RuntimeModule.Bun ? [key, module] : null;
}

export function findLibraryModulesStoredInCache(files: Files, file: FileId): Vec<RuntimeModule> {
  const source = sourcesParsedSource(files, file);
  if (source === null) return new Vec<RuntimeModule>();
  const analysis = filesAnalysis(files, file);
  const spelled = pinned(new Vec<u32>(64));
  for (const key of source.builtins.keysTakenOutOfModuleCache) {
    if (key.kind === KeyOfModuleCacheKind.Text) {
      const text = key.value;
      spelled.push(text);
    } else {
      const key2 = key.value;
      const texts = analysis.findKeyStoredInCache(key2);
      const texts2: Lasting<ImportSpecifier[]> = texts !== null ? analysis.alternativesOf(texts) : [];
      for (const item of texts2) {
        const atom = item.kind === ImportSpecifierKind.Constant ? item.value : null;
        if (atom === null) continue;
        spelled.push(atom);
      }
    }
  }
  const all = spelled.all();
  const vec = pinned(new Vec<RuntimeModule>());
  for (const item of all) {
    const key = files.atoms.bytes(item);
    const entryThatRequireLooksFor = findEntryThatRequireLooksFor(key);
    if (!(entryThatRequireLooksFor !== null && isSame(entryThatRequireLooksFor[0], key))) continue;
    vec.push(entryThatRequireLooksFor[1]);
  }
  return vec.moved();
}

function findImportOf(files: Files, file: FileId, symbol: SymbolId): [ImportId, SemaAtom] | null {
  const hir = files.hir(file);
  const all = files.bound(file).symbol(symbol).decls;
  let found: [u32, u32] | null = null;
  for (const item of all) {
    let importId: [ImportId, SemaAtom] | null;
    if (item.kind === DeclKind.ImportSpec) {
      const specifier = item.value;
      const specifier2 = hir.importSpecs[specifier];
      importId = !specifier2.typeOnly ? [specifier2.import_, specifier2.imported] : null;
    } else if (item.kind === DeclKind.ImportDefault) {
      const import_ = item.value;
      importId = [import_, KNOWN_default];
    } else {
      importId = null;
    }
    if (importId !== null) {
      found = importId;
      break;
    }
  }
  return found;
}

function importsLoader(files: Files, file: FileId, symbol: SymbolId): boolean {
  const followed = pinned(new Vec<[u32, u32]>(64));
  for (;;) {
    if (!!followed.all().some(other => other[0] === file && other[1] === symbol)) break;
    followed.push([file, symbol]);
    const importOf = findImportOf(files, file, symbol);
    if (importOf === null) return false;
    const [import_, exportName] = importOf;
    const kind: ImportSiteKind = { kind: ImportSiteKindTag.Import, value: import_ };
    const site = filesAnalysis(files, file).importSiteIndex(kind);
    let answer: CodeAnswer | null;
    if (site !== null) {
      const f = (site: usize): CodeAnswer | null => {
        const compiledModule = filesCompiled(files, file);
        if (compiledModule === null) return null;
        return site < compiledModule.codeAnswers.length ? compiledModule.codeAnswers[site] : null;
      };
      answer = f(site);
    } else {
      answer = null;
    }
    if (!(answer !== null && answer.kind === CodeAnswerKind.File)) return false;
    const exporter = answer.value;
    if (filesCompiled(files, exporter) === null) return false;
    const decisions = filesAnalysis(files, exporter).decisions;
    const hir = files.hir(exporter);
    const bound = files.bound(exporter);
    const exportedLoaderAlias = resolveExportedLoaderAlias(hir, bound, decisions, exportName);
    if (exportedLoaderAlias !== null && exportedLoaderAlias.kind === LoaderAliasKind.Local) return true;
    if (exportedLoaderAlias !== null && exportedLoaderAlias.kind === LoaderAliasKind.Import) {
      const next = exportedLoaderAlias.value;
      file = exporter;
      symbol = next;
    } else {
      return false;
    }
  }
  return false;
}

export function resolveLoadsThroughImportedLoaders(files: Files, file: FileId): boolean {
  const source = sourcesParsedSource(files, file);
  if (source === null) return false;
  const names = source.contents.names;
  if (names.passedToImports.length === 0 && names.importsGivenUnknownNames.length === 0) return false;
  if (names.throughImportedLoadersAt[0] === null) {
    const turn = beginOnce(addressOfElement(names.throughImportedLoadersAt, 0));
    try {
      if (names.throughImportedLoadersAt[0] === null) {
        names.throughImportedLoadersAt[0] = null;
        const loaders = pinned(HashMap.default2<SymbolId, boolean, typeof OfSymbolId>(OfSymbolId));
        const isLoader = (callee: SymbolId): boolean => {
          return loaders.getOrInsertWith(callee, () => importsLoader(files, file, callee));
        };
        const modules = pinned(names.modules.clone());
        const all = names.passedToImports.all();
        for (const [callee, module] of all) if (isLoader(callee)) modules.push(module);
        sortNamedModules(modules, files.atoms);
        const namesAll = names.importsGivenUnknownNames.all();
        names.throughImportedLoadersAt[0] = new LoadsThroughImportedLoaders(
          modules,
          namesAll.some(x => isLoader(x)),
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return names.throughImportedLoadersAt[0]!.givesUnknownName;
}

const enum LoadArgument {
  ModuleOrPath,
  LibraryModule,
}

function loadArgumentOf(kind: ImportSiteKind): LoadArgument | null {
  switch (kind.kind) {
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.ImportMetaRequire:
    case ImportSiteKindTag.ImportByTestRunner:
    case ImportSiteKindTag.RequireByTestRunner:
      return LoadArgument.ModuleOrPath;
    case ImportSiteKindTag.GetBuiltinModule:
      return LoadArgument.LibraryModule;
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
    case ImportSiteKindTag.MockModule:
      return null;
  }
}

function findModule(input: Pinned<ScanInput>, atoms: Pinned<Interner>, name: SemaAtom): RuntimeModule | null {
  const module = input.runtimeModules.resolveModule(atoms.bytes(name), NOTHING);
  if (module !== null && module.kind === RuntimeResolutionKind.Module) {
    const module2 = module.value;
    return runtimeModuleFromRegistryId(module2);
  }
  return null;
}

function isOneWord(text: Bytes): boolean {
  return text.every(x => isAsciiAlphanumeric(x));
}

function findModuleSpelledAsKey(input: Pinned<ScanInput>, atoms: Pinned<Interner>, key: PropKey): RuntimeModule | null {
  "use inline";
  if (key.kind === PropKeyKind.Name) {
    const name = key.value;
    if (!isOneWord(atoms.bytes(name))) return findModule(input, atoms, name);
  }
  return null;
}

export function findModulesSpelledAsKeysInData(request: Pinned<FinishedFile>, input: Pinned<ScanInput>): Vec<RuntimeModule> {
  const all = request.hir.props;
  const modules = pinned(new Vec<RuntimeModule>());
  for (const item of all) {
    const moduleSpelledAsKey = findModuleSpelledAsKey(input, request.atoms, item.key);
    if (moduleSpelledAsKey === null) continue;
    modules.push(moduleSpelledAsKey);
  }
  sortModules(modules);
  return modules.moved();
}

export function findModulesSpelledInData(request: Pinned<FinishedFile>, input: Pinned<ScanInput>): Vec<RuntimeModule> {
  const all = request.hir.exprs;
  const count = all.length;
  const modules = pinned(new Vec<RuntimeModule>());
  for (let expression = 0; expression < count; expression++) {
    const node = all[expression];
    const kind = node.kind;
    const runtimeModule =
      kind.kind === ExprKindTag.String && isWrittenAsValue(request, expression) ? findModule(input, request.atoms, kind.value) : null;
    if (runtimeModule === null) continue;
    modules.push(runtimeModule);
  }
  sortModules(modules);
  return modules.moved();
}

function isPathThatProgramMayWrite(importer: Bytes, specifier: Bytes): boolean {
  "use inline";
  return (
    (startsWithText(specifier, "./") || startsWithText(specifier, "../") || startsWithText(specifier, "/")) && !isInNodeModules(importer)
  );
}

function mayFindFileLater(input: Pinned<ScanInput>, site: ImportSite): boolean {
  switch (site.kind.kind) {
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.ImportMetaRequire:
      return exprIdIsSome(site.specifierNode);
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
      return input.runsTests;
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
    case ImportSiteKindTag.GetBuiltinModule:
    case ImportSiteKindTag.MockModule:
    case ImportSiteKindTag.ImportByTestRunner:
    case ImportSiteKindTag.RequireByTestRunner:
      return false;
  }
}

function namesFileMissingAtBuild(
  request: Pinned<FinishedFile>,
  input: Pinned<ScanInput>,
  site: ImportSite,
  resolution: SiteResolution,
): boolean {
  const { analysis, atoms } = request;
  if (!mayFindFileLater(input, site)) return false;
  const mayBeWritten = (specifier: ImportSpecifier): boolean => {
    if (specifier.kind === ImportSpecifierKind.Constant) {
      const text = specifier.value;
      if (isPathThatProgramMayWrite(request.path, atoms.bytes(text)) && !input.isData(atoms.bytes(text))) return true;
    }
    return false;
  };
  switch (resolution.kind) {
    case SiteResolutionKind.Constant:
      if (resolution.value.kind === CodeResolutionKind.External && resolution.value.what === ExternalKind.UncompiledCode) {
        const specifier = resolution.value.specifier;
        return isAbsolute(specifier) && !containsChar(specifier, ch("?")) && !input.isData(specifier) && !input.isFile(specifier);
      }
      if (resolution.value.kind === CodeResolutionKind.NotFound && resolution.value.value === CodeFailure.ModuleNotFound)
        return mayBeWritten(site.specifier);
      return false;
    case SiteResolutionKind.Computed:
      if (resolution.value.kind === ComputedResolutionKind.Candidates) {
        const spellings = resolution.value.spellings;
        const isSpelled = (specifier: ImportSpecifier): boolean => {
          if (specifier.kind === ImportSpecifierKind.Constant) {
            const text = specifier.value;
            if (!(searchBy(spellings, it => orderOfBytes(it.text, atoms.bytes(text))) instanceof ThrownUsize)) return true;
          }
          return false;
        };
        return analysis.alternativesOf(site.specifier).some(x => mayBeWritten(x) && !isSpelled(x));
      }
      return false;
  }
}

function namesDataMissingAtBuild(
  request: Pinned<FinishedFile>,
  input: Pinned<ScanInput>,
  site: ImportSite,
  resolution: SiteResolution,
): boolean {
  const atoms = request.atoms;
  const notFound: CodeResolution = { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound };
  if (!(equalsSiteResolution(resolution, { kind: SiteResolutionKind.Constant, value: notFound }) && mayFindFileLater(input, site)))
    return false;
  const specifier = site.specifier;
  return (
    specifier.kind === ImportSpecifierKind.Constant &&
    isPathThatProgramMayWrite(request.path, atoms.bytes(specifier.value)) &&
    input.isData(atoms.bytes(specifier.value))
  );
}

function constantText(request: Pinned<FinishedFile>, expression: ExprId): SemaAtom | null {
  const constant = request.analysis.decisions.constant(request.hir, expression);
  if (
    (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
    (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
  ) {
    const text = getValueOfConstant(getValueOfFoldedValue(constant));
    return text;
  }
  return null;
}

function isLeftOperandOfSum(request: Pinned<FinishedFile>, expression: ExprId): boolean {
  const parentOfExpr = request.bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const above = parentOfExpr.value;
  const kind = request.hir.exprs[above].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add && kind.left === expression) return true;
  return false;
}

export function isPartOfLongerText(request: Pinned<FinishedFile>, expression: ExprId): boolean {
  const parentOfExpr = request.bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const above = parentOfExpr.value;
  const kind = request.hir.exprs[above].kind;
  if ((kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) || kind.kind === ExprKindTag.Template) return true;
  return false;
}

export function isMadeOfTexts(request: Pinned<FinishedFile>, expression: ExprId): boolean {
  const kind = request.hir.exprs[expression].kind;
  if (kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Template) return true;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) return constantText(request, expression) !== null;
  return false;
}

function findWholeText(request: Pinned<FinishedFile>, part: ExprId, text: SemaAtom): [ExprId, SemaAtom] {
  const { hir, bound } = request;
  let whole: [ExprId, SemaAtom] = [part, text];
  let reached: ExprId = part;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(reached);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const above = parentOfExpr.value;
    const kind = hir.exprs[above].kind;
    let lastMadeOfTexts: ExprId | null;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      if (isMadeOfTexts(request, right)) lastMadeOfTexts = right;
      else lastMadeOfTexts = left;
    } else if (kind.kind === ExprKindTag.Template) {
      const range = kind.exprs.range();
      const all = hir.ids;
      const [from, to] = range;
      let found: u32 | null = null;
      for (let i = to - 1; i >= from; i--) {
        const expression = exprIdFrom(all[i]);
        if (isMadeOfTexts(request, expression)) {
          found = expression;
          break;
        }
      }
      lastMadeOfTexts = found;
    } else {
      break;
    }
    if (lastMadeOfTexts !== reached) break;
    const text = constantText(request, above);
    if (text !== null) {
      whole = [above, text];
    } else if (text !== null || hir.exprs[above].kind.kind !== ExprKindTag.Binary || !isLeftOperandOfSum(request, above)) break;
    reached = above;
  }
  return whole;
}

function isFullyKnownLoadArgument(analysis: Pinned<FileAnalysis>, call: ExprId, argument: ExprId): boolean {
  const index = analysis.importSiteOfCall(call);
  if (index === null) return false;
  const site = analysis.importSites[index];
  const isConstant = (it: ImportSpecifier): boolean => {
    if (it.kind === ImportSpecifierKind.Constant) return true;
    return false;
  };
  return (
    site.specifierNode === argument &&
    !site.isHostValue &&
    loadArgumentOf(site.kind) !== null &&
    analysis.alternativesOf(site.specifier).every(x => isConstant(x))
  );
}

function isWrittenAsKey(request: Pinned<FinishedFile>, expression: ExprId): boolean {
  const parentOfExpr = request.bound.parentOfExpr(expression);
  if (parentOfExpr.kind === ParentKind.PropKey || parentOfExpr.kind === ParentKind.MemberKey || parentOfExpr.kind === ParentKind.MethodKey)
    return true;
  if (parentOfExpr.kind === ParentKind.Expr) {
    const above = parentOfExpr.value;
    const kind = request.hir.exprs[above].kind;
    if (kind.kind === ExprKindTag.Index && kind.index === expression) return true;
    return false;
  }
  return false;
}

export function isWrittenAsValue(request: Pinned<FinishedFile>, expression: ExprId): boolean {
  const { hir, bound } = request;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(expression);
    let above: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        above = parentOfExpr.value;
        break;
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        const kind = hir.stmts[statement].kind;
        if (
          kind.kind === StmtKindTag.Return ||
          kind.kind === StmtKindTag.Throw ||
          kind.kind === StmtKindTag.ExportDefault ||
          kind.kind === StmtKindTag.ExportAssign
        )
          return true;
        return false;
      }
      case ParentKind.VarInit:
      case ParentKind.ParamDefault:
      case ParentKind.PatPropDefault:
      case ParentKind.PatElemDefault:
      case ParentKind.Prop:
      case ParentKind.MemberInit:
      case ParentKind.FnBody:
      case ParentKind.EnumInit:
        return true;
      case ParentKind.None:
      case ParentKind.File:
      case ParentKind.PropKey:
      case ParentKind.PatKey:
      case ParentKind.MemberKey:
      case ParentKind.MethodKey:
      case ParentKind.Case:
      case ParentKind.ClassExtends:
      case ParentKind.ClassDecorator:
      case ParentKind.MemberDecorator:
      case ParentKind.ParamDecorator:
      case ParentKind.Module:
        return false;
    }
    const kind = hir.exprs[above].kind;
    switch (kind.kind) {
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
      case ExprKindTag.NonNull:
        expression = above;
        continue;
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.Comma:
            if (kind.left === expression) return false;
            expression = above;
            continue;
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish:
            expression = above;
            continue;
          case BinOp.Add:
            if (constantText(request, above) === null) return true;
            break;
        }
        return false;
      case ExprKindTag.Cond:
        if (kind.test === expression) return false;
        expression = above;
        continue;
      case ExprKindTag.Unary:
        return false;
      case ExprKindTag.Template:
        if (constantText(request, above) === null) return true;
        return false;
      case ExprKindTag.Index:
        if (kind.index === expression) return false;
        break;
      case ExprKindTag.Dot:
        if (kind.obj !== expression) return false;
        break;
      case ExprKindTag.Call:
      case ExprKindTag.ImportCall:
        if (isFullyKnownLoadArgument(request.analysis, above, expression)) return false;
        break;
    }
    return true;
  }
}

function pushPropertiesThatHold(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  value: ExprId,
  properties: Pinned<Vec<SemaAtom>>,
): void {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    let name: u32 | null;
    let above: u32 | null;
    switch (parentOfExpr.kind) {
      case ParentKind.Prop: {
        const property = parentOfExpr.value;
        if (hir.props[property].kind !== PropKind.Spread) {
          name = propKeyName(hir.props[property].key);
          above = null;
          break;
        }
        return;
      }
      case ParentKind.MemberInit: {
        const member = parentOfExpr.value;
        name = propKeyName(hir.members[member].key);
        above = null;
        break;
      }
      case ParentKind.Expr: {
        const parentOfExprAbove = parentOfExpr.value;
        const kind = hir.exprs[parentOfExprAbove].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.value === value) {
          const target = kind.target;
          const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, target)].kind;
          const name2 = kind2.kind === ExprKindTag.Dot ? kind2.name : null;
          name = name2;
          above = parentOfExprAbove;
        } else {
          return;
        }
        break;
      }
      default:
        return;
    }
    if (name !== null && !properties.all().includes(name)) properties.push(name);
    if (above === null) return;
    value = above;
  }
}

function findParameterThatNamesLoad(request: Pinned<FinishedFile>, site: ImportSite): [FnId, u32, boolean] | null {
  const kind = site.kind;
  const requires = kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire;
  const loads = requires || site.kind.kind === ImportSiteKindTag.ImportCall;
  if (!loads || site.specifier.kind !== ImportSpecifierKind.Unknown) return null;
  const name = fileInSkipTypeAssertions(request.hir, site.specifierNode);
  const parameterNamed = findParameterNamed(request.hir, request.bound, name);
  if (parameterNamed === null) return null;
  const [function_, place] = parameterNamed;
  return [function_, place >>> 0, requires];
}

function findLoadsUnderParameter(
  request: Pinned<FinishedFile>,
  site: ImportSite,
  exportedNames: Aim<Pinned<ExportedNames> | null>,
  writtenNames: Aim<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null>,
): Vec<LoadUnderParameter> {
  const { hir, bound } = request;
  const parameterThatNamesLoad = findParameterThatNamesLoad(request, site);
  if (parameterThatNamesLoad === null) return new Vec<LoadUnderParameter>(64);
  const [function_, place, requires] = parameterThatNamesLoad;
  const findWritten = (written: SemaAtom): Pinned<Vec<ExprId>> => {
    if (aimed<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null>(writtenNames) === null) {
      aim<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null>(writtenNames, null);
      const all = pinned(HashMap.default2<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>(OfU32));
      const exprs = hir.exprs;
      const count = exprs.length;
      for (let i = 0; i < count; i++) {
        const node = exprs[i];
        const kind = node.kind;
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          const exprIds = all.getOrInsertWith(name, () => new Vec<u32>());
          exprIds.push(i);
        }
      }
      aim<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null>(writtenNames, all);
    }
    const all = aimed<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null>(writtenNames)!;
    const finish = all.lookUp(written);
    return finish !== undefined ? finish.clone() : new Vec<u32>();
  };
  if (aimed<Pinned<ExportedNames> | null>(exportedNames) === null) {
    aim<Pinned<ExportedNames> | null>(exportedNames, null);
    aim<Pinned<ExportedNames> | null>(exportedNames, ExportedNames.new(hir, bound));
  }
  const exported = aimed<Pinned<ExportedNames> | null>(exportedNames)!;
  const properties = pinned(findNamesExportedFor(hir, bound, exported, function_, findWritten));
  const kind = fileInRuntimeFunctionKind(hir, function_);
  const owner = bound.fns[function_].owner;
  if (kind === FnKind.Method && owner.kind === FnOwnerKind.Member) {
    const member = owner.value;
    const name = propKeyName(hir.members[member].key);
    if (name !== null && !properties.all().includes(name)) properties.push(name);
  } else if ((kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method) && owner.kind === FnOwnerKind.Expr) {
    pushPropertiesThatHold(hir, bound, owner.value, properties);
  }
  const all = properties.all();
  const vec = pinned(new Vec<LoadUnderParameter>(64));
  vec.reserve(all.length);
  for (const item of all) vec.push(new LoadUnderParameter(item, place, requires));
  return vec.moved();
}

function findSymbolOfFunction(request: Pinned<FinishedFile>, function_: FnId): SymbolId | null {
  const { hir, bound } = request;
  if (hir.fns[function_].kind === FnKind.Decl) return symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const parentOfExpr = bound.parentOfExpr(owner.value);
  if (parentOfExpr.kind !== ParentKind.VarInit) return null;
  const declaration = parentOfExpr.value;
  const pattern = hir.varDecls[declaration].pat;
  const kind = hir.pats[pattern].kind;
  const initializedBinding = bound.initializedBinding(pattern);
  if (kind.kind === PatKindTag.Ident && initializedBinding.kind === BindingTag.Symbol) return initializedBinding.value;
  return null;
}

function findSiteOfRequire(request: Pinned<FinishedFile>, value: ExprId): u32 | null {
  const value2 = fileInSkipTypeAssertions(request.hir, value);
  const site = request.analysis.importSiteOfCall(value2);
  if (site === null) return null;
  const kind = request.analysis.importSites[site].kind;
  const requires = kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire;
  return requires ? site >>> 0 : null;
}

function findInitialValue(request: Pinned<FinishedFile>, name: ExprId): BindingInitializer | null {
  const { hir, bound } = request;
  const kind = hir.exprs[name].kind;
  const binding = bound.binding(name);
  if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
    const symbol = binding.value;
    if (bound.isStableBinding(symbol)) return bound.bindingInitializer(hir, symbol);
  }
  return null;
}

function findSiteBehind(request: Pinned<FinishedFile>, value: ExprId): u32 | null {
  const { hir, bound, analysis } = request;
  const name = fileInSkipTypeAssertions(hir, value);
  const kind = hir.exprs[name].kind;
  const binding = bound.binding(name);
  if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
    const symbol = binding.value;
    const all = bound.symbol(symbol).decls;
    let import_: ImportSiteKind | null = null;
    for (const item of all) {
      const importSiteKind: ImportSiteKind | null =
        item.kind === DeclKind.ImportDefault || item.kind === DeclKind.ImportNamespace
          ? { kind: ImportSiteKindTag.Import, value: item.value }
          : item.kind === DeclKind.ImportEquals
            ? { kind: ImportSiteKindTag.ImportEquals, value: item.value }
            : null;
      if (importSiteKind !== null) {
        import_ = importSiteKind;
        break;
      }
    }
    if (import_ !== null) {
      const importSiteIndex = analysis.importSiteIndex(import_);
      return importSiteIndex !== null ? importSiteIndex >>> 0 : null;
    }
  }
  const initialValue = findInitialValue(request, name);
  if (initialValue !== null && initialValue.kind === BindingInitializerKind.Expression) {
    const held = initialValue.value;
    return findSiteOfRequire(request, held);
  }
  return findSiteOfRequire(request, name);
}

function findPropertiesCalled(request: Pinned<FinishedFile>, callee: ExprId): Vec<[SemaAtom, u32 | null]> {
  const { hir, bound, analysis } = request;
  let callee2: ExprId = fileInSkipTypeAssertions(hir, callee);
  const kind = hir.exprs[callee2].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) callee2 = fileInSkipTypeAssertions(hir, kind.right);
  const site = findSiteOfRequire(request, callee2);
  if (site !== null) {
    const vec = pinned(new Vec<[u32, u32 | null]>(64));
    vec.push([exports, site]);
    return vec.moved();
  }
  const kind2 = hir.exprs[callee2].kind;
  if (kind2.kind === ExprKindTag.Dot) {
    const { obj, name } = kind2;
    const called = pinned(new Vec<[u32, u32 | null]>(64));
    called.push([name, findSiteBehind(request, obj)]);
    if (name === KNOWN_default) {
      const initialValue = findInitialValue(request, fileInSkipTypeAssertions(hir, obj));
      if (initialValue !== null && initialValue.kind === BindingInitializerKind.Expression) {
        const held = initialValue.value;
        const held2 = fileInSkipTypeAssertions(hir, held);
        const kind = hir.exprs[held2].kind;
        let handed: ExprId | null;
        if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          handed = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
        } else {
          handed = null;
        }
        const handed2 = handed;
        const siteOfRequire = findSiteOfRequire(request, held2);
        let site: u32 | null;
        if (siteOfRequire !== null) {
          site = siteOfRequire;
        } else {
          const f = (): u32 | null => {
            if (handed2 === null) return null;
            return findSiteOfRequire(request, handed2);
          };
          site = f();
        }
        if (site !== null) called.push([exports, site]);
      }
    }
    return called.moved();
  }
  const kind3 = hir.exprs[callee2].kind;
  const binding = bound.binding(callee2);
  if (!(kind3.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return new Vec<[u32, u32 | null]>(64);
  const symbol = binding.value;
  for (const declaration of bound.symbol(symbol).decls) {
    let import_: ImportSiteKind;
    let name: u32 | null;
    switch (declaration.kind) {
      case DeclKind.ImportSpec: {
        const specifier = declaration.value;
        import_ = { kind: ImportSiteKindTag.Import, value: hir.importSpecs[specifier].import_ };
        name = hir.importSpecs[specifier].imported;
        break;
      }
      case DeclKind.ImportDefault: {
        const declarationImport = declaration.value;
        import_ = { kind: ImportSiteKindTag.Import, value: declarationImport };
        name = KNOWN_default;
        break;
      }
      case DeclKind.ImportEquals: {
        const declarationImport = declaration.value;
        import_ = { kind: ImportSiteKindTag.ImportEquals, value: declarationImport };
        name = null;
        break;
      }
      default:
        continue;
    }
    const importSiteIndex = analysis.importSiteIndex(import_);
    const site = importSiteIndex !== null ? importSiteIndex >>> 0 : null;
    const byName: [SemaAtom, u32 | null] | null = name !== null ? [name, site] : null;
    const isWhole = name === null || name === KNOWN_default;
    const whole = site !== null && isWhole ? site : null;
    const whole2: [SemaAtom, u32 | null] | null = whole !== null ? [exports, whole] : null;
    const all: Lasting<[u32, u32 | null][]> = byName !== null ? [byName] : [];
    const all2: Lasting<[u32, u32 | null][]> = whole2 !== null ? [whole2] : [];
    const vec = pinned(new Vec<[u32, u32 | null]>(64));
    vec.add(all);
    vec.add(all2);
    return vec.moved();
  }
  const initialValue = findInitialValue(request, callee2);
  if (initialValue !== null && initialValue.kind === BindingInitializerKind.PatternProperty) {
    const { source, path } = initialValue;
    const site = findSiteBehind(request, source);
    const called: [SemaAtom, u32] | null = path.length > 0 && site !== null ? [path.room[path.length - 1], site] : null;
    const called2: [SemaAtom, u32 | null] | null = called !== null ? [called[0], path.length === 1 ? called[1] : null] : null;
    const all: Lasting<[u32, u32 | null][]> = called2 !== null ? [called2] : [];
    return vecOf<[u32, u32 | null]>(all);
  }
  if (initialValue !== null && initialValue.kind === BindingInitializerKind.Expression) {
    const value = fileInSkipTypeAssertions(hir, initialValue.value);
    const site = findSiteOfRequire(request, value);
    const kind = hir.exprs[value].kind;
    if (site !== null) {
      const vec = pinned(new Vec<[u32, u32 | null]>(64));
      vec.push([exports, site]);
      return vec.moved();
    }
    if (site === null && kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      const site2 = findSiteBehind(request, obj);
      const all: Lasting<[u32, u32 | null][]> = site2 !== null ? [[name, site2]] : [];
      return vecOf<[u32, u32 | null]>(all);
    }
    return new Vec<[u32, u32 | null]>(64);
  }
  return new Vec<[u32, u32 | null]>(64);
}

function standsAtTopInFrontOfImports(request: Pinned<FinishedFile>, call: ExprId): boolean {
  const { hir, bound, analysis } = request;
  const parentOfExpr = bound.parentOfExpr(call);
  let statement: u32;
  let standsAlone: boolean;
  if (parentOfExpr.kind === ParentKind.Stmt) {
    const parentOfExprStatement = parentOfExpr.value;
    const kind = hir.stmts[parentOfExprStatement].kind;
    statement = parentOfExprStatement;
    standsAlone = kind.kind === StmtKindTag.Expr;
  } else if (parentOfExpr.kind === ParentKind.VarInit) {
    const declaration = parentOfExpr.value;
    statement = bound.varStmt[declaration];
    standsAlone = true;
  } else {
    return false;
  }
  if (!(standsAlone && bound.parentOfStmt(statement).kind === ParentKind.File && !analysis.decisions.isDeadExpr(call))) return false;
  const found = analysis.importSites.every(item => {
    const kind = item.kind;
    return kind.kind !== ImportSiteKindTag.ImportCall || hir.exprs[call].pos < hir.exprs[kind.value].pos;
  });
  return found;
}

function isMadeWithOwnRequire(request: Pinned<FinishedFile>, callee: ExprId): boolean {
  const { hir, bound } = request;
  const initialValue = findInitialValue(request, callee);
  const made =
    initialValue !== null && initialValue.kind === BindingInitializerKind.Expression
      ? fileInSkipTypeAssertions(hir, initialValue.value)
      : callee;
  const kind = hir.exprs[made].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => {
    const it = exprIdFrom(all[i]);
    const it2 = fileInSkipTypeAssertions(hir, it);
    return (
      hir.exprs[it2].kind.kind === ExprKindTag.Ident &&
      equalsBinding(bound.binding(it2), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require })
    );
  });
}

function addNamesIn(scan: Pinned<ContentsScan>, argument: ExprId, followsParameters: boolean): boolean {
  const { request, input } = scan;
  const { hir, bound, atoms } = request;
  const decisions = request.analysis.decisions;
  const names = scan.found.names;
  let hasUnknownName: boolean = false;
  const followed = pinned(new Vec<u32>(64));
  const pending = pinned(new Vec<[u32, boolean]>(64));
  pending.push([argument, false]);
  while (pending.length > 0) {
    const [expression, isPassed] = pending.pop();
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    if (decisions.isDeadExpr(expression2)) continue;
    const constant = decisions.constant(hir, expression2);
    let name: SemaAtom;
    switch (constant.kind) {
      case FoldedValueKind.Constant:
        if (constant.value.kind === ConstantKind.String) {
          name = constant.value.value;
          break;
        }
        continue;
      case FoldedValueKind.ConstantOutsideDeadZone:
        if (constant.value.kind === ConstantKind.String) {
          name = constant.value.value;
          break;
        }
        continue;
      case FoldedValueKind.Unknown: {
        const kind = hir.exprs[expression2].kind;
        const binding = bound.binding(expression2);
        if (kind.kind === ExprKindTag.Cond) {
          const branches2 = fileInBranches(hir, kind.branches);
          const { yes, no } = branches2;
          pending.push([yes, isPassed]);
          pending.push([no, isPassed]);
        } else {
          done2: {
            if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
              const parameter = binding.value;
              if (followsParameters && followed.all().includes(parameter)) break done2;
            }
            if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol && followsParameters) {
              const parameter = binding.value;
              followed.push(parameter);
              const values = findValuesOfParameter(hir, bound, decisions, expression2);
              if (values !== null) {
                for (const value of values.all()) pending.push([value, true]);
              } else {
                hasUnknownName = true;
              }
            } else {
              hasUnknownName = true;
            }
          }
        }
        continue;
      }
    }
    const module = findModule(input, atoms, name);
    if (isPassed) {
      if (module !== null) names.passedForParameters.push(module);
      continue;
    }
    if (module !== null) names.modules.push(new NamedModule(argument, name, module));
  }
  return hasUnknownName;
}

function findNameSoughtFromUnknownFolder(request: Pinned<FinishedFile>, site: ImportSite): [SemaAtom, boolean] | null {
  const kind = site.kind;
  let call: u32;
  let requires: boolean;
  if (kind.kind === ImportSiteKindTag.ImportByTestRunner) {
    call = kind.value;
    requires = false;
  } else if (kind.kind === ImportSiteKindTag.RequireByTestRunner) {
    call = kind.value;
    requires = true;
  } else {
    return null;
  }
  const specifier = site.specifier;
  if (specifier.kind !== ImportSpecifierKind.Constant) return null;
  const name = specifier.value;
  const keepsFrame = endsInCallThatReadsFrameOfCaller(request.hir, request.bound, call);
  return isRelativePath(request.atoms.bytes(name)) && !keepsFrame ? [name, requires] : null;
}

export function contentsScanLookAtSite(self: Pinned<ContentsScan>, index: usize): void {
  const { request, input } = self;
  const { analysis, atoms } = request;
  const names = self.found.names;
  const site = analysis.importSites[index];
  const call = importSiteKindCall(site.kind);
  if (call !== null && analysis.decisions.isDeadExpr(call)) return;
  const kind = site.kind;
  if (kind.kind === ImportSiteKindTag.Require) {
    const value = kind.value;
    const parentOfExpr = request.bound.parentOfExpr(value);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = request.hir.exprs[above].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const target = kind.target;
        const stored = kind.value;
        if (stored === value) {
          const kind = request.hir.exprs[target].kind;
          if (kind.kind === ExprKindTag.Dot) {
            const obj = kind.obj;
            if (
              kind.name === exports &&
              equalsBinding(request.bound.binding(obj), { kind: BindingTag.CommonJs, value: CommonJsVariable.Module })
            )
              names.wholeExportsAt = index >>> 0;
          }
        }
      }
    }
  }
  const resolution = request.resolutions[index];
  names.mayGoToLoaderOfHost ||= !(
    resolution.kind === SiteResolutionKind.Constant &&
    (resolution.value.kind === CodeResolutionKind.File ||
      resolution.value.kind === CodeResolutionKind.HostModule ||
      resolution.value.kind === CodeResolutionKind.Erased)
  );
  if (input.loadsCodeFromDisk) {
    const resolution = request.resolutions[index];
    if (namesFileMissingAtBuild(request, input, site, resolution)) names.filesMissingAtBuildAt.push(index >>> 0);
    if (namesDataMissingAtBuild(request, input, site, resolution)) names.dataMissingAtBuildAt.push(index >>> 0);
  }
  const argumentKind = loadArgumentOf(site.kind);
  if (argumentKind === null) return;
  if (exprIdIsNone(site.specifierNode)) return;
  const isChoice = site.specifier.kind === ImportSpecifierKind.OneOf;
  let isKnown: boolean = true;
  let mayNameLibraryModule: boolean = false;
  for (const alternative of analysis.alternativesOf(site.specifier)) {
    switch (alternative.kind) {
      case ImportSpecifierKind.Constant: {
        const name = alternative.value;
        if (isChoice) {
          const module = findModule(input, atoms, name);
          if (module !== null) names.modules.push(new NamedModule(site.specifierNode, name, module));
        }
        break;
      }
      case ImportSpecifierKind.Pattern: {
        const { prefix, suffix } = alternative;
        isKnown = false;
        const atomsPrefix = atoms.bytes(prefix);
        const atomsSuffix = atoms.bytes(suffix);
        const fitting = pinned(input.runtimeModules.findModules(atomsPrefix, atomsSuffix));
        mayNameLibraryModule ||= fitting.length !== 0;
        break;
      }
      case ImportSpecifierKind.OneOf:
      case ImportSpecifierKind.Unknown:
        isKnown = false;
        mayNameLibraryModule = true;
        break;
    }
  }
  const nameSoughtFromUnknownFolder = findNameSoughtFromUnknownFolder(request, site);
  if (nameSoughtFromUnknownFolder !== null) names.soughtFromUnknownFolders.push(nameSoughtFromUnknownFolder);
  const name = site.specifierNode;
  const requires = site.kind.kind !== ImportSiteKindTag.ImportCall;
  if (isKnown) {
    const analysisNames = analysis.knownLoadNames;
    const names2 = subarray(
      analysisNames,
      partitionPoint(analysisNames, 0, analysisNames.length, it => exprIdCmp(it[0], name) < 0),
    );
    for (const item of names2) {
      if (item[0] !== name) break;
      names.followedNames.push([item[1], requires]);
    }
    return;
  }
  const isPathAlone = findWhyResolverTakesNameForPath(analysis, atoms, name) !== null;
  names.unknownNamesAt.push(index >>> 0);
  names.loadsByUnknownName ||= mayNameLibraryModule && !isPathAlone;
  names.loadsByPathAlone ||= isPathAlone;
  names.loadsByUnknownPath ||= argumentKind === LoadArgument.ModuleOrPath;
  const list = pinned(
    findLoadsUnderParameter(request, site, new ToExportedNamesOfContentsScan(self), new ToWrittenNamesOfContentsScan(self)),
  );
  names.underParameters.add(list.all());
  const arms = pinned(findWrittenArms(request.hir, request.bound, analysis.decisions, site));
  const analysisNames = analysis.knownLoadNames;
  const names2 = subarray(
    analysisNames,
    partitionPoint(analysisNames, 0, analysisNames.length, it => exprIdCmp(it[0], name) < 0),
  );
  for (const item of names2) {
    if (item[0] !== name) break;
    const item2 = item[1];
    if (!!arms.all().includes(item2)) continue;
    names.followedNames.push([item2, requires]);
  }
  for (const arm of arms.all()) names.writtenArmsOfUnknownNames.push([arm, requires]);
}

function contentsScanLookAtTextsPassed(self: Pinned<ContentsScan>, call: CallId): void {
  const request = self.request;
  const hir = request.hir;
  let called: Pinned<Vec<[SemaAtom, u32 | null]>> | null = null;
  const isSpread = (it: ExprId): boolean => {
    if (hir.exprs[it].kind.kind === ExprKindTag.Spread) return true;
    return false;
  };
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let count = 0;
  for (let i = from; i < to; i++) {
    const argument = exprIdFrom(all[i]);
    if (isSpread(argument)) break;
    const i2 = count++;
    const text = constantText(request, fileInSkipTypeAssertions(hir, argument));
    if (text === null) continue;
    if (called === null) called = findPropertiesCalled(request, hir.calls[call].callee);
    const passed = self.found.names.textsPassedToProperties;
    for (const item of called.all()) {
      passed.push(new TextPassedToProperty(/* property */ item[0], /* place */ i2 >>> 0, text, /* loadedAt */ item[1]));
    }
  }
}

export function contentsScanLookAtCall(self: Pinned<ContentsScan>, expression: ExprId, call: CallId): void {
  const request = self.request;
  const { hir, bound, analysis } = request;
  if (bound.parentOfExpr(expression).kind === ParentKind.None || analysis.importSiteOfCall(expression) !== null) return;
  contentsScanLookAtTextsPassed(self, call);
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return;
  const argument = exprIdFrom(ids[rangeFrom]);
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  if (self.builtins.builtinOfExpression(callee) === BuiltinId.ProcessGetBuiltinModule) {
    const hasUnknownName = addNamesIn(self, argument, true);
    self.found.names.loadsByUnknownName ||= hasUnknownName;
    return;
  }
  if (isMadeWithOwnRequire(request, callee)) {
    const text = constantText(request, fileInSkipTypeAssertions(hir, argument));
    if (text !== null) {
      const decisions = analysis.decisions;
      const isProven =
        standsAtTopInFrontOfImports(request, expression) && givesFirstArgumentToOwnRequire(hir, bound, decisions, hir.calls[call]);
      const names = self.found.names;
      if (isProven) names.armsOfMakersCalledFirst.push(text);
      else names.guessedArms.push(text);
    }
  }
  const loaderAlias = resolveLoaderAlias(hir, bound, analysis.decisions, callee);
  if (loaderAlias !== null && loaderAlias.kind === LoaderAliasKind.Local) {
    const hasUnknownName = addNamesIn(self, argument, true);
    self.found.names.loadsByUnknownName ||= hasUnknownName;
    self.found.names.loadsByUnknownPath ||= hasUnknownName;
    return;
  }
  if (loaderAlias !== null && loaderAlias.kind === LoaderAliasKind.Import) {
    const symbol = loaderAlias.value;
    const firstNew = self.found.names.modules.length;
    const hasUnknownName = addNamesIn(self, argument, false);
    const names = self.found.names;
    if (hasUnknownName) names.importsGivenUnknownNames.push(symbol);
    for (const item of names.modules.drainFrom(firstNew)) names.passedToImports.push([symbol, item]);
  }
}

export function contentsScanLookAtText(self: Pinned<ContentsScan>, expression: ExprId, text: SemaAtom): void {
  const request = self.request;
  const [expression2, text2]: [ExprId, SemaAtom] = findWholeText(request, expression, text);
  if (isUrlWithCode(request.atoms.bytes(text2))) {
    if (!isPartOfLongerText(request, expression2) && isWrittenAsValue(request, expression2)) self.found.urlsWithCode.push(text2);
    return;
  }
  self.lookAtRelativePath(expression2, text2);
  const module = findModule(self.input, request.atoms, text2);
  if (module === null) {
    if (isWrittenAsValue(request, expression2)) contentsScanLookAtJsonText(self, request.atoms.bytes(text2));
    return;
  }
  if (isWrittenAsKey(request, expression2)) {
    contentsScanLookAtKey(self, { kind: PropKeyKind.Name, value: text2 });
    return;
  }
  const written = self.found.names.writtenAsValues;
  if (!written.all().includes(module) && isWrittenAsValue(request, expression2)) written.push(module);
}

export function contentsScanLookAtKeysOfClasses(self: Pinned<ContentsScan>): void {
  const hir = self.request.hir;
  for (const classe of hir.classes) {
    const from = classe.members.start;
    const end = (classe.members.start + classe.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      contentsScanLookAtKey(self, hir.members[member].key);
    }
  }
}

export function contentsScanLookAtKeys(self: Pinned<ContentsScan>, properties: Span<PropId>): void {
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    contentsScanLookAtKey(self, self.request.hir.props[property].key);
  }
}

export function contentsScanLookAtKey(self: Pinned<ContentsScan>, key: PropKey): void {
  const module = findModuleSpelledAsKey(self.input, self.request.atoms, key);
  if (module !== null) self.found.names.writtenAsKeys.push(module);
}

/** What `JSON.parse` makes of a text names the modules that the same data in a file names. */
function contentsScanLookAtJsonText(self: Pinned<ContentsScan>, text: Bytes): void {
  const all = trimAsciiStart(text);
  if (!(all.length > 0 && (all[0] === 91 || all[0] === 123))) return;
  const iterator = split(text, letters('"'));
  const vec = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    vec.push(next);
  }
  let parts = vec.all();
  for (;;) {
    const left = parts;
    if (left.length > 0) parts = subarray(left, 1);
    if (left.length === 0) break;
    const name = left[0];
    const isKey = parts.length > 0 && startsWithText(trimAsciiStart(parts[0]), ":");
    if (parts.length > 0) parts = subarray(parts, 1);
    if (isKey && isOneWord(name)) continue;
    const found = self.input.runtimeModules.resolveModule(name, NOTHING);
    if (!(found !== null && found.kind === RuntimeResolutionKind.Module)) continue;
    const module = found.value;
    const module2 = runtimeModuleFromRegistryId(module);
    if (module2 !== null) self.found.names.writtenAsValues.push(module2);
  }
}

export function contentsScanLookAtTextInData(self: Pinned<ContentsScan>, text: SemaAtom): void {
  "use inline";
  const module = findModule(self.input, self.request.atoms, text);
  if (module !== null) self.found.names.writtenAsValues.push(module);
}

function contentsScanLookAtMentionsOfFunctionsThatLoad(self: Pinned<ContentsScan>): void {
  const request = self.request;
  const { hir, bound } = request;
  const decisions = request.analysis.decisions;
  const names = self.found.names;
  const loads = pinned(HashMap.default2<SymbolId, Pinned<Vec<[u32, boolean]>>, typeof OfSymbolId>(OfSymbolId));
  for (const index of names.unknownNamesAt.all()) {
    const site = request.analysis.importSites[index];
    const parameterThatNamesLoad = findParameterThatNamesLoad(request, site);
    if (parameterThatNamesLoad !== null) {
      const [function_, place, requires] = parameterThatNamesLoad;
      const symbol = findSymbolOfFunction(request, function_);
      if (symbol !== null) {
        const ofSymbol = loads.getOrInsertWith(symbol, () => new Vec<[u32, boolean]>(64));
        if (!ofSymbol.all().some(other => other[0] === place && other[1] === requires)) ofSymbol.push([place, requires]);
      }
    }
  }
  if (loads.rows.keys.length === 0) return;
  const loadUnderParameters = names.underParameters.all();
  const set = pinned(HashSet.default2<LoadUnderParameter, typeof OfLoadUnderParameter>(OfLoadUnderParameter));
  for (const value of loadUnderParameters) set.insert(value);
  const end = hir.exprs.length;
  for (let mention = 0; mention < end; mention++) {
    if (hir.exprs[mention].kind.kind !== ExprKindTag.Ident || !bound.isEvaluatedIdent(mention) || decisions.isDeadExpr(mention)) continue;
    const binding = bound.binding(mention);
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const loads2 = loads.lookUp(symbol);
    if (loads2 === undefined) continue;
    const parentOfExpr = bound.parentOfExpr(mention);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = hir.exprs[above].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        if (hir.calls[call].callee === mention) {
          const all = loads2.all();
          for (const [place, requires] of all) {
            const isSpread = (it: ExprId): boolean => {
              if (hir.exprs[it].kind.kind === ExprKindTag.Spread) return true;
              return false;
            };
            const range = hir.calls[call].args.range();
            const ids = hir.ids;
            const [from, to] = range;
            const count = Math.min(to - from, place + 1);
            if (anyFrom(0, count, i => isSpread(exprIdFrom(ids[from + i])))) continue;
            const text = place < count ? constantText(request, fileInSkipTypeAssertions(hir, exprIdFrom(ids[from + place]))) : null;
            if (text !== null) names.writtenArmsOfUnknownNames.push([text, requires]);
          }
          continue;
        }
      }
    }
    const properties = pinned(new Vec<u32>(64));
    pushPropertiesThatHold(hir, bound, mention, properties);
    const all = loads2.all();
    for (const [place, requires] of all) {
      for (const property of properties.all()) {
        const load: LoadUnderParameter = new LoadUnderParameter(property, place, requires);
        if (set.insert(load)) names.underParameters.push(load);
      }
    }
  }
}

export function contentsScanFinishNames(self: Pinned<ContentsScan>): void {
  contentsScanLookAtMentionsOfFunctionsThatLoad(self);
  const { request, builtins, input } = self;
  const atoms = request.atoms;
  const names = self.found.names;
  const more = builtins.getLoadsUnknownModules();
  names.loadsByUnknownName ||= more;
  const builtinsMore = builtins.getHandsOnLoaderOfPaths() || names.filesMissingAtBuildAt.length !== 0;
  names.loadsByUnknownPath ||= builtinsMore;
  const all = request.analysis.namesFromDataFiles;
  for (const [name] of all) {
    const module = findModule(input, atoms, name);
    if (module !== null) names.writtenAsValues.push(module);
  }
  const bound = request.bound;
  const decisions = request.analysis.decisions;
  const storesRequire = bound.runtime.unboundNameStores().some(([target]) => {
    return (
      equalsBinding(bound.binding(target), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require }) && !decisions.isDeadExpr(target)
    );
  });
  if (storesRequire) {
    for (const site of request.analysis.importSites) {
      const kind = site.kind;
      if (!(kind.kind === ImportSiteKindTag.Require && !decisions.isDeadExpr(kind.value))) continue;
      for (const importSpecifier of request.analysis.alternativesOf(site.specifier)) {
        const atom = importSpecifier.kind === ImportSpecifierKind.Constant ? importSpecifier.value : null;
        if (atom === null) continue;
        if (!!isRelativePath(atoms.bytes(atom))) continue;
        names.guessedArms.push(atom);
      }
    }
  }
  sortNamedModules(names.modules, atoms);
  sortModules(names.writtenAsValues);
  sortModules(names.writtenAsKeys);
  sortModules(names.passedForParameters);
  sharedSortUnstable<SymbolId>(names.importsGivenUnknownNames.all(), u32Cmp);
  names.importsGivenUnknownNames.dedup((x, y) => x === y);
  const all2: Lasting<Pinned<Vec<u32>>[]> = [names.unknownNamesAt, names.filesMissingAtBuildAt, names.dataMissingAtBuildAt];
  for (const sites of all2) {
    sharedSortUnstable6<u32>(sites.all());
    sites.dedup((x, y) => x === y);
  }
}

class OfLoadUnderParameter {
  static hashOne(self: LoadUnderParameter): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: LoadUnderParameter, other: LoadUnderParameter): boolean {
    "use inline";
    return self.eq(other);
  }
}
