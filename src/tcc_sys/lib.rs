#![warn(unused_must_use)]
pub mod tcc;
pub use tcc::{CompiledCode, Compiler, Config, Error, Messages, OutputFormat, State};
