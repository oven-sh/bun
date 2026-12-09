"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { canLayKeyThatNativeCodeAsksOfProcess } from "../builtins/resolve/unnamed-uses.ts";
import {
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BUILTIN_FLAGS_REQUIRES_HOLDER_AS_THIS,
  BuiltinKind,
  Mutability,
  type Platforms,
  Scope,
} from "../builtins/table/entries.ts";
import { loaderByName } from "../module-keys.ts";
import type { Options } from "../options.ts";
import { forEachMut } from "../ir/parallel.ts";
import type { FoundEntryPoint } from "./contents/entry-points.ts";
import { NamedLoads, resolveLoadsThroughImportedLoaders } from "./contents/load-names.ts";
import type { WorkerStart } from "./contents/worker-entries.ts";
import { HostLoaderKindTag, equalsHostLoaderKind, hostLoaderKind } from "./loaders.ts";
import { parsedSource } from "./sources.ts";
import { findWhoseFiles } from "../test-runs/files-of-run.ts";
import {
  type FoundInTexts,
  RunContents,
  RunInput,
  WhoseFile,
  collectRunContents,
  fixPlacesOnTheWay,
  fixWhatEveryRunFoldsBy,
  listNamesThatTestsMayAdd,
} from "../test-runs/index.ts";
import { Loader } from "../../ast/loader.ts";
import { BUILTIN_ID_COUNT, BuiltinId, builtinIdCmp, builtinIdFromWire } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId, hasFlag, lookupEntry, members } from "../../codegen/aot-builtin-table.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { type Decl, DeclKind, PatParentKind } from "../../sema/bind/index.ts";
import { BindingTag, FUNCTION_FLAGS_HAS_DIRECT_EVAL } from "../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag, type FnId, FnKind, StmtKindTag, exprIdFrom, exprIdIsNone } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { fileInRuntimeFunctionKind } from "../../sema/hir/runtime-syntax.ts";
import { type ImportSite, ImportSiteKindTag, type ImportSpecifier, ImportSpecifierKind } from "../../sema/import-sites.ts";
import { evaluatesOwnThis } from "../../sema/module-format/this-of-file.ts";
import type { NodeData } from "../../sema/node.ts";
import { type FileId, type Files, Sym } from "../../sema/program.ts";
import { filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstableBy } from "../../sema/util.ts";

type LoadsByUnknown = u8;

export class FileContents implements Value {
  constructor(
    readonly names: Inline<Pinned<NamedLoads>>,
    readonly workerStarts: Inline<Pinned<Vec<Pinned<WorkerStart>>>>,
    readonly urlsWithCode: Inline<Pinned<Vec<SemaAtom>>>,
    readonly textsBehindObjectUrls: Inline<Pinned<Vec<[SemaAtom, SemaAtom | null]>>>,
    readonly codeByLevelsAboveRoot: Inline<Pinned<Vec<[usize, SemaAtom, SemaAtom | null | undefined]>>>,
    public namesWorkerConstructor: boolean,
    public handsWorkerConstructorOn: boolean,
    public startsWorkerOutOfSight: boolean,
    readonly nodeWorkersOutOfSight: Inline<Pinned<Vec<NodeWorkerOutOfSight>>>,
    readonly namedNodeWorkers: Inline<Pinned<Vec<ExprId>>>,
    readonly knownCodeWorkers: Inline<Pinned<Vec<ExprId>>>,
    public storesPathOfParameter: boolean,
  ) {}

  moved(): FileContents {
    return new FileContents(
      this.names.moved(),
      this.workerStarts.moved(),
      this.urlsWithCode.moved(),
      this.textsBehindObjectUrls.moved(),
      this.codeByLevelsAboveRoot.moved(),
      this.namesWorkerConstructor,
      this.handsWorkerConstructorOn,
      this.startsWorkerOutOfSight,
      this.nodeWorkersOutOfSight.moved(),
      this.namedNodeWorkers.moved(),
      this.knownCodeWorkers.moved(),
      this.storesPathOfParameter,
    );
  }

  become(this: Pinned<FileContents>, other: FileContents): void {
    this.names.become(other.names);
    this.workerStarts.become(other.workerStarts);
    this.urlsWithCode.become(other.urlsWithCode);
    this.textsBehindObjectUrls.become(other.textsBehindObjectUrls);
    this.codeByLevelsAboveRoot.become(other.codeByLevelsAboveRoot);
    this.namesWorkerConstructor = other.namesWorkerConstructor;
    this.handsWorkerConstructorOn = other.handsWorkerConstructorOn;
    this.startsWorkerOutOfSight = other.startsWorkerOutOfSight;
    this.nodeWorkersOutOfSight.become(other.nodeWorkersOutOfSight);
    this.namedNodeWorkers.become(other.namedNodeWorkers);
    this.knownCodeWorkers.become(other.knownCodeWorkers);
    this.storesPathOfParameter = other.storesPathOfParameter;
  }

