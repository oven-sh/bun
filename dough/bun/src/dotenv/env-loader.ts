"use on demand";
import { Buf, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { popcount32 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed, bitsIn } from "../../rust/pointers.ts";
import { takeLock } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Ordered, Relaxed, catchUp, ch, letters, u64 } from "dough";
import { trim } from "../bun-alloc/index.ts";
import { CStringList, cStrRefToCstr } from "../bun-core/c-str-list.ts";
import { describedFmt_U8s } from "../bun-core/comptime-string-map.ts";
import { dotenvInc } from "../bun-core/global.ts";
import { Destination, printElapsed, printTintedTo, printTo } from "../bun-core/output.ts";
import { immutableIndexOfChar, indexOfAny, indexOfCharUsize, rsplit, withoutUtf8Bom } from "../bun-core/string/immutable.ts";
import { type Fd, fdCwd } from "../bun-core/util.ts";
import { type GetOrPutResult, StringArrayHashMap, StringSet } from "../collections/array-hash-map.ts";
import { ThrownDotenvErrorError, errorFrom } from "./error.ts";
import { matches } from "./no-proxy.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { environ as modelSysEnviron } from "../model/sys.ts";
import { isExecutableFilePath } from "../model/sys/posix-impl.ts";
import type { FileSystem } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { NONBLOCK, O_CLOEXEC, RDONLY, isRegularFile } from "../sys/index.ts";
import { URL } from "../url/index.ts";
import { which } from "../which/index.ts";

const KEYS: [Bytes, Bytes] = [letters("NODE_CHANNEL_FD"), letters("NODE_CHANNEL_SERIALIZATION_MODE")];

const IS_IPC_CHANNEL_KEY_TABLE: Lasting<Bytes[]> = [KEYS[0], KEYS[1]];

const REPOSITORY_VARS_TABLE: Lasting<Bytes[]> = [
  letters("GIT_DIR"),
  letters("GIT_WORK_TREE"),
  letters("GIT_IMPLICIT_WORK_TREE"),
  letters("GIT_INDEX_FILE"),
  letters("GIT_NAMESPACE"),
  letters("GIT_OBJECT_DIRECTORY"),
  letters("GIT_ALTERNATE_OBJECT_DIRECTORIES"),
  letters("GIT_COMMON_DIR"),
  letters("GIT_PREFIX"),
  letters("GIT_GRAFT_FILE"),
  letters("GIT_SHALLOW_FILE"),
  letters("GIT_NO_REPLACE_OBJECTS"),
  letters("GIT_REPLACE_REF_BASE"),
];

export const enum DotEnvFileSuffix {
  Development,
  Production,
  Test,
}

/** Declaration order is the order `printLoaded` lists the files in. */
const enum DefaultEnvFile {
  DevelopmentLocal,
  ProductionLocal,
  TestLocal,
  Local,
  Development,
  Production,
  Test,
  Env,
}

function defaultEnvFileName(self: DefaultEnvFile): Bytes {
  switch (self) {
    case DefaultEnvFile.DevelopmentLocal:
      return letters(".env.development.local");
    case DefaultEnvFile.ProductionLocal:
      return letters(".env.production.local");
    case DefaultEnvFile.TestLocal:
      return letters(".env.test.local");
    case DefaultEnvFile.Local:
      return letters(".env.local");
    case DefaultEnvFile.Development:
      return letters(".env.development");
    case DefaultEnvFile.Production:
      return letters(".env.production");
    case DefaultEnvFile.Test:
      return letters(".env.test");
    default:
      return letters(".env");
  }
}

/**
 * Directory-listing basenames copied out under the resolver's
 * `entriesMutex`, probed between the `.env` file reads in `Loader.load`.
 */
export class DirEntryKeys implements Value {
  constructor(readonly value: Pinned<Vec<Bytes>>) {}

  hasComptimeQuery(queryLower: Bytes): boolean {
    "use inline";
    return this.value.all().some(x => isSame(x, queryLower));
  }
}

/**
 * Canonical definition; re-exported as
 * `DotEnvBehavior` for higher tiers.
 */
export const enum DotEnvBehavior {
  _none,
  disable,
  prefix,
  load_all,
  load_all_without_inlining,
}

export const DOT_ENV_BEHAVIOR_Disable: DotEnvBehavior = DotEnvBehavior.disable;

export const DOT_ENV_BEHAVIOR_Prefix: DotEnvBehavior = DotEnvBehavior.prefix;

export const DOT_ENV_BEHAVIOR_LoadAll: DotEnvBehavior = DotEnvBehavior.load_all;

export const DOT_ENV_BEHAVIOR_LoadAllWithoutInlining: DotEnvBehavior = DotEnvBehavior.load_all_without_inlining;

/**
 * String-branch classifier shared by bunfig (serve.env) and
 * JSBundler (Bun.build env). Only the *string* arm is common to
 * both specs — the surrounding null/bool/number dispatch and the error
 * reporting intentionally diverge per call site, so they stay inline there.
 *
 * Returns `Ok((behavior, prefix))` where `prefix` is `Some(&s[..idx])` only for
 * `DotEnvBehavior.prefix`; `Err(())` means the string is none of
 * `"inline"` / `"disable"` / contains-`*`, and the caller emits its own
 * site-specific diagnostic.
 */
export function dotEnvBehaviorParseStr(s: Bytes): [DotEnvBehavior, Bytes | null] | null {
  if (isText(s, "inline")) return [DotEnvBehavior.load_all, null];
  if (isText(s, "disable")) return [DotEnvBehavior.disable, null];
  const asterisk = indexOfCharUsize(s, ch("*"));
  if (asterisk !== null) {
    if (asterisk > 0) return [DotEnvBehavior.prefix, cut(s, 0, asterisk)];
    return [DotEnvBehavior.load_all, null];
  }
  return null;
}

export class Loader implements Value {
  constructor(
    readonly map: Inline<Pinned<EnvLoaderMap>>,
    public defaultFilesLoaded: u8,
    /** only populated with files specified explicitly (e.g. --env-file arg) */
    readonly customFilesLoaded: Inline<Pinned<StringSet>>,
    /** Hides the `[Nms] ".env"` line and the `error loading .env file` lines. */
    public quiet: boolean,
    /** Hides the `[Nms] ".env"` line only. */
    public quietLoadedFiles: boolean,
    public didLoadProcess: boolean,
    public rejectUnauthorized: boolean | null,
  ) {}

