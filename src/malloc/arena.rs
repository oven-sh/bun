//! Address space, handed out in slices without a lock. Memory that is already resident goes first.

use core::ptr::with_exposed_provenance_mut as at;
use core::sync::atomic::Ordering::{Relaxed, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::class::SLICE;
use crate::domain::{self, Bound, Cells};
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::options::Opt;
use crate::page::Page;
use crate::{bitmap, bits, map, os, report, scavenger, stats};

/// A page's record has 32 bits for the number of its slice.
pub(crate) const ADDRESS_LIMIT: usize = SLICE << 32;
pub(crate) const GROUP: usize = 64 * SLICE;
/// In slices: what a sparse arena maps and unmaps, so that the system has fewer mappings to keep.
pub(crate) const GRANULE: usize = 4;
/// JavaScriptCore counts on this size when `arena_reserve` is refused: `askForAddressSpaceToStart`.
const FALLBACK_SIZE: usize = 128 << 20;
/// Leaves room to set `LAST_RESORT` aside.
const SMALLEST_STEP: usize = if cfg!(miri) { GROUP } else { 8 * GROUP };
const LARGEST_STEP: usize = 16 << 30;
const COMMIT_AHEAD: usize = 7;
/// Where system pages are 4 KiB.
const SLICES_IN_HUGE_PAGE: usize = (2 << 20) / SLICE;
/// On Intel a new page takes five times as long to fill as a purged one that is still there. ASAN would unpoison the group.
const PURGE_REPLACES_GROUPS: bool =
    os::IS_MACH && cfg!(all(target_arch = "aarch64", not(bun_asan)));
pub(crate) const LIGHT_UNITS: u64 = 0b1111;

/// A bit for each of 64 slices. Only the thread that set a bit of `used` changes that bit of the next five.
#[repr(C, align(64))]
struct Group {
    used: AtomicU64,
    /// May be resident.
    dirty: AtomicU64,
    /// If it is dirty, only its first `LIGHT_UNITS` are resident.
    light: AtomicU64,
    /// May hold something other than zeros although it is not dirty.
    stale: AtomicU64,
    /// Differs from `Arena::starts_uncommitted`.
    commit_changed: AtomicU64,
    /// Counts against the commit limit until it is purged, even if it is not dirty.
    #[cfg(windows)]
    charged: AtomicU64,
    /// Purgeable since the last purge.
    aged: AtomicU64,
    bound: Bound,
}
const _: () = assert!(cfg!(windows) || size_of::<Group>() == 64);

impl Record for Group {}

/// A bit for each of 64 groups, mostly to skip them in a search.
#[repr(C)]
struct Summary {
    may_be_dirty: AtomicU64,
    full: AtomicU64,
    /// Was given to `os::separate`.
    separate: AtomicU64,
    /// Lost its pages to `move_bytes`, and is about to be released.
    emptied: AtomicU64,
    misses: Misses,
}

impl Record for Summary {}

/// For each `Want`, a length of which no run starts in a summary's groups, or 0. Above those, a flag and a version.
#[repr(align(64))]
struct Misses(AtomicU64);

impl Misses {
    /// A longer run could be completed by a release beyond the next summary.
    const LONGEST: usize = 64 * 64;
    const BITS: usize = 13;
    const IS_WATCHED: u64 = 1 << (3 * Misses::BITS);

    /// Does not call `search` if that failed twice since the last `forget`.
    #[inline]
    fn find(&self, count: usize, want: Want, search: impl Fn() -> Option<usize>) -> Option<usize> {
        let shift = want as usize * Misses::BITS;
        let (state, mask) = (self.0.load(SeqCst), bits::below(Misses::BITS) << shift);
        if (1..=count as u64).contains(&((state & mask) >> shift)) {
            return None;
        }
        let found = search();
        if found.is_none() && count <= Misses::LONGEST {
            // A release during the search only changed the version if the flag was already set.
            let next = match state & Misses::IS_WATCHED {
                0 => state | Misses::IS_WATCHED,
                _ => (state & !mask) | ((count as u64) << shift),
            };
            _ = self.0.compare_exchange(state, next, SeqCst, Relaxed);
        }
        found
    }

    #[inline]
    fn forget(&self) {
        let next_version = |state: u64| {
            let low = 2 * Misses::IS_WATCHED - 1;
            (state & Misses::IS_WATCHED != 0).then(|| (state | low).wrapping_add(1))
        };
        _ = self.0.try_update(SeqCst, SeqCst, next_version);
    }
}

pub struct Arena {
    start: usize,
    slices: usize,
    groups: &'static [Group],
    summaries: &'static [Summary],
    starts_uncommitted: bool,
    is_pinned: bool,
    is_exclusive: bool,
    growth: Growth,
    /// Each group gets a VM object of its own. Only on macOS, in memory that the allocator mapped itself.
    has_objects: bool,
    /// The domain that it is in, if its free slices are not mapped.
    sparse_in: Option<u8>,
    next: Link<Arena>,
}

/// While an arena grows, the scavenger keeps huge pages ready in front of it.
#[derive(Default)]
struct Growth {
    /// About the highest slice that was taken. 0 once it has stood still for `PATIENCE`.
    front: AtomicUsize,
    has_moved: AtomicBool,
    ends_at: AtomicU64,
}

impl Growth {
    /// In milliseconds. A heap stops growing for a while after each collection.
    const PATIENCE: u64 = 1000;

    fn slices_ahead(&self) -> core::ops::Range<usize> {
        let front = self.front.get();
        let lead = (front / 32).clamp(2 * SLICES_IN_HUGE_PAGE, 16 * SLICES_IN_HUGE_PAGE);
        front..if front == 0 { 0 } else { front + lead }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Traits {
    pub(crate) is_committed: bool,
    pub(crate) is_pinned: bool,
    pub(crate) is_zero: bool,
    pub(crate) is_exclusive: bool,
    pub(crate) has_objects: bool,
    pub(crate) sparse_in: Option<u8>,
}

/// Where a heap may allocate.
#[derive(Clone, Copy)]
pub(crate) enum Source {
    Shared,
    Arena(&'static Arena),
    Domain(usize),
    Cells(Cells),
}

/// Why slices that were taken cannot be used.
#[derive(PartialEq, Eq)]
enum Refusal {
    NoMemory,
    /// Something that is not the allocator's is mapped there. The slices stay taken.
    Occupied,
}

#[derive(Clone, Copy)]
pub(crate) struct Span {
    pub(crate) start: usize,
    pub(crate) slices: usize,
}

impl Span {
    #[inline]
    pub(crate) fn size(self) -> usize {
        self.slices * SLICE
    }

    pub(crate) fn split(self, slices: usize) -> (Span, Span) {
        let rest = Span {
            start: self.start + slices * SLICE,
            slices: self.slices - slices,
        };
        (Span { slices, ..self }, rest)
    }
}

/// A bit for each slice of a span. The last bit also stands for the slices after it.
#[derive(Clone, Copy)]
pub(crate) struct Contents {
    pub(crate) resident: u64,
    pub(crate) nonzero: u64,
    pub(crate) is_light: bool,
}

impl Contents {
    pub(crate) const UNTOUCHED: Contents = Contents {
        resident: 0,
        nonzero: 0,
        is_light: false,
    };
    pub(crate) const WRITTEN: Contents = Contents {
        resident: !0,
        nonzero: !0,
        is_light: false,
    };
}

pub(crate) struct Claim {
    pub(crate) span: Span,
    /// Of the first 64 slices.
    pub(crate) contents: Contents,
    /// The slices after this many hold zeros.
    pub(crate) nonzero_slices: usize,
}

impl Claim {
    pub(crate) fn untouched(span: Span) -> Claim {
        Claim {
            span,
            contents: Contents::UNTOUCHED,
            nonzero_slices: 0,
        }
    }
}

/// The group that a thread takes its pages from. Neighbors share a page table's lock, and records that are prefetched.
pub(crate) struct Home {
    arena: Link<Arena>,
    group: AtomicUsize,
}

impl Home {
    pub(crate) fn leave(&self) {
        if let Some(arena) = self.arena.take() {
            arena.groups[self.group.get()].bound.is_a_home.set(false);
        }
    }

    #[inline]
    fn take(&self, least: usize, most: usize, first: Want) -> Option<Taken> {
        [first, Want::Any].into_iter().find_map(|want| {
            let take = |arena: &'static Arena, index: usize| loop {
                let group = &arena.groups[index];
                let fits = bits::run_starts(group.available(want), least);
                let bit = bits::first(fits & group.dirty.get()).or_else(|| bits::first(fits))?;
                let count = ((group.available(Want::Any) >> bit).trailing_ones() as usize)
                    .clamp(least, most);
                if arena.try_take(index * 64 + bit, count) {
                    return Some((arena, (index * 64 + bit, count)));
                }
            };
            let move_to = |arena: &'static Arena, index: usize| {
                let group = &arena.groups[index];
                let available = group.available(want);
                bits::first(bits::run_starts(available, least))?;
                let is_a_home = &group.bound.is_a_home;
                if is_a_home.get() || is_a_home.swap(true, Relaxed) {
                    // Another home is only worth sharing for resident slices.
                    return (want == Want::Dirty).then(|| take(arena, index))?;
                }
                self.leave();
                self.arena.set(Some(arena));
                self.group.set(index);
                take(arena, index)
            };
            let search = |arena: &'static Arena, summary: usize| {
                let first = arena.find_from(summary, least, want)?;
                let mut groups = arena
                    .candidates(summary, want)
                    .filter(|&it| it >= first / 64);
                groups.find_map(|it| move_to(arena, it)).or_else(|| {
                    // Nothing else would take a run across two groups, and every search would stop at it.
                    let is_taken = first % 64 + least > 64 && arena.try_take(first, least);
                    is_taken.then_some((arena, (first, least)))
                })
            };
            let at_home = self
                .arena
                .get()
                .and_then(|arena| take(arena, self.group.get()));
            let mut shared = all().filter(|arena| !arena.is_exclusive);
            at_home.or_else(|| {
                shared.find_map(|arena| (0..arena.summaries.len()).find_map(|it| search(arena, it)))
            })
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Want {
    /// Resident.
    Dirty,
    /// Little or none of it resident.
    Sparse,
    Any,
    /// In a sparse arena: mapped. Only for `scan` and `take_cell`.
    Mapped,
}

static FIRST: Link<Arena> = Link::none();
/// Only for slabs, once all else fails: a program can catch the failure of a large block, but not of most small ones.
static LAST_RESORT: Link<Arena> = Link::none();
pub(crate) static GROW_LOCK: Lock = Lock::new();
pub(crate) static PURGE_LOCK: Lock = Lock::new();
/// See `mi_let_exclusive_arenas_fail`.
pub(crate) static ON_LOW_MEMORY: Link<extern "C" fn() -> bool> = Link::none();
/// Slices committed while memory was low. As many are purged once they are free, or each collection would start later.
static OVERDRAWN: AtomicUsize = AtomicUsize::new(0);
/// Guards what sparse arenas have mapped.
pub(crate) static MAP_LOCK: Lock = Lock::new();
/// How many stretches that is.
static STRETCHES: AtomicUsize = AtomicUsize::new(0);
/// Something could not be unmapped. No purge comes by it again.
static LEFT_MAPPED: AtomicBool = AtomicBool::new(false);

pub(crate) fn all() -> impl Iterator<Item = &'static Arena> {
    core::iter::successors(FIRST.get(), |arena| arena.next.get())
}

#[inline]
pub(crate) fn containing(address: usize) -> Option<&'static Arena> {
    all().find(|arena| arena.index_of(address) < arena.slices)
}

#[inline]
fn set_bits(word: &AtomicU64, mask: u64) {
    if word.load(SeqCst) & mask != mask {
        word.fetch_or(mask, SeqCst);
    }
}

#[inline]
fn clear_bits(word: &AtomicU64, mask: u64) {
    if word.load(SeqCst) & mask != 0 {
        word.fetch_and(!mask, SeqCst);
    }
}

/// The slices of a range that are in one group.
#[derive(Clone, Copy)]
struct Part {
    group: usize,
    mask: u64,
    /// How many slices of the range come before.
    offset: usize,
}

#[inline]
fn parts(index: usize, count: usize) -> impl Iterator<Item = Part> {
    let mut offset = 0;
    core::iter::from_fn(move || {
        let (group, bit) = ((index + offset) / 64, (index + offset) % 64);
        let length = (count - offset).min(64 - bit);
        let part = Part {
            group,
            mask: bits::below(length) << bit,
            offset,
        };
        offset += length;
        (length != 0).then_some(part)
    })
}

impl Group {
    #[inline]
    fn available(&self, want: Want) -> u64 {
        let free = !self.used.load(SeqCst);
        match want {
            Want::Dirty => free & self.dirty.get() & !self.light.get(),
            Want::Sparse => free & (!self.dirty.get() | self.light.get()),
            Want::Any => free,
            Want::Mapped => free & self.commit_changed.load(SeqCst),
        }
    }

    #[inline]
    fn charge(&self, _mask: u64) {
        #[cfg(windows)]
        set_bits(&self.charged, _mask);
    }

    #[inline]
    fn unpurged(&self) -> u64 {
        cfg_select! {
            windows => self.dirty.get() | self.charged.get(),
            _ => self.dirty.get(),
        }
    }

    #[inline]
    fn purgeable(&self) -> u64 {
        self.available(Want::Any) & self.unpurged()
    }

    /// The free granules that have unpurged slices, all of which are `aged`.
    fn due(&self, aged: u64, granule: usize) -> u64 {
        let (free, unpurged) = (self.available(Want::Any), self.unpurged());
        bits::whole_groups(free & (aged | !unpurged), granule)
            & bits::touched_groups(unpurged, granule)
    }
}

impl Arena {
    /// # Safety
    /// The range must be mapped for good, be as `traits` says and be used by nothing else.
    #[expect(unsafe_code)]
    pub(crate) unsafe fn adopt(
        start: usize,
        size: usize,
        traits: Traits,
    ) -> Option<&'static Arena> {
        let _guard = GROW_LOCK.lock();
        Arena::add(start, size, traits)
    }

    /// The caller has `GROW_LOCK`.
    pub(crate) fn add(start: usize, size: usize, traits: Traits) -> Option<&'static Arena> {
        let end = start.checked_add(size).filter(|&it| it <= ADDRESS_LIMIT)?;
        let start = start.next_multiple_of(SLICE);
        let slices = Some(end.checked_sub(start)? / SLICE).filter(|&it| it > 0)?;
        let groups = meta::zeroed_slice::<Group>(slices.div_ceil(64), 1)?;
        let summaries = meta::zeroed_slice::<Summary>(groups.len().div_ceil(64), 1)?;
        let beyond = |count: usize| !bits::below((count - 1) % 64 + 1);
        groups.last()?.used.set(beyond(slices));
        summaries.last()?.full.set(beyond(groups.len()));
        if !traits.is_zero {
            groups.iter().for_each(|group| group.stale.set(!0));
        }
        let arena = meta::store(Arena {
            start,
            slices,
            groups,
            summaries,
            starts_uncommitted: !traits.is_committed,
            is_pinned: traits.is_pinned,
            is_exclusive: traits.is_exclusive,
            growth: Growth::default(),
            has_objects: traits.has_objects,
            sparse_in: traits.sparse_in,
            next: Link::none(),
        })?;
        all().last().map_or(&FIRST, |it| &it.next).set(Some(arena));
        Some(arena)
    }

    /// The caller has `GROW_LOCK`.
    #[expect(unsafe_code)]
    fn reserve(size: usize, os_page_size: Option<usize>) -> Option<&'static Arena> {
        static NEXT_ADDRESS: AtomicUsize = AtomicUsize::new(0);
        if domain::ENABLED {
            return Arena::reserve_sparse(size);
        }
        let size = size.min(ADDRESS_LIMIT).next_multiple_of(GROUP);
        let large = os_page_size.and_then(|page_size| os::reserve_large(size, page_size));
        let is_committed = large.is_some() || commits_eagerly();
        // Between 2 and 6 TiB, far from the libraries, the stacks and the allocator's records.
        let hint = match NEXT_ADDRESS.get() {
            0 => ((2 << 40) + os::random() as usize % (4 << 40)) & !(GROUP / 2 - 1),
            next => next,
        };
        let start = large.or_else(|| os::reserve(hint, size, is_committed))?;
        let traits = Traits {
            is_committed,
            is_pinned: large.is_some(),
            is_zero: true,
            is_exclusive: false,
            has_objects: os::IS_MACH && is_committed,
            sparse_in: None,
        };
        let set_aside = GROUP * usize::from(LAST_RESORT.get().is_none() && size >= 8 * GROUP);
        let Some(arena) = Arena::add(start, size - set_aside, traits) else {
            // SAFETY: the mapping was just made.
            unsafe { os::release(start, size) };
            return None;
        };
        if set_aside != 0 {
            let start = start + size - set_aside;
            // SAFETY: the range is the end of the mapping that was just made.
            let is_committed = is_committed || unsafe { os::commit(start, set_aside, true) };
            let traits = Traits {
                is_committed,
                // There a purge would decommit it.
                is_pinned: traits.is_pinned || (cfg!(windows) && is_committed),
                is_exclusive: true,
                ..traits
            };
            LAST_RESORT.set(Arena::add(start, set_aside, traits));
        }
        if Opt::AllowThp.is_on() {
            os::prefer_huge_pages(start, size, true);
        }
        NEXT_ADDRESS.set(hint + size + GROUP);
        stats::did_map(size);
        Some(arena)
    }

    fn reserve_sparse(size: usize) -> Option<&'static Arena> {
        let arena = domain::add_arena(0, size)?;
        if LAST_RESORT.get().is_none()
            && let Some(start) = domain::set_aside(GROUP)
        {
            let traits = Traits {
                is_committed: true,
                is_pinned: false,
                is_zero: true,
                is_exclusive: true,
                has_objects: false,
                sparse_in: None,
            };
            LAST_RESORT.set(Arena::add(start, GROUP, traits));
            stats::did_map(GROUP);
        }
        Some(arena)
    }

    pub(crate) fn start(&self) -> usize {
        self.start
    }

    pub(crate) fn group_count(&self) -> usize {
        self.groups.len()
    }

    pub(crate) fn binding_of(&self, group: usize) -> &Bound {
        &self.groups[group].bound
    }

    /// Takes one of the cells of `count` slices that divide a plot or a group. A cell of more than 64 goes on in the next groups.
    #[inline]
    pub(crate) fn take_cell(
        &self,
        (first, length): (usize, usize),
        count: usize,
        must_be_mapped: bool,
    ) -> Option<usize> {
        let words = &self.groups[first / 64];
        let find =
            |want| bits::first((words.available(want) >> (first % 64)) & bits::below(length));
        if count == 1 {
            loop {
                let other = if must_be_mapped {
                    Want::Mapped
                } else {
                    Want::Any
                };
                let bit = find(Want::Dirty).or_else(|| find(other))?;
                if self.try_take(first + bit, 1) {
                    return Some(first + bit);
                }
            }
        }
        let mut cells = (0..(length / count).max(1)).map(|it| first + it * count);
        let is_mapped = |slice| parts(slice, count).all(|part| self.uncommitted(part) == 0);
        cells.find(|&slice| {
            (self.free_from(slice, count) == count)
                && (!must_be_mapped || is_mapped(slice))
                && self.try_take(slice, count)
        })
    }

    #[inline]
    fn index_of(&self, address: usize) -> usize {
        address.wrapping_sub(self.start) / SLICE
    }

    fn may_fail(&self) -> bool {
        self.is_exclusive && ON_LOW_MEMORY.get().is_some()
    }

    pub(crate) fn is_in_use(&self, address: usize) -> bool {
        let index = self.index_of(address);
        self.groups[index / 64].used.get() & (1 << (index % 64)) != 0
    }

    #[inline]
    fn candidates(&self, summary: usize, want: Want) -> impl Iterator<Item = usize> {
        let groups = match want {
            Want::Dirty => self.summaries[summary].may_be_dirty.load(SeqCst),
            Want::Sparse | Want::Any | Want::Mapped => !self.summaries[summary].full.load(SeqCst),
        };
        bits::ones(groups).map(move |bit| summary * 64 + bit)
    }

    /// Takes the group out of the summary, unless a slice was freed meanwhile.
    #[cold]
    fn skip_from_now_on(&self, group: usize, want: Want) {
        let (summary, bit) = (&self.summaries[group / 64], 1 << (group % 64));
        let left = || match want {
            Want::Dirty => self.groups[group].purgeable(),
            Want::Sparse | Want::Any | Want::Mapped => self.groups[group].available(Want::Any),
        };
        match want {
            _ if left() != 0 => return,
            Want::Dirty => clear_bits(&summary.may_be_dirty, bit),
            Want::Sparse | Want::Any | Want::Mapped => set_bits(&summary.full, bit),
        }
        if left() != 0 {
            self.announce(group);
        }
    }

    #[inline]
    fn announce(&self, group: usize) {
        let (summary, bit) = (&self.summaries[group / 64], 1 << (group % 64));
        clear_bits(&summary.full, bit);
        if self.groups[group].purgeable() != 0 {
            set_bits(&summary.may_be_dirty, bit);
            scavenger::schedule_purge();
        }
        if domain::ENABLED {
            (self.groups[group].bound).did_release(self.start + group * GROUP);
        }
        let with_previous = &self.summaries[(group / 64).saturating_sub(1)..=group / 64];
        with_previous.iter().for_each(|it| it.misses.forget());
    }

    #[inline]
    fn find(&self, count: usize, want: Want) -> Option<usize> {
        (0..self.summaries.len()).find_map(|summary| self.find_from(summary, count, want))
    }

    /// `None` only if no run of `count` slices starts in the summary's groups.
    #[inline]
    fn find_from(&self, summary: usize, count: usize, want: Want) -> Option<usize> {
        self.candidates(summary, want).next()?;
        (self.summaries[summary].misses).find(count, want, || self.scan(summary, count, want))
    }

    fn scan(&self, summary: usize, count: usize, want: Want) -> Option<usize> {
        // The available slices that reach the end of the last group looked at.
        let mut run = 0..0;
        let end = (summary + 1) * 64;
        for group in self.candidates(summary, want).chain(end..self.groups.len()) {
            let base = group * 64;
            if run.end != base {
                run = base..base;
            }
            if run.start >= end * 64 {
                break;
            }
            let available = self.groups[group].available(want);
            if available == 0 {
                self.skip_from_now_on(group, want);
                continue;
            }
            if run.len() + available.trailing_ones() as usize >= count {
                return Some(run.start);
            }
            if let Some(bit) = bits::first(bits::run_starts(available, count)) {
                return Some(base + bit);
            }
            run.end = base + 64;
            if available != !0 {
                run.start = run.end - available.leading_ones() as usize;
            }
        }
        None
    }

    /// Slices that need not be mapped first. The misses that are remembered are of other searches.
    fn take_mapped(&self, count: usize) -> Option<(usize, usize)> {
        let scan = |it| self.scan(it, count, Want::Mapped);
        loop {
            let index = (0..self.summaries.len()).find_map(scan)?;
            if self.try_take(index, count) {
                return Some((index, count));
            }
        }
    }

    /// After something else was found among these slices, which stay taken: nothing that is not mapped near them is used.
    #[cold]
    fn give_up(&self, index: usize, count: usize) {
        for part in parts(index, count) {
            let group = &self.groups[part.group];
            set_bits(&group.used, !group.commit_changed.load(SeqCst));
        }
    }

    /// How many slices from `index` on are free, up to `limit`.
    #[inline]
    fn free_from(&self, index: usize, limit: usize) -> usize {
        let limit = limit.min(self.slices - index);
        for part in parts(index, limit) {
            if let Some(bit) = bits::first(self.groups[part.group].used.get() & part.mask) {
                return part.group * 64 + bit - index;
            }
        }
        limit
    }

    #[inline]
    fn try_take(&self, index: usize, count: usize) -> bool {
        for Part {
            group,
            mask,
            offset,
        } in parts(index, count)
        {
            let take = |used: u64| (used & mask == 0).then_some(used | mask);
            let used = &self.groups[group].used;
            if used.try_update(SeqCst, Relaxed, take).is_err() {
                self.put_back(index, offset);
                return false;
            }
        }
        true
    }

    #[inline]
    fn put_back(&self, index: usize, count: usize) {
        for part in parts(index, count) {
            self.groups[part.group].used.fetch_and(!part.mask, SeqCst);
            self.announce(part.group);
        }
    }

    #[inline]
    fn uncommitted(&self, part: Part) -> u64 {
        let at_first = if self.starts_uncommitted { !0 } else { 0 };
        (self.groups[part.group].commit_changed.get() ^ at_first) & part.mask
    }

    /// The caller has `MAP_LOCK`.
    fn is_mapped(&self, index: usize) -> bool {
        (self.groups.get(index / 64))
            .is_some_and(|it| it.commit_changed.load(SeqCst) & (1 << (index % 64)) != 0)
    }

    /// The caller has `MAP_LOCK`, and is about to change whether these slices are mapped.
    fn count_stretches(&self, index: usize, count: usize) -> usize {
        let before = index.checked_sub(1).is_some_and(|it| self.is_mapped(it));
        let sides = usize::from(before) + usize::from(self.is_mapped(index + count));
        match self.is_mapped(index) {
            true => STRETCHES.get() + sides - 1,
            false => STRETCHES.get() + 1 - sides,
        }
    }

    /// The caller has `MAP_LOCK`, and did what `stretches` foresaw.
    fn did_map_or_unmap(&self, index: usize, count: usize, stretches: usize) {
        for part in parts(index, count) {
            let changed = &self.groups[part.group].commit_changed;
            changed.fetch_xor(part.mask, SeqCst);
        }
        STRETCHES.set(stretches);
    }

    /// For slices of a sparse arena that the caller took, and the rest of their granules.
    #[cold]
    fn map(&self, index: usize, count: usize, page_slices: usize) -> Result<(), Refusal> {
        // Its first call opens a file. From the thread that purges, that could take a descriptor the program just closed.
        os::max_stretches();
        let _guard = MAP_LOCK.lock();
        let end = (index + count).next_multiple_of(GRANULE).min(self.slices);
        let mut at = index / GRANULE * GRANULE;
        let purpose = match page_slices {
            1 if self.binding_of(index / 64).has_plots() => os::MapFor::FirstOfSize,
            1 => os::MapFor::SmallBlocks,
            _ => os::MapFor::LargeBlocks,
        };
        while at < end {
            let is_mapped = self.is_mapped(at);
            let next = (at..end)
                .step_by(GRANULE)
                .find(|&it| self.is_mapped(it) != is_mapped)
                .unwrap_or(end);
            if !is_mapped {
                let stretches = self.count_stretches(at, next - at);
                stats::COMMIT_CALLS.fetch_add(1, Relaxed);
                let (start, size) = (self.start + at * SLICE, (next - at) * SLICE);
                if let Err(error) = os::map_at(start, size, purpose) {
                    // What was mapped before may stay free and clean, and then no purge comes by it.
                    LEFT_MAPPED.set(true);
                    return Err(match error {
                        os::MapError::NoMemory => Refusal::NoMemory,
                        os::MapError::Occupied => Refusal::Occupied,
                    });
                }
                self.did_map_or_unmap(at, next - at, stretches);
                stats::did_map(size);
            }
            at = next;
        }
        Ok(())
    }

    /// Unmaps the granules of a group that are mapped, free and not resident.
    #[expect(unsafe_code)]
    fn unmap_idle(&self, index: usize) {
        let group = &self.groups[index];
        let idle = || group.commit_changed.load(SeqCst) & !group.dirty.load(SeqCst);
        let due = bits::whole_groups(idle() & group.available(Want::Any), GRANULE);
        if due == 0 {
            return;
        }
        let is_too_many = |stretches| stretches > STRETCHES.get().max(os::max_stretches());
        let taken;
        {
            let _guard = MAP_LOCK.lock();
            // Nothing is taken in vain: putting it back may schedule the next purge, which would come here again.
            let counts =
                bits::runs(due).map(|it| self.count_stretches(index * 64 + it.start, it.len()));
            if counts.min().is_some_and(is_too_many) {
                return LEFT_MAPPED.set(true);
            }
            taken = due & !group.used.fetch_or(due, SeqCst);
            for run in bits::runs(bits::whole_groups(taken & idle(), GRANULE)) {
                let (first, size) = (index * 64 + run.start, run.len() * SLICE);
                let stretches = self.count_stretches(first, run.len());
                if is_too_many(stretches) {
                    LEFT_MAPPED.set(true);
                    continue;
                }
                // SAFETY: the slices are in the arena, and only the caller can hand them out.
                if !unsafe { os::unmap(self.start + first * SLICE, size) } {
                    LEFT_MAPPED.set(true);
                    break;
                }
                self.did_map_or_unmap(first, run.len(), stretches);
                stats::RESERVED.sub(size);
                let mapped = self.sparse_in.map(|it| &domain::MAPPED[it as usize]);
                if let Some(mapped) = mapped {
                    mapped.set(mapped.get() - size);
                }
                clear_bits(&group.stale, bits::range(run.start, run.end));
            }
        }
        group.used.fetch_and(!taken, SeqCst);
        self.announce(index);
    }

    fn did_decommit(&self, group: usize, mask: u64) {
        if self.is_exclusive {
            let part = Part {
                group,
                mask,
                offset: 0,
            };
            let slices = bits::count(mask & !self.uncommitted(part));
            EXCLUSIVE_SLICES.update(Relaxed, Relaxed, |it| it.saturating_sub(slices));
        }
        match self.starts_uncommitted {
            true => clear_bits(&self.groups[group].commit_changed, mask),
            false => set_bits(&self.groups[group].commit_changed, mask),
        }
    }

    /// Commits slices that the caller took, and a few after them to save the next calls.
    #[cold]
    fn commit(&self, index: usize, count: usize) -> bool {
        if count > 1 && !self.is_exclusive {
            BUFFERS_GREW.set(true);
        }
        let ahead = self.free_from(index + count, COMMIT_AHEAD);
        let ahead = ahead * usize::from(self.try_take(index + count, ahead));
        let is_done = (ahead != 0 && self.commit_exactly(index, count + ahead, false))
            || self.commit_exactly(index, count, true);
        self.put_back(index + count, ahead);
        is_done
    }

    #[expect(unsafe_code)]
    fn commit_exactly(&self, index: usize, count: usize, may_wait: bool) -> bool {
        let (start, size) = (self.start + index * SLICE, count * SLICE);
        if self.may_fail() && !leaves_room_to_collect(size, may_wait) {
            return false;
        }
        stats::COMMIT_CALLS.fetch_add(1, Relaxed);
        // SAFETY: the slices are in the arena.
        let is_done = unsafe { os::commit(start, size, may_wait) };
        for part in parts(index, count).filter(|_| is_done) {
            let group = &self.groups[part.group];
            let new = self.uncommitted(part);
            group.commit_changed.fetch_xor(new, Relaxed);
            if self.is_exclusive {
                EXCLUSIVE_SLICES.fetch_add(bits::count(new), Relaxed);
            }
            group.charge(part.mask);
        }
        is_done
    }

    /// Before anything in the group is touched.
    #[inline]
    fn separate(&self, group: usize) {
        let (separate, bit) = (&self.summaries[group / 64].separate, 1 << (group % 64));
        if separate.load(SeqCst) & bit == 0 {
            os::separate(self.start + group * GROUP, GROUP);
            separate.fetch_or(bit, SeqCst);
        }
    }

    /// For a group that the caller releases as a whole. Returns whether its pages were moved away, so that it is clean and zero.
    #[inline]
    fn take_emptied(&self, group: usize) -> bool {
        let (emptied, bit) = (&self.summaries[group / 64].emptied, 1 << (group % 64));
        let is_emptied = emptied.get() & bit != 0;
        if is_emptied {
            clear_bits(emptied, bit);
            clear_bits(&self.groups[group].dirty, !0);
            clear_bits(&self.groups[group].stale, !0);
            map::records(self.start + group * GROUP, 64).for_each(|it| _ = it.give_back_bitmap());
        }
        is_emptied
    }

    /// Makes slices that the caller took ready for use, or puts them back.
    #[inline]
    fn prepare(&self, index: usize, slices: usize) -> Result<Claim, Refusal> {
        self.prepare_part(index, slices, slices)
    }

    /// `prepare`, for slices that make a page `page_slices` long.
    #[inline]
    fn prepare_part(
        &self,
        index: usize,
        slices: usize,
        page_slices: usize,
    ) -> Result<Claim, Refusal> {
        let is_committed = parts(index, slices).all(|part| self.uncommitted(part) == 0);
        if !is_committed {
            let done = match self.sparse_in {
                Some(_) => self.map(index, slices, page_slices),
                None if self.commit(index, slices) => Ok(()),
                None => Err(Refusal::NoMemory),
            };
            if let Err(refusal) = done {
                match refusal {
                    Refusal::NoMemory => self.put_back(index, slices),
                    Refusal::Occupied => self.give_up(index, slices),
                }
                return Err(refusal);
            }
        }
        let start = self.start + index * SLICE;
        let mut claim = Claim::untouched(Span { start, slices });
        let mut clean = 0;
        for part in parts(index, slices) {
            let group = &self.groups[part.group];
            if os::IS_MACH && self.has_objects {
                self.separate(part.group);
            }
            clear_bits(&group.aged, part.mask);
            let own = |word: u64| (word & part.mask) >> part.mask.trailing_zeros();
            let dirty = own(group.dirty.get());
            let nonzero = dirty | own(group.stale.get());
            clean += bits::count(part.mask) - bits::count(dirty);
            claim.contents.is_light = slices == 1 && dirty & own(group.light.get()) != 0;
            if nonzero != 0 {
                claim.nonzero_slices = part.offset + bits::width(nonzero);
            }
            claim.contents.resident |= dirty.unbounded_shl(part.offset as u32);
            claim.contents.nonzero |= nonzero.unbounded_shl(part.offset as u32);
        }
        stats::COMMITTED.add(clean * SLICE);
        // A sparse arena unmaps what is free, which the pages ahead would keep.
        if self.is_exclusive && self.sparse_in.is_none() && Opt::HugePagesFrom.is_on() {
            self.note_growth(index + slices, clean != 0);
        }
        Ok(claim)
    }

    #[inline(never)]
    fn note_growth(&self, end: usize, was_clean: bool) {
        let front = self.growth.front.get();
        if cfg!(target_os = "linux")
            && end >= front + SLICES_IN_HUGE_PAGE / 2
            && (was_clean || front != 0)
            && end * SLICE >= Opt::HugePagesFrom.amount()
            && !self.is_pinned
            && os::page_size() == 4096
        {
            self.growth.front.set(end);
            self.growth.has_moved.store(true, SeqCst);
            scavenger::wake();
        }
    }

    fn fault_in_ahead(&self) {
        let ahead = self.growth.slices_ahead();
        // Dirty slices are taken first, so these would keep the purged ones below from ever being used again.
        let below = &self.groups[..ahead.start / 64];
        let purged = below
            .iter()
            .map(|it| bits::count(it.available(Want::Sparse)));
        if purged.sum::<usize>() > ahead.start / 4 {
            return;
        }
        self.growth.ends_at.set(os::now() + Growth::PATIENCE);
        let first =
            (self.start + ahead.start * SLICE).next_multiple_of(SLICES_IN_HUGE_PAGE * SLICE);
        let end = (ahead.end).min(self.slices.saturating_sub(SLICES_IN_HUGE_PAGE));
        for index in (self.index_of(first)..end).step_by(SLICES_IN_HUGE_PAGE) {
            self.fault_in_huge_page(index);
        }
    }

    #[expect(unsafe_code)]
    fn fault_in_huge_page(&self, index: usize) {
        let (start, slices) = (self.start + index * SLICE, SLICES_IN_HUGE_PAGE);
        let is_unused = || {
            parts(index, slices)
                .all(|it| (self.groups[it.group].dirty.get() & it.mask) | self.uncommitted(it) == 0)
        };
        drop(GROW_LOCK.lock());
        let _guard = PURGE_LOCK.lock();
        if !is_unused() || !self.try_take(index, slices) {
            return;
        }
        if !is_unused() {
            return self.put_back(index, slices);
        }
        let span = Span { start, slices };
        os::prefer_huge_pages(start, span.size(), true);
        // A fault does not hold up `mprotect` on other threads, as `populate` would.
        for page in (start..start + span.size()).step_by(4096) {
            // SAFETY: the slices are committed, and this thread took them.
            unsafe { at::<u8>(page).write_volatile(0) };
        }
        os::prefer_huge_pages(start, span.size(), false);
        stats::COMMITTED.add(span.size());
        self.release(span, Contents::WRITTEN);
    }

    /// The first slice and the number of slices taken.
    #[inline]
    fn take(&self, least: usize, most: usize, want: Want) -> Option<(usize, usize)> {
        loop {
            let index = self.find(least, want)?;
            let count = least + self.free_from(index + least, most - least);
            if self.try_take(index, count) {
                return Some((index, count));
            }
        }
    }

    #[inline]
    fn release(&self, span: Span, contents: Contents) {
        let index = self.index_of(span.start);
        let mut clean = 0;
        for part in parts(index, span.slices) {
            let group = &self.groups[part.group];
            let contents = match os::IS_MACH && part.mask == !0 && self.take_emptied(part.group) {
                true => Contents::UNTOUCHED,
                false => contents,
            };
            let place = |word: u64| {
                let own = (word.cast_signed() >> part.offset.min(63)).cast_unsigned();
                (own << part.mask.trailing_zeros()) & part.mask
            };
            set_bits(&group.dirty, place(contents.resident));
            group.charge(part.mask);
            match contents.is_light {
                true => set_bits(&group.light, part.mask),
                false => clear_bits(&group.light, place(contents.resident)),
            }
            set_bits(&group.stale, place(contents.nonzero & !contents.resident));
            let dirty = group.dirty.get() & part.mask;
            clean += bits::count(part.mask & !dirty);
            if Opt::PurgeDelay.get() == 0 && !self.is_pinned {
                self.purge_taken(part.group, group.unpurged() & part.mask);
                bitmap::purge();
            } else if self.may_fail() && self.repays(bits::count(part.mask)) {
                self.purge_taken(part.group, group.unpurged() & part.mask);
            }
        }
        stats::COMMITTED.sub(clean * SLICE);
        self.put_back(index, span.slices);
        if self.sparse_in.is_some() && Opt::PurgeDelay.get() == 0 {
            match PURGE_LOCK.try_lock() {
                Some(_guard) => parts(index, span.slices).for_each(|it| self.unmap_idle(it.group)),
                None => LEFT_MAPPED.set(true),
            }
        }
    }

    fn repays(&self, slices: usize) -> bool {
        let repay = |owed: usize| (owed != 0).then(|| owed.saturating_sub(slices));
        !self.is_pinned
            && Opt::PurgeDelay.get() >= 0
            && OVERDRAWN.try_update(Relaxed, Relaxed, repay).is_ok()
    }

    /// `mask` has unpurged slices that the caller took and that hold no block.
    /// One that is committed need not be unpurged.
    #[expect(unsafe_code)]
    fn purge_taken(&self, index: usize, mask: u64) {
        let group = &self.groups[index];
        // A few bitmaps free no system page, and their next thread would compete with their last for cache lines.
        let takes_bitmaps = bits::count(mask) >= 16 || Opt::PurgeDelay.get() == 0;
        for run in bits::runs(mask) {
            let start = self.start + index * GROUP + run.start * SLICE;
            let (size, mask) = (run.len() * SLICE, bits::range(run.start, run.end));
            let at_once = Opt::PurgeDecommits.is_on();
            let may_replace = PURGE_REPLACES_GROUPS && self.has_objects && size == GROUP && at_once;
            // SAFETY: the slices are in the arena, and only the caller can hand them out.
            let (cleared, purged) = unsafe {
                match may_replace && os::replace_object(start, size) {
                    true => (0, os::Purged::Zeroed),
                    false => (
                        clear_before_purge(start, run.len(), SLICE) << run.start,
                        os::purge(start, size, at_once),
                    ),
                }
            };
            if takes_bitmaps {
                map::records(start, run.len()).for_each(|it| _ = it.give_back_bitmap());
            }
            stats::COMMITTED.sub(bits::count(group.dirty.get() & mask) * SLICE);
            let unpurged = group.unpurged() & mask;
            clear_bits(&group.dirty, mask);
            #[cfg(windows)]
            clear_bits(&group.charged, mask);
            clear_bits(&group.aged, mask);
            match purged {
                os::Purged::Undefined => set_bits(&group.stale, unpurged),
                _ => clear_bits(&group.stale, mask),
            }
            clear_bits(&group.stale, cleared);
            #[cfg(windows)]
            if purged == os::Purged::Decommitted {
                self.did_decommit(index, mask);
            }
            stats::did_purge(size);
        }
    }

    /// Gives the system the page that has the record of a slice, if all of its records are of purged slices.
    fn purge_records(&self, slice: usize) -> Option<()> {
        let (start, records) = map::records_in_system_page(self.start + slice * SLICE)?;
        let (index, count) = (self.index_of(start), records.len());
        let is_clean = |it: Part| self.groups[it.group].dirty.get() & it.mask == 0;
        let is_unused = index + count <= self.slices && parts(index, count).all(is_clean);
        (is_unused && self.try_take(index, count)).then(|| {
            if records.iter().all(Page::give_back_bitmap) {
                meta::discard(records);
            }
            self.put_back(index, count);
        })
    }

    fn purge(&self, everything: bool, granule: usize) {
        if self.growth.front.get() != 0 && (everything || self.growth.ends_at.get() <= os::now()) {
            self.growth.front.set(0);
        }
        let ahead = self.growth.slices_ahead();
        let summaries = 0..self.summaries.len();
        for index in summaries.flat_map(|it| self.candidates(it, Want::Dirty)) {
            if !ahead.is_empty() && (ahead.start / 64..=ahead.end / 64 + 1).contains(&index) {
                scavenger::schedule_purge();
                continue;
            }
            // An allocation that waits for `PURGE_LOCK` has this one, and goes first.
            drop(GROW_LOCK.lock());
            let _guard = PURGE_LOCK.lock();
            let group = &self.groups[index];
            let aged = if everything { !0 } else { group.aged.get() };
            let due = group.due(aged, granule);
            if due != 0 {
                let taken = due & !group.used.fetch_or(due, SeqCst);
                // A huge page also makes the slices resident that are not dirty.
                let committed = !self.uncommitted(Part {
                    group: index,
                    mask: !0,
                    offset: 0,
                });
                self.purge_taken(index, taken & (group.unpurged() | committed));
                group.used.fetch_and(!taken, SeqCst);
                self.announce(index);
                if self.sparse_in.is_some() {
                    self.unmap_idle(index);
                }
                self.purge_records(index * 64);
                self.purge_records(index * 64 + 63);
            }
            let left = group.purgeable();
            group.aged.set(left);
            if left == 0 {
                self.skip_from_now_on(index, Want::Dirty);
            } else if group.due(left, granule) != 0 {
                scavenger::schedule_purge();
            }
        }
    }
}

