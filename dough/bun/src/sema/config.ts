"use on demand";
"use among threads";
import { Buf, charInBytes, concat, stripSuffix, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isSame,
  isText,
  lower,
  startsWithText,
  storeWtf8,
} from "../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../rust/formatting.ts";
import { allFrom, anyFrom, positionFrom } from "../../rust/lists.ts";
import { type Aim, aim, oneOf } from "../../rust/pointers.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { toLowercaseChar } from "../../rust/texts.ts";
import { Pulled, Vec, mappedList, orderOfAll, pinned, vecOf } from "../../rust/vec.ts";
import { ch, int, latin1, letters } from "dough";
import { replaceOwned } from "../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  lastIndexOf,
  split,
  splitAny,
} from "../bun-core/string/immutable.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { vecU8EqPartialEq, vecU8Hash } from "../common/answers.ts";
import { OfBuf } from "../common/manuals.ts";
import { ThrownVecConfigError } from "../common/records.ts";
import { type Cow, CowKind, cowDeref, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { replacen } from "../model/bstr/ext-slice.ts";
import { DynAny } from "../model/core/any.ts";
import "../model/rustc-hash.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import {
  DeclarationKind,
  In,
  type Problem as SemaConfigOptionsProblem,
  converted,
  isEnum,
  isFilePath,
  isList,
  problems as semaConfigOptionsProblems,
} from "./config-options.ts";
import {
  type Diagnostic,
  DiagnosticKind,
  ExprKindTag,
  IdList,
  type PropId,
  PropKind,
  Span,
  exprIdFrom,
  isParenthesized,
  propIdFrom,
} from "./hir.ts";
import {
  type Json,
  JsonKind,
  TsConfigSourceFile,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
  jsonGet,
  jsonIntoObject,
  jsonStringify,
} from "./json.ts";
import { IN_CONFIGURATION } from "./program.ts";
import {
  type DynHost,
  Options,
  ancestors,
  basename,
  combinePaths,
  containsPath,
  displayedPath,
  equateStringCaseInsensitive,
  fileExtensionIsOneOf,
  getBaseFileName,
  getPathComponents,
  getRelativePathFromDirectory,
  inside,
  isCasedSinceUnicode16,
  isRootedDiskPath,
  isSamePath,
  join,
  knownExtension,
  parentDirectory,
  removeFileExtension,
  resolveConfig,
  scriptKindIsJavascript,
  supportedExtensions,
  toPath,
  typescriptPath,
} from "./resolve.ts";
import { Session } from "./session.ts";
import { sharedSort, sharedSortBy } from "./util.ts";
import { ConfigLocationKind, Problem as SemaVerifyProblem } from "./verify.ts";
import { GuardedBy2 } from "../threading/guarded.ts";

class ConfigRawAsAny extends DynAny {
  constructor(readonly it: Pinned<Raw>) {
    super();
  }
}

const CONFIG_NAMES: [Bytes, Bytes] = [letters("tsconfig.json"), letters("jsconfig.json")];

const FIND_CONFIG_OF_PACKAGE_TABLE: Lasting<Bytes[]> = [CONFIG_NAMES[0], CONFIG_NAMES[1]];

const PROJECT_FROM_RAW_TABLE: Lasting<Bytes[]> = [letters("outDir"), letters("declarationDir")];

function optionMatchFilesListedDefault(): Pinned<Listed> | null {
  return null;
}

/** A configuration file error: TypeScript's message code and the message arguments. */
export class ConfigError implements Value {
  constructor(
    public code: u32,
    readonly args: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Its span, if it has one: file, start, end. */
    public at: [Pinned<Buf>, u32, u32] | null,
    /** The message chain below it: indentation level, code, message arguments. */
    readonly chain: Inline<Pinned<Vec<[u32, u32, Pinned<Vec<Pinned<Buf>>>]>>>,
    /**
     * `GetProgramDiagnostics`, not `GetConfigFileParsingDiagnostics`: the file could be read, but its options are
     * inconsistent.
     */
    public isAboutOptions: boolean,
    /**
     * `RelatedInformation`: span, code and message arguments. It's in the same file as `at`, or in the project's
     * configuration file if `at` is `null`.
     */
    readonly related: Inline<Pinned<Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>>>,
    /** The file, or one it extends, is missing, is not JSON, or extends itself: what was read is not what was written. */
    public isUnreadable: boolean,
  ) {}

  moved(): ConfigError {
    return new ConfigError(
      this.code,
      this.args.moved(),
      this.at,
      this.chain.moved(),
      this.isAboutOptions,
      this.related.moved(),
      this.isUnreadable,
    );
  }

  become(this: Pinned<ConfigError>, other: ConfigError): void {
    this.code = other.code;
    this.args.become(other.args);
    this.at = other.at;
    this.chain.become(other.chain);
    this.isAboutOptions = other.isAboutOptions;
    this.related.become(other.related);
    this.isUnreadable = other.isUnreadable;
  }

  clone(this: Pinned<ConfigError>): ConfigError {
    const buf = this.at;
    return new ConfigError(
      this.code,
      vecOf(this.args.all().map(x => pinned(x.clone()))),
      /* at */ buf !== null ? [buf[0].clone(), buf[1], buf[2]] : null,
      vecOf(this.chain.all().map(x => [x[0], x[1], pinned(vecOf(x[2].all().map(x => pinned(x.clone()))))])),
      this.isAboutOptions,
      vecOf(this.related.all().map(x => [x[0], x[1], x[2], pinned(vecOf(x[3].all().map(x => pinned(x.clone()))))])),
      this.isUnreadable,
    );
  }

  static unreadable(code: u32, args: Lasting<Bytes[]>): ConfigError {
    "use inline";
    const base = pinned(ConfigError.new(code, args));
    return new ConfigError(
      base.code,
      base.args.moved(),
      base.at,
      base.chain.moved(),
      base.isAboutOptions,
      base.related.moved(),
      /* isUnreadable */ true,
    );
  }

  static new(code: u32, args: Lasting<Bytes[]>): ConfigError {
    const all = mappedList<Bytes, Pinned<Buf>>(args, item => Buf.of(item));
    return new ConfigError(
      code,
      /* args */ all.moved(),
      /* at */ null,
      /* chain */ new Vec<[u32, u32, Pinned<Vec<Pinned<Buf>>>]>(),
      /* isAboutOptions */ false,
      /* related */ new Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>(),
      /* isUnreadable */ false,
    );
  }

  /**
   * Converts `problems` in the configuration file at `configPath`, which may not exist. The file is parsed once for
   * all of them, because each of thousands of `paths` can have one. Its syntax tree stays in `session`.
   */
  static fromProblems<U extends SemaVerifyProblem>(
    host: DynHost,
    session: Pinned<Session>,
    configPath: Bytes,
    problems: Lasting<U[]>,
  ): Records<ConfigError> {
    if (problems.length === 0) return new Records<ConfigError>();
    const cow = configPath.length !== 0 ? host.read(configPath) : undefined;
    const cow2 = cow !== undefined ? cow : null;
    const file = cow2 !== null ? TsConfigSourceFile.parse(host, session, cow2) : null;
    const all = pinned(new Records<ConfigError>());
    all.reserve(problems.length);
    for (const item of problems) all.push(ConfigError.fromProblem(file, configPath, item));
    return all.moved();
  }

  /**
   * Converts `problems` in the configuration file at `configPath`, which may not exist. The file is parsed once for
   * all of them, because each of thousands of `paths` can have one. Its syntax tree stays in `session`.
   */
  static fromProblemsRecords(
    host: DynHost,
    session: Pinned<Session>,
    configPath: Bytes,
    problems: Pinned<Records<SemaVerifyProblem>>,
  ): Records<ConfigError> {
    const problems2 = problems.all();
    if (problems2.length === 0) return new Records<ConfigError>();
    const cow = configPath.length !== 0 ? host.read(configPath) : undefined;
    const cow2 = cow !== undefined ? cow : null;
    const file = cow2 !== null ? TsConfigSourceFile.parse(host, session, cow2) : null;
    const records = pinned(new Records<ConfigError>());
    records.reserve(problems2.length);
    for (const item of problems2) records.push(ConfigError.fromProblem(file, configPath, item));
    return records.moved();
  }

  static fromProblem(file: Pinned<TsConfigSourceFile> | null, configPath: Bytes, problem: Pinned<SemaVerifyProblem>): ConfigError {
    const x = file !== null ? problem.spanIn(file) : null;
    const at: [Pinned<Buf>, u32, u32] | null = x !== null ? [Buf.of(configPath), x[0], x[1]] : null;
    // Only a problem that's itself reported in a program file (`Files.include_problems_in`) has related
    // information in one, and those don't come through here.
    const code = problem.code;
    const x2 = pinned(vecOf(problem.args.all().map(x => pinned(x.clone()))));
    const x3 = pinned(
      vecOf<[u32, u32, Pinned<Vec<Pinned<Buf>>>]>(
        problem.chain.all().map(x => [x[0], x[1], pinned(vecOf(x[2].all().map(x => pinned(x.clone()))))]),
      ),
    );
    const all = problem.related.all();
    const vec = pinned(new Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>());
    for (const item of all) {
      if (item[0] !== IN_CONFIGURATION) continue;
      vec.push([item[1], item[2], item[3], new Vec<Pinned<Buf>>()]);
    }
    return new ConfigError(
      code,
      /* args */ x2.moved(),
      at,
      /* chain */ x3.moved(),
      /* isAboutOptions */ true,
      /* related */ vec.moved(),
      /* isUnreadable */ false,
    );
  }
}

/** `core.ProjectReference` */
export class ProjectReference implements Value {
  constructor(
    /** The referenced project's directory or configuration file. */
    readonly path: Pinned<Buf>,
    readonly circular: boolean,
  ) {}

  clone(): ProjectReference {
    return new ProjectReference(this.path.clone(), this.circular);
  }
}

/** `ParsedCommandLine` */
export class Project implements Value {
  constructor(
    /** The configuration file. Empty if there is none. */
    readonly configPath: Inline<Pinned<Buf>>,
    readonly options: Inline<Pinned<Options>>,
    /** The root files in TypeScript's order: the entries of `files`, then the matches of `include`. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The directory that `exclude` is relative to. */
    readonly base: Inline<Pinned<Buf>>,
    /** `exclude`, or by default the directories the project writes to. */
    readonly exclude: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly references: Inline<Pinned<Vec<ProjectReference>>>,
    /** `ProjectReferences() != nil`: `references` is an array, whatever it contains. */
    readonly hasReferences: boolean,
    readonly errors: Inline<Pinned<Records<ConfigError>>>,
    /**
     * The merged `compilerOptions` of all the files that were read, which `options` is built from. `paths` is omitted,
     * because there can be thousands and `options.paths` has them.
     */
    readonly rawCompilerOptions: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    readonly written: VerbatimSpecs,
    /** Of a project that was loaded without listing its root files: `files` is empty, and this lists them. */
    public unlistedFiles: RootFileSpecs | null,
  ) {}

  moved(): Project {
    return new Project(
      this.configPath.moved(),
      this.options.moved(),
      this.files.moved(),
      this.base.moved(),
      this.exclude.moved(),
      this.references.moved(),
      this.hasReferences,
      this.errors.moved(),
      this.rawCompilerOptions.moved(),
      this.written,
      this.unlistedFiles,
    );
  }

