use core::ffi::c_void;
use core::sync::atomic::Ordering;

use crate::{
    CommonAbortReason, JSGlobalObject, JSValue, ScriptTimer, VirtualMachineRef as VirtualMachine,
    WrapperGuard,
};
use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::EventLoopTimer::{Clock, State as TimerState, Tag as TimerTag};

bun_opaque::opaque_handle! {
    /// Opaque FFI handle to WebCore::AbortSignal (C++ side owns layout & refcount).
    ///
    /// The `UnsafeCell` field makes this `!Freeze`: every method takes `&self` but
    /// the C++ side mutates internal state (refcount, listener list, abort flag),
    /// so `&AbortSignal` must not carry a `noalias readonly` assumption when
    /// lowered to `*mut AbortSignal` for FFI. A real `UnsafeCell` (not just
    /// `PhantomData<UnsafeCell<_>>`, which is still `Freeze`) is required so that
    /// `as_mut_ptr` can soundly derive a write-capable pointer from `&self`.
    pub struct AbortSignal;
}

// `AbortSignal` and `JSGlobalObject` are opaque `UnsafeCell`-backed ZST
// handles, so `&AbortSignal` is ABI-identical to a non-null `AbortSignal*`
// and C++ mutating through it (refcount, listener list, abort flag) is
// interior mutation invisible to Rust. Shims that take only such handles +
// scalars are declared `safe fn`.
unsafe extern "C" {
    safe fn WebCore__AbortSignal__aborted(arg0: &AbortSignal) -> bool;
    /// SAFETY: `arg_fn2` can be called with `arg1` until `clean_native_bindings(arg1)`, also before this returns.
    pub(crate) fn WebCore__AbortSignal__addListener(
        arg0: *mut AbortSignal,
        arg1: *mut c_void,
        arg_fn2: unsafe extern "C" fn(*mut c_void, JSValue),
    ) -> *mut AbortSignal;
    // safe: `arg1` is an opaque round-trip pointer used only for identity
    // comparison on the C++ side (removes the listener entry whose `ctx == arg1`);
    // never dereferenced, so no caller-side precondition beyond the `&AbortSignal`.
    safe fn WebCore__AbortSignal__cleanNativeBindings(arg0: &AbortSignal, arg1: *mut c_void);
    safe fn WebCore__AbortSignal__create(arg0: &JSGlobalObject) -> JSValue;
    safe fn WebCore__AbortSignal__fromJS(value0: JSValue) -> *mut AbortSignal;
    safe fn WebCore__AbortSignal__ref(arg0: &AbortSignal) -> AbortSignalRef;
    safe fn WebCore__AbortSignal__toJS(arg0: &AbortSignal, arg1: &JSGlobalObject) -> JSValue;
    fn WebCore__AbortSignal__unref(arg0: *mut AbortSignal);
    // `*mut Timeout` is round-tripped opaquely through C++ (stored from
    // `AbortSignal__Timeout__create`, never dereferenced on the C++ side), so
    // its interior is irrelevant to FFI.
    #[allow(improper_ctypes)]
    safe fn WebCore__AbortSignal__getTimeout(arg0: &AbortSignal) -> *mut Timeout;
    safe fn WebCore__AbortSignal__cancelTimer(arg0: &AbortSignal);
    safe fn WebCore__AbortSignal__signal(
        arg0: &AbortSignal,
        arg1: &JSGlobalObject,
        arg2: CommonAbortReason,
    );
    safe fn WebCore__AbortSignal__incrementPendingActivity(arg0: &AbortSignal);
    safe fn WebCore__AbortSignal__decrementPendingActivity(arg0: &AbortSignal);
    safe fn WebCore__AbortSignal__reasonIfAborted(
        arg0: &AbortSignal,
        arg1: &JSGlobalObject,
        arg2: &mut u8,
    ) -> JSValue;
    safe fn WebCore__AbortSignal__new(arg0: &JSGlobalObject) -> AbortSignalRef;
    safe fn WebCore__AbortSignal__jsReason(arg0: &AbortSignal, arg1: &JSGlobalObject) -> JSValue;
    safe fn Bun__wrapAbortError(global_object: &JSGlobalObject, cause: JSValue) -> JSValue;
}

