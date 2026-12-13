//! BoringSSL's error queue.

use core::ffi::c_int;

use bun_boringssl_sys::{
    ERR_GET_LIB, ERR_LIB_SSL, ERR_PACK, ERR_func_error_string, ERR_get_error, ERR_lib_error_string,
    ERR_peek_error, error_string, reason_error_string,
};

use crate::OpensslError;

/// A snapshot of a thread's error queue, which another thread can report.
#[derive(Debug)]
pub struct ErrorQueue {
    /// 0 if there is none.
    packed_error: u32,
    /// The oldest is first.
    stack: Vec<u32>,
}

pub struct ErrorDetails {
    pub library: &'static [u8],
    pub function: &'static [u8],
    pub reason: Vec<u8>,
    /// `ERR_OSSL_…` or `ERR_SSL_…`
    pub code: Vec<u8>,
}

/// Node's `OSSL_ERROR_CODES_MAP`, by BoringSSL's `ERR_LIB_*`. BoringSSLLayout.cpp checks the numbers.
pub fn library_prefix(library: c_int) -> &'static str {
    match library {
        2 => "SYS_",
        3 => "BN_",
        4 => "RSA_",
        5 => "DH_",
        6 => "EVP_",
        7 => "BUF_",
        8 => "OBJ_",
        9 => "PEM_",
        10 => "DSA_",
        11 => "X509_",
        12 => "ASN1_",
        13 => "CONF_",
        14 => "CRYPTO_",
        15 => "EC_",
        16 => "SSL_",
        17 => "BIO_",
        18 => "PKCS7_",
        20 => "X509V3_",
        21 => "RAND_",
        22 => "ENGINE_",
        23 => "OCSP_",
        24 => "UI_",
        25 => "COMP_",
        26 => "ECDSA_",
        27 => "ECDH_",
        28 => "HMAC_",
        33 => "CMS_",
        34 => "USER_",
        _ => "",
    }
}

impl ErrorQueue {
    /// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_util.cc#L998
    pub const MESSAGE_BUFFER_SIZE: usize = 128;
    /// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_util.cc#L584
    const STACK_ENTRY_BUFFER_SIZE: usize = 256;

    fn capture(packed_error: u32) -> Self {
        let next = || Some(ERR_get_error()).filter(|&error| error != 0);
        Self {
            packed_error,
            stack: core::iter::from_fn(next).collect(),
        }
    }

    /// The oldest error is the one to report.
    pub fn take() -> Self {
        Self::capture(ERR_get_error())
    }

    /// As [`take`](Self::take), and the stack repeats the error.
    pub fn take_with_full_stack() -> Self {
        Self::capture(ERR_peek_error())
    }

    /// All the errors go to the stack.
    pub fn take_stack_only() -> Self {
        Self::capture(0)
    }

    /// Does not clear the thread's queue.
    pub(crate) fn from_packed_error(packed_error: u32) -> Self {
        let stack = Vec::new();
        Self {
            packed_error,
            stack,
        }
    }

    pub fn with_default_message(self, default_message: &'static str) -> OpensslError {
        let queue = self;
        OpensslError {
            queue,
            default_message,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.packed_error == 0 && self.stack.is_empty()
    }

    pub(crate) fn matches(&self, library: c_int, reason: c_int) -> bool {
        self.packed_error == ERR_PACK(library, reason)
    }

    pub fn message(&self) -> Option<Vec<u8>> {
        (self.packed_error != 0)
            .then(|| error_string(self.packed_error, &mut [0; Self::MESSAGE_BUFFER_SIZE]).to_vec())
    }

    /// The newest is first.
    pub fn stack(&self) -> impl ExactSizeIterator<Item = Vec<u8>> {
        let stack = self.stack.iter().rev();
        stack.map(|&error| error_string(error, &mut [0; Self::STACK_ENTRY_BUFFER_SIZE]).to_vec())
    }

    pub fn details(&self) -> Option<ErrorDetails> {
        let error = match self.packed_error {
            0 => *self.stack.first()?,
            packed_error => packed_error,
        };
        let library = ERR_GET_LIB(error);
        let reason = reason_error_string(error);
        let prefix = if library == ERR_LIB_SSL { "" } else { "OSSL_" };
        let lib = library_prefix(library);
        let mut code = [b"ERR_", prefix.as_bytes(), lib.as_bytes()].concat();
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
