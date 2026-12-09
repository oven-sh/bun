"use on demand";
import type { Any, JSObject } from "../../../../bun/rust/script.ts";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, shownFloat64 } from "../../../rust/formatting.ts";
import { asUtf8, xxHash64Of } from "../../../rust/highway.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr, identityOf } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import {
  AnyRouteKind,
  BuildOwnerKind,
  Config,
  GetOrStartLoadResultKind,
  JSBundleCompletionTask,
  PendingRequestRefPtrHtmlBundleRoute,
  ServePluginsCallbackKind,
  developmentOptionIsDevelopment,
  dropBlobAny,
  dropBuildOwner,
  dropPendingRequestRefPtrHtmlBundleRoute,
  respondForHtmlBundle,
} from "../../ahead.ts";
import { LOC_EMPTY, Log, type Source } from "../../ast/index.ts";
import { Loader as LoaderLoader } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { quote } from "../../bun-core/fmt.ts";
import { handleOom2, handleOom_UnitRuntimeErrorError, handleOom_WebcoreTypesBlobRuntimeErrorError, take } from "../../bun-core/global.ts";
import { Destination, printElapsed, printTintedTo } from "../../bun-core/output.ts";
import { Timespec } from "../../bun-core/util.ts";
import type { BuildResult } from "../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError } from "../../bundler/error.ts";
import { OutputKind } from "../../bundler/index.ts";
import { SourceMapOption, loaderToMimeType, sourceMapOptionFromApi } from "../../bundler/options.ts";
import { toJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { dropHtmlBundleRoute, dropHtmlBundleState, dropPendingResponse, dropStaticRoute } from "../../common/members.ts";
import { DOT_ENV_BEHAVIOR_Prefix, DotEnvBehavior } from "../../dotenv/env-loader.ts";
import { Headers } from "../../http-types/etag.ts";
import { Method, methodWhich } from "../../http-types/method.ts";
import { type MimeType, OptionalKind, format } from "../../http-types/mime-type.ts";
import type { Blob } from "../../jsc/webcore-types.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { errorWriterBuffered, flush } from "../../model/core/output.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import type { AnyServer } from "../../model/runtime/server.ts";
import type { Reply } from "../../model/uws-sys/response.ts";
import { nullHandle } from "../../opaque/index.ts";
import { ForceNodeEnv } from "../../options-types/bundle-enums.ts";
import { Loader as SchemaLoader, LoaderMap } from "../../options-types/schema.ts";
import { PathName, basename, withoutLeadingDotSlash } from "../../paths/index.ts";
import {
  BackRef2,
  RefPtr,
  aliasableBoxFrom_HTMLBundle2,
  newJsCell_HtmlBundleState,
  newJsCell_VecBoxU8sAndRefPtrStaticRoute,
  newJsCell_VecPendingResponse,
  rcDeref,
  refCountInit,
  refCountRcAssertValid_HtmlBundleRoute2,
  refCountRcRef_HtmlBundleRoute2,
} from "../../ptr/index.ts";
import type { BuildOwner } from "../api/js-bundle-completion-task.ts";
import { outputFileToBlob } from "../api/output-file-jsc.ts";
import { ThrownRuntimeErrorError } from "../error.ts";
import { StaticRoute } from "./static-route.ts";
import { AnyKind, type BlobAny, anySlice } from "../webcore/blob.ts";
import { type AnyRequest, AnyRequestKind, anyRequestMethod, anyRequestSetYield } from "../../uws-sys/request.ts";
import type { OneShotHasher } from "../../wyhash/index.ts";

export class ToDevServerIdOfRoute extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<Route>) {
    super();
  }

  get(): u32 | null {
    return this.it.devServerId;
  }

  set(x: u32 | null): void {
    this.it.devServerId = x;
  }
}

