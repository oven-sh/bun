"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept } from "../../rust/bytes.ts";
import { Ptr } from "../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { LOADER_IS_LOADER } from "../ahead.ts";
import { HOME } from "../bun-core/env-var.ts";
import { containsAny } from "../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES, encode, encodeLen, zStrLen } from "../bun-core/util.ts";
import { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { DotEnvBehavior } from "../dotenv/env-loader.ts";
import type { NodeLinker, PnpmMatcher } from "../install-types/node-linker.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { fromPortableRooted, isSep } from "../paths/portable.ts";
import { URL, percentEncodingDecodeLenientAlloc } from "../url/index.ts";

export class ToExactOfBunInstall extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): boolean | null {
    return this.it.exact;
  }

  set(x: boolean | null): void {
    this.it.exact = x;
  }
}

export class ToHoistOfBunInstall extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): boolean | null {
    return this.it.hoist;
  }

  set(x: boolean | null): void {
    this.it.hoist = x;
  }
}

export class ToHoistPatternOfBunInstall extends Ptr<PnpmMatcher | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): PnpmMatcher | null {
    return this.it.hoistPattern;
  }

  set(x: PnpmMatcher | null): void {
    this.it.hoistPattern = x;
  }
}

export class ToIgnoreScriptsOfBunInstall extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): boolean | null {
    return this.it.ignoreScripts;
  }

  set(x: boolean | null): void {
    this.it.ignoreScripts = x;
  }
}

export class ToLinkWorkspacePackagesOfBunInstall extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): boolean | null {
    return this.it.linkWorkspacePackages;
  }

  set(x: boolean | null): void {
    this.it.linkWorkspacePackages = x;
  }
}

export class ToPasswordOfNpmRegistry extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<NpmRegistry>) {
    super();
  }

  get(): Bytes {
    return this.it.password;
  }

  set(x: Bytes): void {
    this.it.password = x;
  }
}

export class ToProvenanceOfBunInstall extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): boolean | null {
    return this.it.provenance;
  }

  set(x: boolean | null): void {
    this.it.provenance = x;
  }
}

export class ToPublicHoistPatternOfBunInstall extends Ptr<PnpmMatcher | null> {
  constructor(private readonly it: Pinned<BunInstall>) {
    super();
  }

  get(): PnpmMatcher | null {
    return this.it.publicHoistPattern;
  }

  set(x: PnpmMatcher | null): void {
    this.it.publicHoistPattern = x;
  }
}

export class ToTokenOfNpmRegistry extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<NpmRegistry>) {
    super();
  }

  get(): Bytes {
    return this.it.token;
  }

  set(x: Bytes): void {
    this.it.token = x;
  }
}

export class ToUsernameOfNpmRegistry extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<NpmRegistry>) {
    super();
  }

  get(): Bytes {
    return this.it.username;
  }

  set(x: Bytes): void {
    this.it.username = x;
  }
}

export function loaderISLOADER(): boolean {
  return LOADER_IS_LOADER;
}

export const enum MessageLevel {
  _none,
  Err,
  Warn,
  Note,
  Info,
  Debug,
}

export const enum UnhandledRejections {
  Strict,
  Throw,
  Warn,
  None,
  WarnWithErrorCode,
  Bun,
}

/**
 * The CLI/bunfig-populated option bag that `BundleOptions.fromApi`
 * projects into bundler options.
 *
 * `Default` is all-zero: every Option `null`, every slice empty, every
 * scalar `0`/`false`.
 *
 * LIFECYCLE: `BundleOptions.fromApi` parks this in an `Arc` whose final ref
 * lives on the process-lifetime `Transpiler` (LSan-rooted in build_command.rs).
 */
