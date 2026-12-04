//! A per-heap mimalloc allocator. Unlike `bumpalo::Bump`, every allocation
//! made through this arena is individually freeable (via `mi_free`) and
//! resizable (via `mi_heap_realloc_aligned`), so `Vec<T, &MimallocArena>`
//! does **not** leak the old buffer on grow. `Drop`/`reset()` bulk-free the
//! whole heap with `mi_heap_destroy`.
//
// PERF NOTE: a previous iteration layered a bump-chunk allocator and a cached
// `mi_theap_t*` here. Reverted: the theap is per-OS-thread while
// `MimallocArena: Send`, and the bump layer caused #53599's UAF when mimalloc
// recycled a destroyed `mi_heap_t*` slot. Plain `mi_heap_malloc` is correct.
// If `_mi_heap_theap` thrash resurfaces in profiles, the supported fix is
// `mi_heap_set_default(heap)` for the parse scope, not manual theap caching.
//!
//! The bumpalo-compatible convenience methods (`alloc`, `alloc_slice_copy`,
//! `alloc_slice_fill_*`, `alloc_layout`) are provided so that
//! the `pub type Arena = MimallocArena` swap is mostly source-compatible
//! with the previous `Arena = bumpalo::Bump` alias.

use core::alloc::{AllocError, Allocator, Layout};
use core::cell::{Cell, UnsafeCell};
use core::ffi::c_void;
use core::mem::MaybeUninit;
use core::ptr::{self, NonNull};
#[cfg(debug_assertions)]
use core::sync::atomic::AtomicU64;
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering, fence};

use crate::ast_alloc::thread_key;
use crate::mimalloc;

// ── Debug-only thread-ownership guard ─────────────────────────────────────
//
// `bun_alloc` sits below `bun_core` in the crate graph, so we cannot reuse
// `bun_core::ThreadLock`. This is the minimal subset needed for a same-thread
// check on the `mi_heap_*` allocation paths: a per-
// thread monotone id stamped at `MimallocArena::new()` and asserted on every
// alloc/realloc. `mi_free` is documented thread-safe and is left unchecked.

#[cfg(debug_assertions)]
#[inline]
fn debug_thread_stamp() -> u64 {
    // Intentionally NOT `bun_threading::current_thread_id()` /
    // `bun_safety::thread_id::current()`: `bun_alloc` is tier-0 and sits below
    // both in the crate graph (they depend on us), so routing there would
    // create a cycle. The contract here is only "any nonzero per-thread-unique
    // u64 for an ownership debug-assert", which a counter satisfies.
    //
    // Portable thread-unique id without `ThreadId::as_u64` (unstable) or
    // platform syscalls: each thread takes a fresh nonzero counter value the
    // first time it asks.
    static NEXT: AtomicU64 = AtomicU64::new(1);
    std::thread_local!(static ID: u64 = NEXT.fetch_add(1, Ordering::Relaxed));
    ID.with(|id| *id)
}

/// A mimalloc heap. Owns a `mi_heap_t`; all allocations are bulk-freed on
/// `Drop` via `mi_heap_destroy`.
///
/// Implements [`core::alloc::Allocator`] for `&MimallocArena`, so it can back
/// `Vec<T, &MimallocArena>` / `Box<T, &MimallocArena>` with real per-allocation
/// free + realloc — the thing `bumpalo::Bump` cannot do.
pub struct MimallocArena {
    heap: NonNull<mimalloc::Heap>,
    /// `true` when `heap` came from `mi_heap_new()` and must be
    /// `mi_heap_destroy`ed on `Drop`/`reset()`. `false` when borrowing the
    /// process-wide `mi_heap_main()` (see [`Self::borrowing_default`]) — Drop
    /// is then a no-op and allocations live for the process lifetime — for
    /// callers that just need an `&Arena`
    /// without paying `mi_heap_new` + `mi_heap_destroy`.
    owns: bool,
    /// Debug-only thread-ownership stamp. Stamped on
    /// `new()`/`reset()`; asserted on every `mi_heap_*` alloc/realloc path.
    /// Compiles out in release so the struct stays one pointer wide.
    #[cfg(debug_assertions)]
    owning_thread: AtomicU64,
    /// For `alloc_block`. A field, so it moves with the arena, `reset` forgets it, and no other arena can find it.
    filling: OwnerCell,
}

/// The head of a chunk that `MimallocArena::alloc_block` fills.
#[repr(C, align(16))]
pub struct BlockChunk {
    /// The number of blocks in use, plus one while the arena allocates from the chunk.
    users: AtomicUsize,
    /// The thread that created the chunk. Only it accesses `holes`.
    owner_thread: usize,
    /// Freed ranges, newest first.
    holes: Cell<[Hole; MAX_HOLES]>,
    /// The arena allocates from another chunk now.
    is_full: AtomicBool,
    /// For each system page, the units of `UNIT` bytes in use. The chunk need not start at a page boundary.
    page_units: [AtomicU32; MAX_PAGES],
}

/// Blocks start and end at multiples of this.
const UNIT: usize = align_of::<BlockChunk>();
const SMALLEST_PAGE: usize = 4096;
const MAX_PAGES: usize = MimallocArena::CHUNK_SIZE / SMALLEST_PAGE + 1;

/// Byte offsets from the start of the chunk.
#[derive(Copy, Clone)]
struct Hole {
    start: u32,
    end: u32,
}

const MAX_HOLES: usize = 8;

impl Hole {
    const NONE: Hole = Hole { start: 0, end: 0 };

    fn size(self) -> usize {
        (self.end - self.start) as usize
    }
}

