//! Platform specific APIs for Windows
//!
//! If an API can be implemented on multiple platforms,
//! it does not belong in this namespace.

#![cfg(windows)]
#![allow(non_snake_case, non_camel_case_types)]

use core::ffi::{c_int, c_void};
use core::mem::{MaybeUninit, size_of};
use core::ptr;
use std::os::windows::io::{
    AsHandle, AsRawHandle as _, BorrowedHandle, FromRawHandle as _, HandleOrInvalid, HandleOrNull,
    IntoRawHandle as _, OwnedHandle,
};

use bun_core::{WStr, WStrRef, w};
use bun_paths::OSPath;
use bun_windows_sys as win32;
use bun_windows_sys as windows;
use bun_windows_sys::externs;

use crate as bun_sys;
use crate::{E, Fd, MaybeExt, NtCreateFileOptions, SystemErrno};

pub use bun_windows_sys::CONTEXT;
pub use bun_windows_sys::externs::SetFilePointerEx;
pub use bun_windows_sys::kernel32::GetLastError;
pub use bun_windows_sys::ntdll;
pub use bun_windows_sys::ws2_32;

/// Re-exports the tier-0 `bun_windows_sys::kernel32`
/// surface and layers the additional externs higher-tier crates reach for
/// (`ReadDirectoryChangesW`, IOCP, SRW locks, `CreateProcessW`, …). Declared
/// locally so adding an extern doesn't require touching `bun_windows_sys`.
pub mod kernel32 {
    use super::{
        BOOL, BOOLEAN, CONDITION_VARIABLE, COORD, DWORD, FileNotifyChangeFilter, HANDLE, HPCON,
        HRESULT, IO_COUNTERS, LPCWSTR, LPOVERLAPPED, LPOVERLAPPED_COMPLETION_ROUTINE, OVERLAPPED,
        SRWLOCK, STARTUPINFOW, SYSTEMTIME, ULONG, ULONG_PTR, WStrRef,
    };
    pub use bun_windows_sys::externs::{GetConsoleMode, GetExitCodeProcess};
    pub use bun_windows_sys::kernel32::*;
    use core::ffi::c_void;
    use std::os::windows::io::{BorrowedHandle, HandleOrInvalid, HandleOrNull};

    /// A pointer that can only be null.
    pub type Null = Option<&'static core::convert::Infallible>;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        // ── IOCP / async directory watching ──
        /// Whoever waits on `ExistingCompletionPort` gets the requests on `FileHandle` from then on.
        pub(super) fn CreateIoCompletionPort(
            FileHandle: HANDLE,
            ExistingCompletionPort: HANDLE,
            CompletionKey: ULONG_PTR,
            NumberOfConcurrentThreads: DWORD,
        ) -> HANDLE;
        pub fn GetQueuedCompletionStatus(
            CompletionPort: HANDLE,
            lpNumberOfBytesTransferred: *mut DWORD,
            lpCompletionKey: *mut ULONG_PTR,
            lpOverlapped: *mut *mut OVERLAPPED,
            dwMilliseconds: DWORD,
        ) -> BOOL;
        pub fn PostQueuedCompletionStatus(
            CompletionPort: HANDLE,
            dwNumberOfBytesTransferred: DWORD,
            dwCompletionKey: ULONG_PTR,
            lpOverlapped: LPOVERLAPPED,
        ) -> BOOL;
        pub fn CancelIoEx(hFile: HANDLE, lpOverlapped: LPOVERLAPPED) -> BOOL;
        pub fn ReadDirectoryChangesW(
            hDirectory: HANDLE,
            lpBuffer: *mut c_void,
            nBufferLength: DWORD,
            bWatchSubtree: BOOL,
            dwNotifyFilter: FileNotifyChangeFilter,
            lpBytesReturned: *mut DWORD,
            lpOverlapped: LPOVERLAPPED,
            lpCompletionRoutine: LPOVERLAPPED_COMPLETION_ROUTINE,
        ) -> BOOL;

        pub(super) safe fn CreateEventW(
            lpEventAttributes: Null,
            bManualReset: BOOL,
            bInitialState: BOOL,
            lpName: Null,
        ) -> HandleOrNull;
        pub(super) safe fn CreateJobObjectA(lpJobAttributes: Null, lpName: Null) -> HandleOrNull;
        pub(super) safe fn AssignProcessToJobObject(
            hJob: BorrowedHandle<'_>,
            hProcess: HANDLE,
        ) -> BOOL;
        pub(super) safe fn IsProcessInJob(
            hProcess: BorrowedHandle<'_>,
            hJob: BorrowedHandle<'_>,
            result: &mut BOOL,
        ) -> BOOL;
        pub(super) safe fn OpenProcess(
            dwDesiredAccess: DWORD,
            bInheritHandle: BOOL,
            dwProcessId: DWORD,
        ) -> HandleOrNull;
        pub(super) safe fn CreatePseudoConsole(
            size: COORD,
            hInput: BorrowedHandle<'_>,
            hOutput: BorrowedHandle<'_>,
            dwFlags: DWORD,
            phPC: &mut HPCON,
        ) -> HRESULT;

