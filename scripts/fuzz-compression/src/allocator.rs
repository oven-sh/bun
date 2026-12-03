//! Lets a test case choose what new memory holds, where it is, and when there is none.

use std::alloc::{GlobalAlloc, Layout};
use std::mem::MaybeUninit;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::atomic::{AtomicU8, AtomicU64, AtomicUsize};

#[cfg(guard_pages)]
use crate::guard_pages::GuardPages as Inner;
#[cfg(not(guard_pages))]
use std::alloc::System as Inner;

/// MemorySanitizer and Valgrind know better.
const FILLS: bool = cfg!(all(any(guard_pages, not(unguided)), not(memory_sanitizer)));
/// The check of what was compressed cannot do without memory.
pub const REFUSES: bool = !cfg!(round_trips);

static GARBAGE: AtomicU8 = AtomicU8::new(1);
static GARBAGE_STEP: AtomicU8 = AtomicU8::new(37);
static FILLED_MAX: AtomicUsize = AtomicUsize::new(4 << 20);
static GRANTED: AtomicUsize = AtomicUsize::new(usize::MAX);
static REFUSALS: AtomicUsize = AtomicUsize::new(usize::MAX);
static REFUSED_FROM: AtomicUsize = AtomicUsize::new(0);
static LARGEST: AtomicUsize = AtomicUsize::new(0);
pub(crate) static PLACES: AtomicU64 = AtomicU64::new(0);
pub(crate) static LAST_PLACE: AtomicUsize = AtomicUsize::new(0);
pub(crate) const IN_A_ROW: u64 = u64::MAX;

struct Allocator;

#[global_allocator]
static ALLOCATOR: Allocator = Allocator;

/// The first `len` bytes of each allocation follow from `seed`.
pub fn fill_new_memory(seed: u8, len: usize) {
    GARBAGE.store(seed, Relaxed);
    FILLED_MAX.store(len, Relaxed);
}

pub fn fill_new_memory_with(byte: u8) {
    GARBAGE.store(byte, Relaxed);
    GARBAGE_STEP.store(0, Relaxed);
}

/// With guard pages, addresses follow from `seed`. 0 leaves them to the system.
pub fn place_new_memory(seed: u64) {
    PLACES.store(seed, Relaxed);
    LAST_PLACE.store(0, Relaxed);
}

/// Far from all others, so that the same allocations are at the same distances again. They decide between kernels.
pub fn place_new_memory_in_a_row() {
    PLACES.store(IN_A_ROW, Relaxed);
    LAST_PLACE.store(3 << 39, Relaxed);
}

/// As if it was just allocated.
#[inline(never)]
pub fn renew(memory: &mut [MaybeUninit<u8>]) {
    memory.fill(MaybeUninit::new(GARBAGE.load(Relaxed)));
    crate::fuzz_forget(memory.as_ptr().cast(), memory.len());
}

/// Refuses all allocations in `run` once `granted` is used up.
pub fn with_allocations<T>(granted: &mut usize, run: impl FnOnce() -> T) -> T {
    GRANTED.store(*granted, Relaxed);
    let result = run();
    *granted = GRANTED.swap(usize::MAX, Relaxed);
    result
}

/// The same, but only `count` times. Also tells whether it has come to that.
pub fn with_refusals<T>(mut granted: usize, count: usize, run: impl FnOnce() -> T) -> (T, bool) {
    REFUSALS.store(count, Relaxed);
    let result = with_allocations(&mut granted, run);
    (result, REFUSALS.swap(usize::MAX, Relaxed) != count)
}

/// That was asked for since the last call.
pub fn largest_allocation() -> usize {
    LARGEST.swap(0, Relaxed)
}

/// Spawning a thread cannot do without small ones.
pub fn grant_all_below(len: usize) {
    REFUSED_FROM.store(len, Relaxed);
}

/// For work of the harness, which is quicker without guard pages.
pub fn unguarded<T>(run: impl FnOnce() -> T) -> T {
    cfg_select! {
        guard_pages => crate::guard_pages::unguarded(run),
        _ => run(),
    }
}

fn is_granted(layout: Layout) -> bool {
    LARGEST.fetch_max(layout.size(), Relaxed);
    let take = |left: &AtomicUsize| {
        left.try_update(Relaxed, Relaxed, |it| it.checked_sub(1))
            .is_ok()
    };
    !REFUSES || layout.size() < REFUSED_FROM.load(Relaxed) || take(&GRANTED) || !take(&REFUSALS)
}

/// With numbers of all sizes.
fn scramble(bytes: &mut [u8]) {
    for (index, word) in (1u32..).zip(bytes.as_chunks_mut().0) {
        let hash = (index ^ u32::from_le_bytes(*word)).wrapping_mul(0x9E37_79B1);
        *word = (hash.rotate_left(16) >> (hash >> 27)).to_le_bytes();
    }
}

// SAFETY: it passes on what `Inner` does, or fails.
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        if !is_granted(layout) {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller's contract.
        unsafe { Inner.alloc_zeroed(layout) }
    }

    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if !is_granted(layout) {
            return std::ptr::null_mut();
        }
        // SAFETY: the caller's contract, and memory that was just allocated.
        unsafe {
            let start = Inner.alloc(layout);
            if FILLS && !start.is_null() {
                let len = layout.size().min(FILLED_MAX.load(Relaxed));
                let step = GARBAGE_STEP.load(Relaxed);
                let garbage = GARBAGE.fetch_add(step, Relaxed);
                start.write_bytes(garbage, len);
                if garbage % 2 == 1 && step != 0 {
                    scramble(std::slice::from_raw_parts_mut(start, len));
                }
            }
            start
        }
    }

    unsafe fn dealloc(&self, start: *mut u8, layout: Layout) {
        // SAFETY: the caller's contract.
        unsafe { Inner.dealloc(start, layout) }
    }
}
