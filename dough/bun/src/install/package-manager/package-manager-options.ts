"use on demand";
"use among threads";
import { Buf, concat, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, isSomeAnd } from "../../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { swapWord } from "../../../rust/threads.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, u64 } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { DEFAULT_LOG_LEVEL, Level, type Log } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { BUN_INSTALL, BUN_INSTALL_BIN, BUN_INSTALL_GLOBAL_DIR, HOME, stringIsTruthy, XDG_CACHE_HOME } from "../../bun-core/env-var.ts";
import { ThrownParseIntError, parseInt, quote, redactedNpmUrl } from "../../bun-core/fmt.ts";
import { crash, release } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { OutputStreamDescriptor, errGeneric, stderrDescriptorType } from "../../bun-core/output.ts";
import { isNonEmptyField, split } from "../../bun-core/string/immutable.ts";
import { type Fd, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import {
  type IdentityContext,
  type OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../../collections/identity-context.ts";
import type { HashMap } from "../../collections/zig-hash-map.ts";
import { u16TryFromTryFrom, u16TryFromWide } from "../../common/answers.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { loadEnv } from "../../http/async-http.ts";
import { npmConfigBool, npmrcBool } from "../../ini/index.ts";
import type { NodeLinker, PnpmMatcher } from "../../install-types/node-linker.ts";
import {
  ARCHITECTURE_CURRENT,
  type Architecture,
  type DependencyGroup,
  type Features,
  LIBC_CURRENT,
  type Libc,
  OPERATING_SYSTEM_CURRENT,
  type OperatingSystem,
} from "../../install-types/resolver-hooks.ts";
import type { ConfigVersion } from "../config-version.ts";
import { ErrorKind, ThrownInstallErrorError, errorFromSysErrorError, errorFrom_391 } from "../error.ts";
import { DEFAULT_URL, DEFAULT_URL_HASH, Scope, UrlAuth, minimumReleaseAgeExcludesParse, queryFreePath } from "../npm.ts";
import { SUPPORTED_METHOD } from "../package-install.ts";
import { Subcommand, setVerboseInstall } from "../package-manager.ts";
import { type CommandLineArguments, PatchOptsKind } from "./command-line-arguments.ts";
import { type Tag, tagIsLocalPackage } from "../resolution.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { BunInstall, CaKind, NpmRegistry } from "../../options-types/schema.ts";
import { isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortableRooted } from "../../paths/portable.ts";
import type { VersionType } from "../../semver/version.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { URL } from "../../url/index.ts";
import { asUtf8 } from "../../../rust/highway.ts";

const PROVENANCE_KEYS: [Bytes, Bytes] = [letters("NPM_CONFIG_PROVENANCE"), letters("npm_config_provenance")];

const PROVENANCE_ASKED_BY_TABLE: Lasting<Bytes[]> = [PROVENANCE_KEYS[0], PROVENANCE_KEYS[1]];

export class ToPackDestinationOfOptions extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Bytes {
    return this.it.packDestination;
  }

  set(x: Bytes): void {
    this.it.packDestination = x;
  }
}

export class ToPackFilenameOfOptions extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Bytes {
    return this.it.packFilename;
  }

  set(x: Bytes): void {
    this.it.packFilename = x;
  }
}

/** Network policy for this install. */
export const enum OfflineMode {
  /** Default: revalidate stale manifests, download what is missing. */
  Online,
  /**
   * `--prefer-offline` / `install.prefer = "offline"`: a cached manifest of any age
   * satisfies resolution; only what is missing from the cache is fetched.
   */
  PreferOffline,
  /**
   * `--offline` / `install.offline = true`: never touch the network; anything not
   * in the cache is an error.
   */
  Offline,
}

type Do = u16;

type Enable = u16;

export class Options implements Value {
  constructor(
    public logLevel: LogLevel,
    public global: boolean,
    public globalBinDir: Fd,
    public explicitGlobalDirectory: Bytes,
    /** destination directory to link bins into */
    public binPath: Bytes,
    public didOverrideDefaultScope: boolean,
    /** `--registry` was given, so `publishConfig.registry` is ignored (as in npm). */
    public registryFromCommandLine: boolean,
    readonly scope: Inline<Pinned<Scope>>,
    readonly registries: Inline<Pinned<HashMap<u64, Pinned<Scope>, IdentityContext<u64>, typeof OfIdentityContextU64>>>,
    /** `.npmrc` `//host/path/` credential lines, resolved by request URL. */
    readonly urlAuth: Inline<Pinned<Records<UrlAuth>>>,
    public cacheDirectory: Bytes,
    public enable: Enable,
    public do_: Do,
    public positionals: Lasting<Bytes[]>,
    public update: DependencyGroup,
    public dryRun: boolean,
    public check_: boolean,
    public linkWorkspacePackages: boolean,
    public remotePackageFeatures: Features,
    public localPackageFeatures: Features,
    public patchFeatures: PatchFeatures,
    public filterPatterns: Lasting<Bytes[]>,
    public addCatalog: Bytes | null,
    public packDestination: Bytes,
    public packFilename: Bytes,
    public packGzipLevel: Bytes | null,
    public jsonOutput: boolean,
    public maxRetryCount: u16,
    public minSimultaneousRequests: usize,
    public maxConcurrentLifecycleScripts: usize,
    readonly publishConfig: Inline<Pinned<PublishConfig>>,
    public ca: Lasting<Bytes[]>,
    public caFileName: Bytes,
    public saveTextLockfile: boolean | null,
    public lockfileOnly: boolean,
    /** Set by `initWithRuntime`: no install phase, so only a resolve downloads a package. */
    public runtimeAutoInstall: boolean,
    public gitTagVersion: boolean,
    public allowSameVersion: boolean,
    public preid: Bytes,
    public message: Bytes | null,
    public force: boolean,
    public topOnly: boolean,
    public depth: usize | null,
    /** isolated installs (pnpm-like) or hoisted installs (yarn-like, original) */
    public nodeLinker: NodeLinker,
    public publicHoistPattern: PnpmMatcher | null,
    public hoistPattern: PnpmMatcher | null,
    /**
     * Isolated linker: `false` skips the `node_modules/.bun/node_modules`
     * fallback (pnpm's `hoist=false`); takes precedence over `hoistPattern`.
     */
    public hoist: boolean,
    /** `--offline` / `--prefer-offline` (or `install.offline` / `install.prefer = "offline"`). */
    public offline: OfflineMode,
    public securityScanner: Bytes | null,
    public minimumReleaseAgeMs: number | null,
    public minimumReleaseAgeExcludes: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
    /** Override CPU architecture for optional dependencies filtering */
    public cpu: Architecture,
    /** Override OS for optional dependencies filtering */
    public os: OperatingSystem,
    /** Override libc for optional dependencies filtering */
    public libc: Libc,
    public configVersion: ConfigVersion | null,
  ) {}