  clone(this: Pinned<Project>): Project {
    const unlistedFiles = this.unlistedFiles;
    return new Project(
      this.configPath.clone(),
      this.options.clone(),
      vecOf(this.files.all().map(x => pinned(x.clone()))),
      this.base.clone(),
      vecOf(this.exclude.all().map(x => pinned(x.clone()))),
      vecOf(this.references.all().map(x => x.clone())),
      this.hasReferences,
      recordsOver(recordsMade(this.errors.length, i => pinned(this.errors.room[i].clone()))),
      vecOf(this.rawCompilerOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      this.written.clone(),
      unlistedFiles !== null ? unlistedFiles.clone() : null,
    );
  }

  onlyHasReferences(this: Pinned<Project>): boolean {
    "use inline";
    return this.files.length === 0 && this.references.length !== 0;
  }

  listFiles(this: Pinned<Project>, host: DynHost): void {
    const unlisted = this.unlistedFiles;
    this.unlistedFiles = null;
    if (unlisted !== null) {
      this.files.become(unlisted.list(host, given => {}));
      this.options.files.become(vecOf(this.files.all().map(x => pinned(x.clone()))));
    }
  }

  /** Returns the files the project would have if it included the whole directory `dir`, minus what it excludes. */
  filesUnder(this: Pinned<Project>, host: DynHost, dir: Bytes): Vec<Pinned<Buf>> {
    "use inline";
    const include = pinned(join(dir, letters("**/*")));
    return fileNamesFromSpecs(host, this.base.bytes(), this.options, [], [include], this.exclude.all());
  }

  roots(this: Pinned<Project>, host: DynHost): Roots {
    return this.rootsLess(host, this.exclude.all());
  }

  /** `roots`, as if the project wrote no `exclude`. */
  rootsWithWhatIsExcluded(this: Pinned<Project>, host: DynHost): Roots {
    return this.rootsLess(host, []);
  }

  rootsLess(this: Pinned<Project>, host: DynHost, exclude: Lasting<Pinned<Buf>[]>): Roots {
    const caseSensitive = host.isCaseSensitive();
    const all = this.options.includeSpecs.all();
    const include = pinned(new Vec<Pinned<Buf>>());
    include.reserve(all.length);
    for (const item of all) include.push(item[1].clone());
    const base = pinned(join(NOTHING, this.base.bytes()));
    const builtins = supportedExtensions(this.options);
    const allowJs = this.options.allowJs;
    const extraFileExtensions = host.extraFileExtensions();
    const patterns = GlobMatcher.new(include.all(), exclude, base.bytes(), caseSensitive, Usage.Files);
    const base2 = mappedList<Bytes, Pinned<Buf>>(PathParts.splitDirectory(typescriptPath(base.bytes())).all(), item => Buf.of(item));
    const bufs = this.options.fileSpecs.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push(buf[1].clone());
    const hasInclude = include.length !== 0;
    const globPatterns = patterns.includes.all();
    const vec2 = pinned(new Vec<boolean>());
    vec2.reserve(globPatterns.length);
    for (const globPattern of globPatterns) {
      const components = globPattern.components.all();
      const bufs = base2.all();
      const count = Math.min(components.length, bufs.length);
      let holds = globPattern.components.length >= base2.length;
      if (holds) {
        let found: boolean = true;
        for (let i = 0; i < count; i++) {
          const it = components[i];
          const buf = bufs[i];
          if (!(it.kind === ComponentKind.Literal && isSame(it.value.bytes(), buf.bytes()))) {
            found = false;
            break;
          }
        }
        holds = found;
      }
      vec2.push(holds);
    }
    const globPatterns2 = patterns.excludes.all();
    const vec3 = pinned(new Vec<boolean>());
    vec3.reserve(globPatterns2.length);
    for (const item of globPatterns2) {
      const components = item.components.all();
      const bufs = base2.all();
      const count = Math.min(components.length, bufs.length);
      let holds = item.components.length >= base2.length;
      if (holds) {
        let found: boolean = true;
        for (let i = 0; i < count; i++) {
          const it = components[i];
          const buf = bufs[i];
          if (!(it.kind === ComponentKind.Literal && isSame(it.value.bytes(), buf.bytes()))) {
            found = false;
            break;
          }
        }
        holds = found;
      }
      vec3.push(holds);
    }
    const extensionGroups = supportedExtensions(this.options);
    const vec4 = pinned(new Vec<Pinned<Buf>>());
    for (const extraFileExtension of extraFileExtensions) {
      if (!(allowJs || !scriptKindIsJavascript(extraFileExtension[1]))) continue;
      const it = extraFileExtension[0].bytes();
      if (!!builtins.some(x => x.some(other => isSame(other, it)))) continue;
      vec4.push(Buf.of(extraFileExtension[0].bytes()));
    }
    return new Roots(
      /* literal */ vec.moved(),
      hasInclude,
      patterns,
      base2.moved(),
      /* includeBeginsWithBase */ vec2.moved(),
      /* excludeBeginsWithBase */ vec3.moved(),
      extensionGroups,
      /* extraExtensions */ vec4.moved(),
      caseSensitive,
    );
  }

  /** `GetBuildInfoFileName` under `tsc -b` (`options.Build`), where every project has one, incremental or not. */
  getBuildInfoFileName(this: Pinned<Project>): Buf {
    const found =
      this.rawCompilerOptions.all().find(([name]) => {
        return isText(name.bytes(), "tsBuildInfoFile");
      }) ?? null;
    const specified = found !== null ? jsonAsStr(found[1]) : null;
    if (specified !== null && specified.length !== 0) return Buf.of(specified);
    if (this.configPath.length === 0) return new Buf();
    const config = removeFileExtension(this.configPath.bytes());
    const options = this.options;
    let name: Pinned<Buf>;
    if (options.outDir.length === 0) {
      name = Buf.of(config);
    } else if (options.rootDir.length === 0) {
      name = join(options.outDir.bytes(), basename(config));
    } else {
      const isCaseSensitive = options.useCaseSensitiveFileNames;
      const relative = pinned(getRelativePathFromDirectory(options.rootDir.bytes(), config, isCaseSensitive));
      name = join(options.outDir.bytes(), relative.bytes());
    }
    name.addText(".tsbuildinfo");
    return name.moved();
  }
}

/** `files`, `include` and `exclude` of a project, and the options that decide which files they match. */
export class RootFileSpecs implements Value {
  constructor(
    readonly base: Pinned<Buf>,
    readonly literal: Pinned<Vec<Pinned<Buf>>>,
    readonly include: Pinned<Vec<Pinned<Buf>>>,
    readonly exclude: Pinned<Vec<Pinned<Buf>>>,
    readonly allowJs: boolean,
    readonly resolveJsonModule: boolean,
  ) {}

  clone(): RootFileSpecs {
    return new RootFileSpecs(
      this.base.clone(),
      vecOf(this.literal.all().map(x => pinned(x.clone()))),
      vecOf(this.include.all().map(x => pinned(x.clone()))),
      vecOf(this.exclude.all().map(x => pinned(x.clone()))),
      this.allowJs,
      this.resolveJsonModule,
    );
  }

  /** `onMatch` gets each file that `include` matches as soon as its directory is listed. A few of them aren't in the result. */
  list(host: DynHost, onMatch: (a: Bytes) => void): Vec<Pinned<Buf>> {
    const base = pinned(Options.default());
    const options = pinned(
      new Options(
        base.allowsEsModuleMark,
        base.buildsExecutable,
        base.baseDir.moved(),
        base.paths,
        base.pathsBaseDir.moved(),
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
        base.rootDirs.moved(),
        base.moduleSuffixes.moved(),
        base.preserveSymlinks,
        base.noUncheckedIndexedAccess,
        base.noPropertyAccessFromIndexSignature,
        base.strictBuiltinIteratorReturn,
        base.exactOptionalPropertyTypes,
        base.experimentalDecorators,
        base.strictNullChecks,
        base.noImplicitAny,
        base.specifiesNoImplicitAny,
        base.strictFunctionTypes,
        base.strictBindCallApply,
        base.useUnknownInCatchVariables,
        base.strictPropertyInitialization,
        base.noImplicitThis,
        base.allowUnreachableCode,
        base.allowUnusedLabels,
        base.noImplicitReturns,
        base.noImplicitOverride,
        base.noFallthroughCasesInSwitch,
        base.noUnusedLocals,
        base.noUnusedParameters,
        this.resolveJsonModule,
        base.noUncheckedSideEffectImports,
        base.retainsDuplicatePackages,
        base.forceConsistentCasingInFileNames,
        base.specifiesLib,
        this.allowJs,
        base.maxNodeModuleJsDepth,
        base.checkJs,
        base.errors.moved(),
        base.problems.moved(),
        base.hasConfigFile,
        base.suppressOutputPathCheck,
        base.outDir.moved(),
        base.rootDir.moved(),
        base.declarationDir.moved(),
        base.referencedOutputs.moved(),
        base.projectFiles,
        base.referencedProjects.moved(),
        base.useCaseSensitiveFileNames,
        base.referencedOptions.moved(),
        base.writesDeclarationFiles,
        base.configPath.moved(),
        base.ownRoots,
        base.rootsReadWhenNamed.moved(),
        base.declarationsOfLastResort.moved(),
        base.typeRootOfLastResort,
        base.namesBunTypesByItself,
        base.takesAotSourcesLast,
        base.ordersFilesAsListed,
        base.fileSpecs.moved(),
        base.includeSpecs.moved(),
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
        base.baseUrl.moved(),
        base.isClassic,
        base.forbidsSelfNameReferences,
        base.forbidsSyntheticDefaultImports,
        base.moduleDetection,
        base.files.moved(),
        base.jsxImportSource.moved(),
        base.jsxRuntime.moved(),
        base.jsx,
        base.useDefineForClassFields,
        base.emitStandardClassFields,
        base.reportsDefineForClassFields,
        base.reportsStandardClassFields,
        base.isolatedModules,
        base.isolatedModulesReported,
        base.preserveConstEnums,
        base.verbatimModuleSyntax,
        base.allowImportingTsExtensions,
        base.rewriteRelativeImportExtensions,
        base.allowUmdGlobalAccess,
        base.erasableSyntaxOnly,
        base.isolatedDeclarations,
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
      ),
    );
    return fileNamesFromSpecsNoting(
      host,
      this.base.bytes(),
      options,
      [this.literal.all(), this.include.all(), this.exclude.all()],
      onMatch,
    );
  }
}

/**
 * `files`, `include` and `exclude` exactly as written in the file that sets them. Entries from an extended file aren't
 * made relative to the extending file, and nothing is dropped. `null` if no file sets it. This isn't how TypeScript
 * interprets them. `bun lint`'s import graph reads them for oxlint's rule about which files a `tsconfig.json` applies
 * to.
 */
class VerbatimSpecs implements Value {
  constructor(
    readonly files: Pinned<Vec<Pinned<Buf>>> | null,
    readonly include: Pinned<Vec<Pinned<Buf>>> | null,
    readonly exclude: Pinned<Vec<Pinned<Buf>>> | null,
  ) {}

  clone(): VerbatimSpecs {
    const files = this.files;
    const include = this.include;
    const exclude = this.exclude;
    return new VerbatimSpecs(
      files !== null ? vecOf(files.all().map(x => pinned(x.clone()))) : null,
      include !== null ? vecOf(include.all().map(x => pinned(x.clone()))) : null,
      exclude !== null ? vecOf(exclude.all().map(x => pinned(x.clone()))) : null,
    );
  }
}

/**
 * Decides whether a file is a root file of a project using only `files`, `include` and `exclude`, without listing
 * directories. It's for a caller that already has a file, and a project that was read through a host that can't list
 * directories.
 */
export class Roots implements Value {
  constructor(
    /** `files`, as paths. */
    readonly literal: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly hasInclude: boolean,
    readonly patterns: GlobMatcher,
    /**
     * The path components of the directory the patterns are relative to, and which patterns begin with them. That part
     * of a path is compared once instead of once per pattern.
     */
    readonly base: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly includeBeginsWithBase: Inline<Pinned<Vec<boolean>>>,
    readonly excludeBeginsWithBase: Inline<Pinned<Vec<boolean>>>,
    /** `supportedExtensions`, `extra_supported_extensions` */
    readonly extensionGroups: Lasting<Lasting<Bytes[]>[]>,
    readonly extraExtensions: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly caseSensitive: boolean,
  ) {}

  moved(): Roots {
    return new Roots(
      this.literal.moved(),
      this.hasInclude,
      this.patterns,
      this.base.moved(),
      this.includeBeginsWithBase.moved(),
      this.excludeBeginsWithBase.moved(),
      this.extensionGroups,
      this.extraExtensions.moved(),
      this.caseSensitive,
    );
  }

  /**
   * True if `getFileNamesFromConfigSpecs` would find the file, which must exist and not be a JSON file. `isFile` is
   * called for sibling files with the same name and another extension, because `a.ts` replaces `a.js`.
   */
  has(this: Pinned<Roots>, file: SplitFilePath, isFile: (a: Bytes) => boolean): boolean {
    const path = file.path;
    if (this.literal.all().some(x => isSamePath(x.bytes(), path, this.caseSensitive))) return true;
    if (!this.matches(file)) return false;
    // `hasFileWithHigherPriorityExtension`
    for (const extension of extensionGroup(path, this.extensionGroups).all()) {
      if (endsWith(path, extension) && (!isText(extension, ".ts") || !endsWithText(path, ".d.ts"))) break;
      // A declaration file has always been loaded alongside its JavaScript.
      if (isText(extension, ".d.ts") && (endsWithText(path, ".js") || endsWithText(path, ".jsx"))) continue;
      const other = pinned(changeExtension(path, extension));
      const otherPath = other.bytes();
      if (
        (this.literal.all().some(x => isSamePath(x.bytes(), otherPath, this.caseSensitive)) ||
          this.matches(SplitFilePath.new(other.bytes()))) &&
        isFile(other.bytes())
      )
        return false;
    }
    return true;
  }

  /** True if `include` matches the file and `exclude` doesn't. */
  matches(this: Pinned<Roots>, file: SplitFilePath): boolean {
    const { path, names: directory } = file;
    let isSupported = this.extensionGroups.some(x => x.some(x => path.length > x.length && endsWith(path, x)));
    if (!isSupported) {
      isSupported = this.extraExtensions.all().some(x => {
        const it = x.bytes();
        return path.length > it.length && endsWith(path, it);
      });
    }
    const whole = new PathParts(directory.all(), NOTHING);
    if (!this.hasInclude || !isSupported) return false;
    const count = this.base.length;
    let holds = directory.length >= count;
    if (holds) {
      const bufs = this.base.all();
      const bytess = directory.all();
      const count = Math.min(bufs.length, bytess.length);
      holds = allFrom(0, count, i => {
        const it = bufs[i];
        const b = bytess[i];
        const a = it.bytes();
        return isSame(a, b) || (!this.caseSensitive && equateStringCaseInsensitive(a, b));
      });
    }
    const isBelowBase = holds;
    const globPatterns = this.patterns.excludes.all();
    const all = this.excludeBeginsWithBase.all();
    const count2 = Math.min(globPatterns.length, all.length);
    const globPatterns2 = this.patterns.includes.all();
    const all2 = this.includeBeginsWithBase.all();
    const count3 = Math.min(globPatterns2.length, all2.length);
    // `GlobMatcher.matchesFile`
    return (
      !anyFrom(0, count2, i => {
        const pattern = globPatterns[i];
        const beginsWithBase = all[i];
        return beginsWithBase ? isBelowBase && pattern.matchParts(whole, count, count, false) : pattern.matches(whole);
      }) &&
      anyFrom(0, count3, i => {
        const pattern = globPatterns2[i];
        const beginsWithBase = all2[i];
        return beginsWithBase ? isBelowBase && pattern.matchParts(whole, count, count, false) : pattern.matches(whole);
      })
    );
  }
}

/** A path split into its components. It's split once for all the projects it's tested against. */
export class SplitFilePath implements Value {
  constructor(
    readonly path: Bytes,
    readonly names: Pinned<Vec<Bytes>>,
  ) {}

  static new(path: Bytes): SplitFilePath {
    const names = pinned(PathParts.splitDirectory(typescriptPath(path)));
    return new SplitFilePath(path, names);
  }
}

/** `ResolveConfigFileNameOfProjectReference` */
export function resolveConfigFileNameOfProjectReference(path: Bytes): Buf {
  "use inline";
  if (endsWithText(path, ".json")) return Buf.of(path);
  return join(path, letters("tsconfig.json"));
}

const CONFIG_DIR_TEMPLATE: Bytes = bytesOf("${configDir}");

/**
 * `findConfigFile`, as `tscCompilation` calls it. Returns the `tsconfig.json` in `dir` or in its nearest ancestor
 * directory that has one.
 */
export function findConfigFile(host: DynHost, dir: Bytes): Pinned<Buf> | null {
  const iterator = pinned(ancestors(dir));
  let found: Pinned<Buf> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const nextJoin = pinned(join(next, letters("tsconfig.json")));
    if (host.isFile(nextJoin.bytes())) {
      found = nextJoin;
      break;
    }
  }
  return found;
}

/**
 * `computeConfigFileName`, for a file in `dir`. Returns the `tsconfig.json`, or else the `jsconfig.json`, in `dir` or
 * in its nearest ancestor directory that has either.
 */