        // ── names ──
        pub(super) safe fn MoveFileExW(
            lpExistingFileName: WStrRef<'_>,
            lpNewFileName: WStrRef<'_>,
            dwFlags: DWORD,
        ) -> BOOL;
        pub(super) safe fn GetFileAttributesW(lpFileName: WStrRef<'_>) -> DWORD;
        pub(super) safe fn SetFileAttributesW(
            lpFileName: WStrRef<'_>,
            dwFileAttributes: DWORD,
        ) -> BOOL;
        pub(crate) safe fn SetCurrentDirectoryW(lpPathName: WStrRef<'_>) -> BOOL;
        pub(super) safe fn DeleteFileW(lpFileName: WStrRef<'_>) -> BOOL;
        pub(super) safe fn CreateSymbolicLinkW(
            lpSymlinkFileName: WStrRef<'_>,
            lpTargetFileName: WStrRef<'_>,
            dwFlags: DWORD,
        ) -> BOOLEAN;
        pub(super) safe fn CreateHardLinkW(
            newFileName: WStrRef<'_>,
            existingFileName: WStrRef<'_>,
            securityAttributes: Null,
        ) -> BOOL;
        pub(super) safe fn CreateDirectoryExW(
            lpTemplateDirectory: WStrRef<'_>,
            lpNewDirectory: WStrRef<'_>,
            lpSecurityAttributes: Null,
        ) -> BOOL;
        pub(super) safe fn CreateNamedPipeW(
            lpName: WStrRef<'_>,
            dwOpenMode: DWORD,
            dwPipeMode: DWORD,
            nMaxInstances: DWORD,
            nOutBufferSize: DWORD,
            nInBufferSize: DWORD,
            nDefaultTimeOut: DWORD,
            lpSecurityAttributes: Null,
        ) -> HandleOrInvalid;
        pub(super) safe fn SetEnvironmentVariableW(
            lpName: WStrRef<'_>,
            lpValue: Option<WStrRef<'_>>,
        ) -> BOOL;

        /// `lpOverlapped` may be null for a handle opened without `FILE_FLAG_OVERLAPPED`.
        pub fn DeviceIoControl(
            hDevice: HANDLE,
            dwIoControlCode: DWORD,
            lpInBuffer: *mut c_void,
            nInBufferSize: DWORD,
            lpOutBuffer: *mut c_void,
            nOutBufferSize: DWORD,
            lpBytesReturned: *mut DWORD,
            lpOverlapped: LPOVERLAPPED,
        ) -> BOOL;

        // ── SRW locks / condition variables (`bun_threading` windows arm) ──
        pub fn ReleaseSRWLockExclusive(SRWLock: *mut SRWLOCK);
        pub fn SleepConditionVariableSRW(
            ConditionVariable: *mut CONDITION_VARIABLE,
            SRWLock: *mut SRWLOCK,
            dwMilliseconds: DWORD,
            Flags: ULONG,
        ) -> BOOL;

        pub safe fn GetLocalTime(lpSystemTime: &mut SYSTEMTIME);
        pub(super) safe fn SetHandleInformation(
            hObject: HANDLE,
            dwMask: DWORD,
            dwFlags: DWORD,
        ) -> BOOL;
        pub(super) fn GetFullPathNameW(
            lpFileName: LPCWSTR,
            nBufferLength: DWORD,
            lpBuffer: *mut u16,
            lpFilePart: *mut *mut u16,
        ) -> DWORD;
        pub(super) fn GetShortPathNameW(
            lpszLongPath: LPCWSTR,
            lpszShortPath: *mut u16,
            cchBuffer: DWORD,
        ) -> DWORD;
        pub(super) fn GetLongPathNameW(
            lpszShortPath: LPCWSTR,
            lpszLongPath: *mut u16,
            cchBuffer: DWORD,
        ) -> DWORD;
        pub safe fn Sleep(dwMilliseconds: DWORD);
        pub(super) safe fn SetEvent(hEvent: HANDLE) -> BOOL;
        pub(super) fn WaitForMultipleObjects(
            nCount: DWORD,
            lpHandles: *const HANDLE,
            bWaitAll: BOOL,
            dwMilliseconds: DWORD,
        ) -> DWORD;
        pub(super) safe fn GetStartupInfoW(lpStartupInfo: &mut STARTUPINFOW);
        pub(super) safe fn SetErrorMode(uMode: u32) -> u32;
        pub(super) safe fn GetProcessIoCounters(
            hProcess: HANDLE,
            lpIoCounters: &mut IO_COUNTERS,
        ) -> BOOL;
    }
}

pub use bun_windows_sys::BOOL;
pub use bun_windows_sys::BOOLEAN;
pub use bun_windows_sys::CHAR;
pub use bun_windows_sys::DWORD;
pub use bun_windows_sys::LPVOID;
pub use bun_windows_sys::PATH_MAX_WIDE;
pub use bun_windows_sys::WORD;

pub use bun_windows_sys::COORD;
pub use bun_windows_sys::FALSE;
pub use bun_windows_sys::FILE_BEGIN;
pub use bun_windows_sys::FILE_END;
pub use bun_windows_sys::FILE_OPEN;
pub use bun_windows_sys::INVALID_HANDLE_VALUE;
pub use bun_windows_sys::LARGE_INTEGER;
pub use bun_windows_sys::LPCVOID;
pub use bun_windows_sys::LPCWSTR;
pub use bun_windows_sys::LPSTR;
pub use bun_windows_sys::LPWSTR;
pub use bun_windows_sys::NT_ERROR;
pub use bun_windows_sys::NT_SUCCESS;
pub use bun_windows_sys::NTSTATUS;
pub use bun_windows_sys::TRUE;
pub use bun_windows_sys::UINT;
pub use bun_windows_sys::ULONG;
pub use bun_windows_sys::UNICODE_STRING;
pub use bun_windows_sys::WCHAR;
/// `STARTF_USESTDHANDLES` (winbase.h).
pub use bun_windows_sys::externs::STARTF_USESTDHANDLES;
/// `ENABLE_VIRTUAL_TERMINAL_PROCESSING` (consoleapi.h).
pub const ENABLE_VIRTUAL_TERMINAL_PROCESSING: DWORD = 0x0004;
pub const MOVEFILE_COPY_ALLOWED: DWORD = 0x2;
pub const MOVEFILE_REPLACE_EXISTING: DWORD = 0x1;
pub const MOVEFILE_WRITE_THROUGH: DWORD = 0x8;
/// `FSCTL_SET_SPARSE` (winioctl.h).
pub const FSCTL_SET_SPARSE: DWORD = 0x0009_00C4;
pub use bun_windows_sys::FILETIME;

pub use bun_core::windows_sys::STD_ERROR_HANDLE;
pub use bun_windows_sys::DUPLICATE_SAME_ACCESS;
pub use bun_windows_sys::FILE_ALL_INFORMATION;
pub use bun_windows_sys::FILE_ATTRIBUTE_DIRECTORY;
pub use bun_windows_sys::FILE_ATTRIBUTE_HIDDEN;
pub use bun_windows_sys::FILE_ATTRIBUTE_NORMAL;
pub use bun_windows_sys::FILE_ATTRIBUTE_READONLY;
pub use bun_windows_sys::FILE_ATTRIBUTE_REPARSE_POINT;
pub use bun_windows_sys::FILE_ATTRIBUTE_TEMPORARY;
pub use bun_windows_sys::FILE_BASIC_INFORMATION;
pub use bun_windows_sys::FILE_DEVICE_CONSOLE;
pub use bun_windows_sys::FILE_DEVICE_NAMED_PIPE;
pub use bun_windows_sys::FILE_DEVICE_NULL;
pub use bun_windows_sys::FILE_DIRECTORY_FILE;
pub use bun_windows_sys::FILE_FS_DEVICE_INFORMATION;
pub use bun_windows_sys::FILE_FS_VOLUME_INFORMATION;
pub use bun_windows_sys::FILE_INFO_BY_HANDLE_CLASS;
pub use bun_windows_sys::FILE_INFORMATION_CLASS;
pub use bun_windows_sys::FILE_NON_DIRECTORY_FILE;
pub use bun_windows_sys::FILE_OPEN_REPARSE_POINT;
pub use bun_windows_sys::FILE_SHARE_DELETE;
pub use bun_windows_sys::FILE_SHARE_READ;
pub use bun_windows_sys::FILE_SHARE_WRITE;
pub use bun_windows_sys::FILE_SYNCHRONOUS_IO_NONALERT;
pub use bun_windows_sys::FS_INFORMATION_CLASS;
pub use bun_windows_sys::IO_STATUS_BLOCK;
pub use bun_windows_sys::OBJECT_ATTRIBUTES;
pub use bun_windows_sys::STANDARD_RIGHTS_READ;
pub use bun_windows_sys::advapi32;
pub use bun_windows_sys::kernel32::SetConsoleCtrlHandler;
pub use bun_windows_sys::user32;
pub use bun_windows_sys::{CONSOLE_SCREEN_BUFFER_INFO, SMALL_RECT};
pub use bun_windows_sys::{CTRL_BREAK_EVENT, CTRL_C_EVENT, CTRL_CLOSE_EVENT};
pub use bun_windows_sys::{DELETE, GENERIC_READ, GENERIC_WRITE, SYNCHRONIZE};
pub use bun_windows_sys::{
    FILE_FLAG_OVERLAPPED, SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE,
    SYMBOLIC_LINK_FLAG_DIRECTORY,
};
pub use bun_windows_sys::{FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_READ_EA, FILE_TRAVERSE};

const INVALID_FILE_ATTRIBUTES: u32 = u32::MAX;

pub(crate) const LONG_PATH_PREFIX: [u16; 4] =
    [b'\\' as u16, b'\\' as u16, b'?' as u16, b'\\' as u16];

pub(crate) const NT_OBJECT_PREFIX_U8: [u8; 4] = *b"\\??\\";

pub use bun_paths::PathBuffer;
pub use bun_paths::WPathBuffer;

pub use bun_windows_sys::HANDLE;
pub use bun_windows_sys::HMODULE;

// ──────────────────────────────────────────────────────────────────────────
// Additional Win32 typedefs / constants surfaced for `bun_watcher`,
// `bun_crash_handler`, `bun_threading`, `bun_install`.
// ──────────────────────────────────────────────────────────────────────────

pub use bun_windows_sys::ULONG_PTR;
/// `HRESULT` — 32-bit signed result code.
pub type HRESULT = i32;
/// `WaitForSingleObject` infinite timeout sentinel.
pub const INFINITE: DWORD = 0xFFFF_FFFF;
pub use externs::WAIT_OBJECT_0;

// ── SRWLOCK / CONDITION_VARIABLE (`bun_threading` windows arm) ────────────
// Win32 defines both as `struct { PVOID Ptr; }`; static-init is all-zero
// (`SRWLOCK_INIT` / `CONDITION_VARIABLE_INIT`).
#[repr(transparent)]
pub struct SRWLOCK {
    ptr: *mut c_void,
}
pub const SRWLOCK_INIT: SRWLOCK = SRWLOCK {
    ptr: ptr::null_mut(),
};
impl Default for SRWLOCK {
    fn default() -> Self {
        SRWLOCK_INIT
    }
}

#[repr(transparent)]
pub struct CONDITION_VARIABLE {
    ptr: *mut c_void,
}
pub const CONDITION_VARIABLE_INIT: CONDITION_VARIABLE = CONDITION_VARIABLE {
    ptr: ptr::null_mut(),
};
impl Default for CONDITION_VARIABLE {
    fn default() -> Self {
        CONDITION_VARIABLE_INIT
    }
}

// `ntdll` is re-exported from `bun_windows_sys` above; the futex primitives
// (`RtlWaitOnAddress` / `RtlWakeAddress*`) live there so this crate doesn't
// shadow the canonical module.

#[repr(C)]
#[derive(Default)]
pub struct SYSTEMTIME {
    pub wYear: WORD,
    pub wMonth: WORD,
    wDayOfWeek: WORD,
    pub wDay: WORD,
    pub wHour: WORD,
    pub wMinute: WORD,
    pub wSecond: WORD,
    wMilliseconds: WORD,
}

// `NtCreateFile` access masks / create-options not yet in `bun_windows_sys`.
pub const FILE_LIST_DIRECTORY: ULONG = 0x0001;
pub const FILE_OPEN_FOR_BACKUP_INTENT: ULONG = 0x0000_4000;

// `ReadDirectoryChangesW` action codes (`winnt.h`).
pub const FILE_ACTION_ADDED: DWORD = 0x0000_0001;
pub const FILE_ACTION_REMOVED: DWORD = 0x0000_0002;
pub const FILE_ACTION_MODIFIED: DWORD = 0x0000_0003;
pub const FILE_ACTION_RENAMED_OLD_NAME: DWORD = 0x0000_0004;
pub const FILE_ACTION_RENAMED_NEW_NAME: DWORD = 0x0000_0005;

bitflags::bitflags! {
    /// `dwNotifyFilter` flags for
    /// `ReadDirectoryChangesW` (`winnt.h` `FILE_NOTIFY_CHANGE_*`).
    ///
    /// `#[repr(transparent)]` is required: this newtype is passed by value
    /// across the `extern "system"` boundary as the `dwNotifyFilter: DWORD`
    /// parameter of `ReadDirectoryChangesW`. bitflags 2.x does NOT add a repr
    /// automatically; without it the struct has Rust's default (unspecified)
    /// layout and is improper_ctypes / UB at the FFI boundary.
    #[repr(transparent)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct FileNotifyChangeFilter: DWORD {
        const FILE_NAME   = 0x0000_0001;
        const DIR_NAME    = 0x0000_0002;
        const ATTRIBUTES  = 0x0000_0004;
        const SIZE        = 0x0000_0008;
        const LAST_WRITE  = 0x0000_0010;
        const LAST_ACCESS = 0x0000_0020;
        const CREATION    = 0x0000_0040;
        const SECURITY    = 0x0000_0100;
    }
}

/// `FILE_NOTIFY_INFORMATION` (`winnt.h`) — variable-length record returned
/// by `ReadDirectoryChangesW`. `FileName` is a flexible array; declared as
/// `[WCHAR; 1]` to match the C layout (read past it via `FileNameLength`).
#[repr(C)]
pub struct FILE_NOTIFY_INFORMATION {
    pub NextEntryOffset: DWORD,
    pub Action: DWORD,
    pub FileNameLength: DWORD,
    pub FileName: [WCHAR; 1],
}

pub use bun_windows_sys::OVERLAPPED;
pub type LPOVERLAPPED = *mut OVERLAPPED;
pub type LPOVERLAPPED_COMPLETION_ROUTINE =
    Option<unsafe extern "system" fn(DWORD, DWORD, *mut OVERLAPPED)>;

pub use bun_windows_sys::{PROCESS_INFORMATION, STARTUPINFOEXW, STARTUPINFOW};

/// A new port for the requests on `file_handle`.
pub fn CreateIoCompletionPort(
    file_handle: HANDLE,
    completion_key: ULONG_PTR,
    concurrent_threads: DWORD,
) -> core::result::Result<OwnedHandle, bun_errno::SystemErrno> {
    // SAFETY: nobody waits on the port yet; the result is a new handle or null.
    let h = unsafe {
        HandleOrNull::from_raw_handle(kernel32::CreateIoCompletionPort(
            file_handle,
            ptr::null_mut(),
            completion_key,
            concurrent_threads,
        ))
    };
    OwnedHandle::try_from(h).map_err(|_| bun_errno::SystemErrno::EIO)
}

pub use bun_windows_sys::externs::BY_HANDLE_FILE_INFORMATION;
pub use bun_windows_sys::externs::FILE_FLAG_BACKUP_SEMANTICS;
pub use bun_windows_sys::externs::OPEN_EXISTING;

/// `Err(GetLastError())` if `rc` is `FALSE`.
fn check(rc: BOOL) -> Result<(), Win32Error> {
    if rc == FALSE {
        return Err(Win32Error::get());
    }
    Ok(())
}

/// For calls that return the length written, 0 on failure, or the size needed if `capacity` is too small.
fn check_len(rc: DWORD, capacity: usize) -> Result<usize, Win32Error> {
    match rc as usize {
        0 => Err(Win32Error::get()),
        len if len >= capacity => Err(Win32Error::FILENAME_EXCED_RANGE),
        len => Ok(len),
    }
}

/// For the same calls as `check_len`: grows the buffer until the result fits. An empty result is not an error.
fn fill_utf16_buf(mut call: impl FnMut(&mut [u16]) -> usize) -> Result<Vec<u16>, Win32Error> {
    let mut buffer = vec![0; 256];
    loop {
        kernel32::SetLastError(0);
        let len = call(&mut buffer);
        if len == 0 && Win32Error::get() != Win32Error::SUCCESS {
            return Err(Win32Error::get());
        }
        if len < buffer.len() {
            buffer.truncate(len);
            return Ok(buffer);
        }
        buffer.resize(len + 1, 0);
    }
}

pub fn get_full_path_name(path: &WStr) -> Result<Vec<u16>, Win32Error> {
    fill_utf16_buf(|buffer| {
        let len = buffer.len() as DWORD;
        let buffer = buffer.as_mut_ptr();
        // SAFETY: `path` is NUL-terminated; it writes at most `len` units.
        unsafe { kernel32::GetFullPathNameW(path.as_ptr(), len, buffer, ptr::null_mut()) as usize }
    })
}

pub fn get_short_path_name(path: &WStr) -> Result<Vec<u16>, Win32Error> {
    fill_utf16_buf(|buffer| {
        let len = buffer.len() as DWORD;
        let buffer = buffer.as_mut_ptr();
        // SAFETY: `path` is NUL-terminated; it writes at most `len` units.
        unsafe { kernel32::GetShortPathNameW(path.as_ptr(), buffer, len) as usize }
    })
}

pub fn get_long_path_name(path: &WStr) -> Result<Vec<u16>, Win32Error> {
    fill_utf16_buf(|buffer| {
        let len = buffer.len() as DWORD;
        let buffer = buffer.as_mut_ptr();
        // SAFETY: `path` is NUL-terminated; it writes at most `len` units.
        unsafe { kernel32::GetLongPathNameW(path.as_ptr(), buffer, len) as usize }
    })
}

/// The case mapping that Windows uses to compare file names and environment variable names.
fn to_upper(unit: u16) -> u16 {
    #[link(name = "ntdll")]
    unsafe extern "system" {
        safe fn RtlUpcaseUnicodeChar(SourceCharacter: u16) -> u16;
    }
    match u8::try_from(unit) {
        Ok(byte) if byte.is_ascii() => byte.to_ascii_uppercase().into(),
        _ => RtlUpcaseUnicodeChar(unit),
    }
}

pub fn eq_ignore_case(a: &[u16], b: &[u16]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(&a, &b)| to_upper(a) == to_upper(b))
}

/// kernel32 can report a path that is too long as missing.
fn path_ref(path: &WStr) -> Result<WStrRef<'_>, Win32Error> {
    if path.len() >= bun_paths::PATH_MAX_WIDE {
        return Err(Win32Error::FILENAME_EXCED_RANGE);
    }
    Ok(path.into())
}

/// Manual-reset, not signalled, and without a name.
pub fn CreateEventW() -> Result<OwnedHandle, Win32Error> {
    let event = kernel32::CreateEventW(None, TRUE, FALSE, None);
    OwnedHandle::try_from(event).map_err(|_| Win32Error::get())
}

pub fn set_event(event: &OwnedHandle) {
    kernel32::SetEvent(event.as_raw_handle());
}