fn commits_eagerly() -> bool {
    match Opt::ArenaEagerCommit.get() {
        2 => os::has_overcommit(),
        setting => setting == 1,
    }
}

/// `None` without the address space to find out.
#[expect(unsafe_code)]
fn would_commit(size: usize, may_wait: bool) -> Option<bool> {
    // The collector's memory comes from domains, which stop before the system would.
    if domain::ENABLED && size > os::address_space_left(Some(0)) {
        return Some(false);
    }
    if !may_wait && !os::may_have_room_to_commit(size) {
        return Some(false);
    }
    // SAFETY: the mapping was just made.
    os::reserve(0, size, false).map(|start| unsafe {
        let is_granted = os::commit(start, size, may_wait);
        os::release(start, size);
        is_granted
    })
}

/// Since `leaves_room_to_collect` last gave credit.
static BUFFERS_GREW: AtomicBool = AtomicBool::new(false);
/// How many slices the exclusive arenas have committed.
static EXCLUSIVE_SLICES: AtomicUsize = AtomicUsize::new(0);

/// Whether the system would commit `size` bytes, and then a 32nd of the memory in use for the garbage collector.
/// Memory is low from a 16th on.
fn leaves_room_to_collect(size: usize, may_wait: bool) -> bool {
    /// How much more can be committed without asking again.
    static CREDIT: AtomicUsize = AtomicUsize::new(0);
    let spend = |credit: usize| credit.checked_sub(size);
    if commits_eagerly() || CREDIT.try_update(Relaxed, Relaxed, spend).is_ok() {
        return true;
    }
    // More than this is mostly buffers, which take no memory to collect.
    let most = 4 * EXCLUSIVE_SLICES.get() * SLICE + (128 << 20);
    let credit = (stats::COMMITTED.current().min(most) / 64).next_multiple_of(SLICE);
    let Some(is_plenty) = would_commit(size + 4 * credit, false) else {
        return true;
    };
    if is_plenty {
        CREDIT.set(credit);
        OVERDRAWN.set(0);
        BUFFERS_GREW.set(false);
        return true;
    }
    // This credit also spaces out the collections.
    let (reserve, credit) = (2 * credit, credit / 2);
    // Buffers take the reserve anyway, and a program can catch their failure but rarely that of an object.
    let is_granted = (BUFFERS_GREW.get()
        || would_commit(size + reserve + credit, may_wait) != Some(false))
        && ON_LOW_MEMORY.get().is_some_and(|call| call());
    CREDIT.set(if is_granted { credit } else { 0 });
    BUFFERS_GREW.fetch_and(!is_granted, Relaxed);
    // Elsewhere a purge gives no commit back.
    if cfg!(windows) && is_granted {
        OVERDRAWN.fetch_add((size + credit) / SLICE, Relaxed);
    }
    is_granted
}

