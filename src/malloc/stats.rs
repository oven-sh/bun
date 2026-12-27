//! Statistics. What is in use is counted from the bitmaps when someone asks, so allocating and freeing count nothing.

use core::fmt::{self, Write};
use core::sync::atomic::Ordering::Relaxed;
use core::sync::atomic::{AtomicU64, AtomicUsize};

use crate::cell::Plain;
use crate::class::{self, HUGE, MAX_RUN_BLOCK, SLAB_CLASSES, SLABS, SLICE};
use crate::page::Area;
use crate::{arena, bits, heap, heap_pool, map, os};

/// The version of mimalloc whose interface this crate has.
const VERSION: usize = 30600;

pub(crate) struct Gauge {
    total: AtomicUsize,
    removed: AtomicUsize,
    peak: AtomicUsize,
}

impl Gauge {
    const fn new() -> Gauge {
        Gauge {
            total: AtomicUsize::new(0),
            removed: AtomicUsize::new(0),
            peak: AtomicUsize::new(0),
        }
    }

    #[inline]
    pub(crate) fn add(&self, amount: usize) {
        if amount != 0 {
            let current =
                (self.total.fetch_add(amount, Relaxed) + amount).saturating_sub(self.removed.get());
            self.peak.set(self.peak.get().max(current));
        }
    }

    #[inline]
    pub(crate) fn sub(&self, amount: usize) {
        if amount != 0 {
            self.removed.fetch_add(amount, Relaxed);
        }
    }

    pub(crate) fn current(&self) -> usize {
        self.total.get().saturating_sub(self.removed.get())
    }

    fn read(&self) -> Count {
        Count {
            total: self.total.get(),
            peak: self.peak.get(),
            current: self.current(),
        }
    }
}

pub(crate) static STARTED_AT: AtomicU64 = AtomicU64::new(0);
pub(crate) static RESERVED: Gauge = Gauge::new();
/// In use, or free and not yet purged.
pub(crate) static COMMITTED: Gauge = Gauge::new();
pub(crate) static THREADS: Gauge = Gauge::new();
pub(crate) static COMMIT_CALLS: AtomicUsize = AtomicUsize::new(0);
pub(crate) static ARENA_PURGES: AtomicUsize = AtomicUsize::new(0);
pub(crate) static GUARDED_BLOCKS: AtomicUsize = AtomicUsize::new(0);
static MAP_CALLS: AtomicUsize = AtomicUsize::new(0);
static PURGE_CALLS: AtomicUsize = AtomicUsize::new(0);
static PURGED: AtomicUsize = AtomicUsize::new(0);

pub(crate) fn did_map(size: usize) {
    MAP_CALLS.fetch_add(1, Relaxed);
    RESERVED.add(size);
}

pub(crate) fn did_purge(size: usize) {
    PURGE_CALLS.fetch_add(1, Relaxed);
    PURGED.fetch_add(size, Relaxed);
}

pub(crate) fn elapsed_ms() -> usize {
    (os::now() - STARTED_AT.get()) as usize
}

pub(crate) fn process_info() -> os::ProcessInfo {
    let mut info = os::ProcessInfo {
        commit: COMMITTED.current(),
        peak_commit: COMMITTED.peak.get(),
        ..Default::default()
    };
    os::fill_process_info(&mut info);
    info
}

#[derive(Clone, Copy, Default)]
struct Count {
    total: usize,
    peak: usize,
    current: usize,
}

