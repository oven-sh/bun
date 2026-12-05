//! What it takes to run the code that `bun_cc` makes. See ../README.md.
#![cfg(any(target_os = "linux", target_os = "macos", windows))]

mod backend;
#[cfg(windows)]
#[path = "ucrt.rs"]
pub mod c_library;
#[cfg_attr(target_arch = "x86_64", path = "x64.rs")]
#[cfg_attr(target_arch = "aarch64", path = "arm64.rs")]
mod cpu;
#[cfg_attr(unix, path = "posix.rs")]
#[cfg_attr(windows, path = "windows.rs")]
mod os;
mod program;
#[cfg(unix)]
mod pthreads;
mod segments;
mod stack;
mod support;
mod thread_local;

pub use backend::Backend;
pub use os::append_with_huge_pages;
pub use program::{Bound, Program, Purpose, System};
pub use segments::Segments;