impl AbortSignal {
    pub(crate) fn clean_native_bindings(&self, ctx: *mut c_void) {
        WebCore__AbortSignal__cleanNativeBindings(self, ctx)
    }

    pub fn signal(&self, global_object: &JSGlobalObject, reason: CommonAbortReason) {
        bun_analytics::features::abort_signal.fetch_add(1, Ordering::Relaxed);
        WebCore__AbortSignal__signal(self, global_object, reason)
    }

    /// This function is not threadsafe. aborted is a boolean, not an atomic!
    pub fn aborted(&self) -> bool {
        WebCore__AbortSignal__aborted(self)
    }

    /// Same value the JS `signal.reason` getter returns.
    pub fn js_reason(&self, global: &JSGlobalObject) -> JSValue {
        WebCore__AbortSignal__jsReason(self, global)
    }

    pub fn reason_if_aborted(&self, global: &JSGlobalObject) -> Option<AbortReason> {
        let mut reason: u8 = 0;
        let js_reason = WebCore__AbortSignal__reasonIfAborted(self, global, &mut reason);
        if reason > 0 {
            debug_assert!(js_reason.is_undefined());
            // C++ guarantees `reason` is a valid CommonAbortReason discriminant when > 0.
            return Some(AbortReason::Common(match reason {
                1 => CommonAbortReason::Timeout,
                2 => CommonAbortReason::UserAbort,
                4 => CommonAbortReason::RequestBodyTooLarge,
                _ => CommonAbortReason::ConnectionClosed,
            }));
        }
        if js_reason.is_empty() {
            return None; // not aborted
        }
        Some(AbortReason::Js(js_reason))
    }

    /// Node.js APIs reject aborted operations with an `AbortError` (`Error`
    /// subclass, `code === "ABORT_ERR"`) whose `cause` is `signal.reason`,
    /// rather than the Web `DOMException` held in `signal.reason` itself.
    /// Returns `None` if the signal is not aborted. JS thread only.
    pub fn node_abort_error_if_aborted(&self, global: &JSGlobalObject) -> Option<JSValue> {
        if !self.aborted() {
            return None;
        }
        // `jsReason` returns the same (cached) object the JS `.reason` getter
        // does, so `err.cause === signal.reason` holds, matching Node.
        Some(Bun__wrapAbortError(
            global,
            WebCore__AbortSignal__jsReason(self, global),
        ))
    }

    /// Take a ref on the signal.
    pub fn ref_(&self) -> AbortSignalRef {
        WebCore__AbortSignal__ref(self)
    }

    pub fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, AbortSignal>> {
        // SAFETY: a `JSAbortSignal` holds a ref on what it wraps.
        unsafe { WrapperGuard::new(value, WebCore__AbortSignal__fromJS(*value)) }
    }

    pub fn to_js(&self, global: &JSGlobalObject) -> JSValue {
        WebCore__AbortSignal__toJS(self, global)
    }

    pub fn create(global: &JSGlobalObject) -> JSValue {
        WebCore__AbortSignal__create(global)
    }

    pub fn new(global: &JSGlobalObject) -> AbortSignalRef {
        crate::mark_binding!();
        WebCore__AbortSignal__new(global)
    }

    /// When `AbortSignal.timeout()` aborts this signal, if the real clock decides that.
    pub fn real_timeout(&self) -> Option<Timespec> {
        // SAFETY: null, or the box in `m_timeout`, which nothing here clears.
        let timer = &unsafe { WebCore__AbortSignal__getTimeout(self).as_ref() }?.event_loop_timer;
        (timer.state.get() == TimerState::ACTIVE && timer.clock.get() == Clock::Real)
            .then(|| timer.next.get())
    }
}

