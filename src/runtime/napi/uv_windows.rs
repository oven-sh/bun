//! The `uv_*` functions that call into the OS and need no loop. The POSIX versions are in uv-polyfills.c.

use core::ffi::{c_char, c_int, c_long, c_uint, c_ulong, c_void};
use core::mem::MaybeUninit;
use core::ptr;

use bun_core::strings::{self, wtf16_to_wtf8};
use bun_core::time::US_PER_S;
use bun_core::{Timespec, TimespecMockMode};
use bun_errno::errno_to_uv;
use bun_sys::windows::{
    self, BOOL, BOOLEAN, CONDITION_VARIABLE, DWORD, FALSE, HANDLE, HandleKind, INFINITE, SRWLOCK,
    TRUE, Win32Error, Win32ErrorExt, process_info,
};
use bun_sys::windows_format::cpu_time::CpuUsage;
use bun_sys::{E, UV_E};

use super::uv_common::write_with_nul;

bun_opaque::opaque_handle! {
    /// `uv_mutex_t` on Windows.
    struct CRITICAL_SECTION;
}

#[repr(C)]
struct INIT_ONCE {
    Ptr: *mut c_void,
}

type PINIT_ONCE_FN =
    unsafe extern "system" fn(*mut INIT_ONCE, *mut c_void, *mut *mut c_void) -> BOOL;
type UvOnceCb = unsafe extern "C" fn();

unsafe extern "system" {
    fn InitializeCriticalSection(section: *mut CRITICAL_SECTION);
    fn DeleteCriticalSection(section: *mut CRITICAL_SECTION);
    fn EnterCriticalSection(section: *mut CRITICAL_SECTION);
    fn TryEnterCriticalSection(section: *mut CRITICAL_SECTION) -> BOOL;
    fn LeaveCriticalSection(section: *mut CRITICAL_SECTION);
    fn InitOnceExecuteOnce(
        once: *mut INIT_ONCE,
        init: PINIT_ONCE_FN,
        parameter: *mut c_void,
        context: *mut *mut c_void,
    ) -> BOOL;

    fn AcquireSRWLockShared(lock: *mut SRWLOCK);
    fn TryAcquireSRWLockShared(lock: *mut SRWLOCK) -> BOOLEAN;
    fn ReleaseSRWLockShared(lock: *mut SRWLOCK);
    fn AcquireSRWLockExclusive(lock: *mut SRWLOCK);
    fn TryAcquireSRWLockExclusive(lock: *mut SRWLOCK) -> BOOLEAN;

    fn WakeConditionVariable(cond: *mut CONDITION_VARIABLE);
    fn WakeAllConditionVariable(cond: *mut CONDITION_VARIABLE);
    fn SleepConditionVariableCS(
        cond: *mut CONDITION_VARIABLE,
        section: *mut CRITICAL_SECTION,
        milliseconds: DWORD,
    ) -> BOOL;

    safe fn TlsAlloc() -> DWORD;
    fn TlsFree(index: DWORD) -> BOOL;
    safe fn TlsGetValue(index: DWORD) -> *mut c_void;
    fn TlsSetValue(index: DWORD, value: *mut c_void) -> BOOL;
}

#[link(name = "iphlpapi")]
unsafe extern "system" {
    safe fn ConvertInterfaceIndexToLuid(index: c_ulong, luid: &mut u64) -> DWORD;
    fn ConvertInterfaceLuidToNameW(luid: &u64, name: *mut u16, len: usize) -> DWORD;
}

fn to_uv(error: Win32Error) -> c_int {
    errno_to_uv(error.to_node_errno())
}

fn last_error() -> c_int {
    to_uv(Win32Error::get())
}

fn status(result: Result<(), E>) -> c_int {
    result.map_or_else(errno_to_uv, |()| 0)
}

/// Where libuv calls `abort()`.
#[track_caller]
fn assert_succeeded(has_succeeded: bool) {
    assert!(has_succeeded, "Win32 error {}", Win32Error::get().int());
}

