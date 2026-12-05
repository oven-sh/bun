//! Threads that there can be many of.

use core::ffi::c_void;
use core::ptr;
use std::os::windows::io::{HandleOrNull, OwnedHandle};

use super::{BOOL, DWORD, ULONG};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateThread(
        lpThreadAttributes: *const c_void,
        dwStackSize: usize,
        lpStartAddress: unsafe extern "system" fn(*mut c_void) -> DWORD,
        lpParameter: *mut c_void,
        dwCreationFlags: DWORD,
        lpThreadId: *mut DWORD,
    ) -> HandleOrNull;
    safe fn SetThreadStackGuarantee(StackSizeInBytes: &mut ULONG) -> BOOL;
}

/// The allocation granularity. The stack grows from there.
pub const SMALL_COMMIT: usize = 64 * 1024;

/// `std::thread` commits what the executable's header asks for its main thread. The reserve is that of the header.
pub fn spawn_with_small_commit(run: Box<dyn FnOnce() + Send>) -> std::io::Result<()> {
    unsafe extern "system" fn start(run: *mut c_void) -> DWORD {
        // As `std::thread` does, for the handler that runs when the stack is used up.
        SetThreadStackGuarantee(&mut 0x5000);
        // SAFETY: the box that was given up below.
        unsafe { bun_core::heap::take(run.cast::<Box<dyn FnOnce() + Send>>())() };
        0
    }
    let run = bun_core::heap::into_raw(Box::new(run));
    // SAFETY: `start` takes `run`, which is `Send`.
    let thread = unsafe {
        CreateThread(
            ptr::null(),
            SMALL_COMMIT,
            start,
            run.cast(),
            0,
            ptr::null_mut(),
        )
    };
    OwnedHandle::try_from(thread).map(drop).map_err(|_| {
        let err = std::io::Error::last_os_error();
        // SAFETY: `start` does not run.
        unsafe { bun_core::heap::destroy(run) };
        err
    })
}