  become(this: Pinned<Options>, other: Options): void {
    this.logLevel = other.logLevel;
    this.global = other.global;
    this.globalBinDir = other.globalBinDir;
    this.explicitGlobalDirectory = other.explicitGlobalDirectory;
    this.binPath = other.binPath;
    this.didOverrideDefaultScope = other.didOverrideDefaultScope;
    this.registryFromCommandLine = other.registryFromCommandLine;
    this.scope.become(other.scope);
    this.registries.become(other.registries);
    this.urlAuth.become(other.urlAuth);
    this.cacheDirectory = other.cacheDirectory;
    this.enable = other.enable;
    this.do_ = other.do_;
    this.positionals = other.positionals;
    this.update = other.update;
    this.dryRun = other.dryRun;
    this.check_ = other.check_;
    this.linkWorkspacePackages = other.linkWorkspacePackages;
    this.remotePackageFeatures = other.remotePackageFeatures;
    this.localPackageFeatures = other.localPackageFeatures;
    this.patchFeatures = other.patchFeatures;
    this.filterPatterns = other.filterPatterns;
    this.addCatalog = other.addCatalog;
    this.packDestination = other.packDestination;
    this.packFilename = other.packFilename;
    this.packGzipLevel = other.packGzipLevel;
    this.jsonOutput = other.jsonOutput;
    this.maxRetryCount = other.maxRetryCount;
    this.minSimultaneousRequests = other.minSimultaneousRequests;
    this.maxConcurrentLifecycleScripts = other.maxConcurrentLifecycleScripts;
    this.publishConfig.become(other.publishConfig);
    this.ca = other.ca;
    this.caFileName = other.caFileName;
    this.saveTextLockfile = other.saveTextLockfile;
    this.lockfileOnly = other.lockfileOnly;
    this.runtimeAutoInstall = other.runtimeAutoInstall;
    this.gitTagVersion = other.gitTagVersion;
    this.allowSameVersion = other.allowSameVersion;
    this.preid = other.preid;
    this.message = other.message;
    this.force = other.force;
    this.topOnly = other.topOnly;
    this.depth = other.depth;
    this.nodeLinker = other.nodeLinker;
    this.publicHoistPattern = other.publicHoistPattern;
    this.hoistPattern = other.hoistPattern;
    this.hoist = other.hoist;
    this.offline = other.offline;
    this.securityScanner = other.securityScanner;
    this.minimumReleaseAgeMs = other.minimumReleaseAgeMs;
    this.minimumReleaseAgeExcludes = other.minimumReleaseAgeExcludes;
    this.cpu = other.cpu;
    this.os = other.os;
    this.libc = other.libc;
    this.configVersion = other.configVersion;
  }

  shouldPrintCommandName(this: Pinned<Options>): boolean {
    "use inline";
    return this.logLevel !== LogLevel.Silent && (this.do_ & DO_SUMMARY) !== 0;
  }

  /** Returns the dependency groups that are installed for a package with this resolution. */
  dependencyFeatures(this: Pinned<Options>, parent: Tag): Features {
    "use inline";
    if (tagIsLocalPackage(parent)) return this.localPackageFeatures;
    return this.remotePackageFeatures;
  }

  /**
   * Resolve the registry scope for a (possibly @-scoped) package name.
   *
   * Hoisted onto `Options` so callers that already hold a borrow of
   * `pm.lockfile` can disjointly borrow `pm.options` instead of needing the
   * whole `&PackageManager`.
   */
  scopeForPackageName(this: Pinned<Options>, name: Bytes): Pinned<Scope> {
    if (name.length === 0 || name[0] !== ch("@")) return this.scope;
    const scopeName = Scope.getName(name);
    // Compare the stored scope name, not just its hash: a different scope
    // whose hash collides must not inherit this scope's registry or token.
    // Fall back to the default registry on a mismatch.
    const scope = this.registries.get(Scope.hash(scopeName), identityContextCtxHash_U64, identityContextCtxEql_U64);
    if (scope !== null && isSame(scope.name, scopeName)) return scope;
    return this.scope;
  }

  /** False if `tarballCredentials` finds nothing for a tarball URL, whatever the URL is. */
  hasTarballUrlCredentials(this: Pinned<Options>): boolean {
    "use inline";
    return this.scope.hasCredentials() || this.urlAuth.length !== 0;
  }

  /**
   * Follows the order of npm's `getAuth`: the `.npmrc` line for the tarball's own URL, or else
   * the registry's credentials if the tarball is on the registry's origin.
   */
  tarballCredentials(this: Pinned<Options>, scope: Pinned<Scope>, tarball: Pinned<URL>, normalized: boolean): Pinned<Scope> | null {
    // No configuration names this URL, and an `.npmrc` key has no scheme, so credentials are
    // never sent over plain http.
    const urlAuth = normalized && tarball.isHttps() ? UrlAuth.findEntry(this.urlAuth.all(), tarball) : undefined;
    const own = urlAuth !== undefined ? urlAuth : null;
    if (scope.hasCredentials() && sameOrigin(tarball, scope.url.url())) {
      // The registry's own key is in `scope` already, behind bunfig, env and CLI.
      if (own !== null && !(scope.urlAuthKey !== null && isSame(scope.urlAuthKey, own.key))) return own.credentials;
      return scope;
    }
    return own !== null ? own.credentials : null;
  }

  /** The scope for `url` once it replaces `current`. The caller applies `.npmrc` lines after. */
  scopeForRegistryUrl(
    this: Pinned<Options>,
    name: Bytes,
    current: Pinned<Scope>,
    url: Bytes,
    env: Pinned<Loader> | null,
  ): Pinned<Scope> | ThrownInstallErrorError {
    const registry = NpmRegistry.fromUrl(url);
    const hasUserinfo = registry.hasCredentials();
    const scope = Scope.fromApi(name, registry, env);
    if (scope instanceof ThrownInstallErrorError) return scope;
    if (hasUserinfo && scope.hasCredentials()) return scope;
    if (!scope.hasCredentials()) {
      const all: Lasting<Pinned<Scope>[]> = [this.scope];
      const iterator = pinned(this.registries.values());
      let found: Pinned<Scope> | null = null;
      outer: {
        for (const item of all) {
          if (item.urlHash === scope.urlHash && item.hasCredentials()) {
            found = item;
            break outer;
          }
        }
        for (let configured = iterator.next(); configured !== null; configured = iterator.next()) {
          if (configured.urlHash === scope.urlHash && configured.hasCredentials()) {
            found = configured;
            break outer;
          }
        }
      }
      if (found !== null) {
        scope.copyCredentialsFrom(found);
        return scope;
      }
    }
    if (this.inheritsCredentials(current, scope.url.url())) {
      if (scope.hasCredentials()) {
        // The credential is embedded in the path of `url`, so it's trusted as little as one
        // in the line that `url` replaces.
        scope.declaredInNpmrc = current.declaredInNpmrc;
      } else {
        scope.copyCredentialsFrom(current);
      }
    }
    return scope;
  }

