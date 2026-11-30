/// How far the type check of the program came. The files are those that count as modules.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum TypeCheck {
    /// The build stopped before it. `files_loaded`: `None` where the load did not come far enough to know them.
    NotReached { files_loaded: Option<u32> },
    /// A file with syntax errors is asked for no type error. `files_stopped_at_syntax_errors`: those errors stop the
    /// build. `files_with_silent_syntax_errors`: they stop no build, as in a package or in a file that throws where it
    /// is loaded.
    Ran {
        files_stopped_at_syntax_errors: u32,
        files_with_silent_syntax_errors: u32,
    },
}

impl Default for TypeCheck {
    fn default() -> TypeCheck {
        TypeCheck::NotReached { files_loaded: None }
    }
}
