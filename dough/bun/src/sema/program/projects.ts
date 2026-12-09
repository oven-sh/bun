"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { DynCodeHostAsHost } from "../../ahead.ts";
import "../../common/answers.ts";
import { OfBuf, OfU32 } from "../../common/manuals.ts";
import { ThrownVecConfigError } from "../../common/records.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Project, findConfig } from "../config.ts";
import {
  findPackageWithCompilerOptions,
  loadForAotPackage,
  loadForBuild,
  loadOptionsForBuild,
  loadReferencedProjectsForBuild,
} from "../config/build-options.ts";
import { type FileId, type Files, type UsageImporter, usageImporter } from "../program.ts";
import type { CodeLoadContext } from "./code-load.ts";
import { type DynHost, Options, inside, isSamePath, nodeModulePathParts, parentDirectory, toPath } from "../resolve.ts";
import { resolverIsUnderTsconfigOverride, resolverTranspilesByWorkingDirectory } from "../resolve/code/config.ts";
import { Session } from "../session.ts";
import { ShardedMapOfBytes, sharedSortUnstableBy } from "../util.ts";
import type { Problem } from "../verify.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export class Projects implements Value {
  readonly lenientTemplateAt: Inline<Lasting<(Pinned<Options> | null)[]>, 1>;

  get lenientTemplate(): Pinned<Options> | null {
    return this.lenientTemplateAt[0];
  }

  set lenientTemplate(x: Pinned<Options> | null) {
    this.lenientTemplateAt[0] = x;
  }

  constructor(
    readonly session: Pinned<Session>,
    readonly byDirectory: ShardedMapOfBytes<Governing>,
    readonly byConfigPath: ShardedMapOfBytes<ConfigAnswer>,
    readonly lenientByPackage: ShardedMapOfBytes<Pinned<Options>>,
    lenientTemplate: Pinned<Options> | null,
    readonly aotSourcesByDirectory: ShardedMapOfBytes<ConfigAnswer | null>,
    readonly namingTypes: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>>>,
    readonly listingFiles: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>>>,
  ) {
    this.lenientTemplateAt = [lenientTemplate];
  }

  moved(): Projects {
    return new Projects(
      this.session,
      this.byDirectory,
      this.byConfigPath,
      this.lenientByPackage,
      this.lenientTemplate,
      this.aotSourcesByDirectory,
      this.namingTypes.moved(),
      this.listingFiles.moved(),
    );
  }

  static new(session: Pinned<Session>): Projects {
    "use inline";
    return new Projects(
      session,
      /* byDirectory */ new ShardedMapOfBytes<Governing>(),
      /* byConfigPath */ new ShardedMapOfBytes<ConfigAnswer>(),
      /* lenientByPackage */ new ShardedMapOfBytes<Pinned<Options>>(),
      /* lenientTemplate */ null,
      /* aotSourcesByDirectory */ new ShardedMapOfBytes<ConfigAnswer | null>(),
      /* namingTypes */ GuardedBy.new<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>(new Vec<Pinned<Options>>()).moved(),
      /* listingFiles */ GuardedBy.new<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>(new Vec<Pinned<Options>>()).moved(),
    );
  }

  getNamingTypes(this: Pinned<Projects>): Vec<Pinned<Options>> {
    return inOrderOfPaths(this.namingTypes);
  }

  listFiles(this: Pinned<Projects>, host: DynHost): Vec<Pinned<Buf>> {
    const all = inOrderOfPaths(this.listingFiles).all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const part of all) {
      let kept: Pinned<Session> | null = null;
      let project: Pinned<Project> | null;
      try {
        try {
          const session = pinned(Session.new());
          kept = session;
          project = loadForBuild(host, session, part.configPath.bytes());
        } catch (e) {
          if (!(e instanceof ThrownVecConfigError)) throw e;
          project = null;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
      if (project === null) continue;
      for (const file of project.files.all()) vec.push(file);
    }
    return vec.moved();
  }

  governingCode(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, path: Bytes): Pinned<Options> | null {
    const governing = this.governing(context, path);
    if (governing === null) return null;
    return this.noteTypes(governing);
  }

  governingCheckedCode(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, path: Bytes): Pinned<Options> | null {
    const project = this.governingCode(context, path);
    if (project === null) return null;
    if (
      project.configPath.length !== 0 &&
      installedPackageDirectory(parentDirectory(path)) === null &&
      makeTheSameProgram(context.options, project)
    )
      note(this.listingFiles, project);
    return project;
  }

  noteTypes(this: Pinned<Projects>, project: Pinned<Options>): Pinned<Options> {
    "use inline";
    const types = project.types;
    const listsTypes = types !== null && types.length !== 0;
    if (listsTypes && project.configPath.length !== 0) note(this.namingTypes, project);
    return project;
  }

  governingAotSource(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, path: Bytes): Pinned<Options> | null {
    const directory = parentDirectory(path);
    const known = this.aotSourcesByDirectory.lookUp(directory);
    let stated: ConfigAnswer | null;
    if (known !== undefined) {
      stated = known;
    } else {
      const found = this.findPackageOptions(context, directory);
      stated = this.aotSourcesByDirectory.insert(directory, found);
    }
    if (stated !== null && stated.kind === ConfigAnswerKind.Program) return null;
    if (stated !== null && stated.kind === ConfigAnswerKind.Project) {
      const options = stated.value;
      return this.noteTypes(options);
    }
    return this.governingCode(context, path);
  }

  findPackageOptions(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, directory: Bytes): ConfigAnswer | null {
    if (resolverIsUnderTsconfigOverride(context.resolver, directory)) return null;
    const manifestPath = findPackageWithCompilerOptions(new DynCodeHostAsHost(context.host), directory);
    if (manifestPath === null) return null;
    const known = this.byConfigPath.get(manifestPath.bytes());
    if (known !== null) return known;
    const program = context.options.configPath;
    const samePath = isSamePath(manifestPath.bytes(), program.bytes(), context.isCaseSensitive);
    let answer: ConfigAnswer;
    if (samePath) {
      answer = { kind: ConfigAnswerKind.Program };
    } else {
      using scratch = pinned(Session.new());
      const project = pinned(loadForAotPackage(new DynCodeHostAsHost(context.host), scratch, manifestPath.bytes()));
      const options = pinned(governingOptions(context, project.options.moved()));
      if (!options.specifiesLib && !options.noLib) {
        options.libs.become(vecOf(context.options.libs.all().map(x => pinned(x.clone()))));
        options.noLib = context.options.noLib;
      }
      answer = { kind: ConfigAnswerKind.Project, value: options };
    }
    return this.byConfigPath.insert(manifestPath.bytes(), answer);
  }

  governing(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, path: Bytes): Pinned<Options> | null {
    const directory = parentDirectory(path);
    const known = this.byDirectory.get(directory);
    let nearest: Governing;
    if (known !== null) {
      nearest = known;
    } else {
      const found = this.findProject(context, directory);
      nearest = this.byDirectory.insert(directory, found);
    }
    if (nearest.kind === GoverningKind.EveryFile) return nearest.value;
    return nearest.value.governing(path, context.isCaseSensitive);
  }

  findProject(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, directory: Bytes): Governing {
    if (resolverIsUnderTsconfigOverride(context.resolver, directory)) return { kind: GoverningKind.EveryFile, value: null };
    const configPath = findConfig(new DynCodeHostAsHost(context.host), directory);
    const configAnswer = configPath !== null ? this.load(context, configPath.bytes()) : null;
    if (configAnswer !== null && configAnswer.kind === ConfigAnswerKind.Program) return { kind: GoverningKind.EveryFile, value: null };
    if (configAnswer !== null && configAnswer.kind === ConfigAnswerKind.Project) {
      const options = configAnswer.value;
      return { kind: GoverningKind.EveryFile, value: options };
    }
    if (configAnswer !== null && configAnswer.kind === ConfigAnswerKind.Solution) {
      const solution = configAnswer.value;
      return { kind: GoverningKind.FileByFile, value: solution };
    }
    const packageDirectory = installedPackageDirectory(directory);
    return { kind: GoverningKind.EveryFile, value: packageDirectory !== null ? this.lenient(context.options, packageDirectory) : null };
  }

  load(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, configPath: Bytes): ConfigAnswer {
    "use inline";
    const known = this.byConfigPath.get(configPath);
    if (known !== null) return known;
    const answer = this.readOptions(context, configPath);
    return this.byConfigPath.insert(configPath, answer);
  }

  readOptions(this: Pinned<Projects>, context: Pinned<CodeLoadContext>, configPath: Bytes): ConfigAnswer {
    const program = context.options;
    if (isSamePath(configPath, program.configPath.bytes(), context.isCaseSensitive)) return { kind: ConfigAnswerKind.Program };
    const scratch = pinned(Session.new());
    try {
      const project = caught(
        (): Pinned<Project> => loadOptionsForBuild(new DynCodeHostAsHost(context.host), scratch, configPath),
        ThrownVecConfigError,
      );
      if (!!(project instanceof ThrownVecConfigError)) return { kind: ConfigAnswerKind.Unreadable };
      if (project.errors.all().some(x => x.isUnreadable)) return { kind: ConfigAnswerKind.Unreadable };
      if (project.references.length !== 0) {
        const solution = readSolution(context, configPath);
        if (solution !== null) return { kind: ConfigAnswerKind.Solution, value: solution };
      }
      return {
        kind: ConfigAnswerKind.Project,
        value: pinned(governingOptions(context, project.options.moved())),
      };
    } finally {
      scratch.drop();
    }
  }

  lenient(this: Pinned<Projects>, program: Pinned<Options>, packageDirectory: Bytes): Pinned<Options> {
    const known = this.lenientByPackage.get(packageDirectory);
    if (known !== null) return known;
    makeOnce(this.lenientTemplateAt, 0, () => pinned(lenientOptions(program, NOTHING)));
    const template = this.lenientTemplateAt[0]!;
    const options = pinned(lenientOptions(template, packageDirectory));
    return this.lenientByPackage.insert(packageDirectory, options);
  }
}

