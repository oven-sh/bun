//! Where the copies of thread-local variables are kept, and the count of the threads that C code has started.
use crate::os::{is_main_thread, take_no_signals};
use crate::stack::aides;
use crate::thread_local::{Copies, free};
use core::ffi::{CStr, c_int, c_void};
use core::sync::atomic::{AtomicBool, AtomicPtr, AtomicU32, AtomicUsize, Ordering::SeqCst};
use std::alloc::{Layout, handle_alloc_error};
use std::thread::Thread;

/// `PTHREAD_DESTRUCTOR_ITERATIONS`
const ROUNDS_OF_DESTRUCTORS: usize = 4;
const ROUND: usize = 7;
const IS_COUNTED: usize = 8;

static RUNNING: AtomicU32 = AtomicU32::new(0);
/// Another one has forked.
static HAS_NO_MAIN_THREAD: AtomicBool = AtomicBool::new(false);
static WAITS_FOR_THE_LAST: AtomicPtr<Thread> = AtomicPtr::new(core::ptr::null_mut());

/// The address of the copies, `IS_COUNTED`, and the round of destructors that comes next.
/// What `thread_local!` makes may be gone ahead of the handlers of `atexit` and `pthread_key_create`.
fn state() -> usize {
    // SAFETY: the key exists.
    unsafe { libc::pthread_getspecific(key()) as usize }
}

fn set_state(state: usize) {
    // SAFETY: as above.
    unsafe { libc::pthread_setspecific(key(), state as *const c_void) };
}

fn copies_in(state: usize) -> *mut Copies {
    (state & !(IS_COUNTED | ROUND)) as *mut Copies
}

pub(crate) fn copies() -> *mut Copies {
    copies_in(state())
}

pub(crate) fn keep_copies(copies: *mut Copies) {
    set_state(copies as usize | (state() & (IS_COUNTED | ROUND)).max(1));
}

fn key() -> libc::pthread_key_t {
    extern "C" fn after_fork_in_child() {
        let is_counted = state() & IS_COUNTED != 0;
        RUNNING.store(is_counted.into(), SeqCst);
        HAS_NO_MAIN_THREAD.store(is_counted, SeqCst);
        WAITS_FOR_THE_LAST.store(core::ptr::null_mut(), SeqCst);
    }
    static KEY: std::sync::OnceLock<libc::pthread_key_t> = std::sync::OnceLock::new();
    *KEY.get_or_init(|| {
        let mut key = 0;
        // SAFETY: `key` is writable.
        unsafe {
            libc::pthread_key_create(&raw mut key, Some(at_end_of_thread));
            libc::pthread_atfork(None, None, Some(after_fork_in_child));
        }
        key
    })
}

unsafe extern "C" fn at_end_of_thread(state: *mut c_void) {
    let state = state as usize;
    if state & ROUND < ROUNDS_OF_DESTRUCTORS {
        return set_state(state + 1);
    }
    let is_last = state & IS_COUNTED != 0 && RUNNING.fetch_sub(1, SeqCst) == 1;
    if is_last && HAS_NO_MAIN_THREAD.load(SeqCst) {
        set_state(state & !IS_COUNTED);
        // SAFETY: ends the process.
        unsafe { libc::exit(0) };
    }
    // SAFETY: the key no longer has them.
    unsafe { free(copies_in(state)) };
    if is_last {
        // SAFETY: null, or leaked by `pthread_exit`.
        unsafe { WAITS_FOR_THE_LAST.load(SeqCst).as_ref() }.map(Thread::unpark);
    }
}

type Start = unsafe extern "C" fn(*mut c_void) -> usize;

#[cfg(bun_asan)]
unsafe extern "C" {
    safe fn __asan_handle_no_return();
}

/// Bun's allocator would start a thread of its own.
unsafe extern "C" fn run(note: *mut c_void) -> usize {
    // The stack may be that of a thread which a fork has left behind.
    #[cfg(bun_asan)]
    __asan_handle_no_return();
    // SAFETY: made by `count`.
    unsafe {
        let (start, argument) = note.cast::<(Start, *mut c_void)>().read();
        libc::free(note);
        set_state(IS_COUNTED | 1);
        start(argument)
    }
}