pub fn wait_for_any(handles: &[BorrowedHandle<'_>]) {
    let count = handles.len() as DWORD;
    let handles = handles.as_ptr().cast();
    // SAFETY: a `BorrowedHandle` has the layout of a `HANDLE`.
    unsafe { kernel32::WaitForMultipleObjects(count, handles, FALSE, INFINITE) };
}

/// Includes -2, which the CRT stores for a standard descriptor that has no console.
pub fn is_invalid_handle(handle: HANDLE) -> bool {
    matches!(handle.addr() as isize, -2..=0)
}

/// The duplicate is not inheritable.
pub fn duplicate_handle(handle: HANDLE) -> Result<OwnedHandle, Win32Error> {
    duplicate_handle_impl(handle, FALSE)
}

pub fn duplicate_handle_inheritable(handle: HANDLE) -> Result<OwnedHandle, Win32Error> {
    duplicate_handle_impl(handle, TRUE)
}

fn duplicate_handle_impl(handle: HANDLE, is_inheritable: BOOL) -> Result<OwnedHandle, Win32Error> {
    if is_invalid_handle(handle) {
        return Err(Win32Error::INVALID_HANDLE);
    }
    let process = GetCurrentProcess();
    let mut target = ptr::null_mut();
    // SAFETY: an out-param that success fills with a new handle.
    unsafe {
        check(kernel32::DuplicateHandle(
            process,
            handle,
            process,
            &raw mut target,
            0,
            is_inheritable,
            DUPLICATE_SAME_ACCESS,
        ))?;
        Ok(OwnedHandle::from_raw_handle(target))
    }
}

pub fn CreateFileW(
    file_name: &WStr,
    desired_access: DWORD,
    share_mode: DWORD,
    creation_disposition: DWORD,
    flags_and_attributes: DWORD,
) -> Result<OwnedHandle, Win32Error> {
    // SAFETY: `file_name` is NUL-terminated; the result is a new handle or `INVALID_HANDLE_VALUE`.
    let handle = unsafe {
        HandleOrInvalid::from_raw_handle(externs::CreateFileW(
            path_ref(file_name)?.as_ptr(),
            desired_access,
            share_mode,
            ptr::null_mut(),
            creation_disposition,
            flags_and_attributes,
            ptr::null_mut(),
        ))
    };
    OwnedHandle::try_from(handle).map_err(|_| Win32Error::get())
}

pub fn MoveFileExW(from: &WStr, to: &WStr, flags: DWORD) -> Result<(), Win32Error> {
    check(kernel32::MoveFileExW(path_ref(from)?, path_ref(to)?, flags))
}

fn FlushFileBuffers(file: HANDLE) -> Result<(), Win32Error> {
    check(kernel32::FlushFileBuffers(file))
}

const HANDLE_FLAG_INHERIT: DWORD = 1;

pub fn make_inheritable(handle: HANDLE) -> Result<(), Win32Error> {
    check(kernel32::SetHandleInformation(
        handle,
        HANDLE_FLAG_INHERIT,
        HANDLE_FLAG_INHERIT,
    ))
}

/// For functions that older versions of Windows do not export.
///
/// SAFETY: `module` is never unloaded, and `F` is the type of its export `name`.
pub unsafe fn find_export<F>(module: &WStr, name: &core::ffi::CStr) -> Option<F> {
    const { assert!(size_of::<F>() == size_of::<*mut c_void>()) };
    // SAFETY: both names are NUL-terminated; fn contract.
    unsafe {
        let module = kernel32::GetModuleHandleW(module.as_ptr());
        let address = externs::GetProcAddress(module, name.as_ptr());
        (!address.is_null()).then(|| core::mem::transmute_copy(&address))
    }
}

/// SAFETY: `F` is the type of the export `name` of the system library `module`.
unsafe fn load_export<F>(module: &WStr, name: &core::ffi::CStr) -> Option<F> {
    const { assert!(size_of::<F>() == size_of::<*mut c_void>()) };
    const LOAD_LIBRARY_SEARCH_SYSTEM32: DWORD = 0x800;
    // SAFETY: `module` is NUL-terminated, and the reference that this adds is never released; fn contract.
    unsafe {
        let module = kernel32::LoadLibraryExW(
            module.as_ptr(),
            ptr::null_mut(),
            LOAD_LIBRARY_SEARCH_SYSTEM32,
        );
        let address =
            (!module.is_null()).then(|| externs::GetProcAddress(module, name.as_ptr()))?;
        (!address.is_null()).then(|| core::mem::transmute_copy(&address))
    }
}

/// `root_directory` is `None` if `object_name` is a full NT object name.
pub fn NtCreateFile(
    root_directory: Option<HANDLE>,
    object_name: &[u16],
    options: NtCreateFileOptions,
) -> Result<OwnedHandle, NTSTATUS> {
    let mut io: IO_STATUS_BLOCK = bun_core::ffi::zeroed();
    let mut handle: HANDLE = ptr::null_mut();
    let rc = nt::with_file_object_attributes(root_directory, object_name, |attributes| {
        // SAFETY: every pointer is null or valid for the call.
        unsafe {
            ntdll::NtCreateFile(
                &raw mut handle,
                options.access_mask,
                attributes,
                &raw mut io,
                ptr::null_mut(),
                options.attributes,
                options.sharing_mode,
                options.disposition,
                options.options,
                ptr::null_mut(),
                0,
            )
        }
    });
    if !NT_SUCCESS(rc) {
        return Err(rc);
    }
    let succeeded =
        rc == NTSTATUS::SUCCESS || Win32Error::from_nt_status(rc) == Win32Error::SUCCESS;
    // SAFETY: `NtCreateFile` did not fail, so this is a new handle or still null.
    match OwnedHandle::try_from(unsafe { HandleOrNull::from_raw_handle(handle) }) {
        Ok(handle) if succeeded => Ok(handle),
        _ => Err(rc),
    }
}

/// https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfileinformationbyhandle
pub fn GetFileInformationByHandle(file: HANDLE) -> Result<BY_HANDLE_FILE_INFORMATION, Win32Error> {
    let mut info: BY_HANDLE_FILE_INFORMATION = bun_core::ffi::zeroed();
    check(externs::GetFileInformationByHandle(file, &mut info))?;
    Ok(info)
}

pub fn GetFileAttributesW(file_name: &WStr) -> Result<DWORD, Win32Error> {
    let attributes = kernel32::GetFileAttributesW(path_ref(file_name)?);
    if attributes == INVALID_FILE_ATTRIBUTES {
        return Err(Win32Error::get());
    }
    Ok(attributes)
}

/// Returns the length written. `FILENAME_EXCED_RANGE` if `buf` is too small.
pub fn GetCurrentDirectoryW(buf: &mut [u16]) -> Result<usize, Win32Error> {
    // SAFETY: it writes at most `buf.len()` units.
    let rc = unsafe { externs::GetCurrentDirectoryW(buf.len() as DWORD, buf.as_mut_ptr()) };
    check_len(rc, buf.len())
}

/// Returns the length written. `FILENAME_EXCED_RANGE` if `buf` is too small.
pub fn GetSystemDirectoryW(buf: &mut [u16]) -> Result<usize, Win32Error> {
    // SAFETY: it writes at most `buf.len()` units.
    let rc = unsafe { externs::GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as DWORD) };
    check_len(rc, buf.len())
}

unsafe extern "system" {
    // safe: `HANDLE` is a by-value opaque; bad handle → FILE_TYPE_UNKNOWN +
    // GetLastError, no UB.
    #[link_name = "GetFileType"]
    safe fn GetFileType_raw(hFile: HANDLE) -> DWORD;
}

pub fn GetFileType(hFile: HANDLE) -> DWORD {
    let rc = GetFileType_raw(hFile);
    // `syslog!` self-gates on `env::IS_DEBUG` (see lib.rs); no extra feature
    // flag needed (there is no `debug_logs` feature in bun_sys).
    bun_sys::syslog!("GetFileType({:p}) = {}", hFile, rc);
    rc
}

/// `GetFileType` that reports a failed call as an error.
fn file_type(handle: HANDLE) -> Result<DWORD, Win32Error> {
    match (GetFileType_raw(handle), Win32Error::get()) {
        (FILE_TYPE_UNKNOWN, err) if err != Win32Error::SUCCESS => Err(err),
        (kind, _) => Ok(kind),
    }
}

/// https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfiletype#return-value
pub(crate) const FILE_TYPE_UNKNOWN: DWORD = 0x0000;
pub const FILE_TYPE_DISK: DWORD = 0x0001;
pub const FILE_TYPE_CHAR: DWORD = 0x0002;
pub const FILE_TYPE_PIPE: DWORD = 0x0003;
pub(crate) const FILE_TYPE_REMOTE: DWORD = 0x8000;

pub use bun_windows_sys::externs::RtlNtStatusToDosError;

pub use bun_windows_sys::externs::SaferiIsExecutableFileType;

/// Codes from <https://docs.microsoft.com/en-us/openspecs/windows_protocols/ms-erref/18d8fbe8-a967-4f1c-ae50-99ca8e491d2d>.
/// Canonical newtype lives in `bun_windows_sys` (tier-0); re-exported here so
/// `bun_sys::windows::Win32Error` and `bun_errno::Win32Error` are one nominal
/// type.
pub use bun_windows_sys::Win32Error;

/// `to_e()` / `to_node_errno()` — extension trait from `bun_errno` (the
/// `SystemErrno` mapping table is a higher-tier concern than the tier-0
/// newtype).
pub use bun_errno::Win32ErrorExt;

/// This process's access token, opened for `TOKEN_QUERY`.
pub(crate) fn process_token() -> Option<OwnedHandle> {
    let mut token: HANDLE = ptr::null_mut();
    // SAFETY: this process's pseudo-handle, and an out-param that success fills with a new handle.
    unsafe {
        (win32::OpenProcessToken(
            win32::GetCurrentProcess(),
            win32::TOKEN_QUERY,
            &raw mut token,
        ) != 0)
            .then(|| OwnedHandle::from_raw_handle(token))
    }
}

/// True when the process token is a Windows AppContainer (lowbox) token.
/// Cached for the process lifetime; the token's AppContainer bit is immutable.
pub fn is_app_container() -> bool {
    static CACHE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CACHE.get_or_init(|| {
        let Some(token) = process_token() else {
            return false;
        };
        let mut is_ac: win32::DWORD = 0;
        let mut ret_len: win32::DWORD = 0;
        // SAFETY: `token` is open; the buffer is writable for the length given.
        let ok = unsafe {
            win32::GetTokenInformation(
                token.as_raw_handle(),
                win32::TOKEN_IS_APP_CONTAINER,
                (&raw mut is_ac).cast(),
                size_of::<win32::DWORD>() as win32::DWORD,
                &mut ret_len,
            )
        };
        ok != 0 && is_ac != 0
    })
}

pub fn CreateHardLinkW(new_file_name: &WStr, existing_file_name: &WStr) -> Result<(), Win32Error> {
    let (link, existing) = (path_ref(new_file_name)?, path_ref(existing_file_name)?);
    let result = check(kernel32::CreateHardLinkW(link, existing, None));
    bun_sys::syslog!(
        "CreateHardLinkW({}, {}) = {}",
        bun_core::fmt::utf16(new_file_name),
        bun_core::fmt::utf16(existing_file_name),
        result.err().unwrap_or(Win32Error::SUCCESS).0,
    );
    result
}

/// Calls `CopyFileW`. kernel32 reads the code unit before an empty destination
/// name, so an empty `dest` is replaced with a pointer to the second of two NULs.
pub fn CopyFileW(source: &WStr, dest: &WStr, fail_if_exists: bool) -> Result<(), Win32Error> {
    static EMPTY_DEST: [u16; 2] = [0, 0];
    let dest = match dest.first() {
        None | Some(0) => EMPTY_DEST[1..].as_ptr(),
        Some(_) => path_ref(dest)?.as_ptr(),
    };
    // SAFETY: both are NUL-terminated.
    check(unsafe { externs::CopyFileW(path_ref(source)?.as_ptr(), dest, fail_if_exists.into()) })
}

/// `bun.windows.Error` — alias for `Win32Error`.
pub type Error = Win32Error;

/// `bun.windows.translateNTStatusToErrno` — thin wrapper over the canonical
/// table in `bun_errno::windows::translate_ntstatus_to_errno`. This crate only
/// adds the debug-build `Output::debug_warn` diagnostics (which `bun_errno`
/// cannot emit without an upward dep).
pub fn translate_nt_status_to_errno(err: NTSTATUS) -> E {
    // Both `NTSTATUS` newtypes are `#[repr(transparent)] (pub u32)`; round-trip
    // via the raw value so the lower-tier crate owns the only mapping table.
    let e = bun_errno::windows::translate_ntstatus_to_errno(bun_errno::windows::NTSTATUS(err.0));
    #[cfg(debug_assertions)]
    {
        use bun_windows_sys::ntstatus::{OBJECT_NAME_INVALID, SHARING_VIOLATION};
        match err {
            SHARING_VIOLATION => bun_core::debug_warn!(
                "Received SHARING_VIOLATION, indicates file handle should've been opened with FILE_SHARE_DELETE",
            ),
            OBJECT_NAME_INVALID => bun_core::debug_warn!(
                "Received OBJECT_NAME_INVALID, indicates a file path conversion issue.",
            ),
            t if e == E::EUNKNOWN => bun_core::debug_warn!(
                "Called translateNTStatusToErrno with {:?} which does not have a mapping to errno.",
                t
            ),
            _ => {}
        }
    }
    e
}

pub fn GetHostNameW(buf: &mut [u16]) -> Option<&[u16]> {
    externs::ws2_32::ensure_started();
    // SAFETY: it writes at most `buf.len()` units.
    if unsafe { externs::GetHostNameW(buf.as_mut_ptr(), buf.len() as c_int) } != 0 {
        return None;
    }
    let len = bun_core::strings::index_of_scalar(buf, 0).unwrap_or(buf.len());
    Some(&buf[..len])
}

/// Returns the length written. `FILENAME_EXCED_RANGE` if `buf` is too small.
pub fn GetTempPathW(buf: &mut [u16]) -> Result<usize, Win32Error> {
    // SAFETY: it writes at most `buf.len()` units.
    let rc = unsafe { externs::GetTempPathW(buf.len() as DWORD, buf.as_mut_ptr()) };
    check_len(rc, buf.len())
}

/// `GetCurrentProcessId` (processthreadsapi.h) — current PID. Safe wrapper:
/// the underlying call has no preconditions and never fails.
#[inline]
pub fn GetCurrentProcessId() -> DWORD {
    unsafe extern "system" {
        // No preconditions; reads thread-local kernel state.
        safe fn GetCurrentProcessId() -> DWORD;
    }
    GetCurrentProcessId()
}

pub use bun_windows_sys::{PEB, RTL_USER_PROCESS_PARAMETERS, TEB, teb};

pub fn AssignProcessToJobObject(job: &impl AsHandle, process: HANDLE) -> Result<(), Win32Error> {
    check(kernel32::AssignProcessToJobObject(job.as_handle(), process))
}

pub use bun_windows_sys::externs::GetCurrentProcess;