  moved(): Loader {
    return new Loader(
      this.map.moved(),
      this.defaultFilesLoaded,
      this.customFilesLoaded.moved(),
      this.quiet,
      this.quietLoadedFiles,
      this.didLoadProcess,
      this.rejectUnauthorized,
    );
  }

  /**
   * Shared "empty-ish" predicate for proxy env vars: an unset/empty value,
   * or a literal empty-quote pair left over from shell `export FOO=""` /
   * `export FOO=''`.
   */
  static isEmptyish(v: Bytes): boolean {
    "use inline";
    return v.length === 0 || isText(v, '""') || isText(v, "''");
  }

  /**
   * Lookup `lower` first; if present-but-empty, fall through to `upper`.
   * CI environments often set `http_proxy=""` as a default; a runtime
   * `process.env.HTTP_PROXY = "..."` must still be observed.
   */
  getLowerThenUpper(this: Pinned<Loader>, lower: Bytes, upper: Bytes): Bytes | null {
    "use inline";
    const p = this.get(lower);
    if (p !== null) {
      if (p.length !== 0) return p;
    }
    return this.get(upper);
  }

  has(this: Pinned<Loader>, input: Bytes): boolean {
    "use inline";
    const value = this.get(input);
    if (value === null) return false;
    // NOTE: intentionally stricter than `isEmptyish` — also rejects
    // "0"/"false"; do not collapse the extra terms.
    return !Loader.isEmptyish(value) && !isText(value, "0") && !isText(value, "false");
  }

  /**
   * `BUN_ENV` with fallback to `NODE_ENV` — Bun's env precedence for
   * production/test detection.
   */
  getNodeEnv(this: Pinned<Loader>): Bytes | null {
    "use inline";
    return this.get(letters("BUN_ENV")) ?? this.get(letters("NODE_ENV"));
  }

  isProduction(this: Pinned<Loader>): boolean {
    "use inline";
    const nodeEnv = this.getNodeEnv();
    return nodeEnv !== null && isText(nodeEnv, "production");
  }

  isTest(this: Pinned<Loader>): boolean {
    "use inline";
    const nodeEnv = this.getNodeEnv();
    return nodeEnv !== null && isText(nodeEnv, "test");
  }

