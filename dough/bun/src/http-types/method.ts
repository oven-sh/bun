"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import type { StringPointer } from "../bun-core/util.ts";

export const enum Method {
  ACL,
  BIND,
  CHECKOUT,
  CONNECT,
  COPY,
  DELETE,
  GET,
  HEAD,
  LINK,
  LOCK,
  M_SEARCH,
  MERGE,
  MKACTIVITY,
  MKADDRESSBOOK,
  MKCALENDAR,
  MKCOL,
  MOVE,
  NOTIFY,
  OPTIONS,
  PATCH,
  POST,
  PROPFIND,
  PROPPATCH,
  PURGE,
  PUT,
  /** https://httpwg.org/http-extensions/draft-ietf-httpbis-safe-method-w-body.html */
  QUERY,
  REBIND,
  REPORT,
  SEARCH,
  SOURCE,
  SUBSCRIBE,
  TRACE,
  UNBIND,
  UNLINK,
  UNLOCK,
  UNSUBSCRIBE,
}

function methodmapGet(key: Bytes): Method | null {
  switch (key.length) {
    case 3:
      if (isText(key, "ACL")) return Method.ACL;
      if (isText(key, "GET")) return Method.GET;
      if (isText(key, "PUT")) return Method.PUT;
      if (isText(key, "acl")) return Method.ACL;
      if (isText(key, "get")) return Method.GET;
      if (isText(key, "put")) return Method.PUT;
      return null;
    case 4:
      if (isText(key, "BIND")) return Method.BIND;
      if (isText(key, "COPY")) return Method.COPY;
      if (isText(key, "HEAD")) return Method.HEAD;
      if (isText(key, "LINK")) return Method.LINK;
      if (isText(key, "LOCK")) return Method.LOCK;
      if (isText(key, "MOVE")) return Method.MOVE;
      if (isText(key, "POST")) return Method.POST;
      if (isText(key, "bind")) return Method.BIND;
      if (isText(key, "copy")) return Method.COPY;
      if (isText(key, "head")) return Method.HEAD;
      if (isText(key, "link")) return Method.LINK;
      if (isText(key, "lock")) return Method.LOCK;
      if (isText(key, "move")) return Method.MOVE;
      if (isText(key, "post")) return Method.POST;
      return null;
    case 5:
      if (isText(key, "MERGE")) return Method.MERGE;
      if (isText(key, "MKCOL")) return Method.MKCOL;
      if (isText(key, "PATCH")) return Method.PATCH;
      if (isText(key, "PURGE")) return Method.PURGE;
      if (isText(key, "QUERY")) return Method.QUERY;
      if (isText(key, "TRACE")) return Method.TRACE;
      if (isText(key, "merge")) return Method.MERGE;
      if (isText(key, "mkcol")) return Method.MKCOL;
      if (isText(key, "patch")) return Method.PATCH;
      if (isText(key, "purge")) return Method.PURGE;
      if (isText(key, "query")) return Method.QUERY;
      if (isText(key, "trace")) return Method.TRACE;
      return null;
    case 6:
      if (isText(key, "DELETE")) return Method.DELETE;
      if (isText(key, "NOTIFY")) return Method.NOTIFY;
      if (isText(key, "REBIND")) return Method.REBIND;
      if (isText(key, "REPORT")) return Method.REPORT;
      if (isText(key, "SEARCH")) return Method.SEARCH;
      if (isText(key, "SOURCE")) return Method.SOURCE;
      if (isText(key, "UNBIND")) return Method.UNBIND;
      if (isText(key, "UNLINK")) return Method.UNLINK;
      if (isText(key, "UNLOCK")) return Method.UNLOCK;
      if (isText(key, "delete")) return Method.DELETE;
      if (isText(key, "notify")) return Method.NOTIFY;
      if (isText(key, "rebind")) return Method.REBIND;
      if (isText(key, "report")) return Method.REPORT;
      if (isText(key, "search")) return Method.SEARCH;
      if (isText(key, "source")) return Method.SOURCE;
      if (isText(key, "unbind")) return Method.UNBIND;
      if (isText(key, "unlink")) return Method.UNLINK;
      if (isText(key, "unlock")) return Method.UNLOCK;
      return null;
    case 7:
      if (isText(key, "CONNECT")) return Method.CONNECT;
      if (isText(key, "OPTIONS")) return Method.OPTIONS;
      if (isText(key, "connect")) return Method.CONNECT;
      if (isText(key, "options")) return Method.OPTIONS;
      return null;
    case 8:
      if (isText(key, "CHECKOUT")) return Method.CHECKOUT;
      if (isText(key, "M-SEARCH")) return Method.M_SEARCH;
      if (isText(key, "PROPFIND")) return Method.PROPFIND;
      if (isText(key, "checkout")) return Method.CHECKOUT;
      if (isText(key, "m-search")) return Method.M_SEARCH;
      if (isText(key, "propfind")) return Method.PROPFIND;
      return null;
    case 9:
      if (isText(key, "PROPPATCH")) return Method.PROPPATCH;
      if (isText(key, "SUBSCRIBE")) return Method.SUBSCRIBE;
      if (isText(key, "proppatch")) return Method.PROPPATCH;
      if (isText(key, "subscribe")) return Method.SUBSCRIBE;
      return null;
    case 10:
      if (isText(key, "MKACTIVITY")) return Method.MKACTIVITY;
      if (isText(key, "MKCALENDAR")) return Method.MKCALENDAR;
      if (isText(key, "mkactivity")) return Method.MKACTIVITY;
      if (isText(key, "mkcalendar")) return Method.MKCALENDAR;
      return null;
    case 11:
      if (isText(key, "UNSUBSCRIBE")) return Method.UNSUBSCRIBE;
      if (isText(key, "unsubscribe")) return Method.UNSUBSCRIBE;
      return null;
    case 13:
      if (isText(key, "MKADDRESSBOOK")) return Method.MKADDRESSBOOK;
      if (isText(key, "mkaddressbook")) return Method.MKADDRESSBOOK;
      return null;
    default:
      return null;
  }
}

