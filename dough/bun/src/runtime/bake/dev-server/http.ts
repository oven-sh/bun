"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit } from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, isSomeAnd, unfailing, unreachable } from "../../../../rust/core.ts";
import { isSameInAnyCase } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, int, letters, load32, u64, wrapU64 } from "dough";
import { parseHexToU64 } from "../../../bun-core/fmt.ts";
import { JsError, ThrownJsError, handleOom_VecU8RuntimeErrorError } from "../../../bun-core/global.ts";
import { isIpAddress, stripIpv6Brackets, toIpAddress } from "../../../bun-core/ip-address.ts";
import {
  hasSuffixComptime,
  immutableDecodeHexToBytes_1358,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfScalar,
} from "../../../bun-core/string/immutable.ts";
import { genericIndexInit, zBoxAsBytes } from "../../../bun-core/util.ts";
import { Side } from "../../../bundler/bundle-v2.ts";
import { autoContextEql_SourceMapStoreKey, autoContextHash_SourceMapStoreKey } from "../../../collections/array-hash-map.ts";
import { ThrownDecodeHexError } from "../../../common/records.ts";
import { Method, methodWhich } from "../../../http-types/method.ts";
import { JAVASCRIPT, JSON, type MimeType } from "../../../http-types/mime-type.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { IpAddrKind } from "../../../model/core/net/ip-addr.ts";
import { requestHeader, requestMethod, requestParameter, requestUrl } from "../../../model/uws-sys/request.ts";
import type { Body, Reply } from "../../../model/uws-sys/response.ts";
import { BackRef } from "../../../ptr/index.ts";
import { HandlerKind } from "./deferred-request.ts";
import { ReqOrSavedKind, RequestEnsureRouteBundledCtx, ensureRouteIsBundled, getOrPutRouteBundle } from "./ensure-route.ts";
import type { DevServer } from "./render.ts";
import { UnresolvedIndexKind } from "./route-bundle.ts";
import { RemoveOrUpgradeMode, keyInit, sourceIdKind } from "./source-map-store.ts";
import { MatchedParams } from "../router/index.ts";
import { ErrorKind, ThrownRuntimeErrorError, via_uwsSysErrorErrorFrom_ThrownRuntimeErrorError } from "../../error.ts";
import { PendingRequest } from "../../server/pending-request.ts";
import { type Address, AddressKind } from "../../server/server-config.ts";
import { InitFromBytesOptions, StaticRoute } from "../../server/static-route.ts";
import { anyFromOwnedSlice } from "../../webcore/blob.ts";
import { BodyReaderMixin } from "../../../uws-sys/body-reader-mixin.ts";
import { AnyRequestKind } from "../../../uws-sys/request.ts";

const TRY_LOCATION_RELOAD: Bytes = letters(
  'try{location.reload()}catch(_){}\naddEventListener("DOMContentLoaded",function(event){location.reload()})',
);

const VIEWING_SOURCE_WITHOUT: Bytes = letters("Viewing source without opening in editor is not implemented yet!");
const JSON_KEPT: MimeType = JSON();

/**
 * DNS-rebinding guard for `/_bun/...` internal routes and the Chrome
 * DevTools `/.well-known/...` route. A rebound origin
 * (`attacker.com` → 127.0.0.1) presents `Host: attacker.com`; rejecting
 * non-loopback / non-IP / non-configured hostnames prevents the attacker's
 * page from reading bundled source via same-origin fetch.
 */
export function isAllowedDevHost(dev: DevServer, req: Any): boolean {
  "use inline";
  const server = dev.server;
  return isAllowedHostHeader(req, server !== null ? server.config().address : null);
}

