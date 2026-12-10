//! Each test has a process of its own, in which nothing has allocated before.
#![cfg(all(target_os = "linux", not(miri)))]
#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "bun_core depends on this crate"
)]

use core::ptr::with_exposed_provenance_mut as at;
use core::time::Duration;
use std::thread;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
const GIB: usize = 1024 * MIB;
const SLICE: usize = 64 * KIB;
/// Some builds put this much after a block.
const TRAILER: usize = 8;

fn in_own_process(body: impl FnOnce()) {
    const VARIABLE: &str = "BUN_MALLOC_TEST_CHILD";
    /// Not 0, which a child that finds no such test also exits with.
    const PASSED: i32 = 42;
    if std::env::var_os(VARIABLE).is_some() {
        body();
        // SAFETY: no preconditions.
        unsafe { libc::_exit(PASSED) };
    }
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", thread::current().name().unwrap(), "--nocapture"])
        .env(VARIABLE, "1")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(PASSED), "{output:?}");
}

/// `count` blocks that take `size` bytes each and are resident.
fn allocate(count: usize, size: usize) -> Vec<usize> {
    let block = |_| {
        let p = mi_malloc(size - TRAILER);
        assert!(!p.is_null());
        // SAFETY: the block has that many bytes.
        unsafe { p.write_bytes(1, size - TRAILER) };
        p.expose_provenance()
    };
    (0..count).map(block).collect()
}

fn free(blocks: &[usize]) {
    // SAFETY: the blocks are live, and only their addresses are used again.
    blocks.iter().for_each(|&it| unsafe { mi_free(at(it)) });
}

/// Takes the block at `offset` of each slab out of `blocks`.
fn one_of_each_slab(blocks: &mut Vec<usize>, offset: usize) -> Vec<usize> {
    blocks.extract_if(.., |it| *it % SLICE == offset).collect()
}

/// Returns once the allocator has seen the thread end.
fn on_another_thread<T: Send>(body: impl FnOnce() -> T + Send) -> T {
    thread::scope(|scope| scope.spawn(body).join().unwrap())
}

/// The scavenger goes through the orphans after a thread ends.
fn without_sweeps_in_the_background() {
    Opt::Scavenger.set(0);
}

fn statistic(name: &str) -> usize {
    let table = mi_stats().to_string();
    let words = table.split_ascii_whitespace().skip_while(|it| *it != name);
    words
        .skip(1)
        .map_while(|it| it.parse().ok())
        .last()
        .unwrap()
}

fn page_size() -> usize {
    // SAFETY: no preconditions.
    unsafe { libc::sysconf(libc::_SC_PAGESIZE) as usize }
}

fn count_resident(blocks: &[usize]) -> usize {
    let is_resident = |address: &&usize| {
        let (page, mut state) = (at(**address & !(page_size() - 1)), 0);
        // SAFETY: the range is one page.
        assert_eq!(unsafe { libc::mincore(page, 1, &raw mut state) }, 0);
        state & 1 != 0
    };
    blocks.iter().filter(is_resident).count()
}

fn is_given_back_soon(blocks: &[usize]) -> bool {
    (0..10_000).any(|_| {
        thread::sleep(Duration::from_millis(1));
        count_resident(blocks) == 0
    })
}

#[test]
fn a_gap_is_reused_behind_a_page_with_a_shorter_one() {
    in_own_process(|| {
        without_sweeps_in_the_background();
        // A page that is filled with blocks of 11 or 13 units has 9 or 12 left.
        for size in [44 * KIB, 52 * KIB, 176 * KIB, 208 * KIB] {
            for free_some in [free, |it: &[usize]| on_another_thread(|| free(it))] {
                let mut blocks = allocate(400, size);
                for round in 0..8 {
                    let pages = statistic("pages");
                    let mut indices = round..;
                    let is_freed = |_: &mut usize| indices.next().unwrap() % 7 == 0;
                    let freed: Vec<_> = blocks.extract_if(100.., is_freed).collect();
                    free_some(&freed);
                    blocks.extend(allocate(freed.len(), size));
                    assert!(statistic("pages") <= pages + 1, "blocks of {size} bytes");
                }
                free(&blocks);
                mi_collect(true);
            }
        }
    });
}

#[test]
fn a_slab_that_two_threads_emptied_is_reused_for_another_size() {
    in_own_process(|| {
        for other_size in [2 * KIB, 32 * KIB, MIB] {
            let mut blocks = allocate(32 * KIB, KIB);
            // Makes the slabs this thread's again.
            free(&one_of_each_slab(&mut blocks, 0));
            on_another_thread(|| free(&one_of_each_slab(&mut blocks, KIB)));
            let before = statistic("committed");
            free(&blocks);
            let others = allocate(32 * MIB / other_size, other_size);
            assert!(statistic("committed") < before + 8 * MIB, "{other_size}");
            free(&others);
            mi_collect(true);
        }
    });
}

