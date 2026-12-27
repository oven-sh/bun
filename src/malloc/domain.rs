//! Domains: an address that held a block of one domain never holds a block of another. Only with `bun_hardened_malloc`.
//!
//! Each domain has a window of the address space, where nothing is mapped until it is used, and is unmapped again when it
//! is free. In a domain of typed heaps, each plot or group is bound for good to the one heap and size that first needs it.

use core::sync::atomic::Ordering::{Acquire, Relaxed, Release, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU16, AtomicU32, AtomicU64, AtomicUsize};

use crate::arena::{self, Arena, GRANULE, GROUP, Taken, Traits};
use crate::cell::{Link, Plain};
use crate::class::{self, CLASSES, HUGE, SLAB_CLASSES};
use crate::heap::Heap;
use crate::meta::{self, Record};
use crate::{os, report};

pub(crate) const ENABLED: bool = cfg!(bun_hardened_malloc);

/// With the last one, in which there are no heaps.
pub(crate) const COUNT: usize = 13;
const WINDOW: usize = 2 << 40;
/// Below are the hints of other allocators. Above are, on x64, the executable and what the kernel maps. Where the stack has
/// no limit, arm64's kernel maps from 64 TiB up.
pub(crate) const START: usize = if cfg!(target_arch = "aarch64") {
    38
} else {
    48
} << 40;
pub(crate) const END: usize = START + COUNT * WINDOW;

/// Costs no memory but the arena's records, which are 1/65536 of it and not resident until they are used.
const FIRST_ARENA: usize = 4 << 30;

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub(crate) enum HeapKind {
    Ordinary = 1,
    Typed = 2,
}

struct Domain {
    /// The `HeapKind` of the first heap that entered, 0 until then.
    kind: AtomicU8,
    /// Where the next arena goes. Never goes back.
    next_address: AtomicUsize,
    arenas: AtomicUsize,
    /// The arena that new groups come from, and how many it gave. Only for typed heaps.
    newest: Link<Arena>,
    groups_bound: AtomicUsize,
}

impl Record for Domain {}

static DOMAINS: [Domain; COUNT] = [const { Domain::ZERO }; COUNT];

/// The domain whose window has the address.
#[inline]
pub(crate) fn of(address: usize) -> Option<usize> {
    let domain = address.wrapping_sub(START) / WINDOW;
    (ENABLED && domain < COUNT).then_some(domain)
}

/// How much is mapped in the window of each domain. `MAP_LOCK` is for changes.
pub(crate) static MAPPED: [AtomicUsize; COUNT] = [const { AtomicUsize::new(0) }; COUNT];

fn first_address(domain: usize) -> usize {
    /// `map` finds the records of 4 GiB quickly, by the low bits of the address. So each domain starts elsewhere in those.
    const STRIDE: usize = (4 << 30) / COUNT / GROUP * GROUP;
    /// Where in those the first domain starts. Set once, under `GROW_LOCK`.
    static OFFSET: AtomicUsize = AtomicUsize::new(0);
    if OFFSET.get() == 0 {
        OFFSET.set((os::random() as usize % (4 << 30)) / GROUP * GROUP + 1);
    }
    let low = (OFFSET.get() - 1 + domain * STRIDE) % (4 << 30);
    let high = (os::random() as usize % (WINDOW / 2)) & !((4 << 30) - 1);
    START + domain * WINDOW + high + low + GROUP
}

/// Adds an arena with room for `size` bytes. The caller has `GROW_LOCK`.
pub(crate) fn add_arena(domain: usize, size: usize) -> Option<&'static Arena> {
    // The warning below is how a file is told to have domains: `binaryExpectations` in scripts/build.
    if !ENABLED {
        return None;
    }
    let it = &DOMAINS[domain];
    let start = match it.next_address.get() {
        0 => first_address(domain),
        next => next,
    };
    let size = size.checked_next_multiple_of(GROUP)?;
    let room = (START + (domain + 1) * WINDOW).checked_sub(start + 2 * GROUP)?;
    let usual = FIRST_ARENA << it.arenas.get().min(6);
    if size > room {
        report::warn(format_args!(
            "the address window of domain {domain} is full"
        ));
        return None;
    }
    let size = usual.max(size).min(room / GROUP * GROUP);
    let traits = Traits {
        is_committed: false,
        is_pinned: false,
        is_zero: true,
        is_exclusive: domain != 0,
        has_objects: false,
        sparse_in: Some(domain as u8),
    };
    let arena = Arena::add(start, size, traits)?;
    // A gap that stays inaccessible.
    it.next_address.set(start + size + GROUP);
    it.arenas.set(it.arenas.get() + 1);
    it.newest.set(Some(arena));
    it.groups_bound.set(0);
    Some(arena)
}

