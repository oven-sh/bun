use core::alloc::{GlobalAlloc, Layout};

use crate::capi::*;

/// For `#[global_allocator]`. It cannot tell `Vec::try_reserve` from what ends the process without the memory, so on
/// Windows both may wait for it.
pub struct Global;

/// The end of a larger block was never touched, and takes no memory.
const LARGEST_BLOCK_MOVED: usize = 64 << 10;

// SAFETY: each function returns null or a block of that size and alignment, and none unwinds.
unsafe impl GlobalAlloc for Global {
    #[inline]
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        insist(layout.size(), || {
            mi_malloc_auto_align(layout.size(), layout.align())
        })
        .cast()
    }

    #[inline]
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        insist(layout.size(), || {
            mi_zalloc_auto_align(layout.size(), layout.align())
        })
        .cast()
    }

    #[inline]
    unsafe fn dealloc(&self, ptr: *mut u8, _layout: Layout) {
        // SAFETY: caller contract.
        unsafe { mi_free(ptr.cast()) }
    }

    #[inline]
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: `ptr` is live and the caller's, and where it is copied both blocks have `new_size` bytes.
        unsafe {
            if must_use_aligned_alloc(new_size, layout.align()) {
                return insist(new_size, || {
                    mi_realloc_aligned(ptr.cast(), new_size, layout.align())
                })
                .cast();
            }
            // `mi_realloc` leaves a block that stays half full, so `shrink_to_fit` would give nothing back.
            if (new_size + 1..=LARGEST_BLOCK_MOVED).contains(&layout.size())
                && mi_good_size(new_size) < mi_usable_size(ptr.cast())
                && let moved = mi_malloc(new_size).cast::<u8>()
                && !moved.is_null()
            {
                core::ptr::copy_nonoverlapping(ptr, moved, new_size);
                mi_free(ptr.cast());
                return moved;
            }
            insist(new_size, || mi_realloc(ptr.cast(), new_size)).cast()
        }
    }
}
