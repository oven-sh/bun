//! Each test has a process of its own, in which nothing has allocated before.
#![cfg(all(target_os = "linux", not(miri)))]
#![expect(clippy::disallowed_methods, reason = "bun_core depends on this crate")]

mod process;

use core::ptr::with_exposed_provenance_mut as at;
use core::sync::atomic::{AtomicBool, Ordering::Relaxed};
use core::time::Duration;
use std::thread;

use bun_malloc::*;
use process::in_own_process;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
const SLICE: usize = 64 * KIB;
/// Some builds put this much after a block.
const TRAILER: usize = 8;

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
        if unsafe { libc::mincore(page, 1, &raw mut state) } != 0 {
            // With domains, free memory is unmapped.
            let error = std::io::Error::last_os_error().raw_os_error();
            assert_eq!(error, cfg!(bun_hardened_malloc).then_some(libc::ENOMEM));
        }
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
fn a_page_that_another_thread_empties_while_it_is_put_down_is_not_kept() {
    use core::sync::atomic::{AtomicUsize, Ordering::*};

    const BLOCKS: usize = 100_000;
    const PLACES: usize = 64;

    fn wait_until(place: &AtomicUsize, is_wanted: impl Fn(usize) -> bool) -> usize {
        let start = std::time::Instant::now();
        loop {
            for _ in 0..4096 {
                let block = place.load(Acquire);
                if is_wanted(block) {
                    return block;
                }
                core::hint::spin_loop();
            }
            assert!(start.elapsed() < Duration::from_secs(60));
            thread::yield_now();
        }
    }

    in_own_process(|| {
        let rounds = if cfg!(bun_debug) { 2 } else { 15 };
        for size in [5 * KIB, 8 * KIB, 12 * KIB, 16 * KIB, 20 * KIB].repeat(rounds) {
            let places = [const { AtomicUsize::new(0) }; PLACES];
            let freed = AtomicUsize::new(0);
            thread::scope(|scope| {
                scope.spawn(|| {
                    for place in places.iter().cycle().take(BLOCKS) {
                        let block = wait_until(place, |it| it != 0);
                        place.store(0, Release);
                        free(&[block]);
                    }
                    freed.store(BLOCKS, Release);
                });
                for place in places.iter().cycle().take(BLOCKS) {
                    let block = mi_malloc(size - TRAILER).expose_provenance();
                    assert!(block != 0);
                    wait_until(place, |it| it == 0);
                    place.store(block, Release);
                }
                wait_until(&freed, |it| it == BLOCKS);
            });
            mi_collect(false);
            let pages = statistic("pages");
            assert!(
                pages <= 4,
                "{pages} pages are left of blocks of {size} bytes"
            );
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
fn a_sleeping_thread_can_be_made_to_give_back_the_buffers_that_it_keeps() {
    in_own_process(|| {
        Opt::PurgeHolesMinInterval.set(0);
        // Or their page would be empty.
        allocate(1, 128 * KIB);
        let mut buffers = Vec::new();
        for _ in 0..4 {
            buffers = allocate(2, 128 * KIB);
            free(&buffers);
            mi_on_thread_idle();
        }
        // SAFETY: this thread allocates and frees nothing before the end.
        assert!(unsafe { mi_on_thread_idle_start() });
        thread::sleep(Duration::from_millis(200));
        assert_eq!(count_resident(&buffers), 2);
        on_another_thread(|| mi_stop_keeping_buffers());
        assert!(is_given_back_soon(&buffers));
        mi_on_thread_idle_end();
    });
}

#[test]
fn what_is_freed_in_a_swept_orphan_is_given_back() {
    in_own_process(|| {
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
        if cfg!(bun_hardened_malloc) {
            return assert_eq!(samples, 0, "a guarded block is in no domain");
        }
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
    static WAS_READ: AtomicBool = AtomicBool::new(false);

    #[unsafe(no_mangle)]
    extern "C" fn __getauxval(kind: c_ulong) -> c_ulong {
        unsafe extern "C" {
            safe fn getauxval(kind: c_ulong) -> c_ulong;
        }
        match (kind, PAGE_SIZE.load(Relaxed)) {
            (libc::AT_PAGESZ, size @ 1..) => {
                WAS_READ.store(true, Relaxed);
                size as c_ulong
            }
            _ => getauxval(kind),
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
            assert!(WAS_READ.load(Relaxed));
        });
    }
}

/// A filter that was made by tracing a program leaves out what the vDSO answers.
#[test]
fn the_clock_takes_no_system_call_where_the_c_library_takes_none() {
    use libc::{BPF_ABS, BPF_JEQ, BPF_JMP, BPF_LD, BPF_RET};
    in_own_process(|| {
        let step = |code: u32, jf, k| libc::sock_filter {
            code: code as u16,
            jt: 0,
            jf,
            k,
        };
        let mut filter = [
            step(BPF_LD | BPF_ABS, 0, 0),
            step(BPF_JMP | BPF_JEQ, 1, libc::SYS_clock_gettime as u32),
            step(BPF_RET, 0, libc::SECCOMP_RET_TRAP),
            step(BPF_RET, 0, libc::SECCOMP_RET_ALLOW),
        ];
        let program = libc::sock_fprog {
            len: filter.len() as u16,
            filter: filter.as_mut_ptr(),
        };
        static WAS_CALLED: AtomicBool = AtomicBool::new(false);
        extern "C" fn on_call(_: libc::c_int) {
            WAS_CALLED.store(true, Relaxed);
        }
        let mut time = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        // SAFETY: the pointers outlive the calls, and the handler only stores to an atomic.
        unsafe {
            libc::signal(libc::SIGSYS, on_call as *const () as libc::sighandler_t);
            libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1usize, 0usize, 0usize, 0usize);
            let mode = libc::SECCOMP_MODE_FILTER as usize;
            assert_eq!(
                libc::prctl(libc::PR_SET_SECCOMP, mode, &raw const program),
                0
            );
            libc::clock_gettime(libc::CLOCK_MONOTONIC, &raw mut time);
        }
        let by_c_library = WAS_CALLED.load(Relaxed);
        free(&allocate(4, MIB));
        mi_on_thread_idle();
        assert_eq!(WAS_CALLED.load(Relaxed), by_c_library);
    });
}

#[test]
fn a_thread_can_start_after_buffers_ran_out_of_address_space() {
    in_own_process(|| {
        let statm = std::fs::read_to_string("/proc/self/statm").unwrap();
        let pages: u64 = statm.split(' ').next().unwrap().parse().unwrap();
        // SAFETY: the pointer outlives the call.
        unsafe {
            let bytes = pages * libc::sysconf(libc::_SC_PAGESIZE) as u64 + (350 << 20);
            let limit = libc::rlimit {
                rlim_cur: bytes,
                rlim_max: bytes,
            };
            assert_eq!(libc::setrlimit(libc::RLIMIT_AS, &raw const limit), 0);
        }
        while !mi_malloc(200_000).is_null() {}
        let other = thread::Builder::new().stack_size(8 * MIB).spawn(|| ());
        other.unwrap().join().unwrap();
        // What was left is for any request from then on. Domains keep it for small blocks.
        let size = if cfg!(bun_hardened_malloc) {
            2_000
        } else {
            200_000
        };
        assert!(!mi_malloc(size).is_null());
    });
}

#[test]
fn a_zeroed_block_faults_once_for_each_page_where_an_untouched_one_was() {
    fn faults() -> usize {
        let mut usage = core::mem::MaybeUninit::<libc::rusage>::zeroed();
        // SAFETY: `usage` is writable, and all zeros is an `rusage`.
        unsafe {
            assert_eq!(libc::getrusage(libc::RUSAGE_THREAD, usage.as_mut_ptr()), 0);
            usage.assume_init().ru_minflt as usize
        }
    }
    in_own_process(|| {
        let size = 16 * MIB;
        free(&[mi_malloc(size).expose_provenance()]);
        let before = faults();
        let p = mi_zalloc(size);
        assert!(!p.is_null());
        // SAFETY: the block has that many bytes.
        unsafe { core::hint::black_box(p).write_bytes(1, size) };
        let (faults, pages) = (faults() - before, size / page_size());
        assert!(
            faults < pages * 3 / 2 + size / (64 * KIB),
            "{faults} for {pages} pages"
        );
    });
}

unsafe extern "C" {
    safe fn mi_let_exclusive_arenas_fail(on_low_memory: &'static extern "C" fn() -> bool);
}

fn set_data_limit(rlim_cur: libc::rlim_t) {
    let limit = libc::rlimit {
        rlim_cur,
        rlim_max: 8 << 30,
    };
    // SAFETY: the pointer outlives the call.
    let result = unsafe { libc::setrlimit(libc::RLIMIT_DATA, &raw const limit) };
    assert_eq!(result, 0);
}

/// Before the first allocation.
fn heap_in_uncommitted_arena() -> &'static Heap {
    let (size, mut arena) = (1024 * MIB, None);
    // SAFETY: no other thread reads the environment, and the mapping is new and is never unmapped.
    unsafe {
        libc::setenv(c"MIMALLOC_ARENA_EAGER_COMMIT".as_ptr(), c"0".as_ptr(), 1);
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON;
        let start = libc::mmap(at(0), size, libc::PROT_NONE, flags, -1, 0);
        mi_manage_os_memory_ex(start, size, false, false, true, -1, true, &mut arena);
    }
    mi_heap_new_in_arena(arena).unwrap()
}

#[test]
fn a_block_that_moves_leaves_the_pages_of_a_pinned_arena() {
    in_own_process(|| {
        let (size, mut arena) = (1024 * MIB, None);
        // SAFETY: no other thread reads the environment, the mapping is new and is never unmapped, and the block is live.
        let (old, new) = unsafe {
            libc::setenv(c"MIMALLOC_PURGE_MOVED_MIN_SIZE".as_ptr(), c"8M".as_ptr(), 1);
            let access = libc::PROT_READ | libc::PROT_WRITE;
            let flags = libc::MAP_PRIVATE | libc::MAP_ANON;
            let start = libc::mmap(at(0), size, access, flags, -1, 0);
            mi_manage_os_memory_ex(start, size, true, true, true, -1, true, &mut arena);
            let heap = mi_heap_new_in_arena(arena).unwrap();
            let old = mi_heap_malloc(heap, 12 * MIB);
            old.write_bytes(1, 12 * MIB);
            assert!(!mi_heap_malloc(heap, 12 * MIB).is_null());
            (old.addr(), mi_heap_realloc(heap, old, 100 * MIB).addr())
        };
        assert!(new != old && new != 0);
        assert_eq!(count_resident(&[old + 6 * MIB, new + 6 * MIB]), 2);
    });
}

#[test]
#[cfg(not(any(bun_debug, bun_hardened, bun_hardened_malloc)))]
fn calloc_can_skip_blank_pages() {
    let resident_pages = || -> usize {
        let counts = std::fs::read_to_string("/proc/self/statm").unwrap();
        let mut counts = counts.split_ascii_whitespace();
        counts.nth(1).unwrap().parse().unwrap()
    };
    // SAFETY: no other thread reads the environment, and the blocks are live and have that many bytes.
    in_own_process(|| unsafe {
        libc::setenv(c"MIMALLOC_SKIP_BLANK_PAGES".as_ptr(), c"1".as_ptr(), 1);
        libc::setenv(c"MIMALLOC_PURGE_DELAY".as_ptr(), c"-1".as_ptr(), 1);
        for size in [4097, 10_001, 16 * KIB, 100_003, 500 * KIB] {
            let used = |n: usize| {
                let block = mi_malloc(size).cast::<u8>();
                block.add([0, size - 1, n * 997 % size][n % 3]).write(1);
                block.expose_provenance()
            };
            free(&(0..2000).map(used).collect::<Vec<_>>());
            let (zeros, before) = (vec![0u8; size], resident_pages());
            for _ in 0..2000 {
                assert!(
                    core::slice::from_raw_parts(mi_calloc(1, size).cast::<u8>(), size) == zeros
                );
            }
            assert!(resident_pages() < before + 1000, "{size}");
        }
    });
}

#[test]
fn buffers_do_not_add_to_the_room_for_the_collector() {
    extern "C" fn refuse() -> bool {
        false
    }
    static REFUSE: extern "C" fn() -> bool = refuse;
    in_own_process(|| {
        let heap = heap_in_uncommitted_arena();
        set_data_limit(4096 << 20);
        mi_let_exclusive_arenas_fail(&REFUSE);
        // A domain leaves 256 MiB of this limit to the others and to stacks.
        let count = if cfg!(bun_hardened_malloc) { 38 } else { 40 };
        let has_buffers = (0..count).all(|_| !mi_malloc(100 * MIB).is_null());
        let has_objects = (0..1000).all(|_| !mi_heap_malloc(heap, 16_000).is_null());
        set_data_limit(8 << 30);
        assert!(has_buffers && has_objects, "{has_buffers} {has_objects}");
    });
}

#[test]
#[cfg(target_env = "gnu")]
fn an_earlier_fork_handler_can_wait_for_a_thread_that_opens_a_stream() {
    static STEP: std::sync::Barrier = std::sync::Barrier::new(2);
    extern "C" fn prepare() {
        STEP.wait();
        STEP.wait();
    }
    // SAFETY: the strings are C strings, the stream is open, and the child exits at once.
    in_own_process(|| unsafe {
        libc::alarm(20);
        libc::pthread_atfork(Some(prepare), None, None);
        free(&allocate(1, KIB));
        let other = thread::spawn(|| {
            STEP.wait();
            libc::fclose(libc::fopen(c"/dev/null".as_ptr(), c"r".as_ptr()));
            STEP.wait();
        });
        match libc::fork() {
            0 => libc::_exit(0),
            child => assert_eq!(libc::waitpid(child, at(0), 0), child),
        }
        other.join().unwrap();
    });
}

#[test]
fn objects_are_not_refused_early_while_buffers_grow() {
    extern "C" fn grant() -> bool {
        true
    }
    static GRANT: extern "C" fn() -> bool = grant;
    in_own_process(|| {
        let heap = heap_in_uncommitted_arena();
        set_data_limit(512 << 20);
        mi_let_exclusive_arenas_fail(&GRANT);
        while !mi_malloc(100_000).is_null() && !mi_heap_malloc(heap, 100_000).is_null() {}
        let left = (0..1000).take_while(|_| !mi_malloc(100_000).is_null());
        let left = left.count();
        set_data_limit(8 << 30);
        assert!(left < 50, "{left}");
    });
}

#[test]
fn what_an_ended_thread_last_freed_in_a_shared_heap_is_reused() {
    in_own_process(|| {
        let heap = mi_heap_new().unwrap();
        let block = |_| mi_heap_malloc(heap, 16 * KIB - TRAILER).expose_provenance();
        let blocks: Vec<_> = (0..64).map(block).collect();
        on_another_thread(|| {
            assert!(!mi_heap_malloc(heap, 8).is_null());
            free(&blocks[..1]);
        });
        assert!((0..64).map(block).any(|it| it == blocks[0]));
    });
}

#[test]
fn the_keeper_of_the_gate_is_called_before_the_credit_is_exceeded() {
    use core::sync::atomic::AtomicUsize;

    unsafe extern "C" {
        safe fn mi_grant_credit(bytes: usize);
        safe fn mi_set_gate(keeper: &'static extern "C" fn(usize));
    }
    static CALLS: AtomicUsize = AtomicUsize::new(0);
    static LARGEST: AtomicUsize = AtomicUsize::new(0);
    extern "C" fn keep(size: usize) {
        CALLS.fetch_add(1, Relaxed);
        LARGEST.fetch_max(size, Relaxed);
        mi_grant_credit(8 * MIB);
        free(&allocate(4, 16 * KIB));
    }
    static KEEP: extern "C" fn(usize) = keep;
    in_own_process(|| {
        mi_grant_credit(8 * MIB);
        mi_set_gate(&KEEP);
        allocate(64, 16 * KIB);
        assert_eq!(CALLS.load(Relaxed), 0);
        allocate(1, 64 * MIB);
        assert!(LARGEST.load(Relaxed) >= 64 * MIB - TRAILER);
        for size in [KIB, 16 * KIB, MIB] {
            CALLS.store(0, Relaxed);
            allocate(64 * MIB / size, size);
            let calls = CALLS.load(Relaxed);
            assert!((4..=16).contains(&calls), "{calls} for {size} bytes");
        }
    });
}

#[cfg(not(bun_hardened_malloc))]
mod unmapping {
    use core::sync::atomic::AtomicUsize;

    use super::*;

    const GROUP: usize = 4 * MIB;

    unsafe extern "C" {
        safe fn mi_set_on_failure(helper: &'static extern "C" fn(usize, u32) -> bool);
        safe fn mi_unmap_free_groups(only_counts: bool) -> usize;
    }

    /// Returns whether the page was free.
    fn map_page_at(address: usize) -> bool {
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED_NOREPLACE;
        // SAFETY: it replaces nothing.
        unsafe { libc::mmap(at(address), 1, libc::PROT_NONE, flags, -1, 0).addr() == address }
    }

    #[test]
    fn free_groups_are_unmapped_and_mapped_again() {
        in_own_process(|| {
            let blocks = allocate(200, MIB);
            let address = blocks[100].next_multiple_of(GROUP);
            free(&blocks[1..]);
            let bytes = mi_unmap_free_groups(true);
            assert!(bytes > 100 * MIB && !map_page_at(address));
            assert!(mi_unmap_free_groups(false) > 100 * MIB);
            assert_eq!(mi_unmap_free_groups(true), 0);
            assert!(map_page_at(address));
            assert!(mi_is_in_heap_region(at(blocks[0])) && !mi_is_in_heap_region(at(address)));

            let again = allocate(200, MIB);
            assert!(again.iter().any(|it| it / GROUP == blocks[50] / GROUP));
            assert!(again.iter().all(|it| it / GROUP != address / GROUP));
            assert!(!mi_is_in_heap_region(at(address)));
            free(&again);
        });
    }

    #[test]
    fn blocks_of_other_threads_are_left_alone() {
        in_own_process(|| {
            let work = |seed: usize| {
                for round in 0..500 {
                    let size = (seed + round * 7919) % 400 * 50_000 + 64;
                    let p = mi_zalloc(size).cast::<u8>();
                    let bytes = || (0..size).step_by(64 * KIB).map(|it| p.wrapping_add(it));
                    // SAFETY: these bytes are in the block.
                    assert!(bytes().all(|it| unsafe { it.replace(seed as u8) } == 0));
                    mi_unmap_free_groups(false);
                    assert!(mi_is_in_heap_region(p.cast()));
                    // SAFETY: as above.
                    assert!(bytes().all(|it| unsafe { it.read() } == seed as u8));
                    free(&[p.expose_provenance()]);
                }
            };
            thread::scope(|scope| (1..=8).for_each(|seed| _ = scope.spawn(move || work(seed))));
        });
    }

    #[test]
    fn a_failed_allocation_is_tried_for_as_long_as_the_helper_wants() {
        static CALLS: AtomicUsize = AtomicUsize::new(0);
        extern "C" fn helper(size: usize, earlier: u32) -> bool {
            CALLS.fetch_add(1, Relaxed);
            if earlier == 1 && size == 4096 * MIB {
                set_data_limit(8 << 30);
            }
            earlier < 4
        }
        in_own_process(|| {
            mi_set_on_failure(&(helper as extern "C" fn(usize, u32) -> bool));
            set_data_limit(3 << 30);
            assert!(!mi_malloc(MIB).is_null() && mi_malloc(5000 * MIB).is_null());
            assert_eq!(CALLS.swap(0, Relaxed), 5);
            assert!(!mi_malloc(4096 * MIB).is_null());
            assert_eq!(CALLS.load(Relaxed), 2);
        });
    }
}
