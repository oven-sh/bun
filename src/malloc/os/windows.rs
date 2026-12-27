use core::ffi::{CStr, c_char, c_int, c_void};
use core::ptr::{self, with_exposed_provenance_mut as at};
use core::sync::atomic::Ordering::Relaxed;
use core::sync::atomic::{AtomicPtr, AtomicU32, AtomicU64};

use super::patience::{self, Patience};
use super::{ProcessInfo, Purged};
use crate::options::Opt;
use crate::stats;
use crate::thread::Thread;

type Handle = isize;

const MEM_COMMIT: u32 = 0x1000;
const MEM_RESERVE: u32 = 0x2000;
const MEM_DECOMMIT: u32 = 0x4000;
const MEM_RELEASE: u32 = 0x8000;
const MEM_RESET: u32 = 0x8_0000;
const MEM_LARGE_PAGES: u32 = 0x2000_0000;
/// One page fault makes 64 KiB resident. Needs no privilege, and parts can still be discarded.
const MEM_64K_PAGES: u32 = 0x2040_0000;
const PAGE_READWRITE: u32 = 4;
const CURRENT_PROCESS: Handle = -1;
const CURRENT_THREAD: Handle = -2;

#[repr(C)]
#[derive(Default)]
struct MemoryCounters {
    size: u32,
    page_faults: u32,
    peak_working_set: usize,
    working_set: usize,
    pool_quotas: [usize; 4],
    pagefile: usize,
    peak_pagefile: usize,
}

#[repr(C)]
#[derive(Default)]
struct MemoryStatus {
    length: u32,
    load: u32,
    physical: [u64; 2],
    commit_limit: u64,
    commit_left: u64,
    address_space: [u64; 3],
}

#[repr(C)]
struct OnePrivilege {
    count: u32,
    id: [u32; 2],
    attributes: u32,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn VirtualAlloc(start: *mut c_void, size: usize, kind: u32, protection: u32) -> *mut c_void;
    fn VirtualFree(start: *mut c_void, size: usize, kind: u32) -> i32;
    safe fn VirtualUnlock(start: *mut c_void, size: usize) -> i32;
    safe fn GlobalMemoryStatusEx(status: &mut MemoryStatus) -> i32;
    safe fn GetCurrentThreadId() -> u32;
    safe fn GetLastError() -> u32;
    safe fn SetLastError(error: u32);
    safe fn QueryPerformanceCounter(count: &mut u64) -> i32;
    safe fn QueryPerformanceFrequency(per_second: &mut u64) -> i32;
    safe fn CreateThread(
        attributes: Option<&c_void>,
        stack_size: usize,
        main: extern "system" fn(usize) -> u32,
        argument: usize,
        flags: u32,
        id: Option<&mut u32>,
    ) -> Handle;
    fn SetThreadDescription(thread: Handle, name: *const u16) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
    fn GetModuleHandleA(name: *const c_char) -> Handle;
    fn GetProcAddress(module: Handle, name: *const c_char) -> *const c_void;
    safe fn GetStdHandle(which: i32) -> Handle;
    fn DeleteFileA(path: *const c_char) -> i32;
    fn CreateFileA(
        path: *const c_char,
        access: u32,
        share: u32,
        attributes: Option<&c_void>,
        disposition: u32,
        flags: u32,
        template: Handle,
    ) -> Handle;
    fn WriteFile(
        file: Handle,
        bytes: *const u8,
        length: u32,
        written: &mut u32,
        overlapped: Option<&c_void>,
    ) -> i32;
    safe fn GetEnvironmentStringsW() -> *mut u16;
    fn FreeEnvironmentStringsW(block: *mut u16) -> i32;
    safe fn GetProcessTimes(
        process: Handle,
        created: &mut u64,
        exited: &mut u64,
        system: &mut u64,
        user: &mut u64,
    ) -> i32;
    fn K32QueryWorkingSetEx(process: Handle, page: &mut [usize; 2], size: u32) -> i32;
    fn K32GetProcessMemoryInfo(process: Handle, counters: &mut MemoryCounters, size: u32) -> i32;
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn RtlWaitOnAddress(
        word: &AtomicU32,
        expected: &u32,
        size: usize,
        timeout: Option<&i64>,
    ) -> i32;
    safe fn RtlWakeAddressSingle(word: &AtomicU32);
}

