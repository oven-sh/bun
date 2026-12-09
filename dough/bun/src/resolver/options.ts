"use on demand";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Vec, mappedList, vecOf } from "../../rust/vec.ts";
import { letters } from "dough";
import { ImportKind } from "../ast/index.ts";
import type { Target } from "../ast/target.ts";
import { type StringArrayHashMap, StringSet } from "../collections/array-hash-map.ts";
import { type BuiltInModule, ForceNodeEnv } from "../options-types/bundle-enums.ts";
import type { GlobalCache } from "../options-types/global-cache.ts";
import type { Pragma } from "../options-types/jsx.ts";
import type { OfflineMode } from "../options-types/offline-mode.ts";
import type { BunInstall } from "../options-types/schema.ts";
import type { TSConfigJSON } from "./tsconfig-json.ts";

const PACKAGES_REQUIRE_LIKE_NODE_TABLE: Lasting<Bytes[]> = [letters(".js"), letters(".json"), letters(".node")];

export const enum Packages {
  Bundle,
  External,
}

export class ExternalModules implements Value {
  constructor(
    readonly patterns: Inline<Pinned<Vec<WildcardPattern>>>,
    readonly absPaths: Inline<Pinned<StringSet>>,
    readonly nodeModules: Inline<Pinned<StringSet>>,
  ) {}

  become(this: Pinned<ExternalModules>, other: ExternalModules): void {
    this.patterns.become(other.patterns);
    this.absPaths.become(other.absPaths);
    this.nodeModules.become(other.nodeModules);
  }

  moved(): ExternalModules {
    return new ExternalModules(this.patterns.moved(), this.absPaths.moved(), this.nodeModules.moved());
  }

  static default(): ExternalModules {
    "use inline";
    return new ExternalModules(new Vec<WildcardPattern>(), StringSet.default(), StringSet.default());
  }

  clone(this: Pinned<ExternalModules>): ExternalModules {
    "use inline";
    // `StringSet.clone` is an inherent fallible method (returns
    // `Result<_, AllocError>`), so this can't be `#[derive(Clone)]`.
    return new ExternalModules(vecOf(this.patterns.all().map(x => x.clone())), this.absPaths.clone(), this.nodeModules.clone());
  }
}

export class WildcardPattern implements Value {
  constructor(
    readonly prefix: Bytes,
    readonly suffix: Bytes,
  ) {}

  clone(): WildcardPattern {
    return new WildcardPattern(kept(this.prefix), kept(this.suffix));
  }
}

export class Conditions implements Value {
  constructor(
    readonly import_: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly require: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly style: Inline<Pinned<StringArrayHashMap<true>>>,
  ) {}

  moved(): Conditions {
    return new Conditions(this.import_.moved(), this.require.moved(), this.style.moved());
  }

  become(this: Pinned<Conditions>, other: Conditions): void {
    this.import_.become(other.import_);
    this.require.become(other.require);
    this.style.become(other.style);
  }
}

/**
 * `Copy` tag selecting one of the extension-order lists owned by
 * `BundleOptions`. Replaces the previous `*const [Box<[u8]>]`
 * self-reference (`Resolver.extensionOrder` pointing into
 * `Resolver.opts`) with a value type. The tag is
 * `Copy`, and the actual slice is resolved on demand via
 * `BundleOptions.extOrderSlice` / `Resolver.extensionOrder`.
 */
export const enum ExtOrder {
  /** `opts.extensionOrder.default.default` */
  DefaultDefault,
  /** `opts.extensionOrder.default.esm` */
  DefaultEsm,
  /** `opts.extensionOrder.node_modules.default` */
  NodeModulesDefault,
  /** `opts.extensionOrder.node_modules.esm` */
  NodeModulesEsm,
  /** `opts.extensionOrder.requiredByPackage` */
  RequiredByPackage,
  /** `opts.extensionOrder.css` */
  Css,
  /**
   * `opts.mainFieldExtensionOrder` — used when resolving the `"main"`
   * package.json field.
   */
  MainField,
}

/**
 * Convert a `&[&[u8]]` default constant into the owned form the resolver
 * stores. Mirrors `ownedStringList`.
 */
export function ownedStringList(s: Lasting<Bytes[]>): Lasting<Bytes[]> {
  "use inline";
  return mappedList<Bytes, Bytes>(s, item => kept(item)).all();
}

