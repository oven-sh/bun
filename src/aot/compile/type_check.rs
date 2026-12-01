/// How far the type check of the program came. The files are those that count as modules.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeCheck {
    NotReached {
        /// `None`: the build stopped before the load knew them.
        files_loaded: Option<u32>,
    },
    /// No file with syntax errors is asked for its type errors.
    Ran {
        files_stopped_at_syntax_errors: u32,
        /// Their syntax errors stop no build, as in a file that throws where it is loaded.
        files_with_silent_syntax_errors: u32,
    },
}

impl Default for TypeCheck {
    fn default() -> TypeCheck {
        TypeCheck::NotReached { files_loaded: None }
    }
}