/// Sets `*size` to the length excluding the NUL, or on `UV_ENOBUFS` to the required size including it.
///
/// SAFETY: `buffer` points to `*size` writable bytes, unless a pointer is null.
unsafe fn fill_buffer(
    buffer: *mut c_char,
    size: Option<&mut usize>,
    get_text: impl FnOnce() -> Result<Vec<u8>, c_int>,
) -> c_int {
    let Some(size) = size.filter(|size| **size != 0 && !buffer.is_null()) else {
        return -UV_E::INVAL;
    };
    let text = match get_text() {
        Ok(text) => text,
        Err(error) => return error,
    };
    if text.len() >= *size {
        *size = text.len() + 1;
        return -UV_E::NOBUFS;
    }
    *size = text.len();
    // SAFETY: fn contract, and the check above.
    unsafe { write_with_nul(buffer, &text) };
    0
}

// ──────────────────────────────────────────────────────────────────────────
// Synchronization
// ──────────────────────────────────────────────────────────────────────────

/// Matches `uv_once_t`.
#[repr(C)]
struct UvOnce {
    unused: u8,
    init_once: INIT_ONCE,
}

const _: () = assert!(core::mem::offset_of!(UvOnce, init_once) == 8);
const _: () = assert!(core::mem::size_of::<UvOnce>() == 16);
const _: () = assert!(
    UV_E::INVAL == 4071 && UV_E::BUSY == 4082 && UV_E::CANCELED == 4081 && UV_E::NOBUFS == 4060
);

/// SAFETY: `mutex` points to memory for an uninitialized `uv_mutex_t`.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_init(mutex: *mut CRITICAL_SECTION) -> c_int {
    // SAFETY: fn contract.
    unsafe { InitializeCriticalSection(mutex) };
    0
}

/// A critical section is always recursive.
///
/// SAFETY: same as [`uv_mutex_init`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_init_recursive(mutex: *mut CRITICAL_SECTION) -> c_int {
    // SAFETY: fn contract.
    unsafe { uv_mutex_init(mutex) }
}

/// SAFETY: `mutex` is initialized, and no thread holds it or waits for it.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_destroy(mutex: *mut CRITICAL_SECTION) {
    // SAFETY: fn contract.
    unsafe { DeleteCriticalSection(mutex) };
}

/// SAFETY: `mutex` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_lock(mutex: *mut CRITICAL_SECTION) {
    // SAFETY: fn contract.
    unsafe { EnterCriticalSection(mutex) };
}

/// SAFETY: `mutex` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_trylock(mutex: *mut CRITICAL_SECTION) -> c_int {
    // SAFETY: fn contract.
    if unsafe { TryEnterCriticalSection(mutex) } == FALSE {
        return -UV_E::BUSY;
    }
    0
}

/// SAFETY: this thread holds `mutex`.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_mutex_unlock(mutex: *mut CRITICAL_SECTION) {
    // SAFETY: fn contract.
    unsafe { LeaveCriticalSection(mutex) };
}

/// SAFETY: `guard` was initialized to `UV_ONCE_INIT`, and only `uv_once` has written it since.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_once(guard: *mut UvOnce, mut callback: UvOnceCb) {
    unsafe extern "system" fn invoke_callback(
        _: *mut INIT_ONCE,
        callback: *mut c_void,
        _: *mut *mut c_void,
    ) -> BOOL {
        // SAFETY: points to the `callback` argument of `uv_once`, whose frame outlives this call.
        unsafe { (*callback.cast::<UvOnceCb>())() };
        TRUE
    }
    // SAFETY: fn contract. The call only fails if `invoke_callback` returns `FALSE`.
    unsafe {
        InitOnceExecuteOnce(
            &raw mut (*guard).init_once,
            invoke_callback,
            (&raw mut callback).cast(),
            ptr::null_mut(),
        )
    };
}

/// Matches `uv_rwlock_t`.
#[repr(C)]
struct UvRwlock {
    lock: SRWLOCK,
    padding: [u8; 72],
}

const _: () = assert!(size_of::<UvRwlock>() == 80);

#[unsafe(no_mangle)]
extern "C" fn uv_rwlock_init(rwlock: &mut MaybeUninit<UvRwlock>) -> c_int {
    rwlock.write(UvRwlock {
        lock: windows::SRWLOCK_INIT,
        padding: [0; 72],
    });
    0
}

#[unsafe(no_mangle)]
extern "C" fn uv_rwlock_destroy(_rwlock: *mut SRWLOCK) {}

/// SAFETY: `rwlock` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_rdlock(rwlock: *mut SRWLOCK) {
    // SAFETY: fn contract.
    unsafe { AcquireSRWLockShared(rwlock) };
}