/// The id that the creator of this process had.
pub fn parent_process_id() -> Option<DWORD> {
    use externs::{PROCESS_BASIC_INFORMATION, ProcessBasicInformation};
    let mut info = MaybeUninit::<PROCESS_BASIC_INFORMATION>::zeroed();
    // SAFETY: it writes at most the size given, and any bytes are a valid `info`.
    unsafe {
        let rc = ntdll::NtQueryInformationProcess(
            GetCurrentProcess(),
            ProcessBasicInformation,
            info.as_mut_ptr().cast(),
            size_of_val(&info) as ULONG,
            ptr::null_mut(),
        );
        NT_SUCCESS(rc).then(|| info.assume_init().InheritedFromUniqueProcessId as DWORD)
    }
}

/// `None` if the process was created after the current one.
pub fn open_parent_process(pid: DWORD) -> Option<OwnedHandle> {
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, pid).ok()?;
    let is_older_by = |query: fn(HANDLE) -> Option<u64>| {
        Some(query(process.as_raw_handle())? <= query(GetCurrentProcess())?)
    };
    let is_older = is_older_by(process_sequence_number)
        .or_else(|| is_older_by(|process| Some(GetProcessTimes(process).ok()?.creation)))?;
    is_older.then_some(process)
}

/// Unlike the creation time, it does not follow the system clock. `None` on Wine.
fn process_sequence_number(process: HANDLE) -> Option<u64> {
    const PROCESS_SEQUENCE_NUMBER: ULONG = 92;
    let mut number = 0u64;
    // SAFETY: `number` is writable for the size passed.
    let status = unsafe {
        ntdll::NtQueryInformationProcess(
            process,
            PROCESS_SEQUENCE_NUMBER,
            (&raw mut number).cast(),
            size_of_val(&number) as ULONG,
            ptr::null_mut(),
        )
    };
    NT_SUCCESS(status).then_some(number)
}

/// A thread of the system's pool calls `callback` once. `object` stays open for that.
pub fn call_when_signaled(
    object: OwnedHandle,
    callback: extern "system" fn(LPVOID, BOOLEAN),
) -> Result<(), Win32Error> {
    let mut wait = ptr::null_mut();
    // SAFETY: it writes `wait`, and only passes the context on.
    check(unsafe {
        externs::RegisterWaitForSingleObject(
            &raw mut wait,
            object.as_raw_handle(),
            callback,
            ptr::null_mut(),
            INFINITE,
            externs::WT_EXECUTEONLYONCE,
        )
    })?;
    let _ = object.into_raw_handle();
    Ok(())
}

/// `lpReserved2`, in which a parent describes its file descriptors to the C runtime of its child.
pub fn inherited_descriptors() -> &'static [u8] {
    let mut info: STARTUPINFOW = bun_core::ffi::zeroed();
    kernel32::GetStartupInfoW(&mut info);
    if info.lpReserved2.is_null() {
        return &[];
    }
    // SAFETY: the block is part of the parameters of this process, which are never freed.
    unsafe { core::slice::from_raw_parts(info.lpReserved2, info.cbReserved2.into()) }
}

/// Does not wait for the process, which inherits handles. Panics unless `command_line` ends with a NUL.
pub fn start_process(command_line: &mut [u16]) -> Result<(), Win32Error> {
    assert!(command_line.last() == Some(&0));
    let mut startup_info: STARTUPINFOW = bun_core::ffi::zeroed();
    startup_info.cb = size_of_val(&startup_info) as DWORD;
    let mut process: PROCESS_INFORMATION = bun_core::ffi::zeroed();
    // SAFETY: `command_line` is NUL-terminated and writable. On success both handles are new.
    unsafe {
        check(kernel32::CreateProcessW(
            ptr::null(),
            command_line.as_mut_ptr(),
            ptr::null_mut(),
            ptr::null_mut(),
            TRUE,
            0,
            ptr::null_mut(),
            ptr::null(),
            &raw mut startup_info,
            &raw mut process,
        ))?;
        externs::CloseHandle(process.hProcess);
        externs::CloseHandle(process.hThread);
    }
    Ok(())
}

/// The C runtime calls `handler` on the thread that calls `abort()`, once it has put the default back.
pub fn set_abort_handler(handler: Option<extern "C" fn(c_int)>) {
    let handler = handler.map_or(libc::SIG_DFL, |handler| handler as usize);
    // SAFETY: `handler` has the type that it calls.
    unsafe { libc::signal(libc::SIGABRT, handler) };
}

// Job Object structures + JOBOBJECTINFOCLASS consts — canonical definitions
// live in bun_windows_sys::externs. Do NOT re-declare here.
pub use bun_windows_sys::externs::{
    IO_COUNTERS, JOBOBJECT_ASSOCIATE_COMPLETION_PORT, JOBOBJECT_BASIC_LIMIT_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectAssociateCompletionPortInformation,
    JobObjectExtendedLimitInformation,
};

pub fn OpenProcess(desired_access: DWORD, process_id: DWORD) -> Result<OwnedHandle, Win32Error> {
    let process = kernel32::OpenProcess(desired_access, FALSE, process_id);
    OwnedHandle::try_from(process).map_err(|_| Win32Error::get())
}

// https://learn.microsoft.com/en-us/windows/win32/procthread/process-security-and-access-rights
pub const PROCESS_QUERY_LIMITED_INFORMATION: DWORD = 0x1000;

pub fn exe_path_w() -> &'static bun_core::WStr {
    // SAFETY: PEB ImagePathName is valid for the lifetime of the process.
    // `peb()` lives in `bun_core::windows_sys` (tier-0; needs inline asm),
    // not `bun_windows_sys`.
    unsafe {
        let pp = (*bun_core::windows_sys::peb()).ProcessParameters;
        let image_path = core::ptr::addr_of!((*pp).ImagePathName);
        let len = ((*image_path).Length as usize) / 2;
        bun_core::WStr::from_raw((*image_path).Buffer, len)
    }
}

/// Is not the actual UID of the user, but just a hash of username.
pub fn user_unique_id() -> u32 {
    // https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-tsch/165836c1-89d7-4abb-840d-80cf2510aa3e
    // UNLEN + 1
    let mut buf: [u16; 257] = [0; 257];
    let mut size: u32 = buf.len() as u32;
    // SAFETY: buf and size are valid
    if unsafe { externs::GetUserNameW(buf.as_mut_ptr(), &mut size) } == 0 {
        #[cfg(debug_assertions)]
        {
            let err = GetLastError();
            panic!("GetUserNameW failed: {:?}", err);
        }
        #[cfg(not(debug_assertions))]
        return 0;
    }
    let name = &buf[0..size as usize];
    bun_core::scoped_log!(
        windowsUserUniqueId,
        "username: {}",
        bun_core::fmt::utf16(name)
    );
    bun_wyhash::hash32(bun_core::slice_as_bytes(name))
}

pub(crate) fn CreateDirectoryW(path: &WStr) -> Result<(), Win32Error> {
    // SAFETY: `path` is NUL-terminated; null security attributes.
    check(unsafe { externs::CreateDirectoryW(path_ref(path)?.as_ptr(), ptr::null_mut()) })
}

pub(crate) fn CreateSymbolicLinkW(
    link: &WStr,
    target: &WStr,
    flags: u32,
) -> Result<(), Win32Error> {
    check(kernel32::CreateSymbolicLinkW(path_ref(link)?, path_ref(target)?, flags).into())
}

pub(crate) fn DeleteFileW(path: &WStr) -> Result<(), Win32Error> {
    check(kernel32::DeleteFileW(path_ref(path)?))
}

pub fn CreateDirectoryExW(
    template_directory: &WStr,
    new_directory: &WStr,
) -> Result<(), Win32Error> {
    let (template, path) = (path_ref(template_directory)?, path_ref(new_directory)?);
    check(kernel32::CreateDirectoryExW(template, path, None))
}

#[derive(thiserror::Error, strum::IntoStaticStr, Debug)]
pub enum GetFinalPathNameByHandleError {
    #[error("FileNotFound")]
    FileNotFound,
    #[error("NameTooLong")]
    NameTooLong,
}

enum FinalNameError {
    BufferTooSmall,
    LastError(DWORD),
}

fn final_name_raw(h: HANDLE, flags: DWORD, buf: &mut [u16]) -> Result<usize, FinalNameError> {
    // SAFETY: buf valid for buf.len().
    let rc =
        unsafe { externs::GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, flags) };
    match rc as usize {
        0 => Err(FinalNameError::LastError(GetLastError())),
        len if len >= buf.len() => Err(FinalNameError::BufferTooSmall),
        len => Ok(len),
    }
}

/// Attribute-only `CreateFileW` (0 access): exempt from share-mode arbitration
/// and the smallest ACL surface — don't add access bits.
/// `FILE_FLAG_BACKUP_SEMANTICS` covers directories, harmless on files.
fn attr_only_open(path: &WStr) -> Option<OwnedHandle> {
    attr_only_open_with(path, 0)
}

fn attr_only_open_with(path: &WStr, flags: DWORD) -> Option<OwnedHandle> {
    CreateFileW(
        path,
        0,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | flags,
    )
    .ok()
}

/// `(\Device\<volume>, letter)` for the system volume, resolved once via
/// `GetSystemDirectoryW`: the Windows directory carries an inherited
/// `ALL APPLICATION PACKAGES:(RX)` ACE, so an attribute-only open there
/// succeeds in any lowbox where the mount manager is denied.
fn system_volume_device() -> Option<&'static (Vec<u16>, u16)> {
    static CACHE: std::sync::OnceLock<Option<(Vec<u16>, u16)>> = std::sync::OnceLock::new();
    CACHE
        .get_or_init(|| {
            let mut sysdir = bun_paths::w_path_buffer_pool::get();
            let n = GetSystemDirectoryW(&mut sysdir.0).ok()?;
            if n < 3 {
                return None;
            }
            let letter = sysdir.0[0];
            if letter >= 128
                || !(letter as u8).is_ascii_alphabetic()
                || sysdir.0[1] != u16::from(b':')
            {
                return None;
            }
            sysdir.0[n] = 0;
            let h = attr_only_open(WStr::from_buf(&sysdir.0, n))?;
            let mut nt = bun_paths::w_path_buffer_pool::get();
            let mut none = bun_paths::w_path_buffer_pool::get();
            let nt_len = final_name_raw(
                h.as_raw_handle(),
                win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_NT,
                &mut nt.0[..],
            )
            .ok()?;
            let none_len = final_name_raw(
                h.as_raw_handle(),
                win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_NONE,
                &mut none.0[..],
            )
            .ok()?;
            if none_len >= nt_len {
                return None;
            }
            let (device, tail) = nt.0[..nt_len].split_at(nt_len - none_len);
            if tail != &none.0[..none_len] {
                return None;
            }
            Some((
                device.to_vec(),
                u16::from((letter as u8).to_ascii_uppercase()),
            ))
        })
        .as_ref()
}

/// `VOLUME_NAME_DOS` was denied (AppContainer token). Answer only for handles
/// on the system volume: `<system drive>:<VOLUME_NAME_NT minus device prefix>`,
/// byte-identical to what the real API would have composed. Any other device
/// surfaces the original denial. Callers gate on `is_app_container()`.
fn lowbox_dos_name_fallback(
    hFile: HANDLE,
    out_buffer: &mut [u16],
) -> Result<&mut [u16], GetFinalPathNameByHandleError> {
    debug_assert!(is_app_container());
    let mut nt_buf = bun_paths::w_path_buffer_pool::get();
    let Ok(nt_len) = final_name_raw(
        hFile,
        win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_NT,
        &mut nt_buf.0[..],
    ) else {
        bun_sys::syslog!(
            "GetFinalPathNameByHandleW({:p}) = denied (no NT name)",
            hFile
        );
        return Err(GetFinalPathNameByHandleError::FileNotFound);
    };
    let nt = &nt_buf.0[..nt_len];
    let Some((device, letter)) = system_volume_device() else {
        bun_sys::syslog!(
            "GetFinalPathNameByHandleW({:p}) = denied (system volume unresolved)",
            hFile
        );
        return Err(GetFinalPathNameByHandleError::FileNotFound);
    };
    if !(nt.len() > device.len()
        && nt[..device.len()] == device[..]
        && nt[device.len()] == u16::from(b'\\'))
    {
        bun_sys::syslog!(
            "GetFinalPathNameByHandleW({:p}) = denied (not on system volume: {})",
            hFile,
            bun_core::fmt::utf16(nt)
        );
        return Err(GetFinalPathNameByHandleError::FileNotFound);
    }
    let rest = &nt[device.len()..];
    let total = 2 + rest.len();
    if total >= out_buffer.len() {
        return Err(GetFinalPathNameByHandleError::NameTooLong);
    }
    out_buffer[0] = *letter;
    out_buffer[1] = u16::from(b':');
    out_buffer[2..total].copy_from_slice(rest);
    // The real API NUL-terminates; the bounds check above reserved that slot.
    out_buffer[total] = 0;
    bun_sys::syslog!(
        "GetFinalPathNameByHandleW({:p}) = {} (system-volume fallback)",
        hFile,
        bun_core::fmt::utf16(&out_buffer[..total])
    );
    Ok(&mut out_buffer[..total])
}

