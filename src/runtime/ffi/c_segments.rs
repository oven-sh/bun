//! The code of the C files of a program that has been built.

use bun_cc::Diagnostic;
use bun_cc::segments::{BYTES_OF_HEADER, Layout};
use bun_cc_runtime::Segments;
use bun_core::Mutex;
use std::sync::OnceLock;

const DAMAGED: &str =
    "the compiled C code of this executable is damaged, or for another platform or version of Bun";

static COPIES: Mutex<Vec<(&'static [u8], Segments)>> = Mutex::new(Vec::new());

#[inline(never)]
pub(super) fn copy_ahead(relocatable: &'static [u8]) {
    let copy = Segments::of_relocatable(relocatable).ok();
    COPIES.lock().extend(copy.map(|it| (relocatable, it)));
}

pub(super) fn copy_of(relocatable: &[u8]) -> Result<Segments, Diagnostic> {
    let mut all = COPIES.lock();
    match all.iter().position(|it| core::ptr::eq(it.0, relocatable)) {
        Some(at) => Ok(all.swap_remove(at).1),
        None => Segments::of_relocatable(relocatable),
    }
}

/// They lie behind its payload.
pub(super) fn of_executable() -> Result<&'static Segments, &'static str> {
    static FOUND: OnceLock<Result<Segments, &'static str>> = OnceLock::new();
    let found = FOUND.get_or_init(|| {
        let graph = bun_standalone_graph::Graph::get_ref().ok_or(DAMAGED)?;
        match graph.native_code.is_null() {
            true => Err(DAMAGED),
            // SAFETY: once.
            false => unsafe { os::take(graph.native_code, graph.compiled_program.is_some()) },
        }
    });
    found.as_ref().map_err(|&message| message)
}

/// # Safety
/// `loaded` bytes have been loaded at `address`, and the first page of them can be read.
unsafe fn header_at(address: *mut u8, loaded: usize) -> Option<([u8; BYTES_OF_HEADER], Layout)> {
    // SAFETY: as the caller says.
    let header =
        (loaded >= BYTES_OF_HEADER).then(|| unsafe { address.cast::<[u8; _]>().read() })?;
    Some((header, Layout::of(&header)?))
}

/// # Safety
/// As for `header_at`, and nothing else takes them.
#[cfg(not(target_os = "linux"))]
unsafe fn where_loaded(
    address: *mut u8,
    loaded: usize,
    linked: u64,
) -> Result<Segments, &'static str> {
    // SAFETY: as the caller says.
    let (_, layout) = unsafe { header_at(address, loaded) }
        .filter(|(_, layout)| layout.end as usize <= loaded && layout.address == linked as u32)
        .ok_or(DAMAGED)?;
    // SAFETY: as the caller says.
    Ok(unsafe { Segments::where_loaded(address, layout) })
}

#[cfg(target_os = "macos")]
mod os {
    use super::*;
    use bun_sys::macho::segment_command_64;

    unsafe extern "C" {
        fn getsegbyname(name: *const core::ffi::c_char) -> Option<&'static segment_command_64>;
    }

    pub(super) unsafe fn take(address: *mut u8, _: bool) -> Result<Segments, &'static str> {
        // SAFETY: terminated names, and load commands stay.
        let [first, last] =
            [c"__C_CONST", c"__C_DATA"].map(|it| unsafe { getsegbyname(it.as_ptr()) });
        let (first, last) = first.zip(last).ok_or(DAMAGED)?;
        let slide = bun_sys::c::_dyld_get_image_vmaddr_slide(0) as u64;
        if first.vmaddr.wrapping_add(slide) != address as u64 {
            return Err(DAMAGED);
        }
        let loaded = (last.vmaddr + last.vmsize).saturating_sub(first.vmaddr);
        // SAFETY: the load commands say so.
        unsafe { where_loaded(address, loaded as usize, first.vmaddr) }
    }
}

#[cfg(windows)]
mod os {
    use super::*;

    pub(super) unsafe fn take(address: *mut u8, _: bool) -> Result<Segments, &'static str> {
        let module = bun_cc_runtime::c_library::extent_of_executable();
        let loaded = module.end.saturating_sub(address.addr());
        // SAFETY: the headers say so.
        unsafe { where_loaded(address, loaded, (address.addr() - module.start) as u64) }
    }
}

#[cfg(target_os = "linux")]
mod os {
    use super::*;
    use bun_core::ZStr;
    use bun_standalone_graph::StandaloneModuleGraph::exit_if_page_is_past_eof;
    use bun_sys::{File, O};

    const FIXED_ADDRESS: &str = "the compiled C code of this executable can't be placed at a random address here, and it doesn't run at a fixed one";
    const NOT_EXECUTABLE: &str =
        "the compiled C code of this executable could not be mapped as executable memory";

    fn has_fixed_addresses() -> bool {
        const ASKS_FOR_THE_PERSONALITY: libc::c_ulong = 0xffff_ffff;
        // SAFETY: takes and returns integers.
        let personality = unsafe { libc::personality(ASKS_FOR_THE_PERSONALITY) };
        personality != -1 && personality & libc::ADDR_NO_RANDOMIZE != 0
    }

