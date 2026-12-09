"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { i32OfFloat, usizeOf } from "../../../rust/integers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { bytesOf128 } from "../../../rust/wide.ts";
import { ch, isArm64, letters, wrapU64 } from "dough";
import { type Failure, ThrownErrorFailure, failureFmt } from "../../archive/error.ts";
import { type Input, InputKind } from "../../archive/input.ts";
import { ReadOptions, extract } from "../../archive/zip/read.ts";
import type { EArray } from "../../ast/e.ts";
import { DataKind, type Expr, dataEArray } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { trim } from "../../bun-alloc/index.ts";
import { GIT_SHA_SHORT, IS_LINUX, IS_MAC } from "../../bun-core/env.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt, hexIntLower, hexPairValue } from "../../bun-core/fmt.ts";
import { Unit, package_json_version } from "../../bun-core/global.ts";
import { Destination, errGeneric, printStartEnd, printTintedTo, printTo } from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import { contains, immutableIndexOfChar, immutableStartsWith } from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import {
  type ArgvIter,
  MAX_PATH_BYTES,
  StringPointer,
  argv,
  argvIter,
  argvLen,
  zBoxAsZstr,
  zBoxFromBytes_VecU8_2,
  zStrFromSliceWithNul,
} from "../../bun-core/util.ts";
import { MultiArrayListHeaderEntry } from "../../collections/index.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { VecU8AsAsRef } from "../../common/behind.ts";
import { dropAsyncHTTP, dropInputInput } from "../../common/members.ts";
import { ownDrop_5 } from "../../common/traits.ts";
import { Loader } from "../../dotenv/env-loader.ts";
import { Method } from "../../http-types/method.ts";
import { FetchRedirect, HeaderEntry } from "../../http-types/mime-type.ts";
import { AsyncHTTP } from "../../http/async-http.ts";
import { ThrownHttpErrorError } from "../../http/error.ts";
import { InitOpts } from "../../http/httpthread.ts";
import { type HTTPResponseMetadata, ProxySettings } from "../../http/index.ts";
import { EMPTY_DIGEST_BUF, Integrity, TAG_SHA256, tagIsSupported } from "../../install/integrity.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { __AssertStr } from "../../model/const-format/pmr.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { asBytesWithNul, selfExePath } from "../../model/core/util.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { init } from "../../model/http/http-thread.ts";
import { verify } from "../../model/install/integrity.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { parseUtf8 } from "../../parsers/json.ts";
import { basename, dirname } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { FileSystem, RealFS } from "../../resolver/index.ts";
import { cliDupe, startTime } from "./index.ts";
import {
  ErrorKind,
  ThrownRuntimeErrorError,
  errorFromHttpErrorError,
  errorName as runtimeErrorErrorName,
  viaResolverError,
} from "../error.ts";
import { ThrownSpawnErrorError, errorName as spawnErrorErrorName } from "../../spawn/error.ts";
import { Options, type Result, StatusKind, type SyncStdio, SyncStdioKind, spawn, statusIsOk } from "../../spawn/process.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { RDONLY, RemoveOnDrop, chdir, exists, fstatat_Dir, mkdirat_Dir, moveFileZ, umask as sysUmask } from "../../sys/index.ts";
import { URL } from "../../url/index.ts";
import { hash } from "../../wyhash/index.ts";

function buildArgv(parts: Lasting<Bytes[]>): Vec<Bytes> {
  "use inline";
  return mappedList<Bytes, Bytes>(parts, item => kept(item)).moved();
}

function argvContains(target: Bytes): boolean {
  const iterator = argvIter(argv());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isSame(next, target)) {
      found = true;
      break;
    }
  }
  return found;
}

class Version implements Value {
  constructor(
    public zipUrl: Bytes,
    public tag: Bytes,
    public size: u32,
    readonly digest: Inline<Pinned<Integrity>>,
  ) {}

  getName(this: Pinned<Version>): Pinned<Buf> | null {
    if (this.tag.length <= 5 || !startsWithText(this.tag, "bun-v")) {
      if (isText(this.tag, "canary")) {
        const out = pinned(new Buf());
        const time = startTime();
        const bytes = bytesOf128(time);
        const formatter = new Formatter();
        hexIntLower(hash(bytes)).fmt(formatter);
        out.addText("bun-canary-timestamp-");
        out.addText(formatter.text);
        return out;
      }
      return Buf.of(this.tag);
    }
    return Buf.of(this.tag.subarray(5));
  }

  isCurrent(this: Pinned<Version>): boolean {
    return isText(this.tag, VERSION_CURRENT_VERSION);
  }

