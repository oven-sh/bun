use core::cell::Cell;
use core::marker::PhantomData;

use crate::bindgen::{JsWrapper, global_object_of};
use crate::virtual_machine::VirtualMachine;
use crate::{JSGlobalObject, JSValue, VM, WrapperGuard, strong};

/// Holds a reference to a JSValue with lifecycle management.
///
/// JsRef is used to safely maintain a reference to a JavaScript object from native code,
/// with explicit control over whether the reference keeps the object alive during garbage collection.
///
/// # Common Usage Pattern
///
/// JsRef is typically used in native objects that need to maintain a reference to their
/// corresponding JavaScript wrapper object. The reference can be upgraded to "strong" when
/// the native object has pending work or active connections, and downgraded to "weak" when idle:
///
/// ```ignore
/// struct MyNativeObject {
///     this_value: JsRef, // `thisValue: "this_value"` in the `.bind.ts` file
///     connection: SomeConnection,
/// }
///
/// impl MyNativeObject {
///     pub fn init(this_value: JsWrapper<'_, Self>, global: &JSGlobalObject) {
///         // Start with strong ref - object has pending work (initialization)
///         this_value.set_js_ref_strong(global);
///     }
///
///     fn update_reference_type(&self, global: &JSGlobalObject) {
///         if self.connection.is_active() {
///             // Keep object alive while connection is active
///             if self.this_value.is_not_empty() { self.this_value.upgrade(global) }
///         } else {
///             // Allow GC when connection is idle
///             self.this_value.downgrade();
///         }
///     }
///
///     pub fn on_message(&self) {
///         // Safely retrieve the JSValue if still alive
///         let Some(this_value) = self.this_value.try_get() else { return };
///         // Use this_value...
///     }
/// }
/// ```
///
/// # States
///
/// - **Weak**: Holds a JSValue directly. Does NOT prevent garbage collection.
///   The JSValue may become invalid if the object is collected.
///   Use `try_get()` to safely check if the value is still alive.
///
/// - **Strong**: Holds a strong reference that prevents garbage collection.
///   The JavaScript object will stay alive as long as this reference exists, and a
///   strong `JsRef` always has a value, so this state is never empty (`try_get()` is `Some`).
///
/// - **Finalized**: The object was collected.
///   Indicates the JSValue is no longer valid. `try_get()` returns `None`.
///
/// # Key Methods
///
/// - `set_js_ref_weak()` / `set_js_ref_strong()`, on the object: the only ways to fill a JsRef
/// - `try_get()`: Safely retrieve the JSValue if still alive (returns `None` if finalized or empty)
/// - `upgrade()`: Convert weak → strong to prevent GC
/// - `downgrade()`: Convert strong → weak to allow GC (keeps the JSValue if still alive)
///
/// # When to Use Strong vs Weak
///
/// Use **strong** references when:
/// - The native object has active operations (network connections, pending requests, timers)
/// - You need to guarantee the JS object stays alive
/// - You'll call methods on the JS object from callbacks
///
/// Use **weak** references when:
/// - The native object is idle with no pending work
/// - The JS object should be GC-able if no other references exist
/// - You want to allow natural garbage collection
///
/// Common pattern: Start strong, downgrade to weak when idle, upgrade to strong when active.
/// See ServerWebSocket, UDPSocket and MySQLConnection for examples.
///
/// `JsRef` is `!Send + !Sync` (transitively via `JSValue` and `strong::Optional`): the
/// `StrongRootBlock` slot backing `Strong` hangs off the per-VM JSVMClientData
/// and must be dropped on the JS thread.
pub struct JsRef {
    /// `UNDEFINED` until it is set, `ZERO` once finalized.
    value: Cell<JSValue>,
    /// The GC root of `value` in the strong state. Not allocated in the other states.
    root: strong::Optional,
}

// Belt-and-suspenders: JSValue and strong::Optional are already !Send/!Sync, but make it
// explicit so a future refactor of those types cannot accidentally make JsRef
// sendable.
const _: PhantomData<*const ()> = PhantomData;

impl JsRef {
    pub fn empty() -> Self {
        JsRef {
            value: Cell::new(JSValue::UNDEFINED),
            root: strong::Optional::empty(),
        }
    }

    pub fn try_get(&self) -> Option<JSValue> {
        let value = self.value.get();
        (self.is_strong() || (self.is_not_empty() && value.is_live_cell())).then_some(value)
    }