  static default(): Pinned<FileContents> {
    "use inline";
    return new FileContents(
      /* names */ NamedLoads.default().moved(),
      new Vec<Pinned<WorkerStart>>(),
      /* urlsWithCode */ new Vec<u32>(),
      /* textsBehindObjectUrls */ new Vec<[u32, u32 | null]>(),
      /* codeByLevelsAboveRoot */ new Vec<[usize, u32, u32 | null | undefined]>(),
      /* namesWorkerConstructor */ false,
      /* handsWorkerConstructorOn */ false,
      /* startsWorkerOutOfSight */ false,
      /* nodeWorkersOutOfSight */ new Vec<NodeWorkerOutOfSight>(),
      /* namedNodeWorkers */ new Vec<u32>(),
      /* knownCodeWorkers */ new Vec<u32>(),
      /* storesPathOfParameter */ false,
    );
  }
}

function internalBitFlagsDefault(): u8 {
  return 0;
}

export class NodeWorkerOutOfSight implements Value {
  constructor(
    readonly at: NodeData,
    readonly isToldToEvaluate: boolean,
  ) {}
}

export class FixedBuiltins implements Value {
  constructor(readonly isFixed: Lasting<boolean[]>) {}

  static default(): FixedBuiltins {
    "use inline";
    const all = pinned(new Vec<boolean>());
    all.reserve(BUILTIN_ID_COUNT);
    for (let i = 0; i < BUILTIN_ID_COUNT; i++) all.push(false);
    return new FixedBuiltins(all.all());
  }

  note(member: BuiltinId): void {
    this.isFixed[member] = true;
  }
}

export class ProgramContents implements Value {
  constructor(
    readonly foundEntryPoints: Inline<Pinned<Vec<Pinned<FoundEntryPoint>>>>,
    /** The constructions whose files or code the program holds. */
    readonly followedWorkers: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly replacedBuiltins: Lasting<u32[]>,
    readonly namesAddedToBuiltins: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly mocksAnyModule: boolean,
    readonly storesLoaderFunctions: boolean,
    readonly processReachesCodeOnItsPrototypes: boolean,
    readonly inspectsPrototypeChainOfProcess: boolean,
    readonly anyModuleLoadsAgain: boolean,
    readonly loadsByUnknownName: boolean,
    readonly loadsByUnknownPath: boolean,
    readonly loadsCodeOnDiskByUnknownPath: boolean,
    readonly embedsAddonAsFile: boolean,
    readonly namesWorkerConstructor: boolean,
    readonly handsWorkerConstructorOn: boolean,
    readonly startsWorkerOutOfSight: boolean,
    readonly run: Inline<Pinned<RunContents>>,
  ) {}

  canReplaceBuiltins(this: Pinned<ProgramContents>): boolean {
    "use inline";
    return this.replacedBuiltins.length !== 0 || this.namesAddedToBuiltins.length !== 0;
  }

  canReplaceBuiltinFunctions(this: Pinned<ProgramContents>): boolean {
    return this.replacedBuiltins.length !== 0;
  }

  isFollowedWorker(this: Pinned<ProgramContents>, file: FileId, at: ExprId): boolean {
    "use inline";
    return this.followedWorkers.all().some(other => other[0] === file && other[1] === at);
  }
}

export class ContentsInput implements Value {
  constructor(
    readonly files: Files,
    readonly options: Pinned<Options>,
    readonly foundEntryPoints: Inline<Pinned<Vec<Pinned<FoundEntryPoint>>>>,
    readonly followedWorkers: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    readonly anyFileMayBecomeMainModule: boolean,
    readonly isEveryTextAsked: boolean,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly inParallel: (a: usize, b: (a: usize) => void) => void,
  ) {}
}

const FILES_LOOKED_AT_IN_A_RUN: usize = 64;

class LookInput implements Value {
  constructor(
    readonly files: Files,
    readonly isTestRun: boolean,
    readonly whose: Lasting<WhoseFile[]>,
    readonly rejectsUncompiledCode: Lasting<boolean[]>,
  ) {}
}

function mocksModuleThatItDoesNotSpell(files: Files, file: FileId): boolean {
  const analysis = filesAnalysis(files, file);
  const isSpelled = (name: ImportSpecifier): boolean => {
    if (name.kind === ImportSpecifierKind.Constant) return true;
    return false;
  };
  return analysis.importSites.some(x => {
    const f = (site: ImportSite): boolean => {
      const kind = site.kind;
      if (kind.kind !== ImportSiteKindTag.MockModule) return false;
      const call = kind.value;
      return !analysis.decisions.isDeadExpr(call) && !analysis.alternativesOf(site.specifier).every(x => isSpelled(x));
    };
    return f(x);
  });
}