function isAllowedHostHeader(req: Any, address: Address | null): boolean {
  const host = requestHeader(req, letters("host"));
  if (host === null) return false;
  const host2 = hostWithoutPort(host);
  if (isSameInAnyCase(host2, letters("localhost"), true)) return true;
  if (
    host2.length > IS_ALLOWED_HOST_HEADER_DOT_LOCALHOST.length &&
    isSameInAnyCase(host2.subarray(host2.length - IS_ALLOWED_HOST_HEADER_DOT_LOCALHOST.length), IS_ALLOWED_HOST_HEADER_DOT_LOCALHOST, true)
  )
    return true;
  // A host that the resolver reads as a number is never looked up, so DNS cannot rebind it.
  const numeric = stripIpv6Brackets(host2);
  if (
    isIpAddress(numeric) ||
    (numeric.length > 0 && isAsciiDigit(numeric[0]) && isSomeAnd(toIpAddress(numeric), ipAddress => ipAddress.kind === IpAddrKind.V4))
  )
    return true;
  if (address !== null && address.kind === AddressKind.Tcp && address.hostname !== null) {
    return isSameInAnyCase(host2, zBoxAsBytes(address.hostname), true);
  }
  return false;
}

const IS_ALLOWED_HOST_HEADER_DOT_LOCALHOST: Bytes = bytesOf(".localhost");

/**
 * `host[":" port]` / `"[" v6 "]" [":" port]` → host (brackets retained for IPv6).
 * Malformed authorities (missing `]`, empty or non-numeric port, trailing
 * garbage) yield an empty slice so callers fail closed.
 */
function hostWithoutPort(host: Bytes): Bytes {
  let host2: Bytes;
  let rest: Bytes;
  if (host.length > 0 && host[0] === ch("[")) {
    const end = indexOfScalar(host, ch("]"));
    if (end !== null) {
      host2 = host.subarray(0, end + 1);
      rest = host.subarray(end + 1);
    } else {
      return NOTHING;
    }
  } else {
    const colon = immutableLastIndexOfChar(host, ch(":"));
    if (colon !== null) {
      host2 = host.subarray(0, colon);
      rest = host.subarray(colon);
    } else {
      host2 = host;
      rest = host.subarray(host.length);
    }
  }
  if (rest.length === 0) return host2;
  if (rest.length >= 1 && rest[0] === ch(":")) {
    const port = rest.subarray(1);
    if (port.length !== 0 && port.every(x => isAsciiDigit(x))) return host2;
  }
  return NOTHING;
}

/**
 * Cross-origin guard for the HMR WebSocket. WebSocket handshakes are exempt
 * from the same-origin policy, so any page the developer visits could open
 * `ws://localhost:<port>/_bun/hmr` and subscribe to hot-update payloads (the
 * bundled source) — the browser still sends `Host: localhost`, so
 * `isAllowedDevHost` alone does not stop it. Browsers always include an
 * `Origin` header on WebSocket handshakes; require its host to be the
 * request's own host or a localhost name. Requests without an `Origin`
 * header (non-browser clients) are allowed.
 */
export function isAllowedDevOrigin(req: Any): boolean {
  const origin = requestHeader(req, letters("origin"));
  if (origin === null) return true;
  // An origin is `scheme "://" host [":" port]`; opaque origins serialize
  // to `null` and are rejected here.
  const schemeEnd = indexOf(origin, letters("://"));
  if (schemeEnd === null) return false;
  const originHost = hostWithoutPort(origin.subarray(schemeEnd + 3));
  if (isSameInAnyCase(originHost, letters("localhost"), true)) return true;
  if (
    originHost.length > IS_ALLOWED_DEV_ORIGIN_DOT_LOCALHOST.length &&
    isSameInAnyCase(
      originHost.subarray(originHost.length - IS_ALLOWED_DEV_ORIGIN_DOT_LOCALHOST.length),
      IS_ALLOWED_DEV_ORIGIN_DOT_LOCALHOST,
      true,
    )
  )
    return true;
  const host = requestHeader(req, letters("host"));
  if (host !== null) return isSameInAnyCase(originHost, hostWithoutPort(host), true);
  return false;
}

const IS_ALLOWED_DEV_ORIGIN_DOT_LOCALHOST: Bytes = bytesOf(".localhost");

export function hostForbidden(resp: Pinned<Reply>): void {
  "use inline";
  resp.corked(() => {
    resp.writeStatus(letters("403 Forbidden"));
    resp.end(letters("Blocked: Host header does not match the dev server"), false);
  });
}

