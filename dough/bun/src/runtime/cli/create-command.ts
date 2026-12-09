"use on demand";
import { Buf, makeAsciiLowercase, stripPrefix, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  isAsciiLower,
  isAsciiUpper,
  isSame,
  isText,
  kept,
  startsWithText,
  upper,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, i64, letters, swap, wrapU64 } from "dough";
import { COMMON_TAILWIND_PATTERNS, Logger, TemplateKind, tagFiles, templateTag } from "../../ahead.ts";
import { ThrownArchiveErrorError } from "../../archive/error.ts";
import { Context, ExtractOptions, Plucker, archiverExtractToDisk, archiverGetOverwritingFileList } from "../../archive/index.ts";
import type { Index } from "../../ast/base.ts";
import { type EArray, type EObject, EString } from "../../ast/e.ts";
import { type Data, DataKind, Expr, dataEObject, dataEObjectMut, dataEString, dataTagName } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { LOC_EMPTY, Source } from "../../ast/index.ts";
import { Loader as LoaderLoader } from "../../ast/loader.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { SEP_STR, trim, trimLeft } from "../../bun-alloc/index.ts";
import { HOME } from "../../bun-core/env-var.ts";
import { PathFormatOptions, escapeControlCharsFmt_BStr, escapeControlCharsMultilineFmt, fmtOsPath, quote } from "../../bun-core/fmt.ts";
import { NodeId, caStoreFlag, crash, setCaStoreFromFlags } from "../../bun-core/global.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import {
  CommandArgvKind,
  Destination,
  argumentsIntoPrettyBufPrettyFmtInput,
  commandOut,
  disableBufferingScope,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  isVerbose,
  outputPrintError,
  print,
  printErrorln,
  printStartEnd,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import {
  contains,
  containsChar,
  immutableConcat,
  immutableEndsWith,
  immutableIndexOfChar,
  immutableStartsWith,
  indexOf,
  indexOfCharUsize,
} from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { type Fd, FileKind, NS_PER_MS, StringPointer, fdCwd, kindFromMode, zStrFromSliceWithNul, zStrLen } from "../../bun-core/util.ts";
import { type BundleV2, DependenciesScanner, type DependenciesScannerResult, OnDependenciesAnalyze } from "../../bundler/bundle-v2.ts";
import { multiArrayListItemsImportRecords } from "../../bundler/bundled-ast.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../../bundler/graph.ts";
import { type LinkerGraph, multiArrayListItemsResolvedExports } from "../../bundler/linker-graph.ts";
import { ThrownClapErrorError } from "../../clap/error.ts";
import { Diagnostic, Help, IgnoredLongFlags, Names, ParamHelp, ParseOptions, Values, parse } from "../../clap/index.ts";
import { StringArrayHashMap, StringSet } from "../../collections/array-hash-map.ts";
import { MultiArrayListHeaderEntry } from "../../collections/index.ts";
import { vecLenU32, vecShrinkRetainingCapacity, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { dropAsyncHTTP, dropWalker } from "../../common/members.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { EnvLoaderMap, Loader as DotenvEnvLoaderLoader, setInstance } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { Method } from "../../http-types/method.ts";
import { FetchRedirect, HeaderEntry } from "../../http-types/mime-type.ts";
import { AsyncHTTP } from "../../http/async-http.ts";
import { ErrorKind as HttpErrorErrorKind, ThrownHttpErrorError, errorName as httpErrorErrorName } from "../../http/error.ts";
import { InitOpts } from "../../http/httpthread.ts";
import { type HTTPResponseMetadata, ProxySettings } from "../../http/index.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { configIgnoresScripts } from "../../install/package-manager.ts";
import { isIdentifierStart } from "../../js-parser/lexer.ts";
import { ThrownJsPrinterErrorError, errorFmt } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { exit, topLevelDir as coreTopLevelDir } from "../../model/core.ts";
import { errorWriter, errorWriterBuffered, flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { init } from "../../model/http/http-thread.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { guard as scopeguardGuard } from "../../model/scopeguard.ts";
import { borrow } from "../../model/sys/file.ts";
import { Inflater } from "../../model/zlib/inflate.ts";
import { Tag } from "../../options-types/command-tag.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { JSONOptions, parsePackageJsonUtf8WithOpts, parseUtf8 } from "../../parsers/json.ts";
import {
  FileSystem as PathsFileSystem,
  ParentEqual,
  basename as pathsBasename,
  bunPathsComponents,
  climbsOut,
  dirname as pathsDirname,
  extension as pathsExtension,
  isAbsolute,
  isParentOrEqual,
  volume,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable, fromPortableRooted } from "../../paths/portable.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { FileSystem as ResolverFileSystem, dirnameStoreAppendSlice, filenameStoreAppendSlice } from "../../resolver/index.ts";
import { buildCommandExec } from "./build-command.ts";
import type { Template, TemplateFile } from "./create/source-file-project-generator.ts";
import { cliDupe, openUrl, tagPrintHelp } from "./index.ts";
import { runCommandPathForRun, runCommandRunPackageScriptForeground } from "./run-command.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromArchiveErrorError,
  errorFromClapErrorError,
  errorFromHttpErrorError,
  errorFromInstallErrorError,
  errorFromResolverErrorError,
  errorFromSpawnErrorError,
  errorFromSysErrorError,
  errorFromTrue,
  runtimeErrorErrorFromAllocError,
  viaArchiveError,
  viaError,
  viaResolverError,
  viaSysError,
  via_bundlerErrorErrorFromRuntimeErrorError_ThrownRuntimeErrorError,
} from "../error.ts";
import { BAKE_PAGES_TABLE } from "../tables.ts";
import { ThrownSpawnErrorError, errorErrNameName } from "../../spawn/error.ts";
import {
  Options,
  type Result,
  StatusKind,
  type SyncStdio,
  SyncStdioKind,
  spawn as processSpawn,
  statusFmt,
  statusIsOk,
  statusSignal,
} from "../../spawn/process.ts";
import { copyFile } from "../../sys/copy-file.ts";
import { Dir, fdMakeOpenPath } from "../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  CloseOnDrop,
  EXCL,
  ExistsAtType,
  RDONLY,
  RDWR,
  TRUNC,
  WRONLY,
  convertedSpelling,
  directoryExistsAt,
  existsAtType,
  existsAt_Dir,
  faccessat,
  fchmod,
  ftruncate,
  iterate,
  lstat,
  openat,
  renameat_DirDir,
  typedSpelling,
  unlink,
  unlinkat_Dir,
} from "../../sys/index.ts";
import { signalCodeToExitCode } from "../../sys/signal-code.ts";
import { type Walker, type WalkerEntry, walk, walkOwned } from "../../sys/walker-skippable.ts";
import { URL } from "../../url/index.ts";
import { which } from "../../which/index.ts";
import { ErrorKind as ZlibErrorErrorKind, ThrownZlibErrorError } from "../../zlib/error.ts";
import { Container, Status as ZlibInflateStatus } from "../../zlib/inflate/index.ts";

const PLEASE_ADD_AN: Bytes = letters(
  "\nPlease add an export to your file. For example:\n\n   export default function MyApp() {\n     return <div>Hello World</div>;\n   }\n\n",
);

class CreateCommandAnalyzerAsOnDependenciesAnalyze extends OnDependenciesAnalyze {
  constructor(readonly it: Pinned<Analyzer>) {
    super();
  }

  onAnalyze(a: Pinned<DependenciesScannerResult>): void {
    this.it.onAnalyze(a);
  }
}

const GENERATE_TABLE: Lasting<Bytes[]> = [letters("@types/bun"), letters("@types/react@19"), letters("@types/react-dom@19")];

const NEVER_CONFLICT_TABLE: Lasting<Bytes[]> = [letters("README.md"), letters("gitignore"), letters(".git/")];

const RUN_INIT_ETC: Lasting<Bytes[]> = [letters("init"), letters("--quiet")];

const RUN_COMMIT_ETC: Lasting<Bytes[]> = [
  letters("commit"),
  letters("-am"),
  letters("Initial commit (via bun create)"),
  letters("--quiet"),
];

const RUN_VAR_ETC: Lasting<Bytes[]> = [letters("var"), letters("GIT_COMMITTER_IDENT")];

const SKIP_FILES_TABLE: Lasting<Bytes[]> = [letters("package-lock.json"), letters("yarn.lock"), letters("pnpm-lock.yaml"), letters(".git")];

function dropArchiverContext(context: Pinned<Context>): void {
  for (const plucker of context.pluckers.all()) dropPlucker(plucker);
}

function dropPlucker(plucker: Pinned<Plucker>): void {
  const file = plucker.file;
  if (file !== null) file.drop();
}

function generate(overwrite: boolean, entryPoint: Bytes, result: Pinned<DependenciesScannerResult>): void {
  const reactComponentExport = findReactComponentExport(result.bundleV2, result.linkerGraph);
  if (reactComponentExport === null) {
    errGeneric("No component export found in <b>{}<r>", [displayed(quote(entryPoint))]);
    flush();
    const writer = errorWriterBuffered();
    viaError(() => writer.writeAll(PLEASE_ADD_AN));
    flush();
    crash();
  }
  const hasTailwindInDependencies =
    result.dependencies.contains(letters("tailwindcss")) || result.dependencies.contains(letters("bun-plugin-tailwind"));
  const needsToInjectTailwind = !hasTailwindInDependencies && hasAnyTailwindClassesInSourceFiles(result.bundleV2, result.reachableFiles);
  const shadcn = getShadcnComponents(result.bundleV2, result.reachableFiles);
  const needsToInjectShadcnUi = shadcn.keys().length !== 0;
  if (needsToInjectTailwind) {
    result.dependencies.insert(letters("tailwindcss"));
    result.dependencies.insert(letters("bun-plugin-tailwind"));
  }
  if (needsToInjectShadcnUi) {
    // https://ui.shadcn.com/docs/installation/manual
    result.dependencies.insert(letters("tw-animate-css"));
    result.dependencies.insert(letters("class-variance-authority"));
    result.dependencies.insert(letters("clsx"));
    result.dependencies.insert(letters("tailwind-merge"));
    result.dependencies.insert(letters("lucide-react"));
  }
  const usesTailwind = hasTailwindInDependencies || needsToInjectTailwind;
  // JSX-only for now. The versions of react & react-dom need to match up.
  result.dependencies.swapRemove(letters("react"));
  result.dependencies.swapRemove(letters("react-dom"));
  result.dependencies.insert(letters("react-dom@19"));
  result.dependencies.insert(letters("react@19"));
  const devDependencies = GENERATE_TABLE;
  const template: Template = needsToInjectShadcnUi
    ? { kind: TemplateKind.ReactShadcnSpa, components: shadcn }
    : usesTailwind
      ? { kind: TemplateKind.ReactTailwindSpa }
      : { kind: TemplateKind.ReactSpa };
  generateFiles(entryPoint, result.dependencies.keys(), devDependencies, template, reactComponentExport, overwrite);
  exit(0);
}

const SKIP_DIRS: Lasting<Bytes[]> = BAKE_PAGES_TABLE;

const SKIP_FILES: Lasting<Bytes[]> = SKIP_FILES_TABLE;

const NEVER_CONFLICT: Lasting<Bytes[]> = NEVER_CONFLICT_TABLE;

/** Runs one `bun-create` task like a package.json script. A non-zero exit ends the process. */
function execTask(ctx: ContextData, task: Bytes, name: Bytes, cwd: Bytes, envLoader: Pinned<DotenvEnvLoaderLoader>): void {
  const task2 = trim(task, letters(" \n\r\t"));
  if (task2.length === 0) return;
  const useSystemShell = ctx.debug.useSystemShell;
  flush();
  using unbuffered = disableBufferingScope();
  runCommandRunPackageScriptForeground(ctx, task2, name, cwd, envLoader, [], false, useSystemShell);
}

const OUT: Bytes = kept(letters("package.json\u0000"));

const EXEC_Z_4: Bytes = zStrFromSliceWithNul(OUT);

class CreateOptions implements Value {
  constructor(
    public skipInstall: boolean,
    readonly ignoreScripts: boolean,
    readonly overwrite: boolean,
    public skipGit: boolean,
    readonly skipPackageJson: boolean,
    readonly positionals: Inline<Pinned<Vec<Bytes>>>,
    readonly verbose: boolean,
    readonly open: boolean,
  ) {}

  static parse(): Pinned<CreateOptions> {
    const diag = Diagnostic.default();
    const args = caught(
      () =>
        parse(
          PARAMS,
          new ParseOptions(
            diag,
            /* stopAfterPositionalAt */ 0,
            /* shortAliases */ [],
            /* unknownLongFlagsArePositional */ false,
            /* unknownLongFlagsAreErrors */ false,
            IgnoredLongFlags.default(),
            /* unknownLongFlags */ null,
          ),
        ),
      ThrownClapErrorError,
    );
    if (args instanceof ThrownClapErrorError) {
      const err = args.error;
      failureOf(() => diag.report(errorWriter(), err), ThrownClapErrorError);
      throw new ThrownRuntimeErrorError(errorFromClapErrorError(err));
    }
    setCaStoreFromFlags(flag => args.flag(flag));
    const positionals = pinned(vecOf(args.positionals().slice()));
    if (positionals.length !== 0 && (isText(positionals.room[0], "c") || isText(positionals.room[0], "create"))) positionals.remove(0);
    const skipPackageJson = args.flag(letters("--no-package-json"));
    const verbose = args.flag(letters("--verbose")) || isVerbose();
    const open = args.flag(letters("--open"));
    const skipInstall = args.flag(letters("--no-install"));
    const ignoreScripts = args.flag(letters("--ignore-scripts"));
    const skipGit = args.flag(letters("--no-git"));
    const overwrite = args.flag(letters("--force"));
    return new CreateOptions(skipInstall, ignoreScripts, overwrite, skipGit, skipPackageJson, positionals.moved(), verbose, open);
  }
}

const PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(letters("Print this menu"), letters("Print this menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Overwrite existing files"), letters("Overwrite existing files"), NOTHING),
      new Names(null, letters("force"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Don't install node_modules"), letters("Don't install node_modules"), NOTHING),
      new Names(null, letters("no-install"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Don't run tasks or lifecycle scripts"), letters("Don't run tasks or lifecycle scripts"), NOTHING),
      new Names(null, letters("ignore-scripts"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Don't create a git repository"), letters("Don't create a git repository"), NOTHING),
      new Names(null, letters("no-git"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Too many logs"), letters("Too many logs"), NOTHING),
      new Names(null, letters("verbose"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Disable package.json transforms"), letters("Disable package.json transforms"), NOTHING),
      new Names(null, letters("no-package-json"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("On finish, start bun & open in-browser"), letters("On finish, start bun & open in-browser"), NOTHING),
      new Names(null, letters("open"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use the system's trusted certificate authorities"),
        letters("Use the system's trusted certificate authorities"),
        NOTHING,
      ),
      new Names(null, letters("use-system-ca"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use OpenSSL's default CA store instead of the bundled one"),
        letters("Use OpenSSL's default CA store instead of the bundled one"),
        NOTHING,
      ),
      new Names(null, letters("use-openssl-ca"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Use bundled CA store"), letters("Use bundled CA store"), NOTHING),
      new Names(null, letters("use-bundled-ca"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("POS")), new Names(null, null, []), Values.Many)),
];

const enum Written {
  Yes,
  AlreadyThere,
  /** Something else is at that path and `Existing` says it stays. */
  Kept,
}

function createFile(filename: Bytes, contents: Bytes, existing: Existing): Written {
  const onDisk = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), filename), ThrownSysErrorError);
  let flags: i32;
  if (!(onDisk instanceof ThrownSysErrorError)) {
    const isSame2 = (body: Bytes): boolean => isSame(onDisk.bytes(), body);
    if (isSame2(contents)) return Written.AlreadyThere;
    let replace: boolean;
    switch (existing.kind) {
      case ExistingKind.Keep:
        replace = false;
        break;
      case ExistingKind.ReplaceOwn: {
        const ownBodies = existing.value;
        replace = ownBodies.some(x => isSame2(x));
        break;
      }
      case ExistingKind.Regenerate:
        replace = true;
        break;
    }
    if (!replace) return Written.Kept;
    flags = WRONLY | TRUNC;
  } else {
    done2: {
      if (onDisk instanceof ThrownSysErrorError) {
        const err = onDisk.error;
        const errno = err.getErrno();
        if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) {
          flags = WRONLY | CREAT | EXCL;
          break done2;
        }
      }
      if (!(onDisk instanceof ThrownSysErrorError)) unreachable();
      const err = onDisk.error;
      throw new ThrownSysErrorError(err);
    }
  }
  // Create parent directories if needed
  const dirname = pathsDirname(filename);
  if (dirname !== null) {
    let kept: Pinned<Dir> | null = null;
    let x: true | ThrownSysErrorError;
    try {
      try {
        const made = Dir.cwd();
        kept = made;
        made.makePath(dirname);
        x = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        x = e;
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  }
  let file: Pinned<File> | ThrownSysErrorError;
  try {
    file = File.openat(fdCwd(), filename, flags, 420);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    file = e;
  }
  if (!(file instanceof ThrownSysErrorError)) {
    using file2 = file;
    file2.writeAll(contents);
    // The read saw nothing, yet something is there: a dangling symlink.
    return Written.Yes;
  }
  if (file instanceof ThrownSysErrorError) {
    const err = file.error;
    if (err.getErrno() === SystemErrno.EEXIST) return Written.Kept;
  }
  if (!(file instanceof ThrownSysErrorError)) unreachable();
  const err = file.error;
  throw new ThrownSysErrorError(err);
}

function stringWithReplacements(originalInput: Bytes, basename: Bytes, relativeName: Bytes, reactComponentExport: Bytes): Buf {
  let input: Pinned<Buf> = Buf.of(originalInput);
  const all: Lasting<[Bytes, Bytes][]> = [
    [letters("REPLACE_ME_WITH_YOUR_REACT_COMPONENT_EXPORT"), reactComponentExport],
    [letters("REPLACE_ME_WITH_YOUR_APP_BASE_NAME"), basename],
    [letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME"), relativeName],
  ];
  for (const [placeholder, value] of all) input = replaceOwned(input.bytes(), placeholder, value);
  return input.moved();
}

const BUN_CREATE_DIR: Bytes = bytesOf(".bun-create");

/** `name`, joined onto a template dir, stays inside it, whether or not `\` is a separator. */
function namesPathInsideDir(name: Bytes): boolean {
  if (volume(name).length !== 0 && isAbsolute(name)) return true;
  const name2 = trimLeft(name.subarray(volume(name).length), letters("/\\"));
  const isInside = (name: Bytes): boolean => {
    if (!!climbsOut(name)) return false;
    const self = pinned(GenericPath.resolve([name]));
    return !isText(self.asSlice(), ".");
  };
  return isInside(name2) && isInside(cowDeref_U8s(fromPortable(name2)));
}

/** Such a copy would truncate its source or walk into its own output. */
function destinationIsInsideTemplate(templateDir: Pinned<Dir>, absTemplatePath: Bytes, destination: Bytes): boolean {
  if (isParentOrEqual(absTemplatePath, destination) !== ParentEqual.Unrelated) return true;
  const templateBuf = pinned(pathBufferPoolGet());
  try {
    const existingBuf = pinned(pathBufferPoolGet());
    try {
      const result = caught(() => templateDir.getFdPath(templateBuf.buf), ThrownSysErrorError);
      if (!!(result instanceof ThrownSysErrorError)) return false;
      const templateReal = result;
      // The destination may not exist yet: its deepest existing directory decides.
      let path = destination;
      for (;;) {
        let dir: Pinned<Dir> | ThrownSysErrorError;
        try {
          dir = Dir.open(path);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          dir = e;
        }
        if (!(dir instanceof ThrownSysErrorError)) {
          const existing = dir;
          try {
            const result = caught(() => existing.getFdPath(existingBuf.buf), ThrownSysErrorError);
            return !(result instanceof ThrownSysErrorError) && isParentOrEqual(templateReal, result) !== ParentEqual.Unrelated;
          } finally {
            existing.drop();
          }
        }
        const parent = pathsDirname(path);
        if (parent !== null && parent.length < path.length) path = parent;
        else return false;
      }
    } finally {
      existingBuf.drop();
    }
  } finally {
    templateBuf.drop();
  }
}

function printAndRunBun(argv: Pinned<Vec<Bytes>>, failure: string): void {
  const flag = caStoreFlag();
  if (flag !== null) argv.insert(1, flag);
  commandOut({ kind: CommandArgvKind.List, value: argv.all() });
  flush();
  runBun(argv.all(), failure);
}

/** Runs `argv` with this executable as `argv[0]`. When that fails, exits the way it did. */
function runBun(argv: Lasting<Bytes[]>, failure: string): void {
  const via$runtimeErrorErrorFromErrorError$ThrownErrorError2: Bytes = viaError(() => selfExePath());
  argv[0] = via$runtimeErrorErrorFromErrorError$ThrownErrorError2;
  let spawnResult: Pinned<Result> | ThrownSysErrorError | ThrownSpawnErrorError;
  try {
    const all = mappedList<Bytes, Bytes>(argv, item => kept(item));
    const topLevelDir = PathsFileSystem.instance().getTopLevelDir();
    spawnResult = processSpawn(
      new Options(
        /* stdin */ { kind: SyncStdioKind.Inherit },
        /* stdout */ { kind: SyncStdioKind.Inherit },
        /* stderr */ { kind: SyncStdioKind.Inherit },
        /* ipc */ null,
        /* cwd */ kept(topLevelDir),
        /* detached */ false,
        /* argv */ all.moved(),
        /* envp */ null,
        /* argv0 */ null,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownSpawnErrorError)) throw e;
    spawnResult = e;
  }
  if (!(!(spawnResult instanceof ThrownSpawnErrorError) && !(spawnResult instanceof ThrownSysErrorError))) {
    if (!(spawnResult instanceof ThrownSpawnErrorError) && spawnResult instanceof ThrownSysErrorError) {
      const err = spawnResult.error;
      errSys(err, failure);
      crash();
    }
    if (!(spawnResult instanceof ThrownSpawnErrorError)) unreachable();
    const err = spawnResult.error;
    outputErr(errorErrNameName(err), failure);
    crash();
  }
  const status = spawnResult.status;
  if (!statusIsOk(status)) {
    const signal = statusSignal(status);
    if (signal !== null) exit(signalCodeToExitCode(signal));
    if (status.kind === StatusKind.Exited) {
      const exited = status.value;
      exit(exited.code);
    }
    crash();
  }
}

/** A component of `path` is a link in `destination`. `overwrite` removes the link instead. */
function leavesDestination(destination: Bytes, path: Bytes, overwrite: boolean): boolean {
  const component = pinned(GenericPath.fromU8(destination));
  const iterator = pinned(bunPathsComponents(path));
  for (let name = iterator.next(); name !== null; name = iterator.next()) {
    component.push(name);
    const result = caught(() => lstat(component.asSlice()), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const stat = pinned(result.copy());
      const kind = kindFromMode(stat.stMode);
      if (kind !== FileKind.Directory) {
        if (kind === FileKind.SymLink && overwrite) {
          const removed = failureOf(() => unlink(component.asSlice()), ThrownSysErrorError);
          if (removed instanceof ThrownSysErrorError) throw removed;
          return false;
        }
        return (kind as FileKind) === FileKind.SymLink;
      }
    } else {
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() === SystemErrno.ENOENT) return false;
      }
      if (!(result instanceof ThrownSysErrorError)) unreachable();
      const err = result.error;
      throw new ThrownSysErrorError(err);
    }
  }
  return false;
}

function generateFiles(
  entryPoint: Bytes,
  dependencies: Lasting<Bytes[]>,
  devDependencies: Lasting<Bytes[]>,
  template: Template,
  reactComponentExport: Bytes,
  overwrite: boolean,
): void {
  const log = pinned(new Logger(false, templateTag(template)));
  const basename = pathsBasename(entryPoint);
  const extension = pathsExtension(basename);
  const basename2 = basename.subarray(0, basename.length - extension.length);
  const topLevelDir = PathsFileSystem.instance().getTopLevelDir();
  const normalizedName = pinned(GenericPath.relative(topLevelDir, entryPoint).intoPortable());
  const normalizedName2 = normalizedName.asSlice().subarray(0, zStrLen(normalizedName.asSlice()) - extension.length);
  // The templates put it in JSON, in HTML and in imports as it is.
  if (containsChar(normalizedName2, ch("\\"))) {
    errGeneric("cannot generate a project for a path with a backslash: {}", [displayed(quote(entryPoint))]);
    crash();
  }
  let maxFilenameLen: usize = 0;
  const created = pinned(new Vec<[TemplateFile, Pinned<Buf>]>());
  const kept = pinned(new Vec<Pinned<Buf>>());
  for (const file of tagFiles(templateTag(template))) {
    const replaced = (input: Bytes): Pinned<Buf> => stringWithReplacements(input, basename2, normalizedName2, reactComponentExport);
    const fileName = replaced(file.name);
    const existing: Existing = overwrite ? { kind: ExistingKind.Regenerate } : file.existing;
    const result = caught(() => createFile(fileName.bytes(), replaced(file.content).bytes(), existing), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && result === Written.Yes) {
      // Two rows of a template can name one path.
      kept.retain(name => !isSame(name.bytes(), fileName.bytes()));
      maxFilenameLen = Math.max(maxFilenameLen, fileName.length);
      created.push([file, fileName]);
    } else if (!(!(result instanceof ThrownSysErrorError) && result === Written.AlreadyThere)) {
      if (!(result instanceof ThrownSysErrorError) && result === Written.Kept) {
        if (!kept.all().some(other => isSame(other.bytes(), fileName.bytes()))) kept.push(fileName);
      } else {
        if (!(result instanceof ThrownSysErrorError)) unreachable();
        const err = result.error;
        errSys(err, "failed to create {}", [asUtf8(fileName.bytes())]);
        crash();
      }
    }
  }
  const templateFiles = created.all();
  for (const [file, filename] of templateFiles) log.file(file, filename.bytes(), maxFilenameLen);
  for (const filename of kept.all()) {
    const p = filename.bytes();
    printTintedTo(Destination.Stdout, c => ` \xe2\x97\x8b ${c.r}${c.yellow}${asUtf8(p)}${c.r} (already exists, skipping)\n`);
  }
  if (dependencies.length !== 0 || devDependencies.length !== 0) {
    if (log.hasWrittenInitialMessage) print("\n");
    const p = dependencies.length + devDependencies.length;
    printTintedTo(Destination.Stdout, c => `${c.r}\xf0\x9f\x93\xa6 ${c.b}Auto-installing ${p} detected dependencies${c.r}\n`);
  }
  if (dependencies.length !== 0) {
    const argv = pinned(vecOf([letters("bun"), letters("--only-missing"), letters("install"), letters("--")]));
    for (const dependency of dependencies) argv.push(dependency);
    printAndRunBun(argv, "failed to install dependencies");
  }
  if (devDependencies.length !== 0) {
    const argv = pinned(vecOf([letters("bun"), letters("--only-missing"), letters("add"), letters("-d")]));
    argv.add(devDependencies);
    printAndRunBun(argv, "failed to install dependencies");
  }
  if (template.kind === TemplateKind.ReactShadcnSpa) {
    const components = template.components;
    if (components.keys().length !== 0) {
      const shadcnArgv = pinned(vecOf([letters("bun"), letters("x"), letters("shadcn@canary"), letters("add")]));
      if (contains(normalizedName2, letters("/src"))) shadcnArgv.push(letters("--src-dir"));
      shadcnArgv.push(letters("-y"));
      shadcnArgv.push(letters("--"));
      for (const item of components.keys()) shadcnArgv.push(item);
      printTintedTo(Destination.Stdout, c => `\n${c.r}\xf0\x9f\x98\x8e ${c.b}Setting up shadcn/ui components${c.r}\n`);
      printAndRunBun(shadcnArgv, "failed to add shadcn components");
      print("\n");
      log.ifNew();
    }
  } else {
    log.ifNew();
  }
  flush();
  // Start dev server
  runBun([letters("bun"), letters("dev")], "failed to start app");
  exit(0);
}

/** The template's files that have something of `destination` in their way, relative to it. */
function localTemplateConflicts(absTemplatePath: Bytes, destination: Bytes, overwrite: boolean): Vec<Pinned<Buf>> {
  const result = caught(() => Dir.open(destination), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return new Vec<Pinned<Buf>>();
  const existing = result;
  try {
    const walker = walkOwned(
      viaSysError(() => Dir.open(absTemplatePath)),
      SKIP_FILES,
      SKIP_DIRS,
    );
    try {
      const conflicts = pinned(new Vec<Pinned<Buf>>());
      for (;;) {
        const via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2: WalkerEntry | null = viaSysError(() => walker.next());
        if (via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2 === null) break;
        const entry = via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2;
        const isFile = entry.kind === FileKind.File;
        // On Windows the copy makes the template's directories too, even empty ones.
        if (!isFile) continue;
        const path = pinned(Buf.of(entry.path));
        let via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError3: boolean = viaSysError(() =>
          leavesDestination(destination, path.bytes(), overwrite),
        );
        if (!via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError3) {
          let holds: boolean = isFile && !overwrite;
          if (holds) {
            const result = caught(() => existing.openFile(path.bytes(), WRONLY, 0), ThrownSysErrorError);
            if (!(result instanceof ThrownSysErrorError)) {
              using rest = result;
              // Windows opens a directory for writing.
              const kept: Pinned<Dir> | ThrownSysErrorError | null = null as Pinned<Dir> | ThrownSysErrorError | null;
              try {
                holds = !NEVER_CONFLICT.some(other => isSame(other, path.bytes()));
              } finally {
                if (kept !== null && !(kept instanceof ThrownSysErrorError)) kept.drop();
              }
            } else {
              const err = result.error;
              const errno = err.getErrno();
              if (errno === SystemErrno.EISDIR || errno === SystemErrno.ENOTDIR) holds = true;
              else holds = false;
            }
          }
          via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError3 = holds;
        }
        if (via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError3) conflicts.push(path);
      }
      return conflicts.moved();
    } finally {
      dropWalker(walker);
    }
  } finally {
    existing.drop();
  }
}

function exitWithConflicts(destination: Bytes, paths: Lasting<Bytes[]>): never {
  const p = pathsBasename(destination);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.r}\n${c.red}error${c.r}${c.d}: ${c.r}The directory ${c.b}${c.blue}${asUtf8(p)}${c.r}/ contains files that could conflict:\n\n`,
  );
  // Thank you create-react-app for this copy (and idea)
  for (const path of paths) {
    if (immutableEndsWith(path, bytesOf(SEP_STR))) {
      const p02 = path.subarray(0, Math.max(path.length, 1) - 1);
      printTintedTo(Destination.Stderr, c => `${c.r}  ${c.blue}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}`);
      const p03 = SEP_STR as string;
      printTo(Destination.Stderr, `${p03}\n`);
    } else {
      const p02 = path;
      printTintedTo(Destination.Stderr, c => `${c.r}  ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}\n`);
    }
  }
  printTintedTo(Destination.Stderr, c => `${c.r}\n${c.d}To overwrite them, use --force${c.r}\n`);
  exit(1);
}

export function createCommandExec(ctx: ContextData, exampleTag: ExampleTag, template: Bytes): void {
  "use tool";
  init(InitOpts.default());
  const createOptions = CreateOptions.parse();
  const positionals = createOptions.positionals;
  if (positionals.length === 0) {
    createListExamplesCommandExec(ctx);
    return;
  }
  viaResolverError(() => ResolverFileSystem.init(null));
  const filesystem = ResolverFileSystem.get();
  // Process-lifetime: every mini event loop (the tasks', a Windows spawn's) keeps a pointer to it.
  const envLoader = pinned(DotenvEnvLoaderLoader.init());
  setInstance(envLoader);
  envLoader.loadProcess();
  const dirname = cowDeref_U8s(
    positionals.length === 1
      ? { kind: CowKind.Borrowed, value: pathsBasename(template) }
      : convertedSpelling(positionals.room[1], fromPortableRooted),
  );
  let bytes: Bytes;
  try {
    const self = pinned(GenericPath.resolve([filesystem.topLevelDir(), dirname]));
    bytes = dirnameStoreAppendSlice(true, self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromResolverErrorError(e.error));
  }
  const destination = bytes;
  const progress = Progress.default();
  progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
  const verb = exampleTag === ExampleTag.JslikeFile ? "Analyzing " : "Loading ";
  progress.start(bytesOf(verb), 0);
  progress.root().appendToName(template);
  // alacritty is fast
  if (envLoader.map.get(letters("ALACRITTY_LOG")) !== null) progress.refreshRateNs = NS_PER_MS * 8n;
  const progress2 = pinned(
    scopeguardGuard<Pinned<Progress>>(progress, progress3 => {
      progress3.refresh();
    }),
  );
  try {
    let packageJsonContents = MutableString.default();
    let packageJsonFile: Pinned<File> | null = null as Pinned<File> | null;
    try {
      // What the destination already holds is the user's, not the template's.
      let hadGitignore: boolean;
      const result = caught(() => Dir.open(destination), ThrownSysErrorError);
      let hadDotGitignore: boolean;
      let hadNpmignore: boolean;
      let hadGit: boolean;
      if (!(result instanceof ThrownSysErrorError)) {
        const dir = result;
        try {
          const exists = existsAt_Dir(dir, zStrFromSliceWithNul(letters("gitignore\u0000")));
          const dirExistsAt = existsAt_Dir(dir, zStrFromSliceWithNul(letters(".gitignore\u0000")));
          const existsAt2 = existsAt_Dir(dir, zStrFromSliceWithNul(letters(".npmignore\u0000")));
          const result = caught(() => existsAtType(dir.fd, zStrFromSliceWithNul(letters(".git\u0000"))), ThrownSysErrorError);
          hadGitignore = exists;
          hadDotGitignore = dirExistsAt;
          hadNpmignore = existsAt2;
          hadGit = !(result instanceof ThrownSysErrorError);
        } finally {
          dir.drop();
        }
      } else {
        hadGitignore = false;
        hadDotGitignore = false;
        hadNpmignore = false;
        hadGit = false;
      }
      let templateHasDotGitignore: boolean = false;
      if (exampleTag !== ExampleTag.LocalFolder && createOptions.verbose) {
        const p = FromFrom(exampleTag);
        printTo(Destination.Stderr, `Downloading as ${p}\n`);
      }
      switch (exampleTag) {
        case ExampleTag.JslikeFile:
          runOnEntryPoint(ctx, createOptions.overwrite, template, progress2.value!);
          return;
        case ExampleTag.GithubRepository:
        case ExampleTag.Official: {
          let tarballBytes: Pinned<MutableString>;
          if (exampleTag === ExampleTag.Official) {
            let mutableString: Pinned<MutableString> | ThrownRuntimeErrorError;
            try {
              const progress = progress2.value;
              if (progress === null) unreachable();
              mutableString = Example.fetch(ctx, envLoader, template, progress);
            } catch (e) {
              if (!(e instanceof ThrownRuntimeErrorError)) throw e;
              mutableString = e;
            }
            if (!(mutableString instanceof ThrownRuntimeErrorError)) {
              const b = mutableString as Pinned<MutableString>;
              tarballBytes = b;
            } else {
              const err = mutableString.error;
              progress2.value!.end();
              progress2.value!.refresh();
              if (!(err.kind === RuntimeErrorErrorKind.HTTPForbidden || err.kind === RuntimeErrorErrorKind.ExampleNotFound)) {
                printTo(Destination.Stderr, `\n\n`);
                throw new ThrownRuntimeErrorError(err);
              }
              printTintedTo(
                Destination.Stderr,
                c => `\n${c.r}${c.red}error:${c.r} ${c.b}"${asUtf8(template)}"${c.r} was not found. Here are templates you can use:\n\n`,
              );
              flush();
              const examples = pinned(Example.fetchAllLocalAndRemote(ctx, null, envLoader, filesystem));
              Example.print(examples.all(), dirname);
              exit(1);
            }
          } else if (exampleTag === ExampleTag.GithubRepository) {
            let mutableString: Pinned<MutableString> | ThrownRuntimeErrorError;
            try {
              const progress = progress2.value;
              if (progress === null) unreachable();
              mutableString = Example.fetchFromGithub(envLoader, template, progress);
            } catch (e) {
              if (!(e instanceof ThrownRuntimeErrorError)) throw e;
              mutableString = e;
            }
            if (!(mutableString instanceof ThrownRuntimeErrorError)) {
              const b = mutableString as Pinned<MutableString>;
              tarballBytes = b;
            } else {
              const err = mutableString.error;
              progress2.value!.end();
              progress2.value!.refresh();
              const error = err as RuntimeErrorError;
              if (error.kind === RuntimeErrorErrorKind.HTTPForbidden || error.kind === RuntimeErrorErrorKind.HTTPTooManyRequests) {
                const p = (err as RuntimeErrorError).kind === RuntimeErrorErrorKind.HTTPForbidden ? "403" : "429";
                printTintedTo(
                  Destination.Stderr,
                  c =>
                    `\n${c.r}${c.red}error:${c.r} GitHub returned ${p}. This usually means GitHub is rate limiting your requests.\nTo fix this, either:${c.r}  ${c.b}A) pass a ${c.r}${c.cyan}GITHUB_ACCESS_TOKEN${c.r} environment variable to bun${c.r}\n  ${c.b}B)Wait a little and try again${c.r}\n`,
                );
              } else {
                if ((err as RuntimeErrorError).kind === RuntimeErrorErrorKind.GitHubIsDown) {
                  printTintedTo(
                    Destination.Stderr,
                    c =>
                      `\n${c.r}${c.red}error:${c.r} GitHub returned a server error while fetching the tarball for ${c.b}"${asUtf8(template)}"${c.r}. GitHub may be temporarily unavailable; wait a moment and try again.\n`,
                  );
                } else {
                  if ((err as RuntimeErrorError).kind === RuntimeErrorErrorKind.GitHubRepositoryNotFound) {
                    printTintedTo(
                      Destination.Stderr,
                      c =>
                        `\n${c.r}${c.red}error:${c.r} ${c.b}"${asUtf8(template)}"${c.r} was not found on GitHub. Here are templates you can use:\n\n`,
                    );
                    flush();
                    const examples = pinned(Example.fetchAllLocalAndRemote(ctx, null, envLoader, filesystem));
                    Example.print(examples.all(), dirname);
                  } else {
                    printTo(Destination.Stderr, `\n\n`);
                    throw new ThrownRuntimeErrorError(err);
                  }
                }
              }
              crash();
            }
          } else {
            unreachable();
          }
          progress2.value!.root().setName(letters("Decompressing "));
          progress2.value!.root().appendToName(template);
          progress2.value!.root().completedItems = 0;
          progress2.value!.root().estimatedTotalItems = 0;
          progress2.value!.refresh();
          const tarballBufList = pinned(new Buf(0x4000));
          let status: ZlibInflateStatus | ThrownZlibErrorError;
          try {
            status = Inflater.new(Container.ZlibOrGzip).inflateToVec(new Ref<Bytes>(tarballBytes.list.bytes()), tarballBufList, USIZE_MAX);
          } catch (e) {
            if (!(e instanceof ThrownZlibErrorError)) throw e;
            status = e;
          }
          if (!(!(status instanceof ThrownZlibErrorError) && status === ZlibInflateStatus.StreamEnd)) {
            if (status instanceof ThrownZlibErrorError && status.error.kind === ZlibErrorErrorKind.Alloc)
              throw new ThrownRuntimeErrorError(runtimeErrorErrorFromAllocError());
            throw new ThrownRuntimeErrorError(errorFromHttpErrorError({ kind: HttpErrorErrorKind.Zlib }));
          }
          progress2.value!.root().setName(letters("Extracting "));
          progress2.value!.root().appendToName(template);
          progress2.value!.refresh();
          const packageJsonLit = EXEC_Z_4;
          const pluckers: Pinned<Vec<Pinned<Plucker>>> = !createOptions.skipPackageJson
            ? vecOf([viaArchiveError(() => Plucker.init(packageJsonLit, 0x800))])
            : new Vec<Pinned<Plucker>>();
          const archiveContext = pinned(new Context(pluckers.moved(), StringArrayHashMap.default2()));
          // The overwrite list boxes its keys itself: a view of the path is enough.
          try {
            try {
              const room = pinned(new OverwriteListAppender(new Buf()));
              archiverGetOverwritingFileList(tarballBufList.bytes(), destination, archiveContext, room, path => {
                templateHasDotGitignore ||= isText(path, ".gitignore");
                return leavesDestination(destination, path, createOptions.overwrite);
              });
            } catch (e) {
              if (!(e instanceof ThrownArchiveErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromArchiveErrorError(e.error));
            }
            for (const neverConflictPath of NEVER_CONFLICT) {
              if (!viaSysError(() => leavesDestination(destination, neverConflictPath, false)))
                archiveContext.overwriteList.swapRemoveTrue(neverConflictPath);
            }
            if (!createOptions.overwrite && archiveContext.overwriteList.inner.count() > 0) {
              progress2.value!.end();
              progress2.value!.refresh();
              exitWithConflicts(destination, mappedList<Bytes, Bytes>(archiveContext.overwriteList.inner.getKeys(), item => item).all());
            }
            viaArchiveError(() =>
              archiverExtractToDisk(
                tarballBufList.bytes(),
                destination,
                archiveContext,
                true,
                new ExtractOptions(
                  /* depthToSkip */ 1,
                  /* log */ false,
                  /* npm */ false,
                  /* skipSymlinks */ false,
                  /* newDestination */ false,
                ),
              ),
            );
            if (!createOptions.skipPackageJson) {
              const plucker = archiveContext.pluckers.room[0];
              const file = plucker.file;
              plucker.file = null as Pinned<File> | null;
              if (file !== null) {
                let oldLives = true;
                try {
                  progress2.value!.root().setName(letters("Updating package.json"));
                  progress2.value!.refresh();
                  packageJsonContents = plucker.contents.clone2();
                  oldLives = false;
                  if (packageJsonFile !== null) packageJsonFile.drop();
                  packageJsonFile = file as Pinned<File> | null;
                } finally {
                  if (oldLives) file.drop();
                }
              }
            }
          } finally {
            dropArchiverContext(archiveContext);
          }
          break;
        }
        default: {
          progress2.value!.root().setName(letters("Copying files"));
          progress2.value!.refresh();
          const self = pinned(GenericPath.resolve([filesystem.topLevelDir(), template]));
          const absTemplatePath = cliDupe(self.asSlice());
          const result = caught(() => Dir.open(absTemplatePath), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            progress2.value!.end();
            progress2.value!.refresh();
            const all = err.getName();
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not open the template folder ${asUtf8(template)}: ${asUtf8(all)}\n`,
            );
            exit(1);
          }
          const d = result;
          using templateDir2: Pinned<Dir> = d;
          if (destinationIsInsideTemplate(d, absTemplatePath, destination)) {
            progress2.value!.end();
            progress2.value!.refresh();
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error${c.r}: destination ${c.b}${asUtf8(destination)}${c.r} is inside template ${c.b}${asUtf8(absTemplatePath)}${c.r}\n`,
            );
            exit(1);
          }
          const conflicts = pinned(localTemplateConflicts(absTemplatePath, destination, createOptions.overwrite));
          if (conflicts.length !== 0) {
            progress2.value!.end();
            progress2.value!.refresh();
            const all = conflicts.all();
            const vec = pinned(new Vec<Bytes>());
            vec.reserve(all.length);
            for (const item of all) vec.push(item.bytes());
            exitWithConflicts(destination, vec.all());
          }
          const destinationDir = caught(() => fdMakeOpenPath(fdCwd(), destination), ThrownSysErrorError);
          if (destinationDir instanceof ThrownSysErrorError) {
            const err = destinationDir.error;
            progress2.value!.end();
            progress2.value!.refresh();
            const all = err.getName();
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not create the folder ${asUtf8(destination)}: ${asUtf8(all)}\n`,
            );
            exit(1);
          }
          using destinationDir2: Pinned<Dir> = destinationDir;
          using walker_ = walk(d.fd, SKIP_FILES, SKIP_DIRS);
          fileCopierCopy(destinationDir, walker_, progress2.value!);
          templateHasDotGitignore = existsAt_Dir(d, zStrFromSliceWithNul(letters(".gitignore\u0000")));
          if (existsAt_Dir(d, zStrFromSliceWithNul(letters("package.json\u0000")))) {
            const file: Pinned<File> | null = orNull(() => destinationDir.openFile(letters("package.json"), RDWR, 0), ThrownSysErrorError);
            if (packageJsonFile !== null) packageJsonFile.drop();
            packageJsonFile = file;
          }
          const pkg = packageJsonFile;
          if (pkg !== null) {
            const result = caught((): Pinned<Stat> => pkg.stat(), ThrownSysErrorError);
            if (result instanceof ThrownSysErrorError) {
              const err = result.error;
              progress2.value!.end();
              progress2.value!.refresh();
              if (packageJsonFile !== null) packageJsonFile.drop();
              packageJsonFile = null;
              const p = err.getName();
              printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not read package.json: ${asUtf8(p)}\n`);
            } else {
              const stat = result;
              if (kindFromMode(stat.stMode) !== FileKind.File || stat.stSize === 0n) {
                if (packageJsonFile !== null) packageJsonFile.drop();
                packageJsonFile = null;
                progress2.value!.end();
                progress2.value!.refresh();
              } else {
                const size = wrapU64(stat.stSize);
                packageJsonContents = MutableString.init(usizeOf(size));
                // Set len to capacity so the buffer is readable.
                const cap = packageJsonContents.list.room.length;
                packageJsonContents.list.resize(cap, 0);
                let result: usize | ThrownSysErrorError;
                try {
                  result = pkg.preadAll(packageJsonContents.list.bytes(), 0n);
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                if (result instanceof ThrownSysErrorError) {
                  const err = result.error;
                  if (packageJsonFile !== null) packageJsonFile.drop();
                  packageJsonFile = null;
                  progress2.value!.end();
                  progress2.value!.refresh();
                  const p = err.getName();
                  printTintedTo(
                    Destination.Stderr,
                    c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not read package.json: ${asUtf8(p)}\n`,
                  );
                } else {
                  // The printer doesn't truncate, so we must do so manually
                  failureOf(() => ftruncate(pkg.handle, 0n), ThrownSysErrorError);
                }
              }
            }
          }
          break;
        }
      }
      progress2.value!.end();
      progress2.value!.refresh();
      const preinstallTasks = pinned(new Vec<Bytes>());
      const postinstallTasks = pinned(new Vec<Bytes>());
      let hasDependencies: boolean = false;
      const pathEnv = pinned(Buf.of(envLoader.map.get(letters("PATH")) ?? NOTHING));
      const pathEnv2 = pathEnv.bytes();
      const parentDir = viaSysError(() => Dir.open(destination));
      {
        using parentDir2: Pinned<Dir> = parentDir;
        if (!hadGitignore) {
          // The template's `gitignore` does not replace a `.gitignore` that the template also
          // ships. It only replaces the user's existing `.gitignore` with `--force`.
          const replacesTheUsers = createOptions.overwrite && hadDotGitignore && !templateHasDotGitignore;
          let holds = !replacesTheUsers;
          if (holds) {
            const result = caught(() => existsAtType(parentDir.fd, zStrFromSliceWithNul(letters(".gitignore\u0000"))), ThrownSysErrorError);
            holds = !(result instanceof ThrownSysErrorError) && result === ExistsAtType.File;
          }
          if (holds) {
            failureOf(() => unlinkat_Dir(parentDir, zStrFromSliceWithNul(letters("gitignore\u0000"))), ThrownSysErrorError);
          } else {
            const result = failureOf(
              () =>
                renameat_DirDir(
                  parentDir,
                  zStrFromSliceWithNul(letters("gitignore\u0000")),
                  parentDir,
                  zStrFromSliceWithNul(letters(".gitignore\u0000")),
                ),
              ThrownSysErrorError,
            );
            if (result instanceof ThrownSysErrorError) {
              const err = result.error;
              if (err.getErrno() !== SystemErrno.ENOENT) {
                const p = err.getName();
                printTintedTo(
                  Destination.Stderr,
                  c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not rename gitignore to .gitignore: ${asUtf8(p)}\n`,
                );
                exit(1);
              }
            }
          }
        }
        if (!hadNpmignore) failureOf(() => unlinkat_Dir(parentDir, zStrFromSliceWithNul(letters(".npmignore\u0000"))), ThrownSysErrorError);
      }
      let startCommand = letters("bun dev");
      if (createOptions.skipPackageJson) {
        if (packageJsonFile !== null) packageJsonFile.drop();
        packageJsonFile = null;
      }
      if (packageJsonFile !== null) {
        const source = pinned(Source.initPathString(letters("package.json"), packageJsonContents.list.bytes()));
        const log = ctx.logMut();
        const packageJsonUtf8WithOpts = parsePackageJsonUtf8WithOpts(
          new JSONOptions(
            /* allowComments */ false,
            /* allowTrailingCommas */ false,
            /* ignoreLeadingEscapeSequences */ false,
            /* jsonWarnDuplicateKeys */ true,
            /* wasOriginallyMacro */ false,
            /* guessIndentation */ true,
            /* recordValueLocs */ false,
          ),
          source,
          log,
        );
        if (packageJsonUtf8WithOpts instanceof ThrownParsersErrorError) {
          if (log.errors > 0) log.print(errorWriter());
        } else {
          const indentation = packageJsonUtf8WithOpts.indentation;
          let packageJsonExpr = packageJsonUtf8WithOpts.root;
          if (dataEObject(packageJsonExpr.data) !== null) {
            if (log.errors > 0) {
              log.print(errorWriter());
            } else {
              const nameExpr = packageJsonExpr.asProperty(letters("name"));
              if (nameExpr !== null) {
                const s = dataEString(nameExpr.expr.data);
                if (s !== null) {
                  // `destination` is interned in the process-global DirnameStore.
                  const next = pathsBasename(destination);
                  storeRefAsPtr<Pinned<EString>>(s)!.data = next;
                }
              }
              const all: Lasting<Bytes[]> = [letters("devDependencies"), letters("dependencies")];
              for (const key of [letters("devDependencies"), letters("dependencies")] as const) {
                const q = packageJsonExpr.asProperty(key);
                if (q !== null) {
                  const object = dataEObject(q.expr.data);
                  if (object !== null && vecLenU32(storeRefAsPtr<EObject>(object)!.properties) > 0) hasDependencies = true;
                }
              }
              const ref = new Ref<Data>(packageJsonExpr.data);
              const objectMut = dataEObjectMut(ref);
              packageJsonExpr = packageJsonExpr.withData(ref.value);
              objectMut!.isSingleLine = false;
              let i: usize = 0;
              let propertyI: usize = 0;
              const ref2 = new Ref<Data>(packageJsonExpr.data);
              const eObjectMut2 = dataEObjectMut(ref2);
              packageJsonExpr = packageJsonExpr.withData(ref2.value);
              const props = eObjectMut2!.properties;
              while (i < vecLenU32(props)) {
                const keyExpr = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(props)[i].key!;
                const key = keyExpr.asUtf8StringLiteral()!;
                // A copy of the `StoreRef`: mutating through it mutates the same arena E::Object.
                if (isText(key, "scripts")) {
                  const scriptsObj = dataEObject(vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(props)[i].value!.data);
                  if (scriptsObj !== null) {
                    const scriptsProperties = vecSliceMut(storeRefAsPtr<EObject>(scriptsObj)!.properties);
                    let scriptPropertyOutI: usize = 0;
                    // Starting the app with "react-scripts start" or "next dev" won't make sense.
                    const end = scriptsProperties.length;
                    for (let scriptPropertyI = 0; scriptPropertyI < end; scriptPropertyI++) {
                      const scriptValue = scriptsProperties[scriptPropertyI].value;
                      if (scriptValue !== null) {
                        const scriptValue2 = dataEString(scriptValue.data);
                        if (scriptValue2 !== null) {
                          const script = storeRefAsPtr<Pinned<EString>>(scriptValue2)!.data;
                          if (
                            contains(script, letters("react-scripts start")) ||
                            contains(script, letters("next dev")) ||
                            contains(script, letters("react-scripts eject"))
                          ) {
                            if (createOptions.verbose) {
                              const p = script;
                              printTintedTo(
                                Destination.Stderr,
                                c =>
                                  `${c.r}${c.d}[package.json] Pruned unnecessary script: ${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`,
                              );
                            }
                            continue;
                          }
                          if (contains(script, letters("react-scripts build"))) {
                            const next = Expr.init(pinned(EString.init(letters("npx react-scripts build"))), LOC_EMPTY, ownIntoDataStore);
                            scriptsProperties[scriptPropertyI].value = next;
                          }
                        }
                      }
                      swap(scriptsProperties, scriptPropertyOutI, scriptPropertyI);
                      scriptPropertyOutI++;
                    }
                    vecShrinkRetainingCapacity(storeRefAsPtr<EObject>(scriptsObj)!.properties, scriptPropertyOutI);
                  }
                }
                if (!isText(key, "bun-create")) {
                  swap(vecSliceMut(props), propertyI, i);
                  propertyI++;
                  i++;
                  continue;
                }
                const value = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(props)[i].value!;
                const arenaStr = (s: Bytes): Bytes => s;
                const bytess: Lasting<[Bytes, Pinned<Vec<Bytes>>][]> = [
                  [letters("postinstall"), postinstallTasks],
                  [letters("preinstall"), preinstallTasks],
                ];
                for (const [name, tasks] of bytess) {
                  const property = value.asProperty(name);
                  const data = property !== null ? property.expr.data : null;
                  if (data !== null && data.kind === DataKind.EString) {
                    const singleTask = data.value;
                    tasks.push(arenaStr(storeRefAsPtr<Pinned<EString>>(singleTask)!.data));
                  } else if (data !== null && data.kind === DataKind.EArray) {
                    const array = data.value;
                    for (const task of storeRefAsPtr<EArray>(array)!.slice()) {
                      const taskEntry = task.asUtf8StringLiteral();
                      if (taskEntry !== null) tasks.push(arenaStr(taskEntry));
                    }
                  }
                }
                const start = value.asProperty(letters("start"));
                if (start !== null) {
                  const startStr = start.expr.asUtf8StringLiteral();
                  if (startStr !== null && startStr.length !== 0) startCommand = arenaStr(startStr);
                }
                i++;
              }
              vecShrinkRetainingCapacity(props, propertyI);
              // A task that is the name of a package.json script runs that script.
              const scripts = packageJsonExpr.asProperty(letters("scripts"));
              if (scripts !== null) {
                const bytess = preinstallTasks.all();
                const postinstallTasksBytess = postinstallTasks.all();
                for (let i2 = 0; i2 < bytess.length; i2++) {
                  if (scripts.expr.asProperty(bytess[i2]) !== null)
                    bytess[i2] = cliDupe(immutableConcat([letters("bun run "), bytess[i2]]));
                }
                for (let i2 = 0; i2 < postinstallTasksBytess.length; i2++) {
                  if (scripts.expr.asProperty(postinstallTasksBytess[i2]) !== null)
                    postinstallTasksBytess[i2] = cliDupe(immutableConcat([letters("bun run "), postinstallTasksBytess[i2]]));
                }
              }
              const bufferWriter = pinned(BufferWriter.init());
              bufferWriter.appendNewline = true;
              const packageJsonWriter = pinned(Writer.init(bufferWriter));
              const json = printJson(packageJsonWriter, packageJsonExpr, source, new PrintJsonOptions(indentation, null, false));
              if (json instanceof ThrownJsPrinterErrorError) {
                const err = json.error;
                printTintedTo(
                  Destination.Stderr,
                  c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not write package.json: ${formatted(f => errorFmt(err, f))}\n`,
                );
              } else {
                const written = packageJsonWriter.ctx.getWritten();
                let result: true | ThrownSysErrorError;
                try {
                  packageJsonFile.writeAll(written);
                  ftruncate(packageJsonFile.handle, i64(written.length));
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                if (result instanceof ThrownSysErrorError) {
                  const err = result.error;
                  const p0 = err.getName();
                  printTintedTo(
                    Destination.Stderr,
                    c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not write package.json: ${asUtf8(p0)}\n`,
                  );
                }
              }
            }
          }
        }
      }
      if (createOptions.verbose) {
        const p = bitOf(hasDependencies);
        printTo(Destination.Stderr, `Has dependencies? ${p}\n`);
      }
      // Settings that make `bun install` skip scripts in the current directory also apply to the
      // template's tasks and to the install in the new project.
      let ignoreScripts = createOptions.ignoreScripts;
      if (!ignoreScripts) {
        let skipInstall = !createOptions.skipInstall;
        if (skipInstall) {
          const ignoresScripts = configIgnoresScripts(ctx, envLoader, filesystem.topLevelDir());
          let e: ThrownInstallErrorError;
          if (ignoresScripts instanceof ThrownInstallErrorError) {
            e = ignoresScripts;
            throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
          }
          skipInstall = ignoresScripts;
        }
        ignoreScripts = skipInstall;
      }
      // `--no-install` skips the tasks too. No dependencies skips only `bun install`.
      const runTasks = !createOptions.skipInstall && !ignoreScripts && !(preinstallTasks.length === 0 && postinstallTasks.length === 0);
      createOptions.skipInstall = createOptions.skipInstall || !hasDependencies;
      // `git add` reads the destination, so git must exit before the tasks and the install.
      if (!createOptions.skipGit) {
        let skipGit = hadGit;
        if (!skipGit) {
          let holds: boolean;
          try {
            holds = gitHandlerRun(destination, pathEnv2, createOptions.verbose);
          } catch (e) {
            if (!(e instanceof ThrownRuntimeErrorError)) throw e;
            holds = false;
          }
          skipGit = !holds;
        }
        createOptions.skipGit = skipGit;
      }
      const bunExe: Bytes | null = createOptions.skipInstall ? null : viaError(() => selfExePath());
      if (runTasks) {
        // `bun` in a task is this bun, as it is for the install below.
        const path = pinned(runCommandPathForRun(envLoader, NOTHING, null, destination, true));
        envLoader.map.put(letters("PATH"), path.bytes());
        envLoader.map.put(letters("npm_package_name"), pathsBasename(destination));
        for (const task of preinstallTasks.all()) execTask(ctx, task, letters("preinstall"), destination, envLoader);
      }
      if (bunExe !== null) {
        const startTime = nanoTimestamp();
        const installArgs = pinned(vecOf([bunExe, letters("install")]));
        if (ignoreScripts) installArgs.push(letters("--ignore-scripts"));
        const storeFlag = caStoreFlag();
        if (storeFlag !== null) installArgs.push(storeFlag);
        flush();
        printTintedTo(Destination.Stdout, c => `\n${c.r}${c.d}$ ${c.b}${c.cyan}bun${c.r}${c.d}`);
        for (let i = 1; i < installArgs.length; i++) {
          const arg = installArgs.room[i];
          printTo(Destination.Stdout, ` ${asUtf8(arg)}`);
        }
        printTintedTo(Destination.Stdout, c => `${c.r}\n`);
        flush();
        let process2: Pinned<Result> | ThrownSysErrorError | ThrownSpawnErrorError;
        try {
          const list = mappedList<Bytes, Bytes>(installArgs.all(), item => kept(item));
          process2 = processSpawn(
            new Options(
              /* stdin */ { kind: SyncStdioKind.Inherit },
              /* stdout */ { kind: SyncStdioKind.Inherit },
              /* stderr */ { kind: SyncStdioKind.Inherit },
              /* ipc */ null,
              /* cwd */ kept(destination),
              /* detached */ false,
              /* argv */ list.moved(),
              /* envp */ null,
              /* argv0 */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownSpawnErrorError)) throw e;
          process2 = e;
        }
        printErrorln("");
        printStartEnd(startTime, nanoTimestamp());
        printTintedTo(Destination.Stderr, c => ` ${c.r}${c.d}bun install${c.r}\n`);
        flush();
        print("\n");
        flush();
        let result: Pinned<Result>;
        try {
          let pinned2: Pinned<Result> | ThrownSysErrorError;
          try {
            if (process2 instanceof ThrownSpawnErrorError) throw process2;
            pinned2 = process2;
          } catch (e) {
            if (!(e instanceof ThrownSpawnErrorError)) throw e;
            throw new ThrownRuntimeErrorError(errorFromSpawnErrorError(e.error));
          }
          if (pinned2 instanceof ThrownSysErrorError) throw pinned2;
          result = pinned2;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
        }
        const status = result.status;
        if (!statusIsOk(status)) {
          const p = quote(destination);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}bun install${c.r} failed in ${displayed(p)} (${formatted(f => statusFmt(status, f))})\n${c.blue}note${c.r}${c.d}:${c.r} template files were written. run ${c.b}bun install${c.r} there once the error is fixed\n`,
          );
          const signal = statusSignal(status);
          const code =
            signal !== null ? signalCodeToExitCode(signal) : signal === null && status.kind === StatusKind.Exited ? status.value.code : 1;
          exit(code);
        }
      }
      if (runTasks) {
        for (const task of postinstallTasks.all()) execTask(ctx, task, letters("postinstall"), destination, envLoader);
      }
      outputPrintError("\n");
      printStartEnd(ctx.startTime, nanoTimestamp());
      const p = template;
      printTintedTo(Destination.Stderr, c => ` ${c.r}${c.d}bun create ${asUtf8(p)}${c.r}\n`);
      flush();
      printTintedTo(Destination.Stdout, c => `\n${c.d}Come hang out in bun's Discord: https://bun.com/discord${c.r}\n`);
      if (!createOptions.skipInstall) {
        printTintedTo(Destination.Stdout, c => `\n${c.r}${c.d}-----${c.r}\n`);
        flush();
      }
      if (!createOptions.skipGit && !createOptions.skipInstall) {
        printTintedTo(
          Destination.Stdout,
          c => `\n${c.d}A local git repository was created for you and dependencies were installed automatically.${c.r}\n`,
        );
      } else if (!createOptions.skipGit) {
        printTintedTo(Destination.Stdout, c => `\n${c.d}A local git repository was created for you.${c.r}\n`);
      } else if (!createOptions.skipInstall) {
        printTintedTo(Destination.Stdout, c => `\n${c.d}Dependencies were installed automatically.${c.r}\n`);
      }
      if (exampleTag === ExampleTag.GithubRepository) {
        let displayName = template;
        const firstSlash = indexOfCharUsize(template, ch("/"));
        if (firstSlash !== null) {
          const secondSlash = indexOfCharUsize(template.subarray(firstSlash + 1), ch("/"));
          if (secondSlash !== null) displayName = template.subarray(0, firstSlash + 1 + secondSlash);
        }
        const all = pathsBasename(destination);
        const p02 = displayName;
        printTintedTo(
          Destination.Stdout,
          c => `\n${c.b}${c.green}Success!${c.r} ${c.b}${asUtf8(p02)}${c.r} loaded into ${c.b}${asUtf8(all)}${c.r}\n`,
        );
      } else {
        const p02 = pathsBasename(template);
        printTintedTo(Destination.Stdout, c => `\n${c.b}Created ${c.green}${asUtf8(p02)}${c.r} project successfully\n`);
      }
      const self = pinned(GenericPath.relative(filesystem.topLevelDir(), destination));
      const relDestination = self.asSlice();
      if (relDestination.length === 0) {
        const p02 = startCommand;
        printTintedTo(
          Destination.Stdout,
          c =>
            `\n${c.d}#${c.r}${c.b} To get started, run:${c.r}\n\n  ${c.b}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n\n`,
        );
      } else {
        const p = startCommand;
        printTintedTo(
          Destination.Stdout,
          c =>
            `\n${c.d}#${c.r}${c.b} To get started, run:${c.r}\n\n  ${c.b}${c.cyan}cd ${asUtf8(relDestination)}${c.r}\n  ${c.b}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n\n`,
        );
      }
      flush();
      if (createOptions.open) {
        const bin = which(pathEnv2, destination, letters("bun"));
        if (bin !== null) {
          const argv = bin.asSlice();
          openUrl(zStrFromSliceWithNul(letters("http://localhost:3000/\u0000")));
          let result: Pinned<Result> | ThrownSysErrorError;
          try {
            const vec = pinned(new Vec<Bytes>());
            vec.reserve(1);
            for (const item of [argv] as const) vec.push(kept(item));
            result = processSpawn(
              new Options(
                /* stdin */ { kind: SyncStdioKind.Inherit },
                /* stdout */ { kind: SyncStdioKind.Inherit },
                /* stderr */ { kind: SyncStdioKind.Inherit },
                /* ipc */ null,
                /* cwd */ kept(destination),
                /* detached */ false,
                /* argv */ vec.moved(),
                /* envp */ null,
                /* argv0 */ null,
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownSpawnErrorError)) throw e;
            throw new ThrownRuntimeErrorError(errorFromSpawnErrorError(e.error));
          }
        }
      }
      return;
    } finally {
      if (packageJsonFile !== null) packageJsonFile.drop();
    }
  } finally {
    progress2.drop();
  }
}

function hasAnyTailwindClassesInSourceFiles(bundler: BundleV2, reachableFiles: Lasting<Index[]>): boolean {
  const inputFiles = bundler.graph.inputFiles;
  const sources = multiArrayListItemsSource(inputFiles);
  const loaders = multiArrayListItemsLoader(inputFiles);
  // Common Tailwind class patterns to look for
  for (const file of reachableFiles) {
    const loader = loaders[file];
    if (loader === LoaderLoader.Tsx || loader === LoaderLoader.Jsx) {
      const source = sources[file];
      let sourceCode = cowDeref_U8s(source.contents);
      // First check for className=" or className='
      for (;;) {
        const index = indexOf(sourceCode, letters("className="));
        if (index === null) break;
        sourceCode = sourceCode.subarray(index + 10);
        if (sourceCode.length < 1) return false;
        const quote = sourceCode[0];
        if (quote === ch("'") || quote === ch('"')) {
          sourceCode = sourceCode.subarray(1);
          const endQuote = immutableIndexOfChar(sourceCode, quote);
          if (endQuote === null) continue;
          const className = sourceCode.subarray(0, endQuote);
          for (const pattern of COMMON_TAILWIND_PATTERNS) if (indexOf(className, pattern) !== null) return true;
        } else {
          sourceCode = sourceCode.subarray(1);
        }
      }
    }
  }
  return false;
}

function getShadcnComponents(bundler: BundleV2, reachableFiles: Lasting<Index[]>): Pinned<StringSet> {
  const loaders = multiArrayListItemsLoader(bundler.graph.inputFiles);
  const all = multiArrayListItemsImportRecords(bundler.graph.ast);
  const icons = pinned(StringSet.new());
  for (const file of reachableFiles) {
    const loader = loaders[file];
    if (!(loader === LoaderLoader.Tsx || loader === LoaderLoader.Jsx)) continue;
    for (const importRecord of all[file].all()) {
      if (startsWithText(importRecord.path.text, "@/components/ui/")) icons.insert(importRecord.path.text.subarray(16));
    }
  }
  return icons;
}

function findReactComponentExport(bundler: BundleV2, linkerGraph: Pinned<LinkerGraph>): Bytes | null {
  const inputFiles = bundler.graph.inputFiles;
  const loaders = multiArrayListItemsLoader(inputFiles);
  const resolvedExports = multiArrayListItemsResolvedExports(linkerGraph.meta);
  const sources = multiArrayListItemsSource(inputFiles);
  const entryPointIds = bundler.graph.entryPoints.all();
  for (const entryPointId of entryPointIds) {
    const loader = loaders[entryPointId];
    if (loader === LoaderLoader.Jsx || loader === LoaderLoader.Tsx) {
      const source = sources[entryPointId];
      const exports = resolvedExports[entryPointId];
      // 1. Prioritize the default export
      if (exports.contains(letters("default"))) return letters("default");
      const exportNames = exports.inner.getKeys();
      if (exportNames.length === 1) return exportNames[0];
      if (exportNames.length === 0) continue;
      const filename = source.path.getName().nonUniqueNameStringBase();
      if (filename.length === 0) continue;
      // 2. Prioritize the export matching the filename with an uppercase first letter
      // such as export const App = () => { ... }
      if (isAsciiUpper(filename[0]) && isIdentifier(filename) && exports.contains(filename)) return filename;
      if (isAsciiLower(filename[0])) {
        const duped = allocSliceCopy2(filename);
        duped[0] = (duped[0] - 32) & 255;
        if (isIdentifier(duped) && exports.contains(duped)) return duped;
        // Extremely naive pascal case conversion: does not handle unicode.
        let outputIndex: usize = 0;
        let capitalizeNext: boolean = false;
        const end = duped.length;
        for (let inputIndex = 0; inputIndex < end; inputIndex++) {
          const item = duped[inputIndex];
          if (item === 32 || item === 45 || item === 95 || (outputIndex === 0 && !isIdentifierStart(duped[inputIndex]))) {
            capitalizeNext = true;
            // If there are no exports, we can't determine the component name.
            continue;
          }
          duped[outputIndex] = outputIndex === 0 || capitalizeNext ? upper(duped[inputIndex]) : duped[inputIndex];
          capitalizeNext = false;
          outputIndex++;
        }
        // "my-app", "my_app", "My-App" -> "MyApp"
        if (exports.contains(duped.subarray(0, outputIndex))) return duped.subarray(0, outputIndex);
        // "my-app", "My-App" -> "Myapp"
        if (outputIndex > 1) makeAsciiLowercase(duped.subarray(1, outputIndex));
        if (exports.contains(duped.subarray(0, outputIndex))) return duped.subarray(0, outputIndex);
      }
      const nameToTry = MutableString.ensureValidIdentifier(filename);
      if (exports.contains(nameToTry)) return cliDupe(nameToTry);
      // No idea now: one that looks like a react component, else the first one.
      for (const exportName of exportNames) if (exportName.length !== 0 && isAsciiUpper(exportName[0])) return exportName;
      // If there's only one export it can only be this.
      return exportNames[0];
    }
  }
  return null;
}

export class OverwriteListAppender implements Value {
  constructor(readonly buf: Inline<Pinned<Buf>>) {}

  append(this: Pinned<OverwriteListAppender>, path: Bytes): Bytes {
    "use inline";
    this.buf.length = 0;
    this.buf.add(path);
    return this.buf.bytes();
  }
}

/** What a template row does when another file is already at its path. `--force` regenerates every row. */
export const enum ExistingKind {
  Keep,
  /** Replaced only when it holds one of these bodies, each of which `bun create` itself writes. */
  ReplaceOwn,
  Regenerate,
}
export type Existing =
  | { readonly kind: ExistingKind.Keep }
  | { readonly kind: ExistingKind.ReplaceOwn; readonly value: Lasting<Bytes[]> }
  | { readonly kind: ExistingKind.Regenerate };

export const enum Reason {
  Shadcn,
  Bun,
  Css,
  Tsc,
  Build,
  Html,
  Npm,
}

export const REACT_CSS: Bytes = bytesOf(
  '* {\n  box-sizing: border-box;\n}\n\n:root {\n  --font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen;\n  --mono-font-family: "Fira Code", "Hack", Menlo, Monaco, "Lucida Console", "Liberation Mono", "Courier New", monospace;\n}\n\nbody {\n  margin: 0;\n  padding: 0;\n\n  font-family: var(--font-family);\n}\n\n#root {\n  width: 100%;\n  height: 100%;\n}\n\ncode,\npre {\n  font-family: var(--mono-font-family);\n}\n',
);

export const TAILWIND_CSS: Bytes = bytesOf('@import "tailwindcss";\n');

export const SHADCN_CSS: Bytes = bytesOf('@import url("@/styles/globals.css");\n');

export const SHADCN_INDEX_CSS: Bytes = bytesOf('@import "../styles/globals.css";\n');

export const SHARED_BUILD_TS: Bytes = bytesOf(
  'import tailwind from "bun-plugin-tailwind";\nimport { rm } from "node:fs/promises";\nimport path from "node:path";\n\nconst outdir = path.join(import.meta.dir, "dist");\nawait rm(outdir, { recursive: true, force: true });\n\nconst entrypoints = [...new Bun.Glob("*.html").scanSync(import.meta.dir)].map(f => path.join(import.meta.dir, f));\n\nconst result = await Bun.build({\n  entrypoints,\n  outdir,\n  plugins: [tailwind],\n  minify: true,\n  target: "browser",\n  sourcemap: "linked",\n  define: {\n    "process.env.NODE_ENV": JSON.stringify("production"),\n  },\n});\n\nfor (const output of result.outputs) {\n  console.log(` ${path.relative(process.cwd(), output.path)}  ${(output.size / 1024).toFixed(1)} KB`);\n}\n',
);

export const SHARED_CLIENT_TSX: Bytes = bytesOf(
  'import { StrictMode } from "react";\nimport { createRoot } from "react-dom/client";\nimport { REPLACE_ME_WITH_YOUR_REACT_COMPONENT_EXPORT as Component } from "./REPLACE_ME_WITH_YOUR_APP_BASE_NAME";\n// Optionally: import your app\'s CSS\n// import "./styles.css";\n\nconst elem = document.getElementById("root")!;\nconst app = (\n  <StrictMode>\n    <Component />\n  </StrictMode>\n);\n\nif (import.meta.hot) {\n  // With hot module reloading, `import.meta.hot.data` is persisted.\n  const root = (import.meta.hot.data.root ??= createRoot(elem));\n  root.render(app);\n} else {\n  // The hot module reloading API is not available in production.\n  createRoot(elem).render(app);\n}\n',
);

export const SHARED_HTML: Bytes = bytesOf(
  '<!doctype html>\n<html>\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>REPLACE_ME_WITH_YOUR_APP_BASE_NAME | Powered by Bun</title>\n    <link rel="stylesheet" href="./REPLACE_ME_WITH_YOUR_APP_BASE_NAME.css" />\n    <link rel="icon" type="image/x-icon" href="https://bun.com/favicon.ico" />\n  </head>\n  <body>\n    <div id="root"></div>\n    <script src="./REPLACE_ME_WITH_YOUR_APP_BASE_NAME.client.tsx" type="module"></script>\n  </body>\n</html>\n',
);

export const SHARED_PACKAGE_JSON: Bytes = bytesOf(
  '{\n  "name": "react-tailwind-spa",\n  "version": "0.0.1",\n  "private": true,\n  "scripts": {\n    "dev": "bun \'./**/*.html\'",\n    "build": "bun \'REPLACE_ME_WITH_YOUR_APP_FILE_NAME.build.ts\'"\n  }\n}\n',
);

export const SHARED_BUNFIG_TOML: Bytes = bytesOf('[serve.static]\nplugins = ["bun-plugin-tailwind"]');

export function createCommandExtractInfo(): ExtractedInfo {
  viaResolverError(() => ResolverFileSystem.init(null));
  const filesystem = ResolverFileSystem.get();
  const createOptions = CreateOptions.parse();
  const positionals = createOptions.positionals;
  if (positionals.length === 0) {
    tagPrintHelp(Tag.CreateCommand, false);
    crash();
  }
  const envLoader = pinned(DotenvEnvLoaderLoader.init());
  envLoader.loadProcess();
  const positional = positionals.room[0];
  const join = (parts: Lasting<Bytes[]>): Pinned<GenericPath<Pinned<HeapBackend>>> => {
    const path = pinned(GenericPath.fromTopLevelDir());
    path.resolveInPlace(parts);
    path.copyTrailingSepFrom(positional);
    return path;
  };
  let exampleTag: ExampleTag;
  let template: Bytes;
  block: {
    const typed = typedPath(positional);
    let result: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
    try {
      result = join([cowDeref_U8s(typed)]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownNameTooLong)) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: template name too long\n`);
      exit(1);
    }
    const outdirPath = result;
    const result2 = caught(() => existsAtType(fdCwd(), outdirPath.asSlice()), ThrownSysErrorError);
    if (!(result2 instanceof ThrownSysErrorError) && result2 === ExistsAtType.File) {
      const extension = pathsExtension(cowDeref_U8s(typed));
      // Not for .js: a lot of create-* npm packages have .js in the name.
      const tag = exampleTagFromFileExtension(extension);
      if (tag !== null) {
        exampleTag = tag;
        template = cliDupe(outdirPath.asSlice());
        break block;
      }
      if (extension.length !== 0 && !isText(extension, ".js")) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}warn${c.r}${c.d}:${c.r} bun create [local file] only supports .jsx and .tsx files currently\n`,
        );
        flush();
      }
    }
    if (!namesPathInsideDir(positional) || !namesPathInsideDir(cowDeref_U8s(typed))) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: ${c.b}"${asUtf8(positional)}"${c.r} is not a template name. Pass a template name, a ${c.b}user/repo${c.r} on GitHub, or the absolute path of a folder.\n`,
      );
      exit(1);
    }
    if (isAbsolute(cowDeref_U8s(typed))) {
      exampleTag = ExampleTag.LocalFolder;
      template = cliDupe(cowDeref_U8s(typed));
      break block;
    }
    const path = envLoader.map.get(letters("BUN_CREATE_DIR"));
    const createDir = path !== null ? typedPath(path) : null;
    const homeDir = envLoader.map.get(letters("HOME"));
    const templateDirs: [Bytes, Bytes] | null = createDir !== null ? [cowDeref_U8s(createDir), NOTHING] : null;
    const filesystemTemplateDirs = filesystem.topLevelDir();
    const templateDirs2: [Bytes, Bytes] | null = homeDir !== null ? [homeDir, BUN_CREATE_DIR] : null;
    const converted = fromPortableRooted(positional);
    const all: Lasting<Bytes[]> = [cowDeref_U8s(converted), positional];
    for (const name of all) {
      const bytess: Lasting<([Bytes, Bytes] | null)[]> = [templateDirs, [filesystemTemplateDirs, BUN_CREATE_DIR], templateDirs2];
      for (const item of bytess) {
        if (item === null) continue;
        const [dir, subdir] = item;
        const outdirPath = join([dir, subdir, name]);
        const result = caught(() => directoryExistsAt(fdCwd(), outdirPath.asSlice()), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError) && result) {
          exampleTag = ExampleTag.LocalFolder;
          template = cliDupe(outdirPath.asSlice());
          break block;
        }
      }
    }
    // "https://github.com/foo/bar", "github.com/foo/bar" or "foo/bar"
    const remainder = stripPrefix(positional, "https://github.com/") ?? stripPrefix(positional, "github.com/") ?? positional;
    const i = indexOfCharUsize(remainder, ch("/"));
    if (i !== null && i > 0 && i + 1 !== remainder.length) {
      const x = indexOfCharUsize(remainder.subarray(i + 1), ch("/"));
      const end = x !== null ? i + 1 + x : remainder.length;
      exampleTag = ExampleTag.GithubRepository;
      template = trim(remainder.subarray(0, end), letters("# \r\t"));
      break block;
    }
    exampleTag = ExampleTag.Official;
    template = positional;
    break block;
  }
  return new ExtractedInfo(exampleTag, template);
}

function typedPath(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return typedSpelling(coreTopLevelDir(), path, fromPortableRooted);
}

class ExtractedInfo implements Value {
  constructor(
    readonly exampleTag: ExampleTag,
    readonly template: Bytes,
  ) {}
}

function fileCopierCopy(destinationDir_: Pinned<Dir>, walker: Pinned<Walker>, progress: Pinned<Progress>): void {
  for (;;) {
    const via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2: WalkerEntry | null = viaSysError(() => walker.next());
    if (via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2 === null) break;
    const entry = via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2;
    if (entry.kind !== FileKind.File) continue;
    const openOutfile = (): Fd => openat(destinationDir_.fd, entry.path, WRONLY | CREAT | TRUNC, 438);
    let result: Fd | ThrownSysErrorError;
    try {
      try {
        result = openOutfile();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const entryDirname = pathsDirname(entry.path);
        if (entryDirname !== null) failureOf(() => destinationDir_.makePath(entryDirname), ThrownSysErrorError);
        result = openOutfile();
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      exitCopyFailed(err, entry.path, progress);
    }
    const fd = result;
    const outfile: Pinned<CloseOnDrop> = CloseOnDrop.new(fd);
    using outfile2: Pinned<CloseOnDrop> = outfile;
    const guard = pinned(
      scopeguardGuard<true>(true, given => {
        progress.completeOne(NodeId.Root);
      }),
    );
    try {
      const infile2: Pinned<CloseOnDrop> = viaSysError(() => CloseOnDrop.new(openat(entry.dir, entry.basename, RDONLY, 0)));
      using infile: Pinned<CloseOnDrop> = infile2;
      // What was executable stays executable.
      let stat2: Pinned<Stat> | ThrownSysErrorError;
      try {
        stat2 = borrow(infile2.value).stat();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        stat2 = e;
      }
      if (!(stat2 instanceof ThrownSysErrorError)) {
        const stat = pinned(stat2.copy());
        failureOf(() => fchmod(borrow(outfile.value).handle, stat.stMode), ThrownSysErrorError);
      }
      const result = failureOf(() => copyFile(borrow(infile2.value).handle, borrow(outfile.value).handle), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        exitCopyFailed(err, entry.path, progress);
      }
    } finally {
      guard.drop_5();
    }
  }
}

function exitCopyFailed(err: Pinned<SysErrorError>, path: Bytes, progress: Pinned<Progress>): never {
  "use cold";
  progress.end();
  progress.refresh();
  errSys(err, "failed to copy file {}", [displayed(fmtOsPath(path, PathFormatOptions.default()))]);
  crash();
}

class Analyzer implements Value {
  constructor(
    public overwrite: boolean,
    readonly entryPoint: Bytes,
    readonly progress: Pinned<Progress>,
  ) {}

  onAnalyze(this: Pinned<Analyzer>, result: Pinned<DependenciesScannerResult>): void {
    this.progress.end();
    via_bundlerErrorErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => generate(this.overwrite, this.entryPoint, result));
  }
}

function runOnEntryPoint(ctx: ContextData, overwrite: boolean, entryPoint: Bytes, progress: Pinned<Progress>): void {
  const analyzer: Gc<Ref<Pinned<Analyzer>>> = new Ref<Pinned<Analyzer>>(new Analyzer(overwrite, entryPoint, progress));
  const list = pinned(vecOf<Bytes>([kept(entryPoint)]));
  const fetcher = pinned(new DependenciesScanner(new CreateCommandAnalyzerAsOnDependenciesAnalyze(analyzer.value), list.all()));
  buildCommandExec(ctx, fetcher);
}

class Example implements Value {
  constructor(
    readonly name: Bytes,
    readonly description: Bytes,
  ) {}

  static print(examples: Lasting<Example[]>, defaultAppName: Bytes | null): void {
    for (const example of examples) {
      const generated = `./${asUtf8(example.name.subarray(0, Math.min(example.name.length, 492)))}-app`;
      const appName = defaultAppName ?? bytesOf(generated);
      if (example.description.length !== 0) {
        const p = example.description;
        const p2 = example.name;
        const p3 = appName;
        printTintedTo(
          Destination.Stdout,
          c =>
            `  ${c.r}# ${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n  ${c.b}bun create ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r}${c.b} ${formatted(f => escapeControlCharsFmt_BStr(p3, f))}${c.r}\n${c.d}  \n\n`,
        );
      } else {
        const p = example.name;
        const p2 = appName;
        printTintedTo(
          Destination.Stdout,
          c =>
            `  ${c.r}${c.b}bun create ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}${c.b} ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r}\n\n`,
        );
      }
    }
  }

  static fetchAllLocalAndRemote(
    ctx: ContextData,
    progress: Pinned<Progress> | null,
    envLoader: Pinned<DotenvEnvLoaderLoader>,
    filesystem: Pinned<ResolverFileSystem>,
  ): Vec<Example> {
    const examples = pinned(Example.fetchAll(ctx, envLoader, progress));
    if (progress !== null) progress.end();
    const path = envLoader.map.get(letters("BUN_CREATE_DIR"));
    const createDir = path !== null ? typedPath(path) : null;
    const homeDir = envLoader.map.get(HOME.key);
    const f = (parts: Pinned<Vec<Bytes>> | null): Pinned<Dir> | null => {
      const path = pinned(GenericPath.fromTopLevelDir());
      if (parts === null) return null;
      path.resolveInPlace(parts.all());
      return orNull(() => Dir.open(path.asSlice()), ThrownSysErrorError);
    };
    const dir = f(createDir !== null ? pinned(vecOf([cowDeref_U8s(createDir)])) : null);
    const f2 = (parts: Pinned<Vec<Bytes>> | null): Pinned<Dir> | null => {
      const path = pinned(GenericPath.fromTopLevelDir());
      if (parts === null) return null;
      path.resolveInPlace(parts.all());
      return orNull(() => Dir.open(path.asSlice()), ThrownSysErrorError);
    };
    const f22 = f2(pinned(vecOf([filesystem.topLevelDir(), BUN_CREATE_DIR])));
    const f3 = (parts: Pinned<Vec<Bytes>> | null): Pinned<Dir> | null => {
      const path = pinned(GenericPath.fromTopLevelDir());
      if (parts === null) return null;
      path.resolveInPlace(parts.all());
      return orNull(() => Dir.open(path.asSlice()), ThrownSysErrorError);
    };
    const folders: [Pinned<Dir> | null, Pinned<Dir> | null, Pinned<Dir> | null] = [
      dir,
      f22,
      f3(homeDir !== null ? pinned(vecOf([homeDir, BUN_CREATE_DIR])) : null),
    ];
    try {
      const all: Lasting<(Pinned<Dir> | null)[]> = [folders[0], folders[1], folders[2]];
      for (const folder of all) {
        if (folder === null) continue;
        const iter = iterate(folder.fd);
        for (;;) {
          const iteratorResult = caught(() => iter.next(), ThrownSysErrorError);
          if (!(!(iteratorResult instanceof ThrownSysErrorError) && iteratorResult !== null)) break;
          if (iteratorResult.kind !== FileKind.Directory) continue;
          const bytes = iteratorResult.name;
          if (SKIP_DIRS.some(other => isSame(other, bytes))) continue;
          const entryName = iteratorResult.name;
          const path = pinned(GenericPath.fromParts([entryName, letters("package.json")]));
          let holds: boolean;
          try {
            holds = faccessat(folder, path.asSlice());
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            holds = false;
          }
          if (holds) {
            examples.push(
              new Example(
                viaResolverError(() => filenameStoreAppendSlice(true, entryName)),
                NOTHING,
              ),
            );
          }
        }
      }
      return examples.moved();
    } finally {
      const x = folders[0];
      if (x !== null) x.drop();
      const foldersX = folders[1];
      if (foldersX !== null) foldersX.drop();
      const x2 = folders[2];
      if (x2 !== null) x2.drop();
    }
  }

  static fetchFromGithub(envLoader: Pinned<DotenvEnvLoaderLoader>, name: Bytes, refresher: Pinned<Progress>): Pinned<MutableString> {
    const ownerI = indexOfCharUsize(name, ch("/"))!;
    const owner = name.subarray(0, ownerI);
    let repository = name.subarray(ownerI + 1);
    const i = indexOfCharUsize(repository, ch("/"));
    if (i !== null) repository = repository.subarray(0, i);
    const name2 = `<d>[github] <b>GET<r> <blue>${asUtf8(owner)}/${asUtf8(repository)}<r>`;
    refresher
      .root()
      .setName(
        (enableAnsiColorsStdout()
          ? pinned(argumentsIntoPrettyBufPrettyFmtInput(name2, true))
          : pinned(argumentsIntoPrettyBufPrettyFmtInput(name2, false))
        ).bytes(),
      );
    refresher.refresh();
    let githubApiDomain = letters("api.github.com");
    const apiDomain = envLoader.map.get(letters("GITHUB_API_DOMAIN"));
    if (apiDomain !== null && apiDomain.length !== 0) githubApiDomain = apiDomain;
    const urlBuf = zeros(1024);
    let cursor = urlBuf;
    const cap = cursor.length;
    const bytes = bytesOf(`https://${asUtf8(githubApiDomain)}/repos/${asUtf8(owner)}/${asUtf8(repository)}/tarball`);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    if (fits !== bytes.length) throw new ThrownRuntimeErrorError(errorFromTrue(true));
    const written = cap - cursor.length;
    const apiUrl = pinned(URL.parse(urlBuf.subarray(0, written)));
    const headerEntries = pinned(new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0));
    let headersBuf = NOTHING;
    const accessToken = envLoader.map.get(letters("GITHUB_TOKEN")) ?? envLoader.map.get(letters("GITHUB_ACCESS_TOKEN"));
    if (accessToken !== null && accessToken.length !== 0) {
      const buf = pinned(new Buf());
      buf.addText("AuthorizationBearer ");
      addAsUtf8(buf, accessToken);
      headersBuf = cliDupe(buf.bytes());
      const length = headersBuf.length - 13;
      const row = new HeaderEntry(new StringPointer(0, 13), new StringPointer(13, length));
      headerEntries.name.push(row.name);
      headerEntries.value.push(row.value);
      headerEntries.len++;
    }
    const httpProxy = envLoader.getHttpProxyFor(apiUrl);
    const mutable = MutableString.default();
    const asyncHttp = AsyncHTTP.initSync(
      Method.GET,
      apiUrl,
      headerEntries,
      headersBuf,
      NOTHING,
      httpProxy,
      ProxySettings.fromEnv(envLoader),
      FetchRedirect.Follow,
    );
    let asyncHttpLives = true;
    try {
      asyncHttp.client.progress = refresher;
      asyncHttp.client.flags.rejectUnauthorized = envLoader.getTlsRejectUnauthorized();
      let response: HTTPResponseMetadata;
      try {
        asyncHttpLives = false;
        response = AsyncHTTP.sendSync(asyncHttp, mutable);
      } catch (e) {
        if (!(e instanceof ThrownHttpErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromHttpErrorError(e.error));
      }
      matched: {
        switch (response.response.statusCode) {
          case 404:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.GitHubRepositoryNotFound });
          case 403:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPForbidden });
          case 429:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPTooManyRequests });
        }
        if (response.response.statusCode >= 499 && response.response.statusCode <= 599) {
          throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.GitHubIsDown });
        }
        switch (response.response.statusCode) {
          case 200:
            break matched;
        }
        throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPError });
      }
      const contentType = response.header(letters("content-type")) ?? NOTHING;
      if (!isText(contentType, "application/x-gzip")) {
        refresher.end();
        refresher.refresh();
        if (contentType.length !== 0) {
          const p = contentType;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: Unexpected content type from GitHub: ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`,
          );
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, `\u001b[0m\u001b[31merror\u001b[0m: Invalid response from GitHub (missing content type)\n`);
        } else {
          printTo(Destination.Stderr, `error: Invalid response from GitHub (missing content type)\n`);
        }
        crash();
      }
      if (mutable.list.length === 0) {
        refresher.end();
        refresher.refresh();
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Invalid response from GitHub (missing body)\n`);
        crash();
      }
      return mutable;
    } finally {
      if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
    }
  }

  static fetch(
    ctx: ContextData,
    envLoader: Pinned<DotenvEnvLoaderLoader>,
    name: Bytes,
    refresher: Pinned<Progress>,
  ): Pinned<MutableString> {
    refresher.root().setName(letters("Fetching package.json"));
    refresher.refresh();
    const urlBuf = zeros(1024);
    const mutable = MutableString.default();
    let cursor = urlBuf;
    const cap = cursor.length;
    const bytes = bytesOf(`https://registry.npmjs.org/@bun-examples/${asUtf8(name)}/latest`);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    if (fits !== bytes.length) throw new ThrownRuntimeErrorError(errorFromTrue(true));
    const written = cap - cursor.length;
    const apiUrl = pinned(URL.parse(urlBuf.subarray(0, written)));
    const httpProxyFor = envLoader.getHttpProxyFor(apiUrl);
    let httpProxy: Pinned<URL> | null = httpProxyFor !== null ? URL.parseSingleReader(cliDupe(httpProxyFor.href)) : null;
    const asyncHttp = AsyncHTTP.initSync(
      Method.GET,
      apiUrl,
      new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
      NOTHING,
      NOTHING,
      httpProxy,
      ProxySettings.fromEnv(envLoader),
      FetchRedirect.Follow,
    );
    let asyncHttpLives = true;
    try {
      asyncHttp.client.progress = refresher;
      asyncHttp.client.flags.rejectUnauthorized = envLoader.getTlsRejectUnauthorized();
      let x: HTTPResponseMetadata;
      try {
        asyncHttpLives = false;
        x = AsyncHTTP.sendSync(asyncHttp, mutable);
      } catch (e) {
        if (!(e instanceof ThrownHttpErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromHttpErrorError(e.error));
      }
      let response = x;
      matched: {
        switch (response.response.statusCode) {
          case 404:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.ExampleNotFound });
          case 403:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPForbidden });
          case 429:
            throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPTooManyRequests });
        }
        if (response.response.statusCode >= 499 && response.response.statusCode <= 599) {
          throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.NPMIsDown });
        }
        switch (response.response.statusCode) {
          case 200:
            break matched;
        }
        throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.HTTPError });
      }
      refresher.root().setName(letters("Parsing package.json"));
      refresher.refresh();
      const source = pinned(Source.initPathString(letters("package.json"), mutable.list.bytes()));
      const log = ctx.logMut();
      const expr = parseUtf8(source, log);
      if (expr instanceof ThrownParsersErrorError) {
        const err = expr.error;
        refresher.end();
        refresher.refresh();
        if (log.errors > 0) {
          log.print(errorWriter());
        } else {
          const p = parsersErrorErrorName(err);
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not parse the package manifest: ${p}\n`);
        }
        exit(1);
      }
      if (log.errors > 0) {
        refresher.end();
        refresher.refresh();
        log.print(errorWriter());
        exit(1);
      }
      let tarballUrl: Bytes;
      done: {
        const q = expr.asProperty(letters("dist"));
        if (q !== null) {
          const p = q.expr.asProperty(letters("tarball"));
          if (p !== null) {
            const s = p.expr.asUtf8StringLiteral();
            if (s !== null && (immutableStartsWith(s, letters("https://")) || immutableStartsWith(s, letters("http://")))) {
              tarballUrl = cliDupe(s);
              break done;
            }
          }
        }
        refresher.end();
        refresher.refresh();
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} the package manifest has no tarball URL. This is a bug in Bun\n`,
        );
        exit(1);
      }
      refresher.root().setName(letters("Downloading tarball"));
      refresher.refresh();
      // The tarball url was copied out of it.
      mutable.reset();
      const parsedTarballUrl = pinned(URL.parse(tarballUrl));
      const httpProxyFor = envLoader.getHttpProxyFor(parsedTarballUrl);
      httpProxy = httpProxyFor !== null ? URL.parseSingleReader(cliDupe(httpProxyFor.href)) : null;
      refresher.maybeRefresh();
      const asyncHttp2 = AsyncHTTP.initSync(
        Method.GET,
        parsedTarballUrl,
        new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
        NOTHING,
        NOTHING,
        httpProxy,
        ProxySettings.fromEnv(envLoader),
        FetchRedirect.Follow,
      );
      let asyncHttp2Lives = true;
      try {
        asyncHttp2.client.progress = refresher;
        asyncHttp2.client.flags.rejectUnauthorized = envLoader.getTlsRejectUnauthorized();
        try {
          asyncHttp2Lives = false;
          response = AsyncHTTP.sendSync(asyncHttp2, mutable);
        } catch (e) {
          if (!(e instanceof ThrownHttpErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromHttpErrorError(e.error));
        }
        refresher.maybeRefresh();
        if (response.response.statusCode !== 200) {
          refresher.end();
          refresher.refresh();
          const p = response.response.statusCode;
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not download the template: ${p}\n`);
          exit(1);
        }
        refresher.refresh();
        return mutable;
      } finally {
        if (asyncHttp2Lives) dropAsyncHTTP(asyncHttp2);
      }
    } finally {
      if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
    }
  }

  static fetchAll(ctx: ContextData, envLoader: Pinned<DotenvEnvLoaderLoader>, progress: Pinned<Progress> | null): Vec<Example> {
    const url = pinned(URL.parse(EXAMPLE_EXAMPLES_URL));
    const httpProxy = envLoader.getHttpProxyFor(url);
    // Never freed because the returned `Example` names borrow from the body.
    const mutable = alloc(MutableString.default());
    const asyncHttp = AsyncHTTP.initSync(
      Method.GET,
      url,
      new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
      NOTHING,
      NOTHING,
      httpProxy,
      ProxySettings.fromEnv(envLoader),
      FetchRedirect.Follow,
    );
    let asyncHttpLives = true;
    try {
      asyncHttp.client.flags.rejectUnauthorized = envLoader.getTlsRejectUnauthorized();
      if (enableAnsiColorsStdout()) asyncHttp.client.progress = progress;
      let r: HTTPResponseMetadata | ThrownHttpErrorError;
      try {
        asyncHttpLives = false;
        r = AsyncHTTP.sendSync(asyncHttp, mutable);
      } catch (e) {
        if (!(e instanceof ThrownHttpErrorError)) throw e;
        r = e;
      }
      if (r instanceof ThrownHttpErrorError) {
        const err = r.error;
        if (httpErrorErrorName(err) === "EAGAIN") {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} the request for the list of templates timed out\n`,
          );
        } else {
          const p = httpErrorErrorName(err);
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not fetch the list of templates: ${p}\n`);
        }
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Try again\n`);
        exit(1);
      }
      if (r.response.statusCode !== 200) {
        const p = mutable.list.bytes();
        const responseP = r.response.statusCode;
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not fetch the list of templates: the server answered with status ${responseP}: ${formatted(f => escapeControlCharsMultilineFmt(p, f))}\n`,
        );
        exit(1);
      }
      const source = pinned(Source.initPathString(letters("examples.json"), mutable.list.bytes()));
      // Process-lifetime: the examples borrow from it.
      const log = ctx.logMut();
      const examplesObject = parseUtf8(source, log);
      if (examplesObject instanceof ThrownParsersErrorError) {
        const err = examplesObject.error;
        if (log.errors > 0) {
          log.print(errorWriter());
        } else {
          const p = parsersErrorErrorName(err);
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not parse the list of templates: ${p}\n`);
        }
        exit(1);
      }
      if (log.errors > 0) {
        log.print(errorWriter());
        exit(1);
      }
      const q = examplesObject.asProperty(letters("examples"));
      if (q !== null) {
        const object = dataEObject(q.expr.data);
        if (object !== null) {
          const toExample = (property: Pinned<Property>): Example => {
            const name = storeRefAsPtr<Pinned<EString>>(dataEString(property.key!.data)!)!.data;
            const index = indexOfCharUsize(name, ch("/"));
            const bytes = index !== null ? name.subarray(index + 1) : name;
            const expr = property.value;
            const query = expr !== null ? expr.asProperty(letters("description")) : null;
            const x = query !== null ? dataEString(query.expr.data) : null;
            return new Example(bytes, x !== null ? storeRefAsPtr<Pinned<EString>>(x)!.data : NOTHING);
          };
          const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties);
          const vec = pinned(new Vec<Example>());
          vec.reserve(all.length);
          for (const item of all) vec.push(toExample(item));
          return vec.moved();
        }
      }
      const p = dataTagName(examplesObject.data);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} the list of templates is malformed: expected an object but received ${p}\n`,
      );
      exit(1);
    } finally {
      if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
    }
    unreachable();
  }
}

function FromFrom(exampleTag: ExampleTag): string {
  "use inline";
  switch (exampleTag) {
    case ExampleTag.GithubRepository:
      return "GithubRepository";
    case ExampleTag.Official:
      return "Official";
    case ExampleTag.LocalFolder:
      return "LocalFolder";
    default:
      return "JslikeFile";
  }
}

export const enum ExampleTag {
  GithubRepository,
  Official,
  LocalFolder,
  JslikeFile,
}

function exampleTagFromFileExtension(extension: Bytes): ExampleTag | null {
  "use inline";
  return isText(extension, ".tsx") || isText(extension, ".jsx") ? ExampleTag.JslikeFile : null;
}

const EXAMPLE_EXAMPLES_URL: Bytes = bytesOf("https://registry.npmjs.org/bun-examples-all/latest");

function createListExamplesCommandExec(ctx: ContextData): void {
  "use tool";
  viaResolverError(() => ResolverFileSystem.init(null));
  const filesystem = ResolverFileSystem.get();
  const envLoader = pinned(DotenvEnvLoaderLoader.init());
  envLoader.loadProcess();
  const progress = Progress.default();
  progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
  progress.start(letters("Fetching manifest"), 0);
  progress.refresh();
  const examples = pinned(Example.fetchAllLocalAndRemote(ctx, progress, envLoader, filesystem));
  printTo(Destination.Stdout, `Welcome to bun! Create a new project by pasting any of the following:\n`);
  flush();
  Example.print(examples.all(), null);
  printTintedTo(
    Destination.Stdout,
    c => `${c.r}${c.d}#${c.r} You can also paste a GitHub repository:\n\n  ${c.b}bun create ${c.cyan}ahfarmer/calculator calc${c.r}\n`,
  );
  const homedir = envLoader.map.get(HOME.key);
  const p = homedir ?? letters("$HOME");
  printTintedTo(
    Destination.Stdout,
    c =>
      `${c.d}This command is completely optional. To add a new local template, create a folder in ${asUtf8(p)}/.bun-create/. To publish a new template, git clone https://github.com/oven-sh/bun, add a new folder to the "examples" folder, and submit a PR.${c.r}\n`,
  );
  flush();
}

