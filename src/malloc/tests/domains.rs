//! An address never changes its domain or, in a typed heap, its heap and size class. Also run with `--cfg=bun_hardened`.
#![cfg(all(bun_hardened_malloc, not(bun_asan)))]

use core::ffi::c_void;
use core::ptr;
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::thread;

use bun_malloc::*;

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;
const GIB: usize = 1024 * MIB;
const SIZES: [usize; 13] = [
    1,
    8,
    200,
    9 * KIB,
    16 * KIB,
    20 * KIB,
    33 * KIB,
    64 * KIB,
    100 * KIB,
    300 * KIB,
    512 * KIB,
    600 * KIB,
    5 * MIB,
];

/// All heaps of a domain are of one kind, so each test that needs one of its own has a domain of its own.
const ORDINARY: [usize; 2] = [1, 2];
const TYPED: [usize; 2] = [5, 6];
const OF_LIMITS: usize = 7;
const OF_HOLES: usize = 8;
const OF_STRANGERS: usize = 9;
const OF_KINDS: usize = 10;
const OF_CYCLES: usize = 11;

struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 = (self.0.wrapping_mul(6364136223846793005)).wrapping_add(1442695040888963407);
        (self.0 >> 33) as usize % limit
    }

    fn size(&mut self) -> usize {
        let largest_shift = [8, 10, 14, 15, 17, 19, 20, 22][self.below(8)];
        let shift = 1 + self.below(largest_shift);
        1 + self.below(1 << shift)
    }
}

fn free(p: *mut c_void) {
    // SAFETY: each test frees a block once.
    unsafe { mi_free(p) }
}

fn usable(p: *mut c_void) -> usize {
    // SAFETY: the block is live.
    unsafe { mi_usable_size(p) }
}

fn domain_of(p: *mut c_void) -> Option<usize> {
    usize::try_from(mi_domain_of(p)).ok()
}

fn in_child(body: impl FnOnce() -> bool) -> i32 {
    free(mi_malloc(8));
    let mut status = -1;
    // SAFETY: the child exits without unwinding.
    unsafe {
        let child = libc::fork();
        if child == 0 {
            libc::alarm(120);
            let body = std::panic::AssertUnwindSafe(body);
            let result = std::panic::catch_unwind(body);
            libc::_exit(match result {
                Ok(true) => 0,
                Ok(false) => 1,
                Err(_) => 2,
            });
        }
        libc::waitpid(child, &raw mut status, 0);
    }
    status
}

/// Runs the test in a process of its own, where no other test uses memory.
fn alone(name: &str, body: impl FnOnce()) {
    if std::env::var_os("ALONE").is_some() {
        return body();
    }
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    let status = command
        .args([name, "--exact", "--nocapture"])
        .env("ALONE", "1")
        .status();
    assert!(status.unwrap().success());
}

fn limit_address_space(bytes: usize) {
    let limit = libc::rlimit {
        rlim_cur: bytes as u64,
        rlim_max: bytes as u64,
    };
    // SAFETY: the pointer outlives the call.
    unsafe { libc::setrlimit(libc::RLIMIT_AS, &raw const limit) };
}

/// Returns the limit that there was.
fn limit_open_files(count: libc::rlim_t) -> libc::rlim_t {
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: the pointer outlives the call.
    unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &raw mut limit) };
    let before = core::mem::replace(&mut limit.rlim_cur, count);
    // SAFETY: the pointer outlives the call.
    unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &raw const limit) };
    before
}

fn mapped_bytes() -> usize {
    let text = std::fs::read_to_string("/proc/self/statm").unwrap();
    let pages: usize = text.split(' ').next().unwrap().parse().unwrap();
    // SAFETY: no preconditions.
    pages * unsafe { libc::sysconf(libc::_SC_PAGESIZE) } as usize
}

/// The mappings in the window of a domain, as ranges.
fn mappings_in(domain: usize) -> Vec<core::ops::Range<usize>> {
    let (mut start, mut end) = (ptr::null_mut(), ptr::null_mut());
    mi_domain_windows(&mut start, &mut end);
    let window = (end.addr() - start.addr()) / 13;
    let window = start.addr() + domain * window..start.addr() + (domain + 1) * window;
    let maps = std::fs::read_to_string("/proc/self/maps").unwrap();
    let ranges = maps.lines().map(|line| {
        let (start, rest) = line.split_once('-').unwrap();
        let end = rest.split_once(' ').unwrap().0;
        let parse = |it| usize::from_str_radix(it, 16).unwrap();
        parse(start)..parse(end)
    });
    ranges.filter(|it| window.contains(&it.start)).collect()
}

fn bytes_in(domain: usize) -> usize {
    mappings_in(domain).iter().map(|it| it.len()).sum()
}

