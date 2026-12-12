//! Two heaps for what Rust allocates, each in a domain, told apart by alignment, which is all that `GlobalAlloc` learns of a type: bytes and UTF-16, whose content input chooses, lie apart from whatever can hold a pointer. Bytes behind a header (`Arc<[u8]>`), arrays in a struct, and numbers of 4 bytes and more go with the objects.

use core::alloc::{GlobalAlloc, Layout};
use core::ptr;
use core::sync::atomic::{AtomicPtr, Ordering};

use bun_malloc::{self as mi, Global, Heap};

pub(crate) struct Sorted;

/// WebKit's as well (`bmalloc::MimallocDomains::domainOfPrimitiveBytes`): the bytes of ArrayBuffers and the characters of strings are of the same kind.
const DOMAIN_OF_BYTES: usize = 1;
const DOMAIN_OF_OBJECTS: usize = 8;
static BYTES: AtomicPtr<Heap> = AtomicPtr::new(ptr::null_mut());
static OBJECTS: AtomicPtr<Heap> = AtomicPtr::new(ptr::null_mut());

/// WebKit's library and Bun's C++, which sort as well, refer to this, and `make` to WebKit's: a build with one of the three switched off does not link.
#[unsafe(no_mangle)]
static Bun__rustSortsIntoDomains: u8 = 1;
unsafe extern "C" {
    static Bun__webkitSortsIntoDomains: u8;
}

#[inline(always)]
fn heap(align: usize) -> &'static Heap {
    let (domain, slot) = if align < 4 {
        (DOMAIN_OF_BYTES, &BYTES)
    } else {
        (DOMAIN_OF_OBJECTS, &OBJECTS)
    };
    // SAFETY: `make` stores a heap that is never destroyed.
    match unsafe { slot.load(Ordering::Acquire).as_ref() } {
        Some(heap) => heap,
        None => make(domain, slot),
    }
}

/// Not a crash: its report asks for what the first allocation of the process is often in the middle of initializing, and would wait for that forever.
#[cold]
fn exit_with(message: &[u8]) -> ! {
    // SAFETY: the bytes are valid for their length, and `_exit` has no preconditions.
    unsafe {
        libc::write(2, message.as_ptr().cast(), message.len());
        libc::_exit(1)
    }
}

/// Two threads at once make one heap too many, which stays empty. (No thread waits for another one here: after a fork that one may be gone.)
#[cold]
fn make(domain: usize, slot: &AtomicPtr<Heap>) -> &'static Heap {
    // SAFETY: a constant of WebKit's library.
    let _ = unsafe { ptr::read_volatile(&raw const Bun__webkitSortsIntoDomains) };
    let Some(heap) = mi::mi_heap_new_in_domain(domain) else {
        exit_with(b"error: no memory for the heaps of Bun's allocator. If there is a limit on address space or data (ulimit -v, ulimit -d), raise it.\n");
    };
    mi::mi_heap_make_permanent(heap);
    let new = ptr::from_ref(heap).cast_mut();
    match slot.compare_exchange(ptr::null_mut(), new, Ordering::AcqRel, Ordering::Acquire) {
        Ok(_) => heap,
        // SAFETY: as in `heap`.
        Err(first) => unsafe { &*first },
    }
}

// SAFETY: each function returns null or a block of that size and alignment, and none unwinds.
unsafe impl GlobalAlloc for Sorted {
    #[inline]
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        mi::mi_heap_malloc_auto_align(heap(layout.align()), layout.size(), layout.align()).cast()
    }

    #[inline]
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        // An alignment of 16 takes care of those up to that.
        mi::mi_heap_zalloc_aligned(heap(layout.align()), layout.size(), layout.align()).cast()
    }

    #[inline]
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: caller contract.
        unsafe { Global.dealloc(ptr, layout) }
    }

    #[inline]
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        /// The end of a larger block was never touched, and takes no memory.
        const LARGEST_BLOCK_MOVED: usize = 64 << 10;
        // SAFETY: `ptr` is live and the caller's, and where it is copied both blocks have `new_size` bytes.
        unsafe {
            // `mi_realloc` leaves a block that stays half full, so `shrink_to_fit` would give nothing back.
            if (new_size + 1..=LARGEST_BLOCK_MOVED).contains(&layout.size())
                && mi::mi_good_size(new_size) < mi::mi_usable_size(ptr.cast())
            {
                let moved = self.alloc(Layout::from_size_align_unchecked(new_size, layout.align()));
                if !moved.is_null() {
                    ptr::copy_nonoverlapping(ptr, moved, new_size);
                    mi::mi_free(ptr.cast());
                    return moved;
                }
            }
            // A block stays in its domain.
            mi::mi_realloc_aligned(ptr.cast(), new_size, layout.align()).cast()
        }
    }
}