/// SAFETY: `rwlock` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_tryrdlock(rwlock: *mut SRWLOCK) -> c_int {
    // SAFETY: fn contract.
    if unsafe { TryAcquireSRWLockShared(rwlock) } == 0 {
        return -UV_E::BUSY;
    }
    0
}

/// SAFETY: `rwlock` is held for reading.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_rdunlock(rwlock: *mut SRWLOCK) {
    // SAFETY: fn contract.
    unsafe { ReleaseSRWLockShared(rwlock) };
}

/// SAFETY: `rwlock` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_wrlock(rwlock: *mut SRWLOCK) {
    // SAFETY: fn contract.
    unsafe { AcquireSRWLockExclusive(rwlock) };
}

/// SAFETY: `rwlock` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_trywrlock(rwlock: *mut SRWLOCK) -> c_int {
    // SAFETY: fn contract.
    if unsafe { TryAcquireSRWLockExclusive(rwlock) } == 0 {
        return -UV_E::BUSY;
    }
    0
}

/// SAFETY: `rwlock` is held for writing.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_rwlock_wrunlock(rwlock: *mut SRWLOCK) {
    // SAFETY: fn contract.
    unsafe { windows::kernel32::ReleaseSRWLockExclusive(rwlock) };
}

#[unsafe(no_mangle)]
extern "C" fn uv_cond_init(cond: &mut MaybeUninit<CONDITION_VARIABLE>) -> c_int {
    cond.write(windows::CONDITION_VARIABLE_INIT);
    0
}

#[unsafe(no_mangle)]
extern "C" fn uv_cond_destroy(_cond: *mut CONDITION_VARIABLE) {}

/// SAFETY: `cond` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_cond_signal(cond: *mut CONDITION_VARIABLE) {
    // SAFETY: fn contract.
    unsafe { WakeConditionVariable(cond) };
}

/// SAFETY: `cond` is initialized.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_cond_broadcast(cond: *mut CONDITION_VARIABLE) {
    // SAFETY: fn contract.
    unsafe { WakeAllConditionVariable(cond) };
}

/// SAFETY: `cond` is initialized, and this thread holds `mutex`.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_cond_wait(cond: *mut CONDITION_VARIABLE, mutex: *mut CRITICAL_SECTION) {
    // SAFETY: fn contract.
    assert_succeeded(unsafe { SleepConditionVariableCS(cond, mutex, INFINITE) } != FALSE);
}

/// SAFETY: same as [`uv_cond_wait`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_cond_timedwait(
    cond: *mut CONDITION_VARIABLE,
    mutex: *mut CRITICAL_SECTION,
    timeout_ns: u64,
) -> c_int {
    let timeout_ms = DWORD::try_from(timeout_ns / bun_core::time::NS_PER_MS).unwrap_or(INFINITE);
    // SAFETY: fn contract.
    if unsafe { SleepConditionVariableCS(cond, mutex, timeout_ms) } != FALSE {
        return 0;
    }
    assert_succeeded(Win32Error::get() == Win32Error::TIMEOUT);
    -UV_E::TIMEDOUT
}

const TLS_OUT_OF_INDEXES: DWORD = DWORD::MAX;

#[unsafe(no_mangle)]
extern "C" fn uv_key_create(key: &mut MaybeUninit<DWORD>) -> c_int {
    if *key.write(TlsAlloc()) == TLS_OUT_OF_INDEXES {
        return -UV_E::NOMEM;
    }
    0
}

/// SAFETY: `key` is from [`uv_key_create`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_key_delete(key: &mut DWORD) {
    // SAFETY: fn contract.
    assert_succeeded(unsafe { TlsFree(*key) } != FALSE);
    *key = TLS_OUT_OF_INDEXES;
}

#[unsafe(no_mangle)]
extern "C" fn uv_key_get(key: &DWORD) -> *mut c_void {
    let value = TlsGetValue(*key);
    assert_succeeded(!value.is_null() || Win32Error::get() == Win32Error::SUCCESS);
    value
}

/// SAFETY: `key` is from [`uv_key_create`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_key_set(key: &DWORD, value: *mut c_void) {
    // SAFETY: fn contract.
    assert_succeeded(unsafe { TlsSetValue(*key, value) } != FALSE);
}