// Bun loads this library on first use, so nothing on the way to the first block may call it.
#[link(name = "advapi32")]
unsafe extern "system" {
    safe fn OpenProcessToken(process: Handle, access: u32, token: &mut Handle) -> i32;
    fn LookupPrivilegeValueA(system: *const c_char, name: *const c_char, id: &mut [u32; 2]) -> i32;
    fn AdjustTokenPrivileges(
        token: Handle,
        disable_all: i32,
        new: &OnePrivilege,
        length: u32,
        old: Option<&mut c_void>,
        old_length: Option<&mut u32>,
    ) -> i32;
}

unsafe extern "C" {
    safe fn _set_errno(value: c_int) -> c_int;
}

/// `free`, and a `malloc` that succeeds, leave `GetLastError` alone.
struct KeepLastError(u32);

fn keep_last_error() -> KeepLastError {
    KeepLastError(GetLastError())
}

impl Drop for KeepLastError {
    fn drop(&mut self) {
        SetLastError(self.0);
    }
}

pub(crate) fn set_errno(value: c_int) {
    _set_errno(value);
}

extern "system" fn on_tls_event(_module: usize, reason: u32, _reserved: usize) {
    const DLL_THREAD_DETACH: u32 = 3;
    let thread = super::tls::get();
    if reason == DLL_THREAD_DETACH && thread.is_started() {
        thread.end();
    }
}

/// The loader calls these in the order of their sections' names, so this comes after the destructors of thread locals.
#[used]
#[unsafe(link_section = ".CRT$XLY")]
static TLS_CALLBACK: extern "system" fn(usize, u32, usize) = on_tls_event;

/// `RtlDllShutdownInProgress`, which is in no import library.
static IS_SHUTTING_DOWN: AtomicPtr<c_void> = AtomicPtr::new(ptr::null_mut());

pub(crate) fn init() {
    let _error = keep_last_error();
    let (library, name) = (c"ntdll.dll".as_ptr(), c"RtlDllShutdownInProgress".as_ptr());
    // SAFETY: the names are C strings.
    let function = unsafe { GetProcAddress(GetModuleHandleA(library), name) };
    IS_SHUTTING_DOWN.store(function.cast_mut(), Relaxed);
}

/// `ExitProcess` does that first, and then runs destructors on its own thread.
pub(crate) fn were_other_threads_killed() -> bool {
    // SAFETY: the pointer is null or a function of this type.
    let function: Option<extern "system" fn() -> u8> =
        unsafe { core::mem::transmute(IS_SHUTTING_DOWN.load(Relaxed)) };
    function.is_some_and(|it| it() != 0)
}

pub(crate) fn is_elevated() -> bool {
    false
}

pub(crate) fn call_at_thread_exit(_: &'static Thread) {
    // Keeps the linker from dropping it.
    core::hint::black_box(&TLS_CALLBACK);
}

pub(crate) fn thread_id() -> u32 {
    GetCurrentThreadId()
}

#[inline]
pub(crate) fn page_size() -> usize {
    4096
}

pub(crate) fn has_overcommit() -> bool {
    false
}

/// In milliseconds.
fn longest_wait(size: usize) -> u64 {
    match size <= 4 << 30 {
        true => Opt::RetryOnOom.amount().min(2000) as u64,
        false => 0,
    }
}

/// Repeats `attempt`, which just failed to allocate `size` bytes that the caller cannot do without. It must hold no lock.
pub(crate) fn outlast_refusal<T>(size: usize, attempt: impl FnMut() -> Option<T>) -> Option<T> {
    static WITHOUT_RECORD: AtomicU64 = AtomicU64::new(0);
    let waits_from = Thread::current().map_or(&WITHOUT_RECORD, |it| &it.waits_from);
    patience::outlast(longest_wait(size), waits_from, attempt)
}

