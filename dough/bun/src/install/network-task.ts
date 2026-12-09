"use on demand";
"use among threads";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase, formatted } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304 } from "../bun-core/env-var.ts";
import { quote, redactedNpmUrl } from "../bun-core/fmt.ts";
import { replaceOwned, withoutTrailingSlash } from "../bun-core/index.ts";
import "../bun-core/output.ts";
import {
  containsChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  isValidUtf8,
} from "../bun-core/string/immutable.ts";
import { CoreString, Tag, stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { StringPointer, encode, encodeLen } from "../bun-core/util.ts";
import { dropAsyncHTTP, dropTarballStream } from "../common/members.ts";
import { Method } from "../http-types/method.ts";
import { FetchRedirect, HeaderEntry } from "../http-types/mime-type.ts";
import { AsyncHTTP, Options } from "../http/async-http.ts";
import { HeaderBuilder } from "../http/header-builder.ts";
import {
  BodySizeKind,
  HTTPClientResult,
  type HTTPResponseMetadata,
  HTTPVerboseLevel,
  PoolOptions,
  RedirectCredentialsPolicy,
} from "../http/index.ts";
import { Signals, Store } from "../http/signals.ts";
import { ErrorKind, type InstallErrorError, errorFromHttpErrorError } from "./error.ts";
import { type ExtractTarball, buildUrl, usesStreamingExtraction } from "./extract-tarball.ts";
import {
  type ManifestCacheKey,
  type PackageManifest,
  type Scope,
  isNormalizedTarballUrl,
  nameSuggestsLibc,
  normalizeTarballUrl,
} from "./npm.ts";
import {
  INBOX,
  idleTimeoutSeconds,
  logMut,
  packageManagerHttpProxy,
  proxySettings as installPackageManagerProxySettings,
  tlsRejectUnauthorized,
  verboseInstall,
} from "./package-manager.ts";
import type { Id, Task } from "./package-manager-task.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { TarballStream } from "./tarball-stream.ts";
import { fallbackClaim, fallbackPut_PackageManagerTaskTask64 } from "../model/collections/hive-array.ts";
import { stringOrTinyStringInitAppendIfNeeded_NetworkTaskFilenameStoreAppender } from "../model/core/string/immutable.ts";
import { HTTPClientResultCallback } from "../model/http.ts";
import { manifestRequest, notify } from "../model/install/network-task.ts";
import { wake } from "../model/install/package-manager-real.ts";
import { onChunk } from "../model/install/tarball-stream.ts";
import { unboundedQueuePush } from "../model/threading/unbounded-queue.ts";
import { detachLifetime, uniqueFromRaw } from "../ptr/index.ts";
import { FileSystem, filenameStoreAppend } from "../resolver/index.ts";
import { stringSlice } from "../semver/index.ts";
import { newLink } from "../threading/index.ts";
import { AuthorityEnd, URL, join, percentEncodingDecodeLenientAlloc } from "../url/index.ts";

export function withLoadedManifestOfCallback(callback: Callback, value: Pinned<PackageManifest> | null): Callback {
  switch (callback.kind) {
    case CallbackKind.PackageManifest:
      return {
        kind: CallbackKind.PackageManifest,
        loadedManifest: value,
        name: callback.name,
        isExtendedManifest: callback.isExtendedManifest,
        registry: callback.registry,
      };
    default:
      unreachable();
  }
}

export function filenameStoreAppenderAppend(self: Ref<true>, s: Bytes): Bytes {
  "use inline";
  return filenameStoreAppend(true, s);
}

/** `bytes`, copied into the global filename store unless they fit inline. */
export function storedString(bytes: Bytes): Bytes {
  "use inline";
  return stringOrTinyStringInitAppendIfNeeded_NetworkTaskFilenameStoreAppender(bytes, new Ref<true>(FileSystem.get().filenameStore));
}

export class NetworkTask implements Value {
  readonly nextAt: Inline<Lasting<(Pinned<NetworkTask> | null)[]>, 1>;

  get next(): Pinned<NetworkTask> | null {
    return this.nextAt[0];
  }

  set next(x: Pinned<NetworkTask> | null) {
    this.nextAt[0] = x;
  }

  constructor(
    /** `null` while the HTTP thread has it. */
    public http: AsyncHTTP | null,
    readonly response: Inline<Pinned<HTTPClientResult>>,
    public taskId: Id,
    public urlBuf: Bytes,
    public headerBuf: Bytes,
    public retried: u16,
    readonly responseBuffer: Inline<Pinned<MutableString>>,
    public callback: Callback,
    next: Pinned<NetworkTask> | null,
    /**
     * Producer/consumer buffer that feeds tarball bytes from the HTTP thread
     * to a worker that extracts them. `null` when streaming extraction is
     * disabled or this task is not a tarball download.
     */
    public tarballStream: TarballStream | null,
    /**
     * Extract `Task` pre-created on the main thread so the HTTP thread can
     * schedule it on the worker pool as soon as the first body chunk arrives.
     * A slot of `PreallocatedTaskStore`, which `discardUnusedStreamingState` returns.
     */
    public streamingExtractTask: Task | null,
    /**
     * Set by the HTTP thread the first time it commits this request to
     * the streaming path. Once true, `notify` never pushes this task to
     * `INBOX.networkTasks` — the extract Task published by
     * `TarballStream.finish()` owns the NetworkTask's lifetime instead
     * (its `resolveTasks` handler returns it to the pool). Also read by
     * the main-thread fallback / retry paths in `runTasks` to assert
     * the stream was never started.
     */
    public streamingCommitted: boolean,
    /** Backing store for the streaming signal the HTTP client polls. */
    readonly signalStore: Inline<Pinned<Store>>,
  ) {
    this.nextAt = [next];
  }

  static notify(this_: Pinned<NetworkTask> | null, finished: AsyncHTTP | null, result: Pinned<HTTPClientResult>): void {
    let finishedLives = true;
    try {
      // `this` is the NetworkTask erased into the callback ctx in
      // `getCompletionCallback`; the HTTP thread is the sole writer for
      // this call. It stays a raw receiver: both exits below (`on_chunk(..,
      // true, ..)` and the queue push) hand `this` to another thread, so no
      // `&mut NetworkTask` may outlive them and every pointer handed off is
      // derived from the raw `this`.
      if (finished !== null) {
        finishedLives = false;
        const old = this_!.http;
        if (old !== null) dropAsyncHTTP(old);
        this_!.http = finished;
      }
      const stream: TarballStream | null | undefined = this_!.tarballStream ?? undefined;
      // Fall through to the normal completion path for anything that
      // did not commit: the buffered extractor / retry logic in
      // `runTasks` handles it exactly as it would without
      // streaming support.
      if (stream !== undefined) {
        // Runs on the HTTP thread. With response-body streaming enabled,
        // `notify` is called once per body chunk (has_more=true) and once
        // more at the end (has_more=false). `result.body` borrows the
        // HTTP client's scratch buffer and is cleared after this callback
        // returns, so we must consume it before returning.
        // `metadata` is only populated on the first callback that
        // carries response headers. Cache the status code so both the
        // main thread and later chunk callbacks can see it.
        const m = result.metadata;
        result.metadata = null as HTTPResponseMetadata | null;
        if (m !== null) {
          stream.statusCode = m.response.statusCode;
          const bodySize = result.bodySize;
          if (bodySize.kind === BodySizeKind.ContentLength) {
            const len = bodySize.value;
            stream.contentLength = len;
          }
          // New attempt's headers arrived — drop any bytes buffered from
          // a prior failed attempt (pre-refactor `HTTPClient.start()`
          // did this via `bodyOutStr.reset()`).
          this_!.response.metadata = m as HTTPResponseMetadata | null;
          this_!.responseBuffer.reset();
        }
        const chunk = result.bodyBytes();
        // Only commit to streaming extraction once we've seen a 2xx
        // status *and* the tarball is large enough to be worth the
        // overhead. For small bodies, or any 4xx/5xx / transport error,
        // fall back to the buffered path so the existing retry and
        // error-reporting code in `runTasks` keeps working.
        const statusCode = stream.statusCode;
        const okStatus = statusCode >= 200 && statusCode <= 299;
        const bodySize = result.bodySize;
        let bigEnough: boolean;
        if (bodySize.kind === BodySizeKind.ContentLength) {
          const len = bodySize.value;
          bigEnough = len >= TarballStream.minSize();
        } else {
          // No Content-Length (chunked encoding): we can't know up
          // front, so stream — it avoids an unbounded buffer.
          bigEnough = true;
        }
        const committed = this_!.streamingCommitted;
        if (committed || (okStatus && bigEnough && result.fail === null)) {
          if (result.hasMore) {
            if (chunk.length !== 0) {
              // The drain task is scheduled by `onChunk`
              // (guarded by its own `draining` flag) so it
              // runs at most once at a time, releases the
              // worker on ARCHIVE_RETRY, and is re-enqueued by
              // the next chunk. Pending-task accounting stays
              // balanced: `TarballStream.finish()` publishes
              // exactly one of the extract Task (to
              // `resolveTasks`) or, when the connection failed
              // mid-body, this NetworkTask (to
              // `networkTasks`).
              this_!.streamingCommitted = true;
              onChunk(stream, chunk, false, null);
            }
            return;
          }
          // Final callback. If we've already started streaming, hand
          // over the last bytes and close; the drain task will run
          // once more, finish up and push to `resolveTasks`. If not
          // (whole body arrived in one go, or too small), fall through
          // so the buffered extractor handles it.
          if (committed) {
            const source = result.fail;
            onChunk(stream, chunk, true, source !== null ? errorFromHttpErrorError(source) : null);
            // Do NOT touch `this` — or anything it owns — after
            // this point: `on_chunk(…, true, …)` sets `closed` and
            // schedules a drain that may reach `finish()` on a
            // worker thread before we return here. `finish()`
            // frees `responseBuffer`, publishes the extract Task
            // to `resolveTasks`, and the main thread's processing
            // of that Task returns this NetworkTask to
            // `preallocated_network_tasks` (poisoning it under
            // ASAN). The NetworkTask is therefore *not* pushed to
            // `networkTasks` here; the extract Task
            // owns its lifetime from now on.
            return;
          }
        } else if (result.hasMore) {
          // Non-2xx response (or too small to stream) still
          // delivering its body: accumulate in `responseBuffer` so
          // the main thread can inspect it. Do not enqueue until the
          // stream ends.
          this_!.responseBuffer.list.add(chunk);
          return;
        }
      }
      const this2 = uniqueFromRaw(this_);
      // Stash this callback's body bytes into our own accumulation buffer
      // before `withoutBorrowedBody` drops `result.body`. Covers the
      // non-streaming manifest path and the tarball fall-through above.
      // First callback of a fresh attempt on the non-streaming path —
      // clear stale bytes from a prior retry. The streaming fall-through
      // already `.take()`d metadata and reset above, so this is a no-op
      // there and accumulated chunks are preserved.
      if (result.metadata !== null) this2.responseBuffer.reset();
      result.bodyInto(this2.responseBuffer.list);
      // The final `result` lacks the metadata of an earlier streaming callback.
      if (result.metadata === null) {
        const old = this2.response.metadata;
        this2.response.metadata = null;
        result.metadata = old;
      }
      this2.response.become(result.withoutBorrowedBody());
      unboundedQueuePush(INBOX.networkTasks, this2);
      wake(INBOX);
      return;
    } finally {
      if (finishedLives) {
        if (finished !== null) dropAsyncHTTP(finished);
      }
    }
  }

  /** `needsExtended` means the caller can't use the abbreviated document. */
  forManifest(
    this: Pinned<NetworkTask>,
    pm: PackageManager,
    name: Bytes,
    scope: Pinned<Scope>,
    loadedManifest: Pinned<PackageManifest> | null,
    isOptional: boolean,
    needsExtended: boolean,
  ): void {
    const request = manifestRequest(this, pm, name, scope, loadedManifest, isOptional, needsExtended || nameSuggestsLibc(name));
    const old = this.http;
    if (old !== null) dropAsyncHTTP(old);
    this.http = request;
  }

  /** The full document could not be downloaded and only `libc` is lost without it. */
  retryWithAbbreviatedManifest(this: Pinned<NetworkTask>, pm: PackageManager, scope: Pinned<Scope>, isOptional: boolean): void {
    // The finished request's client borrows these until the assignment below drops it.
    const old = this.callback;
    this.callback = { kind: CallbackKind.LocalTarball } as Callback;
    if (old.kind !== CallbackKind.PackageManifest) unreachable();
    const name = old.name;
    const loadedManifest = old.loadedManifest;
    this.urlBuf = NOTHING;
    this.headerBuf = NOTHING;
    const request = manifestRequest(this, pm, name, scope, loadedManifest, isOptional, false);
    const oldHttp = this.http;
    if (oldHttp !== null) dropAsyncHTTP(oldHttp);
    this.http = request;
  }

  manifestRequest(
    this: Pinned<NetworkTask>,
    pm: PackageManager,
    name: Bytes,
    scope: Pinned<Scope>,
    loadedManifest: Pinned<PackageManifest> | null,
    isOptional: boolean,
    needsExtended: boolean,
  ): AsyncHTTP {
    const log = logMut(pm);
    let urlBuf: Bytes;
    let encodedNameStorage: Pinned<Buf>;
    // Not all registries support scoped package names when fetching the manifest.
    // registry.npmjs.org supports both "@storybook%2Faddons" and "@storybook/addons"
    // Other registries like AWS codeartifact only support the former.
    // "npm" CLI requests the manifest with the encoded name.
    let encodedName: Bytes;
    if (immutableIndexOfChar(name, ch("/")) !== null) {
      encodedNameStorage = replaceOwned(name, letters("/"), letters("%2f"));
      encodedName = encodedNameStorage.bytes();
    } else {
      encodedName = name;
    }
    // A "/"-terminated base makes the WHATWG join append the name.
    const registryHref = scope.url.href;
    let baseStorage: Pinned<Buf>;
    let base: Bytes;
    if (scope.url.url().hasHttpLikeProtocol()) {
      const pathEnd = indexOfAny(registryHref, letters("?#")) ?? registryHref.length;
      baseStorage = concat(withoutTrailingSlash(cut(registryHref, 0, pathEnd)), letters("/"));
      base = baseStorage.bytes();
    } else {
      base = registryHref;
    }
    // The join would read bytes that are not UTF-8 as U+FFFD, which is another name.
    const tmp = isValidUtf8(encodedName) ? join(stringViewBorrowUtf8(base), stringViewBorrowUtf8(encodedName)) : CoreString.DEAD();
    if (tmp.tag === Tag.Dead) {
      addErrorOrWarning(
        log,
        !isOptional,
        `Failed to join registry ${displayed(quote(redactedUrl(scope.url.href).bytes()))} and package ${displayed(quote(name))} URLs`,
      );
      throw new ThrownForManifestError(ForManifestError.InvalidURL);
    }
    // This actually duplicates the string! The WTF managed one above drops at scope exit.
    const buffer = pinned(tmp.toOwnedSlice());
    const urlBytes = buffer.bytes();
    if (!(tmp.startsWithAscii(letters("https://")) || tmp.startsWithAscii(letters("http://")))) {
      addErrorOrWarning(
        log,
        !isOptional,
        `Registry URL must be http:// or https://\nReceived: ${displayed(quote(redactedUrl(urlBytes).bytes()))}`,
      );
      throw new ThrownForManifestError(ForManifestError.InvalidURL);
    }
    const joined = pinned(URL.parse(urlBytes));
    // The base the join used, so that ".." cannot escape a slash-less registry path.
    const registry = pinned(URL.parse(base));
    const lastIndex = immutableLastIndexOfChar(registry.pathname, ch("/"));
    const registryDirEnd = lastIndex !== null ? lastIndex + 1 : 0;
    const registryDir = cut(registry.pathname, 0, registryDirEnd);
    if (
      !eqIgnoreAsciiCase(joined.protocol, registry.protocol) ||
      !eqIgnoreAsciiCase(joined.hostname, registry.hostname) ||
      joined.getPortAuto() !== registry.getPortAuto() ||
      !startsWith(joined.pathname, registryDir)
    ) {
      const isError2 = !isOptional;
      addErrorOrWarning(
        log,
        isError2,
        `invalid package name ${displayed(quote(name))}: manifest URL ${displayed(quote(redactedUrl(urlBytes).bytes()))} is not on registry ${displayed(quote(redactedUrl(scope.url.href).bytes()))}`,
      );
      throw new ThrownForManifestError(ForManifestError.InvalidURL);
    }
    urlBuf = urlBytes;
    this.urlBuf = urlBuf;
    let lastModified = NOTHING;
    let etag = NOTHING;
    if (loadedManifest !== null) {
      if ((needsExtended && loadedManifest.pkg.getHasExtendedManifest()) || !needsExtended) {
        lastModified = stringSlice(loadedManifest.pkg.lastModified, loadedManifest.stringBuf);
        etag = stringSlice(loadedManifest.pkg.etag, loadedManifest.stringBuf);
      }
    }
    const authorization = scope.authorizationParts(URL.parse(this.urlBuf));
    const headerBuilder = HeaderBuilder.default();
    countAuth(headerBuilder, authorization);
    if (etag.length !== 0) headerBuilder.count_3("If-None-Match", etag);
    else if (lastModified.length !== 0) headerBuilder.count_3("If-Modified-Since", lastModified);
    let headersBuf: Bytes;
    if (headerBuilder.headerCount > 0n) {
      const acceptHeader = needsExtended ? ACCEPT_HEADER_VALUE_EXTENDED : ACCEPT_HEADER_VALUE;
      headerBuilder.countString("Accept", acceptHeader);
      const trailingLastModified = lastModified.length !== 0 && etag.length !== 0;
      if (trailingLastModified) headerBuilder.content.count(lastModified);
      headerBuilder.allocate();
      appendAuth(headerBuilder, authorization);
      if (etag.length !== 0) headerBuilder.append_3("If-None-Match", etag);
      else if (lastModified.length !== 0) headerBuilder.append_3("If-Modified-Since", lastModified);
      headerBuilder.appendString("Accept", acceptHeader);
      const lastModifiedStart = headerBuilder.content.len;
      if (trailingLastModified) headerBuilder.content.append(lastModified);
      this.headerBuf = headerBuilder.content.moveToSlice();
      if (trailingLastModified) lastModified = detachLifetime(cut(this.headerBuf, lastModifiedStart));
      headersBuf = detachLifetime(this.headerBuf);
    } else {
      const headerBuf = needsExtended ? EXTENDED_HEADERS_BUF : DEFAULT_HEADERS_BUF;
      const row = new HeaderEntry(
        new StringPointer(0, "Accept".length >>> 0),
        new StringPointer("Accept".length >>> 0, (headerBuf.length - "Accept".length) >>> 0),
      );
      headerBuilder.entries.name.push(row.name);
      headerBuilder.entries.value.push(row.value);
      headerBuilder.entries.len++;
      headerBuilder.headerCount = 1n;
      this.headerBuf = NOTHING;
      headersBuf = bytesNear(headerBuf);
    }
    this.responseBuffer.become(MutableString.init(0));
    const url = pinned(URL.parse(detachLifetime(this.urlBuf)));
    const httpProxy = packageManagerHttpProxy(pm, url);
    const completionCallback = this.getCompletionCallback();
    const x = pinned(headerBuilder.entries.moved());
    const proxySettings = installPackageManagerProxySettings(pm);
    const timeoutSeconds = idleTimeoutSeconds(pm);
    const request = AsyncHTTP.init(
      Method.GET,
      url,
      x,
      headersBuf,
      NOTHING,
      completionCallback,
      FetchRedirect.Follow,
      new Options(
        httpProxy,
        proxySettings,
        /* proxyHeaders */ null,
        /* signals */ null,
        /* unixSocketPath */ null,
        /* disableTimeout */ null,
        timeoutSeconds,
        /* verbose */ null,
        /* disableKeepalive */ null,
        /* disableDecompression */ null,
        /* maxRedirects */ null,
        /* rejectUnauthorized */ null,
        /* tlsProps */ null,
        /* compress */ null,
        PoolOptions.default(),
        /* bypassPool */ false,
      ),
    );
    let requestLives = true;
    try {
      request.client.flags.rejectUnauthorized = tlsRejectUnauthorized(pm);
      request.client.flags.redirectCredentials = RedirectCredentialsPolicy.HttpsUpgrade;
      if (verboseInstall()) request.client.verbose = HTTPVerboseLevel.Headers as HTTPVerboseLevel;
      const name2 = storedString(name);
      const loadedManifest2: Pinned<PackageManifest> | null = loadedManifest !== null ? loadedManifest.clone() : null;
      const registry = scope.manifestCacheKey();
      this.callback = {
        kind: CallbackKind.PackageManifest,
        loadedManifest: loadedManifest2,
        name: name2,
        isExtendedManifest: needsExtended,
        registry,
      } as Callback;
      // Incase the ETag causes invalidation, we fallback to the last modified date.
      if (lastModified.length !== 0 && (BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304.get() ?? false)) {
        request.client.flags.forceLastModified = true;
        request.client.ifModifiedSince = detachLifetime(lastModified);
      }
      requestLives = false;
      return request;
    } finally {
      if (requestLives) dropAsyncHTTP(request);
    }
  }

  getCompletionCallback(this: Pinned<NetworkTask>): HTTPClientResultCallback {
    return HTTPClientResultCallback.new<Pinned<NetworkTask>>(this, notify);
  }

  /** The request's callback has the task from now on. */
  static intoRequest(self: Pinned<NetworkTask>): AsyncHTTP {
    "use inline";
    const old = self.http;
    self.http = null;
    return old!;
  }

  tarball(this: Pinned<NetworkTask>): Pinned<ExtractTarball> {
    "use inline";
    const callback = this.callback;
    if (callback.kind !== CallbackKind.Extract) unreachable();
    return callback.value;
  }

  forTarball(
    this: Pinned<NetworkTask>,
    pm: PackageManager,
    tarball_: Pinned<ExtractTarball>,
    scope: Pinned<Scope>,
    authorization: Authorization,
  ): void {
    const tarballUrl = tarball_.url;
    const builtFromRegistryUrl = tarballUrl.length === 0;
    let urlBuf: Bytes;
    if (builtFromRegistryUrl) {
      const version = tarball_.resolution.npm().version;
      urlBuf = kept(buildUrl(scope.url.href, tarball_.name, version, pm.lockfile.buffers.stringBytes.bytes()));
    } else {
      // Owning the copy (rather than aliasing `tarball.url`)
      // avoids a self-reference into `callback` (see `urlBuf` field doc).
      urlBuf = kept(tarballUrl);
    }
    this.urlBuf = urlBuf;
    this.callback = { kind: CallbackKind.Extract, value: tarball_ } as Callback;
    const callback = this.callback;
    if (callback.kind !== CallbackKind.Extract) unreachable();
    const tarball = callback.value;
    if (!(startsWithText(this.urlBuf, "https://") || startsWithText(this.urlBuf, "http://"))) {
      const redactedTarballUrl = pinned(redactedUrl(this.urlBuf));
      const mut = logMut(pm);
      mut.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Expected tarball URL to start with https:// or http://, got ${formatted(f => quote(redactedTarballUrl.bytes()).fmt2(f))} while fetching package ${displayed(quote(tarball.name))}`,
      );
      throw new ThrownForTarballError(ForTarballError.InvalidURL);
    }
    // Userinfo becomes a header and leaves the URL: `bun_url` keeps it in `origin`, which the redirect same-origin check compares.
    const parts = splitUrlUserinfo(this.urlBuf);
    let urlAuthorization: Pinned<Buf> | null;
    if (parts !== null) {
      const [userinfo, urlWithoutUserinfo] = parts;
      const value: Pinned<Buf> | null = userinfo.length !== 0 ? basicAuthorizationFromUserinfo(userinfo) : null;
      this.urlBuf = urlWithoutUserinfo;
      urlAuthorization = value;
    } else {
      urlAuthorization = null;
    }
    // One parse decides the authority, the wire path and the `.npmrc` key.
    let normalized: boolean;
    if (builtFromRegistryUrl) {
      normalized = isNormalizedTarballUrl(this.urlBuf);
    } else {
      const normalized2 = normalizeTarballUrl(this.urlBuf);
      if (normalized2 !== null) {
        this.urlBuf = normalized2;
        normalized = true;
      } else {
        normalized = false;
      }
    }
    let credentials: [Bytes, Bytes] | null;
    if (authorization === Authorization.NoAuthorization) {
      credentials = null;
    } else {
      const url = pinned(URL.parse(this.urlBuf));
      const tarballCredentials = pm.options.tarballCredentials(scope, url, normalized);
      credentials = tarballCredentials !== null ? tarballCredentials.authorizationParts(url) : null;
    }
    this.responseBuffer.become(MutableString.initEmpty());
    const headerBuilder = HeaderBuilder.default();
    // Configured credentials win over the URL's userinfo, as in npm.
    if (credentials !== null) {
      countAuth(headerBuilder, credentials);
      headerBuilder.allocate();
      appendAuth(headerBuilder, credentials);
    } else if (credentials === null && urlAuthorization !== null) {
      headerBuilder.countBuf("Authorization", urlAuthorization);
      headerBuilder.allocate();
      headerBuilder.appendBuf("Authorization", urlAuthorization);
    }
    this.headerBuf = headerBuilder.content.moveToSlice();
    const headerBuf = detachLifetime(this.headerBuf);
    const url = pinned(URL.parse(detachLifetime(this.urlBuf)));
    const httpProxy = packageManagerHttpProxy(pm, url);
    const proxySettings = installPackageManagerProxySettings(pm);
    const timeoutSeconds = idleTimeoutSeconds(pm);
    const httpOptions = pinned(
      new Options(
        httpProxy,
        proxySettings,
        /* proxyHeaders */ null,
        /* signals */ null,
        /* unixSocketPath */ null,
        /* disableTimeout */ null,
        timeoutSeconds,
        /* verbose */ null,
        /* disableKeepalive */ null,
        /* disableDecompression */ null,
        /* maxRedirects */ null,
        /* rejectUnauthorized */ null,
        /* tlsProps */ null,
        /* compress */ null,
        PoolOptions.default(),
        /* bypassPool */ false,
      ),
    );
    if (usesStreamingExtraction()) {
      // Tell the HTTP client to invoke `notify` for every body chunk
      // instead of buffering the whole response. `notify` pushes each
      // chunk into `tarballStream`, which schedules a drain task on
      // `THREAD_POOL`; the drain task runs the decoder until it is
      // out of input, then returns so the
      // worker can be reused for other install work. The next chunk
      // reschedules it and the decoder — whose state lives on the heap
      // — resumes exactly where it stopped.
      //
      // The stream itself is created by the caller (see
      // `generateNetworkTaskForTarball`) because it needs the
      // pre-allocated `Task` that carries the final result.
      //
      // Only wire up the one signal we need; `Signals.Store.to()`
      // would also publish `aborted`/`certErrors`/etc., which makes
      // the HTTP client watch for an abort and changes
      // keep-alive behaviour we don't want here.
      this.signalStore.become(Store.default());
      this.signalStore.responseBodyStreamingAt[0] = true;
      httpOptions.signals = new Signals(
        /* headerProgress */ null,
        this.signalStore.responseBodyStreamingAt,
        /* aborted */ null,
        /* certErrors */ null,
        /* bodyUnread */ null,
        /* bodyReceiveMode */ null,
      );
    }
    const completionCallback = this.getCompletionCallback();
    this.http = AsyncHTTP.init(
      Method.GET,
      url,
      headerBuilder.entries,
      headerBuf,
      NOTHING,
      completionCallback,
      FetchRedirect.Follow,
      httpOptions,
    );
    const request = this.http;
    request.client.flags.rejectUnauthorized = tlsRejectUnauthorized(pm);
    request.client.flags.redirectCredentials = RedirectCredentialsPolicy.HttpsUpgrade;
    // A manifest says what else has to be fetched, so a burst of tarballs must not hold it up.
    request.client.flags.yieldsToOtherRequests = true;
    if (verboseInstall()) request.client.verbose = HTTPVerboseLevel.Headers as HTTPVerboseLevel;
  }

  /**
   * Release any streaming-extraction resources that were never used because
   * the request errored before a drain was scheduled. Called on the main
   * thread from `runTasks` when falling back to the buffered path.
   */
  discardUnusedStreamingState(this: Pinned<NetworkTask>, manager: PackageManager): void {
    const stream = this.tarballStream;
    this.tarballStream = null;
    if (stream !== null) dropTarballStream(stream);
    if (this.streamingExtractTask !== null) {
      // ARENA: returned to `preallocated_resolve_tasks` pool, not freed.
      fallbackPut_PackageManagerTaskTask64(this.streamingExtractTask);
      this.streamingExtractTask = null;
    }
  }

  /**
   * Prepare this task for another HTTP attempt. A stream that never ran is
   * reused; one consumed by a download that failed mid-body (released in
   * `TarballStream.finish`) is replaced, keeping the same extract Task.
   */
  resetStreamingForRetry(this: Pinned<NetworkTask>): void {
    const stream = this.tarballStream;
    if (stream !== null) {
      stream.resetForRetry();
    } else if (this.streamingExtractTask !== null) {
      const this_: Pinned<NetworkTask> | null = this;
      const next = TarballStream.init(this.streamingExtractTask, this_);
      const old = this.tarballStream;
      if (old !== null) dropTarballStream(old);
      this.tarballStream = next;
    }
    this.response.become(HTTPClientResult.default());
  }

  /** In a slot of `manager.preallocated_network_tasks`. Written in place, because it is large. */
  static create(manager: PackageManager, taskId: Id): Pinned<NetworkTask> {
    const slot: Pinned<NetworkTask> | null = fallbackClaim().slot;
    slot.taskId = taskId;
    // Struct-default fields.
    slot.http = null as AsyncHTTP | null;
    slot.response.become(HTTPClientResult.default());
    slot.urlBuf = NOTHING;
    slot.headerBuf = NOTHING;
    [slot.retried][0] = 0;
    slot.nextAt[0] = newLink();
    slot.tarballStream = null as TarballStream | null;
    slot.streamingExtractTask = null as Task | null;
    slot.streamingCommitted = false;
    slot.signalStore.become(Store.default());
    // Caller-initialized fields: write drop-safe placeholders so the
    // plain `=` in `forManifest`/`forTarball` drops a valid value.
    slot.responseBuffer.become(MutableString.initEmpty());
    slot.callback = { kind: CallbackKind.LocalTarball } as Callback;
    return uniqueFromRaw<Pinned<NetworkTask>>(slot);
  }
}

