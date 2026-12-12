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
/// That thread.
static MAY_BE_IN_HANDLER: AtomicBool = AtomicBool::new(false);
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

pub(crate) extern "C" fn before_fork() {
    // The report of a crash is sent by a child.
    if IS_IN_THE_COMPILER.get() {
        return;
    }
    let undisturbed = Undisturbed::begin();
    let held = (works_aside().then(lock_work), lock(), undisturbed);
    // SAFETY: the lock is held.
    unsafe { *HELD_ACROSS_FORK.0.get() = Some(held) };
}

pub(crate) extern "C" fn after_fork() {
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
pub(crate) fn work_aside(step: Step) -> bool {
    match aides::take(step) {
        Ok(()) => true,
        Err(step) => !MAY_BE_IN_HANDLER.load(Relaxed) && start_thread(|| repeat(step)),
    }
}

type Step = Box<dyn FnMut() -> bool + Send>;

fn repeat(mut step: Step) {
    let mut goes_on = true;
    while goes_on {
        let _held = lock_work();
        IS_AT_WORK.store(true, SeqCst);
        goes_on = !IS_TO_STOP.load(SeqCst) && step();
        IS_AT_WORK.store(false, SeqCst);
    }
}

fn start_thread(run: impl FnOnce() + Send + 'static) -> bool {
    let thread = std::thread::Builder::new().name("C compiler".into());
    take_no_signals();
    let started = thread.stack_size(BYTES).spawn(|| {
        let _rounding = DefaultRounding::begin();
        IS_IN_THE_COMPILER.set(true);
        run();
    });
    let is_started = started.is_ok();
    #[cfg(target_os = "linux")]
    started.into_iter().for_each(threads::note);
    is_started
}

#[cfg(target_os = "linux")]
pub(crate) mod threads {
    use super::*;
    use core::mem::ManuallyDrop;
    use std::thread::JoinHandle;

    /// For the holder of `STACK`. Those of another process are not to be touched.
    static ALL: bun_threading::Guarded<Vec<(u32, ManuallyDrop<JoinHandle<()>>)>> =
        bun_threading::Guarded::new(Vec::new());

    fn take(is_meant: impl Fn(&JoinHandle<()>) -> bool) -> Vec<JoinHandle<()>> {
        let mut all = ALL.lock();
        all.retain(|it| it.0 == std::process::id());
        let meant = all.extract_if(.., |it| is_meant(&it.1));
        meant.map(|it| ManuallyDrop::into_inner(it.1)).collect()
    }

    pub(super) fn note(thread: JoinHandle<()>) {
        take(JoinHandle::is_finished);
        (ALL.lock()).push((std::process::id(), ManuallyDrop::new(thread)));
    }

    /// Of those that `stop_working_aside` has sent away.
    pub(crate) fn wait_for_their_end() {
        static HAVE_ENDED: AtomicBool = AtomicBool::new(false);
        if !is_in_the_compiler() && !HAVE_ENDED.swap(true, SeqCst) {
            let _undisturbed = Undisturbed::begin();
            let held = lock();
            let all = take(|_| true);
            drop(held);
            all.into_iter().for_each(|it| drop(it.join()));
        }
    }
}

#[cfg(unix)]
pub(crate) fn wait_for_step_aside() {
    if works_aside() && !is_in_the_compiler() {
        let _undisturbed = Undisturbed::begin();
        drop(lock_work());
    }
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
        aides::dismiss();
    }
}

/// A signal may interrupt an allocator. One thread gets in for the code that handles it, and one stays to work aside, for none can be started then.
#[cfg(unix)]
pub(crate) mod aides {
    use super::*;
    use bun_threading::{Futex, Guarded};
    use core::sync::atomic::AtomicPtr;

    const IS_IDLE: u32 = 0;
    const IS_ASKED: u32 = 1;
    const IS_DISMISSED: u32 = 2;
    static STATE: AtomicU32 = AtomicU32::new(IS_IDLE);
    static WORK: AtomicPtr<c_void> = AtomicPtr::new(core::ptr::null_mut());
    /// For the holder of `STACK`.
    static STEPS: Guarded<Vec<Step>> = Guarded::new(Vec::new());
    static NEWS_ABOUT_STEPS: AtomicU32 = AtomicU32::new(0);
    static READY: AtomicU32 = AtomicU32::new(0);
    static ENGAGED_BY: AtomicU32 = AtomicU32::new(0);
    static LIVE_IN: AtomicU32 = AtomicU32::new(0);
    static HAS_HANDLERS: AtomicBool = AtomicBool::new(false);
    static ONE_HOLDS_NOTHING_BACK: AtomicBool = AtomicBool::new(false);