function gitHandlerRun(destination: Bytes, path: Bytes, verbose: boolean): boolean {
  const gitStart = nanoTimestamp();
  // The git CLI: libgit2 took three times as long for this.
  const git = which(path, destination, letters("git"));
  if (git !== null) {
    const git2 = git.asSlice();
    if (verbose) {
      printTo(Destination.Stderr, `git backend: ${asUtf8(git2)}\n`);
    }
    const env = EnvLoaderMap.forGitChild().toEnvp();
    const spawn = (args: Lasting<Bytes[]>, output: SyncStdio): Pinned<Result> => {
      try {
        let result: Pinned<Result> | ThrownSysErrorError;
        try {
          const vec = pinned(new Vec<Bytes>());
          for (const item of [git2] as const) vec.push(kept(item));
          for (const arg of args) vec.push(kept(arg));
          result = processSpawn(
            new Options(
              /* stdin */ { kind: SyncStdioKind.Inherit },
              /* stdout */ output,
              /* stderr */ output,
              /* ipc */ null,
              /* cwd */ kept(destination),
              /* detached */ false,
              /* argv */ vec.moved(),
              env.asList(),
              /* argv0 */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownSpawnErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromSpawnErrorError(e.error));
        }
        if (result instanceof ThrownSysErrorError) throw result;
        return result;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
      }
    };
    if (!spawn(RUN_INIT_ETC, { kind: SyncStdioKind.Inherit }).isOk()) return false;
    // `--ignore-errors` still exits non-zero after it skipped a file.
    spawn([letters("add"), destination, letters("--ignore-errors")], { kind: SyncStdioKind.Inherit });
    const commit = spawn(RUN_COMMIT_ETC, { kind: SyncStdioKind.Buffer });
    if (!commit.isOk()) {
      if (spawn(RUN_VAR_ETC, { kind: SyncStdioKind.Ignore }).isOk()) {
        const p = commit.stdout.bytes();
        const p2 = commit.stderr.bytes();
        printTo(
          Destination.Stderr,
          `${formatted(f => escapeControlCharsMultilineFmt(p, f))}${formatted(f => escapeControlCharsMultilineFmt(p2, f))}`,
        );
      } else if (enableColorFor(Destination.Stderr)) {
        printTo(
          Destination.Stderr,
          `\u001b[0m\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m git has no \u001b[1muser.name\u001b[0m and \u001b[1muser.email\u001b[0m, files staged but not committed\n`,
        );
      } else {
        printTo(Destination.Stderr, `note: git has no user.name and user.email, files staged but not committed\n`);
      }
    }
    printTo(Destination.Stderr, "\n");
    printStartEnd(gitStart, nanoTimestamp());
    printTintedTo(Destination.Stderr, c => ` ${c.d}git${c.r}\n`);
    return true;
  }
  return false;
}
