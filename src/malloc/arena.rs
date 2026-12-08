//! Address space, handed out in slices without a lock. Memory that is already resident goes first.

use core::sync::atomic::Ordering::{Relaxed, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::class::SLICE;
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::options::Opt;
use crate::{bits, os, report, scavenger, stats};

/// A page's record has 32 bits for the number of its slice.
pub(crate) const ADDRESS_LIMIT: usize = SLICE << 32;
const GROUP: usize = 64 * SLICE;
/// JavaScriptCore counts on this size when `arena_reserve` is refused: `askForAddressSpaceToStart`.
const FALLBACK_SIZE: usize = 128 << 20;
const COMMIT_AHEAD: usize = 7;
pub(crate) const LIGHT_UNITS: u64 = 0b1111;

/// A bit for each of 64 slices. Only the thread that set a bit of `used` changes that bit of the next four.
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
    /// Free and dirty since the last purge.
    aged: AtomicU64,
    is_a_home: AtomicBool,
}

impl Record for Group {}

/// A bit for each of 64 groups, to skip them in a search.
#[repr(C)]
struct Summary {
    may_be_dirty: AtomicU64,
    full: AtomicU64,
}

impl Record for Summary {}

pub struct Arena {
    start: usize,
    slices: usize,
    groups: &'static [Group],
    summaries: &'static [Summary],
    starts_uncommitted: bool,
    is_pinned: bool,
    is_exclusive: bool,
    next: Link<Arena>,
}

#[derive(Clone, Copy)]
pub(crate) struct Traits {
    pub(crate) is_committed: bool,
    pub(crate) is_pinned: bool,
    pub(crate) is_zero: bool,
    pub(crate) is_exclusive: bool,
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
            arena.groups[self.group.get()].is_a_home.set(false);
        }
    }

    #[inline]
    fn take(&self, least: usize, most: usize, first: Want) -> Option<Taken> {
        /// Another thread's home is only worth sharing for this many resident slices.
        const WORTH_SHARING: usize = 6;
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
                if available == 0 {
                    arena.skip_from_now_on(index, want);
                }
                bits::first(bits::run_starts(available, least))?;
                if group.is_a_home.get() || group.is_a_home.swap(true, Relaxed) {
                    let is_worth_it =
                        want == Want::Dirty && bits::count(available) >= WORTH_SHARING;
                    return is_worth_it.then(|| take(arena, index))?;
                }
                self.leave();
                self.arena.set(Some(arena));
                self.group.set(index);
                take(arena, index)
            };
            let at_home = self
                .arena
                .get()
                .and_then(|arena| take(arena, self.group.get()));
            let mut shared = all().filter(|arena| !arena.is_exclusive);
            at_home.or_else(|| {
                shared.find_map(|arena| arena.candidates(want).find_map(|it| move_to(arena, it)))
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
}

static FIRST: Link<Arena> = Link::none();
/// Only for slabs, once all else fails: a program can catch the failure of a large block, but not of most small ones.
static LAST_RESORT: Link<Arena> = Link::none();
pub(crate) static GROW_LOCK: Lock = Lock::new();
pub(crate) static PURGE_LOCK: Lock = Lock::new();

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
        }
    }

    #[inline]
    fn purgeable(&self) -> u64 {
        self.available(Want::Any) & self.dirty.get()
    }
}

