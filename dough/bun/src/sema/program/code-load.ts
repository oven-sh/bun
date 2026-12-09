"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { catchUp, subarray, u64 } from "dough";
import { DynCodeHostAsHost } from "../../ahead.ts";
import { BUN_JSC_LOGAOTPHASETIMES } from "../../bun-core/env-var.ts";
import { u8Hash } from "../../common/answers.ts";
import { OfBuf, OfBufAndU8, OfCowU8sAndU8, type OfUsize } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { type Interner, own_declaration } from "../atom.ts";
import { BoundInInArena } from "../bind/index.ts";
import type { FileAnalysis } from "../file-analysis.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import { type ExprId, ResolutionMode, fileInEmptyIn } from "../hir.ts";
import type { HostValue } from "../hir-from-data.ts";
import type { JsxMode } from "../import-sites/jsx.ts";
import type { DeclaredModuleType } from "../module-format.ts";
import {
  type FileId,
  Files,
  type Found,
  type Loaded,
  LoggedSteps,
  type Module,
  type ModuleWithTrees,
  NOT_NUMBERED,
  Parse,
  type Prefetch,
  Resolution,
  type RootFileNames,
  type SubTask,
  parallelLargestFirst,
} from "../program.ts";
import { eraseImportsNotFollowed } from "./code-barrels.ts";
import {
  type CodeView,
  type EntryPointsFound,
  FileRole,
  type HostLoader,
  type HostModuleId,
  type NamingLoad,
  fileRoleOfTree,
  hostLoaderHash,
} from "./code-graph.ts";
import type { LoadedCode } from "./code-imports.ts";
import { CodeFiles } from "./code-order.ts";
import { predictedTypeFiles, resolverOfGovernedModule } from "./code-types.ts";
import {
  CodeWalk,
  CopiesInSession,
  EntryUpdate,
  type OrderedFiles,
  WalkState,
  computePackageDepths,
  eraseSitesNothingAskedFor,
  importWhatIsRequired,
  orderFiles,
  shareCommonjsModules,
} from "./code-walk.ts";
import { Projects } from "./projects.ts";
import {
  type DynHost,
  ModuleDetection,
  type Options,
  ParseOptions,
  type Resolver,
  type SmallMemo,
  isDeclarationFileName,
  toPath,
} from "../resolve.ts";
import { type CodeFile, CodeImportKind } from "../resolve/code.ts";
import { type CodeHost, type DeclaredSideEffects, DeclaredSideEffectsKind, type EnclosingPackage } from "../resolve/code-host.ts";
import type { JsxSettings, TranspileSettings } from "../resolve/code/config.ts";
import { resolverDeclarationFileOf } from "../resolve/code/declarations.ts";
import type { CodeOptions } from "../resolve/code/options.ts";
import { resolverLoaderRequest } from "../resolve/code/search.ts";
import { newProjectResolvers, projectResolversAddLinksTo, projectResolversResolverFor } from "../resolve/project-resolvers.ts";
import type { Session } from "../session.ts";
import { ShardedMapOfBytes } from "../util.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

export class CompileInputs implements Value {
  constructor(
    public entryPoints: Lasting<Pinned<Buf>[]>,
    readonly findsEntryPoints: ((a: CodeView) => Pinned<EntryPointsFound>) | null,
    readonly code: Pinned<CodeOptions>,
    readonly fold: Pinned<FoldInputs>,
    readonly atoms: Pinned<Interner>,
  ) {}
}

export class CompileLoad implements Value {
  constructor(
    readonly host: CodeHost,
    readonly inputs: Pinned<CompileInputs>,
  ) {}
}

export function filesLoadForCompile(
  session: Pinned<Session>,
  host: CodeHost,
  options: Pinned<Options>,
  roots: RootFileNames,
  inputs: Pinned<CompileInputs>,
): Files {
  "use inline";
  const compile = new CompileLoad(host, inputs);
  return Files.loadWith(session, null, new DynCodeHostAsHost(host), options, roots, given => {}, compile);
}

export class CodeLoadContext implements Value {
  readonly hasModuleFormsAt: Inline<Lasting<boolean[]>, 1>;

  get hasModuleForms(): boolean {
    return this.hasModuleFormsAt[0];
  }

  set hasModuleForms(x: boolean) {
    this.hasModuleFormsAt[0] = x;
  }

  constructor(
    readonly session: Pinned<Session>,
    readonly host: CodeHost,
    readonly inputs: Pinned<CompileInputs>,
    readonly resolver: Pinned<Resolver>,
    readonly options: Pinned<Options>,
    readonly atoms: Pinned<Interner>,
    readonly projects: Inline<Pinned<Projects>>,
    readonly projectResolvers: SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>,
    readonly writtenEntryPoints: Inline<Pinned<Vec<CodeTarget>>>,
    readonly keysOfEntryPoints: Inline<Pinned<HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>>>,
    readonly foundEntryPoints: Inline<Pinned<GuardedBy<Pinned<Vec<CodeTarget>>, Vec<CodeTarget>>>>,
    readonly keysOfFoundEntryPoints: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>>,
          HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>
        >
      >
    >,
    readonly loadsThatNameEntryPoints: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, typeof OfBufAndU8>>,
          HashMap<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, typeof OfBufAndU8>
        >
      >
    >,
    readonly entryPointsLeftOut: Inline<
      Pinned<
        GuardedBy<Pinned<HashSet<[Pinned<Buf>, HostLoader], typeof OfBufAndU8>>, HashSet<[Pinned<Buf>, HostLoader], typeof OfBufAndU8>>
      >
    >,
    readonly guessesHeldBack: Inline<Pinned<GuardedBy2<[Pinned<Vec<Pinned<Buf>>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>]>>>,
    readonly areGuessesOut: Inline<Pinned<GuardedBy2<boolean>>>,
    readonly entryPointsThatRunFirst: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly filesWithModuleForm: Inline<Pinned<GuardedBy<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>>>,
    hasModuleForms: boolean,
    readonly filesRequiredByUnknownNames: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Pinned<Vec<CodeFile>>, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Pinned<Vec<CodeFile>>, typeof OfBuf>
        >
      >
    >,
    readonly isCaseSensitive: boolean,
  ) {
    this.hasModuleFormsAt = [hasModuleForms];
  }

