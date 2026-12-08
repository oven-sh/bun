//! The words in which a page keeps the state of its blocks.

use core::sync::atomic::{AtomicU8, AtomicU64, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::class::SLABS;
use crate::lock::Lock;
use crate::meta::{self, Record};

/// How far a word of blocks freed by other threads is from its word of live blocks. That half is rarely resident.
pub(crate) const REMOTE: usize = 4096;
pub(crate) const ORDERS: usize = 5;
/// In words. Whole pairs of cache lines, which a prefetcher takes together.
const LENGTHS: [usize; ORDERS] = [16, 32, 48, 80, 144];

/// A view into a chunk that any `u16` block index stays inside of. A page only uses its first few words.
pub(crate) type Words = [AtomicU64; REMOTE + (1 << 16) / 64];
/// `Page::countdown` and `Page::resident`, and then the words.
pub(crate) type Bitmap = [AtomicU64; 2 + size_of::<Words>() / 8];

#[repr(C, align(64))]
struct Chunk([AtomicU64; REMOTE + size_of::<Bitmap>() / 8]);
impl Record for Chunk {}

/// A stack of unused bitmaps of one length.
struct Shelf {
    below: Link<Shelf>,
    above: Link<Shelf>,
    count: AtomicUsize,
    bitmaps: [Link<Bitmap>; 61],
}
impl Record for Shelf {}

pub(crate) static LOCK: Lock = Lock::new();
static CHUNK: Link<Chunk> = Link::none();
static CHUNK_USED: AtomicUsize = AtomicUsize::new(REMOTE);
static SHELVES: [Link<Shelf>; ORDERS] = [const { Link::none() }; ORDERS];

#[inline]
pub(crate) fn order_for(class: usize) -> u8 {
    let needed = 2 + SLABS.get(class).map_or(8, |slab| slab.words());
    LENGTHS.iter().filter(|&&length| length < needed).count() as u8
}

/// A thread's unused bitmaps, which it trades with the shelves several at a time.
pub(crate) struct Stash {
    counts: [AtomicU8; ORDERS],
    /// New bitmaps come from a system page of the thread's own: a prefetcher takes the lines near the ones it sees.
    chunk: Link<Chunk>,
    next_word: AtomicUsize,
    bitmaps: [[Link<Bitmap>; 2 * TRADED]; ORDERS],
}

const TRADED: usize = 8;

impl Stash {
    /// All zeros.
    pub(crate) fn take(&self, order: u8) -> Option<&'static Bitmap> {
        let (count, slots) = (&self.counts[order as usize], &self.bitmaps[order as usize]);
        if count.get() == 0 {
            let _guard = LOCK.lock();
            for (slot, bitmap) in slots[..TRADED]
                .iter()
                .zip(core::iter::from_fn(|| unshelve(order)))
            {
                slot.set_relaxed(Some(bitmap));
                count.set(count.get() + 1);
            }
            if count.get() == 0 {
                return self.carve(order);
            }
        }
        count.set(count.get() - 1);
        slots[count.get() as usize].get_relaxed()
    }

    fn carve(&self, order: u8) -> Option<&'static Bitmap> {
        const PIECE: usize = 4096 / size_of::<u64>();
        let (mut start, words) = (self.next_word.get(), LENGTHS[order as usize]);
        if start + words > start.next_multiple_of(PIECE) {
            if CHUNK_USED.get() == REMOTE {
                CHUNK.set(Some(meta::zeroed()?));
                CHUNK_USED.set(0);
            }
            start = CHUNK_USED.get();
            CHUNK_USED.set(start + PIECE);
            self.chunk.set(CHUNK.get());
        }
        self.next_word.set(start + words);
        self.chunk.get()?.0[start..].first_chunk()
    }

    pub(crate) fn put(&self, bitmap: &'static Bitmap, order: u8) {
        let (count, slots) = (&self.counts[order as usize], &self.bitmaps[order as usize]);
        if count.get() as usize == slots.len() {
            let _guard = LOCK.lock();
            let surplus = slots[TRADED..].iter().filter_map(Link::get_relaxed);
            surplus.for_each(|bitmap| shelve(bitmap, order));
            count.set(TRADED as u8);
        }
        slots[count.get() as usize].set_relaxed(Some(bitmap));
        count.set(count.get() + 1);
    }
}

fn unshelve(order: u8) -> Option<&'static Bitmap> {
    let top = &SHELVES[order as usize];
    loop {
        let shelf = top.get()?;
        if let Some(last) = shelf.count.get().checked_sub(1) {
            shelf.count.set(last);
            return shelf.bitmaps[last].get();
        }
        top.set(Some(shelf.below.get()?));
    }
}

fn shelve(bitmap: &'static Bitmap, order: u8) {
    let top = &SHELVES[order as usize];
    let shelf = match top.get() {
        Some(shelf) if shelf.count.get() < shelf.bitmaps.len() => shelf,
        full => {
            let Some(shelf) = full.and_then(|it| it.above.get()).or_else(meta::zeroed) else {
                return;
            };
            if let Some(full) = full {
                full.above.set(Some(shelf));
            }
            shelf.below.set(full);
            top.set(Some(shelf));
            shelf
        }
    };
    shelf.bitmaps[shelf.count.get()].set(Some(bitmap));
    shelf.count.set(shelf.count.get() + 1);
}