/// Returns whole pages to the system, discarding their contents.
fn discard_pages(start: usize, size: usize) {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    const ADVICE: core::ffi::c_int = libc::MADV_DONTNEED;
    #[cfg(target_os = "macos")]
    const ADVICE: core::ffi::c_int = libc::MADV_FREE_REUSABLE;
    #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos"))]
    // SAFETY: nothing reads the pages before writing to them. If the call fails, they do not change.
    unsafe {
        libc::madvise(start as *mut c_void, size, ADVICE);
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos")))]
    let _ = (start, size);
}

/// The system pages in the shortest discard: one, unless mimalloc is told to discard nothing below a size (2 MiB under
/// gVisor). Then a discard here is of whole groups of that many pages, each at a multiple of the size, as it is there.
fn pages_in_shortest_discard(page_size: usize) -> usize {
    mimalloc::mi_option_get_size(mimalloc::Option::arena_purge_min_size)
        .div_ceil(page_size)
        .max(1)
}

/// The whole groups of `group` pages in a run of pages, where a group starts at a multiple of `group`. Empty: none.
fn whole_groups(run: core::ops::Range<usize>, group: usize) -> core::ops::Range<usize> {
    run.start.next_multiple_of(group)..run.end / group * group
}

impl BlockChunk {
    fn new() -> BlockChunk {
        BlockChunk {
            users: AtomicUsize::new(1),
            owner_thread: thread_key(),
            holes: Cell::new([Hole::NONE; MAX_HOLES]),
            is_full: AtomicBool::new(false),
            page_units: [const { AtomicU32::new(0) }; MAX_PAGES],
        }
    }

    fn address(&self) -> usize {
        ptr::from_ref(self).addr()
    }

    /// The numbers of the whole system pages after the header.
    fn whole_pages(&self, page_size: usize) -> core::ops::Range<usize> {
        let blocks = self.address() + size_of::<BlockChunk>();
        blocks.div_ceil(page_size)..(self.address() + MimallocArena::CHUNK_SIZE) / page_size
    }

    fn units_in_page(&self, page: usize, page_size: usize) -> &AtomicU32 {
        &self.page_units[page - self.address() / page_size]
    }

    /// Calls `each` with every page that overlaps `size` bytes at `start`, and the number of units in it.
    fn for_each_page(
        &self,
        start: usize,
        size: usize,
        page_size: usize,
        mut each: impl FnMut(usize, u32),
    ) {
        let (mut at, end) = (self.address() + start, self.address() + start + size);
        while at < end {
            let next = ((at / page_size + 1) * page_size).min(end);
            each(at / page_size, ((next - at) / UNIT) as u32);
            at = next;
        }
    }

    fn add_block_units(&self, start: usize, size: usize) {
        let page_size = crate::page_size();
        self.for_each_page(start, size, page_size, |page, units| {
            self.units_in_page(page, page_size)
                .fetch_add(units, Ordering::Relaxed);
        });
    }

    fn remove_block_units(&self, start: usize, size: usize) {
        let page_size = crate::page_size();
        self.for_each_page(start, size, page_size, |page, units| {
            self.units_in_page(page, page_size)
                .fetch_sub(units, Ordering::SeqCst);
        });
    }

    /// Once the chunk is full, discards those of the pages without a block in use.
    fn discard_empty_if_full(&self, pages: core::ops::Range<usize>, page_size: usize) {
        // `stop_filling` sets the flag before it reads the counts, so whoever comes second of the two sees that a page is
        // empty. The count is read only behind the flag: until the flag is set, the arena may lay another block into the
        // page. From then on the counts only fall, so a page that is empty stays so.
        if !self.is_full.load(Ordering::SeqCst) {
            return;
        }
        let own = self.whole_pages(page_size);
        // A group goes when its last page is empty, so look at all of each group that the range has a page of.
        let group = pages_in_shortest_discard(page_size);
        let pages = pages.start / group * group..pages.end.next_multiple_of(group);
        let mut pages = pages.start.max(own.start)..pages.end.min(own.end);
        let is_empty =
            |page: usize| self.units_in_page(page, page_size).load(Ordering::SeqCst) == 0;
        while let Some(first) = pages.find(|&page| is_empty(page)) {
            let end = pages.find(|&page| !is_empty(page)).unwrap_or(pages.end);
            let whole = whole_groups(first..end, group);
            if whole.start < whole.end {
                discard_pages(
                    whole.start * page_size,
                    (whole.end - whole.start) * page_size,
                );
            }
        }
    }

    /// Called on the owner thread when it moves on to another chunk.
    fn stop_filling(&self) {
        self.is_full.store(true, Ordering::SeqCst);
        let page_size = crate::page_size();
        self.discard_empty_if_full(self.whole_pages(page_size), page_size);
    }

    /// A hole that does not fit in the list is not reused until the chunk is freed.
    fn add_hole(&self, mut new: Hole) {
        let mut holes = self.holes.get();
        for hole in &mut holes {
            if hole.end == new.start || new.end == hole.start {
                (new.start, new.end) = (new.start.min(hole.start), new.end.max(hole.end));
                *hole = Hole::NONE;
            }
        }
        let place = holes.iter().position(|hole| hole.size() == 0);
        holes[..=place.unwrap_or(MAX_HOLES - 1)].rotate_right(1);
        holes[0] = new;
        self.holes.set(holes);
    }

    /// Takes `size` bytes from the smallest hole that fits and returns their offset.
    fn take_hole(&self, size: usize) -> Option<usize> {
        if self.owner_thread != thread_key() {
            return None;
        }
        let mut holes = self.holes.get();
        let fits = holes.iter_mut().filter(|hole| hole.size() >= size);
        let hole = fits.min_by_key(|hole| hole.size())?;
        let start = hole.start;
        hole.start += size as u32;
        self.holes.set(holes);
        Some(start as usize)
    }

    /// Frees the block. While the arena allocates from the chunk, it may reuse the bytes. Frees the chunk with its last
    /// block. May be called on any thread.
    ///
    /// # Safety
    /// Must be called once for each block from `alloc_block`, with the same `size`, while the arena is alive.
    /// The block must not be used again.
    pub unsafe fn free_block(chunk: NonNull<BlockChunk>, block: NonNull<u8>, size: usize) {
        // SAFETY: caller contract.
        unsafe { BlockChunk::begin_free(chunk, block, size) }.finish();
    }

    /// The first half of `free_block`: the block no longer counts.
    ///
    /// # Safety
    /// As for `free_block`.
    pub unsafe fn begin_free(
        chunk: NonNull<BlockChunk>,
        block: NonNull<u8>,
        size: usize,
    ) -> FreeInProgress {
        // SAFETY: the caller's use keeps the chunk alive.
        let head = unsafe { chunk.as_ref() };
        let start = block.addr().get() - chunk.addr().get();
        let size = size.next_multiple_of(UNIT);
        if head.owner_thread == thread_key() {
            head.add_hole(Hole {
                start: start as u32,
                end: (start + size) as u32,
            });
        }
        head.remove_block_units(start, size);
        FreeInProgress { chunk, start, size }
    }

    /// # Safety
    /// Must be called once for each block, and once for the arena's own use.
    unsafe fn stop_using(chunk: NonNull<BlockChunk>) {
        // SAFETY: the caller's use has kept the chunk alive until now.
        if unsafe { chunk.as_ref() }
            .users
            .fetch_sub(1, Ordering::Release)
            != 1
        {
            return;
        }
        fence(Ordering::Acquire);
        // SAFETY: it is the block that `alloc_block` allocated, and nobody uses it.
        unsafe {
            crate::basic::mi_free_checked(
                chunk.as_ptr().cast(),
                MimallocArena::CHUNK_SIZE,
                align_of::<BlockChunk>(),
            );
        }
    }
}

/// `BlockChunk::begin_free`. Keeps the chunk alive.
#[must_use]
pub struct FreeInProgress {
    chunk: NonNull<BlockChunk>,
    start: usize,
    size: usize,
}

impl FreeInProgress {
    pub fn finish(self) {
        // SAFETY: the use of the block, which ends here, keeps the chunk alive.
        unsafe {
            let head = self.chunk.as_ref();
            let page_size = crate::page_size();
            let start = head.address() + self.start;
            let pages = start / page_size..(start + self.size).div_ceil(page_size);
            head.discard_empty_if_full(pages, page_size);
            BlockChunk::stop_using(self.chunk);
        }
    }
}

#[derive(Copy, Clone)]
struct Filling {
    /// Null: none.
    chunk: *mut BlockChunk,
    /// In bytes, with the head.
    used: usize,
}

impl Filling {
    const NOTHING: Filling = Filling {
        chunk: ptr::null_mut(),
        used: 0,
    };
}

/// What `alloc_block` fills. The thread that allocates in the arena reads and writes it, and no other.
struct OwnerCell(UnsafeCell<Filling>);

// SAFETY: only `alloc_block` and `reset` touch the cell. `alloc_block` is an allocation, which by the arena's contract only the owning
// thread makes (`assert_owning_thread()` in debug builds), and `reset` takes `&mut self`.
unsafe impl Sync for OwnerCell {}

impl OwnerCell {
    fn new(filling: Filling) -> OwnerCell {
        OwnerCell(UnsafeCell::new(filling))
    }

    #[inline]
    fn get(&self) -> Filling {
        // SAFETY: no other thread is at the cell: see `Sync`.
        unsafe { *self.0.get() }
    }

    #[inline]
    fn set(&self, filling: Filling) {
        // SAFETY: as in `get`.
        unsafe { *self.0.get() = filling };
    }
}

// SAFETY: mimalloc heaps are not generally thread-safe for allocation from
// multiple threads, but `mi_free` may be called from any thread, and
// same-thread allocation is enforced by `assert_owning_thread()` in debug
// builds. We expose `Send` so an arena can be moved into a worker thread
// (e.g. passed to thread-pool workers); concurrent `&self`
// allocation across threads is the caller's responsibility.
unsafe impl Send for MimallocArena {}
// SAFETY: `Sync` is required because the bundler embeds `&MimallocArena` in
// `Send + Sync` contexts (worker tasks hold a shared ref for `mi_free` /
// `owns_ptr`), but `mi_heap_malloc*`/`mi_heap_realloc*` are NOT safe under
// concurrent `&self`. The contract — enforced by `assert_owning_thread()` in
// debug builds — is that only the
// thread that constructed (or last `reset()`) the arena may allocate from it.
// Cross-thread `deallocate` is permitted (mimalloc `mi_free` is thread-safe).
unsafe impl Sync for MimallocArena {}

impl Default for MimallocArena {
    #[inline]
    fn default() -> Self {
        Self::new()
    }
}

impl MimallocArena {
    #[inline]
    pub fn new() -> Self {
        let heap = mimalloc::mi_heap_new();
        let heap = NonNull::new(heap).unwrap_or_else(|| crate::out_of_memory());
        Self {
            heap,
            owns: true,
            #[cfg(debug_assertions)]
            owning_thread: AtomicU64::new(debug_thread_stamp()),
            filling: OwnerCell::new(Filling::NOTHING),
        }
    }

    /// Borrow the process-wide default mimalloc heap (`mi_heap_main()`) instead
    /// of creating a fresh one. `Drop` is a no-op; `reset()` is forbidden.
    /// Allocations made through this arena are equivalent to global
    /// `mi_malloc`/`mi_free` and live until individually freed (or process
    /// exit for `into_bump_slice`-style leaks).
    ///
    /// Use this where a `default_allocator`-shaped parameter needs an
    /// `&Arena` but
    /// the `mi_heap_new` + `mi_heap_destroy` pair is measurable overhead on a
    /// hot, short-lived path (e.g. `Bunfig::parse` on `bun -e ''` startup).
    #[inline]
    pub fn borrowing_default() -> Self {
        let heap = mimalloc::mi_heap_main();
        let heap = NonNull::new(heap).unwrap_or_else(|| crate::out_of_memory());
        Self {
            heap,
            owns: false,
            #[cfg(debug_assertions)]
            // `mi_heap_main()` is safe to allocate from on any thread, so the
            // owning-thread assert is disabled by stamping 0 — see
            // `assert_owning_thread`.
            owning_thread: AtomicU64::new(0),
            filling: OwnerCell::new(Filling::NOTHING),
        }
    }

    /// Debug-only check that the calling
    /// thread is the one that constructed (or last `reset()`) this arena.
    /// Guards every `mi_heap_*` allocation path so the over-broad `Sync` impl
    /// cannot silently corrupt mimalloc's per-heap free lists.
    #[inline(always)]
    fn assert_owning_thread(&self) {
        #[cfg(debug_assertions)]
        {
            let owner = self.owning_thread.load(Ordering::Relaxed);
            // 0 = `borrowing_default()`: `mi_heap_main()` alloc is thread-safe,
            // so skip the same-thread check.
            if owner == 0 {
                return;
            }
            let cur = debug_thread_stamp();
            debug_assert_eq!(
                owner, cur,
                "MimallocArena: mi_heap_* allocation on thread {cur}, \
                 but heap is owned by thread {owner} (mi_heap is not Sync for alloc)"
            );
        }
    }

    /// Raw `mi_heap_t*`.
    ///
    /// This is the sole accessor for the `heap` field. A `&Heap`-returning
    /// accessor is intentionally **not** provided: `mimalloc::Heap` is an
    /// opaque C handle whose internal state is mutated by every `mi_heap_*`
    /// FFI call (alloc/realloc/free/collect), so holding a `&Heap` across any
    /// such call would alias a mutated pointee. All access goes through the
    /// raw pointer instead.
    ///
    /// SAFETY (invariant): `self.heap` is always a live heap obtained from
    /// `mi_heap_new()` — non-null by `NonNull`, and destroyed exactly once in
    /// `Drop`/`reset()`.
    #[inline]
    pub fn heap_ptr(&self) -> *mut mimalloc::Heap {
        self.heap.as_ptr()
    }

    /// Destroy the current heap (bulk-freeing all live allocations) and
    /// allocate a fresh one. Mirrors `bumpalo::Bump::reset` semantics for
    /// callers that reuse one arena per work item.
    ///
    /// Any pointers previously returned by this arena are invalidated.
    ///
    /// `#[cold]` + `#[inline(never)]`: `mi_heap_destroy` does per-page
    /// free-list/bitmap teardown (and, when mimalloc's stats are compiled in,
    /// an `_mi_stats_merge_from` walk over `mi_stats_t`), so this is the slow
    /// path. The hot path is `reset_retain_with_limit`'s retain branch — keep
    /// that lean by not letting this body inline up into it.
    #[cold]
    #[inline(never)]
    pub fn reset(&mut self) {
        debug_assert!(
            self.owns,
            "MimallocArena::reset() on a borrowing_default() arena — would destroy mi_heap_main()"
        );
        // SAFETY: `self.heap` was obtained from `mi_heap_new` and has not been
        // destroyed (we own it). After this call all outstanding allocations
        // are freed; replacing `self.heap` with a fresh heap restores the
        // invariant.
        unsafe { mimalloc::mi_heap_destroy(self.heap_ptr()) };
        self.filling.set(Filling::NOTHING);
        let heap = mimalloc::mi_heap_new();
        self.heap = NonNull::new(heap).unwrap_or_else(|| crate::out_of_memory());
        // `&mut self` proves exclusive access; re-stamp the debug thread-lock
        // so an arena `Send`-moved to a worker and then reset there may
        // allocate on that worker.
        #[cfg(debug_assertions)]
        self.owning_thread
            .store(debug_thread_stamp(), Ordering::Relaxed);
    }

    /// Retains the warm heap while its in-use footprint is `<= limit`, and
    /// only then falls back to a full [`Self::reset`] (`mi_heap_destroy` +
    /// `mi_heap_new`). Returns `true` when the heap was retained, `false` when
    /// it was recycled.
    ///
    /// **Why this isn't a no-op-or-full-reset.** The ideal behavior would be
    /// "free every block but keep the warm pages (up to `limit`)" — but
    /// a `mi_heap_t` has no "free all blocks but keep the pages" primitive —
    /// the only bulk-free is `mi_heap_destroy`, which also hands the pages back
    /// to mimalloc (which may purge/decommit them). So the policy is
    /// "keep the *whole* heap — blocks and all — while it is still small;
    /// recycle it once it grows past `limit`". The retained blocks are dead
    /// (arena callers never `mi_free`; `AstAlloc::deallocate` is a no-op by
    /// design), so they *are* garbage — but `limit` bounds that garbage, and
    /// in exchange the per-cycle `mi_heap_destroy` + `mi_heap_new` (and the
    /// re-commit + memset its first allocation pays when mimalloc has since
    /// purged the arena page) is amortised away for the common case of many
    /// small cycles. `limit` is the RSS/CPU knob: a tighter cap trades warm
    /// pages for lower steady-state RSS; a looser one does the reverse.
    ///
    /// (An earlier iteration made this an unconditional `reset()` on the theory
    /// that mimalloc's per-thread segment cache already keeps pages warm
    /// across `mi_heap_destroy`/`mi_heap_new`. In practice, with a lower RSS
    /// ceiling and mimalloc's purge timer, the recycled page is often already
    /// decommitted by the time the next cycle touches it, so the round-trip
    /// re-commits and re-zeroes it. Hence the cap-gated retain.)
    ///
    /// **Why `mi_heap_collect` is not an alternative to the cap.** When the
    /// caller's allocations are individually freed before the cycle ends (most
    /// `Vec<T, &MimallocArena>` users — the bundler, renamer, installer), the
    /// heap footprint is already near zero at this point, so the limit is never
    /// hit and the heap is retained for free. The one caller where the limit
    /// *does* fire is the transpiler's per-module AST arena (`jsc_hooks`): it
    /// also backs `AstAlloc`, whose `deallocate` is a deliberate no-op (the AST
    /// graph is abandoned, not freed), so that heap's footprint only ever
    /// grows. `mi_heap_collect(force=true)` cannot reclaim it — it returns only
    /// *empty* pages, and the dead AST blocks pin every page. The only bulk
    /// reclaim is `mi_heap_destroy` (the `reset()` path). So for that caller the
    /// `limit` is purely a "how much dead AST do we tolerate before paying a
    /// `mi_heap_destroy`" knob; raising it trades steady-state RSS for fewer
    /// destroys per transpile batch.
    #[inline]
    pub fn reset_retain_with_limit(&mut self, limit: usize) -> bool {
        // `borrowing_default()` arenas (`!owns`) wrap `mi_heap_main()`, whose
        // footprint is the whole process — they always fall through to
        // `reset()`, which debug-asserts `owns` (recycling the main heap is a
        // bug). `allocated_bytes()` walks heap *areas* (O(areas)), so the
        // check is cheap.
        if self.owns && self.allocated_bytes() <= limit {
            // `&mut self` proves exclusive access; re-stamp the debug
            // thread-lock so an arena `Send`-moved to a worker and then
            // retain-reset there may keep allocating on that worker — same as
            // the full-reset path below (`reset()` re-stamps after
            // `mi_heap_new`).
            #[cfg(debug_assertions)]
            self.owning_thread
                .store(debug_thread_stamp(), Ordering::Relaxed);
            return true;
        }
        self.reset();
        false
    }

    /// `bumpalo::Bump::allocated_bytes` parity — total bytes currently in use
    /// in this heap. Walks the heap's areas (not its individual blocks); cost
    /// is O(areas), which is cheap. Intended for GC `estimatedSize` reporting.
    pub fn allocated_bytes(&self) -> usize {
        extern "C" fn visit(
            _heap: *const mimalloc::Heap,
            area: *const mimalloc::mi_heap_area_t,
            _block: *mut c_void,
            _block_size: usize,
            arg: *mut c_void,
        ) -> bool {
            // SAFETY: mimalloc passes a valid `area` for each heap area when
            // `visit_all_blocks == false`; `arg` is the `&mut usize` we passed.
            unsafe {
                let total = &mut *arg.cast::<usize>();
                *total += (*area).used.saturating_mul((*area).full_block_size);
            }
            true
        }
        let mut total: usize = 0;
        // SAFETY: `self.heap` is live; `visit` upholds the callback contract.
        unsafe {
            mimalloc::mi_heap_visit_blocks(
                self.heap_ptr(),
                false,
                Some(visit),
                (&raw mut total).cast(),
            );
        }
        total
    }

    /// `mi_heap_malloc[_aligned]` on this
    /// arena's heap.
    #[inline]
    fn aligned_alloc(&self, len: usize, align: usize) -> *mut u8 {
        self.assert_owning_thread();
        // SAFETY: `self.heap_ptr()` is live (`mi_heap_new()` or
        // `mi_heap_main()`, see struct invariant).
        unsafe { heap_alloc_maybe_aligned(self.heap_ptr(), len, align) }
    }

    /// mimalloc gives a larger block a page of its own, as long as the block.
    pub const MAX_SHARED_BLOCK: usize = 512 << 10;
    /// As long and as aligned as the pages that mimalloc keeps blocks of 64 KiB to 512 KiB in.
    const CHUNK_SIZE: usize = 4 << 20;

    /// `size` bytes, aligned to 16, in a chunk that several blocks share.
    ///
    /// For blocks of many sizes that die at about the same time. mimalloc keeps a page for each size class and thread, of
    /// 4 MiB for blocks of 64 KiB and more: a few hundred such blocks on sixteen threads lie in as many pages, each a
    /// quarter full. Where the system fills memory in pages of 2 MB the empty part is resident too.
    ///
    /// The memory is freed when `BlockChunk::free_block` was called for every block of the chunk and the arena
    /// allocates from another, or with the arena. Must be called on the thread that allocates in the arena.
    /// None: the block is too long to share a chunk, or several threads may allocate in the arena.
    pub fn alloc_block(&self, size: usize) -> Option<(NonNull<u8>, NonNull<BlockChunk>)> {
        if size > Self::MAX_SHARED_BLOCK || !self.owns {
            return None;
        }
        self.assert_owning_thread();
        let size = size.next_multiple_of(UNIT);
        let mut filling = self.filling.get();
        if let Some(chunk) = NonNull::new(filling.chunk) {
            // SAFETY: the arena uses the chunk, so it is alive.
            let head = unsafe { chunk.as_ref() };
            if let Some(start) = head.take_hole(size) {
                head.users.fetch_add(1, Ordering::Relaxed);
                head.add_block_units(start, size);
                // SAFETY: the hole is in the chunk.
                return Some((unsafe { chunk.cast::<u8>().add(start) }, chunk));
            }
        }
        if filling.chunk.is_null() || size > Self::CHUNK_SIZE - filling.used {
            let chunk = self.aligned_alloc(Self::CHUNK_SIZE, align_of::<BlockChunk>());
            #[expect(
                clippy::cast_ptr_alignment,
                reason = "asked for with the alignment of a BlockChunk on the line above"
            )]
            let chunk = NonNull::new(chunk.cast::<BlockChunk>())?;
            // SAFETY: the block is long enough and aligned.
            unsafe {
                chunk.write(BlockChunk::new());
            }
            if let Some(full) = NonNull::new(filling.chunk) {
                // SAFETY: the arena's own use, which ends here.
                unsafe {
                    full.as_ref().stop_filling();
                    BlockChunk::stop_using(full);
                }
            }
            filling = Filling {
                chunk: chunk.as_ptr(),
                used: size_of::<BlockChunk>(),
            };
        }
        // SAFETY: the arena uses the chunk, so it is alive, and it has the room.
        let (chunk, block) = unsafe {
            let chunk = NonNull::new_unchecked(filling.chunk);
            chunk.as_ref().users.fetch_add(1, Ordering::Relaxed);
            chunk.as_ref().add_block_units(filling.used, size);
            (chunk, chunk.cast::<u8>().add(filling.used))
        };
        filling.used += size;
        self.filling.set(filling);
        Some((block, chunk))
    }

    /// `mi_heap_realloc_aligned` on this arena's heap.
    #[inline]
    fn remap(&self, ptr: NonNull<u8>, _old_len: usize, new_len: usize, align: usize) -> *mut u8 {
        self.assert_owning_thread();
        // SAFETY: `self.heap` is live; `ptr` is a real mimalloc block head
        // allocated by this arena (caller contract). `mi_heap_realloc_aligned`
        // preserves the `min(old, new)` prefix.
        unsafe {
            mimalloc::mi_heap_realloc_aligned(self.heap_ptr(), ptr.as_ptr().cast(), new_len, align)
                .cast()
        }
    }

    // ── bumpalo-compatible surface ───────────────────────────────────────
    // These exist so `pub type Arena = MimallocArena` is source-compatible
    // with the previous `Arena = bumpalo::Bump` alias. They allocate from
    // this heap and hand back `&'arena mut` borrows; memory is reclaimed on
    // `reset()`/`Drop` (or earlier via the `Allocator` impl's `deallocate`).

    /// `bumpalo::Bump::alloc_layout` parity.
    #[inline]
    pub(crate) fn alloc_layout(&self, layout: Layout) -> NonNull<u8> {
        let p = self.aligned_alloc(layout.size(), layout.align());
        NonNull::new(p).unwrap_or_else(|| crate::out_of_memory())
    }

    /// `bumpalo::Bump::alloc` parity — move `val` into the arena.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn alloc<T>(&self, val: T) -> &mut T {
        let p = self.alloc_layout(Layout::new::<T>()).cast::<T>();
        // SAFETY: `p` is non-null, properly aligned, and points to at least
        // `size_of::<T>()` uninitialized bytes owned by this arena.
        unsafe {
            p.as_ptr().write(val);
            &mut *p.as_ptr()
        }
    }

    /// `bumpalo::Bump::alloc_slice_copy` parity.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn alloc_slice_copy<T: Copy>(&self, src: &[T]) -> &mut [T] {
        let layout = Layout::for_value(src);
        let dst = self.alloc_layout(layout).cast::<T>();
        // SAFETY: `dst` is freshly allocated, aligned for `T`, sized for
        // `src.len()` elements; ranges do not overlap.
        unsafe {
            ptr::copy_nonoverlapping(src.as_ptr(), dst.as_ptr(), src.len());
            core::slice::from_raw_parts_mut(dst.as_ptr(), src.len())
        }
    }

    /// `bumpalo::Bump::alloc_slice_fill_default` parity.
    #[inline]
    pub fn alloc_slice_fill_default<T: Default>(&self, len: usize) -> &mut [T] {
        self.alloc_slice_fill_with(len, |_| T::default())
    }

    /// `bumpalo::Bump::alloc_slice_fill_copy` parity.
    #[inline]
    pub fn alloc_slice_fill_copy<T: Copy>(&self, len: usize, value: T) -> &mut [T] {
        self.alloc_slice_fill_with(len, |_| value)
    }

    /// `bumpalo::Bump::alloc_slice_fill_with` parity.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn alloc_slice_fill_with<T, F>(&self, len: usize, mut f: F) -> &mut [T]
    where
        F: FnMut(usize) -> T,
    {
        let layout = Layout::array::<T>(len).unwrap_or_else(|_| crate::out_of_memory());
        let dst = self.alloc_layout(layout).cast::<T>();
        // SAFETY: `dst` is aligned for `T` and sized for `len` elements. We
        // initialize every slot before forming the slice. If `f` panics the
        // partially-initialized prefix leaks into the arena (reclaimed on
        // `reset`/`Drop`) — same behavior as bumpalo.
        unsafe {
            for i in 0..len {
                dst.as_ptr().add(i).write(f(i));
            }
            core::slice::from_raw_parts_mut(dst.as_ptr(), len)
        }
    }

    /// `bumpalo::Bump::alloc_slice_fill_iter` parity.
    #[inline]
    pub fn alloc_slice_fill_iter<T, I>(&self, iter: I) -> &mut [T]
    where
        I: IntoIterator<Item = T>,
        I::IntoIter: ExactSizeIterator,
    {
        let mut iter = iter.into_iter();
        let len = iter.len();
        self.alloc_slice_fill_with(len, |_| {
            iter.next()
                .expect("ExactSizeIterator under-reported length")
        })
    }

    /// Allocate an uninitialized `[MaybeUninit<T>; len]` slice.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub fn alloc_uninit_slice<T>(&self, len: usize) -> &mut [MaybeUninit<T>] {
        let layout = Layout::array::<T>(len).unwrap_or_else(|_| crate::out_of_memory());
        let dst = self.alloc_layout(layout).cast::<MaybeUninit<T>>();
        // SAFETY: `MaybeUninit<T>` has the same layout as `T` and imposes no
        // initialization invariant.
        unsafe { core::slice::from_raw_parts_mut(dst.as_ptr(), len) }
    }
}