#[test]
fn a_thread_does_not_take_the_pages_of_an_earlier_thread_with_its_record() {
    in_own_process(|| {
        without_sweeps_in_the_background();
        let mut blocks = on_another_thread(|| allocate(20 * KIB, KIB));
        for (later, &block) in one_of_each_slab(&mut blocks, 0)[..300].iter().enumerate() {
            on_another_thread(|| {
                free(&allocate(1, 16));
                let before = statistic("pages_abandoned");
                free(&[block]);
                assert_eq!(statistic("pages_abandoned"), before, "thread {later}");
            });
        }
    });
}

#[test]
fn what_is_freed_in_the_swept_pages_of_a_sleeping_thread_is_given_back() {
    in_own_process(|| {
        Opt::PurgeHolesMinInterval.set(0);
        let mut blocks = allocate(256, 16 * KIB);
        let [own, first, second] = [1, 2, 3].map(|it| one_of_each_slab(&mut blocks, it * 16 * KIB));
        free(&own);
        // SAFETY: this thread allocates and frees nothing before the end.
        assert!(unsafe { mi_on_thread_idle_start() });
        assert!(is_given_back_soon(&own));
        for blocks in [first, second] {
            on_another_thread(|| free(&blocks));
            assert!(is_given_back_soon(&blocks));
        }
        mi_on_thread_idle_end();
    });
}

#[test]
fn what_is_freed_in_a_swept_orphan_is_given_back() {
    in_own_process(|| {
        without_sweeps_in_the_background();
        let mut blocks = allocate(256, 16 * KIB);
        for offset in [16 * KIB, 32 * KIB, 48 * KIB] {
            let freed = one_of_each_slab(&mut blocks, offset);
            on_another_thread(|| free(&freed));
            assert_eq!(count_resident(&freed), 64);
            mi_on_thread_idle();
            assert_eq!(count_resident(&freed), 0);
        }
    });
}

#[test]
fn a_sweep_takes_no_time_for_orphans_that_did_not_change() {
    in_own_process(|| {
        let quickest_sweep = || {
            let sweep = |_| {
                let start = std::time::Instant::now();
                mi_on_thread_idle();
                start.elapsed()
            };
            (0..200).map(sweep).min().unwrap()
        };
        free(&allocate(1, 16));
        let without_orphans = quickest_sweep();
        let blocks: Vec<_> = (0..16_000).map(|_| mi_malloc(16_000).addr()).collect();
        free(&one_of_each_slab(&mut { blocks }, 0));
        let with_orphans = quickest_sweep();
        assert_eq!(statistic("pages_abandoned"), 4000);
        assert!(
            with_orphans < 8 * without_orphans,
            "{with_orphans:?} {without_orphans:?}"
        );
    });
}

#[test]
fn a_minimal_purge_size_does_not_keep_free_memory() {
    in_own_process(|| {
        Opt::MinimalPurgeSize.set(2048);
        // A second thread starts the scavenger.
        free(&allocate(1, 16));
        on_another_thread(|| free(&allocate(1, 16)));
        for is_forced in [true, false] {
            // These leave the end of each page untouched.
            let blocks = allocate(100, 208 * KIB);
            free(&blocks);
            mi_collect(is_forced);
            assert!(is_given_back_soon(&blocks));
        }
    });
}

#[test]
fn a_lazy_purge_does_not_make_calloc_touch_memory_that_was_never_used() {
    in_own_process(|| {
        Opt::MinimalPurgeSize.set(4096);
        Opt::PurgeDecommits.set(0);
        let used = allocate(1, MIB);
        free(&used);
        mi_collect(true);
        let zeroed = mi_zalloc(3 * MIB).expose_provenance();
        assert_eq!(zeroed / SLICE, used[0] / SLICE);
        assert_eq!(count_resident(&[zeroed + 2 * MIB]), 0);
        // SAFETY: the block is longer than that, and initialized.
        assert!(unsafe { *at::<[u8; MIB]>(zeroed) == [0; MIB] });
    });
}

#[test]
fn the_blocks_of_short_lived_heaps_are_sampled_like_any_others() {
    in_own_process(|| {
        Opt::GuardedSampleRate.set(64 * KIB as isize);
        for _ in 0..100 * KIB {
            let heap = mi_heap_new().unwrap();
            assert!(!mi_heap_malloc(heap, 64 - TRAILER).is_null());
            // SAFETY: the block is not used.
            unsafe { mi_heap_destroy(heap) };
        }
        let samples = statistic("malloc_guarded_count");
        assert!((30..300).contains(&samples), "{samples}, not about 100");
    });
}

