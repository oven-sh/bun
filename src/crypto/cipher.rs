//! Symmetric ciphers by name.

use bun_boringssl_sys::{
    EVP_CIPH_CBC_MODE, EVP_CIPH_CFB_MODE, EVP_CIPH_CTR_MODE, EVP_CIPH_ECB_MODE, EVP_CIPH_GCM_MODE,
    EVP_CIPH_OFB_MODE, EVP_CIPH_STREAM_CIPHER, EVP_CIPHER, EVP_aes_128_cbc, EVP_aes_192_cbc,
    EVP_aes_256_cbc, EVP_des_ede3_cbc, EVP_get_cipherbyname,
};

pub(crate) type EvpCipherGetter = extern "C" fn() -> &'static EVP_CIPHER;

/// BoringSSL does not know them.
const OPENSSL_ALIASES: [(&[u8], EvpCipherGetter); 4] = [
    (b"des3", EVP_des_ede3_cbc),
    (b"aes128", EVP_aes_128_cbc),
    (b"aes192", EVP_aes_192_cbc),
    (b"aes256", EVP_aes_256_cbc),
];

pub fn by_name(name: &[u8]) -> Option<&'static EVP_CIPHER> {
    match (OPENSSL_ALIASES.iter()).find(|(alias, _)| alias.eq_ignore_ascii_case(name)) {
        Some((_, getter)) => Some(getter()),
        None => crate::with_cstr(name, EVP_get_cipherbyname),
    }
}

/// BoringSSL wants an IV for `bf-ecb`, and ignores it.
pub fn expected_iv_length(cipher: &EVP_CIPHER) -> usize {
    match cipher.mode() {
        EVP_CIPH_ECB_MODE => 0,
        _ => cipher.iv_length(),
    }
}

pub fn mode_label(cipher: &EVP_CIPHER) -> &'static str {
    match cipher.mode() {
        EVP_CIPH_STREAM_CIPHER => "stream",
        EVP_CIPH_ECB_MODE => "ecb",
        EVP_CIPH_CBC_MODE => "cbc",
        EVP_CIPH_CFB_MODE => "cfb",
        EVP_CIPH_OFB_MODE => "ofb",
        EVP_CIPH_CTR_MODE => "ctr",
        EVP_CIPH_GCM_MODE => "gcm",
        _ => "{unknown}",
    }
}