// SAFETY: `WebCore::AbortSignal` is intrusively refcounted on the C++ side
// (`WTF::RefCounted<AbortSignal>`); `ref()`/`unref()` are the canonical
// retain/release pair, and the pointee remains valid while the count is > 0.
// `AbortSignal` is an `opaque_handle!` type (`!Freeze` via `UnsafeCell`), so
// `&AbortSignal` derived from the stored pointer carries no read-only
// assumption that C++-side mutation could violate.
unsafe impl bun_ptr::ExternalSharedDescriptor for AbortSignal {
    #[inline]
    unsafe fn ext_ref(this: *mut Self) {
        // SAFETY: trait contract.
        WebCore__AbortSignal__ref(unsafe { &*this }).into_raw();
    }
    #[inline]
    unsafe fn ext_deref(this: *mut Self) {
        // SAFETY: trait contract.
        unsafe { WebCore__AbortSignal__unref(this) };
    }
}

/// Intrusive smart pointer over a C++-refcounted `WebCore::AbortSignal`.
///
/// `Clone` bumps the C++ refcount via `ref()`; `Drop` decrements via `unref()`.
/// Replaces the broken `Arc<AbortSignal>` pattern (an `Arc` of an opaque ZST
/// cannot own a C++-allocated object — its payload address is not the C++
/// object address).
pub type AbortSignalRef = bun_ptr::ExternalShared<AbortSignal>;

/// An [`AbortSignalRef`] that also keeps the signal's JS wrapper, with its listeners, from being collected.
pub struct PendingAbortSignal(AbortSignalRef);

impl PendingAbortSignal {
    pub fn new(signal: AbortSignalRef) -> Self {
        WebCore__AbortSignal__incrementPendingActivity(&signal);
        Self(signal)
    }
}

impl core::ops::Deref for PendingAbortSignal {
    type Target = AbortSignal;
    fn deref(&self) -> &AbortSignal {
        &self.0
    }
}

impl Drop for PendingAbortSignal {
    fn drop(&mut self) {
        WebCore__AbortSignal__decrementPendingActivity(&self.0);
    }
}

impl AbortSignal {
    /// Downcast a JS value, ref the underlying signal, and wrap. Returns
    /// `None` if `value` is not a JS `AbortSignal`.
    ///
    /// (Was `AbortSignalRef::from_js` when that was a hand-rolled newtype;
    /// moved here because inherent impls cannot be added to a type alias.)
    #[inline]
    pub fn ref_from_js(value: JSValue) -> Option<AbortSignalRef> {
        AbortSignal::from_js(&value).map(|signal| signal.ref_())
    }
}

pub enum AbortReason {
    Common(CommonAbortReason),
    Js(JSValue),
}

/// The timer of `AbortSignal.timeout()`. Opaque to C++.
pub struct Timeout {
    pub event_loop_timer: ScriptTimer,

    /// Raw back-pointer to the owning `AbortSignal`; no refcount held. The
    /// `Timeout` is owned by the signal (`m_timeout`),
    /// so while this box is live the signal is too.
    signal: *const AbortSignal,

    /// `VirtualMachine::hot_reload_counter` when it was set.
    pub hot_reload_counter: u32,
}

bun_event_loop::impl_timer_owner!(Timeout; from_timer_ptr => event_loop_timer);