#[test]
fn every_block_is_in_the_window_of_its_domain() {
    let ordinary = ORDINARY.map(|it| (it, mi_heap_new_in_domain(it).unwrap()));
    let typed = TYPED.map(|it| (it, mi_heap_new_typed(it).unwrap()));
    let main = [(0, mi_heap_main()), (0, mi_heap_new().unwrap())];
    for (domain, heap) in ordinary.into_iter().chain(typed).chain(main) {
        for size in SIZES {
            for align in [1, 16, 64, 4 * KIB, 64 * KIB] {
                let p = mi_heap_malloc_aligned(heap, size, align);
                let z = mi_heap_zalloc_aligned(heap, size, align);
                for p in [p, z] {
                    assert!(p.addr().is_multiple_of(align), "{domain} {size} {align}");
                    assert_eq!(domain_of(p), Some(domain), "{size} {align}");
                    // The end too.
                    assert_eq!(domain_of(p.wrapping_byte_add(usable(p) - 1)), Some(domain));
                    free(p);
                }
            }
        }
    }
    for (domain, heap) in ordinary.into_iter().chain(main) {
        for align in [128 * KIB, 4 * MIB, 64 * MIB, GIB] {
            let p = mi_heap_malloc_aligned(heap, 100, align);
            assert!(!p.is_null() && p.addr().is_multiple_of(align));
            assert_eq!(domain_of(p), Some(domain));
            free(p);
        }
    }
    for (_, heap) in typed {
        assert!(mi_heap_malloc_aligned(heap, 100, 128 * KIB).is_null());
    }
}

#[test]
fn what_is_too_large_for_mimallocs_arenas_is_in_the_window_too() {
    for (domain, heap) in [
        (0, mi_heap_main()),
        (ORDINARY[0], mi_heap_new_in_domain(ORDINARY[0]).unwrap()),
        (TYPED[0], mi_heap_new_typed(TYPED[0]).unwrap()),
    ] {
        for size in [3 * GIB, 9 * GIB] {
            let p = mi_heap_malloc(heap, size);
            assert_eq!(domain_of(p), Some(domain), "{size}");
            assert_eq!(domain_of(p.wrapping_byte_add(size - 1)), Some(domain));
            free(p);
        }
    }
    // 300 GiB fits a window, but no class of typed heaps. 2 TiB fits no window.
    let typed = mi_heap_new_typed(TYPED[0]).unwrap();
    assert!(mi_heap_malloc(typed, 300 * GIB).is_null());
    assert!(mi_heap_malloc(mi_heap_main(), 2048 * GIB).is_null());
    let heap = mi_heap_new_in_domain(ORDINARY[0]).unwrap();
    assert!(mi_heap_malloc(heap, 2048 * GIB).is_null());
}

#[test]
fn a_block_stays_in_its_domain_when_it_is_reallocated() {
    for (domain, heap) in [
        (ORDINARY[0], mi_heap_new_in_domain(ORDINARY[0]).unwrap()),
        (TYPED[0], mi_heap_new_typed(TYPED[0]).unwrap()),
    ] {
        for old in SIZES {
            for new in SIZES {
                // SAFETY: the block is live.
                unsafe {
                    let p = mi_realloc(mi_heap_malloc(heap, old), new);
                    assert_eq!(domain_of(p), Some(domain), "{old} {new}");
                    free(p);
                    let p = mi_realloc_aligned(mi_heap_malloc(heap, old), new, 64);
                    assert_eq!(domain_of(p), Some(domain), "{old} {new}");
                    free(p);
                }
            }
        }
    }
    // SAFETY: the block is live.
    let p = unsafe { mi_realloc(mi_malloc(8), 100 * KIB) };
    assert_eq!(domain_of(p), Some(0));
    free(p);
}

/// Every block that typed heaps ever returned: where it ends, and of which heap it is.
static HISTORY: Mutex<BTreeMap<usize, (usize, usize)>> = Mutex::new(BTreeMap::new());

fn check_history(p: *mut c_void, heap: &'static Heap) {
    let (start, end) = (p.addr(), p.addr() + usable(p));
    let heap = ptr::from_ref(heap).addr();
    let mut history = HISTORY.lock().unwrap();
    if let Some(&(old_end, old_heap)) = history.get(&start) {
        assert_eq!(heap, old_heap, "the address was another heap's");
        // A huge block can shrink where it is.
        if end - start <= 512 * KIB || old_end - start <= 512 * KIB {
            assert_eq!(end, old_end, "the address had another size");
        }
    }
    let before = history.range(..start).next_back();
    assert!(
        before.is_none_or(|(_, &(end, _))| end <= start),
        "inside of an old block"
    );
    let after = history.range(start + 1..).next();
    assert!(
        after.is_none_or(|(&start, _)| end <= start),
        "across an old block"
    );
    let old_end = history.get(&start).map_or(0, |it| it.0);
    history.insert(start, (end.max(old_end), heap));
}

