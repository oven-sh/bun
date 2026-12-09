"use on demand";
import { bytesOf } from "../../../rust/bytes.ts";
import { rejectInHandshake } from "../../../rust/sockets.ts";
import { US_BUN_VERIFY_ERROR_T_PEER_DISCONNECTED, UsBunVerifyErrorT } from "../../ahead.ts";
import type { SSL } from "../boringssl-sys/boringssl.ts";

export function usSslSetInlineReject(ssl: SSL): void {
  rejectInHandshake(ssl.value);
}

export function usSslPeerDisconnectedError(): UsBunVerifyErrorT {
  "use inline";
  const all = "Client network socket disconnected before secure TLS connection was established";
  return new UsBunVerifyErrorT(US_BUN_VERIFY_ERROR_T_PEER_DISCONNECTED, bytesOf("ECONNRESET"), bytesOf(all));
}