impl fmt::Display for Count {
    fn fmt(&self, to: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Count {
            total,
            peak,
            current,
        } = self;
        write!(to, r#""total":{total},"peak":{peak},"current":{current}"#)
    }
}

/// The rows of a `Census` after those of the classes.
const NORMAL: usize = HUGE + 1;
const ALL: usize = HUGE + 2;

#[derive(Clone, Copy, Default)]
struct Row {
    blocks: Count,
    bytes: Count,
    pages: Count,
}

struct Census {
    rows: [Row; ALL + 1],
    heaps: Count,
    shards: Count,
    orphans: Count,
}

impl Census {
    /// A peak is the most that any census found.
    fn take() -> Census {
        static PEAKS: [AtomicUsize; 3 * (ALL + 2)] = [const { AtomicUsize::new(0) }; _];
        let mut rows = [Row::default(); ALL + 1];
        let (mut heaps, mut shards, mut orphans) = <(Count, Count, Count)>::default();
        let no_purge = heap_pool::LOCK.lock();
        heaps.total = heap::CREATED.get();
        heaps.current = heap::all().filter(|heap| heap.is_alive.get()).count();
        for shard in heap::all_shards() {
            for (class, row) in rows[..=HUGE].iter_mut().enumerate() {
                let pages = shard.pages_created[class].get() as usize;
                let cursor = (class < HUGE).then(|| shard.cursor(class));
                let blocks = cursor.map_or(pages, |it| {
                    (it.offered.get() as usize).saturating_sub(it.remaining())
                });
                row.pages.total += pages;
                row.blocks.total += blocks;
                row.bytes.total += match SLABS.get(class) {
                    Some(slab) => blocks * slab.size(),
                    None => shard.large_bytes_allocated[class - SLAB_CLASSES].get() as usize,
                };
            }
            shards.current += usize::from(shard.thread.get().is_some());
        }
        drop(no_purge);
        for page in map::pages() {
            let row = &mut rows[page.class()];
            row.pages.current += 1;
            orphans.current += usize::from(page.list().is_of_orphans());
            page.for_each_area(&mut |area| {
                row.blocks.current += area.used;
                row.bytes.current += area.used * area.block_size;
            });
        }
        for (from, to) in (0..HUGE)
            .map(|class| (class, NORMAL))
            .chain([(HUGE, ALL), (NORMAL, ALL)])
        {
            let (
                Row {
                    blocks,
                    bytes,
                    pages,
                },
                to,
            ) = (rows[from], &mut rows[to]);
            for (from, to) in [
                (blocks, &mut to.blocks),
                (bytes, &mut to.bytes),
                (pages, &mut to.pages),
            ] {
                to.total += from.total;
                to.current += from.current;
            }
        }
        let of_rows = rows
            .iter_mut()
            .flat_map(|it| [&mut it.blocks, &mut it.bytes, &mut it.pages]);
        for (count, peak) in of_rows
            .chain([&mut heaps, &mut shards, &mut orphans])
            .zip(&PEAKS)
        {
            count.peak = peak.fetch_max(count.current, Relaxed).max(count.current);
            count.total = count.total.max(count.peak);
        }
        Census {
            rows,
            heaps,
            shards,
            orphans,
        }
    }

