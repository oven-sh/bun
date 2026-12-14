//! Growable ring buffer of bytes whose spare capacity is written in place. Other queues belong in `VecDeque`.

use core::mem::{self, MaybeUninit};

use bun_alloc::AllocError;

#[derive(Default)]
pub struct LinearFifo {
    /// Empty, or a power of two long.
    buf: Box<[MaybeUninit<u8>]>,
    head: usize,
    count: usize,
}

const POISON: MaybeUninit<u8> = MaybeUninit::new(0xAA);

impl LinearFifo {
    #[inline]
    pub fn capacity(&self) -> usize {
        self.buf.len()
    }

    /// Rewinds `head`, so the next write does not wrap.
    #[inline]
    pub fn clear(&mut self) {
        self.discard(self.count);
        self.head = 0;
    }

    fn realign(&mut self) {
        if self.buf.len() - self.head >= self.count {
            self.buf.copy_within(self.head..self.head + self.count, 0);
        } else {
            self.buf.rotate_left(self.head);
        }
        self.head = 0;
        if cfg!(debug_assertions) {
            self.buf[self.count..].fill(POISON);
        }
    }

    /// Ensure that the buffer can fit at least `size` bytes
    pub fn ensure_total_capacity(&mut self, size: usize) -> Result<(), AllocError> {
        if self.buf.len() >= size {
            return Ok(());
        }
        self.realign();
        let new_size = size.checked_next_power_of_two().ok_or(AllocError)?;
        let old = mem::replace(&mut self.buf, Box::new_uninit_slice(new_size));
        self.buf[..self.count].copy_from_slice(&old[..self.count]);
        Ok(())
    }

    /// Makes sure at least `size` bytes are unused
    fn ensure_unused_capacity(&mut self, size: usize) -> Result<(), AllocError> {
        if self.buf.len() - self.count >= size {
            return Ok(());
        }
        self.ensure_total_capacity(self.count.checked_add(size).ok_or(AllocError)?)
    }

    /// Returns number of bytes currently in fifo
    #[inline]
    pub fn readable_length(&self) -> usize {
        self.count
    }

    /// Returns the bytes up to where the buffer wraps
    pub fn readable_slice(&self) -> &[u8] {
        let end = (self.head + self.count).min(self.buf.len());
        // SAFETY: `write`, or the caller of `update`, wrote the `count` bytes from `head`.
        unsafe { self.buf[self.head..end].assume_init_ref() }
    }

    /// Discard first `count` bytes in the fifo
    pub fn discard(&mut self, count: usize) {
        debug_assert!(count <= self.count);
        if cfg!(debug_assertions) {
            let (wrapped, first) = self.buf.split_at_mut(self.head);
            let first_len = count.min(first.len());
            first[..first_len].fill(POISON);
            wrapped[..count - first_len].fill(POISON);
        }
        // The mask of an empty buffer is all ones, which leaves `head` at 0.
        self.head = (self.head + count) & self.buf.len().wrapping_sub(1);
        self.count -= count;
    }

    /// Returns the first section of writable buffer.
    /// Note that this may be of length 0.
    fn writable_slice(&mut self) -> &mut [MaybeUninit<u8>] {
        let tail = self.head + self.count;
        match tail.checked_sub(self.buf.len()) {
            None => &mut self.buf[tail..],
            Some(wrapped_tail) => &mut self.buf[wrapped_tail..self.head],
        }
    }

    /// Returns `size` uninitialized bytes, allocating memory as needed.
    /// Use `fifo.update` once you've written data to it.
    pub fn writable_with_size(&mut self, size: usize) -> Result<&mut [u8], AllocError> {
        self.ensure_unused_capacity(size)?;

        // try to avoid realigning buffer
        if self.writable_slice().len() < size {
            self.realign();
        }
        // SAFETY: not upheld here. The caller must write the bytes before it reads them.
        Ok(unsafe { self.writable_slice()[..size].assume_init_mut() })
    }

    /// Update the tail location of the buffer (follows use of `writable_with_size`)
    pub fn update(&mut self, count: usize) {
        debug_assert!(self.count + count <= self.buf.len());
        self.count += count;
    }

    /// Appends the data in `src` to the fifo.
    /// Allocates more memory as necessary
    pub fn write(&mut self, mut src: &[u8]) -> Result<(), AllocError> {
        self.ensure_unused_capacity(src.len())?;
        while !src.is_empty() {
            let writable = self.writable_slice();
            let (chunk, rest) = src.split_at(writable.len().min(src.len()));
            writable[..chunk.len()].write_copy_of_slice(chunk);
            self.update(chunk.len());
            src = rest;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn realign_wrapped_rotation_preserves_contents() {
        let mut fifo = LinearFifo::default();
        fifo.write(b"abcdefgh").unwrap();
        fifo.discard(6);
        fifo.write(b"ijklm").unwrap();
        assert_eq!(fifo.capacity(), 8);
        assert!(fifo.capacity() - fifo.head < fifo.count, "must be wrapped");

        fifo.write(b"nop").unwrap();
        assert_eq!(fifo.head, 0);
        assert_eq!(fifo.readable_slice(), b"ghijklmnop");
    }

    #[test]
    fn discard_zero_from_empty_buffer_should_not_error_on_overflow() {
        LinearFifo::default().discard(0);
    }

    #[test]
    fn writes_wrap_around() {
        let mut fifo = LinearFifo::default();
        fifo.write(b"HELLOHELLO").unwrap();
        fifo.discard(5);
        assert_eq!(fifo.readable_length(), 5);
        assert_eq!(fifo.writable_slice().len(), 6);

        fifo.write(b"6<chars<11").unwrap();
        assert_eq!(fifo.readable_slice(), b"HELLO6<char");
        assert_eq!(fifo.writable_slice().len(), 1);
        fifo.discard(11);
        assert_eq!(fifo.readable_slice(), b"s<11");
        fifo.discard(4);
        assert_eq!(fifo.readable_length(), 0);
    }

    #[test]
    fn writable_with_size_is_contiguous() {
        let mut fifo = LinearFifo::default();
        fifo.write(b"0123456789").unwrap();
        fifo.discard(8);

        let buf = fifo.writable_with_size(12).unwrap();
        assert_eq!(buf.len(), 12);
        buf[..10].copy_from_slice(b"abcdefghij");
        fifo.update(10);
        assert_eq!(fifo.capacity(), 16);
        assert_eq!(fifo.readable_slice(), b"89abcdefghij");

        fifo.clear();
        assert_eq!(fifo.writable_slice().len(), 16);
    }
}