/// Threads allocate in, reallocate in and free from several heaps of several domains.
fn churn(heaps: &'static [(usize, &'static Heap, bool)], threads: u64, steps: usize) {
    type Slot = Mutex<Option<(usize, usize)>>;
    let slots: Vec<Slot> = (0..600).map(|_| Slot::default()).collect();
    thread::scope(|scope| {
        for seed in 0..threads {
            let slots = &slots;
            scope.spawn(move || {
                let mut random = Random(seed * 77 + 1);
                for _ in 0..steps {
                    let mut slot = slots[random.below(slots.len())].lock().unwrap();
                    let (domain, heap, is_typed) = heaps[random.below(heaps.len())];
                    if let Some((address, size)) = slot.take() {
                        let p: *mut u8 = ptr::with_exposed_provenance_mut(address);
                        // SAFETY: the slot had the only pointer to a live block of that size.
                        unsafe {
                            assert_eq!((*p, *p.add(size - 1)), (size as u8 | 1, size as u8 | 1));
                        }
                        free(p.cast());
                        continue;
                    }
                    let size = random.size();
                    let mut p = match random.below(4) {
                        0 => mi_heap_zalloc_aligned(heap, size, 1 << random.below(17)),
                        _ => mi_heap_malloc(heap, size),
                    };
                    assert!(!p.is_null());
                    assert_eq!(domain_of(p), Some(domain));
                    if is_typed {
                        check_history(p, heap);
                    }
                    let mut size = size;
                    if random.below(8) == 0 {
                        size = random.size();
                        // SAFETY: the block is live.
                        p = unsafe { mi_realloc(p, size) };
                        assert_eq!(domain_of(p), Some(domain));
                        if is_typed {
                            check_history(p, heap);
                        }
                    }
                    // SAFETY: the block has `size` bytes.
                    unsafe {
                        p.cast::<u8>().write(size as u8 | 1);
                        p.cast::<u8>().add(size - 1).write(size as u8 | 1);
                    }
                    *slot = Some((p.expose_provenance(), size));
                    match random.below(3000) {
                        0 => mi_collect(true),
                        1 => mi_on_thread_idle(),
                        2 => mi_heap_collect(heap, false),
                        // SAFETY: nothing is allocated or freed before the end.
                        3..6 if unsafe { mi_on_thread_idle_start() } => {
                            thread::yield_now();
                            mi_on_thread_idle_end();
                        }
                        _ => {}
                    }
                }
            });
        }
    });
    for slot in slots {
        if let Some((address, _)) = slot.into_inner().unwrap() {
            free(ptr::with_exposed_provenance_mut(address));
        }
    }
}

// In a debug build the usable size is the one that was asked for.
#[cfg(not(bun_debug))]
#[test]
fn an_address_changes_neither_its_domain_nor_its_heap_nor_its_size() {
    let factor = option_env!("STRESS").map_or(1, |it| it.parse().unwrap());
    let ordinary = ORDINARY.map(|it| (it, mi_heap_new_in_domain(it).unwrap(), false));
    let typed = [TYPED[0], TYPED[0], TYPED[0], TYPED[1], TYPED[1]];
    let typed = typed.map(|it| (it, mi_heap_new_typed(it).unwrap(), true));
    let main = [(0, mi_heap_main(), false)];
    let heaps: Vec<_> = (ordinary.into_iter().chain(typed).chain(main)).collect();
    heaps[..4]
        .iter()
        .for_each(|it| _ = mi_heap_make_permanent(it.1));
    churn(heaps.leak(), 8, 20_000 * factor);
}

#[test]
fn the_kind_of_a_domain_does_not_change() {
    assert!(mi_heap_new_in_domain(12).is_none() && mi_heap_new_in_domain(usize::MAX).is_none());
    assert!(mi_heap_new_typed(12).is_none() && mi_heap_new_typed(0).is_none());
    assert!(mi_heap_new_typed(OF_KINDS).is_some());
    assert!(mi_heap_new_in_domain(OF_KINDS).is_none());
    assert!(mi_heap_new_in_domain(ORDINARY[0]).is_some());
    assert!(mi_heap_new_typed(ORDINARY[0]).is_none());
    // A heap that is destroyed leaves no domain behind.
    let heap = mi_heap_new_in_domain(ORDINARY[1]).unwrap();
    // SAFETY: it is not used again.
    unsafe { mi_heap_destroy(heap) };
    let heap = mi_heap_new().unwrap();
    assert_eq!(domain_of(mi_heap_malloc(heap, 100)), Some(0));
}

#[test]
fn a_typed_heap_survives_an_attempt_to_destroy_it() {
    let heap = mi_heap_new_typed(TYPED[0]).unwrap();
    let p = mi_heap_malloc(heap, 100);
    // SAFETY: this does nothing.
    unsafe { mi_heap_destroy(heap) };
    free(p);
    assert!(!mi_heap_malloc(heap, 100).is_null());
}

