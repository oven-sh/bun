//! The only module that reads or writes a block. The others deal in addresses.

use core::ffi::c_void;
use core::ptr::{self, NonNull, with_exposed_provenance_mut as at};

use crate::arena::{self, Contents};
use crate::cell::Plain;
use crate::class::{self, MAX_SLAB_BLOCK, SLABS, SLICE, Slab};
use crate::heap::{Heap, MAIN};
use crate::options::Opt;
use crate::page::{Found, Kind, Page};
use crate::report::{self, Misuse, misuse};
use crate::shard::Shard;
use crate::slab::Cursor;
use crate::thread::Thread;
use crate::{bits, domain, free, gate, huge, meta, os, sample};

pub(crate) const ENOMEM: i32 = 12;
pub(crate) const EINVAL: i32 = 22;

/// Every block ends with a `Trailer`, and knows the size that was asked for.
const IS_CHECKED: bool = cfg!(any(bun_debug, bun_asan));
const TRAILER: usize = if IS_CHECKED { size_of::<Trailer>() } else { 0 };
const UNINITIALIZED: u8 = 0xd0;
const SLACK: u8 = 0xde;
const FREED: u8 = 0xdf;
/// How much of a block `free` overwrites.
const WIPED: Option<usize> = cfg_select! {
    bun_asan => None,
    bun_debug => Some(1 << 20),
    bun_hardened => Some(256),
    _ => None,
};

#[derive(Clone, Copy)]
#[repr(C)]
struct Trailer {
    canary: u32,
    /// The bytes between the size that was asked for and the trailer.
    slack: u32,
}

impl Trailer {
    const CHECKED_SLACK: usize = 16;

    fn canary(address: usize, slack: u32) -> u32 {
        bits::mix(address as u64 ^ (u64::from(slack) << 48)) as u32 | 0x80
    }

    /// # Safety
    /// The block must be live and the caller's.
    unsafe fn write(address: usize, block_size: usize, size: usize) {
        let (end, slack) = (address + size, block_size - TRAILER - size);
        let trailer = Trailer {
            canary: Trailer::canary(address, slack as u32),
            slack: slack as u32,
        };
        os::asan::unpoison(address, block_size);
        // SAFETY: both are in the block, whose size is a multiple of 8.
        unsafe {
            at::<u8>(end).write_bytes(SLACK, slack.min(Trailer::CHECKED_SLACK));
            at::<Trailer>(end + slack).write(trailer);
        }
        os::asan::poison(end, block_size - size);
    }

    /// Returns the size that was asked for.
    ///
    /// # Safety
    /// The block must be live.
    #[cfg_attr(bun_asan, sanitize(address = "off"))]
    unsafe fn check(address: usize, block_size: usize) -> usize {
        let room = block_size - TRAILER;
        // SAFETY: `write` put it there.
        let Trailer { canary, slack } = unsafe { *at(address + room) };
        if canary != Trailer::canary(address, slack) || slack as usize > room {
            misuse(Misuse::Overflow, address);
        }
        let size = room - slack as usize;
        for offset in size..room.min(size + Trailer::CHECKED_SLACK) {
            // SAFETY: `write` filled it.
            if unsafe { *at::<u8>(address + offset) } != SLACK {
                misuse(Misuse::Overflow, address);
            }
        }
        size
    }
}

/// `None` is the main heap, which is quicker to get at that way.
pub(crate) type Target = Option<&'static Heap>;

#[inline(always)]
fn shard_quickly(heap: Target) -> Option<&'static Shard> {
    let me = os::tls::get();
    heap.map_or(Some(&me.main), |heap| heap.find_shard_quickly(me))
}

