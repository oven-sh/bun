use bun_core::output::ErrKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("StackOverflow")]
    StackOverflow,
    #[error("ModuleNotFound")]
    ModuleNotFound,
    /// An `import` or a `require()` ran and found nothing. JavaScript sees Node's message for it.
    #[error("ImportNotFound")]
    ImportNotFound,
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
}

impl Error {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::StackOverflow => "StackOverflow",
            Self::ModuleNotFound => "ModuleNotFound",
            Self::ImportNotFound => "ImportNotFound",
            Self::Alloc(_) => "OutOfMemory",
        }
    }
}

impl bun_core::output::ErrName for Error {
    fn name(&self) -> &[u8] {
        (*self).name().as_bytes()
    }
    fn kind(&self) -> ErrKind {
        match self {
            Self::Alloc(_) => ErrKind::OutOfMemory,
            _ => ErrKind::Other,
        }
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
