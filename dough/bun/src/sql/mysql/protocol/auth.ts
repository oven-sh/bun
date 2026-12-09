"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import {
  sha1Final,
  sha1Hash,
  sha1Init,
  sha1Update,
  sha256Final,
  sha256Hash,
  sha256Init,
  sha256Update,
} from "../../../model/sha-hmac/sha/evp.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./any-my-sqlerror.ts";

export const NONCE_LENGTH: usize = 20;

/** The server terminates the nonce with a NUL that is not part of it. */
export function nonce(pluginData: Bytes): Bytes {
  "use inline";
  if (pluginData.length < 20) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.MissingAuthData);
  return kept(pluginData.subarray(0, 20));
}

export function mysqlNativePasswordScramble(password: Bytes, nonce: Bytes): Bytes {
  // SHA1( password ) XOR SHA1( nonce + SHA1( SHA1( password ) ) ) )
  const stage = zeros(20);
  const stage2 = zeros(20);
  const stage3 = zeros(20);
  const result = zeros(20);
  // Stage 1: SHA1(password)
  sha1Hash(password, stage);
  // Stage 2: SHA1(SHA1(password))
  sha1Hash(stage, stage2);
  // Stage 3: SHA1(nonce + SHA1(SHA1(password)))
  let sha1 = sha1Init();
  sha1 = sha1Update(sha1, nonce);
  sha1 = sha1Update(sha1, stage2);
  sha1 = sha1Final(sha1, stage3);
  // `defer sha1.deinit()` → handled by Drop on SHA1
  // Final: stage1 XOR stage3
  for (let i = 0; i < 20; i++) {
    const d = stage[i];
    const d2 = stage3[i];
    result[i] = d2 ^ d;
  }
  return kept(result);
}

export function cachingSha2PasswordScramble(password: Bytes, nonce: Bytes): Bytes {
  // XOR(SHA256(password), SHA256(SHA256(SHA256(password)), nonce))
  const digest = zeros(32);
  const digest2 = zeros(32);
  const digest3 = zeros(32);
  const result = zeros(32);
  // SHA256(password)
  sha256Hash(password, digest);
  // SHA256(SHA256(password))
  sha256Hash(digest, digest2);
  // SHA256(SHA256(SHA256(password)) + nonce): the double hash comes FIRST.
  // mysql_native_password concatenates the other way around; the server's
  // Generate_scramble (sha2_password_common.cc) updates digest_stage2 then m_rnd.
  let sha256 = sha256Init();
  sha256 = sha256Update(sha256, digest2);
  sha256 = sha256Update(sha256, nonce);
  sha256 = sha256Final(sha256, digest3);
  // XOR(SHA256(password), digest3)
  for (let i = 0; i < 32; i++) {
    const d = digest[i];
    const d2 = digest3[i];
    result[i] = d ^ d2;
  }
  return kept(result);
}

export const FAST_AUTH_SUCCESS: u8 = 3;
export const PERFORM_FULL_AUTHENTICATION: u8 = 4;

export class EncryptedPassword implements Value {
  constructor(
    readonly password: Bytes,
    readonly publicKey: Bytes,
    readonly nonce: Inline<Bytes, 20>,
    readonly sequenceId: u8,
  ) {}
}