  static parseAssetDigest(buf: Bytes): Pinned<Integrity> {
    if (buf.length !== PREFIX.length + HEX_LEN || !immutableStartsWith(buf, PREFIX)) return Integrity.default();
    const digest = pinned(new Integrity(TAG_SHA256, EMPTY_DIGEST_BUF.slice()));
    const from = PREFIX.length;
    const length = buf.length - from;
    const units = buf.subarray(from);
    const count = Math.trunc(length / 2);
    for (let i = 0; i < count; i++) {
      const pair = units.subarray(i * 2, (i + 1) * 2);
      const byte = hexPairValue(pair[0], pair[1]);
      if (byte !== null) digest.value[i] = byte;
      else return Integrity.default();
    }
    return digest.copy();
  }
}

const CONCAT_STR: string = "bun-v1.4.6";

const EXEC_CONCAT_STR_1: string = isArm64()
  ? "https://github.com/oven-sh/bun/releases/download/canary/bun-linux-aarch64.zip"
  : "https://github.com/oven-sh/bun/releases/download/canary/bun-linux-x64.zip";

const VERSION_TRIPLET: string = isArm64() ? "linux-aarch64" : "linux-x64";

const VERSION_ZIP_FILENAME: string = isArm64() ? "bun-linux-aarch64.zip" : "bun-linux-x64.zip";

const VERSION_PROFILE_ZIP_FILENAME: string = isArm64() ? "bun-linux-aarch64-profile.zip" : "bun-linux-x64-profile.zip";

const VERSION_CURRENT_VERSION: string = "bun-v1.4.6";

const PREFIX: Bytes = bytesOf("sha256:");

const HEX_LEN: usize = 64;

const UPGRADE_COMMAND_DEFAULT_GITHUB_HEADERS: Bytes = bytesOf("Acceptapplication/vnd.github.v3+json");

