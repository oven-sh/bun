"use on demand";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, orNull } from "../../../../rust/core.ts";
import { usizeOf } from "../../../../rust/integers.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ImportKind, Kind0, type Log, MetadataKind, Msg, RANGE_NONE, rangeData } from "../../../ast/index.ts";
import { Target, targetDefaultConditions, targetIsServerSide } from "../../../ast/target.ts";
import { type JsError, ThrownJsError, handleOom, handleOom2 } from "../../../bun-core/global.ts";
import { Destination, err as outputErr, printTintedTo } from "../../../bun-core/output.ts";
import { type Utf8Bytes, Utf8BytesKind, utf8BytesAsRef, utf8BytesIntoVec, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import {
  type BuiltInModule,
  BuiltInModuleKind,
  ClientPageDir,
  Framework as BundleV2Framework,
  Graph,
  ReactFastRefresh as BundleV2ReactFastRefresh,
  ServerComponents as BundleV2ServerComponents,
  Side,
} from "../../../bundler/bundle-v2.ts";
import { defineDataParse } from "../../../bundler/defines.ts";
import { ESMConditions, SourceMapOption, sourceMapOptionFromApi } from "../../../bundler/options.ts";
import { Transpiler } from "../../../bundler/transpiler.ts";
import { StringArrayHashMap, StringHashMap } from "../../../collections/array-hash-map.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import { ThrownNameTooLong } from "../../../common/records.ts";
import { DotEnvBehavior } from "../../../dotenv/env-loader.ts";
import type { DefineData } from "../../../js-parser/index.ts";
import { jsGlobalObjectThrowInvalidArguments } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueArrayIterator,
  jsValueGet2,
  jsValueGetArray,
  jsValueGetBooleanStrict,
  jsValueGetLength,
  jsValueGetOptional,
  jsValueGetOptionalSlice,
  jsValueIsArray,
  jsValueIsObject,
  jsValueIsString,
  jsValueToBunString,
  jsValueToUtf8,
} from "../../../jsc/jsvalue.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { flush } from "../../../model/core/output.ts";
import { JSVALUE_FALSE, JSVALUE_TRUE, type JSValue } from "../../../model/jsc/js-value.ts";
import { TransformOptions } from "../../../options-types/schema.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";
import { ErrorKind as ResolverErrorErrorKind, ThrownResolverErrorError, errorErrNameName } from "../../../resolver/error.ts";
import { FileSystem, asInternedPath } from "../../../resolver/index.ts";
import type { Resolver } from "../../../resolver/resolver.ts";
import type { BuildConfigSubset, SplitBundlerOptions } from "./bundler.ts";
import { AUTO_CELL, BAKE_PAGES_CELL, BAKE_PAGES_CELL_1, REACT_CELL, REACT_CELL_1, CELL_2, resolveOrNull } from "./defaults.ts";
import { addImportMetaDefines } from "./transpiler.ts";
import { CLIENT_PREFIX } from "../dev-server/index.ts";
import { Mode, modeOutputFormat } from "../index.ts";
import { Style, styleFromJs as routerStyleStyleFromJs } from "../router/style.ts";
import { ErrorKind as RuntimeErrorErrorKind, ThrownRuntimeErrorError, viaBundlerError } from "../../error.ts";
import { BAKE_PAGES_TABLE } from "../../tables.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

import FILE_RUNTIME_BAKE_BUN_BAKE_REACT_CLIENT_TSX from "../../../text/runtime/bake/bun-bake-react/client.tsx.txt" with { type: "text" };

import FILE_RUNTIME_BAKE_BUN_BAKE_REACT_SERVER_TSX from "../../../text/runtime/bake/bun-bake-react/server.tsx.txt" with { type: "text" };

import FILE_NODE_FALLBACKS_REACT_REFRESH_JS from "../../../text/node-fallbacks/react-refresh.js" with { type: "text" };

import FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_CLIENT_TSX from "../../../text/runtime/bake/bun-framework-react/client.tsx.txt" with { type: "text" };

import FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_SERVER_TSX from "../../../text/runtime/bake/bun-framework-react/server.tsx.txt" with { type: "text" };

import FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_SSR_TSX from "../../../text/runtime/bake/bun-framework-react/ssr.tsx.txt" with { type: "text" };

const BAKE_PAGES_TSX_ETC: Lasting<Bytes[]> = [letters(".tsx"), letters(".jsx")];

const BAKE_PAGES_GET_SERVER_SIDE_PROP_ETC: Lasting<Bytes[]> = [
  letters("getServerSideProps"),
  letters("getStaticProps"),
  letters("getStaticPaths"),
];

const FROM_JS_TABLE: Lasting<Bytes[]> = [
  letters(".jsx"),
  letters(".tsx"),
  letters(".js"),
  letters(".ts"),
  letters(".cjs"),
  letters(".cts"),
  letters(".mjs"),
  letters(".mts"),
];

const FROM_JS_GIT_ETC: Lasting<Bytes[]> = [letters(".git"), letters("node_modules")];