export function findConfig(host: DynHost, dir: Bytes): Pinned<Buf> | null {
  "use inline";
  return findConfigBelow(host, dir, FIND_CONFIG_OF_PACKAGE_TABLE, given => false);
}

/** The `tsconfig.json`, or else the `jsconfig.json`, in `dir` itself. */
export function findConfigIn(host: DynHost, dir: Bytes): Pinned<Buf> | null {
  "use inline";
  return findConfigBelow(host, dir, FIND_CONFIG_OF_PACKAGE_TABLE, given => true);
}

/**
 * `findConfig`, no further up than the directory that has the `package.json`. What's above it configures another
 * project, which the package is published without.
 */
export function findConfigOfPackage(host: DynHost, dir: Bytes): Pinned<Buf> | null {
  "use inline";
  return findConfigBelow(host, dir, FIND_CONFIG_OF_PACKAGE_TABLE, dir => host.isFile(join(dir, letters("package.json")).bytes()));
}

function findConfigBelow(host: DynHost, dir: Bytes, names: Lasting<Bytes[]>, isHighest: (a: Bytes) => boolean): Pinned<Buf> | null {
  const iterator = pinned(ancestors(dir));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    let found: Pinned<Buf> | null = null;
    for (const name of names) {
      const dirJoin = pinned(join(dir, name));
      if (host.isFile(dirJoin.bytes())) {
        found = dirJoin;
        break;
      }
    }
    if (found !== null || endsWithText(dir, "/node_modules") || isHighest(dir)) return found;
  }
  return null;
}

/** One configuration file with its extended configuration files merged in. */
export class Raw implements Value {
  constructor(
    /** `options`. Paths are absolute, or start with `${configDir}`. No value is `null`. */
    readonly compiler: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** `explicitNullFields`: the options that are `null` in `raw`, which only covers the file itself. */
    readonly explicitNullFields: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly files: Inline<Pinned<List>>,
    readonly include: Inline<Pinned<List>>,
    readonly exclude: Inline<Pinned<List>>,
    readonly references: Inline<Pinned<List>>,
    /** `rawConfig.GetOrZero("extends") != nil` */
    public hasExtends: boolean,
    /** See `Project.unlistedFiles`. */
    public leavesRootFilesUnlisted: boolean,
  ) {}

  moved(): Raw {
    return new Raw(
      this.compiler.moved(),
      this.explicitNullFields.moved(),
      this.files.moved(),
      this.include.moved(),
      this.exclude.moved(),
      this.references.moved(),
      this.hasExtends,
      this.leavesRootFilesUnlisted,
    );
  }

  clone(this: Pinned<Raw>): Raw {
    return new Raw(
      vecOf(this.compiler.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      vecOf(this.explicitNullFields.all().map(x => pinned(x.clone()))),
      this.files.clone(),
      this.include.clone(),
      this.exclude.clone(),
      this.references.clone(),
      this.hasExtends,
      this.leavesRootFilesUnlisted,
    );
  }

  static default(): Raw {
    "use inline";
    return new Raw(
      /* compiler */ new Vec<[Pinned<Buf>, Json]>(),
      /* explicitNullFields */ new Vec<Pinned<Buf>>(),
      /* files */ List.default(),
      /* include */ List.default(),
      /* exclude */ List.default(),
      /* references */ List.default(),
      /* hasExtends */ false,
      /* leavesRootFilesUnlisted */ false,
    );
  }
}

/** `files`, `include`, `exclude` or `references`. */
export class List implements Value {
  constructor(
    /** `rawConfig.Has`: the property exists, whatever its value. */
    public isSpecified: boolean,
    /** `propOfRaw.wrongValue` isn't `"no-prop"`: the value is an array. */
    public isArray: boolean,
    /**
     * `propOfRaw.sliceValue`. `convertArrayLiteralElementsToJson` drops `null` elements, and a list of only `null`s is
     * nil. Elements of the wrong type stay in it.
     */
    public items: Pinned<Vec<Json>> | null,
    /** See `VerbatimSpecs`. */
    public verbatim: Pinned<Vec<Json>> | null,
  ) {}

  become(this: Pinned<List>, other: List): void {
    this.isSpecified = other.isSpecified;
    this.isArray = other.isArray;
    this.items = other.items;
    this.verbatim = other.verbatim;
  }

  moved(): List {
    return new List(this.isSpecified, this.isArray, this.items, this.verbatim);
  }

  clone(this: Pinned<List>): List {
    const items = this.items;
    const verbatim = this.verbatim;
    return new List(
      this.isSpecified,
      this.isArray,
      items !== null ? vecOf(items.all().map(x => jsonClone(x))) : null,
      verbatim !== null ? vecOf(verbatim.all().map(x => jsonClone(x))) : null,
    );
  }

  static default(): List {
    return new List(/* isSpecified */ false, /* isArray */ false, /* items */ null, /* verbatim */ null);
  }

  static of(value: Json | null): List {
    const array = value !== null ? jsonAsArray(value) : null;
    let items: Pinned<Vec<Json>> | null;
    if (array !== null) {
      const nonNull = pinned(new Vec<Json>());
      for (const item of array) {
        if (item.kind === JsonKind.Null) continue;
        nonNull.push(jsonClone(item));
      }
      items = array.length === 0 || nonNull.length !== 0 ? nonNull : null;
    } else {
      items = null;
    }
    const isSpecified = value !== null;
    const isArray = array !== null;
    const verbatim: Pinned<Vec<Json>> | null = items !== null ? vecOf(items.all().map(x => jsonClone(x))) : null;
    return new List(isSpecified, isArray, items, verbatim);
  }

  /** The elements that are strings. */
  strings(this: Pinned<List>): Vec<Pinned<Buf>> {
    const items = this.items;
    const all: Lasting<Pinned<Vec<Json>>[]> = items !== null ? [items] : [];
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const part of all) {
      for (const item of part.all()) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        vec.push(Buf.of(str));
      }
    }
    return vec.moved();
  }

  verbatimStrings(this: Pinned<List>): Pinned<Vec<Pinned<Buf>>> | null {
    const verbatim = this.verbatim;
    if (verbatim === null) return null;
    const all = verbatim.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      vec.push(Buf.of(str));
    }
    return vec;
  }

  stringify(this: Pinned<List>): Buf {
    const out = pinned(new Buf());
    const items = this.items;
    const jsons: Pinned<Vec<Json>> | null = items !== null ? vecOf(items.all().map(x => jsonClone(x))) : null;
    jsonStringify({ kind: JsonKind.Array, value: jsons ?? pinned(new Vec<Json>()) }, out);
    return out.moved();
  }
}

/** `startsWithConfigDirTemplate` */
export function startsWithConfigDirTemplate(value: Bytes): boolean {
  "use inline";
  return CONFIG_DIR_TEMPLATE.length <= value.length && eqIgnoreAsciiCase(cut(value, 0, CONFIG_DIR_TEMPLATE.length), CONFIG_DIR_TEMPLATE);
}

/** `getSubstitutedPathWithConfigDirTemplate` */
function substituteConfigDir(value: Bytes, base: Bytes): Buf {
  "use inline";
  return join(base, replacen(value, CONFIG_DIR_TEMPLATE, letters("./"), 1).bytes());
}

export function substituteIfTemplate(value: Bytes, base: Bytes): Pinned<Buf> | null {
  "use inline";
  return startsWithConfigDirTemplate(value) ? substituteConfigDir(value, base) : null;
}

/** `normalizeNonListOptionValue`, for an option that `IsFilePath`. */
export function normalizeNonListOptionValue(value: Bytes, base: Bytes): Buf {
  "use inline";
  const value2 = pinned(replaceOwned(value, letters("\\"), letters("/")));
  if (startsWithConfigDirTemplate(value2.bytes())) return value2.moved();
  return join(base, value2.bytes());
}

/**
 * `ParseCompilerOptions`. A field with its zero value (`""`, or `null` for a nil list) is simply absent from
 * `allOptions`.
 */
function parseCompilerOptions(key: Bytes, value: Json | null, allOptions: Pinned<Vec<[Pinned<Buf>, Json]>>): void {
  allOptions.retain(([name]) => {
    return !isSame(name.bytes(), key);
  });
  if (value !== null) {
    const str = jsonAsStr(value);
    const value2 = !(str !== null && isText(str, "")) ? value : null;
    if (value2 !== null) allOptions.push([Buf.of(key), value2]);
  }
}

/**
 * `mergeCompilerOptions`: the values of `source` take precedence. `""` is its field's zero value, which every reader
 * treats as unspecified, so it isn't copied. `explicitNullFields`: the options that are `null` in `rawSource`, which
 * unsets them. A command line's options are their own `rawSource`.
 */
export function mergeCompilerOptions(
  target: Pinned<Vec<[Pinned<Buf>, Json]>>,
  source: Pinned<Vec<[Pinned<Buf>, Json]>>,
  explicitNullFields: Lasting<Pinned<Buf>[]>,
): void {
  target.retain(([key]) => {
    return !explicitNullFields.some(other => isSame(other.bytes(), key.bytes()));
  });
  const all = source.all();
  for (const [key, value] of all) {
    const str = jsonAsStr(value);
    if ((str !== null && isText(str, "")) || explicitNullFields.some(other => isSame(other.bytes(), key.bytes()))) continue;
    target.retain(([k]) => {
      return !isSame(k.bytes(), key.bytes());
    });
    if (!jsonEq(value, { kind: JsonKind.Null })) target.push([key, value]);
  }
}

/** `parseConfig`, preceded by `ParseExtendedConfig`. The files' syntax trees stay in `session`. */
export function parseConfig(
  host: DynHost,
  session: Pinned<Session>,
  path: Bytes,
  errors: Pinned<Records<ConfigError>>,
): Pinned<Raw> | null {
  // The files waiting for the files they extend, outermost first, and `resolutionStack`, which has the path of each.
  // This is a loop instead of recursion because an `extends` chain can be arbitrarily long.
  const [waiting, stack]: [Pinned<Vec<Pinned<PendingConfig>>>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>] = [
    pinned(new Vec<Pinned<PendingConfig>>()),
    pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf)),
  ];
  const extendsCycles = pinned(ExtendsCycles.default());
  let toRead: Pinned<Buf> | null = Buf.of(path);
  // A file that has been read, with everything it extends. `Some(None)`: it can't be used.
  let read: Pinned<Raw> | null | undefined = undefined;
  for (;;) {
    const path = toRead;
    toRead = null;
    if (path !== null) {
      const open = openConfig(host, session, path.bytes(), stack, waiting.all(), extendsCycles, errors);
      if (open !== null && open.extended !== null) {
        stack.insert(open.resolvedPath.clone());
        waiting.push(open);
      } else {
        read = open !== null ? open.own.moved() : null;
      }
    }
    const last = waiting.length - 1;
    if (waiting.length === 0) return read !== undefined ? read : null;
    const innermost = waiting.room[last];
    const extended = read;
    read = undefined;
    const old = innermost.beingRead;
    innermost.beingRead = null as [Pinned<Buf>, usize, usize] | null;
    if (extended !== undefined && extended !== null && old !== null) {
      const [path, reported, cyclesHit] = old;
      // A file with errors isn't cached, so its errors are reported for every file that extends it. The result
      // for a file in an `extends` cycle depends on where the cycle was entered, so it's only cached for this
      // call.
      if (extendsCycles.hits !== cyclesHit) extendsCycles.cached.push([path.clone(), extended.clone()]);
      else if (errors.length === reported) host.cacheExtendedConfig(path.bytes(), () => new ConfigRawAsAny(extended.clone()));
      innermost.inherit(path.bytes(), extended, host.isCaseSensitive());
    }
    for (;;) {
      const extended = innermost.extended;
      const path: Pinned<Buf> | null = extended !== null ? (extended.has() ? extended.take() : null) : null;
      if (path === null) break;
      const result = extendsCycles.cached.all().find(item => isSame(item[0].bytes(), path.bytes())) ?? null;
      if (result !== null) {
        const cachedConfig = result[1];
        extendsCycles.hits++;
        innermost.inherit(path.bytes(), cachedConfig.clone(), host.isCaseSensitive());
        continue;
      }
      const cachedConfig = host.extendedConfig(path.bytes());
      const cachedConfig2 = cachedConfig !== null ? (cachedConfig instanceof ConfigRawAsAny ? cachedConfig.it : null) : null;
      if (cachedConfig2 !== null) {
        innermost.inherit(path.bytes(), cachedConfig2.clone(), host.isCaseSensitive());
      } else {
        innermost.beingRead = [path.clone(), errors.length, extendsCycles.hits];
        toRead = path as Pinned<Buf> | null;
        break;
      }
    }
    if (toRead === null) {
      stack.remove_10(innermost.resolvedPath);
      const pendingConfig = waiting.length > 0 ? waiting.pop() : null;
      read = pendingConfig !== null ? pendingConfig.merged() : null;
    }
  }
}

