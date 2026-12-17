use core::sync::atomic::{AtomicUsize, Ordering};

#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
    /// The node-gyp package takes over.
    #[error("{0} is not supported")]
    Unsupported(String),
    /// The node-gyp package would fail too.
    #[error("{0}")]
    Gyp(String),
    #[error("{0}")]
    Sys(bun_sys::Error),
}

impl From<bun_sys::Error> for Error {
    fn from(err: bun_sys::Error) -> Self {
        Self::Sys(err)
    }
}

pub(crate) type Result<T, E = Error> = core::result::Result<T, E>;

macro_rules! unsupported {
    ($($arg:tt)*) => { $crate::error::Error::Unsupported(format!($($arg)*)) };
}
macro_rules! gyp_error {
    ($($arg:tt)*) => { $crate::error::Error::Gyp(format!($($arg)*)) };
}
pub(crate) use {gyp_error, unsupported};

/// Variables or includes that each name the next one twice grow exponentially, and the memory is that of
/// `bun install`.
pub(crate) struct Budget(AtomicUsize);

impl Budget {
    pub(crate) fn new() -> Self {
        Self(AtomicUsize::new(1 << 27))
    }

    /// For a value with that many bytes.
    pub(crate) fn spend(&self, bytes: usize) -> Result<()> {
        let left = |left: usize| left.checked_sub(bytes + size_of::<crate::value::Value>());
        match self
            .0
            .try_update(Ordering::Relaxed, Ordering::Relaxed, left)
        {
            Ok(_) => Ok(()),
            Err(_) => Err(unsupported!("a build that expands to this size")),
        }
    }
}

pub(crate) fn check_stack() -> Result<()> {
    if bun_core::StackCheck::init().is_safe_to_recurse() {
        return Ok(());
    }
    Err(unsupported!("nesting or recursion this deep"))
}
