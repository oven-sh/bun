//! What it takes to run the code that `bun_cc` makes. See ../README.md.
#![cfg(all(target_os = "linux", target_arch = "x86_64"))]

mod backend;
mod os;
mod program;
mod stack;
mod support;
mod threads;

pub use backend::Backend;
pub use os::append_with_huge_pages;
pub use program::{Image, Program, System, Times};