  /** A registry at or under `old` keeps its credentials unless `.npmrc` has a deeper line for it. */
  inheritsCredentials(this: Pinned<Options>, old: Pinned<Scope>, newUrl: Pinned<URL>): boolean {
    const oldUrl = pinned(old.url.url());
    const iterator = split(queryFreePath(newUrl), letters("/"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      all.push(next);
    }
    let segments = all.all();
    if (!(isSame(withoutTrailingSlash(newUrl.host), withoutTrailingSlash(oldUrl.host)) && (newUrl.isHttps() || !oldUrl.isHttps())))
      return false;
    const iterator2 = split(queryFreePath(oldUrl), letters("/"));
    let found: boolean = true;
    for (let base = iterator2.iteratorNext(); base !== null; base = iterator2.iteratorNext()) {
      if (!isNonEmptyField(base)) continue;
      const left = segments;
      if (left.length > 0) segments = subarray(left, 1);
      if (!(left.length > 0 && isSame(left[0], base))) {
        found = false;
        break;
      }
    }
    if (!found) return false;
    const own = UrlAuth.findEntry(this.urlAuth.all(), newUrl);
    return own === null || isSomeAnd(UrlAuth.findEntry(this.urlAuth.all(), oldUrl), entry => isSame(entry.key, own.key));
  }

  /**
   * `url` comes from package data, so no environment variable is expanded into it, and `.npmrc`
   * credentials only apply to it over https.
   */
  scopeForPublishConfig(this: Pinned<Options>, name: Bytes, current: Pinned<Scope>, url: Bytes): Scope {
    // `refuseCredential` has said why.
    let e: ThrownInstallErrorError;
    const scopeForRegistryUrl = this.scopeForRegistryUrl(name, current, url, null);
    if (scopeForRegistryUrl instanceof ThrownInstallErrorError) {
      e = scopeForRegistryUrl;
      crash();
    }
    if (scopeForRegistryUrl.url.url().isHttps()) fillScopeFromUrlAuth(this.urlAuth.all(), scopeForRegistryUrl);
    return scopeForRegistryUrl.moved();
  }

  /**
   * Applies the `publishConfig` of the package that's being published. Command-line flags take
   * precedence.
   */
  applyPublishConfig(this: Pinned<Options>, packageJson: Expr, packageName: Bytes): void {
    const config = packageJson.get(letters("publishConfig"));
    if (config === null) return;
    if (this.publishConfig.tag.length === 0) {
      const tag = config.getStringCloned(letters("tag"));
      if (tag !== null) this.publishConfig.tag = leakStatic(tag);
    }
    if (this.publishConfig.access === null) {
      const access = config.getStringCloned(letters("access"));
      if (access !== null) {
        const str = accessFromStr(access);
        if (str === null) {
          errGeneric("invalid `access` value: '{}'", [asUtf8(access)]);
          crash();
        }
        this.publishConfig.access = str as Access | null;
      }
    }
    // Like in npm, `registry` only replaces the default registry, and `@scope:registry` only
    // the scope's.
    if (!this.registryFromCommandLine) {
      const url = publishConfigRegistry(config, letters("registry"));
      if (url !== null) {
        this.scope.become(this.scopeForPublishConfig(NOTHING, this.scope, url));
        this.didOverrideDefaultScope = this.scope.urlHash !== DEFAULT_URL_HASH.deref_2();
      }
    }
    if (startsWithText(packageName, "@")) {
      const scopeName = Scope.getName(packageName);
      const key = pinned(concat(letters("@"), scopeName, letters(":registry")));
      const url = publishConfigRegistry(config, key.bytes());
      if (url !== null) {
        const current = this.scopeForPackageName(packageName);
        const scope = pinned(this.scopeForPublishConfig(scopeName, current, url));
        this.registries.put(Scope.hash(scopeName), scope);
      }
    }
  }

  /**
   * Returns the name of the setting that turns provenance on, or `null` if provenance is off. As
   * in npm, the command line wins over `publishConfig`, then the environment, then `.npmrc`.
   */
  provenanceAskedBy(this: Pinned<Options>, packageJson: Expr, env: Pinned<Loader>): string | null {
    const packageJsonLetters = packageJson.get(letters("publishConfig"));
    const expr = packageJsonLetters !== null ? packageJsonLetters.get(letters("provenance")) : null;
    const inPackageJson = expr !== null ? npmrcBool(expr) : null;
    let best: boolean | null = null;
    let top: boolean | null = null;
    for (const item of PROVENANCE_ASKED_BY_TABLE) {
      const bytes = env.get(item);
      if (bytes === null) continue;
      if (bytes.length === 0) continue;
      const configBool = npmConfigBool(bytes);
      if (top === null || bitOf(configBool) - bitOf(top) >= 0) {
        best = configBool;
        top = configBool;
      }
    }
    const all: Lasting<[string, boolean | null][]> = [
      ["--provenance", this.publishConfig.provenanceFlag],
      ['"provenance" in the publishConfig of package.json', inPackageJson],
      ["NPM_CONFIG_PROVENANCE", best],
      ['"provenance" in .npmrc', this.publishConfig.provenanceNpmrc],
    ];
    let found: [string, boolean] | null = null;
    for (const item of all) {
      const f = ([name, on]: [string, boolean | null]): [string, boolean] | null => {
        if (on === null) return null;
        return [name, on];
      };
      const f2 = f(item);
      if (f2 !== null) {
        found = f2;
        break;
      }
    }
    return found !== null ? (found[1] ? found[0] : null) : null;
  }

  /** Everything `applyPublishConfig` may replace for `packageName`. */
  publishTarget(this: Pinned<Options>, packageName: Bytes): PublishTarget {
    const x = pinned(this.publishConfig.copy());
    const x2 = pinned(this.scope.clone());
    const didOverrideDefaultScope = this.didOverrideDefaultScope;
    let packageScope: [u64, Pinned<Scope> | null] | null;
    if (startsWithText(packageName, "@")) {
      const hash = Scope.hash(Scope.getName(packageName));
      const scope = this.registries.get(hash, identityContextCtxHash_U64, identityContextCtxEql_U64);
      packageScope = [hash, scope !== null ? scope.clone() : null];
    } else {
      packageScope = null;
    }
    return new PublishTarget(/* publishConfig */ x.moved(), /* defaultScope */ x2.moved(), didOverrideDefaultScope, packageScope);
  }

  setPublishTarget(this: Pinned<Options>, target: Pinned<PublishTarget>): void {
    this.publishConfig.become(target.publishConfig);
    this.scope.become(target.defaultScope.clone());
    this.didOverrideDefaultScope = target.didOverrideDefaultScope;
    const packageScope = target.packageScope;
    if (packageScope !== null && packageScope[1] !== null) {
      const hash = packageScope[0];
      const scope = packageScope[1];
      this.registries.put(hash, pinned(scope.clone()));
    } else if (packageScope !== null && packageScope[1] === null) {
      const hash = packageScope[0];
      this.registries.remove(hash);
    }
  }

  load(
    this: Pinned<Options>,
    log: Log,
    env: Pinned<Loader>,
    cli: Pinned<CommandLineArguments>,
    bunInstallRef: Pinned<BunInstall> | null,
    runtimeNpmrc: Pinned<BunInstall> | null,
    runtimeBunfigs: [Pinned<BunInstall> | null, Pinned<BunInstall> | null],
    subcommand: Subcommand,
  ): true | ThrownInstallErrorError {
    const [bunfigs, runtimeBunfigsBunfigs] = runtimeBunfigs;
    const manifestCache = env.get(letters("BUN_MANIFEST_CACHE"));
    if (manifestCache !== null) {
      if ((manifestCache.length === 1 && manifestCache[0] === ch("1")) || (manifestCache.length === 1 && manifestCache[0] === ch("2"))) {
        this.enable |= ENABLE_MANIFEST_CACHE;
      } else {
        this.enable &= ~ENABLE_MANIFEST_CACHE & 0xffff;
      }
      if (isText(manifestCache, "2")) this.enable |= ENABLE_MANIFEST_CACHE_CONTROL;
      else this.enable &= ~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff;
    }
    let base = NpmRegistry.default();
    const registry = runtimeNpmrc !== null ? runtimeNpmrc.defaultRegistry : null;
    if (registry !== null) base = registry.clone();
    const all: Lasting<(Pinned<BunInstall> | null)[]> = [bunfigs, bunInstallRef, runtimeBunfigsBunfigs];
    for (const config of all) {
      if (config === null) continue;
      const registry = config.defaultRegistry;
      if (registry !== null) base = registry.clone();
      const linkWorkspacePackages = config.linkWorkspacePackages;
      if (linkWorkspacePackages !== null) this.linkWorkspacePackages = linkWorkspacePackages;
    }
    if (base.url.length === 0) base.url = bytesNear(DEFAULT_URL);
    const result = Scope.fromApi(NOTHING, base, env);
    if (result instanceof ThrownInstallErrorError) return result;
    this.scope.become(result);
    // `didOverrideDefaultScope` is set at the end of this fn;
    // on the OOM error path the field is irrelevant (process aborts).
    // Scopes that have credentials but no URL use the default registry. They are registered
    // further down, once the default registry's URL is final.
    const atDefaultRegistry = pinned(new Vec<[Bytes, Pinned<NpmRegistry>]>());
    // npmrc < bunfig
    const bunInstalls: Lasting<(Pinned<BunInstall> | null)[]> = [runtimeNpmrc];
    const bunInstalls2: Lasting<(Pinned<BunInstall> | null)[]> = [bunfigs, bunInstallRef, runtimeBunfigsBunfigs];
    for (let i = 0; i < 4; i++) {
      const config = i < 1 ? bunInstalls[i] : bunInstalls2[i - 1];
      if (config === null) continue;
      const scoped = config.scoped;
      if (scoped !== null) {
        const keys = scoped.scopes.inner.getKeys();
        const values = scoped.scopes.inner.getValues<Pinned<NpmRegistry>, Vec<Pinned<NpmRegistry>>, Pinned<NpmRegistry>>();
        const count = Math.min(keys.length, values.length);
        for (let i2 = 0; i2 < count; i2++) {
          const name = keys[i2];
          const registry = values[i2];
          atDefaultRegistry.retain(([earlier]) => {
            return !isSame(earlier, name);
          });
          if (registry.url.length === 0) {
            // A scope with neither a URL nor credentials counts as having no entry.
            this.registries.remove(Scope.hash(name));
            if (registry.hasCredentials()) atDefaultRegistry.push([name, registry]);
            continue;
          }
          const hash = Scope.hash(name);
          const fromApi = Scope.fromApi(name, registry.clone(), env);
          if (fromApi instanceof ThrownInstallErrorError) return fromApi;
          this.registries.put(hash, fromApi);
        }
      }
      for (const urlAuth of config.urlAuth.all()) {
        const urlAuth2 = UrlAuth.fromApi(urlAuth, env);
        if (urlAuth2 instanceof ThrownInstallErrorError) return urlAuth2;
        if (urlAuth2 !== null) this.urlAuth.push(urlAuth2);
      }
    }
    const bunInstalls3: Lasting<(Pinned<BunInstall> | null)[]> = [bunfigs, bunInstallRef, runtimeBunfigsBunfigs];
    for (const config of bunInstalls3) {
      if (config === null) continue;
      const cacheDirectory = config.cacheDirectory;
      if (cacheDirectory !== null) this.cacheDirectory = leakStatic(cacheDirectory);
      const ca = config.ca;
      if (ca !== null) {
        const ca2 = ca;
        if (ca2.kind === CaKind.List) {
          const caList = ca2.value;
          this.ca = caList.map(x => kept(x));
        } else {
          const caStr = ca2.value;
          // Single-element slice; own it (no `Box.leak`).
          this.ca = vecOf([kept(caStr)]).all();
        }
      }
      // `Api::NodeLinker` is a re-export of `NodeLinker`.
      const nodeLinker = config.nodeLinker;
      if (nodeLinker !== null) this.nodeLinker = nodeLinker;
      const globalStore = config.globalStore;
      if (globalStore !== null) {
        if (globalStore) this.enable |= ENABLE_GLOBAL_VIRTUAL_STORE;
        else this.enable &= ~ENABLE_GLOBAL_VIRTUAL_STORE & 0xffff;
      }
      const hoist = config.hoist;
      if (hoist !== null) this.hoist = hoist;
      if (config.offline === true) this.offline = OfflineMode.Offline as OfflineMode;
      if (config.dryRun === true) this.dryRun = true;
      const securityScanner = config.securityScanner;
      if (securityScanner !== null) {
        this.securityScanner = leakStatic(securityScanner);
        this.do_ &= ~DO_PREFETCH_RESOLVED_TARBALLS & 0xffff;
      }
      const cafile = config.cafile;
      if (cafile !== null) this.caFileName = leakStatic(cafile);
      if (config.disableCache ?? false) {
        this.enable &= ~ENABLE_CACHE & 0xffff;
        this.enable &= ~ENABLE_MANIFEST_CACHE & 0xffff;
      }
      if (config.disableManifestCache ?? false) this.enable &= ~ENABLE_MANIFEST_CACHE & 0xffff;
      if (config.force ?? false) {
        this.enable &= ~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff;
        this.enable |= ENABLE_FORCE_INSTALL;
      }
      if (config.saveYarnLockfile ?? false) this.do_ |= DO_SAVE_YARN_LOCK;
      const saveLockfile = config.saveLockfile;
      if (saveLockfile !== null) {
        if (saveLockfile) this.do_ |= DO_SAVE_LOCKFILE;
        else this.do_ &= ~DO_SAVE_LOCKFILE & 0xffff;
        this.enable |= ENABLE_FORCE_SAVE_LOCKFILE;
      }
      // remote packages should never install dev dependencies
      // (TODO: unless git dependency with postinstalls)
      const save = config.saveDev;
      if (save !== null) this.localPackageFeatures = this.localPackageFeatures.withDevDependencies(save);
      const configSave = config.saveOptional;
      if (configSave !== null) {
        this.remotePackageFeatures = this.remotePackageFeatures.withOptionalDependencies(configSave);
        this.localPackageFeatures = this.localPackageFeatures.withOptionalDependencies(configSave);
      }
      const save2 = config.savePeer;
      if (save2 !== null) {
        this.remotePackageFeatures = this.remotePackageFeatures.withPeerDependencies(save2);
        this.localPackageFeatures = this.localPackageFeatures.withPeerDependencies(save2);
      }
      const exact = config.exact;
      if (exact !== null) {
        if (exact) this.enable |= ENABLE_EXACT_VERSIONS;
        else this.enable &= ~ENABLE_EXACT_VERSIONS & 0xffff;
      }
      const production = config.production;
      if (production !== null) {
        if (production) {
          this.localPackageFeatures = this.localPackageFeatures.withDevDependencies(false);
          this.enable |= ENABLE_FAIL_EARLY;
          this.enable |= ENABLE_FROZEN_LOCKFILE;
          this.enable &= ~ENABLE_FORCE_SAVE_LOCKFILE & 0xffff;
        }
      }
      const frozenLockfile = config.frozenLockfile;
      if (frozenLockfile !== null) {
        if (frozenLockfile) this.enable |= ENABLE_FROZEN_LOCKFILE;
      }
      const saveTextLockfile = config.saveTextLockfile;
      if (saveTextLockfile !== null) this.saveTextLockfile = saveTextLockfile as boolean | null;
      const jobs = config.concurrentScripts;
      if (jobs !== null) this.maxConcurrentLifecycleScripts = jobs;
      const ignoreScripts = config.ignoreScripts;
      if (ignoreScripts !== null) {
        if (ignoreScripts) this.do_ &= ~DO_RUN_SCRIPTS & 0xffff;
      }
      this.publishConfig.provenanceNpmrc = config.provenance;
      const minAgeMs = config.minimumReleaseAgeMs;
      if (minAgeMs !== null) this.minimumReleaseAgeMs = minAgeMs as number | null;
      const exclusions = config.minimumReleaseAgeExcludes;
      if (exclusions !== null) {
        const leaked = mappedList<Bytes, Bytes>(exclusions.all(), item => leakStatic(item));
        // Parked for the lifetime of the install command (config arena
        // equivalent), same as `leakStatic` above.
        this.minimumReleaseAgeExcludes = release<Pinned<Vec<[Bytes, VersionType<u64> | null]>>>(
          minimumReleaseAgeExcludesParse(leaked.all(), log),
        );
      }
      // `PnpmMatcher` is move-only; `config` is `&` here so the matchers
      // are taken by the owning caller (`PackageManager.init`) right
      // after `load()` returns. The runtime auto-install path never uses
      // the isolated linker, so it has nothing to transfer.
      const globalDir = config.globalDir;
      if (globalDir !== null) this.explicitGlobalDirectory = leakStatic(globalDir);
    }
    const val = env.get(letters("BUN_INSTALL_GLOBAL_STORE"));
    if (val !== null) {
      if (stringIsTruthy(val)) this.enable |= ENABLE_GLOBAL_VIRTUAL_STORE;
      else this.enable &= ~ENABLE_GLOBAL_VIRTUAL_STORE & 0xffff;
    }
    const prog = env.get(letters("BUN_INSTALL_PROGRESS"));
    const defaultDisableProgressBar =
      prog !== null ? isText(prog, "0") : env.isCi() ? true : stderrDescriptorType() !== OutputStreamDescriptor.Terminal;
    // The default registry from the config files, before the environment or `--registry`
    // replaces it.
    const configured = pinned(this.scope.clone());
    // technically, npm_config is case in-sensitive
    const bytess: Lasting<Bytes[]> = [REGISTRY_KEYS[0], REGISTRY_KEYS[1], REGISTRY_KEYS[2]];
    for (const registryKey of bytess) {
      const registry_ = env.get(registryKey);
      if (registry_ !== null) {
        // An unusable value fails when it's used. It never falls through to the next
        // layer.
        const registry = trim(registry_, letters(" \t\r\n"));
        if (registry.length !== 0) {
          const url = kept(registry);
          const scopeForRegistryUrl = this.scopeForRegistryUrl(NOTHING, this.scope, url, env);
          if (scopeForRegistryUrl instanceof ThrownInstallErrorError) return scopeForRegistryUrl;
          this.scope.become(scopeForRegistryUrl);
          break;
        }
      }
    }
    if (cli.registry.length !== 0) {
      const scopeForRegistryUrl = this.scopeForRegistryUrl(NOTHING, this.scope, cli.registry, env);
      if (scopeForRegistryUrl instanceof ThrownInstallErrorError) return scopeForRegistryUrl;
      this.scope.become(scopeForRegistryUrl);
      this.registryFromCommandLine = true;
    }
    // If the default registry was replaced, these scopes' credentials move to the new one only
    // when the default registry's own credentials do. Otherwise they stay with the old one.
    const follows = this.scope.urlHash === configured.urlHash || this.inheritsCredentials(configured, this.scope.url.url());
    const home = follows ? this.scope : configured;
    const home2 = kept(home.url.href);
    const atDefaultRegistryBytess = atDefaultRegistry.all();
    for (const [name, registry] of atDefaultRegistryBytess) {
      const base2 = pinned(registry.clone());
      const registry2 = pinned(
        new NpmRegistry(/* url */ kept(home2), base2.username, base2.password, base2.token, base2.auth, base2.declaredInNpmrc),
      );
      const hash = Scope.hash(name);
      const fromApi = Scope.fromApi(name, registry2, env);
      if (fromApi instanceof ThrownInstallErrorError) return fromApi;
      this.registries.put(hash, fromApi);
    }
    const bytess2: Lasting<Bytes[]> = [TOKEN_KEYS[0], TOKEN_KEYS[1], TOKEN_KEYS[2]];
    for (const tokenKey of bytess2) {
      const token = env.get(tokenKey);
      if (token !== null) {
        if (token.length !== 0) {
          const setTokenFromEnv = this.scope.setTokenFromEnv(tokenKey, token);
          if (setTokenFromEnv instanceof ThrownInstallErrorError) return setTokenFromEnv;
          break;
        }
      }
    }
    if (env.get(letters("BUN_CONFIG_YARN_LOCKFILE")) !== null) this.do_ |= DO_SAVE_YARN_LOCK;
    const retryCount = env.get(letters("BUN_CONFIG_HTTP_RETRY_COUNT"));
    if (retryCount !== null) {
      const int_ = caught((): u16 => parseInt(retryCount, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
      if (!(int_ instanceof ThrownParseIntError)) this.maxRetryCount = int_;
    }
    loadEnv(log, env);
    const bytess3: Lasting<[Bytes, u16][]> = [
      [letters("BUN_CONFIG_SKIP_SAVE_LOCKFILE"), DO_SAVE_LOCKFILE],
      [letters("BUN_CONFIG_SKIP_LOAD_LOCKFILE"), DO_LOAD_LOCKFILE],
      [letters("BUN_CONFIG_SKIP_INSTALL_PACKAGES"), DO_INSTALL_PACKAGES],
    ];
    for (const [key, flag] of bytess3) {
      const checkBool = env.get(key);
      if (checkBool !== null) {
        if (isText(checkBool, "0")) this.do_ |= flag;
        else this.do_ &= ~flag & 0xffff;
      }
    }
    const envLetters = env.get(letters("BUN_CONFIG_NO_VERIFY"));
    if (envLetters !== null && ((envLetters.length === 1 && envLetters[0] === ch("1")) || isText(envLetters, "true")))
      this.do_ &= ~DO_VERIFY_INTEGRITY & 0xffff;
    // Update should never read from manifest cache
    if (subcommand === Subcommand.Update) {
      this.enable &= ~ENABLE_MANIFEST_CACHE & 0xffff;
      this.enable &= ~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff;
    }
    if (cli.analyze) this.do_ |= DO_ANALYZE;
    else this.do_ &= ~DO_ANALYZE & 0xffff;
    if (cli.onlyMissing || cli.analyze) this.enable |= ENABLE_ONLY_MISSING;
    else this.enable &= ~ENABLE_ONLY_MISSING & 0xffff;
    if (cli.namesGroup && !cli.onlyMissing && !cli.analyze) this.enable |= ENABLE_MOVE_TO_GROUP;
    else this.enable &= ~ENABLE_MOVE_TO_GROUP & 0xffff;
    const cacheDir = cli.cacheDir;
    if (cacheDir !== null) this.cacheDirectory = cacheDir;
    if (cli.exact) this.enable |= ENABLE_EXACT_VERSIONS;
    if (cli.noSave) {
      this.do_ &= ~DO_SAVE_LOCKFILE & 0xffff;
      this.do_ &= ~DO_WRITE_PACKAGE_JSON & 0xffff;
    }
    if (cli.dryRun) this.dryRun = true;
    this.check_ = cli.check_;
    if (cli.noSummary || logLevelIsSilent(cli.logLevel)) this.do_ &= ~DO_SUMMARY & 0xffff;
    this.filterPatterns = cli.filters;
    this.addCatalog = cli.addCatalog;
    this.packDestination = cli.packDestination;
    this.packFilename = cli.packFilename;
    this.packGzipLevel = cli.packGzipLevel;
    this.jsonOutput = cli.jsonOutput;
    if (cli.noCache) {
      this.enable &= ~ENABLE_MANIFEST_CACHE & 0xffff;
      this.enable &= ~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff;
    }
    const omit = cli.omit;
    if (omit !== null) {
      // remote packages never install them (TODO: unless git with postinstalls)
      if (omit.dev) this.localPackageFeatures = this.localPackageFeatures.withDevDependencies(false);
      if (omit.optional) {
        this.localPackageFeatures = this.localPackageFeatures.withOptionalDependencies(false);
        this.remotePackageFeatures = this.remotePackageFeatures.withOptionalDependencies(false);
      }
      if (omit.peer) {
        this.localPackageFeatures = this.localPackageFeatures.withPeerDependencies(false);
        this.remotePackageFeatures = this.remotePackageFeatures.withPeerDependencies(false);
      }
    }
    if (cli.ignoreScripts) this.do_ &= ~DO_RUN_SCRIPTS & 0xffff;
    if (cli.trusted) this.do_ |= DO_TRUST_DEPENDENCIES_FROM_ARGS;
    const saveTextLockfile = cli.saveTextLockfile;
    if (saveTextLockfile !== null) this.saveTextLockfile = saveTextLockfile as boolean | null;
    const concurrentScripts = cli.concurrentScripts;
    if (concurrentScripts !== null) this.maxConcurrentLifecycleScripts = concurrentScripts;
    const minAgeMs = cli.minimumReleaseAgeMs;
    if (minAgeMs !== null) this.minimumReleaseAgeMs = minAgeMs as number | null;
    if (cli.minimumReleaseAgeExcludes.length !== 0) {
      const minimumReleaseAgeExcludes = cli.minimumReleaseAgeExcludes;
      const entries = pinned(new Vec<Bytes>());
      for (const part of minimumReleaseAgeExcludes) {
        const iterator = split(part, letters(","));
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          const rest = trimAscii(next);
          if (rest.length === 0) continue;
          entries.push(rest);
        }
      }
      this.minimumReleaseAgeExcludes = release<Pinned<Vec<[Bytes, VersionType<u64> | null]>>>(
        minimumReleaseAgeExcludesParse(entries.all(), log),
      );
    }
    this.lockfileOnly = cli.lockfileOnly;
    if (cli.lockfileOnly) this.do_ &= ~DO_PREFETCH_RESOLVED_TARBALLS & 0xffff;
    const nodeLinker = cli.nodeLinker;
    if (nodeLinker !== null) this.nodeLinker = nodeLinker;
    this.logLevel = defaultDisableProgressBar || cli.noProgress ? logLevelWithoutProgress(cli.logLevel) : cli.logLevel;
    if (logLevelIsSilent(cli.logLevel)) {
      log.level = Level.Err;
      DEFAULT_LOG_LEVEL.value = Level.Err;
    }
    setVerboseInstall(logLevelIsVerbose(cli.logLevel));
    if (cli.noVerify) this.do_ &= ~DO_VERIFY_INTEGRITY & 0xffff;
    if (cli.offline) this.offline = OfflineMode.Offline;
    else if (cli.preferOffline && this.offline === OfflineMode.Online) this.offline = OfflineMode.PreferOffline;
    if (cli.yarn) this.do_ |= DO_SAVE_YARN_LOCK;
    const backend = cli.backend;
    if (backend !== null) {
      // There's a single writer: the main thread, while it loads the CLI options.
      int(swapWord(SUPPORTED_METHOD, u64(backend)) & 255n);
    }
    this.cpu = cli.cpu ?? ARCHITECTURE_CURRENT;
    this.os = cli.os ?? OPERATING_SYSTEM_CURRENT;
    this.libc = cli.libc ?? LIBC_CURRENT;
    if (cli.latest) this.do_ |= DO_UPDATE_TO_LATEST;
    else this.do_ &= ~DO_UPDATE_TO_LATEST & 0xffff;
    if (cli.recursive) this.do_ |= DO_RECURSIVE;
    else this.do_ &= ~DO_RECURSIVE & 0xffff;
    // The only depth `bun update` accepts is 0.
    if (subcommand === Subcommand.Update && cli.depth !== null) this.do_ |= DO_UPDATE_DIRECT_ONLY;
    else this.do_ &= ~DO_UPDATE_DIRECT_ONLY & 0xffff;
    if (cli.positionals.length !== 0) this.positionals = cli.positionals;
    if (cli.production) {
      this.localPackageFeatures = this.localPackageFeatures.withDevDependencies(false);
      this.enable |= ENABLE_FAIL_EARLY;
      this.enable |= ENABLE_FROZEN_LOCKFILE;
    }
    if (cli.frozenLockfile) this.enable |= ENABLE_FROZEN_LOCKFILE;
    if (cli.force) {
      this.enable &= ~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff;
      this.enable |= ENABLE_FORCE_INSTALL;
      this.enable |= ENABLE_FORCE_SAVE_LOCKFILE;
    }
    this.update = cli.dependencyGroup;
    const patch = cli.patch;
    switch (patch.kind) {
      case PatchOptsKind.Nothing:
        break;
      case PatchOptsKind.Patch:
        this.patchFeatures = { kind: PatchFeaturesKind.Patch } as PatchFeatures;
        break;
      case PatchOptsKind.Commit:
        this.patchFeatures = { kind: PatchFeaturesKind.Commit, patchesDir: patch.patchesDir } as PatchFeatures;
        break;
    }
    const cliAccess = cli.publishConfig.access;
    if (cliAccess !== null) this.publishConfig.access = cliAccess as Access | null;
    if (cli.publishConfig.tag.length !== 0) this.publishConfig.tag = cli.publishConfig.tag;
    if (cli.publishConfig.otp.length !== 0) this.publishConfig.otp = cli.publishConfig.otp;
    const authType = cli.publishConfig.authType;
    if (authType !== null) this.publishConfig.authType = authType as AuthType | null;
    this.publishConfig.tolerateRepublish = cli.tolerateRepublish;
    this.publishConfig.provenanceFlag = cli.publishConfig.provenanceFlag;
    // `--ca` / `--cafile` replace the config file's `ca` + `cafile` as a whole.
    if (cli.ca.length !== 0 || cli.caFileName.length !== 0) {
      this.ca = mappedList<Bytes, Bytes>(cli.ca, item => kept(item)).all();
      this.caFileName = cli.caFileName;
    }
    // `bun pm version` command options
    this.gitTagVersion = !cli.noGitTagVersion;
    this.allowSameVersion = cli.allowSameVersion;
    this.preid = cli.preid;
    this.message = cli.message;
    this.force = cli.force;
    // `bun pm why` command options
    this.topOnly = cli.topOnly;
    this.depth = cli.depth;
    // If the lockfile is frozen, don't save it to disk.
    if ((this.enable & ENABLE_FROZEN_LOCKFILE) === ENABLE_FROZEN_LOCKFILE) {
      this.do_ &= ~DO_SAVE_LOCKFILE & 0xffff;
      this.enable &= ~ENABLE_FORCE_SAVE_LOCKFILE & 0xffff;
    }
    if (this.dryRun) this.do_ &= ~(DO_INSTALL_PACKAGES | DO_WRITE_PACKAGE_JSON | DO_SAVE_LOCKFILE | DO_SAVE_YARN_LOCK) & 0xffff;
    // After every source of a registry URL was applied.
    if (this.urlAuth.length !== 0) {
      const scopes: Lasting<Pinned<Scope>[]> = [this.scope];
      const iterator = pinned(this.registries.valuesMut());
      for (const scope of scopes) fillScopeFromUrlAuth(this.urlAuth.all(), scope);
      for (let scope = iterator.next(); scope !== null; scope = iterator.next()) fillScopeFromUrlAuth(this.urlAuth.all(), scope);
    }
    // moved from `defer { ... }` after scope assignment (see note above).
    this.didOverrideDefaultScope = this.scope.urlHash !== DEFAULT_URL_HASH.deref_2();
    // The manifest cache is the data source for --prefer-offline/--offline; keep it on
    // even where it is otherwise bypassed (`bun update`, `--no-cache`, `--force`).
    if (this.offline !== OfflineMode.Online) this.enable |= ENABLE_MANIFEST_CACHE;
    // Prefetching resolved tarballs is a latency optimisation for downloads; under
    // --offline there is nothing to download and the install phase reports misses.
    if (this.offline === OfflineMode.Offline) this.do_ &= ~DO_PREFETCH_RESOLVED_TARBALLS & 0xffff;
    // `0` means no gate. It's cleared because `isSome()` makes Bun request the full registry
    // document for every package.
    const minimumReleaseAgeMs = this.minimumReleaseAgeMs;
    this.minimumReleaseAgeMs = minimumReleaseAgeMs !== null && minimumReleaseAgeMs > 0 ? minimumReleaseAgeMs : null;
    return true;
  }
}

const OUT: Bytes = kept(letters("node_modules/.bin\u0000"));

export const Z: Bytes = zStrFromSliceWithNul(OUT);

export const enum PatchFeaturesKind {
  Nothing,
  Patch,
  Commit,
}
export type PatchFeatures =
  | { readonly kind: PatchFeaturesKind.Nothing }
  | { readonly kind: PatchFeaturesKind.Patch }
  | { readonly kind: PatchFeaturesKind.Commit; readonly patchesDir: Bytes };

export class PublishConfig implements Value {
  constructor(
    public access: Access | null,
    public tag: Bytes,
    public otp: Bytes,
    public authType: AuthType | null,
    public tolerateRepublish: boolean,
    public provenanceFlag: boolean | null,
    public provenanceNpmrc: boolean | null,
  ) {}

  copy(): PublishConfig {
    return new PublishConfig(
      this.access,
      this.tag,
      this.otp,
      this.authType,
      this.tolerateRepublish,
      this.provenanceFlag,
      this.provenanceNpmrc,
    );
  }

  moved(): PublishConfig {
    return new PublishConfig(
      this.access,
      this.tag,
      this.otp,
      this.authType,
      this.tolerateRepublish,
      this.provenanceFlag,
      this.provenanceNpmrc,
    );
  }

  become(this: Pinned<PublishConfig>, other: PublishConfig): void {
    this.access = other.access;
    this.tag = other.tag;
    this.otp = other.otp;
    this.authType = other.authType;
    this.tolerateRepublish = other.tolerateRepublish;
    this.provenanceFlag = other.provenanceFlag;
    this.provenanceNpmrc = other.provenanceNpmrc;
  }

  static default(): PublishConfig {
    "use inline";
    return new PublishConfig(
      /* access */ null,
      /* tag */ NOTHING,
      /* otp */ NOTHING,
      /* authType */ null,
      /* tolerateRepublish */ false,
      /* provenanceFlag */ null,
      /* provenanceNpmrc */ null,
    );
  }
}

export const enum Access {
  Public,
  Restricted,
}

export function accessFromStr(str: Bytes): Access | null {
  "use inline";
  if (isText(str, "public")) return Access.Public;
  if (isText(str, "restricted")) return Access.Restricted;
  return null;
}

/**
 * Lower-case tag name as written into the
 * publish JSON body and summary output.
 */
export function accessAsStr(self: Access): string {
  "use inline";
  if (self === Access.Public) return "public";
  return "restricted";
}

export const enum AuthType {
  Legacy,
  Web,
}

export function authTypeFromStr(str: Bytes): AuthType | null {
  "use inline";
  if (isText(str, "legacy")) return AuthType.Legacy;
  if (isText(str, "web")) return AuthType.Web;
  return null;
}

/**
 * Lower-case tag name as used by
 * `npm-auth-type` header in `npm.whoami`.
 */
export function authTypeAsStr(self: AuthType): string {
  "use inline";
  if (self === AuthType.Legacy) return "legacy";
  return "web";
}

/** `.npmrc`'s credentials for the URL of `scope` yield to bunfig.toml, the environment and flags. */
function fillScopeFromUrlAuth(urlAuth: Lasting<UrlAuth[]>, scope: Pinned<Scope>): void {
  const own = UrlAuth.findEntry(urlAuth, scope.url.url());
  scope.urlAuthKey = own !== null ? kept(own.key) : null;
  if (own !== null && (!scope.hasCredentials() || scope.declaredInNpmrc)) scope.copyCredentialsFrom(own.credentials);
}

/** Same scheme, host and effective port (some registries spell out `:443` in `dist.tarball`). */
function sameOrigin(url: Pinned<URL>, base: Pinned<URL>): boolean {
  "use inline";
  return (
    base.hostname.length !== 0 &&
    eqIgnoreAsciiCase(url.protocol, base.protocol) &&
    eqIgnoreAsciiCase(url.hostname, base.hostname) &&
    url.getPortAuto() === base.getPortAuto()
  );
}

const DO_ANALYZE: Do = 1 << 11;

export const DO_INSTALL_PACKAGES: Do = 1 << 2;

const DO_LOAD_LOCKFILE: Do = 1 << 1;

export const DO_PREFETCH_RESOLVED_TARBALLS: Do = 1 << 13;

const DO_PRINT_META_HASH_STRING: Do = 1 << 6;

const DO_RECURSIVE: Do = 1 << 12;

export const DO_RUN_SCRIPTS: Do = 1 << 4;

export const DO_SAVE_LOCKFILE: Do = 1 << 0;

export const DO_SAVE_YARN_LOCK: Do = 1 << 5;

export const DO_SUMMARY: Do = 1 << 8;

export const DO_TRUST_DEPENDENCIES_FROM_ARGS: Do = 1 << 9;

/**
 * `bun update --depth 0`: only the dependencies of the root and of workspaces are
 * re-resolved.
 */
const DO_UPDATE_DIRECT_ONLY: Do = 1 << 14;

export const DO_UPDATE_TO_LATEST: Do = 1 << 10;

export const DO_VERIFY_INTEGRITY: Do = 1 << 7;

export const DO_WRITE_PACKAGE_JSON: Do = 1 << 3;

export const ENABLE_CACHE: Enable = 1 << 2;

const ENABLE_EXACT_VERSIONS: Enable = 1 << 7;

const ENABLE_FAIL_EARLY: Enable = 1 << 3;

const ENABLE_FORCE_INSTALL: Enable = 1 << 6;

export const ENABLE_FORCE_SAVE_LOCKFILE: Enable = 1 << 5;

export const ENABLE_FROZEN_LOCKFILE: Enable = 1 << 4;

/**
 * Isolated linker only: materialize package entries once into a shared
 * `<cache>/links/` directory and symlink `node_modules/.bun/<pkg>` into
 * it, instead of clonefiling every package into every project on every
 * install. Off by default; set BUN_INSTALL_GLOBAL_STORE=1 or
 * `install.globalStore = true` in bunfig to enable.
 */
const ENABLE_GLOBAL_VIRTUAL_STORE: Enable = 1 << 9;

export const ENABLE_MANIFEST_CACHE: Enable = 1 << 0;

export const ENABLE_MANIFEST_CACHE_CONTROL: Enable = 1 << 1;

/** `bun add` was given a group, so an entry that's in another group moves into it. */
export const ENABLE_MOVE_TO_GROUP: Enable = 1 << 10;

const ENABLE_ONLY_MISSING: Enable = 1 << 8;

/**
 * The settings that a `publishConfig` changes. `bun publish --recursive` restores them between
 * packages.
 */
export class PublishTarget implements Value {
  constructor(
    readonly publishConfig: Inline<Pinned<PublishConfig>>,
    readonly defaultScope: Inline<Pinned<Scope>>,
    readonly didOverrideDefaultScope: boolean,
    /** The `registries` entry of the package's own scope, for a scoped name. */
    readonly packageScope: [u64, Pinned<Scope> | null] | null,
  ) {}
}

/**
 * Returns `publishConfig[key]` as an http(s) URL. Any other value is an error, so that nothing is
 * published to the wrong place.
 */
function publishConfigRegistry(config: Expr, key: Bytes): Bytes | null {
  const value = config.get(key);
  if (value === null) return null;
  const url = value.asStringCloned();
  if (url !== null && (startsWithText(url, "https://") || startsWithText(url, "http://"))) return url;
  const got = url !== null ? `: ${displayed(quote(bytesNear(displayed(redactedNpmUrl(url)))))}` : "";
  errGeneric("invalid `{}` value in `publishConfig`{}, expected a URL starting with 'https://' or 'http://'", [asUtf8(key), got]);
  crash();
}

export const enum LogLevel {
  Default,
  Verbose,
  Silent,
  Quiet,
  DefaultNoProgress,
  VerboseNoProgress,
}

export function logLevelIsVerbose(self: LogLevel): boolean {
  "use inline";
  if (self === LogLevel.VerboseNoProgress || self === LogLevel.Verbose) return true;
  return false;
}

export function logLevelIsSilent(self: LogLevel): boolean {
  "use inline";
  if (self === LogLevel.Silent) return true;
  return false;
}

export function logLevelShowProgress(self: LogLevel): boolean {
  "use inline";
  if (self === LogLevel.Default || self === LogLevel.Verbose) return true;
  return false;
}

function logLevelWithoutProgress(self: LogLevel): LogLevel {
  "use inline";
  if (self === LogLevel.Default) return LogLevel.DefaultNoProgress;
  if (self === LogLevel.Verbose) return LogLevel.VerboseNoProgress;
  return self;
}

function makeOpenDir(path: Bytes): Fd | ThrownInstallErrorError {
  let kept: Pinned<Dir> | null = null;
  try {
    try {
      const made = Dir.cwd();
      kept = made;
      const openPath = made.makeOpenPath(path, OpenDirOptions.default());
      const f = (d: Pinned<Dir>): Fd => {
        return d.intoRaw();
      };
      return f(openPath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  } finally {
    if (kept !== null) kept.drop();
  }
}

/** Opens `<dir>/<subdir>`. `dir` comes from the environment and can have any length. */
function makeOpenDirUnder(dir: Bytes, subdir: Bytes): Fd | ThrownInstallErrorError {
  let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>>;
  try {
    genericPath = GenericPath.resolve([dir, subdir]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    return new ThrownInstallErrorError(errorFrom_391());
  }
  const result = makeOpenDir(genericPath.asSlice());
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

/** `null` for a relative value, which would let the working directory choose. */
function usable(dir: Bytes): Bytes | null {
  "use inline";
  const dir2 = directoryFromEnv(dir);
  return isAbsolute(dir2) ? dir2 : null;
}

/** Bun creates names below it, so what exists cannot decide what a `\` means. */
export function directoryFromEnv(dir: Bytes): Bytes {
  return expandHome(cowDeref_U8s(fromPortableRooted(dir)));
}

export function openGlobalDir(explicitGlobalDir: Bytes): Fd | ThrownInstallErrorError {
  const homeDir = BUN_INSTALL_GLOBAL_DIR.get();
  if (homeDir !== null) {
    const result = makeOpenDir(expandHome(homeDir));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  if (explicitGlobalDir.length !== 0) {
    const result = makeOpenDir(explicitGlobalDir);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  const homeDir2 = BUN_INSTALL.getNotEmpty();
  if (homeDir2 !== null) {
    const homeDir = usable(homeDir2);
    if (homeDir === null) return new ThrownInstallErrorError({ kind: ErrorKind.RelativeBunInstall });
    const result = makeOpenDirUnder(homeDir, letters("install/global"));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  const dir = XDG_CACHE_HOME.get();
  const bytes = dir !== null ? usable(dir) : null;
  let bytes2: Bytes | null;
  if (bytes !== null) {
    bytes2 = bytes;
  } else {
    const dir = HOME.get();
    bytes2 = dir !== null ? usable(dir) : null;
  }
  if (bytes2 !== null) {
    const homeDir = bytes2;
    const result = makeOpenDirUnder(homeDir, letters(".bun/install/global"));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  return new ThrownInstallErrorError({ kind: ErrorKind.NoGlobalDirectoryFound });
}

export function openGlobalBinDir(opts_: Pinned<BunInstall> | null): Fd | ThrownInstallErrorError {
  const homeDir = BUN_INSTALL_BIN.get();
  if (homeDir !== null) {
    const result = makeOpenDir(expandHome(homeDir));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  const bytes = opts_ !== null ? opts_.globalBinDir : null;
  if (bytes !== null && bytes.length !== 0) {
    const homeDir = bytes;
    const result = makeOpenDir(homeDir);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  const homeDir2 = BUN_INSTALL.getNotEmpty();
  if (homeDir2 !== null) {
    const homeDir = usable(homeDir2);
    if (homeDir === null) return new ThrownInstallErrorError({ kind: ErrorKind.RelativeBunInstall });
    const result = makeOpenDirUnder(homeDir, letters("bin"));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  const dir = XDG_CACHE_HOME.get();
  const bytes2 = dir !== null ? usable(dir) : null;
  let bytes3: Bytes | null;
  if (bytes2 !== null) {
    bytes3 = bytes2;
  } else {
    const dir = HOME.get();
    bytes3 = dir !== null ? usable(dir) : null;
  }
  if (bytes3 !== null) {
    const homeDir = bytes3;
    const result = makeOpenDirUnder(homeDir, letters(".bun/bin"));
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  return new ThrownInstallErrorError({ kind: ErrorKind.MissingGlobalBinDirectoryTrySettingBUNINSTALL });
}

function leakStatic(s: Bytes): Bytes {
  "use inline";
  const buffer = pinned(Buf.of(s));
  return release<Bytes>(buffer.bytes());
}

/**
 * Expands a leading `~/` in a path from an environment variable, because the shell often has not
 * done so. A relative path is returned unchanged.
 */
export function expandHome(path: Bytes): Bytes {
  return BunInstall.resolvePath(NOTHING, path);
}

const REGISTRY_KEYS: [Bytes, Bytes, Bytes] = [
  letters("BUN_CONFIG_REGISTRY"),
  letters("NPM_CONFIG_REGISTRY"),
  letters("npm_config_registry"),
];

const TOKEN_KEYS: [Bytes, Bytes, Bytes] = [letters("BUN_CONFIG_TOKEN"), letters("NPM_CONFIG_TOKEN"), letters("npm_config_token")];

export function doDefault(): Do {
  "use inline";
  return (
    DO_SAVE_LOCKFILE |
    DO_LOAD_LOCKFILE |
    DO_INSTALL_PACKAGES |
    DO_WRITE_PACKAGE_JSON |
    DO_RUN_SCRIPTS |
    DO_VERIFY_INTEGRITY |
    DO_SUMMARY |
    DO_PREFETCH_RESOLVED_TARBALLS
  );
}

export function enableDefault(): Enable {
  return ENABLE_MANIFEST_CACHE | ENABLE_MANIFEST_CACHE_CONTROL | ENABLE_CACHE;
}

export function doSaveLockfile(self: Do): boolean {
  return (self & DO_SAVE_LOCKFILE) !== 0;
}

export function doLoadLockfile(self: Do): boolean {
  return (self & DO_LOAD_LOCKFILE) !== 0;
}

export function doInstallPackages(self: Do): boolean {
  return (self & DO_INSTALL_PACKAGES) !== 0;
}

export function doRunScripts(self: Do): boolean {
  return (self & DO_RUN_SCRIPTS) !== 0;
}

export function doSaveYarnLock(self: Do): boolean {
  return (self & DO_SAVE_YARN_LOCK) !== 0;
}

export function doPrintMetaHashString(self: Do): boolean {
  return (self & DO_PRINT_META_HASH_STRING) !== 0;
}

export function doSummary(self: Do): boolean {
  return (self & DO_SUMMARY) !== 0;
}

export function doTrustDependenciesFromArgs(self: Do): boolean {
  return (self & DO_TRUST_DEPENDENCIES_FROM_ARGS) !== 0;
}

export function doUpdateToLatest(self: Do): boolean {
  return (self & DO_UPDATE_TO_LATEST) !== 0;
}

export function doRecursive(self: Do): boolean {
  return (self & DO_RECURSIVE) !== 0;
}

export function doUpdateDirectOnly(self: Do): boolean {
  return (self & DO_UPDATE_DIRECT_ONLY) !== 0;
}

export function enableManifestCache(self: Enable): boolean {
  return (self & ENABLE_MANIFEST_CACHE) !== 0;
}

export function enableManifestCacheControl(self: Enable): boolean {
  return (self & ENABLE_MANIFEST_CACHE_CONTROL) !== 0;
}

export function enableFailEarly(self: Enable): boolean {
  return (self & ENABLE_FAIL_EARLY) !== 0;
}

export function enableFrozenLockfile(self: Enable): boolean {
  return (self & ENABLE_FROZEN_LOCKFILE) !== 0;
}

export function enableForceSaveLockfile(self: Enable): boolean {
  return (self & ENABLE_FORCE_SAVE_LOCKFILE) !== 0;
}

export function enableForceInstall(self: Enable): boolean {
  return (self & ENABLE_FORCE_INSTALL) !== 0;
}

export function enableExactVersions(self: Enable): boolean {
  return (self & ENABLE_EXACT_VERSIONS) !== 0;
}

export function enableOnlyMissing(self: Enable): boolean {
  return (self & ENABLE_ONLY_MISSING) !== 0;
}

export function enableGlobalVirtualStore(self: Enable): boolean {
  return (self & ENABLE_GLOBAL_VIRTUAL_STORE) !== 0;
}
