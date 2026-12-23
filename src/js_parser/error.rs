use bun_core::output::ErrKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("SyntaxError")]
    SyntaxError,
    #[error("StackOverflow")]
    StackOverflow,
    #[error("Backtrack")]
    Backtrack,
    #[error("MacroFailed")]
    MacroFailed,
    #[error(transparent)]
    Lexer(#[from] crate::lexer::Error),
    #[error(transparent)]
    Alloc(#[from] bun_alloc::AllocError),
    #[error(transparent)]
    Core(#[from] bun_core::Error),
}

impl Error {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    pub fn name(&self) -> &'static str {
        match self {
            Self::SyntaxError => "SyntaxError",
            Self::StackOverflow => "StackOverflow",
            Self::Backtrack => "Backtrack",
            Self::MacroFailed => "MacroFailed",
            Self::Lexer(e) => <&'static str>::from(e),
            Self::Alloc(_) => "OutOfMemory",
            Self::Core(e) => e.name(),
        }
    }
}

/// Already logged, like every other `SyntaxError`.
impl From<bun_ast::SourceTooLarge> for Error {
    fn from(_: bun_ast::SourceTooLarge) -> Self {
        Error::SyntaxError
    }
}

impl bun_core::output::ErrName for Error {
    fn name(&self) -> &[u8] {
        (*self).name().as_bytes()
    }
    fn kind(&self) -> ErrKind {
        match self {
            Self::SyntaxError | Self::Lexer(crate::lexer::Error::SyntaxError) => {
                ErrKind::SyntaxError
            }
            Self::Alloc(_) | Self::Lexer(crate::lexer::Error::OutOfMemory) => ErrKind::OutOfMemory,
            Self::Core(e) => e.kind(),
            _ => ErrKind::Other,
        }
    }
}

pub type Result<T, E = Error> = core::result::Result<T, E>;