fn page_faults() -> usize {
    // SAFETY: zeros are a valid `rusage`, and the pointer outlives the call.
    unsafe {
        let mut usage = core::mem::zeroed();
        libc::getrusage(libc::RUSAGE_THREAD, &raw mut usage);
        usage.ru_minflt as usize
    }
}

fn allocate_untouched(count: usize, size: usize) -> Vec<usize> {
    let blocks = (0..count).map(|_| mi_malloc(size - TRAILER).expose_provenance());
    blocks.inspect(|&it| assert_ne!(it, 0)).collect()
}

#[test]
fn a_purge_does_not_touch_the_records_inside_a_huge_block() {
    in_own_process(|| {
        Opt::PurgeDelay.set(1_000_000);
        free(&allocate_untouched(100, 64 * MIB));
        let before = page_faults();
        mi_collect(true);
        let faults = page_faults() - before;
        assert!(faults < 800, "{faults} for 1600 pages of records");
    });
}

#[test]
fn huge_blocks_do_not_leave_any_number_of_arenas_behind() {
    in_own_process(|| {
        for size in [64 * MIB, GIB] {
            free(&allocate_untouched(256 * GIB / size, size));
            assert!(statistic("reserved") < 100 * GIB, "blocks of {size} bytes");
        }
    });
}

#[test]
fn a_block_outside_the_arenas_is_not_copied_for_each_slice_that_it_grows() {
    in_own_process(|| {
        Opt::ArenaMaxObjectSize.set(4096);
        assert_few_moves_to_double(64 * MIB);
    });
}

#[test]
fn a_profiled_block_is_not_copied_for_each_slice_that_it_grows() {
    in_own_process(|| {
        // SAFETY: the only other thread waits for this one.
        unsafe { std::env::set_var("MIMALLOC_PROFILE", "/dev/null/unwritten") };
        assert_few_moves_to_double(4 * MIB);
    });
}

fn assert_few_moves_to_double(from: usize) {
    let (mut block, mut moves) = (mi_malloc(from), 0);
    for size in (from..2 * from).step_by(SLICE) {
        // SAFETY: the block is live and has `size` bytes, and only the new one is used.
        unsafe {
            block.cast::<u8>().add(size - 1).write(1);
            let new = mi_realloc(block, size + SLICE);
            assert!(!new.is_null() && new.cast::<u8>().add(size - 1).read() == 1);
            moves += usize::from(core::mem::replace(&mut block, new) != new);
        }
        assert!(moves < 8, "{moves} moves to {size} bytes");
    }
    assert_ne!(moves, 0);
}

#[test]
fn a_block_outside_the_arenas_does_without_room_to_grow_at_a_limit() {
    in_own_process(|| {
        Opt::ArenaMaxObjectSize.set(4096);
        free(&allocate(1, 16));
        let block = at(allocate_untouched(1, 32 * MIB)[0]);
        let sizes = std::fs::read_to_string("/proc/self/statm").unwrap();
        let pages: usize = sizes
            .split_ascii_whitespace()
            .next()
            .unwrap()
            .parse()
            .unwrap();
        let bytes = (pages * page_size() + 35 * MIB) as libc::rlim_t;
        let limit = libc::rlimit {
            rlim_cur: bytes,
            rlim_max: bytes,
        };
        // SAFETY: the pointer outlives the call.
        let result = unsafe { libc::setrlimit(libc::RLIMIT_AS, &raw const limit) };
        // SAFETY: the block is live, and not used again.
        assert!(result == 0 && !unsafe { mi_realloc(block, 33 * MIB) }.is_null());
    });
}

#[test]
fn the_records_of_destroyed_heaps_are_given_back_and_reused() {
    in_own_process(|| {
        const HEAPS: usize = 4000;
        let new = |_| {
            let heap = mi_heap_new().unwrap();
            assert!(!mi_heap_malloc(heap, 64).is_null());
            assert!(!mi_heap_malloc(heap, 20 * KIB).is_null());
            heap
        };
        let (mut records, mut kept) = (std::collections::BTreeSet::new(), Vec::new());
        for _ in 0..3 {
            let mut heaps: Vec<_> = (0..HEAPS).map(new).collect();
            kept.extend((0..HEAPS / 200).map(|it| heaps.swap_remove(it * 100)));
            let totals = || ["malloc_count", "malloc_requested"].map(statistic);
            let (totals_before, bytes) = (totals(), mi_heap_allocated_bytes(heaps[0]));
            let address = |it: &&Heap| core::ptr::from_ref(*it).expose_provenance();
            let destroyed: Vec<_> = heaps.iter().map(address).collect();
            // SAFETY: the blocks are not used.
            heaps.iter().for_each(|it| unsafe { mi_heap_destroy(it) });
            mi_collect(true);
            assert_eq!(totals(), totals_before);
            assert_eq!(statistic("heaps"), 1 + kept.len());
            assert!(kept.iter().all(|it| mi_heap_allocated_bytes(it) == bytes));
            assert!(count_resident(&destroyed) < HEAPS / 2);
            records.extend(destroyed);
        }
        assert!(records.len() < HEAPS + 200);
    });
}

