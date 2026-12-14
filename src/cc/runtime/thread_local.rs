//! What C code has for each thread.
use crate::os::{Undisturbed, copies, give_back_pages, keep_copies, take_pages};
use bun_cc::STARTS_AS_ZERO;
use core::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::alloc::{Layout, handle_alloc_error};

/// So many addresses follow it, by the numbers of the variables.
#[repr(C, align(16))]
pub(crate) struct Copies {
    count: usize,
    latest: *mut Pages,
}

/// At their start. No allocator is asked, for a signal may have interrupted it.
struct Pages {
    former: *mut Pages,
    len: usize,
    used: usize,
}

static NEXT_VARIABLE: AtomicUsize = AtomicUsize::new(1);

fn place_in(copies: *mut Copies, number: usize) -> *mut *mut u8 {
    copies
        .wrapping_add(1)
        .cast::<*mut u8>()
        .wrapping_add(number)
}

/// # Safety
/// Null, or what `keep_copies` has been given, and nothing uses it any more.
pub(crate) unsafe fn free(copies: *mut Copies) {
    // SAFETY: made by `allocate`.
    unsafe {
        let mut pages = copies
            .as_ref()
            .map_or(core::ptr::null_mut(), |it| it.latest);
        while let Some(&Pages { former, len, .. }) = pages.as_ref() {
            give_back_pages(pages.cast(), len);
            pages = former;
        }
    }
}

/// Zeros, which stay for as long as the thread.
///
/// # Safety
/// `latest` is null, or as this function has left it.
unsafe fn allocate<T>(latest: &mut *mut Pages, size: usize, alignment: usize) -> *mut T {
    const LEAST_BYTES: usize = 16 << 10;
    let start_in = |pages: *mut Pages, used: usize| {
        (pages.addr() + used).next_multiple_of(alignment) - pages.addr()
    };
    // SAFETY: as the caller says, and `take_pages` gives at least `len` bytes.
    unsafe {
        let has_room = |it: &Pages| start_in(*latest, it.used) + size <= it.len;
        if !latest.as_ref().is_some_and(has_room) {
            let (former, used) = (*latest, size_of::<Pages>());
            let len = (used + alignment + size).next_multiple_of(LEAST_BYTES);
            *latest = take_pages(len).cast();
            if latest.is_null() {
                handle_alloc_error(Layout::new::<Pages>());
            }
            latest.write(Pages { former, len, used });
        }
        let start = start_in(*latest, (**latest).used);
        (**latest).used = start + size;
        latest.byte_add(start).cast()
    }
}

#[repr(C)]
pub(crate) struct Variable {
    /// Zero until the first access.
    number: AtomicUsize,
    /// Of an alias, which has no alignment: the distance to what it stands for.
    size: u32,
    alignment: u32,
    /// Zero unless the loader keeps them.
    #[cfg(unix)]
    way_to_copies: u64,
}

#[cold]
unsafe fn first_access(initial: *const u8, variable: *const Variable) -> *mut u8 {
    // SAFETY: the compiler has written both.
    let (alias, variable) = unsafe {
        let distance = match (*variable).alignment {
            0 => (*variable).size as i32 as isize,
            _ => 0,
        };
        (&*variable, &*variable.byte_offset(distance))
    };
    #[cfg(unix)]
    if let way @ 1.. = alias.way_to_copies | variable.way_to_copies {
        // SAFETY: from the loader.
        return unsafe { crate::loader::copy_by(way) };
    }
    let _undisturbed = Undisturbed::begin();
    let number = &variable.number;
    if number.load(SeqCst) == 0 {
        let _ = number.compare_exchange(0, NEXT_VARIABLE.fetch_add(1, SeqCst), SeqCst, SeqCst);
    }
    let number = number.load(SeqCst);
    alias.number.store(number, SeqCst);
    // SAFETY: a table has room for as many as it says, and `initial` has `size` bytes.
    unsafe {
        let former = copies();
        let (known, mut latest) =
            (former.as_ref()).map_or((0, core::ptr::null_mut()), |it| (it.count, it.latest));
        if number >= known {
            let count = (number + 1).next_power_of_two().max(32);
            let size = size_of::<Copies>() + count * size_of::<*mut u8>();
            let table: *mut Copies = allocate(&mut latest, size, align_of::<Copies>());
            table.write(Copies { count, latest });
            if known != 0 {
                place_in(table, 0).copy_from_nonoverlapping(place_in(former, 0), known);
            }
            keep_copies(table);
        }
        let place = &mut *place_in(copies(), number);
        if place.is_null() {
            let size = variable.size as usize;
            let alignment = (variable.alignment & !STARTS_AS_ZERO) as usize;
            *place = allocate(&mut (*copies()).latest, size.max(1), alignment.max(1));
            if variable.alignment & STARTS_AS_ZERO == 0 {
                place.copy_from_nonoverlapping(initial, size);
            }
        }
        *place
    }
}

/// The copy that this thread has of a variable.
pub(crate) unsafe extern "C" fn thread_local(
    initial: *const u8,
    variable: *const Variable,
) -> *mut u8 {
    // SAFETY: made by `first_access`. Nothing has the number zero.
    unsafe {
        let (copies, number) = (copies(), (*variable).number.load(SeqCst));
        if copies.as_ref().is_some_and(|it| number < it.count) {
            let copy = *place_in(copies, number);
            if !copy.is_null() {
                return copy;
            }
        }
        first_access(initial, variable)
    }
}
