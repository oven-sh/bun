//! What BoringSSL has to say about a failure.

use core::ffi::c_int;

use bun_boringssl_sys::{
    ERR_GET_LIB, ERR_LIB_SSL, ERR_PACK, ERR_clear_error, ERR_func_error_string, ERR_get_error,
    ERR_lib_error_string, ERR_peek_error, error_string, reason_error_string,
};

use crate::LibraryError;

/// The error queue of a thread, to be reported on any.
#[derive(Debug)]
pub struct ErrorQueue {
    /// 0 if there is none.
    reported: u32,
    /// The oldest is first.
    others: Vec<u32>,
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
    pub const MESSAGE_ROOM: usize = 128;
    /// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/src/crypto/crypto_util.cc#L584
    const STACK_ENTRY_ROOM: usize = 256;

    fn take_with(reported: u32) -> Self {
        let next = || Some(ERR_get_error()).filter(|&error| error != 0);
        Self {
            reported,
            others: core::iter::from_fn(next).collect(),
        }
    }

    /// The oldest error is the one to report.
    pub fn take() -> Self {
        Self::take_with(ERR_get_error())
    }

    /// As [`take`](Self::take), and the stack repeats the error.
    pub fn take_peeked() -> Self {
        Self::take_with(ERR_peek_error())
    }

    /// All the errors go to the stack.
    pub fn take_unreported() -> Self {
        Self::take_with(0)
    }

    /// Drops what is in the queue.
    pub(crate) fn take_only(reported: u32) -> Self {
        ERR_clear_error();
        let others = Vec::new();
        Self { reported, others }
    }

    pub fn with_fallback(self, fallback: &'static str) -> LibraryError {
        let queue = self;
        LibraryError { queue, fallback }
    }

    pub fn is_empty(&self) -> bool {
        self.reported == 0 && self.others.is_empty()
    }

    pub(crate) fn reports(&self, library: c_int, reason: c_int) -> bool {
        self.reported == ERR_PACK(library, reason)
    }

    pub fn message(&self) -> Option<Vec<u8>> {
        (self.reported != 0)
            .then(|| error_string(self.reported, &mut [0; Self::MESSAGE_ROOM]).to_vec())
    }

    /// The newest is first.
    pub fn stack(&self) -> impl ExactSizeIterator<Item = Vec<u8>> {
        let others = self.others.iter().rev();
        others.map(|&error| error_string(error, &mut [0; Self::STACK_ENTRY_ROOM]).to_vec())
    }

    pub fn details(&self) -> Option<ErrorDetails> {
        let error = match self.reported {
            0 => *self.others.first()?,
            reported => reported,
        };
        let library = ERR_GET_LIB(error);
        let reason = reason_error_string(error);
        let prefix = if library == ERR_LIB_SSL { "" } else { "OSSL_" };
        let name = library_prefix(library);
        let mut code = [b"ERR_", prefix.as_bytes(), name.as_bytes()].concat();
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
