//! "Threads" in `docs/project/bindgen.mdx`.

use core::cell::Cell;
use core::ptr::NonNull;

use super::{Error, JsHeap, JsInstance, JsLocal, JsWrapper};
use crate::virtual_machine::VirtualMachine;
use crate::{JSGlobalObject, JSValue, JsResult, WrapperGuard, js_threads, webcore};

unsafe extern "C" {
    fn Bun__Bindgen__forThisThread(cell: JSValue) -> JSValue;
    safe fn Bun__Bindgen__belongsToAnotherThread(value: JSValue) -> bool;
    fn Bun__Bindgen__takeOwnership(global: &JSGlobalObject, cell: JSValue);
    fn Bun__Bindgen__throwBelongsToAnotherThread(global: &JSGlobalObject, cell: JSValue);
    fn Bun__Bindgen__standInIfAny(object: JSValue) -> JSValue;
    safe fn Bun__Bindgen__isCalledByBuiltinModule(global: &JSGlobalObject) -> bool;
    safe fn Bun__Bindgen__mayDeliverAbort(global: &JSGlobalObject) -> bool;
    safe fn Bun__Bindgen__queueDeliveryOfSeenAborts(global: &JSGlobalObject);
    safe fn Bun__Bindgen__suspendLocks() -> u32;
    fn Bun__Bindgen__resumeLocks(token: u32);
}

impl<'a> JsLocal<'a> {
    /// Like the receiver of a member with `threads: "any"`: of another VM's, only `across_threads` may be used.
    #[inline]
    pub(crate) fn as_signal_of_any_thread(self) -> Option<JsWrapper<'a, webcore::AbortSignalRef>> {
        let is_signal =
            crate::generated_bindgen::event_target::js_AbortSignal::is_instance(self.to_js());
        // SAFETY: it has that class, and lives as long as `self`.
        is_signal.then(|| unsafe { super::JsHandle::from_raw(self.to_js()) })
    }
}

impl JsWrapper<'_, webcore::AbortSignalRef> {
    /// The one that this thread has been given, which another can have taken over, or else `undefined`.
    pub(crate) fn stand_in_if_any(self) -> JSValue {
        // SAFETY: it is an object.
        unsafe { Bun__Bindgen__standInIfAny(self.to_js()) }
    }
}

impl JsHeap<'_> {
    pub(crate) fn is_called_by_builtin_module(&self) -> bool {
        Bun__Bindgen__isCalledByBuiltinModule(self.global_object())
    }

    pub(crate) fn may_deliver_abort(&self) -> bool {
        Bun__Bindgen__mayDeliverAbort(self.global_object())
    }

    pub(crate) fn queue_delivery_of_seen_aborts(&self) {
        Bun__Bindgen__queueDeliveryOfSeenAborts(self.global_object());
    }
}

impl JSValue {
    /// Whether it is a cell that another thread has allocated.
    #[inline]
    pub fn belongs_to_another_thread(self) -> bool {
        js_threads::enabled() && Bun__Bindgen__belongsToAnotherThread(self)
    }

    /// For a new cell of the engine, which otherwise is of every Thread that shares the VM.
    #[inline]
    pub fn take_ownership(self, global: &JSGlobalObject) {
        if js_threads::enabled() && self.is_cell() {
            // SAFETY: it is a cell.
            unsafe { Bun__Bindgen__takeOwnership(global, self) };
        }
    }

    /// Throws the `ConcurrentAccessError` of a cell that this thread may not use.
    #[cold]
    pub fn throw_belongs_to_another_thread(self, global: &JSGlobalObject) -> JsResult<()> {
        assert!(self.is_cell());
        // SAFETY: it is a cell.
        crate::call_check_slow(global, || unsafe {
            Bun__Bindgen__throwBelongsToAnotherThread(global, self)
        })
    }

    /// For a caller that would take an `"owner"` instance that it cannot cast for any other object.
    #[inline]
    pub fn refuse_if_of_another_thread(
        self,
        global: &JSGlobalObject,
        is_instance: fn(JSValue) -> bool,
    ) -> JsResult<()> {
        if self.belongs_to_another_thread() && is_instance(self) {
            return self.throw_belongs_to_another_thread(global);
        }
        Ok(())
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

    /// The struct of an instance that any Thread of this VM has made.
    pub(crate) fn payload_in_this_vm<T>(
        &self,
        from_js_of_any_thread: unsafe fn(&JSValue) -> Option<WrapperGuard<'_, T>>,
    ) -> Option<WrapperGuard<'_, T>> {
        assert!(js_threads::Owner::of(*self).vm == *VirtualMachine::get().handle_ref());
        // SAFETY: the Threads of a VM take turns on one native thread.
        unsafe { from_js_of_any_thread(self) }
    }

    /// As `as_class_ref`, of what `replace` makes of the value.
    #[inline]
    pub fn payload_of_replacement<T: JsInstance>(
        &self,
        replace: fn(JSValue) -> JSValue,
    ) -> Option<WrapperGuard<'_, T>> {
        let usable: JsLocal<'_> = JsLocal::from_raw(replace(*self));
        usable.as_wrapper().map(JsWrapper::payload_guard)
    }
}