class ToRefCountOfHTMLBundle extends Ptr<u32> {
  constructor(private readonly it: HTMLBundle) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToRefCountOfRoute extends Ptr<u32> {
  constructor(private readonly it: Pinned<Route>) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

export function ptrHTMLBundleEq(self: HTMLBundle | null, other: HTMLBundle | null): boolean {
  return self === other;
}

export function ptrHTMLBundleHash(self: HTMLBundle | null, other: Pinned<OneShotHasher>): void {
  "use inline";
  other.writeUsize(identityOf(self));
}

/** `HTMLBundle`, declared in `HTMLBundle.bind.ts`. */
export class HTMLBundle {
  constructor(
    public refCount: u32,
    readonly global: BackRef2,
    readonly path: Bytes,
  ) {}

  static getRefCount(self: HTMLBundle | null): Aim<u32> | null {
    return new ToRefCountOfHTMLBundle(self!);
  }

  /** The JS wrapper takes over `self`. */
  static toJs(self: Pinned<RefPtr<HTMLBundle>>): JSValue {
    return toJs(self);
  }

  /** Initialize an HTMLBundle given a path. */
  static init(path: Bytes): Pinned<RefPtr<HTMLBundle>> {
    "use inline";
    return RefPtr.new<HTMLBundle, typeof RefPtr, HTMLBundle>(
      new HTMLBundle(refCountInit(), BackRef2.new(), kept(path)),
      RefPtr,
      aliasableBoxFrom_HTMLBundle2,
      RefPtr.from2_2,
    );
  }

  /** For `Route.onComplete` and the dev server's `finalizeBundle`, when a build has no page for the file. */
  noHtmlPageLog(): Log {
    const log = Log.init();
    log.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `Bundling ${displayed(quote(this.path))} did not produce an html page for it. A plugin may have resolved it to another file or loaded it as something other than html.`,
    );
    return log;
  }
}

/**
 * An HTMLBundle can be used across multiple server instances, an
 * HTMLBundle.Route can only be used on one server, but is also
 * reference-counted because a server can have multiple instances of the same
 * html file on multiple endpoints.
 */
export class Route implements Value {
  constructor(
    readonly bundle: Inline<Pinned<RefPtr<HTMLBundle>>>,
    /** One HTMLBundle.Route can be specified multiple times */
    public refCount: u32,
    public server: AnyServer | null,
    /** When using DevServer, this value is never read or written to. */
    public state: State,
    /**
     * Written and read by DevServer to identify if this route has been
     * registered with the bundler.
     */
    public devServerId: u32 | null,
    /** When state == .pending, incomplete responses are stored here. */
    readonly pendingResponses: Inline<Pinned<Vec<Pinned<PendingResponse>>>>,
    /** The chunk routes the last successful build appended to the server's static routes. */
    readonly assets: Inline<Pinned<Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>>>,
  ) {}

  static getRefCount(self: Pinned<Route> | null): Aim<u32> | null {
    return new ToRefCountOfRoute(self!);
  }

  static destructor(this_: Pinned<Route> | null): void {
    dropHtmlBundleRoute(take(this_));
  }

  static init(bundle: Pinned<RefPtr<HTMLBundle>>): Pinned<RefPtr<Pinned<Route>>> {
    const pendingResponses = pinned(newJsCell_VecPendingResponse(new Vec<Pinned<PendingResponse>>()));
    const refCount = refCountInit();
    const state = newJsCell_HtmlBundleState({ kind: StateKind.Pending });
    const assets = pinned(newJsCell_VecBoxU8sAndRefPtrStaticRoute(new Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>()));
    return RefPtr.newRoute(
      new Route(bundle.moved(), refCount, /* server */ null, state, /* devServerId */ null, pendingResponses.moved(), assets.moved()),
    );
  }

  /** Copies the chunk routes of `old`, the route `server.reload()` replaces, so pages that clients already loaded keep working. */
  adoptAssets(this: Pinned<Route>, old: Pinned<Route>): Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]> {
    if (this.bundle.asPtr() !== old.bundle.asPtr() || this.assets.length !== 0)
      return new Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>();
    const value = pinned(
      vecOf<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>(old.assets.all().map(x => [kept(x[0]), x[1].clone(StaticRoute)])),
    );
    const slot = this.assets;
    const slotOld = pinned(slot.moved());
    slot.become(value);
    for (const item of slotOld.all()) item[1].drop(StaticRoute);
    return vecOf<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>(this.assets.all().map(x => [kept(x[0]), x[1].clone(StaticRoute)]));
  }

