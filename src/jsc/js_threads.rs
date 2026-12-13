//! Shared-memory threads (`new Thread(fn)`). `docs/Threads.md` in JavaScriptCore has the rules.

use core::ffi::c_void;
use core::marker::PhantomData;
use core::ptr::NonNull;
use core::sync::atomic::AtomicU8;

pub use bun_core::js_threads::{Blocking, enabled};
pub use owners::Owner;
pub use runner::{Group, PostedFunction, post, post_to_owner, post_to_root};
pub use shared_cell::SharedCell;

#[path = "js_threads/loader.rs"]
mod loader;
#[path = "js_threads/owners.rs"]
pub(crate) mod owners;
#[path = "js_threads/runner.rs"]
pub mod runner;
#[path = "js_threads/seats.rs"]
pub mod seats;
#[path = "js_threads/settings.rs"]
mod settings;
#[path = "js_threads/shared_cell.rs"]
mod shared_cell;

use crate::virtual_machine::VirtualMachine;
use crate::{JSGlobalObject, JSValue, JsError, JsResult};

unsafe extern "C" {
    fn Bun__Bindgen__forThisThread(cell: JSValue) -> JSValue;
    safe fn Bun__JSThreads__areEnabled() -> bool;
    safe fn Bun__JSThreads__enterBlocking() -> u64;
    safe fn Bun__JSThreads__sharesVM() -> bool;
    fn Bun__SharedStandardOutput__runWriteOfFileSink(
        function: *mut c_void,
        call: unsafe extern "C" fn(*mut c_void),
    );
    fn Bun__SharedStandardOutput__runWriteOfError(
        function: *mut c_void,
        call: unsafe extern "C" fn(*mut c_void),
    );
    fn Bun__SharedStandardOutput__runBehindBacklog(
        is_stderr: bool,
        function: *mut c_void,
        call: unsafe extern "C" fn(*mut c_void),
    );
    fn Bun__SharedStandardOutput__runSpawn(
        function: *mut c_void,
        call: unsafe extern "C" fn(*mut c_void) -> i32,
    );
    safe fn Bun__JSThreads__keepCurrentThreadOnVM();
    fn Bun__JSThreads__runElsewhere(
        function: *mut c_void,
        call: unsafe extern "C" fn(*mut c_void),
        is_likely_brief: bool,
    );
    safe fn Bun__JSThreads__leaveBlocking(token: u64);
    fn Bun__JSThreads__runBlocking(function: *mut c_void, call: unsafe extern "C" fn(*mut c_void));
    safe fn Bun__JSThreads__lockCell(value: JSValue, shared: bool) -> Option<NonNull<AtomicU8>>;
    safe fn Bun__JSThreads__lockWord(word: &AtomicU8);
    fn Bun__JSThreads__unlockWord(word: NonNull<AtomicU8>);
    safe fn Bun__JSThreads__keepToThisThread(global: &JSGlobalObject, function: JSValue)
    -> JSValue;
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
            visit_seat: seats::visit,
            run_spawn: |f| {
                let mut f: &mut dyn FnMut() -> i32 = f;
                let f = (&raw mut f).cast();
                // SAFETY: it is `Send`, and is not called after this returns.
                unsafe { Bun__SharedStandardOutput__runSpawn(f, call_on_any_thread) };
            },
            run_write: |f| {
                let mut f: &mut dyn FnMut() = f;
                let f = (&raw mut f).cast();
                // SAFETY: it is `Send`, and is not called after this returns.
                unsafe { Bun__SharedStandardOutput__runWriteOfFileSink(f, call_on_any_thread) };
            },
        });
    }
}

// HOST_EXPORT(Bun__JSThreads__areRequested, c)
pub fn are_requested() -> bool {
    bun_core::js_threads::is_requested()
}

// HOST_EXPORT(Bun__JSThreads__areRefused, c)
pub fn are_refused() -> bool {
    bun_core::js_threads::is_refused()
}

/// Calls `f` as if inside a [`Blocking`], which has to copy the stack. It does not keep `errno`.
#[inline]
pub fn blocking<R>(f: impl FnOnce() -> R) -> R {
    #[inline(never)]
    fn run(mut function: &mut dyn FnMut()) {
        unsafe extern "C" fn call(function: *mut c_void) {
            // SAFETY: it is the argument below.
            unsafe { (*function.cast::<&mut dyn FnMut()>())() };
        }
        // SAFETY: C++ calls it on this thread before it returns.
        unsafe { Bun__JSThreads__runBlocking((&raw mut function).cast(), call) };
    }

    if !enabled() {
        return f();
    }
    let (mut f, mut result) = (Some(f), None);
    run(&mut || result = f.take().map(|f| f()));
    result.expect("it is called once")
}

/// Whether the caller is a Thread, rather than the main thread or a Worker.
#[inline]
pub fn is_on_thread() -> bool {
    enabled() && VirtualMachine::get_or_null().is_some_and(VirtualMachine::is_js_thread)
}

/// Whether other Threads have started on this VM, and would have to wait for a system call.
#[inline]
pub fn shares_vm() -> bool {
    enabled() && Bun__JSThreads__sharesVM()
}

/// [`blocking`] on another native thread, while the other Threads of this VM run.
///
/// # Safety
/// `f` uses nothing of the VM or of this native thread.
#[cold]
pub unsafe fn blocking_elsewhere<R>(f: impl FnOnce() -> R) -> R {
    // SAFETY: fn contract.
    unsafe { blocking_elsewhere_with_hint(false, f) }
}