  getNodePath(this: Pinned<Loader>, fs: FileSystem): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
    // Check NODE or npm_node_execpath env var, but only use it if the file actually exists.
    const node = this.get(letters("NODE")) ?? this.get(letters("npm_node_execpath"));
    if (node !== null && node.length !== 0) {
      const node2 = pinned(GenericPath.fromU8(node));
      if (isExecutableFilePath(node2.asSlice())) return node2;
    }
    const path = this.get(letters("PATH"));
    if (path === null) return null;
    return which(path, fs.getTopLevelDir(), letters("node"));
  }

  isCi(this: Pinned<Loader>): boolean {
    const letters2 = this.get(letters("CI"));
    return (
      (letters2 ??
        this.get(letters("TDDIUM")) ??
        this.get(letters("GITHUB_ACTIONS")) ??
        this.get(letters("JENKINS_URL")) ??
        this.get(letters("bamboo.buildKey"))) !== null
    );
  }

  /**
   * Checks whether `NODE_TLS_REJECT_UNAUTHORIZED` is set to `0` (matching
   * Node's `=== '0'` check exactly).
   *
   * **Prefer VirtualMachine.getTLSRejectUnauthorized()** for JavaScript, as individual workers could have different settings.
   */
  getTlsRejectUnauthorized(this: Pinned<Loader>): boolean {
    "use inline";
    const rejectUnauthorized = this.rejectUnauthorized;
    if (rejectUnauthorized !== null) return rejectUnauthorized;
    // default: true
    const letters2 = this.get(letters("NODE_TLS_REJECT_UNAUTHORIZED"));
    const result = !(letters2 !== null && isText(letters2, "0"));
    this.rejectUnauthorized = result;
    return result;
  }

  getHttpProxyFor(this: Pinned<Loader>, url: Pinned<URL>): Pinned<URL> | null {
    // `http://DOMAIN\user:pass@proxy:8080` is a domain login, as curl reads it.
    const proxyEnvForScheme = this.proxyEnvForScheme(url.isHttp());
    if (proxyEnvForScheme === null) return null;
    const proxy = pinned(URL.parseSingleReader(proxyEnvForScheme));
    if (this.isNoProxy(url.hostname, url.getPortAuto())) return null;
    return proxy;
  }

  hasHttpProxy(this: Pinned<Loader>): boolean {
    return (
      this.has(letters("http_proxy")) ||
      this.has(letters("HTTP_PROXY")) ||
      this.has(letters("https_proxy")) ||
      this.has(letters("HTTPS_PROXY")) ||
      this.allProxy() !== null
    );
  }

  /**
   * `httpProxy` / `HTTP_PROXY` (or the `https` pair), falling back to
   * `allProxy` / `ALL_PROXY`.
   */
  proxyEnvForScheme(this: Pinned<Loader>, isHttp: boolean): Bytes | null {
    "use inline";
    return this.schemeProxy(isHttp) ?? this.allProxy();
  }

  /** `[proxy_env_for_scheme(true), proxy_env_for_scheme(false)]`. */
  proxyEnvForBothSchemes(this: Pinned<Loader>): [Bytes | null, Bytes | null] {
    const http = this.schemeProxy(true);
    const https = this.schemeProxy(false);
    if (http !== null && https !== null) return [http, https];
    const all = this.allProxy();
    return [http ?? all, https ?? all];
  }

  schemeProxy(this: Pinned<Loader>, isHttp: boolean): Bytes | null {
    const specific = isHttp
      ? this.getLowerThenUpper(letters("http_proxy"), letters("HTTP_PROXY"))
      : this.getLowerThenUpper(letters("https_proxy"), letters("HTTPS_PROXY"));
    return specific !== null && !Loader.isEmptyish(specific) ? specific : null;
  }

  /**
   * The proxy for every target scheme. It commonly names a SOCKS proxy,
   * which the HTTP client cannot speak, so a value with some other scheme
   * than `http:` / `https:` is left alone. A value with no scheme is an
   * HTTP proxy, as for curl and for `HTTP_PROXY`: going direct instead would
   * silently bypass the proxy, where a wrong guess fails loudly.
   */
  allProxy(this: Pinned<Loader>): Bytes | null {
    const value = this.getLowerThenUpper(letters("all_proxy"), letters("ALL_PROXY"));
    if (!(value !== null && !Loader.isEmptyish(value))) return null;
    const url = pinned(URL.parseSingleReader(value));
    return url.protocol.length === 0 || url.hasHttpLikeProtocol() ? value : null;
  }

  /**
   * `noProxy`, else `NO_PROXY`: one list, the lowercase name first, as curl,
   * node and undici read it.
   */
  noProxyList(this: Pinned<Loader>): Bytes {
    const letters2 = this.get(letters("no_proxy"));
    let bytes: Bytes | null;
    if (letters2 !== null && !Loader.isEmptyish(letters2)) {
      bytes = letters2;
    } else {
      const letters2 = this.get(letters("NO_PROXY"));
      bytes = letters2 !== null && !Loader.isEmptyish(letters2) ? letters2 : null;
    }
    return bytes ?? NOTHING;
  }

  /**
   * Returns true if `hostname` on `port` should bypass the proxy according
   * to the no_proxy / NO_PROXY environment variable.
   */
  isNoProxy(this: Pinned<Loader>, hostname: Bytes, port: u16): boolean {
    return matches(this.noProxyList(), hostname, port);
  }

  loadCcachePath(this: Pinned<Loader>, fs: FileSystem): void {
    "use inline";
    if (DID_LOAD_CCACHE_PATH[0]) return;
    DID_LOAD_CCACHE_PATH[0] = true;
    this.loadCcachePathImpl(fs);
  }

  loadCcachePathImpl(this: Pinned<Loader>, fs: FileSystem): void {
    // if they have ccache installed, put it in env variable `CMAKE_CXX_COMPILER_LAUNCHER` so
    // cmake can use it to hopefully speed things up
    const path = this.get(letters("PATH"));
    if (path === null) return;
    const genericPath = which(path, fs.getTopLevelDir(), letters("ccache"));
    const bytes = genericPath !== null ? kept(genericPath.asSlice()) : null;
    const ccachePath = bytes ?? NOTHING;
    if (ccachePath.length !== 0) {
      const cxxGop = pinned(this.map.getOrPutWithoutValue(letters("CMAKE_CXX_COMPILER_LAUNCHER")));
      if (!cxxGop.foundExisting) {
        aim<Bytes>(cxxGop.keyPtr, kept(aimed<Bytes>(cxxGop.keyPtr)));
        cxxGop.valuePtr.become(new HashTableValue(kept(ccachePath)));
      }
      const cGop = pinned(this.map.getOrPutWithoutValue(letters("CMAKE_C_COMPILER_LAUNCHER")));
      if (!cGop.foundExisting) {
        aim<Bytes>(cGop.keyPtr, kept(aimed<Bytes>(cGop.keyPtr)));
        cGop.valuePtr.become(new HashTableValue(ccachePath));
      }
    }
  }

  /**
   * Populates `NODE` /
   * `npm_node_execpath` with the resolved node binary path. Returns `false`
   * only when no node could be discovered and no override was supplied.
   */
  loadNodeJsConfig(this: Pinned<Loader>, fs: FileSystem, overrideNode: Bytes): boolean | ThrownDotenvErrorError {
    let nodePathToUse: Bytes;
    if (overrideNode.length !== 0) {
      nodePathToUse = kept(overrideNode);
    } else {
      takeLock();
      const bytes = NODE_PATH_TO_USE_SET_ONCE.value;
      const cached = bytes !== null && bytes.length !== 0 ? kept(bytes) : null;
      if (cached !== null) {
        nodePathToUse = cached;
      } else {
        const node = this.getNodePath(fs);
        if (node === null) return false;
        nodePathToUse = kept(node.asSlice());
      }
    }
    // Cache to `NODE_PATH_TO_USE_SET_ONCE` first, then `map.put` (which
    // dupes the bytes).
    const next = kept(nodePathToUse);
    takeLock();
    NODE_PATH_TO_USE_SET_ONCE.value = next;
    this.map.put(letters("NODE"), nodePathToUse);
    this.map.put(letters("npm_node_execpath"), nodePathToUse);
    return true;
  }

  getAsBool(this: Pinned<Loader>, key: Bytes): boolean | null {
    const value = this.get(key);
    if (value === null) return null;
    if (isText(value, "")) return false;
    if (isText(value, "0")) return false;
    if (isText(value, "NO")) return false;
    if (isText(value, "OFF")) return false;
    if (isText(value, "false")) return false;
    return true;
  }

  /** Returns whether the `BUN_CONFIG_NO_CLEAR_TERMINAL_ON_RELOAD` env var is set to something truthy */
  hasSetNoClearTerminalOnReload(this: Pinned<Loader>, defaultValue: boolean): boolean {
    "use inline";
    const isSet = HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] !== null;
    catchUp();
    const x = isSet ? HAS_NO_CLEAR_SCREEN_CLI_FLAG[0]! : this.getAsBool(letters("BUN_CONFIG_NO_CLEAR_TERMINAL_ON_RELOAD"));
    return x ?? defaultValue;
  }

  get(this: Pinned<Loader>, key: Bytes): Bytes | null {
    let key2 = key;
    if (key2.length !== 0 && key2[0] === ch("$")) key2 = cut(key, 1);
    if (key2.length === 0) return null;
    return this.map.get(key2);
  }

  getAuto(this: Pinned<Loader>, key: Bytes): Bytes {
    "use inline";
    // If it's "" or "$", it's not a variable
    if (key.length < 2 || key[0] !== ch("$")) return key;
    return this.get(cut(key, 1)) ?? key;
  }

  static init(): Loader {
    return Loader.initWithMap(EnvLoaderMap.init());
  }

  static initWithMap(map: Pinned<EnvLoaderMap>): Loader {
    "use inline";
    return new Loader(
      map.moved(),
      /* defaultFilesLoaded */ 0,
      /* customFilesLoaded */ StringSet.new(),
      /* quiet */ false,
      /* quietLoadedFiles */ false,
      /* didLoadProcess */ false,
      /* rejectUnauthorized */ null,
    );
  }

  /**
   * Clones the loader for a macro VM. The clone remembers which files `self` loaded, so it only
   * reads the ones `self` skipped.
   */
  cloneLoaded(this: Pinned<Loader>): Loader {
    "use inline";
    return new Loader(
      this.map.cloneWithAllocator(),
      this.defaultFilesLoaded,
      this.customFilesLoaded.clone(),
      this.quiet,
      this.quietLoadedFiles,
      this.didLoadProcess,
      /* rejectUnauthorized */ null,
    );
  }

  loadProcess(this: Pinned<Loader>): void {
    if (this.didLoadProcess) return;
    const environ = modelSysEnviron();
    this.map.map.inner.ensureTotalCapacity(environ.length);
    for (const entry of environ) {
      const env = cStrRefToCstr(entry);
      const i = immutableIndexOfChar(env, ch("="));
      if (i !== null) {
        const key = cut(env, 0, i);
        const value = cut(env, i + 1);
        if (key.length !== 0) {
          // Child processes don't inherit the IPC fd. `bun run` passes the fd on and
          // adds these variables back.
          if (isIpcChannelKey(key)) continue;
          this.map.put(key, value);
        }
      } else if (env.length !== 0) {
        this.map.put(env, NOTHING);
      }
    }
    this.didLoadProcess = true;
  }

  load(
    this: Pinned<Loader>,
    dir: DirEntryKeys,
    envFiles: Lasting<Bytes[]>,
    suffix: DotEnvFileSuffix,
    skipDefaultEnv: boolean,
  ): true | ThrownDotenvErrorError {
    // `suffix` is a runtime arg (avoids unstable adt_const_params; cold path).
    const start = nanoTimestamp();
    const loadedBefore = this.loadedCount();
    // Create a reusable buffer for parsing multiple files.
    const valueBuffer = pinned(new Buf());
    if (envFiles.length !== 0) {
      const result = this.loadExplicitFiles(envFiles, valueBuffer);
      if (result instanceof ThrownDotenvErrorError) return result;
    } else if (!skipDefaultEnv) {
      // Do not automatically load .env files in `bun run <script>`
      // Instead, it is the responsibility of the script's instance of `bun` to load .env,
      // so that if the script runner is NODE_ENV=development, but the script is
      // "NODE_ENV=production bun ...", there should be no development env loaded.
      //
      // See https://github.com/oven-sh/bun/issues/9635#issuecomment-2021350123
      // for more details on how this edge case works.
      const result = this.loadDefaultFiles(suffix, dir, valueBuffer);
      if (result instanceof ThrownDotenvErrorError) return result;
    }
    if (!this.quiet && !this.quietLoadedFiles && this.loadedCount() > loadedBefore) this.printLoaded(start);
    return true;
  }

  loadedCount(this: Pinned<Loader>): usize {
    "use inline";
    return popcount32(this.defaultFilesLoaded) + this.customFilesLoaded.count();
  }

  loadExplicitFiles(this: Pinned<Loader>, envFiles: Lasting<Bytes[]>, valueBuffer: Pinned<Buf>): true | ThrownDotenvErrorError {
    // iterate backwards, so the latest entry in the latest arg instance assumes the highest priority
    let i: usize = envFiles.length;
    while (i > 0) {
      const argValue = trim(envFiles[i - 1], letters(" "));
      if (argValue.length !== 0) {
        // ignore blank args
        const iterator = rsplit(argValue, letters(","));
        for (let filePath = iterator.next(); filePath !== null; filePath = iterator.next()) {
          if (filePath.length !== 0) {
            const result = this.loadEnvFileDynamic(filePath, valueBuffer);
            if (result instanceof ThrownDotenvErrorError) return result;
            dotenvInc();
          }
        }
      }
      i--;
    }
    return true;
  }

  loadDefaultFiles(
    this: Pinned<Loader>,
    suffix: DotEnvFileSuffix,
    dir: DirEntryKeys,
    valueBuffer: Pinned<Buf>,
  ): true | ThrownDotenvErrorError {
    const dirHandle = fdCwd();
    switch (suffix) {
      case DotEnvFileSuffix.Development: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.DevelopmentLocal, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
      case DotEnvFileSuffix.Production: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.ProductionLocal, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
      default: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.TestLocal, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
    }
    if (suffix !== DotEnvFileSuffix.Test) {
      const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.Local, valueBuffer);
      if (result instanceof ThrownDotenvErrorError) return result;
    }
    switch (suffix) {
      case DotEnvFileSuffix.Development: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.Development, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
      case DotEnvFileSuffix.Production: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.Production, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
      default: {
        const result = this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.Test, valueBuffer);
        if (result instanceof ThrownDotenvErrorError) return result;
        break;
      }
    }
    return this.tryLoadDefault(dir, dirHandle, DefaultEnvFile.Env, valueBuffer);
  }

  tryLoadDefault(
    this: Pinned<Loader>,
    dir: DirEntryKeys,
    dirHandle: Fd,
    envFile: DefaultEnvFile,
    valueBuffer: Pinned<Buf>,
  ): true | ThrownDotenvErrorError {
    "use inline";
    if (dir.hasComptimeQuery(defaultEnvFileName(envFile))) {
      const result = this.loadEnvFile(dirHandle, envFile, valueBuffer);
      if (result instanceof ThrownDotenvErrorError) return result;
      dotenvInc();
    }
    return true;
  }

  printLoaded(this: Pinned<Loader>, start: Wide): void {
    const count = this.loadedCount();
    if (count === 0) return;
    const elapsed: number = nanoTimestamp().sub(start).signedNumber() / 1000000;
    let loadedI: usize = 0;
    printElapsed(elapsed);
    printTintedTo(Destination.Stderr, c => ` ${c.d}`);
    for (const envFile of bitsIn(u64(this.defaultFilesLoaded)).map(x => x as DefaultEnvFile)) {
      loadedI++;
      if (count === 1 || (loadedI >= count && count > 1)) {
        const p0 = defaultEnvFileName(envFile);
        printTo(Destination.Stderr, `"${asUtf8(p0)}"`);
      } else {
        const p0 = defaultEnvFileName(envFile);
        printTo(Destination.Stderr, `"${asUtf8(p0)}", `);
      }
    }
    for (const k of this.customFilesLoaded.keys()) {
      loadedI++;
      if (count === 1 || (loadedI >= count && count > 1)) {
        printTo(Destination.Stderr, `"${asUtf8(k)}"`);
      } else {
        printTo(Destination.Stderr, `"${asUtf8(k)}", `);
      }
    }
    printTintedTo(Destination.Stderr, c => `${c.r}\n`);
    flush();
  }

  loadEnvFile(this: Pinned<Loader>, dir: Fd, envFile: DefaultEnvFile, valueBuffer: Pinned<Buf>): true | ThrownDotenvErrorError {
    if ((this.defaultFilesLoaded & (1 << envFile)) !== 0) return true;
    const base = defaultEnvFileName(envFile);
    // `bun_sys` is errno-based; the match arms below group the recoverable
    // errnos. Any errno not listed propagates.
    const result = caught((): Pinned<File> => File.openat(dir, base, DEFAULT_ENV_FILE_OPEN_FLAGS, 0), ThrownSysErrorError);
    let file: Pinned<File>;
    if (!(result instanceof ThrownSysErrorError)) {
      file = result;
    } else {
      const err = result.error;
      // A unix socket: ENXIO on Linux, EOPNOTSUPP on macOS and FreeBSD.
      // prevent retrying
      switch (err.getErrno()) {
        case SystemErrno.EISDIR:
        case SystemErrno.ENOENT:
        case SystemErrno.ENXIO:
        case SystemErrno.ENOTSUP:
          this.defaultFilesLoaded = (this.defaultFilesLoaded | (1 << envFile)) & 255;
          return true;
        case SystemErrno.EBUSY:
        case SystemErrno.EACCES:
          // prevent retrying
          if (!this.quiet) {
            const p = err.getName();
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not load ${asUtf8(base)}: ${formatted(f => describedFmt_U8s(p, f))}\n`,
            );
          }
          this.defaultFilesLoaded = (this.defaultFilesLoaded | (1 << envFile)) & 255;
          return true;
        default:
          return new ThrownDotenvErrorError(errorFrom(err));
      }
    }
    using file2: Pinned<File> = file;
    const envFileContents = readEnvFileContents(file, EnvFileSource.Default);
    if (envFileContents instanceof ThrownDotenvErrorError) return envFileContents;
    switch (envFileContents.kind) {
      case ReadEnvFileKind.Empty:
        break;
      case ReadEnvFileKind.ReadErr: {
        const err = envFileContents.value;
        if (!this.quiet) {
          const p = err.getName();
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not load ${asUtf8(base)}: ${formatted(f => describedFmt_U8s(p, f))}\n`,
          );
        }
        break;
      }
      case ReadEnvFileKind.Bytes: {
        const buf = envFileContents.value;
        Parser.parseBytes(buf.bytes(), this.map, valueBuffer);
        break;
      }
    }
    this.defaultFilesLoaded = (this.defaultFilesLoaded | (1 << envFile)) & 255;
    return true;
  }

  loadEnvFileDynamic(this: Pinned<Loader>, filePath: Bytes, valueBuffer: Pinned<Buf>): true | ThrownDotenvErrorError {
    if (this.customFilesLoaded.contains(filePath)) return true;
    // No `O_NONBLOCK`: an explicit FIFO waits for its writer, as in Node.
    const file = caught((): Pinned<File> => File.openat(fdCwd(), filePath, RDONLY | O_CLOEXEC, 0), ThrownSysErrorError);
    if (file instanceof ThrownSysErrorError) {
      // prevent retrying
      this.customFilesLoaded.insert(filePath);
      return true;
    }
    using file2: Pinned<File> = file;
    const envFileContents = readEnvFileContents(file, EnvFileSource.Explicit);
    if (envFileContents instanceof ThrownDotenvErrorError) return envFileContents;
    switch (envFileContents.kind) {
      case ReadEnvFileKind.Empty:
        break;
      case ReadEnvFileKind.ReadErr: {
        const err = envFileContents.value;
        if (!this.quiet) {
          const p = err.getName();
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not load ${asUtf8(filePath)}: ${formatted(f => describedFmt_U8s(p, f))}\n`,
          );
        }
        break;
      }
      case ReadEnvFileKind.Bytes: {
        const buf = envFileContents.value;
        Parser.parseBytes(buf.bytes(), this.map, valueBuffer);
        break;
      }
    }
    this.customFilesLoaded.insert(filePath);
    return true;
  }
}

const DID_LOAD_CCACHE_PATH: Lasting<boolean[]> = only<boolean>(false);

const NODE_PATH_TO_USE_SET_ONCE: Gc<Ref<Bytes | null>> = new Ref<Bytes | null>(null);

export const HAS_NO_CLEAR_SCREEN_CLI_FLAG: Lasting<(boolean | null)[]> = only<boolean | null>(null);

/** Compares like `HashTable` keys, which are ASCII case-insensitive on Windows. */
function isIpcChannelKey(key: Bytes): boolean {
  return IS_IPC_CHANNEL_KEY_TABLE.some(x => isSame(key, x));
}

/** `O_NONBLOCK`: a blocking `open` of a FIFO named `.env` waits for a writer. */
const DEFAULT_ENV_FILE_OPEN_FLAGS: i32 = RDONLY | O_CLOEXEC | NONBLOCK;

/** Decides what happens to an env file that is not a regular file. */
const enum EnvFileSource {
  /** A `.env*` name from the cwd listing: skipped. */
  Default,
  /** An `--env-file` argument: read whatever its kind, as in Node. */
  Explicit,
}

/** Shared post-open tail of `loadEnvFile` / `loadEnvFileDynamic`. */
const enum ReadEnvFileKind {
  /** Zero-length, or a default entry that is not a regular file. The caller marks the slot. */
  Empty,
  /**
   * Recoverable read errno (ENOMEM/EPIPE/EACCES/EISDIR) — caller prints
   * (unless `quiet`), marks the slot, and returns.
   */
  ReadErr,
  /** File contents; `buf.len()` is the amount read. */
  Bytes,
}
type ReadEnvFile =
  | { readonly kind: ReadEnvFileKind.Empty }
  | { readonly kind: ReadEnvFileKind.ReadErr; readonly value: Pinned<SysErrorError> }
  | { readonly kind: ReadEnvFileKind.Bytes; readonly value: Pinned<Buf> };

function readEnvFileContents(file: Pinned<File>, source: EnvFileSource): ReadEnvFile | ThrownDotenvErrorError {
  let stat2: Pinned<Stat>;
  try {
    stat2 = file.stat();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownDotenvErrorError(errorFrom(e.error));
  }
  let result: Pinned<Buf> | ThrownSysErrorError;
  if (isRegularFile(stat2.stMode)) {
    if (stat2.stSize === 0n) return { kind: ReadEnvFileKind.Empty };
    const result2 = caught((): Pinned<Buf> => file.readToEnd(), ThrownSysErrorError);
    result = result2;
  } else if (source === EnvFileSource.Explicit) {
    // A pipe or device is not seekable, so `read(2)` until EOF, not `pread`.
    const buf = pinned(new Buf());
    try {
      file.readToEndInto(buf);
      result = buf;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
  } else {
    return { kind: ReadEnvFileKind.Empty };
  }
  if (!(result instanceof ThrownSysErrorError)) {
    if (result.length === 0) return { kind: ReadEnvFileKind.Empty };
  }
  if (!(result instanceof ThrownSysErrorError)) return { kind: ReadEnvFileKind.Bytes, value: result };
  if (!(result instanceof ThrownSysErrorError)) unreachable();
  const err = result.error;
  const errno = err.getErrno();
  if (errno === SystemErrno.ENOMEM || errno === SystemErrno.EPIPE || errno === SystemErrno.EACCES || errno === SystemErrno.EISDIR) {
    return { kind: ReadEnvFileKind.ReadErr, value: err };
  }
  return new ThrownDotenvErrorError(errorFrom(err));
}

class Parser implements Value {
  constructor(
    public pos: usize,
    readonly src: Bytes,
    readonly valueBuffer: Pinned<Buf>,
  ) {}

  skipLine(this: Pinned<Parser>): void {
    "use inline";
    const i = indexOfAny(cut(this.src, this.pos), letters("\n\r"));
    if (i !== null) {
      this.pos += i + 1;
      return;
    }
    this.pos = this.src.length;
  }

  skipWhitespaces(this: Pinned<Parser>): void {
    let i: usize = this.pos;
    while (i < this.src.length) {
      if (immutableIndexOfChar(WHITESPACE_CHARS, this.src[i]) === null) break;
      i++;
    }
    this.pos = i;
  }

  parseKey<CHECK_EXPORT extends Exact<boolean>>(this: Pinned<Parser>, checkExport: CHECK_EXPORT): Bytes | null {
    if (checkExport) this.skipWhitespaces();
    const start = this.pos;
    let end: usize = start;
    outer: while (end < this.src.length) {
      switch (this.src[end]) {
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
        case ch("g"):
        case ch("h"):
        case ch("i"):
        case ch("j"):
        case ch("k"):
        case ch("l"):
        case ch("m"):
        case ch("n"):
        case ch("o"):
        case ch("p"):
        case ch("q"):
        case ch("r"):
        case ch("s"):
        case ch("t"):
        case ch("u"):
        case ch("v"):
        case ch("w"):
        case ch("x"):
        case ch("y"):
        case ch("z"):
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
        case ch("G"):
        case ch("H"):
        case ch("I"):
        case ch("J"):
        case ch("K"):
        case ch("L"):
        case ch("M"):
        case ch("N"):
        case ch("O"):
        case ch("P"):
        case ch("Q"):
        case ch("R"):
        case ch("S"):
        case ch("T"):
        case ch("U"):
        case ch("V"):
        case ch("W"):
        case ch("X"):
        case ch("Y"):
        case ch("Z"):
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("_"):
        case ch("-"):
        case ch("."):
          end++;
          continue;
        default:
          break outer;
      }
    }
    if (end < this.src.length && start < end) {
      this.pos = end;
      this.skipWhitespaces();
      if (this.pos < this.src.length) {
        if (checkExport) {
          if (end < this.pos && isText(cut(this.src, start, end), "export")) {
            const key = this.parseKey(false);
            if (key !== null) return key;
          }
        }
        const c = this.src[this.pos];
        if (c === ch("=")) {
          this.pos++;
          return cut(this.src, start, end);
        }
        if (c === ch(":")) {
          const next = this.pos + 1;
          if (next < this.src.length && immutableIndexOfChar(WHITESPACE_CHARS, this.src[next]) !== null) {
            this.pos += 2;
            return cut(this.src, start, end);
          }
        }
      }
    }
    this.pos = start;
    return null;
  }

  parseQuoted<QUOTE extends Exact<number>>(this: Pinned<Parser>, quote: QUOTE): Bytes | null {
    const start = this.pos;
    // Reset the buffer
    this.valueBuffer.length = 0;
    let end: usize = start + 1;
    while (end < this.src.length) {
      const q = this.src[end];
      if (q === ch("\\")) {
        end++;
      } else if (q === quote) {
        end++;
        // The first unescaped closing quote always terminates the value.
        // Any trailing content on the same line is discarded (node/dotenv).
        this.pos = end;
        this.skipLine();
        let i: usize = start;
        while (i < end) {
          const c = this.src[i];
          if (c === ch("\\")) {
            if (quote === ch('"')) {
              const c = this.src[i + 1];
              if (c === ch("n")) {
                this.valueBuffer.push(10);
                i += 2;
              } else if (c === ch("r")) {
                this.valueBuffer.push(13);
                i += 2;
              } else {
                this.valueBuffer.add(cut(this.src, i, i + 2));
                i += 2;
              }
            } else {
              this.valueBuffer.push(ch("\\"));
              i++;
            }
          } else if (c === 13) {
            i++;
            if (i >= end || this.src[i] !== 10) this.valueBuffer.push(10);
          } else {
            this.valueBuffer.push(c);
            i++;
          }
        }
        return this.valueBuffer.bytes();
      }
      end++;
    }
    return null;
  }

  parseValue(this: Pinned<Parser>): Bytes {
    const start = this.pos;
    this.skipWhitespaces();
    let end: usize = this.pos;
    if (end >= this.src.length) return cut(this.src, this.src.length);
    const c = this.src[end];
    let quotedLen: usize | null;
    switch (c) {
      case ch("`"): {
        const quoted: Bytes | null = this.parseQuoted(96);
        quotedLen = quoted !== null ? quoted.length : null;
        break;
      }
      case ch('"'): {
        const quoted: Bytes | null = this.parseQuoted(34);
        quotedLen = quoted !== null ? quoted.length : null;
        break;
      }
      case ch("'"): {
        const quoted: Bytes | null = this.parseQuoted(39);
        quotedLen = quoted !== null ? quoted.length : null;
        break;
      }
      default:
        quotedLen = null;
    }
    if (quotedLen !== null) {
      const value: Bytes = cut(this.valueBuffer.room, 0, quotedLen);
      return cut(value, 1, value.length - 1);
    }
    end = start;
    while (end < this.src.length) {
      const c = this.src[end];
      if (c === ch("#") || c === 13 || c === 10) break;
      end++;
    }
    this.pos = end;
    return trim(cut(this.src, start, end), WHITESPACE_CHARS);
  }

  expandValue(this: Pinned<Parser>, map: Pinned<EnvLoaderMap>, value: Bytes): Bytes | null {
    "use inline";
    if (value.length < 2) return null;
    this.valueBuffer.length = 0;
    if (!Parser.expandInto(map, value, this.valueBuffer, 0)) return null;
    return this.valueBuffer.bytes();
  }

  /**
   * Left-to-right expansion of `$NAME` / `${NAME}` / `${NAME:-default}`.
   * `${...}` locates its matching `}` by depth (`${` opens, `}` closes,
   * `\x` skipped); malformed forms fall through as literal text. The `:-`
   * default clause is expanded recursively.
   */
  static expandInto(map: Pinned<EnvLoaderMap>, value: Bytes, out: Pinned<Buf>, depth: u8): boolean {
    let pos: usize = 0;
    let changed: boolean = false;
    while (pos < value.length) {
      const b = value[pos];
      if (b === ch("\\")) {
        const at = pos + 1;
        if (at < value.length && value[at] === ch("$")) {
          out.push(ch("$"));
          pos += 2;
          changed = true;
          continue;
        }
      }
      if (b !== ch("$") || pos + 1 >= value.length) {
        out.push(b);
        pos++;
        continue;
      }
      const next = value[pos + 1];
      if (next === ch("{")) {
        const innerStart = pos + 2;
        let i: usize = innerStart;
        let nest: usize = 1;
        let close: usize | null;
        outer2: for (;;) {
          if (i >= value.length) {
            close = null;
            break;
          }
          const item = value[i];
          switch (item) {
            case ch("\\"):
              if (i + 1 < value.length) {
                i += 2;
                continue;
              }
              break;
            case ch("$"): {
              const at = i + 1;
              if (at < value.length && value[at] === ch("{")) {
                nest++;
                i += 2;
                continue;
              }
              break;
            }
            case ch("}"):
              nest--;
              if (nest === 0) {
                close = i;
                break outer2;
              }
              i++;
              continue;
          }
          i++;
        }
        if (close === null) {
          out.add(cut(value, pos));
          pos = value.length;
          continue;
        }
        changed = true;
        const inner = cut(value, innerStart, close);
        const keyEnd = positionFrom(0, inner.length, i2 => !isIdent(inner[i2])) ?? inner.length;
        const key = cut(inner, 0, keyEnd);
        const rest = cut(inner, keyEnd);
        if (rest.length === 0) {
          const v = map.get(key);
          if (v !== null) {
            out.add(v);
          }
        } else {
          const default_ = stripPrefix(rest, ":-");
          if (default_ !== null) {
            const v = map.get(key);
            if (v !== null) {
              out.add(v);
            } else if (depth < 200) {
              Parser.expandInto(map, default_, out, (depth + 1) & 255);
            } else {
              out.add(default_);
            }
          } else {
            out.add(cut(value, pos, close + 1));
          }
        }
        pos = close + 1;
        continue;
      }
      if (isIdent(next)) {
        changed = true;
        const keyStart = pos + 1;
        let k: usize = keyStart;
        while (k < value.length && isIdent(value[k])) {
          k++;
        }
        const v = map.get(cut(value, keyStart, k));
        if (v !== null) out.add(v);
        pos = k;
        continue;
      }
      out.push(ch("$"));
      pos++;
    }
    return changed;
  }

  parse(this: Pinned<Parser>, map: Pinned<EnvLoaderMap>): void {
    let count: usize = map.map.inner.count();
    while (this.pos < this.src.length) {
      const key = this.parseKey(true);
      if (key === null) {
        this.skipLine();
        // Allow keys defined later in the same file to override keys defined earlier
        // https://github.com/oven-sh/bun/issues/1262
        continue;
      }
      // reshaped for borrowck — value borrows self.value_buffer; copy before map mut.
      const valueOwned = kept(this.parseValue());
      const entry = pinned(map.map.getOrPut(key, HashTableValue.default));
      // else: previous value freed by Drop on assignment below
      if (entry.foundExisting) {
        if (entry.index < count) continue;
      }
      entry.valuePtr.become(new HashTableValue(valueOwned));
    }
    // borrowck — index-based iteration: clone the value bytes, run
    // expansion against an immutable `&Map`, then write back via
    // `values_mut()`. Values are dupe'd by `parse` above, so length
    // is bounded by file size.
    const total = map.map.inner.count();
    let idx: usize = count;
    while (idx < total) {
      const current = kept(
        map.map.inner.getValues<Pinned<HashTableValue>, Vec<Pinned<HashTableValue>>, Pinned<HashTableValue>>()[idx].value,
      );
      const expanded = this.expandValue(map, current);
      if (expanded !== null) {
        const next = pinned(new HashTableValue(kept(expanded)));
        map.map.inner.valuesMut()[idx] = next;
      }
      idx++;
    }
    count = 0;
  }

  /** Builds a [`Parser`] over `src` (minus any UTF-8 BOM) and runs [`Parser::parse`] into `map`. */
  static parseBytes(src: Bytes, map: Pinned<EnvLoaderMap>, valueBuffer: Pinned<Buf>): void {
    // Clear the buffer before each parse to ensure no leftover data
    valueBuffer.length = 0;
    // Notepad and PowerShell redirects emit a UTF-8 BOM; without this the
    // first key fails `parse_key` and `skip_line` silently drops line 1.
    const parser = pinned(new Parser(0, withoutUtf8Bom(src), valueBuffer));
    parser.parse(map);
  }
}