const enum ConfigAnswerKind {
  Program,
  Project,
  Solution,
  Unreadable,
}
type ConfigAnswer =
  | { readonly kind: ConfigAnswerKind.Program }
  | { readonly kind: ConfigAnswerKind.Project; readonly value: Pinned<Options> }
  | { readonly kind: ConfigAnswerKind.Solution; readonly value: Solution }
  | { readonly kind: ConfigAnswerKind.Unreadable };

const enum GoverningKind {
  EveryFile,
  FileByFile,
}
type Governing =
  | { readonly kind: GoverningKind.EveryFile; readonly value: Pinned<Options> | null }
  | { readonly kind: GoverningKind.FileByFile; readonly value: Solution };

class Solution implements Value {
  constructor(readonly projects: Pinned<Vec<ReferencedProject>>) {}

  governing(path: Bytes, isCaseSensitive: boolean): Pinned<Options> | null {
    const cow = toPath(path, isCaseSensitive);
    const found =
      this.projects.all().find(item => {
        const result = cowDeref_U8s(cow);
        return item.files.hasBytes(result);
      }) ?? null;
    if (found === null) return null;
    return found.options;
  }
}

class ReferencedProject implements Value {
  constructor(
    readonly files: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly options: Pinned<Options> | null,
  ) {}
}