/// With `is_likely_brief`, the other Threads only run once `f` has taken a few milliseconds.
///
/// # Safety
/// As for [`blocking_elsewhere`].
#[cold]
pub unsafe fn blocking_elsewhere_with_hint<R>(is_likely_brief: bool, f: impl FnOnce() -> R) -> R {
    let (mut f, mut result) = (Some(f), None);
    let mut function: &mut dyn FnMut() = &mut || result = f.take().map(|f| f());
    let function = (&raw mut function).cast();
    // SAFETY: fn contract. It has been called when this returns.
    unsafe { Bun__JSThreads__runElsewhere(function, call_on_any_thread, is_likely_brief) };
    result.expect("it is called once")
}

unsafe extern "C" fn call_on_any_thread<R>(function: *mut c_void) -> R {
    bun_core::output::Source::configure_thread();
    // SAFETY: it is passed along with this function, and returns `R`.
    unsafe { (*function.cast::<&mut dyn FnMut() -> R>())() }
}

/// Calls `f` under the console's lock of that stream, and behind what `process.stdout` or
/// `process.stderr` has queued, which may start in the middle of a line.
///
/// # Safety
/// As for [`blocking_elsewhere`].
pub(crate) unsafe fn with_standard_stream(is_stderr: bool, mut f: &mut dyn FnMut()) {
    let f = (&raw mut f).cast();
    // SAFETY: fn contract. It is not called after this returns.
    unsafe { Bun__SharedStandardOutput__runBehindBacklog(is_stderr, f, call_on_any_thread) };
}

/// Writes to stderr, whose reader may be waiting for another thread. Unlike
/// [`with_standard_stream`] it only queues behind errors, and also writes for a terminated Thread.
#[cold]
pub fn write_error(vm: &VirtualMachine, text: &[u8]) {
    let mut write: &mut dyn FnMut() = &mut || {
        let stderr = bun_core::Output::error_writer_buffered();
        let _ = stderr.write_all(text);
        let _ = stderr.flush();
    };
    // `Bun.serve` makes its error page from this, and resets it.
    let _log = vm.log.set_for_scope(bun_ast::Log::default());
    let write = (&raw mut write).cast();
    // SAFETY: it uses nothing of the VM or of this native thread, and is not called after this.
    unsafe { Bun__SharedStandardOutput__runWriteOfError(write, call_on_any_thread) };
}

/// In front of whatever depends on which thread the kernel takes this one to be.
#[inline]
pub fn keep_current_thread_on_vm() {
    if enabled() {
        Bun__JSThreads__keepCurrentThreadOnVM();
    }
}

/// [`blocking`] for work on bytes that are borrowed from JavaScript. Another thread can detach them
/// meanwhile, so with threads `f` gets copies, and `inputs` must not be used afterwards. Without
/// memory for the copies, the other threads wait instead.
#[inline]
pub fn blocking_on<const N: usize, R>(inputs: [&[u8]; N], f: impl FnOnce([&[u8]; N]) -> R) -> R {
    #[cold]
    fn try_concat(inputs: &[&[u8]]) -> Option<Vec<u8>> {
        let mut all = Vec::new();
        all.try_reserve_exact(inputs.iter().map(|input| input.len()).sum())
            .ok()?;
        for input in inputs {
            all.extend_from_slice(input);
        }
        Some(all)
    }

    let Some(copy) = enabled().then(|| try_concat(&inputs)).flatten() else {
        return f(inputs);
    };
    let mut rest = copy.as_slice();
    let inputs = inputs.map(|input| {
        let part;
        (part, rest) = rest.split_at(input.len());
        part
    });
    blocking(|| f(inputs))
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

thread_local! {
    /// How many runs of the shell are on the current Thread's stack. Only counted with debug assertions.
    pub static DEBUG_SHELL_DEPTH: core::cell::Cell<usize> = const { core::cell::Cell::new(0) };
}

/// For a new function that uses this thread's native state, and that a promise reaction can call:
/// those run on the thread that settles the promise. When another thread calls the result, this one
/// calls `function` from its event loop, without a `this`, and the caller gets a promise.
pub fn keep_to_this_thread(global: &JSGlobalObject, function: JSValue) -> JsResult<JSValue> {
    if !enabled() {
        return Ok(function);
    }
    crate::call_zero_is_throw(global, || {
        Bun__JSThreads__keepToThisThread(global, function)
    })
}

/// Only if threads are [`enabled`].
#[cold]
pub fn throw_concurrent_access_error(global: &JSGlobalObject, message: &str) -> JsError {
    global.throw_value(create_concurrent_access_error(global, message))
}

/// What the methods of `value` act on when this thread calls them.
pub(crate) fn as_receiver(value: JSValue) -> JSValue {
    if !enabled() || !value.is_cell() {
        return value;
    }
    // SAFETY: it is a cell.
    let receiver = unsafe { Bun__Bindgen__forThisThread(value) };
    if receiver.is_empty() { value } else { receiver }
}

pub(crate) fn create_concurrent_access_error(global: &JSGlobalObject, message: &str) -> JSValue {
    let message = bun_core::String::clone_utf8(message.as_bytes());
    Bun__JSThreads__createConcurrentAccessError(global, &message)
}