  answerTypesQuestion(
    this: Pinned<CodeLoadContext>,
    key: LoadKey,
    parsed: Pinned<ParsedCodeFile>,
  ): [Pinned<Loaded>, Pinned<LoadedCode>, DynAny | null] {
    const { parse, specifiesEsm, code, payload } = parsed;
    const loaded = pinned(
      Files.loadParsed(
        new DynCodeHostAsHost(this.host),
        this.resolver,
        this.options,
        this.atoms,
        key.path,
        false,
        specifiesEsm,
        parse,
        [this, code],
        given => {},
      ),
    );
    const declaration = this.findOwnDeclaration(key, loaded);
    if (declaration !== null) loaded.imports.push(declaration.copy());
    return [loaded, code, payload];
  }

  answerTypesQuestionInTypesProgram(
    this: Pinned<CodeLoadContext>,
    key: LoadKey,
    loaded: Pinned<Loaded>,
    code: Pinned<LoadedCode>,
  ): [Pinned<Loaded>, Pinned<LoadedCode>] {
    const module = loaded.module;
    const trees = module.trees;
    const noTree = fileInEmptyIn(trees.hir.lazy.session);
    trees.hir.swapWith(noTree);
    const oldEmptyIn = BoundInInArena.emptyIn();
    trees.bound.swapWith(oldEmptyIn);
    const parse = new Parse(noTree, oldEmptyIn, false);
    code.typesAnswers.length = 0;
    code.isInTypesProgram = true;
    const parsed = pinned(new ParsedCodeFile(parse, module.module.specifiesEsm, code, /* payload */ null));
    const [loaded2, code2]: [Pinned<Loaded>, Pinned<LoadedCode>, DynAny | null] = this.answerTypesQuestion(key, parsed);
    return [loaded2, code2];
  }

  findOwnDeclaration(this: Pinned<CodeLoadContext>, key: LoadKey, loaded: Pinned<Loaded>): Pinned<Resolution> | null {
    if (loaded.module.module.role !== FileRole.Inferred) return null;
    const x = key.loader === 0;
    let path: Bytes;
    if (x) {
      const declarationFile = resolverDeclarationFileOf(this.resolver, key.path);
      if (declarationFile === null) return null;
      path = declarationFile;
    } else if (!x && this.isInPlaceOfTypedFile(key)) {
      path = key.path;
    } else {
      return null;
    }
    return new Resolution(
      /* spec */ own_declaration,
      ResolutionMode.None,
      path,
      NOT_NUMBERED,
      /* shouldAddFile */ true,
      /* increasesDepth */ false,
      /* packageId */ null,
      /* isImportable */ true,
      /* unsupportedExtension */ null,
    );
  }