export class TransformOptions implements Value {
  constructor(
    /** jsx */
    public jsx: Pinned<Jsx> | null,
    /** tsconfig_override */
    public tsconfigOverride: Bytes | null,
    /** origin */
    public origin: Bytes | null,
    /** absolute_working_dir */
    public absoluteWorkingDir: Bytes | null,
    /** define */
    public define: Pinned<StringMap> | null,
    /** drop */
    readonly drop: Inline<Pinned<Vec<Bytes>>>,
    /** feature_flags — DCE via `import { feature } from "bun:bundle"` */
    readonly featureFlags: Inline<Pinned<Vec<Bytes>>>,
    /** preserve_symlinks */
    public preserveSymlinks: boolean | null,
    /** entry_points */
    readonly entryPoints: Inline<Pinned<Vec<Bytes>>>,
    /** output_dir */
    public outputDir: Bytes | null,
    /** external */
    readonly external: Inline<Pinned<Vec<Bytes>>>,
    /** loaders */
    public loaders: Pinned<LoaderMap> | null,
    /** main_fields */
    readonly mainFields: Inline<Pinned<Vec<Bytes>>>,
    /** target */
    public target: Target | null,
    /** env_files */
    readonly envFiles: Inline<Pinned<Vec<Bytes>>>,
    /** disable_default_env_files */
    public disableDefaultEnvFiles: boolean,
    /** extension_order */
    readonly extensionOrder: Inline<Pinned<Vec<Bytes>>>,
    /** port */
    public port: u16 | null,
    /** logLevel */
    public logLevel: MessageLevel | null,
    /** source_map */
    public sourceMap: SourceMapMode | null,
    /** conditions */
    readonly conditions: Inline<Pinned<Vec<Bytes>>>,
    /** packages */
    public packages: PackagesMode | null,
    /** ignore_dce_annotations */
    public ignoreDceAnnotations: boolean,
    /** e.g. `[serve.static] plugins = ["tailwindcss"]` */
    public servePlugins: Pinned<Vec<Bytes>> | null,
    public serveMinifySyntax: boolean | null,
    public serveMinifyWhitespace: boolean | null,
    public serveMinifyIdentifiers: boolean | null,
    public serveEnvBehavior: DotEnvBehavior,
    public serveEnvPrefix: Bytes | null,
    public serveSplitting: boolean,
    public servePublicPath: Bytes | null,
    public serveHmr: boolean | null,
    public serveDefine: Pinned<StringMap> | null,
    public serveSourcemap: SourceMapMode | null,
    /** from `--no-addons`. `null` == `true`. */
    public allowAddons: boolean | null,
    /** from `--no-ffi-cc`. `null` == `true`. */
    public allowFfiCc: boolean | null,
    public bunfigPath: Bytes,
  ) {}

  moved(): TransformOptions {
    return new TransformOptions(
      this.jsx,
      this.tsconfigOverride,
      this.origin,
      this.absoluteWorkingDir,
      this.define,
      this.drop.moved(),
      this.featureFlags.moved(),
      this.preserveSymlinks,
      this.entryPoints.moved(),
      this.outputDir,
      this.external.moved(),
      this.loaders,
      this.mainFields.moved(),
      this.target,
      this.envFiles.moved(),
      this.disableDefaultEnvFiles,
      this.extensionOrder.moved(),
      this.port,
      this.logLevel,
      this.sourceMap,
      this.conditions.moved(),
      this.packages,
      this.ignoreDceAnnotations,
      this.servePlugins,
      this.serveMinifySyntax,
      this.serveMinifyWhitespace,
      this.serveMinifyIdentifiers,
      this.serveEnvBehavior,
      this.serveEnvPrefix,
      this.serveSplitting,
      this.servePublicPath,
      this.serveHmr,
      this.serveDefine,
      this.serveSourcemap,
      this.allowAddons,
      this.allowFfiCc,
      this.bunfigPath,
    );
  }

