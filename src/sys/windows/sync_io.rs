//! On a handle that was opened for overlapped I/O a request can outlast the call that starts it, and uses its buffers until it ends.

use core::cell::Cell;
use core::ptr;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::os::windows::io::{AsRawHandle as _, OwnedHandle};

use bun_windows_sys::externs::{IO_STATUS_BLOCK, NT_SUCCESS};

use super::device::ReadOrigin;
use super::interrupt::{Interrupt, PendingRequest};
use super::kernel32::{ReadFile, WaitForSingleObject, WriteFile};
use super::named_pipe::MAX_REMOTE_TRANSFER_LEN;
use super::{
    BOOL, DWORD, FILE_TYPE_PIPE, GetFileType, HANDLE, INFINITE, NTSTATUS, OVERLAPPED, Win32Error,
    nt, ntdll,
};
use crate::{Fd, IoVec, IoVecMut};

thread_local! {
    /// A thread waits for one request at a time.
    static SPARE_EVENT: Cell<Option<OwnedHandle>> = const { Cell::new(None) };
}

pub(super) struct Event(Option<OwnedHandle>);

impl Event {
    pub(super) fn acquire() -> Result<Event, Win32Error> {
        let spare = SPARE_EVENT.try_with(Cell::take).ok().flatten();
        spare
            .map_or_else(super::CreateEventW, Ok)
            .map(|event| Event(Some(event)))
    }

    pub(super) fn raw(&self) -> HANDLE {
        (self.0.as_ref()).map_or(ptr::null_mut(), OwnedHandle::as_raw_handle)
    }

    pub(super) fn wait(&self) {
        // The kernel uses the request's buffers until it signals the event.
        assert_eq!(WaitForSingleObject(self.raw(), INFINITE), 0);
    }
}

impl Drop for Event {
    fn drop(&mut self) {
        let _ = SPARE_EVENT.try_with(|spare| spare.set(self.0.take()));
    }
}

/// What the caller knows about a request.
#[derive(Clone, Copy, Default)]
pub(crate) struct Context<'a> {
    /// Such a handle needs no event, and passing one costs a reset and a signal per request.
    pub(super) is_synchronous: bool,
    pub(super) interrupt: Option<&'a Interrupt>,
}

impl Context<'_> {
    pub(crate) const SYNCHRONOUS: Self = Context {
        is_synchronous: true,
        interrupt: None,
    };

    fn acquire_event(self) -> Result<Option<Event>, Win32Error> {
        (!self.is_synchronous).then(Event::acquire).transpose()
    }

    fn is_interrupted(self) -> bool {
        self.interrupt.is_some_and(Interrupt::is_set)
    }
}

/// An `IO_STATUS_BLOCK` that the kernel writes after the initiating call has returned.
#[repr(C)]
#[derive(Default)]
pub struct StatusBlock {
    Status: AtomicUsize,
    Information: AtomicUsize,
}

bun_core::assert_ffi_layout!(StatusBlock = IO_STATUS_BLOCK; Status, Information);

impl StatusBlock {
    fn new_pending() -> StatusBlock {
        let this = StatusBlock::default();
        this.set(NTSTATUS::PENDING, 0);
        this
    }

    pub fn as_ptr(&self) -> *mut IO_STATUS_BLOCK {
        ptr::from_ref(self).cast_mut().cast()
    }

    pub fn set(&self, status: NTSTATUS, information: usize) {
        self.Status.store(status.0 as usize, Ordering::Relaxed);
        self.Information.store(information, Ordering::Relaxed);
    }

    /// The kernel writes `Status` after `Information`.
    pub fn get(&self) -> (NTSTATUS, usize) {
        let status = NTSTATUS(self.Status.load(Ordering::Acquire) as u32);
        (status, self.Information.load(Ordering::Relaxed))
    }
}

/// Returns when the request that `start` makes on `handle` has ended. `start` passes the given event, which may be null, and no APC routine or context, so no completion port hears of it.
pub(crate) fn complete(
    handle: HANDLE,
    context: Context<'_>,
    start: impl FnOnce(HANDLE, *mut IO_STATUS_BLOCK) -> NTSTATUS,
) -> (NTSTATUS, usize) {
    complete_read(handle, context, None, start)
}

