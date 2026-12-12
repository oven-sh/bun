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
    let room = out.capacity();
    // SAFETY: forwarded.
    unsafe {
        let Some(written) = write(out.as_mut().as_mut_ptr().cast(), room) else {
            return false;
        };
        assert!(written <= room);
        out.advance(written);
    }
    true
}

/// SAFETY: As [`fill`].
pub(crate) unsafe fn collect(
    room: usize,
    write: impl FnOnce(*mut u8, usize) -> Option<usize>,
) -> Option<SensitiveBytes> {
    let mut bytes = SensitiveBytes::try_with_capacity(room).ok()?;
    // SAFETY: forwarded.
    let ok = bytes.append_with(room, |out| unsafe { fill(out, write) });
    ok.then_some(bytes)
}

/// SAFETY: `call` returns 1 if it succeeds. Given null, it sets the length to the room it needs. Otherwise, it takes the length for
/// the room there is, and sets it to what it has written.
pub(crate) unsafe fn measure_and_collect(
    mut call: impl FnMut(*mut u8, &mut usize) -> c_int,
) -> Option<SensitiveBytes> {
    let mut room = 0;
    if call(null_mut(), &mut room) != 1 {
        return None;
    }
    // SAFETY: forwarded.
    unsafe {
        collect(room, |out, mut len| {
            (call(out, &mut len) == 1).then_some(len)
        })
    }
}
