//! `FUZZ_CPU=nehalem|westmere|haswell|zen3|skylake` runs the code for that CPU. build.ts turns each `cpuid` but the one here into a breakpoint and a mark.

use std::arch::x86_64::{__cpuid_count, CpuidResult};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::sync::atomic::{AtomicUsize, Ordering};

/// What is left of leaf 1's `ecx`, leaf 7's `ebx` and other registers, and leaf 0x8000_0001's `ecx`.
const CPUS: [(&[u8], [u32; 4]); 6] = [
    (b"native", [!0; 4]),
    (b"nehalem", [0x0098_2201, 0, 0, 1]),
    (b"westmere", [0x0298_2203, 0, 0, 1]),
    (b"haswell", [!0, 0x0000_07A9, 0, !0]),
    (b"zen3", [!0, 0x0000_07A9, 0x600, !0]),
    (b"skylake", [!0, !0, 0, !0]),
];

/// No instruction starts with it.
const MARK: u8 = 6;

static CPU: AtomicUsize = AtomicUsize::new(0);

#[unsafe(no_mangle)]
extern "C" fn fuzz_answer_cpuid(_: c_int, _: *mut libc::siginfo_t, context: *mut c_void) {
    // SAFETY: what the kernel passes with `SA_SIGINFO`.
    let registers = unsafe { &mut (*context.cast::<libc::ucontext_t>()).uc_mcontext.gregs };
    // SAFETY: code goes on behind a breakpoint.
    if unsafe { *(registers[libc::REG_RIP as usize] as *const u8) } != MARK {
        std::process::abort();
    }
    registers[libc::REG_RIP as usize] += 1;
    let [leaf, sub_leaf] = [libc::REG_RAX, libc::REG_RCX].map(|it| registers[it as usize] as u32);
    let CpuidResult { eax, ebx, ecx, edx } = __cpuid_count(leaf, sub_leaf);
    let [basic, newer, newest, extended] = CPUS[CPU.load(Ordering::Relaxed)].1;
    let answer = match leaf {
        1 => [eax, ebx, ecx & basic, edx],
        7 => [eax & newest, ebx & newer, ecx & newest, edx & newest],
        0x8000_0001 => [eax, ebx, ecx & extended, edx],
        _ => [eax, ebx, ecx, edx],
    };
    let names = [libc::REG_RAX, libc::REG_RBX, libc::REG_RCX, libc::REG_RDX];
    for (name, value) in names.into_iter().zip(answer) {
        registers[name as usize] = value.into();
    }
}

unsafe extern "C" fn install(_: c_int, _: *const *const c_char, env: *const *const c_char) {
    // SAFETY: the loader passes a list of strings that ends with null.
    unsafe {
        for entry in (0..).map(|it| *env.add(it)).take_while(|it| !it.is_null()) {
            if let Some(name) = CStr::from_ptr(entry).to_bytes().strip_prefix(b"FUZZ_CPU=") {
                CPU.store(
                    CPUS.iter()
                        .position(|it| it.0 == name)
                        .expect("unknown FUZZ_CPU"),
                    Ordering::Relaxed,
                );
            }
        }
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = fuzz_answer_cpuid as *const () as usize;
        action.sa_flags = libc::SA_SIGINFO;
        libc::sigaction(libc::SIGTRAP, &action, std::ptr::null_mut());
    }
}

#[used]
#[unsafe(link_section = ".init_array.00050")]
static INSTALL: unsafe extern "C" fn(c_int, *const *const c_char, *const *const c_char) = install;
