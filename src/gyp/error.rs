use core::cell::Cell;

use bstr::BStr;

use crate::python::{is_word, span};

#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
    /// The node-gyp package takes over.
    #[error("{0} is not supported")]
    Unsupported(String),
    /// Node.js can trust other certificates, and knows other proxies.
    #[error("{0}")]
    Client(String),
    /// The node-gyp package would fail too, or it is too late for it.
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

#[cold]
pub(crate) fn error_of(kind: fn(String) -> Error, message: core::fmt::Arguments<'_>) -> Error {
    kind(message.to_string())
}

macro_rules! unsupported {
    ($($arg:tt)*) => { $crate::error::error_of($crate::error::Error::Unsupported, format_args!($($arg)*)) };
}
macro_rules! gyp_error {
    ($($arg:tt)*) => { $crate::error::error_of($crate::error::Error::Gyp, format_args!($($arg)*)) };
}
pub(crate) use {gyp_error, unsupported};

/// Without a value, which can be a credential: the URL in `--disturl <url>` is an argument for gyp or make.
pub(crate) fn unsupported_argument(arg: &[u8]) -> Error {
    let (name, rest) = arg.split_at(span(arg, |it| is_word(*it) || *it == b'-'));
    if name.starts_with(b"-") || rest.starts_with(b"=") {
        return unsupported!("the argument {}", BStr::new(name));
    }
    unsupported!("an argument that is not an option")
}

/// Variables or includes that each name the next one twice grow exponentially, and the memory is that of
/// `bun install`.
const BUDGET: usize = 128 << 20;

thread_local! {
    /// A job has a thread of its own, which its values do not leave.
    static SPENT: Cell<usize> = const { Cell::new(0) };
}

/// For bytes that are allocated, copied or compared. The next [`check_limits`] finds out if they were too many.
pub(crate) fn spend(bytes: usize) {
    SPENT.set(SPENT.get().saturating_add(bytes));
}

pub(crate) fn check_limits() -> Result<()> {
    if SPENT.get() > BUDGET {
        return Err(unsupported!("a build that expands to this size"));
    }
    if bun_core::StackCheck::init().is_safe_to_recurse() {
        return Ok(());
    }
    Err(unsupported!("nesting or recursion this deep"))
}
