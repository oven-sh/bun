"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { i64 } from "dough";
import { systemErrnoInit } from "../errno/index.ts";
import type { SystemErrno } from "../errno/linux-errno.ts";

export const enum ConnectTargetKind {
  Host,
  Unix,
  Fd,
}
export type ConnectTarget =
  | { readonly kind: ConnectTargetKind.Host; readonly first: Bytes; readonly second: i32; readonly third: [Bytes, u16] | null }
  | { readonly kind: ConnectTargetKind.Unix; readonly value: Bytes }
  | { readonly kind: ConnectTargetKind.Fd; readonly fd: i32 };

/** Decodes an error uSockets reported for a listen, a connect or a close: an errno, or a Windows error code. */
export function socketGroupErrno(err: i32): SystemErrno | null {
  "use inline";
  if (err === 0) return null;
  return systemErrnoInit(i64(err));
}