fn allocate(start: usize, size: usize, kind: u32) -> Option<usize> {
    allocate_or_wait(start, size, kind, true)
}

/// `kind` must not discard anything.
fn allocate_or_wait(start: usize, size: usize, kind: u32, may_wait: bool) -> Option<usize> {
    static PATIENCE: Patience = Patience::new();
    /// ERROR_NOT_ENOUGH_MEMORY, ERROR_COMMITMENT_MINIMUM, ERROR_PAGEFILE_QUOTA and ERROR_COMMITMENT_LIMIT.
    const fn is_out_of_memory(error: u32) -> bool {
        matches!(error, 8 | 635 | 1454 | 1455)
    }
    let _error = keep_last_error();
    let milliseconds = match kind & (MEM_COMMIT | MEM_LARGE_PAGES) {
        MEM_COMMIT if may_wait => longest_wait(size),
        _ => 0,
    };
    let more = if kind & MEM_COMMIT == 0 { 0 } else { size };
    PATIENCE.retry(
        stats::COMMITTED.current().saturating_add(more),
        milliseconds,
        || {
            // SAFETY: reserving and committing change no memory that is in use.
            let result = unsafe { VirtualAlloc(at(start), size, kind, PAGE_READWRITE) };
            let address = (!result.is_null()).then(|| result.expose_provenance());
            (address.is_some() || !is_out_of_memory(GetLastError())).then_some(address)
        },
    )?
}

pub(crate) fn reserve(hint: usize, size: usize, commit: bool) -> Option<usize> {
    // Only an arena has a hint.
    let pages = match hint != 0 && Opt::AllowThp.is_on() {
        true => MEM_64K_PAGES,
        false => 0,
    };
    reserve_preferring(pages, hint, size, commit)
}

fn reserve_preferring(pages: u32, hint: usize, size: usize, commit: bool) -> Option<usize> {
    let kind = MEM_RESERVE | if commit { MEM_COMMIT } else { 0 };
    if pages != 0
        && let Some(start) = allocate(hint, size, kind | pages)
    {
        return Some(start);
    }
    allocate(hint, size, kind).or_else(|| (hint != 0).then(|| allocate(0, size, kind))?)
}

/// Committed.
pub(crate) fn reserve_aligned(size: usize, align: usize) -> Option<usize> {
    const GRANULARITY: usize = 64 << 10;
    if align <= GRANULARITY {
        return reserve(0, size, true);
    }
    // Part of a reservation cannot be released, and another thread can take the range between the two calls.
    (0..8).find_map(|_| {
        let room = reserve(0, size + align, false)?;
        // SAFETY: it was just reserved.
        unsafe { release(room, size + align) };
        allocate(room.next_multiple_of(align), size, MEM_RESERVE | MEM_COMMIT)
    })
}

/// Committed memory in large pages, for a user who has the right to lock pages in memory.
pub(crate) fn reserve_large(size: usize, _page_size: usize) -> Option<usize> {
    const TOKEN_ADJUST_PRIVILEGES: u32 = 0x20;
    const SE_PRIVILEGE_ENABLED: u32 = 2;
    let _error = keep_last_error();
    let mut token = 0;
    if OpenProcessToken(CURRENT_PROCESS, TOKEN_ADJUST_PRIVILEGES, &mut token) == 0 {
        return None;
    }
    let mut privilege = OnePrivilege {
        count: 1,
        id: [0; 2],
        attributes: SE_PRIVILEGE_ENABLED,
    };
    // SAFETY: the name is a C string, `count` is right, and the token was just opened.
    unsafe {
        LookupPrivilegeValueA(
            ptr::null(),
            c"SeLockMemoryPrivilege".as_ptr(),
            &mut privilege.id,
        );
        AdjustTokenPrivileges(token, 0, &privilege, 0, None, None);
        CloseHandle(token);
    }
    allocate(0, size, MEM_RESERVE | MEM_COMMIT | MEM_LARGE_PAGES)
}

pub(crate) unsafe fn release(start: usize, _size: usize) {
    // SAFETY: the caller is done with the whole reservation.
    unsafe { VirtualFree(at(start), 0, MEM_RELEASE) };
}

