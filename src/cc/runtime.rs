//! What compiled code calls, and the way from compiled code into the compiler and back.
use crate::program::Global;
use crate::threads;
use core::arch::{asm, naked_asm};
use core::ffi::{CStr, c_void};

/// Calls `f(arg)` on another stack. Leaves in `*back` what `escape` needs.
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn call_on_stack(
    f: extern "C" fn(*mut c_void),
    arg: *mut c_void,
    top: *mut u8,
    back: *mut usize,
) {
    naked_asm!(
        "push rbp", "mov rbp, rsp", "push rbx", "push r12", "push r13", "push r14", "push r15",
        "mov [rcx], rsp", "mov rbx, rsp", "mov rsp, rdx", "mov rax, rdi", "mov rdi, rsi", "call rax", "mov rdi, rbx", "jmp {escape}",
        escape = sym escape,
    )
}

/// Returns from `call_on_stack`. Nothing on the stack that is left gets dropped.
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn escape(back: usize) -> ! {
    naked_asm!(
        "mov rsp, rdi",
        "pop r15",
        "pop r14",
        "pop r13",
        "pop r12",
        "pop rbx",
        "pop rbp",
        "ret"
    )
}

/// The first call of a function. On the stack: the function. In r11: the program.
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn first_call() {
    naked_asm!(
        "push rbp", "mov rbp, rsp", "push rdi", "push rsi", "push rdx", "push rcx", "push r8", "push r9", "push rax", "push r10", "sub rsp, 136",
        "movups [rsp], xmm0", "movups [rsp+16], xmm1", "movups [rsp+32], xmm2", "movups [rsp+48], xmm3",
        "movups [rsp+64], xmm4", "movups [rsp+80], xmm5", "movups [rsp+96], xmm6", "movups [rsp+112], xmm7",
        "mov rdi, r11", "mov esi, [rbp+8]", "call {compile}", "mov r11, rax",
        "movups xmm0, [rsp]", "movups xmm1, [rsp+16]", "movups xmm2, [rsp+32]", "movups xmm3, [rsp+48]",
        "movups xmm4, [rsp+64]", "movups xmm5, [rsp+80]", "movups xmm6, [rsp+96]", "movups xmm7, [rsp+112]",
        "add rsp, 136", "pop r10", "pop rax", "pop r9", "pop r8", "pop rcx", "pop rdx", "pop rsi", "pop rdi", "pop rbp", "add rsp, 8", "jmp r11",
        compile = sym crate::program::compile_for_first_call,
    )
}

/// What `counter_ran_out` has on the stack.
#[repr(C)]
pub(crate) struct Interrupted {
    pub(crate) gprs: [u64; 16],
    pub(crate) resume_at: u64,
    pub(crate) function: u64,
    pub(crate) place: u64,
}

impl Interrupted {
    pub(crate) fn program(&self) -> *mut Global {
        self.gprs[11] as *mut Global
    }
}