impl Arena {
    /// # Safety
    /// The range must be mapped for good, be as `traits` says and be used by nothing else.
    pub(crate) unsafe fn adopt(
        start: usize,
        size: usize,
        traits: Traits,
    ) -> Option<&'static Arena> {
        let _guard = GROW_LOCK.lock();
        Arena::add(start, size, traits)
    }

    fn add(start: usize, size: usize, traits: Traits) -> Option<&'static Arena> {
        let end = start.checked_add(size).filter(|&it| it <= ADDRESS_LIMIT)?;
        let start = start.next_multiple_of(SLICE);
        let slices = Some(end.checked_sub(start)? / SLICE).filter(|&it| it > 0)?;
        let groups = meta::zeroed_slice::<Group>(slices.div_ceil(64))?;
        let summaries = meta::zeroed_slice::<Summary>(groups.len().div_ceil(64))?;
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
            next: Link::none(),
        })?;
        all().last().map_or(&FIRST, |it| &it.next).set(Some(arena));
        Some(arena)
    }

    /// The caller has `GROW_LOCK`.
    fn reserve(size: usize, os_page_size: Option<usize>) -> Option<&'static Arena> {
        static NEXT_ADDRESS: AtomicUsize = AtomicUsize::new(0);
        let size = size.min(ADDRESS_LIMIT).next_multiple_of(GROUP);
        let large = os_page_size.and_then(|page_size| os::reserve_large(size, page_size));
        let is_committed = match Opt::ArenaEagerCommit.get() {
            _ if large.is_some() => true,
            2 => os::has_overcommit(),
            setting => setting == 1,
        };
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
        };
        let set_aside = GROUP * usize::from(LAST_RESORT.get().is_none() && size >= 8 * GROUP);
        let Some(arena) = Arena::add(start, size - set_aside, traits) else {
            // SAFETY: the mapping was just made.
            unsafe { os::release(start, size) };
            return None;
        };
        if set_aside != 0 {
            let traits = Traits {
                is_exclusive: true,
                ..traits
            };
            LAST_RESORT.set(Arena::add(start + size - set_aside, set_aside, traits));
        }
        if Opt::AllowThp.is_on() {
            os::prefer_huge_pages(start, size);
        }
        NEXT_ADDRESS.set(hint + size + GROUP);
        stats::did_map(size);
        Some(arena)
    }

    #[inline]
    fn index_of(&self, address: usize) -> usize {
        address.wrapping_sub(self.start) / SLICE
    }

    pub(crate) fn is_in_use(&self, address: usize) -> bool {
        let index = self.index_of(address);
        self.groups[index / 64].used.get() & (1 << (index % 64)) != 0
    }

    #[inline]
    fn candidates(&self, want: Want) -> impl Iterator<Item = usize> {
        let summaries = self.summaries.iter().enumerate();
        summaries.flat_map(move |(index, summary)| {
            let groups = match want {
                Want::Dirty => summary.may_be_dirty.load(SeqCst),
                Want::Sparse | Want::Any => !summary.full.load(SeqCst),
            };
            bits::ones(groups).map(move |bit| index * 64 + bit)
        })
    }

    /// Takes the group out of the summary, unless a slice was freed meanwhile.
    #[cold]
    fn skip_from_now_on(&self, group: usize, want: Want) {
        let (summary, bit) = (&self.summaries[group / 64], 1 << (group % 64));
        let left = || match want {
            Want::Dirty => self.groups[group].purgeable(),
            Want::Sparse | Want::Any => self.groups[group].available(Want::Any),
        };
        match want {
            _ if left() != 0 => return,
            Want::Dirty => clear_bits(&summary.may_be_dirty, bit),
            Want::Sparse | Want::Any => set_bits(&summary.full, bit),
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
    }

    #[inline]
    fn find(&self, count: usize, want: Want) -> Option<usize> {
        // The available slices that reach the end of the last group looked at.
        let mut run = 0..0;
        for group in self.candidates(want) {
            let available = self.groups[group].available(want);
            if available == 0 {
                self.skip_from_now_on(group, want);
                continue;
            }
            let base = group * 64;
            if run.end != base {
                run = base..base;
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

    /// Commits slices that the caller took, and a few after them to save the next calls.
    #[cold]
    fn commit(&self, index: usize, count: usize) -> bool {
        let ahead = self.free_from(index + count, COMMIT_AHEAD);
        let ahead = ahead * usize::from(self.try_take(index + count, ahead));
        stats::COMMIT_CALLS.fetch_add(1, Relaxed);
        // SAFETY: the slices are in the arena.
        let is_done = unsafe { os::commit(self.start + index * SLICE, (count + ahead) * SLICE) };
        for part in parts(index, count + ahead).filter(|_| is_done) {
            let changed = &self.groups[part.group].commit_changed;
            changed.fetch_xor(self.uncommitted(part), Relaxed);
        }
        self.put_back(index + count, ahead);
        is_done
    }

    /// Makes slices that the caller took ready for use, or puts them back.
    #[inline]
    fn prepare(&self, index: usize, slices: usize) -> Option<Claim> {
        let is_committed = parts(index, slices).all(|part| self.uncommitted(part) == 0);
        if !is_committed && !self.commit(index, slices) {
            self.put_back(index, slices);
            return None;
        }
        let start = self.start + index * SLICE;
        let mut claim = Claim::untouched(Span { start, slices });
        let mut clean = 0;
        for part in parts(index, slices) {
            let group = &self.groups[part.group];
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
        Some(claim)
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
            let place = |word: u64| {
                let own = (word.cast_signed() >> part.offset.min(63)).cast_unsigned();
                (own << part.mask.trailing_zeros()) & part.mask
            };
            set_bits(&group.dirty, place(contents.resident));
            match contents.is_light {
                true => set_bits(&group.light, part.mask),
                false => clear_bits(&group.light, place(contents.resident)),
            }
            set_bits(&group.stale, place(contents.nonzero & !contents.resident));
            let dirty = group.dirty.get() & part.mask;
            clean += bits::count(part.mask & !dirty);
            if Opt::PurgeDelay.get() == 0 && !self.is_pinned {
                self.purge_taken(part.group, dirty);
            }
        }
        stats::COMMITTED.sub(clean * SLICE);
        self.put_back(index, span.slices);
    }

    /// `mask` has dirty slices that the caller took and that hold no block.
    fn purge_taken(&self, index: usize, mask: u64) {
        let group = &self.groups[index];
        for run in bits::runs(mask) {
            let start = self.start + index * GROUP + run.start * SLICE;
            let (size, mask) = (run.len() * SLICE, bits::range(run.start, run.end));
            // SAFETY: the slices are in the arena, and only the caller can hand them out.
            let purged = unsafe { os::purge(start, size, Opt::PurgeDecommits.is_on()) };
            clear_bits(&group.dirty, mask);
            clear_bits(&group.aged, mask);
            match purged {
                os::Purged::Undefined => set_bits(&group.stale, mask),
                _ => clear_bits(&group.stale, mask),
            }
            #[cfg(windows)]
            if purged == os::Purged::Decommitted {
                group.commit_changed.fetch_xor(mask, Relaxed);
            }
            stats::did_purge(size);
            stats::COMMITTED.sub(size);
        }
    }

    fn purge(&self, everything: bool, granule: usize) {
        for index in self.candidates(Want::Dirty) {
            let group = &self.groups[index];
            let aged = if everything { !0 } else { group.aged.get() };
            let due = bits::whole_groups(group.purgeable() & aged, granule);
            if due != 0 {
                let taken = due & !group.used.fetch_or(due, SeqCst);
                self.purge_taken(index, taken & group.dirty.get());
                group.used.fetch_and(!taken, SeqCst);
                self.announce(index);
            }
            let left = group.purgeable();
            group.aged.set(left);
            if left == 0 {
                self.skip_from_now_on(index, Want::Dirty);
            } else if bits::whole_groups(left, granule) != 0 {
                scavenger::schedule_purge();
            }
        }
    }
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
    let _guard = PURGE_LOCK.lock();
    stats::ARENA_PURGES.fetch_add(1, Relaxed);
    for arena in all().filter(|arena| !arena.is_pinned) {
        arena.purge(everything, granule / SLICE);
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

type Taken = (&'static Arena, (usize, usize));

#[inline]
fn search(only: Option<&'static Arena>, least: usize, most: usize) -> Option<Taken> {
    [Want::Dirty, Want::Any].into_iter().find_map(|want| {
        let take = |arena: &'static Arena| Some((arena, arena.take(least, most, want)?));
        match only {
            Some(arena) => take(arena),
            None => all().filter(|it| !it.is_exclusive).find_map(take),
        }
    })
}

#[cold]
fn search_again_or_grow(only: Option<&'static Arena>, slices: usize) -> Option<Taken> {
    let _growing = GROW_LOCK.lock();
    {
        // A purge takes the slices it works on.
        let _no_purge = PURGE_LOCK.lock();
        if let Some(taken) = search(only, slices, slices) {
            return Some(taken);
        }
    }
    let step = Opt::ArenaReserve.amount().min(ADDRESS_LIMIT);
    if only.is_some() || step == 0 || Opt::DisallowOsAlloc.is_on() {
        return None;
    }
    let needed = (slices + 1) * SLICE;
    let size = (step << (all().count() / 8).min(4)).max(needed);
    let arena = Arena::reserve(size, large_page_size()).or_else(|| {
        let is_worth_trying = (needed..size).contains(&FALLBACK_SIZE);
        is_worth_trying.then(|| Arena::reserve(FALLBACK_SIZE, None))?
    })?;
    Some((arena, arena.take(slices, slices, Want::Any)?))
}

/// From `least` to `most` slices. A page that `may_stay_empty` leaves resident slices to those that will fill them.
#[inline]
pub(crate) fn claim(
    only: Option<&'static Arena>,
    least: usize,
    most: usize,
    may_stay_empty: bool,
) -> Option<Claim> {
    let is_too_large = least > 64 && least * SLICE > Opt::ArenaMaxObjectSize.amount();
    if only.is_none() && (is_too_large || Opt::DisallowArenaAlloc.is_on()) {
        return map(least, SLICE);
    }
    let first = if may_stay_empty {
        Want::Sparse
    } else {
        Want::Dirty
    };
    let at_home =
        (only.is_none() && least <= 8).then(|| os::tls::get().home.take(least, most, first));
    let taken = at_home.flatten().or_else(|| search(only, least, most));
    match taken.or_else(|| search_again_or_grow(only, least)) {
        Some((arena, (index, slices))) => arena.prepare(index, slices),
        None if only.is_some() => None,
        None => map(least, SLICE),
    }
}

#[cold]
pub(crate) fn claim_as_last_resort() -> Option<Claim> {
    claim(Some(LAST_RESORT.get()?), 1, 1, false)
}

/// `align` is more than a slice.
#[cold]
pub(crate) fn claim_aligned(
    only: Option<&'static Arena>,
    slices: usize,
    align: usize,
) -> Option<Claim> {
    let padded = slices + align / SLICE - 1;
    let taken = (only.is_some() || align <= GROUP).then(|| search(only, padded, padded));
    let Some((arena, (index, _))) = taken.flatten() else {
        return only.is_none().then(|| map(slices, align))?;
    };
    let aligned = arena.index_of((arena.start + index * SLICE).next_multiple_of(align));
    arena.put_back(index, aligned - index);
    arena.put_back(aligned + slices, index + padded - aligned - slices);
    arena.prepare(aligned, slices)
}

/// Takes the `more` slices after `span`.
pub(crate) fn extend(span: Span, more: usize) -> bool {
    containing(span.start).is_some_and(|arena| {
        let index = arena.index_of(span.start) + span.slices;
        arena.free_from(index, more) == more
            && arena.try_take(index, more)
            && arena.prepare(index, more).is_some()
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
pub(crate) unsafe fn release(span: Span, contents: Contents) {
    if let Some(arena) = containing(span.start) {
        arena.release(span, contents);
        return scavenger::did_release(span.slices);
    }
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
pub(crate) unsafe fn discard(start: usize, size: usize) -> bool {
    if containing(start).is_some_and(|arena| arena.is_pinned) {
        return false;
    }
    stats::did_purge(size);
    // SAFETY: caller contract.
    unsafe { os::discard(start, size) != os::Purged::Undefined }
}