#[test]
fn free_memory_is_unmapped() {
    for is_typed in [false, true] {
        let domain = if is_typed { 3 } else { 4 };
        let heap = match is_typed {
            true => mi_heap_new_typed(domain),
            false => mi_heap_new_in_domain(domain),
        };
        let heap = heap.unwrap();
        for size in SIZES {
            let blocks: Vec<_> = (0..(64 * MIB).div_ceil(size.max(256)))
                .map(|_| mi_heap_malloc(heap, size))
                .collect();
            assert!(blocks.iter().all(|it| !it.is_null()));
            let (first, most) = (blocks[0], bytes_in(domain));
            blocks.into_iter().for_each(free);
            mi_heap_collect(heap, true);
            let left = bytes_in(domain);
            assert!(left <= most / 8 + 2 * MIB, "{size}: {left} of {most}");
            _ = first;
        }
    }
}

/// The case that filled 32 GiB of address space while less than 1 GiB was in use.
#[test]
fn many_sizes_in_turn_need_no_more_than_one() {
    alone("many_sizes_in_turn_need_no_more_than_one", || {
        let heap = mi_heap_new_typed(TYPED[1]).unwrap();
        limit_address_space(mapped_bytes() + GIB);
        let mut random = Random(1);
        let all_fit = (0..120).all(|_| {
            let size = 40 + random.size();
            let blocks: Vec<_> = (0..(200 * MIB / size).min(200_000))
                .map(|_| mi_heap_malloc(heap, size))
                .collect();
            let is_done = blocks.iter().all(|it| !it.is_null());
            blocks.into_iter().for_each(free);
            mi_collect(true);
            is_done
        });
        assert!(all_fit);
    });
}

#[test]
fn at_the_limit_nothing_crosses_and_afterwards_all_can_go_on() {
    alone(
        "at_the_limit_nothing_crosses_and_afterwards_all_can_go_on",
        || {
            let heaps = [
                (OF_LIMITS, mi_heap_new_typed(OF_LIMITS).unwrap()),
                (ORDINARY[0], mi_heap_new_in_domain(ORDINARY[0]).unwrap()),
                (0, mi_heap_main()),
            ];
            limit_address_space(mapped_bytes() + GIB);
            for (domain, heap) in heaps {
                for size in [100, 16 * KIB, 100 * KIB, 8 * MIB] {
                    let mut blocks = Vec::new();
                    loop {
                        let p = mi_heap_malloc(heap, size);
                        if p.is_null() {
                            break;
                        }
                        assert_eq!(domain_of(p), Some(domain));
                        blocks.push(p);
                    }
                    let total = blocks.len() * size;
                    assert!(total > 600 * MIB, "{domain} {size}: {} MiB", total / MIB);
                    // Others find nothing, or what they already have.
                    for (domain, heap) in heaps {
                        let p = mi_heap_malloc(heap, 64);
                        assert!(p.is_null() || domain_of(p) == Some(domain));
                    }
                    // Something is left for who cannot cope.
                    // SAFETY: a new mapping.
                    let other = unsafe {
                        libc::mmap(
                            ptr::null_mut(),
                            64 * MIB,
                            3,
                            libc::MAP_PRIVATE | libc::MAP_ANON,
                            -1,
                            0,
                        )
                    };
                    assert!(other != libc::MAP_FAILED);
                    // SAFETY: it was just mapped.
                    unsafe { libc::munmap(other, 64 * MIB) };
                    blocks.into_iter().for_each(free);
                    mi_heap_collect(heap, true);
                }
            }
        },
    );
}

#[test]
fn a_full_typed_heap_uses_no_gap_between_larger_blocks() {
    alone(
        "a_full_typed_heap_uses_no_gap_between_larger_blocks",
        || {
            let status = in_child(|| {
                let heap = mi_heap_new_typed(5).unwrap();
                let large: Vec<_> = (0..64).map(|_| mi_heap_malloc(heap, 32 * KIB)).collect();
                assert!(large.iter().all(|it| !it.is_null()));
                large.iter().step_by(2).for_each(|&it| free(it));
                limit_address_space(mapped_bytes() + 64 * MIB);
                let mut count = 0;
                std::iter::repeat_with(|| mi_heap_malloc(heap, 8 * KIB))
                    .take_while(|it| !it.is_null())
                    .inspect(|_| count += 1)
                    .all(|small| {
                        large
                            .iter()
                            .all(|it| small.addr().wrapping_sub(it.addr()) >= 32 * KIB)
                    })
                    && count > 0
            });
            assert_eq!(status, 0);
        },
    );
}

