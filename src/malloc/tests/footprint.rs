//! What macOS counts as the process's memory.
#![cfg(all(target_os = "macos", not(miri), not(bun_asan)))]
#![expect(clippy::disallowed_types, reason = "bun_core depends on this crate")]

use core::ffi::c_void;
use core::mem::MaybeUninit;
use std::io::Read;
use std::sync::Mutex;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
/// Some builds put this much after a block.
const TRAILER: usize = 8;

/// The tests measure the whole process.
fn alone() -> impl Sized {
    static LOCK: Mutex<()> = Mutex::new(());
    Opt::Scavenger.set(0);
    LOCK.lock()
}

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
    let _guard = alone();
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

#[test]
fn memory_that_the_system_did_not_take_still_counts() {
    let _guard = alone();
    let start = footprint();
    let blocks = allocate(64 * MIB / (16 * KIB), 16 * KIB);
    let every_other = |first: usize| blocks[first..].iter().copied().step_by(2);
    let assert_counted = || {
        let is_modified = |block: &&*mut c_void| {
            let mut state = 0;
            // SAFETY: there is a byte for the one page.
            assert_eq!(unsafe { libc::mincore(**block, 1, &raw mut state) }, 0);
            i32::from(state) & libc::MINCORE_MODIFIED != 0
        };
        let held = blocks.iter().filter(is_modified).count() * 16 * KIB / MIB;
        let counted = footprint().saturating_sub(start);
        assert!(held < counted + 8, "{counted} MiB for {held}");
    };
    // The system takes nothing that is shared with a child.
    let (mut reader, writer) = std::io::pipe().unwrap();
    // SAFETY: the child only makes system calls.
    let child = unsafe { libc::fork() };
    if child == 0 {
        drop(writer);
        _ = reader.read(&mut [0]);
        // SAFETY: no preconditions.
        unsafe { libc::_exit(0) };
    }
    assert!(child > 0);
    give_back(every_other(1));
    assert_counted();
    drop(writer);
    // SAFETY: the status is writable.
    assert_eq!(unsafe { libc::waitpid(child, &mut 0, 0) }, child);
    give_back(every_other(0));
    assert_counted();
}

#[test]
fn records_of_heaps_count_once_they_are_used_again() {
    let _guard = alone();
    let start = footprint();
    let [first, second] = [(); 2].map(|()| {
        let heaps: Vec<_> = (0..8000).map(|_| mi_heap_new().unwrap()).collect();
        let used = footprint().saturating_sub(start);
        for heap in heaps {
            // SAFETY: the heap is not used again.
            unsafe { mi_heap_destroy(heap) };
        }
        mi_collect(true);
        let left = footprint().saturating_sub(start);
        assert!(left < used / 2, "{left} MiB left of {used}");
        used
    });
    assert!(first < second + 8, "{second} MiB after {first}");
}