/** What the response is for. A git clone or checkout is never a network task. */
export const enum CallbackKind {
  PackageManifest,
  Extract,
  LocalTarball,
}
export type Callback =
  | {
      readonly kind: CallbackKind.PackageManifest;
      readonly loadedManifest: Pinned<PackageManifest> | null;
      readonly name: Bytes;
      readonly isExtendedManifest: boolean;
      readonly registry: ManifestCacheKey;
    }
  | { readonly kind: CallbackKind.Extract; readonly value: Pinned<ExtractTarball> }
  | { readonly kind: CallbackKind.LocalTarball };

export class DedupeMapEntry implements Value {
  constructor(
    readonly isRequired: boolean,
    /**
     * Set once the download/extract for this task id has terminally failed so a
     * later `enqueueDownload` can observe the failure instead of
     * re-scheduling the entire network task (and its retry cycle) a second time.
     */
    readonly failed: boolean,
    readonly manifest: ManifestOrigin,
    /**
     * The event loop iteration in which a runtime lookup of this manifest found nothing, or in
     * which the task failed.
     */
    readonly missedIn: u64 | null,
    /** `Registry.manifestExpiry` of a 404: a runtime lookup does not ask again before. */
    readonly missingUntil: u32,
  ) {}

  withMissedIn(value: u64 | null): DedupeMapEntry {
    "use inline";
    return new DedupeMapEntry(this.isRequired, this.failed, this.manifest, /* missedIn */ value, this.missingUntil);
  }

