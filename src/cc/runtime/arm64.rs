//! The way from compiled code into the compiler and back.
use bun_cc::Interrupted;
use core::arch::{asm, naked_asm};
use core::ffi::c_void;

/// Calls `f(arg)` on another stack.
#[cfg(unix)]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn call_on_stack(
    f: unsafe extern "C" fn(*mut c_void),
    arg: *mut c_void,
    top: *mut u8,
) {
    naked_asm!(
        "stp x29, x30, [sp, #-16]!",
        "mov x29, sp",
        "mov sp, x2",
        "mov x16, x0",
        "mov x0, x1",
        "blr x16",
        "mov sp, x29",
        "ldp x29, x30, [sp], #16",
        "ret"
    )
}

/// The bounds trade places with those in the information on the thread.
#[cfg(windows)]
#[rustfmt::skip]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn call_on_stack(
    f: unsafe extern "C" fn(*mut c_void),
    arg: *mut c_void,
    bounds: &mut crate::os::Bounds,
) {
    naked_asm!(
        "stp x29, x30, [sp, #-32]!", "mov x29, sp", "str x2, [sp, #16]", "ldr x3, [x2]", "bl 2f", "mov sp, x3",
        "mov x16, x0", "mov x0, x1", "blr x16", "mov sp, x29", "ldr x2, [sp, #16]", "bl 2f", "ldp x29, x30, [sp], #32",
        "ret",
        "2:",
        "ldp x4, x5, [x18, #8]", "ldr x6, [x18, #0x1478]", "ldp x7, x8, [x2]", "ldr x9, [x2, #16]",
        "stp x7, x8, [x18, #8]", "str x9, [x18, #0x1478]", "stp x4, x5, [x2]", "str x6, [x2, #16]", "ret",
    )
}

/// The first call of a function. On the stack: the context, the function.
#[rustfmt::skip]
#[unsafe(naked)]
unsafe extern "C" fn first_call() {
    naked_asm!(
        "stp x29, x30, [sp, #-288]!", "mov x29, sp",
        "stp x0, x1, [sp, #16]", "stp x2, x3, [sp, #32]", "stp x4, x5, [sp, #48]", "stp x6, x7, [sp, #64]",
        "stp x8, x9, [sp, #80]", "stp x10, x11, [sp, #96]", "stp x12, x13, [sp, #112]", "stp x14, x15, [sp, #128]", "str x18, [sp, #144]",
        "stp q0, q1, [sp, #160]", "stp q2, q3, [sp, #192]", "stp q4, q5, [sp, #224]", "stp q6, q7, [sp, #256]",
        "ldp x0, x1, [sp, #288]", "ldr x16, [x0]", "blr x16", "mov x16, x0",
        "ldp q0, q1, [sp, #160]", "ldp q2, q3, [sp, #192]", "ldp q4, q5, [sp, #224]", "ldp q6, q7, [sp, #256]",
        "ldp x0, x1, [sp, #16]", "ldp x2, x3, [sp, #32]", "ldp x4, x5, [sp, #48]", "ldp x6, x7, [sp, #64]",
        "ldp x8, x9, [sp, #80]", "ldp x10, x11, [sp, #96]", "ldp x12, x13, [sp, #112]", "ldp x14, x15, [sp, #128]",
        // Elsewhere it belongs to the system.
        #[cfg(target_os = "linux")]
        "ldr x18, [sp, #144]",
        "ldp x29, x30, [sp], #304", "br x16",
    )
}

pub(crate) fn address_for_first_calls() -> u64 {
    first_call as *const () as u64
}

/// So far below its end.
#[cfg(unix)]
#[unsafe(naked)]
pub(crate) extern "C" fn touch_stack(bytes: usize) {
    naked_asm!("sub sp, sp, x0", "ldrb w1, [sp]", "add sp, sp, x0", "ret")
}

/// What `counter_ran_out` has on the stack.
#[repr(C)]
pub(crate) struct Saved {
    gprs: [u64; 31],
    resume_at: u64,
    place: u32,
    function: u32,
}

impl Saved {
    pub(crate) fn interrupted(&mut self) -> Interrupted<'_> {
        Interrupted {
            gprs: &mut self.gprs,
            resume_at: &mut self.resume_at,
            function: self.function,
            place: self.place,
        }
    }
}

