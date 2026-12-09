"use on demand";
"use among threads";
import { wyhash11 } from "../../hash/wyhash.ts";
import { Buf, bytesOf64, concat, roomForAWhile, shrunkBytes, stripSuffix, trimAscii, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
} from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, unreachable } from "../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase, formatted, numberMin, u32OfFloat } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8, isSameInAnyCase } from "../../rust/highway.ts";
import { maxI64, minU64, nextMultipleOf, saturatingAddU32, usizeOf } from "../../rust/integers.ts";
import { allFrom, at4, positionFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed, givenUp, loadedAll } from "../../rust/pointers.ts";
import { copyRecords, loadedRecords, recordsMade, recordsOver } from "../../rust/records.ts";
import { swapWord } from "../../rust/threads.ts";
import { Vec, filled, madeTimes, pinned, shrunk, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import {
  Atomic,
  bitOf,
  bitsOf,
  ch,
  copyOver,
  floatOf,
  int,
  letters,
  load16,
  load32,
  load64,
  store16,
  store32,
  store64,
  subarray,
  swap,
  u64,
  wrapU64,
} from "dough";
import {
  type ArrayJSON,
  type EArray,
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  type PropertyJSON,
  jsonValueAsObject,
  jsonValueAsStr,
} from "../ast/e.ts";
import { type Data, DataKind, type Expr } from "../ast/expr.ts";
import { DEFAULT_LOG_LEVEL, LOC_EMPTY, Level, Log, Source, levelAtLeast } from "../ast/index.ts";
import { storeRefAsPtr, storeRefGet2 } from "../ast/nodes.ts";
import { bunBase64Decode, decodeLen } from "../base64/index.ts";
import { trim } from "../bun-alloc/index.ts";
import { detectCiName } from "../bun-core/ci-info.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { ThrownParseIntError, escapeControlCharsFmt_BStr, hexIntLower, parseInt, quote, redactedNpmUrl } from "../bun-core/fmt.ts";
import { arch_name, crash, handleOom, os_name, startTime, user_agent } from "../bun-core/global.ts";
import { withoutTrailingSlash } from "../bun-core/index.ts";
import { Destination, err as outputErr, errGeneric, outputPrintError, printTintedTo, printTo } from "../bun-core/output.ts";
import {
  contains,
  hasPrefixCaseInsensitive,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  isValidUtf8,
  split,
  startsWithChar,
} from "../bun-core/string/immutable.ts";
import { stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import {
  type Fd,
  MS_PER_DAY,
  standardEncode,
  standardEncoderCalcSize,
  timestamp,
  u64FromLeBytes,
  zStrFromSliceWithNul,
} from "../bun-core/util.ts";
import { parseDate } from "../bun-core/wtf.ts";
import { integerBitSetIsSet } from "../collections/bit-set.ts";
import {
  type IdentityContext,
  OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../collections/identity-context.ts";
import { sortIndices } from "../collections/index-sort.ts";
import { DataStruct, type Node } from "../collections/pool.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { HashMap } from "../collections/zig-hash-map.ts";
import { u64TryFromTryFrom, u64TryFromWide, u8s8Default } from "../common/answers.ts";
import { OfU162, OfU163, OfU642 } from "../common/manuals.ts";
import { dropAsyncHTTP, dropTmpfileZStrDir } from "../common/members.ts";
import { ThrownInvalidDate } from "../common/records.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownDrop_3 } from "../common/traits.ts";
import { Loader } from "../dotenv/env-loader.ts";
import { SYSTEM_ERRNO_EOPNOTSUPP, SystemErrno } from "../errno/linux-errno.ts";
import { Method } from "../http-types/method.ts";
import { breaksHeaderLine } from "../http/async-http.ts";
import { ErrorKind as HttpErrorErrorKind, ThrownHttpErrorError, errorErrNameName as httpErrorErrNameName } from "../http/error.ts";
import { HeaderBuilder } from "../http/header-builder.ts";
import type { HTTPResponseMetadata } from "../http/index.ts";
import { RegistryKey } from "../ini/index.ts";
import { REGISTRY_DEFAULT_URL, registryDefaultUrlHash } from "../install-types/node-linker.ts";
import {
  ARCHITECTURE_ALL,
  type Architecture,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  type DependencyGroup,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  EXTERNAL_SLICE_INVALID_U64,
  ExternalSlice,
  ExternalSliceU64,
  ExternalStringMap,
  LIBC_NONE,
  type Libc,
  type NegatableResolverHooksLibc,
  OPERATING_SYSTEM_ALL,
  type OperatingSystem,
  architectureNONE,
  externalSliceDefault_ExternalString,
  libcNONE,
  loadExternalSlice,
  loadExternalSliceU64,
  loadExternalStringMap,
  negatable,
  negatableApply,
  negatable_ResolverHooksLibc,
} from "../install-types/resolver-hooks.ts";
import { Bin, Tag, loadBin, valueInitDir, valueInitFile, valueInitNamedFile } from "./bin.ts";
import { dependencyVersionTagInfer } from "./dependency.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromErrorError,
  errorFromResolverErrorError,
  errorFromSysErrorError,
} from "./error.ts";
import { alignerSkipAmount, alignerSkipAmount_U8 } from "./index.ts";
import { Integrity, loadIntegrity, tagIsSupported } from "./integrity.ts";
import { registryRequest, verboseInstall } from "./package-manager.ts";
import type { TemporaryDirectory } from "./package-manager/package-manager-directories.ts";
import { authTypeAsStr } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { sendWithRetries } from "./retry-timer.ts";
import { FixedBufferStream } from "../io/write.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { init, init_PackageVersion, init_U64 } from "../model/install-types/resolver-hooks.ts";
import { initMap } from "../model/install/bin-real.ts";
import { parse as installIntegrityParse } from "../model/install/integrity.ts";
import { loadByFile, saveAsync, write } from "../model/install/npm/package-manifest.ts";
import { parseNpmManifest } from "../model/parsers/json.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { LocalKey2 } from "../model/std/thread/local.ts";
import { borrow } from "../model/sys/file.ts";
import { renameat2 } from "../model/sys/posix-impl.ts";
import { update } from "../model/wyhash.ts";
import {
  NpmRegistry,
  type NpmUrlAuth,
  ToPasswordOfNpmRegistry,
  ToTokenOfNpmRegistry,
  ToUsernameOfNpmRegistry,
} from "../options-types/schema.ts";
import { ErrorKind as ParsersErrorErrorKind, ThrownParsersErrorError, errorErrNameName } from "../parsers/error.ts";
import { ParsedJson } from "../parsers/json.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem, dirnameStoreAppend } from "../resolver/index.ts";
import {
  Builder,
  ExternalString,
  type SemverStringString,
  SlicedString,
  StringPool,
  builderStringHash,
  loadExternalString,
  stringIsEmpty,
  stringIsWithin,
  stringSlice,
  stringSliced,
} from "../semver/index.ts";
import { Group } from "../semver/intersects.ts";
import { FLAGS_PRE, parse as semverSemverQueryParse } from "../semver/semver-query.ts";
import { type ParseResult, VersionType, loadVersionTypeU64, versionTypeParse } from "../semver/version.ts";
import type { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { CREAT, RDONLY, RemoveOnDrop, RenameMode, TMPFILE, TRUNC, Tmpfile, WRONLY, linkatTmpfile, openat, renameat } from "../sys/index.ts";
import { ThrownUrlErrorError } from "../url/error.ts";
import { OwnedURL, URL } from "../url/index.ts";
import { Wyhash11 } from "../wyhash/index.ts";

const YOU_MUST_PROVIDE: Bytes = letters("You must provide a one-time pass. Upgrade your client to npm@latest in order to use 2FA.");

/** After `:` in yarn's shape (`/api/:_authToken=T`), after `/` in JFrog's (`/npm/_auth=<b64>`). */
const EMBEDDED_OPTIONS: [Bytes, Bytes, Bytes, Bytes] = [
  letters("_authToken="),
  letters("_auth="),
  letters("username="),
  letters("_password="),
];

const LAST_EMBEDDED_MARKER_TABLE: Lasting<Bytes[]> = [EMBEDDED_OPTIONS[0], EMBEDDED_OPTIONS[1], EMBEDDED_OPTIONS[2], EMBEDDED_OPTIONS[3]];

/** Abbreviated registry metadata never carries `devDependencies` — keep this 3-wide intentionally. */
const DEPENDENCY_GROUPS: [DependencyGroup, DependencyGroup, DependencyGroup] = [
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
];

const PARSE_TABLE_2: Lasting<DependencyGroup[]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2]];

let REGISTRY_OBJECT_POOL_DATA_HERE: PerThread<Pinned<LocalKey2<Pinned<DataStruct<Pinned<MutableString>>>>> | null> = null;

function __OBJECT_POOL_DATA(): Pinned<LocalKey2<Pinned<DataStruct<Pinned<MutableString>>>>> {
  return (REGISTRY_OBJECT_POOL_DATA_HERE ??= pinned(new LocalKey2<Pinned<DataStruct<Pinned<MutableString>>>>(atFirst())));
}

function loadDistTagMap(from: Bytes, at: usize): DistTagMap {
  return new DistTagMap(loadExternalSlice(from, at), loadExternalSlice(from, at + 8));
}

function loadExternVersionMap(from: Bytes, at: usize): ExternVersionMap {
  return new ExternVersionMap(loadExternalSlice(from, at), loadExternalSlice(from, at + 8));
}

export function loadNpmPackage(from: Bytes, at: usize): NpmPackage {
  return new NpmPackage(
    /* lastModified */ [load64(from, at)],
    /* etag */ [load64(from, at + 8)],
    /* modified */ [load64(from, at + 16)],
    /* publicMaxAge */ load32(from, at + 24),
    /* name */ loadExternalString(from, at + 32),
    /* releases */ loadExternVersionMap(from, at + 48),
    /* prereleases */ loadExternVersionMap(from, at + 64),
    /* distTags */ loadDistTagMap(from, at + 80),
    /* versionsBuf */ loadExternalSlice(from, at + 96),
    /* stringListsBuf */ loadExternalSlice(from, at + 104),
    /* hasExtendedManifest */ from[at + 112],
  );
}

function loadPackageVersion(from: Bytes, at: usize): PackageVersion {
  return new PackageVersion(
    loadIntegrity(from, at),
    /* dependencies */ loadExternalStringMap(from, at + 68),
    /* optionalDependencies */ loadExternalStringMap(from, at + 84),
    /* peerDependencies */ loadExternalStringMap(from, at + 100),
    /* devDependencies */ loadExternalStringMap(from, at + 116),
    /* bundledDependencies */ loadExternalSliceU64(from, at + 132),
    loadBin(from, at + 140),
    /* engines */ loadExternalStringMap(from, at + 160),
    /* nonOptionalPeerDependenciesStart */ load32(from, at + 176),
    /* manDir */ loadExternalString(from, at + 184),
    /* tarballUrl */ loadExternalString(from, at + 200),
    /* deprecated */ [load64(from, at + 216)],
    /* unpackedSize */ load32(from, at + 224),
    /* fileCount */ load32(from, at + 228),
    /* os */ load16(from, at + 232),
    /* cpu */ load16(from, at + 234),
    /* libc */ from[at + 236],
    /* hasInstallScript */ from[at + 237] !== 0,
    /* publishTimestampMs */ floatOf(load64(from, at + 240)),
  );
}

export const enum WhoamiError {
  OutOfMemory,
  NeedAuth,
  ProbablyInvalidAuth,
}

export function whoami(manager: PackageManager): Buf {
  const registry = manager.options.scope;
  const registryUrl = pinned(registry.url.url());
  if (registry.user.length !== 0) {
    const sep = immutableIndexOfChar(registry.user, ch(":"))!;
    return Buf.of(cut(registry.user, 0, sep));
  }
  if (registryUrl.username.length !== 0) return Buf.of(registryUrl.username);
  // An `_auth` whose username could not be derived still authenticates the request.
  const authorization = registry.authorization(registryUrl);
  if (authorization === null) throw new ThrownWhoamiError(WhoamiError.NeedAuth);
  const authType = manager.options.publishConfig.authType;
  const authType2 = authType !== null ? bytesNear(authTypeAsStr(authType)) : letters("web");
  const ciName = detectCiName();
  const userAgent = `${user_agent} ${os_name} ${arch_name} workspaces/false${ciName !== null ? " ci/" : ""}${asUtf8(ciName ?? NOTHING)}`;
  // no otp needed, just use auth-type from options
  const headerList: Lasting<[Bytes, Bytes][]> = [
    [letters("accept"), letters("*/*")],
    [letters("accept-encoding"), letters("gzip/deflate")],
    [letters("authorization"), authorization.bytes()],
    [letters("npm-auth-type"), authType2],
    [letters("npm-command"), letters("whoami")],
    [letters("user-agent"), bytesNear(userAgent)],
    [letters("Connection"), letters("keep-alive")],
    [letters("Host"), registryUrl.host],
  ];
  const headers = HeaderBuilder.fromPairs(headerList);
  const printBuf = pinned(new Buf());
  addAsUtf8(printBuf, withoutTrailingSlash(registryUrl.href));
  printBuf.addText("/-/whoami");
  const responseBuf = MutableString.init(0x400);
  const url = pinned(URL.parse(printBuf.bytes()));
  const href = url.href;
  const headerBuf = headers.content.writtenSlice();
  const req = registryRequest(manager, Method.GET, url, headers.entries, headerBuf, NOTHING);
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
    if (res instanceof ThrownHttpErrorError) {
      if (res instanceof ThrownHttpErrorError && res.error.kind === HttpErrorErrorKind.Alloc)
        throw new ThrownWhoamiError(WhoamiError.OutOfMemory);
      if (!(res instanceof ThrownHttpErrorError)) unreachable();
      outputErr(httpErrorErrNameName(res.error), "could not send the whoami request to the registry", [""]);
      crash();
    }
    if (res.response.statusCode >= 400) responseError(href, res, null, responseBuf, false);
    const notice = res.headerIfOtherIsAbsent(letters("npm-notice"), letters("x-local-cache"));
    if (notice !== null) {
      outputPrintError("\n");
      const p = notice;
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`);
      flush();
    }
    const log = Log.init();
    const source = pinned(Source.initPathStringString("???", responseBuf.list.bytes()));
    const j = ParsedJson.parseJson(source, log);
    if (j instanceof ThrownParsersErrorError) {
      if (j instanceof ThrownParsersErrorError && j.error.kind === ParsersErrorErrorKind.Alloc)
        throw new ThrownWhoamiError(WhoamiError.OutOfMemory);
      if (!(j instanceof ThrownParsersErrorError)) unreachable();
      outputErr(errorErrNameName(j.error), "failed to parse '/-/whoami' response body as JSON", [""]);
      crash();
    }
    const json = j.root;
    const usernameExpr = json.get(letters("username"));
    // no username, invalid auth probably
    const username = usernameExpr !== null ? usernameExpr.asUtf8StringLiteral() : null;
    if (username === null) throw new ThrownWhoamiError(WhoamiError.ProbablyInvalidAuth);
    return Buf.of(username);
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
}

function atFirst(): DataStruct<Pinned<MutableString>> {
  return DataStruct.default();
}

export function responseError<OTP_RESPONSE extends Exact<boolean>>(
  url: Bytes,
  res: HTTPResponseMetadata,
  pkgId: [Bytes, Bytes] | null,
  responseBody: Pinned<MutableString>,
  otpResponse: OTP_RESPONSE,
): never {
  const log = Log.init();
  const source = pinned(Source.initPathStringString("???", responseBody.list.bytes()));
  const j = ParsedJson.parseJson(source, log);
  let message: Pinned<Buf> | null;
  if (j instanceof ThrownParsersErrorError) {
    if (j instanceof ThrownParsersErrorError && j.error.kind === ParsersErrorErrorKind.Alloc) givenUp();
    message = null;
  } else {
    const errorExpr = j.root.get(letters("error"));
    const error = errorExpr !== null ? errorExpr.asUtf8StringLiteral() : null;
    if (error === null) message = null;
    else message = Buf.of(error);
  }
  const p = res.statusText().length !== 0 ? " " : "";
  const p2 = res.statusText();
  const p3 = redactedNpmUrl(url);
  const resP = res.response.statusCode;
  printTintedTo(
    Destination.Stderr,
    c => `\n${c.red}${resP}${c.r}${p}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}: ${formatted(f => p3.fmt2(f))}\n`,
  );
  if (res.response.statusCode === 404 && pkgId !== null) {
    const [packageName, packageVersion] = pkgId;
    const p02 = packageName;
    const p12 = packageVersion;
    printTo(
      Destination.Stderr,
      `\n - '${formatted(f => escapeControlCharsFmt_BStr(p02, f))}@${formatted(f => escapeControlCharsFmt_BStr(p12, f))}' does not exist in this registry\n`,
    );
  } else if (message !== null) {
    if (otpResponse) {
      if (res.response.statusCode === 401 && contains(message.bytes(), YOU_MUST_PROVIDE)) {
        printTo(Destination.Stderr, `\n - Received invalid OTP\n`);
        crash();
      }
    }
    const p02 = message.bytes();
    printTo(Destination.Stderr, `\n - ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}\n`);
  }
  crash();
}

export const DEFAULT_URL: string = REGISTRY_DEFAULT_URL;

export const DEFAULT_URL_HASH: Pinned<LazyLock<u64, u64 | null, u64>> = new LazyLock<u64, u64 | null, u64>(null, registryDefaultUrlHash);

export class Scope implements Value {
  constructor(
    public name: Bytes,
    public auth: Bytes,
    public url: OwnedURL,
    public urlHash: u64,
    public folderCacheKey: FolderCacheKey,
    public token: Bytes,
    public user: Bytes,
    /** See `NpmRegistry.declaredInNpmrc`. Cleared when an explicit token is set later. */
    public declaredInNpmrc: boolean,
    /** The `.npmrc` key this registry's URL resolves to, once every source was applied. */
    public urlAuthKey: Bytes | null,
  ) {}

  moved(): Scope {
    return new Scope(
      this.name,
      this.auth,
      this.url,
      this.urlHash,
      this.folderCacheKey,
      this.token,
      this.user,
      this.declaredInNpmrc,
      this.urlAuthKey,
    );
  }

  become(this: Pinned<Scope>, other: Scope): void {
    this.name = other.name;
    this.auth = other.auth;
    this.url = other.url;
    this.urlHash = other.urlHash;
    this.folderCacheKey = other.folderCacheKey;
    this.token = other.token;
    this.user = other.user;
    this.declaredInNpmrc = other.declaredInNpmrc;
    this.urlAuthKey = other.urlAuthKey;
  }

  clone(this: Pinned<Scope>): Scope {
    const urlAuthKey = this.urlAuthKey;
    return new Scope(
      kept(this.name),
      kept(this.auth),
      this.url.clone(),
      this.urlHash,
      this.folderCacheKey,
      kept(this.token),
      kept(this.user),
      this.declaredInNpmrc,
      urlAuthKey !== null ? kept(urlAuthKey) : null,
    );
  }

  static default(): Scope {
    "use inline";
    return new Scope(
      /* name */ NOTHING,
      /* auth */ NOTHING,
      OwnedURL.default(),
      /* urlHash */ 0n,
      FolderCacheKey.default(),
      /* token */ NOTHING,
      /* user */ NOTHING,
      /* declaredInNpmrc */ false,
      /* urlAuthKey */ null,
    );
  }

  static hash(str: Bytes): u64 {
    return builderStringHash(str);
  }

  /**
   * This is the only place where a credential leaves a `Scope`, so it's where a URL that
   * isn't http(s) is refused.
   */
  authorizationParts(this: Pinned<Scope>, url: Pinned<URL>): [Bytes, Bytes] | null {
    if (!url.hasHttpLikeProtocol()) return null;
    if (this.token.length !== 0) return [letters("Bearer "), this.token];
    if (this.auth.length !== 0) return [letters("Basic "), this.auth];
    return null;
  }

  /** Returns raw bytes, because a credential doesn't have to be UTF-8. */
  authorization(this: Pinned<Scope>, url: Pinned<URL>): Pinned<Buf> | null {
    "use inline";
    const authorizationParts = this.authorizationParts(url);
    return authorizationParts !== null ? concat(authorizationParts[0], authorizationParts[1]) : null;
  }

  /** Stores the WHATWG serialization (the base `join` resolves against) so same-origin checks, concatenated tarball URLs and `urlHash` agree with the requests; credentials must already be split off. */
  setUrl(this: Pinned<Scope>, href: Bytes): void {
    const fromString = URL.fromString(stringViewBorrowUtf8(href));
    const result = fromString instanceof ThrownUrlErrorError ? OwnedURL.fromHref(href) : fromString;
    this.url = result;
    this.urlHash = Scope.hash(withoutTrailingSlash(this.url.href));
    const url = pinned(this.url.url());
    FileSystem.get().dirnameStore;
    this.folderCacheKey = new FolderCacheKey(
      handleOom(dirnameStoreAppend(true, url.hostname)),
      Scope.hash(url.href),
      url.isHttps() && url.port.length === 0 && url.pathname.length <= 1,
    );
  }

  manifestCacheKey(this: Pinned<Scope>): ManifestCacheKey {
    return new ManifestCacheKey(this.urlHash, u64(withoutTrailingSlash(this.url.href).length));
  }

  hasCredentials(this: Pinned<Scope>): boolean {
    "use inline";
    return this.token.length !== 0 || this.auth.length !== 0;
  }

  copyCredentialsFrom(this: Pinned<Scope>, other: Pinned<Scope>): void {
    "use inline";
    this.token = kept(other.token);
    this.auth = kept(other.auth);
    this.user = kept(other.user);
    this.declaredInNpmrc = other.declaredInNpmrc;
  }

  setTokenFromEnv(this: Pinned<Scope>, key: Bytes, token: Bytes): true | ThrownInstallErrorError {
    if (breaksHeaderLine(token)) {
      return new ThrownInstallErrorError(refuseCredential(`$${asUtf8(key)}`));
    }
    this.token = kept(token);
    this.declaredInNpmrc = false;
    return true;
  }

  static getName(name: Bytes): Bytes {
    if (name.length === 0 || name[0] !== ch("@")) return name;
    const i = immutableIndexOfChar(name, ch("/"));
    if (i !== null) return cut(name, 1, i);
    return cut(name, 1);
  }

  /**
   * `env` is `null` for a registry URL that comes from package data, so that no environment
   * variable is expanded into it.
   */
  static fromApi(name: Bytes, registry: Pinned<NpmRegistry>, env: Pinned<Loader> | null): Pinned<Scope> | ThrownInstallErrorError {
    try {
      const scope: Pinned<Scope> =
        env !== null ? Scope.build(name, registry, env, true) : Scope.build(name, registry, pinned(Loader.init()), false);
      return scope;
    } catch (e) {
      if (!(e instanceof ThrownStrAndStr)) throw e;
      const credential = e.error[0];
      const error =
        name.length === 0
          ? refuseCredential(`the ${credential} of the default registry`)
          : refuseCredential(`the ${credential} of the @${formatted(f => escapeControlCharsFmt_BStr(name, f))} registry`);
      return new ThrownInstallErrorError(error);
    }
  }

  /**
   * The only function that builds a `Scope`. It checks the final bytes that go into
   * `Authorization`.
   */
  static build(name: Bytes, registry: Pinned<NpmRegistry>, env: Pinned<Loader>, unsetVariableIsNoCredential: boolean): Scope {
    // Support $ENV_VAR for registry URLs
    if (startsWithChar(registry.url, ch("$"))) {
      // If it became "$ENV_VAR/", then we need to remove the trailing slash
      const replacedUrl = env.get(trim(cut(registry.url, 1), letters("/")));
      if (replacedUrl !== null) {
        if (replacedUrl.length > 1) registry.url = kept(replacedUrl);
      }
    }
    // The config loaders split literal strings. A URL that came from an expanded $ENV_VAR
    // is split here.
    const fromUrl = NpmRegistry.fromUrl(registry.url);
    registry.url = fromUrl.url;
    if (!registry.hasCredentials()) {
      registry.token = fromUrl.token;
      registry.auth = fromUrl.auth;
      registry.username = fromUrl.username;
      registry.password = fromUrl.password;
    }
    // Sent as text, an unset `$NPM_TOKEN` would also hide the registry's `.npmrc` line.
    const all: Lasting<[string, Aim<Bytes>][]> = [
      ["token", new ToTokenOfNpmRegistry(registry)],
      ["username", new ToUsernameOfNpmRegistry(registry)],
      ["password", new ToPasswordOfNpmRegistry(registry)],
    ];
    for (const [what, field] of all) {
      // Anything else after the `$` isn't a variable name, so it's a password that starts
      // with `$`.
      let holds: boolean = aimed<Bytes>(field).length < 2 || aimed<Bytes>(field)[0] !== ch("$");
      if (!holds) {
        const fieldAimed = aimed<Bytes>(field);
        holds = !allFrom(1, fieldAimed.length, i => {
          const c = fieldAimed[i];
          return isAsciiAlphanumeric(c) || c === ch("_");
        });
      }
      if (holds) continue;
      const value = env.get(aimed(field));
      if (value !== null) {
        aim<Bytes>(field, kept(value));
      } else if (value === null && unsetVariableIsNoCredential) {
        // `--silent` has lowered it by now.
        if (levelAtLeast(DEFAULT_LOG_LEVEL.value, Level.Warn)) {
          const p = aimed<Bytes>(field);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} registry ${what} references unset variable ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}, ignoring credential\n`,
          );
          flush();
        }
        aim<Bytes>(field, NOTHING);
      }
    }
    const registryUrl = registry.url;
    registry.url = NOTHING;
    const url = pinned(URL.parse(registryUrl));
    let auth = NOTHING;
    let user = NOTHING;
    const originalPathnameLen = url.pathname.length;
    const embedded = pinned(parseEmbeddedAuth(url));
    const needsNormalize = url.pathname.length !== originalPathnameLen;
    if (registry.token.length === 0) {
      block: {
        if (registry.password.length === 0 && registry.auth.length === 0) {
          const token = embedded.values[0];
          const embeddedAuth = embedded.values[1];
          const username = embedded.values[2];
          const password = embedded.values[3];
          if (token !== null) registry.token = kept(env.getAuto(token));
          if (embeddedAuth !== null) auth = kept(embeddedAuth);
          if (username !== null) registry.username = kept(env.getAuto(username));
          if (password !== null) registry.password = kept(env.getAuto(password));
          if (embedded.terminal) break block;
        }
        // Sent verbatim. It's only decoded to get `user` for `bun pm whoami`.
        if (registry.auth.length !== 0) {
          const decoded = pinned(Buf.filled(decodeLen(registry.auth), 0));
          const result = bunBase64Decode(decoded.bytes(), registry.auth);
          decoded.truncate(result.count);
          // A blank username or password is a real pattern. There's no identity to
          // report then.
          if (result.isSuccessful()) {
            const colon = indexOfCharUsize(decoded.bytes(), ch(":"));
            if (colon !== null && colon > 0 && colon + 1 < decoded.length) user = decoded.bytes();
          }
          auth = registry.auth;
          break block;
        }
        checkCredential(registry.username, ["username", "username"]);
        checkCredential(registry.password, ["password", "_password"]);
        if (registry.username.length !== 0 && registry.password.length !== 0) {
          const buffer = pinned(concat(registry.username, letters(":"), registry.password));
          user = buffer.bytes();
          const encodedLen = standardEncoderCalcSize(user.length);
          auth = kept(standardEncode(Buf.filled(encodedLen, 0).bytes(), user));
        }
      }
    }
    checkCredential(registry.token, ["token", "_authToken"]);
    checkCredential(auth, ["_auth", "_auth"]);
    const finalHref = needsNormalize ? NpmRegistry.hrefWithoutAuth(url) : registryUrl;
    const scope = pinned(
      new Scope(
        kept(name),
        auth,
        OwnedURL.default(),
        /* urlHash */ 0n,
        FolderCacheKey.default(),
        registry.token,
        user,
        registry.declaredInNpmrc,
        /* urlAuthKey */ null,
      ),
    );
    scope.setUrl(finalHref);
    return scope.moved();
  }
}