fn count(start: Start, argument: *mut c_void, create: &dyn Fn(*mut c_void) -> c_int) -> c_int {
    key();
    aides::engage();
    crate::program::ahead::of_thread();
    let layout = Layout::new::<(Start, *mut c_void)>();
    // SAFETY: returns null or that many bytes.
    let note = unsafe { libc::malloc(layout.size()) };
    if note.is_null() {
        handle_alloc_error(layout);
    }
    // SAFETY: as above.
    unsafe { note.cast::<(Start, *mut c_void)>().write((start, argument)) };
    RUNNING.fetch_add(1, SeqCst);
    let error = create(note);
    if error != 0 {
        // SAFETY: no thread has taken it.
        unsafe { libc::free(note) };
        RUNNING.fetch_sub(1, SeqCst);
    }
    error
}

static PTHREAD_CREATE: AtomicUsize = AtomicUsize::new(0);
static THRD_CREATE: AtomicUsize = AtomicUsize::new(0);
static PTHREAD_EXIT: AtomicUsize = AtomicUsize::new(0);

type Attributes = libc::pthread_attr_t;

/// glibc takes the thread-local variables of the executable from the stack, and the smallest one of musl is too small to call the compiler. The copy is not to be destroyed.
///
/// # Safety
/// `attributes` is null or initialized.
#[cfg(target_os = "linux")]
unsafe fn with_room_for_bun(attributes: *const Attributes) -> Option<Attributes> {
    const ROOM: usize = 64 << 10;
    let (mut lowest, mut size) = (core::ptr::null_mut(), 0);
    // SAFETY: as the caller promises.
    unsafe {
        let mut copy = *attributes.as_ref()?;
        libc::pthread_attr_getstack(attributes, &raw mut lowest, &raw mut size);
        let is_allocated = lowest.addr().wrapping_add(size) != 0;
        #[cfg(target_env = "musl")]
        libc::pthread_attr_getstacksize(attributes, &raw mut size);
        if is_allocated || size == 0 {
            return None;
        }
        libc::pthread_attr_setstacksize(&raw mut copy, size.checked_add(ROOM)?);
        Some(copy)
    }
}

#[cfg(not(target_os = "linux"))]
unsafe fn with_room_for_bun(_: *const Attributes) -> Option<Attributes> {
    None
}

unsafe extern "C" fn pthread_create(
    thread: usize,
    attributes: *const Attributes,
    start: Start,
    argument: *mut c_void,
) -> c_int {
    type Create = unsafe extern "C" fn(usize, *const Attributes, Start, *mut c_void) -> c_int;
    // SAFETY: as the caller promises.
    let larger = unsafe { with_room_for_bun(attributes) };
    let attributes = larger.as_ref().map_or(attributes, core::ptr::from_ref);
    // SAFETY: `replacement_of` has stored the function of this name.
    count(start, argument, &|start| unsafe {
        core::mem::transmute::<usize, Create>(PTHREAD_CREATE.load(SeqCst))(
            thread, attributes, run, start,
        )
    })
}

unsafe extern "C" fn thrd_create(thread: usize, start: Start, argument: *mut c_void) -> c_int {
    type Create = unsafe extern "C" fn(usize, Start, *mut c_void) -> c_int;
    // SAFETY: as above.
    count(start, argument, &|start| unsafe {
        core::mem::transmute::<usize, Create>(THRD_CREATE.load(SeqCst))(thread, run, start)
    })
}

/// A process ends with its last thread, and this one has threads that never end.
unsafe extern "C" fn pthread_exit(result: usize) -> ! {
    // SAFETY: as above.
    unsafe {
        if !is_main_thread() || state() & IS_COUNTED != 0 {
            core::mem::transmute::<usize, unsafe extern "C" fn(usize) -> !>(
                PTHREAD_EXIT.load(SeqCst),
            )(result);
        }
        take_no_signals();
        WAITS_FOR_THE_LAST.store(Box::leak(Box::new(std::thread::current())), SeqCst);
        while RUNNING.load(SeqCst) != 0 {
            std::thread::park();
        }
        libc::exit(0)
    }
}

