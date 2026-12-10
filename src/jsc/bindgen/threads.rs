//! "Threads" in `docs/project/bindgen.mdx`.

use core::ffi::c_void;


use super::{Error, JsHeap, JsInstance, JsLocal, JsWrapper};
use crate::{JSValue,  VmHandle, WrapperGuard, js_threads};

unsafe extern "C" {
    fn Bun__Bindgen__forThisThread(cell: JSValue) -> JSValue;
    fn Bun__Bindgen__retainOwningThread(cell: JSValue) -> *const c_void;
    safe fn Bun__Bindgen__suspendLocks() -> u32;
    fn Bun__Bindgen__resumeLocks(token: u32);
}

impl JSValue {
    /// Whether it is a cell that another thread has allocated.
    #[inline]
    pub fn belongs_to_another_thread(self) -> bool {
        js_threads::enabled() && !js_threads::is_in_heap_of_this_thread(self)
    }

    /// This thread's stand-in for another thread's `AbortSignal` or `Performance`, which the value
    /// keeps alive. Any other value as it is.
    #[inline]
    pub fn or_stand_in(self) -> JSValue {
        if !self.belongs_to_another_thread() {
            return self;
        }
        // SAFETY: only a cell belongs to a thread.
        let stand_in = unsafe { Bun__Bindgen__forThisThread(self) };
        if stand_in.is_empty() { self } else { stand_in }
    }

    #[inline]
    pub fn payload_or_stand_in<T: JsInstance>(&self) -> Option<WrapperGuard<'_, T>> {
        let usable: JsLocal<'_> = JsLocal::from_raw(self.or_stand_in());
        usable.as_wrapper().map(JsWrapper::payload_guard)
    }
}

impl<T> JsWrapper<'_, T> {
    pub fn owning_thread(self) -> VmHandle {
        // SAFETY: a wrapper is a cell, and C++ has counted the reference.
        unsafe { VmHandle::from_ref(Bun__Bindgen__retainOwningThread(self.to_js()).cast()) }
    }
}

impl<'a> JsHeap<'a> {
    #[cold]
    pub fn concurrent_access_error(&self, message: &str) -> Error<'a> {
        let error = js_threads::create_concurrent_access_error(self.global_object(), message);
        Error::from_value(JsLocal::new(self, error))
    }
}

/// Lets other threads at the receiver of a `"locked"` member that is done with it.
pub fn without_locks<R>(f: impl FnOnce() -> R) -> R {
    let token = Bun__Bindgen__suspendLocks();
    let result = f();
    // SAFETY: from the call above, and `f` has unlocked what it has locked.
    unsafe { Bun__Bindgen__resumeLocks(token) };
    result
}

pub const fn assert_usable_by_any_thread<T: Sync>() {}

pub const fn assert_usable_under_a_lock<T: Send>() {}