/// On the stack: the context, and the address of two words, the place and the function, behind which it goes on.
#[rustfmt::skip]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn counter_ran_out() {
    naked_asm!(
        "sub sp, sp, #784",
        "stp x0, x1, [sp]", "stp x2, x3, [sp, #16]", "stp x4, x5, [sp, #32]", "stp x6, x7, [sp, #48]",
        "stp x8, x9, [sp, #64]", "stp x10, x11, [sp, #80]", "stp x12, x13, [sp, #96]", "stp x14, x15, [sp, #112]",
        "stp x18, x19, [sp, #144]", "stp x20, x21, [sp, #160]", "stp x22, x23, [sp, #176]", "stp x24, x25, [sp, #192]",
        "stp x26, x27, [sp, #208]", "stp x28, x29, [sp, #224]",
        "ldr x16, [x17], #8", "stp x30, x17, [sp, #240]", "str x16, [sp, #256]",
        "stp q0, q1, [sp, #272]", "stp q2, q3, [sp, #304]", "stp q4, q5, [sp, #336]", "stp q6, q7, [sp, #368]",
        "stp q8, q9, [sp, #400]", "stp q10, q11, [sp, #432]", "stp q12, q13, [sp, #464]", "stp q14, q15, [sp, #496]",
        "stp q16, q17, [sp, #528]", "stp q18, q19, [sp, #560]", "stp q20, q21, [sp, #592]", "stp q22, q23, [sp, #624]",
        "stp q24, q25, [sp, #656]", "stp q26, q27, [sp, #688]", "stp q28, q29, [sp, #720]",
        "ldr x0, [sp, #784]", "mov x1, sp", "ldr x16, [x0, #8]", "blr x16",
        #[cfg(target_os = "linux")]
        "ldr x18, [sp, #144]",
        "cbz x0, 2f",
        // Optimized code runs the rest of the call, and the epilogue of the baseline returns.
        "mov x16, x0", "mov x0, sp", "add x1, sp, #272", "mov x2, x29",
        // It returns there at once, for this is no frame that can be unwound.
        #[cfg(windows)]
        "ldr x30, [sp, #248]\nbr x16",
        #[cfg(not(windows))]
        "blr x16\nb 3f",
        "2:",
        "ldp q0, q1, [sp, #272]", "ldp q2, q3, [sp, #304]", "ldp q4, q5, [sp, #336]", "ldp q6, q7, [sp, #368]",
        "ldp q8, q9, [sp, #400]", "ldp q10, q11, [sp, #432]", "ldp q12, q13, [sp, #464]", "ldp q14, q15, [sp, #496]",
        "ldp q16, q17, [sp, #528]", "ldp q18, q19, [sp, #560]", "ldp q20, q21, [sp, #592]", "ldp q22, q23, [sp, #624]",
        "ldp q24, q25, [sp, #656]", "ldp q26, q27, [sp, #688]", "ldp q28, q29, [sp, #720]",
        "ldp x0, x1, [sp]", "ldp x2, x3, [sp, #16]", "ldp x4, x5, [sp, #32]", "ldp x6, x7, [sp, #48]",
        "ldp x8, x9, [sp, #64]", "ldp x10, x11, [sp, #80]", "ldp x12, x13, [sp, #96]", "ldp x14, x15, [sp, #112]",
        "3:",
        "ldp x30, x16, [sp, #240]", "add sp, sp, #800", "br x16",
    )
}

#[unsafe(naked)]
pub(crate) unsafe extern "C" fn builtin_setjmp() {
    naked_asm!(
        "mov x16, sp",
        "stp x29, x30, [x0]",
        "str x16, [x0, #16]",
        "mov w0, #0",
        "ret"
    )
}

#[unsafe(naked)]
pub(crate) unsafe extern "C" fn builtin_longjmp() {
    naked_asm!(
        "ldr x16, [x0, #16]",
        "ldp x29, x30, [x0]",
        "mov sp, x16",
        "mov w0, #1",
        "ret"
    )
}

/// Fills a `_JUMP_BUFFER`. The second argument is the frame to unwind to.
#[cfg(windows)]
#[rustfmt::skip]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn setjmp() {
    naked_asm!(
        "stp x1, xzr, [x0]", "stp x19, x20, [x0, #16]", "stp x21, x22, [x0, #32]", "stp x23, x24, [x0, #48]",
        "stp x25, x26, [x0, #64]", "stp x27, x28, [x0, #80]", "stp x29, x30, [x0, #96]", "mov x16, sp",
        "str x16, [x0, #112]", "mrs x16, fpcr", "mrs x17, fpsr", "stp w16, w17, [x0, #120]", "stp d8, d9, [x0, #128]",
        "stp d10, d11, [x0, #144]", "stp d12, d13, [x0, #160]", "stp d14, d15, [x0, #176]", "mov w0, #0", "ret",
    )
}

#[cfg(windows)]
#[unsafe(naked)]
unsafe extern "C" fn thread_information() {
    naked_asm!("mov x0, x18", "ret")
}

