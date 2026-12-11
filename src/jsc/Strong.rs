//! Holds a strong reference to a JS value, protecting it from garbage
//! collection. This type implies there is always a valid value held.
//! For a strong that may be empty (to reuse allocation), use `Optional`.

use core::cell::Cell;
use core::ffi::c_void;
use core::ptr::NonNull;

use bun_ptr::CellExt as _;

use crate::{JSGlobalObject, JSValue};

// Note: field renamed from `impl` (Rust keyword) to `handle`.
pub struct Strong {
    handle: Impl,
    // NonNull<T> is already !Send + !Sync, matching the requirement that
    // Strong must be dropped on the JS thread (the StrongRootBlock list hangs
    // off the per-VM JSVMClientData).
}

impl Strong {
    /// Hold a strong reference to a JavaScript value. Released on `Drop`.
    pub fn create(value: JSValue, global: &JSGlobalObject) -> Strong {
        debug_assert!(!value.is_empty());
        Strong {
            handle: Impl::init(global, value),
        }
    }

    /// Unlike [`create`](Self::create), this does not [`publish`](crate::js_threads::publish) the value.
    ///
    /// # Safety
    /// No other `Thread` may read the handle, unless the value has been published.
    pub unsafe fn create_for_this_thread(value: JSValue, global: &JSGlobalObject) -> Strong {
        debug_assert!(!value.is_empty());
        Strong {
            handle: Impl::init_for_this_thread(global, value),
        }
    }

    pub fn get(&self) -> JSValue {
        let result = *self.handle.get();
        debug_assert!(!result.is_empty());
        result
    }

    /// Set a new value for the strong reference.
    pub fn set(&mut self, global: &JSGlobalObject, new_value: JSValue) {
        debug_assert!(!new_value.is_empty());
        self.handle.set(global, new_value);
    }
}

impl Drop for Strong {
    /// Release the strong reference.
    fn drop(&mut self) {
        // SAFETY: the last use of `self.handle`.
        unsafe { self.handle.destroy() };
    }
}

/// Holds a strong reference to a JS value, protecting it from garbage
/// collection. When not holding a value, the strong may still be allocated.
// Note: field renamed from `impl` (Rust keyword) to `handle`.
// `#[repr(transparent)]` over a single nullable pointer keeps this FFI-safe
// when embedded in `extern "C"` structs.
#[repr(transparent)]
#[derive(Default)]
pub struct Optional {
    handle: Option<Impl>,
}

impl Optional {
    /// # Safety
    /// See [`Strong::create_for_this_thread`].
    pub(crate) unsafe fn create_for_this_thread(value: JSValue, global: &JSGlobalObject) -> Self {
        Optional {
            handle: Some(Impl::init_for_this_thread(global, value)),
        }
    }

    pub const fn empty() -> Optional {
        Optional { handle: None }
    }

    /// Hold a strong reference to a JavaScript value. Released on `Drop` or `clear`.
    pub fn create(value: JSValue, global: &JSGlobalObject) -> Optional {
        if !value.is_empty() {
            Optional {
                handle: Some(Impl::init(global, value)),
            }
        } else {
            Optional::empty()
        }
    }

    /// Clears the value, but does not de-allocate the Strong reference.
    pub fn clear_without_deallocation(&mut self) {
        let Some(r) = &mut self.handle else { return };
        r.clear();
    }

    pub fn get(&self) -> Option<JSValue> {
        self.as_ref().copied()
    }

    pub(crate) fn as_ref(&self) -> Option<&JSValue> {
        let result = self.handle.as_ref()?.get();
        if result.is_empty() {
            return None;
        }
        Some(result)
    }

    pub fn swap(&mut self) -> JSValue {
        let Some(imp) = &mut self.handle else {
            return JSValue::ZERO;
        };
        let result = *imp.get();
        if result.is_empty() {
            return JSValue::ZERO;
        }
        imp.clear();
        result
    }

    pub fn has(&self) -> bool {
        let Some(r) = &self.handle else { return false };
        !r.get().is_empty()
    }

    pub fn try_swap(&mut self) -> Option<JSValue> {
        let result = self.swap();
        if result.is_empty() {
            return None;
        }
        Some(result)
    }

    pub fn set(&mut self, global: &JSGlobalObject, value: JSValue) {
        let Some(r) = &mut self.handle else {
            if value.is_empty() {
                return;
            }
            self.handle = Some(Impl::init(global, value));
            return;
        };
        r.set(global, value);
    }
}

impl Drop for Optional {
    /// Frees memory for the underlying Strong reference.
    fn drop(&mut self) {
        let Some(r) = self.handle.take() else { return };
        // SAFETY: the last use of `r`.
        unsafe { r.destroy() };
    }
}

