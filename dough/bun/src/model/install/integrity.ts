"use on demand";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { roomForDigest } from "../../../rust/hashing.ts";
import { pinned } from "../../../rust/vec.ts";
import { STANDARD_NO_PAD, ThrownZigBase64Error } from "../../base64/index.ts";
import { EMPTY_DIGEST_BUF, Integrity, TAG_SHA512 } from "../../install/integrity.ts";
import { decode } from "../base64/zig-base64.ts";
import { LocalKey } from "../std/thread/local.ts";

const AT_FIRST: boolean = false;

let IS_VERIFIED_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_VERIFIED(): Pinned<LocalKey<boolean>> {
  return (IS_VERIFIED_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

export function verify(it: Pinned<Integrity>, bytes: Bytes): boolean {
  "use inline";
  const localkey = IS_VERIFIED();
  const old = localkey.value;
  localkey.value = false;
  return old || it.verify(bytes);
}

export function parse(buf: Bytes): Integrity {
  const it = stripPrefix(buf, "sha512-");
  if (it !== null && it.length === 88 && endsWithText(it, "==")) {
    const digest = roomForDigest();
    if (
      !(failureOf(() => decode(STANDARD_NO_PAD.decoder, digest, it.subarray(0, 86)), ThrownZigBase64Error) instanceof ThrownZigBase64Error)
    ) {
      const integrity = pinned(new Integrity(TAG_SHA512, EMPTY_DIGEST_BUF.slice()));
      integrity.value.set(digest);
      return integrity.copy();
    }
  }
  return Integrity.parse(buf);
}
