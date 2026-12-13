//! Symmetric ciphers by name.

use bun_boringssl_sys::{
    EVP_CIPH_CBC_MODE, EVP_CIPH_CFB_MODE, EVP_CIPH_CTR_MODE, EVP_CIPH_ECB_MODE, EVP_CIPH_GCM_MODE,
    EVP_CIPH_OFB_MODE, EVP_CIPH_STREAM_CIPHER, EVP_CIPHER, EVP_aes_128_cbc, EVP_aes_192_cbc,
    EVP_aes_256_cbc, EVP_des_ede3_cbc, EVP_get_cipherbyname,
};

pub fn by_name(name: &[u8]) -> Option<&'static EVP_CIPHER> {
    let is = |alias: &[u8]| name.eq_ignore_ascii_case(alias);
    // OpenSSL's aliases, which BoringSSL does not know.
    match name.len() {
        4 if is(b"des3") => Some(EVP_des_ede3_cbc()),
        6 if is(b"aes128") => Some(EVP_aes_128_cbc()),
        6 if is(b"aes192") => Some(EVP_aes_192_cbc()),
        6 if is(b"aes256") => Some(EVP_aes_256_cbc()),
        _ => crate::with_c_name(name, EVP_get_cipherbyname),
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
