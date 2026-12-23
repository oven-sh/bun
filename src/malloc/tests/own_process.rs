//! Each test has a process of its own, in which nothing has allocated before.
#![cfg(all(target_os = "linux", not(miri)))]
#![expect(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "bun_core depends on this crate"
)]

use core::ptr::with_exposed_provenance_mut as at;
use core::sync::atomic::{AtomicBool, Ordering::Relaxed};
use core::time::Duration;
use std::thread;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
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

type OnTrap = extern "C" fn(libc::c_int, *mut libc::siginfo_t, *mut libc::ucontext_t);

/// Calls `on_trap` in place of the system call, on this thread and those that it starts, unless one of `tests` jumps past
/// that. Each has a code, how many steps it skips if it holds and if it does not, and an operand.
fn trap(number: libc::c_long, tests: &[(u32, u8, u8, u32)], on_trap: OnTrap) {
    use libc::{BPF_ABS, BPF_JEQ, BPF_JMP, BPF_LD, BPF_RET};
    let is_it = [
        (BPF_LD | BPF_ABS, 0, 0, 0),
        (BPF_JMP | BPF_JEQ, 0, tests.len() as u8 + 1, number as u32),
    ];
    let results = [libc::SECCOMP_RET_TRAP, libc::SECCOMP_RET_ALLOW].map(|it| (BPF_RET, 0, 0, it));
    let step = |&(code, jt, jf, k): &(u32, u8, u8, u32)| libc::sock_filter {
        code: code as u16,
        jt,
        jf,
        k,
    };
    let mut filter: Vec<_> = (is_it.iter().chain(tests).chain(&results))
        .map(step)
        .collect();
    let program = libc::sock_fprog {
        len: filter.len() as u16,
        filter: filter.as_mut_ptr(),
    };
    // SAFETY: all zeros is a `sigaction`, the handler suits its flag, and the pointers outlive the calls.
    unsafe {
        let mut action: libc::sigaction = core::mem::zeroed();
        action.sa_sigaction = on_trap as *const () as libc::sighandler_t;
        action.sa_flags = libc::SA_SIGINFO;
        libc::sigaction(libc::SIGSYS, &raw const action, core::ptr::null_mut());
        libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1usize, 0usize, 0usize, 0usize);
        let mode = libc::SECCOMP_MODE_FILTER as usize;
        assert_eq!(
            libc::prctl(libc::PR_SET_SECCOMP, mode, &raw const program),
            0
        );
    }
}

/// With domains, memory is mapped in smaller pieces.
#[cfg(not(bun_hardened_malloc))]
mod with_a_minimal_purge_size {
    use core::sync::atomic::AtomicUsize;

    use super::*;

    const GRANULE: usize = 2 * MIB;

    /// `body` discards whole granules at most. Then it runs with no minimal size and discards less, which fails and leaves
    /// the memory resident. What it returns the first time has to be true. No thread may end, which discards its stack.
    fn discards_no_less(body: impl Fn() -> bool) {
        use libc::{BPF_ABS, BPF_JEQ, BPF_JMP, BPF_JSET, BPF_LD};
        static SMALL: AtomicUsize = AtomicUsize::new(0);
        extern "C" fn count(_: libc::c_int, _: *mut libc::siginfo_t, _: *mut libc::ucontext_t) {
            SMALL.fetch_add(1, Relaxed);
        }
        let argument = |index: u32| (BPF_LD | BPF_ABS, 0, 0, 16 + 8 * index);
        let tests = [
            argument(2),
            (BPF_JMP | BPF_JEQ, 0, 5, libc::MADV_DONTNEED as u32),
            argument(0),
            (BPF_JMP | BPF_JSET, 2, 0, GRANULE as u32 - 1),
            argument(1),
            (BPF_JMP | BPF_JSET, 0, 1, GRANULE as u32 - 1),
        ];
        in_own_process(|| {
            trap(libc::SYS_madvise, &tests, count);
            Opt::ArenaEagerCommit.set(1);
            Opt::Scavenger.set(0);
            Opt::PurgeHolesMinInterval.set(0);
            Opt::PurgeHolesLargeFloor.set(0);
            Opt::MinimalPurgeSize.set((GRANULE / KIB) as isize);
            assert!(body());
            assert_eq!(SMALL.load(Relaxed), 0);
            Opt::MinimalPurgeSize.set(0);
            body();
            assert_ne!(SMALL.load(Relaxed), 0);
        });
    }

    fn free_three_slabs_in_four() -> Vec<usize> {
        let mut blocks = allocate(2048, 16 * KIB);
        blocks.retain(|it| it / SLICE % 4 != 0);
        free(&blocks);
        blocks
    }

    fn are_resident(blocks: &[usize]) -> bool {
        count_resident(blocks) == blocks.len()
    }

    #[test]
    fn a_slab_keeps_its_free_blocks() {
        discards_no_less(|| {
            let freed = one_of_each_slab(&mut allocate(256, 16 * KIB), 0);
            free(&freed);
            mi_on_thread_idle();
            are_resident(&freed)
        });
    }

