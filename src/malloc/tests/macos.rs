//! What the allocator does with VM objects. Each test has a process of its own.
#![cfg(all(target_os = "macos", not(miri)))]
#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "bun_core depends on this crate"
)]

mod process;

use core::ffi::{c_int, c_void};

use bun_malloc::*;
use process::in_own_process;

const MIB: usize = 1 << 20;
const GROUP: usize = 4 * MIB;

/// The size of the map entry that has the address, and the number of its VM object.
fn region(p: *mut c_void) -> (usize, u32) {
    unsafe extern "C" {
        safe fn task_self_trap() -> u32;
        safe fn mach_vm_region(
            task: u32,
            address: &mut usize,
            size: &mut usize,
            flavor: c_int,
            info: &mut [u32; 5],
            info_count: &mut u32,
            object: &mut u32,
        ) -> c_int;
    }
    const VM_REGION_TOP_INFO: c_int = 12;
    let (task, mut size, mut info) = (task_self_trap(), 0, [0; 5]);
    let error = mach_vm_region(
        task,
        &mut p.addr(),
        &mut size,
        VM_REGION_TOP_INFO,
        &mut info,
        &mut 5,
        &mut 0,
    );
    assert_eq!(error, 0);
    (size, info[0])
}

fn footprint() -> usize {
    // SAFETY: all zeros is such a record, and it has the size for this flavor.
    unsafe {
        let mut usage: libc::rusage_info_v0 = core::mem::zeroed();
        let out = (&raw mut usage).cast();
        assert_eq!(
            libc::proc_pid_rusage(libc::getpid(), libc::RUSAGE_INFO_V0, out),
            0
        );
        usage.ri_phys_footprint as usize
    }
}

fn words<'a>(p: *mut c_void, size: usize) -> &'a mut [usize] {
    // SAFETY: each caller has a live block of that size.
    unsafe { core::slice::from_raw_parts_mut(p.cast(), size / 8) }
}

fn numbered(size: usize) -> *mut c_void {
    let p = mi_malloc(size);
    (words(p, size).iter_mut().zip(1..)).for_each(|(word, number)| *word = number);
    p
}

fn is_numbered(p: *mut c_void, size: usize) -> bool {
    words(p, size).iter().copied().eq(1..=size / 8)
}

fn is_zero(p: *mut c_void, size: usize) -> bool {
    words(p, size).iter().all(|&it| it == 0)
}

fn free(p: *mut c_void) {
    // SAFETY: each caller has a live block, and does not use it again.
    unsafe { mi_free(p) }
}

/// Doubles a block that cannot grow where it is.
fn relocate(p: *mut c_void, size: usize) -> *mut c_void {
    assert!(!mi_malloc(GROUP).is_null());
    // SAFETY: each caller has a live block, and does not use it again.
    let new = unsafe { mi_realloc(p, 2 * size) };
    assert_ne!(new, p);
    new
}

fn holds_in_a_forked_child(body: impl FnOnce() -> bool) -> bool {
    let mut status = -1;
    // SAFETY: the pointer outlives the call, and the child exits without unwinding.
    unsafe {
        match libc::fork() {
            0 => libc::_exit((!body()).into()),
            child => libc::waitpid(child, &raw mut status, 0),
        }
    };
    status == 0
}

#[test]
fn each_group_has_its_own_object_before_and_after_a_purge() {
    in_own_process(|| {
        for _ in 0..2 {
            let p = numbered(40 * GROUP);
            let regions = (0..40).map(|it| region(p.wrapping_byte_add(it * GROUP)));
            let regions: std::collections::BTreeSet<_> = regions.collect();
            assert_eq!(
                regions.iter().map(|it| it.0).collect::<Vec<_>>(),
                [GROUP; 40]
            );
            free(p);
            mi_collect(true);
        }
    });
}