unsafe extern "C" fn thrd_exit(result: c_int) -> ! {
    // SAFETY: what the C library does.
    unsafe { pthread_exit(result as usize) }
}

static SIGACTION: AtomicUsize = AtomicUsize::new(0);

unsafe extern "C" fn sigaction(
    signal: c_int,
    new: *const libc::sigaction,
    old: *mut libc::sigaction,
) -> c_int {
    type Set = unsafe extern "C" fn(c_int, *const libc::sigaction, *mut libc::sigaction) -> c_int;
    // SAFETY: as the caller promises, and `replacement_of` has stored the function of this name.
    unsafe {
        if let Some(it) = new.as_ref() {
            aides::expect_handler(it.sa_sigaction, it.sa_flags & libc::SA_NODEFER == 0);
        }
        core::mem::transmute::<usize, Set>(SIGACTION.load(SeqCst))(signal, new, old)
    }
}

const BSD: usize = 0;
const SIGSET: usize = 1;
const SYSTEM_V: usize = 2;
static SIGNAL: [AtomicUsize; 3] = [const { AtomicUsize::new(0) }; 3];

unsafe extern "C" fn signal<const KIND: usize>(signal: c_int, handler: usize) -> usize {
    type Set = unsafe extern "C" fn(c_int, usize) -> usize;
    aides::expect_handler(handler, KIND != SYSTEM_V);
    // SAFETY: as above.
    unsafe { core::mem::transmute::<usize, Set>(SIGNAL[KIND].load(SeqCst))(signal, handler) }
}

/// They copy the process without telling `pthread_atfork`, or want it to have but one thread.
#[cfg(target_os = "linux")]
mod unannounced {
    use super::*;
    use crate::program::ahead;
    use crate::stack::{after_fork, before_fork, stop_working_aside};

    pub(super) static FORK: AtomicUsize = AtomicUsize::new(0);

    /// As many arguments as any of them takes.
    type Function = unsafe extern "C" fn(usize, usize, usize, usize, usize, usize, usize) -> usize;

    fn prepare() {
        ahead::of_copy();
        stop_working_aside();
    }

    /// The copy has to come by `after_fork` as well.
    fn announce(copy: impl FnOnce() -> usize) -> usize {
        prepare();
        before_fork();
        let result = copy();
        after_fork();
        result
    }

    pub(super) unsafe extern "C" fn fork() -> c_int {
        // SAFETY: `replacement_of` has stored the function of this name.
        announce(|| unsafe {
            core::mem::transmute::<usize, unsafe extern "C" fn() -> c_int>(FORK.load(SeqCst))()
                as usize
        }) as c_int
    }

    unsafe extern "C" fn start_copy(note: &[usize; 2]) -> usize {
        after_fork();
        // SAFETY: as `clone` has been given them.
        unsafe { core::mem::transmute::<usize, Start>(note[0])(note[1] as *mut c_void) }
    }

    pub(super) unsafe extern "C" fn clone(
        start: usize,
        stack: usize,
        flags: usize,
        argument: usize,
        a: usize,
        b: usize,
        c: usize,
    ) -> usize {
        // SAFETY: integers are passed alike, whether they are named or not.
        let call = |start, argument| unsafe {
            core::mem::transmute::<*const (), Function>(libc::clone as *const ())(
                start, stack, flags, argument, a, b, c,
            )
        };
        if flags & libc::CLONE_VM as usize != 0 || start == 0 {
            return call(start, argument);
        }
        let note = [start, argument];
        announce(|| call(start_copy as *const () as usize, note.as_ptr() as usize))
    }

