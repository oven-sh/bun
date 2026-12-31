//! Run with `RUSTFLAGS=--cfg=bun_debug` or `--cfg=bun_hardened` too: those builds check more.

#[cfg(all(unix, not(miri)))]
mod fork;
#[cfg(all(unix, not(miri)))]
mod process;

use core::ffi::c_void;
use core::ptr;
use core::sync::atomic::Ordering::{AcqRel, Relaxed};
use core::sync::atomic::{AtomicBool, AtomicPtr};
use std::thread;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
/// One of each kind: slabs of many and of few blocks, the three classes of runs, and huge.
const SIZES: [usize; 7] = [8, 200, 9 * KIB, 20 * KIB, 100 * KIB, 300 * KIB, 600 * KIB];

struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 = (self.0.wrapping_mul(6364136223846793005)).wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % limit
    }

    /// Mostly small.
    fn size(&mut self) -> usize {
        let largest_shift =
            [8, 8, 10, 12, 14, 15, 18, 21][self.below(if cfg!(miri) { 6 } else { 8 })];
        let shift = 1 + self.below(largest_shift);
        self.below(1 << shift)
    }
}

/// A block that says how long it is, and has a pattern that any overlap or lost page breaks.
struct Block(*mut u8);

// SAFETY: it is the only pointer to its block.
unsafe impl Send for Block {}

impl Block {
    const HEADER: usize = size_of::<usize>();

    fn offsets(size: usize) -> impl Iterator<Item = usize> {
        (Block::HEADER..size).step_by(if cfg!(miri) { 4096 } else { 504 })
    }

    fn mark(p: *mut c_void, size: usize) -> Block {
        assert!(!p.is_null());
        let p = p.cast::<u8>();
        // SAFETY: the block has `size` bytes.
        unsafe {
            assert!(mi_usable_size(p.cast()) >= size);
            p.cast::<usize>().write_unaligned(size);
            Block::offsets(size).for_each(|at| p.add(at).write(size as u8 | 1));
            p.add(size - 1).write(size as u8 | 1);
        }
        Block(p)
    }

    fn new(heap: &'static Heap, random: &mut Random) -> Block {
        let size = Block::HEADER + 1 + random.size();
        let align = 1 << random.below(18).saturating_sub(random.below(32));
        let is_zeroed = random.below(4) == 0;
        let p = match is_zeroed {
            true => mi_heap_zalloc_aligned(heap, size, align),
            false => mi_heap_malloc_auto_align(heap, size, align),
        };
        assert!(p.addr().is_multiple_of(align.max(16)));
        // SAFETY: the block has `size` bytes, which are initialized if it is zeroed.
        let is_zero = |at| unsafe { *p.cast::<u8>().add(at) } == 0;
        assert!(!is_zeroed || Block::offsets(size).chain([0, size - 1]).all(is_zero));
        Block::mark(p, size)
    }

    /// Checks the first `limit` bytes.
    fn check(&self, limit: usize) {
        // SAFETY: `mark` wrote these.
        unsafe {
            let size = self.0.cast::<usize>().read_unaligned();
            let offsets = Block::offsets(size).chain([size - 1]);
            assert!(
                offsets
                    .take_while(|&at| at < limit)
                    .all(|at| *self.0.add(at) == size as u8 | 1)
            );
        }
    }

    fn reallocate(self, heap: &'static Heap, random: &mut Random) -> Block {
        self.check(usize::MAX);
        // SAFETY: the block is live.
        unsafe {
            let size = match random.below(2) {
                0 => random.size(),
                _ => (mi_usable_size(self.0.cast()) * (2 + random.below(12)) / 8).min(4 * MIB),
            } + Block::HEADER
                + 1;
            let p = mi_heap_realloc(heap, self.0.cast(), size);
            Block(p.cast()).check(size);
            Block::mark(p, size)
        }
    }

    fn free(self) {
        self.check(usize::MAX);
        free(self.0.cast());
    }
}

fn free(p: *mut c_void) {
    // SAFETY: the tests that do not pass a live block are about what happens then. This form can unwind.
    unsafe { inlined::free(p) }
}

/// `STRESS=100` runs 100 times as long.
fn steps() -> usize {
    let factor = option_env!("STRESS").map_or(1, |it| it.parse().unwrap());
    factor * if cfg!(miri) { 120 } else { 40_000 }
}

fn idle(random: &mut Random) {
    match random.below(if cfg!(miri) { 100 } else { 2000 }) {
        0 => mi_on_thread_idle(),
        1 => mi_collect(false),
        2 => mi_collect(true),
        // SAFETY: nothing is allocated or freed before the end.
        3..8 if unsafe { mi_on_thread_idle_start() } => {
            (0..random.below(50)).for_each(|_| thread::yield_now());
            mi_on_thread_idle_end();
        }
        _ => {}
    }
}

/// Replaces blocks in `slots`, now at random and now a stretch at a time.
fn exchange(heap: &'static Heap, slots: &[AtomicPtr<u8>], seed: u64, steps: usize) {
    let mut random = Random(seed);
    let (mut index, mut stretch, mut same) = (0, 0, 0);
    for _ in 0..steps {
        if stretch == 0 {
            index = random.below(slots.len());
            stretch =
                1 + random.below(slots.len() / 2) * usize::from(random.below(slots.len() / 8) == 0);
            same = random.below(1 << 30) as u64;
        }
        (index, stretch) = ((index + 1) % slots.len(), stretch - 1);
        let new = if same.is_multiple_of(3) {
            ptr::null_mut()
        } else {
            Block::new(heap, &mut Random(same)).0
        };
        let old = Block(slots[index].swap(new, AcqRel));
        match random.below(8) {
            _ if old.0.is_null() => {}
            0 => old.reallocate(heap, &mut random).free(),
            _ => old.free(),
        }
        idle(&mut random);
    }
}

