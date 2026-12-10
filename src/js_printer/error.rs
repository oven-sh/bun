#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("WriteFailed")]
    WriteFailed,
    #[error("StackOverflow")]
    StackOverflow,
    /// From the bundler's linker, whose print tasks report through this type: the wrapper of a
    /// file is not an async function and its statements would `await`.
    #[error("AwaitInNonAsyncWrapper")]
    AwaitInNonAsyncWrapper,
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
    #[error(transparent)]
    Core(#[from] bun_core::Error),
}

impl Error {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::WriteFailed => "WriteFailed",
            Self::StackOverflow => "StackOverflow",
            Self::AwaitInNonAsyncWrapper => "AwaitInNonAsyncWrapper",
            Self::Alloc(_) => "OutOfMemory",
            Self::Core(e) => e.name(),
        }
    }
}

impl bun_core::output::ErrName for Error {
    fn name(&self) -> &[u8] {
        (*self).name().as_bytes()
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