/// Address space of the main heap's domain that no arena has. The caller has `GROW_LOCK`, and has added an arena.
pub(crate) fn set_aside(size: usize) -> Option<usize> {
    let next = &DOMAINS[0].next_address;
    let start = next.get();
    next.set(start + size + GROUP);
    let _guard = arena::MAP_LOCK.lock();
    os::map_at(start, size, os::MapFor::SmallBlocks).ok()?;
    Some(start)
}

/// Makes `heap`, which has allocated nothing yet, a heap of the domain. All heaps of a domain are typed, or none is: what
/// an ordinary heap gives back to its arenas, any heap of the domain can take.
pub(crate) fn enter(heap: &'static Heap, domain: usize, kind: HeapKind) -> Option<()> {
    let it = DOMAINS.get(domain).filter(|_| domain + 1 < COUNT)?;
    if domain == 0 {
        return (kind == HeapKind::Ordinary).then_some(());
    }
    if let Err(other) = it.kind.compare_exchange(0, kind as u8, SeqCst, SeqCst)
        && other != kind as u8
    {
        return None;
    }
    let typed = match kind {
        HeapKind::Typed => Some(Binding::new(domain)?),
        HeapKind::Ordinary => None,
    };
    heap.typed.set(typed);
    heap.domain.set(domain as u8);
    Some(())
}

/// A huge page has a whole number of slices from 1 to 8, or 5 to 8 times a power of two.
const HUGE_SIZES: usize = 8 + 4 * 16;
const OWNERS: usize = CLASSES + HUGE_SIZES;

fn huge_size(slices: usize) -> Option<(usize, usize)> {
    if slices <= 8 {
        return Some((slices - 1, slices));
    }
    let shift = (slices - 1).ilog2() as usize - 2;
    let eighths = ((slices - 1) >> shift) + 1;
    let index = 8 + (shift - 1) * 4 + eighths - 5;
    (index < HUGE_SIZES).then_some((index, eighths << shift))
}

/// A plot is an owner's first granule, in a group of its heap. The granule behind it is never mapped.
const PLOT_STRIDE: u32 = 2 * GRANULE as u32;
/// The `Bound::owner` of a group of plots.
const PLOTS: u16 = u16::MAX;
const _: () = assert!(MAX_TYPED_HEAPS * OWNERS < PLOTS as usize);

/// What pages of one size of one typed heap are made of: the plot and the groups of slices that are bound to it.
struct Owner {
    /// As a slice of the window, or 0.
    plot: AtomicU32,
    /// Groups before this one have no room. 0 for the first one. Above it, a version that each release changes.
    hint: AtomicU64,
    first: AtomicU32,
    last: AtomicU32,
}

/// The groups of a typed heap.
pub(crate) struct Binding {
    domain: AtomicU8,
    number: AtomicU32,
    /// The next plot, as a slice of the window. At the start of a group there is none left.
    next_plot: AtomicU32,
    owners: [Owner; OWNERS],
}

impl Record for Binding {}

const MAX_TYPED_HEAPS: usize = 64;
static BINDINGS: [Link<Binding>; MAX_TYPED_HEAPS] = [const { Link::none() }; MAX_TYPED_HEAPS];
static BINDING_COUNT: AtomicUsize = AtomicUsize::new(0);

impl Binding {
    fn new(domain: usize) -> Option<&'static Binding> {
        let _guard = arena::GROW_LOCK.lock();
        let number = BINDING_COUNT.get();
        let slot = BINDINGS.get(number)?;
        let binding: &'static Binding = meta::zeroed()?;
        binding.domain.set(domain as u8);
        binding.number.set(number as u32);
        slot.set(Some(binding));
        BINDING_COUNT.set(number + 1);
        Some(binding)
    }
}

