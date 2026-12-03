//! What it takes to run the code that `bun_cc` makes. See ../README.md.
#![cfg(any(target_os = "linux", target_os = "macos"))]

mod backend;
#[cfg_attr(target_arch = "x86_64", path = "x64.rs")]
#[cfg_attr(target_arch = "aarch64", path = "arm64.rs")]
mod cpu;
mod os;
mod program;
mod stack;
mod support;
mod threads;

pub use backend::Backend;
pub use os::append_with_huge_pages;
pub use program::{Image, Program, Purpose, System};