fn complete_read(
    handle: HANDLE,
    context: Context<'_>,
    origin: Option<&ReadOrigin>,
    start: impl FnOnce(HANDLE, *mut IO_STATUS_BLOCK) -> NTSTATUS,
) -> (NTSTATUS, usize) {
    let Ok(event) = context.acquire_event() else {
        return (NTSTATUS::INSUFFICIENT_RESOURCES, 0);
    };
    let io = StatusBlock::new_pending();
    let status = start(
        event.as_ref().map_or(ptr::null_mut(), Event::raw),
        io.as_ptr(),
    );
    if status != NTSTATUS::PENDING {
        return (status, io.get().1);
    }
    wait_for_request(handle, &io, event.as_ref(), context.interrupt, origin)
}

fn wait_for_request(
    handle: HANDLE,
    io: &StatusBlock,
    event: Option<&Event>,
    interrupt: Option<&Interrupt>,
    origin: Option<&ReadOrigin>,
) -> (NTSTATUS, usize) {
    let request = PendingRequest::new(handle, io.as_ptr());
    let wait = || match (event, interrupt) {
        (Some(event), Some(interrupt)) => interrupt.wait_for_request(event, request),
        (Some(event), None) => event.wait(),
        // Other code has closed the handle, and its value was reused.
        (None, _) => _ = WaitForSingleObject(handle, INFINITE),
    };
    match origin {
        Some(origin) => origin.wait_for_read(request, wait),
        None => wait(),
    }
    let result = io.get();
    assert_ne!(result.0, NTSTATUS::PENDING);
    result
}

/// [`complete`] for a call of kernel32. The offset in the `OVERLAPPED` is 0.
pub(crate) fn complete_overlapped(
    start: impl FnOnce(*mut OVERLAPPED) -> BOOL,
) -> Result<(), Win32Error> {
    let mut overlapped: OVERLAPPED = bun_core::ffi::zeroed();
    let event = Event::acquire()?;
    // The low bit keeps the request from a completion port.
    overlapped.hEvent = event.raw().map_addr(|handle| handle | 1);
    match super::check(start(&raw mut overlapped)) {
        Err(Win32Error::IO_PENDING) => event.wait(),
        result => return result,
    }
    transferred((NTSTATUS(overlapped.Internal as u32), 0)).map(|_| ())
}

fn transferred((status, bytes): (NTSTATUS, usize)) -> Result<usize, Win32Error> {
    if NT_SUCCESS(status) {
        return Ok(bytes);
    }
    Err(Win32Error::from_ntstatus(status))
}

/// A console is never overlapped, and terminals such as ConEmu hook `ReadFile` and `WriteFile` for it.
fn is_console(handle: HANDLE) -> bool {
    use bun_core::output::{is_stderr_tty, is_stdin_tty, is_stdout_tty};
    (is_stdout_tty() && handle == Fd::stdout().native())
        || (is_stderr_tty() && handle == Fd::stderr().native())
        || (is_stdin_tty() && handle == Fd::stdin().native())
}

/// Issues one request per chunk. After a partial transfer, an error is left for the next call to report.
fn transfer_chunks(
    chunks: impl Iterator<Item = (*mut u8, usize)>,
    offset: Option<i64>,
    context: Context<'_>,
    mut request: impl FnMut(*mut u8, DWORD, *const i64) -> Result<usize, Win32Error>,
) -> Result<usize, Win32Error> {
    let mut total = 0;
    for (base, len) in chunks {
        let offset = offset.map(|offset| offset.saturating_add_unsigned(total as u64));
        let offset = offset.as_ref().map_or(ptr::null(), ptr::from_ref);
        // A `CancelSynchronousIo` that raced with the previous request's completion would wait for this request.
        let result = if context.is_interrupted() {
            Err(Win32Error::OPERATION_ABORTED)
        } else {
            request(base, len as DWORD, offset)
        };
        match result {
            Ok(bytes) if bytes < len => return Ok(total + bytes),
            Ok(_) => total += len,
            Err(_) if total > 0 => break,
            Err(error) => return Err(error),
        }
    }
    Ok(total)
}