/// Constants are folded with rounding to nearest, whatever the program has set.
pub(crate) struct DefaultRounding {
    control: u64,
    status: u64,
}

impl DefaultRounding {
    pub(crate) fn begin() -> DefaultRounding {
        let (control, status);
        // SAFETY: these registers only say how to round and what has happened.
        unsafe {
            asm!("mrs {}, fpcr", "mrs {}, fpsr", "msr fpcr, xzr", out(reg) control, out(reg) status)
        };
        DefaultRounding { control, status }
    }
}

impl Drop for DefaultRounding {
    fn drop(&mut self) {
        // SAFETY: as in `begin`.
        unsafe { asm!("msr fpcr, {}", "msr fpsr, {}", in(reg) self.control, in(reg) self.status) };
    }
}

/// Does not fault on this processor.
pub(crate) fn divide_by_zero() {}

/// The mantissa with its leading one, the number of bits behind that, and the exponent with the sign.
pub(crate) fn fields_of_long_double(bits: u128) -> (u128, i32, u16) {
    (bits << 16 >> 16 | 1 << 112, 112, (bits >> 112) as u16)
}

#[cfg(windows)]
unsafe extern "C" fn __clear_cache(start: *const u8, end: *const u8) {
    unsafe extern "system" {
        fn FlushInstructionCache(process: isize, start: *const u8, len: usize) -> i32;
    }
    // SAFETY: passed on from the caller.
    unsafe { FlushInstructionCache(-1, start, end.addr() - start.addr()) };
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn __clear_cache(start: *const u8, end: *const u8);
}

#[cfg(target_os = "macos")]
unsafe extern "C" fn __clear_cache(start: *const u8, end: *const u8) {
    unsafe extern "C" {
        fn sys_icache_invalidate(start: *const u8, len: usize);
    }
    // SAFETY: passed on from the caller.
    unsafe { sys_icache_invalidate(start, end.addr() - start.addr()) };
}

pub(crate) fn make_visible_as_code(start: *const u8, len: usize) {
    // SAFETY: changes no contents.
    unsafe { __clear_cache(start, start.wrapping_add(len)) };
}

/// What `-moutline-atomics` calls. The strongest order does for all, and callers count on extended results.
#[cfg(target_os = "linux")]
fn atomic_operation(name: &[u8]) -> Option<*const ()> {
    use core::sync::atomic::{AtomicU8, AtomicU16, AtomicU32, AtomicU64, Ordering::SeqCst};
    let name = name.strip_prefix(b"__aarch64_")?;
    macro_rules! sizes { ($($size:literal $t:ident $atomic:ident)*) => { $({
        extern "C" fn cas(expected: $t, new: $t, at: &$atomic) -> u64 {
            at.compare_exchange(expected, new, SeqCst, SeqCst).unwrap_or_else(|found| found) as u64
        }
        extern "C" fn swp(value: $t, at: &$atomic) -> u64 { at.swap(value, SeqCst) as u64 }
        extern "C" fn ldadd(value: $t, at: &$atomic) -> u64 { at.fetch_add(value, SeqCst) as u64 }
        extern "C" fn ldclr(value: $t, at: &$atomic) -> u64 { at.fetch_and(!value, SeqCst) as u64 }
        extern "C" fn ldeor(value: $t, at: &$atomic) -> u64 { at.fetch_xor(value, SeqCst) as u64 }
        extern "C" fn ldset(value: $t, at: &$atomic) -> u64 { at.fetch_or(value, SeqCst) as u64 }
        for (start, function) in [
            (concat!("cas", $size, "_"), cas as *const ()),
            (concat!("swp", $size, "_"), swp as *const ()),
            (concat!("ldadd", $size, "_"), ldadd as *const ()),
            (concat!("ldclr", $size, "_"), ldclr as *const ()),
            (concat!("ldeor", $size, "_"), ldeor as *const ()),
            (concat!("ldset", $size, "_"), ldset as *const ()),
        ] {
            if name.starts_with(start.as_bytes()) {
                return Some(function);
            }
        }
    })* } }
    sizes!(1 u8 AtomicU8 2 u16 AtomicU16 4 u32 AtomicU32 8 u64 AtomicU64);
    None
}

pub(crate) fn helper(name: &[u8]) -> *const () {
    #[cfg(target_os = "linux")]
    if let Some(function) = atomic_operation(name) {
        return function;
    }
    match name {
        b"__bun_cc_clear_cache" => __clear_cache as *const (),
        #[cfg(windows)]
        b"__bun_cc_thread_information" => thread_information as *const (),
        _ => core::ptr::null(),
    }
}
