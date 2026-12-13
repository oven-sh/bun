//! An error for each operation, because each is reported to JavaScript in its own way.

use bun_alloc::AllocError;

use crate::ErrorQueue;

#[derive(Debug, thiserror::Error)]
#[error("{fallback}")]
pub struct LibraryError {
    pub queue: ErrorQueue,
    /// The message if the queue has no error to report.
    pub fallback: &'static str,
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
pub enum JwkExportError {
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
    Library(#[from] LibraryError),
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

#[derive(Debug, thiserror::Error)]
pub enum ParseCertificatesError {
    #[error("Failed to parse certificate")]
    Library(ErrorQueue),
    #[error(transparent)]
    Alloc(#[from] AllocError),
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum RawExportError {
    #[error("The selected key encoding is incompatible with the key type")]
    Incompatible,
    #[error("{0}")]
    Failed(&'static str),
}

/// The error queue of the thread tells why.
#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum SignatureError {
    #[error("Failed to initialize signing context")]
    InitializeSigning,
    #[error("Failed to initialize verification context")]
    InitializeVerification,
    #[error("Failed to set signature message digest")]
    SetDigest,
    #[error("Failed to set RSA padding")]
    SetPadding,
    #[error("Failed to create signature")]
    Sign,
}

/// Whatever the reason, so that no host is checked against a part of the names.
#[derive(Debug, Clone, Copy, thiserror::Error)]
#[error("Failed to format subject alternative name")]
pub struct Unprintable;

impl From<AllocError> for Unprintable {
    fn from(_: AllocError) -> Self {
        Self
    }
}