const WHITESPACE_CHARS: Bytes = bytesOf("\t\u000b\f \n\r");

function isIdent(b: u8): boolean {
  switch (b) {
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
    case 95:
      return true;
    default:
      return false;
  }
}

export class HashTableValue implements Value {
  constructor(public value: Bytes) {}

  become(this: Pinned<HashTableValue>, other: HashTableValue): void {
    this.value = other.value;
  }

  clone(this: Pinned<HashTableValue>): HashTableValue {
    return new HashTableValue(kept(this.value));
  }

  static default(): Pinned<HashTableValue> {
    return HashTableValue.default2();
  }

  static default2(): HashTableValue {
    return new HashTableValue(NOTHING);
  }
}

export class EnvLoaderMap implements Value {
  constructor(readonly map: Inline<Pinned<StringArrayHashMap<Pinned<HashTableValue>>>>) {}

  moved(): EnvLoaderMap {
    return new EnvLoaderMap(this.map.moved());
  }

  /** Builds a NULL-terminated `K=V\0` envp array. */
  toEnvp(this: Pinned<EnvLoaderMap>): CStringList {
    const all = this.map.inner.keys.all();
    const hashTableValues = this.map.inner.values.all();
    const count = Math.min(all.length, hashTableValues.length);
    const vec = pinned(new Vec<[Bytes, Bytes, Bytes]>());
    vec.reserve(count);
    for (let i = 0; i < count; i++) {
      vec.push([all[i], letters("="), hashTableValues[i].value]);
    }
    return CStringList.fromParts3(vec.all());
  }

