/// How far the type check of the program's own files came.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeCheck {
    /// The build stopped before it. `files_loaded`: the files that count as modules, where the load came far enough to
    /// know them.
    NotReached { files_loaded: Option<u32> },
    /// `files_with_syntax_errors`: `CheckedProgram::files_with_syntax_errors`. They count as modules.
    Ran { files_with_syntax_errors: u32 },
}

impl Default for TypeCheck {
    fn default() -> TypeCheck {
        TypeCheck::NotReached { files_loaded: None }
    }
}
