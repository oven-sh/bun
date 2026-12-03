//! A C compiler. See README.md.
#![cfg(all(target_os = "linux", target_arch = "x86_64"))]
#![allow(improper_ctypes_definitions, non_snake_case, static_mut_refs)]
#![allow(
    clippy::cast_ptr_alignment,
    clippy::undocumented_unsafe_blocks,
    reason = "TODO: see \"Debt\" in README.md"
)]

mod backend;
mod builtin;
mod decl;
mod expr;
mod image;
mod init;
mod inline;
mod ir;
mod lex;
mod link;
mod os;
mod pp;
mod program;
mod runtime;
mod sroa;
mod stmt;
mod threads;
mod tier;
mod types;
mod unit;
mod util;
mod wide;
mod x64;

pub use backend::Backend;
pub use image::Image;
pub use program::{
    Diagnostic, Export, Host, Mode, Options, Program, Signature, Sink, Statistics, Tuning,
    ValueType,
};

use program::G;
use unit::*;