/** A configuration file, and what it has inherited so far. */
class PendingConfig implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    readonly resolvedPath: Inline<Pinned<Buf>>,
    readonly own: Inline<Pinned<Raw>>,
    readonly inherited: Inline<Pinned<Raw>>,
    /** The rest of `extendedConfigPath`. `null`: the file has no `extends`. */
    public extended: Pulled<Pinned<Buf>> | null,
    /** The extended file that's being read, and the values of `errors.len()` and `ExtendsCycles.hits` before that. */
    public beingRead: [Pinned<Buf>, usize, usize] | null,
  ) {}

  /** `extended`: the file at `extendedPath`, which is the next of the files this one extends. */
  inherit(this: Pinned<PendingConfig>, extendedPath: Bytes, extended: Pinned<Raw>, isCaseSensitive: boolean): void {
    const { own, inherited } = this;
    // A property that the extending file doesn't specify itself takes its value from the last extended file,
    // relative to that file's directory.
    // `relativeDifference`: from the extending file's directory. 18003 prints the result.
    const base = parentDirectory(this.path.bytes());
    const extendedDir = parentDirectory(extendedPath);
    const relativeDifference = pinned(getRelativePathFromDirectory(base, extendedDir, isCaseSensitive));
    const own2 = own.include;
    const inherited2 = inherited.include;
    const extended2 = pinned(extended.include.moved());
    if (!own2.isSpecified) {
      const items = extended2.items;
      if (items !== null) {
        const all = items.all();
        const vec = pinned(new Vec<Json>());
        vec.reserve(all.length);
        for (const item of all) {
          let json: Json;
          if (item.kind === JsonKind.String && !(startsWithConfigDirTemplate(item.value.bytes()) || isRootedDiskPath(item.value.bytes()))) {
            const path = item.value;
            // Not normalized, because `..` after `**` is an error that hasn't been reported yet.
            json = { kind: JsonKind.String, value: combinePaths(relativeDifference.bytes(), path.bytes()) };
          } else {
            json = item;
          }
          vec.push(json);
        }
        inherited2.become(new List(/* isSpecified */ true, /* isArray */ true, /* items */ vec, extended2.verbatim));
      }
    }
    const own3 = own.exclude;
    const inherited3 = inherited.exclude;
    const extended3 = pinned(extended.exclude.moved());
    if (!own3.isSpecified) {
      const items = extended3.items;
      if (items !== null) {
        // `setPropertyValue`
        const all = items.all();
        const vec = pinned(new Vec<Json>());
        vec.reserve(all.length);
        for (const json of all) {
          const json2: Json =
            json.kind === JsonKind.String && !(startsWithConfigDirTemplate(json.value.bytes()) || isRootedDiskPath(json.value.bytes()))
              ? { kind: JsonKind.String, value: combinePaths(relativeDifference.bytes(), json.value.bytes()) }
              : json;
          vec.push(json2);
        }
        inherited3.become(new List(/* isSpecified */ true, /* isArray */ true, /* items */ vec, extended3.verbatim));
      }
    }
    const own4 = own.files;
    const inherited4 = inherited.files;
    const extended4 = pinned(extended.files.moved());
    if (!own4.isSpecified) {
      const items = extended4.items;
      if (items !== null) {
        const all = items.all();
        const vec = pinned(new Vec<Json>());
        vec.reserve(all.length);
        for (const json of all) {
          const json2: Json =
            json.kind === JsonKind.String && !(startsWithConfigDirTemplate(json.value.bytes()) || isRootedDiskPath(json.value.bytes()))
              ? { kind: JsonKind.String, value: combinePaths(relativeDifference.bytes(), json.value.bytes()) }
              : json;
          vec.push(json2);
        }
        inherited4.become(new List(/* isSpecified */ true, /* isArray */ true, /* items */ vec, extended4.verbatim));
      }
    }
    const explicitNullFields = extended.explicitNullFields;
    mergeCompilerOptions(inherited.compiler, extended.compiler.moved(), explicitNullFields.all());
  }

  /** Returns the file merged with everything it has inherited. */
  merged(this: Pinned<PendingConfig>): Raw {
    const own = pinned(this.own.moved());
    const inherited = pinned(this.inherited.moved());
    if (inherited.include.isSpecified) own.include.become(inherited.include.moved());
    if (inherited.exclude.isSpecified) own.exclude.become(inherited.exclude.moved());
    if (inherited.files.isSpecified) own.files.become(inherited.files.moved());
    const specified = pinned(own.compiler.taken());
    mergeCompilerOptions(inherited.compiler, specified, own.explicitNullFields.all());
    own.compiler.become(inherited.compiler.moved());
    return own.moved();
  }
}

/** The `extends` cycles that one `parseConfig` call has run into. */
class ExtendsCycles implements Value {
  constructor(
    /**
     * The files at which a cycle was closed. TS18000 is reported once for each. TypeScript caches such a file the
     * first time, and the cached result has no errors.
     */
    readonly closed: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** How many times a cycle was hit or an entry of `cached` was used. */
    public hits: usize,
    /**
     * The files that hit a cycle, with their results for this `parseConfig` call. A result depends on where the cycle
     * was entered.
     */
    readonly cached: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Raw>]>>>,
  ) {}

  static default(): ExtendsCycles {
    "use inline";
    return new ExtendsCycles(HashSet.default2(OfBuf), 0, new Vec<[Pinned<Buf>, Pinned<Raw>]>());
  }
}

/** The part of `parseConfig` that handles the file itself. `stack`: `resolutionStack`. */
function openConfig(
  host: DynHost,
  session: Pinned<Session>,
  path: Bytes,
  stack: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
  waiting: Lasting<Pinned<PendingConfig>[]>,
  extendsCycles: Pinned<ExtendsCycles>,
  errors: Pinned<Records<ConfigError>>,
): Pinned<PendingConfig> | null {
  const text = host.read(path);
  const file = text !== null ? TsConfigSourceFile.parse(host, session, text) : null;
  if (file === null) {
    errors.push(ConfigError.unreadable(5083, [cowDeref_U8s(displayedPath(path))]));
    return null;
  }
  const reported = errors.length;
  for (const diagnostic of cowDeref<Diagnostic, Records<Diagnostic>>(file.hir.diagnostics)) {
    if (diagnostic.kind !== DiagnosticKind.Parse) continue;
    const list = mappedList<Bytes, Pinned<Buf>>(diagnostic.args, item => Buf.of(item));
    const diagnosticSpan = file.diagnosticSpan(diagnostic);
    const x = pinned(Buf.of(path));
    const [diagnosticSpanX, x2] = diagnosticSpan;
    const diagnostics = diagnostic.related.all();
    const vec = pinned(new Vec<[u32, u32, u32, Pinned<Vec<Pinned<Buf>>>]>());
    vec.reserve(diagnostics.length);
    for (const diagnostic of diagnostics) {
      const [from, to]: [u32, u32] = file.diagnosticSpan(diagnostic);
      vec.push([from, to, diagnostic.code, mappedList<Bytes, Pinned<Buf>>(diagnostic.args, item => Buf.of(item))]);
    }
    const base = pinned(ConfigError.unreadable(diagnostic.code, []));
    errors.push(
      new ConfigError(
        base.code,
        /* args */ list.moved(),
        /* at */ [x, diagnosticSpanX, x2],
        base.chain.moved(),
        base.isAboutOptions,
        /* related */ vec.moved(),
        base.isUnreadable,
      ),
    );
  }
  // `ParseExtendedConfig`: an extended file that doesn't parse is ignored.
  if (stack.all.length !== 0 && errors.length > reported) return null;
  const isCaseSensitive = host.isCaseSensitive();
  const cow = toPath(path, isCaseSensitive);
  const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
  if (stack.has(buf)) {
    extendsCycles.hits++;
    if (extendsCycles.closed.insert(buf)) {
      // typescript-go passes no argument, and prints `{0}`. TypeScript 6 prints the files.
      const files = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
      for (const item of waiting) files.push(displayedPath(item.path.bytes()));
      for (const item of [path] as const) files.push(displayedPath(item));
      const buf2 = pinned(new Buf());
      let isFirst = true;
      for (const file of files.all()) {
        if (!isFirst) buf2.addShort(0x203e2d20n, 4);
        isFirst = false;
        buf2.add(cowDeref_U8s(file));
      }
      errors.push(ConfigError.unreadable(18000, [buf2.bytes()]));
    }
    return null;
  }
  // `convertConfigFileToObject`
  const root = file.root;
  let json: Json;
  if (root !== null) {
    json = file.convertPropertyValueToJson(root);
  } else {
    const name = endsWithText(path, "/jsconfig.json") ? letters("jsconfig.json") : letters("tsconfig.json");
    errors.push(ConfigError.unreadable(5092, [name]));
    json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  }
  const fileRoot = file.root;
  if (fileRoot !== null) {
    const notJson = pinned(new Vec<[u32, Pinned<Vec<Pinned<Buf>>>, [u32, u32]]>());
    file.conversionErrors(fileRoot, { kind: DeclarationKind.Root }, notJson);
    for (const item of notJson.all()) {
      const x = item[2];
      const base = pinned(ConfigError.new(item[0], []));
      errors.push(
        new ConfigError(
          base.code,
          /* args */ item[1].moved(),
          [Buf.of(path), x[0], x[1]],
          base.chain.moved(),
          base.isAboutOptions,
          base.related.moved(),
          base.isUnreadable,
        ),
      );
    }
  }
  // `onPropertySet` is called for every property, so this returns the nodes of all the values of `name`.
  const base = parentDirectory(path);
  const own = pinned(Raw.default());
  // `getDefaultCompilerOptions`
  if (endsWithText(path, "/jsconfig.json")) {
    const bytess: Lasting<[Bytes, Json][]> = [
      [letters("allowJs"), { kind: JsonKind.Bool, value: true }],
      [letters("maxNodeModuleJsDepth"), { kind: JsonKind.Number, value: 2 }],
      [letters("skipLibCheck"), { kind: JsonKind.Bool, value: true }],
      [letters("noEmit"), { kind: JsonKind.Bool, value: true }],
    ];
    for (const [key, value] of bytess) own.compiler.push([Buf.of(key), value]);
  }
  const root2 = file.root;
  const all: Lasting<u32[]> = root2 !== null ? [root2] : [];
  const vec = pinned(new Vec<u32>());
  for (const part of all) {
    const kind = file.hir.exprs[part].kind;
    const props: Span<PropId> = kind.kind === ExprKindTag.Object && !isParenthesized(file.hir, part) ? kind.value : Span.defaultPropId();
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (file.hir.props[item].kind !== PropKind.Init) continue;
      const f = (p: PropId): [PropId, Bytes] | null => {
        const getTextOfPropertyName = file.tryGetTextOfPropertyName(p);
        if (getTextOfPropertyName === null) return null;
        return [p, getTextOfPropertyName];
      };
      const propId = f(item);
      if (propId === null) continue;
      if (propId[1].length === 0) continue;
      if (!isText(propId[1], "compilerOptions")) continue;
      vec.push(file.initializer(propId[0]));
    }
  }
  for (const valueNode of vec.all()) {
    const problems = pinned(semaConfigOptionsProblems(file, valueNode, In.CompilerOptions));
    // `convertJsonOption`: an invalid value is treated as unspecified. So is an invalid element of a list.
    const problems2 = problems.all();
    const omitted = mappedList<SemaConfigOptionsProblem, [u32, usize | null]>(problems2, item => [item.property, item.index]);
    for (const problem of problems.all()) {
      const span = problem.span;
      const base2 = pinned(ConfigError.new(problem.code, []));
      errors.push(
        new ConfigError(
          base2.code,
          problem.args.moved(),
          span !== null ? [Buf.of(path), span[0], span[1]] : null,
          base2.chain.moved(),
          base2.isAboutOptions,
          base2.related.moved(),
          base2.isUnreadable,
        ),
      );
    }
    const kind = file.hir.exprs[valueNode].kind;
    const props = kind.kind === ExprKindTag.Object && !isParenthesized(file.hir, valueNode) ? kind.value : Span.defaultPropId();
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (file.hir.props[item].kind !== PropKind.Init) continue;
      const f = (p: PropId): [PropId, Bytes] | null => {
        const getTextOfPropertyName = file.tryGetTextOfPropertyName(p);
        if (getTextOfPropertyName === null) return null;
        return [p, getTextOfPropertyName];
      };
      const propId = f(item);
      if (propId === null) continue;
      if (propId[1].length === 0) continue;
      const [property, key] = propId;
      const value = file.convertPropertyValueToJson(file.initializer(property));
      // `convertJsonOptionOfListType` of `null`, and of a list of only `null`s.
      const isNilList =
        value.kind === JsonKind.Null
          ? isList(key)
          : value.kind === JsonKind.Array
            ? value.value.length !== 0 && value.value.all().every(x => jsonEq(x, { kind: JsonKind.Null }))
            : false;
      // `convertJsonOptionOfEnumType` turns `""` into nil.
      const isNil =
        value.kind === JsonKind.Null ? !isNilList : value.kind === JsonKind.String ? value.value.length === 0 && isEnum(key) : false;
      if (omitted.all().some(other => other[0] === property && other[1] === null) || isNil) continue;
      if (isNilList) {
        parseCompilerOptions(key, null, own.compiler);
        continue;
      }
      const value2 = converted(key, value, base, index => {
        const index2: usize | null = index;
        return omitted.all().some(other => other[0] === property && other[1] === index2);
      });
      parseCompilerOptions(key, value2, own.compiler);
    }
  }
  // `PathsBasePath`: `paths` can be inherited from a configuration file in another directory.
  if (own.compiler.all().some(x => isText(x[0].bytes(), "paths"))) {
    const pathsBasePath: Json = { kind: JsonKind.String, value: pinned(Buf.of(base)) };
    parseCompilerOptions(letters("pathsBasePath"), pathsBasePath, own.compiler);
  }
  // For a repeated name, `raw` has the last value.
  const json2 = jsonGet(json, letters("compilerOptions"));
  const compiler = json2 !== null ? jsonAsObject(json2) : null;
  const bufs: Lasting<Lasting<[Pinned<Buf>, Json][]>[]> = compiler !== null ? [compiler] : [];
  const vec2 = pinned(new Vec<Pinned<Buf>>());
  for (const part of bufs) {
    for (const item of part) {
      if (!jsonEq(item[1], { kind: JsonKind.Null })) continue;
      vec2.push(item[0].clone());
    }
  }
  own.explicitNullFields.become(vec2);
  // `convertJsonOption` for the properties outside `compilerOptions`.
  const root3 = file.root;
  if (root3 !== null) {
    const problems = pinned(semaConfigOptionsProblems(file, root3, In.Root));
    for (const problem of problems.all()) {
      const span = problem.span;
      const base2 = pinned(ConfigError.new(problem.code, []));
      errors.push(
        new ConfigError(
          base2.code,
          problem.args.moved(),
          span !== null ? [Buf.of(path), span[0], span[1]] : null,
          base2.chain.moved(),
          base2.isAboutOptions,
          base2.related.moved(),
          base2.isUnreadable,
        ),
      );
    }
  }
  const root4 = file.root;
  const all2: Lasting<u32[]> = root4 !== null ? [root4] : [];
  const vec3 = pinned(new Vec<u32>());
  for (const part of all2) {
    const kind = file.hir.exprs[part].kind;
    const props: Span<PropId> = kind.kind === ExprKindTag.Object && !isParenthesized(file.hir, part) ? kind.value : Span.defaultPropId();
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (file.hir.props[item].kind !== PropKind.Init) continue;
      const f = (p: PropId): [PropId, Bytes] | null => {
        const getTextOfPropertyName = file.tryGetTextOfPropertyName(p);
        if (getTextOfPropertyName === null) return null;
        return [p, getTextOfPropertyName];
      };
      const propId = f(item);
      if (propId === null) continue;
      if (propId[1].length === 0) continue;
      if (!isText(propId[1], "typeAcquisition")) continue;
      vec3.push(file.initializer(propId[0]));
    }
  }
  for (const valueNode of vec3.all()) {
    const problems = pinned(semaConfigOptionsProblems(file, valueNode, In.TypeAcquisition));
    for (const problem of problems.all()) {
      const span = problem.span;
      const base2 = pinned(ConfigError.new(problem.code, []));
      errors.push(
        new ConfigError(
          base2.code,
          problem.args.moved(),
          span !== null ? [Buf.of(path), span[0], span[1]] : null,
          base2.chain.moved(),
          base2.isAboutOptions,
          base2.related.moved(),
          base2.isUnreadable,
        ),
      );
    }
  }
  own.files.become(List.of(jsonGet(json, letters("files"))));
  own.include.become(List.of(jsonGet(json, letters("include"))));
  own.exclude.become(List.of(jsonGet(json, letters("exclude"))));
  own.references.become(List.of(jsonGet(json, letters("references"))));
  const extends_ = jsonGet(json, letters("extends"));
  own.hasExtends = extends_ !== null && !jsonEq(extends_, { kind: JsonKind.Null });
  // `getExtendsConfigPathOrArray`. With several `extends`, the last one wins.
  let extendedConfigPath: Pinned<Vec<Pinned<Buf>>> | null = null;
  const root5 = file.root;
  const all3: Lasting<u32[]> = root5 !== null ? [root5] : [];
  const vec4 = pinned(new Vec<u32>());
  for (const part of all3) {
    const kind = file.hir.exprs[part].kind;
    const props: Span<PropId> = kind.kind === ExprKindTag.Object && !isParenthesized(file.hir, part) ? kind.value : Span.defaultPropId();
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (file.hir.props[item].kind !== PropKind.Init) continue;
      const f = (p: PropId): [PropId, Bytes] | null => {
        const getTextOfPropertyName = file.tryGetTextOfPropertyName(p);
        if (getTextOfPropertyName === null) return null;
        return [p, getTextOfPropertyName];
      };
      const propId = f(item);
      if (propId === null) continue;
      if (propId[1].length === 0) continue;
      if (!isText(propId[1], "extends")) continue;
      vec4.push(file.initializer(propId[0]));
    }
  }
  for (const valueNode of vec4.all()) {
    const convertPropertyValueToJson = file.convertPropertyValueToJson(valueNode);
    let names: Pinned<Vec<[usize, Pinned<Buf>]>>;
    if (convertPropertyValueToJson.kind === JsonKind.String) {
      const one = convertPropertyValueToJson.value;
      const x = pinned(one.taken());
      names = vecOf([[0, x]]);
    } else if (convertPropertyValueToJson.kind === JsonKind.Array) {
      const many = convertPropertyValueToJson.value;
      // `convertArrayLiteralExpressionToJson` drops `null`s, so the index only counts the other elements.
      // TypeScript still looks up the node with it.
      const jsons = many.all();
      const vec = pinned(new Vec<[usize, Pinned<Buf>]>());
      let count = 0;
      for (const json of jsons) {
        if (jsonEq(json, { kind: JsonKind.Null })) continue;
        const i = count++;
        const f = (given: [usize, Json]): [usize, Pinned<Buf>] | null => {
          const i2 = given[0];
          const str = jsonAsStr(given[1]);
          if (str === null) return null;
          return [i2, Buf.of(str)];
        };
        const buf = f([i, json]);
        if (buf === null) continue;
        vec.push(buf);
      }
      names = vec;
    } else {
      names = new Vec<[usize, Pinned<Buf>]>();
    }
    const found = pinned(new Vec<Pinned<Buf>>());
    const bufs = names.all();
    for (const [i, name] of bufs) {
      const reported = errors.length;
      const configPath = extendsConfigPath(host, session, name.bytes(), base, errors);
      if (configPath !== null) found.push(configPath);
      // `CreateDiagnosticForNodeInSourceFileOrCompilerDiagnostic`, at `valueExpression`.
      const kind = file.hir.exprs[valueNode].kind;
      const items = kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, valueNode) ? kind.value : IdList.default();
      const [from, to]: [usize, usize] = items.range();
      const fileKind = file.hir.exprs[valueNode].kind;
      const items2 = fileKind.kind === ExprKindTag.Array && !isParenthesized(file.hir, valueNode) ? fileKind.value : IdList.default();
      const range = items2.range();
      const ids = file.hir.ids;
      const [rangeFrom, rangeTo] = range;
      const from2 = rangeFrom + i;
      const value = from2 < rangeTo ? exprIdFrom(ids[from2]) : valueNode;
      for (let i2 = reported; i2 < errors.length; i2++) {
        const error = errors.room[i2];
        const span = file.span(value);
        error.at = [Buf.of(path), span[0], span[1]];
      }
    }
    extendedConfigPath = found;
  }
  // Without `extends` nothing is merged, and a `null` in the file itself doesn't unset anything.
  const x = pinned(Buf.of(path));
  const extended: Pulled<Pinned<Buf>> | null =
    extendedConfigPath !== null ? new Pulled<Pinned<Buf>>(vecOf(extendedConfigPath.all()).all()) : null;
  return new PendingConfig(
    /* path */ x.moved(),
    /* resolvedPath */ buf.moved(),
    own.moved(),
    /* inherited */ Raw.default(),
    extended,
    /* beingRead */ null,
  );
}