impl<'a> JsHeap<'a> {
    #[cold]
    pub fn concurrent_access_error(&self, message: &str) -> Error<'a> {
        let error = js_threads::create_concurrent_access_error(self.global_object(), message);
        Error::from_value(JsLocal::new(self, error))
    }
}

/// Who may use an instance of a `"claimed"` class. It only leaves `Shared`, under the lock of the wrapper.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Sharing {
    /// The thread of the wrapper, without the lock.
    Owned,
    /// Whoever holds the lock. Nothing but the wrapper refers to it.
    Shared,
    /// Nobody. The thread that claimed it has an instance of its own, which stands in for it.
    Moved,
}

pub trait Claimable: Sized {
    /// `js_Name::struct_of`
    fn struct_of(value: JSValue) -> *mut Self;
    fn sharing(&self) -> &Cell<Sharing>;
    /// Moves the contents into a new, `Owned` instance, which `wrapper` keeps alive.
    fn move_to_this_thread(&self, wrapper: JSValue);
    /// That instance.
    fn stand_in(wrapper: JSValue) -> JSValue;
}

/// The instance that has the contents, unless they stay `Shared`. The caller holds the lock of `wrapper`.
pub fn owned_form<T: Claimable>(this: &T, wrapper: JSValue, claims: bool) -> Option<JSValue> {
    if claims && this.sharing().get() == Sharing::Shared {
        if wrapper.belongs_to_another_thread() {
            this.move_to_this_thread(wrapper);
            this.sharing().set(Sharing::Moved);
        } else {
            this.sharing().set(Sharing::Owned);
        }
    }
    match this.sharing().get() {
        Sharing::Owned => Some(wrapper),
        Sharing::Shared => None,
        Sharing::Moved => Some(T::stand_in(wrapper)),
    }
}

/// `None` if another thread has claimed it.
#[inline]
pub fn claim<T: Claimable>(guard: WrapperGuard<'_, T>) -> Option<WrapperGuard<'_, T>> {
    #[inline(never)]
    fn with_threads<T: Claimable>(this: &T, wrapper: JSValue) -> Option<(JSValue, NonNull<T>)> {
        let _locker = js_threads::Locker::cell(wrapper);
        let owned = owned_form(this, wrapper, true).filter(|it| !it.belongs_to_another_thread())?;
        Some((owned, NonNull::new(T::struct_of(owned))?))
    }

    if !js_threads::enabled() {
        return Some(guard);
    }
    let (owned, native) = with_threads(&*guard, guard.to_js())?;
    // SAFETY: the struct of that wrapper.
    Some(unsafe { WrapperGuard::from_parts(owned, native) })
}

/// Calls `f` if `value` is an instance that no thread has claimed. `f` runs no JavaScript.
#[inline]
pub fn if_shared<T: Claimable, R>(value: JSValue, f: impl FnOnce(&T) -> R) -> Option<R> {
    if !js_threads::enabled() {
        return None;
    }
    // SAFETY: the struct of that wrapper.
    let this = WrapperGuard::locked(unsafe { WrapperGuard::new(&value, T::struct_of(value)) }?);
    (this.sharing().get() == Sharing::Shared).then(|| f(&this))
}

/// Lets other threads at the receiver of a `"locked"` member that is done with it.
#[inline]
pub fn without_locks<R>(f: impl FnOnce() -> R) -> R {
    let token = if js_threads::enabled() {
        Bun__Bindgen__suspendLocks()
    } else {
        0
    };
    let result = f();
    if token != 0 {
        // SAFETY: from the call above, and `f` has unlocked what it has locked.
        unsafe { Bun__Bindgen__resumeLocks(token) };
    }
    result
}

pub const fn assert_usable_by_any_thread<T: Sync>() {}

/// What a `"locked"` class asks of its struct. It is less than `Send`: the threads of a realm
/// use each other's strings and weak handles, so they can pass on a `WTFString` or a `WeakObject`.
///
/// # Safety
/// Any other count or cell that the struct shares is a `SharedRefCount`, or only used under one lock.
pub unsafe trait UsableUnderALock<const IS_SEND: bool = false> {}

// SAFETY: it can be used on any thread at all.
unsafe impl<T: Send> UsableUnderALock<true> for T {}
// SAFETY: it only shares strings.
unsafe impl UsableUnderALock for webcore::DOMURL {}
// SAFETY: as above.
unsafe impl UsableUnderALock for webcore::URLSearchParams {}
// SAFETY: as above.
unsafe impl UsableUnderALock for webcore::HeadersIterator {}
// SAFETY: the list has a `SharedRefCount` and its own lock.
unsafe impl UsableUnderALock for webcore::Headers {}

pub const fn assert_usable_under_a_lock<T: UsableUnderALock<IS_SEND>, const IS_SEND: bool>() {}
