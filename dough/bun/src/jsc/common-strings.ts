"use on demand";
import { callInternal } from "../../rust/script.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { commonStringsForRustGiven } from "../model/outside.ts";

/**
 * Common strings from `BunCommonStrings.h`.
 *
 * All getters return a `JSC.JSString`.
 */
export class CommonStrings implements Value {
  /** `"error"` */
  error(): JSValue {
    return commonStringsForRustToJs(CommonStringsForRust.FetchError);
  }
}

/** Must be kept in sync with `CommonStringsForRust` in `BunCommonStrings.cpp`. */
export const enum CommonStringsForRust {
  IPv4,
  IPv6,
  IN4Loopback,
  IN6Any,
  Ipv4Lower,
  Ipv6Lower,
  FetchDefault,
  FetchError,
  FetchInclude,
  Buffer,
  BinaryTypeArrayBuffer,
  BinaryTypeUint8Array,
  Unknown,
  AlpnH2,
  AlpnHttp11,
  Utf8WithDash,
  QuicDatagramAbandoned,
  QuicDatagramAcknowledged,
  QuicDatagramLost,
  Base64,
  Write,
  FetchOptionCompress,
  FetchOptionDecompress,
  FetchOptionKeepalive,
  FetchOptionMaxRedirects,
  FetchOptionProtocol,
  FetchOptionProxy,
  FetchOptionS3,
  FetchOptionSession,
  FetchOptionTimeout,
  FetchOptionTls,
  FetchOptionUnix,
  FetchOptionVerbose,
  FetchBasic,
}

export function commonStringsForRustToJs(self: CommonStringsForRust): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__CommonStringsForRust__toJS", [commonStringsForRustGiven(self)]));
}
