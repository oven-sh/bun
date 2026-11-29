use core::ffi::c_void;
use core::marker::PhantomData;
use core::ptr::NonNull;

use crate::{JSGlobalObject, JSObject, JSValue};

#[repr(u32)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum WeakRefType {
    None = 0,
    FetchResponse = 1,
    PostgreSQLQueryClient = 2,
}

bun_opaque::opaque_handle! {
    /// Opaque FFI handle (C++ `Bun::WeakRef`).
    struct WeakImpl;
}

unsafe extern "C" {
    fn Bun__WeakRef__delete(this: NonNull<WeakImpl>);
    fn Bun__WeakRef__new(
        global: &JSGlobalObject,
        value: JSValue,
        ref_type: WeakRefType,
        ctx: *mut c_void,
    ) -> NonNull<WeakImpl>;
    fn Bun__WeakRef__get(this: NonNull<WeakImpl>) -> JSValue;
    fn Bun__WeakRef__clear(this: NonNull<WeakImpl>);
}

pub struct Weak<T> {
    r#ref: Option<NonNull<WeakImpl>>,
    _ctx: PhantomData<*mut T>,
}

impl<T> Default for Weak<T> {
    fn default() -> Self {
        Self {
            r#ref: None,
            _ctx: PhantomData,
        }
    }
}

impl<T> Weak<T> {
    /// A weak handle with no finalize callback. `get()` reads `None` from the
    /// moment GC reaps the referent, before any sweep runs cell destructors.
    pub fn create_passive(value: &JSObject, global_this: &JSGlobalObject) -> Self {
        let value = value.to_js();
        // SAFETY: an object; there is no finalize callback.
        unsafe { Self::create(value, global_this, WeakRefType::None, core::ptr::null_mut()) }
    }

    /// SAFETY: `value` is empty or an object; `ctx` is what the finalize callback of `ref_type` takes, until the handle is cleared or dropped.
    pub unsafe fn create(
        value: JSValue,
        global_this: &JSGlobalObject,
        ref_type: WeakRefType,
        ctx: *mut T,
    ) -> Self {
        if value.is_empty() {
            return Self::default();
        }
        Self {
            // SAFETY: fn contract; `value` is not empty.
            r#ref: Some(unsafe { Bun__WeakRef__new(global_this, value, ref_type, ctx.cast()) }),
            _ctx: PhantomData,
        }
    }

    pub fn get(&self) -> Option<JSValue> {
        let r#ref = self.r#ref?;
        // SAFETY: only `drop` deletes it.
        let result = unsafe { Bun__WeakRef__get(r#ref) };
        if result.is_empty() {
            return None;
        }

        Some(result)
    }

    /// Clears the C++ slot; `self` keeps the (now empty) handle, so a shared ref suffices.
    pub fn clear(&self) {
        let Some(r#ref) = self.r#ref else {
            return;
        };
        // SAFETY: only `drop` deletes it.
        unsafe { Bun__WeakRef__clear(r#ref) };
    }
}

impl<T> Drop for Weak<T> {
    fn drop(&mut self) {
        let Some(r#ref) = self.r#ref else {
            return;
        };
        self.r#ref = None;
        // SAFETY: `r#ref` was live; we just took ownership and are deleting it.
        unsafe { Bun__WeakRef__delete(r#ref) };
    }
}