#[test]
fn a_full_domain_leaves_room_for_the_others() {
    alone("a_full_domain_leaves_room_for_the_others", || {
        let cases = [(1, 1), (4, 1), (4, 2), (32, 3)].into_iter();
        for ((gib, full), can_read_proc) in cases.flat_map(|it| [(it, true), (it, false)]) {
            let left = in_child(|| {
                limit_address_space(mapped_bytes() + gib * GIB);
                if !can_read_proc {
                    limit_open_files(0);
                    assert!(std::fs::File::open("/proc/self/statm").is_err());
                }
                let buffers = mi_heap_new_in_domain(full).unwrap();
                for size in (6..=28).rev().map(|it| 1 << it) {
                    while !mi_heap_malloc(buffers, size).is_null() {}
                }
                (1..12).filter(|&it| it != full).all(|domain| {
                    let heap = mi_heap_new_in_domain(domain).unwrap();
                    (0..10_000).all(|_| !mi_heap_malloc(heap, 100).is_null())
                }) && {
                    let heap = mi_heap_new_in_domain(5).unwrap();
                    (0..32).all(|_| !mi_heap_malloc(heap, MIB).is_null())
                }
            });
            assert_eq!(left, 0, "{gib} GiB, {full}, {can_read_proc}");
        }
    });
}

#[test]
fn without_a_step_for_arenas_there_is_still_memory() {
    const NAME: &str = "every_block_is_in_the_window_of_its_domain";
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command
        .args([NAME, "--exact"])
        .env("MIMALLOC_ARENA_RESERVE", "0");
    command.env("MIMALLOC_DISALLOW_ARENA_ALLOC", "1");
    assert!(command.status().unwrap().success());
}

#[test]
fn the_size_from_an_address_on_is_known() {
    alone("the_size_from_an_address_on_is_known", sizes_from_addresses);
}

fn sizes_from_addresses() {
    let mut random = Random(7);
    let typed = mi_heap_new_typed(TYPED[0]).unwrap();
    for size in [
        8,
        40,
        1000,
        16 << 10,
        40_000,
        100_000,
        300_000,
        600_000,
        5 << 20,
    ] {
        for heap in [mi_heap_main(), typed] {
            let blocks: Vec<_> = (0..20).map(|_| mi_heap_malloc(heap, size)).collect();
            for &p in &blocks {
                let usable = usable(p);
                for at in [0, 1, size / 2, usable - 1, random.below(usable)] {
                    assert_eq!(mi_usable_size_from(p.wrapping_byte_add(at)), usable - at);
                }
            }
            for (index, &p) in blocks.iter().enumerate() {
                free(p);
                assert_eq!(mi_usable_size_from(p), 0);
                assert_eq!(mi_usable_size_from(p.wrapping_byte_add(size / 2)), 0);
                if let Some(&next) = blocks.get(index + 1) {
                    assert_ne!(mi_usable_size_from(next), 0);
                }
            }
        }
    }
    let local = 0;
    assert_eq!(mi_usable_size_from((&raw const local).cast()), 0);
    assert_eq!(mi_usable_size_from(ptr::null()), 0);
}

#[test]
fn a_strangers_mapping_in_the_window_is_left_alone() {
    let heap = mi_heap_new_typed(OF_STRANGERS).unwrap();
    let p = mi_heap_malloc(heap, 4 * KIB);
    let start = (p.addr() & !(4 * MIB - 1)) + 4 * MIB;
    let (flags, length) = (
        libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED_NOREPLACE,
        MIB,
    );
    let strangers: Vec<_> = (0..4)
        .map(|it| start + it * 3 * MIB)
        // SAFETY: nothing is mapped there yet.
        .map(|at| unsafe { libc::mmap(ptr::without_provenance_mut(at), length, 3, flags, -1, 0) })
        .collect();
    assert!(strangers.iter().all(|&it| it != libc::MAP_FAILED));
    for size in [4 * KIB, 200 * KIB, 3 * MIB] {
        let blocks: Vec<_> = (0..64 * MIB / size)
            .map(|_| mi_heap_malloc(heap, size))
            .collect();
        for &block in &blocks {
            assert!(!block.is_null());
            let is_apart = |it: &*mut c_void| {
                block.addr() + size <= it.addr() || it.addr() + length <= block.addr()
            };
            assert!(strangers.iter().all(is_apart));
            // SAFETY: the block has `size` bytes.
            unsafe { block.write_bytes(1, size) };
        }
        blocks.into_iter().for_each(free);
        mi_collect(true);
    }
    for stranger in strangers {
        // SAFETY: it is still mapped, which is the point.
        unsafe { assert_eq!(*stranger.cast::<u64>(), 0) };
    }
}