/**
 * `bake.Framework.ServerComponents`.
 *
 * Here and below, `Borrowed` is a literal or a path the resolver interned, `Shared` a JS string.
 */
export class ServerComponents implements Value {
  constructor(
    public separateSsrGraph: boolean,
    /** REQUIRED — `fromJS` throws if `serverRuntimeImportSource` is absent. */
    public serverRuntimeImport: Utf8Bytes,
    public serverRegisterClientReference: Utf8Bytes,
    readonly serverRegisterServerReference: Utf8Bytes,
    readonly clientRegisterServerReference: Utf8Bytes,
  ) {}

  static new(separateSsrGraph: boolean, serverRuntimeImport: Utf8Bytes): Pinned<ServerComponents> {
    "use inline";
    return new ServerComponents(
      separateSsrGraph,
      serverRuntimeImport,
      /* serverRegisterClientReference */ { kind: Utf8BytesKind.Borrowed, value: letters("registerClientReference") },
      /* serverRegisterServerReference */ { kind: Utf8BytesKind.Borrowed, value: letters("registerServerReference") },
      /* clientRegisterServerReference */ { kind: Utf8BytesKind.Borrowed, value: letters("registerServerReference") },
    );
  }
}

class ReactFastRefresh implements Value {
  constructor(public importSource: Utf8Bytes) {}

  static default(): Pinned<ReactFastRefresh> {
    "use inline";
    return new ReactFastRefresh({ kind: Utf8BytesKind.Borrowed, value: letters("react-refresh/runtime") });
  }
}

export class FileSystemRouterType implements Value {
  constructor(
    public root: Utf8Bytes,
    readonly prefix: Utf8Bytes,
    public entryClient: Utf8Bytes | null,
    /**
     * REQUIRED — `fromJS` throws if missing; `Framework.resolve`
     * dereferences unconditionally.
     */
    public entryServer: Utf8Bytes,
    readonly ignoreUnderscores: boolean,
    readonly ignoreDirs: Inline<Pinned<Vec<Utf8Bytes>>>,
    readonly extensions: Inline<Pinned<Vec<Utf8Bytes>>>,
    readonly style: Style,
    readonly allowLayouts: boolean,
    /**
     * `clientPages`: the page and layout files also run in the browser. The dev server adds them to
     * the client graph, and the client entry gets them from `route` of `bun:bake/client`, to hydrate
     * the server's HTML. Not with server components.
     */
    readonly clientPages: boolean,
    /**
     * `clientPages.serverExports`: the exports of a page that run on the server only. The browser
     * build of a page drops them, and the imports that only they use.
     */
    readonly serverExports: Inline<Pinned<Vec<Utf8Bytes>>>,
  ) {}
}

/**
 * A "Framework" is simply a set of bundler options that a framework author
 * would set in order to integrate with the application.
 */
export class Framework implements Value {
  constructor(
    public isBuiltInReact: boolean,
    /**
     * Owned `Vec` so `resolve()` can take `&mut` and rewrite entries in
     * place; freed by `Vec.drop`.
     */
    readonly fileSystemRouterTypes: Inline<Pinned<Vec<Pinned<FileSystemRouterType>>>>,
    public serverComponents: Pinned<ServerComponents> | null,
    public reactFastRefresh: Pinned<ReactFastRefresh> | null,
    readonly builtInModules: Inline<Pinned<StringArrayHashMap<BuiltInModule>>>,
  ) {}

  moved(): Framework {
    return new Framework(
      this.isBuiltInReact,
      this.fileSystemRouterTypes.moved(),
      this.serverComponents,
      this.reactFastRefresh,
      this.builtInModules.moved(),
    );
  }

  become(this: Pinned<Framework>, other: Framework): void {
    this.isBuiltInReact = other.isBuiltInReact;
    this.fileSystemRouterTypes.become(other.fileSystemRouterTypes);
    this.serverComponents = other.serverComponents;
    this.reactFastRefresh = other.reactFastRefresh;
    this.builtInModules.become(other.builtInModules);
  }

