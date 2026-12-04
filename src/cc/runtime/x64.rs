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
        "push rbp", "mov rbp, rsp", "push rbx", "mov rbx, r8", "mov r9, [rbx]", "call 2f", "lea rsp, [r9-32]",
        "mov rax, rcx", "mov rcx, rdx", "call rax", "lea rsp, [rbp-8]", "call 2f", "pop rbx", "pop rbp", "ret",
        "2:",
        "mov rax, gs:[8]", "xchg rax, [rbx]", "mov gs:[8], rax", "mov rax, gs:[16]", "xchg rax, [rbx+8]",
        "mov gs:[16], rax", "mov rax, gs:[0x1478]", "xchg rax, [rbx+16]", "mov gs:[0x1478], rax", "ret",
    )
}

/// The first call of a function. On the stack: the function. In r11: the context.
#[cfg(unix)]
#[rustfmt::skip]
#[unsafe(naked)]
unsafe extern "C" fn first_call() {
    naked_asm!(
        "push rbp", "mov rbp, rsp", "push rdi", "push rsi", "push rdx", "push rcx", "push r8", "push r9", "push rax", "push r10", "sub rsp, 136",
        "movups [rsp], xmm0", "movups [rsp+16], xmm1", "movups [rsp+32], xmm2", "movups [rsp+48], xmm3",
        "movups [rsp+64], xmm4", "movups [rsp+80], xmm5", "movups [rsp+96], xmm6", "movups [rsp+112], xmm7",
        "mov rdi, r11", "mov esi, [rbp+8]", "call [r11]", "mov r11, rax",
        "movups xmm0, [rsp]", "movups xmm1, [rsp+16]", "movups xmm2, [rsp+32]", "movups xmm3, [rsp+48]",
        "movups xmm4, [rsp+64]", "movups xmm5, [rsp+80]", "movups xmm6, [rsp+96]", "movups xmm7, [rsp+112]",
        "add rsp, 136", "pop r10", "pop rax", "pop r9", "pop r8", "pop rcx", "pop rdx", "pop rsi", "pop rdi", "pop rbp", "add rsp, 8", "jmp r11",
    )
}

/// The same where arguments may have more than 128 bits. Upper halves that have been clear come back as such.
#[cfg(unix)]
#[rustfmt::skip]
#[unsafe(naked)]
unsafe extern "C" fn first_call_with_avx() {
    naked_asm!(
        "push rbp", "mov rbp, rsp", "push rdi", "push rsi", "push rdx", "push rcx", "push r8", "push r9", "push rax", "push r10",
        "sub rsp, 1728", "and rsp, -64", "lea rdi, [rsp+512]", "mov ecx, 8", "xor eax, eax", "rep stosq",
        "mov eax, 0x46", "xor edx, edx", "xsave [rsp]", "vzeroupper",
        "mov rdi, r11", "mov esi, [rbp+8]", "call [r11]", "mov r11, rax",
        "mov eax, 0x46", "xor edx, edx", "xrstor [rsp]", "lea rsp, [rbp-64]",
        "pop r10", "pop rax", "pop r9", "pop r8", "pop rcx", "pop rdx", "pop rsi", "pop rdi", "pop rbp", "add rsp, 8", "jmp r11",
    )
}

pub(crate) fn address_for_first_calls() -> u64 {
    #[cfg(unix)]
    if is_x86_feature_detected!("avx") {
        return first_call_with_avx as *const () as u64;
    }
    first_call as *const () as u64
}

#[cfg(windows)]
#[rustfmt::skip]
#[unsafe(naked)]
unsafe extern "C" fn first_call() {
    naked_asm!(
        "push rbp", "mov rbp, rsp", "push rcx", "push rdx", "push r8", "push r9", "sub rsp, 104",
        "movups [rsp+32], xmm0", "movups [rsp+48], xmm1", "movups [rsp+64], xmm2", "movups [rsp+80], xmm3",
        "mov rcx, r11", "mov edx, [rbp+8]", "call [r11]",
        "movups xmm0, [rsp+32]", "movups xmm1, [rsp+48]", "movups xmm2, [rsp+64]", "movups xmm3, [rsp+80]",
        "add rsp, 104", "pop r9", "pop r8", "pop rdx", "pop rcx", "pop rbp", "add rsp, 8", "jmp rax",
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
#[cfg(unix)]
#[rustfmt::skip]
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
        "mov rdi, r11", "mov rsi, rbx", "call [r11+8]", "test rax, rax", "jz 2f",
        // Optimized code runs the rest of the call, and the epilogue of the baseline returns.
        "mov rdi, rbx", "mov rsi, rsp", "mov rdx, rbp", "call rax", "mov r11, [rbx+128]", "mov rbx, [rbx+24]", "jmp r11",
        "2:",
        "movups xmm0, [rsp]", "movups xmm1, [rsp+16]", "movups xmm2, [rsp+32]", "movups xmm3, [rsp+48]",
        "movups xmm4, [rsp+64]", "movups xmm5, [rsp+80]", "movups xmm6, [rsp+96]", "movups xmm7, [rsp+112]",
        "movups xmm8, [rsp+128]", "movups xmm9, [rsp+144]", "movups xmm10, [rsp+160]", "movups xmm11, [rsp+176]",
        "movups xmm12, [rsp+192]", "movups xmm13, [rsp+208]", "movups xmm14, [rsp+224]",
        "mov rsp, rbx", "pop rax", "pop rcx", "pop rdx", "pop rbx", "add rsp, 8", "pop rbp", "pop rsi", "pop rdi",
        "pop r8", "pop r9", "pop r10", "pop r11", "pop r12", "pop r13", "pop r14", "pop r15", "ret 16",
    )
}

