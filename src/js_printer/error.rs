use bun_core::output::ErrKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("WriteFailed")]
    WriteFailed,
    #[error("StackOverflow")]
    StackOverflow,
    #[error("AssignmentToMacroResult")]
    AssignmentToMacroResult(bun_ast::Loc),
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
            Self::AssignmentToMacroResult(_) => "AssignmentToMacroResult",
            Self::Alloc(_) => "OutOfMemory",
            Self::Core(e) => e.name(),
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
            Self::Core(e) => e.kind(),
            _ => ErrKind::Other,
        }
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