  /** `bundlerView` is `asBundlerView`. */
  initTranspiler(
    this: Pinned<Framework>,
    log: Log,
    mode: Mode,
    renderer: Graph,
    bundlerView: Pinned<BundleV2Framework>,
    bundlerOptions: Pinned<BuildConfigSubset>,
  ): Transpiler {
    // `ASTMemoryAllocator::enter` returns an RAII `Scope` whose `Drop`
    // runs `exit()` at end-of-fn.
    // `TransformOptions.default()`: every `Option` is `null`, every
    // slice empty, every scalar zero/false.
    const out = viaBundlerError(() => Transpiler.init(log, TransformOptions.default(), undefined));
    out.options.target = renderer === Graph.Client ? Target.Browser : Target.Bun;
    out.options.publicPath = renderer === Graph.Client ? bytesOf(CLIENT_PREFIX) : NOTHING;
    out.options.entryPoints = [];
    out.options.log = log;
    out.options.outputFormat = modeOutputFormat(mode);
    out.options.outExtensions.become(StringHashMap.new<Bytes, typeof OfBytes2>(OfBytes2));
    out.options.hotModuleReloading = mode === Mode.Development;
    out.options.codeSplitting = mode !== Mode.Development;
    // force disable filesystem output, even though bundle_v2
    // is special cased to return before that code is reached.
    out.options.outputDir = NOTHING;
    // framework configuration
    out.options.reactFastRefresh = mode === Mode.Development && renderer === Graph.Client && this.reactFastRefresh !== null;
    out.options.serverComponents = this.serverComponents !== null;
    out.options.conditions.become(
      ESMConditions.init(targetDefaultConditions(out.options.target), targetIsServerSide(out.options.target), []),
    );
    if (renderer === Graph.Server && this.serverComponents !== null) out.options.conditions.appendSlice([letters("react-server")]);
    // Support `esm-env` package using this condition.
    if (mode === Mode.Development) out.options.conditions.appendSlice([letters("development")]);
    // Ensure "node" condition is included for server-side rendering
    // This helps with package.json imports field resolution
    if (renderer === Graph.Server || renderer === Graph.Ssr) out.options.conditions.appendSlice([letters("node")]);
    out.options.production = mode !== Mode.Development;
    out.options.treeShaking = mode !== Mode.Development;
    // The dev server never minifies.
    const minify = (option: boolean | null): boolean => mode !== Mode.Development && (option ?? true);
    out.options.minifySyntax = minify(bundlerOptions.minifySyntax);
    out.options.minifyIdentifiers = minify(bundlerOptions.minifyIdentifiers);
    out.options.minifyWhitespace = minify(bundlerOptions.minifyWhitespace);
    out.options.cssChunking = true;
    out.options.framework = bundlerView;
    out.options.inlineEntrypointImportMetaMain = true;
    // DevServer links source maps itself and relies on them always being enabled.
    out.options.sourceMap = mode === Mode.Development ? SourceMapOption.External : sourceMapOptionFromApi(bundlerOptions.sourceMap);
    if (bundlerOptions.env !== DotEnvBehavior._none) {
      out.options.env.behavior = bundlerOptions.env;
      const envPrefix = bundlerOptions.envPrefix;
      const bytes = envPrefix !== null ? kept(envPrefix) : null;
      out.options.env.prefix = bytes ?? NOTHING;
    }
    // The resolver crate carries a FORWARD_DECL subset of
    // `BundleOptions`, so re-project via the dedicated helper rather than
    // `Clone`.
    out.syncResolverOpts();
    out.configureLinker();
    viaBundlerError(() => out.configureDefines());
    out.options.jsx.development = mode === Mode.Development;
    addImportMetaDefines(out.options.define, mode, renderer === Graph.Client ? Side.Client : Side.Server);
    if (bundlerOptions.define.keys.length !== 0) {
      const all = bundlerOptions.define.keys.all();
      const bytess = bundlerOptions.define.values.all();
      const count = Math.min(all.length, bytess.length);
      for (let i = 0; i < count; i++) {
        const k = all[i];
        const v = bytess[i];
        const parsed: Pinned<DefineData> = viaBundlerError(() => defineDataParse(k, v, false, false, log));
        out.options.define.insert(k, parsed);
      }
    }
    if (mode !== Mode.Development) {
      // Hide information about the source repository, at the cost of debugging quality.
      out.options.entryNaming = letters("_bun/[hash].[ext]");
      out.options.chunkNaming = letters("_bun/[hash].[ext]");
      out.options.assetNaming = letters("_bun/[hash].[ext]");
    }
    // Re-sync after define/naming mutations so the resolver sees the
    // final option set.
    out.syncResolverOpts();
    return out;
  }