impl Drop for MimallocArena {
    #[inline]
    fn drop(&mut self) {
        if !self.owns {
            // `borrowing_default()` — `mi_heap_main()` is process-lifetime;
            // destroying it would tear down the global allocator.
            return;
        }
        // `mi_heap_destroy` destroys the heap and bulk-frees
        // every block still allocated in it without running per-block free.
        // SAFETY: `self.heap` is a live heap obtained from `mi_heap_new` and
        // is destroyed exactly once here.
        unsafe { mimalloc::mi_heap_destroy(self.heap_ptr()) };
    }
}

// ── core::alloc::Allocator ────────────────────────────────────────────────
//
// Implemented on `&MimallocArena` (not the owned value) so that
// `Vec<T, &'a MimallocArena>` borrows the arena for `'a` — matching
// `bumpalo`'s `&'bump Bump: Allocator` shape and the `ArenaVec<'a, T>` alias.

/// Wrap a raw mimalloc pointer in the `Result<NonNull<[u8]>, AllocError>` shape
/// the `Allocator` trait wants. `#[inline(always)]` keeps codegen identical to
/// the open-coded `match` this replaced (hot path).
#[inline(always)]
fn alloc_result(p: *mut u8, size: usize) -> Result<NonNull<[u8]>, AllocError> {
    NonNull::new(p)
        .map(|p| NonNull::slice_from_raw_parts(p, size))
        .ok_or(AllocError)
}