impl Timeout {
    /// SAFETY: `signal_` takes the result (`m_timeout`) and frees it before it is destroyed itself.
    #[unsafe(export_name = "AbortSignal__Timeout__create")]
    unsafe extern "C" fn init(
        vm: &VirtualMachine,
        signal_: &AbortSignal,
        milliseconds: u64,
    ) -> *mut Timeout {
        let milliseconds = milliseconds.max(u64::from(VirtualMachine::timer_min_delay_ms()));
        let clock = VirtualMachine::abort_signal_timeout_clock();
        let deadline = Timespec::now(match clock {
            Clock::Real => TimespecMockMode::ForceRealTime,
            Clock::Fake => TimespecMockMode::AllowMockedTime,
        })
        .add_ms(i64::try_from(milliseconds).expect("AbortSignal.timeout(ms) overflows i64"));

        // `AbortSignal.timeout()`, a C++ host function, calls this.
        let context = vm.context_of_caller();
        let event_loop_timer = ScriptTimer::new(TimerTag::AbortSignalTimeout, clock, vm, context);
        event_loop_timer.next.set(deadline);
        let this: *mut Timeout = bun_core::heap::into_raw(Box::new(Timeout {
            event_loop_timer,
            signal: signal_,
            hot_reload_counter: vm.hot_reload_counter.get(),
        }));
        // SAFETY: `this` is freshly boxed.
        let timer = unsafe { &raw const (*this).event_loop_timer };
        ScriptTimer::track(timer, vm, context);

        #[cfg(debug_assertions)]
        if signal_.aborted() {
            panic!("unreachable: signal is already aborted");
        }

        // We default to not keeping the event loop alive with this timeout.
        // SAFETY: `this` is freshly boxed, so
        // `event_loop_timer` is unlinked, and `drop` unlinks it again.
        unsafe { vm.timer_insert(ScriptTimer::node(timer)) };

        this
    }

    /// The timer heap is dropping this timeout without firing it
    /// (`useRealTimers()` / `clearAllTimers()` draining the fake heap, the
    /// `--isolate` file swap, VM teardown).
    ///
    /// Routed through the owning signal's `cancelTimer()`, the same path firing
    /// takes via `markAborted()`: it clears `m_timeout` and frees `this` through
    /// [`AbortSignal__Timeout__deinit`] (which unlinks the node if it is still in
    /// a heap). Unlinking the node alone is not enough: while `m_timeout` is set,
    /// `JSAbortSignal::isReachableFromOpaqueRoots` keeps an observed signal's
    /// wrapper, and everything its abort listeners close over, alive for a timer
    /// that can no longer fire.
    ///
    /// # Safety
    /// `this` is a live boxed `Timeout` still owned by its signal; JS thread;
    /// `this` is freed when this returns.
    pub unsafe fn discard(this: *mut Timeout) {
        // SAFETY: `this` is live per the fn contract, and a live box implies a
        // live owning signal (see the `signal` field doc).
        let signal = unsafe { &*(*this).signal };
        debug_assert!(
            WebCore__AbortSignal__getTimeout(signal) == this,
            "AbortSignal.timeout timer is not the one its signal owns"
        );
        WebCore__AbortSignal__cancelTimer(signal);
    }

    /// Fire the timeout. May free `this` (re-entrantly via `signal` →
    /// `~AbortSignal` → `AbortSignal__Timeout__deinit`).
    ///
    /// # Safety
    /// `this` is a live boxed `Timeout`.
    pub unsafe fn run(this: *mut Timeout, vm: &VirtualMachine) {
        // SAFETY: caller passes a live Timeout, which implies a live signal (see
        // the field doc); we stop touching `this` before `signal()`, which may free it.
        let signal = unsafe {
            // The signal and its handlers belong to a previous isolated test
            // file's global; firing now would run them against the new global.
            // (The file swap's `cancel_all_timeout_objects` normally discards
            // such timers before they can come due.)
            if (*this).event_loop_timer.has_outlived_its_script(vm) {
                Self::discard(this);
                return;
            }
            &*(*this).signal
        };
        let _guard = vm.enter_event_loop_scope();
        // `signalAbort()` holds a ref while the listeners run, which can trigger GC.
        signal.signal(vm.global(), CommonAbortReason::Timeout);
    }
}

/// # Safety
/// `this` must be a live boxed `Timeout` returned from `AbortSignal__Timeout__create`.
/// Must be called on the owning JS thread: the VM is resolved via the thread-local.
#[unsafe(no_mangle)]
unsafe extern "C" fn AbortSignal__Timeout__deinit(this: *mut Timeout) {
    // SAFETY: `this` is the pointer returned from AbortSignal__Timeout__create.
    unsafe { bun_core::heap::destroy(this) }
}
