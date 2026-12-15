//! Has the processor refuse an indirect branch to an instruction of this executable that is not marked as a target.
//!
//! The ELF note that asks the loader for this would cover src/unmarked-code.ld's section too, and glibc ignores a refusal.

use bun_core::ZStr;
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
        if unsafe { libc::mprotect(pages.start as *mut _, pages.len(), GUARDED) } == 0 {
            continue;
        }
        let refusal = bun_errno::from_errno(bun_sys::last_errno());
        if !map_again(
            pages,
            header.p_offset as usize - in_page,
            own.base_address,
            headers,
        ) {
            bun_core::Output::err_generic(
                "mprotect(PROT_BTI) failed with {}, and this build of Bun doesn't run without it",
                (refusal,),
            );
            bun_core::Output::flush();
            bun_core::Global::exit(1);
        }
    }
}

/// What a hardened compiled program starts inherits a filter that refuses mprotect() whatever has `PROT_EXEC`.
#[cold]
fn map_again(
    pages: Range<usize>,
    offset: usize,
    base_address: usize,
    headers: &[libc::Elf64_Phdr],
) -> bool {
    // SAFETY: the kernel puts a string that ends with a NUL there, and it lives as long as the process.
    let started_as = unsafe { ZStr::from_c_ptr(libc::getauxval(libc::AT_EXECFN) as *const _) };
    let Some(file) = [bun_core::zstr!("/proc/self/exe"), started_as]
        .into_iter()
        .filter_map(|path| bun_sys::open(path, O::RDONLY | O::CLOEXEC, 0).ok())
        .map(CloseOnDrop::new)
        .find(|file| is_this_executable(file, base_address, headers))
    else {
        return false;
    };
    let (start, flags) = (pages.start as *mut u8, libc::MAP_PRIVATE | libc::MAP_FIXED);
    // SAFETY: the same bytes take the place of what is mapped there.
    unsafe { bun_sys::mmap(start, pages.len(), GUARDED, flags, file.fd(), offset as i64) }.is_ok()
}

/// By the notes, which hold the hash of the link. Where the loader was started by name, /proc/self/exe is the loader.
fn is_this_executable(
    file: &CloseOnDrop,
    base_address: usize,
    headers: &[libc::Elf64_Phdr],
) -> bool {
    headers
        .iter()
        .filter(|it| matches!(it.p_type, libc::PT_PHDR | libc::PT_NOTE))
        .all(|it| {
            let start = (base_address + it.p_vaddr as usize) as *const u8;
            // SAFETY: both kinds lie in a segment that is loaded, readable and never written.
            let loaded = unsafe { core::slice::from_raw_parts(start, it.p_filesz as usize) };
            let mut stored = vec![0; loaded.len()];
            bun_sys::pread(file.fd(), &mut stored, it.p_offset as i64)
                .is_ok_and(|length| stored[..length] == *loaded)
        })
}