#[test]
fn the_free_parts_of_an_ended_threads_pages_are_given_back() {
    in_own_process(|| {
        // A second thread starts the scavenger.
        free(&allocate(1, 16));
        for size in [16 * KIB, 128 * KIB] {
            assert!(is_given_back_soon(&on_another_thread(|| leave_gaps(size))));
        }
    });
}

#[test]
fn the_recent_buffers_of_a_thread_that_swept_itself_are_given_back() {
    in_own_process(|| {
        free(&allocate(1, 16));
        on_another_thread(|| {
            let freed = leave_gaps(128 * KIB);
            let start = std::time::Instant::now();
            mi_on_thread_idle();
            assert!(is_given_back_soon(&freed));
            // Not before `purge_holes_min_interval`.
            assert!(start.elapsed() > Duration::from_millis(90));
        });
    });
}

/// Returns the blocks that it freed.
fn leave_gaps(size: usize) -> Vec<usize> {
    let freed: Vec<_> = allocate(256, size).into_iter().step_by(2).collect();
    free(&freed);
    freed
}

#[test]
fn a_purge_takes_what_a_transparent_huge_page_made_resident() {
    in_own_process(|| {
        Opt::AllowThp.set(1);
        let block = allocate(1, MIB);
        let unused = [block[0] + MIB + 2 * SLICE];
        // SAFETY: it is in the arena, and stays zero. This stands in for a huge page where the system gives none.
        unsafe { at::<u8>(unused[0]).write_volatile(0) };
        free(&block);
        mi_collect(true);
        assert_eq!(count_resident(&unused), 0);
    });
}

#[test]
fn a_block_that_grew_is_in_the_profile() {
    in_own_process(|| {
        let name = std::env::temp_dir().join(format!("bun_malloc-{}", std::process::id()));
        // SAFETY: the only other thread waits for this one.
        unsafe { std::env::set_var("MIMALLOC_PROFILE", &name) };
        Opt::ProfileSampleRate.set(32 * MIB as isize);
        // SAFETY: the block is live, and not used again.
        assert!(!unsafe { mi_realloc(mi_malloc(600 * KIB), 900 * MIB) }.is_null());
        // This reaches `profile_alloc_interval`.
        allocate_untouched(1, GIB);
        let path = name.with_extension("0001.heap");
        let profile = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(profile.split_ascii_whitespace().nth(2), Some("2:"));
    });
}

#[test]
fn blocks_that_miss_the_fast_path_are_sampled_like_any_others() {
    in_own_process(|| {
        Opt::GuardedSampleRate.set(64 * KIB as isize);
        let heaps: Vec<_> = (0..32).map(|_| mi_heap_new().unwrap()).collect();
        let allocate_in_each = || heaps.iter().all(|it| !mi_heap_malloc(it, 56).is_null());
        assert!(allocate_in_each());
        // A thread only finds a few shards quickly in heaps where it was not the first.
        on_another_thread(|| assert!((0..3200).all(|_| allocate_in_each())));
        let samples = statistic("malloc_guarded_count");
        assert!((30..300).contains(&samples), "{samples}, not about 100");
    });
}

#[cfg(target_env = "gnu")]
mod with_system_pages_of_16_kib {
    use core::ffi::c_ulong;
    use core::sync::atomic::AtomicUsize;
    use core::sync::atomic::Ordering::Relaxed;

    use super::*;

    static PAGE_SIZE: AtomicUsize = AtomicUsize::new(0);

    #[unsafe(no_mangle)]
    extern "C" fn getauxval(kind: c_ulong) -> c_ulong {
        unsafe extern "C" {
            safe fn __getauxval(kind: c_ulong) -> c_ulong;
        }
        match (kind, PAGE_SIZE.load(Relaxed)) {
            (libc::AT_PAGESZ, size @ 1..) => size as c_ulong,
            _ => __getauxval(kind),
        }
    }

    #[test]
    fn a_free_one_that_was_only_partly_used_is_given_back() {
        in_own_process(|| {
            PAGE_SIZE.store(16 * KIB, Relaxed);
            // In a slab and in a page of runs, the second block ends in the middle of a system page.
            for size in [12 * KIB, 20 * KIB] {
                let second = allocate(2, size)[1];
                let end = [second + size - KIB];
                free(&[second]);
                assert_eq!(count_resident(&end), 1);
                mi_on_thread_idle();
                assert_eq!(count_resident(&end), 0, "blocks of {size} bytes");
            }
        });
    }
}
