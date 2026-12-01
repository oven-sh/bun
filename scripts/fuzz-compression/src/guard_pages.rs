//! For assembly, which the sanitizers do not see: an allocation ends (`FUZZ_GUARD=front`: starts) at a page that faults.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ffi::{CStr, c_int};
use std::ptr::null_mut;
use std::sync::OnceLock;
use std::sync::atomic::AtomicPtr;
use std::sync::atomic::Ordering::{Acquire, Relaxed, Release};

use crate::allocator::{IN_A_ROW, LAST_PLACE as LAST, PLACES};

const PAGE: usize = 4096;
const ACCESSIBLE: c_int = libc::PROT_READ | libc::PROT_WRITE;
const PLACED_BELOW: usize = 1 << 41;

pub(crate) struct GuardPages;

thread_local! {
    static IS_UNGUARDED: Cell<bool> = const { Cell::new(false) };
}

pub(crate) fn unguarded<T>(run: impl FnOnce() -> T) -> T {
    let was_unguarded = IS_UNGUARDED.replace(true);
    let result = run();
    IS_UNGUARDED.set(was_unguarded);
    result
}

fn is_in_front() -> bool {
    static IS_IN_FRONT: OnceLock<bool> = OnceLock::new();
    *IS_IN_FRONT.get_or_init(|| {
        // SAFETY: nothing changes the environment. `std::env` and panics would allocate.
        unsafe {
            let side = libc::getenv(c"FUZZ_GUARD".as_ptr());
            match (!side.is_null()).then(|| CStr::from_ptr(side).to_bytes()) {
                Some(b"front") => true,
                None | Some(b"back") => false,
                _ => libc::abort(),
            }
        }
    })
}

fn unused_in_front(layout: Layout) -> usize {
    let unused = layout.size().wrapping_neg() % PAGE & !(layout.align() - 1);
    if is_in_front() { 0 } else { unused }
}

/// Twice the alignment leaves a choice between two addresses, one of which is not where a guarded allocation would be.
fn with_choice(layout: Layout) -> Layout {
    let align = 2 * layout.align();
    Layout::from_size_align(layout.size() + align, align).unwrap()
}

fn is_guarded(start: *mut u8, layout: Layout) -> bool {
    layout.align() >= PAGE || (start.addr() ^ unused_in_front(layout)) & layout.align() == 0
}

/// By the number of pages: mappings that were freed. New pages take long to get.
static KEPT: [[AtomicPtr<u8>; 2]; 320] = [const { [const { AtomicPtr::new(null_mut()) }; _] }; _];

fn kept_for(layout: Layout) -> impl Iterator<Item = &'static AtomicPtr<u8>> {
    KEPT.get(layout.size().div_ceil(PAGE)).into_iter().flatten()
}

/// # Safety
/// `all` is a mapping for `layout`.
unsafe fn protect(all: *mut u8, layout: Layout, access: c_int) -> *mut u8 {
    // SAFETY: what is between the two guard pages.
    unsafe {
        if libc::mprotect(
            all.add(PAGE).cast(),
            layout.size().next_multiple_of(PAGE),
            access,
        ) != 0
        {
            libc::abort();
        }
        all.add(PAGE + unused_in_front(layout))
    }
}

/// Around the limits of 32 bits, from address 0 and from the mapping before. The system takes it as a hint.
fn place(len: usize) -> usize {
    let seed = match PLACES.load(Relaxed) {
        0 => return 0,
        IN_A_ROW => return LAST.fetch_add(len, Relaxed),
        seed => seed.wrapping_mul(0x5851_F42D_4C95_7F2D).wrapping_add(1),
    };
    PLACES.store(seed.max(1), Relaxed);
    let [.., kind, log, part, pages] = seed.to_le_bytes().map(usize::from);
    let (last, distance) = (
        LAST.load(Relaxed),
        [0, 1 << (27 + log % 7)][log / 32 % 4 / 3 ^ 1],
    );
    let from = match kind % 4 {
        0 => distance,
        1 => (1 << 36) + (pages << 28),
        2 => last + distance,
        _ => last.abs_diff(distance),
    };
    let address = (from + pages % 8 * PAGE).saturating_sub(len * (part % 5) / 2) / PAGE * PAGE;
    LAST.store((address + len) % (PLACED_BELOW / 2), Relaxed);
    address
}

// SAFETY: each allocation is a mapping of its own, or a part of one of the system's.
unsafe impl GlobalAlloc for GuardPages {
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let len = layout.size().next_multiple_of(PAGE) + 2 * PAGE;
        let flags = libc::MAP_PRIVATE | libc::MAP_ANONYMOUS | libc::MAP_NORESERVE;
        // SAFETY: a new mapping, and a part of it.
        unsafe {
            let all = loop {
                let place = place(len);
                let all = libc::mmap(place as _, len, libc::PROT_NONE, flags, -1, 0);
                if all.addr() == place || PLACES.load(Relaxed) != IN_A_ROW {
                    break all;
                }
                libc::munmap(all, len);
            };
            if all == libc::MAP_FAILED || layout.align() > PAGE {
                libc::abort();
            }
            protect(all.cast(), layout, ACCESSIBLE)
        }
    }

    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: the caller's contract, and there is room for the alignment.
        unsafe {
            if !IS_UNGUARDED.get() || layout.align() >= PAGE {
                let kept = kept_for(layout).filter(|_| PLACES.load(Relaxed) == 0);
                return match kept
                    .map(|it| it.swap(null_mut(), Acquire))
                    .find(|it| !it.is_null())
                {
                    Some(all) => protect(all, layout, ACCESSIBLE),
                    None => self.alloc_zeroed(layout),
                };
            }
            let start = System.alloc(with_choice(layout));
            start.add(layout.align() * usize::from(is_guarded(start, layout)))
        }
    }

    unsafe fn dealloc(&self, start: *mut u8, layout: Layout) {
        // SAFETY: what was allocated above.
        unsafe {
            if is_guarded(start, layout) {
                let all = start.map_addr(|it| it / PAGE * PAGE - PAGE);
                let keeps = |it: &AtomicPtr<u8>| {
                    it.load(Relaxed).is_null() && {
                        protect(all, layout, libc::PROT_NONE);
                        it.compare_exchange(null_mut(), all, Release, Relaxed)
                            .is_ok()
                    }
                };
                if all.addr() < PLACED_BELOW || !kept_for(layout).any(keeps) {
                    libc::munmap(all.cast(), layout.size().next_multiple_of(PAGE) + 2 * PAGE);
                }
            } else {
                System.dealloc(
                    start.map_addr(|it| it & !layout.align()),
                    with_choice(layout),
                );
            }
        }
    }
}