  withIsRequired(value: boolean): DedupeMapEntry {
    "use inline";
    return new DedupeMapEntry(/* isRequired */ value, this.failed, this.manifest, this.missedIn, this.missingUntil);
  }

  withFailed(value: boolean): DedupeMapEntry {
    "use inline";
    return new DedupeMapEntry(this.isRequired, /* failed */ value, this.manifest, this.missedIn, this.missingUntil);
  }

  withMissingUntil(value: u32): DedupeMapEntry {
    "use inline";
    return new DedupeMapEntry(this.isRequired, this.failed, this.manifest, this.missedIn, /* missingUntil */ value);
  }

  withManifest(value: ManifestOrigin): DedupeMapEntry {
    "use inline";
    return new DedupeMapEntry(this.isRequired, this.failed, /* manifest */ value, this.missedIn, this.missingUntil);
  }

  static default(): DedupeMapEntry {
    return DedupeMapEntry.default2();
  }

  static default2(): DedupeMapEntry {
    return new DedupeMapEntry(/* isRequired */ false, /* failed */ false, ManifestOrigin.Cache, /* missedIn */ null, /* missingUntil */ 0);
  }
}

/**
 * Where a manifest came from. If a cached copy doesn't have a version, the version may have been
 * published since.
 */
export const enum ManifestOrigin {
  /** The disk cache, also after a 304. */
  Cache,
  /** `refetchStaleManifest` asked for it again without conditional headers. */
  Refetching,
  /** The registry sent the document in this run, so a version that it doesn't have doesn't exist. */
  Registry,
}

