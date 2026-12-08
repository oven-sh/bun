//! Bun's memory allocator. It has mimalloc's C interface. `README.md` has the design and the locking rules.
#![no_std]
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
mod block;
mod capi;
mod cell;
#[forbid(unsafe_code)]
mod class;
mod cpu;
#[forbid(unsafe_code)]
mod free;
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
mod meta;
#[forbid(unsafe_code)]
mod options;
#[forbid(unsafe_code)]
mod orphans;
mod os;
mod page;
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
