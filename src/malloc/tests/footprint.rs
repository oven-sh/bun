//! What macOS counts as the process's memory.
#![cfg(all(target_os = "macos", not(miri), not(bun_asan)))]

use core::mem::MaybeUninit;

use bun_malloc::*;

const MIB: usize = 1 << 20;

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

#[test]
fn records_of_heaps_count_once_they_are_used_again() {
    Opt::Scavenger.set(0);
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