export const enum Authorization {
  NoAuthorization,
  AllowAuthorization,
}

const ACCEPT_HEADER_VALUE: string = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

const ACCEPT_HEADER_VALUE_EXTENDED: string = "application/json, */*";

const DEFAULT_HEADERS_BUF: string = "Acceptapplication/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

const EXTENDED_HEADERS_BUF: string = "Acceptapplication/json, */*";

function appendAuth(headerBuilder: Pinned<HeaderBuilder>, authorization: [Bytes, Bytes] | null): void {
  "use inline";
  // Routing through `format_args!`/`BStr` Display would be
  // lossy for non-UTF-8 tokens (U+FFFD expands 1→3 bytes) and overrun the
  // exact byte count reserved by `countAuth`. Use raw-byte append.
  if (authorization === null) return;
  const scheme = authorization[0];
  headerBuilder.appendBytesValue("Authorization", scheme, authorization[1]);
  headerBuilder.appendString("npm-auth-type", "legacy");
}

function countAuth(headerBuilder: Pinned<HeaderBuilder>, authorization: [Bytes, Bytes] | null): void {
  if (authorization === null) return;
  const [scheme, value] = authorization;
  headerBuilder.countString("Authorization", "");
  headerBuilder.content.cap += scheme.length + value.length;
  headerBuilder.countString("npm-auth-type", "legacy");
}

