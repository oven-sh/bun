#![warn(unused_must_use)]
pub mod tcc;
pub use tcc::{
    CompilationContext, CompiledCode, Config, Error, ErrorMessages, OutputFormat, State,
};
