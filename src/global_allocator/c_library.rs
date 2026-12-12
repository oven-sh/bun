//! On Linux, everything linked into the executable allocates from `bun_malloc`. For macOS, see MimallocOverrideDarwin.cpp.

use core::ffi::{c_char, c_int, c_void};
use core::mem::MaybeUninit;

use bun_malloc::{self as mi, inlined};

type Pointer = *mut c_void;

macro_rules! define {
    ($([$($name:ident),+] $parameters:tt -> $result:ty = $body:expr;)*) => {$($(
        #[unsafe(no_mangle)]
        #[inline(never)]
        #[allow(unused_unsafe, reason = "some of the bodies are safe")]
        unsafe extern "C" fn $name $parameters -> $result {
            // SAFETY: C or C++ asks of the caller what the function in the body does.
            unsafe { $body }
        }
    )+)*};
}

define! {
    [malloc](size: usize) -> Pointer = inlined::malloc(size);
    [calloc](count: usize, size: usize) -> Pointer = mi::mi_calloc(count, size);
    [realloc](p: Pointer, size: usize) -> Pointer = mi::mi_realloc(p, size);
    [reallocarray](p: Pointer, count: usize, size: usize) -> Pointer = mi::mi_realloc(p, count.saturating_mul(size));
    [aligned_alloc, memalign](align: usize, size: usize) -> Pointer = mi::mi_malloc_aligned(size, align);
    [posix_memalign](out: Option<&mut MaybeUninit<Pointer>>, align: usize, size: usize) -> c_int =
        mi::mi_posix_memalign(out, align, size);
    [valloc, pvalloc](size: usize) -> Pointer = mi::mi_valloc(size);
    [malloc_usable_size](p: Pointer) -> usize = mi::mi_usable_size(p);
    [strdup](text: *const c_char) -> *mut c_char = mi::mi_strdup(text);
    [strndup](text: *const c_char, limit: usize) -> *mut c_char = mi::mi_strndup(text, limit);

    // `operator new` and `operator delete`. The C++ library's other forms call these, or the functions above.
    [_Znwm, _Znam](size: usize) -> Pointer = inlined::malloc_or_else(size, crate::new_slowly);
    [_ZnwmRKSt9nothrow_t, _ZnamRKSt9nothrow_t](size: usize, _: Pointer) -> Pointer = mi::mi_malloc(size);

    // None of these is exported, so what libc, or musl's libstdc++, allocates for the executable is not ours.
    [free, _ZdlPv, _ZdaPv](p: Pointer) -> () = inlined::free_unless_foreign(p);
    [_ZdlPvm, _ZdaPvm](p: Pointer, _: usize) -> () = inlined::free_unless_foreign(p);
}
