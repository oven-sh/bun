//! Holds a strong reference to a JS value, protecting it from garbage
//! collection. This type implies there is always a valid value held.
//! For a strong that may be empty (to reuse allocation), use `Optional`.

use core::cell::Cell;
use core::ffi::c_void;
use core::mem::ManuallyDrop;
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

    pub fn get(&self) -> JSValue {
        let result = self.handle.get();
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
        // SAFETY: the last use of `self.handle`. No copy outlives a method call.
        unsafe { self.handle.destroy() };
    }
}

/// As [`Strong`], but `Drop` also releases the slot during shutdown, so the final collection can free the value.
pub(crate) struct StrongUntilJscVmTeardown(ManuallyDrop<Strong>);

impl StrongUntilJscVmTeardown {
    pub(crate) fn create(value: JSValue, global: &JSGlobalObject) -> Self {
        Self(ManuallyDrop::new(Strong::create(value, global)))
    }

    /// `None` once the final collection can have freed the slot.
    pub(crate) fn get(&self) -> Option<JSValue> {
        let vm = crate::virtual_machine::VirtualMachine::get_or_null();
        debug_assert!(vm.is_some(), "used off the JS thread");
        (!vm?.event_loop.global_is_going()).then(|| self.0.get())
    }
}

impl Drop for StrongUntilJscVmTeardown {
    fn drop(&mut self) {
        if self.get().is_some() {
            // SAFETY: the last use of the handle, whose slot has not been freed.
            unsafe { Bun__StrongRef__delete(self.0.handle.0) };
        }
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
    handle: Cell<Option<Impl>>,
}

impl Optional {
    pub const fn empty() -> Optional {
        Optional {
            handle: Cell::new(None),
        }
    }

    /// Hold a strong reference to a JavaScript value. Released on `Drop` or `clear`.
    pub fn create(value: JSValue, global: &JSGlobalObject) -> Optional {
        if !value.is_empty() {
            Optional {
                handle: Cell::new(Some(Impl::init(global, value))),
            }
        } else {
            Optional::empty()
        }
    }

    /// Clears the value, but does not de-allocate the Strong reference.
    pub fn clear_without_deallocation(&self) {
        let Some(r) = self.handle.get() else { return };
        r.clear();
    }

    /// De-allocates the Strong reference, except during VM shutdown.
    pub fn clear(&self) {
        drop(self.take());
    }

    pub fn take(&self) -> Optional {
        Optional {
            handle: Cell::new(self.handle.take()),
        }
    }

    pub fn get(&self) -> Option<JSValue> {
        let result = self.handle.get()?.get();
        if result.is_empty() {
            return None;
        }
        Some(result)
    }

    pub fn swap(&self) -> JSValue {
        let Some(imp) = self.handle.get() else {
            return JSValue::ZERO;
        };
        let result = imp.get();
        if result.is_empty() {
            return JSValue::ZERO;
        }
        imp.clear();
        result
    }

    pub fn has(&self) -> bool {
        self.get().is_some()
    }

    pub(crate) fn is_allocated(&self) -> bool {
        self.handle.get().is_some()
    }

    pub fn try_swap(&self) -> Option<JSValue> {
        let result = self.swap();
        if result.is_empty() {
            return None;
        }
        Some(result)
    }

    pub fn set(&self, global: &JSGlobalObject, value: JSValue) {
        let Some(r) = self.handle.get() else {
            if value.is_empty() {
                return;
            }
            self.handle.set(Some(Impl::init(global, value)));
            return;
        };
        r.set(global, value);
    }
}

impl Drop for Optional {
    /// Frees memory for the underlying Strong reference.
    fn drop(&mut self) {
        let Some(r) = self.handle.get() else { return };
        // SAFETY: the last use of `r`. No copy outlives a method call.
        unsafe { r.destroy() };
    }
}

/// As [`Optional`], but an allocated slot always has a value.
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
#[derive(Clone, Copy)]
struct Impl(NonNull<c_void>);

impl Impl {
    // Low 48 bits of the handle point at the `WriteBarrier<Unknown>` slot (a
    // `JSC::JSValue`); see `encodeStrongRef` in StrongRef.cpp.
    const SLOT_MASK: usize = (1usize << 48) - 1;

    #[inline(always)]
    fn slot_ptr(self) -> *mut JSValue {
        (self.0.as_ptr() as usize & Self::SLOT_MASK) as *mut JSValue
    }

    fn init(global: &JSGlobalObject, value: JSValue) -> Impl {
        crate::mark_binding!();
        Bun__StrongRef__new(global, value).expect("Bun__StrongRef__new returned null")
    }

    #[inline(always)]
    fn get(self) -> JSValue {
        // SAFETY: StrongRef.cpp guarantees that the low 48 bits address a live `WriteBarrier<Unknown>`,
        // which is an `EncodedJSValue`, until `destroy` or the VM's final collection.
        unsafe { self.slot_ptr().read() }
    }

    fn set(self, global: &JSGlobalObject, value: JSValue) {
        crate::mark_binding!();
        // SAFETY: same slot-pointer invariant as `get`.
        unsafe { Bun__StrongRef__set(self.0, global, value) };
    }

    #[inline(always)]
    fn clear(self) {
        // SAFETY: same slot-pointer invariant as `get`; clearing holds no
        // barrier (WriteBarrier<Unknown>::clear() just stores encoded 0).
        unsafe { self.slot_ptr().write(JSValue::ZERO) };
    }

    /// SAFETY: no copy of `self` is used again.
    unsafe fn destroy(self) {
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
    fn Bun__StrongRef__set(this: NonNull<c_void>, global: &JSGlobalObject, value: JSValue);
}