  static new(session: Pinned<Session>, resolver: Pinned<Resolver>, options: Pinned<Options>, compile: CompileLoad): CodeLoadContext {
    const all = compile.inputs.entryPoints;
    const entryPoints = pinned(new Vec<CodeTarget>());
    entryPoints.reserve(all.length);
    for (const item of all) {
      const request = resolverLoaderRequest(resolver, item.bytes(), CodeImportKind.EntryPoint, null, null);
      entryPoints.push(CodeTarget.ofPath(resolver.keep(item.bytes()), compile.host.loaderOf(request)));
    }
    const isCaseSensitive = compile.host.isCaseSensitive();
    const codeTargets = entryPoints.all();
    const set = pinned(HashSet.default2<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>(OfCowU8sAndU8));
    for (const codeTarget of codeTargets) set.insert([toPath(codeTarget.key.path, isCaseSensitive), codeTarget.key.loader]);
    const bufs = compile.inputs.code.entryPointsThatRunFirst.all();
    const set2 = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const buf of bufs) {
      const path = toPath(buf.bytes(), isCaseSensitive);
      const value: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      set2.insert(value);
    }
    const atoms = compile.inputs.atoms;
    const projects = pinned(Projects.new(session));
    const projectResolvers = newProjectResolvers();
    const foundEntryPoints = GuardedBy.new<Pinned<Vec<CodeTarget>>, Vec<CodeTarget>>(new Vec<CodeTarget>());
    const keysOfFoundEntryPoints = GuardedBy.new<
      Pinned<HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>>,
      HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>
    >(HashSet.default2(OfCowU8sAndU8));
    const loadsThatNameEntryPoints = GuardedBy.new<
      Pinned<HashMap<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, typeof OfBufAndU8>>,
      HashMap<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, typeof OfBufAndU8>
    >(HashMap.default2(OfBufAndU8));
    const entryPointsLeftOut = GuardedBy.new<
      Pinned<HashSet<[Pinned<Buf>, HostLoader], typeof OfBufAndU8>>,
      HashSet<[Pinned<Buf>, HostLoader], typeof OfBufAndU8>
    >(HashSet.default2(OfBufAndU8));
    const guessesHeldBack = GuardedBy2.new<[Pinned<Vec<Pinned<Buf>>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>]>([
      new Vec<Pinned<Buf>>(),
      HashSet.default2(OfBuf),
    ]);
    const areGuessesOut = GuardedBy2.new<boolean>(false);
    const filesWithModuleForm = GuardedBy.new<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>(
      HashSet.default2(OfBuf),
    );
    const filesRequiredByUnknownNames = GuardedBy.new<
      Pinned<HashMap<Pinned<Buf>, Pinned<Vec<CodeFile>>, typeof OfBuf>>,
      HashMap<Pinned<Buf>, Pinned<Vec<CodeFile>>, typeof OfBuf>
    >(HashMap.default2(OfBuf));
    return new CodeLoadContext(
      session,
      compile.host,
      compile.inputs,
      resolver,
      options,
      atoms,
      projects.moved(),
      projectResolvers,
      entryPoints.moved(),
      /* keysOfEntryPoints */ set.moved(),
      foundEntryPoints.moved(),
      keysOfFoundEntryPoints.moved(),
      loadsThatNameEntryPoints.moved(),
      entryPointsLeftOut.moved(),
      guessesHeldBack.moved(),
      areGuessesOut.moved(),
      /* entryPointsThatRunFirst */ set2.moved(),
      filesWithModuleForm.moved(),
      /* hasModuleForms */ false,
      filesRequiredByUnknownNames.moved(),
      isCaseSensitive,
    );
  }

  isInPlaceOfTypedFile(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    "use inline";
    return key.loader !== 0 && this.host.loaderOfCodeInPlaceOfTypedFile(key.path) === key.loader;
  }

  typesFileParseOptions(this: Pinned<CodeLoadContext>, path: Bytes): ParseOptions {
    if (isDeclarationFileName(path)) {
      const base = this.options.forParsing();
      return new ParseOptions(
        base.experimentalDecorators,
        base.moduleDetection,
        base.writtenModuleDetection,
        base.jsxImportsItsFactory,
        base.keepsLibraryText,
        base.keepsComments,
        /* readsAsBunRun */ true,
        base.bind,
      );
    }
    const project = this.projects.governing(this, path);
    const base = (project ?? this.options).forParsing();
    return new ParseOptions(
      base.experimentalDecorators,
      ModuleDetection.Force,
      base.writtenModuleDetection,
      base.jsxImportsItsFactory,
      base.keepsLibraryText,
      base.keepsComments,
      /* readsAsBunRun */ true,
      base.bind,
    );
  }

  typesQuestion(
    this: Pinned<CodeLoadContext>,
    role: FileRole,
    path: Bytes,
    code: Pinned<LoadedCode> | null,
    current: TypesQuestion,
  ): TypesQuestion {
    if (current.project !== null || role === FileRole.TypesOnly) return current;
    const governing =
      code !== null && code.analyzed.isAotSource
        ? this.projects.governingAotSource(this, path)
        : code !== null && (role as FileRole) === FileRole.Checked
          ? this.projects.governingCheckedCode(this, path)
          : code !== null
            ? this.projects.governingCode(this, path)
            : this.projects.governing(this, path);
    if (governing !== null)
      return new TypesQuestion(projectResolversResolverFor(this.projectResolvers, this.resolver, governing), path, governing);
    return current;
  }

  static finish(build: Pinned<CodeLoadContext> | null): void {
    "use inline";
    if (build !== null) projectResolversAddLinksTo(build.projectResolvers, build.resolver);
  }

  entryPoints(this: Pinned<CodeLoadContext>): Vec<CodeTarget> {
    using found = this.foundEntryPoints.lock();
    const all = this.writtenEntryPoints.all();
    const codeTargets = found.unsynchronizedValue.all();
    const vec = pinned(new Vec<CodeTarget>());
    vec.add(all);
    vec.add(codeTargets);
    return vec.moved();
  }

  entryPointCount(this: Pinned<CodeLoadContext>): usize {
    const x = this.writtenEntryPoints.length;
    using made = this.foundEntryPoints.lock();
    return x + made.unsynchronizedValue.length;
  }

  isEntryPoint(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    const key2 = toPath(key.path, this.isCaseSensitive);
    const key3 = key.loader;
    let kept: Pinned<
      GuardedBy<
        Pinned<HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>>,
        HashSet<[Cow<Bytes, Pinned<Buf>>, HostLoader], typeof OfCowU8sAndU8>
      >
    > | null = null;
    try {
      const state = fxBuildHasherBuildHasher();
      const all = cowDeref_U8s(key2);
      state.writeUsize(all.length);
      state.write(all);
      hostLoaderHash(key3, state);
      let holds: boolean =
        this.keysOfEntryPoints.places.find(state.finish(), i => {
          const item = this.keysOfEntryPoints.all.room[i];
          return isSame(cowDeref_U8s(item[0]), cowDeref_U8s(key2)) && item[1] === key3;
        }) !== null;
      if (!holds) {
        const made = this.keysOfFoundEntryPoints.lock();
        kept = made;
        const state = fxBuildHasherBuildHasher();
        const all = cowDeref_U8s(key2);
        state.writeUsize(all.length);
        state.write(all);
        hostLoaderHash(key3, state);
        holds =
          made.unsynchronizedValue.places.find(state.finish(), i => {
            const item = made.unsynchronizedValue.all.room[i];
            return isSame(cowDeref_U8s(item[0]), cowDeref_U8s(key2)) && item[1] === key3;
          }) !== null;
      }
      return holds;
    } finally {
      if (kept !== null) kept.drop();
    }
  }

  addEntryPoint(this: Pinned<CodeLoadContext>, path: Bytes): CodeTarget | null {
    const resolver = this.resolver;
    const request = resolverLoaderRequest(resolver, path, CodeImportKind.EntryPoint, null, null);
    const target = CodeTarget.ofPath(resolver.keep(path), this.host.loaderOf(request));
    if (this.isEntryPoint(target.key) || this.isLeftOut(target.key)) return null;
    const cow = toPath(target.key.path, this.isCaseSensitive);
    {
      using made = this.keysOfFoundEntryPoints.lock();
      made.unsynchronizedValue.insert([cow, target.key.loader]);
    }
    using made = this.foundEntryPoints.lock();
    made.unsynchronizedValue.push(target);
    return target;
  }

  isEntryPointByAnotherLoader(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    if (key.loader === 0) return false;
    const path = toPath(key.path, this.isCaseSensitive);
    const room = pinned(new Iter<[Cow<Bytes, Pinned<Buf>>, HostLoader]>(this.keysOfEntryPoints.all.all(), 0));
    const iterator: Pinned<Iter<[Cow<Bytes, Pinned<Buf>>, HostLoader]>> = room;
    let found: boolean = false;
    for (let next: [Cow<Bytes, Pinned<Buf>>, HostLoader] | null = iterator.next(); next !== null; next = iterator.next()) {
      if (isSame(cowDeref_U8s(next[0]), cowDeref_U8s(path))) {
        found = true;
        break;
      }
    }
    if (found) return true;
    using made = this.keysOfFoundEntryPoints.lock();
    const room2 = pinned(new Iter<[Cow<Bytes, Pinned<Buf>>, HostLoader]>(made.unsynchronizedValue.all.all(), 0));
    const iterator2: Pinned<Iter<[Cow<Bytes, Pinned<Buf>>, HostLoader]>> = room2;
    let holds: boolean = false;
    for (let next: [Cow<Bytes, Pinned<Buf>>, HostLoader] | null = iterator2.next(); next !== null; next = iterator2.next()) {
      if (isSame(cowDeref_U8s(next[0]), cowDeref_U8s(path))) {
        holds = true;
        break;
      }
    }
    return holds;
  }

  static resolverOfModule(
    build: Pinned<CodeLoadContext> | null,
    program: Pinned<Resolver>,
    module: Pinned<Module>,
  ): [Pinned<Resolver>, Bytes] {
    "use inline";
    if (build !== null) return resolverOfGovernedModule(build.projectResolvers, program, module);
    return program.redirectForResolution(module.path.pretty);
  }

  isLeftOut(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    const path = toPath(key.path, this.isCaseSensitive);
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    const made = this.entryPointsLeftOut.lock();
    try {
      const hostLoader = key.loader;
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(buf.length);
      state.write(buf.bytes());
      hostLoaderHash(hostLoader, state);
      return (
        made.unsynchronizedValue.places.find(state.finish(), i => {
          const item = made.unsynchronizedValue.all.room[i];
          const buffer = item[0];
          return isSame(buffer.bytes(), buf.bytes()) && item[1] === hostLoader;
        }) !== null
      );
    } finally {
      made.drop();
    }
    unreachable();
  }

  holdBackGuess(this: Pinned<CodeLoadContext>, path: Bytes): void {
    using made = this.areGuessesOut.lock();
    if (made.unsynchronizedValue) {
      this.leaveOutGuessThatNeverEntered(path);
      return;
    }
    const cow = toPath(path, this.isCaseSensitive);
    const key: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    using heldBack = this.guessesHeldBack.lock();
    if (heldBack.unsynchronizedValue[1].insert(key)) heldBack.unsynchronizedValue[0].push(Buf.of(path));
  }

  letNoGuessIn(this: Pinned<CodeLoadContext>, fileWhoseLoaderDecidesItsKind: Bytes | null): void {
    {
      using made = this.areGuessesOut.lock();
      made.unsynchronizedValue = true;
    }
    this.host.noteGuessesLeftOut(fileWhoseLoaderDecidesItsKind);
    {
      using made = this.loadsThatNameEntryPoints.lock();
      const all = made.unsynchronizedValue.rows.values.all();
      const iterator: Pinned<ValuesMut<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, Pinned<Vec<NamingLoad | null>>>> =
        new ValuesMut<[Pinned<Buf>, HostLoader], Pinned<Vec<NamingLoad | null>>, Pinned<Vec<NamingLoad | null>>>(all);
      for (;;) {
        const left = iterator.inner;
        if (left.length > 0) iterator.inner = subarray(left, 1);
        if (left.length === 0) break;
        const loads = left[0];
        loads.retain(load => !(load !== null && load.mayBeLeftOut));
      }
    }
    for (const path of this.takeGuessesHeldBack().all()) this.leaveOutGuessThatNeverEntered(path.bytes());
  }

  holdsBackGuesses(this: Pinned<CodeLoadContext>): boolean {
    using made = this.guessesHeldBack.lock();
    return made.unsynchronizedValue[1].all.length !== 0;
  }

  takeGuessesHeldBack(this: Pinned<CodeLoadContext>): Vec<Pinned<Buf>> {
    const made = this.guessesHeldBack.lock();
    let bufs: [Pinned<Vec<Pinned<Buf>>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>];
    try {
      const next: [Pinned<Vec<Pinned<Buf>>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>] = [
        pinned(new Vec<Pinned<Buf>>()),
        pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf)),
      ];
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = next;
      bufs = old;
    } finally {
      made.drop();
    }
    const [inOrder, heldBack] = bufs;
    const all = inOrder.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (!heldBack.removeBuf(cowDeref_U8s(toPath(item.bytes(), this.isCaseSensitive)))) continue;
      vec.push(item);
    }
    return vec.moved();
  }

  leaveOutGuessThatNeverEntered(this: Pinned<CodeLoadContext>, path: Bytes): void {
    const request = resolverLoaderRequest(this.resolver, path, CodeImportKind.EntryPoint, null, null);
    const cow = toPath(path, this.isCaseSensitive);
    const cowPath: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    const key = this.host.loaderOf(request);
    using made = this.entryPointsLeftOut.lock();
    made.unsynchronizedValue.insert([cowPath, key]);
  }

  bringBackEntryPoint(this: Pinned<CodeLoadContext>, path: Bytes): CodeTarget | null {
    const request = resolverLoaderRequest(this.resolver, path, CodeImportKind.EntryPoint, null, null);
    const cow = toPath(path, this.isCaseSensitive);
    const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    const key = this.host.loaderOf(request);
    const made = this.guessesHeldBack.lock();
    let wasHeldBack: boolean;
    try {
      wasHeldBack = made.unsynchronizedValue[1].remove_10(buf);
    } finally {
      made.drop();
    }
    const made2 = this.entryPointsLeftOut.lock();
    let wasLeftOut: boolean;
    try {
      wasLeftOut = made2.unsynchronizedValue.removeBufAndHostLoader([buf, key]);
    } finally {
      made2.drop();
    }
    const codeTarget = wasHeldBack || wasLeftOut ? this.addEntryPoint(path) : undefined;
    return codeTarget !== undefined ? codeTarget : null;
  }

  leaveOutFoundEntryPoints(this: Pinned<CodeLoadContext>, keys: Lasting<LoadKey[]>): boolean {
    const leftOut = this.entryPointsLeftOut.lock();
    let leftOutLives = true;
    try {
      for (const key of keys) {
        const path = toPath(key.path, this.isCaseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        leftOut.unsynchronizedValue.insert([buf, key.loader]);
      }
      using found = this.foundEntryPoints.lock();
      const count = found.unsynchronizedValue.length;
      found.unsynchronizedValue.retain(it => {
        const path = toPath(it.key.path, this.isCaseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        const hostLoader = it.key.loader;
        const state = fxBuildHasherBuildHasher();
        state.writeUsize(buf.length);
        state.write(buf.bytes());
        hostLoaderHash(hostLoader, state);
        return !(
          leftOut.unsynchronizedValue.places.find(state.finish(), i => {
            const item = leftOut.unsynchronizedValue.all.room[i];
            const buffer = item[0];
            return isSame(buffer.bytes(), buf.bytes()) && item[1] === hostLoader;
          }) !== null
        );
      });
      using known = this.keysOfFoundEntryPoints.lock();
      known.unsynchronizedValue.retain_2(it => {
        const value = pinned(Buf.of(cowDeref_U8s(it[0])));
        const hostLoader = it[1];
        const state = fxBuildHasherBuildHasher();
        state.writeUsize(value.length);
        state.write(value.bytes());
        hostLoaderHash(hostLoader, state);
        return !(
          leftOut.unsynchronizedValue.places.find(state.finish(), i => {
            const item = leftOut.unsynchronizedValue.all.room[i];
            const buffer = item[0];
            return isSame(buffer.bytes(), value.bytes()) && item[1] === hostLoader;
          }) !== null
        );
      });
      return found.unsynchronizedValue.length !== count;
    } finally {
      if (leftOutLives) leftOut.drop();
    }
    unreachable();
  }

  dropFoundEntryPoint(this: Pinned<CodeLoadContext>, path: Bytes): CodeTarget | null {
    using found = this.foundEntryPoints.lock();
    const all = found.unsynchronizedValue.all();
    const place = positionFrom(0, all.length, i => isSame(all[i].key.path, path));
    if (place === null) return null;
    const dropped = found.unsynchronizedValue.remove(place);
    const key = toPath(dropped.key.path, this.isCaseSensitive);
    using keys = this.keysOfFoundEntryPoints.lock();
    keys.unsynchronizedValue.retain_2(it => !isSame(cowDeref_U8s(it[0]), cowDeref_U8s(key)) || it[1] !== dropped.key.loader);
    return dropped;
  }

  noteLoadThatNames(this: Pinned<CodeLoadContext>, path: Bytes, load: NamingLoad | null): boolean {
    let kept: Pinned<GuardedBy2<boolean>> | null = null;
    let holds: boolean;
    try {
      let holds2: boolean = load !== null && load.mayBeLeftOut;
      if (holds2) {
        const made = this.areGuessesOut.lock();
        kept = made;
        holds2 = made.unsynchronizedValue;
      }
      holds = holds2;
    } finally {
      if (kept !== null) kept.drop();
    }
    if (holds) return false;
    const request = resolverLoaderRequest(this.resolver, path, CodeImportKind.EntryPoint, null, null);
    const cow = toPath(path, this.isCaseSensitive);
    const cowPath: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    using namedBy = this.loadsThatNameEntryPoints.lock();
    const loads = namedBy.unsynchronizedValue.getOrInsertWith([cowPath, this.host.loaderOf(request)], () => new Vec<NamingLoad | null>());
    const isNew = !loads.all().some(other => (other === null || load === null ? other === null && load === null : other.equals(load)));
    if (isNew) loads.push(load);
    return isNew;
  }

  loadCodeFiles(
    this: Pinned<CodeLoadContext>,
    spawnBackgroundReaders: (a: Pinned<Vec<Pinned<Buf>>>) => void,
    earlyPrefetch: Lasting<(Prefetch | null)[]>,
    meanwhile: () => void,
  ): CodeFiles {
    const walk = pinned(
      new CodeWalk(
        /* context */ this,
        spawnBackgroundReaders,
        earlyPrefetch,
        GuardedBy.new<Pinned<WalkState>, WalkState>(WalkState.default()).moved(),
        /* pathsWithoutLoader */ new ShardedMapOfBytes<true>(),
        /* hasChanged */ Condition.new(),
        /* hasToRead */ Condition.new(),
        /* hasToReadByPlugin */ Condition.new(),
        /* mayLoadEarly */ Condition.new(),
        /* began */ nanoseconds(true),
        /* logsRounds */ BUN_JSC_LOGAOTPHASETIMES.get() === true,
      ),
    );
    const state = walk.state.lock();
    let stateLives = true;
    try {
      for (const entryPoint of this.entryPoints().all()) walk.enqueue(state.unsynchronizedValue, entryPoint, 0);
      stateLives = false;
      state.drop();
      const logged = pinned(LoggedSteps.begin<CodeHost>(this.host));
      walk.run(meanwhile);
      logged.end("files of code: the walk");
      const result = walk.state.getMut();
      const state2 = pinned(result.moved());
      result.become(WalkState.default());
      let ordered: OrderedFiles | null = null as OrderedFiles | null;
      const putInOrder = (): void => {
        eraseSitesNothingAskedFor(state2);
        if (this.host.followsImportsOnRequest()) {
          for (const file of state2.files.all()) {
            const parsed = file.parsed;
            if (parsed !== null) eraseImportsNotFollowed(parsed.code, file.targets);
          }
        }
        importWhatIsRequired(this, state2);
        shareCommonjsModules(this, state2);
        ordered = orderFiles(this, state2);
      };
      const isSet = earlyPrefetch[0] !== null;
      catchUp();
      if (isSet) {
        const prefetch = earlyPrefetch[0]!;
        prefetch.findStaleFilesWhile(new DynCodeHostAsHost(this.host), putInOrder);
      } else {
        putInOrder();
      }
      const x = ordered!;
      const { entries, entryPoints, parsed, steps } = x;
      logged.end("files of code: their order, beside the look for stale files");
      const codeEntrys = entries.all();
      const updates = pinned(new Vec<Pinned<GuardedBy<Pinned<EntryUpdate>, never>>>());
      updates.reserve(codeEntrys.length);
      for (const codeEntry of codeEntrys) {
        updates.push(
          GuardedBy.new<Pinned<EntryUpdate>, never>(
            new EntryUpdate(
              codeEntry.key,
              codeEntry.role,
              /* predictedTypeFiles */ new Vec<[Bytes, boolean]>(),
              /* payload */ null,
              /* settings */ null,
              /* package_ */ null,
              { kind: DeclaredSideEffectsKind.Unspecified },
            ),
          ),
        );
      }
      const copies = pinned(CopiesInSession.default());
      const guardedBys = parsed.all();
      const sizes = pinned(new Vec<usize>());
      sizes.reserve(guardedBys.length);
      for (const guardedBy of guardedBys) {
        const parsed = guardedBy.lock();
        let x: usize;
        try {
          const unsynchronizedValue = parsed.unsynchronizedValue;
          x = unsynchronizedValue !== null ? unsynchronizedValue.parse.bound.specifiers.length : 0;
        } finally {
          parsed.drop();
        }
        sizes.push(x);
      }
      const leftovers = GuardedBy2.new<[Pinned<WalkState>, Pinned<Vec<Pinned<Vec<boolean>>>>] | null>([state2, steps]);
      const packageDepths = GuardedBy.new<Pinned<Vec<u32>>, Vec<u32>>(new Vec<u32>());
      const computeDepthsAndFreeLeftovers = (given: usize): void => {
        const made = leftovers.lock();
        let walkStates: [Pinned<WalkState>, Pinned<Vec<Pinned<Vec<boolean>>>>] | null;
        try {
          const old = made.unsynchronizedValue;
          made.unsynchronizedValue = null as [Pinned<WalkState>, Pinned<Vec<Pinned<Vec<boolean>>>>] | null;
          walkStates = old;
        } finally {
          made.drop();
        }
        if (walkStates !== null) {
          const steps = walkStates[1];
          const next = pinned(computePackageDepths(this.host, entries.all(), entryPoints.all(), steps.all()));
          using made = packageDepths.lock();
          made.unsynchronizedValue.become(next);
          return;
        }
      };
      const answerQuestions = (): void => {
        parallelLargestFirst(new DynCodeHostAsHost(this.host), sizes.all(), index => {
          const entry = entries.room[index];
          using update = updates.room[index].lock();
          update.unsynchronizedValue.key = this.keyOfReadCode(entry.key);
          const made = parsed.room[index].lock();
          let parsedCodeFile: Pinned<ParsedCodeFile> | null;
          try {
            const old = made.unsynchronizedValue;
            made.unsynchronizedValue = null as Pinned<ParsedCodeFile> | null;
            parsedCodeFile = old;
          } finally {
            made.drop();
          }
          if (parsedCodeFile === null) return;
          const parsed2 = parsedCodeFile as Pinned<ParsedCodeFile>;
          update.unsynchronizedValue.role = fileRoleOfTree(parsed2.parse.hir);
          copies.copyToSession(this, entry.key.path, parsed2, update.unsynchronizedValue);
          const [loaded, code, payload] = this.answerTypesQuestion(update.unsynchronizedValue.key, parsed2);
          update.unsynchronizedValue.payload = payload;
          update.unsynchronizedValue.predictedTypeFiles.become(predictedTypeFiles(new DynCodeHostAsHost(this.host), loaded));
          {
            using made = entry.loaded.lock();
            made.unsynchronizedValue = loaded;
          }
          using entryMade = entry.code.lock();
          entryMade.unsynchronizedValue = code;
          return;
        });
      };
      this.host.parallelWhile(1, computeDepthsAndFreeLeftovers, answerQuestions);
      logged.end("files of code: questions of types");
      const made = packageDepths.lock();
      let packageDepths2: Pinned<Vec<u32>>;
      try {
        packageDepths2 = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      const entriesCodeEntrys = entries.all();
      const updatesGuardedBys = updates.all();
      const count = Math.min(entriesCodeEntrys.length, updatesGuardedBys.length);
      const all = packageDepths2.all();
      const count2 = Math.min(count, all.length);
      for (let i = 0; i < count2; i++) {
        const entry = entriesCodeEntrys[i];
        const update = updatesGuardedBys[i];
        const depth = all[i];
        const update2 = update.getMut();
        entry.key = update2.key;
        entry.role = update2.role;
        entry.packageDepth = depth;
        const x = pinned(update2.predictedTypeFiles.taken());
        entry.predictedTypeFiles.become(x);
        const old = update2.payload;
        update2.payload = null;
        entry.payload = old;
        entry.settings = update2.settings;
        entry.sideEffects = update2.sideEffects;
      }
      const codeEntrys2 = entries.all();
      const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const item of codeEntrys2) {
        if (!this.isInPlaceOfTypedFile(item.key)) continue;
        const path = toPath(item.key.path, this.isCaseSensitive);
        const value: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        set.insert(value);
      }
      return new CodeFiles(
        this.session,
        this.atoms,
        this.isCaseSensitive,
        entries.moved(),
        entryPoints.moved(),
        /* entryOfFile */ new Vec<u32 | null>(),
        /* isInTypesProgram */ new Vec<boolean>(),
        /* typedFilesWithOtherCode */ set.moved(),
        /* readsCodeOnRequest */ this.host.followsImportsOnRequest(),
      );
    } finally {
      if (stateLives) state.drop();
    }
  }

  isMereGuess(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    const loads = this.loadsThatAloneName(key);
    return loads !== null && loads.length !== 0 && loads.all().every(x => x.mayBeLeftOut);
  }

  loadsThatAloneName(this: Pinned<CodeLoadContext>, key: LoadKey): Pinned<Vec<NamingLoad>> | null {
    const path = toPath(key.path, this.isCaseSensitive);
    const cow: Cow<Bytes, Pinned<Buf>> = path.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: path.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(path.value.bytes())) };
    const hostLoader = key.loader;
    const state = fxBuildHasherBuildHasher();
    const all = cowDeref_U8s(cow);
    state.writeUsize(all.length);
    state.write(all);
    hostLoaderHash(hostLoader, state);
    if (
      this.keysOfEntryPoints.places.find(state.finish(), i => {
        const item: [Cow<Bytes, Pinned<Buf>>, u8] = this.keysOfEntryPoints.all.room[i];
        return isSame(cowDeref_U8s(item[0]), cowDeref_U8s(cow)) && item[1] === hostLoader;
      }) !== null
    ) {
      return null;
    }
    const namedBy = this.loadsThatNameEntryPoints.lock();
    try {
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      const k = key.loader;
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(buf.length);
      state.write(buf.bytes());
      hostLoaderHash(k, state);
      const x = namedBy.unsynchronizedValue.rows.places.find(state.finish(), i => {
        const key = namedBy.unsynchronizedValue.rows.keys.room[i];
        const buffer = key[0];
        return isSame(buffer.bytes(), buf.bytes()) && key[1] === k;
      });
      if (x === null) return null;
      const loads = namedBy.unsynchronizedValue.rows.values.room[x];
      const namingLoads = loads.all();
      const vec = pinned(new Vec<NamingLoad>());
      const found = namingLoads.every(item => {
        if (item !== null) vec.push(item);
        return item !== null;
      });
      return found ? vec : null;
    } finally {
      namedBy.drop();
    }
  }

  /** Returns the loader under which an import without a type loads the file, if that is not the loader of require(). */
  loaderOfModuleForm(this: Pinned<CodeLoadContext>, path: Bytes): HostLoader | null {
    if (!this.hasModuleFormsAt[0]) return null;
    const cow = toPath(path, this.isCaseSensitive);
    const made = this.filesWithModuleForm.lock();
    let hasForm: boolean;
    try {
      const result = cowDeref_U8s(cow);
      hasForm = made.unsynchronizedValue.hasBytes(result);
    } finally {
      made.drop();
    }
    const hostLoader = hasForm ? this.host.loaderOfModuleForm(cowDeref_U8s(cow)) : undefined;
    return hostLoader !== undefined ? hostLoader : null;
  }

  /** Returns false if the file has the form already. */
  addModuleForm(this: Pinned<CodeLoadContext>, path: Bytes): boolean {
    const cow = toPath(path, this.isCaseSensitive);
    const cowPath: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    this.hasModuleFormsAt[0] = true;
    using made = this.filesWithModuleForm.lock();
    return made.unsynchronizedValue.insert(cowPath);
  }

  noteFileRequiredByUnknownName(this: Pinned<CodeLoadContext>, requirer: Bytes, file: CodeFile): void {
    using files = this.filesRequiredByUnknownNames.lock();
    const entryFiles = files.unsynchronizedValue.getOrInsertWith(Buf.of(requirer), () => new Vec<CodeFile>());
    const place = partitionPoint(entryFiles.room, 0, entryFiles.length, it => orderOfBytes(it.path, file.path) < 0);
    entryFiles.insert(place, file);
  }

  filesRequiredByUnknownNamesIn(this: Pinned<CodeLoadContext>, requirer: Bytes): Vec<CodeFile> {
    if (!this.hasModuleFormsAt[0]) return new Vec<CodeFile>();
    const files = this.filesRequiredByUnknownNames.lock();
    try {
      const filesIsSame = files.unsynchronizedValue.lookUpBytes(requirer);
      return filesIsSame !== undefined ? filesIsSame.clone() : new Vec<CodeFile>();
    } finally {
      files.drop();
    }
  }

  runsFirst(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    const path = toPath(key.path, this.isCaseSensitive);
    const result = cowDeref_U8s(path);
    return this.entryPointsThatRunFirst.findBytes(result) !== null;
  }

  canonicalKey(this: Pinned<CodeLoadContext>, key: LoadKey): LoadKey {
    if (this.isCaseSensitive) return key;
    const path = toPath(key.path, false);
    if (isSame(cowDeref_U8s(path), key.path)) return key;
    return new LoadKey(this.resolver.keep(cowDeref_U8s(path)), key.loader);
  }

  keyOfReadCode(this: Pinned<CodeLoadContext>, key: LoadKey): LoadKey {
    "use inline";
    if (key.loader !== 0) return key;
    const loader = this.host.loaderOfCodeInPlaceOfTypedFile(key.path);
    if (loader !== null) return new LoadKey(key.path, loader);
    return key;
  }

  isTypesOnlyTarget(this: Pinned<CodeLoadContext>, key: LoadKey): boolean {
    "use inline";
    return key.loader === 0 && isDeclarationFileName(key.path) && this.host.scriptKind(key.path) === null;
  }
}