function newLoadsByUnknown(byName: boolean, byPath: boolean): LoadsByUnknown {
  "use inline";
  let loads: LoadsByUnknown = 0;
  if (byName) loads |= LOADS_BY_UNKNOWN_NAME;
  else loads &= ~LOADS_BY_UNKNOWN_NAME & 255;
  const other = LOADS_BY_UNKNOWN_PATH | LOADS_BY_UNKNOWN_PATH_OF_CODE_ON_DISK;
  if (byPath) loads |= other;
  else loads &= ~other & 255;
  return loads;
}

class FoundInFiles implements Value {
  constructor(
    readonly replacedMembers: Inline<Pinned<Vec<BuiltinId>>>,
    readonly openedHolders: Inline<Pinned<Vec<BuiltinId>>>,
    readonly namesAdded: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    public mocksAnyModule: boolean,
    public storesLoaderFunctions: boolean,
    public processReachesCodeOnItsPrototypes: boolean,
    public inspectsPrototypeChainOfProcess: boolean,
    public methodThatHandsOutGlobalObjectMayComeOut: boolean,
    public canComeByHookOfInstanceof: boolean,
    readonly handBuiltinsToHooksOfInstanceof: Inline<Pinned<Vec<FileId>>>,
    readonly askForNamesThatAreNotListed: Inline<Pinned<Vec<FileId>>>,
    readonly withImportedReplacements: Inline<Pinned<Vec<FileId>>>,
    public anyModuleLoadsAgain: boolean,
    public loadsByUnknown: LoadsByUnknown,
    public namesWorkerConstructor: boolean,
    public handsWorkerConstructorOn: boolean,
    public startsWorkerOutOfSight: boolean,
  ) {}

  become(this: Pinned<FoundInFiles>, other: FoundInFiles): void {
    this.replacedMembers.become(other.replacedMembers);
    this.openedHolders.become(other.openedHolders);
    this.namesAdded.become(other.namesAdded);
    this.mocksAnyModule = other.mocksAnyModule;
    this.storesLoaderFunctions = other.storesLoaderFunctions;
    this.processReachesCodeOnItsPrototypes = other.processReachesCodeOnItsPrototypes;
    this.inspectsPrototypeChainOfProcess = other.inspectsPrototypeChainOfProcess;
    this.methodThatHandsOutGlobalObjectMayComeOut = other.methodThatHandsOutGlobalObjectMayComeOut;
    this.canComeByHookOfInstanceof = other.canComeByHookOfInstanceof;
    this.handBuiltinsToHooksOfInstanceof.become(other.handBuiltinsToHooksOfInstanceof);
    this.askForNamesThatAreNotListed.become(other.askForNamesThatAreNotListed);
    this.withImportedReplacements.become(other.withImportedReplacements);
    this.anyModuleLoadsAgain = other.anyModuleLoadsAgain;
    this.loadsByUnknown = other.loadsByUnknown;
    this.namesWorkerConstructor = other.namesWorkerConstructor;
    this.handsWorkerConstructorOn = other.handsWorkerConstructorOn;
    this.startsWorkerOutOfSight = other.startsWorkerOutOfSight;
  }

  static default(): Pinned<FoundInFiles> {
    "use inline";
    return new FoundInFiles(
      /* replacedMembers */ new Vec<BuiltinId>(),
      /* openedHolders */ new Vec<BuiltinId>(),
      /* namesAdded */ new Vec<[BuiltinId, u32]>(),
      /* mocksAnyModule */ false,
      /* storesLoaderFunctions */ false,
      /* processReachesCodeOnItsPrototypes */ false,
      /* inspectsPrototypeChainOfProcess */ false,
      /* methodThatHandsOutGlobalObjectMayComeOut */ false,
      /* canComeByHookOfInstanceof */ false,
      /* handBuiltinsToHooksOfInstanceof */ new Vec<u32>(),
      /* askForNamesThatAreNotListed */ new Vec<u32>(),
      /* withImportedReplacements */ new Vec<u32>(),
      /* anyModuleLoadsAgain */ false,
      /* loadsByUnknown */ internalBitFlagsDefault(),
      /* namesWorkerConstructor */ false,
      /* handsWorkerConstructorOn */ false,
      /* startsWorkerOutOfSight */ false,
    );
  }

  noteFileWithoutPayload(this: Pinned<FoundInFiles>): void {
    const x = pinned(this.replacedMembers.taken());
    const x2 = pinned(this.openedHolders.taken());
    const x3 = pinned(this.namesAdded.taken());
    const x4 = pinned(this.handBuiltinsToHooksOfInstanceof.taken());
    const x5 = pinned(this.askForNamesThatAreNotListed.taken());
    const x6 = pinned(this.withImportedReplacements.taken());
    this.become(
      new FoundInFiles(
        /* replacedMembers */ x.moved(),
        /* openedHolders */ x2.moved(),
        /* namesAdded */ x3.moved(),
        /* mocksAnyModule */ true,
        /* storesLoaderFunctions */ true,
        /* processReachesCodeOnItsPrototypes */ true,
        /* inspectsPrototypeChainOfProcess */ true,
        /* methodThatHandsOutGlobalObjectMayComeOut */ true,
        /* canComeByHookOfInstanceof */ true,
        /* handBuiltinsToHooksOfInstanceof */ x4.moved(),
        /* askForNamesThatAreNotListed */ x5.moved(),
        /* withImportedReplacements */ x6.moved(),
        /* anyModuleLoadsAgain */ true,
        /* loadsByUnknown */ 7,
        /* namesWorkerConstructor */ true,
        /* handsWorkerConstructorOn */ true,
        /* startsWorkerOutOfSight */ true,
      ),
    );
  }