#[test]
fn reallocating_moves_pages_instead_of_copying_them() {
    in_own_process(|| {
        let size = 64 * MIB + 1000;
        let p = numbered(size);
        let before = footprint();
        let p = relocate(p, size);
        assert!(is_numbered(p, size));
        assert!(footprint().abs_diff(before) < size / 4);
        assert!(is_zero(mi_zalloc(size / 2), size / 2));
        numbered(size / 2);
        assert!(is_numbered(p, size));
        assert!(is_numbered(relocate(p, 2 * size), size));
    });
}

#[test]
fn moved_pages_are_not_shared_with_a_forked_child() {
    in_own_process(|| {
        let size = 32 * MIB;
        let mut p = numbered(size);
        for round in 0..3 {
            assert!(holds_in_a_forked_child(|| {
                let is_inherited = is_numbered(p, size);
                words(p, size).fill(0);
                is_inherited && is_numbered(relocate(numbered(8 * size), 8 * size), size)
            }));
            p = relocate(p, size << round);
            assert!(is_numbered(p, size));
            // The next block that is in the way would go where this one was.
            assert!(!mi_malloc(size << round).is_null());
        }
    });
}

#[test]
fn parts_of_moved_groups_can_be_purged() {
    in_own_process(|| {
        Opt::Scavenger.set(0);
        Opt::PurgeDelay.set(1 << 30);
        let size = 64 * MIB;
        let p = relocate(numbered(size), size);
        numbered(size);
        free(p);
        let blocks: Vec<_> = (0..64).map(|_| numbered(MIB)).collect();
        let before = footprint();
        blocks.iter().copied().step_by(2).for_each(free);
        mi_collect(true);
        assert!(footprint() + 24 * MIB < before);
    });
}

/// As JavaScriptCore does for a resizable `ArrayBuffer`.
#[test]
fn memory_is_purged_near_a_block_that_was_mapped_over() {
    in_own_process(|| {
        let size = 32 * MIB;
        let (first, middle, last) = (
            numbered(size),
            mi_malloc_aligned(MIB, 1 << 16),
            numbered(size),
        );
        let protection = libc::PROT_READ | libc::PROT_WRITE;
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED;
        // SAFETY: the range is a block of this test.
        let mapped = unsafe { libc::mmap(middle, MIB, protection, flags, -1, 0) };
        assert_eq!(mapped, middle);
        let before = footprint();
        [first, last].into_iter().for_each(free);
        mi_collect(true);
        assert!(
            footprint() + 48 * MIB < before,
            "{} of {before}",
            footprint()
        );
    });
}

#[test]
fn a_zeroed_block_holds_zeros_after_any_purge_and_fork() {
    in_own_process(|| {
        for size in [40_000, 200_000, MIB, 3 * GROUP] {
            for steps in 0..8 {
                let blocks: Vec<_> = (0..8).map(|_| numbered(size)).collect();
                assert!(steps & 1 == 0 || holds_in_a_forked_child(|| true));
                blocks.iter().copied().step_by(2).for_each(free);
                if steps & 2 != 0 {
                    Opt::PurgeHolesMinInterval.set(0);
                    Opt::PurgeHolesLargeFloor.set(0);
                    mi_on_thread_idle();
                    mi_collect(true);
                }
                assert!(steps & 4 == 0 || holds_in_a_forked_child(|| true));
                for pair in blocks.chunks(2) {
                    assert!(is_zero(mi_zalloc(size), size), "{size} {steps}");
                    assert!(is_numbered(pair[1], size), "{size} {steps}");
                }
                blocks.chunks(2).for_each(|pair| free(pair[1]));
            }
        }
    });
}

#[test]
#[cfg(target_arch = "aarch64")]
fn purged_groups_count_towards_the_footprint_when_they_are_used_again() {
    in_own_process(|| {
        let size = 64 * MIB;
        free(numbered(size));
        mi_collect(true);
        let before = footprint();
        assert!(before < size / 4);
        numbered(size);
        assert!(footprint() > before + size * 3 / 4);
    });
}