fn shard_of_started_thread(heap: &'static Heap) -> Option<&'static Shard> {
    heap.shard(Thread::current()?)
}

/// # Safety
/// The range must be the start of a block that was just allocated.
#[inline(always)]
unsafe fn clear(address: usize, size: usize) {
    // SAFETY: caller contract.
    unsafe {
        if size > class::UNIT && Opt::SkipBlankPages.is_on() {
            return clear_unless_blank(address, address + size);
        }
        at::<u8>(address).write_bytes(0, size);
    }
}

/// # Safety
/// As for `clear`, and the range must be longer than a unit.
#[cold]
#[inline(never)]
unsafe fn clear_unless_blank(start: usize, end: usize) {
    let (first, last) = (start.next_multiple_of(class::UNIT), end - end % class::UNIT);
    // SAFETY: caller contract.
    unsafe {
        for (from, to) in [(start, first), (last, end)] {
            let edge = core::slice::from_raw_parts_mut(at::<u8>(from), to - from);
            if (edge.chunks(256)).any(|bytes| bytes.iter().fold(0, |all, it| all | it) != 0) {
                edge.fill(0);
            }
        }
        os::clear(first, last - first);
    }
}

#[inline(always)]
fn pop<const ZERO: bool>(cursor: &Cursor, size: usize) -> Option<*mut c_void> {
    let (address, is_zero) = cursor.pop::<ZERO>()?;
    if ZERO && !is_zero {
        // SAFETY: the block was just allocated, for at least `size` bytes.
        unsafe { clear(address, size) };
    }
    Some(at(address))
}

#[inline(always)]
pub(crate) fn allocate_if_quick<const ZERO: bool>(
    heap: Target,
    size: usize,
    align: usize,
) -> Option<*mut c_void> {
    if IS_CHECKED || size > MAX_SLAB_BLOCK || !align.is_power_of_two() {
        return None;
    }
    let class = class::slab_class(class::round_up(size, align))?;
    pop::<ZERO>(shard_quickly(heap)?.cursor(class), size)
}

/// `align` is a power of two.
#[inline(always)]
pub(crate) fn allocate<const ZERO: bool>(heap: Target, size: usize, align: usize) -> *mut c_void {
    if !IS_CHECKED
        && size <= MAX_SLAB_BLOCK
        && let Some(class) = class::slab_class(class::round_up(size, align))
        && let Some(shard) = shard_quickly(heap)
    {
        let cursor = shard.cursor(class);
        return pop::<ZERO>(cursor, size).unwrap_or_else(|| {
            core::hint::cold_path();
            allocate_again::<ZERO>(size, heap, cursor, align)
        });
    }
    core::hint::cold_path();
    allocate_slowly(size, ZERO, heap, align, collect_and_retry)
}

#[inline(never)]
fn allocate_again<const ZERO: bool>(
    size: usize,
    heap: Target,
    cursor: &Cursor,
    align: usize,
) -> *mut c_void {
    if sample::RATE.get() == 0
        && !os::tls::get().inbox.is_pressing()
        && cursor.refill_quickly()
        && let Some(block) = pop::<ZERO>(cursor, size)
    {
        return block;
    }
    allocate_slowly(size, ZERO, heap, align, collect_and_retry)
}

#[inline(never)]
fn allocate_slowly(
    size: usize,
    zero: bool,
    heap: Target,
    align: usize,
    on_failure: fn(usize, bool, Target, usize) -> *mut c_void,
) -> *mut c_void {
    gate::pass(size, true);
    let block = Thread::current().and_then(|me| {
        if me.inbox.is_pressing() {
            me.read_inbox();
        }
        let shard = heap.map_or(Some(&me.main), |heap| heap.shard(me))?;
        let size = size.checked_add(TRAILER)?;
        match sample::RATE.get() {
            0 => shard.allocate(size, align, zero),
            _ => sample::allocate(me, shard, size, align, zero),
        }
    });
    let Some(block) = block else {
        return on_failure(size, zero, heap, align);
    };
    let address = block.address.get();
    // SAFETY: the block was just allocated, for at least `size + TRAILER` bytes.
    unsafe {
        if IS_CHECKED {
            Trailer::write(address, Page::find_block(address).size, size);
        }
        if zero {
            clear(address, size.min(block.nonzero));
        } else if cfg!(all(bun_debug, not(bun_asan))) && size <= class::MAX_RUN_BLOCK {
            at::<u8>(address).write_bytes(UNINITIALIZED, size);
        }
    }
    at(address)
}

#[cold]
#[inline(never)]
fn collect_and_retry(size: usize, zero: bool, heap: Target, align: usize) -> *mut c_void {
    let refusals = meta::REFUSALS.get();
    if size < arena::ADDRESS_LIMIT {
        crate::mi_heap_collect(heap.unwrap_or(&MAIN), true);
    }
    let attempt = || {
        let block = allocate_slowly(size, zero, heap, align, |_, _, _, _| ptr::null_mut());
        NonNull::new(block)
    };
    // Memory for blocks was already waited for, but not memory for records.
    let outlast =
        || (meta::REFUSALS.get() != refusals).then(|| os::outlast_refusal(size, attempt))?;
    let with_help = || {
        let helper = gate::ON_FAILURE.get()?;
        let mut calls = (0..).take_while(|&earlier| helper(size, earlier));
        calls.find_map(|_| attempt())
    };
    (attempt().or_else(outlast).or_else(with_help))
        .map_or_else(|| out_of_memory(size), NonNull::as_ptr)
}

#[cold]
pub(crate) fn out_of_memory(size: usize) -> *mut c_void {
    arena::HAS_FAILED.set(true);
    report::warn(format_args!("cannot allocate {size} bytes"));
    fail(ENOMEM)
}

#[cold]
pub(crate) fn fail(errno: i32) -> *mut c_void {
    os::set_errno(errno);
    ptr::null_mut()
}

/// # Safety
/// `block` must be null, or live and not used again.
#[inline(always)]
pub(crate) unsafe fn free(block: *mut c_void) {
    let address = block.addr();
    if (IS_CHECKED || WIPED.is_some()) && address != 0 {
        let size = block_size(address);
        // SAFETY: the block is live, and the caller is done with it.
        unsafe {
            if IS_CHECKED {
                Trailer::check(address, size);
            }
            at::<u8>(address).write_bytes(FREED, size.min(WIPED.unwrap_or(0)));
        }
        os::asan::poison(address, size);
    }
    free::free(address);
}

/// Like `free`, but does nothing for an address that is not in the allocator's memory at all.
#[inline(always)]
pub(crate) unsafe fn free_unless_foreign(block: *mut c_void) {
    #[inline(never)]
    unsafe fn slowly(block: *mut c_void) {
        if arena::containing(block.addr()).is_some() || Page::containing(block.addr()).is_some() {
            // SAFETY: caller contract.
            unsafe { free(block) }
        }
    }
    match free::Local::find(block.addr()) {
        Some(local) if !IS_CHECKED && WIPED.is_none() => local.free(),
        _ if block.is_null() => {}
        // SAFETY: caller contract.
        _ => unsafe { slowly(block) },
    }
}

/// For a live block in a slab of this thread. `None` if another thread may have freed it.
#[inline(always)]
fn find_quickly(address: usize) -> Option<(&'static Page, Slab)> {
    let page = free::Local::find(address)?.page;
    let slab = *SLABS.get(page.class())?;
    (!IS_CHECKED && !page.has_remote.get()).then_some((page, slab))
}

#[inline(always)]
fn block_size(address: usize) -> usize {
    match find_quickly(address) {
        Some((_, slab)) => slab.size(),
        None => find_slowly(address).size,
    }
}

#[inline(never)]
fn find_slowly(address: usize) -> Found {
    Page::find_block(address)
}

/// # Safety
/// `block` must be null or live.
#[inline]
pub(crate) unsafe fn usable_size(block: *const c_void) -> usize {
    match block.addr() {
        0 => 0,
        // SAFETY: caller contract.
        address if IS_CHECKED => unsafe { Trailer::check(address, block_size(address)) },
        address => block_size(address),
    }
}

/// What the block that has the address has from there on. It is found if it starts at most 16 MiB before.
pub(crate) fn usable_size_from(address: usize) -> usize {
    // Not every slice of a page has a record.
    let mut slices = (0..256).map_while(|back| address.checked_sub(back * SLICE));
    let start = slices
        .find_map(Page::containing)
        .and_then(|page| page.start_of_block(address));
    let Some(found) = start.and_then(Page::try_find_block) else {
        return 0;
    };
    let start = start.unwrap_or(0);
    let size = match IS_CHECKED {
        // SAFETY: the block is live.
        true => unsafe { Trailer::check(start, found.size) },
        false => found.size,
    };
    (start + size).saturating_sub(address)
}

pub(crate) fn good_size(size: usize) -> usize {
    size.max(class::good_size(size.saturating_add(TRAILER)) - TRAILER)
}

/// Returns whether the block has room for `size` bytes now, and not much more.
///
/// # Safety
/// The block must be live and the caller's. What it has after `size` bytes is lost.
unsafe fn resize(shard: &'static Shard, address: usize, found: Found, size: usize) -> bool {
    let wanted = size.saturating_add(TRAILER);
    let most_slack = (found.size / 2).min(u32::MAX as usize);
    let block_size = match found.kind {
        _ if (found.size - most_slack..=found.size).contains(&wanted) => Some(found.size),
        Kind::Slab(_) => None,
        Kind::Runs(runs) => runs.resize(shard, found, wanted),
        Kind::Huge => huge::resize(shard, found.page, wanted).map(|(block_size, cut_off)| {
            if cut_off.slices != 0 {
                // SAFETY: the slices were the end of the block, in an arena.
                unsafe { arena::release(cut_off, Contents::WRITTEN) };
            }
            block_size
        }),
    };
    if IS_CHECKED && let Some(block_size) = block_size {
        // SAFETY: caller contract.
        unsafe { Trailer::write(address, block_size, size) };
    }
    block_size.is_some()
}

/// Returns whether the block has room for `size` bytes, or could grow to that where it is.
///
/// # Safety
/// `block` must be live and the caller's.
pub(crate) unsafe fn expand(block: *mut c_void, size: usize) -> bool {
    let address = block.addr();
    // SAFETY: caller contract.
    unsafe {
        size <= usable_size(block) || {
            let found = find_slowly(address);
            shard_of_started_thread(found.page.heap())
                .is_some_and(|shard| resize(shard, address, found, size))
        }
    }
}

/// The heap of the page, if it is of a domain: a block stays there, whoever reallocates it.
#[inline(always)]
fn domain_of(page: &Page) -> Target {
    (domain::ENABLED && page.heap().domain.get() != 0).then(|| page.heap())
}

/// If this fails, the block is left as it was.
///
/// # Safety
/// `block` must be null, or live and the caller's.
#[inline(always)]
pub(crate) unsafe fn reallocate(
    heap: Target,
    block: *mut c_void,
    size: usize,
    align: usize,
) -> *mut c_void {
    if let Some((page, slab)) = find_quickly(block.addr()) {
        let heap = heap.or_else(|| domain_of(page));
        let stays = (slab.size() / 2..=slab.size()).contains(&size)
            && block.addr() & (align - 1) == 0
            && ptr::eq(page.heap(), heap.unwrap_or(&MAIN));
        return match stays {
            true => block,
            // SAFETY: caller contract.
            false => unsafe { relocate(block, size, heap, align, slab.size()) },
        };
    }
    // SAFETY: caller contract.
    unsafe { reallocate_slowly(block, size, heap, align) }
}

#[inline(never)]
unsafe fn reallocate_slowly(
    block: *mut c_void,
    size: usize,
    heap: Target,
    align: usize,
) -> *mut c_void {
    let address = block.addr();
    if address == 0 {
        return allocate::<false>(heap, size, align);
    }
    let found = Page::find_block(address);
    gate::pass(size.saturating_sub(found.size), false);
    let heap = heap.or_else(|| domain_of(found.page));
    // SAFETY: the caller's block is live, and has `old_size` bytes.
    unsafe {
        let old_size = if IS_CHECKED {
            Trailer::check(address, found.size)
        } else {
            found.size
        };
        let stays = address & (align - 1) == 0
            && ptr::eq(found.page.heap(), heap.unwrap_or(&MAIN))
            && shard_of_started_thread(found.page.heap())
                .is_some_and(|shard| resize(shard, address, found, size));
        if stays {
            at(address)
        } else if os::IS_MACH
            && size.min(old_size) >= 2 * arena::GROUP
            && let Some(new) = relocate_groups(address, size, heap, align, old_size)
        {
            new
        } else if (1..=old_size).contains(&Opt::PurgeMovedMinSize.amount()) {
            relocate_and_purge(block, size, heap, align, old_size)
        } else {
            relocate(block, size, heap, align, old_size)
        }
    }
}

/// `relocate`, for a block that has whole groups of an arena, whose pages can move without a copy.
#[cold]
unsafe fn relocate_groups(
    address: usize,
    size: usize,
    heap: Target,
    align: usize,
    old_size: usize,
) -> Option<*mut c_void> {
    if sample::RATE.get() != 0 || align > SLICE || address & (align - 1) != 0 {
        return None;
    }
    let shard = shard_of_started_thread(heap.unwrap_or(&MAIN))?;
    let new = huge::allocate_to_move(shard, size.checked_add(TRAILER)?, address)?;
    let new = new.address.get();
    // SAFETY: both blocks are live and have that many bytes, and the caller gives up the old one. The new one is from
    // `claim_to_move`, as `move_bytes` requires.
    unsafe {
        if IS_CHECKED {
            Trailer::write(new, Page::find_block(new).size, size);
        }
        // `free` writes to these, so their pages have to stay.
        let kept = WIPED.unwrap_or(0);
        at::<u8>(new).copy_from_nonoverlapping(at(address), kept);
        arena::move_bytes(address + kept, new + kept, size.min(old_size) - kept);
        free(at(address));
    }
    Some(at(new))
}

/// As `relocate`, but the bytes are never there twice.
#[cold]
#[inline(never)]
unsafe fn relocate_and_purge(
    block: *mut c_void,
    size: usize,
    heap: Target,
    align: usize,
    old_size: usize,
) -> *mut c_void {
    const STEP: usize = 2 << 20;
    let new = allocate::<false>(heap, size, align);
    if !new.is_null() {
        let (mut from, mut to) = (block.addr(), new.cast::<u8>());
        let end = from + size.min(old_size);
        // SAFETY: as in `relocate`. A whole step is aligned, lies within the old block and has been copied.
        unsafe {
            while let count @ 1.. = (end - from).min(STEP - from % STEP) {
                ptr::copy_nonoverlapping(at::<u8>(from), to, count);
                if count == STEP {
                    arena::discard(from, STEP);
                }
                (from, to) = (from + count, to.add(count));
            }
            free(block);
        }
    }
    new
}

#[inline(never)]
unsafe fn relocate(
    block: *mut c_void,
    size: usize,
    heap: Target,
    align: usize,
    old_size: usize,
) -> *mut c_void {
    let new = allocate::<false>(heap, size, align);
    if !new.is_null() {
        // SAFETY: both blocks are live and have that many bytes, and the caller gives up the old one.
        unsafe {
            ptr::copy_nonoverlapping(at::<u8>(block.addr()), new.cast(), size.min(old_size));
            free(block);
        }
    }
    new
}
