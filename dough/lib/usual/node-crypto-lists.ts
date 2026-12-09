import { randomFillSync } from "./node-crypto.ts";
import { $asTask } from "./timers.ts";

const HASHES =
  "RSA-MD5 RSA-RIPEMD160 RSA-SHA1 RSA-SHA1-2 RSA-SHA224 RSA-SHA256 RSA-SHA3-224 RSA-SHA3-256 RSA-SHA3-384 RSA-SHA3-512 RSA-SHA384 RSA-SHA512 RSA-SHA512/224 RSA-SHA512/256 " +
  "blake2b-512 blake2b512 id-rsassa-pkcs1-v1_5-with-sha3-224 id-rsassa-pkcs1-v1_5-with-sha3-256 id-rsassa-pkcs1-v1_5-with-sha3-384 id-rsassa-pkcs1-v1_5-with-sha3-512 md4 md5 " +
  "md5-sha1 md5WithRSAEncryption ripemd ripemd-160 ripemd160 ripemd160WithRSA rmd160 sha-1 sha-224 sha-256 sha-384 sha-512 sha-512/224 sha-512/256 sha1 sha1WithRSAEncryption " +
  "sha2-224 sha2-256 sha2-384 sha2-512 sha2-512/224 sha2-512/256 sha224 sha224WithRSAEncryption sha256 sha256WithRSAEncryption sha3-224 sha3-256 sha3-384 sha3-512 sha384 " +
  "sha384WithRSAEncryption sha512 sha512-224 sha512-224WithRSAEncryption sha512-256 sha512-256WithRSAEncryption sha512WithRSAEncryption ssl3-md5 ssl3-sha1";
const CIPHERS =
  "aes-128-cbc aes-128-cfb aes-128-ctr aes-128-ecb aes-128-gcm aes-128-ofb aes-192-cbc aes-192-ctr aes-192-ecb aes-192-gcm aes-192-ofb aes-256-cbc aes-256-cfb aes-256-ctr " +
  "aes-256-ecb aes-256-gcm aes-256-ofb bf-cbc bf-cfb bf-ecb des-cbc des-ecb des-ede des-ede-cbc des-ede3 des-ede3-cbc rc2-cbc rc4";

export function getHashes(): $Shared<string[]> {
  return HASHES.split(" ");
}

export function getCiphers(): $Shared<string[]> {
  return CIPHERS.split(" ");
}

function tell<A>(done, ...args: A): void {
  $asTask(() => void $calledLoosely(done, args));
}

export function randomFill<T extends Copy>(into: T, a, b?, c?): void {
  if (typeof a === "function") tell(a, null, randomFillSync(into));
  else if (typeof b === "function") tell(b, null, randomFillSync(into, a));
  else tell(c, null, randomFillSync(into, a, b));
}