/** Splits `http://user:pass@host/pkg.tgz` into `user:pass` and `http://host/pkg.tgz`; only an `@` in the authority counts, not `/@scope/`. */
function splitUrlUserinfo(url: Bytes): [Bytes, Bytes] | null {
  const index = indexOf(url, letters("://"));
  if (index === null) return null;
  const authorityStart = index + 3;
  const rest = cut(url, authorityStart);
  // npm reads a tarball URL with `new URL()`, so the authority ends where that ends.
  const at = URL.parse(url).userinfoEnd(rest, AuthorityEnd.LikeNewURL);
  if (at === null) return null;
  const withoutUserinfo = pinned(new Buf(url.length - (at + 1)));
  withoutUserinfo.add(cut(url, 0, authorityStart));
  withoutUserinfo.add(cut(rest, at + 1));
  return [cut(rest, 0, at), withoutUserinfo.bytes()];
}

/** The userinfo percent-decoded, as curl and node's `http.get` send it. `user` means `user:`. */
function basicAuthorizationFromUserinfo(userinfo: Bytes): Buf {
  const userPass = pinned(Buf.of(percentEncodingDecodeLenientAlloc(userinfo)));
  if (!containsChar(userinfo, ch(":"))) userPass.push(ch(":"));
  const value = pinned(Buf.filled(SCHEME.length + encodeLen(userPass.bytes()), 0));
  value.room.set(SCHEME);
  const encodedLen = encode(cut(value.room, SCHEME.length, value.length), userPass.bytes());
  value.truncate(SCHEME.length + encodedLen);
  return value.moved();
}