export function originForbidden(resp: Pinned<Reply>): void {
  "use inline";
  resp.corked(() => {
    resp.writeStatus(letters("403 Forbidden"));
    resp.end(letters("Blocked: Origin header does not match the dev server"), false);
  });
}

export function notFound(resp: Pinned<Reply>): void {
  "use inline";
  resp.corked(() => {
    onNotFoundCorked(resp);
  });
}

function onNotFoundCorked(resp: Pinned<Reply>): void {
  "use inline";
  resp.writeStatus(letters("404 Not Found"));
  resp.end(letters("Not Found"), false);
}

export function onOutdatedJsCorked(resp: Pinned<Reply>): void {
  // Send a payload to instantly reload the page. This only happens when the
  // client bundle is invalidated while the page is loading, aka when you
  // perform many file updates that cannot be hot-updated.
  resp.writeStatus(letters("200 OK"));
  resp.writeHeader(letters("Content-Type"), cowDeref_U8s(JAVASCRIPT().value));
  resp.end(TRY_LOCATION_RELOAD, false);
}

export function onJsRequest(dev: DevServer, req: Gc<Ref<Any>>, resp: Pinned<Reply>): void {
  const routeId = requestParameter(req.value, 0);
  const isMap = hasSuffixComptime(routeId, letters(".js.map"));
  if (!isMap && !hasSuffixComptime(routeId, letters(".js"))) {
    notFound(resp);
    return;
  }
  const minLen = 19 + (isMap ? 4 : 0);
  if (routeId.length < minLen) {
    notFound(resp);
    return;
  }
  const hex = routeId.subarray(routeId.length - minLen, routeId.length - minLen + 16);
  const id = parseHexToU64(hex);
  if (id === null) {
    notFound(resp);
    return;
  }
  if (isMap) {
    const entry = dev.sourceMaps.entries.get_2(keyInit(id), autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey);
    if (entry === null) {
      notFound(resp);
      return;
    }
    const jsonBytes = pinned(
      handleOom_VecU8RuntimeErrorError(caught((): Pinned<Buf> => entry.renderJson(sourceIdKind(id), Side.Client), ThrownRuntimeErrorError)),
    );
    const response = StaticRoute.initFromAnyBlob(anyFromOwnedSlice(jsonBytes), new InitFromBytesOptions(dev.server, JSON_KEPT, 200));
    StaticRoute.onRequest(response, { kind: AnyRequestKind.H1, value: req }, resp);
    return;
  }
  const index = int(id & 0xffffffffn);
  const generation = int(id >> 32n);
  // Check the range first because `Index.init` asserts on `u32::MAX`, which the URL can contain.
  if (index >= dev.routeBundles.length) {
    notFound(resp);
    return;
  }
  const routeBundleIndex = genericIndexInit<u32>(index);
  dev.serveClientScript(routeBundleIndex, generation, resp, methodWhich(requestMethod(req.value)) ?? Method.POST);
}

export function onAssetRequest(dev: DevServer, req: Ref<Any>, resp: Pinned<Reply>): void {
  const param = requestParameter(req.value, 0);
  if (param.length < 16) {
    notFound(resp);
    return;
  }
  const hex = param.subarray(0, 16);
  const hash = parseHexToU64(hex);
  if (hash === null) {
    notFound(resp);
    return;
  }
  const asset = dev.graphs.assets.get(hash);
  if (asset === null) {
    notFound(resp);
    return;
  }
  StaticRoute.on(asset.clone(StaticRoute), resp);
}

export function onSrcRequest(dev: DevServer, req: Ref<Any>, resp: Pinned<Reply>): void {
  if (requestHeader(req.value, letters("open-in-editor")) === null) {
    resp.writeStatus(letters("501 Not Implemented"));
    resp.end(VIEWING_SOURCE_WITHOUT, false);
    return;
  }
  // TODO: better editor detection. on chloe's dev env, this opens apple terminal + vim
  resp.writeStatus(letters("501 Not Implemented"));
  resp.end(letters("TODO"), false);
}