  lookAt(this: Pinned<FoundInFiles>, input: LookInput, file: FileId): void {
    const files = input.files;
    const source = parsedSource(files, file);
    if (source === null) {
      this.noteFileWithoutPayload();
      return;
    }
    const { builtins, contents } = source;
    this.namesAdded.add(builtins.namesAdded);
    if (input.isTestRun && input.whose[file] !== WhoseFile.OfProduct) {
      this.replacedMembers.add(builtins.replacedMembers);
      this.openedHolders.add(builtins.openedHolders);
      const ofRun = source.ofRun;
      const all: Lasting<FoundInTexts[]> = [ofRun.inTextsWritten, ofRun.inTextsHandedOn];
      for (const texts of all) {
        this.replacedMembers.add(texts.replacedMembers.all());
        this.openedHolders.add(texts.openedHolders.all());
        this.namesAdded.add(texts.namesAdded.all());
      }
    }
    const storesLoaderFunctions = builtins.storesLoaderFunctions;
    const mocksAnyModule = builtins.handsMockOn || mocksModuleThatItDoesNotSpell(files, file);
    const anyModuleLoadsAgain =
      !input.isTestRun && (builtins.keysTakenOutOfModuleCache.length !== 0 || builtins.losesSightOfModuleCache || builtins.resetsModules);
    const names = contents.names;
    const loadsThroughImportedLoaders = resolveLoadsThroughImportedLoaders(files, file);
    let loadsByUnknown: LoadsByUnknown;
    if (loadsThroughImportedLoaders) {
      loadsByUnknown = 7;
    } else {
      const loads = newLoadsByUnknown(names.loadsByUnknownName, names.loadsByUnknownPath);
      if (file < input.rejectsUncompiledCode.length && input.rejectsUncompiledCode[file]) {
        loadsByUnknown = loads & (~LOADS_BY_UNKNOWN_PATH_OF_CODE_ON_DISK & 255);
      } else {
        loadsByUnknown = loads;
      }
    }
    const handsBuiltinsToHooksOfInstanceof = builtins.handsBuiltinsToHooksOfInstanceof();
    const namesAskedForThatAreNotListed = builtins.namesAskedForThatAreNotListed().length === 0;
    const x = builtins.importedReplacements.length === 0;
    this.append(
      new FoundInFiles(
        /* replacedMembers */ new Vec<BuiltinId>(),
        /* openedHolders */ new Vec<BuiltinId>(),
        /* namesAdded */ new Vec<[BuiltinId, u32]>(),
        mocksAnyModule,
        storesLoaderFunctions,
        builtins.processReachesCodeOnItsPrototypes,
        builtins.inspectsPrototypeChainOfProcess,
        builtins.methodThatHandsOutGlobalObjectMayComeOut,
        builtins.canComeByHookOfInstanceof,
        /* handBuiltinsToHooksOfInstanceof */ handsBuiltinsToHooksOfInstanceof ? vecOf<u32>([file]) : new Vec<u32>(),
        /* askForNamesThatAreNotListed */ namesAskedForThatAreNotListed ? new Vec<u32>() : vecOf<u32>([file]),
        /* withImportedReplacements */ x ? new Vec<u32>() : vecOf<u32>([file]),
        anyModuleLoadsAgain,
        loadsByUnknown,
        contents.namesWorkerConstructor,
        contents.handsWorkerConstructorOn,
        contents.startsWorkerOutOfSight,
      ),
    );
  }

  append(this: Pinned<FoundInFiles>, following: Pinned<FoundInFiles>): void {
    this.replacedMembers.add(following.replacedMembers.all());
    following.replacedMembers.length = 0;
    this.openedHolders.add(following.openedHolders.all());
    following.openedHolders.length = 0;
    this.namesAdded.add(following.namesAdded.all());
    following.namesAdded.length = 0;
    this.mocksAnyModule ||= following.mocksAnyModule;
    this.storesLoaderFunctions ||= following.storesLoaderFunctions;
    this.processReachesCodeOnItsPrototypes ||= following.processReachesCodeOnItsPrototypes;
    this.inspectsPrototypeChainOfProcess ||= following.inspectsPrototypeChainOfProcess;
    this.methodThatHandsOutGlobalObjectMayComeOut ||= following.methodThatHandsOutGlobalObjectMayComeOut;
    this.canComeByHookOfInstanceof ||= following.canComeByHookOfInstanceof;
    this.handBuiltinsToHooksOfInstanceof.add(following.handBuiltinsToHooksOfInstanceof.all());
    following.handBuiltinsToHooksOfInstanceof.length = 0;
    this.askForNamesThatAreNotListed.add(following.askForNamesThatAreNotListed.all());
    following.askForNamesThatAreNotListed.length = 0;
    this.withImportedReplacements.add(following.withImportedReplacements.all());
    following.withImportedReplacements.length = 0;
    this.anyModuleLoadsAgain ||= following.anyModuleLoadsAgain;
    this.loadsByUnknown |= following.loadsByUnknown;
    this.namesWorkerConstructor ||= following.namesWorkerConstructor;
    this.handsWorkerConstructorOn ||= following.handsWorkerConstructorOn;
    this.startsWorkerOutOfSight ||= following.startsWorkerOutOfSight;
  }
}