/** `getExtendsConfigPath` */
function extendsConfigPath(
  host: DynHost,
  session: Pinned<Session>,
  extended: Bytes,
  base: Bytes,
  errors: Pinned<Records<ConfigError>>,
): Pinned<Buf> | null {
  const extended2 = pinned(replaceOwned(extended, letters("\\"), letters("/")));
  if (isRootedDiskPath(extended2.bytes()) || startsWithText(extended2.bytes(), "./") || startsWithText(extended2.bytes(), "../")) {
    const path = pinned(join(base, extended2.bytes()));
    if (!host.isFile(path.bytes()) && !endsWithText(path.bytes(), ".json")) {
      path.addShort(0x6e6f736a2en, 5);
      if (!host.isFile(path.bytes())) {
        errors.push(ConfigError.unreadable(6053, [extended2.bytes()]));
        return null;
      }
    }
    return path;
  }
  if (extended2.length === 0) {
    errors.push(ConfigError.new(18051, [letters("extends")]));
    return null;
  }
  const containingFile = pinned(join(base, letters("tsconfig.json")));
  const found = resolveConfig(host, session, extended2.bytes(), containingFile.bytes());
  if (found === null) errors.push(ConfigError.unreadable(6053, [extended2.bytes()]));
  return found;
}

/** `invalidTrailingRecursion`: `**`, `/**`, `** /` and `/** /` at the end, but not `a**b`. */
function invalidTrailingRecursion(spec: Bytes): boolean {
  "use inline";
  const s = stripSuffix(spec, "/") ?? spec;
  return isText(s, "**") || endsWithText(s, "/**");
}

/** `invalidDotDotAfterRecursiveWildcard` */
function invalidDotDotAfterRecursiveWildcard(s: Bytes): boolean {
  const wildcard = startsWithText(s, "**/") ? 0 : indexOf(s, letters("/**/"));
  if (wildcard === null) return false;
  const lastDot = endsWithText(s, "/..") ? s.length : lastIndexOf(s, letters("/../"));
  return lastDot !== null && lastDot > wildcard;
}

/** `validateSpecs` */
function validateSpecs(specs: Pinned<Vec<Pinned<Buf>>>, key: Bytes, problems: Pinned<Records<SemaVerifyProblem>>): Vec<Pinned<Buf>> {
  const all = specs.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    block: {
      // `disallowTrailingRecursion`
      let code: u32;
      if (isText(key, "include") && invalidTrailingRecursion(item.bytes())) code = 5010;
      else if (invalidDotDotAfterRecursiveWildcard(item.bytes())) code = 5065;
      else break block;
      problems.push(
        SemaVerifyProblem.new(code, [item.bytes()], { kind: ConfigLocationKind.TopElement, first: key, second: pinned(item.clone()) }),
      );
      continue;
    }
    vec.push(item);
  }
  return vec.moved();
}

/**
 * `GetParsedCommandLineOfConfigFilePath`. `overrides` returns the options that a command line adds, which are applied
 * after everything in the configuration file and may depend on whether the file has `references`. Returns `Err` if the
 * file can't be read, so there's no project. A file that the parser gives up on counts as empty, with the error. The
 * result owns its memory, and `session` only holds data that isn't needed afterwards.
 */
export function loadOverriding(
  host: DynHost,
  session: Pinned<Session>,
  path: Bytes,
  overrides: (a: boolean) => Pinned<Vec<[Pinned<Buf>, Json]>>,
): Project {
  const errors = pinned(new Records<ConfigError>());
  const raw: Pinned<Raw> | null = parseConfig(host, session, path, errors) ?? (host.read(path) !== null ? Raw.default() : null);
  if (raw === null) throw new ThrownVecConfigError(errors);
  const base = parentDirectory(path);
  const references = getProjectReferences(raw.references, base);
  const hasReferences = references !== null && references.length !== 0;
  mergeCompilerOptions(raw.compiler, overrides(hasReferences), []);
  return projectFromRaw(host, session, path, base, raw, errors);
}

/**
 * Returns the project that's checked when there's no configuration file: only `files`, or everything under `dir` if
 * `files` is empty, with `compiler` as `compilerOptions`.
 */
