//! The compiler has a stack of its own, because compiled code may run on a small one.
use crate::cpu::DefaultRounding;
use crate::os::{Stack, Undisturbed, at_fork, take_no_signals};
use bun_cc::Diagnostic;
use core::cell::{Cell, UnsafeCell};
use core::ffi::c_void;
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::Relaxed, Ordering::SeqCst};
#[allow(
    clippy::disallowed_types,
    reason = "the child of a fork may not unlock a mutex of bun_threading"
)]
use std::sync::{Mutex, MutexGuard, PoisonError, TryLockError};

const BYTES: usize = 64 << 20;
/// What the deepest parse leaves to the passes that walk its trees.
const BYTES_KEPT_FREE: usize = 48 << 20;

type Held = MutexGuard<'static, Option<Stack>>;

#[allow(clippy::disallowed_types, reason = "as above")]
static STACK: Mutex<Option<Stack>> = Mutex::new(None);

/// Held by the thread that works aside. It comes ahead of `STACK`.
#[allow(clippy::disallowed_types, reason = "as above")]
static WORK: Mutex<()> = Mutex::new(());
/// The thread that holds `STACK`, or zero.
static OCCUPANT: AtomicUsize = AtomicUsize::new(0);
static PROCESS: AtomicU32 = AtomicU32::new(0);

static IS_AT_WORK: AtomicBool = AtomicBool::new(false);
static IS_TO_STOP: AtomicBool = AtomicBool::new(false);
static HAS_STOPPED: AtomicBool = AtomicBool::new(false);

type HeldUndisturbed = (Option<MutexGuard<'static, ()>>, Held, Undisturbed);
struct HeldAcrossFork(UnsafeCell<Option<HeldUndisturbed>>);
// SAFETY: only the holder of the lock gets at it.
unsafe impl Sync for HeldAcrossFork {}
static HELD_ACROSS_FORK: HeldAcrossFork = HeldAcrossFork(UnsafeCell::new(None));

thread_local! {
    static IS_IN_THE_COMPILER: Cell<bool> = const { Cell::new(false) };
}

fn this_thread() -> usize {
    IS_IN_THE_COMPILER.with(|it| it.as_ptr().addr())
}

fn lock() -> Held {
    STACK.lock().unwrap_or_else(PoisonError::into_inner)
}

fn lock_work() -> MutexGuard<'static, ()> {
    WORK.lock().unwrap_or_else(PoisonError::into_inner)
}

extern "C" fn before_fork() {
    // The report of a crash is sent by a child.
    if IS_IN_THE_COMPILER.get() {
        return;
    }
    let undisturbed = Undisturbed::begin();
    let held = (works_aside().then(lock_work), lock(), undisturbed);
    // SAFETY: the lock is held.
    unsafe { *HELD_ACROSS_FORK.0.get() = Some(held) };
}

extern "C" fn after_fork() {
    // SAFETY: as above.
    let mut held = unsafe { (*HELD_ACROSS_FORK.0.get()).take() };
    held.iter_mut().for_each(|it| it.2.keep_latest_error());
}

extern "C" fn after_fork_in_child() {
    PROCESS.store(std::process::id(), Relaxed);
    after_fork();
}

/// None in a child of `vfork`, `_Fork` or `clone`, of which `pthread_atfork` does not tell, and which cannot have another thread.
pub(crate) fn this_process() -> Option<u32> {
    Some(PROCESS.load(Relaxed)).filter(|&it| it == std::process::id())
}

/// On another thread, until it returns false. The caller is in the compiler. False if there is no thread.
pub(crate) fn work_aside(mut step: impl FnMut() -> bool + Send + 'static) -> bool {
    let thread = std::thread::Builder::new().name("C compiler".into());
    let run = move || {
        let _rounding = DefaultRounding::begin();
        IS_IN_THE_COMPILER.set(true);
        let mut goes_on = true;
        while goes_on {
            let _held = lock_work();
            IS_AT_WORK.store(true, SeqCst);
            goes_on = !IS_TO_STOP.load(SeqCst) && step();
            IS_AT_WORK.store(false, SeqCst);
        }
    };
    take_no_signals();
    thread.stack_size(BYTES).spawn(run).is_ok()
}

