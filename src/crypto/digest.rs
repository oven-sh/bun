//! Message digests by name.

use bun_boringssl_sys::{
    EVP_MD, EVP_blake2b256, EVP_blake2b512, EVP_get_digestbyname, EVP_md4, EVP_md5, EVP_md5_sha1,
    EVP_ripemd160, EVP_sha1, EVP_sha3_224, EVP_sha3_256, EVP_sha3_384, EVP_sha3_512, EVP_sha224,
    EVP_sha256, EVP_sha384, EVP_sha512, EVP_sha512_224, EVP_sha512_256,
};

type EvpMdGetter = extern "C" fn() -> &'static EVP_MD;

/// A name that is not in lower case follows its key.
macro_rules! digests {
    (@name $key:tt) => { $key };
    (@name $key:tt $name:tt) => { $name };
    ($($key:tt $(as $name:tt)? => $getter:ident,)*) => {
        /// Node's `getHashes()` in its order, limited to what BoringSSL has, plus md4.
        pub const NAMES: &[&str] = &[$(digests!(@name $key $($name)?)),*];

        bun_core::comptime_string_map! {
            static DIGESTS: EvpMdGetter = { $($key => $getter,)* };
        }
    };
}

digests! {
    "rsa-md5" as "RSA-MD5" => EVP_md5,
    "rsa-ripemd160" as "RSA-RIPEMD160" => EVP_ripemd160,
    "rsa-sha1" as "RSA-SHA1" => EVP_sha1,
    "rsa-sha1-2" as "RSA-SHA1-2" => EVP_sha1,
    "rsa-sha224" as "RSA-SHA224" => EVP_sha224,
    "rsa-sha256" as "RSA-SHA256" => EVP_sha256,
    "rsa-sha3-224" as "RSA-SHA3-224" => EVP_sha3_224,
    "rsa-sha3-256" as "RSA-SHA3-256" => EVP_sha3_256,
    "rsa-sha3-384" as "RSA-SHA3-384" => EVP_sha3_384,
    "rsa-sha3-512" as "RSA-SHA3-512" => EVP_sha3_512,
    "rsa-sha384" as "RSA-SHA384" => EVP_sha384,
    "rsa-sha512" as "RSA-SHA512" => EVP_sha512,
    "rsa-sha512/224" as "RSA-SHA512/224" => EVP_sha512_224,
    "rsa-sha512/256" as "RSA-SHA512/256" => EVP_sha512_256,
    "blake2b-512" => EVP_blake2b512,
    "blake2b512" => EVP_blake2b512,
    "id-rsassa-pkcs1-v1_5-with-sha3-224" => EVP_sha3_224,
    "id-rsassa-pkcs1-v1_5-with-sha3-256" => EVP_sha3_256,
    "id-rsassa-pkcs1-v1_5-with-sha3-384" => EVP_sha3_384,
    "id-rsassa-pkcs1-v1_5-with-sha3-512" => EVP_sha3_512,
    "md4" => EVP_md4,
    "md5" => EVP_md5,
    "md5-sha1" => EVP_md5_sha1,
    "md5withrsaencryption" as "md5WithRSAEncryption" => EVP_md5,
    "ripemd" => EVP_ripemd160,
    "ripemd-160" => EVP_ripemd160,
    "ripemd160" => EVP_ripemd160,
    "ripemd160withrsa" as "ripemd160WithRSA" => EVP_ripemd160,
    "rmd160" => EVP_ripemd160,
    "sha-1" => EVP_sha1,
    "sha-224" => EVP_sha224,
    "sha-256" => EVP_sha256,
    "sha-384" => EVP_sha384,
    "sha-512" => EVP_sha512,
    "sha-512/224" => EVP_sha512_224,
    "sha-512/256" => EVP_sha512_256,
    "sha1" => EVP_sha1,
    "sha1withrsaencryption" as "sha1WithRSAEncryption" => EVP_sha1,
    "sha2-224" => EVP_sha224,
    "sha2-256" => EVP_sha256,
    "sha2-384" => EVP_sha384,
    "sha2-512" => EVP_sha512,
    "sha2-512/224" => EVP_sha512_224,
    "sha2-512/256" => EVP_sha512_256,
    "sha224" => EVP_sha224,
    "sha224withrsaencryption" as "sha224WithRSAEncryption" => EVP_sha224,
    "sha256" => EVP_sha256,
    "sha256withrsaencryption" as "sha256WithRSAEncryption" => EVP_sha256,
    "sha3-224" => EVP_sha3_224,
    "sha3-256" => EVP_sha3_256,
    "sha3-384" => EVP_sha3_384,
    "sha3-512" => EVP_sha3_512,
    "sha384" => EVP_sha384,
    "sha384withrsaencryption" as "sha384WithRSAEncryption" => EVP_sha384,
    "sha512" => EVP_sha512,
    "sha512-224" => EVP_sha512_224,
    "sha512-224withrsaencryption" as "sha512-224WithRSAEncryption" => EVP_sha512_224,
    "sha512-256" => EVP_sha512_256,
    "sha512-256withrsaencryption" as "sha512-256WithRSAEncryption" => EVP_sha512_256,
    "sha512withrsaencryption" as "sha512WithRSAEncryption" => EVP_sha512,
    "ssl3-md5" => EVP_md5,
    "ssl3-sha1" => EVP_sha1,
}

bun_core::comptime_string_map! {
    static BUN_ONLY_ALIASES: EvpMdGetter = {
        "blake2b256" => EVP_blake2b256,
        "sha-512224" => EVP_sha512_224,
        "sha-512256" => EVP_sha512_256,
        "sha-512_224" => EVP_sha512_224,
        "sha-512_256" => EVP_sha512_256,
        "sha128" => EVP_sha1,
    };
}

pub fn by_name(name: &[u8]) -> Option<&'static EVP_MD> {
    // Most names are in lower case, which saves folding them.
    let getter = (DIGESTS.get(name))
        .or_else(|| DIGESTS.get_ascii_case_insensitive(name))
        .or_else(|| BUN_ONLY_ALIASES.get_ascii_case_insensitive(name));
    if let Some(getter) = getter {
        return Some(getter());
    }
    match name {
        // DSA's names for SHA-1, which Node takes in these two spellings.
        b"dss1" | b"DSS1" => Some(EVP_sha1()),
        _ => crate::with_cstr(name, EVP_get_digestbyname),
    }
}
