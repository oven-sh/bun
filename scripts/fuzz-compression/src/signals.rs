//! `FUZZ_SIGNALS=1` interrupts the main thread all the time, and overwrites what a signal handler may overwrite below the stack pointer.
//! The number is the pause in units of 8 microseconds. An emulator needs about 10.

use std::ffi::{c_int, c_void};
use std::mem::offset_of;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering};

const OVERWRITTEN: usize = 2048;
const HANDLER_STACK: usize = 1 << 16;
const MAIN_STACK: usize = 1 << 26;

static COUNT: AtomicUsize = AtomicUsize::new(0);
static TIMER: AtomicUsize = AtomicUsize::new(0);
static STACK_TOP: AtomicUsize = AtomicUsize::new(0);
/// An `itimerspec` without an interval: the handler starts it again.
static DELAY: [AtomicUsize; 4] = [const { AtomicUsize::new(0) }; _];
static mut STACK: [u8; HANDLER_STACK] = [0; _];

/// Runs on a stack of its own. Assembly, to be out of sight of coverage and sanitizers, and as qemu 8 misaligns the stack of x86-64 handlers.
#[unsafe(naked)]
unsafe extern "C" fn overwrite(_: c_int, _: *mut libc::siginfo_t, context: *mut c_void) {
    #[cfg(target_arch = "x86_64")]
    core::arch::naked_asm!(
        "mov rdi, [rdx+{sp}]",
        "mov rax, rdi",
        "sub rax, rsp",
        "cmp rax, {handler_stack}",
        "jb 3f",
        "mov rax, [rip+{top}]",
        "sub rax, rdi",
        "cmp rax, {main_stack}",
        "jb 2f",
        "ud2",
        "2:",
        "inc qword ptr [rip+{count}]",
        "mov rax, [rip+{count}]",
        "sub rdi, 128+{len}",
        "mov ecx, {len}",
        "rep stosb",
        "3:",
        "mov rdi, [rip+{timer}]",
        "xor esi, esi",
        "lea rdx, [rip+{delay}]",
        "xor r10d, r10d",
        "mov eax, {set_time}",
        "syscall",
        "ret",
        sp = const offset_of!(libc::ucontext_t, uc_mcontext.gregs) + 8 * libc::REG_RSP as usize,
        handler_stack = const HANDLER_STACK,
        main_stack = const MAIN_STACK,
        len = const OVERWRITTEN,
        set_time = const libc::SYS_timer_settime,
        top = sym STACK_TOP,
        count = sym COUNT,
        timer = sym TIMER,
        delay = sym DELAY,
    );
    #[cfg(target_arch = "aarch64")]
    core::arch::naked_asm!(
        "ldr x0, [x2, #{sp}]",
        "mov x1, sp",
        "sub x1, x0, x1",
        "cmp x1, #{handler_stack}",
        "b.lo 4f",
        "adrp x1, {top}",
        "ldr x1, [x1, :lo12:{top}]",
        "sub x1, x1, x0",
        "mov x2, #{main_stack}",
        "cmp x1, x2",
        "b.lo 2f",
        "udf #0",
        "2:",
        "adrp x1, {count}",
        "ldr x2, [x1, :lo12:{count}]",
        "add x2, x2, #1",
        "str x2, [x1, :lo12:{count}]",
        "dup v0.16b, w2",
        "sub x1, x0, #{len}",
        "3:",
        "stp q0, q0, [x0, #-32]!",
        "cmp x0, x1",
        "b.hi 3b",
        "4:",
        "adrp x0, {timer}",
        "ldr x0, [x0, :lo12:{timer}]",
        "mov x1, xzr",
        "adrp x2, {delay}",
        "add x2, x2, :lo12:{delay}",
        "mov x3, xzr",
        "mov x8, #{set_time}",
        "svc #0",
        "ret",
        sp = const offset_of!(libc::ucontext_t, uc_mcontext.sp),
        handler_stack = const HANDLER_STACK,
        main_stack = const MAIN_STACK,
        len = const OVERWRITTEN,
        set_time = const libc::SYS_timer_settime,
        top = sym STACK_TOP,
        count = sym COUNT,
        timer = sym TIMER,
        delay = sym DELAY,
    );
}

extern "C" fn report() {
    eprintln!("stat::signals: {}", COUNT.load(Ordering::Relaxed));
}

unsafe extern "C" fn install(_: c_int, arguments: *const c_void) {
    let Ok(pause) = std::env::var("FUZZ_SIGNALS") else {
        return;
    };
    DELAY[3].store(8000 * pause.parse::<usize>().unwrap(), Ordering::Relaxed);
    STACK_TOP.store(arguments.addr(), Ordering::Relaxed);
    let stack = libc::stack_t {
        ss_sp: (&raw mut STACK).cast(),
        ss_flags: 0,
        ss_size: HANDLER_STACK,
    };
    // SAFETY: zero is valid for these structs, and the pointers are to what the calls expect.
    unsafe {
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = overwrite as *const () as usize;
        action.sa_flags = libc::SA_SIGINFO | libc::SA_ONSTACK | libc::SA_RESTART;
        let mut event: libc::sigevent = std::mem::zeroed();
        event.sigev_signo = libc::SIGPROF;
        event.sigev_notify = libc::SIGEV_THREAD_ID;
        event.sigev_notify_thread_id = libc::gettid();
        let (clock, timer) = (libc::CLOCK_MONOTONIC, TIMER.as_ptr());
        assert!(libc::sigaltstack(&stack, null_mut()) == 0);
        assert!(libc::sigaction(libc::SIGPROF, &action, null_mut()) == 0);
        assert!(libc::syscall(libc::SYS_timer_create, clock, &event, timer) == 0);
        libc::atexit(report);
        libc::raise(libc::SIGPROF);
    }
}

#[used]
#[unsafe(link_section = ".init_array")]
static INSTALL: unsafe extern "C" fn(c_int, *const c_void) = install;