/// `ReadFile`, but the end of a file is `HANDLE_EOF` with or without an offset.
pub(crate) fn readv(
    handle: HANDLE,
    vecs: &[IoVecMut<'_>],
    offset: Option<i64>,
    context: Context<'_>,
    origin: Option<&ReadOrigin>,
) -> Result<usize, Win32Error> {
    let null = ptr::null_mut();
    let is_console = is_console(handle);
    let chunks = IoVecMut::chunks(vecs).inspect(|_| {
        if let Some((origin, interrupt)) = origin.zip(context.interrupt) {
            origin.wait_for_queued_writes(handle, interrupt);
        }
    });
    transfer_chunks(chunks, offset, context, |buf, len, offset| {
        if is_console {
            let mut read = 0;
            // SAFETY: `buf` is writable for `len` bytes, and the call is synchronous.
            let rc = unsafe { ReadFile(handle, buf, len, &raw mut read, null) };
            return super::check(rc).map(|()| read as usize);
        }
        let result = complete_read(handle, context, origin, |event, io| {
            // SAFETY: `buf` is writable for `len` bytes, and `io` is live, until `complete_read` returns.
            unsafe {
                ntdll::NtReadFile(
                    handle,
                    event,
                    null,
                    null,
                    io,
                    buf.cast(),
                    len,
                    offset,
                    ptr::null(),
                )
            }
        });
        match result {
            (NTSTATUS::CANCELLED, _)
                if origin.is_some_and(ReadOrigin::is_closed) && !context.is_interrupted() =>
            {
                Err(Win32Error::BROKEN_PIPE)
            }
            // A partial message read: the next read returns the remainder.
            (NTSTATUS::BUFFER_OVERFLOW, bytes) => Ok(bytes),
            result => transferred(result),
        }
    })
}

/// `WriteFile`.
pub(crate) fn writev(
    handle: HANDLE,
    vecs: &[IoVec<'_>],
    offset: Option<i64>,
    context: Context<'_>,
) -> Result<usize, Win32Error> {
    let null = ptr::null_mut();
    let is_console = is_console(handle);
    transfer_chunks(IoVec::chunks(vecs), offset, context, |buf, len, offset| {
        if is_console {
            let mut written = 0;
            // SAFETY: `buf` is readable for `len` bytes, and the call is synchronous.
            let rc = unsafe { WriteFile(handle, buf, len, &raw mut written, null) };
            return super::check(rc).map(|()| written as usize);
        }
        // SAFETY: `buf` is readable for `len` bytes, and `offset` is null or from `transfer_chunks`.
        transferred(unsafe { write(handle, buf, len, offset, context) })
    })
}

/// SAFETY: `buf` is readable for `len` bytes, and `offset` is null or readable.
pub(super) unsafe fn write(
    handle: HANDLE,
    buf: *const u8,
    len: DWORD,
    offset: *const i64,
    context: Context<'_>,
) -> (NTSTATUS, usize) {
    let issue_write = |len| {
        complete(handle, context, |event, io| {
            let null = ptr::null_mut();
            // SAFETY: fn contract. It holds, and `io` is live, until `complete` returns.
            unsafe {
                ntdll::NtWriteFile(
                    handle,
                    event,
                    null,
                    null,
                    io,
                    buf.cast(),
                    len,
                    offset,
                    ptr::null(),
                )
            }
        })
    };
    match issue_write(len) {
        (NTSTATUS::INVALID_PARAMETER, _)
            if len as usize > MAX_REMOTE_TRANSFER_LEN && GetFileType(handle) == FILE_TYPE_PIPE =>
        {
            issue_write(MAX_REMOTE_TRANSFER_LEN as DWORD)
        }
        result => result,
    }
}

/// For the crash handler: the first use of `SPARE_EVENT` locks and allocates.
pub fn write_after_crash(fd: Fd, bytes: &[u8]) {
    let handle = fd.native();
    if is_console(handle) || nt::is_synchronous(handle) == Ok(true) {
        let _ = writev(handle, &[IoVec::new(bytes)], None, Context::SYNCHRONOUS);
    } else if let Ok(event) = super::CreateEventW() {
        let null = ptr::null_mut();
        let io = StatusBlock::new_pending();
        // SAFETY: `bytes` and `io` are live until the event is signaled.
        let status = unsafe {
            ntdll::NtWriteFile(
                handle,
                event.as_raw_handle(),
                null,
                null,
                io.as_ptr(),
                bytes.as_ptr().cast(),
                bytes.len().min(crate::MAX_COUNT) as DWORD,
                ptr::null(),
                ptr::null(),
            )
        };
        if status == NTSTATUS::PENDING {
            WaitForSingleObject(event.as_raw_handle(), INFINITE);
        }
    }
}
