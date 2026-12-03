//! What C code has for each thread, and the count of the threads that it has started.
use crate::os::{Undisturbed, is_main_thread};
use core::ffi::{CStr, c_int, c_void};
use core::sync::atomic::{AtomicPtr, AtomicU32, AtomicUsize, Ordering::SeqCst};
use std::alloc::{Layout, alloc, alloc_zeroed, dealloc, handle_alloc_error};
use std::thread::Thread;

const MOST_VARIABLES: usize = 1 << 16;
#[repr(align(16))]
struct Copies([*mut u8; MOST_VARIABLES]);
/// `PTHREAD_DESTRUCTOR_ITERATIONS`
const ROUNDS_OF_DESTRUCTORS: usize = 4;
const ROUND: usize = 7;
const IS_COUNTED: usize = 8;

static NEXT_VARIABLE: AtomicUsize = AtomicUsize::new(1);
static RUNNING: AtomicU32 = AtomicU32::new(0);
static WAITS_FOR_THE_LAST: AtomicPtr<Thread> = AtomicPtr::new(core::ptr::null_mut());

/// Of a copy that is aligned as the initial value is. The layout is kept right ahead of the copy, in room as large as the alignment.
fn layout_for(initial: *const u8, size: usize) -> Layout {
    let alignment = 1 << initial.addr().trailing_zeros().clamp(4, 12);
    Layout::from_size_align(alignment + size, alignment).expect("sizes have 32 bits")
}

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

fn key() -> libc::pthread_key_t {
    extern "C" fn after_fork_in_child() {
        RUNNING.store(0, SeqCst);
        WAITS_FOR_THE_LAST.store(core::ptr::null_mut(), SeqCst);
        set_state(state() & !IS_COUNTED);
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
    let copies = copies_in(state);
    if !copies.is_null() {
        // SAFETY: `first_access` has made the table and what it points to.
        unsafe {
            for index in 1..NEXT_VARIABLE.load(SeqCst).min(MOST_VARIABLES) {
                let copy = (*copies).0[index];
                if !copy.is_null() {
                    let kept = copy.sub(size_of::<Layout>());
                    let layout = kept.cast::<Layout>().read_unaligned();
                    dealloc(copy.sub(layout.align()), layout);
                }
            }
            dealloc(copies.cast(), Layout::new::<Copies>());
        }
    }
    if state & IS_COUNTED != 0 && RUNNING.fetch_sub(1, SeqCst) == 1 {
        // SAFETY: null, or leaked by `pthread_exit`.
        unsafe { WAITS_FOR_THE_LAST.load(SeqCst).as_ref() }.map(Thread::unpark);
    }
}

#[cold]
unsafe fn first_access(initial: *const u8, number: &AtomicUsize, size: usize) -> *mut u8 {
    let _undisturbed = Undisturbed::begin();
    if number.load(SeqCst) == 0 {
        let _ = number.compare_exchange(0, NEXT_VARIABLE.fetch_add(1, SeqCst), SeqCst, SeqCst);
    }
    let index = number.load(SeqCst);
    assert!(index < MOST_VARIABLES, "too many thread-local variables");
    // SAFETY: the table has room for `index`, and `initial` has `size` bytes.
    unsafe {
        if copies_in(state()).is_null() {
            let table = alloc_zeroed(Layout::new::<Copies>());
            if table.is_null() {
                handle_alloc_error(Layout::new::<Copies>());
            }
            set_state(table as usize | state().max(1));
        }
        let place = &mut (*copies_in(state())).0[index];
        if (*place).is_null() {
            let layout = layout_for(initial, size);
            let start = alloc(layout);
            if start.is_null() {
                handle_alloc_error(layout);
            }
            *place = start.add(layout.align());
            let kept = (*place).sub(size_of::<Layout>());
            kept.cast::<Layout>().write_unaligned(layout);
            core::ptr::copy_nonoverlapping(initial, *place, size);
        }
        *place
    }
}

/// The copy that this thread has of a variable. `number` is zero until the first access.
pub(crate) unsafe extern "C" fn thread_local(
    initial: *const u8,
    number: &AtomicUsize,
    size: usize,
) -> *mut u8 {
    let copies = copies_in(state());
    // SAFETY: made by `first_access`. Nothing has the number zero.
    unsafe {
        if !copies.is_null() {
            let copy = (*copies).0[number.load(SeqCst)];
            if !copy.is_null() {
                return copy;
            }
        }
        first_access(initial, number, size)
    }
}

type Start = unsafe extern "C" fn(*mut c_void) -> usize;

unsafe extern "C" fn run(start: *mut c_void) -> usize {
    // SAFETY: made by `count`.
    unsafe {
        let (start, argument) = *Box::from_raw(start.cast::<(Start, *mut c_void)>());
        set_state(IS_COUNTED | 1);
        start(argument)
    }
}

fn count(start: Start, argument: *mut c_void, create: impl FnOnce(*mut c_void) -> c_int) -> c_int {
    key();
    RUNNING.fetch_add(1, SeqCst);
    let start = Box::into_raw(Box::new((start, argument)));
    let error = create(start.cast());
    if error != 0 {
        // SAFETY: no thread has taken it.
        drop(unsafe { Box::from_raw(start) });
        RUNNING.fetch_sub(1, SeqCst);
    }
    error
}

static PTHREAD_CREATE: AtomicUsize = AtomicUsize::new(0);
static THRD_CREATE: AtomicUsize = AtomicUsize::new(0);
static PTHREAD_EXIT: AtomicUsize = AtomicUsize::new(0);

unsafe extern "C" fn pthread_create(
    thread: usize,
    attributes: usize,
    start: Start,
    argument: *mut c_void,
) -> c_int {
    type Create = unsafe extern "C" fn(usize, usize, Start, *mut c_void) -> c_int;
    // SAFETY: `replacement_of` has stored the function of this name.
    count(start, argument, |start| unsafe {
        core::mem::transmute::<usize, Create>(PTHREAD_CREATE.load(SeqCst))(
            thread, attributes, run, start,
        )
    })
}

unsafe extern "C" fn thrd_create(thread: usize, start: Start, argument: *mut c_void) -> c_int {
    type Create = unsafe extern "C" fn(usize, Start, *mut c_void) -> c_int;
    // SAFETY: as above.
    count(start, argument, |start| unsafe {
        core::mem::transmute::<usize, Create>(THRD_CREATE.load(SeqCst))(thread, run, start)
    })
}

/// A process ends with its last thread, and this one has threads that never end.
unsafe extern "C" fn pthread_exit(result: usize) -> ! {
    // SAFETY: as above.
    unsafe {
        if !is_main_thread() {
            core::mem::transmute::<usize, unsafe extern "C" fn(usize) -> !>(
                PTHREAD_EXIT.load(SeqCst),
            )(result);
        }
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
        _ => return core::ptr::null(),
    };
    match symbol(original) as usize {
        0 => core::ptr::null(),
        address => {
            kept.store(address, SeqCst);
            replacement
        }
    }
}
