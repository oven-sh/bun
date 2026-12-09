"use on demand";
import { Buf, stripPrefixBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8, isSameInAnyCase } from "../../../rust/highway.ts";
import { maxI64, saturatingMulU64, usizeOf } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { givenUp } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, u64, wrapU64 } from "dough";
import { openMemory, osPath } from "../../archive/index.ts";
import { EObject, EString } from "../../ast/e.ts";
import { type Data, DataKind, Expr, dataAsEString, dataEObjectMut } from "../../ast/expr.ts";
import { Property, PropertyKind } from "../../ast/g.ts";
import { Indentation, LOC_EMPTY, Log, PROPERTY_NONE, Source } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { encodeAppend } from "../../base64/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { detectCiName } from "../../bun-core/ci-info.ts";
import { REPORTED_NODEJS_VERSION } from "../../bun-core/env.ts";
import {
  PathFormatOptions,
  ThrownParseIntError,
  dependencyUrl,
  escapeControlChars,
  escapeControlCharsFmt_BStr,
  fmtOsPath,
  formatJsonStringUtf8,
  integrity as fmtIntegrity,
  jsonFormatterUTF8OptionsDefault,
  parseInt,
  size as bunCoreFmtSize,
} from "../../bun-core/fmt.ts";
import { arch_name, crash, handleOom, handleOom2, os_name, package_json_version_with_sha, user_agent } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import {
  Destination,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  outputPrintError,
  print,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { WHITESPACE_CHARS, contains, eqlCaseInsensitiveT, split, withoutPrefix } from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import {
  type Fd,
  FileKind,
  argv,
  argvIntoIter,
  fdCwd,
  mutexLock,
  newMutex,
  standardEncoderCalcSize,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zBoxIsEmpty,
  zStrToZbox,
} from "../../bun-core/util.ts";
import { MultiArrayListHeaderEntry } from "../../collections/index.ts";
import { vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../../common/answers.ts";
import { dropAsyncHTTP } from "../../common/members.ts";
import { ThrownPackageNameError } from "../../common/records.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { Method } from "../../http-types/method.ts";
import { AsyncHTTP, breaksHeaderLine } from "../../http/async-http.ts";
import { ErrorKind as HttpErrorErrorKind, ThrownHttpErrorError, errorErrNameName } from "../../http/error.ts";
import { HeaderBuilder } from "../../http/header-builder.ts";
import type { HTTPResponseMetadata } from "../../http/index.ts";
import { DependencyVersionTag } from "../../install-types/resolver-hooks.ts";
import { dependencyVersionTagInfer, isScopedPackageName, withoutBuildTag } from "../../install/dependency.ts";
import { ErrorKind as InstallErrorErrorKind, ThrownInstallErrorError, errorName as installErrorErrorName } from "../../install/error.ts";
import { type Scope, responseError } from "../../install/npm.ts";
import { Subcommand, envMut, init, logMut, registryRequest } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import {
  Access,
  DO_RUN_SCRIPTS,
  LogLevel,
  type PublishTarget,
  accessAsStr,
  authTypeAsStr,
  doRecursive,
  logLevelIsSilent,
} from "../../install/package-manager/package-manager-options.ts";
import { scopeForPackageName } from "../../install/package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { selectedInDependencyOrder } from "../../install/package-manager/workspace-manifests.ts";
import { sendWithRetries } from "../../install/retry-timer.ts";
import {
  ErrorKind as JsPrinterErrorErrorKind,
  ThrownJsPrinterErrorError,
  equalsError,
  errorName as jsPrinterErrorErrorName,
} from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { vecFromIter2 } from "../../model/alloc/ast-alloc.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { len } from "../../model/ast/e.ts";
import { hexBytesFmt } from "../../model/core/fmt.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { pressEnterToOpenInBrowser } from "../../model/runtime/cli/publish-command.ts";
import { sha1Final, sha1Init, sha1Update, sha512Final, sha512Init, sha512Update } from "../../model/sha-hmac/sha/evp.ts";
import { sleep } from "../../model/std/thread/functions.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ErrorKind as ParsersErrorErrorKind, ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsePackageJsonUtf8, parseUtf8 } from "../../parsers/json.ts";
import { basename, dirnameOrRoot, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { fromPortable, isSep } from "../../paths/portable.ts";
import { cliDupe } from "./index.ts";
import { initCommandPrompt } from "./init-command.ts";
import {
  BinType,
  type BundledDep,
  Context as CliPackCommandContext,
  PackError,
  Stats,
  TarballNameStyle,
  ThrownPackError,
  binKindWithoutFollowingSymlinks,
  binSubpath,
  dropShadowedProperties,
  fmtTarballFilename,
  isPackageRootOrOutside,
  isPrivatePackage,
  nextDirEntry,
  nonEmptyBin,
  pack,
  packageJsonEntry,
  pathInPackage,
  publishedVersion,
} from "./pack-command.ts";
import { runCommandRunLifecycleScriptForeground } from "./run-command.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  ThrownRuntimeErrorError,
  errorErrNameName as runtimeErrorErrNameName,
  errorFromInstallErrorError,
} from "../error.ts";
import { SlicedString } from "../../semver/index.ts";
import { VersionType } from "../../semver/version.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { DIRECTORY, existsAt, iterate, openat, openat_Dir, typedSpelling } from "../../sys/index.ts";
import type { MemoryDecoder } from "../../tar/decoder.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, ThrownTarErrorError, errorFmt } from "../../tar/error.ts";
import { Dialect, type Entry } from "../../tar/reader.ts";
import { URL } from "../../url/index.ts";

export class ReadmeInfo implements Value {
  constructor(
    readonly filename: Pinned<Buf>,
    readonly contents: Pinned<Buf>,
  ) {}
}

/** Where to look for the files that `"bin"` and `"directories.bin"` refer to. */
export const enum PackageFilesKind {
  /** The folder that was packed. */
  Folder,
  /** The paths of the files in the tarball, without the leading `package/`. */
  Tarball,
}
export type PackageFiles =
  | { readonly kind: PackageFilesKind.Folder; readonly root: Fd; readonly absPath: Bytes }
  | { readonly kind: PackageFilesKind.Tarball; readonly value: Lasting<Pinned<Buf>[]> };

function packageFilesHas(self: PackageFiles, subpath: Bytes): boolean {
  if (self.kind === PackageFilesKind.Folder) return existsAt(self.root, subpath);
  const paths = self.value;
  const subpath2 = withoutTrailingSep(subpath);
  const isAtOrBelow = (path: Pinned<Buf>): boolean => {
    const below = stripPrefixBytes(path.bytes(), subpath2);
    return below !== null && (below.length === 0 || below[0] === ch("/"));
  };
  return paths.some(x => isAtOrBelow(x));
}

/**
 * Matches npm's `{README,README.*}` glob, case-insensitively. Tar entry names are UTF-16 on
 * Windows.
 */
function isReadmeFilename(name: Bytes): boolean {
  return (
    name.length >= README.length &&
    eqlCaseInsensitiveT(name.subarray(0, README.length), README) &&
    (name.length === README.length || name[README.length] === 46)
  );
}

const README: Bytes = bytesOf("README");

function archiveOk(result: Pinned<MemoryDecoder> | ThrownTarErrorError, message: string): MemoryDecoder {
  let e: ThrownTarErrorError;
  if (result instanceof ThrownTarErrorError) {
    e = result;
    const f = (err: TarErrorError): PackError => {
      if (err.kind === TarErrorErrorKind.Alloc) return PackError.OutOfMemory;
      errGeneric("{}: {}", [message, formatted(f => errorFmt(err, f))]);
      crash();
    };
    throw new ThrownPackError(f(e.error));
  }
  return result.moved();
}

function archiveOk_OptionReaderEntry(result: Pinned<Entry> | null | ThrownTarErrorError, message: string): Pinned<Entry> | null {
  let e: ThrownTarErrorError;
  if (result instanceof ThrownTarErrorError) {
    e = result;
    const f = (err: TarErrorError): PackError => {
      if (err.kind === TarErrorErrorKind.Alloc) return PackError.OutOfMemory;
      errGeneric("{}: {}", [message, formatted(f => errorFmt(err, f))]);
      crash();
    };
    throw new ThrownPackError(f(e.error));
  }
  return result;
}

function archiveOk_Unit(result: true | ThrownTarErrorError, message: string): void {
  let e: ThrownTarErrorError;
  if (result instanceof ThrownTarErrorError) {
    e = result;
    const f = (err: TarErrorError): PackError => {
      if (err.kind === TarErrorErrorKind.Alloc) return PackError.OutOfMemory;
      errGeneric("{}: {}", [message, formatted(f => errorFmt(err, f))]);
      crash();
    };
    throw new ThrownPackError(f(e.error));
  }
}

/** `E.String` erases the lifetime of its bytes, so these have to outlive the printing of the AST. */
function stringProperty(key: Bytes, value: Bytes): Property {
  const key2 = Expr.init(pinned(EString.init(key)), LOC_EMPTY, ownIntoDataStore);
  const init = Expr.init(pinned(EString.init(value)), LOC_EMPTY, ownIntoDataStore);
  return new Property(
    /* initializer */ null,
    PropertyKind.Normal,
    /* flags */ PROPERTY_NONE,
    /* classStaticBlock */ null,
    /* tsDecorators */ [],
    key2,
    /* value */ init,
    { kind: MetadataKind.MNone },
  );
}

function objectExpr(properties: Pinned<Vec<Pinned<Property>>>): Expr {
  "use inline";
  const properties2 = pinned(vecFromIter2(properties));
  return Expr.init(
    new EObject(
      properties2.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    LOC_EMPTY,
    ownIntoDataStore,
  );
}

/**
 * A thread that is blocked reading stdin cannot be stopped. When `--recursive` needs another
 * login, it reuses the thread that is still waiting for ENTER instead of starting a second one.
 */
export class WebLogin implements Value {
  constructor(
    /** The URL that pressing ENTER opens. `null` once the login has finished. */
    public authUrl: Bytes | null,
    public waitsForEnter: boolean,
  ) {}
}

export const WEB_LOGIN: Pinned<WebLogin> = newMutex<Pinned<WebLogin>>(pinned(new WebLogin(null, false)));

/**
 * What `bun publish` sends. The scripts are `null` when publishing a tarball, which doesn't run
 * any.
 */
export class Context implements Value {
  constructor(
    public packageName: Bytes,
    readonly packageVersion: Bytes,
    readonly tarballBytes: Bytes,
    readonly normalizedPkgInfo: Bytes,
    readonly publishScript: Bytes | null,
    readonly postpublishScript: Bytes | null,
  ) {}

  moved(): Context {
    return new Context(
      this.packageName,
      this.packageVersion,
      this.tarballBytes,
      this.normalizedPkgInfo,
      this.publishScript,
      this.postpublishScript,
    );
  }

  /** `bun publish path/to/tarball.tgz` */
  static fromTarballPath(manager: PackageManager, originalCwd: Bytes, tarballPath: Bytes): Context {
    const spelling = typedSpelling(originalCwd, tarballPath, fromPortable);
    const absTarballPath = pinned(GenericPath.resolve([originalCwd, cowDeref_U8s(spelling)]));
    absTarballPath.copyTrailingSepFrom(tarballPath);
    const tarballBytes = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), absTarballPath.asSlice()), ThrownSysErrorError);
    if (tarballBytes instanceof ThrownSysErrorError) {
      errSys(tarballBytes.error, "failed to read tarball: '{}'", [asUtf8(tarballPath)]);
      crash();
    }
    let maybePackageJsonContents: Bytes | null = null;
    let maybeReadme: ReadmeInfo | null = null;
    const files = pinned(new Vec<Pinned<Buf>>());
    const reader = pinned(archiveOk(openMemory(tarballBytes.bytes(), Dialect.Npm), "failed to read tarball"));
    const osPathBuf = pinned(new Buf());
    let unpackedSize: usize = 0;
    let totalFiles: usize = 0;
    print("\n");
    for (;;) {
      const entry = archiveOk_OptionReaderEntry(reader.nextEntry(), "failed to read archive header");
      if (entry === null) break;
      const pathname = osPath(entry, osPathBuf);
      const kind = entry.kind();
      const size = usizeOf(wrapU64(maxI64(entry.size, 0n)));
      unpackedSize += size;
      totalFiles += bitOf(kind === FileKind.File);
      // this is option `strip: 1` (npm expects a `package/` prefix for all paths)
      const position = positionFrom(0, pathname.length, i => isSep(pathname[i]));
      const stripped = position !== null ? pathname.subarray(position + 1) : null;
      if (stripped !== null && stripped.length === 0) continue;
      const p = bunCoreFmtSize(size, false);
      const p2 = fmtOsPath(stripped ?? pathname, PathFormatOptions.default());
      printTintedTo(Destination.Stdout, c => `${c.b}${c.cyan}packed${c.r} ${displayed(p)} ${formatted(f => p2.fmt2(f))}\n`);
      if (stripped === null) continue;
      if (kind !== FileKind.File) continue;
      files.push(Buf.of(stripped));
      if (stripped.some(x => isSep(x))) continue;
      if (maybePackageJsonContents === null && eqlCaseInsensitiveT(stripped, letters("package.json"))) {
        const contents = pinned(new Buf());
        archiveOk_Unit(reader.readData(size, contents), "failed to read archive data");
        maybePackageJsonContents = contents.bytes();
      } else if (maybeReadme === null && isReadmeFilename(stripped)) {
        const filename = pinned(Buf.of(stripped));
        const contents = pinned(new Buf());
        archiveOk_Unit(reader.readData(size, contents), "failed to read archive data");
        maybeReadme = new ReadmeInfo(filename, contents);
      }
    }
    if (maybePackageJsonContents === null) {
      errGeneric("failed to find package.json in tarball '{}'", [asUtf8(tarballPath)]);
      crash();
    }
    const packageJsonContents2 = maybePackageJsonContents;
    const jsonSource = pinned(Source.initPathString(letters("package.json"), packageJsonContents2));
    const packageJsonUtf8 = parsePackageJsonUtf8(jsonSource, logMut(manager));
    if (packageJsonUtf8 instanceof ThrownParsersErrorError) {
      if (packageJsonUtf8 instanceof ThrownParsersErrorError && packageJsonUtf8.error.kind === ParsersErrorErrorKind.Alloc)
        throw new ThrownPackError(PackError.OutOfMemory);
      logMut(manager).print(errorWriter());
      errGeneric("failed to parse tarball package.json");
      crash();
    }
    const j = packageJsonUtf8;
    let json = j;
    dropShadowedProperties(json);
    if (isPrivatePackage(json)) throw new ThrownPackError(PackError.PrivatePackage);
    const stringCloned = json.getStringCloned(letters("name"));
    if (stringCloned === null) throw new ThrownPackError(PackError.MissingPackageName);
    const packageName = kept(stringCloned);
    let isScoped: boolean;
    try {
      isScoped = isScopedPackageName(packageName);
    } catch (e) {
      if (!(e instanceof ThrownPackageNameError)) throw e;
      throw new ThrownPackError(PackError.InvalidPackageName);
    }
    manager.options.applyPublishConfig(json, packageName);
    publishCommandRefuseProvenance(manager, json);
    if (manager.options.publishConfig.access === Access.Restricted && !isScoped)
      throw new ThrownPackError(PackError.RestrictedUnscopedPackage);
    const jsonPackageVersion = json.getStringCloned(letters("version"));
    if (jsonPackageVersion === null) throw new ThrownPackError(PackError.MissingPackageVersion);
    const version = publishedVersion(jsonPackageVersion);
    if (version === null) throw new ThrownPackError(PackError.InvalidPackageVersion);
    const packageVersion = kept(version);
    publishCommandRefuseTag(manager, packageVersion);
    const shasum = zeros(20);
    let sha1 = sha1Init();
    sha1 = sha1Update(sha1, tarballBytes.bytes());
    sha1 = sha1Final(sha1, shasum);
    const integrity = zeros(64);
    let sha512 = sha512Init();
    sha512 = sha512Update(sha512, tarballBytes.bytes());
    sha512 = sha512Final(sha512, integrity);
    const ref = new Ref<Expr>(json);
    const normalizedPkgInfo = publishCommandNormalizedPackage(
      manager,
      { kind: PackageFilesKind.Tarball, value: files.all() },
      packageName,
      packageVersion,
      ref,
      jsonSource,
      shasum,
      integrity,
      maybeReadme,
    );
    json = ref.value;
    CliPackCommandContext.printSummary(
      new Stats(unpackedSize, totalFiles, /* packedSize */ tarballBytes.length, /* bundledDeps */ 0),
      shasum,
      integrity,
      manager.options.logLevel,
    );
    return new Context(
      packageName,
      packageVersion,
      tarballBytes.bytes(),
      normalizedPkgInfo,
      /* publishScript */ null,
      /* postpublishScript */ null,
    );
  }

  /** For `bun publish` without a tarball path. Packs the package at `absPackageJsonPath`. */
  static fromWorkspace(ctx: ContextData, manager: PackageManager, absPackageJsonPath: Bytes): Context {
    const packCtx = pinned(new CliPackCommandContext(manager, ctx, new Vec<BundledDep>(), Stats.default()));
    const context = caught(() => pack(packCtx, absPackageJsonPath, true), ThrownPackError);
    if (!(context instanceof ThrownPackError)) return context!.moved();
    const err = context.error;
    publishCommandReportPackErrorAndCrash(err);
  }
}

