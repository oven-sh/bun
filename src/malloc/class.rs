//! Size classes.

pub(crate) const SLICE_SHIFT: usize = 16;
/// What an arena hands out, and the length of a slab.
pub(crate) const SLICE: usize = 1 << SLICE_SHIFT;
/// A slab is brought into use, and given back to the system, in units of this.
pub(crate) const UNIT: usize = 4096;

pub(crate) const MAX_SLAB_BLOCK: usize = 16 << 10;
pub(crate) const MAX_RUN_BLOCK: usize = 512 << 10;

pub(crate) const SLAB_CLASSES: usize = 39;
pub(crate) const RUN_CLASSES: usize = 3;
/// In place of those, for a typed heap: pages of runs of one length.
pub(crate) const FIXED_CLASSES: usize = if cfg!(bun_hardened_malloc) { 20 } else { 0 };
const FIRST_FIXED: usize = SLAB_CLASSES + RUN_CLASSES;
const FIXED_LENGTHS: [u8; 8] = [5, 6, 7, 8, 10, 12, 14, 16];
/// The classes with a cursor. A set of them is a `u64`.
pub(crate) const CLASSES: usize = FIRST_FIXED + FIXED_CLASSES;
/// The length of an array that the fast path indexes, with a mask in place of a bounds check.
pub(crate) const PADDED_CLASSES: usize = 64;
/// The class of a page that is one block.
pub(crate) const HUGE: usize = CLASSES;
const _: () = assert!(CLASSES < 64);

#[derive(Clone, Copy)]
pub(crate) struct Slab {
    size: u16,
    count: u16,
    /// See [`divide`].
    pub(crate) reciprocal: u32,
}

impl Slab {
    #[inline(always)]
    pub(crate) const fn size(self) -> usize {
        self.size as usize
    }

    #[inline(always)]
    pub(crate) fn count(self) -> usize {
        self.count as usize
    }

    #[inline(always)]
    pub(crate) fn block_at(self, offset: usize) -> usize {
        (offset * self.reciprocal as usize) >> 32
    }

    /// Includes a bit for the space behind the last block, which is never set.
    #[inline(always)]
    pub(crate) fn words(self) -> usize {
        self.block_at(SLICE - 1) / 64 + 1
    }
}

/// `offset / size` if there is no remainder, with one multiplication (Lemire et al., arXiv:1902.01961).
#[inline(always)]
pub(crate) fn divide(offset: u16, reciprocal: u32) -> Option<u16> {
    let product = u64::from(offset) * u64::from(reciprocal);
    ((product as u32) < reciprocal).then_some((product >> 32) as u16)
}

pub(crate) static SLABS: [Slab; SLAB_CLASSES] = {
    let mut slabs = [Slab {
        size: 0,
        count: 0,
        reciprocal: 0,
    }; SLAB_CLASSES];
    let (mut class, mut size) = (0, 8usize);
    while class < SLAB_CLASSES {
        slabs[class] = Slab {
            size: size as u16,
            count: (SLICE / size) as u16,
            reciprocal: (1usize << 32).div_ceil(size) as u32,
        };
        size += match size {
            8 => 8,
            16..128 => 16,
            // A buffer of 4 or 8 KiB and a header.
            4096..5120 => 512,
            8192..10240 => 1024,
            _ => (1 << size.ilog2()) / 4,
        };
        class += 1;
    }
    assert!(slabs[SLAB_CLASSES - 1].size() == MAX_SLAB_BLOCK);
    slabs
};

/// Times the size of a cursor, which saves the fast path a shift.
static CLASS_OF_WORDS: [u16; MAX_SLAB_BLOCK / 8 + 1] = {
    let mut table = [0; MAX_SLAB_BLOCK / 8 + 1];
    let (mut words, mut class) = (0, 0);
    while words < table.len() {
        if words * 8 > SLABS[class].size() {
            class += 1;
        }
        table[words] = class as u16 * 64;
        words += 1;
    }
    table
};

#[inline(always)]
pub(crate) fn slab_class(size: usize) -> Option<usize> {
    (size <= MAX_SLAB_BLOCK).then(|| CLASS_OF_WORDS[(size + 7) >> 3] as usize / 64 % PADDED_CLASSES)
}