    fn counts(&self) -> [(&'static str, Count); 10] {
        [
            ("allocated", self.rows[ALL].bytes),
            ("malloc_normal", self.rows[NORMAL].bytes),
            ("malloc_huge", self.rows[HUGE].bytes),
            ("committed", COMMITTED.read()),
            ("reserved", RESERVED.read()),
            ("pages", self.rows[ALL].pages),
            ("pages_abandoned", self.orphans),
            ("heaps", self.heaps),
            ("theaps", self.shards),
            ("threads", THREADS.read()),
        ]
    }

    fn counters(&self) -> [(&'static str, usize); 13] {
        let Row { blocks, bytes, .. } = self.rows[ALL];
        [
            ("malloc_count", blocks.total),
            ("malloc_normal_count", self.rows[NORMAL].blocks.total),
            ("malloc_huge_count", self.rows[HUGE].blocks.total),
            ("malloc_guarded_count", GUARDED_BLOCKS.get()),
            ("malloc_requested", bytes.total),
            ("free_count", blocks.total - blocks.current),
            ("freed", bytes.total - bytes.current),
            ("purged", PURGED.get()),
            ("purge_calls", PURGE_CALLS.get()),
            ("mmap_calls", MAP_CALLS.get()),
            ("commit_calls", COMMIT_CALLS.get()),
            ("arena_count", arena::all().count()),
            ("arena_purges", ARENA_PURGES.get()),
        ]
    }
}

fn process_counters() -> [(&'static str, usize); 8] {
    let info = process_info();
    [
        ("elapsed_msecs", elapsed_ms()),
        ("user_msecs", info.user_ms),
        ("system_msecs", info.system_ms),
        ("page_faults", info.page_faults),
        ("rss_current", info.rss),
        ("rss_peak", info.peak_rss),
        ("commit_current", info.commit),
        ("commit_peak", info.peak_commit),
    ]
}

/// The largest block and page of a class. The smallest for `HUGE`.
fn sizes_of(class: usize) -> (usize, usize) {
    match class {
        ..SLAB_CLASSES => (SLABS[class].size(), SLICE),
        HUGE => (MAX_RUN_BLOCK + SLICE, MAX_RUN_BLOCK + SLICE),
        _ => (
            MAX_RUN_BLOCK.min(16 << class::unit_shift(class)),
            64 << class::unit_shift(class),
        ),
    }
}

/// Nothing the first time, a comma from then on.
fn commas() -> impl FnMut() -> &'static str {
    let mut next = "";
    move || core::mem::replace(&mut next, ",")
}

#[optimize(size)]
pub(crate) fn write_json(to: &mut dyn Write) -> fmt::Result {
    let census = Census::take();
    write!(
        to,
        r#"{{"stat_version":6,"mimalloc_version":{VERSION},"process":{{"#
    )?;
    let mut comma = commas();
    for (name, value) in process_counters() {
        write!(to, r#"{}"{name}":{value}"#, comma())?;
    }
    to.write_str("}")?;
    for (name, count) in census.counts() {
        write!(to, r#","{name}":{{{count}}}"#)?;
    }
    for (name, value) in census.counters() {
        write!(to, r#","{name}":{value}"#)?;
    }
    for (name, is_pages) in [("malloc_bins", false), ("page_bins", true)] {
        write!(to, r#","{name}":["#)?;
        let mut comma = commas();
        for (class, row) in census.rows[..=HUGE].iter().enumerate() {
            let (count, (block, page)) = (
                if is_pages { row.pages } else { row.blocks },
                sizes_of(class),
            );
            write!(
                to,
                r#"{}{{{count},"block_size":{block},"page_size":{page}}}"#,
                comma()
            )?;
        }
        to.write_str("]")?;
    }
    to.write_str("}")
}

#[optimize(size)]
pub(crate) fn write_table(to: &mut dyn Write) -> fmt::Result {
    let census = Census::take();
    let line =
        |to: &mut dyn Write,
         name: &dyn fmt::Display,
         Count {
             total,
             peak,
             current,
         }| { writeln!(to, "{name:>20} {peak:>14} {total:>14} {current:>14}") };
    to.write_str("      blocks of size           peak          total        current\n")?;
    for (class, row) in census.rows[..=HUGE].iter().enumerate() {
        match class {
            _ if row.blocks.total == 0 => {}
            HUGE => line(to, &"huge", row.blocks)?,
            _ => line(to, &sizes_of(class).0, row.blocks)?,
        }
    }
    to.write_str("\n")?;
    for (name, count) in census.counts() {
        line(to, &name, count)?;
    }
    to.write_str("\n")?;
    for (name, value) in census.counters().into_iter().chain(process_counters()) {
        writeln!(to, "{name:>20} {value:>14}")?;
    }
    Ok(())
}

/// With `hide_addresses`, ids are only comparable within one dump.
pub(crate) fn write_dump(
    to: &mut dyn Write,
    with_blocks: bool,
    hide_addresses: bool,
) -> fmt::Result {
    let keys = [os::random(), os::random()];
    let id = |address: usize| match hide_addresses {
        true => keys
            .iter()
            .fold(address as u64, |it, key| bits::mix(it ^ key)),
        false => address as u64,
    };
    to.write_str(r#"{"heaps":["#)?;
    let mut comma = commas();
    let mut write_heap = |heap: &'static heap::Heap| {
        write!(
            to,
            r#"{}{{"seq":{},"pages":["#,
            comma(),
            heap.sequence.get()
        )?;
        let for_each_area =
            |each: &mut dyn FnMut(Area)| heap.for_each_page(&mut |it| it.for_each_area(each));
        let mut comma = commas();
        for_each_area(&mut |Area {
                                page,
                                start,
                                block_size,
                                capacity,
                                used,
                            }| {
            let thread = page.thread.get().map_or(0, |thread| thread.number.get());
            _ = write!(
                to,
                r#"{}{{"id":{},"block_size":{block_size},"#,
                comma(),
                id(start)
            );
            _ = write!(
                to,
                r#""used":{used},"reserved":{capacity},"thread_id":{thread}}}"#
            );
        });
        if with_blocks {
            to.write_str(r#"],"blocks":["#)?;
            let mut comma = commas();
            for_each_area(&mut |area| {
                for block in area.blocks() {
                    _ = write!(to, "{}[{},{}]", comma(), id(block), area.block_size);
                }
            });
        }
        to.write_str("]}")
    };
    write_heap(&heap::MAIN)?;
    let _no_purge = heap_pool::LOCK.lock();
    let mut others = heap_pool::unpurged().filter(|heap| heap.is_alive.get());
    others.try_for_each(write_heap)?;
    to.write_str("]}")
}
