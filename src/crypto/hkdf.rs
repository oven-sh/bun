//! The limits of HKDF.

use bun_boringssl_sys::EVP_MD;

/// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/hkdf.js#L77
pub const MAX_INFO_LENGTH: usize = 1024;

/// RFC 5869, 2.3
pub fn max_output_length(md: &EVP_MD) -> usize {
    255 * md.size()
}