#[test]
fn a_large_strangers_mapping_is_passed_over() {
    alone("a_large_strangers_mapping_is_passed_over", || {
        let heaps = [
            mi_heap_new_typed(OF_STRANGERS).unwrap(),
            mi_heap_new_in_domain(OF_HOLES).unwrap(),
        ];
        for heap in heaps {
            let p = mi_heap_malloc(heap, 4 * KIB);
            let at = (p.addr() & !(4 * MIB - 1)) + 4 * MIB;
            let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED_NOREPLACE;
            let at = ptr::without_provenance_mut(at);
            // SAFETY: nothing is mapped there yet.
            let stranger = unsafe { libc::mmap(at, 64 * MIB, 3, flags, -1, 0) };
            assert_ne!(stranger, libc::MAP_FAILED);
            for _ in 0..100_000 {
                assert!(!mi_heap_malloc(heap, 4 * KIB).is_null());
            }
        }
        assert!(!mi_heap_malloc_aligned(heaps[1], MIB, 4 * MIB).is_null());
    });
}

#[test]
fn at_the_limit_what_is_mapped_and_free_is_used() {
    alone("at_the_limit_what_is_mapped_and_free_is_used", || {
        let heaps = [
            mi_heap_new_typed(OF_LIMITS).unwrap(),
            mi_heap_new_in_domain(OF_HOLES).unwrap(),
        ];
        for heap in heaps {
            // A slice has four.
            let size = 16 * KIB;
            let blocks: Vec<_> = (0..400 * MIB / size)
                .map(|_| mi_heap_malloc(heap, size))
                .collect();
            let mut freed = 0;
            let half = blocks.len() / 2;
            for (index, &block) in blocks.iter().enumerate() {
                // The first half is unmapped. Of the second, each granule keeps a slice.
                if index < half || block.addr() % (256 * KIB) >= 64 * KIB {
                    free(block);
                    freed += usize::from(index >= half);
                }
            }
            mi_collect(true);
            let limit = mapped_bytes();
            let status = in_child(|| {
                limit_address_space(limit);
                let found = (0..freed).take_while(|_| !mi_heap_malloc(heap, size).is_null());
                found.count() > freed * 9 / 10
            });
            assert_eq!(status, 0);
        }
    });
}

#[test]
fn without_a_delay_free_memory_is_unmapped_at_once() {
    if std::env::var_os("MIMALLOC_PURGE_DELAY").is_some() {
        let heap = mi_heap_new_in_domain(OF_HOLES).unwrap();
        let blocks: Vec<_> = (0..1000).map(|_| mi_heap_malloc(heap, 100 * KIB)).collect();
        blocks.into_iter().for_each(free);
        mi_heap_collect(heap, true);
        mi_collect(true);
        return assert!(bytes_in(OF_HOLES) < 8 * MIB, "{}", bytes_in(OF_HOLES));
    }
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command.args(["without_a_delay_free_memory_is_unmapped_at_once", "--exact"]);
    command.env("MIMALLOC_PURGE_DELAY", "0");
    assert!(command.status().unwrap().success());
}

#[test]
fn a_heap_that_is_refused_costs_nothing() {
    alone("a_heap_that_is_refused_costs_nothing", || {
        mi_heap_new_in_domain(OF_HOLES).unwrap();
        for _ in 0..100 {
            assert!(mi_heap_new_typed(OF_HOLES).is_none());
        }
        assert!(mi_heap_new_typed(OF_LIMITS).is_some());
    });
}

#[test]
fn holes_do_not_use_up_the_mappings_that_the_system_allows() {
    alone(
        "holes_do_not_use_up_the_mappings_that_the_system_allows",
        || {
            let heap = mi_heap_new_in_domain(OF_HOLES).unwrap();
            let mut blocks: Vec<_> = (0..100_000)
                .map(|_| mi_heap_malloc(heap, 600 * KIB))
                .collect();
            assert!(blocks.iter().all(|it| !it.is_null()));
            // One byte of each, so that there is something to give back.
            // SAFETY: the blocks are live.
            blocks.iter().for_each(|it| unsafe { it.write_bytes(1, 1) });
            let mut index = 0;
            blocks.retain(|&it| {
                index += 1;
                if index % 2 == 0 {
                    free(it);
                }
                index % 2 != 0
            });
            mi_heap_collect(heap, true);
            let count = mappings_in(OF_HOLES).len();
            let is_usable = (0..1000).all(|_| !mi_heap_malloc(heap, 600 * KIB).is_null());
            // SAFETY: a new mapping.
            let other = unsafe {
                libc::mmap(
                    ptr::null_mut(),
                    MIB,
                    3,
                    libc::MAP_PRIVATE | libc::MAP_ANON,
                    -1,
                    0,
                )
            };
            assert!(other != libc::MAP_FAILED);
            let limit = std::fs::read_to_string("/proc/sys/vm/max_map_count").unwrap();
            let limit: usize = limit.trim().parse().unwrap();
            assert!(is_usable && count < limit / 2, "{count} of {limit}");
        },
    );
}

