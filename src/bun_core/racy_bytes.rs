use core::cell::Cell;
use core::marker::PhantomData;
use core::sync::atomic::{Ordering, compiler_fence};

use crate::vec::{BorrowedCursor, append_with};
use crate::{AllocError, AnyBitPattern, Unaligned};

/// Bytes that can change at any time: a mapped file, or a buffer that another thread fills. They can only be copied.
/// To C++ it is an `FfiSlice<uint8_t>`, of which no two reads have to agree.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct RacyBytes<'a> {
    start: *const u8,
    length: usize,
    lifetime: PhantomData<&'a [Cell<u8>]>,
}

impl<'a> From<&'a [u8]> for RacyBytes<'a> {
    #[inline]
    fn from(bytes: &'a [u8]) -> Self {
        Self {
            start: bytes.as_ptr(),
            length: bytes.len(),
            lifetime: PhantomData,
        }
    }
}

impl RacyBytes<'_> {
    #[inline]
    pub fn len(self) -> usize {
        self.length
    }

    #[inline]
    pub fn is_empty(self) -> bool {
        self.length == 0
    }

    #[inline]
    pub fn as_ptr(self) -> *const u8 {
        self.start
    }

    #[inline]
    pub fn split_at(self, at: usize) -> Option<(Self, Self)> {
        let (length, start) = (self.length.checked_sub(at)?, self.start.wrapping_add(at));
        Some((
            Self { length: at, ..self },
            Self {
                start,
                length,
                ..self
            },
        ))
    }

    /// In the byte order of the machine.
    #[inline]
    pub fn first<T: AnyBitPattern>(self) -> Option<T> {
        let start = self.start.cast::<Unaligned<T>>();
        // SAFETY: there are enough bytes, and any make a `T`. It is volatile so that each use of the result sees the same.
        (self.length >= size_of::<T>()).then(|| unsafe { start.read_volatile() }.get())
    }

    #[inline]
    pub fn last<T: AnyBitPattern>(self) -> Option<T> {
        let before = self.length.checked_sub(size_of::<T>())?;
        self.split_at(before)?.1.first()
    }

    #[inline]
    pub fn chunks<T: AnyBitPattern>(self) -> impl ExactSizeIterator<Item = T> {
        (0..self.length / size_of::<T>()).map(move |index| {
            let rest = self.split_at(index * size_of::<T>()).unwrap().1;
            rest.first().unwrap()
        })
    }

    /// As many as fit.
    #[inline]
    pub fn copy_to(self, to: &mut [u8]) {
        let count = self.length.min(to.len());
        if count != 0 {
            // SAFETY: both have `count` bytes, and what `to` borrows is not racy.
            unsafe { core::ptr::copy_nonoverlapping(self.start, to.as_mut_ptr(), count) };
        }
        // What reads the copy must not become a read of the source.
        compiler_fence(Ordering::SeqCst);
    }

    /// [`copy_to`](Self::copy_to) for memory that can be uninitialized.
    #[inline]
    pub fn copy_to_buf(self, mut to: BorrowedCursor<'_, u8>) {
        let count = self.length.min(to.capacity());
        if count != 0 {
            // SAFETY: both have `count` bytes, which this initializes, and what `to` borrows is not racy.
            unsafe {
                let dst = to.as_mut().as_mut_ptr().cast();
                core::ptr::copy_nonoverlapping(self.start, dst, count);
                to.advance(count);
            }
        }
        compiler_fence(Ordering::SeqCst);
    }

    pub fn try_to_vec(self) -> Result<Vec<u8>, AllocError> {
        let mut copy = Vec::try_with_capacity(self.length).map_err(|_| AllocError)?;
        append_with(&mut copy, self.length, |to| self.copy_to_buf(to));
        Ok(copy)
    }
}