// ──────────────────────────────────────────────────────────────────────────
// System
// ──────────────────────────────────────────────────────────────────────────

/// SAFETY: same as [`fill_buffer`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_cwd(buffer: *mut c_char, size: Option<&mut usize>) -> c_int {
    let get_text = || {
        let mut wbuf = bun_paths::w_path_buffer_pool::get();
        let len = windows::GetCurrentDirectoryW(&mut wbuf[..]).map_err(to_uv)?;
        let mut cwd = wtf16_to_wtf8(&wbuf[..len]);
        // A drive root keeps its separator, since `C:` is a drive-relative path.
        if cwd.ends_with(b"\\") && !cwd.ends_with(b":\\") {
            cwd.pop();
        }
        Ok(cwd)
    };
    // SAFETY: fn contract.
    unsafe { fill_buffer(buffer, size, get_text) }
}

/// SAFETY: same as [`fill_buffer`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_os_gethostname(buffer: *mut c_char, size: Option<&mut usize>) -> c_int {
    const UV_MAXHOSTNAMESIZE: usize = 256;
    let get_text = || {
        let mut wbuf = [0; UV_MAXHOSTNAMESIZE];
        let name = windows::GetHostNameW(&mut wbuf);
        name.map(wtf16_to_wtf8).ok_or_else(last_error)
    };
    // SAFETY: fn contract.
    unsafe { fill_buffer(buffer, size, get_text) }
}

/// Matches `uv_utsname_t`: `sysname`, `release`, `version` and `machine`.
type UvUtsname = [[u8; 256]; 4];

#[unsafe(no_mangle)]
extern "C" fn uv_os_uname(buffer: Option<&mut MaybeUninit<UvUtsname>>) -> c_int {
    // libuv 1.51.0 has "unknown" for arm64: https://github.com/libuv/libuv/pull/4840
    const MACHINE: &[u8] = if cfg!(target_arch = "aarch64") {
        b"arm64"
    } else {
        b"x86_64"
    };
    let Some(buffer) = buffer else {
        return -UV_E::INVAL;
    };
    let fields = buffer.write([[0; 256]; 4]);
    let info = windows::system::version();
    let release = format!(
        "{}.{}.{}",
        info.dwMajorVersion, info.dwMinorVersion, info.dwBuildNumber
    );
    let version = info.product_name();
    if version.len() >= fields[2].len() {
        return -UV_E::NOBUFS;
    }
    let texts: [&[u8]; 4] = [b"Windows_NT", release.as_bytes(), &version, MACHINE];
    for (field, text) in fields.iter_mut().zip(texts) {
        field[..text.len()].copy_from_slice(text);
    }
    0
}

#[unsafe(no_mangle)]
extern "C" fn uv_os_getpriority(pid: c_int, priority: Option<&mut MaybeUninit<c_int>>) -> c_int {
    let Some(priority) = priority else {
        return -UV_E::INVAL;
    };
    status(process_info::priority(pid.cast_unsigned()).map(|value| _ = priority.write(value)))
}

#[unsafe(no_mangle)]
extern "C" fn uv_os_setpriority(pid: c_int, priority: c_int) -> c_int {
    status(process_info::set_priority(pid.cast_unsigned(), priority))
}

#[unsafe(no_mangle)]
extern "C" fn uv_sleep(ms: c_uint) {
    windows::kernel32::Sleep(ms);
}

/// Matches `uv_rusage_t`.
#[repr(C)]
#[derive(Default)]
struct UvRusage {
    /// Seconds and microseconds.
    utime: [c_long; 2],
    stime: [c_long; 2],
    maxrss: u64,
    ixrss_to_minflt: [u64; 4],
    majflt: u64,
    nswap: u64,
    inblock: u64,
    oublock: u64,
    msgsnd_to_nivcsw: [u64; 5],
}

const _: () = assert!(core::mem::offset_of!(UvRusage, maxrss) == 16);
const _: () = assert!(core::mem::offset_of!(UvRusage, majflt) == 56);
const _: () = assert!(core::mem::offset_of!(UvRusage, inblock) == 72);
const _: () = assert!(size_of::<UvRusage>() == 128);

