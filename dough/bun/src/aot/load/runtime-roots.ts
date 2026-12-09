"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { Vec, mappedList, pinned, reversePart } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { ModuleObjectOwner, ModuleObjectUseKind } from "../builtins/resolve.ts";
import {
  AsksOfText,
  Mentions,
  type RoadsToNamespaces,
  RuntimeUses,
  runtimeUsesInternalBitFlagsDefault,
  runtimeUses_1InternalBitFlagsDefault,
} from "../builtins/runtime-uses.ts";
import { MODULE_FLAGS_HAS_SOURCE, type Platforms } from "../builtins/table/entries.ts";
import { loaderByName } from "../module-keys.ts";
import { mapEach } from "../ir/parallel.ts";
import type { ProgramContents } from "./contents.ts";
import { findLibraryModulesThatUnknownNamesMayStandFor } from "./contents/load-names.ts";
import { HostLoaderKindTag, equalsHostLoaderKind, hostLoaderKind } from "./loaders.ts";
import type { RuntimeModules } from "./runtime-modules.ts";
import { parsedSource } from "./sources.ts";
import { Loader } from "../../ast/loader.ts";
import {
  BuiltinId,
  OfRuntimeFunction,
  OfRuntimeModule,
  type RuntimeFunction,
  RuntimeModule,
  runtimeModuleFromRegistryId,
  runtimeModuleRegistryId,
} from "../../codegen/aot-builtin-ids.ts";
import { moduleBySpecifier, moduleData, runtimeFunction } from "../../codegen/aot-builtin-table.ts";
import { u32AndStrCmpOrd2, u32Cmp } from "../../common/answers.ts";
import { orderRootPaths } from "../../model/aot/load/runtime-roots.ts";
import { HashSet, IntoIter, Iter } from "../../model/std/collections/hash/set.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, type HostModuleId, filesCompiled } from "../../sema/program/code-graph.ts";
import { ExternalKind } from "../../sema/resolve/code.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";
import { Feature } from "../../trim/removable-features/index.ts";

export class RuntimeRoots implements Value {
  constructor(
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly hostLoadedModules: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly modulesNamedAtRunTime: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly importsCluster: boolean,
    readonly loadsEvents: boolean,
    readonly loadsPath: boolean,
    readonly importsUncompiledCode: boolean,
    readonly asks: Inline<Pinned<RuntimeUses>>,
    readonly holdsWhatUnseenCodeFinds: boolean,
  ) {}
}

function existsOn(function_: RuntimeFunction, platform: Platforms): boolean {
  const runtimeFunctionData = runtimeFunction(function_);
  return runtimeFunctionData !== null && (runtimeFunctionData.platforms & platform) === platform;
}

function hasSource(module: RuntimeModule): boolean {
  "use inline";
  return (moduleData(module).flags & MODULE_FLAGS_HAS_SOURCE) !== 0;
}

/** Whether the run may interpret a file. */
export function mayInterpretFiles(options: Pinned<AotOptions>): boolean {
  return options.runsTests && !options.checksOnly;
}

export class StartOfRun implements Value {
  constructor(
    readonly keepsCodeWithoutNames: boolean,
    readonly staysInCompiledFiles: boolean,
  ) {}
}

export function builtinsUsedAtStart(options: Pinned<AotOptions>, start: StartOfRun): Vec<BuiltinId> {
  const readFor = (feature: Feature): BuiltinId | null => {
    if (feature === Feature.Sql) return BuiltinId.Bun_sql;
    return null;
  };
  const all = options.featuresOfEmbeddedOptions.all();
  const warnings: BuiltinId | null = options.warnsOfRejections ? BuiltinId.WarningsOfRejections : null;
  const interpretsFiles = mayInterpretFiles(options) && !start.staysInCompiledFiles;
  const interpreted: BuiltinId | null = interpretsFiles ? BuiltinId.InterpretedFiles : null;
  const interpretedAsync: BuiltinId | null = interpretsFiles && start.keepsCodeWithoutNames ? BuiltinId.InterpretedAsyncFiles : null;
  const builtinIds: Lasting<BuiltinId[]> = warnings !== null ? [warnings] : [];
  const builtinIds2: Lasting<BuiltinId[]> = interpreted !== null ? [interpreted] : [];
  const builtinIds3: Lasting<BuiltinId[]> = interpretedAsync !== null ? [interpretedAsync] : [];
  const vec = pinned(new Vec<BuiltinId>());
  for (const item of all) {
    const builtinId = readFor(item);
    if (builtinId === null) continue;
    vec.push(builtinId);
  }
  vec.add(builtinIds);
  vec.add(builtinIds2);
  vec.add(builtinIds3);
  return vec.moved();
}