/** Fails if provenance was requested. Publishing without the statement would look like success. */
export function publishCommandRefuseProvenance(manager: PackageManager, packageJson: Expr): void {
  const askedBy = manager.options.provenanceAskedBy(packageJson, envMut(manager));
  if (askedBy !== null) {
    errGeneric("{} is not supported yet: bun publish cannot generate provenance statements", [askedBy]);
    crash();
  }
}

/**
 * Rejects the tags that `npm publish` rejects. Call this after `--tag` and `publishConfig.tag`
 * have been applied.
 */
export function publishCommandRefuseTag(manager: PackageManager, packageVersion: Bytes): void {
  const tag = manager.options.publishConfig.tag;
  if (dependencyVersionTagInfer(tag) === DependencyVersionTag.Npm) {
    errGeneric('invalid tag "{}": cannot be a version or range', [asUtf8(tag)]);
    crash();
  }
  const version = SlicedString.init(packageVersion, packageVersion);
  if (tag.length === 0 && VersionType.parseExact(version)?.tag.hasPre() === true) {
    errGeneric('prerelease needs a tag: {} would become "latest"', [asUtf8(packageVersion)]);
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} pass a tag, for example ${c.b}bun publish --tag next${c.r}, or ${c.b}--tag latest${c.r} to publish it as "latest" anyway\n`,
    );
    crash();
  }
}

export function publishCommandExec(ctx: ContextData): void {
  "use tool";
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun publish ${c.r}${c.d}v${p}${c.r}\n`);
  flush();
  const cli = CommandLineArguments.parse(Subcommand.Publish);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  // `bun --filter='*' publish` means "run every workspace's `publish` script", not "publish
  // every workspace".
  const iterator = argvIntoIter(argv());
  let flag: Bytes | null = null;
  let count = 0;
  for (let arg: Bytes | null = iterator.next(); arg !== null; arg = iterator.next()) {
    if (!(count++ >= 1)) continue;
    if (isText(arg, "publish")) break;
    if (
      isText(arg, "-r") ||
      isText(arg, "--recursive") ||
      isText(arg, "--filter") ||
      startsWithText(arg, "--filter=") ||
      startsWithText(arg, "-F")
    ) {
      flag = arg;
      break;
    }
  }
  if (flag !== null) {
    errGeneric('refusing to publish: {} must come after "publish"', [formatted(f => escapeControlCharsFmt_BStr(flag, f))]);
    const p02 = flag;
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} use ${c.b}bun publish ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}, or ${c.b}bun run --filter='*' publish${c.r} to run "publish" scripts\n`,
    );
    crash();
  }
  const packageManager = init(ctx, cli, Subcommand.Publish);
  if (packageManager instanceof ThrownInstallErrorError) {
    const err = packageManager.error;
    if (!logLevelIsSilent(cli.logLevel)) {
      if (err.kind === InstallErrorErrorKind.MissingPackageJSON) errGeneric("missing package.json, nothing to publish");
      errGeneric("failed to initialize bun install: {}", [installErrorErrorName(err)]);
    }
    crash();
  }
  const [manager, originalCwd] = packageManager;
  if (cli.positionals.length > 1) {
    if (publishCommandIsWorkspacePublish(manager)) {
      errGeneric("--recursive and --filter cannot be used with a tarball path");
      crash();
    }
    const tarballPath = cli.positionals[1];
    const result = caught((): Pinned<Context> => Context.fromTarballPath(manager, originalCwd, tarballPath), ThrownPackError);
    if (result instanceof ThrownPackError) {
      const err = result.error;
      publishCommandReportPackErrorAndCrash(err);
    }
    const context = result as Pinned<Context>;
    if (handleOom<boolean>(publishCommandPublish(manager, context))) publishCommandPrintPublished(manager, context);
    return;
  }
  if (publishCommandIsWorkspacePublish(manager)) {
    publishCommandExecWorkspaces(ctx, manager, originalCwd);
    return;
  }
  const absPackageJsonPath = zStrToZbox(zBoxAsZstr(manager.originalPackageJsonPath));
  const context = pinned(Context.fromWorkspace(ctx, manager, zBoxAsZstr(absPackageJsonPath)));
  if (handleOom(publishCommandPublish(manager, context)))
    publishCommandFinishDirectoryPublish(ctx, manager, context, zBoxAsZstr(absPackageJsonPath));
}

function publishCommandReportPackErrorAndCrash(err: PackError): never {
  let fmt: string;
  switch (err) {
    case PackError.OutOfMemory:
      unreachable();
    case PackError.MissingPackageName:
      fmt = "missing `name` string in package.json";
      break;
    case PackError.MissingPackageVersion:
      fmt = "missing `version` string in package.json";
      break;
    case PackError.InvalidPackageName:
      fmt = "package.json `name` and `version` fields must be non-empty strings";
      break;
    case PackError.InvalidPackageVersion:
      fmt = "package.json `version` is not a valid semver version";
      break;
    case PackError.RestrictedUnscopedPackage:
      fmt = "unable to restrict access to unscoped package";
      break;
    default:
      fmt = "attempted to publish a private package";
      break;
  }
  errGeneric(fmt);
  crash();
}

/**
 * For `-r` and `--filter`. Packs every selected workspace, then publishes them, dependencies
 * first.
 */
function publishCommandExecWorkspaces(ctx: ContextData, manager: PackageManager, originalCwd: Bytes): void {
  // Each with the options as its `publishConfig` left them.
  const packed = pinned(new Vec<[Bytes, Pinned<PublishTarget>, Pinned<Context>]>());
  for (const absPackageJsonPath of selectedInDependencyOrder(manager, originalCwd).all()) {
    const absPackageJsonPath2 = zBoxFromBytes(absPackageJsonPath);
    // Copied, because the scripts that `pack()` runs invalidate the cache that this points
    // into.
    const root = packageJsonEntry(manager, zBoxAsZstr(absPackageJsonPath2)).root;
    const stringField = (key: Bytes): Bytes => {
      const value = root.get(key);
      const value2 = value !== null ? value.asUtf8StringLiteral() : null;
      return kept(value2 ?? NOTHING);
    };
    const name = stringField(letters("name"));
    const version = stringField(letters("version"));
    if (isPrivatePackage(root)) {
      const p = escapeControlChars(name.length === 0 ? zBoxAsBytes(absPackageJsonPath2) : name);
      printTintedTo(Destination.Stdout, c => `${c.d}skipped ${formatted(f => escapeControlCharsFmt_BStr(p, f))}: private${c.r}\n`);
      continue;
    }
    const cliTarget = pinned(manager.options.publishTarget(name));
    // Asked before its scripts run. `pack()` reports a name or version that is not one.
    const version2 = publishedVersion(version);
    if (version2 !== null && name.length !== 0) {
      const version = withoutBuildTag(version2);
      manager.options.applyPublishConfig(root, name);
      handleOom2(true);
      const registry = scopeForPackageName(manager, name);
      publishCommandRequireCredentials(registry);
      const exists = publishCommandCheckPackageVersionExists(manager, name, version, registry);
      manager.options.setPublishTarget(cliTarget);
      handleOom2(true);
      if (exists) {
        const p = name;
        const p2 = version;
        printTintedTo(
          Destination.Stdout,
          c =>
            `${c.d}skipped ${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))}: already on the registry${c.r}\n`,
        );
        continue;
      }
    }
    const p = name;
    printTintedTo(Destination.Stdout, c => `\n${c.b}${c.magenta}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`);
    const context = pinned(Context.fromWorkspace(ctx, manager, zBoxAsZstr(absPackageJsonPath2)));
    const target = pinned(manager.options.publishTarget(name));
    manager.options.setPublishTarget(cliTarget);
    handleOom2(true);
    packed.push([absPackageJsonPath2, target, context]);
  }
  const bytess = packed.all();
  for (const [absPackageJsonPath, target, context] of bytess) {
    manager.options.setPublishTarget(target);
    handleOom2(true);
    const p = context.packageName;
    printTintedTo(Destination.Stdout, c => `\n${c.b}${c.magenta}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`);
    if (handleOom<boolean>(publishCommandPublish(manager, context)))
      publishCommandFinishDirectoryPublish(ctx, manager, context, zBoxAsZstr(absPackageJsonPath));
  }
}

function publishCommandPrintPublished(manager: PackageManager, context: Pinned<Context>): void {
  const p = context.packageName;
  const p2 = withoutBuildTag(context.packageVersion);
  const managerP = manager.options.dryRun ? " (dry-run)" : "";
  printTintedTo(
    Destination.Stdout,
    c =>
      `\n${c.green} +${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${managerP}\n`,
  );
}

/** The ` + name@version` line, then the `publish` and `postpublish` scripts of the package. */
function publishCommandFinishDirectoryPublish(
  ctx: ContextData,
  manager: PackageManager,
  context: Pinned<Context>,
  absPackageJsonPath: Bytes,
): void {
  publishCommandPrintPublished(manager, context);
  if ((manager.options.do_ & DO_RUN_SCRIPTS) !== DO_RUN_SCRIPTS) return;
  const absWorkspacePath = withoutTrailingSep(dirnameOrRoot(absPackageJsonPath));
  const scriptEnv = envMut(manager);
  // `pack()` left the last three describing the package it packed last.
  const variables: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
    [letters("npm_command"), letters("publish")],
    [letters("npm_package_json"), absPackageJsonPath],
    [letters("npm_package_name"), context.packageName],
    [letters("npm_package_version"), context.packageVersion],
  ];
  for (const [key, value] of [variables[0], variables[1], variables[2], variables[3]] as const) scriptEnv.map.put(key, value);
  const scripts: [[Bytes, Bytes | null], [Bytes, Bytes | null]] = [
    [letters("publish"), context.publishScript],
    [letters("postpublish"), context.postpublishScript],
  ];
  const bytess: Lasting<[Bytes, Bytes | null][]> = [scripts[0], scripts[1]];
  for (const [name, script] of bytess) {
    if (script === null) continue;
    const result = failureOf(
      () =>
        runCommandRunLifecycleScriptForeground(
          ctx,
          script,
          name,
          absWorkspacePath,
          scriptEnv,
          manager.options.logLevel === LogLevel.Silent,
        ),
      ThrownRuntimeErrorError,
    );
    if (result instanceof ThrownRuntimeErrorError) {
      const e = result.error;
      if (e.kind === RuntimeErrorErrorKind.MissingShell) {
        errGeneric("failed to find shell executable to run {} script", [asUtf8(name)]);
        crash();
      }
      throw new ThrownRuntimeErrorError(e);
    }
  }
}

function publishCommandCheckPackageVersionExists(
  manager: PackageManager,
  packageName: Bytes,
  version: Bytes,
  registry: Pinned<Scope>,
): boolean {
  const packageUrl = pinned(publishCommandPackageUrl(registry, packageName));
  const responseBuf = MutableString.init(0x400);
  const authorization = registry.authorization(packageUrl);
  const pairs = pinned(vecOf<[Bytes, Bytes]>([[letters("accept"), letters("application/json")]]));
  if (authorization !== null) pairs.push([letters("authorization"), authorization.bytes()]);
  const headers = HeaderBuilder.fromPairs(pairs.all());
  const req = registryRequest(manager, Method.GET, packageUrl, headers.entries.moved(), headers.content.writtenSlice(), NOTHING);
  let reqLives = true;
  try {
    let res: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      reqLives = false;
      res = sendWithRetries(manager, req, responseBuf);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      res = e;
    }
    if (!!(res instanceof ThrownHttpErrorError)) return false;
    publishCommandPrintNpmNotice(res);
    if (res.response.statusCode !== 200) return false;
    const source = pinned(Source.initPathString(letters("???"), responseBuf.list.bytes()));
    const log = Log.init();
    const json = parseUtf8(source, log);
    if (!!(json instanceof ThrownParsersErrorError)) return false;
    const jsonLetters = json.get(letters("versions"));
    return jsonLetters !== null && jsonLetters.get(version) !== null;
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
}

function publishCommandIsWorkspacePublish(manager: PackageManager): boolean {
  "use inline";
  return doRecursive(manager.options.do_) || manager.options.filterPatterns.length !== 0;
}

function publishCommandRequireCredentials(registry: Pinned<Scope>): void {
  if (registry.authorizationParts(registry.url.url()) === null) {
    errGeneric("missing authentication (run <cyan>`bunx npm login`<r>)");
    crash();
  }
}

function publishCommandPackageUrl(registry: Pinned<Scope>, packageName: Bytes): URL {
  const href = `${asUtf8(withoutTrailingSlash(registry.url.href))}/${displayed(dependencyUrl(packageName))}`;
  return URL.parse(cliDupe(bytesNear(href)));
}

function publishCommandPrintNpmNotice(res: HTTPResponseMetadata): void {
  const notice = res.headerIfOtherIsAbsent(letters("npm-notice"), letters("x-local-cache"));
  if (notice !== null) {
    outputPrintError("\n");
    const p = notice;
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`);
    flush();
  }
}

