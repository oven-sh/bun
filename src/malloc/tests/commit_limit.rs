//! A process of its own, since the limit is the whole process's. `RLIMIT_DATA` counts what is writable.
#![cfg(all(target_os = "linux", not(miri)))]

use core::sync::atomic::{AtomicBool, Ordering::Relaxed};

use bun_malloc::*;

const MIB: usize = 1 << 20;

unsafe extern "C" {
    safe fn mi_let_exclusive_arenas_fail(on_low_memory: &'static extern "C" fn() -> bool);
}

static IS_NEEDED: AtomicBool = AtomicBool::new(false);
static ON_LOW_MEMORY: extern "C" fn() -> bool = on_low_memory;

extern "C" fn on_low_memory() -> bool {
    IS_NEEDED.load(Relaxed)
}

fn set_limit(bytes: libc::rlim_t) {
    let limit = libc::rlimit {
        rlim_cur: bytes,
        rlim_max: 2 << 30,
    };
    // SAFETY: the pointer outlives the call.
    let result = unsafe { libc::setrlimit(libc::RLIMIT_DATA, &raw const limit) };
    assert_eq!(result, 0);
}

fn fill(heap: &'static Heap, size: usize) -> usize {
    let has_room = |_: &u32| !mi_heap_malloc(heap, size).is_null();
    (0..u32::MAX).take_while(has_room).count() * size
}

#[test]
fn what_is_left_at_the_limit_can_be_used() {
    let (size, mut arena) = (1024 * MIB, None);
    // SAFETY: no other thread reads the environment, and the mapping is new and is never unmapped.
    unsafe {
        libc::setenv(c"MIMALLOC_ARENA_EAGER_COMMIT".as_ptr(), c"0".as_ptr(), 1);
        // A purge would hide that only dirty slices are committed.
        libc::setenv(c"MIMALLOC_PURGE_DELAY".as_ptr(), c"-1".as_ptr(), 1);
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON;
        let start = libc::mmap(core::ptr::null_mut(), size, libc::PROT_NONE, flags, -1, 0);
        mi_manage_os_memory_ex(start, size, false, false, true, -1, true, &mut arena);
    }
    set_limit(512 << 20);
    mi_let_exclusive_arenas_fail(&ON_LOW_MEMORY);
    let collector = mi_heap_new().unwrap();
    let heap = mi_heap_new_in_arena(arena).unwrap();
    let objects = fill(heap, 16_000);
    IS_NEEDED.store(true, Relaxed);
    let after_warning = fill(heap, 16_000);
    let left = fill(collector, 1_000_000) + fill(collector, 20_000);
    // SAFETY: its blocks are not used.
    unsafe { mi_heap_destroy(collector) };
    let later = mi_heap_new().unwrap();
    let reused = fill(later, 300_000);
    // A panic needs memory.
    set_limit(2 << 30);
    assert!(objects > 400 * MIB);
    assert!(after_warning > 2 * MIB, "{after_warning}");
    assert!(left > 8 * MIB, "{left}");
    assert!(reused > left * 3 / 4, "{reused} of {left}");
}