export function usesOfWhatStartReads(usedAtStart: Lasting<BuiltinId[]>, platform: Platforms): Pinned<RuntimeUses> {
  "use inline";
  const handedToTheStart = pinned(
    new Mentions(
      /* mentioned */ usedAtStart,
      /* calledWithOtherTexts */ [],
      /* calledWithoutOtherCode */ [],
      /* exposed */ usedAtStart,
      /* linkedFunctions */ [],
      /* membersRead */ [],
      /* escapedObjects */ [],
      /* readsByUnknownKey */ false,
      /* mayCallEvaluator */ false,
      /* globalObjectMayBeLookedThrough */ false,
      /* aliasesGlobalObject */ false,
      /* syntax */ runtimeUsesInternalBitFlagsDefault(),
      /* mayHandValuesToNatives */ false,
      /* roadsToNamespaces */ runtimeUses_1InternalBitFlagsDefault(),
      /* namespaceNamesRead */ [],
      /* called */ [],
      /* isOfProgram */ true,
      /* holdsLanguage */ false,
    ),
  );
  return RuntimeUses.ofMentions(handedToTheStart, platform);
}

export class FurtherLibraryCode implements Value {
  constructor(
    readonly usedAtStart: Lasting<BuiltinId[]>,
    readonly mayInterpretFiles: boolean,
    readonly leavesCompiledFiles: boolean,
    readonly servesUnseenCode: boolean,
    readonly loadsCodeFromDisk: boolean,
    readonly hasFileThatAsksForIt: boolean,
  ) {}
}

class RootsOfFiles implements Value {
  constructor(
    readonly hostLoaded: Inline<Pinned<HashSet<RuntimeModule, typeof OfRuntimeModule>>>,
    readonly functions: Inline<Pinned<HashSet<RuntimeFunction, typeof OfRuntimeFunction>>>,
    readonly named: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly asksOfTexts: Inline<Pinned<AsksOfText>>,
    public importsUncompiledCode: boolean,
    public asksModuleOfHost: boolean,
    public letsInWhatNobodyNames: boolean,
    public letsItInBesideUsesOfFiles: boolean,
  ) {}

  static default(): Pinned<RootsOfFiles> {
    "use inline";
    return new RootsOfFiles(
      /* hostLoaded */ HashSet.default2(OfRuntimeModule),
      /* functions */ HashSet.default2(OfRuntimeFunction),
      /* named */ new Vec<RuntimeModule>(),
      AsksOfText.default().moved(),
      /* importsUncompiledCode */ false,
      /* asksModuleOfHost */ false,
      /* letsInWhatNobodyNames */ false,
      /* letsItInBesideUsesOfFiles */ false,
    );
  }

  addFile(this: Pinned<RootsOfFiles>, application: Files, file: FileId): void {
    const more = loaderByName(application.module(file).path.pretty) === Loader.Napi;
    this.letsItInBesideUsesOfFiles ||= more;
    const compiled = filesCompiled(application, file);
    if (compiled !== null) {
      const loaderKind = hostLoaderKind(compiled.loader);
      this.letsItInBesideUsesOfFiles ||=
        loaderKind !== null && equalsHostLoaderKind(loaderKind, { kind: HostLoaderKindTag.Loader, value: Loader.Napi });
      for (const value of compiled.impliedAnswers) {
        const value2 = impliedModule(value);
        if (value2 === null) continue;
        this.hostLoaded.insert(value2);
      }
      const codeAnswers = compiled.codeAnswers;
      this.importsUncompiledCode ||= codeAnswers.some(x => isUncompiledCode(x));
      let left = compiled.codeAnswers;
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const module = impliedModule(left2[0]);
        if (module === null) continue;
        if (hasSource(module)) {
          found = true;
          break;
        }
      }
      this.asksModuleOfHost ||= found;
    }
    const source = parsedSource(application, file);
    if (source !== null) {
      for (const value of source.builtins.getUses().functions) this.functions.insert(value);
      for (const value of source.builtins.getUses().modules) this.hostLoaded.insert(value);
      for (const item of source.namedModules()) this.named.push(item.module);
      const uses = source.builtins.getUses();
      this.letsInWhatNobodyNames ||= uses.letsInWhatNobodyNames;
      this.letsItInBesideUsesOfFiles ||= source.contents.names.mayGoToLoaderOfHost || source.isCThatMayReachEngine;
      const more = uses.hasModuleOfHost();
      this.asksModuleOfHost ||= more;
      this.asksOfTexts.add(uses.asks);
    }
  }
}

