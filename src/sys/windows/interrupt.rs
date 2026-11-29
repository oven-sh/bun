//! Ends the blocking I/O of another thread.

use core::ptr;
use std::os::windows::io::{AsRawHandle as _, HandleOrNull, OwnedHandle};

use bun_core::Mutex;
use bun_windows_sys::externs::IO_STATUS_BLOCK;

use super::kernel32::{CancelIoEx, GetCurrentThreadId, SetEvent};
use super::sync_io::Event;
use super::{BOOL, DWORD, FALSE, HANDLE};

#[link(name = "kernel32")]
unsafe extern "system" {
    safe fn CancelSynchronousIo(hThread: HANDLE) -> BOOL;
    safe fn OpenThread(
        dwDesiredAccess: DWORD,
        bInheritHandle: BOOL,
        dwThreadId: DWORD,
    ) -> HandleOrNull;
}

/// A request on an overlapped handle. The handle stays open while another thread can reach this.
#[derive(Clone, Copy, PartialEq)]
pub(super) struct PendingRequest {
    file: usize,
    status: usize,
}

impl PendingRequest {
    pub(super) fn new(file: HANDLE, status: *mut IO_STATUS_BLOCK) -> PendingRequest {
        PendingRequest {
            file: file.addr(),
            status: status.addr(),
        }
    }

    pub(super) fn cancel(self) {
        let file = ptr::without_provenance_mut(self.file);
        // SAFETY: `CancelIoEx` only compares the address of the request.
        unsafe { CancelIoEx(file, ptr::without_provenance_mut(self.status)) };
    }
}

/// A wait that `CancelSynchronousIo` does not end.
#[derive(Clone, Copy)]
enum Wait {
    Request(PendingRequest),
    Event(usize),
}

impl Wait {
    fn end(self) {
        match self {
            Wait::Request(request) => request.cancel(),
            Wait::Event(event) => _ = SetEvent(ptr::without_provenance_mut(event)),
        }
    }
}

#[derive(Default)]
struct State {
    is_set: bool,
    /// The thread in `run`.
    thread_id: Option<DWORD>,
    wait: Option<Wait>,
}

#[derive(Default)]
pub struct Interrupt(Mutex<State>);

impl Interrupt {
    /// Returns `None` if the interrupt was set before `io` started.
    pub fn run<R>(&self, io: impl FnOnce() -> R) -> Option<R> {
        {
            let mut state = self.0.lock();
            if state.is_set {
                return None;
            }
            state.thread_id = Some(GetCurrentThreadId());
        }
        let result = io();
        self.0.lock().thread_id = None;
        Some(result)
    }

    pub fn is_set(&self) -> bool {
        self.0.lock().is_set
    }

    /// Does not end I/O that has already started.
    pub fn set(&self) {
        self.0.lock().is_set = true;
    }

    /// Returns `true` once the thread has left `run`. The lock keeps it from starting unrelated I/O meanwhile.
    pub fn try_end(&self) -> bool {
        const THREAD_TERMINATE: DWORD = 1;
        let mut state = self.0.lock();
        state.is_set = true;
        let Some(thread_id) = state.thread_id else {
            return true;
        };
        if let Some(wait) = state.wait {
            wait.end();
        } else if let Ok(thread) =
            OwnedHandle::try_from(OpenThread(THREAD_TERMINATE, FALSE, thread_id))
        {
            CancelSynchronousIo(thread.as_raw_handle());
        }
        false
    }

    /// The kernel signals `event` when `request` has ended.
    pub(super) fn wait_for_request(&self, event: &Event, request: PendingRequest) {
        self.wait(event, Wait::Request(request));
    }

    pub(super) fn wait_for_signal(&self, event: &Event) {
        self.wait(event, Wait::Event(event.raw().addr()));
    }

    fn wait(&self, event: &Event, wait: Wait) {
        let mut state = self.0.lock();
        if state.is_set {
            wait.end();
        }
        state.wait = Some(wait);
        drop(state);
        event.wait();
        self.0.lock().wait = None;
    }
}
