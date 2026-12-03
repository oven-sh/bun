//! What the targets for zstd share.

use std::mem::ManuallyDrop;
use std::ops::Range;

use crate::allocator::{fill_new_memory, place_new_memory_in_a_row};
use crate::race;

pub mod frames;
pub mod inputs;
pub mod model;
pub mod reference;

/// For bulk that a test case cannot spell out.
pub struct Noise(u64);

impl Noise {
    pub fn new(seed: usize) -> Self {
        Self((seed as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15))
    }

    pub fn word(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    pub fn below(&mut self, count: usize) -> usize {
        ((u128::from(self.word()) * count as u128) >> 64) as usize
    }

    pub fn pick<T: Copy>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())]
    }

    /// In `0..1 << log_max`, where each order of magnitude is as likely.
    pub fn len(&mut self, log_max: usize) -> usize {
        let log = self.below(log_max + 1);
        self.below(1 << log)
    }

    pub fn append(&mut self, out: &mut Vec<u8>, len: usize) {
        let end = out.len() + len;
        out.reserve(len + 8);
        while out.len() < end {
            out.extend_from_slice(&self.word().to_le_bytes());
        }
        out.truncate(end);
    }
}

/// Changes what functions find in variables that they do not initialize.
#[inline(never)]
pub fn fill_stack(byte: u8) {
    std::hint::black_box(&mut [byte; 32 << 10]);
}

/// Zeros at a given address, which take no memory until they are written. What is around their pages faults.
pub struct Sparse(Range<usize>);

impl Sparse {
    /// All of them further up, by the same amount, if there is something in the way.
    pub fn near(all: &[Range<usize>]) -> Vec<Self> {
        let moved = |by| {
            all.iter()
                .map(|it| Self::at(it.start + by..it.end + by))
                .collect()
        };
        [0, 5 << 36, 11 << 36, 1 << 45]
            .into_iter()
            .find_map(moved)
            .unwrap()
    }

    fn at(addresses: Range<usize>) -> Option<Self> {
        let (this, access) = (
            ManuallyDrop::new(Self(addresses)),
            libc::PROT_READ | libc::PROT_WRITE,
        );
        let flags = libc::MAP_PRIVATE
            | libc::MAP_ANONYMOUS
            | libc::MAP_NORESERVE
            | libc::MAP_FIXED_NOREPLACE;
        // SAFETY: it replaces nothing.
        let start = unsafe {
            libc::mmap(
                this.pages().start as _,
                this.pages().len(),
                access,
                flags,
                -1,
                0,
            )
        };
        (start as usize == this.pages().start).then(|| ManuallyDrop::into_inner(this))
    }

    fn pages(&self) -> Range<usize> {
        self.0.start / 4096 * 4096..self.0.end.max(self.0.start + 1).next_multiple_of(4096)
    }

    pub fn bytes(&mut self) -> &mut [u8] {
        // SAFETY: they are mapped.
        unsafe { std::slice::from_raw_parts_mut(self.0.start as _, self.0.len()) }
    }
}

impl Drop for Sparse {
    fn drop(&mut self) {
        // SAFETY: what it mapped.
        unsafe { libc::munmap(self.pages().start as _, self.pages().len()) };
    }
}

/// Twice while the copy of `input` changes. If it does so in the same way, what memory held must make no difference.
pub fn race_twice(input: &[u8], plan: u64, mut run: impl FnMut(&[u8]) -> u64) {
    let mut copy = crate::exact(input);
    let [first, second] = [0, 0xA5].map(|garbage| {
        copy.copy_from_slice(input);
        fill_new_memory(garbage, 1 << 20);
        place_new_memory_in_a_row();
        fill_stack(garbage);
        race::plan(plan);
        race::while_changing(&*copy, || run(&copy))
    });
    assert!(first == second || !cfg!(racing_loads));
}