    #[test]
    fn a_page_of_runs_keeps_its_gaps() {
        discards_no_less(|| {
            [40 * KIB, 160 * KIB, 400 * KIB].into_iter().all(|size| {
                let every_other: Vec<_> = allocate(100, size).into_iter().step_by(2).collect();
                free(&every_other);
                mi_on_thread_idle();
                are_resident(&every_other)
            })
        });
    }

    #[test]
    fn a_page_of_runs_gives_back_a_free_granule() {
        discards_no_less(|| {
            // A page has eight, so each keeps one, and most have four in a row that fill a granule.
            let mut indices = 0..;
            let mut freed = allocate(200, 8 * SLICE);
            freed.retain(|_| indices.next().unwrap() % 7 != 0);
            free(&freed);
            mi_on_thread_idle();
            count_resident(&freed) < freed.len() * 3 / 4
        });
    }

    #[test]
    fn a_page_of_runs_leaves_a_granule_that_it_shares() {
        const NEIGHBOR: usize = 23 * SLICE;
        discards_no_less(|| {
            let pair = |_| (allocate(1, 50 * SLICE)[0], allocate(1, NEIGHBOR)[0]);
            let (gaps, neighbors): (Vec<_>, Vec<_>) = (0..32).map(pair).unzip();
            free(&gaps);
            // Their pages fill the gaps, which start and end inside granules.
            let mut freed = allocate(6 * gaps.len(), 8 * SLICE);
            let first_or_last = |(index, gap): (usize, &usize)| gap + index % 2 * 40 * SLICE;
            let kept: Vec<_> = gaps.iter().enumerate().map(first_or_last).collect();
            freed.retain(|it| !kept.contains(it));
            free(&freed);
            mi_on_thread_idle();
            neighbors.into_iter().all(|block| {
                // SAFETY: the block has that many bytes, which `allocate` wrote.
                let bytes = unsafe { &*at::<[u8; NEIGHBOR - TRAILER]>(block) };
                bytes.iter().all(|&it| it == 1)
            })
        });
    }

    #[test]
    fn free_slices_between_pages_stay() {
        discards_no_less(|| {
            let freed = free_three_slabs_in_four();
            mi_collect(true);
            are_resident(&freed)
        });
    }

    #[test]
    fn they_stay_without_a_purge_delay() {
        discards_no_less(|| {
            Opt::PurgeDelay.set(0);
            are_resident(&free_three_slabs_in_four())
        });
    }

    #[test]
    fn the_free_that_completes_a_granule_gives_it_back_without_a_purge_delay() {
        discards_no_less(|| {
            Opt::PurgeDelay.set(0);
            let blocks = allocate(20, 11 * SLICE);
            free(&blocks);
            count_resident(&blocks) == 0
        });
    }

    #[test]
    fn records_and_bitmaps_stay() {
        discards_no_less(|| {
            let blocks = allocate(8192, 16 * KIB);
            free(&blocks);
            mi_collect(true);
            count_resident(&blocks) == 0
        });
    }

    #[test]
    fn a_zeroed_block_is_cleared_around_the_granules_that_are_discarded() {
        const SIZE: usize = 5 * MIB + 500 * KIB;
        discards_no_less(|| {
            // After this one, the block starts and ends inside a granule.
            allocate(1, MIB);
            let old = mi_malloc(SIZE).expose_provenance();
            for offset in [SLICE / 2, SIZE / 2, SIZE - SLICE / 2] {
                // SAFETY: the block has more bytes than that.
                unsafe { at::<u8>(old + offset).write(1) };
            }
            free(&[old]);
            let new = mi_zalloc(SIZE).expose_provenance();
            assert_eq!(new / SLICE, old / SLICE);
            // SAFETY: the block has that many bytes, which are initialized.
            unsafe { &*at::<[u8; SIZE]>(new) }.iter().all(|&it| it == 0)
        });
    }
}

mod under_a_kernel_of_version {
    use core::ffi::CStr;
    use std::sync::OnceLock;

    use super::*;

    const GVISOR: &CStr = c"#1 SMP Sun Jan 10 15:06:54 PST 2016";

    fn minimal_purge_size(version: &'static CStr, variable: Option<&CStr>) -> usize {
        static VERSION: OnceLock<&CStr> = OnceLock::new();
        extern "C" fn uname(
            _: libc::c_int,
            _: *mut libc::siginfo_t,
            context: *mut libc::ucontext_t,
        ) {
            let version = VERSION.get().unwrap().to_bytes_with_nul();
            // SAFETY: the context is that of a call of `uname`, whose argument has room for the version.
            unsafe {
                let registers = &mut (*context).uc_mcontext;
                #[cfg(target_arch = "x86_64")]
                let [argument, result] =
                    [libc::REG_RDI, libc::REG_RAX].map(|it| &raw mut registers.gregs[it as usize]);
                #[cfg(target_arch = "aarch64")]
                let [argument, result] = [&raw mut registers.regs[0]; 2];
                let name = at::<libc::utsname>(*argument as usize);
                (&raw mut (*name).version)
                    .cast::<u8>()
                    .copy_from(version.as_ptr(), version.len());
                *result = 0;
            }
        }
        VERSION.set(version).unwrap();
        trap(libc::SYS_uname, &[], uname);
        if let Some(value) = variable {
            // SAFETY: no other thread reads the environment.
            unsafe { libc::setenv(c"MIMALLOC_MINIMAL_PURGE_SIZE".as_ptr(), value.as_ptr(), 1) };
        }
        mi_os_minimal_purge_size()
    }