function note(noted: Pinned<GuardedBy<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>>, project: Pinned<Options>): void {
  const noted2 = noted.lock();
  try {
    if (!noted2.unsynchronizedValue.all().some(x => x === project)) {
      noted2.unsynchronizedValue.push(project);
      return;
    }
    return;
  } finally {
    noted2.drop();
  }
}

function inOrderOfPaths(noted: Pinned<GuardedBy<Pinned<Vec<Pinned<Options>>>, Vec<Pinned<Options>>>>): Vec<Pinned<Options>> {
  const made = noted.lock();
  let projects: Pinned<Vec<Pinned<Options>>>;
  try {
    projects = made.unsynchronizedValue.clone();
  } finally {
    made.drop();
  }
  sharedSortUnstableBy(projects.all(), (a, b) => orderOfBytes(a.configPath.bytes(), b.configPath.bytes()));
  projects.dedupAt((i, k) => isSame(projects.room[i].configPath.bytes(), projects.room[k].configPath.bytes()));
  return projects.moved();
}

function governingOptions(context: Pinned<CodeLoadContext>, project: Pinned<Options>): Options {
  const program = context.options;
  const options = pinned(
    new Options(
      project.allowsEsModuleMark,
      project.buildsExecutable,
      project.baseDir.moved(),
      project.paths,
      project.pathsBaseDir.moved(),
      project.skipLibCheck,
      project.skipDefaultLibCheck,
      project.noCheck,
      project.keepsTypeErrorsToItself,
      project.keepsComments,
      project.capturesSuggestions,
      project.emitsFirst,
      program.currentDirectory.clone(),
      program.libDir.clone(),
      project.libs.moved(),
      project.noLib,
      project.libReplacement,
      project.traceResolution,
      project.types,
      project.typeRoots,
      project.noResolve,
      project.importsOfSourcesAddNoFile,
      project.customConditions.moved(),
      project.resolvePackageJsonExports,
      project.resolvePackageJsonImports,
      project.rootDirs.moved(),
      project.moduleSuffixes.moved(),
      project.preserveSymlinks,
      project.noUncheckedIndexedAccess,
      project.noPropertyAccessFromIndexSignature,
      project.strictBuiltinIteratorReturn,
      project.exactOptionalPropertyTypes,
      project.experimentalDecorators,
      project.strictNullChecks,
      project.noImplicitAny,
      project.specifiesNoImplicitAny,
      project.strictFunctionTypes,
      project.strictBindCallApply,
      project.useUnknownInCatchVariables,
      project.strictPropertyInitialization,
      project.noImplicitThis,
      project.allowUnreachableCode,
      project.allowUnusedLabels,
      project.noImplicitReturns,
      project.noImplicitOverride,
      project.noFallthroughCasesInSwitch,
      project.noUnusedLocals,
      project.noUnusedParameters,
      project.resolveJsonModule,
      project.noUncheckedSideEffectImports,
      project.retainsDuplicatePackages,
      project.forceConsistentCasingInFileNames,
      project.specifiesLib,
      project.allowJs,
      project.maxNodeModuleJsDepth,
      project.checkJs,
      project.errors.moved(),
      project.problems.moved(),
      project.hasConfigFile,
      project.suppressOutputPathCheck,
      project.outDir.moved(),
      project.rootDir.moved(),
      project.declarationDir.moved(),
      project.referencedOutputs.moved(),
      project.projectFiles,
      project.referencedProjects.moved(),
      project.useCaseSensitiveFileNames,
      project.referencedOptions.moved(),
      project.writesDeclarationFiles,
      project.configPath.moved(),
      project.ownRoots,
      project.rootsReadWhenNamed.moved(),
      project.declarationsOfLastResort.moved(),
      project.typeRootOfLastResort,
      project.namesBunTypesByItself,
      project.takesAotSourcesLast,
      project.ordersFilesAsListed,
      project.fileSpecs.moved(),
      project.includeSpecs.moved(),
      project.isDefaultIncludeSpec,
      project.noEmit,
      project.emitDeclarationOnly,
      project.composite,
      project.writesSourceMaps,
      project.writesDeclarationMaps,
      project.specifiesSourceOrMapRoot,
      project.target,
      project.module,
      project.resolvesLikeNode,
      project.importsNeedNoExtension,
      project.resolvesLikeNode16,
      project.specifiesModuleResolution,
      project.baseUrl.moved(),
      project.isClassic,
      project.forbidsSelfNameReferences,
      project.forbidsSyntheticDefaultImports,
      project.moduleDetection,
      project.files.moved(),
      project.jsxImportSource.moved(),
      project.jsxRuntime.moved(),
      project.jsx,
      project.useDefineForClassFields,
      project.emitStandardClassFields,
      project.reportsDefineForClassFields,
      project.reportsStandardClassFields,
      project.isolatedModules,
      project.isolatedModulesReported,
      project.preserveConstEnums,
      project.verbatimModuleSyntax,
      project.allowImportingTsExtensions,
      project.rewriteRelativeImportExtensions,
      project.allowUmdGlobalAccess,
      project.erasableSyntaxOnly,
      project.isolatedDeclarations,
      project.emitsDeclarations,
      project.noEmitOnError,
      project.removeComments,
      project.isIncremental,
      project.isBuild,
      project.buildInfoFileName.moved(),
      project.noErrorTruncation,
      project.emitDecoratorMetadata,
      project.stripsInternalDeclarations,
      project.importHelpers,
      project.allowArbitraryExtensions,
      project.jsxFactory.moved(),
      project.jsxFragmentFactory.moved(),
      project.reactNamespace.moved(),
    ),
  );
  for (const customCondition of context.inputs.code.customConditions.all()) options.customConditions.push(customCondition.clone());
  if (resolverTranspilesByWorkingDirectory(context.resolver)) options.transpileAs(program);
  return options.moved();
}

