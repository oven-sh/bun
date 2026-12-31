use std::borrow::Cow;

use bun_boringssl::c::{ERR_clear_error, ERR_get_error, ERR_peek_last_error};

/// The name of a `DOMException`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    Data,
    InvalidAccess,
    NotSupported,
    Operation,
    Syntax,
}

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct Error {
    pub kind: ErrorKind,
    /// If it is empty, `crypto.subtle` and `node:crypto` each have their own for the kind.
    pub message: Cow<'static, str>,
    /// From `ERR_get_error`.
    pub cause: Option<u32>,
}

pub type Result<T> = core::result::Result<T, Error>;

impl ErrorKind {
    #[cold]
    pub fn with(self, message: impl Into<Cow<'static, str>>) -> Error {
        Error {
            kind: self,
            message: message.into(),
            cause: None,
        }
    }

    #[inline]
    pub fn unless(self, condition: bool, message: &'static str) -> Result<()> {
        if condition {
            Ok(())
        } else {
            Err(self.with(message))
        }
    }
}

impl From<ErrorKind> for Error {
    fn from(kind: ErrorKind) -> Self {
        kind.with("")
    }
}

impl Error {
    /// Caused by the first of the thread's queue of errors, if it has one.
    pub(crate) fn with_cause(self) -> Self {
        Self {
            cause: Some(ERR_get_error()).filter(|&it| it != 0),
            ..self
        }
    }
}

pub(crate) fn invalid_key_data() -> Error {
    ErrorKind::Data.with("Invalid keyData")
}

pub(crate) fn invalid_key_type() -> Error {
    ErrorKind::Data.with("Invalid key type")
}

pub(crate) fn check_max_len(bytes: &[u8], name: &str, max: usize) -> Result<()> {
    if bytes.len() > max {
        return Err(ErrorKind::Operation.with(format!("{name} must be at most {max} bytes")));
    }
    Ok(())
}

pub(crate) trait OrFail<T> {
    fn or_fail(self) -> Result<T>;
}

impl<T> OrFail<T> for Option<T> {
    /// An `OperationError`. TLS and `node:crypto` read the thread's queue of errors, so it is emptied.
    #[inline]
    fn or_fail(self) -> Result<T> {
        self.ok_or_else(|| {
            ERR_clear_error();
            ErrorKind::Operation.into()
        })
    }
}

/// `f` finds the thread's queue of errors empty, and so does what comes after it.
pub(crate) fn with_own_error_queue<R>(f: impl FnOnce() -> R) -> R {
    // `ERR_clear_error` wipes every slot, also of an empty queue.
    let clear = || {
        if ERR_peek_last_error() != 0 {
            ERR_clear_error();
        }
    };
    clear();
    let result = f();
    clear();
    result
}

/// `None` is an `OperationError` whose cause is what BoringSSL has reported.
pub(crate) fn or_fail_with_cause<T>(f: impl FnOnce() -> Option<T>) -> Result<T> {
    with_own_error_queue(|| f().ok_or_else(|| Error::from(ErrorKind::Operation).with_cause()))
}