/**
 * Uppercase HTTP method token. `M_SEARCH` renders as `"M-SEARCH"` (the
 * wire form).
 */
export function methodAsStr(self: Method): string {
  switch (self) {
    case Method.ACL:
      return "ACL";
    case Method.BIND:
      return "BIND";
    case Method.CHECKOUT:
      return "CHECKOUT";
    case Method.CONNECT:
      return "CONNECT";
    case Method.COPY:
      return "COPY";
    case Method.DELETE:
      return "DELETE";
    case Method.GET:
      return "GET";
    case Method.HEAD:
      return "HEAD";
    case Method.LINK:
      return "LINK";
    case Method.LOCK:
      return "LOCK";
    case Method.M_SEARCH:
      return "M-SEARCH";
    case Method.MERGE:
      return "MERGE";
    case Method.MKACTIVITY:
      return "MKACTIVITY";
    case Method.MKADDRESSBOOK:
      return "MKADDRESSBOOK";
    case Method.MKCALENDAR:
      return "MKCALENDAR";
    case Method.MKCOL:
      return "MKCOL";
    case Method.MOVE:
      return "MOVE";
    case Method.NOTIFY:
      return "NOTIFY";
    case Method.OPTIONS:
      return "OPTIONS";
    case Method.PATCH:
      return "PATCH";
    case Method.POST:
      return "POST";
    case Method.PROPFIND:
      return "PROPFIND";
    case Method.PROPPATCH:
      return "PROPPATCH";
    case Method.PURGE:
      return "PURGE";
    case Method.PUT:
      return "PUT";
    case Method.QUERY:
      return "QUERY";
    case Method.REBIND:
      return "REBIND";
    case Method.REPORT:
      return "REPORT";
    case Method.SEARCH:
      return "SEARCH";
    case Method.SOURCE:
      return "SOURCE";
    case Method.SUBSCRIBE:
      return "SUBSCRIBE";
    case Method.TRACE:
      return "TRACE";
    case Method.UNBIND:
      return "UNBIND";
    case Method.UNLINK:
      return "UNLINK";
    case Method.UNLOCK:
      return "UNLOCK";
    default:
      return "UNSUBSCRIBE";
  }
}