  static onRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    Route.onAnyRequest(self, req, resp, false);
  }

  static onHeadRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    Route.onAnyRequest(self, req, resp, true);
  }

  static onAnyRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>, isHead: boolean): void {
    "use noinline";
    try {
      const server = self.value.server;
      if (server === null) {
        resp.endWithoutBody(true);
        return;
      }
      if (server.config().isDevelopment()) {
        const dev = server.devServerMut();
        if (dev !== null) {
          // DevServer's HMR path is *uws.Request-typed; H3 isn't routed
          // there (no h3_app on plain-HTTP debug servers in practice),
          // but stay defensive.
          if (req.kind === AnyRequestKind.H1) {
            const h = req.value;
            // S008: `uws::Request` is an `opaque_ffi!` ZST — safe deref.
            let p: Gc<Ref<Any>>;
            if (h === null) nullHandle();
            p = h;
            respondForHtmlBundle(dev, self, p, resp);
            handleOom2(true);
          } else {
            resp.writeStatus(letters("503 Service Unavailable"));
            resp.end(letters("DevServer HMR is HTTP/1.1 only"), true);
          }
          return;
        }
        // Simpler development workflow which rebundles on every request.
        const state = self.value.state;
        if (state.kind === StateKind.Html || state.kind === StateKind.Err) {
          const value: State = { kind: StateKind.Pending };
          const old = self.value.state;
          self.value.state = value;
          dropHtmlBundleState(old);
        }
      }
      // One re-dispatch
      // after `Pending` schedules the bundle.
      for (;;) {
        const state = self.value.state;
        switch (state.kind) {
          case StateKind.Pending:
            handleOom_UnitRuntimeErrorError(failureOf(() => Route.scheduleBundle(self, server), ThrownRuntimeErrorError));
            continue;
          case StateKind.Building: {
            // create the PendingResponse, add it to the list
            const method = methodWhich(anyRequestMethod(req));
            if (method === null) {
              resp.writeStatus(letters("405 Method Not Allowed"));
              resp.endWithoutBody(true);
              return;
            }
            const route = self.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2);
            const pending = pinned(new PendingResponse(method, resp, /* isResponsePending */ true, route.moved()));
            self.value.pendingResponses.push(pending);
            resp.onAbortedRefRoute(routeOnPendingResponseAborted, self);
            resp.suspendTimeout();
            req = anyRequestSetYield(req, false);
            break;
          }
          case StateKind.Err:
            Route.endBuildFailed(resp);
            break;
          case StateKind.Html: {
            const html = state.value;
            if (isHead) StaticRoute.onHeadRequest(html.clone(StaticRoute), req, resp);
            else StaticRoute.onRequest(html.clone(StaticRoute), req, resp);
            break;
          }
        }
        return;
      }
    } finally {
      self.drop(OfHtmlBundleRoute);
    }
  }

  /** Schedule a bundle to be built. */
  static scheduleBundle(self: Pinned<RefPtr<Pinned<Route>>>, server: AnyServer): void {
    const plugins = server.getOrLoadPlugins({ kind: ServePluginsCallbackKind.HtmlBundleRoute, value: self });
    switch (plugins.kind) {
      case GetOrStartLoadResultKind.Err: {
        const state: State = { kind: StateKind.Err, value: Log.init() };
        const old = self.value.state;
        self.value.state = state;
        dropHtmlBundleState(old);
        break;
      }
      case GetOrStartLoadResultKind.Ready: {
        const plugins2 = plugins.value;
        Route.onPluginsResolved(
          PendingRequestRefPtrHtmlBundleRoute.new(self.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2)),
          plugins2,
        );
        break;
      }
      case GetOrStartLoadResultKind.Pending: {
        const state: State = { kind: StateKind.Building };
        const old = self.value.state;
        self.value.state = state;
        dropHtmlBundleState(old);
        break;
      }
    }
  }

  /**
   * The build task will not deliver (the context that started it stopped, or the VM is going):
   * what waits for the page is answered as for a failed build.
   */
  onBuildAbandoned(this: Pinned<Route>): void {
    const state: State = { kind: StateKind.Err, value: Log.init() };
    const old = this.state;
    this.state = state;
    dropHtmlBundleState(old);
    this.resumePendingResponses();
  }

  /** Production only hides the reason from the client, see `endBuildFailed`. */
  setBuildError(this: Pinned<Route>, log: Log): void {
    log.print(errorWriterBuffered());
    flush();
    const state: State = { kind: StateKind.Err, value: log };
    const old = this.state;
    this.state = state;
    dropHtmlBundleState(old);
  }

  static onPluginsResolved(this_: Pinned<PendingRequestRefPtrHtmlBundleRoute>, plugins: JSObject | null): void {
    let thisLives = true;
    try {
      const server = this_.value.value.server!;
      const development = server.config().development;
      const vm = bunVm();
      const config = Config.default();
      // `Config` owns its fields and
      // drops on early-return.
      config.entryPoints.insert(this_.value.value.bundle.value.path);
      // An import attribute or a bunfig `[loader]` entry may have made this html. `ext` is `""` without one.
      config.loaders = new LoaderMap(vecOf([kept(PathName.init(this_.value.value.bundle.value.path).ext)]), vecOf([SchemaLoader.html]));
      const xform = vm.transpiler.options.transformOptions;
      const publicPath = xform.servePublicPath;
      if (publicPath !== null) {
        if (publicPath.length !== 0) config.publicPath.appendSlice(publicPath);
        else config.publicPath.appendChar(ch("/"));
      } else {
        config.publicPath.appendChar(ch("/"));
      }
      if (xform.serveEnvBehavior !== DotEnvBehavior._none) {
        config.envBehavior = xform.serveEnvBehavior;
        if (config.envBehavior === DOT_ENV_BEHAVIOR_Prefix) {
          const serveEnvPrefix = xform.serveEnvPrefix;
          config.envPrefix.appendSlice(serveEnvPrefix ?? NOTHING);
        }
      }
      if (xform.serveSplitting) config.codeSplitting = xform.serveSplitting as boolean;
      config.target = Target.Browser;
      const isDevelopment = developmentOptionIsDevelopment(development);
      const minifyIdentifiers = xform.serveMinifyIdentifiers;
      if (minifyIdentifiers !== null) config.minify.identifiers = minifyIdentifiers;
      else if (!isDevelopment) config.minify.identifiers = true;
      const minifyWhitespace = xform.serveMinifyWhitespace;
      if (minifyWhitespace !== null) config.minify.whitespace = minifyWhitespace;
      else if (!isDevelopment) config.minify.whitespace = true;
      const minifySyntax = xform.serveMinifySyntax;
      if (minifySyntax !== null) config.minify.syntax = minifySyntax;
      else if (!isDevelopment) config.minify.syntax = true;
      // Mirrors `bake::addImportMetaDefines` (the HMR dev server's key
      // list; keep the two in sync) so `import.meta.env.*` folds to constants
      // instead of reaching the browser as a property access that throws.
      let devBool: Bytes;
      let prodBool: Bytes;
      let modeStr: Bytes;
      if (isDevelopment) {
        devBool = letters("true");
        prodBool = letters("false");
        modeStr = letters('"development"');
      } else {
        devBool = letters("false");
        prodBool = letters("true");
        modeStr = letters('"production"');
      }
      config.define.put(letters("import.meta.env.DEV"), devBool);
      config.define.put(letters("import.meta.env.PROD"), prodBool);
      config.define.put(letters("import.meta.env.MODE"), modeStr);
      config.define.put(letters("import.meta.env.SSR"), letters("false"));
      config.define.put(letters("import.meta.env.STATIC"), letters("false"));
      const define = xform.serveDefine;
      if (define !== null) {
        // `StringMap` exposes only put/insert (no bulk re-index);
        // profile if hot.
        const bytess = define.keys.all();
        const defineBytess = define.values.all();
        const count = Math.min(bytess.length, defineBytess.length);
        for (let i = 0; i < count; i++) {
          const k = bytess[i];
          const v = defineBytess[i];
          config.define.put(k, v);
        }
      }
      if (!isDevelopment) {
        config.define.put(letters("process.env.NODE_ENV"), letters('"production"'));
        config.jsx.development = false;
      } else {
        config.forceNodeEnv = ForceNodeEnv.Development;
        config.jsx.development = true;
      }
      // Production defaults to no sourcemaps so original sources are not served publicly.
      const mode = xform.serveSourcemap;
      config.sourceMap = mode !== null ? sourceMapOptionFromApi(mode) : isDevelopment ? SourceMapOption.Linked : SourceMapOption.None;
      const state: State = { kind: StateKind.Building };
      const old = this_.value.value.state;
      this_.value.value.state = state;
      dropHtmlBundleState(old);
      thisLives = false;
      const startedAtNs = Timespec.nowAllowMockedTime().ns();
      const owner: BuildOwner = { kind: BuildOwnerKind.Route, route: this_, plugins, startedAtNs };
      let ownerLives = true;
      try {
        // The build is the server's: it continues the script that made the server.
        const contextId = server.contextId();
        ownerLives = false;
        JSBundleCompletionTask.schedule(config, contextId, owner, null);
        return;
      } finally {
        if (ownerLives) dropBuildOwner(owner);
      }
    } finally {
      if (thisLives) dropPendingRequestRefPtrHtmlBundleRoute(this_);
    }
  }

  onPluginsRejected(this: Pinned<Route>): void {
    const state: State = { kind: StateKind.Err, value: Log.init() };
    const old = this.state;
    this.state = state;
    dropHtmlBundleState(old);
    this.resumePendingResponses();
  }

  setServer(this: Pinned<Route>, server: AnyServer): void {
    this.server = server;
  }

  static staticRouteLikeOnRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    Route.onRequest(self, req, resp);
  }

  /** Called by the build task, which holds the `PendingBuild` across the call. */
  onComplete(this: Pinned<Route>, result: Pinned<BuildResult> | ThrownBundlerErrorError, log: Log, startedAtNs: u64): void {
    const server = this.server!;
    if (result instanceof ThrownBundlerErrorError) {
      this.setBuildError(log);
    } else {
      // Find the HTML entry point and create static routes
      const outputFiles = result.outputFiles;
      if (server.config().isDevelopment()) {
        const now = Timespec.nowAllowMockedTime().ns();
        const duration = saturatingSubU64(now, startedAtNs);
        const durationF64: number = Number(duration) / 1000000000;
        printElapsed(durationF64);
        let byteLength: u64 = 0n;
        for (const outputFile of outputFiles.all()) byteLength = wrapU64(byteLength + u64(outputFile.sizeWithoutSourcemap));
        const p0 = basename(this.bundle.value.path);
        const p: number = Number(byteLength) / 1000;
        const how = Formatter.with(1879048224, null, 2);
        printTintedTo(
          Destination.Stderr,
          c => ` ${c.green}bundle${c.r} ${asUtf8(p0)} ${c.d}${how.number(shownFloat64(p, how.precision))} KB${c.r}\n`,
        );
        flush();
      }
      // A plugin can resolve or load the entry point as something other than html.
      const all = outputFiles.all();
      const htmlIndex = positionFrom(0, all.length, i => {
        const outputFile = all[i];
        return outputFile.outputKind === OutputKind.EntryPoint && outputFile.loader === LoaderLoader.Html;
      });
      if (htmlIndex === null) {
        this.setBuildError(this.bundle.value.noHtmlPageLog());
      } else {
        // The HTML entry point is registered after the loop: `clone()`
        // needs it by `&mut` before it is shared. Static routes are keyed
        // by `destPath`, so registration order is immaterial.
        let thisHtmlRoute: [Pinned<StaticRoute>, Bytes] | null = null;
        let thisHtmlRouteLives = true;
        try {
          const value = pinned(new Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>());
          const slot = this.assets;
          const old = pinned(slot.moved());
          slot.become(value);
          for (const item of old.all()) item[1].drop(StaticRoute);
          // Create static routes for each output file
          // Index loop because the SourceMap branch reads a sibling entry.
          const end = outputFiles.length;
          for (let i = 0; i < end; i++) {
            let blob2: Blob | ThrownRuntimeErrorError;
            try {
              blob2 = outputFileToBlob(outputFiles.room[i]);
            } catch (e) {
              if (!(e instanceof ThrownRuntimeErrorError)) throw e;
              blob2 = e;
            }
            const blob: BlobAny = { kind: AnyKind.Blob, value: handleOom_WebcoreTypesBlobRuntimeErrorError(blob2) };
            let blobLives = true;
            try {
              const headers = Headers.default();
              let fallbackMime: MimeType;
              let contentType: Bytes;
              if (blob.kind === AnyKind.Blob) {
                const ct = blob.value.contentTypeOrMimeType();
                if (ct !== null) {
                  contentType = ct;
                } else {
                  // should be populated by `outputFile.toBlob`
                  fallbackMime = loaderToMimeType(outputFiles.room[i].loader, []);
                  contentType = cowDeref_U8s(fallbackMime.value);
                }
              } else {
                unreachable();
              }
              headers.append(letters("Content-Type"), contentType);
              const isHtml = outputFiles.room[i].loader === LoaderLoader.Html;
              // Source maps don't carry a precomputed chunk hash; hash
              // their bytes so every served file gets a unique ETag.
              const h = outputFiles.room[i].hash.value;
              const hash = h === 0n ? xxHash64Of(0n, anySlice(blob)) : h;
              const hashbuf = zeros(40);
              headers.append(letters("ETag"), format(hash, hashbuf));
              // Non-HTML outputs are served at content-hashed paths, so they
              // can be cached forever. HTML must be revalidated each request.
              if (!server.config().isDevelopment())
                headers.append(letters("Cache-Control"), isHtml ? letters("no-cache") : letters("public, max-age=31536000, immutable"));
              // Add a SourceMap header if we have a source map index
              // and it's in development mode.
              if (server.config().isDevelopment() && outputFiles.room[i].sourceMapIndex !== 0xffffffff) {
                let routePath = outputFiles.room[outputFiles.room[i].sourceMapIndex].destPath;
                if (!isSame(withoutLeadingDotSlash(routePath), routePath)) routePath = routePath.subarray(1);
                headers.append(letters("SourceMap"), routePath);
              }
              blobLives = false;
              const staticRoute = StaticRoute.new(blob, headers, server, 200);
              let staticRouteLives = true;
              try {
                let routePath = outputFiles.room[i].destPath;
                // The route path gets cloned inside of appendStaticRoute.
                if (!isSame(withoutLeadingDotSlash(routePath), routePath)) routePath = routePath.subarray(1);
                if (i === htmlIndex) {
                  staticRouteLives = false;
                  const next = kept(routePath);
                  if (thisHtmlRouteLives) {
                    if (thisHtmlRoute !== null) dropStaticRoute(thisHtmlRoute[0]);
                  }
                  thisHtmlRoute = [staticRoute, next];
                  thisHtmlRouteLives = true;
                  continue;
                }
                staticRouteLives = false;
                const staticRoute2 = RefPtr.newStaticRoute(staticRoute);
                let staticRoute2Lives = true;
                try {
                  this.assets.push([kept(routePath), staticRoute2.clone(StaticRoute)]);
                  staticRoute2Lives = false;
                  server.appendStaticRoute(routePath, { kind: AnyRouteKind.Static, value: staticRoute2 }, { kind: OptionalKind.Any });
                } finally {
                  if (staticRoute2Lives) staticRoute2.drop(StaticRoute);
                }
              } finally {
                if (staticRouteLives) dropStaticRoute(staticRoute);
              }
            } finally {
              if (blobLives) dropBlobAny(blob);
            }
          }
          thisHtmlRouteLives = false;
          const [htmlRoute, htmlRoutePath] = thisHtmlRoute!;
          let htmlRouteLives = true;
          try {
            const htmlRouteClone = htmlRoute.clone();
            let htmlRouteCloneLives = true;
            try {
              // This copy would replace an HTML route mounted at the same path, and the page would never build again.
              if (
                !server
                  .config()
                  .staticRoutes.all()
                  .some(x => {
                    return x.route.kind === AnyRouteKind.Html && isSame(x.path, htmlRoutePath);
                  })
              ) {
                htmlRouteLives = false;
                server.appendStaticRoute(
                  htmlRoutePath,
                  { kind: AnyRouteKind.Static, value: RefPtr.newStaticRoute(htmlRoute) },
                  { kind: OptionalKind.Any },
                );
              }
              htmlRouteCloneLives = false;
              const state: State = { kind: StateKind.Html, value: htmlRouteClone };
              const old = this.state;
              this.state = state;
              dropHtmlBundleState(old);
              server.reloadStaticRoutes();
            } finally {
              if (htmlRouteCloneLives) htmlRouteClone.drop(StaticRoute);
            }
          } finally {
            if (htmlRouteLives) dropStaticRoute(htmlRoute);
          }
        } finally {
          if (thisHtmlRouteLives) {
            if (thisHtmlRoute !== null) dropStaticRoute(thisHtmlRoute[0]);
          }
        }
      }
    }
    this.resumePendingResponses();
  }

  static staticRouteLikeOnHeadRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    Route.onHeadRequest(self, req, resp);
  }

  resumePendingResponses(this: Pinned<Route>): void {
    // R-2: `JsCell::replace` moves the Vec out so the per-response loop
    // (which writes responses and may run uws callbacks) holds no borrow
    // into `this.pendingResponses`.
    const value = pinned(new Vec<Pinned<PendingResponse>>());
    const slot = this.pendingResponses;
    const slotPending = pinned(slot.moved());
    slot.become(value);
    for (const pendingResponse of slotPending.all()) {
      using pendingResponse2: Pinned<PendingResponse> = pendingResponse;
      const { resp, method } = pendingResponse;
      // Aborted
      if (!pendingResponse.isResponsePending) continue;
      pendingResponse.isResponsePending = false;
      resp.clearAborted();
      const state = this.state;
      if (state.kind === StateKind.Html) {
        const html = state.value;
        if (method === Method.HEAD) StaticRoute.onHead(html.clone(StaticRoute), resp);
        else StaticRoute.on(html.clone(StaticRoute), resp);
      } else if (state.kind === StateKind.Err) {
        Route.endBuildFailed(resp);
      } else {
        resp.writeHeaderInt(letters("Content-Length"), 0n);
        resp.endWithoutBody(true);
      }
    }
  }

  static endBuildFailed(resp: Pinned<Reply>): void {
    "use inline";
    resp.writeStatus(letters("500 Build Failed"));
    resp.writeHeaderInt(letters("Content-Length"), 0n);
    // `endWithoutBody` only marks the connection. Outside a uWS handler nothing else closes it.
    resp.endWithoutBody(true);
  }
}