const MOST_DECLARATIONS_FOLLOWED: u32 = 8;

/** `value` is an imported name, or a member of one. */
function mayImportReadThis(files: Files, file: FileId, value: ExprId): boolean {
  const hir = files.hir(file);
  const key = fileInMemberKey(hir, value);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return mayNameReadThis(files, file, value, MOST_DECLARATIONS_FOLLOWED);
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const module = resolveName(files, file, fileInSkipTypeAssertions(hir, object));
  const export_ = module !== null ? files.moduleExport(module, name) : null;
  const target = export_ !== null ? files.resolveAlias(export_) : null;
  return target !== null && mayDeclarationReadThis(files, target, MOST_DECLARATIONS_FOLLOWED);
}

function resolveName(files: Files, file: FileId, name: ExprId): Sym | null {
  const binding = files.bound(file).binding(name);
  if (binding.kind === BindingTag.Symbol) return files.resolveAlias(new Sym(file, binding.value));
  return null;
}

function mayNameReadThis(files: Files, file: FileId, name: ExprId, most: u32): boolean {
  "use inline";
  const target = resolveName(files, file, name);
  return target !== null && (most === 0 || mayDeclarationReadThis(files, target, (most - 1) >>> 0));
}

function mayDeclarationReadThis(files: Files, target: Sym, most: u32): boolean {
  const file = target.file;
  const hir = files.hir(file);
  const bound = files.bound(file);
  return bound.symbol(target.id).decls.some(x => {
    const f = (given: Decl): boolean => {
      let value: ExprId;
      switch (given.kind) {
        case DeclKind.Fn: {
          const function_ = given.value;
          return mayFunctionReadThis(files, file, function_);
        }
        case DeclKind.Var: {
          const pattern = given.value;
          const item = bound.patParent[pattern];
          if (item.kind === PatParentKind.Var) {
            const variable = item.value;
            value = hir.varDecls[variable].init;
          } else {
            return true;
          }
          break;
        }
        case DeclKind.ExportExpr: {
          const statement = given.value;
          const kind = hir.stmts[statement].kind;
          if (kind.kind === StmtKindTag.ExportDefault) value = kind.value;
          else return true;
          break;
        }
        default:
          return false;
      }
      if (exprIdIsNone(value)) return false;
      const name = fileInSkipTypeAssertions(hir, value);
      const kind = hir.exprs[name].kind;
      switch (kind.kind) {
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          return mayFunctionReadThis(files, file, function_);
        }
        case ExprKindTag.Ident:
          return mayNameReadThis(files, file, name, most);
        case ExprKindTag.Call: {
          const call = kind.value;
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [from, to] = range;
          let found: boolean = false;
          for (let i = from; i < to; i++) {
            const operand = exprIdFrom(ids[i]);
            const operand2 = fileInSkipTypeAssertions(hir, operand);
            const kind = hir.exprs[operand2].kind;
            const holds =
              kind.kind === ExprKindTag.Fn
                ? mayFunctionReadThis(files, file, kind.value)
                : kind.kind === ExprKindTag.Ident
                  ? mayNameReadThis(files, file, operand2, most)
                  : false;
            if (holds) {
              found = true;
              break;
            }
          }
          return found;
        }
        case ExprKindTag.Class:
          return false;
        default:
          return true;
      }
    };
    return f(x);
  });
}

function mayFunctionReadThis(files: Files, file: FileId, function_: FnId): boolean {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const compiled = filesCompiled(files, file);
  if (compiled === null) return true;
  const jsxTakesThis = compiled.analysis.jsxTakesThis();
  const hasEval = (): boolean => {
    const flags = bound.functionFlags(function_);
    return (flags & FUNCTION_FLAGS_HAS_DIRECT_EVAL) !== 0;
  };
  return (
    fileInRuntimeFunctionKind(hir, function_) !== FnKind.Arrow &&
    (bound.fns[function_].containsThis || hasEval() || evaluatesOwnThis(hir, function_, jsxTakesThis))
  );
}

