"use on demand";

/**
 * We do this to avoid asking BoringSSL what the digest name is, because
 * that API is confusing.
 */
export const enum Algorithm {
  Blake2b256,
  Blake2b512,
  Blake2s256,
  Md4,
  Md5,
  Ripemd160,
  Sha1,
  Sha224,
  Sha256,
  Sha384,
  Sha512,
  Sha512_224,
  Sha512_256,
  Sha3_224,
  Sha3_256,
  Sha3_384,
  Sha3_512,
  Shake128,
  Shake256,
}