export class LoadKey implements Value {
  constructor(
    readonly path: Bytes,
    readonly loader: HostLoader,
  ) {}

  equals(loadKey: LoadKey): boolean {
    return isSame(this.path, loadKey.path) && this.loader === loadKey.loader;
  }

  eq(other: LoadKey): boolean {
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
    state.writeUsize(this.path.length);
    state.write(this.path);
    u8Hash(this.loader, state);
  }
}

export class CodeTarget implements Value {
  constructor(
    readonly key: LoadKey,
    readonly hostModule: HostModuleId | null,
    readonly required: Bytes | null,
    readonly increasesDepth: boolean,
    readonly hasLoaderAttribute: boolean,
    readonly isLinkedByBundler: boolean,
    readonly isLoadedWithImporter: boolean,
    readonly hasSharedType: boolean,
    readonly hasTypeOfSharedKind: boolean,
    readonly isCodeExport: boolean,
    /** The load does not spell the name. The build has followed it through values. */
    readonly isNameFollowed: boolean,
  ) {}

  withHostModule(value: HostModuleId | null): CodeTarget {
    "use inline";
    return new CodeTarget(
      this.key,
      /* hostModule */ value,
      this.required,
      this.increasesDepth,
      this.hasLoaderAttribute,
      this.isLinkedByBundler,
      this.isLoadedWithImporter,
      this.hasSharedType,
      this.hasTypeOfSharedKind,
      this.isCodeExport,
      this.isNameFollowed,
    );
  }

