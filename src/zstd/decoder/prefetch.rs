//! Each row of a table tells which is next, so without a prefetch, those that are out of the caches come one by one.

use core::cell::Cell;
use core::hint::{Locality, prefetch_read};
use core::ops::Range;

use bun_highway::unzstd::HuffmanTable;

use crate::sequences::SequenceTables;

/// Fewer take so few rows that it is quicker to wait for each than for the whole table.
const LITERALS_MIN: usize = 16;
const SEQUENCES_MIN: usize = 6;
/// So many tables are taken to stay in the caches, where a prefetch only costs time.
const RECENT_COUNT: usize = 32;
const CACHE_LINE_LEN: usize = 64;

/// In bytes: the fields behind the pairs, which a dictionary does not have, and the rows for codes of up to 11 bits.
const HUFFMAN_PARTS: [Range<usize>; 2] = [16 << 10..size_of::<HuffmanTable>(), 0..4 << 10];
/// The same for the rows, by [`CodeKind`](crate::format::CodeKind).
const SEQUENCE_PARTS: [Range<usize>; 3] = [0..4 << 10, 8 << 10..10 << 10, 4 << 10..8 << 10];
const _: () = assert!(
    size_of::<HuffmanTable>() >> 10 == 16 && size_of::<SequenceTables>() >> 10 == 12,
    "the parts have moved"
);

/// Returns whether `id` is none of the last that were cold on this thread. It is one of them afterwards.
#[inline]
fn is_cold(id: u32) -> bool {
    thread_local! {
        static RECENT: [Cell<u32>; RECENT_COUNT] = const { [const { Cell::new(0) }; _] };
        static OLDEST: Cell<usize> = const { Cell::new(0) };
    }
    RECENT.with(|recent| {
        // Unlike `all()`, it gets vectorized.
        let is_cold = recent.iter().fold(true, |all, it| all & (it.get() != id));
        if is_cold && let Some(oldest) = recent.get(OLDEST.get()) {
            oldest.set(id);
            OLDEST.set((OLDEST.get() + 1) % RECENT_COUNT);
        }
        is_cold
    })
}

/// A new table at the address of a recent one counts as warm: it has just been written.
fn id_of<T>(table: &T) -> u32 {
    (core::ptr::from_ref(table).addr() / CACHE_LINE_LEN) as u32
}

#[cold]
#[inline(never)]
fn prefetch<T>(table: &T, part: &Range<usize>) {
    let start = core::ptr::from_ref(table).cast::<u8>();
    for line in part.clone().step_by(CACHE_LINE_LEN) {
        prefetch_read(start.wrapping_add(line), Locality::L1);
    }
}

/// That of a dictionary, for `count` literals.
pub(crate) fn prefetch_huffman_table(table: &HuffmanTable, count: usize) {
    if count >= LITERALS_MIN && is_cold(id_of(table)) {
        for part in &HUFFMAN_PARTS {
            prefetch(table, part);
        }
    }
}

/// Those of a dictionary that `are_used` for `count` sequences.
pub(crate) fn prefetch_sequence_tables(
    tables: &SequenceTables,
    are_used: impl Iterator<Item = bool>,
    count: usize,
) {
    if count >= SEQUENCES_MIN && is_cold(id_of(tables)) {
        for (part, is_used) in SEQUENCE_PARTS.iter().zip(are_used) {
            if is_used {
                prefetch(tables, part);
            }
        }
    }
}

#[test]
fn a_table_is_cold_at_first_and_after_many_others() {
    let count = RECENT_COUNT as u32;
    assert!((1..=count).all(is_cold));
    assert!(!(1..=count).any(is_cold));
    assert!(is_cold(count + 1));
    assert!(!(2..=count + 1).any(is_cold));
    assert!(is_cold(1));
}