export class ExtensionOrder implements Value {
  constructor(
    public default_: ExtensionOrderGroup,
    public nodeModules: ExtensionOrderGroup,
    /** Replaces `default.default` for a `require()` in a file under `node_modules`, unless it's empty. */
    public requiredByPackage: Lasting<Bytes[]>,
    /**
     * Not on the bundler-side struct — the spec resolver reads
     * `Defaults.CssExtensionOrder` directly. Stored here so every
     * `ExtOrder` tag resolves into storage with the same owner/lifetime.
     */
    public css: Lasting<Bytes[]>,
  ) {}

  moved(): ExtensionOrder {
    return new ExtensionOrder(this.default_, this.nodeModules, this.requiredByPackage, this.css);
  }

  become(this: Pinned<ExtensionOrder>, other: ExtensionOrder): void {
    this.default_ = other.default_;
    this.nodeModules = other.nodeModules;
    this.requiredByPackage = other.requiredByPackage;
    this.css = other.css;
  }

  /**
   * Returns the
   * `ExtOrder` tag; resolve to a slice via
   * `BundleOptions.extOrderSlice`.
   */
  kind(this: Pinned<ExtensionOrder>, kind: ImportKind, isNodeModules: boolean): ExtOrder {
    switch (kind) {
      case ImportKind.Url:
      case ImportKind.AtConditional:
      case ImportKind.At:
        return ExtOrder.Css;
      case ImportKind.Stmt:
      case ImportKind.EntryPointBuild:
      case ImportKind.EntryPointRun:
      case ImportKind.Dynamic:
        if (isNodeModules) return ExtOrder.NodeModulesEsm;
        return ExtOrder.DefaultEsm;
      default:
        if (isNodeModules) return ExtOrder.NodeModulesDefault;
        return ExtOrder.DefaultDefault;
    }
  }
}

export class ExtensionOrderGroup implements Value {
  constructor(
    readonly default_: Lasting<Bytes[]>,
    readonly esm: Lasting<Bytes[]>,
  ) {}
}

export const CSS_EXTENSION_ORDER: Lasting<Bytes[]> = [letters(".css")];

/**
 * Bake `Framework` — only the
 * `builtInModules` field, which is the sole resolver-read member.
 */
export class Framework implements Value {
  constructor(readonly builtInModules: Pinned<StringArrayHashMap<BuiltInModule>>) {}
}

/**
 * Resolver-tier `BundleOptions` — the canonical resolver-input struct.
 * `BundleOptions` (the ~200-field CLI/config
 * aggregate) projects into this via
 * `resolverBundleOptionsSubset`; the bundler
 * depends on this crate, so this type is the lower-tier source of truth
 * for everything resolution reads.
 */
export class BundleOptions implements Value {
  constructor(
    public target: Target,
    public packages: Packages,
    readonly jsx: Inline<Pinned<Pragma>>,
    readonly extensionOrder: Inline<Pinned<ExtensionOrder>>,
    readonly conditions: Inline<Pinned<Conditions>>,
    readonly external: Inline<Pinned<ExternalModules>>,
    public extraCjsExtensions: Lasting<Bytes[]>,
    public framework: Framework | null,
    public globalCache: GlobalCache,
    public install: Pinned<BunInstall> | null,
    public loadPackageJson: boolean,
    public loadTsconfigJson: boolean,
    public mainFieldExtensionOrder: Lasting<Bytes[]>,
    public mainFields: Lasting<Bytes[]>,
    /**
     * `autoMain` compares the *pointer* of
     * `opts.mainFields` against `Target.DefaultMainFields.get(target)` to
     * detect "user did not pass --main-fields". The bundler stores an owned
     * `Box<[Box<[u8]>]>` whose pointer can never match a static, so the
     * bundler projects this flag explicitly instead.
     */
    public mainFieldsIsDefault: boolean,
    public markBuiltinsAsExternal: boolean,
    public polyfillNodeGlobals: boolean,
    public installPreference: OfflineMode,
    public preserveSymlinks: boolean,
    public rewriteJestForTests: boolean,
    public tsconfigOverride: Bytes | null,
    /**
     * The file at `tsconfigOverride`, once `Resolver.tsconfigOverride` has read it.
     * `Some(None)`: it cannot be read.
     */
    public tsconfigOverrideJson: Pinned<TSConfigJSON> | null | undefined,
    public forceNodeEnv: ForceNodeEnv,
    public outputDir: Bytes,
    public rootDir: Bytes,
    public compile: boolean,
    public supportsMultipleOutputs: boolean,
  ) {}

