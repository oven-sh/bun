use bun_core::output::ErrKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("UnsupportedTarget")]
    UnsupportedTarget,
    #[error("BufferTooSmall")]
    BufferTooSmall,
    #[error(transparent)]
    Sys(#[from] bun_errno::SystemErrno),
}

impl Error {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::UnsupportedTarget => "UnsupportedTarget",
            Self::BufferTooSmall => "BufferTooSmall",
            Self::Sys(e) => <&'static str>::from(e),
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
            _ => ErrKind::Other,
        }
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