function publishCommandSendOrCrash(req: AsyncHTTP, responseBuf: Pinned<MutableString>, failure: string): HTTPResponseMetadata {
  let reqLives = true;
  try {
    let res: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      reqLives = false;
      res = AsyncHTTP.sendSync(req, responseBuf);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      res = e;
    }
    if (!(res instanceof ThrownHttpErrorError)) {
      publishCommandPrintNpmNotice(res);
      return res;
    }
    if (res instanceof ThrownHttpErrorError && res.error.kind === HttpErrorErrorKind.Alloc) givenUp();
    if (!(res instanceof ThrownHttpErrorError)) unreachable();
    outputErr(errorErrNameName(res.error), failure);
    crash();
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
  unreachable();
}

/**
 * Returns false if `--tolerate-republish` is set and the registry already had this
 * `name@version`, so nothing was sent.
 */
function publishCommandPublish(manager: PackageManager, ctx: Pinned<Context>): boolean {
  const registry = scopeForPackageName(manager, ctx.packageName);
  const registryUrl = pinned(registry.url.url());
  publishCommandRequireCredentials(registry);
  if (manager.options.publishConfig.tolerateRepublish) {
    const versionWithoutBuildTag = withoutBuildTag(ctx.packageVersion);
    if (publishCommandCheckPackageVersionExists(manager, ctx.packageName, versionWithoutBuildTag, registry)) {
      const p = versionWithoutBuildTag;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} Registry already knows about version ${formatted(f => escapeControlCharsFmt_BStr(p, f))}; skipping.\n`,
      );
      flush();
      return false;
    }
  }
  // continues from `printSummary`
  const registryHref = registryUrl.hrefWithoutAuth();
  const access = manager.options.publishConfig.access;
  const p = escapeControlChars(manager.options.publishConfig.tag.length !== 0 ? manager.options.publishConfig.tag : letters("latest"));
  const p2 = access !== null ? accessAsStr(access) : "default";
  const p3 = withoutTrailingSlash(registryHref);
  printTintedTo(
    Destination.Stdout,
    c =>
      `${c.b}${c.blue}Tag${c.r}: ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n${c.b}${c.blue}Access${c.r}: ${p2}\n${c.b}${c.blue}Registry${c.r}: ${formatted(f => escapeControlCharsFmt_BStr(p3, f))}/\n`,
  );
  if (manager.options.dryRun) return true;
  const publishReqBody = publishCommandConstructPublishRequestBody(manager, ctx);
  const publishHeaders = pinned(
    publishCommandConstructPublishHeaders(
      manager,
      registry,
      publishReqBody.length,
      manager.options.publishConfig.otp.length !== 0 ? manager.options.publishConfig.otp : null,
    ),
  );
  const responseBuf = MutableString.init(0x400);
  const publishUrl = pinned(publishCommandPackageUrl(registry, ctx.packageName));
  const req = registryRequest(
    manager,
    Method.PUT,
    publishUrl.clone(),
    publishHeaders.entries,
    publishHeaders.content.writtenSlice(),
    publishReqBody,
  );
  const res = publishCommandSendOrCrash(req, responseBuf, "failed to publish package");
  if (res.response.statusCode < 400) return true;
  let promptForOtp: boolean;
  block: {
    if (res.response.statusCode !== 401) {
      promptForOtp = false;
      break block;
    }
    const wwwAuthenticate = res.header(letters("www-authenticate"));
    if (wwwAuthenticate === null) {
      promptForOtp = contains(responseBuf.list.bytes(), letters("one-time pass"));
      break block;
    }
    const iter = split(wwwAuthenticate, letters(","));
    for (let part = iter.next(); part !== null; part = iter.next()) {
      const trimmed = trim(part, WHITESPACE_CHARS);
      if (isSameInAnyCase(trimmed, letters("ipaddress"), true)) {
        errGeneric("login is not allowed from your IP address");
        crash();
      }
      if (isSameInAnyCase(trimmed, letters("otp"), true)) {
        promptForOtp = true;
        break block;
      }
    }
    errGeneric("unable to authenticate, need: {}", [formatted(f => escapeControlCharsFmt_BStr(wwwAuthenticate, f))]);
    crash();
  }
  if (!promptForOtp) responseError(publishUrl.href, res, [ctx.packageName, ctx.packageVersion], responseBuf, false);
  const otp = publishCommandGetOtp(manager, ctx, registry, responseBuf);
  const otpHeaders = pinned(publishCommandConstructPublishHeaders(manager, registry, publishReqBody.length, otp));
  responseBuf.reset();
  const otpReq = registryRequest(
    manager,
    Method.PUT,
    publishUrl.clone(),
    otpHeaders.entries,
    otpHeaders.content.writtenSlice(),
    publishReqBody,
  );
  const otpRes = publishCommandSendOrCrash(otpReq, responseBuf, "failed to publish package");
  if (otpRes.response.statusCode >= 400) responseError(publishUrl.href, otpRes, [ctx.packageName, ctx.packageVersion], responseBuf, true);
  return true;
}

function publishCommandGetOtp(
  manager: PackageManager,
  ctx: Pinned<Context>,
  registry: Pinned<Scope>,
  responseBuf: Pinned<MutableString>,
): Bytes {
  const managerLog = logMut(manager);
  const resSource = pinned(Source.initPathString(letters("???"), responseBuf.list.bytes()));
  block: {
    const json = parseUtf8(resSource, managerLog);
    if (json instanceof ThrownParsersErrorError) {
      if (json instanceof ThrownParsersErrorError && json.error.kind === ParsersErrorErrorKind.Alloc) givenUp();
      // https://github.com/npm/cli/blob/63d6a732c3c0e9c19fd4d147eaa5cc27c29b168d/node_modules/npm-registry-fetch/lib/check-response.js#L65
      // invalid json is ignored
      break block;
    }
    const authUrlStr = json.getStringCloned(letters("authUrl"));
    if (authUrlStr === null) break block;
    // The thread that opens it outlives `bump`.
    const authUrlStr2 = cliDupe(authUrlStr);
    const authUrl = pinned(URL.parse(authUrlStr2));
    const shownAuthUrl = formatted(f => escapeControlCharsFmt_BStr(authUrlStr2, f));
    // ENTER only opens a URL that the box shows exactly as it is, with nothing escaped.
    const authUrlIsWeb = (authUrl.isHttp() || authUrl.isHttps()) && isText(authUrlStr2, shownAuthUrl);
    const doneUrlStr = json.getStringCloned(letters("doneUrl"));
    if (doneUrlStr === null) break block;
    const doneUrl = pinned(URL.parse(cliDupe(doneUrlStr)));
    const registryUrl = pinned(registry.url.url());
    if (
      !(doneUrl.isHttp() || doneUrl.isHttps()) ||
      !isSame(doneUrl.protocol, registryUrl.protocol) ||
      !isSame(doneUrl.hostname, registryUrl.hostname) ||
      doneUrl.getPortAuto() !== registryUrl.getPortAuto()
    )
      break block;
    if (authUrlIsWeb) {
      printTintedTo(Destination.Stdout, c => `\nAuthenticate your account at (press ${c.b}ENTER${c.r} to open in browser):\n`);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, `\nAuthenticate your account at:\n`);
    } else {
      printTo(Destination.Stdout, `\nAuthenticate your account at:\n`);
    }
    const [horizontal, vertical, topLeft, topRight, bottomLeft, bottomRight]: Lasting<string[]> = enableAnsiColorsStdout()
      ? ["\xe2\x94\x80", "\xe2\x94\x82", "\xe2\x94\x8c", "\xe2\x94\x90", "\xe2\x94\x94", "\xe2\x94\x98"]
      : ["-", "|", "|", "|", "|", "|"];
    const line = horizontal.repeat(shownAuthUrl.length + 2);
    print(`${topLeft}${line}${topRight}\n${vertical} `);
    printTintedTo(Destination.Stdout, c => `${c.b}${shownAuthUrl}${c.r}`);
    print(` ${vertical}\n${bottomLeft}${line}${bottomRight}\n`);
    flush();
    // on another thread because pressing enter is not required
    if (authUrlIsWeb) {
      const login = mutexLock(WEB_LOGIN);
      login.authUrl = authUrlStr2;
      const old = login.waitsForEnter;
      login.waitsForEnter = true;
      if (!old) pressEnterToOpenInBrowser();
    }
    const authHeaders = pinned(publishCommandConstructPublishHeaders(manager, registry, null, null));
    for (;;) {
      responseBuf.reset();
      const req = registryRequest(
        manager,
        Method.GET,
        doneUrl.clone(),
        new MultiArrayListHeaderEntry(authHeaders.entries.name.clone(), authHeaders.entries.value.clone(), authHeaders.entries.len),
        authHeaders.content.writtenSlice(),
        NOTHING,
      );
      const res = publishCommandSendOrCrash(req, responseBuf, "failed to send OTP request");
      if (res.response.statusCode === 202) {
        const header = res.header(letters("retry-after"));
        let x: u32 | null;
        if (header !== null) {
          const trimmed = trim(header, WHITESPACE_CHARS);
          x = orNull(() => parseInt<u32>(trimmed, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
        } else {
          x = null;
        }
        const milliseconds: u64 = x !== null ? u64(x) * 1000n : 500n;
        sleep(saturatingMulU64(milliseconds, 0xf4240n));
      } else {
        if (res.response.statusCode === 200) {
          mutexLock(WEB_LOGIN).authUrl = null as Bytes | null;
          const otpDoneSource = pinned(Source.initPathString(letters("???"), responseBuf.list.bytes()));
          const j = parseUtf8(otpDoneSource, managerLog);
          if (j instanceof ThrownParsersErrorError) {
            if (j instanceof ThrownParsersErrorError && j.error.kind === ParsersErrorErrorKind.Alloc) givenUp();
            outputErr("WebLogin", "failed to parse response json");
            crash();
          }
          const token = j.getStringCloned(letters("token"));
          if (token === null) {
            outputErr("WebLogin", "missing `token` field in response JSON");
            crash();
          }
          if (breaksHeaderLine(token)) {
            outputErr("WebLogin", "invalid `token` field in response json");
            crash();
          }
          return kept(token);
        }
        responseError(doneUrl.href, res, [ctx.packageName, ctx.packageVersion], responseBuf, false);
      }
    }
  }
  const result = caught(
    (): Pinned<Buf> => initCommandPrompt("\nThis operation requires a one-time password.\nEnter OTP: ", NOTHING),
    ThrownRuntimeErrorError,
  );
  if (!(result instanceof ThrownRuntimeErrorError)) return result.bytes();
  if (result instanceof ThrownRuntimeErrorError && result.error.kind === RuntimeErrorErrorKind.Alloc) givenUp();
  if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
  outputErr(runtimeErrorErrNameName(result.error), "failed to read OTP input");
  crash();
}

export function publishCommandNormalizedPackage(
  manager: PackageManager,
  files: PackageFiles,
  packageName: Bytes,
  packageVersion: Bytes,
  json: Ref<Expr>,
  jsonSource: Pinned<Source>,
  shasum: Bytes,
  integrity: Bytes,
  readme: ReadmeInfo | null,
): Bytes {
  const registry = scopeForPackageName(manager, packageName);
  const versionWithoutBuildTag = withoutBuildTag(packageVersion);
  // `E.String` erases the lifetime of its bytes, so `cliDupe` keeps them alive through
  // printing.
  Expr.setString(json, letters("version"), cliDupe(versionWithoutBuildTag));
  const integrityFmt = cliDupe(bytesNear(displayed(fmtIntegrity(integrity, false))));
  const shasumFmt = cliDupe(bytesNear(formatted(f => hexBytesFmt(shasum, f, true))));
  const id = `${asUtf8(packageName)}@${asUtf8(versionWithoutBuildTag)}`;
  Expr.setString(json, letters("_id"), cliDupe(bytesNear(id)));
  Expr.setString(json, letters("_integrity"), integrityFmt);
  Expr.setString(json, letters("_nodeVersion"), bytesNear(REPORTED_NODEJS_VERSION));
  // TODO: npm version
  Expr.setString(json, letters("_npmVersion"), letters("10.8.3"));
  Expr.setString(json, letters("integrity"), integrityFmt);
  Expr.setString(json, letters("shasum"), shasumFmt);
  // Like `npm publish` does. A `readme` in package.json takes precedence.
  if (readme !== null) {
    if (json.value.get(letters("readme")) === null) {
      Expr.setString(json, letters("readme"), cliDupe(readme.contents.bytes()));
      // Always http, never https, as in npm's libnpmpublish/lib/publish.js.
      Expr.setString(json, letters("readmeFilename"), cliDupe(readme.filename.bytes()));
    }
  }
  const tarball = `http://${asUtf8(withoutTrailingSlash(withoutPrefix(withoutPrefix(registry.url.url().hrefWithoutAuth(), letters("https://")), letters("http://"))))}/${asUtf8(packageName)}/-/${displayed(fmtTarballFilename(packageName, packageVersion, TarballNameStyle.Raw))}`;
  json.value = json.value.set(
    letters("dist"),
    objectExpr(
      vecOf<Pinned<Property>>([
        stringProperty(letters("integrity"), integrityFmt),
        stringProperty(letters("shasum"), shasumFmt),
        stringProperty(letters("tarball"), cliDupe(bytesNear(tarball))),
      ]),
    ),
  );
  publishCommandNormalizeBin(json, packageName, files);
  const bufferWriter = pinned(BufferWriter.init());
  const writer = pinned(Writer.init(bufferWriter));
  const result = printJson(writer, json.value, jsonSource, new PrintJsonOptions(Indentation.default(), null, true));
  if (result instanceof ThrownJsPrinterErrorError) {
    const e = result.error;
    if (equalsError(e, { kind: JsPrinterErrorErrorKind.Alloc })) givenUp();
    errGeneric("failed to print normalized package.json: {}", [jsPrinterErrorErrorName(e)]);
    crash();
  }
  return kept(writer.ctx.writtenWithoutTrailingZero());
}

/** The first README `readdir` returns, as `npm publish` picks it. */
export function publishCommandFindWorkspaceReadme(absWorkspacePath: Bytes): ReadmeInfo | null {
  const workspaceDir: Pinned<Dir> | null = orNull(() => Dir.open(absWorkspacePath), ThrownSysErrorError);
  if (workspaceDir === null) return null;
  try {
    const iter = iterate(workspaceDir.fd);
    for (;;) {
      const entry = nextDirEntry(iter, NOTHING);
      if (entry === null) break;
      const name = entry.name;
      // Symlinks are not packed, so a symlinked README is not the readme either.
      if (entry.kind === FileKind.File && isReadmeFilename(name)) {
        const filename = pinned(Buf.of(name));
        const contents: Pinned<Buf> | null = orNull(() => File.readFrom(workspaceDir, name), ThrownSysErrorError);
        if (contents === null) return null;
        return new ReadmeInfo(filename, contents);
      }
    }
    return null;
  } finally {
    workspaceDir.drop();
  }
}

/** Adds `key: value`, unless `value` is the package root or outside of it. */
function publishCommandPushBin(binProps: Pinned<Vec<Pinned<Property>>>, key: Bytes, value: Bytes, files: PackageFiles): void {
  const target = zBoxAsZstr(pathInPackage(value));
  if (isPackageRootOrOutside(target)) return;
  if (!packageFilesHas(files, target)) {
    const p = target;
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} bin '${formatted(f => escapeControlCharsFmt_BStr(p, f))}' does not exist\n`,
    );
    flush();
  }
  binProps.push(stringProperty(cliDupe(key), cliDupe(target)));
}

function publishCommandNormalizeBin(json: Ref<Expr>, packageName: Bytes, files: PackageFiles): void {
  const useDirectoriesBin = nonEmptyBin(json.value) === null;
  const binQuery = json.value.asProperty(letters("bin"));
  if (binQuery !== null) {
    const binProps = pinned(new Vec<Pinned<Property>>());
    const data = binQuery.expr.data;
    if (data.kind === DataKind.EString) {
      const binStr = data.value;
      publishCommandPushBin(binProps, packageName, storeRefAsPtr<Pinned<EString>>(binStr)!.string(), files);
    } else if (data.kind === DataKind.EObject) {
      const binObj = data.value;
      for (const binProp of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(binObj)!.properties)) {
        const binPropKey = binProp.key;
        const key2 = binPropKey !== null ? dataAsEString(binPropKey.data) : null;
        if (!(key2 !== null && len(storeRefAsPtr<Pinned<EString>>(key2)!) !== 0)) continue;
        const key = pathInPackage(storeRefAsPtr<Pinned<EString>>(key2)!.string());
        if (zBoxIsEmpty(key)) continue;
        const expr = binProp.value;
        const value = expr !== null ? dataAsEString(expr.data) : null;
        if (value === null) continue;
        publishCommandPushBin(binProps, zBoxAsZstr(key), storeRefAsPtr<Pinned<EString>>(value)!.string(), files);
      }
    } else {
      // It isn't empty either, so "directories" isn't checked.
      return;
    }
    const next = objectExpr(binProps);
    const ref = new Ref<Data>(json.value.data);
    const result = dataEObjectMut(ref);
    json.value = json.value.withData(ref.value);
    const at = binQuery.i;
    vecSliceMut(result!.properties)[at].value = next;
  }
  // An empty "bin" is `{}` by now. The listing replaces it.
  if (!useDirectoriesBin) return;
  const jsonLetters = json.value.get(letters("directories"));
  const expr = jsonLetters !== null ? jsonLetters.get(letters("bin")) : null;
  const binDirStr = expr !== null ? expr.asString() : null;
  if (binDirStr === null) return;
  const binProps = pinned(new Vec<Pinned<Property>>());
  const normalizedBinDir = binSubpath(binDirStr, BinType.Dir);
  if (normalizedBinDir === null) return;
  if (files.kind !== PackageFilesKind.Folder) {
    const paths = files.value;
    for (const path of paths) {
      const below = stripPrefixBytes(path.bytes(), zBoxAsBytes(normalizedBinDir));
      if (below !== null && below.length > 1 && below[0] === ch("/"))
        binProps.push(stringProperty(cliDupe(basename(path.bytes())), cliDupe(path.bytes())));
    }
    if (binProps.length === 0) {
      const p = zBoxAsBytes(normalizedBinDir);
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} bin directory '${formatted(f => escapeControlCharsFmt_BStr(p, f))}' does not exist\n`,
      );
      flush();
      return;
    }
    json.value = json.value.set(letters("bin"), objectExpr(binProps));
    return;
  }
  const { root, absPath } = files;
  // The same rule as in pack: a file that isn't in the tarball isn't listed either.
  const kindWithoutFollowingSymlinks = binKindWithoutFollowingSymlinks(absPath, zBoxAsBytes(normalizedBinDir));
  const notPacked: string | null =
    kindWithoutFollowingSymlinks === FileKind.Directory
      ? null
      : kindWithoutFollowingSymlinks === FileKind.Unknown
        ? "does not exist"
        : "is not a directory";
  if (notPacked !== null) {
    const p = zBoxAsBytes(normalizedBinDir);
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} bin directory '${formatted(f => escapeControlCharsFmt_BStr(p, f))}' ${notPacked}\n`,
    );
    flush();
    return;
  }
  const result = caught(() => openat(root, zBoxAsZstr(normalizedBinDir), DIRECTORY, 0), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    errSys(result.error, "failed to open bin directory: '{}'", [asUtf8(zBoxAsBytes(normalizedBinDir))]);
    crash();
  }
  const fd = result as i32;
  const binDir = Dir.fromFd(fd);
  const dirs = pinned(vecOf<[Pinned<Dir>, Bytes]>([[binDir, kept(zBoxAsBytes(normalizedBinDir))]]));
  try {
    while (dirs.length > 0) {
      const [dir, dirSubpath] = dirs.pop();
      try {
        const iter = iterate(dir.fd);
        for (;;) {
          const entry = nextDirEntry(iter, dirSubpath);
          if (entry === null) break;
          const name = entry.name;
          // only using posix separators
          const join = pinned(new Buf());
          addAsUtf8(join, dirSubpath);
          join.addText(dirSubpath.length === 0 ? "" : "/");
          addAsUtf8(join, name);
          const subpath = cliDupe(join.bytes());
          if (name.length === 0 || (name.length === 1 && name[0] === ch(".")) || isText(name, "..")) continue;
          binProps.push(stringProperty(cliDupe(name), subpath));
          if (entry.kind === FileKind.Directory) {
            const result = caught(() => openat_Dir(dir, name, DIRECTORY, 0), ThrownSysErrorError);
            if (!!(result instanceof ThrownSysErrorError)) continue;
            const subdir = result as i32;
            dirs.push([Dir.fromFd(subdir), kept(subpath)]);
          }
        }
      } finally {
        dir.drop();
      }
    }
    json.value = json.value.set(letters("bin"), objectExpr(binProps));
    return;
  } finally {
    for (const dir of dirs.all()) dir[0].drop();
  }
}

function publishCommandConstructPublishHeaders(
  manager: PackageManager,
  registry: Pinned<Scope>,
  maybeJsonLen: usize | null,
  maybeOtp: Bytes | null,
): HeaderBuilder {
  const auth = manager.options.publishConfig.authType;
  const npmAuthType = maybeOtp !== null ? letters("legacy") : auth !== null ? bytesNear(authTypeAsStr(auth)) : letters("web");
  const ciName = detectCiName();
  const registryUrl = pinned(registry.url.url());
  // Every request these headers go on is on the registry's origin.
  const authorization = registry.authorization(registryUrl);
  const userAgent = `${user_agent} ${os_name} ${arch_name} workspaces/${publishCommandIsWorkspacePublish(manager)}${ciName !== null ? " ci/" : ""}${asUtf8(ciName ?? NOTHING)}`;
  const contentLength = maybeJsonLen !== null ? String(maybeJsonLen) : null;
  const pairs = pinned(
    vecOf<[Bytes, Bytes]>([
      [letters("accept"), letters("*/*")],
      [letters("accept-encoding"), letters("gzip,deflate")],
    ]),
  );
  if (authorization !== null) pairs.push([letters("authorization"), authorization.bytes()]);
  // not using `MimeType.json.value`, verdaccio will fail if it's anything other than `application/json`
  if (maybeJsonLen !== null) pairs.push([letters("content-type"), letters("application/json")]);
  pairs.push([letters("npm-auth-type"), npmAuthType]);
  if (maybeOtp !== null) pairs.push([letters("npm-otp"), maybeOtp]);
  pairs.push([letters("npm-command"), letters("publish")]);
  pairs.push([letters("user-agent"), bytesNear(userAgent)]);
  pairs.push([letters("Connection"), letters("keep-alive")]);
  pairs.push([letters("Host"), registryUrl.host]);
  if (contentLength !== null) pairs.push([letters("Content-Length"), bytesNear(contentLength)]);
  return HeaderBuilder.fromPairs(pairs.all()).moved();
}

function publishCommandConstructPublishRequestBody(manager: PackageManager, ctx: Pinned<Context>): Bytes {
  const tag = manager.options.publishConfig.tag.length !== 0 ? manager.options.publishConfig.tag : letters("latest");
  const encodedTarballLen = standardEncoderCalcSize(ctx.tarballBytes.length);
  const versionWithoutBuildTag = withoutBuildTag(ctx.packageVersion);
  const buf = pinned(new Buf(ctx.packageName.length * 5 + versionWithoutBuildTag.length * 4 + encodedTarballLen));
  buf.addShort(0x223a2264695f227bn, 8);
  addAsUtf8(buf, ctx.packageName);
  buf.addText('","name":"');
  addAsUtf8(buf, ctx.packageName);
  buf.push(34);
  const formatter = new Formatter();
  formatJsonStringUtf8(tag, jsonFormatterUTF8OptionsDefault()).fmt(formatter);
  buf.addText(',"dist-tags":{');
  buf.addText(formatter.text);
  buf.addShort(0x223an, 2);
  addAsUtf8(buf, versionWithoutBuildTag);
  buf.addShort(0x7d22n, 2);
  buf.addText(',"versions":{"');
  addAsUtf8(buf, versionWithoutBuildTag);
  buf.addShort(0x3a22n, 2);
  addAsUtf8(buf, ctx.normalizedPkgInfo);
  buf.push(125);
  const access = manager.options.publishConfig.access;
  if (access !== null) {
    buf.addText(',"access":"');
    buf.addText(accessAsStr(access));
    buf.push(34);
  } else {
    buf.addText(',"access":null');
  }
  const formatter2 = new Formatter();
  fmtTarballFilename(ctx.packageName, ctx.packageVersion, TarballNameStyle.Raw).fmt(formatter2);
  buf.addText(',"_attachments":{"');
  buf.addText(formatter2.text);
  buf.addText('":{"content_type":"application/octet-stream","data":"');
  encodeAppend(buf, ctx.tarballBytes);
  buf.addText('","length":');
  buf.addDigits(ctx.tarballBytes.length);
  buf.addShort(0x7d7d7dn, 3);
  return buf.bytes();
}