    fn random_address() -> usize {
        // As in c-bindings.cpp: above the domains of the allocator.
        const LOWEST: usize = if cfg!(bun_hardened_malloc) {
            74 << 40
        } else {
            64 << 30
        };
        const RANGE: core::ops::Range<usize> = LOWEST..124 << 40;
        let mut bytes = [0; 8];
        match bun_core::os_entropy(&mut bytes) {
            true => (RANGE.start + usize::from_ne_bytes(bytes) % RANGE.len()) & !0xffff,
            false => 0,
        }
    }

    fn open_executable(header: &[u8; BYTES_OF_HEADER], offset: u64, size: u64) -> Option<File> {
        let open = |path: &ZStr| {
            let file = File::open(path, O::RDONLY | O::CLOEXEC, 0).ok()?;
            let mut found = [0; BYTES_OF_HEADER];
            file.pread_all(&mut found, offset).ok()?;
            (found == *header && file.get_end_pos().ok()? as u64 >= offset + size).then_some(file)
        };
        open(bun_core::zstr!("/proc/self/exe")).or_else(|| {
            // SAFETY: reads the vector that the kernel has given the process.
            let path = unsafe { libc::getauxval(libc::AT_EXECFN) } as *const core::ffi::c_char;
            // SAFETY: a terminated string on the first stack.
            (!path.is_null()).then(|| open(unsafe { ZStr::from_c_ptr(path) }))?
        })
    }

    /// An executable that is not position-independent is always loaded at the same address, so they move.
    pub(super) unsafe fn take(address: *mut u8, must_move: bool) -> Result<Segments, &'static str> {
        let module = bun_sys::elf::find_loaded_module(address.addr()).ok_or(DAMAGED)?;
        // SAFETY: the headers of this executable are mapped for as long as it runs.
        let headers = unsafe {
            core::slice::from_raw_parts(module.program_headers, module.program_header_count)
        };
        let linked = (address.addr() - module.base_address) as u64;
        let segment = |at: u32| {
            let at = linked + u64::from(at);
            let mut all = headers.iter().filter(|it| it.p_type == libc::PT_LOAD);
            all.find(|it| at.wrapping_sub(it.p_vaddr) < it.p_filesz)
        };
        let first = segment(0).ok_or(DAMAGED)?;
        exit_if_page_is_past_eof(address.addr());
        let loaded = (first.p_vaddr + first.p_filesz - linked) as usize;
        // SAFETY: the headers say so.
        let (header, layout) = unsafe { header_at(address, loaded) }.ok_or(DAMAGED)?;
        segment(layout.zeros - 1).ok_or(DAMAGED)?;
        exit_if_page_is_past_eof(address.addr() + layout.zeros as usize - 1);

        let is_segment = |start: u32, end: u32, flags: u32| {
            segment(start).is_some_and(|it| {
                let extent = [it.p_vaddr, it.p_vaddr + it.p_memsz];
                it.p_flags == flags && extent == [start, end].map(|at| linked + u64::from(at))
            })
        };
        let has_segments = first.p_flags == libc::PF_R
            && is_segment(layout.code, layout.data, libc::PF_R | libc::PF_X)
            && is_segment(layout.data, layout.end, libc::PF_R | libc::PF_W);
        let can_stay = has_segments && layout.distance_from(address.addr()) == 0;
        let is_fixed = has_fixed_addresses();
        if can_stay && (module.base_address != 0 || is_fixed) {
            // SAFETY: the headers say so.
            return Ok(unsafe { Segments::where_loaded(address, layout) });
        }

        let hint = if is_fixed { 0 } else { random_address() };
        let offset = first.p_offset + (linked - first.p_vaddr);
        let file = open_executable(&header, offset, layout.zeros.into());
        // SAFETY: the file has the same header there.
        let mapped = file.and_then(|file| unsafe {
            Segments::mapped_from(file.handle().native(), offset as i64, layout, hint)
        });
        let may_be_moved = has_segments && !cfg!(bun_refuses_execute_only_start);
        // SAFETY: the headers say so.
        let moved =
            || may_be_moved.then(|| unsafe { Segments::moved_from(address, layout, hint) })?;
        let Some(segments) = mapped.or_else(moved) else {
            return match (can_stay, must_move) {
                // SAFETY: the headers say so.
                (true, false) => Ok(unsafe { Segments::where_loaded(address, layout) }),
                (true, true) => Err(FIXED_ADDRESS),
                (false, _) => Err(NOT_EXECUTABLE),
            };
        };
        // What goes by the headers still finds something to read.
        let size = if has_segments {
            layout.end
        } else {
            layout.zeros
        };
        let flags = libc::MAP_PRIVATE | libc::MAP_ANONYMOUS | libc::MAP_FIXED | libc::MAP_NORESERVE;
        // SAFETY: nothing refers to the pages any more.
        unsafe { libc::mmap(address.cast(), size as usize, libc::PROT_READ, flags, -1, 0) };
        Ok(segments)
    }
}