  static init(): EnvLoaderMap {
    return new EnvLoaderMap(StringArrayHashMap.default2());
  }

  put(this: Pinned<EnvLoaderMap>, key: Bytes, value: Bytes): void {
    "use inline";
    this.map.put(key, new HashTableValue(kept(value)));
  }

  ensureUnusedCapacity(this: Pinned<EnvLoaderMap>, additionalCount: usize): void {
    this.map.inner.ensureUnusedCapacity(additionalCount);
  }

  putAssumeCapacity(this: Pinned<EnvLoaderMap>, key: Bytes, value: Bytes): void {
    "use inline";
    this.map.putAssumeCapacity(key, new HashTableValue(kept(value)));
  }

  putAllocKeyAndValue(this: Pinned<EnvLoaderMap>, key: Bytes, value: Bytes): void {
    "use inline";
    const gop = pinned(this.map.getOrPut(key, HashTableValue.default));
    gop.valuePtr.become(new HashTableValue(kept(value)));
    if (!gop.foundExisting) {
      aim<Bytes>(gop.keyPtr, kept(key));
    }
  }

  putAllocValue(this: Pinned<EnvLoaderMap>, key: Bytes, value: Bytes): void {
    "use inline";
    // `HashTableValue { value: Box<[u8]> }` storage forces a copy, so this is
    // equivalent to `put`. Kept as a thin wrapper to preserve call-site alloc intent
    // should storage ever change to `Cow`/borrowed.
    this.put(key, value);
  }

