//! A file that the process removes if it ends before the file is finished.

#[cfg(unix)]
use core::ffi::c_int;
use core::iter;
use core::ptr;
use core::sync::atomic::{AtomicBool, AtomicPtr, Ordering};

use crate::Mutex;
#[cfg(unix)]
use crate::signal::replace_interruption_handlers;
#[cfg(unix)]
use crate::{Fd, ZBox, ZStr};
#[cfg(windows)]
use crate::{WStr, WStrRef};
#[cfg(unix)]
use libc::sighandler_t;

struct Entry {
    path: OwnedPath,
    is_finished: AtomicBool,
    previous: Option<&'static Entry>,
}

/// Null, or a leaked entry: a signal handler may read it at any time.
static LAST: AtomicPtr<Entry> = AtomicPtr::new(ptr::null_mut());
static ADDING: Mutex<()> = Mutex::new(());

fn last() -> Option<&'static Entry> {
    // SAFETY: an entry is never freed, and only `is_finished` changes.
    unsafe { LAST.load(Ordering::Acquire).as_ref() }
}

/// Its file is removed if the process exits, or is ended by a signal that the program doesn't handle, before this drops.
#[must_use]
pub struct UnfinishedFile(&'static Entry);

impl UnfinishedFile {
    /// To be called before the file is made. `directory` stays open until this drops.
    #[cfg(unix)]
    pub fn new(directory: Fd, name: &ZStr) -> Self {
        let name = ZBox::from_bytes(name.as_bytes());
        let file = Self::add(OwnedPath { directory, name });
        let end_process: extern "C" fn(c_int) -> ! = crate::Global::Bun__raiseDefaultAction;
        // SAFETY: it's async-signal-safe.
        unsafe { replace_interruption_handlers(libc::SIG_DFL, end_process as sighandler_t) };
        file
    }

    /// To be called before the file is made.
    #[cfg(windows)]
    pub fn new(path: &WStr) -> Self {
        let mut path = path.as_slice().to_vec();
        path.push(0);
        Self::add(OwnedPath(path))
    }

    fn add(path: OwnedPath) -> Self {
        let _guard = ADDING.lock();
        let entry = Box::leak(Box::new(Entry {
            path,
            is_finished: AtomicBool::new(false),
            previous: last(),
        }));
        LAST.store(entry, Ordering::Release);
        crate::add_exit_callback(remove_unfinished_files);
        Self(entry)
    }
}

impl Drop for UnfinishedFile {
    fn drop(&mut self) {
        self.0.is_finished.store(true, Ordering::Release);
    }
}

/// Async-signal-safe.
pub extern "C" fn remove_unfinished_files() {
    for entry in iter::successors(last(), |entry| entry.previous) {
        if !entry.is_finished.load(Ordering::Acquire) {
            entry.path.remove();
        }
    }
}

#[cfg(unix)]
struct OwnedPath {
    directory: Fd,
    name: ZBox,
}

#[cfg(unix)]
impl OwnedPath {
    fn remove(&self) {
        // SAFETY: the name ends with a NUL.
        unsafe { libc::unlinkat(self.directory.native(), self.name.as_ptr().cast(), 0) };
    }
}

/// With a NUL at the end.
#[cfg(windows)]
struct OwnedPath(Vec<u16>);

#[cfg(windows)]
impl OwnedPath {
    fn remove(&self) {
        use bun_windows_sys::{BOOL, FALSE, Win32Error};
        #[link(name = "kernel32")]
        unsafe extern "system" {
            safe fn DeleteFileW(path: WStrRef<'_>) -> BOOL;
        }
        let path = WStr::from_slice_with_nul(&self.0);
        // `CopyFileW` lets nobody else delete the file that it writes.
        for _ in 0..100 {
            if DeleteFileW(path.into()) != FALSE
                || Win32Error::get() != Win32Error::SHARING_VIOLATION
            {
                return;
            }
            std::thread::sleep(core::time::Duration::from_millis(10));
        }
    }
}