export function withoutConfig(host: DynHost, dir: Bytes, compiler: Json, files: Pinned<Vec<Pinned<Buf>>>): Project {
  // In a configuration file, `\` is a separator.
  const hasBackslash = files.all().some(x => containsChar(x.bytes(), ch("\\")));
  const asGiven: Pinned<Vec<Pinned<Buf>>> | null = hasBackslash ? vecOf(files.all().map(x => pinned(x.clone()))) : null;
  const vec = jsonIntoObject(compiler) ?? pinned(new Vec<[Pinned<Buf>, Json]>());
  const isSpecified = files.length !== 0;
  const isArray = files.length !== 0;
  let items: Pinned<Vec<Json>> | null;
  if (files.length !== 0) {
    const bufs = files.all();
    const vec = pinned(new Vec<Json>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push({ kind: JsonKind.String, value: buf });
    items = vec;
  } else {
    items = null;
  }
  const raw = pinned(
    new Raw(
      /* compiler */ vec.moved(),
      /* explicitNullFields */ new Vec<Pinned<Buf>>(),
      /* files */ new List(isSpecified, isArray, items, /* verbatim */ null),
      /* include */ List.default(),
      /* exclude */ List.default(),
      /* references */ List.default(),
      /* hasExtends */ false,
      /* leavesRootFilesUnlisted */ false,
    ),
  );
  const session = pinned(Session.new());
  let project: Pinned<Project>;
  try {
    project = projectFromRaw(host, session, NOTHING, dir, raw, new Records<ConfigError>());
  } finally {
    session.drop();
  }
  if (asGiven !== null) {
    project.options.files.become(vecOf(asGiven.all().map(x => pinned(x.clone()))));
    project.files.become(asGiven);
  }
  return project.moved();
}

/** `getProjectReferences`. `null` is nil. */
function getProjectReferences(references: Pinned<List>, base: Bytes): Pinned<Vec<ProjectReference>> | null {
  const items = references.items;
  if (items === null) return null;
  const all = items.all();
  const vec = pinned(new Vec<ProjectReference>());
  for (const item of all) {
    const f = (reference: Json): ProjectReference | null => {
      // `parseProjectReference`
      const json = jsonGet(reference, letters("path"));
      const path = json !== null ? jsonAsStr(json) : null;
      if (path === null) return null;
      const json2 = jsonGet(reference, letters("circular"));
      const circular = (json2 !== null ? jsonAsBool(json2) : null) === true;
      return path.length !== 0 ? new ProjectReference(join(base, path), circular) : null;
    };
    const projectReference = f(item);
    if (projectReference === null) continue;
    vec.push(projectReference);
  }
  return vec;
}

/** `parseJsonConfigFileContentWorker` */
export function projectFromRaw(
  host: DynHost,
  session: Pinned<Session>,
  configPath: Bytes,
  base: Bytes,
  raw: Pinned<Raw>,
  errors: Pinned<Records<ConfigError>>,
): Project {
  // `handleOptionConfigDirTemplateSubstitution`
  const all = raw.compiler.all();
  for (let i = 0; i < all.length; i++) {
    const key = all[i][0];
    const x = all[i][1];
    switch (x.kind) {
      case JsonKind.String: {
        const s = x.value;
        if (isFilePath(key.bytes())) {
          const substituted = substituteIfTemplate(s.bytes(), base);
          if (substituted !== null) s.become(substituted);
          continue;
        }
        break;
      }
      case JsonKind.Array: {
        const list = x.value;
        if (isFilePath(key.bytes())) {
          const jsons = list.all();
          for (let i2 = 0; i2 < jsons.length; i2++) {
            const json = jsons[i2];
            if (json.kind === JsonKind.String) {
              const s = json.value;
              const substituted = substituteIfTemplate(s.bytes(), base);
              if (substituted !== null) s.become(substituted);
            }
          }
          continue;
        }
        break;
      }
      case JsonKind.Object: {
        const patterns = x.value;
        if (isText(key.bytes(), "paths")) {
          const bufs = patterns.all();
          for (let i2 = 0; i2 < bufs.length; i2++) {
            const buf = bufs[i2];
            const x = bufs[i2][1];
            if (x.kind === JsonKind.Array) {
              const targets = x.value;
              const jsons = targets.all();
              for (let i3 = 0; i3 < jsons.length; i3++) {
                // A `paths` substitution is text that messages quote, so it's stored as a displayed path.
                const json = jsons[i3];
                if (json.kind === JsonKind.String) {
                  const s = json.value;
                  const substituted = substituteIfTemplate(s.bytes(), base);
                  if (substituted !== null) {
                    const path = displayedPath(substituted.bytes());
                    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
                    s.become(buf);
                  }
                }
              }
            }
          }
          continue;
        }
        break;
      }
    }
  }
  const compiler: Json = { kind: JsonKind.Object, value: pinned(raw.compiler.taken()) };
  const options = pinned(Options.fromCompilerOptions(base, compiler));
  if (options.paths.length !== 0) {
    const old = options.paths;
    options.paths = new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>();
    options.paths = host.sharedPaths(old);
  }
  options.useCaseSensitiveFileNames = host.isCaseSensitive();
  options.verify(compiler, configPath);
  const aboutOptions = options.problems;
  errors.add(ConfigError.fromProblemsRecords(host, session, configPath, aboutOptions).all());
  // `hasZeroOrNoReferences`
  const items = raw.references.items;
  const hasNoReferences = items === null || items.length === 0;
  // Errors outside `compilerOptions`.
  const problems = pinned(new Records<SemaVerifyProblem>());
  const rawItems = raw.files.items;
  const hasEmptyFiles = rawItems !== null && rawItems.length === 0;
  if (hasEmptyFiles && hasNoReferences && !raw.hasExtends) {
    const configFileName = displayedPath(configPath);
    problems.push(SemaVerifyProblem.new(18002, [cowDeref_U8s(configFileName)], { kind: ConfigLocationKind.Top, value: letters("files") }));
  }
  // Emitted files aren't read back in as input.
  if (!raw.exclude.isArray) {
    const outputDirs = pinned(new Vec<Json>());
    for (const item of PROJECT_FROM_RAW_TABLE) {
      const json = jsonGet(compiler, item);
      const path = json !== null ? jsonAsStr(json) : null;
      if (path === null) continue;
      if (path.length === 0) continue;
      const cow = displayedPath(path);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      outputDirs.push({ kind: JsonKind.String, value: buf });
    }
    if (outputDirs.length !== 0) raw.exclude.items = outputDirs;
  }
  // `canJsonReportNoInputFiles`
  const canReportNoInputs = !raw.files.isSpecified && !raw.references.isSpecified;
  options.isDefaultIncludeSpec = raw.files.items === null && raw.include.items === null;
  if (options.isDefaultIncludeSpec) raw.include.items = vecOf([{ kind: JsonKind.String, value: Buf.ofText("**/*") }]);
  const validatedInclude = pinned(validateSpecs(raw.include.strings(), letters("include"), problems));
  const specs = pinned(vecOf(validatedInclude.all().map(x => pinned(x.clone()))));
  const bufs = specs.all();
  const include = pinned(new Vec<Pinned<Buf>>());
  include.reserve(bufs.length);
  for (const buf of bufs) include.push(substituteIfTemplate(buf.bytes(), base) ?? buf);
  const validatedIncludeBufs = validatedInclude.all();
  const includeBufs = include.all();
  const count = Math.min(validatedIncludeBufs.length, includeBufs.length);
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([validatedIncludeBufs[i], includeBufs[i].clone()]);
  options.includeSpecs.become(vec);
  const specs2 = pinned(validateSpecs(raw.exclude.strings(), letters("exclude"), problems));
  const bufs2 = specs2.all();
  const exclude = pinned(new Vec<Pinned<Buf>>());
  exclude.reserve(bufs2.length);
  for (const item of bufs2) exclude.push(substituteIfTemplate(item.bytes(), base) ?? item);
  const outsideOptions = pinned(ConfigError.fromProblemsRecords(host, session, configPath, problems));
  for (const outsideOption of outsideOptions.all()) {
    errors.push(
      new ConfigError(
        outsideOption.code,
        outsideOption.args.moved(),
        outsideOption.at,
        outsideOption.chain.moved(),
        /* isAboutOptions */ false,
        outsideOption.related.moved(),
        outsideOption.isUnreadable,
      ),
    );
  }
  const validatedFiles = pinned(raw.files.strings());
  const specs3 = pinned(vecOf(validatedFiles.all().map(x => pinned(x.clone()))));
  const bufs3 = specs3.all();
  const literal = pinned(new Vec<Pinned<Buf>>());
  literal.reserve(bufs3.length);
  for (const item of bufs3) literal.push(substituteIfTemplate(item.bytes(), base) ?? item);
  const validatedFilesBufs = validatedFiles.all();
  const literalBufs = literal.all();
  const count2 = Math.min(validatedFilesBufs.length, literalBufs.length);
  const vec2 = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  vec2.reserve(count2);
  for (let i = 0; i < count2; i++) vec2.push([validatedFilesBufs[i], join(base, literalBufs[i].bytes())]);
  options.fileSpecs.become(vec2);
  const unlistedFiles = raw.leavesRootFilesUnlisted
    ? new RootFileSpecs(
        Buf.of(base),
        vecOf(literal.all().map(x => pinned(x.clone()))),
        vecOf(include.all().map(x => pinned(x.clone()))),
        vecOf(exclude.all().map(x => pinned(x.clone()))),
        options.allowJs,
        options.resolveJsonModule,
      )
    : null;
  const files: Pinned<Vec<Pinned<Buf>>> =
    unlistedFiles !== null ? new Vec<Pinned<Buf>>() : fileNamesFromSpecs(host, base, options, literal.all(), include.all(), exclude.all());
  const isKnownToBeEmpty = files.length === 0 && unlistedFiles === null;
  if (isKnownToBeEmpty && canReportNoInputs && configPath.length !== 0)
    errors.push(
      ConfigError.new(18003, [cowDeref_U8s(displayedPath(configPath)), raw.include.stringify().bytes(), raw.exclude.stringify().bytes()]),
    );
  options.files.become(vecOf(files.all().map(x => pinned(x.clone()))));
  const references = getProjectReferences(raw.references, base);
  const x = pinned(Buf.of(configPath));
  const x2 = pinned(Buf.of(base));
  const hasReferences = references !== null;
  const vec3 = references ?? pinned(new Vec<ProjectReference>());
  const written = new VerbatimSpecs(raw.files.verbatimStrings(), raw.include.verbatimStrings(), raw.exclude.verbatimStrings());
  const options2 = jsonIntoObject(compiler);
  let bufs4: Pinned<Vec<[Pinned<Buf>, Json]>>;
  if (options2 !== null) {
    options2.retain(option => !isText(option[0].bytes(), "paths"));
    bufs4 = options2;
  } else {
    bufs4 = new Vec<[Pinned<Buf>, Json]>();
  }
  return new Project(
    /* configPath */ x.moved(),
    options.moved(),
    files.moved(),
    /* base */ x2.moved(),
    exclude.moved(),
    /* references */ vec3.moved(),
    hasReferences,
    errors.moved(),
    /* rawCompilerOptions */ bufs4.moved(),
    written,
    unlistedFiles,
  );
}

/** `ChangeExtension` */
export function changeExtension(path: Bytes, extension: Bytes): Buf {
  "use inline";
  if (knownExtension(path).length === 0) return Buf.of(path);
  return concat(removeFileExtension(path), extension);
}

function extensionGroup(file: Bytes, extensions: Lasting<Lasting<Bytes[]>[]>): Vec<Bytes> {
  "use inline";
  const all = pinned(new Vec<Bytes>());
  for (const part of extensions) {
    if (!part.some(x => endsWith(file, x))) continue;
    for (const item of part) all.push(item);
  }
  return all.moved();
}

/**
 * `getMatchedIncludeSpec`: returns the source text of the first of `specs` (source text, substituted text) that the
 * file at `path` matches. Its caller treats `""` as no match.
 */
export function matchedIncludeSpec(
  specs: Lasting<[Pinned<Buf>, Pinned<Buf>][]>,
  base: Bytes,
  path: Bytes,
  caseSensitive: boolean,
): Bytes | null {
  const found =
    specs.find(
      item => GlobPattern.compile(item[1].bytes(), base, Usage.Files, caseSensitive)?.matchesPath(typescriptPath(path)) === true,
    ) ?? null;
  return found !== null && found[0].length !== 0 ? found[0].bytes() : null;
}

function fileNamesFromSpecs(
  host: DynHost,
  base: Bytes,
  options: Pinned<Options>,
  literal: Lasting<Pinned<Buf>[]>,
  include: Lasting<Pinned<Buf>[]>,
  exclude: Lasting<Pinned<Buf>[]>,
): Vec<Pinned<Buf>> {
  "use inline";
  return fileNamesFromSpecsNoting(host, base, options, [literal, include, exclude], given => {});
}

/** `getFileNamesFromConfigSpecs`. See `RootFileSpecs.list`. */
function fileNamesFromSpecsNoting(
  host: DynHost,
  base: Bytes,
  options: Pinned<Options>,
  given: [Lasting<Pinned<Buf>[]>, Lasting<Pinned<Buf>[]>, Lasting<Pinned<Buf>[]>],
  onMatch: (a: Bytes) => void,
): Vec<Pinned<Buf>> {
  const [literal, include, exclude] = given;
  const caseSensitive = host.isCaseSensitive();
  const supported = supportedExtensions(options);
  const literalFiles = pinned(ArrayHashMap.default2<Pinned<Buf>, Pinned<Buf>, AutoContext, typeof AutoContext>(AutoContext));
  // The files in insertion order, with `null` for a removed one, and each file's index by key.
  // `ArrayHashMap.orderedRemove` moves every later entry, and a folder of demos that each exist as `.js` and `.tsx`
  // removes every other file.
  const wildcardFiles = pinned(new Vec<Pinned<Buf> | null>());
  const wildcardIndices = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
  const wildcardJsonFiles = pinned(ArrayHashMap.default2<Pinned<Buf>, Pinned<Buf>, AutoContext, typeof AutoContext>(AutoContext));
  // The key is the entry as written. The lookups below use absolute paths, so they only find an entry that's written
  // as one.
  for (const name of literal) {
    const file = name.bytes();
    const path = toPath(file, caseSensitive);
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    literalFiles.insertBuf(buf, join(base, name.bytes()));
  }
  if (include.length !== 0) {
    const extensions = pinned(new Vec<Bytes>());
    for (const part of supported) {
      for (const item of part) extensions.push(item);
    }
    const builtins = supportedExtensions(options);
    const allowJs = options.allowJs;
    for (const item of host.extraFileExtensions()) {
      if (!(allowJs || !scriptKindIsJavascript(item[1]))) continue;
      const it = item[0].bytes();
      if (!!builtins.some(x => x.some(other => isSame(other, it)))) continue;
      extensions.push(item[0].bytes());
    }
    if (options.resolveJsonModule) extensions.push(letters(".json"));
    let jsonOnly: Pinned<Vec<GlobPattern>> | null = null;
    for (const file of matchFiles(host, base, extensions.all(), exclude, include, caseSensitive, onMatch).all()) {
      if (endsWithText(file.bytes(), ".json")) {
        if (jsonOnly === null) {
          const vec = pinned(new Vec<GlobPattern>());
          for (const item of include) {
            if (!endsWithText(item.bytes(), ".json")) continue;
            const compile = GlobPattern.compile(item.bytes(), base, Usage.Files, caseSensitive);
            if (compile === null) continue;
            vec.push(compile);
          }
          jsonOnly = vec;
        }
        if (jsonOnly.all().some(x => x.matchesPath(typescriptPath(file.bytes())))) {
          const file2 = file.bytes();
          const path = toPath(file2, caseSensitive);
          const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          if (
            !literalFiles.containsKey(buf, vecU8Hash, vecU8EqPartialEq) &&
            !wildcardJsonFiles.containsKey(buf, vecU8Hash, vecU8EqPartialEq)
          )
            wildcardJsonFiles.insertBuf(buf, file);
        }
        continue;
      }
      const group = pinned(extensionGroup(file.bytes(), supported));
      // `hasFileWithHigherPriorityExtension`
      let hasHigher: boolean = false;
      for (const extension of group.all()) {
        if (endsWith(file.bytes(), extension) && (!isText(extension, ".ts") || !endsWithText(file.bytes(), ".d.ts"))) break;
        const file2 = changeExtension(file.bytes(), extension).bytes();
        const path = toPath(file2, caseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        let containsKey: boolean = literalFiles.containsKey(buf, vecU8Hash, vecU8EqPartialEq);
        if (!containsKey) {
          containsKey = wildcardIndices.has(buf);
        }
        if (containsKey) {
          // A declaration file has always been loaded alongside its JavaScript.
          if (isText(extension, ".d.ts") && (endsWithText(file.bytes(), ".js") || endsWithText(file.bytes(), ".jsx"))) continue;
          hasHigher = true;
          break;
        }
      }
      if (hasHigher) continue;
      // `removeWildcardFilesWithLowerPriorityExtension`
      const bytess = group.all();
      for (let i = bytess.length - 1; i >= 0; i--) {
        const extension = bytess[i];
        if (endsWith(file.bytes(), extension)) break;
        const file2 = changeExtension(file.bytes(), extension).bytes();
        const path = toPath(file2, caseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        const wildcardIndicesI = wildcardIndices.find(buf);
        const listed: usize | null = wildcardIndicesI !== null ? wildcardIndices.rows.removeVec(wildcardIndicesI) : null;
        const listed2: Aim<Pinned<Buf> | null> | null =
          listed !== null ? (listed < wildcardFiles.length ? oneOf<Pinned<Buf> | null>(wildcardFiles.room, listed) : null) : null;
        if (listed2 !== null) aim<Pinned<Buf> | null>(listed2, null);
      }
      const file2 = file.bytes();
      const path = toPath(file2, caseSensitive);
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      if (!literalFiles.containsKey(buf, vecU8Hash, vecU8EqPartialEq)) {
        if (!wildcardIndices.has(buf)) {
          wildcardIndices.insert(buf, wildcardFiles.length);
          wildcardFiles.push(file);
        }
      }
    }
  }
  const all = literalFiles.intoEntries()[1].all();
  const bufs = wildcardFiles.all();
  const entries = wildcardJsonFiles.intoEntries()[1].all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.add(all);
  for (const buf of bufs) {
    if (buf === null) continue;
    vec.push(buf);
  }
  vec.add(entries);
  return vec.moved();
}

const enum Usage {
  Files,
  Directories,
  Exclude,
}

const enum SegmentKind {
  Literal,
  /** `*`: any characters except `/`. */
  Star,
  /** `?`: one character except `/`. */
  Question,
}
type Segment =
  | { readonly kind: SegmentKind.Literal; readonly value: Pinned<Buf> }
  | { readonly kind: SegmentKind.Star }
  | { readonly kind: SegmentKind.Question };

const enum ComponentKind {
  Literal,
  /** Contains `*` or `?`. In an include pattern it doesn't match `node_modules` and the like. */
  Wildcard,
  /** `**`: any number of directories. */
  DoubleAsterisk,
}
type Component =
  | { readonly kind: ComponentKind.Literal; readonly value: Pinned<Buf> }
  | { readonly kind: ComponentKind.Wildcard; readonly value: Pinned<Vec<Segment>> }
  | { readonly kind: ComponentKind.DoubleAsterisk };

class GlobPattern implements Value {
  constructor(
    readonly components: Pinned<Vec<Component>>,
    readonly isExclude: boolean,
    readonly caseSensitive: boolean,
    readonly excludeMinJs: boolean,
  ) {}

  /** `compileGlobPattern`. Returns `null` if it matches nothing. */
  static compile(spec: Bytes, base: Bytes, usage: Usage, caseSensitive: boolean): GlobPattern | null {
    const absolute = pinned(join(base, spec));
    const parts = pinned(getPathComponents(typescriptPath(absolute.bytes())));
    if (usage !== Usage.Exclude && parts.length > 0 && isText(parts.room[parts.length - 1], "**")) return null;
    // No path part contains a `/`, so nothing matches below `//server` or `http://host`.
    const root = parts.room[0];
    parts.room[0] = stripSuffix(root, "/") ?? root;
    if (isImplicitGlob(parts.length > 0 ? parts.room[parts.length - 1] : NOTHING)) {
      parts.push(letters("**"));
      parts.push(letters("*"));
    }
    // Consecutive `**` count as one, in tsc too.
    parts.dedupAt((i, k) => isText(parts.room[i], "**") && isText(parts.room[k], "**"));
    const all = parts.all();
    const components = mappedList<Bytes, Component>(all, item =>
      isText(item, "**")
        ? { kind: ComponentKind.DoubleAsterisk }
        : indexOfAny(item, letters("*?")) === null
          ? { kind: ComponentKind.Literal, value: pinned(Buf.of(item)) }
          : { kind: ComponentKind.Wildcard, value: parseSegments(item) },
    );
    return new GlobPattern(components, usage === Usage.Exclude, caseSensitive, /* excludeMinJs */ usage === Usage.Files);
  }

  matchesPath(path: Bytes): boolean {
    "use inline";
    const directory = pinned(PathParts.splitDirectory(path));
    return this.matches(new PathParts(directory.all(), NOTHING));
  }

  matches(path: PathParts): boolean {
    return this.matchParts(path, 0, 0, false);
  }

  /**
   * `matchPathParts`. `from`: index of the first part of `path` that isn't matched yet. `at`: index of the first
   * component to match. `prefixOnly`: true if files under the directory could match.
   *
   * typescript-go tries each number of parts for a `**` in turn, recursively. That's one stack level per `**`, and
   * with n of them the time grows like a power of n. This gives the same answers.
   */
  matchParts(path: PathParts, from: usize, at: usize, prefixOnly: boolean): boolean {
    // The numbers of parts that the components so far can match, in ascending order.
    const first = pinned(new Vec<usize>(128));
    const second = pinned(first.clone());
    let reached = first;
    let next = second;
    reached.push(from);
    const from2 = Math.min(at, this.components.length);
    for (let i = from2; i < this.components.length; i++) {
      const component = this.components.room[i];
      for (const from2 of reached.all()) {
        const part = path.get(from2);
        if (part === null) {
          if (prefixOnly) return true;
          // Only a `**` can match nothing.
          const isNew = next.length === 0 || next.room[next.length - 1] < from2;
          if (isNew && component.kind === ComponentKind.DoubleAsterisk) next.push(from2);
          continue;
        }
        switch (component.kind) {
          case ComponentKind.DoubleAsterisk: {
            if (next.length > 0 && from2 <= next.room[next.length - 1]) break;
            // A `**` that starts inside the previous run ends where that run ends.
            let to: usize = from2;
            next.push(to);
            for (;;) {
              const part = path.get(to);
              if (!(part !== null && (this.isExclude || (!isHidden(part) && !isPackageFolder(part))))) break;
              to++;
              next.push(to);
            }
            break;
          }
          case ComponentKind.Literal: {
            const literal = component.value;
            if (this.equal(literal.bytes(), part)) next.push(from2 + 1);
            break;
          }
          case ComponentKind.Wildcard: {
            const segments = component.value;
            if ((this.isExclude || !isPackageFolder(part)) && this.matchWildcard(segments.all(), part)) next.push(from2 + 1);
            break;
          }
        }
      }
      if (next.length === 0) return false;
      const old = reached;
      reached = next;
      next = old;
      next.length = 0;
    }
    return reached.all().some(x => path.get(x) === null) || (this.isExclude && !prefixOnly);
  }

  /** How many parts of `directory` the literal components at the start match, one each: `matchParts` can start behind them, for every name in the directory. */
  matchStart(directory: Lasting<Bytes[]>): usize | null {
    let at: usize = 0;
    for (;;) {
      const component = at < this.components.length ? this.components.room[at] : null;
      if (!(component !== null && component.kind === ComponentKind.Literal && at < directory.length)) break;
      const literal = component.value;
      const part = directory[at];
      if (!this.equal(literal.bytes(), part)) return null;
      at++;
    }
    return at;
  }

  /** Matches the parts of `directory`, so that a name in it can be matched by itself. */
  inDirectory(directory: Lasting<Bytes[]>): DirectoryPattern {
    const entered = pinned(new DirectoryPattern(this, new Vec<usize>(64), false));
    const start = this.matchStart(directory);
    if (start === null) return entered.moved();
    const whole = directory.length;
    // As in `matchParts`.
    const first = pinned(new Vec<usize>(128));
    const second = pinned(first.clone());
    let reached = first;
    let next = second;
    reached.push(start);
    let isCovered: boolean = false;
    const all = this.components.all();
    for (let i = start; i < all.length; i++) {
      const component = all[i];
      const isRest = reached.length > 0 && reached.room[reached.length - 1] === whole;
      if (isRest && !isCovered) entered.rests.push(i);
      const isListed = entered.rests.length > 0 && entered.rests.room[entered.rests.length - 1] === i;
      for (const from of reached.all()) {
        if (from >= whole) continue;
        const part = directory[from];
        switch (component.kind) {
          case ComponentKind.DoubleAsterisk: {
            if (next.length > 0 && from <= next.room[next.length - 1]) break;
            let to: usize = from;
            next.push(to);
            while (to < whole) {
              const part = directory[to];
              if (!(this.isExclude || (!isHidden(part) && !isPackageFolder(part)))) break;
              to++;
              next.push(to);
            }
            break;
          }
          case ComponentKind.Literal: {
            const literal = component.value;
            if (this.equal(literal.bytes(), part)) next.push(from + 1);
            break;
          }
          case ComponentKind.Wildcard: {
            const segments = component.value;
            if ((this.isExclude || !isPackageFolder(part)) && this.matchWildcard(segments.all(), part)) next.push(from + 1);
            break;
          }
        }
      }
      // A `**` that has matched the whole directory can match the name too, or nothing more.
      isCovered =
        component.kind === ComponentKind.DoubleAsterisk && (isListed || (next.length > 0 && next.room[next.length - 1] === whole));
      if (isCovered && !isListed) entered.rests.push(i);
      if (next.length === 0) return entered.moved();
      const old = reached;
      reached = next;
      next = old;
      next.length = 0;
    }
    entered.matchesEverything = this.isExclude;
    return entered.moved();
  }

  /** `stringsEqual` */
  equal(a: Bytes, b: Bytes): boolean {
    "use inline";
    return isSame(a, b) || (!this.caseSensitive && equateStringCaseInsensitive(a, b));
  }

  /** `matchWildcard` */
  matchWildcard(segments: Lasting<Segment[]>, s: Bytes): boolean {
    // In an include pattern, a leading wildcard doesn't match a hidden file.
    if (!this.isExclude && isHidden(s)) {
      const segment = segments.length > 0 ? segments[0] : null;
      if (segment !== null && (segment.kind === SegmentKind.Star || segment.kind === SegmentKind.Question)) return false;
    }
    return this.matchSegments(segments, s) && this.shouldIncludeMinJs(s, segments);
  }

  /** `matchSegments`: backtracks only to the most recent `*`. */
  matchSegments(segments: Lasting<Segment[]>, s: Bytes): boolean {
    let segment: usize = 0;
    let at: usize = 0;
    let star: [usize, usize] | null = null as [usize, usize] | null;
    while (at < s.length) {
      const at2 = segment;
      const segment2 = at2 < segments.length ? segments[at2] : null;
      if (segment2 !== null && segment2.kind === SegmentKind.Literal) {
        const literal = segment2.value;
        const end = at + literal.length;
        if (at <= end && end <= s.length) {
          const part = cut(s, at, end);
          if (this.equal(literal.bytes(), part)) {
            at = end;
            segment++;
            continue;
          }
        }
      } else {
        if (segment2 !== null && segment2.kind === SegmentKind.Question) {
          const at2 = at;
          const text = cut(s, at2);
          let found: [usize, usize, u32] | null = null;
          for (let next: usize = 0; next < text.length;) {
            const at = next;
            const char = charInBytes(text, at);
            next = at + char[1];
            found = [at, at + char[1], char[0]];
            break;
          }
          at = at2 + (found !== null ? found[1] : 1);
          segment++;
          continue;
        }
        if (segment2 !== null && segment2.kind === SegmentKind.Star) {
          star = [segment, at];
          segment++;
          // FOR SPEED: the last segment can only match the end of `s`. A byte of ASCII is a character.
          const item = segments.length - segment === 1 ? segments[segment] : null;
          if (segments.length - segment === 1 && item !== null && item.kind === SegmentKind.Literal) {
            const literal = item.value;
            if (s.length >= literal.length) {
              const last = s.length - literal.length;
              if (last >= at) {
                if (isAsciiCode(s[last]) && isAsciiCode(literal.room[0])) return this.equal(literal.bytes(), cut(s, last));
                continue;
              }
            }
            return false;
          }
          continue;
        }
      }
      if (star !== null) {
        const [starSegment, starAt] = star;
        if (starAt < s.length) {
          const text = cut(s, starAt);
          let found: [usize, usize, u32] | null = null;
          for (let next: usize = 0; next < text.length;) {
            const at = next;
            const char = charInBytes(text, at);
            next = at + char[1];
            found = [at, at + char[1], char[0]];
            break;
          }
          const starAt2 = starAt + (found !== null ? found[1] : 1);
          star = [starSegment, starAt2];
          at = starAt2;
          segment = starSegment + 1;
          continue;
        }
      }
      return false;
    }
    const from = Math.min(segment, segments.length);
    return allFrom(from, segments.length, i => {
      const s = segments[i];
      return s.kind === SegmentKind.Star;
    });
  }

  /** `shouldIncludeMinJs`: `*` doesn't match `.min.js` files unless the pattern mentions `.min.`. */
  shouldIncludeMinJs(name: Bytes, segments: Lasting<Segment[]>): boolean {
    if (!this.excludeMinJs) return true;
    const isMinJs = this.caseSensitive
      ? endsWithText(name, ".min.js")
      : holdsFor(pinned(mappedBytes(name, lower)), buffer => endsWithText(buffer.bytes(), ".min.js"));
    // `patternMentionsMinSuffix`
    if (!isMinJs) return true;
    const found = segments.some(item => {
      const holds =
        item.kind === SegmentKind.Literal && this.caseSensitive
          ? contains(item.value.bytes(), letters(".min."))
          : item.kind === SegmentKind.Literal
            ? contains(stringsToLower(item.value.bytes()).bytes(), letters(".min."))
            : false;
      return holds;
    });
    return found;
  }
}

/** `IsImplicitGlob`: `foo` is treated as `foo/** /*` if it has no extension and no wildcard. */
function isImplicitGlob(last: Bytes): boolean {
  "use inline";
  return indexOfAny(last, letters(".*?")) === null;
}

function isHidden(name: Bytes): boolean {
  "use inline";
  return name.length > 0 && name[0] === ch(".");
}

function isPackageFolder(name: Bytes): boolean {
  "use inline";
  switch (name.length) {
    case 12:
      return eqIgnoreAsciiCase(name, letters("node_modules"));
    case 13:
      return eqIgnoreAsciiCase(name, letters("jspm_packages"));
    case 16:
      return eqIgnoreAsciiCase(name, letters("bower_components"));
    default:
      return false;
  }
}

/** `nextPathPartParts`: the path components of `directory`, followed by `name`, which is a single component or empty. */
class PathParts implements Value {
  constructor(
    readonly directory: Lasting<Bytes[]>,
    readonly name: Bytes,
  ) {}

  /**
   * Returns the components of `directory`, which is a `typescriptPath`. A leading `/` becomes a first component
   * `""`. Called once per directory, not once per pattern and name in it.
   */
  static splitDirectory(directory: Bytes): Vec<Bytes> {
    const root = startsWithText(directory, "/") ? NOTHING : null;
    const names = split(directory, letters("/"));
    const all: Lasting<Bytes[]> = root !== null ? [root] : [];
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) vec.push(item);
    for (let next = names.iteratorNext(); next !== null; next = names.iteratorNext()) {
      if (next.length === 0) continue;
      vec.push(next);
    }
    return vec.moved();
  }

  get(index: usize): Bytes | null {
    "use inline";
    if (index < this.directory.length) return this.directory[index];
    return index === this.directory.length && this.name.length !== 0 ? this.name : null;
  }
}

/** `unicode.ToLower`, which doesn't turn U+0130 into two characters like `char::to_lowercase` does. */
function toLower(c: u32): u32 {
  const isUnmapped = isCasedSinceUnicode16(c);
  const left = toLowercaseChar(c);
  const all: Lasting<u32[]> = isUnmapped ? [c] : [];
  let found: u32 | null = null;
  outer: {
    for (const item of left) {
      if (isUnmapped) continue;
      found = item;
      break outer;
    }
    for (const item of all) {
      found = item;
      break outer;
    }
  }
  return found ?? c;
}

/** `strings.ToLower` */
export function stringsToLower(text: Bytes): Buf {
  const lower = pinned(new Buf(text.length));
  for (let next: usize = 0; next < text.length;) {
    const found = charInBytes(text, next);
    next = next + found[1];
    const c = toLower(found[0]);
    const room = zeros(4);
    const length = storeWtf8(room, c);
    lower.addText(latin1(room.subarray(0, length)));
  }
  return lower.moved();
}

/** `CompareStringsCaseInsensitive` */
export function compareStringsCaseInsensitive(a: Bytes, b: Bytes): int {
  const all = pinned(new Vec<u32>());
  for (let next: usize = 0; next < a.length;) {
    const found = charInBytes(a, next);
    next = next + found[1];
    all.push(toLower(found[0]));
  }
  const vec = pinned(new Vec<u32>());
  for (let next: usize = 0; next < b.length;) {
    const found = charInBytes(b, next);
    next = next + found[1];
    vec.push(toLower(found[0]));
  }
  return orderOfAll<u32>(all.all(), vec.all(), (x, y) => orderOf(x, y));
}

/** `parseSegments`: `*.ts` is a star and `.ts`. */
function parseSegments(s: Bytes): Vec<Segment> {
  const out = pinned(new Vec<Segment>());
  let start: usize = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === ch("*") || c === ch("?")) {
      if (i > start) out.push({ kind: SegmentKind.Literal, value: pinned(Buf.of(cut(s, start, i))) });
      out.push(c === ch("*") ? { kind: SegmentKind.Star } : { kind: SegmentKind.Question });
      start = i + 1;
    }
  }
  if (start < s.length) out.push({ kind: SegmentKind.Literal, value: pinned(Buf.of(cut(s, start))) });
  return out.moved();
}