    pub(super) unsafe extern "C" fn syscall(
        number: usize,
        a: usize,
        b: usize,
        c: usize,
        d: usize,
        e: usize,
        f: usize,
    ) -> usize {
        // SAFETY: as above.
        let call = || unsafe {
            core::mem::transmute::<*const (), Function>(libc::syscall as *const ())(
                number, a, b, c, d, e, f,
            )
        };
        match number as libc::c_long {
            libc::SYS_clone if a & libc::CLONE_VM as usize != 0 => call(),
            libc::SYS_clone if b == 0 => announce(call),
            libc::SYS_clone | libc::SYS_clone3 => {
                prepare();
                call()
            }
            #[cfg(target_arch = "x86_64")]
            libc::SYS_fork => announce(call),
            libc::SYS_unshare => unshare(a as c_int) as usize,
            libc::SYS_setns => setns(a as c_int, b as c_int) as usize,
            _ => call(),
        }
    }

    /// It takes the threads of the compiler a moment to go.
    fn without_compiler(call: impl Fn() -> c_int) -> c_int {
        stop_working_aside();
        let is_refused = || std::io::Error::last_os_error().raw_os_error() == Some(libc::EINVAL);
        let mut result = call();
        for _ in 0..200 {
            if result == 0 || !is_refused() {
                break;
            }
            std::thread::sleep(core::time::Duration::from_micros(100));
            result = call();
        }
        result
    }

    pub(super) extern "C" fn unshare(flags: c_int) -> c_int {
        // SAFETY: takes no pointer.
        without_compiler(|| unsafe { libc::unshare(flags) })
    }

    pub(super) extern "C" fn setns(file: c_int, kind: c_int) -> c_int {
        // SAFETY: as above.
        without_compiler(|| unsafe { libc::setns(file, kind) })
    }
}

pub(crate) fn replacement_of(symbol: crate::support::Lookup<'_>, name: &[u8]) -> *const () {
    let (original, kept, replacement): (&CStr, _, _) = match name {
        b"pthread_create" => (
            c"pthread_create",
            &PTHREAD_CREATE,
            pthread_create as *const (),
        ),
        b"thrd_create" => (c"thrd_create", &THRD_CREATE, thrd_create as *const ()),
        b"pthread_exit" => (c"pthread_exit", &PTHREAD_EXIT, pthread_exit as *const ()),
        b"thrd_exit" => (c"pthread_exit", &PTHREAD_EXIT, thrd_exit as *const ()),
        b"sigaction" => (c"sigaction", &SIGACTION, sigaction as *const ()),
        b"signal" | b"bsd_signal" => (c"signal", &SIGNAL[BSD], signal::<BSD> as *const ()),
        b"sigset" => (c"sigset", &SIGNAL[SIGSET], signal::<SIGSET> as *const ()),
        #[cfg(target_env = "gnu")]
        b"sysv_signal" | b"__sysv_signal" => (
            c"__sysv_signal",
            &SIGNAL[SYSTEM_V],
            signal::<SYSTEM_V> as *const (),
        ),
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        b"pthread_atfork" | b"__register_atfork" => {
            return crate::known::forks::register as *const ();
        }
        #[cfg(target_os = "linux")]
        b"unshare" => return unannounced::unshare as *const (),
        #[cfg(target_os = "linux")]
        b"setns" => return unannounced::setns as *const (),
        #[cfg(target_os = "linux")]
        b"_Fork" => (c"_Fork", &unannounced::FORK, unannounced::fork as *const ()),
        #[cfg(target_os = "linux")]
        b"clone" if symbol(c"clone") == libc::clone as _ => return unannounced::clone as *const (),
        #[cfg(target_os = "linux")]
        b"syscall" if symbol(c"syscall") == libc::syscall as _ => {
            return unannounced::syscall as *const ();
        }
        b"pthread_sigmask" => return symbol(c"pthread_sigmask").cast(),
        b"sigprocmask" => return symbol(c"sigprocmask").cast(),
        _ => return crate::loader::replacement_of(symbol, name),
    };
    match symbol(original) as usize {
        0 => core::ptr::null(),
        address => {
            kept.store(address, SeqCst);
            replacement
        }
    }
}