  become(this: Pinned<TransformOptions>, other: TransformOptions): void {
    this.jsx = other.jsx;
    this.tsconfigOverride = other.tsconfigOverride;
    this.origin = other.origin;
    this.absoluteWorkingDir = other.absoluteWorkingDir;
    this.define = other.define;
    this.drop.become(other.drop);
    this.featureFlags.become(other.featureFlags);
    this.preserveSymlinks = other.preserveSymlinks;
    this.entryPoints.become(other.entryPoints);
    this.outputDir = other.outputDir;
    this.external.become(other.external);
    this.loaders = other.loaders;
    this.mainFields.become(other.mainFields);
    this.target = other.target;
    this.envFiles.become(other.envFiles);
    this.disableDefaultEnvFiles = other.disableDefaultEnvFiles;
    this.extensionOrder.become(other.extensionOrder);
    this.port = other.port;
    this.logLevel = other.logLevel;
    this.sourceMap = other.sourceMap;
    this.conditions.become(other.conditions);
    this.packages = other.packages;
    this.ignoreDceAnnotations = other.ignoreDceAnnotations;
    this.servePlugins = other.servePlugins;
    this.serveMinifySyntax = other.serveMinifySyntax;
    this.serveMinifyWhitespace = other.serveMinifyWhitespace;
    this.serveMinifyIdentifiers = other.serveMinifyIdentifiers;
    this.serveEnvBehavior = other.serveEnvBehavior;
    this.serveEnvPrefix = other.serveEnvPrefix;
    this.serveSplitting = other.serveSplitting;
    this.servePublicPath = other.servePublicPath;
    this.serveHmr = other.serveHmr;
    this.serveDefine = other.serveDefine;
    this.serveSourcemap = other.serveSourcemap;
    this.allowAddons = other.allowAddons;
    this.allowFfiCc = other.allowFfiCc;
    this.bunfigPath = other.bunfigPath;
  }

  clone(this: Pinned<TransformOptions>): TransformOptions {
    const jsx = this.jsx;
    const tsconfigOverride = this.tsconfigOverride;
    const origin = this.origin;
    const absoluteWorkingDir = this.absoluteWorkingDir;
    const define = this.define;
    const outputDir = this.outputDir;
    const loaders = this.loaders;
    const servePlugins = this.servePlugins;
    const serveEnvPrefix = this.serveEnvPrefix;
    const servePublicPath = this.servePublicPath;
    const serveDefine = this.serveDefine;
    return new TransformOptions(
      jsx !== null ? jsx.clone() : null,
      tsconfigOverride !== null ? kept(tsconfigOverride) : null,
      origin !== null ? kept(origin) : null,
      absoluteWorkingDir !== null ? kept(absoluteWorkingDir) : null,
      define !== null ? define.clone() : null,
      vecOf(this.drop.all().map(x => kept(x))),
      vecOf(this.featureFlags.all().map(x => kept(x))),
      this.preserveSymlinks,
      vecOf(this.entryPoints.all().map(x => kept(x))),
      outputDir !== null ? kept(outputDir) : null,
      vecOf(this.external.all().map(x => kept(x))),
      loaders !== null ? loaders.clone() : null,
      vecOf(this.mainFields.all().map(x => kept(x))),
      this.target,
      vecOf(this.envFiles.all().map(x => kept(x))),
      this.disableDefaultEnvFiles,
      vecOf(this.extensionOrder.all().map(x => kept(x))),
      this.port,
      this.logLevel,
      this.sourceMap,
      vecOf(this.conditions.all().map(x => kept(x))),
      this.packages,
      this.ignoreDceAnnotations,
      servePlugins !== null ? vecOf(servePlugins.all().map(x => kept(x))) : null,
      this.serveMinifySyntax,
      this.serveMinifyWhitespace,
      this.serveMinifyIdentifiers,
      this.serveEnvBehavior,
      serveEnvPrefix !== null ? kept(serveEnvPrefix) : null,
      this.serveSplitting,
      servePublicPath !== null ? kept(servePublicPath) : null,
      this.serveHmr,
      serveDefine !== null ? serveDefine.clone() : null,
      this.serveSourcemap,
      this.allowAddons,
      this.allowFfiCc,
      kept(this.bunfigPath),
    );
  }