function readSolution(context: Pinned<CodeLoadContext>, configPath: Bytes): Solution | null {
  const { host, options: program, isCaseSensitive } = context;
  let kept: Pinned<Session> | null = null;
  let nearest: Pinned<Project>;
  try {
    let result: Pinned<Project> | null;
    try {
      const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
      const session = pinned(Session.new());
      kept = session;
      result = loadForBuild(dynCodeHostAsHost, session, configPath);
    } catch (e) {
      if (!(e instanceof ThrownVecConfigError)) throw e;
      result = null;
    }
    if (result === null) return null;
    nearest = result;
  } finally {
    if (kept !== null) kept.drop();
  }
  if (!nearest.onlyHasReferences()) return null;
  const referenced = pinned(loadReferencedProjectsForBuild(new DynCodeHostAsHost(host), nearest));
  const all = referenced.all();
  const projects = pinned(new Vec<ReferencedProject>());
  for (const item of all) {
    const f = (project: Pinned<Project>): ReferencedProject | null => {
      const bufs = project.files.all();
      const isProgram = isSamePath(project.configPath.bytes(), program.configPath.bytes(), isCaseSensitive);
      let options: Pinned<Options> | null;
      if (isProgram) {
        options = null;
      } else {
        const path = project.configPath;
        let kept: Pinned<Session> | null = null;
        let stated: Pinned<Project>;
        try {
          let project: Pinned<Project> | null;
          try {
            const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
            const session = pinned(Session.new());
            kept = session;
            project = loadOptionsForBuild(dynCodeHostAsHost, session, path.bytes());
          } catch (e) {
            if (!(e instanceof ThrownVecConfigError)) throw e;
            project = null;
          }
          if (project === null) return null;
          stated = project;
        } finally {
          if (kept !== null) kept.drop();
        }
        options = governingOptions(context, stated.options.moved());
      }
      const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const buf of bufs) {
        const path = toPath(buf.bytes(), isCaseSensitive);
        const pathBuf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        set.insert(pathBuf);
      }
      return new ReferencedProject(set, options);
    };
    const referencedProject = f(item);
    if (referencedProject === null) continue;
    projects.push(referencedProject);
  }
  return new Solution(projects);
}

