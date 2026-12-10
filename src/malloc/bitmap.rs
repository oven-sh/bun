//! The words in which a page keeps the state of its blocks.

use core::sync::atomic::{AtomicU8, AtomicU64, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::class::{HUGE, SLAB_CLASSES, SLABS};
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::{bits, os};

/// How far a word of blocks freed by other threads is from its word of live blocks. That half is rarely resident.
pub(crate) const REMOTE: usize = 4096;
pub(crate) const ORDERS: usize = 5;
/// In words. Whole pairs of cache lines, which a prefetcher takes together.
const LENGTHS: [usize; ORDERS] = [16, 32, 48, 80, 144];

/// A view into a chunk that any `u16` block index stays inside of. A page only uses its first few words.
pub(crate) type Words = [AtomicU64; REMOTE + (1 << 16) / 64];
/// `Page::countdown` and `Page::resident`, and then the words.
pub(crate) type Bitmap = [AtomicU64; 2 + size_of::<Words>() / 8];

pub(crate) static EMPTY: Bitmap = [const { AtomicU64::new(0) }; _];

/// New bitmaps are cut from one of these.
const PIECE: usize = 4096 / size_of::<u64>();

/// Starts at a multiple of `REMOTE` words, so that an address in the first half leads to it through `CHUNKS`.
#[repr(C)]
struct Chunk([AtomicU64; REMOTE + size_of::<Bitmap>() / 8]);
impl Record for Chunk {}

/// Which pieces of a chunk the system can have back.
struct Usage {
    chunk: Link<Chunk>,
    next: Link<Usage>,
    /// How many bitmaps of each piece are not on a shelf.
    counts: [AtomicU8; REMOTE / PIECE],
    /// A bit for each piece whose count fell to 0 since the last purge. While there are any, this is on `IDLE`.
    emptied: AtomicU8,
    next_idle: Link<Usage>,
}
/// Together, since one next to each chunk would keep a system page resident for each.
type Usages = [Usage; 64];
impl Record for Usages {}

static CHUNKS: [Link<Usage>; 509] = [const { Link::none() }; _];
static IDLE: Link<Usage> = Link::none();

fn chunk_number(words: &[AtomicU64]) -> usize {
    words.as_ptr().addr() / size_of::<u64>() / REMOTE
}

fn add_chunk() -> Option<&'static Chunk> {
    static USAGES: Link<Usages> = Link::none();
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    if USAGES.get().is_none_or(|it| NEXT.get() == it.len()) {
        USAGES.set(Some(meta::zeroed()?));
        NEXT.set(0);
    }
    let align = os::page_size().max(REMOTE * size_of::<u64>());
    let chunk: &Chunk = meta::zeroed_slice(1, align)?.first()?;
    let usage = &USAGES.get()?[NEXT.get()];
    NEXT.set(NEXT.get() + 1);
    let bucket = &CHUNKS[chunk_number(&chunk.0) % CHUNKS.len()];
    usage.chunk.set(Some(chunk));
    usage.next.set(bucket.get());
    bucket.set(Some(usage));
    Some(chunk)
}

/// The caller has the lock.
fn count_use(bitmap: &Bitmap, change: i8) {
    let number = chunk_number(bitmap);
    let mut chain = core::iter::successors(CHUNKS[number % CHUNKS.len()].get(), |it| it.next.get());
    let usage = chain.find(|it| {
        it.chunk
            .get()
            .is_some_and(|it| chunk_number(&it.0) == number)
    });
    let usage = usage.expect("a bitmap is in a chunk");
    let piece = bitmap.as_ptr().addr() / size_of::<u64>() % REMOTE / PIECE;
    let count = usage.counts[piece].get().wrapping_add_signed(change);
    usage.counts[piece].set(count);
    if count == 0 {
        if usage.emptied.get() == 0 {
            usage.next_idle.set(IDLE.get());
            IDLE.set(Some(usage));
        }
        usage.emptied.set(usage.emptied.get() | (1 << piece));
    }
}

/// Gives the system the pages in which every bitmap is on a shelf.
pub(crate) fn purge() {
    let pieces = REMOTE.min(os::page_size() / size_of::<u64>()) / PIECE;
    while IDLE.get().is_some() {
        let _guard = LOCK.lock();
        let Some((usage, Some(chunk))) = IDLE.get().map(|it| (it, it.chunk.get())) else {
            return;
        };
        IDLE.set(usage.next_idle.get());
        let is_unused = |&piece: &usize| usage.counts[piece].get() == 0;
        let unused = (0..usage.counts.len())
            .filter(is_unused)
            .map(|it| 1 << it)
            .sum();
        for run in bits::runs(bits::whole_groups(unused, pieces)) {
            if run.len() == usage.counts.len() {
                // A system page of 64 KiB has both halves.
                meta::discard(&chunk.0[..2 * REMOTE]);
            } else if bits::range(run.start, run.end) & u64::from(usage.emptied.get()) != 0 {
                for half in [0, REMOTE] {
                    meta::discard(&chunk.0[half + run.start * PIECE..half + run.end * PIECE]);
                }
            }
        }
        usage.emptied.set(0);
    }
}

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
    static ORDER_OF_CLASS: [u8; HUGE + 1] = {
        let (mut orders, mut class) = ([0; _], 0);
        while class <= HUGE {
            let words = match class {
                ..SLAB_CLASSES => SLABS[class].words(),
                _ => 8,
            };
            while LENGTHS[orders[class] as usize] < 2 + words {
                orders[class] += 1;
            }
            class += 1;
        }
        orders
    };
    ORDER_OF_CLASS[class]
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
    #[inline(never)]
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
        let (mut start, words) = (self.next_word.get(), LENGTHS[order as usize]);
        if start + words > start.next_multiple_of(PIECE) {
            if CHUNK_USED.get() == REMOTE {
                CHUNK.set(Some(add_chunk()?));
                CHUNK_USED.set(0);
            }
            start = CHUNK_USED.get();
            CHUNK_USED.set(start + PIECE);
            self.chunk.set(CHUNK.get());
        }
        self.next_word.set(start + words);
        (self.chunk.get()?.0[start..].first_chunk()).inspect(|it| count_use(it, 1))
    }

    #[inline(never)]
    pub(crate) fn put(&self, bitmap: &'static Bitmap, order: u8) {
        let (count, slots) = (&self.counts[order as usize], &self.bitmaps[order as usize]);
        if count.get() as usize == slots.len() {
            let _guard = LOCK.lock();
            let surplus = slots[TRADED..].iter().filter_map(Link::get_relaxed);
            surplus.for_each(|bitmap| _ = shelve(bitmap, order));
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
            return shelf.bitmaps[last].get().inspect(|it| count_use(it, 1));
        }
        top.set(Some(shelf.below.get()?));
    }
}

/// False if there is no memory for a shelf.
pub(crate) fn give_back(bitmap: &'static Bitmap, order: u8) -> bool {
    let _guard = LOCK.lock();
    shelve(bitmap, order)
}

fn shelve(bitmap: &'static Bitmap, order: u8) -> bool {
    let top = &SHELVES[order as usize];
    let shelf = match top.get() {
        Some(shelf) if shelf.count.get() < shelf.bitmaps.len() => shelf,
        full => {
            let Some(shelf) = full.and_then(|it| it.above.get()).or_else(meta::zeroed) else {
                return false;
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
    count_use(bitmap, -1);
    true
}