  withHasLoaderAttribute(value: boolean): CodeTarget {
    "use inline";
    return new CodeTarget(
      this.key,
      this.hostModule,
      this.required,
      this.increasesDepth,
      /* hasLoaderAttribute */ value,
      this.isLinkedByBundler,
      this.isLoadedWithImporter,
      this.hasSharedType,
      this.hasTypeOfSharedKind,
      this.isCodeExport,
      this.isNameFollowed,
    );
  }

  withKey(value: LoadKey): CodeTarget {
    "use inline";
    return new CodeTarget(
      /* key */ value,
      this.hostModule,
      this.required,
      this.increasesDepth,
      this.hasLoaderAttribute,
      this.isLinkedByBundler,
      this.isLoadedWithImporter,
      this.hasSharedType,
      this.hasTypeOfSharedKind,
      this.isCodeExport,
      this.isNameFollowed,
    );
  }

  static ofPath(path: Bytes, loader: HostLoader): CodeTarget {
    return new CodeTarget(
      new LoadKey(path, loader),
      /* hostModule */ null,
      /* required */ null,
      /* increasesDepth */ false,
      /* hasLoaderAttribute */ false,
      /* isLinkedByBundler */ false,
      /* isLoadedWithImporter */ false,
      /* hasSharedType */ false,
      /* hasTypeOfSharedKind */ false,
      /* isCodeExport */ false,
      /* isNameFollowed */ false,
    );
  }
}