  static default(): Pinned<TransformOptions> {
    "use inline";
    return new TransformOptions(
      /* jsx */ null,
      /* tsconfigOverride */ null,
      /* origin */ null,
      /* absoluteWorkingDir */ null,
      /* define */ null,
      /* drop */ new Vec<Bytes>(),
      /* featureFlags */ new Vec<Bytes>(),
      /* preserveSymlinks */ null,
      /* entryPoints */ new Vec<Bytes>(),
      /* outputDir */ null,
      /* external */ new Vec<Bytes>(),
      /* loaders */ null,
      /* mainFields */ new Vec<Bytes>(),
      /* target */ null,
      /* envFiles */ new Vec<Bytes>(),
      /* disableDefaultEnvFiles */ false,
      /* extensionOrder */ new Vec<Bytes>(),
      /* port */ null,
      /* logLevel */ null,
      /* sourceMap */ null,
      /* conditions */ new Vec<Bytes>(),
      /* packages */ null,
      /* ignoreDceAnnotations */ false,
      /* servePlugins */ null,
      /* serveMinifySyntax */ null,
      /* serveMinifyWhitespace */ null,
      /* serveMinifyIdentifiers */ null,
      /* serveEnvBehavior */ DotEnvBehavior._none,
      /* serveEnvPrefix */ null,
      /* serveSplitting */ false,
      /* servePublicPath */ null,
      /* serveHmr */ null,
      /* serveDefine */ null,
      /* serveSourcemap */ null,
      /* allowAddons */ null,
      /* allowFfiCc */ null,
      /* bunfigPath */ NOTHING,
    );
  }
}

const VALUES_UNHANDLED_REJECTIONS_MAP: [
  UnhandledRejections,
  UnhandledRejections,
  UnhandledRejections,
  UnhandledRejections,
  UnhandledRejections,
] = [
  UnhandledRejections.Strict,
  UnhandledRejections.Throw,
  UnhandledRejections.Warn,
  UnhandledRejections.None,
  UnhandledRejections.WarnWithErrorCode,
];

export function unhandledrejectionsmapGet(key: Bytes): UnhandledRejections | null {
  const all: Lasting<UnhandledRejections[]> = [
    VALUES_UNHANDLED_REJECTIONS_MAP[0],
    VALUES_UNHANDLED_REJECTIONS_MAP[1],
    VALUES_UNHANDLED_REJECTIONS_MAP[2],
    VALUES_UNHANDLED_REJECTIONS_MAP[3],
    VALUES_UNHANDLED_REJECTIONS_MAP[4],
  ];
  const at = unhandledrejectionsmapKeyIndex(key);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function unhandledrejectionsmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "none")) return 3;
      if (isText(key, "warn")) return 2;
      return 0xffffffff;
    case 5:
      if (isText(key, "throw")) return 1;
      return 0xffffffff;
    case 6:
      if (isText(key, "strict")) return 0;
      return 0xffffffff;
    case 20:
      if (isText(key, "warn-with-error-code")) return 4;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/** `Default` is empty slices. */
export class NpmRegistry implements Value {
  constructor(
    /** url */
    public url: Bytes,
    /** username */
    public username: Bytes,
    /** password */
    public password: Bytes,
    /** token */
    public token: Bytes,
    /** `.npmrc`'s `_auth`, sent verbatim as npm sends it. `bunfig.toml` has no key for it. */
    public auth: Bytes,
    /** By a `registry=` line: a credential inside that URL yields to any `.npmrc` line for it. */
    public declaredInNpmrc: boolean,
  ) {}

  clone(this: Pinned<NpmRegistry>): NpmRegistry {
    return new NpmRegistry(
      kept(this.url),
      kept(this.username),
      kept(this.password),
      kept(this.token),
      kept(this.auth),
      this.declaredInNpmrc,
    );
  }

  static default(): Pinned<NpmRegistry> {
    return new NpmRegistry(
      /* url */ NOTHING,
      /* username */ NOTHING,
      /* password */ NOTHING,
      /* token */ NOTHING,
      /* auth */ NOTHING,
      /* declaredInNpmrc */ false,
    );
  }

  /** Credentials in a URL are percent-encoded (RFC 3986 section 3.2.1); config keys are not. */
  static fromUrl(str: Bytes): Pinned<NpmRegistry> {
    const url = pinned(URL.parse(str));
    const registry = NpmRegistry.default();
    if (url.username.length !== 0 && url.password.length !== 0) {
      registry.username = percentEncodingDecodeLenientAlloc(url.username);
      registry.password = percentEncodingDecodeLenientAlloc(url.password);
    } else if (url.username.length !== 0) {
      const username = percentEncodingDecodeLenientAlloc(url.username);
      if (containsAny(username, letters("\r\n\u0000"))) {
        // What `Scope.fromApi` refuses, left where it looks.
        registry.username = username;
      } else {
        // `http://user@host/` is `user` with an empty password, as in npm; a `username` key on its own sends nothing.
        const user = pinned(concat(username, letters(":")));
        const auth = pinned(Buf.filled(encodeLen(user.bytes()), 0));
        const len = encode(auth.bytes(), user.bytes());
        auth.truncate(len);
        registry.auth = auth.bytes();
      }
    } else if (url.password.length !== 0) {
      // `http://:token@host/`
      registry.token = percentEncodingDecodeLenientAlloc(url.password);
    } else {
      // Do not include a trailing slash. There might be parameters at the end.
      registry.url = kept(url.href);
      return registry;
    }
    registry.url = NpmRegistry.hrefWithoutAuth(url);
    return registry;
  }

