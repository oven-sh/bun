//! Output buffers for BoringSSL calls.

use core::ffi::c_int;
use core::ptr::null_mut;

use bun_core::SensitiveBytes;
use bun_core::vec::BorrowedCursor;

/// SAFETY: `write` gets a pointer and a capacity, writes at most that many bytes, and returns the count.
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
pub(crate) unsafe fn with_capacity(
    capacity: usize,
    write: impl FnOnce(*mut u8, usize) -> Option<usize>,
) -> Option<SensitiveBytes> {
    // SAFETY: forwarded.
    SensitiveBytes::try_new_with(capacity, |out| unsafe { fill(out, write) })
}

/// SAFETY: `write` returns 1 on success. Given null, it sets the length it needs. Otherwise it writes at most that many bytes,
/// and sets the length to the count.
pub(crate) unsafe fn with_queried_capacity(
    mut write: impl FnMut(*mut u8, &mut usize) -> c_int,
) -> Option<SensitiveBytes> {
    let mut capacity = 0;
    if write(null_mut(), &mut capacity) != 1 {
        return None;
    }
    // SAFETY: forwarded.
    unsafe {
        with_capacity(capacity, |out, mut len| {
            (write(out, &mut len) == 1).then_some(len)
        })
    }
}