export class Analyzed implements Value {
  constructor(
    public analysis: Pinned<FileAnalysis>,
    readonly hostValues: Lasting<[ExprId, HostValue][]>,
    readonly settings: Pinned<TranspileSettings>,
    readonly jsx: JsxSettings | null,
    readonly jsxMode: JsxMode,
    readonly declaredModuleType: DeclaredModuleType,
    readonly typeWhereImported: DeclaredModuleType,
    public runsInsideRequire: boolean,
    readonly isPackageTypeModule: boolean,
    readonly package_: EnclosingPackage | null,
    readonly sideEffects: DeclaredSideEffects,
    readonly isAotSource: boolean,
    public importMetaMain: boolean | null,
  ) {}

  moved(): Analyzed {
    return new Analyzed(
      this.analysis,
      this.hostValues,
      this.settings,
      this.jsx,
      this.jsxMode,
      this.declaredModuleType,
      this.typeWhereImported,
      this.runsInsideRequire,
      this.isPackageTypeModule,
      this.package_,
      this.sideEffects,
      this.isAotSource,
      this.importMetaMain,
    );
  }
}

export class ParsedCodeFile implements Value {
  constructor(
    readonly parse: Parse,
    public specifiesEsm: boolean,
    readonly code: Pinned<LoadedCode>,
    public payload: DynAny | null,
  ) {}
}

export class RootTables implements Value {
  constructor(
    readonly host: DynHost,
    public modules: Pinned<Vec<Pinned<ModuleWithTrees> | null>>,
    readonly depths: Pinned<Vec<u32>>,
    readonly found: Pinned<Found>,
    readonly queued: Pinned<Vec<[SubTask, u32]>>,
    readonly rootTasks: Pinned<Vec<FileId | null>>,
  ) {}
}

export class TypesQuestion implements Value {
  constructor(
    readonly resolver: Pinned<Resolver>,
    readonly from: Bytes,
    readonly project: Pinned<Options> | null,
  ) {}
}

export class OfLoadKey {
  static hashOne(self: LoadKey): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: LoadKey, other: LoadKey): boolean {
    "use inline";
    return self.eq(other);
  }
}