  /** Without the `http://` that `URL.hrefWithoutAuth` invents: cleartext credentials. */
  static hrefWithoutAuth(url: Pinned<URL>): Bytes {
    "use inline";
    const href = url.hrefWithoutAuth();
    if (url.protocol.length !== 0) return href;
    return kept(href.subarray(url.displayProtocol().length + 3));
  }

  hasCredentials(this: Pinned<NpmRegistry>): boolean {
    "use inline";
    return this.token.length !== 0 || this.auth.length !== 0 || this.username.length !== 0 || this.password.length !== 0;
  }
}

/** Per-scope npm registry overrides, keyed by scope name. */
export class NpmRegistryMap implements Value {
  constructor(readonly scopes: Inline<Pinned<StringArrayHashMap<Pinned<NpmRegistry>>>>) {}

  static default(): Pinned<NpmRegistryMap> {
    return new NpmRegistryMap(StringArrayHashMap.default2());
  }
}

/** The credential of one `.npmrc` key, to match against URLs learned after config loading. */
export class NpmUrlAuth implements Value {
  constructor(
    /** npm's config key as written between `//` and `:<opt>=`, e.g. `host/path/`. */
    readonly key: Bytes,
    /** Only `token`, `auth`, `username` and `password` are set; `url` stays empty. */
    readonly credentials: Pinned<NpmRegistry>,
  ) {}
}

/**
 * Value of `BunInstall.ca`; hoisted to a named type so callers can
 * construct it.
 */
export const enum CaKind {
  Str,
  List,
}
export type Ca = { readonly kind: CaKind.Str; readonly value: Bytes } | { readonly kind: CaKind.List; readonly value: Lasting<Bytes[]> };

/**
 * Full field set.
 * `Default` is every field `null`/empty.
 *
 * No `Debug`/`Clone` derive: `NpmRegistryMap` wraps `StringArrayHashMap`
 * which currently provides neither.
 */
export class BunInstall implements Value {
  constructor(
    /** default_registry */
    public defaultRegistry: Pinned<NpmRegistry> | null,
    /** scoped */
    public scoped: Pinned<NpmRegistryMap> | null,
    /** One entry per `.npmrc` key that carries a complete credential, after every file was collapsed into one map. */
    readonly urlAuth: Inline<Pinned<Vec<NpmUrlAuth>>>,
    /** lockfile_path */
    public lockfilePath: Bytes | null,
    /** save_lockfile_path */
    public saveLockfilePath: Bytes | null,
    /** cache_directory */
    public cacheDirectory: Bytes | null,
    /** dry_run */
    public dryRun: boolean | null,
    /** force */
    public force: boolean | null,
    /** save_dev */
    public saveDev: boolean | null,
    /** save_optional */
    public saveOptional: boolean | null,
    /** save_peer */
    public savePeer: boolean | null,
    /** save_lockfile */
    public saveLockfile: boolean | null,
    /** production */
    public production: boolean | null,
    /** save_yarn_lockfile */
    public saveYarnLockfile: boolean | null,
    /** disable_cache */
    public disableCache: boolean | null,
    /** disable_manifest_cache */
    public disableManifestCache: boolean | null,
    /** global_dir */
    public globalDir: Bytes | null,
    /** global_bin_dir */
    public globalBinDir: Bytes | null,
    /** frozen_lockfile */
    public frozenLockfile: boolean | null,
    /** exact */
    public exact: boolean | null,
    /** concurrent_scripts */
    public concurrentScripts: u32 | null,
    public cafile: Bytes | null,
    public saveTextLockfile: boolean | null,
    public ca: Ca | null,
    public ignoreScripts: boolean | null,
    public provenance: boolean | null,
    public linkWorkspacePackages: boolean | null,
    public nodeLinker: NodeLinker | null,
    public globalStore: boolean | null,
    public securityScanner: Bytes | null,
    public minimumReleaseAgeMs: number | null,
    public minimumReleaseAgeExcludes: Pinned<Vec<Bytes>> | null,
    public publicHoistPattern: PnpmMatcher | null,
    public hoistPattern: PnpmMatcher | null,
    public hoist: boolean | null,
    /** `offline = true`: `bun install` never touches the network. */
    public offline: boolean | null,
  ) {}