/// `GetFinalPathNameByHandleW` plus, inside an AppContainer, [`lowbox_dos_name_fallback`].
fn final_name(file: HANDLE, out: &mut [u16], flags: DWORD) -> Result<usize, Win32Error> {
    let err = match final_name_raw(file, flags, out) {
        Ok(len) => return Ok(len),
        Err(FinalNameError::BufferTooSmall) => return Err(Win32Error::FILENAME_EXCED_RANGE),
        Err(FinalNameError::LastError(err)) => err,
    };
    if err != u32::from(Win32Error::ACCESS_DENIED.0)
        || flags != win32::VOLUME_NAME_DOS
        || !is_app_container()
        || out.len() <= LONG_PATH_PREFIX.len()
    {
        return Err(Win32Error::from_u32(err));
    }
    let rest_len = match lowbox_dos_name_fallback(file, &mut out[LONG_PATH_PREFIX.len()..]) {
        Ok(rest) => rest.len(),
        Err(GetFinalPathNameByHandleError::NameTooLong) => {
            return Err(Win32Error::FILENAME_EXCED_RANGE);
        }
        Err(GetFinalPathNameByHandleError::FileNotFound) => return Err(Win32Error::ACCESS_DENIED),
    };
    out[..LONG_PATH_PREFIX.len()].copy_from_slice(&LONG_PATH_PREFIX);
    Ok(LONG_PATH_PREFIX.len() + rest_len)
}

fn final_name_owned(file: HANDLE, volume_name: DWORD) -> Option<OSPath> {
    let mut buf = bun_paths::w_path_buffer_pool::get();
    let len = final_name(file, &mut buf[..], volume_name).ok()?;
    Some(OSPath::from(&buf[..len]))
}

/// A folder that leads onto a volume. Neither name ends with a separator.
struct MountFolder {
    dos_name: OSPath,
    /// Of what it leads to.
    nt_name: OSPath,
}

fn dos_name_below(folders: &[MountFolder], nt_name: &[u16]) -> Option<OSPath> {
    folders.iter().find_map(|folder| {
        let rest = nt_name.strip_prefix(folder.nt_name.as_slice())?;
        if !rest.is_empty() && !bun_paths::has_leading_sep(rest) {
            return None;
        }
        let mut name = OSPath::from(&folder.dos_name);
        name.extend_from_slice(rest);
        if name.ends_with(w!(":")) {
            name.push_trailing_sep();
        }
        Some(name)
    })
}

/// The name of `file` below the outermost [`MountFolder`] of `path`: its drive, or a junction to the root of a volume
/// that the mount manager knows, which gives the same name once it has seen the junction. Anyone can make one to a
/// shadow copy or to a folder, and what is there must not seem to be in the folder that has the junction.
fn dos_name_along(path: &[u16], file: HANDLE) -> Option<OSPath> {
    const SEP: &[u16] = w!("\\");
    /// https://learn.microsoft.com/en-us/windows/win32/fileio/reparse-points
    const MAX_REPARSE_POINTS: usize = 63;

    let nt_name = final_name_owned(file, win32::VOLUME_NAME_NT)?;
    let mut path = {
        let mut cwd = bun_paths::w_path_buffer_pool::get();
        let len = GetCurrentDirectoryW(&mut cwd[..]).ok()?;
        OSPath::resolve(&[&cwd[..len], path])
    };
    let mut folders = Vec::new();
    'links: for _ in 0..=MAX_REPARSE_POINTS {
        path.strip_nt_prefix();
        // `cmd.exe`, Git and file URLs take no `\\?\Volume{..}\a`.
        if path[2..].starts_with(w!("?\\")) || path[2..].starts_with(w!(".\\")) {
            return None;
        }
        path.make_long_path();
        let root_len = bun_paths::root(&path).len();
        let ancestors: Vec<&[u16]> = bun_paths::ancestors(&path).collect();
        for &ancestor in ancestors.iter().rev() {
            let folder = OSPath::from(ancestor);
            let is_drive = ancestor.len() <= root_len;
            let dos_name = if is_drive {
                OSPath::from(ancestor.strip_suffix(SEP).unwrap_or(ancestor))
            } else if GetFileAttributesW(&folder)
                .is_ok_and(|attributes| attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0)
            {
                let link = attr_only_open_with(&folder, win32::FILE_FLAG_OPEN_REPARSE_POINT)?;
                let link = link.as_raw_handle();
                let dos_name = final_name_owned(link, win32::VOLUME_NAME_DOS).or_else(|| {
                    dos_name_below(&folders, &final_name_owned(link, win32::VOLUME_NAME_NT)?)
                })?;
                let mut target = bun_paths::path_buffer_pool::get();
                match crate::readlink(&bun_paths::Path::from(&dos_name), &mut target[..]) {
                    Ok(len) => {
                        let mut next = OSPath::from(dos_name.dirname()?);
                        next.resolve_in_place(&[&target[..len]]);
                        next.push(&path[ancestor.len()..]);
                        path = next;
                        continue 'links;
                    }
                    Err(err) if err.get_errno() == E::EINVAL => dos_name,
                    Err(_) => return None,
                }
            } else {
                continue;
            };
            let Some(mut leads_to) = attr_only_open(&folder).and_then(|opened| {
                let name = |kind| final_name_owned(opened.as_raw_handle(), kind);
                if !is_drive && !name(win32::VOLUME_NAME_GUID)?.ends_with(SEP) {
                    return None;
                }
                name(win32::VOLUME_NAME_NT)
            }) else {
                continue;
            };
            if leads_to.ends_with(SEP) {
                leads_to.truncate(leads_to.len() - 1);
            }
            folders.push(MountFolder {
                dos_name,
                nt_name: leads_to,
            });
            if let Some(name) = dos_name_below(&folders, &nt_name) {
                return Some(name);
            }
        }
        return None;
    }
    None
}

/// The name of `file`, which was opened by `path`, with the `\\?\` prefix. Returns the length written.
/// `FILENAME_EXCED_RANGE` if `out` is too small.
///
/// `VOLUME_NAME_DOS` fails on a volume for which the mount manager has no drive letter or folder.
pub fn final_path_name<C: bun_paths::PathUnit>(
    file: HANDLE,
    path: &[C],
    out: &mut [u16],
) -> Result<usize, Win32Error> {
    final_name(file, out, win32::VOLUME_NAME_DOS)
        .or_else(|err| write_dos_name_along(&|| OSPath::from(path), file, out, err))
}

#[cold]
fn write_dos_name_along(
    path: &dyn Fn() -> OSPath,
    file: HANDLE,
    out: &mut [u16],
    err: Win32Error,
) -> Result<usize, Win32Error> {
    // `ACCESS_DENIED`: the volume may have a name that this process is not told.
    if matches!(
        err,
        Win32Error::ACCESS_DENIED | Win32Error::FILENAME_EXCED_RANGE
    ) || matches!(GetFileType(file), FILE_TYPE_PIPE | FILE_TYPE_CHAR)
    {
        return Err(err);
    }
    let name = dos_name_along(&path(), file).ok_or(err)?;
    let (nul, out) = (out.get_mut(..=name.len()))
        .and_then(<[u16]>::split_last_mut)
        .ok_or(Win32Error::FILENAME_EXCED_RANGE)?;
    out.copy_from_slice(&name);
    *nul = 0;
    Ok(name.len())
}

/// This module's spelling of `GetFinalPathNameByHandleW`: returns the length
/// written (`FILENAME_EXCED_RANGE` if `out` is too small). For `VOLUME_NAME_DOS`
/// it is [`final_path_name`] along the working directory.
pub fn GetFinalPathNameByHandleW(
    hFile: HANDLE,
    out: &mut [u16],
    flags: DWORD,
) -> Result<usize, Win32Error> {
    match flags {
        win32::VOLUME_NAME_DOS => final_path_name(hFile, b".", out),
        _ => final_name(hFile, out, flags),
    }
}

pub(crate) fn GetFinalPathNameByHandle(
    hFile: HANDLE,
    fmt: win32::GetFinalPathNameByHandleFormat,
    out_buffer: &mut [u16],
) -> Result<&mut [u16], GetFinalPathNameByHandleError> {
    let flags = match fmt.volume_name {
        win32::VolumeName::Dos => win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_DOS,
        win32::VolumeName::Nt => win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_NT,
        win32::VolumeName::None => win32::FILE_NAME_NORMALIZED | win32::VOLUME_NAME_NONE,
    };
    let return_length = GetFinalPathNameByHandleW(hFile, out_buffer, flags).map_err(|err| {
        bun_sys::syslog!("GetFinalPathNameByHandleW({:p}) = {:?}", hFile, err);
        match err {
            Win32Error::FILENAME_EXCED_RANGE => GetFinalPathNameByHandleError::NameTooLong,
            _ => GetFinalPathNameByHandleError::FileNotFound,
        }
    })?;

    let mut ret = &mut out_buffer[0..return_length];

    bun_sys::syslog!(
        "GetFinalPathNameByHandleW({:p}) = {}",
        hFile,
        bun_core::fmt::utf16(ret)
    );

    if ret.starts_with(&LONG_PATH_PREFIX) {
        // '\\?\C:\absolute\path' -> 'C:\absolute\path'
        ret = &mut ret[4..];
        if bun_core::has_prefix_comptime_utf16(ret, b"UNC\\") {
            // '\\?\UNC\absolute\path' -> '\\absolute\path'
            ret[2] = b'\\' as u16;
            ret = &mut ret[2..];
        }
    }

    Ok(ret)
}

const GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT: DWORD = 0x00000002;
const GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS: DWORD = 0x00000004;

pub fn get_module_handle_from_address(addr: usize) -> Option<HMODULE> {
    let mut module: HMODULE = ptr::null_mut();
    // SAFETY: addr cast to LPCWSTR per Win32 docs when FROM_ADDRESS flag set
    let rc = unsafe {
        externs::GetModuleHandleExW(
            // UNCHANGED_REFCOUNT: per MSDN, GetModuleHandleExW increments the
            // module's reference count unless this flag is set. Callers only
            // inspect the returned HMODULE (crash-handler symbolication) and
            // never FreeLibrary it, so omitting the flag leaks one refcount
            // per call.
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            // Docs: when FROM_ADDRESS is set, lpModuleName is "an address in
            // the module" — typed as LPCWSTR but really an opaque pointer.
            addr as *mut c_void,
            &mut module,
        )
    };
    // If the function succeeds, the return value is nonzero.
    if rc != 0 { Some(module) } else { None }
}

pub fn get_module_name_w(module: HMODULE, buf: &mut [u16]) -> Option<&[u16]> {
    // SAFETY: buf valid for buf.len()
    let rc = unsafe {
        externs::GetModuleFileNameW(
            module,
            buf.as_mut_ptr(),
            u32::try_from(buf.len()).expect("int cast"),
        )
    };
    if rc == 0 {
        return None;
    }
    Some(&buf[0..(rc as usize)])
}

/// Leaks it: for a process that is about to end.
pub fn name_of_current_thread() -> &'static [u16] {
    let mut name = ptr::null_mut();
    // SAFETY: on success it points `name` to a new NUL-terminated string.
    unsafe {
        match externs::GetThreadDescription(externs::GetCurrentThread(), &raw mut name) {
            0.. if !name.is_null() => bun_core::ffi::wstr_units(name),
            _ => &[],
        }
    }
}

pub const ENABLE_ECHO_INPUT: DWORD = 0x004;
pub const ENABLE_LINE_INPUT: DWORD = 0x002;
pub const ENABLE_PROCESSED_INPUT: DWORD = 0x001;
pub const ENABLE_WINDOW_INPUT: DWORD = 0x008;
pub const ENABLE_VIRTUAL_TERMINAL_INPUT: DWORD = 0x200;
pub const ENABLE_WRAP_AT_EOL_OUTPUT: DWORD = 0x0002;
pub const ENABLE_PROCESSED_OUTPUT: DWORD = 0x0001;

pub use bun_windows_sys::externs::GetConsoleCP;
pub use bun_windows_sys::externs::GetConsoleOutputCP;
pub use bun_windows_sys::externs::SetConsoleCP;
pub use bun_windows_sys::externs::SetStdHandle;

pub struct DeleteFileOptions {
    pub(crate) dir: Option<HANDLE>,
    pub(crate) remove_dir: bool,
}

impl Default for DeleteFileOptions {
    fn default() -> Self {
        Self {
            dir: None,
            remove_dir: false,
        }
    }
}

const FILE_DISPOSITION_DELETE: ULONG = 0x00000001;
const FILE_DISPOSITION_POSIX_SEMANTICS: ULONG = 0x00000002;
const FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE: ULONG = 0x00000010;

