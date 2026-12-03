//! What C code has for each thread, and the count of the threads that it has started.
use crate::os::Undisturbed;
use core::cell::Cell;
use core::ffi::{CStr, c_int, c_void};
use core::sync::atomic::{AtomicU32, AtomicUsize, Ordering::SeqCst};
use std::alloc::{Layout, alloc, alloc_zeroed, dealloc, handle_alloc_error};

const MOST_VARIABLES: usize = 1 << 16;
const TABLE: Layout = Layout::new::<[usize; MOST_VARIABLES]>();
/// `PTHREAD_DESTRUCTOR_ITERATIONS`
const ROUNDS_OF_DESTRUCTORS: usize = 4;
const IS_COUNTED: usize = 1 << 8;

static NEXT_VARIABLE: AtomicUsize = AtomicUsize::new(1);
static RUNNING: AtomicU32 = AtomicU32::new(0);

// Without a destructor, for those run ahead of the handlers of `atexit` and `pthread_key_create`.
thread_local! { static COPIES: Cell<*mut *mut u8> = const { Cell::new(core::ptr::null_mut()) }; }

/// Of a copy that is aligned as the initial value is. The layout is kept right ahead of the copy, in room as large as the alignment.
fn layout_for(initial: *const u8, size: usize) -> Layout {
    let alignment = 1 << initial.addr().trailing_zeros().clamp(4, 12);
    Layout::from_size_align(alignment + size, alignment).expect("sizes have 32 bits")
}

fn futex(operation: c_int, value: u32) {
    // SAFETY: the address of a static, and no timeout.
    unsafe {
        libc::syscall(
            libc::SYS_futex,
            RUNNING.as_ptr(),
            operation | libc::FUTEX_PRIVATE_FLAG,
            value,
            0usize,
        )
    };
}

/// Its value is the round of destructors that comes next, and `IS_COUNTED`.
fn key() -> libc::pthread_key_t {
    extern "C" fn after_fork_in_child() {
        RUNNING.store(0, SeqCst);
        // SAFETY: the key exists.
        unsafe {
            let state = libc::pthread_getspecific(key()) as usize;
            libc::pthread_setspecific(key(), (state & !IS_COUNTED) as *const c_void);
        }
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
    if state & !IS_COUNTED < ROUNDS_OF_DESTRUCTORS {
        // SAFETY: the key exists.
        unsafe { libc::pthread_setspecific(key(), (state + 1) as *const c_void) };
        return;
    }
    let copies = COPIES.replace(core::ptr::null_mut());
    if !copies.is_null() {
        // SAFETY: `first_access` has made the table and what it points to.
        unsafe {
            for index in 1..NEXT_VARIABLE.load(SeqCst).min(MOST_VARIABLES) {
                let copy = *copies.add(index);
                if !copy.is_null() {
                    let kept = copy.sub(size_of::<Layout>());
                    let layout = kept.cast::<Layout>().read_unaligned();
                    dealloc(copy.sub(layout.align()), layout);
                }
            }
            dealloc(copies.cast(), TABLE);
        }
    }
    if state & IS_COUNTED != 0 && RUNNING.fetch_sub(1, SeqCst) == 1 {
        futex(libc::FUTEX_WAKE, 1);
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
        if COPIES.get().is_null() {
            let table = alloc_zeroed(TABLE);
            if table.is_null() {
                handle_alloc_error(TABLE);
            }
            COPIES.set(table.cast());
            if libc::pthread_getspecific(key()).is_null() {
                libc::pthread_setspecific(key(), core::ptr::without_provenance(1));
            }
        }
        let place = COPIES.get().add(index);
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
    let copies = COPIES.get();
    // SAFETY: a number lies in the table, where nothing has the number zero.
    unsafe {
        if !copies.is_null() {
            let copy = *copies.add(number.load(SeqCst));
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
        libc::pthread_setspecific(key(), (IS_COUNTED | 1) as *const c_void);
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
        if libc::syscall(libc::SYS_gettid) != libc::getpid().into() {
            core::mem::transmute::<usize, unsafe extern "C" fn(usize) -> !>(
                PTHREAD_EXIT.load(SeqCst),
            )(result);
        }
        loop {
            match RUNNING.load(SeqCst) {
                0 => libc::exit(0),
                running => futex(libc::FUTEX_WAIT, running),
            }
        }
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