pub(crate) unsafe fn commit(start: usize, size: usize, may_wait: bool) -> bool {
    allocate_or_wait(start, size, MEM_COMMIT, may_wait).is_some()
}

pub(crate) unsafe fn protect(start: usize, size: usize) -> bool {
    let _error = keep_last_error();
    // SAFETY: the range is the caller's, and nothing uses it.
    unsafe { VirtualFree(at(start), size, MEM_DECOMMIT) != 0 }
}

pub(crate) fn prefer_huge_pages(_start: usize, _size: usize) {}

pub(crate) fn populate(_start: usize, _size: usize) {}

/// A bit for each of `count` units whose first page is resident. Only a hint.
pub(crate) fn resident_units(start: usize, count: usize, unit: usize) -> u64 {
    let _error = keep_last_error();
    let is_resident = |index: &usize| {
        let mut page = [start + index * unit, 0];
        let size = size_of_val(&page) as u32;
        // SAFETY: that is the size of `page`.
        unsafe { K32QueryWorkingSetEx(CURRENT_PROCESS, &mut page, size) == 0 || page[1] & 1 != 0 }
    };
    (0..count).filter(is_resident).map(|index| 1 << index).sum()
}

pub(crate) unsafe fn absent_tail(_start: usize, _count: usize, _unit: usize) -> usize {
    0
}

/// Without a larger page file. Where that cannot grow, a commit blocks for a second or two before it is refused.
pub(crate) fn may_have_room_to_commit(size: usize) -> bool {
    let _error = keep_last_error();
    let mut status = MemoryStatus {
        length: size_of::<MemoryStatus>() as u32,
        ..MemoryStatus::default()
    };
    GlobalMemoryStatusEx(&mut status) == 0 || status.commit_left >= size as u64
}

/// The range stays accessible.
pub(crate) unsafe fn discard(start: usize, size: usize) -> Purged {
    let _error = keep_last_error();
    // SAFETY: the caller can do without the contents.
    unsafe { VirtualAlloc(at(start), size, MEM_RESET, PAGE_READWRITE) };
    // This fails, since the range is not locked, and takes it out of the working set.
    VirtualUnlock(at(start), size);
    Purged::Undefined
}

pub(crate) unsafe fn purge(start: usize, size: usize, decommit: bool) -> Purged {
    // SAFETY: the caller can do without the contents.
    unsafe {
        match decommit && protect(start, size) {
            true => Purged::Decommitted,
            false => discard(start, size),
        }
    }
}

/// Monotonic milliseconds.
pub(crate) fn now() -> u64 {
    let (mut count, mut per_second) = (0, 1);
    QueryPerformanceCounter(&mut count);
    QueryPerformanceFrequency(&mut per_second);
    count / per_second * 1000 + count % per_second * 1000 / per_second
}

/// Sleeps if `word` is `expected`. May return early.
pub(crate) fn wait(word: &AtomicU32, expected: u32, timeout_ms: Option<u32>) {
    // In units of 100 ns, and negative for a time from now.
    let timeout = timeout_ms.map(|it| i64::from(it) * -10_000);
    // SAFETY: both values have that size.
    unsafe { RtlWaitOnAddress(word, &expected, size_of::<u32>(), timeout.as_ref()) };
}

/// Wakes one thread that waits on `word`.
pub(crate) fn wake(word: &AtomicU32) {
    // ntdll keeps the list of waiters on their stacks.
    if !were_other_threads_killed() {
        RtlWakeAddressSingle(word);
    }
}

pub(crate) fn spawn_scavenger() -> bool {
    extern "system" fn main(_: usize) -> u32 {
        let name = b"mi-scavenger\0".map(u16::from);
        // SAFETY: the name ends with a zero.
        unsafe { SetThreadDescription(CURRENT_THREAD, name.as_ptr()) };
        crate::scavenger::run()
    }
    let _error = keep_last_error();
    let thread = CreateThread(None, 0, main, 0, 0, None);
    if thread != 0 {
        // SAFETY: the handle was just made.
        unsafe { CloseHandle(thread) };
    }
    thread != 0
}

