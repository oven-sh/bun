use core::ffi::c_void;
use core::marker::PhantomData;

use crate::{JSGlobalObject, JSValue};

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

bun_opaque::owned_handle! {
    OwnedWeakImpl(WeakImpl) => Bun__WeakRef__delete;
}

unsafe extern "C" {
    fn Bun__WeakRef__delete(this: *mut WeakImpl);
    /// C++ stores `ctx` and passes it to the finalize callback of `ref_type`.
    safe fn Bun__WeakRef__new(
        global: &JSGlobalObject,
        value: JSValue,
        ref_type: WeakRefType,
        ctx: *const c_void,
    ) -> OwnedWeakImpl;
    safe fn Bun__WeakRef__get(this: &WeakImpl) -> JSValue;
    safe fn Bun__WeakRef__clear(this: &WeakImpl);
}

pub struct Weak<T> {
    r#ref: Option<OwnedWeakImpl>,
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
    pub fn create_passive(value: JSValue, global_this: &JSGlobalObject) -> Self {
        if value.is_empty() {
            return Self::default();
        }
        Self {
            r#ref: Some(Bun__WeakRef__new(
                global_this,
                value,
                WeakRefType::None,
                core::ptr::null(),
            )),
            _ctx: PhantomData,
        }
    }

    /// The finalize callback of `ref_type` borrows `ctx` as `&T`, so `ctx` must outlive the result and not move.
    pub fn create(
        value: JSValue,
        global_this: &JSGlobalObject,
        ref_type: WeakRefType,
        ctx: &T,
    ) -> Self {
        if value.is_empty() {
            return Self::default();
        }
        Self {
            r#ref: Some(Bun__WeakRef__new(
                global_this,
                value,
                ref_type,
                core::ptr::from_ref(ctx).cast(),
            )),
            _ctx: PhantomData,
        }
    }

    pub fn get(&self) -> Option<JSValue> {
        let result = Bun__WeakRef__get(self.r#ref.as_ref()?);
        if result.is_empty() {
            return None;
        }

        Some(result)
    }

    /// Clears the C++ slot; `self` keeps the (now empty) handle, so a shared ref suffices.
    pub fn clear(&self) {
        if let Some(r#ref) = &self.r#ref {
            Bun__WeakRef__clear(r#ref);
        }
    }
}