export function refPtrServedBy(self: Pinned<RefPtr<Pinned<Route>>>): AnyServer | null {
  return self.value.server;
}

export const enum StateKind {
  Pending,
  /** The plugin load or the `JSBundleCompletionTask` holds a `PendingBuild`. */
  Building,
  Err,
  Html,
}
export type State =
  | { readonly kind: StateKind.Pending }
  | { readonly kind: StateKind.Building }
  | { readonly kind: StateKind.Err; readonly value: Log }
  | { readonly kind: StateKind.Html; readonly value: Pinned<RefPtr<Pinned<StaticRoute>>> };

/** Represents an in-flight response before the bundle has finished building. */
export class PendingResponse implements Value {
  constructor(
    readonly method: Method,
    readonly resp: Pinned<Reply>,
    public isResponsePending: boolean,
    /** Keeps the route alive while this response waits on it. */
    readonly _route: Inline<Pinned<RefPtr<Pinned<Route>>>>,
  ) {}

  [Symbol.dispose](this: Pinned<PendingResponse>): void {
    "use inline";
    dropPendingResponse(this);
  }

  dropSelf(this: Pinned<PendingResponse>): void {
    "use inline";
    if (this.isResponsePending) {
      this.resp.clearAborted();
      this.resp.endWithoutBody(true);
    }
  }
}