pub(crate) fn random() -> u64 {
    let _error = keep_last_error();
    let mut value = super::weak_random();
    // SAFETY: the names are C strings, the function has this type, and `value` has that size.
    unsafe {
        let library = GetModuleHandleA(c"bcryptprimitives.dll".as_ptr());
        let fill: Option<unsafe extern "system" fn(&mut u64, usize) -> i32> =
            core::mem::transmute(GetProcAddress(library, c"ProcessPrng".as_ptr()));
        if let Some(fill) = fill {
            fill(&mut value, size_of::<u64>());
        }
    }
    value
}

/// Calls `each` with every `NAME=value` that starts with `prefix`, in any case, and is short and in ASCII.
pub(crate) fn for_each_variable(prefix: &[u8], each: &mut dyn FnMut(&[u8])) {
    let block = GetEnvironmentStringsW();
    if block.is_null() {
        return;
    }
    let mut buffer = [0; 320];
    // SAFETY: the block is this function's copy. Each entry ends with a zero, and an empty one is the last.
    unsafe {
        let mut next = block;
        while *next != 0 {
            let length = (0..).take_while(|&index| *next.add(index) != 0).count();
            let wide = core::slice::from_raw_parts(next, length);
            next = next.add(length + 1);
            let Some(entry) = buffer.get_mut(..length) else {
                continue;
            };
            core::iter::zip(&mut *entry, wide)
                .for_each(|(byte, &unit)| *byte = unit.min(255) as u8);
            if super::has_prefix(entry, prefix) && entry.is_ascii() {
                each(entry);
            }
        }
        FreeEnvironmentStringsW(block);
    }
}

fn write_all(file: Handle, bytes: &[u8]) {
    let _error = keep_last_error();
    // SAFETY: `bytes` is readable.
    unsafe { WriteFile(file, bytes.as_ptr(), bytes.len() as u32, &mut 0, None) };
}

pub(crate) fn write_to_stderr(bytes: &[u8]) {
    const STD_ERROR_HANDLE: i32 = -12;
    write_all(GetStdHandle(STD_ERROR_HANDLE), bytes);
}

pub(crate) struct File(Handle);

impl File {
    pub(crate) fn create(path: &CStr) -> Option<File> {
        const GENERIC_WRITE: u32 = 0x4000_0000;
        const CREATE_NEW: u32 = 1;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x20_0000;
        let _error = keep_last_error();
        // SAFETY: the path is a C string.
        let file = unsafe {
            // Replaces a symbolic link instead of following it.
            DeleteFileA(path.as_ptr());
            CreateFileA(
                path.as_ptr(),
                GENERIC_WRITE,
                0,
                None,
                CREATE_NEW,
                FILE_FLAG_OPEN_REPARSE_POINT,
                0,
            )
        };
        (file != -1).then(|| File(file))
    }

    pub(crate) fn write(&self, bytes: &[u8]) {
        write_all(self.0, bytes);
    }
}

impl Drop for File {
    fn drop(&mut self) {
        // SAFETY: the handle is this value's.
        unsafe { CloseHandle(self.0) };
    }
}

pub(crate) fn backtrace(frames: &mut [usize]) -> usize {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn RtlCaptureStackBackTrace(
            skip: u32,
            count: u32,
            frames: *mut usize,
            hash: Option<&mut u32>,
        ) -> u16;
    }
    // SAFETY: `frames` has room for that many.
    unsafe { RtlCaptureStackBackTrace(0, frames.len() as u32, frames.as_mut_ptr(), None).into() }
}

pub(crate) fn fill_process_info(info: &mut ProcessInfo) {
    let (mut system, mut user) = (0, 0);
    GetProcessTimes(CURRENT_PROCESS, &mut 0, &mut 0, &mut system, &mut user);
    let mut counters = MemoryCounters::default();
    // SAFETY: `counters` has that size.
    unsafe {
        K32GetProcessMemoryInfo(
            CURRENT_PROCESS,
            &mut counters,
            size_of::<MemoryCounters>() as u32,
        )
    };
    *info = ProcessInfo {
        user_ms: user as usize / 10_000,
        system_ms: system as usize / 10_000,
        rss: counters.working_set,
        peak_rss: counters.peak_working_set,
        commit: counters.pagefile,
        peak_commit: counters.peak_pagefile,
        page_faults: counters.page_faults as usize,
    };
}