fn slots() -> Vec<AtomicPtr<u8>> {
    (0..if cfg!(miri) { 32 } else { 3000 })
        .map(|_| AtomicPtr::default())
        .collect()
}

fn free_all(slots: Vec<AtomicPtr<u8>>) {
    let blocks = slots.into_iter().map(AtomicPtr::into_inner);
    blocks
        .filter(|p| !p.is_null())
        .for_each(|p| Block(p).free());
}

/// Threads come and go, so their pages become orphans and are adopted.
fn exchange_on_threads(heap: &'static Heap, slots: &[AtomicPtr<u8>]) {
    let generations = if cfg!(miri) { 2 } else { 8 };
    let lane = |lane: u64| {
        for generation in 0..generations {
            let body = || {
                exchange(
                    heap,
                    slots,
                    lane * 100 + generation as u64,
                    steps() / generations,
                )
            };
            thread::scope(|scope| scope.spawn(body).join().unwrap());
        }
    };
    thread::scope(|scope| {
        for index in 0..if cfg!(miri) { 3 } else { 6 } {
            scope.spawn(move || lane(index));
        }
    });
}

fn with_heap(arena: Option<&'static Arena>, body: impl FnOnce(&'static Heap)) {
    let heap = mi_heap_new_in_arena(arena).unwrap();
    body(heap);
    // SAFETY: `body` keeps none of its blocks.
    unsafe { mi_heap_destroy(heap) };
}

fn exclusive_arena(size: usize) -> (&'static Arena, core::ops::Range<usize>) {
    let memory = vec![0xaau8; size + 64 * KIB - 1].leak().as_mut_ptr_range();
    let mut arena = None;
    // SAFETY: the memory is leaked, and pinned so that it is never purged.
    assert!(unsafe {
        mi_manage_os_memory_ex(
            memory.start.cast(),
            size + 64 * KIB - 1,
            true,
            true,
            false,
            -1,
            true,
            &mut arena,
        )
    });
    (arena.unwrap(), memory.start.addr()..memory.end.addr())
}

/// Whether all of it can be allocated as one block.
fn is_all_free(arena: &'static Arena, size: usize) -> bool {
    let mut is_free = false;
    with_heap(Some(arena), |heap| {
        is_free = !mi_heap_malloc(heap, size - 4 * KIB).is_null()
    });
    is_free
}

#[test]
fn one_thread_keeps_blocks_intact() {
    let slots = slots();
    exchange(mi_heap_main(), &slots, 1, steps());
    free_all(slots);
}

#[test]
fn threads_free_each_others_blocks_in_the_main_heap() {
    let slots = slots();
    exchange_on_threads(mi_heap_main(), &slots);
    free_all(slots);
}

#[test]
fn threads_free_each_others_blocks_in_a_heap() {
    with_heap(None, |heap| {
        let slots = slots();
        exchange_on_threads(heap, &slots);
        assert_ne!(mi_heap_allocated_bytes(heap), 0);
        free_all(slots);
        assert_eq!(mi_heap_allocated_bytes(heap), 0);
    });
}

/// A batch is long enough for its records and bitmaps to go back to the system.
#[test]
#[cfg(not(miri))]
fn threads_free_each_others_batches_and_purge() {
    let shared = AtomicPtr::new(Box::into_raw(Box::<Vec<Block>>::default()));
    let replace = |new| {
        // SAFETY: it holds a box until the last call, and the swap gave that to this thread alone.
        let old = unsafe { Box::from_raw(shared.swap(new, AcqRel)) };
        old.into_iter().for_each(Block::free);
    };
    let lane = &|seed| {
        let mut random = Random(seed);
        for _ in 0..steps() / 2000 {
            let size = [2000, 9000, 30_000, 200_000, 700_000][random.below(5)];
            let batch = (0..12 * MIB / size).map(|_| Block::mark(mi_malloc(size), 1000));
            replace(Box::into_raw(Box::new(batch.collect())));
            mi_collect(true);
        }
    };
    thread::scope(|scope| (0..4).for_each(|seed| drop(scope.spawn(move || lane(seed)))));
    replace(ptr::null_mut());
}

#[test]
fn freeing_the_blocks_of_ended_threads_releases_every_page() {
    let size = if cfg!(miri) { 2 * MIB } else { 256 * MIB };
    let (arena, _) = exclusive_arena(size);
    with_heap(Some(arena), |heap| {
        let slots = slots();
        let lane = |seed| {
            let mut random = Random(seed);
            for _ in 0..steps() {
                let size = [64, 700, 4000, 16000, 20000][random.below(5)];
                let new = Block::mark(mi_heap_malloc(heap, size), size);
                free(slots[random.below(slots.len())].swap(new.0, AcqRel).cast());
            }
        };
        let empty =
            |slots: &[AtomicPtr<u8>]| slots.iter().for_each(|it| free(it.load(Relaxed).cast()));
        thread::scope(|scope| {
            [1, 2, 3]
                .map(|seed| scope.spawn(move || lane(seed)))
                .map(|it| it.join().unwrap())
        });
        thread::scope(|scope| {
            slots
                .chunks(slots.len() / 4)
                .for_each(|part| drop(scope.spawn(|| empty(part))))
        });
        assert!(is_all_free(arena, size));
    });
}

mod blocks_freed_for_a_waiting_thread_can_be_reused {
    use super::*;

