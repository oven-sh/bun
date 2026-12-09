"use on demand";
import { Buf, concat, stripPrefix, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, i64, letters, subarray, u64, wrapI64, wrapU64 } from "dough";
import { type ObjectJSON, jsonValueAsStr } from "../../ast/e.ts";
import { DataKind, type Expr } from "../../ast/expr.ts";
import { Source } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN } from "../../bun-core/env-var.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal, parseSeconds, quote } from "../../bun-core/fmt.ts";
import { caStoreFlag, isCaStoreFlag, setCaStoreFromFlags } from "../../bun-core/global.ts";
import { replaceChar } from "../../bun-core/index.ts";
import { Destination, enableColorFor, errGeneric, errSys, printTintedTo, printTo } from "../../bun-core/output.ts";
import {
  contains,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  isNonEmptyField,
  rsplitOnce,
  split,
} from "../../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  argv as bunCoreUtilArgv,
  bunOptionsArgc,
  fdCwd,
  timestamp,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxDefault,
  zBoxFromBytes,
  zBoxFromBytes_VecU8,
  zBoxFromVec,
  zStrFromSliceWithNul,
  zStrToZbox,
} from "../../bun-core/util.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { EXEC_TABLE } from "../../common/tables.ts";
import { suppressReporting } from "../../crash-handler/index.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { DependencyVersionTag, DependencyVersionValueKind, FromFrom } from "../../install-types/resolver-hooks.ts";
import { binTargetInPackage } from "../../install/bin.ts";
import { unscopedPackageName } from "../../install/dependency.ts";
import { Subcommand, projectDirectory, userCacheDirectory } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { type CacheDir, fetchCacheDirectoryPath } from "../../install/package-manager/package-manager-directories.ts";
import { BUNX_REGISTRY_UNREACHABLE, BUNX_UNFINISHED_PACKAGE_JSON } from "../../install/package-manager/run-tasks.ts";
import { UpdateRequest } from "../../install/package-manager/update-request.ts";
import { List } from "../../install/postinstall-optimizer.ts";
import { type Cow, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit, raiseIgnoringPanicHandlerRaw } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { getuid } from "../../model/sys/c.ts";
import { utimens } from "../../model/sys/posix-impl.ts";
import { Tag } from "../../options-types/command-tag.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { type ParsedJson, parsedJsonParsePackageJson } from "../../parsers/json.ts";
import { DELIMITER, ancestors, basename, bunPathsStripPrefix, dirnameOrRoot, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable } from "../../paths/portable.ts";
import type { BackRef } from "../../ptr/index.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";
import { FileSystem, RealFS } from "../../resolver/index.ts";
import { printRevisionAndExit, printVersionAndExit, tagPrintHelp } from "./index.ts";
import { ConfigureEnvOptions, runCommandConfigureEnvForRun, runCommandConfigurePathForRun, runCommandRunBinary } from "./run-command.ts";
import { ErrorKind, type RuntimeErrorError, ThrownRuntimeErrorError, errorFromParsersErrorError, viaError, viaSysError } from "../error.ts";
import { stringIsEmpty, stringSlice } from "../../semver/index.ts";
import { ThrownSpawnErrorError, errorName } from "../../spawn/error.ts";
import { Options as ProcessOptions, type Result, StatusKind, SyncStdioKind, spawn } from "../../spawn/process.ts";
import { Dir, fdMakeOpenPath, fdMakePath } from "../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  DIRECTORY,
  FileLockMode,
  NOFOLLOW,
  O_CLOEXEC,
  RDONLY,
  RDWR,
  TimeLike,
  chdir,
  exists,
  existsZ,
  flock,
  iterate,
  iterateDir,
  lstat,
  mkdirat,
  openat,
  realpath,
  stat as sysStat,
  typedSpelling,
  unlinkat,
} from "../../sys/index.ts";
import { statAtime, statMtime } from "../../sys/posix-stat.ts";
import { which } from "../../which/index.ts";
import { hash } from "../../wyhash/index.ts";

const IS_IN_PLATFORM_PACKAGE_TABLE: Lasting<Bytes[]> = [letters("dependencies"), letters("optionalDependencies")];

/** One entry of the `bin` field in a package.json. */
class PackageBin implements Value {
  constructor(
    readonly name: Bytes,
    /** The path of the bin's file, relative to the package's directory. */
    readonly file: Bytes,
  ) {}
}

/** What the project has of the package that a request without a version names. */
const enum InProjectKind {
  Absent,
  Run,
  NotExecutable,
  /** `realpath` of the bin's file failed. */
  Unresolved,
}
type InProject =
  | { readonly kind: InProjectKind.Absent }
  | { readonly kind: InProjectKind.Run; readonly value: Bytes }
  | { readonly kind: InProjectKind.NotExecutable; readonly value: Bytes }
  | {
      readonly kind: InProjectKind.Unresolved;
      readonly file: Bytes;
      readonly err: Pinned<SysErrorError>;
      readonly isInNodeModules: boolean;
    };

/** `flock` on `<bunx cache dir>.lock`, next to the tree. CLOEXEC: exec'ing the target releases it. */
class InstallLock implements Value {
  constructor(readonly _file: Pinned<File>) {}

  dropSelf(): void {
    this._file.drop();
  }

  /** Blocks while another `bunx` holds the lock. Returns `null` if the lock cannot be taken. */
  static acquire(bunxCacheDir: Bytes): InstallLock | null {
    const path = zBoxFromBytes_VecU8(concat(bunxCacheDir, letters(".lock")));
    const flags = CREAT | RDWR | O_CLOEXEC | NOFOLLOW;
    const result: Fd | null = orNull(() => openat(fdCwd(), zBoxAsZstr(path), flags, 0x180), ThrownSysErrorError);
    if (result === null) return null;
    const file = pinned(File.fromFd(result));
    let fileLives = true;
    try {
      if (orNull(() => flock(file.handle, FileLockMode.Exclusive, false), ThrownSysErrorError) === null) return null;
      fileLives = false;
      return new InstallLock(file);
    } finally {
      if (fileLives) file.drop();
    }
  }
}

/**
 * The state of the directory that `bunx` installs a package into. Its package.json is
 * `EMPTY_PACKAGE_JSON` while `bun add` links packages, so a read-only run needs no lock.
 */
const enum Tree {
  Missing,
  /** Unfinished, or older than `BunxCommand.SECONDS_CACHE_VALID`. */
  Stale,
  Fresh,
}

/**
 * Returns the name of the directory that contains all of this user's trees. See
 * `BunxCommand.cacheDir`. Windows doesn't have one.
 */
export function cacheRootName(): Buf {
  "use inline";
  const uid = getuid();
  return Buf.ofText(`.bunx-${uid}`);
}

/** Where `.bunx-<uid>` is for `dir`. Node.js refuses to import a module whose path has a `\` in a name. */
export function cacheBase(dir: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  return GenericPath.join([cowDeref_U8s(replaceChar(dir, ch("\\"), ch("/")))]);
}

function isBelow(path: Bytes, dir: Bytes): boolean {
  "use inline";
  const rest = bunPathsStripPrefix(path, dir);
  return rest !== null && rest.length !== 0;
}

