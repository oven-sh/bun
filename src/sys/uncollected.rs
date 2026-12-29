//! The descriptors of a static program that no collection closes: the plain numbers of `node:fs`, and the files of responses.
//! `runtime/system/descriptors.js` takes any other file for one that may have been dropped, and pauses the program to find out.

use core::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::OnceLock;

use crate::Fd;

/// Higher numbers are never noted.
const MOST: usize = 1 << 16;
static BITS: OnceLock<Box<[AtomicU64]>> = OnceLock::new();

#[inline]
fn place(fd: i32) -> Option<(&'static AtomicU64, u64)> {
    Some((BITS.get()?.get(fd as usize / 64)?, 1 << (fd % 64)))
}

/// It lasts until the descriptor is closed.
pub fn note(fd: Fd) {
    // `DescriptorUse` in StaticLoop.cpp starts there.
    if fd.native() >= 16 {
        BITS.get_or_init(|| (0..MOST / 64).map(|_| AtomicU64::new(0)).collect());
    }
    if let Some((word, bit)) = place(fd.native()) {
        word.fetch_or(bit, Relaxed);
    }
}

/// Before it is closed, or gets an owner that can be collected.
#[inline]
pub fn forget(fd: i32) {
    if let Some((word, bit)) = place(fd) {
        word.fetch_and(!bit, Relaxed);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__forgetUncollected(fd: i32) {
    forget(fd);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__isUncollected(fd: i32) -> bool {
    place(fd).is_some_and(|(word, bit)| word.load(Relaxed) & bit != 0)
}