/// Gives the system the slices that were already free at the last call, or all free ones.
pub(crate) fn purge(everything: bool) {
    if Opt::PurgeDelay.get() < 0 {
        return;
    }
    let granule = match Opt::MinimalPurgeSize.amount() {
        0 if Opt::AllowThp.get() == 2 => 2 << 20,
        size => size.clamp(SLICE, GROUP).next_power_of_two(),
    };
    stats::ARENA_PURGES.fetch_add(1, Relaxed);
    for arena in all().filter(|arena| !arena.is_pinned) {
        arena.purge(everything, granule / SLICE);
    }
    if LEFT_MAPPED.get() {
        LEFT_MAPPED.set(false);
        for arena in all().filter(|arena| arena.sparse_in.is_some()) {
            // Up and down: where no stretch may be split, one shrinks only from its ends.
            let groups = 0..arena.groups.len();
            for group in groups.clone().chain(groups.rev()) {
                drop(GROW_LOCK.lock());
                let _guard = PURGE_LOCK.lock();
                arena.unmap_idle(group);
            }
        }
    }
    let _guard = PURGE_LOCK.lock();
    bitmap::purge();
}

pub(crate) fn fault_in_ahead_of_growth() {
    for arena in all().filter(|it| it.growth.has_moved.load(SeqCst)) {
        arena.growth.has_moved.store(false, SeqCst);
        arena.fault_in_ahead();
    }
}

