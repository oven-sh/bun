//! The records of heaps. Unlike a `Pool`, this keeps nothing in the unused ones, so the system can have them back.

use core::sync::atomic::AtomicU64;

use crate::cell::{Link, Plain};
use crate::heap::Heap;
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::shard::Shard;
use crate::{bits, scavenger};

const LENGTH: usize = 16;
const ALL: u64 = bits::below(LENGTH);

#[repr(C)]
pub(crate) struct Batch {
    /// A bit for each record.
    used: AtomicU64,
    unpurged: AtomicU64,
    older: Link<Batch>,
    next_with_room: Link<Batch>,
    heaps: [Heap; LENGTH],
}

impl Record for Batch {}

/// A purge zeroes a record's locks too, so this comes before those of a heap that may be destroyed.
pub(crate) static LOCK: Lock = Lock::new();
static NEWEST: Link<Batch> = Link::none();
static WITH_ROOM: Link<Batch> = Link::none();
/// Has the statistics of the purged records.
pub(crate) static TOTALS: Shard = Shard::ZERO;

pub(crate) fn take() -> Option<&'static Heap> {
    let _guard = LOCK.lock();
    if WITH_ROOM.get().is_none() {
        let batch: &Batch = meta::zeroed()?;
        batch.older.set(NEWEST.get());
        NEWEST.set(Some(batch));
        WITH_ROOM.set(Some(batch));
    }
    let batch = WITH_ROOM.get()?;
    let index = bits::first(!batch.used.get())?;
    if batch.unpurged.get() & (1 << index) == 0 {
        meta::reuse(&batch.heaps[index]);
    }
    batch.used.set(batch.used.get() | (1 << index));
    batch.unpurged.set(batch.unpurged.get() | (1 << index));
    if batch.used.get() == ALL {
        WITH_ROOM.set(batch.next_with_room.get());
    }
    batch.heaps[index].batch.set(Some(batch));
    Some(&batch.heaps[index])
}

pub(crate) fn put(heap: &Heap) {
    let place = |batch: &'static Batch| Some((batch, batch.heaps.element_offset(heap)?));
    let (batch, index) = (heap.batch.get().and_then(place)).expect("a heap is in a batch");
    let _guard = LOCK.lock();
    if batch.used.get() == ALL {
        batch.next_with_room.set(WITH_ROOM.get());
        WITH_ROOM.set(Some(batch));
    }
    batch.used.set(batch.used.get() & !(1 << index));
    scavenger::schedule_purge();
}

/// In use or not. The caller has the lock.
pub(crate) fn unpurged() -> impl Iterator<Item = &'static Heap> {
    core::iter::successors(NEWEST.get(), |it| it.older.get())
        .flat_map(|it| bits::ones(it.unpurged.get()).map(|index| &it.heaps[index]))
}

pub(crate) fn purge() {
    // A thread that frees may purge, with locks held that come after this one.
    let Some(_guard) = LOCK.try_lock() else {
        return scavenger::schedule_purge();
    };
    for batch in core::iter::successors(WITH_ROOM.get(), |it| it.next_with_room.get()) {
        let unused = ALL & !batch.used.get();
        let due = unused & batch.unpurged.get();
        bits::ones(due).for_each(|index| batch.heaps[index].first.move_totals_to(&TOTALS));
        for run in bits::runs(unused).filter(|it| bits::range(it.start, it.end) & due != 0) {
            meta::discard(&batch.heaps[run]);
        }
        batch.unpurged.set(batch.used.get());
    }
}
