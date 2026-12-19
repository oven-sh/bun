//! What a promise is rejected with.

use std::borrow::Cow;

use bun_alloc::AllocError;
use bun_boringssl_sys::ERR_peek_error;

use crate::{CryptoErrorStore, OpensslError};

#[derive(Debug, Clone, Copy)]
pub enum ErrorKind {
    NotSupportedError,
    SyntaxError,
    InvalidAccessError,
    DataError,
    OperationError,
    /// `ERR_INVALID_ARG_VALUE`, which is not a `DOMException`.
    InvalidArgValue,
}

#[derive(Debug)]
pub enum Cause {
    Openssl(OpensslError),
    /// `ERR_CRYPTO_OPERATION_FAILED`
    OperationFailed(&'static str),
    /// `ERR_CRYPTO_INVALID_JWK`
    InvalidJwk(&'static str),
    /// `ERR_INVALID_ARG_VALUE`
    InvalidRawKey,
}

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct Error {
    pub kind: ErrorKind,
    pub message: Cow<'static, str>,
    pub cause: Option<Cause>,
}

pub type Result<T, E = Error> = core::result::Result<T, E>;

pub(super) const INVALID_KEY_DATA: &str = "Invalid keyData";
pub(super) const PRIVATE_KEY_REQUIRED: &str = "Key must be a private key";
pub(super) const PUBLIC_KEY_REQUIRED: &str = "Key must be a public key";
pub(super) const NAMED_CURVE_MISMATCH: &str = "Named curve mismatch";
// Node has both.
pub(super) const ALGORITHM_MISMATCH_CAPITALIZED: &str = "Key algorithm mismatch";
pub(super) const ALGORITHM_MISMATCH_LOWERCASE: &str = "key algorithm mismatch";

impl ErrorKind {
    #[cold]
    pub(super) fn with_message(self, message: impl Into<Cow<'static, str>>) -> Error {
        Error {
            kind: self,
            message: message.into(),
            cause: None,
        }
    }
}

impl Cause {
    #[cold]
    pub(super) fn capture_openssl_error(default_message: &'static str) -> Self {
        Self::Openssl(CryptoErrorStore::capture().into_openssl_error(default_message))
    }
}

impl Error {
    pub fn operation_failed() -> Self {
        ErrorKind::OperationError
            .with_message("The operation failed for an operation-specific reason")
    }

    #[cold]
    pub(super) fn operation_failed_with(cause: Cause) -> Self {
        Self {
            cause: Some(cause),
            ..Self::operation_failed()
        }
    }

    /// Node's `SignJob` is a `DeriveBitsJob` too.
    #[cold]
    pub(super) fn deriving_bits_failed() -> Self {
        const MESSAGE: &str = "Deriving bits failed";
        Self::operation_failed_with(match ERR_peek_error() {
            0 => Cause::OperationFailed(MESSAGE),
            _ => Cause::capture_openssl_error(MESSAGE),
        })
    }

    #[cold]
    pub(super) fn invalid_key_data(cause: Cause) -> Self {
        Self {
            cause: Some(cause),
            ..ErrorKind::DataError.with_message(INVALID_KEY_DATA)
        }
    }

    pub(super) fn unrecognized_algorithm_name() -> Self {
        ErrorKind::NotSupportedError.with_message("Unrecognized algorithm name")
    }
}

impl From<AllocError> for Error {
    fn from(_: AllocError) -> Self {
        Self::operation_failed()
    }
}

pub(super) fn ensure(condition: bool, kind: ErrorKind, message: &'static str) -> Result<()> {
    if condition {
        return Ok(());
    }
    Err(kind.with_message(message))
}