/// An optional `Strong` that is set and cleared through `&self`.
#[derive(Default)]
pub struct StrongCell(Cell<Option<Strong>>);

impl From<Option<Strong>> for StrongCell {
    fn from(value: Option<Strong>) -> StrongCell {
        StrongCell(Cell::new(value))
    }
}

impl StrongCell {
    pub fn get(&self) -> Option<JSValue> {
        self.0.with_taken(|value| value.as_ref().map(Strong::get))
    }

    pub fn is_some(&self) -> bool {
        self.0.with_taken(|value| value.is_some())
    }

    pub fn set(&self, value: Strong) {
        self.0.set(Some(value));
    }

    pub fn clear(&self) {
        self.0.set(None);
    }
}

/// One occupied slot in a `Bun::StrongRootBlock`; see StrongRef.cpp.
#[repr(transparent)]
struct Impl(NonNull<c_void>);

impl Impl {
    // Low 48 bits of the handle point at the `WriteBarrier<Unknown>` slot (a
    // `JSC::JSValue`); see `encodeStrongRef` in StrongRef.cpp.
    const SLOT_MASK: usize = (1usize << 48) - 1;

    #[inline(always)]
    fn slot_ptr(&self) -> *mut JSValue {
        (self.0.as_ptr() as usize & Self::SLOT_MASK) as *mut JSValue
    }

    fn init(global: &JSGlobalObject, value: JSValue) -> Impl {
        crate::mark_binding!();
        Bun__StrongRef__new(global, value).expect("Bun__StrongRef__new returned null")
    }

    fn init_for_this_thread(global: &JSGlobalObject, value: JSValue) -> Impl {
        Bun__StrongRef__newForThisThread(global, value).expect("Bun__StrongRef__new returned null")
    }

    #[inline(always)]
    fn get(&self) -> &JSValue {
        // SAFETY: StrongRef.cpp guarantees the low 48 bits address a live
        // `WriteBarrier<Unknown>`, which is an `EncodedJSValue`, for the lifetime of the handle.
        // Writing to it takes `&mut self`.
        unsafe { &*self.slot_ptr() }
    }

    fn set(&mut self, global: &JSGlobalObject, value: JSValue) {
        crate::mark_binding!();
        // SAFETY: same slot-pointer invariant as `get`.
        unsafe { Bun__StrongRef__set(self.0, global, value) };
    }

    #[inline(always)]
    fn clear(&mut self) {
        // SAFETY: same slot-pointer invariant as `get`; clearing holds no
        // barrier (WriteBarrier<Unknown>::clear() just stores encoded 0).
        unsafe { self.slot_ptr().write(JSValue::ZERO) };
    }

    /// SAFETY: `self` is not used again.
    unsafe fn destroy(&self) {
        crate::mark_binding!();
        if cfg!(debug_assertions) {
            assert!(
                (self.0.as_ptr() as usize) >= 0x10000,
                "Strong<Impl>* corrupted ({:p}); owning struct was overwritten",
                self.0,
            );
        }
        // destructOnExit / WebWorker__teardownJSCVM unprotect the global and
        // run a final full GC whose sweep-time finalizers (and
        // deinit_runtime_state after ~VM) can drop `Strong`s; past that point
        // the encoded StrongRootBlock cell may be unmarked or the heap freed.
        // `is_shutting_down` is set before either path reaches the final
        // collection, and the handle carries no allocation, so skipping the
        // slot release is the whole of teardown. The Rust VM TLS outlives ~VM.
        match crate::virtual_machine::VirtualMachine::get_or_null() {
            Some(vm) => {
                if vm.is_shutting_down() {
                    return;
                }
            }
            None => {
                // Off the JS thread. `Strong` is !Send, so reaching here means
                // an `unsafe impl Send` wrapper carried one by value and
                // dropped it on a pool thread; the slot (and its rooted value)
                // leak until that VM's teardown. The block bitset/count are
                // not thread-safe to touch here. Flag in debug so the owning
                // wrapper can queue the drop back to the JS thread instead.
                debug_assert!(
                    false,
                    "bun_jsc::Strong dropped off the JS thread; slot leaks"
                );
                return;
            }
        }
        // SAFETY: fn contract; C++ releases the block slot that the handle encodes.
        unsafe { Bun__StrongRef__delete(self.0) };
    }
}

unsafe extern "C" {
    fn Bun__StrongRef__delete(this: NonNull<c_void>);
    safe fn Bun__StrongRef__new(global: &JSGlobalObject, value: JSValue) -> Option<Impl>;
    safe fn Bun__StrongRef__newForThisThread(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> Option<Impl>;
    fn Bun__StrongRef__set(this: NonNull<c_void>, global: &JSGlobalObject, value: JSValue);
}