#[cfg(all(test, not(miri)))]
mod tests {
    extern crate std;

    use super::*;
    use crate::class::SLICE;
    use core::time::Duration;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn TerminateThread(thread: Handle, exit_code: u32) -> i32;
        safe fn WaitForSingleObject(handle: Handle, milliseconds: u32) -> u32;
        safe fn TerminateProcess(process: Handle, exit_code: u32) -> i32;
        safe fn ExitProcess(exit_code: u32) -> !;
    }

    #[test]
    fn one_fault_makes_a_whole_slice_resident_only_with_pages_of_64_kib() {
        const SIZE: usize = 16 * SLICE;
        // SAFETY: each caller has a reservation of that size, which nothing else uses.
        let faults_whole_slices = |start: usize| unsafe {
            assert!(commit(start, SIZE, false));
            let is_any_whole = (start..start + SIZE).step_by(SLICE).any(|slice| {
                at::<u8>(slice).write_volatile(1);
                resident_units(slice, 16, page_size()) == 0xffff
            });
            assert!(protect(start, SIZE));
            is_any_whole
        };
        let check_and_release = |start: usize| {
            let is_any_whole = faults_whole_slices(start);
            // SAFETY: as above, and it is not used again.
            unsafe { release(start, SIZE) };
            is_any_whole
        };
        // As for an arena, with the default options.
        assert!(!check_and_release(reserve(1 << 40, SIZE, false).unwrap()));
        // The flag has to be accepted, but it is only a hint.
        check_and_release(allocate(0, SIZE, MEM_RESERVE | MEM_64K_PAGES).unwrap());
        let is_granted = || {
            allocate(0, SIZE, MEM_RESERVE | MEM_COMMIT | MEM_64K_PAGES)
                .is_some_and(check_and_release)
        };
        let start = reserve_preferring(MEM_64K_PAGES, 0, SIZE, false).unwrap();
        assert!(faults_whole_slices(start) || !is_granted());
        // Also after it was decommitted.
        assert!(check_and_release(start) || !is_granted());
    }

    #[test]
    #[expect(
        clippy::disallowed_methods,
        clippy::disallowed_types,
        reason = "bun_core depends on this crate"
    )]
    fn a_wake_at_exit_does_not_read_the_stack_of_a_terminated_waiter() {
        const VARIABLE: &str = "BUN_MALLOC_TEST_CHILD";
        const PASSED: u32 = 42;
        static WORD: AtomicU32 = AtomicU32::new(0);

        struct WakeOnDrop;
        impl Drop for WakeOnDrop {
            fn drop(&mut self) {
                wake(&WORD);
                TerminateProcess(CURRENT_PROCESS, PASSED);
            }
        }
        std::thread_local!(static WAKE_AT_EXIT: WakeOnDrop = const { WakeOnDrop });

        extern "system" fn waiter(_: usize) -> u32 {
            WORD.store(1, Relaxed);
            loop {
                wait(&WORD, 1, None);
            }
        }

        if std::env::var_os(VARIABLE).is_some() {
            init();
            WAKE_AT_EXIT.with(|_| {});
            let thread = CreateThread(None, 0, waiter, 0, 0, None);
            // Nothing tells when the wait has begun. The test cannot fail before then.
            loop {
                let is_about_to_wait = WORD.load(Relaxed) == 1;
                std::thread::sleep(Duration::from_millis(10));
                if is_about_to_wait {
                    break;
                }
            }
            // SAFETY: the thread holds nothing.
            unsafe { TerminateThread(thread, 0) };
            WaitForSingleObject(thread, u32::MAX);
            ExitProcess(0);
        }
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", std::thread::current().name().unwrap()])
            .env(VARIABLE, "1")
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(PASSED as i32));
    }
}