export function onRequest(dev: DevServer, req: Gc<Ref<Any>>, resp: Pinned<Reply>): void {
  const pathname = extractPathnameFromUrl(requestUrl(req.value));
  const room = MatchedParams.default();
  const matched = dev.router.matchSlow(pathname, room);
  if (matched !== null) {
    const routeBundleIndex: u32 = unfailing(
      () => getOrPutRouteBundle(dev, { kind: UnresolvedIndexKind.Framework, value: matched }),
      ThrownRuntimeErrorError,
    );
    const ctx = pinned(
      new RequestEnsureRouteBundledCtx({ kind: ReqOrSavedKind.Req, value: req }, resp, HandlerKind.ServerHandler, routeBundleIndex),
    );
    const rbi = ctx.routeBundleIndex;
    const bundled = failureOf(() => ensureRouteIsBundled(dev, rbi, ctx), ThrownJsError);
    if (bundled instanceof ThrownJsError && bundled.error === JsError.OutOfMemory) unreachable();
    if (bundled instanceof ThrownJsError) throw bundled;
    return;
  }
  if (!dev.server!.config().onRequest.isEmpty()) {
    const server = dev.server;
    if (server === null) unreachable();
    server.onRequest(req, resp);
    return;
  }
  resp = sendBuiltInNotFound(resp);
}

function sendBuiltInNotFound(resp: Pinned<Reply>): Pinned<Reply> {
  "use inline";
  resp.writeStatus(letters("404 Not Found"));
  resp.end(letters("404 Not Found"), true);
  return resp;
}

/**
 * Problem statement documented on `SCRIPT_UNREF_PAYLOAD`
 * Takes 8 bytes: The generation ID in hex.
 */
export class UnrefSourceMapRequest implements Value {
  constructor(readonly dev: Pinned<PendingRequest<BackRef<DevServer, DevServer>>>) {}

  onBody(body: Bytes, resp: Pinned<Reply>): void {
    via_uwsSysErrorErrorFrom_ThrownRuntimeErrorError(() => this.runWithBody(body, resp));
  }

  static run(dev: DevServer, given: Ref<Any>, resp: Pinned<Body>): void {
    const dev2 = PendingRequest.new(BackRef.newMut(dev));
    BodyReaderMixin.readBodyUnrefSourceMapRequest(new UnrefSourceMapRequest(dev2), resp);
  }

  runWithBody(body: Bytes, r: Pinned<Reply>): void {
    if (body.length !== 8) throw new ThrownRuntimeErrorError({ kind: ErrorKind.InvalidRequest });
    const generationBytes = zeros(4);
    let result: usize;
    try {
      result = immutableDecodeHexToBytes_1358(generationBytes, body);
    } catch (e) {
      if (!(e instanceof ThrownDecodeHexError)) throw e;
      throw new ThrownRuntimeErrorError({ kind: ErrorKind.InvalidRequest });
    }
    const generation = load32(generationBytes, 0);
    const sourceMapKey = keyInit(wrapU64(u64(generation) << 32n));
    this.dev.value.asPtr<DevServer>()!.sourceMaps.removeOrUpgradeWeakRef(sourceMapKey, RemoveOrUpgradeMode.Remove);
    r.writeStatus(letters("204 No Content"));
    r.end(NOTHING, false);
  }
}

/**
 * Returns the pathname of a URL or HTTP request target, without the query string or hash.
 * Returns a target that doesn't have a path (`CONNECT host:port`, `OPTIONS *`) unchanged.
 */
export function extractPathnameFromUrl(url: Bytes): Bytes {
  let pathname: Bytes;
  if (url.length > 0 && url[0] === ch("/")) {
    pathname = url;
  } else {
    const schemeEnd = indexOf(url, letters("://"));
    if (schemeEnd !== null) {
      const afterScheme = url.subarray(schemeEnd + 3);
      const pathStart = indexOfAny(afterScheme, letters("/?#"));
      if (pathStart !== null && afterScheme[pathStart] === ch("/")) pathname = afterScheme.subarray(pathStart);
      else pathname = letters("/");
    } else {
      return url;
    }
  }
  return pathname.subarray(0, indexOfAny(pathname, letters("?#")) ?? pathname.length);
}
