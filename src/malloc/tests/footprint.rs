//! One test, since it measures the whole process.
#![cfg(all(target_os = "macos", not(miri), not(bun_asan)))]

use core::ffi::c_void;
use core::mem::MaybeUninit;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
/// Some builds put this much after a block.
const TRAILER: usize = 8;

/// In MiB. What Activity Monitor and `process.memoryUsage.rss()` show.
fn footprint() -> usize {
    let mut info = MaybeUninit::<libc::rusage_info_v0>::zeroed();
    // SAFETY: `info` is writable and of that flavor, and all zeros is such a value.
    unsafe {
        let out = info.as_mut_ptr().cast();
        assert_eq!(
            libc::proc_pid_rusage(libc::getpid(), libc::RUSAGE_INFO_V0, out),
            0
        );
        info.assume_init().ri_phys_footprint as usize / MIB
    }
}

fn allocate(count: usize, size: usize) -> Vec<*mut c_void> {
    let block = |_| {
        let p = mi_malloc(size - TRAILER);
        assert!(!p.is_null());
        // SAFETY: the block has that many bytes.
        unsafe { p.write_bytes(1, size - TRAILER) };
        p
    };
    (0..count).map(block).collect()
}

fn give_back(blocks: impl IntoIterator<Item = *mut c_void>) {
    // SAFETY: the blocks are live, and not used again.
    blocks.into_iter().for_each(|it| unsafe { mi_free(it) });
    mi_on_thread_idle();
    mi_collect(true);
}

#[test]
fn memory_that_was_given_back_counts_once_it_is_used_again() {
    let start = footprint();
    // Freeing every other block leaves holes in slabs, holes in pages of runs, and free slices.
    for size in [16 * KIB, 32 * KIB, MIB] {
        let assert_footprint = |expected: usize| {
            let actual = footprint().saturating_sub(start);
            assert!(
                actual.abs_diff(expected) < 8,
                "{actual} MiB for {expected} in blocks of {size} bytes"
            );
        };
        let blocks = allocate(64 * MIB / size, size);
        let every_other = |first: usize| blocks[first..].iter().copied().step_by(2);
        assert_footprint(64);
        give_back(every_other(1));
        assert_footprint(32);
        let again = allocate(blocks.len() / 2, size);
        assert_footprint(64);
        give_back(every_other(0).chain(again));
        assert_footprint(0);
    }
}
