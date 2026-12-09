"use on demand";
import { NOTHING } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { minU64 } from "../../../rust/integers.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { int, letters, u64 } from "dough";
import { dropBlobAny, parseHttpDate } from "../../ahead.ts";
import { dropWebcoreTypesBlob } from "../../common/members.ts";
import { Headers } from "../../http-types/etag.ts";
import { Method, methodFind } from "../../http-types/method.ts";
import type { MimeType } from "../../http-types/mime-type.ts";
import { appendEtag } from "../../http/headers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { AnyServer } from "../../model/runtime/server.ts";
import type { Reply } from "../../model/uws-sys/response.ts";
import { RefPtr, deref, destroy_StaticRoute } from "../../ptr/index.ts";
import { statusForPreconditions, writeRouteHeaders } from "./file-route.ts";
import { isNullBody } from "./httpstatus-text.ts";
import { writeStatus } from "./index.ts";
import { ResultKind } from "./range-request.ts";
import { AnyKind, type BlobAny, anyFastSize, anySize, anySlice, anyToBlob } from "../webcore/blob.ts";
import { anyBlobContentType } from "../webcore/headers-ref.ts";
import { type AnyRequest, anyRequestMethod, anyRequestSetYield } from "../../uws-sys/request.ts";

class ToRefCountOfStaticRoute extends Ptr<u32> {
  constructor(private readonly it: Pinned<StaticRoute>) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

export class StaticRoute implements Value {
  constructor(
    public refCount: u32,
    public server: AnyServer | null,
    readonly statusCode: u16,
    public blob: BlobAny,
    public cachedBlobSize: u64,
    readonly headers: Inline<Pinned<Headers>>,
  ) {}

  static refCountRaw(self: Pinned<StaticRoute> | null): Aim<u32> {
    return new ToRefCountOfStaticRoute(self!);
  }

  static rcDeref(this_: Pinned<StaticRoute> | null): void {
    "use inline";
    deref<Pinned<StaticRoute>, typeof StaticRoute>(this_, StaticRoute, destroy_StaticRoute);
  }