/** What a cached manifest records about the registry's URL. */
export class ManifestCacheKey implements Value {
  constructor(
    readonly urlHash: u64,
    readonly urlLen: u64,
  ) {}
}

export class __ObjectPoolStorage implements Value {
  static with(
    f: (a: Pinned<DataStruct<Pinned<MutableString>>>) => Pinned<Node<Pinned<MutableString>>> | null,
  ): Pinned<Node<Pinned<MutableString>>> | null {
    "use inline";
    const cell = __OBJECT_POOL_DATA().value;
    return f(cell);
  }
}

/** What the name of a cache folder records about the registry's URL. */
export class FolderCacheKey implements Value {
  constructor(
    readonly hostname: Bytes,
    readonly hrefHash: u64,
    /** `https://host/`. With a port, a path or http, it's a different registry on that host. */
    readonly isHostOnly: boolean,
  ) {}

  static default(): FolderCacheKey {
    return new FolderCacheKey(NOTHING, 0n, false);
  }
}

class EmbeddedAuth implements Value {
  constructor(
    /** In the order of `EMBEDDED_OPTIONS`. */
    readonly values: Inline<Lasting<(Bytes | null)[]>, 4>,
    /**
     * True if the scan found a token or an `_auth`. That ends the scan, and nothing after it
     * is read.
     */
    public terminal: boolean,
  ) {}

  moved(): EmbeddedAuth {
    return new EmbeddedAuth(this.values.slice(), this.terminal);
  }

  static default(): EmbeddedAuth {
    "use inline";
    const bytes: [Bytes | null, Bytes | null, Bytes | null, Bytes | null] = [null, null, null, null];
    return new EmbeddedAuth([bytes[0], bytes[1], bytes[2], bytes[3]], false);
  }
}

/**
 * Returns `(start, index in EMBEDDED_OPTIONS)`. Matches the whole marker, because base64
 * values can contain `/`.
 */
function lastEmbeddedMarker(pathname: Bytes): [usize, usize] | null {
  const end = pathname.length;
  let found: [usize, usize] | null = null;
  for (let item = end - 1; item >= 0; item--) {
    const pathnameItem = pathname[item];
    if (!(pathnameItem === 58 || pathnameItem === 47)) continue;
    const f = (start: usize): [usize, usize] | null => {
      const rest = cut(pathname, start + 1);
      const option = positionFrom(0, 4, i => startsWith(rest, LAST_EMBEDDED_MARKER_TABLE[i]));
      if (option === null) return null;
      return [start, option];
    };
    const f2 = f(item);
    if (f2 !== null) {
      found = f2;
      break;
    }
  }
  return found;
}

/**
 * A trailing `:<word>=` that isn't a known option is a misspelled credential. It's stripped
 * and never used.
 */
function trailingMisspeltMarker(pathname: Bytes): usize | null {
  const unslashed = stripSuffix(pathname, "/") ?? pathname;
  const lastIndex = immutableLastIndexOfChar(unslashed, ch("/"));
  if (lastIndex === null) return null;
  const start = lastIndex + 1;
  const tail = cut(unslashed, start);
  if (1 > tail.length) return null;
  if (1 > tail.length) return null;
  const index = indexOfCharUsize(cut(tail, 1), ch("="));
  if (index === null) return null;
  const word = cut(tail, 1, 1 + index);
  const holds = tail[0] === ch(":") && word.length > 0 && holdsFor(word[0], c => c === ch("_") || isAsciiLetter(c));
  const shaped = holds && word.every(x => x === ch("_") || x === ch("-") || isAsciiAlphanumeric(x));
  return shaped ? start : null;
}

/**
 * The credentials are stripped whether or not they're used. If they stayed, the secret would
 * be sent in every request path.
 */
function parseEmbeddedAuth(url: Pinned<URL>): EmbeddedAuth {
  const out = pinned(EmbeddedAuth.default());
  let pathname = url.pathname;
  // Scan from right to left, because the credentials are appended after the path.
  for (;;) {
    const embeddedMarker = lastEmbeddedMarker(pathname);
    let start: usize;
    if (embeddedMarker !== null) {
      const [embeddedMarkerStart, option] = embeddedMarker;
      const value = cut(pathname, embeddedMarkerStart + 1 + at4(EMBEDDED_OPTIONS, option).length);
      // The slash that closes the URL (`/:_authToken=S/`) is not part of the value.
      const value2 = stripSuffix(value, "/") ?? value;
      // An empty marker neither ends the scan nor shadows a `.npmrc` line.
      if (!out.terminal && value2.length !== 0) {
        out.values[option] = value2;
        out.terminal = option < 2;
      }
      // `/<name>=` keeps the slash that ends the path. `:<name>=` comes after that slash.
      if (pathname[embeddedMarkerStart] === ch("/")) {
        pathname = cut(pathname, 0, embeddedMarkerStart + 1);
        continue;
      }
      start = embeddedMarkerStart;
    } else {
      const start2 = trailingMisspeltMarker(pathname);
      if (start2 !== null) start = start2;
      else break;
    }
    pathname = cut(pathname, 0, start);
    if (pathname.length > 1 && pathname[pathname.length - 1] === ch("/")) pathname = cut(pathname, 0, pathname.length - 1);
  }
  url.pathname = pathname;
  url.path = pathname;
  return out.moved();
}

function checkCredential(value: Bytes, names: [string, string]): void {
  "use inline";
  if (breaksHeaderLine(value)) throw new ThrownStrAndStr(names);
}

/** `what` names the key the credential was configured under, never its value. */
function refuseCredential(what: string): InstallErrorError {
  "use inline";
  errGeneric("{} contains a newline or NUL byte", [what]);
  return { kind: InstallErrorErrorKind.InstallFailed };
}

/**
 * One credential key from `.npmrc`. It has no scheme, so it applies to both `http` and
 * `https`.
 */
export class UrlAuth implements Value {
  constructor(
    /** npm's config key, already normalized by `bun_ini` (`host/path/`). */
    public key: Bytes,
    /** Only the credential fields are set. `url` is empty. */
    readonly credentials: Inline<Pinned<Scope>>,
  ) {}

  moved(): UrlAuth {
    return new UrlAuth(this.key, this.credentials.moved());
  }

  become(this: Pinned<UrlAuth>, other: UrlAuth): void {
    this.key = other.key;
    this.credentials.become(other.credentials);
  }

  static fromApi(api: NpmUrlAuth, env: Pinned<Loader>): Pinned<UrlAuth> | null | ThrownInstallErrorError {
    let credentials: Pinned<Scope>;
    try {
      credentials = Scope.build(NOTHING, api.credentials.clone(), env, false);
    } catch (e) {
      if (!(e instanceof ThrownStrAndStr)) throw e;
      const error = e.error;
      return new ThrownInstallErrorError(
        refuseCredential(`//${formatted(f => escapeControlCharsFmt_BStr(api.key, f))}:${error[1]} in .npmrc`),
      );
    }
    return credentials.hasCredentials() ? new UrlAuth(kept(api.key), credentials.moved()) : null;
  }

