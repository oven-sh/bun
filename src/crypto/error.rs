//! One error type per operation, since each is reported to JavaScript differently.

use bun_alloc::AllocError;

use crate::ErrorQueue;

#[derive(Debug, thiserror::Error)]
#[error("{default_message}")]
pub struct OpensslError {
    pub queue: ErrorQueue,
    /// The message if the queue has no error to report.
    pub default_message: &'static str,
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum DhPublicKeyError {
    #[error("Supplied key is too small")]
    TooSmall,
    #[error("Supplied key is too large")]
    TooLarge,
    #[error("Supplied key is invalid")]
    Invalid,
    #[error("Unspecified validation error")]
    CheckFailed,
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum ExportJwkError {
    #[error("Unsupported JWK Key Type.")]
    UnsupportedKeyType,
    #[error("Unsupported JWK EC curve: {}.", .0.escape_ascii())]
    UnsupportedCurve(&'static [u8]),
    #[error("Failed to export JWK")]
    Failed,
}

#[derive(Debug, thiserror::Error)]
pub enum ParseKeyError {
    #[error("Passphrase required for encrypted key")]
    NeedsPassphrase,
    #[error(transparent)]
    Openssl(#[from] OpensslError),
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

#[derive(Debug, thiserror::Error)]
pub enum ParseCertificatesError {
    #[error("Failed to parse certificate")]
    Openssl(ErrorQueue),
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum ExportRawError {
    #[error("The selected key encoding is incompatible with the key type")]
    Incompatible,
    #[error("{0}")]
    Failed(&'static str),
}

/// The thread's error queue has the reason.
#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum SignatureError {
    #[error("Failed to initialize signing context")]
    SignInit,
    #[error("Failed to initialize verification context")]
    VerifyInit,
    #[error("Failed to set signature message digest")]
    SetDigest,
    #[error("Failed to set RSA padding")]
    SetPadding,
    #[error("Failed to create signature")]
    Sign,
}

/// One error for every failure, so that a host is never matched against a partial list.
#[derive(Debug, Clone, Copy, thiserror::Error)]
#[error("Failed to format subject alternative name")]
pub struct SubjectAltNameError;

impl From<AllocError> for SubjectAltNameError {
    fn from(_: AllocError) -> Self {
        Self
    }
}