  static rcRef(this_: Pinned<StaticRoute> | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  static new(blob: BlobAny, headers: Pinned<Headers>, server: AnyServer | null, statusCode: u16): Pinned<StaticRoute> {
    let blobLives = true;
    try {
      const cachedBlobSize = anySize(blob);
      blobLives = false;
      return new StaticRoute(/* refCount */ 1, server, statusCode, blob, cachedBlobSize, headers.moved());
    } finally {
      if (blobLives) dropBlobAny(blob);
    }
  }

  /** Ownership of `blob` is transferred to this function. */
  static initFromAnyBlob(blob: BlobAny, options: InitFromBytesOptions): Pinned<RefPtr<Pinned<StaticRoute>>> {
    let blobLives = true;
    try {
      const headers = Headers.default();
      const contentType = anyBlobContentType(blob);
      if (contentType !== null) {
        headers.append(letters("Content-Type"), contentType);
      } else {
        const mimeType = options.mimeType;
        if (mimeType !== null) headers.append(letters("Content-Type"), cowDeref_U8s(mimeType.value));
      }
      // Generate ETag if not already present
      if (headers.get(letters("etag")) === null && anySlice(blob).length !== 0) appendEtag(anySlice(blob), headers);
      blobLives = false;
      return RefPtr.newStaticRoute(StaticRoute.new(blob, headers, options.server, options.statusCode));
    } finally {
      if (blobLives) dropBlobAny(blob);
    }
  }

  /** Create a static route to be used on a single response, freeing the bytes once sent. */
  static sendBlobThenDeinit(resp: Pinned<Reply>, blob: BlobAny, options: InitFromBytesOptions): void {
    const tempRoute = StaticRoute.initFromAnyBlob(blob, options);
    StaticRoute.on(tempRoute, resp);
  }

  clone(this: Pinned<StaticRoute>): Pinned<RefPtr<Pinned<StaticRoute>>> {
    const ref = new Ref<BlobAny>(this.blob);
    const refBlob = anyToBlob(ref);
    this.blob = ref.value;
    const blob = refBlob;
    let resultLives = true;
    try {
      const duped = refBlob.dupe();
      let dupedLives = true;
      try {
        resultLives = false;
        const next: BlobAny = { kind: AnyKind.Blob, value: refBlob };
        dropBlobAny(this.blob);
        this.blob = next;
        dupedLives = false;
        const blob: BlobAny = { kind: AnyKind.Blob, value: duped };
        const cachedBlobSize = this.cachedBlobSize;
        const headers = this.headers.clone();
        const server = this.server;
        return RefPtr.newStaticRoute(new StaticRoute(/* refCount */ 1, server, this.statusCode, blob, cachedBlobSize, headers.moved()));
      } finally {
        if (dupedLives) dropWebcoreTypesBlob(duped);
      }
    } finally {
      if (resultLives) dropWebcoreTypesBlob(blob);
    }
  }

  static onHeadRequest(self: Pinned<RefPtr<Pinned<StaticRoute>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      const ref = new Ref<AnyRequest>(req);
      const result = self.value.renderPrecondition(Method.HEAD, ref, resp);
      req = ref.value;
      if (result) return;
      req = anyRequestSetYield(req, false);
      selfLives = false;
      StaticRoute.onHead(self, resp);
      // Continue with normal HEAD request handling
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  static onHead(self: Pinned<RefPtr<Pinned<StaticRoute>>>, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      self.value.onResponseStart();
      resp.corked(() => {
        self.value.renderMetadataAndEnd(resp);
      });
      self.value.onResponseComplete(resp);
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  renderMetadataAndEnd(this: Pinned<StaticRoute>, resp: Pinned<Reply>): void {
    this.renderMetadata(resp);
    // `doRenderBlobCorked` drops the body for a null-body status, so
    // HEAD reports the zero bytes GET actually sends (RFC 9110 §9.3.2).
    // 304: no synthesized Content-Length (RFC 9110 §8.6 only allows the
    // 200's length; `fromJs` already stripped the handler's).
    if (this.statusCode !== 304) {
      const size = isNullBody(this.statusCode) ? 0n : this.cachedBlobSize;
      resp.writeHeaderInt(letters("Content-Length"), size);
    }
    resp.endWithoutBody(false);
  }

  static onRequest(self: Pinned<RefPtr<Pinned<StaticRoute>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      const method = methodFind(anyRequestMethod(req)) ?? Method.GET;
      if (method === Method.GET) {
        selfLives = false;
        StaticRoute.onGet(self, req, resp);
        return;
      }
      if ((method as Method) === Method.HEAD) {
        selfLives = false;
        StaticRoute.onHeadRequest(self, req, resp);
        return;
      }
      // For other methods, use the original behavior
      let req2 = req;
      req2 = anyRequestSetYield(req2, false);
      selfLives = false;
      StaticRoute.on(self, resp);
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  static onGet(self: Pinned<RefPtr<Pinned<StaticRoute>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      const ref = new Ref<AnyRequest>(req);
      const result = self.value.renderPrecondition(Method.GET, ref, resp);
      req = ref.value;
      if (result) return;
      req = anyRequestSetYield(req, false);
      selfLives = false;
      StaticRoute.on(self, resp);
      // Continue with normal GET request handling
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  static on(self: Pinned<RefPtr<Pinned<StaticRoute>>>, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      self.value.onResponseStart();
      let finished: boolean = false;
      const ref = new Ref<boolean>(finished);
      self.value.doRenderBlob(resp, ref);
      finished = ref.value;
      if (finished) {
        self.value.onResponseComplete(resp);
        return;
      }
      selfLives = false;
      StaticRoute.toAsync(self, resp);
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  /** The two handlers of `resp` own the ref between its events. */
  static toAsync(self: Pinned<RefPtr<Pinned<StaticRoute>>>, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      const take = (this_: Pinned<StaticRoute> | null): Pinned<RefPtr<Pinned<StaticRoute>>> => RefPtr.fromRaw(this_);
      selfLives = false;
      const this_ = self.intoRaw(StaticRoute);
      resp.withOnAborted((this2, resp2) => {
        const made = take(this2);
        try {
          made.value.onResponseComplete(resp2);
          return;
        } finally {
          made.drop(StaticRoute);
        }
      }, this_);
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  onResponseStart(this: Pinned<StaticRoute>): void {
    "use inline";
    const server = this.server;
    if (server !== null) server.onPendingRequest();
  }

  onResponseComplete(this: Pinned<StaticRoute>, resp: Pinned<Reply>): void {
    "use inline";
    resp.clearAborted();
    const server = this.server;
    if (server !== null) server.onRequestComplete();
  }

  doRenderBlob(this: Pinned<StaticRoute>, resp: Pinned<Reply>, didFinish: Ref<boolean>): void {
    // We are not corked
    // The body is small
    // Faster to do the memcpy than to do the two network calls
    // We are not streaming
    // This is an important performance optimization
    if (anyFastSize(this.blob) < 15360n) {
      resp.corked(() => {
        this.doRenderBlobCorked(resp, didFinish);
      });
      return;
    }
    this.doRenderBlobCorked(resp, didFinish);
  }

  doRenderBlobCorked(this: Pinned<StaticRoute>, resp: Pinned<Reply>, didFinish: Ref<boolean>): void {
    this.renderMetadata(resp);
    // A null-body status never puts body bytes on the wire, the same drop
    // `render` and `FileRoute` already do. Writing them here with no
    // Content-Length (uWS suppresses it for 1xx/204) desyncs keep-alive.
    if (isNullBody(this.statusCode)) {
      // 304: try_end would write Content-Length: 0 (RFC 9110 §8.6 forbids
      // any but the 200's length).
      if (this.statusCode === 304) {
        resp.endWithoutBody(false);
        didFinish.value = true;
      } else {
        didFinish.value = resp.tryEnd(NOTHING, 0, false);
      }
      return;
    }
    this.renderBytes(resp, didFinish);
  }

  onWritableBytes(this: Pinned<StaticRoute>, writeOffset: u64, resp: Pinned<Reply>): boolean {
    const allBytes = anySlice(this.blob);
    const off = int(minU64(u64(allBytes.length), writeOffset));
    const bytes = allBytes.subarray(off);
    return resp.tryEnd(bytes, allBytes.length, false);
  }

  renderBytes(this: Pinned<StaticRoute>, resp: Pinned<Reply>, didFinish: Ref<boolean>): void {
    didFinish.value = this.onWritableBytes(0n, resp);
  }

  renderMetadata(this: Pinned<StaticRoute>, resp: Pinned<Reply>): void {
    "use inline";
    writeStatus(resp, this.statusCode);
    writeRouteHeaders(this.headers, this.server, resp);
  }

  setServer(this: Pinned<StaticRoute>, server: AnyServer): void {
    this.server = server;
  }

  static onWithMethod(self: Pinned<RefPtr<Pinned<StaticRoute>>>, method: Method, resp: Pinned<Reply>): void {
    let selfLives = true;
    try {
      if (method === Method.GET) {
        selfLives = false;
        StaticRoute.on(self, resp);
        return;
      }
      if (method === Method.HEAD) {
        selfLives = false;
        StaticRoute.onHead(self, resp);
        return;
      }
      // Method not allowed
      writeStatus(resp, 405);
      resp.writeHeader(letters("Allow"), letters("GET, HEAD"));
      resp.writeHeaderInt(letters("Content-Length"), 0n);
      resp.endWithoutBody(false);
      return;
    } finally {
      if (selfLives) self.drop(StaticRoute);
    }
  }

  static staticRouteLikeOnRequest(self: Pinned<RefPtr<Pinned<StaticRoute>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    StaticRoute.onRequest(self, req, resp);
  }

  static staticRouteLikeOnHeadRequest(self: Pinned<RefPtr<Pinned<StaticRoute>>>, req: AnyRequest, resp: Pinned<Reply>): void {
    "use inline";
    StaticRoute.onHeadRequest(self, req, resp);
  }

  /** Writes a 412 or 304 response and returns `true` when a precondition short-circuits the request. */
  renderPrecondition(this: Pinned<StaticRoute>, method: Method, req: Ref<AnyRequest>, resp: Pinned<Reply>): boolean {
    const baseStatus = this.statusCode;
    const letters2 = this.headers.get(letters("etag"));
    const status = statusForPreconditions(
      req.value,
      method,
      baseStatus,
      letters2 !== null && letters2.length !== 0 ? letters2 : null,
      () => {
        // `parseHttpDate` allocates and calls into WTF.
        const letters3 = this.headers.get(letters("last-modified"));
        return letters3 !== null ? parseHttpDate(letters3) : null;
      },
      { kind: ResultKind.None },
    );
    return status !== this.statusCode && this.renderBodiless(req, resp, status);
  }

  renderBodiless(this: Pinned<StaticRoute>, req: Ref<AnyRequest>, resp: Pinned<Reply>, status: u16): boolean {
    req.value = anyRequestSetYield(req.value, false);
    this.onResponseStart();
    writeStatus(resp, status);
    writeRouteHeaders(this.headers, this.server, resp);
    if (!isNullBody(status)) resp.writeHeaderInt(letters("Content-Length"), 0n);
    resp.endWithoutBody(false);
    this.onResponseComplete(resp);
    return true;
  }
}

export class InitFromBytesOptions implements Value {
  constructor(
    readonly server: AnyServer | null,
    readonly mimeType: MimeType | null,
    readonly statusCode: u16,
  ) {}
}