function upgradeCommandGetLatestVersion(
  envLoader: Pinned<Loader>,
  refresher: Pinned<Progress> | null,
  useProfile: boolean,
): Pinned<Version> | null {
  const headersBuf = pinned(Buf.of(UPGRADE_COMMAND_DEFAULT_GITHUB_HEADERS));
  const headerEntries = pinned(new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0));
  const accept = new HeaderEntry(new StringPointer(0, 6), new StringPointer(6, 30));
  headerEntries.name.push(accept.name);
  headerEntries.value.push(accept.value);
  headerEntries.len++;
  // Incase they're using a GitHub proxy in e.g. China
  let githubApiDomain = letters("api.github.com");
  const apiDomain = envLoader.map.get(letters("GITHUB_API_DOMAIN"));
  if (apiDomain !== null && apiDomain.length !== 0) githubApiDomain = apiDomain;
  // `AsyncHTTP.initSync` wants `URL<'static>` / `&'static [u8]`, so back
  // the buffers in the process-lifetime CLI arena.
  const urlBuf = alloc<Pinned<Buf>>(new Buf());
  urlBuf.addShort(0x2f2f3a7370747468n, 8);
  addAsUtf8(urlBuf, githubApiDomain);
  urlBuf.addText("/repos/Jarred-Sumner/bun-releases-for-updater/releases/latest");
  const apiUrl = pinned(URL.parse(urlBuf.bytes()));
  const accessToken = envLoader.map.get(letters("GITHUB_TOKEN")) ?? envLoader.map.get(letters("GITHUB_ACCESS_TOKEN"));
  if (accessToken !== null && accessToken.length !== 0) {
    headersBuf.length = 0;
    addAsUtf8(headersBuf, UPGRADE_COMMAND_DEFAULT_GITHUB_HEADERS);
    headersBuf.addText("AuthorizationBearer ");
    addAsUtf8(headersBuf, accessToken);
    const offset = ((accept.value.offset + accept.value.length) >>> 0) + 13;
    const length = 7 + accessToken.length;
    const row = new HeaderEntry(
      new StringPointer((accept.value.offset + accept.value.length) >>> 0, 13),
      new StringPointer(offset, length),
    );
    headerEntries.name.push(row.name);
    headerEntries.value.push(row.value);
    headerEntries.len++;
  }
  const httpProxy = envLoader.getHttpProxyFor(apiUrl);
  const metadataBody = alloc(MutableString.init(0x800));
  const headersBuf2 = cliDupe(headersBuf.bytes());
  const asyncHttp = AsyncHTTP.initSync(
    Method.GET,
    apiUrl,
    headerEntries,
    headersBuf2,
    NOTHING,
    httpProxy,
    ProxySettings.fromEnv(envLoader),
    FetchRedirect.Follow,
  );
  let asyncHttpLives = true;
  try {
    asyncHttp.client.flags.rejectUnauthorized = envLoader.getTlsRejectUnauthorized();
    asyncHttp.client.progress = refresher;
    let response: HTTPResponseMetadata;
    try {
      asyncHttpLives = false;
      response = AsyncHTTP.sendSync(asyncHttp, metadataBody);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromHttpErrorError(e.error));
    }
    matched: {
      switch (response.response.statusCode) {
        case 404:
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTP404 });
        case 403:
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPForbidden });
        case 429:
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPTooManyRequests });
      }
      if (response.response.statusCode >= 499 && response.response.statusCode <= 599) {
        throw new ThrownRuntimeErrorError({ kind: ErrorKind.GitHubIsDown });
      }
      switch (response.response.statusCode) {
        case 200:
          break matched;
      }
      throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPError });
    }
    const log = Log.init();
    const source = pinned(Source.initPathString(letters("releases.json"), metadataBody.list.bytes()));
    // `JSON.parseUtf8` needs a bump arena; this is a one-shot
    // CLI path so use the process-lifetime CLI arena.
    const expr = parseUtf8(source, log);
    if (expr instanceof ThrownParsersErrorError) {
      const err = expr.error;
      const refresher2 = refresher!;
      refresher2.end();
      refresher2.refresh();
      if (log.errors > 0) {
        log.print(errorWriter());
        exit(1);
      }
      const p = parsersErrorErrorName(err);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not parse the list of releases from GitHub: ${p}\n`,
      );
      exit(1);
    }
    if (log.errors > 0) {
      const refresher2 = refresher!;
      refresher2.end();
      refresher2.refresh();
      log.print(errorWriter());
      exit(1);
    }
    const version = pinned(new Version(/* zipUrl */ NOTHING, /* tag */ NOTHING, /* size */ 0, /* digest */ Integrity.default()));
    if (!expr.isObject()) {
      const refresher2 = refresher!;
      refresher2.end();
      refresher2.refresh();
      const p = expr.data.kind;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} unexpected response from GitHub: expected a JSON object but received ${p}\n`,
      );
      exit(1);
    }
    const tagName_ = expr.asProperty(letters("tag_name"));
    if (tagName_ !== null) {
      const tagName = tagName_.expr.asUtf8StringLiteral();
      if (tagName !== null) version.tag = kept(tagName);
    }
    if (version.tag.length === 0) {
      const refresher2 = refresher!;
      refresher2.end();
      refresher2.refresh();
      const p = metadataBody.list.bytes();
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} unexpected response from GitHub: the release has no ${c.b}tag_name${c.r}\n${asUtf8(p)}\n`,
      );
      // `version.buf` is still empty at this point;
      // print the raw payload instead.
      exit(1);
    }
    block: {
      const assets_ = expr.asProperty(letters("assets"));
      if (assets_ === null) break block;
      // `Expr` only exposes the raw `EArray` payload,
      // so unwrap it and iterate `items` directly.
      const assets = dataEArray(assets_.expr.data);
      if (assets === null) break block;
      for (const asset of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(assets)!.items)) {
        const contentType = asset.asProperty(letters("content_type"));
        if (contentType !== null) {
          const contentType_ = contentType.expr.asUtf8StringLiteral();
          if (contentType_ === null) continue;
          if (IS_MAC) {
            printTo(Destination.Stdout, `Content-type: ${asUtf8(contentType_)}\n`);
            flush();
          }
          if (!isText(contentType_, "application/zip")) continue;
        }
        const name_ = asset.asProperty(letters("name"));
        if (name_ !== null) {
          const name = name_.expr.asUtf8StringLiteral();
          if (name !== null) {
            if (IS_MAC) {
              const filename = !useProfile ? VERSION_ZIP_FILENAME : VERSION_PROFILE_ZIP_FILENAME;
              printTo(Destination.Stdout, `Comparing ${asUtf8(name)} vs ${filename}\n`);
              flush();
            }
            if (!useProfile && !isText(name, VERSION_ZIP_FILENAME)) continue;
            if (useProfile && !isText(name, VERSION_PROFILE_ZIP_FILENAME)) continue;
            const p = asset.asProperty(letters("browser_download_url"));
            let zipUrl: Bytes;
            if (p !== null) {
              const s = p.expr.asUtf8StringLiteral();
              if (s !== null) zipUrl = kept(s);
              else break block;
            } else {
              break block;
            }
            version.zipUrl = zipUrl;
            if (IS_MAC) {
              printTo(Destination.Stdout, `Found Zip ${asUtf8(version.zipUrl)}\n`);
              flush();
            }
            const digest_ = asset.asProperty(letters("digest"));
            if (digest_ !== null) {
              const digest = digest_.expr.asUtf8StringLiteral();
              if (digest !== null) version.digest.become(Version.parseAssetDigest(digest));
            }
            const size_ = asset.asProperty(letters("size"));
            if (size_ !== null) {
              const data = size_.expr.data;
              if (data.kind === DataKind.ENumber) version.size = Math.max(i32OfFloat(Math.ceil(+data.value)), 0);
            }
            return version;
          }
        }
      }
    }
    const refresher2 = refresher!;
    refresher2.end();
    refresher2.refresh();
    const name = version.getName();
    if (name !== null) {
      const p = name.bytes();
      const p2 = VERSION_TRIPLET;
      printTo(Destination.Stderr, `Bun v${asUtf8(p)} is out, but not for this platform (${p2}) yet.\n`);
    }
    exit(0);
  } finally {
    if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
  }
  unreachable();
}

const UPGRADE_COMMAND_EXE_SUBPATH: string = isArm64() ? "bun-linux-aarch64/bun" : "bun-linux-x64/bun";

const UPGRADE_COMMAND_PROFILE_EXE_SUBPATH: string = isArm64()
  ? "bun-linux-aarch64-profile/bun-profile"
  : "bun-linux-x64-profile/bun-profile";

const UPGRADE_COMMAND_MANUAL_UPGRADE_COMMAND: string = "curl -fsSL https://bun.com/install | bash";

export function upgradeCommandExec_490(ctx: ContextData): void {
  "use tool";
  const args = argv();
  if (argvLen(args) > 2) {
    const iterator = argvIter(args);
    let count = 0;
    for (let arg: Bytes | null = iterator.next(); arg !== null; arg = iterator.next()) {
      if (!(count++ >= 2)) continue;
      if (!contains(arg, letters("--"))) {
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} This command updates Bun itself, and does not take package names.\n${c.blue}note${c.r}${c.d}:${c.r} Use \`bun update`,
        );
        const iterator: Pinned<ArgvIter> = argvIter(args);
        let count = 0;
        for (let argErr: Bytes | null = iterator.next(); argErr !== null; argErr = iterator.next()) {
          if (!(count++ >= 2)) continue;
          const p = argErr;
          printTo(Destination.Stderr, ` ${asUtf8(p)}`);
        }
        printTo(Destination.Stderr, `\` instead.\n`);
        exit(1);
      }
    }
  }
  let exitCode: u32;
  try {
    exitCode = upgradeCommandExec_519(ctx);
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    const err = e.error;
    const p = runtimeErrorErrorName(err);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} bun upgrade failed: ${p}\n`);
    const p02 = UPGRADE_COMMAND_MANUAL_UPGRADE_COMMAND as string;
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Upgrade manually with: ${c.b}${p02}${c.r}\n`);
    exitCode = 1;
  }
  exit(exitCode);
}