// SAFETY:
// - `allocate` returns a `mi_heap_malloc[_aligned]` block of ≥`layout.size()`
//   bytes aligned to `layout.align()`, owned by `self.heap`. `deallocate` is
//   `mi_free`; `grow`/`shrink` are `mi_heap_realloc_aligned`, which preserves
//   the `min(old, new)` prefix. Standard mimalloc contracts.
// - For owned arenas (`owns == true`), `mi_heap_destroy` on `reset()`/`Drop`
//   additionally bulk-frees any blocks the caller leaked (`into_bump_slice`,
//   `arena.alloc()`-then-forget).
// - Cloned `&MimallocArena` handles refer to the same instance, satisfying the
//   "any clone may free" requirement.
unsafe impl Allocator for &MimallocArena {
    #[inline]
    fn allocate(&self, layout: Layout) -> Result<NonNull<[u8]>, AllocError> {
        let p = self.aligned_alloc(layout.size(), layout.align());
        alloc_result(p, layout.size())
    }

    #[inline]
    fn allocate_zeroed(&self, layout: Layout) -> Result<NonNull<[u8]>, AllocError> {
        self.assert_owning_thread();
        // SAFETY: `self.heap_ptr()` is live (struct invariant).
        let p = unsafe {
            mimalloc::mi_heap_zalloc_auto_align(self.heap_ptr(), layout.size(), layout.align())
        };
        alloc_result(p.cast(), layout.size())
    }