    /// One thread fills most of an arena and calls `wait`. Another frees the blocks and needs half of the arena.
    fn check(frees_half: bool, head_start_ms: u64, wait: fn(is_done: &dyn Fn() -> bool)) {
        let arena_size = if cfg!(miri) { 16 * MIB } else { 32 * MIB };
        let (arena, _) = exclusive_arena(arena_size);
        let check_size = |heap, size: usize| {
            let (sender, receiver) = std::sync::mpsc::sync_channel(1);
            let is_done = &AtomicBool::new(false);
            let allocate = move || Block::mark(mi_heap_malloc(heap, size), Block::HEADER + 1);
            thread::scope(|scope| {
                scope.spawn(move || {
                    let count = arena_size * 5 / 8 / size;
                    let mut blocks: Vec<_> = (0..count).map(|_| allocate()).collect();
                    if frees_half {
                        let mut is_freed = [true, false].into_iter().cycle();
                        let half = blocks.extract_if(.., |_| is_freed.next().unwrap());
                        half.for_each(Block::free);
                    }
                    sender.send(blocks).unwrap();
                    wait(&|| is_done.load(Relaxed));
                });
                let blocks = receiver.recv().unwrap();
                thread::sleep(core::time::Duration::from_millis(head_start_ms));
                blocks.into_iter().for_each(Block::free);
                let has_room = || {
                    let slices = (0..arena_size / 2 / (64 * KIB))
                        .map(|_| mi_heap_malloc_aligned(heap, 60 * KIB, 64 * KIB));
                    let slices: Vec<_> = slices.collect();
                    slices.iter().copied().for_each(free);
                    !slices.contains(&ptr::null_mut())
                };
                let start = std::time::Instant::now();
                let mut in_time =
                    (0u64..).take_while(|_| cfg!(miri) || start.elapsed().as_secs() < 30);
                let has_room = in_time.any(|_| has_room());
                is_done.store(true, Relaxed);
                assert!(has_room, "blocks of {size} bytes");
            });
        };
        for size in [8000, 30_000, 120_000] {
            with_heap(Some(arena), |heap| check_size(heap, size));
        }
    }

    fn spin(is_done: &dyn Fn() -> bool) {
        while !is_done() {
            thread::yield_now();
        }
    }

    #[test]
    fn if_it_filled_its_pages_in_one_go() {
        check(false, 0, spin);
    }

    #[test]
    #[cfg(not(miri))]
    fn if_it_is_parked() {
        // Long enough for the scavenger to be done with the thread.
        check(true, 400, |is_done| {
            // SAFETY: nothing is allocated or freed before the end.
            assert!(unsafe { mi_on_thread_idle_start() });
            spin(is_done);
            mi_on_thread_idle_end();
        });
    }

    #[test]
    #[cfg(not(miri))]
    fn if_it_swept_itself_first() {
        check(true, 100, |is_done| {
            mi_on_thread_idle();
            spin(is_done);
        });
    }

    #[test]
    #[cfg(not(miri))]
    fn if_it_never_needs_another_page() {
        check(true, 0, |is_done| {
            while !is_done() {
                free(mi_malloc(8));
            }
        });
    }
}

#[test]
fn a_heap_can_be_destroyed_while_its_threads_go_on_or_end() {
    let size = 8 * MIB;
    let (arena, _) = exclusive_arena(size);
    for round in 0..steps() / 200 + 1 {
        let heap = mi_heap_new_in_arena(Some(arena)).unwrap();
        let barrier = &std::sync::Barrier::new(4);
        let work = move |seed| {
            let mut random = Random(seed);
            SIZES
                .iter()
                .for_each(|&size| _ = Block::mark(mi_heap_malloc(heap, size + 1), size + 1));
            barrier.wait();
            (0..random.below(3)).for_each(|_| mi_on_thread_idle());
        };
        thread::scope(|scope| {
            (0..3).for_each(|index| drop(scope.spawn(move || work(round as u64 * 3 + index))));
            barrier.wait();
            // SAFETY: the threads are done with it.
            unsafe { mi_heap_destroy(heap) };
            assert!(is_all_free(arena, size));
        });
    }
}

#[test]
fn an_exclusive_arena_is_all_that_its_heap_gets_and_nobody_elses() {
    let (arena, range) = exclusive_arena(MIB);
    for (size, align) in [
        (16 * KIB, 16 * KIB),
        (40 * KIB, 1),
        (100, 256 * KIB),
        (600 * KIB, 1),
    ] {
        with_heap(Some(arena), |heap| {
            let blocks = core::iter::repeat_with(|| mi_heap_zalloc_aligned(heap, size, align));
            let count = blocks.take_while(|p| !p.is_null()).fold(0, |count, p| {
                assert!(range.contains(&p.addr()) && p.addr() + size <= range.end);
                assert!(p.addr().is_multiple_of(align));
                // SAFETY: the block is zeroed. The arena's memory was not.
                assert_eq!(unsafe { *p.cast::<u8>().add(size - 1) }, 0);
                count + 1
            });
            assert!(count * size.max(align) >= MIB / 2);
        });
        let other = mi_malloc_aligned(size, align);
        assert!(!range.contains(&other.addr()));
        free(other);
    }
}

#[test]
fn an_allocation_that_fails_is_tried_again_after_a_collection() {
    let (arena, _) = exclusive_arena(64 * KIB);
    with_heap(Some(arena), |heap| {
        // Its page stays current, and has the only slice.
        free(mi_heap_malloc(heap, 8));
        assert!(!mi_heap_malloc(heap, 1000).is_null());
    });
}