  become(this: Pinned<BundleOptions>, other: BundleOptions): void {
    this.target = other.target;
    this.packages = other.packages;
    this.jsx.become(other.jsx);
    this.extensionOrder.become(other.extensionOrder);
    this.conditions.become(other.conditions);
    this.external.become(other.external);
    this.extraCjsExtensions = other.extraCjsExtensions;
    this.framework = other.framework;
    this.globalCache = other.globalCache;
    this.install = other.install;
    this.loadPackageJson = other.loadPackageJson;
    this.loadTsconfigJson = other.loadTsconfigJson;
    this.mainFieldExtensionOrder = other.mainFieldExtensionOrder;
    this.mainFields = other.mainFields;
    this.mainFieldsIsDefault = other.mainFieldsIsDefault;
    this.markBuiltinsAsExternal = other.markBuiltinsAsExternal;
    this.polyfillNodeGlobals = other.polyfillNodeGlobals;
    this.installPreference = other.installPreference;
    this.preserveSymlinks = other.preserveSymlinks;
    this.rewriteJestForTests = other.rewriteJestForTests;
    this.tsconfigOverride = other.tsconfigOverride;
    this.tsconfigOverrideJson = other.tsconfigOverrideJson;
    this.forceNodeEnv = other.forceNodeEnv;
    this.outputDir = other.outputDir;
    this.rootDir = other.rootDir;
    this.compile = other.compile;
    this.supportsMultipleOutputs = other.supportsMultipleOutputs;
  }

  moved(): BundleOptions {
    return new BundleOptions(
      this.target,
      this.packages,
      this.jsx.moved(),
      this.extensionOrder.moved(),
      this.conditions.moved(),
      this.external.moved(),
      this.extraCjsExtensions,
      this.framework,
      this.globalCache,
      this.install,
      this.loadPackageJson,
      this.loadTsconfigJson,
      this.mainFieldExtensionOrder,
      this.mainFields,
      this.mainFieldsIsDefault,
      this.markBuiltinsAsExternal,
      this.polyfillNodeGlobals,
      this.installPreference,
      this.preserveSymlinks,
      this.rewriteJestForTests,
      this.tsconfigOverride,
      this.tsconfigOverrideJson,
      this.forceNodeEnv,
      this.outputDir,
      this.rootDir,
      this.compile,
      this.supportsMultipleOutputs,
    );
  }

  /**
   * Resolve an `ExtOrder` tag to the slice it names inside `self`.
   * All targets are `Box<[Box<[u8]>]>` owned by `self` and never
   * reallocated after `Resolver.init1`, so the returned borrow is
   * stable for the resolver's lifetime.
   */
  extOrderSlice(this: Pinned<BundleOptions>, tag: ExtOrder): Lasting<Bytes[]> {
    "use inline";
    switch (tag) {
      case ExtOrder.DefaultDefault:
        return this.extensionOrder.default_.default_;
      case ExtOrder.DefaultEsm:
        return this.extensionOrder.default_.esm;
      case ExtOrder.NodeModulesDefault:
        return this.extensionOrder.nodeModules.default_;
      case ExtOrder.NodeModulesEsm:
        return this.extensionOrder.nodeModules.esm;
      case ExtOrder.RequiredByPackage:
        return this.extensionOrder.requiredByPackage;
      case ExtOrder.Css:
        return this.extensionOrder.css;
      default:
        return this.mainFieldExtensionOrder;
    }
  }

  /**
   * A package that probes the project with `require.resolve()` finds what it finds in Node.js, which doesn't add
   * `.ts`. `extraCjsExtensions` still count.
   */
  packagesRequireLikeNode(this: Pinned<BundleOptions>): void {
    "use inline";
    this.extensionOrder.requiredByPackage = ownedStringList(PACKAGES_REQUIRE_LIKE_NODE_TABLE);
  }

  setProduction(this: Pinned<BundleOptions>, value: boolean): void {
    "use inline";
    if (this.forceNodeEnv === ForceNodeEnv.Unspecified) this.jsx.development = !value;
  }
}
