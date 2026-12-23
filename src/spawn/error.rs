use bun_core::output::ErrKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Sys(#[from] bun_errno::SystemErrno),

    #[error(transparent)]
    Core(#[from] bun_core::Error),

    #[error(transparent)]
    SpawnSys(#[from] bun_spawn_sys::Error),

    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
}

impl Error {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::Sys(e) => <&'static str>::from(e),
            Self::Core(e) => e.name(),
            Self::SpawnSys(e) => e.name(),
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
            Self::Sys(e) => e.kind(),
            Self::Core(e) => e.kind(),
            Self::SpawnSys(e) => e.kind(),
            Self::Alloc(_) => ErrKind::OutOfMemory,
        }
    }
}

impl From<bun_sys::Error> for Error {
    fn from(e: bun_sys::Error) -> Self {
        Self::Sys(e.into())
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