/** uws onAborted for a response waiting in `pendingResponses`. */
function routeOnPendingResponseAborted(self: Pinned<RefPtr<Pinned<Route>>>, resp: Pinned<Reply>): void {
  try {
    // R-2: scope the `&mut Vec` to the find+remove only — dropping the
    // removed entry releases a route ref and must not overlap a live
    // `with_mut` borrow.
    const v = self.value.pendingResponses;
    const all = v.all();
    const index = positionFrom(0, all.length, i => all[i].resp.eq(resp));
    const removed = index !== null ? v.remove(index) : null;
    let removedLives = true;
    try {
      if (removed !== null) {
        removedLives = false;
        removed.isResponsePending = false;
        dropPendingResponse(removed);
        return;
      }
      return;
    } finally {
      if (removedLives) {
        if (removed !== null) dropPendingResponse(removed);
      }
    }
  } finally {
    self.drop(OfHtmlBundleRoute);
  }
}

export class OfHtmlBundleRoute {
  static staticRouteLikeOnHeadRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    return Route.staticRouteLikeOnHeadRequest(self, req, resp);
  }

  static staticRouteLikeOnRequest(self: Pinned<RefPtr<Pinned<Route>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    return Route.staticRouteLikeOnRequest(self, req, resp);
  }

  static getRefCount(self: Pinned<Route> | null): Aim<u32> | null {
    "use inline";
    return Route.getRefCount(self);
  }

  static destructor(this_: Pinned<Route> | null): void {
    "use inline";
    return Route.destructor(this_);
  }

  static rcDeref(this_: Pinned<Route> | null): void {
    "use inline";
    return rcDeref<Pinned<Route>, typeof OfHtmlBundleRoute>(this_, OfHtmlBundleRoute);
  }
}