  moved(): BunInstall {
    return new BunInstall(
      this.defaultRegistry,
      this.scoped,
      this.urlAuth.moved(),
      this.lockfilePath,
      this.saveLockfilePath,
      this.cacheDirectory,
      this.dryRun,
      this.force,
      this.saveDev,
      this.saveOptional,
      this.savePeer,
      this.saveLockfile,
      this.production,
      this.saveYarnLockfile,
      this.disableCache,
      this.disableManifestCache,
      this.globalDir,
      this.globalBinDir,
      this.frozenLockfile,
      this.exact,
      this.concurrentScripts,
      this.cafile,
      this.saveTextLockfile,
      this.ca,
      this.ignoreScripts,
      this.provenance,
      this.linkWorkspacePackages,
      this.nodeLinker,
      this.globalStore,
      this.securityScanner,
      this.minimumReleaseAgeMs,
      this.minimumReleaseAgeExcludes,
      this.publicHoistPattern,
      this.hoistPattern,
      this.hoist,
      this.offline,
    );
  }

  static default(): Pinned<BunInstall> {
    "use inline";
    return new BunInstall(
      /* defaultRegistry */ null,
      /* scoped */ null,
      new Vec<NpmUrlAuth>(),
      /* lockfilePath */ null,
      /* saveLockfilePath */ null,
      /* cacheDirectory */ null,
      /* dryRun */ null,
      /* force */ null,
      /* saveDev */ null,
      /* saveOptional */ null,
      /* savePeer */ null,
      /* saveLockfile */ null,
      /* production */ null,
      /* saveYarnLockfile */ null,
      /* disableCache */ null,
      /* disableManifestCache */ null,
      /* globalDir */ null,
      /* globalBinDir */ null,
      /* frozenLockfile */ null,
      /* exact */ null,
      /* concurrentScripts */ null,
      /* cafile */ null,
      /* saveTextLockfile */ null,
      /* ca */ null,
      /* ignoreScripts */ null,
      /* provenance */ null,
      /* linkWorkspacePackages */ null,
      /* nodeLinker */ null,
      /* globalStore */ null,
      /* securityScanner */ null,
      /* minimumReleaseAgeMs */ null,
      /* minimumReleaseAgeExcludes */ null,
      /* publicHoistPattern */ null,
      /* hoistPattern */ null,
      /* hoist */ null,
      /* offline */ null,
    );
  }

  /**
   * Resolves `path` against `dir`, the directory of the config file that sets it or the
   * directory it was typed in. As in npm, `~` and `~/<rest>` expand to the home directory.
   */
  static resolvePath(dir: Bytes, path: Bytes): Bytes {
    const home = HOME.getNotEmpty();
    if (path.length >= 1 && path[0] === ch("~") && home !== null) {
      const rest = path.subarray(1);
      if (rest.length === 0 || isSep(rest[0])) {
        const buffer = pinned(concat(home, cowDeref_U8s(fromPortableRooted(rest))));
        return buffer.bytes();
      }
    }
    // An empty path means the option is unset, so it must stay empty.
    if (path.length === 0 || isAbsolute(path) || !isAbsolute(dir)) return kept(path);
    const resolved = pinned(GenericPath.resolve([dir, path]));
    // As an import, `./scanner/` is the directory and `./scanner` can be `scanner.ts`.
    resolved.copyTrailingSepFrom(path);
    // A path that is too long could not be opened anyway, so keep `path`.
    if (zStrLen(resolved.asSlice()) > MAX_PATH_BYTES) return kept(path);
    return kept(resolved.asSlice());
  }
}

export const enum SourceMapMode {
  None,
  Inline,
  External,
  Linked,
}