#[test]
fn the_gaps_in_a_full_arena_hold_smaller_blocks() {
    let (arena, _) = exclusive_arena(4 * MIB);
    with_heap(Some(arena), |heap| {
        let allocate = |size, align| {
            let p = mi_heap_malloc_aligned(heap, size, align);
            assert!(p.addr().is_multiple_of(align));
            (!p.is_null()).then(|| Block::mark(p, size))
        };
        let sizes = [20_000, 40_000, 60_000].into_iter().cycle();
        let mut blocks: Vec<_> = sizes.map_while(|size| allocate(size, 16)).collect();
        blocks.extend(core::iter::from_fn(|| allocate(16_000, 16 * KIB)));
        let mut is_freed = [false, true, true].into_iter().cycle();
        (blocks.extract_if(.., |_| is_freed.next().unwrap())).for_each(Block::free);
        let kept = blocks.len();
        blocks.extend(core::iter::from_fn(|| allocate(16_000, 16 * KIB)));
        assert!((blocks.len() - kept) * 16 * KIB > 2 * MIB);
        blocks.into_iter().for_each(Block::free);
    });
}

#[test]
fn blocks_stay_intact_in_an_arena_that_is_mostly_full() {
    let (arena, _) = exclusive_arena(MIB);
    let mut random = Random(1);
    for _ in 0..if cfg!(miri) { 2 } else { 300 } {
        with_heap(Some(arena), |heap| {
            let mut blocks = Vec::<Block>::new();
            for _ in 0..200 {
                let size = [4, 16, 20, 64, 64, 64, 100, 256][random.below(8)] * KIB - 100;
                let align = 1 << random.below(17).saturating_sub(random.below(16));
                let p = mi_heap_malloc_aligned(heap, size, align);
                assert!(p.addr().is_multiple_of(align));
                blocks.extend((!p.is_null()).then(|| Block::mark(p, size)));
                if p.is_null() {
                    (blocks.drain(random.below(blocks.len())..)).for_each(Block::free);
                }
            }
            blocks.into_iter().for_each(Block::free);
        });
    }
}

#[test]
#[cfg(not(miri))]
fn a_busy_thread_does_not_hold_the_pages_that_it_refilled() {
    let (arena, _) = exclusive_arena(128 * MIB);
    for size in [8000, 120_000] {
        with_heap(Some(arena), |heap| {
            let allocate = |size| AtomicPtr::new(mi_heap_malloc(heap, size));
            let mut blocks: Vec<_> = (0..96 * MIB / size).map(|_| allocate(size)).collect();
            (blocks.iter().step_by(2)).for_each(|p| free(p.load(Relaxed)));
            (blocks.iter_mut().step_by(2)).for_each(|p| *p = allocate(size));
            let has_room = || {
                blocks.iter().for_each(|p| free(p.load(Relaxed)));
                (0..64).all(|_| !mi_heap_malloc(heap, 1_000_000).is_null())
            };
            assert!(thread::scope(|scope| scope.spawn(has_room).join().unwrap()));
        });
    }
}

#[test]
fn one_large_block_of_a_slab_is_reused_after_another_thread_freed_it() {
    with_heap(None, |heap| {
        let allocate = |_| mi_heap_malloc(heap, 16_000);
        let blocks: Vec<_> = (0..64).map(allocate).collect();
        let freed: Vec<_> = (blocks.iter().step_by(4).copied().map(AtomicPtr::new)).collect();
        thread::scope(|scope| _ = scope.spawn(|| freed.iter().for_each(|p| free(p.load(Relaxed)))));
        let was_freed = |p: &*mut c_void| freed.iter().any(|it| it.load(Relaxed) == *p);
        assert!((0..16).map(allocate).filter(was_freed).count() > 8);
    });
}

#[test]
fn every_alignment_is_honored() {
    for align in (0..=if cfg!(miri) { 18 } else { 26 }).map(|shift| 1usize << shift) {
        for size in [0, 1, align - 1, align, align + 1] {
            let blocks = [(); 2].map(|()| mi_malloc_auto_align(size, align));
            assert!(blocks[0] != blocks[1]);
            assert!(
                blocks
                    .iter()
                    .all(|p| !p.is_null() && p.addr().is_multiple_of(align))
            );
            blocks.into_iter().for_each(free);
        }
    }
    assert!(mi_malloc_aligned(8, 0).is_null());
    assert!(mi_malloc_aligned(8, 24).is_null());
}

#[test]
fn an_impossible_size_fails_and_leaves_the_block() {
    for size in [1 << 50, isize::MAX as usize, usize::MAX - 4095, usize::MAX] {
        assert!(mi_malloc(size).is_null());
        assert!(mi_zalloc_aligned(size, 4096).is_null());
        assert!(mi_good_size(size) >= size);
        for old in SIZES {
            let block = Block::mark(mi_malloc(old + 1), old + 1);
            // SAFETY: the block is live.
            unsafe {
                assert!(mi_realloc(block.0.cast(), size).is_null());
                assert!(mi_expand(block.0.cast(), size).is_null());
            }
            block.free();
        }
    }
    assert!(mi_malloc_aligned(1, 1 << 63).is_null());
    assert!(mi_calloc(1 << 32, 1 << 32).is_null());
    #[cfg(unix)]
    assert_eq!(
        std::io::Error::last_os_error().kind(),
        std::io::ErrorKind::OutOfMemory
    );
}

#[test]
fn reallocating_moves_a_block_to_the_heap_that_is_asked() {
    for size in SIZES {
        with_heap(None, |heap| {
            // SAFETY: the block is live.
            let p = unsafe { mi_realloc(mi_heap_malloc(heap, size), size) };
            assert_eq!(mi_heap_allocated_bytes(heap), 0);
            // SAFETY: the block is live.
            unsafe { mi_heap_realloc(heap, p, size) };
            assert!(mi_heap_allocated_bytes(heap) >= size);
        });
    }
}

