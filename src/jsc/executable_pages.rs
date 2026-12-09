//! `--smol` in a compiled program, on Linux: only the pages of the executable that the process uses stay mapped.
//!
//! The kernel maps 64 KB or more around each page of a file that is touched. What is unmapped here stays in the page
//! cache, so using it again costs a minor fault.

use core::ops::Range;
use std::sync::OnceLock;

use bun_core::strings;
use bun_sys::fault_around::NoFaultAround;
use bun_sys::{Fd, File};

/// Set by [`enable`]. `None` inside in a hardened build, and where the kernel gives no userfaultfd.
static NO_FAULT_AROUND: OnceLock<Option<NoFaultAround>> = OnceLock::new();
/// Set by [`did_load_program`]. A mapping that is made later may be unmapped by another thread at any time.
static PERMANENT_RANGES: OnceLock<Vec<Range<usize>>> = OnceLock::new();
/// A VM may replace pages of the image, as its first FFI callback does. On another thread that can happen between reading
/// the mappings and releasing them.
static HAS_HAD_OTHER_VM: bun_threading::Guarded<bool> = bun_threading::Guarded::new(false);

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
    /// Before any of the program runs, the only code is Bun's and the image's. The image's is in no segment.
    /// Each VM also maps a table from the executable, which it stores into and unmaps.
    fn is_permanent_at_start(&self) -> bool {
        let Range { start, end } = self.addresses;
        self.permissions == b"r-xp"
            || (is_in_read_only_segment(start)
                && is_in_read_only_segment(end - bun_alloc::page_size()))
    }
}

pub fn enable() {
    // A userfaultfd can fill pages, so a hardened program holds none.
    NO_FAULT_AROUND.get_or_init(|| (!cfg!(bun_hardened)).then(NoFaultAround::open).flatten());
    release_where(|mapping| mapping.is_permanent_at_start());
}

/// Once the program's code is at its final address, and before any of it runs.
pub fn did_load_program() {
    PERMANENT_RANGES.get_or_init(|| release_where(|mapping| mapping.is_permanent_at_start()));
}

/// Waits for a release that is under way. None follows.
pub(crate) fn will_create_other_vm() {
    *HAS_HAD_OTHER_VM.lock() = true;
}

/// Unmaps the clean pages of the executable's code and read-only segments. Does nothing without [`enable`].
pub fn release() {
    let Some(ranges) = PERMANENT_RANGES.get() else {
        return;
    };
    release_where(|Mapping { addresses, .. }| {
        ranges
            .iter()
            .any(|range| range.start <= addresses.start && addresses.end <= range.end)
    });
}

/// Returns the ranges that it released.
fn release_where(is_permanent: impl Fn(&Mapping) -> bool) -> Vec<Range<usize>> {
    let mut released: Vec<Range<usize>> = Vec::new();
    let Some(no_fault_around) = NO_FAULT_AROUND.get() else {
        return released;
    };
    let has_had_other_vm = HAS_HAD_OTHER_VM.lock();
    if *has_had_other_vm {
        return released;
    }
    let smaps = File::read_from(Fd::cwd(), b"/proc/self/smaps").unwrap_or_default();
    let mappings = parse_mappings(&smaps).unwrap_or_default();
    let here = release as *const () as usize;
    let Some(executable) = mappings
        .iter()
        .find(|mapping| mapping.addresses.contains(&here) && mapping.file[1] != b"0")
    else {
        return released;
    };
    for mapping in &mappings {
        if mapping.file != executable.file
            || !mapping.is_clean
            || !matches!(mapping.permissions, b"r--p" | b"r-xp")
            || !is_permanent(mapping)
        {
            continue;
        }
        let (start, size) = (mapping.addresses.start, mapping.addresses.len());
        if let Some(ranges) = no_fault_around {
            ranges.add(start, size);
        }
        // SAFETY: the pages are read-only and equal to the file's, so they read the same afterwards.
        unsafe { libc::madvise(start as *mut libc::c_void, size, libc::MADV_DONTNEED) };
        // The kernel may join neighbors into one mapping.
        match released.last_mut() {
            Some(last) if last.end == start => last.end += size,
            _ => released.push(start..start + size),
        }
    }
    released
}
