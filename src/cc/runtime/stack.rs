//! The compiler has a stack of its own, because compiled code may run on a small one.
use crate::backend;
use crate::cpu::{DefaultRounding, call_on_stack};
use crate::os::{Region, Undisturbed};
use bun_cc::Diagnostic;
use core::cell::UnsafeCell;
use core::ffi::c_void;
#[allow(
    clippy::disallowed_types,
    reason = "the child of a fork may not unlock a mutex of bun_threading"
)]
use std::sync::{Mutex, MutexGuard, PoisonError};

const BYTES: usize = 64 << 20;
/// The largest size of pages.
const BYTES_OF_GUARD: usize = 64 << 10;
/// What the deepest parse leaves to the passes that walk its trees.
const BYTES_KEPT_FREE: usize = 48 << 20;

type Held = MutexGuard<'static, Option<Region>>;

#[allow(clippy::disallowed_types, reason = "as above")]
static STACK: Mutex<Option<Region>> = Mutex::new(None);

struct HeldAcrossFork(UnsafeCell<Option<Held>>);
// SAFETY: only the holder of the lock gets at it.
unsafe impl Sync for HeldAcrossFork {}
static HELD_ACROSS_FORK: HeldAcrossFork = HeldAcrossFork(UnsafeCell::new(None));

fn lock() -> Held {
    STACK.lock().unwrap_or_else(PoisonError::into_inner)
}

extern "C" fn before_fork() {
    let held = lock();
    // SAFETY: the lock is held.
    unsafe { *HELD_ACROSS_FORK.0.get() = Some(held) };
}

extern "C" fn after_fork_in_parent() {
    // SAFETY: as above.
    drop(unsafe { (*HELD_ACROSS_FORK.0.get()).take() });
}

extern "C" fn after_fork_in_child() {
    backend::start_in_this_process();
    after_fork_in_parent();
}

fn new_stack() -> Option<Region> {
    let stack = Region::new(BYTES).filter(|stack| stack.forbid_access(0..BYTES_OF_GUARD))?;
    backend::start_in_this_process();
    // SAFETY: functions without parameters.
    unsafe {
        libc::pthread_atfork(
            Some(before_fork),
            Some(after_fork_in_parent),
            Some(after_fork_in_child),
        )
    };
    Some(stack)
}

#[cfg(bun_asan)]
unsafe extern "C" {
    fn __sanitizer_start_switch_fiber(
        fake_stack: *mut *mut c_void,
        bottom: *const c_void,
        size: usize,
    );
    fn __sanitizer_finish_switch_fiber(
        fake_stack: *mut c_void,
        old_bottom: *mut *const c_void,
        old_size: *mut usize,
    );
}

unsafe extern "C" fn arrive(work: *mut c_void) {
    #[cfg(bun_asan)]
    let (mut bottom, mut size) = (core::ptr::null(), 0);
    // SAFETY: `enter` passes this type.
    unsafe {
        #[cfg(bun_asan)]
        __sanitizer_finish_switch_fiber(core::ptr::null_mut(), &raw mut bottom, &raw mut size);
        (*work.cast::<&mut dyn FnMut()>())();
        #[cfg(bun_asan)]
        __sanitizer_start_switch_fiber(core::ptr::null_mut(), bottom, size);
    }
}

pub(crate) fn no_address_space() -> Diagnostic {
    String::from("could not reserve address space for C").into()
}

/// One thread at a time gets in. `work` takes the `stack_limit` of the compiler.
pub(crate) fn enter<R>(work: impl FnOnce(usize) -> Result<R, Diagnostic>) -> Result<R, Diagnostic> {
    let (mut work, mut result) = (Some(work), None);
    run_on_stack(&mut |stack_limit| result = work.take().map(|it| it(stack_limit)));
    result.unwrap_or_else(|| Err(no_address_space()))
}

fn run_on_stack(work: &mut dyn FnMut(usize)) {
    let _undisturbed = Undisturbed::begin();
    let mut stack = lock();
    let _rounding = DefaultRounding::begin();
    if stack.is_none() {
        *stack = new_stack();
    }
    let Some(bottom) = stack.as_ref().map(Region::as_ptr) else {
        return;
    };
    let mut run: &mut dyn FnMut() = &mut || work(bottom.addr() + BYTES_KEPT_FREE);
    // SAFETY: the stack belongs to the holder of the lock.
    unsafe {
        #[cfg(bun_asan)]
        let mut fake_stack = core::ptr::null_mut();
        #[cfg(bun_asan)]
        __sanitizer_start_switch_fiber(&raw mut fake_stack, bottom.cast(), BYTES);
        call_on_stack(arrive, (&raw mut run).cast(), bottom.add(BYTES));
        #[cfg(bun_asan)]
        __sanitizer_finish_switch_fiber(fake_stack, core::ptr::null_mut(), core::ptr::null_mut());
    }
}