pub(crate) fn reserve_at_start() {
    const HUGE_PAGE: usize = 1 << 30;
    let _guard = GROW_LOCK.lock();
    let huge = Opt::ReserveHugeOsPages.amount().saturating_mul(HUGE_PAGE);
    let ordinary = Opt::ReserveOsMemory.amount();
    for (size, page_size) in [(huge, Some(HUGE_PAGE)), (ordinary, large_page_size())] {
        if size != 0 && Arena::reserve(size, page_size).is_none() {
            report::warn(format_args!("cannot reserve {size} bytes"));
        }
    }
}

fn large_page_size() -> Option<usize> {
    Opt::AllowLargeOsPages.is_on().then_some(2 << 20)
}

pub(crate) type Taken = (&'static Arena, (usize, usize));

#[inline]
fn search(source: Source, least: usize, most: usize) -> Option<Taken> {
    if let Source::Cells(cells) = source {
        return cells.take(false);
    }
    [Want::Dirty, Want::Any].into_iter().find_map(|want| {
        let take = |arena: &'static Arena| Some((arena, arena.take(least, most, want)?));
        match source {
            Source::Arena(arena) => take(arena),
            Source::Domain(domain) => in_domain(domain).find_map(take),
            Source::Shared | Source::Cells(_) => all().filter(|it| !it.is_exclusive).find_map(take),
        }
    })
}

#[cold]
fn search_again_or_grow(source: Source, slices: usize) -> Option<Taken> {
    let _growing = GROW_LOCK.lock();
    {
        // A purge takes the slices it works on.
        let _no_purge = PURGE_LOCK.lock();
        if let Some(taken) = search(source, slices, slices) {
            return Some(taken);
        }
    }
    let step = Opt::ArenaReserve.amount().min(ADDRESS_LIMIT);
    let is_told_not_to = (step == 0 && !domain::ENABLED) || Opt::DisallowOsAlloc.is_on();
    if matches!(source, Source::Arena(_)) || is_told_not_to {
        return None;
    }
    let needed = (slices + 1) * SLICE;
    match source {
        Source::Cells(cells) => {
            let _no_purge = PURGE_LOCK.lock();
            return cells.grow();
        }
        Source::Domain(domain) => {
            let arena = domain::add_arena(domain, needed)?;
            return Some((arena, arena.take(slices, slices, Want::Any)?));
        }
        Source::Shared | Source::Arena(_) => {}
    }
    let step = step.max(SMALLEST_STEP);
    // Arenas are never unmapped, so the step has to overtake a buffer that keeps growing.
    let step = (step << (all().count() / 8).min(9)).min(step.max(LARGEST_STEP));
    let size = step.max(needed);
    let arena = Arena::reserve(size, large_page_size()).or_else(|| {
        let is_worth_trying = (needed..size).contains(&FALLBACK_SIZE);
        is_worth_trying.then(|| Arena::reserve(FALLBACK_SIZE, None))?
    })?;
    Some((arena, arena.take(slices, slices, Want::Any)?))
}

/// From `least` to `most` slices. A page that `may_stay_empty` leaves resident slices to those that will fill them.
#[inline]
pub(crate) fn claim(
    source: Source,
    least: usize,
    most: usize,
    may_stay_empty: bool,
) -> Option<Claim> {
    let is_shared = matches!(source, Source::Shared);
    let is_too_large = least > 64 && least * SLICE > Opt::ArenaMaxObjectSize.amount();
    let may_map = is_shared && !domain::ENABLED;
    if may_map && (is_too_large || Opt::DisallowArenaAlloc.is_on()) {
        return map(least, SLICE);
    }
    let first = if may_stay_empty {
        Want::Sparse
    } else {
        Want::Dirty
    };
    let home = &os::tls::get().homes[usize::from(most > 1)];
    let at_home = (is_shared && least <= 8).then(|| home.take(least, most, first));
    let taken = at_home.flatten().or_else(|| search(source, least, most));
    let taken = taken.or_else(|| search_again_or_grow(source, least));
    let Some((arena, (index, slices))) = taken else {
        return (may_map && (least == 1 || may_map_buffer(least))).then(|| map(least, SLICE))?;
    };
    match arena.prepare(index, slices) {
        Ok(claim) => Some(claim),
        Err(refusal) if domain::ENABLED => claim_elsewhere(source, least, refusal),
        Err(_) => claim_after_refusal(source, least),
    }
}

/// After the slices that were taken for `least` could not be mapped.
#[cold]
fn claim_elsewhere(source: Source, least: usize, mut refusal: Refusal) -> Option<Claim> {
    let mut attempts_without_memory = 0;
    loop {
        let taken = match refusal {
            Refusal::NoMemory => {
                attempts_without_memory += 1;
                if attempts_without_memory > 8 {
                    return None;
                }
                // Fewer than `most` may fit what is left.
                let mapped = search_mapped(source, least);
                let other =
                    || (attempts_without_memory == 1).then(|| search(source, least, least))?;
                mapped.or_else(other)
            }
            Refusal::Occupied => {
                search(source, least, least).or_else(|| search_again_or_grow(source, least))
            }
        };
        let (arena, (index, slices)) = taken?;
        match arena.prepare(index, slices) {
            Ok(claim) => return Some(claim),
            Err(next) => refusal = next,
        }
    }
}

fn search_mapped(source: Source, slices: usize) -> Option<Taken> {
    let take = |arena: &'static Arena| Some((arena, arena.take_mapped(slices)?));
    match source {
        Source::Cells(cells) => cells.take(true),
        Source::Arena(_) => None,
        Source::Domain(domain) => in_domain(domain).find_map(take),
        Source::Shared => in_domain(0).find_map(take),
    }
}

fn in_domain(domain: usize) -> impl Iterator<Item = &'static Arena> {
    all().filter(move |it| it.sparse_in.is_some_and(|it| it as usize == domain))
}