#[test]
fn a_huge_block_grows_and_shrinks_where_it_is() {
    let (arena, _) = exclusive_arena(4 * MIB);
    with_heap(Some(arena), |heap| {
        let p = mi_heap_malloc(heap, 2 * MIB);
        // SAFETY: the block is live.
        unsafe {
            assert_eq!(mi_heap_realloc(heap, p, 3 * MIB), p);
            assert!(mi_heap_malloc(heap, 2 * MIB).is_null());
            assert_eq!(mi_heap_realloc(heap, p, MIB), p);
            assert!(!mi_heap_malloc(heap, 2 * MIB).is_null());
        }
    });
}

#[test]
fn knows_its_own_memory() {
    let other = Box::new(0u8);
    assert!(!mi_is_in_heap_region(ptr::from_ref(&*other).cast()));
    assert!(!mi_is_in_heap_region(ptr::null()));
    assert!(!mi_is_in_heap_region(ptr::without_provenance(usize::MAX)));
    for size in SIZES {
        let p = mi_malloc(size);
        assert!(mi_is_in_heap_region(p) && mi_is_in_heap_region(p.wrapping_byte_add(size - 1)));
        free(p);
    }
}

#[test]
#[cfg(not(miri))]
fn statistics_can_be_read_while_other_threads_allocate() {
    let is_done = AtomicBool::new(false);
    thread::scope(|scope| {
        scope.spawn(|| {
            while !is_done.load(Relaxed) {
                free(mi_stats_json().cast());
                free(mi_heap_dump_json(true, true).cast());
            }
        });
        let slots = slots();
        let result = std::panic::catch_unwind(|| exchange_on_threads(mi_heap_main(), &slots));
        is_done.store(true, Relaxed);
        result.unwrap();
        free_all(slots);
    });
    assert!(mi_stats().to_string().starts_with("      blocks of size"));
}

mod misuse {
    use super::*;

    const NOT_LIVE: &str = "malloc: double free or use of a freed block";
    const NOT_A_BLOCK: &str = "malloc: pointer is not the start of an allocated block";

    fn message_of(body: impl FnOnce()) -> String {
        let panic = std::panic::catch_unwind(core::panic::AssertUnwindSafe(body)).unwrap_err();
        *panic.downcast().unwrap()
    }

    /// No other test reuses what is freed here.
    fn for_each_size(body: impl Fn(&'static Heap, usize)) {
        let (arena, _) = exclusive_arena(4 * MIB);
        SIZES
            .into_iter()
            .for_each(|size| with_heap(Some(arena), |heap| body(heap, size)));
        // The fast paths are for slabs outside an exclusive arena. Such a page stays its heap's current one.
        for size in SIZES.into_iter().filter(|&it| it < 16 * KIB) {
            with_heap(None, |heap| body(heap, size));
        }
    }

    fn on_another_thread<T: Send>(p: *mut c_void, body: fn(*mut c_void) -> T) -> T {
        let p = AtomicPtr::new(p);
        thread::scope(|scope| scope.spawn(|| body(p.into_inner())).join().unwrap())
    }

    #[test]
    fn double_free() {
        for (is_first_remote, is_second_remote) in [(false, false), (false, true), (true, true)] {
            for_each_size(|heap, size| {
                let p = mi_heap_malloc(heap, size);
                if is_first_remote {
                    on_another_thread(p, free)
                } else {
                    free(p)
                }
                let again = |p| message_of(|| free(p));
                let message = if is_second_remote {
                    on_another_thread(p, again)
                } else {
                    again(p)
                };
                assert_eq!(
                    message,
                    if size > 512 * KIB {
                        NOT_A_BLOCK
                    } else {
                        NOT_LIVE
                    }
                );
            });
        }
    }

    /// The fast path does not look at what other threads freed, so this shows before the block is handed out again.
    #[test]
    fn double_free_first_by_another_thread() {
        let heap = mi_heap_new().unwrap();
        let p = mi_heap_malloc(heap, 200);
        on_another_thread(p, free);
        let message = message_of(|| {
            free(p);
            (0..1000).for_each(|_| assert!(mi_heap_zalloc_aligned(heap, 200, 1) != p));
        });
        assert_eq!(message, NOT_LIVE);
    }

    #[test]
    fn use_of_a_freed_block() {
        for free in [free, |p| on_another_thread(p, free)] {
            for_each_size(|heap, size| {
                let p = mi_heap_malloc(heap, size);
                free(p);
                // SAFETY: it does not get as far as the block.
                let reallocate = || _ = unsafe { mi_heap_realloc_aligned(heap, p, size, 1) };
                assert_eq!(
                    message_of(reallocate),
                    if size > 512 * KIB {
                        NOT_A_BLOCK
                    } else {
                        NOT_LIVE
                    }
                );
            });
        }
    }

    #[test]
    fn pointer_into_a_block() {
        for_each_size(|heap, size| {
            let p = mi_heap_malloc(heap, size);
            for offset in [1, 8, 16, 4 * KIB, 16 * KIB, 64 * KIB]
                .into_iter()
                .filter(|&it| it < size)
            {
                let message = message_of(|| free(p.wrapping_byte_add(offset)));
                assert!(message == NOT_A_BLOCK || message == NOT_LIVE);
            }
            free(p);
        });
    }

    #[test]
    fn pointer_to_other_memory() {
        let (mut local, p) = (0u64, mi_malloc(16));
        // The last two have the low bits of a live block.
        for other in [
            (&raw mut local).cast(),
            p.wrapping_byte_add(1 << 46),
            p.wrapping_byte_add(1 << 63),
        ] {
            assert_eq!(message_of(|| free(other)), NOT_A_BLOCK);
        }
        free(p);
    }

    #[test]
    fn the_c_librarys_free_only_ignores_other_memory() {
        // SAFETY: as in `free`.
        let free = |p| unsafe { inlined::free_unless_foreign(p) };
        free(ptr::from_mut(&mut 0u64).cast());
        free(ptr::null_mut());
        for_each_size(|heap, size| {
            let p = mi_heap_malloc(heap, size);
            assert_eq!(message_of(|| free(p.wrapping_byte_add(1))), NOT_A_BLOCK);
            free(p);
            assert!([NOT_LIVE, NOT_A_BLOCK].contains(&&*message_of(|| free(p))));
        });
    }

    #[test]
    fn wrong_size() {
        let p = mi_malloc(100);
        // SAFETY: the block is live.
        let message = message_of(|| unsafe { mi_free_size_aligned(p, 1000, 1) });
        assert_eq!(
            message,
            "malloc: block freed with a size or alignment it does not have"
        );
        free(p);
    }

    #[test]
    #[cfg(not(bun_asan))]
    fn writing_to_freed_blocks_does_not_steer_the_allocator() {
        with_heap(None, |heap| {
            let allocate = || {
                (0..200)
                    .map(|_| mi_heap_malloc(heap, 48))
                    .collect::<Vec<_>>()
            };
            for p in allocate() {
                free(p);
                // SAFETY: the page is still the heap's current one.
                unsafe { p.write_bytes(0x41, 48) };
            }
            let mut blocks = allocate();
            blocks.sort();
            blocks.dedup();
            assert_eq!(blocks.len(), 200);
            blocks.into_iter().for_each(free);
        });
    }

    #[test]
    #[cfg(all(bun_debug, not(bun_asan)))]
    fn overflow_by_one_byte() {
        for_each_size(|heap, size| {
            let p = mi_heap_malloc(heap, size);
            // SAFETY: the byte is in the block, after what was asked for.
            unsafe { p.byte_add(size).write_bytes(0, 1) };
            assert_eq!(
                message_of(|| free(p)),
                "malloc: write past the end of a block"
            );
        });
    }

    #[test]
    #[cfg(bun_hardened)]
    fn a_hardened_build_shuffles_and_wipes() {
        with_heap(None, |heap| {
            let blocks = [(); 40].map(|()| mi_heap_zalloc_aligned(heap, 48, 1));
            assert!(!blocks.is_sorted());
            free(blocks[0]);
            // SAFETY: the page is still the heap's current one.
            assert_eq!(unsafe { *blocks[0].cast::<[u8; 48]>() }, [0xdf; 48]);
        });
    }
}

#[cfg(all(unix, not(miri)))]
mod system {
    use super::*;