/// On the stack: the return address, the function, the place in it. In r11: the program.
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn counter_ran_out() {
    naked_asm!(
        "push r15", "push r14", "push r13", "push r12", "push r11", "push r10", "push r9", "push r8",
        "push rdi", "push rsi", "push rbp", "push rsp", "push rbx", "push rdx", "push rcx", "push rax",
        "mov rbx, rsp", "sub rsp, 256", "and rsp, -16",
        "movups [rsp], xmm0", "movups [rsp+16], xmm1", "movups [rsp+32], xmm2", "movups [rsp+48], xmm3",
        "movups [rsp+64], xmm4", "movups [rsp+80], xmm5", "movups [rsp+96], xmm6", "movups [rsp+112], xmm7",
        "movups [rsp+128], xmm8", "movups [rsp+144], xmm9", "movups [rsp+160], xmm10", "movups [rsp+176], xmm11",
        "movups [rsp+192], xmm12", "movups [rsp+208], xmm13", "movups [rsp+224], xmm14",
        "mov rdi, rbx", "call {hot}", "test rax, rax", "jz 2f",
        // Optimized code runs the rest of the call, and the epilogue of the baseline returns.
        "mov rdi, rbx", "mov rsi, rsp", "mov rdx, rbp", "call rax", "mov r11, [rbx+128]", "mov rbx, [rbx+24]", "jmp r11",
        "2:",
        "movups xmm0, [rsp]", "movups xmm1, [rsp+16]", "movups xmm2, [rsp+32]", "movups xmm3, [rsp+48]",
        "movups xmm4, [rsp+64]", "movups xmm5, [rsp+80]", "movups xmm6, [rsp+96]", "movups xmm7, [rsp+112]",
        "movups xmm8, [rsp+128]", "movups xmm9, [rsp+144]", "movups xmm10, [rsp+160]", "movups xmm11, [rsp+176]",
        "movups xmm12, [rsp+192]", "movups xmm13, [rsp+208]", "movups xmm14, [rsp+224]",
        "mov rsp, rbx", "pop rax", "pop rcx", "pop rdx", "pop rbx", "add rsp, 8", "pop rbp", "pop rsi", "pop rdi",
        "pop r8", "pop r9", "pop r10", "pop r11", "pop r12", "pop r13", "pop r14", "pop r15", "ret 16",
        hot = sym crate::tier::hot,
    )
}

#[unsafe(naked)]
unsafe extern "C" fn builtin_setjmp() {
    naked_asm!(
        "mov [rdi], rbp",
        "mov rax, [rsp]",
        "mov [rdi+8], rax",
        "lea rax, [rsp+8]",
        "mov [rdi+16], rax",
        "xor eax, eax",
        "ret"
    )
}

#[unsafe(naked)]
unsafe extern "C" fn builtin_longjmp() {
    naked_asm!(
        "mov rbp, [rdi]",
        "mov rsp, [rdi+16]",
        "mov eax, 1",
        "jmp [rdi+8]"
    )
}

/// Constants are folded with rounding to nearest, whatever the program has set.
pub(crate) struct DefaultRounding {
    mxcsr: u32,
    control_word: u16,
}

impl DefaultRounding {
    pub(crate) fn begin() -> DefaultRounding {
        let mut saved = DefaultRounding {
            mxcsr: 0,
            control_word: 0,
        };
        // SAFETY: each operand is the address of a word of the size that the instruction takes.
        unsafe {
            asm!("stmxcsr [{}]", "fnstcw [{}]", "ldmxcsr [{}]", "fldcw [{}]",
                in(reg) &raw mut saved.mxcsr, in(reg) &raw mut saved.control_word, in(reg) &0x1f80u32, in(reg) &0x37fu16);
        }
        saved
    }
}

impl Drop for DefaultRounding {
    fn drop(&mut self) {
        // SAFETY: as in `begin`.
        unsafe {
            asm!("ldmxcsr [{}]", "fldcw [{}]", in(reg) &raw const self.mxcsr, in(reg) &raw const self.control_word)
        };
    }
}

unsafe extern "C" fn cpuid(out: *mut [u32; 4], leaf: u32, subleaf: u32) {
    let (a, b, c, d): (u32, u64, u32, u32);
    // SAFETY: LLVM keeps rbx for itself, so it is put back. `out` is a local variable of the caller.
    unsafe {
        asm!("mov {b}, rbx", "cpuid", "xchg {b}, rbx", b = out(reg) b, inout("eax") leaf => a, inout("ecx") subleaf => c, out("edx") d);
        *out = [a, b as u32, c, d];
    }
}

fn join(lo: u64, hi: u64) -> u128 {
    (hi as u128) << 64 | lo as u128
}