/// An allocation has failed since there last was plenty of address space.
pub(crate) static HAS_FAILED: AtomicBool = AtomicBool::new(false);

/// Where no arena fits any more, the first buffer to fail leaves room for the stacks of the threads that start next.
#[cold]
#[expect(unsafe_code)]
fn may_map_buffer(slices: usize) -> bool {
    const ROOM: usize = 16 << 20;
    // So large a buffer usually leaves that much when it fails, and such a program sets its own room aside.
    if slices * SLICE >= ROOM || ON_LOW_MEMORY.get().is_some() {
        return true;
    }
    let size = slices * SLICE + ROOM;
    let Some(start) = os::reserve(0, size, false) else {
        return HAS_FAILED.get();
    };
    // SAFETY: the mapping was just made.
    unsafe { os::release(start, size) };
    HAS_FAILED.set(false);
    true
}

/// Dirty slices and the lowest ones may be committed already.
#[cold]
fn claim_after_refusal(source: Source, slices: usize) -> Option<Claim> {
    let (arena, (index, _)) = search(source, slices, slices)?;
    arena.prepare(index, slices).ok()
}

#[cold]
pub(crate) fn claim_as_last_resort() -> Option<Claim> {
    claim(Source::Arena(LAST_RESORT.get()?), 1, 1, false)
}