impl From<CpuUsage> for UvRusage {
    /// libuv 1.51.0 wraps the times after 24 hours: https://github.com/libuv/libuv/pull/5415
    fn from(cpu: CpuUsage) -> UvRusage {
        let to_timeval = |us: u64| [us / US_PER_S, us % US_PER_S].map(|part| part as c_long);
        UvRusage {
            utime: to_timeval(cpu.user),
            stime: to_timeval(cpu.system),
            ..Default::default()
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn uv_getrusage(rusage: &mut MaybeUninit<UvRusage>) -> c_int {
    match process_info::resource_usage() {
        Ok(usage) => rusage.write(UvRusage {
            maxrss: usage.peak_working_set_bytes / 1024,
            majflt: usage.page_fault_count,
            inblock: usage.read_operation_count,
            oublock: usage.write_operation_count,
            ..usage.cpu.into()
        }),
        Err(error) => return to_uv(error),
    };
    0
}

#[unsafe(no_mangle)]
extern "C" fn uv_getrusage_thread(rusage: &mut MaybeUninit<UvRusage>) -> c_int {
    match process_info::thread_cpu_usage() {
        Ok(cpu) => rusage.write(cpu.into()),
        Err(error) => return to_uv(error),
    };
    0
}

/// SAFETY: same as [`fill_buffer`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_if_indextoname(
    index: c_uint,
    buffer: *mut c_char,
    size: Option<&mut usize>,
) -> c_int {
    const NDIS_IF_MAX_STRING_SIZE: usize = 256;
    let check = |code| match Win32Error::from_u32(code) {
        Win32Error::SUCCESS => Ok(()),
        error => Err(to_uv(error)),
    };
    let get_text = || {
        let (mut luid, mut name) = (0, [0; NDIS_IF_MAX_STRING_SIZE + 1]);
        check(ConvertInterfaceIndexToLuid(index, &mut luid))?;
        // SAFETY: it writes at most `name.len()` units.
        check(unsafe { ConvertInterfaceLuidToNameW(&luid, name.as_mut_ptr(), name.len()) })?;
        let len = strings::index_of_scalar(&name, 0).unwrap_or(name.len());
        Ok(wtf16_to_wtf8(&name[..len]))
    };
    // SAFETY: fn contract.
    unsafe { fill_buffer(buffer, size, get_text) }
}

/// SAFETY: same as [`fill_buffer`].
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_if_indextoiid(
    index: c_uint,
    buffer: *mut c_char,
    size: Option<&mut usize>,
) -> c_int {
    let get_text = || Ok(index.cast_signed().to_string().into_bytes());
    // SAFETY: fn contract.
    unsafe { fill_buffer(buffer, size, get_text) }
}

#[unsafe(no_mangle)]
extern "C" fn uv_guess_handle(fd: c_int) -> c_uint {
    const UV_UNKNOWN_HANDLE: c_uint = 0;
    const UV_NAMED_PIPE: c_uint = 7;
    const UV_TTY: c_uint = 14;
    const UV_FILE: c_uint = 17;
    match windows::guess_handle(bun_core::Fd::from_crt(fd)) {
        HandleKind::File => UV_FILE,
        HandleKind::Pipe => UV_NAMED_PIPE,
        HandleKind::Tty => UV_TTY,
        HandleKind::Unknown => UV_UNKNOWN_HANDLE,
    }
}

#[unsafe(no_mangle)]
extern "C" fn uv_os_getpid() -> c_int {
    windows::GetCurrentProcessId().cast_signed()
}

#[unsafe(no_mangle)]
extern "C" fn uv_os_getppid() -> c_int {
    windows::parent_process_id().map_or(-1, u32::cast_signed)
}

/// Same clock as `uv_now`.
#[unsafe(no_mangle)]
extern "C" fn uv_hrtime() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ns()
}

/// An addon links its own C runtime, whose fd table is not the one that JS uses.
#[unsafe(no_mangle)]
extern "C" fn uv_get_osfhandle(fd: c_int) -> HANDLE {
    bun_core::Fd::from_crt(fd).native()
}

/// The returned fd owns `handle`. Returns -1 on failure.
#[unsafe(no_mangle)]
extern "C" fn uv_open_osfhandle(handle: HANDLE) -> c_int {
    windows::open_osfhandle(handle)
}

#[unsafe(no_mangle)]
extern "C" fn uv_translate_sys_error(code: c_int) -> c_int {
    bun_errno::uv_translate_sys_error(code)
}