    #[test]
    #[cfg(target_env = "gnu")]
    fn a_fork_waits_for_a_thread_that_allocates_with_a_stream_locked() {
        unsafe extern "C" {
            fn flockfile(stream: *mut libc::FILE);
            fn funlockfile(stream: *mut libc::FILE);
        }
        /// As in an executable that exports `malloc`.
        #[unsafe(no_mangle)]
        extern "C" fn __sched_cpualloc(count: usize) -> *mut c_void {
            mi_malloc(count.next_multiple_of(8))
        }
        #[unsafe(no_mangle)]
        extern "C" fn __sched_cpufree(set: *mut c_void) {
            free(set);
        }
        // Too short a pause only makes this pass for no reason.
        let pause = || thread::sleep(core::time::Duration::from_millis(100));
        free(mi_malloc(8));
        // SAFETY: the stream is open while it is used, and the child exits at once.
        thread::scope(|scope| unsafe {
            let stream = libc::tmpfile();
            flockfile(stream);
            scope.spawn(|| libc::fflush(ptr::null_mut()));
            pause();
            scope.spawn(|| match libc::fork() {
                0 => libc::_exit(0),
                child => libc::waitpid(child, ptr::null_mut(), 0),
            });
            pause();
            with_heap(None, |heap| assert!(!mi_heap_malloc(heap, 8).is_null()));
            funlockfile(stream);
        });
    }

    /// systemd's `SystemCallFilter=@system-service` kills a process that calls it.
    #[test]
    #[cfg(target_os = "linux")]
    fn nothing_calls_mincore() {
        use libc::{BPF_ABS, BPF_JEQ, BPF_JMP, BPF_LD, BPF_RET};
        // SAFETY: a null filter is refused, with EFAULT if filters can be installed.
        unsafe {
            libc::prctl(
                libc::PR_SET_SECCOMP,
                libc::SECCOMP_MODE_FILTER as usize,
                0usize,
            )
        };
        if std::io::Error::last_os_error().raw_os_error() != Some(libc::EFAULT) {
            return;
        }
        let step = |code: u32, jf, k| libc::sock_filter {
            code: code as u16,
            jt: 0,
            jf,
            k,
        };
        let mut filter = [
            step(BPF_LD | BPF_ABS, 0, 0),
            step(BPF_JMP | BPF_JEQ, 1, libc::SYS_mincore as u32),
            step(BPF_RET, 0, libc::SECCOMP_RET_KILL_PROCESS),
            step(BPF_RET, 0, libc::SECCOMP_RET_ALLOW),
        ];
        let program = libc::sock_fprog {
            len: filter.len() as u16,
            filter: filter.as_mut_ptr(),
        };
        free(mi_malloc(8));
        let mut status = -1;
        // SAFETY: the pointers outlive the calls, and the child exits without unwinding.
        unsafe {
            let child = libc::fork();
            if child == 0 {
                libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1usize, 0usize, 0usize, 0usize);
                let failed = libc::prctl(
                    libc::PR_SET_SECCOMP,
                    libc::SECCOMP_MODE_FILTER as usize,
                    &raw const program,
                );
                for size in SIZES.into_iter().chain(SIZES) {
                    free(mi_heap_zalloc_aligned(mi_heap_main(), size, 16));
                }
                mi_on_thread_idle();
                mi_collect(true);
                libc::_exit(failed);
            }
            libc::waitpid(child, &raw mut status, 0);
        }
        assert_eq!(status, 0);
    }