/// `align` is more than a slice.
#[cold]
pub(crate) fn claim_aligned(source: Source, slices: usize, align: usize) -> Option<Claim> {
    let padded = slices + align / SLICE - 1;
    let may_map = matches!(source, Source::Shared) && !domain::ENABLED;
    let mut must_be_mapped = false;
    loop {
        let taken = match source {
            Source::Cells(_) => return None,
            _ if must_be_mapped => search_mapped(source, padded),
            Source::Shared if may_map && align > GROUP => None,
            _ => search(source, padded, padded),
        };
        let may_grow = domain::ENABLED && !must_be_mapped;
        let grow = || may_grow.then(|| search_again_or_grow(source, padded))?;
        let Some((arena, (index, _))) = taken.or_else(grow) else {
            return may_map.then(|| map(slices, align))?;
        };
        let aligned = arena.index_of((arena.start + index * SLICE).next_multiple_of(align));
        arena.put_back(index, aligned - index);
        arena.put_back(aligned + slices, index + padded - aligned - slices);
        match arena.prepare(aligned, slices) {
            Ok(claim) => return Some(claim),
            Err(Refusal::NoMemory) if !domain::ENABLED || must_be_mapped => return None,
            Err(Refusal::NoMemory) => must_be_mapped = true,
            Err(Refusal::Occupied) => {}
        }
    }
}