function installedPackageDirectory(directory: Bytes): Bytes | null {
  const modulePathParts = nodeModulePathParts(inside(directory, NOTHING).bytes());
  if (modulePathParts === null) return null;
  const end = modulePathParts[2];
  return cut(directory, 0, Math.min(end, directory.length));
}

function lenientOptions(program: Pinned<Options>, packageDirectory: Bytes): Options {
  const base = pinned(program.clone());
  const baseDir = pinned(Buf.of(packageDirectory));
  const pathsBaseDir = pinned(Buf.of(packageDirectory));
  return new Options(
    base.allowsEsModuleMark,
    base.buildsExecutable,
    baseDir.moved(),
    /* paths */ new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>(),
    pathsBaseDir.moved(),
    base.skipLibCheck,
    base.skipDefaultLibCheck,
    base.noCheck,
    base.keepsTypeErrorsToItself,
    base.keepsComments,
    base.capturesSuggestions,
    base.emitsFirst,
    base.currentDirectory.moved(),
    base.libDir.moved(),
    base.libs.moved(),
    base.noLib,
    base.libReplacement,
    base.traceResolution,
    base.types,
    base.typeRoots,
    base.noResolve,
    base.importsOfSourcesAddNoFile,
    base.customConditions.moved(),
    base.resolvePackageJsonExports,
    base.resolvePackageJsonImports,
    /* rootDirs */ new Vec<Pinned<Buf>>(),
    base.moduleSuffixes.moved(),
    base.preserveSymlinks,
    /* noUncheckedIndexedAccess */ false,
    /* noPropertyAccessFromIndexSignature */ false,
    /* strictBuiltinIteratorReturn */ false,
    /* exactOptionalPropertyTypes */ false,
    base.experimentalDecorators,
    /* strictNullChecks */ false,
    /* noImplicitAny */ false,
    /* specifiesNoImplicitAny */ false,
    /* strictFunctionTypes */ false,
    /* strictBindCallApply */ false,
    /* useUnknownInCatchVariables */ false,
    /* strictPropertyInitialization */ false,
    /* noImplicitThis */ false,
    /* allowUnreachableCode */ true,
    /* allowUnusedLabels */ true,
    /* noImplicitReturns */ false,
    /* noImplicitOverride */ false,
    /* noFallthroughCasesInSwitch */ false,
    /* noUnusedLocals */ false,
    /* noUnusedParameters */ false,
    base.resolveJsonModule,
    /* noUncheckedSideEffectImports */ false,
    base.retainsDuplicatePackages,
    base.forceConsistentCasingInFileNames,
    base.specifiesLib,
    base.allowJs,
    base.maxNodeModuleJsDepth,
    base.checkJs,
    /* errors */ new Vec<u32>(),
    /* problems */ new Records<Problem>(),
    /* hasConfigFile */ false,
    base.suppressOutputPathCheck,
    /* outDir */ new Buf(),
    /* rootDir */ new Buf(),
    /* declarationDir */ new Buf(),
    /* referencedOutputs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
    /* projectFiles */ null,
    /* referencedProjects */ HashMap.default2(OfU32),
    base.useCaseSensitiveFileNames,
    /* referencedOptions */ new Vec<Pinned<Options>>(),
    base.writesDeclarationFiles,
    /* configPath */ new Buf(),
    /* ownRoots */ null,
    base.rootsReadWhenNamed.moved(),
    base.declarationsOfLastResort.moved(),
    base.typeRootOfLastResort,
    base.namesBunTypesByItself,
    base.takesAotSourcesLast,
    base.ordersFilesAsListed,
    /* fileSpecs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
    /* includeSpecs */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
    base.isDefaultIncludeSpec,
    base.noEmit,
    base.emitDeclarationOnly,
    base.composite,
    base.writesSourceMaps,
    base.writesDeclarationMaps,
    base.specifiesSourceOrMapRoot,
    base.target,
    base.module,
    base.resolvesLikeNode,
    base.importsNeedNoExtension,
    base.resolvesLikeNode16,
    base.specifiesModuleResolution,
    /* baseUrl */ new Buf(),
    base.isClassic,
    base.forbidsSelfNameReferences,
    /* forbidsSyntheticDefaultImports */ false,
    base.moduleDetection,
    /* files */ new Vec<Pinned<Buf>>(),
    base.jsxImportSource.moved(),
    base.jsxRuntime.moved(),
    base.jsx,
    base.useDefineForClassFields,
    base.emitStandardClassFields,
    base.reportsDefineForClassFields,
    base.reportsStandardClassFields,
    /* isolatedModules */ false,
    /* isolatedModulesReported */ false,
    base.preserveConstEnums,
    /* verbatimModuleSyntax */ false,
    /* allowImportingTsExtensions */ true,
    /* rewriteRelativeImportExtensions */ false,
    /* allowUmdGlobalAccess */ true,
    /* erasableSyntaxOnly */ false,
    /* isolatedDeclarations */ false,
    base.emitsDeclarations,
    base.noEmitOnError,
    base.removeComments,
    base.isIncremental,
    base.isBuild,
    base.buildInfoFileName.moved(),
    base.noErrorTruncation,
    base.emitDecoratorMetadata,
    base.stripsInternalDeclarations,
    base.importHelpers,
    base.allowArbitraryExtensions,
    base.jsxFactory.moved(),
    base.jsxFragmentFactory.moved(),
    base.reactNamespace.moved(),
  );
}