/// Frees every other block until the allocator may make no more holes. Returns the blocks between the holes, and 1000
/// that follow them.
fn make_all_the_holes_allowed() -> (&'static Heap, Vec<*mut c_void>, Vec<*mut c_void>) {
    // An allocator that cannot read `vm.max_map_count` takes 65,530, whatever this machine has.
    let files = limit_open_files(0);
    let heap = mi_heap_new_in_domain(OF_HOLES).unwrap();
    let allocate = |_| {
        let block = mi_heap_malloc(heap, 600 * KIB);
        assert!(!block.is_null());
        // SAFETY: the block is live.
        unsafe { block.write_bytes(1, 1) };
        block
    };
    let mut blocks: Vec<_> = (0..50_000).map(allocate).collect();
    limit_open_files(files);
    blocks.sort_unstable();
    let last = blocks.split_off(49_000);
    blocks.iter().copied().step_by(2).for_each(free);
    mi_heap_collect(heap, true);
    let stretches = mappings_in(OF_HOLES).len();
    assert!(stretches.abs_diff(65_530 / 4) < 100, "{stretches}");
    (heap, blocks.into_iter().skip(1).step_by(2).collect(), last)
}

#[test]
fn with_all_the_holes_allowed_what_needs_no_other_is_unmapped() {
    alone(
        "with_all_the_holes_allowed_what_needs_no_other_is_unmapped",
        || {
            let (heap, scattered, last) = make_all_the_holes_allowed();
            let with_holes = bytes_in(OF_HOLES) / MIB;
            let mapped_without = |blocks: Vec<_>| {
                blocks.into_iter().for_each(free);
                mi_heap_collect(heap, true);
                bytes_in(OF_HOLES) / MIB
            };
            // Mapping has no cap: the first block of another domain makes one stretch too many.
            assert!(mappings_in(ORDINARY[0]).is_empty());
            assert!(!mi_heap_malloc(mi_heap_new_in_domain(ORDINARY[0]).unwrap(), 8).is_null());
            // These have a live block below them, so their stretch can only shrink from its end.
            let without_last = mapped_without(last);
            let without_any = mapped_without(scattered);
            assert!(
                without_last + 550 < with_holes && without_any < 16,
                "{with_holes}, {without_last}, {without_any} MiB"
            );
        },
    );
}

#[test]
fn with_all_the_holes_allowed_purging_comes_to_rest() {
    alone("with_all_the_holes_allowed_purging_comes_to_rest", || {
        // This leaves free slices that no purge takes.
        Opt::MinimalPurgeSize.set(256);
        make_all_the_holes_allowed();
        let purges = || {
            // Purges if one is due and there is no scavenger.
            mi_collect(false);
            let table = mi_stats().to_string();
            let (_, rest) = table.split_once("arena_purges").unwrap();
            rest.split_ascii_whitespace().next().unwrap().to_owned()
        };
        assert!((0..20).any(|_| {
            let before = purges();
            thread::sleep(core::time::Duration::from_millis(200));
            purges() == before
        }));
    });
}

#[test]
fn freed_cells_are_found_again_by_every_thread() {
    let heap = mi_heap_new_typed(OF_CYCLES).unwrap();
    let cycle = |size: usize| {
        let count = (8 * MIB / size).min(20_000);
        thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(move || {
                    for _ in 0..30 {
                        let blocks: Vec<_> =
                            (0..count).map(|_| mi_heap_malloc(heap, size)).collect();
                        blocks.into_iter().for_each(free);
                    }
                });
            }
        });
    };
    for size in [64, 9 * KIB, 40 * KIB, 300 * KIB, MIB] {
        let mut highest = [0; 12];
        for round in &mut highest {
            cycle(size);
            let blocks: Vec<_> = (0..(64 * MIB / size).min(200_000))
                .map(|_| mi_heap_malloc(heap, size))
                .collect();
            *round = blocks.iter().map(|it| it.addr()).max().unwrap();
            blocks.into_iter().for_each(free);
        }
        // Addresses that were lost would push the blocks of later rounds further up.
        let growth = highest[11] - highest[3].min(highest[11]);
        assert!(growth <= 64 * MIB, "{size}: {} MiB", growth / MIB);
    }
}

#[test]
fn a_forked_child_can_use_all_heaps() {
    let heaps: &'static [_] = vec![
        (
            ORDINARY[0],
            mi_heap_new_in_domain(ORDINARY[0]).unwrap(),
            false,
        ),
        (TYPED[0], mi_heap_new_typed(TYPED[0]).unwrap(), false),
        (0, mi_heap_main(), false),
    ]
    .leak();
    thread::scope(|scope| {
        let others = scope.spawn(|| churn(heaps, 4, 20_000));
        for seed in (0..20).take_while(|_| !others.is_finished()) {
            let status = in_child(|| {
                let mut random = Random(seed);
                (0..3000).all(|_| {
                    let (domain, heap, _) = heaps[random.below(heaps.len())];
                    let p = mi_heap_malloc(heap, random.size());
                    let is_right = domain_of(p) == Some(domain);
                    free(p);
                    is_right
                })
            });
            assert_eq!(status, 0);
        }
    });
}