class GlobMatcher implements Value {
  constructor(
    readonly includes: Pinned<Vec<GlobPattern>>,
    readonly excludes: Pinned<Vec<GlobPattern>>,
    readonly hadIncludes: boolean,
  ) {}

  static new(
    includes: Lasting<Pinned<Buf>[]>,
    excludes: Lasting<Pinned<Buf>[]>,
    base: Bytes,
    caseSensitive: boolean,
    usage: Usage,
  ): GlobMatcher {
    const hadIncludes = includes.length !== 0;
    const all = pinned(new Vec<GlobPattern>());
    for (const include of includes) {
      const compile = GlobPattern.compile(include.bytes(), base, usage, caseSensitive);
      if (compile === null) continue;
      all.push(compile);
    }
    const vec = pinned(new Vec<GlobPattern>());
    for (const exclude of excludes) {
      const compile = GlobPattern.compile(exclude.bytes(), base, Usage.Exclude, caseSensitive);
      if (compile === null) continue;
      vec.push(compile);
    }
    return new GlobMatcher(all, vec, hadIncludes);
  }

  inDirectory(directory: Lasting<Bytes[]>): DirectoryMatcher {
    const patterns = this.includes.all();
    const includes = pinned(new Records<DirectoryPattern>());
    includes.reserve(patterns.length);
    for (const pattern of patterns) includes.push(pattern.inDirectory(directory));
    const patterns2 = this.excludes.all();
    const excludes = pinned(new Records<DirectoryPattern>());
    excludes.reserve(patterns2.length);
    for (const item of patterns2) excludes.push(item.inDirectory(directory));
    return new DirectoryMatcher(this, includes, excludes);
  }
}

