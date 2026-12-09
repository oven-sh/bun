"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { zeros } from "../../../rust/buf.ts";
import { bytesOf } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import type { SavedRequest } from "../../model/runtime/server.ts";
import type { Reply } from "../../model/uws-sys/response.ts";
import { httpStatusTextGet } from "./httpstatus-text.ts";

export function writeStatus(resp: Pinned<Reply>, status: u16): void {
  const text = httpStatusTextGet(status);
  if (text !== null) {
    resp.writeStatus(text);
    return;
  }
  const buf = zeros(48);
  let cursor = buf;
  const bytes = bytesOf(`${status} HM`);
  const fits = Math.min(bytes.length, cursor.length);
  cursor.set(bytes.subarray(0, fits));
  cursor = cursor.subarray(fits);
  const written = 48 - cursor.length;
  resp.writeStatus(buf.subarray(0, written));
}

export const enum SavedRequestUnionKind {
  /** Direct pointer to a µWebSockets request that is still on the stack. */
  Stack,
  /** Heap-allocated copy that persists beyond the initial handler frame. */
  Saved,
}
export type SavedRequestUnion =
  | { readonly kind: SavedRequestUnionKind.Stack; readonly value: Gc<Ref<Any>> }
  | { readonly kind: SavedRequestUnionKind.Saved; readonly value: SavedRequest };