/** `module.exports(x)` hands the module's object on, and who sees it finds `Function` by its constructor. */
export function findRoadsByModuleObjects(application: Files): RoadsToNamespaces {
  const handsModuleObjectOn = (given: FileId): boolean => {
    const source = parsedSource(application, given);
    const holds =
      source !== null &&
      source.builtins.moduleObjectMentions.some(
        x => x.objectUse.kind === ModuleObjectUseKind.Escaped && x.owner !== ModuleObjectOwner.EntryPoint,
      );
    return holds;
  };
  if (application.codeGraph.compiledFiles.some(x => handsModuleObjectOn(x))) return 3;
  return 0;
}

export function collectRuntimeRoots(
  application: Files,
  contents: Pinned<ProgramContents>,
  runtimeModules: Pinned<RuntimeModules>,
  platform: Platforms,
  further: FurtherLibraryCode,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): Pinned<RuntimeRoots> {
  const usedAtStart = usesOfWhatStartReads(further.usedAtStart, platform);
  const all = usedAtStart.modules;
  const set = pinned(HashSet.default2<RuntimeModule, typeof OfRuntimeModule>(OfRuntimeModule));
  for (const value of all) set.insert(value);
  const functions = usedAtStart.functions;
  const set2 = pinned(HashSet.default2<RuntimeFunction, typeof OfRuntimeFunction>(OfRuntimeFunction));
  for (const value of functions) set2.insert(value);
  let importsUncompiledCode: boolean = false;
  let asksModuleOfHost = usedAtStart.hasModuleOfHost();
  const named = pinned(new Vec<RuntimeModule>());
  let letsInWhatNobodyNames = further.hasFileThatAsksForIt;
  let letsItInBesideUsesOfFiles = usedAtStart.letsInWhatNobodyNames;
  const asksOfTexts = usedAtStart.asks;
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
  const rootsOfChunks = pinned(
    mapEach(chunks, inParallel, chunk => {
      const roots = RootsOfFiles.default();
      for (const file of chunk) roots.addFile(application, file);
      return roots;
    }),
  );
  for (const roots of rootsOfChunks.all()) {
    set.extend2HashSet(roots.hostLoaded);
    set2.extend2HashSet(roots.functions);
    named.add(roots.named.all());
    roots.named.length = 0;
    asksOfTexts.add(roots.asksOfTexts);
    importsUncompiledCode ||= roots.importsUncompiledCode;
    asksModuleOfHost ||= roots.asksModuleOfHost;
    letsInWhatNobodyNames ||= roots.letsInWhatNobodyNames;
    letsItInBesideUsesOfFiles ||= roots.letsItInBesideUsesOfFiles;
  }
  const other = findRoadsByModuleObjects(application);
  asksOfTexts.roadsToNamespaces |= other;
  letsInWhatNobodyNames ||= letsItInBesideUsesOfFiles;
  named.add(findLibraryModulesThatUnknownNamesMayStandFor(application, inParallel).all());
  sharedSortUnstableByKey<RuntimeModule, u32>(named.all(), module => runtimeModuleRegistryId(module), u32Cmp);
  named.dedup((x, y) => x === y);
  const namedRuntimeModules = named.all();
  asksModuleOfHost ||= namedRuntimeModules.some(x => hasSource(x));
  for (const value of named.all()) set.insert(value);
  if (further.servesUnseenCode || importsUncompiledCode || (further.loadsCodeFromDisk && contents.loadsByUnknownPath))
    set.extend2(moduleBySpecifier(letters("node:worker_threads")));
  const isHeldWhateverTextsAsk =
    further.servesUnseenCode ||
    importsUncompiledCode ||
    asksModuleOfHost ||
    contents.namesWorkerConstructor ||
    contents.loadsByUnknownName ||
    contents.loadsByUnknownPath ||
    letsInWhatNobodyNames;
  const answered = isHeldWhateverTextsAsk ? RuntimeUses.default() : RuntimeUses.ofAsks(asksOfTexts, platform);
  set2.extend<Lasting<RuntimeFunction[]>>(answered.functions);
  set.extend<Lasting<RuntimeModule[]>>(answered.modules);
  const more = answered.hasModuleOfHost();
  asksModuleOfHost ||= more;
  const keepsCodeWithoutNames =
    further.servesUnseenCode ||
    importsUncompiledCode ||
    asksModuleOfHost ||
    contents.namesWorkerConstructor ||
    contents.loadsByUnknownName ||
    contents.loadsByUnknownPath;
  if (further.mayInterpretFiles && (further.leavesCompiledFiles || importsUncompiledCode)) {
    const interpreter = usesOfWhatStartReads([BuiltinId.InterpretedFiles], platform);
    set2.extend<Lasting<RuntimeFunction[]>>(interpreter.functions);
    if (keepsCodeWithoutNames) {
      const ofAsync = usesOfWhatStartReads([BuiltinId.InterpretedAsyncFiles], platform);
      set2.extend<Lasting<RuntimeFunction[]>>(ofAsync.functions);
    }
  }
  const holdsWhatUnseenCodeFinds = keepsCodeWithoutNames || letsInWhatNobodyNames;
  const withoutNames = holdsWhatUnseenCodeFinds ? RuntimeUses.ofUnseenCode(platform) : RuntimeUses.default();
  set.extend<Lasting<RuntimeModule[]>>(withoutNames.modules);
  set2.extend<Lasting<RuntimeFunction[]>>(withoutNames.functions);
  const asks = holdsWhatUnseenCodeFinds ? RuntimeUses.default() : collectAsks(application, named.all(), set, answered);
  set2.retain(given => existsOn(given, platform));
  const handedOut = RuntimeUses.ofNativeModulesHandedOut(named.all(), platform);
  set.extend<Lasting<RuntimeModule[]>>(handedOut.modules);
  set.extend<Lasting<RuntimeModule[]>>(handedOut.modulesReadWhole);
  for (const item of handedOut.exportsRead) set.insert(item[0]);
  for (const it of handedOut.functions) {
    if (!existsOn(it, platform)) continue;
    set2.insert(it);
  }
  reversePart(set.all.room, 0, set.all.length);
  const iterator: Pinned<IntoIter<RuntimeModule>> = new IntoIter<RuntimeModule>(set.all.moved());
  const hostLoadedModules = pinned(new Vec<RuntimeModule>());
  while (iterator.reversed.length > 0) {
    const next = iterator.reversed.pop();
    hostLoadedModules.push(next);
  }
  sharedSortUnstableByKey<RuntimeModule, u32>(hostLoadedModules.all(), module => runtimeModuleRegistryId(module), u32Cmp);
  const modules = mappedList<u32, RuntimeModule>(application.codeGraph.hostModules, item => toRuntimeModule(item));
  modules.add(named.all());
  const importsCluster = modules.all().includes(RuntimeModule.NodeCluster);
  modules.add(hostLoadedModules.all());
  const loadsEvents = modules.all().includes(RuntimeModule.NodeEvents);
  const loadsPath = modules
    .all()
    .some(x => x === RuntimeModule.NodePath || x === RuntimeModule.NodePathPosix || x === RuntimeModule.NodePathWin32);
  reversePart(set2.all.room, 0, set2.all.length);
  const intoIter: Pinned<IntoIter<RuntimeFunction>> = new IntoIter<RuntimeFunction>(set2.all.moved());
  const functions2 = pinned(new Vec<u32>());
  while (intoIter.reversed.length > 0) {
    const next = intoIter.reversed.pop();
    functions2.push(next);
  }
  return new RuntimeRoots(
    orderRootPaths(runtimeModules, modules, functions2),
    hostLoadedModules.moved(),
    named.moved(),
    importsCluster,
    loadsEvents,
    loadsPath,
    importsUncompiledCode,
    asks.moved(),
    holdsWhatUnseenCodeFinds,
  );
}