    /// [`JsRef::try_get`], and the global object of the object's class. It is not for a finalizer.
    pub fn try_wrapper_and_global(&self) -> Option<(JSValue, &JSGlobalObject)> {
        let value = self.try_get()?;
        // SAFETY: only a wrapper fills a `JsRef`, and outside a sweep `try_get` returns none that is dead.
        // Unchecked: the caller is no finalizer, and keeps the result on the stack, which roots it.
        Some((value, unsafe { global_object_of(value) }))
    }

    /// As [`JsRef::try_wrapper_and_global`].
    pub fn try_global(&self) -> Option<&JSGlobalObject> {
        Some(self.try_wrapper_and_global()?.1)
    }

    pub fn get_or_undefined(&self) -> JSValue {
        self.try_get().unwrap_or(JSValue::UNDEFINED)
    }

    /// Resets to `empty()` and returns the GC root, which is empty unless the state was strong.
    pub fn take_root(&self) -> strong::Optional {
        self.value.set(JSValue::UNDEFINED);
        self.root.take()
    }

    fn set_weak(&self, value: JSValue) {
        self.value.set(value);
        self.root.clear();
    }

    fn set_strong(&self, value: JSValue, vm: &impl AsRef<VM>) {
        debug_assert!(!value.is_empty_or_undefined_or_null());
        self.root.set(vm, value);
        self.value.set(value);
    }

    pub fn upgrade(&self, vm: &impl AsRef<VM>) {
        debug_assert!(self.is_not_empty());
        if !self.is_strong()
            && let Some(value) = self.try_get()
        {
            self.set_strong(value, vm);
        }
    }

    pub fn downgrade(&self) {
        if self.is_strong() {
            self.value.get().ensure_still_alive();
            self.root.clear();
        }
    }

    /// [`JsRef::upgrade`], if there is an object, or [`JsRef::downgrade`]. It is not for a finalizer.
    pub fn keep_object_if(&self, is_needed: impl Fn() -> bool) {
        if is_needed() {
            let (false, Some(object)) = (self.is_strong(), self.try_get()) else {
                return;
            };
            self.set_strong(object, VirtualMachine::get());
            // Finalizers can have run.
            if is_needed() {
                return;
            }
        }
        self.downgrade();
    }

    pub fn is_empty(&self) -> bool {
        self.value.get().is_empty_or_undefined_or_null()
    }

    pub fn is_finalized(&self) -> bool {
        self.value.get().is_empty()
    }

    pub fn is_not_empty(&self) -> bool {
        !self.is_empty()
    }

    /// Test whether this reference is a strong reference.
    pub fn is_strong(&self) -> bool {
        self.root.is_allocated()
    }
}

/// Generated for a class with `thisValue`. SAFETY: the object's finalizer calls `finalize_js_ref`.
pub unsafe trait HasJsRef: Sized {
    fn js_ref(&self) -> &JsRef;
    fn wrapped_by(object: JsWrapper<'_, Self>) -> &Self;

    #[doc(hidden)]
    fn finalize_js_ref(&self) {
        self.js_ref().set_weak(JSValue::ZERO);
    }
    /// What `self` shares its `JsRef` with can have got another object since `collected` died.
    #[doc(hidden)]
    fn finalize_js_ref_to(&self, collected: JSValue) {
        let value = self.js_ref().value.get();
        if !value.is_cell() || value == collected {
            self.finalize_js_ref();
        }
    }
}

impl<T: HasJsRef> WrapperGuard<'_, T> {
    pub fn set_js_ref_weak(&self) {
        T::js_ref(self).set_weak(self.to_js());
    }

    pub fn set_js_ref_strong(&self, global: &JSGlobalObject) {
        T::js_ref(self).set_strong(self.to_js(), global);
    }
}

impl<'a, T: HasJsRef + 'a> JsWrapper<'a, T> {
    pub fn set_js_ref_weak(self) {
        T::wrapped_by(self).js_ref().set_weak(self.to_js());
    }

    pub fn set_js_ref_strong(self, global: &JSGlobalObject) {
        T::wrapped_by(self)
            .js_ref()
            .set_strong(self.to_js(), global);
    }
}

impl Default for JsRef {
    fn default() -> Self {
        JsRef::empty()
    }
}
