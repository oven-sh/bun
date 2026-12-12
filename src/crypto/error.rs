//! What BoringSSL has to say about a failure.

use core::ffi::c_int;

use bun_boringssl_sys::*;

/// The error queue of a thread, to be reported on any.
#[derive(Default)]
pub struct Errors {
    /// 0 if there is none.
    reported: u32,
    /// The oldest is first.
    others: Vec<u32>,
}

pub struct Origin {
    pub library: &'static [u8],
    pub function: &'static [u8],
    pub reason: Vec<u8>,
    /// `ERR_OSSL_…`
    pub code: Vec<u8>,
}

/// By `ERR_LIB_*`.
const LIBRARIES: [&str; 35] = [
    "", "", "SYS_", "BN_", "RSA_", "DH_", "EVP_", "BUF_", "OBJ_", "PEM_", "DSA_", "X509_", "ASN1_",
    "CONF_", "CRYPTO_", "EC_", "SSL_", "BIO_", "PKCS7_", "", "X509V3_", "RAND_", "ENGINE_",
    "OCSP_", "UI_", "COMP_", "ECDSA_", "ECDH_", "HMAC_", "", "", "", "", "CMS_", "USER_",
];

impl Errors {
    /// Empties the queue. The oldest error is the one to report.
    pub fn take() -> Self {
        Self::take_with(ERR_get_error())
    }

    /// Empties the queue.
    pub fn take_with(reported: u32) -> Self {
        let next = || Some(ERR_get_error()).filter(|&error| error != 0);
        Self {
            reported,
            others: core::iter::from_fn(next).collect(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.reported == 0 && self.others.is_empty()
    }

    pub(crate) fn is(&self, library: c_int, reason: c_int) -> bool {
        self.reported == ERR_PACK(library, reason)
    }

    pub fn message(&self) -> Option<Vec<u8>> {
        (self.reported != 0).then(|| error_string(self.reported, &mut [0; 128]).to_vec())
    }

    /// The newest is first.
    pub fn stack(&self) -> impl ExactSizeIterator<Item = Vec<u8>> {
        let others = self.others.iter().rev();
        others.map(|&error| error_string(error, &mut [0; 256]).to_vec())
    }

    pub fn origin(&self) -> Option<Origin> {
        let error = match self.reported {
            0 => *self.others.first()?,
            reported => reported,
        };
        let (library, reason) = (ERR_GET_LIB(error), reason_error_string(error));
        let prefix = if library == ERR_LIB_SSL { "" } else { "OSSL_" };
        let name = LIBRARIES.get(library as usize).copied().unwrap_or_default();
        let mut code = [b"ERR_", prefix.as_bytes(), name.as_bytes()].concat();
        code.extend(reason.iter().map(|&byte| match byte {
            b' ' => b'_',
            byte => byte.to_ascii_uppercase(),
        }));
        Some(Origin {
            library: ERR_lib_error_string(error).to_cstr().to_bytes(),
            function: ERR_func_error_string(error).to_cstr().to_bytes(),
            reason,
            code,
        })
    }
}