/// Slices that begin as far into a group as the slice of `address`, so that `move_bytes` can move whole groups to them.
pub(crate) fn claim_to_move(address: usize, slices: usize) -> Option<Claim> {
    let from = containing(address).filter(|it| it.has_objects)?;
    if slices * SLICE > Opt::ArenaMaxObjectSize.amount() || !os::may_map_over() {
        return None;
    }
    let (source, padded) = (Source::Shared, slices + 63);
    let taken = search(source, padded, padded);
    let (arena, (index, _)) = taken.or_else(|| search_again_or_grow(source, padded))?;
    let before = from.index_of(address).wrapping_sub(index) % 64;
    arena.put_back(index, before);
    arena.put_back(index + before + slices, 63 - before);
    arena.prepare(index + before, slices).ok()
}

/// Like a copy, but leaves `from` with any contents.
///
/// # Safety
/// Each range must be in another block of the caller's, and `to` in one from `claim_to_move`. The range at `from` must be
/// released next, and not written.
#[expect(unsafe_code)]
pub(crate) unsafe fn move_bytes(from: usize, to: usize, size: usize) {
    let group_at = |address: usize| {
        let arena = containing(address).filter(|it| it.has_objects)?;
        let offset = address - arena.start;
        (offset.is_multiple_of(GROUP)).then_some((arena, offset / GROUP))
    };
    let into_group = containing(from).map_or(0, |it| from - it.start);
    let mut done = 0;
    while done < size {
        let length = (GROUP - (into_group + done) % GROUP).min(size - done);
        let (from, to) = (from + done, to + done);
        // A copy to resident pages is as fast, and leaves more of them for the next block.
        let is_mostly_clean =
            |(arena, group): (&Arena, usize)| bits::count(arena.groups[group].dirty.get()) < 32;
        // SAFETY: caller contract.
        unsafe {
            if length == GROUP
                && let Some((arena, group)) = group_at(from)
                && group_at(to).is_some_and(is_mostly_clean)
                && os::move_object(from, to, length)
            {
                set_bits(&arena.summaries[group / 64].emptied, 1 << (group % 64));
            } else {
                at::<u8>(to).copy_from_nonoverlapping(at(from), length);
            }
        }
        done += length;
    }
}

/// Takes the `more` slices after `span`.
pub(crate) fn extend(span: Span, more: usize) -> bool {
    containing(span.start).is_some_and(|arena| {
        let index = arena.index_of(span.start) + span.slices;
        !arena.binding_of(arena.index_of(span.start) / 64).is_bound()
            && arena.free_from(index, more) == more
            && arena.try_take(index, more)
            && arena.prepare_part(index, more, span.slices + more).is_ok()
    })
}

/// For slices of a page that stays. If this returns true, they hold zeros after `recommit`.
///
/// # Safety
/// The slices must hold no block, and get none before `recommit`.
#[expect(unsafe_code)]
pub(crate) unsafe fn decommit(span: Span) -> bool {
    let arena = containing(span.start).filter(|it| !it.is_pinned && Opt::PurgeDecommits.is_on());
    arena.is_some_and(|arena| {
        // SAFETY: caller contract.
        let is_done = unsafe { os::protect(span.start, span.size()) };
        for part in parts(arena.index_of(span.start), span.slices).filter(|_| is_done) {
            arena.did_decommit(part.group, part.mask);
        }
        if is_done {
            stats::did_purge(span.size());
        }
        is_done
    })
}

pub(crate) fn recommit(span: Span) -> bool {
    containing(span.start)
        .is_some_and(|it| it.commit_exactly(it.index_of(span.start), span.slices, true))
}

/// Only a hint. The system takes time for each page that it is asked about.
fn is_resident(address: usize) -> bool {
    let page = os::page_size();
    os::resident_units(address / page * page, 1, page) != 0
}

/// Slices of mappings that were resident when they were freed. `zeroed` clears as many, since they will be filled too.
static FILLED_SLICES: AtomicUsize = AtomicUsize::new(0);

/// Where a purge keeps the contents, clears those of `count` units that are resident. Otherwise `calloc` would have to,
/// and the system could no longer take them. Returns a bit for each.
///
/// # Safety
/// The range must be whole system pages whose contents nothing needs.
#[expect(unsafe_code)]
pub(crate) unsafe fn clear_before_purge(start: usize, count: usize, unit: usize) -> u64 {
    // ASAN may have poisoned the range.
    if !os::PURGE_KEEPS_CONTENTS || cfg!(bun_asan) {
        return 0;
    }
    let size = count * unit;
    if size >= 16 * SLICE
        && ![0, size / 2, size - 1]
            .iter()
            .any(|it| is_resident(start + it))
    {
        return 0;
    }
    let resident = os::resident_units(start, count, unit);
    for run in bits::runs(resident) {
        // SAFETY: caller contract.
        unsafe { at::<u8>(start + run.start * unit).write_bytes(0, run.len() * unit) };
    }
    resident
}

/// Zeroes the first `size` bytes of a new claim without making most of it resident. May return a new mapping instead.
#[expect(unsafe_code)]
pub(crate) fn zeroed(claim: Claim, size: usize, align: usize) -> Option<Claim> {
    let Some(arena) = containing(claim.span.start) else {
        return Some(claim);
    };
    let (index, slices) = (arena.index_of(claim.span.start), claim.span.slices);
    let nonzero_spans = || {
        parts(index, claim.nonzero_slices).flat_map(|part| {
            let group = &arena.groups[part.group];
            bits::runs((group.dirty.get() | group.stale.get()) & part.mask).map(move |run| Span {
                start: arena.start + part.group * GROUP + run.start * SLICE,
                slices: run.len(),
            })
        })
    };
    // A dirty slice may never have been touched. It may also be swapped out, so this does not show that it holds zeros.
    let absent = |it: Span| it.slices * usize::from(!is_resident(it.start + it.size() / 2));
    let spend = |filled: usize| filled.checked_sub(slices);
    let is_mostly_absent = || nonzero_spans().map(absent).sum::<usize>() > slices / 2;
    let undo_prepare = || {
        let clean = |it: Part| bits::count(!arena.groups[it.group].dirty.get() & it.mask);
        stats::COMMITTED.sub(parts(index, slices).map(clean).sum::<usize>() * SLICE);
    };
    let may_purge = !arena.is_pinned && Opt::PurgeDelay.get() >= 0;
    let may_decommit = cfg!(windows) && may_purge && Opt::PurgeDecommits.is_on();
    if may_decommit && size >= 16 << 20 && is_mostly_absent() {
        undo_prepare();
        parts(index, slices).for_each(|it| arena.purge_taken(it.group, it.mask));
        return arena.prepare(index, slices).ok();
    }
    if os::PURGE_KEEPS_CONTENTS
        && is_mostly_absent()
        && FILLED_SLICES.try_update(Relaxed, Relaxed, spend).is_err()
        && let Some(mapped) = map(slices, align.max(SLICE))
    {
        undo_prepare();
        arena.put_back(index, slices);
        return Some(mapped);
    }
    for span in nonzero_spans() {
        let wanted = (claim.span.start + size).saturating_sub(span.start);
        // SAFETY: the span is in the claim, which holds no block yet.
        unsafe {
            // A page that `clear` only read faults again when it is written, and that interrupts the other threads.
            let absent = os::absent_tail(span.start, span.slices, SLICE);
            let (head, tail) = span.split(span.slices - absent);
            let is_tail_zero = absent != 0 && may_purge && discard(tail.start, tail.size());
            let rest = if is_tail_zero { head } else { span };
            os::clear(rest.start, rest.size().min(wanted));
        }
    }
    Some(Claim {
        nonzero_slices: 0,
        ..claim
    })
}