    #[inline]
    unsafe fn deallocate(&self, ptr: NonNull<u8>, layout: Layout) {
        // SAFETY: caller contract — `ptr` came from this allocator's
        // `mi_heap_malloc[_aligned]`. `mi_free` is thread-safe.
        unsafe { crate::basic::mi_free_checked(ptr.as_ptr().cast(), layout.size(), layout.align()) }
    }

    #[inline]
    unsafe fn grow(
        &self,
        ptr: NonNull<u8>,
        old: Layout,
        new: Layout,
    ) -> Result<NonNull<[u8]>, AllocError> {
        alloc_result(
            self.remap(ptr, old.size(), new.size(), new.align()),
            new.size(),
        )
    }

    #[inline]
    unsafe fn grow_zeroed(
        &self,
        ptr: NonNull<u8>,
        old: Layout,
        new: Layout,
    ) -> Result<NonNull<[u8]>, AllocError> {
        let p = self.remap(ptr, old.size(), new.size(), new.align());
        let p = NonNull::new(p).ok_or(AllocError)?;
        // SAFETY: `p` holds `new.size()` bytes; the `[old.size(), new.size())`
        // tail is uninitialized (either freshly carved or `mi_realloc`ed).
        unsafe { ptr::write_bytes(p.as_ptr().add(old.size()), 0, new.size() - old.size()) };
        Ok(NonNull::slice_from_raw_parts(p, new.size()))
    }

