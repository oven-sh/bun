//! Where the copies of thread-local variables are kept, and the count of the threads that C code has started.
use crate::os::{is_main_thread, take_no_signals};
use crate::stack::aides;
use crate::thread_local::{Copies, free};
use core::ffi::{CStr, c_int, c_void};
use core::sync::atomic::{AtomicBool, AtomicPtr, AtomicU32, AtomicUsize, Ordering::SeqCst};
use std::thread::Thread;

/// `PTHREAD_DESTRUCTOR_ITERATIONS`
const ROUNDS_OF_DESTRUCTORS: usize = 4;
const ROUND: usize = 7;
const IS_COUNTED: usize = 8;

static RUNNING: AtomicU32 = AtomicU32::new(0);
/// That is not counted.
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

pub(crate) fn key() -> libc::pthread_key_t {
    extern "C" fn after_fork_in_child() {
        let is_counted = state() & IS_COUNTED != 0;
        RUNNING.store(is_counted.into(), SeqCst);
        HAS_NO_MAIN_THREAD.store(is_counted, SeqCst);
        WAITS_FOR_THE_LAST.store(core::ptr::null_mut(), SeqCst);
    }
    static KEY: std::sync::OnceLock<libc::pthread_key_t> = std::sync::OnceLock::new();
    *KEY.get_or_init(|| {
        // This makes the key without which the compiler cannot start a thread.
        drop(std::thread::current());
        let mut key = 0;
        // SAFETY: `key` is writable.
        unsafe {
            let error = libc::pthread_key_create(&raw mut key, Some(at_end_of_thread));
            assert!(error == 0, "there is no key left for the threads of C code");
            libc::pthread_atfork(None, None, Some(after_fork_in_child));
        }
        key
    })
}

/// For a program that has the process to itself, which ends with the last of its threads.
pub(crate) fn count_main_thread() {
    set_state((state() | IS_COUNTED).max(IS_COUNTED | 1));
    RUNNING.fetch_add(1, SeqCst);
    HAS_NO_MAIN_THREAD.store(true, SeqCst);
}

fn is_last_to_end(state: usize) -> bool {
    state & IS_COUNTED != 0 && RUNNING.fetch_sub(1, SeqCst) == 1
}

unsafe extern "C" fn at_end_of_thread(state: *mut c_void) {
    let state = state as usize;
    if state & ROUND < ROUNDS_OF_DESTRUCTORS {
        return set_state(state + 1);
    }
    set_state(state);
    #[cfg(target_os = "linux")]
    if let Some(last) = key_behind_those_in_use() {
        // SAFETY: the key exists.
        unsafe { libc::pthread_setspecific(last, state as *const c_void) };
        return;
    }
    finish_thread(core::ptr::null_mut());
}

/// Destructors are called in the order of their keys. None if none is left to call.
#[cfg(target_os = "linux")]
fn key_behind_those_in_use() -> Option<libc::pthread_key_t> {
    const MOST_KEYS: u32 = if cfg!(target_env = "gnu") { 1024 } else { 128 };
    static LAST: AtomicU32 = AtomicU32::new(0);
    // SAFETY: a key that does not exist has no value, and those that are deleted have just been created.
    unsafe {
        let mut behind = (key() + 1..MOST_KEYS).rev();
        let in_use = behind.find(|&it| !libc::pthread_getspecific(it).is_null())?;
        let (mut too_early, mut count, mut last) =
            ([0_u16; MOST_KEYS as usize], 0, LAST.load(SeqCst));
        while last <= in_use && libc::pthread_key_create(&raw mut last, Some(finish_thread)) == 0 {
            too_early[count] = last as u16;
            count += (last <= in_use) as usize;
        }
        for &it in &too_early[..count] {
            libc::pthread_key_delete(it.into());
        }
        (last > in_use).then(|| LAST.fetch_max(last, SeqCst).max(last))
    }
}

