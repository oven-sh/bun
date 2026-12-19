//! What BoringSSL's error queue held.

use core::ffi::c_int;

use bstr::BStr;
use bun_boringssl_sys::{
    ERR_PACK, ERR_func_error_string, ERR_get_error, ERR_lib_error_string, ERR_lib_symbol_name,
    ERR_peek_error, error_string, reason_error_string,
};

/// A snapshot of a thread's error queue, which another thread can report.
#[derive(Debug)]
pub struct CryptoErrorStore {
    /// The one that makes the message. 0 if there is none.
    primary_error: u32,
    /// The oldest is first.
    stack: Vec<u32>,
}

#[derive(Debug, thiserror::Error)]
#[error("{default_message}")]
pub struct OpensslError {
    pub errors: CryptoErrorStore,
    /// The message if there is no error to report.
    pub default_message: &'static str,
}

pub struct ErrorDetails {
    pub library: &'static [u8],
    pub function: &'static [u8],
    pub reason: Vec<u8>,
    /// `ERR_OSSL_…` or `ERR_SSL_…`
    pub code: Vec<u8>,
}

/// What precedes the reason in `error.code`.
pub fn error_code_prefix(packed_error: u32) -> Vec<u8> {
    match ERR_lib_symbol_name(packed_error).map(|it| it.to_cstr().to_bytes()) {
        Some(b"SSL") => b"ERR_SSL_".to_vec(),
        // The rest of Node's `OSSL_ERROR_CODES_MAP`.
        Some(
            library @ (b"SYS" | b"BN" | b"RSA" | b"DH" | b"EVP" | b"BUF" | b"OBJ" | b"PEM" | b"DSA"
            | b"X509" | b"ASN1" | b"CONF" | b"CRYPTO" | b"EC" | b"BIO" | b"PKCS7"
            | b"X509V3" | b"RAND" | b"ENGINE" | b"OCSP" | b"UI" | b"COMP" | b"ECDSA"
            | b"ECDH" | b"CMS" | b"HMAC" | b"USER"),
        ) => [b"ERR_OSSL_", library, b"_"].concat(),
        _ => b"ERR_OSSL_".to_vec(),
    }
}

impl CryptoErrorStore {
    /// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_util.cc#L998
    const MESSAGE_BUFFER_SIZE: usize = 128;
    /// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_util.cc#L584
    const STACK_ENTRY_BUFFER_SIZE: usize = 256;

    fn capture_with_primary(primary_error: u32) -> Self {
        let next = || Some(ERR_get_error()).filter(|&error| error != 0);
        Self {
            primary_error,
            stack: core::iter::from_fn(next).collect(),
        }
    }

    /// The oldest error is the primary one, and leaves the stack.
    pub fn capture() -> Self {
        Self::capture_with_primary(ERR_get_error())
    }

    /// As [`capture`](Self::capture), and it stays in the stack.
    pub fn capture_keeping_primary() -> Self {
        Self::capture_with_primary(ERR_peek_error())
    }

    pub fn capture_without_primary() -> Self {
        Self::capture_with_primary(0)
    }

    /// Does not clear the thread's queue.
    pub(crate) fn from_primary_error(primary_error: u32) -> Self {
        Self {
            primary_error,
            stack: Vec::new(),
        }
    }

    pub fn into_openssl_error(self, default_message: &'static str) -> OpensslError {
        OpensslError {
            errors: self,
            default_message,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.primary_error == 0 && self.stack.is_empty()
    }

    pub(crate) fn primary_error_equals(&self, library: c_int, reason: c_int) -> bool {
        self.primary_error == ERR_PACK(library, reason)
    }

    pub fn message(&self) -> Option<Vec<u8>> {
        (self.primary_error != 0)
            .then(|| error_string(self.primary_error, &mut [0; Self::MESSAGE_BUFFER_SIZE]).to_vec())
    }

    /// What Node's `ThrowCryptoError` says without an error or a default message.
    #[cold]
    pub fn empty_queue_message() -> String {
        BStr::new(error_string(0, &mut [0; Self::MESSAGE_BUFFER_SIZE])).to_string()
    }

    /// The newest is first.
    pub fn stack(&self) -> impl ExactSizeIterator<Item = Vec<u8>> {
        let stack = self.stack.iter().rev();
        stack.map(|&error| error_string(error, &mut [0; Self::STACK_ENTRY_BUFFER_SIZE]).to_vec())
    }

    pub fn details(&self) -> Option<ErrorDetails> {
        let error = match self.primary_error {
            0 => *self.stack.first()?,
            primary_error => primary_error,
        };
        let reason = reason_error_string(error);
        let mut code = error_code_prefix(error);
        code.extend(reason.iter().map(|&byte| match byte {
            b' ' => b'_',
            byte => byte.to_ascii_uppercase(),
        }));
        Some(ErrorDetails {
            library: ERR_lib_error_string(error).to_cstr().to_bytes(),
            function: ERR_func_error_string(error).to_cstr().to_bytes(),
            reason,
            code,
        })
    }
}
