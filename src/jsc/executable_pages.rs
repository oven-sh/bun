//! `--smol` in a compiled program, on Linux: only the pages of the executable that the process uses stay mapped.
//!
//! The kernel maps 64 KB or more around each page of a file that is touched. What is unmapped here stays in the page
//! cache, so using it again costs a minor fault.

use core::ops::Range;
use std::sync::OnceLock;

use bun_core::strings;
use bun_sys::fault_around::NoFaultAround;
use bun_sys::{Fd, File};

/// Set by [`enable`]. `None` inside where the kernel gives no userfaultfd.
static NO_FAULT_AROUND: OnceLock<Option<NoFaultAround>> = OnceLock::new();

struct Mapping<'a> {
    addresses: Range<usize>,
    /// Device and inode.
    file: [&'a [u8]; 2],
    permissions: &'a [u8],
    /// No page differs from the file, as one with a debugger's breakpoint does.
    is_clean: bool,
}

fn parse_mappings(smaps: &[u8]) -> Option<Vec<Mapping<'_>>> {
    let mut mappings: Vec<Mapping> = Vec::new();
    for line in strings::split(smaps, b"\n") {
        let mut words = strings::split(line, b" ").filter(|word| !word.is_empty());
        match words.next() {
            Some(b"Anonymous:") => mappings.last_mut()?.is_clean = words.next()? == b"0",
            Some(b"Swap:") => mappings.last_mut()?.is_clean &= words.next()? == b"0",
            Some([.., b':']) | None => {}
            Some(addresses) => {
                let mut ends = strings::split(addresses, b"-")
                    .map(|end| bun_core::fmt::parse_int::<usize>(end, 16).ok());
                mappings.push(Mapping {
                    addresses: ends.next()??..ends.next()??,
                    permissions: words.next()?,
                    file: [words.nth(1)?, words.next()?],
                    is_clean: false,
                });
            }
        }
    }
    Some(mappings)
}

fn is_in_read_only_segment(address: usize) -> bool {
    let Some(module) = bun_sys::elf::find_loaded_module(address) else {
        return false;
    };
    // SAFETY: `program_headers` points to `program_header_count` headers of a loaded object.
    let headers =
        unsafe { core::slice::from_raw_parts(module.program_headers, module.program_header_count) };
    headers.iter().any(|header| {
        let start = module.base_address.wrapping_add(header.p_vaddr as usize);
        header.p_type == bun_sys::elf::PT_LOAD
            && header.p_flags & libc::PF_W == 0
            && address.wrapping_sub(start) < header.p_memsz as usize
    })
}

impl Mapping<'_> {
    /// Each VM also maps a table from the executable, which it stores into and unmaps while other threads run.
    fn is_constant_for_life_of_process(&self) -> bool {
        self.permissions == b"r-xp"
            || (self.permissions == b"r--p" && is_in_read_only_segment(self.addresses.start))
    }
}

pub fn enable() {
    NO_FAULT_AROUND.get_or_init(NoFaultAround::open);
    release();
}

/// Unmaps every page of the executable that the file can give again. Does nothing before [`enable`].
pub fn release() {
    let Some(no_fault_around) = NO_FAULT_AROUND.get() else {
        return;
    };
    let smaps = File::read_from(Fd::cwd(), b"/proc/self/smaps").unwrap_or_default();
    let mappings = parse_mappings(&smaps).unwrap_or_default();
    let here = release as *const () as usize;
    let Some(executable) = mappings
        .iter()
        .find(|mapping| mapping.addresses.contains(&here) && mapping.file[1] != b"0")
    else {
        return;
    };
    for mapping in &mappings {
        if mapping.file != executable.file
            || !mapping.is_clean
            || !mapping.is_constant_for_life_of_process()
        {
            continue;
        }
        let (start, size) = (mapping.addresses.start, mapping.addresses.len());
        if let Some(ranges) = no_fault_around {
            ranges.add(start, size);
        }
        // SAFETY: the pages are read-only and equal to the file's, so they read the same afterwards.
        unsafe { libc::madvise(start as *mut libc::c_void, size, libc::MADV_DONTNEED) };
    }
}
