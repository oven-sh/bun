//! Message digests by name.

use bun_boringssl_sys::{
    EVP_MD, EVP_blake2b256, EVP_blake2b512, EVP_get_digestbyname, EVP_md4, EVP_md5, EVP_md5_sha1,
    EVP_ripemd160, EVP_sha1, EVP_sha3_224, EVP_sha3_256, EVP_sha3_384, EVP_sha3_512, EVP_sha224,
    EVP_sha256, EVP_sha384, EVP_sha512, EVP_sha512_224, EVP_sha512_256,
};

type DigestFn = extern "C" fn() -> &'static EVP_MD;

bun_core::comptime_string_map! {
    /// At most 64, so that it is a tree of comparisons. The rest is in `LONG_NAMES`.
    static DIGESTS: DigestFn = {
        b"blake2b256" => EVP_blake2b256,
        b"blake2b-512" => EVP_blake2b512,
        b"blake2b512" => EVP_blake2b512,
        b"md4" => EVP_md4,
        b"md5" => EVP_md5,
        b"rsa-md5" => EVP_md5,
        b"ssl3-md5" => EVP_md5,
        b"md5-sha1" => EVP_md5_sha1,
        b"ripemd" => EVP_ripemd160,
        b"ripemd-160" => EVP_ripemd160,
        b"ripemd160" => EVP_ripemd160,
        b"rmd160" => EVP_ripemd160,
        b"rsa-ripemd160" => EVP_ripemd160,
        b"rsa-sha1" => EVP_sha1,
        b"rsa-sha1-2" => EVP_sha1,
        b"sha-1" => EVP_sha1,
        b"sha1" => EVP_sha1,
        b"sha128" => EVP_sha1,
        b"ssl3-sha1" => EVP_sha1,
        b"rsa-sha224" => EVP_sha224,
        b"sha-224" => EVP_sha224,
        b"sha2-224" => EVP_sha224,
        b"sha224" => EVP_sha224,
        b"rsa-sha256" => EVP_sha256,
        b"sha-256" => EVP_sha256,
        b"sha2-256" => EVP_sha256,
        b"sha256" => EVP_sha256,
        b"rsa-sha384" => EVP_sha384,
        b"sha-384" => EVP_sha384,
        b"sha2-384" => EVP_sha384,
        b"sha384" => EVP_sha384,
        b"rsa-sha3-224" => EVP_sha3_224,
        b"sha3-224" => EVP_sha3_224,
        b"rsa-sha3-256" => EVP_sha3_256,
        b"sha3-256" => EVP_sha3_256,
        b"rsa-sha3-384" => EVP_sha3_384,
        b"sha3-384" => EVP_sha3_384,
        b"rsa-sha3-512" => EVP_sha3_512,
        b"sha3-512" => EVP_sha3_512,
        b"rsa-sha512" => EVP_sha512,
        b"sha-512" => EVP_sha512,
        b"sha2-512" => EVP_sha512,
        b"sha512" => EVP_sha512,
        b"rsa-sha512/224" => EVP_sha512_224,
        b"sha-512/224" => EVP_sha512_224,
        b"sha-512224" => EVP_sha512_224,
        b"sha-512_224" => EVP_sha512_224,
        b"sha2-512/224" => EVP_sha512_224,
        b"sha512-224" => EVP_sha512_224,
        b"rsa-sha512/256" => EVP_sha512_256,
        b"sha-512/256" => EVP_sha512_256,
        b"sha-512256" => EVP_sha512_256,
        b"sha-512_256" => EVP_sha512_256,
        b"sha2-512/256" => EVP_sha512_256,
        b"sha512-256" => EVP_sha512_256,
    };
}

bun_core::comptime_string_map! {
    static LONG_NAMES: DigestFn = {
        b"md5withrsaencryption" => EVP_md5,
        b"ripemd160withrsa" => EVP_ripemd160,
        b"sha1withrsaencryption" => EVP_sha1,
        b"sha224withrsaencryption" => EVP_sha224,
        b"sha256withrsaencryption" => EVP_sha256,
        b"sha384withrsaencryption" => EVP_sha384,
        b"id-rsassa-pkcs1-v1_5-with-sha3-224" => EVP_sha3_224,
        b"id-rsassa-pkcs1-v1_5-with-sha3-256" => EVP_sha3_256,
        b"id-rsassa-pkcs1-v1_5-with-sha3-384" => EVP_sha3_384,
        b"id-rsassa-pkcs1-v1_5-with-sha3-512" => EVP_sha3_512,
        b"sha512withrsaencryption" => EVP_sha512,
        b"sha512-224withrsaencryption" => EVP_sha512_224,
        b"sha512-256withrsaencryption" => EVP_sha512_256,
    };
}

/// Node's `getHashes()`, in its order, for what [`by_name`] finds, and md4, which Node leaves to its legacy provider.
pub const NAMES: &[&str] = &[
    "RSA-MD5",
    "RSA-RIPEMD160",
    "RSA-SHA1",
    "RSA-SHA1-2",
    "RSA-SHA224",
    "RSA-SHA256",
    "RSA-SHA3-224",
    "RSA-SHA3-256",
    "RSA-SHA3-384",
    "RSA-SHA3-512",
    "RSA-SHA384",
    "RSA-SHA512",
    "RSA-SHA512/224",
    "RSA-SHA512/256",
    "blake2b-512",
    "blake2b512",
    "id-rsassa-pkcs1-v1_5-with-sha3-224",
    "id-rsassa-pkcs1-v1_5-with-sha3-256",
    "id-rsassa-pkcs1-v1_5-with-sha3-384",
    "id-rsassa-pkcs1-v1_5-with-sha3-512",
    "md4",
    "md5",
    "md5-sha1",
    "md5WithRSAEncryption",
    "ripemd",
    "ripemd-160",
    "ripemd160",
    "ripemd160WithRSA",
    "rmd160",
    "sha-1",
    "sha-224",
    "sha-256",
    "sha-384",
    "sha-512",
    "sha-512/224",
    "sha-512/256",
    "sha1",
    "sha1WithRSAEncryption",
    "sha2-224",
    "sha2-256",
    "sha2-384",
    "sha2-512",
    "sha2-512/224",
    "sha2-512/256",
    "sha224",
    "sha224WithRSAEncryption",
    "sha256",
    "sha256WithRSAEncryption",
    "sha3-224",
    "sha3-256",
    "sha3-384",
    "sha3-512",
    "sha384",
    "sha384WithRSAEncryption",
    "sha512",
    "sha512-224",
    "sha512-224WithRSAEncryption",
    "sha512-256",
    "sha512-256WithRSAEncryption",
    "sha512WithRSAEncryption",
    "ssl3-md5",
    "ssl3-sha1",
];

pub fn by_name(name: &[u8]) -> Option<&'static EVP_MD> {
    // Most names are in lower case, which saves folding them.
    let known = (DIGESTS.get(name))
        .or_else(|| DIGESTS.get_ascii_case_insensitive(name))
        .or_else(|| LONG_NAMES.get_ascii_case_insensitive(name));
    if let Some(get) = known {
        return Some(get());
    }
    match name {
        // DSA's names for SHA-1, which Node takes in these two spellings.
        b"dss1" | b"DSS1" => Some(EVP_sha1()),
        _ => crate::with_cstr(name, EVP_get_digestbyname),
    }
}

/// Node's limit.
pub const MAX_HKDF_INFO_LENGTH: usize = 1024;

/// RFC 5869, 2.3
pub fn max_hkdf_length(md: &EVP_MD) -> usize {
    255 * md.size()
}