const SCHEME: Bytes = bytesOf("Basic ");

export const enum ForManifestError {
  OutOfMemory,
  InvalidURL,
}

export function errorFromForManifestError(e: ForManifestError): InstallErrorError {
  "use inline";
  if (e === ForManifestError.OutOfMemory) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.InvalidURL };
}

export function addErrorOrWarning(log: Log, isError: boolean, message: string): void {
  "use inline";
  if (isError) {
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, message);
    return;
  }
  log.addWarningFmt(null, LOC_EMPTY, message);
}

/** Redact before calling `quote()`, because the password scan only recognizes an unquoted URL. */
function redactedUrl(url: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf());
  out.addText(displayed(redactedNpmUrl(url)));
  return out.moved();
}

function FromFrom(forTarballError: ForTarballError): string {
  "use inline";
  switch (forTarballError) {
    case ForTarballError.OutOfMemory:
      return "OutOfMemory";
    case ForTarballError.InvalidURL:
      return "InvalidURL";
    case ForTarballError.Offline:
      return "Offline";
    default:
      return "AlreadyFailed";
  }
}

export const enum ForTarballError {
  OutOfMemory,
  InvalidURL,
  /**
   * `--offline` and the tarball is not in the cache. Already reported (once per
   * package); callers treat it like `AlreadyFailed`.
   */
  Offline,
  /**
   * Returned by `enqueueInstallTask` when the dedupe map already records
   * a terminal failure for this task id. Callers handle it silently (the
   * original failure was already reported) and advance their own bookkeeping.
   */
  AlreadyFailed,
}

export function errorFromForTarballError(e: ForTarballError): InstallErrorError {
  "use inline";
  switch (e) {
    case ForTarballError.OutOfMemory:
      return { kind: ErrorKind.Alloc };
    case ForTarballError.InvalidURL:
      return { kind: ErrorKind.InvalidURL };
    default:
      return { kind: ErrorKind.TarballFailedToDownload };
  }
}

export function forTarballErrorName(self: ForTarballError): Bytes {
  "use inline";
  return bytesNear(FromFrom(self));
}

export class ThrownForManifestError {
  constructor(readonly error: ForManifestError) {}
}

export class ThrownForTarballError {
  constructor(readonly error: ForTarballError) {}
}