/** Returns the exit code. */
function upgradeCommandExec_519(ctx: ContextData): u32 {
  "use tool";
  init(InitOpts.default());
  viaResolverError(() => FileSystem.init(null));
  const filesystem = FileSystem.get();
  const envLoader = pinned(Loader.init());
  envLoader.loadProcess();
  const defaultUseCanary = IS_LINUX;
  const useCanary =
    defaultUseCanary && argvContains(letters("--stable"))
      ? false
      : isText(envLoader.map.get(letters("BUN_CANARY")) ?? letters("0"), "1") || argvContains(letters("--canary")) || defaultUseCanary;
  const useProfile = argvContains(letters("--profile"));
  let version: Pinned<Version>;
  if (!useCanary) {
    const refresher = Progress.default();
    refresher.start(letters("Fetching version tags"), 0);
    const envLoaderVersion = upgradeCommandGetLatestVersion(envLoader, refresher, useProfile);
    if (envLoaderVersion === null) return 0;
    refresher.end();
    refresher.refresh();
    if (!IS_LINUX) {
      if (envLoaderVersion.getName() !== null && envLoaderVersion.isCurrent()) {
        const p = envLoaderVersion.getName()!.bytes();
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.green}Congrats!${c.r} You're already on the latest version of Bun ${c.d}(which is v${asUtf8(p)})${c.r}\n`,
        );
        exit(0);
      }
    }
    if (envLoaderVersion.getName() === null) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error:${c.r} Bun versions are currently unavailable (the latest version name didn't match the expected format)\n`,
      );
      exit(1);
    }
    if (!IS_LINUX) {
      const all = envLoaderVersion.getName()!;
      const p = package_json_version;
      const allP = all.bytes();
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.b}Bun ${c.cyan}v${asUtf8(allP)}${c.r} is out${c.r}! You're on ${c.blue}v${p}${c.r}\n`,
      );
    } else {
      const p = package_json_version;
      const envLoaderVersionP = envLoaderVersion.getName()!.bytes();
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.b}Downgrading from Bun ${c.blue}${p}-canary${c.r} to Bun ${c.cyan}v${asUtf8(envLoaderVersionP)}${c.r}${c.r}\n`,
      );
    }
    flush();
    version = envLoaderVersion;
  } else {
    version = new Version(
      /* zipUrl */ bytesOf(new __AssertStr(EXEC_CONCAT_STR_1).x),
      /* tag */ letters("canary"),
      /* size */ 0,
      /* digest */ Integrity.default(),
    );
  }
  const zipUrlBytes = version.zipUrl;
  version.zipUrl = NOTHING;
  const zipUrl = pinned(URL.parse(zipUrlBytes));
  const httpProxy = envLoader.getHttpProxyFor(zipUrl);
  // TODO: this file gets left on disk
  //
  // We should remove it, however we cannot remove an exe that is still running.
  // A prior approach was to spawn a subprocess to remove the file, but that
  // would open a terminal window, which steals user focus (even if minimized).
  const refresher = Progress.default();
  refresher.start(letters("Downloading"), version.size);
  refresher.root().unit = Unit.Bytes;
  refresher.refresh();
  // Store in the process-lifetime CLI arena.
  const zipFileBuffer = alloc<Pinned<MutableString>>(MutableString.init(Math.max(version.size, 0x400)));
  const asyncHttp = AsyncHTTP.initSync(
    Method.GET,
    zipUrl,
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
    let response: HTTPResponseMetadata;
    try {
      asyncHttpLives = false;
      response = AsyncHTTP.sendSync(asyncHttp, zipFileBuffer);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromHttpErrorError(e.error));
    }
    matched: {
      switch (response.response.statusCode) {
        case 404:
          if (useCanary) {
            const p = VERSION_ZIP_FILENAME;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error:${c.r} Canary builds are not available for this platform yet\n\n   Release: ${c.cyan}https://github.com/oven-sh/bun/releases/tag/canary${c.r}\n  Filename: ${c.b}${p}${c.r}\n`,
            );
            exit(1);
          }
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTP404 });
        case 403:
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPForbidden });
        case 429:
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPTooManyRequests });
      }
      if (response.response.statusCode >= 499 && response.response.statusCode <= 599) {
        throw new ThrownRuntimeErrorError({ kind: ErrorKind.GitHubIsDown });
      }
      switch (response.response.statusCode) {
        case 200:
          break matched;
      }
      throw new ThrownRuntimeErrorError({ kind: ErrorKind.HTTPError });
    }
    const bytes = zipFileBuffer.slice();
    refresher.end();
    refresher.refresh();
    if (bytes.length === 0) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error:${c.r} Failed to download the latest version of Bun. Received empty content\n`,
      );
      exit(1);
    }
    if (tagIsSupported(version.digest.tag) && !verify(version.digest, bytes)) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error:${c.r} The file downloaded from ${asUtf8(zipUrlBytes)} did not match the checksum reported by the GitHub API for this release.\n${c.r}note: run ${c.b}bun upgrade${c.r} again to retry the download\n`,
      );
      exit(1);
    }
    const versionName = version.getName()!;
    if (
      versionName.length === 0 ||
      isText(versionName.bytes(), ".") ||
      isText(versionName.bytes(), "..") ||
      immutableIndexOfChar(versionName.bytes(), 0) !== null ||
      immutableIndexOfChar(versionName.bytes(), ch("/")) !== null ||
      immutableIndexOfChar(versionName.bytes(), ch("\\")) !== null
    ) {
      errGeneric("Refusing to use release tag as a directory name: {}", [asUtf8(versionName.bytes())]);
      exit(1);
    }
    const tmpdirPath = pinned(GenericPath.resolveAsOs(filesystem.topLevelDir(), RealFS.tmpdirPath()));
    const result = caught(() => Dir.open(tmpdirPath.asSlice()), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      errGeneric("Failed to open temporary directory: {}", [asUtf8(err.getName())]);
      exit(1);
    }
    const d = result;
    const saveDir_ = d;
    using saveDir2: Pinned<Dir> = saveDir_;
    failureOf(() => saveDir_.deleteTree(versionName.bytes()), ThrownSysErrorError);
    const versionNameZ = zBoxFromBytes_VecU8_2(versionName);
    const result2 = failureOf(() => mkdirat_Dir(saveDir_, zBoxAsZstr(versionNameZ), 448), ThrownSysErrorError);
    if (result2 instanceof ThrownSysErrorError) {
      const err = result2.error;
      errGeneric("Failed to create temporary directory: {}", [asUtf8(err.getName())]);
      exit(1);
    }
    const result3 = caught(() => saveDir_.openAt(versionName.bytes()), ThrownSysErrorError);
    if (result3 instanceof ThrownSysErrorError) {
      const err = result3.error;
      errGeneric("Failed to open temporary directory: {}", [asUtf8(err.getName())]);
      exit(1);
    }
    const saveDirIt = result3;
    using saveDir: Pinned<Dir> = saveDirIt;
    tmpdirPath.push(versionName.bytes());
    const tmpdirZ = tmpdirPath.asSlice();
    failureOf(() => chdir(tmpdirZ), ThrownSysErrorError);
    const exe = useProfile ? bytesOf(UPGRADE_COMMAND_PROFILE_EXE_SUBPATH) : bytesOf(UPGRADE_COMMAND_EXE_SUBPATH);
    const zip: Input = { kind: InputKind.Memory, value: new VecU8AsAsRef(pinned(zipFileBuffer.list.taken())) };
    let zipLives = true;
    try {
      // The executable has to run for all who share the installation.
      const umask = sysUmask(18);
      let unzipped: u32 | ThrownErrorFailure;
      try {
        zipLives = false;
        unzipped = extract(zip, tmpdirZ, null, null, ReadOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        unzipped = e;
      }
      sysUmask(umask);
      if (unzipped instanceof ThrownErrorFailure) {
        const err = unzipped.error;
        failureOf(() => saveDirIt.deleteChildren(), ThrownSysErrorError);
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error:${c.r} Failed to unzip the download: ${formatted(f => escapeControlCharsFmt<Failure>(err, f, failureFmt))}\n`,
        );
        return 1;
      }
      const unpacked = RemoveOnDrop.new<Bytes, Pinned<Dir>>(saveDir_, versionNameZ, true);
      let unpackedLives = true;
      try {
        const verifyArgv = useCanary ? letters("--revision") : letters("--version");
        // Diagnostic output is capped at 512 bytes by slicing the captured
        // stdout below (`..min(len, 512)`).
        let result: Pinned<Result>;
        let spawned: Pinned<Result> | ThrownSysErrorError | ThrownSpawnErrorError;
        try {
          const argv = pinned(buildArgv([exe, verifyArgv]));
          const cwd = kept(tmpdirZ);
          const stdout: SyncStdio = { kind: SyncStdioKind.Buffer };
          const stderr: SyncStdio = { kind: SyncStdioKind.Ignore };
          const stdin: SyncStdio = { kind: SyncStdioKind.Ignore };
          spawned = spawn(
            new Options(stdin, stdout, stderr, /* ipc */ null, cwd, /* detached */ false, argv.moved(), /* envp */ null, /* argv0 */ null),
          );
        } catch (e) {
          if (!(e instanceof ThrownSpawnErrorError)) throw e;
          spawned = e;
        }
        // Any spawn-time failure (allocator/OOM surfaces as
        // `Error`, posix_spawn surfaces as
        // `Error`) → same diagnostic + cleanup.
        if (!(spawned instanceof ThrownSpawnErrorError) && !(spawned instanceof ThrownSysErrorError)) {
          const r = spawned as Pinned<Result>;
          result = r;
        } else {
          let errName: Bytes;
          if (!(spawned instanceof ThrownSpawnErrorError) && spawned instanceof ThrownSysErrorError) {
            const sysErr = spawned.error;
            errName = sysErr.getName();
          } else {
            if (!(spawned instanceof ThrownSpawnErrorError)) unreachable();
            const coreErr = spawned.error;
            errName = bytesOf(spawnErrorErrorName(coreErr));
          }
          // The spawn path may report a missing file as either
          // `FileNotFound` or `ENOENT`; accept both.
          if (isText(errName, "FileNotFound") || isText(errName, "ENOENT")) {
            // We already chdir'd to tmpdir, so the relative `exe` path works.
            if (exists(exe)) {
              printTintedTo(
                Destination.Stderr,
                c =>
                  `${c.r}${c.red}error${c.r}${c.d}:${c.r} 'bun upgrade' is unsupported on systems without ld\n\nYou are likely on an immutable system such as NixOS, where dynamic\nlibraries are stored in a global cache.\n`,
              );
              printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Upgrade Bun with your system's package manager\n`);
              // On systems like NixOS, the FileNotFound is actually the system-wide linker,
              // as they do not have one (most systems have it at a known path). This is how
              // ChildProcess returns FileNotFound despite the actual
              //
              // In these cases, prebuilt binaries from GitHub will never work without
              // extra patching, so we will print a message deferring them to their system
              // package manager.
              return 1;
            }
          }
          const p = errName;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Failed to verify Bun (code: ${asUtf8(p)})${c.r}\n`,
          );
          return 1;
        }
        if (!statusIsOk(result.status)) {
          const status = result.status;
          const exitCode: u32 =
            status.kind === StatusKind.Exited ? status.value.code : status.kind === StatusKind.Signaled ? 128 + status.value : 1;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to verify Bun${c.r} (exit code: ${exitCode})\n`,
          );
          return 1;
        }
        // It should run successfully
        // but we don't care about the version number if we're doing a canary build
        if (useCanary) {
          const versionString = result.stdout.bytes();
          const i = immutableIndexOfChar(versionString, ch("+"));
          if (i !== null) version.tag = kept(versionString.subarray(i + 1));
        } else {
          let versionString = result.stdout.bytes();
          const i = immutableIndexOfChar(versionString, ch(" "));
          if (i !== null) versionString = versionString.subarray(0, i);
          const trimmed = trim(versionString, letters(" \n\r\t"));
          if (!isSame(trimmed, versionName.bytes())) {
            const p = versionString.subarray(0, Math.min(versionString.length, 0x200));
            const p02 = p as Bytes;
            const versionNameP = versionName.bytes();
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.r}${c.red}error${c.r}: The downloaded version of Bun (${c.red}${asUtf8(p02)}${c.r}) doesn't match the expected version (${c.b}${asUtf8(versionNameP)}${c.r})${c.r}. Cancelled upgrade\n`,
            );
            return 1;
          }
        }
        // Keep the `&ZStr` form for Windows `sys::rename` (needs
        // a NUL-terminated path); `destination_executable` (bytes view) is
        // used everywhere else.
        let destinationExecutableZ: Bytes;
        try {
          destinationExecutableZ = selfExePath();
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.UpgradeFailedMissingExecutable });
        }
        if (destinationExecutableZ.length >= MAX_PATH_BYTES) throw new ThrownRuntimeErrorError({ kind: ErrorKind.PathTooLong });
        // NUL is no separator, so the base name of the path with its NUL keeps the NUL.
        const targetFilename = zStrFromSliceWithNul(basename(asBytesWithNul(destinationExecutableZ)));
        const targetDirname = dirname(destinationExecutableZ);
        if (targetDirname === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.UpgradeFailedBecauseOfMissingExecutableDir });
        const result2 = caught(() => Dir.open(targetDirname), ThrownSysErrorError);
        if (result2 instanceof ThrownSysErrorError) {
          const err = result2.error;
          const all = err.getName();
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error:${c.r} Failed to open Bun's install directory ${asUtf8(targetDirname)}: ${asUtf8(all)}\n`,
          );
          return 1;
        }
        const d = result2;
        using targetDir: Pinned<Dir> = d;
        const self = pinned(GenericPath.fromU8(exe));
        const exeZ = self.asSlice();
        if (useCanary) {
          // Check if the versions are the same
          const result = caught(() => fstatat_Dir(d, targetFilename), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            const all = err.getName();
            const p = destinationExecutableZ;
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error:${c.r} could not stat the installed bun ${asUtf8(p)}: ${asUtf8(all)}\n`,
            );
            return 1;
          }
          const targetStat = result;
          const result2 = caught(() => fstatat_Dir(saveDirIt, exeZ), ThrownSysErrorError);
          if (result2 instanceof ThrownSysErrorError) {
            const err = result2.error;
            const all = err.getName();
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error:${c.r} could not stat the downloaded bun ${asUtf8(exe)}: ${asUtf8(all)}\n`,
            );
            return 1;
          }
          const destStat = result2;
          if (targetStat.stSize === destStat.stSize && targetStat.stSize > 0n) {
            const inputBuf = pinned(Buf.filled(usizeOf(wrapU64(targetStat.stSize)), 0));
            let n: usize | ThrownSysErrorError;
            try {
              const openFile = d.openFile(targetFilename, RDONLY, 0);
              const f = (f2: Pinned<File>): usize => {
                try {
                  return f2.readAll(inputBuf.bytes());
                } finally {
                  f2.drop();
                }
              };
              n = f(openFile);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              n = e;
            }
            if (n instanceof ThrownSysErrorError) {
              const err = n.error;
              const all = err.getName();
              const p = destinationExecutableZ;
              printTintedTo(
                Destination.Stderr,
                c => `${c.r}${c.red}error:${c.r} Failed to read the installed bun ${asUtf8(p)}: ${asUtf8(all)}\n`,
              );
              return 1;
            }
            const targetHash = hash(inputBuf.room.subarray(0, n));
            let result2: usize | ThrownSysErrorError;
            try {
              const openFile = saveDirIt.openFile(exe, RDONLY, 0);
              const f = (f2: Pinned<File>): usize => {
                try {
                  return f2.readAll(inputBuf.bytes());
                } finally {
                  f2.drop();
                }
              };
              result2 = f(openFile);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result2 = e;
            }
            if (result2 instanceof ThrownSysErrorError) {
              const err = result2.error;
              const all = err.getName();
              printTintedTo(
                Destination.Stderr,
                c => `${c.r}${c.red}error:${c.r} Failed to read the downloaded bun ${asUtf8(exe)}: ${asUtf8(all)}\n`,
              );
              return 1;
            }
            const n2 = result2 as usize;
            const sourceHash = hash(inputBuf.room.subarray(0, n2));
            if (targetHash === sourceHash) {
              printTintedTo(
                Destination.Stderr,
                c =>
                  `${c.r}${c.green}Congrats!${c.r} You're already on the latest ${c.b}canary${c.r}${c.green} build of Bun\n\nTo downgrade to the latest stable release, run ${c.b}${c.cyan}bun upgrade --stable${c.r}\n`,
              );
              return 0;
            }
          }
        }
        if (envLoader.map.get(letters("BUN_DRY_RUN")) === null) {
          // On Windows, we cannot replace the running executable directly.
          // we rename the old executable to a temporary name, and then move the new executable to the old name.
          // This is because Windows locks the executable while it's running.
          // Owned NUL-terminated string.
          const result = failureOf(() => moveFileZ(saveDirIt.fd, exeZ, d.fd, targetFilename), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            // Attempt to restore the old executable. If this fails, the user will be left without a working copy of bun.
            errGeneric("Failed to move the new version of Bun to {}: {}", [asUtf8(destinationExecutableZ), asUtf8(err.getName())]);
            const p = UPGRADE_COMMAND_MANUAL_UPGRADE_COMMAND as string;
            printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Reinstall Bun manually with: ${c.b}${p}${c.r}\n`);
            return 1;
          }
        }
        // It can hold the old executable now, which a running `bun --watch` restarts from.
        unpackedLives = false;
        unpacked.keep<Bytes>(ownDrop_5);
        // Ensure completions are up to date.
        envLoader.map.put(letters("IS_BUN_AUTO_UPDATE"), letters("true"));
        const envp = envLoader.map.toEnvp();
        // Output is buffered and silently dropped along with any spawn error.
        let result3: Pinned<Result> | ThrownSysErrorError | ThrownSpawnErrorError;
        try {
          const argv = pinned(buildArgv([targetFilename, letters("completions")]));
          const envp2 = envp.asList();
          const cwd = kept(targetDirname);
          const stdout: SyncStdio = { kind: SyncStdioKind.Buffer };
          const stderr: SyncStdio = { kind: SyncStdioKind.Buffer };
          const stdin: SyncStdio = { kind: SyncStdioKind.Ignore };
          result3 = spawn(
            new Options(stdin, stdout, stderr, /* ipc */ null, cwd, /* detached */ false, argv.moved(), envp2, /* argv0 */ null),
          );
        } catch (e) {
          if (!(e instanceof ThrownSpawnErrorError)) throw e;
          result3 = e;
        }
        printStartEnd(ctx.startTime, nanoTimestamp());
        if (useCanary) {
          const p = GIT_SHA_SHORT as string;
          const versionP = version.tag;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r} Upgraded.\n\n${c.b}${c.green}Welcome to Bun's latest canary build!${c.r}\n\nReport any bugs:\n\n    https://github.com/oven-sh/bun/issues\n\nChangelog:\n\n    https://github.com/oven-sh/bun/compare/${p}...${asUtf8(versionP)}\n`,
          );
        } else {
          const bunV = new __AssertStr(CONCAT_STR).x;
          const p = versionName.bytes();
          const versionNameP = versionName.bytes();
          const versionP = version.tag;
          const p2 = version.tag;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r} Upgraded.\n\n${c.b}${c.green}Welcome to Bun v${asUtf8(p)}!${c.r}\n\nWhat's new in Bun v${asUtf8(versionNameP)}:\n\n    ${c.cyan}https://bun.com/blog/release-notes/${asUtf8(versionP)}${c.r}\n\nReport any bugs:\n\n    https://github.com/oven-sh/bun/issues\n\nCommit log:\n\n    https://github.com/oven-sh/bun/compare/${bunV}...${asUtf8(p2)}\n`,
          );
        }
        flush();
      } finally {
        if (unpackedLives) unpacked.drop_5();
      }
    } finally {
      if (zipLives) dropInputInput(zip);
    }
  } finally {
    if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
  }
  return 0;
}