/// A page of this run class has up to 64 units of `1 << unit_shift` bytes.
#[inline(always)]
pub(crate) fn unit_shift(class: usize) -> usize {
    let run_class = match fixed_index(class) {
        Some(index) => index / FIXED_LENGTHS.len(),
        None => class - SLAB_CLASSES,
    };
    12 + 2 * run_class
}

#[inline(always)]
pub(crate) fn fixed_index(class: usize) -> Option<usize> {
    (cfg!(bun_hardened_malloc) && (FIRST_FIXED..CLASSES).contains(&class))
        .then(|| class - FIRST_FIXED)
}

/// How many units each block of the class has, if they all have the same number.
#[inline(always)]
pub(crate) fn fixed_length(class: usize) -> Option<usize> {
    Some(FIXED_LENGTHS[fixed_index(class)? % FIXED_LENGTHS.len()].into())
}

/// `of`, for a heap in which no two sizes share a page.
#[inline]
pub(crate) fn of_typed(size: usize, align: usize) -> usize {
    let class = of(size, align);
    if !(SLAB_CLASSES..FIRST_FIXED).contains(&class) {
        return class;
    }
    // Blocks of one length start at multiples of it, so alignment needs no larger unit.
    let size = round_up(size, align);
    let class = of(size, 1);
    let length = size.div_ceil(1 << unit_shift(class));
    let lengths = FIXED_LENGTHS
        .iter()
        .take_while(|&&it| usize::from(it) < length);
    FIRST_FIXED + (class - SLAB_CLASSES) * FIXED_LENGTHS.len() + lengths.count()
}

/// The class of a multiple of `align` has blocks that are all aligned to it.
#[inline(always)]
pub(crate) fn round_up(size: usize, align: usize) -> usize {
    match align {
        1 => size,
        _ => (size.saturating_sub(1) | (align - 1)) + 1,
    }
}

/// The first class whose blocks hold `size` bytes and are all aligned to `align`, a power of two.
#[inline]
pub(crate) fn of(size: usize, align: usize) -> usize {
    if size > MAX_RUN_BLOCK || align > SLICE {
        return HUGE;
    }
    let size = round_up(size, align);
    match slab_class(size) {
        Some(class) => class,
        None if size <= 64 << 10 && align <= 4 << 10 => SLAB_CLASSES,
        None if size <= 256 << 10 && align <= 16 << 10 => SLAB_CLASSES + 1,
        None => SLAB_CLASSES + 2,
    }
}

/// How many bytes an allocation of `size` bytes gets, at least.
pub(crate) fn good_size(size: usize) -> usize {
    match of(size, 1) {
        class @ ..SLAB_CLASSES => SLABS[class].size(),
        HUGE => size.checked_next_multiple_of(UNIT).unwrap_or(size),
        class => size.next_multiple_of(1 << unit_shift(class)),
    }
}

#[cfg(all(test, not(miri)))]
mod tests {
    use super::*;

    #[test]
    fn probe_of_the_cargo_test_annotations() {
        panic!("the probe fails on purpose: `backticks`, <angle brackets> & an ampersand");
    }

    #[test]
    fn division_is_exact_for_every_offset() {
        for slab in SLABS {
            for offset in 0..SLICE {
                let quotient = offset / slab.size();
                let exact = offset
                    .is_multiple_of(slab.size())
                    .then_some(quotient as u16);
                assert_eq!(divide(offset as u16, slab.reciprocal), exact);
                assert_eq!(slab.block_at(offset), quotient);
            }
        }
    }

    #[test]
    fn every_class_has_the_size_and_alignment_asked_for() {
        for align in (0..=SLICE_SHIFT).map(|shift| 1 << shift) {
            for size in 0..=MAX_RUN_BLOCK {
                let class = of(size, align);
                let stride = match SLABS.get(class) {
                    Some(slab) => slab.size(),
                    None => 1 << unit_shift(class),
                };
                assert!(stride.is_multiple_of(align), "{size} {align}");
                assert!(size <= stride * if class < SLAB_CLASSES { 1 } else { 16 });
            }
        }
    }
}