    #[inline]
    unsafe fn shrink(
        &self,
        ptr: NonNull<u8>,
        old: Layout,
        new: Layout,
    ) -> Result<NonNull<[u8]>, AllocError> {
        alloc_result(
            self.remap(ptr, old.size(), new.size(), new.align()),
            new.size(),
        )
    }
}

// SAFETY: a copy of `&MimallocArena` names the same heap, so a block that was allocated through one
// is freed through the other. Copying a reference does not unwind, and moving or dropping one does
// not touch the heap. `core` has this only for `&A` where `A: Allocator`. `Rc` and `Arc` need it to
// be `Clone`.
unsafe impl core::alloc::AllocatorClone for &MimallocArena {}

/// Pick `mi_heap_malloc_aligned` only
/// when `align > MI_MAX_ALIGN_SIZE`, otherwise the cheaper `mi_heap_malloc`,
/// then debug-assert the returned block's usable size covers `len`.
///
/// SAFETY: `heap` must be a live `mi_heap_t*`.
#[inline]
unsafe fn heap_alloc_maybe_aligned(heap: *mut mimalloc::Heap, len: usize, align: usize) -> *mut u8 {
    // SAFETY: caller guarantees `heap` is live.
    let p = unsafe {
        if mimalloc::must_use_aligned_alloc(align) {
            mimalloc::mi_heap_malloc_aligned(heap, len, align)
        } else {
            mimalloc::mi_heap_malloc(heap, len)
        }
    };
    #[cfg(debug_assertions)]
    if !p.is_null() {
        // SAFETY: `p` was just returned by mimalloc.
        let usable = unsafe { mimalloc::mi_malloc_usable_size(p) };
        debug_assert!(
            usable >= len,
            "mimalloc: allocated size is too small: {usable} < {len}"
        );
    }
    p.cast()
}