// Copy-paste of the standard library function except without unreachable.
pub fn DeleteFileBun(sub_path_w: &[u16], options: DeleteFileOptions) -> bun_sys::Result<()> {
    let create_options_flags: ULONG = if options.remove_dir {
        FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT
    } else {
        windows::FILE_NON_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT // would we ever want to delete the target instead?
    };

    let object_name = if sub_path_w.starts_with(&[b'.' as u16, 0]) {
        // Windows does not recognize this, but it does work with empty string.
        &sub_path_w[..0]
    } else {
        sub_path_w
    };

    let opened = NtCreateFile(
        options.dir.filter(|_| !bun_paths::is_absolute(sub_path_w)),
        object_name,
        NtCreateFileOptions {
            access_mask: windows::SYNCHRONIZE | windows::DELETE,
            disposition: windows::FILE_OPEN,
            options: create_options_flags,
            attributes: 0,
            sharing_mode: FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        },
    );
    bun_sys::syslog!(
        "NtCreateFile({}, DELETE) = {:?}",
        bun_core::fmt::fmt_path_u16(sub_path_w, Default::default()),
        opened
    );
    let handle = match opened {
        Ok(handle) => handle,
        // Treat `STATUS_DELETE_PENDING`/`STATUS_FILE_DELETED` from the open as
        // success — the target is already (being) deleted, which is what the
        // caller wanted. Recursive `rmSync` on Windows reaches this function via
        // `unlinkat`; without this short-circuit it fails with
        // `EBUSY`/`UNKNOWN`→`EFAULT` whenever it races a still-open handle
        // (e.g. node test `tmpdir.refresh()` after a stream-heavy test).
        Err(windows::ntstatus::DELETE_PENDING | windows::ntstatus::FILE_DELETED) => {
            return bun_sys::Result::success();
        }
        Err(rc) => return bun_sys::Result::errno(rc, bun_sys::Tag::open),
    };

    // FileDispositionInformationEx (and therefore FILE_DISPOSITION_POSIX_SEMANTICS and FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE)
    // are only supported on NTFS filesystems, so the version check on its own is only a partial solution. To support non-NTFS filesystems
    // like FAT32, we need to fallback to FileDispositionInformation if the usage of FileDispositionInformationEx gives
    // us INVALID_PARAMETER.
    // The same reasoning for win10_rs5 as in os.renameatW() applies (FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE requires >= win10_rs5).
    let disposition_ex = windows::FILE_DISPOSITION_INFORMATION_EX {
        Flags: FILE_DISPOSITION_DELETE
            | FILE_DISPOSITION_POSIX_SEMANTICS
            | FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE,
    };
    let result = match nt::set_file_info(handle.as_raw_handle(), disposition_ex) {
        Err(windows::ntstatus::INVALID_PARAMETER) => {
            let disposition = windows::FILE_DISPOSITION_INFORMATION { DeleteFile: 1 };
            nt::set_file_info(handle.as_raw_handle(), disposition)
        }
        result => result,
    };
    bun_sys::syslog!(
        "NtSetInformationFile({}, DELETE) = {:?}",
        bun_core::fmt::fmt_path_u16(sub_path_w, Default::default()),
        result
    );
    match result {
        // Another handle may have already set the delete disposition.
        Ok(()) | Err(windows::ntstatus::DELETE_PENDING | windows::ntstatus::FILE_DELETED) => Ok(()),
        Err(rc) => bun_sys::Result::errno(rc, bun_sys::Tag::NtSetInformationFile),
    }
}

pub const EXCEPTION_CONTINUE_EXECUTION: i32 = -1;
pub const EXCEPTION_CONTINUE_SEARCH: i32 = 0;
pub const MS_VC_EXCEPTION: u32 = 0x406d1388;

/// `EXCEPTION_DISPOSITION` (excpt.h): return type of a `PEXCEPTION_ROUTINE`
/// language-specific handler. A different enum from the filter/VEH constants
/// above (`EXCEPTION_CONTINUE_SEARCH == 0` there, `ExceptionContinueSearch ==
/// 1` here); mixing the two turns "continue search" into "resume at fault".
#[allow(nonstandard_style)]
pub mod disposition {
    use core::ffi::c_long;
    pub const ExceptionContinueExecution: c_long = 0;
    pub const ExceptionContinueSearch: c_long = 1;
}

/// `EXCEPTION_UNWIND` (winnt.h): mask of `ExceptionFlags` bits set during the
/// unwind (not search) phase of frame-based dispatch.
pub const EXCEPTION_UNWIND: u32 = 0x66;

/// `[base, base + SizeOfImage)` of the process executable, read once from the
/// mapped PE header. The crash handler uses this to tell first-chance
/// exceptions raised inside Bun's own code from those raised inside foreign
/// modules.
pub fn exe_image_range() -> core::ops::Range<usize> {
    // SAFETY: null module name returns the exe's HMODULE, which on Windows is
    // its mapped base address. The IMAGE_DOS_HEADER at `base` and
    // IMAGE_NT_HEADERS at `base + e_lfanew` are part of the loader-mapped
    // image and remain valid for the process lifetime.
    unsafe {
        let base = bun_windows_sys::kernel32::GetModuleHandleW(ptr::null()) as usize;
        let e_lfanew = *(base as *const u8).add(0x3C).cast::<u32>() as usize;
        // IMAGE_NT_HEADERS64: Signature(4) + IMAGE_FILE_HEADER(20) +
        // IMAGE_OPTIONAL_HEADER64.SizeOfImage at offset 56.
        let size_of_image = *(base as *const u8)
            .add(e_lfanew + 4 + 20 + 56)
            .cast::<u32>() as usize;
        base..base + size_of_image
    }
}

// `STATUS_*` values surfaced as `ExceptionCode` (winnt.h).
pub const EXCEPTION_ACCESS_VIOLATION: u32 = 0xC0000005;
pub const EXCEPTION_DATATYPE_MISALIGNMENT: u32 = 0x80000002;
pub const EXCEPTION_ILLEGAL_INSTRUCTION: u32 = 0xC000001D;
pub const EXCEPTION_STACK_OVERFLOW: u32 = 0xC00000FD;
/// Exit code of a process terminated by the default `CTRL_C_EVENT` handler.
pub const STATUS_CONTROL_C_EXIT: u32 = 0xC000013A;

pub use bun_windows_sys::{EXCEPTION_POINTERS, EXCEPTION_RECORD};

/// Best-effort `major.build` string from `RtlGetVersion`. Cached in a
/// `OnceLock<String>` so the per-call allocation goes away after the first
/// call.
pub fn detect_runtime_version() -> &'static str {
    static CACHE: std::sync::OnceLock<std::string::String> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| {
        let info = system::version();
        std::format!("{}.{}", info.dwMajorVersion, info.dwBuildNumber)
    })
}

pub use bun_windows_sys::externs::InitializeProcThreadAttributeList;

pub use bun_windows_sys::externs::UpdateProcThreadAttribute;

pub(crate) const EXTENDED_STARTUPINFO_PRESENT: DWORD = 0x80000;
pub(crate) const PROC_THREAD_ATTRIBUTE_JOB_LIST: DWORD = 0x2000D;

/// Handle to a Windows pseudoconsole (ConPTY).
pub use bun_windows_sys::externs::HPCON;

mod pseudo_console;
pub use pseudo_console::PseudoConsole;

pub const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: DWORD = 0x2000;
pub(crate) const JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION: DWORD = 0x400;
pub(crate) const JOB_OBJECT_LIMIT_BREAKAWAY_OK: DWORD = 0x800;
pub(crate) const JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK: DWORD = 0x00001000;

/// `LimitFlags` for a kill-on-close Job whose members are added by
/// inheritance (`--no-orphans`, the parallel-test coordinator). Omits
/// `SILENT_BREAKAWAY_OK` on purpose: that would make every child escape the
/// Job. The job that `process::spawn` uses sets it because each child is assigned explicitly.
const JOB_LIMIT_FLAGS_KILL_TREE_ON_CLOSE: DWORD = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION
    | JOB_OBJECT_LIMIT_BREAKAWAY_OK;

/// An anonymous Job.
fn CreateJobObjectA() -> Result<OwnedHandle, Win32Error> {
    OwnedHandle::try_from(kernel32::CreateJobObjectA(None, None)).map_err(|_| Win32Error::get())
}

/// `SetInformationJobObject(job, JobObjectExtendedLimitInformation)` with only `LimitFlags` set.
fn set_job_limit_flags(job: &OwnedHandle, limit_flags: DWORD) -> Result<(), Win32Error> {
    let mut jeli: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = bun_core::ffi::zeroed();
    jeli.BasicLimitInformation.LimitFlags = limit_flags;
    // SAFETY: `jeli` is readable for the size given.
    check(unsafe {
        externs::SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw mut jeli).cast(),
            size_of_val(&jeli) as u32,
        )
    })
}

/// An anonymous Job. Dropping it ends its members.
pub fn create_kill_on_close_job() -> Option<OwnedHandle> {
    let job = CreateJobObjectA().ok()?;
    set_job_limit_flags(&job, JOB_LIMIT_FLAGS_KILL_TREE_ON_CLOSE).ok()?;
    Some(job)
}

pub mod rescle {
    use super::*;

    unsafe extern "C" {
        fn rescle__setWindowsMetadata(
            exe_path: *const u16,    // exe_path
            icon_path: *const u16,   // icon_path (nullable)
            title: *const u16,       // title (nullable)
            publisher: *const u16,   // publisher (nullable)
            version: *const u16,     // version (nullable)
            description: *const u16, // description (nullable)
            copyright: *const u16,   // copyright (nullable)
        ) -> c_int;
    }

    #[derive(thiserror::Error, strum::IntoStaticStr, Debug)]
    pub enum RescleError {
        #[error("IconEditError")]
        IconEditError,
        #[error("InvalidVersionFormat")]
        InvalidVersionFormat,
        #[error("FailedToLoadExecutable")]
        FailedToLoadExecutable,
        #[error("FailedToSetIcon")]
        FailedToSetIcon,
        #[error("FailedToSetProductName")]
        FailedToSetProductName,
        #[error("FailedToSetCompanyName")]
        FailedToSetCompanyName,
        #[error("FailedToSetDescription")]
        FailedToSetDescription,
        #[error("FailedToSetCopyright")]
        FailedToSetCopyright,
        #[error("FailedToSetFileVersion")]
        FailedToSetFileVersion,
        #[error("FailedToSetProductVersion")]
        FailedToSetProductVersion,
        #[error("FailedToSetFileVersionString")]
        FailedToSetFileVersionString,
        #[error("FailedToSetProductVersionString")]
        FailedToSetProductVersionString,
        #[error("FailedToCommit")]
        FailedToCommit,
        #[error("WindowsMetadataEditError")]
        WindowsMetadataEditError,
        #[error(transparent)]
        Utf16(#[from] bun_core::strings::ToUTF16Error),
    }