  /**
   * Walks the path like npm does. `url` must be a WHATWG serialization, from `Scope.url` or
   * `normalizeTarballUrl`.
   */
  static findEntry(list: Lasting<UrlAuth[]>, url: Pinned<URL>): Pinned<UrlAuth> | null {
    if (list.length === 0 || !url.hasHttpLikeProtocol()) return null;
    const self = RegistryKey.fromParsed(url);
    let next: usize | null = self.key.length as usize | null;
    let withDefaultPort: Bytes | null = null as Bytes | null;
    const next2 = (): Bytes | null => {
      const key = withDefaultPort;
      withDefaultPort = null;
      if (key !== null) return key;
      const end = next;
      next = null;
      if (end === null) return null;
      const current = cut(self.key, 0, end);
      const key2 = self.withDefaultPort;
      const bytes = key2 !== null ? cut(key2, 0, end + key2.length - self.key.length) : null;
      withDefaultPort = bytes;
      const rest = stripSuffix(current, "/");
      let shorter: usize;
      if (rest !== null) {
        shorter = rest.length;
      } else {
        const lastIndex = immutableLastIndexOfChar(current, ch("/"));
        shorter = lastIndex !== null ? lastIndex + 1 : 0;
      }
      next = shorter > 0 ? shorter : null;
      return current;
    };
    let found: Pinned<UrlAuth> | null = null;
    for (;;) {
      const key = next2();
      if (key === null) break;
      const result = list.find(item => isSame(item.key, key)) ?? null;
      if (result !== null) {
        found = result;
        break;
      }
    }
    return found;
  }
}

/**
 * Returns `dist.tarball` as npm's `new URL()` serializes it, or `null` if parsing it once
 * doesn't give a stable result.
 */
export function normalizeTarballUrl(raw: Bytes): Bytes | null {
  // The parse would read bytes that are not UTF-8 as U+FFFD, which names another resource.
  if (raw.some(x => x <= 32 || x === 127) || !isValidUtf8(raw)) return null;
  const fromString = URL.fromString(stringViewBorrowUtf8(raw));
  const result = fromString instanceof ThrownUrlErrorError ? null : fromString;
  if (result === null) return null;
  const href = result.href;
  if (hidesDotSegment(queryFreePath(URL.parse(href)))) return null;
  return href;
}

/** `normalizeTarballUrl` without the parse, for a URL built from `Scope.url` and a name. */
export function isNormalizedTarballUrl(url: Bytes): boolean {
  return !url.some(x => x <= 32 || x >= 127 || x === ch("\\")) && !hidesDotSegment(queryFreePath(URL.parse(url)));
}

/** Reads `%2f` and `%5c` as separators and drops `;params`, as Tomcat and Jetty do. */
function hidesDotSegment(path: Bytes): boolean {
  let start: usize = 0;
  let i: usize = 0;
  let found: boolean = false;
  while (i < path.length) {
    const encodedSeparator =
      path[i] === ch("%") &&
      i + 2 < path.length &&
      holdsFor(
        cut(path, i + 1, i + 3),
        it =>
          (it.length === 2 && it[0] === ch("2") && (it[1] === ch("f") || it[1] === ch("F"))) ||
          (it.length === 2 && it[0] === ch("5") && (it[1] === ch("c") || it[1] === ch("C"))),
      );
    if (path[i] === ch("/") || encodedSeparator) {
      const segment = cut(path, start, i);
      const nameEnd = indexOfCharUsize(segment, ch(";")) ?? segment.length;
      const name = cut(segment, 0, nameEnd);
      found ||= DOTS.some(x => eqIgnoreAsciiCase(name, x));
      i += encodedSeparator ? 3 : 1;
      start = i;
    } else {
      i++;
    }
  }
  const segment = cut(path, start);
  const nameEnd = indexOfCharUsize(segment, ch(";")) ?? segment.length;
  const name = cut(segment, 0, nameEnd);
  found ||= DOTS.some(x => eqIgnoreAsciiCase(name, x));
  return found;
}

const DOTS: Lasting<Bytes[]> = [letters("."), letters(".."), letters("%2e"), letters("%2e."), letters(".%2e"), letters("%2e%2e")];

/** `url.path` is query-free too, but collapses a one-byte path such as `/r/` to `/`. */
export function queryFreePath(url: Pinned<URL>): Bytes {
  "use inline";
  const pathname = url.pathname;
  return cut(pathname, 0, indexOfCharUsize(pathname, ch("?")) ?? pathname.length);
}

export const enum PackageVersionResponseKind {
  Cached,
  Fresh,
  NotFound,
}
export type PackageVersionResponse =
  | { readonly kind: PackageVersionResponseKind.Cached; readonly value: Pinned<PackageManifest> }
  | { readonly kind: PackageVersionResponseKind.Fresh; readonly value: Pinned<PackageManifest> }
  | { readonly kind: PackageVersionResponseKind.NotFound };

/**
 * How long a cached manifest stays fresh, in seconds. This is the `max-age` that
 * registry.npmjs.org sends, the default without one, and the longest one that is honored.
 */
const MAX_MANIFEST_AGE: u32 = 300;

function secondsFromNow(seconds: u32): u32 {
  "use inline";
  return saturatingAddU32(int(wrapU64(maxI64(timestamp(), 0n)) & 0xffffffffn), seconds);
}

/**
 * True for a cached manifest that was written while the system clock was set in the future.
 * `past` is any earlier time. It settles the usual case without reading the clock.
 */
export function expiresTooLate(expiry: u32, past: u32): boolean {
  return expiry > saturatingAddU32(past, MAX_MANIFEST_AGE) && expiry > secondsFromNow(MAX_MANIFEST_AGE);
}

export function manifestExpiry(response: HTTPResponseMetadata): u32 {
  let maxAge = u64(MAX_MANIFEST_AGE);
  const iterator = split(response.header(letters("cache-control")) ?? NOTHING, letters(","));
  for (let directive = iterator.iteratorNext(); directive !== null; directive = iterator.iteratorNext()) {
    const directive2 = trimAscii(directive);
    if (isSameInAnyCase(directive2, letters("no-cache"), true) || isSameInAnyCase(directive2, letters("no-store"), true)) {
      maxAge = 0n;
    } else if (hasPrefixCaseInsensitive(directive2, letters("max-age="))) {
      const seconds = caught(() => parseInt(cut(directive2, 8), 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
      let result: u64;
      try {
        if (seconds instanceof ThrownParseIntError) throw seconds;
        result = seconds;
      } catch (e) {
        if (!(e instanceof ThrownParseIntError)) throw e;
        result = 0n;
      }
      maxAge = minU64(maxAge, result);
    }
  }
  return secondsFromNow(int(maxAge & 0xffffffffn));
}

export function getPackageMetadata(
  registry: ManifestCacheKey,
  response: HTTPResponseMetadata,
  body: Bytes,
  log: Log,
  packageName: Bytes,
  loadedManifest: Pinned<PackageManifest> | null,
  tempDir: TemporaryDirectory | null,
  isExtendedManifest: boolean,
): PackageVersionResponse | ThrownInstallErrorError {
  switch (response.response.statusCode as u32) {
    case 400:
      return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BadRequest });
    case 429:
      return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.TooManyRequests });
    case 404:
      return { kind: PackageVersionResponseKind.NotFound };
  }
  if (response.response.statusCode >= 500 && response.response.statusCode <= 599) {
    return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.HTTPInternalServerError });
  }
  switch (response.response.statusCode as u32) {
    case 304:
      if (loadedManifest !== null) return { kind: PackageVersionResponseKind.Cached, value: loadedManifest };
      return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.UnexpectedNotModified });
  }
  const newlyLastModified = response.header(letters("last-modified")) ?? NOTHING;
  let newEtag: Bytes = response.header(letters("etag")) ?? NOTHING;
  const newEtagBuf = zeros(64);
  if (newEtag.length < 64) {
    newEtagBuf.set(newEtag);
    newEtag = cut(newEtagBuf, 0, newEtag.length);
  }
  const package_ = PackageManifest.parse(
    registry,
    log,
    body,
    packageName,
    newlyLastModified,
    newEtag,
    manifestExpiry(response),
    isExtendedManifest,
  );
  if (package_ instanceof ThrownInstallErrorError) return package_;
  if (package_ !== null) {
    if (tempDir !== null) saveAsync(package_, registry, tempDir);
    return { kind: PackageVersionResponseKind.Fresh, value: package_ };
  }
  return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.PackageFailedToParse });
}

class DistTagMap implements Value {
  constructor(
    readonly tags: ExternalSlice<ExternalString>,
    readonly versions: ExternalSlice<VersionType<u64>>,
  ) {}

  store(to: Bytes, at: usize): void {
    this.tags.store(to, at);
    this.versions.store(to, at + 8);
  }

  static default(): DistTagMap {
    "use inline";
    return new DistTagMap(ExternalSlice.default2(), ExternalSlice.default2());
  }
}

class ExternVersionMap implements Value {
  constructor(
    readonly keys: ExternalSlice<VersionType<u64>>,
    readonly values: ExternalSlice<Pinned<PackageVersion>>,
  ) {}

  withKeys(value: ExternalSlice<VersionType<u64>>): ExternVersionMap {
    "use inline";
    return new ExternVersionMap(value, this.values);
  }

  withValues(value: ExternalSlice<Pinned<PackageVersion>>): ExternVersionMap {
    "use inline";
    return new ExternVersionMap(this.keys, value);
  }

  store(to: Bytes, at: usize): void {
    this.keys.store(to, at);
    this.values.store(to, at + 8);
  }

  static default(): ExternVersionMap {
    return new ExternVersionMap(ExternalSlice.default2(), ExternalSlice.default2_2());
  }

  findKeyIndex(buf: Lasting<VersionType<u64>[]>, find: VersionType<u64>): u32 | null {
    const all = this.keys.get(buf);
    for (let i = 0; i < all.length; i++) {
      const key = all[i];
      if (key.eql(find)) return i >>> 0;
    }
    return null;
  }
}

/**
 * Lives here (not in `bun_install_types`) because `Expr` is not
 * reachable from that crate.
 */
export function negatableFromJson<OfT extends { lookupName(key: Bytes): u16 | null; ALL_VALUE(): U; ALL(): U }, U extends number>(
  expr: Expr,
  ofT: OfT,
): u16 {
  const this_ = pinned(negatable(architectureNONE()));
  const data = expr.data;
  if (data.kind === DataKind.EArray) {
    for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items)) {
      // JSON parsed via `parseUtf8` always yields UTF-8 EStrings,
      // so no transcode allocator is needed.
      const value = item.asUtf8StringLiteral();
      if (value !== null) this_.withApply(value, ofT.lookupName);
    }
  } else {
    const str = expr.asUtf8StringLiteral();
    if (str !== null) this_.withApply(str, ofT.lookupName);
  }
  return this_.combine<U>(ofT.ALL_VALUE, ofT.ALL);
}

/**
 * Lives here (not in `bun_install_types`) because `Expr` is not
 * reachable from that crate.
 */
export function negatableFromJson_ResolverHooksLibc(expr: Expr): u8 {
  let this_ = negatable_ResolverHooksLibc(libcNONE());
  const data = expr.data;
  if (data.kind === DataKind.EArray) {
    for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items)) {
      // JSON parsed via `parseUtf8` always yields UTF-8 EStrings,
      // so no transcode allocator is needed.
      const value = item.asUtf8StringLiteral();
      if (value !== null) {
        const ref = new Ref<NegatableResolverHooksLibc>(this_);
        negatableApply(ref, value);
        this_ = ref.value;
      }
    }
  } else {
    const str = expr.asUtf8StringLiteral();
    if (str !== null) {
      const ref = new Ref<NegatableResolverHooksLibc>(this_);
      negatableApply(ref, str);
      this_ = ref.value;
    }
  }
  return this_.combine();
}

export function negatableFromJsonValue<OfT extends { lookupName(key: Bytes): u16 | null; ALL_VALUE(): U; ALL(): U }, U extends number>(
  value: JsonValue,
  ofT: OfT,
): u16 {
  const this_ = pinned(negatable(architectureNONE()));
  if (value.kind === JsonValueKind.Array) {
    const arr = value.value;
    for (const item of storeRefGet2<ArrayJSON>(arr).items()) {
      const value = jsonValueAsStr(item);
      if (value !== null) this_.withApply(value, ofT.lookupName);
    }
  } else if (value.kind === JsonValueKind.String) {
    const str = value.value;
    this_.withApply(str, ofT.lookupName);
  }
  return this_.combine<U>(ofT.ALL_VALUE, ofT.ALL);
}

export function negatableFromJsonValue_ResolverHooksLibc(value: JsonValue): Libc {
  let this_ = negatable_ResolverHooksLibc(libcNONE());
  if (value.kind === JsonValueKind.Array) {
    const arr = value.value;
    for (const item of storeRefGet2<ArrayJSON>(arr).items()) {
      const value = jsonValueAsStr(item);
      if (value !== null) {
        const ref = new Ref<NegatableResolverHooksLibc>(this_);
        negatableApply(ref, value);
        this_ = ref.value;
      }
    }
  } else if (value.kind === JsonValueKind.String) {
    const str = value.value;
    const ref = new Ref<NegatableResolverHooksLibc>(this_);
    negatableApply(ref, str);
    this_ = ref.value;
  }
  return this_.combine();
}

/**
 * Only the registry's full document has `libc`. This goes by the name alone, because a lockfile
 * written on macOS records `libc` for Linux too.
 */
export function nameSuggestsLibc(name: Bytes): boolean {
  "use inline";
  // `gnu` isn't checked, because it's also in `signup`, and where it means glibc it comes after
  // `linux`.
  return contains(name, letters("linux")) || contains(name, letters("musl")) || contains(name, letters("glibc"));
}

export class PackageVersion implements Value {
  constructor(
    /**
     * `"integrity"` field || `"shasum"` field
     * https://github.com/npm/registry/blob/master/docs/responses/package-metadata.md#dist
     */
    readonly integrity: Inline<Pinned<Integrity>>,
    /** "dependencies"` in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#dependencies) */
    public dependencies: ExternalStringMap,
    /** `"optionalDependencies"` in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#optionaldependencies) */
    public optionalDependencies: ExternalStringMap,
    /**
     * `"peerDependencies"` in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#peerdependencies)
     * if `nonOptionalPeerDependenciesStart` is > 0, then instead of alphabetical, the first N items are optional
     */
    public peerDependencies: ExternalStringMap,
    /**
     * `"devDependencies"` in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#devdependencies)
     * We deliberately choose not to populate this field.
     * We keep it in the data layout so that if it turns out we do need it, we can add it without invalidating everyone's history.
     */
    public devDependencies: ExternalStringMap,
    readonly bundledDependencies: Inline<Pinned<ExternalSliceU64>>,
    /** `"bin"` field in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#bin) */
    public bin: Bin,
    /** `"engines"` field in package.json */
    public engines: ExternalStringMap,
    /**
     * `"peerDependenciesMeta"` in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#peerdependenciesmeta)
     * if `nonOptionalPeerDependenciesStart` is > 0, then instead of alphabetical, the first N items of `peerDependencies` are optional
     */
    public nonOptionalPeerDependenciesStart: u32,
    public manDir: ExternalString,
    /**
     * can be empty!
     * When empty, it means that the tarball URL can be inferred
     */
    public tarballUrl: ExternalString,
    /** The registry document's `"deprecated"` message. Empty when the version is not deprecated. */
    public deprecated: SemverStringString,
    public unpackedSize: u32,
    public fileCount: u32,
    /** `"os"` field in package.json */
    public os: OperatingSystem,
    /** `"cpu"` field in package.json */
    public cpu: Architecture,
    /**
     * The `"libc"` field in package.json. It's only in the full document. See
     * `nameSuggestsLibc`.
     */
    public libc: Libc,
    /**
     * The `hasInstallScript` field of the registry API. It is derived from `scripts` when the
     * registry's document has those instead.
     */
    public hasInstallScript: boolean,
    /** Unix timestamp of publication (0 if the registry gives none, infinity if it is no date) */
    public publishTimestampMs: number,
  ) {}

  moved(): PackageVersion {
    return new PackageVersion(
      this.integrity.moved(),
      this.dependencies,
      this.optionalDependencies,
      this.peerDependencies,
      this.devDependencies,
      this.bundledDependencies.copy(),
      this.bin,
      this.engines,
      this.nonOptionalPeerDependenciesStart,
      this.manDir,
      this.tarballUrl,
      this.deprecated,
      this.unpackedSize,
      this.fileCount,
      this.os,
      this.cpu,
      this.libc,
      this.hasInstallScript,
      this.publishTimestampMs,
    );
  }

  become(this: Pinned<PackageVersion>, other: PackageVersion): void {
    this.integrity.become(other.integrity);
    this.dependencies = other.dependencies;
    this.optionalDependencies = other.optionalDependencies;
    this.peerDependencies = other.peerDependencies;
    this.devDependencies = other.devDependencies;
    this.bundledDependencies.become(other.bundledDependencies);
    this.bin = other.bin;
    this.engines = other.engines;
    this.nonOptionalPeerDependenciesStart = other.nonOptionalPeerDependenciesStart;
    this.manDir = other.manDir;
    this.tarballUrl = other.tarballUrl;
    this.deprecated = other.deprecated;
    this.unpackedSize = other.unpackedSize;
    this.fileCount = other.fileCount;
    this.os = other.os;
    this.cpu = other.cpu;
    this.libc = other.libc;
    this.hasInstallScript = other.hasInstallScript;
    this.publishTimestampMs = other.publishTimestampMs;
  }

  copy(): PackageVersion {
    return new PackageVersion(
      this.integrity.copy(),
      this.dependencies,
      this.optionalDependencies,
      this.peerDependencies,
      this.devDependencies,
      this.bundledDependencies.copy(),
      this.bin,
      this.engines,
      this.nonOptionalPeerDependenciesStart,
      this.manDir,
      this.tarballUrl,
      this.deprecated,
      this.unpackedSize,
      this.fileCount,
      this.os,
      this.cpu,
      this.libc,
      this.hasInstallScript,
      this.publishTimestampMs,
    );
  }

