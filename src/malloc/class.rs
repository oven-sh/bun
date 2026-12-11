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
/// The classes with a cursor. A set of them is a `u64`.
pub(crate) const CLASSES: usize = SLAB_CLASSES + RUN_CLASSES;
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
    pub(crate) const fn block_at(self, offset: usize) -> usize {
        (offset * self.reciprocal as usize) >> 32
    }

    /// Includes a bit for the space behind the last block, which is never set.
    #[inline(always)]
    pub(crate) const fn words(self) -> usize {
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

macro_rules! slab_classes {
    ($($name:ident)*) => {
        enum SlabClass { $($name,)* }

        /// A class times the size of a cursor, which saves the fast path a shift. The enum's range saves a bounds check.
        #[derive(Clone, Copy)]
        #[repr(u16)]
        enum ScaledClass { $($name = SlabClass::$name as u16 * 64,)* }

        const SCALED_CLASSES: [ScaledClass; SLAB_CLASSES] = [$(ScaledClass::$name,)*];
    };
}

slab_classes! {
    C0 C1 C2 C3 C4 C5 C6 C7 C8 C9 C10 C11 C12 C13 C14 C15 C16 C17 C18 C19
    C20 C21 C22 C23 C24 C25 C26 C27 C28 C29 C30 C31 C32 C33 C34 C35 C36 C37 C38
}

static CLASS_OF_WORDS: [ScaledClass; MAX_SLAB_BLOCK / 8 + 1] = {
    let mut table = [ScaledClass::C0; _];
    let (mut words, mut class) = (0, 0);
    while words < table.len() {
        if words * 8 > SLABS[class].size() {
            class += 1;
        }
        table[words] = SCALED_CLASSES[class];
        words += 1;
    }
    table
};

#[inline(always)]
pub(crate) fn slab_class(size: usize) -> Option<usize> {
    (size <= MAX_SLAB_BLOCK).then(|| CLASS_OF_WORDS[(size + 7) >> 3] as usize / 64)
}

/// A page of this run class has up to 64 units of `1 << unit_shift` bytes.
#[inline(always)]
pub(crate) fn unit_shift(class: usize) -> usize {
    12 + 2 * (class - SLAB_CLASSES)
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
