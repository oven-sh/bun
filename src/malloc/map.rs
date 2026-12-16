//! From an address to the record of its slice.

use core::sync::atomic::AtomicU64;

use crate::cell::{Link, Plain};
use crate::class::SLICE_SHIFT;
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::os;
use crate::page::Page;

const REGION_SHIFT: usize = if cfg!(miri) { 22 } else { 26 };
const PAGES: usize = 1 << (REGION_SHIFT - SLICE_SHIFT);
const DIRECT_REGIONS: usize = if cfg!(miri) { 2 } else { 64 };
const BUCKETS: usize = 512;

type Records = [Page; PAGES];
impl Record for Records {}
type Direct = [Records; DIRECT_REGIONS];
impl Record for Direct {}

#[repr(align(128))]
struct OwnCacheLine<T>(T);

struct Region {
    number: usize,
    records: &'static Records,
    next: Link<Region>,
}

pub(crate) static LOCK: Lock = Lock::new();
static REGIONS: [Link<Region>; BUCKETS] = [const { Link::none() }; BUCKETS];

/// Indexed by the low bits of an address. The first region to want a part of it has its records there.
/// Not in `.bss`, which `bun build --compile` turns into bytes of the file.
static DIRECT: OwnCacheLine<Link<Direct>> = OwnCacheLine(Link::none());
static DIRECT_TAKEN: AtomicU64 = AtomicU64::new(0);

pub(crate) fn init() {
    DIRECT
        .0
        .set(meta::zeroed_slice(1, os::page_size()).and_then(<[Direct]>::first));
}

/// The record of the slice, or of any other.
#[inline(always)]
pub(crate) fn guess(address: usize) -> Option<&'static Page> {
    Some(
        &DIRECT.0.get_relaxed()?.as_flattened()
            [(address >> SLICE_SHIFT) % (PAGES * DIRECT_REGIONS)],
    )
}

#[inline(always)]
fn find_in_region(address: usize) -> Option<(&'static Records, usize)> {
    let number = address >> REGION_SHIFT;
    let mut region = REGIONS[number % BUCKETS].get()?;
    while region.number != number {
        region = region.next.get()?;
    }
    Some((region.records, (address >> SLICE_SHIFT) % PAGES))
}

#[inline]
pub(crate) fn find(address: usize) -> Option<&'static Page> {
    find_in_region(address).map(|(records, index)| &records[index])
}

/// Of those slices that have one.
pub(crate) fn records(start: usize, slices: usize) -> impl Iterator<Item = &'static Page> {
    (0..slices).filter_map(move |slice| find(start + (slice << SLICE_SHIFT)))
}

/// The records that share one with that of `address`, and the first one's slice. `None` at the edge of a region.
pub(crate) fn records_in_system_page(address: usize) -> Option<(usize, &'static [Page])> {
    let (records, index) = find_in_region(address)?;
    let before = records[index..].as_ptr().addr() % os::page_size() / size_of::<Page>();
    let records =
        records[index.checked_sub(before)?..].get(..os::page_size() / size_of::<Page>())?;
    Some((address - (before << SLICE_SHIFT), records))
}

#[inline]
pub(crate) fn find_or_add(address: usize, wants_direct: bool) -> Option<&'static Page> {
    find(address).or_else(|| add(address, wants_direct))
}

#[cold]
fn add(address: usize, wants_direct: bool) -> Option<&'static Page> {
    let number = address >> REGION_SHIFT;
    let _guard = LOCK.lock();
    if find(address).is_none() {
        let bit = 1 << (number % DIRECT_REGIONS);
        let records = if wants_direct
            && DIRECT_TAKEN.get() & bit == 0
            && let Some(direct) = DIRECT.0.get()
        {
            DIRECT_TAKEN.set(DIRECT_TAKEN.get() | bit);
            &direct[number % DIRECT_REGIONS]
        } else {
            meta::zeroed()?
        };
        let (bucket, next) = (&REGIONS[number % BUCKETS], Link::none());
        next.set(bucket.get());
        bucket.set(Some(meta::store(Region {
            number,
            records,
            next,
        })?));
    }
    find(address)
}

/// Any of them can change or end while the caller looks at it.
pub(crate) fn pages() -> impl Iterator<Item = &'static Page> {
    let chain = |bucket: &Link<Region>| core::iter::successors(bucket.get(), |it| it.next.get());
    let records = REGIONS
        .iter()
        .flat_map(chain)
        .flat_map(|region| region.records);
    records.filter(|record| record.is_page())
}
