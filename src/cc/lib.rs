//! A C compiler. See README.md.
#![forbid(unsafe_code)]
#![allow(
    improper_ctypes_definitions,
    reason = "the C ABI returns 16 bytes in registers"
)]

mod abi;
mod arm64;
mod asm;
mod builtin;
mod decl;
mod expr;
mod flags;
mod float;
mod frame;
pub mod image;
mod init;
mod inline;
mod ir;
mod lex;
mod library;
mod link;
mod object;
mod pp;
mod program;
mod sroa;
mod stmt;
mod target;
mod tier;
mod types;
mod unit;
mod util;
mod wide;
mod x64;

pub use ir::{FnIr, Node, Scope, Stmt, Var, hash_of_declarations};
pub use link::{BYTES_OF_PROGRAM, EXECUTABLE, Link};
pub use program::{
    Compiler, Diagnostic, Export, Host, Interface, Library, Machine, Memory, Options, Signature,
    Sink, Source, ValueType,
};
pub use target::{Arch, Installed, System, Target};
pub use tier::{Backend, Function, Interrupted};

use program::Res;
use unit::*;