/** A `GlobPattern` for the names in one directory. */
class DirectoryPattern implements Value {
  constructor(
    public pattern: GlobPattern,
    /** A name matches if the components from one of these on match it. */
    readonly rests: Inline<Pinned<Vec<usize>>>,
    /** The pattern excludes the directory itself. */
    public matchesEverything: boolean,
  ) {}

  moved(): DirectoryPattern {
    return new DirectoryPattern(this.pattern, this.rests.moved(), this.matchesEverything);
  }

  become(this: Pinned<DirectoryPattern>, other: DirectoryPattern): void {
    this.pattern = other.pattern;
    this.rests.become(other.rests);
    this.matchesEverything = other.matchesEverything;
  }

  matches(this: Pinned<DirectoryPattern>, name: Bytes, prefixOnly: boolean): boolean {
    const name2 = new PathParts([], name);
    return (this.matchesEverything && !prefixOnly) || this.rests.all().some(x => this.pattern.matchParts(name2, 0, x, prefixOnly));
  }
}

/** A `GlobMatcher` for the names in one directory. */
class DirectoryMatcher implements Value {
  constructor(
    readonly matcher: GlobMatcher,
    readonly includes: Pinned<Records<DirectoryPattern>>,
    readonly excludes: Pinned<Records<DirectoryPattern>>,
  ) {}

  /** Returns the index of the include pattern that the file matches. */
  matchesFile(name: Bytes): usize | null {
    if (this.excludes.all().some(x => x.matches(name, false))) return null;
    if (this.includes.length === 0) return !this.matcher.hadIncludes ? 0 : null;
    const directoryPatterns = this.includes.all();
    return positionFrom(0, directoryPatterns.length, i => directoryPatterns[i].matches(name, false));
  }

  matchesDirectory(name: Bytes): boolean {
    if (this.excludes.all().some(x => x.matches(name, false))) return false;
    if (this.includes.length === 0) return !this.matcher.hadIncludes;
    return this.includes.all().some(x => x.matches(name, true));
  }
}

/** `getIncludeBasePath` */
function includeBasePath(absolute: Bytes): Buf {
  // `HasExtension`
  const wildcard = indexOfAny(absolute, letters("*?"));
  if (wildcard === null && !containsChar(getBaseFileName(absolute), ch("."))) return Buf.of(absolute);
  if (wildcard === null) {
    const directory = parentDirectory(absolute);
    return Buf.of(stripSuffix(directory, "/") ?? directory);
  }
  if (wildcard === null) unreachable();
  const end = immutableLastIndexOfChar(cut(absolute, 0, wildcard), ch("/")) ?? 0;
  return Buf.of(cut(absolute, 0, end));
}

/**
 * `getBasePaths`: the directories to start the search from, none nested in another. A rooted include is taken as
 * written: nothing is reduced from its first `.` or `..` on.
 */
function basePaths(path: Bytes, includes: Lasting<Pinned<Buf>[]>, caseSensitive: boolean): Vec<Pinned<Buf>> {
  const out = pinned(vecOf<Pinned<Buf>>([Buf.of(path)]));
  const includeBases = pinned(new Vec<Pinned<Buf>>());
  includeBases.reserve(includes.length);
  for (const include of includes) {
    const names = splitAny(include.bytes(), letters("/\\"));
    const rootedDiskPath = isRootedDiskPath(include.bytes());
    let end: usize;
    if (rootedDiskPath) {
      let sum: usize = 0;
      for (let name = names.next(); name !== null; name = names.next()) {
        if (!!((name.length === 1 && name[0] === ch(".")) || isText(name, ".."))) break;
        sum += name.length + 1;
      }
      end = sum;
    } else {
      end = include.length;
    }
    const at = Math.min(end, include.length);
    const reduced = cut(include.room, 0, at);
    const unreduced = cut(include.room, at, include.length);
    const iterator2 = splitAny(unreduced, letters("/\\"));
    let sum: Pinned<Buf> = join(path, reduced);
    for (let next: Bytes | null = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.length === 0) continue;
      sum = inside(sum.bytes(), next);
    }
    includeBases.push(includeBasePath(sum.bytes()));
  }
  if (caseSensitive) sharedSort(includeBases.all());
  else sharedSortBy(includeBases.all(), (a, b) => compareStringsCaseInsensitive(a.bytes(), b.bytes()));
  // `ContainsPath` is relative to `path` and reduces the components.
  for (const base of includeBases.all()) {
    if (
      out.all().every(x => {
        const parent = x.bytes();
        const child = base.bytes();
        return !containsPath(join(path, parent).bytes(), join(path, child).bytes(), caseSensitive);
      })
    ) {
      out.push(base);
    }
  }
  return out.moved();
}

/**
 * `matchFiles`: returns the files under `path` with one of `extensions` that `includes` match and `excludes` don't.
 * They're ordered by include pattern and then in traversal order, which is a directory's files before its
 * subdirectories, each sorted.
 */
function matchFiles(
  host: DynHost,
  path: Bytes,
  extensions: Lasting<Bytes[]>,
  excludes: Lasting<Pinned<Buf>[]>,
  includes: Lasting<Pinned<Buf>[]>,
  caseSensitive: boolean,
  onMatch: (a: Bytes) => void,
): Vec<Pinned<Buf>> {
  const path2 = pinned(join(NOTHING, path));
  const files = GlobMatcher.new(includes, excludes, path2.bytes(), caseSensitive, Usage.Files);
  const directories = GlobMatcher.new(includes, excludes, path2.bytes(), caseSensitive, Usage.Directories);
  const buckets = Math.max(files.includes.length, 1);
  const matchers = pinned(new Matchers(host, files, directories, extensions));
  const all = pinned(new Vec<Pinned<Vec<Pinned<Buf>>>>());
  all.reserve(buckets);
  for (let i = 0; i < buckets; i++) all.push(new Vec<Pinned<Buf>>());
  const visitor = pinned(
    new Visitor(
      matchers.moved(),
      caseSensitive,
      /* visited */ HashSet.default2(OfBuf),
      /* listed */ HashMap.default2_2(OfBuf),
      /* results */ all.moved(),
    ),
  );
  const bases = pinned(basePaths(path2.bytes(), includes, caseSensitive));
  // The traversal visits the directories sequentially, in the order that determines the file order. Before that, this
  // loop lists each directory and matches its entries, many directories at a time.
  let level: Pinned<Vec<Pinned<Buf>>> = vecOf(bases.all().map(x => pinned(x.clone())));
  const requested = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  while (level.length !== 0) {
    const bufs = level.all();
    const found = pinned(new Vec<Pinned<GuardedBy2<Pinned<Listed> | null>>>());
    found.reserve(bufs.length);
    for (const buf of bufs) found.push(GuardedBy2.default<Pinned<Listed> | null, Pinned<Listed> | null>(optionMatchFilesListedDefault));
    host.parallel(level.length, i => {
      host.realpath(level.room[i].bytes());
      const next = pinned(visitor.matchers.list(level.room[i].bytes()));
      using made = found.room[i].lock();
      made.unsynchronizedValue = next;
    });
    const next = pinned(new Vec<Pinned<Buf>>());
    const levelBufs = level.all();
    const guardedBys = found.all();
    const count = Math.min(levelBufs.length, guardedBys.length);
    for (let i = 0; i < count; i++) {
      const path = levelBufs[i];
      const listed: Gc<Ref<Pinned<GuardedBy2<Pinned<Listed> | null>>>> = new Ref<Pinned<GuardedBy2<Pinned<Listed> | null>>>(guardedBys[i]);
      const made = listed.value.lock();
      let listed2: Pinned<Listed>;
      try {
        const old = made.unsynchronizedValue;
        made.unsynchronizedValue = null;
        listed2 = old!;
      } finally {
        made.drop();
      }
      const bufs = listed2.files.all();
      for (const [, file] of bufs) onMatch(file.bytes());
      for (const directory of listed2.directories.all()) {
        if (requested.insert(host.realpath(directory.bytes()))) next.push(directory.clone());
      }
      visitor.listed.insertRecords(path, listed2);
    }
    level = next;
  }
  for (const base of bases.all()) visitor.visit(base.bytes());
  const bufs = visitor.results.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of bufs) {
    for (const item of part.all()) vec.push(item);
  }
  return vec.moved();
}

/** A directory's matching entries: the files, each with the include pattern it matches, and the subdirectories. */
class Listed implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<[usize, Pinned<Buf>]>>>,
    readonly directories: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): Listed {
    return new Listed(this.files.moved(), this.directories.moved());
  }

  become(this: Pinned<Listed>, other: Listed): void {
    this.files.become(other.files);
    this.directories.become(other.directories);
  }

  swapWith(this: Pinned<Listed>, other: Pinned<Listed>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

class Matchers implements Value {
  constructor(
    readonly host: DynHost,
    readonly files: GlobMatcher,
    readonly directories: GlobMatcher,
    public extensions: Lasting<Bytes[]>,
  ) {}

  moved(): Matchers {
    return new Matchers(this.host, this.files, this.directories, this.extensions);
  }

  list(this: Pinned<Matchers>, path: Bytes): Listed {
    const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = this.host.entries(path);
    const prefix = endsWithText(path, "/") ? pinned(Buf.of(path)) : pinned(concat(path, letters("/")));
    const directory = pinned(PathParts.splitDirectory(typescriptPath(prefix.bytes())));
    const filesHere = this.files.inDirectory(directory.all());
    const directoriesHere = this.directories.inDirectory(directory.all());
    const all = files.all();
    const vec = pinned(new Vec<[usize, Pinned<Buf>]>());
    for (const item of all) {
      if (!fileExtensionIsOneOf(item.bytes(), this.extensions)) continue;
      const f = (file: Pinned<Buf>): [usize, Pinned<Buf>] | null => {
        const index = filesHere.matchesFile(file.bytes());
        if (index === null) return null;
        return [index, concat(prefix.bytes(), file.bytes())];
      };
      const buf = f(item);
      if (buf === null) continue;
      vec.push(buf);
    }
    const bufs = directories.all();
    const vec2 = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) {
      if (!directoriesHere.matchesDirectory(buf.bytes())) continue;
      vec2.push(concat(prefix.bytes(), buf.bytes()));
    }
    return new Listed(vec.moved(), vec2.moved());
  }
}

class Visitor implements Value {
  constructor(
    readonly matchers: Inline<Pinned<Matchers>>,
    readonly caseSensitive: boolean,
    readonly visited: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** Listings computed ahead of the traversal. */
    readonly listed: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Listed>, typeof OfBuf, Records<Listed>>>>,
    readonly results: Inline<Pinned<Vec<Pinned<Vec<Pinned<Buf>>>>>>,
  ) {}

  visit(this: Pinned<Visitor>, path: Bytes): void {
    // A symlink can form a cycle.
    const real = this.matchers.host.realpath(path);
    const cow = toPath(real.bytes(), this.caseSensitive);
    const canonical: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    if (!this.visited.insert(canonical)) return;
    const i = this.listed.findBytes(path);
    const listed: Pinned<Listed> | null = i !== null ? this.listed.rows.remove_4<Pinned<Listed>, Records<Listed>, Listed>(i) : null;
    const listed2 = listed ?? pinned(this.matchers.list(path));
    const all = listed2.files.all();
    for (const [index, file] of all) this.results.room[index].push(file);
    for (const directory of listed2.directories.all()) this.visit(directory.bytes());
  }
}

// From src/sema/config.rs:
// A port of `internal/tsoptions/tsconfigparsing.go` and `internal/vfs/vfsmatch/vfsmatch.go`.