  store(this: Pinned<PackageVersion>, to: Bytes, at: usize): void {
    this.integrity.store(to, at);
    this.dependencies.store(to, at + 68);
    this.optionalDependencies.store(to, at + 84);
    this.peerDependencies.store(to, at + 100);
    this.devDependencies.store(to, at + 116);
    this.bundledDependencies.store(to, at + 132);
    this.bin.store(to, at + 140);
    this.engines.store(to, at + 160);
    store32(to, at + 176, (load32(to, at + 176) | this.nonOptionalPeerDependenciesStart) >>> 0);
    this.manDir.store(to, at + 184);
    this.tarballUrl.store(to, at + 200);
    store64(to, at + 216, load64(to, at + 216) | this.deprecated[0]);
    store32(to, at + 224, (load32(to, at + 224) | this.unpackedSize) >>> 0);
    store32(to, at + 228, (load32(to, at + 228) | this.fileCount) >>> 0);
    store16(to, at + 232, load16(to, at + 232) | this.os);
    store16(to, at + 234, load16(to, at + 234) | this.cpu);
    to[at + 236] |= this.libc;
    to[at + 237] |= bitOf(this.hasInstallScript);
    store64(to, at + 240, load64(to, at + 240) | bitsOf(this.publishTimestampMs));
  }

  static default(): PackageVersion {
    "use inline";
    return new PackageVersion(
      Integrity.default(),
      /* dependencies */ ExternalStringMap.default(),
      /* optionalDependencies */ ExternalStringMap.default(),
      /* peerDependencies */ ExternalStringMap.default(),
      /* devDependencies */ ExternalStringMap.default(),
      /* bundledDependencies */ ExternalSliceU64.default2(),
      Bin.default(),
      /* engines */ ExternalStringMap.default(),
      /* nonOptionalPeerDependenciesStart */ 0,
      /* manDir */ ExternalString.default2(),
      /* tarballUrl */ ExternalString.default2(),
      /* deprecated */ [0n],
      /* unpackedSize */ 0,
      /* fileCount */ 0,
      /* os */ OPERATING_SYSTEM_ALL,
      /* cpu */ ARCHITECTURE_ALL,
      LIBC_NONE,
      /* hasInstallScript */ false,
      /* publishTimestampMs */ 0,
    );
  }

  allDependenciesBundled(this: Pinned<PackageVersion>): boolean {
    return this.bundledDependencies.isInvalid();
  }

  /** Used by `Package.fromNPM` to walk dependency groups by name. */
  depGroup(this: Pinned<PackageVersion>, field: Bytes): ExternalStringMap {
    "use inline";
    if (isText(field, "dependencies")) return this.dependencies;
    if (isText(field, "dev_dependencies")) return this.devDependencies;
    if (isText(field, "optional_dependencies")) return this.optionalDependencies;
    if (isText(field, "peer_dependencies")) return this.peerDependencies;
    unreachable();
  }
}

export class NpmPackage implements Value {
  constructor(
    /** HTTP response headers */
    public lastModified: SemverStringString,
    public etag: SemverStringString,
    /** "modified" in the JSON */
    public modified: SemverStringString,
    public publicMaxAge: u32,
    public name: ExternalString,
    public releases: ExternVersionMap,
    public prereleases: ExternVersionMap,
    public distTags: DistTagMap,
    public versionsBuf: ExternalSlice<VersionType<u64>>,
    public stringListsBuf: ExternalSlice<ExternalString>,
    public hasExtendedManifest: u8,
  ) {}

  copy(): NpmPackage {
    return new NpmPackage(
      this.lastModified,
      this.etag,
      this.modified,
      this.publicMaxAge,
      this.name,
      this.releases,
      this.prereleases,
      this.distTags,
      this.versionsBuf,
      this.stringListsBuf,
      this.hasExtendedManifest,
    );
  }

  store(this: Pinned<NpmPackage>, to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.lastModified[0]);
    store64(to, at + 8, load64(to, at + 8) | this.etag[0]);
    store64(to, at + 16, load64(to, at + 16) | this.modified[0]);
    store32(to, at + 24, (load32(to, at + 24) | this.publicMaxAge) >>> 0);
    this.name.store(to, at + 32);
    this.releases.store(to, at + 48);
    this.prereleases.store(to, at + 64);
    this.distTags.store(to, at + 80);
    this.versionsBuf.store(to, at + 96);
    this.stringListsBuf.store(to, at + 104);
    to[at + 112] |= this.hasExtendedManifest;
  }

  static default(): NpmPackage {
    "use inline";
    return new NpmPackage(
      /* lastModified */ [0n],
      /* etag */ [0n],
      /* modified */ [0n],
      /* publicMaxAge */ 0,
      /* name */ ExternalString.default2(),
      /* releases */ ExternVersionMap.default(),
      /* prereleases */ ExternVersionMap.default(),
      /* distTags */ DistTagMap.default(),
      /* versionsBuf */ ExternalSlice.default2(),
      /* stringListsBuf */ ExternalSlice.default2(),
      /* hasExtendedManifest */ 0,
    );
  }

  getHasExtendedManifest(this: Pinned<NpmPackage>): boolean {
    return this.hasExtendedManifest !== 0;
  }
}

export class PackageManifest implements Value {
  constructor(
    readonly pkg: Inline<Pinned<NpmPackage>>,
    public stringBuf: Bytes,
    public versions: Lasting<VersionType<u64>[]>,
    public externalStrings: Lasting<ExternalString[]>,
    public externalStringsForVersions: Lasting<ExternalString[]>,
    public packageVersions: Lasting<PackageVersion[]>,
    public externStringsBinEntries: Lasting<ExternalString[]>,
    public bundledDepsBuf: Lasting<u64[]>,
  ) {}

  clone(this: Pinned<PackageManifest>): PackageManifest {
    return new PackageManifest(
      this.pkg.copy(),
      kept(this.stringBuf),
      this.versions.map(x => x.clone()),
      this.externalStrings.slice(),
      this.externalStringsForVersions.slice(),
      recordsMade(this.packageVersions.length, i => pinned(this.packageVersions[i].copy())),
      this.externStringsBinEntries.slice(),
      this.bundledDepsBuf.slice(),
    );
  }

  static default(): PackageManifest {
    return new PackageManifest(
      /* pkg */ NpmPackage.default(),
      /* stringBuf */ NOTHING,
      /* versions */ [],
      /* externalStrings */ [],
      /* externalStringsForVersions */ [],
      /* packageVersions */ [],
      /* externStringsBinEntries */ [],
      /* bundledDepsBuf */ [],
    );
  }

  getName(this: Pinned<PackageManifest>): Bytes {
    return this.pkg.name.slice(this.stringBuf);
  }

  str(this: Pinned<PackageManifest>, external: ExternalString): Bytes {
    return external.slice(this.stringBuf);
  }

  /**
   * Returns true if every list of `version` points inside its array. This is checked right
   * before `Package.fromNpm` reads the lists, so loading a manifest doesn't check unused
   * versions.
   */
  isInBounds(this: Pinned<PackageManifest>, version: Pinned<PackageVersion>): boolean {
    const all: Lasting<ExternalStringMap[]> = [
      version.dependencies,
      version.optionalDependencies,
      version.peerDependencies,
      version.devDependencies,
      version.engines,
    ];
    return (
      all.every(
        x => x.name.len === x.value.len && x.name.isWithin(this.externalStrings) && x.value.isWithin(this.externalStringsForVersions),
      ) &&
      (version.allDependenciesBundled() || version.bundledDependencies.isWithin(this.bundledDepsBuf))
    );
  }

  findByVersion(this: Pinned<PackageManifest>, version: VersionType<u64>): FindResult | null {
    const list = !version.tag.hasPre() ? this.pkg.releases : this.pkg.prereleases;
    const values = list.values.get(this.packageVersions);
    const keys = list.keys.get(this.versions);
    const index = list.findKeyIndex(this.versions, version);
    if (index === null) return null;
    // Be sure to use the struct from the list in the NpmPackage
    // That is the one we can correctly recover the original version string for
    return new FindResult(keys[index], values[index]);
  }

  /** Published release versions, oldest first (prereleases excluded), as sorted at serialization time. */
  releaseVersions(this: Pinned<PackageManifest>): Lasting<VersionType<u64>[]> {
    "use inline";
    return this.pkg.releases.keys.get(this.versions);
  }

  /** Published prerelease versions, oldest first, as sorted at serialization time. */
  prereleaseVersions(this: Pinned<PackageManifest>): Lasting<VersionType<u64>[]> {
    "use inline";
    return this.pkg.prereleases.keys.get(this.versions);
  }