export const enum Target {
  _none,
  browser,
  node,
  bun,
  bun_macro,
}

export const TARGET_Browser: Target = Target.browser;
export const TARGET_Node: Target = Target.node;
export const TARGET_Bun: Target = Target.bun;
export const TARGET_BunMacro: Target = Target.bun_macro;

export const enum Loader {
  _none = 254,
  jsx = 1,
  js,
  ts,
  tsx,
  css,
  file,
  json,
  jsonc,
  toml,
  wasm,
  napi,
  base64,
  dataurl,
  text,
  bunsh,
  sqlite,
  sqlite_embedded,
  html,
  yaml,
  json5,
  md,
  xml,
  c,
}

/**
 * Converts a raw discriminant to the schema `Loader`.
 * Unknown discriminants fall back to `_none`, matching how
 * `BundleEnums::Loader.fromApi` already guards the open tail.
 */
export function loaderFromRaw(n: u8): Loader {
  switch (n) {
    case 1:
      return Loader.jsx;
    case 2:
      return Loader.js;
    case 3:
      return Loader.ts;
    case 4:
      return Loader.tsx;
    case 5:
      return Loader.css;
    case 6:
      return Loader.file;
    case 7:
      return Loader.json;
    case 8:
      return Loader.jsonc;
    case 9:
      return Loader.toml;
    case 10:
      return Loader.wasm;
    case 11:
      return Loader.napi;
    case 12:
      return Loader.base64;
    case 13:
      return Loader.dataurl;
    case 14:
      return Loader.text;
    case 15:
      return Loader.bunsh;
    case 16:
      return Loader.sqlite;
    case 17:
      return Loader.sqlite_embedded;
    case 18:
      return Loader.html;
    case 19:
      return Loader.yaml;
    case 20:
      return Loader.json5;
    case 21:
      return Loader.md;
    case 22:
      return Loader.xml;
    case 23:
      return Loader.c;
    default:
      return Loader._none;
  }
}

export const enum JsxRuntime {
  _none,
  Automatic,
  Classic,
}

/** JSX transform configuration (factory, fragment, runtime, …). */
export class Jsx implements Value {
  constructor(
    public factory: Bytes,
    public runtime: JsxRuntime,
    public fragment: Bytes,
    public development: boolean,
    public importSource: Bytes,
    public sideEffects: boolean,
  ) {}

  moved(): Jsx {
    return new Jsx(this.factory, this.runtime, this.fragment, this.development, this.importSource, this.sideEffects);
  }

  clone(this: Pinned<Jsx>): Jsx {
    return new Jsx(kept(this.factory), this.runtime, kept(this.fragment), this.development, kept(this.importSource), this.sideEffects);
  }
}

/** Parallel-array string→string map as transmitted on the wire. */
export class StringMap implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<Bytes>>>,
    readonly values: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  become(this: Pinned<StringMap>, other: StringMap): void {
    this.keys.become(other.keys);
    this.values.become(other.values);
  }

  moved(): StringMap {
    return new StringMap(this.keys.moved(), this.values.moved());
  }

  clone(this: Pinned<StringMap>): StringMap {
    return new StringMap(vecOf(this.keys.all().map(x => kept(x))), vecOf(this.values.all().map(x => kept(x))));
  }

  static default(): Pinned<StringMap> {
    "use inline";
    return new StringMap(new Vec<Bytes>(), new Vec<Bytes>());
  }

  static EMPTY(): Pinned<StringMap> {
    return new StringMap(new Vec<Bytes>(), new Vec<Bytes>());
  }
}

/** Parallel-array map from file extension to `Loader`. */
export class LoaderMap implements Value {
  constructor(
    readonly extensions: Inline<Pinned<Vec<Bytes>>>,
    readonly loaders: Inline<Pinned<Vec<Loader>>>,
  ) {}

  clone(this: Pinned<LoaderMap>): LoaderMap {
    return new LoaderMap(vecOf(this.extensions.all().map(x => kept(x))), this.loaders.clone());
  }

  static default(): Pinned<LoaderMap> {
    "use inline";
    return new LoaderMap(new Vec<Bytes>(), new Vec<Loader>());
  }
}

export const enum PackagesMode {
  Bundle,
  External,
}
