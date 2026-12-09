"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { authenticate } from "../../../rust/calls.ts";
import { Algorithm } from "../../sha-hmac/sha.ts";

export function generate(key: Bytes, data: Bytes, algorithm: Algorithm, out: Bytes): Bytes | null {
  let how: string;
  switch (algorithm) {
    case Algorithm.Md5:
      how = "MD5";
      break;
    case Algorithm.Sha1:
      how = "SHA1";
      break;
    case Algorithm.Sha256:
      how = "SHA256";
      break;
    case Algorithm.Sha384:
      how = "SHA384";
      break;
    case Algorithm.Sha512:
      how = "SHA512";
      break;
    case Algorithm.Sha512_256:
      how = "SHA512_256";
      break;
    default:
      return null;
  }
  const len = authenticate(how, key, data, out);
  return out.subarray(0, len);
}