/// The only slices that pages of one size of a typed heap may have: in its groups, in cells of so many slices.
#[derive(Clone, Copy)]
pub(crate) struct Cells {
    binding: &'static Binding,
    owner: usize,
    pub(crate) slices: usize,
}

impl Cells {
    pub(crate) fn of(binding: &'static Binding, class: usize, slices: usize) -> Option<Cells> {
        let (owner, slices) = match class {
            HUGE => {
                let (index, slices) = huge_size(slices)?;
                (CLASSES + index, slices)
            }
            ..SLAB_CLASSES => (class, 1),
            _ => (class, 64 >> (class::SLICE_SHIFT - class::unit_shift(class))),
        };
        Some(Cells {
            binding,
            owner,
            slices,
        })
    }

    fn domain(self) -> usize {
        self.binding.domain.get().into()
    }

    fn owner(self) -> &'static Owner {
        &self.binding.owners[self.owner]
    }

    fn take_in_plot(self, plot: u32, must_be_mapped: bool) -> Option<Taken> {
        let (arena, group) = locate(self.domain(), plot / 64)?;
        let first = group * 64 + plot as usize % 64;
        let slice = arena.take_cell((first, GRANULE), self.slices, must_be_mapped)?;
        Some((arena, (slice, self.slices)))
    }

    /// `must_be_mapped` when the system has no memory for what is not.
    pub(crate) fn take(self, must_be_mapped: bool) -> Option<Taken> {
        let owner = self.owner();
        if let plot @ 1.. = owner.plot.load(Acquire)
            && let Some(taken) = self.take_in_plot(plot, must_be_mapped)
        {
            return Some(taken);
        }
        let state = owner.hint.load(SeqCst);
        let first = match state as u32 {
            0 => owner.first.load(Acquire),
            group => group,
        };
        let (mut group, mut last) = (first, first);
        while group != 0 {
            let (arena, index) = locate(self.domain(), group)?;
            if let Some(slice) = arena.take_cell((index * 64, 64), self.slices, must_be_mapped) {
                if !must_be_mapped {
                    self.move_hint(state, group);
                }
                return Some((arena, (slice, self.slices)));
            }
            last = group;
            group = arena.binding_of(index).next.load(Acquire);
        }
        if !must_be_mapped {
            self.move_hint(state, last);
        }
        None
    }

    #[inline]
    fn move_hint(self, state: u64, group: u32) {
        if state as u32 != group {
            let next = state >> 32 << 32 | u64::from(group);
            _ = (self.owner().hint).compare_exchange(state, next, SeqCst, Relaxed);
        }
    }

    /// The caller has `GROW_LOCK`.
    fn new_groups(self, count: usize) -> Option<(&'static Arena, usize)> {
        let domain = &DOMAINS[self.domain()];
        let has_room = |it: &&'static Arena| domain.groups_bound.get() + count <= it.group_count();
        let arena = match domain.newest.get().filter(has_room) {
            Some(arena) => arena,
            None => add_arena(self.domain(), count * GROUP)?,
        };
        let index = domain.groups_bound.get();
        domain.groups_bound.set(index + count);
        Some((arena, index))
    }

    /// The caller has `GROW_LOCK` and `PURGE_LOCK`.
    fn bind_plot(self) -> Option<Taken> {
        let next = &self.binding.next_plot;
        loop {
            if next.get().is_multiple_of(64) {
                let (arena, index) = self.new_groups(1)?;
                arena.binding_of(index).owner.store(PLOTS, Release);
                next.set(number_of(arena, index) * 64);
            }
            let plot = next.get();
            next.set(plot + PLOT_STRIDE);
            // Fails in a group that the arena gave up.
            if let Some(taken) = self.take_in_plot(plot, false) {
                self.owner().plot.store(plot, Release);
                return Some(taken);
            }
        }
    }

    /// Binds a plot or new groups. The caller has `GROW_LOCK` and `PURGE_LOCK`.
    pub(crate) fn grow(self) -> Option<Taken> {
        let owner = self.owner();
        if self.slices <= GRANULE && owner.plot.get() == 0 {
            return self.bind_plot();
        }
        let count = self.slices.div_ceil(64);
        let (arena, index) = self.new_groups(count)?;
        let head = number_of(arena, index);
        let before = owner.last.get();
        let ordinal = match before {
            0 => 0,
            _ => {
                let (arena, index) = locate(self.domain(), before)?;
                arena.binding_of(index).ordinal.get() + 1
            }
        };
        let id = self.binding.number.get() as usize * OWNERS + self.owner + 1;
        for group in index..index + count {
            let binding = arena.binding_of(group);
            binding.ordinal.set(ordinal);
            binding.head.set(head);
            binding.owner.store(id as u16, Release);
        }
        // Nothing but a purge takes other slices of a typed domain, and the group is not on the list yet.
        let slice = arena.take_cell((index * 64, 64), self.slices, false)?;
        match before {
            0 => owner.first.store(head, Release),
            _ => {
                let (arena, index) = locate(self.domain(), before)?;
                arena.binding_of(index).next.store(head, Release);
            }
        }
        owner.last.set(head);
        Some((arena, (slice, self.slices)))
    }
}