extern "C" fn finish_thread(_: *mut c_void) {
    let state = state();
    let is_last = is_last_to_end(state);
    if is_last && HAS_NO_MAIN_THREAD.load(SeqCst) {
        set_state(state & !IS_COUNTED);
        // SAFETY: ends the process.
        unsafe { libc::exit(0) };
    }
    set_state(0);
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

/// None for lack of memory.
fn count(
    start: Start,
    argument: *mut c_void,
    create: &dyn Fn(*mut c_void) -> c_int,
) -> Option<c_int> {
    key();
    aides::engage();
    crate::program::ahead::of_thread();
    // SAFETY: returns null or that many bytes.
    let note = unsafe { libc::malloc(size_of::<(Start, *mut c_void)>()) };
    if note.is_null() {
        return None;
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
    Some(error)
}

static PTHREAD_CREATE: AtomicUsize = AtomicUsize::new(0);
static THRD_CREATE: AtomicUsize = AtomicUsize::new(0);
static PTHREAD_EXIT: AtomicUsize = AtomicUsize::new(0);

type Attributes = libc::pthread_attr_t;

#[cfg(target_os = "linux")]
const ROOM: usize = 64 << 10;

/// glibc takes the thread-local variables of the executable from the stack, and the smallest one of musl is too small to call the compiler. The copy is not to be destroyed.
///
/// # Safety
/// `attributes` is null or initialized.
#[cfg(target_os = "linux")]
unsafe fn with_room_for_bun(attributes: *const Attributes) -> Option<Attributes> {
    let (mut lowest, mut size) = (core::ptr::null_mut(), 0);
    // SAFETY: as the caller promises.
    unsafe {
        let mut copy = attributes.as_ref().copied().or_else(small_default)?;
        libc::pthread_attr_getstack(&raw const copy, &raw mut lowest, &raw mut size);
        let (is_allocated, is_default) = (lowest.addr().wrapping_add(size) != 0, size == 0);
        libc::pthread_attr_getstacksize(&raw const copy, &raw mut size);
        if is_allocated || (is_default && size >= 4 * ROOM) {
            return None;
        }
        libc::pthread_attr_setstacksize(&raw mut copy, size.checked_add(ROOM)?);
        Some(copy)
    }
}

#[cfg(target_env = "gnu")]
fn small_default() -> Option<Attributes> {
    type Get = unsafe extern "C" fn(*mut Attributes) -> c_int;
    let (mut it, mut size) = (core::mem::MaybeUninit::uninit(), 0);
    // SAFETY: `pthread_attr_init` initializes it, and the function of this name has this type.
    unsafe {
        libc::pthread_attr_init(it.as_mut_ptr());
        libc::pthread_attr_getstacksize(it.as_ptr(), &raw mut size);
        if size >= 4 * ROOM {
            return None;
        }
        let _kept = crate::loader::ErrorKept::begin();
        let get = libc::dlsym(libc::RTLD_DEFAULT, c"pthread_getattr_default_np".as_ptr());
        let get = core::mem::transmute::<*mut c_void, Option<Get>>(get)?;
        (get(it.as_mut_ptr()) == 0).then_some(it.assume_init())
    }
}

#[cfg(target_env = "musl")]
fn small_default() -> Option<Attributes> {
    None
}

#[cfg(not(target_os = "linux"))]
unsafe fn with_room_for_bun(_: *const Attributes) -> Option<Attributes> {
    None
}

/// In place of one that may have been refused for not holding those variables. As above.
///
/// # Safety
/// As above.
#[cfg(target_env = "gnu")]
unsafe fn with_another_stack(attributes: *const Attributes) -> Option<Attributes> {
    type Bytes = [u8; size_of::<Attributes>()];
    let (mut lowest, mut size) = (core::ptr::null_mut(), 0);
    // SAFETY: as the caller promises. To give a stack changes the same bytes in all attributes.
    unsafe {
        let mut copy = core::mem::transmute::<Attributes, Bytes>(*attributes.as_ref()?);
        libc::pthread_attr_getstack(attributes, &raw mut lowest, &raw mut size);
        let mut other: Attributes = core::mem::MaybeUninit::zeroed().assume_init();
        libc::pthread_attr_init(&raw mut other);
        let without = core::mem::transmute::<Attributes, Bytes>(other);
        if size >= ROOM || libc::pthread_attr_setstack(&raw mut other, lowest, size) != 0 {
            return None;
        }
        let with = core::mem::transmute::<Attributes, Bytes>(other);
        (0..copy.len()).for_each(|i| copy[i] ^= with[i] ^ without[i]);
        other = core::mem::transmute::<Bytes, Attributes>(copy);
        libc::pthread_attr_setstacksize(&raw mut other, size + ROOM);
        Some(other)
    }
}

#[cfg(not(target_env = "gnu"))]
unsafe fn with_another_stack(_: *const Attributes) -> Option<Attributes> {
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
    let result = count(start, argument, &|start| unsafe {
        let create = core::mem::transmute::<usize, Create>(PTHREAD_CREATE.load(SeqCst));
        match create(thread, attributes, run, start) {
            libc::EINVAL if let Some(other) = with_another_stack(attributes) => {
                create(thread, &raw const other, run, start)
            }
            result => result,
        }
    });
    result.unwrap_or(libc::EAGAIN)
}

unsafe extern "C" fn thrd_create(thread: usize, start: Start, argument: *mut c_void) -> c_int {
    type Create = unsafe extern "C" fn(usize, Start, *mut c_void) -> c_int;
    const THRD_NOMEM: c_int = 3;
    // SAFETY: as above.
    let result = count(start, argument, &|start| unsafe {
        core::mem::transmute::<usize, Create>(THRD_CREATE.load(SeqCst))(thread, run, start)
    });
    result.unwrap_or(THRD_NOMEM)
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

static MPROTECT: AtomicUsize = AtomicUsize::new(0);

unsafe extern "C" fn mprotect(start: usize, len: usize, protection: c_int) -> c_int {
    type Protect = unsafe extern "C" fn(usize, usize, c_int) -> c_int;
    let addresses = start..start.saturating_add(len);
    if let Some(result) = crate::program::ahead::of_protection(&addresses, protection) {
        return result;
    }
    // SAFETY: `replacement_of` has stored the function of this name.
    unsafe { core::mem::transmute::<usize, Protect>(MPROTECT.load(SeqCst))(start, len, protection) }
}

/// A key may deny all access.
fn protection_with_key(protection: c_int, key: c_int) -> c_int {
    if key == -1 {
        protection
    } else {
        libc::PROT_NONE
    }
}

static PKEY_MPROTECT: AtomicUsize = AtomicUsize::new(0);

unsafe extern "C" fn pkey_mprotect(start: usize, len: usize, plain: c_int, key: c_int) -> c_int {
    type Protect = unsafe extern "C" fn(usize, usize, c_int, c_int) -> c_int;
    let (addresses, protection) = (
        start..start.saturating_add(len),
        protection_with_key(plain, key),
    );
    if let Some(result) = crate::program::ahead::of_protection(&addresses, protection) {
        return result;
    }
    // SAFETY: as above.
    unsafe {
        core::mem::transmute::<usize, Protect>(PKEY_MPROTECT.load(SeqCst))(start, len, plain, key)
    }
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

/// They copy the process without telling `pthread_atfork`, want it to have but one thread, or confine it.
#[cfg(target_os = "linux")]
mod unannounced {
    use super::*;
    use crate::program::ahead;
    use crate::stack::{after_fork, before_fork, stop_working_aside, this_process, works_aside};

    pub(super) static FORK: AtomicUsize = AtomicUsize::new(0);
    pub(super) static SECCOMP_LOAD: AtomicUsize = AtomicUsize::new(0);

    /// As many arguments as any of them takes.
    type Function = unsafe extern "C" fn(usize, usize, usize, usize, usize, usize, usize) -> usize;

    fn prepare() {
        ahead::of_copy();
        stop_working_aside();
    }

    /// Two that run at once would be taken for one thread.
    fn prepare_to_share_memory(flags: usize) {
        if flags & libc::CLONE_VFORK as usize == 0 {
            ahead::of_retirement();
        }
    }

    fn prepare_to_be_confined() {
        ahead::of_retirement();
        crate::stack::threads::wait_for_their_end();
    }

    /// Without a filter the question is whether there can be one.
    fn prepare_for_option(option: usize, mode: usize, filter: usize) {
        if option as c_int == libc::PR_SET_SECCOMP
            && (mode == libc::SECCOMP_MODE_STRICT as usize || filter != 0)
        {
            prepare_to_be_confined();
        }
    }

    /// For a thread that ends without a word.
    fn leaves_none_but_the_compiler() -> bool {
        works_aside()
            && this_process().is_some()
            && is_last_to_end(state())
            && HAS_NO_MAIN_THREAD.load(SeqCst)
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
        if start == 0 {
            return call(start, argument);
        }
        if flags & libc::CLONE_VM as usize != 0 {
            prepare_to_share_memory(flags);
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
            libc::SYS_clone if a & libc::CLONE_VM as usize != 0 => {
                prepare_to_share_memory(a);
                call()
            }
            libc::SYS_exit if leaves_none_but_the_compiler() => {
                // SAFETY: ends the process.
                unsafe { libc::_exit(a as c_int) }
            }
            libc::SYS_seccomp => {
                match a as u32 {
                    libc::SECCOMP_SET_MODE_STRICT if b == 0 => prepare_to_be_confined(),
                    libc::SECCOMP_SET_MODE_FILTER if c != 0 => prepare_to_be_confined(),
                    _ => {}
                }
                call()
            }
            libc::SYS_mprotect | libc::SYS_pkey_mprotect => {
                let key = [d as c_int, -1][(number == libc::SYS_mprotect as usize) as usize];
                let protection = protection_with_key(c as c_int, key);
                let result = ahead::of_protection(&(a..a.saturating_add(b)), protection);
                result.map_or_else(call, |it| it as usize)
            }
            libc::SYS_prctl => {
                prepare_for_option(a, b, c);
                call()
            }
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

    pub(super) unsafe extern "C" fn prctl(
        option: usize,
        a: usize,
        b: usize,
        c: usize,
        d: usize,
    ) -> usize {
        prepare_for_option(option, a, b);
        // SAFETY: passed on from the caller.
        unsafe { libc::prctl(option as c_int, a, b, c, d) as usize }
    }

    pub(super) unsafe extern "C" fn seccomp_load(filter: *mut c_void) -> usize {
        prepare_to_be_confined();
        // SAFETY: `replacement_of` has stored the function of this name.
        unsafe { core::mem::transmute::<usize, Start>(SECCOMP_LOAD.load(SeqCst))(filter) }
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
        b"mprotect" => (c"mprotect", &MPROTECT, mprotect as *const ()),
        b"pkey_mprotect" => (c"pkey_mprotect", &PKEY_MPROTECT, pkey_mprotect as *const ()),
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
        b"seccomp_load" => (
            c"seccomp_load",
            &unannounced::SECCOMP_LOAD,
            unannounced::seccomp_load as *const (),
        ),
        #[cfg(target_os = "linux")]
        b"prctl" if symbol(c"prctl") == libc::prctl as _ => return unannounced::prctl as *const (),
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