  getOrPutWithoutValue(
    this: Pinned<EnvLoaderMap>,
    key: Bytes,
  ): GetOrPutResult<Bytes, Pinned<HashTableValue>, Aim<Bytes>, Pinned<HashTableValue>> {
    return this.map.getOrPut(key, HashTableValue.default);
  }

  get(this: Pinned<EnvLoaderMap>, key: Bytes): Bytes | null {
    "use inline";
    const hashTableValue = this.map.get(key);
    return hashTableValue !== null ? hashTableValue.value : null;
  }

  putDefault(this: Pinned<EnvLoaderMap>, key: Bytes, value: Bytes): void {
    "use inline";
    pinned(this.map.getOrPutValue(key, new HashTableValue(kept(value))));
  }

  remove(this: Pinned<EnvLoaderMap>, key: Bytes): void {
    this.map.swapRemove(key);
  }

  cloneWithAllocator(this: Pinned<EnvLoaderMap>): EnvLoaderMap {
    "use inline";
    // allocator param dropped — global mimalloc
    return new EnvLoaderMap(this.map.cloneHashTableValue());
  }

  /** The process's own (no `.env`), minus `git rev-parse --local-env-vars` except `GIT_CONFIG*`. */
  static forGitChild(): EnvLoaderMap {
    "use inline";
    const loader = pinned(Loader.init());
    loader.loadProcess();
    for (const key of REPOSITORY_VARS) {
      loader.map.remove(key);
    }
    return loader.map.moved();
  }
}

const REPOSITORY_VARS: Lasting<Bytes[]> = REPOSITORY_VARS_TABLE;

export const INSTANCE: Lasting<(Pinned<Loader> | null)[]> = only<Pinned<Loader> | null>(null);

/**
 * Read the global singleton as a raw pointer — `Some(ptr)` once `set_instance` has been called.
 * Callers must `unsafe { &mut *ptr }` at point of use under the single-thread
 * CLI-init invariant: the loader is only installed and dereferenced on the
 * main thread, so no two `&mut` borrows can be live at once.
 */
export function instance(): Pinned<Loader> | null | undefined {
  "use inline";
  const ptr = Ordered.load(INSTANCE, 0);
  if (ptr === null) return undefined;
  return ptr;
}

/**
 * Install the global singleton. Overwrites any previous value (test harnesses
 * / worker re-init may call this more than once).
 */
export function setInstance(loader: Pinned<Loader> | null): void {
  Relaxed.store(INSTANCE, 0, loader);
}
