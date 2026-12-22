//! Bun's memory allocator. It has mimalloc's C interface. `README.md` has the design and the locking rules.
#![no_std]
#![deny(unsafe_code)]
#![cfg_attr(bun_asan, feature(sanitize))]
#![cfg_attr(
    not(any(target_os = "android", all(target_os = "macos", not(miri)))),
    feature(thread_local)
)]

mod arena;
#[forbid(unsafe_code)]
mod bitmap;
#[forbid(unsafe_code)]
mod bits;
#[allow(unsafe_code)]
mod block;
#[allow(unsafe_code)]
mod capi;
#[allow(unsafe_code)]
mod cell;
#[forbid(unsafe_code)]
mod class;
#[allow(unsafe_code)]
mod cpu;
#[forbid(unsafe_code)]
mod domain;
#[forbid(unsafe_code)]
mod free;
#[allow(unsafe_code)]
mod global;
mod heap;
#[forbid(unsafe_code)]
mod huge;
#[forbid(unsafe_code)]
mod inbox;
#[forbid(unsafe_code)]
mod list;
#[forbid(unsafe_code)]
mod lock;
#[forbid(unsafe_code)]
mod map;
#[allow(unsafe_code)]
mod meta;
#[forbid(unsafe_code)]
mod options;
#[forbid(unsafe_code)]
mod orphans;
#[allow(unsafe_code)]
mod os;
mod page;
#[allow(unsafe_code)]
pub mod patient;
#[forbid(unsafe_code)]
mod profile;
#[forbid(unsafe_code)]
mod report;
#[forbid(unsafe_code)]
mod run;
#[forbid(unsafe_code)]
mod sample;
#[forbid(unsafe_code)]
mod scavenger;
#[forbid(unsafe_code)]
mod shard;
#[forbid(unsafe_code)]
mod slab;
mod spares;
#[forbid(unsafe_code)]
mod stats;
mod sweep;
#[forbid(unsafe_code)]
mod thread;

pub use capi::*;
pub use global::Global;
pub use options::Opt;

/// Random bits from the system, for `N` up to 32. It never waits for them.
pub fn random_words<const N: usize>() -> [u64; N] {
    const { assert!(N <= 32) };
    os::random_words()
}