    #[test]
    #[cfg_attr(
        target_os = "macos",
        ignore = "`fork` copies one mapping at a time while other threads run, so blocks and their bits disagree"
    )]
    fn a_forked_child_can_use_what_other_threads_were_using() {
        // The first allocation of the process registers the fork handlers.
        free(mi_malloc(8));
        let slots = slots();
        thread::scope(|scope| {
            let others = scope.spawn(|| exchange_on_threads(mi_heap_main(), &slots));
            for seed in (0..20).take_while(|_| !others.is_finished()) {
                let mut status = -1;
                // SAFETY: the child only uses the allocator, and exits without unwinding.
                unsafe {
                    let child = libc::fork();
                    if child == 0 {
                        libc::alarm(60);
                        let result = std::panic::catch_unwind(|| {
                            exchange(mi_heap_main(), &slots, seed, 1000)
                        });
                        libc::_exit(result.is_err().into());
                    }
                    libc::waitpid(child, &raw mut status, 0);
                }
                assert_eq!(status, 0);
            }
        });
        free_all(slots);
    }

    #[test]
    fn a_forked_child_can_use_what_waiting_threads_were_using() {
        const THREADS: usize = 6;
        process::in_own_process(|| {
            // SAFETY: no preconditions. A thread that panics leaves the others at the barrier.
            unsafe { libc::alarm(120) };
            Opt::Scavenger.set(0);
            let (slots, barrier) = (&slots(), &std::sync::Barrier::new(THREADS + 1));
            let results = thread::scope(|scope| {
                for lane in 0..THREADS as u64 {
                    scope.spawn(move || {
                        for round in 0..8 {
                            exchange(mi_heap_main(), slots, lane * 100 + round, 1000);
                            barrier.wait();
                            barrier.wait();
                        }
                    });
                }
                core::array::from_fn(|seed| {
                    barrier.wait();
                    let result = fork::holds_in_a_forked_child(|| {
                        exchange(mi_heap_main(), slots, seed as u64, 1000);
                        true
                    });
                    barrier.wait();
                    result
                })
            });
            assert_eq!(results, [true; 8]);
        });
    }

    #[cfg(target_os = "linux")]
    mod without_address_space {
        use super::*;

        /// Asks a child that can map nothing more once it has run `prepare`.
        fn check<T>(prepare: impl FnOnce() -> T, holds: impl FnOnce(T) -> bool) {
            let nothing = libc::rlimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            free(mi_malloc(8));
            let mut status = -1;
            // SAFETY: the pointers outlive the calls, and the child exits without unwinding.
            unsafe {
                let child = libc::fork();
                if child == 0 {
                    let prepared = prepare();
                    libc::setrlimit(libc::RLIMIT_AS, &raw const nothing);
                    libc::_exit((!holds(prepared)).into());
                }
                libc::waitpid(child, &raw mut status, 0);
            }
            assert_eq!(status, 0);
        }

        fn buffers() -> Vec<*mut c_void> {
            (0..256).map(|_| mi_malloc(MIB)).collect()
        }

        fn purge(blocks: &[*mut c_void]) {
            blocks.iter().copied().for_each(free);
            mi_collect(true);
        }

        /// With domains it is unmapped, and only a limit that leaves room can be met again.
        #[test]
        #[cfg(not(bun_hardened_malloc))]
        fn purged_memory_can_be_reused() {
            check(buffers, |buffers| {
                purge(&buffers);
                // Their bitmaps take more than one chunk of records.
                (0..13_000).all(|_| !mi_malloc(16_000).is_null())
            });
        }

        #[test]
        fn no_record_is_put_in_an_arena() {
            check(buffers, |buffers| {
                purge(&buffers);
                let mut count = 0;
                let is_outside = (0..2000).map_while(|_| mi_heap_new()).all(|heap| {
                    count += 1;
                    !mi_is_in_heap_region(ptr::from_ref(heap).cast())
                });
                // More than one chunk of records holds, and then no more.
                is_outside && (200..2000).contains(&count)
            });
        }

        #[test]
        fn a_purge_loses_no_bitmap() {
            let prepare = || {
                let (size, mut arena) = (256 * MIB, None);
                let start = vec![0u8; size].leak().as_mut_ptr().cast();
                // SAFETY: the memory is leaked.
                unsafe {
                    mi_manage_os_memory_ex(start, size, true, false, true, -1, true, &mut arena)
                };
                let heap = mi_heap_new_in_arena(arena).unwrap();
                let allocate = move |_| mi_heap_malloc(heap, 16_000);
                (allocate, (0..12_000).map(allocate).collect::<Vec<_>>())
            };
            check(prepare, |(allocate, blocks)| {
                // Uses up the room for records.
                _ = (0..2000).all(|_| mi_heap_new().is_some());
                // Those come in batches, and an arena's are small.
                _ = (0..2000).all(|index| {
                    let start = ptr::without_provenance_mut((1 << 45) + index * MIB);
                    // SAFETY: nothing touches the slices of an arena that no heap has.
                    unsafe {
                        mi_manage_os_memory_ex(start, MIB, true, true, true, -1, true, &mut None)
                    }
                });
                purge(&blocks);
                (0..11_000).map(allocate).all(|p| !p.is_null())
            });
        }
    }

    #[cfg(target_os = "linux")]
    fn count_resident(blocks: &[*mut c_void]) -> usize {
        let is_resident = |p: &&*mut c_void| {
            let mut state = 0;
            // SAFETY: the range is one page.
            unsafe {
                let page = p.map_addr(|it| it & !(libc::sysconf(libc::_SC_PAGESIZE) as usize - 1));
                libc::mincore(page, 1, &raw mut state) == 0 && state & 1 != 0
            }
        };
        blocks.iter().filter(is_resident).count()
    }

    /// Fills slabs and frees all but one block of each.
    #[cfg(target_os = "linux")]
    fn leave_holes(heap: &'static Heap) -> Vec<*mut c_void> {
        let mut blocks: Vec<_> = (0..2000)
            .map(|_| {
                Block::mark(mi_heap_malloc(heap, 1000), 1000)
                    .0
                    .cast::<c_void>()
            })
            .collect();
        blocks.retain(|p| !p.addr().is_multiple_of(64 * KIB));
        blocks.iter().copied().for_each(free);
        assert_eq!(count_resident(&blocks), blocks.len());
        blocks
    }

    #[test]
    #[cfg(all(target_os = "linux", target_arch = "x86_64", not(bun_debug)))]
    fn an_untouched_buffer_of_16_kib_is_not_resident() {
        let (size, mut arena) = (64 * MIB, None);
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON;
        // SAFETY: the mapping is new, and is never unmapped.
        unsafe {
            let start = libc::mmap(ptr::null_mut(), size, libc::PROT_NONE, flags, -1, 0);
            libc::madvise(start, size, libc::MADV_NOHUGEPAGE);
            mi_manage_os_memory_ex(start, size, false, false, true, -1, true, &mut arena);
        }
        with_heap(Some(arena.unwrap()), |heap| {
            let blocks: Vec<_> = (0..1000).map(|_| mi_heap_malloc(heap, 16_000)).collect();
            assert_eq!(count_resident(&blocks), 0);
        });
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn an_idle_thread_gives_back_the_free_parts_of_its_pages() {
        with_heap(None, |heap| {
            let freed = leave_holes(heap);
            mi_on_thread_idle();
            assert!(count_resident(&freed) < freed.len() / 3);
        });
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn the_scavenger_does_that_for_a_parked_thread() {
        with_heap(None, |heap| {
            let freed = leave_holes(heap);
            let start = std::time::Instant::now();
            // SAFETY: nothing is allocated or freed before the end.
            assert!(unsafe { mi_on_thread_idle_start() });
            while count_resident(&freed) >= freed.len() / 3 && start.elapsed().as_secs() < 30 {
                thread::yield_now();
            }
            mi_on_thread_idle_end();
            assert!(count_resident(&freed) < freed.len() / 3);
        });
    }
}

#[test]
#[cfg(all(windows, not(miri)))]
fn the_gaps_between_large_blocks_are_decommitted_and_reused() {
    unsafe extern "system" {
        safe fn VirtualQuery(address: usize, info: &mut [u64; 6], size: usize) -> usize;
    }
    const MEM_COMMIT: u32 = 0x1000;
    const SIZE: usize = 200 * KIB;
    let is_committed = |p: &&*mut c_void| {
        let mut info = [0; 6];
        VirtualQuery(p.addr() + SIZE / 2, &mut info, 48);
        info[4] as u32 == MEM_COMMIT
    };
    let heap = mi_heap_new().unwrap();
    let filled = |_| {
        let p = mi_heap_zalloc_aligned(heap, SIZE, 16);
        // SAFETY: the block has that size.
        let bytes = unsafe { core::slice::from_raw_parts_mut(p.cast::<u8>(), SIZE) };
        assert!(bytes.iter().all(|&it| it == 0));
        bytes.fill(1);
        p
    };
    let blocks: Vec<_> = (0..256).map(filled).collect();
    let freed: Vec<_> = blocks.chunks(3).flat_map(|it| &it[1..]).copied().collect();
    freed.iter().for_each(|&p| free(p));
    let deadline = std::time::Instant::now() + core::time::Duration::from_secs(10);
    while freed.iter().filter(is_committed).count() > freed.len() / 2 {
        assert!(std::time::Instant::now() < deadline);
        mi_on_thread_idle();
        thread::yield_now();
    }
    (0..256).for_each(|it| _ = filled(it));
    // SAFETY: its blocks are not used again.
    unsafe { mi_heap_destroy(heap) };
}

#[test]
#[cfg(all(windows, not(miri)))]
fn a_zeroed_block_is_not_resident_where_an_untouched_one_was() {
    unsafe extern "system" {
        safe fn K32QueryWorkingSetEx(process: isize, page: &mut [usize; 2], size: u32) -> i32;
    }
    const SIZE: usize = 256 * MIB;
    for _ in 0..4 {
        let p = mi_zalloc(SIZE);
        let is_resident = |offset: &usize| {
            let mut page = [p.addr() + offset, 0];
            assert_ne!(K32QueryWorkingSetEx(-1, &mut page, 16), 0);
            page[1] & 1 != 0
        };
        assert!((0..SIZE).step_by(MIB).filter(is_resident).count() < 250);
        // SAFETY: the byte is in the block.
        assert_eq!(unsafe { p.cast::<u8>().add(SIZE / 3).replace(1) }, 0);
        free(p);
    }
}