// ── ArenaVec helpers ─────────────────────────────────────────────────────

/// `bumpalo::collections::String` parity — a UTF-8 buffer backed by the arena.
/// Thin newtype over `Vec<u8, &'a MimallocArena>` so `write!` works and
/// `into_bump_str()` leaks into the arena.
pub struct ArenaString<'a> {
    buf: Vec<u8, &'a MimallocArena>,
}

impl<'a> ArenaString<'a> {
    #[inline]
    pub fn new_in(arena: &'a MimallocArena) -> Self {
        Self {
            buf: Vec::new_in(arena),
        }
    }
    #[inline]
    pub fn from_str_in(s: &str, arena: &'a MimallocArena) -> Self {
        let mut buf = Vec::with_capacity_in(s.len(), arena);
        buf.extend_from_slice(s.as_bytes());
        Self { buf }
    }
    #[inline]
    pub fn as_str(&self) -> &str {
        // SAFETY: `buf` is only ever extended via `push_str`/`write_str`, both
        // of which append UTF-8.
        unsafe { core::str::from_utf8_unchecked(&self.buf) }
    }
    /// `bumpalo::collections::String::into_bump_str` parity.
    #[inline]
    pub fn into_bump_str(self) -> &'a str {
        let bytes = self.buf.into_bump_slice();
        // SAFETY: see `as_str`.
        unsafe { core::str::from_utf8_unchecked(bytes) }
    }
}