    fn change_to(state: u32) {
        STATE.store(state, SeqCst);
        Futex::wake(&STATE, u32::MAX);
    }

    fn wait_while(state: u32) {
        while STATE.load(SeqCst) == state {
            Futex::wait_forever(&STATE, state);
        }
    }

    fn tell_about_steps() {
        NEWS_ABOUT_STEPS.fetch_add(1, SeqCst);
        Futex::wake(&NEWS_ABOUT_STEPS, 1);
    }

    /// Bun's allocator and that of the loader set themselves up for the thread.
    fn get_ready() {
        drop(core::hint::black_box((Box::new(0u8), Box::new(0u64))));
        // SAFETY: the name is terminated.
        unsafe {
            libc::dlsym(libc::RTLD_DEFAULT, c"".as_ptr());
            libc::dlerror();
        }
        READY.fetch_add(1, SeqCst);
        Futex::wake(&READY, 1);
    }

    fn take_steps() {
        get_ready();
        loop {
            let news = NEWS_ABOUT_STEPS.load(SeqCst);
            match enter_from_aside(|_| STEPS.lock().pop()) {
                Some(step) => repeat(step),
                None if STATE.load(SeqCst) == IS_DISMISSED => return,
                None => Futex::wait_forever(&NEWS_ABOUT_STEPS, news),
            }
        }
    }

    fn serve() {
        get_ready();
        loop {
            wait_while(IS_IDLE);
            if STATE.load(SeqCst) == IS_DISMISSED {
                return;
            }
            // SAFETY: `ask` has stored this type, and waits.
            let work = unsafe { &mut *WORK.load(SeqCst).cast::<&mut dyn FnMut(usize)>() };
            occupy(work);
            change_to(IS_IDLE);
        }
    }

    pub(super) fn may_be_in_handler(undisturbed: &Undisturbed) -> bool {
        HAS_HANDLERS.load(Relaxed)
            && (ONE_HOLDS_NOTHING_BACK.load(Relaxed) || undisturbed.were_some_held_back())
    }

    fn are_there() -> bool {
        works_aside() && this_process() == Some(LIVE_IN.load(Relaxed))
    }

    /// False if it has not been done. The caller holds `STACK`.
    pub(super) fn ask(mut work: &mut dyn FnMut(usize)) -> bool {
        if !are_there() || crate::loader::is_held_by_this_thread() {
            return false;
        }
        WORK.store((&raw mut work).cast(), SeqCst);
        change_to(IS_ASKED);
        wait_while(IS_ASKED);
        true
    }

    pub(super) fn take(step: Step) -> Result<(), Step> {
        if !are_there() {
            return Err(step);
        }
        STEPS.lock().push(step);
        tell_about_steps();
        Ok(())
    }

    /// The caller handles no signal.
    pub(crate) fn engage() {
        if !is_in_the_compiler() && process_without().is_some() {
            let _undisturbed = Undisturbed::begin();
            let _held = lock();
            engage_now();
        }
    }

    fn process_without() -> Option<u32> {
        let process = HAS_HANDLERS.load(Relaxed).then(this_process)?;
        process.filter(|&it| it != ENGAGED_BY.load(Relaxed))
    }

    /// The caller holds `STACK`.
    pub(super) fn engage_now() {
        if let Some(process) = process_without()
            && works_aside()
            && !crate::loader::is_held_by_this_thread()
        {
            ENGAGED_BY.store(process, Relaxed);
            READY.store(0, SeqCst);
            if start_thread(take_steps) && start_thread(serve) {
                while let ready @ ..2 = READY.load(SeqCst) {
                    Futex::wait_forever(&READY, ready);
                }
                LIVE_IN.store(process, Relaxed);
            }
        }
    }

    /// Ahead of the call that sets it. `holds_back`: its signal has to wait while it runs.
    pub(crate) fn expect_handler(handler: usize, holds_back: bool) {
        if [libc::SIG_DFL, libc::SIG_IGN].contains(&handler) {
            return;
        }
        let is_in_none =
            !crate::program::ahead::have_retired() && !may_be_in_handler(&Undisturbed::begin());
        HAS_HANDLERS.store(true, Relaxed);
        ONE_HOLDS_NOTHING_BACK.fetch_or(!holds_back, Relaxed);
        if is_in_none {
            // The system allocates at the first time.
            crate::os::keep_copies(crate::os::copies());
            engage();
        }
        crate::program::ahead::of_handler(handler);
    }

