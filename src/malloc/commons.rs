//! How hardened builds share slabs: the threads take turns at being one that does not exist.
//!
//! To adopt an orphan for each block would start the random order anew, and hand out the block that was just freed. It
//! would also take a shard, which is two system pages, in each of dozens of permanent heaps.

use core::sync::atomic::AtomicU16;

use crate::cell::{Link, Plain};
use crate::heap::{Heap, MAIN, PASSING, RECENT};
use crate::lock::Lock;
use crate::shard::{Block, CACHE_LINE};
use crate::thread::{THREADS, Thread};
use crate::{domain, orphans, os, scavenger, sweep};

pub(crate) const ENABLED: bool = cfg!(bun_hardened) || domain::ENABLED;
/// Of all sizes together.
pub(crate) const BLOCKS_PER_HEAP: u16 = 512;
/// Even a block with pages of its own would cost the thread a shard.
const LARGEST_BLOCK: usize = 4 << 20;

/// Taken before any other.
static LOCK: Lock = Lock::new();
/// Parked between turns, so that the scavenger sweeps it.
static RECORD: Link<Thread> = Link::none();

/// How many more blocks a thread gets from here in each permanent heap.
pub(crate) struct Allowance([AtomicU16; RECENT - PASSING]);

impl Allowance {
    pub(crate) fn set(&self, blocks: u16) {
        self.0.iter().for_each(|it| it.set(blocks));
    }

    pub(crate) fn take(&self, heap: &Heap, size: usize, align: usize) -> bool {
        let left = self.0.get(heap.slot.get().wrapping_sub(PASSING));
        let left = left.filter(|it| it.get() != 0 && size.max(align) <= LARGEST_BLOCK);
        left.inspect(|it| it.set(it.get() - 1)).is_some()
    }
}

fn start() -> Option<&'static Thread> {
    let record = THREADS.take()?;
    record.number.set(orphans::new_thread_number());
    record.attach(&record.main, &MAIN);
    RECORD.set(Some(record));
    Some(record)
}

#[cold]
#[inline(never)]
pub(crate) fn allocate(
    heap: &'static Heap,
    size: usize,
    align: usize,
    zero: bool,
) -> Option<Block> {
    // The neighbors are other threads'.
    let align = match heap.typed.get() {
        // Padding would give one address to blocks of several sizes.
        Some(_) => align,
        // Like an ArrayBuffer, it is for writing to. A core fetches lines in pairs.
        None if zero => align.max(2 * CACHE_LINE),
        // A new VM has over a hundred short strings, which it only reads.
        None if size < 16 && !heap.is_main() => align,
        None => align.max(CACHE_LINE),
    };
    let _guard = LOCK.lock();
    let record = RECORD.get().or_else(start)?;
    take_turn(record, || heap.shard(record)?.allocate(size, align, zero))
}

/// For a thread that has a record and cannot count on the scavenger. It does not wait for a turn.
pub(crate) fn sweep() {
    if ENABLED
        && let Some(_guard) = LOCK.try_lock()
        && let Some(record) = RECORD.get()
    {
        take_turn(record, || sweep::run(record, false, &|| false));
    }
}

/// The caller has the lock.
fn take_turn<T>(record: &'static Thread, body: impl FnOnce() -> T) -> T {
    let me = os::tls::get();
    scavenger::while_unparked(record, || {
        // The crash handler has to recognize the locks that this thread holds.
        record.record_number.set(me.record_number.get());
        os::tls::set(record);
        record.read_inbox();
        let result = body();
        os::tls::set(me);
        result
    })
}

/// The record may be in the middle of a turn, so it is left behind like those of the other threads.
#[cfg(unix)]
pub(crate) fn did_fork() {
    RECORD.set(None);
    LOCK.unlock();
}
