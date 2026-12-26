//! What the allocator does with VM objects. Each test has a process of its own.
#![cfg(all(target_os = "macos", not(miri)))]

mod fork;
mod process;

use core::ffi::{c_int, c_void};

use bun_malloc::*;
use fork::holds_in_a_forked_child;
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
        let mut usage = core::mem::MaybeUninit::<libc::rusage_info_v0>::zeroed().assume_init();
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
    let is_behind =
        |it: *mut c_void| (size..size + GROUP).contains(&it.addr().wrapping_sub(p.addr()));
    assert!((0..1000).any(|_| is_behind(mi_malloc(MIB))));
    // SAFETY: each caller has a live block, and does not use it again.
    let new = unsafe { mi_realloc(p, 2 * size) };
    assert_ne!(new, p);
    new
}

/// `relocate`, where the block has to keep its VM objects. It gets new ones after a `fork`.
fn moved(p: *mut c_void, size: usize) -> *mut c_void {
    let before = region(p.wrapping_byte_add(2 * GROUP));
    let new = relocate(p, size);
    assert_eq!(region(new.wrapping_byte_add(2 * GROUP)), before);
    new
}

fn purge_only_when_asked() {
    Opt::Scavenger.set(0);
    Opt::PurgeDelay.set(1 << 30);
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
        purge_only_when_asked();
        // The second move needs another arena.
        Opt::ArenaReserve.set(256 << 10);
        let size = 64 * MIB + 1000;
        let p = numbered(size);
        let before = footprint();
        let p = moved(p, size);
        assert!(is_numbered(p, size));
        assert!(footprint().abs_diff(before) < size / 4);
        assert!(is_zero(mi_zalloc(size / 2), size / 2));
        numbered(size / 4);
        assert!(is_numbered(p, size));
        assert!(is_numbered(moved(p, 2 * size), size));
    });
}

#[test]
fn pages_move_to_where_others_moved_from() {
    in_own_process(|| {
        purge_only_when_asked();
        let (small, _between, large) = (numbered(16 * MIB), mi_malloc(MIB), numbered(64 * MIB));
        let before = region(small.wrapping_byte_add(2 * GROUP));
        moved(large, 64 * MIB);
        // SAFETY: the block is live, and not used again.
        let p = unsafe { mi_realloc(small, 32 * MIB) };
        assert!(p.addr().wrapping_sub(large.addr()) < 32 * MIB);
        assert_eq!(region(p.wrapping_byte_add(2 * GROUP)), before);
        assert!(is_numbered(p, 16 * MIB));
    });
}

#[test]
fn where_pages_moved_from_is_like_new_memory() {
    in_own_process(|| {
        purge_only_when_asked();
        let size = 64 * MIB;
        free(numbered(size));
        // In dirty slices, and at the start of a group.
        let old = numbered(size);
        moved(old, size);
        let before = footprint();
        let blocks: Vec<_> = (0..128).map(|_| mi_zalloc(MIB / 4)).collect();
        assert!(footprint() < before + 2 * GROUP + 4 * MIB);
        for &p in &blocks {
            assert!(p.addr().abs_diff(old.addr()) < size);
            assert!(is_zero(p, MIB / 4));
        }
        blocks.iter().copied().for_each(free);
        mi_collect(true);
        let p = numbered(size - GROUP);
        assert!(p.addr().abs_diff(old.addr()) < GROUP);
        free(p);
        assert!(is_zero(mi_zalloc(size - GROUP), size - GROUP));
    });
}

#[test]
fn moved_pages_are_not_shared_with_a_forked_child() {
    in_own_process(|| {
        let size = 32 * MIB;
        let mut p = moved(numbered(size), size);
        for round in 1..4 {
            assert!(holds_in_a_forked_child(|| {
                let is_inherited = is_numbered(p, size);
                words(p, size).fill(0);
                is_inherited && is_numbered(relocate(numbered(8 * size), 8 * size), size)
            }));
            p = relocate(p, size << round);
            assert!(is_numbered(p, size));
        }
    });
}

#[test]
fn parts_of_moved_groups_can_be_purged() {
    in_own_process(|| {
        purge_only_when_asked();
        let size = 64 * MIB;
        let p = moved(numbered(size), size);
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
fn map_over(p: *mut c_void, size: usize) {
    let protection = libc::PROT_READ | libc::PROT_WRITE;
    let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED;
    // SAFETY: each caller has a live block with that range.
    let mapped = unsafe { libc::mmap(p, size, protection, flags, -1, 0) };
    assert_eq!(mapped, p);
}

#[test]
fn memory_is_purged_near_a_block_that_was_mapped_over() {
    in_own_process(|| {
        let size = 32 * MIB;
        let (first, middle, last) = (
            numbered(size),
            mi_malloc_aligned(MIB, 1 << 16),
            numbered(size),
        );
        map_over(middle, MIB);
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
#[cfg(all(target_arch = "aarch64", not(bun_asan)))]
fn a_purge_repairs_a_group_that_was_mapped_over() {
    in_own_process(|| {
        let p = numbered(3 * GROUP);
        let middle = p.map_addr(|it| (it + GROUP).next_multiple_of(MIB));
        map_over(middle, MIB);
        assert_eq!(region(middle).0, MIB);
        free(p);
        mi_collect(true);
        assert_eq!(region(middle).0, GROUP);
    });
}

#[test]
#[cfg(all(target_arch = "aarch64", not(bun_asan)))]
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

#[test]
fn nothing_is_mapped_over_under_a_limit_of_address_space() {
    nothing_is_mapped_over_under(libc::RLIMIT_AS);
}

#[test]
fn nothing_is_mapped_over_under_a_limit_of_data() {
    nothing_is_mapped_over_under(libc::RLIMIT_DATA);
}

fn nothing_is_mapped_over_under(resource: c_int) {
    in_own_process(|| {
        purge_only_when_asked();
        let limit = libc::rlimit {
            rlim_cur: 1 << 46,
            rlim_max: libc::RLIM_INFINITY,
        };
        // SAFETY: the pointer outlives the call.
        let error = unsafe { libc::setrlimit(resource, &raw const limit) };
        assert_eq!(error, 0);
        let size = 32 * MIB;
        let p = numbered(size);
        let before = region(p.wrapping_byte_add(2 * GROUP));
        assert!(is_numbered(relocate(p, size), size));
        mi_collect(true);
        assert_eq!(region(p.wrapping_byte_add(2 * GROUP)), before);
    });
}
