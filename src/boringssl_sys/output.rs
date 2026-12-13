//! How BoringSSL gets to write its results.

use core::ffi::c_int;
use core::ptr::null_mut;

use bun_core::SensitiveBytes;
use bun_core::vec::BorrowedCursor;

/// SAFETY: `write` gets room for some bytes, writes no more than that, and returns how many it has written.
pub(crate) unsafe fn fill(
    mut out: BorrowedCursor<'_, u8>,
    write: impl FnOnce(*mut u8, usize) -> Option<usize>,
) -> bool {
    let capacity = out.capacity();
    // SAFETY: forwarded.
    unsafe {
        let Some(written) = write(out.as_mut().as_mut_ptr().cast(), capacity) else {
            return false;
        };
        assert!(written <= capacity);
        out.advance(written);
    }
    true
}

/// SAFETY: As [`fill`].
pub(crate) unsafe fn collect(
    capacity: usize,
    write: impl FnOnce(*mut u8, usize) -> Option<usize>,
) -> Option<SensitiveBytes> {
    // SAFETY: forwarded.
    SensitiveBytes::try_new_with(capacity, |out| unsafe { fill(out, write) })
}

/// SAFETY: `call` returns 1 if it succeeds. Given null, it sets the length to the room it needs. Otherwise, it takes the length for
/// the room there is, and sets it to what it has written.
pub(crate) unsafe fn measure_and_collect(
    mut call: impl FnMut(*mut u8, &mut usize) -> c_int,
) -> Option<SensitiveBytes> {
    let mut capacity = 0;
    if call(null_mut(), &mut capacity) != 1 {
        return None;
    }
    // SAFETY: forwarded.
    unsafe {
        collect(capacity, |out, mut len| {
            (call(out, &mut len) == 1).then_some(len)
        })
    }
}