  /**
   * Bun provides built-in support for using React as a framework.
   * Depends on externally provided React
   *
   * $ bun i react@experimental react-dom@experimental react-refresh@experimental react-server-dom-bun
   */
  static react(): Pinned<Framework> {
    // Cannot use .import because resolution must happen from the user's POV
    // Browser-side source: compressed in release builds.
    makeOnce(REACT_CELL, 0, () => FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_CLIENT_TSX);
    const s = REACT_CELL[0]!;
    makeOnce(REACT_CELL_1, 0, () => FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_SERVER_TSX);
    const s2 = REACT_CELL_1[0]!;
    makeOnce(CELL_2, 0, () => FILE_RUNTIME_BAKE_BUN_FRAMEWORK_REACT_SSR_TSX);
    const s3 = CELL_2[0]!;
    const builtIn: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
      [letters("bun-framework-react/client.tsx"), bytesOf(s)],
      [letters("bun-framework-react/server.tsx"), bytesOf(s2)],
      [letters("bun-framework-react/ssr.tsx"), bytesOf(s3)],
    ];
    const builtInModules = pinned(StringArrayHashMap.default2<BuiltInModule>());
    for (const [path, code] of [builtIn[0], builtIn[1], builtIn[2]] as const) {
      builtInModules.put(path, { kind: BuiltInModuleKind.Code, value: { kind: CowKind.Borrowed, value: code } });
      handleOom2(true);
    }
    return new Framework(
      /* isBuiltInReact */ true,
      vecOf([
        new FileSystemRouterType(
          /* root */ { kind: Utf8BytesKind.Borrowed, value: letters("pages") },
          /* prefix */ { kind: Utf8BytesKind.Borrowed, value: letters("/") },
          /* entryClient */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-framework-react/client.tsx") },
          /* entryServer */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-framework-react/server.tsx") },
          /* ignoreUnderscores */ true,
          /* ignoreDirs */ literals(BAKE_PAGES_TABLE),
          /* extensions */ literals(BAKE_PAGES_TSX_ETC),
          Style.NextjsPages,
          /* allowLayouts */ true,
          /* clientPages */ false,
          /* serverExports */ new Vec<Utf8Bytes>(),
        ),
      ]),
      ServerComponents.new(true, { kind: Utf8BytesKind.Borrowed, value: letters("react-server-dom-bun/server") }),
      ReactFastRefresh.default(),
      builtInModules.moved(),
    );
  }

  static default(): Pinned<Framework> {
    "use inline";
    return new Framework(
      /* isBuiltInReact */ false,
      new Vec<Pinned<FileSystemRouterType>>(),
      /* serverComponents */ null,
      /* reactFastRefresh */ null,
      /* builtInModules */ StringArrayHashMap.default2(),
    );
  }

  /**
   * Default that requires no packages or configuration.
   * - If `react-refresh` is installed, enable react fast refresh with it.
   *     - Otherwise, if `react` is installed, use a bundled copy of
   *     react-refresh so that it still works.
   * - If any file system router types are provided, configure using
   *   the above react configuration.
   */
  static auto(resolver: Resolver, fileSystemRouterTypes: Pinned<Vec<Pinned<FileSystemRouterType>>>): Pinned<Framework> {
    let fw = Framework.default();
    if (fileSystemRouterTypes.length !== 0) {
      fw = Framework.react();
      fw.fileSystemRouterTypes.become(fileSystemRouterTypes);
    }
    const rfr = resolveOrNull(resolver, letters("react-refresh/runtime"));
    if (rfr !== null) {
      fw.reactFastRefresh = new ReactFastRefresh(rfr);
    } else if (resolveOrNull(resolver, letters("react")) !== null) {
      fw.reactFastRefresh = new ReactFastRefresh({ kind: Utf8BytesKind.Borrowed, value: letters("react-refresh/runtime/index.js") });
      const builtInModules = fw.builtInModules;
      makeOnce(AUTO_CELL, 0, () => FILE_NODE_FALLBACKS_REACT_REFRESH_JS);
      const s = AUTO_CELL[0]!;
      builtInModules.put(letters("react-refresh/runtime/index.js"), {
        kind: BuiltInModuleKind.Code,
        value: { kind: CowKind.Borrowed, value: bytesOf(s) },
      });
      handleOom2(true);
    }
    return fw;
  }

  /**
   * The default framework of `bun bake`: the `.tsx` and `.jsx` pages in `app/pages/`, Next.js
   * pages style, rendered on the server and hydrated in the browser with the project's React. No
   * server components.
   */
  static bakePages(resolver: Resolver): Pinned<Framework> {
    const fw = Framework.auto(resolver, new Vec<Pinned<FileSystemRouterType>>());
    // Browser-side source: compressed in release builds.
    makeOnce(BAKE_PAGES_CELL, 0, () => FILE_RUNTIME_BAKE_BUN_BAKE_REACT_CLIENT_TSX);
    const s = BAKE_PAGES_CELL[0]!;
    fw.builtInModules.put(letters("bun-bake-react/client.tsx"), {
      kind: BuiltInModuleKind.Code,
      value: { kind: CowKind.Borrowed, value: bytesOf(s) },
    });
    handleOom2(true);
    makeOnce(BAKE_PAGES_CELL_1, 0, () => FILE_RUNTIME_BAKE_BUN_BAKE_REACT_SERVER_TSX);
    const s2 = BAKE_PAGES_CELL_1[0]!;
    fw.builtInModules.put(letters("bun-bake-react/server.tsx"), {
      kind: BuiltInModuleKind.Code,
      value: { kind: CowKind.Borrowed, value: bytesOf(s2) },
    });
    handleOom2(true);
    fw.fileSystemRouterTypes.push(
      new FileSystemRouterType(
        /* root */ { kind: Utf8BytesKind.Borrowed, value: letters("app/pages") },
        /* prefix */ { kind: Utf8BytesKind.Borrowed, value: letters("/") },
        /* entryClient */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-bake-react/client.tsx") },
        /* entryServer */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-bake-react/server.tsx") },
        /* ignoreUnderscores */ true,
        /* ignoreDirs */ literals(BAKE_PAGES_TABLE),
        /* extensions */ literals(BAKE_PAGES_TSX_ETC),
        Style.NextjsPages,
        /* allowLayouts */ true,
        /* clientPages */ true,
        /* serverExports */ literals(BAKE_PAGES_GET_SERVER_SIDE_PROP_ETC),
      ),
    );
    return fw;
  }

  /**
   * Project the runtime-side `bake::Framework` into the bundler crate's
   * TYPE_ONLY view (`Framework`). The bundler is a
   * lower-tier crate and cannot name `Framework`; this is
   * a transpiler's `options.framework`.
   */
  asBundlerView(this: Pinned<Framework>): Pinned<BundleV2Framework> {
    const builtInModules = handleOom<Pinned<StringArrayHashMap<BuiltInModule>>>(this.builtInModules.clone_2());
    const sc = this.serverComponents;
    let serverComponents: Pinned<BundleV2ServerComponents> | null;
    if (sc !== null) {
      const separateSsrGraph = sc.separateSsrGraph;
      const serverRuntimeImport = kept(utf8BytesAsRef(sc.serverRuntimeImport));
      const serverRegisterClientReference = kept(utf8BytesAsRef(sc.serverRegisterClientReference));
      kept(utf8BytesAsRef(sc.serverRegisterServerReference));
      kept(utf8BytesAsRef(sc.clientRegisterServerReference));
      serverComponents = new BundleV2ServerComponents(separateSsrGraph, serverRuntimeImport, serverRegisterClientReference);
    } else {
      serverComponents = null;
    }
    const reactFastRefresh2 = this.reactFastRefresh;
    const reactFastRefresh =
      reactFastRefresh2 !== null ? new BundleV2ReactFastRefresh(kept(utf8BytesAsRef(reactFastRefresh2.importSource))) : null;
    const topLevelDir = FileSystem.get().topLevelDir();
    const all = this.fileSystemRouterTypes.all();
    const clientPageDirs = pinned(new Vec<ClientPageDir>());
    for (const item of all) {
      if (!item.clientPages) continue;
      const self = pinned(GenericPath.resolve([topLevelDir, utf8BytesSlice(item.root)]));
      clientPageDirs.push(
        new ClientPageDir(
          kept(self.asSlice()),
          mappedList<Utf8Bytes, Bytes>(item.serverExports.all(), item => kept(utf8BytesAsRef(item))),
        ),
      );
    }
    return BundleV2Framework.new(builtInModules, serverComponents, reactFastRefresh, clientPageDirs);
  }

  static addReactInstallCommandNote(log: Log): void {
    const data = rangeData(
      null,
      RANGE_NONE,
      'Install the built in react integration with "bun i react@experimental react-dom@experimental react-server-dom-bun react-refresh@experimental"',
    );
    log.addMsg(new Msg(Kind0.Note, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
  }

  /**
   * Resolves built-in module
   * specifiers and entry points against the resolvers, in place. Errors written into `r.log`.
   */
  resolve(this: Pinned<Framework>, server: Resolver, client: Resolver): void {
    let hadErrors: boolean = false;
    const rfr = this.reactFastRefresh;
    if (rfr !== null) {
      const ref = new Ref<Utf8Bytes>(rfr.importSource);
      const ref2 = new Ref<boolean>(hadErrors);
      Framework.resolveHelper(this.builtInModules, client, ref, ref2, letters("react refresh runtime"));
      rfr.importSource = ref.value;
      hadErrors = ref2.value;
    }
    const sc = this.serverComponents;
    if (sc !== null) {
      const ref = new Ref<Utf8Bytes>(sc.serverRuntimeImport);
      const ref2 = new Ref<boolean>(hadErrors);
      Framework.resolveHelper(this.builtInModules, server, ref, ref2, letters("server components runtime"));
      sc.serverRuntimeImport = ref.value;
      hadErrors = ref2.value;
    }
    const all = this.fileSystemRouterTypes.all();
    for (let i = 0; i < all.length; i++) {
      const fsr = all[i];
      const root = resolveDirOption(utf8BytesSlice(fsr.root));
      if (root !== null) {
        fsr.root = { kind: Utf8BytesKind.Owned, value: root } as Utf8Bytes;
      } else {
        outputErr("ENAMETOOLONG", "Failed to resolve 'fileSystemRouterTypes[{}].root' for framework", [`${i}`]);
        hadErrors = true;
      }
      if (fsr.entryClient !== null) {
        const ref = new Ref<Utf8Bytes>(fsr.entryClient);
        const ref2 = new Ref<boolean>(hadErrors);
        Framework.resolveHelper(this.builtInModules, client, ref, ref2, letters("client side entrypoint"));
        fsr.entryClient = ref.value;
        hadErrors = ref2.value;
      }
      const ref = new Ref<Utf8Bytes>(fsr.entryServer);
      const ref2 = new Ref<boolean>(hadErrors);
      Framework.resolveHelper(this.builtInModules, client, ref, ref2, letters("server side entrypoint"));
      fsr.entryServer = ref.value;
      hadErrors = ref2.value;
    }
    if (hadErrors) throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.ModuleNotFound });
  }

  static resolveHelper(
    builtInModules: Pinned<StringArrayHashMap<BuiltInModule>>,
    r: Resolver,
    path: Ref<Utf8Bytes>,
    hadErrors: Ref<boolean>,
    desc: Bytes,
  ): void {
    const module = builtInModules.get(utf8BytesSlice(path.value));
    if (module !== null) {
      const builtInModule = module;
      if (builtInModule.kind === BuiltInModuleKind.Import) {
        path.value = { kind: Utf8BytesKind.Owned, value: pinned(Buf.of(cowDeref_U8s(builtInModule.value))) } as Utf8Bytes;
      }
      return;
    }
    const resolved = caught(() => resolvePath(r, utf8BytesSlice(path.value)), ThrownResolverErrorError);
    if (!(resolved instanceof ThrownResolverErrorError)) {
      path.value = resolved;
      return;
    }
    const err = resolved.error;
    // This routes through `Output.err` (stderr), not
    // `r.log`. The "Errors written into r.log" doc on `Framework.resolve`
    // refers to entries the resolver itself pushed; this top-level
    // "Failed to resolve" line goes to the terminal.
    outputErr(errorErrNameName(err), "Failed to resolve '{s}' for framework ({s})", [asUtf8(utf8BytesAsRef(path.value)), asUtf8(desc)]);
    hadErrors.value = true;
  }

  static fromJs(opts: JSValue, bundlerOptions: Pinned<SplitBundlerOptions>): Pinned<Framework> {
    if (jsValueIsString(opts)) {
      const str = jsValueToBunString(opts);
      // Deprecated
      if (str.eqAscii(letters("react-server-components"))) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}warn${c.r}${c.d}:${c.r} deprecation notice: 'react-server-components' will be renamed to 'react'\n`,
        );
        flush();
        return Framework.react();
      }
      if (str.eqAscii(letters("react"))) return Framework.react();
    }
    if (!jsValueIsObject(opts)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Framework must be an object"));
    if (jsValueGet2(opts, "serverEntryPoint") !== null) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} deprecation notice: 'framework.serverEntryPoint' has been replaced with 'fileSystemRouterTypes[n].serverEntryPoint'\n`,
      );
      flush();
    }
    if (jsValueGet2(opts, "clientEntryPoint") !== null) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} deprecation notice: 'framework.clientEntryPoint' has been replaced with 'fileSystemRouterTypes[n].clientEntryPoint'\n`,
      );
      flush();
    }
    const rfr = jsValueGet2(opts, "reactFastRefresh");
    let reactFastRefresh: Pinned<ReactFastRefresh> | null;
    if (rfr === null) {
      reactFastRefresh = null;
    } else if (rfr.eq2(JSVALUE_TRUE)) {
      reactFastRefresh = ReactFastRefresh.default();
    } else if (rfr.eq2(JSVALUE_FALSE) || rfr.isUndefinedOrNull()) {
      reactFastRefresh = null;
    } else {
      if (!jsValueIsObject(rfr))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'framework.reactFastRefresh' must be an object or 'true'"));
      const prop = jsValueGet2(rfr, "importSource");
      if (prop === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'framework.reactFastRefresh' is missing 'importSource'"));
      }
      const str = jsValueToBunString(prop);
      reactFastRefresh = new ReactFastRefresh(str.intoUtf8());
    }
    const sc = jsValueGet2(opts, "serverComponents");
    let serverComponents: Pinned<ServerComponents> | null;
    if (sc === null) {
      serverComponents = null;
    } else if (sc.eq2(JSVALUE_FALSE) || sc.isUndefinedOrNull()) {
      serverComponents = null;
    } else {
      if (!jsValueIsObject(sc))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'framework.serverComponents' must be an object or 'undefined'"));
      // Intentionally not using a truthiness check
      const prop = jsValueGetOptional(sc, "separateSSRGraph");
      if (prop === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Missing 'framework.serverComponents.separateSSRGraph'"));
      }
      let separateSsrGraph: boolean;
      if (prop.eq2(JSVALUE_TRUE)) separateSsrGraph = true;
      else if (prop.eq2(JSVALUE_FALSE)) separateSsrGraph = false;
      else throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'framework.serverComponents.separateSSRGraph' must be a boolean"));
      const serverRuntimeImport = jsValueGetOptionalSlice(sc, letters("serverRuntimeImportSource"));
      if (serverRuntimeImport === null)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Missing 'framework.serverComponents.serverRuntimeImportSource'"));
      const serverComponents2 = ServerComponents.new(separateSsrGraph, serverRuntimeImport);
      const name = jsValueGetOptionalSlice(sc, letters("serverRegisterClientReferenceExport"));
      if (name !== null) serverComponents2.serverRegisterClientReference = name;
      serverComponents = serverComponents2;
    }
    const array = jsValueGetArray(opts, "builtInModules");
    let builtInModules: Pinned<StringArrayHashMap<BuiltInModule>>;
    if (array === null) {
      builtInModules = StringArrayHashMap.default2<BuiltInModule>();
    } else {
      const len = jsValueGetLength(array);
      const files = pinned(StringArrayHashMap.default2<BuiltInModule>());
      files.inner.ensureTotalCapacity(usizeOf(len));
      handleOom2(true);
      const it = jsValueArrayIterator(array);
      let i: usize = 0;
      for (let file = it.next(); file !== null; file = it.next()) {
        if (!jsValueIsObject(file)) {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'builtInModules[${i}]' is not an object`));
        }
        const path = jsValueGetOptionalSlice(file, letters("import"));
        if (path === null) {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'builtInModules[${i}]' is missing 'import'`));
        }
        const str = jsValueGetOptionalSlice(file, letters("path"));
        let value: BuiltInModule;
        if (str !== null) {
          value = { kind: BuiltInModuleKind.Import, value: { kind: CowKind.Owned, value: utf8BytesIntoVec(str) } };
        } else {
          const str = jsValueGetOptionalSlice(file, letters("code"));
          if (str !== null) {
            value = { kind: BuiltInModuleKind.Code, value: { kind: CowKind.Owned, value: utf8BytesIntoVec(str) } };
          } else {
            throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'builtInModules[${i}]' needs either 'path' or 'code'`));
          }
        }
        files.putAssumeCapacity(utf8BytesSlice(path), value);
        i++;
      }
      builtInModules = files;
    }
    const array2 = jsValueGetArray(opts, "fileSystemRouterTypes");
    if (array2 === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Missing 'framework.fileSystemRouterTypes'"));
    const len = jsValueGetLength(array2);
    if (len > 0x100n)
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Framework can only define up to 256 file-system router types"));
    const fileSystemRouterTypes = pinned(roomy<Pinned<FileSystemRouterType>>(usizeOf(len)));
    const it = jsValueArrayIterator(array2);
    let i: usize = 0;
    for (let fsrOpts = it.next(); fsrOpts !== null; fsrOpts = it.next()) {
      const r = jsValueGetOptionalSlice(fsrOpts, letters("root"));
      if (r === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}]' is missing 'root'`));
      }
      const s = jsValueGetOptionalSlice(fsrOpts, letters("serverEntryPoint"));
      if (s === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}]' is missing 'serverEntryPoint'`));
      }
      const clientEntryPoint = jsValueGetOptionalSlice(fsrOpts, letters("clientEntryPoint"));
      const prefix = jsValueGetOptionalSlice(fsrOpts, letters("prefix")) ?? {
        kind: Utf8BytesKind.Borrowed,
        value: letters("/"),
      };
      const ignoreUnderscores = jsValueGetBooleanStrict(fsrOpts, "ignoreUnderscores") ?? false;
      const layouts = jsValueGetBooleanStrict(fsrOpts, "layouts") ?? false;
      // `clientPages: true`, or `clientPages: { serverExports: [...] }`.
      let clientPages: boolean;
      const v = jsValueGet2(fsrOpts, "clientPages");
      let serverExports: Pinned<Vec<Utf8Bytes>>;
      if (v === null) {
        clientPages = false;
        serverExports = new Vec<Utf8Bytes>();
      } else if (v !== null && v.isBoolean()) {
        clientPages = v.asBoolean();
        serverExports = new Vec<Utf8Bytes>();
      } else if (v !== null && jsValueIsObject(v)) {
        const notAList = (): JsError =>
          jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}].clientPages.serverExports' must be an array of export names`);
        const list = jsValueGet2(v, "serverExports");
        if (!(list !== null && jsValueIsArray(list))) throw new ThrownJsError(notAList());
        const names = pinned(new Vec<Utf8Bytes>());
        const it = jsValueArrayIterator(list);
        for (let item = it.next(); item !== null; item = it.next()) {
          if (!jsValueIsString(item)) throw new ThrownJsError(notAList());
          names.push(jsValueToUtf8(item));
        }
        clientPages = true;
        serverExports = names;
      } else {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}].clientPages' must be a boolean or an object`),
        );
      }
      // The client entry point is what loads the pages in the browser.
      if (clientPages && clientEntryPoint === null) {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}].clientPages' needs a 'clientEntryPoint'`),
        );
      }
      const s2 = jsValueGet2(fsrOpts, "style");
      if (s2 === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'fileSystemRouterTypes[${i}]' is missing 'style'`));
      }
      const style = styleFromJs(s2);
      // errdefer style.deinit() — handled by Style's Drop
      const extsJs = jsValueGet2(fsrOpts, "extensions");
      let extensions: Pinned<Vec<Utf8Bytes>>;
      if (extsJs !== null) {
        block5: {
          if (jsValueIsString(extsJs)) {
            const str = jsValueToUtf8(extsJs);
            if (isText(utf8BytesSlice(str), "*")) {
              extensions = new Vec<Utf8Bytes>();
              break block5;
            }
          } else if (jsValueIsArray(extsJs)) {
            const it = jsValueArrayIterator(extsJs);
            const extensions2 = pinned(roomy<Utf8Bytes>(usizeOf(jsValueGetLength(extsJs))));
            for (let arrayItem = it.next(); arrayItem !== null; arrayItem = it.next()) {
              const slice = jsValueToUtf8(arrayItem);
              if (isText(utf8BytesSlice(slice), "*"))
                throw new ThrownJsError(
                  jsGlobalObjectThrowInvalidArguments('\'extensions\' cannot include "*" as an extension. Pass "*" instead of the array.'),
                );
              if (utf8BytesSlice(slice).length === 0)
                throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'extensions' cannot include \"\" as an extension."));
              extensions2.push(
                utf8BytesSlice(slice)[0] === ch(".")
                  ? slice
                  : { kind: Utf8BytesKind.Owned, value: pinned(concat(letters("."), utf8BytesSlice(slice))) },
              );
            }
            extensions = extensions2;
            break block5;
          }
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments("'extensions' must be an array of strings or \"*\" for all extensions"),
          );
        }
      } else {
        extensions = literals(FROM_JS_TABLE);
      }
      const dirsJs = jsValueGet2(fsrOpts, "ignoreDirs");
      let ignoreDirs: Pinned<Vec<Utf8Bytes>>;
      if (dirsJs !== null) {
        if (jsValueIsArray(dirsJs)) {
          const it = jsValueArrayIterator(dirsJs);
          const dirs = pinned(roomy<Utf8Bytes>(usizeOf(jsValueGetLength(dirsJs))));
          for (let arrayItem = it.next(); arrayItem !== null; arrayItem = it.next()) dirs.push(jsValueToUtf8(arrayItem));
          ignoreDirs = dirs;
        } else {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'ignoreDirs' must be an array of strings"));
        }
      } else {
        ignoreDirs = literals(FROM_JS_GIT_ETC);
      }
      fileSystemRouterTypes.push(
        new FileSystemRouterType(
          r,
          prefix,
          /* entryClient */ clientEntryPoint,
          /* entryServer */ s,
          ignoreUnderscores,
          ignoreDirs.moved(),
          extensions.moved(),
          style,
          layouts,
          clientPages,
          serverExports.moved(),
        ),
      );
      i++;
    }
    // errdefer for (file_system_router_types) |*fsr| fsr.style.deinit();
    // — Vec<FileSystemRouterType> drops contents on early return.
    // With server components, the client graph gets the client components of a page, not the page.
    const holds = serverComponents !== null && fileSystemRouterTypes.all().some(x => x.clientPages);
    if (holds)
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments("'fileSystemRouterTypes[n].clientPages' cannot be used with 'serverComponents'"),
      );
    const framework = pinned(
      new Framework(/* isBuiltInReact */ false, fileSystemRouterTypes.moved(), serverComponents, reactFastRefresh, builtInModules.moved()),
    );
    const pluginArray = jsValueGetOptional(opts, "plugins");
    if (pluginArray !== null) bundlerOptions.parsePluginArray(pluginArray);
    return framework;
  }
}

export function resolvePath(r: Resolver, path: Bytes): Utf8Bytes {
  const topLevelDir = FileSystem.get().topLevelDir();
  // No path: disabled, by a "browser" map for example.
  const pathConst = r.resolve(topLevelDir, path, ImportKind.Stmt).pathConst();
  if (pathConst === null) throw new ThrownResolverErrorError({ kind: ResolverErrorErrorKind.ModuleNotFound });
  const text = pathConst.text;
  // `text` is typed `'static`, but is `path` for an external or `data:` result.
  const interned = asInternedPath(text);
  return interned !== null ? { kind: Utf8BytesKind.Borrowed, value: interned } : { kind: Utf8BytesKind.Owned, value: pinned(Buf.of(text)) };
}

/**
 * Joins a directory option onto the working directory.
 * Returns `null` if the result is too long for `Resolver.readDirInfo`.
 */
export function resolveDirOption(dir: Bytes): Pinned<Buf> | null {
  const resolved = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), dir]));
  const result: Pinned<GenericPath<Pinned<HeapBackend>>> | null = orNull(() => resolved.checkLen(), ThrownNameTooLong);
  if (result === null) return null;
  return Buf.of(result.asSlice());
}

function literals(list: Lasting<Bytes[]>): Vec<Utf8Bytes> {
  "use inline";
  return mappedList<Bytes, Utf8Bytes>(list, item => ({ kind: Utf8BytesKind.Borrowed, value: item })).moved();
}

/**
 * Thin forwarding shim — the real impl lives on
 * `router::Style.fromJs`.
 */
function styleFromJs(value: JSValue): Style {
  return routerStyleStyleFromJs(value);
}