#[cfg(windows)]
#[rustfmt::skip]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn counter_ran_out() {
    naked_asm!(
        "push r15", "push r14", "push r13", "push r12", "push r11", "push r10", "push r9", "push r8",
        "push rdi", "push rsi", "push rbp", "push rsp", "push rbx", "push rdx", "push rcx", "push rax",
        "mov rbx, rsp", "sub rsp, 288", "and rsp, -16",
        "movups [rsp+32], xmm0", "movups [rsp+48], xmm1", "movups [rsp+64], xmm2", "movups [rsp+80], xmm3",
        "movups [rsp+96], xmm4", "movups [rsp+128], xmm6", "movups [rsp+144], xmm7",
        "movups [rsp+160], xmm8", "movups [rsp+176], xmm9", "movups [rsp+192], xmm10", "movups [rsp+208], xmm11",
        "movups [rsp+224], xmm12", "movups [rsp+240], xmm13", "movups [rsp+256], xmm14", "movups [rsp+272], xmm15",
        "mov rcx, r11", "mov rdx, rbx", "call [r11+8]", "test rax, rax", "jz 2f",
        // It returns there at once, for this is no frame that can be unwound.
        "mov rcx, rbx", "lea rdx, [rsp+32]", "mov r8, rbp", "push [rbx+128]", "mov rbx, [rbx+24]", "jmp rax",
        "2:",
        "movups xmm0, [rsp+32]", "movups xmm1, [rsp+48]", "movups xmm2, [rsp+64]", "movups xmm3, [rsp+80]", "movups xmm4, [rsp+96]",
        "mov rsp, rbx", "pop rax", "pop rcx", "pop rdx", "pop rbx", "add rsp, 8", "pop rbp", "pop rsi", "pop rdi",
        "pop r8", "pop r9", "pop r10", "pop r11", "pop r12", "pop r13", "pop r14", "pop r15", "ret 16",
    )
}

#[unsafe(naked)]
pub(crate) unsafe extern "C" fn builtin_setjmp() {
    naked_asm!(
        #[cfg(unix)]
        "mov rcx, rdi",
        "mov [rcx], rbp",
        "mov rax, [rsp]",
        "mov [rcx+8], rax",
        "lea rax, [rsp+8]",
        "mov [rcx+16], rax",
        "xor eax, eax",
        "ret"
    )
}

#[unsafe(naked)]
pub(crate) unsafe extern "C" fn builtin_longjmp() {
    naked_asm!(
        #[cfg(unix)]
        "mov rcx, rdi",
        "mov rbp, [rcx]",
        "mov rsp, [rcx+16]",
        "mov eax, 1",
        "jmp [rcx+8]"
    )
}

/// Fills a `_JUMP_BUFFER`. The second argument is the frame to unwind to.
#[cfg(windows)]
#[rustfmt::skip]
#[unsafe(naked)]
pub(crate) unsafe extern "C" fn setjmp() {
    naked_asm!(
        "mov [rcx], rdx", "xor eax, eax", "pop rdx", "mov [rcx+8], rbx", "mov [rcx+16], rsp", "mov [rcx+24], rbp",
        "mov [rcx+32], rsi", "mov [rcx+40], rdi", "mov [rcx+48], r12", "mov [rcx+56], r13", "mov [rcx+64], r14",
        "mov [rcx+72], r15", "mov [rcx+80], rdx", "stmxcsr [rcx+88]", "fnstcw [rcx+92]", "movups [rcx+96], xmm6",
        "movups [rcx+112], xmm7", "movups [rcx+128], xmm8", "movups [rcx+144], xmm9", "movups [rcx+160], xmm10",
        "movups [rcx+176], xmm11", "movups [rcx+192], xmm12", "movups [rcx+208], xmm13", "movups [rcx+224], xmm14",
        "movups [rcx+240], xmm15", "jmp rdx",
    )
}

#[cfg(windows)]
#[unsafe(naked)]
unsafe extern "C" fn thread_information() {
    naked_asm!("mov rax, gs:[0x30]", "ret")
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
    match name {
        #[cfg(windows)]
        b"__bun_cc_thread_information" => thread_information as *const (),
        _ => core::ptr::null(),
    }
}