    #[test]
    #[cfg(bun_hardened_malloc)]
    fn gvisor() {
        in_own_process(|| assert_eq!(minimal_purge_size(GVISOR, None), 256 * KIB));
    }

    #[test]
    #[cfg(not(bun_hardened_malloc))]
    fn gvisor() {
        in_own_process(|| {
            assert_eq!(minimal_purge_size(GVISOR, None), SLICE);
            let mut reached = (4 * MIB..).step_by(4 * MIB).peekable();
            for (gibibytes, kibibytes) in [
                (1, 64),
                (2, 128),
                (4, 256),
                (8, 512),
                (16, 1024),
                (33, 2048),
            ] {
                while let Some(size) = reached.next_if(|&it| it <= gibibytes * 1024 * MIB) {
                    assert!(!mi_malloc(4 * MIB - TRAILER).is_null());
                    assert_eq!(mi_os_minimal_purge_size(), kibibytes * KIB, "{size}");
                }
            }
        });
    }

    #[test]
    #[cfg(not(bun_hardened_malloc))]
    fn gvisor_after_the_heap_shrank() {
        in_own_process(|| {
            assert_eq!(minimal_purge_size(GVISOR, None), SLICE);
            free(&[(); 2].map(|()| mi_malloc(600 * MIB).expose_provenance()));
            mi_collect(true);
            assert_eq!(mi_os_minimal_purge_size(), 2 * SLICE);
        });
    }

    #[test]
    #[cfg(not(bun_hardened_malloc))]
    fn gvisor_with_an_arena_that_starts_inside_a_mapping_of_the_host() {
        in_own_process(|| {
            assert_eq!(minimal_purge_size(GVISOR, None), SLICE);
            let (size, mut arena) = (64 * MIB, None);
            // SAFETY: the mapping is new and is never unmapped.
            unsafe {
                let access = libc::PROT_READ | libc::PROT_WRITE;
                let flags = libc::MAP_PRIVATE | libc::MAP_ANON;
                let mapped = libc::mmap(at(0), size + 4 * MIB, access, flags, -1, 0);
                let start = mapped.map_addr(|it| it.next_multiple_of(2 * MIB) + SLICE);
                mi_manage_os_memory_ex(start, size, true, false, true, -1, true, &mut arena);
            }
            let first = mi_heap_malloc(mi_heap_new_in_arena(arena).unwrap(), 4 * MIB - TRAILER);
            assert_eq!((first.is_null(), first.addr() % (2 * MIB)), (false, 0));
        });
    }

    /// WebAssembly reserves that much for each memory.
    #[test]
    #[cfg(not(bun_hardened_malloc))]
    fn gvisor_with_a_block_that_is_in_no_arena() {
        in_own_process(|| {
            assert_eq!(minimal_purge_size(GVISOR, None), SLICE);
            assert!(!mi_malloc(4100 * MIB).is_null());
            assert_eq!(mi_os_minimal_purge_size(), SLICE);
        });
    }

    #[test]
    fn gvisor_with_huge_pages() {
        in_own_process(|| {
            Opt::AllowThp.set(2);
            assert_eq!(minimal_purge_size(GVISOR, None), 2 * MIB);
        });
    }

    #[test]
    fn gvisor_with_another_size_in_the_environment() {
        in_own_process(|| assert_eq!(minimal_purge_size(GVISOR, Some(c"100KiB")), 128 * KIB));
    }

    #[test]
    fn gvisor_with_no_size_in_the_environment() {
        in_own_process(|| assert_eq!(minimal_purge_size(GVISOR, Some(c"0")), page_size()));
    }

    #[test]
    fn linux_with_the_size_for_gvisor_in_the_environment() {
        let at_first = match cfg!(bun_hardened_malloc) {
            true => 256 * KIB,
            false => SLICE,
        };
        in_own_process(|| assert_eq!(minimal_purge_size(c"#1 SMP", Some(c"-1")), at_first));
    }

    #[test]
    fn linux() {
        let version = c"#1 SMP Sun Jan 10 15:06:54 PST 2026";
        in_own_process(|| assert_eq!(minimal_purge_size(version, None), page_size()));
    }
}

/// A filter that was made by tracing a program leaves out what the vDSO answers.
#[test]
fn the_clock_takes_no_system_call_where_the_c_library_takes_none() {
    in_own_process(|| {
        static WAS_CALLED: AtomicBool = AtomicBool::new(false);
        extern "C" fn on_call(_: libc::c_int, _: *mut libc::siginfo_t, _: *mut libc::ucontext_t) {
            WAS_CALLED.store(true, Relaxed);
        }
        trap(libc::SYS_clock_gettime, &[], on_call);
        let mut time = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        // SAFETY: the pointer outlives the call.
        unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &raw mut time) };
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