/// A span that is in no arena.
#[cold]
fn map(slices: usize, align: usize) -> Option<Claim> {
    if Opt::DisallowOsAlloc.is_on() {
        return None;
    }
    let start = os::reserve_aligned(slices * SLICE, align)?;
    stats::did_map(slices * SLICE);
    stats::COMMITTED.add(slices * SLICE);
    Some(Claim::untouched(Span { start, slices }))
}

/// A span that is in no arena and that faults after `accessible` bytes, a multiple of the page size.
#[expect(unsafe_code)]
pub(crate) fn map_guarded(accessible: usize) -> Option<Claim> {
    let claim = map(accessible / SLICE + 1, SLICE)?;
    // SAFETY: the mapping was just made.
    unsafe {
        if !os::protect(
            claim.span.start + accessible,
            claim.span.size() - accessible,
        ) {
            release(claim.span, Contents::UNTOUCHED);
            return None;
        }
    }
    Some(claim)
}

/// Like `release`, for a span from `map_guarded`. Its address keeps faulting for a while.
#[expect(unsafe_code)]
pub(crate) unsafe fn quarantine(span: Span) {
    static SPANS: [AtomicUsize; 256] = [const { AtomicUsize::new(0) }; 256];
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    // SAFETY: the caller is done with the span.
    unsafe {
        os::purge(span.start, span.size(), true);
        os::protect(span.start, span.size());
    }
    let slot = &SPANS[NEXT.fetch_add(1, Relaxed) % SPANS.len()];
    let oldest = slot.swap(((span.start / SLICE) << 32) | span.slices, SeqCst);
    let oldest = Span {
        start: (oldest >> 32) * SLICE,
        slices: oldest as u32 as usize,
    };
    if oldest.slices != 0 {
        // SAFETY: an earlier caller was done with it, and the swap gave it to this one alone.
        unsafe { release(oldest, Contents::UNTOUCHED) };
    }
}

/// # Safety
/// The span must be claimed, and not be used again. It may be part of a claim only if it is in an arena.
#[inline]
#[expect(unsafe_code)]
pub(crate) unsafe fn release(span: Span, contents: Contents) {
    if let Some(arena) = containing(span.start) {
        arena.release(span, contents);
        return scavenger::did_release(span.slices);
    }
    if os::PURGE_KEEPS_CONTENTS && is_resident(span.start + span.size() / 2) {
        FILLED_SLICES.update(Relaxed, Relaxed, |it| (it + span.slices).min(1024));
    }
    // No purge comes for its record.
    map::find(span.start).inspect(|record| _ = record.give_back_bitmap());
    os::asan::unpoison(span.start, span.size());
    // SAFETY: a span outside the arenas is a whole mapping, which the caller is done with.
    unsafe { os::release(span.start, span.size()) };
    stats::RESERVED.sub(span.size());
    stats::COMMITTED.sub(span.size());
}

/// Gives the system part of a claimed span, which stays accessible. Returns whether it holds zeros now.
///
/// # Safety
/// The range must be whole system pages whose contents nothing needs.
#[expect(unsafe_code)]
pub(crate) unsafe fn discard(start: usize, size: usize) -> bool {
    if containing(start).is_some_and(|arena| arena.is_pinned) {
        return false;
    }
    stats::did_purge(size);
    // SAFETY: caller contract.
    unsafe { os::discard(start, size) != os::Purged::Undefined }
}

#[cfg(all(test, not(miri)))]
#[expect(unsafe_code)]
mod tests {
    extern crate std;

    use super::*;
    use std::vec::Vec;

    #[test]
    fn a_search_skips_no_run_that_fits() {
        crate::thread::init_process();
        let traits = Traits {
            is_committed: true,
            is_pinned: true,
            is_zero: true,
            is_exclusive: true,
            has_objects: false,
            sparse_in: None,
        };
        // SAFETY: nothing touches the slices of an arena that no heap has.
        let arena = unsafe { Arena::adopt(1 << 45, 200 * GROUP, traits) }.unwrap();
        let length = |random: u64| 1 + (random >> 8) as usize % (2 << (random % 13));
        let replace = |taken: &mut Vec<(usize, usize)>, random: u64| match arena.take(
            length(random),
            length(random),
            Want::Any,
        ) {
            Some(run) => taken.push(run),
            None if taken.is_empty() => {}
            None => {
                let (index, count) = taken.swap_remove((random >> 32) as usize % taken.len());
                arena.put_back(index, count);
            }
        };
        let mut lanes = [const { Vec::new() }; 4];
        for round in 0..400 {
            std::thread::scope(|scope| {
                for (taken, lane) in lanes.iter_mut().zip(round * 4..) {
                    scope.spawn(move || {
                        (0..64).for_each(|it| replace(taken, bits::mix(lane * 64 + it)))
                    });
                }
            });
            let (mut run, mut longest) = (0, 0);
            for index in 0..arena.slices {
                run = (run + 1) * arena.free_from(index, 1);
                if run > longest {
                    longest = run;
                    assert_eq!(arena.find(run, Want::Any), Some(index + 1 - run));
                }
            }
            assert_eq!(arena.find(longest + 1, Want::Any), None);
        }
    }

    #[test]
    fn a_search_that_failed_is_only_repeated_after_a_release() {
        let misses = Misses(AtomicU64::new(0));
        (0..2).for_each(|_| assert_eq!(misses.find(9, Want::Any, || None), None));
        assert_eq!(misses.find(9, Want::Any, || Some(1)), None);
        assert_eq!(misses.find(9, Want::Dirty, || Some(1)), Some(1));
        let overtaken_by_a_release = || {
            misses.forget();
            misses.find(99, Want::Any, || None)
        };
        assert_eq!(misses.find(8, Want::Any, overtaken_by_a_release), None);
        assert_eq!(misses.find(9, Want::Any, || Some(1)), Some(1));
    }

    #[test]
    #[cfg(windows)]
    fn the_last_resort_stays_committed() {
        assert!(!crate::mi_malloc(8).is_null());
        // SAFETY: the slice is not used.
        unsafe { release(claim_as_last_resort().unwrap().span, Contents::WRITTEN) };
        purge(true);
        let arena = LAST_RESORT.get().unwrap();
        assert!(parts(0, arena.slices).all(|part| arena.uncommitted(part) == 0));
    }

    #[test]
    #[cfg(windows)]
    fn a_purge_decommits_slices_that_are_not_resident() {
        let traits = Traits {
            is_committed: false,
            is_pinned: false,
            is_zero: true,
            is_exclusive: true,
            has_objects: false,
            sparse_in: None,
        };
        let start = os::reserve(0, 16 * GROUP, false).unwrap();
        // SAFETY: the range was just reserved.
        let arena = unsafe { Arena::adopt(start, 16 * GROUP, traits) }.unwrap();
        let heap = crate::mi_heap_new_in_arena(Some(arena)).unwrap();
        let blocks: Vec<_> = (0..200)
            .map(|_| crate::mi_heap_malloc(heap, 200_000))
            .collect();
        for others in blocks.chunks(8).map(|it| &it[1..]) {
            // SAFETY: the blocks are not used.
            others.iter().for_each(|&it| unsafe { crate::mi_free(it) });
        }
        for kept in blocks.iter().step_by(8) {
            // SAFETY: only this thread uses the heap.
            unsafe { Page::containing(kept.addr()).unwrap().punch_holes() };
        }
        // SAFETY: the blocks are not used.
        unsafe { crate::mi_heap_destroy(heap) };
        crate::mi_collect(true);
        assert!(parts(0, arena.slices).all(|part| arena.uncommitted(part) == part.mask));
    }

    #[test]
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    fn a_purge_gives_back_records_and_bitmaps() {
        let is_resident = |address: usize| {
            let (page, mut state) = (core::ptr::without_provenance_mut(address & !4095), 0);
            // SAFETY: the range is one page.
            unsafe { libc::mincore(page, 1, &raw mut state) == 0 && state & 1 != 0 }
        };
        let heap = crate::mi_heap_new().unwrap();
        let blocks = (0..8000).map(|_| crate::mi_heap_malloc(heap, 16_000).addr());
        let pages = blocks.map(|it| Page::containing(it).unwrap());
        let places: Vec<_> = pages
            .map(|it| [core::ptr::from_ref(it).addr(), it.words().as_ptr().addr()])
            .collect();
        let resident =
            || [0, 1].map(|kind| places.iter().filter(|it| is_resident(it[kind])).count());
        assert_eq!(resident(), [places.len(); 2]);
        // SAFETY: the blocks are not used.
        unsafe { crate::mi_heap_destroy(heap) };
        crate::mi_collect(true);
        assert!(
            resident().iter().all(|&it| it < places.len() / 4),
            "{:?}",
            resident()
        );
    }
}