    pub fn set_windows_metadata(
        exe_path: &WStr,
        icon: Option<&[u8]>,
        title: Option<&[u8]>,
        publisher: Option<&[u8]>,
        version: Option<&[u8]>,
        description: Option<&[u8]>,
        copyright: Option<&[u8]>,
    ) -> Result<(), RescleError> {
        const _: () = assert!(cfg!(windows));

        // Validate version string format if provided
        if let Some(v) = version {
            // Empty version string is invalid
            if v.is_empty() {
                return Err(RescleError::InvalidVersionFormat.into());
            }

            // Basic validation: check format and ranges
            let mut parts_count: u32 = 0;
            for part in bun_core::strings::tokenize(v, b".") {
                if parts_count >= 4 {
                    return Err(RescleError::InvalidVersionFormat.into());
                }
                let Ok(_num) = bun_core::fmt::parse_int::<u16>(part, 10) else {
                    return Err(RescleError::InvalidVersionFormat.into());
                };
                // u16 already ensures value is 0-65535
                parts_count += 1;
            }
            if parts_count == 0 {
                return Err(RescleError::InvalidVersionFormat.into());
            }
        }

        // Allocate UTF-16 strings (global mimalloc; allocator param dropped)

        let icon_path = icon.map(|icon| {
            let mut path = bun_paths::OSPath::from(bun_paths::without_trailing_sep(icon));
            bun_paths::to_native_in_place(path.as_mut_slice());
            path
        });
        let icon_w: Option<&bun_core::WStr> = icon_path.as_deref();

        let title_w = title
            .map(|t| bun_core::strings::to_utf16_alloc_for_real(t, false, true))
            .transpose()?;
        let publisher_w = publisher
            .map(|p| bun_core::strings::to_utf16_alloc_for_real(p, false, true))
            .transpose()?;
        let version_w = version
            .map(|v| bun_core::strings::to_utf16_alloc_for_real(v, false, true))
            .transpose()?;
        let description_w = description
            .map(|d| bun_core::strings::to_utf16_alloc_for_real(d, false, true))
            .transpose()?;
        let copyright_w = copyright
            .map(|cr| bun_core::strings::to_utf16_alloc_for_real(cr, false, true))
            .transpose()?;

        // SAFETY: all pointers are NUL-terminated wide strings or null
        let status = unsafe {
            rescle__setWindowsMetadata(
                exe_path.as_ptr(),
                icon_w.map_or(ptr::null(), |iw| iw.as_ptr()),
                title_w.as_ref().map_or(ptr::null(), |tw| tw.as_ptr()),
                publisher_w.as_ref().map_or(ptr::null(), |pw| pw.as_ptr()),
                version_w.as_ref().map_or(ptr::null(), |vw| vw.as_ptr()),
                description_w.as_ref().map_or(ptr::null(), |dw| dw.as_ptr()),
                copyright_w.as_ref().map_or(ptr::null(), |cw| cw.as_ptr()),
            )
        };
        match status {
            0 => Ok(()),
            -1 => Err(RescleError::FailedToLoadExecutable.into()),
            -2 => Err(RescleError::FailedToSetIcon.into()),
            -3 => Err(RescleError::FailedToSetProductName.into()),
            -4 => Err(RescleError::FailedToSetCompanyName.into()),
            -5 => Err(RescleError::FailedToSetDescription.into()),
            -6 => Err(RescleError::FailedToSetCopyright.into()),
            -7 => Err(RescleError::FailedToSetFileVersion.into()),
            -8 => Err(RescleError::FailedToSetProductVersion.into()),
            -9 => Err(RescleError::FailedToSetFileVersionString.into()),
            -10 => Err(RescleError::FailedToSetProductVersionString.into()),
            -11 => Err(RescleError::InvalidVersionFormat.into()),
            -12 => Err(RescleError::FailedToCommit.into()),
            _ => Err(RescleError::WindowsMetadataEditError.into()),
        }
    }
}

/// In 100-ns ticks.
pub struct ProcessTimes {
    pub creation: u64,
    pub kernel: u64,
    pub user: u64,
}

pub fn GetProcessTimes(process: HANDLE) -> Result<ProcessTimes, Win32Error> {
    let [mut creation, mut exit, mut kernel, mut user]: [FILETIME; 4] = bun_core::ffi::zeroed();
    check(externs::GetProcessTimes(
        process,
        &mut creation,
        &mut exit,
        &mut kernel,
        &mut user,
    ))?;
    let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    Ok(ProcessTimes {
        creation: ticks(creation),
        kernel: ticks(kernel),
        user: ticks(user),
    })
}

pub fn GetProcessIoCounters(process: HANDLE) -> Result<IO_COUNTERS, Win32Error> {
    let mut counters = IO_COUNTERS::default();
    check(kernel32::GetProcessIoCounters(process, &mut counters))?;
    Ok(counters)
}

/// `PROCESS_MEMORY_COUNTERS` (`psapi.h`).
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct PROCESS_MEMORY_COUNTERS {
    pub(crate) cb: DWORD,
    pub(crate) PageFaultCount: DWORD,
    pub PeakWorkingSetSize: usize,
    pub(crate) WorkingSetSize: usize,
    pub(crate) QuotaPeakPagedPoolUsage: usize,
    pub(crate) QuotaPagedPoolUsage: usize,
    pub(crate) QuotaPeakNonPagedPoolUsage: usize,
    pub(crate) QuotaNonPagedPoolUsage: usize,
    pub(crate) PagefileUsage: usize,
    pub(crate) PeakPagefileUsage: usize,
}

/// psapi `K32GetProcessMemoryInfo`
/// (kernel32 hosts the K32* shims since Windows 7, no separate psapi.lib).
pub fn GetProcessMemoryInfo(process: HANDLE) -> Result<PROCESS_MEMORY_COUNTERS, Win32Error> {
    unsafe extern "system" {
        fn K32GetProcessMemoryInfo(
            hProcess: HANDLE,
            ppsmemCounters: &mut PROCESS_MEMORY_COUNTERS,
            cb: DWORD,
        ) -> BOOL;
    }
    let cb = size_of::<PROCESS_MEMORY_COUNTERS>() as DWORD;
    let mut out = PROCESS_MEMORY_COUNTERS {
        cb,
        ..Default::default()
    };
    // SAFETY: `out` holds `cb` bytes.
    check(unsafe { K32GetProcessMemoryInfo(process, &mut out, cb) })?;
    Ok(out)
}
pub use bun_windows_sys::externs::GetConsoleMode;

#[derive(Default)]
pub struct UpdateStdioModeFlagsOpts {
    pub set: DWORD,
    pub unset: DWORD,
}

/// Returns the original mode, or null on failure
fn update_stdio_mode_flags(
    i: bun_sys::Stdio,
    opts: UpdateStdioModeFlagsOpts,
) -> Result<DWORD, SystemErrno> {
    let fd = i.fd();
    let mut original_mode: DWORD = 0;
    if kernel32::GetConsoleMode(fd.native(), &mut original_mode) == 0
        || kernel32::SetConsoleMode(fd.native(), (original_mode | opts.set) & !opts.unset) == 0
    {
        return Err(Win32Error::get().to_e());
    }
    Ok(original_mode)
}

/// RAII guard: applies [`update_stdio_mode_flags`] to **stdin** on construction
/// and restores the original console mode on `Drop`.
///
/// If the underlying `GetConsoleMode`/`SetConsoleMode` fails (e.g. stdin is not
/// a console), the guard is inert and `Drop` is a no-op.
pub struct StdinModeGuard {
    original: Option<DWORD>,
}

impl StdinModeGuard {
    #[inline]
    pub fn set(opts: UpdateStdioModeFlagsOpts) -> Self {
        Self {
            original: update_stdio_mode_flags(bun_sys::Stdio::StdIn, opts).ok(),
        }
    }
}

impl Drop for StdinModeGuard {
    #[inline]
    fn drop(&mut self) {
        if let Some(mode) = self.original {
            let _ = kernel32::SetConsoleMode(bun_sys::Stdio::StdIn.fd().native(), mode);
        }
    }
}

const WATCHER_CHILD_ENV: &WStr = bun_core::wstr!("_BUN_WATCHER_CHILD");

// magic exit code to indicate to the watcher manager that the child process should be re-spawned
// this was randomly generated - we need to avoid using a common exit code that might be used by the script itself
pub(crate) const WATCHER_RELOAD_EXIT: DWORD = 3224497970;

pub fn is_watcher_child() -> bool {
    GetEnvironmentVariableW(WATCHER_CHILD_ENV, &mut [0]) > 0
}

pub fn become_watcher_manager() -> ! {
    // this process will be the parent of the child process that actually runs the script
    windows_enable_stdio_inheritance();
    let job = CreateJobObjectA().unwrap_or_else(|err| {
        // Print the Win32 error name, not the raw DWORD.
        bun_core::Output::panic(format_args!(
            "Could not create watcher Job Object: {:?}",
            err
        ))
    });
    if let Err(err) = set_job_limit_flags(
        &job,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_BREAKAWAY_OK
            | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK
            | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
    ) {
        bun_core::Output::panic(format_args!(
            "Could not configure watcher Job Object: {:?}",
            err
        ));
    }

    loop {
        let child = spawn_watcher_child(job.as_handle()).unwrap_or_else(|code| {
            // The executable can be renamed or replaced while `--watch` runs.
            bun_core::err_generic!(
                "Failed to start \"<b>{}<r>\": {} <d>(CreateProcessW)<r>",
                bun_core::fmt::utf16(exe_path_w().as_slice()),
                <&'static str>::from(code.to_e()),
            );
            bun_core::Output::flush();
            bun_core::Global::exit(1);
        });
        if kernel32::WaitForSingleObject(child.as_raw_handle(), win32::INFINITE)
            == externs::WAIT_FAILED
        {
            let err = Win32Error::get();
            bun_core::Output::panic(format_args!(
                "Failed to wait for child process: {}\n",
                err.0
            ));
        }
        let mut exit_code: DWORD = 0;
        if kernel32::GetExitCodeProcess(child.as_raw_handle(), &mut exit_code) == 0 {
            let err = Win32Error::get();
            bun_core::Output::panic(format_args!(
                "Failed to get exit code of child process: {:?}\n",
                err
            ));
        }

        // magic exit code to indicate that the child process should be re-spawned
        if exit_code == WATCHER_RELOAD_EXIT {
            continue;
        } else {
            bun_core::Global::exit(exit_code);
        }
    }
}

/// Returns the failing call's `GetLastError()` as `Err`.
fn spawn_watcher_child(job: BorrowedHandle<'_>) -> Result<OwnedHandle, Win32Error> {
    // https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812
    let mut attr_size: usize = 0;
    // SAFETY: query size with null buffer
    unsafe {
        let _ = externs::InitializeProcThreadAttributeList(ptr::null_mut(), 1, 0, &mut attr_size);
    }
    let mut p: Vec<u8> = vec![0u8; attr_size];
    // SAFETY: p has attr_size bytes
    if unsafe { externs::InitializeProcThreadAttributeList(p.as_mut_ptr(), 1, 0, &mut attr_size) }
        == 0
    {
        return Err(Win32Error::get());
    }
    let mut job_local = job.as_raw_handle();
    // SAFETY: p initialized above; job_local valid for sizeof(HANDLE)
    if unsafe {
        externs::UpdateProcThreadAttribute(
            p.as_mut_ptr(),
            0,
            PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
            core::ptr::from_mut(&mut job_local).cast::<c_void>(),
            size_of::<HANDLE>(),
            ptr::null_mut(),
            ptr::null_mut(),
        )
    } == 0
    {
        return Err(Win32Error::get());
    }

    // The win32 layer exposes these as DWORD constants — assemble the raw mask.
    const CREATE_UNICODE_ENVIRONMENT: DWORD = 0x00000400;
    let flags: DWORD = CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT;

    let image_path = exe_path_w();
    let mut wbuf = bun_paths::w_path_buffer_pool::get();
    wbuf.as_mut_slice()[0..image_path.len()].copy_from_slice(image_path.as_slice());
    wbuf.as_mut_slice()[image_path.len()] = 0;

    // SAFETY: NUL written at [len]
    let image_path_z = bun_core::WStr::from_buf(&wbuf[..], image_path.len());

    let environment = EnvironmentStrings::get();
    let kernelenv = environment
        .as_ref()
        .map_or(&[0][..], |environment| environment.measure().0);
    // Without the empty string that ends the block.
    let size = kernelenv.len() - 1;

    let mut envbuf: Vec<u16> = vec![0u16; size + WATCHER_CHILD_ENV.len() + 4];
    envbuf[..size].copy_from_slice(&kernelenv[..size]);
    envbuf[size..size + WATCHER_CHILD_ENV.len()].copy_from_slice(WATCHER_CHILD_ENV);
    envbuf[size + WATCHER_CHILD_ENV.len()] = b'=' as u16;
    envbuf[size + WATCHER_CHILD_ENV.len() + 1] = b'1' as u16;
    envbuf[size + WATCHER_CHILD_ENV.len() + 2] = 0;
    envbuf[size + WATCHER_CHILD_ENV.len() + 3] = 0;

    let mut startupinfo = STARTUPINFOEXW {
        StartupInfo: STARTUPINFOW {
            cb: size_of::<STARTUPINFOEXW>() as u32,
            lpReserved: ptr::null_mut(),
            lpDesktop: ptr::null_mut(),
            lpTitle: ptr::null_mut(),
            dwX: 0,
            dwY: 0,
            dwXSize: 0,
            dwYSize: 0,
            dwXCountChars: 0,
            dwYCountChars: 0,
            dwFillAttribute: 0,
            dwFlags: win32::STARTF_USESTDHANDLES,
            wShowWindow: 0,
            cbReserved2: 0,
            lpReserved2: ptr::null_mut(),
            hStdInput: bun_sys::Fd::stdin().native(),
            hStdOutput: bun_sys::Fd::stdout().native(),
            hStdError: bun_sys::Fd::stderr().native(),
        },
        lpAttributeList: p.as_mut_ptr(),
    };
    let mut procinfo: PROCESS_INFORMATION = bun_core::ffi::zeroed();
    // SAFETY: all pointers valid; envbuf double-NUL terminated
    let rc = unsafe {
        kernel32::CreateProcessW(
            image_path_z.as_ptr(),
            externs::GetCommandLineW(),
            ptr::null_mut(),
            ptr::null_mut(),
            1,
            flags,
            envbuf.as_mut_ptr().cast::<c_void>(),
            ptr::null(),
            core::ptr::from_mut(&mut startupinfo).cast::<STARTUPINFOW>(),
            &raw mut procinfo,
        )
    };
    if rc == 0 {
        return Err(Win32Error::get());
    }
    // SAFETY: `CreateProcessW` succeeded, so both are new handles.
    let (process, _thread) = unsafe {
        (
            OwnedHandle::from_raw_handle(procinfo.hProcess),
            OwnedHandle::from_raw_handle(procinfo.hThread),
        )
    };
    let mut is_in_job: BOOL = 0;
    let _ = kernel32::IsProcessInJob(process.as_handle(), job, &mut is_in_job);
    debug_assert!(is_in_job != 0);
    Ok(process)
}

/// Returns null on error. Use windows API to lookup the actual error.
/// Implemented here so that we can use our own utf16-conversion functions.
///
/// Using characters16() does not seem to always have the sentinel. or something else
/// broke when I just used it. Not sure. ... but this works!
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__LoadLibraryBunString(str_: &bun_core::String) -> *mut c_void {
    let mut buf = bun_paths::w_path_buffer_pool::get();
    // The path is JS-supplied; over-length input must surface as the same
    // `null + GetLastError()` shape `LoadLibraryExW` itself would yield, not
    // a Rust panic unwinding across the `extern "C"` boundary.
    if str_.encode_into_utf16_buf_z(buf.as_mut_slice()).is_none() {
        kernel32::SetLastError(DWORD::from(Win32Error::FILENAME_EXCED_RANGE.int()));
        return ptr::null_mut();
    }
    const LOAD_WITH_ALTERED_SEARCH_PATH: DWORD = 0x00000008;
    // SAFETY: buf NUL-terminated by `encode_into_utf16_buf_z`.
    unsafe {
        kernel32::LoadLibraryExW(buf.as_ptr(), ptr::null_mut(), LOAD_WITH_ALTERED_SEARCH_PATH)
    }
}

pub use bun_windows_sys::externs::windows_enable_stdio_inheritance;

/// With an open file source_fd, move it into the directory new_dir_fd with the name new_path_w.
/// Does not close the file descriptor.
///
/// For this to succeed
/// - source_fd must have been opened with access_mask=w.DELETE
/// - new_path_w must be the name of a file. it cannot be a path relative to new_dir_fd. see moveOpenedFileAtLoose
pub fn move_opened_file_at(
    src_fd: Fd,
    new_dir_fd: Fd,
    new_file_name: &[u16],
    replace_if_exists: bool,
) -> bun_sys::Result<()> {
    // FILE_RENAME_INFORMATION_EX and FILE_RENAME_POSIX_SEMANTICS require >= win10_rs1,
    // but FILE_RENAME_IGNORE_READONLY_ATTRIBUTE requires >= win10_rs5. We check >= rs5 here
    // so that we only use POSIX_SEMANTICS when we know IGNORE_READONLY_ATTRIBUTE will also be
    // supported in order to avoid either (1) using a redundant call that we can know in advance will return
    // STATUS_NOT_SUPPORTED or (2) only setting IGNORE_READONLY_ATTRIBUTE when >= rs5
    // and therefore having different behavior when the Windows version is >= rs1 but < rs5.
    // Bun's minimum supported Windows version is >= win10_rs5.

    debug_assert!(!new_file_name.contains(&(b'/' as u16))); // Call moveOpenedFileAtLoose

    const MAX_STRUCT_LEN: usize =
        size_of::<win32::FILE_RENAME_INFORMATION_EX>() + (bun_paths::PATH_MAX_WIDE * 2 - 1);
    type RenameInfo = win32::FILE_RENAME_INFORMATION_EX<{ bun_paths::PATH_MAX_WIDE }>;
    const _: () = assert!(MAX_STRUCT_LEN <= size_of::<RenameInfo>());

    let struct_len = size_of::<win32::FILE_RENAME_INFORMATION_EX>() - 1 + new_file_name.len() * 2;
    if struct_len > MAX_STRUCT_LEN {
        return bun_sys::Result::errno(E::ENAMETOOLONG, bun_sys::Tag::NtSetInformationFile);
    }

    let mut io_status_block: win32::IO_STATUS_BLOCK = bun_core::ffi::zeroed();

    let mut flags: ULONG =
        win32::FILE_RENAME_POSIX_SEMANTICS | win32::FILE_RENAME_IGNORE_READONLY_ATTRIBUTE;
    if replace_if_exists {
        flags |= win32::FILE_RENAME_REPLACE_IF_EXISTS;
    }
    let mut rename_info = RenameInfo {
        Flags: flags,
        RootDirectory: if bun_paths::is_absolute(new_file_name) {
            ptr::null_mut()
        } else {
            new_dir_fd.native()
        },
        FileNameLength: u32::try_from(new_file_name.len() * 2).expect("int cast"), // already checked error.NameTooLong
        FileName: const { [MaybeUninit::uninit(); _] },
    };
    rename_info.FileName[0].write(0); // stays if the name is empty
    rename_info.FileName[..new_file_name.len()].write_copy_of_slice(new_file_name);
    let mut rename_as = |class: win32::FileInformationClass, flags: ULONG| {
        rename_info.Flags = flags;
        // SAFETY: src_fd valid; rename_info spans struct_len bytes, checked above
        unsafe {
            ntdll::NtSetInformationFile(
                src_fd.native(),
                &mut io_status_block,
                (&raw mut rename_info).cast::<c_void>(),
                u32::try_from(struct_len).expect("int cast"), // already checked for error.NameTooLong
                class,
            )
        }
    };
    let mut rc = rename_as(win32::FileInformationClass::FileRenameInformationEx, flags);
    // exFAT and FAT32 only implement the legacy class, where `Flags` is `BOOLEAN ReplaceIfExists`.
    if rc == win32::ntstatus::INVALID_PARAMETER {
        rc = rename_as(
            win32::FileInformationClass::FileRenameInformation,
            ULONG::from(replace_if_exists),
        );
    }
    bun_sys::syslog!(
        "moveOpenedFileAt({} ->> {} '{}', {}) = {}",
        src_fd,
        new_dir_fd,
        bun_core::fmt::utf16(new_file_name),
        if replace_if_exists {
            "replace_if_exists"
        } else {
            "no flag"
        },
        format_args!("{:?}", rc)
    );

    #[cfg(debug_assertions)]
    if rc == win32::ntstatus::ACCESS_DENIED {
        bun_core::debug_warn!(
            "moveOpenedFileAt was called on a file descriptor without access_mask=w.DELETE",
        );
    }

    if rc == win32::ntstatus::SUCCESS {
        bun_sys::Result::success()
    } else {
        bun_sys::Result::errno(rc, bun_sys::Tag::NtSetInformationFile)
    }
}

/// Rename `old_path_w` (relative to `old_dir_fd`) to `new_path_w` (relative to
/// `new_dir_fd`) via NT file-information rename. Surfaces more error cases
/// than typical rename wrappers.
pub(crate) fn rename_at_w(
    old_dir_fd: Fd,
    old_path_w: &[u16],
    new_dir_fd: Fd,
    new_path_w: &[u16],
    replace_if_exists: bool,
) -> bun_sys::Result<()> {
    let src = bun_sys::CloseOnDrop::new('brk: {
        match bun_sys::open_file_at_windows(
            old_dir_fd,
            old_path_w,
            bun_sys::NtCreateFileOptions {
                access_mask: win32::SYNCHRONIZE
                    | win32::GENERIC_WRITE
                    | win32::DELETE
                    | win32::FILE_TRAVERSE,
                disposition: win32::FILE_OPEN,
                options: win32::FILE_SYNCHRONOUS_IO_NONALERT | win32::FILE_OPEN_REPARSE_POINT,
                ..Default::default()
            },
        ) {
            bun_sys::Result::Err(_) => {
                // retry, wtihout FILE_TRAVERSE flag
                match bun_sys::open_file_at_windows(
                    old_dir_fd,
                    old_path_w,
                    bun_sys::NtCreateFileOptions {
                        access_mask: win32::SYNCHRONIZE | win32::GENERIC_WRITE | win32::DELETE,
                        disposition: win32::FILE_OPEN,
                        options: win32::FILE_SYNCHRONOUS_IO_NONALERT
                            | win32::FILE_OPEN_REPARSE_POINT,
                        ..Default::default()
                    },
                ) {
                    bun_sys::Result::Err(err2) => return bun_sys::Result::Err(err2),
                    bun_sys::Result::Ok(fd) => break 'brk fd,
                }
            }
            bun_sys::Result::Ok(fd) => break 'brk fd,
        }
    });