const FILES_IN_CHUNK: usize = 0x100;

function collectAsks(
  application: Files,
  named: Lasting<RuntimeModule[]>,
  hostLoaded: Pinned<HashSet<RuntimeModule, typeof OfRuntimeModule>>,
  answered: Pinned<RuntimeUses>,
): Pinned<RuntimeUses> {
  const asks = Asks.default();
  asks.add(answered);
  for (const file of application.codeGraph.compiledFiles) {
    const compiled = filesCompiled(application, file);
    if (compiled !== null) {
      for (const codeAnswer of compiled.codeAnswers) {
        const module = impliedModule(codeAnswer);
        if (module === null) continue;
        asks.modulesReadWhole.push(module);
      }
    }
    const source = parsedSource(application, file);
    if (source !== null) asks.add(source.builtins.getUses());
  }
  asks.modulesReadWhole.add(named);
  const iterator: Pinned<Iter<RuntimeModule>> = new Iter<RuntimeModule>(hostLoaded.all.all(), 0);
  for (let next = iterator.next(); next !== null; next = iterator.next()) asks.modules.push(next);
  return asks.finish();
}

class Asks implements Value {
  constructor(
    readonly modules: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly modulesReadWhole: Inline<Pinned<Vec<RuntimeModule>>>,
    readonly exportsRead: Inline<Pinned<Vec<[RuntimeModule, string]>>>,
    readonly functions: Inline<Pinned<Vec<RuntimeFunction>>>,
  ) {}

