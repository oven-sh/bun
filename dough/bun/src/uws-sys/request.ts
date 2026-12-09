"use on demand";
import type { Any } from "../../../bun/rust/script.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { absent } from "../../rust/system.ts";
import { requestHeader, requestMethod } from "../model/uws-sys/request.ts";
import { nullHandle } from "../opaque/index.ts";
import type { Request } from "./index.ts";

function getValueOfAnyRequest(anyRequest: AnyRequest): Gc<Ref<Any>> | null {
  switch (anyRequest.kind) {
    case AnyRequestKind.H1:
      return anyRequest.value;
    default:
      unreachable();
  }
}

/**
 * Transport-agnostic request handle. Static/file routes (and RangeRequest)
 * take this so the same handler body serves HTTP/1.1 and HTTP/3 without
 * `anytype` — `inline else` keeps dispatch monomorphic.
 */
export const enum AnyRequestKind {
  H1,
  H3,
}
export type AnyRequest =
  | { readonly kind: AnyRequestKind.H1; readonly value: Gc<Ref<Any>> | null }
  | { readonly kind: AnyRequestKind.H3; readonly value: Pinned<Request> | null };

export function anyRequestHeader(self: AnyRequest, name: Bytes): Bytes | null {
  if (self.kind === AnyRequestKind.H1) {
    const r = self.value;
    if (r === null) nullHandle();
    return requestHeader(r.value, name);
  }
  absent("bun_uws_sys::h3::header");
}

export function anyRequestMethod(self: AnyRequest): Bytes {
  if (self.kind === AnyRequestKind.H1) {
    const r = self.value;
    if (r === null) nullHandle();
    return requestMethod(r.value);
  }
  absent("bun_uws_sys::h3::method");
}

export function anyRequestSetYield(self: AnyRequest, anyRequest: boolean): AnyRequest {
  if (self.kind === AnyRequestKind.H1) {
    if (getValueOfAnyRequest(self) === null) nullHandle();
    return self;
  }
  absent("bun_uws_sys::h3::set_yield");
  return self;
}
