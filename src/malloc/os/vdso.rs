//! The kernel's own `clock_gettime`. A preloaded library can wrap the C library's, and a filter can forbid the system call.

use core::ffi::{CStr, c_int, c_void};
use core::ptr::with_exposed_provenance_mut as at;
use core::sync::atomic::{AtomicPtr, Ordering::Relaxed};

use libc::{Elf64_Ehdr, Elf64_Phdr, Elf64_Sym};

type ClockGettime = extern "C" fn(libc::clockid_t, &mut libc::timespec) -> c_int;

static CLOCK_GETTIME: AtomicPtr<c_void> = AtomicPtr::new(core::ptr::null_mut());

/// # Safety
/// `image` must be the process's `AT_SYSINFO_EHDR`.
pub(super) unsafe fn init(image: usize) -> Option<()> {
    const DT_STRTAB: u64 = 5;
    const DT_SYMTAB: u64 = 6;
    const NAME: &CStr = cfg_select! {
        target_arch = "aarch64" => c"__kernel_clock_gettime",
        _ => c"__vdso_clock_gettime",
    };
    // SAFETY: the kernel maps a whole ELF image there, and a symbol is only believed if its name is in the image.
    unsafe {
        let header = at::<Elf64_Ehdr>(image).as_ref()?;
        let segments = at::<Elf64_Phdr>(image + header.e_phoff as usize);
        let segments = core::slice::from_raw_parts(segments, header.e_phnum.into());
        let segment = |kind| segments.iter().find(|it| it.p_type == kind);
        let code = segment(libc::PT_LOAD)?;
        let place = |address: u64| image + (address - code.p_vaddr + code.p_offset) as usize;
        let entries = at::<[u64; 2]>(place(segment(libc::PT_DYNAMIC)?.p_vaddr));
        let entries = (0..)
            .map(|index| *entries.add(index))
            .take_while(|it| it[0] != 0);
        let table = |tag| Some(place(entries.clone().find(|it| it[0] == tag)?[1]));
        let (symbols, names) = (table(DT_SYMTAB)?, table(DT_STRTAB)?);
        // The names follow the symbols. `DT_HASH` has their number, but not every kernel has that.
        let count = names.checked_sub(symbols)? / size_of::<Elf64_Sym>();
        let is_wanted = |it: &&Elf64_Sym| {
            let name = names + it.st_name as usize;
            name < place(code.p_vaddr + code.p_filesz) && CStr::from_ptr(at(name)) == NAME
        };
        let symbols = core::slice::from_raw_parts(at::<Elf64_Sym>(symbols), count);
        CLOCK_GETTIME.store(at(place(symbols.iter().find(is_wanted)?.st_value)), Relaxed);
    }
    Some(())
}

pub(super) fn clock_gettime() -> Option<ClockGettime> {
    // SAFETY: it is null, or the function that `init` found.
    unsafe {
        core::mem::transmute::<*mut c_void, Option<ClockGettime>>(CLOCK_GETTIME.load(Relaxed))
    }
}
