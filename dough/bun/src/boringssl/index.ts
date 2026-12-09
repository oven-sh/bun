"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { checkServerIdentity } from "../model/boringssl.ts";
import type { SSL } from "../model/boringssl-sys/boringssl.ts";

/** What a client says about the name on the server's certificate, inside the handshake. openssl.cpp's `US_IDENTITY_*`. */
export const enum ServerIdentity {
  Rejected,
  Accepted,
  /** No native check here: the owner decides after the handshake. */
  Unchecked,
}

/** `checkServerIdentity` as a verdict. `null` or an empty `host` is `ServerIdentity.Unchecked`. */
export function serverIdentity(ssl: SSL, host: Bytes | null): ServerIdentity {
  "use inline";
  if (host !== null && host.length !== 0) {
    if (checkServerIdentity(ssl, host)) return ServerIdentity.Accepted;
    return ServerIdentity.Rejected;
  }
  return ServerIdentity.Unchecked;
}
