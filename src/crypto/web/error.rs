//! What a promise is rejected with.

use std::borrow::Cow;

use bun_alloc::AllocError;
use bun_boringssl_sys::ERR_peek_error;

use crate::{ErrorQueue, OpensslError};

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
    InvalidJwk(&'static str),
    InvalidKeyData,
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
    pub(super) fn from_error_queue(default_message: &'static str) -> Self {
        Self::Openssl(ErrorQueue::take().with_default_message(default_message))
    }
}

impl Error {
    pub fn operation_failed() -> Self {
        ErrorKind::OperationError
            .with_message("The operation failed for an operation-specific reason")
    }

    #[cold]
    pub(super) fn from_error_queue(default_message: &'static str) -> Self {
        Self {
            cause: Some(Cause::from_error_queue(default_message)),
            ..Self::operation_failed()
        }
    }

    #[cold]
    pub(super) fn job_failed(message: &'static str) -> Self {
        Self {
            cause: Some(Cause::OperationFailed(message)),
            ..Self::operation_failed()
        }
    }

    /// Node's `SignJob` is a `DeriveBitsJob` too. It empties the error queue.
    #[cold]
    pub(super) fn derive_bits_job_failed() -> Self {
        const MESSAGE: &str = "Deriving bits failed";
        match ERR_peek_error() {
            0 => Self::job_failed(MESSAGE),
            _ => Self::from_error_queue(MESSAGE),
        }
    }

    #[cold]
    pub(super) fn invalid_key_data(cause: Cause) -> Self {
        Self {
            cause: Some(cause),
            ..ErrorKind::DataError.with_message(INVALID_KEY_DATA)
        }
    }

    pub(super) fn unrecognized_name() -> Self {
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
