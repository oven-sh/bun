//! A C compiler. See README.md.
#![forbid(unsafe_code)]
#![allow(
    improper_ctypes_definitions,
    reason = "the C ABI returns 16 bytes in registers"
)]

mod a64;
mod abi;
mod arm64;
mod asm;
mod builtin;
mod checks;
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
mod layout;
mod lex;
mod library;
mod link;
mod object;
mod opt;
mod pack;
mod pp;
mod program;
mod quad;
mod reach;
pub mod relocatable;
pub mod segments;
mod sequence;
mod sroa;
mod stmt;
mod tail_calls;
mod target;
mod tier;
mod types;
mod unit;
mod unset;
mod util;
mod vector;
mod wide;
mod x64;

pub use entries::Engine;
#[cfg(target_arch = "x86_64")]
pub use features::this_machine_is;
pub use features::{this_machine_has, this_machine_has_avx2};
pub use float::{float_from_half, half_from_double, half_from_long_double};
pub use link::{
    BYTES_OF_PROGRAM, EXECUTABLE, START_OF_SEALED, STARTS_AS_ZERO, THREAD_LOCAL, UNCHANGING,
    VARIABLES,
};
pub use object::{name_and_number_and_library, name_and_version};
#[cfg(debug_assertions)]
pub use opt::debug::debug_optimizer;
pub use opt::{Name, function_being_optimized};
pub use program::{
    Compiler, Diagnostic, Export, Host, Interface, Machine, Memory, Options, Signature, Sink,
    Source, ValueType,
};
pub use target::{Arch, Installed, System, Target};
pub use tier::{Interrupted, NEVER, Work};

use program::Res;
use unit::*;