  static default(): Pinned<Asks> {
    "use inline";
    return new Asks(
      /* modules */ new Vec<RuntimeModule>(),
      /* modulesReadWhole */ new Vec<RuntimeModule>(),
      /* exportsRead */ new Vec<[RuntimeModule, string]>(),
      /* functions */ new Vec<u32>(),
    );
  }

  add(this: Pinned<Asks>, uses: Pinned<RuntimeUses>): void {
    "use inline";
    this.modules.add(uses.modules);
    this.modulesReadWhole.add(uses.modulesReadWhole);
    this.exportsRead.add(uses.exportsRead);
    this.functions.add(uses.functions);
  }

  finish(this: Pinned<Asks>): Pinned<RuntimeUses> {
    this.modules.add(this.modulesReadWhole.all());
    const all: Lasting<Pinned<Vec<RuntimeModule>>[]> = [this.modules, this.modulesReadWhole];
    for (const modules of all) {
      sharedSortUnstableByKey(modules.all(), module => runtimeModuleRegistryId(module), u32Cmp);
      modules.dedup((x, y) => x === y);
    }
    sharedSortUnstableByKey(
      this.exportsRead.all(),
      ([module, name]: [RuntimeModule, string]): [u32, string] => {
        return [runtimeModuleRegistryId(module), name];
      },
      u32AndStrCmpOrd2,
    );
    this.exportsRead.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    sharedSortUnstableByKey(this.functions.all(), function_ => function_, u32Cmp);
    this.functions.dedup((x, y) => x === y);
    return new RuntimeUses(
      this.modules.all(),
      this.modulesReadWhole.all(),
      this.exportsRead.all(),
      this.functions.all(),
      /* letsInWhatNobodyNames */ false,
      AsksOfText.default().moved(),
    );
  }
}

function isUncompiledCode(answer: CodeAnswer): boolean {
  "use inline";
  if (answer.kind === CodeAnswerKind.External && answer.what === ExternalKind.UncompiledCode) return true;
  return false;
}

function impliedModule(answer: CodeAnswer): RuntimeModule | null {
  "use inline";
  if (answer.kind === CodeAnswerKind.HostModule) return toRuntimeModule(answer.value);
  return null;
}

function toRuntimeModule(id: HostModuleId): RuntimeModule {
  return runtimeModuleFromRegistryId(id)!;
}