    #[cfg(target_os = "linux")]
    pub(super) fn dismiss() {
        if !is_in_the_compiler() && this_process() == Some(ENGAGED_BY.load(Relaxed)) {
            let _held = lock();
            change_to(IS_DISMISSED);
            tell_about_steps();
        }
    }
}

#[cfg(windows)]
mod aides {
    pub(super) fn take(step: super::Step) -> Result<(), super::Step> {
        Err(step)
    }

    pub(super) fn may_be_in_handler(_: &super::Undisturbed) -> bool {
        false
    }

    pub(super) fn ask(_: &mut dyn FnMut(usize)) -> bool {
        false
    }

    pub(super) fn engage_now() {}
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

/// What handles the overflow of a stack may not return, and would take the lock along.
fn overflow_now_or_never() {
    #[cfg(unix)]
    for kilobytes in 1..=if cfg!(debug_assertions) { 6 } else { 1 } {
        crate::cpu::touch_stack(kilobytes << 10);
    }
}

/// One thread at a time gets in. `work` takes the `stack_limit` of the compiler.
pub(crate) fn enter<R>(work: impl FnOnce(usize) -> Result<R, Diagnostic>) -> Result<R, Diagnostic> {
    if OCCUPANT.load(Relaxed) == this_thread() {
        return Err(String::from(
            "the C compiler has been interrupted by code that it has yet to compile",
        )
        .into());
    }
    overflow_now_or_never();
    let undisturbed = Undisturbed::begin();
    run_with(lock(), &undisturbed, work)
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
    let _held = lock();
    occupy(work)
}

fn occupy<R>(work: impl FnOnce(usize) -> R) -> R {
    OCCUPANT.store(this_thread(), Relaxed);
    let stack_limit = (&raw const work).addr() - (BYTES - BYTES_KEPT_FREE);
    let result = work(stack_limit);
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
    overflow_now_or_never();
    let undisturbed = Undisturbed::begin();
    #[cfg(unix)]
    if aides::may_be_in_handler(&undisturbed) && bun_alloc::mimalloc::is_thread_holding_lock() {
        return Ok(R::default());
    }
    match STACK.try_lock() {
        Ok(stack) => run_with(stack, &undisturbed, work),
        Err(TryLockError::Poisoned(it)) => run_with(it.into_inner(), &undisturbed, work),
        Err(TryLockError::WouldBlock) => Ok(R::default()),
    }
}

/// A handler waits but a moment, for the one who is in may be waiting for the thread that it has interrupted.
#[cfg(unix)]
pub(crate) fn enter_if_that_is_safe<R>(work: &dyn Fn(usize) -> R) -> Option<R> {
    let work = |stack_limit| Ok(Some(work(stack_limit)));
    overflow_now_or_never();
    if !aides::may_be_in_handler(&Undisturbed::begin()) {
        return enter(work).ok()?;
    }
    (0..50).find_map(|turn| {
        std::thread::sleep(core::time::Duration::from_millis(turn.min(1)));
        enter_unless_occupied(work).ok()?
    })
}

fn run_with<R>(
    mut stack: Held,
    undisturbed: &Undisturbed,
    work: impl FnOnce(usize) -> Result<R, Diagnostic>,
) -> Result<R, Diagnostic> {
    let (mut work, mut result) = (Some(work), None);
    let mut run = |stack_limit| result = work.take().map(|it| it(stack_limit));
    let may_be_in_handler = aides::may_be_in_handler(undisturbed);
    if !may_be_in_handler || !aides::ask(&mut run) {
        MAY_BE_IN_HANDLER.store(may_be_in_handler, Relaxed);
        run_on_stack(&mut stack, &mut |stack_limit| {
            if !may_be_in_handler {
                // The child of a `fork` has the handlers of its parent.
                aides::engage_now();
            }
            run(stack_limit);
        });
        MAY_BE_IN_HANDLER.store(false, Relaxed);
    }
    result.unwrap_or_else(|| Err(no_address_space()))
}

fn run_on_stack(stack: &mut Option<Stack>, work: &mut dyn FnMut(usize)) {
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