pub(crate) fn works_aside() -> bool {
    !HAS_STOPPED.load(SeqCst)
}

/// For good, so that a copy of the process finds the compiler at rest.
#[cfg(target_os = "linux")]
pub(crate) fn stop_working_aside() {
    if works_aside() {
        let _undisturbed = Undisturbed::begin();
        IS_TO_STOP.store(true, SeqCst);
        while IS_AT_WORK.load(SeqCst) {
            std::thread::sleep(core::time::Duration::from_micros(50));
        }
        HAS_STOPPED.store(true, SeqCst);
    }
}

fn new_stack() -> Option<Stack> {
    let stack = Stack::new(BYTES)?;
    PROCESS.store(std::process::id(), Relaxed);
    at_fork(before_fork, after_fork, after_fork_in_child);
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
    if OCCUPANT.load(Relaxed) == this_thread() {
        return Err(String::from(
            "the C compiler has been interrupted by code that it has yet to compile",
        )
        .into());
    }
    let _undisturbed = Undisturbed::begin();
    run_with(lock(), work)
}

pub(crate) fn is_in_the_compiler() -> bool {
    IS_IN_THE_COMPILER.get()
}

/// Not at all if it stays busy, as when it has crashed.
pub(crate) fn with_compiler_at_rest(work: impl FnOnce()) {
    for _ in 0..50 {
        if let Ok(_held) = STACK.try_lock() {
            return work();
        }
        std::thread::sleep(core::time::Duration::from_millis(1));
    }
}

/// For a step of the work aside, which has a stack of the same size to itself.
pub(crate) fn enter_from_aside<R>(work: impl FnOnce(usize) -> R) -> R {
    let held = lock();
    OCCUPANT.store(this_thread(), Relaxed);
    let result = work((&raw const held).addr() - (BYTES - BYTES_KEPT_FREE));
    OCCUPANT.store(0, Relaxed);
    result
}

/// The one who is in may be waiting for the caller, which has taken the place of a function of the system.
pub(crate) fn enter_unless_occupied<R: Default>(
    work: impl FnOnce(usize) -> Result<R, Diagnostic>,
) -> Result<R, Diagnostic> {
    if OCCUPANT.load(Relaxed) != 0 {
        return Ok(R::default());
    }
    let _undisturbed = Undisturbed::begin();
    match STACK.try_lock() {
        Ok(stack) => run_with(stack, work),
        Err(TryLockError::Poisoned(it)) => run_with(it.into_inner(), work),
        Err(TryLockError::WouldBlock) => Ok(R::default()),
    }
}

fn run_with<R>(
    stack: Held,
    work: impl FnOnce(usize) -> Result<R, Diagnostic>,
) -> Result<R, Diagnostic> {
    let (mut work, mut result) = (Some(work), None);
    run_on_stack(stack, &mut |stack_limit| {
        result = work.take().map(|it| it(stack_limit));
    });
    result.unwrap_or_else(|| Err(no_address_space()))
}

fn run_on_stack(mut stack: Held, work: &mut dyn FnMut(usize)) {
    let _rounding = DefaultRounding::begin();
    if stack.is_none() {
        *stack = new_stack();
    }
    let Some(stack) = stack.as_mut() else {
        return;
    };
    let was_in = IS_IN_THE_COMPILER.replace(true);
    OCCUPANT.store(this_thread(), Relaxed);
    let bottom = stack.bottom();
    let mut run: &mut dyn FnMut() = &mut || work(bottom.addr() + BYTES_KEPT_FREE);
    // SAFETY: the stack belongs to the holder of the lock.
    unsafe {
        #[cfg(bun_asan)]
        let mut fake_stack = core::ptr::null_mut();
        #[cfg(bun_asan)]
        __sanitizer_start_switch_fiber(&raw mut fake_stack, bottom.cast(), BYTES);
        stack.call(arrive, (&raw mut run).cast());
        #[cfg(bun_asan)]
        __sanitizer_finish_switch_fiber(fake_stack, core::ptr::null_mut(), core::ptr::null_mut());
    }
    OCCUPANT.store(0, Relaxed);
    IS_IN_THE_COMPILER.set(was_in);
}