/** Returns true if a response to this method can have a body (RFC 9112 §6.3 excludes only HEAD). */
function methodHasBody(self: Method): boolean {
  return self !== Method.HEAD;
}

/**
 * RFC 9110: GET/HEAD have no defined body semantics; TRACE "MUST NOT
 * send content" (§9.3.8). OPTIONS MAY include content (§9.3.7) so it is
 * not excluded here; servers must read it and clients must frame it.
 */
export function methodHasRequestBody(self: Method): boolean {
  "use inline";
  return !(self === Method.GET || self === Method.HEAD || self === Method.TRACE);
}

/**
 * Per RFC 7231 §4.2.2, idempotent methods are safe to retry on
 * keep-alive connection resets. POST and PATCH are NOT idempotent
 * and must not be silently retried.
 */
function methodIsIdempotent(self: Method): boolean {
  "use inline";
  switch (self) {
    case Method.GET:
    case Method.HEAD:
    case Method.PUT:
    case Method.DELETE:
    case Method.OPTIONS:
    case Method.TRACE:
    case Method.QUERY:
      return true;
    default:
      return false;
  }
}

export function methodFind(str: Bytes): Method | null {
  return methodWhich(str);
}

/**
 * Looks up the method in `METHOD_MAP` (length dispatch + constant-length
 * word compares; no hashing — a `phf::Map` here cost a SipHash13 round per
 * lookup, ≈ 0.6 % self-time in a Bun.serve hello-world profile, called
 * twice per request).
 *
 * `#[inline]`: this lookup should be fully
 * inlined into `NodeHTTPResponse.createForJS` (no separate symbol in the
 * release binary). Without the hint LLVM keeps this as a ~600-byte
 * out-of-line call because the full compare tree looks heavy, even though
 * every per-request caller only ever exercises the len=3 `b"GET"` arm —
 * trivially branch-predicted once the length dispatch is visible
 * at the call site. Showed up as 8 self-time samples (0.09 %) in the
 * `server/node-http` bench from the call alone.
 */
export function methodWhich(str: Bytes): Method | null {
  return methodmapGet(str);
}

/** The HTTP client's copy of the method. A token is stored in the request's header buffer. */
export const enum MethodRefKind {
  Known,
  Token,
}
export type MethodRef =
  { readonly kind: MethodRefKind.Known; readonly value: Method } | { readonly kind: MethodRefKind.Token; readonly value: StringPointer };

export function methodRefFrom(method: Method): MethodRef {
  return { kind: MethodRefKind.Known, value: method };
}

export function methodRefEq(self: MethodRef, other: Method): boolean {
  "use inline";
  return methodRefKnown(self) === other;
}

export function methodRefKnown(self: MethodRef): Method | null {
  "use inline";
  if (self.kind === MethodRefKind.Known) return self.value;
  return null;
}

export function methodRefHasBody(self: MethodRef): boolean {
  "use inline";
  const method = methodRefKnown(self);
  return method === null || methodHasBody(method);
}

export function methodRefHasRequestBody(self: MethodRef): boolean {
  "use inline";
  const method = methodRefKnown(self);
  return method === null || methodHasRequestBody(method);
}

export function methodRefIsIdempotent(self: MethodRef): boolean {
  "use inline";
  const method = methodRefKnown(self);
  return method !== null && methodIsIdempotent(method);
}