  /** Like `npm view`: an exact dist-tag name wins, and otherwise the best match for the range. */
  findBySpec(this: Pinned<PackageManifest>, spec: Bytes): FindResult | ThrownInstallErrorError {
    const spec2 = spec.length === 0 ? letters("latest") : spec;
    // Checked before classifying because published tag names like `v12-lts` read as a range.
    const versions = this.pkg.distTags.versions.get(this.versions);
    const all = this.pkg.distTags.tags.get(this.externalStrings);
    const count = Math.min(all.length, versions.length);
    let found: [Bytes, VersionType<u64>] | null = null;
    for (let i = 0; i < count; i++) {
      const tag = all[i].slice(this.stringBuf);
      const version = versions[i];
      if (isSame(tag, spec2)) {
        found = [tag, version];
        break;
      }
    }
    if (found !== null) {
      const version = found[1];
      const byVersion = this.findByVersion(version);
      if (byVersion === null) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.DistTagNotFound });
      return byVersion;
    }
    // Both pick the version that `bun add` would install. `latest` only gets here when the
    // manifest has no such tag.
    if (isText(spec2, "*") || isText(spec2, "latest")) {
      const findResult = findVersionResultUnwrap(this.findAnyVersion(null, null));
      if (findResult === null) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.NoMatchingVersion });
      return findResult;
    }
    const infer2 = dependencyVersionTagInfer(spec2);
    if (infer2 === DependencyVersionTag.DistTag) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.DistTagNotFound });
    if (infer2 === DependencyVersionTag.Npm) {
      // `v1.2.3` -> `1.2.3`, as `dependency::parseWithTag` does.
      const range = spec2.length > 1 && spec2[0] === ch("v") ? cut(spec2, 1) : spec2;
      const query = pinned(semverSemverQueryParse(range, SlicedString.init(range, range)));
      // The spec only has unknown words (e.g. `npm:x@1`), which the lenient parser turned
      // into a group that matches everything.
      if (query.isEmpty()) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.NoMatchingVersion });
      const bestVersion = this.findBestVersion(query, range);
      if (bestVersion === null) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.NoMatchingVersion });
      return bestVersion;
    }
    return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.NoMatchingVersion });
  }

  findByDistTag(this: Pinned<PackageManifest>, tag: Bytes): FindResult | null {
    const versions = this.pkg.distTags.versions.get(this.versions);
    const all = this.pkg.distTags.tags.get(this.externalStrings);
    const count = Math.min(all.length, versions.length);
    let found: [Bytes, VersionType<u64>] | null = null;
    for (let i = 0; i < count; i++) {
      const name = all[i].slice(this.stringBuf);
      const version = versions[i];
      if (isSame(name, tag)) {
        found = [name, version];
        break;
      }
    }
    if (found === null) return null;
    const version = found[1];
    return this.findByVersion(version);
  }

  /** Returns true if every version of this package bypasses the minimum release age. */
  shouldExcludeFromAgeFilter(this: Pinned<PackageManifest>, exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null): boolean {
    return exclusions !== null && exclusions.all().some(x => isSame(x[0], this.getName()) && x[1] === null);
  }

  /** Too recent for the gate and not listed in `exclusions`. */
  isVersionBlockedByAgeFilter(
    this: Pinned<PackageManifest>,
    result: FindResult,
    minimumReleaseAgeMs: number,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): boolean {
    return (
      PackageManifest.isPackageVersionTooRecent(result.package_, minimumReleaseAgeMs) &&
      !(exclusions !== null && minimumReleaseAgeExcludesExcludesVersion(exclusions, this.getName(), result.version))
    );
  }

  static isPackageVersionTooRecent(packageVersion: Pinned<PackageVersion>, minimumReleaseAgeMs: number): boolean {
    "use inline";
    const currentTimestampMs = startTime().sdiv(new Wide(0xf4240n, 0n)).signedNumber();
    return packageVersion.publishTimestampMs > currentTimestampMs - minimumReleaseAgeMs;
  }

  searchVersionList(
    this: Pinned<PackageManifest>,
    versions: Lasting<VersionType<u64>[]>,
    packages: Lasting<PackageVersion[]>,
    group: Pinned<Group>,
    groupBuf: Bytes,
    minimumReleaseAgeMs: number,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
    newestFiltered: Ref<VersionType<u64> | null>,
    deprecated: Ref<FindResult | null>,
  ): FindVersionResult | null {
    let prevPackageBlockedFromAge: Pinned<PackageVersion> | null = null;
    let bestVersion: FindResult | null = null;
    const currentTimestampMs = startTime().sdiv(new Wide(0xf4240n, 0n)).signedNumber();
    const sevenDaysMs: number = 7 * Number(MS_PER_DAY);
    const stabilityWindowMs = numberMin(+minimumReleaseAgeMs, +sevenDaysMs);
    const count = Math.min(versions.length, packages.length);
    for (let i = count - 1; i >= 0; i--) {
      const version = versions[i];
      const package_ = packages[i];
      if (group.satisfies(version, groupBuf, this.stringBuf)) {
        if (!stringIsEmpty(package_.deprecated)) {
          const found: FindResult = new FindResult(version, package_);
          if (this.isVersionBlockedByAgeFilter(found, minimumReleaseAgeMs, exclusions)) {
            if (newestFiltered.value === null) newestFiltered.value = version;
          } else if (deprecated.value === null) {
            deprecated.value = found;
          }
          continue;
        }
        // Listed versions count as stable, so they skip the age gate and replace an
        // unstable fallback.
        if (exclusions !== null && minimumReleaseAgeExcludesExcludesVersion(exclusions, this.getName(), version)) {
          bestVersion = new FindResult(version, package_);
          break;
        }
        if (PackageManifest.isPackageVersionTooRecent(package_, minimumReleaseAgeMs)) {
          if (newestFiltered.value === null) newestFiltered.value = version;
          prevPackageBlockedFromAge = package_;
        } else {
          if (prevPackageBlockedFromAge !== null) {
            // stability check - if the previous package is blocked from age, we need to check if the current package wasn't the cause
            // only try to go backwards for a max of 7 days on top of existing minimum age
            if (package_.publishTimestampMs < currentTimestampMs - (minimumReleaseAgeMs + sevenDaysMs)) {
              if (bestVersion === null) bestVersion = new FindResult(version, package_);
              break;
            }
            const isStable = prevPackageBlockedFromAge.publishTimestampMs - package_.publishTimestampMs >= stabilityWindowMs;
            if (isStable) {
              bestVersion = new FindResult(version, package_);
              break;
            }
            if (bestVersion === null) bestVersion = new FindResult(version, package_);
            prevPackageBlockedFromAge = package_;
          } else {
            return { kind: FindVersionResultKind.Found, value: new FindResult(version, package_) };
          }
        }
      }
    }
    const findVersionResult: FindVersionResult | null =
      bestVersion !== null
        ? newestFiltered.value !== null
          ? { kind: FindVersionResultKind.FoundWithFilter, result: bestVersion, newestFiltered: newestFiltered.value }
          : { kind: FindVersionResultKind.Found, value: bestVersion }
        : null;
    return findVersionResult;
  }

  findForDependency(
    this: Pinned<PackageManifest>,
    version: DependencyVersion,
    buf: Bytes,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    const literal = stringSlice(version.literal, buf);
    const x = version.value;
    if (x.kind === DependencyVersionValueKind.Npm) {
      const npm = x.value;
      return this.findForRange(literal, npm.version, buf, minimumReleaseAgeMs, exclusions);
    }
    if (x.kind !== DependencyVersionValueKind.DistTag) return { kind: FindVersionResultKind.Err, value: FindVersionError.NotFound };
    const distTag = x.value;
    // Nobody wrote `latest` explicitly (`bun add pkg`), so like npm, don't follow the tag to a
    // deprecated version.
    if (literal.length === 0) {
      const byDistTag = this.findByDistTag(letters("latest"));
      if (byDistTag !== null && !stringIsEmpty(byDistTag.package_.deprecated)) return this.findAnyVersion(minimumReleaseAgeMs, exclusions);
    }
    return this.findByDistTagWithFilter(stringSlice(distTag.tag, buf), minimumReleaseAgeMs, exclusions);
  }

  findForRange(
    this: Pinned<PackageManifest>,
    literal: Bytes,
    range: Pinned<Group>,
    buf: Bytes,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    if (isAnyVersionRange(literal)) return this.findAnyVersion(minimumReleaseAgeMs, exclusions);
    return this.findBestVersionWithFilter(range, buf, minimumReleaseAgeMs, exclusions);
  }

  /**
   * Resolves npm's `*`: `latest`, even if it's a prerelease, unless it's deprecated. Otherwise
   * the highest release.
   */
  findAnyVersion(
    this: Pinned<PackageManifest>,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    return this.findBestVersionWithFilter(Group.default(), NOTHING, minimumReleaseAgeMs, exclusions);
  }

  /** `latest`, or `findAnyVersion` when that tag names no published version. */
  findLatest(
    this: Pinned<PackageManifest>,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    if (this.findByDistTag(letters("latest")) === null) return this.findAnyVersion(minimumReleaseAgeMs, exclusions);
    return this.findByDistTagWithFilter(letters("latest"), minimumReleaseAgeMs, exclusions);
  }

  findByDistTagWithFilter(
    this: Pinned<PackageManifest>,
    tag: Bytes,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    const distResult = this.findByDistTag(tag);
    if (distResult === null) return { kind: FindVersionResultKind.Err, value: FindVersionError.NotFound };
    if (!(minimumReleaseAgeMs !== null && !this.shouldExcludeFromAgeFilter(exclusions))) {
      return { kind: FindVersionResultKind.Found, value: distResult };
    }
    const currentTimestampMs = startTime().sdiv(new Wide(0xf4240n, 0n)).signedNumber();
    const sevenDaysMs: number = 7 * Number(MS_PER_DAY);
    const stabilityWindowMs = numberMin(+minimumReleaseAgeMs, +sevenDaysMs);
    if (!this.isVersionBlockedByAgeFilter(distResult, minimumReleaseAgeMs, exclusions)) {
      return { kind: FindVersionResultKind.Found, value: distResult };
    }
    const latestVersion = distResult.version;
    const isPrerelease = latestVersion.tag.hasPre();
    const latestTag = beforeDot(latestVersion.tag.pre.slice(this.stringBuf));
    const list = isPrerelease ? this.pkg.prereleases : this.pkg.releases;
    const versions = list.keys.get(this.versions);
    const packages = list.values.get(this.packageVersions);
    let bestVersion: FindResult | null = null;
    let deprecated: FindResult | null = null;
    let prevPackageBlockedFromAge: Pinned<PackageVersion> | null = distResult.package_;
    const count = Math.min(versions.length, packages.length);
    for (let i = count - 1; i >= 0; i--) {
      const version = versions[i];
      const package_ = packages[i];
      if (version.order(latestVersion, this.stringBuf, this.stringBuf) === 1) continue;
      if (isPrerelease && !isSame(beforeDot(version.tag.pre.slice(this.stringBuf)), latestTag)) continue;
      if (!stringIsEmpty(package_.deprecated)) {
        const found: FindResult = new FindResult(version, package_);
        if (!this.isVersionBlockedByAgeFilter(found, minimumReleaseAgeMs, exclusions)) {
          if (deprecated === null) deprecated = found;
        }
        continue;
      }
      // See `searchVersionList`.
      if (exclusions !== null && minimumReleaseAgeExcludesExcludesVersion(exclusions, this.getName(), version)) {
        bestVersion = new FindResult(version, package_);
        break;
      }
      if (PackageManifest.isPackageVersionTooRecent(package_, minimumReleaseAgeMs)) {
        prevPackageBlockedFromAge = package_;
        continue;
      }
      // stability check - if the previous package is blocked from age, we need to check if the current package wasn't the cause
      if (prevPackageBlockedFromAge !== null) {
        // only try to go backwards for a max of 7 days on top of existing minimum age
        if (package_.publishTimestampMs < currentTimestampMs - (minimumReleaseAgeMs + sevenDaysMs)) {
          return {
            kind: FindVersionResultKind.FoundWithFilter,
            result: bestVersion ?? new FindResult(version, package_),
            newestFiltered: distResult.version,
          };
        }
        const isStable = prevPackageBlockedFromAge.publishTimestampMs - package_.publishTimestampMs >= stabilityWindowMs;
        if (isStable) {
          return {
            kind: FindVersionResultKind.FoundWithFilter,
            result: new FindResult(version, package_),
            newestFiltered: distResult.version,
          };
        }
        if (bestVersion === null) bestVersion = new FindResult(version, package_);
        prevPackageBlockedFromAge = package_;
        continue;
      }
      bestVersion = new FindResult(version, package_);
      break;
    }
    const result = bestVersion ?? deprecated;
    if (result !== null) return { kind: FindVersionResultKind.FoundWithFilter, result, newestFiltered: distResult.version };
    return { kind: FindVersionResultKind.Err, value: FindVersionError.AllVersionsTooRecent };
  }

  findBestVersionWithFilter(
    this: Pinned<PackageManifest>,
    group: Pinned<Group>,
    groupBuf: Bytes,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    if (!(minimumReleaseAgeMs !== null && !this.shouldExcludeFromAgeFilter(exclusions))) {
      const bestVersion = this.findBestVersion(group, groupBuf);
      return bestVersion !== null ? { kind: FindVersionResultKind.Found, value: bestVersion } : NOT_FOUND;
    }
    const left = group.head.head.range.left;
    let newestFiltered: VersionType<u64> | null = null as VersionType<u64> | null;
    const exact = group.getExactVersion();
    if (exact !== null) {
      const r = this.findByVersion(exact);
      if (r !== null && this.isVersionBlockedByAgeFilter(r, minimumReleaseAgeMs, exclusions)) {
        return { kind: FindVersionResultKind.Err, value: FindVersionError.TooRecent };
      }
      if (r !== null) return { kind: FindVersionResultKind.Found, value: r };
      return NOT_FOUND;
    }
    const result = this.findByDistTag(letters("latest"));
    if (result !== null) {
      if (group.isEmpty() || group.satisfies(result.version, groupBuf, this.stringBuf)) {
        if (this.isVersionBlockedByAgeFilter(result, minimumReleaseAgeMs, exclusions)) newestFiltered = result.version;
        if (
          newestFiltered === null &&
          stringIsEmpty(result.package_.deprecated) &&
          (!integerBitSetIsSet(group.flags, FLAGS_PRE, 3) || left.version.order(result.version, groupBuf, this.stringBuf) === 0)
        ) {
          return { kind: FindVersionResultKind.Found, value: result };
        }
      }
    }
    let deprecated: FindResult | null = null as FindResult | null;
    const prereleases = integerBitSetIsSet(group.flags, FLAGS_PRE, 3) ? this.pkg.prereleases : null;
    const all: Lasting<(ExternVersionMap | null)[]> = [this.pkg.releases, prereleases];
    for (const list of all) {
      if (list === null) continue;
      const ref = new Ref<VersionType<u64> | null>(newestFiltered);
      const ref2 = new Ref<FindResult | null>(deprecated);
      const result = this.searchVersionList(
        list.keys.get(this.versions),
        list.values.get(this.packageVersions),
        group,
        groupBuf,
        minimumReleaseAgeMs,
        exclusions,
        ref,
        ref2,
      );
      newestFiltered = ref.value;
      deprecated = ref2.value;
      if (result !== null) return result;
    }
    if (deprecated !== null) return { kind: FindVersionResultKind.FoundWithFilter, result: deprecated, newestFiltered };
    if (newestFiltered !== null) return { kind: FindVersionResultKind.Err, value: FindVersionError.AllVersionsTooRecent };
    return NOT_FOUND;
  }

  findBestVersion(this: Pinned<PackageManifest>, group: Pinned<Group>, groupBuf: Bytes): FindResult | null {
    const left = group.head.head.range.left;
    // Fast path: exact version
    const exact = group.getExactVersion();
    if (exact !== null) return this.findByVersion(exact);
    // Like npm-pick-manifest, only pick a deprecated version if every match is deprecated.
    const result = this.findByDistTag(letters("latest"));
    if (result !== null) {
      // if prerelease, use latest if semver+tag match range exactly
      if (
        stringIsEmpty(result.package_.deprecated) &&
        (group.isEmpty() || group.satisfies(result.version, groupBuf, this.stringBuf)) &&
        (!integerBitSetIsSet(group.flags, FLAGS_PRE, 3) || left.version.order(result.version, groupBuf, this.stringBuf) === 0)
      )
        return result;
    }
    let deprecated: FindResult | null = null;
    const prereleases = integerBitSetIsSet(group.flags, FLAGS_PRE, 3) ? this.pkg.prereleases : null;
    const all: Lasting<(ExternVersionMap | null)[]> = [this.pkg.releases, prereleases];
    for (const list of all) {
      if (list === null) continue;
      // These lists are sorted at serialization time.
      const versions = list.keys.get(this.versions);
      const packages = list.values.get(this.packageVersions);
      const count = Math.min(versions.length, packages.length);
      for (let i = count - 1; i >= 0; i--) {
        const version = versions[i];
        const package_ = packages[i];
        if (group.satisfies(version, groupBuf, this.stringBuf)) {
          const found: FindResult = new FindResult(version, package_);
          if (stringIsEmpty(package_.deprecated)) return found;
          if (deprecated === null) deprecated = found;
        }
      }
    }
    return deprecated;
  }

  /** This parses [Abbreviated metadata](https://github.com/npm/registry/blob/master/docs/responses/package-metadata.md#abbreviated-metadata-format) */
  static parse(
    registry: ManifestCacheKey,
    log: Log,
    jsonBuffer: Bytes,
    expectedName: Bytes,
    lastModified: Bytes,
    etag: Bytes,
    publicMaxAge: u32,
    isExtendedManifest: boolean,
  ): Pinned<PackageManifest> | null | ThrownInstallErrorError {
    const source = pinned(Source.initPathString(expectedName, jsonBuffer));
    // `initialize_mini_store` deliberately keeps the allocator pushed
    // across calls (the AstAlloc state stays installed for the re-arm) and
    // bulk-frees via `reset_retain_with_limit` on the next call — see
    // `initialize_mini_store` in lib.rs for why.
    const j = parseNpmManifest(source, log);
    if (j instanceof ThrownParsersErrorError) {
      // It knows a source by its address, and `jsonBuffer` is about to be freed.
      log.lineColumnTracker = null;
      return null;
    }
    const json = j.root;
    const errorQ = json.asProperty(letters("error"));
    if (errorQ !== null) {
      const err = errorQ.expr.asUtf8StringLiteral();
      if (err !== null) {
        log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, `npm error: ${formatted(f => escapeControlCharsFmt_BStr(err, f))}`);
        return null;
      }
    }
    // For cache determinism the serialized `NpmPackage` has explicit
    // `_padding_*` fields zeroed by `Default`, so plain `default()` is
    // already deterministic here.
    const result = pinned(PackageManifest.default());
    const allExternStringsDedupeMap = pinned(
      HashMap.default2<u64, ExternalSlice<ExternalString>, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64),
    );
    const versionExternStringsDedupeMap = pinned(
      HashMap.default2<u64, ExternalSlice<ExternalString>, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64),
    );
    const optionalPeerDepNames = pinned(new Vec<u64>());
    let bundledDepsCount: usize = 0;
    const stringBuilder = pinned(new Builder(/* len */ 0, /* cap */ 0, /* ptr */ null, StringPool.default()));
    if (verboseInstall()) {
      const nameQ = json.asProperty(letters("name"));
      if (nameQ !== null) {
        const receivedName = nameQ.expr.asUtf8StringLiteral();
        if (receivedName === null) return null;
        // If this manifest is coming from the default registry, make sure it's the expected one. If it's not
        // from the default registry we don't check because the registry might have a different name in the manifest.
        // https://github.com/oven-sh/bun/issues/4925
        if (registry.urlHash === DEFAULT_URL_HASH.deref_2() && !isSame(expectedName, receivedName)) {
          const p = receivedName;
          const p2 = expectedName;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} Package name mismatch. Expected ${c.b}"${asUtf8(p2)}"${c.r} but received ${c.red}"${formatted(f => escapeControlCharsFmt_BStr(p, f))}"${c.r}\n`,
          );
          flush();
        }
      }
    }
    stringBuilder.count(expectedName);
    const nameQ = json.asProperty(letters("modified"));
    if (nameQ !== null) {
      const field = nameQ.expr.asUtf8StringLiteral();
      if (field === null) return null;
      stringBuilder.count(field);
    }
    let releaseVersionsLen: usize = 0;
    let preVersionsLen: usize = 0;
    let dependencySum: usize = 0;
    let externStringCount: usize = 0;
    let externStringCountBin: usize = 0;
    let tarballUrlsCount: usize = 0;
    const versionsExpr = json.get(letters("versions"));
    if (versionsExpr !== null) {
      const data = versionsExpr.data;
      if (data.kind === DataKind.EObjectJSON) {
        const versionsObj = data.value;
        const versions = storeRefGet2(versionsObj).properties();
        // A package that deprecates many versions repeats the same sentence, so it's stored
        // once per run of equal messages.
        let prevDeprecated = NOTHING;
        for (const version of versions) {
          const versionName = version.key;
          const slicedVersion = SlicedString.init(versionName, versionName);
          const parsedVersion = pinned(versionTypeParse(slicedVersion));
          if (!parsedVersion.valid) {
            // Not an error: an error fails the install. npm skips such a key in silence.
            if (verboseInstall()) {
              log.addWarningFmt(
                source,
                version.keyLoc,
                `Skipping version ${formatted(f => quote(versionName).fmt2(f))} of ${displayed(quote(expectedName))}: not a valid semver version`,
              );
            }
            continue;
          }
          if (parsedVersion.version.tag.hasPre()) {
            preVersionsLen++;
            externStringCount++;
          } else {
            const more = bitOf(immutableIndexOfChar(versionName, ch("+")) !== null);
            externStringCount += more;
            releaseVersionsLen++;
          }
          stringBuilder.count(versionName);
          const versionObj = jsonValueAsObject(version.value);
          const jsonValue = versionObj !== null ? versionObj.get(letters("dist")) : null;
          const objectJSON = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
          const jsonValue2 = objectJSON !== null ? objectJSON.get(letters("tarball")) : null;
          const tarball = jsonValue2 !== null ? jsonValueAsStr(jsonValue2) : null;
          if (tarball !== null) {
            stringBuilder.count(tarball);
            tarballUrlsCount += bitOf(tarball.length !== 0);
          }
          const message = deprecationMessage(versionObj);
          if (message !== null) {
            if (!isSame(message, prevDeprecated)) {
              stringBuilder.count(message);
              prevDeprecated = message as Bytes;
            }
          }
          block2: {
            const bin = versionObj !== null ? versionObj.get(letters("bin")) : null;
            if (bin !== null) {
              if (bin.kind === JsonValueKind.Object) {
                const obj = bin.value;
                let entries: usize = 0;
                for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
                  const v = jsonValueAsStr(item.value);
                  if (v === null) continue;
                  stringBuilder.count(item.key);
                  stringBuilder.count(v);
                  entries++;
                }
                if (entries > 1) externStringCountBin += entries * 2;
                break block2;
              }
              if (bin.kind === JsonValueKind.String) {
                const str_ = bin.value;
                // The build pass reads `directories.bin` when `bin` is empty.
                if (str_.length !== 0) {
                  stringBuilder.count(str_);
                  break block2;
                }
              }
            }
            const jsonValue = versionObj !== null ? versionObj.get(letters("directories")) : null;
            const objectJSON = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            const jsonValue2 = objectJSON !== null ? objectJSON.get(letters("bin")) : null;
            const str_ = jsonValue2 !== null ? jsonValueAsStr(jsonValue2) : null;
            if (str_ !== null) {
              stringBuilder.count(str_);
              break block2;
            }
          }
          const dependenciesField = bundledDependenciesField(versionObj);
          if (dependenciesField !== null && dependenciesField.kind === JsonValueKind.Array) {
            const arr = dependenciesField.value;
            const all = storeRefGet2(arr).items();
            let count = 0;
            for (const item of all) {
              if (jsonValueAsStr(item) === null) continue;
              count++;
            }
            bundledDepsCount += count;
          }
          for (const pair of PARSE_TABLE_2) {
            const jsonValue = versionObj !== null ? versionObj.get(pair.prop) : null;
            const obj = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            if (obj !== null) {
              const properties = obj.properties();
              dependencySum += properties.length;
              for (const property of properties) {
                stringBuilder.count(property.key);
                stringBuilder.count(jsonValueAsStr(property.value) ?? NOTHING);
              }
            }
          }
          // pnpm/yarn synthesise an implicit `"*"` optional peer for
          // entries that appear in `peerDependenciesMeta` but not in
          // `peerDependencies`. Reserve space for them; the build
          // pass below appends them after the declared peer deps.
          const jsonValue3: JsonValue | null = versionObj !== null ? versionObj.get(letters("peerDependenciesMeta")) : null;
          const obj: ObjectJSON | null = jsonValue3 !== null ? jsonValueAsObject(jsonValue3) : null;
          if (obj !== null) {
            for (const item of obj.properties()) {
              const objectJSON = jsonValueAsObject(item.value);
              const optional: JsonValue | null = objectJSON !== null ? objectJSON.get(letters("optional")) : null;
              if (optional === null) continue;
              if (!(optional.kind === JsonValueKind.Boolean && optional.value)) continue;
              dependencySum++;
              stringBuilder.count(item.key);
              stringBuilder.count(letters("*"));
            }
          }
        }
      }
    }
    externStringCount += dependencySum;
    let distTagsCount: usize = 0;
    const dist = json.get(letters("dist-tags"));
    if (dist !== null) {
      const data = dist.data;
      if (data.kind === DataKind.EObjectJSON) {
        const obj = data.value;
        for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
          stringBuilder.count(item.key);
          externStringCount += 2;
          stringBuilder.count(jsonValueAsStr(item.value) ?? NOTHING);
          distTagsCount++;
        }
      }
    }
    if (lastModified.length !== 0) stringBuilder.count(lastModified);
    if (etag.length !== 0) stringBuilder.count(etag);
    const each = pinned(PackageVersion.default());
    const list = pinned(recordsOver(recordsMade(releaseVersionsLen + preVersionsLen, (): Pinned<PackageVersion> => each.copy())));
    const versionedPackages = list.all();
    const each2 = VersionType.default();
    const list2 = pinned(vecOf(madeTimes(releaseVersionsLen + preVersionsLen + distTagsCount, () => each2.clone())));
    const allSemverVersions = list2.all();
    let allExternStrings: Lasting<ExternalString[]> = vecOf(filled(externStringCount + tarballUrlsCount, ExternalString.default2())).all();
    const versionExternStrings = vecOf(filled(dependencySum, ExternalString.default2())).all();
    const allExternStringsBinEntries = vecOf(filled(externStringCountBin, ExternalString.default2())).all();
    const allTarballUrlStrings = vecOf(filled(tarballUrlsCount, ExternalString.default2())).all();
    const bundledDepsBuf = vecOf(filled(bundledDepsCount, 0n)).all();
    let bundledDepsOffset: usize = 0;
    // Default::default() above zeroes the buffers for determinism.
    // Index cursors are used instead of overlapping mutable subslices into
    // the same allocation; re-slice on demand.
    let versionedPackageReleasesStart: usize = 0;
    const to = releaseVersionsLen;
    let versionedPackagePrereleasesStart: usize = releaseVersionsLen;
    const to2 = releaseVersionsLen + preVersionsLen;
    // all_semver_versions layout: [releases | prereleases | dist_tags]
    const to4 = releaseVersionsLen + preVersionsLen;
    const distTagVersionsStart = releaseVersionsLen + preVersionsLen;
    let releaseVersionsCursor: usize = 0;
    let prereleaseVersionsCursor: usize = releaseVersionsLen;
    let externStringsBinEntriesCursor: usize = 0;
    let tarballUrlStringsCursor: usize = 0;
    // tracks `all_extern_strings.len - extern_strings.len`
    let externStringsConsumed: usize = 0;
    stringBuilder.cap += (stringBuilder.cap % 64) + 64;
    stringBuilder.cap *= 2;
    stringBuilder.ptr = roomForAWhile(stringBuilder.cap);
    // `Builder.allocate` produces a zeroed `Box<[u8]>` for determinism.
    //
    // A single `&[u8]` over the builder's backing allocation held across
    // the `&mut self` borrows taken by every `append` below would be
    // Stacked Borrows UB (even though the allocation never moves). Instead
    // we re-borrow `stringBuilder.allocatedSlice()` at each read site —
    // `Builder::append*` only writes in-place and never grows/replaces
    // `ptr`, so the slice contents are stable, and NLL releases each
    // short-lived borrow before the next `append`.
    // Using `expectedName` instead of the name from the manifest. Custom registries might
    // have a different name than the dependency name in package.json.
    result.pkg.name = stringBuilder.append<ExternalString, typeof ExternalString>(expectedName, ExternalString);
    // Cursors into all_extern_strings / version_extern_strings for dependency name/value writes.
    // into all_extern_strings[0..dependency_sum]
    let dependencyNamesCursor: usize = 0;
    // into version_extern_strings
    let dependencyValuesCursor: usize = 0;
    // version_extern_strings trimmed below
    const jsonVersionsExpr = json.get(letters("versions"));
    if (jsonVersionsExpr !== null) {
      const data = jsonVersionsExpr.data as Data;
      if (data.kind === DataKind.EObjectJSON) {
        const versionsObj = data.value;
        const versions = storeRefGet2(versionsObj).properties();
        // versions change more often than names
        // so names go last because we are better able to dedupe at the end
        let prevExternBinGroup: [usize, usize] | null = null;
        let prevDeprecated: [Bytes, SemverStringString] = [NOTHING, [0n]];
        const emptyVersion = pinned(
          new PackageVersion(
            Integrity.default(),
            /* dependencies */ ExternalStringMap.default(),
            /* optionalDependencies */ ExternalStringMap.default(),
            /* peerDependencies */ ExternalStringMap.default(),
            /* devDependencies */ ExternalStringMap.default(),
            /* bundledDependencies */ ExternalSliceU64.default2(),
            Bin.init(),
            /* engines */ ExternalStringMap.default(),
            /* nonOptionalPeerDependenciesStart */ 0,
            /* manDir */ ExternalString.default2(),
            /* tarballUrl */ ExternalString.default2(),
            /* deprecated */ [0n],
            /* unpackedSize */ 0,
            /* fileCount */ 0,
            /* os */ OPERATING_SYSTEM_ALL,
            /* cpu */ ARCHITECTURE_ALL,
            LIBC_NONE,
            /* hasInstallScript */ false,
            /* publishTimestampMs */ 0,
          ),
        );
        const packageVersion = pinned(emptyVersion.copy());
        // PackageVersion's explicit `_padding_*` fields are zeroed by
        // `Default`, so no separate padding scrub is needed.
        // Index the root `time` object once so the per-version publish-time
        // lookup below is O(1) instead of a linear scan of ~V entries.
        const jsonLetters = json.get(letters("time"));
        let timeObj: Gc<Ref<ObjectJSON>> | null;
        if (jsonLetters !== null) {
          const data = jsonLetters.data;
          const objectJSON: Gc<Ref<ObjectJSON>> | null = data.kind === DataKind.EObjectJSON ? data.value : null;
          timeObj = objectJSON;
        } else {
          timeObj = null;
        }
        const propertyJSONs: Lasting<PropertyJSON[]> | null = timeObj !== null ? storeRefGet2(timeObj).properties() : null;
        const timeProps: Lasting<PropertyJSON[]> = propertyJSONs !== null ? propertyJSONs : [];
        const timeIndex = pinned(HashMap.default2<u64, u32, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64));
        if (timeProps.length !== 0) {
          timeIndex.ensureTotalCapacityU32(timeProps.length);
          for (let i = 0; i < timeProps.length; i++) {
            const p = timeProps[i];
            const gop = timeIndex.getOrPutU32(wyhash11(0n, p.key));
            if (!gop.foundExisting) aim<u32>(gop.valuePtr, i >>> 0);
          }
        }
        for (const version of versions) {
          const versionName = version.key;
          let slicedVersion: SlicedString = SlicedString.init(versionName, versionName);
          let parsedVersion: Pinned<ParseResult> = versionTypeParse(slicedVersion);
          if (!parsedVersion.valid) continue;
          // We only need to copy the version tags if it contains pre and/or build
          if (parsedVersion.version.tag.hasBuild() || parsedVersion.version.tag.hasPre()) {
            const versionString = stringBuilder.append<SemverStringString, typeof OfU642>(versionName, OfU642);
            slicedVersion = stringSliced(versionString, stringBuilder.allocatedSlice());
            parsedVersion = versionTypeParse(slicedVersion);
          }
          const versionObj = jsonValueAsObject(version.value);
          packageVersion.become(emptyVersion);
          // `Package.fromNpm` matches these against the dependencies of every group.
          const dependenciesField = bundledDependenciesField(versionObj);
          let externalSlice: Pinned<ExternalSliceU64>;
          if (dependenciesField !== null && dependenciesField.kind === JsonValueKind.Boolean && dependenciesField.value) {
            externalSlice = EXTERNAL_SLICE_INVALID_U64.copy();
          } else if (dependenciesField !== null && dependenciesField.kind === JsonValueKind.Array) {
            const arr = dependenciesField.value as Gc<Ref<ArrayJSON>>;
            const bundledDepsBegin = bundledDepsOffset;
            for (const bundledDep of storeRefGet2<ArrayJSON>(arr).items()) {
              const name = jsonValueAsStr(bundledDep);
              if (name === null) continue;
              bundledDepsBuf[bundledDepsOffset] = builderStringHash(name);
              bundledDepsOffset++;
            }
            externalSlice = init_U64(bundledDepsBuf, subarray(bundledDepsBuf, bundledDepsBegin, bundledDepsOffset));
          } else {
            externalSlice = ExternalSliceU64.default2();
          }
          packageVersion.bundledDependencies.become(externalSlice);
          const cpu: JsonValue | null = versionObj !== null ? versionObj.get(letters("cpu")) : null;
          if (cpu !== null) packageVersion.cpu = negatableFromJsonValue<typeof OfU162, 4094>(cpu, OfU162);
          const os: JsonValue | null = versionObj !== null ? versionObj.get(letters("os")) : null;
          if (os !== null) packageVersion.os = negatableFromJsonValue<typeof OfU163, 510>(os, OfU163);
          const libc: JsonValue | null = versionObj !== null ? versionObj.get(letters("libc")) : null;
          if (libc !== null) packageVersion.libc = negatableFromJsonValue_ResolverHooksLibc(libc);
          const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(letters("hasInstallScript")) : null;
          if (jsonValue !== null && jsonValue.kind === JsonValueKind.Boolean) {
            packageVersion.hasInstallScript = jsonValue.value;
          } else {
            const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(letters("scripts")) : null;
            const scripts: ObjectJSON | null = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            if (scripts !== null) {
              // The full manifest has `scripts` instead of the field. The registry and npm
              // derive the field from them in the same way.
              let hasInstallScript: boolean = false;
              for (const item of [letters("preinstall"), letters("install"), letters("postinstall")] as const) {
                const f = (name: Bytes): Bytes | null => {
                  const jsonValue = scripts.get(name);
                  if (jsonValue === null) return null;
                  return jsonValueAsStr(jsonValue);
                };
                const f2 = f(item);
                if (f2 === null) continue;
                if (f2.length !== 0) {
                  hasInstallScript = true;
                  break;
                }
              }
              packageVersion.hasInstallScript = hasInstallScript;
            }
          }
          const message = deprecationMessage(versionObj);
          if (message !== null) {
            if (!isSame(message, prevDeprecated[0]))
              prevDeprecated = [message, stringBuilder.append<SemverStringString, typeof OfU642>(message, OfU642)];
            packageVersion.deprecated = prevDeprecated[1];
          }
          block3: {
            // bins are extremely repetitive
            // We try to avoid storing copies the string
            const bin: JsonValue | null = versionObj !== null ? versionObj.get(letters("bin")) : null;
            if (bin !== null) {
              if (bin.kind === JsonValueKind.Object) {
                const obj = bin.value as Gc<Ref<ObjectJSON>>;
                // npm (normalize-package-bin) skips a value that is not a string.
                const all = storeRefGet2(obj).properties();
                const vec = pinned(new Vec<[Bytes, Bytes]>());
                for (const item of all) {
                  const f = (p: Pinned<PropertyJSON>): [Bytes, Bytes] | null => {
                    const str = jsonValueAsStr(p.value);
                    if (str === null) return null;
                    return [p.key, str];
                  };
                  const f2 = f(item);
                  if (f2 === null) continue;
                  vec.push(f2);
                }
                let entries: Lasting<[Bytes, Bytes][]> = vec.all();
                const len = entries.length;
                if (len !== 0) {
                  if (len === 1) {
                    const left = entries;
                    if (left.length > 0) entries = subarray(left, 1);
                    if (left.length === 0) unreachable();
                    const [binName, value] = left[0];
                    packageVersion.bin = new Bin(
                      Tag.NamedFile,
                      valueInitNamedFile([
                        stringBuilder.append<SemverStringString, typeof OfU642>(binName, OfU642),
                        stringBuilder.append<SemverStringString, typeof OfU642>(value, OfU642),
                      ]),
                    );
                  } else {
                    const groupStart = externStringsBinEntriesCursor;
                    const groupLen = len * 2;
                    let isIdentical: boolean =
                      prevExternBinGroup !== null && Math.max(prevExternBinGroup[1] - prevExternBinGroup[0], 0) === groupLen;
                    // The boxed slice is fully initialised
                    // (`vec![Default; n].into_boxed_slice()` in the counting
                    // pass) and `ExternalString: Copy`, so plain absolute
                    // indexing at `group_start + group_i` works — no
                    // `from_raw_parts`/`.add()` needed, and the `prev` read
                    // at a disjoint index needs no split.
                    let count = 0;
                    for (const part of entries) {
                      for (const groupI of [part[0], part[1]] as const) {
                        const i = count++;
                        const cur = stringBuilder.append<ExternalString, typeof ExternalString>(groupI, ExternalString);
                        allExternStringsBinEntries[groupStart + i] = cur;
                        if (isIdentical) {
                          const prev = prevExternBinGroup!;
                          const prevItem = allExternStringsBinEntries[prev[0] + i];
                          isIdentical = cur.hash === prevItem.hash;
                        }
                      }
                    }
                    let finalRange: [usize, usize];
                    if (isIdentical) {
                      finalRange = prevExternBinGroup!;
                    } else {
                      const to = groupStart + groupLen;
                      prevExternBinGroup = [groupStart, to];
                      externStringsBinEntriesCursor += groupLen;
                      finalRange = [groupStart, to];
                    }
                    packageVersion.bin = new Bin(
                      Tag.Map,
                      initMap(init(allExternStringsBinEntries, subarray(allExternStringsBinEntries, finalRange[0], finalRange[1]))),
                    );
                  }
                }
                break block3;
              }
              if (bin.kind === JsonValueKind.String) {
                const stri = bin.value as Bytes;
                if (stri.length !== 0) {
                  packageVersion.bin = new Bin(
                    Tag.File,
                    valueInitFile(stringBuilder.append<SemverStringString, typeof OfU642>(stri, OfU642)),
                  );
                  break block3;
                }
              }
            }
            // https://docs.npmjs.com/cli/v8/configuring-npm/package-json#directoriesbin
            // Because of the way the bin directive works,
            // specifying both a bin path and setting
            // directories.bin is an error. If you want to
            // specify individual files, use bin, and for all
            // the files in an existing bin directory, use
            // directories.bin.
            const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(letters("directories")) : null;
            const objectJSON: ObjectJSON | null = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            const jsonValue2: JsonValue | null = objectJSON !== null ? objectJSON.get(letters("bin")) : null;
            const str_: Bytes | null = jsonValue2 !== null ? jsonValueAsStr(jsonValue2) : null;
            if (str_ !== null) {
              if (str_.length !== 0) {
                packageVersion.bin = new Bin(Tag.Dir, valueInitDir(stringBuilder.append<SemverStringString, typeof OfU642>(str_, OfU642)));
                break block3;
              }
            }
          }
          block4: {
            const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(letters("dist")) : null;
            const dist: ObjectJSON | null = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            if (dist !== null) {
              const jsonValue = dist.get(letters("tarball"));
              const tarball: Bytes | null = jsonValue !== null ? jsonValueAsStr(jsonValue) : null;
              if (tarball !== null) {
                if (tarball.length !== 0) {
                  packageVersion.tarballUrl = stringBuilder.append<ExternalString, typeof ExternalString>(tarball, ExternalString);
                  allTarballUrlStrings[tarballUrlStringsCursor] = packageVersion.tarballUrl;
                  tarballUrlStringsCursor++;
                }
              }
              const distLetters = dist.get(letters("fileCount"));
              if (distLetters !== null && distLetters.kind === JsonValueKind.Number) {
                packageVersion.fileCount = u32OfFloat(distLetters.value);
              }
              const letters2 = dist.get(letters("unpackedSize"));
              if (letters2 !== null && letters2.kind === JsonValueKind.Number) packageVersion.unpackedSize = u32OfFloat(letters2.value);
              let malformed: boolean = false;
              const letters3 = dist.get(letters("integrity"));
              const shasumStr: Bytes | null = letters3 !== null ? jsonValueAsStr(letters3) : null;
              if (shasumStr !== null) {
                packageVersion.integrity.become(installIntegrityParse(shasumStr));
                if (tagIsSupported(packageVersion.integrity.tag)) break block4;
                malformed = shasumStr.length !== 0;
              }
              const letters4 = dist.get(letters("shasum"));
              const shasumStr2: Bytes | null = letters4 !== null ? jsonValueAsStr(letters4) : null;
              if (shasumStr2 !== null) {
                const shaSum = Integrity.parseShaSum(shasumStr2);
                if (!(shaSum instanceof ThrownInstallErrorError)) {
                  const integrity = pinned(shaSum.copy());
                  if (tagIsSupported(integrity.tag)) {
                    packageVersion.integrity.become(integrity);
                    break block4;
                  }
                }
                if (!!(shaSum instanceof ThrownInstallErrorError)) malformed = true;
              }
              if (malformed) {
                log.addWarningFmt(
                  null,
                  LOC_EMPTY,
                  `Unsupported or malformed integrity hash in registry metadata for ${asUtf8(expectedName)}@${formatted(f => escapeControlCharsFmt_BStr(versionName, f))}, tarball will not be verified`,
                );
              }
            }
          }
          let nonOptionalPeerDependencyOffset: usize = 0;
          for (let groupIdx = 0; groupIdx < 3; groupIdx++) {
            const item = PARSE_TABLE_2[groupIdx];
            const isPeer = isText(item.prop, "peerDependencies");
            // For peer deps, fall through with an empty `items`
            // slice when `peerDependencies` is absent so that
            // `peerDependenciesMeta`-only entries (synthesised
            // below) still get a build pass.
            const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(item.prop) : null;
            const objectJSON: ObjectJSON | null = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            const propertyJSONs: Lasting<PropertyJSON[]> | null = objectJSON !== null ? objectJSON.properties() : null;
            const items: Lasting<PropertyJSON[]> = propertyJSONs !== null ? propertyJSONs : [];
            let peerDepsMeta: ObjectJSON | null;
            if (isPeer) {
              const jsonValue: JsonValue | null = versionObj !== null ? versionObj.get(letters("peerDependenciesMeta")) : null;
              peerDepsMeta = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
            } else {
              peerDepsMeta = null;
            }
            const hasMetaOnlyPeers = peerDepsMeta !== null && peerDepsMeta.properties().length !== 0;
            if (items.length > 0 || hasMetaOnlyPeers) {
              const namesBase = dependencyNamesCursor;
              const nameHasher = Wyhash11.init(0n);
              const versionHasher = Wyhash11.init(0n);
              if (isPeer) {
                optionalPeerDepNames.length = 0;
                if (peerDepsMeta !== null) {
                  const meta = peerDepsMeta as ObjectJSON;
                  const metaProps = meta.properties();
                  optionalPeerDepNames.reserve(metaProps.length);
                  for (const metaProp of metaProps) {
                    const objectJSON = jsonValueAsObject(metaProp.value);
                    const optional: JsonValue | null = objectJSON !== null ? objectJSON.get(letters("optional")) : null;
                    if (optional !== null) {
                      if (!(optional.kind === JsonValueKind.Boolean && optional.value)) continue;
                      optionalPeerDepNames.push(builderStringHash(metaProp.key));
                    }
                  }
                }
              }
              let i: usize = 0;
              for (const item of items) {
                const nameStr = item.key;
                const versionStr = jsonValueAsStr(item.value);
                if (versionStr === null) continue;
                const next = stringBuilder.append<ExternalString, typeof ExternalString>(nameStr, ExternalString);
                allExternStrings[namesBase + i] = next;
                const nextAppend = stringBuilder.append<ExternalString, typeof ExternalString>(versionStr, ExternalString);
                versionExternStrings[dependencyValuesCursor + i] = nextAppend;
                if (isPeer) {
                  if (optionalPeerDepNames.all().some(x => x === allExternStrings[namesBase + i].hash)) {
                    // For optional peer dependencies, we store a length instead of a whole separate array
                    // To make that work, we have to move optional peer dependencies to the front of the array
                    //
                    if (nonOptionalPeerDependencyOffset !== i) {
                      swap(allExternStrings, namesBase + i, namesBase + nonOptionalPeerDependencyOffset);
                      swap(versionExternStrings, dependencyValuesCursor + i, dependencyValuesCursor + nonOptionalPeerDependencyOffset);
                    }
                    nonOptionalPeerDependencyOffset++;
                  }
                  if (optionalPeerDepNames.length === 0) {
                    const namesHashBytes = bytesOf64(allExternStrings[namesBase + i].hash);
                    update(nameHasher, namesHashBytes);
                    const versionsHashBytes = bytesOf64(versionExternStrings[dependencyValuesCursor + i].hash);
                    update(versionHasher, versionsHashBytes);
                  }
                } else {
                  const namesHashBytes = bytesOf64(allExternStrings[namesBase + i].hash);
                  update(nameHasher, namesHashBytes);
                  const versionsHashBytes = bytesOf64(versionExternStrings[dependencyValuesCursor + i].hash);
                  update(versionHasher, versionsHashBytes);
                }
                i++;
              }
              if (isPeer) {
                // Append meta-only optional peers (declared
                // in `peerDependenciesMeta` but not in
                // `peerDependencies`) as `"*"` versions.
                // pnpm/yarn do this; webpack relies on it
                // to make `webpack-cli` reachable.
                if (peerDepsMeta !== null) {
                  const meta = peerDepsMeta as ObjectJSON;
                  outer3: for (const item of meta.properties()) {
                    const objectJSON = jsonValueAsObject(item.value);
                    const optional: JsonValue | null = objectJSON !== null ? objectJSON.get(letters("optional")) : null;
                    if (optional === null) continue;
                    if (!(optional.kind === JsonValueKind.Boolean && (optional.value as boolean))) continue;
                    const metaKey = item.key;
                    const metaHash = builderStringHash(metaKey);
                    const to = namesBase + i;
                    for (let i2 = namesBase; i2 < to; i2++) {
                      const existing = allExternStrings[i2];
                      if (existing.hash === metaHash) continue outer3;
                    }
                    const next = stringBuilder.append<ExternalString, typeof ExternalString>(metaKey, ExternalString);
                    allExternStrings[namesBase + i] = next;
                    const nextAppend = stringBuilder.append<ExternalString, typeof ExternalString>(letters("*"), ExternalString);
                    versionExternStrings[dependencyValuesCursor + i] = nextAppend;
                    if (nonOptionalPeerDependencyOffset !== i) {
                      swap(allExternStrings, namesBase + i, namesBase + nonOptionalPeerDependencyOffset);
                      swap(versionExternStrings, dependencyValuesCursor + i, dependencyValuesCursor + nonOptionalPeerDependencyOffset);
                    }
                    nonOptionalPeerDependencyOffset++;
                    i++;
                  }
                }
              }
              const count = i as usize;
              // The peer slice was over-reserved by the
              // number of `peerDependenciesMeta` entries (so
              // meta-only synthesised peers had room); trim
              // to what was actually written before the
              // ExternalStringList offsets are computed.
              const thisNames = subarray(allExternStrings, namesBase, namesBase + count);
              const thisVersions = subarray(versionExternStrings, dependencyValuesCursor, dependencyValuesCursor + count);
              let nameList: ExternalSlice<ExternalString> = init(allExternStrings, thisNames);
              let versionList: ExternalSlice<ExternalString> = init(versionExternStrings, thisVersions);
              if (isPeer) packageVersion.nonOptionalPeerDependenciesStart = nonOptionalPeerDependencyOffset >>> 0;
              if (count > 0 && (!isPeer || optionalPeerDepNames.length === 0)) {
                const nameMapHash = nameHasher.final();
                const versionMapHash = versionHasher.final();
                const nameEntry = allExternStringsDedupeMap.getOrPut(nameMapHash, externalSliceDefault_ExternalString);
                if (nameEntry.foundExisting) {
                  nameList = aimed(nameEntry.valuePtr);
                } else {
                  aim<ExternalSlice<ExternalString>>(nameEntry.valuePtr, nameList);
                  dependencyNamesCursor += count;
                }
                const versionEntry = versionExternStringsDedupeMap.getOrPut(versionMapHash, externalSliceDefault_ExternalString);
                if (versionEntry.foundExisting) {
                  versionList = aimed(versionEntry.valuePtr);
                } else {
                  aim<ExternalSlice<ExternalString>>(versionEntry.valuePtr, versionList);
                  dependencyValuesCursor += count;
                }
              }
              if (isPeer && optionalPeerDepNames.length !== 0) {
                dependencyNamesCursor += count;
                dependencyValuesCursor += count;
              }
              const map: ExternalStringMap = new ExternalStringMap(nameList, versionList);
              switch (groupIdx) {
                case 0:
                  packageVersion.dependencies = map;
                  break;
                case 1:
                  packageVersion.optionalDependencies = map;
                  break;
                case 2:
                  packageVersion.peerDependencies = map;
                  break;
                default:
                  unreachable();
              }
            }
          }
          const i = timeIndex.get(wyhash11(0n, versionName), identityContextCtxHash_U64, identityContextCtxEql_U64);
          if (i !== null) {
            const indexed = timeProps[i];
            let entry: Pinned<PropertyJSON> | null;
            if (isSame(indexed.key, versionName)) {
              entry = indexed;
            } else {
              // Hash collision: fall back to a linear scan so the
              // result matches the previous `ObjectJSON.get` exactly.
              entry = timeProps.find(item => isSame(item.key, versionName)) ?? null;
            }
            if (entry !== null) {
              const entry2 = entry as Pinned<PropertyJSON>;
              packageVersion.publishTimestampMs = publishTimestampMs(entry2.value);
            }
          }
          if (!parsedVersion.version.tag.hasPre()) {
            allSemverVersions[releaseVersionsCursor] = parsedVersion.version.min();
            versionedPackages[versionedPackageReleasesStart].become(packageVersion);
            releaseVersionsCursor++;
            versionedPackageReleasesStart++;
          } else {
            allSemverVersions[prereleaseVersionsCursor] = parsedVersion.version.min();
            versionedPackages[versionedPackagePrereleasesStart].become(packageVersion);
            prereleaseVersionsCursor++;
            versionedPackagePrereleasesStart++;
          }
        }
        externStringsConsumed = dependencyNamesCursor;
      }
    }
    let externStringsCursor: usize = externStringsConsumed;
    const jsonDist = json.get(letters("dist-tags"));
    if (jsonDist !== null) {
      const data = jsonDist.data;
      if (data.kind === DataKind.EObjectJSON) {
        const obj = data.value;
        const tags = storeRefGet2(obj).properties();
        let distTagI: usize = 0;
        for (const tag of tags) {
          const next = stringBuilder.append<ExternalString, typeof ExternalString>(tag.key, ExternalString);
          allExternStrings[externStringsCursor + distTagI] = next;
          const versionName = jsonValueAsStr(tag.value);
          if (versionName === null) continue;
          const distTagValueLiteral = stringBuilder.append<ExternalString, typeof ExternalString>(versionName, ExternalString);
          const slicedString = stringSliced(distTagValueLiteral.value, stringBuilder.allocatedSlice());
          const nextParse = pinned(versionTypeParse(slicedString)).version.min();
          allSemverVersions[distTagVersionsStart + distTagI] = nextParse;
          distTagI++;
        }
        result.pkg.distTags = new DistTagMap(
          init(allExternStrings, subarray(allExternStrings, externStringsCursor, externStringsCursor + distTagI)),
          init(allSemverVersions, subarray(allSemverVersions, distTagVersionsStart, distTagVersionsStart + distTagI)),
        );
        externStringsCursor += distTagI;
      }
    }
    if (lastModified.length !== 0) result.pkg.lastModified = stringBuilder.append<SemverStringString, typeof OfU642>(lastModified, OfU642);
    if (etag.length !== 0) result.pkg.etag = stringBuilder.append<SemverStringString, typeof OfU642>(etag, OfU642);
    const jsonNameQ = json.asProperty(letters("modified"));
    if (jsonNameQ !== null) {
      const field = jsonNameQ.expr.asUtf8StringLiteral();
      if (field === null) return null;
      result.pkg.modified = stringBuilder.append<SemverStringString, typeof OfU642>(field, OfU642);
    }
    const pair: [usize, usize] = [0, releaseVersionsLen];
    result.pkg.releases = result.pkg.releases.withKeys(init(allSemverVersions, subarray(allSemverVersions, pair[0], pair[1])));
    result.pkg.releases = result.pkg.releases.withValues(init_PackageVersion(versionedPackages, subarray(versionedPackages, 0, to)));
    const pair2: [usize, usize] = [releaseVersionsLen, to4];
    result.pkg.prereleases = result.pkg.prereleases.withKeys(init(allSemverVersions, subarray(allSemverVersions, pair2[0], pair2[1])));
    result.pkg.prereleases = result.pkg.prereleases.withValues(
      init_PackageVersion(versionedPackages, subarray(versionedPackages, releaseVersionsLen, to2)),
    );
    const maxVersionsCount = Math.max(releaseVersionsLen, Math.max(to4 - releaseVersionsLen, 0));
    // Sort the list of packages in a deterministic order
    // Usually, npm will do this for us.
    // But, not always.
    // See https://github.com/oven-sh/bun/pull/6611
    //
    // The tricky part about this code is we need to sort two different arrays.
    // To do that, we create a 3rd array, containing indices into the other 2 arrays.
    const bytes = stringBuilder.allocatedSlice();
    const all = result.pkg.releases.keys.get(allSemverVersions);
    const count = Math.max(all.length + 1 - 2, 0);
    let holds: boolean = !allFrom(0, count, i => {
      const to = i + 2;
      const it = subarray(all, i, to);
      return it[0].order(it[1], bytes, bytes) < 0;
    });
    if (!holds) {
      const versionTypes = result.pkg.prereleases.keys.get(allSemverVersions);
      const count = Math.max(versionTypes.length + 1 - 2, 0);
      holds = !allFrom(0, count, i => {
        const to = i + 2;
        const it = subarray(versionTypes, i, to);
        return it[0].order(it[1], bytes, bytes) < 0;
      });
    }
    if (holds) {
      const allIndices = pinned(vecOf<u32>(filled<u32>(maxVersionsCount, 0)));
      const each = VersionType.default();
      const allClonedVersions = pinned(vecOf<VersionType<u64>>(madeTimes(maxVersionsCount, () => each.clone())));
      const each2 = pinned(PackageVersion.default());
      const allClonedPackages = pinned(recordsOver<PackageVersion>(recordsMade<PackageVersion>(maxVersionsCount, () => each2.copy())));
      const { releases: releasesList, prereleases: releasesList2 } = result.pkg;
      for (let releaseI = 0; releaseI < 2; releaseI++) {
        // Sanity check:
        // When reading the versions, we iterate through the
        // list backwards to choose the highest matching
        // version. Two keys can name one version ("1.0.0" and
        // "01.0.0"), so neighbours can be equal.
        const release: ExternVersionMap = [releasesList, releasesList2][releaseI];
        const len = release.keys.len;
        const indices = subarray(allIndices.room, 0, len);
        const clonedPackages = subarray(allClonedPackages.room, 0, len);
        const clonedVersions = subarray(allClonedVersions.room, 0, len);
        // `ExternalSlice` offsets index into `versionedPackages` /
        // `allSemverVersions`, both fully-initialised `Box<[T]>`s
        // (created via `vec![Default; n].into_boxed_slice()` above),
        // so safe slice indexing suffices. The two boxes are
        // distinct allocations so the two `&mut` borrows do not
        // overlap.
        const versionedPackages_ = subarray(versionedPackages, release.values.off, release.values.off + len);
        const semverVersions_ = subarray(allSemverVersions, release.keys.off, release.keys.off + len);
        copyRecords<PackageVersion>(clonedPackages, 0, versionedPackages_, x => pinned(x.copy()));
        copyOver(clonedVersions, 0, semverVersions_);
        for (let i = 0; i < indices.length; i++) indices[i] = i >>> 0;
        const stringBytes = stringBuilder.allocatedSlice();
        sortIndices(indices, (left, right) => clonedVersions[left].order(clonedVersions[right], stringBytes, stringBytes));
        const count = Math.min(indices.length, versionedPackages_.length);
        const count2 = Math.min(count, semverVersions_.length);
        for (let i = 0; i < count2; i++) {
          const i2 = indices[i];
          const pkg = versionedPackages_[i];
          pkg.become(clonedPackages[i2]);
          semverVersions_[i] = clonedVersions[i2];
        }
      }
    }
    const externStringsRemaining = allExternStrings.length - externStringsCursor;
    if (externStringsRemaining + tarballUrlsCount > 0) {
      // `ExternalString` is `Copy` POD — an element-wise
      // `copy_from_slice` suffices.
      if (tarballUrlStringsCursor > 0)
        copyOver(allExternStrings, externStringsCursor, subarray(allTarballUrlStrings, 0, tarballUrlStringsCursor));
      // all_extern_strings = all_extern_strings[0 .. len - extern_strings_remaining]
      // trim by truncating the boxed slice via Vec round-trip
      const newLen = allExternStrings.length - externStringsRemaining;
      const old = allExternStrings;
      allExternStrings = [];
      allExternStrings = shrunk<ExternalString>(old, newLen);
    }
    result.pkg.stringListsBuf = result.pkg.stringListsBuf.withOff(0);
    result.pkg.stringListsBuf = result.pkg.stringListsBuf.withLen(allExternStrings.length);
    result.pkg.versionsBuf = result.pkg.versionsBuf.withOff(0);
    result.pkg.versionsBuf = result.pkg.versionsBuf.withLen(allSemverVersions.length);
    result.versions = allSemverVersions;
    result.externalStrings = allExternStrings;
    result.externalStringsForVersions = shrunk<ExternalString>(versionExternStrings, dependencyValuesCursor);
    result.packageVersions = versionedPackages;
    result.externStringsBinEntries = shrunk<ExternalString>(allExternStringsBinEntries, externStringsBinEntriesCursor);
    result.bundledDepsBuf = bundledDepsBuf;
    result.pkg.publicMaxAge = publicMaxAge;
    result.pkg.hasExtendedManifest = bitOf(isExtendedManifest);
    const buf = stringBuilder.ptr;
    stringBuilder.ptr = null;
    if (buf !== null) result.stringBuf = shrunkBytes(buf, stringBuilder.len);
    return result;
  }
}

export const SERIALIZER_HEADER_BYTES: string = "#!/usr/bin/env bun\nbun-npm-manifest-cache-v0.0.8\n";

function serializerReadArrayBytes(stream: Pinned<FixedBufferStream>): Bytes | ThrownInstallErrorError {
  let byteLen: u64;
  try {
    byteLen = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (byteLen === 0n) return OF_TEXT_TABLE;
  stream.pos += alignerSkipAmount(stream.pos);
  const remaining = cut(stream.buffer, Math.min(stream.pos, stream.buffer.length));
  if (u64(remaining.length) < byteLen) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BufferTooSmall });
  const resultBytes = cut(remaining, 0, usizeOf(byteLen));
  stream.pos += resultBytes.length;
  return resultBytes;
}

function serializerReadArrayBytes_U8(stream: Pinned<FixedBufferStream>): Bytes | ThrownInstallErrorError {
  let byteLen: u64;
  try {
    byteLen = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (byteLen === 0n) return OF_TEXT_TABLE;
  stream.pos += alignerSkipAmount_U8(stream.pos);
  const remaining = cut(stream.buffer, Math.min(stream.pos, stream.buffer.length));
  if (u64(remaining.length) < byteLen) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BufferTooSmall });
  const resultBytes = cut(remaining, 0, usizeOf(byteLen));
  stream.pos += resultBytes.length;
  return resultBytes;
}

function serializerReadArray(stream: Pinned<FixedBufferStream>): Lasting<ExternalString[]> | ThrownInstallErrorError {
  const result = serializerReadArrayBytes(stream);
  if (result instanceof ThrownInstallErrorError) return result;
  const all = loadedAll(result, 16, (from, at) => loadExternalString(from, at));
  if (!(result.length % 16 === 0)) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BufferTooSmall });
  return all;
}

function serializerReadArray_U64(stream: Pinned<FixedBufferStream>): Lasting<u64[]> | ThrownInstallErrorError {
  const result = serializerReadArrayBytes(stream);
  if (result instanceof ThrownInstallErrorError) return result;
  const all = loadedAll(result, 8, (from, at) => load64(from, at));
  if (!(result.length % 8 === 0)) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BufferTooSmall });
  return all;
}

function serializerReadArray_U8(stream: Pinned<FixedBufferStream>): Bytes | ThrownInstallErrorError {
  "use inline";
  const result = serializerReadArrayBytes_U8(stream);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

function serializerReadArray_VersionTypeU64(stream: Pinned<FixedBufferStream>): Lasting<VersionType<u64>[]> | ThrownInstallErrorError {
  const result = serializerReadArrayBytes(stream);
  if (result instanceof ThrownInstallErrorError) return result;
  const all = loadedAll(result, 56, (from, at) => loadVersionTypeU64(from, at));
  if (!(result.length % 56 === 0)) return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.BufferTooSmall });
  return all;
}

function serializerWriteFile(
  this_: Pinned<PackageManifest>,
  registry: ManifestCacheKey,
  tmpPath: Bytes,
  tempDir: TemporaryDirectory,
  outpath: Bytes,
): true | ThrownInstallErrorError {
  // 64 KB sounds like a lot but when you consider that this is only about 6 levels deep in the stack, it's not that much.
  const buffer = pinned(new Buf(0 + 64));
  const result = write(this_, registry, buffer);
  if (result instanceof ThrownInstallErrorError) return result;
  // --- Perf Improvement #1 ----
  // Do not forget to buffer writes!
  //
  // --- Perf Improvement #2 ----
  // GetFinalPathnameByHandle is very expensive if called many times
  // We skip calling it when we are giving an absolute file path.
  // This needs many more call sites, doesn't have much impact on this location.
  const tmpdir = tempDir.handle;
  const cacheDir = tempDir.cache.handle.fd;
  let tmp2: Pinned<RemoveOnDrop<Bytes, Pinned<Dir>, false>>;
  block: {
    const flags = WRONLY;
    const mask = 436;
    // Do our best to use O_TMPFILE, so that if this process is interrupted, we don't leave a temporary file behind.
    // O_TMPFILE is Linux-only. Not all filesystems support O_TMPFILE.
    // https://manpages.debian.org/testing/manpages-dev/openat.2.en.html#O_TMPFILE
    const result = caught(
      (): Pinned<File> => File.openat(cacheDir, zStrFromSliceWithNul(letters(".\u0000")), flags | TMPFILE, mask),
      ThrownSysErrorError,
    );
    if (result instanceof ThrownSysErrorError) {
      if (verboseInstall()) warnOnce();
    } else {
      const file = result as Pinned<File>;
      try {
        try {
          file.writeAll(buffer.bytes());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        const result = failureOf(() => linkatTmpfile(file.handle, cacheDir, outpath), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) return true;
        try {
          linkatTmpfile(file.handle, tmpdir.fd, tmpPath);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        tmp2 = RemoveOnDrop.new<Bytes, Pinned<Dir>, false>(tmpdir, tmpPath, false);
        break block;
      } finally {
        file.drop();
      }
    }
    let tmp: Tmpfile<Bytes, Pinned<Dir>>;
    try {
      tmp = Tmpfile.openDir(tmpdir, tmpPath, flags | CREAT | TRUNC, mask);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    let x2Lives = true;
    try {
      try {
        borrow(tmp.file.value).writeAll(buffer.bytes());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      x2Lives = false;
      tmp2 = tmp.close(ownDrop_3);
    } finally {
      if (x2Lives) dropTmpfileZStrDir(tmp);
    }
  }
  let xLives = true;
  try {
    // Attempt #1. Rename the file.
    let rc: true | ThrownSysErrorError;
    try {
      const name = tmp2.name;
      if (name === null) unreachable();
      renameat<Pinned<Dir>, Fd>(tmpdir, name, cacheDir, outpath);
      rc = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      rc = e;
    }
    if (rc instanceof ThrownSysErrorError) {
      const err = rc.error;
      // Fallback path: atomically swap from <tmp>/*.npm -> <cache>/*.npm, then unlink the temporary file.
      // On Darwin `Errno::EOPNOTSUPP` resolves to 102 while
      // the kernel reports errno **45** (ENOTSUP), so match
      // `ENOTSUP` as well to keep the macOS
      // `renameat2(.exchange)` fallback reachable. On
      // Linux/FreeBSD the two names alias the same value,
      // so compare by equality (a `matches!` pattern would
      // flag the alias as unreachable).
      const errno = err.getErrno();
      if (
        errno === SystemErrno.EEXIST ||
        (errno as SystemErrno) === SystemErrno.ENOTEMPTY ||
        (errno as SystemErrno) === SystemErrno.ENOTSUP ||
        errno === SYSTEM_ERRNO_EOPNOTSUPP
      ) {
        // Atomically swap the old file with the new file.
        try {
          const fromDir = tmpdir.fd;
          const name = tmp2.name;
          if (name === null) unreachable();
          renameat2(fromDir, name, cacheDir, outpath, RenameMode.Exchange);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        // Success.
        return true;
      }
    } else {
      xLives = false;
      tmp2.keep(ownDrop_3);
    }
    // Keep the entry in place the whole time: rename over it below.
    try {
      const result = rc as true | ThrownSysErrorError;
      if (result instanceof ThrownSysErrorError) throw result;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    return true;
  } finally {
    if (xLives) tmp2.drop_3();
  }
}

const DID_WARN = new Atomic(false ? 1n : 0n);

function warnOnce(): void {
  // .monotonic is okay because we only ever set this to true, and
  // we don't rely on any side effects from a thread that
  // previously set this to true.
  if (swapWord(DID_WARN, 1n) === 0n) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} Linux filesystem or kernel lacks O_TMPFILE support. Using a fallback instead.\n`,
    );
    // This is not an error. Nor is it really a warning.
    flush();
  }
}