    move_opened_file_at(src.fd(), new_dir_fd, new_path_w, replace_if_exists)
}

mod kernel32_2 {
    use super::*;
    unsafe extern "system" {
        /// No preconditions; allocates and returns the env block (or null).
        pub(super) safe fn GetEnvironmentStringsW() -> LPWSTR;
        pub(super) fn FreeEnvironmentStringsW(penv: LPWSTR) -> BOOL;
        pub(super) fn GetEnvironmentVariableW(
            lpName: LPCWSTR,
            lpBuffer: *mut WCHAR,
            nSize: DWORD,
        ) -> DWORD;
    }
}

/// A copy of the environment block: NUL-terminated strings, the last one empty.
pub(crate) struct EnvironmentStrings(ptr::NonNull<u16>);

impl EnvironmentStrings {
    pub(crate) fn get() -> Option<Self> {
        ptr::NonNull::new(kernel32_2::GetEnvironmentStringsW()).map(Self)
    }

    /// The whole block, including every NUL, and the number of NULs.
    pub(crate) fn measure(&self) -> (&[u16], usize) {
        let block = self.0.as_ptr();
        let (mut len, mut strings) = (0, 0);
        loop {
            // SAFETY: a string starts at `len`, because the previous one was not empty.
            let str_len = unsafe { bun_core::ffi::wcslen(block.add(len)) };
            len += str_len + 1;
            strings += 1;
            if str_len == 0 {
                break;
            }
        }
        // SAFETY: `len` units were just read, and the block lives until `drop`.
        (unsafe { core::slice::from_raw_parts(block, len) }, strings)
    }
}

impl Drop for EnvironmentStrings {
    fn drop(&mut self) {
        // SAFETY: from `GetEnvironmentStringsW`, and freed nowhere else.
        let rc = unsafe { kernel32_2::FreeEnvironmentStringsW(self.0.as_ptr()) };
        debug_assert!(rc != 0);
    }
}

/// Returns the length written (0 if `name` is not set), or the size needed if `buf` is too small.
pub fn GetEnvironmentVariableW(name: &WStr, buf: &mut [u16]) -> usize {
    // SAFETY: `name` is NUL-terminated; it writes at most `buf.len()` units.
    let rc = unsafe {
        kernel32_2::GetEnvironmentVariableW(name.as_ptr(), buf.as_mut_ptr(), buf.len() as DWORD)
    };
    rc as usize
}

/// `None` deletes the variable.
pub fn SetEnvironmentVariableW(name: &WStr, value: Option<&WStr>) -> Result<(), Win32Error> {
    check(kernel32::SetEnvironmentVariableW(
        name.into(),
        value.map(Into::into),
    ))
}

pub mod console;
pub mod env;
pub(crate) mod fs;
pub use fs::{
    HandleKind, InterruptibleIo, copy_expected_file, create_junction, current_umask, device_path,
    guess_handle, is_delete_pending, is_device_path, is_disk_file, is_same_object, mkdtemp,
    open_osfhandle, reopen_buffered, symlink_dir, verbatim_path,
};
mod interrupt;
pub use interrupt::Interrupt;
pub mod named_pipe;
mod nt;
mod pipe;
pub use pipe::{PipeDirection, PipeMode, PipePair, create_pipe_pair, open_pipe_file_system};
mod pipe_readers;
pub use pipe_readers::{PipeReaders, mark_concurrent_reader};
pub mod private_folder;
pub mod process;
mod resolver;
pub use resolver::AddrInfoList;
mod startup;
pub use startup::{configure_error_handling, disable_stdio_inheritance};
pub(crate) mod sync_io;
pub use sync_io::{StatusBlock, write_after_crash};

pub mod console_title;
pub mod cpu;
mod crash_dump;
mod network_interfaces;
pub use network_interfaces::network_interfaces;
pub mod process_info;
mod registry;
pub mod system;
mod user;
pub use user::home_directory;

// ──────────────────────────────────────────────────────────────────────────
// Additional surface unblocked for dependents.
// ──────────────────────────────────────────────────────────────────────────

/// `None` if `name` is unset or empty.
pub fn getenv_w(name: &WStr) -> Option<Vec<u16>> {
    getenv_w_allow_empty(name).filter(|value| !value.is_empty())
}

fn getenv_w_allow_empty(name: &WStr) -> Option<Vec<u16>> {
    fill_utf16_buf(|buffer| GetEnvironmentVariableW(name, buffer)).ok()
}

bun_core::declare_scope!(windowsUserUniqueId, visible);

// SetFilePointerEx referenced via the `pub use` at the top of this module.

#[cfg(test)]
mod tests {
    use super::{
        DeleteFileBun, DeleteFileOptions, E, EnvironmentStrings, Win32Error, Win32ErrorExt as _,
        check_len, system_volume_device,
    };
    use crate::{Error, Tag};

    /// A Win32 code with no entry in `SystemErrno::init_win32_error`.
    const UNMAPPED: Win32Error = Win32Error(0xFFFE);

    /// A failed Win32 call can leave a code with no row in the table (e.g.
    /// `ERROR_BAD_NET_NAME` from `CopyFileW` to a missing share) or 0; neither
    /// may read as success.
    #[test]
    fn to_e_never_success() {
        assert_eq!(Win32Error::FILE_NOT_FOUND.to_e(), E::ENOENT);
        assert_eq!(UNMAPPED.to_e(), E::EUNKNOWN);
        assert_eq!(Win32Error::SUCCESS.to_e(), E::EUNKNOWN);
        // `HRESULT_FROM_WIN32(ERROR_ACCESS_DENIED)` unwraps; other HRESULTs do not.
        assert_eq!(Win32Error::from_u32(0x8007_0005).to_e(), E::EPERM);
        assert_eq!(Win32Error::from_u32(0x8000_4005).to_e(), E::EUNKNOWN);
        assert_eq!(Win32Error::from_u32(5), Win32Error::ACCESS_DENIED);
        assert_eq!(
            Error::from_win32(UNMAPPED, Tag::open).get_errno(),
            E::EUNKNOWN
        );
        assert_eq!(
            Error::from_win32(Win32Error::ACCESS_DENIED, Tag::open).get_errno(),
            E::EPERM
        );
    }

    /// Outside an AppContainer this exercises the same open + NT/NONE split
    /// the lowbox fallback relies on; the system directory is always present.
    #[test]
    fn system_volume_device_resolves() {
        let (device, letter) = system_volume_device().expect("system volume");
        assert!((*letter as u8).is_ascii_uppercase());
        let prefix: Vec<u16> = "\\Device\\".encode_utf16().collect();
        assert!(device.starts_with(&prefix));
    }

    #[test]
    fn check_len_needs_room_for_the_nul() {
        assert_eq!(check_len(3, 4), Ok(3));
        assert_eq!(check_len(4, 4), Err(Win32Error::FILENAME_EXCED_RANGE));
        assert_eq!(check_len(5, 4), Err(Win32Error::FILENAME_EXCED_RANGE));
    }

    #[test]
    fn delete_file_bun_rejects_a_name_above_32767_units() {
        let name = vec![u16::from(b'a'); 32768];
        let err = DeleteFileBun(&name, DeleteFileOptions::default()).unwrap_err();
        assert_eq!(err.get_errno(), E::ENAMETOOLONG);
    }

    #[test]
    fn environment_strings_end_at_the_first_empty_string() {
        let environment = EnvironmentStrings::get().expect("environment block");
        let (block, _) = environment.measure();
        let first_empty = block.windows(2).position(|pair| pair == [0, 0]);
        assert_eq!(first_empty, Some(block.len() - 2));
    }
}