/// On arm64 a block of the garbage collector is 64 KiB, aligned to its size.
#[test]
fn alignment_does_not_multiply_the_size_in_a_typed_heap() {
    let heap = mi_heap_new_typed(TYPED[0]).unwrap();
    for align in [4, 8, 16, 32, 64].map(|it| it * KIB) {
        for size in (align..512 * KIB).step_by(align) {
            for block in [(); 14].map(|()| mi_heap_malloc_aligned(heap, size, align)) {
                assert!(!block.is_null() && block.addr().is_multiple_of(align));
                // SAFETY: the block is live, and is not used again.
                let usable = unsafe {
                    let usable = mi_usable_size(block);
                    mi_free(block);
                    usable
                };
                assert!(
                    (size..=size + size / 4).contains(&usable),
                    "{usable} for {size} at {align}"
                );
            }
        }
    }
}

#[test]
fn a_growing_block_leaves_room_for_small_ones() {
    alone("a_growing_block_leaves_room_for_small_ones", || {
        let left = in_child(|| {
            limit_address_space(mapped_bytes() + GIB);
            let heap = mi_heap_new_in_domain(1).unwrap();
            let mut size = 600 * MIB;
            let mut block = mi_heap_malloc(heap, size);
            while !block.is_null() {
                size += 64 * KIB;
                // SAFETY: the block is live, and its old address is not used again.
                block = unsafe { mi_realloc(block, size) };
            }
            assert!(size > 700 * MIB);
            (0..10_000).all(|_| !mi_heap_malloc(heap, 100).is_null())
        });
        assert_eq!(left, 0);
    });
}

#[test]
fn plots_share_a_group_and_have_a_gap_behind() {
    alone("plots_share_a_group_and_have_a_gap_behind", || {
        let heap = mi_heap_new_typed(TYPED[0]).unwrap();
        // A page of the first size has four slices.
        let sizes = [32 * KIB, 64, 128, 256, 512, KIB, 2 * KIB, 4 * KIB];
        let firsts = sizes.map(|size| mi_heap_malloc(heap, size).addr());
        assert_eq!(firsts.map(|it| it / (4 * MIB)), [firsts[0] / (4 * MIB); 8]);
        for size in sizes {
            assert!((0..MIB / size).all(|_| !mi_heap_malloc(heap, size).is_null()));
        }
        let mappings = mappings_in(TYPED[0]);
        for first in firsts {
            let own = mappings.iter().find(|it| it.contains(&first)).unwrap();
            assert_eq!(own.len(), 256 * KIB);
        }
    });
}

#[test]
fn plots_of_two_heaps_share_no_group() {
    alone("plots_of_two_heaps_share_no_group", || {
        let heaps = [(); 2].map(|()| mi_heap_new_typed(TYPED[0]).unwrap());
        let mut owners = BTreeMap::new();
        for size in (4..=15).map(|it| 1 << it) {
            for (index, heap) in heaps.into_iter().enumerate() {
                let group = mi_heap_malloc(heap, size).addr() / (4 * MIB);
                assert_eq!(*owners.entry(group).or_insert(index), index, "{size}");
            }
        }
        assert_eq!(owners.len(), 4);
    });
}

#[test]
fn a_strangers_mapping_among_plots_is_passed_over() {
    alone("a_strangers_mapping_among_plots_is_passed_over", || {
        let heap = mi_heap_new_typed(OF_STRANGERS).unwrap();
        let group = mi_heap_malloc(heap, 16).addr() & !(4 * MIB - 1);
        let taken = group + 512 * KIB..group + 4 * MIB;
        let at = ptr::without_provenance_mut(taken.start);
        let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED_NOREPLACE;
        // SAFETY: nothing is mapped there yet.
        assert_eq!(unsafe { libc::mmap(at, taken.len(), 3, flags, -1, 0) }, at);
        for size in (6..=15).map(|it| 1 << it) {
            let block = mi_heap_malloc(heap, size);
            assert!(!block.is_null() && !taken.contains(&block.addr()), "{size}");
        }
    });
}

#[test]
fn a_full_typed_heap_has_room_for_new_sizes() {
    alone("a_full_typed_heap_has_room_for_new_sizes", || {
        let status = in_child(|| {
            limit_address_space(mapped_bytes() + GIB);
            let heap = mi_heap_new_typed(OF_LIMITS).unwrap();
            while !mi_heap_malloc(heap, 8 * KIB).is_null() {}
            (4..=12).all(|it| !mi_heap_malloc(heap, 1 << it).is_null())
        });
        assert_eq!(status, 0);
    });
}