function serializerManifestFileName(fileId: u64, urlHash: u64): GenericPath<Pinned<HeapBackend>> {
  const name = pinned(GenericPath.new());
  name.writeFmt(`${displayed(hexIntLower(fileId))}`);
  if (urlHash !== DEFAULT_URL_HASH.deref_2()) {
    name.writeFmt(`-${displayed(hexIntLower(urlHash))}`);
  }
  name.extendFromSlice(letters(".npm"));
  return name.moved();
}

export function serializerSave(
  this_: Pinned<PackageManifest>,
  registry: ManifestCacheKey,
  tempDir: TemporaryDirectory,
): true | ThrownInstallErrorError {
  const fileId = wyhash11(0n, this_.getName());
  const tmpPathBuf = zeros(64);
  let tmpPath: Bytes;
  try {
    tmpPath = FileSystem.tmpname(letters("npm"), tmpPathBuf, fastRandom());
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
  }
  const outPath = pinned(serializerManifestFileName(fileId, registry.urlHash));
  return serializerWriteFile(this_, registry, tmpPath, tempDir, outPath.asSlice());
}

export function serializerLoadByFileId(scope: Pinned<Scope>, cacheDir: Fd, name: Bytes, fileId: u64): Pinned<PackageManifest> | null {
  const fileName = pinned(serializerManifestFileName(fileId, scope.urlHash));
  const cacheFile2 = caught(() => openat(cacheDir, fileName.asSlice(), RDONLY, 0), ThrownSysErrorError);
  let fd: Fd | null;
  try {
    if (cacheFile2 instanceof ThrownSysErrorError) throw cacheFile2;
    fd = cacheFile2;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    fd = null;
  }
  if (fd === null) return null;
  using cacheFile = pinned(File.fromFd(fd));
  // A file that cannot be used is not deleted. Another version of bun may have written
  // it, and the next download of the manifest replaces it.
  let e: ThrownInstallErrorError;
  const scopeLoadByFile = loadByFile(scope, cacheFile);
  let packageManifest: Pinned<PackageManifest> | null | undefined;
  if (scopeLoadByFile instanceof ThrownInstallErrorError) {
    e = scopeLoadByFile;
    packageManifest = undefined;
  } else {
    packageManifest = scopeLoadByFile;
  }
  const packageManifest2 = packageManifest !== undefined ? packageManifest : null;
  return packageManifest2 !== null && isSame(packageManifest2.getName(), name) ? packageManifest2 : null;
}