/** Returns how many packages are in `<base>/.bunx-<uid>`. All packages of one scope count as one. */
export function countCachedPackages(base: Bytes): usize {
  const root = pinned(GenericPath.fromParts([base, cacheRootName().bytes()]));
  const result = caught(() => Dir.open(root.asSlice()), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return 0;
  using root2 = result;
  const entries = pinned(iterateDir(root2.fd));
  let count: usize = 0;
  for (;;) {
    const entry = caught(() => entries.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    // The files are the locks beside the trees.
    count += bitOf(entry.kind !== FileKind.File);
  }
  return count;
}

/** bunx-specific options parsed from argv. */
class Options implements Value {
  constructor(
    /** CLI arguments to pass to the command being run. */
    readonly passthroughList: Inline<Pinned<Vec<Bytes>>>,
    /** `bunx <packageName>` */
    public packageName: Bytes,
    /** The binary name to run (when using --package) */
    public binaryName: Bytes | null,
    /** The package to install (when using --package) */
    public specifiedPackage: Bytes | null,
    public verboseInstall: boolean,
    public silentInstall: boolean,
    /** Only run the target command if it is already downloaded; otherwise `bunx` exits with an error. */
    public noInstall: boolean,
    /**
     * Passes `--trust` to `bun add`, so the lifecycle scripts of the package and of everything it
     * depends on run.
     */
    public trust: boolean,
    /** Passes `--ignore-scripts` to `bun add`, which wins over `--trust`. */
    public ignoreScripts: boolean,
    /** In seconds, as typed. It's forwarded to `bun add` and is part of the cache directory's name. */
    public minimumReleaseAge: Bytes | null,
    /** Forwarded to `bun add`, like `ca` and `cafile`. It's part of the cache directory's name. */
    public registry: Bytes | null,
    readonly ca: Inline<Pinned<Vec<Bytes>>>,
    public cafile: Bytes | null,
  ) {}

  static default(): Pinned<Options> {
    "use inline";
    return new Options(
      /* passthroughList */ new Vec<Bytes>(),
      /* packageName */ NOTHING,
      /* binaryName */ null,
      /* specifiedPackage */ null,
      /* verboseInstall */ false,
      /* silentInstall */ false,
      /* noInstall */ false,
      /* trust */ false,
      /* ignoreScripts */ false,
      /* minimumReleaseAge */ null,
      /* registry */ null,
      /* ca */ new Vec<Bytes>(),
      /* cafile */ null,
    );
  }

  /** The value when `argv[*i]` is `<name>=<value>` or `<name>` followed by `<value>`. Exits when it has none. */
  static flagValue(argv: Lasting<Bytes[]>, i: Ref<usize>, name: string): Bytes | null {
    const rest = stripPrefix(argv[i.value], name);
    if (rest === null) return null;
    let value: Bytes;
    if (rest.length === 0) {
      i.value++;
      const at = i.value;
      value = at < argv.length ? argv[at] : NOTHING;
    } else if (rest.length >= 1 && rest[0] === ch("=")) {
      value = rest.subarray(1);
    } else {
      return null;
    }
    if (value.length === 0) {
      errGeneric("{} requires a value", [name]);
      exit(1);
    }
    return value;
  }

  static nonEmptyPackage(package_: Bytes): Bytes {
    "use inline";
    if (package_.length === 0) {
      errGeneric("--package requires a non-empty package name");
      exit(1);
    }
    return package_;
  }

  /** Exits on `--version` / `--revision` without a target command (not a failure) and on incorrect arguments. */
  static parse(ctx: ContextData, argv: Lasting<Bytes[]>): Pinned<Options> {
    let foundSubcommandName: boolean = false;
    let maybePackageName: Bytes | null = null;
    let hasVersion: boolean = false;
    let hasRevision: boolean = false;
    let i: usize = 0;
    const opts = Options.default();
    opts.passthroughList.reserve(argv.length);
    const caStoreFlags = pinned(new Vec<Bytes>());
    // `BUN_OPTIONS` applies to every command, so flags in it that bunx doesn't know are meant
    // for something else.
    const all = bunCoreUtilArgv();
    const to = 1 + bunOptionsArgc();
    const bunOptions: Lasting<Bytes[]> = 1 <= to && to <= all.length ? subarray(all, 1, to) : [];
    const isFromBunOptions = (arg: Bytes): boolean => bunOptions.some(x => addressOfBytes(x) === addressOfBytes(arg));
    while (i < argv.length) {
      const positional = argv[i];
      if (maybePackageName !== null) {
        opts.passthroughList.push(kept(positional));
        i++;
        continue;
      }
      if (positional.length !== 0 && positional[0] === ch("-")) {
        if (isText(positional, "--version") || isText(positional, "-v")) {
          hasVersion = true;
        } else if (isText(positional, "--revision")) {
          hasRevision = true;
        } else if (isText(positional, "--verbose")) {
          opts.verboseInstall = true;
        } else if (isText(positional, "--silent")) {
          opts.silentInstall = true;
        } else if (isText(positional, "--bun") || isText(positional, "-b")) {
          ctx.debug.runInBun = true;
        } else if (
          isText(positional, "--no-install") ||
          isText(positional, "--no") ||
          isText(positional, "--no-yes") ||
          isText(positional, "--yes=false") ||
          isText(positional, "-n") ||
          isText(positional, "--offline")
        ) {
          // The others are npm's names for it.
          opts.noInstall = true;
        } else if (isText(positional, "--package") || isText(positional, "-p")) {
          i++;
          if (i >= argv.length) {
            errGeneric("--package requires a package name");
            exit(1);
          }
          opts.specifiedPackage = Options.nonEmptyPackage(argv[i]);
        } else {
          const package_ = stripPrefix(positional, "--package=") ?? stripPrefix(positional, "-p=");
          if (package_ !== null) {
            opts.specifiedPackage = Options.nonEmptyPackage(package_);
          } else {
            if (isText(positional, "--yes") && holdsFor(i + 1, at => at < argv.length && isText(argv[at], "false"))) {
              opts.noInstall = true;
              i++;
            } else if (isText(positional, "--trust")) {
              opts.trust = true;
            } else if (isText(positional, "--ignore-scripts") || isText(positional, "--ignore-scripts=true")) {
              opts.ignoreScripts = true;
            } else {
              const ref = new Ref<usize>(i);
              const file = Options.flagValue(argv, ref, "--env-file");
              i = ref.value;
              if (file !== null) {
                ctx.args.envFiles.push(kept(file));
              } else {
                const ref = new Ref<usize>(i);
                const dir = Options.flagValue(argv, ref, "--cwd");
                i = ref.value;
                if (dir !== null) {
                  const result = failureOf(() => chdir(zBoxAsZstr(zBoxFromBytes(dir))), ThrownSysErrorError);
                  if (result instanceof ThrownSysErrorError) {
                    const err = result.error;
                    errSys(err, 'Could not change directory to "{}"', [asUtf8(dir)]);
                    exit(1);
                  }
                } else {
                  const ref = new Ref<usize>(i);
                  const age = Options.flagValue(argv, ref, "--minimum-release-age");
                  i = ref.value;
                  if (age !== null) {
                    // Validate the whole value, like `bun add` does, because it becomes part of a
                    // directory name.
                    if (parseSeconds(age) === null) {
                      errGeneric("Expected --minimum-release-age to be a positive number: {}", [asUtf8(age)]);
                      exit(1);
                    }
                    opts.minimumReleaseAge = age as Bytes | null;
                  } else {
                    const ref = new Ref<usize>(i);
                    const flagValue = Options.flagValue(argv, ref, "--registry");
                    i = ref.value;
                    let bytes: Bytes | null;
                    if (flagValue !== null) {
                      bytes = flagValue;
                    } else {
                      const ref = new Ref<usize>(i);
                      const flagValue = Options.flagValue(argv, ref, "--reg");
                      i = ref.value;
                      bytes = flagValue;
                    }
                    let url: Bytes | null;
                    if (bytes !== null) {
                      url = bytes;
                    } else {
                      const ref = new Ref<usize>(i);
                      const flagValue = Options.flagValue(argv, ref, "--config.registry");
                      i = ref.value;
                      url = flagValue;
                    }
                    if (url !== null) {
                      // The names that npm and pnpm also have for it.
                      opts.registry = url;
                    } else {
                      const ref = new Ref<usize>(i);
                      const ca = Options.flagValue(argv, ref, "--ca");
                      i = ref.value;
                      if (ca !== null) {
                        opts.ca.push(ca);
                      } else {
                        const ref = new Ref<usize>(i);
                        const path = Options.flagValue(argv, ref, "--cafile");
                        i = ref.value;
                        if (path !== null) {
                          opts.cafile = path as Bytes | null;
                        } else {
                          if (isText(positional, "--help") || isText(positional, "-h")) {
                            tagPrintHelp(Tag.BunxCommand, false);
                            exit(0);
                          }
                          if (isCaStoreFlag(positional)) {
                            caStoreFlags.push(positional);
                          } else if (!(isText(positional, "--") || isFromBunOptions(argv[i]))) {
                            const at = i + 1;
                            const valueIsNextArg = CommandLineArguments.bunxSkipsFlag(positional, at < argv.length ? argv[at] : NOTHING);
                            if (valueIsNextArg !== null) {
                              i += bitOf(valueIsNextArg);
                            } else {
                              // Skipping it would make the value of `--flag value` the package that is downloaded and run.
                              errGeneric("bunx has no <b>{}<r> flag. Flags for the package go after its name.", [asUtf8(positional)]);
                              exit(1);
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      } else if (!isFromBunOptions(argv[i])) {
        if (!foundSubcommandName) {
          // The value of a flag that was skipped.
          foundSubcommandName = true;
        } else {
          maybePackageName = positional as Bytes | null;
        }
      }
      i++;
    }
    setCaStoreFromFlags(flag => caStoreFlags.all().some(other => isSame(other, flag)));
    const maybePackageName2 = maybePackageName !== null && maybePackageName.length !== 0 ? maybePackageName : null;
    const specifiedPackage = opts.specifiedPackage;
    if (specifiedPackage !== null) {
      if (maybePackageName2 === null) {
        errGeneric("When using --package, you must specify the binary to run");
        printTintedTo(Destination.Stdout, c => `  ${c.d}usage: bunx --package=<package-name> <binary-name> [args...]${c.r}\n`);
        exit(1);
      }
      opts.binaryName = maybePackageName2;
      opts.packageName = specifiedPackage;
    } else {
      if (maybePackageName2 === null) {
        if (hasRevision) printRevisionAndExit();
        if (hasVersion) printVersionAndExit();
        bunxCommandExitWithUsage();
      }
      opts.packageName = maybePackageName2;
    }
    return opts;
  }
}

export function bunxCommandAddCreatePrefix(input: Bytes): Bytes {
  if (input.length === 0) return zBoxDefault();
  let at: usize;
  let infix: Bytes;
  if (input[0] !== ch("@")) {
    at = 0;
    infix = letters("create-");
  } else {
    const slash = indexOfCharUsize(input, ch("/"));
    if (slash !== null) {
      // @org/some@v -> @org/create-some@v
      at = slash + 1;
      infix = letters("create-");
    } else {
      // @org@v -> @org/create@v, @org -> @org/create
      const version = indexOfCharUsize(input.subarray(1), ch("@"));
      at = version !== null ? version + 1 : input.length;
      infix = letters("/create");
    }
  }
  return zBoxFromVec(concat(input.subarray(0, at), infix, input.subarray(at)));
}

/** 1 day */
const BUNX_COMMAND_SECONDS_CACHE_VALID: i64 = 86400n; // 60n * 60n * 24n

const BUNX_COMMAND_EMPTY_PACKAGE_JSON: Bytes = BUNX_UNFINISHED_PACKAGE_JSON;

/** `which` resolves a name with a slash against the cwd, not `node_modules/.bin`. */
function bunxCommandIsSafeBinName(name: Bytes): boolean {
  return (
    name.length !== 0 &&
    !isText(name, ".") &&
    !isText(name, "..") &&
    immutableIndexOfChar(name, ch("/")) === null &&
    immutableIndexOfChar(name, ch("\\")) === null
  );
}

/** Returns the package's bin named `preferred` if it has one, and otherwise its first bin. */
function bunxCommandGetBinFromSubpath(transpiler: Transpiler, dirFd: Fd, subpathZ: Bytes, preferred: Bytes): PackageBin {
  const packageBin = (name: Bytes, file: Bytes): PackageBin => new PackageBin(kept(name), kept(file));
  const targetPackageJsonFd: Fd = viaSysError(() => openat(dirFd, subpathZ, RDONLY, 0));
  const targetPackageJson = pinned(File.fromFd(targetPackageJsonFd));
  try {
    const packageJsonBytes: Pinned<Buf> = viaSysError(() => targetPackageJson.readToEnd());
    const packageJsonContents = packageJsonBytes.bytes();
    const source = pinned(Source.initPathString(subpathZ, packageJsonContents));
    const result = parsedJsonParsePackageJson(source, transpiler.log!);
    let e: ThrownParsersErrorError;
    if (result instanceof ThrownParsersErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromParsersErrorError(e.error));
    }
    const expr = result.root;
    const binExpr = expr.get(letters("bin"));
    if (binExpr !== null) {
      const data = binExpr.data;
      if (data.kind === DataKind.EObjectJSON) {
        const object = data.value;
        let bin: PackageBin | null = null;
        for (const item of storeRefGet2<ObjectJSON>(object).properties()) {
          const binName = item.key;
          // Same values the bin linker does not link (`bin.rs`).
          const str = jsonValueAsStr(item.value);
          const target: Cow<Bytes, Pinned<Buf>> | null = str !== null ? binTargetInPackage(str) : null;
          if (target === null) continue;
          if (!bunxCommandIsSafeBinName(binName)) continue;
          if (isSame(binName, preferred)) return packageBin(binName, cowDeref_U8s(target));
          if (bin === null) bin = packageBin(binName, cowDeref_U8s(target));
        }
        if (bin !== null) return bin;
      } else if (data.kind === DataKind.EString) {
        // The command name of a scoped `name` (`@scope/pkg`) is its unscoped portion.
        const nameExpr = expr.get(letters("name"));
        if (nameExpr !== null) {
          const name: Bytes | null = nameExpr.asUtf8StringLiteral();
          if (name !== null && name.length !== 0) {
            const target = binExpr.asUtf8StringLiteral();
            if (target !== null) {
              const binName: Bytes = unscopedPackageName(name);
              if (bunxCommandIsSafeBinName(binName)) return packageBin(binName, cowDeref_U8s(fromPortable(target)));
            }
          }
        }
      }
    }
    // Same values the bin linker refuses to link from (`bin.rs`, `Tag.Dir`).
    const dirs = expr.asProperty(letters("directories"));
    if (dirs !== null) {
      const binProp = dirs.expr.asProperty(letters("bin"));
      if (binProp !== null) {
        const dirName = binProp.expr.asUtf8StringLiteral();
        if (dirName !== null) {
          const dirName2 = binTargetInPackage(dirName);
          if (dirName2 !== null) {
            // `directories.bin` is relative to the package, not to `dirFd`.
            const path = pinned(GenericPath.join([dirnameOrRoot(subpathZ), cowDeref_U8s(dirName2)]));
            const binDir = viaSysError(() => Dir.fromFd(openat(dirFd, path.asSlice(), RDONLY | DIRECTORY, 0)));
            using binDir2: Pinned<Dir> = binDir;
            const iterator = iterate(binDir.fd);
            const binInDir = (name: Bytes): PackageBin => packageBin(name, concat(cowDeref_U8s(dirName2), letters("/"), name).bytes());
            let bin: PackageBin | null = null;
            for (;;) {
              const current = caught(() => iterator.next(), ThrownSysErrorError);
              if (!(!(current instanceof ThrownSysErrorError) && current !== null)) break;
              if (current.kind === FileKind.File && current.name.length !== 0) {
                if (isSame(current.name, preferred)) return binInDir(preferred);
                if (bin === null) bin = binInDir(current.name);
              }
            }
            if (bin !== null) return bin;
          }
        }
      }
    }
    throw new ThrownRuntimeErrorError({ kind: ErrorKind.NoBinFound });
  } finally {
    targetPackageJson.drop();
  }
}

/**
 * Finds the bin in the nearest `node_modules/<package_name>` from `cwd` up to `project`. Two
 * packages can share a bin name, so the `.bin` entry is used only if it resolves there.
 */
function bunxCommandFindInProject(
  transpiler: Transpiler,
  cwd: Bytes,
  project: Bytes,
  packageName: Bytes,
  binName: Bytes,
  onlyThatBin: boolean,
): InProject {
  const project2 = withoutTrailingSep(project);
  const iterator = pinned(ancestors(cwd));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    if (!startsWith(dir, project2)) break;
    const packageDir = pinned(GenericPath.fromParts([dir, letters("node_modules"), packageName]));
    const packageJson = pinned(GenericPath.fromParts([packageDir.asSlice(), letters("package.json")]));
    const result = caught(() => bunxCommandGetBinFromSubpath(transpiler, fdCwd(), packageJson.asSlice(), binName), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.NoBinFound) {
        const err: RuntimeErrorError = result.error;
        throw new ThrownRuntimeErrorError(err);
      }
      continue;
    }
    const bin = result;
    if (onlyThatBin && !isSame(bin.name, binName)) throw new ThrownRuntimeErrorError({ kind: ErrorKind.NoBinFound });
    const buf = pinned(pathBufferPoolGet());
    try {
      const binDir = pinned(GenericPath.fromParts([dir, letters("node_modules/.bin")]));
      const genericPath = which(binDir.asSlice(), NOTHING, bin.name);
      const entry = genericPath !== null ? zStrToZbox(genericPath.asSlice()) : null;
      // On Windows the `.bin` entry is a shim executable, not a link, and a script cannot be
      // started without it.
      const filePath = pinned(concat(packageDir.asSlice(), letters("/"), bin.file));
      const which2 = which(NOTHING, NOTHING, filePath.bytes());
      const file = which2 !== null ? zStrToZbox(which2.asSlice()) : null;
      const realDir = pinned(pathBufferPoolGet());
      try {
        const realDir2 = caught(() => realpath(packageDir.asSlice(), realDir.buf), ThrownSysErrorError);
        if (!!(realDir2 instanceof ThrownSysErrorError)) return { kind: InProjectKind.Absent };
        const isInPackage = (real: Bytes): boolean => isBelow(real, realDir2);
        // The installer links the bin of a native dependency into its platform package, and skips
        // the install script that replaces the package's own file.
        if (entry !== null) {
          const real = caught(() => realpath(zBoxAsZstr(entry), buf.buf), ThrownSysErrorError);
          if (!(real instanceof ThrownSysErrorError)) {
            if (isInPackage(real) || bunxCommandIsInPlatformPackage(transpiler, project2, packageJson.asSlice(), realDir2, real)) {
              return { kind: InProjectKind.Run, value: entry };
            }
          }
        }
        if (file === null)
          return bunxCommandFindWithoutExecutableFile(transpiler, packageJson.asSlice(), packageName, entry, filePath, realDir2);
        const real = caught(() => realpath(zBoxAsZstr(file), buf.buf), ThrownSysErrorError);
        if (!(real instanceof ThrownSysErrorError)) {
          if (isInPackage(real)) return { kind: InProjectKind.Run, value: file };
        }
        // The file links out of the package.
        return { kind: InProjectKind.Absent };
      } finally {
        realDir.drop();
      }
    } finally {
      buf.drop();
    }
  }
  return { kind: InProjectKind.Absent };
}

/** The project has the package, and the file of its bin is not an executable file. */
function bunxCommandFindWithoutExecutableFile(
  transpiler: Transpiler,
  packageJson: Bytes,
  packageName: Bytes,
  entry: Bytes | null,
  file: Pinned<Buf>,
  realDir: Bytes,
): InProject {
  "use cold";
  const buf = pinned(pathBufferPoolGet());
  try {
    if (entry !== null) {
      const real = caught(() => realpath(zBoxAsZstr(entry), buf.buf), ThrownSysErrorError);
      if (!(real instanceof ThrownSysErrorError)) {
        if (
          bunxCommandDependenciesWith(transpiler, packageJson, realDir, real, [letters("optionalDependencies")])
            .all()
            .some(x => exists(x.bytes()))
        ) {
          return { kind: InProjectKind.Run, value: entry };
        }
      }
    }
    const file2 = zBoxFromVec(file);
    const real = caught(() => realpath(zBoxAsZstr(file2), buf.buf), ThrownSysErrorError);
    if (!(real instanceof ThrownSysErrorError)) {
      if (isBelow(real, realDir)) return { kind: InProjectKind.NotExecutable, value: file2 };
    }
    if (!(real instanceof ThrownSysErrorError)) {
      // The file links out of the package.
      return { kind: InProjectKind.Absent };
    }
    if (!(real instanceof ThrownSysErrorError)) unreachable();
    const err = real.error;
    const rest = stripSuffixBytes(realDir, packageName);
    return { kind: InProjectKind.Unresolved, file: file2, err, isInNodeModules: rest !== null && endsWithText(rest, "/node_modules/") };
  } finally {
    buf.drop();
  }
}

/**
 * Whether the installer linked the bin of the package at `package_json` to `real`. It does that
 * for a native dependency of `project`, into a dependency with an `os` and a `cpu`.
 */
function bunxCommandIsInPlatformPackage(transpiler: Transpiler, project: Bytes, packageJson: Bytes, realDir: Bytes, real: Bytes): boolean {
  const dependencies = pinned(bunxCommandDependenciesWith(transpiler, packageJson, realDir, real, IS_IN_PLATFORM_PACKAGE_TABLE));
  const all = dependencies.all();
  const hasPlatform = all.some(
    x =>
      bunxCommandReadPackageJson(
        transpiler,
        x.bytes(),
        dependency => dependency.get(letters("os")) !== null && dependency.get(letters("cpu")) !== null,
      ) ?? false,
  );
  if (!hasPlatform) return false;
  // Under an alias, the folder does not have the name of the package.
  const name = bunxCommandReadPackageJson_OptionVecU8Fn(transpiler, packageJson, root => {
    const rootLetters = root.get(letters("name"));
    if (rootLetters === null) return null;
    const utf8StringLiteral = rootLetters.asUtf8StringLiteral();
    if (utf8StringLiteral === null) return null;
    return Buf.of(utf8StringLiteral);
  });
  if (!(name !== undefined && name !== null)) return false;
  const projectJson = pinned(GenericPath.fromParts([project, letters("package.json")]));
  return bunxCommandReadPackageJson(transpiler, projectJson.asSlice(), root => List.isNativeDependency(root, name.bytes())) ?? false;
}

/**
 * Where the package.json is of each dependency of the package at `package_json`, in `realDir`,
 * that `real` can be in. `kinds` are the fields of package.json that list the dependencies.
 */
function bunxCommandDependenciesWith(
  transpiler: Transpiler,
  packageJson: Bytes,
  realDir: Bytes,
  real: Bytes,
  kinds: Lasting<Bytes[]>,
): Vec<Pinned<Buf>> {
  return (
    bunxCommandReadPackageJson(transpiler, packageJson, root => {
      const found = pinned(new Vec<Pinned<Buf>>());
      for (const kind of kinds) {
        const dependencies = root.get(kind);
        if (dependencies === null) continue;
        const data = dependencies.data;
        if (data.kind !== DataKind.EObjectJSON) continue;
        const dependencies2 = data.value;
        for (const item of storeRefGet2<ObjectJSON>(dependencies2).properties()) {
          const name = item.key;
          // `node_modules` can be a link to a folder of another name, which is the name in `real`.
          const parts = rsplitOnce(real, concat(letters("/"), name, letters("/")).bytes());
          if (parts === null) continue;
          const parent = parts[0];
          const dir = pinned(concat(parent, letters("/"), name, letters("/")));
          // A folder above the project, which the package is in too, or `@scope/<name>`.
          if (startsWith(realDir, dir.bytes()) || startsWithText(basename(parent), "@")) continue;
          found.push(concat(dir.bytes(), letters("package.json")));
        }
      }
      return found;
    }) ?? pinned(new Vec<Pinned<Buf>>())
  ).moved();
}

function bunxCommandReadPackageJson<T>(transpiler: Transpiler, path: Bytes, read: (a: Expr) => T): T | null {
  const contents: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (contents === null) return null;
  const source = pinned(Source.initPathString(path, contents.bytes()));
  const packageJson = parsedJsonParsePackageJson(source, transpiler.log!);
  const parsedJson: ParsedJson | null = packageJson instanceof ThrownParsersErrorError ? null : packageJson;
  if (parsedJson === null) return null;
  return read(parsedJson.root);
}

function bunxCommandReadPackageJson_OptionVecU8Fn(
  transpiler: Transpiler,
  path: Bytes,
  read: (a: Expr) => Pinned<Buf> | null,
): Pinned<Buf> | null | undefined {
  const contents: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (contents === null) return undefined;
  const source = pinned(Source.initPathString(path, contents.bytes()));
  const packageJson = parsedJsonParsePackageJson(source, transpiler.log!);
  const parsedJson: ParsedJson | null = packageJson instanceof ThrownParsersErrorError ? null : packageJson;
  if (parsedJson === null) return undefined;
  return read(parsedJson.root);
}

function bunxCommandTreeState(bunxCacheDir: Bytes): Tree {
  let stat: Pinned<Stat> | ThrownSysErrorError;
  try {
    const self = pinned(GenericPath.fromParts([bunxCacheDir, letters("package.json")]));
    stat = sysStat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    stat = e;
  }
  if (stat instanceof ThrownSysErrorError) {
    if (stat instanceof ThrownSysErrorError) {
      const err = stat.error;
      if (err.getErrno() === SystemErrno.ENOENT) return Tree.Missing;
    }
    return Tree.Stale;
  }
  const age = wrapI64(timestamp() - statMtime(stat).sec);
  if (wrapU64(stat.stSize) <= u64(BUNX_COMMAND_EMPTY_PACKAGE_JSON.length) || age > BUNX_COMMAND_SECONDS_CACHE_VALID) return Tree.Stale;
  return Tree.Fresh;
}

function bunxCommandGetBinNameFromCacheDirectory(transpiler: Transpiler, bunxCacheDir: Bytes, packageName: Bytes, preferred: Bytes): Bytes {
  const subpath = pinned(GenericPath.fromParts([bunxCacheDir, letters("node_modules"), packageName, letters("package.json")]));
  return bunxCommandGetBinFromSubpath(transpiler, fdCwd(), subpath.asSlice(), preferred).name;
}

/**
 * `.bunx-<uid>`, owned by this user with mode 0700, is the trust boundary. Nothing below it is
 * checked. `configured` is the result of `userCacheDirectory`.
 */
function bunxCommandCacheDir(env: Pinned<Loader>, configured: Bytes | null, packageFmt: Bytes, create: boolean): Pinned<Buf> | null {
  const uid = getuid();
  const rootName = pinned(cacheRootName());
  const result: CacheDir | null = orNull(() => fetchCacheDirectoryPath(env, configured), ThrownSysErrorError);
  const installCache = result !== null && !result.isCwdFallback ? result : null;
  // `$TMPDIR` can be relative. It is made absolute because the install runs in a different
  // working directory than this command.
  const tempDir = pinned(GenericPath.fromTopLevelDir());
  tempDir.resolveInPlace([RealFS.platformTempDir()]);
  const bases = installCache !== null ? installCache.path.bytes() : null;
  const tempDirBases = tempDir.asSlice();
  const all: Lasting<(Bytes | null)[]> = [bases, tempDirBases];
  const all2: Lasting<boolean[]> = [false, true];
  for (let i = 0; i < 2; i++) {
    const base = all[i];
    const isShared = all2[i];
    const base2 = base !== null ? cacheBase(base) : null;
    if (base2 === null) continue;
    const root = pinned(GenericPath.fromParts([base2.asSlice(), rootName.bytes()]));
    if (create) {
      failureOf(() => fdMakePath(fdCwd(), base2.asSlice()), ThrownSysErrorError);
      failureOf(() => mkdirat(fdCwd(), root.asSlice(), 448), ThrownSysErrorError);
    }
    const st = caught(() => lstat(root.asSlice()), ThrownSysErrorError);
    if (st instanceof ThrownSysErrorError) continue;
    if (!((st.stMode & 61440) >>> 0 === 0x4000 && st.stUid === uid && (st.stMode & 63) === 0)) continue;
    if (create && isShared) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} no usable private cache directory, installing into shared temp directory. Set ${c.b}BUN_INSTALL_CACHE_DIR${c.r} to a directory only you can write.\n`,
      );
      // macOS replaces this process with the tool, which would drop anything that's still
      // buffered.
      flush();
      flush();
    }
    return concat(root.asSlice(), letters("/"), packageFmt);
  }
  return null;
}

function bunxCommandPrependToPath(env: Pinned<Loader>, bunxCacheDir: Bytes, path: Bytes): void {
  const binDir = pinned(GenericPath.fromU8(bunxCacheDir));
  binDir.push(letters("node_modules/.bin"));
  const newPath = pinned(Buf.of(binDir.asSlice()));
  if (path.length !== 0) {
    newPath.push(DELIMITER);
    newPath.add(path);
  }
  env.map.put(letters("PATH"), newPath.bytes());
}

function bunxCommandWhichInCache(bunxCacheDir: Bytes, cwd: Bytes, binName: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const fileName = pinned(concat(binName, NOTHING));
  let absolute: Pinned<GenericPath<Pinned<HeapBackend>>>;
  try {
    absolute = GenericPath.fromParts([bunxCacheDir, letters("node_modules/.bin"), fileName.bytes()]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    throw new ThrownRuntimeErrorError({ kind: ErrorKind.PathTooLong });
  }
  return which(bunxCacheDir, cwd, absolute.asSlice());
}

/** Exits if the package has no bin, because installing it again would not give it one. */
function bunxCommandExitIfNoBin<U, V extends U>(found: U, packageName: Bytes): V {
  if (found instanceof ThrownRuntimeErrorError && found.error.kind === ErrorKind.NoBinFound) {
    errGeneric("could not determine executable to run for package <b>{}<r>", [asUtf8(packageName)]);
    exit(1);
  }
  if (found instanceof ThrownRuntimeErrorError) throw found;
  return found as V;
}

/** The project has the package, so no other copy of it is run in its place. */
function bunxCommandExitUnresolved(file: Bytes, err: Pinned<SysErrorError>, isInNodeModules: boolean, packageName: Bytes): never {
  "use cold";
  errSys(err, "could not find the bin of <b>{}<r>: {}", [asUtf8(packageName), displayed(quote(file))]);
  if (isInNodeModules) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install --force', or 'bun pm trust ${asUtf8(packageName)}' and 'bun install' if an install script writes the bin\n`,
    );
  } else if (enableColorFor(Destination.Stderr)) {
    printTo(
      Destination.Stderr,
      `\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ${asUtf8(packageName)} is a package of this project, and its bin is not built\n`,
    );
  } else {
    printTo(Destination.Stderr, `note: ${asUtf8(packageName)} is a package of this project, and its bin is not built\n`);
  }
  exit(1);
}

/**
 * Finds the bin in the tree that `bunx` installed. `packageName` is `null` with `--package`,
 * which, like npx, runs any command: the tree's bins are searched first, and then `path`.
 */
function bunxCommandFindInCache(
  transpiler: Transpiler,
  bunxCacheDir: Bytes,
  cwd: Bytes,
  initialBinName: Bytes,
  packageName: Bytes | null,
  path: Bytes,
): Bytes | null {
  // The bin's name comes from the package's own package.json, because one of its dependencies
  // can have a bin with the name that the user typed.
  const ownBinName: Bytes | ThrownRuntimeErrorError | null =
    packageName !== null
      ? caught(
          (): Bytes => bunxCommandGetBinNameFromCacheDirectory(transpiler, bunxCacheDir, packageName, initialBinName),
          ThrownRuntimeErrorError,
        )
      : null;
  const binName: Bytes = ownBinName !== null && !(ownBinName instanceof ThrownRuntimeErrorError) ? ownBinName : initialBinName;
  const bin = bunxCommandWhichInCache(bunxCacheDir, cwd, binName);
  if (bin !== null) return zStrToZbox(bin.asSlice());
  if (ownBinName !== null && ownBinName instanceof ThrownRuntimeErrorError && ownBinName.error.kind === ErrorKind.NoBinFound) {
    const err: RuntimeErrorError = ownBinName.error;
    throw new ThrownRuntimeErrorError(err);
  }
  if (ownBinName !== null) return null;
  const genericPath = which(path, cwd, initialBinName);
  return genericPath !== null ? zStrToZbox(genericPath.asSlice()) : null;
}

function bunxCommandExitWithUsage(): never {
  "use inline";
  tagPrintHelp(Tag.BunxCommand, false);
  exit(1);
}

export function bunxCommandExec(ctx: ContextData, argv: Lasting<Bytes[]>): void {
  "use tool";
  // Don't log stuff
  ctx.debug.silent = true;
  const opts = Options.parse(ctx, argv);
  const requestsBuf = pinned(roomy<Pinned<UpdateRequest>>(64));
  const ctxLog = ctx.logMut();
  const updateRequests = UpdateRequest.parse(null, ctxLog, [opts.packageName], requestsBuf, Subcommand.Add);
  if (updateRequests.length === 0) bunxCommandExitWithUsage();
  // One positional cannot parse to multiple requests
  const updateRequest = updateRequests[0];
  // `bunx tsc` installs TypeScript, then runs tsc.
  if (opts.specifiedPackage === null) {
    if (isText(updateRequest.name, "tsc")) {
      updateRequest.name = letters("typescript");
    } else if (isText(updateRequest.name, "claude")) {
      // The npm package "claude" is an unrelated squatter with no bin.
      updateRequest.name = letters("@anthropic-ai/claude-code");
    }
  }
  // The "bar" of `@foo/bar` is only a guess. The package's own `bin` field decides the name,
  // so `bunx @uidotsh/install` must not run /usr/bin/install.
  let initialBinNameIsAGuess: boolean = false;
  const binName = opts.binaryName;
  let initialBinName: Bytes;
  if (binName !== null) {
    initialBinName = binName;
  } else if (isText(updateRequest.name, "typescript")) {
    initialBinName = letters("tsc");
  } else if (isText(updateRequest.name, "@anthropic-ai/claude-code")) {
    initialBinName = letters("claude");
  } else {
    const x = updateRequest.version.value;
    if (x.kind === DependencyVersionValueKind.Github) {
      const github = x.value;
      initialBinName = stringSlice(github.repo, updateRequest.getVersionBuf());
    } else {
      const index = immutableLastIndexOfChar(updateRequest.name, ch("/"));
      if (index !== null) {
        initialBinNameIsAGuess = true;
        initialBinName = updateRequest.name.subarray(index + 1);
      } else {
        initialBinName = updateRequest.name;
      }
    }
  }
  const initialBinName2 = initialBinName;
  let thisTranspilerSlot: Transpiler | null = null;
  const ref = new Ref<Transpiler | null>(thisTranspilerSlot);
  let given: [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>];
  try {
    given = runCommandConfigureEnvForRun(ctx, ref, undefined, new ConfigureEnvOptions(true, false));
  } finally {
    thisTranspilerSlot = ref.value;
  }
  const result = given;
  const [thisTranspiler, rootDirInfo] = result;
  const forceUsingBun = ctx.debug.runInBun;
  runCommandConfigurePathForRun(rootDirInfo, thisTranspiler, null, rootDirInfo.get<Pinned<DirInfo>>().absPath, forceUsingBun);
  const envLoader = thisTranspiler.env!;
  envLoader.map.put(letters("npm_command"), letters("exec"));
  envLoader.map.put(letters("npm_lifecycle_event"), letters("bunx"));
  envLoader.map.put(letters("npm_lifecycle_script"), opts.packageName);
  if (isText(opts.packageName, "bun-repl")) {
    envLoader.map.remove(letters("BUN_INSPECT_CONNECT_TO"));
    envLoader.map.remove(letters("BUN_INSPECT_NOTIFY"));
    envLoader.map.remove(letters("BUN_INSPECT"));
  }
  const ignoreCwd = pinned(Buf.of(envLoader.get(letters("BUN_WHICH_IGNORE_CWD")) ?? NOTHING));
  if (ignoreCwd.length !== 0) envLoader.map.remove(letters("BUN_WHICH_IGNORE_CWD"));
  const path = pinned(Buf.of(envLoader.get(letters("PATH"))!));
  const displayVersion = stringIsEmpty(updateRequest.version.literal)
    ? letters("latest")
    : stringSlice(updateRequest.version.literal, updateRequest.getVersionBuf());
  // Includes the delimiters because we use this as a part of $PATH
  // `..` (`pkg@../folder`) would climb out of the cache root.
  const all: Lasting<Bytes[]> = [updateRequest.name, displayVersion];
  const hasBannedChar = all.some(x => indexOfAny(x, BANNED_PATH_CHARS) !== null || contains(x, letters("..")));
  // Usually a URL is requested as the package: https://github.com/oven-sh/bun/issues/3675
  const packageFmt = hasBannedChar
    ? `${asUtf8(initialBinName2)}@${FromFrom(updateRequest.version.tag())}@${wrapU64(hash(updateRequest.name) + hash(displayVersion))}`
    : `${asUtf8(updateRequest.name)}@${asUtf8(displayVersion)}`;
  const packageFmt2 = pinned(Buf.ofText(packageFmt));
  // Every option that affects a tree's contents is part of its name.
  if (opts.trust) packageFmt2.addShort(0x74737572742bn, 6);
  if (opts.ignoreScripts) packageFmt2.addText("+ignore-scripts");
  const age = opts.minimumReleaseAge;
  if (age !== null) {
    packageFmt2.addText("+min-age=");
    packageFmt2.add(age);
  }
  const registry = opts.registry;
  if (registry !== null) {
    packageFmt2.addText(`+registry=${hash(registry).toString(16)}`);
  }
  // The `{what}` of 'node_modules/{what}/package.json': without a clear name (URL/GitHub/etc), the bin name.
  const resultPackageName = updateRequest.name.length === 0 ? initialBinName2 : updateRequest.name;
  // `@latest` is left out when the user did not type it. Without an explicit tag, `bun add`
  // does not pick the `latest` version if it is deprecated.
  const installParam = stringIsEmpty(updateRequest.version.literal)
    ? pinned(Buf.of(resultPackageName))
    : pinned(Buf.ofText(`${asUtf8(resultPackageName)}@${asUtf8(displayVersion)}`));
  let pathForBinDirs: Pinned<Buf>;
  if (ignoreCwd.length === 0) {
    pathForBinDirs = path.clone();
  } else {
    // Without the cwd passed through BUN_WHICH_IGNORE_CWD: a temp node-gyp script must not find itself.
    const newPath = pinned(new Buf(path.length));
    // The project has this command, but it is not executable. Report that instead of
    // downloading a package of the same name.
    const iterator = split(path.bytes(), EXEC_TABLE);
    let count = 0;
    for (let binDir = iterator.iteratorNext(); binDir !== null; binDir = iterator.iteratorNext()) {
      if (!isNonEmptyField(binDir)) continue;
      const i = count++;
      if (!isSame(withoutTrailingSep(binDir), withoutTrailingSep(ignoreCwd.bytes()))) {
        if (i > 0) newPath.push(DELIMITER);
        newPath.add(binDir);
      }
    }
    pathForBinDirs = newPath;
  }
  const pathForBinDirs2 = pathForBinDirs;
  const topLevelDir = FileSystem.get().topLevelDir();
  const whichCwd = ignoreCwd.length === 0 ? topLevelDir : NOTHING;
  const passthrough = opts.passthroughList.all();
  const isVersioned = !stringIsEmpty(updateRequest.version.literal);
  // An explicit dist-tag (`pkg@latest`, `pkg@next`) checks the registry on every run, except
  // with `--no-install`.
  const lookForExistingBin = opts.noInstall || !isVersioned || updateRequest.version.tag() !== DependencyVersionTag.DistTag;
  const packageWithBin = opts.binaryName === null ? resultPackageName : null;
  const findOnPath = (): Bytes | null => {
    const genericPath = which(pathForBinDirs2.bytes(), whichCwd, initialBinName2);
    return genericPath !== null ? zStrToZbox(genericPath.asSlice()) : null;
  };
  // 1. Like npx, when one word names both the package and its bin, look for that bin in
  // `node_modules/.bin` and $PATH.
  if (!isVersioned && !initialBinNameIsAGuess && opts.binaryName === null) {
    const bin = findOnPath();
    if (bin !== null) runCommandRunBinary(ctx, zBoxAsBytes(bin), zBoxAsZstr(bin), topLevelDir, envLoader, passthrough, null);
    const iterator = split(pathForBinDirs2.bytes(), EXEC_TABLE);
    for (let binDir = iterator.iteratorNext(); binDir !== null; binDir = iterator.iteratorNext()) {
      if (!isNonEmptyField(binDir)) continue;
      if (!endsWithText(binDir, "/node_modules/.bin")) continue;
      const bin2 = pinned(GenericPath.fromParts([binDir, initialBinName2]));
      if (existsZ(bin2.asSlice())) {
        errGeneric("{} is not executable", [`${asUtf8(bin2.asSlice())}`]);
        exit(126);
      }
    }
  }
  // 2. The project's installed copy of the package. It is skipped when the user typed a
  // version, a tag, or a URL, because that says where the package must come from.
  if (!isVersioned) {
    const project = projectDirectory(topLevelDir);
    const result = caught(
      () =>
        bunxCommandFindInProject(
          thisTranspiler,
          topLevelDir,
          project ?? topLevelDir,
          resultPackageName,
          initialBinName2,
          opts.binaryName !== null,
        ),
      ThrownRuntimeErrorError,
    );
    let found: InProject;
    if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.NoBinFound && opts.binaryName !== null) {
      // Like npx, `--package` runs any command on $PATH once the package is installed.
      const onPath = findOnPath();
      found = onPath !== null ? { kind: InProjectKind.Run, value: onPath } : { kind: InProjectKind.Absent };
    } else {
      const inProject: InProject = { kind: InProjectKind.Absent };
      try {
        found = bunxCommandExitIfNoBin<InProject | ThrownRuntimeErrorError, InProject>(result, updateRequest.name);
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        found = inProject;
      }
    }
    switch (found.kind) {
      case InProjectKind.Absent:
        break;
      case InProjectKind.Run: {
        const bin = found.value;
        runCommandRunBinary(ctx, zBoxAsBytes(bin), zBoxAsZstr(bin), topLevelDir, envLoader, passthrough, null);
        break;
      }
      case InProjectKind.NotExecutable: {
        const file = found.value;
        errGeneric("{} is not executable", [asUtf8(zBoxAsBytes(file))]);
        exit(126);
      }
      case InProjectKind.Unresolved: {
        const { file, err, isInNodeModules } = found;
        bunxCommandExitUnresolved(zBoxAsBytes(file), err, isInNodeModules, updateRequest.name);
      }
    }
  }
  const configuredCache: Bytes | null = userCacheDirectory(envLoader, topLevelDir);
  // 3. The tree that an earlier `bunx` installed, if any. It goes stale after a day, so that
  // `bunx hello` picks up new versions of hello.
  if (lookForExistingBin) {
    const bunxCacheDir = bunxCommandCacheDir(envLoader, configuredCache, packageFmt2.bytes(), false);
    if (bunxCacheDir !== null) {
      const tree = bunxCommandTreeState(bunxCacheDir.bytes());
      const isFresh = tree === Tree.Fresh;
      if (isFresh || ((opts.noInstall as boolean) && (tree as Tree) !== Tree.Missing)) {
        const result = caught(
          (): Bytes | null =>
            bunxCommandFindInCache(
              thisTranspiler,
              bunxCacheDir.bytes(),
              whichCwd,
              initialBinName2,
              packageWithBin,
              pathForBinDirs2.bytes(),
            ),
          ThrownRuntimeErrorError,
        );
        const bin: Bytes | null = bunxCommandExitIfNoBin<Bytes | null | ThrownRuntimeErrorError, Bytes | null>(result, updateRequest.name);
        if (bin !== null) {
          if (!isFresh) {
            const p = updateRequest.name;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} Using a stale installation of ${c.b}${asUtf8(p)}${c.r} because --no-install was passed. Run \`bunx\` without --no-install to use a fresh binary.\n`,
            );
            flush();
          }
          bunxCommandPrependToPath(envLoader, bunxCacheDir.bytes(), path.bytes());
          runCommandRunBinary(ctx, zBoxAsBytes(bin), zBoxAsZstr(bin), topLevelDir, envLoader, passthrough, null);
        }
      }
    }
  }
  if (opts.noInstall as boolean) {
    errGeneric("Could not find an existing '{}' binary to run. Stopping because --no-install was passed.", [`${asUtf8(initialBinName2)}`]);
    exit(1);
  }
  // The install cache comes first again, regardless of which root the lookups above found.
  const bunxCacheDir = bunxCommandCacheDir(envLoader, configuredCache, packageFmt2.bytes(), true);
  if (bunxCacheDir === null) {
    errGeneric("failed to create private cache directory. Set <b>BUN_INSTALL_CACHE_DIR<r> to a directory you own.");
    exit(1);
  }
  const bunxCacheDir2 = bunxCacheDir.bytes();
  bunxCommandPrependToPath(envLoader, bunxCacheDir2, path.bytes());
  const bunxInstallDir = viaSysError(() => fdMakeOpenPath(fdCwd(), bunxCacheDir2));
  let x2Lives = true;
  try {
    // Held during the install and the bin lookups, until exec. If the lock can't be taken,
    // install without it.
    let installLock: InstallLock | null = InstallLock.acquire(bunxCacheDir2);
    try {
      // Checked under the lock, because the process that held it before may have just installed
      // the tree.
      const tree = bunxCommandTreeState(bunxCacheDir2);
      let installed: Bytes | null;
      if ((tree as Tree) === Tree.Fresh) {
        const result = caught(
          (): Bytes | null =>
            bunxCommandFindInCache(thisTranspiler, bunxCacheDir2, whichCwd, initialBinName2, packageWithBin, pathForBinDirs2.bytes()),
          ThrownRuntimeErrorError,
        );
        if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.NoBinFound && !lookForExistingBin) {
          // The version that the dist-tag points to now may have a bin, so install it.
          installed = null;
        } else {
          installed = bunxCommandExitIfNoBin<Bytes | null | ThrownRuntimeErrorError, Bytes | null>(result, updateRequest.name);
        }
      } else {
        installed = null;
      }
      if (installed !== null && lookForExistingBin) {
        const old = installLock;
        installLock = null;
        if (old !== null) old.dropSelf();
        runCommandRunBinary(ctx, zBoxAsBytes(installed), zBoxAsZstr(installed), topLevelDir, envLoader, passthrough, null);
      }
      const writePackageJson = (contents: Bytes): void => {
        const packageJson = caught(
          (): Pinned<File> => File.createFd(bunxInstallDir.fd, letters("package.json"), true),
          ThrownSysErrorError,
        );
        if (!(packageJson instanceof ThrownSysErrorError)) {
          try {
            failureOf(() => packageJson.writeAll(contents), ThrownSysErrorError);
            return;
          } finally {
            packageJson.drop();
          }
        }
      };
      // The package.json of a finished install, if there is one. It is left in place because the
      // tree stays usable until `bun add` starts linking. See `Tree`.
      const buf: Pinned<Buf> | null = orNull(() => File.readFromFd(bunxInstallDir.fd, letters("package.json")), ThrownSysErrorError);
      const finishedPackageJson: Pinned<Buf> | null = buf !== null && buf.length > BUNX_COMMAND_EMPTY_PACKAGE_JSON.length ? buf : null;
      if (finishedPackageJson === null) writePackageJson(BUNX_COMMAND_EMPTY_PACKAGE_JSON);
      if (tree === Tree.Stale) {
        // The lockfile would pin what the refresh is meant to update: the version within a
        // range and every dependency.
        const bytess: Lasting<Bytes[]> = [
          zStrFromSliceWithNul(letters("bun.lock\u0000")),
          zStrFromSliceWithNul(letters("bun.lockb\u0000")),
        ];
        for (const lockfile of bytess) failureOf(() => unlinkat(bunxInstallDir.fd, lockfile), ThrownSysErrorError);
      }
      // An install into a fresh tree only updates the requested package, so package.json gets its
      // old mtime back afterward. Otherwise the dependencies' refresh would be postponed again.
      const packageJsonPath = pinned(GenericPath.fromParts([bunxCacheDir2, letters("package.json")]));
      const stat2: Pinned<Stat> | null | undefined =
        tree === Tree.Fresh ? orNull(() => sysStat(packageJsonPath.asSlice()), ThrownSysErrorError) : undefined;
      const lastRefresh: Pinned<Stat> | null = stat2 !== undefined ? stat2 : null;
      // `bun add` runs in another directory.
      const path = opts.cafile;
      let cafile: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
      if (path !== null) {
        const spelling = typedSpelling(topLevelDir, path, fromPortable);
        const resolved = pinned(GenericPath.resolve([topLevelDir, cowDeref_U8s(spelling)]));
        resolved.copyTrailingSepFrom(path);
        cafile = resolved;
      } else {
        cafile = null;
      }
      const minimumReleaseAge = opts.minimumReleaseAge;
      const registry = opts.registry;
      const bytes: Bytes | null = cafile !== null ? cafile.asSlice() : null;
      const bytess: Lasting<[Bytes, Bytes | null][]> = [
        [letters("--minimum-release-age="), minimumReleaseAge],
        [letters("--registry="), registry],
        [letters("--cafile="), bytes],
      ];
      const optsBytess = opts.ca.all();
      const flagsWithValue = pinned(new Vec<Pinned<Buf>>());
      for (const item of bytess) {
        const f = ([name, value]: [Bytes, Bytes | null]): Pinned<Buf> | null => {
          if (value === null) return null;
          return concat(name, value);
        };
        const buf = f(item);
        if (buf === null) continue;
        flagsWithValue.push(buf);
      }
      for (const item of optsBytess) {
        const f = ([name, value]: [Bytes, Bytes | null]): Pinned<Buf> | null => {
          if (value === null) return null;
          return concat(name, value);
        };
        const buf = f([letters("--ca="), item]);
        if (buf === null) continue;
        flagsWithValue.push(buf);
      }
      const args = pinned(vecOf([viaError(() => selfExePath()), letters("add"), installParam.bytes(), letters("--no-summary")]));
      // No manifest cache, so that @latest is fetched from the registry.
      if (updateRequest.version.tag() === DependencyVersionTag.DistTag || tree === Tree.Stale) args.push(letters("--no-cache"));
      // Links every package again, which repairs a killed install.
      if (installed === null) args.push(letters("--force"));
      if (opts.verboseInstall) args.push(letters("--verbose"));
      if (opts.silentInstall) args.push(letters("--silent"));
      if (opts.trust) args.push(letters("--trust"));
      if (opts.ignoreScripts) args.push(letters("--ignore-scripts"));
      const storeFlag = caStoreFlag();
      if (storeFlag !== null) args.push(storeFlag);
      for (const item of flagsWithValue.all()) args.push(item.bytes());
      envLoader.map.put(letters("BUN_INTERNAL_BUNX_INSTALL"), bunxCacheDir2);
      const hasCopy: Bytes = finishedPackageJson !== null && lookForExistingBin ? letters("true") : letters("false");
      envLoader.map.put(letters("BUN_INTERNAL_BUNX_HAS_COPY"), hasCopy);
      const envp = envLoader.map.toEnvp();
      let pinned2: Pinned<Result> | ThrownSysErrorError | ThrownSpawnErrorError;
      try {
        const list = mappedList<Bytes, Bytes>(args.all(), item => kept(item));
        pinned2 = spawn(
          new ProcessOptions(
            /* stdin */ { kind: SyncStdioKind.Inherit },
            /* stdout */ { kind: SyncStdioKind.Inherit },
            /* stderr */ { kind: SyncStdioKind.Inherit },
            /* ipc */ null,
            /* cwd */ kept(bunxCacheDir2),
            /* detached */ false,
            /* argv */ list.moved(),
            envp.asList(),
            /* argv0 */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownSpawnErrorError)) throw e;
        pinned2 = e;
      }
      if (pinned2 instanceof ThrownSpawnErrorError) {
        const err = pinned2.error;
        const p = forTerminal(installParam.bytes());
        const p2 = errorName(err);
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}: bunx failed to install ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r}: ${c.b}${p2}${c.r}\n`,
        );
        exit(1);
      }
      if (pinned2 instanceof ThrownSysErrorError) exit(1);
      if (!!(pinned2 instanceof ThrownSysErrorError)) unreachable();
      // These are only for the install. A `bunx` or `bun install` that the tool itself runs must
      // not inherit them.
      envLoader.map.remove(letters("BUN_INTERNAL_BUNX_INSTALL"));
      envLoader.map.remove(letters("BUN_INTERNAL_BUNX_HAS_COPY"));
      const status = pinned2.status;
      switch (status.kind) {
        case StatusKind.Exited: {
          const exited = status.value;
          if (exited.signal !== 0) raise(exited.signal);
          const code = exited.code;
          if (code === 0) {
            if (lastRefresh !== null) {
              const time = statAtime(lastRefresh);
              const atime = new TimeLike(time.sec, time.nsec);
              const lastRefreshTime = statMtime(lastRefresh);
              const mtime = new TimeLike(lastRefreshTime.sec, lastRefreshTime.nsec);
              failureOf(() => utimens(packageJsonPath.asSlice(), atime, mtime), ThrownSysErrorError);
            }
          } else if (code === BUNX_REGISTRY_UNREACHABLE && finishedPackageJson !== null && lookForExistingBin) {
            // Rewriting package.json marks the tree as fresh. Otherwise every run
            // without a network connection would first wait for another failed attempt.
            writePackageJson(finishedPackageJson.bytes());
            const p = updateRequest.name;
            printTintedTo(
              Destination.Stderr,
              c => `${c.yellow}warn${c.r}${c.d}:${c.r} registry unreachable, using cached ${c.b}${asUtf8(p)}${c.r}\n`,
            );
            flush();
          } else {
            if (code === BUNX_REGISTRY_UNREACHABLE) exit(1);
            exit(code);
          }
          break;
        }
        case StatusKind.Signaled: {
          const sig = status.value;
          raise(sig);
        }
        case StatusKind.Err: {
          const err = status.value;
          const p = forTerminal(installParam.bytes());
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}: bunx failed to install ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r}:\n${displayed(err)}\n`,
          );
          exit(1);
        }
      }
      const result3 = caught(
        (): Bytes | null =>
          bunxCommandFindInCache(thisTranspiler, bunxCacheDir2, whichCwd, initialBinName2, packageWithBin, pathForBinDirs2.bytes()),
        ThrownRuntimeErrorError,
      );
      const bin: Bytes | null = bunxCommandExitIfNoBin<Bytes | null | ThrownRuntimeErrorError, Bytes | null>(result3, updateRequest.name);
      if (bin !== null) {
        const old = installLock;
        installLock = null;
        if (old !== null) old.dropSelf();
        runCommandRunBinary(ctx, zBoxAsBytes(bin), zBoxAsZstr(bin), topLevelDir, envLoader, passthrough, null);
      }
      const specifiedPackage = opts.specifiedPackage;
      const binaryName = opts.binaryName;
      if (specifiedPackage !== null && binaryName !== null) {
        errGeneric("Package <b>{}<r> does not provide a binary named <b>{}<r>", [asUtf8(updateRequest.name), asUtf8(binaryName)]);
        printTintedTo(
          Destination.Stdout,
          c => `  ${c.d}hint: try running without --package to install and run ${asUtf8(binaryName)} directly${c.r}\n`,
        );
      } else {
        errGeneric("could not determine executable to run for package <b>{}<r>", [asUtf8(updateRequest.name)]);
      }
      exit(1);
    } finally {
      if (installLock !== null) installLock.dropSelf();
    }
    unreachable();
  } finally {
    if (x2Lives) bunxInstallDir.drop();
  }
  unreachable();
}

const BANNED_PATH_CHARS: Bytes = bytesOf(":");

/** Takes the raw byte, because `signalCode()` would drop real-time signals (>31). */
function raise(signal: u8): never {
  "use tool";
  if (BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN.get() ?? false) suppressReporting();
  raiseIgnoringPanicHandlerRaw(signal);
}
