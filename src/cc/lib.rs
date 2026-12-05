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
mod complex;
mod decl;
mod entries;
mod expr;
mod features;
mod flags;
mod float;
mod frame;
mod half;
mod init;
mod inline;
mod intrinsic;
mod ir;
mod lex;
mod library;
mod link;
mod object;
mod pp;
mod program;
pub mod relocatable;
pub mod segments;
mod sroa;
mod stmt;
mod target;
mod tier;
mod types;
mod unit;
mod util;
mod vector;
mod wide;
mod x64;

pub use asm::{Bound, Manner};
pub use entries::Engine;
pub use features::this_machine_has;
pub use float::{float_from_half, half_from_double, half_from_long_double};
pub use ir::{FnIr, Node, Scope, Stmt, Var, hash_of_declarations};
pub use link::{BYTES_OF_PROGRAM, EXECUTABLE, Link};
pub use program::{
    Compiler, Diagnostic, Export, Host, Interface, Library, Machine, Memory, Options, Signature,
    Sink, Source, ValueType,
};
pub use target::{Arch, Installed, System, Target};
pub use tier::{Backend, Code, Function, Interrupted, Reference, Save};

use program::Res;
use unit::*;