export function serializerReadAll(bytes: Bytes, scope: Pinned<Scope>): Pinned<PackageManifest> | null | ThrownInstallErrorError {
  if (!isText(cut(bytes, 0, SERIALIZER_HEADER_BYTES.length), SERIALIZER_HEADER_BYTES)) return null;
  const pkgStream = FixedBufferStream.new(bytes);
  pkgStream.pos = SERIALIZER_HEADER_BYTES.length;
  const key = scope.manifestCacheKey();
  let registryHash: u64;
  try {
    registryHash = pkgStream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (key.urlHash !== registryHash) return null;
  let registryLength: u64;
  try {
    registryLength = pkgStream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (key.urlLen !== registryLength) return null;
  // Keep the order in sync with `Serializer.write` and SIZES_FIELDS.
  pkgStream.pos = nextMultipleOf(pkgStream.pos, 8);
  const result = caught((): Pinned<NpmPackage> => pkgStream.readStructNpmPackage(), ThrownErrorError);
  let pkg: Pinned<NpmPackage>;
  done: {
    if (!(result instanceof ThrownErrorError)) {
      const pkg2 = pinned(result.copy());
      if (pkg2.hasExtendedManifest <= 1) {
        pkg = pkg2.copy();
        break done;
      }
    }
    return null;
  }
  const stringBuf = serializerReadArray_U8(pkgStream);
  if (stringBuf instanceof ThrownInstallErrorError) return stringBuf;
  const versions = serializerReadArray_VersionTypeU64(pkgStream);
  if (versions instanceof ThrownInstallErrorError) return versions;
  const externalStrings = serializerReadArray(pkgStream);
  if (externalStrings instanceof ThrownInstallErrorError) return externalStrings;
  const externalStringsForVersions = serializerReadArray(pkgStream);
  if (externalStringsForVersions instanceof ThrownInstallErrorError) return externalStringsForVersions;
  const rawPackageVersions = serializerReadArrayBytes(pkgStream);
  if (rawPackageVersions instanceof ThrownInstallErrorError) return rawPackageVersions;
  const externStringsBinEntries = serializerReadArray(pkgStream);
  if (externStringsBinEntries instanceof ThrownInstallErrorError) return externStringsBinEntries;
  const bundledDepsBuf = serializerReadArray_U64(pkgStream);
  if (bundledDepsBuf instanceof ThrownInstallErrorError) return bundledDepsBuf;
  // The file is ignored if a list of the package points outside its array. A version's
  // lists are checked later, by `isInBounds`. A string outside the buffer reads as "".
  const binAt = 140;
  const binTagAt = binAt + 0;
  const binValueAt = binAt + 4;
  const installScriptAt = 237;
  const count = Math.trunc(rawPackageVersions.length / 248);
  for (let i = 0; i < count; i++) {
    const rawPkg = rawPackageVersions.subarray(i * 248, (i + 1) * 248);
    const item = rawPkg[binTagAt];
    let isBinValid: boolean;
    switch (item) {
      case 0:
      case 1:
      case 2:
      case 3:
        isBinValid = true;
        break;
      case 4: {
        let namesAndPaths: ExternalSlice<ExternalString>;
        try {
          namesAndPaths = FixedBufferStream.new(cut(rawPkg, binValueAt, 248)).readStruct();
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        isBinValid = namesAndPaths.len % 2 === 0 && namesAndPaths.isWithin(externStringsBinEntries);
        break;
      }
      default:
        isBinValid = false;
    }
    if (!isBinValid) return null;
    const rawPkgItem = rawPkg[installScriptAt];
    if (!(rawPkgItem === 0 || rawPkgItem === 1)) return null;
  }
  const all = loadedRecords(rawPackageVersions, 248, (from, at): Pinned<PackageVersion> => loadPackageVersion(from, at));
  const misaligned = NOTHING as Bytes;
  const packageVersions = all;
  if (misaligned.length !== 0) return null;
  const map = pkg.releases;
  const holds =
    map.keys.len === map.values.len &&
    map.keys.isWithin(versions) &&
    map.values.isWithin(packageVersions) &&
    holdsFor(
      pkg.prereleases,
      map => map.keys.len === map.values.len && map.keys.isWithin(versions) && map.values.isWithin(packageVersions),
    );
  let isInBounds: boolean =
    holds &&
    pkg.distTags.tags.len === pkg.distTags.versions.len &&
    pkg.distTags.tags.isWithin(externalStrings) &&
    pkg.distTags.versions.isWithin(versions) &&
    pkg.versionsBuf.isWithin(versions) &&
    pkg.stringListsBuf.isWithin(externalStrings);
  if (isInBounds) {
    const all: Lasting<[u64][]> = [pkg.lastModified, pkg.etag, pkg.modified, pkg.name.value];
    isInBounds = all.every(x => stringIsWithin(x, stringBuf));
  }
  if (!isInBounds) return null;
  return new PackageManifest(
    pkg.copy(),
    kept(stringBuf),
    versions,
    externalStrings,
    externalStringsForVersions,
    packageVersions,
    externStringsBinEntries,
    bundledDepsBuf,
  );
}

export class FindResult implements Value {
  constructor(
    readonly version: VersionType<u64>,
    readonly package_: Pinned<PackageVersion>,
  ) {}

  /** The tarball URL the registry advertised for this version (empty when the manifest omitted it). */
  tarballUrl(manifest: Pinned<PackageManifest>): Buf {
    return Buf.of(this.package_.tarballUrl.slice(manifest.stringBuf));
  }

  isNewerThan(manifest: Pinned<PackageManifest>, current: VersionType<u64>, currentBuf: Bytes): boolean {
    "use inline";
    return this.version.order(current, manifest.stringBuf, currentBuf) > 0;
  }
}

/** A malformed entry (`foo@`, `foo@^1`) is dropped with a warning, never widened to the name. */
export function minimumReleaseAgeExcludesParse(entries: Lasting<Bytes[]>, log: Log): Vec<[Bytes, VersionType<u64> | null]> {
  const list = pinned(new Vec<[Bytes, VersionType<u64> | null]>());
  for (const entry of entries) {
    // Skip a scope's leading `@` so `@types/node@20.0.0` splits after the name.
    const nameStart = bitOf(startsWithChar(entry, ch("@")));
    const at = indexOfCharUsize(cut(entry, nameStart), ch("@"));
    if (at === null) {
      list.push([entry, null]);
      continue;
    }
    const name = cut(entry, 0, nameStart + at);
    const specs = cut(entry, nameStart + at + 1);
    const firstOfEntry = list.length;
    const iterator = split(specs, letters("||"));
    for (let spec = iterator.iteratorNext(); spec !== null; spec = iterator.iteratorNext()) {
      const version = VersionType.parseExact(SlicedString.init(spec, spec));
      if (version === null) {
        list.truncate(firstOfEntry);
        const escapeControlChars2 = name;
        log.addWarningFmt(
          null,
          LOC_EMPTY,
          `ignoring minimumReleaseAgeExcludes entry ${formatted(f => quote(entry).fmt2(f))}: expected a package name or exact versions, e.g. "${formatted(f => escapeControlCharsFmt_BStr(escapeControlChars2, f))}@1.2.3" or "${formatted(f => escapeControlCharsFmt_BStr(escapeControlChars2, f))}@1.2.3 || 1.2.4"`,
        );
        break;
      }
      list.push([name, version]);
    }
  }
  return list.moved();
}

function minimumReleaseAgeExcludesExcludesVersion(
  self: Pinned<Vec<[Bytes, VersionType<u64> | null]>>,
  name: Bytes,
  version: VersionType<u64>,
): boolean {
  "use inline";
  return self.all().some(([p, v]) => {
    return isSame(p, name) && v !== null && v.eql(version);
  });
}

export const enum FindVersionError {
  NotFound,
  TooRecent,
  AllVersionsTooRecent,
}

export const enum FindVersionResultKind {
  Found,
  FoundWithFilter,
  Err,
}
export type FindVersionResult =
  | { readonly kind: FindVersionResultKind.Found; readonly value: FindResult }
  | { readonly kind: FindVersionResultKind.FoundWithFilter; readonly result: FindResult; readonly newestFiltered: VersionType<u64> | null }
  | { readonly kind: FindVersionResultKind.Err; readonly value: FindVersionError };

export function findVersionResultUnwrap(self: FindVersionResult): FindResult | null {
  "use inline";
  switch (self.kind) {
    case FindVersionResultKind.Found:
      return self.value;
    case FindVersionResultKind.FoundWithFilter:
      return self.result;
    case FindVersionResultKind.Err:
      return null;
  }
}

export function findVersionResultLatestIsFiltered(self: FindVersionResult): boolean {
  "use inline";
  if (self.kind === FindVersionResultKind.FoundWithFilter) return self.newestFiltered !== null;
  if (self.kind === FindVersionResultKind.Err) {
    const err = self.value;
    return err === FindVersionError.AllVersionsTooRecent;
  }
  // .err.too_recent is only for direct version checks which doesn't prove there was a later version that could have been chosen
  return false;
}

/**
 * Returns true if the text of a range is npm's `*`, which `findAnyVersion` resolves. npm goes by
 * the text: `x` and `>=0.0.0` are ranges like any other.
 */
export function isAnyVersionRange(literal: Bytes): boolean {
  "use inline";
  return isText(literal, "*") || endsWithText(literal, "@*");
}

function beforeDot(tag: Bytes): Bytes {
  "use inline";
  return cut(tag, 0, indexOfCharUsize(tag, ch(".")) ?? tag.length);
}

const NOT_FOUND: FindVersionResult = { kind: FindVersionResultKind.Err, value: FindVersionError.NotFound };

/** npm accepts both spellings. `bundleDependencies` is the documented one. */
function bundledDependenciesField(versionObj: ObjectJSON | null): JsonValue | null {
  if (versionObj === null) return null;
  return versionObj.get(letters("bundleDependencies")) ?? versionObj.get(letters("bundledDependencies"));
}

/** `npm undeprecate` leaves `"deprecated": ""`. */
function deprecationMessage(versionObj: ObjectJSON | null): Bytes | null {
  if (versionObj === null) return null;
  const value = versionObj.get(letters("deprecated"));
  if (value === null) return null;
  if (value.kind === JsonValueKind.Boolean && value.value) return letters("true");
  const str = jsonValueAsStr(value);
  return str !== null && str.length !== 0 ? str : null;
}

/**
 * Like npm: a version with no time passes minimum-release-age (0), and a time that isn't a date
 * never does.
 */
function publishTimestampMs(time: JsonValue): number {
  switch (time.kind) {
    case JsonValueKind.Null:
      return 0;
    case JsonValueKind.Boolean:
      if (!(time.value as boolean)) return 0;
      break;
    case JsonValueKind.Number: {
      const n = time.value as number;
      if (n === 0) return 0;
      break;
    }
    case JsonValueKind.String: {
      const s = time.value as Bytes;
      if (s.length === 0) return 0;
      const timeS = time.value as Bytes;
      const float = floatOf(0x7ff0000000000000n);
      try {
        return parseDate(timeS);
      } catch (e) {
        if (!(e instanceof ThrownInvalidDate)) throw e;
        return float;
      }
    }
  }
  return floatOf(0x7ff0000000000000n);
}

class ThrownStrAndStr {
  constructor(readonly error: [string, string]) {}
}

export class ThrownWhoamiError {
  constructor(readonly error: WhoamiError) {}
}