/// What a group is bound to. All zeros if it is bound to nothing.
pub(crate) struct Bound {
    owner: AtomicU16,
    /// Not about the binding. It is here so that a `Group` has 64 bytes.
    pub(crate) is_a_home: AtomicBool,
    /// Nor is this: whether a released span may have used one of the group's records. A huge block only uses its first.
    pub(crate) has_records: AtomicBool,
    /// The first of the groups that make up a cell of more than 64 slices, or else this one.
    head: AtomicU32,
    /// How many of its owner's groups were bound before.
    ordinal: AtomicU32,
    /// The owner's next group.
    next: AtomicU32,
}

impl Bound {
    pub(crate) fn is_bound(&self) -> bool {
        self.owner.load(Acquire) != 0
    }

    pub(crate) fn has_plots(&self) -> bool {
        self.owner.load(Acquire) == PLOTS
    }

    /// The group has room again.
    pub(crate) fn did_release(&self, start: usize) {
        let id = Some(self.owner.load(Acquire)).filter(|&it| it != PLOTS);
        let (Some(id), Some(domain)) = (id.and_then(|it| it.checked_sub(1)), of(start)) else {
            return;
        };
        let binding = BINDINGS[id as usize / OWNERS].get();
        let Some(owner) = binding.map(|it| &it.owners[id as usize % OWNERS]) else {
            return;
        };
        let is_after = |group: u32| {
            group != 0
                && locate(domain, group).is_some_and(|(arena, index)| {
                    arena.binding_of(index).ordinal.get() > self.ordinal.get()
                })
        };
        let next = |state: u64| {
            let group = match state as u32 {
                group if is_after(group) => self.head.get(),
                group => group,
            };
            Some(((state >> 32).wrapping_add(1) << 32) | u64::from(group))
        };
        _ = owner.hint.try_update(SeqCst, SeqCst, next);
    }
}

/// Never 0.
fn number_of(arena: &Arena, index: usize) -> u32 {
    ((arena.start() % WINDOW) / GROUP + index) as u32
}

fn locate(domain: usize, group: u32) -> Option<(&'static Arena, usize)> {
    let address = START + domain * WINDOW + group as usize * GROUP;
    let arena = arena::containing(address)?;
    Some((arena, (address - arena.start()) / GROUP))
}

#[cfg(all(test, not(miri)))]
mod tests {
    use super::*;
    use crate::bits;
    use crate::class::SLICE;

    #[test]
    fn huge_sizes_are_distinct_and_waste_at_most_a_quarter() {
        let mut last = None;
        for slices in 1..10_000 {
            let (index, size) = huge_size(slices).unwrap();
            assert!(
                size >= slices && 4 * (size - slices) < size.max(4),
                "{slices}"
            );
            assert!(last.is_none_or(|it: (usize, usize)| it == (index, size) || it.0 + 1 == index));
            last = Some((index, size));
        }
        assert_eq!(huge_size(1 << 40), None);
    }

    #[test]
    fn the_windows_are_below_the_limit_of_addresses() {
        const { assert!(END <= arena::ADDRESS_LIMIT) };
        assert_eq!(WINDOW % SLICE, 0);
        assert_eq!(bits::count(WINDOW as u64), 1);
    }
}