function makeTheSameProgram(a: Pinned<Options>, b: Pinned<Options>): boolean {
  const holds =
    a.strictNullChecks === b.strictNullChecks &&
    a.strictFunctionTypes === b.strictFunctionTypes &&
    a.strictBindCallApply === b.strictBindCallApply &&
    a.strictBuiltinIteratorReturn === b.strictBuiltinIteratorReturn &&
    a.exactOptionalPropertyTypes === b.exactOptionalPropertyTypes &&
    a.allowJs === b.allowJs &&
    a.maxNodeModuleJsDepth === b.maxNodeModuleJsDepth &&
    a.resolveJsonModule === b.resolveJsonModule &&
    a.allowArbitraryExtensions === b.allowArbitraryExtensions &&
    b.libs.all().every(x => a.libs.all().some(other => isSame(other.bytes(), x.bytes())));
  return holds && a.libs.all().every(x => b.libs.all().some(other => isSame(other.bytes(), x.bytes())));
}

export function filesModuleOptions(self: Files, file: FileId): Pinned<Options> {
  "use inline";
  if (self.codeGraph.isCompileBuild) return self.compilerOptionsForFile(file);
  return self.options;
}

/** Whether the type errors that this program finds in the file are the ones that the file's own project finds. */
export function filesMatchesOwnProjectChecks(self: Files, file: FileId): boolean {
  const program = self.options;
  const project = filesModuleOptions(self, file);
  if (!filesNeedsAnotherProgram(self, file)) return true;
  const holds =
    program.strictNullChecks === project.strictNullChecks &&
    program.strictFunctionTypes === project.strictFunctionTypes &&
    program.strictBindCallApply === project.strictBindCallApply &&
    program.strictBuiltinIteratorReturn === project.strictBuiltinIteratorReturn &&
    program.exactOptionalPropertyTypes === project.exactOptionalPropertyTypes &&
    project.libs.all().every(x => program.libs.all().some(other => isSame(other.bytes(), x.bytes())));
  return holds;
}

export function filesNeedsAnotherProgram(self: Files, file: FileId): boolean {
  const program = self.options;
  const project = filesModuleOptions(self, file);
  return program !== project && project.hasConfigFile && !makeTheSameProgram(program, project);
}

export function filesUsageOptions<U extends UsageImporter>(self: Files, usage: U): Pinned<Options> {
  "use inline";
  const file = usageImporter(usage);
  if (file !== null) return filesModuleOptions(self, file);
  return self.options;
}
