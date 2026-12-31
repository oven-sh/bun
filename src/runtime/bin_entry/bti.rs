//! Maps this executable's code with `PROT_BTI`. The ELF note that asks the loader to do so would also cover the code
//! without BTI that src/bti.lds sets apart.

use bun_sys::{CloseOnDrop, O};
use core::ffi::{c_int, c_ulong};
use core::ops::Range;

const HWCAP2_BTI: c_ulong = 1 << 17;
const PROT_BTI: c_int = 0x10;
const PROTECTION: c_int = libc::PROT_READ | libc::PROT_EXEC | PROT_BTI;

unsafe extern "C" {
    static jsc_bti_text_end: u8;
}

pub(super) fn enable() {
    // SAFETY: the call takes and returns integers only.
    if unsafe { libc::getauxval(libc::AT_HWCAP2) } & HWCAP2_BTI == 0 {
        return;
    }
    let Some((module, headers)) = bun_sys::elf::find_own_module() else {
        return;
    };
    let page_size = bun_alloc::page_size();
    let bti_text_end = (&raw const jsc_bti_text_end).addr();
    for header in headers {
        if header.p_type != libc::PT_LOAD || header.p_flags & libc::PF_X == 0 {
            continue;
        }
        let start = module.base_address + header.p_vaddr as usize;
        let end = (start + header.p_memsz as usize).next_multiple_of(page_size);
        let offset_in_page = start % page_size;
        let pages = start - offset_in_page..end.min(bti_text_end);
        if pages.is_empty() {
            continue;
        }
        // SAFETY: the pages stay readable and executable.
        if unsafe { libc::mprotect(pages.start as *mut _, pages.len(), PROTECTION) } != 0 {
            remap_from_executable(pages, header.p_offset as usize - offset_in_page);
        }
    }
}

/// The children of a hardened compiled program inherit a seccomp filter that refuses mprotect() with `PROT_EXEC`.
#[cold]
fn remap_from_executable(pages: Range<usize>, file_offset: usize) {
    // In `ld.so ./bun`, /proc/self/exe is the loader.
    // SAFETY: the call takes and returns integers only.
    if unsafe { libc::getauxval(libc::AT_BASE) } == 0 {
        return;
    }
    let path = bun_core::zstr!("/proc/self/exe");
    let Ok(file) = bun_sys::open(path, O::RDONLY | O::CLOEXEC, 0).map(CloseOnDrop::new) else {
        return;
    };
    let flags = libc::MAP_PRIVATE | libc::MAP_FIXED;
    // SAFETY: the same bytes replace what is mapped there.
    let _ = unsafe {
        bun_sys::mmap(
            pages.start as *mut u8,
            pages.len(),
            PROTECTION,
            flags,
            file.fd(),
            file_offset as i64,
        )
    };
}
