//! The way from compiled code into the compiler and back.
use bun_cc::Interrupted;
use core::arch::{asm, naked_asm};
use core::ffi::c_void;

/// Calls `f(arg)` on another stack.
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn call_on_stack(
    f: unsafe extern "C" fn(*mut c_void),
    arg: *mut c_void,
    top: *mut u8,
) {
    naked_asm!(
        "push rbp",
        "mov rbp, rsp",
        "mov rsp, rdx",
        "mov rax, rdi",
        "mov rdi, rsi",
        "call rax",
        "leave",
        "ret"
    )
}

/// The first call of a function. On the stack: the function. In r11: the context.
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
pub(crate) struct Saved {
    gprs: [u64; 16],
    resume_at: u64,
    function: u64,
    place: u64,
}

impl Saved {
    pub(crate) fn interrupted(&mut self) -> Interrupted<'_> {
        Interrupted {
            gprs: &mut self.gprs,
            resume_at: &mut self.resume_at,
            function: self.function as u32,
            place: self.place as u32,
        }
    }
}

/// On the stack: the return address, the function, the place in it. In r11: the context.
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
        "mov rdi, r11", "mov rsi, rbx", "call {hot}", "test rax, rax", "jz 2f",
        // Optimized code runs the rest of the call, and the epilogue of the baseline returns.
        "mov rdi, rbx", "mov rsi, rsp", "mov rdx, rbp", "call rax", "mov r11, [rbx+128]", "mov rbx, [rbx+24]", "jmp r11",
        "2:",
        "movups xmm0, [rsp]", "movups xmm1, [rsp+16]", "movups xmm2, [rsp+32]", "movups xmm3, [rsp+48]",
        "movups xmm4, [rsp+64]", "movups xmm5, [rsp+80]", "movups xmm6, [rsp+96]", "movups xmm7, [rsp+112]",
        "movups xmm8, [rsp+128]", "movups xmm9, [rsp+144]", "movups xmm10, [rsp+160]", "movups xmm11, [rsp+176]",
        "movups xmm12, [rsp+192]", "movups xmm13, [rsp+208]", "movups xmm14, [rsp+224]",
        "mov rsp, rbx", "pop rax", "pop rcx", "pop rdx", "pop rbx", "add rsp, 8", "pop rbp", "pop rsi", "pop rdi",
        "pop r8", "pop r9", "pop r10", "pop r11", "pop r12", "pop r13", "pop r14", "pop r15", "ret 16",
        hot = sym crate::program::compile_what_is_hot,
    )
}

#[unsafe(naked)]
pub(crate) unsafe extern "C" fn builtin_setjmp() {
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
pub(crate) unsafe extern "C" fn builtin_longjmp() {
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

pub(crate) fn divide_by_zero() {
    // SAFETY: faults as every other division by zero does.
    unsafe { asm!("div {0}", in(reg) 0u64, inout("rax") 0u64 => _, inout("rdx") 0u64 => _) };
}

/// The mantissa with its leading one, the number of bits behind that, and the exponent with the sign.
pub(crate) fn fields_of_long_double(bits: u128) -> (u128, i32, u16) {
    (bits as u64 as u128, 63, (bits >> 64) as u16)
}

/// The processor sees to it.
pub(crate) fn make_visible_as_code(_: *const u8, _: usize) {}

pub(crate) fn helper(name: &[u8]) -> *const () {
    if name == b"__bun_cc_cpuid" {
        cpuid as *const ()
    } else {
        core::ptr::null()
    }
}