function objectHeldAt(place: BuiltinId): BuiltinId {
  "use inline";
  if (hasFlag(place, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return BuiltinId.GlobalThis;
  return canonicalId(place);
}

function comesWithHolder(holder: BuiltinId, member: BuiltinId): boolean {
  "use inline";
  const entry = lookupEntry(member);
  const isCheap = entry.mutability === Mutability.ConstantUnlessWritten;
  return entry.mutability !== Mutability.ChangesOnItsOwn && entry.scope === Scope.Realm && (isCheap || holder !== BuiltinId.GlobalThis);
}

function isLockedPrototype(member: BuiltinId): boolean {
  "use inline";
  const entry = lookupEntry(member);
  return entry.kind === BuiltinKind.Prototype && entry.mutability === Mutability.AlwaysLocked;
}

function leadsFromPrototypeToItsClass(place: BuiltinId, object: BuiltinId): boolean {
  const holderOf2 = (id: BuiltinId): BuiltinId | null => {
    const holder = lookupEntry(id).holder;
    return holder !== null ? canonicalId(holder) : null;
  };
  const holder = holderOf2(place);
  return holder !== null && lookupEntry(holder).kind === BuiltinKind.Prototype && holderOf2(holder) === object;
}

function mayBeTakenForConstant(place: BuiltinId): boolean {
  const isLocked = (id: BuiltinId): boolean => lookupEntry(id).mutability === Mutability.AlwaysLocked;
  const entry = lookupEntry(place);
  return entry.mutability !== Mutability.ChangesOnItsOwn || (entry.holder !== null && isLocked(entry.holder));
}

class ReplacedPlaces implements Value {
  constructor(
    readonly isListed: Inline<Pinned<Vec<boolean>>>,
    readonly pending: Inline<Pinned<Vec<BuiltinId>>>,
  ) {}

  static new(): Pinned<ReplacedPlaces> {
    "use inline";
    return new ReplacedPlaces(vecOf(filled(BUILTIN_ID_COUNT, false)), new Vec<BuiltinId>());
  }

  add(this: Pinned<ReplacedPlaces>, place: BuiltinId): void {
    "use inline";
    const old = this.isListed.room[place];
    this.isListed.room[place] = true;
    if (!old) this.pending.push(place);
  }

  addMembersOf(this: Pinned<ReplacedPlaces>, holder: BuiltinId): void {
    const object = objectHeldAt(holder);
    for (const member of members(object)) if (comesWithHolder(object, member) && !isLockedPrototype(member)) this.add(member);
  }

  addWhatLooksUp(this: Pinned<ReplacedPlaces>, place: BuiltinId): void {
    const holderOf2 = (id: BuiltinId): BuiltinId | null => {
      const holder = lookupEntry(id).holder;
      return holder !== null ? canonicalId(holder) : null;
    };
    const holder = holderOf2(place);
    const class_ = holder !== null ? (lookupEntry(holder).kind === BuiltinKind.Prototype ? holderOf2(holder) : holder) : null;
    const all: Lasting<BuiltinId[]> = class_ !== null ? members(class_) : [];
    for (const member of all) if (hasFlag(member, BUILTIN_FLAGS_REQUIRES_HOLDER_AS_THIS)) this.add(member);
  }

  addMembersTransitively(this: Pinned<ReplacedPlaces>): void {
    while (this.pending.length > 0) {
      const place = this.pending.pop();
      this.addWhatLooksUp(place);
      const object = objectHeldAt(place);
      if (object !== place) {
        if (!leadsFromPrototypeToItsClass(place, object)) this.add(object);
        continue;
      }
      for (const member of members(object)) if (comesWithHolder(object, member)) this.add(member);
    }
  }

  finish(this: Pinned<ReplacedPlaces>, given: Lasting<u32[]>): Lasting<u32[]> {
    const all = pinned(new Vec<u32>());
    for (let word = 0; word < BUILTIN_ID_COUNT; word++) {
      const place = builtinIdFromWire(word);
      if (place === null) continue;
      if (!this.isListed.room[place]) continue;
      if (!(mayBeTakenForConstant(place) || !(searchBy(given, x => orderOf(x, place)) instanceof ThrownUsize))) continue;
      all.push(place);
    }
    return all.all();
  }
}

function listReplacedBuiltins(given: Lasting<u32[]>, replaced: Lasting<BuiltinId[]>, opened: Lasting<BuiltinId[]>): Lasting<u32[]> {
  const places = ReplacedPlaces.new();
  for (const number of given) {
    const place = builtinIdFromWire(number);
    if (place !== null) places.add(place);
  }
  for (const place of replaced) places.add(place);
  for (const holder of opened) places.addMembersOf(holder);
  places.addMembersTransitively();
  return places.finish(given);
}

const LOADS_BY_UNKNOWN_NAME: LoadsByUnknown = 1 << 0;
const LOADS_BY_UNKNOWN_PATH: LoadsByUnknown = 1 << 1;
const LOADS_BY_UNKNOWN_PATH_OF_CODE_ON_DISK: LoadsByUnknown = 1 << 2;

function embedsAddonAsFile(files: Files): boolean {
  return files.codeGraph.compiledFiles.some(x => {
    const compiledModule = filesCompiled(files, x);
    const askedFor = compiledModule !== null ? hostLoaderKind(compiledModule.loader) : null;
    return (
      askedFor !== null &&
      equalsHostLoaderKind(askedFor, { kind: HostLoaderKindTag.Loader, value: Loader.File }) &&
      loaderByName(files.module(x).path.pretty) === Loader.Napi
    );
  });
}

function sortNamesAdded(names: Pinned<Vec<[BuiltinId, SemaAtom]>>, files: Files): void {
  const atoms = files.atoms;
  sharedSortUnstableBy<[BuiltinId, SemaAtom]>(names.all(), (left, right) => {
    const byName = (): int => orderOfBytes(atoms.bytes(left[1]), atoms.bytes(right[1]));
    const order = builtinIdCmp(left[0], right[0]);
    return order !== 0 ? order : byName();
  });
  names.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
}

export function collectProgramContents(input: Pinned<ContentsInput>): Pinned<ProgramContents> {
  const { files, options, foundEntryPoints, followedWorkers, isEveryTextAsked, builtinNames, platform, inParallel } = input;
  const isTestRun = options.load.runsTests && !options.aot.checksOnly;
  const runInput = new RunInput(files, options, /* replacedBuiltins */ [], inParallel);
  const whoseFiles = isTestRun ? findWhoseFiles(runInput) : null;
  const whose: Lasting<WhoseFile[]> = whoseFiles !== null ? whoseFiles[0].all() : [];
  const rejectsUncompiledCode: Lasting<boolean[]> = whoseFiles !== null ? whoseFiles[1].all() : [];
  const lookInput = new LookInput(files, isTestRun, whose, rejectsUncompiledCode);
  const count = Math.trunc((files.codeGraph.compiledFiles.length + FILES_LOOKED_AT_IN_A_RUN - 1) / FILES_LOOKED_AT_IN_A_RUN);
  const runs = pinned(new Vec<[Lasting<u32[]>, Pinned<FoundInFiles>]>());
  runs.reserve(count);
  for (let i = 0; i < count; i++) {
    const from = i * FILES_LOOKED_AT_IN_A_RUN;
    const to = Math.min(i * FILES_LOOKED_AT_IN_A_RUN + FILES_LOOKED_AT_IN_A_RUN, files.codeGraph.compiledFiles.length);
    const run = subarray(files.codeGraph.compiledFiles, from, to);
    runs.push([run, FoundInFiles.default()]);
  }
  forEachMut<[Lasting<FileId[]>, Pinned<FoundInFiles>]>(runs.all(), inParallel, given => {
    const found = given.value[1];
    for (const file of given.value[0]) found.lookAt(lookInput, file);
  });
  const all = FoundInFiles.default();
  for (const run of runs.all()) all.append(run[1]);
  // Whether the program can lay code above `process` under a name that native code asks it for stands in the
  // text of its files. They are read only where nothing else has settled what follows from it.
  if (!all.processReachesCodeOnItsPrototypes && !options.canLoadCodeAtRunTime()) {
    const count = Math.trunc((files.codeGraph.compiledFiles.length + FILES_LOOKED_AT_IN_A_RUN - 1) / FILES_LOOKED_AT_IN_A_RUN);
    const runs = pinned(new Vec<[Lasting<u32[]>, boolean]>());
    runs.reserve(count);
    for (let i = 0; i < count; i++) {
      const from = i * FILES_LOOKED_AT_IN_A_RUN;
      const to = Math.min(i * FILES_LOOKED_AT_IN_A_RUN + FILES_LOOKED_AT_IN_A_RUN, files.codeGraph.compiledFiles.length);
      const run = subarray(files.codeGraph.compiledFiles, from, to);
      runs.push([run, false]);
    }
    forEachMut<[Lasting<FileId[]>, boolean]>(runs.all(), inParallel, given => {
      const next = given.value[0].some(x => {
        const hir = files.hir(x);
        const folded = filesAnalysis(files, x).decisions;
        return canLayKeyThatNativeCodeAsksOfProcess(hir, folded, builtinNames, platform);
      });
      given.value = [given.value[0], next];
    });
    all.processReachesCodeOnItsPrototypes = runs.all().some(x => x[1]);
  }
  let unseenCodeMayRun: boolean = options.canLoadCodeAtRunTime() || options.aot.loadsCodeFromDisk || all.loadsByUnknown !== 0;
  if (!unseenCodeMayRun) {
    const found = files.codeGraph.compiledFiles.some(item => {
      const compiledModule = filesCompiled(files, item);
      const askedFor = compiledModule !== null ? compiledModule.loader : null;
      const holds =
        loaderByName(files.module(item).path.pretty) === Loader.Napi ||
        isSomeAnd(askedFor !== null ? hostLoaderKind(askedFor) : null, hostLoaderKind2 =>
          equalsHostLoaderKind(hostLoaderKind2, { kind: HostLoaderKindTag.Loader, value: Loader.Napi }),
        );
      return holds || isSomeAnd(parsedSource(files, item), parsedSource2 => parsedSource2.isCThatMayReachEngine);
    });
    unseenCodeMayRun = found;
  }
  if (all.canComeByHookOfInstanceof || unseenCodeMayRun || !isEveryTextAsked) {
    for (const file of all.handBuiltinsToHooksOfInstanceof.all()) {
      const source = parsedSource(files, file);
      if (source === null) continue;
      source.builtins.noteThatHooksOfInstanceofMayExist();
      const other = newLoadsByUnknown(source.builtins.getLoadsUnknownModules(), source.builtins.getHandsOnLoaderOfPaths());
      all.loadsByUnknown |= other;
    }
  }
  for (const file of all.withImportedReplacements.taken().all()) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    if (!source.builtins.importedReplacements.some(x => mayImportReadThis(files, file, x[1]))) continue;
    const [replaced, opened, storesLoaderFunctions] = source.builtins.exposeReceivers();
    all.replacedMembers.add(replaced);
    all.openedHolders.add(opened);
    all.storesLoaderFunctions ||= storesLoaderFunctions;
    const other = newLoadsByUnknown(source.builtins.getLoadsUnknownModules(), source.builtins.getHandsOnLoaderOfPaths());
    all.loadsByUnknown |= other;
  }
  const asking = pinned(all.askForNamesThatAreNotListed.taken());
  const addedThroughHelpers =
    asking.length === 0 ? pinned(new Vec<[BuiltinId, u32]>()) : pinned(listNamesThatTestsMayAdd(files, lookInput.whose));
  for (const file of asking.all()) {
    const source = parsedSource(files, file);
    if (source === null) continue;
    const isLaidAbove = ([, name]: [BuiltinId, SemaAtom]): boolean => {
      const builtinIds = all.namesAdded.all();
      const builtinIds2 = addedThroughHelpers.all();
      let found: boolean = false;
      outer2: {
        for (const builtinId of builtinIds) {
          if (builtinId[1] === name) {
            found = true;
            break outer2;
          }
        }
        for (const item of builtinIds2) {
          if (item[1] === name) {
            found = true;
            break outer2;
          }
        }
      }
      return found;
    };
    if (!source.builtins.namesAskedForThatAreNotListed().some(x => isLaidAbove(x))) continue;
    const [replaced, opened, storesLoaderFunctions] = source.builtins.noteThatTestsLayNamesAbove();
    all.replacedMembers.add(replaced);
    all.openedHolders.add(opened);
    all.storesLoaderFunctions ||= storesLoaderFunctions;
    const other = newLoadsByUnknown(source.builtins.getLoadsUnknownModules(), source.builtins.getHandsOnLoaderOfPaths());
    all.loadsByUnknown |= other;
  }
  const replacedBuiltins = listReplacedBuiltins(options.load.replacedBuiltins.all(), all.replacedMembers.all(), all.openedHolders.all());
  const run =
    whoseFiles !== null
      ? collectRunContents(new RunInput(runInput.files, runInput.options, replacedBuiltins, runInput.inParallel), whoseFiles)
      : RunContents.default();
  run.loaderFunctionsAnswerRequires = isTestRun && all.storesLoaderFunctions;
  all.namesAdded.add(run.namesAdded.all());
  sortNamesAdded(all.namesAdded, files);
  const fixedBuiltins = FixedBuiltins.default();
  if (isTestRun) {
    fixWhatEveryRunFoldsBy(replacedBuiltins, fixedBuiltins);
    for (const file of files.codeGraph.compiledFiles) {
      const source = parsedSource(files, file);
      if (source !== null) {
        source.builtins.unlock(run.membersWrittenAsReads);
        fixPlacesOnTheWay(source.builtins, fixedBuiltins);
      }
    }
  }
  return new ProgramContents(
    foundEntryPoints.moved(),
    followedWorkers.moved(),
    replacedBuiltins,
    all.namesAdded.moved(),
    all.mocksAnyModule || run.mocksAnyModule,
    all.storesLoaderFunctions,
    all.processReachesCodeOnItsPrototypes,
    all.inspectsPrototypeChainOfProcess,
    isTestRun ? run.loads.isEveryFile : all.anyModuleLoadsAgain,
    (all.loadsByUnknown & LOADS_BY_UNKNOWN_NAME) !== 0,
    (all.loadsByUnknown & LOADS_BY_UNKNOWN_PATH) !== 0,
    /* loadsCodeOnDiskByUnknownPath */ (all.loadsByUnknown & LOADS_BY_UNKNOWN_PATH_OF_CODE_ON_DISK) !== 0,
    embedsAddonAsFile(files),
    all.namesWorkerConstructor,
    all.handsWorkerConstructorOn,
    all.startsWorkerOutOfSight,
    run.moved(),
  );
}
