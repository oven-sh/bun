//! A process of its own, since a commit limit is the whole process's.
#![cfg(all(any(windows, target_os = "linux"), not(miri)))]

use bun_malloc::*;

const SLICE: usize = 64 << 10;

/// `RLIMIT_DATA` counts what is writable.
#[cfg(target_os = "linux")]
fn at_the_commit_limit<T>(body: impl FnOnce() -> T) -> T {
    let mut old = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: the pointer outlives the call.
    let result = unsafe { libc::getrlimit(libc::RLIMIT_DATA, &raw mut old) };
    assert_eq!(result, 0);
    let set = |rlim_cur| {
        let limit = libc::rlimit { rlim_cur, ..old };
        // SAFETY: the pointer outlives the call.
        let result = unsafe { libc::setrlimit(libc::RLIMIT_DATA, &raw const limit) };
        assert_eq!(result, 0);
    };
    set(1);
    let result = body();
    set(old.rlim_cur);
    result
}

#[cfg(windows)]
fn at_the_commit_limit<T>(body: impl FnOnce() -> T) -> T {
    /// `JOBOBJECT_EXTENDED_LIMIT_INFORMATION`.
    type Limits = [usize; 18];
    const CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_PROCESS_MEMORY: usize = 0x100;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        safe fn CreateJobObjectW(attributes: Option<&u8>, name: Option<&u16>) -> isize;
        safe fn AssignProcessToJobObject(job: isize, process: isize) -> i32;
        fn SetInformationJobObject(job: isize, class: u32, limits: &Limits, size: u32) -> i32;
    }
    let job = CreateJobObjectW(None, None);
    assert_ne!(AssignProcessToJobObject(job, -1), 0);
    let set = |flags| {
        let (mut limits, size) = ([0; _], size_of::<Limits>() as u32);
        (limits[2], limits[14]) = (flags, SLICE);
        // SAFETY: `limits` has that size.
        let result = unsafe { SetInformationJobObject(job, CLASS, &limits, size) };
        assert_ne!(result, 0);
    };
    #[inline(never)]
    fn commit_stack() {
        core::hint::black_box(&[core::hint::black_box(0u8); SLICE]);
    }
    commit_stack();
    set(JOB_OBJECT_LIMIT_PROCESS_MEMORY);
    let result = body();
    set(0);
    result
}

/// The records of heaps follow each other until a new chunk begins.
fn use_up_a_chunk_of_records() {
    let record = || core::ptr::from_ref(mi_heap_new().unwrap()).addr();
    let mut last = record();
    let mut until_next_chunk = || {
        let follows =
            |&it: &usize| it.abs_diff(core::mem::replace(&mut last, it)) < 2 * size_of::<Heap>();
        core::iter::repeat_with(record).take_while(follows).count()
    };
    until_next_chunk();
    (0..until_next_chunk()).for_each(|_| _ = record());
}

#[test]
fn all_of_it_can_be_used_when_no_record_can_be_committed() {
    Opt::ArenaEagerCommit.set(0);
    Opt::RetryOnOom.set(0);
    assert!(!mi_malloc(8).is_null());
    use_up_a_chunk_of_records();
    let slabs = at_the_commit_limit(|| {
        let blocks = (0..1 << 20).map(|_| mi_malloc(8).addr());
        let blocks = blocks.take_while(|&it| it != 0);
        blocks.filter(|it| it.is_multiple_of(SLICE)).count()
    });
    assert!((64..100).contains(&slabs), "{slabs}");
}
