//! Shared-memory threads (`new Thread(fn)`). `docs/Threads.md` in JavaScriptCore has the rules.

use core::marker::PhantomData;
use core::ptr::NonNull;
use core::sync::atomic::AtomicU8;

pub use bun_core::js_threads::{Blocking, enabled};
pub use runner::{Group, PostedFunction, owner_of, post, post_to_owner, post_to_root};

#[path = "js_threads/loader.rs"]
mod loader;
#[path = "js_threads/runner.rs"]
pub mod runner;
#[path = "js_threads/settings.rs"]
mod settings;

use crate::{JSGlobalObject, JSValue, JsError};

unsafe extern "C" {
    safe fn Bun__JSThreads__areEnabled() -> bool;
    safe fn Bun__JSThreads__enterBlocking() -> u64;
    safe fn Bun__JSThreads__leaveBlocking(token: u64);
    safe fn Bun__JSThreads__lockCell(value: JSValue, shared: bool) -> Option<NonNull<AtomicU8>>;
    safe fn Bun__JSThreads__lockWord(word: &AtomicU8);
    fn Bun__JSThreads__unlockWord(word: NonNull<AtomicU8>);
    safe fn Bun__JSThreads__isInHeapOfThisThread(value: JSValue) -> bool;
    safe fn Bun__JSThreads__createConcurrentAccessError(
        global: &JSGlobalObject,
        message: &bun_core::String,
    ) -> JSValue;
}

pub(crate) fn did_initialize_engine() {
    if Bun__JSThreads__areEnabled() {
        bun_core::js_threads::did_enable(bun_core::js_threads::BlockingHooks {
            enter: || Bun__JSThreads__enterBlocking(),
            leave: |token| Bun__JSThreads__leaveBlocking(token),
        });
    }
}

// HOST_EXPORT(Bun__JSThreads__areRequested, c)
pub fn are_requested() -> bool {
    bun_core::js_threads::is_requested()
}

/// One of `JSC::ThreadLocks`, held. It is recursive, and it is let go while this thread runs
/// JavaScript or is [`Blocking`]. So it keeps other threads out exactly where code that was written
/// for one thread expects nothing to change, and it is no reason to have a `&mut`.
#[must_use]
pub struct Locker<'a> {
    word: Option<NonNull<AtomicU8>>,
    _lock: PhantomData<&'a AtomicU8>,
}

impl Locker<'_> {
    pub const NONE: Self = Self {
        word: None,
        _lock: PhantomData,
    };

    /// `JSC::CellLocker`. Does nothing if the value is not a cell.
    #[inline]
    pub fn cell(value: JSValue) -> Self {
        Self::of_cell(value, false)
    }

    /// `JSC::SharedCellLocker`, for code that changes nothing.
    #[inline]
    pub fn shared_cell(value: JSValue) -> Self {
        Self::of_cell(value, true)
    }

    #[inline]
    fn of_cell(value: JSValue, shared: bool) -> Self {
        Self {
            word: if enabled() {
                Bun__JSThreads__lockCell(value, shared)
            } else {
                None
            },
            _lock: PhantomData,
        }
    }
}

impl Drop for Locker<'_> {
    #[inline]
    fn drop(&mut self) {
        if let Some(word) = self.word {
            // SAFETY: this thread locked it. A `SharedStateLock` is borrowed, and the pointer into a
            // cell, which is on this stack, keeps the cell alive.
            unsafe { Bun__JSThreads__unlockWord(word) };
        }
    }
}

/// `JSC::SharedStateLock`: the lock of a cell, for state that is not one.
#[derive(Default)]
#[repr(transparent)]
pub struct SharedStateLock(AtomicU8);

impl SharedStateLock {
    pub const fn new() -> Self {
        Self(AtomicU8::new(0))
    }

    #[inline]
    pub fn lock(&self) -> Locker<'_> {
        Locker {
            word: enabled().then(|| {
                Bun__JSThreads__lockWord(&self.0);
                NonNull::from(&self.0)
            }),
            _lock: PhantomData,
        }
    }
}

/// Whether this native thread allocated the cell, and so will finalize it. True for what is not a cell.
#[inline]
pub fn is_in_heap_of_this_thread(value: JSValue) -> bool {
    !enabled() || Bun__JSThreads__isInHeapOfThisThread(value)
}

/// Only if threads are [`enabled`].
#[cold]
pub fn throw_concurrent_access_error(global: &JSGlobalObject, message: &str) -> JsError {
    global.throw_value(create_concurrent_access_error(global, message))
}

pub(crate) fn create_concurrent_access_error(global: &JSGlobalObject, message: &str) -> JSValue {
    let message = bun_core::String::clone_utf8(message.as_bytes());
    Bun__JSThreads__createConcurrentAccessError(global, &message)
}
