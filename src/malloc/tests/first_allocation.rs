//! In a program of its own, so that nothing has allocated before.
#![cfg(all(target_os = "linux", target_env = "gnu", not(miri)))]

use core::cell::Cell;
use core::ffi::{c_int, c_long, c_ulong, c_void};

thread_local!(static CALLED: Cell<Option<&'static str>> = const { Cell::new(None) });
thread_local!(static ALLOCATES_FOR_KEY: Cell<bool> = const { Cell::new(false) });

macro_rules! wrap {
    ($($name:ident($($argument:ident: $type:ty),*) -> $result:ty;)*) => {$(
        #[unsafe(no_mangle)]
        unsafe extern "C" fn $name($($argument: $type),*) -> $result {
            type Function = unsafe extern "C" fn($($type),*) -> $result;
            CALLED.set(Some(stringify!($name)));
            let name = concat!(stringify!($name), "\0");
            // SAFETY: this is the C library's function of the same name, with the caller's arguments.
            unsafe {
                let next = libc::dlsym(libc::RTLD_NEXT, name.as_ptr().cast());
                core::mem::transmute::<*mut c_void, Function>(next)($($argument),*)
            }
        }
    )*};
}

wrap! {
    clock_gettime(clock: c_int, time: *mut c_void) -> c_int;
    close(fd: c_int) -> c_int;
    getauxval(kind: c_ulong) -> c_ulong;
    madvise(start: *mut c_void, size: usize, advice: c_int) -> c_int;
    mprotect(start: *mut c_void, size: usize, protection: c_int) -> c_int;
    read(fd: c_int, buffer: *mut c_void, size: usize) -> isize;
    syscall(number: c_long, a: usize, b: usize, c: usize, d: usize, e: usize, f: usize) -> c_long;
    sysconf(setting: c_int) -> c_long;
    uname(name: *mut c_void) -> c_int;
}

#[unsafe(no_mangle)]
unsafe extern "C" fn pthread_key_create(key: *mut c_void, destructor: *mut c_void) -> c_int {
    type Function = unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int;
    if ALLOCATES_FOR_KEY.get() {
        assert!(!bun_malloc::mi_malloc(8).is_null());
    }
    // SAFETY: this is the C library's function of the same name, with the caller's arguments.
    unsafe {
        let next = libc::dlsym(libc::RTLD_NEXT, c"pthread_key_create".as_ptr());
        core::mem::transmute::<*mut c_void, Function>(next)(key, destructor)
    }
}

/// Where `malloc` is exported, a preloaded library's wrapper would allocate in the middle of it.
#[test]
fn calls_nothing_that_preloaded_libraries_wrap() {
    ALLOCATES_FOR_KEY.set(true);
    CALLED.set(None);
    assert!(!bun_malloc::mi_malloc(8).is_null());
    assert_eq!(CALLED.get(), None);
    // SAFETY: no preconditions.
    unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    assert_eq!(CALLED.get(), Some("sysconf"));
}
