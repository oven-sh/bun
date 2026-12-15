//! Has the processor refuse an indirect branch to an instruction of this executable that is not marked as a target.
//!
//! The ELF note that asks the loader for this would cover src/unmarked-code.ld's section too, and glibc ignores a refusal.

use bun_sys::{CloseOnDrop, O};
use core::ffi::{c_int, c_ulong};
use core::ops::Range;

const HWCAP2_BTI: c_ulong = 1 << 17;
const PROT_BTI: c_int = 0x10;
const GUARDED: c_int = libc::PROT_READ | libc::PROT_EXEC | PROT_BTI;

unsafe extern "C" {
    static startOfUnmarkedCode: u8;
}

pub(super) fn guard_own_code() {
    // SAFETY: the call takes and returns integers only.
    if unsafe { libc::getauxval(libc::AT_HWCAP2) } & HWCAP2_BTI == 0 {
        return;
    }
    let (own, headers) = bun_sys::elf::find_own_module().expect("the loader lists the executable");
    let page = bun_alloc::page_size();
    let end_of_marked_code = (&raw const startOfUnmarkedCode).addr();
    for header in headers {
        if header.p_type != libc::PT_LOAD || header.p_flags & libc::PF_X == 0 {
            continue;
        }
        let start = own.base_address + header.p_vaddr as usize;
        let end = (start + header.p_memsz as usize).next_multiple_of(page);
        let in_page = start % page;
        let pages = start - in_page..end.min(end_of_marked_code);
        if pages.is_empty() {
            continue;
        }
        // SAFETY: the pages stay readable and executable.
        if unsafe { libc::mprotect(pages.start as *mut _, pages.len(), GUARDED) } != 0 {
            map_again(pages, header.p_offset as usize - in_page);
        }
    }
}

/// What a hardened compiled program starts inherits a filter that refuses mprotect() whatever has `PROT_EXEC`.
#[cold]
fn map_again(pages: Range<usize>, offset: usize) {
    // SAFETY: the call takes and returns integers only.
    let is_started_by_the_name_of_the_loader = unsafe { libc::getauxval(libc::AT_BASE) } == 0;
    if is_started_by_the_name_of_the_loader {
        return;
    }
    let path = bun_core::zstr!("/proc/self/exe");
    let Ok(file) = bun_sys::open(path, O::RDONLY | O::CLOEXEC, 0).map(CloseOnDrop::new) else {
        return;
    };
    let (start, flags) = (pages.start as *mut u8, libc::MAP_PRIVATE | libc::MAP_FIXED);
    // SAFETY: the same bytes take the place of what is mapped there.
    let _ = unsafe { bun_sys::mmap(start, pages.len(), GUARDED, flags, file.fd(), offset as i64) };
}