unsafe extern "C" fn divide128(out: *mut u128, a: u64, b: u64, c: u64, d: u64, op: u32) {
    let (x, y) = (join(a, b), join(c, d));
    if y == 0 {
        // SAFETY: faults as every other division by zero does.
        unsafe { asm!("div {0}", in(reg) 0u64, inout("rax") 0u64 => _, inout("rdx") 0u64 => _) };
        return;
    }
    let result = match op {
        0 => (x as i128).wrapping_div(y as i128) as u128,
        1 => x / y,
        2 => (x as i128).wrapping_rem(y as i128) as u128,
        _ => x % y,
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

unsafe extern "C" fn shift128(out: *mut u128, a: u64, b: u64, n: u32, op: u32) {
    let x = join(a, b);
    let result = match op {
        0 => x.wrapping_shl(n),
        1 => x.wrapping_shr(n),
        _ => (x as i128).wrapping_shr(n) as u128,
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

extern "C" fn int128_to_double(a: u64, b: u64, is_unsigned: u32) -> f64 {
    if is_unsigned != 0 {
        join(a, b) as f64
    } else {
        join(a, b) as i128 as f64
    }
}

extern "C" fn int128_to_float(a: u64, b: u64, is_unsigned: u32) -> f32 {
    if is_unsigned != 0 {
        join(a, b) as f32
    } else {
        join(a, b) as i128 as f32
    }
}

/// Larger than 16 bytes, so that it is passed on the stack like a `long double`.
#[repr(C)]
struct LongDouble([u64; 3]);

unsafe extern "C" fn long_double_to_int128(out: *mut u128, x: LongDouble) {
    let shift = (x.0[1] & 0x7fff) as i32 - 16383 - 63;
    let magnitude = if shift >= 0 {
        (x.0[0] as u128).wrapping_shl(shift as u32)
    } else if shift > -64 {
        (x.0[0] >> -shift) as u128
    } else {
        0
    };
    // SAFETY: a local variable of the caller.
    unsafe {
        out.write_unaligned(if x.0[1] & 0x8000 != 0 {
            magnitude.wrapping_neg()
        } else {
            magnitude
        })
    };
}

/// glibc has these in libc_nonshared.a, where dlsym() does not look: the first three always, the others before 2.33.
fn linked_statically(name: &[u8]) -> *const () {
    macro_rules! find { ($($f:ident),*) => {{
        unsafe extern "C" { $(fn $f();)* }
        $(if name == stringify!($f).as_bytes() { return $f as *const (); })*
    }} }
    find!(
        atexit,
        at_quick_exit,
        pthread_atfork,
        stat,
        fstat,
        lstat,
        fstatat,
        mknod
    );
    #[cfg(target_env = "gnu")]
    find!(stat64, fstat64, lstat64, fstatat64);
    core::ptr::null()
}

pub(crate) fn resolve(host: &dyn crate::Host, name: &[u8]) -> u64 {
    let own = match name {
        b"__bun_cc_thread_local" => threads::thread_local as *const (),
        b"__bun_cc_setjmp" => builtin_setjmp as *const (),
        b"__bun_cc_longjmp" => builtin_longjmp as *const (),
        b"__bun_cc_cpuid" => cpuid as *const (),
        b"__bun_cc_divide128" => divide128 as *const (),
        b"__bun_cc_shift128" => shift128 as *const (),
        b"__bun_cc_int128_to_double" => int128_to_double as *const (),
        b"__bun_cc_int128_to_float" => int128_to_float as *const (),
        b"__bun_cc_long_double_to_int128" => long_double_to_int128 as *const (),
        _ => threads::replacement_of(host, name),
    };
    if !own.is_null() {
        return own as u64;
    }
    let (mut small, large) = (
        [0u8; 128],
        if name.len() < 128 {
            Vec::new()
        } else {
            [name, b"\0"].concat()
        },
    );
    let terminated = if large.is_empty() {
        small[..name.len()].copy_from_slice(name);
        &small[..=name.len()]
    } else {
        &large
    };
    match CStr::from_bytes_with_nul(terminated).map_or(0, |name| host.symbol(name) as u64) {
        0 => linked_statically(name) as u64,
        address => address,
    }
}