impl core::fmt::Write for ArenaString<'_> {
    #[inline]
    fn write_str(&mut self, s: &str) -> core::fmt::Result {
        self.buf.extend_from_slice(s.as_bytes());
        Ok(())
    }
}

impl core::ops::Deref for ArenaString<'_> {
    type Target = str;
    #[inline]
    fn deref(&self) -> &str {
        self.as_str()
    }
}

/// Extension methods on `Vec<T, &MimallocArena>` to cover the
/// `bumpalo::collections::Vec` API gaps.
pub trait ArenaVecExt<'a, T> {
    /// `bumpalo::collections::Vec::into_bump_slice` parity — leaks into the
    /// arena (reclaimed on `reset`/`Drop`).
    fn into_bump_slice(self) -> &'a [T];
    /// `bumpalo::collections::Vec::into_bump_slice_mut` parity.
    fn into_bump_slice_mut(self) -> &'a mut [T];
    /// `bumpalo::collections::Vec::bump` parity — recover the backing arena.
    fn bump(&self) -> &'a MimallocArena;
}

impl<'a, T> ArenaVecExt<'a, T> for Vec<T, &'a MimallocArena> {
    #[inline]
    fn into_bump_slice(self) -> &'a [T] {
        &*self.leak()
    }
    #[inline]
    fn into_bump_slice_mut(self) -> &'a mut [T] {
        self.leak()
    }
    #[inline]
    fn bump(&self) -> &'a MimallocArena {
        *self.allocator()
    }
}

impl<'a, T> ArenaVecExt<'a, T> for crate::BabyVec<'a, T> {
    #[inline]
    fn into_bump_slice(self) -> &'a [T] {
        &*self.leak()
    }
    #[inline]
    fn into_bump_slice_mut(self) -> &'a mut [T] {
        self.leak()
    }
    #[inline]
    fn bump(&self) -> &'a MimallocArena {
        *self.allocator()
    }
}

#[cfg(test)]
mod tests {
    use super::whole_groups;

    #[test]
    fn whole_groups_are_at_multiples_of_the_group() {
        // a group of one page: every run as it is
        assert_eq!(whole_groups(3..9, 1), 3..9);
        // 512 pages of 4 KiB are 2 MiB
        assert_eq!(whole_groups(512..1024, 512), 512..1024);
        assert_eq!(whole_groups(500..1030, 512), 512..1024);
        assert_eq!(whole_groups(1..2047, 512), 512..1536);
        // not a power of two
        assert_eq!(whole_groups(4..10, 3), 6..9);
        // no whole group: the range is empty, whichever way its ends lie
        for run in [0..511, 1..512, 513..1023, 700..701, 512..512] {
            let whole = whole_groups(run, 512);
            assert!(whole.start >= whole.end, "{whole:?}");
        }
    }
}
